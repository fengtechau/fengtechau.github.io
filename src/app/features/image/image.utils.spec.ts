import { describe, expect, it } from 'vitest';

import {
  DEFAULT_QUALITY_PERCENT,
  MAX_CANVAS_EDGE,
  describeFormat,
  exceedsCanvasLimit,
  extensionFor,
  fitWithin,
  formatBytes,
  isLossy,
  megapixels,
  normalizeMimeType,
  outputFilename,
  parseBound,
  presetDimensions,
  qualityFraction,
  resolveMimeType,
  savedPercent,
  withWidthSuffix,
} from './image.utils';

describe('fitWithin', () => {
  it('scales a landscape image down to the width limit', () => {
    expect(fitWithin(4000, 2000, 1920, 0)).toEqual({ width: 1920, height: 960 });
  });

  it('scales a portrait image down to the height limit', () => {
    expect(fitWithin(2000, 4000, 0, 1920)).toEqual({ width: 960, height: 1920 });
  });

  it('fits inside a square box without distorting either orientation', () => {
    expect(fitWithin(4000, 2000, 1920, 1920)).toEqual({ width: 1920, height: 960 });
    expect(fitWithin(2000, 4000, 1920, 1920)).toEqual({ width: 960, height: 1920 });
  });

  it('preserves the aspect ratio', () => {
    const landscape = fitWithin(3840, 2160, 1280, 0);
    expect(landscape.width / landscape.height).toBeCloseTo(16 / 9, 2);

    const portrait = fitWithin(1080, 1920, 0, 800);
    expect(portrait.width / portrait.height).toBeCloseTo(9 / 16, 2);
  });

  it('never upscales, even when both limits are larger', () => {
    expect(fitWithin(800, 600, 1920, 1920)).toEqual({ width: 800, height: 600 });
    expect(fitWithin(640, 480, 4000, 0)).toEqual({ width: 640, height: 480 });
    expect(fitWithin(300, 200, 0, 5000)).toEqual({ width: 300, height: 200 });
  });

  it('handles one bound being set and the other blank', () => {
    expect(fitWithin(1000, 500, 250, 0)).toEqual({ width: 250, height: 125 });
    expect(fitWithin(1000, 500, 0, 250)).toEqual({ width: 500, height: 250 });
  });

  it('treats zero, negative and non-numeric bounds as "keep original"', () => {
    expect(fitWithin(640, 480, 0, 0)).toEqual({ width: 640, height: 480 });
    expect(fitWithin(640, 480, -100, Number.NaN)).toEqual({ width: 640, height: 480 });
  });

  it('only ever constrains — a huge bound and a tiny bound behave differently', () => {
    expect(fitWithin(1000, 1000, 2000, 0)).toEqual({ width: 1000, height: 1000 });
    expect(fitWithin(1000, 1000, 200, 0)).toEqual({ width: 200, height: 200 });
  });

  it('always returns whole pixels of at least 1', () => {
    const tiny = fitWithin(1000, 333, 1, 0);
    expect(tiny.width).toBe(1);
    expect(tiny.height).toBeGreaterThanOrEqual(1);
    expect(Number.isInteger(tiny.width) && Number.isInteger(tiny.height)).toBe(true);
  });
});

describe('parseBound', () => {
  it('reads a positive integer', () => {
    expect(parseBound('1280')).toBe(1280);
    expect(parseBound(' 1920 ')).toBe(1920);
  });

  it('returns 0 for blank, zero, negative and junk input', () => {
    expect(parseBound('')).toBe(0);
    expect(parseBound('   ')).toBe(0);
    expect(parseBound('0')).toBe(0);
    expect(parseBound('-20')).toBe(0);
    expect(parseBound('abc')).toBe(0);
  });
});

describe('formatBytes', () => {
  it('reports zero bytes', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(Number.NaN)).toBe('0 B');
    expect(formatBytes(-5)).toBe('0 B');
  });

  it('switches from bytes to kilobytes at the 1024 boundary, not at 1000', () => {
    expect(formatBytes(1000)).toBe('1000 B');
    expect(formatBytes(1023)).toBe('1023 B');
    expect(formatBytes(1024)).toBe('1.0 KB');
  });

  it('formats kilobytes, megabytes and gigabytes readably', () => {
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(20 * 1024)).toBe('20 KB');
    expect(formatBytes(1024 * 1024)).toBe('1.0 MB');
    expect(formatBytes(25 * 1024 * 1024)).toBe('25 MB');
    expect(formatBytes(3.5 * 1024 * 1024 * 1024)).toBe('3.5 GB');
  });
});

describe('extensionFor', () => {
  it('maps the common web formats', () => {
    expect(extensionFor('image/jpeg')).toBe('jpg');
    expect(extensionFor('image/png')).toBe('png');
    expect(extensionFor('image/webp')).toBe('webp');
    expect(extensionFor('image/avif')).toBe('avif');
  });

  it('ignores case and MIME parameters', () => {
    expect(extensionFor('IMAGE/JPEG')).toBe('jpg');
    expect(extensionFor('image/png; charset=binary')).toBe('png');
  });

  it('falls back to the subtype, then to "img"', () => {
    expect(extensionFor('image/x-canon-cr2')).toBe('xcanoncr2');
    expect(extensionFor('')).toBe('img');
  });
});

describe('normalizeMimeType', () => {
  it('lowercases and strips parameters', () => {
    expect(normalizeMimeType(' Image/PNG ; foo=bar')).toBe('image/png');
  });
});

