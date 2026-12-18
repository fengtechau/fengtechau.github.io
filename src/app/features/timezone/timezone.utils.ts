/**
 * Pure logic for the Sydney meeting planner.
 *
 * Everything here works on explicit IANA time zones through `Intl` only — no
 * Angular, no DOM, no dependencies and no reliance on the machine's local time
 * zone. Wall-clock times are converted with a validated round trip, so a time
 * skipped by daylight saving is reported as nonexistent rather than quietly
 * sliding into the next hour.
 */

export const MS_PER_MINUTE = 60_000;
export const MS_PER_HOUR = 3_600_000;
export const MS_PER_DAY = 86_400_000;
export const HOURS_IN_DAY = 24;
export const SLOT_MINUTES = 60;

/** Working hours are the same in every city: 09:00–17:00, Monday–Friday. */
export const WORK_START_HOUR = 9;
export const WORK_END_HOUR = 17;
export const WORK_START_MINUTE = WORK_START_HOUR * 60;
export const WORK_END_MINUTE = WORK_END_HOUR * 60;

/** Clock minute that breaks ties between equally awkward suggestions. */
export const PREFERRED_MINUTE = 11 * 60;

/** Shown in the destination column when the source wall time does not exist. */
export const MISSING_TIME_LABEL = '—';

// ---------------------------------------------------------------------------
// Cities
// ---------------------------------------------------------------------------

export const CITY_IDS = [
  'sydney',
  'melbourne',
  'brisbane',
  'adelaide',
  'perth',
  'auckland',
  'singapore',
  'hong-kong',
  'tokyo',
  'london',
  'new-york',
  'los-angeles',
  'san-francisco',
  'vancouver',
  'toronto',
  'paris',
  'berlin',
  'dubai',
  'mumbai',
] as const;

export type CityId = (typeof CITY_IDS)[number];

export interface City {
  /** Stable id; also the suffix of the `TIMEZONE.CITY_*` translation key. */
  readonly id: CityId;
  /** IANA time zone identifier. */
  readonly zone: string;
}

export const CITIES: readonly City[] = [
  { id: 'sydney', zone: 'Australia/Sydney' },
  { id: 'melbourne', zone: 'Australia/Melbourne' },
  { id: 'brisbane', zone: 'Australia/Brisbane' },
  { id: 'adelaide', zone: 'Australia/Adelaide' },
  { id: 'perth', zone: 'Australia/Perth' },
  { id: 'auckland', zone: 'Pacific/Auckland' },
  { id: 'singapore', zone: 'Asia/Singapore' },
  { id: 'hong-kong', zone: 'Asia/Hong_Kong' },
  { id: 'tokyo', zone: 'Asia/Tokyo' },
  { id: 'london', zone: 'Europe/London' },
  { id: 'new-york', zone: 'America/New_York' },
  { id: 'los-angeles', zone: 'America/Los_Angeles' },
  { id: 'san-francisco', zone: 'America/Los_Angeles' },
  { id: 'vancouver', zone: 'America/Vancouver' },
  { id: 'toronto', zone: 'America/Toronto' },
  { id: 'paris', zone: 'Europe/Paris' },
  { id: 'berlin', zone: 'Europe/Berlin' },
  { id: 'dubai', zone: 'Asia/Dubai' },
  { id: 'mumbai', zone: 'Asia/Kolkata' },
];

export const DEFAULT_SOURCE_CITY: CityId = 'sydney';
export const DEFAULT_DESTINATION_CITY: CityId = 'singapore';

/** Looks up a city by stable id; `undefined` for anything unknown. */
export function getCity(id: string): City | undefined {
  return CITIES.find((city) => city.id === id);
}

/** Translation key for a city's display name. */
export function cityLabelKey(id: CityId): string {
  return `TIMEZONE.CITY_${id.toUpperCase().replace(/-/g, '_')}`;
}

// ---------------------------------------------------------------------------
// Calendar dates (plain civil dates, never a machine-local `Date`)
// ---------------------------------------------------------------------------

export interface CalendarDate {
  readonly year: number;
  readonly month: number;
  readonly day: number;
}

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MIN_YEAR = 1000;
const MAX_YEAR = 9999;
const MINUTES_PER_DAY = HOURS_IN_DAY * 60;

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function calendarUtcMs(date: CalendarDate): number {
  return Date.UTC(date.year, date.month - 1, date.day);
}

