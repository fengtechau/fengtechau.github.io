import { describe, expect, it } from 'vitest';

import {
  Rgb,
  contrastRatio,
  formatRatio,
  isValidColour,
  parseColour,
  relativeLuminance,
  suggestAccessible,
  toCssRgb,
  toHex,
  wcagResults,
} from './contrast.utils';

/** Parses a colour that the test author knows is valid. */
function colour(input: string): Rgb {
  const parsed = parseColour(input);
  if (!parsed.ok) {
    throw new Error(`Expected "${input}" to parse, got ${parsed.reason}`);
  }
  return parsed.colour;
}

const WHITE = colour('#ffffff');
const BLACK = colour('#000000');

describe('contrastRatio', () => {
  it('gives 21:1 for black on white, the maximum', () => {
    expect(contrastRatio(BLACK, WHITE)).toBeCloseTo(21, 10);
    expect(contrastRatio(WHITE, BLACK)).toBeCloseTo(21, 10);
  });

  it('gives 1:1 when both colours are the same', () => {
    expect(contrastRatio(WHITE, WHITE)).toBeCloseTo(1, 10);
    expect(contrastRatio(colour('#767676'), colour('#767676'))).toBeCloseTo(1, 10);
  });

  it('matches the published ratio for #767676 on white (4.54:1)', () => {
    expect(contrastRatio(colour('#767676'), WHITE)).toBeCloseTo(4.54, 2);
  });

  it('matches the published ratio for the brand blue on white', () => {
    expect(contrastRatio(colour('#2f6ae8'), WHITE)).toBeCloseTo(4.83, 2);
  });

  it('is symmetric and independent of argument order', () => {
    expect(contrastRatio(colour('#123456'), WHITE)).toBeCloseTo(
      contrastRatio(WHITE, colour('#123456')),
      10,
    );
  });
});

describe('relativeLuminance', () => {
  it('is 1 for white and 0 for black', () => {
    expect(relativeLuminance(WHITE)).toBeCloseTo(1, 10);
    expect(relativeLuminance(BLACK)).toBeCloseTo(0, 10);
  });

  it('uses the sRGB gamma expansion, not the raw channel value', () => {
    // Mid grey is ~0.216, not the 0.5 a naive average would report.
    expect(relativeLuminance(colour('#808080'))).toBeCloseTo(0.2159, 4);
    // The low branch of the expansion (channel/255 <= 0.03928).
    expect(relativeLuminance(colour('#0a0a0a'))).toBeCloseTo(0.003035, 6);
  });

  it('applies the 0.2126 / 0.7152 / 0.0722 weights', () => {
    expect(relativeLuminance(colour('#ff0000'))).toBeCloseTo(0.2126, 4);
    expect(relativeLuminance(colour('#00ff00'))).toBeCloseTo(0.7152, 4);
    expect(relativeLuminance(colour('#0000ff'))).toBeCloseTo(0.0722, 4);
  });
});

describe('parseColour', () => {
  it('expands #rgb shorthand', () => {
    const parsed = parseColour('#abc');
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(toHex(parsed.colour)).toBe('#aabbcc');
    }
  });

  it('accepts upper case hex and #rrggbb', () => {
    expect(toHex(colour('#ABC'))).toBe('#aabbcc');
    expect(toHex(colour('#2F6AE8'))).toBe('#2f6ae8');
  });

  it('reads the common named colours', () => {
    expect(toHex(colour('red'))).toBe('#ff0000');
    expect(toHex(colour('Navy'))).toBe('#000080');
    expect(toHex(colour(' grey '))).toBe('#808080');
    expect(toHex(colour('lime'))).toBe('#00ff00');
    expect(toHex(colour('white'))).toBe('#ffffff');
  });

  it('parses rgb() in comma and space form', () => {
    expect(toHex(colour('rgb(255, 0, 0)'))).toBe('#ff0000');
    expect(toHex(colour('rgb(255 0 0)'))).toBe('#ff0000');
    expect(toHex(colour('rgb(0,128,255)'))).toBe('#0080ff');
  });

  it('parses percentage channels', () => {
    expect(toHex(colour('rgb(100%, 0%, 0%)'))).toBe('#ff0000');
    expect(toHex(colour('rgb(50%, 50%, 50%)'))).toBe('#808080');
  });

  it('reports a reason for every kind of malformed input', () => {
    const cases: readonly [string, string][] = [
      ['', 'empty'],
      ['   ', 'empty'],
      ['notacolour', 'unknown-name'],
      ['rebeccapurple', 'unknown-name'],
      ['#12345', 'bad-hex'],
      ['#gg0000', 'bad-hex'],
      ['#', 'bad-hex'],
      ['rgb(1, 2)', 'bad-function'],
      ['rgb(1, 2, 3, 4, 5)', 'bad-function'],
      ['rgb(300, 0, 0)', 'out-of-range'],
      ['rgba(0, 0, 0, 2)', 'out-of-range'],
      ['hsl(0, 0%, 0%)', 'unparseable'],
    ];

    for (const [input, reason] of cases) {
      const parsed = parseColour(input);
      expect(parsed.ok, input).toBe(false);
      if (!parsed.ok) {
        expect(parsed.reason, input).toBe(reason);
      }
      expect(isValidColour(input), input).toBe(false);
    }
  });

  it('accepts only strings it can actually measure', () => {
    expect(isValidColour('#767676')).toBe(true);
    expect(isValidColour('rgba(0, 0, 0, 0.5)')).toBe(true);
    expect(isValidColour('transparent')).toBe(true);
  });
});

