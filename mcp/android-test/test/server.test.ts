import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, describe, expect, it } from 'vitest';
import type { GradleRunner } from '../src/gradle/runner.js';
import { createServer, SERVER_VERSION, type ServerOptions } from '../src/server.js';
import { createTempDir, FIXTURES_DIR, removeTempDir, writeFiles } from './helpers/temp-project.js';

const JVM_PROJECT = path.join(FIXTURES_DIR, 'jvm-project');

const neverRuns: GradleRunner = () => Promise.reject(new Error('Gradle must not run in this test'));

describe('android-test server', () => {
  let client: Client | undefined;

  async function connect(options: Partial<ServerOptions> = {}): Promise<Client> {
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const server = createServer({ projectDir: JVM_PROJECT, runGradle: neverRuns, ...options });
    client = new Client({ name: 'test-client', version: '0.0.0' });
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
    return client;
  }

  afterEach(async () => {
    await client?.close();
    client = undefined;
  });

  it('completes the MCP handshake and reports its name, version, and instructions', async () => {
    const connected = await connect();

    expect(connected.getServerVersion()).toMatchObject({
      name: 'android-test',
      version: SERVER_VERSION,
    });
    expect(connected.getInstructions()).toContain('test_conventions');
  });

  it('takes its version from package.json', async () => {
    const manifest = JSON.parse(
      await readFile(new URL('../package.json', import.meta.url), 'utf8'),
    ) as { version: string };

    expect(SERVER_VERSION).toBe(manifest.version);
  });

  it('offers the five tools, with read-only hints on the tools that change nothing', async () => {
    const { tools } = await (await connect()).listTools();

    expect(tools.map((tool) => [tool.name, tool.annotations?.readOnlyHint])).toEqual([
      ['list_modules', true],
      ['run_tests', false],
      ['find_untested', false],
      ['coverage_delta', false],
      ['test_conventions', true],
    ]);
  });

  it('coverage_delta and find_untested run the Kover report and return its numbers', async () => {
    const report = await readFile(new URL('./data/kover-jvm.xml', import.meta.url), 'utf8');
    const projectDir = await createTempDir('server-coverage-');
    await writeFiles(projectDir, {
      'settings.gradle.kts': 'include(":calculator")',
      'calculator/build.gradle.kts': 'plugins { kotlin("jvm") }',
      'calculator/src/main/kotlin/fixture/calculator/Calculator.kt': '',
    });
    const calls: (readonly string[])[] = [];
    const runGradle: GradleRunner = async (args) => {
      calls.push(args);
      await writeFiles(projectDir, { 'calculator/build/reports/kover/report.xml': report });
      return { exitCode: 0, timedOut: false, cancelled: false, output: '', durationMs: 10 };
    };
    const connected = await connect({ projectDir, runGradle });

    const coverage = await connected.callTool({
      name: 'coverage_delta',
      arguments: { module: ':calculator' },
    });
    const untested = await connected.callTool({
      name: 'find_untested',
      arguments: { module: ':calculator', limit: 5 },
    });
    await removeTempDir(projectDir);

    expect(calls).toEqual([
      [':calculator:koverXmlReport', '--console=plain'],
      [':calculator:koverXmlReport', '--console=plain'],
    ]);
    expect(coverage.structuredContent).toMatchObject({
      status: 'ok',
      coverage: { lines: { covered: 4, missed: 4, percent: 50 } },
      previous: null,
    });
    expect(untested.structuredContent).toMatchObject({
      status: 'ok',
      classes: [
        {
          className: 'fixture.calculator.Calculator',
          sourceFile: 'calculator/src/main/kotlin/fixture/calculator/Calculator.kt',
          untestedMethods: ['clamp'],
        },
      ],
    });
  });

  it('list_modules returns the modules with their unit-test task', async () => {
    const result = await (await connect()).callTool({ name: 'list_modules' });

    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toMatchObject({
      rootProjectName: 'jvm-project',
      modules: [
        { path: ':calculator', kind: 'jvm', unitTestTask: ':calculator:test' },
        { path: ':text:greeter', kind: 'jvm', unitTestTask: ':text:greeter:test' },
      ],
      skipped: [],
    });
  });

  it('list_modules returns a tool error for a directory that is not a Gradle project', async () => {
    const connected = await connect({ projectDir: path.join(JVM_PROJECT, 'calculator') });

    const result = await connected.callTool({ name: 'list_modules' });

    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).toContain('No settings.gradle.kts or settings.gradle');
  });

  it('run_tests starts Gradle with the task and filter, and returns the summary', async () => {
    const calls: (readonly string[])[] = [];
    const runGradle: GradleRunner = (args) => {
      calls.push(args);
      return Promise.resolve({
        exitCode: 1,
        timedOut: false,
        cancelled: false,
        output: '> No tests found for given includes: [x.*](--tests filter)',
        durationMs: 10,
      });
    };
    const connected = await connect({ runGradle });

    const result = await connected.callTool({
      name: 'run_tests',
      arguments: { module: ':calculator', tests: 'x.*' },
    });

    expect(calls).toEqual([[':calculator:test', '--tests', 'x.*', '--console=plain']]);
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toMatchObject({
      task: ':calculator:test',
      status: 'no_tests',
    });
  });

  it('run_tests returns a tool error for an unknown module', async () => {
    const result = await (
      await connect()
    ).callTool({
      name: 'run_tests',
      arguments: { module: ':app' },
    });

    expect(result.isError).toBe(true);
    expect(result.content).toEqual([
      {
        type: 'text',
        text: 'The project has no module ":app". Known modules: :calculator, :text:greeter.',
      },
    ]);
  });

  it('run_tests rejects a timeout outside the allowed range', async () => {
    const result = await (
      await connect()
    ).callTool({
      name: 'run_tests',
      arguments: { module: ':calculator', timeoutSeconds: 100_000 },
    });

    expect(result.isError).toBe(true);
  });

  it('serves the conventions guide as a tool and as a resource with the same text', async () => {
    const connected = await connect();
    const guide = await readFile(
      new URL('../resources/test-conventions.md', import.meta.url),
      'utf8',
    );

    const fromTool = await connected.callTool({ name: 'test_conventions' });
    const { resources } = await connected.listResources();
    const fromResource = await connected.readResource({ uri: 'android-test://conventions' });

    expect(guide).toContain('# Android unit test conventions');
    expect(fromTool.content).toEqual([{ type: 'text', text: guide }]);
    expect(resources.map((resource) => resource.uri)).toEqual(['android-test://conventions']);
    expect(fromResource.contents).toEqual([
      { uri: 'android-test://conventions', mimeType: 'text/markdown', text: guide },
    ]);
  });
});
