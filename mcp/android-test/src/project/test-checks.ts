import { blankCommentsAndStrings, findTopLevelTypes, type SourceLanguage } from './source-types.js';

export type TestCheckKind =
  'no_assertion' | 'reflection' | 'swallowed_exception' | 'constant_assertion';

export interface TestCheckFinding {
  kind: TestCheckKind;
  /** File path relative to the project root, with forward slashes. */
  file: string;
  /** 1-based line number in the file. */
  line: number;
  /** Test function name where the finding applies, or null for file-level findings. */
  testName: string | null;
  /** One sentence describing what was found. */
  message: string;
}

interface AnnotationInfo {
  /** Simple name, for example `Test` or `ParameterizedTest`. */
  name: string;
  /** Raw text inside `(...)` from the blanked source, or empty when there are no arguments. */
  args: string;
}

interface FunctionInfo {
  name: string;
  /** 1-based line number of the function declaration. */
  startLine: number;
  /** 1-based line number where the function body ends. */
  endLine: number;
  /** Character range of the body in the blanked and original sources. */
  bodyStart: number;
  bodyEnd: number;
  isTest: boolean;
  /** JUnit 4 `@Test(expected = ...)`. */
  expectsException: boolean;
  /** True for same-file helpers callable via a qualifier (extensions, companion/private-class/private-object/static methods, excluding overrides). */
  isQualifiedHelper: boolean;
}

interface ScopeFrame {
  kind: 'class' | 'object' | 'companion';
  isPrivate: boolean;
  depth: number;
}

interface CallSite {
  name: string;
  isQualified: boolean;
  receiver: string | null;
}

const TEST_ANNOTATIONS = new Set(['Test', 'ParameterizedTest']);

const REFLECTION_PATTERN =
  /\b(?:isAccessible|setAccessible|getDeclaredField|getDeclaredMethod|declaredMemberProperties)\b|\b(?:sun|jdk\.internal)\.misc\.Unsafe\b/g;

const NON_CALL_KEYWORDS = new Set([
  'if',
  'for',
  'while',
  'when',
  'switch',
  'catch',
  'try',
  'finally',
  'return',
  'throw',
  'synchronized',
  'fun',
  'class',
  'interface',
  'object',
  'enum',
  'record',
  'super',
  'this',
  'new',
  'package',
  'import',
  'else',
  'do',
]);

/** Known assertion, verification, and failure calls that do not start with assert/verify/expect/check. */
const KNOWN_ASSERTION_CALLS = new Set([
  'fail',
  'require',
  'requireNotNull',
  'error',
  'confirmVerified',
  'coVerify',
  'coVerifyAll',
  'coVerifyOrder',
  'coVerifySequence',
  'awaitItem',
  'awaitError',
  'awaitComplete',
  'awaitEvent',
  'shouldThrow',
  'shouldThrowAny',
  'shouldThrowExactly',
  'shouldThrowMessage',
  'shouldThrowUnit',
  'shouldNotThrow',
  'shouldNotThrowAny',
  'shouldFail',
  'captureRoboImage',
  'captureRoboGif',
  'captureScreenRoboImage',
]);

/** Paparazzi rule calls; matched only when the receiver identifier contains `paparazzi`. */
const PAPARAZZI_CALLS = new Set(['snapshot', 'gif']);

/** Mockito BDD verification calls; matched only when qualified (`then(mock).should()`). */
const QUALIFIED_ASSERTION_CALLS = new Set([
  'should',
  'shouldHaveNoInteractions',
  'shouldHaveNoMoreInteractions',
]);

/**
 * Project screenshot/snapshot helper names.
 * Requires a suffix after `capture` (so `captor.capture()` and `capture(slot)` do not match)
 * and a lowercase action prefix before `Screenshot`/`Snapshot` (so constructors like
 * `MemoryAllocationSnapshot()` and getters like `getSnapshot()` do not match).
 */
const SCREENSHOT_HELPER_PATTERN =
  /^(?:capture[A-Z_0-9]|(?:compare|match|take|record|render|diff|save|test)\w*(?:Screenshot|Snapshot)\w*)/;

/** Kotest infix or method assertions, matched tightly so names like `shouldRetry` do not count. */
const KOTEST_INFIX_PATTERN =
  /\b(?:shouldBe|shouldNotBe|shouldEqual|shouldNotEqual|shouldContain|shouldNotContain|shouldContainExactly|shouldContainAll|shouldContainOnly|shouldStartWith|shouldEndWith|shouldMatch|shouldNotMatch|shouldHaveSize|shouldHaveKey|shouldHaveValue|shouldBeNull|shouldNotBeNull|shouldBeEmpty|shouldNotBeEmpty|shouldBeTrue|shouldBeFalse|shouldBeInstanceOf|shouldBeTypeOf|shouldThrow|shouldThrowAny|shouldThrowExactly|shouldThrowMessage|shouldThrowUnit|shouldNotThrow|shouldNotThrowAny|shouldFail)\b/;

