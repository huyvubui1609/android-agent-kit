import { rm, stat } from 'node:fs/promises';
import path from 'node:path';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { copyFixture, removeTempDir, writeFiles } from '../helpers/temp-project.js';
import { callTool, startServer } from './helpers.js';

describe('android-test server on the JVM fixture project, with real Gradle', () => {
  let projectDir: string;
  let client: Client;

  beforeAll(async () => {
    projectDir = await copyFixture('jvm-project');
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

  it('runs a module whose tests all pass', async () => {
    const result = await callTool(client, 'run_tests', { module: ':calculator' });

    expect(result).toMatchObject({
      task: ':calculator:test',
      status: 'passed',
      totals: { tests: 3, passed: 3, failed: 0, skipped: 0 },
      failures: [],
      buildErrors: [],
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

    expect(result).toMatchObject({ status: 'no_tests', totals: null });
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

    expect(result).toMatchObject({ status: 'build_failed', totals: null, failures: [] });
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
        lines: { covered: 4, missed: 4, percent: 50 },
        branches: { covered: 2, missed: 4, percent: 33.3 },
      },
      previous: null,
      delta: null,
    });
  });

  it('ranks the untested class and names its untested method and source file', async () => {
    const result = await callTool(client, 'find_untested', { module: ':calculator' });

    expect(result).toMatchObject({
      status: 'ok',
      totalClasses: 1,
      classesWithMissedLines: 1,
      classes: [
        {
          className: 'fixture.calculator.Calculator',
          priority: 'other',
          sourceFile: 'calculator/src/main/kotlin/fixture/calculator/Calculator.kt',
          lines: { covered: 4, missed: 4, percent: 50 },
          untestedMethods: ['clamp'],
        },
      ],
    });
  });

  it('reports the coverage that a new test adds', async () => {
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

    const result = await callTool(client, 'coverage_delta', { module: ':calculator' });

    expect(result).toMatchObject({
      status: 'ok',
      coverage: {
        lines: { covered: 8, missed: 0, percent: 100 },
        branches: { covered: 6, missed: 0, percent: 100 },
      },
      previous: { lines: { covered: 4, missed: 4, percent: 50 } },
      delta: { linePercent: 50, branchPercent: 66.7, coveredLines: 4, coveredBranches: 4 },
    });
  });

  it('applies Kover itself to a module without it, and reports that tests must pass first', async () => {
    const result = await callTool(client, 'coverage_delta', { module: ':text:greeter' });

    expect(result).toMatchObject({
      task: ':text:greeter:koverXmlReport',
      status: 'tests_failed',
      coverage: null,
    });
    await expect(
      stat(path.join(projectDir, 'text', 'greeter', 'build.gradle.kts')),
    ).resolves.toBeTruthy();
  });
});
