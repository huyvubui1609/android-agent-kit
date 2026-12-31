import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  MAX_FAILURES,
  MAX_PRINTED_EXCEPTIONS,
  readTestResults,
  summarizeReports,
} from '../src/gradle/test-results.js';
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
      printedExceptions: [],
      omittedPrintedExceptions: 0,
      ranClasses: ['fixture.calculator.CalculatorTest'],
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
      printedExceptions: [],
      omittedPrintedExceptions: 0,
      ranClasses: ['fixture.greeter.GreeterTest'],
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

  it('reports a stack trace printed by a passing class and prefers test frames', () => {
    const trace = [
      'java.lang.IllegalStateException: caught in test',
      '\tat com.example.Deep1.a(Deep1.kt:1)',
      '\tat com.example.Deep2.b(Deep2.kt:2)',
      '\tat com.example.Deep3.c(Deep3.kt:3)',
      '\tat com.example.Deep4.d(Deep4.kt:4)',
      '\tat com.example.Deep5.e(Deep5.kt:5)',
      '\tat com.example.Deep6.f(Deep6.kt:6)',
      '\tat com.example.FooTest.runs safely(FooTest.kt:19)',
      '\tat java.base/java.lang.reflect.Method.invoke(Method.java:569)',
    ].join('\n');
    const report = `<?xml version="1.0" encoding="UTF-8"?>
<testsuite name="com.example.FooTest">
  <testcase name="runs safely()" classname="com.example.FooTest"/>
  <system-err><![CDATA[${trace}]]></system-err>
</testsuite>`;

    expect(summarizeReports([report]).printedExceptions).toEqual([
      {
        className: 'com.example.FooTest',
        stream: 'system-err',
        type: 'java.lang.IllegalStateException',
        message: 'caught in test',
        stack: [
          'com.example.Deep1.a(Deep1.kt:1)',
          'com.example.Deep2.b(Deep2.kt:2)',
          'com.example.Deep3.c(Deep3.kt:3)',
          'com.example.Deep4.d(Deep4.kt:4)',
          'com.example.FooTest.runs safely(FooTest.kt:19)',
        ],
        causes: [],
      },
    ]);
  });

  it('parses Exception in thread headers and folds Caused by chains into one finding', () => {
    const trace = [
      'Exception in thread "DefaultDispatcher-worker-1" java.lang.RuntimeException: outer',
      '\tat com.example.Worker.run(Worker.kt:10)',
      'Caused by: java.io.IOException: disk full',
      '\tat com.example.Storage.write(Storage.kt:25)',
      '\t... 3 more',
    ].join('\n');
    const report = `<?xml version="1.0" encoding="UTF-8"?>
<testsuite name="com.example.WorkerTest">
  <testcase name="starts()" classname="com.example.WorkerTest"/>
  <system-out><![CDATA[${trace}]]></system-out>
</testsuite>`;

    expect(summarizeReports([report]).printedExceptions).toEqual([
      {
        className: 'com.example.WorkerTest',
        stream: 'system-out',
        type: 'java.lang.RuntimeException',
        message: 'outer',
        stack: ['com.example.Worker.run(Worker.kt:10)', 'com.example.Storage.write(Storage.kt:25)'],
        causes: ['java.io.IOException: disk full'],
      },
    ]);
  });

  it('ignores output that merely mentions the word Exception without stack frames', () => {
    const report = `<?xml version="1.0" encoding="UTF-8"?>
<testsuite name="com.example.LogTest">
  <testcase name="logs()" classname="com.example.LogTest"/>
  <system-out><![CDATA[Handled IllegalStateException cleanly
Exception: not a stack trace
INFO: done]]></system-out>
</testsuite>`;

    expect(summarizeReports([report]).printedExceptions).toEqual([]);
  });

  it('deduplicates identical traces and caps printed exceptions', () => {
    const single = [
      'java.lang.IllegalStateException: same',
      '\tat com.example.CapTest.a(CapTest.kt:1)',
    ].join('\n');
    const many = Array.from({ length: MAX_PRINTED_EXCEPTIONS + 3 }, (_, index) =>
      [
        `java.lang.IllegalStateException: err ${index}`,
        `\tat com.example.CapTest.t${index}(CapTest.kt:${index + 1})`,
      ].join('\n'),
    ).join('\n');
    const report = `<?xml version="1.0" encoding="UTF-8"?>
<testsuite name="com.example.CapTest">
  <testcase name="t()" classname="com.example.CapTest"/>
  <system-out><![CDATA[${single}
${single}]]></system-out>
  <system-err><![CDATA[${single}
${many}]]></system-err>
</testsuite>`;

    const summary = summarizeReports([report]);

    expect(summary.printedExceptions).toHaveLength(MAX_PRINTED_EXCEPTIONS);
    expect(summary.omittedPrintedExceptions).toBe(4);
  });

  it('does not report printed exceptions for a suite that has a failing test', () => {
    const trace = [
      'java.lang.AssertionError: boom',
      '\tat com.example.FailTest.f(FailTest.kt:8)',
    ].join('\n');
    const report = `<?xml version="1.0" encoding="UTF-8"?>
<testsuite name="com.example.FailTest">
  <testcase name="f()" classname="com.example.FailTest">
    <failure message="boom" type="java.lang.AssertionError">${trace}</failure>
  </testcase>
  <system-err><![CDATA[${trace}]]></system-err>
</testsuite>`;

    const summary = summarizeReports([report]);

    expect(summary.totals.failed).toBe(1);
    expect(summary.printedExceptions).toEqual([]);
    expect(summary.omittedPrintedExceptions).toBe(0);
  });

  it('counts only the classes that a selector accepts, and says what it left out', async () => {
    const reports = [await sample('passing-suite.xml'), await sample('failing-suite.xml')];

    const summary = summarizeReports(
      reports,
      (className) => className === 'fixture.calculator.CalculatorTest',
    );

    expect(summary).toEqual({
      totals: { tests: 3, passed: 3, failed: 0, skipped: 0 },
      failures: [],
      omittedFailures: 0,
      skippedTests: [],
      printedExceptions: [],
      omittedPrintedExceptions: 0,
      ranClasses: ['fixture.calculator.CalculatorTest'],
      leftOut: { classes: ['fixture.greeter.GreeterTest'], failed: 1 },
    });
  });

  it('counts an <error> of a class that the selector left out', () => {
    const report = suite(
      '<testcase name="a" classname="com.example.ATest"/>' +
        '<testcase name="b" classname="com.example.BTest"><error type="java.lang.Error">x</error></testcase>' +
        '<testcase name="c" classname="com.example.BTest"/>',
    );

    const summary = summarizeReports([report], (className) => className.endsWith('ATest'));

    expect(summary.totals).toEqual({ tests: 1, passed: 1, failed: 0, skipped: 0 });
    expect(summary.leftOut).toEqual({ classes: ['com.example.BTest'], failed: 1 });
  });

  it('does not report the printed exceptions of a class that the selector left out', () => {
    const trace = [
      'java.lang.IllegalStateException: logged',
      '\tat com.example.OtherTest.t(OtherTest.kt:3)',
    ].join('\n');
    const other = `<?xml version="1.0" encoding="UTF-8"?>
<testsuite name="com.example.OtherTest">
  <testcase name="t()" classname="com.example.OtherTest"/>
  <system-err><![CDATA[${trace}]]></system-err>
</testsuite>`;

    const all = summarizeReports([other]);
    const narrowed = summarizeReports([other], () => false);

    expect(all.printedExceptions).toHaveLength(1);
    expect(narrowed.printedExceptions).toEqual([]);
    expect(narrowed.totals.tests).toBe(0);
    expect(narrowed.leftOut).toEqual({ classes: ['com.example.OtherTest'], failed: 0 });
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

  it('narrows the reports of the directory with a selector', async () => {
    await writeFiles(resultsDir, {
      'TEST-a.xml': await sample('passing-suite.xml'),
      'TEST-b.xml': await sample('failing-suite.xml'),
    });

    const summary = await readTestResults(resultsDir, (className) =>
      className.startsWith('fixture.greeter.'),
    );

    expect(summary?.totals).toEqual({ tests: 3, passed: 1, failed: 1, skipped: 1 });
    expect(summary?.leftOut).toEqual({ classes: ['fixture.calculator.CalculatorTest'], failed: 0 });
  });

  it('returns null for a directory that does not exist', async () => {
    expect(await readTestResults(path.join(resultsDir, 'missing'))).toBeNull();
  });
});
