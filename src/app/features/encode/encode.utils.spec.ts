import { describe, expect, it } from 'vitest';

import {
  CLAIM_NAMES,
  ENCODE_ERROR,
  EncodeError,
  base64ToUtf8,
  decodeJwt,
  describeJwtClaims,
  formatUnixSeconds,
  fromBase64Url,
  hexDecode,
  hexEncode,
  htmlDecode,
  htmlEncode,
  parseJwt,
  toBase64Url,
  urlDecode,
  urlEncode,
  utf8ToBase64,
} from './encode.utils';

/** Captures the EncodeError a call throws, failing the test if it returns. */
function failure(run: () => unknown): EncodeError {
  try {
    run();
  } catch (error) {
    if (error instanceof EncodeError) {
      return error;
    }
    throw error;
  }
  throw new Error('expected the call to throw an EncodeError');
}

// ------------------------------------------------------------
// Base64
// ------------------------------------------------------------

describe('utf8ToBase64 / base64ToUtf8', () => {
  it('round-trips plain ASCII', () => {
    expect(utf8ToBase64('Hello, world!')).toBe('SGVsbG8sIHdvcmxkIQ==');
    expect(base64ToUtf8('SGVsbG8sIHdvcmxkIQ==')).toBe('Hello, world!');
  });

  it('round-trips emoji without corrupting the surrogate pair', () => {
    const encoded = utf8ToBase64('😀');
    expect(encoded).toBe('8J+YgA==');
    expect(base64ToUtf8(encoded)).toBe('😀');
  });

  it('round-trips Chinese text', () => {
    const text = '你好，世界';
    const encoded = utf8ToBase64(text);
    expect(encoded).toBe('5L2g5aW977yM5LiW55WM');
    expect(base64ToUtf8(encoded)).toBe(text);
  });

  it('round-trips mixed emoji, CJK and ASCII', () => {
    const text = 'A1 中文 🎉 voilà';
    expect(base64ToUtf8(utf8ToBase64(text))).toBe(text);
  });

  it('round-trips the empty string', () => {
    expect(utf8ToBase64('')).toBe('');
    expect(base64ToUtf8('')).toBe('');
  });

  it('encodes each UTF-8 byte length correctly for multi-byte input', () => {
    // 4 bytes for an emoji, 3 bytes per CJK character, 3 base64 chars per 2 bytes.
    expect(utf8ToBase64('😀')).toBe('8J+YgA==');
    expect(utf8ToBase64('😀')).toHaveLength(8);
    expect(utf8ToBase64('中文')).toBe('5Lit5paH');
  });

  it('omits padding on request', () => {
    expect(utf8ToBase64('Hello, world!', { omitPadding: true })).toBe(
      'SGVsbG8sIHdvcmxkIQ',
    );
  });

  it('accepts unpadded and padded input when decoding', () => {
    expect(base64ToUtf8('SGVsbG8sIHdvcmxkIQ')).toBe('Hello, world!');
    expect(base64ToUtf8('SGVsbG8sIHdvcmxkIQ==')).toBe('Hello, world!');
  });

  it('ignores whitespace and line breaks inside the payload', () => {
    expect(base64ToUtf8('SGVsbG8s\nIHdvcmxk\nIQ==')).toBe('Hello, world!');
  });

  it('swaps the URL-unsafe characters when asked', () => {
    // "÷ï¾" is six UTF-8 bytes; the final group encodes as "+", which becomes
    // "-" for the URL-safe alphabet.
    expect(utf8ToBase64('\u00f7\u00ef\u00be')).toBe('w7fDr8K+');
    expect(utf8ToBase64('\u00f7\u00ef\u00be', { urlSafe: true })).toBe('w7fDr8K-');
    expect(
      utf8ToBase64('\u00f7\u00ef\u00be', { urlSafe: true, omitPadding: true }),
    ).toBe('w7fDr8K-');
  });

  it('rejects a single character that cannot form a byte', () => {
    const error = failure(() => base64ToUtf8('S'));
    expect(error.messageKey).toBe(ENCODE_ERROR.BASE64_INVALID);
    expect(error.detail?.key).toBe('ENCODE.DETAIL.BASE64_LENGTH');
  });

  it('accepts padding that fits the data length', () => {
    expect(base64ToUtf8('SGVsbG8=')).toBe('Hello');
    expect(base64ToUtf8('SGVsbG8sIHdvcmxkIQ==')).toBe('Hello, world!');
  });

  it('rejects padding that cannot fit the data length', () => {
    expect(failure(() => base64ToUtf8('SGVsbG8==')).messageKey).toBe(
      ENCODE_ERROR.BASE64_PADDING,
    );
    expect(failure(() => base64ToUtf8('SGVsbG8===')).messageKey).toBe(
      ENCODE_ERROR.BASE64_PADDING,
    );
    expect(failure(() => base64ToUtf8('SGVsbG8=SGVsbG8=')).messageKey).toBe(
      ENCODE_ERROR.BASE64_INVALID,
    );
  });

  it('rejects characters outside the alphabet', () => {
    expect(failure(() => base64ToUtf8('SGVsbG8!')).messageKey).toBe(
      ENCODE_ERROR.BASE64_INVALID,
    );
    expect(failure(() => base64ToUtf8('SGVsbG8!')).detail?.params?.['count']).toBe(1);
    expect(failure(() => base64ToUtf8('SGVsbG8=SGVsbG8=')).detail?.key).toBe(
      'ENCODE.DETAIL.BASE64_PAD_POSITION',
    );
  });

  it('rejects bytes that are not valid UTF-8', () => {
    expect(failure(() => base64ToUtf8('//79')).messageKey).toBe(
      ENCODE_ERROR.BASE64_INVALID,
    );
  });
});

