import path from 'node:path';
import { UserError } from '../errors.js';
import {
  extractBuildErrors,
  reportsFailingTests,
  reportsMissingTask,
  reportsNoMatchingTests,
  tailOf,
} from '../gradle/build-output.js';
import { runKoverReport } from '../gradle/kover.js';
import { findModule, type ModuleKind } from '../gradle/modules.js';
import type { GradleRunner } from '../gradle/runner.js';
import { MODULE_PATH_PATTERN } from '../gradle/settings.js';
import {
  clearTestResults,
  readTestResults,
  type PrintedException,
  type TestFailure,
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
   * Shared cache of modules known to lack Kover. When provided, passing runs
   * measure coverage for `classUnderTest` or for whole-module runs.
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

/**
 * Runs the unit tests of one module and summarizes the outcome.
 *
 * When `modulesWithoutKover` is set and the tests pass:
 * - with `classUnderTest`, runs a full-module Kover report (no `--tests` filter)
 *   so the returned `classCoverage` reflects all tests in the module.
 * - without `tests`, runs a full-module Kover report and returns module
 *   `coverage` and `delta` since the stored baseline (updating the baseline).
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

  const args = [
    task,
    ...(input.tests === undefined ? [] : ['--tests', input.tests]),
    '--rerun-tasks',
    '--console=plain',
  ];
  const resultsDir = path.join(context.projectDir, module.dir, 'build', 'test-results', taskName);
  await clearTestResults(resultsDir);
  const run = await context.runGradle(args, {
    timeoutMs: timeoutSeconds * 1000,
    ...(context.signal === undefined ? {} : { signal: context.signal }),
  });

  let totalMs = run.durationMs;
  const durationOf = () => Math.round(totalMs / 100) / 10;
  const tail = tailOf(run.output, OUTPUT_TAIL_LINES);
  const withTail = tail === '' ? {} : { outputTail: tail };

  if (run.cancelled) {
    return {
      task,
      status: 'cancelled',
      detail: 'The run was cancelled before Gradle finished.',
      durationSeconds: durationOf(),
      ...withTail,
    };
  }
  if (run.timedOut) {
    return {
      task,
      status: 'timed_out',
      detail: `Gradle did not finish within ${timeoutSeconds} seconds and was stopped. Narrow the tests filter or pass a larger timeoutSeconds.`,
      durationSeconds: durationOf(),
      ...withTail,
    };
  }

  const succeeded = run.exitCode === 0;
  if (succeeded || reportsFailingTests(run.output)) {
    const summary = await readTestResults(resultsDir);
    if (summary !== null && summary.totals.tests > 0) {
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
          : await checkModuleTestFiles(context.projectDir, module.dir, {
              classNames: ranClasses.length > 0 ? ranClasses : undefined,
              filter: input.tests,
              maxFindings: MAX_RUN_TEST_FINDINGS,
            });

      const result: RunTestsResult = {
        task,
        status: failed ? 'failed' : 'passed',
        detail: failed
          ? `${totals.failed} of ${totals.tests} tests failed.`
          : `${totals.passed} of ${totals.tests} tests passed, ${totals.skipped} skipped.`,
        durationSeconds: durationOf(),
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

      const wantCoverage =
        !failed &&
        context.modulesWithoutKover !== undefined &&
        (input.classUnderTest !== undefined || input.tests === undefined);
      if (wantCoverage && context.modulesWithoutKover !== undefined) {
        // Always measure the full module (never with --tests) so class coverage includes all tests.
        const outcome = await runKoverReport(
          {
            projectDir: context.projectDir,
            runGradle: context.runGradle,
            signal: context.signal,
            modulesWithoutKover: context.modulesWithoutKover,
          },
          {
            module: input.module,
            variant: input.variant,
            timeoutSeconds,
          },
        );
        totalMs += outcome.durationSeconds * 1000;
        result.durationSeconds = durationOf();

        if (outcome.report === null) {
          result.coverageNote = outcome.detail;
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

      return result;
    }
    if (succeeded) {
      return {
        task,
        status: 'no_tests',
        detail:
          'Gradle finished, but the task produced no test results. The module may have no unit tests.',
        durationSeconds: durationOf(),
        ...withTail,
      };
    }
  }
  if (reportsNoMatchingTests(run.output)) {
    return {
      task,
      status: 'no_tests',
      detail: `No test matched the filter "${input.tests ?? ''}". Check the package and class name.`,
      durationSeconds: durationOf(),
      ...withTail,
    };
  }
  const buildErrors = extractBuildErrors(run.output, context.projectDir);
  return {
    task,
    status: 'build_failed',
    detail: reportsMissingTask(run.output)
      ? `Gradle has no task ${task}. A module with product flavors needs the full variant, such as "demoDebug". buildErrors lists the candidates that Gradle found.`
      : 'Gradle failed before the tests finished. Fix the problems in buildErrors and run again.',
    durationSeconds: durationOf(),
    ...(buildErrors.length === 0 ? {} : { buildErrors }),
    ...withTail,
  };
}
