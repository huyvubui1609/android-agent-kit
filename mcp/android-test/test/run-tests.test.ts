import { readFile } from 'node:fs/promises';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { UserError } from '../src/errors.js';
import type { GradleRunOptions, GradleRunResult, GradleRunner } from '../src/gradle/runner.js';
import { runTests, unitTestTaskName } from '../src/tools/run-tests.js';
import { createTempDir, removeTempDir, writeFiles } from './helpers/temp-project.js';

const PASSING_REPORT = await readFile(new URL('./data/passing-suite.xml', import.meta.url), 'utf8');
const FAILING_REPORT = await readFile(new URL('./data/failing-suite.xml', import.meta.url), 'utf8');
const JVM_COVERAGE = await readFile(new URL('./data/kover-jvm.xml', import.meta.url), 'utf8');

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

  it('returns full-module classCoverage for classUnderTest after a passing run, without --tests on Kover', async () => {
    await writeFiles(projectDir, {
      'core/domain/src/main/kotlin/fixture/calculator/Calculator.kt': 'class Calculator',
    });
    const { runGradle, calls } = fakeGradle({}, async () => {
      await writeFiles(projectDir, {
        'core/domain/build/test-results/test/TEST-a.xml': PASSING_REPORT,
        'core/domain/build/reports/kover/report.xml': JVM_COVERAGE,
      });
    });

    const result = await runTests(
      { projectDir, runGradle, modulesWithoutKover: new Set() },
      {
        module: ':core:domain',
        tests: 'fixture.calculator.CalculatorTest',
        classUnderTest: 'fixture.calculator.Calculator',
      },
    );

    expect(calls.map((c) => c.args)).toEqual([
      [
        ':core:domain:test',
        '--tests',
        'fixture.calculator.CalculatorTest',
        '--rerun-tasks',
        '--console=plain',
      ],
      [':core:domain:koverXmlReport', '--console=plain'],
    ]);
    expect(result.status).toBe('passed');
    expect(result.classCoverage).toMatchObject({
      className: 'fixture.calculator.Calculator',
      sourceFile: 'core/domain/src/main/kotlin/fixture/calculator/Calculator.kt',
      lines: { covered: 4, missed: 4 },
      untestedMethods: ['clamp'],
    });
    expect(result.coverage).toBeUndefined();
  });

  it('does not measure coverage when tests fail even if classUnderTest is passed', async () => {
    const { runGradle, calls } = fakeGradle(
      { exitCode: 1, output: '> There were failing tests.' },
      () =>
        writeFiles(projectDir, {
          'core/domain/build/test-results/test/TEST-a.xml': FAILING_REPORT,
        }),
    );

    const result = await runTests(
      { projectDir, runGradle, modulesWithoutKover: new Set() },
      {
        module: ':core:domain',
        tests: 'fixture.greeter.GreeterTest',
        classUnderTest: 'fixture.greeter.Greeter',
      },
    );

    expect(calls).toHaveLength(1);
    expect(result.status).toBe('failed');
    expect(result.classCoverage).toBeUndefined();
    expect(result.coverage).toBeUndefined();
  });

  it('returns module coverage and delta on a passing whole-module run', async () => {
    await writeFiles(projectDir, {
      'core/domain/build/android-test-mcp/coverage-koverXmlReport.json': JSON.stringify({
        measuredAt: '2026-01-01T00:00:00.000Z',
        lines: { covered: 2, missed: 6 },
        branches: { covered: 1, missed: 5 },
      }),
    });
    const { runGradle, calls } = fakeGradle({}, () =>
      writeFiles(projectDir, {
        'core/domain/build/test-results/test/TEST-a.xml': PASSING_REPORT,
        'core/domain/build/reports/kover/report.xml': JVM_COVERAGE,
      }),
    );

    const result = await runTests(
      { projectDir, runGradle, modulesWithoutKover: new Set() },
      { module: ':core:domain' },
    );

    expect(calls.map((c) => c.args)).toEqual([
      [':core:domain:test', '--rerun-tasks', '--console=plain'],
      [':core:domain:koverXmlReport', '--console=plain'],
    ]);
    expect(result.status).toBe('passed');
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

  it('keeps passed status and adds coverageNote when Kover fails after passing tests', async () => {
    let callCount = 0;
    const runGradle: GradleRunner = async () => {
      callCount += 1;
      if (callCount === 1) {
        await writeFiles(projectDir, {
          'core/domain/build/test-results/test/TEST-a.xml': PASSING_REPORT,
        });
        return { exitCode: 0, timedOut: false, cancelled: false, output: '', durationMs: 500 };
      }
      return {
        exitCode: 1,
        timedOut: false,
        cancelled: false,
        output: '> There were failing tests.',
        durationMs: 500,
      };
    };

    const result = await runTests(
      { projectDir, runGradle, modulesWithoutKover: new Set() },
      {
        module: ':core:domain',
        tests: 'fixture.calculator.CalculatorTest',
        classUnderTest: 'fixture.calculator.Calculator',
      },
    );

    expect(result.status).toBe('passed');
    expect(result.classCoverage).toBeUndefined();
    expect(result.coverageNote).toContain('Coverage is measured only when every test passes');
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
