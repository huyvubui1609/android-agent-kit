/**
 * Command-line entry point: checks every skill under a skills directory.
 *
 * Usage: node scripts/validate-skills.ts [skills-directory]
 * The directory defaults to `skills` in the current working directory.
 * Exits with code 1 when any skill is invalid or the directory cannot be read.
 */
import path from 'node:path';
import process from 'node:process';
import { validateSkillsDirectory } from './skill-validation.ts';

const skillsDir = path.resolve(process.argv[2] ?? 'skills');

try {
  const { skills, issues } = await validateSkillsDirectory(skillsDir);
  for (const issue of issues) {
    console.error(`${issue.path}: ${issue.message}`);
  }
  if (issues.length > 0) {
    console.error(
      `Found ${String(issues.length)} problem(s) in ${String(skills.length)} skill(s) under ${skillsDir}.`,
    );
    process.exitCode = 1;
  } else {
    console.log(`Checked ${String(skills.length)} skill(s) under ${skillsDir}: no problems.`);
  }
} catch (error) {
  const reason = error instanceof Error ? error.message : String(error);
  console.error(`Could not read the skills directory ${skillsDir}: ${reason}`);
  process.exitCode = 1;
}
