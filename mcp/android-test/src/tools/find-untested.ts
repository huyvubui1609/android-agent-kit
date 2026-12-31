import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import {
  percentOf,
  type ClassCoverage,
  type Counter,
  type CoverageReport,
  type SourceFileCoverage,
} from '../gradle/coverage-report.js';
import {
  runKoverReport,
  type CoverageInput,
  type CoverageStatus,
  type KoverContext,
  type KoverSource,
} from '../gradle/kover.js';
import { UserError } from '../errors.js';
import { findTopLevelTypes } from '../project/source-types.js';
import { recordCoverageBaseline, type CoverageSummary } from './coverage-delta.js';

export const DEFAULT_LIMIT = 5;
export const MAX_LIMIT = 100;
export const DEFAULT_OFFSET = 0;
export const MAX_OFFSET = 1000;
const MAX_DETAIL_UNTESTED_METHODS = 10;
const MAX_LIST_LINE_RANGES = 6;
const MAX_OTHER_TEST_FILES = 5;

export type ClassKind = 'viewmodel' | 'usecase' | 'other' | 'ui';

export interface UntestedClass {
  /** Fully qualified name of the top-level class. Nested classes and lambdas are counted in it. */
  className: string;
  /** Informational class kind; omitted when `other`. Only `ui` affects ranking (placed last). */
  kind?: Exclude<ClassKind, 'other'>;
  /** Source file relative to the project root; omitted when not found. */
  sourceFile?: string;
  /** Existing test file `<Class>Test`, relative to the project root; omitted when none. */
  testFile?: string;
  /** Other unit-test files that mention the class by name (at most five); omitted when empty. */
  otherTestFiles?: string[];
  lines: Counter;
  /** Branch counts; omitted when the class has no branches. */
  branches?: Counter;
  /** Methods in which no line is covered; omitted when empty. */
  untestedMethods?: string[];
  /** Missed lines as ranges such as `13-16, 40`; omitted when empty. */
  missedLines?: string;
  /** Lines that ran with an uncovered branch, in the same format; omitted when empty. */
  partlyCoveredLines?: string;
  /** Reason `missedLines` is absent even though `lines.missed > 0`. */
  missedLinesNote?: string;
  /** Why this local-unit-test candidate is likely unreachable in the module. */
  unreachableReason?: string;
}

export interface FindUntestedInput extends CoverageInput {
  limit?: number | undefined;
  offset?: number | undefined;
  /**
   * Fully qualified or simple name of one class. The result then holds only that class, also when
   * it is fully covered, and its line numbers are complete.
   */
  className?: string | undefined;
}

export interface FindUntestedResult {
  task: string;
  status: CoverageStatus;
  detail?: string;
  durationSeconds: number;
  koverSource?: KoverSource;
  /** Coverage of the whole module; omitted when not measured. */
  coverage?: CoverageSummary;
  /** Number of candidate classes after leaving out generated code and DI modules. */
  totalClasses: number;
  /** Number of those classes that have at least one line without coverage. */
  classesWithMissedLines: number;
  /** Classes left out as generated code (name/package pattern or no source file); omitted when 0. */
  omittedGenerated?: number;
  /** Hand-written Dagger/Hilt `@Module` classes left out of the list; omitted when 0. */
  omittedDiModules?: number;
  /** The classes with missed lines, ordered by non-UI first then missed lines. At most `limit`. */
  classes: UntestedClass[];
  /** Zero-based offset of the first class returned. */
  offset: number;
  /** Offset to use for the next page, omitted when no classes remain. */
  nextOffset?: number;
  buildErrors?: string[];
  outputTail?: string;
}

/** Simple names and packages of classes that tools generate. Nobody writes tests for them. */
const GENERATED_NAME =
  /^(?:R|BuildConfig|Manifest|ComposableSingletons)$|^(?:Hilt_|Dagger)|_(?:Factory|MembersInjector|Impl|GeneratedInjector|HiltModules|HiltComponents|LazyMapKey)(?:_|$)/;
