import { createRequire } from 'node:module';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

interface PackageManifest {
  version: string;
}

// package.json sits one level above both `src/` and the compiled `dist/`.
const manifest = createRequire(import.meta.url)('../package.json') as PackageManifest;

export const SERVER_NAME = 'android-test';
export const SERVER_VERSION = manifest.version;

/**
 * Creates the android-test MCP server. The caller connects it to a transport.
 */
export function createServer(): McpServer {
  return new McpServer({ name: SERVER_NAME, version: SERVER_VERSION });
}
