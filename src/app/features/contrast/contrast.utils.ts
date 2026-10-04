/**
 * Pure, framework-free colour maths for the WCAG contrast checker.
 * Everything here is unit-tested in `contrast.utils.spec.ts`.
 *
 * ## Alpha
 *
 * WCAG is defined for opaque colours, so translucent input is composited
 * before it is measured: the foreground over the effective background, and the
 * background over opaque white (the page canvas assumption). Composited
 * channels are rounded to whole 8-bit values, because that is what the browser
 * rasterises when it draws the preview. `relativeLuminance` composites over
 * opaque white unless another backdrop is supplied.
 */

export interface Rgb {
  /** 0–255. */
  readonly r: number;
  /** 0–255. */
  readonly g: number;
  /** 0–255. */
  readonly b: number;
  /** 0–1, where 1 is fully opaque. */
  readonly a: number;
}

export type ColourErrorReason =
  | 'empty'
  | 'unknown-name'
  | 'bad-hex'
  | 'bad-function'
  | 'out-of-range'
  | 'unparseable';

export type ParsedColour =
  | { readonly ok: true; readonly colour: Rgb }
  | { readonly ok: false; readonly reason: ColourErrorReason };

export type WcagCriterion = 'aaNormal' | 'aaLarge' | 'aaaNormal' | 'aaaLarge' | 'ui';

export interface WcagResult {
  readonly criterion: WcagCriterion;
  readonly threshold: number;
  readonly passes: boolean;
}

/** The WCAG 2.x contrast minimums, as ratios. */
export const WCAG_THRESHOLDS: Readonly<Record<WcagCriterion, number>> = {
  aaNormal: 4.5,
  aaLarge: 3,
  aaaNormal: 7,
  aaaLarge: 4.5,
  ui: 3,
};

/** Render order of the criteria in the results strip. */
export const WCAG_CRITERIA: readonly WcagCriterion[] = [
  'aaNormal',
  'aaLarge',
  'aaaNormal',
  'aaaLarge',
  'ui',
];

export const WHITE: Rgb = { r: 255, g: 255, b: 255, a: 1 };
export const BLACK: Rgb = { r: 0, g: 0, b: 0, a: 1 };

const EPSILON = 1e-9;

const NUMBER_PATTERN = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/;
const HEX_PATTERN = /^#([0-9a-f]+)$/i;

/** A deliberately small set of the colour names people actually type. */
const NAMED_COLOURS: Readonly<Record<string, string>> = {
  black: '#000000',
  white: '#ffffff',
  silver: '#c0c0c0',
  gray: '#808080',
  grey: '#808080',
  red: '#ff0000',
  maroon: '#800000',
  orange: '#ffa500',
  gold: '#ffd700',
  yellow: '#ffff00',
  olive: '#808000',
  lime: '#00ff00',
  green: '#008000',
  teal: '#008080',
  aqua: '#00ffff',
  cyan: '#00ffff',
  blue: '#0000ff',
  navy: '#000080',
  purple: '#800080',
  violet: '#ee82ee',
  magenta: '#ff00ff',
  fuchsia: '#ff00ff',
  pink: '#ffc0cb',
  brown: '#a52a2a',
  crimson: '#dc143c',
  tomato: '#ff6347',
  salmon: '#fa8072',
  indigo: '#4b0082',
  transparent: '#00000000',
};

/**
 * Parses `#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa`, `rgb()`, `rgba()` (comma or
 * modern space/slash form, numbers or percentages) and a short list of CSS
 * colour names. Never throws — a failure carries a reason the UI can explain.
 */
export function parseColour(input: string): ParsedColour {
  const text = input.trim();
  if (text.length === 0) {
    return { ok: false, reason: 'empty' };
  }

  if (text.startsWith('#')) {
    return parseHex(text);
  }

  const lower = text.toLowerCase();
  if (lower.startsWith('rgb')) {
    return parseRgbFunction(lower);
  }

  const named = NAMED_COLOURS[lower];
  if (named !== undefined) {
    return parseHex(named);
  }

  return { ok: false, reason: lower.includes('(') ? 'unparseable' : 'unknown-name' };
}

