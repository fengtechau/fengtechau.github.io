/**
 * Pure logic behind the image compressor and resizer.
 *
 * Nothing here imports Angular or touches the DOM: every decision the tool
 * makes — how far to scale, what a file weighs, what the download is called,
 * whether a format is lossy — is a plain function over numbers and strings,
 * so it can be unit tested without a browser.
 */

/** Output formats the tool can write. `original` re-encodes the source type. */
export type OutputFormat = 'original' | 'jpeg' | 'webp' | 'png';

/** Size presets offered by the segmented control. */
export type PresetId = 'original' | 'hero' | 'page' | 'email' | 'thumb';

export interface Dimensions {
  readonly width: number;
  readonly height: number;
}

/** A max-width / max-height pair. `0` in either field means "no limit". */
export interface SizeBounds {
  readonly maxWidth: number;
  readonly maxHeight: number;
}

/** Everything the component needs to know about a chosen output format. */
export interface FormatDescription {
  readonly mime: string;
  readonly extension: string;
  readonly lossy: boolean;
  readonly transparency: boolean;
}

export const MIN_QUALITY_PERCENT = 10;
export const MAX_QUALITY_PERCENT = 100;
export const DEFAULT_QUALITY_PERCENT = 80;

/** The widest canvas every current browser can be relied on to allocate. */
export const MAX_CANVAS_EDGE = 16384;

/** Past this, one browser tab is likely to struggle with the bitmap. */
export const LARGE_IMAGE_MEGAPIXELS = 50;

const BYTES_PER_KILOBYTE = 1024;

const MIME_BY_FORMAT: Readonly<Record<'jpeg' | 'webp' | 'png', string>> = {
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  png: 'image/png',
};

const EXTENSION_BY_MIME: Readonly<Record<string, string | undefined>> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/pjpeg': 'jpg',
  'image/png': 'png',
  'image/apng': 'png',
  'image/webp': 'webp',
  'image/avif': 'avif',
  'image/gif': 'gif',
  'image/bmp': 'bmp',
  'image/x-ms-bmp': 'bmp',
  'image/tiff': 'tiff',
  'image/svg+xml': 'svg',
  'image/heic': 'heic',
  'image/heif': 'heif',
  'image/x-icon': 'ico',
  'image/vnd.microsoft.icon': 'ico',
};

/** Types where a quality setting actually changes the output. */
const LOSSY_MIME_TYPES: readonly string[] = [
  'image/jpeg',
  'image/jpg',
  'image/pjpeg',
  'image/webp',
  'image/avif',
  'image/heic',
  'image/heif',
];

/** Types that can carry an alpha channel through the canvas. */
const TRANSPARENT_MIME_TYPES: readonly string[] = [
  'image/png',
  'image/apng',
  'image/webp',
  'image/gif',
  'image/avif',
  'image/svg+xml',
];

/**
 * Scales `width` × `height` down until it fits inside the given limits,
 * preserving the aspect ratio. Never enlarges, and treats a non-positive
 * limit as "not set". An unset pair returns the original dimensions.
 */
export function fitWithin(
  width: number,
  height: number,
  maxWidth: number,
  maxHeight: number,
): Dimensions {
  const sourceWidth = positiveOr(width, 1);
  const sourceHeight = positiveOr(height, 1);
  const limitWidth = positiveOr(maxWidth, 0);
  const limitHeight = positiveOr(maxHeight, 0);

  const scales: number[] = [];
  if (limitWidth > 0) {
    scales.push(limitWidth / sourceWidth);
  }
  if (limitHeight > 0) {
    scales.push(limitHeight / sourceHeight);
  }

  // The single scale factor keeps the ratio; the cap at 1 means "never upscale".
  const scale = scales.length ? Math.min(1, ...scales) : 1;

  return {
    width: Math.max(1, Math.round(sourceWidth * scale)),
    height: Math.max(1, Math.round(sourceHeight * scale)),
  };
}

/** Reads a max width / max height field. Blank, junk and negatives mean "no limit". */
export function parseBound(raw: string): number {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) {
    return 0;
  }

  const value = Number.parseInt(trimmed, 10);
  if (!Number.isFinite(value) || value <= 0) {
    return 0;
  }

  return value;
}

/**
 * Human-readable byte size using binary units (1024) and the labels people
 * actually read: `0 B`, `999 B`, `1.0 KB`, `2.4 MB`, `11 MB`.
 */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return '0 B';
  }

  if (bytes < BYTES_PER_KILOBYTE) {
    return `${Math.round(bytes)} B`;
  }

  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / BYTES_PER_KILOBYTE;
  let unitIndex = 0;

  while (value >= BYTES_PER_KILOBYTE && unitIndex < units.length - 1) {
    value /= BYTES_PER_KILOBYTE;
    unitIndex += 1;
  }

  const rounded = value < 10 ? value.toFixed(1) : String(Math.round(value));
  return `${rounded} ${units[unitIndex]}`;
}

/** Lowercases a MIME type and drops any `;charset=` style parameters. */
export function normalizeMimeType(mimeType: string): string {
  return (mimeType ?? '').split(';')[0].trim().toLowerCase();
}

/** File extension (no dot) for a MIME type, falling back to the subtype. */
export function extensionFor(mimeType: string): string {
  const mime = normalizeMimeType(mimeType);
  const known = EXTENSION_BY_MIME[mime];
  if (known) {
    return known;
  }

  const subtype = mime.split('/')[1]?.replace(/[^a-z0-9]/g, '') ?? '';
  return subtype || 'img';
}

