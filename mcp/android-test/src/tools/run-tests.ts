import path from 'node:path';
import { UserError } from '../errors.js';
import {
  extractBuildErrors,
  reportsFailingTests,
  reportsMissingTask,
  reportsNoMatchingTests,
  tailOf,
} from '../gradle/build-output.js';
import { findModule, type ModuleKind } from '../gradle/modules.js';
import type { GradleRunner } from '../gradle/runner.js';
import { MODULE_PATH_PATTERN } from '../gradle/settings.js';
import { readTestResults, type TestFailure, type TestTotals } from '../gradle/test-results.js';

export const DEFAULT_TIMEOUT_SECONDS = 600;
export const MAX_TIMEOUT_SECONDS = 3600;

const VARIANT_PATTERN = /^[A-Za-z][A-Za-z0-9]{0,63}$/;
const MAX_FILTER_CHARS = 300;
// Matches ASCII control characters, which a test filter never needs.
// eslint-disable-next-line no-control-regex
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/;
const OUTPUT_TAIL_LINES = 40;

export interface RunTestsInput {
  module: string;
  variant?: string | undefined;
  tests?: string | undefined;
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
  /** Test counts, or null when no test results were produced. */
  totals: TestTotals | null;
  failures: TestFailure[];
  omittedFailures: number;
  /** Skipped tests as `Class.test name`. At most 25. */
  skippedTests: string[];
  /** Compiler errors and Gradle's failure reason, when the build failed. */
  buildErrors: string[];
  /** End of the Gradle output, when the run neither passed nor failed on tests. */
  outputTail: string;
}

export interface RunTestsContext {
  projectDir: string;
  runGradle: GradleRunner;
  signal?: AbortSignal | undefined;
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
    const filter = input.tests;
    if (
      filter.trim() === '' ||
      filter.length > MAX_FILTER_CHARS ||
      CONTROL_CHARACTERS.test(filter)
    ) {
      throw new UserError(
        `The tests filter must be 1 to ${MAX_FILTER_CHARS} printable characters, such as "com.example.LoginViewModelTest" or "com.example.*".`,
      );
    }
    if (filter.startsWith('-')) {
      throw new UserError('The tests filter must not start with "-".');
    }
  }
}

/**
 * Runs the unit tests of one module and summarizes the outcome.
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
    '--console=plain',
  ];
  const run = await context.runGradle(args, {
    timeoutMs: timeoutSeconds * 1000,
    ...(context.signal === undefined ? {} : { signal: context.signal }),
  });

  const base = {
    task,
    durationSeconds: Math.round(run.durationMs / 100) / 10,
    totals: null,
    failures: [],
    omittedFailures: 0,
    skippedTests: [],
    buildErrors: [],
    outputTail: tailOf(run.output, OUTPUT_TAIL_LINES),
  } satisfies Partial<RunTestsResult>;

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
      detail: `Gradle did not finish within ${timeoutSeconds} seconds and was stopped. Narrow the tests filter or pass a larger timeoutSeconds.`,
    };
  }

  const succeeded = run.exitCode === 0;
  if (succeeded || reportsFailingTests(run.output)) {
    const resultsDir = path.join(context.projectDir, module.dir, 'build', 'test-results', taskName);
    const summary = await readTestResults(resultsDir);
    if (summary !== null && summary.totals.tests > 0) {
      const { totals, failures, omittedFailures, skippedTests } = summary;
      const failed = totals.failed > 0;
      return {
        ...base,
        status: failed ? 'failed' : 'passed',
        detail: failed
          ? `${totals.failed} of ${totals.tests} tests failed.`
          : `${totals.passed} of ${totals.tests} tests passed, ${totals.skipped} skipped.`,
        totals,
        failures,
        omittedFailures,
        skippedTests,
        outputTail: '',
      };
    }
    if (succeeded) {
      return {
        ...base,
        status: 'no_tests',
        detail:
          'Gradle finished, but the task produced no test results. The module may have no unit tests.',
      };
    }
  }
  if (reportsNoMatchingTests(run.output)) {
    return {
      ...base,
      status: 'no_tests',
      detail: `No test matched the filter "${input.tests ?? ''}". Check the package and class name.`,
    };
  }
  return {
    ...base,
    status: 'build_failed',
    detail: reportsMissingTask(run.output)
      ? `Gradle has no task ${task}. A module with product flavors needs the full variant, such as "demoDebug". buildErrors lists the candidates that Gradle found.`
      : 'Gradle failed before the tests finished. Fix the problems in buildErrors and run again.',
    buildErrors: extractBuildErrors(run.output, context.projectDir),
  };
}
