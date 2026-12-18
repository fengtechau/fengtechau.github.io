/**
 * Pure logic for the sensitive text scrubber.
 *
 * Everything here works on plain strings: no Angular, no DOM. Candidate
 * matches are collected from the original text, checked where a check digit
 * or range exists (Luhn, ABN checksum, IPv4 octets), and then the
 * highest-priority candidate wins any overlap. The scrubbed text is built
 * once from the accepted spans, so a replacement can never be matched a
 * second time and the text between matches is copied through untouched.
 *
 * This is deliberately a *first pass*: the patterns below catch common
 * written forms, not every way a person can write an identifier.
 */
import { isValidAbn } from '../gst/gst.utils';

export type RedactionCategory = 'email' | 'phone' | 'card' | 'abn' | 'ipv4';

/** Every category, in the order they are listed in the UI. */
export const REDACTION_CATEGORIES: readonly RedactionCategory[] = [
  'email',
  'phone',
  'card',
  'abn',
  'ipv4',
];

export interface RedactionOptions {
  readonly email: boolean;
  readonly phone: boolean;
  readonly card: boolean;
  readonly abn: boolean;
  readonly ipv4: boolean;
}

export const DEFAULT_REDACTION_OPTIONS: RedactionOptions = {
  email: true,
  phone: true,
  card: true,
  abn: true,
  ipv4: true,
};

/** Longest input (in UTF-16 code units) the scrubber will process in one pass. */
export const MAX_REDACT_INPUT = 100_000;

/** Placeholder stem for each category, e.g. EMAIL → [EMAIL_1]. */
export const REDACTION_TOKENS: Readonly<Record<RedactionCategory, string>> = {
  email: 'EMAIL',
  phone: 'PHONE',
  card: 'CARD',
  abn: 'ABN',
  ipv4: 'IP',
};

export type RedactionCounts = Readonly<Record<RedactionCategory, number>>;

export interface RedactionResult {
  readonly text: string;
  readonly counts: RedactionCounts;
  readonly total: number;
  /** True when the input was longer than MAX_REDACT_INPUT; nothing was changed. */
  readonly tooLong: boolean;
}

interface Candidate {
  readonly start: number;
  readonly end: number;
  readonly category: RedactionCategory;
}

interface PhonePattern {
  readonly regex: RegExp;
  readonly validate: (value: string) => boolean;
}

/**
 * Tie-break for matches that start at the same place (or overlap): the lower
 * number wins. Email is resolved before anything that could hide inside an
 * address, and card/ABN numbers beat a phone-shaped run within them.
 */
const PRIORITY: Readonly<Record<RedactionCategory, number>> = {
  email: 0,
  card: 1,
  abn: 2,
  ipv4: 3,
  phone: 4,
};

function zeroCounts(): Record<RedactionCategory, number> {
  return { email: 0, phone: 0, card: 0, abn: 0, ipv4: 0 };
}

// ---- Email ----------------------------------------------------------------

/**
 * Practical ASCII email shape. Unicode-aware lookarounds stop a match
 * starting or ending part-way through a longer word (an accented local
 * part such as `josé@example.com` is left alone rather than half-scrubbed).
 */
const EMAIL_PATTERNS: readonly RegExp[] = [
  /(?<![\p{L}\p{N}._%+-])[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}(?![\p{L}\p{N}-])/gu,
];

// ---- Phone ----------------------------------------------------------------

/**
 * One separator allowed between groups of a formatted phone number. Dots
 * only appear inside rigid group shapes, so dates such as `04.12.2026 14:30`
 * never look like a mobile number.
 */
const S = '[ \\u00a0\\u202f().\\-]';

const AU_MOBILE_NATIONAL =
  `04${S}?\\d{4}${S}?\\d{4}` + // 0412345678, 04 1234 5678, 041234 5678
  `|04\\d{2}${S}\\d{3}${S}\\d{3}` + // 0412 345 678, 0412-345-678
  `|04\\d{2}${S}\\d{6}` + // 0412 345678
  `|\\(04\\)${S}?\\d{4}${S}?\\d{4}`; // (04) 1234 5678

