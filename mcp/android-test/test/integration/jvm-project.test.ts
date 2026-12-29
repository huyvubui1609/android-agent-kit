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
    await expect(
      import('node:fs/promises').then((fs) => fs.stat(`${projectDir}/injected.txt`)),
    ).rejects.toThrow();
  });

  it('reports compiler errors with project-relative paths when a test does not compile', async () => {
    await writeFiles(projectDir, {
      'calculator/src/test/kotlin/fixture/calculator/BrokenTest.kt': [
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

    expect(result).toMatchObject({ status: 'build_failed', totals: null, failures: [] });
    expect(result.buildErrors).toEqual(
      expect.arrayContaining([
        expect.stringMatching(
          /^e: calculator\/src\/test\/kotlin\/fixture\/calculator\/BrokenTest\.kt:8:9 Unresolved reference/,
        ),
      ]),
    );
  });
});
