/**
 * Pure payload builders for the QR code tool.
 *
 * Everything in this file is framework-free and dependency-free: no Angular,
 * no `qrcode`, no DOM. The scanners that read the finished code live in
 * phones and apps we cannot test against, so the escaping rules below follow
 * the published payload grammars exactly — that is the part of a QR generator
 * that quietly breaks.
 *
 * Error handling: a builder throws `QrPayloadError` when a required field is
 * missing. The component catches it and shows the message, which means an
 * incomplete form can never produce `WIFI:T:WPA;S:;P:;;` by accident.
 */

/** Every payload shape the tool can build. */
export type QrContentType =
  'url' | 'text' | 'wifi' | 'contact' | 'email' | 'sms' | 'phone';

/** Field groups that differ between content types. */
export type WifiSecurity = 'WPA' | 'WEP' | 'nopass';
export type QrErrorCorrection = 'L' | 'M' | 'Q' | 'H';

/** Values collected across all content types; each builder reads its own. */
export interface QrFormValues {
  readonly url: string;
  readonly text: string;
  readonly wifiSsid: string;
  readonly wifiPassword: string;
  readonly wifiSecurity: WifiSecurity;
  readonly wifiHidden: boolean;
  readonly contactName: string;
  readonly contactOrg: string;
  readonly contactTitle: string;
  readonly contactPhone: string;
  readonly contactEmail: string;
  readonly contactWebsite: string;
  readonly contactStreet: string;
  readonly contactUnit: string;
  readonly emailTo: string;
  readonly emailSubject: string;
  readonly emailBody: string;
  readonly smsNumber: string;
  readonly smsMessage: string;
  readonly phoneNumber: string;
}

/** Message shown to the user when a required field is empty. */
export class QrPayloadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'QrPayloadError';
  }
}

/**
 * True when the string already starts with a URI scheme.
 *
 * A bare `word:` is not enough: `localhost:3000` is a host and a port, not a
 * scheme called `localhost`. Only a `scheme://` form, a protocol-relative
 * `//host`, or one of the handful of non-hierarchical schemes a person might
 * actually type counts, so everything else gets `https://` prepended.
 */
const HIERARCHICAL_SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i;

/** Schemes that legitimately have no `//`, and must be left as typed. */
const FLAT_SCHEMES = ['mailto:', 'tel:', 'sms:', 'smsto:', 'geo:', 'bitcoin:'];

function hasScheme(value: string): boolean {
  const lower = value.toLowerCase();
  if (lower.startsWith('//')) {
    return true;
  }
  if (FLAT_SCHEMES.some((prefix) => lower.startsWith(prefix))) {
    return true;
  }
  return HIERARCHICAL_SCHEME.test(value);
}

/**
 * Characters that terminate a field in the `WIFI:` grammar, plus `\`.
 * CRLF leads the alternation so a Windows line break collapses to one space,
 * not two.
 */
