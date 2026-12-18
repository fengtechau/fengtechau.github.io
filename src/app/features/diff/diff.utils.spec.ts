import { describe, expect, it } from 'vitest';

import {
  DIFF_MAX_CHARS,
  DIFF_MAX_LINES,
  countLines,
  diffLines,
  formatUnifiedDiff,
  normaliseNewlines,
  onlyChanges,
  splitLines,
  type DiffReady,
  type DiffRow,
} from './diff.utils';

/** The original-side line texts represented by the rows, in order. */
function reconstruct(rows: readonly DiffRow[], side: 'old' | 'new'): string[] {
  return rows
    .filter((row) => (side === 'old' ? row.oldLine !== null : row.newLine !== null))
    .map((row) => row.text);
}

/** Independent textbook LCS length, used to prove the script is minimal. */
function lcsLength(a: readonly string[], b: readonly string[]): number {
  const table: number[][] = Array.from({ length: a.length + 1 }, () =>
    new Array<number>(b.length + 1).fill(0),
  );
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      table[i][j] =
        a[i] === b[j]
          ? table[i + 1][j + 1] + 1
          : Math.max(table[i + 1][j], table[i][j + 1]);
    }
  }
  return table[0][0];
}

/**
 * Runs the comparison and verifies every structural invariant: both sides can
 * be reconstructed from the rows, line numbers run consecutively from 1 on
 * their own side, markers match kinds, stats match rows, and the script uses
 * the minimum possible number of added + removed lines.
 */
function compare(original: string, revised: string): DiffReady {
  const result = diffLines(original, revised);
  expect(result.status).toBe('ok');
  if (result.status !== 'ok') {
    throw new Error('expected the comparison to run');
  }

  const oldLines = splitLines(original).lines;
  const newLines = splitLines(revised).lines;

  expect(reconstruct(result.rows, 'old')).toEqual([...oldLines]);
  expect(reconstruct(result.rows, 'new')).toEqual([...newLines]);

  let oldLine = 1;
  let newLine = 1;
  let added = 0;
  let removed = 0;
  let unchanged = 0;

  for (const row of result.rows) {
    if (row.kind === 'add') {
      expect(row.oldLine).toBeNull();
      expect(row.newLine).toBe(newLine);
      expect(row.marker).toBe('+');
      newLine += 1;
      added += 1;
    } else if (row.kind === 'remove') {
      expect(row.oldLine).toBe(oldLine);
      expect(row.newLine).toBeNull();
      expect(row.marker).toBe('-');
      oldLine += 1;
      removed += 1;
    } else {
      expect(row.oldLine).toBe(oldLine);
      expect(row.newLine).toBe(newLine);
      expect(row.marker).toBe('\u00a0');
      oldLine += 1;
      newLine += 1;
      unchanged += 1;
    }
  }

  expect(oldLine - 1).toBe(oldLines.length);
  expect(newLine - 1).toBe(newLines.length);
  expect(result.stats).toEqual({ added, removed, unchanged });
  expect(result.oldLineCount).toBe(oldLines.length);
  expect(result.newLineCount).toBe(newLines.length);
  expect(added + removed).toBe(
    oldLines.length + newLines.length - 2 * lcsLength(oldLines, newLines),
  );
  expect(result.finalNewlineDiffers).toBe(
    splitLines(original).finalNewline !== splitLines(revised).finalNewline,
  );

  return result;
}

