import { describe, expect, it } from 'vitest';

import {
  QrFormValues,
  QrPayloadError,
  buildMailtoPayload,
  buildSmsPayload,
  buildTelPayload,
  buildTextPayload,
  buildUrlPayload,
  buildVCardPayload,
  buildWifiPayload,
  downloadFilename,
  escapeVCardValue,
  escapeWifiValue,
  normaliseUrl,
  payloadFor,
  slugifyFilename,
} from './qrcode.utils';

/**
 * Backslash handling is asserted through character codes rather than string
 * literals: `'\\\\'` in a test is too easy to miscount, and a miscounted
 * expectation silently encodes the wrong thing into a QR code.
 */
const BS = String.fromCharCode(92);

/** Renders a string as `\ x2`-style annotation for assertion failure messages. */
function describeBackslashes(value: string): string {
  return `${value.split(BS).length - 1} backslash(es)`;
}

/** A fully-populated form, so each test can override just what it cares about. */
function formValues(overrides: Partial<QrFormValues> = {}): QrFormValues {
  return {
    url: 'https://fengtech.au',
    text: 'hello',
    wifiSsid: 'Office',
    wifiPassword: 's3cret',
    wifiSecurity: 'WPA',
    wifiHidden: false,
    contactName: 'Ada Lovelace',
    contactOrg: '',
    contactTitle: '',
    contactPhone: '',
    contactEmail: '',
    contactWebsite: '',
    contactStreet: '',
    contactUnit: '',
    emailTo: 'hello@fengtech.au',
    emailSubject: '',
    emailBody: '',
    smsNumber: '+61400000000',
    smsMessage: '',
    phoneNumber: '+61400000000',
    ...overrides,
  };
}

describe('buildUrlPayload / normaliseUrl', () => {
  it('adds https:// when the scheme is missing', () => {
    expect(buildUrlPayload('fengtech.au')).toBe('https://fengtech.au');
    expect(buildUrlPayload('www.example.com/path?q=1')).toBe(
      'https://www.example.com/path?q=1',
    );
  });

  it('still adds https:// when a bare host carries a port', () => {
    // A colon after a dotted host is a port, not a scheme.
    expect(buildUrlPayload('example.com:8080/admin')).toBe(
      'https://example.com:8080/admin',
    );
  });

  it('leaves an explicit scheme alone', () => {
    expect(buildUrlPayload('http://example.com')).toBe('http://example.com');
    expect(buildUrlPayload('HTTPS://Example.COM')).toBe('HTTPS://Example.COM');
    expect(normaliseUrl(' mailto:a@b.com ')).toBe('mailto:a@b.com');
    expect(normaliseUrl('tel:+61400000000')).toBe('tel:+61400000000');
  });

  it('rejects an empty or hostless URL', () => {
    expect(() => buildUrlPayload('   ')).toThrow(QrPayloadError);
    expect(() => buildUrlPayload('https://')).toThrow(QrPayloadError);
  });
});

describe('buildTextPayload', () => {
  it('encodes the text verbatim, line breaks included', () => {
    expect(buildTextPayload('Table 4\nWi-Fi: guest')).toBe('Table 4\nWi-Fi: guest');
    expect(buildTextPayload('  padded  ')).toBe('padded');
  });

  it('rejects empty text', () => {
    expect(() => buildTextPayload('   ')).toThrow(QrPayloadError);
  });
});

