/**
 * Pure, browser-and-Angular-free logic behind the Encoder & Decoder tool.
 *
 * Every decode helper either returns a value or throws an {@link EncodeError}
 * carrying an i18n message key — never a silently empty string. The component
 * is then responsible only for turning `messageKey` into a sentence.
 *
 * Base64 goes through `TextEncoder` / `TextDecoder` rather than
 * `btoa(unescape(encodeURIComponent(…)))`, so emoji, CJK text and any other
 * non-Latin-1 input survive both directions. `btoa` is still used for the
 * final byte→alphabet step, which is exactly what it is good at.
 */

// ============================================================
// Failure model
// ============================================================

/**
 * i18n keys the component maps to a sentence. They live here, next to the
 * code that raises them, so the mapping can be asserted in tests.
 */
export const ENCODE_ERROR = {
  BASE64_INVALID: 'ENCODE.ERROR.BASE64_INVALID',
  BASE64_PADDING: 'ENCODE.ERROR.BASE64_PADDING',
  HEX_INVALID: 'ENCODE.ERROR.HEX_INVALID',
  URL_INVALID: 'ENCODE.ERROR.URL_INVALID',
  HTML_ENTITY_INVALID: 'ENCODE.ERROR.HTML_ENTITY_INVALID',
  JWT_STRUCTURE: 'ENCODE.ERROR.JWT_STRUCTURE',
  JWT_SEGMENT: 'ENCODE.ERROR.JWT_SEGMENT',
  JWT_JSON: 'ENCODE.ERROR.JWT_JSON',
} as const;

export type EncodeErrorKey = (typeof ENCODE_ERROR)[keyof typeof ENCODE_ERROR];

/**
 * A second, concrete sentence appended to the headline message. `key` is
 * translated; `params` fill its placeholders.
 */
export interface EncodeErrorDetail {
  readonly key: string;
  readonly params?: Readonly<Record<string, string | number>>;
}

/**
 * The single failure type thrown by this module.
 *
 * `messageKey` is translated by the component; `detail` carries the evidence
 * ("3 characters are not part of the alphabet") so the tool can explain
 * *why* the input was rejected.
 */
export class EncodeError extends Error {
  constructor(
    readonly messageKey: EncodeErrorKey,
    readonly detail?: EncodeErrorDetail,
  ) {
    super(messageKey);
    this.name = 'EncodeError';
  }
}

function fail(key: EncodeErrorKey, detail?: EncodeErrorDetail): never {
  throw new EncodeError(key, detail);
}

// ============================================================
// Base64
// ============================================================

export interface Base64Options {
  /** `-`/`_` instead of `+`/`/`, per RFC 4648 §5. */
  readonly urlSafe?: boolean;
  /** Drop the trailing `=` characters. */
  readonly omitPadding?: boolean;
}

/** Encodes raw bytes with the chosen alphabet. */
function bytesToBase64(bytes: Uint8Array, options: Base64Options = {}): string {
  let binary = '';
  const CHUNK = 0x8000;
  for (let index = 0; index < bytes.length; index += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(index, index + CHUNK));
  }

  let out = btoa(binary);
  if (options.urlSafe) {
    out = out.replace(/\+/g, '-').replace(/\//g, '_');
  }
  if (options.omitPadding) {
    out = out.replace(/=+$/, '');
  }
  return out;
}

/**
 * Structural validation of Base64 input, performed once the shape is known.
 *
 * `unpadded` holds the data characters with `=` stripped and the URL-safe
 * alphabet normalised; `padding` is how many `=` characters followed them.
 * `atob` is lenient — it happily ignores a truncated or over-padded final
 * group — so the shape is checked here and a malformed string is reported
 * instead of quietly losing bytes.
 */