function calendarFromUtcMs(ms: number): CalendarDate {
  const date = new Date(ms);
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
  };
}

/** True when the three numbers name a real proleptic-Gregorian date. */
export function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
    return false;
  }
  if (
    year < MIN_YEAR ||
    year > MAX_YEAR ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31
  ) {
    return false;
  }
  const candidate = new Date(Date.UTC(year, month - 1, day));
  return (
    candidate.getUTCFullYear() === year &&
    candidate.getUTCMonth() === month - 1 &&
    candidate.getUTCDate() === day
  );
}

/** Parses a strict `YYYY-MM-DD` string; rejects impossible dates. */
export function parseIsoDate(value: string): CalendarDate | null {
  const match = ISO_DATE_RE.exec(value);
  if (!match) {
    return null;
  }
  const date: CalendarDate = {
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
  };
  return isValidCalendarDate(date.year, date.month, date.day) ? date : null;
}

/** Formats a calendar date as `YYYY-MM-DD`. */
export function formatIsoDate(date: CalendarDate): string {
  return `${String(date.year).padStart(4, '0')}-${pad2(date.month)}-${pad2(date.day)}`;
}

/** Adds whole calendar days without involving the machine's time zone. */
export function addDays(date: CalendarDate, days: number): CalendarDate {
  return calendarFromUtcMs(calendarUtcMs(date) + days * MS_PER_DAY);
}

/** Negative when `a` is earlier than `b`, positive when it is later. */
export function compareCalendarDates(a: CalendarDate, b: CalendarDate): number {
  return calendarUtcMs(a) - calendarUtcMs(b);
}

/** Whole calendar days from `from` to `to` (can be negative). */
export function dayDelta(from: CalendarDate, to: CalendarDate): number {
  return Math.round((calendarUtcMs(to) - calendarUtcMs(from)) / MS_PER_DAY);
}

/** ISO weekday: 1 = Monday … 7 = Sunday. */
export function isoWeekday(date: CalendarDate): number {
  const day = new Date(calendarUtcMs(date)).getUTCDay();
  return day === 0 ? 7 : day;
}

// ---------------------------------------------------------------------------
// Intl-backed time zone conversion
// ---------------------------------------------------------------------------

const zoneFormatters = new Map<string, Intl.DateTimeFormat>();

function zoneFormatter(timeZone: string): Intl.DateTimeFormat {
  const cached = zoneFormatters.get(timeZone);
  if (cached) {
    return cached;
  }
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  zoneFormatters.set(timeZone, formatter);
  return formatter;
}

export interface ZonedParts {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly hour: number;
  readonly minute: number;
  readonly second: number;
}

/** Civil date and clock time of a UTC instant in the given IANA zone. */
export function getZonedParts(instant: number, timeZone: string): ZonedParts {
  const parts = zoneFormatter(timeZone).formatToParts(new Date(instant));
  let year = 0;
  let month = 0;
  let day = 0;
  let hour = 0;
  let minute = 0;
  let second = 0;
  for (const part of parts) {
    switch (part.type) {
      case 'year':
        year = Number(part.value);
        break;
      case 'month':
        month = Number(part.value);
        break;
      case 'day':
        day = Number(part.value);
        break;
      case 'hour':
        hour = Number(part.value);
        break;
      case 'minute':
        minute = Number(part.value);
        break;
      case 'second':
        second = Number(part.value);
        break;
      default:
        break;
    }
  }
  return { year, month, day, hour, minute, second };
}

/** Offset from UTC in minutes at an instant; east of Greenwich is positive. */
export function getOffsetMinutes(instant: number, timeZone: string): number {
  const parts = getZonedParts(instant, timeZone);
  const asUtc = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
  );
  // `Intl` has second precision; trim milliseconds so the subtraction is exact.
  const truncated = Math.floor(instant / 1000) * 1000;
  return Math.round((asUtc - truncated) / MS_PER_MINUTE);
}

export interface ResolvedWallTime {
  /** UTC instant of the wall time. */
  readonly instant: number;
  /** UTC offset at that instant, in minutes. */
  readonly offsetMinutes: number;
  /** True when the wall time occurs twice (clocks going back); the earlier instant wins. */
  readonly ambiguous: boolean;
}

