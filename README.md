# android-agent-kit

Agent skills, rules, workflows, and MCP servers for Android development with AI coding agents.
Each part works with any agent that supports the open formats it uses: Kiro, Claude Code, Cursor,
Codex, GitHub Copilot, Gemini CLI, and others.

## Status

Pre-release. Nothing is published to npm yet, so the MCP server is installed from source.

In an [evaluation](docs/eval.md) on three Android repositories, including Now in Android, an agent
with this kit wrote 68 unit tests, of which 67 passed on their first run. The document gives the
method, the numbers per repository, and the limits of the result.

## Tools

| Tool                                                     | Kind       | What it does                                                                                |
| -------------------------------------------------------- | ---------- | ------------------------------------------------------------------------------------------- |
| [`android-test`](mcp/android-test/README.md)             | MCP server | Runs Android unit tests and measures coverage for an agent, and returns the result as data. |
| [`android-unit-test`](skills/android-unit-test/SKILL.md) | Skill      | Teaches an agent how to write Android unit tests and iterate on failures.                   |

The two work together: the skill tells the agent how to write tests, and the MCP server lets it run
them and read the result. Each also works alone.

## Install the android-test MCP server

Until the first npm release, build the server from source. You need Node.js 22.18 or newer, and a
JDK to run Gradle.

```bash
git clone https://github.com/huyvubui1609/android-agent-kit.git
cd android-agent-kit
npm ci
npm run build
```

Then point your agent at `mcp/android-test/dist/cli.js`, using the absolute path of your clone.
On Windows, write the path with forward slashes, for example
`C:/src/android-agent-kit/mcp/android-test/dist/cli.js`.

The server works on one Gradle project. By default that is the directory the agent starts the
server in, which is normally the root of your workspace. If `list_modules` reports that it cannot
find `settings.gradle`, add `"--project-dir", "/absolute/path/to/your/android/project"` to `args`.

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
`skills/<name>/SKILL.md`. Install them with the [`skills` CLI](https://github.com/vercel-labs/skills),
which copies them into the skills directory of the agents you choose:

```bash
npx skills add huyvubui1609/android-agent-kit
```

## Repository layout

```
skills/      Agent Skills, one directory per skill
rules/       Steering and rules snippets for Kiro, Cursor, Claude Code, and AGENTS.md
workflows/   Hooks, prompts, and CI templates
mcp/         MCP servers, one npm package per directory
evals/       Evaluation harness and results, shared by all tools
docs/        Decisions and the evaluation report
scripts/     Repository tooling, such as the skill validator
```

## Development

```bash
npm ci
npm run check
```

`npm run check` runs every step of the main CI job:

| Command                   | What it does                                           |
| ------------------------- | ------------------------------------------------------ |
| `npm run format:check`    | Checks formatting with Prettier                        |
| `npm run lint`            | Lints with ESLint and typescript-eslint                |
| `npm run typecheck`       | Type-checks the scripts and every package              |
| `npm run build`           | Compiles every package                                 |
| `npm test`                | Runs the Vitest suites of the scripts and each package |
| `npm run validate:skills` | Validates every `skills/*/SKILL.md`                    |

The MCP server also has integration tests that run real Gradle builds. See its
[README](mcp/android-test/README.md#develop).

Design decisions are recorded in [docs/decisions.md](docs/decisions.md).

## License

[Apache-2.0](LICENSE)
