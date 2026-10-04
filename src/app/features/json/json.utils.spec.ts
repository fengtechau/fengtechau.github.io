import { describe, expect, it } from 'vitest';

import {
  JsonValue,
  analyseJson,
  byteSize,
  describeJsonError,
  formatByteSize,
  formatJson,
  minifyJson,
  parseJson,
  sortKeysDeep,
} from './json.utils';

const SAMPLE: JsonValue = {
  zebra: 1,
  apple: { pear: 2, Banana: 3, apple: 4 },
  list: [{ b: 1, a: 2 }],
};

/** A three-line document whose closing brace sits at offset 12. */
const THREE_LINES = '{\n  "a": 1,\n}';

describe('formatJson', () => {
  it('indents with 2 spaces', () => {
    expect(formatJson({ a: 1 }, 2)).toBe('{\n  "a": 1\n}');
  });

  it('indents with 4 spaces', () => {
    expect(formatJson({ a: 1 }, 4)).toBe('{\n    "a": 1\n}');
  });

  it('indents with a tab', () => {
    expect(formatJson({ a: 1 }, 'tab')).toBe('{\n\t"a": 1\n}');
  });

  it('defaults to 2 spaces', () => {
    expect(formatJson([1, 2])).toBe('[\n  1,\n  2\n]');
  });
});

describe('minifyJson', () => {
  it('removes every insignificant space', () => {
    expect(minifyJson({ a: [1, 2], b: { c: true } })).toBe(
      '{"a":[1,2],"b":{"c":true}}',
    );
  });

  it('round-trips through parseJson', () => {
    const parsed = parseJson(formatJson(SAMPLE, 4));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(minifyJson(parsed.value)).toBe(JSON.stringify(SAMPLE));
    }
  });
});

describe('sortKeysDeep', () => {
  it('sorts keys A to Z at every level', () => {
    const sorted = sortKeysDeep(SAMPLE);
    expect(Object.keys(sorted as Record<string, JsonValue>)).toEqual([
      'apple',
      'list',
      'zebra',
    ]);
    expect(
      Object.keys((sorted as Record<string, JsonValue>)['apple'] as object),
    ).toEqual(['apple', 'Banana', 'pear']);
  });

  it('sorts keys inside arrays without reordering the array', () => {
    const sorted = sortKeysDeep({
      list: [
        { b: 1, a: 2 },
        { d: 3, c: 4 },
      ],
    }) as Record<string, JsonValue>;
    const list = sorted['list'] as JsonValue[];
    expect(Object.keys(list[0] as object)).toEqual(['a', 'b']);
    expect(Object.keys(list[1] as object)).toEqual(['c', 'd']);
  });

  it('leaves primitives untouched', () => {
    expect(sortKeysDeep('text')).toBe('text');
    expect(sortKeysDeep(null)).toBeNull();
  });
});

describe('analyseJson', () => {
  it('counts keys across every level', () => {
    expect(analyseJson(SAMPLE).keyCount).toBe(8);
  });

  it('measures the deepest nested path', () => {
    expect(analyseJson(SAMPLE).depth).toBe(3);
    expect(analyseJson({ a: { b: { c: 1 } } }).depth).toBe(3);
    expect(analyseJson([1, [2, [3]]]).depth).toBe(3);
    expect(analyseJson(42).depth).toBe(0);
  });

  it('reports the top-level type', () => {
    expect(analyseJson({}).topLevelType).toBe('object');
    expect(analyseJson([]).topLevelType).toBe('array');
    expect(analyseJson('x').topLevelType).toBe('string');
    expect(analyseJson(1.5).topLevelType).toBe('number');
    expect(analyseJson(false).topLevelType).toBe('boolean');
    expect(analyseJson(null).topLevelType).toBe('null');
  });

  it('treats an empty container as depth 1 and no keys', () => {
    expect(analyseJson({})).toEqual({ topLevelType: 'object', keyCount: 0, depth: 1 });
    expect(analyseJson([])).toEqual({ topLevelType: 'array', keyCount: 0, depth: 1 });
  });
});

describe('parseJson', () => {
  it('accepts valid documents', () => {
    const result = parseJson('{"a":[1,true,null]}');
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toEqual({ a: [1, true, null] });
    }
  });

  it('accepts a bare scalar', () => {
    const result = parseJson('null');
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toBeNull();
    }
  });

  it('rejects invalid documents without throwing', () => {
    expect(parseJson('{').ok).toBe(false);
    expect(parseJson('{"a":1,}').ok).toBe(false);
    expect(parseJson('undefined').ok).toBe(false);
  });

  it('handles empty input gracefully', () => {
    const result = parseJson('');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.message.length).toBeGreaterThan(0);
      expect(result.error.line).toBeNull();
      expect(result.error.column).toBeNull();
    }
  });

  it('never throws, whatever the input', () => {
    for (const input of ['', ' ', '\u0000', '"unterminated', '[1,2', '😀']) {
      expect(() => parseJson(input)).not.toThrow();
    }
  });
});

