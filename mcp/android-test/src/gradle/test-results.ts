import { readdir, readFile } from 'node:fs/promises';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { XMLParser } from 'fast-xml-parser';

export interface TestFailure {
  className: string;
  testName: string;
  /** Exception class, or null when the report does not name it. */
  type: string | null;
  message: string;
  /** Stack frames from the code under test, without test-framework and JDK frames. */
  stack: string[];
}

export interface PrintedException {
  /** Test class whose captured output held the trace. Gradle logs output per class, not per test function. */
  className: string;
  stream: 'system-out' | 'system-err';
  type: string;
  /** First line of the exception message, truncated. Empty when the header has no message. */
  message: string;
  /** First few stack frames, preferring frames in test code and then non-framework code. */
  stack: string[];
  /** `Caused by:` header lines found in the same chain, at most three. */
  causes: string[];
}

export interface TestTotals {
  tests: number;
  passed: number;
  failed: number;
  skipped: number;
}

export interface TestSummary {
  totals: TestTotals;
  /** At most `MAX_FAILURES` failures, in report order. */
  failures: TestFailure[];
  /** Number of failures left out of `failures`. */
  omittedFailures: number;
  /** Skipped tests as `Class.test name`. At most `MAX_SKIPPED_TESTS`. */
  skippedTests: string[];
  /** Stack traces printed by passing test classes. Advisory; does not affect test status. */
  printedExceptions: PrintedException[];
  /** Number of unique printed traces left out of `printedExceptions`. */
  omittedPrintedExceptions: number;
  /** Distinct test class names seen in the reports. */
  ranClasses: string[];
  /** What a class selection left out of this summary. Absent when every test case was counted. */
  leftOut?: LeftOutTests;
}

export interface LeftOutTests {
  /** Distinct names of the test classes that were not counted. */
  classes: string[];
  /** Number of their test cases that failed. */
  failed: number;
}

/** Returns true for a test class whose test cases a summary counts. */
export type ClassSelector = (className: string) => boolean;

export const MAX_FAILURES = 25;
export const MAX_SKIPPED_TESTS = 25;
export const MAX_PRINTED_EXCEPTIONS = 10;
const MAX_MESSAGE_CHARS = 2000;
const MAX_PRINTED_MESSAGE_CHARS = 300;
const MAX_PRINTED_FRAME_CHARS = 240;
const MAX_STACK_FRAMES = 8;
const MAX_PRINTED_STACK_FRAMES = 5;
const MAX_CAUSES = 3;

/** Frames that say nothing about the code under test. */
const FRAMEWORK_FRAME =
  /^(?:java\.base\/|jdk\.|java\.|javax\.|sun\.|com\.sun\.|org\.junit\.|junit\.|org\.opentest4j\.|org\.gradle\.|worker\.org\.gradle\.|kotlin\.test\.|kotlin\.reflect\.|kotlin\.coroutines\.jvm\.internal\.|org\.robolectric\.internal\.)/;

const THREAD_PREFIX = /^Exception in thread "[^"]+"\s+/;
const CAUSED_BY_PREFIX = /^Caused by:\s+/;
const SUPPRESSED_PREFIX = /^Suppressed:\s+/;
const MORE_FRAMES = /^\.\.\.\s+\d+\s+more$/;
const EXCEPTION_HEADER = /^([A-Za-z_][\w$]*(?:\.[A-Za-z_][\w$]*)*(?:\$[\w$]+)*)(?::\s*(.*))?$/;
const EXCEPTION_SUFFIX = /(?:Exception|Error|Throwable)$/;
// Spaces are allowed in the method name for Kotlin backticked test names.
const STACK_FRAME_LINE = /^at\s+(\S.*\([^()]*\))$/;
const TEST_FILE_FRAME = /\([^()]*?(?:Test|Tests|Spec)\.(?:kt|java):\d+\)$/;

const ARRAY_TAGS = new Set([
  'testsuite',
  'testcase',
  'failure',
  'error',
  'system-out',
  'system-err',
]);

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  textNodeName: '#text',
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: false,
  isArray: (tagName) => ARRAY_TAGS.has(tagName),
});

type XmlNode = Record<string, unknown>;