/** External functions with these prefixes are treated as assertion helpers when not defined locally. */
const ASSERTION_PREFIX = /^(?:assert|verify|expect|check)(?:$|[A-Z_0-9])/;

const PRINT_OR_LOG_CALL =
  /^(?:[A-Za-z_]\w*\.)*(?:printStackTrace|println|print|printf|Log\.[a-z]+|log\.[a-z]+|logger\.[a-z]+|Logger\.[a-z]+|Timber\.[a-z]+|Console\.[a-z]+|System\.(?:out|err)\.print(?:ln|f)?)\s*\(/;

const CONSTANT_ASSERTION_NAMES = new Set(['assertTrue', 'assertFalse', 'assertEquals', 'assert']);
const SIMPLE_IDENT_OR_CHAIN = /^[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*$/;
const SIMPLE_LITERAL = /^(?:-?\d+(?:\.\d+)?[fFdDlL]?|true|false|null)$/;
const SIMPLE_STRING = /^"(?:[^"\\$]|\\.)*"$/;

const KOTLIN_MODIFIER_LINE_START =
  /^(?:@|fun\b|private\b|internal\b|public\b|protected\b|override\b|suspend\b|inline\b|open\b|final\b|abstract\b|sealed\b|data\b|value\b|enum\b|inner\b|class\b|interface\b|object\b|companion\b|val\b|var\b|const\b|typealias\b|init\b|\})/;

const JAVA_TYPE_KEYWORDS = new Set(['class', 'interface', 'enum', 'record']);
const JAVA_METHOD_DISQUALIFIERS = new Set([
  'if',
  'for',
  'while',
  'switch',
  'catch',
  'synchronized',
  'return',
  'throw',
  'new',
  'super',
  'this',
]);

function buildLineStarts(text: string): number[] {
  const starts = [0];
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) {
      starts.push(i + 1);
    }
  }
  return starts;
}

function lineAt(lineStarts: readonly number[], offset: number): number {
  let low = 0;
  let high = lineStarts.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if ((lineStarts[mid] ?? 0) <= offset) {
      low = mid;
    } else {
      high = mid - 1;
    }
  }
  return low + 1;
}

function skipWhitespace(text: string, index: number): number {
  let i = index;
  while (i < text.length && /\s/.test(text.charAt(i))) {
    i += 1;
  }
  return i;
}

/** Returns the index of the matching closing delimiter, or -1 if unmatched. */
function findMatching(
  text: string,
  openIndex: number,
  openChar: string,
  closeChar: string,
): number {
  let depth = 0;
  for (let i = openIndex; i < text.length; i += 1) {
    const ch = text.charAt(i);
    if (ch === openChar) {
      depth += 1;
    } else if (ch === closeChar) {
      depth -= 1;
      if (depth === 0) {
        return i;
      }
    }
  }
  return -1;
}

function readAnnotation(
  text: string,
  atIndex: number,
): { info: AnnotationInfo; next: number } | null {
  let i = atIndex + 1;
  // Skip Kotlin use-site target such as `@get:Test`.
  const targetMatch = /^([a-z]+):/.exec(text.slice(i, i + 12));
  if (targetMatch?.[0] !== undefined) {
    i += targetMatch[0].length;
  }
  const nameStart = i;
  while (i < text.length && /[\w.]/.test(text.charAt(i))) {
    i += 1;
  }
  const fullName = text.slice(nameStart, i);
  if (fullName === '') {
    return null;
  }
  const simpleName = fullName.slice(fullName.lastIndexOf('.') + 1);
  let args = '';
  const afterWs = skipWhitespace(text, i);
  if (text.charAt(afterWs) === '(') {
    const close = findMatching(text, afterWs, '(', ')');
    if (close !== -1) {
      args = text.slice(afterWs + 1, close);
      i = close + 1;
    }
  }
  return { info: { name: simpleName, args }, next: i };
}

function annotationFlags(annotations: readonly AnnotationInfo[]): {
  isTest: boolean;
  expectsException: boolean;
} {
  let isTest = false;
  let expectsException = false;
  for (const annotation of annotations) {
    if (TEST_ANNOTATIONS.has(annotation.name)) {
      isTest = true;
      if (annotation.name === 'Test' && /\bexpected\s*=/.test(annotation.args)) {
        expectsException = true;
      }
    }
  }
  return { isTest, expectsException };
}