/** Applies the hunks of a unified-style diff and returns the rebuilt text. */
function applyUnifiedDiff(output: string, oldText: string): string {
  const outputLines = output.split('\n');
  const oldLines = splitLines(oldText).lines;
  const result: string[] = [];
  let cursor = 0;
  let index = 0;

  while (index < outputLines.length && !outputLines[index].startsWith('@@ ')) {
    index += 1;
  }

  while (index < outputLines.length) {
    const header = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@$/.exec(
      outputLines[index],
    );
    if (!header) {
      throw new Error(`expected a hunk header, found: ${outputLines[index]}`);
    }

    const oldStart = Number(header[1]);
    const oldCount = header[2] === undefined ? 1 : Number(header[2]);
    const newCount = header[4] === undefined ? 1 : Number(header[4]);
    const target = oldCount === 0 ? oldStart : oldStart - 1;

    while (cursor < target) {
      result.push(oldLines[cursor]);
      cursor += 1;
    }

    index += 1;
    let seenOld = 0;
    let seenNew = 0;

    while (index < outputLines.length && !outputLines[index].startsWith('@@ ')) {
      const line = outputLines[index];
      const marker = line.charAt(0);
      const content = line.slice(1);
      if (marker === ' ') {
        expect(oldLines[cursor]).toBe(content);
        result.push(content);
        cursor += 1;
        seenOld += 1;
        seenNew += 1;
      } else if (marker === '-') {
        expect(oldLines[cursor]).toBe(content);
        cursor += 1;
        seenOld += 1;
      } else if (marker === '+') {
        result.push(content);
        seenNew += 1;
      } else {
        throw new Error(`unexpected diff line: ${line}`);
      }
      index += 1;
    }

    expect(seenOld).toBe(oldCount);
    expect(seenNew).toBe(newCount);
  }

  while (cursor < oldLines.length) {
    result.push(oldLines[cursor]);
    cursor += 1;
  }

  return result.join('\n');
}

describe('normaliseNewlines and splitLines', () => {
  it('converts CRLF and lone CR line endings to LF', () => {
    expect(normaliseNewlines('one\r\ntwo\rthree\nfour')).toBe('one\ntwo\nthree\nfour');
  });

  it('treats an empty text as zero lines with no final newline', () => {
    expect(splitLines('')).toEqual({ lines: [], finalNewline: false });
    expect(countLines('')).toBe(0);
  });

  it('does not invent a phantom line for a trailing newline', () => {
    expect(splitLines('one\ntwo\n')).toEqual({
      lines: ['one', 'two'],
      finalNewline: true,
    });
    expect(splitLines('one\ntwo')).toEqual({
      lines: ['one', 'two'],
      finalNewline: false,
    });
  });

  it('keeps blank lines, including a trailing blank line before the final newline', () => {
    expect(splitLines('\n')).toEqual({ lines: [''], finalNewline: true });
    expect(splitLines('\n\n')).toEqual({ lines: ['', ''], finalNewline: true });
    expect(splitLines('a\n\n')).toEqual({ lines: ['a', ''], finalNewline: true });
    expect(splitLines('a\n\nb')).toEqual({
      lines: ['a', '', 'b'],
      finalNewline: false,
    });
  });

  it('normalises CRLF and lone CR before splitting', () => {
    expect(splitLines('a\r\nb\r\n')).toEqual(splitLines('a\nb\n'));
    expect(splitLines('a\rb')).toEqual({ lines: ['a', 'b'], finalNewline: false });
    expect(splitLines('a\r\nb\rc\n')).toEqual({
      lines: ['a', 'b', 'c'],
      finalNewline: true,
    });
  });

  it('preserves indentation, tabs, trailing spaces and non-ASCII text verbatim', () => {
    const text = '  indented\n\tTabbed\n trailing  \n中文 🎉\n';
    expect(splitLines(text)).toEqual({
      lines: ['  indented', '\tTabbed', ' trailing  ', '中文 🎉'],
      finalNewline: true,
    });
  });

  it('counts lines without materialising them, matching splitLines', () => {
    const samples = [
      '',
      'one',
      'one\n',
      '\n',
      '\n\n',
      'a\r\nb\rc\n',
      'a\n\nb\n',
      '  spaced \n',
      'a\r\n',
      'a\r',
      'a\n\r\nb',
    ];
    for (const sample of samples) {
      expect(countLines(sample)).toBe(splitLines(sample).lines.length);
    }
  });
});

