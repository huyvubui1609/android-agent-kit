# android-agent-kit

Agent skills, rules, workflows, and MCP servers for Android development with AI coding agents.
Each part works with any agent that supports the open formats it uses: Kiro, Claude Code, Cursor,
Codex, GitHub Copilot, Gemini CLI, and others.

## Status

Pre-release scaffold. Nothing is published to npm yet. The `android-test` MCP server builds, starts,
and answers the MCP handshake, but it has no tools yet.

## Tools

| Tool                                         | Kind       | What it does                                                             | Status             |
| -------------------------------------------- | ---------- | ------------------------------------------------------------------------ | ------------------ |
| [`android-test`](mcp/android-test/README.md) | MCP server | Lets an agent run Android unit tests and read failures and coverage.     | Scaffold, no tools |
| `android-unit-test`                          | Skill      | Teaches an agent how to write Android unit tests and use the MCP server. | Planned            |

## Install the android-test MCP server

Until the first npm release, build the server from source. You need Node.js 22.18 or newer.

```bash
git clone https://github.com/huyvubui1609/android-agent-kit.git
cd android-agent-kit
npm ci
npm run build
```

Then point your agent at `mcp/android-test/dist/cli.js`, using the absolute path of your clone.
On Windows, write the path with forward slashes, for example
`C:/src/android-agent-kit/mcp/android-test/dist/cli.js`.

### Kiro

Add the server to `.kiro/settings/mcp.json` in your Android project, or to
`~/.kiro/settings/mcp.json` to use it in every workspace:

```json
{
  "mcpServers": {
    "android-test": {
      "command": "node",
      "args": ["/absolute/path/to/android-agent-kit/mcp/android-test/dist/cli.js"]
    }
  }
}
```

### Claude Code

Run this in your Android project. `--scope project` writes the entry to `.mcp.json` so the team
shares it. Leave the flag out to keep the server private to you.

```bash
claude mcp add --transport stdio --scope project android-test -- \
  node /absolute/path/to/android-agent-kit/mcp/android-test/dist/cli.js
```

### Cursor

Add the server to `.cursor/mcp.json` in your Android project, or to `~/.cursor/mcp.json` to use it
in every project:

```json
{
  "mcpServers": {
    "android-test": {
      "type": "stdio",
      "command": "node",
      "args": ["/absolute/path/to/android-agent-kit/mcp/android-test/dist/cli.js"]
    }
  }
}
```

### After the first npm release

The package will be published as `@huyvubui1609/android-test-mcp`. From then on, replace the
`node` command above with `npx`, and no clone is needed:

```json
{
  "command": "npx",
  "args": ["-y", "@huyvubui1609/android-test-mcp"]
}
```

## Install the skills

Skills follow the [Agent Skills specification](https://agentskills.io/specification) and live in
`skills/<name>/SKILL.md`. Once the first skill lands, install it with the
[`skills` CLI](https://github.com/vercel-labs/skills):

```bash
npx skills add huyvubui1609/android-agent-kit
```

## Repository layout

```
skills/      Agent Skills, one directory per skill
rules/       Steering and rules snippets for Kiro, Cursor, Claude Code, and AGENTS.md
workflows/   Hooks, prompts, and CI templates
mcp/         MCP servers, one npm package per directory
evals/       Evaluation scripts and results, shared by all tools
docs/        Decisions and per-tool documentation
scripts/     Repository tooling, such as the skill validator
```

## Development

```bash
npm ci
npm run check
```

`npm run check` runs every step that CI runs:

| Command                   | What it does                                           |
| ------------------------- | ------------------------------------------------------ |
| `npm run format:check`    | Checks formatting with Prettier                        |
| `npm run lint`            | Lints with ESLint and typescript-eslint                |
| `npm run typecheck`       | Type-checks the scripts and every package              |
| `npm run build`           | Compiles every package                                 |
| `npm test`                | Runs the Vitest suites of the scripts and each package |
| `npm run validate:skills` | Validates every `skills/*/SKILL.md`                    |

Design decisions are recorded in [docs/decisions.md](docs/decisions.md).

## License

[Apache-2.0](LICENSE)
