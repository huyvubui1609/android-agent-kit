import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { KoverContext } from '../src/gradle/kover.js';
import type { GradleRunner } from '../src/gradle/runner.js';
import {
  classKindOf,
  DEFAULT_LIMIT,
  findUntested,
  formatLineRanges,
  isDiModule,
  isGenerated,
  selectLinesOfClass,
  unreachableReason,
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

type LineState = 'missed' | 'partly' | 'covered';

/** A `<sourcefile>` element with one `<line>` per entry. */
function sourceFileXml(name: string, lines: Record<number, LineState>): string {
  const lineXml = Object.entries(lines)
    .map(([number, state]) =>
      state === 'missed'
        ? `<line nr="${number}" mi="2" ci="0" mb="0" cb="0"/>`
        : `<line nr="${number}" mi="0" ci="2" mb="${state === 'partly' ? 1 : 0}" cb="1"/>`,
    )
    .join('');
  return `<sourcefile name="${name}">${lineXml}</sourcefile>`;
}

function report(
  classes: ClassSpec[],
  lines: [number, number] = [10, 30],
  sourceFiles = '',
): string {
  return `<report name="r"><package name="p">${classes.map(classXml).join('')}${sourceFiles}</package>
    <counter type="BRANCH" missed="6" covered="2"/>
    <counter type="LINE" missed="${lines[1]}" covered="${lines[0]}"/>
  </report>`;
}

/** Creates empty source files for the given package-qualified class names in `app/src/main/kotlin`. */
async function writeSources(projectDir: string, specs: readonly ClassSpec[]): Promise<void> {
  const files: Record<string, string> = {};
  for (const spec of specs) {
    const parts = spec.name.split('/');
    const simple = parts.pop() ?? '';
    const file = spec.file ?? `${simple}.kt`;
    files[`app/src/main/kotlin/${parts.join('/')}/${file}`] = '';
  }
  await writeFiles(projectDir, files);
}

describe('classKindOf', () => {
  it('recognizes view models and use cases by the class name', () => {
    expect(classKindOf('com.example.LoginViewModel')).toBe('viewmodel');
    expect(classKindOf('com.example.GetUserUseCase')).toBe('usecase');
    expect(classKindOf('com.example.SyncInteractor')).toBe('usecase');
    expect(classKindOf('com.example.UserRepository')).toBe('other');
    expect(classKindOf('com.example.viewmodel.Helper')).toBe('other');
  });

  it('recognizes activities, fragments, and application classes by the class name', () => {
    expect(classKindOf('com.example.MainActivity')).toBe('ui');
    expect(classKindOf('com.example.SettingsFragment')).toBe('ui');
    expect(classKindOf('com.example.TodoApplication')).toBe('ui');
  });

  it('recognizes a Kotlin file of composable functions by its source', () => {
    const composeSource = '@Composable\nfun HomeScreen() {}';

    expect(classKindOf('com.example.HomeScreenKt', composeSource)).toBe('ui');
    expect(classKindOf('com.example.HomeScreenKt', null)).toBe('other');
    expect(classKindOf('com.example.FormatKt', 'fun format(): String = ""')).toBe('other');
    expect(classKindOf('com.example.Home', composeSource)).toBe('other');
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
    'hilt_aggregated_deps._com_example_di_DataModule',
    'dagger.hilt.internal.aggregatedroot.codegen._com_example_App',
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

describe('isDiModule', () => {
  it('recognizes Dagger/Hilt @Module classes without flagging unrelated classes in the same file', () => {
    const source = [
      'package p',
      'import dagger.Module',
      'import dagger.hilt.InstallIn',
      '',
      '@Module',
      '@InstallIn(SingletonComponent::class)',
      'abstract class RepoModule {}',
      '',
      'class Helper { fun x() = 1 }',
    ].join('\n');

    expect(isDiModule('p.RepoModule', 'DataModules.kt', source)).toBe(true);
    expect(isDiModule('p.Helper', 'DataModules.kt', source)).toBe(false);
  });

  it('recognizes fully qualified @dagger.Module without an import', () => {
    const source = '@dagger.Module\nobject AppModule {}';

    expect(isDiModule('p.AppModule', 'AppModule.kt', source)).toBe(true);
  });

  it('ignores an unrelated @Module annotation when dagger.Module is not imported', () => {
    const source = 'import other.Module\n@Module\nclass NotDagger {}';

    expect(isDiModule('p.NotDagger', 'NotDagger.kt', source)).toBe(false);
  });
});

describe('unreachableReason', () => {
  it('marks a NavHostController constructor when the module has no runtime mocking support', () => {
    const source = 'class TodoNavigationActions(private val navController: NavHostController)';
    expect(unreachableReason(source, 'TodoNavigation.kt', false)).toContain('NavHostController');
  });

  it('does not mark SavedStateHandle or a dependency behind a fakeable interface', () => {
    expect(
      unreachableReason(
        'class TodoViewModel(private val savedState: SavedStateHandle)',
        'TodoViewModel.kt',
        false,
      ),
    ).toBeNull();
    expect(
      unreachableReason('class Repository(private val api: Api)', 'Repository.kt', false),
    ).toBeNull();
  });

  it('does not mark on missing support when Robolectric or a mocking library is present', () => {
    const source = 'class TodoNavigationActions(private val navController: NavHostController)';
    expect(unreachableReason(source, 'TodoNavigation.kt', true)).toBeNull();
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

  it('stops after the given number of ranges', () => {
    expect(formatLineRanges([1, 3, 5, 7], 2)).toBe('1, 3, …');
    expect(formatLineRanges([1, 3, 5, 7], Number.POSITIVE_INFINITY)).toBe('1, 3, 5, 7');
  });

  it('stops after six ranges by default', () => {
    const lines = Array.from({ length: 10 }, (_, index) => index * 2);

    expect(formatLineRanges(lines)).toBe('0, 2, 4, 6, 8, 10, …');
  });
});

describe('selectLinesOfClass', () => {
  const SOURCE = [
    'package p', // 1
    'class First {', // 2
    '    fun a() = 1', // 3
    '}', // 4
    'fun topLevel() = 2', // 5
    'class Second {', // 6
    '    fun b() = 3', // 7
    '}', // 8
  ].join('\n');
  const LINES = [2, 3, 5, 6, 7];

  it('gives every line of the file to the only class in it', () => {
    expect(selectLinesOfClass(LINES, 'p.First', 1, null, null)).toEqual(LINES);
  });

  it('gives a class the lines of its own declaration', () => {
    expect(selectLinesOfClass(LINES, 'p.First', 3, 'First.kt', SOURCE)).toEqual([2, 3]);
    expect(selectLinesOfClass(LINES, 'p.Second', 3, 'First.kt', SOURCE)).toEqual([6, 7]);
  });

  it('gives a Kotlin file class the lines outside every declaration', () => {
    expect(selectLinesOfClass(LINES, 'p.FirstKt', 3, 'First.kt', SOURCE)).toEqual([5]);
  });

  it('returns null when the class cannot be found in a shared file', () => {
    expect(selectLinesOfClass(LINES, 'p.Third', 3, 'First.kt', SOURCE)).toBeNull();
    expect(selectLinesOfClass(LINES, 'p.First', 3, null, null)).toBeNull();
    expect(selectLinesOfClass(LINES, 'p.UtilKt', 2, 'Util.kt', 'fun a() = 1')).toBeNull();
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

  it('ranks a NavHostController class after normal and UI candidates with an action reason', async () => {
    await writeFiles(projectDir, {
      'app/src/main/kotlin/p/TodoNavigation.kt':
        'class TodoNavigationActions(private val navController: NavHostController)',
      'app/src/main/kotlin/p/Mapper.kt': 'class Mapper',
      'app/src/main/kotlin/p/MainActivity.kt': 'class MainActivity',
      'app/build.gradle.kts':
        'plugins { id("com.android.application") }\ndependencies { testImplementation("junit:junit:4.13.2") }',
    });
    const xml = report([
      { name: 'p/TodoNavigationActions', file: 'TodoNavigation.kt', lines: [0, 20] },
      { name: 'p/Mapper', lines: [0, 10] },
      { name: 'p/MainActivity', lines: [0, 5] },
    ]);

    const result = await findUntested(context(gradleWriting(xml)), {
      module: ':app',
      limit: 10,
    });

    expect(result.status).toBe('ok');
    expect(result.classes.map((entry) => entry.className)).toEqual([
      'p.Mapper',
      'p.MainActivity',
      'p.TodoNavigationActions',
    ]);
    expect(result.classes[2]?.unreachableReason).toContain('NavHostController');
  });

  it('orders non-UI classes by missed lines descending, then lowest coverage percent, then name', async () => {
    const specs: ClassSpec[] = [
      { name: 'p/BigRepository', lines: [0, 40] },
      { name: 'p/SmallViewModel', lines: [30, 5] }, // 85.7%
      { name: 'p/LoadUseCase', lines: [1, 9] },
      { name: 'p/BigViewModel', lines: [0, 12] },
      { name: 'p/PartlyCovered', lines: [5, 5] }, // 50%
      { name: 'p/ZeroCovered', lines: [0, 5] }, // 0%
      { name: 'p/MainActivity', lines: [0, 90] },
    ];
    await writeSources(projectDir, specs);
    const xml = report(specs);

    const result = await findUntested(context(gradleWriting(xml)), { module: ':app' });

    expect(result.classes.map((entry) => [entry.className, entry.kind])).toEqual([
      ['p.BigRepository', undefined],
      ['p.BigViewModel', 'viewmodel'],
      ['p.LoadUseCase', 'usecase'],
      ['p.ZeroCovered', undefined],
      ['p.PartlyCovered', undefined],
    ]);
  });

  it('returns compact class details, omits empty fields, and seeds the baseline file once', async () => {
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
      durationSeconds: 1,
      koverSource: 'project',
      coverage: {
        lines: { covered: 3, missed: 9, percent: 25 },
        branches: { covered: 2, missed: 6, percent: 25 },
      },
      totalClasses: 1,
      classesWithMissedLines: 1,
      offset: 0,
      classes: [
        {
          className: 'p.LoginViewModel',
          kind: 'viewmodel',
          sourceFile: 'app/src/main/kotlin/p/LoginViewModel.kt',
          lines: { covered: 3, missed: 9 },
          branches: { covered: 1, missed: 3 },
          missedLinesNote: 'Source file has no line entries in the Kover report.',
        },
      ],
    });

    const baselineFile = path.join(
      projectDir,
      'app/build/android-test-mcp/coverage-koverXmlReportDebug.json',
    );
    const firstBaseline = JSON.parse(await readFile(baselineFile, 'utf8')) as {
      lines: { covered: number; missed: number };
    };
    expect(firstBaseline.lines).toEqual({ covered: 3, missed: 9 });

    // A second find_untested call must not overwrite the existing baseline.
    const laterXml = report([{ name: 'p/LoginViewModel', lines: [9, 3] }], [9, 3]);
    await findUntested(context(gradleWriting(laterXml)), { module: ':app' });
    const afterBaseline = JSON.parse(await readFile(baselineFile, 'utf8')) as {
      lines: { covered: number; missed: number };
    };
    expect(afterBaseline.lines).toEqual({ covered: 3, missed: 9 });
  });

  it('lists Compose files and activities last and keeps missedLines when ComposableSingletons shares the file', async () => {
    await writeFiles(projectDir, {
      'app/src/main/kotlin/p/HomeScreen.kt': '@Composable\nfun HomeScreen() {}\n',
      'app/src/main/kotlin/p/Format.kt': 'fun format(): String = ""\n',
      'app/src/main/kotlin/p/MainActivity.kt': '',
      'app/src/main/kotlin/p/Mapper.kt': '',
    });
    const xml = report(
      [
        { name: 'p/HomeScreenKt', file: 'HomeScreen.kt', lines: [0, 90] },
        { name: 'p/ComposableSingletons$HomeScreenKt', file: 'HomeScreen.kt', lines: [0, 4] },
        { name: 'p/MainActivity', lines: [0, 50] },
        { name: 'p/FormatKt', file: 'Format.kt', lines: [0, 2] },
        { name: 'p/Mapper', lines: [0, 1] },
      ],
      [0, 147],
      sourceFileXml('HomeScreen.kt', { 2: 'missed', 3: 'missed' }),
    );

    const result = await findUntested(context(gradleWriting(xml)), { module: ':app' });

    expect(result.omittedGenerated).toBe(1);
    expect(result.classes.map((entry) => [entry.className, entry.kind, entry.missedLines])).toEqual(
      [
        ['p.FormatKt', undefined, undefined],
        ['p.Mapper', undefined, undefined],
        ['p.HomeScreenKt', 'ui', '2-3'],
        ['p.MainActivity', 'ui', undefined],
      ],
    );
  });

  it('filters generated classes, classes with no source file, and @Module DI classes with counts', async () => {
    await writeFiles(projectDir, {
      'app/src/main/kotlin/p/Real.kt': 'class Real {}',
      'app/src/main/kotlin/p/DataModules.kt': [
        'package p',
        'import dagger.Module',
        '@Module',
        'abstract class RepoModule {}',
      ].join('\n'),
    });
    const xml = report([
      { name: 'p/Real', lines: [0, 10] },
      { name: 'p/RepoModule', file: 'DataModules.kt', lines: [0, 2] },
      { name: 'p/LoginViewModel_Factory', lines: [0, 8] },
      { name: 'p/CoroutinesModule_ProvidesDispatcherFactory', lines: [0, 5] },
      { name: 'hilt_aggregated_deps/_p_RepoModule', lines: [0, 1] },
      { name: 'p/BuildConfig', lines: [0, 2] },
    ]);

    const result = await findUntested(context(gradleWriting(xml)), { module: ':app' });

    expect(result.totalClasses).toBe(1);
    expect(result.classesWithMissedLines).toBe(1);
    expect(result.omittedGenerated).toBe(4);
    expect(result.omittedDiModules).toBe(1);
    expect(result.classes.map((entry) => entry.className)).toEqual(['p.Real']);
  });

  it('names the existing test file of a class, and of a Kotlin file class', async () => {
    const specs: ClassSpec[] = [
      { name: 'p/LoginViewModel', lines: [1, 5] },
      { name: 'p/FormatKt', file: 'Format.kt', lines: [1, 4] },
      { name: 'p/Mapper', lines: [1, 3] },
    ];
    await writeSources(projectDir, specs);
    await writeFiles(projectDir, {
      'app/src/test/kotlin/p/LoginViewModelTest.kt': '',
      'app/src/testDebug/java/p/FormatTest.java': '',
      'app/src/androidTest/kotlin/p/MapperTest.kt': '',
    });

    const result = await findUntested(context(gradleWriting(report(specs))), { module: ':app' });

    expect(result.classes.map((entry) => [entry.className, entry.testFile])).toEqual([
      ['p.LoginViewModel', 'app/src/test/kotlin/p/LoginViewModelTest.kt'],
      ['p.FormatKt', 'app/src/testDebug/java/p/FormatTest.java'],
      ['p.Mapper', undefined],
    ]);
  });

  it('lists other test files that mention a class by name', async () => {
    const specs: ClassSpec[] = [
      { name: 'p/LoginViewModel', lines: [1, 5] },
      { name: 'p/Mapper', lines: [1, 3] },
      { name: 'p/Unmentioned', lines: [1, 2] },
    ];
    await writeSources(projectDir, specs);
    await writeFiles(projectDir, {
      'app/src/test/kotlin/p/LoginViewModelTest.kt': 'class LoginViewModelTest',
      'app/src/test/kotlin/p/SessionFlowTest.kt': 'val vm = LoginViewModel(Mapper())',
      'app/src/test/kotlin/p/MapperKtTest.kt': 'val other = OtherMapper(); val x = MapperX()',
      'app/src/test/resources/Mapper.json': 'Mapper',
      'app/src/androidTest/kotlin/p/DeviceTest.kt': 'Mapper()',
    });

    const result = await findUntested(context(gradleWriting(report(specs))), { module: ':app' });

    expect(
      result.classes.map((entry) => [entry.className, entry.testFile, entry.otherTestFiles]),
    ).toEqual([
      [
        'p.LoginViewModel',
        'app/src/test/kotlin/p/LoginViewModelTest.kt',
        ['app/src/test/kotlin/p/SessionFlowTest.kt'],
      ],
      ['p.Mapper', undefined, ['app/src/test/kotlin/p/SessionFlowTest.kt']],
      ['p.Unmentioned', undefined, undefined],
    ]);
  });

  it('reports the lines of each class when classes share a source file', async () => {
    await writeFiles(projectDir, {
      'app/src/main/kotlin/p/Vault.kt': [
        'package p', // 1
        'class KeyStoreBackend {', // 2
        '    fun load() = 1', // 3
        '    fun store() = 2', // 4
        '}', // 5
        'class Vault(private val backend: KeyStoreBackend) {', // 6
        '    fun open(ok: Boolean) = if (ok) 1 else 2', // 7
        '    fun close() = 3', // 8
        '}', // 9
      ].join('\n'),
    });
    const xml = report(
      [
        { name: 'p/KeyStoreBackend', file: 'Vault.kt', lines: [1, 2] },
        { name: 'p/Vault', file: 'Vault.kt', lines: [2, 1] },
        { name: 'p/Vault$Companion', file: 'Vault.kt', lines: [1, 0] },
      ],
      [3, 3],
      sourceFileXml('Vault.kt', {
        2: 'covered',
        3: 'missed',
        4: 'missed',
        6: 'covered',
        7: 'partly',
        8: 'missed',
      }),
    );

    const result = await findUntested(context(gradleWriting(xml)), { module: ':app' });

    expect(
      result.classes.map((entry) => [entry.className, entry.missedLines, entry.partlyCoveredLines]),
    ).toEqual([
      ['p.KeyStoreBackend', '3-4', undefined],
      ['p.Vault', '8', '7'],
    ]);
  });

  it('adds missedLinesNote when a class cannot be isolated inside a shared source file', async () => {
    const specs: ClassSpec[] = [
      { name: 'p/First', file: 'Shared.kt', lines: [0, 2] },
      { name: 'p/Second', file: 'Shared.kt', lines: [0, 1] },
    ];
    await writeSources(projectDir, specs);
    const xml = report(
      specs,
      [0, 3],
      sourceFileXml('Shared.kt', { 2: 'missed', 3: 'missed', 6: 'missed' }),
    );

    const result = await findUntested(context(gradleWriting(xml)), { module: ':app' });

    expect(result.classes.map((entry) => entry.missedLines)).toEqual([undefined, undefined]);
    expect(result.classes[0]?.missedLinesNote).toContain('Could not isolate this class');
  });

  it('returns one class with all its lines when className is given', async () => {
    const lines: Record<number, LineState> = {};
    for (let line = 1; line <= 40; line += 2) {
      lines[line] = 'missed';
    }
    const specs: ClassSpec[] = [
      { name: 'p/LoginViewModel', lines: [0, 20] },
      { name: 'p/Mapper', lines: [4, 0] },
      { name: 'p/Other', lines: [0, 9] },
    ];
    await writeSources(projectDir, specs);
    const xml = report(specs, [4, 29], sourceFileXml('LoginViewModel.kt', lines));

    const listed = await findUntested(context(gradleWriting(xml)), { module: ':app' });
    const bySimpleName = await findUntested(context(gradleWriting(xml)), {
      module: ':app',
      className: 'LoginViewModel',
    });
    const byFullName = await findUntested(context(gradleWriting(xml)), {
      module: ':app',
      className: 'p.Mapper',
    });

    expect(listed.classes[0]?.missedLines).toBe('1, 3, 5, 7, 9, 11, …');
    expect(bySimpleName.classes.map((entry) => entry.className)).toEqual(['p.LoginViewModel']);
    expect(bySimpleName.classes[0]?.missedLines).toBe(
      Array.from({ length: 20 }, (_, index) => index * 2 + 1).join(', '),
    );
    expect(bySimpleName).toMatchObject({ totalClasses: 3, classesWithMissedLines: 2 });
    expect(byFullName.classes).toMatchObject([
      { className: 'p.Mapper', lines: { covered: 4, missed: 0 } },
    ]);
    expect(byFullName.classes[0]?.missedLines).toBeUndefined();
  });

  it('rejects a className that is not in the report', async () => {
    const xml = report([{ name: 'p/Mapper', lines: [1, 3] }]);

    await expect(
      findUntested(context(gradleWriting(xml)), { module: ':app', className: 'p.Missing' }),
    ).rejects.toThrow('The coverage report of :app has no class named "p.Missing".');
  });

  it('does not call a method untested when another method of the same name is covered', async () => {
    await writeSources(projectDir, [{ name: 'p/LoadUseCase', lines: [4, 3] }]);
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
      { className: 'p.LoadUseCase', missedLines: '20-21, 30' },
    ]);
  });

  it('counts nested classes and lambdas in their top-level class', async () => {
    await writeSources(projectDir, [{ name: 'p/Screen', lines: [2, 1] }]);
    const xml = report([
      { name: 'p/Screen', lines: [2, 1] },
      { name: 'p/Screen$State', file: 'Screen.kt', lines: [0, 4] },
      { name: 'p/Screen$render$1', file: 'Screen.kt', lines: [1, 2], methods: { invoke: [0, 2] } },
    ]);

    const result = await findUntested(context(gradleWriting(xml)), { module: ':app' });

    expect(result.totalClasses).toBe(1);
    expect(result.classes).toMatchObject([
      { className: 'p.Screen', lines: { covered: 3, missed: 7 } },
    ]);
    expect(result.classes[0]?.untestedMethods).toBeUndefined();
  });

  it('leaves out the copy of an interface that the compiler writes for Java callers', async () => {
    const specs: ClassSpec[] = [
      { name: 'p/Status', lines: [2, 0] },
      { name: 'p/Mapper', lines: [1, 1] },
    ];
    await writeSources(projectDir, specs);
    const xml = report([
      ...specs,
      { name: 'p/Status$DefaultImpls', file: 'Status.kt', lines: [0, 2] },
    ]);

    const result = await findUntested(context(gradleWriting(xml)), { module: ':app' });

    expect(result.classes.map((entry) => entry.className)).toEqual(['p.Mapper']);
    expect(result).toMatchObject({ totalClasses: 2, classesWithMissedLines: 1 });
  });

  it('returns at most DEFAULT_LIMIT (5) classes by default and still counts all of them', async () => {
    const specs: ClassSpec[] = Array.from({ length: 15 }, (_, index) => ({
      name: `p/Class${index}`,
      lines: [0, index + 1] as [number, number],
    }));
    await writeSources(projectDir, specs);
    const xml = report(specs);

    const byDefault = await findUntested(context(gradleWriting(xml)), { module: ':app' });
    const limited = await findUntested(context(gradleWriting(xml)), { module: ':app', limit: 3 });

    expect(DEFAULT_LIMIT).toBe(5);
    expect(byDefault.classes).toHaveLength(5);
    expect(limited.classes.map((entry) => entry.className)).toEqual([
      'p.Class14',
      'p.Class13',
      'p.Class12',
    ]);
    const secondPage = await findUntested(context(gradleWriting(xml)), {
      module: ':app',
      limit: 3,
      offset: 3,
    });
    expect(secondPage.offset).toBe(3);
    expect(secondPage.nextOffset).toBe(6);
    expect(secondPage.classes.map((entry) => entry.className)).toEqual([
      'p.Class11',
      'p.Class10',
      'p.Class9',
    ]);
    expect(limited.classesWithMissedLines).toBe(15);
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

    expect(result.omittedGenerated).toBe(1);
    expect(result.classes.map((entry) => [entry.className, entry.sourceFile])).toEqual([
      ['p.DemoOnly', 'app/src/demo/java/p/DemoOnly.java'],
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
      totalClasses: 0,
      classesWithMissedLines: 0,
      classes: [],
    });
    expect(result.coverage).toBeUndefined();
  });
});
