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

  it('offers the seven tools, with read-only hints on the tools that change nothing', async () => {
    const { tools } = await (await connect()).listTools();

    expect(tools.map((tool) => [tool.name, tool.annotations?.readOnlyHint])).toEqual([
      ['list_modules', true],
      ['run_tests', false],
      ['check_tests', true],
      ['find_untested', false],
      ['coverage_delta', false],
      ['mutation_check', false],
      ['test_conventions', true],
    ]);
  });

  it('keeps the tools/list response compact after adding mutation_check', async () => {
    const { tools } = await (await connect()).listTools();
    expect(JSON.stringify(tools).length).toBeLessThan(17_000);
  });

  it('check_tests inspects test sources without running Gradle', async () => {
    const result = await (
      await connect()
    ).callTool({
      name: 'check_tests',
      arguments: { module: ':calculator', tests: 'fixture.calculator.CalculatorTest' },
    });

    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toMatchObject({
      module: ':calculator',
      filesChecked: 1,
      findings: [
        {
          kind: 'no_assertion',
          file: 'calculator/src/test/kotlin/fixture/calculator/CalculatorTest.kt',
          testName: 'calls add without asserting the result',
        },
      ],
    });
    expect((result.structuredContent as Record<string, unknown>).omittedFiles).toBeUndefined();
    expect((result.structuredContent as Record<string, unknown>).omittedFindings).toBeUndefined();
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
    });
    expect((coverage.structuredContent as Record<string, unknown>).previous).toBeUndefined();
    expect(untested.structuredContent).toMatchObject({
      status: 'ok',
      classes: [
        {
          className: 'fixture.calculator.Calculator',
          sourceFile: 'calculator/src/main/kotlin/fixture/calculator/Calculator.kt',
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
    });
    expect((result.structuredContent as Record<string, unknown>).skipped).toBeUndefined();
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

    expect(calls).toEqual([
      [':calculator:test', '--tests', 'x.*', '--rerun-tasks', '--console=plain'],
    ]);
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

  it('filters test_conventions when module is passed', async () => {
    const connected = await connect();

    const result = await connected.callTool({
      name: 'test_conventions',
      arguments: { module: ':calculator' },
    });

    const content = result.content as { type: string; text: string }[];
    expect(result.isError).toBeFalsy();
    expect(content[0]?.text).toContain('Detected in :calculator: JUnit 5.');
    expect(content[0]?.text).toContain('## JUnit 5');
    expect(content[0]?.text).not.toContain('## MockK');
    expect(content[0]?.text).not.toContain('## Turbine');
  });

  it('guards tools/list size against unintended growth', async () => {
    const list = await (await connect()).listTools();
    const compactSize = JSON.stringify(list).length;

    // The pre-fix list was 15,842 chars compact; this corrected result is 15,851.
    expect(compactSize).toBeLessThanOrEqual(15_851);
  });

  it('guards default find_untested list output size under 3 kB on realistic long package names', async () => {
    const projectDir = await createTempDir('server-size-');
    const pkg = 'com.example.android.architecture.feature.sample.data';
    const pkgDir = pkg.replaceAll('.', '/');
    const files: Record<string, string> = {
      'settings.gradle.kts': 'include(":app")',
      'app/build.gradle.kts': 'plugins { id("com.android.application") }',
    };
    const classXmls: string[] = [];
    const sourceFileXmls: string[] = [];
    for (let index = 0; index < 20; index += 1) {
      const name = `SampleClass${index}`;
      files[`app/src/main/java/${pkgDir}/${name}.kt`] = `class ${name} {}`;
      classXmls.push(
        `<class name="${pkgDir}/${name}" sourcefilename="${name}.kt">` +
          `<method name="load" desc="()V"><counter type="LINE" missed="10" covered="0"/></method>` +
          `<counter type="BRANCH" missed="4" covered="2"/>` +
          `<counter type="LINE" missed="${20 - index}" covered="${index}"/>` +
          `</class>`,
      );
      sourceFileXmls.push(
        `<sourcefile name="${name}.kt"><line nr="10" mi="2" ci="0" mb="0" cb="0"/><line nr="11" mi="2" ci="0" mb="0" cb="0"/></sourcefile>`,
      );
    }
    await writeFiles(projectDir, files);
    const xml = `<report name="r"><package name="${pkgDir}">${classXmls.join('')}${sourceFileXmls.join('')}</package><counter type="BRANCH" missed="80" covered="40"/><counter type="LINE" missed="210" covered="190"/></report>`;
    const runGradle: GradleRunner = async () => {
      await writeFiles(projectDir, { 'app/build/reports/kover/reportDebug.xml': xml });
      return { exitCode: 0, timedOut: false, cancelled: false, output: '', durationMs: 100 };
    };
    const connected = await connect({ projectDir, runGradle });

    const result = await connected.callTool({
      name: 'find_untested',
      arguments: { module: ':app' },
    });
    await removeTempDir(projectDir);

    const content = result.content as { type: string; text: string }[];
    expect(content[0]?.text.length).toBeLessThan(3_000);
  });
});
