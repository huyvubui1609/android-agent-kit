import { describe, expect, it } from 'vitest';
import { generateMutations, spreadMutations } from '../src/gradle/mutations.js';
import { decideMutationRun } from '../src/tools/mutation-check.js';

describe('mutation generation', () => {
  it('generates comparison, boolean, arithmetic, integer, if, and return mutants', () => {
    const source = [
      'fun check(value: Int, flag: Boolean): Boolean {',
      '    if (value < 10) {',
      '        return flag && value + 1 == 10',
      '    }',
      '    return value == 1',
      '}',
    ].join('\n');
    const candidates = generateMutations(source);

    expect(candidates.map((candidate) => candidate.kind)).toEqual(
      expect.arrayContaining([
        'comparison',
        'boolean',
        'arithmetic',
        'integer',
        'negated_if',
        'negated_return',
      ]),
    );
    expect(candidates.some((candidate) => candidate.originalText.includes('<'))).toBe(true);
  });

  describe('mutation fate decisions', () => {
    const baseSummary = {
      totals: { tests: 2, passed: 2, failed: 0, skipped: 0 },
      failures: [],
      omittedFailures: 0,
      skippedTests: [],
      printedExceptions: [],
      omittedPrintedExceptions: 0,
      ranClasses: ['fixture.ExampleTest'],
    };

    it('kills only from a failed or errored report', () => {
      const failed = {
        ...baseSummary,
        totals: { tests: 2, passed: 1, failed: 1, skipped: 0 },
        failures: [
          {
            className: 'fixture.ExampleTest',
            testName: 'detects',
            type: 'AssertionError',
            message: 'wrong',
            stack: [],
          },
        ],
      };

      expect(
        decideMutationRun(
          1,
          'There were failing tests',
          failed,
          '/tmp/mutation/Example.kt',
          '/project',
        ),
      ).toEqual({ status: 'killed' });
    });

    it('survives only when all filtered reports pass', () => {
      expect(decideMutationRun(0, '', baseSummary, '/tmp/mutation/Example.kt', '/project')).toEqual(
        { status: 'survived' },
      );
    });

    it('counts a mutant compile error as invalid', () => {
      expect(
        decideMutationRun(
          1,
          'e: C:/tmp/android-test-mcp-mutation-a/Example.kt:3:5 Unresolved reference',
          null,
          'C:/tmp/android-test-mcp-mutation-a/Example.kt',
          'C:/project',
        ),
      ).toEqual({ status: 'invalid' });
    });

    it('does not turn an unrelated build failure into a kill or invalid', () => {
      expect(
        decideMutationRun(
          1,
          "* What went wrong:\nTask 'missingTask' not found",
          null,
          '/tmp/mutation/Example.kt',
          '/project',
        ),
      ).toMatchObject({ status: 'build_failed' });
    });

    it('reports no test evidence as no_tests', () => {
      expect(
        decideMutationRun(0, 'No tests found', null, '/tmp/Example.kt', '/project'),
      ).toMatchObject({ status: 'no_tests' });
    });
  });

  it('does not mutate annotations, imports, strings, comments, or generic bounds', () => {
    const source = [
      'import org.example.Type',
      '@Test',
      'fun <T> convert(value: T): String = "$value"',
      '// value == false',
      'class Foo<T : Comparable<T>>',
    ].join('\n');
    const candidates = generateMutations(source);

    expect(candidates).toEqual([]);
  });

  it('does not mutate string templates or generic bounds even beside executable text', () => {
    const source = [
      'fun <T : Comparable<T>> format(value: T): String = "value=$value"',
      'fun bounded<T>(value: T): String where T : CharSequence = "$value"',
      'fun sample(value: Int) = if (value < 10) "low=$value" else "high=$value"',
    ].join('\n');

    const candidates = generateMutations(source);

    expect(candidates.some((candidate) => candidate.line === 1 || candidate.line === 2)).toBe(
      false,
    );
  });

  it('spreads candidates across functions', () => {
    const candidates = [
      {
        file: 'A.kt',
        absoluteFile: '/A.kt',
        line: 1,
        originalText: 'x',
        mutatedText: 'y',
        kind: 'boolean' as const,
        functionName: 'one',
        covered: true,
      },
      {
        file: 'A.kt',
        absoluteFile: '/A.kt',
        line: 2,
        originalText: 'x',
        mutatedText: 'y',
        kind: 'boolean' as const,
        functionName: 'one',
        covered: false,
      },
      {
        file: 'A.kt',
        absoluteFile: '/A.kt',
        line: 3,
        originalText: 'x',
        mutatedText: 'y',
        kind: 'comparison' as const,
        functionName: 'two',
        covered: false,
      },
    ];
    expect(spreadMutations(candidates, 3).map((candidate) => candidate.functionName)).toEqual([
      'one',
      'two',
      'one',
    ]);
  });
});
