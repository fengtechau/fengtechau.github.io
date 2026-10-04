import { describe, expect, it } from 'vitest';

import {
  CHARSET_IDS,
  DEFAULT_PASSWORD_LENGTH,
  DIGITS,
  LOWER,
  LOOK_ALIKE_CHARS,
  MAX_BATCH,
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  PASSPHRASE_WORDS,
  PIN_DIGITS,
  SEPARATOR_CHARS,
  SYMBOLS,
  UPPER,
  availablePassphraseWords,
  buildPinPool,
  buildPool,
  charsetPool,
  clampBatchSize,
  clampPasswordLength,
  clampPinLength,
  countValidPins,
  cryptoRng,
  entropyBits,
  entropyBitsFor,
  generateBatch,
  generatePassphrase,
  generatePassword,
  generatePin,
  hasSequentialRun,
  isSelectionUsable,
  NUMBER_SUFFIX_ENTROPY_BITS,
  passphraseEntropyBits,
  passwordEntropyBits,
  pick,
  pinEntropyBits,
  randomInt,
  shuffle,
  strengthLabelKey,
  strengthLevel,
  type CharsetSelection,
  type PassphraseOptions,
  type PasswordOptions,
  type PinOptions,
  type Rng,
} from './password.utils';

// ------------------------------------------------------------
// Test doubles and helpers
// ------------------------------------------------------------

/** Deterministic `Rng` cycling through a fixed list of raw offsets. */
function seeded(offsets: readonly number[]): Rng {
  let cursor = 0;
  return (max) => {
    const raw = offsets[cursor % offsets.length];
    cursor += 1;
    return raw % max;
  };
}

/** A small linear congruential source: repeatable, but evenly spread. */
function lcg(seed: number): Rng {
  let state = (seed * 2654435761) % 2147483647;
  if (state <= 0) {
    state += 2147483646;
  }
  return (max) => {
    state = (state * 48271) % 2147483647;
    return state % max;
  };
}

const alwaysZero = seeded([0]);

/** 26 lower + 26 upper + 10 digits + 24 symbols. */
const ALL_CHARSET_SIZE = 86;

const LOWER_ONLY: CharsetSelection = {
  lower: true,
  upper: false,
  digits: false,
  symbols: false,
};
const DIGITS_ONLY: CharsetSelection = {
  lower: false,
  upper: false,
  digits: true,
  symbols: false,
};
const ALL_SETS: CharsetSelection = {
  lower: true,
  upper: true,
  digits: true,
  symbols: true,
};
const NO_SETS: CharsetSelection = {
  lower: false,
  upper: false,
  digits: false,
  symbols: false,
};

function passwordOptions(overrides: Partial<PasswordOptions> = {}): PasswordOptions {
  return {
    length: 20,
    sets: ALL_SETS,
    excludeLookAlikes: false,
    guaranteeEachSet: true,
    ...overrides,
  };
}

/** The same sixteen run patterns the `no sequences` option forbids. */
const SEQUENTIAL_RUNS =
  /012|123|234|345|456|567|678|789|987|876|765|654|543|432|321|210/;

/** Independent reference: enumerate every PIN and test it directly. */
function bruteForcePinCount(
  length: number,
  noRepeats: boolean,
  noSequences: boolean,
): number {
  let count = 0;
  const total = 10 ** length;
  for (let n = 0; n < total; n++) {
    const value = String(n).padStart(length, '0');
    if (noSequences && SEQUENTIAL_RUNS.test(value)) {
      continue;
    }
    if (noRepeats && new Set(value).size !== value.length) {
      continue;
    }
    count += 1;
  }
  return count;
}

// ------------------------------------------------------------
// Pools
// ------------------------------------------------------------

