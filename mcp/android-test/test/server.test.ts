import { readFile } from 'node:fs/promises';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it } from 'vitest';
import { createServer, SERVER_VERSION } from '../src/server.js';

describe('createServer', () => {
  it('completes the MCP handshake and reports its name and version', async () => {
    const client = new Client({ name: 'test-client', version: '0.0.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([createServer().connect(serverTransport), client.connect(clientTransport)]);

    expect(client.getServerVersion()).toMatchObject({
      name: 'android-test',
      version: SERVER_VERSION,
    });

    await client.close();
  });

  it('takes its version from package.json', async () => {
    const manifest = JSON.parse(
      await readFile(new URL('../package.json', import.meta.url), 'utf8'),
    ) as { version: string };

    expect(SERVER_VERSION).toBe(manifest.version);
  });
});
