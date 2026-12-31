import { execFile } from 'node:child_process';
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { UserError } from '../errors.js';
import { parseCoverageReport } from '../gradle/coverage-report.js';
import { findModule } from '../gradle/modules.js';
import { koverVariantSuffix } from '../gradle/kover.js';
import type { GradleRunner } from '../gradle/runner.js';
import { MODULE_PATH_PATTERN } from '../gradle/settings.js';
import { clearTestResults, readTestResults, type TestSummary } from '../gradle/test-results.js';
import { extractBuildErrors, reportsNoMatchingTests } from '../gradle/build-output.js';
import {
  findClassSource,
  generateMutations,
  markCoveredMutations,
  spreadMutations,
} from '../gradle/mutations.js';
import { CLASS_NAME_PATTERN } from './run-tests.js';
import { unitTestTaskName } from './run-tests.js';

const execFileAsync = promisify(execFile);
const MUTATION_INIT_SCRIPT = fileURLToPath(
  new URL('../../resources/mutation.init.gradle', import.meta.url),
);

export const DEFAULT_MUTATION_CAP = 4;
export const MAX_MUTATION_CAP = 10;
export const DEFAULT_MUTATION_TIMEOUT_SECONDS = 600;

export interface MutationCheckInput {
  module: string;
  variant?: string | undefined;
  classUnderTest: string;
  tests: string;
  cap?: number | undefined;
  timeoutSeconds?: number | undefined;
}

export type MutationStatus = 'killed' | 'survived' | 'invalid';
export type MutationCheckStatus =
  'passed' | 'timed_out' | 'cancelled' | 'no_tests' | 'failed' | 'build_failed';

export interface MutationResult {
  file: string;
  line: number;
  original: string;
  mutated: string;
  status: MutationStatus;
  reason?: string;
}

export interface MutationCheckResult {
  task: string;
  status: MutationCheckStatus;
  detail: string;
  durationSeconds: number;
  candidateCount: number;
  chosenCount: number;
  selection: string;
  killed: number;
  survived: number;
  invalid: number;
  survivors: MutationResult[];
  buildErrors?: string[];
  outputTail?: string;
}

export type MutationRunDecision =
  | { status: 'killed' | 'survived' | 'invalid' }
  | { status: 'no_tests' | 'build_failed'; buildErrors: string[] };

/** Decides a mutant from JUnit reports and mutant-file compiler evidence, never the exit code alone. */
export function decideMutationRun(
  exitCode: number | null,
  output: string,
  summary: TestSummary | null,
  copyPath: string,
  projectDir: string,
): MutationRunDecision {
  if (summary !== null && summary.totals.tests > 0) {
    return { status: summary.totals.failed > 0 ? 'killed' : 'survived' };
  }
  if (exitCode === 0 || reportsNoMatchingTests(output)) {
    return {
      status: 'no_tests',
      buildErrors: ['The filtered tests did not run; no JUnit reports were produced.'],
    };
  }
  const normalizedCopy = copyPath.replaceAll('\\', '/');
  const normalizedOutput = output.replaceAll('\\', '/');
  const compilerEvidence = normalizedOutput.includes(normalizedCopy);
  if (compilerEvidence) {
    const buildErrors = extractBuildErrors(output, projectDir);
    if (
      buildErrors.some((line) =>
        /(?:\.kt|\.java):\d+|Compilation error|Unresolved reference|cannot find symbol/i.test(line),
      )
    ) {
      return { status: 'invalid' };
    }
  }
  return { status: 'build_failed', buildErrors: extractBuildErrors(output, projectDir) };
}

export interface MutationCheckContext {
  projectDir: string;
  runGradle: GradleRunner;
  signal?: AbortSignal;
  isRunning: () => boolean;
  begin: () => void;
  end: () => void;
}

function capitalizeVariant(value: string): string {
  return `${value.charAt(0).toUpperCase()}${value.slice(1)}`;
}

