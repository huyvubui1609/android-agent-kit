# Decisions

Each entry records what was decided, why, and what it costs. Add new entries at the end.

## 1. One repository, scoped npm packages

Date: 2026-12-29

Skills, rules, workflows, and MCP servers live in one repository named `android-agent-kit`, so
that evaluations, CI, and documentation are shared. npm packages are published under the
`@huyvubui1609` scope, because the unscoped name `android-agent-kit` is taken on npm. Each package
is versioned and tagged on its own, for example `android-test-mcp-v0.1.0`. A tool that outgrows the
repository can be moved out with `git subtree split`, which keeps its history.

## 2. MCP servers are written in TypeScript

Date: 2026-12-29

The `android-test` server uses TypeScript on Node.js with the official `@modelcontextprotocol/sdk`
(1.32.3 when this was decided).

The alternative was the official Kotlin SDK (0.17.0 at the time). Kotlin matches the language of
the projects the server works on and could call the Gradle Tooling API directly. It lost on
distribution: a JVM server ships as a JAR or a native binary that each user downloads and points
to, while an npm package starts with one `npx` line in any agent's configuration. The server only
runs the Gradle wrapper and reads its output files, so it does not need to run inside the JVM.

Cost: contributors need Node.js as well as the Android toolchain.

## 3. stdio transport first

Date: 2026-12-29

The server speaks MCP over stdio. It works on a local checkout and runs local Gradle builds, so a
network transport adds nothing yet. Every supported agent can start a stdio server.

## 4. Apache-2.0

Date: 2026-12-29

The whole repository is licensed under Apache-2.0. Every `package.json` and every `SKILL.md`
declares it. A published package carries its own copy of `LICENSE` and `NOTICE`, because npm only
packs files that are inside the package directory. A test in `scripts/` fails when a copy differs
from the root file.

## 5. Supported Node.js versions

Date: 2026-12-29

Published packages support Node.js 22 and newer. Node.js 20 reached end of life on 2026-04-30.
CI runs Node.js 22, 24, and 26 on Ubuntu, and Node.js 24 on Windows, because the Gradle wrapper is
started differently there.

Working on the repository itself needs Node.js 22.18 or newer. The scripts in `scripts/` are
TypeScript files that Node.js runs directly by stripping the types, which is on by default from
that version. For this reason the scripts use only erasable TypeScript syntax, enforced by
`erasableSyntaxOnly` in the root `tsconfig.json`.

## 6. Tooling

Date: 2026-12-29

- npm workspaces. The workspace list is `mcp/*`.
- TypeScript 6.0, not 7. typescript-eslint 8 supports TypeScript below 6.1.
- ESLint 10 with the type-checked `strict` preset of typescript-eslint. Prettier formats.
- Vitest for unit tests. Each package owns its tests. The root suite covers `scripts/`.
- Development tools are installed once, at the root. Packages declare only runtime dependencies.

## 7. Skill format and validation

Date: 2026-12-29

Skills follow the Agent Skills specification and live in `skills/<name>/SKILL.md`, a location the
`skills` CLI discovers without configuration. The repository has no root `SKILL.md`, because it
holds more than one skill.

`scripts/validate-skills.ts` enforces the specification's frontmatter rules and rejects fields
outside it, so that every skill stays portable across agents. Cost: agent-specific frontmatter
fields cannot be used.

## 8. Packages stay private until the owner approves a release

Date: 2026-12-29

A new package starts with `"private": true`, which makes `npm publish` fail. Remove the flag only
when the owner approves its first release. `@huyvubui1609/android-test-mcp` 0.1.0 was approved and
published on 2026-12-29. The npm scope belongs to the npm organization `huyvubui1609`. A release
is tagged `<package>-v<version>`, for example `android-test-mcp-v0.1.0`.

## 9. GitHub Actions are pinned to commit SHAs

Date: 2026-12-29

Workflows reference each action by full commit SHA, with the version in a comment. A tag can be
moved to different code. A commit SHA cannot. Use action versions that run on the `node24` runtime
(`actions/checkout` and `actions/setup-node` from v5 on); older versions run on `node20`.

## 10. The server starts Gradle without a shell

Date: 2026-12-29

`run_tests` starts the project's Gradle wrapper JAR with `java` and passes the arguments as a
list: `java -classpath gradle/wrapper/gradle-wrapper.jar org.gradle.wrapper.GradleWrapperMain`.
This is what the `gradlew` scripts do.

The alternative was to run `gradlew` or `gradlew.bat`. On Windows, Node.js starts a `.bat` file
only through `cmd.exe`, which parses the command line again, so a test filter chosen by the agent
could be read as a command. Without a shell, that cannot happen on any platform.

