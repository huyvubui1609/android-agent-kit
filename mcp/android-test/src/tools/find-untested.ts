import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import {
  percentOf,
  type ClassCoverage,
  type Counter,
  type SourceFileCoverage,
} from '../gradle/coverage-report.js';
import {
  runKoverReport,
  type CoverageInput,
  type CoverageStatus,
  type KoverContext,
  type KoverSource,
} from '../gradle/kover.js';
import { summarize, type CounterSummary, type CoverageSummary } from './coverage-delta.js';

export const DEFAULT_LIMIT = 20;
export const MAX_LIMIT = 100;
const MAX_UNTESTED_METHODS = 10;
const MAX_LINE_RANGES = 12;

export type ClassPriority = 'viewmodel' | 'usecase' | 'other' | 'ui';

export interface UntestedClass {
  /** Fully qualified name of the top-level class. Nested classes and lambdas are counted in it. */
  className: string;
  /**
   * `viewmodel` and `usecase` classes are listed first. `ui` classes are listed last: they are
   * activities, fragments, application classes, and Compose files, which local unit tests rarely
   * reach.
   */
  priority: ClassPriority;
  /** Source file relative to the project root, or null when it was not found. */
  sourceFile: string | null;
  /** The existing test file `<Class>Test`, relative to the project root, or null when there is none. */
  testFile: string | null;
  lines: CounterSummary;
  branches: CounterSummary;
  /** Names of the methods in which no line is covered. They can be private. At most ten. */
  untestedMethods: string[];
  /**
   * Line numbers without coverage in the source file, as ranges such as `13-16, 40`. A file that
   * holds several classes reports the lines of all of them. Empty when the report has no lines.
   */
  missedLines: string;
}

export interface FindUntestedInput extends CoverageInput {
  limit?: number | undefined;
}

export interface FindUntestedResult {
  task: string;
  status: CoverageStatus;
  detail: string;
  durationSeconds: number;
  koverSource: KoverSource | null;
  /** Coverage of the whole module, or null when it was not measured. */
  coverage: CoverageSummary | null;
  /** Number of classes in the report, without generated classes. */
  totalClasses: number;
  /** Number of those classes that have at least one line without coverage. */
  classesWithMissedLines: number;
  /** The classes with missed lines, ranked. At most `limit`. */
  classes: UntestedClass[];
  buildErrors: string[];
  outputTail: string;
}

const PRIORITY_ORDER: Record<ClassPriority, number> = { viewmodel: 0, usecase: 1, other: 2, ui: 3 };

/** Simple names of classes that tools generate. Nobody writes tests for them. */
const GENERATED_NAME =
  /^(?:R|BuildConfig|Manifest|ComposableSingletons)$|^(?:Hilt_|Dagger)|_(?:Factory|MembersInjector|Impl|GeneratedInjector|HiltModules|HiltComponents|LazyMapKey)(?:_|$)/;

interface Aggregate {
  className: string;
  sourceFileName: string | null;
  lines: Counter;
  branches: Counter;
  /** Covered and missed lines of the top-level class's own methods, by method name. */
  methods: Map<string, Counter>;
}

function simpleName(className: string): string {
  return className.slice(className.lastIndexOf('.') + 1);
}

function packageName(className: string): string {
  const lastDot = className.lastIndexOf('.');
  return lastDot === -1 ? '' : className.slice(0, lastDot);
}

export function isGenerated(className: string): boolean {
  return (
    GENERATED_NAME.test(simpleName(className)) ||
    /(?:^|\.)databinding$/.test(packageName(className))
  );
}

/**
 * Ranks a class by its name and, for a Kotlin file class such as `HomeScreenKt`,
 * by its source: a file of `@Composable` functions is user interface.
 *
 * @param source text of the source file, or null when it is unknown
 */
export function priorityOf(className: string, source: string | null = null): ClassPriority {
  const name = simpleName(className);
  if (name.endsWith('ViewModel')) {
    return 'viewmodel';
  }
  if (/(?:UseCase|Interactor)$/.test(name)) {
    return 'usecase';
  }
  const isComposeFile = name.endsWith('Kt') && source !== null && source.includes('@Composable');
  return isComposeFile || /(?:Activity|Fragment|Application)$/.test(name) ? 'ui' : 'other';
}

