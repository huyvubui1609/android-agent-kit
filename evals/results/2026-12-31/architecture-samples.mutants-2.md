# Mutants

Defined before reading any file under `runs/`. Four mutants per production class tested by at least one run (7 classes, 28 mutants total).

## AddEditTaskViewModel
File: `app/src/main/java/com/example/android/architecture/blueprints/todoapp/addedittask/AddEditTaskViewModel.kt`

- **AddEditTaskViewModel-1** (line 70, `saveTask`)
  - Original: `if (uiState.value.title.isEmpty() || uiState.value.description.isEmpty()) {`
  - Mutated: `if (uiState.value.title.isEmpty() && uiState.value.description.isEmpty()) {`
- **AddEditTaskViewModel-2** (line 86, `snackbarMessageShown`)
  - Original: `it.copy(userMessage = null)`
  - Mutated: `it`
- **AddEditTaskViewModel-3** (line 120, `updateTask`)
  - Original: `it.copy(isTaskSaved = true)`
  - Mutated: `it.copy(isTaskSaved = false)`
- **AddEditTaskViewModel-4** (line 136, `loadTask`)
  - Original: `isTaskCompleted = task.isCompleted,`
  - Mutated: `isTaskCompleted = !task.isCompleted,`

## StatisticsViewModel
File: `app/src/main/java/com/example/android/architecture/blueprints/todoapp/statistics/StatisticsViewModel.kt`

- **StatisticsViewModel-1** (line 60, `uiState` initialValue)
  - Original: `initialValue = StatisticsUiState(isLoading = true)`
  - Mutated: `initialValue = StatisticsUiState(isLoading = false)`
- **StatisticsViewModel-2** (line 65, `refresh`)
  - Original: `taskRepository.refresh()`
  - Mutated: `// removed`
- **StatisticsViewModel-3** (line 76, `produceStatisticsUiState` `Async.Error`)
  - Original: `StatisticsUiState(isEmpty = true, isLoading = false)`
  - Mutated: `StatisticsUiState(isEmpty = false, isLoading = false)`
- **StatisticsViewModel-4** (line 82, `produceStatisticsUiState` `Async.Success`)
  - Original: `activeTasksPercent = stats.activeTasksPercent,`
  - Mutated: `activeTasksPercent = stats.completedTasksPercent,`

## TaskDetailViewModel
File: `app/src/main/java/com/example/android/architecture/blueprints/todoapp/taskdetail/TaskDetailViewModel.kt`

- **TaskDetailViewModel-1** (line 97, `deleteTask`)
  - Original: `_isTaskDeleted.value = true`
  - Mutated: `_isTaskDeleted.value = false`
- **TaskDetailViewModel-2** (line 102, `setCompleted`)
  - Original: `if (completed) {`
  - Mutated: `if (!completed) {`
- **TaskDetailViewModel-3** (line 120, `snackbarMessageShown`)
  - Original: `_userMessage.value = null`
  - Mutated: `// removed`
- **TaskDetailViewModel-4** (line 129, `handleTask`)
  - Original: `return Async.Error(R.string.task_not_found)`
  - Mutated: `return Async.Success(task)`

## ModelMappingExt
File: `app/src/main/java/com/example/android/architecture/blueprints/todoapp/data/ModelMappingExt.kt`

- **ModelMappingExt-1** (line 42, `Task.toLocal`)
  - Original: `isCompleted = isCompleted,`
  - Mutated: `isCompleted = !isCompleted,`
- **ModelMappingExt-2** (line 50, `LocalTask.toExternal`)
  - Original: `title = title,`
  - Mutated: `title = description,`
- **ModelMappingExt-3** (line 66, `NetworkTask.toLocal`)
  - Original: `isCompleted = (status == TaskStatus.COMPLETE),`
  - Mutated: `isCompleted = (status == TaskStatus.ACTIVE),`
- **ModelMappingExt-4** (line 77, `LocalTask.toNetwork`)
  - Original: `status = if (isCompleted) { TaskStatus.COMPLETE } else { TaskStatus.ACTIVE }`
  - Mutated: `status = if (isCompleted) { TaskStatus.ACTIVE } else { TaskStatus.COMPLETE }`

## TaskNetworkDataSource
File: `app/src/main/java/com/example/android/architecture/blueprints/todoapp/data/source/network/TaskNetworkDataSource.kt`

- **TaskNetworkDataSource-1** (line 30, initial `tasks`)
  - Original: `id = "PISA",`
  - Mutated: `id = "ROME",`