const GENERATED_PACKAGE =
  /(?:^|\.)(?:databinding|hilt_aggregated_deps|dagger\.hilt\.internal\.aggregatedroot\.codegen)$/;

const DAGGER_MODULE_IMPORT = /^\s*import\s+dagger\.Module\s*;?\s*$/m;
const MODULE_ANNOTATION = /@(?:dagger\.)?Module\b/;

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
    GENERATED_NAME.test(simpleName(className)) || GENERATED_PACKAGE.test(packageName(className))
  );
}

/**
 * Classifies a class by its name and, for a Kotlin file class such as `HomeScreenKt`,
 * by its source: a file of `@Composable` functions is user interface.
 *
 * @param source text of the source file, or null when it is unknown
 */
export function classKindOf(className: string, source: string | null = null): ClassKind {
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

/**
 * True when the top-level declaration of `className` in `source` is annotated
 * with Dagger/Hilt `@Module` (requiring `import dagger.Module` or `@dagger.Module`).
 */
export function isDiModule(className: string, sourceFile: string, source: string): boolean {
  const hasDaggerImport = DAGGER_MODULE_IMPORT.test(source);
  if (!hasDaggerImport && !source.includes('@dagger.Module')) {
    return false;
  }
  const name = simpleName(className);
  const types = findTopLevelTypes(source, sourceFile.endsWith('.java') ? 'java' : 'kotlin');
  const own = types.find((type) => type.name === name);
  if (own === undefined) {
    return false;
  }
  const lines = source.split(/\r?\n/);
  // Walk upward from the declaration keyword across annotations, blank lines, and comments.
  for (let index = own.startLine - 2; index >= 0; index -= 1) {
    const trimmed = (lines[index] ?? '').trim();
    if (
      trimmed === '' ||
      trimmed.startsWith('//') ||
      trimmed.startsWith('*') ||
      trimmed.startsWith('/*')
    ) {
      continue;
    }
    if (MODULE_ANNOTATION.test(trimmed)) {
      return hasDaggerImport || trimmed.includes('@dagger.Module');
    }
    if (!trimmed.startsWith('@')) {
      break;
    }
  }
  return false;
}

/**
 * Formats line numbers as ranges: `[3, 4, 5, 9]` becomes `3-5, 9`.
 *
 * @param maxRanges the list stops after this many ranges, with `…`
 */
export function formatLineRanges(
  lines: readonly number[],
  maxRanges: number = MAX_LIST_LINE_RANGES,
): string {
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
  return ranges.length > maxRanges
    ? `${ranges.slice(0, maxRanges).join(', ')}, …`
    : ranges.join(', ');
}

/**
 * Adds nested classes, lambdas, and companion objects to their top-level
 * class, so that the result has one entry per class a developer wrote.
 *
 * `$DefaultImpls` is left out. The Kotlin compiler writes it for an interface
 * with method bodies, as a second copy of those bodies for Java callers. Tests
 * that cover the interface do not run the copy, so it would report covered
 * lines as missed.
 */
function aggregateByTopLevelClass(classes: readonly ClassCoverage[]): Aggregate[] {
  const aggregates = new Map<string, Aggregate>();
  for (const coverage of classes) {
    if (coverage.name.endsWith('$DefaultImpls')) {
      continue;
    }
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
function untestedMethodsOf(aggregate: Aggregate, maxMethods: number): string[] {
  return [...aggregate.methods]
    .filter(([, counter]) => counter.covered === 0 && counter.missed > 0)
    .map(([name]) => name)
    .sort()
    .slice(0, maxMethods);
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

interface TestFiles {
  /** Path relative to the project root, by file name. */
  byName: Map<string, string>;
  /** Every Kotlin and Java test file, relative to the project root, in ascending order. */
  sources: string[];
}

/**
 * Indexes the files of the module's unit-test source sets (`src/test`,
 * `src/testDebug`, and so on).
 */
async function indexTestFiles(projectDir: string, moduleDir: string): Promise<TestFiles> {
  const byName = new Map<string, string>();
  const sources: string[] = [];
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
      if (!file.isFile()) {
        continue;
      }
      const relative = path
        .relative(projectDir, path.join(file.parentPath, file.name))
        .split(path.sep)
        .join('/');
      if (!byName.has(file.name)) {
        byName.set(file.name, relative);
      }
      if (/\.(?:kt|java)$/.test(file.name)) {
        sources.push(relative);
      }
    }
  }
  return { byName, sources: sources.sort() };
}

/** Finds `<Class>Test.kt` or `<Class>Test.java`. A file class `FooKt` is tested by `FooTest`. */
function findTestFile(testFiles: TestFiles, className: string): string | null {
  const name = simpleName(className).replace(/Kt$/, '');
  return testFiles.byName.get(`${name}Test.kt`) ?? testFiles.byName.get(`${name}Test.java`) ?? null;
}

/** Reads project files once each. The text is null for a file that cannot be read. */
function createFileReader(projectDir: string): (relative: string) => Promise<string | null> {
  const cache = new Map<string, Promise<string | null>>();
  return (relative) => {
    let text = cache.get(relative);
    if (text === undefined) {
      text = readFile(path.join(projectDir, relative), 'utf8').catch(() => null);
      cache.set(relative, text);
    }
    return text;
  };
}

/**
 * Lists the test files that mention a class by its simple name, without the
 * file named after the class. A Kotlin file class has no name to look for.
 */
async function findOtherTestFiles(
  testFiles: TestFiles,
  readText: (relative: string) => Promise<string | null>,
  className: string,
  testFile: string | null,
): Promise<string[]> {
  const name = simpleName(className);
  if (name.endsWith('Kt')) {
    return [];
  }
  const mention = new RegExp(`(?<![\\w$])${name.replace(/\$/g, '\\$')}(?![\\w$])`);
  const found: string[] = [];
  for (const file of testFiles.sources) {
    if (found.length === MAX_OTHER_TEST_FILES) {
      break;
    }
    if (file !== testFile && mention.test((await readText(file)) ?? '')) {
      found.push(file);
    }
  }
  return found;
}

/**
 * Selects the lines of one class from the lines of its source file.
 *
 * A file with one class needs no selection. A file with several is scanned for
 * its top-level declarations: a class owns the lines of its declaration, and a
 * Kotlin file class such as `FormatKt` owns the lines outside every
 * declaration. Returns null when the class is not found in the source.
 */
export function selectLinesOfClass(
  fileLines: readonly number[],
  className: string,
  classesInFile: number,
  sourceFile: string | null,
  source: string | null,
): number[] | null {
  if (classesInFile <= 1) {
    return [...fileLines];
  }
  if (sourceFile === null || source === null) {
    return null;
  }
  const types = findTopLevelTypes(source, sourceFile.endsWith('.java') ? 'java' : 'kotlin');
  const name = simpleName(className);
  const own = types.find((type) => type.name === name);
  if (own !== undefined) {
    return fileLines.filter((line) => line >= own.startLine && line <= own.endLine);
  }
  if (name.endsWith('Kt') && types.length > 0) {
    return fileLines.filter((line) =>
      types.every((type) => line < type.startLine || line > type.endLine),
    );
  }
  return null;
}

function matchesClassName(className: string, wanted: string): boolean {
  return className === wanted || simpleName(className) === wanted;
}

function fileKey(className: string, sourceFileName: string | null): string {
  return `${packageName(className)}/${sourceFileName ?? ''}`;
}

const RUNTIME_CONSTRUCTOR_TYPE =
  /\b(?:NavHostController|NavController|android\.content\.Context|android\.app\.Activity|android\.app\.Fragment|android\.app\.Application|androidx\.fragment\.app\.Fragment|android\.content\.Intent|android\.os\.Bundle|android\.content\.ContentResolver|android\.content\.res\.Resources|android\.content\.SharedPreferences|android\.view\.View)\b/;

async function moduleHasRuntimeTestSupport(
  projectDir: string,
  moduleDir: string,
): Promise<boolean> {
  const candidates = [
    path.join(projectDir, moduleDir, 'build.gradle.kts'),
    path.join(projectDir, moduleDir, 'build.gradle'),
    path.join(projectDir, 'gradle', 'libs.versions.toml'),
  ];
  let text = '';
  for (const candidate of candidates) {
    text += `\n${await readFile(candidate, 'utf8').catch(() => '')}`;
  }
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
      if (file.isFile() && /\.(?:kt|java)$/.test(file.name)) {
        text += `\n${await readFile(path.join(file.parentPath, file.name), 'utf8').catch(() => '')}`;
      }
    }
  }
  return /\brobolectric\b|io\.mockk|org\.mockito|mockito\b/i.test(text);
}

