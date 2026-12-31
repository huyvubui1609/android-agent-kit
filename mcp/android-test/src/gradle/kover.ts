import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { UserError } from '../errors.js';
import {
  extractBuildErrors,
  extractCandidateVariants,
  reportsAmbiguousTask,
  reportsFailingTests,
  reportsMissingTask,
  tailOf,
} from './build-output.js';
import { parseCoverageReport, type CoverageReport } from './coverage-report.js';
import { findModule, type ModuleKind } from './modules.js';
import type { GradleRunner, GradleRunResult } from './runner.js';
import { MODULE_PATH_PATTERN } from './settings.js';

/** Version of the Kover plugin that the init script applies. Keep in step with kover.init.gradle. */
export const INJECTED_KOVER_VERSION = '0.9.11';

// The init script sits in `resources/`, one level above both `src/gradle/` and `dist/gradle/`.
const INIT_SCRIPT = fileURLToPath(new URL('../../resources/kover.init.gradle', import.meta.url));

const VARIANT_PATTERN = /^[A-Za-z][A-Za-z0-9]{0,63}$/;
const OUTPUT_TAIL_LINES = 40;

export const DEFAULT_COVERAGE_TIMEOUT_SECONDS = 900;

export interface CoverageInput {
  module: string;
  variant?: string | undefined;
  timeoutSeconds?: number | undefined;
}

export interface KoverContext {
  projectDir: string;
  runGradle: GradleRunner;
  signal?: AbortSignal | undefined;
  /** Paths of modules that are known to need the init script. The server keeps it between calls. */
  modulesWithoutKover: Set<string>;
}

export type CoverageStatus = 'ok' | 'tests_failed' | 'build_failed' | 'timed_out' | 'cancelled';

/** Where the Kover plugin came from: the project's own build, or the server's init script. */
export type KoverSource = 'project' | 'injected';

export interface KoverOutcome {
  /** Gradle task that was run, for example `:app:koverXmlReportDebug`. */
  task: string;
  status: CoverageStatus;
  /** One sentence that explains the status. */
  detail: string;
  durationSeconds: number;
  koverSource: KoverSource | null;
  /** The parsed report, when status is `ok`. */
  report: CoverageReport | null;
  /** Directory of the module, relative to the project root. */
  moduleDir: string;
  buildErrors: string[];
  outputTail: string;
}

function capitalize(value: string): string {
  return `${value.charAt(0).toUpperCase()}${value.slice(1)}`;
}

/**
 * Returns the suffix that Kover adds to its task and report names. Android
 * modules have one report per build variant. JVM modules have a single report.
 */
export function koverVariantSuffix(kind: ModuleKind, variant: string | undefined): string {
  if (variant !== undefined) {
    return capitalize(variant);
  }
  return kind === 'android' ? 'Debug' : '';
}

/**
 * True when Gradle reports that the Kover task does not exist and offers no
 * other Kover task instead. A project that applies Kover, but names its report
 * differently, gets Gradle's candidates and no second plugin.
 */
export function lacksKover(output: string): boolean {
  return /task '[^']+' not found in/i.test(output) && !/candidates are:[^\n]*kover/i.test(output);
}

function validate(input: CoverageInput): void {
  if (input.module !== ':' && !MODULE_PATH_PATTERN.test(input.module)) {
    throw new UserError(
      `"${input.module}" is not a Gradle module path. Use a path from list_modules, such as ":app" or ":feature:login".`,
    );
  }
  if (input.variant !== undefined && !VARIANT_PATTERN.test(input.variant)) {
    throw new UserError(
      `"${input.variant}" is not a build variant name. Use letters and digits only, such as "debug" or "demoDebug".`,
    );
  }
}

/**
 * Runs the Kover XML report of one module and parses it.
 *
 * The module's own Kover plugin is used when it has one. Otherwise the build
 * is repeated with an init script that applies Kover to that module for this
 * build only. No file of the project is changed.
 *
 * @throws UserError when the input is invalid or the module does not exist
 */
