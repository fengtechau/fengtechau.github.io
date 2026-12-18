import { describe, expect, it } from 'vitest';

import {
  CITIES,
  CITY_IDS,
  MISSING_TIME_LABEL,
  MS_PER_HOUR,
  PlannerResult,
  addDays,
  buildSummaryText,
  cityLabelKey,
  compareCalendarDates,
  compareSuggestions,
  dayDelta,
  dayLabelKey,
  formatDateLabel,
  formatDuration,
  formatIsoDate,
  formatOffset,
  formatTimeInZone,
  getCity,
  getOffsetMinutes,
  getZonedParts,
  isWorkingSlot,
  isoWeekday,
  isValidCalendarDate,
  minuteAwkwardness,
  nextWeekday,
  parseIsoDate,
  planDay,
  resolveWallTime,
  sharedWorkingRanges,
  slotPenalty,
  statusLabelKey,
  statusLabelParams,
  todayInZone,
  validatePlannerInput,
} from './timezone.utils';

// The machine running the tests may be in any time zone. Every helper below
// takes an explicit IANA zone (or a pure civil date), so no expectation here
// depends on where the tests run.

const SYDNEY = 'Australia/Sydney';
const SINGAPORE = 'Asia/Singapore';
const LOS_ANGELES = 'America/Los_Angeles';
const AUCKLAND = 'Pacific/Auckland';
const LONDON = 'Europe/London';
const NEW_YORK = 'America/New_York';
const ADELAIDE = 'Australia/Adelaide';
const MUMBAI = 'Asia/Kolkata';

/** UTC instant helper: `utc(2025, 12, 19, 1, 0)` is 2025-12-19T01:00:00Z. */
function utc(year: number, month: number, day: number, hour = 0, minute = 0): number {
  return Date.UTC(year, month - 1, day, hour, minute);
}

function mustPlan(source: string, destination: string, date: string): PlannerResult {
  const plan = planDay(source, destination, date);
  if (!plan) {
    throw new Error(`Expected a plan for ${source} → ${destination} on ${date}`);
  }
  return plan;
}

function mustResolve(
  date: { year: number; month: number; day: number },
  hour: number,
  minute: number,
  timeZone: string,
) {
  const resolved = resolveWallTime(date, hour, minute, timeZone);
  if (!resolved) {
    throw new Error(`Expected ${timeZone} ${hour}:${minute} to exist`);
  }
  return resolved;
}

// A small English dictionary shaped like i18n-staging/timezone.json, so the
// copy-text formatter can be tested without touching the staging files.
const EN_TEMPLATES: Record<string, string> = {
  CITY_SYDNEY: 'Sydney',
  CITY_SINGAPORE: 'Singapore',
  CITY_LONDON: 'London',
  CITY_LOS_ANGELES: 'Los Angeles',
  CITY_AUCKLAND: 'Auckland',
  CITY_MUMBAI: 'Mumbai',
  CITY_ADELAIDE: 'Adelaide',
  OVERLAP_TITLE: 'Shared working time',
  OVERLAP_NONE: 'No shared working hours on this date.',
  SUGGESTIONS_TITLE: 'Best times to meet',
  TEXT_SHARED: 'Shared working time: {{duration}}',
  TEXT_SUGGESTIONS: 'Best times to meet:',
  PENALTY: 'Awkwardness {{points}}',
  WORK_HOURS: 'Working hours are Monday–Friday, 09:00–17:00 local time in each city.',
  DURATION_HM: '{{hours}} h {{minutes}} min',
  DURATION_H: '{{hours}} h',
  DURATION_M: '{{minutes}} min',
  STATUS_BOTH: 'Both within working hours',
  STATUS_ONE: '{{city}} within working hours only',
  STATUS_OUTSIDE: 'Outside working hours for both',
  STATUS_SKIPPED: 'Clocks skip this hour',
  DAY_NEXT: 'Next day',
  DAY_PREV: 'Previous day',
  DAY_SAME: 'Same day',
};

function translate(key: string, params?: Record<string, string | number>): string {
  const template = EN_TEMPLATES[key.replace('TIMEZONE.', '')];
  if (template === undefined) {
    return key;
  }
  return template.replace(/\{\{(\w+)\}\}/g, (_match, name: string) =>
    String(params?.[name] ?? ''),
  );
}

// ---------------------------------------------------------------------------
// City list
// ---------------------------------------------------------------------------

describe('city list', () => {
  const required: Record<string, string> = {
    sydney: 'Australia/Sydney',
    melbourne: 'Australia/Melbourne',
    brisbane: 'Australia/Brisbane',
    adelaide: 'Australia/Adelaide',
    perth: 'Australia/Perth',
    auckland: 'Pacific/Auckland',
    singapore: 'Asia/Singapore',
    'hong-kong': 'Asia/Hong_Kong',
    tokyo: 'Asia/Tokyo',
    london: 'Europe/London',
    'new-york': 'America/New_York',
    'los-angeles': 'America/Los_Angeles',
    'san-francisco': 'America/Los_Angeles',
    vancouver: 'America/Vancouver',
    toronto: 'America/Toronto',
    paris: 'Europe/Paris',
    berlin: 'Europe/Berlin',
    dubai: 'Asia/Dubai',
    mumbai: 'Asia/Kolkata',
  };

  it('includes every required city with a stable id and IANA zone', () => {
    for (const [id, zone] of Object.entries(required)) {
      const city = getCity(id);
      expect(city, id).toBeDefined();
      expect(city?.zone, id).toBe(zone);
    }
  });

  it('has unique ids and every zone is accepted by Intl', () => {
    expect(new Set(CITIES.map((city) => city.id)).size).toBe(CITIES.length);
    expect(CITIES.map((city) => city.id)).toEqual([...CITY_IDS]);
    for (const city of CITIES) {
      expect(
        () => new Intl.DateTimeFormat('en-AU', { timeZone: city.zone }),
        city.id,
      ).not.toThrow();
    }
  });

  it('returns undefined for unknown ids', () => {
    expect(getCity('atlantis')).toBeUndefined();
    expect(getCity('')).toBeUndefined();
    expect(getCity('Sydney')).toBeUndefined();
  });

  it('builds translation keys from the stable id', () => {
    expect(cityLabelKey('sydney')).toBe('TIMEZONE.CITY_SYDNEY');
    expect(cityLabelKey('hong-kong')).toBe('TIMEZONE.CITY_HONG_KONG');
    expect(cityLabelKey('los-angeles')).toBe('TIMEZONE.CITY_LOS_ANGELES');
    expect(cityLabelKey('new-york')).toBe('TIMEZONE.CITY_NEW_YORK');
  });
});