describe('buildPool', () => {
  it('uses the documented size for every class combination', () => {
    expect(buildPool({ lower: true }, false)).toHaveLength(LOWER.length);
    expect(buildPool({ upper: true }, false)).toHaveLength(UPPER.length);
    expect(buildPool({ digits: true }, false)).toHaveLength(DIGITS.length);
    expect(buildPool({ symbols: true }, false)).toHaveLength(SYMBOLS.length);
    expect(buildPool({ lower: true, upper: true }, false)).toHaveLength(52);
    expect(buildPool({ lower: true, digits: true }, false)).toHaveLength(36);
    expect(buildPool({ upper: true, digits: true }, false)).toHaveLength(36);
    expect(buildPool({ digits: true, symbols: true }, false)).toHaveLength(34);
    expect(buildPool({ lower: true, symbols: true }, false)).toHaveLength(50);
    // 26 lower + 26 upper + 10 digits + 24 symbols
    expect(buildPool(ALL_SETS, false)).toHaveLength(86);
    expect(ALL_CHARSET_SIZE).toBe(86);
  });

  it('is duplicate-free for the union of every class', () => {
    const pool = buildPool(ALL_SETS, false);
    expect(new Set(pool).size).toBe(pool.length);
  });

  it('drops exactly the ten look-alike glyphs when asked', () => {
    const plain = buildPool(ALL_SETS, false);
    const filtered = buildPool(ALL_SETS, true);
    const removed = [...plain].filter((char) => !filtered.includes(char));

    // Digits contribute 0 and 1, uppercase O and I, lowercase o and l; the
    // pipe and the two quote pairs are not in any class to begin with.
    expect(LOOK_ALIKE_CHARS).toHaveLength(10);
    expect(removed).toHaveLength(6);
    expect(removed.sort().join('')).toBe('01IOlo'.split('').sort().join(''));
    expect(filtered).toHaveLength(86 - 6);
  });

  it('never offers a look-alike in a filtered class', () => {
    const lookAlikes = '0Oo1lI|`\'"';
    for (const id of CHARSET_IDS) {
      for (const char of charsetPool(id, true)) {
        expect(lookAlikes.includes(char)).toBe(false);
      }
    }
  });

  it('returns nothing when no class is selected', () => {
    expect(buildPool({}, false)).toBe('');
    expect(isSelectionUsable({}, false)).toBe(false);
    expect(isSelectionUsable({ digits: true }, true)).toBe(true);
    expect(charsetPool('digits', true)).toBe('23456789');
  });

  it('exposes the ten PIN digits', () => {
    expect(buildPinPool()).toBe(PIN_DIGITS);
    expect(buildPinPool()).toHaveLength(10);
  });
});

// ------------------------------------------------------------
// The word list
// ------------------------------------------------------------

describe('passphrase word list', () => {
  it('holds at least 400 distinct lowercase words of 3 to 7 letters', () => {
    expect(PASSPHRASE_WORDS.length).toBeGreaterThanOrEqual(400);
    expect(new Set(PASSPHRASE_WORDS).size).toBe(PASSPHRASE_WORDS.length);
    for (const word of PASSPHRASE_WORDS) {
      expect(word).toMatch(/^[a-z]{3,7}$/);
    }
  });

  it('can cap the list by word length', () => {
    const short = availablePassphraseWords(4);
    expect(short.length).toBeGreaterThan(0);
    expect(short.length).toBeLessThan(PASSPHRASE_WORDS.length);
    expect(short.every((word) => word.length <= 4)).toBe(true);
  });

  it('refuses to build a phrase when the cap empties the list', () => {
    expect(availablePassphraseWords(2)).toHaveLength(0);
    expect(() =>
      generatePassphrase(
        { words: 3, separator: 'hyphen', appendNumber: false, maxLength: 2 },
        alwaysZero,
      ),
    ).toThrow();
  });
});

// ------------------------------------------------------------
// Randomness helpers
// ------------------------------------------------------------

describe('randomInt and pick', () => {
  it('rejects a range that cannot produce a value', () => {
    expect(() => randomInt(alwaysZero, 0)).toThrow(RangeError);
    expect(() => randomInt(alwaysZero, -3)).toThrow(RangeError);
    expect(() => pick(alwaysZero, [])).toThrow();
  });

  it('rejects a source that returns outside the range', () => {
    expect(() => randomInt(() => 5, 3)).toThrow(RangeError);
    expect(() => randomInt(() => -1, 3)).toThrow(RangeError);
  });

  it('stays inside the range for a crypto-backed source', () => {
    const rng = cryptoRng();
    for (let i = 0; i < 200; i++) {
      const value = rng(88);
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(88);
    }
    expect(rng(1)).toBe(0);
  });

  it('shuffles a copy without losing or inventing elements', () => {
    const source = ['a', 'b', 'c', 'd'];
    const shuffled = shuffle(seeded([3, 1, 0]), source);
    expect(shuffled).toHaveLength(source.length);
    expect([...shuffled].sort()).toEqual([...source].sort());
    expect(source).toEqual(['a', 'b', 'c', 'd']);
  });
});

