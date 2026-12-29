/**
 * Turns the call log of one evaluation run into its numbers, as JSON.
 *
 * Usage:
 *   node evals/summarize.ts --log <file.jsonl> [--project <dir>]
 *
 * With --project, the summary also counts the test files and `@Test` functions
 * that the run added to that repository, from `git status`.
 */
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { parseArgs, promisify } from 'node:util';
import { countTestFunctions, parseLog, summarizeRun } from './call-log.ts';

const run = promisify(execFile);

interface AddedTests {
  /** New or changed files under a test source set, relative to the repository. */
  files: string[];
  testFunctions: number;
}

/** Lists the test files that differ from the last commit, and counts their test functions. */
async function findAddedTests(projectDir: string): Promise<AddedTests> {
  const { stdout } = await run(
    'git',
    ['-C', projectDir, 'status', '--porcelain', '--untracked-files=all'],
    { maxBuffer: 16 * 1024 * 1024 },
  );
  const files = stdout
    .split('\n')
    .map((line) => line.slice(3).trim().replaceAll('"', ''))
    .filter((file) => /\/src\/test[^/]*\/.*\.(?:kt|java)$/.test(`/${file}`))
    .sort();

  let testFunctions = 0;
  for (const file of files) {
    testFunctions += countTestFunctions(await readFile(path.join(projectDir, file), 'utf8'));
  }
  return { files, testFunctions };
}

const { values } = parseArgs({
  options: { log: { type: 'string' }, project: { type: 'string' } },
});
if (values.log === undefined) {
  console.error('Usage: node evals/summarize.ts --log <file.jsonl> [--project <dir>]');
  process.exit(2);
}

const summary = summarizeRun(parseLog(await readFile(values.log, 'utf8')));
const addedTests =
  values.project === undefined ? null : await findAddedTests(path.resolve(values.project));
console.log(JSON.stringify({ ...summary, addedTests }, null, 2));