describe('alpha handling', () => {
  it('reads the alpha channel from #rrggbbaa and rgba()', () => {
    expect(colour('#00000080').a).toBeCloseTo(128 / 255, 6);
    expect(colour('rgba(0, 0, 0, 0.25)').a).toBeCloseTo(0.25, 10);
  });

  it('composites a translucent foreground over the background before measuring', () => {
    // 50% black over white rasterises to #808080, which is 3.95:1.
    expect(contrastRatio(colour('rgba(0, 0, 0, 0.5)'), WHITE)).toBeCloseTo(3.95, 2);
    expect(contrastRatio(colour('rgba(0, 0, 0, 0.5)'), WHITE)).toBeLessThan(
      contrastRatio(BLACK, WHITE),
    );
  });

  it('treats a fully transparent foreground as the background', () => {
    expect(contrastRatio(colour('rgba(0, 0, 0, 0)'), WHITE)).toBeCloseTo(1, 10);
    expect(contrastRatio(colour('transparent'), WHITE)).toBeCloseTo(1, 10);
  });

  it('keeps alpha in the CSS value but drops it from the hex', () => {
    const translucent = colour('rgba(0, 0, 0, 0.5)');
    expect(toCssRgb(translucent)).toBe('rgba(0, 0, 0, 0.5)');
    expect(toHex(translucent)).toBe('#000000');
  });
});

describe('toHex', () => {
  it('renders lower case, zero-padded pairs', () => {
    expect(toHex(WHITE)).toBe('#ffffff');
    expect(toHex(BLACK)).toBe('#000000');
    expect(toHex({ r: 1, g: 2, b: 3, a: 1 })).toBe('#010203');
  });

  it('rounds and clamps out-of-range channels', () => {
    expect(toHex({ r: 127.6, g: 0, b: 0, a: 1 })).toBe('#800000');
    expect(toHex({ r: 300, g: -20, b: 12.4, a: 1 })).toBe('#ff000c');
  });
});