// ---------------------------------------------------------------------------
// Calendar date validation
// ---------------------------------------------------------------------------

describe('calendar date helpers', () => {
  it('accepts real dates including leap days', () => {
    expect(parseIsoDate('2025-12-19')).toEqual({ year: 2025, month: 12, day: 19 });
    expect(parseIsoDate('2024-02-29')).toEqual({ year: 2024, month: 2, day: 29 });
    expect(parseIsoDate('2025-01-01')).toEqual({ year: 2025, month: 1, day: 1 });
    expect(isValidCalendarDate(2025, 12, 31)).toBe(true);
  });

  it('rejects impossible, malformed and out-of-range dates', () => {
    for (const value of [
      '2025-02-29',
      '2025-02-30',
      '2025-04-31',
      '2025-13-01',
      '2025-00-10',
      '2025-01-00',
      '2025-1-1',
      '19-12-2025',
      '2025-12-19T00:00',
      '2025/12/19',
      '',
      'not-a-date',
      '0000-01-01',
      '0999-12-31',
      '10000-01-01',
    ]) {
      expect(parseIsoDate(value), value).toBeNull();
    }
    expect(isValidCalendarDate(2025, 2, 29)).toBe(false);
    expect(isValidCalendarDate(2025, 1.5, 1)).toBe(false);
  });

  it('formats and adds days across month, year and leap boundaries', () => {
    expect(formatIsoDate({ year: 2025, month: 3, day: 5 })).toBe('2025-03-05');
    expect(addDays({ year: 2025, month: 12, day: 31 }, 1)).toEqual({
      year: 2026,
      month: 1,
      day: 1,
    });
    expect(addDays({ year: 2024, month: 2, day: 28 }, 1)).toEqual({
      year: 2024,
      month: 2,
      day: 29,
    });
    expect(addDays({ year: 2025, month: 3, day: 1 }, -1)).toEqual({
      year: 2025,
      month: 2,
      day: 28,
    });
    expect(addDays({ year: 2025, month: 1, day: 1 }, 365)).toEqual({
      year: 2026,
      month: 1,
      day: 1,
    });
  });

  it('computes day deltas, comparisons and ISO weekdays', () => {
    expect(
      dayDelta({ year: 2025, month: 12, day: 31 }, { year: 2026, month: 1, day: 2 }),
    ).toBe(2);
    expect(
      dayDelta({ year: 2026, month: 1, day: 2 }, { year: 2025, month: 12, day: 31 }),
    ).toBe(-2);
    expect(
      compareCalendarDates(
        { year: 2025, month: 12, day: 18 },
        { year: 2025, month: 12, day: 19 },
      ),
    ).toBeLessThan(0);
    // 2025-12-19 is a Friday; the 21st is Sunday and the 22nd a Monday.
    expect(isoWeekday({ year: 2025, month: 12, day: 19 })).toBe(5);
    expect(isoWeekday({ year: 2025, month: 12, day: 20 })).toBe(6);
    expect(isoWeekday({ year: 2025, month: 12, day: 21 })).toBe(7);
    expect(isoWeekday({ year: 2025, month: 12, day: 22 })).toBe(1);
  });

  it('moves a weekend planning date to the following Monday but leaves weekdays alone', () => {
    expect(nextWeekday({ year: 2026, month: 12, day: 18 })).toEqual({
      year: 2026,
      month: 12,
      day: 18,
    });
    expect(nextWeekday({ year: 2026, month: 12, day: 19 })).toEqual({
      year: 2026,
      month: 12,
      day: 21,
    });
    expect(nextWeekday({ year: 2026, month: 12, day: 20 })).toEqual({
      year: 2026,
      month: 12,
      day: 21,
    });
  });
});

// ---------------------------------------------------------------------------
// Intl-backed conversion
// ---------------------------------------------------------------------------

describe('getZonedParts and getOffsetMinutes', () => {
  it('reads midnight as hour 0 and rolls the date correctly', () => {
    expect(getZonedParts(utc(2025, 12, 31, 13, 0), SYDNEY)).toEqual({
      year: 2026,
      month: 1,
      day: 1,
      hour: 0,
      minute: 0,
      second: 0,
    });
    expect(getZonedParts(utc(2025, 12, 19, 1, 0), LOS_ANGELES)).toEqual({
      year: 2025,
      month: 12,
      day: 18,
      hour: 17,
      minute: 0,
      second: 0,
    });
  });

  it('knows northern summer offsets in July', () => {
    const july = utc(2025, 7, 1, 12, 0);
    expect(getOffsetMinutes(july, SYDNEY)).toBe(600); // AEST
    expect(getOffsetMinutes(july, LONDON)).toBe(60); // BST
    expect(getOffsetMinutes(july, NEW_YORK)).toBe(-240); // EDT
    expect(getOffsetMinutes(july, LOS_ANGELES)).toBe(-420); // PDT
    expect(getOffsetMinutes(july, ADELAIDE)).toBe(570); // ACST
    expect(getOffsetMinutes(july, MUMBAI)).toBe(330); // IST
    expect(getOffsetMinutes(july, AUCKLAND)).toBe(720); // NZST
    expect(getOffsetMinutes(july, 'Asia/Tokyo')).toBe(540);
    expect(getOffsetMinutes(july, 'Asia/Dubai')).toBe(240);
  });

  it('knows southern summer offsets in January', () => {
    const january = utc(2025, 1, 15, 12, 0);
    expect(getOffsetMinutes(january, SYDNEY)).toBe(660); // AEDT
    expect(getOffsetMinutes(january, ADELAIDE)).toBe(630); // ACDT
    expect(getOffsetMinutes(january, AUCKLAND)).toBe(780); // NZDT
    expect(getOffsetMinutes(january, LONDON)).toBe(0); // GMT
    expect(getOffsetMinutes(january, NEW_YORK)).toBe(-300); // EST
    expect(getOffsetMinutes(january, LOS_ANGELES)).toBe(-480); // PST
    expect(getOffsetMinutes(january, 'Europe/Paris')).toBe(60); // CET
  });

  it('formats an offset with a sign and optional minutes', () => {
    expect(formatOffset(660)).toBe('UTC+11');
    expect(formatOffset(330)).toBe('UTC+05:30');
    expect(formatOffset(-480)).toBe('UTC-08');
    expect(formatOffset(0)).toBe('UTC+00');
    expect(formatOffset(-210)).toBe('UTC-03:30');
    expect(formatOffset(345)).toBe('UTC+05:45');
  });

  it('formats a clock time in a zone', () => {
    const instant = utc(2025, 12, 19, 1, 0);
    expect(formatTimeInZone(instant, SYDNEY)).toBe('12:00');
    expect(formatTimeInZone(instant, SINGAPORE)).toBe('09:00');
    expect(formatTimeInZone(instant, ADELAIDE)).toBe('11:30');
    expect(formatTimeInZone(instant, MUMBAI)).toBe('06:30');
    expect(formatTimeInZone(instant, LOS_ANGELES)).toBe('17:00');
  });
});