// ------------------------------------------------------------
// Password generation
// ------------------------------------------------------------

describe('generatePassword', () => {
  it('honours the requested length, and clamps out-of-range requests', () => {
    expect(generatePassword(passwordOptions({ length: 24 }), alwaysZero)).toHaveLength(
      24,
    );
    expect(generatePassword(passwordOptions({ length: 3 }), alwaysZero)).toHaveLength(
      3,
    );
    expect(generatePassword(passwordOptions({ length: 500 }), alwaysZero)).toHaveLength(
      MAX_PASSWORD_LENGTH,
    );
    expect(clampPasswordLength(0)).toBe(MIN_PASSWORD_LENGTH);
    expect(clampPasswordLength(Number.NaN)).toBe(DEFAULT_PASSWORD_LENGTH);
  });

  it('draws from the pool that matches the selection', () => {
    const digitsOnly = generatePassword(
      passwordOptions({ length: 30, sets: DIGITS_ONLY }),
      alwaysZero,
    );
    expect(digitsOnly).toMatch(/^[0-9]+$/);

    const lowerOnly = generatePassword(
      passwordOptions({ length: 30, sets: LOWER_ONLY }),
      alwaysZero,
    );
    expect(lowerOnly).toMatch(/^[a-z]+$/);
  });

  it('keeps look-alikes out of the output', () => {
    const value = generatePassword(
      passwordOptions({ length: 128, excludeLookAlikes: true }),
      seeded([7, 13, 29, 3]),
    );
    for (const char of '0Oo1lI|`\'"') {
      expect(value.includes(char)).toBe(false);
    }
  });

  it('guarantees one character from every selected class, run after run', () => {
    let runs = 0;
    for (let seed = 0; seed < 60; seed++) {
      const value = generatePassword(
        passwordOptions({ length: 8 }),
        seeded([seed, seed * 3 + 1, seed * 7 + 2, seed * 11 + 5, seed * 13 + 9]),
      );
      expect(value).toHaveLength(8);
      expect(value).toMatch(/[a-z]/);
      expect(value).toMatch(/[A-Z]/);
      expect(value).toMatch(/[0-9]/);
      expect(value).toMatch(/[^A-Za-z0-9]/);
      runs += 1;
    }
    expect(runs).toBe(60);
  });

  it('falls back to lowercase instead of ever producing an empty pool', () => {
    const value = generatePassword(
      passwordOptions({ length: 12, sets: NO_SETS }),
      seeded([4, 8, 15, 16]),
    );
    expect(value).toHaveLength(12);
    expect(value).toMatch(/^[a-z]+$/);
    expect(buildPool({}, false)).toBe('');
  });
});

// ------------------------------------------------------------
// Passphrase generation
// ------------------------------------------------------------