/** Formats sorted line numbers as ranges: `[3, 4, 5, 9]` becomes `3-5, 9`. */
export function formatLineRanges(lines: readonly number[]): string {
  const ranges: string[] = [];
  let start: number | undefined;
  let end = 0;
  for (const line of [...lines].sort((left, right) => left - right)) {
    if (start !== undefined && line <= end + 1) {
      end = line;
    } else {
      if (start !== undefined) {
        ranges.push(start === end ? `${start}` : `${start}-${end}`);
      }
      start = line;
      end = line;
    }
  }
  if (start !== undefined) {
    ranges.push(start === end ? `${start}` : `${start}-${end}`);
  }
  return ranges.length > MAX_LINE_RANGES
    ? `${ranges.slice(0, MAX_LINE_RANGES).join(', ')}, …`
    : ranges.join(', ');
}

/**
 * Adds nested classes, lambdas, and companion objects to their top-level
 * class, so that the result has one entry per class a developer wrote.
 */
function aggregateByTopLevelClass(classes: readonly ClassCoverage[]): Aggregate[] {
  const aggregates = new Map<string, Aggregate>();
  for (const coverage of classes) {
    const dollar = coverage.name.indexOf('$');
    const className = dollar === -1 ? coverage.name : coverage.name.slice(0, dollar);
    const aggregate = aggregates.get(className) ?? {
      className,
      sourceFileName: coverage.sourceFileName,
      lines: { covered: 0, missed: 0 },
      branches: { covered: 0, missed: 0 },
      methods: new Map<string, Counter>(),
    };
    aggregate.lines.covered += coverage.lines.covered;
    aggregate.lines.missed += coverage.lines.missed;
    aggregate.branches.covered += coverage.branches.covered;
    aggregate.branches.missed += coverage.branches.missed;
    if (dollar === -1) {
      for (const method of coverage.methods) {
        if (!method.name.startsWith('<') && !method.name.includes('$')) {
          const counter = aggregate.methods.get(method.name) ?? { covered: 0, missed: 0 };
          counter.covered += method.lines.covered;
          counter.missed += method.lines.missed;
          aggregate.methods.set(method.name, counter);
        }
      }
    }
    aggregates.set(className, aggregate);
  }
  return [...aggregates.values()];
}

/**
 * Names the methods that no test reaches. Methods that share a name count as
 * one: an overload, or the hidden method the compiler adds for default
 * arguments, does not make a tested method look untested.
 */
function untestedMethodsOf(aggregate: Aggregate): string[] {
  return [...aggregate.methods]
    .filter(([, counter]) => counter.covered === 0 && counter.missed > 0)
    .map(([name]) => name)
    .sort()
    .slice(0, MAX_UNTESTED_METHODS);
}

/**
 * Looks for the source file of a class in the module's source sets, in
 * `src/<source set>/<kotlin|java>/<package path>/<file name>`.
 */
async function findSourceFile(
  projectDir: string,
  moduleDir: string,
  className: string,
  sourceFileName: string | null,
): Promise<string | null> {
  if (sourceFileName === null) {
    return null;
  }
  const sourceRoot = path.join(projectDir, moduleDir, 'src');
  const entries = await readdir(sourceRoot, { withFileTypes: true }).catch(() => []);
  const sourceSets = entries
    .filter((entry) => entry.isDirectory() && !/^(?:test|androidTest)/.test(entry.name))
    .map((entry) => entry.name)
    .sort((left, right) => Number(right === 'main') - Number(left === 'main'));
  const packagePath = packageName(className).split('.').join('/');

  for (const sourceSet of sourceSets) {
    for (const language of ['kotlin', 'java']) {
      const relative = path.posix.join(
        moduleDir === '.' ? '' : moduleDir,
        'src',
        sourceSet,
        language,
        packagePath,
        sourceFileName,
      );
      if ((await stat(path.join(projectDir, relative)).catch(() => null))?.isFile() ?? false) {
        return relative;
      }
    }
  }
  return null;
}