/** Finds the end index (exclusive) of a Kotlin expression-body function starting after `=`. */
function findKotlinExpressionEnd(text: string, exprStart: number): number {
  let i = exprStart;
  let braces = 0;
  let parens = 0;
  let brackets = 0;
  let sawContent = false;
  let atLineStart = false;

  while (i < text.length) {
    const ch = text.charAt(i);
    if (ch === '\n') {
      atLineStart = true;
      i += 1;
      continue;
    }
    if (ch === ' ' || ch === '\t' || ch === '\r') {
      i += 1;
      continue;
    }
    if (braces === 0 && parens === 0 && brackets === 0) {
      if (ch === '}') {
        return i;
      }
      if (ch === ';') {
        return i;
      }
      if (sawContent && atLineStart && KOTLIN_MODIFIER_LINE_START.test(text.slice(i, i + 20))) {
        return i;
      }
    }
    sawContent = true;
    atLineStart = false;
    if (ch === '{') {
      braces += 1;
    } else if (ch === '}') {
      braces = Math.max(braces - 1, 0);
    } else if (ch === '(') {
      parens += 1;
    } else if (ch === ')') {
      parens = Math.max(parens - 1, 0);
    } else if (ch === '[') {
      brackets += 1;
    } else if (ch === ']') {
      brackets = Math.max(brackets - 1, 0);
    }
    i += 1;
  }
  return text.length;
}

function skipKotlinTypeParams(text: string, start: number): number {
  const i = skipWhitespace(text, start);
  if (text.charAt(i) !== '<') {
    return i;
  }
  const close = findMatching(text, i, '<', '>');
  return close === -1 ? i : close + 1;
}

/**
 * Returns the index of the matching `>` for a type-argument list starting at `openIndex`,
 * handling nested generics and Kotlin `->` function types. Returns -1 if the slice does not
 * look like a type-argument list (for example, a `<` comparison operator).
 */
function findTypeArgsEnd(text: string, openIndex: number): number {
  let depth = 0;
  for (let i = openIndex; i < text.length; i += 1) {
    const ch = text.charAt(i);
    if (ch === ';' || ch === '{' || ch === '}') {
      return -1;
    }
    if (ch === '&' && text.charAt(i + 1) === '&') {
      return -1;
    }
    if (ch === '|' && text.charAt(i + 1) === '|') {
      return -1;
    }
    if (ch === '=') {
      return -1;
    }
    if (ch === '<') {
      depth += 1;
    } else if (ch === '>') {
      // Kotlin function types like `(Int) -> String` contain `>` that does not close `<`.
      if (text.charAt(i - 1) === '-') {
        continue;
      }
      depth -= 1;
      if (depth === 0) {
        return i;
      }
    }
  }
  return -1;
}

function readQualifierBefore(
  text: string,
  index: number,
): { isQualified: boolean; receiver: string | null } {
  let i = index - 1;
  while (i >= 0 && /\s/.test(text.charAt(i))) {
    i -= 1;
  }
  if (i < 0 || text.charAt(i) !== '.') {
    return { isQualified: false, receiver: null };
  }
  i -= 1;
  if (i >= 0 && text.charAt(i) === '?') {
    i -= 1;
  }
  while (i >= 0 && /\s/.test(text.charAt(i))) {
    i -= 1;
  }
  const end = i + 1;
  while (i >= 0 && /[\w]/.test(text.charAt(i))) {
    i -= 1;
  }
  const ident = text.slice(i + 1, end);
  return { isQualified: true, receiver: ident === '' ? null : ident };
}

function findCalls(text: string): CallSite[] {
  const calls: CallSite[] = [];
  const identPattern = /\b([A-Za-z_]\w*)/g;
  let match: RegExpExecArray | null;

  while ((match = identPattern.exec(text)) !== null) {
    const name = match[1];
    if (name === undefined || NON_CALL_KEYWORDS.has(name)) {
      continue;
    }
    let cursor = skipWhitespace(text, match.index + name.length);
    if (text.charAt(cursor) === '<') {
      const closeAngle = findTypeArgsEnd(text, cursor);
      if (closeAngle === -1) {
        continue;
      }
      cursor = skipWhitespace(text, closeAngle + 1);
    }
    const opener = text.charAt(cursor);
    if (opener !== '(' && opener !== '{') {
      continue;
    }
    const { isQualified, receiver } = readQualifierBefore(text, match.index);
    calls.push({ name, isQualified, receiver });
  }

  return calls;
}