function assertBase64Body(unpadded: string, padding: number): void {
  // A group is four characters carrying at most two `=` padding marks. When
  // padding is present, data length plus padding must fill a whole quartet.
  // Unpadded input is accepted too, so a raw Base64URL segment still works.
  if (padding > 2 || (padding > 0 && (unpadded.length + padding) % 4 !== 0)) {
    fail(ENCODE_ERROR.BASE64_PADDING, { key: 'ENCODE.DETAIL.BASE64_PADDING' });
  }

  // Data characters only: one left over cannot become a whole byte. This is
  // exactly what `atob` would quietly drop if it were not caught here.
  if (unpadded.length % 4 === 1) {
    fail(ENCODE_ERROR.BASE64_INVALID, { key: 'ENCODE.DETAIL.BASE64_LENGTH' });
  }
}

/** Decodes Base64 (standard or URL-safe, padded or not) back to raw bytes. */
function base64ToBytes(input: string): Uint8Array {
  // Whitespace inside a pasted block is a line-wrapping artefact, not data.
  const compact = input.replace(/\s+/g, '');

  // Name the offending characters instead of letting `atob` throw a bare
  // InvalidCharacterError with no useful explanation.
  const invalid = compact.replace(/[A-Za-z0-9+/_=-]/g, '');
  if (invalid.length > 0) {
    fail(ENCODE_ERROR.BASE64_INVALID, {
      key: 'ENCODE.DETAIL.BASE64_CHARS',
      params: { count: invalid.length },
    });
  }

  // Trailing `=` is padding; anything before it is data.
  let padding = 0;
  while (padding < compact.length && compact[compact.length - 1 - padding] === '=') {
    padding++;
  }
  const data = compact.slice(0, compact.length - padding);
  const unpadded = data.replace(/-/g, '+').replace(/_/g, '/');

  // `=` may only ever appear as trailing padding.
  if (data.includes('=')) {
    fail(ENCODE_ERROR.BASE64_INVALID, { key: 'ENCODE.DETAIL.BASE64_PAD_POSITION' });
  }

  assertBase64Body(unpadded, padding);

  let binary: string;
  try {
    binary = atob(unpadded + '='.repeat(padding));
  } catch {
    fail(ENCODE_ERROR.BASE64_INVALID, {
      key: 'ENCODE.DETAIL.BASE64_CHARS',
      params: { count: 1 },
    });
  }

  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) {
    bytes[index] = binary.charCodeAt(index) & 0xff;
  }
  return bytes;
}

/** UTF-8 text → Base64. Emoji and CJK text are encoded correctly. */
export function utf8ToBase64(text: string, options: Base64Options = {}): string {
  return bytesToBase64(new TextEncoder().encode(text), options);
}

/** Base64 → UTF-8 text. Throws {@link EncodeError} on malformed input. */
export function base64ToUtf8(input: string): string {
  const bytes = base64ToBytes(input);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    fail(ENCODE_ERROR.BASE64_INVALID, { key: 'ENCODE.DETAIL.BASE64_UTF8' });
  }
}