describe('toBase64Url / fromBase64Url', () => {
  it('swaps the URL-unsafe characters and drops padding', () => {
    expect(toBase64Url('a+b/cz==')).toBe('a-b_cz');
    expect(toBase64Url('SGVsbG8=')).toBe('SGVsbG8');
  });

  it('restores standard Base64 characters and padding', () => {
    expect(fromBase64Url('a-b_cz')).toBe('a+b/cz==');
    expect(fromBase64Url('SGVsbG8')).toBe('SGVsbG8=');
    expect(fromBase64Url('SGVsbG8s')).toBe('SGVsbG8s');
  });

  it('round-trips', () => {
    const standard = utf8ToBase64('你好 😀');
    expect(fromBase64Url(toBase64Url(standard))).toBe(standard);
  });

  it('restores the padding a short segment needs', () => {
    expect(fromBase64Url('SGVsbG')).toBe('SGVsbG==');
    expect(fromBase64Url('SGVsbG8')).toBe('SGVsbG8=');
    expect(fromBase64Url('SGVsbG8s')).toBe('SGVsbG8s');
  });

  it('rejects a segment that cannot be padded into a quartet', () => {
    expect(failure(() => fromBase64Url('SGVsbG8ta')).messageKey).toBe(
      ENCODE_ERROR.BASE64_PADDING,
    );
  });
});

// ------------------------------------------------------------
// URL
// ------------------------------------------------------------

const SAMPLE_URL = 'https://example.com/search?q=a&b=c/d';

