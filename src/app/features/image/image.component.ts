import {
  Component,
  computed,
  effect,
  ElementRef,
  OnDestroy,
  signal,
  viewChild,
} from '@angular/core';
import { FontAwesomeModule } from '@fortawesome/angular-fontawesome';
import {
  faCircleCheck,
  faDownload,
  faFileArrowUp,
  faImage,
  faLock,
  faTrashCan,
  faTriangleExclamation,
} from '@fortawesome/free-solid-svg-icons';
import { TranslatePipe } from '@ngx-translate/core';

import { ToolShellComponent } from '../../shared/ui/tool-shell/tool-shell.component';
import {
  DEFAULT_QUALITY_PERCENT,
  Dimensions,
  FormatDescription,
  LARGE_IMAGE_MEGAPIXELS,
  MAX_QUALITY_PERCENT,
  MIN_QUALITY_PERCENT,
  OutputFormat,
  PresetId,
  describeFormat,
  exceedsCanvasLimit,
  extensionFor,
  fitWithin,
  formatBytes,
  megapixels,
  outputFilename,
  parseBound,
  presetDimensions,
  qualityFraction,
  savedPercent,
  withWidthSuffix,
} from './image.utils';

/** The decoded picture, plus the source size it came from. */
interface SourceImage {
  readonly name: string;
  readonly bytes: number;
  readonly type: string;
  readonly width: number;
  readonly height: number;
}

/** A finished encode, ready to preview and download. */
interface OutputImage {
  readonly url: string;
  readonly width: number;
  readonly height: number;
  readonly bytes: number;
  readonly mime: string;
}

interface SizeChange {
  readonly kind: 'smaller' | 'same' | 'bigger';
  readonly percent: number;
}

/** A drawable source: an `ImageBitmap` when we could make one, else an `<img>`. */
interface DecodedImage {
  readonly source: CanvasImageSource;
  readonly width: number;
  readonly height: number;
  readonly release: () => void;
}

/** Everything one render pass needs, captured so a stale pass can be dropped. */
interface RenderRequest {
  readonly source: SourceImage;
  readonly target: Dimensions;
  readonly format: OutputFormat;
  readonly quality: number;
}

interface FormatOption {
  readonly id: OutputFormat;
  readonly labelKey: string;
}

interface PresetOption {
  readonly id: PresetId;
  readonly labelKey: string;
}

/** Long enough to swallow a slider drag, short enough to feel instant. */
const RENDER_DEBOUNCE_MS = 180;

/**
 * Image compressor and resizer. One image at a time, entirely in the browser:
 * the file is decoded locally, drawn onto a canvas at the target size and
 * re-encoded with `toBlob`. Nothing is uploaded, and every object URL this
 * page creates is revoked again.
 */
@Component({
  selector: 'app-image',
  standalone: true,
  imports: [FontAwesomeModule, TranslatePipe, ToolShellComponent],
  templateUrl: './image.component.html',
  styleUrl: './image.component.scss',
})
export class ImageComponent implements OnDestroy {
  protected readonly icons = {
    faFileArrowUp,
    faDownload,
    faTrashCan,
    faImage,
    faLock,
    faCircleCheck,
    faTriangleExclamation,
  };

  protected readonly minQuality = MIN_QUALITY_PERCENT;
  protected readonly maxQuality = MAX_QUALITY_PERCENT;

  protected readonly formatOptions: readonly FormatOption[] = [
    { id: 'original', labelKey: 'IMAGE.FORMAT_ORIGINAL' },
    { id: 'jpeg', labelKey: 'IMAGE.FORMAT_JPEG' },
    { id: 'webp', labelKey: 'IMAGE.FORMAT_WEBP' },
    { id: 'png', labelKey: 'IMAGE.FORMAT_PNG' },
  ];

  protected readonly presetOptions: readonly PresetOption[] = [
    { id: 'original', labelKey: 'IMAGE.PRESET_ORIGINAL' },
    { id: 'hero', labelKey: 'IMAGE.PRESET_HERO' },
    { id: 'page', labelKey: 'IMAGE.PRESET_PAGE' },
    { id: 'email', labelKey: 'IMAGE.PRESET_EMAIL' },
    { id: 'thumb', labelKey: 'IMAGE.PRESET_THUMB' },
  ];