- **TaskNetworkDataSource-2** (line 43, `loadTasks`)
  - Original: `return tasks`
  - Mutated: `return emptyList()`
- **TaskNetworkDataSource-3** (line 48, `saveTasks`)
  - Original: `tasks = newTasks`
  - Mutated: `// removed`
- **TaskNetworkDataSource-4** (line 52, `SERVICE_LATENCY_IN_MILLIS`)
  - Original: `private const val SERVICE_LATENCY_IN_MILLIS = 2000L`
  - Mutated: `private const val SERVICE_LATENCY_IN_MILLIS = 1000L`

## SimpleCountingIdlingResource
File: `app/src/main/java/com/example/android/architecture/blueprints/todoapp/util/SimpleCountingIdlingResource.kt`

- **SimpleCountingIdlingResource-1** (line 42, `isIdleNow`)
  - Original: `override fun isIdleNow() = counter.get() == 0`
  - Mutated: `override fun isIdleNow() = counter.get() != 0`
- **SimpleCountingIdlingResource-2** (line 45, `registerIdleTransitionCallback`)
  - Original: `this.resourceCallback = resourceCallback`
  - Mutated: `// removed`
- **SimpleCountingIdlingResource-3** (line 63, `decrement` zero branch)
  - Original: `if (counterVal == 0) {`
  - Mutated: `if (counterVal == 1) {`
- **SimpleCountingIdlingResource-4** (line 66, `decrement` negative branch)
  - Original: `} else if (counterVal < 0) {`
  - Mutated: `} else if (counterVal < -1) {`

## Task
File: `app/src/main/java/com/example/android/architecture/blueprints/todoapp/data/Task.kt`

- **Task-1** (line 33, default `isCompleted`)
  - Original: `val isCompleted: Boolean = false,`
  - Mutated: `val isCompleted: Boolean = true,`
- **Task-2** (line 38, `titleForList`)
  - Original: `get() = if (title.isNotEmpty()) title else description`
  - Mutated: `get() = if (title.isEmpty()) title else description`
- **Task-3** (line 41, `isActive`)
  - Original: `get() = !isCompleted`
  - Mutated: `get() = isCompleted`
- **Task-4** (line 44, `isEmpty`)
  - Original: `get() = title.isEmpty() || description.isEmpty()`
  - Mutated: `get() = title.isEmpty() && description.isEmpty()`

## util.Async
File: `app/src/main/java/com/example/android/architecture/blueprints/todoapp/util/Async.kt`

- **Async-1** (line 23, `Error.errorMessage`)
  - Original: `data class Error(val errorMessage: Int) : Async<Nothing>()`
  - Mutated: `data class Error(var errorMessage: Int) : Async<Nothing>()`
- **Async-2** (line 25, `Success.data`)
  - Original: `data class Success<out T>(val data: T) : Async<T>()`
  - Mutated: `data class Success<T>(var data: T) : Async<T>()`

No additional behavior mutations are available: `Loading` and the remaining declarations only represent sealed states without state-changing functions.

## data.source.local.LocalTask
File: `app/src/main/java/com/example/android/architecture/blueprints/todoapp/data/source/local/LocalTask.kt`

- **LocalTask-1** (line 31, `id`)
  - Original: `@PrimaryKey val id: String,`
  - Mutated: `@PrimaryKey val id: String = "",`
- **LocalTask-2** (line 32, `title`)
  - Original: `var title: String,`
  - Mutated: `var title: String = "",`
- **LocalTask-3** (line 33, `description`)
  - Original: `var description: String,`
  - Mutated: `var description: String = "",`
- **LocalTask-4** (line 34, `isCompleted`)
  - Original: `var isCompleted: Boolean,`
  - Mutated: `var isCompleted: Boolean = false,`

## data.DefaultTaskRepository
File: `app/src/main/java/com/example/android/architecture/blueprints/todoapp/data/DefaultTaskRepository.kt`

- **DefaultTaskRepository-1** (line 49, `createTask`)
  - Original: `UUID.randomUUID().toString()`
  - Mutated: `""`
- **DefaultTaskRepository-2** (line 65, `updateTask`)
  - Original: `description = description`
  - Mutated: `description = title`
- **DefaultTaskRepository-3** (line 73, `getTasks`)
  - Original: `if (forceUpdate) {`
  - Mutated: `if (!forceUpdate) {`
- **DefaultTaskRepository-4** (line 116, `completeTask`)
  - Original: `completed = true`
  - Mutated: `completed = false`
