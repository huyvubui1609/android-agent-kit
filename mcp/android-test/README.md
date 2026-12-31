# android-test MCP server

An [MCP](https://modelcontextprotocol.io) server that gives an AI coding agent reliable tools to
run Android unit tests and read the outcome. The agent writes the tests. The server compiles and
runs them with Gradle and returns what happened as data, so the agent can iterate until the tests
pass instead of guessing from a wall of build output.

npm package: [`@huyvubui1609/android-test-mcp`](https://www.npmjs.com/package/@huyvubui1609/android-test-mcp).

## Tools

| Tool               | What it does                                                                                                  |
| ------------------ | ------------------------------------------------------------------------------------------------------------- |
| `list_modules`     | Reads the Gradle settings file. Returns each module's path, directory, kind, and source sets.                 |
| `find_untested`    | Lists classes with missed lines, ranks Android-runtime classes last, pages with `offset`, and seeds coverage. |
| `check_tests`      | Runs static heuristic checks on unit-test sources without running Gradle.                                     |
| `run_tests`        | Runs unit tests; returns status, counts, failures, and coverage (`classUnderTest` or whole-module run).       |
| `coverage_delta`   | Returns a module's line and branch coverage, and the change since the previous call.                          |
| `test_conventions` | Returns the Android unit-testing guide, filtered to the module's detected libraries when `module` is given.   |
| `mutation_check`   | Compiles external-file mutants, runs filtered tests, decides from JUnit XML, and lists survivors.             |

Instrumented tests, UI tests, and ADB are out of scope.

To minimize token and call overhead, tool responses are compact JSON and omit empty arrays, empty
strings, zero `omitted*` counters, and `null` optional fields. An absent optional field means the
same as empty, zero, or null.

A typical session for N classes takes **N + 2** Gradle-backed calls when each test passes on the
first run:

1. `test_conventions` with `module` (no Gradle) and `list_modules` if the module path is unknown.
2. `find_untested` with `module` to record starting coverage and choose classes.
3. For each class, `run_tests` with `module`, `tests`, and `classUnderTest`.
4. `run_tests` with `module` only to verify all tests pass and get final `coverage` and `delta`.

Each of these calls starts one Gradle build. The exception is the first coverage call on a module
that does not apply Kover, which starts two (see [find_untested](#find_untested-and-coverage_delta)).

### run_tests

| Argument         | Required | Meaning                                                                                                            |
| ---------------- | -------- | ------------------------------------------------------------------------------------------------------------------ |
| `module`         | yes      | Gradle module path from `list_modules`, such as `:app` or `:feature:login`.                                        |
| `variant`        | no       | Android build variant, such as `debug` or `demoDebug`. Defaults to `debug` for Android.                            |
| `tests`          | no       | Gradle `--tests` filter: a class, a method, or a wildcard such as `com.example.login.*`.                           |
| `classUnderTest` | no       | Class FQN or simple name. Runs every test of the module and returns the coverage of this class in `classCoverage`. |
| `timeoutSeconds` | no       | Stops Gradle after this many seconds. Defaults to 600. The maximum is 3600.                                        |

The task is `:<module>:test<Variant>UnitTest` for an Android module and `:<module>:test` for a JVM
module. The result has one of these statuses:

| Status         | Meaning                                                                            |
| -------------- | ---------------------------------------------------------------------------------- |
| `passed`       | Every test passed. `totals` has the counts.                                        |
| `failed`       | Some tests failed. `failures` has the class, test name, message, and stack frames. |
| `build_failed` | Gradle failed before the tests finished. `buildErrors` has the compiler errors.    |
| `no_tests`     | The filter matched no test, or the module has no unit tests.                       |
| `timed_out`    | Gradle ran longer than the timeout and was stopped.                                |
| `cancelled`    | The agent cancelled the call.                                                      |

Stack frames from JUnit, Gradle, and the JDK are left out, so the frames that remain point into the
project's own code. `skippedTests` names the tests that were skipped (omitted when empty).

`printedExceptions` is an advisory list of Java/Kotlin stack traces found in `<system-out>` and
`<system-err>` of test classes whose tests all passed (omitted when empty). It does not change
`status`, and Gradle logs output per test class rather than per test function. A finding may be a
swallowed failure or an uncaught coroutine exception, or it may be logging that the code under test
does on purpose. Suites with a failing or erroring test case are skipped so a reported failure
trace is never duplicated.

When `tests` is passed, `testFindings` returns the static heuristic checks described under
`check_tests` for the classes that ran (omitted when empty).

#### Coverage

With `classUnderTest`, and on a whole-module run (no `tests`), the server starts one Gradle
build: the module's Kover report task, which runs every unit test of the module and writes the
coverage report. Coverage therefore reflects all unit tests of the module, also when `tests`
selects only some of them.

- With `classUnderTest`, the counts, `failures`, `skippedTests`, `printedExceptions`, and
  `testFindings` cover only the test classes that `tests` selects. A passing run returns
  `classCoverage` in the same shape as `find_untested`'s `className` entry.
- Without `tests`, a passing run updates the stored baseline and returns module `coverage` and
  `delta` (when a prior baseline exists).
- When a selected test fails or the build fails, no coverage is returned.
- When the selected tests pass and coverage cannot be measured, for example because a test outside
  the filter fails, `status` remains `passed` and `coverageNote` explains why.

The server narrows the results to `tests` itself when the filter names whole classes: a class
name, a simple class name, or a wildcard such as `com.example.login.*`. A nested class counts with
the class that encloses it. Gradle applies a filter that can select single test methods, such as
`com.example.LoginTest.rejects*`, or a filter that starts with `*` in a module with other test
classes: the server then starts the test task a second time, with `--tests`.

A call with `classUnderTest` runs every test of the module. In a module whose whole test suite is
slow, omit `classUnderTest` until the new tests pass. A filtered run without `classUnderTest`
starts only the test task, with `--tests`, and measures no coverage.

Every call runs the tests again in standard builds because the server clears the test task's results
directory before starting Gradle (and passes `--rerun-tasks` on filtered runs without coverage).

### check_tests

Checks Kotlin and Java files in a module's local unit-test source sets (`src/test*`) without
starting Gradle, so it is fast and works even when the project does not compile.

| Argument | Required | Meaning                                                                                      |
| -------- | -------- | -------------------------------------------------------------------------------------------- |
| `module` | yes      | Gradle module path from `list_modules`, such as `:app` or `:feature:login`.                  |
| `tests`  | no       | Optional Gradle-style filter: class FQN, simple name, wildcard (`com.example.*`), or method. |

| Kind                  | What it flags                                                                          |
| --------------------- | -------------------------------------------------------------------------------------- |
| `no_assertion`        | A `@Test` or `@ParameterizedTest` with no assertion or failure call (follows helpers). |
| `reflection`          | Calls or imports using `isAccessible`, `setAccessible`, `getDeclaredField`, etc.       |
| `swallowed_exception` | A `catch` block in a test that neither rethrows, fails, asserts, nor records safely.   |
| `constant_assertion`  | `assertTrue(true)`, `assertFalse(false)`, `assert(true)`, or `assertEquals(x, x)`.     |

Each finding gives `kind`, `file` (relative to the project root), `line`, `testName` (omitted for
file-level findings), and one sentence in `message`. Results are capped at 50 findings (25 inside
`run_tests`) and 500 checked files, with `omittedFindings` and `omittedFiles` reporting the rest.

### find_untested and coverage_delta

Both tools run the module's unit tests with [Kover](https://github.com/Kotlin/kotlinx-kover) and
read its XML report. They take `module`, `variant`, and `timeoutSeconds` (default 900) like
`run_tests`. `find_untested` also takes `limit` (default 5, at most 100), `offset` (default 0, at most 1000),
and `className`.

The task is `:<module>:koverXmlReport<Variant>` for an Android module and `:<module>:koverXmlReport`
for a JVM module. A module does not have to apply Kover. When it does not, the server repeats the
build with an init script that applies Kover 0.9.11 to that module, for that build only. No file of
the project changes. The result says which happened in `koverSource`: `project` or `injected`.

| Status         | Meaning                                                                       |
| -------------- | ----------------------------------------------------------------------------- |
| `ok`           | Coverage was measured.                                                        |
| `tests_failed` | A test failed, so Kover wrote no report. Call `run_tests` to see the failure. |
| `build_failed` | Gradle failed before the report was written. `buildErrors` has the reason.    |
| `timed_out`    | Gradle ran longer than the timeout and was stopped.                           |
| `cancelled`    | The agent cancelled the call.                                                 |

`find_untested` counts nested classes and lambdas in their top-level class, leaves out generated
code (name/package patterns such as `BuildConfig`, `*_Factory`, `hilt_aggregated_deps`, and any
class with no source file under the module's source sets, counted in `omittedGenerated`) and
hand-written Dagger/Hilt `@Module` classes (counted in `omittedDiModules`). It orders candidates
non-UI first and UI classes last (`Activity`, `Fragment`, `Application`, and `@Composable` files);
within each group it orders by most missed lines, then lowest line coverage percent, then class
name. `kind` (`viewmodel`, `usecase`, `ui`; omitted for `other`) is informational and does not
rank ahead of missing coverage.
Classes with a concrete Android/runtime navigation constructor parameter and no Robolectric or
mocking dependency are ranked after ordinary and UI candidates and include `unreachableReason`.
This precision rule does not mark SavedStateHandle, lifecycle/annotation-only dependencies, or
dependencies behind interfaces.

`find_untested` also seeds the module's baseline file in `build/android-test-mcp/` when none exists
yet, without overwriting an existing baseline.

| Field                | Meaning                                                                                   |
| -------------------- | ----------------------------------------------------------------------------------------- |
| `sourceFile`         | The source file of the class, relative to the project root (omitted when not found).      |
| `testFile`           | The test file `<Class>Test`, omitted when there is none.                                  |
| `otherTestFiles`     | Up to five other unit-test files that mention the class by name (omitted when empty).     |
| `lines` / `branches` | `{ covered, missed }` counts (`branches` omitted when the class has no branches).         |
| `untestedMethods`    | Methods with no covered line (up to 10 with `className`; omitted from list mode).         |
| `missedLines`        | Missed lines as ranges such as `13-16, 40` (6 ranges in list mode, all with `className`). |
| `partlyCoveredLines` | Lines that ran with an uncovered branch, in the same format (omitted when empty).         |
| `missedLinesNote`    | One-line reason when `lines.missed > 0` but `missedLines` could not be extracted.         |

Pass `className`, with the fully qualified or the simple name of a class, to get that class alone
with all its line numbers, also when it is fully covered.

Kover reports line numbers per source file. When a file holds several classes, the server scans the
source for its top-level declarations and gives each class the lines of its own declaration. A
Kotlin file class such as `FormatKt` gets the lines outside every declaration. Generated classes
are excluded before counting classes per file. Kover XML does not distinguish coroutine
suspension-point branches from branches in Kotlin source, so suspension lines can appear in
`partlyCoveredLines` and branch totals can grow when a suspend or previously unexecuted method
runs for the first time. Coverage and branch changes use covered counts, not only percentages.
Use `offset` and `nextOffset` to page beyond the default list.

`coverage_delta` compares with the previous successful call (or baseline seeded by `find_untested`)
for the same module and variant. It keeps that measurement in the module's `build/android-test-mcp/`
directory, so the comparison survives a restart of the server, and `gradle clean` resets it.

### mutation_check

`mutation_check` uses a Gradle init script to replace the selected source file with an external
temporary copy for each mutant. The project must be in a Git repository, because the tool compares
`git status` to verify that the sources are unchanged. The init script keeps all normal module sources and generated
sources, and the project's source file is never opened for writing.

| Argument         | Required | Meaning                                                          |
| ---------------- | -------- | ---------------------------------------------------------------- |
| `module`         | yes      | Gradle module path.                                              |
| `variant`        | no       | Android variant.                                                 |
| `classUnderTest` | yes      | Fully qualified or simple class name.                            |
| `tests`          | yes      | Filter for test class or classes.                                |
| `cap`            | no       | Mutants that get killed/survived results; default 4, maximum 10. |
| `timeoutSeconds` | no       | Stops Gradle; defaults to 600 and returns partial results.       |

The result reports candidate count, selection spread, killed/survived/invalid counts, and survivor
file, line, original text, and mutated text. Mutants are text replacements, not syntax-tree
changes: some are equivalent, some do not compile, and a small sample says little about a large
class. Operators are comparison, boolean, clearly arithmetic, integer-by-one, negated `if`, and
negated boolean `return`.

Before mutants, the tool runs filtered tests on unmutated source. It reads JUnit XML cleared for
the current run: a failed or errored filtered test kills, all passing filtered tests survive, and
missing/no-match evidence or build failures stop the result.

The source-substitution design was verified on both JVM and Android fixture builds. The tool is
serialized within one server and writes temporary mutant copies only in the system temporary
directory.

### test_conventions

Returns the unit-testing guide (`resources/test-conventions.md`, also served as the resource
`android-test://conventions`). With `module`, it inspects the module's build file,
`gradle/libs.versions.toml` (when present, for referenced `test*` aliases), and unit-test imports
under `src/test*`, prepends one line stating what was detected, and returns only the sections that
apply (`JUnit 5`, `MockK`, `Coroutines`, and `Turbine` are included only when detected, or all when
nothing is detected). Without `module`, it returns the full guide.

## Configuration

Agents start the server with `npx -y @huyvubui1609/android-test-mcp`. It needs Node.js 22 or newer.

```
android-test-mcp [--project-dir <path>]
```

The server works on one Gradle project: the directory given by `--project-dir`, else by the
environment variable `ANDROID_TEST_MCP_PROJECT_DIR`, else the current directory. Gradle needs a
JDK. The server uses `JAVA_HOME` when it is set, and `java` from the `PATH` otherwise.

See the [repository README](https://github.com/huyvubui1609/android-agent-kit#install-the-android-test-mcp-server)
for the Kiro, Claude Code, and Cursor configuration.

## Safety

- The server reads and runs nothing outside the project directory. A module whose directory is
  outside the project, directly or through a symlink, is refused.
- The server never starts a shell. It starts the project's Gradle wrapper JAR with `java` and
  passes the arguments as a list, so an argument cannot be read as a command.
- An agent chooses only the module, the variant, and the test filter. The module must be one that
  the settings file declares. The server builds the Gradle task name itself.
- Running tests executes the project's build scripts and test code, as `./gradlew test` does. Use
  the server only on projects you trust.
- All tools write only coverage/build state and external temporary mutation copies; `mutation_check`
  never rewrites the project's source file.
- The coverage tools pass the server's own init script to Gradle when a module does not apply
  Kover. Gradle then downloads the Kover plugin from the Gradle Plugin Portal or Maven Central.

## Limits

- `list_modules` reads the settings file as text. It finds `include(...)` calls with literal
  paths. It does not find modules that a script adds in a loop.
- The module kind is a best guess from the build file. Convention plugins can hide it. When the
  guess is wrong, pass `variant` to `run_tests` explicitly.
- Test results and coverage reports are read from the module's `build/` directory. A module that
  moves its build directory is not supported.
- Coverage is measured only when every unit test of the module and variant passes.
- `mutation_check` generates mutants from text, not a syntax tree. Some are equivalent to the
  original, some do not compile, and a survivor is a place to look rather than proof of a weak
  test. The operator set is small, and 4–10 mutants say little about a large class.
- `find_untested` cannot tell that a class needs a device, such as one that uses the Android key
  store.
- When classes share a source file, `find_untested` finds the lines of each class by scanning the
  source, without a parser. `missedLines` and `partlyCoveredLines` are empty for a class that the
  scan does not find, such as one whose file name was changed with `@file:JvmName`.
- `otherTestFiles` is a search for the simple name of the class in the test sources. A file that
  mentions the name does not have to test the class.
- `check_tests` scans source text with heuristics rather than a compiler AST. It favors precision
  over recall: it recognizes nested type arguments (including Kotlin function types),
  Roborazzi/Paparazzi calls, screenshot helpers (`capture<Suffix>` where the suffix starts with an
  uppercase letter, digit, or underscore, or action-prefixed `*Screenshot*`/`*Snapshot*`),
  qualified Mockito BDD `should`/`shouldHaveNoInteractions`/`shouldHaveNoMoreInteractions` calls,
  and same-file extension, companion, private-class/object, and Java `static` helpers (excluding
  `override`/`@Override` methods). Cross-file helpers outside those names can still produce false
  `no_assertion` findings, non-screenshot `capture<Suffix>` calls can mask a missing assertion,
  and non-trivial constant expressions are not flagged.
- `printedExceptions` only detects stack traces whose header line is followed immediately by an
  `at ...` frame inside `<system-out>` or `<system-err>` of a passing test class. Multi-line
  messages before the first frame are skipped, and Gradle does not attribute suite output to a
  single test function.
- The init script applies Kover through `gradle.lifecycle.beforeProject`, which exists from Gradle
  8.8. On older versions it falls back to `allprojects`. That path has no test.

## Develop

Run these from this directory, after `npm ci` at the repository root:

```bash
npm run build             # compile src/ to dist/
npm run typecheck         # type-check src/ and test/
npm test                  # unit tests, no JDK needed
npm run test:integration  # real Gradle builds of the fixture projects
```

The integration tests start the built server over stdio and run the projects in `fixtures/`: a
Kotlin/JVM build and an Android library with product flavors. They need a JDK 17 or newer, the
Android SDK (`ANDROID_HOME`, or the default install location), and network access on the first
run. They take one to two minutes once Gradle's caches are warm.

## License

[Apache-2.0](LICENSE)