describe('escapeWifiValue', () => {
  it('backslash-escapes every character that would end a field', () => {
    expect(escapeWifiValue('a;b')).toBe('a' + BS + ';b');
    expect(escapeWifiValue('a,b')).toBe('a' + BS + ',b');
    expect(escapeWifiValue('a:b')).toBe('a' + BS + ':b');
    expect(escapeWifiValue('a"b')).toBe('a' + BS + '"b');
  });

  it('escapes the whole run when separators are adjacent', () => {
    const out = escapeWifiValue(';,:');
    // ; , : each gain one escape character, and nothing else changes.
    expect(out.split(BS).length - 1).toBe(3);
    expect(out.replace(/[\\;,:]/g, '')).toBe('');
  });

  it('doubles a literal backslash exactly once (never twice)', () => {
    const out = escapeWifiValue('a' + BS + 'b');
    expect(describeBackslashes(out)).toBe('2 backslash(es)');
    expect(out).toBe('a' + BS + BS + 'b');
    expect(out.length).toBe(4);
  });

  it('does not re-escape the escape characters it just added', () => {
    // The bug this guards: escaping ":" and then "\" turns one typed \ into
    // four. Three backslashes are correct — one escapes the colon, two are the
    // doubled input backslash.
    const out = escapeWifiValue('C:' + BS + 'share');
    expect(describeBackslashes(out)).toBe('3 backslash(es)');
    expect(out.length).toBe(10);
    expect(out).toBe('C' + BS + ':' + BS + BS + 'share');
  });

  it('collapses line breaks, which would otherwise truncate the payload', () => {
    expect(escapeWifiValue('line\r\nbreak')).toBe('line break');
    expect(escapeWifiValue('a\nb')).toBe('a b');
  });

  it('leaves ordinary characters untouched', () => {
    expect(escapeWifiValue('Office Guest 5G')).toBe('Office Guest 5G');
    expect(escapeWifiValue('pä55wörd')).toBe('pä55wörd');
  });
});

describe('buildWifiPayload', () => {
  it('emits the WIFI grammar with a trailing double semicolon', () => {
    expect(buildWifiPayload('Office', 's3cret', 'WPA')).toBe(
      'WIFI:T:WPA;S:Office;P:s3cret;;',
    );
  });

  it('supports WEP and open networks', () => {
    expect(buildWifiPayload('Cafe', 'oldpass', 'WEP')).toBe(
      'WIFI:T:WEP;S:Cafe;P:oldpass;;',
    );
    expect(buildWifiPayload('Library', '', 'nopass')).toBe(
      'WIFI:T:nopass;S:Library;P:;;',
    );
  });

  it('adds H:true only for a hidden network', () => {
    expect(buildWifiPayload('Hidden', 'pw', 'WPA', true)).toBe(
      'WIFI:T:WPA;S:Hidden;P:pw;H:true;;',
    );
    expect(buildWifiPayload('Visible', 'pw', 'WPA', false)).toBe(
      'WIFI:T:WPA;S:Visible;P:pw;;',
    );
  });

  it('escapes a semicolon in the SSID so the field cannot end early', () => {
    const payload = buildWifiPayload('Cafe;Bar', '', 'nopass');
    expect(payload).toBe('WIFI:T:nopass;S:Cafe' + BS + ';Bar;P:;;');
    // One escaped semicolon plus the four real separators.
    expect(payload.split(';').length - 1).toBe(5);
  });

  it('escapes commas, colons and quotes in the SSID', () => {
    expect(buildWifiPayload('Guest, Inc.', '', 'nopass')).toBe(
      'WIFI:T:nopass;S:Guest' + BS + ', Inc.;P:;;',
    );
    expect(buildWifiPayload('5G:Fast', '', 'nopass')).toBe(
      'WIFI:T:nopass;S:5G' + BS + ':Fast;P:;;',
    );
    expect(buildWifiPayload('"Quoted"', '', 'nopass')).toBe(
      'WIFI:T:nopass;S:' + BS + '"Quoted' + BS + '";P:;;',
    );
  });

  it('doubles a backslash in the SSID without quadrupling it', () => {
    const payload = buildWifiPayload('back' + BS + 'slash', '', 'nopass');
    expect(describeBackslashes(payload)).toBe('2 backslash(es)');
    expect(payload).toBe('WIFI:T:nopass;S:back' + BS + BS + 'slash;P:;;');
  });

  it('escapes the same characters in the password', () => {
    const payload = buildWifiPayload('Office', 'p;a,s:s"w' + BS + 'd', 'WPA');
    const expected =
      'WIFI:T:WPA;S:Office;P:p' +
      BS +
      ';a' +
      BS +
      ',s' +
      BS +
      ':s' +
      BS +
      '"w' +
      BS +
      BS +
      'd;;';
    expect(payload).toBe(expected);
    expect(describeBackslashes(payload)).toBe('6 backslash(es)');
  });

  it('leaves the controlled fields (T and H) unescaped', () => {
    const payload = buildWifiPayload('Office', 'pw', 'WPA', true);
    expect(payload.startsWith('WIFI:T:WPA;')).toBe(true);
    expect(payload).toContain(';H:true;');
  });

  it('refuses to encode a blank SSID', () => {
    expect(() => buildWifiPayload('   ', 'pw', 'WPA')).toThrow(QrPayloadError);
    expect(() => buildWifiPayload('', '', 'nopass')).toThrow(/QR\.ERROR_SSID/);
  });

  it('trims the SSID but keeps the password exactly as typed', () => {
    expect(buildWifiPayload('  Office  ', ' pw ', 'WPA')).toBe(
      'WIFI:T:WPA;S:Office;P: pw ;;',
    );
  });
});

