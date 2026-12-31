**Label note:** A=x2k, B=x3c, C=t4k1, D=x1c, E=x3kb, F=x2c, G=x1k. Six mutants were not valid behavior changes: Async-1 and Async-2 change `val` to `var`, and LocalTask-1 through LocalTask-4 add constructor defaults. They are left out of the counts below. D's control-1 row changes from 3 of 10 to 3 of 4 killed after those six are left out.

# Review Results

| Run | Classes | Tests | Sound | Weak | Wrong | Mutants killed / tried | Mutants killed that baseline did not kill / baseline did not kill |
|---|---|---:|---:|---:|---:|---:|---:|
| x2k | AddEditTaskViewModel, TaskNetworkDataSource, SimpleCountingIdlingResource | 7 | 6 | 1 | 0 | 8/12 | 7/11 |
| x3c | AddEditTaskViewModel, StatisticsViewModel, TaskDetailViewModel | 11 | 9 | 2 | 0 | 4/12 | 3/8 |
| t4k1 | AddEditTaskViewModel, TaskNetworkDataSource, SimpleCountingIdlingResource | 20 | 18 | 2 | 0 | 12/12 | 11/11 |
| x1c | Task, util.Async, data.source.local.LocalTask | 14 | 13 | 1 | 0 | 3/10 | 2/8 |
| x3kb | AddEditTaskViewModel, TaskNetworkDataSource, SimpleCountingIdlingResource, data.DefaultTaskRepository | 13 | 13 | 0 | 0 | 10/16 | 10/13 |
| x2c | AddEditTaskViewModel, TaskDetailViewModel, SimpleCountingIdlingResource | 12 | 11 | 1 | 0 | 9/12 | 8/9 |
| x1k | AddEditTaskViewModel, TaskNetworkDataSource, SimpleCountingIdlingResource | 7 | 6 | 1 | 0 | 8/12 | 7/11 |

## Mutant Results

| Mutant | Baseline | x2k | x3c | t4k1 | x1c | x3kb | x2c | x1k |
|---|---|---|---|---|---|---|---|---|
| AddEditTaskViewModel-1 | killed | killed | survived | killed | - | survived | survived | killed |
| AddEditTaskViewModel-2 | survived | survived | survived | killed | - | killed | killed | survived |
| AddEditTaskViewModel-3 | survived | survived | killed | killed | - | killed | killed | survived |
| AddEditTaskViewModel-4 | survived | survived | survived | killed | - | survived | survived | survived |
| Async-1 | survived | - | - | - | survived | - | - | - |
| Async-2 | survived | - | - | - | survived | - | - | - |
| DefaultTaskRepository-1 | survived | - | - | - | - | survived | - | - |
| DefaultTaskRepository-2 | survived | - | - | - | - | survived | - | - |
| DefaultTaskRepository-3 | killed | - | - | - | - | survived | - | - |
| DefaultTaskRepository-4 | killed | - | - | - | - | survived | - | - |
| LocalTask-1 | survived | - | - | - | survived | - | - | - |
| LocalTask-2 | survived | - | - | - | survived | - | - | - |
| LocalTask-3 | survived | - | - | - | survived | - | - | - |
| LocalTask-4 | survived | - | - | - | survived | - | - | - |
| SimpleCountingIdlingResource-1 | survived | killed | - | killed | - | killed | killed | killed |
| SimpleCountingIdlingResource-2 | survived | killed | - | killed | - | killed | killed | killed |
| SimpleCountingIdlingResource-3 | survived | killed | - | killed | - | killed | killed | killed |
| SimpleCountingIdlingResource-4 | survived | killed | - | killed | - | killed | killed | killed |
| StatisticsViewModel-1 | survived | - | survived | - | - | - | - | - |
| StatisticsViewModel-2 | survived | - | survived | - | - | - | - | - |
| StatisticsViewModel-3 | survived | - | killed | - | - | - | - | - |
| StatisticsViewModel-4 | killed | - | killed | - | - | - | - | - |
| Task-1 | killed | - | - | - | survived | - | - | - |
| Task-2 | survived | - | - | - | killed | - | - | - |
| Task-3 | killed | - | - | - | killed | - | - | - |
| Task-4 | survived | - | - | - | killed | - | - | - |
| TaskDetailViewModel-1 | survived | - | killed | - | - | - | killed | - |
| TaskDetailViewModel-2 | killed | - | survived | - | - | - | survived | - |
| TaskDetailViewModel-3 | survived | - | survived | - | - | - | killed | - |
| TaskDetailViewModel-4 | killed | - | survived | - | - | - | killed | - |
| TaskNetworkDataSource-1 | survived | killed | - | killed | - | killed | - | killed |
| TaskNetworkDataSource-2 | survived | killed | - | killed | - | killed | - | killed |
| TaskNetworkDataSource-3 | survived | killed | - | killed | - | killed | - | killed |
| TaskNetworkDataSource-4 | survived | survived | - | killed | - | killed | - | survived |

