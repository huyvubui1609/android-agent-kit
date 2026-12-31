# Blind Unit-Test Review (architecture-samples)

The labels that the reviewer saw (A to F) have been replaced with the run names (`kit 2`, `control 1`, `control 3`, `kit 1`, `control 2`, `kit 3`).

All 28 mutants were defined in `architecture-samples.mutants.md` before any file under `runs/` was read. All 100 Gradle calls (28 baseline + 72 run checks) ran sequentially via `gradle-call.ts` with zero compile failures, zero retries, and zero infrastructure errors.

## Summary by Run

| Run | Classes tested | Tests | Sound | Weak | Wrong | Mutants killed / tried | New kills over baseline |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| kit 2 | `AddEditTaskViewModel`, `StatisticsViewModel`, `TaskDetailViewModel` | 13 | 11 | 2 | 0 | 10 / 12 | 7 / 8 |
| control 1 | `ModelMappingExt`, `TaskNetworkDataSource`, `SimpleCountingIdlingResource` | 28 | 28 | 0 | 0 | 12 / 12 | 8 / 8 |
| control 3 | `ModelMappingExt`, `TaskNetworkDataSource`, `SimpleCountingIdlingResource` | 25 | 25 | 0 | 0 | 12 / 12 | 8 / 8 |
| kit 1 | `AddEditTaskViewModel`, `StatisticsViewModel`, `TaskDetailViewModel` | 14 | 13 | 1 | 0 | 11 / 12 | 7 / 8 |
| control 2 | `Task`, `TaskNetworkDataSource`, `SimpleCountingIdlingResource` | 24 | 24 | 0 | 0 | 12 / 12 | 10 / 10 |
| kit 3 | `AddEditTaskViewModel`, `StatisticsViewModel`, `TaskDetailViewModel` | 18 | 16 | 2 | 0 | 11 / 12 | 7 / 8 |

*`New kills over baseline` counts mutants killed by the run that survived the pre-existing `:app:testDebugUnitTest` suite.*

## Mutant Matrix

| Mutant | Baseline | kit 2 | control 1 | control 3 | kit 1 | control 2 | kit 3 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `AddEditTaskViewModel-1` | killed | killed | — | — | killed | — | killed |
| `AddEditTaskViewModel-2` | survived | killed | — | — | killed | — | killed |
| `AddEditTaskViewModel-3` | survived | killed | — | — | killed | — | killed |
| `AddEditTaskViewModel-4` | survived | killed | — | — | killed | — | killed |
| `StatisticsViewModel-1` | survived | survived | — | — | survived | — | survived |
| `StatisticsViewModel-2` | survived | killed | — | — | killed | — | killed |
| `StatisticsViewModel-3` | survived | killed | — | — | killed | — | killed |
| `StatisticsViewModel-4` | killed | survived | — | — | killed | — | killed |
| `TaskDetailViewModel-1` | survived | killed | — | — | killed | — | killed |
| `TaskDetailViewModel-2` | killed | killed | — | — | killed | — | killed |
| `TaskDetailViewModel-3` | survived | killed | — | — | killed | — | killed |
| `TaskDetailViewModel-4` | killed | killed | — | — | killed | — | killed |
| `ModelMappingExt-1` | killed | — | killed | killed | — | — | — |
| `ModelMappingExt-2` | killed | — | killed | killed | — | — | — |
| `ModelMappingExt-3` | killed | — | killed | killed | — | — | — |
| `ModelMappingExt-4` | killed | — | killed | killed | — | — | — |
| `TaskNetworkDataSource-1` | survived | — | killed | killed | — | killed | — |
| `TaskNetworkDataSource-2` | survived | — | killed | killed | — | killed | — |
| `TaskNetworkDataSource-3` | survived | — | killed | killed | — | killed | — |
| `TaskNetworkDataSource-4` | survived | — | killed | killed | — | killed | — |
| `SimpleCountingIdlingResource-1` | survived | — | killed | killed | — | killed | — |
| `SimpleCountingIdlingResource-2` | survived | — | killed | killed | — | killed | — |
| `SimpleCountingIdlingResource-3` | survived | — | killed | killed | — | killed | — |
| `SimpleCountingIdlingResource-4` | survived | — | killed | killed | — | killed | — |
| `Task-1` | killed | — | — | — | — | killed | — |
| `Task-2` | survived | — | — | — | — | killed | — |
| `Task-3` | killed | — | — | — | — | killed | — |
| `Task-4` | survived | — | — | — | — | killed | — |