function constructorOfRuntimeType(source: string): string | null {
  const declaration =
    /\b(?:class|data\s+class|open\s+class)\s+\w+(?:\s*<[^>{}]*>)?\s*\(([^)]*)\)/m.exec(source)?.[1];
  if (declaration === undefined) {
    return null;
  }
  if (!RUNTIME_CONSTRUCTOR_TYPE.test(declaration)) {
    return null;
  }
  const match = RUNTIME_CONSTRUCTOR_TYPE.exec(declaration)?.[0];
  return match === undefined
    ? null
    : match.replace(/^android\.(?:content|app)\.[^.]+$/, 'Android type');
}

export function unreachableReason(
  source: string,
  sourceFile: string | null,
  moduleHasSupport: boolean,
): string | null {
  if (moduleHasSupport) {
    return null;
  }
  const runtimeType = constructorOfRuntimeType(source);
  if (runtimeType === null) {
    return null;
  }
  const display = runtimeType === 'Android type' ? 'an Android runtime type' : runtimeType;
  return `Constructor needs ${display}; this module has no Robolectric or mocking library in test dependencies.`;
}

/**
 * Builds the `UntestedClass` entry for one or more classes from an already-parsed
 * Kover report. Used by both `find_untested` and `run_tests` (`classUnderTest`).
 */
