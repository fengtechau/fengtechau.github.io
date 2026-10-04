import { describe, expect, it } from 'vitest';

import {
  DEFAULT_GST_RATE,
  abnChecksum,
  acnCheckDigit,
  addGst,
  checkBusinessNumber,
  detectBusinessNumberType,
  formatAbn,
  formatAcn,
  formatAud,
  formatRate,
  isValidAbn,
  isValidAcn,
  normaliseDigits,
  parseAmount,
  parseRate,
  removeGst,
  roundCents,
} from './gst.utils';

describe('parseAmount', () => {
  it('accepts plain, currency-formatted and spaced amounts', () => {
    expect(parseAmount('100')).toBe(100);
    expect(parseAmount('$1,234.56')).toBe(1234.56);
    expect(parseAmount('  19.99 ')).toBe(19.99);
  });

  it('treats zero as a valid amount', () => {
    expect(parseAmount('0')).toBe(0);
    expect(parseAmount('$0.00')).toBe(0);
  });

  it('rejects negatives, empty input and letters', () => {
    expect(parseAmount('-5')).toBeNull();
    expect(parseAmount('')).toBeNull();
    expect(parseAmount('twelve')).toBeNull();
    expect(parseAmount('1.2.3')).toBeNull();
  });
});

describe('parseRate', () => {
  it('accepts a rate with or without a percent sign', () => {
    expect(parseRate('10')).toBe(10);
    expect(parseRate('15%')).toBe(15);
    expect(parseRate('12.5')).toBe(12.5);
  });

  it('rejects negative and implausibly large rates', () => {
    expect(parseRate('-1')).toBeNull();
    expect(parseRate('101')).toBeNull();
    expect(parseRate('')).toBeNull();
  });
});

describe('addGst', () => {
  it('adds 10% and returns a consistent breakdown', () => {
    const result = addGst(100);
    expect(result).toEqual({ exclusive: 100, gst: 10, inclusive: 110, rate: 10 });
  });

  it('honours a different rate', () => {
    expect(addGst(200, 15).gst).toBe(30);
  });

  it('keeps exclusive + gst exactly equal to inclusive on awkward amounts', () => {
    for (const amount of [19.99, 0.05, 1234.56, 7.77, 99.995]) {
      const result = addGst(amount);
      expect(roundCents(result.exclusive + result.gst)).toBe(result.inclusive);
    }
  });
});

describe('removeGst', () => {
  it('back-calculates the GST component of a 10% inclusive total', () => {
    const result = removeGst(110);
    expect(result).toEqual({ exclusive: 100, gst: 10, inclusive: 110, rate: 10 });
  });

  it('matches the divide-by-11 shortcut for a 10% inclusive amount', () => {
    const total = 253;
    expect(removeGst(total).gst).toBe(roundCents(total / 11));
  });

  it('round-trips through addGst at 10%', () => {
    for (const amount of [18.17, 19.99, 0.01, 999.99]) {
      const inclusive = addGst(amount).inclusive;
      expect(removeGst(inclusive).exclusive).toBe(amount);
    }
  });

  it('round-trips through addGst at 15%', () => {
    const inclusive = addGst(80, 15).inclusive;
    expect(removeGst(inclusive, 15).exclusive).toBe(80);
  });

  it('keeps exclusive + gst exactly equal to inclusive', () => {
    for (const total of [19.99, 0.03, 4567.89, 100]) {
      const result = removeGst(total);
      expect(roundCents(result.exclusive + result.gst)).toBe(result.inclusive);
    }
  });
});

describe('formatting', () => {
  it('formats AUD with the Australian convention', () => {
    expect(formatAud(1234.5)).toBe('$1,234.50');
    expect(formatAud(0)).toBe('$0.00');
  });

  it('formats a rate without trailing zeros', () => {
    expect(formatRate(10)).toBe('10%');
    expect(formatRate(12.5)).toBe('12.5%');
  });

  it('rounds to whole cents', () => {
    expect(roundCents(1.005)).toBe(1.01);
    expect(roundCents(1.004)).toBe(1);
  });

  it('uses 10% as the default rate', () => {
    expect(DEFAULT_GST_RATE).toBe(10);
    expect(addGst(50).rate).toBe(10);
  });
});

