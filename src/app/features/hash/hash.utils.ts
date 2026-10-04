/**
 * Pure helpers behind the Hash & Checksum tool.
 *
 * Everything here is synchronous and free of Angular imports so it can be
 * unit tested without a browser. The actual digesting lives in the component,
 * because WebCrypto is asynchronous.
 */

/** Digests the SubtleCrypto interface can produce for this tool. */
export type HashAlgorithm = 'SHA-256' | 'SHA-1' | 'SHA-384' | 'SHA-512';

export interface HashAlgorithmInfo {
  readonly id: HashAlgorithm;
  /** Number of hex characters in the digest. */
  readonly hexLength: number;
  /** Translation key for the on-screen label. */
  readonly labelKey: string;
}

/** Hex characters produced by each algorithm. */
const HEX_LENGTHS: Readonly<Record<HashAlgorithm, number>> = {
  'SHA-256': 64,
  'SHA-1': 40,
  'SHA-384': 96,
  'SHA-512': 128,
};

/** Display order: the modern default first, then the rest by length. */
export const HASH_ALGORITHMS: readonly HashAlgorithmInfo[] = [
  { id: 'SHA-256', hexLength: HEX_LENGTHS['SHA-256'], labelKey: 'HASH.ALGO.SHA256' },
  { id: 'SHA-1', hexLength: HEX_LENGTHS['SHA-1'], labelKey: 'HASH.ALGO.SHA1' },
  { id: 'SHA-384', hexLength: HEX_LENGTHS['SHA-384'], labelKey: 'HASH.ALGO.SHA384' },
  { id: 'SHA-512', hexLength: HEX_LENGTHS['SHA-512'], labelKey: 'HASH.ALGO.SHA512' },
];

/**
 * Files above this size are read into memory in full, which can stall the
 * tab, so the UI warns before starting (it still allows the file).
 */
export const LARGE_FILE_WARN_BYTES = 200 * 1024 * 1024;

/** A leading `sha256:` / `sha-1 =` style label, with any surrounding spaces. */
const DIGEST_PREFIX = /^\s*sha[-_ ]?(1|256|384|512)\s*[:=]\s*/i;

/** Separators people paste between hex pairs. */
const DIGEST_SEPARATORS = /[\s:_-]+/g;

const PREFIX_ALGORITHMS: Readonly<Record<string, HashAlgorithm>> = {
  '1': 'SHA-1',
  '256': 'SHA-256',
  '384': 'SHA-384',
  '512': 'SHA-512',
};

const HEX_BYTE = '0123456789abcdef';

const OCTETS: readonly string[] = Array.from(
  { length: 256 },
  (_, byte) => (HEX_BYTE[byte >>> 4] ?? '') + (HEX_BYTE[byte & 15] ?? ''),
);

const BYTE_UNITS = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'] as const;

const ELLIPSIS = '…';

export interface FileLike {
  readonly name: string;
  readonly size: number;
  readonly type?: string;
}

/** Lowercase hex for a byte array, without separators. */
export function bytesToHex(bytes: Uint8Array): string {
  let hex = '';
  for (const byte of bytes) {
    hex += OCTETS[byte] ?? '';
  }
  return hex;
}

/**
 * Reduces a pasted digest to lowercase hex: trims, drops a `sha256:`-style
 * label, drops a `0x` prefix, then removes spaces, colons, dashes and
 * underscores. Input that is not hex comes back as whatever is left.
 */
export function normaliseDigest(input: string): string {
  return input
    .trim()
    .replace(DIGEST_PREFIX, '')
    .replace(/^0x/i, '')
    .replace(DIGEST_SEPARATORS, '')
    .toLowerCase();
}

/** True when the value is non-empty and contains only hex characters. */
export function isHexDigest(value: string): boolean {
  return /^[0-9a-f]+$/.test(value);
}

/** Hex characters an algorithm produces. */
export function hexLengthFor(algorithm: HashAlgorithm): number {
  return HEX_LENGTHS[algorithm];
}

/**
 * Identifies the algorithm behind a pasted digest.
 *
 * An explicit `sha256:`-style label wins, as long as something hex follows it,
 * because the label is the publisher's own statement. Otherwise the length of
 * the hex string decides (40 / 64 / 96 / 128). Returns `null` for anything
 * that is not a recognisable digest.
 */
export function detectAlgorithm(input: string): HashAlgorithm | null {
  const match = DIGEST_PREFIX.exec(input);
  if (match) {
    const named = PREFIX_ALGORITHMS[match[1]];
    return named && isHexDigest(normaliseDigest(input)) ? named : null;
  }

  const hex = normaliseDigest(input);
  if (!isHexDigest(hex)) {
    return null;
  }
  const found = HASH_ALGORITHMS.find((algorithm) => algorithm.hexLength === hex.length);
  return found ? found.id : null;
}

/**
 * Human-readable byte count with binary units: `1023 B`, `1 KB`, `1.5 KB`,
 * `200 MB`. Non-finite and negative values read as `0 B`.
 */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return '0 B';
  }

  const exponent = Math.min(
    Math.max(Math.floor(Math.log(bytes) / Math.log(1024)), 0),
    BYTE_UNITS.length - 1,
  );
  const value = bytes / 1024 ** exponent;
  const digits = exponent === 0 || value >= 100 ? 0 : value >= 10 ? 1 : 2;
  const rounded = value.toFixed(digits);
  const trimmed = rounded.includes('.')
    ? rounded.replace(/0+$/, '').replace(/\.$/, '')
    : rounded;

  return `${trimmed} ${BYTE_UNITS[exponent]}`;
}

/**
 * Shortens the middle of a long name so both ends stay readable:
 * `very-long-file-name…iso`. Values that already fit are returned unchanged.
 */
export function truncateMiddle(value: string, maxLength: number): string {
  if (maxLength <= 0) {
    return '';
  }
  if (value.length <= maxLength) {
    return value;
  }
  if (maxLength === 1) {
    return ELLIPSIS;
  }

  const keep = maxLength - 1;
  const head = Math.ceil(keep / 2);
  const tail = keep - head;

  return `${value.slice(0, head)}${ELLIPSIS}${value.slice(value.length - tail)}`;
}

/**
 * One line describing a file for the status area: truncated name, formatted
 * size and the MIME type when the browser reports one. Empty parts are left
 * out rather than replaced with placeholder words.
 */
export function describeFile(file: FileLike, maxNameLength = 48): string {
  const parts: string[] = [];
  const name = truncateMiddle(file.name.trim(), maxNameLength);
  if (name) {
    parts.push(name);
  }

  parts.push(formatBytes(file.size));

  const type = (file.type ?? '').trim();
  if (type) {
    parts.push(type);
  }

  return parts.join(' · ');
}