## Notes Checked Across All Runs

- **Reflection / `sun.misc.Unsafe`**: None in any run.
- **Caught-and-dropped exceptions**: None in any run. The only `catch` block is in control 3's `SimpleCountingIdlingResourceTest.decrementBelowZero_throwsIllegalStateException`, which uses `fail(...)` and asserts `e.message`.
- **Ignored / disabled tests**: None in any run.
- **Non-test changes**: None; each run directory contains only its three new test files.
- **Double-checked surprising result**: `StatisticsViewModel-1` (`initialValue = StatisticsUiState(isLoading = false)`) unexpectedly survived the baseline suite. Inspecting `StatisticsViewModelTest.loadTasks_loading` confirmed why: it initializes `var isLoading: Boolean? = true` and asserts `isLoading` is `true` right after `launch { uiState.collect { ... } }`, before the coroutine has executed on `StandardTestDispatcher`, so it checks its own local default instead of `uiState`'s initial value.

## Per-Run Assessments

### kit 2
kit 2 added 13 tests across the three ViewModels (`AddEditTaskViewModel`, `StatisticsViewModel`, `TaskDetailViewModel`): 11 sound, 2 weak, 0 wrong, killing 10/12 mutants (7/8 that survived baseline). Two tests are weak: `AddEditTaskViewModelAdditionalTest.init_withNullTaskId_leavesDefaultUiState` checks default state against an empty repository (eager `UnconfinedTestDispatcher` execution hides whether `loadTask` ran), and `TaskDetailViewModelAdditionalTest.setCompleted_whenTaskIsMissing_doesNothing` checks an unrelated task id while `Async.Error` masks `userMessage`. `StatisticsViewModel-4` survived because `uiState_whenTasksChange_recomputesPercentages` uses a symmetric 50%/50% split (1 active, 1 completed) and never asserts asymmetric percentages. `StatisticsViewModel-1` also survived because no test reads `uiState.value.isLoading` before collection begins. The files match the project's JUnit 4, Truth, `MainCoroutineRule`, `FakeTaskRepository`, KDoc, and camelCase naming conventions, though they omit the Apache license header. Reachable untested behaviors include new-task-mode empty-field validation, `loadTask` not being called when `taskId == null`, verifying `completeTask`/`activateTask` are skipped when a task is missing, missing `TASK_ID_ARG` throwing `NullPointerException`, `deleteTask()` during `Async.Error`, `refresh()` updating `StatisticsViewModel` state, and `WhileUiSubscribed` timeout behavior.

### control 1
control 1 added 28 tests across `ModelMappingExt`, `TaskNetworkDataSource`, and `SimpleCountingIdlingResource`: 28 sound, 0 weak, 0 wrong, killing 12/12 mutants (8/8 that survived baseline). It covers all 12 mapping functions (single and list, empty lists, active and completed), initial seeded network data, latency via `currentTime`, save replacement and overwriting on consecutive saves, mutex serialization, and idling-resource edge cases including multiple idle cycles and callback replacement. Note that `TaskNetworkDataSourceTest.concurrentSaveAndLoad_areSerializedByMutex` awaits both coroutines directly without asserting mid-flight state at t=0 or t=2000 ms, though FIFO scheduling in `runTest` still makes the assertion (`updatedTasks` and `currentTime == 4000L`) deterministic and mutex-sensitive. All three files follow every project convention including the Apache license header, JUnit 4, Truth, KDoc, `@Before` setup, and camelCase naming. Reachable untested behaviors include non-null `NetworkTask.priority` being ignored in `toLocal()`, `1999L` boundary checks before `SERVICE_LATENCY_IN_MILLIS`, concurrent `loadTasks()` + `loadTasks()`, passing a `MutableList` mutated after `saveTasks()`, registering an idling callback while already idle, double underflow below `-1`, and multi-threaded counter stress.

