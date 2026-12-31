import path from 'node:path';
import { pathToFileURL } from 'node:url';

const MAX_ERROR_LINES = 30;

function lines(output: string): string[] {
  return output.replaceAll('\r\n', '\n').split('\n');
}

/** True when Gradle reports that a test task ran and some of its tests failed. */
export function reportsFailingTests(output: string): boolean {
  return output.includes('There were failing tests');
}

/** True when Gradle reports that the `--tests` filter matched no test. */
export function reportsNoMatchingTests(output: string): boolean {
  return output.includes('No tests found for given includes');
}

/** True when Gradle reports that the requested task does not exist or is ambiguous. */
export function reportsMissingTask(output: string): boolean {
  return /Cannot locate tasks that match|Task '[^']+' not found in/.test(output);
}

/** Returns the last `count` non-empty lines of the output, joined with newlines. */
export function tailOf(output: string, count: number): string {
  return lines(output)
    .map((line) => line.trimEnd())
    .filter((line) => line !== '')
    .slice(-count)
    .join('\n');
}

/**
 * Picks the lines that explain why a build failed: Kotlin and Java compiler
 * errors, and Gradle's "What went wrong" section. Paths inside the project are
 * shortened to project-relative paths.
 */
export function extractBuildErrors(output: string, projectDir: string): string[] {
  const projectUrl = `${pathToFileURL(projectDir).href}/`;
  const projectPosix = `${projectDir.replaceAll('\\', '/')}/`;
  const errors: string[] = [];
  let inWhatWentWrong = false;

  for (const rawLine of lines(output)) {
    const line = rawLine.trimEnd();
    if (line.startsWith('* What went wrong:')) {
      inWhatWentWrong = true;
    } else if (line.startsWith('* ')) {
      inWhatWentWrong = false;
    } else if (inWhatWentWrong && line.trim() !== '') {
      errors.push(line.trim());
    } else if (/^e: /.test(line) || /\.java:\d+: error: /.test(line)) {
      errors.push(line);
    }
  }
  return [...new Set(errors)]
    .map((line) =>
      line
        .replaceAll(projectUrl, '')
        .replaceAll(projectPosix, '')
        .replaceAll(`${projectDir}${path.sep}`, ''),
    )
    .slice(0, MAX_ERROR_LINES);
}
