import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseCli, PROJECT_DIR_ENV } from '../src/config.js';

const cwd = path.resolve('work', 'current');

describe('parseCli', () => {
  it('defaults the project directory to the current directory', () => {
    expect(parseCli([], {}, cwd)).toEqual({ kind: 'serve', projectDir: cwd });
  });

  it('reads the project directory from the environment', () => {
    const fromEnv = path.resolve('work', 'from-env');
    expect(parseCli([], { [PROJECT_DIR_ENV]: fromEnv }, cwd)).toEqual({
      kind: 'serve',
      projectDir: fromEnv,
    });
  });

  it('ignores an empty environment variable', () => {
    expect(parseCli([], { [PROJECT_DIR_ENV]: '' }, cwd)).toEqual({
      kind: 'serve',
      projectDir: cwd,
    });
  });

  it('prefers --project-dir over the environment', () => {
    const fromFlag = path.resolve('work', 'from-flag');
    expect(parseCli(['--project-dir', fromFlag], { [PROJECT_DIR_ENV]: 'ignored' }, cwd)).toEqual({
      kind: 'serve',
      projectDir: fromFlag,
    });
  });

  it('resolves a relative project directory against the current directory', () => {
    expect(parseCli(['--project-dir', '../sibling'], {}, cwd)).toEqual({
      kind: 'serve',
      projectDir: path.resolve('work', 'sibling'),
    });
  });

  it('recognizes --help and --version', () => {
    expect(parseCli(['--help'], {}, cwd)).toEqual({ kind: 'help' });
    expect(parseCli(['--version'], {}, cwd)).toEqual({ kind: 'version' });
  });

  it('rejects unknown options, positional arguments, and a missing value', () => {
    expect(() => parseCli(['--shell', 'rm'], {}, cwd)).toThrow();
    expect(() => parseCli(['some/dir'], {}, cwd)).toThrow();
    expect(() => parseCli(['--project-dir'], {}, cwd)).toThrow();
  });
});
