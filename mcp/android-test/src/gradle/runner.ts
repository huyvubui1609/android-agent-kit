import { spawn } from 'node:child_process';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { UserError } from '../errors.js';

export interface GradleRunOptions {
  /** The run is stopped and reported as timed out after this many milliseconds. */
  timeoutMs: number;
  /** Aborting the signal stops the run and reports it as cancelled. */
  signal?: AbortSignal;
}

export interface GradleRunResult {
  /** Exit code of Gradle, or null when the process was stopped. */
  exitCode: number | null;
  timedOut: boolean;
  cancelled: boolean;
  /** Standard output and standard error, interleaved. Only the end is kept for long output. */
  output: string;
  durationMs: number;
}

/** Runs Gradle in the project with the given arguments. */
export type GradleRunner = (
  args: readonly string[],
  options: GradleRunOptions,
) => Promise<GradleRunResult>;

const WRAPPER_JAR = path.join('gradle', 'wrapper', 'gradle-wrapper.jar');
const WRAPPER_MAIN = 'org.gradle.wrapper.GradleWrapperMain';
const MAX_OUTPUT_CHARS = 400_000;

function javaExecutable(env: NodeJS.ProcessEnv): string {
  const javaHome = env.JAVA_HOME;
  if (javaHome === undefined || javaHome === '') {
    return 'java';
  }
  return path.join(javaHome, 'bin', process.platform === 'win32' ? 'java.exe' : 'java');
}

/**
 * Creates a runner that starts the project's Gradle wrapper.
 *
 * The wrapper JAR is started with `java` directly, which is what the `gradlew`
 * scripts do. No shell is involved, so an argument can never be read as a
 * command, on any platform.
 *
 * @param projectDir root of the Gradle project
 * @param env environment for the Gradle process; `JAVA_HOME` selects the JDK
 */
export function createWrapperRunner(projectDir: string, env: NodeJS.ProcessEnv): GradleRunner {
  return async (args, { timeoutMs, signal }) => {
    const wrapperJar = path.join(projectDir, WRAPPER_JAR);
    if (!((await stat(wrapperJar).catch(() => null))?.isFile() ?? false)) {
      throw new UserError(
        `The project has no Gradle wrapper (${WRAPPER_JAR.split(path.sep).join('/')} is missing). Generate it with "gradle wrapper".`,
      );
    }
    const java = javaExecutable(env);
    const startedAt = Date.now();

    return new Promise<GradleRunResult>((resolve, reject) => {
      const child = spawn(
        java,
        [
          '-Xmx64m',
          '-Xms64m',
          '-Dorg.gradle.appname=gradlew',
          '-classpath',
          wrapperJar,
          WRAPPER_MAIN,
          ...args,
        ],
        {
          cwd: projectDir,
          env,
          shell: false,
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'pipe'],
        },
      );

      let output = '';
      const append = (chunk: string): void => {
        output += chunk;
        if (output.length > MAX_OUTPUT_CHARS * 2) {
          output = output.slice(-MAX_OUTPUT_CHARS);
        }
      };
      child.stdout.setEncoding('utf8').on('data', append);
      child.stderr.setEncoding('utf8').on('data', append);

      let timedOut = false;
      let cancelled = false;
      const timer = setTimeout(() => {
        timedOut = true;
        child.kill();
      }, timeoutMs);
      const onAbort = (): void => {
        cancelled = true;
        child.kill();
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      if (signal?.aborted === true) {
        onAbort();
      }
      const cleanUp = (): void => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
      };

      child.on('error', (error: NodeJS.ErrnoException) => {
        cleanUp();
        reject(
          error.code === 'ENOENT'
            ? new UserError(
                `Java was not found (tried "${java}"). Install a JDK and set JAVA_HOME in the environment of the MCP server.`,
              )
            : error,
        );
      });
      child.on('close', (exitCode) => {
        cleanUp();
        resolve({
          exitCode: timedOut || cancelled ? null : exitCode,
          timedOut,
          cancelled,
          output: output.slice(-MAX_OUTPUT_CHARS),
          durationMs: Date.now() - startedAt,
        });
      });
    });
  };
}

/**
 * Wraps a runner so that only one Gradle build runs at a time. Later calls wait
 * for earlier ones, because parallel builds of one project block each other.
 */
export function serialize(runner: GradleRunner): GradleRunner {
  let last: Promise<unknown> = Promise.resolve();
  return (args, options) => {
    const run = last.then(() => runner(args, options));
    last = run.catch(() => undefined);
    return run;
  };
}
