import { readdir, readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { UserError } from '../errors.js';
import { resolveInsideProject } from '../project/paths.js';
import { parseSettings } from './settings.js';
import { stripComments } from './source-text.js';

export type ModuleKind = 'android' | 'jvm' | 'unknown';

export interface ModuleInfo {
  /** Gradle project path. The root project is `:`. */
  path: string;
  /** Directory relative to the project root, with forward slashes. `.` for the root project. */
  dir: string;
  /** Build file relative to the project root, or null when the module has none. */
  buildFile: string | null;
  kind: ModuleKind;
  /** Names of the directories under `src/`, sorted. */
  sourceSets: string[];
}

export interface SkippedModule {
  path: string;
  reason: string;
}

export interface ProjectModules {
  rootProjectName: string | null;
  /** Settings file name, relative to the project root. */
  settingsFile: string;
  modules: ModuleInfo[];
  /** Modules named in the settings file that could not be used, with the reason. */
  skipped: SkippedModule[];
}

const SETTINGS_FILES = ['settings.gradle.kts', 'settings.gradle'];
const BUILD_FILES = ['build.gradle.kts', 'build.gradle'];

const ANDROID_PATTERNS = [
  /com\.android\.(?:application|library|dynamic-feature|test|kotlin\.multiplatform\.library)/,
  /libs\.plugins\.[\w.]*android[\w.]*\.(?:application|library|feature|test)\b/i,
  /^\s*android\s*\{/m,
];
const JVM_PATTERNS = [
  /kotlin\(\s*["']jvm["']\s*\)/,
  /org\.jetbrains\.kotlin\.jvm/,
  /libs\.plugins\.[\w.]*\bjvm\b/i,
  /`java-library`|["']java-library["']|["']java["']|^\s*(?:java|application)\s*$/m,
];

async function isFile(file: string): Promise<boolean> {
  return (await stat(file).catch(() => null))?.isFile() ?? false;
}

async function isDirectory(directory: string): Promise<boolean> {
  return (await stat(directory).catch(() => null))?.isDirectory() ?? false;
}

async function firstExisting(directory: string, names: readonly string[]): Promise<string | null> {
  for (const name of names) {
    if (await isFile(path.join(directory, name))) {
      return name;
    }
  }
  return null;
}

/**
 * Classifies a module from its build file. Convention plugins hide the real
 * plugin, so the result is a best guess: version-catalog aliases and an
 * `android { }` block count as evidence, and so does an Android manifest.
 */
export function detectModuleKind(
  buildSource: string | null,
  hasAndroidManifest: boolean,
): ModuleKind {
  const text = buildSource === null ? '' : stripComments(buildSource);
  if (hasAndroidManifest || ANDROID_PATTERNS.some((pattern) => pattern.test(text))) {
    return 'android';
  }
  return JVM_PATTERNS.some((pattern) => pattern.test(text)) ? 'jvm' : 'unknown';
}

/** projectDir must be a real path, with symlinks already resolved. */
async function describeModule(
  projectDir: string,
  modulePath: string,
  dir: string,
): Promise<ModuleInfo> {
  const absoluteDir = await resolveInsideProject(projectDir, dir);
  if (!(await isDirectory(absoluteDir))) {
    throw new UserError(`The directory "${dir}" does not exist.`);
  }
  const buildFileName = await firstExisting(absoluteDir, BUILD_FILES);
  const buildSource =
    buildFileName === null ? null : await readFile(path.join(absoluteDir, buildFileName), 'utf8');
  const hasManifest = await isFile(path.join(absoluteDir, 'src', 'main', 'AndroidManifest.xml'));

  const sourceEntries = await readdir(path.join(absoluteDir, 'src'), { withFileTypes: true }).catch(
    () => [],
  );
  const relativeDir = path.relative(projectDir, absoluteDir).split(path.sep).join('/');
  return {
    path: modulePath,
    dir: relativeDir === '' ? '.' : relativeDir,
    buildFile:
      buildFileName === null
        ? null
        : path.posix.join(relativeDir === '' ? '.' : relativeDir, buildFileName),
    kind: detectModuleKind(buildSource, hasManifest),
    sourceSets: sourceEntries
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort(),
  };
}

/**
 * Lists the modules of the Gradle project in `projectDir`, from its settings file.
 * The root project is listed as `:` when it has its own `src/` directory.
 *
 * @throws UserError when the directory is not a Gradle project
 */
export async function listModules(projectDir: string): Promise<ProjectModules> {
  if (!(await isDirectory(projectDir))) {
    throw new UserError(
      `The project directory "${projectDir}" does not exist. Start the server with --project-dir <path to the Gradle project>.`,
    );
  }
  const root = await realpath(projectDir);
  const settingsFile = await firstExisting(root, SETTINGS_FILES);
  if (settingsFile === null) {
    throw new UserError(
      `No settings.gradle.kts or settings.gradle in "${projectDir}". Start the server with --project-dir <path to the Gradle project>.`,
    );
  }
  const settings = parseSettings(await readFile(path.join(root, settingsFile), 'utf8'));

  const modules: ModuleInfo[] = [];
  const skipped: SkippedModule[] = [];
  if (await isDirectory(path.join(root, 'src'))) {
    modules.push(await describeModule(root, ':', '.'));
  }
  for (const module of settings.modules) {
    try {
      modules.push(await describeModule(root, module.path, module.dir));
    } catch (error) {
      if (!(error instanceof UserError)) {
        throw error;
      }
      skipped.push({ path: module.path, reason: error.message });
    }
  }
  return { rootProjectName: settings.rootProjectName, settingsFile, modules, skipped };
}

/**
 * Finds one module by its Gradle path.
 *
 * @throws UserError when the project has no such module
 */
export async function findModule(projectDir: string, modulePath: string): Promise<ModuleInfo> {
  const { modules, skipped } = await listModules(projectDir);
  const module = modules.find((candidate) => candidate.path === modulePath);
  if (module !== undefined) {
    return module;
  }
  const skippedModule = skipped.find((candidate) => candidate.path === modulePath);
  if (skippedModule !== undefined) {
    throw new UserError(`The module "${modulePath}" cannot be used: ${skippedModule.reason}`);
  }
  const known = modules.map((candidate) => candidate.path).join(', ');
  throw new UserError(
    `The project has no module "${modulePath}". Known modules: ${known === '' ? 'none' : known}.`,
  );
}