function readKotlinFunction(
  text: string,
  funIndex: number,
  annotations: readonly AnnotationInfo[],
  lineStarts: readonly number[],
  scope: ScopeFrame | undefined,
  isOverride: boolean,
): { fn: FunctionInfo | null; next: number } {
  let i = skipKotlinTypeParams(text, funIndex + 3);
  i = skipWhitespace(text, i);

  // Skip optional extension receiver chain (`Foo<T>.Bar.name`).
  let name: string;
  let isExtension = false;
  for (;;) {
    i = skipWhitespace(text, i);
    if (text.charAt(i) === '`') {
      const endTick = text.indexOf('`', i + 1);
      if (endTick === -1 || text.slice(i + 1, endTick).includes('\n')) {
        return { fn: null, next: funIndex + 3 };
      }
      name = text.slice(i + 1, endTick);
      i = endTick + 1;
    } else {
      const identMatch = /^[A-Za-z_]\w*/.exec(text.slice(i));
      if (identMatch?.[0] === undefined) {
        // Anonymous function `fun() { ... }`: skip to end of signature/body handled by caller.
        return { fn: null, next: funIndex + 3 };
      }
      name = identMatch[0];
      i += name.length;
    }
    i = skipKotlinTypeParams(text, i);
    i = skipWhitespace(text, i);
    if (text.charAt(i) === '.') {
      isExtension = true;
      i += 1;
      continue;
    }
    break;
  }

  if (text.charAt(i) !== '(') {
    return { fn: null, next: i };
  }
  const closeParen = findMatching(text, i, '(', ')');
  if (closeParen === -1) {
    return { fn: null, next: i + 1 };
  }
  i = closeParen + 1;

  // Scan return type / `where` clause until `{`, `=`, or declaration boundary.
  let angle = 0;
  let paren = 0;
  let bracket = 0;
  let bodyStart = -1;
  let bodyEnd = -1;
  while (i < text.length) {
    const ch = text.charAt(i);
    if (angle === 0 && paren === 0 && bracket === 0) {
      if (ch === '{') {
        const closeBrace = findMatching(text, i, '{', '}');
        bodyStart = i + 1;
        bodyEnd = closeBrace === -1 ? text.length : closeBrace;
        i = closeBrace === -1 ? text.length : closeBrace + 1;
        break;
      }
      if (ch === '=') {
        bodyStart = i + 1;
        bodyEnd = findKotlinExpressionEnd(text, bodyStart);
        i = bodyEnd;
        break;
      }
      if (ch === '}' || ch === ';') {
        break;
      }
      if (ch === '\n') {
        const nextToken = skipWhitespace(text, i + 1);
        if (KOTLIN_MODIFIER_LINE_START.test(text.slice(nextToken, nextToken + 20))) {
          break;
        }
      }
    }
    if (ch === '<') {
      angle += 1;
    } else if (ch === '>') {
      angle = Math.max(angle - 1, 0);
    } else if (ch === '(') {
      paren += 1;
    } else if (ch === ')') {
      paren = Math.max(paren - 1, 0);
    } else if (ch === '[') {
      bracket += 1;
    } else if (ch === ']') {
      bracket = Math.max(bracket - 1, 0);
    }
    i += 1;
  }

  if (bodyStart === -1 || bodyEnd === -1) {
    return { fn: null, next: i };
  }
  const { isTest, expectsException } = annotationFlags(annotations);
  const isQualifiedHelper =
    !isOverride &&
    (isExtension ||
      scope?.kind === 'companion' ||
      (scope?.kind === 'class' && scope.isPrivate) ||
      (scope?.kind === 'object' && scope.isPrivate));
  return {
    fn: {
      name,
      startLine: lineAt(lineStarts, funIndex),
      endLine: lineAt(lineStarts, Math.max(bodyStart, bodyEnd - 1)),
      bodyStart,
      bodyEnd,
      isTest,
      expectsException,
      isQualifiedHelper,
    },
    next: i,
  };
}