const AU_LANDLINE_NATIONAL =
  `0[2378]${S}?\\d{4}${S}?\\d{4}` + // 02 9876 5432, 02-9876-5432, 0298765432
  `|\\(0[2378]\\)${S}?\\d{4}${S}?\\d{4}`; // (02) 9876 5432

const AU_MOBILE_INTL =
  `4${S}?\\d{4}${S}?\\d{4}` + // +61 412345678, +61 4 1234 5678
  `|4\\d{2}${S}\\d{3}${S}\\d{3}` + // +61 412 345 678
  `|4\\d{2}${S}\\d{6}`; // +61 412 345678

const AU_LANDLINE_INTL = `[2378]${S}?\\d{4}${S}?\\d{4}`; // +61 2 9876 5432

/** The optional trunk 0 people sometimes leave in after +61: `(0)` or `0`. */
const AU_TRUNK = `(?:(?:0|\\(0\\))${S}?)?`;

const PHONE_PATTERNS: readonly PhonePattern[] = [
  // Australian mobile written locally.
  {
    regex: new RegExp(`(?<![\\d+])(?:${AU_MOBILE_NATIONAL})(?!\\d)`, 'g'),
    validate: isNationalAuPhone,
  },
  // Australian landline written locally.
  {
    regex: new RegExp(`(?<![\\d+])(?:${AU_LANDLINE_NATIONAL})(?!\\d)`, 'g'),
    validate: isNationalAuPhone,
  },
  // +61 mobile and landline: +61 412 345 678, +61 (0) 2 9876 5432, +61412345678.
  {
    regex: new RegExp(
      `(?<![\\d+])\\+61${S}?${AU_TRUNK}(?:${AU_MOBILE_INTL}|${AU_LANDLINE_INTL})(?!\\d)`,
      'g',
    ),
    validate: isAuInternationalPhone,
  },
  // +61 (04) 1234 5678 — the national leading zero kept inside brackets.
  {
    regex: new RegExp(
      `(?<![\\d+])\\+61${S}?\\(0?4\\)${S}?\\d{4}${S}?\\d{4}(?!\\d)`,
      'g',
    ),
    validate: isAuInternationalPhone,
  },
  // +61 (02) 9876 5432 — the area code kept in brackets.
  {
    regex: new RegExp(
      `(?<![\\d+])\\+61${S}?\\(0[2378]\\)${S}?\\d{4}${S}?\\d{4}(?!\\d)`,
      'g',
    ),
    validate: isAuInternationalPhone,
  },
  // Obvious international numbers: an explicit `+`, 8–15 digits in all.
  // Country code 61 is left to the stricter Australian patterns above.
  {
    regex: new RegExp(`(?<![\\w+])\\+(?!61)[1-9](?:${S}{0,2}\\d){7,14}(?!\\d)`, 'g'),
    validate: isGenericInternationalPhone,
  },
];

function isNationalAuPhone(value: string): boolean {
  const digits = digitsOf(value);
  return digits.length === 10 && (digits.startsWith('04') || /^0[2378]/.test(digits));
}

function isAuInternationalPhone(value: string): boolean {
  const digits = digitsOf(value);
  if (!digits.startsWith('61')) {
    return false;
  }
  let national = digits.slice(2);
  if (national.startsWith('0')) {
    national = national.slice(1);
  }
  // Mobile (4 + 8 digits) or landline (area digit + 8 digits).
  return national.length === 9 && /^(?:4|[2378])/.test(national);
}

function isGenericInternationalPhone(value: string): boolean {
  const digits = digitsOf(value);
  return (
    digits.length >= 8 &&
    digits.length <= 15 &&
    digits[0] !== '0' &&
    !digits.startsWith('61')
  );
}

// ---- Payment cards --------------------------------------------------------

/** A chain of digits joined by single spaces, non-breaking spaces or hyphens. */
const CARD_RUN_PATTERN = /(?<!\d)\d+(?:[ \u00a0-]\d+)*/g;
const DIGIT_GROUP_PATTERN = /\d+/g;

interface DigitGroup {
  readonly digits: string;
  readonly start: number;
  readonly end: number;
}

