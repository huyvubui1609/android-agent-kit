import { readFile } from 'node:fs/promises';

export const CONVENTIONS_URI = 'android-test://conventions';

// The guide sits in `resources/`, one level above both `src/` and the compiled `dist/`.
const CONVENTIONS_FILE = new URL('../resources/test-conventions.md', import.meta.url);

/** Returns the Android unit-testing guide as Markdown. */
export async function readConventions(): Promise<string> {
  return readFile(CONVENTIONS_FILE, 'utf8');
}
