# android-test MCP server

An [MCP](https://modelcontextprotocol.io) server that gives an AI coding agent reliable tools to
run Android unit tests and read the outcome. The agent writes the tests. The server compiles and
runs them with Gradle and returns what happened as data, so the agent can iterate until the tests
pass instead of guessing from a wall of build output.

npm package: `@huyvubui1609/android-test-mcp` (not published yet).

## Tools

| Tool               | What it does                                                                                          |
| ------------------ | ----------------------------------------------------------------------------------------------------- |
| `list_modules`     | Reads the Gradle settings file. Returns each module's path, directory, kind, and source sets.         |
| `run_tests`        | Runs a module's unit tests. Returns the status, the counts, and each failure with its message.        |
| `test_conventions` | Returns a short Android unit-testing guide. Also served as the resource `android-test://conventions`. |

Planned: `find_untested` and `coverage_delta`, both based on Kover reports.

Instrumented tests, UI tests, and ADB are out of scope.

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
project's own code.

## Configuration

```
android-test-mcp [--project-dir <path>]
```

The server works on one Gradle project: the directory given by `--project-dir`, else by the
environment variable `ANDROID_TEST_MCP_PROJECT_DIR`, else the current directory. Gradle needs a
JDK. The server uses `JAVA_HOME` when it is set, and `java` from the `PATH` otherwise.

See the [root README](../../README.md#install-the-android-test-mcp-server) for the Kiro, Claude
Code, and Cursor configuration.

## Safety

- The server reads and runs nothing outside the project directory. A module whose directory is
  outside the project, directly or through a symlink, is refused.
- The server never starts a shell. It starts the project's Gradle wrapper JAR with `java` and
  passes the arguments as a list, so an argument cannot be read as a command.
- An agent chooses only the module, the variant, and the test filter. The module must be one that
  the settings file declares. The server builds the Gradle task name itself.
- Running tests executes the project's build scripts and test code, as `./gradlew test` does. Use
  the server only on projects you trust.

## Limits

- `list_modules` reads the settings file as text. It finds `include(...)` calls with literal
  paths. It does not find modules that a script adds in a loop.
- The module kind is a best guess from the build file. Convention plugins can hide it. When the
  guess is wrong, pass `variant` to `run_tests` explicitly.
- Test results are read from `build/test-results/`. A module that moves its build directory is not
  supported.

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

[Apache-2.0](../../LICENSE)