const WIFI_SPECIALS = /\r\n|[\r\n\\;,:"\t]/g;

/** Characters that terminate a value in vCard 3.0, plus `\`. */
const VCARD_SPECIALS = /\r\n|[\r\n\\,;]/g;

function requireValue(value: string, message: string): string {
  const trimmed = value.trim();
  if (!trimmed) {
    throw new QrPayloadError(message);
  }
  return trimmed;
}

/**
 * Escapes one value inside a `WIFI:` payload.
 *
 * The `\ ; , : "` set is backslash-escaped per the WLAN config grammar, and a
 * literal backslash is doubled so it survives a round trip through the
 * scanner. Newlines collapse to a space because they would end the field.
 *
 * This is a single pass on purpose: escaping the specials and then the
 * backslashes (or the other way round) escapes the escape characters too, so
 * one typed `\` comes out as four.
 */
export function escapeWifiValue(value: string): string {
  return value.replace(WIFI_SPECIALS, (char) => {
    if (char === '\\') {
      return '\\\\';
    }
    return /[\r\n]/.test(char) ? ' ' : `\\${char}`;
  });
}

/**
 * Escapes one value inside a vCard 3.0 property.
 *
 * Single pass for the same reason as {@link escapeWifiValue}: a typed `\`
 * becomes exactly two, and a real line break becomes the two-character `\n`.
 */
export function escapeVCardValue(value: string): string {
  return value.replace(VCARD_SPECIALS, (char) => {
    if (char === '\\') {
      return '\\\\';
    }
    return /[\r\n]/.test(char) ? '\\n' : `\\${char}`;
  });
}

/** Adds `https://` when the user typed a bare host. */
export function normaliseUrl(value: string): string {
  const trimmed = value.trim();
  if (trimmed.startsWith('//')) {
    // Protocol-relative: give it a scheme rather than producing `https:////`.
    return `https:${trimmed}`;
  }
  return hasScheme(trimmed) ? trimmed : `https://${trimmed}`;
}

/** URL content type. Message: `QR.ERROR_URL`. */
export function buildUrlPayload(value: string): string {
  const normalised = normaliseUrl(requireValue(value, 'QR.ERROR_URL'));
  if (/^https?:\/\/$/i.test(normalised)) {
    throw new QrPayloadError('QR.ERROR_URL');
  }
  return normalised;
}

/** Text content type: encoded exactly as typed, line breaks included. */
export function buildTextPayload(value: string): string {
  return requireValue(value, 'QR.ERROR_TEXT');
}

/**
 * Wi-Fi content type: `WIFI:T:<auth>;S:<ssid>;P:<password>;H:true;;`.
 *
 * `H` is omitted entirely for a visible network — scanners treat a missing
 * `H` as false, and emitting `H:false` is the shape some older Android
 * readers mis-handle.
 */
export function buildWifiPayload(
  ssid: string,
  password: string,
  security: WifiSecurity = 'WPA',
  hidden = false,
): string {
  const safeSsid = escapeWifiValue(requireValue(ssid, 'QR.ERROR_SSID'));
  const safePassword = password ? escapeWifiValue(password) : '';
  const hiddenFlag = hidden ? 'H:true;' : '';
  return `WIFI:T:${security};S:${safeSsid};P:${safePassword};${hiddenFlag};`;
}

/**
 * Splits a typed name into vCard's `family;given` parts.
 * Accepts `Family, Given`, `Given Family` and a single-word name.
 */
function splitName(name: string): { family: string; given: string } {
  const trimmed = name.trim();
  if (trimmed.includes(',')) {
    const [family, ...rest] = trimmed.split(',');
    return { family: family.trim(), given: rest.join(',').trim() };
  }
  const words = trimmed.split(/\s+/);
  if (words.length < 2) {
    return { family: '', given: trimmed };
  }
  return { family: words[words.length - 1], given: words.slice(0, -1).join(' ') };
}

/**
 * Contact card content type: vCard 3.0 with CRLF line endings.
 *
 * Empty properties are dropped rather than emitted blank — a `TEL:` with no
 * number is what makes an address book save a broken entry.
 */
export function buildVCardPayload(values: {
  name?: string;
  organisation?: string;
  title?: string;
  phone?: string;
  email?: string;
  website?: string;
  street?: string;
  unit?: string;
}): string {
  const name = values.name?.trim() ?? '';
  const organisation = values.organisation?.trim() ?? '';
  if (!name && !organisation) {
    throw new QrPayloadError('QR.ERROR_CONTACT');
  }

  const escape = escapeVCardValue;
  const lines: string[] = ['BEGIN:VCARD', 'VERSION:3.0'];

  const { family, given } = splitName(name || organisation);
  lines.push(`N:${escape(family)};${escape(given)};;;`);
  lines.push(`FN:${escape(name || organisation)}`);

  if (organisation) {
    lines.push(`ORG:${escape(organisation)}`);
  }
  if (values.title?.trim()) {
    lines.push(`TITLE:${escape(values.title.trim())}`);
  }
  if (values.phone?.trim()) {
    lines.push(`TEL;TYPE=CELL:${escape(values.phone.trim())}`);
  }
  if (values.email?.trim()) {
    lines.push(`EMAIL;TYPE=WORK:${escape(values.email.trim())}`);
  }
  if (values.website?.trim()) {
    lines.push(`URL:${escape(normaliseUrl(values.website))}`);
  }

  const street = values.street?.trim() ?? '';
  const unit = values.unit?.trim() ?? '';
  if (street || unit) {
    const address = unit ? `${unit}, ${street}` : street;
    lines.push(`ADR;TYPE=WORK:;;${escape(address)};;;;`);
  }

  lines.push('END:VCARD');
  return lines.join('\r\n');
}

/** Email content type: `mailto:` with a percent-encoded query. */
export function buildMailtoPayload(address: string, subject = '', body = ''): string {
  const to = requireValue(address, 'QR.ERROR_EMAIL');
  const params: string[] = [];
  if (subject.trim()) {
    params.push(`subject=${encodeURIComponent(subject.trim())}`);
  }
  if (body.trim()) {
    params.push(`body=${encodeURIComponent(body)}`);
  }
  return params.length ? `mailto:${to}?${params.join('&')}` : `mailto:${to}`;
}

/**
 * SMS content type: `SMSTO:<number>:<message>`.
 *
 * The message is left unencoded: the SMSTO convention puts the raw text
 * after the first colon, and encoded text shows up as `%20` on the handset.
 */
export function buildSmsPayload(number: string, message = ''): string {
  const to = requireValue(number, 'QR.ERROR_SMS');
  return message ? `SMSTO:${to}:${message}` : `SMSTO:${to}`;
}

/** Phone content type: `tel:<number>`. */
export function buildTelPayload(number: string): string {
  return `tel:${requireValue(number, 'QR.ERROR_PHONE')}`;
}

/**
 * Builds the payload for the selected content type.
 * Throws `QrPayloadError` (message = an i18n key) when a field is missing.
 */
export function payloadFor(type: QrContentType, values: QrFormValues): string {
  switch (type) {
    case 'url':
      return buildUrlPayload(values.url);
    case 'text':
      return buildTextPayload(values.text);
    case 'wifi':
      return buildWifiPayload(
        values.wifiSsid,
        values.wifiPassword,
        values.wifiSecurity,
        values.wifiHidden,
      );
    case 'contact':
      return buildVCardPayload({
        name: values.contactName,
        organisation: values.contactOrg,
        title: values.contactTitle,
        phone: values.contactPhone,
        email: values.contactEmail,
        website: values.contactWebsite,
        street: values.contactStreet,
        unit: values.contactUnit,
      });
    case 'email':
      return buildMailtoPayload(values.emailTo, values.emailSubject, values.emailBody);
    case 'sms':
      return buildSmsPayload(values.smsNumber, values.smsMessage);
    case 'phone':
      return buildTelPayload(values.phoneNumber);
    default:
      throw new QrPayloadError('QR.ERROR_URL');
  }
}

/** Turns arbitrary text into a short, filesystem-safe fragment. */
export function slugifyFilename(value: string, fallback = ''): string {
  const slug = (value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '');
  return slug || fallback;
}

/** Short, recognisable stem per content type. */
const FILENAME_SUFFIX: Readonly<Record<QrContentType, string>> = {
  url: 'url',
  text: 'text',
  wifi: 'wifi',
  contact: 'contact',
  email: 'email',
  sms: 'sms',
  phone: 'phone',
};

/**
 * Download name derived from the content type, with a readable hint from the
 * most identifying field: `qrcode-wifi-office-guest.png`.
 */
export function downloadFilename(
  type: QrContentType,
  values: Partial<QrFormValues> = {},
  extension = 'png',
): string {
  const hintByType: Record<QrContentType, string | undefined> = {
    url: values.url,
    text: values.text,
    wifi: values.wifiSsid,
    contact: values.contactName || values.contactOrg,
    email: values.emailTo,
    sms: values.smsNumber,
    phone: values.phoneNumber,
  };

  const suffix = FILENAME_SUFFIX[type];
  const hint = slugifyFilename(hintByType[type] ?? '');
  const ext = slugifyFilename(extension, 'png');
  return hint ? `qrcode-${suffix}-${hint}.${ext}` : `qrcode-${suffix}.${ext}`;
}