function extractKotlinFunctions(blanked: string, lineStarts: readonly number[]): FunctionInfo[] {
  const functions: FunctionInfo[] = [];
  const scopes: ScopeFrame[] = [];
  let pendingScope: { kind: ScopeFrame['kind']; isPrivate: boolean } | null = null;
  let sawPrivate = false;
  let sawOverride = false;
  let sawCompanion = false;
  let braceDepth = 0;
  let parenDepth = 0;
  let annotations: AnnotationInfo[] = [];
  let i = 0;

  while (i < blanked.length) {
    const ch = blanked.charAt(i);
    if (ch === '(') {
      parenDepth += 1;
    } else if (ch === ')') {
      parenDepth = Math.max(parenDepth - 1, 0);
    } else if (ch === '{') {
      if (parenDepth === 0 && pendingScope !== null) {
        scopes.push({ ...pendingScope, depth: braceDepth });
        pendingScope = null;
      }
      braceDepth += 1;
      sawPrivate = false;
      sawOverride = false;
      sawCompanion = false;
    } else if (ch === '}') {
      annotations = [];
      sawPrivate = false;
      sawOverride = false;
      sawCompanion = false;
      if (parenDepth === 0) {
        pendingScope = null;
        braceDepth = Math.max(braceDepth - 1, 0);
        const top = scopes[scopes.length - 1];
        if (top !== undefined && top.depth === braceDepth) {
          scopes.pop();
        }
      } else {
        braceDepth = Math.max(braceDepth - 1, 0);
      }
    } else if (ch === '@') {
      const parsed = readAnnotation(blanked, i);
      if (parsed !== null) {
        annotations.push(parsed.info);
        i = parsed.next;
        continue;
      }
    } else if (ch === ';') {
      annotations = [];
      sawPrivate = false;
      sawOverride = false;
      sawCompanion = false;
      if (parenDepth === 0) {
        pendingScope = null;
      }
    } else if (ch === 'f' && blanked.startsWith('fun', i)) {
      const prev = blanked.charAt(i - 1);
      const next = blanked.charAt(i + 3);
      if (!/[\w$]/.test(prev) && /[\s<]/.test(next)) {
        const { fn, next: after } = readKotlinFunction(
          blanked,
          i,
          annotations,
          lineStarts,
          scopes[scopes.length - 1],
          sawOverride,
        );
        annotations = [];
        sawPrivate = false;
        sawOverride = false;
        sawCompanion = false;
        pendingScope = null;
        if (fn !== null) {
          functions.push(fn);
        }
        i = Math.max(after, i + 3);
        continue;
      }
    } else if (/[a-z]/.test(ch)) {
      const prev = blanked.charAt(i - 1);
      if (!/[\w:.]/.test(prev)) {
        const modMatch = /^(?:private|override|companion)\b/.exec(blanked.slice(i, i + 12));
        if (modMatch !== null) {
          if (modMatch[0] === 'private') {
            sawPrivate = true;
          } else if (modMatch[0] === 'override') {
            sawOverride = true;
          } else if (modMatch[0] === 'companion') {
            sawCompanion = true;
          }
          i += modMatch[0].length;
          continue;
        }
        const typeMatch = /^(?:class|interface|object)\b/.exec(blanked.slice(i, i + 12));
        if (typeMatch !== null) {
          annotations = [];
          if (parenDepth === 0) {
            const kind: ScopeFrame['kind'] =
              typeMatch[0] === 'object' ? (sawCompanion ? 'companion' : 'object') : 'class';
            pendingScope = { kind, isPrivate: sawPrivate };
          }
          sawPrivate = false;
          sawOverride = false;
          sawCompanion = false;
          i += typeMatch[0].length;
          continue;
        }
        const declMatch = /^(?:val|var|typealias)\b/.exec(blanked.slice(i, i + 12));
        if (declMatch !== null) {
          annotations = [];
          sawPrivate = false;
          sawOverride = false;
          sawCompanion = false;
          i += declMatch[0].length;
          continue;
        }
        if (blanked.startsWith('init', i) && !/\w/.test(blanked.charAt(i + 4))) {
          const afterInit = skipWhitespace(blanked, i + 4);
          if (blanked.charAt(afterInit) === '{') {
            annotations = [];
            sawPrivate = false;
            sawOverride = false;
            sawCompanion = false;
            const close = findMatching(blanked, afterInit, '{', '}');
            i = close === -1 ? afterInit + 1 : close + 1;
            continue;
          }
        }
      }
    }
    i += 1;
  }

  return functions;
}

function extractJavaFunctions(blanked: string, lineStarts: readonly number[]): FunctionInfo[] {
  const functions: FunctionInfo[] = [];
  const scopes: ScopeFrame[] = [];
  let annotations: AnnotationInfo[] = [];
  let memberStart = 0;
  let braceDepth = 0;
  let i = 0;

  while (i < blanked.length) {
    const ch = blanked.charAt(i);
    if (braceDepth === 0) {
      if (ch === '{') {
        const header = blanked.slice(memberStart, i);
        scopes.push({ kind: 'class', isPrivate: /\bprivate\b/.test(header), depth: 0 });
        braceDepth = 1;
        memberStart = i + 1;
        annotations = [];
      }
      i += 1;
      continue;
    }

    if (ch === '@') {
      const parsed = readAnnotation(blanked, i);
      if (parsed !== null) {
        annotations.push(parsed.info);
        i = parsed.next;
        continue;
      }
    } else if (ch === ';') {
      annotations = [];
      memberStart = i + 1;
    } else if (ch === '}') {
      annotations = [];
      braceDepth = Math.max(braceDepth - 1, 0);
      const top = scopes[scopes.length - 1];
      if (top !== undefined && top.depth === braceDepth) {
        scopes.pop();
      }
      memberStart = i + 1;
    } else if (ch === '{') {
      const header = blanked.slice(memberStart, i);
      const isType = /\b(?:class|interface|enum|record)\b/.test(header) && !header.includes('(');
      if (isType) {
        scopes.push({ kind: 'class', isPrivate: /\bprivate\b/.test(header), depth: braceDepth });
        braceDepth += 1;
        annotations = [];
        memberStart = i + 1;
        i += 1;
        continue;
      }
      const close = findMatching(blanked, i, '{', '}');
      const bodyEnd = close === -1 ? blanked.length : close;
      const fn = parseJavaMethodHeader(
        blanked,
        memberStart,
        i,
        i + 1,
        bodyEnd,
        annotations,
        lineStarts,
        scopes[scopes.length - 1],
      );
      if (fn !== null) {
        functions.push(fn);
      }
      annotations = [];
      i = close === -1 ? blanked.length : close + 1;
      memberStart = i;
      continue;
    }
    i += 1;
  }

  return functions;
}

