import { describe, expect, it } from 'vitest';
import { classSelection } from '../src/gradle/test-filter.js';

describe('classSelection', () => {
  describe('selectsClass', () => {
    it.each([
      ['a fully qualified class name', 'com.example.LoginTest', 'com.example.LoginTest'],
      ['a simple class name', 'LoginTest', 'com.example.LoginTest'],
      ['a package wildcard', 'com.example.*', 'com.example.LoginTest'],
      ['a package wildcard, in a package below', 'com.example.*', 'com.example.login.LoginTest'],
      ['a wildcard inside the class name', 'com.example.Login*Test', 'com.example.LoginFormTest'],
      ['a wildcard before the class name', '*LoginTest', 'com.example.LoginTest'],
      ['a simple class name with a wildcard', 'Login*', 'com.example.LoginTest'],
      ['a class nested in the named class', 'com.example.LoginTest', 'com.example.LoginTest$Empty'],
      ['a class nested twice', 'LoginTest', 'com.example.LoginTest$Empty$Blank'],
      [
        'a nested class named in full',
        'com.example.LoginTest$Empty',
        'com.example.LoginTest$Empty',
      ],
      ['a name with characters that a pattern would read', 'a.b.C$D', 'a.b.C$D'],
    ])('accepts %s', (_name, filter, className) => {
      expect(classSelection(filter).selectsClass(className)).toBe(true);
    });

    it.each([
      ['another class of the package', 'com.example.LoginTest', 'com.example.LogoutTest'],
      [
        'a class whose name only starts the same',
        'com.example.LoginTest',
        'com.example.LoginTestKt',
      ],
      ['the same simple name read as a full name', 'loginTest', 'com.example.loginTest'],
      ['a simple name against another class', 'LoginTest', 'com.example.LogoutTest'],
      ['a class outside the package of a wildcard', 'com.example.*', 'com.other.LoginTest'],
      [
        'a filter for one method of the class',
        'com.example.LoginTest.rejects',
        'com.example.LoginTest',
      ],
      [
        'the class that encloses a named nested class',
        'com.example.LoginTest$Empty',
        'com.example.LoginTest',
      ],
      [
        'a dot in the filter against any character',
        'com.example.LoginTest',
        'com.exampleXLoginTest',
      ],
    ])('rejects %s', (_name, filter, className) => {
      expect(classSelection(filter).selectsClass(className)).toBe(false);
    });
  });

  describe('maySelectTestIn', () => {
    it.each([
      [
        'a method of the class',
        'com.example.LoginTest.rejects an empty password',
        'com.example.LoginTest',
      ],
      ['a method wildcard', 'com.example.LoginTest.rejects*', 'com.example.LoginTest'],
      [
        'a method of a class given by its simple name',
        'LoginTest.rejects',
        'com.example.LoginTest',
      ],
      ['a leading wildcard, which can end in a method name', '*LoginTest', 'com.example.Other'],
      ['a wildcard for the package of a method', '*.LoginTest', 'com.example.Other'],
      [
        'a wildcard that can span the class and the method',
        'com.example.Login*ui',
        'com.example.LoginTest',
      ],
      ['a wildcard in the middle, on a simple name', 'Login*ui*', 'com.example.LoginTest'],
    ])('is true for %s', (_name, filter, className) => {
      expect(classSelection(filter).maySelectTestIn(className)).toBe(true);
    });

    it.each([
      ['another class, with a class filter', 'com.example.LoginTest', 'com.example.LogoutTest'],
      ['another class, with a simple class name', 'LoginTest', 'com.example.LogoutTest'],
      ['a class outside the package of a wildcard', 'com.example.*', 'com.other.LoginTest'],
      [
        'another class, with a method filter',
        'com.example.LoginTest.rejects',
        'com.example.LogoutTest',
      ],
      [
        'a class before a wildcard that the filter does not reach',
        'com.example.Login*',
        'com.example.LogoutTest',
      ],
    ])('is false for %s', (_name, filter, className) => {
      expect(classSelection(filter).maySelectTestIn(className)).toBe(false);
    });
  });
});