describe('generatePassphrase', () => {
  it('joins the requested number of words with the chosen separator', () => {
    const value = generatePassphrase(
      { words: 4, separator: 'dot', appendNumber: false },
      alwaysZero,
    );
    const words = value.split('.');
    expect(words).toHaveLength(4);
    expect(words[0]).toBe(PASSPHRASE_WORDS[0]);
    expect(words[3]).toBe(PASSPHRASE_WORDS[0]);
  });

  it('runs the words together for the "none" separator', () => {
    const value = generatePassphrase(
      { words: 3, separator: 'none', appendNumber: false },
      alwaysZero,
    );
    expect(SEPARATOR_CHARS.none).toBe('');
    expect(value).toBe(PASSPHRASE_WORDS[0].repeat(3));
    expect(value).toHaveLength(PASSPHRASE_WORDS[0].length * 3);
  });

  it('appends a two-digit number when asked', () => {
    const value = generatePassphrase(
      { words: 3, separator: 'hyphen', appendNumber: true },
      alwaysZero,
    );
    expect(value.endsWith('-10')).toBe(true);
    expect(value.split('-')).toHaveLength(4);
  });

  it('is deterministic for a fixed source', () => {
    const options: PassphraseOptions = {
      words: 5,
      separator: 'space',
      appendNumber: true,
    };
    expect(generatePassphrase(options, seeded([1, 2, 3, 4, 5, 6]))).toBe(
      generatePassphrase(options, seeded([1, 2, 3, 4, 5, 6])),
    );

    const expected =
      Array.from({ length: 5 }, () => PASSPHRASE_WORDS[0]).join(' ') + ' 10';
    expect(generatePassphrase(options, alwaysZero)).toBe(expected);
  });

  it('always returns words from the built-in list', () => {
    const allowed = new Set(PASSPHRASE_WORDS);
    for (let seed = 0; seed < 25; seed++) {
      const value = generatePassphrase(
        { words: 6, separator: 'underscore', appendNumber: true },
        seeded([seed, seed * 5 + 2, seed * 9 + 4]),
      );
      const parts = value.split('_');
      const number = Number(parts.at(-1));
      for (const word of parts.slice(0, 6)) {
        expect(allowed.has(word)).toBe(true);
      }
      expect(number).toBeGreaterThanOrEqual(10);
      expect(number).toBeLessThanOrEqual(99);
    }
  });
});

// ------------------------------------------------------------
// PIN generation
// ------------------------------------------------------------

describe('generatePin', () => {
  it('produces the requested number of digits', () => {
    const value = generatePin(
      { length: 8, noRepeats: false, noSequences: false },
      seeded([1, 2, 3, 4, 5, 6, 7, 8]),
    );
    expect(value).toHaveLength(8);
    expect(value).toMatch(/^[0-9]{8}$/);
  });

  it('never repeats a digit when no-repeats is on', () => {
    // With an identity-ordered shuffle the smallest digit that still leaves a
    // valid completion wins. Starting at 0 strands the walk (0,1,2… would
    // repeat), so it begins at 1 instead.
    const value = generatePin(
      { length: 10, noRepeats: true, noSequences: false },
      alwaysZero,
    );
    expect(value).toBe('1234567890');
    expect(new Set(value).size).toBe(10);
  });

  it('clamps a PIN length into 4–12', () => {
    expect(clampPinLength(2)).toBe(4);
    expect(clampPinLength(500)).toBe(12);
    expect(clampPinLength(Number.NaN)).toBe(6);
  });

  it('blocks the digit that would complete a sequential run', () => {
    // With an identity-ordered shuffle the smallest viable digit wins, so the
    // walk avoids starting at 0 (which would force 012…) and settles on 1.
    const value = generatePin(
      { length: 5, noRepeats: false, noSequences: true },
      alwaysZero,
    );
    expect(value).toBe('11111');
    expect(hasSequentialRun(value)).toBe(false);
  });

  it('never returns a PIN that contains a run', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const value = generatePin(
        { length: 12, noRepeats: false, noSequences: true },
        lcg(seed),
      );
      expect(value).toMatch(/^[0-9]{12}$/);
      expect(hasSequentialRun(value)).toBe(false);
      expect(SEQUENTIAL_RUNS.test(value)).toBe(false);
    }
  });

  it('honours both constraints at once', () => {
    // A ten-digit no-repeat PIN needs all ten digits, which a short-period
    // test source cannot reach, so the real source is used here.
    const rng = cryptoRng();
    for (let run = 0; run < 30; run++) {
      const value = generatePin(
        { length: 10, noRepeats: true, noSequences: true },
        rng,
      );
      expect(new Set(value).size).toBe(value.length);
      expect(hasSequentialRun(value)).toBe(false);
    }
  });
});

// ------------------------------------------------------------
// Entropy and strength
// ------------------------------------------------------------

