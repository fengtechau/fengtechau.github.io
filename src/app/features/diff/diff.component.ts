import { Component, computed, inject, signal } from '@angular/core';
import { FontAwesomeModule } from '@fortawesome/angular-fontawesome';
import {
  faArrowRightArrowLeft,
  faCheck,
  faCircleCheck,
  faCircleInfo,
  faCopy,
  faEraser,
  faFileLines,
  faShieldHalved,
  faTriangleExclamation,
  faWandMagicSparkles,
} from '@fortawesome/free-solid-svg-icons';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';

import { ClipboardService } from '../../core/services/clipboard.service';
import { ToolShellComponent } from '../../shared/ui/tool-shell/tool-shell.component';
import {
  DIFF_MAX_CHARS,
  DIFF_MAX_LINES,
  countLines,
  diffLines,
  formatUnifiedDiff,
  onlyChanges,
  type DiffReady,
  type DiffRowKind,
} from './diff.utils';

/**
 * Line-by-line text comparison. Both textareas are plain signals, so every
 * keystroke recomputes the diff immediately; the pure engine in diff.utils.ts
 * does all of the work and guards against oversized input.
 */
@Component({
  selector: 'app-diff',
  standalone: true,
  imports: [FontAwesomeModule, TranslatePipe, ToolShellComponent],
  templateUrl: './diff.component.html',
  styleUrl: './diff.component.scss',
})
export class DiffComponent {
  private readonly clipboard = inject(ClipboardService);
  private readonly translate = inject(TranslateService);

  protected readonly icons = {
    faArrowRightArrowLeft,
    faCheck,
    faCircleCheck,
    faCircleInfo,
    faCopy,
    faEraser,
    faFileLines,
    faShieldHalved,
    faTriangleExclamation,
    faWandMagicSparkles,
  };

  protected readonly original = signal('');
  protected readonly revised = signal('');
  protected readonly changesOnly = signal(false);

  /** Limits, formatted for the guard message so constants stay the source of truth. */
  protected readonly limits = {
    maxLines: DIFF_MAX_LINES.toLocaleString('en-AU'),
    maxChars: DIFF_MAX_CHARS.toLocaleString('en-AU'),
  };

  protected readonly originalLineCount = computed(() => countLines(this.original()));
  protected readonly revisedLineCount = computed(() => countLines(this.revised()));

  private readonly result = computed(() => diffLines(this.original(), this.revised()));

  /** The comparison when it ran; `null` while the size guard is showing. */
  protected readonly ready = computed<DiffReady | null>(() => {
    const result = this.result();
    return result.status === 'ok' ? result : null;
  });

  protected readonly bothEmpty = computed(
    () => this.original() === '' && this.revised() === '',
  );

  protected readonly hasLineChanges = computed(() => {
    const ready = this.ready();
    return ready !== null && ready.stats.added + ready.stats.removed > 0;
  });

  /** Rows to render; the table is only shown when there are line changes. */
  protected readonly visibleRows = computed(() => {
    const ready = this.ready();
    if (ready === null) {
      return [];
    }
    return this.changesOnly() ? onlyChanges(ready.rows) : ready.rows;
  });

  protected readonly copied = computed(() => this.clipboard.isCopied('diff-copy'));

  protected readonly canCopy = computed(() => {
    const ready = this.ready();
    return (
      ready !== null &&
      (ready.stats.added + ready.stats.removed > 0 || ready.finalNewlineDiffers)
    );
  });

  // -- Inputs --------------------------------------------------------------

  protected onOriginalInput(event: Event): void {
    this.original.set((event.target as HTMLTextAreaElement).value);
  }

  protected onRevisedInput(event: Event): void {
    this.revised.set((event.target as HTMLTextAreaElement).value);
  }

  protected onChangesOnlyChange(event: Event): void {
    this.changesOnly.set((event.target as HTMLInputElement).checked);
  }

  // -- Actions -------------------------------------------------------------

  protected swap(): void {
    const original = this.original();
    this.original.set(this.revised());
    this.revised.set(original);
  }

  protected clear(): void {
    this.original.set('');
    this.revised.set('');
    this.changesOnly.set(false);
  }

  protected loadExample(): void {
    this.original.set(this.translate.instant('DIFF.EXAMPLE_ORIGINAL') as string);
    this.revised.set(this.translate.instant('DIFF.EXAMPLE_REVISED') as string);
    this.changesOnly.set(false);
  }

  protected async copy(): Promise<void> {
    const ready = this.ready();
    if (ready === null || !this.canCopy()) {
      return;
    }

    const text = formatUnifiedDiff(ready.rows, {
      oldLabel: this.translate.instant('DIFF.ORIGINAL') as string,
      newLabel: this.translate.instant('DIFF.REVISED') as string,
      newlineNote: ready.finalNewlineDiffers
        ? (this.translate.instant('DIFF.COPY_NEWLINE_NOTE') as string)
        : undefined,
    });

    if (text !== '') {
      await this.clipboard.copyWithFeedback(text, 'diff-copy');
    }
  }

  // -- Template helpers ----------------------------------------------------

  /** Translation key for the screen-reader label that accompanies a row marker. */
  protected rowLabelKey(kind: DiffRowKind): string {
    switch (kind) {
      case 'add':
        return 'DIFF.ROW_ADDED';
      case 'remove':
        return 'DIFF.ROW_REMOVED';
      default:
        return 'DIFF.ROW_SAME';
    }
  }
}
