/**
 * Pure, framework-free helpers for the JSON formatter & validator.
 * Everything here is unit-tested in `json.utils.spec.ts`; nothing in this file
 * imports Angular, so the logic can be reasoned about (and tested) on its own.
 */

/** A value that survives a JSON round trip. */
export type JsonPrimitive = string | number | boolean | null;

export type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue };

export type JsonObject = Record<string, JsonValue>;

/** Indentation choices offered by the segmented control. */
export type JsonIndent = 2 | 4 | 'tab';

export type JsonTopLevelType =
  'object' | 'array' | 'string' | 'number' | 'boolean' | 'null';

/**
 * A validation failure. `line`/`column` are `null` when the engine refused to
 * report a position — callers must cope with that rather than assume one.
 */
export interface JsonError {
  /** Parser message with the engine's position suffix stripped off. */
  readonly message: string;
  /** 0-based character offset into the input, when known. */
  readonly position: number | null;
  /** 1-based line number, when known. */
  readonly line: number | null;
  /** 1-based column number, when known. */
  readonly column: number | null;
  /**
   * Translation key to show instead of `message`, for the cases this module
   * detects itself rather than receiving from the engine.
   */
  readonly key?: string;
}

export type JsonParseResult =
  | { readonly ok: true; readonly value: JsonValue }
  | { readonly ok: false; readonly error: JsonError };

export interface JsonStats {
  readonly topLevelType: JsonTopLevelType;
  /** Every object key at every level; array indices are not keys. */
  readonly keyCount: number;
  /** Nested containers on the deepest path; a bare primitive counts as 0. */
  readonly depth: number;
}

/**
 * Inputs above this size ask for confirmation before formatting, so a careless
 * paste cannot lock the tab for several seconds.
 */
export const LARGE_INPUT_BYTES = 2 * 1024 * 1024;

/** Suffixes engines append after the useful part of the message. */
const POSITION_SUFFIXES: readonly RegExp[] = [
  /\s*in JSON at position \d+ \(line \d+ column \d+\)$/i,
  /\s*at position \d+ \(line \d+ column \d+\)$/i,
  /\s*in JSON at position \d+$/i,
  /\s*at line \d+ column \d+ of the JSON data$/i,
  /\s*of the JSON data$/i,
  /\s*in JSON$/i,
];

/**
 * Turns a raw `JSON.parse` failure into a message plus a best-effort line and
 * column. Message wording differs per engine (V8, SpiderMonkey, JavaScriptCore)
 * and has changed between versions, so every position is parsed defensively and
 * a missing position degrades to `null` instead of throwing.
 */
export function describeJsonError(message: string, text: string): JsonError {
  const raw = message.trim();

  const location = /line (\d+)[ ,]+column (\d+)/i.exec(raw);
  const positionMatch = /position (\d+)/i.exec(raw);

  let position: number | null = null;
  if (positionMatch?.[1] !== undefined) {
    const parsed = Number.parseInt(positionMatch[1], 10);
    position = Number.isFinite(parsed)
      ? Math.max(0, Math.min(parsed, text.length))
      : null;
  }

  if (position === null) {
    // Current V8 emits some errors without a position, instead quoting the
    // source window: `Unexpected token '}', "{"a":}" is not valid JSON`.
    // Recover the offset so the tool can still point at the line.
    position = inferPositionFromSnippet(raw, text);
  }

  let line: number | null = null;
  let column: number | null = null;

  if (location?.[1] !== undefined && location[2] !== undefined) {
    line = Number.parseInt(location[1], 10);
    column = Number.parseInt(location[2], 10);
  } else if (position !== null) {
    const located = locate(text, position);
    line = located.line;
    column = located.column;
  }

  let cleaned = raw;
  for (const suffix of POSITION_SUFFIXES) {
    cleaned = cleaned.replace(suffix, '');
  }
  cleaned = cleaned.trim();

  return {
    message: cleaned.length > 0 ? cleaned : raw,
    position,
    line,
    column,
  };
}

/**
 * Recovers an offset from V8's position-less form
 * `Unexpected token 'X', "<window>" is not valid JSON`, by locating the quoted
 * window in the input and then the reported token inside it.
 *
 * A closing bracket is looked up from the end of the window, because the error
 * is the bracket that had nothing to close; anything else from the start.
 * Returns `null` when the message does not match, so the caller simply shows no
 * position — this can only ever add information.
 */
function inferPositionFromSnippet(message: string, text: string): number | null {
  const windowMatch = /, "([\s\S]*)" is not valid JSON\s*$/.exec(message);
  const tokenMatch = /Unexpected token '(.)'/.exec(message);
  const token = tokenMatch?.[1];
  const window = windowMatch?.[1];
  if (!token || window === undefined) {
    return null;
  }

  const windowStart = text.indexOf(window);
  if (windowStart < 0) {
    return null;
  }

  const offset =
    token === '}' || token === ']' ? window.lastIndexOf(token) : window.indexOf(token);
  if (offset < 0) {
    return null;
  }

  return Math.max(0, Math.min(windowStart + offset, text.length));
}

/**
 * Parses text without ever throwing: the result carries either the value or the
 * described error, which is what the component renders.
 *
 * `JSON.parse` accepts numeric literals that overflow to `Infinity`, which JSON
 * itself cannot represent — the value would come back out as `null` further
 * down the pipeline. That is caught here so the tool never reports a document
 * as valid and then quietly rewrites it.
 */
