import { readFile } from 'node:fs/promises';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { UserError } from '../src/errors.js';
import type { GradleRunOptions, GradleRunResult, GradleRunner } from '../src/gradle/runner.js';
import { runTests, unitTestTaskName } from '../src/tools/run-tests.js';
import { scriptedGradle } from './helpers/fake-gradle.js';
import { createTempDir, removeTempDir, writeFiles } from './helpers/temp-project.js';

const PASSING_REPORT = await readFile(new URL('./data/passing-suite.xml', import.meta.url), 'utf8');
const FAILING_REPORT = await readFile(new URL('./data/failing-suite.xml', import.meta.url), 'utf8');
const JVM_COVERAGE = await readFile(new URL('./data/kover-jvm.xml', import.meta.url), 'utf8');
const ANDROID_COVERAGE = await readFile(
  new URL('./data/kover-android.xml', import.meta.url),
  'utf8',
);
/** The report of a second test class of the module, with one passing test. */
const CLAMP_REPORT = `<?xml version="1.0" encoding="UTF-8"?>
<testsuite name="fixture.calculator.CalculatorClampTest" tests="1" skipped="0" failures="0" errors="0">
  <testcase name="clamp keeps a value inside the range()" classname="fixture.calculator.CalculatorClampTest" time="0.01"/>
</testsuite>`;

interface Call {
  args: readonly string[];
  options: GradleRunOptions;
}

/** A Gradle stand-in that records its calls and returns a prepared result. */
function fakeGradle(
  result: Partial<GradleRunResult>,
  onRun?: () => Promise<void>,
): { runGradle: GradleRunner; calls: Call[] } {
  const calls: Call[] = [];
  const runGradle: GradleRunner = async (args, options) => {
    calls.push({ args, options });
    await onRun?.();
    return {
      exitCode: 0,
      timedOut: false,
      cancelled: false,
      output: '',
      durationMs: 1234,
      ...result,
    };
  };
  return { runGradle, calls };
}

describe('unitTestTaskName', () => {
  it('uses testDebugUnitTest for an Android module without a variant', () => {
    expect(unitTestTaskName('android', undefined)).toBe('testDebugUnitTest');
  });

  it('uses test for JVM and unknown modules without a variant', () => {
    expect(unitTestTaskName('jvm', undefined)).toBe('test');
    expect(unitTestTaskName('unknown', undefined)).toBe('test');
  });

  it('builds the task name from the variant, whatever the module kind', () => {
    expect(unitTestTaskName('android', 'release')).toBe('testReleaseUnitTest');
    expect(unitTestTaskName('unknown', 'demoDebug')).toBe('testDemoDebugUnitTest');
  });
});

