import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { parseCoverageReport, percentOf } from '../src/gradle/coverage-report.js';

const JVM_REPORT = await readFile(new URL('./data/kover-jvm.xml', import.meta.url), 'utf8');

describe('parseCoverageReport', () => {
  it('reads the totals, the classes, and their methods from a Kover report', () => {
    expect(parseCoverageReport(JVM_REPORT)).toEqual({
      lines: { covered: 4, missed: 4 },
      branches: { covered: 2, missed: 4 },
      classes: [
        {
          name: 'fixture.calculator.Calculator',
          sourceFileName: 'Calculator.kt',
          lines: { covered: 4, missed: 4 },
          branches: { covered: 2, missed: 4 },
          methods: [
            { name: 'clamp', lines: { covered: 0, missed: 4 } },
            { name: 'divide', lines: { covered: 2, missed: 0 } },
            { name: '<init>', lines: { covered: 1, missed: 0 } },
            { name: 'add', lines: { covered: 1, missed: 0 } },
          ],
        },
      ],
      sourceFiles: [
        {
          packageName: 'fixture.calculator',
          name: 'Calculator.kt',
          missedLines: [13, 14, 15, 16],
          partlyCoveredLines: [],
          coveredLines: [3, 4, 7, 8],
        },
      ],
    });
  });

  it('separates lines without coverage from lines in which a branch was not taken', () => {
    const report = parseCoverageReport(`<report name="r">
      <package name="p">
        <sourcefile name="Foo.kt">
          <line nr="9" mi="0" ci="4" mb="1" cb="1"/>
          <line nr="3" mi="0" ci="2" mb="0" cb="2"/>
          <line nr="5" mi="3" ci="0" mb="2" cb="0"/>
          <line nr="4" mi="0" ci="6" mb="2" cb="0"/>
        </sourcefile>
      </package>
    </report>`);

    expect(report.sourceFiles).toEqual([
      {
        packageName: 'p',
        name: 'Foo.kt',
        missedLines: [5],
        partlyCoveredLines: [4, 9],
        coveredLines: [3],
      },
    ]);
  });

  it('reads classes from several packages and keeps the $ of a nested class', () => {
    const report = parseCoverageReport(`<report name="r">
      <package name="a/b">
        <class name="a/b/Outer" sourcefilename="Outer.kt"><counter type="LINE" missed="1" covered="2"/></class>
        <class name="a/b/Outer$Inner" sourcefilename="Outer.kt"><counter type="LINE" missed="3" covered="0"/></class>
      </package>
      <package name="c">
        <class name="c/Other"><counter type="LINE" missed="0" covered="5"/></class>
      </package>
      <counter type="LINE" missed="4" covered="7"/>
    </report>`);

    expect(report.classes.map((coverage) => [coverage.name, coverage.sourceFileName])).toEqual([
      ['a.b.Outer', 'Outer.kt'],
      ['a.b.Outer$Inner', 'Outer.kt'],
      ['c.Other', null],
    ]);
    expect(report.lines).toEqual({ covered: 7, missed: 4 });
    expect(report.branches).toEqual({ covered: 0, missed: 0 });
  });

  it('returns zero totals and no classes for an empty report', () => {
    expect(parseCoverageReport('<report name="empty"/>')).toEqual({
      lines: { covered: 0, missed: 0 },
      branches: { covered: 0, missed: 0 },
      classes: [],
      sourceFiles: [],
    });
  });

  it('rejects a document that is not a coverage report', () => {
    expect(() => parseCoverageReport('<testsuite name="x"/>')).toThrow(
      'The coverage report has no <report> element.',
    );
  });
});

describe('percentOf', () => {
  it('rounds to one decimal', () => {
    expect(percentOf({ covered: 1, missed: 2 })).toBe(33.3);
    expect(percentOf({ covered: 2, missed: 1 })).toBe(66.7);
    expect(percentOf({ covered: 4, missed: 0 })).toBe(100);
    expect(percentOf({ covered: 0, missed: 4 })).toBe(0);
  });

  it('returns null when there is nothing to cover', () => {
    expect(percentOf({ covered: 0, missed: 0 })).toBeNull();
  });
});