function isNode(value: unknown): value is XmlNode {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function children(node: XmlNode, tag: string): XmlNode[] {
  const value = node[tag];
  if (!Array.isArray(value)) {
    return [];
  }
  // An element without attributes or children is parsed as a string.
  return value.map((item) =>
    isNode(item) ? item : { '#text': typeof item === 'string' ? item : '' },
  );
}

function text(node: XmlNode, key: string): string {
  const value = node[key];
  return typeof value === 'string' ? value : '';
}

function truncate(value: string, maxChars: number): string {
  return value.length > maxChars ? `${value.slice(0, maxChars)}… (truncated)` : value;
}

function isTestFrame(frame: string, className: string): boolean {
  return (className !== '' && frame.startsWith(`${className}.`)) || TEST_FILE_FRAME.test(frame);
}

function pickPrintedFrames(frames: readonly string[], className: string): string[] {
  const own = frames.filter((frame) => !FRAMEWORK_FRAME.test(frame));
  const pool = own.length > 0 ? own : frames;
  const head = pool.slice(0, MAX_PRINTED_STACK_FRAMES);
  const selected = head.some((frame) => isTestFrame(frame, className))
    ? head
    : (() => {
        const testFrame = pool.find((frame) => isTestFrame(frame, className));
        return testFrame === undefined
          ? head
          : [...pool.slice(0, MAX_PRINTED_STACK_FRAMES - 1), testFrame];
      })();
  return selected.map((frame) => truncate(frame, MAX_PRINTED_FRAME_CHARS));
}

function parseExceptionHeader(rawLine: string): { type: string; message: string } | null {
  const line = rawLine.trim().replace(THREAD_PREFIX, '');
  const match = EXCEPTION_HEADER.exec(line);
  const type = match?.[1];
  if (type === undefined) {
    return null;
  }
  if (!type.includes('.') && !EXCEPTION_SUFFIX.test(type)) {
    return null;
  }
  return {
    type,
    message: truncate((match?.[2] ?? '').trim(), MAX_PRINTED_MESSAGE_CHARS),
  };
}

/**
 * Finds Java/Kotlin stack traces in captured stdout or stderr text.
 * A trace starts at an exception header line (optionally prefixed with
 * `Exception in thread "..."`) followed immediately by an `at ...` frame.
 * `Caused by:` and `Suppressed:` chains are folded into the same finding.
 */
export function extractPrintedExceptions(
  output: string,
  className: string,
  stream: 'system-out' | 'system-err',
): PrintedException[] {
  if (output === '') {
    return [];
  }
  const lines = output.split(/\r?\n/);
  const found: PrintedException[] = [];
  let index = 0;

  while (index < lines.length) {
    const header = parseExceptionHeader(lines[index] ?? '');
    const nextLine = (lines[index + 1] ?? '').trim();
    if (header === null || !STACK_FRAME_LINE.test(nextLine)) {
      index += 1;
      continue;
    }

    const frames: string[] = [];
    const causes: string[] = [];
    index += 1;
    while (index < lines.length) {
      const trimmed = (lines[index] ?? '').trim();
      const frameMatch = STACK_FRAME_LINE.exec(trimmed);
      if (frameMatch?.[1] !== undefined) {
        frames.push(frameMatch[1]);
        index += 1;
        continue;
      }
      if (MORE_FRAMES.test(trimmed)) {
        index += 1;
        continue;
      }
      if (CAUSED_BY_PREFIX.test(trimmed)) {
        const rest = trimmed.replace(CAUSED_BY_PREFIX, '');
        if (parseExceptionHeader(rest) !== null) {
          if (causes.length < MAX_CAUSES) {
            causes.push(truncate(rest, MAX_PRINTED_MESSAGE_CHARS));
          }
          index += 1;
          continue;
        }
      }
      if (SUPPRESSED_PREFIX.test(trimmed)) {
        const rest = trimmed.replace(SUPPRESSED_PREFIX, '');
        if (parseExceptionHeader(rest) !== null) {
          index += 1;
          continue;
        }
      }
      break;
    }

    found.push({
      className,
      stream,
      type: header.type,
      message: header.message,
      stack: pickPrintedFrames(frames, className),
      causes,
    });
  }

  return found;
}

function relevantFrames(stackTrace: string): string[] {
  const frames = stackTrace
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.startsWith('at '))
    .map((line) => line.slice(3));
  const own = frames.filter((frame) => !FRAMEWORK_FRAME.test(frame));
  return (own.length > 0 ? own : frames).slice(0, MAX_STACK_FRAMES);
}

function toFailure(testCase: XmlNode, problem: XmlNode): TestFailure {
  const stackTrace = text(problem, '#text');
  const firstLine = stackTrace.split('\n', 1)[0]?.trim() ?? '';
  const type = text(problem, '@_type');
  const message = text(problem, '@_message') || firstLine;
  return {
    className: text(testCase, '@_classname'),
    testName: text(testCase, '@_name').replace(/\(\)$/, ''),
    type: type === '' ? null : type,
    message: truncate(message.trim(), MAX_MESSAGE_CHARS),
    stack: relevantFrames(stackTrace),
  };
}

function emptySummary(): TestSummary {
  return {
    totals: { tests: 0, passed: 0, failed: 0, skipped: 0 },
    failures: [],
    omittedFailures: 0,
    skippedTests: [],
    printedExceptions: [],
    omittedPrintedExceptions: 0,
    ranClasses: [],
  };
}

