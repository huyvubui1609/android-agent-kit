import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  detectModuleTestLibraries,
  filterConventions,
  parseVersionCatalogLibraries,
  readConventions,
  readConventionsForModule,
} from '../src/conventions.js';
import { UserError } from '../src/errors.js';
import { createTempDir, removeTempDir, writeFiles } from './helpers/temp-project.js';

describe('parseVersionCatalogLibraries', () => {
  it('parses string, module, and group/name entries in [libraries] only', () => {
    const toml = `
[versions]
turbine = "1.2.0"

[libraries]
junit4 = { group = "junit", name = "junit", version.ref = "junit4" }
google-truth = { module = "com.google.truth:truth", version = "1.4.4" }
mockk_core = "io.mockk:mockk:1.13.12"
# commented = "app.cash.turbine:turbine:1.0.0"

[plugins]
hilt = { id = "com.google.dagger.hilt.android", version = "2.53" }
`;
    const map = parseVersionCatalogLibraries(toml);

    expect(map.get('junit4')).toBe('junit:junit');
    expect(map.get('google.truth')).toBe('com.google.truth:truth');
    expect(map.get('mockk.core')).toBe('io.mockk:mockk:1.13.12');
    expect(map.has('turbine')).toBe(false);
    expect(map.has('commented')).toBe(false);
    expect(map.has('hilt')).toBe(false);
  });
});

describe('detectModuleTestLibraries and readConventionsForModule', () => {
  let projectDir: string;

  beforeEach(async () => {
    projectDir = await createTempDir('conventions-');
  });

  afterEach(async () => {
    await removeTempDir(projectDir);
  });

  it('detects JUnit 4 and Truth from a version catalog and imports, omitting JUnit 5/MockK/Turbine/Coroutines', async () => {
    await writeFiles(projectDir, {
      'settings.gradle.kts': 'include(":app")',
      'gradle/libs.versions.toml': [
        '[versions]',
        'turbine = "1.0.0"',
        '[libraries]',
        'junit4 = { group = "junit", name = "junit", version = "4.13.2" }',
        'google-truth = { group = "com.google.truth", name = "truth", version = "1.4.4" }',
        'mockk = { group = "io.mockk", name = "mockk", version = "1.13.12" }',
      ].join('\n'),
      'app/build.gradle.kts': [
        'plugins { id("com.android.application") }',
        'dependencies {',
        '    testImplementation(libs.junit4)',
        '    testImplementation(libs.google.truth)',
        '    androidTestImplementation(libs.mockk)',
        '}',
      ].join('\n'),
      'app/src/test/kotlin/p/FooTest.kt': [
        'import org.junit.Test',
        'import com.google.common.truth.Truth.assertThat',
        'class FooTest { @Test fun ok() {} }',
      ].join('\n'),
    });

    const detected = await detectModuleTestLibraries(projectDir, ':app');
    const text = await readConventionsForModule(projectDir, ':app');

    expect(detected).toEqual(['junit4', 'truth']);
    expect(text).toContain('Detected in :app: JUnit 4, Truth.');
    expect(text).toContain('## Follow the module first');
    expect(text).toContain('## Assertions');
    expect(text).not.toContain('## JUnit 5');
    expect(text).not.toContain('## MockK');
    expect(text).not.toContain('## Turbine');
    expect(text).not.toContain('## Coroutines');
    expect(
      text.match(/JUnit 5|jupiter|MockK|Turbine|BeforeEachCallback|AfterEachCallback/g) ?? [],
    ).toEqual([]);
  });

  it('detects JUnit 5, MockK, Turbine, and kotlinx-coroutines-test', async () => {
    await writeFiles(projectDir, {
      'settings.gradle.kts': 'include(":feature")',
      'feature/build.gradle.kts': [
        'plugins { kotlin("jvm") }',
        'dependencies {',
        '    testImplementation("org.junit.jupiter:junit-jupiter:5.10.2")',
        '    testImplementation("io.mockk:mockk:1.13.12")',
        '    testImplementation("app.cash.turbine:turbine:1.1.0")',
        '    testImplementation("org.jetbrains.kotlinx:kotlinx-coroutines-test:1.8.1")',
        '}',
        'tasks.test { useJUnitPlatform() }',
      ].join('\n'),
    });

    const detected = await detectModuleTestLibraries(projectDir, ':feature');
    const text = await readConventionsForModule(projectDir, ':feature');

    expect(detected).toEqual(['junit5', 'mockk', 'turbine', 'coroutines-test']);
    expect(text).toContain(
      'Detected in :feature: JUnit 5, MockK, Turbine, kotlinx-coroutines-test.',
    );
    expect(text).toContain('## JUnit 5');
    expect(text).toContain('## MockK');
    expect(text).toContain('## Turbine');
    expect(text).toContain('## Coroutines');
  });

  it('detects libraries from existing test imports when build file uses a convention plugin', async () => {
    await writeFiles(projectDir, {
      'settings.gradle.kts': 'include(":domain")',
      'domain/build.gradle.kts': 'plugins { id("my.jvm.library") }',
      'domain/src/test/kotlin/p/UseCaseTest.kt': [
        'import kotlin.test.Test',
        'import kotlinx.coroutines.test.runTest',
        'class UseCaseTest {}',
      ].join('\n'),
    });

    const detected = await detectModuleTestLibraries(projectDir, ':domain');
    const text = await readConventionsForModule(projectDir, ':domain');

    expect(detected).toEqual(['kotlin-test', 'coroutines-test']);
    expect(text).toContain('## Coroutines');
    expect(text).not.toContain('## JUnit 5');
    expect(text).not.toContain('## MockK');
    expect(text).not.toContain('## Turbine');
  });

  it('returns the full guide with a note when a module has no tests or recognizable libraries', async () => {
    await writeFiles(projectDir, {
      'settings.gradle.kts': 'include(":empty")',
      'empty/build.gradle.kts': 'plugins { kotlin("jvm") }',
    });
    const full = await readConventions();

    const text = await readConventionsForModule(projectDir, ':empty');

    expect(text).toBe(
      `Detected in :empty: no test framework or libraries found (returning full guide).\n\n${full}`,
    );
  });

  it('returns the full guide unchanged when module is omitted', async () => {
    const full = await readConventions();

    expect(await readConventionsForModule(projectDir)).toBe(full);
  });

  it('rejects an invalid module path', async () => {
    await expect(detectModuleTestLibraries(projectDir, '../outside')).rejects.toThrow(UserError);
  });
});

describe('filterConventions', () => {
  it('keeps the preamble and always-on sections', async () => {
    const guide = await readConventions();
    const filtered = filterConventions(guide, ':m', ['junit4']);

    expect(filtered).toContain('# Android unit test conventions');
    expect(filtered).toContain('## Follow the module first');
    expect(filtered).toContain('## Tests that prove nothing');
    expect(filtered).not.toContain('## JUnit 5');
  });
});
