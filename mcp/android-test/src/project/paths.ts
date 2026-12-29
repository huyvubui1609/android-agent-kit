import { realpath } from 'node:fs/promises';
import path from 'node:path';
import { UserError } from '../errors.js';

function isInside(root: string, target: string): boolean {
  const relative = path.relative(root, target);
  return (
    relative === '' ||
    (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
  );
}

/** Resolves symlinks in the longest prefix of `target` that exists on disk. */
async function realpathOfExistingPrefix(target: string): Promise<string> {
  const missing: string[] = [];
  let current = target;
  for (;;) {
    try {
      return path.join(await realpath(current), ...missing.reverse());
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw error;
      }
      const parent = path.dirname(current);
      if (parent === current) {
        return target;
      }
      missing.push(path.basename(current));
      current = parent;
    }
  }
}

/**
 * Resolves `candidate` against the project directory and guarantees that the
 * result stays inside it, both as written and after symlinks are followed.
 *
 * @param projectDir root of the project
 * @param candidate path relative to the project directory
 * @returns the absolute path
 * @throws UserError when the path leaves the project directory
 */
export async function resolveInsideProject(projectDir: string, candidate: string): Promise<string> {
  const root = await realpath(projectDir);
  const resolved = path.resolve(root, candidate);
  if (!isInside(root, resolved) || !isInside(root, await realpathOfExistingPrefix(resolved))) {
    throw new UserError(`The path "${candidate}" is outside the project directory.`);
  }
  return resolved;
}
