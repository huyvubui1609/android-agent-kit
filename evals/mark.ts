/**
 * Appends a named moment to a file. The agent under test runs it once, before
 * anything else, so that the harness knows when its work started.
 *
 * Usage:
 *   node mark.ts --file <marks.jsonl> <name>
 */
import { appendFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { parseArgs } from 'node:util';

const { values, positionals } = parseArgs({
  options: { file: { type: 'string' } },
  allowPositionals: true,
});
const [name] = positionals;
if (values.file === undefined || name === undefined) {
  console.error('Usage: node mark.ts --file <marks.jsonl> <name>');
  process.exit(2);
}
const file = path.resolve(values.file);
const at = new Date().toISOString();
await mkdir(path.dirname(file), { recursive: true });
await appendFile(file, `${JSON.stringify({ mark: name, at })}\n`);
console.log(`Marked "${name}" at ${at}.`);
