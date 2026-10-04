/**
 * Pure logic for the GST & ABN calculator.
 *
 * Kept free of Angular and DOM imports so every rule below — the GST maths,
 * the ABN and ACN check digits — can be unit tested directly.
 */

/** Australia's GST rate. Other jurisdictions use 15, so the rate is adjustable. */
export const DEFAULT_GST_RATE = 10;

/** A rate above this is almost certainly a typo. */
export const MAX_GST_RATE = 100;

const ABN_WEIGHTS = [10, 1, 3, 5, 7, 9, 11, 13, 15, 17, 19] as const;
const ACN_WEIGHTS = [8, 7, 6, 5, 4, 3, 2, 1] as const;

export type BusinessNumberType = 'abn' | 'acn' | 'unknown';

export interface GstBreakdown {
  /** Amount before GST. */
  readonly exclusive: number;
  /** The GST component. */
  readonly gst: number;
  /** Amount including GST. */
  readonly inclusive: number;
  readonly rate: number;
}

export interface BusinessNumberResult {
  readonly type: BusinessNumberType;
  readonly normalised: string;
  readonly formatted: string;
  readonly valid: boolean;
  /** Which rule failed, for a message that says more than "invalid". */
  readonly reason: 'length' | 'nonDigit' | 'checksum' | 'empty';
  /** The checksum remainder (ABN: mod 89; ACN: computed check digit). */
  readonly detail: number | null;
}

/**
 * Parses a user-typed money amount. Tolerates a currency symbol, thousands
 * separators and surrounding whitespace; rejects anything else so the caller
 * can show a real message instead of a silent `NaN`.
 */
export function parseAmount(input: string): number | null {
  const cleaned = input.replace(/[$,\s]/g, '');
  if (!cleaned) {
    return null;
  }
  if (!/^\d*\.?\d+$/.test(cleaned)) {
    return null;
  }
  const value = Number(cleaned);
  return Number.isFinite(value) ? value : null;
}

/** Parses a GST rate as a percentage (0–MAX_GST_RATE). */
export function parseRate(input: string): number | null {
  const cleaned = input.replace(/[%\s]/g, '');
  if (!cleaned) {
    return null;
  }
  if (!/^\d*\.?\d+$/.test(cleaned)) {
    return null;
  }
  const value = Number(cleaned);
  if (!Number.isFinite(value) || value < 0 || value > MAX_GST_RATE) {
    return null;
  }
  return value;
}

/**
 * Rounds to whole cents, half away from zero on exact midpoints.
 *
 * The obvious `Math.round(value * 100) / 100` is wrong for values such as
 * 9.995, whose binary representation is a hair below the midpoint, and adding
 * `Number.EPSILON` does not help because it is far smaller than the ULP at
 * that magnitude. Shifting through exponential notation rounds the decimal
 * the way an invoice does.
 */
export function roundCents(value: number): number {
  if (!Number.isFinite(value) || Math.abs(value) >= 1e15) {
    return value;
  }
  return Number(`${Math.round(Number(`${value}e2`))}e-2`);
}

/** Adds GST to a GST-exclusive amount. */
export function addGst(amount: number, rate: number = DEFAULT_GST_RATE): GstBreakdown {
  const exclusive = roundCents(amount);
  const gst = roundCents((exclusive * rate) / 100);
  return {
    exclusive,
    gst,
    inclusive: roundCents(exclusive + gst),
    rate,
  };
}

/**
 * Back-calculates the GST out of a GST-inclusive amount.
 *
 * `gst` is derived from the rounded exclusive amount so the three figures
 * always add up exactly — the alternative (rounding GST first) can leave a
 * one-cent gap that makes an invoice look wrong.
 */
export function removeGst(
  total: number,
  rate: number = DEFAULT_GST_RATE,
): GstBreakdown {
  const inclusive = roundCents(total);
  const divisor = 1 + rate / 100;
  const exclusive = roundCents(inclusive / divisor);
  return {
    exclusive,
    gst: roundCents(inclusive - exclusive),
    inclusive,
    rate,
  };
}

