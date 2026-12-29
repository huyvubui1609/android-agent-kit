import { readFile } from 'node:fs/promises';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { UserError } from '../src/errors.js';
import {
  koverVariantSuffix,
  lacksKover,
  runKoverReport,
  type KoverContext,
} from '../src/gradle/kover.js';
import type { GradleRunner } from '../src/gradle/runner.js';
import { MISSING_KOVER_TASK, scriptedGradle } from './helpers/fake-gradle.js';
import { createTempDir, removeTempDir, writeFiles } from './helpers/temp-project.js';

const ANDROID_REPORT = await readFile(new URL('./data/kover-android.xml', import.meta.url), 'utf8');
const JVM_REPORT = await readFile(new URL('./data/kover-jvm.xml', import.meta.url), 'utf8');

describe('koverVariantSuffix', () => {
  it('uses the debug variant for an Android module without a variant', () => {
    expect(koverVariantSuffix('android', undefined)).toBe('Debug');
  });

  it('uses no suffix for JVM and unknown modules without a variant', () => {
    expect(koverVariantSuffix('jvm', undefined)).toBe('');
    expect(koverVariantSuffix('unknown', undefined)).toBe('');
  });

  it('capitalizes the variant that the caller gives', () => {
    expect(koverVariantSuffix('android', 'demoDebug')).toBe('DemoDebug');
    expect(koverVariantSuffix('jvm', 'release')).toBe('Release');
  });
});

describe('lacksKover', () => {
  it('is true when the Kover task is not found and Gradle offers no Kover task', () => {
    expect(lacksKover(MISSING_KOVER_TASK)).toBe(true);
  });

  it('is false when the task is ambiguous, because the candidates are Kover tasks', () => {
    expect(
      lacksKover(
        "task 'koverXmlReportDebug' is ambiguous in project ':app'. Candidates are: 'koverXmlReportDemoDebug', 'koverXmlReportFullDebug'.",
      ),
    ).toBe(false);
  });

  it('is false when Gradle suggests another Kover task', () => {
    expect(
      lacksKover(
        "task 'koverXmlReportDebug' not found in project ':core'. Some candidates are: 'koverXmlReport'.",
      ),
    ).toBe(false);
  });

  it('is false for a build that failed for another reason', () => {
    expect(lacksKover('e: Foo.kt:1:1 Unresolved reference')).toBe(false);
  });
});

