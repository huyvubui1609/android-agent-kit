# android-test MCP server

An [MCP](https://modelcontextprotocol.io) server that gives an AI coding agent reliable tools to
run Android unit tests and read the outcome. The agent writes the tests. The server compiles and
runs them with Gradle and returns what happened as data, so the agent can iterate until the tests
pass instead of guessing from a wall of build output.

npm package: [`@huyvubui1609/android-test-mcp`](https://www.npmjs.com/package/@huyvubui1609/android-test-mcp).

## Tools

| Tool               | What it does                                                                                          |
| ------------------ | ----------------------------------------------------------------------------------------------------- |
| `list_modules`     | Reads the Gradle settings file. Returns each module's path, directory, kind, and source sets.         |
| `find_untested`    | Lists the classes of a module that have lines without coverage. View models and use cases come first. |
| `run_tests`        | Runs a module's unit tests. Returns the status, the counts, and each failure with its message.        |
| `coverage_delta`   | Returns a module's line and branch coverage, and the change since the previous call.                  |
| `test_conventions` | Returns a short Android unit-testing guide. Also served as the resource `android-test://conventions`. |

Instrumented tests, UI tests, and ADB are out of scope.

A typical session: the agent reads the conventions, calls `list_modules`, picks a class from
`find_untested`, records the starting point with `coverage_delta`, writes tests, calls `run_tests`
until they pass, and calls `coverage_delta` again to see what the tests added.

### run_tests

| Argument         | Required | Meaning                                                                                  |
| ---------------- | -------- | ---------------------------------------------------------------------------------------- |
| `module`         | yes      | Gradle module path from `list_modules`, such as `:app` or `:feature:login`.              |
| `variant`        | no       | Android build variant, such as `debug` or `demoDebug`. Defaults to `debug` for Android.  |
| `tests`          | no       | Gradle `--tests` filter: a class, a method, or a wildcard such as `com.example.login.*`. |
| `timeoutSeconds` | no       | Stops Gradle after this many seconds. Defaults to 600. The maximum is 3600.              |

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
project's own code. `skippedTests` names the tests that were skipped.

### find_untested and coverage_delta

Both tools run the module's unit tests with [Kover](https://github.com/Kotlin/kotlinx-kover) and
read its XML report. They take `module`, `variant`, and `timeoutSeconds` (default 900) like
`run_tests`. `find_untested` also takes `limit` (default 20, at most 100).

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
classes such as `BuildConfig` and Hilt factories, and ranks the rest: view models first, then use
cases, then other classes, then user-interface classes (activities, fragments, and files of
`@Composable` functions, which local unit tests rarely reach). Each group is ordered by the number
of missed lines. Every entry has the source file, the existing test file if the class has one, the
methods that no test reaches, and the line numbers without coverage.

`coverage_delta` compares with the previous successful call for the same module and variant. It
keeps that measurement in the module's `build/android-test-mcp/` directory, so the comparison
survives a restart of the server, and `gradle clean` resets it.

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
- The server writes one kind of file: the last coverage measurement, in the module's
  `build/android-test-mcp/` directory. Gradle writes its usual build output.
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
- `find_untested` cannot tell that a class needs a device, such as one that uses the Android key
  store. It reports the lines of a source file, so classes that share a file share `missedLines`.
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
