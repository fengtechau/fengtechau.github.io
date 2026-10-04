import { Component, computed, inject, signal } from '@angular/core';
import { FontAwesomeModule } from '@fortawesome/angular-fontawesome';
import {
  faArrowsRotate,
  faCheck,
  faCopy,
  faKey,
  faShieldHalved,
  faTriangleExclamation,
} from '@fortawesome/free-solid-svg-icons';
import { TranslatePipe } from '@ngx-translate/core';

import { ClipboardService } from '../../core/services/clipboard.service';
import { ToolShellComponent } from '../../shared/ui/tool-shell/tool-shell.component';
import {
  CHARSET_IDS,
  DEFAULT_BATCH_SIZE,
  DEFAULT_PASSPHRASE_WORDS,
  DEFAULT_PASSWORD_LENGTH,
  DEFAULT_PIN_LENGTH,
  MAX_BATCH,
  MAX_PASSPHRASE_WORDS,
  MAX_PASSWORD_LENGTH,
  MAX_PIN_LENGTH,
  MIN_BATCH,
  MIN_PASSPHRASE_WORDS,
  MIN_PASSWORD_LENGTH,
  MIN_PIN_LENGTH,
  PASSPHRASE_WORDS,
  SEPARATOR_IDS,
  alignPasswordOptions,
  clampBatchSize,
  clampPassphraseWords,
  clampPasswordLength,
  clampPinLength,
  countValidPins,
  defaultRng,
  entropyBitsFor,
  generateBatch,
  generatePassphrase,
  generatePassword,
  generatePin,
  isSelectionUsable,
  strengthLabelKey,
  strengthLevel,
  type CharsetId,
  type CharsetSelection,
  type GeneratedSecret,
  type PasswordMode,
  type SeparatorId,
} from './password.utils';

/**
 * Password, passphrase and PIN generator.
 *
 * Every value on screen comes from `password.utils.ts`; this component only
 * holds the signals, translates the reasons a control was refused, and hands
 * the results to the clipboard. The random source is the crypto-backed
 * default injected here, which is the one place the platform is touched.
 */
@Component({
  selector: 'app-password',
  standalone: true,
  imports: [FontAwesomeModule, TranslatePipe, ToolShellComponent],
  templateUrl: './password.component.html',
  styleUrl: './password.component.scss',
})
export class PasswordComponent {
  private readonly clipboard = inject(ClipboardService);

  protected readonly icons = {
    faKey,
    faCopy,
    faCheck,
    faArrowsRotate,
    faShieldHalved,
    faTriangleExclamation,
  };

  protected readonly charsetIds = CHARSET_IDS;
  protected readonly separatorIds = SEPARATOR_IDS;
  protected readonly strengths = [1, 2, 3, 4] as const;
  protected readonly minPasswordLength = MIN_PASSWORD_LENGTH;
  protected readonly maxPasswordLength = MAX_PASSWORD_LENGTH;
  protected readonly minPassphraseWords = MIN_PASSPHRASE_WORDS;
  protected readonly maxPassphraseWords = MAX_PASSPHRASE_WORDS;
  protected readonly minPinLength = MIN_PIN_LENGTH;
  // Ten digits, so "no repeats" caps the length there; anything longer could
  // not be generated at all.
  protected readonly maxPinLength = computed(() =>
    this.noRepeats() ? Math.min(MAX_PIN_LENGTH, 10) : MAX_PIN_LENGTH,
  );
  protected readonly minBatch = MIN_BATCH;
  protected readonly maxBatch = MAX_BATCH;

  readonly mode = signal<PasswordMode>('password');

  // ---- Password options ----
  readonly sets = signal<CharsetSelection>({
    lower: true,
    upper: true,
    digits: true,
    symbols: true,
  });
  readonly passwordLength = signal(DEFAULT_PASSWORD_LENGTH);
  readonly excludeLookAlikes = signal(false);
  readonly guaranteeEachSet = signal(true);

  // ---- Passphrase options ----
  readonly passphraseWords = signal(DEFAULT_PASSPHRASE_WORDS);
  readonly separator = signal<SeparatorId>('hyphen');
  readonly appendNumber = signal(false);