describe('outputFilename', () => {
  it('replaces the extension with the chosen format', () => {
    expect(outputFilename('holiday.png', 'jpeg')).toBe('holiday.jpg');
    expect(outputFilename('holiday.JPG', 'webp')).toBe('holiday.webp');
  });

  it('keeps every dot except the last one', () => {
    expect(outputFilename('my.photo.v2.png', 'webp')).toBe('my.photo.v2.webp');
    expect(outputFilename('.hidden', 'png')).toBe('.hidden.png');
  });

  it('adds an extension when the name has none', () => {
    expect(outputFilename('screenshot', 'webp')).toBe('screenshot.webp');
    expect(outputFilename('  ', 'png')).toBe('image.png');
  });

  it('keeps the original extension when the format is "original"', () => {
    expect(outputFilename('scan.PNG', 'original')).toBe('scan.png');
    expect(outputFilename('scan', 'original', 'image/jpeg')).toBe('scan.jpg');
    expect(outputFilename('scan', 'original')).toBe('scan.png');
  });

  it('makes awkward characters safe for a download name', () => {
    expect(outputFilename('a/b:c.png', 'png')).toBe('a-b-c.png');
  });
});

describe('withWidthSuffix', () => {
  it('marks the output width in the filename', () => {
    expect(withWidthSuffix('photo.png', 1280)).toBe('photo-1280.png');
    expect(withWidthSuffix('photo', 400)).toBe('photo-400');
  });

  it('does not add a suffix that is already there', () => {
    expect(withWidthSuffix('photo-1280.png', 1280)).toBe('photo-1280.png');
  });

  it('leaves the name alone for a nonsense width', () => {
    expect(withWidthSuffix('photo.png', 0)).toBe('photo.png');
  });
});

describe('qualityFraction', () => {
  it('converts the slider percentage into a 0–1 fraction', () => {
    expect(qualityFraction(80)).toBe(0.8);
    expect(qualityFraction(10)).toBe(0.1);
    expect(qualityFraction(100)).toBe(1);
  });

  it('clamps out-of-range values and defaults non-numeric input', () => {
    expect(qualityFraction(0)).toBe(0.1);
    expect(qualityFraction(250)).toBe(1);
    expect(qualityFraction(Number.NaN)).toBe(DEFAULT_QUALITY_PERCENT / 100);
  });
});

describe('savedPercent', () => {
  it('reports the share of bytes saved', () => {
    expect(savedPercent(1000, 400)).toBe(60);
    expect(savedPercent(2_000_000, 500_000)).toBe(75);
  });

  it('reports zero when nothing changed, and guards a zero original', () => {
    expect(savedPercent(1000, 1000)).toBe(0);
    expect(savedPercent(0, 500)).toBe(0);
  });

  it('goes negative when the output grew', () => {
    expect(savedPercent(1000, 1500)).toBe(-50);
    expect(savedPercent(250_000, 300_000)).toBe(-20);
  });
});

describe('presetDimensions', () => {
  it('returns a square box per preset, and no limits for "original"', () => {
    expect(presetDimensions('original')).toEqual({ maxWidth: 0, maxHeight: 0 });
    expect(presetDimensions('hero')).toEqual({ maxWidth: 1920, maxHeight: 1920 });
    expect(presetDimensions('page')).toEqual({ maxWidth: 1280, maxHeight: 1280 });
    expect(presetDimensions('email')).toEqual({ maxWidth: 800, maxHeight: 800 });
    expect(presetDimensions('thumb')).toEqual({ maxWidth: 400, maxHeight: 400 });
  });

  it('feeds fitWithin so the longer edge lands on the preset number', () => {
    const hero = presetDimensions('hero');
    expect(fitWithin(6000, 4000, hero.maxWidth, hero.maxHeight)).toEqual({
      width: 1920,
      height: 1280,
    });
  });
});

describe('isLossy / describeFormat', () => {
  it('knows which formats honour a quality setting', () => {
    expect(isLossy('jpeg')).toBe(true);
    expect(isLossy('webp')).toBe(true);
    expect(isLossy('png')).toBe(false);
    expect(isLossy('original', 'image/jpeg')).toBe(true);
    expect(isLossy('original', 'image/png')).toBe(false);
  });

  it('describes each output format for the UI', () => {
    expect(describeFormat('jpeg')).toEqual({
      mime: 'image/jpeg',
      extension: 'jpg',
      lossy: true,
      transparency: false,
    });
    expect(describeFormat('png').transparency).toBe(true);
    expect(describeFormat('original', 'image/webp')).toEqual({
      mime: 'image/webp',
      extension: 'webp',
      lossy: true,
      transparency: true,
    });
  });

  it('falls back to PNG when the original type is unknown', () => {
    expect(resolveMimeType('original', '')).toBe('image/png');
    expect(describeFormat('original', 'image/heic').mime).toBe('image/heic');
  });
});

describe('megapixels / exceedsCanvasLimit', () => {
  it('counts megapixels and flags the heavy ones', () => {
    expect(megapixels(8000, 7000)).toBe(56);
    expect(megapixels(4000, 3000)).toBe(12);
    expect(megapixels(0, 0)).toBe(0);
  });

  it('flags dimensions a canvas cannot allocate', () => {
    expect(exceedsCanvasLimit({ width: MAX_CANVAS_EDGE, height: 1000 })).toBe(false);
    expect(exceedsCanvasLimit({ width: MAX_CANVAS_EDGE + 1, height: 1000 })).toBe(true);
    expect(exceedsCanvasLimit({ width: 100, height: MAX_CANVAS_EDGE + 1 })).toBe(true);
  });
});