  /** `empty` covers both "nothing chosen" and "chosen but unreadable". */
  protected readonly status = signal<'empty' | 'decoding' | 'ready'>('empty');
  protected readonly errorKey = signal('');
  protected readonly busy = signal(false);
  protected readonly dragging = signal(false);
  protected readonly source = signal<SourceImage | null>(null);
  protected readonly sourceUrl = signal<string | null>(null);
  protected readonly output = signal<OutputImage | null>(null);
  protected readonly maxWidthInput = signal('');
  protected readonly maxHeightInput = signal('');
  protected readonly quality = signal(DEFAULT_QUALITY_PERCENT);
  protected readonly format = signal<OutputFormat>('original');
  protected readonly preset = signal<PresetId | 'custom'>('original');

  protected readonly description = computed<FormatDescription>(() =>
    describeFormat(this.format(), this.source()?.type ?? ''),
  );

  /** PNG (and any lossless source) has no quality dial to turn. */
  protected readonly lossy = computed(() => this.description().lossy);

  protected readonly target = computed<Dimensions>(() => {
    const source = this.source();
    if (!source) {
      return { width: 0, height: 0 };
    }

    return fitWithin(
      source.width,
      source.height,
      parseBound(this.maxWidthInput()),
      parseBound(this.maxHeightInput()),
    );
  });

  protected readonly tooLarge = computed(() => exceedsCanvasLimit(this.target()));

  /** True when the requested limits are looser than the picture, so nothing shrinks. */
  protected readonly keepsDimensions = computed(() => {
    const source = this.source();
    if (!source) {
      return false;
    }

    const target = this.target();
    return source.width === target.width && source.height === target.height;
  });

  protected readonly megapixelCount = computed(() => {
    const source = this.source();
    return source ? megapixels(source.width, source.height) : 0;
  });

  protected readonly hugeImage = computed(
    () => this.megapixelCount() > LARGE_IMAGE_MEGAPIXELS,
  );

  protected readonly sizeChange = computed<SizeChange | null>(() => {
    const source = this.source();
    const output = this.output();
    if (!source || !output) {
      return null;
    }

    const percent = savedPercent(source.bytes, output.bytes);
    if (output.bytes > source.bytes) {
      return { kind: 'bigger', percent: -percent };
    }
    if (output.bytes === source.bytes) {
      return { kind: 'same', percent: 0 };
    }

    return { kind: 'smaller', percent };
  });

  protected readonly downloadName = computed(() => {
    const source = this.source();
    const output = this.output();
    if (!source || !output) {
      return '';
    }

    return withWidthSuffix(this.nameForMime(output.mime), output.width);
  });

  /**
   * The single reactive input to a render. Any control that can change the
   * bytes gets read here, so one effect covers format, quality and size.
   */
  private readonly renderRequest = computed<RenderRequest | null>(() => {
    const source = this.source();
    if (!source || this.status() !== 'ready') {
      return null;
    }

    return {
      source,
      target: this.target(),
      format: this.format(),
      quality: this.quality(),
    };
  });

  private readonly picker = viewChild<ElementRef<HTMLInputElement>>('picker');

  private decoded: DecodedImage | null = null;
  private renderTimer: number | undefined;
  private renderToken = 0;
  private loadToken = 0;

  constructor() {
    effect(() => {
      if (this.renderRequest()) {
        this.scheduleRender();
      }
    });
  }

  ngOnDestroy(): void {
    this.releaseImage();
  }

  // ============================================================
  // Choosing a file
  // ============================================================

  protected openPicker(): void {
    this.picker()?.nativeElement.click();
  }

