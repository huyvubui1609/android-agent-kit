---
name: android-unit-test
description: Write and verify local unit tests for Android and Kotlin code with JUnit 5, MockK, Turbine, and coroutine test dispatchers. Use when the user asks to add, fix, or extend unit tests for a ViewModel, use case, repository, or other class in an Android Gradle project, or to raise test coverage.
license: Apache-2.0
metadata:
  version: '0.1.0'
---

# Android unit tests

Write local unit tests for an Android Gradle project, run them, and iterate until they pass for the
right reason.

## Before you write

1. Read [references/test-conventions.md](references/test-conventions.md). It covers JUnit 5, MockK,
   Turbine, coroutine dispatchers, and naming.
2. Read one existing test in the target module and the module's build file. The module's own
   conventions win over the guide.
3. Read the class under test in full, and the types it depends on. List its behaviors, including
   the failure paths, before you write the first test.

## Running tests

Use the `android-test` MCP server when its tools are available. Otherwise use the Gradle wrapper.

| Step                 | With the android-test MCP server                           | Without it                                                          |
| -------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------- |
| Find the module      | `list_modules`                                             | Read `settings.gradle(.kts)`                                        |
| Run one test class   | `run_tests` with `module` and `tests: "<package>.<Class>"` | `./gradlew :<module>:testDebugUnitTest --tests "<package>.<Class>"` |
| Run the whole module | `run_tests` with `module` only                             | `./gradlew :<module>:testDebugUnitTest`                             |

With the MCP server, `find_untested` lists the classes of a module that lack coverage, and
`coverage_delta` measures the module's coverage and the change since its previous call. Call
`coverage_delta` once before you write tests and once after they pass, and report the change.

A JVM module has no build variants. Its task is `:<module>:test`. A module with product flavors
needs the full variant, such as `testDemoDebugUnitTest`, which is `variant: "demoDebug"` in
`run_tests`.

## Workflow

1. Write the tests for one class in `src/test/`, in the same package as the class.
2. Run only that test class. A full module run is slower and hides your failures among others.
3. Read the result:
   - `build_failed`: fix the compiler errors first. Nothing ran.
   - `failed`: read each failure message and the stack frame that points into your test.
   - `no_tests`: the filter matched nothing. Check the package, the class name, and that the
     class imports `org.junit.jupiter.api.Test` in a JUnit 5 module.
4. Fix and run again. Repeat until the class passes.
5. Run the whole module once at the end, to check that you broke no other test.

## Rules

- A failing test is information. If the test is wrong, fix the test. If the code under test is
  wrong, stop and tell the user. Do not change the assertion to match a bug.
- Never delete an assertion, loosen it, or disable a test only to make the run pass.
- Do not change production code to make it testable unless the user agreed. Say what blocks the
  test instead, such as a hard-coded dispatcher.
- Do not add dependencies to the build unless the user agreed.
- Report what you ran: the module, the number of tests that passed and failed, and anything you
  left untested with the reason.
