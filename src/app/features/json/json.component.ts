import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { FontAwesomeModule } from '@fortawesome/angular-fontawesome';
import {
  faArrowDownAZ,
  faBroom,
  faCheck,
  faCopy,
  faMinus,
  faTriangleExclamation,
  faWandMagicSparkles,
  faXmark,
} from '@fortawesome/free-solid-svg-icons';
import { TranslatePipe } from '@ngx-translate/core';

import { ClipboardService } from '../../core/services/clipboard.service';
import { ToolShellComponent } from '../../shared/ui/tool-shell/tool-shell.component';
import {
  JsonIndent,
  JsonStats,
  JsonTopLevelType,
  LARGE_INPUT_BYTES,
  analyseJson,
  byteSize,
  formatByteSize,
  formatJson,
  minifyJson,
  parseJson,
  sortKeysDeep,
} from './json.utils';

/** Re-parsing waits this long after the last keystroke. */
const PARSE_DEBOUNCE_MS = 220;

/** Key for the clipboard "Copied" flash. */
const COPY_KEY = 'json-output';

/** Lines of context shown either side of the offending line. */
const CONTEXT_LINES = 3;

/** Longest slice of a line rendered in the error view. */
const MAX_LINE_CHARS = 240;

/** A realistic document, so the tool is useful the moment it loads. */
const SAMPLE_JSON = `{
  "orderId": "FT-2418",
  "placedAt": "2025-04-08T09:24:00+10:00",
  "channel": "web",
  "customer": {
    "id": "cus_8831",
    "name": "Priya Raman",
    "email": "priya@example.com",
    "vip": true,
    "address": {
      "city": "Melbourne",
      "state": "VIC",
      "postcode": "3000",
      "country": "AU"
    }
  },
  "items": [
    { "sku": "ACC-1042", "name": "USB-C cable, 2 m", "qty": 2, "unitPrice": 14.95 },
    { "sku": "HUB-2201", "name": "7-port USB hub", "qty": 1, "unitPrice": 79 },
    { "sku": "STD-3300", "name": "Laptop stand", "qty": 1, "unitPrice": 45.5 }
  ],
  "totals": {
    "subtotal": 154.4,
    "shipping": 0,
    "gst": 15.44,
    "grandTotal": 169.84
  },
  "tags": ["priority", "gift-wrap"],
  "notes": null
}`;

const TYPE_KEYS: Readonly<Record<JsonTopLevelType, string>> = {
  object: 'JSON.TYPE_OBJECT',
  array: 'JSON.TYPE_ARRAY',
  string: 'JSON.TYPE_STRING',
  number: 'JSON.TYPE_NUMBER',
  boolean: 'JSON.TYPE_BOOLEAN',
  null: 'JSON.TYPE_NULL',
};

interface StatsView {
  readonly typeKey: string;
  readonly keyCount: number;
  readonly depth: number;
}

interface ErrorLine {
  readonly number: number;
  readonly text: string;
  readonly offending: boolean;
}

/**
 * JSON formatter, minifier, key sorter and validator.
 *
 * All parsing happens in the browser; the component only wires signals to the
 * pure helpers in `json.utils.ts`.
 */
@Component({
  selector: 'app-json',
  standalone: true,
  imports: [FontAwesomeModule, TranslatePipe, ToolShellComponent],
  templateUrl: './json.component.html',
  styleUrl: './json.component.scss',
})
export class JsonComponent {
  private readonly clipboard = inject(ClipboardService);
  private readonly destroyRef = inject(DestroyRef);

  private debounceTimer: number | undefined;

  protected readonly icons = {
    faArrowDownAZ,
    faBroom,
    faCheck,
    faCopy,
    faMinus,
    faTriangleExclamation,
    faWandMagicSparkles,
    faXmark,
  };

  /** Bumped on every keystroke; drives the byte counter immediately. */
  protected readonly rawInput = signal(SAMPLE_JSON);

  /** Debounced copy that actually gets parsed. */
  protected readonly input = signal(SAMPLE_JSON);

  protected readonly indent = signal<JsonIndent>(2);
  protected readonly compact = signal(false);
  protected readonly sorted = signal(false);
  protected readonly largeConfirmed = signal(false);

  protected readonly limitText = formatByteSize(LARGE_INPUT_BYTES);

  protected readonly bytesIn = computed(() => byteSize(this.rawInput()));
  protected readonly bytesInText = computed(() => formatByteSize(this.bytesIn()));
  protected readonly isLarge = computed(() => this.bytesIn() > LARGE_INPUT_BYTES);

