import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { KoverContext } from '../src/gradle/kover.js';
import type { GradleRunner } from '../src/gradle/runner.js';
import { coverageDelta } from '../src/tools/coverage-delta.js';
import { scriptedGradle } from './helpers/fake-gradle.js';
import { createTempDir, removeTempDir, writeFiles } from './helpers/temp-project.js';

const JVM_REPORT = await readFile(new URL('./data/kover-jvm.xml', import.meta.url), 'utf8');

/** A report with the given line and branch totals and no classes. */
function report(lines: [number, number], branches: [number, number]): string {
  return `<report name="r">
    <counter type="BRANCH" missed="${branches[1]}" covered="${branches[0]}"/>
    <counter type="LINE" missed="${lines[1]}" covered="${lines[0]}"/>
  </report>`;
}

describe('coverageDelta', () => {
  let projectDir: string;
  const reportFile = 'core/build/reports/kover/report.xml';
  const baselineFile = 'core/build/android-test-mcp/coverage-koverXmlReport.json';

  function context(runGradle: GradleRunner): KoverContext {
    return { projectDir, runGradle, modulesWithoutKover: new Set() };
  }

  function gradleWriting(xml: string): GradleRunner {
    return scriptedGradle({ before: () => writeFiles(projectDir, { [reportFile]: xml }) })
      .runGradle;
  }

  beforeEach(async () => {
    projectDir = await createTempDir('coverage-');
    await writeFiles(projectDir, {
      'settings.gradle.kts': 'include(":core")',
      'core/build.gradle.kts': 'plugins { kotlin("jvm") }',
    });
  });

  afterEach(async () => {
    await removeTempDir(projectDir);
  });

  it('returns the coverage without a delta on the first call, and records it', async () => {
    const result = await coverageDelta(
      context(gradleWriting(JVM_REPORT)),
      { module: ':core' },
      () => new Date('2026-01-02T03:04:05.000Z'),
    );

    expect(result).toEqual({
      task: ':core:koverXmlReport',
      status: 'ok',
      detail: "Measured with the project's own Kover plugin.",
      durationSeconds: 1,
      koverSource: 'project',
      coverage: {
        lines: { covered: 4, missed: 4, percent: 50 },
        branches: { covered: 2, missed: 4, percent: 33.3 },
      },
      previous: null,
      delta: null,
      buildErrors: [],
      outputTail: '',
    });
    expect(JSON.parse(await readFile(path.join(projectDir, baselineFile), 'utf8'))).toEqual({
      measuredAt: '2026-01-02T03:04:05.000Z',
      lines: { covered: 4, missed: 4 },
      branches: { covered: 2, missed: 4 },
    });
  });

  it('returns the change since the previous call', async () => {
    await coverageDelta(
      context(gradleWriting(report([4, 4], [2, 4]))),
      { module: ':core' },
      () => new Date('2026-01-02T03:04:05.000Z'),
    );

    const result = await coverageDelta(context(gradleWriting(report([7, 1], [5, 1]))), {
      module: ':core',
    });

    expect(result.coverage).toEqual({
      lines: { covered: 7, missed: 1, percent: 87.5 },
      branches: { covered: 5, missed: 1, percent: 83.3 },
    });
    expect(result.previous).toEqual({
      lines: { covered: 4, missed: 4, percent: 50 },
      branches: { covered: 2, missed: 4, percent: 33.3 },
      measuredAt: '2026-01-02T03:04:05.000Z',
    });
    expect(result.delta).toEqual({
      linePercent: 37.5,
      branchPercent: 50,
      coveredLines: 3,
      coveredBranches: 3,
    });
  });

  it('reports a drop in coverage as a negative delta', async () => {
    await coverageDelta(context(gradleWriting(report([8, 2], [0, 0]))), { module: ':core' });

    const result = await coverageDelta(context(gradleWriting(report([8, 8], [0, 0]))), {
      module: ':core',
    });

    expect(result.delta).toEqual({
      linePercent: -30,
      branchPercent: null,
      coveredLines: 0,
      coveredBranches: 0,
    });
  });

  it('keeps the earlier measurement when a later call fails', async () => {
    await coverageDelta(
      context(gradleWriting(report([4, 4], [2, 4]))),
      { module: ':core' },
      () => new Date('2026-01-02T03:04:05.000Z'),
    );
    const failing = scriptedGradle({
      exitCode: 1,
      output: '> There were failing tests.',
    }).runGradle;

    const failed = await coverageDelta(context(failing), { module: ':core' });
    const after = await coverageDelta(context(gradleWriting(report([6, 2], [2, 4]))), {
      module: ':core',
    });

    expect(failed).toMatchObject({
      status: 'tests_failed',
      coverage: null,
      previous: null,
      delta: null,
    });
    expect(after.previous?.measuredAt).toBe('2026-01-02T03:04:05.000Z');
    expect(after.delta?.coveredLines).toBe(2);
  });

  it('ignores a record that is not valid', async () => {
    await writeFiles(projectDir, { [baselineFile]: '{"measuredAt": 5}' });

    const result = await coverageDelta(context(gradleWriting(JVM_REPORT)), { module: ':core' });

    expect(result).toMatchObject({ status: 'ok', previous: null, delta: null });
  });
});