describe('wcagResults', () => {
  it('passes everything at 7:1 or above', () => {
    for (const result of wcagResults(7)) {
      expect(result.passes, result.criterion).toBe(true);
    }
  });

  it('fails everything below 3:1', () => {
    for (const result of wcagResults(2.9)) {
      expect(result.passes, result.criterion).toBe(false);
    }
  });

  it('separates the criteria at 4.6:1', () => {
    const results = wcagResults(4.6);
    const byCriterion = new Map(results.map((result) => [result.criterion, result]));
    expect(byCriterion.get('aaNormal')?.passes).toBe(true);
    expect(byCriterion.get('aaLarge')?.passes).toBe(true);
    expect(byCriterion.get('aaaLarge')?.passes).toBe(true);
    expect(byCriterion.get('ui')?.passes).toBe(true);
    expect(byCriterion.get('aaaNormal')?.passes).toBe(false);
  });

  it('lets large text and UI components pass from 3:1', () => {
    const results = wcagResults(3.2);
    const byCriterion = new Map(results.map((result) => [result.criterion, result]));
    expect(byCriterion.get('aaLarge')?.passes).toBe(true);
    expect(byCriterion.get('ui')?.passes).toBe(true);
    expect(byCriterion.get('aaNormal')?.passes).toBe(false);
    expect(byCriterion.get('aaaLarge')?.passes).toBe(false);
    expect(byCriterion.get('aaaNormal')?.passes).toBe(false);
  });

  it('reports the thresholds the criteria use', () => {
    const thresholds = new Map(
      wcagResults(1).map((result) => [result.criterion, result.threshold]),
    );
    expect(thresholds.get('aaNormal')).toBe(4.5);
    expect(thresholds.get('aaLarge')).toBe(3);
    expect(thresholds.get('aaaNormal')).toBe(7);
    expect(thresholds.get('aaaLarge')).toBe(4.5);
    expect(thresholds.get('ui')).toBe(3);
  });

  it('treats an exact threshold as a pass', () => {
    const results = wcagResults(4.5);
    const aaNormal = results.find((result) => result.criterion === 'aaNormal');
    expect(aaNormal?.passes).toBe(true);
  });
});

describe('formatRatio', () => {
  it('always shows two decimals', () => {
    expect(formatRatio(21)).toBe('21.00:1');
    expect(formatRatio(4.5421)).toBe('4.54:1');
    expect(formatRatio(3)).toBe('3.00:1');
  });

  it('does not print NaN for a non-finite ratio', () => {
    expect(formatRatio(Number.NaN)).toBe('0.00:1');
  });
});

describe('suggestAccessible', () => {
  it('offers a darker colour that really does reach 4.5:1', () => {
    const foreground = colour('#8a8a8a');
    const background = WHITE;
    expect(contrastRatio(foreground, background)).toBeLessThan(4.5);

    const fixed = suggestAccessible(foreground, background);
    expect(fixed).not.toBeNull();
    if (fixed) {
      expect(contrastRatio(fixed, background)).toBeGreaterThanOrEqual(4.5);
      expect(relativeLuminance(fixed)).toBeLessThan(relativeLuminance(foreground));
      expect(toHex(fixed)).toBe('#767676');
    }
  });

  it('lightens when the background is dark', () => {
    const foreground = colour('#333333');
    const background = colour('#000000');
    expect(contrastRatio(foreground, background)).toBeLessThan(4.5);

    const fixed = suggestAccessible(foreground, background);
    expect(fixed).not.toBeNull();
    if (fixed) {
      expect(contrastRatio(fixed, background)).toBeGreaterThanOrEqual(4.5);
      expect(relativeLuminance(fixed)).toBeGreaterThan(relativeLuminance(foreground));
    }
  });

  it('returns the foreground untouched when it already passes', () => {
    const fixed = suggestAccessible(BLACK, WHITE);
    expect(fixed).not.toBeNull();
    if (fixed) {
      expect(toHex(fixed)).toBe('#000000');
    }
  });

  it('honours a stricter target', () => {
    const fixed = suggestAccessible(colour('#9aa0a6'), WHITE, 7);
    expect(fixed).not.toBeNull();
    if (fixed) {
      expect(contrastRatio(fixed, WHITE)).toBeGreaterThanOrEqual(7);
    }
  });

  it('solves the tool default: the muted grey used on load', () => {
    const fixed = suggestAccessible(colour('#9aa0a6'), WHITE);
    expect(fixed).not.toBeNull();
    if (fixed) {
      expect(contrastRatio(fixed, WHITE)).toBeGreaterThanOrEqual(4.5);
      // "Nearest" means as close to 4.5 as an 8-bit channel allows.
      expect(contrastRatio(fixed, WHITE)).toBeLessThan(4.6);
    }
  });

  it('keeps the hue and saturation of the original', () => {
    const foreground = colour('#2f6ae8');
    const background = colour('#dfe6f5');
    const fixed = suggestAccessible(foreground, background);
    expect(fixed).not.toBeNull();
    if (fixed) {
      expect(contrastRatio(fixed, background)).toBeGreaterThanOrEqual(4.5);
      // Still blue: the blue channel stays the largest.
      expect(fixed.b).toBeGreaterThan(fixed.r);
      expect(fixed.b).toBeGreaterThan(fixed.g);
    }
  });
});