describe('urlEncode / urlDecode', () => {
  it('component mode escapes the reserved characters', () => {
    const encoded = urlEncode(SAMPLE_URL, 'component');
    expect(encoded).not.toContain('?');
    expect(encoded).not.toContain('&');
    expect(encoded).not.toContain('=');
    expect(encoded).not.toContain('/');
    expect(encoded).toContain('%3F');
    expect(encoded).toContain('%26');
    expect(encoded).toContain('%3D');
    expect(encoded).toContain('%2F');
  });

  it('full mode keeps the URL structure intact', () => {
    const encoded = urlEncode(SAMPLE_URL, 'full');
    expect(encoded).toBe(SAMPLE_URL);
    expect(encoded).toContain('?');
    expect(encoded).toContain('&');
    expect(encoded).toContain('/');
  });

  it('shows a real difference between the two modes', () => {
    expect(urlEncode(SAMPLE_URL, 'component')).not.toBe(urlEncode(SAMPLE_URL, 'full'));
  });

  it('full mode still escapes characters that are illegal in a URL', () => {
    expect(urlEncode('a b', 'full')).toBe('a%20b');
  });

  it('decodes input produced by either mode', () => {
    expect(urlDecode(urlEncode(SAMPLE_URL, 'component'))).toBe(SAMPLE_URL);
    expect(urlDecode(urlEncode(SAMPLE_URL, 'full'))).toBe(SAMPLE_URL);
  });

  it('decodes a query string, treating + as a space when asked', () => {
    expect(urlDecode('hello+world', true)).toBe('hello world');
    expect(urlDecode('hello+world')).toBe('hello+world');
    expect(urlDecode('%E4%BD%A0%E5%A5%BD')).toBe('你好');
  });

  it('reports a truncated percent escape', () => {
    expect(failure(() => urlDecode('abc%2')).messageKey).toBe(ENCODE_ERROR.URL_INVALID);
  });

  it('reports percent bytes that are not valid UTF-8', () => {
    expect(failure(() => urlDecode('%FF')).messageKey).toBe(ENCODE_ERROR.URL_INVALID);
  });
});

// ------------------------------------------------------------
// HTML
// ------------------------------------------------------------

describe('htmlEncode / htmlDecode', () => {
  it('encodes all five characters', () => {
    expect(htmlEncode(`& < > " '`)).toBe('&amp; &lt; &gt; &quot; &#39;');
  });

  it('encodes the ampersand first so entities are not double-encoded', () => {
    expect(htmlEncode('<a href="x&y">')).toBe('&lt;a href=&quot;x&amp;y&quot;&gt;');
  });

  it('round-trips text containing markup', () => {
    const text = `<p class="lead">Tom & Jerry's</p>`;
    expect(htmlDecode(htmlEncode(text))).toBe(text);
  });

  it('decodes the five named entities', () => {
    expect(htmlDecode('&amp; &lt; &gt; &quot; &#39; &apos;')).toBe(`& < > " ' '`);
    expect(htmlDecode('&AMP; &LT;')).toBe('& <');
    expect(htmlDecode('&nbsp;')).toBe('\u00a0');
  });

  it('decodes numeric decimal and hex references', () => {
    expect(htmlDecode('&#39;&#x27;')).toBe("''");
    expect(htmlDecode('&#65;&#x42;')).toBe('AB');
    expect(htmlDecode('&#x1F600;')).toBe('😀');
  });

  it('decodes &amp;lt; in a single pass, leaving the literal text', () => {
    expect(htmlDecode('&amp;lt;')).toBe('&lt;');
    expect(htmlDecode('&amp;amp;')).toBe('&amp;');
  });

  it('leaves unknown entities untouched', () => {
    expect(htmlDecode('&notanentity; &#xZZ;')).toBe('&notanentity; &#xZZ;');
  });

  it('rejects a numeric reference outside the Unicode range', () => {
    const error = failure(() => htmlDecode('&#x110000;'));
    expect(error.messageKey).toBe(ENCODE_ERROR.HTML_ENTITY_INVALID);
    expect(error.detail?.params?.['value']).toBe('&#1114112;');
  });

  it('rejects a numeric reference that lands on a surrogate', () => {
    expect(failure(() => htmlDecode('&#55296;')).messageKey).toBe(
      ENCODE_ERROR.HTML_ENTITY_INVALID,
    );
  });
});

// ------------------------------------------------------------
// Hex
// ------------------------------------------------------------