Cost: the server does not read `JAVA_OPTS` or `GRADLE_OPTS`, which the scripts pass to the small
launcher JVM. Settings for the build itself, in `gradle.properties`, still apply.

## 11. Modules come from the settings file, read as text

Date: 2026-12-29

`list_modules` parses `settings.gradle(.kts)` for `include` calls and `projectDir` overrides. It
does not start Gradle, so it answers in milliseconds and works before the project builds.
`run_tests` accepts only modules found this way.

Cost: modules that a settings script adds with code are not found, and the module kind (Android or
JVM) is a guess from the build file. The package README lists these limits.

## 12. The conventions guide is a tool and a resource, kept in two copies

Date: 2026-12-29

The guide is served as the MCP resource `android-test://conventions` and returned by the tool
`test_conventions`. Several agents do not let the model read a resource on its own, and every
agent can call a tool.

The text lives in `skills/android-unit-test/references/test-conventions.md`, which is the copy to
edit, and in `mcp/android-test/resources/`. The skill and the npm package are installed
separately, so each must carry the file. A test in `scripts/` fails when the copies differ.

## 13. Fixture projects and two levels of tests

Date: 2026-12-29

Unit tests replace Gradle with a stand-in and run on every Node.js version in CI. Integration
tests start the built server over stdio and run real Gradle builds of two fixture projects in
`mcp/android-test/fixtures/`: a Kotlin/JVM build and an Android library with product flavors. The
Android fixture exists because the `test<Variant>UnitTest` task names and the flavor handling are
the part most likely to break, and a JVM build does not exercise them.

Cost: the integration job needs a JDK and the Android SDK and takes minutes. It runs as a separate
CI job on Ubuntu and Windows.

## 14. Coverage works on projects that do not apply Kover

Date: 2026-12-29

`find_untested` and `coverage_delta` first run the module's own Kover task. When Gradle reports
that the task does not exist, and offers no other Kover task, the server repeats the build with
`--init-script` and its own script, which applies a pinned Kover version to that one module. The
project's files are not changed.

The alternative was to require Kover in the project. Many Android projects use JaCoCo or measure
nothing, so the tools would fail on the projects that need them most.

Cost: the first coverage call on such a module runs Gradle twice, and the injected Kover version
must stay compatible with the project's Gradle, Kotlin, and Android Gradle plugin versions.

## 15. The previous coverage measurement is stored in the build directory

Date: 2026-12-29

`coverage_delta` writes the totals of each successful measurement to
`<module>/build/android-test-mcp/coverage-<task>.json` and compares the next measurement with it.

The alternative was to keep it in the memory of the server. An agent session often outlives the
server process, and the comparison is the point of the tool, so it must survive a restart. The
build directory is ignored by version control and removed by `gradle clean`, which is the reset a
developer expects.

## 16. The evaluation measures from a log, not from the agent's report

Date: 2026-12-29

The agent under test reaches Gradle only through `evals/mcp-call.ts`, which calls the real MCP
server over stdio and logs every call. `evals/summarize.ts` turns the log and `git status` of the
repository under test into the numbers in `docs/eval.md`.

The alternative was to ask the agent how many tests it wrote and how often they failed. An agent's
account of its own work is the thing under evaluation, so it cannot also be the measurement.

Cost: the agent uses a command-line bridge, not its own MCP client, so the evaluation does not
cover how a client presents the tools.

## 17. Mechanical checks for printed exceptions and weak tests

Date: 2026-12-30

Version 0.2.0 adds two mechanical checks to `@huyvubui1609/android-test-mcp`:

1. `run_tests` scans `<system-out>` and `<system-err>` of passing `<testsuite>` JUnit XML reports
   for Java/Kotlin stack traces and returns them in `printedExceptions` (advisory; `status` does
   not change). Suites with any `<failure>` or `<error>` test case are skipped so the trace of a
   reported failure is never duplicated.
2. A new `check_tests` tool scans Kotlin and Java files in `src/test*` without running Gradle and
   reports `no_assertion`, `reflection`, `swallowed_exception`, and `constant_assertion`.
   `run_tests` includes the same findings in `testFindings`, but only when called with a `tests`
   filter, so whole-module runs do not bury the agent in findings about untouched tests.

Why: the measured comparison showed that advice written only in the skill did not change outcomes.
These two checks read build output and test source directly, which a prompt cannot do on its own.

Known limits of the heuristics:

- Gradle logs `<system-out>` and `<system-err>` per test class, not per test function. A finding
  cannot name the test function that printed it, and intentional error logging by the code under
  test looks the same as a swallowed failure.
