import { describe, expect, it } from 'vitest';
import { parseSettings } from '../src/gradle/settings.js';
import { stripComments } from '../src/gradle/source-text.js';

describe('parseSettings', () => {
  it('reads Kotlin DSL includes, one or several per call', () => {
    const settings = parseSettings(`
      rootProject.name = "shop"
      include(":app")
      include(":core:data", ":core:ui")
      include(
          ":feature:cart",
          ":feature:checkout",
      )
    `);

    expect(settings.rootProjectName).toBe('shop');
    expect(settings.modules).toEqual([
      { path: ':app', dir: 'app' },
      { path: ':core:data', dir: 'core/data' },
      { path: ':core:ui', dir: 'core/ui' },
      { path: ':feature:cart', dir: 'feature/cart' },
      { path: ':feature:checkout', dir: 'feature/checkout' },
    ]);
  });

  it('reads Groovy includes without parentheses and with single quotes', () => {
    const settings = parseSettings(`
      rootProject.name = 'shop'
      include ':app', ':lib'
      include 'tools:lint'
    `);

    expect(settings.rootProjectName).toBe('shop');
    expect(settings.modules.map((module) => module.path)).toEqual([':app', ':lib', ':tools:lint']);
  });

  it('ignores commented-out includes', () => {
    const settings = parseSettings(`
      include(":app")
      // include(":legacy")
      /* include(":old")
         include(":older") */
    `);

    expect(settings.modules.map((module) => module.path)).toEqual([':app']);
  });

  it('ignores includeBuild and included builds', () => {
    const settings = parseSettings(`
      pluginManagement { includeBuild("build-logic") }
      includeBuild("../shared")
      include(":app")
    `);

    expect(settings.modules.map((module) => module.path)).toEqual([':app']);
  });

  it('applies projectDir overrides', () => {
    const settings = parseSettings(`
      include(":app", ":design")
      project(":design").projectDir = file("libraries/design-system")
      project(':app').projectDir = new File(rootDir, 'android/app')
    `);

    expect(settings.modules).toEqual([
      { path: ':app', dir: 'android/app' },
      { path: ':design', dir: 'libraries/design-system' },
    ]);
  });

  it('lists a module once when it is included twice', () => {
    expect(parseSettings('include(":app")\ninclude(":app")').modules).toHaveLength(1);
  });

  it('skips paths that are not literal module paths', () => {
    const settings = parseSettings('include(":app", ":$dynamic", ":bad path", "")');

    expect(settings.modules.map((module) => module.path)).toEqual([':app']);
  });

  it('returns no modules and no name for a settings file without them', () => {
    expect(parseSettings('pluginManagement { repositories { mavenCentral() } }')).toEqual({
      rootProjectName: null,
      modules: [],
    });
  });
});

describe('stripComments', () => {
  it('removes line and block comments and keeps the line count', () => {
    const source = 'a // one\nb /* two\nthree */ c\n';

    expect(stripComments(source)).toBe('a \nb \n c\n');
  });

  it('keeps comment markers that are inside string literals', () => {
    const source = 'url = "https://example.com" // real comment\npath = \'a/*b*/c\'';

    expect(stripComments(source)).toBe('url = "https://example.com" \npath = \'a/*b*/c\'');
  });

  it('keeps triple-quoted strings whole', () => {
    const source = 'text = """ // not a comment\n"quoted" """ // comment';

    expect(stripComments(source)).toBe('text = """ // not a comment\n"quoted" """ ');
  });
});
