import path from 'node:path';
import { UserError } from '../errors.js';
import {
  extractBuildErrors,
  extractCandidateVariants,
  isCompilerError,
  reportsAmbiguousTask,
  reportsFailingTests,
  reportsMissingTask,
  reportsNoMatchingTests,
  tailOf,
} from '../gradle/build-output.js';
import { runKoverReport, type KoverOutcome } from '../gradle/kover.js';
import { findModule, type ModuleKind } from '../gradle/modules.js';
import type { GradleRunner } from '../gradle/runner.js';
import { MODULE_PATH_PATTERN } from '../gradle/settings.js';
import { classSelection } from '../gradle/test-filter.js';
import {
  clearTestResults,
  readTestResults,
  type PrintedException,
  type TestFailure,
  type TestSummary,
  type TestTotals,
} from '../gradle/test-results.js';
import {
  checkModuleTestFiles,
  MAX_RUN_TEST_FINDINGS,
  validateTestsFilter,
  type CompactTestFinding,
} from './check-tests.js';
import {
  recordCoverageBaseline,
  type CoverageDelta,
  type CoverageSummary,
} from './coverage-delta.js';
import { analyzeReportClasses, type UntestedClass } from './find-untested.js';

export const DEFAULT_TIMEOUT_SECONDS = 600;
export const MAX_TIMEOUT_SECONDS = 3600;

const VARIANT_PATTERN = /^[A-Za-z][A-Za-z0-9]{0,63}$/;
export const CLASS_NAME_PATTERN = /^[\w.$]+$/;
const OUTPUT_TAIL_LINES = 40;

export interface RunTestsInput {
  module: string;
  variant?: string | undefined;
  tests?: string | undefined;
  /** Class under test (FQN or simple name). On passing runs, returns its full-module coverage. */
  classUnderTest?: string | undefined;
  timeoutSeconds?: number | undefined;
}

export type RunTestsStatus =
  'passed' | 'failed' | 'no_tests' | 'build_failed' | 'timed_out' | 'cancelled';

export interface RunTestsResult {
  /** Gradle task that was run, for example `:app:testDebugUnitTest`. */
  task: string;
  status: RunTestsStatus;
  /** One sentence that explains the status. */
  detail: string;
  durationSeconds: number;
  /** Test counts; omitted when no test results were produced. */
  totals?: TestTotals;
  failures?: TestFailure[];
  omittedFailures?: number;
  /** Skipped tests as `Class.test name` (at most 25); omitted when empty. */
  skippedTests?: string[];
  /**
   * Stack traces printed to stdout or stderr by classes whose tests all passed.
   * Advisory; omitted when empty.
   */
  printedExceptions?: PrintedException[];
  omittedPrintedExceptions?: number;
  /**
   * Static checks on the test classes that ran. Populated only when `tests` filter is passed;
   * omitted when empty.
   */
  testFindings?: CompactTestFinding[];
  omittedTestFindings?: number;
  /** Full-module coverage of `classUnderTest` after a passing run. */
  classCoverage?: UntestedClass;
  /** Module coverage after a passing whole-module run. */
  coverage?: CoverageSummary;
  /** Change since the previous stored measurement on a passing whole-module run. */
  delta?: CoverageDelta;
  /** Reason coverage could not be returned after a passing run. */
  coverageNote?: string;
  /** Compiler errors and Gradle's failure reason, when the build failed; omitted when empty. */
  buildErrors?: string[];
  /** End of the Gradle output, when the run neither passed nor failed on tests; omitted when empty. */
  outputTail?: string;
}

export interface RunTestsContext {
  projectDir: string;
  runGradle: GradleRunner;
  signal?: AbortSignal | undefined;
  /**
   * Shared cache of modules known to lack Kover. When provided, runs with
   * `classUnderTest` and whole-module runs measure coverage.
   */
  modulesWithoutKover?: Set<string> | undefined;
}

