# Evaluation

What an AI coding agent achieved with this kit on three real Android repositories, how that was
measured, and what went wrong.

Builds A to D in this document and in the result file names are development builds of version 0.2.0,
made after 0.1.0 and in that order.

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

These numbers come from one run per repository. Two later comparisons with a control, one on
[neuroshield-core](#comparison-with-a-control) and one on
[architecture-samples](#comparison-on-architecture-samples), found no advantage of the kit: in
both, the agent without the kit wrote more tests, reached higher line coverage, and finished
sooner. Later comparisons of development builds C and D on architecture-samples found that runs with the
kit covered more lines than controls with one of two agents, but every measured kit run took
longer. Read the comparison sections and [Limits](#limits) before quoting the results.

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

## Comparison with a control

On 2026-12-30 the same task was run six times on `:core:security` of neuroshield-core: three times
with the kit and three times without it. In every pair, the agent without the kit wrote more tests,
reached the same or higher coverage, and finished sooner. This comparison does not show that the
kit makes an agent better at this task.

### Method of the comparison

Both arms had the same repository commit (`e0ef887`), module, number of classes, agent, and
machine as the first run on this repository. Each run was one sub-agent with an empty context, in
a fresh clone in its own directory.

- **Kit runs** received [`evals/agent-brief.md`](../evals/agent-brief.md) and the kit at commit
  `8113f28`, which is the published version 0.1.0. The brief is the one of the first runs, plus the
  start mark described below.
- **Control runs** received [`evals/control-brief.md`](../evals/control-brief.md): the same task,
  steps, and rules, without the skill and without the tools. The agent's only way to run Gradle
  was [`evals/gradle-call.ts`](../evals/gradle-call.ts), which passes its arguments to the Gradle
  wrapper, shows Gradle's output unchanged, and logs the call and the JUnit XML reports that the
  call wrote. The brief does not mention the kit, and the command ran from a copy outside the kit's
  directory.
- **Order:** control, kit, control, kit, control, kit, one run at a time.
- **Coverage** was measured by the harness for both arms, with `find_untested`, before and after
  each run. Every run started at 144 of 272 lines (52.9%) and 47 of 136 branches (34.6%).
- **Time** runs from a mark that the agent writes as its first action to the end of its last call.
  In a kit run it includes the `coverage_delta` and `find_untested` calls, which a control run does
  not make. They took 21 to 27 seconds per run.

### Results of the comparison

|                                 | Control 1 | Control 2 | Control 3 | Kit 1    | Kit 2    | Kit 3    |
| ------------------------------- | --------- | --------- | --------- | -------- | -------- | -------- |
| Classes tested                  | 3         | 3         | 3         | 3        | 3        | 3        |
| Tests written                   | 58        | 51        | 45        | 33       | 33       | 35       |
| Test files that did not compile | 0         | 0         | 0         | 0        | 0        | 0        |
| Passed on first run             | 58 of 58  | 51 of 51  | 45 of 45  | 32 of 33 | 32 of 33 | 35 of 35 |
| Tests ignored at the end        | 0         | 0         | 0         | 1        | 1        | 1        |
| Lines covered, of 272           | 204       | 217       | 201       | 197      | 197      | 197      |
| Line coverage                   | 75.0%     | 79.8%     | 73.9%     | 72.4%    | 72.4%    | 72.4%    |
| Branch coverage                 | 72.1%     | 58.8%     | 58.1%     | 58.1%    | 58.1%    | 58.1%    |
| Calls                           | 4         | 4         | 4         | 8        | 8        | 9        |
| Calls that ran tests            | 4         | 4         | 4         | 5        | 5        | 5        |
| Time from the start mark        | 434 s     | 365 s     | 317 s     | 500 s    | 438 s    | 397 s    |
| Time inside calls               | 33 s      | 19 s      | 20 s      | 64 s     | 92 s     | 51 s     |

No run changed a file outside the module's `src/test/` directory. The summaries are in
[`evals/results/2026-12-30/`](../evals/results/2026-12-30).

### What the comparison shows

- **Both arms wrote tests that compile and pass.** No test file failed to compile in any run. The
  only failures on a first run were one test in each of two kit runs.
- **The kit did not change what was tested.** All six runs chose the same three classes. The module
  has 11 classes, and the agent without the kit found the gaps by reading the code.
- **The control runs wrote more.** They wrote 45 to 58 tests against 33 to 35, and covered 4 to 20
  more lines. Control 1 reached its extra branches by overwriting `static final` fields of
  `android.os.Build` through `sun.misc.Unsafe`. No other run did that.
- **The kit runs were more uniform.** All three ended at the same 197 covered lines.
- **Each kit run left one ignored test, and no control run did.** The test asserts a behavior that
  the code does not have, and the brief asks the agent to keep such a test and mark it ignored. The
  details are specific to the author's project and are not published here. In Kit 3 that test never
  ran before it was ignored. Two of the three control agents described the same finding in their
  report and wrote no test for it.
- **The kit runs took longer.** Each took 66 to 80 seconds longer than the control run before it.
- **`find_untested` gave little help here.** All three kit agents reported that its line numbers
  were wrong for this module. The problems are listed under
  [What went wrong](#problems-the-agents-reported-with-the-tools).

### Limits of the comparison

- **One small module.** It has 272 lines, no view models, and neither MockK nor Turbine. What the
  kit is meant to help with, such as finding untested classes in a large module, the task names of
  a module with flavors, and library conventions, had little to do here. The comparison says
  nothing about such modules.
- **Three runs per arm.** That is enough to see that the arms overlap or differ by a wide margin,
  and too few for a statistical test.
- **The order was fixed.** The control run always came first in a pair, and the times of both arms
  fell during the session.
- **A test count is not test quality.** Nobody reviewed the 255 tests of these six runs, and no
  mutation testing was done.
- **The control was isolated by its brief, not by a sandbox.** The kit was on the same machine.
  Control 3 reported that it created and deleted one stray file outside the project.
- **The two briefs set different limits.** The control brief allowed 25 Gradle calls. The kit brief
  allowed 25 tool calls, and the kit agents counted every file they read or wrote against it: they
  reported 23 or 24 calls each. The kit runs therefore had less room to write tests. The brief now
  counts only calls of the harness command.

### After the changes to the kit

The comparison led to development build A of the kit. `find_untested` now gives
each class its own line numbers, returns the lines in which a branch was not taken, and takes
`className` to show what the tests of one class still miss. The skill asks for that check after a
test class passes, and forbids tests that cannot fail and state changed through reflection. Two
runs repeated the task with this build. The second run had the
corrected limit.

|                          | Build A, run 1 | Build A, run 2 |
| ------------------------ | -------------- | -------------- |
| Tests written            | 43             | 43             |
| Passed on first run      | 41 of 43       | 42 of 43       |
| Tests ignored at the end | 2              | 1              |
| Lines covered, of 272    | 198            | 198            |
| Line coverage            | 72.8%          | 72.8%          |
| Branch coverage          | 58.1%          | 58.1%          |
| Calls                    | 9              | 11             |
| Calls that ran tests     | 5              | 5              |
| Time from the start mark | 507 s          | 506 s          |

The runs wrote 43 tests where version 0.1.0 wrote 33 to 35, and coverage did not change. They are
still below the control runs in tests, in coverage, and in speed. Run 2 called `find_untested` for
each of its three classes and added no test afterwards: it reported that every line left needs a
device, a mocking library that the module does not have, or the forbidden reflection. Neither run
used reflection or `Unsafe`. The result of the comparison stands: on this module the kit does not
make the agent write more or faster, and whether its tests are better was not measured.

## Comparison on architecture-samples

Later on 2026-12-30, the comparison was repeated on `:app` of architecture-samples with version
development build B of the kit. On this module too, the comparison found no advantage of the kit. In all three
pairs, the control added more tests, covered more lines, and finished in about half the time.

### Method of the second comparison

Both arms used architecture-samples at commit `ee66e15`, module `:app`, variant `debug`: 1,553
lines and 489 branches as Kover measures them at the start. Every run started at 290 lines covered
and 1,263 missed (18.7%), and 90 branches covered and 399 missed (18.4%).

- **Kit runs** received [`evals/agent-brief.md`](../evals/agent-brief.md) and the kit at commit
  of development build B, which adds `printedExceptions` and `testFindings` to `run_tests` and
  the tool `check_tests`.
- **Control runs** received [`evals/control-brief.md`](../evals/control-brief.md) and
  `evals/gradle-call.ts`, as in the first comparison. The control was isolated by its brief, not
  by a sandbox.
- **Task:** 3 classes per run, limit 25 calls, each run in a fresh clone.
- **Agent:** one sub-agent per run with an empty context, model `gemini-helium` at its `high`
  thinking setting, run through a different agent product than the earlier measurements in this
  document. Because the agent product and model differ, these numbers cannot be compared with the
  earlier runs on other repositories or with the first comparison; only the two arms of this
  comparison can be compared with each other.
- **Order and accounts:** control 1, kit 1, kit 2, control 2, control 3, kit 3, one run at a time
  on the machine. The runs used two accounts of the same service with the same model and setting,
  because the first account ran out of quota: control 1, kit 1, and kit 2 ran on the first; control
  2, control 3, and kit 3 ran on the second. One more control run was started on the first account
  and stopped on the quota limit before it called Gradle or wrote a file; it was discarded and
  replaced by control 2.
- **Coverage** was measured by the harness before and after every run in the same way for both
  arms.

### Results of the second comparison

|                                 | Control 1 | Control 2 | Control 3 | Kit 1    | Kit 2    | Kit 3    |
| ------------------------------- | --------- | --------- | --------- | -------- | -------- | -------- |
| Classes tested                  | 3         | 3         | 3         | 3        | 3        | 3        |
| Tests added                     | 28        | 24        | 25        | 14       | 13       | 18       |
| Test files that did not compile | 0         | 0         | 0         | 0        | 0        | 0        |
| Passed on the first run         | 28 of 28  | 24 of 24  | 25 of 25  | 14 of 14 | 13 of 13 | 18 of 18 |
| Lines covered after, of 1,553   | 320       | 321       | 320       | 308      | 308      | 308      |
| Line coverage after             | 20.6%     | 20.7%     | 20.6%     | 19.8%    | 19.8%    | 19.8%    |
| Branch coverage after           | 20.4%     | 22.6%     | 20.4%     | 20.4%    | 20.4%    | 20.4%    |
| Gradle or tool calls            | 4         | 4         | 4         | 11       | 10       | 11       |
| Seconds from the start mark     | 151       | 114       | 111       | 256      | 209      | 258      |
| Time inside calls               | 41 s      | 34 s      | 36 s      | 111 s    | 102 s    | 134 s    |

No run changed a file outside the module's `src/test/` directory. The branch total moved from 489
to 495 between the before and after harness measurements in all six runs. The summaries are in
[`evals/results/2026-12-30/`](../evals/results/2026-12-30).

All three kit runs chose `AddEditTaskViewModel` (79.6% → 98.0% line coverage),
`TaskDetailViewModel` (87.5% → 97.9%), and `StatisticsViewModel` (80.8% → 96.2%). Those three
already had tests; the kit brief tells the agent to prefer classes that `find_untested` gives the
priority `viewmodel`. Because existing test files could not be changed under the rules, each kit
run added a second test class per view model. All three control runs passed over the view models
because they already had tests, and chose classes with no test: `TaskNetworkDataSource` and
`SimpleCountingIdlingResource` in all three, `ModelMappingExt` in control 1 and 3, and `Task` in
control 2.

In the kit logs, all 12 `run_tests` calls across the three runs returned empty `printedExceptions`
and empty `testFindings`, and no kit run called `check_tests` on its own. The `coverage_delta` and
`find_untested` calls took 63 to 88 seconds per kit run (kit 1: 73 s, kit 2: 63 s, kit 3: 88 s).

### Review of the tests

After the runs, one reviewer agent (same model `gemini-helium`, empty context) examined the added
tests of all six runs under neutral labels, without being told which arm a run belonged to or how
the runs were produced. Before reading any test, the reviewer wrote four mutants (each a small
change of observable behavior) for each of the seven production classes that any run had tested,
28 mutants in all. For each mutant it ran the module's pre-existing tests (the baseline), and then,
for each run that tested the mutated class, only that run's test class: 100 Gradle calls in all,
with no compile failure. Then it read every added test and classified it as sound, weak, or wrong.
The review and mutant definitions are in
[`evals/results/2026-12-30/architecture-samples.review.md`](../evals/results/2026-12-30/architecture-samples.review.md)
and
[`architecture-samples.mutants.md`](../evals/results/2026-12-30/architecture-samples.mutants.md).

|                                    | Control 1  | Control 2  | Control 3  | Kit 1      | Kit 2      | Kit 3      |
| ---------------------------------- | ---------- | ---------- | ---------- | ---------- | ---------- | ---------- |
| Tests                              | 28         | 24         | 25         | 14         | 13         | 18         |
| Sound / weak / wrong               | 28 / 0 / 0 | 24 / 0 / 0 | 25 / 0 / 0 | 13 / 1 / 0 | 11 / 2 / 0 | 16 / 2 / 0 |
| Mutants killed, of 12              | 12         | 12         | 12         | 11         | 10         | 11         |
| Killed among those baseline missed | 8 of 8     | 10 of 10   | 8 of 8     | 7 of 8     | 7 of 8     | 7 of 8     |

### What the second comparison shows

- **The control runs added more tests, covered more lines, and finished sooner.** The difference
  came from which classes were chosen: the kit, through the priority order of `find_untested` and
  the brief's instruction to prefer view models, sent the agent to classes that were already mostly
  covered. Whether tests on view-model logic are worth more than tests on untested helper classes
  is a judgment this measurement does not settle.
- **The mutant counts of the two arms are not a like-for-like comparison.** The arms tested
  different classes with different baseline coverage, as the reviewer also notes. What the probe
  shows is that every run's tests killed most or all of the mutants in the code they targeted, and
  that the kit runs' tests were not empty additions: they killed 7 of the 8 view-model mutants that
  the project's own tests missed.
- **One view-model mutant survived every kit run.** `StatisticsViewModel-1` changes the `uiState`
  initial value from `isLoading = true` to `isLoading = false`. No kit run checked
  `uiState.value.isLoading` before starting collection. It also survived the project's pre-existing
  `StatisticsViewModelTest.loadTasks_loading`, which initializes a local
  `var isLoading: Boolean? = true` and asserts it right after `launch { uiState.collect { ... } }`,
  before the coroutine executes on `StandardTestDispatcher`, so it checks its own local default
  instead of `uiState`'s initial value.
- **All five weak tests were in kit runs.** In each of the three kit runs, the test for new-task
  initialization checks default state against an eager dispatcher, which would still pass if
  `loadTask` ran with an empty or missing id. In kit 2 and kit 3, the missing-task `setCompleted`
  test checks `uiState` where `Async.Error` masks `userMessage` without spying on `completeTask`
  or `activateTask`. Each weak test contains assertions, so the static checks of development build B
  cannot see these gaps; `check_tests` and `testFindings` reporting nothing is consistent with
  them.
- **The new checks in development build B had nothing to catch.** No run used reflection or `sun.misc.Unsafe`,
  dropped an exception, or ignored or disabled a test. This comparison therefore says nothing about
  whether `printedExceptions`, `testFindings`, or `check_tests` help when there is something to
  catch.
- **The classification is a single reviewer's judgment.** The mutant results are measurements; the
  sound, weak, and wrong counts are one judgment pass by a reviewer using the same model as the
  agents under test.

### Limits of the second comparison

- **Three runs per arm, one module, one model.** That is enough to show a consistent direction on
  this module, not to generalize across modules or models.
- **Two accounts.** Because the first account hit its quota limit after control 1, kit 1, and kit
  2, the remaining three runs used a second account of the same service, and one discarded control
  run hit the limit before starting work.
- **Different briefs beyond the tools.** The kit brief prescribes the choice order (prefer
  `viewmodel` priority from `find_untested`); the control brief only suggests one.
- **Coverage calls add time only to the kit arm.** The kit runs spent 63 to 88 seconds in
  `coverage_delta` and `find_untested` calls that the control is told not to make, which accounts
  for much of the time difference.
- **Control isolation.** As in the first comparison, the control was isolated by its brief, not by
  a sandbox.
- **Four mutants per class and one reviewer.** Four hand-written mutants per class is a small
  probe, and the reviewer used the same model as the agents under test in a single pass.

## Comparison on architecture-samples, builds C and D

### Method of the later comparison

The repository, commit, module, variant, three-class task, 25-call limit, fresh-clone setup, and
before/after harness coverage were the same in every run: architecture-samples `ee66e15`, `:app`,
`debug`, 290 of 1,553 lines covered (18.7%) and 90 of 489 branches covered (18.4%) at the start.
Coverage was measured by the harness before and after in the same way for both arms.

Two agents took part. Agent A was `gemini-helium` at the `high` thinking setting; its three
existing control runs from the build B comparison were the controls for it. Agent B was GitHub
Copilot's coding agent in autonomous mode with automatic model choice. The application did not
report the model. Agent B received the brief as a file in a temporary directory and Agent A received
the brief text in its task; the brief text was the same.

Agent B ran control 1, kit build C run 1, kit build C run 2, control 2, control 3, and kit build C run
3 in that order. One day later it ran kit build D runs 1 to 3. The build D runs are compared with the
three control runs of the day before. Agent A ran one run with build C.

Agent B's kit build C and build D runs tested `TaskNetworkDataSource`,
`SimpleCountingIdlingResource`, and `AddEditTaskViewModel`; agent A's kit run tested the same three
classes. Agent B's control runs tested `Task`, `Async`, and `LocalTask` in control 1;
`SimpleCountingIdlingResource`, `AddEditTaskViewModel`, and `TaskDetailViewModel` in control 2;
and `AddEditTaskViewModel`, `TaskDetailViewModel`, and `StatisticsViewModel` in control 3.
Run `x3kb` also tested `DefaultTaskRepository`, so it had four classes and is not like for like
with the other runs.

The build C workflow ordered `find_untested` by missed lines instead of class kind, removed
generated classes, and returned class coverage from `run_tests`, so one class run could take three
Gradle-related calls. It also reduced result text. Build D ranked local-unit-test-unreachable
classes last with a reason, removed module-inapplicable convention text, and added
`mutation_check`. No development build D run called `mutation_check`.

### Results of the later comparison

| Run             | Arm     | Kit | Tests | Lines after | Branches after | Calls | Seconds from start | Inside calls | Output characters |
| --------------- | ------- | --- | ----: | ----------: | -------------: | ----: | -----------------: | -----------: | ----------------: |
| B control 1     | control | -   |    14 |         293 |            103 |     4 |                136 |           42 |            18,757 |
| B control 2     | control | -   |    12 |         315 |            105 |     7 |                219 |           82 |            32,194 |
| B control 3     | control | -   |    11 |         308 |            100 |     7 |                254 |          124 |            31,507 |
| B kit build C 1 | kit     | C   |     7 |         324 |            101 |     7 |                304 |          149 |            12,666 |
| B kit build C 2 | kit     | C   |     7 |         324 |            102 |    13 |                393 |          227 |            30,698 |
| B kit build C 3 | kit     | C   |    13 |         338 |            107 |    14 |                549 |          287 |            28,190 |
| B kit build D 1 | kit     | D   |     8 |         326 |            102 |     6 |                271 |          194 |            10,518 |
| B kit build D 2 | kit     | D   |     9 |         328 |            102 |     7 |                415 |          221 |            11,395 |
| B kit build D 3 | kit     | D   |    12 |         328 |            103 |     6 |                292 |          193 |            10,507 |
| A kit build C   | kit     | C   |    20 |         328 |            104 |     6 |                243 |          137 |            10,436 |

The control counts for agent A were 28, 24, and 25 tests, with 320, 321, and 320 lines covered
after, 151, 114, and 111 seconds from the start, and 41, 34, and 36 seconds inside calls.

In build C, agent B's wasted attempts went to `TodoNavigationActions`, which build C ranked first.
The logs contain 1, 6, and 4 `run_tests` calls in runs 1, 2, and 3 whose test name ends in
`TodoNavigationActionsTest`; they failed through build or test failures before the agent gave it
up. Agent A skipped the class at once. In build D, `TodoNavigationActions` ranked last and none of
the three logs had a call to it; every `run_tests` call passed.

In build D, each `run_tests` call with `classUnderTest` took 38 to 51 seconds. The tool ran the
filtered test task and a full-module Kover report inside the call, so the kit runs spent more time
inside calls than controls with fewer calls. In version 0.2.0, this was resolved by running only the
module's Kover report task and narrowing JUnit XML in memory, cutting median runtime on this module
from 132.2 s to 40.2 s (see [Decision 21](decisions.md#21-run-tests-and-measure-coverage-in-one-gradle-build)).

### Text and context

A thread script counted the characters taken in and produced and estimated cumulative context.
Characters are not tokens. The application stores only the last 8,000 characters of command output
and file reads in both arms, so taken-in counts are low in both; system prompts and tool schemas
are absent; the estimate counts every item the agent produced.

| Agent                   | Taken in                   | Produced                 | Estimated cumulative context |
| ----------------------- | -------------------------- | ------------------------ | ---------------------------- |
| B control 1 / 2 / 3     | 109,095 / 112,145 / 95,899 | 17,656 / 27,691 / 27,314 | 2.52 / 3.72 / 3.17 million   |
| B kit build C 1 / 2 / 3 | 73,195 / 83,897 / 107,407  | 29,226 / 32,386 / 44,994 | 2.78 / 3.28 / 5.81 million   |
| A control 1 / 2 / 3     | 115,827 / 91,094 / 102,057 | 37,117 / 32,546 / 34,511 | 3.18 / 2.57 / 2.97 million   |
| A kit build B 1 / 2 / 3 | 98,055 / 91,351 / 98,972   | 44,020 / 42,193 / 42,281 | 4.17 / 4.00 / 4.43 million   |
| A kit build C           | 84,770                     | 37,983                   | 3.22 million                 |

### Review of the tests

For the second blind review, a reviewer agent examined tests from seven runs under labels A to G:
A=`x2k`, B=`x3c`, C=`t4k1`, D=`x1c`, E=`x3kb`, F=`x2c`, G=`x1k`. It reused 28 fixed mutants from
the first review and wrote mutants for `Async`, `LocalTask`, and `DefaultTaskRepository`. For each
of 28 fixed or new mutants, it ran baseline and run-specific module tests: 146 Gradle calls. It
classified every added test as sound, weak, or wrong.

Six of its own mutants were not valid behavior changes: two `Async` mutants changed `val` to `var`
and four `LocalTask` mutants added constructor defaults. They are left out below; the only row
that changes is B control 1, from 3 of 10 to 3 of 4 mutants killed.

| Run             | Tests | Sound / weak / wrong | Killed / tried | Killed baseline missed |
| --------------- | ----: | -------------------: | -------------: | ---------------------: |
| B control 1     |    14 |           13 / 1 / 0 |          3 / 4 |                  2 / 2 |
| B control 2     |    12 |           11 / 1 / 0 |         9 / 12 |                  8 / 9 |
| B control 3     |    11 |            9 / 2 / 0 |         4 / 12 |                  3 / 8 |
| B kit build C 1 |     7 |            6 / 1 / 0 |         8 / 12 |                 7 / 11 |
| B kit build C 2 |     7 |            6 / 1 / 0 |         8 / 12 |                 7 / 11 |
| B kit build C 3 |    13 |           13 / 0 / 0 |        10 / 16 |                10 / 13 |
| A kit build C   |    20 |           18 / 2 / 0 |        12 / 12 |                11 / 11 |

The first review found 12 of 12 mutants killed in each of agent A's three controls, with 8, 10,
and 8 killed among mutants the baseline missed.

Three kit build D runs were then probed with the twelve fixed mutants for
`AddEditTaskViewModel`, `TaskNetworkDataSource`, and `SimpleCountingIdlingResource`. Nobody
classified these tests as sound or weak, and this was not a blind probe.

| Run             | Tests | Killed / 12 | Killed among 11 baseline missed |
| --------------- | ----: | ----------: | ------------------------------: |
| B kit build D 1 |     8 |           9 |                               9 |
| B kit build D 2 |     9 |           9 |                               9 |
| B kit build D 3 |    12 |          11 |                              10 |

The baseline killed `AddEditTaskViewModel-1` and missed the other eleven. Runs 1 and 2 missed
`AddEditTaskViewModel-1` and `-4` and `TaskNetworkDataSource-4`; run 3 missed only
`TaskNetworkDataSource-4`. Full review and probe files are in
[`evals/results/2026-12-31/`](../evals/results/2026-12-31).

### What the later comparison shows

- With agent B, every kit build C and build D run covered more lines than every control run: 324-338
  against 293-315. The kit selected the same three classes every time, while controls selected
  different sets including data-holder types.
- Kit runs generally added fewer tests than controls. In two of three kit build C runs they killed
  more mutants missed by baseline tests (7, 7, 10 against 2, 8, 3 control counts); the three
  development build D runs killed 9, 9, and 10 of 12. Arms tested different classes and each class has four
  mutants, so these counts are not like for like.
- Agent A's one kit build C run covered 328 lines against 320-321 in control runs, with 20 tests
  against 24-28. It is one run. It does not change the earlier finding that this agent chooses
  classes well without the kit.
- Kit runs took longer in every pair. The factors ranged from about 1.2 to 2.5 when computed from
  seconds at the start mark.
- The build C change did not consistently reduce whole-thread text: cumulative-context estimates
  were higher in two of three agent B pairs. In build D, harness output was lower than controls,
  but whole-thread text was not measured.
- The build D unreachable-class change did what it was for: no wasted call went to the unreachable
  class and calls fell from 7, 13, 14 to 6, 7, 6.
- Nothing here measures `mutation_check`, `check_tests`, or `printedExceptions` in use.

### Limits of the later comparison

- One module of one repository; three runs per arm at most, and only one agent A kit build C run.
- Agent B's model was not known and could vary.
- Kit build D runs were compared with control runs from the day before.
- Kit and control briefs differed in more than the tools.
- `x3kb` tested four classes.
- Mutant counts used four mutants per class. The review was one pass by one agent, and six mutants
  were invalid. The build D probe was not blind and has no test classification.
- Agent B's control was isolated by its brief, not by a sandbox.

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

Reported in the comparison and fixed in version 0.2.0:

- `find_untested` gave the same `missedLines` to every class of one source file, so the numbers
  were wrong for all but one of them. The list was also cut off, with no way to get the rest.
- `find_untested` matched a class to its test file by name only. A class that is tested by a file
  with another name appeared to have no test. It now returns `otherTestFiles`.
- `find_untested` said nothing about a class whose methods are all called but whose branches are
  not all covered. It now returns `partlyCoveredLines`.
- `find_untested` reported two missed lines for an interface whose lines were all covered. They
  belonged to the copy of the interface that the Kotlin compiler writes for Java callers.
- `run_tests` with `classUnderTest` ran Gradle twice (one filtered test run and one full-module Kover
  report), adding 38 to 51 seconds per call in build C/D. In version 0.2.0, `run_tests` runs one
  Gradle invocation (the Kover report task) and narrows the JUnit XML to the filter ([Decision 21](decisions.md#21-run-tests-and-measure-coverage-in-one-gradle-build)).

Not fixed:

- `find_untested` does not flag a class that needs a device, such as one that uses the Android key
  store.
- `untestedMethods` names private methods, which a test cannot call.
- `otherTestFiles` lists a file that only mentions the class, for example in a comment.
- An interface with a companion factory, and a Kotlin file class that holds one private function,
  appear as separate entries.
- `coverage_delta` returns totals of the module only. To see which class improved, the agent has
  to call `find_untested` again.
- In architecture-samples, the total number of branches changed from 489 to 495 between the two
  measurements, although no production code changed. The cause is unknown, so the branch
  percentage of that run compares two different totals.

Reported in the second comparison (on architecture-samples, development build B) and not fixed:

- `find_untested` lists classes generated by Hilt and Dagger (`*_Factory`, `hilt_aggregated_deps.*`,
  with no source file) and dependency-injection modules as candidates (fixed in build C by generated
  and DI-module filtering).
- `find_untested` reports branches that the Kotlin compiler generates at coroutine suspension
  points, and branches that cannot be reached, in the same way as untested logic. During each kit
  run, the number of branches Kover reported grew by two when a view model method ran for the first
  time, moving the module total from 489 to 491, 493, and 495 within each run (reported in all
  three kit runs).
- `test_conventions` returns the general JUnit 5, MockK, and Turbine guide for a module that uses
  JUnit 4 and Truth (fixed in build D by module and library detection).
- `find_untested` returned an empty `missedLines` for some classes without saying why (reported in
  kit 1; fixed in build C by `missedLinesNote` and source-file filtering).

### The skill

All three modules use JUnit 4 and none uses MockK or Turbine. The agents followed the skill's first
rule, that the module's own conventions win, so the JUnit 5, MockK, and Turbine sections of the
guide were never exercised. This evaluation says nothing about them.

## Limits

- **One run per repository in the first table.** Only neuroshield-core was run again, in the
  comparison.
- **A control on two modules only.** On both neuroshield-core `:core:security` and
  architecture-samples `:app`, the kit did not improve the result. No agent did the task without
  the kit on Now in Android, so its numbers show what an agent did with the kit, not that the kit
  made it better.
- **Small tasks.** Three classes per repository, in modules I chose after looking at their
  coverage.
- **Limited test-quality review.** The tests of the first runs (68 tests) and of the first
  comparison (255 tests plus the two development build A runs) were not reviewed, and no mutation testing was
  done on them. The tests of the second comparison (architecture-samples) were reviewed once with
  28 mutants, by a single reviewer using the same model as the agents under test. Coverage shows
  that lines ran, not that assertions are meaningful.
- **One agent and model per comparison.** The first runs and the first comparison used one agent
  product and model family; the second comparison used a different agent product and the model
  `gemini-helium`. Other agents and models may behave differently.
- **Not a native MCP client.** The agent reached the server through a command-line bridge. The
  server and the protocol were real. The agent's own MCP client was not involved.
- **Warm caches.** The first build of a repository took between three and seven minutes on this
  machine. The measured runs came after it.
- **One repository belongs to the author.**
- **Later build C and build D comparisons.** The later agent B measurements used three runs per arm
  for build C and build D, while agent A had one kit build C run. Agent B's model was not reported and
  could vary; the build D controls were run the day before. The build D review was non-blind and
  classified no tests. The later results do not measure `mutation_check`, `check_tests`, or
  `printedExceptions` in use.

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

For a control run, fill in [`evals/control-brief.md`](../evals/control-brief.md) instead, and
summarize its log with `evals/summarize-gradle.ts`. [`evals/README.md`](../evals/README.md)
describes both kinds of run. Summaries from both comparisons are in
[`evals/results/2026-12-30/`](../evals/results/2026-12-30), alongside the review and mutant list
for the architecture-samples comparison. The later
[`evals/results/2026-12-31/`](../evals/results/2026-12-31) directory contains the agent B
build C/D runs and agent A development build C run, plus the second review and development build D probe.

The test files that the agents wrote are not part of this repository.
