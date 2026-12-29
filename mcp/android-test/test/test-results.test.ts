import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MAX_FAILURES, readTestResults, summarizeReports } from '../src/gradle/test-results.js';
import { createTempDir, removeTempDir, writeFiles } from './helpers/temp-project.js';

const DATA_DIR = fileURLToPath(new URL('./data/', import.meta.url));

async function sample(name: string): Promise<string> {
  return readFile(path.join(DATA_DIR, name), 'utf8');
}

function suite(testCases: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<testsuite name="s">${testCases}</testsuite>`;
}

describe('summarizeReports', () => {
  it('counts the tests of a passing Gradle report', async () => {
    expect(summarizeReports([await sample('passing-suite.xml')])).toEqual({
      totals: { tests: 3, passed: 3, failed: 0, skipped: 0 },
      failures: [],
      omittedFailures: 0,
      skippedTests: [],
    });
  });

  it('reports a failure with its message and the frame from the test', async () => {
    expect(summarizeReports([await sample('failing-suite.xml')])).toEqual({
      totals: { tests: 3, passed: 1, failed: 1, skipped: 1 },
      failures: [
        {
          className: 'fixture.greeter.GreeterTest',
          testName: 'greet shouts the name',
          type: 'org.opentest4j.AssertionFailedError',
          message:
            'org.opentest4j.AssertionFailedError: expected: <HELLO, ADA!> but was: <Hello, Ada!>',
          stack: ['fixture.greeter.GreeterTest.greet shouts the name(GreeterTest.kt:18)'],
        },
      ],
      omittedFailures: 0,
      skippedTests: ['fixture.greeter.GreeterTest.greet supports other languages'],
    });
  });

  it('adds up several reports', async () => {
    const reports = [await sample('passing-suite.xml'), await sample('failing-suite.xml')];

    expect(summarizeReports(reports).totals).toEqual({
      tests: 6,
      passed: 4,
      failed: 1,
      skipped: 1,
    });
  });

  it('counts an <error> as a failure and keeps its type', () => {
    const report = suite(
      `<testcase name="loads()" classname="a.LoaderTest">
         <error message="boom" type="java.lang.IllegalStateException">java.lang.IllegalStateException: boom
\tat a.Loader.load(Loader.kt:7)
\tat a.LoaderTest.loads(LoaderTest.kt:12)
\tat java.base/java.lang.reflect.Method.invoke(Method.java:569)</error>
       </testcase>`,
    );

    expect(summarizeReports([report]).failures).toEqual([
      {
        className: 'a.LoaderTest',
        testName: 'loads',
        type: 'java.lang.IllegalStateException',
        message: 'boom',
        stack: ['a.Loader.load(Loader.kt:7)', 'a.LoaderTest.loads(LoaderTest.kt:12)'],
      },
    ]);
  });

  it('falls back to the first line of the stack trace when there is no message attribute', () => {
    const report = suite(
      `<testcase name="t" classname="a.T"><failure>java.lang.AssertionError: no attribute
\tat a.T.t(T.kt:3)</failure></testcase>`,
    );

    expect(summarizeReports([report]).failures[0]).toMatchObject({
      type: null,
      message: 'java.lang.AssertionError: no attribute',
    });
  });

  it('keeps framework frames when the stack trace has no other frame', () => {
    const report = suite(
      `<testcase name="t" classname="a.T"><failure message="m" type="x.Y">x.Y: m
\tat org.junit.jupiter.api.Assertions.fail(Assertions.java:1)</failure></testcase>`,
    );

    expect(summarizeReports([report]).failures[0]?.stack).toEqual([
      'org.junit.jupiter.api.Assertions.fail(Assertions.java:1)',
    ]);
  });

  it('truncates a very long failure message', () => {
    const report = suite(
      `<testcase name="t" classname="a.T"><failure message="${'x'.repeat(5000)}" type="x.Y"/></testcase>`,
    );

    const message = summarizeReports([report]).failures[0]?.message ?? '';

    expect(message).toHaveLength(2000 + '… (truncated)'.length);
    expect(message.endsWith('… (truncated)')).toBe(true);
  });

  it('reads a report with a <testsuites> root', () => {
    const report = `<testsuites><testsuite name="a"><testcase name="one" classname="a.A"/></testsuite>
      <testsuite name="b"><testcase name="two" classname="b.B"><skipped/></testcase></testsuite></testsuites>`;

    expect(summarizeReports([report]).totals).toEqual({
      tests: 2,
      passed: 1,
      failed: 0,
      skipped: 1,
    });
  });

  it(`returns at most ${MAX_FAILURES} failures and counts the rest`, () => {
    const cases = Array.from(
      { length: MAX_FAILURES + 5 },
      (_, index) =>
        `<testcase name="t${index}" classname="a.T"><failure message="m" type="x.Y">x.Y: m</failure></testcase>`,
    ).join('');

    const summary = summarizeReports([suite(cases)]);

    expect(summary.totals.failed).toBe(MAX_FAILURES + 5);
    expect(summary.failures).toHaveLength(MAX_FAILURES);
    expect(summary.omittedFailures).toBe(5);
  });

  it('returns zero counts for a report without test cases', () => {
    expect(summarizeReports([suite('')]).totals).toEqual({
      tests: 0,
      passed: 0,
      failed: 0,
      skipped: 0,
    });
  });
});

describe('readTestResults', () => {
  let resultsDir: string;

  beforeEach(async () => {
    resultsDir = await createTempDir('results-');
  });

  afterEach(async () => {
    await removeTempDir(resultsDir);
  });

  it('reads every XML report in the directory and ignores other entries', async () => {
    await writeFiles(resultsDir, {
      'TEST-a.xml': await sample('passing-suite.xml'),
      'TEST-b.xml': await sample('failing-suite.xml'),
      'binary/results.bin': 'not xml',
      'notes.txt': 'not xml',
    });

    expect((await readTestResults(resultsDir))?.totals).toEqual({
      tests: 6,
      passed: 4,
      failed: 1,
      skipped: 1,
    });
  });

  it('returns null for a directory without reports', async () => {
    expect(await readTestResults(resultsDir)).toBeNull();
  });

  it('returns null for a directory that does not exist', async () => {
    expect(await readTestResults(path.join(resultsDir, 'missing'))).toBeNull();
  });
});
