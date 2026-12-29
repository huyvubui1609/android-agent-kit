import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { KoverContext } from '../src/gradle/kover.js';
import type { GradleRunner } from '../src/gradle/runner.js';
import {
  findUntested,
  formatLineRanges,
  isGenerated,
  priorityOf,
} from '../src/tools/find-untested.js';
import { scriptedGradle } from './helpers/fake-gradle.js';
import { createTempDir, removeTempDir, writeFiles } from './helpers/temp-project.js';

interface ClassSpec {
  name: string;
  file?: string;
  lines: [covered: number, missed: number];
  branches?: [covered: number, missed: number];
  methods?: Record<string, [covered: number, missed: number]>;
}

function classXml(spec: ClassSpec): string {
  const methods = Object.entries(spec.methods ?? {})
    .map(
      ([name, [covered, missed]]) =>
        `<method name="${name}" desc="()V"><counter type="LINE" missed="${missed}" covered="${covered}"/></method>`,
    )
    .join('');
  const [branchesCovered, branchesMissed] = spec.branches ?? [0, 0];
  return `<class name="${spec.name}" sourcefilename="${spec.file ?? `${spec.name.split('/').pop() ?? ''}.kt`}">${methods}
    <counter type="BRANCH" missed="${branchesMissed}" covered="${branchesCovered}"/>
    <counter type="LINE" missed="${spec.lines[1]}" covered="${spec.lines[0]}"/>
  </class>`;
}

function report(classes: ClassSpec[], lines: [number, number] = [10, 30]): string {
  return `<report name="r"><package name="p">${classes.map(classXml).join('')}</package>
    <counter type="BRANCH" missed="6" covered="2"/>
    <counter type="LINE" missed="${lines[1]}" covered="${lines[0]}"/>
  </report>`;
}

describe('priorityOf', () => {
  it('recognizes view models and use cases by the class name', () => {
    expect(priorityOf('com.example.LoginViewModel')).toBe('viewmodel');
    expect(priorityOf('com.example.GetUserUseCase')).toBe('usecase');
    expect(priorityOf('com.example.SyncInteractor')).toBe('usecase');
    expect(priorityOf('com.example.UserRepository')).toBe('other');
    expect(priorityOf('com.example.viewmodel.Helper')).toBe('other');
  });

  it('recognizes activities and fragments by the class name', () => {
    expect(priorityOf('com.example.MainActivity')).toBe('ui');
    expect(priorityOf('com.example.SettingsFragment')).toBe('ui');
    expect(priorityOf('com.example.TodoApplication')).toBe('ui');
  });

  it('recognizes a Kotlin file of composable functions by its source', () => {
    const composeSource = '@Composable\nfun HomeScreen() {}';

    expect(priorityOf('com.example.HomeScreenKt', composeSource)).toBe('ui');
    expect(priorityOf('com.example.HomeScreenKt', null)).toBe('other');
    expect(priorityOf('com.example.FormatKt', 'fun format(): String = ""')).toBe('other');
    expect(priorityOf('com.example.Home', composeSource)).toBe('other');
  });
});

describe('isGenerated', () => {
  it.each([
    'com.example.R',
    'com.example.BuildConfig',
    'com.example.Hilt_MainActivity',
    'com.example.DaggerAppComponent',
    'com.example.LoginViewModel_Factory',
    'com.example.MainActivity_MembersInjector',
    'com.example.AppDatabase_Impl',
    'com.example.LoginViewModel_HiltModules',
    'com.example.LoginViewModel_HiltModules_KeyModule_Provide_LazyMapKey',
    'com.example.LoginViewModel_Factory_Impl',
    'com.example.ComposableSingletons',
    'com.example.databinding.ActivityMainBinding',
  ])('treats %s as generated', (className) => {
    expect(isGenerated(className)).toBe(true);
  });

  it.each([
    'com.example.LoginViewModel',
    'com.example.Router',
    'com.example.RetryPolicy',
    'com.example.UserFactory',
    'com.example.FormatKt',
  ])('treats %s as written by hand', (className) => {
    expect(isGenerated(className)).toBe(false);
  });
});

describe('formatLineRanges', () => {
  it('joins consecutive lines into ranges', () => {
    expect(formatLineRanges([3, 4, 5, 9, 12, 13])).toBe('3-5, 9, 12-13');
    expect(formatLineRanges([7])).toBe('7');
    expect(formatLineRanges([])).toBe('');
  });

  it('sorts the lines first', () => {
    expect(formatLineRanges([9, 3, 4])).toBe('3-4, 9');
  });

  it('stops after twelve ranges', () => {
    const lines = Array.from({ length: 20 }, (_, index) => index * 2);

    expect(formatLineRanges(lines)).toBe('0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, …');
  });
});

