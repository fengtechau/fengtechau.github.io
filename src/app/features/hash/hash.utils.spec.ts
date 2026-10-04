import { describe, expect, it } from 'vitest';

import {
  HASH_ALGORITHMS,
  LARGE_FILE_WARN_BYTES,
  bytesToHex,
  describeFile,
  detectAlgorithm,
  formatBytes,
  hexLengthFor,
  isHexDigest,
  normaliseDigest,
  truncateMiddle,
} from './hash.utils';

const SHA256_OF_ABC =
  'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';

describe('bytesToHex', () => {
  it('returns an empty string for no bytes', () => {
    expect(bytesToHex(new Uint8Array([]))).toBe('');
  });

  it('pads every byte to two lowercase characters', () => {
    expect(bytesToHex(new Uint8Array([0x00, 0x0f, 0xff]))).toBe('000fff');
    expect(bytesToHex(new Uint8Array([0x0a]))).toBe('0a');
  });

  it('encodes a known byte sequence', () => {
    expect(bytesToHex(new Uint8Array([0xde, 0xad, 0xbe, 0xef]))).toBe('deadbeef');
    expect(bytesToHex(new Uint8Array([0xba, 0x78, 0x16, 0xbf]))).toBe('ba7816bf');
  });

  it('matches the UTF-8 bytes of ASCII text', () => {
    expect(bytesToHex(new TextEncoder().encode('abc'))).toBe('616263');
  });

  it('encodes multi-byte UTF-8 characters', () => {
    // 'é' is 0xC3 0xA9, '中' is 0xE4 0xB8 0xAD.
    expect(bytesToHex(new TextEncoder().encode('é'))).toBe('c3a9');
    expect(bytesToHex(new TextEncoder().encode('中'))).toBe('e4b8ad');
  });

  it('ignores bytes outside the view', () => {
    const backing = new Uint8Array([0xff, 0xde, 0xad, 0xff]);
    expect(bytesToHex(backing.subarray(1, 3))).toBe('dead');
  });
});

describe('normaliseDigest', () => {
  it('trims, lowercases and strips a spaced prefix', () => {
    expect(normaliseDigest(' SHA256:AB CD EF ')).toBe('abcdef');
  });

  it('removes spaces, colons, dashes and underscores', () => {
    expect(normaliseDigest('9F86-D081 884C')).toBe('9f86d081884c');
    expect(normaliseDigest('sha-512 = AA:BB')).toBe('aabb');
    expect(normaliseDigest('sha_1:0A0B')).toBe('0a0b');
  });

  it('strips a 0x prefix', () => {
    expect(normaliseDigest('  0xDEADBEEF  ')).toBe('deadbeef');
  });

  it('normalises a full uppercase digest with separators', () => {
    const messy =
      'E3B0 C442:98FC-1C14 9AFB F4C8 996F B924 27AE 41E4 649B 934C A495 991B 7852 B855';
    expect(normaliseDigest(messy)).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
  });

  it('keeps non-hex characters so they can be reported as invalid', () => {
    expect(normaliseDigest('SHA256:ZZ')).toBe('zz');
  });

  it('returns an empty string for empty input', () => {
    expect(normaliseDigest('')).toBe('');
    expect(normaliseDigest('   ')).toBe('');
  });
});

describe('isHexDigest', () => {
  it('accepts lowercase hex only', () => {
    expect(isHexDigest('abcdef0123456789')).toBe(true);
    expect(isHexDigest('ABC')).toBe(false);
  });

  it('rejects empty and non-hex values', () => {
    expect(isHexDigest('')).toBe(false);
    expect(isHexDigest('abcg')).toBe(false);
    expect(isHexDigest('12 34')).toBe(false);
  });
});

describe('detectAlgorithm', () => {
  it('detects by digest length', () => {
    expect(detectAlgorithm('a'.repeat(40))).toBe('SHA-1');
    expect(detectAlgorithm('a'.repeat(64))).toBe('SHA-256');
    expect(detectAlgorithm('a'.repeat(96))).toBe('SHA-384');
    expect(detectAlgorithm('a'.repeat(128))).toBe('SHA-512');
  });

  it('detects a spaced, uppercase digest by length', () => {
    expect(
      detectAlgorithm(
        'E3B0C442 98FC1C14 9AFBF4C8 996FB924 27AE41E4 649B934C A495991B 7852B855',
      ),
    ).toBe('SHA-256');
    expect(detectAlgorithm(SHA256_OF_ABC.toUpperCase())).toBe('SHA-256');
  });

  it('detects by an explicit algorithm prefix', () => {
    expect(detectAlgorithm(`SHA256:${'ab'.repeat(32)}`)).toBe('SHA-256');
    expect(detectAlgorithm(`sha-256 = ${'ab'.repeat(32)}`)).toBe('SHA-256');
    expect(detectAlgorithm(`sha1:${'a'.repeat(40)}`)).toBe('SHA-1');
    expect(detectAlgorithm(`sha-384: ${'ab'.repeat(48)}`)).toBe('SHA-384');
    expect(detectAlgorithm(`SHA512=${'a'.repeat(128)}`)).toBe('SHA-512');
  });

  it('lets an explicit label win over the length', () => {
    expect(detectAlgorithm(`sha1:${'a'.repeat(64)}`)).toBe('SHA-1');
  });

  it('returns null for anything that is not a digest', () => {
    expect(detectAlgorithm('')).toBe(null);
    expect(detectAlgorithm('sha256:')).toBe(null);
    expect(detectAlgorithm('the quick brown fox')).toBe(null);
    expect(detectAlgorithm('a'.repeat(63))).toBe(null);
    expect(detectAlgorithm('g'.repeat(64))).toBe(null);
    expect(detectAlgorithm('sha256:zzzz')).toBe(null);
  });
});