/**
 * Converts a wall-clock time in an IANA zone to a UTC instant.
 *
 * Returns `null` when the wall time does not exist there — the hour skipped
 * when clocks go forward. Ambiguous times (clocks going back) resolve to the
 * first occurrence and set `ambiguous: true`. Both outcomes come from
 * formatting the candidate instant back into the zone and checking that every
 * field matches what was requested.
 */
export function resolveWallTime(
  date: CalendarDate,
  hour: number,
  minute: number,
  timeZone: string,
): ResolvedWallTime | null {
  if (!isValidCalendarDate(date.year, date.month, date.day)) {
    return null;
  }
  if (!Number.isInteger(hour) || hour < 0 || hour > 23) {
    return null;
  }
  if (!Number.isInteger(minute) || minute < 0 || minute > 59) {
    return null;
  }

  const wallMs = Date.UTC(date.year, date.month - 1, date.day, hour, minute, 0, 0);

  // The real instant is within 14 hours of `wallMs`, so probing a day and a
  // half either side sees both sides of any nearby transition. The second pass
  // adds the offset in force at each candidate instant, covering a transition
  // that lies between a probe and the requested wall time.
  const offsets = new Set<number>();
  for (const probe of [
    wallMs - 36 * MS_PER_HOUR,
    wallMs - 12 * MS_PER_HOUR,
    wallMs,
    wallMs + 12 * MS_PER_HOUR,
    wallMs + 36 * MS_PER_HOUR,
  ]) {
    offsets.add(getOffsetMinutes(probe, timeZone));
  }
  for (const offset of [...offsets]) {
    offsets.add(getOffsetMinutes(wallMs - offset * MS_PER_MINUTE, timeZone));
  }

  const matches: number[] = [];
  for (const offset of offsets) {
    const candidate = wallMs - offset * MS_PER_MINUTE;
    const parts = getZonedParts(candidate, timeZone);
    if (
      parts.year === date.year &&
      parts.month === date.month &&
      parts.day === date.day &&
      parts.hour === hour &&
      parts.minute === minute &&
      parts.second === 0 &&
      !matches.includes(candidate)
    ) {
      matches.push(candidate);
    }
  }

  if (matches.length === 0) {
    return null;
  }
  matches.sort((a, b) => a - b);
  const instant = matches[0];
  return {
    instant,
    offsetMinutes: getOffsetMinutes(instant, timeZone),
    ambiguous: matches.length > 1,
  };
}

/** `09:05` in the given zone for a UTC instant. */
export function formatTimeInZone(instant: number, timeZone: string): string {
  const parts = getZonedParts(instant, timeZone);
  return `${pad2(parts.hour)}:${pad2(parts.minute)}`;
}

/** `660` → `UTC+11`, `330` → `UTC+05:30`, `-480` → `UTC-08`, `0` → `UTC+00`. */
export function formatOffset(offsetMinutes: number): string {
  const rounded = Math.round(offsetMinutes);
  const sign = rounded < 0 ? '-' : '+';
  const absolute = Math.abs(rounded);
  const hours = Math.floor(absolute / 60);
  const minutes = absolute % 60;
  return `UTC${sign}${pad2(hours)}${minutes === 0 ? '' : `:${pad2(minutes)}`}`;
}

/** Today's `YYYY-MM-DD` in a zone, independent of the machine's time zone. */
export function todayInZone(timeZone: string, now: number = Date.now()): string {
  const parts = getZonedParts(now, timeZone);
  return formatIsoDate({ year: parts.year, month: parts.month, day: parts.day });
}

/**
 * The same date on a weekday, or the following Monday when it falls on a
 * weekend. Used as the planner's opening date so a Saturday visit does not
 * land on an empty shared-hours result before the visitor has touched a control.
 */
export function nextWeekday(date: CalendarDate): CalendarDate {
  let candidate = date;
  while (isoWeekday(candidate) > 5) {
    candidate = addDays(candidate, 1);
  }
  return candidate;
}

/** First instant of a civil day. Handles zones whose midnight is skipped. */
function startOfDayInstant(date: CalendarDate, timeZone: string): number {
  for (let hour = 0; hour < HOURS_IN_DAY; hour++) {
    const resolved = resolveWallTime(date, hour, 0, timeZone);
    if (resolved) {
      return resolved.instant;
    }
  }
  // A whole skipped date (not present in our city list): keep the interval
  // finite so callers never see NaN.
  return calendarUtcMs(date);
}

