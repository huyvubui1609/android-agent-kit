/**
 * The log that `gradle-call.ts` writes for a control run, one JSON record per
 * line, and the summary that the evaluation reports are built from.
 *
 * A control run is a run without the kit: the agent calls Gradle itself.
 */

/** The result of one test class, read from the JUnit XML report that Gradle wrote for it. */
export interface SuiteResult {
  /** Fully qualified name of the test class. */
  name: string;
  tests: number;
  /** Tests that failed an assertion or threw. */
  failed: number;
  skipped: number;
}

export interface GradleCallRecord {
  /** ISO timestamp of the moment Gradle was started. */
  startedAt: string;
  durationMs: number;
  /** The arguments that were passed to Gradle. */
  arguments: string[];
  /** Exit code of Gradle, or null when the process did not exit by itself. */
  exitCode: number | null;
  /** Characters written to stdout and stderr for the agent. Absent in older logs. */
  outputChars?: number;
  /** The tasks that Gradle reported as failed. */
  failedTasks: string[];
  /** The test classes that this call ran. */
  suites: SuiteResult[];
}

export interface GradleRunSummary {
  gradleCalls: number;
  /** Calls that ran at least one test class. */
  callsWithTests: number;
  /** Calls in which a compile task failed. */
  callsWithCompileFailure: number;
  /** Calls that failed for another reason than a compile task or a failing test. */
  callsWithOtherFailure: number;
  /** Seconds from the start of the first call to the end of the last one. */
  wallClockSeconds: number;
  /** Seconds spent inside Gradle. */
  gradleSeconds: number;
  /** Total characters written to stdout and stderr across calls (0 for logs without outputChars). */
  outputChars: number;
  /** For each test class, its first run. This is the result before any iteration. */
  firstRuns: SuiteResult[];
  /** For each test class, its last run. This is the result after iteration. */
  lastRuns: SuiteResult[];
}

function attribute(tag: string, name: string): string | null {
  return new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1] ?? null;
}

function count(tag: string, name: string): number {
  const value = Number(attribute(tag, name));
  return Number.isFinite(value) ? value : 0;
}

/**
 * Reads the totals of a JUnit XML report, as Gradle writes them in the
 * attributes of the `testsuite` element. Returns null for other content.
 */
export function parseSuiteReport(xml: string): SuiteResult | null {
  const tag = /<testsuite\b[^>]*>/.exec(xml)?.[0];
  const name = tag === undefined ? null : attribute(tag, 'name');
  if (tag === undefined || name === null) {
    return null;
  }
  return {
    name,
    tests: count(tag, 'tests'),
    failed: count(tag, 'failures') + count(tag, 'errors'),
    skipped: count(tag, 'skipped'),
  };
}

/** Lists the tasks that Gradle reported as failed in its console output. */
export function findFailedTasks(output: string): string[] {
  return [...output.matchAll(/^> Task (\S+) FAILED\s*$/gm)].map((match) => match[1] ?? '');
}

/** Parses a log file. Blank lines are skipped. */
export function parseGradleLog(text: string): GradleCallRecord[] {
  return text
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line) as GradleCallRecord);
}

function isCompileTask(task: string): boolean {
  return /:(?:compile|kapt|ksp)[^:]*$/i.test(task);
}

/** Turns the records of one control run into its numbers. */
export function summarizeGradleRun(records: readonly GradleCallRecord[]): GradleRunSummary {
  const firstBySuite = new Map<string, SuiteResult>();
  const lastBySuite = new Map<string, SuiteResult>();
  let callsWithCompileFailure = 0;
  let callsWithOtherFailure = 0;
  for (const record of records) {
    for (const suite of record.suites) {
      if (!firstBySuite.has(suite.name)) {
        firstBySuite.set(suite.name, suite);
      }
      lastBySuite.set(suite.name, suite);
    }
    if (record.failedTasks.some(isCompileTask)) {
      callsWithCompileFailure += 1;
    } else if (record.exitCode !== 0 && !record.suites.some((suite) => suite.failed > 0)) {
      callsWithOtherFailure += 1;
    }
  }

  const first = records[0];
  const last = records[records.length - 1];
  const wallClockMs =
    first === undefined || last === undefined
      ? 0
      : Date.parse(last.startedAt) + last.durationMs - Date.parse(first.startedAt);

  return {
    gradleCalls: records.length,
    callsWithTests: records.filter((record) => record.suites.length > 0).length,
    callsWithCompileFailure,
    callsWithOtherFailure,
    wallClockSeconds: Math.round(wallClockMs / 1000),
    gradleSeconds: Math.round(records.reduce((sum, record) => sum + record.durationMs, 0) / 1000),
    outputChars: records.reduce((sum, record) => sum + (record.outputChars ?? 0), 0),
    firstRuns: [...firstBySuite.values()],
    lastRuns: [...lastBySuite.values()],
  };
}