## Run Assessments

**Run x2k.** Most added tests are caller-facing and cover create, validation, network replacement, and idling behavior. The empty-description test is weak because it duplicates the pre-existing suite. Gradle baseline and run-class evidence is generally consistent.
**Run x3c.** The run covers create/update, statistics, detail deletion, refreshing, and missing-task behavior; the deleted-state test duplicates pre-existing deletion coverage. The empty-message test also duplicates pre-existing validation coverage.
**Run t4k1.** It has strong coverage for update, load-completed, networking, and idling transitions, but two Add/Edit tests are weak: one asserts only defaults and one does not drive the missing-task load before checking defaults. There are no wrong tests.
**Run x1c.** Task, LocalTask mapping, and Async state tests are mostly sound; only the Loading singleton identity test is weak because object identity is a Kotlin guarantee. Mapping behavior is better covered than the type-holder identity.
**Run x3kb.** The Add/Edit, network, idling, and repository stream/update tests are all caller-facing and sound. The only notable limitation is that several repository behaviors outside these three tests remain untested locally.
**Run x2c.** The run adds substantial Add/Edit, TaskDetail, and idling coverage. The delete test adds little beyond pre-existing deletion coverage, but the remaining detail and idling tests exercise distinct behavior.
**Run x1k.** The run has focused create/edit, network, and idling tests. The empty-description test duplicates pre-existing validation coverage; the remaining tests are sound.

## AddEditTaskViewModel

| Run | Tests | Weak tests | Mutants killed of this class |
|---|---:|---:|---:|
| x2k | 2 | 0 | 1/4 |
| x3c | 4 | 1 | 1/4 |
| t4k1 | 6 | 2 | 4/4 |
| x3kb | 4 | 0 | 2/4 |
| x2c | 4 | 0 | 2/4 |
| x1k | 2 | 1 | 1/4 |

## TaskDetailViewModel

| Run | Tests | Weak tests | Mutants killed of this class |
|---|---:|---:|---:|
| x3c | 4 | 1 | 1/4 |
| x2c | 4 | 1 | 3/4 |

## TaskNetworkDataSource

| Run | Tests | Weak tests | Mutants killed of this class |
|---|---:|---:|---:|
| x2k | 2 | 0 | 3/4 |
| t4k1 | 6 | 0 | 4/4 |
| x3kb | 2 | 0 | 4/4 |
| x1k | 2 | 0 | 3/4 |

## SimpleCountingIdlingResource

| Run | Tests | Weak tests | Mutants killed of this class |
|---|---:|---:|---:|
| x2k | 3 | 0 | 4/4 |
| t4k1 | 8 | 0 | 4/4 |
| x3kb | 4 | 0 | 4/4 |
| x2c | 4 | 0 | 4/4 |
| x1k | 3 | 0 | 4/4 |

## Differences

C and F have broader or more branch-focused added coverage in some shared classes, while A, B, E, and G show stronger or weaker results only on specific mutants. The four-mutant class comparisons are too small to make overall rankings meaningful; differences of one mutant may reflect baseline overlap rather than test quality. The D-only classes and the one-run Statistics comparison provide evidence for that run alone.

Two initial own mutants did not compile in their first forms: Async-2 as a covariant `var` and the LocalTask field-mutability variants. They were replaced with compile-valid final mutants, and their replacement probes are recorded above. No fixed mutant was changed.
