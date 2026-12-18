/**
 * Pure line-diff engine and formatting helpers for the text compare tool.
 *
 * The comparison produces an optimal shortest edit script: common leading and
 * trailing lines are trimmed first, then the remaining block is solved with a
 * longest-common-subsequence table. Within the size limits the tool accepts
 * that table is small and predictable, and the edit script is always minimal.
 *
 * No Angular or DOM imports belong in this file.
 */

/** Largest number of lines accepted on either side before the size guard kicks in. */
export const DIFF_MAX_LINES = 3000;

/** Largest number of characters accepted on either side before the size guard kicks in. */
export const DIFF_MAX_CHARS = 300_000;

/** Lines of context shown around each change in a copied unified diff. */
export const UNIFIED_CONTEXT_LINES = 3;

export type DiffRowKind = 'same' | 'add' | 'remove';

/** The glyph shown in the marker column. Same lines keep a non-breaking blank. */
export type DiffMarker = '+' | '-' | '\u00a0';

export interface DiffRow {
  readonly kind: DiffRowKind;
  readonly marker: DiffMarker;
  /** Line content without its terminator; may be an empty string. */
  readonly text: string;
  /** One-based line number in the original text, or `null` for an added line. */
  readonly oldLine: number | null;
  /** One-based line number in the revised text, or `null` for a removed line. */
  readonly newLine: number | null;
}

export interface DiffStats {
  readonly added: number;
  readonly removed: number;
  readonly unchanged: number;
}

/** A comparison that ran, even when the two texts turned out identical. */
export interface DiffReady {
  readonly status: 'ok';
  readonly rows: readonly DiffRow[];
  readonly stats: DiffStats;
  /** True when exactly one of the two texts ends with a line terminator. */
  readonly finalNewlineDiffers: boolean;
  readonly oldLineCount: number;
  readonly newLineCount: number;
}

/** The honest outcome when one side is too big to compare live. */
export interface DiffTooLarge {
  readonly status: 'too-large';
  readonly oldLineCount: number;
  readonly newLineCount: number;
  readonly oldCharCount: number;
  readonly newCharCount: number;
}

export type DiffResult = DiffReady | DiffTooLarge;

/** A text split into logical lines, with its trailing-newline state kept apart. */
export interface SplitText {
  readonly lines: readonly string[];
  readonly finalNewline: boolean;
}

export interface UnifiedDiffOptions {
  /** Label after `---`, normally the translated word for "Original". */
  readonly oldLabel: string;
  /** Label after `+++`, normally the translated word for "Revised". */
  readonly newLabel: string;
  /** Unchanged lines shown before and after each change. Defaults to 3. */
  readonly context?: number;
  /** Optional note appended when the final newline also differs. */
  readonly newlineNote?: string;
}

interface DiffEdit {
  readonly kind: DiffRowKind;
  readonly text: string;
}

interface HunkRange {
  start: number;
  end: number;
}

const MARKERS: Readonly<Record<DiffRowKind, DiffMarker>> = {
  same: '\u00a0',
  add: '+',
  remove: '-',
};

/** CRLF and lone CR both become LF; every other character is left untouched. */
export function normaliseNewlines(text: string): string {
  return text.replace(/\r\n?/g, '\n');
}

/**
 * Number of logical lines without allocating an array — used for the live
 * counters, including on text that is far beyond the comparison limit.
 * A trailing line terminator ends the last line rather than starting a new one.
 */
export function countLines(text: string): number {
  if (text === '') {
    return 0;
  }

  let lines = 1;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code === 13) {
      lines += 1;
      if (text.charCodeAt(index + 1) === 10) {
        index += 1;
      }
    } else if (code === 10) {
      lines += 1;
    }
  }

  const last = text.charCodeAt(text.length - 1);
  return last === 10 || last === 13 ? lines - 1 : lines;
}

/**
 * Splits text into the lines a reader sees. A final newline is recorded in
 * `finalNewline` instead of becoming a phantom empty line, so `"a\nb"` and
 * `"a\nb\n"` compare as the same two lines and the difference is reported
 * separately rather than as a mysterious extra blank line.
 */
export function splitLines(text: string): SplitText {
  if (text === '') {
    return { lines: [], finalNewline: false };
  }

  const normalised = normaliseNewlines(text);
  const finalNewline = normalised.endsWith('\n');
  const body = finalNewline ? normalised.slice(0, -1) : normalised;
  return { lines: body.split('\n'), finalNewline };
}

/**
 * Compares two texts line by line. Text within the limits always yields a
 * minimal edit script; text over a limit yields `too-large` without attempting
 * the quadratic work.
 */