export function parseJson(text: string): JsonParseResult {
  try {
    const value: unknown = JSON.parse(text);
    const offending = findUnrepresentableNumber(value as JsonValue);
    if (offending) {
      return {
        ok: false,
        error: {
          message: `Number out of range at ${offending}`,
          position: null,
          line: null,
          column: null,
          key: 'JSON.ERROR_NON_FINITE',
        },
      };
    }
    return { ok: true, value: value as JsonValue };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, error: describeJsonError(message, text) };
  }
}

/**
 * Path of the first number that cannot survive a JSON round trip, or `null`.
 * Returns `null` if walking the value overflows the stack, because a document
 * that deep is reported by the caller's own depth guard.
 */
function findUnrepresentableNumber(value: JsonValue, path = '$'): string | null {
  try {
    return walk(value, path);
  } catch {
    return null;
  }
}

function walk(value: JsonValue, path: string): string | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? null : path;
  }
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index++) {
      const found = walk(value[index], `${path}[${index}]`);
      if (found) {
        return found;
      }
    }
    return null;
  }
  if (isJsonObject(value)) {
    for (const key of Object.keys(value)) {
      const found = walk(value[key], `${path}.${key}`);
      if (found) {
        return found;
      }
    }
  }
  return null;
}

/** Pretty-prints a parsed value with the chosen indentation. */
export function formatJson(value: JsonValue, indent: JsonIndent = 2): string {
  return JSON.stringify(value, null, indent === 'tab' ? '\t' : indent);
}

/** Prints a parsed value with all insignificant whitespace removed. */
export function minifyJson(value: JsonValue): string {
  return JSON.stringify(value);
}

/**
 * Sorts object keys A→Z at every level. Comparison ignores case, with a code
 * unit tie-break so the order is identical on every machine and locale;
 * array element order is preserved.
 *
 * Built with `Object.fromEntries` rather than assignment: a literal
 * `__proto__` key assigned the usual way would hit the prototype setter and
 * vanish, silently losing data in a tool whose job is not to change the
 * document.
 */
export function sortKeysDeep(value: JsonValue): JsonValue {
  if (Array.isArray(value)) {
    return value.map((item) => sortKeysDeep(item));
  }

  if (isJsonObject(value)) {
    return Object.fromEntries(
      Object.keys(value)
        .sort(compareKeys)
        .map((key) => [key, sortKeysDeep(value[key])]),
    ) as JsonObject;
  }

  return value;
}

/** Top-level type, key count and nesting depth of a parsed value. */
export function analyseJson(value: JsonValue): JsonStats {
  return {
    topLevelType: topLevelTypeOf(value),
    keyCount: countKeys(value),
    depth: measureDepth(value),
  };
}

/**
 * UTF-8 byte length, counted without `TextEncoder` so the same answer is
 * available in any runtime (and in the unit tests).
 */
export function byteSize(text: string): number {
  let bytes = 0;

  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);

    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff && index + 1 < text.length) {
      const next = text.charCodeAt(index + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        index += 1;
      } else {
        bytes += 3;
      }
    } else {
      bytes += 3;
    }
  }

  return bytes;
}

/** Human-readable size for the stats strip (base 1024, dev-tool convention). */
export function formatByteSize(bytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB'];
  const safe = Number.isFinite(bytes) && bytes > 0 ? bytes : 0;

  if (safe < 1024) {
    return `${Math.round(safe)} B`;
  }

  let value = safe;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }

  const rounded = value >= 10 ? Math.round(value) : Math.round(value * 10) / 10;
  return `${rounded} ${units[unit]}`;
}

/** Whether a value is a JSON object (and not `null` or an array). */
export function isJsonObject(value: JsonValue): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function compareKeys(left: string, right: string): number {
  const a = left.toLowerCase();
  const b = right.toLowerCase();
  if (a < b) {
    return -1;
  }
  if (a > b) {
    return 1;
  }
  if (left < right) {
    return -1;
  }
  if (left > right) {
    return 1;
  }
  return 0;
}

function locate(text: string, position: number): { line: number; column: number } {
  const clamped = Math.max(0, Math.min(position, text.length));
  let line = 1;
  let lineStart = 0;

  for (let index = 0; index < clamped; index += 1) {
    if (text.charCodeAt(index) === 10) {
      line += 1;
      lineStart = index + 1;
    }
  }

  return { line, column: clamped - lineStart + 1 };
}

function topLevelTypeOf(value: JsonValue): JsonTopLevelType {
  if (value === null) {
    return 'null';
  }
  if (Array.isArray(value)) {
    return 'array';
  }
  switch (typeof value) {
    case 'object':
      return 'object';
    case 'string':
      return 'string';
    case 'number':
      return 'number';
    default:
      return 'boolean';
  }
}

function countKeys(value: JsonValue): number {
  if (Array.isArray(value)) {
    return value.reduce<number>((total, item) => total + countKeys(item), 0);
  }
  if (isJsonObject(value)) {
    return Object.keys(value).reduce(
      (total, key) => total + 1 + countKeys(value[key]),
      0,
    );
  }
  return 0;
}

function measureDepth(value: JsonValue): number {
  if (Array.isArray(value)) {
    return (
      1 +
      value.reduce<number>((deepest, item) => Math.max(deepest, measureDepth(item)), 0)
    );
  }
  if (isJsonObject(value)) {
    return (
      1 +
      Object.keys(value).reduce(
        (deepest, key) => Math.max(deepest, measureDepth(value[key])),
        0,
      )
    );
  }
  return 0;
}
