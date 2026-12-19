import { describe, expect, it } from 'vitest';

import {
  availableGroupings,
  advanceStep,
  beatDurationSec,
  cellLabel,
  clampBpm,
  cloneDrumPattern,
  computeAccentBeats,
  defaultDrumPattern,
  defaultGrouping,
  defaultPattern,
  drumStepHasVoices,
  lastDueStep,
  normalizeDrumPattern,
  normalizePattern,
  stepDurationSec,
  TapTempoTracker,
} from './metronome.utils';

describe('clampBpm', () => {
  it('rounds and keeps values inside the supported range', () => {
    expect(clampBpm(120)).toBe(120);
    expect(clampBpm(119.6)).toBe(120);
  });

  it('clamps the lower bound to 20', () => {
    expect(clampBpm(0)).toBe(20);
    expect(clampBpm(-5)).toBe(20);
  });

  it('clamps the upper bound to 300', () => {
    expect(clampBpm(500)).toBe(300);
  });

  it('falls back to the minimum for non-numeric input', () => {
    expect(clampBpm(Number.NaN)).toBe(20);
    expect(clampBpm(Number.POSITIVE_INFINITY)).toBe(20);
  });
});

describe('durations', () => {
  it('computes a quarter-note beat duration from BPM', () => {
    expect(beatDurationSec(60, 4)).toBeCloseTo(1);
    expect(beatDurationSec(120, 4)).toBeCloseTo(0.5);
  });

  it('scales beat duration by the denominator (x/8 = half of x/4)', () => {
    expect(beatDurationSec(60, 8)).toBeCloseTo(0.5);
  });

  it('splits the beat evenly between subdivision levels', () => {
    expect(stepDurationSec(120, 4, 4)).toBeCloseTo(0.125); // 16ths
    expect(stepDurationSec(120, 4, 3)).toBeCloseTo(0.5 / 3); // triplets
    expect(stepDurationSec(120, 8, 2)).toBeCloseTo(0.125); // 16ths of 6/8
  });
});

describe('advanceStep', () => {
  it('advances within a beat', () => {
    expect(advanceStep(0, 0, 4, 4)).toEqual({ beatIndex: 0, levelIndex: 1 });
  });

  it('wraps to the next beat after the last level', () => {
    expect(advanceStep(0, 3, 4, 4)).toEqual({ beatIndex: 1, levelIndex: 0 });
  });

  it('wraps to the bar start after the last step', () => {
    expect(advanceStep(3, 3, 4, 4)).toEqual({ beatIndex: 0, levelIndex: 0 });
  });
});

describe('groupings', () => {
  it('offers compound groupings only for x/8 meters', () => {
    expect(availableGroupings(4, 4)).toEqual(['none']);
    expect(availableGroupings(6, 8)).toEqual(['none', '3+3', '2+2+2']);
    expect(availableGroupings(7, 8)).toEqual(['none', '2+2+3', '3+2+2', '2+3+2']);
    expect(availableGroupings(9, 8)).toEqual(['none', '3+3+3', '2+2+2+3', '3+2+2+2']);
  });

  it('picks a sensible default grouping per meter', () => {
    expect(defaultGrouping(4, 4)).toBe('none');
    expect(defaultGrouping(6, 8)).toBe('3+3');
    expect(defaultGrouping(7, 8)).toBe('2+2+3');
    expect(defaultGrouping(12, 8)).toBe('3+3+3+3');
  });

  it('computes accented group-start beats', () => {
    expect(computeAccentBeats(8, 8, '3+3+2')).toEqual([0, 3, 6]);
    expect(computeAccentBeats(7, 8, '2+2+3')).toEqual([0, 2, 4]);
    expect(computeAccentBeats(6, 8, '2+2+2')).toEqual([0, 2, 4]);
  });

  it('only accents the downbeat for simple meters or no grouping', () => {
    expect(computeAccentBeats(4, 4, '3+3')).toEqual([0]);
    expect(computeAccentBeats(8, 8, 'none')).toEqual([0]);
  });
});

describe('patterns', () => {
  it('creates a default pattern with main beats enabled', () => {
    const pattern = defaultPattern(4, 4);
    expect(pattern).toHaveLength(4);
    expect(pattern[0]).toEqual([true, false, false, false]);
  });

  it('normalizes undersized stored patterns to the right shape', () => {
    const pattern = normalizePattern([[true, true]], 4, 3);
    expect(pattern).toHaveLength(4);
    expect(pattern[0]).toEqual([true, true, false]);
    // Missing rows fall back to main-beat-only.
    expect(pattern[3]).toEqual([true, false, false]);
  });

  it('normalizes oversized stored patterns by trimming', () => {
    const pattern = normalizePattern([[true, false, true, false, true, true]], 1, 4);
    expect(pattern).toEqual([[true, false, true, false]]);
  });

  it('treats missing cells as enabled on main beats', () => {
    const pattern = normalizePattern([[false, true, false, false]], 2, 4);
    expect(pattern[1]).toEqual([true, false, false, false]);
  });
});

