# android-test MCP server

An [MCP](https://modelcontextprotocol.io) server that gives an AI coding agent reliable tools to
run Android unit tests, read the failures, and measure the coverage change. The agent writes the
tests. The server tells it what happened, so it can iterate until the tests pass.

npm package: `@huyvubui1609/android-test-mcp` (not published yet).

## Status

Scaffold. The server starts over stdio and answers the MCP handshake. It has no tools yet.

## Planned tools

| Tool               | What it will do                                                                |
| ------------------ | ------------------------------------------------------------------------------ |
| `list_modules`     | Read the Gradle settings and return the modules and their source sets.         |
| `run_tests`        | Run a module's unit tests and return passed, failed, and each failure message. |
| `test_conventions` | Return a short Android unit-testing guide as an MCP resource.                  |
| `find_untested`    | Rank the classes of a module by missing coverage, from the Kover XML report.   |
| `coverage_delta`   | Return line and branch coverage for a module and the change since last call.   |

Instrumented tests, UI tests, and ADB are out of scope.

## Install

See the [root README](../../README.md#install-the-android-test-mcp-server) for the Kiro, Claude
Code, and Cursor configuration.

## Develop

Run these from this directory, after `npm ci` at the repository root:

```bash
npm run build      # compile src/ to dist/
npm run typecheck  # type-check src/ and test/
npm test           # run the Vitest suite
```

## License

[Apache-2.0](../../LICENSE)
