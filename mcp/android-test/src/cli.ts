#!/usr/bin/env node
import process from 'node:process';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { parseCli, USAGE, type CliCommand } from './config.js';
import { createServer, SERVER_VERSION } from './server.js';

function readCommand(): CliCommand {
  try {
    return parseCli(process.argv.slice(2), process.env, process.cwd());
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n\n${USAGE}`);
    process.exit(2);
  }
}

const command = readCommand();
if (command.kind === 'help') {
  process.stdout.write(USAGE);
} else if (command.kind === 'version') {
  process.stdout.write(`${SERVER_VERSION}\n`);
} else {
  // From here on stdout carries the MCP protocol, so nothing else may write to it.
  await createServer({ projectDir: command.projectDir }).connect(new StdioServerTransport());
}