describe('escapeVCardValue', () => {
  it('escapes commas and semicolons', () => {
    expect(escapeVCardValue('FengTech Pty Ltd, Sydney; NSW')).toBe(
      'FengTech Pty Ltd' + BS + ', Sydney' + BS + '; NSW',
    );
  });

  it('doubles a literal backslash exactly once', () => {
    const out = escapeVCardValue('a' + BS + 'b');
    expect(describeBackslashes(out)).toBe('2 backslash(es)');
    expect(out.length).toBe(4);
  });

  it('encodes real line breaks as the two-character \\n', () => {
    expect(escapeVCardValue('line1\nline2')).toBe('line1' + BS + 'nline2');
    expect(escapeVCardValue('line1\r\nline2')).toBe('line1' + BS + 'nline2');
  });

  it('leaves colons and quotes untouched — vCard does not escape them', () => {
    expect(escapeVCardValue('Level 3: Suite "B"')).toBe('Level 3: Suite "B"');
  });
});

describe('buildVCardPayload', () => {
  it('wraps the properties in BEGIN/END with CRLF line endings', () => {
    const vcard = buildVCardPayload({
      name: 'Ada Lovelace',
      organisation: 'FengTech',
      title: 'Engineer',
      phone: '+61400000000',
      email: 'ada@fengtech.au',
      website: 'fengtech.au',
    });

    const lines = vcard.split('\r\n');
    expect(lines[0]).toBe('BEGIN:VCARD');
    expect(lines[1]).toBe('VERSION:3.0');
    expect(lines[lines.length - 1]).toBe('END:VCARD');
    // Every line break is CRLF: no bare \n and no bare \r survive the join.
    expect(vcard.replace(/\r\n/g, '')).not.toMatch(/[\r\n]/);
    expect(vcard).toContain('FN:Ada Lovelace');
    expect(vcard).toContain('ORG:FengTech');
    expect(vcard).toContain('TITLE:Engineer');
    expect(vcard).toContain('TEL;TYPE=CELL:+61400000000');
    expect(vcard).toContain('EMAIL;TYPE=WORK:ada@fengtech.au');
    expect(vcard).toContain('URL:https://fengtech.au');
  });

  it('splits a "Family, Given" name into N and keeps FN readable', () => {
    const vcard = buildVCardPayload({ name: 'Lovelace, Ada' });
    expect(vcard).toContain('N:Lovelace;Ada;;;');
    expect(vcard).toContain('FN:Lovelace' + BS + ', Ada');
  });

  it('escapes commas and semicolons in every field value', () => {
    const vcard = buildVCardPayload({
      name: 'Ada Lovelace',
      organisation: 'FengTech Pty Ltd, Sydney',
      title: 'Head of R&D; Sydney',
      street: 'Level 3, 100 George St',
      unit: 'Suite 3; North',
    });

    expect(vcard).toContain('ORG:FengTech Pty Ltd' + BS + ', Sydney');
    expect(vcard).toContain('TITLE:Head of R&D' + BS + '; Sydney');
    expect(vcard).toContain(
      'ADR;TYPE=WORK:;;Suite 3' +
        BS +
        '; North' +
        BS +
        ', Level 3' +
        BS +
        ', 100 George St;;;;',
    );
  });

  it('omits blank optional properties rather than emitting empty ones', () => {
    const vcard = buildVCardPayload({ name: 'Ada Lovelace' });
    expect(vcard).not.toContain('ORG:');
    expect(vcard).not.toContain('TITLE:');
    expect(vcard).not.toContain('TEL');
    expect(vcard).not.toContain('EMAIL');
    expect(vcard).not.toContain('URL');
    expect(vcard).not.toContain('ADR');
  });

  it('accepts a single-word name and an organisation-only card', () => {
    expect(buildVCardPayload({ name: 'Cher' })).toContain('N:;Cher;;;');
    expect(buildVCardPayload({ organisation: 'FengTech' })).toContain('FN:FengTech');
  });

  it('rejects a card with neither a name nor an organisation', () => {
    expect(() => buildVCardPayload({})).toThrow(QrPayloadError);
    expect(() => buildVCardPayload({ name: '  ' })).toThrow(/QR\.ERROR_CONTACT/);
  });
});