- Stack-trace detection requires the header line to be immediately followed by an `at ...` frame,
  so traces with a multi-line message before the first frame are missed.
- `check_tests` scans blanked source text instead of parsing a compiler AST, favoring precision
  over recall. It recognizes balanced nested type arguments (including Kotlin function types),
  Roborazzi (`captureRoboImage`, `captureRoboGif`, `captureScreenRoboImage`), Paparazzi
  (`snapshot` and `gif` on a receiver containing `paparazzi`, case-insensitively), qualified
  Mockito BDD `should`, `shouldHaveNoInteractions`, and `shouldHaveNoMoreInteractions` calls,
  screenshot helpers starting with `capture` plus an uppercase, digit, or underscore suffix or an
  action prefix (`compare`, `match`, `take`, `record`, `render`, `diff`, `save`, `test`) before
  `Screenshot`/`Snapshot`, and same-file extension, companion, private-class/object, and Java
  `static` helpers (excluding `override` / `@Override` methods). Custom assertion helpers in
  another file outside those names can still produce false `no_assertion` findings, and
  `capture<Suffix>` helpers used for non-screenshot purposes can hide a missing assertion. Complex constant expressions, 3-argument `assertEquals`
  calls, and reflection outside the listed names (`isAccessible`, `setAccessible`,
  `getDeclaredField`, `getDeclaredMethod`, `declaredMemberProperties`, `sun.misc.Unsafe`,
  `jdk.internal.misc.Unsafe`) are not reported.
- In `swallowed_exception`, a `catch` block that assigns to a variable or appends to a list is
  skipped when an assertion appears later in the test, which can miss a dead assignment if an
  unrelated assertion follows.
- `check_tests` caps output at 50 findings (25 in `run_tests`) and 500 checked files.

## 18. Rank by missing coverage, cut calls to N + 2, and shrink tool output

Date: 2026-12-30

Version 0.2.0 changes four things in `@huyvubui1609/android-test-mcp` and `android-unit-test` in
response to the architecture-samples comparison (where the kit took 10–11 calls and 209–258 s vs
4 calls and 111–151 s for the control, spent 63–88 s in coverage-only calls, and directed all kit
runs to view models that already had 80–88% coverage):

1. **`find_untested` ordering and filtering.** Candidates are ordered non-UI first and UI last,
   then by missed lines descending, lowest line coverage percent, and class name. `kind`
   (`viewmodel`, `usecase`, `ui`; omitted for `other`) is informational and no longer outranks
   missing coverage. Generated classes are excluded both by a short name/package pattern list
   (including `hilt_aggregated_deps` and `dagger.hilt.internal.aggregatedroot.codegen`) and by
   having no source file under the module's source sets (`omittedGenerated`). Hand-written
   Dagger/Hilt `@Module` classes are also excluded from list results (`omittedDiModules`), because
   they wire dependencies rather than hold testable logic. Generated classes are filtered before
   counting classes per file, which fixes empty `missedLines` on Compose files that share a source
   file with `ComposableSingletons`. When `missedLines` is still empty despite missed lines,
   `missedLinesNote` states why.
2. **N + 2 workflow.** `find_untested` seeds the coverage baseline when none exists. `run_tests`
   gains optional `classUnderTest`: after a passing run, it runs a full-module Kover report (never
   with `--tests`) and returns `classCoverage` reflecting all tests in the module. Passing
   whole-module `run_tests` runs Kover, updates the baseline, and returns `coverage` and `delta`.
   Failed runs never measure or return coverage. `coverage_delta` remains available.
3. **Less text.** Tool results use compact JSON and omit empty arrays, empty strings, zero
   `omitted*` counts, and null optional fields. `find_untested` defaults to `limit = 5` and uses
   6 line ranges in list mode, while omitting per-class `percent` and zero-branch counters.
   `test_conventions` accepts `module`, detects test libraries from the build file, version
   catalog aliases referenced in `test*` configurations, and `src/test*` imports, and returns only
   applicable `##` sections without modifying `resources/test-conventions.md`. Tool descriptions
   and `SKILL.md` were tightened, and unit tests guard the size of `find_untested` and
   `tools/list`.
4. **Coroutine branches.** Kover XML `<line>` elements carry only `nr`, `mi`, `ci`, `mb`, and
   `cb`, and `invokeSuspend` mixes compiler-generated suspension state-machine checks with real
   conditionals. Because the report provides no reliable way to separate them, numbers are left as
   Kover reports them and one sentence in the tool description, README, and skill tells the agent
   how to read `partlyCoveredLines` at suspension points.

Known limits:

- `run_tests` with `classUnderTest` invokes Gradle twice inside one tool call (filtered test run,
  then full-module Kover report), trading extra server time on passing runs for fewer agent turns
  and accurate full-module coverage.
- Classes whose Kotlin files do not follow package directories or use `@file:JvmName` are excluded
  from `find_untested` list mode as having no matching source file, though explicit `className`
  lookup still finds them.
- `isDiModule` inspects annotation lines directly above the class keyword and checks for
  `dagger.Module` import or `@dagger.Module`; unusual formatting can miss a module or require
  explicit `className` inspection.

## 19. Keep unreachable Android classes late and add compact paging

Date: 2026-12-31

Version 0.2.0 recognizes classes that appear unreachable to a local unit test only when source
text shows a constructor parameter of a concrete Android/runtime navigation type and the module
has neither Robolectric nor MockK/Mockito in test dependencies. The class is ranked after
ordinary and UI candidates and gets an `unreachableReason`. The measured candidate is
`TodoNavigationActions`, whose constructor needs `NavHostController`; on
`evals/.ws/todo` `:app` it is last in the 23-class missed-lines result and reports that reason.
SavedStateHandle, classes that import only lifecycle or annotation types, and constructor
parameters behind interfaces are not marked. Robolectric or a mocking dependency suppresses the
rule. Known limits are false negatives for Android APIs not in the constructor allowlist and false
positives for a real value type with a concrete Android name outside the allowlist.

`find_untested` list entries omit `untestedMethods`, add `offset` and `nextOffset`, and keep
`untestedMethods` only for `className` detail. After changing the test file, three warm runs of
filtered `StatisticsUtilsTest` took 41.8 s, 32.8 s, and 35.5 s (median 35.5 s). Three runs with
`classUnderTest=...StatisticsUtilsKt` took 63.8 s, 56.5 s, and 49.5 s (median 56.5 s). The
class-under-test path costs 21.0 s, or 59%, more in this condition because it runs Gradle twice.
It preserves full-module class coverage and keeps filtered test details from JUnit XML.

The result says that Kover branch totals can grow when a suspend or previously unexecuted method
runs. `find_untested` reports branch counts without changing Kover's numbers, and paging is used
instead of growing the default list beyond the 3,000-character guard.

## 20. Mutate by init script, outside the project

Date: 2026-12-31

Version 0.2.0 ships `mutation_check` with Gradle init-script source substitution. Each mutant is
copied to a temporary directory outside the project. The init script replaces the module's main
Kotlin compile task source (and its Java compile task for Java candidates) with that copy for one
Gradle invocation. The project source is never opened for writing.

We proved the route in scratch copies of both fixture projects. For JVM, setting
`compileKotlin` source to an external `Calculator.kt` with `+` changed to `-` made
`CalculatorTest.add returns the sum()` fail, with configuration cache on. An ordinary
`:calculator:test` with configuration cache off recompiled the original source and passed. The
source SHA-256 remained unchanged. For Android, setting `compileDemoDebugKotlin` source to an
external `Counter.kt` with `value += 1` changed to `value -= 1` made two `CounterTest` methods
fail, with configuration cache on. The source SHA-256 remained unchanged. Ordinary Android builds
also returned to the original source.

The result is compact and contains only mutation counts and survivors: `candidateCount`,
`chosenCount`, `selection`, `killed`, `survived`, `invalid`, and each survivor's file, line,
original text, and mutated text. It never reports advice paragraphs.

Mutants are text replacements, not syntax-tree mutations. The operators are `==`/`!=`,
`<`/`<=`/`>`/`>=`, `&&`/`||`, `true`/`false`, clearly arithmetic `+`/`-`, integer plus one,
negated `if`, and negated boolean `return`. Recognition is disabled for annotations, imports,
string literals/templates, comments, type parameters, and generic bounds. Some survivors are
equivalent to the original; invalid mutants do not compile. The default sample is 4 and the
hard cap is 10, so 4–10 mutants say little about a large class.

At most one mutation check runs per server process. Temporary external copies are removed after
the call. Cancellation and timeout stop Gradle and need no source rollback. Integration tests
compare `git status --porcelain` before and after killed, survivor, invalid, broken-test, and
timeout-capable calls on both fixtures.

A scratch-clone measurement of `StatisticsUtilsKt` with `StatisticsUtilsTest` took 110.4 s
for 3 attempted mutants (36.8 s per mutant): 2 killed, 0 survived, 1 invalid, 286 compact result
characters. Against `DefaultTaskRepositoryTest`, it took 107.2 s for 3 attempts (35.7 s per
mutant): 0 killed, 2 survived, 1 invalid, 838 compact result characters. The independent
`AddEditTaskViewModelCreateTest` call took 463.2 s for 11 attempted mutants (42.1 s per mutant):
4 killed, 4 survived, 3 invalid, 1225 compact result characters, with a cap of 8. The default
cap of 4 keeps a default call for this module near two minutes.