/**
 * Luhn check digit over a string of ASCII digits. Exported so the rule can
 * be exercised on its own and reused by callers validating typed input.
 */
export function isValidLuhn(digits: string): boolean {
  if (!/^\d+$/.test(digits)) {
    return false;
  }
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let value = digits.charCodeAt(i) - 48;
    if (double) {
      value *= 2;
      if (value > 9) {
        value -= 9;
      }
    }
    sum += value;
    double = !double;
  }
  return sum % 10 === 0;
}

/**
 * Finds card-shaped numbers inside one run of digits and separators.
 *
 * A run such as `4111 1111 1111 1111 203` can hold the tail of one number
 * and the head of another, so it is split into its digit groups. A card is
 * either one contiguous 13–19-digit group, or a span that starts at a 4- or
 * 6-digit group (4-4-4-4, 4-6-5, 4-4-4-4-3 and similar printed layouts)
 * and reaches 13–19 digits in total. From each allowed start the longest
 * Luhn-valid span wins; the scan then resumes after it, so nothing that has
 * been matched is offered again.
 */
function collectCards(text: string, into: Candidate[]): void {
  for (const run of text.matchAll(CARD_RUN_PATTERN)) {
    const runStart = run.index ?? 0;
    const groups: DigitGroup[] = [];
    for (const group of run[0].matchAll(DIGIT_GROUP_PATTERN)) {
      const start = runStart + (group.index ?? 0);
      groups.push({ digits: group[0], start, end: start + group[0].length });
    }
    collectCardsInRun(groups, into);
  }
}

function collectCardsInRun(groups: readonly DigitGroup[], into: Candidate[]): void {
  let index = 0;
  while (index < groups.length) {
    const found = findCardAt(groups, index);
    if (!found) {
      index++;
      continue;
    }
    into.push(found.candidate);
    index = found.next;
  }
}

interface FoundCard {
  readonly candidate: Candidate;
  readonly next: number;
}

function findCardAt(groups: readonly DigitGroup[], from: number): FoundCard | null {
  const first = groups[from];
  if (first.digits.length > 19) {
    return null;
  }
  let digits = '';
  let best: FoundCard | null = null;
  for (let index = from; index < groups.length; index++) {
    digits += groups[index].digits;
    if (digits.length > 19) {
      break;
    }
    if (index > from && first.digits.length !== 4 && first.digits.length !== 6) {
      break;
    }
    // A leading zero is a reference or padding, not a payment card number.
    if (digits.length < 13 || digits[0] === '0' || !isValidLuhn(digits)) {
      continue;
    }
    best = {
      candidate: { start: first.start, end: groups[index].end, category: 'card' },
      next: index + 1,
    };
  }
  return best;
}

// ---- ABN ------------------------------------------------------------------

/**
 * Eleven digits, either contiguous or in the standard 2-3-3-3 grouping.
 * The checksum behind `isValidAbn` is what separates a real ABN from any
 * other eleven-digit run.
 */
const ABN_PATTERNS: readonly RegExp[] = [
  /(?<!\d)\d{11}(?!\d)/g,
  /(?<!\d)\d{2}[ \u00a0]\d{3}[ \u00a0]\d{3}[ \u00a0]\d{3}(?!\d)/g,
];

function isAbnCandidate(value: string): boolean {
  const digits = digitsOf(value);
  return digits.length === 11 && isValidAbn(digits);
}

// ---- IPv4 -----------------------------------------------------------------

const IPV4_OCTET = '(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)';

/**
 * Four decimal octets, 0–255, without leading zeros. The lookarounds reject
 * a dotted run such as `1.2.3.4.5` or `10.0.0.1.2`, while a sentence-ending
 * full stop or a `:port` suffix is fine.
 */
const IPV4_PATTERN = new RegExp(
  `(?<!\\d)(?<!\\d\\.)(?:${IPV4_OCTET}\\.){3}${IPV4_OCTET}(?!\\d)(?!\\.\\d)`,
  'g',
);

// ---- Engine ---------------------------------------------------------------

/** Strips everything that is not an ASCII digit. */
function digitsOf(value: string): string {
  return value.replace(/\D/g, '');
}

