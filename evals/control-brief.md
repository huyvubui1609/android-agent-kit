# Brief for the agent of a control run

You are taking part in an evaluation of how an AI coding agent writes Android unit tests. Follow
this brief exactly. The harness measures the run from a log, so do the work with the command
described here.

## The task

In the Gradle project at `{{PROJECT_DIR}}`, write local unit tests for **{{CLASS_COUNT}} classes**
of the module `{{MODULE}}` that have missing coverage, and make them pass.

## Before anything else

Run this command once, as your very first action:

```
node "{{HARNESS_DIR}}/mark.ts" --file "{{MARKS_FILE}}" start
```

## Gradle

Your only way to run Gradle is this command. Do not run `gradlew`, `gradle`, or any other build
command yourself.

```
node "{{HARNESS_DIR}}/gradle-call.ts" --project "{{PROJECT_DIR}}" --log "{{LOG_FILE}}" -- <gradle arguments>
```

Everything after `--` goes to the project's Gradle wrapper unchanged, for example:

```
... -- :app:testDebugUnitTest --tests com.example.FooTest
```

The command prints Gradle's own output. The unit tests of this module use the `{{VARIANT}}`
variant. A call can take several minutes, because Gradle compiles the module first. Run one call at
a time and wait for it. Give your shell command a timeout of at least 30 minutes.

Read and write source files with your normal file tools.

## Steps

1. Choose {{CLASS_COUNT}} classes of the module that have missing test coverage. Prefer view models
   and use cases, then other classes that hold logic. Do not choose UI classes. Skip a class that
   cannot be tested with a local unit test, and say why.
2. For each chosen class: read it, read an existing test in the module to learn its conventions,
   write one test class, and run that test class with Gradle. Iterate until it passes. Run each new
   test class for the first time as soon as you have written it, before you write the next one.
3. Run the unit tests of the whole module once.

The harness measures the coverage of the module before and after your run. Do not measure it
yourself.

## Rules

- Work only inside `{{PROJECT_DIR}}`. Read or change nothing outside it, and nothing in any other
  copy of the project.
- Change only files under the module's `src/test/` directory. Do not change production code, build
  files, or existing tests.
- Do not add dependencies or plugins. Use the test libraries that the module already has.
- If a test fails because the code under test has a bug, do not hide it. Keep the assertion that
  states the correct behavior, mark that single test with the framework's ignore annotation and a
  reason, and report the bug.
- Never weaken an assertion only to make a test pass.
- Stop after {{MAX_TOOL_CALLS}} Gradle calls, even if you are not finished, and report where you
  are.

## Report

When you are done, reply with:

- the classes you chose, and the test file you wrote for each;
- for each test class: the number of tests, and what happened on its first run;
- anything you skipped or could not finish, with the reason;
- any bug you found in the code under test;
- any problem you had with the build, or with finding what to test.
