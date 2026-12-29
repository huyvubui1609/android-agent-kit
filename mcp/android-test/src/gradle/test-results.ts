import { readdir, readFile } from 'node:fs/promises';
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
}

export const MAX_FAILURES = 25;
export const MAX_SKIPPED_TESTS = 25;
const MAX_MESSAGE_CHARS = 2000;
const MAX_STACK_FRAMES = 8;

/** Frames that say nothing about the code under test. */
const FRAMEWORK_FRAME =
  /^(?:java\.base\/|jdk\.|java\.|javax\.|sun\.|com\.sun\.|org\.junit\.|junit\.|org\.opentest4j\.|org\.gradle\.|worker\.org\.gradle\.|kotlin\.test\.|kotlin\.reflect\.|kotlin\.coroutines\.jvm\.internal\.|org\.robolectric\.internal\.)/;

const ARRAY_TAGS = new Set(['testsuite', 'testcase', 'failure', 'error']);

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
  };
}

function addTestCase(summary: TestSummary, testCase: XmlNode): void {
  summary.totals.tests += 1;
  const problem = [...children(testCase, 'failure'), ...children(testCase, 'error')][0];
  if (problem !== undefined) {
    summary.totals.failed += 1;
    if (summary.failures.length < MAX_FAILURES) {
      summary.failures.push(toFailure(testCase, problem));
    } else {
      summary.omittedFailures += 1;
    }
  } else if ('skipped' in testCase) {
    summary.totals.skipped += 1;
    if (summary.skippedTests.length < MAX_SKIPPED_TESTS) {
      const testName = text(testCase, '@_name').replace(/\(\)$/, '');
      summary.skippedTests.push(`${text(testCase, '@_classname')}.${testName}`);
    }
  } else {
    summary.totals.passed += 1;
  }
}

/**
 * Adds the test cases of one JUnit XML report to `summary`.
 * Accepts a `<testsuite>` root and a `<testsuites>` root.
 */
function addReport(summary: TestSummary, xml: string): void {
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
    for (const testCase of children(suite, 'testcase')) {
      addTestCase(summary, testCase);
    }
  }
}

/** Summarizes JUnit XML reports given as text. */
export function summarizeReports(reports: readonly string[]): TestSummary {
  const summary = emptySummary();
  for (const report of reports) {
    addReport(summary, report);
  }
  return summary;
}

/**
 * Reads every `*.xml` report in a Gradle test-results directory.
 *
 * @returns the summary, or null when the directory is missing or holds no report
 */
export async function readTestResults(resultsDir: string): Promise<TestSummary | null> {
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
  return summarizeReports(reports);
}