/** Standard Base64 → Base64URL (`+`→`-`, `/`→`_`, padding dropped). */
export function toBase64Url(value: string): string {
  return value.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Base64URL → standard Base64 (padding restored). */
export function fromBase64Url(value: string): string {
  const standard = value.replace(/-/g, '+').replace(/_/g, '/');
  const remainder = standard.length % 4;
  if (remainder === 1) {
    fail(ENCODE_ERROR.BASE64_PADDING, { key: 'ENCODE.DETAIL.BASE64_LENGTH' });
  }
  return remainder === 0 ? standard : standard + '='.repeat(4 - remainder);
}

// ============================================================
// URL / percent encoding
// ============================================================

export type UrlMode = 'component' | 'full';

/**
 * Percent-encodes text. `component` escapes reserved characters such as
 * `?`, `&`, `=` and `/`; `full` leaves them alone because it assumes a
 * complete URL is being passed through.
 */
export function urlEncode(value: string, mode: UrlMode = 'component'): string {
  try {
    return mode === 'full' ? encodeURI(value) : encodeURIComponent(value);
  } catch {
    // A lone surrogate (a truncated emoji, or half a code point) makes
    // `encodeURIComponent` throw a bare `URIError`. Surface it through the
    // module's own failure model so the UI can explain it.
    fail(ENCODE_ERROR.URL_INVALID, { key: 'ENCODE.DETAIL.URL_SURROGATE' });
  }
}

/**
 * Percent-decodes text. Accepts input produced by either encode mode —
 * `decodeURIComponent` is a superset of `decodeURI`.
 *
 * @param plusAsSpace treat `+` as an encoded space, as in a query string.
 */
export function urlDecode(value: string, plusAsSpace = false): string {
  const source = plusAsSpace ? value.replace(/\+/g, ' ') : value;
  if (/%(?![0-9A-Fa-f]{2})/.test(source)) {
    fail(ENCODE_ERROR.URL_INVALID, { key: 'ENCODE.DETAIL.URL_PERCENT' });
  }

  try {
    return decodeURIComponent(source);
  } catch {
    fail(ENCODE_ERROR.URL_INVALID, { key: 'ENCODE.DETAIL.URL_BYTES' });
  }
}

// ============================================================
// HTML entities
// ============================================================

const NAMED_ENCODE: readonly (readonly [RegExp, string])[] = [
  [/&/g, '&amp;'],
  [/</g, '&lt;'],
  [/>/g, '&gt;'],
  [/"/g, '&quot;'],
  [/'/g, '&#39;'],
];

/** Encodes the five characters, with `&` first so nothing is double-encoded. */
export function htmlEncode(value: string): string {
  return NAMED_ENCODE.reduce(
    (out, [pattern, entity]) => out.replace(pattern, entity),
    value,
  );
}

const NAMED_DECODE: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: '\u00a0',
};

const ENTITY_PATTERN = /&(?:#([0-9]+)|#[xX]([0-9A-Fa-f]+)|([A-Za-z][A-Za-z0-9]*));/g;

function codePointToString(codePoint: number): string {
  const isSurrogate = codePoint >= 0xd800 && codePoint <= 0xdfff;
  if (codePoint > 0x10ffff || isSurrogate) {
    fail(ENCODE_ERROR.HTML_ENTITY_INVALID, {
      key: 'ENCODE.DETAIL.HTML_RANGE',
      params: { value: `&#${codePoint};` },
    });
  }
  return String.fromCodePoint(codePoint);
}

/**
 * Decodes `& < > " '` plus numeric decimal (`&#39;`) and numeric hex
 * (`&#x27;`) references in a **single pass**.
 *
 * One pass matters: `&amp;lt;` means the literal five characters `&lt;`, so
 * a repeated "decode until stable" loop would wrongly turn it into `<`.
 *
 * Unknown entities are left untouched rather than guessed at, and the five
 * handled names are accepted case-insensitively because HTML5 does.
 */
export function htmlDecode(value: string): string {
  return value.replace(
    ENTITY_PATTERN,
    (match: string, decimal: string, hex: string, name: string) => {
      if (decimal) {
        return codePointToString(Number.parseInt(decimal, 10));
      }
      if (hex) {
        return codePointToString(Number.parseInt(hex, 16));
      }

      const mapped = NAMED_DECODE[name.toLowerCase()];
      if (mapped === undefined) {
        return match;
      }
      return mapped;
    },
  );
}

// ============================================================
// Hex
// ============================================================

/** UTF-8 bytes as hex, optionally space-separated, lower-case by default. */
export function hexEncode(
  value: string,
  spaceBetween = false,
  upperCase = false,
): string {
  const parts: string[] = [];
  for (const byte of new TextEncoder().encode(value)) {
    const part = byte.toString(16).padStart(2, '0');
    parts.push(upperCase ? part.toUpperCase() : part);
  }
  return parts.join(spaceBetween ? ' ' : '');
}

/**
 * Hex → UTF-8 text. Accepts `0x` prefixes, optional whitespace, commas and
 * mixed case. An odd number of digits or a non-hex character is an error,
 * not a truncated result.
 */
export function hexDecode(value: string): string {
  const stripped = value
    .replace(/0[xX](?=[0-9A-Fa-f])/g, '')
    .replace(/[\s,]+/g, '')
    .replace(/^0[xX]/, '');

  if (stripped === '') {
    return '';
  }
  if (stripped.length % 2 !== 0) {
    fail(ENCODE_ERROR.HEX_INVALID, { key: 'ENCODE.DETAIL.HEX_ODD' });
  }

  const bad = stripped.replace(/[0-9A-Fa-f]/g, '');
  if (bad.length > 0) {
    fail(ENCODE_ERROR.HEX_INVALID, {
      key: 'ENCODE.DETAIL.HEX_CHARS',
      params: { count: bad.length },
    });
  }

  const bytes = new Uint8Array(stripped.length / 2);
  for (let index = 0; index < bytes.length; index++) {
    bytes[index] = Number.parseInt(stripped.slice(index * 2, index * 2 + 2), 16);
  }

  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    fail(ENCODE_ERROR.HEX_INVALID, { key: 'ENCODE.DETAIL.HEX_UTF8' });
  }
}

// ============================================================
// JWT
// ============================================================

export interface JwtParts {
  /** `header.payload` — the signed portion of the token. */
  readonly signingInput: string;
  /** Base64URL header segment, exactly as it appeared. */
  readonly headerSegment: string;
  /** Base64URL payload segment, exactly as it appeared. */
  readonly payloadSegment: string;
  /** Signature segment, or `''` for an unsigned (`alg: none`) token. */
  readonly signatureSegment: string;
  /** Whether a non-empty signature segment was present. */
  readonly hasSignature: boolean;
}

/**
 * Splits a JWT into its segments. This does **not** validate the signature
 * and cannot: verification needs the issuer's key.
 */
export function parseJwt(token: string): JwtParts {
  const trimmed = token.trim();
  if (trimmed === '') {
    fail(ENCODE_ERROR.JWT_STRUCTURE, { key: 'ENCODE.DETAIL.JWT_EMPTY' });
  }

  const segments = trimmed.split('.');
  if (segments.length !== 2 && segments.length !== 3) {
    fail(ENCODE_ERROR.JWT_STRUCTURE, {
      key: 'ENCODE.DETAIL.JWT_SEGMENTS',
      params: { count: segments.length },
    });
  }

  const [headerSegment = '', payloadSegment = '', signatureSegment = ''] = segments;
  if (headerSegment === '' || payloadSegment === '') {
    fail(ENCODE_ERROR.JWT_STRUCTURE, { key: 'ENCODE.DETAIL.JWT_BLANK' });
  }

  return {
    signingInput: `${headerSegment}.${payloadSegment}`,
    headerSegment,
    payloadSegment,
    signatureSegment,
    hasSignature: signatureSegment !== '',
  };
}

export type JsonValue =
  string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

export interface DecodedJwt {
  readonly header: Record<string, JsonValue>;
  readonly payload: Record<string, JsonValue>;
  /** 2 or 3 — the number of segments present in the pasted token. */
  readonly segmentCount: number;
  readonly hasSignature: boolean;
  readonly signingInput: string;
  readonly signatureSegment: string;
}

/** One Base64URL JSON segment → a plain JSON object. */
function decodeJwtSegment(segment: string, label: string): Record<string, JsonValue> {
  let json: string;
  try {
    json = base64ToUtf8(fromBase64Url(segment));
  } catch {
    fail(ENCODE_ERROR.JWT_SEGMENT, {
      key: 'ENCODE.DETAIL.JWT_SEGMENT_DATA',
      params: { label },
    });
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    fail(ENCODE_ERROR.JWT_JSON, {
      key: 'ENCODE.DETAIL.JWT_SEGMENT_JSON',
      params: { label },
    });
  }

  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    fail(ENCODE_ERROR.JWT_JSON, {
      key: 'ENCODE.DETAIL.JWT_SEGMENT_OBJECT',
      params: { label },
    });
  }

  return parsed as Record<string, JsonValue>;
}

/**
 * Decodes both JSON segments of a token. The result is data, not trust:
 * nothing here proves the token was issued by anyone.
 */
export function decodeJwt(token: string): DecodedJwt {
  const parts = parseJwt(token);
  return {
    header: decodeJwtSegment(parts.headerSegment, 'header'),
    payload: decodeJwtSegment(parts.payloadSegment, 'payload'),
    segmentCount: parts.hasSignature ? 3 : 2,
    hasSignature: parts.hasSignature,
    signingInput: parts.signingInput,
    signatureSegment: parts.signatureSegment,
  };
}

export type ClaimName = 'iss' | 'sub' | 'aud' | 'exp' | 'iat' | 'nbf' | 'jti';

/** The claims the table shows, in reading order. */
export const CLAIM_NAMES: readonly ClaimName[] = [
  'iss',
  'sub',
  'aud',
  'exp',
  'iat',
  'nbf',
  'jti',
];

export type ClaimStatus = 'missing' | 'valid' | 'expired' | 'not-yet' | 'invalid';

export type ClaimValue =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'list'; readonly items: readonly string[] }
  | { readonly kind: 'time'; readonly seconds: number }
  | { readonly kind: 'none' };