describe('diffLines basics', () => {
  it('reports identical text as all unchanged with line numbers on both sides', () => {
    const result = compare('alpha\nbeta\ngamma', 'alpha\nbeta\ngamma');
    expect(result.rows.map((row) => row.kind)).toEqual(['same', 'same', 'same']);
    expect(result.rows.map((row) => row.text)).toEqual(['alpha', 'beta', 'gamma']);
    expect(result.rows.map((row) => [row.oldLine, row.newLine])).toEqual([
      [1, 1],
      [2, 2],
      [3, 3],
    ]);
    expect(result.stats).toEqual({ added: 0, removed: 0, unchanged: 3 });
    expect(result.finalNewlineDiffers).toBe(false);
  });

  it('finds a single added line in the middle and keeps later line numbers right', () => {
    const result = compare('a\nc', 'a\nb\nc');
    expect(result.rows.map((row) => row.kind)).toEqual(['same', 'add', 'same']);
    expect(result.rows[1]).toMatchObject({
      text: 'b',
      oldLine: null,
      newLine: 2,
      marker: '+',
    });
    expect(result.rows[2]).toMatchObject({ text: 'c', oldLine: 2, newLine: 3 });
    expect(result.stats).toEqual({ added: 1, removed: 0, unchanged: 2 });
  });

  it('finds a single removed line in the middle', () => {
    const result = compare('a\nb\nc', 'a\nc');
    expect(result.rows.map((row) => row.kind)).toEqual(['same', 'remove', 'same']);
    expect(result.rows[1]).toMatchObject({
      text: 'b',
      oldLine: 2,
      newLine: null,
      marker: '-',
    });
    expect(result.rows[2]).toMatchObject({ text: 'c', oldLine: 3, newLine: 2 });
    expect(result.stats).toEqual({ added: 0, removed: 1, unchanged: 2 });
  });

  it('shows a replaced line as a removal followed by an addition', () => {
    const result = compare('keep\nold\nkeep2', 'keep\nnew\nkeep2');
    expect(result.rows.map((row) => row.kind)).toEqual([
      'same',
      'remove',
      'add',
      'same',
    ]);
    expect(result.rows[1]).toMatchObject({
      text: 'old',
      oldLine: 2,
      newLine: null,
      marker: '-',
    });
    expect(result.rows[2]).toMatchObject({
      text: 'new',
      oldLine: null,
      newLine: 2,
      marker: '+',
    });
    expect(result.stats).toEqual({ added: 1, removed: 1, unchanged: 2 });
  });

  it('combines a replacement with an inserted line', () => {
    const result = compare(
      'heading\nsame\nold\nend',
      'heading\nsame\nnew\ninserted\nend',
    );
    expect(result.rows.map((row) => row.kind)).toEqual([
      'same',
      'same',
      'remove',
      'add',
      'add',
      'same',
    ]);
    expect(result.rows[2]).toMatchObject({
      text: 'old',
      oldLine: 3,
      newLine: null,
    });
    expect(result.rows[3]).toMatchObject({
      text: 'new',
      oldLine: null,
      newLine: 3,
    });
    expect(result.rows[4]).toMatchObject({
      text: 'inserted',
      oldLine: null,
      newLine: 4,
    });
    expect(result.rows[5]).toMatchObject({ text: 'end', oldLine: 4, newLine: 5 });
    expect(result.stats).toEqual({ added: 2, removed: 1, unchanged: 3 });
  });

  it('handles additions and removals at the very start and end', () => {
    const changedEnds = compare('start\nkeep\nend', 'added\nstart\nkeep');
    expect(changedEnds.rows.map((row) => row.kind)).toEqual([
      'add',
      'same',
      'same',
      'remove',
    ]);
    expect(changedEnds.rows[0]).toMatchObject({
      text: 'added',
      oldLine: null,
      newLine: 1,
    });
    expect(changedEnds.rows[3]).toMatchObject({
      text: 'end',
      oldLine: 3,
      newLine: null,
    });
    expect(changedEnds.stats).toEqual({ added: 1, removed: 1, unchanged: 2 });

    const widened = compare('b\nc', 'a\nb\nc\nd');
    expect(widened.rows.map((row) => row.kind)).toEqual(['add', 'same', 'same', 'add']);
    expect(widened.rows[0]).toMatchObject({ newLine: 1, oldLine: null });
    expect(widened.rows[3]).toMatchObject({ newLine: 4, oldLine: null });
    expect(widened.stats).toEqual({ added: 2, removed: 0, unchanged: 2 });
  });

  it('handles completely different texts as one removed block then one added block', () => {
    const result = compare('a\nb', 'x\ny');
    expect(result.rows.map((row) => row.kind)).toEqual([
      'remove',
      'remove',
      'add',
      'add',
    ]);
    expect(result.rows.map((row) => [row.oldLine, row.newLine])).toEqual([
      [1, null],
      [2, null],
      [null, 1],
      [null, 2],
    ]);
    expect(result.stats).toEqual({ added: 2, removed: 2, unchanged: 0 });
  });

  it('returns an empty comparison for two empty texts', () => {
    const result = compare('', '');
    expect(result.rows).toEqual([]);
    expect(result.stats).toEqual({ added: 0, removed: 0, unchanged: 0 });
    expect(result.oldLineCount).toBe(0);
    expect(result.newLineCount).toBe(0);
    expect(result.finalNewlineDiffers).toBe(false);
  });

  it('treats an empty side as a pure list of additions or removals', () => {
    const added = compare('', 'one\ntwo');
    expect(added.rows.map((row) => row.kind)).toEqual(['add', 'add']);
    expect(added.rows.map((row) => [row.oldLine, row.newLine])).toEqual([
      [null, 1],
      [null, 2],
    ]);
    expect(added.stats).toEqual({ added: 2, removed: 0, unchanged: 0 });

    const removed = compare('one\ntwo', '');
    expect(removed.rows.map((row) => row.kind)).toEqual(['remove', 'remove']);
    expect(removed.rows.map((row) => [row.oldLine, row.newLine])).toEqual([
      [1, null],
      [2, null],
    ]);
    expect(removed.stats).toEqual({ added: 0, removed: 2, unchanged: 0 });
  });

  it('distinguishes blank lines, whitespace-only lines and indentation changes', () => {
    const removedBlank = compare('a\n\nb', 'a\nb');
    expect(removedBlank.rows.map((row) => row.kind)).toEqual([
      'same',
      'remove',
      'same',
    ]);
    expect(removedBlank.rows[1]).toMatchObject({
      text: '',
      oldLine: 2,
      newLine: null,
    });

    const addedBlank = compare('a\nb', 'a\n\nb');
    expect(addedBlank.rows.map((row) => row.kind)).toEqual(['same', 'add', 'same']);
    expect(addedBlank.rows[1]).toMatchObject({
      text: '',
      oldLine: null,
      newLine: 2,
    });

    const whitespace = compare('a\n \nb', 'a\n\nb');
    expect(whitespace.stats).toEqual({ added: 1, removed: 1, unchanged: 2 });

    const indentation = compare('x = 1', ' x = 1');
    expect(indentation.stats).toEqual({ added: 1, removed: 1, unchanged: 0 });
  });

  it('compares lines case-sensitively and character for character', () => {
    const result = compare('Colour\ncolor', 'Colour\nColor');
    expect(result.stats).toEqual({ added: 1, removed: 1, unchanged: 1 });
  });

  it('is symmetric: swapping the texts swaps additions and removals', () => {
    const forward = compare('a\nb\nc', 'a\nx\nc\nd');
    const backward = compare('a\nx\nc\nd', 'a\nb\nc');
    expect(backward.stats.added).toBe(forward.stats.removed);
    expect(backward.stats.removed).toBe(forward.stats.added);
    expect(backward.stats.unchanged).toBe(forward.stats.unchanged);
    expect(forward.stats).toEqual({ added: 2, removed: 1, unchanged: 2 });
  });
});

