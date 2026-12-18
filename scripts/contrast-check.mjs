// Recomputes the WCAG contrast ratios for the colour pairs that carry text.
// Run: node scripts/contrast-check.mjs
//
// Reads the two token series straight from src/styles.scss, composites any
// translucent token over the surface beneath it, and fails if a normal-text
// pair falls below 4.5:1.

import { readFile } from 'node:fs/promises';

const scss = await readFile(new URL('../src/styles.scss', import.meta.url), 'utf8');

function tokenBlock(selector) {
  const start = scss.indexOf(`${selector} {`);
  if (start < 0) {
    throw new Error(`Token block not found: ${selector}`);
  }
  const open = scss.indexOf('{', start);
  let depth = 0;
  for (let i = open; i < scss.length; i++) {
    if (scss[i] === '{') depth++;
    if (scss[i] === '}' && --depth === 0) {
      return scss.slice(open + 1, i);
    }
  }
  throw new Error(`Unclosed token block: ${selector}`);
}

function parseTokens(source) {
  const tokens = {};
  for (const match of source.matchAll(/--ft-([a-z0-9-]+):\s*([^;]+);/g)) {
    tokens[match[1]] = match[2].trim();
  }
  return tokens;
}

const series = {
  light: parseTokens(tokenBlock(':root')),
  dark: parseTokens(tokenBlock("[data-theme='dark']")),
};

function colour(value) {
  if (!value) return null;
  const hex = value.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (hex) {
    const raw =
      hex[1].length === 3
        ? hex[1]
            .split('')
            .map((c) => c + c)
            .join('')
        : hex[1];
    return {
      rgb: [0, 2, 4].map((i) => parseInt(raw.slice(i, i + 2), 16)),
      a: 1,
    };
  }
  const rgba = value.match(
    /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/i,
  );
  if (rgba) {
    return {
      rgb: [rgba[1], rgba[2], rgba[3]].map(Number),
      a: rgba[4] === undefined ? 1 : Number(rgba[4]),
    };
  }
  return null;
}

function blend(fg, bg) {
  const a = fg.a + bg.a * (1 - fg.a);
  const rgb = fg.rgb.map((c, i) => (c * fg.a + bg.rgb[i] * bg.a * (1 - fg.a)) / a);
  return { rgb, a };
}

function luminance({ rgb }) {
  const linear = rgb.map((channel) => {
    const c = channel / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

function ratio(foreground, background) {
  const [hi, lo] = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
  return (hi + 0.05) / (lo + 0.05);
}

const pairs = [
  ['text', 'surface'],
  ['text', 'bg'],
  ['text', 'surface-alt'],
  ['text', 'surface-sunken'],
  ['text-secondary', 'surface'],
  ['text-secondary', 'bg'],
  ['text-muted', 'surface'],
  ['text-muted', 'bg'],
  ['text-muted', 'surface-alt'],
  ['text-muted', 'surface-sunken'],
  ['brand-text', 'surface'],
  ['brand-text', 'brand-soft'],
  ['brand-contrast', 'brand'],
  ['accent-strong', 'surface'],
  ['accent-strong', 'accent-soft'],
  ['signal-text', 'surface'],
  ['violet', 'surface'],
  ['violet', 'violet-soft'],
  ['warning-strong', 'warning-soft'],
  ['danger-text', 'surface'],
  ['danger-text', 'danger-soft'],
  ['success-text', 'success-soft'],
  ['on-success', 'success'],
  ['on-danger', 'danger'],
  ['ink-text', 'ink-surface'],
  ['ink-text-muted', 'ink-surface'],
  ['ink-text-muted', 'ink-surface-raised'],
  ['ink-accent', 'ink-surface'],
  ['ink-accent', 'ink-surface-raised'],
];

let failures = 0;
for (const [theme, tokens] of Object.entries(series)) {
  console.log(`\n--- ${theme} series ---`);
  const base = colour(tokens.surface);
  const resolve = (name) => {
    const c = colour(tokens[name]);
    if (!c) throw new Error(`Missing colour token --ft-${name} in ${theme}`);
    return c.a < 1 ? blend(c, base) : c;
  };

  for (const [fg, bg] of pairs) {
    const ratioValue = ratio(resolve(fg), resolve(bg));
    const ok = ratioValue >= 4.5;
    if (!ok) failures++;
    console.log(
      `${ok ? 'AA ' : 'FAIL'} ${`${fg} on ${bg}`.padEnd(42)} ${ratioValue.toFixed(2).padStart(6)}`,
    );
  }
}

console.log(
  failures === 0
    ? '\nAll text pairs clear 4.5:1.'
    : `\n${failures} text pair(s) below 4.5:1.`,
);
process.exit(failures === 0 ? 0 : 1);
