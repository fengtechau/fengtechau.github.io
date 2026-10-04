import { Component, OnDestroy, computed, inject, signal } from '@angular/core';
import { FontAwesomeModule } from '@fortawesome/angular-fontawesome';
import {
  faCheck,
  faCopy,
  faEraser,
  faRightLeft,
  faShieldHalved,
} from '@fortawesome/free-solid-svg-icons';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';

import { ClipboardService } from '../../core/services/clipboard.service';
import { LocaleService } from '../../core/services/locale.service';
import { ToolShellComponent } from '../../shared/ui/tool-shell/tool-shell.component';
import {
  ClaimDescriptor,
  DecodedJwt,
  EncodeError,
  UrlMode,
  base64ToUtf8,
  decodeJwt,
  describeJwtClaims,
  hexDecode,
  hexEncode,
  htmlDecode,
  htmlEncode,
  urlDecode,
  urlEncode,
  utf8ToBase64,
} from './encode.utils';

type EncodeTab = 'base64' | 'url' | 'html' | 'hex' | 'jwt';
type Direction = 'encode' | 'decode';

/** What a tab produced: a value, or an explanation of the failure. */
type EncodeResult =
  | { readonly ok: true; readonly value: string }
  | { readonly ok: false; readonly message: string };

const TAB_ORDER: readonly EncodeTab[] = ['base64', 'url', 'html', 'hex', 'jwt'];

/** A working example is on screen the moment the page loads. */
const SAMPLES: Readonly<Record<Exclude<EncodeTab, 'jwt'>, string>> = {
  base64: 'Hello, 世界 👋',
  url: 'https://example.com/search?q=hello world&lang=zh#top',
  html: '<a href="https://fengtech.com.au">FengTech & Co.</a>',
  hex: 'FengTech 中文 🎉',
};

/** How often the JWT claim table re-checks Expired / Valid / Not yet valid. */
const CLOCK_TICK_MS = 30_000;

@Component({
  selector: 'app-encode',
  standalone: true,
  imports: [FontAwesomeModule, TranslatePipe, ToolShellComponent],
  templateUrl: './encode.component.html',
  styleUrl: './encode.component.scss',
})
export class EncodeComponent implements OnDestroy {
  private readonly clipboard = inject(ClipboardService);
  private readonly locale = inject(LocaleService);
  private readonly i18n = inject(TranslateService);

  protected readonly icons = {
    faCheck,
    faCopy,
    faEraser,
    faRightLeft,
    faShieldHalved,
  };

  protected readonly tabs = TAB_ORDER;

  readonly activeTab = signal<EncodeTab>('base64');
  readonly direction = signal<Direction>('encode');
  readonly input = signal<string>(SAMPLES.base64);

  // Base64 options
  readonly base64UrlSafe = signal(false);
  readonly base64NoPadding = signal(false);

  // URL options
  readonly urlMode = signal<UrlMode>('component');
  readonly urlPlusAsSpace = signal(false);

  // Hex options
  readonly hexSpaced = signal(true);
  readonly hexUpperCase = signal(false);

  /** Bumped on a timer so the JWT validity column stays honest. */
  private readonly clock = signal(0);
  private readonly clockTimer: number;

  constructor() {
    this.clockTimer = window.setInterval(
      () => this.clock.update((n) => n + 1),
      CLOCK_TICK_MS,
    );
  }

  ngOnDestroy(): void {
    window.clearInterval(this.clockTimer);
  }

  // ============================================================
  // Derived state
  // ============================================================

  /** Locale tag for the readable JWT timestamps, so ZH shows ZH dates. */
  protected readonly localeTag = computed(() =>
    this.locale.current() === 'zh' ? 'zh-CN' : 'en-AU',
  );

  protected readonly isJwt = computed(() => this.activeTab() === 'jwt');

  protected readonly result = computed<EncodeResult>(() => {
    const value = this.input();
    if (value === '') {
      // An empty box is not a failure — there is simply nothing to convert.
      return { ok: true, value: '' };
    }

    const tab = this.activeTab();
    const encoding = this.direction() === 'encode';

    try {
      switch (tab) {
        case 'base64':
          return {
            ok: true,
            value: encoding
              ? utf8ToBase64(value, {
                  urlSafe: this.base64UrlSafe(),
                  omitPadding: this.base64NoPadding(),
                })
              : base64ToUtf8(value),
          };
        case 'url':
          return {
            ok: true,
            value: encoding
              ? urlEncode(value, this.urlMode())
              : urlDecode(value, this.urlPlusAsSpace()),
          };
        case 'html':
          return { ok: true, value: encoding ? htmlEncode(value) : htmlDecode(value) };
        case 'hex':
          return {
            ok: true,
            value: encoding
              ? hexEncode(value, this.hexSpaced(), this.hexUpperCase())
              : hexDecode(value),
          };
        default:
          return { ok: true, value: '' };
      }
    } catch (error) {
      return { ok: false, message: this.explain(error) };
    }
  });

  protected readonly output = computed(() => {
    const result = this.result();
    return result.ok ? result.value : '';
  });

  protected readonly errorMessage = computed(() => {
    const result = this.result();
    return result.ok ? '' : result.message;
  });

