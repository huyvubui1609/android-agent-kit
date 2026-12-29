import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { validateSkillsDirectory, validateSkillSource } from './skill-validation.ts';

function skill(frontmatter: string, body = '# Title\n\nInstructions.\n'): string {
  return `---\n${frontmatter}\n---\n\n${body}`;
}

const VALID = skill('name: demo-skill\ndescription: Does a thing. Use when the thing is needed.');

describe('validateSkillSource', () => {
  it('accepts a skill with only the required fields', () => {
    expect(validateSkillSource(VALID, 'demo-skill')).toEqual([]);
  });

  it('accepts every optional field of the specification', () => {
    const source = skill(
      [
        'name: demo-skill',
        'description: Does a thing. Use when the thing is needed.',
        'license: Apache-2.0',
        'compatibility: Requires a JDK and the Gradle wrapper.',
        'allowed-tools: Read Bash(git:*)',
        'metadata:',
        '  author: someone',
        '  version: "1.0"',
      ].join('\n'),
    );
    expect(validateSkillSource(source, 'demo-skill')).toEqual([]);
  });

  it('accepts CRLF line endings and a leading byte order mark', () => {
    const source = `\uFEFF${VALID.replaceAll('\n', '\r\n')}`;
    expect(validateSkillSource(source, 'demo-skill')).toEqual([]);
  });

  it('rejects a file without frontmatter', () => {
    expect(validateSkillSource('# Title\n\nInstructions.\n', 'demo-skill')).toEqual([
      'The file must start with YAML frontmatter delimited by `---` lines.',
    ]);
  });

  it('rejects frontmatter that is not valid YAML', () => {
    const problems = validateSkillSource(skill('name: [unclosed'), 'demo-skill');
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/^The frontmatter is not valid YAML: /);
  });

  it('rejects empty frontmatter', () => {
    expect(validateSkillSource('---\n---\n\nInstructions.\n', 'demo-skill')).toEqual([
      'The frontmatter must be a YAML mapping with at least `name` and `description`.',
    ]);
  });

  it('reports both required fields when they are missing', () => {
    expect(validateSkillSource(skill('license: Apache-2.0'), 'demo-skill')).toEqual([
      '`name` is required and must be a non-empty string.',
      '`description` is required and must be a non-empty string.',
    ]);
  });

  it.each(['Demo-Skill', '-demo', 'demo-', 'demo--skill', 'demo_skill', 'demo skill'])(
    'rejects the name %j',
    (name) => {
      const problems = validateSkillSource(skill(`name: "${name}"\ndescription: Does it.`), name);
      expect(problems).toEqual([
        '`name` may contain only lowercase letters, digits, and single hyphens, and must not start or end with a hyphen.',
      ]);
    },
  );

  it('rejects a name longer than 64 characters', () => {
    const name = 'a'.repeat(65);
    expect(validateSkillSource(skill(`name: ${name}\ndescription: Does it.`), name)).toEqual([
      '`name` is 65 characters; the limit is 64.',
    ]);
  });

  it('rejects a name that differs from the directory name', () => {
    expect(validateSkillSource(VALID, 'other-skill')).toEqual([
      '`name` is "demo-skill" but the skill directory is "other-skill".',
    ]);
  });

  it('accepts a description of exactly 1024 characters and rejects 1025', () => {
    const withDescription = (length: number) =>
      skill(`name: demo-skill\ndescription: ${'d'.repeat(length)}`);
    expect(validateSkillSource(withDescription(1024), 'demo-skill')).toEqual([]);
    expect(validateSkillSource(withDescription(1025), 'demo-skill')).toEqual([
      '`description` is 1025 characters; the limit is 1024.',
    ]);
  });

  it('rejects a blank description', () => {
    expect(validateSkillSource(skill('name: demo-skill\ndescription: "  "'), 'demo-skill')).toEqual(
      ['`description` is required and must be a non-empty string.'],
    );
  });

  it('rejects a compatibility note longer than 500 characters', () => {
    const source = skill(
      `name: demo-skill\ndescription: Does it.\ncompatibility: ${'c'.repeat(501)}`,
    );
    expect(validateSkillSource(source, 'demo-skill')).toEqual([
      '`compatibility` is 501 characters; the limit is 500.',
    ]);
  });

  it('rejects metadata values that are not strings', () => {
    const source = skill('name: demo-skill\ndescription: Does it.\nmetadata:\n  version: 1.0');
    expect(validateSkillSource(source, 'demo-skill')).toEqual([
      '`metadata.version` must be a string; quote the value.',
    ]);
  });

  it('rejects metadata that is not a mapping', () => {
    const source = skill('name: demo-skill\ndescription: Does it.\nmetadata: v1');
    expect(validateSkillSource(source, 'demo-skill')).toEqual([
      '`metadata` must be a mapping of string keys to string values.',
    ]);
  });

  it('rejects fields outside the specification', () => {
    const source = skill('name: demo-skill\ndescription: Does it.\nversion: "1.0"');
    expect(validateSkillSource(source, 'demo-skill')).toEqual([
      '`version` is not a field of the Agent Skills specification.',
    ]);
  });

  it('rejects an empty body', () => {
    expect(
      validateSkillSource(skill('name: demo-skill\ndescription: Does it.', ''), 'demo-skill'),
    ).toEqual(['The body after the frontmatter is empty.']);
  });
});

describe('validateSkillsDirectory', () => {
  let skillsDir: string;

  beforeEach(async () => {
    skillsDir = await mkdtemp(path.join(tmpdir(), 'skill-validation-'));
  });

  afterEach(async () => {
    await rm(skillsDir, { recursive: true, force: true });
  });

  async function addSkill(directoryName: string, source?: string): Promise<void> {
    await mkdir(path.join(skillsDir, directoryName), { recursive: true });
    if (source !== undefined) {
      await writeFile(path.join(skillsDir, directoryName, 'SKILL.md'), source);
    }
  }

  it('reports no skills and no issues for a directory that holds only files', async () => {
    await writeFile(path.join(skillsDir, 'README.md'), '# Skills\n');
    expect(await validateSkillsDirectory(skillsDir)).toEqual({ skills: [], issues: [] });
  });

  it('checks each skill directory in name order and skips dot directories', async () => {
    await addSkill('zeta', skill('name: zeta\ndescription: Does it.'));
    await addSkill('alpha', skill('name: alpha\ndescription: Does it.'));
    await addSkill('.drafts');
    expect(await validateSkillsDirectory(skillsDir)).toEqual({
      skills: ['alpha', 'zeta'],
      issues: [],
    });
  });

  it('reports a skill directory without SKILL.md', async () => {
    await addSkill('empty');
    expect(await validateSkillsDirectory(skillsDir)).toEqual({
      skills: ['empty'],
      issues: [{ path: 'empty', message: 'The directory has no readable SKILL.md.' }],
    });
  });

  it('reports problems with the path of the offending file', async () => {
    await addSkill('alpha', skill('name: beta\ndescription: Does it.'));
    expect((await validateSkillsDirectory(skillsDir)).issues).toEqual([
      {
        path: 'alpha/SKILL.md',
        message: '`name` is "beta" but the skill directory is "alpha".',
      },
    ]);
  });

  it('rejects when the skills directory does not exist', async () => {
    await expect(validateSkillsDirectory(path.join(skillsDir, 'missing'))).rejects.toThrow();
  });
});