### control 3
control 3 added 25 tests across the same three classes as control 1: 25 sound, 0 weak, 0 wrong, killing 12/12 mutants (8/8 that survived baseline). Like control 1, it covers all 12 mapping extensions (and explicitly passes non-null `priority = 3` in `networkTaskToLocal_mapsStatusAndDescription`) plus the core `TaskNetworkDataSource` and `SimpleCountingIdlingResource` contracts. Its `TaskNetworkDataSourceTest` checks the exact `1999L`/`2000L` latency boundary for both `loadTasks()` and `saveTasks()` and asserts mid-flight completion states at t=0, t=2000 ms, and t=4000 ms under mutex contention. All three files match the project conventions, including the Apache license header, JUnit 4, Truth, KDoc, `@Before`, and camelCase names; `decrementBelowZero_throwsIllegalStateException` uses `try`/`fail`/`catch` instead of `assertThrows` while still asserting the exception message. Reachable untested behaviors include a second `saveTasks()` overwriting a first `saveTasks()`, concurrent `loadTasks()` + `loadTasks()`, mutating a passed `MutableList` after `saveTasks()`, multiple idle-transition cycles, replacing a registered callback, registering a callback while already idle, double underflow below `-1`, and multi-threaded counter stress.

### kit 1
kit 1 added 14 tests across the same three ViewModels as kit 2 and kit 3: 13 sound, 1 weak, 0 wrong, killing 11/12 mutants (7/8 that survived baseline). Its one weak test, ``AddEditTaskViewModelAdditionalTest.`new task mode starts with empty editable state and does not load existing task` ``, adds an existing task (which would catch loading the wrong id) but still passes if `init` calls `loadTask` with an empty or missing id under the eager test dispatcher. Unlike kit 2 and kit 3, kit 1 spies on `completeTask` and `activateTask` in ``TaskDetailViewModelAdditionalTest.`setCompleted does nothing when no task is loaded` ``, and it kills `StatisticsViewModel-4` via an asymmetric 100%/0% initial assertion. `StatisticsViewModel-1` survived because no test checks `uiState.value.isLoading` before starting collection. kit 1 diverges from project conventions by using backtick sentence test names, omitting copyright headers and KDoc, and constructing repositories inline instead of using `@Before`. Reachable untested behaviors include empty-description validation in new-task mode, intermediate `isLoading = true` when loading a missing task, preserving `isCompleted = true` when updating a completed task, verifying `loadTask` is not called when `taskId == null`, missing `TASK_ID_ARG` throwing `NullPointerException`, `deleteTask()` during `Async.Error`, `uiState` transitioning back to empty on delete, and `WhileUiSubscribed` timeout behavior.

### control 2
control 2 added 24 tests across `Task`, `TaskNetworkDataSource`, and `SimpleCountingIdlingResource`: 24 sound, 0 weak, 0 wrong, killing 12/12 mutants (10/10 that survived baseline). It is the only run that tested `Task` directly, covering `titleForList`, `isActive`, `isEmpty` (all four combinations), and constructor defaults including `isCompleted = false`. Its `TaskNetworkDataSourceTest` checks the `1999L`/`2000L` boundary on `loadTasks()`, consecutive saves, total `4000L` elapsed time for save+load, and mid-flight mutex serialization states; its `SimpleCountingIdlingResourceTest` covers multiple idle cycles and asserts zero callback invocations on underflow. All three files follow every project convention including the Apache license header, JUnit 4, Truth, KDoc, `@Before`, and camelCase naming. Reachable untested behaviors include whitespace-only `title`/`description` in `Task.titleForList` and `Task.isEmpty`, an isolated `1999L` boundary check for `saveTasks()` alone, concurrent `loadTasks()` + `loadTasks()`, mutating a passed `MutableList` after `saveTasks()`, replacing a registered idling callback, registering a callback while already idle, and multi-threaded counter stress.

