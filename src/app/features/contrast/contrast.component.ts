import { Component, computed, signal } from '@angular/core';
import { FontAwesomeModule } from '@fortawesome/angular-fontawesome';
import {
  faCheck,
  faRightLeft,
  faRotateLeft,
  faTriangleExclamation,
  faWandMagicSparkles,
  faXmark,
} from '@fortawesome/free-solid-svg-icons';
import { TranslatePipe } from '@ngx-translate/core';

import { ToolShellComponent } from '../../shared/ui/tool-shell/tool-shell.component';
import {
  ColourErrorReason,
  Rgb,
  WCAG_THRESHOLDS,
  WcagCriterion,
  WcagResult,
  contrastRatio,
  formatRatio,
  parseColour,
  suggestAccessible,
  toCssRgb,
  toHex,
  wcagResults,
} from './contrast.utils';

/**
 * A muted grey on white: it fails AA body text, so the ratio, the chips and
 * the "fix it" suggestion are all meaningful the moment the page loads.
 */
const DEFAULT_FOREGROUND = '#9aa0a6';
const DEFAULT_BACKGROUND = '#ffffff';

const CHECK_KEYS: Readonly<Record<WcagCriterion, string>> = {
  aaNormal: 'CONTRAST.CHECK_AA_NORMAL',
  aaLarge: 'CONTRAST.CHECK_AA_LARGE',
  aaaNormal: 'CONTRAST.CHECK_AAA_NORMAL',
  aaaLarge: 'CONTRAST.CHECK_AAA_LARGE',
  ui: 'CONTRAST.CHECK_UI',
};

const ERROR_KEYS: Readonly<Record<ColourErrorReason, string>> = {
  empty: 'CONTRAST.ERR_EMPTY',
  'unknown-name': 'CONTRAST.ERR_NAME',
  'bad-hex': 'CONTRAST.ERR_HEX',
  'bad-function': 'CONTRAST.ERR_FUNCTION',
  'out-of-range': 'CONTRAST.ERR_RANGE',
  unparseable: 'CONTRAST.ERR_FORMAT',
};

interface CheckView extends WcagResult {
  readonly labelKey: string;
}

/** Last-resort colour for a constant that fails to parse (it cannot happen). */
function initialColour(input: string): Rgb {
  const parsed = parseColour(input);
  return parsed.ok ? parsed.colour : { r: 0, g: 0, b: 0, a: 1 };
}

function errorKeyFor(text: string): string | null {
  const parsed = parseColour(text);
  return parsed.ok ? null : ERROR_KEYS[parsed.reason];
}

/**
 * WCAG contrast checker. The colour maths lives in `contrast.utils.ts`; this
 * component keeps two text fields, two native pickers and the live preview in
 * step, and never lets a bad colour value reach the preview.
 */
@Component({
  selector: 'app-contrast',
  standalone: true,
  imports: [FontAwesomeModule, TranslatePipe, ToolShellComponent],
  templateUrl: './contrast.component.html',
  styleUrl: './contrast.component.scss',
})
export class ContrastComponent {
  protected readonly icons = {
    faCheck,
    faRightLeft,
    faRotateLeft,
    faTriangleExclamation,
    faWandMagicSparkles,
    faXmark,
  };

  /** Exactly what the user typed, valid or not. */
  protected readonly fgText = signal(DEFAULT_FOREGROUND);
  protected readonly bgText = signal(DEFAULT_BACKGROUND);

  /** The last colour that parsed: an invalid draft never redraws the preview. */
  protected readonly fg = signal<Rgb>(initialColour(DEFAULT_FOREGROUND));
  protected readonly bg = signal<Rgb>(initialColour(DEFAULT_BACKGROUND));

  protected readonly fgErrorKey = computed(() => errorKeyFor(this.fgText()));
  protected readonly bgErrorKey = computed(() => errorKeyFor(this.bgText()));

  protected readonly fgCss = computed(() => toCssRgb(this.fg()));
  protected readonly bgCss = computed(() => toCssRgb(this.bg()));
  protected readonly fgHex = computed(() => toHex(this.fg()));
  protected readonly bgHex = computed(() => toHex(this.bg()));

  protected readonly fgTranslucent = computed(() => this.fg().a < 1);
  protected readonly bgTranslucent = computed(() => this.bg().a < 1);

  protected readonly ratio = computed(() => contrastRatio(this.fg(), this.bg()));
  protected readonly ratioText = computed(() => formatRatio(this.ratio()));

  protected readonly checks = computed<readonly CheckView[]>(() =>
    wcagResults(this.ratio()).map((result) => ({
      ...result,
      labelKey: CHECK_KEYS[result.criterion],
    })),
  );

  private readonly meetsAA = computed(
    () => this.ratio() + 1e-9 >= WCAG_THRESHOLDS.aaNormal,
  );

  /** Only offered when the current pair actually fails AA body text. */
  protected readonly suggestion = computed<Rgb | null>(() =>
    this.meetsAA() ? null : suggestAccessible(this.fg(), this.bg()),
  );

  protected readonly suggestionHex = computed(() => {
    const fix = this.suggestion();
    return fix ? toHex(fix) : '';
  });

  protected readonly suggestionCss = computed(() => {
    const fix = this.suggestion();
    return fix ? toCssRgb(fix) : 'transparent';
  });

  protected readonly suggestionRatioText = computed(() => {
    const fix = this.suggestion();
    return fix ? formatRatio(contrastRatio(fix, this.bg())) : '';
  });

  protected onForegroundText(event: Event): void {
    this.setForeground((event.target as HTMLInputElement).value);
  }

  protected onBackgroundText(event: Event): void {
    this.setBackground((event.target as HTMLInputElement).value);
  }

  protected onForegroundPick(event: Event): void {
    this.setForeground((event.target as HTMLInputElement).value);
  }

  protected onBackgroundPick(event: Event): void {
    this.setBackground((event.target as HTMLInputElement).value);
  }

  protected swap(): void {
    const fgText = this.fgText();
    const bgText = this.bgText();
    const fg = this.fg();
    const bg = this.bg();

    this.fgText.set(bgText);
    this.bgText.set(fgText);
    this.fg.set(bg);
    this.bg.set(fg);
  }

  protected reset(): void {
    this.fgText.set(DEFAULT_FOREGROUND);
    this.bgText.set(DEFAULT_BACKGROUND);
    this.fg.set(initialColour(DEFAULT_FOREGROUND));
    this.bg.set(initialColour(DEFAULT_BACKGROUND));
  }

  protected applySuggestion(): void {
    const fix = this.suggestion();
    if (!fix) {
      return;
    }
    this.fgText.set(toHex(fix));
    this.fg.set(fix);
  }

  private setForeground(value: string): void {
    this.fgText.set(value);
    const parsed = parseColour(value);
    if (parsed.ok) {
      this.fg.set(parsed.colour);
    }
  }

  private setBackground(value: string): void {
    this.bgText.set(value);
    const parsed = parseColour(value);
    if (parsed.ok) {
      this.bg.set(parsed.colour);
    }
  }
}