describe('cellLabel', () => {
  it('labels main beats with their number', () => {
    expect(cellLabel(0, 0, 4)).toBe('1');
    expect(cellLabel(2, 0, 2)).toBe('3');
  });

  it('labels 16th-note levels with counting syllables', () => {
    expect(cellLabel(0, 1, 4)).toBe('e');
    expect(cellLabel(0, 2, 4)).toBe('&');
    expect(cellLabel(0, 3, 4)).toBe('a');
  });

  it('labels eighth-note offbeats and triplet levels', () => {
    expect(cellLabel(0, 1, 2)).toBe('&');
    expect(cellLabel(0, 1, 3)).toBe('trip');
    expect(cellLabel(0, 2, 3)).toBe('let');
  });
});

describe('drum patterns', () => {
  it('creates the kick/snare/eighth-note hi-hat groove for 4/4 sixteenths', () => {
    const pattern = defaultDrumPattern(4, 4);
    const on = (...steps: number[]) =>
      Array.from({ length: 16 }, (_, step) => steps.includes(step));

    expect(pattern.kick).toEqual(on(0, 8));
    expect(pattern.snare).toEqual(on(4, 12));
    expect(pattern.hihat).toEqual(on(0, 2, 4, 6, 8, 10, 12, 14));
  });

  it('keeps every drum row the same length as the meter grid', () => {
    const pattern = defaultDrumPattern(7, 2);
    expect(pattern.kick).toHaveLength(14);
    expect(pattern.snare).toHaveLength(14);
    expect(pattern.hihat).toHaveLength(14);
  });

  it('normalizes stored tracks to exact boolean rows and fills gaps with silence', () => {
    const pattern = normalizeDrumPattern(
      { kick: [true, 'yes'], snare: [1, null, true], hihat: 'broken' },
      2,
      2,
    );

    expect(pattern.kick).toEqual([true, false, false, false]);
    expect(pattern.snare).toEqual([false, false, true, false]);
    expect(pattern.hihat).toEqual([false, false, false, false]);
    expect(normalizeDrumPattern(undefined, 1, 2).kick).toEqual([false, false]);
  });

  it('clones tracks without sharing mutable arrays', () => {
    const original = defaultDrumPattern(4, 4);
    const copy = cloneDrumPattern(original);
    expect(copy).toEqual(original);
    expect(copy.hihat).not.toBe(original.hihat);
    copy.kick[0] = false;
    expect(original.kick[0]).toBe(true);
  });

  it('reports whether any voice is enabled on a step', () => {
    const pattern = defaultDrumPattern(4, 4);
    expect(drumStepHasVoices(pattern, 0)).toBe(true);
    expect(drumStepHasVoices(pattern, 1)).toBe(false);
    expect(drumStepHasVoices(pattern, 2)).toBe(true);
    expect(drumStepHasVoices(pattern, 99)).toBe(false);
  });
});

describe('lastDueStep', () => {
  const steps = [{ time: 1 }, { time: 1.5 }, { time: 2 }, { time: 2.5 }];

  it('returns -1 before the first step is due', () => {
    expect(lastDueStep(steps, 0.9)).toBe(-1);
    expect(lastDueStep([], 10)).toBe(-1);
  });

  it('returns the exact step whose time has been reached', () => {
    expect(lastDueStep(steps, 1)).toBe(0);
    expect(lastDueStep(steps, 1.5)).toBe(1);
    expect(lastDueStep(steps, 2.49)).toBe(2);
  });

  it('resolves a clock jump to the latest due step instead of replaying', () => {
    // A throttled tab returning 10 seconds later must snap forward, not
    // walk the whole queue.
    expect(lastDueStep(steps, 99)).toBe(3);
  });

  it('handles a single-element queue at both ends', () => {
    expect(lastDueStep([{ time: 5 }], 4.99)).toBe(-1);
    expect(lastDueStep([{ time: 5 }], 5)).toBe(0);
  });
});

describe('TapTempoTracker', () => {
  it('returns null until at least two taps', () => {
    const tracker = new TapTempoTracker();
    expect(tracker.tap(0)).toBeNull();
  });

  it('averages the interval between taps into BPM', () => {
    const tracker = new TapTempoTracker();
    tracker.tap(0);
    expect(tracker.tap(500)).toBe(120);
    expect(tracker.tap(1000)).toBe(120);
  });

  it('ignores double-fires faster than the minimum interval', () => {
    const tracker = new TapTempoTracker();
    tracker.tap(0);
    expect(tracker.tap(50)).toBeNull();
    expect(tracker.tap(500)).toBe(120);
  });

  it('drops taps outside the averaging window', () => {
    const tracker = new TapTempoTracker(1000);
    tracker.tap(0);
    tracker.tap(400);
    // 1100ms after the last tap, both earlier taps are stale: null.
    expect(tracker.tap(1500)).toBeNull();
  });

  it('clamps extreme tap speeds into the BPM range', () => {
    const tracker = new TapTempoTracker();
    tracker.tap(0);
    expect(tracker.tap(160)).toBe(300); // 375 BPM → clamped
  });
});
