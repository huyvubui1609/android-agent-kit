import { mkdir, symlink } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { UserError } from '../src/errors.js';
import { resolveInsideProject } from '../src/project/paths.js';
import { createTempDir, removeTempDir } from './helpers/temp-project.js';

describe('resolveInsideProject', () => {
  let workDir: string;
  let projectDir: string;

  beforeEach(async () => {
    workDir = await createTempDir('paths-');
    projectDir = path.join(workDir, 'project');
    await mkdir(path.join(projectDir, 'app'), { recursive: true });
    await mkdir(path.join(workDir, 'outside'));
  });

  afterEach(async () => {
    await removeTempDir(workDir);
  });

  it('resolves a relative path inside the project', async () => {
    expect(await resolveInsideProject(projectDir, 'app')).toBe(path.join(projectDir, 'app'));
  });

  it('accepts the project directory itself', async () => {
    expect(await resolveInsideProject(projectDir, '.')).toBe(projectDir);
  });

  it('accepts a path that does not exist yet', async () => {
    expect(await resolveInsideProject(projectDir, 'app/build/results')).toBe(
      path.join(projectDir, 'app', 'build', 'results'),
    );
  });

  it.each(['..', '../outside', 'app/../../outside', '../project-sibling'])(
    'rejects %j, which leaves the project',
    async (candidate) => {
      await expect(resolveInsideProject(projectDir, candidate)).rejects.toThrow(UserError);
    },
  );

  it('rejects an absolute path outside the project', async () => {
    await expect(resolveInsideProject(projectDir, path.join(workDir, 'outside'))).rejects.toThrow(
      UserError,
    );
  });

  it('rejects a link inside the project that points outside it', async () => {
    // A junction needs no special permission on Windows. Other systems ignore the type.
    await symlink(path.join(workDir, 'outside'), path.join(projectDir, 'escape'), 'junction');

    await expect(resolveInsideProject(projectDir, 'escape')).rejects.toThrow(UserError);
    await expect(resolveInsideProject(projectDir, 'escape/nested/file')).rejects.toThrow(UserError);
  });
});