  protected readonly jwt = computed<DecodedJwt | null>(() => {
    if (!this.isJwt()) {
      return null;
    }
    const token = this.input().trim();
    if (token === '') {
      return null;
    }
    try {
      return decodeJwt(token);
    } catch {
      return null;
    }
  });

  protected readonly jwtError = computed(() => {
    if (!this.isJwt()) {
      return '';
    }
    const token = this.input().trim();
    if (token === '') {
      return '';
    }
    try {
      decodeJwt(token);
      return '';
    } catch (error) {
      return this.explain(error);
    }
  });

  protected readonly claims = computed<readonly ClaimDescriptor[]>(() => {
    this.clock();
    const decoded = this.jwt();
    return decoded
      ? describeJwtClaims(decoded.payload, {
          nowSeconds: Math.floor(Date.now() / 1000),
          locale: this.localeTag(),
        })
      : [];
  });

  protected readonly prettyHeader = computed(() => {
    const decoded = this.jwt();
    return decoded ? JSON.stringify(decoded.header, null, 2) : '';
  });

  protected readonly prettyPayload = computed(() => {
    const decoded = this.jwt();
    return decoded ? JSON.stringify(decoded.payload, null, 2) : '';
  });

  protected readonly copiedOutput = computed(() =>
    this.clipboard.isCopied('encode-output'),
  );
  protected readonly copiedHeader = computed(() =>
    this.clipboard.isCopied('encode-header'),
  );
  protected readonly copiedPayload = computed(() =>
    this.clipboard.isCopied('encode-payload'),
  );

  // ============================================================
  // Actions
  // ============================================================

  selectTab(tab: EncodeTab): void {
    if (tab === this.activeTab()) {
      return;
    }
    this.activeTab.set(tab);

    if (tab === 'jwt') {
      // A token has to be pasted, so start from an empty decode box.
      this.direction.set('decode');
      this.input.set('');
      return;
    }
    this.direction.set('encode');
    this.input.set(SAMPLES[tab]);
  }

  /** Arrow-key navigation for the tab strip, wrapping at both ends. */
  onTabKeydown(event: KeyboardEvent, index: number): void {
    const last = this.tabs.length - 1;
    let next: number;
    switch (event.key) {
      case 'ArrowRight':
      case 'ArrowDown':
        next = index === last ? 0 : index + 1;
        break;
      case 'ArrowLeft':
      case 'ArrowUp':
        next = index === 0 ? last : index - 1;
        break;
      case 'Home':
        next = 0;
        break;
      case 'End':
        next = last;
        break;
      default:
        return;
    }

    event.preventDefault();
    const tab = this.tabs[next];
    this.selectTab(tab);
    const strip = event.currentTarget as HTMLElement | null;
    const target =
      strip?.parentElement?.querySelectorAll<HTMLElement>('[role="tab"]')[next];
    target?.focus();
  }

  onInput(value: string): void {
    this.input.set(value);
  }

  setDirection(direction: Direction): void {
    if (direction === this.direction()) {
      return;
    }
    this.direction.set(direction);
    if (!this.isJwt()) {
      this.input.set('');
    }
  }

  /**
   * Output → input, with the direction flipped, so a round trip is one
   * click. The output then shows the same text back again, which proves the
   * conversion is reversible.
   */
  swap(): void {
    const current = this.output();
    if (current !== '') {
      this.input.set(current);
    }
    this.direction.update((direction) =>
      direction === 'encode' ? 'decode' : 'encode',
    );
  }

  clear(): void {
    this.input.set('');
  }

  async copy(value: string, key: string): Promise<void> {
    if (value === '') {
      return;
    }
    await this.clipboard.copyWithFeedback(value, key);
  }

  // ============================================================
  // UI helpers
  // ============================================================

  /** Translation key for a claim row's validity chip. */
  claimStatusKey(claim: ClaimDescriptor): string {
    return `ENCODE.JWT.STATUS_${claim.status.toUpperCase().replace('-', '_')}`;
  }

  /** `alg` header value as plain text, whatever JSON type it arrived as. */
  algorithm(decoded: DecodedJwt): string {
    const alg = decoded.header['alg'];
    return typeof alg === 'string' ? alg : JSON.stringify(alg ?? '');
  }

  /** Tone of a claim row's validity chip. */
  claimChipClass(claim: ClaimDescriptor): string {
    switch (claim.status) {
      case 'valid':
        return 'ft-chip--success';
      case 'expired':
      case 'invalid':
        return 'ft-chip--danger';
      case 'not-yet':
        return 'ft-chip--brand';
      default:
        return '';
    }
  }

  // ============================================================
  // Internals
  // ============================================================

  /**
   * Turns a thrown {@link EncodeError} into one sentence: the translated
   * headline plus, where useful, the concrete evidence.
   */
  private explain(error: unknown): string {
    if (error instanceof EncodeError) {
      const headline = this.i18n.instant(error.messageKey);
      if (!error.detail) {
        return headline;
      }
      const detail = this.i18n.instant(error.detail.key, error.detail.params ?? {});
      return `${headline} ${detail}`;
    }
    return this.i18n.instant('ENCODE.ERROR.UNKNOWN');
  }
}