export async function runKoverReport(
  context: KoverContext,
  input: CoverageInput,
): Promise<KoverOutcome> {
  validate(input);
  const module = await findModule(context.projectDir, input.module);
  const suffix = koverVariantSuffix(module.kind, input.variant);
  const task = `${module.path === ':' ? '' : module.path}:koverXmlReport${suffix}`;
  const timeoutSeconds = input.timeoutSeconds ?? DEFAULT_COVERAGE_TIMEOUT_SECONDS;
  const options = {
    timeoutMs: timeoutSeconds * 1000,
    ...(context.signal === undefined ? {} : { signal: context.signal }),
  };

  let totalMs = 0;
  let source: KoverSource = 'project';
  let run: GradleRunResult | undefined;
  if (!context.modulesWithoutKover.has(module.path)) {
    run = await context.runGradle([task, '--console=plain'], options);
    totalMs += run.durationMs;
  }
  if (run === undefined || (run.exitCode !== 0 && lacksKover(run.output))) {
    source = 'injected';
    run = await context.runGradle(
      [
        task,
        '--init-script',
        INIT_SCRIPT,
        `-PandroidTestMcp.koverModule=${module.path}`,
        '--console=plain',
      ],
      options,
    );
    totalMs += run.durationMs;
    if (run.exitCode === 0) {
      context.modulesWithoutKover.add(module.path);
    }
  }

  const base = {
    task,
    durationSeconds: Math.round(totalMs / 100) / 10,
    koverSource: null,
    report: null,
    moduleDir: module.dir,
    buildErrors: [],
    outputTail: tailOf(run.output, OUTPUT_TAIL_LINES),
  } satisfies Partial<KoverOutcome>;

  if (run.cancelled) {
    return {
      ...base,
      status: 'cancelled',
      detail: 'The run was cancelled before Gradle finished.',
    };
  }
  if (run.timedOut) {
    return {
      ...base,
      status: 'timed_out',
      detail: `Gradle did not finish within ${timeoutSeconds} seconds and was stopped. Pass a larger timeoutSeconds.`,
    };
  }
  if (run.exitCode !== 0) {
    const buildErrors = extractBuildErrors(run.output, context.projectDir);
    if (reportsFailingTests(run.output)) {
      return {
        ...base,
        status: 'tests_failed',
        detail:
          'Coverage is measured only when every test passes. Call run_tests to see the failures, fix them, and try again.',
        buildErrors,
      };
    }
    const isAmbiguous = reportsAmbiguousTask(run.output);
    const isMissing = reportsMissingTask(run.output);
    const candidateVariants = isAmbiguous ? extractCandidateVariants(run.output) : [];
    let detail =
      'Gradle failed before the coverage report was written. Fix the problems in buildErrors and run again.';
    if (isAmbiguous) {
      const example = candidateVariants.length > 0 ? `"${candidateVariants[0]}"` : '"demoDebug"';
      const list =
        candidateVariants.length > 0
          ? ` Candidate variants: ${candidateVariants.map((v) => `"${v}"`).join(', ')}.`
          : '';
      detail = `Gradle task ${task} is ambiguous. A module with product flavors needs the full variant, such as ${example}.${list} buildErrors lists the candidates that Gradle found.`;
    } else if (isMissing) {
      detail = `Gradle has no task ${task}. Check that the module has unit tests and that the variant name is correct.`;
    }
    return {
      ...base,
      status: 'build_failed',
      detail,
      buildErrors,
    };
  }

  const reportFile = path.join(
    context.projectDir,
    module.dir,
    'build',
    'reports',
    'kover',
    `report${suffix}.xml`,
  );
  const xml = await readFile(reportFile, 'utf8').catch(() => null);
  if (xml === null) {
    return {
      ...base,
      status: 'build_failed',
      detail: `Gradle finished, but the report ${path.posix.join(module.dir, 'build/reports/kover', `report${suffix}.xml`)} was not written.`,
    };
  }
  return {
    ...base,
    status: 'ok',
    detail:
      source === 'project'
        ? "Measured with the project's own Kover plugin."
        : `The module does not apply Kover, so the server applied Kover ${INJECTED_KOVER_VERSION} for this build only.`,
    koverSource: source,
    report: parseCoverageReport(xml),
    outputTail: '',
  };
}