describe('todayInZone', () => {
  it('uses the requested zone, not the machine or UTC date', () => {
    const now = utc(2025, 12, 31, 13, 30); // 2026-01-01 00:30 in Sydney
    expect(todayInZone(SYDNEY, now)).toBe('2026-01-01');
    expect(todayInZone(AUCKLAND, now)).toBe('2026-01-01');
    expect(todayInZone(SINGAPORE, now)).toBe('2025-12-31');
    expect(todayInZone(LOS_ANGELES, now)).toBe('2025-12-31');
    expect(todayInZone(LOS_ANGELES, utc(2025, 1, 15, 2, 0))).toBe('2025-01-14');
  });
});

describe('resolveWallTime', () => {
  const winterDate = { year: 2025, month: 12, day: 19 };

  it('converts ordinary wall times, including half-hour zones', () => {
    expect(mustResolve(winterDate, 12, 0, SYDNEY)).toEqual({
      instant: utc(2025, 12, 19, 1, 0),
      offsetMinutes: 660,
      ambiguous: false,
    });
    expect(mustResolve(winterDate, 12, 0, SINGAPORE)).toEqual({
      instant: utc(2025, 12, 19, 4, 0),
      offsetMinutes: 480,
      ambiguous: false,
    });
    expect(mustResolve(winterDate, 12, 0, ADELAIDE)).toEqual({
      instant: utc(2025, 12, 19, 1, 30),
      offsetMinutes: 630,
      ambiguous: false,
    });
    expect(mustResolve(winterDate, 12, 0, MUMBAI)).toEqual({
      instant: utc(2025, 12, 19, 6, 30),
      offsetMinutes: 330,
      ambiguous: false,
    });
    expect(mustResolve(winterDate, 12, 0, LONDON).instant).toBe(
      utc(2025, 12, 19, 12, 0),
    );
    expect(mustResolve(winterDate, 9, 0, 'Asia/Tokyo').instant).toBe(
      utc(2025, 12, 19, 0, 0),
    );
  });

  it('formats every conversion back to the requested wall time', () => {
    for (const zone of [SYDNEY, ADELAIDE, MUMBAI, LONDON, LOS_ANGELES, AUCKLAND]) {
      for (let hour = 0; hour < 24; hour++) {
        const resolved = resolveWallTime(winterDate, hour, 0, zone);
        expect(resolved, `${zone} ${hour}`).not.toBeNull();
        expect(formatTimeInZone(resolved?.instant ?? 0, zone)).toBe(
          `${String(hour).padStart(2, '0')}:00`,
        );
      }
    }
  });

  it('rejects nonexistent wall times when Sydney, New York and London spring forward', () => {
    // Sydney: 2025-10-05, 02:00 → 03:00.
    expect(resolveWallTime({ year: 2025, month: 10, day: 5 }, 2, 0, SYDNEY)).toBeNull();
    expect(
      resolveWallTime({ year: 2025, month: 10, day: 5 }, 2, 30, SYDNEY),
    ).toBeNull();
    // New York: 2025-03-09, 02:00 → 03:00.
    expect(
      resolveWallTime({ year: 2025, month: 3, day: 9 }, 2, 0, NEW_YORK),
    ).toBeNull();
    expect(
      resolveWallTime({ year: 2025, month: 3, day: 9 }, 2, 30, NEW_YORK),
    ).toBeNull();
    // London: 2025-03-30, 01:00 → 02:00.
    expect(resolveWallTime({ year: 2025, month: 3, day: 30 }, 1, 0, LONDON)).toBeNull();
    expect(
      resolveWallTime({ year: 2025, month: 3, day: 30 }, 1, 30, LONDON),
    ).toBeNull();
  });

  it('handles the hours either side of a spring-forward gap', () => {
    const sydneyDate = { year: 2025, month: 10, day: 5 };
    expect(mustResolve(sydneyDate, 1, 0, SYDNEY)).toEqual({
      instant: utc(2025, 10, 4, 15, 0),
      offsetMinutes: 600, // AEST
      ambiguous: false,
    });
    expect(mustResolve(sydneyDate, 3, 0, SYDNEY)).toEqual({
      instant: utc(2025, 10, 4, 16, 0),
      offsetMinutes: 660, // AEDT
      ambiguous: false,
    });

    const nyDate = { year: 2025, month: 3, day: 9 };
    expect(mustResolve(nyDate, 1, 30, NEW_YORK)).toEqual({
      instant: utc(2025, 3, 9, 6, 30),
      offsetMinutes: -300,
      ambiguous: false,
    });
    expect(mustResolve(nyDate, 3, 30, NEW_YORK)).toEqual({
      instant: utc(2025, 3, 9, 7, 30),
      offsetMinutes: -240,
      ambiguous: false,
    });

    const londonDate = { year: 2025, month: 3, day: 30 };
    expect(mustResolve(londonDate, 0, 30, LONDON)).toEqual({
      instant: utc(2025, 3, 30, 0, 30),
      offsetMinutes: 0,
      ambiguous: false,
    });
    expect(mustResolve(londonDate, 2, 0, LONDON)).toEqual({
      instant: utc(2025, 3, 30, 1, 0),
      offsetMinutes: 60,
      ambiguous: false,
    });
  });

  it('returns the first occurrence and flags ambiguity when clocks go back', () => {
    // Sydney: 2025-04-06, 02:00–03:00 happens twice.
    const sydneyDate = { year: 2025, month: 4, day: 6 };
    expect(mustResolve(sydneyDate, 2, 0, SYDNEY)).toEqual({
      instant: utc(2025, 4, 5, 15, 0), // 02:00 AEDT (first)
      offsetMinutes: 660,
      ambiguous: true,
    });
    expect(mustResolve(sydneyDate, 2, 30, SYDNEY).instant).toBe(
      utc(2025, 4, 5, 15, 30),
    );
    expect(mustResolve(sydneyDate, 3, 0, SYDNEY)).toEqual({
      instant: utc(2025, 4, 5, 17, 0), // 03:00 AEST
      offsetMinutes: 600,
      ambiguous: false,
    });
    expect(mustResolve(sydneyDate, 1, 30, SYDNEY).ambiguous).toBe(false);

    // New York: 2025-11-02, 01:00–02:00 happens twice.
    const nyDate = { year: 2025, month: 11, day: 2 };
    expect(mustResolve(nyDate, 1, 30, NEW_YORK)).toEqual({
      instant: utc(2025, 11, 2, 5, 30), // 01:30 EDT (first)
      offsetMinutes: -240,
      ambiguous: true,
    });
    expect(mustResolve(nyDate, 2, 0, NEW_YORK)).toEqual({
      instant: utc(2025, 11, 2, 7, 0),
      offsetMinutes: -300,
      ambiguous: false,
    });

    // London: 2025-10-26, 01:00–02:00 happens twice.
    const londonDate = { year: 2025, month: 10, day: 26 };
    expect(mustResolve(londonDate, 1, 30, LONDON)).toEqual({
      instant: utc(2025, 10, 26, 0, 30), // 01:30 BST (first)
      offsetMinutes: 60,
      ambiguous: true,
    });
    expect(mustResolve(londonDate, 2, 0, LONDON)).toEqual({
      instant: utc(2025, 10, 26, 2, 0),
      offsetMinutes: 0,
      ambiguous: false,
    });
  });

  it('rejects impossible arguments rather than guessing', () => {
    expect(
      resolveWallTime({ year: 2025, month: 2, day: 30 }, 12, 0, SYDNEY),
    ).toBeNull();
    expect(
      resolveWallTime({ year: 2025, month: 12, day: 19 }, 24, 0, SYDNEY),
    ).toBeNull();
    expect(
      resolveWallTime({ year: 2025, month: 12, day: 19 }, -1, 0, SYDNEY),
    ).toBeNull();
    expect(
      resolveWallTime({ year: 2025, month: 12, day: 19 }, 12, 60, SYDNEY),
    ).toBeNull();
    expect(
      resolveWallTime({ year: 2025, month: 12, day: 19 }, 12.5, 0, SYDNEY),
    ).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Working hours and penalty scoring
// ---------------------------------------------------------------------------

describe('working hours and penalties', () => {
  it('counts a slot as working only when the whole hour is inside 09:00–17:00 on a weekday', () => {
    expect(isWorkingSlot(1, 9 * 60)).toBe(true); // Monday 09:00
    expect(isWorkingSlot(5, 16 * 60)).toBe(true); // Friday 16:00
    expect(isWorkingSlot(1, 8 * 60 + 30)).toBe(false); // starts too early
    expect(isWorkingSlot(1, 16 * 60 + 30)).toBe(false); // ends 17:30
    expect(isWorkingSlot(6, 10 * 60)).toBe(false); // Saturday
    expect(isWorkingSlot(7, 10 * 60)).toBe(false); // Sunday
  });

  it('weights each local minute by how awkward the clock time is', () => {
    expect(minuteAwkwardness(1, 9 * 60)).toBe(0);
    expect(minuteAwkwardness(1, 16 * 60 + 59)).toBe(0);
    expect(minuteAwkwardness(1, 17 * 60)).toBe(1); // weekday evening
    expect(minuteAwkwardness(6, 10 * 60)).toBe(1); // weekend daytime
    expect(minuteAwkwardness(1, 22 * 60)).toBe(2); // late evening
    expect(minuteAwkwardness(1, 6 * 60)).toBe(2); // early morning
    expect(minuteAwkwardness(1, 5 * 60 + 59)).toBe(3); // night
    expect(minuteAwkwardness(1, 0)).toBe(3);
  });

  it('scores a slot as the sum of its minute weights', () => {
    expect(slotPenalty(1, 9 * 60)).toBe(0);
    expect(slotPenalty(1, 16 * 60)).toBe(0);
    expect(slotPenalty(1, 8 * 60 + 30)).toBe(60); // 30 min early ×2
    expect(slotPenalty(1, 16 * 60 + 30)).toBe(30); // 30 min working, 30 min evening
    expect(slotPenalty(1, 17 * 60)).toBe(60);
    expect(slotPenalty(1, 22 * 60)).toBe(120);
    expect(slotPenalty(6, 10 * 60)).toBe(60); // Saturday daytime
  });

  it('keeps the right weight when a slot crosses midnight', () => {
    // 23:30–00:30: 30 min late evening (×2) + 30 min night (×3).
    expect(slotPenalty(1, 23 * 60 + 30)).toBe(150);
    expect(slotPenalty(7, 23 * 60 + 30)).toBe(150);
    // 05:30–06:30: 30 min night (×3) + 30 min early morning (×2).
    expect(slotPenalty(1, 5 * 60 + 30)).toBe(150);
  });
});

// ---------------------------------------------------------------------------
// Day plan — Sydney ↔ Singapore (default pair, no DST changes on the date)
// ---------------------------------------------------------------------------

describe('planDay — Sydney to Singapore', () => {
  const plan = mustPlan('sydney', 'singapore', '2025-12-19');

  it('exposes the cities, date and offsets', () => {
    expect(plan.source.id).toBe('sydney');
    expect(plan.destination.id).toBe('singapore');
    expect(plan.date).toEqual({ year: 2025, month: 12, day: 19 });
    expect(plan.dateIso).toBe('2025-12-19');
    expect(plan.sameCity).toBe(false);
    expect(plan.sourceOffsetMinutes).toBe(660);
    expect(plan.destinationOffsetMinutes).toBe(480);
  });

  it('builds all 24 hourly rows with destination time and day offset', () => {
    expect(plan.rows).toHaveLength(24);
    expect(plan.skippedHours).toEqual([]);
    expect(plan.repeatedHours).toEqual([]);
    expect(plan.rows.map((row) => row.sourceHour)).toEqual(
      Array.from({ length: 24 }, (_, index) => index),
    );
    expect(plan.rows[0]).toMatchObject({
      sourceLabel: '00:00',
      destinationLabel: '21:00',
      dayDelta: -1,
      exists: true,
      status: 'outside',
    });
    expect(plan.rows[3]).toMatchObject({ destinationLabel: '00:00', dayDelta: 0 });
    expect(plan.rows[12]).toMatchObject({
      sourceLabel: '12:00',
      destinationLabel: '09:00',
      dayDelta: 0,
      instant: utc(2025, 12, 19, 1, 0),
    });
    expect(plan.rows[23]).toMatchObject({ destinationLabel: '20:00', dayDelta: 0 });
  });

  it('classifies both-working, one-working and outside hours', () => {
    const statuses = plan.rows.map((row) => row.status);
    // Source works 09:00–17:00; destination works when its clock reads 09:00–17:00.
    expect(statuses.slice(0, 9)).toEqual(Array(9).fill('outside'));
    expect(statuses.slice(9, 12)).toEqual(['source', 'source', 'source']);
    expect(statuses.slice(12, 17)).toEqual(Array(5).fill('both'));
    expect(statuses.slice(17, 20)).toEqual([
      'destination',
      'destination',
      'destination',
    ]);
    expect(statuses.slice(20, 24)).toEqual(Array(4).fill('outside'));
    expect(plan.rows[12]).toMatchObject({
      sourceWorking: true,
      destinationWorking: true,
    });
    expect(plan.rows[19]).toMatchObject({
      sourceWorking: false,
      destinationWorking: true,
    });
    expect(plan.rows[20]).toMatchObject({
      sourceWorking: false,
      destinationWorking: false,
    });
    expect(plan.rows[9]).toMatchObject({
      sourceWorking: true,
      destinationWorking: false,
    });
  });

  it('reports the exact shared working window in both cities', () => {
    expect(plan.sharedMinutes).toBe(300);
    expect(plan.sharedRanges).toHaveLength(1);
    expect(plan.sharedRanges[0]).toMatchObject({
      minutes: 300,
      sourceStart: '12:00',
      sourceEnd: '17:00',
      destinationStart: '09:00',
      destinationEnd: '14:00',
      destinationDayDelta: 0,
    });
  });

  it('suggests the three best shared hours, ranked by score and tie-break', () => {
    expect(plan.suggestions.map((row) => row.sourceHour)).toEqual([12, 13, 14]);
    expect(plan.suggestions.map((row) => row.destinationLabel)).toEqual([
      '09:00',
      '10:00',
      '11:00',
    ]);
    expect(plan.suggestions.map((row) => row.status)).toEqual(['both', 'both', 'both']);
    expect(plan.suggestions.map((row) => row.penalty)).toEqual([0, 0, 0]);
    expect(plan.suggestions.every((row) => row.dayDelta === 0)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Date line rollover and no-overlap ranking
// ---------------------------------------------------------------------------

describe('planDay — date line rollover', () => {
  it('shows previous-day destination times for Sydney → Los Angeles', () => {
    const plan = mustPlan('sydney', 'los-angeles', '2025-12-19');
    expect(plan.sourceOffsetMinutes).toBe(660);
    expect(plan.destinationOffsetMinutes).toBe(-480);
    // 00:00–18:00 in Sydney is still the previous date in Los Angeles.
    for (let hour = 0; hour <= 18; hour++) {
      expect(plan.rows[hour].dayDelta, `hour ${hour}`).toBe(-1);
    }
    for (let hour = 19; hour <= 23; hour++) {
      expect(plan.rows[hour].dayDelta, `hour ${hour}`).toBe(0);
    }
    expect(plan.rows[0]).toMatchObject({
      destinationLabel: '05:00',
      dayDelta: -1,
      status: 'outside',
    });
    expect(plan.rows[9]).toMatchObject({
      destinationLabel: '14:00',
      dayDelta: -1,
      status: 'both',
    });
    expect(plan.rows[19]).toMatchObject({ destinationLabel: '00:00', dayDelta: 0 });

    expect(plan.sharedMinutes).toBe(180);
    expect(plan.sharedRanges).toEqual([
      expect.objectContaining({
        minutes: 180,
        sourceStart: '09:00',
        sourceEnd: '12:00',
        destinationStart: '14:00',
        destinationEnd: '17:00',
        destinationDayDelta: -1,
      }),
    ]);
    expect(plan.suggestions.map((row) => row.sourceHour)).toEqual([9, 10, 11]);
    expect(plan.suggestions.map((row) => row.destinationLabel)).toEqual([
      '14:00',
      '15:00',
      '16:00',
    ]);
    expect(plan.suggestions.every((row) => row.dayDelta === -1)).toBe(true);
  });

  it('shows next-day destination times for Los Angeles → Auckland', () => {
    // Thursday in Los Angeles; the shared window is Friday morning in Auckland.
    const plan = mustPlan('los-angeles', 'auckland', '2025-12-18');
    expect(plan.rows[0]).toMatchObject({ destinationLabel: '21:00', dayDelta: 0 });
    expect(plan.rows[2]).toMatchObject({ destinationLabel: '23:00', dayDelta: 0 });
    expect(plan.rows[3]).toMatchObject({ destinationLabel: '00:00', dayDelta: 1 });
    expect(plan.rows[8]).toMatchObject({ destinationLabel: '05:00', dayDelta: 1 });

    expect(plan.sharedRanges).toEqual([
      expect.objectContaining({
        minutes: 300,
        sourceStart: '12:00',
        sourceEnd: '17:00',
        destinationStart: '09:00',
        destinationEnd: '14:00',
        destinationDayDelta: 1,
      }),
    ]);
    expect(plan.suggestions.map((row) => row.sourceHour)).toEqual([12, 13, 14]);
    expect(plan.suggestions.map((row) => row.destinationLabel)).toEqual([
      '09:00',
      '10:00',
      '11:00',
    ]);
    expect(
      plan.suggestions.every((row) => row.dayDelta === 1 && row.status === 'both'),
    ).toBe(true);
  });
});

describe('planDay — no shared window', () => {
  const plan = mustPlan('sydney', 'london', '2025-12-19');

  it('reports honestly that there is no overlap', () => {
    expect(plan.sourceOffsetMinutes).toBe(660);
    expect(plan.destinationOffsetMinutes).toBe(0);
    expect(plan.sharedMinutes).toBe(0);
    expect(plan.sharedRanges).toEqual([]);
    expect(plan.rows.some((row) => row.status === 'both')).toBe(false);
  });

  it('ranks the three least awkward hours rather than refusing to suggest', () => {
    // Sydney evening ↔ London morning beats the midnight–2am alternatives.
    expect(plan.suggestions.map((row) => row.sourceHour)).toEqual([20, 21, 22]);
    expect(plan.suggestions.map((row) => row.destinationLabel)).toEqual([
      '09:00',
      '10:00',
      '11:00',
    ]);
    expect(plan.suggestions.map((row) => row.penalty)).toEqual([60, 60, 120]);
    expect(plan.suggestions.every((row) => row.status === 'destination')).toBe(true);
    expect(plan.suggestions.every((row) => row.dayDelta === 0)).toBe(true);
  });

  it('orders suggestions by score, then balance, then source hour', () => {
    const suggestions = [...plan.suggestions];
    expect(suggestions).toEqual([...suggestions].sort(compareSuggestions));
    for (let index = 1; index < suggestions.length; index++) {
      expect(suggestions[index - 1].penalty).toBeLessThanOrEqual(
        suggestions[index].penalty,
      );
    }
    // London's 22:00 is the previous day when Sydney is at 09:00.
    expect(plan.rows[9]).toMatchObject({
      destinationLabel: '22:00',
      dayDelta: -1,
      status: 'source',
    });
    expect(plan.rows[20]).toMatchObject({
      destinationLabel: '09:00',
      status: 'destination',
    });
  });
});

describe('planDay — weekends', () => {
  it('has no working slots on a Saturday and still offers three ranked suggestions', () => {
    const plan = mustPlan('sydney', 'singapore', '2025-12-20');
    expect(plan.sharedMinutes).toBe(0);
    expect(plan.sharedRanges).toEqual([]);
    expect(plan.rows.some((row) => row.sourceWorking || row.destinationWorking)).toBe(
      false,
    );
    expect(plan.rows.filter((row) => row.status === 'both')).toEqual([]);
    expect(plan.suggestions.map((row) => row.sourceHour)).toEqual([12, 13, 14]);
    expect(plan.suggestions.every((row) => row.status === 'outside')).toBe(true);
    expect(plan.suggestions.every((row) => row.penalty === 120)).toBe(true);
  });

  it('is blocked when only the destination is on a weekend during the window', () => {
    // Monday in Sydney is still Sunday afternoon in Los Angeles.
    const plan = mustPlan('sydney', 'los-angeles', '2025-12-22');
    expect(plan.rows.some((row) => row.sourceWorking)).toBe(true);
    expect(plan.rows.some((row) => row.destinationWorking)).toBe(false);
    expect(plan.sharedMinutes).toBe(0);
    expect(plan.suggestions).toHaveLength(3);
  });
});

// ---------------------------------------------------------------------------
// Half-hour offsets and exact overlap minutes
// ---------------------------------------------------------------------------

describe('planDay — half-hour offsets', () => {
  it('handles Adelaide (UTC+10:30 in summer)', () => {
    const plan = mustPlan('sydney', 'adelaide', '2025-12-19');
    expect(plan.sourceOffsetMinutes).toBe(660);
    expect(plan.destinationOffsetMinutes).toBe(630);

    expect(plan.rows[0]).toMatchObject({
      destinationLabel: '23:30',
      dayDelta: -1,
      status: 'outside',
    });
    expect(plan.rows[1]).toMatchObject({ destinationLabel: '00:30', dayDelta: 0 });
    expect(plan.rows[9]).toMatchObject({
      destinationLabel: '08:30',
      status: 'source',
    });
    expect(plan.rows[10]).toMatchObject({
      destinationLabel: '09:30',
      status: 'both',
    });
    expect(plan.rows[16]).toMatchObject({
      destinationLabel: '15:30',
      status: 'both',
    });
    // 17:00 Sydney is 16:30 in Adelaide: outside hours there, and no longer
    // inside Sydney's working day either.
    expect(plan.rows[17]).toMatchObject({
      destinationLabel: '16:30',
      status: 'outside',
    });

    expect(plan.sharedMinutes).toBe(450);
    expect(plan.sharedRanges).toEqual([
      expect.objectContaining({
        minutes: 450,
        sourceStart: '09:30',
        sourceEnd: '17:00',
        destinationStart: '09:00',
        destinationEnd: '16:30',
        destinationDayDelta: 0,
      }),
    ]);
    expect(plan.suggestions.map((row) => row.sourceHour)).toEqual([11, 12, 10]);
    expect(plan.suggestions.map((row) => row.destinationLabel)).toEqual([
      '10:30',
      '11:30',
      '09:30',
    ]);
  });

  it('handles Mumbai (UTC+05:30) and reports a 2 h 30 min overlap', () => {
    const plan = mustPlan('sydney', 'mumbai', '2025-12-19');
    expect(plan.sourceOffsetMinutes).toBe(660);
    expect(plan.destinationOffsetMinutes).toBe(330);

    expect(plan.rows[0]).toMatchObject({ destinationLabel: '18:30', dayDelta: -1 });
    expect(plan.rows[5]).toMatchObject({ destinationLabel: '23:30', dayDelta: -1 });
    expect(plan.rows[6]).toMatchObject({ destinationLabel: '00:30', dayDelta: 0 });
    expect(plan.rows[14]).toMatchObject({
      destinationLabel: '08:30',
      status: 'source',
    });
    expect(plan.rows[15]).toMatchObject({
      destinationLabel: '09:30',
      status: 'both',
    });
    expect(plan.rows[16]).toMatchObject({
      destinationLabel: '10:30',
      status: 'both',
    });
    expect(plan.rows[17]).toMatchObject({
      destinationLabel: '11:30',
      status: 'destination',
    });
    expect(plan.rows[21]).toMatchObject({
      destinationLabel: '15:30',
      status: 'destination',
    });
    expect(plan.rows[22]).toMatchObject({
      destinationLabel: '16:30',
      status: 'outside',
    });

    expect(plan.sharedMinutes).toBe(150);
    expect(plan.sharedRanges).toEqual([
      expect.objectContaining({
        minutes: 150,
        sourceStart: '14:30',
        sourceEnd: '17:00',
        destinationStart: '09:00',
        destinationEnd: '11:30',
        destinationDayDelta: 0,
      }),
    ]);
    expect(plan.suggestions.map((row) => row.sourceHour)).toEqual([15, 16, 14]);
    expect(plan.suggestions.map((row) => row.penalty)).toEqual([0, 0, 60]);
    expect(plan.suggestions.map((row) => row.destinationLabel)).toEqual([
      '09:30',
      '10:30',
      '08:30',
    ]);
  });
});

// ---------------------------------------------------------------------------
// Same city
// ---------------------------------------------------------------------------

describe('planDay — same city', () => {
  const plan = mustPlan('sydney', 'sydney', '2025-12-19');

  it('lines the working day up with itself without failing', () => {
    expect(plan.sameCity).toBe(true);
    expect(plan.sourceOffsetMinutes).toBe(plan.destinationOffsetMinutes);
    expect(plan.rows.every((row) => row.dayDelta === 0)).toBe(true);
    expect(plan.rows.every((row) => row.destinationLabel === row.sourceLabel)).toBe(
      true,
    );
    expect(plan.rows.filter((row) => row.status === 'both')).toHaveLength(8);
    expect(
      plan.rows.filter((row) => row.sourceWorking !== row.destinationWorking),
    ).toEqual([]);
  });

  it('reports the full working day and suggests its central hours', () => {
    expect(plan.sharedMinutes).toBe(480);
    expect(plan.sharedRanges).toHaveLength(1);
    expect(plan.sharedRanges[0]).toMatchObject({
      minutes: 480,
      sourceStart: '09:00',
      sourceEnd: '17:00',
      destinationStart: '09:00',
      destinationEnd: '17:00',
      destinationDayDelta: 0,
    });
    expect(plan.suggestions.map((row) => row.sourceHour)).toEqual([11, 10, 12]);
    expect(plan.suggestions.every((row) => row.penalty === 0)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Daylight saving transitions
// ---------------------------------------------------------------------------

describe('planDay — daylight saving at the source', () => {
  it('marks and skips the nonexistent hour when Sydney springs forward', () => {
    const plan = mustPlan('sydney', 'singapore', '2025-10-05');
    expect(plan.skippedHours).toEqual([2]);
    expect(plan.repeatedHours).toEqual([]);
    expect(plan.rows.filter((row) => row.exists)).toHaveLength(23);
    expect(plan.rows[2]).toMatchObject({
      sourceHour: 2,
      sourceLabel: '02:00',
      exists: false,
      ambiguous: false,
      instant: null,
      destinationLabel: MISSING_TIME_LABEL,
      status: 'skipped',
      sourceWorking: false,
      destinationWorking: false,
    });
    // 01:00 AEST → 23:00 the previous day in Singapore (UTC+8).
    expect(plan.rows[1]).toMatchObject({
      instant: utc(2025, 10, 4, 15, 0),
      destinationLabel: '23:00',
      dayDelta: -1,
    });
    // 03:00 AEDT → 00:00 the same day in Singapore; the two instants are 1 h apart.
    expect(plan.rows[3]).toMatchObject({
      instant: utc(2025, 10, 4, 16, 0),
      destinationLabel: '00:00',
      dayDelta: 0,
    });
    expect((plan.rows[3].instant ?? 0) - (plan.rows[1].instant ?? 0)).toBe(MS_PER_HOUR);
    expect(plan.sourceOffsetMinutes).toBe(660);
  });

  it('never suggests the skipped hour and still offers three valid slots', () => {
    const plan = mustPlan('sydney', 'singapore', '2025-10-05');
    expect(plan.suggestions).toHaveLength(3);
    expect(plan.suggestions.every((row) => row.exists && row.instant !== null)).toBe(
      true,
    );
    expect(plan.suggestions.some((row) => row.sourceHour === 2)).toBe(false);
  });

  it('shows a repeated source hour once, at its first occurrence', () => {
    const plan = mustPlan('sydney', 'singapore', '2025-04-06');
    expect(plan.skippedHours).toEqual([]);
    expect(plan.repeatedHours).toEqual([2]);
    expect(plan.rows.filter((row) => row.exists)).toHaveLength(24);
    expect(plan.rows[2]).toMatchObject({
      exists: true,
      ambiguous: true,
      instant: utc(2025, 4, 5, 15, 0), // first 02:00, still AEDT
      destinationLabel: '23:00',
      dayDelta: -1,
    });
    // 03:00 AEST is two real hours after the first 02:00.
    expect(plan.rows[3]).toMatchObject({
      ambiguous: false,
      instant: utc(2025, 4, 5, 17, 0),
    });
    expect((plan.rows[3].instant ?? 0) - (plan.rows[2].instant ?? 0)).toBe(
      2 * MS_PER_HOUR,
    );
  });
});

describe('planDay — daylight saving at the destination', () => {
  it('follows New York springing forward: 01:00 then 03:00, never 02:00', () => {
    const plan = mustPlan('sydney', 'new-york', '2025-03-09');
    expect(plan.rows[17]).toMatchObject({
      instant: utc(2025, 3, 9, 6, 0),
      destinationLabel: '01:00', // EST, still 9 March in New York
      dayDelta: 0,
    });
    expect(plan.rows[18]).toMatchObject({
      instant: utc(2025, 3, 9, 7, 0),
      destinationLabel: '03:00', // EDT, after the gap
      dayDelta: 0,
    });
    expect(plan.rows[18].instant! - plan.rows[17].instant!).toBe(MS_PER_HOUR);
    expect(plan.rows.some((row) => row.destinationLabel === '02:00')).toBe(false);
  });

  it('follows London springing forward: 00:00 then 02:00, never 01:00', () => {
    const plan = mustPlan('sydney', 'london', '2025-03-30');
    expect(plan.rows[10]).toMatchObject({ destinationLabel: '23:00', dayDelta: -1 });
    expect(plan.rows[11]).toMatchObject({ destinationLabel: '00:00', dayDelta: 0 });
    expect(plan.rows[12]).toMatchObject({ destinationLabel: '02:00', dayDelta: 0 });
    expect(plan.rows.some((row) => row.destinationLabel === '01:00')).toBe(false);
  });

  it('shows a repeated destination hour on both source rows', () => {
    const plan = mustPlan('sydney', 'new-york', '2025-11-02');
    // Two different instants one real hour apart both read 01:00 in New York.
    expect(plan.rows[16]).toMatchObject({ destinationLabel: '01:00', dayDelta: 0 });
    expect(plan.rows[17]).toMatchObject({ destinationLabel: '01:00', dayDelta: 0 });
    expect(plan.rows[17].instant! - plan.rows[16].instant!).toBe(MS_PER_HOUR);
  });
});

// ---------------------------------------------------------------------------
// Shared-range helper and validation
// ---------------------------------------------------------------------------

describe('sharedWorkingRanges', () => {
  it('returns nothing for a weekend in the source city', () => {
    expect(
      sharedWorkingRanges(SYDNEY, SINGAPORE, { year: 2025, month: 12, day: 20 }),
    ).toEqual([]);
  });

  it('produces the same range as planDay, clipped to the source day', () => {
    const date = { year: 2025, month: 12, day: 19 };
    const ranges = sharedWorkingRanges(SYDNEY, SINGAPORE, date);
    expect(ranges.map((range) => range.minutes)).toEqual([300]);
    expect(ranges[0].start).toBe(utc(2025, 12, 19, 1, 0));
    expect(ranges[0].end).toBe(utc(2025, 12, 19, 6, 0));
  });
});

describe('input validation', () => {
  it('accepts valid values and reports whether both cities are the same', () => {
    const valid = validatePlannerInput({
      sourceCityId: 'sydney',
      destinationCityId: 'singapore',
      date: '2025-12-19',
    });
    expect(valid.ok).toBe(true);
    if (valid.ok) {
      expect(valid.value.source.zone).toBe(SYDNEY);
      expect(valid.value.destination.zone).toBe(SINGAPORE);
      expect(valid.value.date).toEqual({ year: 2025, month: 12, day: 19 });
      expect(valid.value.sameCity).toBe(false);
    }

    const same = validatePlannerInput({
      sourceCityId: 'sydney',
      destinationCityId: 'sydney',
      date: '2025-12-19',
    });
    expect(same.ok && same.value.sameCity).toBe(true);
  });

  it('collects every problem at once', () => {
    const invalid = validatePlannerInput({
      sourceCityId: 'atlantis',
      destinationCityId: 'el-dorado',
      date: '2025-02-30',
    });
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) {
      expect(invalid.issues).toEqual([
        'INVALID_DATE',
        'INVALID_SOURCE_CITY',
        'INVALID_DESTINATION_CITY',
      ]);
    }
  });

  it('reports only the field that failed', () => {
    const invalid = validatePlannerInput({
      sourceCityId: 'sydney',
      destinationCityId: 'nowhere',
      date: '2025-12-19',
    });
    expect(invalid).toEqual({ ok: false, issues: ['INVALID_DESTINATION_CITY'] });
  });

  it('makes planDay return null for invalid input', () => {
    expect(planDay('sydney', 'singapore', '2025-02-30')).toBeNull();
    expect(planDay('sydney', 'singapore', '')).toBeNull();
    expect(planDay('atlantis', 'singapore', '2025-12-19')).toBeNull();
    expect(planDay('sydney', 'atlantis', '2025-12-19')).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Formatting helpers and plain-text summary
// ---------------------------------------------------------------------------

describe('label helpers', () => {
  it('maps a destination day delta to a translation key', () => {
    expect(dayLabelKey(1)).toBe('TIMEZONE.DAY_NEXT');
    expect(dayLabelKey(0)).toBe('TIMEZONE.DAY_SAME');
    expect(dayLabelKey(-1)).toBe('TIMEZONE.DAY_PREV');
  });

  it('maps statuses to translation keys and names the working city', () => {
    expect(statusLabelKey('both')).toBe('TIMEZONE.STATUS_BOTH');
    expect(statusLabelKey('source')).toBe('TIMEZONE.STATUS_ONE');
    expect(statusLabelKey('destination')).toBe('TIMEZONE.STATUS_ONE');
    expect(statusLabelKey('outside')).toBe('TIMEZONE.STATUS_OUTSIDE');
    expect(statusLabelKey('skipped')).toBe('TIMEZONE.STATUS_SKIPPED');

    expect(statusLabelParams('source', 'Sydney', 'Singapore')).toEqual({
      city: 'Sydney',
    });
    expect(statusLabelParams('destination', 'Sydney', 'Singapore')).toEqual({
      city: 'Singapore',
    });
    expect(statusLabelParams('both', 'Sydney', 'Singapore')).toEqual({});
    expect(statusLabelParams('skipped', 'Sydney', 'Singapore')).toEqual({});
  });

  it('formats durations with hour and minute units', () => {
    expect(formatDuration(0, translate)).toBe('0 min');
    expect(formatDuration(45, translate)).toBe('45 min');
    expect(formatDuration(60, translate)).toBe('1 h');
    expect(formatDuration(90, translate)).toBe('1 h 30 min');
    expect(formatDuration(300, translate)).toBe('5 h');
    expect(formatDuration(480, translate)).toBe('8 h');
  });

  it('formats a calendar date in English and Chinese without shifting the day', () => {
    const date = { year: 2025, month: 12, day: 19 };
    expect(formatDateLabel(date, 'en-AU')).toContain('Friday');
    expect(formatDateLabel(date, 'en-AU')).toContain('19');
    expect(formatDateLabel(date, 'en-AU')).toContain('2025');
    expect(formatDateLabel(date, 'zh-CN')).toContain('2025年12月19日');
    // A UTC date near midnight must not shift when the host machine differs.
    expect(formatDateLabel({ year: 2025, month: 1, day: 1 }, 'en-AU')).toContain(
      '2025',
    );
  });
});

describe('buildSummaryText', () => {
  it('writes a plain-text summary with overlap, ranges and ranked suggestions', () => {
    const plan = mustPlan('sydney', 'singapore', '2025-12-19');
    const text = buildSummaryText(plan, translate, 'en-AU');
    const lines = text.split('\n');

    expect(lines[0]).toContain('Sydney ↔ Singapore');
    expect(lines[0]).toContain('2025');
    expect(lines[1]).toBe('Sydney UTC+11 · Singapore UTC+08');
    expect(text).toContain('Shared working time: 5 h');
    expect(text).toContain('  12:00–17:00 Sydney = 09:00–14:00 Singapore');
    expect(text).toContain('Best times to meet:');
    expect(text).toContain(
      '  1. 12:00 Sydney → 09:00 Singapore — Both within working hours · Awkwardness 0',
    );
    expect(text).toContain(
      '  2. 13:00 Sydney → 10:00 Singapore — Both within working hours · Awkwardness 0',
    );
    expect(text).toContain(
      '  3. 14:00 Sydney → 11:00 Singapore — Both within working hours · Awkwardness 0',
    );
    expect(lines[lines.length - 1]).toBe(
      'Working hours are Monday–Friday, 09:00–17:00 local time in each city.',
    );
  });

  it('uses the honest no-overlap message and still lists suggestions', () => {
    const plan = mustPlan('sydney', 'london', '2025-12-19');
    const text = buildSummaryText(plan, translate, 'en-AU');
    expect(text).toContain('No shared working hours on this date.');
    expect(text).not.toContain('Shared working time:');
    expect(text).toContain(
      '  1. 20:00 Sydney → 09:00 London — London within working hours only · Awkwardness 60',
    );
    expect(text).toContain(
      '  3. 22:00 Sydney → 11:00 London — London within working hours only · Awkwardness 120',
    );
  });

  it('notes the next day and half-hour overlap in the copied text', () => {
    const auckland = buildSummaryText(
      mustPlan('los-angeles', 'auckland', '2025-12-18'),
      translate,
      'en-AU',
    );
    expect(auckland).toContain(
      '  12:00–17:00 Los Angeles = 09:00–14:00 Auckland (Next day)',
    );
    expect(auckland).toContain(
      '  1. 12:00 Los Angeles → 09:00 Auckland (Next day) — Both within working hours · Awkwardness 0',
    );

    const mumbai = buildSummaryText(
      mustPlan('sydney', 'mumbai', '2025-12-19'),
      translate,
      'en-AU',
    );
    expect(mumbai).toContain('Shared working time: 2 h 30 min');
    expect(mumbai).toContain('  14:30–17:00 Sydney = 09:00–11:30 Mumbai');
    expect(mumbai).toContain(
      '  3. 14:00 Sydney → 08:30 Mumbai — Sydney within working hours only · Awkwardness 60',
    );
  });
});