describe('hexLengthFor', () => {
  it('reports the hex length each algorithm produces', () => {
    expect(hexLengthFor('SHA-1')).toBe(40);
    expect(hexLengthFor('SHA-256')).toBe(64);
    expect(hexLengthFor('SHA-384')).toBe(96);
    expect(hexLengthFor('SHA-512')).toBe(128);
  });

  it('agrees with the exported algorithm table', () => {
    for (const algorithm of HASH_ALGORITHMS) {
      expect(algorithm.hexLength).toBe(hexLengthFor(algorithm.id));
      expect(algorithm.labelKey).toBe(`HASH.ALGO.${algorithm.id.replace('-', '')}`);
    }
  });
});

describe('formatBytes', () => {
  it('treats zero, negative and non-finite values as zero bytes', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(-42)).toBe('0 B');
    expect(formatBytes(Number.NaN)).toBe('0 B');
    expect(formatBytes(Number.POSITIVE_INFINITY)).toBe('0 B');
  });

  it('keeps byte values whole and unscaled below 1 KB', () => {
    expect(formatBytes(1)).toBe('1 B');
    expect(formatBytes(999)).toBe('999 B');
    expect(formatBytes(1023)).toBe('1023 B');
  });

  it('switches to the next unit exactly at the boundary', () => {
    expect(formatBytes(1024)).toBe('1 KB');
    expect(formatBytes(1048575)).toBe('1024 KB');
    expect(formatBytes(1048576)).toBe('1 MB');
    expect(formatBytes(1073741824)).toBe('1 GB');
    expect(formatBytes(1024 ** 5)).toBe('1 PB');
  });

  it('keeps one significant decimal below ten and none above a hundred', () => {
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(10240)).toBe('10 KB');
    expect(formatBytes(1234567)).toBe('1.18 MB');
    expect(formatBytes(209715200)).toBe('200 MB');
  });

  it('never grows past the largest known unit', () => {
    expect(formatBytes(1024 ** 6)).toBe('1024 PB');
  });

  it('describes the 200 MB warning threshold', () => {
    expect(formatBytes(LARGE_FILE_WARN_BYTES)).toBe('200 MB');
  });
});

describe('truncateMiddle', () => {
  it('leaves values that already fit untouched', () => {
    expect(truncateMiddle('short.txt', 20)).toBe('short.txt');
    expect(truncateMiddle('abcdefghij', 10)).toBe('abcdefghij');
  });

  it('keeps both ends and marks the gap', () => {
    expect(truncateMiddle('abcdefghij', 5)).toBe('ab…ij');
    expect(truncateMiddle('abcdefghij', 2)).toBe('a…');
  });

  it('never exceeds the requested length', () => {
    const long = 'a'.repeat(40) + '.iso';
    const cut = truncateMiddle(long, 20);
    expect(cut).toHaveLength(20);
    expect(cut).toContain('…');
    expect(cut.endsWith('.iso')).toBe(true);
  });

  it('degrades predictably for tiny or zero budgets', () => {
    expect(truncateMiddle('abcdefghij', 1)).toBe('…');
    expect(truncateMiddle('abcdefghij', 0)).toBe('');
  });
});

describe('describeFile', () => {
  it('lists name, formatted size and MIME type', () => {
    expect(describeFile({ name: 'photo.png', size: 1536, type: 'image/png' })).toBe(
      'photo.png · 1.5 KB · image/png',
    );
  });

  it('omits a missing type instead of adding an empty part', () => {
    expect(describeFile({ name: 'notes.txt', size: 1536 })).toBe('notes.txt · 1.5 KB');
    expect(describeFile({ name: 'notes.txt', size: 1536, type: '  ' })).toBe(
      'notes.txt · 1.5 KB',
    );
  });

  it('falls back to the size when there is no name', () => {
    expect(describeFile({ name: '', size: 0 })).toBe('0 B');
  });

  it('truncates a long name but keeps the extension', () => {
    const described = describeFile({ name: `${'a'.repeat(40)}.iso`, size: 1024 }, 20);
    expect(described.startsWith(`${'a'.repeat(10)}…`)).toBe(true);
    expect(described.endsWith('.iso · 1 KB')).toBe(true);
  });
});
