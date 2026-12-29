import { stripComments } from './source-text.js';

/** A Gradle project path such as `:app` or `:feature:login`. */
export const MODULE_PATH_PATTERN = /^(?::[A-Za-z0-9_][A-Za-z0-9_.-]*)+$/;

export interface SettingsModule {
  /** Gradle project path, always starting with a colon. */
  path: string;
  /** Directory relative to the project root, with forward slashes. */
  dir: string;
}

export interface ParsedSettings {
  rootProjectName: string | null;
  modules: SettingsModule[];
}

const INCLUDE_PATTERN = /\binclude(?![A-Za-z0-9_])\s*\(?\s*((?:(?:"[^"\n]*"|'[^'\n]*')\s*,?\s*)+)/g;
const STRING_PATTERN = /"([^"\n]*)"|'([^'\n]*)'/g;
const ROOT_NAME_PATTERN = /\brootProject\.name\s*=\s*(?:"([^"\n]*)"|'([^'\n]*)')/;
const PROJECT_DIR_PATTERN =
  /\bproject\(\s*["'](:[^"'\n]+)["']\s*\)\.projectDir\s*=\s*(?:new\s+)?(?:file|File)\(\s*(?:(?:rootDir|settingsDir|rootProject\.projectDir)\s*,\s*)?["']([^"'\n]+)["']\s*\)/g;

function defaultDir(modulePath: string): string {
  return modulePath.slice(1).split(':').join('/');
}

/**
 * Reads the modules out of a `settings.gradle` or `settings.gradle.kts` file
 * by static analysis. It understands `include` calls with string literals and
 * `project(":x").projectDir = file("dir")` overrides. Modules that are added by
 * code, such as a loop over directories, are not found.
 */
export function parseSettings(source: string): ParsedSettings {
  const text = stripComments(source);

  const directories = new Map<string, string>();
  for (const match of text.matchAll(PROJECT_DIR_PATTERN)) {
    const [, modulePath, dir] = match;
    if (modulePath !== undefined && dir !== undefined) {
      directories.set(modulePath, dir.replaceAll('\\', '/'));
    }
  }

  const modules = new Map<string, SettingsModule>();
  for (const include of text.matchAll(INCLUDE_PATTERN)) {
    for (const literal of (include[1] ?? '').matchAll(STRING_PATTERN)) {
      const raw = (literal[1] ?? literal[2] ?? '').trim();
      const modulePath = raw.startsWith(':') ? raw : `:${raw}`;
      if (MODULE_PATH_PATTERN.test(modulePath) && !modules.has(modulePath)) {
        modules.set(modulePath, {
          path: modulePath,
          dir: directories.get(modulePath) ?? defaultDir(modulePath),
        });
      }
    }
  }

  const rootName = ROOT_NAME_PATTERN.exec(text);
  return {
    rootProjectName: rootName?.[1] ?? rootName?.[2] ?? null,
    modules: [...modules.values()],
  };
}