/**
 * Indexes the files of the module's unit-test source sets (`src/test`,
 * `src/testDebug`, and so on) by file name. The value is the path relative to
 * the project root.
 */
async function indexTestFiles(projectDir: string, moduleDir: string): Promise<Map<string, string>> {
  const index = new Map<string, string>();
  const sourceRoot = path.join(projectDir, moduleDir, 'src');
  const sourceSets = await readdir(sourceRoot, { withFileTypes: true }).catch(() => []);
  for (const sourceSet of sourceSets) {
    if (!sourceSet.isDirectory() || !/^test/.test(sourceSet.name)) {
      continue;
    }
    const files = await readdir(path.join(sourceRoot, sourceSet.name), {
      withFileTypes: true,
      recursive: true,
    }).catch(() => []);
    for (const file of files) {
      if (file.isFile() && !index.has(file.name)) {
        const relative = path.relative(projectDir, path.join(file.parentPath, file.name));
        index.set(file.name, relative.split(path.sep).join('/'));
      }
    }
  }
  return index;
}

/** Finds `<Class>Test.kt` or `<Class>Test.java`. A file class `FooKt` is tested by `FooTest`. */
function findTestFile(testFiles: ReadonlyMap<string, string>, className: string): string | null {
  const name = simpleName(className).replace(/Kt$/, '');
  return testFiles.get(`${name}Test.kt`) ?? testFiles.get(`${name}Test.java`) ?? null;
}

/**
 * Lists the classes of one module that have lines without coverage. View
 * models come first, then use cases, then other classes, then user-interface
 * classes. Within a group, the class with the most missed lines comes first.
 *
 * @throws UserError when the input is invalid or the module does not exist
 */
export async function findUntested(
  context: KoverContext,
  input: FindUntestedInput,
): Promise<FindUntestedResult> {
  const outcome = await runKoverReport(context, input);
  const { report, moduleDir, ...shared } = outcome;
  if (report === null) {
    return { ...shared, coverage: null, totalClasses: 0, classesWithMissedLines: 0, classes: [] };
  }

  const all = aggregateByTopLevelClass(report.classes).filter(
    (aggregate) => !isGenerated(aggregate.className),
  );
  const testFiles = await indexTestFiles(context.projectDir, moduleDir);
  const missedLinesByFile = new Map<string, SourceFileCoverage>(
    report.sourceFiles.map((file) => [`${file.packageName}/${file.name}`, file]),
  );

  const withMissedLines: UntestedClass[] = [];
  for (const aggregate of all.filter((candidate) => candidate.lines.missed > 0)) {
    const { className, sourceFileName } = aggregate;
    const sourceFile = await findSourceFile(
      context.projectDir,
      moduleDir,
      className,
      sourceFileName,
    );
    // Only a Kotlin file class needs its source read, to tell a Compose file from other code.
    const source =
      sourceFile !== null && className.endsWith('Kt')
        ? await readFile(path.join(context.projectDir, sourceFile), 'utf8').catch(() => null)
        : null;
    const fileCoverage = missedLinesByFile.get(`${packageName(className)}/${sourceFileName ?? ''}`);
    withMissedLines.push({
      className,
      priority: priorityOf(className, source),
      sourceFile,
      testFile: findTestFile(testFiles, className),
      lines: { ...aggregate.lines, percent: percentOf(aggregate.lines) },
      branches: { ...aggregate.branches, percent: percentOf(aggregate.branches) },
      untestedMethods: untestedMethodsOf(aggregate),
      missedLines: formatLineRanges(fileCoverage?.missedLines ?? []),
    });
  }
  withMissedLines.sort(
    (left, right) =>
      PRIORITY_ORDER[left.priority] - PRIORITY_ORDER[right.priority] ||
      right.lines.missed - left.lines.missed ||
      left.className.localeCompare(right.className),
  );

  return {
    ...shared,
    coverage: summarize(report.lines, report.branches),
    totalClasses: all.length,
    classesWithMissedLines: withMissedLines.length,
    classes: withMissedLines.slice(0, input.limit ?? DEFAULT_LIMIT),
  };
}
