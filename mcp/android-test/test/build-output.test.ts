import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  extractBuildErrors,
  extractCandidateVariants,
  extractTaskCandidates,
  isCompilerError,
  reportsAmbiguousTask,
  reportsFailingTests,
  reportsMissingTask,
  reportsNoMatchingTests,
  tailOf,
} from '../src/gradle/build-output.js';

const projectDir = path.resolve('work', 'my project');
const projectUrl = pathToFileURL(projectDir).href;

const COMPILE_FAILURE = `> Task :app:compileDebugUnitTestKotlin FAILED
e: ${projectUrl}/app/src/test/kotlin/LoginTest.kt:12:9 Unresolved reference 'assertEqual'.
e: ${projectUrl}/app/src/test/kotlin/LoginTest.kt:20:5 Type mismatch.
w: ${projectUrl}/app/src/test/kotlin/LoginTest.kt:3:1 Unused import.

FAILURE: Build failed with an exception.

* What went wrong:
Execution failed for task ':app:compileDebugUnitTestKotlin'.
> A failure occurred while executing the Kotlin compiler
   > Compilation error. See log for more details

* Try:
> Run with --stacktrace option to get the stack trace.

BUILD FAILED in 4s
`;

describe('extractBuildErrors', () => {
  it('returns compiler errors with project-relative paths, then the reason Gradle gives', () => {
    expect(extractBuildErrors(COMPILE_FAILURE, projectDir)).toEqual([
      "e: app/src/test/kotlin/LoginTest.kt:12:9 Unresolved reference 'assertEqual'.",
      'e: app/src/test/kotlin/LoginTest.kt:20:5 Type mismatch.',
      "Execution failed for task ':app:compileDebugUnitTestKotlin'.",
      '> A failure occurred while executing the Kotlin compiler',
      '> Compilation error. See log for more details',
    ]);
  });

  it('returns Java compiler errors with project-relative paths', () => {
    const file = path.join(projectDir, 'app', 'src', 'test', 'java', 'LoginTest.java');
    const output = `${file}:8: error: cannot find symbol\n    assertEqual(1, 2);\n`;

    expect(extractBuildErrors(output, projectDir)).toEqual([
      `${path.join('app', 'src', 'test', 'java', 'LoginTest.java')}:8: error: cannot find symbol`,
    ]);
  });

  it('reads output with Windows line endings', () => {
    const output =
      "* What went wrong:\r\nTask 'testReleaseUnitTest' not found in project ':app'.\r\n\r\n* Try:\r\n";

    expect(extractBuildErrors(output, projectDir)).toEqual([
      "Task 'testReleaseUnitTest' not found in project ':app'.",
    ]);
  });

  it('shortens forward-slash paths in BuildToolsApiCompilationWork Location lines', () => {
    const winProjectDir = 'C:\\work\\jvm-project';
    const output = [
      '* What went wrong:',
      "Execution failed for task ':calculator:compileTestKotlin' (registered by plugin 'org.jetbrains.kotlin.jvm').",
      '> A failure occurred while executing org.jetbrains.kotlin.compilerRunner.btapi.BuildToolsApiCompilationWork',
      '   > Kotlin compiler: UNRESOLVED_REFERENCE',
      '       Kotlin compiler error',
      "         Unresolved reference 'missingFunction'.",
      '         Location: C:/work/jvm-project/calculator/src/test/kotlin/fixture/calculator/BrokenTest.kt:8',
      '',
      '* Try:',
      '> Run with --stacktrace option to get the stack trace.',
    ].join('\n');

    expect(extractBuildErrors(output, winProjectDir)).toEqual(
      expect.arrayContaining([
        "Unresolved reference 'missingFunction'.",
        'Location: calculator/src/test/kotlin/fixture/calculator/BrokenTest.kt:8',
      ]),
    );
  });

  it('returns nothing for output without errors', () => {
    expect(extractBuildErrors('BUILD SUCCESSFUL in 2s\n', projectDir)).toEqual([]);
  });

  it('returns at most 30 lines', () => {
    const output = Array.from({ length: 50 }, (_, index) => `e: File.kt:${index}:1 Error`).join(
      '\n',
    );

    expect(extractBuildErrors(output, projectDir)).toHaveLength(30);
  });
});

describe('output markers', () => {
  it('recognizes failing tests', () => {
    expect(reportsFailingTests('> There were failing tests. See the report at: file:///x')).toBe(
      true,
    );
    expect(reportsFailingTests(COMPILE_FAILURE)).toBe(false);
  });

  it('recognizes a filter that matched no test', () => {
    expect(
      reportsNoMatchingTests('> No tests found for given includes: [a.*](--tests filter)'),
    ).toBe(true);
    expect(reportsNoMatchingTests(COMPILE_FAILURE)).toBe(false);
  });
});

describe('isCompilerError', () => {
  it('recognizes Kotlin and Java compiler errors, and nothing else that Gradle prints', () => {
    expect(
      isCompilerError("e: app/src/test/kotlin/LoginTest.kt:12:9 Unresolved reference 'x'."),
    ).toBe(true);
    expect(isCompilerError('app/src/test/java/LoginTest.java:7: error: cannot find symbol')).toBe(
      true,
    );
    expect(isCompilerError('w: app/src/test/kotlin/LoginTest.kt:3:1 Unused import.')).toBe(false);
    expect(isCompilerError("Execution failed for task ':app:koverXmlReportDebug'.")).toBe(false);
    expect(isCompilerError("Plugin [id: 'org.jetbrains.kotlinx.kover'] was not found.")).toBe(
      false,
    );
  });
});

describe('reportsAmbiguousTask and reportsMissingTask', () => {
  it('recognizes an ambiguous task and extracts candidates and variants', () => {
    const output =
      "Cannot locate tasks that match ':app:testDebugUnitTest' as task 'testDebugUnitTest' is ambiguous in project ':app'. Candidates are: 'testDemoDebugUnitTest', 'testFullDebugUnitTest'.";
    expect(reportsAmbiguousTask(output)).toBe(true);
    expect(reportsMissingTask(output)).toBe(false);
    expect(extractTaskCandidates(output)).toEqual([
      'testDemoDebugUnitTest',
      'testFullDebugUnitTest',
    ]);
    expect(extractCandidateVariants(output)).toEqual(['demoDebug', 'fullDebug']);
  });

  it('recognizes an ambiguous Kover task and extracts variants', () => {
    const output =
      "Task 'koverXmlReportDebug' is ambiguous in project ':core:domain'. Candidates are: 'koverXmlReportDemoDebug', 'koverXmlReportProdDebug'.";
    expect(reportsAmbiguousTask(output)).toBe(true);
    expect(reportsMissingTask(output)).toBe(false);
    expect(extractTaskCandidates(output)).toEqual([
      'koverXmlReportDemoDebug',
      'koverXmlReportProdDebug',
    ]);
    expect(extractCandidateVariants(output)).toEqual(['demoDebug', 'prodDebug']);
  });

  it('recognizes a task that does not exist', () => {
    const output = "Task 'testDebugUnitTest' not found in project ':core'.";
    expect(reportsAmbiguousTask(output)).toBe(false);
    expect(reportsMissingTask(output)).toBe(true);
    expect(extractCandidateVariants(output)).toEqual([]);
    expect(reportsMissingTask(COMPILE_FAILURE)).toBe(false);
  });
});

describe('tailOf', () => {
  it('returns the last non-empty lines', () => {
    expect(tailOf('one\r\n\r\ntwo  \nthree\n\n', 2)).toBe('two\nthree');
  });
});
