import { Component, computed, inject, signal } from '@angular/core';
import { FontAwesomeModule } from '@fortawesome/angular-fontawesome';
import {
  faCheck,
  faCopy,
  faEraser,
  faShieldHalved,
  faTriangleExclamation,
  faWandMagicSparkles,
} from '@fortawesome/free-solid-svg-icons';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';

import { ClipboardService } from '../../core/services/clipboard.service';
import { ToolShellComponent } from '../../shared/ui/tool-shell/tool-shell.component';
import {
  DEFAULT_REDACTION_OPTIONS,
  MAX_REDACT_INPUT,
  REDACTION_CATEGORIES,
  RedactionCategory,
  RedactionOptions,
  redactText,
} from './redact.utils';

interface CategoryOption {
  readonly id: RedactionCategory;
  readonly labelKey: string;
}

const CATEGORY_LABEL_KEYS: Readonly<Record<RedactionCategory, string>> = {
  email: 'REDACT.CAT_EMAIL',
  phone: 'REDACT.CAT_PHONE',
  card: 'REDACT.CAT_CARD',
  abn: 'REDACT.CAT_ABN',
  ipv4: 'REDACT.CAT_IPV4',
};

/** Clipboard feedback key shared by the copy button and its tick. */
const COPY_KEY = 'redact-output';

/**
 * Sensitive text scrubber.
 *
 * All matching and replacement lives in `redact.utils.ts`; this component
 * only owns the source text, the category switches and the clipboard
 * wiring. The scrubbed result is a computed signal, so it updates live and
 * nothing ever leaves the browser tab.
 */
@Component({
  selector: 'app-redact',
  standalone: true,
  imports: [FontAwesomeModule, TranslatePipe, ToolShellComponent],
  templateUrl: './redact.component.html',
  styleUrl: './redact.component.scss',
})
export class RedactComponent {
  private readonly clipboard = inject(ClipboardService);
  private readonly translate = inject(TranslateService);

  protected readonly icons = {
    faCheck,
    faCopy,
    faEraser,
    faShieldHalved,
    faTriangleExclamation,
    faWandMagicSparkles,
  };

  protected readonly categories: readonly CategoryOption[] = REDACTION_CATEGORIES.map(
    (id) => ({ id, labelKey: CATEGORY_LABEL_KEYS[id] }),
  );

  /** Input limit formatted for people: "100,000". */
  protected readonly maxLength = MAX_REDACT_INPUT.toLocaleString('en-AU');

  /** The text the visitor pasted or typed. Never uploaded or stored. */
  protected readonly source = signal('');

  /** One switch per category; all start on. */
  protected readonly options = signal<RedactionOptions>({
    ...DEFAULT_REDACTION_OPTIONS,
  });

  /** The live scrubbed result — recomputed whenever text or switches change. */
  protected readonly result = computed(() => redactText(this.source(), this.options()));

  protected readonly hasSource = computed(() => this.source().length > 0);
  protected readonly anyEnabled = computed(() =>
    REDACTION_CATEGORIES.some((id) => this.options()[id]),
  );
  protected readonly tooLong = computed(() => this.result().tooLong);
  protected readonly canCopy = computed(() => this.hasSource() && !this.tooLong());
  protected readonly copied = computed(() => this.clipboard.isCopied(COPY_KEY));
  protected readonly charCount = computed(() =>
    this.source().length.toLocaleString('en-AU'),
  );

  /** One row per category, including the zeros, for the summary list. */
  protected readonly summary = computed(() => {
    const counts = this.result().counts;
    return this.categories.map((category) => ({
      ...category,
      count: counts[category.id],
    }));
  });

  protected onSourceInput(event: Event): void {
    this.source.set((event.target as HTMLTextAreaElement).value);
  }

  protected onCategoryChange(id: RedactionCategory, event: Event): void {
    const checked = (event.target as HTMLInputElement).checked;
    this.options.update((current) => ({ ...current, [id]: checked }));
  }

  protected loadExample(): void {
    const sample: unknown = this.translate.instant('REDACT.SAMPLE');
    this.source.set(typeof sample === 'string' ? sample : '');
  }

  protected clear(): void {
    this.source.set('');
  }

  protected async copyResult(): Promise<void> {
    const result = this.result();
    if (!this.hasSource() || result.tooLong) {
      return;
    }
    await this.clipboard.copyWithFeedback(result.text, COPY_KEY);
  }
}
