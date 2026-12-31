/**
 * Turns the call log of one evaluation run into its numbers, as JSON.
 *
 * Usage:
 *   node evals/summarize.ts --log <file.jsonl> [--project <dir>] [--marks <marks.jsonl>]
 *
 * With --project, the summary also lists the files that the run changed in
 * that repository, from `git status`, and counts the `@Test` functions in the
 * test files. With --marks, it also gives the seconds from the moment the
 * agent started to the end of its last call.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { parseArgs } from 'node:util';
import { parseLog, summarizeRun } from './call-log.ts';
import { findAddedTests, secondsFromStart } from './run-files.ts';

const { values } = parseArgs({
  options: { log: { type: 'string' }, project: { type: 'string' }, marks: { type: 'string' } },
});
if (values.log === undefined) {
  console.error(
    'Usage: node evals/summarize.ts --log <file.jsonl> [--project <dir>] [--marks <marks.jsonl>]',
  );
  process.exit(2);
}

const records = parseLog(await readFile(values.log, 'utf8'));
const marks = values.marks === undefined ? null : await readFile(values.marks, 'utf8');
const addedTests =
  values.project === undefined ? null : await findAddedTests(path.resolve(values.project));
console.log(
  JSON.stringify(
    { ...summarizeRun(records), secondsFromStart: secondsFromStart(marks, records), addedTests },
    null,
    2,
  ),
);
