# Brief for the agent under test

You are evaluating a toolkit for writing Android unit tests. Follow this brief exactly. The
harness measures the run from a log, so do the work with the tools described here.

## The task

In the Gradle project at `{{PROJECT_DIR}}`, write local unit tests for **{{CLASS_COUNT}} classes**
of the module `{{MODULE}}` that have missing coverage, and make them pass.

## Before anything else

Run this command once, as your very first action:

```
node "{{KIT_DIR}}/evals/mark.ts" --file "{{MARKS_FILE}}" start
```

## The tools

Your only way to build, run tests, or measure coverage is this command. Do not run `gradlew`,
`gradle`, or any other build command yourself.

```
node "{{KIT_DIR}}/evals/mcp-call.ts" --project "{{PROJECT_DIR}}" --log "{{LOG_FILE}}" <tool> [name=value ...]
```

The tools are `list_modules`, `find_untested`, `check_tests`, `run_tests`, `coverage_delta`,
`test_conventions`, and `mutation_check`. Arguments are `name=value` pairs, for example:

```
... test_conventions module={{MODULE}}
... find_untested module={{MODULE}} {{VARIANT_ARGUMENT}}timeoutSeconds=3000
... check_tests module={{MODULE}} tests=com.example.FooTest
... run_tests module={{MODULE}} {{VARIANT_ARGUMENT}}tests=com.example.FooTest classUnderTest=com.example.Foo timeoutSeconds=3000
... run_tests module={{MODULE}} {{VARIANT_ARGUMENT}}timeoutSeconds=3000
```

Each call prints a compact JSON result (or Markdown for `test_conventions`). A call can take
several minutes, because Gradle compiles the module first. Run one call at a time and wait for it.
Give your shell command a timeout of at least 30 minutes. Always pass `timeoutSeconds=3000` to
Gradle-backed tools.

Read and write source files with your normal file tools.

## Steps

1. Read the skill at `{{KIT_DIR}}/skills/android-unit-test/SKILL.md`. Follow it.
2. Call `test_conventions` with `module={{MODULE}}` once. Do not read
   `references/test-conventions.md` separately.
3. Call `find_untested` once to record the starting coverage and list candidates. Choose
   {{CLASS_COUNT}} classes in the order the tool gives. Skip a class that cannot be tested with a
   local unit test, and say why.
4. For each chosen class: read it, read an existing test in the module to learn its conventions,
   write one test class, and call `run_tests` with `tests` for that test class and
   `classUnderTest` for the class under test. Iterate until it passes. Run each new test class
   for the first time as soon as you have written it, before you write the next one.
5. Call `run_tests` for the whole module once, without `tests` or `classUnderTest`, to verify all
   tests pass and record the final coverage and delta.

## Rules

- Work only inside `{{PROJECT_DIR}}`. Read or change nothing in any other copy of the project.
- Change only files under the module's `src/test/` directory. Do not change production code, build
  files, or existing tests.
- Do not add dependencies. Use the test libraries that the module already has.
- If a test fails because the code under test has a bug, do not hide it. Keep the assertion that
  states the correct behavior, mark that single test with the framework's ignore annotation and a
  reason, and report the bug.
- Never weaken an assertion only to make a test pass.
- Stop after {{MAX_TOOL_CALLS}} calls of the command above, even if you are not finished, and report
  where you are. Reading and writing files does not count.

## Report

When you are done, reply with:

- the classes you chose, and the test file you wrote for each;
- for each test class: the number of tests, and what happened on its first run;
- anything you skipped or could not finish, with the reason;
- any bug you found in the code under test;
- any problem you had with the tools themselves: unclear results, wrong data, missing information.
