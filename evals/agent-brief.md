# Brief for the agent under test

You are evaluating a toolkit for writing Android unit tests. Follow this brief exactly. The
harness measures the run from a log, so do the work with the tools described here.

## The task

In the Gradle project at `{{PROJECT_DIR}}`, write local unit tests for **{{CLASS_COUNT}} classes**
of the module `{{MODULE}}` that have missing coverage, and make them pass.

## The tools

Your only way to build, run tests, or measure coverage is this command. Do not run `gradlew`,
`gradle`, or any other build command yourself.

```
node "{{KIT_DIR}}/evals/mcp-call.ts" --project "{{PROJECT_DIR}}" --log "{{LOG_FILE}}" <tool> [name=value ...]
```

The tools are `list_modules`, `find_untested`, `run_tests`, `coverage_delta`, and
`test_conventions`. Arguments are `name=value` pairs, for example:

```
... find_untested module={{MODULE}} {{VARIANT_ARGUMENT}}limit=15 timeoutSeconds=3000
... run_tests module={{MODULE}} {{VARIANT_ARGUMENT}}tests=com.example.FooTest timeoutSeconds=3000
... coverage_delta module={{MODULE}} {{VARIANT_ARGUMENT}}timeoutSeconds=3000
```

Each call prints a JSON result. A call can take several minutes, because Gradle compiles the module
first. Run one call at a time and wait for it. Give your shell command a timeout of at least 30
minutes. Always pass `timeoutSeconds=3000`.

Read and write source files with your normal file tools.

## Steps

1. Read the skill at `{{KIT_DIR}}/skills/android-unit-test/SKILL.md` and its reference
   `{{KIT_DIR}}/skills/android-unit-test/references/test-conventions.md`. Follow them.
2. Call `coverage_delta` once to record the starting coverage of the module.
3. Call `find_untested` and choose {{CLASS_COUNT}} classes from its list. Prefer classes with
   priority `viewmodel` or `usecase`, then `other`. Do not choose classes with priority `ui`. Skip a
   class that cannot be tested with a local unit test, and say why.
4. For each chosen class: read it, read an existing test in the module to learn its conventions,
   write one test class, and call `run_tests` with a `tests` filter for that test class. Iterate
   until it passes. Run each new test class for the first time as soon as you have written it,
   before you write the next one.
5. Call `run_tests` for the whole module once, without a `tests` filter.
6. Call `coverage_delta` again.

## Rules

- Work only inside `{{PROJECT_DIR}}`. Read or change nothing in any other copy of the project.
- Change only files under the module's `src/test/` directory. Do not change production code, build
  files, or existing tests.
- Do not add dependencies. Use the test libraries that the module already has.
- If a test fails because the code under test has a bug, do not hide it. Keep the assertion that
  states the correct behavior, mark that single test with the framework's ignore annotation and a
  reason, and report the bug.
- Never weaken an assertion only to make a test pass.
- Stop after {{MAX_TOOL_CALLS}} tool calls, even if you are not finished, and report where you are.

## Report

When you are done, reply with:

- the classes you chose, and the test file you wrote for each;
- for each test class: the number of tests, and what happened on its first run;
- anything you skipped or could not finish, with the reason;
- any bug you found in the code under test;
- any problem you had with the tools themselves: unclear results, wrong data, missing information.
