import {
  Component,
  computed,
  ElementRef,
  inject,
  OnDestroy,
  OnInit,
  signal,
  viewChild,
  viewChildren,
} from '@angular/core';
import { FontAwesomeModule } from '@fortawesome/angular-fontawesome';
import {
  faCheck,
  faCircleCheck,
  faCircleXmark,
  faCopy,
  faFileArrowUp,
  faShieldHalved,
  faTriangleExclamation,
} from '@fortawesome/free-solid-svg-icons';
import { TranslatePipe } from '@ngx-translate/core';

import { ClipboardService } from '../../core/services/clipboard.service';
import { ToolShellComponent } from '../../shared/ui/tool-shell/tool-shell.component';
import {
  HASH_ALGORITHMS,
  type FileLike,
  HashAlgorithm,
  LARGE_FILE_WARN_BYTES,
  bytesToHex,
  describeFile,
  detectAlgorithm,
  hexLengthFor,
  isHexDigest,
  normaliseDigest,
} from './hash.utils';

type SourceTab = 'text' | 'file';

type DigestMap = Readonly<Record<HashAlgorithm, string>>;

type VerifyState = 'idle' | 'invalid' | 'length' | 'no-source' | 'match' | 'mismatch';

interface DigestRow {
  readonly id: HashAlgorithm;
  readonly labelKey: string;
  readonly hex: string;
  readonly display: string;
}

/** Typing pause before the digests are recomputed. */
const TEXT_DEBOUNCE_MS = 150;

/** Shown on first paint so the tool is useful before anyone types. */
const SAMPLE_TEXT = 'The quick brown fox jumps over the lazy dog';

const EMPTY_DIGESTS: DigestMap = {
  'SHA-256': '',
  'SHA-1': '',
  'SHA-384': '',
  'SHA-512': '',
};

const TAB_ORDER: readonly SourceTab[] = ['text', 'file'];

/**
 * `crypto.subtle` only exists on a secure origin, so this is asked once and
 * the answer gates the whole UI.
 */
function subtleCrypto(): SubtleCrypto | null {
  const webCrypto = globalThis.crypto;
  if (!webCrypto || typeof webCrypto.subtle?.digest !== 'function') {
    return null;
  }
  return webCrypto.subtle;
}

/**
 * Text and file digests for SHA-256, SHA-1, SHA-384 and SHA-512, plus a
 * compare box for a digest that came from somewhere else. Everything runs
 * locally through WebCrypto; no byte ever leaves the page.
 */
@Component({
  selector: 'app-hash',
  standalone: true,
  imports: [FontAwesomeModule, TranslatePipe, ToolShellComponent],
  templateUrl: './hash.component.html',
  styleUrl: './hash.component.scss',
})
export class HashComponent implements OnInit, OnDestroy {
  private readonly clipboard = inject(ClipboardService);
  private readonly subtle = subtleCrypto();
  private readonly encoder = new TextEncoder();
  private readonly tabButtons = viewChildren<ElementRef<HTMLButtonElement>>('tabBtn');
  private readonly filePicker = viewChild<ElementRef<HTMLInputElement>>('fileInput');

  protected readonly icons = {
    faCheck,
    faCircleCheck,
    faCircleXmark,
    faCopy,
    faFileArrowUp,
    faShieldHalved,
    faTriangleExclamation,
  };

  protected readonly algorithms = HASH_ALGORITHMS;

  protected readonly supported = this.subtle !== null;

  protected readonly activeTab = signal<SourceTab>('text');
  protected readonly uppercase = signal(false);

  protected readonly text = signal(SAMPLE_TEXT);
  protected readonly textDigests = signal<DigestMap>(EMPTY_DIGESTS);
  protected readonly textError = signal<string | null>(null);

  protected readonly fileMeta = signal<FileLike | null>(null);
  protected readonly fileDigests = signal<DigestMap>(EMPTY_DIGESTS);
  protected readonly fileBusy = signal(false);
  protected readonly fileError = signal<string | null>(null);
  protected readonly dragOver = signal(false);

  protected readonly expected = signal('');
  protected readonly verifyAlgorithm = signal<HashAlgorithm>('SHA-256');
  protected readonly detectedAlgorithm = signal<HashAlgorithm | null>(null);

  /** Bumped for every text hash so a slow digest cannot overwrite a newer one. */
  private textRequest = 0;
  private textTimer: number | undefined;

  /** Same guard for files: picks and drops can overlap. */
  private fileRequest = 0;

