import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { UserError } from './errors.js';
import { findModule } from './gradle/modules.js';
import { MODULE_PATH_PATTERN } from './gradle/settings.js';
import { stripComments } from './gradle/source-text.js';
import { resolveInsideProject } from './project/paths.js';

export const CONVENTIONS_URI = 'android-test://conventions';

// The guide sits in `resources/`, one level above both `src/` and the compiled `dist/`.
const CONVENTIONS_FILE = new URL('../resources/test-conventions.md', import.meta.url);
const MAX_SCANNED_TEST_FILES = 100;

export type DetectedLibrary =
  | 'junit5'
  | 'junit4'
  | 'kotlin-test'
  | 'truth'
  | 'kotest'
  | 'assertj'
  | 'mockk'
  | 'mockito'
  | 'turbine'
  | 'coroutines-test';

const LIBRARY_LABELS: Record<DetectedLibrary, string> = {
  junit5: 'JUnit 5',
  junit4: 'JUnit 4',
  'kotlin-test': 'kotlin.test',
  truth: 'Truth',
  kotest: 'Kotest',
  assertj: 'AssertJ',
  mockk: 'MockK',
  mockito: 'Mockito',
  turbine: 'Turbine',
  'coroutines-test': 'kotlinx-coroutines-test',
};

