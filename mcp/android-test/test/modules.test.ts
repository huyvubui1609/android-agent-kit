import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { UserError } from '../src/errors.js';
import { detectModuleKind, findModule, listModules } from '../src/gradle/modules.js';
import { createTempDir, FIXTURES_DIR, removeTempDir, writeFiles } from './helpers/temp-project.js';

describe('detectModuleKind', () => {
  it.each([
    ['plugins { id("com.android.application") }'],
    ['plugins { id("com.android.library") }'],
    ["apply plugin: 'com.android.library'"],
    ['plugins { alias(libs.plugins.android.application) }'],
    ['plugins { alias(libs.plugins.myapp.android.library) }'],
    ['plugins { alias(libs.plugins.myapp.android.feature) }'],
    ['plugins { alias(libs.plugins.nowinandroid.android.library) }'],
    ['plugins { id("my.convention") }\n\nandroid {\n    namespace = "com.example"\n}'],
  ])('classifies %j as android', (buildSource) => {
    expect(detectModuleKind(buildSource, false)).toBe('android');
  });

  it.each([
    ['plugins { kotlin("jvm") }'],
    ['plugins { id("org.jetbrains.kotlin.jvm") }'],
    ['plugins { `java-library` }'],
    ["plugins { id 'java-library' }"],
    ['plugins { alias(libs.plugins.myapp.jvm.library) }'],
    // The name of the catalog contains "android", but the plugin is the JVM one.
    ['plugins { alias(libs.plugins.nowinandroid.jvm.library) }'],
  ])('classifies %j as jvm', (buildSource) => {
    expect(detectModuleKind(buildSource, false)).toBe('jvm');
  });

  it('classifies a module with an Android manifest as android, whatever the build file says', () => {
    expect(detectModuleKind('plugins { id("my.convention") }', true)).toBe('android');
    expect(detectModuleKind(null, true)).toBe('android');
  });

  it('returns unknown when there is no evidence', () => {
    expect(detectModuleKind('plugins { id("my.convention") }', false)).toBe('unknown');
    expect(detectModuleKind(null, false)).toBe('unknown');
  });

  it('ignores plugins that are commented out', () => {
    expect(detectModuleKind('// id("com.android.library")\nplugins { kotlin("jvm") }', false)).toBe(
      'jvm',
    );
  });
});

describe('listModules', () => {
  let projectDir: string;

  beforeEach(async () => {
    projectDir = await createTempDir('modules-');
  });

  afterEach(async () => {
    await removeTempDir(projectDir);
  });

  it('describes the modules of the JVM fixture project', async () => {
    expect(await listModules(path.join(FIXTURES_DIR, 'jvm-project'))).toEqual({
      rootProjectName: 'jvm-project',
      settingsFile: 'settings.gradle.kts',
      modules: [
        {
          path: ':calculator',
          dir: 'calculator',
          buildFile: 'calculator/build.gradle.kts',
          kind: 'jvm',
          sourceSets: ['main', 'test'],
        },
        {
          path: ':text:greeter',
          dir: 'text/greeter',
          buildFile: 'text/greeter/build.gradle.kts',
          kind: 'jvm',
          sourceSets: ['main', 'test'],
        },
      ],
      skipped: [],
    });
  });

  it('describes an Android module with a Groovy build file and extra source sets', async () => {
    await writeFiles(projectDir, {
      'settings.gradle': "include ':app'",
      'app/build.gradle': "plugins { id 'com.android.application' }",
      'app/src/main/AndroidManifest.xml': '<manifest />',
      'app/src/test/kotlin/ExampleTest.kt': '',
      'app/src/androidTest/kotlin/ExampleUiTest.kt': '',
      'app/src/debug/res/values/strings.xml': '',
    });

    expect((await listModules(projectDir)).modules).toEqual([
      {
        path: ':app',
        dir: 'app',
        buildFile: 'app/build.gradle',
        kind: 'android',
        sourceSets: ['androidTest', 'debug', 'main', 'test'],
      },
    ]);
  });

  it('lists the root project as ":" when it has its own sources', async () => {
    await writeFiles(projectDir, {
      'settings.gradle.kts': 'rootProject.name = "single"',
      'build.gradle.kts': 'plugins { kotlin("jvm") }',
      'src/main/kotlin/Main.kt': '',
    });

    expect((await listModules(projectDir)).modules).toEqual([
      { path: ':', dir: '.', buildFile: 'build.gradle.kts', kind: 'jvm', sourceSets: ['main'] },
    ]);
  });

  it('reports a module whose directory is missing as skipped', async () => {
    await writeFiles(projectDir, {
      'settings.gradle.kts': 'include(":app", ":ghost")',
      'app/build.gradle.kts': 'plugins { kotlin("jvm") }',
    });

    const project = await listModules(projectDir);

    expect(project.modules.map((module) => module.path)).toEqual([':app']);
    expect(project.skipped).toEqual([
      { path: ':ghost', reason: 'The directory "ghost" does not exist.' },
    ]);
  });

  it('skips a module whose directory is outside the project', async () => {
    await writeFiles(projectDir, {
      'settings.gradle.kts':
        'include(":shared")\nproject(":shared").projectDir = file("../shared")',
    });

    expect((await listModules(projectDir)).skipped).toEqual([
      { path: ':shared', reason: 'The path "../shared" is outside the project directory.' },
    ]);
  });

  it('rejects a directory without a settings file', async () => {
    await expect(listModules(projectDir)).rejects.toThrow(
      /No settings\.gradle\.kts or settings\.gradle in /,
    );
  });

  it('rejects a project directory that does not exist', async () => {
    await expect(listModules(path.join(projectDir, 'missing'))).rejects.toThrow(UserError);
  });
});

describe('findModule', () => {
  const fixture = path.join(FIXTURES_DIR, 'jvm-project');

  it('returns the module with the given path', async () => {
    expect((await findModule(fixture, ':text:greeter')).dir).toBe('text/greeter');
  });

  it('names the known modules when the module does not exist', async () => {
    await expect(findModule(fixture, ':app')).rejects.toThrow(
      'The project has no module ":app". Known modules: :calculator, :text:greeter.',
    );
  });
});