describe('diffLines line endings and trailing newline', () => {
  it('treats CRLF and LF versions of the same text as identical', () => {
    const result = compare('one\r\ntwo\r\nthree\r\n', 'one\ntwo\nthree\n');
    expect(result.rows.map((row) => row.kind)).toEqual(['same', 'same', 'same']);
    expect(result.rows.map((row) => row.text)).toEqual(['one', 'two', 'three']);
    expect(result.stats).toEqual({ added: 0, removed: 0, unchanged: 3 });
    expect(result.finalNewlineDiffers).toBe(false);
  });

  it('treats lone CR line endings like LF', () => {
    const result = compare('one\rtwo\rthree', 'one\ntwo\nthree');
    expect(result.stats).toEqual({ added: 0, removed: 0, unchanged: 3 });
    expect(result.finalNewlineDiffers).toBe(false);
  });

  it('reports a trailing newline difference without inventing a changed line', () => {
    const pairs = [
      ['a\nb', 'a\nb\n'],
      ['a\nb\n', 'a\nb'],
      ['a\r\nb\r\n', 'a\r\nb'],
    ] as const;

    for (const [original, revised] of pairs) {
      const result = compare(original, revised);
      expect(result.rows.map((row) => row.kind)).toEqual(['same', 'same']);
      expect(result.stats).toEqual({ added: 0, removed: 0, unchanged: 2 });
      expect(result.finalNewlineDiffers).toBe(true);
    }
  });

  it('treats a genuine extra blank line as an added line, not a newline difference', () => {
    const result = compare('a\n', 'a\n\n');
    expect(result.rows.map((row) => row.kind)).toEqual(['same', 'add']);
    expect(result.rows[1]).toMatchObject({
      text: '',
      oldLine: null,
      newLine: 2,
    });
    expect(result.stats).toEqual({ added: 1, removed: 0, unchanged: 1 });
    expect(result.finalNewlineDiffers).toBe(false);
  });

  it('drops a removed trailing blank line', () => {
    const result = compare('a\n\nb\n', 'a\nb\n');
    expect(result.rows.map((row) => row.kind)).toEqual(['same', 'remove', 'same']);
    expect(result.rows[1]).toMatchObject({
      text: '',
      oldLine: 2,
      newLine: null,
    });
    expect(result.stats).toEqual({ added: 0, removed: 1, unchanged: 2 });
    expect(result.finalNewlineDiffers).toBe(false);
  });

  it('keeps a final-newline difference visible alongside content changes', () => {
    const result = compare('a\nold', 'a\nnew\n');
    expect(result.rows.map((row) => row.kind)).toEqual(['same', 'remove', 'add']);
    expect(result.finalNewlineDiffers).toBe(true);
    expect(result.stats).toEqual({ added: 1, removed: 1, unchanged: 1 });
  });

  it('does not treat a one-line text ending in a newline as two lines', () => {
    const result = compare('only\n', 'only');
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0].kind).toBe('same');
    expect(result.finalNewlineDiffers).toBe(true);
  });
});