const COORDINATE_PATTERNS: readonly [DetectedLibrary, RegExp][] = [
  ['junit5', /\borg\.junit\.jupiter\b|\bjunit-jupiter\b/],
  ['junit4', /(?:^|["'])junit:junit(?::|["'$])/],
  ['kotlin-test', /\bkotlin-test\b|\bkotlin\(\s*["']test/],
  ['truth', /\bcom\.google\.truth:truth\b/],
  ['kotest', /\bio\.kotest\b/],
  ['assertj', /\borg\.assertj\b/],
  ['mockk', /\bio\.mockk\b/],
  ['mockito', /\borg\.mockito\b/],
  ['turbine', /\bapp\.cash\.turbine\b/],
  ['coroutines-test', /\bkotlinx-coroutines-test\b/],
];

const IMPORT_PATTERNS: readonly [DetectedLibrary, RegExp][] = [
  ['junit5', /^\s*import\s+org\.junit\.jupiter\./m],
  ['junit4', /^\s*import\s+org\.junit\.(?:Test|Assert|Rule|Before|After|Ignore|runner\.)/m],
  ['kotlin-test', /^\s*import\s+kotlin\.test\./m],
  ['truth', /^\s*import\s+com\.google\.common\.truth\./m],
  ['kotest', /^\s*import\s+io\.kotest\./m],
  ['assertj', /^\s*import\s+org\.assertj\./m],
  ['mockk', /^\s*import\s+io\.mockk\./m],
  ['mockito', /^\s*import\s+org\.mockito\./m],
  ['turbine', /^\s*import\s+app\.cash\.turbine\./m],
  ['coroutines-test', /^\s*import\s+kotlinx\.coroutines\.test\./m],
];

/** Conditional `## <Heading>` sections in `test-conventions.md` and which library enables each. */
const SECTION_LIBRARY: Record<string, DetectedLibrary> = {
  'JUnit 5': 'junit5',
  MockK: 'mockk',
  Coroutines: 'coroutines-test',
  Turbine: 'turbine',
};

/** Returns the full Android unit-testing guide as Markdown. */
export async function readConventions(): Promise<string> {
  return readFile(CONVENTIONS_FILE, 'utf8');
}

/**
 * Parses `[libraries]` entries from a Gradle version catalog (`libs.versions.toml`)
 * into a map from normalized accessor name (`google.truth`) to coordinate string.
 */
export function parseVersionCatalogLibraries(toml: string): Map<string, string> {
  const result = new Map<string, string>();
  let inLibraries = false;
  for (const rawLine of toml.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, '').trim();
    if (line === '') {
      continue;
    }
    if (line.startsWith('[')) {
      inLibraries = line === '[libraries]';
      continue;
    }
    if (!inLibraries) {
      continue;
    }
    const equals = line.indexOf('=');
    if (equals <= 0) {
      continue;
    }
    const key = line.slice(0, equals).trim().replace(/[-_]/g, '.');
    const value = line.slice(equals + 1).trim();
    if (value.startsWith('"') || value.startsWith("'")) {
      result.set(key, value.slice(1, -1));
      continue;
    }
    const moduleMatch = /\bmodule\s*=\s*["']([^"']+)["']/.exec(value);
    if (moduleMatch?.[1] !== undefined) {
      result.set(key, moduleMatch[1]);
      continue;
    }
    const groupMatch = /\bgroup\s*=\s*["']([^"']+)["']/.exec(value);
    const nameMatch = /\bname\s*=\s*["']([^"']+)["']/.exec(value);
    if (groupMatch?.[1] !== undefined && nameMatch?.[1] !== undefined) {
      result.set(key, `${groupMatch[1]}:${nameMatch[1]}`);
    }
  }
  return result;
}

function detectInBuildFile(buildSource: string, catalog: Map<string, string>): DetectedLibrary[] {
  const found = new Set<DetectedLibrary>();
  const text = stripComments(buildSource);
  if (/\buseJUnitPlatform\s*\(/.test(text)) {
    found.add('junit5');
  }
  // Inspect only unit-test dependency lines (not androidTestImplementation).
  const testDepLines = text
    .split(/\r?\n/)
    .filter((line) => /\btest(?:Implementation|RuntimeOnly|Api|CompileOnly)\b/.test(line));
  for (const line of testDepLines) {
    for (const [lib, pattern] of COORDINATE_PATTERNS) {
      if (pattern.test(line)) {
        found.add(lib);
      }
    }
    for (const match of line.matchAll(/\blibs\.([A-Za-z0-9_.-]+)/g)) {
      const alias = match[1]?.replace(/[-_]/g, '.');
      const coord = alias === undefined ? undefined : catalog.get(alias);
      if (coord === undefined) {
        continue;
      }
      for (const [lib, pattern] of COORDINATE_PATTERNS) {
        if (pattern.test(coord)) {
          found.add(lib);
        }
      }
    }
  }
  return [...found];
}

async function detectInTestImports(
  projectDir: string,
  moduleDir: string,
): Promise<DetectedLibrary[]> {
  const found = new Set<DetectedLibrary>();
  const sourceRoot = await resolveInsideProject(projectDir, path.join(moduleDir, 'src'));
  const sourceSets = await readdir(sourceRoot, { withFileTypes: true }).catch(() => []);
  let scanned = 0;

  for (const sourceSet of sourceSets) {
    if (!sourceSet.isDirectory() || !/^test/.test(sourceSet.name)) {
      continue;
    }
    const entries = await readdir(path.join(sourceRoot, sourceSet.name), {
      withFileTypes: true,
      recursive: true,
    }).catch(() => []);
    for (const entry of entries) {
      if (scanned >= MAX_SCANNED_TEST_FILES) {
        return [...found];
      }
      if (!entry.isFile() || !/\.(?:kt|java)$/.test(entry.name)) {
        continue;
      }
      const relative = path.relative(projectDir, path.join(entry.parentPath, entry.name));
      let absolute: string;
      try {
        absolute = await resolveInsideProject(projectDir, relative);
      } catch (error) {
        if (error instanceof UserError) {
          continue;
        }
        throw error;
      }
      const source = await readFile(absolute, 'utf8').catch(() => null);
      if (source === null) {
        continue;
      }
      scanned += 1;
      for (const [lib, pattern] of IMPORT_PATTERNS) {
        if (pattern.test(source)) {
          found.add(lib);
        }
      }
    }
  }
  return [...found];
}

/** Detects which test libraries a module uses from its build file, version catalog, and test imports. */
export async function detectModuleTestLibraries(
  projectDir: string,
  modulePath: string,
): Promise<DetectedLibrary[]> {
  if (modulePath !== ':' && !MODULE_PATH_PATTERN.test(modulePath)) {
    throw new UserError(
      `"${modulePath}" is not a Gradle module path. Use a path from list_modules, such as ":app" or ":feature:login".`,
    );
  }
  const module = await findModule(projectDir, modulePath);
  const found = new Set<DetectedLibrary>();

  const catalogPath = await resolveInsideProject(
    projectDir,
    path.join('gradle', 'libs.versions.toml'),
  );
  const catalogText = await readFile(catalogPath, 'utf8').catch(() => null);
  const catalog =
    catalogText === null ? new Map<string, string>() : parseVersionCatalogLibraries(catalogText);

  if (module.buildFile !== null) {
    const buildPath = await resolveInsideProject(projectDir, module.buildFile);
    const buildText = await readFile(buildPath, 'utf8').catch(() => null);
    if (buildText !== null) {
      for (const lib of detectInBuildFile(buildText, catalog)) {
        found.add(lib);
      }
    }
  }

  for (const lib of await detectInTestImports(projectDir, module.dir)) {
    found.add(lib);
  }

  return Object.keys(LIBRARY_LABELS).filter((lib) =>
    found.has(lib as DetectedLibrary),
  ) as DetectedLibrary[];
}

/** Filters `test-conventions.md` to the sections that apply to `detected`. */
export function filterConventions(
  guide: string,
  modulePath: string,
  detected: readonly DetectedLibrary[],
): string {
  if (detected.length === 0) {
    return `Detected in ${modulePath}: no test framework or libraries found (returning full guide).\n\n${guide}`;
  }
  const labels = detected.map((lib) => LIBRARY_LABELS[lib]).join(', ');
  const present = new Set(detected);
  const sections = guide.split(/^(?=## )/m);
  const kept = sections.filter((section, index) => {
    if (index === 0) {
      return true;
    }
    const heading = section.slice(3).split(/\r?\n/, 1)[0]?.trim() ?? '';
    const required = SECTION_LIBRARY[heading];
    return required === undefined || present.has(required);
  });
  let text = kept.join('').trimEnd();
  if (present.has('junit4')) {
    text = text.replace(
      / {2}```kotlin\n[\s\S]*?class MainDispatcherExtension[\s\S]*?\n {2}```\n?/,
      '  ```kotlin\n  class MainDispatcherRule(\n      private val dispatcher: TestDispatcher = UnconfinedTestDispatcher(),\n  ) : TestWatcher() {\n      override fun starting(description: Description) = Dispatchers.setMain(dispatcher)\n      override fun finished(description: Description) = Dispatchers.resetMain()\n  }\n  ```\n',
    );
  } else if (!present.has('junit5')) {
    text = text.replace(
      / {2}```kotlin\n[\s\S]*?class MainDispatcherExtension[\s\S]*?\n {2}```\n?/,
      '  Use the module-provided test rule or extension for its test framework.\n',
    );
  }
  if (!present.has('junit5')) {
    text = text
      .replace(/JUnit 5/g, '')
      .replace(/org\.junit\.jupiter(?:\.[A-Za-z]+)*/g, '')
      .replace(/jupiter/gi, '')
      .replace(/BeforeEachCallback|AfterEachCallback|@ExtendWith(?:\([^)]*\))?/g, '')
      .replace(/ +\n/g, '\n');
  }
  if (!present.has('mockk')) {
    text = text.replace(/\bMockK\b/g, 'mocking library');
  }
  if (!present.has('turbine')) {
    text = text.replace(/\bTurbine\b/g, 'flow testing');
  }
  return `Detected in ${modulePath}: ${labels}.\n\n${text}\n`;
}

/**
 * Returns the conventions guide, optionally filtered to the test libraries
 * detected in `modulePath`.
 */
export async function readConventionsForModule(
  projectDir: string,
  modulePath?: string,
): Promise<string> {
  const guide = await readConventions();
  if (modulePath === undefined) {
    return guide;
  }
  const detected = await detectModuleTestLibraries(projectDir, modulePath);
  return filterConventions(guide, modulePath, detected);
}
