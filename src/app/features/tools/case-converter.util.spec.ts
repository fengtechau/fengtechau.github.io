import { describe, expect, it } from 'vitest';

import { CASE_OPTIONS, convertCase, textStats } from './case-converter.util';

describe('convertCase', () => {
  it('returns an empty string for blank input', () => {
    expect(convertCase('', 'camel')).toBe('');
    expect(convertCase('   ', 'upper')).toBe('');
  });

  it('converts to camelCase', () => {
    expect(convertCase('hello world', 'camel')).toBe('helloWorld');
  });

  it('converts to UPPER and lower case', () => {
    expect(convertCase('Hello World', 'upper')).toBe('HELLO WORLD');
    expect(convertCase('Hello World', 'lower')).toBe('hello world');
  });

  it('converts to Title Case', () => {
    expect(convertCase('hello world', 'title')).toBe('Hello World');
  });

  it('converts to kebab-case and snake_case', () => {
    expect(convertCase('hello world', 'kebab')).toBe('hello-world');
    expect(convertCase('hello world', 'snake')).toBe('hello_world');
  });

  it('converts to PascalCase', () => {
    expect(convertCase('hello world', 'pascal')).toBe('HelloWorld');
  });

  it('converts whitespace to dots', () => {
    expect(convertCase('hello world', 'dot')).toBe('hello.world');
  });

  it('supports every exposed option', () => {
    for (const kind of CASE_OPTIONS) {
      expect(convertCase('test case', kind)).not.toBe('');
    }
  });
});

describe('textStats', () => {
  it('counts characters and words', () => {
    expect(textStats('hello world')).toEqual({ characters: 11, words: 2 });
  });

  it('treats runs of whitespace as one separator', () => {
    expect(textStats('  one   two \n three ')).toEqual({
      characters: 20,
      words: 3,
    });
  });

  it('reports zero words for blank output', () => {
    expect(textStats('')).toEqual({ characters: 0, words: 0 });
    expect(textStats('   ')).toEqual({ characters: 3, words: 0 });
  });
});

describe('dot case (regression)', () => {
  it('splits on punctuation and inner capitals like every other kind', () => {
    expect(convertCase('hello world-foo_bar', 'dot')).toBe('hello.world.foo.bar');
    expect(convertCase('fooBar', 'dot')).toBe('foo.bar');
    expect(convertCase('Hello, World!', 'dot')).toBe('hello.world');
    expect(convertCase('  spaced   out  ', 'dot')).toBe('spaced.out');
  });
});