describe('diffLines repeated lines and minimality', () => {
  it('keeps the minimal script when lines repeat', () => {
    const result = compare('a\nb\na\nb', 'b\na\nb\na');
    expect(result.stats).toEqual({ added: 1, removed: 1, unchanged: 3 });
  });

  it('removes only one of several identical lines', () => {
    const result = compare('x\nx\nx', 'x\nx');
    expect(result.rows.map((row) => row.kind)).toEqual(['same', 'same', 'remove']);
    expect(result.rows[2]).toMatchObject({ text: 'x', oldLine: 3, newLine: null });
    expect(result.stats).toEqual({ added: 0, removed: 1, unchanged: 2 });
  });

  it('adds one copy when an identical line gains a duplicate', () => {
    const result = compare('x\nx', 'x\nx\nx');
    expect(result.rows.map((row) => row.kind)).toEqual(['same', 'same', 'add']);
    expect(result.rows[2]).toMatchObject({ text: 'x', oldLine: null, newLine: 3 });
    expect(result.stats).toEqual({ added: 1, removed: 0, unchanged: 2 });
  });

  it('does not confuse moved duplicate lines with replacements', () => {
    const result = compare('one\ntwo\none', 'one\none\ntwo');
    expect(result.rows.map((row) => row.kind)).toEqual([
      'same',
      'remove',
      'same',
      'add',
    ]);
    expect(result.stats).toEqual({ added: 1, removed: 1, unchanged: 2 });
  });

  it('finds the shortest script for interleaved repeated lines', () => {
    compare('a\nb\nc\na\nb\nb\na', 'c\nb\na\nb\na\nc');
    compare('red\ngreen\nblue\nred\ngreen', 'blue\nred\ngreen\nblue\nred');
    compare('1\n1\n2\n1\n2\n2\n1', '2\n1\n2\n1\n1\n2');
  });

  it('satisfies reconstruction, numbering and minimality invariants on generated cases', () => {
    let seed = 0x2f6e2b1;
    const random = (): number => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 0x1_0000_0000;
    };
    const vocabulary = ['alpha', 'beta', 'gamma', '', 'beta'];

    for (let round = 0; round < 120; round += 1) {
      const make = (): string => {
        const length = Math.floor(random() * 9);
        const lines: string[] = [];
        for (let index = 0; index < length; index += 1) {
          lines.push(vocabulary[Math.floor(random() * vocabulary.length)]);
        }
        if (length === 0) {
          return '';
        }
        const body = lines.join('\n');
        return random() < 0.5 ? `${body}\n` : body;
      };
      compare(make(), make());
    }
  });
});