describe('entropy maths', () => {
  it('treats a pool of one or fewer as zero uncertainty', () => {
    expect(entropyBits(0)).toBe(0);
    expect(entropyBits(1)).toBe(0);
    expect(entropyBits(-4)).toBe(0);
    expect(entropyBits(2)).toBeCloseTo(1, 10);
  });

  it('matches length x log2(poolSize) for known pools', () => {
    expect(passwordEntropyBits(8, LOWER.length)).toBeCloseTo(8 * Math.log2(26), 6);
    expect(passwordEntropyBits(1, LOWER.length)).toBeCloseTo(4.7004, 3);
    expect(passwordEntropyBits(20, ALL_CHARSET_SIZE)).toBeCloseTo(
      20 * Math.log2(86),
      6,
    );
    expect(passwordEntropyBits(12, 62)).toBeCloseTo(12 * Math.log2(62), 6);
    expect(passwordEntropyBits(10, 0)).toBe(0);
  });

  it('scales the passphrase figure with the list size', () => {
    expect(passphraseEntropyBits(1, 7776)).toBeCloseTo(12.9248, 3);
    expect(passphraseEntropyBits(5, 7776)).toBeCloseTo(64.624, 2);
    expect(passphraseEntropyBits(6, 512)).toBeCloseTo(54, 6);
    expect(
      entropyBitsFor('passphrase', {
        words: 6,
        separator: 'hyphen',
        appendNumber: false,
      }),
    ).toBeCloseTo(6 * Math.log2(PASSPHRASE_WORDS.length), 6);
  });

  it('reports the same figure the tool displays for each mode', () => {
    expect(entropyBitsFor('password', passwordOptions())).toBeCloseTo(
      20 * Math.log2(ALL_CHARSET_SIZE),
      6,
    );
    expect(
      entropyBitsFor('pin', { length: 6, noRepeats: false, noSequences: false }),
    ).toBeCloseTo(6 * Math.log2(10), 6);
  });

  it('bands the entropy into four strength levels', () => {
    expect(strengthLevel(0)).toBe(1);
    expect(strengthLevel(39.9)).toBe(1);
    expect(strengthLevel(40)).toBe(2);
    expect(strengthLevel(59.9)).toBe(2);
    expect(strengthLevel(60)).toBe(3);
    expect(strengthLevel(79.9)).toBe(3);
    expect(strengthLevel(80)).toBe(4);
    expect(strengthLevel(Number.NaN)).toBe(1);
  });

  it('maps each level to a translation key stem', () => {
    expect(strengthLabelKey(1)).toBe('WEAK');
    expect(strengthLabelKey(2)).toBe('FAIR');
    expect(strengthLabelKey(3)).toBe('GOOD');
    expect(strengthLabelKey(4)).toBe('STRONG');
  });
});

describe('PIN entropy under constraints', () => {
  it('counts the unconstrained space as 10^length', () => {
    for (let length = 4; length <= 12; length++) {
      expect(countValidPins({ length, noRepeats: false, noSequences: false })).toBe(
        10 ** length,
      );
    }
    expect(
      pinEntropyBits({ length: 6, noRepeats: false, noSequences: false }),
    ).toBeCloseTo(6 * Math.log2(10), 6);
  });

  it('counts the no-repeat space as a falling factorial', () => {
    // The first digit is free, then nine choices, then eight, ... The count is
    // computed exactly, and the closed form only has to agree.
    expect(countValidPins({ length: 4, noRepeats: true, noSequences: false })).toBe(
      10 * 9 * 8 * 7,
    );
    expect(countValidPins({ length: 6, noRepeats: true, noSequences: false })).toBe(
      10 * 9 * 8 * 7 * 6 * 5,
    );
    expect(
      pinEntropyBits({ length: 4, noRepeats: true, noSequences: false }),
    ).toBeCloseTo(Math.log2(5040), 6);
  });

  it('agrees with brute force for every constraint combination', () => {
    for (let length = 3; length <= 6; length++) {
      for (const noRepeats of [false, true]) {
        for (const noSequences of [false, true]) {
          const options: PinOptions = { length, noRepeats, noSequences };
          expect(countValidPins(options)).toBe(
            bruteForcePinCount(length, noRepeats, noSequences),
          );
        }
      }
    }
  });

  it('shows the honest reduction once sequences are banned as well', () => {
    const plain: PinOptions = { length: 4, noRepeats: false, noSequences: false };
    const noRuns: PinOptions = { length: 4, noRepeats: false, noSequences: true };
    const noRepeatRuns: PinOptions = { length: 4, noRepeats: true, noSequences: true };

    expect(countValidPins(plain)).toBe(10000);
    expect(countValidPins(noRuns)).toBe(9694);
    expect(countValidPins(noRepeatRuns)).toBe(4830);
    expect(pinEntropyBits(noRepeatRuns)).toBeCloseTo(Math.log2(4830), 6);

    expect(pinEntropyBits(noRuns)).toBeLessThan(pinEntropyBits(plain));
    expect(pinEntropyBits(noRepeatRuns)).toBeLessThan(pinEntropyBits(noRuns));
    expect(
      pinEntropyBits({ length: 12, noRepeats: true, noSequences: true }),
    ).toBeLessThan(
      pinEntropyBits({ length: 12, noRepeats: false, noSequences: false }),
    );
  });
});

