import { describe, expect, it } from 'vitest';
import {
  findFailedTasks,
  parseGradleLog,
  parseSuiteReport,
  summarizeGradleRun,
  type GradleCallRecord,
  type SuiteResult,
} from './gradle-log.ts';
import { findStartMark, secondsFromStart } from './run-files.ts';

function suite(name: string, tests: number, failed = 0, skipped = 0): SuiteResult {
  return { name, tests, failed, skipped };
}

function call(
  startedAt: string,
  durationMs: number,
  exitCode: number | null,
  suites: SuiteResult[],
  failedTasks: string[] = [],
): GradleCallRecord {
  return { startedAt, durationMs, arguments: [':app:test'], exitCode, failedTasks, suites };
}

describe('parseSuiteReport', () => {
  it('reads the totals of a Gradle JUnit report', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<testsuite name="com.example.FooTest" tests="5" skipped="1" failures="2" errors="1" timestamp="2026-01-01T10:00:00" hostname="pc" time="0.4">
  <properties/>
  <testcase name="adds" classname="com.example.FooTest" time="0.1"/>
</testsuite>`;

    expect(parseSuiteReport(xml)).toEqual({
      name: 'com.example.FooTest',
      tests: 5,
      failed: 3,
      skipped: 1,
    });
  });

  it('counts a missing attribute as zero', () => {
    expect(parseSuiteReport('<testsuite name="FooTest" tests="2">')).toEqual({
      name: 'FooTest',
      tests: 2,
      failed: 0,
      skipped: 0,
    });
  });

  it('returns null for a file that is not a test report', () => {
    expect(parseSuiteReport('<testsuites/>')).toBeNull();
    expect(parseSuiteReport('<testsuite tests="1">')).toBeNull();
  });
});

describe('findFailedTasks', () => {
  it('lists the failed tasks of the console output, with either line ending', () => {
    const output = [
      '> Task :core:data:compileDebugKotlin',
      '> Task :core:data:compileDebugUnitTestKotlin FAILED',
      'e: file:///Foo.kt:3:1 Unresolved reference',
      '> Task :app:testDebugUnitTest FAILED',
    ].join('\r\n');

    expect(findFailedTasks(output)).toEqual([
      ':core:data:compileDebugUnitTestKotlin',
      ':app:testDebugUnitTest',
    ]);
  });

  it('returns nothing for a build that passed', () => {
    expect(findFailedTasks('> Task :app:testDebugUnitTest\nBUILD SUCCESSFUL in 4s')).toEqual([]);
  });
});

describe('summarizeGradleRun', () => {
  const RUN: GradleCallRecord[] = [
    call('2026-01-01T10:00:00.000Z', 30_000, 1, [], [':app:compileDebugUnitTestKotlin']),
    call(
      '2026-01-01T10:01:00.000Z',
      20_000,
      1,
      [suite('a.FooTest', 4, 1)],
      [':app:testDebugUnitTest'],
    ),
    call('2026-01-01T10:02:00.000Z', 10_000, 0, [suite('a.FooTest', 4)]),
    call('2026-01-01T10:03:00.000Z', 10_000, 0, [suite('a.BarTest', 3)]),
    call('2026-01-01T10:04:00.000Z', 5_000, 1, []),
    call('2026-01-01T10:05:00.000Z', 15_000, 0, [suite('a.BarTest', 3), suite('a.FooTest', 4)]),
  ];

  it('counts the calls and the kinds of failure', () => {
    const summary = summarizeGradleRun(RUN);

    expect(summary.gradleCalls).toBe(6);
    expect(summary.callsWithTests).toBe(4);
    expect(summary.callsWithCompileFailure).toBe(1);
    expect(summary.callsWithOtherFailure).toBe(1);
  });

  it('measures the time from the first call to the end of the last one', () => {
    const summary = summarizeGradleRun(RUN);

    expect(summary.wallClockSeconds).toBe(315);
    expect(summary.gradleSeconds).toBe(90);
  });

  it('keeps the first and the last run of each test class', () => {
    const summary = summarizeGradleRun(RUN);

    expect(summary.firstRuns).toEqual([suite('a.FooTest', 4, 1), suite('a.BarTest', 3)]);
    expect(summary.lastRuns).toEqual([suite('a.FooTest', 4), suite('a.BarTest', 3)]);
  });

  it('returns zeros for an empty log', () => {
    expect(summarizeGradleRun([])).toEqual({
      gradleCalls: 0,
      callsWithTests: 0,
      callsWithCompileFailure: 0,
      callsWithOtherFailure: 0,
      wallClockSeconds: 0,
      gradleSeconds: 0,
      outputChars: 0,
      firstRuns: [],
      lastRuns: [],
    });
  });

  it('sums outputChars and treats old records without outputChars as zero', () => {
    const withChars: GradleCallRecord[] = [
      { ...call('2026-01-01T10:00:00.000Z', 100, 0, []), outputChars: 4200 },
      call('2026-01-01T10:00:01.000Z', 100, 0, []),
      { ...call('2026-01-01T10:00:02.000Z', 100, 0, []), outputChars: 800 },
    ];

    expect(summarizeGradleRun(withChars).outputChars).toBe(5000);
    expect(summarizeGradleRun(RUN).outputChars).toBe(0);
  });
});

describe('parseGradleLog', () => {
  it('reads one record per line and skips blank lines', () => {
    const record = call('2026-01-01T10:00:00.000Z', 1_000, 0, []);

    expect(parseGradleLog(`${JSON.stringify(record)}\n\n${JSON.stringify(record)}\n`)).toEqual([
      record,
      record,
    ]);
  });
});

describe('start mark', () => {
  const MARKS = [
    '{"mark":"note","at":"2026-01-01T09:00:00.000Z"}',
    '{"mark":"start","at":"2026-01-01T09:59:00.000Z"}',
    '{"mark":"start","at":"2026-01-01T10:30:00.000Z"}',
    '',
  ].join('\n');

  it('is the first mark named start', () => {
    expect(findStartMark(MARKS)).toBe(Date.parse('2026-01-01T09:59:00.000Z'));
    expect(findStartMark('{"mark":"note","at":"2026-01-01T09:00:00.000Z"}\n')).toBeNull();
  });

  it('gives the seconds to the end of the last call', () => {
    const calls = [
      { startedAt: '2026-01-01T10:00:00.000Z', durationMs: 5_000 },
      { startedAt: '2026-01-01T10:01:00.000Z', durationMs: 30_000 },
    ];

    expect(secondsFromStart(MARKS, calls)).toBe(150);
    expect(secondsFromStart(null, calls)).toBeNull();
    expect(secondsFromStart(MARKS, [])).toBeNull();
  });
});