## 21. Run tests and measure coverage in one Gradle build

Date: 2027-01-01

In development builds of 0.2.0, `run_tests` with `classUnderTest` or for a whole module ran
Gradle twice: first the test task with `--tests` and `--rerun-tasks`, then the Kover report task
(`koverXmlReport`) which executed every unit test of the module again. On architecture-samples
`:app`, this added 38 to 51 seconds per call and reached a median runtime of 132.2 s.

`run_tests` now starts one Gradle build for these calls: the module's Kover report task
(`runKoverReport`). That task runs all unit tests of the module and generates the Kover XML report.
The server reads the JUnit XML report directory produced by that same build and narrows the
results in memory to the requested `tests` filter. Filtered runs without `classUnderTest` continue
to run only the test task with `--tests` and measure no coverage.

Three alternatives were considered and rejected:

1. Coverage only on request (an extra `find_untested className` call): $N+2$ tool calls become
   $2N+2$, and that call still runs every test of the module.
2. One build passing `--tests` directly to the Kover report task: Kover measures coverage only
   for the filtered tests, so classes with coverage from other test files report covered lines
   as missed.
3. Merging a filtered run with stored baseline coverage: Stale when production code or other test
   files change; branch coverage totals cannot be reliably merged from line-level XML data.

How narrowing stays correct (`src/gradle/test-filter.ts`):

- Class-level matching mirrors Gradle: `*` wildcard matching, simple class name when the filter
  starts with an uppercase letter, and nested test classes counting with their enclosing class.
- JUnit XML stores test display names, not method names, so the server does not decide
  method-level selection from XML alone. If a filter selects single test methods (`Class.method`
  or a leading wildcard with other test classes present), or matches no class in the results, the
  server falls back to running the filtered test task (`--tests`, `--rerun-tasks`) while keeping
  the Kover report of the first build. This fallback costs two builds.
- Compiler errors are extracted and reported directly from the one build without starting a
  second build.
- Failures without test results (e.g. missing tasks, Kover plugin resolution failure) fall back
  to running the plain test task.
- When tests outside the filter fail, the run returns `status: 'passed'` with a `coverageNote`
  explaining that coverage requires every test of the module to pass, naming the count of failing
  tests outside the filter.
- Flavor ambiguity handling: ambiguous tasks list candidate variants (e.g., `"demoDebug"`,
  `"prodDebug"`) without claiming missing tasks are product flavor issues.

Measurements (wall seconds of one `run_tests` call through a long-lived server after `find_untested`,
with a comment appended to the test file before each call, on Windows 11, 8 cores, 16 GB):

| Project, call                                                                                                | Before (two builds)                                   | After (one build)                                |
| ------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------- | ------------------------------------------------ |
| architecture-samples `ee66e15` `:app` debug, tests=`StatisticsUtilsTest`, classUnderTest=`StatisticsUtilsKt` | 160.9, 152.5, 111.8, 170.6, 87.3, 72.0 (median 132.2) | 46.7, 40.1, 29.1, 40.3, 48.2, 32.3 (median 40.2) |
| architecture-samples, whole module (46 tests)                                                                | 148.2, 121.9, 117.5 (median 121.9)                    | 39.5, 32.0, 43.1 (median 39.5)                   |
| Android fixture `:counter` demoDebug, class call                                                             | 30.1, 29.7, 25.2 (median 29.7)                        | 15.4, 20.1, 24.7 (median 20.1)                   |
| JVM fixture `:calculator`, class call                                                                        | 43.0, 25.8, 50.9 (median 43.0)                        | 36.8, 52.0, 28.4 (median 36.8)                   |

Results were identical before and after (4 tests, 7/0 class lines; 46 tests, 290 lines). Output
size: 584–586 characters after (was 585–587) for class calls, and 377 characters after (was 378)
for whole-module runs.

Known costs and tradeoffs:

- A call with `classUnderTest` runs all module tests even when the selected test class fails.
- Method filters with `classUnderTest` require two builds, running the full module first.
- The coverage path does not pass `--rerun-tasks`; it clears the test task results directory
  before starting Gradle to preserve incremental compilation.
- JUnit 4 static nested test classes are counted with their enclosing class.
- Calling an Android module with product flavors without `variant` can attempt Kover and test
  tasks before reporting ambiguity candidates.