function validate(input: MutationCheckInput): void {
  if (input.module !== ':' && !MODULE_PATH_PATTERN.test(input.module)) {
    throw new UserError(
      `"${input.module}" is not a Gradle module path. Use a path from list_modules.`,
    );
  }
  if (!CLASS_NAME_PATTERN.test(input.classUnderTest) || input.classUnderTest.length > 300) {
    throw new UserError('classUnderTest has letters, digits, dots, `_`, and `$` only.');
  }
  if (input.tests.trim() === '' || input.tests.length > 500) {
    throw new UserError('tests must be a non-empty Gradle test filter of at most 500 characters.');
  }
  if (
    input.cap !== undefined &&
    (!Number.isInteger(input.cap) || input.cap < 1 || input.cap > MAX_MUTATION_CAP)
  ) {
    throw new UserError(`cap must be between 1 and ${MAX_MUTATION_CAP}.`);
  }
  if (
    input.timeoutSeconds !== undefined &&
    (!Number.isInteger(input.timeoutSeconds) ||
      input.timeoutSeconds < 10 ||
      input.timeoutSeconds > 3600)
  ) {
    throw new UserError('timeoutSeconds must be between 10 and 3600.');
  }
}

async function gitStatus(projectDir: string): Promise<string> {
  try {
    const { stdout } = await execFileAsync('git', ['-C', projectDir, 'status', '--porcelain'], {
      windowsHide: true,
      encoding: 'utf8',
    });
    return stdout;
  } catch {
    throw new UserError('mutation_check requires git status to verify source restoration.');
  }
}

async function removeMutationBuildArtifacts(projectDir: string): Promise<void> {
  await rm(path.join(projectDir, '.kotlin'), { recursive: true, force: true });
}

async function coveredLinesForSource(
  projectDir: string,
  moduleDir: string,
  variant: string | undefined,
  fileName: string,
  moduleKind: 'android' | 'jvm' | 'unknown',
): Promise<Set<number>> {
  const suffix = koverVariantSuffix(moduleKind, variant);
  const reportFile = path.join(
    projectDir,
    moduleDir,
    'build',
    'reports',
    'kover',
    `report${suffix}.xml`,
  );
  const xml = await readFile(reportFile, 'utf8').catch(() => null);
  if (xml === null) {
    return new Set();
  }
  try {
    const report = parseCoverageReport(xml);
    const source = report.sourceFiles.find((entry) => entry.name === path.basename(fileName));
    return new Set(source?.coveredLines ?? []);
  } catch {
    return new Set();
  }
}