function parseJavaMethodHeader(
  blanked: string,
  headerStart: number,
  braceIndex: number,
  bodyStart: number,
  bodyEnd: number,
  annotations: readonly AnnotationInfo[],
  lineStarts: readonly number[],
  scope: ScopeFrame | undefined,
): FunctionInfo | null {
  const header = blanked.slice(headerStart, braceIndex);
  // Skip field initializers like `Runnable r = () -> { ... }`.
  if (header.includes('=')) {
    return null;
  }
  // Find the top-level parameter list `(...)` of the method header (ignore annotations' parens).
  let parenStart = -1;
  let parenDepth = 0;
  let inAnnotation = false;
  let angle = 0;
  for (let i = 0; i < header.length; i += 1) {
    const ch = header.charAt(i);
    if (ch === '@' && parenDepth === 0) {
      inAnnotation = true;
    } else if (inAnnotation && parenDepth === 0 && /\s/.test(ch)) {
      inAnnotation = false;
    } else if (ch === '<' && parenDepth === 0) {
      angle += 1;
    } else if (ch === '>' && parenDepth === 0) {
      angle = Math.max(angle - 1, 0);
    } else if (ch === '(' && angle === 0) {
      if (parenDepth === 0 && !inAnnotation) {
        parenStart = i;
      }
      parenDepth += 1;
    } else if (ch === ')' && angle === 0) {
      parenDepth = Math.max(parenDepth - 1, 0);
      if (parenDepth === 0 && inAnnotation) {
        inAnnotation = false;
      }
    }
  }
  if (parenStart === -1) {
    return null;
  }
  const beforeParen = header.slice(0, parenStart).trimEnd();
  const nameMatch = /([A-Za-z_]\w*)$/.exec(beforeParen);
  const name = nameMatch?.[1];
  if (name === undefined || JAVA_METHOD_DISQUALIFIERS.has(name) || JAVA_TYPE_KEYWORDS.has(name)) {
    return null;
  }
  const nameOffset = headerStart + beforeParen.length - name.length;
  const { isTest, expectsException } = annotationFlags(annotations);
  const isOverride = annotations.some((annotation) => annotation.name === 'Override');
  const isStatic = /\bstatic\b/.test(beforeParen);
  const isQualifiedHelper = !isOverride && (isStatic || scope?.isPrivate === true);
  return {
    name,
    startLine: lineAt(lineStarts, nameOffset),
    endLine: lineAt(lineStarts, Math.max(bodyStart, bodyEnd - 1)),
    bodyStart,
    bodyEnd,
    isTest,
    expectsException,
    isQualifiedHelper,
  };
}

function bodyHasAssertion(
  text: string,
  localFunctions: ReadonlyMap<string, readonly FunctionInfo[]>,
  blanked: string,
  visited: Set<FunctionInfo>,
): boolean {
  if (KOTEST_INFIX_PATTERN.test(text)) {
    return true;
  }
  if (/\bthrow\s+(?:new\s+)?(?:[A-Za-z_][\w.]*\.)?AssertionError\b/.test(text)) {
    return true;
  }
  for (const call of findCalls(text)) {
    if (KNOWN_ASSERTION_CALLS.has(call.name)) {
      return true;
    }
    if (
      call.isQualified &&
      call.receiver !== null &&
      PAPARAZZI_CALLS.has(call.name) &&
      /paparazzi/i.test(call.receiver)
    ) {
      return true;
    }
    if (call.isQualified && QUALIFIED_ASSERTION_CALLS.has(call.name)) {
      return true;
    }
    const locals = localFunctions.get(call.name);
    const matchingLocals = call.isQualified
      ? call.receiver === 'this'
        ? locals
        : locals?.filter((local) => local.isQualifiedHelper)
      : locals;
    if (matchingLocals !== undefined && matchingLocals.length > 0) {
      for (const local of matchingLocals) {
        if (visited.has(local)) {
          continue;
        }
        visited.add(local);
        if (
          bodyHasAssertion(
            blanked.slice(local.bodyStart, local.bodyEnd),
            localFunctions,
            blanked,
            visited,
          )
        ) {
          return true;
        }
      }
      if (!call.isQualified) {
        continue;
      }
    }
    if (ASSERTION_PREFIX.test(call.name) || SCREENSHOT_HELPER_PATTERN.test(call.name)) {
      return true;
    }
  }
  return false;
}