export function diffLines(original: string, revised: string): DiffResult {
  const oldLineCount = countLines(original);
  const newLineCount = countLines(revised);

  if (
    original.length > DIFF_MAX_CHARS ||
    revised.length > DIFF_MAX_CHARS ||
    oldLineCount > DIFF_MAX_LINES ||
    newLineCount > DIFF_MAX_LINES
  ) {
    return {
      status: 'too-large',
      oldLineCount,
      newLineCount,
      oldCharCount: original.length,
      newCharCount: revised.length,
    };
  }

  const old = splitLines(original);
  const next = splitLines(revised);
  const rows = buildRows(old.lines, next.lines);

  return {
    status: 'ok',
    rows,
    stats: summarise(rows),
    finalNewlineDiffers: old.finalNewline !== next.finalNewline,
    oldLineCount,
    newLineCount,
  };
}

/** The rows worth showing when "Show changes only" is on. */
export function onlyChanges(rows: readonly DiffRow[]): readonly DiffRow[] {
  return rows.filter((row) => row.kind !== 'same');
}

/**
 * Formats rows as a plain-text unified-style diff with `---` / `+++` headers,
 * `@@` hunk headers and up to `context` unchanged lines around each change.
 * Returns an empty string when there is nothing to show, unless a
 * `newlineNote` explains a difference in the trailing newline alone.
 */
export function formatUnifiedDiff(
  rows: readonly DiffRow[],
  options: UnifiedDiffOptions,
): string {
  const context = resolveContext(options.context);
  const output: string[] = [`--- ${options.oldLabel}`, `+++ ${options.newLabel}`];
  const firstChange = rows.findIndex((row) => row.kind !== 'same');

  if (firstChange === -1) {
    if (!options.newlineNote) {
      return '';
    }
    output.push(options.newlineNote);
    return output.join('\n');
  }

  const ranges: HunkRange[] = [];
  for (let index = firstChange; index < rows.length; index += 1) {
    if (rows[index].kind === 'same') {
      continue;
    }

    const start = Math.max(0, index - context);
    const end = Math.min(rows.length - 1, index + context);
    const last = ranges[ranges.length - 1];
    if (last && start <= last.end + 1) {
      last.end = Math.max(last.end, end);
    } else {
      ranges.push({ start, end });
    }
  }

  for (const range of ranges) {
    const slice = rows.slice(range.start, range.end + 1);
    let oldCount = 0;
    let newCount = 0;
    let oldStart = 0;
    let newStart = 0;

    for (const row of slice) {
      if (row.kind !== 'add') {
        oldCount += 1;
        if (oldStart === 0) {
          oldStart = row.oldLine ?? 0;
        }
      }
      if (row.kind !== 'remove') {
        newCount += 1;
        if (newStart === 0) {
          newStart = row.newLine ?? 0;
        }
      }
    }

    // A hunk with no lines from one side still needs a valid position on that
    // side: the number of lines that came before it (0 at the very top).
    if (oldCount === 0) {
      oldStart = countLinesBefore(rows, range.start, 'old');
    }
    if (newCount === 0) {
      newStart = countLinesBefore(rows, range.start, 'new');
    }

    output.push(
      `@@ -${formatRange(oldStart, oldCount)} +${formatRange(newStart, newCount)} @@`,
    );
    for (const row of slice) {
      const prefix = row.kind === 'add' ? '+' : row.kind === 'remove' ? '-' : ' ';
      output.push(prefix + row.text);
    }
  }

  if (options.newlineNote) {
    output.push(options.newlineNote);
  }
  return output.join('\n');
}

// ---------------------------------------------------------------------------
// Internals
// ---------------------------------------------------------------------------

/** Builds numbered rows from an optimal edit script. */
function buildRows(
  oldLines: readonly string[],
  newLines: readonly string[],
): DiffRow[] {
  const script = shortestEditScript(oldLines, newLines);
  const rows: DiffRow[] = [];
  let oldLine = 1;
  let newLine = 1;

  for (const edit of script) {
    switch (edit.kind) {
      case 'same':
        rows.push({
          kind: 'same',
          marker: MARKERS.same,
          text: edit.text,
          oldLine,
          newLine,
        });
        oldLine += 1;
        newLine += 1;
        break;
      case 'remove':
        rows.push({
          kind: 'remove',
          marker: MARKERS.remove,
          text: edit.text,
          oldLine,
          newLine: null,
        });
        oldLine += 1;
        break;
      case 'add':
        rows.push({
          kind: 'add',
          marker: MARKERS.add,
          text: edit.text,
          oldLine: null,
          newLine,
        });
        newLine += 1;
        break;
    }
  }

  return rows;
}

/**
 * Shortest edit script over lines.
 *
 * 1. Trim the common prefix and suffix, which also makes the live comparison
 *    of a large document with a few edits effectively instant.
 * 2. On the differing middle block, map each distinct line to an integer and
 *    fill a backwards LCS table. Equal lines always extend the diagonal;
 *    otherwise the longer of "skip an old line" / "skip a new line" wins.
 * 3. Walk the table from the top to emit edits in reading order, preferring a
 *    removal on a tie so a replaced block reads as removals then additions.
 *
 * Each side has at most {@link DIFF_MAX_LINES} lines here, so an LCS length
 * fits comfortably in a `Uint16Array` and the table is bounded at roughly
 * 18 MB in the worst accepted case.
 */
