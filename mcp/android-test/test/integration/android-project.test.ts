import { stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { copyFixture, removeTempDir } from '../helpers/temp-project.js';
import { callTool, startServer } from './helpers.js';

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
    });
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
      coverage: { lines: { covered: 6, missed: 1, percent: 85.7 } },
      classes: [
        {
          className: 'fixture.counter.Counter',
          sourceFile: 'counter/src/main/kotlin/fixture/counter/Counter.kt',
          untestedMethods: ['reset'],
        },
      ],
    });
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
        lines: { covered: 6, missed: 1, percent: 85.7 },
        branches: { covered: 2, missed: 0, percent: 100 },
      },
      previous: null,
    });
  });
});