  // ---- PIN options ----
  readonly pinLength = signal(DEFAULT_PIN_LENGTH);
  readonly noRepeats = signal(false);
  readonly noSequences = signal(false);

  // ---- Batch + results ----
  readonly batchSize = signal(DEFAULT_BATCH_SIZE);
  readonly results = signal<GeneratedSecret[]>([]);
  /** Key of a control that was refused, e.g. `LAST_SET`. */
  readonly notice = signal<string | null>(null);

  readonly selectedSetCount = computed(
    () => CHARSET_IDS.filter((id) => this.sets()[id]).length,
  );
  readonly canGuaranteeEachSet = computed(
    () => this.passwordLength() >= this.selectedSetCount(),
  );

  private readonly passwordOptions = computed(() =>
    alignPasswordOptions({
      length: this.passwordLength(),
      sets: this.sets(),
      excludeLookAlikes: this.excludeLookAlikes(),
      guaranteeEachSet: this.guaranteeEachSet() && this.canGuaranteeEachSet(),
    }),
  );

  /** Entropy of one item of the current shape, in bits. */
  readonly entropy = computed(() => {
    switch (this.mode()) {
      case 'passphrase':
        return entropyBitsFor('passphrase', {
          words: this.passphraseWords(),
          separator: this.separator(),
          appendNumber: this.appendNumber(),
        });
      case 'pin':
        return entropyBitsFor('pin', {
          length: this.pinLength(),
          noRepeats: this.noRepeats(),
          noSequences: this.noSequences(),
        });
      default:
        return entropyBitsFor('password', this.passwordOptions());
    }
  });

  readonly strength = computed(() => strengthLevel(this.entropy()));
  readonly strengthKey = computed(
    () => `PASSWORD.STRENGTH.${strengthLabelKey(this.strength())}`,
  );
  /** Global chip tone that matches the current band. */
  readonly strengthTone = computed(() => {
    switch (this.strength()) {
      case 1:
        return 'danger';
      case 2:
        return 'accent';
      case 3:
        return 'brand';
      default:
        return 'success';
    }
  });

  /** Size of the built-in word list, quoted in the passphrase hint. */
  readonly wordListSize = PASSPHRASE_WORDS.length;

  /** True when the PIN constraints leave a usable space. */
  readonly pinSpaceSize = computed(() =>
    countValidPins({
      length: this.pinLength(),
      noRepeats: this.noRepeats(),
      noSequences: this.noSequences(),
    }),
  );

  constructor() {
    this.generate();
  }

  // ============================================================
  // Generation
  // ============================================================

  generate(): void {
    const count = clampBatchSize(this.batchSize());
    const perItem = this.entropy();
    const rng = defaultRng;

    const batch = generateBatch(count, perItem, () => {
      switch (this.mode()) {
        case 'passphrase':
          return generatePassphrase(
            {
              words: clampPassphraseWords(this.passphraseWords()),
              separator: this.separator(),
              appendNumber: this.appendNumber(),
            },
            rng,
          );
        case 'pin':
          return generatePin(
            {
              length: clampPinLength(this.pinLength(), this.noRepeats()),
              noRepeats: this.noRepeats(),
              noSequences: this.noSequences(),
            },
            rng,
          );
        default:
          return generatePassword(this.passwordOptions(), rng);
      }
    });

    this.results.set(batch);
  }

  // ============================================================
  // Mode + options
  // ============================================================

  setMode(mode: PasswordMode): void {
    if (this.mode() === mode) {
      return;
    }
    this.mode.set(mode);
    this.notice.set(null);
    this.generate();
  }

  toggleSet(id: CharsetId): void {
    const current = this.sets();
    const next = { ...current, [id]: !current[id] };

    // A pool with nothing in it cannot produce a password, so the last
    // remaining class stays on and the page says why.
    if (!CHARSET_IDS.some((key) => next[key])) {
      this.notice.set('PASSWORD.NOTICE.LAST_SET');
      return;
    }

    // Excluding look-alikes can empty a class entirely (a lone "I", say).
    if (!isSelectionUsable(next, this.excludeLookAlikes())) {
      this.notice.set('PASSWORD.NOTICE.EMPTY_CLASS');
      return;
    }

    this.notice.set(null);
    this.sets.set(next);
    this.generate();
  }

