import { Component, computed, inject, signal } from '@angular/core';
import { FontAwesomeModule } from '@fortawesome/angular-fontawesome';
import {
  faArrowRightArrowLeft,
  faCheck,
  faCircleCheck,
  faCopy,
  faEraser,
  faReceipt,
  faTriangleExclamation,
  faUpRightFromSquare,
} from '@fortawesome/free-solid-svg-icons';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';

import { ClipboardService } from '../../core/services/clipboard.service';
import { ToolShellComponent } from '../../shared/ui/tool-shell/tool-shell.component';
import {
  BusinessNumberType,
  DEFAULT_GST_RATE,
  addGst,
  checkBusinessNumber,
  formatAbn,
  formatAcn,
  formatAud,
  formatRate,
  parseAmount,
  parseRate,
  removeGst,
} from './gst.utils';

type Direction = 'add' | 'remove';

const SAMPLE_ABNS = ['51824753556', '33051775556'];
const SAMPLE_ACNS = ['004085616'];

@Component({
  selector: 'app-gst',
  standalone: true,
  imports: [FontAwesomeModule, TranslatePipe, ToolShellComponent],
  templateUrl: './gst.component.html',
  styleUrl: './gst.component.scss',
})
export class GstComponent {
  private readonly clipboard = inject(ClipboardService);
  private readonly translate = inject(TranslateService);

  protected readonly icons = {
    faReceipt,
    faArrowRightArrowLeft,
    faCopy,
    faCheck,
    faEraser,
    faCircleCheck,
    faTriangleExclamation,
    faUpRightFromSquare,
  };

  /** Which of the two panels is showing. */
  readonly tab = signal<'gst' | 'abn'>('gst');

  // ---- GST ---------------------------------------------------------------
  readonly amountInput = signal('110');
  readonly rateInput = signal(String(DEFAULT_GST_RATE));
  readonly direction = signal<Direction>('remove');

  private readonly amount = computed(() => parseAmount(this.amountInput()));
  private readonly rate = computed(() => parseRate(this.rateInput()));

  /** `null` when the amount cannot be parsed; otherwise the breakdown. */
  readonly breakdown = computed(() => {
    const amount = this.amount();
    const rate = this.rate();
    if (amount === null || rate === null) {
      return null;
    }
    return this.direction() === 'add' ? addGst(amount, rate) : removeGst(amount, rate);
  });

  readonly exclusiveText = computed(() => {
    const result = this.breakdown();
    return result ? formatAud(result.exclusive) : '—';
  });

  readonly gstText = computed(() => {
    const result = this.breakdown();
    return result ? formatAud(result.gst) : '—';
  });

  readonly inclusiveText = computed(() => {
    const result = this.breakdown();
    return result ? formatAud(result.inclusive) : '—';
  });

  readonly formulaText = computed(() => {
    const rate = this.rate();
    if (rate === null) {
      return '';
    }
    if (this.direction() === 'add') {
      return `GST = amount × ${formatRate(rate)}`;
    }
    // A 10% inclusive total always divides by 11; show that shortcut when it
    // applies, and the general divisor otherwise.
    return rate === 10
      ? 'GST = total ÷ 11'
      : `GST = total − total ÷ (1 + ${formatRate(rate)})`;
  });

  readonly amountInvalid = computed(
    () => this.amountInput().trim() !== '' && this.amount() === null,
  );
  readonly rateInvalid = computed(
    () => this.rateInput().trim() !== '' && this.rate() === null,
  );

  // ---- ABN / ACN ---------------------------------------------------------
  readonly numberInput = signal('');
  readonly numberType = signal<BusinessNumberType | 'auto'>('auto');

  readonly numberResult = computed(() => {
    const raw = this.numberInput();
    if (!raw.trim()) {
      return null;
    }
    const expected = this.numberType();
    return checkBusinessNumber(raw, expected === 'auto' ? undefined : expected);
  });

  readonly sampleNumbers = computed(() =>
    this.numberType() === 'acn' ? SAMPLE_ACNS : [...SAMPLE_ABNS, ...SAMPLE_ACNS],
  );

  // ---- Actions -----------------------------------------------------------
  setTab(tab: 'gst' | 'abn'): void {
    this.tab.set(tab);
  }

  setDirection(direction: Direction): void {
    this.direction.set(direction);
  }

  setNumberType(type: BusinessNumberType | 'auto'): void {
    this.numberType.set(type);
  }

  onAmountInput(event: Event): void {
    this.amountInput.set((event.target as HTMLInputElement).value);
  }

  onRateInput(event: Event): void {
    this.rateInput.set((event.target as HTMLInputElement).value);
  }

  onNumberInput(event: Event): void {
    this.numberInput.set((event.target as HTMLInputElement).value);
  }

  useSample(value: string): void {
    this.numberInput.set(value);
  }

  clearNumber(): void {
    this.numberInput.set('');
  }

  /** Plain-text breakdown, ready to paste into an invoice or an email. */
  breakdownText(): string {
    const result = this.breakdown();
    if (!result) {
      return '';
    }
    const label = (key: string) => this.translate.instant(`GST.${key}`) as string;
    return [
      `${label('EXCLUSIVE')}: ${formatAud(result.exclusive)}`,
      `${label('GST_AMOUNT')} (${formatRate(result.rate)}): ${formatAud(result.gst)}`,
      `${label('INCLUSIVE')}: ${formatAud(result.inclusive)}`,
    ].join('\n');
  }

  copiedBreakdown(): boolean {
    return this.clipboard.isCopied('gst-breakdown');
  }

  async copyBreakdown(): Promise<void> {
    await this.clipboard.copyWithFeedback(this.breakdownText(), 'gst-breakdown');
  }

  copiedNumber(): boolean {
    return this.clipboard.isCopied('gst-number');
  }

  async copyNumber(): Promise<void> {
    const result = this.numberResult();
    if (result?.normalised) {
      await this.clipboard.copyWithFeedback(result.normalised, 'gst-number');
    }
  }

  /** Formatted ABN/ACN for display, falling back to the raw digits. */
  formattedNumber(): string {
    const result = this.numberResult();
    if (!result) {
      return '';
    }
    if (result.type === 'abn') {
      return formatAbn(result.normalised);
    }
    if (result.type === 'acn') {
      return formatAcn(result.normalised);
    }
    return result.normalised;
  }

  /**
   * The i18n key for *why* the number failed, so the message can be specific
   * rather than a bare red cross.
   */
  reasonKey(): string {
    const result = this.numberResult();
    if (!result) {
      return '';
    }
    switch (result.reason) {
      case 'empty':
        return 'GST.REASON_EMPTY';
      case 'nonDigit':
        return 'GST.REASON_NON_DIGIT';
      case 'length':
        return result.type === 'abn'
          ? 'GST.REASON_ABN_LENGTH'
          : 'GST.REASON_ACN_LENGTH';
      case 'checksum':
      default:
        return result.type === 'abn' ? 'GST.REASON_ABN_CHECK' : 'GST.REASON_ACN_CHECK';
    }
  }
}