/**
 * Returns the name of the unit-test task. Android modules have one task per
 * build variant, `test<Variant>UnitTest`. JVM modules have a single `test` task.
 */
export function unitTestTaskName(kind: ModuleKind, variant: string | undefined): string {
  if (variant !== undefined) {
    return `test${variant.charAt(0).toUpperCase()}${variant.slice(1)}UnitTest`;
  }
  return kind === 'android' ? 'testDebugUnitTest' : 'test';
}

function validate(input: RunTestsInput): void {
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
  if (input.tests !== undefined) {
    validateTestsFilter(input.tests);
  }
  if (
    input.classUnderTest !== undefined &&
    (!CLASS_NAME_PATTERN.test(input.classUnderTest) || input.classUnderTest.length > 300)
  ) {
    throw new UserError('classUnderTest has letters, digits, dots, `_`, and `$` only.');
  }
}

/** What one call needs to know about the module and its unit-test task. */
interface TestRun {
  context: RunTestsContext;
  input: RunTestsInput;
  /** Directory of the module, relative to the project root. */
  moduleDir: string;
  task: string;
  resultsDir: string;
  timeoutSeconds: number;
}

function seconds(durationMs: number): number {
  return Math.round(durationMs / 100) / 10;
}

function withTail(outputTail: string): { outputTail?: string } {
  return outputTail === '' ? {} : { outputTail };
}

/** Turns the test results of a run into a `passed` or `failed` result, without coverage. */
async function testResult(
  { context, input, moduleDir, task }: TestRun,
  summary: TestSummary,
  durationSeconds: number,
): Promise<RunTestsResult> {
  const {
    totals,
    failures,
    omittedFailures,
    skippedTests,
    printedExceptions,
    omittedPrintedExceptions,
    ranClasses,
  } = summary;
  const failed = totals.failed > 0;
  const staticCheck =
    input.tests === undefined
      ? { findings: [], omittedFindings: 0 }
      : await checkModuleTestFiles(context.projectDir, moduleDir, {
          classNames: ranClasses.length > 0 ? ranClasses : undefined,
          filter: input.tests,
          maxFindings: MAX_RUN_TEST_FINDINGS,
        });

  return {
    task,
    status: failed ? 'failed' : 'passed',
    detail: failed
      ? `${totals.failed} of ${totals.tests} tests failed.`
      : `${totals.passed} of ${totals.tests} tests passed, ${totals.skipped} skipped.`,
    durationSeconds,
    totals,
    ...(failures.length === 0 ? {} : { failures }),
    ...(omittedFailures === 0 ? {} : { omittedFailures }),
    ...(skippedTests.length === 0 ? {} : { skippedTests }),
    ...(printedExceptions.length === 0 ? {} : { printedExceptions }),
    ...(omittedPrintedExceptions === 0 ? {} : { omittedPrintedExceptions }),
    ...(staticCheck.findings.length === 0 ? {} : { testFindings: staticCheck.findings }),
    ...(staticCheck.omittedFindings === 0
      ? {}
      : { omittedTestFindings: staticCheck.omittedFindings }),
  };
}

/**
 * Adds to a `passed` result the coverage that the Kover build of the whole module measured, or
 * the reason why there is none.
 *
 * @param failedOutsideFilter failed tests that the filter left out, when their number is known
 */
