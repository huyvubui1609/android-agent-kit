/**
 * Turns the Gradle log of one control run into its numbers, as JSON.
 *
 * Usage:
 *   node evals/summarize-gradle.ts --log <file.jsonl> [--project <dir>] [--marks <marks.jsonl>]
 *
 * With --project, the summary also lists the files that the run changed in
 * that repository, from `git status`, counts the `@Test` functions in the test
 * files, and gives the first run of each test class that the run added. With
 * --marks, it also gives the seconds from the moment the agent started to the
 * end of its last call.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { parseArgs } from 'node:util';
import { parseGradleLog, summarizeGradleRun } from './gradle-log.ts';
import { findAddedTests, secondsFromStart } from './run-files.ts';

const { values } = parseArgs({
  options: { log: { type: 'string' }, project: { type: 'string' }, marks: { type: 'string' } },
});
if (values.log === undefined) {
  console.error(
    'Usage: node evals/summarize-gradle.ts --log <file.jsonl> [--project <dir>] [--marks <marks.jsonl>]',
  );
  process.exit(2);
}

const records = parseGradleLog(await readFile(values.log, 'utf8'));
const summary = summarizeGradleRun(records);
const marks = values.marks === undefined ? null : await readFile(values.marks, 'utf8');
const addedTests =
  values.project === undefined ? null : await findAddedTests(path.resolve(values.project));

// A test class is matched to its file by its simple name, which Kotlin and Java share with the file.
const addedClasses = new Set(
  addedTests?.files.map((file) => path.basename(file).replace(/\.(?:kt|java)$/, '')),
);
const isAdded = (suiteName: string): boolean =>
  addedClasses.has(suiteName.slice(suiteName.lastIndexOf('.') + 1));

console.log(
  JSON.stringify(
    {
      ...summary,
      secondsFromStart: secondsFromStart(marks, records),
      addedTests,
      firstRunsOfAddedClasses:
        addedTests === null ? null : summary.firstRuns.filter((suite) => isAdded(suite.name)),
      lastRunsOfAddedClasses:
        addedTests === null ? null : summary.lastRuns.filter((suite) => isAdded(suite.name)),
    },
    null,
    2,
  ),
);