describe('hexEncode / hexDecode', () => {
  it('encodes UTF-8 bytes as lower-case hex', () => {
    expect(hexEncode('Hi')).toBe('4869');
    expect(hexEncode('中文')).toBe('e4b8ade69687');
    expect(hexEncode('😀')).toBe('f09f9880');
  });

  it('separates bytes with a space when asked', () => {
    expect(hexEncode('Hi', true)).toBe('48 69');
    expect(hexEncode('中文', true)).toBe('e4 b8 ad e6 96 87');
  });

  it('round-trips with and without spaces', () => {
    expect(hexDecode(hexEncode('FengTech 😀'))).toBe('FengTech 😀');
    expect(hexDecode(hexEncode('FengTech 😀', true))).toBe('FengTech 😀');
  });

  it('accepts 0x prefixes, mixed case and stray whitespace', () => {
    expect(hexDecode('48 69')).toBe('Hi');
    expect(hexDecode('0x48 0x69')).toBe('Hi');
    expect(hexDecode('0X48,0X69')).toBe('Hi');
    expect(hexDecode('4869')).toBe('Hi');
    expect(hexDecode('4 8 6 9')).toBe('Hi');
    expect(hexDecode('E4B8ADE69687')).toBe('中文');
  });

  it('treats blank input as an empty result', () => {
    expect(hexDecode('')).toBe('');
    expect(hexDecode('   ')).toBe('');
  });

  it('rejects an odd number of digits', () => {
    expect(failure(() => hexDecode('486')).messageKey).toBe(ENCODE_ERROR.HEX_INVALID);
    expect(failure(() => hexDecode('48 6')).messageKey).toBe(ENCODE_ERROR.HEX_INVALID);
  });

  it('rejects non-hex characters', () => {
    const error = failure(() => hexDecode('48zz'));
    expect(error.messageKey).toBe(ENCODE_ERROR.HEX_INVALID);
    expect(error.detail?.params?.['count']).toBe(2);
  });

  it('rejects hex that is not valid UTF-8', () => {
    expect(failure(() => hexDecode('ff')).messageKey).toBe(ENCODE_ERROR.HEX_INVALID);
  });
});

// ------------------------------------------------------------
// JWT
// ------------------------------------------------------------

const JWT_HEADER = { alg: 'HS256', typ: 'JWT' };
const JWT_PAYLOAD = {
  iss: 'https://issuer.example.com',
  sub: 'user-42',
  aud: ['api://one', 'api://two'],
  // Expired, issued in the past, already valid.
  exp: 1_700_000_000,
  iat: 1_600_000_000,
  nbf: 1_650_000_000,
  jti: 'abc-123',
  role: 'admin',
};

const JWT_SEGMENTS = [
  toBase64Url(utf8ToBase64(JSON.stringify(JWT_HEADER))),
  toBase64Url(utf8ToBase64(JSON.stringify(JWT_PAYLOAD))),
];
const JWT_TOKEN = `${JWT_SEGMENTS[0]}.${JWT_SEGMENTS[1]}.c2lnbmF0dXJl`;

describe('parseJwt', () => {
  it('splits a signed token into its three segments', () => {
    const parts = parseJwt(JWT_TOKEN);
    expect(parts.headerSegment).toBe(JWT_SEGMENTS[0]);
    expect(parts.payloadSegment).toBe(JWT_SEGMENTS[1]);
    expect(parts.signatureSegment).toBe('c2lnbmF0dXJl');
    expect(parts.hasSignature).toBe(true);
    expect(parts.signingInput).toBe(`${JWT_SEGMENTS[0]}.${JWT_SEGMENTS[1]}`);
  });

  it('accepts an unsecured two-segment token', () => {
    const parts = parseJwt(`${JWT_SEGMENTS[0]}.${JWT_SEGMENTS[1]}`);
    expect(parts.hasSignature).toBe(false);
    expect(parts.signatureSegment).toBe('');
  });

  it('trims surrounding whitespace', () => {
    expect(parseJwt(`  ${JWT_TOKEN}\n`).signatureSegment).toBe('c2lnbmF0dXJl');
  });

  it('rejects an empty token', () => {
    expect(failure(() => parseJwt('   ')).messageKey).toBe(ENCODE_ERROR.JWT_STRUCTURE);
  });

  it('rejects the wrong number of segments', () => {
    const error = failure(() => parseJwt('only-one-part'));
    expect(error.messageKey).toBe(ENCODE_ERROR.JWT_STRUCTURE);
    expect(error.detail?.params?.['count']).toBe(1);
    expect(failure(() => parseJwt('a.b.c.d')).detail?.params?.['count']).toBe(4);
  });

  it('rejects a blank header or payload segment', () => {
    expect(failure(() => parseJwt('.payload.sig')).messageKey).toBe(
      ENCODE_ERROR.JWT_STRUCTURE,
    );
  });
});