describe('runTests', () => {
  let projectDir: string;

  beforeEach(async () => {
    projectDir = await createTempDir('run-tests-');
    await writeFiles(projectDir, {
      'settings.gradle.kts': 'include(":app", ":core:domain")',
      'app/build.gradle.kts': 'plugins { id("com.android.application") }',
      'core/domain/build.gradle.kts': 'plugins { kotlin("jvm") }',
    });
  });

  afterEach(async () => {
    await removeTempDir(projectDir);
  });

  it('runs the debug unit-test task of an Android module and reports passing tests', async () => {
    const { runGradle, calls } = fakeGradle({}, () =>
      writeFiles(projectDir, {
        'app/build/test-results/testDebugUnitTest/TEST-a.xml': PASSING_REPORT,
      }),
    );

    const result = await runTests({ projectDir, runGradle }, { module: ':app' });

    expect(calls).toEqual([
      {
        args: [':app:testDebugUnitTest', '--rerun-tasks', '--console=plain'],
        options: { timeoutMs: 600_000 },
      },
    ]);
    expect(result).toEqual({
      task: ':app:testDebugUnitTest',
      status: 'passed',
      detail: '3 of 3 tests passed, 0 skipped.',
      durationSeconds: 1.2,
      totals: { tests: 3, passed: 3, failed: 0, skipped: 0 },
    });
  });

  it('runs the test task of a nested JVM module and passes the filter as one argument', async () => {
    const { runGradle, calls } = fakeGradle({});

    await runTests(
      { projectDir, runGradle },
      { module: ':core:domain', tests: 'com.example.LoginTest.rejects an empty password' },
    );

    expect(calls[0]?.args).toEqual([
      ':core:domain:test',
      '--tests',
      'com.example.LoginTest.rejects an empty password',
      '--rerun-tasks',
      '--console=plain',
    ]);
  });

  it('uses the variant and the timeout that the caller gives', async () => {
    const { runGradle, calls } = fakeGradle({});

    await runTests(
      { projectDir, runGradle },
      { module: ':app', variant: 'demoDebug', timeoutSeconds: 30 },
    );

    expect(calls[0]).toMatchObject({
      args: [':app:testDemoDebugUnitTest', '--rerun-tasks', '--console=plain'],
      options: { timeoutMs: 30_000 },
    });
  });

  it('reports failing tests from the results that Gradle wrote', async () => {
    const { runGradle } = fakeGradle(
      { exitCode: 1, output: '> There were failing tests. See the report at: file:///x' },
      () =>
        writeFiles(projectDir, {
          'core/domain/build/test-results/test/TEST-a.xml': FAILING_REPORT,
        }),
    );

    const result = await runTests({ projectDir, runGradle }, { module: ':core:domain' });

    expect(result).toMatchObject({
      status: 'failed',
      detail: '1 of 3 tests failed.',
      totals: { tests: 3, passed: 1, failed: 1, skipped: 1 },
    });
    expect(result.buildErrors).toBeUndefined();
    expect(result.outputTail).toBeUndefined();
    expect(result.failures?.map((failure) => failure.testName)).toEqual(['greet shouts the name']);
    expect(result.skippedTests).toEqual([
      'fixture.greeter.GreeterTest.greet supports other languages',
    ]);
  });

  it('reports a build failure and ignores results left over from an earlier run', async () => {
    await writeFiles(projectDir, {
      'core/domain/build/test-results/test/TEST-old.xml': PASSING_REPORT,
    });
    const { runGradle } = fakeGradle({
      exitCode: 1,
      output:
        "e: Foo.kt:1:1 Unresolved reference 'x'.\n\n* What went wrong:\nCompilation error.\n\n* Try:\n",
    });

    const result = await runTests({ projectDir, runGradle }, { module: ':core:domain' });

    expect(result).toMatchObject({
      status: 'build_failed',
      buildErrors: ["e: Foo.kt:1:1 Unresolved reference 'x'.", 'Compilation error.'],
    });
    expect(result.totals).toBeUndefined();
    expect(result.failures).toBeUndefined();
    expect(result.outputTail).toContain('* What went wrong:');
  });

  it('explains that an ambiguous task needs the full variant and lists candidate variants', async () => {
    const { runGradle } = fakeGradle({
      exitCode: 1,
      output:
        "* What went wrong:\nTask 'testDebugUnitTest' is ambiguous in project ':core:domain'. Candidates are: 'testDemoDebugUnitTest', 'testProdDebugUnitTest'.\n\n* Try:\n",
    });

    const result = await runTests({ projectDir, runGradle }, { module: ':core:domain' });

    expect(result).toMatchObject({
      status: 'build_failed',
    });
    expect(result.detail).toContain('needs the full variant');
    expect(result.detail).toContain('Candidate variants: "demoDebug", "prodDebug"');
  });

  it('reports when a task does not exist without claiming it has product flavors', async () => {
    const { runGradle } = fakeGradle({
      exitCode: 1,
      output:
        "* What went wrong:\nTask 'testCustomUnitTest' not found in project ':app'.\n\n* Try:\n",
    });

    const result = await runTests({ projectDir, runGradle }, { module: ':app', variant: 'custom' });

    expect(result).toMatchObject({
      status: 'build_failed',
    });
    expect(result.detail).toContain('Gradle has no task :app:testCustomUnitTest');
    expect(result.detail).not.toContain('product flavors');
  });

  it('reports no_tests when the filter matches nothing', async () => {
    const { runGradle } = fakeGradle({
      exitCode: 1,
      output: '> No tests found for given includes: [com.nothing.*](--tests filter)',
    });

    const result = await runTests(
      { projectDir, runGradle },
      { module: ':app', tests: 'com.nothing.*' },
    );

    expect(result).toMatchObject({
      status: 'no_tests',
      detail: 'No test matched the filter "com.nothing.*". Check the package and class name.',
    });
    expect(result.totals).toBeUndefined();
  });

  it('reports no_tests when Gradle succeeds without test results', async () => {
    const { runGradle } = fakeGradle({ output: '> Task :app:testDebugUnitTest NO-SOURCE' });

    const result = await runTests({ projectDir, runGradle }, { module: ':app' });

    expect(result.status).toBe('no_tests');
    expect(result.outputTail).toBe('> Task :app:testDebugUnitTest NO-SOURCE');
  });

  it('reports a timeout', async () => {
    const { runGradle } = fakeGradle({ exitCode: null, timedOut: true });

    const result = await runTests(
      { projectDir, runGradle },
      { module: ':app', timeoutSeconds: 20 },
    );

    expect(result).toMatchObject({ status: 'timed_out' });
    expect(result.totals).toBeUndefined();
    expect(result.detail).toContain('within 20 seconds');
  });

  it('reports a cancelled run and forwards the abort signal to Gradle', async () => {
    const controller = new AbortController();
    const { runGradle, calls } = fakeGradle({ exitCode: null, cancelled: true });

    const result = await runTests(
      { projectDir, runGradle, signal: controller.signal },
      { module: ':app' },
    );

    expect(result.status).toBe('cancelled');
    expect(calls[0]?.options.signal).toBe(controller.signal);
  });

  it('reports static testFindings only when a tests filter is passed', async () => {
    await writeFiles(projectDir, {
      'app/src/test/kotlin/fixture/calculator/CalculatorTest.kt': [
        'package fixture.calculator',
        'import org.junit.jupiter.api.Test',
        'class CalculatorTest {',
        '    @Test',
        '    fun `no check`() {',
        '        val x = 1 + 1',
        '    }',
        '}',
      ].join('\n'),
    });
    const { runGradle } = fakeGradle({}, () =>
      writeFiles(projectDir, {
        'app/build/test-results/testDebugUnitTest/TEST-a.xml': PASSING_REPORT,
      }),
    );

    const unfiltered = await runTests({ projectDir, runGradle }, { module: ':app' });
    const filtered = await runTests(
      { projectDir, runGradle },
      { module: ':app', tests: 'fixture.calculator.CalculatorTest' },
    );

    expect(unfiltered.testFindings).toBeUndefined();
    expect(filtered.testFindings).toEqual([
      {
        kind: 'no_assertion',
        file: 'app/src/test/kotlin/fixture/calculator/CalculatorTest.kt',
        line: 5,
        testName: 'no check',
        message:
          'Test `no check` contains no assertion or failure call (including same-file helpers).',
      },
    ]);
  });

  describe('with coverage', () => {
    const CALCULATOR_TEST = 'fixture.calculator.CalculatorTest';
    const KOVER_BUILD = [':core:domain:koverXmlReport', '--console=plain'];
    const RESULTS = 'core/domain/build/test-results/test';
    const REPORT = 'core/domain/build/reports/kover/report.xml';
    const FAILING_TESTS = '> There were failing tests. See the report at: file:///x';

    it('runs one Gradle build for classUnderTest and narrows the results to the filter', async () => {
      await writeFiles(projectDir, {
        'core/domain/src/main/kotlin/fixture/calculator/Calculator.kt': 'class Calculator',
      });
      const { runGradle, calls } = scriptedGradle({
        before: () =>
          writeFiles(projectDir, {
            [`${RESULTS}/TEST-a.xml`]: PASSING_REPORT,
            [`${RESULTS}/TEST-b.xml`]: CLAMP_REPORT,
            [REPORT]: JVM_COVERAGE,
          }),
      });

      const result = await runTests(
        { projectDir, runGradle, modulesWithoutKover: new Set() },
        {
          module: ':core:domain',
          tests: CALCULATOR_TEST,
          classUnderTest: 'fixture.calculator.Calculator',
        },
      );

      // The filter is not passed to Gradle, so the report covers every test of the module.
      expect(calls.map((call) => call.args)).toEqual([KOVER_BUILD]);
      expect(result).toMatchObject({
        task: ':core:domain:test',
        status: 'passed',
        detail: '3 of 3 tests passed, 0 skipped.',
        durationSeconds: 1,
        totals: { tests: 3, passed: 3, failed: 0, skipped: 0 },
        classCoverage: {
          className: 'fixture.calculator.Calculator',
          sourceFile: 'core/domain/src/main/kotlin/fixture/calculator/Calculator.kt',
          lines: { covered: 4, missed: 4 },
          untestedMethods: ['clamp'],
        },
      });
      expect(result.coverage).toBeUndefined();
      expect(result.coverageNote).toBeUndefined();
    });

    it('removes earlier results before the build, so that only tests of this build count', async () => {
      await writeFiles(projectDir, { [`${RESULTS}/TEST-old.xml`]: PASSING_REPORT });
      const { runGradle } = scriptedGradle({
        before: () =>
          writeFiles(projectDir, {
            [`${RESULTS}/TEST-b.xml`]: CLAMP_REPORT,
            [REPORT]: JVM_COVERAGE,
          }),
      });

      const result = await runTests(
        { projectDir, runGradle, modulesWithoutKover: new Set() },
        { module: ':core:domain' },
      );

      expect(result.totals).toEqual({ tests: 1, passed: 1, failed: 0, skipped: 0 });
    });

    it('applies Kover with the init script in the same single build for a module without Kover', async () => {
      const { runGradle, calls } = scriptedGradle({
        before: () =>
          writeFiles(projectDir, {
            'app/build/test-results/testDebugUnitTest/TEST-a.xml': PASSING_REPORT,
            'app/build/reports/kover/reportDebug.xml': ANDROID_COVERAGE,
          }),
      });

      const result = await runTests(
        { projectDir, runGradle, modulesWithoutKover: new Set([':app']) },
        { module: ':app', tests: CALCULATOR_TEST, classUnderTest: 'fixture.counter.Counter' },
      );

      expect(calls).toHaveLength(1);
      expect(calls[0]?.args).toEqual([
        ':app:koverXmlReportDebug',
        '--init-script',
        expect.stringMatching(/kover\.init\.gradle$/),
        '-PandroidTestMcp.koverModule=:app',
        '--console=plain',
      ]);
      expect(result).toMatchObject({
        task: ':app:testDebugUnitTest',
        status: 'passed',
        classCoverage: { className: 'fixture.counter.Counter' },
      });
    });

    it('reports the filtered class as passed, without coverage, when a test outside the filter fails', async () => {
      const { runGradle, calls } = scriptedGradle({
        exitCode: 1,
        output: FAILING_TESTS,
        before: () =>
          writeFiles(projectDir, {
            [`${RESULTS}/TEST-a.xml`]: PASSING_REPORT,
            [`${RESULTS}/TEST-b.xml`]: FAILING_REPORT,
          }),
      });

      const result = await runTests(
        { projectDir, runGradle, modulesWithoutKover: new Set() },
        {
          module: ':core:domain',
          tests: CALCULATOR_TEST,
          classUnderTest: 'fixture.calculator.Calculator',
        },
      );

      expect(calls).toHaveLength(1);
      expect(result).toMatchObject({
        status: 'passed',
        totals: { tests: 3, passed: 3, failed: 0, skipped: 0 },
        coverageNote:
          'Coverage is measured only when every test of the module passes, and 1 test outside the filter failed. Run the module without tests to see the failures.',
      });
      expect(result.failures).toBeUndefined();
      expect(result.skippedTests).toBeUndefined();
      expect(result.classCoverage).toBeUndefined();
    });

    it('reports the failures of the filtered class and measures no coverage', async () => {
      const { runGradle, calls } = scriptedGradle({
        exitCode: 1,
        output: FAILING_TESTS,
        before: () =>
          writeFiles(projectDir, {
            [`${RESULTS}/TEST-a.xml`]: PASSING_REPORT,
            [`${RESULTS}/TEST-b.xml`]: FAILING_REPORT,
          }),
      });

      const result = await runTests(
        { projectDir, runGradle, modulesWithoutKover: new Set() },
        {
          module: ':core:domain',
          tests: 'fixture.greeter.GreeterTest',
          classUnderTest: 'fixture.greeter.Greeter',
        },
      );

      expect(calls).toHaveLength(1);
      expect(result).toMatchObject({
        status: 'failed',
        detail: '1 of 3 tests failed.',
        totals: { tests: 3, passed: 1, failed: 1, skipped: 1 },
      });
      expect(result.failures?.map((failure) => failure.testName)).toEqual([
        'greet shouts the name',
      ]);
      expect(result.classCoverage).toBeUndefined();
      expect(result.coverage).toBeUndefined();
      expect(result.coverageNote).toBeUndefined();
    });

    it('lets Gradle apply a filter that may select single test methods, and keeps the coverage', async () => {
      const filter = `${CALCULATOR_TEST}.add returns the sum`;
      const { runGradle, calls } = scriptedGradle(
        {
          before: () =>
            writeFiles(projectDir, {
              [`${RESULTS}/TEST-a.xml`]: PASSING_REPORT,
              [REPORT]: JVM_COVERAGE,
            }),
        },
        { before: () => writeFiles(projectDir, { [`${RESULTS}/TEST-a.xml`]: CLAMP_REPORT }) },
      );

      const result = await runTests(
        { projectDir, runGradle, modulesWithoutKover: new Set() },
        { module: ':core:domain', tests: filter, classUnderTest: 'fixture.calculator.Calculator' },
      );

      expect(calls.map((call) => call.args)).toEqual([
        KOVER_BUILD,
        [':core:domain:test', '--tests', filter, '--rerun-tasks', '--console=plain'],
      ]);
      expect(result).toMatchObject({
        status: 'passed',
        durationSeconds: 2,
        totals: { tests: 1, passed: 1, failed: 0, skipped: 0 },
        classCoverage: { className: 'fixture.calculator.Calculator' },
      });
    });

    it('lets Gradle decide when no class in the results matches the filter', async () => {
      const { runGradle, calls } = scriptedGradle(
        {
          before: () =>
            writeFiles(projectDir, {
              [`${RESULTS}/TEST-a.xml`]: PASSING_REPORT,
              [REPORT]: JVM_COVERAGE,
            }),
        },
        {
          exitCode: 1,
          output: '> No tests found for given includes: [com.nothing.*](--tests filter)',
        },
      );

      const result = await runTests(
        { projectDir, runGradle, modulesWithoutKover: new Set() },
        { module: ':core:domain', tests: 'com.nothing.*', classUnderTest: 'Calculator' },
      );

      expect(calls.map((call) => call.args)).toEqual([
        KOVER_BUILD,
        [':core:domain:test', '--tests', 'com.nothing.*', '--rerun-tasks', '--console=plain'],
      ]);
      expect(result).toMatchObject({
        status: 'no_tests',
        detail: 'No test matched the filter "com.nothing.*". Check the package and class name.',
      });
      expect(result.totals).toBeUndefined();
      expect(result.classCoverage).toBeUndefined();
    });

    it('reports compiler errors from the one build, without a second build', async () => {
      const { runGradle, calls } = scriptedGradle({
        exitCode: 1,
        output:
          "e: core/domain/src/test/kotlin/FooTest.kt:8:9 Unresolved reference 'x'.\n\n* What went wrong:\nCompilation error.\n\n* Try:\n",
      });

      const result = await runTests(
        { projectDir, runGradle, modulesWithoutKover: new Set() },
        { module: ':core:domain', tests: 'FooTest', classUnderTest: 'Foo' },
      );

      expect(calls).toHaveLength(1);
      expect(result).toMatchObject({
        task: ':core:domain:test',
        status: 'build_failed',
        detail:
          'Gradle failed before the tests finished. Fix the problems in buildErrors and run again.',
      });
      expect(result.buildErrors?.[0]).toMatch(/^e: .*FooTest\.kt:8:9 Unresolved reference 'x'\.$/);
      expect(result.outputTail).toContain('* What went wrong:');
      expect(result.totals).toBeUndefined();
    });

    it('runs the test task on its own when the Kover build fails for another reason', async () => {
      const { runGradle, calls } = scriptedGradle(
        {
          exitCode: 1,
          output: '* What went wrong:\nCould not resolve kover-gradle-plugin.\n\n* Try:\n',
          durationMs: 500,
        },
        {
          durationMs: 700,
          before: () => writeFiles(projectDir, { [`${RESULTS}/TEST-a.xml`]: PASSING_REPORT }),
        },
      );

      const result = await runTests(
        { projectDir, runGradle, modulesWithoutKover: new Set() },
        {
          module: ':core:domain',
          tests: CALCULATOR_TEST,
          classUnderTest: 'fixture.calculator.Calculator',
        },
      );

      expect(calls.map((call) => call.args)).toEqual([
        KOVER_BUILD,
        [':core:domain:test', '--tests', CALCULATOR_TEST, '--rerun-tasks', '--console=plain'],
      ]);
      expect(result).toMatchObject({
        status: 'passed',
        durationSeconds: 1.2,
        totals: { tests: 3, passed: 3, failed: 0, skipped: 0 },
        coverageNote:
          'Gradle failed before the coverage report was written. Fix the problems in buildErrors and run again.',
      });
      expect(result.classCoverage).toBeUndefined();
    });

    it('returns module coverage and delta from the one build of a whole-module run', async () => {
      await writeFiles(projectDir, {
        'core/domain/build/android-test-mcp/coverage-koverXmlReport.json': JSON.stringify({
          measuredAt: '2026-01-01T00:00:00.000Z',
          lines: { covered: 2, missed: 6 },
          branches: { covered: 1, missed: 5 },
        }),
      });
      const { runGradle, calls } = scriptedGradle({
        before: () =>
          writeFiles(projectDir, {
            [`${RESULTS}/TEST-a.xml`]: PASSING_REPORT,
            [`${RESULTS}/TEST-b.xml`]: CLAMP_REPORT,
            [REPORT]: JVM_COVERAGE,
          }),
      });

      const result = await runTests(
        { projectDir, runGradle, modulesWithoutKover: new Set() },
        { module: ':core:domain' },
      );

      expect(calls.map((call) => call.args)).toEqual([KOVER_BUILD]);
      expect(result.status).toBe('passed');
      expect(result.totals).toEqual({ tests: 4, passed: 4, failed: 0, skipped: 0 });
      expect(result.coverage).toEqual({
        lines: { covered: 4, missed: 4, percent: 50 },
        branches: { covered: 2, missed: 4, percent: 33.3 },
      });
      expect(result.delta).toEqual({
        linePercent: 25,
        branchPercent: 16.6,
        coveredLines: 2,
        coveredBranches: 1,
      });
    });

    it('reports every failure of a whole-module run from the one build', async () => {
      const { runGradle, calls } = scriptedGradle({
        exitCode: 1,
        output: FAILING_TESTS,
        before: () =>
          writeFiles(projectDir, {
            [`${RESULTS}/TEST-a.xml`]: PASSING_REPORT,
            [`${RESULTS}/TEST-b.xml`]: FAILING_REPORT,
          }),
      });

      const result = await runTests(
        { projectDir, runGradle, modulesWithoutKover: new Set() },
        { module: ':core:domain' },
      );

      expect(calls).toHaveLength(1);
      expect(result).toMatchObject({
        status: 'failed',
        totals: { tests: 6, passed: 4, failed: 1, skipped: 1 },
      });
      expect(result.coverage).toBeUndefined();
    });

    it('reports no_tests for a module without unit tests', async () => {
      const { runGradle, calls } = scriptedGradle(
        { before: () => writeFiles(projectDir, { [REPORT]: JVM_COVERAGE }) },
        { output: '> Task :core:domain:test NO-SOURCE' },
      );

      const result = await runTests(
        { projectDir, runGradle, modulesWithoutKover: new Set() },
        { module: ':core:domain' },
      );

      expect(calls.map((call) => call.args)).toEqual([
        KOVER_BUILD,
        [':core:domain:test', '--rerun-tasks', '--console=plain'],
      ]);
      expect(result.status).toBe('no_tests');
      expect(result.coverage).toBeUndefined();
    });

    it('reports a timeout of the one build and names the way to a shorter run', async () => {
      const { runGradle, calls } = scriptedGradle({ exitCode: null, timedOut: true });

      const result = await runTests(
        { projectDir, runGradle, modulesWithoutKover: new Set([':core:domain']) },
        {
          module: ':core:domain',
          tests: CALCULATOR_TEST,
          classUnderTest: 'Calculator',
          timeoutSeconds: 20,
        },
      );

      expect(calls).toHaveLength(1);
      expect(calls[0]?.options.timeoutMs).toBe(20_000);
      expect(result.status).toBe('timed_out');
      expect(result.detail).toBe(
        'Gradle did not finish within 20 seconds and was stopped. Pass a larger timeoutSeconds, or omit classUnderTest to run only the tests of the filter.',
      );
    });

    it('reports a cancelled build and forwards the abort signal', async () => {
      const controller = new AbortController();
      const { runGradle, calls } = scriptedGradle({ exitCode: null, cancelled: true });

      const result = await runTests(
        {
          projectDir,
          runGradle,
          signal: controller.signal,
          modulesWithoutKover: new Set([':core:domain']),
        },
        { module: ':core:domain' },
      );

      expect(calls).toHaveLength(1);
      expect(calls[0]?.options.signal).toBe(controller.signal);
      expect(result.status).toBe('cancelled');
    });
  });

  it('rejects a module that the project does not have, without starting Gradle', async () => {
    const { runGradle, calls } = fakeGradle({});

    await expect(runTests({ projectDir, runGradle }, { module: ':missing' })).rejects.toThrow(
      'The project has no module ":missing". Known modules: :app, :core:domain.',
    );
    expect(calls).toEqual([]);
  });

  it.each([
    ['a module that is not a Gradle path', { module: 'app; rm -rf .' }],
    ['a module that tries to leave the project', { module: ':..:..:other' }],
    ['a module that is an option', { module: '--init-script' }],
    ['a variant with punctuation', { module: ':app', variant: 'debug --offline' }],
    ['an empty filter', { module: ':app', tests: '  ' }],
    ['a filter that is an option', { module: ':app', tests: '--init-script=evil.gradle' }],
    ['a filter with a newline', { module: ':app', tests: 'com.example.A\n--offline' }],
    ['a filter that is too long', { module: ':app', tests: 'a'.repeat(301) }],
    ['an invalid classUnderTest', { module: ':app', classUnderTest: 'com.example.A; rm -rf' }],
  ])('rejects %s, without starting Gradle', async (_name, input) => {
    const { runGradle, calls } = fakeGradle({});

    await expect(runTests({ projectDir, runGradle }, input)).rejects.toThrow(UserError);
    expect(calls).toEqual([]);
  });
});