// ------------------------------------------------------------
// Batch
// ------------------------------------------------------------

describe('generateBatch', () => {
  it('produces the requested number of distinct secrets', () => {
    const rng = lcg(7);
    const batch = generateBatch(20, 128, () =>
      generatePassphrase({ words: 4, separator: 'space', appendNumber: false }, rng),
    );
    expect(batch).toHaveLength(20);
    expect(new Set(batch.map((item) => item.value)).size).toBe(20);
    expect(batch[0].strength).toBe(4);
    expect(batch[0].entropyBits).toBe(128);
  });

  it('clamps the batch size into 1–20', () => {
    expect(generateBatch(99, 50, () => 'x')).toHaveLength(MAX_BATCH);
    expect(generateBatch(-4, 50, () => 'x')).toHaveLength(1);
    expect(clampBatchSize(Number.NaN)).toBe(1);
    expect(clampBatchSize(7.4)).toBe(7);
  });

  it('tags each item with the strength band of the shared figure', () => {
    expect(generateBatch(2, 30, () => 'x').every((item) => item.strength === 1)).toBe(
      true,
    );
    expect(generateBatch(2, 90, () => 'y').every((item) => item.strength === 4)).toBe(
      true,
    );
  });
});

describe('constraint-aware clamping and honest entropy (regression)', () => {
  // Backtracking a 10-digit constrained PIN is genuinely expensive, so this
  // runs fewer draws than the ideal with a longer budget.
  it('never produces a PIN the noSequences rule forbids', { timeout: 30000 }, () => {
    // Deterministic LCG so the draws stay reproducible.
    const lcg = (seed: number): Rng => {
      let state = seed >>> 0;
      return (max) => {
        state = (state * 1664525 + 1013904223) >>> 0;
        return state % max;
      };
    };

    let offending = 0;
    for (let i = 0; i < 300; i++) {
      const pin = generatePin(
        { length: 10, noRepeats: true, noSequences: true },
        lcg(i + 1),
      );
      if (hasSequentialRun(pin)) {
        offending++;
      }
    }
    expect(offending).toBe(0);
  });

  it('clamps a PIN to ten digits when repeats are banned', () => {
    expect(clampPinLength(12, true)).toBe(10);
    expect(clampPinLength(12, false)).toBe(12);
    expect(clampPinLength(11, true)).toBe(10);
    // The generator is only reachable with a satisfiable length.
    expect(
      countValidPins({ length: 10, noRepeats: true, noSequences: false }),
    ).toBeGreaterThan(0);
  });

  it('counts the appended two-digit suffix in the passphrase estimate', () => {
    const withoutNumber = entropyBitsFor('passphrase', {
      words: 4,
      separator: 'hyphen',
      appendNumber: false,
    });
    const withNumber = entropyBitsFor('passphrase', {
      words: 4,
      separator: 'hyphen',
      appendNumber: true,
    });
    expect(withNumber - withoutNumber).toBeCloseTo(NUMBER_SUFFIX_ENTROPY_BITS, 6);
  });
});
