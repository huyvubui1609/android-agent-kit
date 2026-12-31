---
name: android-unit-test
description: Write and verify local unit tests for Android and Kotlin Gradle projects. Use when asked to add, fix, or extend unit tests for a ViewModel, use case, repository, or other class, or to raise test coverage.
license: Apache-2.0
metadata:
  version: '0.2.0'
---

# Android unit tests

Write local unit tests, run them, and iterate until they pass for the right reason.

## Before you write

1. Load conventions once:
   - With the `android-test` MCP server: call `test_conventions` with `module` to get only the
     sections for the test libraries the module uses.
   - Without it: read [references/test-conventions.md](references/test-conventions.md).
2. Read one existing test in the target module and its build file. The module's own conventions
   win over the guide.
3. Read the class under test in full and its dependencies. List each public function's normal
   result, failure paths, empty or missing input, branches, enum/sealed cases, and repeated calls.
4. Read existing tests covering the class (`testFile` and `otherTestFiles` from `find_untested`).

## Workflow

With the MCP server, testing N classes that pass on the first run takes **N + 2 calls**:

1. **Choose (`find_untested` with `module`).** Records starting module coverage (when no baseline
   exists) and lists classes with missed lines, ordered non-UI first then UI last, and within each
   group by most missed lines, lowest line coverage percent, then name. Generated code and `@Module`
   DI classes are left out. Classes needing a concrete Android/runtime navigation object with no
   Robolectric or mocking support are ranked last with `unreachableReason`. Use `offset` to page
   after the returned candidates. Pick classes in that order, skipping any that need a device or
   cannot be unit-tested (note why).
2. **Test each class (`run_tests` with `module`, `tests`, and `classUnderTest`).** Write one test
   class in `src/test/` matching the package, and pass its fully qualified name in `tests`. The
   call runs the module's tests in one Gradle build and reports only that class.
   - `build_failed`: fix compiler errors in `buildErrors`.
   - `failed`: read the failure message and stack frame pointing into your test.
   - `no_tests`: check package, class name, and `@Test` import (e.g. `org.junit.jupiter.api.Test`
     in JUnit 5 modules).
   - Inspect `printedExceptions` (stack traces logged by passing classes) and `testFindings`
     (missing assertions, constant assertions, swallowed exceptions, reflection/`Unsafe`). Use
     `check_tests` when you want static checks without Gradle.
   - When the class passes, read `classCoverage` (measured across all module tests, not just the
     filtered test). `coverageNote` in its place says why there is none, for example a failing
     test in another class. Add tests for reachable gaps and re-run once. Lines at coroutine
     suspension points can appear in `partlyCoveredLines` even without a source branch. Branch
     totals can grow when suspend or previously unexecuted methods run; compare covered branch
     counts.
3. **Strengthen when requested or time allows (`mutation_check`).** After the class passes, call
   `mutation_check` with `module`, `tests`, and `classUnderTest`; keep the default low. Add a
   surviving mutant's missing assertion, or report it as an equivalent or nonfatal mutant. This is
   optional and is outside the default N + 2 workflow. The tool requires a passing unmutated
   filtered run; it kills only from failed JUnit XML and never counts a build failure as a kill.
4. **Verify the module (`run_tests` with `module` only).** Confirms no other test broke and returns
   final module `coverage` and `delta` since the starting measurement.

Without the MCP server, run `./gradlew :<module>:testDebugUnitTest --tests "<package>.<Class>"`
per class (or `:<module>:test` for JVM modules, and the full flavor variant such as
`testDemoDebugUnitTest` for flavored modules), then run the whole module at the end.

## Rules

- A failing test is information. Fix the test if it is wrong; if the code under test is wrong,
  stop and report it. Never change an assertion to match a bug.
- Never delete an assertion, loosen it, or disable a test only to make the run pass.
- Coverage tells you where to look, not what to write. Every test asserts a behavior a caller
  depends on.
- A test must be able to fail: name one mistake in production code that would break it.
- Test through constructors and public functions. Do not use reflection or `sun.misc.Unsafe` to
  change private or final state; report such branches as unreachable instead.
- Do not change production code to make it testable unless asked; report what blocks the test.
- Do not add dependencies unless asked.
- Report what you ran: module, passed/failed counts, coverage change, and anything skipped with
  the reason.