  protected onPickerChange(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0] ?? null;
    // Clearing the value lets the same file be picked again after an error.
    input.value = '';
    if (file) {
      void this.loadFile(file);
    }
  }

  protected onDragOver(event: DragEvent): void {
    event.preventDefault();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = 'copy';
    }
    this.dragging.set(true);
  }

  protected onDragLeave(event: DragEvent): void {
    // Moving onto the icon inside the box is not leaving the box.
    const box = event.currentTarget as Node | null;
    const next = event.relatedTarget as Node | null;
    if (box && next && box.contains(next)) {
      return;
    }

    this.dragging.set(false);
  }

  protected onDrop(event: DragEvent): void {
    event.preventDefault();
    this.dragging.set(false);

    const file = event.dataTransfer?.files?.[0] ?? null;
    if (file) {
      void this.loadFile(file);
    }
  }

  protected remove(): void {
    this.releaseImage();
    this.maxWidthInput.set('');
    this.maxHeightInput.set('');
    this.quality.set(DEFAULT_QUALITY_PERCENT);
    this.format.set('original');
    this.preset.set('original');
  }

  // ============================================================
  // Controls
  // ============================================================

  protected applyPreset(presetId: PresetId): void {
    const bounds = presetDimensions(presetId);
    this.preset.set(presetId);
    this.maxWidthInput.set(bounds.maxWidth > 0 ? String(bounds.maxWidth) : '');
    this.maxHeightInput.set(bounds.maxHeight > 0 ? String(bounds.maxHeight) : '');
  }

  protected onMaxWidthInput(event: Event): void {
    this.maxWidthInput.set((event.target as HTMLInputElement).value);
    this.preset.set('custom');
  }

  protected onMaxHeightInput(event: Event): void {
    this.maxHeightInput.set((event.target as HTMLInputElement).value);
    this.preset.set('custom');
  }

  protected onQualityInput(event: Event): void {
    this.quality.set(Number((event.target as HTMLInputElement).value));
  }

  protected onFormatChange(event: Event): void {
    this.format.set((event.target as HTMLSelectElement).value as OutputFormat);
  }

  protected fileSize(bytes: number): string {
    return formatBytes(bytes);
  }

  /**
   * The requested name, corrected to the type that actually came back: asked
   * for a format it cannot write, a browser quietly hands over PNG instead.
   */
  private nameForMime(mime: string): string {
    const source = this.source();
    if (!source) {
      return '';
    }

    const requested = outputFilename(source.name, this.format(), source.type);
    const actual = extensionFor(mime);

    return requested.endsWith(`.${actual}`)
      ? requested
      : requested.replace(/\.[^.]+$/, `.${actual}`);
  }

  // ============================================================
  // Decoding
  // ============================================================

  private async loadFile(file: File): Promise<void> {
    this.releaseImage();

    // A missing MIME type (some camera and chat exports) is not proof that the
    // file is not an image, so only a known non-image type is rejected here.
    if (file.type && !file.type.startsWith('image/')) {
      this.errorKey.set('IMAGE.ERROR_NOT_IMAGE');
      return;
    }

    const loadToken = ++this.loadToken;
    const url = URL.createObjectURL(file);
    this.sourceUrl.set(url);
    this.status.set('decoding');

    const decoded = await this.decode(file, url);

    // A second file arrived while this one was decoding.
    if (loadToken !== this.loadToken) {
      decoded?.release();
      return;
    }

    if (!decoded) {
      this.status.set('empty');
      this.errorKey.set('IMAGE.ERROR_DECODE');
      URL.revokeObjectURL(url);
      this.sourceUrl.set(null);
      return;
    }

    this.decoded = decoded;
    this.source.set({
      name: file.name,
      bytes: file.size,
      type: file.type,
      width: decoded.width,
      height: decoded.height,
    });
    this.status.set('ready');
  }

  /**
   * `createImageBitmap` with `imageOrientation: 'from-image'` bakes the EXIF
   * rotation in, so phone photos come out upright. Engines that reject the
   * options bag — or the call itself — fall back to a plain decode and then
   * to an `<img>`, which browsers already orient correctly.
   */
  private async decode(file: File, url: string): Promise<DecodedImage | null> {
    if (typeof createImageBitmap === 'function') {
      try {
        const bitmap = await createImageBitmap(file, {
          imageOrientation: 'from-image',
        });
        return this.fromBitmap(bitmap);
      } catch {
        // Unknown option or unsupported source type — try the plain call.
      }

      try {
        const bitmap = await createImageBitmap(file);
        return this.fromBitmap(bitmap);
      } catch {
        // Fall through to the <img> path below.
      }
    }

    const element = await this.loadElement(url);
    if (!element) {
      return null;
    }

    return {
      source: element,
      width: element.naturalWidth,
      height: element.naturalHeight,
      release: () => undefined,
    };
  }

  private fromBitmap(bitmap: ImageBitmap): DecodedImage {
    return {
      source: bitmap,
      width: bitmap.width,
      height: bitmap.height,
      release: () => bitmap.close(),
    };
  }

  private loadElement(url: string): Promise<HTMLImageElement | null> {
    return new Promise((resolve) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => resolve(null);
      element.src = url;
    });
  }

  // ============================================================
  // Encoding
  // ============================================================

  private scheduleRender(): void {
    window.clearTimeout(this.renderTimer);
    this.renderTimer = window.setTimeout(() => {
      void this.render();
    }, RENDER_DEBOUNCE_MS);
  }

  private async render(): Promise<void> {
    const request = this.renderRequest();
    const decoded = this.decoded;
    if (!request || !decoded) {
      return;
    }

    // The controls panel already explains this one, live.
    if (exceedsCanvasLimit(request.target)) {
      this.clearOutput();
      return;
    }

    const description = describeFormat(request.format, request.source.type);
    const token = ++this.renderToken;
    this.busy.set(true);

    try {
      const blob = await this.encode(
        decoded,
        request.target,
        description,
        qualityFraction(request.quality),
      );

      if (token !== this.renderToken) {
        return;
      }

      if (!blob) {
        this.clearOutput();
        this.errorKey.set('IMAGE.ERROR_ENCODE');
        return;
      }

      const previous = this.output()?.url;
      const url = URL.createObjectURL(blob);
      this.errorKey.set('');
      this.output.set({
        url,
        width: request.target.width,
        height: request.target.height,
        bytes: blob.size,
        // Browsers that cannot write the requested type return PNG instead.
        mime: blob.type || description.mime,
      });
      if (previous) {
        URL.revokeObjectURL(previous);
      }
    } catch {
      if (token === this.renderToken) {
        this.clearOutput();
        this.errorKey.set('IMAGE.ERROR_ENCODE');
      }
    } finally {
      if (token === this.renderToken) {
        this.busy.set(false);
      }
    }
  }

  private encode(
    decoded: DecodedImage,
    target: Dimensions,
    description: FormatDescription,
    quality: number,
  ): Promise<Blob | null> {
    const canvas = document.createElement('canvas');
    canvas.width = target.width;
    canvas.height = target.height;

    const context = canvas.getContext('2d');
    if (!context) {
      return Promise.resolve(null);
    }

    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';

    // Formats without an alpha channel would otherwise turn transparency black.
    if (!description.transparency) {
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, target.width, target.height);
    }

    this.drawScaled(context, decoded, target);

    return new Promise((resolve) => {
      canvas.toBlob(
        (blob) => resolve(blob),
        description.mime,
        description.lossy ? quality : undefined,
      );
    });
  }

  /**
   * Big downscales are halved repeatedly before the final draw: one huge
   * `drawImage` step throws away pixels and looks ragged.
   */
  private drawScaled(
    context: CanvasRenderingContext2D,
    decoded: DecodedImage,
    target: Dimensions,
  ): void {
    let source: CanvasImageSource = decoded.source;
    let sourceWidth = decoded.width;
    let sourceHeight = decoded.height;

    while (sourceWidth > target.width * 2 && sourceHeight > target.height * 2) {
      const stepWidth = Math.max(target.width, Math.round(sourceWidth / 2));
      const stepHeight = Math.max(target.height, Math.round(sourceHeight / 2));

      const step = document.createElement('canvas');
      step.width = stepWidth;
      step.height = stepHeight;

      const stepContext = step.getContext('2d');
      if (!stepContext) {
        break;
      }

      stepContext.imageSmoothingEnabled = true;
      stepContext.imageSmoothingQuality = 'high';
      stepContext.drawImage(source, 0, 0, stepWidth, stepHeight);

      source = step;
      sourceWidth = stepWidth;
      sourceHeight = stepHeight;
    }

    context.drawImage(source, 0, 0, target.width, target.height);
  }

  // ============================================================
  // Teardown
  // ============================================================

  /** Drops the current picture and its object URLs, but keeps the settings. */
  private releaseImage(): void {
    window.clearTimeout(this.renderTimer);
    this.renderTimer = undefined;
    this.renderToken += 1;
    this.loadToken += 1;

    this.decoded?.release();
    this.decoded = null;

    this.clearOutput();

    const sourceUrl = this.sourceUrl();
    if (sourceUrl) {
      URL.revokeObjectURL(sourceUrl);
    }
    this.sourceUrl.set(null);

    this.source.set(null);
    this.status.set('empty');
    this.errorKey.set('');
    this.busy.set(false);
    this.dragging.set(false);
  }

  private clearOutput(): void {
    const url = this.output()?.url;
    if (url) {
      URL.revokeObjectURL(url);
    }
    this.output.set(null);
  }
}