/** Mutation checks run in one exclusive in-process lock and always restore source in finally. */
export async function mutationCheck(
  context: MutationCheckContext,
  input: MutationCheckInput,
): Promise<MutationCheckResult> {
  validate(input);
  if (context.isRunning()) {
    throw new UserError('Another mutation_check is running. Wait for it to finish.');
  }
  context.begin();
  const startedAt = Date.now();
  try {
    const module = await findModule(context.projectDir, input.module);
    const source = await findClassSource(context.projectDir, module.dir, input.classUnderTest);
    if (source === null) {
      throw new UserError(
        `The source file for "${input.classUnderTest}" was not found under ${module.dir}/src.`,
      );
    }
    const rawCandidates = generateMutations(source.source);
    const covered = await coveredLinesForSource(
      context.projectDir,
      module.dir,
      input.variant,
      source.relativeFile,
      module.kind,
    );
    const candidates = markCoveredMutations(
      rawCandidates,
      covered,
      source.relativeFile,
      source.absoluteFile,
    );
    const prioritized = [
      ...candidates.filter((candidate) => candidate.covered),
      ...candidates.filter((candidate) => !candidate.covered),
    ];
    const cap = input.cap ?? DEFAULT_MUTATION_CAP;
    const chosen = spreadMutations(prioritized, candidates.length);
    const beforeStatus = await gitStatus(context.projectDir);
    const taskName = unitTestTaskName(module.kind, input.variant);
    const task = `${module.path === ':' ? '' : module.path}:${taskName}`;
    const timeoutSeconds = input.timeoutSeconds ?? DEFAULT_MUTATION_TIMEOUT_SECONDS;
    const resultsDir = path.join(context.projectDir, module.dir, 'build', 'test-results', taskName);
    await clearTestResults(resultsDir);
    const baseline = await context.runGradle(
      [task, '--tests', input.tests, '--rerun-tasks', '--console=plain'],
      {
        timeoutMs: timeoutSeconds * 1000,
        ...(context.signal === undefined ? {} : { signal: context.signal }),
      },
    );
    await removeMutationBuildArtifacts(context.projectDir);
    if (baseline.cancelled) {
      return {
        task,
        status: 'cancelled',
        detail: 'The unmutated filtered test run was cancelled; no mutants were run.',
        durationSeconds: Math.round((Date.now() - startedAt) / 100) / 10,
        candidateCount: candidates.length,
        chosenCount: 0,
        selection: 'No mutants run: the unmutated filtered tests must pass first.',
        killed: 0,
        survived: 0,
        invalid: 0,
        survivors: [],
      };
    }
    if (baseline.timedOut) {
      return {
        task,
        status: 'timed_out',
        detail: 'The unmutated filtered test run timed out; no mutants were run.',
        durationSeconds: Math.round((Date.now() - startedAt) / 100) / 10,
        candidateCount: candidates.length,
        chosenCount: 0,
        selection: 'No mutants run: the unmutated filtered tests must pass first.',
        killed: 0,
        survived: 0,
        invalid: 0,
        survivors: [],
      };
    }
    const baselineSummary = await readTestResults(resultsDir);
    if (baselineSummary === null && baseline.exitCode !== 0 && baseline.exitCode !== null) {
      const buildErrors = extractBuildErrors(baseline.output, context.projectDir);
      return {
        task,
        status: 'build_failed',
        detail: 'The unmutated build failed; no mutants were run.',
        durationSeconds: Math.round((Date.now() - startedAt) / 100) / 10,
        candidateCount: candidates.length,
        chosenCount: 0,
        selection: 'No mutants run: the unmutated filtered tests must pass first.',
        killed: 0,
        survived: 0,
        invalid: 0,
        survivors: [],
        buildErrors,
      };
    }
    if (
      baselineSummary === null ||
      baselineSummary.totals.tests === 0 ||
      reportsNoMatchingTests(baseline.output)
    ) {
      return {
        task,
        status: 'no_tests',
        detail: 'No filtered test matched or ran on the unmutated source; no mutants were run.',
        durationSeconds: Math.round((Date.now() - startedAt) / 100) / 10,
        candidateCount: candidates.length,
        chosenCount: 0,
        selection: 'No mutants run: a matching, passing filtered test is required.',
        killed: 0,
        survived: 0,
        invalid: 0,
        survivors: [],
      };
    }
    if (baselineSummary.totals.failed > 0 || baseline.exitCode !== 0) {
      const buildErrors =
        baselineSummary.totals.failed > 0
          ? baselineSummary.failures.map(
              (failure) => `${failure.className}.${failure.testName}: ${failure.message}`,
            )
          : extractBuildErrors(baseline.output, context.projectDir);
      return {
        task,
        status: baselineSummary.totals.failed > 0 ? 'failed' : 'build_failed',
        detail:
          baselineSummary.totals.failed > 0
            ? `${baselineSummary.totals.failed} unmutated filtered test(s) failed; no mutants were run.`
            : 'The unmutated build failed; no mutants were run.',
        durationSeconds: Math.round((Date.now() - startedAt) / 100) / 10,
        candidateCount: candidates.length,
        chosenCount: 0,
        selection: 'No mutants run: the unmutated filtered tests must pass first.',
        killed: 0,
        survived: 0,
        invalid: 0,
        survivors: [],
        buildErrors,
      };
    }
    const survivor: MutationResult[] = [];
    let killed = 0;
    let survived = 0;
    let invalid = 0;
    let attempted = 0;
    let overallStatus: 'passed' | 'timed_out' | 'cancelled' = 'passed';
    let statusMismatch: string | null = null;
    let returnDecisionStatus: 'no_tests' | 'build_failed' | null = null;
    let returnBuildErrors: string[] = [];
    const deadline = Date.now() + timeoutSeconds * 1000;
    let mutationDir: string | null = null;
    try {
      for (const candidate of chosen) {
        if (killed + survived >= cap) {
          break;
        }
        const remainingMs = deadline - Date.now();
        if (remainingMs <= 0) {
          overallStatus = 'timed_out';
          break;
        }
        const original = await readFile(candidate.absoluteFile, 'utf8');
        const lines = original.split(/\r?\n/);
        const index = candidate.line - 1;
        if (index < 0 || index >= lines.length) {
          continue;
        }
        const originalLine = lines[index]?.trim() ?? '';
        if (originalLine !== candidate.originalText) {
          continue;
        }
        lines[index] = candidate.mutatedText;
        mutationDir ??= await mkdtemp(path.join(tmpdir(), 'android-test-mcp-mutation-'));
        const copyName = path.basename(candidate.absoluteFile);
        const copyFile = path.join(mutationDir, copyName);
        await writeFile(copyFile, lines.join('\n'), 'utf8');
        attempted += 1;
        await clearTestResults(resultsDir);
        const compileTaskName = candidate.absoluteFile.endsWith('.java')
          ? module.kind === 'android'
            ? `compile${capitalizeVariant(input.variant ?? 'debug')}JavaWithJavac`
            : 'compileJava'
          : module.kind === 'android'
            ? `compile${capitalizeVariant(input.variant ?? 'debug')}Kotlin`
            : 'compileKotlin';
        const run = await context.runGradle(
          [
            task,
            '--tests',
            input.tests,
            '--init-script',
            MUTATION_INIT_SCRIPT,
            `-PandroidTestMcp.mutationModule=${module.path}`,
            `-PandroidTestMcp.mutationTask=${compileTaskName}`,
            `-PandroidTestMcp.mutationCopy=${copyFile}`,
            `-PandroidTestMcp.mutationOriginal=${candidate.absoluteFile}`,
            '--rerun-tasks',
            '--console=plain',
          ],
          {
            timeoutMs: remainingMs,
            ...(context.signal === undefined ? {} : { signal: context.signal }),
          },
        );
        if (run.cancelled) {
          overallStatus = 'cancelled';
          break;
        }
        if (run.timedOut) {
          overallStatus = 'timed_out';
          break;
        }
        await removeMutationBuildArtifacts(context.projectDir);
        const summary = await readTestResults(resultsDir);
        const decision = decideMutationRun(
          run.exitCode,
          run.output,
          summary,
          copyFile,
          context.projectDir,
        );
        if (decision.status === 'killed') {
          killed += 1;
        } else if (decision.status === 'survived') {
          survived += 1;
          survivor.push({
            file: candidate.file,
            line: candidate.line,
            original: candidate.originalText,
            mutated: candidate.mutatedText,
            status: 'survived',
          });
        } else if (decision.status === 'invalid') {
          invalid += 1;
        } else {
          returnDecisionStatus = decision.status;
          returnBuildErrors = 'buildErrors' in decision ? decision.buildErrors : [];
          break;
        }
      }
    } finally {
      if (mutationDir !== null) {
        await rm(mutationDir, { recursive: true, force: true });
      }
      await removeMutationBuildArtifacts(context.projectDir);
      const afterStatus = await gitStatus(context.projectDir);
      if (afterStatus !== beforeStatus) {
        statusMismatch = `mutation_check changed git status. Before:\n${beforeStatus}\nAfter:\n${afterStatus}`;
      }
    }
    if (statusMismatch !== null) {
      throw new UserError(statusMismatch);
    }
    if (returnDecisionStatus !== null) {
      return {
        task,
        status: returnDecisionStatus,
        detail:
          returnDecisionStatus === 'no_tests'
            ? `No filtered tests ran for a mutant; 0 killed, ${survived} survived, ${invalid} invalid.`
            : `Stopped build failure; no mutant is counted as killed. 0 killed, ${survived} survived, ${invalid} invalid.`,
        durationSeconds: Math.round((Date.now() - startedAt) / 100) / 10,
        candidateCount: candidates.length,
        chosenCount: attempted,
        selection:
          covered.size > 0
            ? `Spread across functions; covered lines preferred, then uncovered candidates.`
            : `Spread across functions; no existing coverage lines were available.`,
        killed: 0,
        survived: 0,
        invalid: 0,
        survivors: [],
        buildErrors: returnBuildErrors,
      };
    }
    const detail =
      overallStatus === 'passed'
        ? `${killed} killed, ${survived} survived, ${invalid} invalid`
        : `Stopped ${overallStatus}; ${killed} killed, ${survived} survived, ${invalid} invalid`;
    return {
      task,
      status: overallStatus,
      detail,
      durationSeconds: Math.round((Date.now() - startedAt) / 100) / 10,
      candidateCount: candidates.length,
      chosenCount: attempted,
      selection:
        covered.size > 0
          ? `Spread across functions; covered lines preferred, then uncovered candidates.`
          : `Spread across functions; no existing coverage lines were available.`,
      killed,
      survived,
      invalid,
      survivors: survivor,
    };
  } finally {
    context.end();
  }
}
