import { readdir, readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import { UserError } from '../errors.js';
import { findModule } from '../gradle/modules.js';
import { MODULE_PATH_PATTERN } from '../gradle/settings.js';
import { resolveInsideProject } from '../project/paths.js';
import {
  checkTestSource,
  testFileClassNames,
  type TestCheckFinding,
} from '../project/test-checks.js';

export const MAX_CHECK_FINDINGS = 50;
export const MAX_RUN_TEST_FINDINGS = 25;
const MAX_CHECK_FILES = 500;
const MAX_FILTER_CHARS = 300;
// Matches ASCII control characters, which a test filter never needs.
// eslint-disable-next-line no-control-regex
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/;

export interface CheckTestsInput {
  module: string;
  tests?: string | undefined;
}

export interface CompactTestFinding extends Omit<TestCheckFinding, 'testName'> {
  testName?: string;
}

export interface CheckTestsResult {
  module: string;
  /** Number of local unit-test files checked. */
  filesChecked: number;
  /** Matching test files skipped because of the file cap; omitted when 0. */
  omittedFiles?: number;
  /** Findings (at most `MAX_CHECK_FINDINGS`); omitted when empty. */
  findings?: CompactTestFinding[];
  /** Findings left out because of the cap; omitted when 0. */
  omittedFindings?: number;
}

/** Validates a Gradle `--tests` filter shared by `run_tests` and `check_tests`. */
export function validateTestsFilter(filter: string): void {
  if (filter.trim() === '' || filter.length > MAX_FILTER_CHARS || CONTROL_CHARACTERS.test(filter)) {
    throw new UserError(
      `The tests filter must be 1 to ${MAX_FILTER_CHARS} printable characters, such as "com.example.LoginViewModelTest" or "com.example.*".`,
    );
  }
  if (filter.startsWith('-')) {
    throw new UserError('The tests filter must not start with "-".');
  }
}

function globToRegExp(glob: string): RegExp {
  const escaped = glob.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
  return new RegExp(`^${escaped}$`);
}

/**
 * Matches a Gradle `--tests` filter against a test class's fully qualified name.
 * Accepts exact class names, simple class names (when the filter has no dot),
 * wildcards (`*`), and method filters (`com.example.FooTest.some method`).
 */
export function matchesClassFilter(classFqn: string, filter: string): boolean {
  const simple = classFqn.slice(classFqn.lastIndexOf('.') + 1);
  if (!filter.includes('.') && !filter.includes('*')) {
    return simple === filter;
  }
  const pattern = globToRegExp(filter);
  if (pattern.test(classFqn)) {
    return true;
  }
  if (!filter.includes('.')) {
    return pattern.test(simple);
  }
  // Method filter such as `com.example.FooTest.some test` or `com.example.FooTest.*`.
  return filter.startsWith(`${classFqn}.`);
}

async function listUnitTestFiles(projectDir: string, moduleDir: string): Promise<string[]> {
  const root = await realpath(projectDir);
  const sourceRoot = await resolveInsideProject(root, path.join(moduleDir, 'src'));
  const sourceSets = await readdir(sourceRoot, { withFileTypes: true }).catch(() => []);
  const files: string[] = [];

  for (const sourceSet of sourceSets) {
    if (!sourceSet.isDirectory() || !/^test/.test(sourceSet.name)) {
      continue;
    }
    const entries = await readdir(path.join(sourceRoot, sourceSet.name), {
      withFileTypes: true,
      recursive: true,
    }).catch(() => []);
    for (const entry of entries) {
      if (!entry.isFile() || !/\.(?:kt|java)$/.test(entry.name)) {
        continue;
      }
      const relative = path
        .relative(root, path.join(entry.parentPath, entry.name))
        .split(path.sep)
        .join('/');
      files.push(relative);
    }
  }
  return files.sort();
}

export interface CheckModuleOptions {
  /** Gradle `--tests` filter. */
  filter?: string | undefined;
  /** Exact class FQNs to check (used by `run_tests` after Gradle reports which classes ran). */
  classNames?: readonly string[] | undefined;
  /** Maximum findings to return. */
  maxFindings: number;
}

export function compactFindings(findings: readonly TestCheckFinding[]): CompactTestFinding[] {
  return findings.map(({ testName, ...rest }) =>
    testName === null ? rest : { ...rest, testName },
  );
}

export async function checkModuleTestFiles(
  projectDir: string,
  moduleDir: string,
  options: CheckModuleOptions,
): Promise<{
  filesChecked: number;
  omittedFiles: number;
  findings: CompactTestFinding[];
  omittedFindings: number;
}> {
  const files = await listUnitTestFiles(projectDir, moduleDir);
  const classSet =
    options.classNames !== undefined && options.classNames.length > 0
      ? new Set(options.classNames.map((name) => name.split('$')[0] ?? name))
      : null;

  let filesChecked = 0;
  let omittedFiles = 0;
  const findings: CompactTestFinding[] = [];
  let omittedFindings = 0;

  for (const relative of files) {
    let absolutePath: string;
    try {
      absolutePath = await resolveInsideProject(projectDir, relative);
    } catch (error) {
      if (error instanceof UserError) {
        continue;
      }
      throw error;
    }
    const source = await readFile(absolutePath, 'utf8').catch(() => null);
    if (source === null) {
      continue;
    }
    const language = relative.endsWith('.java') ? 'java' : 'kotlin';
    if (classSet !== null || options.filter !== undefined) {
      const classes = testFileClassNames(source, relative, language);
      const matches =
        classSet !== null
          ? classes.some((cls) => classSet.has(cls))
          : classes.some((cls) => matchesClassFilter(cls, options.filter ?? ''));
      if (!matches) {
        continue;
      }
    }
    if (filesChecked >= MAX_CHECK_FILES) {
      omittedFiles += 1;
      continue;
    }
    filesChecked += 1;
    for (const finding of compactFindings(checkTestSource(source, relative, language))) {
      if (findings.length < options.maxFindings) {
        findings.push(finding);
      } else {
        omittedFindings += 1;
      }
    }
  }

  return { filesChecked, omittedFiles, findings, omittedFindings };
}

/**
 * Runs static heuristic checks on a module's local unit-test files without
 * running Gradle, so it works even when the project does not compile.
 *
 * @throws UserError when the input is invalid or the module does not exist
 */
export async function checkTests(
  projectDir: string,
  input: CheckTestsInput,
): Promise<CheckTestsResult> {
  if (input.module !== ':' && !MODULE_PATH_PATTERN.test(input.module)) {
    throw new UserError(
      `"${input.module}" is not a Gradle module path. Use a path from list_modules, such as ":app" or ":feature:login".`,
    );
  }
  if (input.tests !== undefined) {
    validateTestsFilter(input.tests);
  }
  const module = await findModule(projectDir, input.module);
  const result = await checkModuleTestFiles(projectDir, module.dir, {
    filter: input.tests,
    maxFindings: MAX_CHECK_FINDINGS,
  });
  return {
    module: module.path,
    filesChecked: result.filesChecked,
    ...(result.omittedFiles === 0 ? {} : { omittedFiles: result.omittedFiles }),
    ...(result.findings.length === 0 ? {} : { findings: result.findings }),
    ...(result.omittedFindings === 0 ? {} : { omittedFindings: result.omittedFindings }),
  };
}
