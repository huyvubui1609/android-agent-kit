import { XMLParser } from 'fast-xml-parser';

export interface Counter {
  covered: number;
  missed: number;
}

export interface MethodCoverage {
  name: string;
  lines: Counter;
}

export interface ClassCoverage {
  /** Fully qualified name with dots. A nested class keeps its `$`, as in `a.Outer$Inner`. */
  name: string;
  /** Name of the source file, without a directory, or null when the report has none. */
  sourceFileName: string | null;
  lines: Counter;
  branches: Counter;
  methods: MethodCoverage[];
}

export interface SourceFileCoverage {
  /** Package of the file, with dots. */
  packageName: string;
  /** Name of the file, without a directory. */
  name: string;
  /** Numbers of the lines that have code and no coverage, in ascending order. */
  missedLines: number[];
  /** Numbers of the lines that ran, but in which a branch was not taken, in ascending order. */
  partlyCoveredLines: number[];
  /** Numbers of source lines that ran and had no uncovered branch in this report. */
  coveredLines?: number[];
}

export interface CoverageReport {
  lines: Counter;
  branches: Counter;
  classes: ClassCoverage[];
  sourceFiles: SourceFileCoverage[];
}

const ARRAY_TAGS = new Set(['package', 'class', 'method', 'counter', 'sourcefile', 'line']);

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  parseTagValue: false,
  parseAttributeValue: false,
  isArray: (tagName) => ARRAY_TAGS.has(tagName),
});

type XmlNode = Record<string, unknown>;

function isNode(value: unknown): value is XmlNode {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function children(node: XmlNode, tag: string): XmlNode[] {
  const value = node[tag];
  return Array.isArray(value) ? value.filter(isNode) : [];
}

function attribute(node: XmlNode, name: string): string {
  const value = node[`@_${name}`];
  return typeof value === 'string' ? value : '';
}

function count(value: string): number {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

/** Reads the counter of one type, such as LINE, from the direct children of a node. */
function counter(node: XmlNode, type: string): Counter {
  const found = children(node, 'counter').find(
    (candidate) => attribute(candidate, 'type') === type,
  );
  return found === undefined
    ? { covered: 0, missed: 0 }
    : { covered: count(attribute(found, 'covered')), missed: count(attribute(found, 'missed')) };
}

/**
 * Parses a coverage report in the JaCoCo XML format, which is what Kover writes.
 *
 * @throws Error when the document has no `<report>` root
 */
export function parseCoverageReport(xml: string): CoverageReport {
  const document: unknown = parser.parse(xml);
  const report = isNode(document) ? document.report : undefined;
  if (!isNode(report)) {
    throw new Error('The coverage report has no <report> element.');
  }

  const classes: ClassCoverage[] = [];
  const sourceFiles: SourceFileCoverage[] = [];
  for (const packageNode of children(report, 'package')) {
    for (const fileNode of children(packageNode, 'sourcefile')) {
      const lines = children(fileNode, 'line').map((line) => ({
        number: count(attribute(line, 'nr')),
        missed: count(attribute(line, 'mi')),
        covered: count(attribute(line, 'ci')),
        missedBranches: count(attribute(line, 'mb')),
      }));
      const numbersOf = (selected: typeof lines): number[] =>
        selected.map((line) => line.number).sort((left, right) => left - right);
      sourceFiles.push({
        packageName: attribute(packageNode, 'name').replaceAll('/', '.'),
        name: attribute(fileNode, 'name'),
        missedLines: numbersOf(lines.filter((line) => line.covered === 0 && line.missed > 0)),
        partlyCoveredLines: numbersOf(
          lines.filter((line) => line.covered > 0 && line.missedBranches > 0),
        ),
        coveredLines: numbersOf(
          lines.filter((line) => line.covered > 0 && line.missedBranches === 0),
        ),
      });
    }
    for (const classNode of children(packageNode, 'class')) {
      const sourceFileName = attribute(classNode, 'sourcefilename');
      classes.push({
        name: attribute(classNode, 'name').replaceAll('/', '.'),
        sourceFileName: sourceFileName === '' ? null : sourceFileName,
        lines: counter(classNode, 'LINE'),
        branches: counter(classNode, 'BRANCH'),
        methods: children(classNode, 'method').map((method) => ({
          name: attribute(method, 'name'),
          lines: counter(method, 'LINE'),
        })),
      });
    }
  }
  return {
    lines: counter(report, 'LINE'),
    branches: counter(report, 'BRANCH'),
    classes,
    sourceFiles,
  };
}

/**
 * Returns the covered share as a percentage with one decimal, or null when
 * there is nothing to cover.
 */
export function percentOf({ covered, missed }: Counter): number | null {
  const total = covered + missed;
  return total === 0 ? null : Math.round((covered / total) * 1000) / 10;
}
