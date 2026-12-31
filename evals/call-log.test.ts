import { describe, expect, it } from 'vitest';
import { countTestFunctions, parseLog, summarizeRun, type CallRecord } from './call-log.ts';

function call(
  startedAt: string,
  durationMs: number,
  tool: string,
  args: Record<string, string | number>,
  result: Record<string, unknown> | null,
  isError = false,
): CallRecord {
  return { startedAt, durationMs, tool, arguments: args, isError, result };
}

function testRun(status: string, tests: number, passed: number): Record<string, unknown> {
  return { status, totals: { tests, passed, failed: tests - passed, skipped: 0 } };
}

function coverage(covered: number, missed: number, linePercent: number): Record<string, unknown> {
  return {
    status: 'ok',
    coverage: {
      lines: { covered, missed, percent: linePercent },
      branches: { covered: 1, missed: 1, percent: 50 },
    },
  };
}

const RUN: CallRecord[] = [
  call('2026-01-01T10:00:00.000Z', 1_000, 'list_modules', {}, { modules: [] }),
  call(
    '2026-01-01T10:00:10.000Z',
    60_000,
    'coverage_delta',
    { module: ':app' },
    coverage(10, 30, 25),
  ),
  call(
    '2026-01-01T10:05:00.000Z',
    20_000,
    'run_tests',
    { module: ':app', tests: 'a.FooTest' },
    { status: 'build_failed', totals: null },
  ),
  call(
    '2026-01-01T10:07:00.000Z',
    30_000,
    'run_tests',
    { module: ':app', tests: 'a.FooTest' },
    testRun('failed', 4, 3),
  ),
  call(
    '2026-01-01T10:09:00.000Z',
    30_000,
    'run_tests',
    { module: ':app', tests: 'a.FooTest' },
    testRun('passed', 4, 4),
  ),
  call(
    '2026-01-01T10:12:00.000Z',
    25_000,
    'run_tests',
    { module: ':app', tests: 'a.BarTest' },
    testRun('passed', 2, 2),
  ),
  call(
    '2026-01-01T10:14:00.000Z',
    45_000,
    'run_tests',
    { module: ':app' },
    testRun('passed', 20, 20),
  ),
  call(
    '2026-01-01T10:16:00.000Z',
    50_000,
    'coverage_delta',
    { module: ':app' },
    coverage(22, 18, 55),
  ),
];

describe('summarizeRun', () => {
  const summary = summarizeRun(RUN);

  it('counts the calls, in total and by tool', () => {
    expect(summary.toolCalls).toBe(8);
    expect(summary.callsByTool).toEqual({ list_modules: 1, coverage_delta: 2, run_tests: 5 });
  });

  it('measures wall-clock time from the first call to the end of the last one', () => {
    expect(summary.wallClockSeconds).toBe(16 * 60 + 50);
    expect(summary.toolSeconds).toBe(261);
  });

  it('keeps the first run of each tests filter, which is the result before iteration', () => {
    expect(summary.firstRuns).toEqual([
      { filter: 'a.FooTest', status: 'build_failed', tests: 0, passed: 0, failed: 0 },
      { filter: 'a.BarTest', status: 'passed', tests: 2, passed: 2, failed: 0 },
      { filter: null, status: 'passed', tests: 20, passed: 20, failed: 0 },
    ]);
  });

  it('keeps the last run of each tests filter, which is the result after iteration', () => {
    expect(summary.lastRuns).toEqual([
      { filter: 'a.FooTest', status: 'passed', tests: 4, passed: 4, failed: 0 },
      { filter: 'a.BarTest', status: 'passed', tests: 2, passed: 2, failed: 0 },
      { filter: null, status: 'passed', tests: 20, passed: 20, failed: 0 },
    ]);
    expect(summary.testRuns).toHaveLength(5);
  });

  it('takes coverage from the first and the last successful measurement', () => {
    expect(summary.coverageBefore).toEqual({
      linePercent: 25,
      branchPercent: 50,
      coveredLines: 10,
      missedLines: 30,
    });
    expect(summary.coverageAfter).toMatchObject({ linePercent: 55, coveredLines: 22 });
  });

  it('reports no coverage after when coverage was measured once', () => {
    expect(summarizeRun(RUN.slice(0, 2))).toMatchObject({
      coverageBefore: { linePercent: 25 },
      coverageAfter: null,
    });
  });

  it('ignores a coverage call that did not succeed', () => {
    const failed = call(
      '2026-01-01T10:20:00.000Z',
      1_000,
      'coverage_delta',
      {},
      { status: 'tests_failed' },
    );

    expect(summarizeRun([...RUN, failed]).coverageAfter).toMatchObject({ linePercent: 55 });
  });

  it('marks a call that returned an error', () => {
    const errored = call('2026-01-01T10:00:00.000Z', 5, 'run_tests', { module: ':x' }, null, true);

    expect(summarizeRun([errored]).testRuns).toEqual([
      { filter: null, status: 'error', tests: 0, passed: 0, failed: 0 },
    ]);
  });

  it('returns zeros for an empty log', () => {
    expect(summarizeRun([])).toEqual({
      toolCalls: 0,
      callsByTool: {},
      wallClockSeconds: 0,
      toolSeconds: 0,
      outputChars: 0,
      testRuns: [],
      firstRuns: [],
      lastRuns: [],
      coverageBefore: null,
      coverageAfter: null,
    });
  });

  it('sums outputChars and treats old records without outputChars as zero', () => {
    const withChars: CallRecord[] = [
      { ...call('2026-01-01T10:00:00.000Z', 100, 'find_untested', {}, null), outputChars: 1200 },
      call('2026-01-01T10:00:01.000Z', 100, 'run_tests', {}, null),
      { ...call('2026-01-01T10:00:02.000Z', 100, 'run_tests', {}, null), outputChars: 350 },
    ];

    expect(summarizeRun(withChars).outputChars).toBe(1550);
    expect(summarizeRun(RUN).outputChars).toBe(0);
  });
});

describe('parseLog', () => {
  it('reads one record per line and skips blank lines', () => {
    const text = `${JSON.stringify(RUN[0])}\n\n${JSON.stringify(RUN[1])}\n`;

    expect(parseLog(text)).toEqual(RUN.slice(0, 2));
  });
});

describe('countTestFunctions', () => {
  it('counts @Test and @ParameterizedTest annotations, with or without a package', () => {
    const source = `
      class FooTest {
          @Test fun one() {}
          @ParameterizedTest
          fun two(value: Int) {}
          @org.junit.jupiter.api.Test fun three() {}
      }`;

    expect(countTestFunctions(source)).toBe(3);
  });

  it('ignores annotations in comments and other annotations that start with Test', () => {
    const source = `
      // @Test fun commentedOut() {}
      /* @Test
         fun alsoCommentedOut() {} */
      @TestInstance(TestInstance.Lifecycle.PER_CLASS)
      class FooTest {
          @Test fun real() {}
      }`;

    expect(countTestFunctions(source)).toBe(1);
  });
});