/** `#rrggbb`, lower case. Alpha is dropped — use `toCssRgb` to keep it. */
export function toHex(colour: Rgb): string {
  return `#${hexPair(colour.r)}${hexPair(colour.g)}${hexPair(colour.b)}`;
}

/** A CSS colour value that keeps the alpha channel. */
export function toCssRgb(colour: Rgb): string {
  const r = Math.round(clamp(colour.r, 0, 255));
  const g = Math.round(clamp(colour.g, 0, 255));
  const b = Math.round(clamp(colour.b, 0, 255));
  const a = clamp01(colour.a);

  if (a >= 1) {
    return `rgb(${r}, ${g}, ${b})`;
  }

  return `rgba(${r}, ${g}, ${b}, ${Math.round(a * 1000) / 1000})`;
}

/**
 * WCAG 2.x relative luminance: sRGB channels are linearised with the standard
 * gamma expansion, then weighted 0.2126 / 0.7152 / 0.0722.
 */
export function relativeLuminance(colour: Rgb, backdrop: Rgb = WHITE): number {
  const opaque = compositeOver(colour, backdrop);
  return (
    0.2126 * linearise(opaque.r) +
    0.7152 * linearise(opaque.g) +
    0.0722 * linearise(opaque.b)
  );
}

/** The WCAG ratio between two colours, in the range 1–21. */
export function contrastRatio(foreground: Rgb, background: Rgb): number {
  const backdrop = compositeOver(background, WHITE);
  return ratioOfOpaque(compositeOver(foreground, backdrop), backdrop);
}

/** Pass/fail for every criterion the tool reports, in display order. */
export function wcagResults(ratio: number): readonly WcagResult[] {
  return WCAG_CRITERIA.map((criterion) => ({
    criterion,
    threshold: WCAG_THRESHOLDS[criterion],
    passes: ratio + EPSILON >= WCAG_THRESHOLDS[criterion],
  }));
}

/**
 * The nearest colour on the same hue and saturation that reaches `target`
 * against `background`, found by bisecting lightness and then walking off any
 * rounding error. Returns the foreground unchanged when it already passes, and
 * `null` only if even black and white cannot reach the target.
 */
export function suggestAccessible(
  foreground: Rgb,
  background: Rgb,
  target: number = WCAG_THRESHOLDS.aaNormal,
): Rgb | null {
  if (contrastRatio(foreground, background) + EPSILON >= target) {
    return { ...foreground };
  }

  const backdrop = compositeOver(background, WHITE);
  const base = compositeOver(foreground, backdrop);
  const hsl = rgbToHsl(base);

  const options = [
    searchLightness(hsl, 'dark', backdrop, target),
    searchLightness(hsl, 'light', backdrop, target),
  ].filter((option): option is DirectionalLevel => option !== null);

  if (options.length === 0) {
    return null;
  }

  options.sort(
    (left, right) => Math.abs(left.level - hsl.l) - Math.abs(right.level - hsl.l),
  );

  const best = options[0];
  const step = best.direction === 'dark' ? -0.004 : 0.004;

  let level = best.level;
  let candidate = hslToRgb(hsl.h, hsl.s, level);
  for (let attempt = 0; attempt < 256; attempt += 1) {
    if (ratioOfOpaque(candidate, backdrop) + EPSILON >= target) {
      return candidate;
    }
    level = clamp01(level + step);
    candidate = hslToRgb(hsl.h, hsl.s, level);
  }

  const extreme = best.direction === 'dark' ? BLACK : WHITE;
  return ratioOfOpaque(extreme, backdrop) + EPSILON >= target ? extreme : null;
}