async function addCoverage(
  result: RunTestsResult,
  { context, input }: TestRun,
  outcome: KoverOutcome,
  failedOutsideFilter?: number,
): Promise<void> {
  if (outcome.report === null) {
    if (outcome.status === 'tests_failed' && input.tests !== undefined) {
      const count =
        failedOutsideFilter === undefined || failedOutsideFilter === 0
          ? 'a test'
          : failedOutsideFilter === 1
            ? '1 test'
            : `${failedOutsideFilter} tests`;
      result.coverageNote = `Coverage is measured only when every test of the module passes, and ${count} outside the filter failed. Run the module without tests to see the failures.`;
    } else {
      result.coverageNote = outcome.detail;
    }
  } else if (input.classUnderTest !== undefined) {
    const analysis = await analyzeReportClasses(
      context.projectDir,
      outcome.moduleDir,
      outcome.report,
      { className: input.classUnderTest },
    );
    const entry = analysis.classes[0];
    if (entry !== undefined) {
      result.classCoverage = entry;
    } else {
      result.coverageNote = `The coverage report of ${input.module} has no class named "${input.classUnderTest}".`;
    }
  } else {
    const { coverage, delta } = await recordCoverageBaseline(
      context.projectDir,
      outcome.moduleDir,
      outcome.task,
      outcome.report.lines,
      outcome.report.branches,
    );
    result.coverage = coverage;
    if (delta !== null) {
      result.delta = delta;
    }
  }
}

/**
 * Runs every unit test of the module once, in the Gradle build that also writes the Kover report,
 * and narrows the test results to the `tests` filter afterwards. Coverage therefore reflects all
 * tests of the module, and the common call costs one Gradle build.
 *
 * @returns the result of the call, or the outcome of the Kover build when that build cannot
 *   answer the call: it ran no selected test, or the filter may select single test methods, which
 *   only Gradle can decide. The caller then runs the test task with the filter.
 */
async function runWithCoverage(
  run: TestRun,
  modulesWithoutKover: Set<string>,
): Promise<RunTestsResult | KoverOutcome> {
  const { context, input, task, resultsDir, timeoutSeconds } = run;
  await clearTestResults(resultsDir);
  const outcome = await runKoverReport(
    {
      projectDir: context.projectDir,
      runGradle: context.runGradle,
      signal: context.signal,
      modulesWithoutKover,
    },
    { module: input.module, variant: input.variant, timeoutSeconds },
  );
  const { durationSeconds } = outcome;

  if (outcome.status === 'cancelled') {
    return {
      task,
      status: 'cancelled',
      detail: 'The run was cancelled before Gradle finished.',
      durationSeconds,
      ...withTail(outcome.outputTail),
    };
  }
  if (outcome.status === 'timed_out') {
    return {
      task,
      status: 'timed_out',
      detail: `Gradle did not finish within ${timeoutSeconds} seconds and was stopped. ${
        input.tests === undefined
          ? 'Narrow the tests filter or pass a larger timeoutSeconds.'
          : 'Pass a larger timeoutSeconds, or omit classUnderTest to run only the tests of the filter.'
      }`,
      durationSeconds,
      ...withTail(outcome.outputTail),
    };
  }

  const selection = input.tests === undefined ? undefined : classSelection(input.tests);
  const summary = await readTestResults(resultsDir, selection?.selectsClass);
  const leftOut = summary?.leftOut;
  const narrowedExactly =
    selection === undefined ||
    leftOut === undefined ||
    !leftOut.classes.some((className) => selection.maySelectTestIn(className));
  if (summary !== null && summary.totals.tests > 0 && narrowedExactly) {
    const result = await testResult(run, summary, durationSeconds);
    if (result.status === 'passed') {
      await addCoverage(result, run, outcome, leftOut?.failed);
    }
    return result;
  }
  if (outcome.buildErrors.some(isCompilerError)) {
    return {
      task,
      status: 'build_failed',
      detail:
        'Gradle failed before the tests finished. Fix the problems in buildErrors and run again.',
      durationSeconds,
      buildErrors: outcome.buildErrors,
      ...withTail(outcome.outputTail),
    };
  }
  return outcome;
}

/**
 * Runs the unit tests of one module and summarizes the outcome.
 *
 * With `classUnderTest`, or without `tests`, and when `modulesWithoutKover` is set, the tests run
 * in the Gradle build of the module's Kover report, which runs every test of the module:
 * - with `classUnderTest`, a passing run returns `classCoverage`, which reflects all tests in the
 *   module, and the test results are narrowed to `tests`;
 * - without `tests`, a passing run returns module `coverage` and `delta` since the stored
 *   baseline, and updates the baseline.
 *
 * Otherwise, and when the Kover build cannot answer the call, the test task runs on its own, with
 * the `--tests` filter.
 *
 * @throws UserError when the input is invalid or the module does not exist
 */