### kit 3
kit 3 added 18 tests across the same three ViewModels as kit 2 and kit 1: 16 sound, 2 weak, 0 wrong, killing 11/12 mutants (7/8 that survived baseline). Two tests are weak for the same reasons as kit 2: `AddEditTaskViewModelAdditionalTest.init_withoutTaskId_startsWithDefaultStateAndDoesNotLoad` checks defaults against an empty repository under an eager dispatcher, and `TaskDetailViewModelAdditionalTest.setCompleted_whenTaskIsMissing_doesNothingAndShowsNoSnackbar` checks only `uiState` (where `Async.Error` masks `userMessage`) without spying on `completeTask`/`activateTask`. Unlike kit 2 and kit 1, kit 3 covers both empty-title and empty-description validation in new-task mode, missing `TASK_ID_ARG` throwing `NullPointerException`, `deleteTask()` during `Async.Error`, and `StatisticsViewModel` transitioning from completed (0%/100%) back to empty, killing `StatisticsViewModel-4` with both 100%/0% and 75%/25% cases. `StatisticsViewModel-1` survived because no test checks `uiState.value.isLoading` before starting collection. kit 3 follows JUnit 4, Truth, `MainCoroutineRule`, KDoc, `@Before` (in two of three files), and camelCase naming conventions, though it omits the Apache license header. Reachable untested behaviors include verifying `loadTask` is not called when `taskId == null`, verifying `completeTask`/`activateTask` are skipped when a task is missing, preserving `isCompleted = false` on update, repeated `StatisticsViewModel.refresh()` calls, `setCompleted(false)` when a task is missing, `snackbarMessageShown()` after activating a task, and `WhileUiSubscribed` timeout behavior.

## Evidence-Supported Differences (and What Is Too Small to Call)

- **Only two apples-to-apples groups exist**: **kit 1, kit 2, and kit 3** tested the same three ViewModels with pre-existing tests (12 mutants, 8 surviving baseline), and **control 1 and control 3** tested the same three untested classes (12 mutants, 8 surviving baseline). Comparing total kills or new kills over baseline across the kit runs vs the control runs is not valid because the production classes and baseline coverage differ (`ModelMappingExt` had 4/4 mutants already killed by baseline, whereas `TaskNetworkDataSource` and `SimpleCountingIdlingResource` had 0/8).
- **control 1 vs control 3 vs control 2 on shared classes (`TaskNetworkDataSource`, `SimpleCountingIdlingResource`)**: All three killed 8/8 mutants with 0 weak and 0 wrong tests; mutation testing shows no difference among them. In code review, control 3 and control 2 tested exact `1999L`/`2000L` delay boundaries and mid-flight mutex state while control 1 checked final `currentTime`; control 1 tested callback replacement and consecutive saves while control 3 omitted both and control 2 omitted callback replacement.
- **kit 2 vs kit 1 vs kit 3 on the three ViewModels**:
  - **Supported behavior/assertion differences**: kit 1 and kit 3 both killed `StatisticsViewModel-4` (11/12 total, 7/8 new kills over baseline) while kit 2 missed it (10/12 total, 7/8 new kills) because kit 2 used a symmetric 50%/50% task split. In code review, kit 1 is the only ViewModel run that spied on `completeTask`/`activateTask` to genuinely verify the missing-task early return, kit 3 is the only one that tested missing `TASK_ID_ARG`, `deleteTask()` during stream error, and both empty-field checks in new-task mode, and kit 2 and kit 3 both verified the `isLoading` true-to-false transition for missing tasks while kit 1 did not.
  - **Style/convention difference**: kit 1 departed from repository naming (`backtick` sentences), KDoc, and `@Before` setup; kit 2, kit 1, and kit 3 all omitted the Apache license header that control 1, control 3, and control 2 included.
- **Differences too small or resting on too few mutants to mean anything**:
  - **10/12 vs 11/12 (kit 2 vs kit 1 and kit 3)** rests on a single mutant (`StatisticsViewModel-4`, which baseline already killed), and all three killed the exact same 7/8 baseline-surviving mutants and missed the exact same 1 (`StatisticsViewModel-1`).
  - **1 vs 2 weak tests (kit 1 vs kit 2 and kit 3)** rests on a single test case difference (`setCompleted` spying) with 0 wrong tests in all six runs.
  - **Test count (13 vs 14 vs 18; 24 vs 25 vs 28)** does not track mutation kills in either group (control 1: 28, control 3: 25, control 2: 24 all scored 12/12; kit 1: 14 and kit 3: 18 both scored 11/12).
