/**
 * Finds the classes that a Kotlin or Java source file declares at its top
 * level, with the lines each one spans. A coverage report gives line numbers
 * per source file only, so this is how the lines of a file are told apart when
 * the file holds several classes.
 *
 * The file is scanned, not parsed: comments and string literals are blanked,
 * and braces are counted. That is enough to find where a top-level declaration
 * starts and where its body ends.
 */

export interface TypeSpan {
  /** Simple name of the class, interface, or object. */
  name: string;
  /** Line of the declaration keyword. Lines start at 1. */
  startLine: number;
  /** Line of the closing brace of the body, or the last line of a declaration without a body. */
  endLine: number;
}

export type SourceLanguage = 'kotlin' | 'java';

/** Returns the index just past the string or character literal that starts at `start`. */
function endOfLiteral(source: string, start: number): number {
  const quote = source.charAt(start);
  const triple = quote.repeat(3);
  if (quote === '"' && source.startsWith(triple, start)) {
    const end = source.indexOf(triple, start + 3);
    return end === -1 ? source.length : end + 3;
  }
  let index = start + 1;
  while (index < source.length) {
    const char = source.charAt(index);
    if (char === '\\') {
      index += 2;
    } else if (char === quote) {
      return index + 1;
    } else if (char === '\n') {
      return index;
    } else {
      index += 1;
    }
  }
  return source.length;
}

/**
 * Replaces comments and string literals with spaces. Newlines are kept, so
 * every character keeps its line.
 */
export function blankCommentsAndStrings(source: string): string {
  let result = '';
  let index = 0;
  const blank = (end: number): void => {
    result += source.slice(index, end).replace(/[^\n]/g, ' ');
    index = end;
  };
  while (index < source.length) {
    const char = source.charAt(index);
    const next = source.charAt(index + 1);
    if (char === '/' && next === '/') {
      const end = source.indexOf('\n', index);
      blank(end === -1 ? source.length : end);
    } else if (char === '/' && next === '*') {
      const end = source.indexOf('*/', index + 2);
      blank(end === -1 ? source.length : end + 2);
    } else if (char === '"' || char === "'") {
      blank(endOfLiteral(source, index));
    } else {
      result += char;
      index += 1;
    }
  }
  return result;
}

const KOTLIN_TYPE = /(?:class|interface|object)\s+([A-Za-z_]\w*)/y;
const JAVA_TYPE = /(?:class|interface|enum|record)\s+([A-Za-z_]\w*)/y;
/** Kotlin declarations that end a class declaration without a body, such as a top-level function. */
const KOTLIN_OTHER = /(?:fun|val|var|typealias)\b/y;

/**
 * Lists the top-level classes, interfaces, and objects of a source file, in
 * the order of the file. Nested declarations are part of their top-level one.
 */
export function findTopLevelTypes(source: string, language: SourceLanguage): TypeSpan[] {
  const text = blankCommentsAndStrings(source);
  const typePattern = language === 'kotlin' ? KOTLIN_TYPE : JAVA_TYPE;
  const spans: TypeSpan[] = [];
  let open: { name: string; startLine: number; hasBody: boolean } | null = null;
  let braces = 0;
  let parentheses = 0;
  let line = 1;

  const close = (endLine: number): void => {
    if (open !== null) {
      spans.push({
        name: open.name,
        startLine: open.startLine,
        endLine: Math.max(endLine, open.startLine),
      });
      open = null;
    }
  };

  let index = 0;
  while (index < text.length) {
    const char = text.charAt(index);
    if (char === '\n') {
      line += 1;
    } else if (char === '{') {
      if (braces === 0 && parentheses === 0 && open !== null) {
        open.hasBody = true;
      }
      braces += 1;
    } else if (char === '}') {
      braces = Math.max(braces - 1, 0);
      if (braces === 0 && open?.hasBody === true) {
        close(line);
      }
    } else if (char === '(') {
      parentheses += 1;
    } else if (char === ')') {
      parentheses = Math.max(parentheses - 1, 0);
    } else if (braces === 0 && parentheses === 0 && /[a-z]/.test(char)) {
      const previous = text.charAt(index - 1);
      // `Foo::class` and `foo.class` are expressions, and a letter inside a word starts nothing.
      if (!/[\w:.]/.test(previous)) {
        typePattern.lastIndex = index;
        const match = typePattern.exec(text);
        if (match !== null) {
          close(line - 1);
          open = { name: match[1] ?? '', startLine: line, hasBody: false };
          // Continue at the name, and count the line breaks between the keyword and the name.
          const skipped = match[0].length - (match[1]?.length ?? 0);
          line += text.slice(index, index + skipped).split('\n').length - 1;
          index += skipped;
          continue;
        }
        if (language === 'kotlin') {
          KOTLIN_OTHER.lastIndex = index;
          if (KOTLIN_OTHER.test(text)) {
            close(line - 1);
          }
        }
      }
    }
    index += 1;
  }
  close(line);
  return spans;
}