function shortestEditScript(
  oldLines: readonly string[],
  newLines: readonly string[],
): DiffEdit[] {
  const oldLength = oldLines.length;
  const newLength = newLines.length;
  const script: DiffEdit[] = [];

  let prefix = 0;
  while (
    prefix < oldLength &&
    prefix < newLength &&
    oldLines[prefix] === newLines[prefix]
  ) {
    prefix += 1;
  }

  let suffix = 0;
  while (
    suffix < oldLength - prefix &&
    suffix < newLength - prefix &&
    oldLines[oldLength - 1 - suffix] === newLines[newLength - 1 - suffix]
  ) {
    suffix += 1;
  }

  for (let index = 0; index < prefix; index += 1) {
    script.push({ kind: 'same', text: oldLines[index] });
  }

  const oldStart = prefix;
  const newStart = prefix;
  const oldCount = oldLength - suffix - oldStart;
  const newCount = newLength - suffix - newStart;

  if (oldCount === 0) {
    for (let index = 0; index < newCount; index += 1) {
      script.push({ kind: 'add', text: newLines[newStart + index] });
    }
  } else if (newCount === 0) {
    for (let index = 0; index < oldCount; index += 1) {
      script.push({ kind: 'remove', text: oldLines[oldStart + index] });
    }
  } else {
    const ids = new Map<string, number>();
    const oldIds = new Uint32Array(oldCount);
    const newIds = new Uint32Array(newCount);

    const idFor = (text: string): number => {
      let id = ids.get(text);
      if (id === undefined) {
        id = ids.size;
        ids.set(text, id);
      }
      return id;
    };

    for (let index = 0; index < oldCount; index += 1) {
      oldIds[index] = idFor(oldLines[oldStart + index]);
    }
    for (let index = 0; index < newCount; index += 1) {
      newIds[index] = idFor(newLines[newStart + index]);
    }

    const columns = newCount + 1;
    const table = new Uint16Array((oldCount + 1) * columns);

    for (let row = oldCount - 1; row >= 0; row -= 1) {
      const rowBase = row * columns;
      const belowBase = rowBase + columns;
      const oldId = oldIds[row];
      for (let column = newCount - 1; column >= 0; column -= 1) {
        if (oldId === newIds[column]) {
          table[rowBase + column] = table[belowBase + column + 1] + 1;
        } else {
          const skipOld = table[belowBase + column];
          const skipNew = table[rowBase + column + 1];
          table[rowBase + column] = skipOld >= skipNew ? skipOld : skipNew;
        }
      }
    }

    let oldIndex = 0;
    let newIndex = 0;
    while (oldIndex < oldCount && newIndex < newCount) {
      if (oldIds[oldIndex] === newIds[newIndex]) {
        script.push({ kind: 'same', text: oldLines[oldStart + oldIndex] });
        oldIndex += 1;
        newIndex += 1;
      } else if (
        table[(oldIndex + 1) * columns + newIndex] >=
        table[oldIndex * columns + newIndex + 1]
      ) {
        script.push({ kind: 'remove', text: oldLines[oldStart + oldIndex] });
        oldIndex += 1;
      } else {
        script.push({ kind: 'add', text: newLines[newStart + newIndex] });
        newIndex += 1;
      }
    }

    while (oldIndex < oldCount) {
      script.push({ kind: 'remove', text: oldLines[oldStart + oldIndex] });
      oldIndex += 1;
    }
    while (newIndex < newCount) {
      script.push({ kind: 'add', text: newLines[newStart + newIndex] });
      newIndex += 1;
    }
  }

  for (let index = oldLength - suffix; index < oldLength; index += 1) {
    script.push({ kind: 'same', text: oldLines[index] });
  }

  return script;
}

function summarise(rows: readonly DiffRow[]): DiffStats {
  let added = 0;
  let removed = 0;
  let unchanged = 0;

  for (const row of rows) {
    if (row.kind === 'add') {
      added += 1;
    } else if (row.kind === 'remove') {
      removed += 1;
    } else {
      unchanged += 1;
    }
  }

  return { added, removed, unchanged };
}

function resolveContext(context: number | undefined): number {
  if (context === undefined || !Number.isFinite(context)) {
    return UNIFIED_CONTEXT_LINES;
  }
  return Math.max(0, Math.floor(context));
}

/** Number of lines from one side before `end` (used for empty-side hunk starts). */
function countLinesBefore(
  rows: readonly DiffRow[],
  end: number,
  side: 'old' | 'new',
): number {
  let count = 0;
  for (let index = 0; index < end; index += 1) {
    const kind = rows[index].kind;
    const included = side === 'old' ? kind !== 'add' : kind !== 'remove';
    if (included) {
      count += 1;
    }
  }
  return count;
}

/** Unified-diff range: `start` for one line, `start,count` otherwise. */
function formatRange(start: number, count: number): string {
  return count === 1 ? String(start) : `${start},${count}`;
}
