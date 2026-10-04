import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { FontAwesomeModule } from '@fortawesome/angular-fontawesome';
import {
  faArrowsRotate,
  faCheck,
  faCopy,
  faEraser,
} from '@fortawesome/free-solid-svg-icons';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';

import { ClipboardService } from '../../core/services/clipboard.service';
import { ToolShellComponent } from '../../shared/ui/tool-shell/tool-shell.component';
import {
  CASE_LABELS,
  CASE_LABEL_KEYS,
  CASE_OPTIONS,
  CaseKind,
  convertCase,
  textStats,
} from './case-converter.util';

const LS_SELECTED_CASE = 'fengtech.tools.selectedCase';

/**
 * Case converter.
 *
 * All conversions live in `case-converter.util.ts`; this component owns the
 * input, the remembered format choice and the clipboard wiring.
 */
@Component({
  selector: 'app-tools',
  standalone: true,
  imports: [FontAwesomeModule, TranslatePipe, ToolShellComponent],
  templateUrl: './tools.component.html',
  styleUrl: './tools.component.scss',
})
export class ToolsComponent implements OnInit {
  private readonly clipboard = inject(ClipboardService);
  private readonly i18n = inject(TranslateService);

  protected readonly icons = {
    faArrowsRotate,
    faCheck,
    faCopy,
    faEraser,
  };

  readonly caseOptions = CASE_OPTIONS;

  readonly inputText = signal('');
  readonly outputText = signal('');
  readonly selectedCase = signal<CaseKind>('camel');

  readonly copied = computed(() => this.clipboard.isCopied('case'));
  readonly stats = computed(() => textStats(this.outputText()));

  ngOnInit(): void {
    this.selectedCase.set(this.readSavedCase());
  }

  /**
   * Label for a format option. The prose names are translated; the technical
   * identifiers are the same in every language and stay literal.
   */
  caseLabel(kind: CaseKind): string {
    const key = CASE_LABEL_KEYS[kind];
    return key ? this.i18n.instant(key) : CASE_LABELS[kind];
  }

  transformText(): void {
    this.outputText.set(convertCase(this.inputText(), this.selectedCase()));
  }

  onCaseChange(event: Event): void {
    const next = (event.target as HTMLSelectElement).value as CaseKind;
    this.selectedCase.set(next);
    this.writeSavedCase(next);
    this.transformText();
  }

  async copyToClipboard(): Promise<void> {
    const output = this.outputText();
    if (output) {
      await this.clipboard.copyWithFeedback(output, 'case');
    }
  }

  clearText(): void {
    this.inputText.set('');
    this.outputText.set('');
  }

  private readSavedCase(): CaseKind {
    try {
      const saved = localStorage.getItem(LS_SELECTED_CASE);
      return CASE_OPTIONS.includes(saved as CaseKind) ? (saved as CaseKind) : 'camel';
    } catch {
      return 'camel';
    }
  }

  private writeSavedCase(kind: CaseKind): void {
    try {
      localStorage.setItem(LS_SELECTED_CASE, kind);
    } catch {
      // Private mode — the selection still works for this session.
    }
  }
}