export interface ClaimDescriptor {
  readonly name: ClaimName;
  readonly value: ClaimValue;
  /** Unix seconds rendered in the reader's locale, or `''`. */
  readonly formatted: string;
  readonly status: ClaimStatus;
}

export interface ClaimContext {
  /** Unix seconds; defaults to now. Injectable so tests stay deterministic. */
  readonly nowSeconds?: number;
  /** BCP-47 tag used for the readable timestamp. */
  readonly locale?: string;
}

function toNumericDate(value: JsonValue | undefined): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return null;
}

/** Local, human-readable rendering of a Unix-seconds timestamp. */
export function formatUnixSeconds(seconds: number, locale = 'en-AU'): string {
  if (!Number.isFinite(seconds)) {
    return '';
  }
  const date = new Date(seconds * 1000);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  try {
    return new Intl.DateTimeFormat(locale, {
      dateStyle: 'medium',
      timeStyle: 'medium',
    }).format(date);
  } catch {
    return date.toISOString();
  }
}

function timeClaim(
  name: ClaimName,
  value: JsonValue,
  context: Required<ClaimContext>,
): ClaimDescriptor {
  const seconds = toNumericDate(value);
  if (seconds === null) {
    return { name, value: { kind: 'none' }, formatted: '', status: 'invalid' };
  }

  const claim: ClaimDescriptor = {
    name,
    value: { kind: 'time', seconds },
    formatted: formatUnixSeconds(seconds, context.locale),
    status: 'valid',
  };

  if (name === 'exp' && seconds <= context.nowSeconds) {
    return { ...claim, status: 'expired' };
  }
  if (name === 'nbf' && seconds > context.nowSeconds) {
    return { ...claim, status: 'not-yet' };
  }
  return claim;
}