describe('diffLines size guard', () => {
  const numbered = (count: number): string =>
    Array.from({ length: count }, (_, index) => `line ${index + 1}`).join('\n');

  it('exposes the documented limits', () => {
    expect(DIFF_MAX_LINES).toBe(3000);
    expect(DIFF_MAX_CHARS).toBe(300_000);
  });

  it('refuses an original side with more than the line limit instead of diffing it', () => {
    const big = numbered(DIFF_MAX_LINES + 1);
    const result = diffLines(big, 'line 1');
    expect(result.status).toBe('too-large');
    if (result.status !== 'too-large') {
      return;
    }
    expect(result.oldLineCount).toBe(DIFF_MAX_LINES + 1);
    expect(result.newLineCount).toBe(1);
    expect(result.oldCharCount).toBe(big.length);
    expect(result.newCharCount).toBe('line 1'.length);
  });

  it('refuses an oversized revised side as well', () => {
    const big = numbered(DIFF_MAX_LINES + 1);
    const result = diffLines('', big);
    expect(result.status).toBe('too-large');
    if (result.status === 'too-large') {
      expect(result.oldLineCount).toBe(0);
      expect(result.newLineCount).toBe(DIFF_MAX_LINES + 1);
      expect(result.oldCharCount).toBe(0);
      expect(result.newCharCount).toBe(big.length);
    }
  });

  it('counts CRLF-separated lines towards the guard', () => {
    const big = Array.from({ length: DIFF_MAX_LINES + 1 }, () => 'x').join('\r\n');
    const result = diffLines(big, 'x');
    expect(result.status).toBe('too-large');
    if (result.status === 'too-large') {
      expect(result.oldLineCount).toBe(DIFF_MAX_LINES + 1);
    }
  });

  it('refuses a side longer than the character limit', () => {
    const big = 'a'.repeat(DIFF_MAX_CHARS + 1);
    const result = diffLines(big, 'a');
    expect(result.status).toBe('too-large');
    if (result.status === 'too-large') {
      expect(result.oldCharCount).toBe(DIFF_MAX_CHARS + 1);
      expect(result.newCharCount).toBe(1);
      expect(result.oldLineCount).toBe(1);
    }
  });

  it('still allows text exactly on either limit', () => {
    const manyLines = Array.from({ length: DIFF_MAX_LINES }, () => 'repeat').join('\n');
    const atLineLimit = diffLines(manyLines, manyLines);
    expect(atLineLimit.status).toBe('ok');
    if (atLineLimit.status === 'ok') {
      expect(atLineLimit.stats).toEqual({
        added: 0,
        removed: 0,
        unchanged: DIFF_MAX_LINES,
      });
    }

    const manyChars = 'a'.repeat(DIFF_MAX_CHARS);
    const atCharLimit = diffLines(manyChars, manyChars);
    expect(atCharLimit.status).toBe('ok');
    if (atCharLimit.status === 'ok') {
      expect(atCharLimit.stats).toEqual({ added: 0, removed: 0, unchanged: 1 });
    }
  });

  it('compares a near-limit document with a few edits in the middle', () => {
    const lines = Array.from(
      { length: DIFF_MAX_LINES },
      (_, index) => `line ${index + 1}`,
    );
    lines[1499] = 'line 1500 — changed';
    const result = diffLines(numbered(DIFF_MAX_LINES), lines.join('\n'));
    expect(result.status).toBe('ok');
    if (result.status === 'ok') {
      expect(result.stats).toEqual({
        added: 1,
        removed: 1,
        unchanged: DIFF_MAX_LINES - 1,
      });
    }
  });
});