export async function runTests(
  context: RunTestsContext,
  input: RunTestsInput,
): Promise<RunTestsResult> {
  validate(input);
  const module = await findModule(context.projectDir, input.module);
  const taskName = unitTestTaskName(module.kind, input.variant);
  const task = `${module.path === ':' ? '' : module.path}:${taskName}`;
  const timeoutSeconds = input.timeoutSeconds ?? DEFAULT_TIMEOUT_SECONDS;
  const resultsDir = path.join(context.projectDir, module.dir, 'build', 'test-results', taskName);
  const testRun: TestRun = {
    context,
    input,
    moduleDir: module.dir,
    task,
    resultsDir,
    timeoutSeconds,
  };

  let koverOutcome: KoverOutcome | undefined;
  if (
    context.modulesWithoutKover !== undefined &&
    (input.classUnderTest !== undefined || input.tests === undefined)
  ) {
    const measured = await runWithCoverage(testRun, context.modulesWithoutKover);
    if (!('report' in measured)) {
      return measured;
    }
    koverOutcome = measured;
  }

  const args = [
    task,
    ...(input.tests === undefined ? [] : ['--tests', input.tests]),
    '--rerun-tasks',
    '--console=plain',
  ];
  await clearTestResults(resultsDir);
  const run = await context.runGradle(args, {
    timeoutMs: timeoutSeconds * 1000,
    ...(context.signal === undefined ? {} : { signal: context.signal }),
  });

  const durationSeconds = seconds(run.durationMs + (koverOutcome?.durationSeconds ?? 0) * 1000);
  const tail = withTail(tailOf(run.output, OUTPUT_TAIL_LINES));

  if (run.cancelled) {
    return {
      task,
      status: 'cancelled',
      detail: 'The run was cancelled before Gradle finished.',
      durationSeconds,
      ...tail,
    };
  }
  if (run.timedOut) {
    return {
      task,
      status: 'timed_out',
      detail: `Gradle did not finish within ${timeoutSeconds} seconds and was stopped. Narrow the tests filter or pass a larger timeoutSeconds.`,
      durationSeconds,
      ...tail,
    };
  }

  const succeeded = run.exitCode === 0;
  if (succeeded || reportsFailingTests(run.output)) {
    const summary = await readTestResults(resultsDir);
    if (summary !== null && summary.totals.tests > 0) {
      const result = await testResult(testRun, summary, durationSeconds);
      if (result.status === 'passed' && koverOutcome !== undefined) {
        await addCoverage(result, testRun, koverOutcome);
      }
      return result;
    }
    if (succeeded) {
      return {
        task,
        status: 'no_tests',
        detail:
          'Gradle finished, but the task produced no test results. The module may have no unit tests.',
        durationSeconds,
        ...tail,
      };
    }
  }
  if (reportsNoMatchingTests(run.output)) {
    return {
      task,
      status: 'no_tests',
      detail: `No test matched the filter "${input.tests ?? ''}". Check the package and class name.`,
      durationSeconds,
      ...tail,
    };
  }
  const buildErrors = extractBuildErrors(run.output, context.projectDir);
  const isAmbiguous = reportsAmbiguousTask(run.output);
  const isMissing = reportsMissingTask(run.output);
  const candidateVariants = isAmbiguous ? extractCandidateVariants(run.output) : [];
  let detail =
    'Gradle failed before the tests finished. Fix the problems in buildErrors and run again.';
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
    task,
    status: 'build_failed',
    detail,
    durationSeconds,
    ...(buildErrors.length === 0 ? {} : { buildErrors }),
    ...tail,
  };
}