/**
 * Turns a decoded payload into the claim rows the table renders: a readable
 * local timestamp plus Valid / Expired / Not yet valid for the time claims.
 * A claim the token does not carry is still listed, marked as unset.
 */
export function describeJwtClaims(
  payload: Readonly<Record<string, JsonValue>>,
  context: ClaimContext = {},
): readonly ClaimDescriptor[] {
  const resolved: Required<ClaimContext> = {
    nowSeconds: context.nowSeconds ?? Math.floor(Date.now() / 1000),
    locale: context.locale ?? 'en-AU',
  };

  return CLAIM_NAMES.map((name): ClaimDescriptor => {
    const value = payload[name];
    if (value === undefined || value === null) {
      return { name, value: { kind: 'none' }, formatted: '', status: 'missing' };
    }

    switch (name) {
      case 'exp':
      case 'iat':
      case 'nbf':
        return timeClaim(name, value, resolved);
      case 'aud':
        return Array.isArray(value)
          ? {
              name,
              value: { kind: 'list', items: value.map((item) => String(item)) },
              formatted: '',
              status: 'valid',
            }
          : {
              name,
              value: { kind: 'text', text: String(value) },
              formatted: '',
              status: 'valid',
            };
      default:
        return {
          name,
          value: {
            kind: 'text',
            text: typeof value === 'string' ? value : JSON.stringify(value),
          },
          formatted: '',
          status: 'valid',
        };
    }
  });
}