/** The MIME type `format` will be written as. */
export function resolveMimeType(format: OutputFormat, originalMimeType = ''): string {
  if (format === 'original') {
    return normalizeMimeType(originalMimeType) || MIME_BY_FORMAT.png;
  }

  return MIME_BY_FORMAT[format];
}

/** True when a quality setting changes the encoded output. */
export function isLossy(format: OutputFormat, originalMimeType = ''): boolean {
  if (format === 'original') {
    return LOSSY_MIME_TYPES.includes(normalizeMimeType(originalMimeType));
  }

  return format === 'jpeg' || format === 'webp';
}

/** MIME type, extension, lossiness and alpha support for one output format. */
export function describeFormat(
  format: OutputFormat,
  originalMimeType = '',
): FormatDescription {
  const mime = resolveMimeType(format, originalMimeType);

  return {
    mime,
    extension: extensionFor(mime),
    lossy: isLossy(format, originalMimeType),
    transparency: TRANSPARENT_MIME_TYPES.includes(mime),
  };
}

/**
 * Download name for the converted file: the original stem with the new
 * extension. `holiday.JPG` as WebP becomes `holiday.webp`; a name with dots
 * keeps all but the last one; a name with no extension gains one.
 */
export function outputFilename(
  originalName: string,
  format: OutputFormat,
  originalMimeType = '',
): string {
  const trimmed = (originalName ?? '').trim();
  const dotIndex = trimmed.lastIndexOf('.');
  const hasExtension = dotIndex > 0 && dotIndex < trimmed.length - 1;
  const stem = hasExtension ? trimmed.slice(0, dotIndex) : trimmed;
  const currentExtension = hasExtension
    ? trimmed.slice(dotIndex + 1).toLowerCase()
    : '';

  const safeStem = sanitizeStem(stem) || 'image';
  const extension =
    format === 'original'
      ? currentExtension || extensionFor(resolveMimeType(format, originalMimeType))
      : extensionFor(MIME_BY_FORMAT[format]);

  return `${safeStem}.${extension}`;
}

/**
 * Marks the output width in a filename — `photo.png` at 1280 px becomes
 * `photo-1280.png`, which is what people expect on disk.
 */
export function withWidthSuffix(filename: string, width: number): string {
  if (!Number.isFinite(width) || width <= 0) {
    return filename;
  }

  const dotIndex = filename.lastIndexOf('.');
  const hasExtension = dotIndex > 0;
  const stem = hasExtension ? filename.slice(0, dotIndex) : filename;
  const extension = hasExtension ? filename.slice(dotIndex) : '';
  const suffix = `-${Math.round(width)}`;

  return stem.endsWith(suffix) ? filename : `${stem}${suffix}${extension}`;
}

/** Converts the slider percentage into the 0–1 fraction `toBlob` wants. */
export function qualityFraction(percent: number): number {
  if (!Number.isFinite(percent)) {
    return DEFAULT_QUALITY_PERCENT / 100;
  }

  const clamped = Math.min(MAX_QUALITY_PERCENT, Math.max(MIN_QUALITY_PERCENT, percent));
  return Math.round(clamped) / 100;
}

/**
 * Percentage of bytes saved. Negative when the output grew — the caller is
 * expected to say so out loud rather than show a negative saving.
 */
export function savedPercent(beforeBytes: number, afterBytes: number): number {
  if (
    !Number.isFinite(beforeBytes) ||
    !Number.isFinite(afterBytes) ||
    beforeBytes <= 0
  ) {
    return 0;
  }

  return Math.round((1 - afterBytes / beforeBytes) * 100);
}

/**
 * Max width and max height for a preset. Both sides are the preset size, so
 * the picture fits a square box and the longer edge becomes that number;
 * `original` clears both limits.
 */
export function presetDimensions(presetId: PresetId): SizeBounds {
  switch (presetId) {
    case 'hero':
      return { maxWidth: 1920, maxHeight: 1920 };
    case 'page':
      return { maxWidth: 1280, maxHeight: 1280 };
    case 'email':
      return { maxWidth: 800, maxHeight: 800 };
    case 'thumb':
      return { maxWidth: 400, maxHeight: 400 };
    case 'original':
    default:
      return { maxWidth: 0, maxHeight: 0 };
  }
}

/** Pixel count in megapixels, rounded to one decimal for the warning copy. */
export function megapixels(width: number, height: number): number {
  const total = positiveOr(width, 0) * positiveOr(height, 0);
  return Math.round((total / 1_000_000) * 10) / 10;
}

/** True when either edge is past what a canvas can allocate. */
export function exceedsCanvasLimit(dimensions: Dimensions): boolean {
  return dimensions.width > MAX_CANVAS_EDGE || dimensions.height > MAX_CANVAS_EDGE;
}

function positiveOr(value: number, fallback: number): number {
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

/** Strips the characters that make a download name awkward on disk. */
function sanitizeStem(stem: string): string {
  // Characters Windows forbids, plus any control character that would hide
  // the rest of the name in a file dialog.
  const withoutReserved = stem.replace(/[\\/:*?"<>|]/g, '-');

  return [...withoutReserved]
    .filter((character) => {
      const code = character.codePointAt(0) ?? 0;
      return code > 0x1f && code !== 0x7f;
    })
    .join('')
    .trim();
}
