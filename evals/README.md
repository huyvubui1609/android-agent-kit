# Evals

The harness that measures what an agent achieves with this kit on a real Android repository. The
method and the results are in [docs/eval.md](../docs/eval.md).

## How a run works

1. Clone the repository under test into `evals/.ws/`, which git ignores.
2. Give the agent the `android-unit-test` skill and one command, `mcp-call.ts`, as its only way to
   run Gradle. Each use of the command starts the `android-test` MCP server over stdio, calls one
   tool, prints the result, and appends a record to a log file.
3. When the agent is done, `summarize.ts` turns the log into the numbers of the run.

Because every tool call goes through the real server and is logged by the harness, the counts and
timings do not depend on what the agent reports about itself.

## Commands

Build the server first with `npm run build` at the repository root.

```bash
# Call one tool. Arguments are name=value pairs.
node evals/mcp-call.ts --project evals/.ws/<repo> --log evals/.ws/runs/<repo>.jsonl \
  run_tests module=:app tests=com.example.FooTest

# Summarize a run. --project adds the test files and @Test functions that the run created.
node evals/summarize.ts --log evals/.ws/runs/<repo>.jsonl --project evals/.ws/<repo>
```

## Files

| File             | What it does                                                          |
| ---------------- | --------------------------------------------------------------------- |
| `mcp-call.ts`    | Calls one MCP tool from the command line and logs the call.           |
| `call-log.ts`    | The log format, and the function that turns a log into a run summary. |
| `summarize.ts`   | Prints the summary of a log as JSON.                                  |
| `agent-brief.md` | The instructions that the agent under test receives.                  |
| `results/`       | The summary of each measured run, by date.                            |

## What the summary contains

- `toolCalls` and `callsByTool`: how many times each tool was called.
- `wallClockSeconds`: from the start of the first call to the end of the last one, so it includes
  the time the agent spends reading and writing between calls.
- `toolSeconds`: the time inside tool calls, which is almost all Gradle.
- `firstRuns` and `lastRuns`: for each `tests` filter, the first and the last `run_tests` result.
  The first run is the result before any iteration. The last run is the result after it.
- `coverageBefore` and `coverageAfter`: the first and the last successful `coverage_delta`.
- `addedTests`: the test files that differ from the last commit of the repository under test, and
  the number of `@Test` functions in them.
