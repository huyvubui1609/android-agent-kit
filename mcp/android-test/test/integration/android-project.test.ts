import { stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { copyFixture, removeTempDir } from '../helpers/temp-project.js';
import { callTool, startServer } from './helpers.js';
const execFileAsync = promisify(execFile);

/** Finds the Android SDK from the environment, then from the default install locations. */
async function findAndroidSdk(): Promise<string> {
  const candidates = [
    process.env.ANDROID_HOME,
    process.env.ANDROID_SDK_ROOT,
    process.env.LOCALAPPDATA === undefined
      ? undefined
      : path.join(process.env.LOCALAPPDATA, 'Android', 'Sdk'),
    path.join(homedir(), 'Library', 'Android', 'sdk'),
    path.join(homedir(), 'Android', 'Sdk'),
  ];
  for (const candidate of candidates) {
    if (candidate !== undefined && candidate !== '') {
      const isDirectory = (await stat(candidate).catch(() => null))?.isDirectory() ?? false;
      if (isDirectory) {
        return candidate;
      }
    }
  }
  throw new Error(
    'The Android SDK was not found. Set ANDROID_HOME to run the Android integration tests.',
  );
}

describe('android-test server on the Android fixture project, with real Gradle', () => {
  let projectDir: string;
  let client: Client;

  beforeAll(async () => {
    projectDir = await copyFixture('android-project');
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
    client = await startServer(projectDir, { ANDROID_HOME: await findAndroidSdk() });
  });

  afterAll(async () => {
    await client.close();
    await removeTempDir(projectDir);
  });

  it('lists the Android module with its debug unit-test task', async () => {
    const result = await callTool(client, 'list_modules');

    expect(result).toMatchObject({
      rootProjectName: 'android-project',
      modules: [
        {
          path: ':counter',
          dir: 'counter',
          kind: 'android',
          sourceSets: ['main', 'test'],
          unitTestTask: ':counter:testDebugUnitTest',
        },
      ],
    });
  });

  it('runs the unit tests of one flavor variant', async () => {
    const result = await callTool(client, 'run_tests', {
      module: ':counter',
      variant: 'demoDebug',
    });

    expect(result).toMatchObject({
      task: ':counter:testDemoDebugUnitTest',
      status: 'passed',
      totals: { tests: 2, passed: 2, failed: 0, skipped: 0 },
      // The same build applied Kover and measured the module.
      coverage: { lines: { covered: 7, missed: 1, percent: 87.5 } },
    });
    expect(result.coverageNote).toBeUndefined();
  });

  it('returns the class coverage of one flavor variant from run_tests with classUnderTest', async () => {
    const result = await callTool(client, 'run_tests', {
      module: ':counter',
      variant: 'demoDebug',
      tests: 'fixture.counter.CounterTest',
      classUnderTest: 'fixture.counter.Counter',
    });

    expect(result).toMatchObject({
      task: ':counter:testDemoDebugUnitTest',
      status: 'passed',
      totals: { tests: 2, passed: 2, failed: 0, skipped: 0 },
      classCoverage: {
        className: 'fixture.counter.Counter',
        sourceFile: 'counter/src/main/kotlin/fixture/counter/Counter.kt',
        untestedMethods: ['reset'],
      },
    });
    expect(result.coverageNote).toBeUndefined();
  });

  it('explains that a flavored module needs a variant, and lists the candidates', async () => {
    const result = await callTool(client, 'run_tests', { module: ':counter' });

    expect(result).toMatchObject({ task: ':counter:testDebugUnitTest', status: 'build_failed' });
    expect(result.detail).toContain('needs the full variant');
    expect(JSON.stringify(result.buildErrors)).toContain(
      "Candidates are: 'testDemoDebugUnitTest', 'testFullDebugUnitTest'.",
    );
  });

  it('applies Kover for one build and finds the untested method of one flavor variant', async () => {
    const result = await callTool(client, 'find_untested', {
      module: ':counter',
      variant: 'demoDebug',
    });

    expect(result).toMatchObject({
      task: ':counter:koverXmlReportDemoDebug',
      status: 'ok',
      koverSource: 'injected',
      coverage: { lines: { covered: 7, missed: 1, percent: 87.5 } },
      classes: [
        {
          className: 'fixture.counter.Counter',
          sourceFile: 'counter/src/main/kotlin/fixture/counter/Counter.kt',
        },
      ],
    });
  });

  it('runs Android mutants and restores the source exactly', async () => {
    const statusBefore = (
      await execFileAsync('git', ['-C', projectDir, 'status', '--porcelain'], {
        windowsHide: true,
      })
    ).stdout;
    const result = await callTool(client, 'mutation_check', {
      module: ':counter',
      variant: 'demoDebug',
      classUnderTest: 'fixture.counter.Counter',
      tests: 'fixture.counter.CounterTest',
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

  it('measures the coverage of one flavor variant', async () => {
    const result = await callTool(client, 'coverage_delta', {
      module: ':counter',
      variant: 'demoDebug',
    });

    expect(result).toMatchObject({
      status: 'ok',
      koverSource: 'injected',
      coverage: {
        lines: { covered: 7, missed: 1, percent: 87.5 },
        branches: { covered: 4, missed: 0, percent: 100 },
      },
      // find_untested ran first and seeded the baseline at the same coverage.
      delta: { linePercent: 0, branchPercent: 0, coveredLines: 0, coveredBranches: 0 },
    });
  });
});
