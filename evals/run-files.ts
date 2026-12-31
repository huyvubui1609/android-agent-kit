/**
 * What the summaries read besides the call log: the files that a run changed
 * in the repository under test, and the moment the agent started.
 */
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { countTestFunctions } from './call-log.ts';

const run = promisify(execFile);

export interface AddedTests {
  /** New or changed files under a test source set, relative to the repository. */
  files: string[];
  testFunctions: number;
  /** New or changed files anywhere else. A run that follows its brief has none. */
  otherChangedFiles: string[];
}

/** Lists the files that differ from the last commit, and counts the test functions in the test files. */
export async function findAddedTests(projectDir: string): Promise<AddedTests> {
  const { stdout } = await run(
    'git',
    ['-C', projectDir, 'status', '--porcelain', '--untracked-files=all'],
    { maxBuffer: 16 * 1024 * 1024 },
  );
  const changed = stdout
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => line.slice(3).trim().replaceAll('"', ''))
    .sort();
  const isTestFile = (file: string): boolean =>
    /\/src\/test[^/]*\/.*\.(?:kt|java)$/.test(`/${file}`);
  const files = changed.filter(isTestFile);

  let testFunctions = 0;
  for (const file of files) {
    testFunctions += countTestFunctions(await readFile(path.join(projectDir, file), 'utf8'));
  }
  return {
    files,
    testFunctions,
    otherChangedFiles: changed.filter((file) => !isTestFile(file)),
  };
}

/**
 * Returns the time of the first `start` mark that `mark.ts` wrote to the file,
 * in milliseconds since the epoch, or null when there is none.
 */
export function findStartMark(marksText: string): number | null {
  for (const line of marksText.split('\n')) {
    if (line.trim() === '') {
      continue;
    }
    const { mark, at } = JSON.parse(line) as { mark?: unknown; at?: unknown };
    if (mark === 'start' && typeof at === 'string') {
      return Date.parse(at);
    }
  }
  return null;
}

/** Seconds from the start mark to the end of the last call, or null without a mark or a call. */
export function secondsFromStart(
  marksText: string | null,
  calls: readonly { startedAt: string; durationMs: number }[],
): number | null {
  const start = marksText === null ? null : findStartMark(marksText);
  const last = calls[calls.length - 1];
  if (start === null || last === undefined) {
    return null;
  }
  return Math.round((Date.parse(last.startedAt) + last.durationMs - start) / 1000);
}