describe('findUntested', () => {
  let projectDir: string;

  function context(runGradle: GradleRunner): KoverContext {
    return { projectDir, runGradle, modulesWithoutKover: new Set() };
  }

  function gradleWriting(xml: string): GradleRunner {
    return scriptedGradle({
      before: () => writeFiles(projectDir, { 'app/build/reports/kover/reportDebug.xml': xml }),
    }).runGradle;
  }

  beforeEach(async () => {
    projectDir = await createTempDir('untested-');
    await writeFiles(projectDir, {
      'settings.gradle.kts': 'include(":app")',
      'app/build.gradle.kts': 'plugins { id("com.android.application") }',
    });
  });

  afterEach(async () => {
    await removeTempDir(projectDir);
  });

  it('lists view models first, then use cases, then other classes, by missed lines', async () => {
    const xml = report([
      { name: 'p/BigRepository', lines: [0, 40] },
      { name: 'p/SmallViewModel', lines: [5, 2] },
      { name: 'p/LoadUseCase', lines: [1, 9] },
      { name: 'p/BigViewModel', lines: [0, 12] },
      { name: 'p/SaveUseCase', lines: [0, 3] },
      { name: 'p/Mapper', lines: [0, 1] },
    ]);

    const result = await findUntested(context(gradleWriting(xml)), { module: ':app' });

    expect(result.classes.map((entry) => [entry.className, entry.priority])).toEqual([
      ['p.BigViewModel', 'viewmodel'],
      ['p.SmallViewModel', 'viewmodel'],
      ['p.LoadUseCase', 'usecase'],
      ['p.SaveUseCase', 'usecase'],
      ['p.BigRepository', 'other'],
      ['p.Mapper', 'other'],
    ]);
  });

  it('returns the coverage of each class, its source file, and its untested methods', async () => {
    await writeFiles(projectDir, { 'app/src/main/kotlin/p/LoginViewModel.kt': '' });
    const xml = report(
      [
        {
          name: 'p/LoginViewModel',
          lines: [3, 9],
          branches: [1, 3],
          methods: {
            '<init>': [0, 1],
            submit: [0, 5],
            reset: [0, 3],
            validate: [3, 0],
            access$getState: [0, 1],
          },
        },
      ],
      [3, 9],
    );

    const result = await findUntested(context(gradleWriting(xml)), { module: ':app' });

    expect(result).toEqual({
      task: ':app:koverXmlReportDebug',
      status: 'ok',
      detail: "Measured with the project's own Kover plugin.",
      durationSeconds: 1,
      koverSource: 'project',
      coverage: {
        lines: { covered: 3, missed: 9, percent: 25 },
        branches: { covered: 2, missed: 6, percent: 25 },
      },
      totalClasses: 1,
      classesWithMissedLines: 1,
      classes: [
        {
          className: 'p.LoginViewModel',
          priority: 'viewmodel',
          sourceFile: 'app/src/main/kotlin/p/LoginViewModel.kt',
          testFile: null,
          lines: { covered: 3, missed: 9, percent: 25 },
          branches: { covered: 1, missed: 3, percent: 25 },
          untestedMethods: ['reset', 'submit'],
          missedLines: '',
        },
      ],
      buildErrors: [],
      outputTail: '',
    });
  });

  it('lists Compose files and activities last, however many lines they miss', async () => {
    await writeFiles(projectDir, {
      'app/src/main/kotlin/p/HomeScreen.kt': '@Composable\nfun HomeScreen() {}\n',
      'app/src/main/kotlin/p/Format.kt': 'fun format(): String = ""\n',
    });
    const xml = report([
      { name: 'p/HomeScreenKt', file: 'HomeScreen.kt', lines: [0, 90] },
      { name: 'p/MainActivity', lines: [0, 50] },
      { name: 'p/FormatKt', file: 'Format.kt', lines: [0, 2] },
      { name: 'p/Mapper', lines: [0, 1] },
    ]);

    const result = await findUntested(context(gradleWriting(xml)), { module: ':app' });

    expect(result.classes.map((entry) => [entry.className, entry.priority])).toEqual([
      ['p.FormatKt', 'other'],
      ['p.Mapper', 'other'],
      ['p.HomeScreenKt', 'ui'],
      ['p.MainActivity', 'ui'],
    ]);
  });

  it('names the existing test file of a class, and of a Kotlin file class', async () => {
    await writeFiles(projectDir, {
      'app/src/test/kotlin/p/LoginViewModelTest.kt': '',
      'app/src/testDebug/java/p/FormatTest.java': '',
      'app/src/androidTest/kotlin/p/MapperTest.kt': '',
    });
    const xml = report([
      { name: 'p/LoginViewModel', lines: [1, 5] },
      { name: 'p/FormatKt', file: 'Format.kt', lines: [1, 4] },
      { name: 'p/Mapper', lines: [1, 3] },
    ]);

    const result = await findUntested(context(gradleWriting(xml)), { module: ':app' });

    expect(result.classes.map((entry) => [entry.className, entry.testFile])).toEqual([
      ['p.LoginViewModel', 'app/src/test/kotlin/p/LoginViewModelTest.kt'],
      ['p.FormatKt', 'app/src/testDebug/java/p/FormatTest.java'],
      ['p.Mapper', null],
    ]);
  });

  it('does not call a method untested when another method of the same name is covered', async () => {
    const xml = `<report name="r"><package name="p">
      <class name="p/LoadUseCase" sourcefilename="LoadUseCase.kt">
        <method name="invoke" desc="()V"><counter type="LINE" missed="0" covered="4"/></method>
        <method name="invoke" desc="(Lp/LoadUseCase;)V"><counter type="LINE" missed="1" covered="0"/></method>
        <method name="reset" desc="()V"><counter type="LINE" missed="2" covered="0"/></method>
        <counter type="LINE" missed="3" covered="4"/>
      </class>
      <sourcefile name="LoadUseCase.kt">
        <line nr="10" mi="0" ci="3" mb="0" cb="0"/>
        <line nr="20" mi="2" ci="0" mb="0" cb="0"/>
        <line nr="21" mi="1" ci="0" mb="0" cb="0"/>
        <line nr="30" mi="4" ci="0" mb="0" cb="0"/>
      </sourcefile>
    </package><counter type="LINE" missed="3" covered="4"/></report>`;

    const result = await findUntested(context(gradleWriting(xml)), { module: ':app' });

    expect(result.classes).toMatchObject([
      { className: 'p.LoadUseCase', untestedMethods: ['reset'], missedLines: '20-21, 30' },
    ]);
  });

  it('counts nested classes and lambdas in their top-level class', async () => {
    const xml = report([
      { name: 'p/Screen', lines: [2, 1] },
      { name: 'p/Screen$State', file: 'Screen.kt', lines: [0, 4] },
      { name: 'p/Screen$render$1', file: 'Screen.kt', lines: [1, 2], methods: { invoke: [0, 2] } },
    ]);

    const result = await findUntested(context(gradleWriting(xml)), { module: ':app' });

    expect(result.totalClasses).toBe(1);
    expect(result.classes).toMatchObject([
      {
        className: 'p.Screen',
        lines: { covered: 3, missed: 7, percent: 30 },
        untestedMethods: [],
      },
    ]);
  });

  it('leaves out fully covered classes and generated classes', async () => {
    const xml = report([
      { name: 'p/Covered', lines: [9, 0] },
      { name: 'p/Partly', lines: [1, 1] },
      { name: 'p/LoginViewModel_Factory', lines: [0, 8] },
      { name: 'p/BuildConfig', lines: [0, 2] },
    ]);

    const result = await findUntested(context(gradleWriting(xml)), { module: ':app' });

    expect(result.totalClasses).toBe(2);
    expect(result.classesWithMissedLines).toBe(1);
    expect(result.classes.map((entry) => entry.className)).toEqual(['p.Partly']);
  });

  it('returns at most `limit` classes and still counts all of them', async () => {
    const xml = report(
      Array.from({ length: 30 }, (_, index) => ({
        name: `p/Class${index}`,
        lines: [0, index + 1] as [number, number],
      })),
    );

    const byDefault = await findUntested(context(gradleWriting(xml)), { module: ':app' });
    const limited = await findUntested(context(gradleWriting(xml)), { module: ':app', limit: 3 });

    expect(byDefault.classes).toHaveLength(20);
    expect(limited.classes.map((entry) => entry.className)).toEqual([
      'p.Class29',
      'p.Class28',
      'p.Class27',
    ]);
    expect(limited.classesWithMissedLines).toBe(30);
  });

  it('finds a source file in a flavor source set and in a java directory', async () => {
    await writeFiles(projectDir, {
      'app/src/demo/java/p/DemoOnly.java': '',
      'app/src/test/kotlin/p/Mapper.kt': '',
    });
    const xml = report([
      { name: 'p/DemoOnly', file: 'DemoOnly.java', lines: [0, 2] },
      { name: 'p/Mapper', lines: [0, 1] },
    ]);

    const result = await findUntested(context(gradleWriting(xml)), { module: ':app' });

    expect(result.classes.map((entry) => [entry.className, entry.sourceFile])).toEqual([
      ['p.DemoOnly', 'app/src/demo/java/p/DemoOnly.java'],
      ['p.Mapper', null],
    ]);
  });

  it('returns no classes when coverage was not measured', async () => {
    const failing = scriptedGradle({
      exitCode: 1,
      output: '> There were failing tests.',
    }).runGradle;

    const result = await findUntested(context(failing), { module: ':app' });

    expect(result).toMatchObject({
      status: 'tests_failed',
      coverage: null,
      totalClasses: 0,
      classesWithMissedLines: 0,
      classes: [],
    });
  });
});
