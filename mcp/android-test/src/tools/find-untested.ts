import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { percentOf, type ClassCoverage, type Counter } from '../gradle/coverage-report.js';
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

export type ClassPriority = 'viewmodel' | 'usecase' | 'other' | 'ui';

export interface UntestedClass {
  /** Fully qualified name of the top-level class. Nested classes and lambdas are counted in it. */
  className: string;
  /**
   * `viewmodel` and `usecase` classes are listed first. `ui` classes are listed last: they are
   * activities, fragments, and Compose files, which local unit tests rarely reach.
   */
  priority: ClassPriority;
  /** Source file relative to the project root, or null when it was not found. */
  sourceFile: string | null;
  lines: CounterSummary;
  branches: CounterSummary;
  /** Methods of the class in which no line is covered. At most ten. */
  untestedMethods: string[];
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
  /^(?:R|BuildConfig|Manifest|Hilt_.*|Dagger.*|ComposableSingletons|.*_(?:Factory|MembersInjector|Impl|GeneratedInjector|HiltModules|HiltComponents|Provide\w*Factory))$/;

interface Aggregate {
  className: string;
  sourceFileName: string | null;
  lines: Counter;
  branches: Counter;
  untestedMethods: Set<string>;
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
  return isComposeFile || /(?:Activity|Fragment)$/.test(name) ? 'ui' : 'other';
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
      untestedMethods: new Set<string>(),
    };
    aggregate.lines.covered += coverage.lines.covered;
    aggregate.lines.missed += coverage.lines.missed;
    aggregate.branches.covered += coverage.branches.covered;
    aggregate.branches.missed += coverage.branches.missed;
    if (dollar === -1) {
      for (const method of coverage.methods) {
        const isOrdinary = !method.name.startsWith('<') && !method.name.includes('$');
        if (isOrdinary && method.lines.covered === 0 && method.lines.missed > 0) {
          aggregate.untestedMethods.add(method.name);
        }
      }
    }
    aggregates.set(className, aggregate);
  }
  return [...aggregates.values()];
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
  const withMissedLines: UntestedClass[] = [];
  for (const aggregate of all.filter((candidate) => candidate.lines.missed > 0)) {
    const sourceFile = await findSourceFile(
      context.projectDir,
      moduleDir,
      aggregate.className,
      aggregate.sourceFileName,
    );
    // Only a Kotlin file class needs its source read, to tell a Compose file from other code.
    const source =
      sourceFile !== null && aggregate.className.endsWith('Kt')
        ? await readFile(path.join(context.projectDir, sourceFile), 'utf8').catch(() => null)
        : null;
    withMissedLines.push({
      className: aggregate.className,
      priority: priorityOf(aggregate.className, source),
      sourceFile,
      lines: { ...aggregate.lines, percent: percentOf(aggregate.lines) },
      branches: { ...aggregate.branches, percent: percentOf(aggregate.branches) },
      untestedMethods: [...aggregate.untestedMethods].sort().slice(0, MAX_UNTESTED_METHODS),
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