describe('describeJsonError', () => {
  it('extracts a position and derives the line and column from it', () => {
    const error = describeJsonError(
      'Unexpected token } in JSON at position 12',
      THREE_LINES,
    );
    expect(error.position).toBe(12);
    expect(error.line).toBe(3);
    expect(error.column).toBe(1);
    expect(error.message).toBe('Unexpected token }');
  });

  it('prefers an explicit line and column when the engine supplies both', () => {
    const error = describeJsonError(
      "Expected property name or '}' in JSON at position 12 (line 3 column 1)",
      THREE_LINES,
    );
    expect(error.line).toBe(3);
    expect(error.column).toBe(1);
    expect(error.position).toBe(12);
    expect(error.message).toBe("Expected property name or '}'");
  });

  it('copes with the Firefox message, which has no position', () => {
    const error = describeJsonError(
      'JSON.parse: unexpected character at line 2 column 5 of the JSON data',
      THREE_LINES,
    );
    expect(error.line).toBe(2);
    expect(error.column).toBe(5);
    expect(error.position).toBeNull();
    expect(error.message).toBe('JSON.parse: unexpected character');
  });

  it('degrades to null line and column when nothing is reported', () => {
    const error = describeJsonError(
      'JSON Parse error: Unexpected identifier "x"',
      'xxx',
    );
    expect(error.line).toBeNull();
    expect(error.column).toBeNull();
    expect(error.position).toBeNull();
    expect(error.message).toBe('JSON Parse error: Unexpected identifier "x"');
  });

  it('clamps a position beyond the end of the text', () => {
    const error = describeJsonError(
      'Unexpected end of JSON input at position 999',
      '{}',
    );
    expect(error.position).toBe(2);
    expect(error.line).toBe(1);
    expect(error.column).toBe(3);
  });

  it('counts lines from a position on the first line', () => {
    const error = describeJsonError('Unexpected token x in JSON at position 3', 'abc');
    expect(error.line).toBe(1);
    expect(error.column).toBe(4);
  });
});

describe('byteSize', () => {
  it('counts UTF-8 bytes, not characters', () => {
    expect(byteSize('abc')).toBe(3);
    expect(byteSize('é')).toBe(2);
    expect(byteSize('日')).toBe(3);
    expect(byteSize('😀')).toBe(4);
    expect(byteSize('aé日😀')).toBe(10);
  });

  it('is zero for empty input', () => {
    expect(byteSize('')).toBe(0);
  });
});

describe('formatByteSize', () => {
  it('scales through B, KB and MB', () => {
    expect(formatByteSize(0)).toBe('0 B');
    expect(formatByteSize(512)).toBe('512 B');
    expect(formatByteSize(1536)).toBe('1.5 KB');
    expect(formatByteSize(2048)).toBe('2 KB');
    expect(formatByteSize(2 * 1024 * 1024)).toBe('2 MB');
  });
});

describe('parseJson / sortKeysDeep — documents that must not change', () => {
  it('keeps a __proto__ key instead of silently dropping it', () => {
    const input = '{"__proto__":{"x":1},"a":2}';
    const parsed = parseJson(input);
    if (!parsed.ok) {
      throw new Error('expected the input to parse');
    }
    const sorted = sortKeysDeep(parsed.value);
    const keys = Object.keys(sorted as Record<string, unknown>);
    expect(keys).toContain('__proto__');
    expect(JSON.stringify(sorted)).toBe('{"__proto__":{"x":1},"a":2}');
  });

  it('does not pollute Object.prototype', () => {
    const parsed = parseJson('{"__proto__":{"polluted":true}}');
    if (!parsed.ok) {
      throw new Error('expected the input to parse');
    }
    sortKeysDeep(parsed.value);
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
  });

  it('keeps a nested __proto__ key', () => {
    const parsed = parseJson('{"a":{"__proto__":{"b":1}}}');
    if (!parsed.ok) {
      throw new Error('expected the input to parse');
    }
    expect(JSON.stringify(sortKeysDeep(parsed.value))).toBe(
      '{"a":{"__proto__":{"b":1}}}',
    );
  });

  it('rejects a number JSON cannot represent rather than emitting null', () => {
    expect(parseJson('1e400').ok).toBe(false);
    expect(parseJson('{"a":1e400}').ok).toBe(false);
    expect(parseJson('[1,2,1e999]').ok).toBe(false);

    const failure = parseJson('{"a":1e400}');
    if (failure.ok) {
      throw new Error('expected the input to be rejected');
    }
    expect(failure.error.key).toBe('JSON.ERROR_NON_FINITE');
  });
});

describe('describeJsonError — position-less V8 messages (regression)', () => {
  it('recovers a position from the quoted window', () => {
    const described = describeJsonError(
      `Unexpected token '}', "{"a":}" is not valid JSON`,
      '{"a":}',
    );
    expect(described.position).toBe(5);
    expect(described.line).toBe(1);
    expect(described.column).toBe(6);
  });

  it('still prefers the engine position when it supplies one', () => {
    const described = describeJsonError(
      'Expected double-quoted property name in JSON at position 7 (line 1 column 8)',
      '{"a":1,}',
    );
    expect(described.position).toBe(7);
    expect(described.line).toBe(1);
    expect(described.column).toBe(8);
  });

  it('returns no position when the message carries none', () => {
    const described = describeJsonError('Something went wrong entirely', '{}');
    expect(described.position).toBeNull();
    expect(described.line).toBeNull();
  });
});
