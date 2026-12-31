import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { blankCommentsAndStrings, findTopLevelTypes } from '../project/source-types.js';
import { resolveInsideProject } from '../project/paths.js';

export type MutationKind =
  'comparison' | 'boolean' | 'arithmetic' | 'integer' | 'negated_if' | 'negated_return';

export interface MutationCandidate {
  file: string;
  absoluteFile: string;
  line: number;
  originalText: string;
  mutatedText: string;
  kind: MutationKind;
  functionName: string | null;
  covered: boolean;
}

function functionNameAt(lines: readonly string[], lineIndex: number): string | null {
  for (let index = lineIndex; index >= 0; index -= 1) {
    const line = lines[index] ?? '';
    const kotlin = /\b(?:fun|suspend\s+fun)\s+(?:<[^>]+>\s*)?([A-Za-z_]\w*)/.exec(line);
    if (kotlin?.[1] !== undefined) {
      return kotlin[1];
    }
    const java =
      /(?:public|private|protected|static|\s)+(?:[\w<>?.[\],]+\s+)+([A-Za-z_]\w*)\s*\(/.exec(line);
    if (java?.[1] !== undefined) {
      return java[1];
    }
  }
  return null;
}

function isExcludedLine(line: string): boolean {
  const trimmed = line.trim();
  return (
    trimmed === '' ||
    /^package\b/.test(trimmed) ||
    /^import\b/.test(trimmed) ||
    trimmed.startsWith('@') ||
    /^class\s+</.test(trimmed) ||
    /^fun\s+</.test(trimmed)
  );
}

function hasGenericBoundsOrTypeParameters(line: string): boolean {
  return (
    /(?:fun|class|interface|object)\s+</.test(line) ||
    /(?:fun|class|interface|object)\s+\w+</.test(line) ||
    /<[^>]*>\s*\)/.test(line)
  );
}

/** Generates conservative text mutants with comments and string literals blanked for recognition. */
export function generateMutations(
  source: string,
): Omit<MutationCandidate, 'file' | 'absoluteFile' | 'covered'>[] {
  const blank = blankCommentsAndStrings(source);
  const lines = blank.split(/\r?\n/);
  const originalLines = source.split(/\r?\n/);
  const found: Omit<MutationCandidate, 'file' | 'absoluteFile' | 'covered'>[] = [];
  const addFromLine = (
    lineIndex: number,
    pattern: RegExp,
    replacement: (match: string) => string,
    kind: MutationKind,
  ): void => {
    const blankLine = lines[lineIndex] ?? '';
    const originalLine = originalLines[lineIndex] ?? '';
    if (isExcludedLine(blankLine) || hasGenericBoundsOrTypeParameters(blankLine)) {
      return;
    }
    const match = pattern.exec(blankLine);
    if (match?.[0] === undefined) {
      return;
    }
    const start = blankLine.indexOf(match[0]);
    const originalStart = originalLine.indexOf(originalLine.trim());
    const prefix = originalLine.slice(0, originalStart);
    let mutatedLine = originalLine;
    if (originalLine.trim() !== '') {
      const relative = start - originalStart;
      if (relative >= 0 && relative + match[0].length <= originalLine.length) {
        mutatedLine =
          prefix +
          originalLine.slice(originalStart, relative + originalStart) +
          replacement(match[0]) +
          originalLine.slice(relative + originalStart + match[0].length);
      }
    }
    if (mutatedLine === originalLine) {
      return;
    }
    found.push({
      line: lineIndex + 1,
      originalText: originalLine.trim(),
      mutatedText: mutatedLine.trim(),
      kind,
      functionName: functionNameAt(originalLines, lineIndex),
    });
  };

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? '';
    addFromLine(index, /&&|\|\|/, (match) => (match === '&&' ? '||' : '&&'), 'boolean');
    addFromLine(index, /==|!=/, (match) => (match === '==' ? '!=' : '=='), 'comparison');
    addFromLine(
      index,
      /<=|>=|<(?![-=>])|>(?![-=>])/,
      (match) => {
        const replacements: Record<string, string> = {
          '<': '<=',
          '<=': '<',
          '>': '>=',
          '>=': '>',
        };
        return replacements[match] ?? match;
      },
      'comparison',
    );
    addFromLine(
      index,
      /\btrue\b|\bfalse\b/,
      (match) => (match === 'true' ? 'false' : 'true'),
      'boolean',
    );
    addFromLine(
      index,
      /\b\d+\b/,
      (match) => {
        const value = Number.parseInt(match, 10);
        return String(Number.isSafeInteger(value) ? (value === 0 ? 1 : value + 1) : value);
      },
      'integer',
    );
    addFromLine(
      index,
      /(?<=[\w)\]])\s*[+-]\s*(?=[\w(])/,
      (match) => (match.includes('+') ? match.replace('+', '-') : match.replace('-', '+')),
      'arithmetic',
    );
    const ifMatch = /\bif\s*\(([^)]*)\)/.exec(line);
    if (
      ifMatch?.[1] !== undefined &&
      !isExcludedLine(line) &&
      !hasGenericBoundsOrTypeParameters(line)
    ) {
      const original = originalLines[index] ?? '';
      const start = original.indexOf(ifMatch[0]);
      if (start >= 0) {
        const mutated = `${original.slice(0, start)}if (!(${ifMatch[1].trim()}))${original.slice(start + ifMatch[0].length)}`;
        found.push({
          line: index + 1,
          originalText: original.trim(),
          mutatedText: mutated.trim(),
          kind: 'negated_if',
          functionName: functionNameAt(originalLines, index),
        });
      }
    }
    const returnMatch = /\breturn\s+(.+)$/m.exec(line);
    if (returnMatch?.[1] !== undefined && !isExcludedLine(line)) {
      const original = originalLines[index] ?? '';
      const expr = returnMatch[1].trim();
      const start = original.indexOf(returnMatch[0]);
      if (start >= 0) {
        found.push({
          line: index + 1,
          originalText: original.trim(),
          mutatedText: `${original.slice(0, start)}return !(${expr})${original.slice(start + returnMatch[0].length)}`,
          kind: 'negated_return',
          functionName: functionNameAt(originalLines, index),
        });
      }
    }
  }
  return found;
}

