/**
 * The log that `mcp-call.ts` writes, one JSON record per line, and the summary
 * that the evaluation reports are built from.
 */

export interface CallRecord {
  /** ISO timestamp of the moment the call was sent. */
  startedAt: string;
  durationMs: number;
  tool: string;
  arguments: Record<string, string | number>;
  /** True when the tool returned an error or the call itself failed. */
  isError: boolean;
  /** Characters written to stdout and stderr for the agent. Absent in older logs. */
  outputChars?: number;
  /** The structured result of the tool, or null when it had none. */
  result: Record<string, unknown> | null;
}

export interface TestRunSummary {
  /** The `tests` filter of the call, or null for a run of the whole module. */
  filter: string | null;
  status: string;
  tests: number;
  passed: number;
  failed: number;
}

export interface CoveragePoint {
  linePercent: number | null;
  branchPercent: number | null;
  coveredLines: number;
  missedLines: number;
}

export interface RunSummary {
  toolCalls: number;
  callsByTool: Record<string, number>;
  /** Seconds from the start of the first call to the end of the last one. */
  wallClockSeconds: number;
  /** Seconds spent inside tool calls, which is mostly Gradle. */
  toolSeconds: number;
  /** Total characters written to stdout and stderr across calls (0 for logs without outputChars). */
  outputChars: number;
  /** Every run_tests call, in order. */
  testRuns: TestRunSummary[];
  /** For each tests filter, its first run. This is the result before any iteration. */
  firstRuns: TestRunSummary[];
  /** For each tests filter, its last run. This is the result after iteration. */
  lastRuns: TestRunSummary[];
  /** Coverage at the first and at the last successful coverage_delta call. */
  coverageBefore: CoveragePoint | null;
  coverageAfter: CoveragePoint | null;
}

function numberAt(value: unknown, ...keys: string[]): number | null {
  let current = value;
  for (const key of keys) {
    if (typeof current !== 'object' || current === null) {
      return null;
    }
    current = (current as Record<string, unknown>)[key];
  }
  return typeof current === 'number' ? current : null;
}

function toTestRun(record: CallRecord): TestRunSummary {
  const filter = record.arguments.tests;
  const status = record.result?.status;
  return {
    filter: typeof filter === 'string' ? filter : null,
    status: record.isError || typeof status !== 'string' ? 'error' : status,
    tests: numberAt(record.result, 'totals', 'tests') ?? 0,
    passed: numberAt(record.result, 'totals', 'passed') ?? 0,
    failed: numberAt(record.result, 'totals', 'failed') ?? 0,
  };
}

function toCoveragePoint(record: CallRecord): CoveragePoint {
  return {
    linePercent: numberAt(record.result, 'coverage', 'lines', 'percent'),
    branchPercent: numberAt(record.result, 'coverage', 'branches', 'percent'),
    coveredLines: numberAt(record.result, 'coverage', 'lines', 'covered') ?? 0,
    missedLines: numberAt(record.result, 'coverage', 'lines', 'missed') ?? 0,
  };
}

/** Parses a log file. Blank lines are skipped. */
export function parseLog(text: string): CallRecord[] {
  return text
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line) as CallRecord);
}

/**
 * Counts the test functions in Kotlin or Java source: the `@Test` and
 * `@ParameterizedTest` annotations, with or without a package, outside comments.
 */
export function countTestFunctions(source: string): number {
  const withoutComments = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  return withoutComments.match(/@(?:[\w.]+\.)?(?:Test|ParameterizedTest)\b/g)?.length ?? 0;
}

/** Turns the records of one evaluation run into its numbers. */
export function summarizeRun(records: readonly CallRecord[]): RunSummary {
  const callsByTool: Record<string, number> = {};
  for (const record of records) {
    callsByTool[record.tool] = (callsByTool[record.tool] ?? 0) + 1;
  }

  const testRuns = records.filter((record) => record.tool === 'run_tests').map(toTestRun);
  const firstByFilter = new Map<string | null, TestRunSummary>();
  const lastByFilter = new Map<string | null, TestRunSummary>();
  for (const run of testRuns) {
    if (!firstByFilter.has(run.filter)) {
      firstByFilter.set(run.filter, run);
    }
    lastByFilter.set(run.filter, run);
  }

  const coverage = records
    .filter((record) => record.tool === 'coverage_delta' && record.result?.status === 'ok')
    .map(toCoveragePoint);

  const first = records[0];
  const last = records[records.length - 1];
  const wallClockMs =
    first === undefined || last === undefined
      ? 0
      : Date.parse(last.startedAt) + last.durationMs - Date.parse(first.startedAt);

  return {
    toolCalls: records.length,
    callsByTool,
    wallClockSeconds: Math.round(wallClockMs / 1000),
    toolSeconds: Math.round(records.reduce((sum, record) => sum + record.durationMs, 0) / 1000),
    outputChars: records.reduce((sum, record) => sum + (record.outputChars ?? 0), 0),
    testRuns,
    firstRuns: [...firstByFilter.values()],
    lastRuns: [...lastByFilter.values()],
    coverageBefore: coverage[0] ?? null,
    coverageAfter: coverage.length > 1 ? (coverage[coverage.length - 1] ?? null) : null,
  };
}