// ---------------------------------------------------------------------------
// Working hours, penalty scoring and overlap
// ---------------------------------------------------------------------------

/** A one-hour slot counts as working only when all 60 minutes are inside 09:00–17:00. */
export function isWorkingSlot(isoDay: number, startMinuteOfDay: number): boolean {
  return (
    isoDay >= 1 &&
    isoDay <= 5 &&
    startMinuteOfDay >= WORK_START_MINUTE &&
    startMinuteOfDay + SLOT_MINUTES <= WORK_END_MINUTE
  );
}

/**
 * Awkwardness weight for one local minute.
 *
 * - 0 inside Monday–Friday 09:00–17:00
 * - 1 on a weekday evening (17:00–22:00) or during weekend daytime
 * - 2 in the early morning (06:00–09:00) or late evening (22:00–24:00)
 * - 3 overnight (00:00–06:00)
 */
export function minuteAwkwardness(isoDay: number, minuteOfDay: number): number {
  const inWorkingWindow =
    isoDay >= 1 &&
    isoDay <= 5 &&
    minuteOfDay >= WORK_START_MINUTE &&
    minuteOfDay < WORK_END_MINUTE;
  if (inWorkingWindow) {
    return 0;
  }
  if (minuteOfDay >= 22 * 60) {
    return 2;
  }
  if (minuteOfDay < 6 * 60) {
    return 3;
  }
  if (minuteOfDay < WORK_START_MINUTE) {
    return 2;
  }
  return 1;
}

/**
 * Penalty score for one local hour slot: the sum of its 60 minute weights.
 * Handles a slot that crosses local midnight (possible for a half-hour zone).
 */
export function slotPenalty(isoDay: number, startMinuteOfDay: number): number {
  let total = 0;
  for (let offset = 0; offset < SLOT_MINUTES; offset++) {
    const absolute = startMinuteOfDay + offset;
    const dayShift = Math.floor(absolute / MINUTES_PER_DAY);
    const minute = absolute % MINUTES_PER_DAY;
    const day = (((isoDay - 1 + dayShift) % 7) + 7) % 7;
    total += minuteAwkwardness(day + 1, minute);
  }
  return total;
}

interface UtcInterval {
  readonly start: number;
  readonly end: number;
}

function workingIntervals(zone: string, date: CalendarDate): UtcInterval[] {
  if (isoWeekday(date) > 5) {
    return [];
  }
  const start = resolveWallTime(date, WORK_START_HOUR, 0, zone);
  const end = resolveWallTime(date, WORK_END_HOUR, 0, zone);
  if (!start || !end || end.instant <= start.instant) {
    return [];
  }
  return [{ start: start.instant, end: end.instant }];
}

export interface SharedRange {
  readonly start: number;
  readonly end: number;
  readonly minutes: number;
  readonly sourceStart: string;
  readonly sourceEnd: string;
  readonly destinationStart: string;
  readonly destinationEnd: string;
  /** Destination calendar date minus the source date at the range start. */
  readonly destinationDayDelta: number;
}

/**
 * Exact working-hour overlap for the source city's civil day, measured in
 * minutes (so half-hour zones produce a half-hour overlap when one exists).
 * Each range is clipped to the source day; destination working windows are
 * gathered for the neighbouring civil dates too, because the date line often
 * puts the two cities on different calendar days.
 */