describe('buildMailtoPayload', () => {
  it('encodes the subject and body, including & and spaces', () => {
    expect(buildMailtoPayload('hi@example.com', 'Quote & invoice', 'Hi there')).toBe(
      'mailto:hi@example.com?subject=Quote%20%26%20invoice&body=Hi%20there',
    );
  });

  it('drops an empty query string entirely', () => {
    expect(buildMailtoPayload('hi@example.com')).toBe('mailto:hi@example.com');
    expect(buildMailtoPayload('hi@example.com', '   ', '')).toBe(
      'mailto:hi@example.com',
    );
  });

  it('percent-encodes characters that would break the query', () => {
    expect(buildMailtoPayload('hi@example.com', 'Q&A=1', 'a=1&b=2')).toBe(
      'mailto:hi@example.com?subject=Q%26A%3D1&body=a%3D1%26b%3D2',
    );
  });

  it('keeps non-ASCII text readable through percent-encoding', () => {
    expect(buildMailtoPayload('hi@example.com', '你好', '')).toBe(
      'mailto:hi@example.com?subject=%E4%BD%A0%E5%A5%BD',
    );
  });

  it('rejects a blank address', () => {
    expect(() => buildMailtoPayload('  ')).toThrow(QrPayloadError);
    expect(() => buildMailtoPayload('')).toThrow(/QR\.ERROR_EMAIL/);
  });
});

describe('buildSmsPayload', () => {
  it('emits SMSTO:<number>:<message>', () => {
    expect(buildSmsPayload('+61400000000', 'Table for two')).toBe(
      'SMSTO:+61400000000:Table for two',
    );
  });

  it('keeps a colon in the message body, since only the first colon splits', () => {
    expect(buildSmsPayload('+61400000000', 'Meet at 9:30: sharp')).toBe(
      'SMSTO:+61400000000:Meet at 9:30: sharp',
    );
  });

  it('drops the trailing colon when there is no message', () => {
    expect(buildSmsPayload('+61400000000')).toBe('SMSTO:+61400000000');
    expect(buildSmsPayload('+61400000000', '')).toBe('SMSTO:+61400000000');
  });

  it('rejects a blank number', () => {
    expect(() => buildSmsPayload('   ', 'hi')).toThrow(/QR\.ERROR_SMS/);
  });
});

describe('buildTelPayload', () => {
  it('emits tel:<number>', () => {
    expect(buildTelPayload('+61400000000')).toBe('tel:+61400000000');
    expect(buildTelPayload('  02 9999 0000  ')).toBe('tel:02 9999 0000');
  });

  it('rejects a blank number', () => {
    expect(() => buildTelPayload('')).toThrow(QrPayloadError);
    expect(() => buildTelPayload(' ')).toThrow(/QR\.ERROR_PHONE/);
  });
});

