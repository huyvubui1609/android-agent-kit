import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { UserError } from '../src/errors.js';
import { createWrapperRunner, serialize, type GradleRunner } from '../src/gradle/runner.js';
import { createTempDir, removeTempDir, writeFiles } from './helpers/temp-project.js';

describe('createWrapperRunner', () => {
  let projectDir: string;

  beforeEach(async () => {
    projectDir = await createTempDir('runner-');
  });

  afterEach(async () => {
    await removeTempDir(projectDir);
  });

  it('rejects a project without a Gradle wrapper', async () => {
    const runGradle = createWrapperRunner(projectDir, {});

    await expect(runGradle(['tasks'], { timeoutMs: 1000 })).rejects.toThrow(
      'The project has no Gradle wrapper (gradle/wrapper/gradle-wrapper.jar is missing).',
    );
  });

  it('explains how to fix a missing JDK', async () => {
    await writeFiles(projectDir, { 'gradle/wrapper/gradle-wrapper.jar': '' });
    const runGradle = createWrapperRunner(projectDir, { JAVA_HOME: projectDir });

    const run = runGradle(['tasks'], { timeoutMs: 1000 });

    await expect(run).rejects.toThrow(UserError);
    await expect(run).rejects.toThrow(/Java was not found .* set JAVA_HOME/);
  });
});

describe('serialize', () => {
  it('runs one build at a time, in call order', async () => {
    const events: string[] = [];
    const slowThenFast: GradleRunner = async (args) => {
      const name = args[0] ?? '';
      events.push(`start ${name}`);
      await new Promise((resolve) => setTimeout(resolve, name === 'first' ? 30 : 0));
      events.push(`end ${name}`);
      return { exitCode: 0, timedOut: false, cancelled: false, output: name, durationMs: 0 };
    };
    const runGradle = serialize(slowThenFast);

    const results = await Promise.all([
      runGradle(['first'], { timeoutMs: 1000 }),
      runGradle(['second'], { timeoutMs: 1000 }),
    ]);

    expect(events).toEqual(['start first', 'end first', 'start second', 'end second']);
    expect(results.map((result) => result.output)).toEqual(['first', 'second']);
  });

  it('keeps running later builds after one build fails', async () => {
    let calls = 0;
    const failsOnce: GradleRunner = () => {
      calls += 1;
      return calls === 1
        ? Promise.reject(new Error('first build broke'))
        : Promise.resolve({
            exitCode: 0,
            timedOut: false,
            cancelled: false,
            output: '',
            durationMs: 0,
          });
    };
    const runGradle = serialize(failsOnce);

    await expect(runGradle([], { timeoutMs: 1000 })).rejects.toThrow('first build broke');
    await expect(runGradle([], { timeoutMs: 1000 })).resolves.toMatchObject({ exitCode: 0 });
  });
});