export function sharedWorkingRanges(
  sourceZone: string,
  destinationZone: string,
  date: CalendarDate,
): SharedRange[] {
  const dayStart = startOfDayInstant(date, sourceZone);
  const dayEnd = startOfDayInstant(addDays(date, 1), sourceZone);

  const sourceIntervals = workingIntervals(sourceZone, date)
    .map((interval) => ({
      start: Math.max(interval.start, dayStart),
      end: Math.min(interval.end, dayEnd),
    }))
    .filter((interval) => interval.end > interval.start);

  const destinationIntervals: UtcInterval[] = [];
  for (const shift of [-2, -1, 0, 1, 2]) {
    destinationIntervals.push(
      ...workingIntervals(destinationZone, addDays(date, shift)),
    );
  }

  const raw: UtcInterval[] = [];
  for (const sourceInterval of sourceIntervals) {
    for (const destinationInterval of destinationIntervals) {
      const start = Math.max(sourceInterval.start, destinationInterval.start);
      const end = Math.min(sourceInterval.end, destinationInterval.end);
      if (end > start) {
        raw.push({ start, end });
      }
    }
  }
  raw.sort((a, b) => a.start - b.start || a.end - b.end);

  const merged: { start: number; end: number }[] = [];
  for (const interval of raw) {
    const last = merged[merged.length - 1];
    if (last && interval.start <= last.end) {
      last.end = Math.max(last.end, interval.end);
    } else {
      merged.push({ start: interval.start, end: interval.end });
    }
  }

  return merged.map((interval) => {
    const destinationStart = getZonedParts(interval.start, destinationZone);
    return {
      start: interval.start,
      end: interval.end,
      minutes: Math.round((interval.end - interval.start) / MS_PER_MINUTE),
      sourceStart: formatTimeInZone(interval.start, sourceZone),
      sourceEnd: formatTimeInZone(interval.end, sourceZone),
      destinationStart: formatTimeInZone(interval.start, destinationZone),
      destinationEnd: formatTimeInZone(interval.end, destinationZone),
      destinationDayDelta: dayDelta(date, {
        year: destinationStart.year,
        month: destinationStart.month,
        day: destinationStart.day,
      }),
    };
  });
}

// ---------------------------------------------------------------------------
// Input validation
// ---------------------------------------------------------------------------

export interface PlannerInput {
  readonly sourceCityId: string;
  readonly destinationCityId: string;
  readonly date: string;
}

export type PlannerIssue =
  'INVALID_DATE' | 'INVALID_SOURCE_CITY' | 'INVALID_DESTINATION_CITY';

export type PlannerValidation =
  | {
      readonly ok: true;
      readonly value: {
        readonly source: City;
        readonly destination: City;
        readonly date: CalendarDate;
        readonly sameCity: boolean;
      };
    }
  | { readonly ok: false; readonly issues: readonly PlannerIssue[] };

/** Validates raw form values and reports every problem at once. */
export function validatePlannerInput(input: PlannerInput): PlannerValidation {
  const date = parseIsoDate(input.date);
  const source = getCity(input.sourceCityId);
  const destination = getCity(input.destinationCityId);
  const issues: PlannerIssue[] = [];
  if (!date) {
    issues.push('INVALID_DATE');
  }
  if (!source) {
    issues.push('INVALID_SOURCE_CITY');
  }
  if (!destination) {
    issues.push('INVALID_DESTINATION_CITY');
  }
  if (!date || !source || !destination) {
    return { ok: false, issues };
  }
  return {
    ok: true,
    value: { source, destination, date, sameCity: source.id === destination.id },
  };
}

// ---------------------------------------------------------------------------
// Day plan: rows, overlap and suggestions
// ---------------------------------------------------------------------------

export type SlotStatus = 'both' | 'source' | 'destination' | 'outside' | 'skipped';

export interface PlannerRow {
  /** Source wall-clock hour, 0–23. */
  readonly sourceHour: number;
  /** Source wall time, `HH:00`. For a nonexistent time this is the nominal hour. */
  readonly sourceLabel: string;
  /** False when the clocks skip this source wall time on the chosen date. */
  readonly exists: boolean;
  /** True when clocks go back and this hour happens twice (first occurrence shown). */
  readonly ambiguous: boolean;
  readonly instant: number | null;
  readonly destinationLabel: string;
  /** Destination calendar date minus the source date: -1, 0 or 1. */
  readonly dayDelta: number;
  readonly sourceWorking: boolean;
  readonly destinationWorking: boolean;
  readonly status: SlotStatus;
  /** Awkwardness score; lower is better. Zero means both cities are working. */
  readonly penalty: number;
  /** Distance of both local start times from 11:00; the ranking tie-break. */
  readonly balance: number;
}

export interface PlannerResult {
  readonly source: City;
  readonly destination: City;
  readonly date: CalendarDate;
  readonly dateIso: string;
  readonly sameCity: boolean;
  /** UTC offsets in force around midday in the source city on the chosen date. */
  readonly sourceOffsetMinutes: number;
  readonly destinationOffsetMinutes: number;
  /** Exactly 24 rows, one per source local hour, including skipped ones. */
  readonly rows: readonly PlannerRow[];
  readonly sharedRanges: readonly SharedRange[];
  readonly sharedMinutes: number;
  /** The three least awkward valid hours, best first. */
  readonly suggestions: readonly PlannerRow[];
  readonly skippedHours: readonly number[];
  readonly repeatedHours: readonly number[];
}

