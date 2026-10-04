import { Component, computed, inject, signal } from '@angular/core';
import { FontAwesomeModule } from '@fortawesome/angular-fontawesome';
import {
  faCheck,
  faCircleInfo,
  faCopy,
  faTriangleExclamation,
} from '@fortawesome/free-solid-svg-icons';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';

import { ClipboardService } from '../../core/services/clipboard.service';
import { ToolShellComponent } from '../../shared/ui/tool-shell/tool-shell.component';
import {
  SubnetInfo,
  binaryString,
  computeSubnet,
  formatCount,
  parseCidrInput,
  splitOptions,
  splitSubnets,
} from './subnet.utils';

/** Prefix assumed when the visitor types an address on its own. */
const DEFAULT_PREFIX = 24;

/** Longest prefix the split panel will offer. */
const SPLIT_MAX_PREFIX = 30;

/** Hard cap on rows rendered by the split table. */
const SPLIT_ROW_LIMIT = 512;

/** Monospace column widths for the plain-text report. */
const REPORT_KEY_WIDTH = 22;
const REPORT_IP_WIDTH = 17;

/**
 * IPv4 subnet / CIDR calculator.
 *
 * All arithmetic lives in `subnet.utils.ts`; this component only owns the
 * input signal, the derived view models and the clipboard wiring.
 */
@Component({
  selector: 'app-subnet',
  standalone: true,
  imports: [FontAwesomeModule, TranslatePipe, ToolShellComponent],
  templateUrl: './subnet.component.html',
  styleUrl: './subnet.component.scss',
})
export class SubnetComponent {
  private readonly clipboard = inject(ClipboardService);
  private readonly i18n = inject(TranslateService);

  protected readonly icons = {
    faCheck,
    faCopy,
    faCircleInfo,
    faTriangleExclamation,
  };

  /** Accepted syntax shown in the input hint — a live example, not a mock. */
  protected readonly example = '192.168.1.10/26';

  /** What `/` means when no slash is typed. */
  protected readonly defaultPrefix = DEFAULT_PREFIX;

  /** Raw text from the input box. */
  protected readonly input = signal(this.example);

  /** Prefix chosen in the split panel; `null` until the visitor picks one. */
  private readonly chosenPrefix = signal<number | null>(null);

  /** Live parse of the input box. */
  protected readonly parsed = computed(() =>
    parseCidrInput(this.input(), DEFAULT_PREFIX),
  );

  /** Narrowed view of the parsed value for the results panel. */
  protected readonly subnet = computed<SubnetInfo | null>(() => {
    const result = this.parsed();
    return result.ok ? computeSubnet(result.value.ip, result.value.prefix) : null;
  });

  /** True when the visitor typed a bare address and `/24` was assumed. */
  protected readonly assumedPrefix = computed(() => {
    const result = this.parsed();
    return result.ok && result.value.assumedPrefix;
  });

  /**
   * Translation key for the reason the input was rejected. The parser returns
   * a stable `ERR_*` sub-key, so the template needs the `SUBNET.` prefix.
   */
  protected readonly errorKey = computed<string>(() => {
    const result = this.parsed();
    return result.ok ? '' : `SUBNET.${result.error}`;
  });

  /** Split choices that are valid for the prefix currently on screen. */
  protected readonly splitOptions = computed(() => {
    const subnet = this.subnet();
    return subnet ? splitOptions(subnet.prefix, SPLIT_MAX_PREFIX) : [];
  });

  /**
   * Prefix the split table is showing. Falls back to the first (longest)
   * available choice when the visitor has not picked one, or when their pick
   * is no longer valid for the current subnet.
   */
  protected readonly splitPrefix = computed<number | null>(() => {
    const options = this.splitOptions();
    if (!options.length) {
      return null;
    }

    const chosen = this.chosenPrefix();
    const match = options.find((option) => option.prefix === chosen);
    return match ? match.prefix : options[0].prefix;
  });

  /** Capped slice list plus the true subnet count. */
  private readonly splitPreview = computed(() => {
    const subnet = this.subnet();
    const prefix = this.splitPrefix();
    if (!subnet || prefix === null) {
      return null;
    }
    return splitSubnets(subnet.network, subnet.prefix, prefix, SPLIT_ROW_LIMIT);
  });

  /**
   * Every string the split panel renders, formatted here rather than in the
   * template so change detection never re-runs formatting or translation.
   */
  protected readonly splitView = computed(() => {
    const subnet = this.subnet();
    if (!subnet) {
      return null;
    }

    const options = this.splitOptions().map((option) => ({
      prefix: option.prefix,
      label: this.t('SPLIT_OPTION', {
        prefix: option.prefix,
        count: formatCount(option.total),
      }),
    }));

    const preview = this.splitPreview();
    if (!preview?.ok || !preview.slices.length) {
      return {
        options,
        ready: false,
        totalLabel: '',
        withinLabel: this.t('SPLIT_WITHIN', {
          network: subnet.network,
          prefix: subnet.prefix,
        }),
        eachLabel: '',
        rowCount: 0,
        truncatedLabel: '',
        slices: [] as {
          readonly network: string;
          readonly broadcast: string;
          readonly range: string;
          readonly usable: string;
        }[],
      };
    }

    const first = preview.slices[0];

    return {
      options,
      ready: true,
      totalLabel: this.t('SPLIT_COUNT', { value: formatCount(preview.total) }),
      withinLabel: this.t('SPLIT_WITHIN', {
        network: subnet.network,
        prefix: subnet.prefix,
      }),
      eachLabel: this.t('SPLIT_EACH', {
        usable: formatCount(first.usable),
        total: formatCount(first.total),
      }),
      rowCount: preview.slices.length,
      truncatedLabel: preview.truncated
        ? this.t('SPLIT_TRUNCATED_LONG', {
            shown: formatCount(preview.slices.length),
            total: formatCount(preview.total),
          })
        : '',
      slices: preview.slices.map((slice) => ({
        network: slice.network,
        broadcast: slice.broadcast,
        range: `${slice.firstHost} – ${slice.lastHost}`,
        usable: formatCount(slice.usable),
      })),
    };
  });

