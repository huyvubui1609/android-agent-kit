/**
 * Runs Gradle in a project for the agent of a control run, shows Gradle's
 * output unchanged, and appends a record of the call to a log file.
 *
 * A control run measures an agent without the kit. This command gives that
 * agent nothing but Gradle: it adds no parsing and no advice. It exists so
 * that the harness, and not the agent, counts the calls and reads the test
 * results.
 *
 * This file and the files it imports use only Node.js, so they can be copied
 * to a directory outside the kit.
 *
 * Usage:
 *   node gradle-call.ts --project <dir> --log <file.jsonl> -- <gradle arguments>
 *
 * Example:
 *   node gradle-call.ts --project ../app --log run.jsonl -- :core:data:testDebugUnitTest --tests com.example.FooTest
 */
import { spawn } from 'node:child_process';
import { appendFile, mkdir, readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { parseArgs } from 'node:util';
import { environmentWithAndroidSdk } from './android-sdk.ts';
import {
  findFailedTasks,
  parseSuiteReport,
  type GradleCallRecord,
  type SuiteResult,
} from './gradle-log.ts';

const WRAPPER_MAIN = 'org.gradle.wrapper.GradleWrapperMain';
const SKIPPED_DIRECTORIES = new Set(['.git', '.gradle', '.kotlin', 'node_modules', 'src']);
/** Stopping the daemons would also stop builds of other projects on the machine. */
const REFUSED_ARGUMENTS = new Set(['--stop']);

/** Lists the `build/test-results` directories of the project and of its modules. */
async function findResultDirectories(directory: string, depth = 0): Promise<string[]> {
  const found: string[] = [];
  const entries = await readdir(directory, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    if (!entry.isDirectory() || SKIPPED_DIRECTORIES.has(entry.name)) {
      continue;
    }
    const child = path.join(directory, entry.name);
    if (entry.name === 'build') {
      found.push(path.join(child, 'test-results'));
    } else if (depth < 6) {
      found.push(...(await findResultDirectories(child, depth + 1)));
    }
  }
  return found;
}

/** Reads the JUnit XML reports under the directory that were written at or after `since`. */
async function readFreshSuites(directory: string, since: number): Promise<SuiteResult[]> {
  const suites: SuiteResult[] = [];
  const entries = await readdir(directory, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      suites.push(...(await readFreshSuites(file, since)));
    } else if (/^TEST-.*\.xml$/.test(entry.name) && (await stat(file)).mtimeMs >= since) {
      const suite = parseSuiteReport(await readFile(file, 'utf8'));
      if (suite !== null) {
        suites.push(suite);
      }
    }
  }
  return suites;
}

function runGradle(
  projectDir: string,
  gradleArguments: readonly string[],
  env: Record<string, string>,
): Promise<{ exitCode: number | null; output: string }> {
  const javaHome = env.JAVA_HOME;
  const java =
    javaHome === undefined || javaHome === ''
      ? 'java'
      : path.join(javaHome, 'bin', process.platform === 'win32' ? 'java.exe' : 'java');
  // The same start as the `gradlew` scripts, without a shell.
  const child = spawn(
    java,
    [
      '-Xmx64m',
      '-Xms64m',
      '-Dorg.gradle.appname=gradlew',
      '-classpath',
      path.join(projectDir, 'gradle', 'wrapper', 'gradle-wrapper.jar'),
      WRAPPER_MAIN,
      ...gradleArguments,
    ],
    { cwd: projectDir, env, shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  let output = '';
  child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
    output += chunk;
    process.stdout.write(chunk);
  });
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
    output += chunk;
    process.stderr.write(chunk);
  });
  return new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (exitCode) => {
      resolve({ exitCode, output });
    });
  });
}

const { values, positionals } = parseArgs({
  options: { project: { type: 'string' }, log: { type: 'string' } },
  allowPositionals: true,
});
if (values.project === undefined || values.log === undefined || positionals.length === 0) {
  console.error(
    'Usage: node gradle-call.ts --project <dir> --log <file.jsonl> -- <gradle arguments>',
  );
  process.exit(2);
}
const refused = positionals.find((argument) => REFUSED_ARGUMENTS.has(argument));
if (refused !== undefined) {
  console.error(`"${refused}" is not allowed here, because it affects other builds.`);
  process.exit(2);
}
const projectDir = path.resolve(values.project);
const logFile = path.resolve(values.log);

const startedAt = new Date();
const { exitCode, output } = await runGradle(
  projectDir,
  positionals,
  await environmentWithAndroidSdk(),
);
const durationMs = Date.now() - startedAt.getTime();

// File times can be coarser than the clock, so allow reports from the second before the start.
const since = startedAt.getTime() - 1000;
const suites: SuiteResult[] = [];
for (const directory of await findResultDirectories(projectDir)) {
  suites.push(...(await readFreshSuites(directory, since)));
}
suites.sort((a, b) => a.name.localeCompare(b.name));

const record: GradleCallRecord = {
  startedAt: startedAt.toISOString(),
  durationMs,
  arguments: positionals,
  exitCode,
  outputChars: output.length,
  failedTasks: findFailedTasks(output),
  suites,
};
await mkdir(path.dirname(logFile), { recursive: true });
await appendFile(logFile, `${JSON.stringify(record)}\n`);
process.exitCode = exitCode ?? 1;
