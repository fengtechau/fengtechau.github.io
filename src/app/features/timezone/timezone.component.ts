import { Component, computed, inject, signal } from '@angular/core';
import { FontAwesomeModule } from '@fortawesome/angular-fontawesome';
import {
  faArrowRight,
  faArrowRightArrowLeft,
  faCalendarDay,
  faCheck,
  faChevronDown,
  faCircleCheck,
  faCircleXmark,
  faClock,
  faCopy,
  faForwardStep,
  faRepeat,
  faTriangleExclamation,
} from '@fortawesome/free-solid-svg-icons';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';

import { ClipboardService } from '../../core/services/clipboard.service';
import { ToolShellComponent } from '../../shared/ui/tool-shell/tool-shell.component';
import {
  CITIES,
  CityId,
  DEFAULT_DESTINATION_CITY,
  DEFAULT_SOURCE_CITY,
  PlannerIssue,
  SlotStatus,
  TranslateFn,
  buildSummaryText,
  cityLabelKey,
  dayLabelKey,
  formatDateLabel,
  formatDuration,
  formatOffset,
  formatIsoDate,
  getCity,
  nextWeekday,
  parseIsoDate,
  planDay,
  statusLabelKey,
  statusLabelParams,
  todayInZone,
  validatePlannerInput,
} from './timezone.utils';

/**
 * Sydney meeting planner.
 *
 * All time-zone maths, validation, ranking and formatting live in
 * `timezone.utils.ts`; this component only owns the three input signals, the
 * derived view values and the clipboard wiring.
 */
@Component({
  selector: 'app-timezone',
  standalone: true,
  imports: [FontAwesomeModule, TranslatePipe, ToolShellComponent],
  templateUrl: './timezone.component.html',
  styleUrl: './timezone.component.scss',
})
export class TimezoneComponent {
  private readonly clipboard = inject(ClipboardService);
  private readonly translate = inject(TranslateService);

  protected readonly icons = {
    faArrowRight,
    faArrowRightArrowLeft,
    faCalendarDay,
    faCheck,
    faChevronDown,
    faCircleCheck,
    faCircleXmark,
    faClock,
    faCopy,
    faForwardStep,
    faRepeat,
    faTriangleExclamation,
  };

  protected readonly cities = CITIES;

  /** Source city; the chosen date is the calendar date there. Defaults to Sydney. */
  protected readonly sourceId = signal<CityId>(DEFAULT_SOURCE_CITY);
  /** Destination city. Defaults to Singapore, which shares Sydney's afternoon. */
  protected readonly destinationId = signal<CityId>(DEFAULT_DESTINATION_CITY);
  /** `YYYY-MM-DD` value from the date input; today in Sydney, or Monday after a weekend. */
  protected readonly dateInput = signal(this.openingDate());

  private readonly source = computed(() => getCity(this.sourceId()) ?? CITIES[0]);
  private readonly destination = computed(
    () => getCity(this.destinationId()) ?? CITIES[0],
  );

  private readonly validation = computed(() =>
    validatePlannerInput({
      sourceCityId: this.sourceId(),
      destinationCityId: this.destinationId(),
      date: this.dateInput(),
    }),
  );

  /** Complete plan for the current controls, or `null` when an input is invalid. */
  protected readonly plan = computed(() =>
    planDay(this.sourceId(), this.destinationId(), this.dateInput()),
  );

  protected readonly issues = computed<readonly PlannerIssue[]>(() => {
    const validation = this.validation();
    return validation.ok ? [] : validation.issues;
  });

  protected readonly sourceName = computed(() =>
    this.t(cityLabelKey(this.source().id)),
  );
  protected readonly destinationName = computed(() =>
    this.t(cityLabelKey(this.destination().id)),
  );

  private readonly locale = computed(() =>
    this.translate.currentLang() === 'zh' ? 'zh-CN' : 'en-AU',
  );

  private readonly translateFn: TranslateFn = (key, params) => this.t(key, params);

