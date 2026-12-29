# Evaluation

What an AI coding agent achieved with this kit on three real Android repositories, how that was
measured, and what went wrong.

## Result

In three runs, one per repository, an agent wrote 68 unit tests for 9 classes. 67 of the 68 passed
the first time they ran, and no test file failed to compile. The agent marked the one that failed
as ignored, and it is not counted as passing. Each run needed 7 or 8 tool calls and about ten
minutes.

| Repository             | Module           | Tests written | Passed on first run | Line coverage of the module | Tool calls | Wall-clock time |
| ---------------------- | ---------------- | ------------- | ------------------- | --------------------------- | ---------- | --------------- |
| [architecture-samples] | `:app`           | 22            | 22 of 22            | 18.7% → 19.8%               | 7          | 8 min 46 s      |
| neuroshield-core       | `:core:security` | 30            | 29 of 30            | 52.9% → 72.8%               | 8          | 9 min 57 s      |
| [Now in Android]       | `:core:domain`   | 16            | 16 of 16            | 42.1% → 94.7%               | 7          | 9 min 42 s      |

These numbers come from one run per repository, with no control run. Read [Limits](#limits) before
you quote them.

[architecture-samples]: https://github.com/android/architecture-samples
[Now in Android]: https://github.com/android/nowinandroid

## Method

### The kit

The runs used the kit at commit `20b7a75`: the `android-test` MCP server with its five tools, and
the `android-unit-test` skill.

### The repositories

| Repository           | Commit    | Module and variant          | Build                                | Test libraries of the module       |
| -------------------- | --------- | --------------------------- | ------------------------------------ | ---------------------------------- |
| architecture-samples | `ee66e15` | `:app`, `debug`             | Gradle 8.11.1, AGP 8.7.3, Kotlin 2.1 | JUnit 4, Truth, hand-written fakes |
| neuroshield-core     | `e0ef887` | `:core:security`, `debug`   | Gradle 8.14, AGP 8.7.2, Kotlin 2.3   | JUnit 4 through `kotlin.test`      |
| Now in Android       | `2982e63` | `:core:domain`, `demoDebug` | Gradle 9.7.1, AGP 9.3.2, Kotlin 2.3  | JUnit 4, `kotlin.test`, test fakes |

neuroshield-core is a project of the author of this kit. The run used a clone of it. None of the
three modules applies Kover, so the server applied Kover 0.9.11 through its init script in every
coverage measurement. Now in Android enables the configuration cache and Isolated Projects.

The module of each repository was chosen by hand, after a look at its coverage. The classes were
chosen by the agent.

### The agent

Each run was one sub-agent of Kiro, started with an empty context. The client reported the model
`claude-fable-5.2` for the session that started the sub-agents. The agent received the brief in
[`evals/agent-brief.md`](../evals/agent-brief.md), filled in for the repository. In short:

- read the skill and its conventions guide;
- call `coverage_delta`, then `find_untested`, and choose three classes;
- write one test class per chosen class, and run it with `run_tests` as soon as it is written;
- run the whole module, then call `coverage_delta` again;
- change only files under the module's `src/test/`, add no dependency, and never weaken an
  assertion to make a test pass;
- stop after 25 tool calls.

### The tools

The agent could build, test, and measure only through one command, `evals/mcp-call.ts`. Each use
starts the real MCP server over stdio, calls one tool, and appends the call, its arguments, its
duration, and its result to a log. The agent read and wrote source files with its own file tools.

### The measurements

Every number in this document comes from that log or from `git status` of the repository under
test, through [`evals/summarize.ts`](../evals/summarize.ts). Nothing is taken from what the agent
said about itself. The summaries are in [`evals/results/2026-12-29/`](../evals/results/2026-12-29).

- **Tests written:** `@Test` functions in the files the run added. The count matches the test
  totals that `run_tests` returned.
- **Passed on first run:** the result of the first `run_tests` call for each new test class.
- **Line coverage:** the first and the last `coverage_delta` result, for the whole module.
- **Wall-clock time:** from the start of the first tool call to the end of the last. It includes
  the time the agent spent reading code and writing tests.

### The machine

Windows 11, 8 cores, 16 GB of memory, JDK 17.0.21. Each module had been built once before its run,
so Gradle's caches were warm. Another Gradle build ran on the machine during part of the session.

## Results in detail

|                                 | architecture-samples | neuroshield-core     | Now in Android |
| ------------------------------- | -------------------- | -------------------- | -------------- |
| Classes tested                  | 3                    | 3                    | 3              |
| Tests written                   | 22                   | 30                   | 16             |
| Test files that did not compile | 0                    | 0                    | 0              |
| Passed on first run             | 22 of 22             | 29 of 30             | 16 of 16       |
| Result after iteration          | 22 passed            | 29 passed, 1 ignored | 16 passed      |
| Whole module after the run      | 68 passed            | 44 passed, 1 ignored | 18 passed      |
| Lines covered, before → after   | 290 → 308 of 1,553   | 144 → 198 of 272     | 16 → 36 of 38  |
| Line coverage                   | 18.7% → 19.8%        | 52.9% → 72.8%        | 42.1% → 94.7%  |
| Branch coverage                 | 18.4% → 20.4%        | 34.6% → 58.1%        | 100% → 100%    |
| Tool calls                      | 7                    | 8                    | 7              |
| `run_tests` calls               | 4                    | 5                    | 4              |
| Wall-clock time                 | 526 s                | 597 s                | 582 s          |
| Time inside tool calls          | 247 s                | 263 s                | 270 s          |

No run changed a file outside the module's `src/test/` directory.

### architecture-samples

The agent chose three view models. All three already had a test class, and the brief forbade
changing existing tests, so it wrote a second test class for each, covering methods that had no
test: `refresh`, `snackbarMessageShown`, and the save and load paths.

Module coverage moved by one point, because 18 new lines are small against the 1,553 lines of an
app module that is mostly Compose screens. The coverage of the view models themselves was not
measured again after the run.

### neuroshield-core

One of the 30 tests failed on its first run. Following the brief, the agent did not change the
assertion. It marked the test `@Ignore` with a reason. The reason is specific to the author's
project and is not published here.

The agent skipped one class that has no coverage, because it needs the Android key store of a
device.

### Now in Android

The two use cases without any test went from 0% to full coverage. The two lines that stay
uncovered belong to the hidden methods that the Kotlin compiler adds for default arguments, so
local tests cannot reach 100% of this module as Kover counts it.

## What went wrong

### Before the measured runs

Running the tools on these repositories for the first time exposed three defects. All three were
fixed before the measured runs.

- **Coverage failed on Now in Android.** The init script used `allprojects`, which a build with
  Isolated Projects rejects. Every coverage call returned `build_failed`. The script now uses
  `gradle.lifecycle.beforeProject`.
- **JVM modules looked like Android modules.** The version catalog of Now in Android is named
  `nowinandroid`, and the pattern that looks for an Android plugin matched the name. `run_tests`
  would have started a task that does not exist.
- **Compose files filled the top of `find_untested`.** In architecture-samples, six of the first
  ten classes were files of `@Composable` functions, which local unit tests do not reach. They are
  now ranked last.

### Problems the agents reported with the tools

Fixed after the runs, so the measured runs did not have these fixes:

- `find_untested` did not say that a class already has a test class. It now returns `testFile`.
- `find_untested` listed generated Hilt classes such as `..._HiltModules_..._LazyMapKey`.
- `find_untested` called a method untested when its default-argument twin had no coverage.
- `find_untested` gave no line numbers. It now returns the lines without coverage.
- `run_tests` counted skipped tests without naming them. It now returns their names.

Not fixed:

- `find_untested` does not flag a class that needs a device, such as one that uses the Android key
  store.
- An interface with a companion factory, and a Kotlin file class that holds one private function,
  appear as separate entries.
- `coverage_delta` returns totals of the module only. To see which class improved, the agent has
  to call `find_untested` again.
- In architecture-samples, the total number of branches changed from 489 to 495 between the two
  measurements, although no production code changed. The cause is unknown, so the branch
  percentage of that run compares two different totals.

### The skill

All three modules use JUnit 4 and none uses MockK or Turbine. The agents followed the skill's first
rule, that the module's own conventions win, so the JUnit 5, MockK, and Turbine sections of the
guide were never exercised. This evaluation says nothing about them.

## Limits

- **One run per repository.** There is no variance estimate. A second run could differ.
- **No control run.** No agent did the same task without the kit, so these numbers do not show
  that the kit makes an agent better. They show what an agent did with it.
- **Small tasks.** Three classes per repository, in modules I chose after looking at their
  coverage.
- **Test quality was not reviewed.** I checked the counts, the results, and where the files were
  written. I did not review the 68 tests line by line, and no mutation
  testing was done. Coverage shows that lines ran, not that assertions are meaningful.
- **One agent, one model family.** Other agents may behave differently.
- **Not a native MCP client.** The agent reached the server through a command-line bridge. The
  server and the protocol were real. The agent's own MCP client was not involved.
- **Warm caches.** The first build of a repository took between three and seven minutes on this
  machine. The measured runs came after it.
- **One repository belongs to the author.**

## Reproduce

```bash
npm ci && npm run build
git clone --depth 1 https://github.com/android/nowinandroid.git evals/.ws/nia
```

Fill in [`evals/agent-brief.md`](../evals/agent-brief.md) for the repository, give it to an agent
in an empty context, and summarize the log when the agent is done:

```bash
node evals/summarize.ts --log evals/.ws/runs/nia.jsonl --project evals/.ws/nia
```

The test files that the agents wrote are not part of this repository.
