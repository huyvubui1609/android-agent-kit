# Repository status

## Where the kit stands

- Version 0.1.0 is published on npm as `@huyvubui1609/android-test-mcp` and tagged
  `android-test-mcp-v0.1.0`.
- Version 0.2.0 holds all the work since then.
- `npm run check` and the real-Gradle integration suite (23 of 23) passed on the 0.2.0 tree, and
  `npm audit --omit=dev` found no vulnerabilities.

## What was done

### 0.1.0

- Repository layout, npm workspace, lint, tests, and CI. The `android-test` MCP server with
  `list_modules`, `run_tests`, `find_untested`, `coverage_delta`, and `test_conventions`, and the
  `android-unit-test` skill. The server runs the Gradle wrapper without a shell and applies Kover
  through an init script when a module does not have it.
- The evaluation harness and one run on each of three repositories.
- Published to npm. CI passed on that commit.

### 0.2.0

- `find_untested` orders classes by missed lines, ranks classes a local unit test cannot reach
  last, leaves out generated code, pages with `offset`, reports lines and branches per class, and
  shows one class in full with `className`.
- `run_tests` returns class coverage with `classUnderTest` and reports exceptions printed by tests
  that passed.
- New tools: `check_tests` (weak-test checks) and `mutation_check` (mutants outside the project
  source tree).
- `test_conventions` returns only the sections for the libraries a module uses. Tool output is
  smaller.
- The skill requires tests that can fail and forbids reflection.
- Comparisons with a control on neuroshield-core and architecture-samples.

## What the measurements say

| Comparison       | Kit result                 | Control result                        |
| ---------------- | -------------------------- | ------------------------------------- |
| Agent A, build C | 328 lines, 20 tests, 243 s | 320-321 lines, 24-28 tests, 111-151 s |
| Agent B, build C | 324-338 lines, 7-13 tests  | 293-315 lines, 11-14 tests            |
| Agent B, build D | 326-328 lines, 8-12 tests  | 293-315 lines, 11-14 tests            |

The first two comparisons, on neuroshield-core and architecture-samples build B, found no kit
advantage. After the build C and D changes, every kit run with agent B covered more lines than
every control run. Agent A's one build C run also covered 328 lines against 320-321 in control runs,
but this is only one run.

The kit runs took longer in every pair. The measured factors were about 1.2 to 2.5: 1.61 to 2.19
for agent A's build C run against the three controls and 1.15 to 2.24 for agent B's build C and D
runs against the controls. The mutant probe supports no overall test-quality ranking: it tested
different classes and used few mutants per class. The detailed [evaluation](eval.md) gives the
method, review, limits, and all run tables.

## Known problems, open

- `run_tests` with `classUnderTest` runs Gradle twice and took 38 to 51 seconds per call on the
  measured module.
- Scratch mutation checks took 26 to 33 seconds per mutant: 3 mutants in 100 seconds and 11 builds
  in 291 seconds. Three of 11 mutants did not compile in one measured call.
- `mutation_check`, `check_tests`, and `printedExceptions` have never been measured in an agent run.
- The JUnit 5, MockK, and Turbine skill guidance has never been exercised because every measured
  module uses JUnit 4.
- The server was not loaded in Kiro, Claude Code, or Cursor themselves. A smoke test of the packed
  0.2.0 tarball passed through an MCP SDK client on both fixtures, and GitHub Copilot CLI
  discovered it and called `list_modules` and `run_tests`.
- On `AddEditTaskViewModel`, where agent B's kit runs wrote two or three tests, the runs killed one
  or two of four hand-written mutants. The coverage numbers let an agent stop once the lines appear
  covered.

## Suggested next steps

1. Make `run_tests` with `classUnderTest` cost one Gradle invocation, or return class coverage only
   on request, then repeat the measurement against controls. Success: the kit time factor moves
   toward the control and calls for the workflow do not include an unneeded second build.
2. Measure a second, larger repository with several modules and flavors. Now in Android is available
   at `evals/.ws/nia`. Success: agents show fewer module, variant, and class-selection errors.
3. Measure `mutation_check` in a run with fixed mutants written before the test-writing brief.
   Success: a blind run can compare killed-mutant counts with and without the tool.
4. Repeat with more runs per arm and a fixed, known model, using provider token accounting where
   available instead of character counts. Success: uncertainty and text cost are narrower.
5. Load the server in at least one real client and walk the workflow by hand. Success: the client
   can discover and use the tools without the harness bridge.

## Where things are

- The evaluation is in [`docs/eval.md`](eval.md).
- The 2026-12-31 run summaries and review/probe files are in
  [`evals/results/2026-12-31/`](../evals/results/2026-12-31).
- The harness is in [`evals/`](../evals); decisions are in
  [`docs/decisions.md`](decisions.md).
- Raw runs remain under `evals/.ws/ab/` on the machine where they were made and are not in the
  repository.
