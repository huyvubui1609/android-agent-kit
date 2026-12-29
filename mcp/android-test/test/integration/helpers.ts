import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const CLI = fileURLToPath(new URL('../../dist/cli.js', import.meta.url));

/** How long a tool call may take. The first Gradle run downloads dependencies. */
const CALL_TIMEOUT_MS = 580_000;

function inheritedEnv(extra: Record<string, string>): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(process.env)) {
    if (value !== undefined) {
      env[name] = value;
    }
  }
  return { ...env, ...extra };
}

/** Starts the built server as a child process, as an agent would, and connects to it. */
export async function startServer(
  projectDir: string,
  extraEnv: Record<string, string> = {},
): Promise<Client> {
  const client = new Client({ name: 'integration-test', version: '0.0.0' });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [CLI, '--project-dir', projectDir],
      env: inheritedEnv(extraEnv),
    }),
  );
  return client;
}

/** Calls a tool and returns its structured result. Fails when the tool reports an error. */
export async function callTool(
  client: Client,
  name: string,
  args: Record<string, unknown> = {},
): Promise<Record<string, unknown>> {
  const result = await client.callTool({ name, arguments: args }, undefined, {
    timeout: CALL_TIMEOUT_MS,
  });
  if (result.isError === true || result.structuredContent === undefined) {
    throw new Error(`Tool ${name} failed: ${JSON.stringify(result.content)}`);
  }
  return result.structuredContent as Record<string, unknown>;
}