function findSwallowedExceptions(
  fn: FunctionInfo,
  blanked: string,
  localFunctions: ReadonlyMap<string, readonly FunctionInfo[]>,
  file: string,
  lineStarts: readonly number[],
): TestCheckFinding[] {
  const findings: TestCheckFinding[] = [];
  const tryPattern = /\btry\b/g;
  const body = blanked.slice(fn.bodyStart, fn.bodyEnd);
  let match: RegExpExecArray | null;

  while ((match = tryPattern.exec(body)) !== null) {
    let cursor = skipWhitespace(body, match.index + 3);
    // Java try-with-resources: `try (var r = open()) { ... }`
    if (body.charAt(cursor) === '(') {
      const closeRes = findMatching(body, cursor, '(', ')');
      if (closeRes === -1) {
        continue;
      }
      cursor = skipWhitespace(body, closeRes + 1);
    }
    if (body.charAt(cursor) !== '{') {
      continue;
    }
    const closeTry = findMatching(body, cursor, '{', '}');
    if (closeTry === -1) {
      continue;
    }
    let after = skipWhitespace(body, closeTry + 1);
    while (body.startsWith('catch', after) && !/\w/.test(body.charAt(after + 5))) {
      const catchKeywordOffset = after;
      const openParen = skipWhitespace(body, after + 5);
      if (body.charAt(openParen) !== '(') {
        break;
      }
      const closeParen = findMatching(body, openParen, '(', ')');
      if (closeParen === -1) {
        break;
      }
      const openBrace = skipWhitespace(body, closeParen + 1);
      if (body.charAt(openBrace) !== '{') {
        break;
      }
      const closeBrace = findMatching(body, openBrace, '{', '}');
      if (closeBrace === -1) {
        break;
      }
      const catchBody = body.slice(openBrace + 1, closeBrace);
      const afterCatch = body.slice(closeBrace + 1);
      if (isSwallowedCatch(catchBody, afterCatch, localFunctions, blanked, fn)) {
        findings.push({
          kind: 'swallowed_exception',
          file,
          line: lineAt(lineStarts, fn.bodyStart + catchKeywordOffset),
          testName: fn.name,
          message: `Catch block in test \`${fn.name}\` does not rethrow, fail, or assert.`,
        });
      }
      after = skipWhitespace(body, closeBrace + 1);
    }
  }

  return findings;
}

