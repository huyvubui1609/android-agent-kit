/**
 * Removes `//` and block comments from Gradle (Kotlin or Groovy) source, so
 * that later pattern matching does not see commented-out code. String literals
 * are kept as they are. Newlines are kept, so line structure is unchanged.
 */
export function stripComments(source: string): string {
  let result = '';
  let index = 0;
  while (index < source.length) {
    const char = source.charAt(index);
    const next = source.charAt(index + 1);

    if (char === '/' && next === '/') {
      const end = source.indexOf('\n', index);
      index = end === -1 ? source.length : end;
    } else if (char === '/' && next === '*') {
      const end = source.indexOf('*/', index + 2);
      const comment = source.slice(index, end === -1 ? source.length : end + 2);
      result += comment.replace(/[^\n]/g, '');
      index += comment.length;
    } else if (char === '"' || char === "'") {
      const end = endOfString(source, index);
      result += source.slice(index, end);
      index = end;
    } else {
      result += char;
      index += 1;
    }
  }
  return result;
}

/** Returns the index just past the string literal that starts at `start`. */
function endOfString(source: string, start: number): number {
  const quote = source.charAt(start);
  const triple = quote.repeat(3);
  if (source.startsWith(triple, start)) {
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