export async function analyzeReportClasses(
  projectDir: string,
  moduleDir: string,
  report: CoverageReport,
  options: { className?: string; limit?: number; offset?: number } = {},
): Promise<{
  totalClasses: number;
  classesWithMissedLines: number;
  omittedGenerated: number;
  omittedDiModules: number;
  classes: UntestedClass[];
  offset: number;
  nextOffset?: number;
}> {
  const aggregates = aggregateByTopLevelClass(report.classes);
  const readText = createFileReader(projectDir);

  let omittedGenerated = 0;
  let omittedDiModules = 0;
  const nonGenerated: { aggregate: Aggregate; sourceFile: string | null }[] = [];

  for (const aggregate of aggregates) {
    if (isGenerated(aggregate.className)) {
      omittedGenerated += 1;
      continue;
    }
    const sourceFile = await findSourceFile(
      projectDir,
      moduleDir,
      aggregate.className,
      aggregate.sourceFileName,
    );
    nonGenerated.push({ aggregate, sourceFile });
  }

  const wanted = options.className;
  const runtimeTestSupport = await moduleHasRuntimeTestSupport(projectDir, moduleDir);
  const candidates: {
    aggregate: Aggregate;
    kind: ClassKind;
    sourceFile: string | null;
    unreachableReason?: string;
  }[] = [];
  for (const { aggregate, sourceFile } of nonGenerated) {
    if (wanted !== undefined) {
      const source = sourceFile === null ? null : await readText(sourceFile);
      const reason =
        source === null ? null : unreachableReason(source, sourceFile, runtimeTestSupport);
      candidates.push({
        aggregate,
        kind: classKindOf(aggregate.className, source),
        sourceFile,
        ...(reason === null ? {} : { unreachableReason: reason }),
      });
      continue;
    }
    if (sourceFile === null) {
      omittedGenerated += 1;
      continue;
    }
    const source = await readText(sourceFile);
    if (source !== null && isDiModule(aggregate.className, sourceFile, source)) {
      omittedDiModules += 1;
      continue;
    }
    const reason =
      source === null ? null : unreachableReason(source, sourceFile, runtimeTestSupport);
    candidates.push({
      aggregate,
      kind: classKindOf(aggregate.className, source),
      sourceFile,
      ...(reason === null ? {} : { unreachableReason: reason }),
    });
  }

  // Count only non-generated classes sharing the file so `ComposableSingletons` never hides `FooScreenKt`.
  const classesByFile = new Map<string, number>();
  for (const { aggregate, sourceFile } of nonGenerated) {
    if (sourceFile === null && wanted === undefined) {
      continue;
    }
    const key = fileKey(aggregate.className, aggregate.sourceFileName);
    classesByFile.set(key, (classesByFile.get(key) ?? 0) + 1);
  }

  const selected =
    wanted === undefined
      ? candidates.filter((entry) => entry.aggregate.lines.missed > 0)
      : candidates.filter((entry) => matchesClassName(entry.aggregate.className, wanted));

  // Non-UI classes first, then UI last; within each group, most missed lines, lowest %, then name.
  selected.sort((left, right) => {
    const rank = (entry: (typeof selected)[number]): number =>
      entry.unreachableReason !== undefined ? 2 : entry.kind === 'ui' ? 1 : 0;
    const leftRank = rank(left);
    const rightRank = rank(right);
    if (leftRank !== rightRank) {
      return leftRank - rightRank;
    }
    const missedDiff = right.aggregate.lines.missed - left.aggregate.lines.missed;
    if (missedDiff !== 0) {
      return missedDiff;
    }
    const leftPercent = percentOf(left.aggregate.lines) ?? 100;
    const rightPercent = percentOf(right.aggregate.lines) ?? 100;
    if (leftPercent !== rightPercent) {
      return leftPercent - rightPercent;
    }
    return left.aggregate.className.localeCompare(right.aggregate.className);
  });

  const testFiles = await indexTestFiles(projectDir, moduleDir);
  const coverageByFile = new Map<string, SourceFileCoverage>(
    report.sourceFiles.map((file) => [`${file.packageName}/${file.name}`, file]),
  );
  const maxRanges = wanted === undefined ? MAX_LIST_LINE_RANGES : Number.POSITIVE_INFINITY;
  const maxMethods = wanted === undefined ? 0 : MAX_DETAIL_UNTESTED_METHODS;
  const limit = wanted === undefined ? (options.limit ?? DEFAULT_LIMIT) : selected.length;
  const offset = wanted === undefined ? (options.offset ?? DEFAULT_OFFSET) : 0;
  const page = selected.slice(offset, offset + limit);

  const classes: UntestedClass[] = [];
  for (const { aggregate, kind, sourceFile, unreachableReason: reason } of page) {
    const { className, sourceFileName } = aggregate;
    const key = fileKey(className, sourceFileName);
    const fileCoverage = coverageByFile.get(key);
    const classesInFile = classesByFile.get(key) ?? 1;
    const source = sourceFile !== null && classesInFile > 1 ? await readText(sourceFile) : null;
    const selectedMissed = selectLinesOfClass(
      fileCoverage?.missedLines ?? [],
      className,
      classesInFile,
      sourceFile,
      source,
    );
    const selectedPartly = selectLinesOfClass(
      fileCoverage?.partlyCoveredLines ?? [],
      className,
      classesInFile,
      sourceFile,
      source,
    );
    const missedLines = formatLineRanges(selectedMissed ?? [], maxRanges);
    const partlyCoveredLines = formatLineRanges(selectedPartly ?? [], maxRanges);
    const testFile = findTestFile(testFiles, className);
    const otherTestFiles = await findOtherTestFiles(testFiles, readText, className, testFile);
    const untestedMethods = untestedMethodsOf(aggregate, maxMethods);

    const entry: UntestedClass = {
      className,
      ...(kind === 'other' ? {} : { kind }),
      ...(sourceFile === null ? {} : { sourceFile }),
      ...(testFile === null ? {} : { testFile }),
      ...(otherTestFiles.length === 0 ? {} : { otherTestFiles }),
      lines: { ...aggregate.lines },
      ...(aggregate.branches.covered === 0 && aggregate.branches.missed === 0
        ? {}
        : { branches: { ...aggregate.branches } }),
      ...(untestedMethods.length === 0 ? {} : { untestedMethods }),
      ...(reason === undefined ? {} : { unreachableReason: reason }),
      ...(missedLines === '' ? {} : { missedLines }),
      ...(partlyCoveredLines === '' ? {} : { partlyCoveredLines }),
    };

    if (aggregate.lines.missed > 0 && missedLines === '') {
      entry.missedLinesNote =
        fileCoverage === undefined
          ? 'Source file has no line entries in the Kover report.'
          : selectedMissed === null
            ? 'Could not isolate this class inside a shared source file (e.g. @file:JvmName).'
            : 'Kover attributed missed lines outside this class declaration (e.g. on an annotation).';
    }

    classes.push(entry);
  }

  return {
    totalClasses: candidates.length,
    classesWithMissedLines: candidates.filter((entry) => entry.aggregate.lines.missed > 0).length,
    omittedGenerated,
    omittedDiModules,
    classes,
    offset,
    ...(offset + page.length < selected.length ? { nextOffset: offset + page.length } : {}),
  };
}

