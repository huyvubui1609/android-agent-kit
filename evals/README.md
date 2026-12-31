# Evals

The harness that measures what an agent achieves on a real Android repository, with this kit and
without it. The method and the results are in [docs/eval.md](../docs/eval.md).

## How a run with the kit works

1. Clone the repository under test into `evals/.ws/`, which git ignores.
2. Give the agent the `android-unit-test` skill and one command, `mcp-call.ts`, as its only way to
   run Gradle. Each use of the command starts the `android-test` MCP server over stdio, calls one
   tool, prints the result, and appends a record to a log file.
3. When the agent is done, `summarize.ts` turns the log into the numbers of the run.

Because every tool call goes through the real server and is logged by the harness, the counts and
timings do not depend on what the agent reports about itself.

## How a control run works

A control run gives the same task to an agent that has neither the skill nor the tools.

1. Clone the repository under test into a directory outside this repository, and copy
   `gradle-call.ts`, `gradle-log.ts`, `android-sdk.ts`, and `mark.ts` next to it. The agent then has
   no path that leads to the kit.
2. Give the agent `control-brief.md` and one command, `gradle-call.ts`, as its only way to run
   Gradle. The command passes its arguments to the project's Gradle wrapper, shows Gradle's output
   unchanged, and appends a record to a log file. The record holds the test classes that the call
   ran, read from the JUnit XML reports that Gradle wrote during the call.
3. Measure the coverage of the module before and after the run yourself, with `find_untested`
   through `mcp-call.ts` and a log file of your own. The agent of a control run cannot measure it.
4. When the agent is done, `summarize-gradle.ts` turns the log into the numbers of the run.

To compare the two kinds of run, measure the coverage of a run with the kit in the same way, and
have both agents write a start mark with `mark.ts` as their first action. Both briefs ask for it.

## Commands

Build the server first with `npm run build` at the repository root.

```bash
# Call one tool. Arguments are name=value pairs.
node evals/mcp-call.ts --project evals/.ws/<repo> --log evals/.ws/runs/<repo>.jsonl \
  run_tests module=:app tests=com.example.FooTest

# Summarize a run with the kit. --project adds the files that the run changed and the @Test
# functions in them. --marks adds the time from the start mark.
node evals/summarize.ts --log evals/.ws/runs/<repo>.jsonl --project evals/.ws/<repo> \
  --marks evals/.ws/runs/<repo>.marks.jsonl

# Run Gradle in a control run. Everything after -- goes to the Gradle wrapper.
node <dir>/gradle-call.ts --project <dir>/project --log <dir>/log.jsonl -- \
  :app:testDebugUnitTest --tests com.example.FooTest

# Summarize a control run.
node evals/summarize-gradle.ts --log <dir>/log.jsonl --project <dir>/project \
  --marks <dir>/marks.jsonl
```

## Files

| File                  | What it does                                                       |
| --------------------- | ------------------------------------------------------------------ |
| `mcp-call.ts`         | Calls one MCP tool from the command line and logs the call.        |
| `call-log.ts`         | The log format of `mcp-call.ts`, and the summary of such a log.    |
| `summarize.ts`        | Prints the summary of a run with the kit as JSON.                  |
| `agent-brief.md`      | The instructions that the agent of a run with the kit receives.    |
| `gradle-call.ts`      | Runs Gradle for the agent of a control run and logs the call.      |
| `gradle-log.ts`       | The log format of `gradle-call.ts`, and the summary of such a log. |
| `summarize-gradle.ts` | Prints the summary of a control run as JSON.                       |
| `control-brief.md`    | The instructions that the agent of a control run receives.         |
| `mark.ts`             | Writes the moment the agent started to a file.                     |
| `run-files.ts`        | Reads the files that a run changed, and the start mark.            |
| `android-sdk.ts`      | Finds the Android SDK for the Gradle process.                      |
| `results/`            | The summary of each measured run, by date.                         |

## What the summary of a run with the kit contains

- `toolCalls` and `callsByTool`: how many times each tool was called.
- `wallClockSeconds`: from the start of the first call to the end of the last one, so it includes
  the time the agent spends reading and writing between calls.
- `toolSeconds`: the time inside tool calls, which is almost all Gradle.
- `outputChars`: total characters printed to stdout and stderr across calls (recorded as
  `outputChars` on each log entry; older logs without the field contribute 0).
- `firstRuns` and `lastRuns`: for each `tests` filter, the first and the last `run_tests` result.
  The first run is the result before any iteration. The last run is the result after it.
- `coverageBefore` and `coverageAfter`: the first and the last successful `coverage_delta`.
- `secondsFromStart`: from the start mark to the end of the last call.
- `addedTests`: the test files that differ from the last commit of the repository under test, the
  number of `@Test` functions in them, and any other file that the run changed.

## What the summary of a control run contains

- `gradleCalls` and `callsWithTests`: how many times Gradle ran, and how many of those calls ran
  at least one test class.
- `callsWithCompileFailure` and `callsWithOtherFailure`: calls in which a compile task failed, and
  calls that failed for another reason than a compile task or a failing test.
- `wallClockSeconds`, `secondsFromStart`, and `addedTests`: as above.
- `gradleSeconds`: the time inside Gradle.
- `outputChars`: total characters printed to stdout and stderr across Gradle calls (recorded as
  `outputChars` on each log entry; older logs without the field contribute 0).
- `firstRuns` and `lastRuns`: for each test class, its first and its last result.
- `firstRunsOfAddedClasses` and `lastRunsOfAddedClasses`: the same, for the test classes that the
  run added.

In the summaries of the comparisons in `results/2026-12-30/`, `harnessCoverageBefore` and
`harnessCoverageAfter` are the measurements of the harness. That directory also holds
`architecture-samples.review.md` and `architecture-samples.mutants.md`, from a blind review and
mutant probe of the six `architecture-samples` runs.

`results/2026-12-31/` holds the counted agent B control and development build C/D kit runs, the
agent A build C run, and the second review and build D probe for `architecture-samples`.