async function allSourceFiles(root: string): Promise<string[]> {
  const entries = await readdir(root, { withFileTypes: true, recursive: true }).catch(() => []);
  return entries
    .filter(
      (entry) =>
        entry.isFile() &&
        /\.(?:kt|java)$/.test(entry.name) &&
        !entry.parentPath.split(path.sep).some((part) => /^test/.test(part)),
    )
    .map((entry) => path.join(entry.parentPath, entry.name))
    .sort();
}

/** Finds the source file that declares the class under test or a Kotlin file class by name. */
export async function findClassSource(
  projectDir: string,
  moduleDir: string,
  classUnderTest: string,
): Promise<{ absoluteFile: string; relativeFile: string; source: string } | null> {
  const moduleRoot = await resolveInsideProject(projectDir, moduleDir);
  const srcRoot = path.join(moduleRoot, 'src');
  const files = await allSourceFiles(srcRoot);
  const simple = classUnderTest.slice(classUnderTest.lastIndexOf('.') + 1).replace(/Kt$/, '');
  for (const absoluteFile of files) {
    const source = await readFile(absoluteFile, 'utf8').catch(() => null);
    if (source === null) {
      continue;
    }
    const language = absoluteFile.endsWith('.java') ? 'java' : 'kotlin';
    const topTypes = findTopLevelTypes(source, language);
    if (
      topTypes.some((type) => type.name === simple) ||
      path.basename(absoluteFile, path.extname(absoluteFile)).replace(/Kt$/, '') === simple
    ) {
      const relativeFile = path.relative(projectDir, absoluteFile).split(path.sep).join('/');
      return { absoluteFile, relativeFile, source };
    }
  }
  return null;
}

/** Marks candidates on lines covered by an existing Kover report for the source file. */
export function markCoveredMutations(
  candidates: readonly Omit<MutationCandidate, 'file' | 'absoluteFile' | 'covered'>[],
  coveredLines: ReadonlySet<number>,
  file: string,
  absoluteFile: string,
): MutationCandidate[] {
  return candidates.map((candidate) => ({
    ...candidate,
    file,
    absoluteFile,
    covered: coveredLines.has(candidate.line),
  }));
}

export function spreadMutations(
  candidates: readonly MutationCandidate[],
  cap: number,
): MutationCandidate[] {
  const groups = new Map<string, MutationCandidate[]>();
  for (const candidate of candidates) {
    const key = candidate.functionName ?? 'top-level';
    groups.set(key, [...(groups.get(key) ?? []), candidate]);
  }
  const result: MutationCandidate[] = [];
  const keys = [...groups.keys()];
  let index = 0;
  while (result.length < cap) {
    let added = false;
    for (const key of keys) {
      const group = groups.get(key) ?? [];
      if (group.length > index) {
        const candidate = group[index];
        if (candidate !== undefined) {
          result.push(candidate);
          added = true;
        }
        if (result.length >= cap) {
          break;
        }
      }
    }
    index += 1;
    if (!added) {
      break;
    }
  }
  return result;
}