  protected readonly hasText = computed(() => this.text().length > 0);
  protected readonly textChars = computed(() => Array.from(this.text()).length);
  protected readonly textBytes = computed(
    () => this.encoder.encode(this.text()).length,
  );
  protected readonly sampleLoaded = computed(() => this.text() === SAMPLE_TEXT);

  protected readonly textRows = computed(() => this.buildRows(this.textDigests()));
  protected readonly fileRows = computed(() => this.buildRows(this.fileDigests()));

  /** True once the current text has been digested, so copy-all is never a no-op. */
  protected readonly textDigested = computed(
    () => this.textDigests()['SHA-256'].length > 0,
  );

  protected readonly fileDescription = computed(() => {
    const meta = this.fileMeta();
    return meta ? describeFile(meta) : '';
  });

  protected readonly largeFile = computed(
    () => (this.fileMeta()?.size ?? 0) > LARGE_FILE_WARN_BYTES,
  );

  /** True once a file has been digested, so a read failure shows no empty rows. */
  protected readonly fileDigested = computed(
    () => this.fileDigests()['SHA-256'].length > 0,
  );

  /** Digests of whatever the current tab is hashing — the compare target. */
  protected readonly activeDigest = computed(
    () => this.digestsForTab()[this.verifyAlgorithm()],
  );

  protected readonly expectedLength = computed(() =>
    hexLengthFor(this.verifyAlgorithm()),
  );

  protected readonly normalisedExpected = computed(() =>
    normaliseDigest(this.expected()),
  );

  /** A digest whose length names a different algorithm than the one selected. */
  protected readonly detectedMismatch = computed(() => {
    const detected = this.detectedAlgorithm();
    return detected && detected !== this.verifyAlgorithm() ? detected : null;
  });

  protected readonly verifyState = computed<VerifyState>(() => {
    if (!this.expected().trim()) {
      return 'idle';
    }

    const hex = this.normalisedExpected();
    if (!isHexDigest(hex)) {
      return 'invalid';
    }
    if (hex.length !== this.expectedLength()) {
      return 'length';
    }
    if (!this.activeDigest()) {
      return 'no-source';
    }

    return this.activeDigest() === hex ? 'match' : 'mismatch';
  });

  ngOnInit(): void {
    void this.hashText();
  }

  ngOnDestroy(): void {
    window.clearTimeout(this.textTimer);
  }

  // -- Text tab ------------------------------------------------------------

  protected onTextInput(event: Event): void {
    this.text.set((event.target as HTMLTextAreaElement).value);
    window.clearTimeout(this.textTimer);
    this.textTimer = window.setTimeout(() => void this.hashText(), TEXT_DEBOUNCE_MS);
  }

  protected clearText(): void {
    this.textRequest += 1;
    window.clearTimeout(this.textTimer);
    this.text.set('');
    this.textDigests.set(EMPTY_DIGESTS);
  }

  protected loadSample(): void {
    window.clearTimeout(this.textTimer);
    this.text.set(SAMPLE_TEXT);
    void this.hashText();
  }

  protected onUppercaseChange(event: Event): void {
    this.uppercase.set((event.target as HTMLInputElement).checked);
  }

  // -- File tab ------------------------------------------------------------

  protected openPicker(): void {
    this.filePicker()?.nativeElement.click();
  }

  protected onFilePicked(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (file) {
      void this.hashFile(file);
    }
    // Allows picking the same file again after a reset.
    input.value = '';
  }

  protected onDragOver(event: DragEvent): void {
    event.preventDefault();
    this.dragOver.set(true);
  }

  protected onDragLeave(event: DragEvent): void {
    const leaving = event.relatedTarget as Node | null;
    const zone = event.currentTarget as Node | null;
    if (leaving && zone?.contains(leaving)) {
      return;
    }
    this.dragOver.set(false);
  }

  protected onDrop(event: DragEvent): void {
    event.preventDefault();
    this.dragOver.set(false);

    const file = event.dataTransfer?.files?.[0];
    if (file) {
      void this.hashFile(file);
      return;
    }
    this.fileError.set('HASH.DROP_EMPTY');
  }

  protected clearFile(): void {
    this.fileRequest += 1;
    this.fileMeta.set(null);
    this.fileDigests.set(EMPTY_DIGESTS);
    this.fileError.set(null);
    this.fileBusy.set(false);
  }

  // -- Compare -------------------------------------------------------------

  protected onExpectedInput(event: Event): void {
    const value = (event.target as HTMLInputElement).value;
    this.expected.set(value);

    const detected = detectAlgorithm(value);
    this.detectedAlgorithm.set(detected);
    if (detected) {
      this.verifyAlgorithm.set(detected);
    }
  }

