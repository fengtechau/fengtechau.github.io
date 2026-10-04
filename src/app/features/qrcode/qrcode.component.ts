import {
  Component,
  ElementRef,
  OnDestroy,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { FontAwesomeModule } from '@fortawesome/angular-fontawesome';
import {
  faCopy,
  faCircleInfo,
  faDownload,
  faTriangleExclamation,
  faCheck,
  faImage,
} from '@fortawesome/free-solid-svg-icons';
import { TranslatePipe } from '@ngx-translate/core';
// Namespace import: under `platform: 'browser'` esbuild resolves `qrcode` to
// ./lib/browser.js (the package `browser` field), which exports toCanvas and
// toString via CommonJS, so the namespace form is the one that actually works.
import * as QRCode from 'qrcode';

import { ClipboardService } from '../../core/services/clipboard.service';
import { ToolShellComponent } from '../../shared/ui/tool-shell/tool-shell.component';
import {
  QrContentType,
  QrErrorCorrection,
  QrFormValues,
  QrPayloadError,
  WifiSecurity,
  downloadFilename,
  payloadFor,
} from './qrcode.utils';

/** How long to wait after the last keystroke before re-encoding. */
const RENDER_DEBOUNCE_MS = 140;

/** Default canvas edge, in CSS pixels. */
const DEFAULT_SIZE = 320;

/**
 * Fully transparent light modules.
 *
 * Must be 8-digit hex: `qrcode` parses the colour itself and rejects any CSS
 * functional notation (`rgba(0,0,0,0)` throws "Invalid hex color").
 */
const TRANSPARENT = '#00000000';

/**
 * True when the browser can put an image on the clipboard.
 *
 * `navigator.clipboard.write` with a `ClipboardItem` needs a secure context
 * and Safari only shipped it in 13.1, so the copy button is hidden rather
 * than shown broken.
 */
const CAN_COPY_IMAGE =
  typeof navigator !== 'undefined' &&
  typeof navigator.clipboard?.write === 'function' &&
  typeof window !== 'undefined' &&
  'ClipboardItem' in window;

@Component({
  selector: 'app-qrcode',
  standalone: true,
  imports: [FontAwesomeModule, TranslatePipe, ToolShellComponent],
  templateUrl: './qrcode.component.html',
  styleUrl: './qrcode.component.scss',
})
export class QrcodeComponent implements OnDestroy {
  private readonly clipboard = inject(ClipboardService);

  protected readonly icons = {
    faCopy,
    faCircleInfo,
    faDownload,
    faTriangleExclamation,
    faCheck,
    faImage,
  };

  /** Ordered content types for the segmented selector. */
  protected readonly contentTypes: readonly QrContentType[] = [
    'url',
    'text',
    'wifi',
    'contact',
    'email',
    'sms',
    'phone',
  ];

  protected readonly wifiSecurities: readonly WifiSecurity[] = ['WPA', 'WEP', 'nopass'];

  protected readonly correctionLevels: readonly QrErrorCorrection[] = [
    'L',
    'M',
    'Q',
    'H',
  ];

  protected readonly canCopyImage = CAN_COPY_IMAGE;

  // Content type + fields -----------------------------------------------
  readonly contentType = signal<QrContentType>('url');
  readonly url = signal('https://fengtech.au');
  readonly text = signal('');
  readonly wifiSsid = signal('');
  readonly wifiPassword = signal('');
  readonly wifiSecurity = signal<WifiSecurity>('WPA');
  readonly wifiHidden = signal(false);
  readonly contactName = signal('');
  readonly contactOrg = signal('');
  readonly contactTitle = signal('');
  readonly contactPhone = signal('');
  readonly contactEmail = signal('');
  readonly contactWebsite = signal('');
  readonly contactStreet = signal('');
  readonly contactUnit = signal('');
  readonly emailTo = signal('');
  readonly emailSubject = signal('');
  readonly emailBody = signal('');
  readonly smsNumber = signal('');
  readonly smsMessage = signal('');
  readonly phoneNumber = signal('');

  // Appearance -----------------------------------------------------------
  readonly size = signal(DEFAULT_SIZE);
  readonly margin = signal(2);
  readonly correctLevel = signal<QrErrorCorrection>('M');
  readonly darkColor = signal('#000000');
  readonly lightColor = signal('#ffffff');
  readonly transparent = signal(false);

  /**
   * True when the current payload exists but the encoder refused it — in
   * practice, more text than a QR symbol can hold.
   */
  readonly renderFailed = signal(false);
  readonly copiedImage = signal(false);

  private readonly canvasRef = viewChild<ElementRef<HTMLCanvasElement>>('canvas');

  private debounceTimer: number | undefined;
  private copyTimer: number | undefined;

  /** Every field the payload builders read, as one comparable object. */
  readonly formValues = computed<QrFormValues>(() => ({
    url: this.url(),
    text: this.text(),
    wifiSsid: this.wifiSsid(),
    wifiPassword: this.wifiPassword(),
    wifiSecurity: this.wifiSecurity(),
    wifiHidden: this.wifiHidden(),
    contactName: this.contactName(),
    contactOrg: this.contactOrg(),
    contactTitle: this.contactTitle(),
    contactPhone: this.contactPhone(),
    contactEmail: this.contactEmail(),
    contactWebsite: this.contactWebsite(),
    contactStreet: this.contactStreet(),
    contactUnit: this.contactUnit(),
    emailTo: this.emailTo(),
    emailSubject: this.emailSubject(),
    emailBody: this.emailBody(),
    smsNumber: this.smsNumber(),
    smsMessage: this.smsMessage(),
    phoneNumber: this.phoneNumber(),
  }));

  /**
   * The exact string that goes into the code, or a failure carrying the
   * explanation (`errorKey`) while a required field is still empty.
   */
  private readonly payloadResult = computed<
    { ok: true; value: string } | { ok: false; errorKey: string }
  >(() => {
    try {
      return { ok: true, value: payloadFor(this.contentType(), this.formValues()) };
    } catch (error) {
      const errorKey =
        error instanceof QrPayloadError ? error.message : 'QR.ERROR_GENERIC';
      return { ok: false, errorKey };
    }
  });

  readonly payload = computed(() => {
    const result = this.payloadResult();
    return result.ok ? result.value : '';
  });

  readonly errorKey = computed(() => {
    const result = this.payloadResult();
    return result.ok ? '' : result.errorKey;
  });

  readonly hasPayload = computed(() => this.payloadResult().ok);
  readonly charCount = computed(() => this.payload().length);

  /** Inline explanation of what the chosen correction level costs and buys. */
  readonly correctionHintKey = computed(
    () => `QR.CORRECTION_HINT_${this.correctLevel()}`,
  );

  /**
   * Background colour handed to the encoder.
   *
   * The frame keeps the opaque colour so the preview still looks like a real
   * code; only the encoded output goes transparent.
   */
  readonly effectiveLightColor = computed(() =>
    this.transparent() ? TRANSPARENT : this.lightColor(),
  );

  /** Colour for the preview frame, which cannot use 8-digit hex reliably. */
  readonly frameColor = computed(() =>
    this.transparent() ? 'transparent' : this.lightColor(),
  );

  constructor() {
    // Re-render on any input that changes the payload or the picture. Reads
    // are explicit so the dependency list is obvious; the debounced render
    // itself runs untracked.
    effect(() => {
      this.contentType();
      this.formValues();
      this.size();
      this.margin();
      this.correctLevel();
      this.darkColor();
      this.lightColor();
      this.transparent();
      this.canvasRef();
      untracked(() => this.scheduleRender());
    });
  }

  /** Stops pending debounce timers when the user navigates away. */
  ngOnDestroy(): void {
    window.clearTimeout(this.debounceTimer);
    window.clearTimeout(this.copyTimer);
  }

  protected descriptionKey(type: QrContentType): string {
    return `QR.TYPE_${type.toUpperCase()}_DESC`;
  }

  protected typeKey(type: QrContentType): string {
    return `QR.TYPE_${type.toUpperCase()}`;
  }

  protected selectType(type: QrContentType): void {
    this.contentType.set(type);
  }

  /** Left/right arrow navigation for the tab strip. */
  protected onTypeKeydown(event: KeyboardEvent, type: QrContentType): void {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (step === 0) {
      return;
    }
    event.preventDefault();
    const types = this.contentTypes;
    const index = types.indexOf(type);
    const next = types[(index + step + types.length) % types.length];
    this.selectType(next);
    const targetId = `qr-tab-${next}`;
    document.getElementById(targetId)?.focus();
  }

  protected onSizeInput(event: Event): void {
    this.size.set(this.numberFrom(event, DEFAULT_SIZE, 128, 1024));
  }

  protected onMarginInput(event: Event): void {
    this.margin.set(this.numberFrom(event, 2, 0, 8));
  }

  protected onCorrectLevelChange(event: Event): void {
    const value = (event.target as HTMLSelectElement).value;
    if (value === 'L' || value === 'M' || value === 'Q' || value === 'H') {
      this.correctLevel.set(value);
    }
  }

  protected onWifiSecurityChange(event: Event): void {
    const value = (event.target as HTMLSelectElement).value;
    if (value === 'WPA' || value === 'WEP' || value === 'nopass') {
      this.wifiSecurity.set(value);
    }
  }

  protected onCheckboxChange(
    event: Event,
    setter: { set(value: boolean): void },
  ): void {
    setter.set((event.target as HTMLInputElement).checked);
  }

  protected onTextInput(event: Event, setter: { set(value: string): void }): void {
    setter.set((event.target as HTMLInputElement | HTMLTextAreaElement).value);
  }

  // Rendering ------------------------------------------------------------

  private scheduleRender(): void {
    window.clearTimeout(this.debounceTimer);
    this.debounceTimer = window.setTimeout(
      () => void this.render(),
      RENDER_DEBOUNCE_MS,
    );
  }

  private async render(): Promise<void> {
    const canvas = this.canvasRef()?.nativeElement;
    if (!canvas) {
      return;
    }

    const payload = untracked(() => this.payload());
    this.clearCanvas(canvas);

    if (!payload) {
      this.renderFailed.set(false);
      return;
    }

    try {
      await QRCode.toCanvas(canvas, payload, this.encoderOptions());
      this.renderFailed.set(false);
    } catch {
      // Content too long for a QR symbol (or a canvas that refused to draw).
      this.clearCanvas(canvas);
      this.renderFailed.set(true);
    }
  }

  /** toCanvas paints the background, so stale pixels must go first. */
  private clearCanvas(canvas: HTMLCanvasElement): void {
    const context = canvas.getContext('2d');
    context?.clearRect(0, 0, canvas.width, canvas.height);
  }

  private encoderOptions(): QRCode.QRCodeRenderersOptions {
    return {
      errorCorrectionLevel: this.correctLevel(),
      width: this.size(),
      margin: this.margin(),
      color: {
        dark: this.darkColor(),
        light: this.effectiveLightColor(),
      },
    };
  }

  // Downloads ------------------------------------------------------------

  async downloadPng(): Promise<void> {
    const canvas = this.canvasRef()?.nativeElement;
    // `renderFailed` matters as much as `hasPayload`: after an encoder failure
    // the canvas has already been cleared, so downloading would save a blank
    // PNG under a plausible filename.
    if (!canvas || !this.hasPayload() || this.renderFailed()) {
      return;
    }

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((result) => resolve(result), 'image/png'),
    );
    if (!blob) {
      this.renderFailed.set(true);
      return;
    }
    this.saveBlob(blob, downloadFilename(this.contentType(), this.formValues(), 'png'));
  }

  async downloadSvg(): Promise<void> {
    if (!this.hasPayload() || this.renderFailed()) {
      return;
    }

    let svg: string;
    try {
      svg = await QRCode.toString(this.payload(), {
        type: 'svg',
        errorCorrectionLevel: this.correctLevel(),
        margin: this.margin(),
        width: this.size(),
        color: {
          dark: this.darkColor(),
          light: this.effectiveLightColor(),
        },
      });
    } catch {
      // The encoder rejects payloads too large for the chosen level; show the
      // same failure state the preview uses rather than rejecting into the void.
      this.renderFailed.set(true);
      return;
    }

    this.saveBlob(
      new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }),
      downloadFilename(this.contentType(), this.formValues(), 'svg'),
    );
  }

  private saveBlob(blob: Blob, filename: string): void {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.rel = 'noopener';
    document.body.appendChild(link);
    link.click();
    link.remove();
    // Give the browser a moment to start the download before revoking.
    window.setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  /** Copies the rendered PNG; only offered when the API exists. */
  async copyImage(): Promise<void> {
    if (!this.canCopyImage || !this.hasPayload()) {
      return;
    }

    const canvas = this.canvasRef()?.nativeElement;
    if (!canvas) {
      return;
    }

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((result) => resolve(result), 'image/png'),
    );
    if (!blob) {
      return;
    }

    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      this.copiedImage.set(true);
      window.clearTimeout(this.copyTimer);
      this.copyTimer = window.setTimeout(() => this.copiedImage.set(false), 1700);
    } catch {
      // Clipboard write can be refused (permissions, focus); stay silent.
    }
  }

  /** Copies the encoded payload text through the shared service. */
  async copyPayload(): Promise<void> {
    if (!this.hasPayload()) {
      return;
    }
    await this.clipboard.copyWithFeedback(this.payload(), 'payload');
  }

  protected readonly payloadCopied = computed(() => this.clipboard.isCopied('payload'));

  // Small helpers --------------------------------------------------------

  private numberFrom(event: Event, fallback: number, min: number, max: number): number {
    const raw = Number((event.target as HTMLInputElement).value);
    if (!Number.isFinite(raw)) {
      return fallback;
    }
    return Math.min(max, Math.max(min, Math.round(raw)));
  }
}