/**
 * Lists the classes of one module that have lines without coverage. Non-UI
 * classes come before UI classes; within each group, classes are ordered by
 * missed lines descending, then lower line coverage percent, then name.
 *
 * With `className`, the result holds only that class, also when it is fully
 * covered, and its line numbers are complete.
 *
 * @throws UserError when the input is invalid, the module does not exist, or
 *   the report has no class of the given name
 */
export async function findUntested(
  context: KoverContext,
  input: FindUntestedInput,
): Promise<FindUntestedResult> {
  if (
    input.limit !== undefined &&
    (!Number.isInteger(input.limit) || input.limit < 1 || input.limit > MAX_LIMIT)
  ) {
    throw new UserError(`limit must be between 1 and ${MAX_LIMIT}.`);
  }
  if (
    input.offset !== undefined &&
    (!Number.isInteger(input.offset) || input.offset < 0 || input.offset > MAX_OFFSET)
  ) {
    throw new UserError(`offset must be between 0 and ${MAX_OFFSET}.`);
  }
  const outcome = await runKoverReport(context, input);
  const {
    report,
    moduleDir,
    task,
    status,
    detail,
    durationSeconds,
    koverSource,
    buildErrors,
    outputTail,
  } = outcome;
  if (report === null) {
    return {
      task,
      status,
      detail,
      durationSeconds,
      ...(koverSource === null ? {} : { koverSource }),
      totalClasses: 0,
      classesWithMissedLines: 0,
      classes: [],
      offset: input.offset ?? DEFAULT_OFFSET,
      ...(buildErrors.length === 0 ? {} : { buildErrors }),
      ...(outputTail === '' ? {} : { outputTail }),
    };
  }

  const analysis = await analyzeReportClasses(context.projectDir, moduleDir, report, {
    ...(input.className === undefined ? {} : { className: input.className }),
    ...(input.limit === undefined ? {} : { limit: input.limit }),
    ...(input.offset === undefined ? {} : { offset: input.offset }),
  });

  if (input.className !== undefined && analysis.classes.length === 0) {
    throw new UserError(
      `The coverage report of ${input.module} has no class named "${input.className}". Call find_untested without className to see the names.`,
    );
  }

  const { coverage } = await recordCoverageBaseline(
    context.projectDir,
    moduleDir,
    task,
    report.lines,
    report.branches,
    { onlyIfMissing: true },
  );

  return {
    task,
    status,
    ...(koverSource === 'injected' ? { detail } : {}),
    durationSeconds,
    ...(koverSource === null ? {} : { koverSource }),
    coverage,
    totalClasses: analysis.totalClasses,
    classesWithMissedLines: analysis.classesWithMissedLines,
    offset: analysis.offset,
    ...(analysis.nextOffset === undefined ? {} : { nextOffset: analysis.nextOffset }),
    ...(analysis.omittedGenerated === 0 ? {} : { omittedGenerated: analysis.omittedGenerated }),
    ...(analysis.omittedDiModules === 0 ? {} : { omittedDiModules: analysis.omittedDiModules }),
    classes: analysis.classes,
  };
}