  protected onAlgorithmChange(event: Event): void {
    this.verifyAlgorithm.set(
      (event.target as HTMLSelectElement).value as HashAlgorithm,
    );
  }

  // -- Tabs ----------------------------------------------------------------

  protected selectTab(tab: SourceTab): void {
    this.activeTab.set(tab);
  }

  protected onTabKeydown(event: KeyboardEvent, index: number): void {
    let next: number;

    switch (event.key) {
      case 'ArrowRight':
      case 'ArrowDown':
        next = (index + 1) % TAB_ORDER.length;
        break;
      case 'ArrowLeft':
      case 'ArrowUp':
        next = (index - 1 + TAB_ORDER.length) % TAB_ORDER.length;
        break;
      case 'Home':
        next = 0;
        break;
      case 'End':
        next = TAB_ORDER.length - 1;
        break;
      default:
        return;
    }

    event.preventDefault();
    this.activeTab.set(TAB_ORDER[next]);
    this.tabButtons()[next]?.nativeElement.focus();
  }

  // -- Clipboard -----------------------------------------------------------

  protected copy(value: string, key: string): void {
    if (!value) {
      return;
    }
    void this.clipboard.copyWithFeedback(value, key);
  }

  protected copyAll(rows: readonly DigestRow[], key: string): void {
    const text = rows
      .filter((row) => row.hex)
      .map((row) => `${row.id}  ${row.display}`)
      .join('\n');

    if (!text) {
      return;
    }
    void this.clipboard.copyWithFeedback(text, key);
  }

  protected isCopied(key: string): boolean {
    return this.clipboard.isCopied(key);
  }

  // -- Internals -----------------------------------------------------------

  private digestsForTab(): DigestMap {
    return this.activeTab() === 'file' ? this.fileDigests() : this.textDigests();
  }

  private buildRows(digests: DigestMap): DigestRow[] {
    const upper = this.uppercase();

    return HASH_ALGORITHMS.map((algorithm) => {
      const hex = digests[algorithm.id];
      return {
        id: algorithm.id,
        labelKey: algorithm.labelKey,
        hex,
        display: upper ? hex.toUpperCase() : hex,
      };
    });
  }

  private async hashText(): Promise<void> {
    const subtle = this.subtle;
    if (!subtle) {
      return;
    }

    const request = (this.textRequest += 1);
    const value = this.text();
    if (!value) {
      this.textDigests.set(EMPTY_DIGESTS);
      this.textError.set(null);
      return;
    }

    // `hashFile` maps a digest failure to a message; the text path needs the
    // same treatment, because `crypto.subtle` can reject (a policy that
    // disables an algorithm, an allocation failure) and an unhandled rejection
    // would simply leave the rows blank.
    try {
      const digests = await this.digest(this.encoder.encode(value), subtle);
      if (request !== this.textRequest) {
        return;
      }
      this.textDigests.set(digests);
      this.textError.set(null);
    } catch {
      if (request !== this.textRequest) {
        return;
      }
      this.textDigests.set(EMPTY_DIGESTS);
      this.textError.set('HASH.TEXT_ERROR');
    }
  }

  private async hashFile(file: File): Promise<void> {
    const subtle = this.subtle;
    if (!subtle) {
      return;
    }

    const request = (this.fileRequest += 1);
    this.fileMeta.set({ name: file.name, size: file.size, type: file.type });
    this.fileDigests.set(EMPTY_DIGESTS);
    this.fileError.set(null);
    this.fileBusy.set(true);

    try {
      const buffer = await file.arrayBuffer();
      if (request !== this.fileRequest) {
        return;
      }
      const digests = await this.digest(new Uint8Array(buffer), subtle);
      if (request !== this.fileRequest) {
        return;
      }
      this.fileDigests.set(digests);
    } catch {
      if (request === this.fileRequest) {
        this.fileError.set('HASH.FILE_ERROR');
      }
    } finally {
      if (request === this.fileRequest) {
        this.fileBusy.set(false);
      }
    }
  }

  private async digest(
    bytes: Uint8Array<ArrayBuffer>,
    subtle: SubtleCrypto,
  ): Promise<DigestMap> {
    const digests: Record<HashAlgorithm, string> = { ...EMPTY_DIGESTS };

    for (const algorithm of HASH_ALGORITHMS) {
      const buffer = await subtle.digest(algorithm.id, bytes);
      digests[algorithm.id] = bytesToHex(new Uint8Array(buffer));
    }

    return digests;
  }
}