/** `4.54:1` — always two decimals, as WCAG documentation writes it. */
export function formatRatio(ratio: number): string {
  const safe = Number.isFinite(ratio) ? ratio : 0;
  return `${safe.toFixed(2)}:1`;
}

/** Whether the string parses as a colour. */
export function isValidColour(input: string): boolean {
  return parseColour(input).ok;
}

interface Hsl {
  readonly h: number;
  readonly s: number;
  readonly l: number;
}

interface DirectionalLevel {
  readonly level: number;
  readonly direction: 'dark' | 'light';
}

function parseHex(text: string): ParsedColour {
  const match = HEX_PATTERN.exec(text);
  const digits = match?.[1];
  if (digits === undefined) {
    return { ok: false, reason: 'bad-hex' };
  }

  const length = digits.length;
  if (length !== 3 && length !== 4 && length !== 6 && length !== 8) {
    return { ok: false, reason: 'bad-hex' };
  }

  const expanded =
    length <= 4
      ? digits
          .split('')
          .map((digit) => digit + digit)
          .join('')
      : digits;

  return {
    ok: true,
    colour: {
      r: Number.parseInt(expanded.slice(0, 2), 16),
      g: Number.parseInt(expanded.slice(2, 4), 16),
      b: Number.parseInt(expanded.slice(4, 6), 16),
      a: expanded.length === 8 ? Number.parseInt(expanded.slice(6, 8), 16) / 255 : 1,
    },
  };
}

function parseRgbFunction(text: string): ParsedColour {
  const match = /^rgba?\(([^)]*)\)$/.exec(text.replace(/\s+/g, ' ').trim());
  const body = match?.[1]?.trim();
  if (body === undefined || body.length === 0) {
    return { ok: false, reason: 'bad-function' };
  }

  const parts = body.split(/\s*[,/]\s*|\s+/).filter((part) => part.length > 0);
  if (parts.length !== 3 && parts.length !== 4) {
    return { ok: false, reason: 'bad-function' };
  }

  const channels: number[] = [];
  for (let index = 0; index < 3; index += 1) {
    const channel = parseChannel(parts[index]);
    if (channel === null) {
      return { ok: false, reason: 'bad-function' };
    }
    if (channel < 0 || channel > 255) {
      return { ok: false, reason: 'out-of-range' };
    }
    channels.push(channel);
  }

  let alpha = 1;
  if (parts.length === 4) {
    const parsed = parseAlpha(parts[3]);
    if (parsed === null) {
      return { ok: false, reason: 'bad-function' };
    }
    if (parsed < 0 || parsed > 1) {
      return { ok: false, reason: 'out-of-range' };
    }
    alpha = parsed;
  }

  return {
    ok: true,
    colour: { r: channels[0], g: channels[1], b: channels[2], a: alpha },
  };
}

function parseChannel(token: string): number | null {
  if (token.endsWith('%')) {
    const percent = parseNumber(token.slice(0, -1));
    return percent === null ? null : (percent / 100) * 255;
  }
  return parseNumber(token);
}

function parseAlpha(token: string): number | null {
  if (token.endsWith('%')) {
    const percent = parseNumber(token.slice(0, -1));
    return percent === null ? null : percent / 100;
  }
  return parseNumber(token);
}

function parseNumber(token: string): number | null {
  if (!NUMBER_PATTERN.test(token)) {
    return null;
  }
  const value = Number.parseFloat(token);
  return Number.isFinite(value) ? value : null;
}

/**
 * Composites `colour` over an (opaque) backdrop and rounds to 8-bit channels.
 */
