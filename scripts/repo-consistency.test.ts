import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

async function read(relativePath: string): Promise<string> {
  return readFile(new URL(`../${relativePath}`, import.meta.url), 'utf8');
}

describe('repository consistency', () => {
  // The skill and the MCP server are installed separately, so each carries its
  // own copy of the guide. The copy in the skill is the one to edit.
  it('the MCP server ships the same conventions guide as the android-unit-test skill', async () => {
    const fromSkill = await read('skills/android-unit-test/references/test-conventions.md');
    const fromServer = await read('mcp/android-test/resources/test-conventions.md');

    expect(fromServer).toBe(fromSkill);
  });

  // npm packs only files inside the package directory, so the package carries copies.
  it.each(['LICENSE', 'NOTICE'])('the android-test package ships the root %s', async (file) => {
    expect(await read(`mcp/android-test/${file}`)).toBe(await read(file));
  });
});