/** Ranking order: less awkward first, then closer to 11:00 in both cities, then earlier. */
export function compareSuggestions(a: PlannerRow, b: PlannerRow): number {
  return a.penalty - b.penalty || a.balance - b.balance || a.sourceHour - b.sourceHour;
}

/**
 * Builds the complete plan for a source date. Returns `null` when an input is
 * invalid; use {@link validatePlannerInput} to explain why.
 */
export function planDay(
  sourceCityId: string,
  destinationCityId: string,
  isoDate: string,
): PlannerResult | null {
  const validation = validatePlannerInput({
    sourceCityId,
    destinationCityId,
    date: isoDate,
  });
  if (!validation.ok) {
    return null;
  }
  const { source, destination, date, sameCity } = validation.value;
  const sourceDay = isoWeekday(date);
  const rows: PlannerRow[] = [];

  for (let hour = 0; hour < HOURS_IN_DAY; hour++) {
    const resolved = resolveWallTime(date, hour, 0, source.zone);
    if (!resolved) {
      rows.push({
        sourceHour: hour,
        sourceLabel: `${pad2(hour)}:00`,
        exists: false,
        ambiguous: false,
        instant: null,
        destinationLabel: MISSING_TIME_LABEL,
        dayDelta: 0,
        sourceWorking: false,
        destinationWorking: false,
        status: 'skipped',
        penalty: 0,
        balance: 0,
      });
      continue;
    }

    const destinationParts = getZonedParts(resolved.instant, destination.zone);
    const destinationDate: CalendarDate = {
      year: destinationParts.year,
      month: destinationParts.month,
      day: destinationParts.day,
    };
    const destinationDay = isoWeekday(destinationDate);
    const destinationStartMinute = destinationParts.hour * 60 + destinationParts.minute;
    const sourceWorking = isWorkingSlot(sourceDay, hour * 60);
    const destinationWorking = isWorkingSlot(destinationDay, destinationStartMinute);
    const status: SlotStatus = sourceWorking
      ? destinationWorking
        ? 'both'
        : 'source'
      : destinationWorking
        ? 'destination'
        : 'outside';

    rows.push({
      sourceHour: hour,
      sourceLabel: `${pad2(hour)}:00`,
      exists: true,
      ambiguous: resolved.ambiguous,
      instant: resolved.instant,
      destinationLabel: `${pad2(destinationParts.hour)}:${pad2(destinationParts.minute)}`,
      dayDelta: dayDelta(date, destinationDate),
      sourceWorking,
      destinationWorking,
      status,
      penalty:
        slotPenalty(sourceDay, hour * 60) +
        slotPenalty(destinationDay, destinationStartMinute),
      balance:
        Math.abs(hour * 60 - PREFERRED_MINUTE) +
        Math.abs(destinationStartMinute - PREFERRED_MINUTE),
    });
  }

  const sharedRanges = sharedWorkingRanges(source.zone, destination.zone, date);
  const sharedMinutes = sharedRanges.reduce((total, range) => total + range.minutes, 0);
  const suggestions = rows
    .filter((row) => row.exists)
    .sort(compareSuggestions)
    .slice(0, 3);

  const probe =
    rows.find((row) => row.exists && row.sourceHour === 12) ??
    rows.find((row) => row.exists);
  let sourceOffsetMinutes = 0;
  let destinationOffsetMinutes = 0;
  if (probe && probe.instant !== null) {
    sourceOffsetMinutes = getOffsetMinutes(probe.instant, source.zone);
    destinationOffsetMinutes = getOffsetMinutes(probe.instant, destination.zone);
  }

  return {
    source,
    destination,
    date,
    dateIso: formatIsoDate(date),
    sameCity,
    sourceOffsetMinutes,
    destinationOffsetMinutes,
    rows,
    sharedRanges,
    sharedMinutes,
    suggestions,
    skippedHours: rows.filter((row) => !row.exists).map((row) => row.sourceHour),
    repeatedHours: rows.filter((row) => row.ambiguous).map((row) => row.sourceHour),
  };
}

// ---------------------------------------------------------------------------
// Formatting helpers
// ---------------------------------------------------------------------------