describe('ABN validation', () => {
  it('accepts known-good ABNs with and without spaces', () => {
    expect(isValidAbn('51824753556')).toBe(true);
    expect(isValidAbn('51 824 753 556')).toBe(true);
    expect(isValidAbn('33051775556')).toBe(true);
  });

  it('rejects a wrong check digit and a transposed pair', () => {
    expect(isValidAbn('51824753557')).toBe(false);
    expect(isValidAbn('51824753565')).toBe(false);
  });

  it('rejects wrong lengths and non-digits', () => {
    expect(isValidAbn('5182475355')).toBe(false);
    expect(isValidAbn('518247535561')).toBe(false);
    expect(isValidAbn('')).toBe(false);
    expect(abnChecksum('5182475355')).toBeNull();
  });

  it('formats an eleven-digit ABN into groups', () => {
    expect(formatAbn('51824753556')).toBe('51 824 753 556');
    expect(formatAbn('5182475355')).toBe('5182475355');
  });
});

describe('ACN validation', () => {
  it('accepts a known-good ACN', () => {
    expect(isValidAcn('004085616')).toBe(true);
    expect(isValidAcn('004 085 616')).toBe(true);
  });

  it('rejects a wrong check digit', () => {
    expect(isValidAcn('004085617')).toBe(false);
  });

  it('computes the check digit independently', () => {
    expect(acnCheckDigit('004085616')).toBe(6);
    expect(acnCheckDigit('00408561')).toBeNull();
  });

  it('formats a nine-digit ACN into groups', () => {
    expect(formatAcn('004085616')).toBe('004 085 616');
  });
});

describe('detectBusinessNumberType', () => {
  it('identifies each length', () => {
    expect(detectBusinessNumberType('51 824 753 556')).toBe('abn');
    expect(detectBusinessNumberType('004 085 616')).toBe('acn');
    expect(detectBusinessNumberType('12345')).toBe('unknown');
  });

  it('normalises away spaces, dashes and stray characters', () => {
    expect(normaliseDigits(' 51-824 753 556 ')).toBe('51824753556');
  });
});

describe('checkBusinessNumber', () => {
  it('reports a valid ABN with its formatted form', () => {
    const result = checkBusinessNumber('51824753556');
    expect(result.valid).toBe(true);
    expect(result.type).toBe('abn');
    expect(result.formatted).toBe('51 824 753 556');
    expect(result.detail).toBe(0);
  });

  it('reports the ABN checksum remainder so the failure is explainable', () => {
    const result = checkBusinessNumber('51824753557');
    expect(result.valid).toBe(false);
    expect(result.reason).toBe('checksum');
    expect(result.detail).not.toBe(0);
  });

  it('distinguishes an empty value, a wrong length and a non-numeric value', () => {
    expect(checkBusinessNumber('').reason).toBe('empty');
    expect(checkBusinessNumber('123').reason).toBe('length');
    expect(checkBusinessNumber('51A24753556').reason).toBe('nonDigit');
  });

  it('honours an explicit expected type over length detection', () => {
    const result = checkBusinessNumber('51824753556', 'acn');
    expect(result.type).toBe('acn');
    expect(result.valid).toBe(false);
    expect(result.reason).toBe('length');
  });
});

describe('roundCents — decimal midpoints (regression)', () => {
  it('rounds exact .xx5 midpoints up, not down', () => {
    // The previous implementation added Number.EPSILON, which is far below
    // the ULP at this magnitude, so 4.6% of midpoints came out a cent low.
    expect(roundCents(9.995)).toBe(10);
    expect(roundCents(2.135)).toBe(2.14);
    expect(roundCents(4.015)).toBe(4.02);
    expect(roundCents(4.975)).toBe(4.98);
    expect(roundCents(1.005)).toBe(1.01);
    expect(roundCents(19.995)).toBe(20);
  });

  it('agrees with exact decimal half-up across a sweep', () => {
    let mismatches = 0;
    for (let n = 0; n <= 200000; n++) {
      const value = n / 1000;
      const exactText = value.toFixed(3);
      if (!exactText.endsWith('5')) {
        continue;
      }
      // Half-up on the exact decimal: strip the final '5' and add a cent.
      const truncated = Number(exactText.slice(0, -1));
      const expected = Number((truncated + 0.01).toFixed(2));
      if (roundCents(value) !== expected) {
        mismatches++;
      }
    }
    expect(mismatches).toBe(0);
  });

  it('leaves non-finite and enormous values alone', () => {
    expect(roundCents(Number.POSITIVE_INFINITY)).toBe(Number.POSITIVE_INFINITY);
    expect(roundCents(Number.NaN)).toBeNaN();
    expect(roundCents(1e16)).toBe(1e16);
  });
});
