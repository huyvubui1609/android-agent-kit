import { describe, expect, it } from 'vitest';
import { blankCommentsAndStrings, findTopLevelTypes } from '../src/project/source-types.js';

function kotlin(lines: string[]): ReturnType<typeof findTopLevelTypes> {
  return findTopLevelTypes(lines.join('\n'), 'kotlin');
}

describe('blankCommentsAndStrings', () => {
  it('replaces comments and string literals with spaces and keeps every line', () => {
    const source = ['val a = "x { y" // class Foo {', '/* class Bar {', ' */ val b = 1'].join('\n');

    const blanked = blankCommentsAndStrings(source);

    expect(blanked).toHaveLength(source.length);
    expect(blanked.split('\n')).toHaveLength(3);
    expect(blanked).not.toMatch(/[{}]|class/);
    expect(blanked).toContain('val a =');
    expect(blanked).toContain('val b = 1');
  });

  it('blanks a raw string that spans lines', () => {
    const blanked = blankCommentsAndStrings('val q = """\n  class X {\n"""\nclass Y');

    expect(blanked.split('\n')).toEqual(['val q =    ', '           ', '   ', 'class Y']);
  });
});

describe('findTopLevelTypes', () => {
  it('finds the classes of a Kotlin file with the lines of their bodies', () => {
    const types = kotlin([
      'package p', // 1
      '', // 2
      'internal class First(', // 3
      '    private val value: Int = 1,', // 4
      ') : Base() {', // 5
      '    fun run() {', // 6
      '        if (value > 0) { print("}") }', // 7
      '    }', // 8
      '}', // 9
      '', // 10
      'class Second : Base() {', // 11
      '    companion object { const val A = 1 }', // 12
      '    class Nested', // 13
      '}', // 14
    ]);

    expect(types).toEqual([
      { name: 'First', startLine: 3, endLine: 9 },
      { name: 'Second', startLine: 11, endLine: 14 },
    ]);
  });

  it('ends a declaration without a body before the next declaration', () => {
    const types = kotlin([
      'data class Point(', // 1
      '    val x: Int,', // 2
      '    val y: Int,', // 3
      ')', // 4
      '', // 5
      'fun origin() = Point(0, 0)', // 6
      '', // 7
      'sealed interface Shape', // 8
      'object Unit', // 9
      'enum class Color { RED }', // 10
    ]);

    expect(types).toEqual([
      { name: 'Point', startLine: 1, endLine: 5 },
      { name: 'Shape', startLine: 8, endLine: 8 },
      { name: 'Unit', startLine: 9, endLine: 9 },
      { name: 'Color', startLine: 10, endLine: 10 },
    ]);
  });

  it('does not take the body of a top-level function for the body of a class', () => {
    const types = kotlin([
      'class Marker', // 1
      '', // 2
      'fun helper() {', // 3
      '    println()', // 4
      '}', // 5
    ]);

    expect(types).toEqual([{ name: 'Marker', startLine: 1, endLine: 2 }]);
  });

  it('ignores class references, object expressions, comments, and strings', () => {
    const types = kotlin([
      'val tag = Real::class', // 1
      'val listener = object : Runnable {', // 2
      '    override fun run() {}', // 3
      '}', // 4
      '// class Commented {', // 5
      'val text = "class Quoted {"', // 6
      'class Real {', // 7
      '    val inner = object : Runnable { override fun run() {} }', // 8
      '}', // 9
    ]);

    expect(types).toEqual([{ name: 'Real', startLine: 7, endLine: 9 }]);
  });

  it('keeps a lambda default argument inside the declaration', () => {
    const types = kotlin([
      'class Handler(', // 1
      '    private val onDone: () -> Unit = { },', // 2
      ') {', // 3
      '    fun done() = onDone()', // 4
      '}', // 5
    ]);

    expect(types).toEqual([{ name: 'Handler', startLine: 1, endLine: 5 }]);
  });

  it('finds the types of a Java file', () => {
    const source = [
      'package p;', // 1
      '@SuppressWarnings({"a", "b"})', // 2
      'public final class Main {', // 3
      '    static class Nested {}', // 4
      '    Class<?> type = Main.class;', // 5
      '}', // 6
      'enum Mode { ON, OFF }', // 7
      'record Pair(int a, int b) {}', // 8
      '@interface Marker {}', // 9
    ].join('\n');

    expect(findTopLevelTypes(source, 'java')).toEqual([
      { name: 'Main', startLine: 3, endLine: 6 },
      { name: 'Mode', startLine: 7, endLine: 7 },
      { name: 'Pair', startLine: 8, endLine: 8 },
      { name: 'Marker', startLine: 9, endLine: 9 },
    ]);
  });

  it('returns nothing for a file of functions', () => {
    expect(kotlin(['fun a() = 1', 'val b = 2'])).toEqual([]);
  });
});