describe('decodeJwt / describeJwtClaims', () => {
  const decoded = decodeJwt(JWT_TOKEN);

  it('decodes the header and payload JSON objects', () => {
    expect(decoded.header).toEqual(JWT_HEADER);
    expect(decoded.payload['role']).toBe('admin');
    expect(decoded.segmentCount).toBe(3);
    expect(decoded.hasSignature).toBe(true);
    expect(decoded.signatureSegment).toBe('c2lnbmF0dXJl');
  });

  it('reports an unsigned token as two segments', () => {
    expect(decodeJwt(`${JWT_SEGMENTS[0]}.${JWT_SEGMENTS[1]}`).segmentCount).toBe(2);
  });

  it('fails on a segment that is not Base64URL JSON', () => {
    const error = failure(() => decodeJwt('not-json.@@@.sig'));
    expect(error.messageKey).toBe(ENCODE_ERROR.JWT_SEGMENT);
    expect(error.detail?.params?.['label']).toBe('header');
  });

  it('fails when a segment is valid Base64 but not JSON', () => {
    const segment = toBase64Url(utf8ToBase64('plain text'));
    expect(failure(() => decodeJwt(`${segment}.${JWT_SEGMENTS[1]}`)).messageKey).toBe(
      ENCODE_ERROR.JWT_JSON,
    );
  });

  it('fails when a segment decodes to a JSON array', () => {
    const segment = toBase64Url(utf8ToBase64('[1,2,3]'));
    expect(failure(() => decodeJwt(`${segment}.${JWT_SEGMENTS[1]}`)).messageKey).toBe(
      ENCODE_ERROR.JWT_JSON,
    );
  });

  it('describes every standard claim, including absent ones', () => {
    const claims = describeJwtClaims({}, { nowSeconds: 1_750_000_000 });
    expect(claims.map((claim) => claim.name)).toEqual([...CLAIM_NAMES]);
    expect(claims.every((claim) => claim.status === 'missing')).toBe(true);
  });

  it('marks a past exp as expired and future claims as not yet valid', () => {
    const claims = describeJwtClaims(JWT_PAYLOAD, {
      nowSeconds: 1_750_000_000,
      locale: 'en-AU',
    });
    const byName = new Map(claims.map((claim) => [claim.name, claim]));

    expect(byName.get('exp')?.status).toBe('expired');
    expect(byName.get('iat')?.status).toBe('valid');
    expect(byName.get('nbf')?.status).toBe('valid');
    expect(byName.get('iss')?.value).toEqual({
      kind: 'text',
      text: 'https://issuer.example.com',
    });
    expect(byName.get('aud')?.value).toEqual({
      kind: 'list',
      items: ['api://one', 'api://two'],
    });
    expect(byName.get('jti')?.value).toEqual({ kind: 'text', text: 'abc-123' });
  });

  it('marks a future nbf as not yet valid and accepts numeric strings', () => {
    const claims = describeJwtClaims(
      { nbf: '1800000000', exp: '1800000000' },
      { nowSeconds: 1_750_000_000 },
    );
    const byName = new Map(claims.map((claim) => [claim.name, claim]));
    expect(byName.get('nbf')?.status).toBe('not-yet');
    expect(byName.get('exp')?.status).toBe('valid');
  });

  it('flags an unparseable time claim as invalid rather than guessing', () => {
    const claims = describeJwtClaims({ exp: 'soon' }, { nowSeconds: 1_750_000_000 });
    expect(claims.find((claim) => claim.name === 'exp')?.status).toBe('invalid');
  });

  it('renders the claims as readable local timestamps', () => {
    const claims = describeJwtClaims({ exp: 1_800_000_000 }, { locale: 'en-AU' });
    const formatted = claims.find((claim) => claim.name === 'exp')?.formatted ?? '';
    expect(formatted).not.toBe('');
    expect(formatted).toContain('2027');
    expect(formatUnixSeconds(1_800_000_000, 'en-AU')).toBe(formatted);
  });
});