describe('runKoverReport', () => {
  let projectDir: string;

  function context(runGradle: GradleRunner): KoverContext {
    return { projectDir, runGradle, modulesWithoutKover: new Set() };
  }

  beforeEach(async () => {
    projectDir = await createTempDir('kover-');
    await writeFiles(projectDir, {
      'settings.gradle.kts': 'include(":app", ":core")',
      'app/build.gradle.kts': 'plugins { id("com.android.application") }',
      'core/build.gradle.kts': 'plugins { kotlin("jvm") }',
    });
  });

  afterEach(async () => {
    await removeTempDir(projectDir);
  });

  it("uses the project's own Kover plugin when the task exists", async () => {
    const { runGradle, calls } = scriptedGradle({
      before: () => writeFiles(projectDir, { 'core/build/reports/kover/report.xml': JVM_REPORT }),
    });

    const outcome = await runKoverReport(context(runGradle), { module: ':core' });

    expect(calls).toEqual([
      { args: [':core:koverXmlReport', '--console=plain'], options: { timeoutMs: 900_000 } },
    ]);
    expect(outcome).toMatchObject({
      task: ':core:koverXmlReport',
      status: 'ok',
      detail: "Measured with the project's own Kover plugin.",
      koverSource: 'project',
      moduleDir: 'core',
      durationSeconds: 1,
      buildErrors: [],
      outputTail: '',
    });
    expect(outcome.report?.lines).toEqual({ covered: 4, missed: 4 });
  });

  it('repeats the build with the init script when the module does not apply Kover', async () => {
    const { runGradle, calls } = scriptedGradle(
      { exitCode: 1, output: MISSING_KOVER_TASK },
      {
        before: () =>
          writeFiles(projectDir, { 'app/build/reports/kover/reportDebug.xml': ANDROID_REPORT }),
      },
    );

    const outcome = await runKoverReport(context(runGradle), { module: ':app' });

    const [first, second] = calls.map((call) => call.args);
    expect(first).toEqual([':app:koverXmlReportDebug', '--console=plain']);
    expect(second).toHaveLength(5);
    expect(second?.[2]).toMatch(/resources[\\/]kover\.init\.gradle$/);
    expect(second?.filter((_, index) => index !== 2)).toEqual([
      ':app:koverXmlReportDebug',
      '--init-script',
      '-PandroidTestMcp.koverModule=:app',
      '--console=plain',
    ]);
    expect(outcome).toMatchObject({ status: 'ok', koverSource: 'injected', durationSeconds: 2 });
    expect(outcome.detail).toContain('applied Kover 0.9.11 for this build only');
  });

  it('goes straight to the init script once a module is known to lack Kover', async () => {
    const shared = context(
      scriptedGradle(
        { exitCode: 1, output: MISSING_KOVER_TASK },
        {
          before: () =>
            writeFiles(projectDir, { 'app/build/reports/kover/reportDebug.xml': ANDROID_REPORT }),
        },
      ).runGradle,
    );
    await runKoverReport(shared, { module: ':app' });
    const second = scriptedGradle({});

    await runKoverReport({ ...shared, runGradle: second.runGradle }, { module: ':app' });

    expect(second.calls).toHaveLength(1);
    expect(second.calls[0]?.args).toContain('--init-script');
  });

  it('uses the variant in the task and in the report file name', async () => {
    const { runGradle, calls } = scriptedGradle({
      before: () =>
        writeFiles(projectDir, { 'app/build/reports/kover/reportDemoDebug.xml': ANDROID_REPORT }),
    });

    const outcome = await runKoverReport(context(runGradle), {
      module: ':app',
      variant: 'demoDebug',
      timeoutSeconds: 60,
    });

    expect(calls[0]).toEqual({
      args: [':app:koverXmlReportDemoDebug', '--console=plain'],
      options: { timeoutMs: 60_000 },
    });
    expect(outcome.status).toBe('ok');
  });

  it('does not add a second Kover plugin when the task is ambiguous', async () => {
    const { runGradle, calls } = scriptedGradle({
      exitCode: 1,
      output:
        "* What went wrong:\nCannot locate tasks that match ':app:koverXmlReportDebug' as task 'koverXmlReportDebug' is ambiguous in project ':app'. Candidates are: 'koverXmlReportDemoDebug', 'koverXmlReportFullDebug'.\n\n* Try:\n",
    });

    const outcome = await runKoverReport(context(runGradle), { module: ':app' });

    expect(calls).toHaveLength(1);
    expect(outcome).toMatchObject({ status: 'build_failed', koverSource: null, report: null });
    expect(outcome.detail).toContain('needs the full variant');
    expect(outcome.buildErrors.join('\n')).toContain("'koverXmlReportDemoDebug'");
  });

  it('reports tests_failed when a test fails, because Kover then writes no report', async () => {
    const { runGradle } = scriptedGradle({
      exitCode: 1,
      output:
        "* What went wrong:\nExecution failed for task ':core:test'.\n> There were failing tests.\n\n* Try:\n",
    });

    const outcome = await runKoverReport(context(runGradle), { module: ':core' });

    expect(outcome).toMatchObject({ status: 'tests_failed', report: null, koverSource: null });
    expect(outcome.detail).toContain('Call run_tests');
  });

  it('reports build_failed with the compiler errors', async () => {
    const { runGradle } = scriptedGradle({
      exitCode: 1,
      output: "e: Foo.kt:1:1 Unresolved reference 'x'.\n",
    });

    const outcome = await runKoverReport(context(runGradle), { module: ':core' });

    expect(outcome).toMatchObject({
      status: 'build_failed',
      buildErrors: ["e: Foo.kt:1:1 Unresolved reference 'x'."],
    });
  });

  it('reports build_failed when Gradle succeeds without writing the report', async () => {
    const { runGradle } = scriptedGradle({});

    const outcome = await runKoverReport(context(runGradle), { module: ':core' });

    expect(outcome.status).toBe('build_failed');
    expect(outcome.detail).toContain('core/build/reports/kover/report.xml was not written');
  });

  it('reports a timeout and a cancelled run', async () => {
    const timedOut = scriptedGradle({ exitCode: null, timedOut: true });
    const cancelled = scriptedGradle({ exitCode: null, cancelled: true });

    expect((await runKoverReport(context(timedOut.runGradle), { module: ':core' })).status).toBe(
      'timed_out',
    );
    expect((await runKoverReport(context(cancelled.runGradle), { module: ':core' })).status).toBe(
      'cancelled',
    );
  });

  it.each([
    ['an unknown module', { module: ':missing' }],
    ['a module that is not a Gradle path', { module: '../outside' }],
    ['a variant with punctuation', { module: ':app', variant: 'debug;x' }],
  ])('rejects %s, without starting Gradle', async (_name, input) => {
    const { runGradle, calls } = scriptedGradle({});

    await expect(runKoverReport(context(runGradle), input)).rejects.toThrow(UserError);
    expect(calls).toEqual([]);
  });
});