  protected readonly parseState = computed(() => parseJson(this.input()));
  protected readonly hasValue = computed(() => this.parseState().ok);
  protected readonly isEmpty = computed(() => this.input().trim().length === 0);
  protected readonly invalid = computed(() => !this.hasValue() && !this.isEmpty());

  /** An empty box is "waiting", not an error — the alert is reserved for text. */
  protected readonly error = computed(() => {
    if (this.isEmpty()) {
      return null;
    }
    const parsed = this.parseState();
    return parsed.ok ? null : parsed.error;
  });

  /**
   * Walking a pathologically deep document overflows the call stack, so every
   * recursive helper is called behind a guard: the page reports the problem
   * instead of throwing out of the component.
   */
  protected readonly stats = computed<StatsView | null>(() => {
    const parsed = this.parseState();
    if (!parsed.ok) {
      return null;
    }
    try {
      const analysis: JsonStats = analyseJson(parsed.value);
      return {
        typeKey: TYPE_KEYS[analysis.topLevelType],
        keyCount: analysis.keyCount,
        depth: analysis.depth,
      };
    } catch {
      return null;
    }
  });

  /** Large input above the guard waits for an explicit confirmation. */
  protected readonly blocked = computed(() => this.isLarge() && !this.largeConfirmed());

  private readonly rendered = computed<{ text: string; failed: boolean }>(() => {
    const parsed = this.parseState();
    if (this.blocked() || !parsed.ok) {
      return { text: '', failed: false };
    }
    try {
      const value = this.sorted() ? sortKeysDeep(parsed.value) : parsed.value;
      return {
        text: this.compact() ? minifyJson(value) : formatJson(value, this.indent()),
        failed: false,
      };
    } catch {
      return { text: '', failed: true };
    }
  });

  protected readonly output = computed(() => this.rendered().text);
  protected readonly tooDeep = computed(() => this.rendered().failed);

  protected readonly bytesOutText = computed(() =>
    formatByteSize(byteSize(this.output())),
  );

  protected readonly copied = computed(() => this.clipboard.isCopied(COPY_KEY));

  /** A short window of source lines around the offending one. */
  protected readonly errorLines = computed<readonly ErrorLine[]>(() => {
    const failure = this.error();
    if (!failure || failure.line === null) {
      return [];
    }

    const lines = this.input().split('\n');
    const from = Math.max(1, failure.line - CONTEXT_LINES);
    const to = Math.min(lines.length, failure.line + CONTEXT_LINES);
    const view: ErrorLine[] = [];

    for (let number = from; number <= to; number += 1) {
      const line = lines[number - 1];
      view.push({
        number,
        text: line.length > MAX_LINE_CHARS ? `${line.slice(0, MAX_LINE_CHARS)}…` : line,
        offending: number === failure.line,
      });
    }

    return view;
  });

  constructor() {
    this.destroyRef.onDestroy(() => window.clearTimeout(this.debounceTimer));
  }

  protected onInputChange(event: Event): void {
    const value = (event.target as HTMLTextAreaElement).value;
    this.rawInput.set(value);
    this.largeConfirmed.set(false);

    window.clearTimeout(this.debounceTimer);
    this.debounceTimer = window.setTimeout(
      () => this.input.set(value),
      PARSE_DEBOUNCE_MS,
    );
  }

  protected setIndent(indent: JsonIndent): void {
    this.indent.set(indent);
    this.compact.set(false);
  }

  protected showFormatted(): void {
    this.compact.set(false);
  }

  protected showMinified(): void {
    this.compact.set(true);
  }

  protected toggleSorted(): void {
    this.sorted.update((value) => !value);
  }

  protected confirmLarge(): void {
    this.largeConfirmed.set(true);
  }

  protected loadExample(): void {
    window.clearTimeout(this.debounceTimer);
    this.rawInput.set(SAMPLE_JSON);
    this.input.set(SAMPLE_JSON);
    this.compact.set(false);
    this.sorted.set(false);
    this.largeConfirmed.set(false);
  }

  protected clearInput(): void {
    window.clearTimeout(this.debounceTimer);
    this.rawInput.set('');
    this.input.set('');
    this.compact.set(false);
    this.sorted.set(false);
    this.largeConfirmed.set(false);
  }

  protected async copyOutput(): Promise<void> {
    await this.clipboard.copyWithFeedback(this.output(), COPY_KEY);
  }
}