  onPasswordLengthInput(event: Event): void {
    const raw = Number((event.target as HTMLInputElement).value);
    this.setPasswordLength(raw);
  }

  setPasswordLength(raw: number): void {
    const clamped = clampPasswordLength(raw);
    this.notice.set(
      clamped === Math.round(raw) ? null : 'PASSWORD.NOTICE.LENGTH_CLAMPED',
    );
    this.passwordLength.set(clamped);
    this.generate();
  }

  onExcludeLookAlikes(event: Event): void {
    const value = (event.target as HTMLInputElement).checked;
    if (!isSelectionUsable(this.sets(), value)) {
      this.notice.set('PASSWORD.NOTICE.EMPTY_CLASS');
      return;
    }
    this.notice.set(null);
    this.excludeLookAlikes.set(value);
    this.generate();
  }

  onGuaranteeChange(event: Event): void {
    this.guaranteeEachSet.set((event.target as HTMLInputElement).checked);
    this.generate();
  }

  onPassphraseWordsInput(event: Event): void {
    this.passphraseWords.set(
      clampPassphraseWords(Number((event.target as HTMLInputElement).value)),
    );
    this.notice.set(null);
    this.generate();
  }

  setSeparator(separator: SeparatorId): void {
    this.separator.set(separator);
    this.generate();
  }

  onAppendNumber(event: Event): void {
    this.appendNumber.set((event.target as HTMLInputElement).checked);
    this.generate();
  }

  onPinLengthInput(event: Event): void {
    const requested = Number((event.target as HTMLInputElement).value);
    const clamped = clampPinLength(requested, this.noRepeats());
    this.pinLength.set(clamped);
    this.notice.set(
      clamped === Math.round(requested) ? null : 'PASSWORD.NOTICE.LENGTH_CLAMPED',
    );
    this.generate();
  }

  onNoRepeats(event: Event): void {
    const noRepeats = (event.target as HTMLInputElement).checked;
    this.noRepeats.set(noRepeats);

    // Shorten the PIN if the new constraint makes the current length
    // impossible, rather than leaving the generator to fail.
    const clamped = clampPinLength(this.pinLength(), noRepeats);
    const shortened = clamped !== this.pinLength();
    this.pinLength.set(clamped);
    this.notice.set(shortened ? 'PASSWORD.NOTICE.LENGTH_CLAMPED' : null);
    this.generate();
  }

  onNoSequences(event: Event): void {
    this.noSequences.set((event.target as HTMLInputElement).checked);
    this.generate();
  }

  onBatchInput(event: Event): void {
    this.batchSize.set(
      clampBatchSize(Number((event.target as HTMLInputElement).value)),
    );
    this.generate();
  }

  // ============================================================
  // Output
  // ============================================================

  copy(value: string, index: number): void {
    void this.clipboard.copyWithFeedback(value, `item-${index}`);
  }

  copyAll(): void {
    const joined = this.results()
      .map((item) => item.value)
      .join('\n');
    void this.clipboard.copyWithFeedback(joined, 'all');
  }

  isCopied(index: number): boolean {
    return this.clipboard.isCopied(`item-${index}`);
  }

  isAllCopied(): boolean {
    return this.clipboard.isCopied('all');
  }

  // ============================================================
  // Template helpers
  // ============================================================

  setLabelKey(id: CharsetId): string {
    return `PASSWORD.SET.${id.toUpperCase()}`;
  }

  separatorLabelKey(id: SeparatorId): string {
    return `PASSWORD.SEPARATOR.${id.toUpperCase()}`;
  }

  /** The glyph shown on a separator button, or a fallback for "none". */
  separatorGlyph(id: SeparatorId): string {
    switch (id) {
      case 'hyphen':
        return '-';
      case 'dot':
        return '.';
      case 'underscore':
        return '_';
      case 'space':
        return '\u2423';
      default:
        return '\u2205';
    }
  }

  /** Rounded bits for display, so the number matches the label beside it. */
  displayEntropy(): number {
    return Math.round(this.entropy() * 10) / 10;
  }
}
