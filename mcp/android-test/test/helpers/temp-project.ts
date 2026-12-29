import { cp, mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const FIXTURES_DIR = fileURLToPath(new URL('../../fixtures/', import.meta.url));

const BUILD_OUTPUT = new Set(['build', '.gradle', '.kotlin']);

/** Creates an empty temporary directory and returns its real path. */
export async function createTempDir(prefix: string): Promise<string> {
  return realpath(await mkdtemp(path.join(tmpdir(), prefix)));
}

/** Writes files, given as a map from relative path to content, under `rootDir`. */
export async function writeFiles(rootDir: string, files: Record<string, string>): Promise<void> {
  for (const [relativePath, content] of Object.entries(files)) {
    const file = path.join(rootDir, relativePath);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, content);
  }
}

/** Copies a fixture project, without build output, into a new temporary directory. */
export async function copyFixture(name: string): Promise<string> {
  const target = await createTempDir(`${name}-`);
  await cp(path.join(FIXTURES_DIR, name), target, {
    recursive: true,
    filter: (source) => !BUILD_OUTPUT.has(path.basename(source)),
  });
  return target;
}

/**
 * Removes a temporary directory. A Gradle daemon can keep files open for a
 * moment after a build, so a failure to delete is ignored.
 */
export async function removeTempDir(directory: string): Promise<void> {
  await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(
    () => undefined,
  );
}