function collect(
  text: string,
  regex: RegExp,
  category: RedactionCategory,
  validate: (value: string) => boolean,
  into: Candidate[],
): void {
  for (const match of text.matchAll(regex)) {
    const value = match[0];
    const start = match.index;
    if (start === undefined || !validate(value)) {
      continue;
    }
    into.push({ start, end: start + value.length, category });
  }
}

function compareCandidates(a: Candidate, b: Candidate): number {
  return (
    a.start - b.start ||
    PRIORITY[a.category] - PRIORITY[b.category] ||
    b.end - a.end ||
    a.category.localeCompare(b.category)
  );
}

/**
 * Greedy interval selection over start-sorted candidates: accept a candidate
 * when it overlaps nothing already accepted. Accepted intervals stay sorted
 * and disjoint, so each later check is a binary search plus two neighbours.
 */
function resolveOverlaps(sorted: readonly Candidate[]): Candidate[] {
  const accepted: Candidate[] = [];
  for (const candidate of sorted) {
    let low = 0;
    let high = accepted.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (accepted[mid].start < candidate.start) {
        low = mid + 1;
      } else {
        high = mid;
      }
    }
    const before = accepted[low - 1];
    const after = accepted[low];
    if (
      (before && before.end > candidate.start) ||
      (after && after.start < candidate.end)
    ) {
      continue;
    }
    accepted.splice(low, 0, candidate);
  }
  return accepted;
}

/**
 * Replaces every recognised identifier with a numbered placeholder.
 *
 * Matches are taken from the original text and resolved before anything is
 * replaced, so placeholders such as `[EMAIL_1]` are never re-scanned (an
 * email whose local part is digits cannot become a phone number, a card
 * cannot donate an ABN, and so on). Text outside the matched spans —
 * whitespace, punctuation, line breaks — is copied through untouched.
 *
 * @param text The text to scrub. Returned unchanged when empty, when no
 *     match is found, or when it exceeds MAX_REDACT_INPUT (`tooLong` is
 *     then true and the counts are all zero).
 * @param options Categories to replace; omitted categories default to on.
 */
export function redactText(
  text: string,
  options: Partial<RedactionOptions> = {},
): RedactionResult {
  const counts = zeroCounts();
  if (!text) {
    return { text, counts, total: 0, tooLong: false };
  }
  if (text.length > MAX_REDACT_INPUT) {
    return { text, counts, total: 0, tooLong: true };
  }

  const enabled: RedactionOptions = {
    email: options.email ?? DEFAULT_REDACTION_OPTIONS.email,
    phone: options.phone ?? DEFAULT_REDACTION_OPTIONS.phone,
    card: options.card ?? DEFAULT_REDACTION_OPTIONS.card,
    abn: options.abn ?? DEFAULT_REDACTION_OPTIONS.abn,
    ipv4: options.ipv4 ?? DEFAULT_REDACTION_OPTIONS.ipv4,
  };

  const found: Candidate[] = [];
  if (enabled.email) {
    for (const regex of EMAIL_PATTERNS) {
      collect(text, regex, 'email', () => true, found);
    }
  }
  if (enabled.card) {
    collectCards(text, found);
  }
  if (enabled.abn) {
    for (const regex of ABN_PATTERNS) {
      collect(text, regex, 'abn', isAbnCandidate, found);
    }
  }
  if (enabled.ipv4) {
    collect(text, IPV4_PATTERN, 'ipv4', () => true, found);
  }
  if (enabled.phone) {
    for (const { regex, validate } of PHONE_PATTERNS) {
      collect(text, regex, 'phone', validate, found);
    }
  }

  if (found.length === 0) {
    return { text, counts, total: 0, tooLong: false };
  }

  found.sort(compareCandidates);
  const accepted = resolveOverlaps(found);

  let scrubbed = '';
  let cursor = 0;
  for (const candidate of accepted) {
    const number = ++counts[candidate.category];
    scrubbed +=
      text.slice(cursor, candidate.start) +
      `[${REDACTION_TOKENS[candidate.category]}_${number}]`;
    cursor = candidate.end;
  }
  scrubbed += text.slice(cursor);

  return { text: scrubbed, counts, total: accepted.length, tooLong: false };
}