function compositeOver(colour: Rgb, backdrop: Rgb): Rgb {
  const alpha = clamp01(colour.a);
  if (alpha >= 1) {
    return {
      r: clamp(colour.r, 0, 255),
      g: clamp(colour.g, 0, 255),
      b: clamp(colour.b, 0, 255),
      a: 1,
    };
  }

  const mix = (front: number, back: number): number =>
    Math.round(clamp(front, 0, 255) * alpha + clamp(back, 0, 255) * (1 - alpha));

  return {
    r: mix(colour.r, backdrop.r),
    g: mix(colour.g, backdrop.g),
    b: mix(colour.b, backdrop.b),
    a: 1,
  };
}

function ratioOfOpaque(a: Rgb, b: Rgb): number {
  const first = relativeLuminance({ ...a, a: 1 });
  const second = relativeLuminance({ ...b, a: 1 });
  const lighter = Math.max(first, second);
  const darker = Math.min(first, second);
  return (lighter + 0.05) / (darker + 0.05);
}

/** sRGB gamma expansion for one 0–255 channel. */
function linearise(channel: number): number {
  const value = clamp(channel, 0, 255) / 255;
  return value <= 0.03928 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4);
}

function searchLightness(
  hsl: Hsl,
  direction: 'dark' | 'light',
  backdrop: Rgb,
  target: number,
): DirectionalLevel | null {
  const safe = direction === 'dark' ? 0 : 1;
  if (ratioOfOpaque(hslToRgb(hsl.h, hsl.s, safe), backdrop) + EPSILON < target) {
    return null;
  }

  let failing = hsl.l;
  let passing = safe;

  for (let step = 0; step < 32; step += 1) {
    const middle = (failing + passing) / 2;
    if (ratioOfOpaque(hslToRgb(hsl.h, hsl.s, middle), backdrop) + EPSILON >= target) {
      passing = middle;
    } else {
      failing = middle;
    }
  }

  return { level: passing, direction };
}

function rgbToHsl(colour: Rgb): Hsl {
  const r = clamp(colour.r, 0, 255) / 255;
  const g = clamp(colour.g, 0, 255) / 255;
  const b = clamp(colour.b, 0, 255) / 255;

  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const lightness = (max + min) / 2;
  const delta = max - min;

  if (delta === 0) {
    return { h: 0, s: 0, l: lightness };
  }

  const saturation = lightness > 0.5 ? delta / (2 - max - min) : delta / (max + min);

  let hue: number;
  if (max === r) {
    hue = ((g - b) / delta + (g < b ? 6 : 0)) / 6;
  } else if (max === g) {
    hue = ((b - r) / delta + 2) / 6;
  } else {
    hue = ((r - g) / delta + 4) / 6;
  }

  return { h: hue, s: saturation, l: lightness };
}

function hslToRgb(h: number, s: number, l: number): Rgb {
  const lightness = clamp01(l);
  const saturation = clamp01(s);

  if (saturation === 0) {
    const value = Math.round(lightness * 255);
    return { r: value, g: value, b: value, a: 1 };
  }

  const q =
    lightness < 0.5
      ? lightness * (1 + saturation)
      : lightness + saturation - lightness * saturation;
  const p = 2 * lightness - q;

  const channel = (input: number): number => {
    let t = input;
    if (t < 0) {
      t += 1;
    }
    if (t > 1) {
      t -= 1;
    }
    if (t < 1 / 6) {
      return p + (q - p) * 6 * t;
    }
    if (t < 1 / 2) {
      return q;
    }
    if (t < 2 / 3) {
      return p + (q - p) * (2 / 3 - t) * 6;
    }
    return p;
  };

  return {
    r: Math.round(channel(h + 1 / 3) * 255),
    g: Math.round(channel(h) * 255),
    b: Math.round(channel(h - 1 / 3) * 255),
    a: 1,
  };
}

function hexPair(channel: number): string {
  return Math.round(clamp(channel, 0, 255))
    .toString(16)
    .padStart(2, '0');
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) {
    return min;
  }
  return Math.min(max, Math.max(min, value));
}

function clamp01(value: number): number {
  return clamp(value, 0, 1);
}
