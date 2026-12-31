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

/** True when Gradle reports that the requested task is ambiguous across build variants. */
export function reportsAmbiguousTask(output: string): boolean {
  return /is ambiguous in|as it is ambiguous|Candidates are:/i.test(output);
}

/** True when Gradle reports that the requested task does not exist. */
export function reportsMissingTask(output: string): boolean {
  return (
    /Cannot locate tasks that match|Task '[^']+' not found in/i.test(output) &&
    !reportsAmbiguousTask(output)
  );
}

/** Extracts candidate task names from Gradle's ambiguous-task message. */
export function extractTaskCandidates(output: string): string[] {
  const match = /Candidates are: ([^.]+)\./i.exec(output);
  if (!match || !match[1]) {
    return [];
  }
  const candidates: string[] = [];
  for (const m of match[1].matchAll(/'([^']+)'/g)) {
    if (m[1]) {
      candidates.push(m[1]);
    }
  }
  return candidates;
}

/** Extracts build variant names from candidate unit-test or Kover tasks. */
export function extractCandidateVariants(output: string): string[] {
  const candidates = extractTaskCandidates(output);
  const variants: string[] = [];
  for (const candidate of candidates) {
    const testMatch = /^test([A-Z][a-zA-Z0-9]*)UnitTest$/.exec(candidate);
    if (testMatch?.[1]) {
      variants.push(testMatch[1].charAt(0).toLowerCase() + testMatch[1].slice(1));
      continue;
    }
    const koverMatch = /^koverXmlReport([A-Z][a-zA-Z0-9]*)$/.exec(candidate);
    if (koverMatch?.[1]) {
      variants.push(koverMatch[1].charAt(0).toLowerCase() + koverMatch[1].slice(1));
      continue;
    }
  }
  return [...new Set(variants)];
}

/** Returns the last `count` non-empty lines of the output, joined with newlines. */
export function tailOf(output: string, count: number): string {
  return lines(output)
    .map((line) => line.trimEnd())
    .filter((line) => line !== '')
    .slice(-count)
    .join('\n');
}

/** True for a line in which the Kotlin or the Java compiler reports an error. */
export function isCompilerError(line: string): boolean {
  return /^e: /.test(line) || /\.java:\d+: error: /.test(line);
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
    } else if (isCompilerError(line)) {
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
