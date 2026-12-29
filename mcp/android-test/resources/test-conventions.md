# Android unit test conventions

A short guide for writing local unit tests in an Android project: JUnit 5, MockK, Turbine, and
coroutine test dispatchers.

## Follow the module first

Before you write a test, read one existing test in the same module and the module's build file.
Use the test framework, assertion library, and mocking library that the module already uses. Do not
add a dependency or migrate a module from JUnit 4 to JUnit 5 unless you were asked to. Everything
below is the default for a module that has no convention of its own.

## Scope

- Write local unit tests. They live in `src/test/` and run on the JVM. Instrumented tests in
  `src/androidTest/` are out of scope.
- Test classes that hold logic: ViewModels, use cases, repositories, mappers, reducers, and
  validators.
- Skip generated code, dependency-injection modules, and classes that only hold data.

## Structure and naming

- One test class per class under test, in the same package: `LoginViewModel` is tested by
  `LoginViewModelTest`.
- Name each test as a sentence that states the behavior, in backticks:
  ``fun `shows an error when the password is empty`()``.
- One behavior per test, written as arrange, act, assert.
- Create the class under test in each test or in a small factory function. Do not share mutable
  state between tests.
- No loops or conditions in a test. Use a parameterized test for a table of cases.

## JUnit 5

- Import from `org.junit.jupiter.api`: `Test`, `BeforeEach`, `AfterEach`, `Nested`, `assertThrows`.
- Never import `org.junit.Test` into a JUnit 5 class. The test compiles, is not discovered, and
  looks as if it passed.
- JUnit 4 rules do not run under JUnit 5. Use an extension instead.
- Gradle must enable the platform. In an Android module:

  ```kotlin
  android {
      testOptions {
          unitTests.all { it.useJUnitPlatform() }
      }
  }
  ```

- If the module uses JUnit 4, stay on JUnit 4 and use a `TestWatcher` rule where this guide shows an
  extension.

## Test doubles

- Prefer a hand-written fake for an interface you own. A fake repository backed by a
  `MutableStateFlow` is shorter and clearer than a set of stubs.
- Use MockK for boundaries that are expensive to fake.
- Construct data classes and value types. Do not mock them.

## MockK

- Create a mock with `mockk<UserRepository>()`. Stub with `every { ... } returns ...`, and with
  `coEvery { ... }` for suspend functions.
- Do not pass `relaxed = true` by default. It hides a missing stub behind a default value. Use
  `relaxUnitFun = true` when only functions that return `Unit` should be relaxed.
- Verify an interaction only when the interaction is the behavior, such as "saves the draft". Use
  `verify` or `coVerify`. Do not verify every call.
- Capture an argument with `slot<T>()` to assert on it.
- `mockkStatic` and `mockkObject` change global state. Undo them with `unmockkAll()` in
  `@AfterEach`.

## Coroutines

- Wrap the test body in `runTest { }` from `kotlinx-coroutines-test`. Do not use `runBlocking`,
  `Thread.sleep`, or a real `delay`.
- A ViewModel launches in `viewModelScope`, which uses `Dispatchers.Main`. Replace it for each test:

  ```kotlin
  class MainDispatcherExtension(
      private val dispatcher: TestDispatcher = UnconfinedTestDispatcher(),
  ) : BeforeEachCallback, AfterEachCallback {
      override fun beforeEach(context: ExtensionContext) = Dispatchers.setMain(dispatcher)
      override fun afterEach(context: ExtensionContext) = Dispatchers.resetMain()
  }
  ```

- Inject dispatchers into the class under test. Never hard-code `Dispatchers.IO` in code you want
  to test. In the test, pass a test dispatcher that shares the scheduler of `runTest`:
  `StandardTestDispatcher(testScheduler)`.
- `StandardTestDispatcher` queues coroutines. Run them with `advanceUntilIdle()` or `runCurrent()`
  before you assert. `UnconfinedTestDispatcher` runs them eagerly.
- Test a `delay`, a debounce, or a timeout with `advanceTimeBy(...)`. Virtual time makes it instant.
- Collect a flow that never completes in `backgroundScope`, so that it is cancelled when the test
  ends.

## Turbine

- Test a flow with `flow.test { ... }`. Read each emission with `awaitItem()`.
- A `StateFlow` emits its current value first. Read it before you trigger the action.
- A `StateFlow` drops intermediate values when they are set faster than they are collected. Assert
  on states that the collector is certain to see.
- End the block with `awaitComplete()`, `awaitError()`, or `cancelAndIgnoreRemainingEvents()`.
  Turbine fails the test when events are left unread.

```kotlin
@ExtendWith(MainDispatcherExtension::class)
class ProfileViewModelTest {
    private val repository = FakeProfileRepository()

    @Test
    fun `shows the profile after it loads`() = runTest {
        repository.profile = Profile(name = "Ada")
        val viewModel = ProfileViewModel(repository)

        viewModel.state.test {
            assertEquals(ProfileState.Loading, awaitItem())
            viewModel.load()
            assertEquals(ProfileState.Loaded(Profile(name = "Ada")), awaitItem())
        }
    }
}
```

## Assertions

- Assert on the returned value or the resulting state. Compare whole objects, not one field at a
  time.
- Test the failure paths: the error state, the thrown exception, the empty list.
- Keep tests deterministic. Inject the clock, the random source, and the dispatcher. No network and
  no real database.

## When a test fails

- Read the failure message and the stack frame in your test before you change anything.
- If the test is wrong, fix the test.
- If the code under test is wrong, stop and report it. Do not change the assertion to match a bug.
- Never delete an assertion, loosen it, or disable the test only to make the run pass.
