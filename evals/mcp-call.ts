/**
 * Calls one tool of the android-test MCP server from the command line, prints
 * the result, and appends a record of the call to a log file.
 *
 * The evaluation gives this command to the agent under test, so that every
 * tool call goes through the real server over stdio and is counted.
 *
 * Usage:
 *   node evals/mcp-call.ts --project <dir> --log <file.jsonl> <tool> [name=value ...]
 *
 * Example:
 *   node evals/mcp-call.ts --project ../app --log run.jsonl run_tests module=:core:data tests=com.example.FooTest
 */
import { appendFile, mkdir, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import type { CallRecord } from './call-log.ts';

const SERVER_CLI = fileURLToPath(new URL('../mcp/android-test/dist/cli.js', import.meta.url));
const NUMERIC_ARGUMENTS = new Set(['timeoutSeconds', 'limit']);
const CALL_TIMEOUT_MS = 3_700_000;

async function findAndroidSdk(): Promise<string | undefined> {
  const candidates = [
    process.env.ANDROID_HOME,
    process.env.ANDROID_SDK_ROOT,
    process.env.LOCALAPPDATA === undefined
      ? undefined
      : path.join(process.env.LOCALAPPDATA, 'Android', 'Sdk'),
    path.join(homedir(), 'Library', 'Android', 'sdk'),
    path.join(homedir(), 'Android', 'Sdk'),
  ];
  for (const candidate of candidates) {
    if (candidate !== undefined && candidate !== '') {
      if ((await stat(candidate).catch(() => null))?.isDirectory() ?? false) {
        return candidate;
      }
    }
  }
  return undefined;
}

function parseToolArguments(pairs: readonly string[]): Record<string, string | number> {
  const result: Record<string, string | number> = {};
  for (const pair of pairs) {
    const separator = pair.indexOf('=');
    if (separator <= 0) {
      throw new Error(`"${pair}" is not a name=value argument.`);
    }
    const name = pair.slice(0, separator);
    const value = pair.slice(separator + 1);
    result[name] = NUMERIC_ARGUMENTS.has(name) ? Number(value) : value;
  }
  return result;
}

const { values, positionals } = parseArgs({
  options: { project: { type: 'string' }, log: { type: 'string' } },
  allowPositionals: true,
});
const [tool, ...pairs] = positionals;
if (values.project === undefined || values.log === undefined || tool === undefined) {
  console.error(
    'Usage: node evals/mcp-call.ts --project <dir> --log <file.jsonl> <tool> [name=value ...]',
  );
  process.exit(2);
}
const projectDir = path.resolve(values.project);
const logFile = path.resolve(values.log);
const toolArguments = parseToolArguments(pairs);

const env: Record<string, string> = {};
for (const [name, value] of Object.entries(process.env)) {
  if (value !== undefined) {
    env[name] = value;
  }
}
const androidSdk = await findAndroidSdk();
if (androidSdk !== undefined) {
  env.ANDROID_HOME = androidSdk;
}

const client = new Client({ name: 'android-agent-kit-eval', version: '0.0.0' });
await client.connect(
  new StdioClientTransport({
    command: process.execPath,
    args: [SERVER_CLI, '--project-dir', projectDir],
    env,
  }),
);

const startedAt = new Date();
let record: CallRecord;
try {
  const result = await client.callTool({ name: tool, arguments: toolArguments }, undefined, {
    timeout: CALL_TIMEOUT_MS,
  });
  const structured = result.structuredContent as Record<string, unknown> | undefined;
  console.log(
    structured === undefined
      ? JSON.stringify(result.content, null, 2)
      : JSON.stringify(structured, null, 2),
  );
  record = {
    startedAt: startedAt.toISOString(),
    durationMs: Date.now() - startedAt.getTime(),
    tool,
    arguments: toolArguments,
    isError: result.isError === true,
    result: structured ?? null,
  };
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`The call failed: ${message}`);
  record = {
    startedAt: startedAt.toISOString(),
    durationMs: Date.now() - startedAt.getTime(),
    tool,
    arguments: toolArguments,
    isError: true,
    result: null,
  };
  process.exitCode = 1;
} finally {
  await client.close();
}

await mkdir(path.dirname(logFile), { recursive: true });
await appendFile(logFile, `${JSON.stringify(record)}\n`);