describe('onlyChanges', () => {
  it('keeps just added and removed rows, in order, without touching the original', () => {
    const ready = compare('a\nb\nc\nd\ne', 'a\nB\nc\ne\nf');
    const rows = ready.rows;
    const before = rows.map((row) => ({ ...row }));
    const filtered = onlyChanges(rows);

    expect(filtered.map((row) => [row.kind, row.text])).toEqual([
      ['remove', 'b'],
      ['add', 'B'],
      ['remove', 'd'],
      ['add', 'f'],
    ]);
    expect(filtered).not.toBe(rows);
    expect(rows.map((row) => row.kind)).toEqual([
      'same',
      'remove',
      'add',
      'same',
      'remove',
      'same',
      'add',
    ]);
    expect(rows).toEqual(before);
  });

  it('returns an empty list when nothing changed and all rows when everything did', () => {
    expect(onlyChanges(compare('same\ntext', 'same\ntext').rows)).toEqual([]);
    expect(onlyChanges(compare('before', 'after').rows)).toHaveLength(2);
  });
});

describe('formatUnifiedDiff', () => {
  const labels = { oldLabel: 'Original', newLabel: 'Revised' } as const;

  it('formats a single replacement with three lines of context', () => {
    const output = formatUnifiedDiff(
      compare('one\ntwo\nthree', 'one\nTWO\nthree').rows,
      labels,
    );
    expect(output).toBe(
      [
        '--- Original',
        '+++ Revised',
        '@@ -1,3 +1,3 @@',
        ' one',
        '-two',
        '+TWO',
        ' three',
      ].join('\n'),
    );
  });

  it('writes a valid zero-length original range when everything was added', () => {
    const output = formatUnifiedDiff(compare('', 'first\nsecond').rows, labels);
    expect(output).toBe(
      ['--- Original', '+++ Revised', '@@ -0,0 +1,2 @@', '+first', '+second'].join(
        '\n',
      ),
    );
  });

  it('writes a valid zero-length revised range when everything was removed', () => {
    const output = formatUnifiedDiff(compare('only\nlines', '').rows, labels);
    expect(output).toBe(
      ['--- Original', '+++ Revised', '@@ -1,2 +0,0 @@', '-only', '-lines'].join('\n'),
    );
  });

  it('omits a count of one and supports zero context', () => {
    const output = formatUnifiedDiff(compare('a\nold\nb', 'a\nnew\nb').rows, {
      ...labels,
      context: 0,
    });
    expect(output).toBe(
      ['--- Original', '+++ Revised', '@@ -2 +2 @@', '-old', '+new'].join('\n'),
    );
  });

  it('positions hunks that contain only one side when context is zero', () => {
    const inserted = formatUnifiedDiff(compare('a\nb', 'a\nx\nb').rows, {
      ...labels,
      context: 0,
    });
    expect(inserted).toBe(
      ['--- Original', '+++ Revised', '@@ -1,0 +2 @@', '+x'].join('\n'),
    );

    const deleted = formatUnifiedDiff(compare('a\nx\nb', 'a\nb').rows, {
      ...labels,
      context: 0,
    });
    expect(deleted).toBe(
      ['--- Original', '+++ Revised', '@@ -2 +1,0 @@', '-x'].join('\n'),
    );
  });

  it('splits distant changes into separate hunks with the right ranges', () => {
    const oldLines = Array.from({ length: 30 }, (_, index) => `line ${index + 1}`);
    const newLines = [...oldLines];
    newLines[1] = 'line 2 changed';
    newLines[27] = 'line 28 changed';
    const output = formatUnifiedDiff(
      compare(oldLines.join('\n'), newLines.join('\n')).rows,
      labels,
    );

    expect(output).toBe(
      [
        '--- Original',
        '+++ Revised',
        '@@ -1,5 +1,5 @@',
        ' line 1',
        '-line 2',
        '+line 2 changed',
        ' line 3',
        ' line 4',
        ' line 5',
        '@@ -25,6 +25,6 @@',
        ' line 25',
        ' line 26',
        ' line 27',
        '-line 28',
        '+line 28 changed',
        ' line 29',
        ' line 30',
      ].join('\n'),
    );
  });

  it('merges hunks whose context regions touch or overlap', () => {
    const oldLines = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
    const newLines = [...oldLines];
    newLines[1] = 'B changed';
    newLines[5] = 'F changed';
    const output = formatUnifiedDiff(
      compare(oldLines.join('\n'), newLines.join('\n')).rows,
      labels,
    );

    expect(output.match(/^@@ /gm)).toHaveLength(1);
    expect(output).toContain('@@ -1,8 +1,8 @@');
  });

  it('writes empty lines as bare markers without corrupting the format', () => {
    const output = formatUnifiedDiff(compare('a\n\nb', 'a\nx\nb').rows, labels);
    const lines = output.split('\n');
    expect(lines).toEqual([
      '--- Original',
      '+++ Revised',
      '@@ -1,3 +1,3 @@',
      ' a',
      '-',
      '+x',
      ' b',
    ]);
  });

  it('returns nothing for identical rows and only a note when the newline alone differs', () => {
    const identical = compare('same\ntext', 'same\ntext').rows;
    expect(formatUnifiedDiff(identical, labels)).toBe('');
    expect(
      formatUnifiedDiff(identical, {
        ...labels,
        newlineNote: 'Note: final newline differs.',
      }),
    ).toBe(['--- Original', '+++ Revised', 'Note: final newline differs.'].join('\n'));
  });

  it('appends the newline note after the hunks when content also changed', () => {
    const output = formatUnifiedDiff(compare('a\nb', 'a\nc\n').rows, {
      ...labels,
      newlineNote: 'Note: final newline differs.',
    });
    expect(output.startsWith('--- Original\n+++ Revised\n@@ -1,2 +1,2 @@')).toBe(true);
    expect(output.endsWith('\nNote: final newline differs.')).toBe(true);
    expect(output.match(/^@@ /gm)).toHaveLength(1);
  });

  it('round-trips through the hunks: applying the diff to the original rebuilds the revision', () => {
    const oldThirty = Array.from({ length: 30 }, (_, index) => `line ${index + 1}`);
    const newThirty = [...oldThirty];
    newThirty[1] = 'line 2 changed';
    newThirty[27] = 'line 28 changed';

    const fixtures: readonly (readonly [string, string])[] = [
      ['', 'first\nsecond\nthird'],
      ['only\nlines', ''],
      ['one\ntwo\nthree', 'one\nTWO\nthree'],
      ['a\nb\nc\nd\ne', 'a\nB\nc\ne\nf'],
      ['a\nb\nc', 'c\nb\na'],
      ['a\n\nb\n', 'a\nb\n'],
      ['same\n', 'same'],
      ['a\nb', 'a\nb\n'],
      ['one\ntwo\none', 'one\none\ntwo'],
      ['x\nx\nx', 'x\nx'],
      ['1\n1\n2\n1\n2\n2\n1', '2\n1\n2\n1\n1\n2'],
      [oldThirty.join('\n'), newThirty.join('\n')],
    ];

    for (const [original, revised] of fixtures) {
      const ready = compare(original, revised);
      for (const context of [0, 1, 2, 3, 5]) {
        const output = formatUnifiedDiff(ready.rows, { ...labels, context });
        expect(applyUnifiedDiff(output, original)).toBe(
          splitLines(revised).lines.join('\n'),
        );
      }
    }
  });
});
