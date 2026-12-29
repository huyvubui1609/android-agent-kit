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
