import { readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { copyFixture, removeTempDir, writeFiles } from '../helpers/temp-project.js';
import { callTool, startServer } from './helpers.js';
const execFileAsync = promisify(execFile);

describe('android-test server on the JVM fixture project, with real Gradle', () => {
  let projectDir: string;
  let client: Client;

  beforeAll(async () => {
    projectDir = await copyFixture('jvm-project');
    await execFileAsync('git', ['-C', projectDir, 'init'], { windowsHide: true });
    await execFileAsync('git', ['-C', projectDir, 'add', '.'], { windowsHide: true });
    await execFileAsync(
      'git',
      [
        '-C',
        projectDir,
        '-c',
        'user.name=Integration',
        '-c',
        'user.email=integration@example.invalid',
        'commit',
        '-m',
        'baseline',
      ],
      { windowsHide: true },
    );
    client = await startServer(projectDir);
  });

  afterAll(async () => {
    await client.close();
    await removeTempDir(projectDir);
  });

  it('lists the modules', async () => {
    const result = await callTool(client, 'list_modules');

    expect(result).toMatchObject({
      rootProjectName: 'jvm-project',
      modules: [
        { path: ':calculator', kind: 'jvm', unitTestTask: ':calculator:test' },
        { path: ':text:greeter', kind: 'jvm', unitTestTask: ':text:greeter:test' },
      ],
    });
  });

  it('runs a module whose tests all pass and reports printed exceptions without testFindings', async () => {
    const result = await callTool(client, 'run_tests', { module: ':calculator' });

    expect(result).toMatchObject({
      task: ':calculator:test',
      status: 'passed',
      totals: { tests: 6, passed: 6, failed: 0, skipped: 0 },
      printedExceptions: [
        {
          className: 'fixture.calculator.CalculatorTest',
          stream: 'system-err',
          type: 'java.lang.IllegalArgumentException',
          message: 'divisor must not be zero',
        },
      ],
      coverage: {
        lines: { covered: 4, missed: 5, percent: 44.4 },
        branches: { covered: 2, missed: 4, percent: 33.3 },
      },
    });
    expect(result.failures).toBeUndefined();
    expect(result.testFindings).toBeUndefined();
    expect(result.buildErrors).toBeUndefined();
  });

  it('reports both printedExceptions and testFindings when run_tests uses a filter', async () => {
    const result = await callTool(client, 'run_tests', {
      module: ':calculator',
      tests: 'fixture.calculator.CalculatorTest',
    });

    expect(result).toMatchObject({
      status: 'passed',
      totals: { tests: 5, passed: 5, failed: 0, skipped: 0 },
      printedExceptions: [
        {
          className: 'fixture.calculator.CalculatorTest',
          stream: 'system-err',
          type: 'java.lang.IllegalArgumentException',
          message: 'divisor must not be zero',
        },
      ],
      testFindings: [
        {
          kind: 'no_assertion',
          file: 'calculator/src/test/kotlin/fixture/calculator/CalculatorTest.kt',
          testName: 'calls add without asserting the result',
        },
      ],
    });
  });

  it('runs one test method whose name contains spaces', async () => {
    const result = await callTool(client, 'run_tests', {
      module: ':calculator',
      tests: 'fixture.calculator.CalculatorTest.add returns the sum',
    });

    expect(result).toMatchObject({
      status: 'passed',
      totals: { tests: 1, passed: 1, failed: 0, skipped: 0 },
    });
  });

  it('reports the failing test of a nested module, with the frame from the test', async () => {
    const result = await callTool(client, 'run_tests', { module: ':text:greeter' });

    expect(result).toMatchObject({
      task: ':text:greeter:test',
      status: 'failed',
      totals: { tests: 3, passed: 1, failed: 1, skipped: 1 },
      failures: [
        {
          className: 'fixture.greeter.GreeterTest',
          testName: 'greet shouts the name',
          type: 'org.opentest4j.AssertionFailedError',
          message:
            'org.opentest4j.AssertionFailedError: expected: <HELLO, ADA!> but was: <Hello, Ada!>',
          stack: ['fixture.greeter.GreeterTest.greet shouts the name(GreeterTest.kt:18)'],
        },
      ],
    });
  });

  it('reports no_tests when the filter matches nothing', async () => {
    const result = await callTool(client, 'run_tests', {
      module: ':calculator',
      tests: 'fixture.nothing.*',
    });

    expect(result).toMatchObject({ status: 'no_tests' });
    expect(result.totals).toBeUndefined();
  });

  it('does not treat a filter as shell syntax', async () => {
    const result = await callTool(client, 'run_tests', {
      module: ':calculator',
      tests: 'x" & echo injected > injected.txt & "',
    });

    expect(result).toMatchObject({ status: 'no_tests' });
    await expect(stat(path.join(projectDir, 'injected.txt'))).rejects.toThrow();
  });

  it('reports compiler errors with project-relative paths when a test does not compile', async () => {
    const brokenTest = 'calculator/src/test/kotlin/fixture/calculator/BrokenTest.kt';
    await writeFiles(projectDir, {
      [brokenTest]: [
        'package fixture.calculator',
        '',
        'import org.junit.jupiter.api.Test',
        '',
        'class BrokenTest {',
        '    @Test',
        '    fun `does not compile`() {',
        '        missingFunction()',
        '    }',
        '}',
        '',
      ].join('\n'),
    });

    const result = await callTool(client, 'run_tests', { module: ':calculator' });
    await rm(path.join(projectDir, brokenTest));

    expect(result).toMatchObject({ status: 'build_failed' });
    expect(result.totals).toBeUndefined();
    expect(result.failures).toBeUndefined();
    expect(result.buildErrors).toEqual(
      expect.arrayContaining([
        expect.stringMatching(
          /^e: calculator\/src\/test\/kotlin\/fixture\/calculator\/BrokenTest\.kt:8:9 Unresolved reference/,
        ),
      ]),
    );
  });

  it('measures coverage with the Kover plugin that the module applies', async () => {
    const result = await callTool(client, 'coverage_delta', { module: ':calculator' });

    expect(result).toMatchObject({
      task: ':calculator:koverXmlReport',
      status: 'ok',
      koverSource: 'project',
      coverage: {
        lines: { covered: 4, missed: 5, percent: 44.4 },
        branches: { covered: 2, missed: 4, percent: 33.3 },
      },
      // Earlier whole-module run_tests seeded the baseline at 4/8 lines.
      delta: { linePercent: 0, branchPercent: 0, coveredLines: 0, coveredBranches: 0 },
    });
  });

  it('ranks the untested class and names its untested method and source file', async () => {
    const result = await callTool(client, 'find_untested', { module: ':calculator' });

    expect(result).toMatchObject({
      status: 'ok',
      totalClasses: 2,
      classesWithMissedLines: 2,
      classes: [
        {
          className: 'fixture.calculator.CalculatorBounds',
          sourceFile: 'calculator/src/main/kotlin/fixture/calculator/CalculatorBounds.kt',
          lines: { covered: 0, missed: 4 },
        },
        {
          className: 'fixture.calculator.Calculator',
          sourceFile: 'calculator/src/main/kotlin/fixture/calculator/Calculator.kt',
          lines: { covered: 4, missed: 1 },
        },
      ],
    });
  });

  it('returns full-module classCoverage on filtered run_tests with classUnderTest, not only the filtered test', async () => {
    await writeFiles(projectDir, {
      'calculator/src/test/kotlin/fixture/calculator/CalculatorClampTest.kt': [
        'package fixture.calculator',
        '',
        'import org.junit.jupiter.api.Assertions.assertEquals',
        'import org.junit.jupiter.api.Test',
        '',
        'class CalculatorClampTest {',
        '    private val calculator = Calculator()',
        '',
        '    @Test',
        '    fun `clamp keeps a value inside the range and pulls others to the nearest bound`() {',
        '        assertEquals(5, calculator.clamp(5, 0, 10))',
        '        assertEquals(0, calculator.clamp(-3, 0, 10))',
        '        assertEquals(10, calculator.clamp(42, 0, 10))',
        '    }',
        '}',
        '',
      ].join('\n'),
    });

    // CalculatorTest covers 4 lines (add/subtract/divide); CalculatorClampTest covers the other 4 (clamp).
    // If coverage counted only the filtered test, covered would be 4 instead of 8.
    const result = await callTool(client, 'run_tests', {
      module: ':calculator',
      tests: 'fixture.calculator.CalculatorClampTest',
      classUnderTest: 'fixture.calculator.Calculator',
    });

    expect(result).toMatchObject({
      status: 'passed',
      totals: { tests: 1, passed: 1, failed: 0, skipped: 0 },
      classCoverage: {
        className: 'fixture.calculator.Calculator',
        sourceFile: 'calculator/src/main/kotlin/fixture/calculator/Calculator.kt',
        lines: { covered: 5, missed: 0 },
        branches: { covered: 2, missed: 0 },
      },
    });
    // Only the filtered class is reported, although the build ran every test of the module.
    expect(result.printedExceptions).toBeUndefined();
    expect(result.testFindings).toBeUndefined();
  });

  it('repeats a class run with classUnderTest and reports the same tests again', async () => {
    const result = await callTool(client, 'run_tests', {
      module: ':calculator',
      tests: 'CalculatorTest',
      classUnderTest: 'Calculator',
    });

    expect(result).toMatchObject({
      status: 'passed',
      totals: { tests: 5, passed: 5, failed: 0, skipped: 0 },
      printedExceptions: [{ className: 'fixture.calculator.CalculatorTest' }],
      testFindings: [{ kind: 'no_assertion', testName: 'calls add without asserting the result' }],
      classCoverage: {
        className: 'fixture.calculator.Calculator',
        lines: { covered: 5, missed: 0 },
      },
    });
  });

  it('runs one test method with classUnderTest and still returns full-module classCoverage', async () => {
    const result = await callTool(client, 'run_tests', {
      module: ':calculator',
      tests: 'fixture.calculator.CalculatorTest.add returns the sum',
      classUnderTest: 'fixture.calculator.Calculator',
    });

    expect(result).toMatchObject({
      status: 'passed',
      totals: { tests: 1, passed: 1, failed: 0, skipped: 0 },
      classCoverage: {
        className: 'fixture.calculator.Calculator',
        lines: { covered: 5, missed: 0 },
      },
    });
  });

  it('reports no_tests with classUnderTest when the filter matches nothing', async () => {
    const result = await callTool(client, 'run_tests', {
      module: ':calculator',
      tests: 'fixture.nothing.NothingTest',
      classUnderTest: 'fixture.calculator.Calculator',
    });

    expect(result).toMatchObject({ status: 'no_tests' });
    expect(result.totals).toBeUndefined();
    expect(result.classCoverage).toBeUndefined();
  });

  it('reports compiler errors with classUnderTest, as without it', async () => {
    const brokenTest = 'calculator/src/test/kotlin/fixture/calculator/BrokenCoverageTest.kt';
    await writeFiles(projectDir, {
      [brokenTest]: [
        'package fixture.calculator',
        '',
        'import org.junit.jupiter.api.Test',
        '',
        'class BrokenCoverageTest {',
        '    @Test',
        '    fun `does not compile`() {',
        '        missingFunction()',
        '    }',
        '}',
        '',
      ].join('\n'),
    });

    const result = await callTool(client, 'run_tests', {
      module: ':calculator',
      tests: 'fixture.calculator.BrokenCoverageTest',
      classUnderTest: 'fixture.calculator.Calculator',
    });
    await rm(path.join(projectDir, brokenTest));

    expect(result).toMatchObject({ task: ':calculator:test', status: 'build_failed' });
    expect(result.totals).toBeUndefined();
    expect(result.classCoverage).toBeUndefined();
    expect(result.buildErrors).toEqual(
      expect.arrayContaining([
        expect.stringMatching(
          /^e: calculator\/src\/test\/kotlin\/fixture\/calculator\/BrokenCoverageTest\.kt:8:9 Unresolved reference/,
        ),
      ]),
    );
  });

  it('reports the coverage that a new test adds on whole-module run_tests and coverage_delta', async () => {
    const result = await callTool(client, 'coverage_delta', { module: ':calculator' });

    expect(result).toMatchObject({
      status: 'ok',
      coverage: {
        lines: { covered: 9, missed: 0, percent: 100 },
        branches: { covered: 6, missed: 0, percent: 100 },
      },
      previous: { lines: { covered: 4, missed: 5, percent: 44.4 } },
      delta: { linePercent: 55.6, branchPercent: 66.7, coveredLines: 5, coveredBranches: 4 },
    });
  });

  it('runs killed, survived, and invalid mutants without leaving source changed', async () => {
    const statusBefore = (
      await execFileAsync('git', ['-C', projectDir, 'status', '--porcelain'], {
        windowsHide: true,
      })
    ).stdout;
    const result = await callTool(client, 'mutation_check', {
      module: ':calculator',
      classUnderTest: 'fixture.calculator.Calculator',
      tests: 'fixture.calculator.CalculatorTest',
      cap: 4,
      timeoutSeconds: 3000,
    });
    const statusAfter = (
      await execFileAsync('git', ['-C', projectDir, 'status', '--porcelain'], {
        windowsHide: true,
      })
    ).stdout;

    expect(result.status).toBe('passed');
    expect(result.candidateCount).toBeGreaterThan(0);
    expect(result.chosenCount).toBeGreaterThan(0);
    expect(statusAfter).toBe(statusBefore);
  });

  it('distinguishes detecting tests from an unrelated control test', async () => {
    const control = await callTool(client, 'mutation_check', {
      module: ':calculator',
      classUnderTest: 'fixture.calculator.Calculator',
      tests: 'fixture.calculator.CalculatorControlTest',
      cap: 4,
      timeoutSeconds: 3000,
    });
    const detecting = await callTool(client, 'mutation_check', {
      module: ':calculator',
      classUnderTest: 'fixture.calculator.Calculator',
      tests: 'fixture.calculator.CalculatorTest',
      cap: 4,
      timeoutSeconds: 3000,
    });

    expect(control).toMatchObject({ status: 'passed', killed: 0 });
    expect(control.survived).toBeGreaterThan(0);
    expect(detecting.status).toBe('passed');
    expect(detecting.killed).toBeGreaterThan(0);
  });

  it('stops on a broken build and reports no killed mutant', async () => {
    const buildFile = path.join(projectDir, 'calculator', 'build.gradle.kts');
    const original = await readFile(buildFile, 'utf8');
    await writeFile(
      buildFile,
      `${original}\n\ntasks.named("test") {\n    doFirst { throw GradleException("deliberate mutation build failure") }\n}\n`,
    );

    const result = await callTool(client, 'mutation_check', {
      module: ':calculator',
      classUnderTest: 'fixture.calculator.Calculator',
      tests: 'fixture.calculator.CalculatorTest',
      cap: 2,
      timeoutSeconds: 3000,
    });
    await writeFile(buildFile, original);

    expect(result.status).toBe('build_failed');
    expect(result.killed).toBe(0);
  });

  it('restores source when a mutant build also has a broken test', async () => {
    await writeFiles(projectDir, {
      'calculator/src/test/kotlin/fixture/calculator/MutationBrokenTest.kt': [
        'package fixture.calculator',
        'import org.junit.jupiter.api.Test',
        'class MutationBrokenTest {',
        '    @Test fun broken() { missingMutationFunction() }',
        '}',
      ].join('\n'),
    });
    const statusBefore = (
      await execFileAsync('git', ['-C', projectDir, 'status', '--porcelain'], {
        windowsHide: true,
      })
    ).stdout;
    const result = await callTool(client, 'mutation_check', {
      module: ':calculator',
      classUnderTest: 'fixture.calculator.Calculator',
      tests: 'fixture.calculator.*',
      cap: 2,
      timeoutSeconds: 3000,
    });
    const statusAfter = (
      await execFileAsync('git', ['-C', projectDir, 'status', '--porcelain'], {
        windowsHide: true,
      })
    ).stdout;
    await rm(
      path.join(
        projectDir,
        'calculator',
        'src',
        'test',
        'kotlin',
        'fixture',
        'calculator',
        'MutationBrokenTest.kt',
      ),
    );

    expect(result.status).toBe('build_failed');
    expect(statusAfter).toBe(statusBefore);
  });

  it('applies Kover itself to a module without it, and reports that tests must pass first', async () => {
    const result = await callTool(client, 'coverage_delta', { module: ':text:greeter' });

    expect(result).toMatchObject({
      task: ':text:greeter:koverXmlReport',
      status: 'tests_failed',
    });
    expect(result.coverage).toBeUndefined();
    await expect(
      stat(path.join(projectDir, 'text', 'greeter', 'build.gradle.kts')),
    ).resolves.toBeTruthy();
  });

  it('reports a passing class without coverage when another class of the module fails', async () => {
    await writeFiles(projectDir, {
      'text/greeter/src/test/kotlin/fixture/greeter/GreeterPunctuationTest.kt': [
        'package fixture.greeter',
        '',
        'import org.junit.jupiter.api.Assertions.assertEquals',
        'import org.junit.jupiter.api.Test',
        '',
        'class GreeterPunctuationTest {',
        '    @Test',
        '    fun `greet ends with an exclamation mark`() {',
        '        assertEquals("Hello, Ada!", Greeter().greet("Ada"))',
        '    }',
        '}',
        '',
      ].join('\n'),
    });

    const result = await callTool(client, 'run_tests', {
      module: ':text:greeter',
      tests: 'fixture.greeter.GreeterPunctuationTest',
      classUnderTest: 'fixture.greeter.Greeter',
    });

    expect(result).toMatchObject({
      task: ':text:greeter:test',
      status: 'passed',
      totals: { tests: 1, passed: 1, failed: 0, skipped: 0 },
      coverageNote:
        'Coverage is measured only when every test of the module passes, and 1 test outside the filter failed. Run the module without tests to see the failures.',
    });
    expect(result.failures).toBeUndefined();
    expect(result.skippedTests).toBeUndefined();
    expect(result.classCoverage).toBeUndefined();
  });

  it('reports the failing class of that module with classUnderTest, from the same kind of run', async () => {
    const result = await callTool(client, 'run_tests', {
      module: ':text:greeter',
      tests: 'fixture.greeter.GreeterTest',
      classUnderTest: 'fixture.greeter.Greeter',
    });

    expect(result).toMatchObject({
      status: 'failed',
      totals: { tests: 3, passed: 1, failed: 1, skipped: 1 },
      failures: [{ className: 'fixture.greeter.GreeterTest', testName: 'greet shouts the name' }],
      skippedTests: ['fixture.greeter.GreeterTest.greet supports other languages'],
    });
    expect(result.classCoverage).toBeUndefined();
    expect(result.coverageNote).toBeUndefined();
  });
});