  /** One-line summary announced to screen readers whenever the input changes. */
  protected readonly subnetSummary = computed(() => {
    const subnet = this.subnet();
    if (!subnet) {
      return '';
    }
    return this.t('SUMMARY', {
      cidr: subnet.cidr,
      network: subnet.network,
      broadcast: subnet.broadcast,
      usable: formatCount(subnet.usable),
    });
  });

  protected readonly copiedReport = computed(() => this.clipboard.isCopied('report'));
  protected readonly copiedNetwork = computed(() => this.clipboard.isCopied('network'));

  /** 32 network/host bits of the network address, for the boundary view. */
  protected readonly binaryBoundary = computed(() => {
    const subnet = this.subnet();
    if (!subnet) {
      return null;
    }
    const bits = binaryString(subnet.network).replace(/\./g, '');
    return {
      networkBits: bits.slice(0, subnet.prefix),
      hostBits: bits.slice(subnet.prefix),
      prefix: subnet.prefix,
    };
  });

  /** Human-readable count, e.g. `65,534`. */
  protected count(value: number): string {
    return formatCount(value);
  }

  /** Translate a `SUBNET.` key, with optional interpolation parameters. */
  private t(key: string, params?: Record<string, unknown>): string {
    return this.i18n.instant(`SUBNET.${key}`, params);
  }

  protected onInput(value: string): void {
    this.input.set(value);
  }

  protected onSplitPrefixChange(value: string): void {
    this.chosenPrefix.set(Number(value));
  }

  protected async copyReport(): Promise<void> {
    const text = this.reportText();
    if (text) {
      await this.clipboard.copyWithFeedback(text, 'report');
    }
  }

  protected async copyNetwork(): Promise<void> {
    const network = this.subnet()?.network;
    if (network) {
      await this.clipboard.copyWithFeedback(network, 'network');
    }
  }

  /** Plain-text version of the results panel, ready to paste into a ticket. */
  private reportText(): string {
    const subnet = this.subnet();
    if (!subnet) {
      return '';
    }

    const line = (key: string, value: string): string => {
      const label = this.t(key);
      const padded =
        label.length >= REPORT_KEY_WIDTH
          ? `${label} `
          : label.padEnd(REPORT_KEY_WIDTH, ' ');
      return `${padded}${value}`;
    };

    const rows: string[] = [
      line('CIDR', subnet.cidr),
      line('NETWORK', subnet.network),
      line('BROADCAST', subnet.broadcast),
      line('FIRST_HOST', subnet.firstHost),
      line('LAST_HOST', subnet.lastHost),
      line(
        'USABLE',
        subnet.isPointToPoint
          ? `${this.count(subnet.usable)} (RFC 3021)`
          : this.count(subnet.usable),
      ),
      line('TOTAL', this.count(subnet.total)),
      line('MASK', subnet.mask),
      line('WILDCARD', subnet.wildcard),
      line('PREFIX_LENGTH', `/${subnet.prefix}`),
      line('CLASS', subnet.ipClass),
      line('SCOPE', this.t(subnet.scope.key)),
    ];

    rows.push('');
    rows.push(this.t('BINARY_TITLE'));
    rows.push(`  ${this.t('BINARY_ADDRESS')}  ${binaryString(subnet.network)}`);
    rows.push(`  ${this.t('BINARY_MASK')}  ${subnet.binaryMask}`);

    const split = this.splitPreview();
    if (split?.ok && split.slices.length) {
      rows.push('');
      rows.push(this.t('SPLIT_TABLE_TITLE', { prefix: split.slices[0].prefix }));
      rows.push(
        line('SPLIT_TOTAL', this.t('SPLIT_COUNT', { value: this.count(split.total) })),
      );
      rows.push('');
      rows.push(
        `${this.t('SPLIT_NETWORK').padEnd(REPORT_IP_WIDTH, ' ')}${this.t('SPLIT_BROADCAST').padEnd(REPORT_IP_WIDTH, ' ')}${this.t('SPLIT_USABLE_RANGE')}`,
      );
      for (const slice of split.slices) {
        rows.push(
          `${slice.network.padEnd(REPORT_IP_WIDTH, ' ')}${slice.broadcast.padEnd(REPORT_IP_WIDTH, ' ')}${slice.firstHost} – ${slice.lastHost}`,
        );
      }
      if (split.truncated) {
        rows.push(this.t('SPLIT_TRUNCATED'));
      }
    }

    return rows.join('\n');
  }
}