export type TranslateFn = (
  key: string,
  params?: Record<string, string | number>,
) => string;

/** Translation key for a destination day offset relative to the source date. */
export function dayLabelKey(delta: number): string {
  if (delta > 0) {
    return 'TIMEZONE.DAY_NEXT';
  }
  if (delta < 0) {
    return 'TIMEZONE.DAY_PREV';
  }
  return 'TIMEZONE.DAY_SAME';
}

/** Translation key for a slot status. */
export function statusLabelKey(status: SlotStatus): string {
  switch (status) {
    case 'both':
      return 'TIMEZONE.STATUS_BOTH';
    case 'source':
    case 'destination':
      return 'TIMEZONE.STATUS_ONE';
    case 'skipped':
      return 'TIMEZONE.STATUS_SKIPPED';
    default:
      return 'TIMEZONE.STATUS_OUTSIDE';
  }
}

/** Interpolation parameters for {@link statusLabelKey}. */
export function statusLabelParams(
  status: SlotStatus,
  sourceName: string,
  destinationName: string,
): Record<string, string> {
  if (status === 'source') {
    return { city: sourceName };
  }
  if (status === 'destination') {
    return { city: destinationName };
  }
  return {};
}

/** Localised date label built with `Intl` (never the machine's time zone). */
export function formatDateLabel(date: CalendarDate, locale = 'en-AU'): string {
  try {
    return new Intl.DateTimeFormat(locale, {
      timeZone: 'UTC',
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }).format(new Date(calendarUtcMs(date)));
  } catch {
    return formatIsoDate(date);
  }
}

/** Localised duration, e.g. `2 h 30 min` / `2 小时 30 分钟`, via the app's strings. */
export function formatDuration(minutes: number, t: TranslateFn): string {
  const total = Math.max(0, Math.round(minutes));
  const hours = Math.floor(total / 60);
  const rest = total % 60;
  if (hours > 0 && rest > 0) {
    return t('TIMEZONE.DURATION_HM', { hours, minutes: rest });
  }
  if (hours > 0) {
    return t('TIMEZONE.DURATION_H', { hours });
  }
  return t('TIMEZONE.DURATION_M', { minutes: rest });
}

/**
 * Plain-text summary for the copy button. `t` translates a `TIMEZONE.*` key
 * with optional interpolation, so the text follows the active site language.
 */
export function buildSummaryText(
  plan: PlannerResult,
  t: TranslateFn,
  locale = 'en-AU',
): string {
  const sourceName = t(cityLabelKey(plan.source.id));
  const destinationName = t(cityLabelKey(plan.destination.id));
  const lines: string[] = [
    `${sourceName} ↔ ${destinationName} — ${formatDateLabel(plan.date, locale)}`,
    `${sourceName} ${formatOffset(plan.sourceOffsetMinutes)} · ${destinationName} ${formatOffset(plan.destinationOffsetMinutes)}`,
    '',
  ];

  if (plan.sharedRanges.length > 0) {
    lines.push(
      t('TIMEZONE.TEXT_SHARED', { duration: formatDuration(plan.sharedMinutes, t) }),
    );
    for (const range of plan.sharedRanges) {
      const day =
        range.destinationDayDelta === 0
          ? ''
          : ` (${t(dayLabelKey(range.destinationDayDelta))})`;
      lines.push(
        `  ${range.sourceStart}–${range.sourceEnd} ${sourceName} = ${range.destinationStart}–${range.destinationEnd} ${destinationName}${day}`,
      );
    }
  } else {
    lines.push(t('TIMEZONE.OVERLAP_NONE'));
  }

  lines.push('', t('TIMEZONE.TEXT_SUGGESTIONS'));
  plan.suggestions.forEach((slot, index) => {
    const day = slot.dayDelta === 0 ? '' : ` (${t(dayLabelKey(slot.dayDelta))})`;
    const status = t(
      statusLabelKey(slot.status),
      statusLabelParams(slot.status, sourceName, destinationName),
    );
    const penalty = t('TIMEZONE.PENALTY', { points: slot.penalty });
    lines.push(
      `  ${index + 1}. ${slot.sourceLabel} ${sourceName} → ${slot.destinationLabel} ${destinationName}${day} — ${status} · ${penalty}`,
    );
  });

  lines.push('', t('TIMEZONE.WORK_HOURS'));
  return lines.join('\n');
}