/** Formats a number as Australian dollars. */
export function formatAud(value: number): string {
  return new Intl.NumberFormat('en-AU', {
    style: 'currency',
    currency: 'AUD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value);
}

/** Formats the rate without trailing zeros: 10, not 10.00. */
export function formatRate(rate: number): string {
  return `${Number.parseFloat(rate.toFixed(3))}%`;
}

/** Strips everything that is not a digit. */
export function normaliseDigits(input: string): string {
  return input.replace(/\D/g, '');
}

/** `51824753556` → `51 824 753 556`. Anything else is returned as-is. */
export function formatAbn(input: string): string {
  const digits = normaliseDigits(input);
  if (digits.length !== 11) {
    return digits;
  }
  return `${digits.slice(0, 2)} ${digits.slice(2, 5)} ${digits.slice(5, 8)} ${digits.slice(8)}`;
}

/** `004085616` → `004 085 616`. Anything else is returned as-is. */
export function formatAcn(input: string): string {
  const digits = normaliseDigits(input);
  if (digits.length !== 9) {
    return digits;
  }
  return `${digits.slice(0, 3)} ${digits.slice(3, 6)} ${digits.slice(6)}`;
}

/**
 * ABN checksum: subtract 1 from the first digit, multiply the eleven digits
 * by `ABN_WEIGHTS`, and the total must be divisible by 89.
 *
 * Returns `null` when the input is not exactly eleven digits.
 */
export function abnChecksum(input: string): number | null {
  const digits = normaliseDigits(input);
  if (digits.length !== 11) {
    return null;
  }
  let sum = 0;
  for (let i = 0; i < ABN_WEIGHTS.length; i++) {
    const digit = Number(digits[i]);
    sum += (i === 0 ? digit - 1 : digit) * ABN_WEIGHTS[i];
  }
  return sum % 89;
}

/**
 * ACN check digit: the first eight digits weighted by `ACN_WEIGHTS`, then
 * the check digit is `(10 - (sum mod 10)) mod 10`.
 *
 * Returns `null` when the input is not exactly nine digits.
 */
export function acnCheckDigit(input: string): number | null {
  const digits = normaliseDigits(input);
  if (digits.length !== 9) {
    return null;
  }
  let sum = 0;
  for (let i = 0; i < ACN_WEIGHTS.length; i++) {
    sum += Number(digits[i]) * ACN_WEIGHTS[i];
  }
  return (10 - (sum % 10)) % 10;
}

export function isValidAbn(input: string): boolean {
  return abnChecksum(input) === 0;
}

export function isValidAcn(input: string): boolean {
  const digits = normaliseDigits(input);
  if (digits.length !== 9) {
    return false;
  }
  return acnCheckDigit(digits) === Number(digits[8]);
}

/** Guesses which kind of number was pasted, purely from its digit count. */
export function detectBusinessNumberType(input: string): BusinessNumberType {
  const digits = normaliseDigits(input);
  if (digits.length === 11) {
    return 'abn';
  }
  if (digits.length === 9) {
    return 'acn';
  }
  return 'unknown';
}

/**
 * Full validation result for a pasted ABN or ACN, including *why* it failed
 * so the UI can be specific rather than just red.
 */
export function checkBusinessNumber(
  input: string,
  expected?: BusinessNumberType,
): BusinessNumberResult {
  const trimmed = input.trim();
  const digits = normaliseDigits(trimmed);
  const type =
    expected && expected !== 'unknown' ? expected : detectBusinessNumberType(trimmed);
  const formatted =
    type === 'abn' ? formatAbn(digits) : type === 'acn' ? formatAcn(digits) : digits;

  const base = { type, normalised: digits, formatted, detail: null } as const;
  const expectedLength = type === 'abn' ? 11 : 9;

  if (!digits) {
    return { ...base, valid: false, reason: 'empty' };
  }

  // Spaces are fine; anything else that is not a digit means the visitor
  // pasted the wrong thing entirely.
  if (trimmed.replace(/[\s-]/g, '') !== digits) {
    return { ...base, valid: false, reason: 'nonDigit' };
  }

  if (digits.length !== expectedLength) {
    return { ...base, valid: false, reason: 'length' };
  }

  if (type === 'abn') {
    const remainder = abnChecksum(digits);
    return {
      ...base,
      valid: remainder === 0,
      reason: 'checksum',
      detail: remainder,
    };
  }

  const checkDigit = acnCheckDigit(digits);
  return {
    ...base,
    valid: checkDigit === Number(digits[8]),
    reason: 'checksum',
    detail: checkDigit,
  };
}