describe('payloadFor', () => {
  it('routes each content type to its own builder', () => {
    expect(payloadFor('url', formValues())).toBe('https://fengtech.au');
    expect(payloadFor('text', formValues({ text: 'plain' }))).toBe('plain');
    expect(payloadFor('wifi', formValues())).toBe('WIFI:T:WPA;S:Office;P:s3cret;;');
    expect(payloadFor('contact', formValues())).toContain('BEGIN:VCARD');
    expect(payloadFor('email', formValues())).toBe('mailto:hello@fengtech.au');
    expect(payloadFor('sms', formValues())).toBe('SMSTO:+61400000000');
    expect(payloadFor('phone', formValues())).toBe('tel:+61400000000');
  });

  it('reports the specific missing field for the active type', () => {
    expect(() => payloadFor('wifi', formValues({ wifiSsid: '' }))).toThrow(
      /QR\.ERROR_SSID/,
    );
    expect(() => payloadFor('contact', formValues({ contactName: '' }))).toThrow(
      /QR\.ERROR_CONTACT/,
    );
    expect(() => payloadFor('sms', formValues({ smsNumber: '' }))).toThrow(
      /QR\.ERROR_SMS/,
    );
    expect(() => payloadFor('url', formValues({ url: '' }))).toThrow(/QR\.ERROR_URL/);
  });
});

describe('slugifyFilename', () => {
  it('produces lowercase, dash-separated, filesystem-safe fragments', () => {
    expect(slugifyFilename('Office Guest Wi-Fi')).toBe('office-guest-wi-fi');
    expect(slugifyFilename('https://fengtech.au/tools')).toBe(
      'https-fengtech-au-tools',
    );
    expect(slugifyFilename('  ...  ')).toBe('');
    expect(slugifyFilename('', 'fallback')).toBe('fallback');
  });
});

describe('downloadFilename', () => {
  it('names the file after the content type, with a hint from the field', () => {
    expect(downloadFilename('url', formValues())).toBe(
      'qrcode-url-https-fengtech-au.png',
    );
    expect(downloadFilename('wifi', formValues({ wifiSsid: 'Office Guest' }))).toBe(
      'qrcode-wifi-office-guest.png',
    );
    expect(
      downloadFilename('contact', formValues({ contactName: 'Ada Lovelace' })),
    ).toBe('qrcode-contact-ada-lovelace.png');
    expect(downloadFilename('email', formValues())).toBe(
      'qrcode-email-hello-fengtech-au.png',
    );
    expect(downloadFilename('sms', formValues())).toBe('qrcode-sms-61400000000.png');
    expect(downloadFilename('phone', formValues())).toBe(
      'qrcode-phone-61400000000.png',
    );
    expect(downloadFilename('text', formValues({ text: 'Hello World' }))).toBe(
      'qrcode-text-hello-world.png',
    );
  });

  it('falls back to the bare type name when the identifying field is empty', () => {
    expect(downloadFilename('text', formValues({ text: '' }))).toBe('qrcode-text.png');
    expect(downloadFilename('wifi', {})).toBe('qrcode-wifi.png');
    expect(downloadFilename('contact', { contactOrg: 'FengTech' })).toBe(
      'qrcode-contact-fengtech.png',
    );
  });

  it('honours the requested extension and never emits an empty stem', () => {
    expect(downloadFilename('url', formValues(), 'svg')).toBe(
      'qrcode-url-https-fengtech-au.svg',
    );
    expect(downloadFilename('url', formValues(), '')).toBe(
      'qrcode-url-https-fengtech-au.png',
    );
  });
});

describe('normaliseUrl — scheme detection (regression)', () => {
  it('gives a protocol-relative URL a scheme instead of producing https:////', () => {
    expect(normaliseUrl('//example.com/x')).toBe('https://example.com/x');
  });

  it('treats host:port as a host, not as a scheme called "localhost"', () => {
    expect(normaliseUrl('localhost:3000')).toBe('https://localhost:3000');
  });

  it('leaves real schemes and flat schemes alone', () => {
    expect(normaliseUrl('https://example.com')).toBe('https://example.com');
    expect(normaliseUrl('HTTP://example.com')).toBe('HTTP://example.com');
    expect(normaliseUrl('mailto:a@b.com')).toBe('mailto:a@b.com');
    expect(normaliseUrl('tel:0412345678')).toBe('tel:0412345678');
  });
});
