import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { percentOf, type Counter } from '../gradle/coverage-report.js';
import {
  runKoverReport,
  type CoverageInput,
  type CoverageStatus,
  type KoverContext,
  type KoverSource,
} from '../gradle/kover.js';

export interface CounterSummary extends Counter {
  /** Covered share in percent, with one decimal. Null when there is nothing to cover. */
  percent: number | null;
}

export interface CoverageSummary {
  lines: CounterSummary;
  branches: CounterSummary;
}

export interface CoverageDelta {
  /** Change of line coverage in percentage points. Null when either value is unknown. */
  linePercent: number | null;
  /** Change of branch coverage in percentage points. Null when either value is unknown. */
  branchPercent: number | null;
  coveredLines: number;
  coveredBranches: number;
}

export interface CoverageDeltaResult {
  task: string;
  status: CoverageStatus;
  detail: string;
  durationSeconds: number;
  koverSource: KoverSource | null;
  coverage: CoverageSummary | null;
  /** The measurement of the previous successful call for the same task, or null on the first call. */
  previous: (CoverageSummary & { measuredAt: string }) | null;
  delta: CoverageDelta | null;
  buildErrors: string[];
  outputTail: string;
}

interface Baseline {
  measuredAt: string;
  lines: Counter;
  branches: Counter;
}

export function summarize(lines: Counter, branches: Counter): CoverageSummary {
  return {
    lines: { ...lines, percent: percentOf(lines) },
    branches: { ...branches, percent: percentOf(branches) },
  };
}

function isCounter(value: unknown): value is Counter {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as Counter).covered === 'number' &&
    typeof (value as Counter).missed === 'number'
  );
}

async function readBaseline(file: string): Promise<Baseline | null> {
  try {
    const parsed: unknown = JSON.parse(await readFile(file, 'utf8'));
    if (typeof parsed !== 'object' || parsed === null) {
      return null;
    }
    const { measuredAt, lines, branches } = parsed as Partial<Baseline>;
    return typeof measuredAt === 'string' && isCounter(lines) && isCounter(branches)
      ? { measuredAt, lines, branches }
      : null;
  } catch {
    return null;
  }
}

function difference(current: number | null, previous: number | null): number | null {
  return current === null || previous === null ? null : Math.round((current - previous) * 10) / 10;
}

/**
 * Measures the line and branch coverage of one module, and the change since
 * the previous successful call for the same task.
 *
 * The previous measurement is kept in the module's `build/android-test-mcp/`
 * directory, so it survives a restart of the server and is removed by
 * `gradle clean`.
 *
 * @param now clock, replaceable in tests
 * @throws UserError when the input is invalid or the module does not exist
 */
export async function coverageDelta(
  context: KoverContext,
  input: CoverageInput,
  now: () => Date = () => new Date(),
): Promise<CoverageDeltaResult> {
  const outcome = await runKoverReport(context, input);
  const { report, moduleDir, ...shared } = outcome;
  if (report === null) {
    return { ...shared, coverage: null, previous: null, delta: null };
  }

  const baselineFile = path.join(
    context.projectDir,
    moduleDir,
    'build',
    'android-test-mcp',
    `coverage-${outcome.task.slice(outcome.task.lastIndexOf(':') + 1)}.json`,
  );
  const baseline = await readBaseline(baselineFile);
  const coverage = summarize(report.lines, report.branches);
  const previous = baseline === null ? null : summarize(baseline.lines, baseline.branches);

  const next: Baseline = {
    measuredAt: now().toISOString(),
    lines: report.lines,
    branches: report.branches,
  };
  await mkdir(path.dirname(baselineFile), { recursive: true });
  await writeFile(baselineFile, `${JSON.stringify(next, null, 2)}\n`);

  return {
    ...shared,
    coverage,
    previous:
      previous === null || baseline === null
        ? null
        : { ...previous, measuredAt: baseline.measuredAt },
    delta:
      previous === null
        ? null
        : {
            linePercent: difference(coverage.lines.percent, previous.lines.percent),
            branchPercent: difference(coverage.branches.percent, previous.branches.percent),
            coveredLines: coverage.lines.covered - previous.lines.covered,
            coveredBranches: coverage.branches.covered - previous.branches.covered,
          },
  };
}
