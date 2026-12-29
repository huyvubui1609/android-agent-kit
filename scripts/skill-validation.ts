/**
 * Validates skills against the Agent Skills specification
 * (https://agentskills.io/specification).
 *
 * Layout rule for this repository: one directory per skill, directly under the
 * skills directory, each holding a SKILL.md whose `name` equals the directory name.
 */
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { parse as parseYaml } from 'yaml';

export const SKILL_FILE_NAME = 'SKILL.md';

const NAME_MAX_LENGTH = 64;
const DESCRIPTION_MAX_LENGTH = 1024;
const COMPATIBILITY_MAX_LENGTH = 500;

const NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const FRONTMATTER_PATTERN = /^---[ \t]*\r?\n(?:([\s\S]*?)\r?\n)?---[ \t]*(?:\r?\n|$)([\s\S]*)$/;

const ALLOWED_FIELDS = new Set([
  'name',
  'description',
  'license',
  'compatibility',
  'metadata',
  'allowed-tools',
]);

export interface SkillIssue {
  /** Path of the offending file or directory, relative to the skills directory. */
  path: string;
  message: string;
}

export interface SkillsReport {
  /** Names of the skill directories that were checked, sorted. */
  skills: string[];
  issues: SkillIssue[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function checkName(name: unknown, directoryName: string): string[] {
  if (typeof name !== 'string' || name.length === 0) {
    return ['`name` is required and must be a non-empty string.'];
  }
  const problems: string[] = [];
  if (name.length > NAME_MAX_LENGTH) {
    problems.push(
      `\`name\` is ${String(name.length)} characters; the limit is ${String(NAME_MAX_LENGTH)}.`,
    );
  }
  if (!NAME_PATTERN.test(name)) {
    problems.push(
      '`name` may contain only lowercase letters, digits, and single hyphens, and must not start or end with a hyphen.',
    );
  }
  if (name !== directoryName) {
    problems.push(`\`name\` is "${name}" but the skill directory is "${directoryName}".`);
  }
  return problems;
}

function checkDescription(description: unknown): string[] {
  if (typeof description !== 'string' || description.trim().length === 0) {
    return ['`description` is required and must be a non-empty string.'];
  }
  if (description.length > DESCRIPTION_MAX_LENGTH) {
    return [
      `\`description\` is ${String(description.length)} characters; the limit is ${String(DESCRIPTION_MAX_LENGTH)}.`,
    ];
  }
  return [];
}

function checkOptionalString(field: string, value: unknown, maxLength?: number): string[] {
  if (value === undefined) {
    return [];
  }
  if (typeof value !== 'string' || value.trim().length === 0) {
    return [`\`${field}\` must be a non-empty string when present.`];
  }
  if (maxLength !== undefined && value.length > maxLength) {
    return [
      `\`${field}\` is ${String(value.length)} characters; the limit is ${String(maxLength)}.`,
    ];
  }
  return [];
}

function checkMetadata(metadata: unknown): string[] {
  if (metadata === undefined) {
    return [];
  }
  if (!isRecord(metadata)) {
    return ['`metadata` must be a mapping of string keys to string values.'];
  }
  return Object.entries(metadata)
    .filter(([, value]) => typeof value !== 'string')
    .map(([key]) => `\`metadata.${key}\` must be a string; quote the value.`);
}

/**
 * Checks the text of one SKILL.md file.
 *
 * @param source full file content
 * @param directoryName name of the directory that holds the file
 * @returns one message per problem; an empty array means the skill is valid
 */
export function validateSkillSource(source: string, directoryName: string): string[] {
  const match = FRONTMATTER_PATTERN.exec(source.replace(/^\uFEFF/, ''));
  if (match === null) {
    return ['The file must start with YAML frontmatter delimited by `---` lines.'];
  }
  const [, rawFrontmatter = '', body = ''] = match;

  let frontmatter: unknown;
  try {
    frontmatter = parseYaml(rawFrontmatter);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return [`The frontmatter is not valid YAML: ${reason}`];
  }
  if (!isRecord(frontmatter)) {
    return ['The frontmatter must be a YAML mapping with at least `name` and `description`.'];
  }

  const problems = [
    ...checkName(frontmatter.name, directoryName),
    ...checkDescription(frontmatter.description),
    ...checkOptionalString('license', frontmatter.license),
    ...checkOptionalString('compatibility', frontmatter.compatibility, COMPATIBILITY_MAX_LENGTH),
    ...checkOptionalString('allowed-tools', frontmatter['allowed-tools']),
    ...checkMetadata(frontmatter.metadata),
  ];
  for (const field of Object.keys(frontmatter)) {
    if (!ALLOWED_FIELDS.has(field)) {
      problems.push(`\`${field}\` is not a field of the Agent Skills specification.`);
    }
  }
  if (body.trim().length === 0) {
    problems.push('The body after the frontmatter is empty.');
  }
  return problems;
}

/**
 * Checks every skill directory directly under `skillsDir`.
 * Directories whose name starts with a dot are skipped.
 *
 * @throws if `skillsDir` cannot be read
 */
export async function validateSkillsDirectory(skillsDir: string): Promise<SkillsReport> {
  const entries = await readdir(skillsDir, { withFileTypes: true });
  const skills = entries
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
    .map((entry) => entry.name)
    .sort();

  const issues: SkillIssue[] = [];
  for (const skill of skills) {
    const relativePath = `${skill}/${SKILL_FILE_NAME}`;
    let source: string;
    try {
      source = await readFile(path.join(skillsDir, skill, SKILL_FILE_NAME), 'utf8');
    } catch {
      issues.push({ path: skill, message: `The directory has no readable ${SKILL_FILE_NAME}.` });
      continue;
    }
    for (const message of validateSkillSource(source, skill)) {
      issues.push({ path: relativePath, message });
    }
  }
  return { skills, issues };
}