  protected readonly dateLabel = computed(() => {
    const plan = this.plan();
    return plan ? formatDateLabel(plan.date, this.locale()) : '';
  });

  protected readonly overlapDuration = computed(() => {
    const plan = this.plan();
    return plan ? formatDuration(plan.sharedMinutes, this.translateFn) : '';
  });

  /** Plain-text version of the results, ready to paste into an email or chat. */
  protected readonly summaryText = computed(() => {
    const plan = this.plan();
    return plan ? buildSummaryText(plan, this.translateFn, this.locale()) : '';
  });

  protected readonly copied = computed(() =>
    this.clipboard.isCopied('timezone-summary'),
  );

  /**
   * True when there is no overlap because a weekend is in the way (the default
   * date is "today", which is a Saturday or Sunday two days in seven). The
   * weekend explanation is then worth showing next to the empty-overlap message.
   */
  protected readonly weekendGap = computed(() => {
    const plan = this.plan();
    if (!plan || plan.sharedMinutes > 0) {
      return false;
    }
    const sourceWorks = plan.rows.some((row) => row.sourceWorking);
    const destinationWorks = plan.rows.some((row) => row.destinationWorking);
    return !sourceWorks || !destinationWorks;
  });

  // ---- Template helpers --------------------------------------------------

  private t(key: string, params?: Record<string, string | number>): string {
    // `currentLang` is a signal: reading it keeps computed labels in step with
    // a language switch, since the values below use the non-reactive instant().
    this.translate.currentLang();
    return this.translate.instant(key, params) as string;
  }

  protected cityKey(id: CityId): string {
    return cityLabelKey(id);
  }

  protected dayKey(delta: number): string {
    return dayLabelKey(delta);
  }

  protected offset(minutes: number): string {
    return formatOffset(minutes);
  }

  protected statusKey(status: SlotStatus): string {
    return statusLabelKey(status);
  }

  protected statusParams(status: SlotStatus): Record<string, string> {
    return statusLabelParams(status, this.sourceName(), this.destinationName());
  }

  protected chipClass(status: SlotStatus): string {
    switch (status) {
      case 'both':
        return 'ft-chip--success';
      case 'source':
      case 'destination':
        return 'ft-chip--brand';
      default:
        return '';
    }
  }

  protected statusIcon(status: SlotStatus) {
    switch (status) {
      case 'both':
        return this.icons.faCircleCheck;
      case 'source':
      case 'destination':
        return this.icons.faClock;
      case 'skipped':
        return this.icons.faForwardStep;
      default:
        return this.icons.faCircleXmark;
    }
  }

  protected hasIssue(issue: PlannerIssue): boolean {
    return this.issues().includes(issue);
  }

  protected issueKey(issue: PlannerIssue): string {
    return `TIMEZONE.${issue}`;
  }

  // ---- Controls -----------------------------------------------------------

  private openingDate(): string {
    const today = todayInZone('Australia/Sydney');
    const parsed = parseIsoDate(today);
    return parsed ? formatIsoDate(nextWeekday(parsed)) : today;
  }

  protected onSourceChange(event: Event): void {
    this.sourceId.set((event.target as HTMLSelectElement).value as CityId);
  }

  protected onDestinationChange(event: Event): void {
    this.destinationId.set((event.target as HTMLSelectElement).value as CityId);
  }

  protected onDateInput(event: Event): void {
    this.dateInput.set((event.target as HTMLInputElement).value);
  }

  /** Swaps the two city selects; the chosen civil date stays as it is. */
  protected swapCities(): void {
    const source = this.sourceId();
    this.sourceId.set(this.destinationId());
    this.destinationId.set(source);
  }

  // ---- Clipboard ----------------------------------------------------------

  protected async copySummary(): Promise<void> {
    const text = this.summaryText();
    if (text) {
      await this.clipboard.copyWithFeedback(text, 'timezone-summary');
    }
  }
}