function isSwallowedCatch(
  catchBody: string,
  afterCatch: string,
  localFunctions: ReadonlyMap<string, readonly FunctionInfo[]>,
  blanked: string,
  fn: FunctionInfo,
): boolean {
  if (/\bthrow\b/.test(catchBody)) {
    return false;
  }
  if (bodyHasAssertion(catchBody, localFunctions, blanked, new Set([fn]))) {
    return false;
  }
  const statements = catchBody
    .split(/[;\n]/)
    .map((line) => line.trim())
    .filter((line) => line !== '');
  if (statements.length === 0) {
    return true;
  }
  if (statements.every((stmt) => PRINT_OR_LOG_CALL.test(stmt))) {
    return true;
  }
  // If the catch block saves the exception to a variable or list and an assertion follows, treat it as recorded.
  const recordsValue = statements.some(
    (stmt) =>
      (!/^(?:val|var|final)\b/.test(stmt) && /(?<![=!<>])=(?!=)/.test(stmt)) ||
      /\.add\s*\(/.test(stmt),
  );
  if (recordsValue && bodyHasAssertion(afterCatch, localFunctions, blanked, new Set([fn]))) {
    return false;
  }
  return true;
}

function splitTopLevelArgs(blankedSlice: string): [start: number, end: number][] {
  const args: [number, number][] = [];
  let start = 0;
  let parens = 0;
  let braces = 0;
  let brackets = 0;
  let angles = 0;

  for (let i = 0; i < blankedSlice.length; i += 1) {
    const ch = blankedSlice.charAt(i);
    if (ch === '(') {
      parens += 1;
    } else if (ch === ')') {
      parens = Math.max(parens - 1, 0);
    } else if (ch === '{') {
      braces += 1;
    } else if (ch === '}') {
      braces = Math.max(braces - 1, 0);
    } else if (ch === '[') {
      brackets += 1;
    } else if (ch === ']') {
      brackets = Math.max(brackets - 1, 0);
    } else if (ch === '<') {
      angles += 1;
    } else if (ch === '>') {
      angles = Math.max(angles - 1, 0);
    } else if (ch === ',' && parens === 0 && braces === 0 && brackets === 0 && angles === 0) {
      args.push([start, i]);
      start = i + 1;
    }
  }
  if (blankedSlice.trim() !== '' || args.length > 0) {
    args.push([start, blankedSlice.length]);
  }
  return args;
}

function isSimpleArgument(arg: string): boolean {
  return SIMPLE_IDENT_OR_CHAIN.test(arg) || SIMPLE_LITERAL.test(arg) || SIMPLE_STRING.test(arg);
}

function findConstantAssertions(
  fn: FunctionInfo,
  original: string,
  blanked: string,
  file: string,
  lineStarts: readonly number[],
): TestCheckFinding[] {
  const findings: TestCheckFinding[] = [];
  const body = blanked.slice(fn.bodyStart, fn.bodyEnd);
  const identPattern = /\b([A-Za-z_]\w*)/g;
  let match: RegExpExecArray | null;

  while ((match = identPattern.exec(body)) !== null) {
    const name = match[1];
    if (name === undefined || !CONSTANT_ASSERTION_NAMES.has(name)) {
      continue;
    }
    let openParen = skipWhitespace(body, match.index + name.length);
    if (body.charAt(openParen) === '<') {
      const closeAngle = findTypeArgsEnd(body, openParen);
      if (closeAngle === -1) {
        continue;
      }
      openParen = skipWhitespace(body, closeAngle + 1);
    }
    if (body.charAt(openParen) !== '(') {
      continue;
    }
    const closeParen = findMatching(body, openParen, '(', ')');
    if (closeParen === -1) {
      continue;
    }
    const blankedArgsSlice = body.slice(openParen + 1, closeParen);
    const origArgsStart = fn.bodyStart + openParen + 1;
    const ranges = splitTopLevelArgs(blankedArgsSlice);
    const rawArgs = ranges.map(([s, e]) =>
      original.slice(origArgsStart + s, origArgsStart + e).trim(),
    );

    let expression: string | null = null;
    if (name === 'assertTrue' && rawArgs.length === 1 && rawArgs[0] === 'true') {
      expression = 'assertTrue(true)';
    } else if (name === 'assertFalse' && rawArgs.length === 1 && rawArgs[0] === 'false') {
      expression = 'assertFalse(false)';
    } else if (name === 'assert' && rawArgs.length === 1 && rawArgs[0] === 'true') {
      expression = 'assert(true)';
    } else if (
      name === 'assertEquals' &&
      rawArgs.length === 2 &&
      rawArgs[0] !== undefined &&
      rawArgs[0] === rawArgs[1] &&
      isSimpleArgument(rawArgs[0])
    ) {
      expression = `assertEquals(${rawArgs[0]}, ${rawArgs[1]})`;
    }

    if (expression !== null) {
      findings.push({
        kind: 'constant_assertion',
        file,
        line: lineAt(lineStarts, fn.bodyStart + match.index),
        testName: fn.name,
        message: `Assertion \`${expression}\` cannot fail because of its arguments.`,
      });
    }
  }

  return findings;
}

/**
 * Extracts the candidate fully qualified class names declared in a test file.
 * Kotlin files without classes (or with top-level tests) also contribute `<File>Kt`.
 */
export function testFileClassNames(
  source: string,
  file: string,
  language: SourceLanguage,
): string[] {
  const blanked = blankCommentsAndStrings(source);
  const pkgMatch =
    language === 'kotlin'
      ? /^\s*package\s+([\w.`]+)/m.exec(blanked)
      : /^\s*package\s+([\w.]+)\s*;/m.exec(blanked);
  const pkg = (pkgMatch?.[1] ?? '').replace(/`/g, '');
  const types = findTopLevelTypes(source, language).map((t) => t.name);
  const names = [...types];
  if (language === 'kotlin' && names.length === 0) {
    const base = file.slice(file.lastIndexOf('/') + 1).replace(/\.kt$/, '');
    names.push(`${base}Kt`);
  }
  return names.map((name) => (pkg === '' ? name : `${pkg}.${name}`));
}

/**
 * Runs static heuristic checks on one Kotlin or Java test source file.
 * Never throws on incomplete or uncompilable source text.
 */
export function checkTestSource(
  source: string,
  file: string,
  language: SourceLanguage,
): TestCheckFinding[] {
  const blanked = blankCommentsAndStrings(source);
  const lineStarts = buildLineStarts(blanked);
  const functions =
    language === 'kotlin'
      ? extractKotlinFunctions(blanked, lineStarts)
      : extractJavaFunctions(blanked, lineStarts);

  const localFunctions = new Map<string, FunctionInfo[]>();
  for (const fn of functions) {
    const existing = localFunctions.get(fn.name);
    if (existing === undefined) {
      localFunctions.set(fn.name, [fn]);
    } else {
      existing.push(fn);
    }
  }

  const findings: TestCheckFinding[] = [];
  const testFunctions = functions.filter((fn) => fn.isTest);

  // 1. File-level reflection checks.
  const seenReflectionLines = new Set<number>();
  REFLECTION_PATTERN.lastIndex = 0;
  let refMatch: RegExpExecArray | null;
  while ((refMatch = REFLECTION_PATTERN.exec(blanked)) !== null) {
    const line = lineAt(lineStarts, refMatch.index);
    if (seenReflectionLines.has(line)) {
      continue;
    }
    seenReflectionLines.add(line);
    const enclosing = testFunctions.find((fn) => line >= fn.startLine && line <= fn.endLine);
    findings.push({
      kind: 'reflection',
      file,
      line,
      testName: enclosing?.name ?? null,
      message: `Uses \`${refMatch[0]}\` to access or change private or final state via reflection.`,
    });
  }

  // 2. Per-test-function checks.
  for (const fn of testFunctions) {
    const body = blanked.slice(fn.bodyStart, fn.bodyEnd);
    if (!fn.expectsException && !bodyHasAssertion(body, localFunctions, blanked, new Set([fn]))) {
      findings.push({
        kind: 'no_assertion',
        file,
        line: fn.startLine,
        testName: fn.name,
        message: `Test \`${fn.name}\` contains no assertion or failure call (including same-file helpers).`,
      });
    }
    findings.push(...findSwallowedExceptions(fn, blanked, localFunctions, file, lineStarts));
    findings.push(...findConstantAssertions(fn, source, blanked, file, lineStarts));
  }

  return findings.sort(
    (left, right) => left.line - right.line || left.kind.localeCompare(right.kind),
  );
}
