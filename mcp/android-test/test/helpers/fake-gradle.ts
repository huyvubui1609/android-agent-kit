import type { GradleRunOptions, GradleRunResult, GradleRunner } from '../../src/gradle/runner.js';

export interface GradleCall {
  args: readonly string[];
  options: GradleRunOptions;
}

type Step = Partial<GradleRunResult> & { before?: () => Promise<void> };

export const MISSING_KOVER_TASK =
  "Cannot locate tasks that match ':app:koverXmlReportDebug' as task 'koverXmlReportDebug' not found in project ':app'.";

/**
 * A Gradle stand-in that records its calls. Each call consumes the next step:
 * it runs the step's `before` action, which can write the files a real build
 * would write, and returns the step's result. The last step repeats.
 */
export function scriptedGradle(...steps: Step[]): { runGradle: GradleRunner; calls: GradleCall[] } {
  const calls: GradleCall[] = [];
  const runGradle: GradleRunner = async (args, options) => {
    const step = steps[Math.min(calls.length, steps.length - 1)] ?? {};
    calls.push({ args, options });
    const { before, ...result } = step;
    await before?.();
    return {
      exitCode: 0,
      timedOut: false,
      cancelled: false,
      output: '',
      durationMs: 1000,
      ...result,
    };
  };
  return { runGradle, calls };
}