function addTestCase(summary: TestSummary, testCase: XmlNode, seenClasses: Set<string>): boolean {
  summary.totals.tests += 1;
  const className = text(testCase, '@_classname');
  if (className !== '') {
    seenClasses.add(className);
  }
  const problem = [...children(testCase, 'failure'), ...children(testCase, 'error')][0];
  if (problem !== undefined) {
    summary.totals.failed += 1;
    if (summary.failures.length < MAX_FAILURES) {
      summary.failures.push(toFailure(testCase, problem));
    } else {
      summary.omittedFailures += 1;
    }
    return true;
  }
  if ('skipped' in testCase) {
    summary.totals.skipped += 1;
    if (summary.skippedTests.length < MAX_SKIPPED_TESTS) {
      const testName = text(testCase, '@_name').replace(/\(\)$/, '');
      summary.skippedTests.push(`${className}.${testName}`);
    }
  } else {
    summary.totals.passed += 1;
  }
  return false;
}

/**
 * Adds the test cases of one JUnit XML report to `summary`.
 * Accepts a `<testsuite>` root and a `<testsuites>` root.
 *
 * Captured stdout/stderr is scanned for stack traces only on suites with no
 * failing or erroring test case, so a reported failure trace is never duplicated.
 */
function addReport(
  summary: TestSummary,
  xml: string,
  seenClasses: Set<string>,
  seenTraces: Set<string>,
  leftOut: { classes: Set<string>; failed: number; selectsClass: ClassSelector } | null,
): void {
  const document: unknown = parser.parse(xml);
  if (!isNode(document)) {
    return;
  }
  const wrapper = document.testsuites;
  const suites = [
    ...children(document, 'testsuite'),
    ...(isNode(wrapper) ? children(wrapper, 'testsuite') : []),
  ];
  for (const suite of suites) {
    let suiteFailed = false;
    let firstClassName = '';
    for (const testCase of children(suite, 'testcase')) {
      const className = text(testCase, '@_classname');
      if (leftOut !== null && !leftOut.selectsClass(className)) {
        leftOut.classes.add(className);
        if ('failure' in testCase || 'error' in testCase) {
          leftOut.failed += 1;
        }
        continue;
      }
      if (firstClassName === '') {
        firstClassName = className;
      }
      if (addTestCase(summary, testCase, seenClasses)) {
        suiteFailed = true;
      }
    }
    // A suite without a counted test case has no printed output to report either.
    if (suiteFailed || firstClassName === '') {
      continue;
    }
    const suiteClass = text(suite, '@_name') || firstClassName;
    for (const stream of ['system-out', 'system-err'] as const) {
      const output = children(suite, stream)
        .map((node) => text(node, '#text'))
        .join('\n');
      for (const finding of extractPrintedExceptions(output, suiteClass, stream)) {
        const key = `${finding.className}\n${finding.type}\n${finding.message}\n${finding.stack.join('\n')}`;
        if (seenTraces.has(key)) {
          continue;
        }
        seenTraces.add(key);
        if (summary.printedExceptions.length < MAX_PRINTED_EXCEPTIONS) {
          summary.printedExceptions.push(finding);
        } else {
          summary.omittedPrintedExceptions += 1;
        }
      }
    }
  }
}

/**
 * Summarizes JUnit XML reports given as text.
 *
 * @param selectsClass when given, only the test cases of the classes it accepts are counted, and
 *   `leftOut` describes the rest
 */
export function summarizeReports(
  reports: readonly string[],
  selectsClass?: ClassSelector,
): TestSummary {
  const summary = emptySummary();
  const seenClasses = new Set<string>();
  const seenTraces = new Set<string>();
  const leftOut =
    selectsClass === undefined ? null : { classes: new Set<string>(), failed: 0, selectsClass };
  for (const report of reports) {
    addReport(summary, report, seenClasses, seenTraces, leftOut);
  }
  summary.ranClasses = [...seenClasses].sort();
  if (leftOut !== null) {
    summary.leftOut = { classes: [...leftOut.classes].sort(), failed: leftOut.failed };
  }
  return summary;
}

/**
 * Reads every `*.xml` report in a Gradle test-results directory.
 *
 * @param selectsClass narrows the summary to the classes it accepts; see `summarizeReports`
 * @returns the summary, or null when the directory is missing or holds no report
 */
export async function readTestResults(
  resultsDir: string,
  selectsClass?: ClassSelector,
): Promise<TestSummary | null> {
  const entries = await readdir(resultsDir, { withFileTypes: true }).catch(() => []);
  const files = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith('.xml'))
    .map((entry) => entry.name)
    .sort();
  if (files.length === 0) {
    return null;
  }
  const reports = await Promise.all(
    files.map((file) => readFile(path.join(resultsDir, file), 'utf8')),
  );
  return summarizeReports(reports, selectsClass);
}

/** Removes reports from an earlier test run so XML is evidence for the current run only. */
export async function clearTestResults(resultsDir: string): Promise<void> {
  await rm(resultsDir, { recursive: true, force: true });
}
