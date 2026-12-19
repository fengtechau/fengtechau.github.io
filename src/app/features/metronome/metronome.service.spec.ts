import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { MetronomeAudioService } from './metronome-audio.service';
import { MetronomeService } from './metronome.service';
import { MetronomeStorageService } from './metronome-storage.service';

class MemoryStorage implements Storage {
  private readonly map = new Map<string, string>();

  get length(): number {
    return this.map.size;
  }

  clear(): void {
    this.map.clear();
  }

  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }

  key(index: number): string | null {
    return [...this.map.keys()][index] ?? null;
  }

  removeItem(key: string): void {
    this.map.delete(key);
  }

  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
}

describe('MetronomeService', () => {
  let service: MetronomeService;
  let storage: MemoryStorage;

  beforeEach(() => {
    storage = new MemoryStorage();
    vi.stubGlobal('window', {
      localStorage: storage,
      setInterval,
      clearInterval,
      setTimeout,
      clearTimeout,
    });
    vi.stubGlobal('document', {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      visibilityState: 'visible',
    });

    TestBed.configureTestingModule({
      providers: [MetronomeService, MetronomeAudioService, MetronomeStorageService],
    });
    service = TestBed.inject(MetronomeService);
  });

  it('starts with safe defaults (120 BPM, 4/4, 16ths)', () => {
    const state = service.getState();
    expect(state.bpm).toBe(120);
    expect(state.timeSignature).toBe('4/4');
    expect(state.beatsPerBar).toBe(4);
    expect(state.denominator).toBe(4);
    expect(state.subdivision).toBe('sixteenth');
    expect(state.levelsPerBeat).toBe(4);
    expect(state.isRunning).toBe(false);
  });

  it('clamps BPM into 20..300 and persists it', () => {
    service.setBpm(10000);
    expect(service.getState().bpm).toBe(300);
    service.setBpm(2);
    expect(service.getState().bpm).toBe(20);
    expect(new MetronomeStorageService().loadSettings().bpm).toBe(20);
  });

  it('switches to a compound meter with sensible grouping defaults', () => {
    service.setTimeSignature('7/8');
    const state = service.getState();
    expect(state.beatsPerBar).toBe(7);
    expect(state.denominator).toBe(8);
    expect(state.levelsPerBeat).toBe(2); // 16ths stay valid for x/8
    expect(state.groupingPreset).toBe('2+2+3');
    expect(state.accentBeats).toEqual([0, 2, 4]);
    expect(service.getPattern()).toHaveLength(7);
  });

  it('drops compound grouping when returning to a simple meter', () => {
    service.setTimeSignature('7/8');
    service.setTimeSignature('3/4');
    const state = service.getState();
    expect(state.groupingPreset).toBe('none');
    expect(state.accentBeats).toEqual([0]);
    expect(state.levelsPerBeat).toBe(4);
  });

  it('changes subdivision and rebuilds the grid', () => {
    service.setSubdivision('triplet');
    expect(service.getState().levelsPerBeat).toBe(3);
    expect(service.getPattern()[0]).toHaveLength(3);

    service.setSubdivision('quarter');
    expect(service.getState().levelsPerBeat).toBe(1);
    expect(service.getPattern()[0]).toHaveLength(1);
  });

  it('rejects subdivisions that are invalid for the meter', () => {
    service.setTimeSignature('6/8');
    service.setSubdivision('triplet'); // triplet is x/4-only
    expect(service.getState().subdivision).toBe('sixteenth');
  });

  it('toggles pattern cells', () => {
    service.toggleCell(0, 1);
    expect(service.getPattern()[0][1]).toBe(true);
    service.toggleCell(0, 1);
    expect(service.getPattern()[0][1]).toBe(false);
  });

  it('ignores out-of-range cell toggles', () => {
    expect(() => service.toggleCell(99, 99)).not.toThrow();
    expect(() => service.toggleCell(0, 99)).not.toThrow();
  });

  it('starts with a three-track rock groove on the sixteen-step grid', () => {
    const drum = service.getDrumPattern();
    expect(drum.hihat).toEqual([
      true,
      false,
      true,
      false,
      true,
      false,
      true,
      false,
      true,
      false,
      true,
      false,
      true,
      false,
      true,
      false,
    ]);
    expect(drum.snare).toEqual([
      false,
      false,
      false,
      false,
      true,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
      true,
      false,
      false,
      false,
    ]);
    expect(drum.kick).toEqual([
      true,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
      true,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
    ]);
  });

  it('toggles each drum voice independently', () => {
    const before = service.getDrumPattern();
    service.toggleDrumCell('snare', 4);
    const after = service.getDrumPattern();

    expect(after).not.toBe(before);
    expect(after.snare[4]).toBe(false);
    expect(after.kick).toBe(before.kick);
    expect(after.hihat).toBe(before.hihat);

    service.toggleDrumCell('kick', 1);
    expect(service.getDrumPattern().kick[1]).toBe(true);
    expect(service.getDrumPattern().snare[1]).toBe(false);
    expect(service.getDrumPattern().hihat[1]).toBe(false);
  });

  it('ignores out-of-range drum cell toggles', () => {
    expect(() => service.toggleDrumCell('hihat', 99)).not.toThrow();
    expect(() => service.toggleDrumCell('snare', -1)).not.toThrow();
  });

  it('rebuilds the drum grid when the meter or subdivision changes', () => {
    service.toggleDrumCell('hihat', 1);
    service.setSubdivision('eighth');
    expect(service.getDrumPattern().kick).toHaveLength(8);
    expect(service.getDrumPattern().hihat).toEqual([
      true,
      true,
      true,
      true,
      true,
      true,
      true,
      true,
    ]);
    expect(service.getDrumPattern().snare[2]).toBe(true);
    expect(service.getDrumPattern().snare[6]).toBe(true);

    service.setTimeSignature('6/8');
    expect(service.getDrumPattern().kick).toHaveLength(6);
    expect(service.getDrumPattern().snare[1]).toBe(true);
    expect(service.getDrumPattern().snare[3]).toBe(true);
    expect(service.getDrumPattern().snare[5]).toBe(true);

    service.setSubdivision('sixteenth');
    expect(service.getDrumPattern().kick).toHaveLength(12);
    expect(service.getDrumPattern().snare[2]).toBe(true);
    expect(service.getDrumPattern().snare[6]).toBe(true);
    expect(service.getDrumPattern().snare[10]).toBe(true);
  });

  it('round-trips patterns through export/apply', () => {
    service.setBpm(96);
    service.setTimeSignature('3/4');
    service.setSubdivision('eighth');
    service.setGrouping('none');
    service.toggleCell(1, 1);

    const exported = service.exportCurrentPattern('Warm-up');
    expect(exported.pattern[1][1]).toBe(true);

    // Change everything, then restore.
    service.setBpm(200);
    service.setTimeSignature('4/4');
    service.applyPattern(exported);

    const state = service.getState();
    expect(state.bpm).toBe(96);
    expect(state.timeSignature).toBe('3/4');
    expect(state.subdivision).toBe('eighth');
    expect(service.getPattern()[1][1]).toBe(true);
  });

  it('round-trips independent drum tracks through export/apply', () => {
    service.toggleDrumCell('hihat', 1);
    service.toggleDrumCell('kick', 8);
    const exported = service.exportCurrentPattern('Rock beat');
    expect(exported.drumPattern).toEqual(service.getDrumPattern());
    expect(exported.drumPattern).not.toBe(service.getDrumPattern());

    service.setTimeSignature('3/4');
    expect(service.getDrumPattern().kick).toHaveLength(12);
    service.applyPattern(exported);

    expect(service.getDrumPattern()).toEqual(exported.drumPattern);
    expect(service.getDrumPattern().hihat[1]).toBe(true);
    expect(service.getDrumPattern().kick[8]).toBe(false);
  });

  it('gives legacy saved presets without drum tracks the starting groove', () => {
    const legacy = service.exportCurrentPattern('Legacy');
    delete legacy.drumPattern;
    service.toggleDrumCell('kick', 0);
    service.toggleDrumCell('snare', 4);

    service.applyPattern(legacy);

    expect(service.getDrumPattern().kick[0]).toBe(true);
    expect(service.getDrumPattern().snare[4]).toBe(true);
    expect(service.getDrumPattern().hihat.filter(Boolean)).toHaveLength(8);
  });

  it('clamps volume to 0..1', () => {
    service.setVolume(3);
    expect(service.getState().volume).toBe(1);
    service.setVolume(-1);
    expect(service.getState().volume).toBe(0);
  });

  it('tracks stopwatch running state', () => {
    expect(service.getState().stopwatchRunning).toBe(false);
    service.startStopwatch();
    expect(service.getState().stopwatchRunning).toBe(true);
    service.pauseStopwatch();
    expect(service.getState().stopwatchRunning).toBe(false);
    service.startStopwatch();
    service.resetStopwatch();
    expect(service.getState().stopwatchRunning).toBe(false);
    expect(service.getState().elapsedMs).toBe(0);
  });

  it('stops cleanly even when it was never started', () => {
    expect(() => {
      service.stop();
      service.shutdown();
    }).not.toThrow();
  });
});

/**
 * Audio double: a clock the test can move plus a log of scheduled clicks.
 * The service is a timing coordinator, so these tests assert against the
 * audio clock rather than wall time.
 */
class FakeAudio {
  currentTime = 0;
  outputLatencySec = 0;
  state: 'running' | 'suspended' | 'interrupted' | 'closed' = 'running';
  clickTimes: number[] = [];
  drumHits: { time: number; voice: string; generation: number }[] = [];
  ensureRunning = vi.fn<() => Promise<boolean>>(async () => true);
  setVolume = vi.fn();
  suspend = vi.fn();
  setBackgroundPlayback = vi.fn();
  cancelPending = vi.fn();
  cancelPendingAfter = vi.fn();
  close = vi.fn(async () => undefined);
  playClick = vi.fn((time: number) => {
    this.clickTimes.push(time);
  });
  playDrumHit = vi.fn((time: number, voice: string, generation: number) => {
    this.drumHits.push({ time, voice, generation });
  });
  private listener:
    ((state: 'running' | 'suspended' | 'interrupted' | 'closed') => void) | undefined;

  subscribeState = vi.fn(
    (listener: (state: 'running' | 'suspended' | 'interrupted' | 'closed') => void) => {
      this.listener = listener;
      return () => {
        this.listener = undefined;
      };
    },
  );

  emitState(state: 'running' | 'suspended' | 'interrupted' | 'closed'): void {
    this.listener?.(state);
  }
}

describe('MetronomeService transport', () => {
  let storage: MemoryStorage;
  let audio: FakeAudio;
  let service: MetronomeService;
  let tick: (() => void) | undefined;
  let clearIntervalMock: ReturnType<typeof vi.fn>;
  let setIntervalMock: ReturnType<typeof vi.fn>;
  let setTimeoutMock: ReturnType<typeof vi.fn>;
  let clearTimeoutMock: ReturnType<typeof vi.fn>;
  let visibilityState: 'visible' | 'hidden';
  let visibilityHandler: (() => void) | undefined;

  /** Makes every grid cell audible so each scheduled step yields a click. */
  function enableEveryStep(): void {
    service.getPattern().forEach((row, beat) => {
      row.forEach((cell, level) => {
        if (level > 0 && !cell) {
          service.toggleCell(beat, level);
        }
      });
    });
  }

  beforeEach(() => {
    storage = new MemoryStorage();
    audio = new FakeAudio();
    tick = undefined;
    clearIntervalMock = vi.fn();
    setIntervalMock = vi.fn((fn: () => void) => {
      tick = fn;
      return 1;
    });
    // The visual playhead timer is armed but never fires in these tests:
    // each test drives the scheduler tick itself.
    setTimeoutMock = vi.fn(() => 1);
    clearTimeoutMock = vi.fn();
    visibilityState = 'visible';
    visibilityHandler = undefined;

    vi.stubGlobal('window', {
      localStorage: storage,
      setInterval: setIntervalMock,
      clearInterval: clearIntervalMock,
      setTimeout: setTimeoutMock,
      clearTimeout: clearTimeoutMock,
    });
    vi.stubGlobal('document', {
      addEventListener: vi.fn((type: string, listener: () => void) => {
        if (type === 'visibilitychange') {
          visibilityHandler = listener;
        }
      }),
      removeEventListener: vi.fn(),
      get visibilityState() {
        return visibilityState;
      },
    });

    TestBed.configureTestingModule({
      providers: [
        MetronomeService,
        MetronomeStorageService,
        { provide: MetronomeAudioService, useValue: audio },
      ],
    });
    service = TestBed.inject(MetronomeService);
    // These timing tests exercise the tonal pattern grid. Drum sequencing
    // has its own transport test below.
    service.setClickSound('classic');
  });

  it('schedules clicks ahead of the audio clock and advances the highlight', async () => {
    enableEveryStep();
    audio.currentTime = 5;
    await service.start();
    expect(service.getState().isRunning).toBe(true);

    tick?.();
    const times = audio.clickTimes;
    expect(times.length).toBeGreaterThan(0);
    expect(times[0]).toBeCloseTo(5.1, 6);
    // 120 BPM, 16ths: one step every 0.125 s.
    expect(times[1] - times[0]).toBeCloseTo(0.125, 6);
    // The first step is not "heard" until the clock reaches it.
    expect(service.getState().currentLevelIndex).toBe(0);

    audio.currentTime = 5.3;
    tick?.();
    expect(service.getState().currentLevelIndex).toBe(1);
  });

  it('schedules each enabled drum track independently', async () => {
    service.setClickSound('drumkit');
    audio.currentTime = 5;
    await service.start();
    tick?.();

    expect(audio.playClick).not.toHaveBeenCalled();
    expect(audio.drumHits).toEqual([
      { time: 5.1, voice: 'hihat', generation: 1 },
      { time: 5.1, voice: 'kick', generation: 1 },
      { time: 5.35, voice: 'hihat', generation: 1 },
    ]);

    // Edit the second beat before it enters the lookahead queue: swap the
    // snare for a second kick, leaving its hi-hat untouched.
    service.toggleDrumCell('snare', 4);
    service.toggleDrumCell('kick', 4);
    audio.currentTime = 5.3;
    tick?.();

    expect(
      audio.drumHits.filter((hit) => hit.time === 5.6).map((hit) => hit.voice),
    ).toEqual(['hihat', 'kick']);
  });

  it('restarts the bar when switching between tonal and drum modes', async () => {
    audio.currentTime = 5;
    await service.start();
    tick?.();
    expect(audio.clickTimes.length).toBeGreaterThan(0);

    service.setClickSound('drumkit');
    expect(audio.cancelPendingAfter).toHaveBeenCalled();

    tick?.();
    expect(audio.drumHits[0]).toMatchObject({ time: 5.1, voice: 'hihat' });
    expect(audio.drumHits[1]).toMatchObject({ time: 5.1, voice: 'kick' });
  });

  it('stays stopped when the audio context cannot be resumed', async () => {
    audio.ensureRunning.mockResolvedValue(false);
    await service.start();

    expect(service.getState().isRunning).toBe(false);
    expect(setIntervalMock).not.toHaveBeenCalled();
    expect(audio.playClick).not.toHaveBeenCalled();
  });

  it('ignores a second start while the first is waiting for audio', async () => {
    enableEveryStep();
    let resolveEnsure: ((ready: boolean) => void) | undefined;
    audio.ensureRunning.mockImplementation(
      () =>
        new Promise<boolean>((resolve) => {
          resolveEnsure = resolve;
        }),
    );

    const first = service.start();
    const second = service.start();
    resolveEnsure?.(true);
    await Promise.all([first, second]);

    tick?.();
    expect(setIntervalMock).toHaveBeenCalledTimes(1);
    expect(audio.clickTimes[1] - audio.clickTimes[0]).toBeCloseTo(0.125, 6);
  });

  it('does not start when the user stopped while audio was resuming', async () => {
    let resolveEnsure: ((ready: boolean) => void) | undefined;
    audio.ensureRunning.mockImplementation(
      () =>
        new Promise<boolean>((resolve) => {
          resolveEnsure = resolve;
        }),
    );

    const start = service.start();
    service.stop();
    resolveEnsure?.(true);
    await start;

    expect(service.getState().isRunning).toBe(false);
    expect(setIntervalMock).not.toHaveBeenCalled();
  });

  it('re-anchors a stalled timeline on the same grid, keeping the bar position', async () => {
    audio.currentTime = 5;
    await service.start();
    tick?.();
    const beforeJump = audio.clickTimes.length;
    const cancels = audio.cancelPendingAfter.mock.calls.length;

    // Three seconds of main-thread stall: 24 sixteenths at 120 BPM.
    audio.currentTime = 8;
    tick?.();
    expect(audio.clickTimes.length).toBe(beforeJump);
    expect(audio.cancelPendingAfter.mock.calls.length).toBeGreaterThan(cancels);

    // The next tick resumes on the same grid instead of bursting the missed
    // steps — and instead of starting a fresh bar.
    tick?.();
    const resumed = audio.clickTimes.slice(beforeJump);
    expect(resumed.length).toBeGreaterThan(0);
    expect(resumed[0]).toBeCloseTo(8.1, 6);
    expect((resumed[0] - audio.clickTimes[0]) / 0.125).toBeCloseTo(24, 6);
    expect(resumed.every((time) => time >= 8)).toBe(true);

    // Every step was accounted for: 24 steps after the first click is beat 3
    // (index 2), so the accents keep their place in the bar.
    audio.currentTime = 8.2;
    tick?.();
    expect(service.getState().currentBeatIndex).toBe(2);
    expect(service.getState().currentLevelIndex).toBe(0);
  });

  it('queues one and a half seconds of clicks even at a slow tempo', async () => {
    service.setBpm(60);
    service.setSubdivision('quarter'); // 1 s steps
    audio.currentTime = 5;
    await service.start();
    tick?.();

    // The queue reaches the 1.5 s cap (5.1 and 6.1), not the old 0.8 s one.
    expect(audio.clickTimes).toHaveLength(2);
    expect(audio.clickTimes[0]).toBeCloseTo(5.1, 6);
    expect(audio.clickTimes[1]).toBeCloseTo(6.1, 6);
  });

  it('re-times the queue on the next click when the tempo changes while playing', async () => {
    enableEveryStep();
    audio.currentTime = 5;
    await service.start();
    tick?.(); // queues 5.100, 5.225, 5.350, 5.475
    audio.currentTime = 5.3;
    tick?.(); // hears 5.100 and 5.225
    const before = audio.clickTimes.length;
    const cancels = audio.cancelPendingAfter.mock.calls.length;

    service.setBpm(60); // 0.25 s steps

    // Queued clicks of the old step are dropped; playing clips are not touched.
    expect(audio.cancelPendingAfter.mock.calls.length).toBe(cancels + 1);
    expect(audio.cancelPendingAfter).toHaveBeenLastCalledWith(expect.any(Number), 5.3);

    tick?.();
    const resumed = audio.clickTimes.slice(before);
    // One *new* step after the last heard click (5.225), not the stale 5.350.
    expect(resumed[0]).toBeCloseTo(5.475, 6);

    // The pattern carries on from the step after the heard one (1 -> 2).
    audio.currentTime = 5.5;
    tick?.();
    expect(service.getState().currentLevelIndex).toBe(2);
  });

  it('skips whole steps when a much faster tempo puts the next step in the past', async () => {
    enableEveryStep();
    audio.currentTime = 5;
    await service.start();
    tick?.();
    audio.currentTime = 5.3;
    tick?.(); // hears 5.100 and 5.225
    const before = audio.clickTimes.length;

    service.setBpm(300); // 0.05 s steps at 16ths
    tick?.();

    const resumed = audio.clickTimes.slice(before);
    // 5.225 + 0.05 lands in the past, so the grid moves on in whole steps.
    expect(resumed[0]).toBeCloseTo(5.325, 6);
    expect((resumed[0] - 5.225) / 0.05).toBeCloseTo(2, 6);
  });

  it('leaves the queue alone when the tempo does not change or is stopped', async () => {
    audio.currentTime = 5;
    await service.start();
    tick?.();
    const cancels = audio.cancelPendingAfter.mock.calls.length;

    service.setBpm(120); // same value
    service.stop();
    service.setBpm(90); // stopped: applied on the next start

    expect(audio.cancelPendingAfter.mock.calls.length).toBe(cancels);
  });

  it('waits for the output latency before lighting a step up', async () => {
    // A click scheduled at t is heard at t + outputLatency.
    audio.outputLatencySec = 0.3;
    audio.currentTime = 5;
    await service.start();
    tick?.(); // schedules 5.100, 5.225, 5.350…; heardAt is 4.7

    expect(service.getState().currentLevelIndex).toBe(0);

    audio.currentTime = 5.2; // heardAt 4.9 — still before the first step
    tick?.();
    expect(service.getState().currentLevelIndex).toBe(0);

    audio.currentTime = 5.6; // heardAt 5.3 — steps 5.100 and 5.225 heard
    tick?.();
    expect(service.getState().currentLevelIndex).toBe(1);
  });

  it('stops when the audio context closes under it', async () => {
    audio.currentTime = 5;
    await service.start();
    audio.emitState('closed');

    expect(service.getState().isRunning).toBe(false);
    expect(clearIntervalMock).toHaveBeenCalled();
  });

  it('keeps the bar position when the context comes back from an interruption', async () => {
    audio.currentTime = 5;
    await service.start();
    tick?.();
    audio.currentTime = 5.5;
    tick?.();
    const beatBefore = service.getState().currentBeatIndex;
    const levelBefore = service.getState().currentLevelIndex;
    const cancels = audio.cancelPendingAfter.mock.calls.length;

    audio.emitState('running');

    // The schedule is rebuilt (queued clips may have been dropped) but the
    // playhead stays on the step the listener is on, not at the downbeat.
    expect(audio.cancelPendingAfter.mock.calls.length).toBeGreaterThan(cancels);
    expect(service.getState().currentBeatIndex).toBe(beatBefore);
    expect(service.getState().currentLevelIndex).toBe(levelBefore);
  });

  it('stops and releases the transport cleanly', async () => {
    audio.currentTime = 5;
    await service.start();
    tick?.();
    service.stop();

    expect(service.getState().isRunning).toBe(false);
    expect(clearIntervalMock).toHaveBeenCalled();
    expect(audio.cancelPending).toHaveBeenCalled();
    // The audio hardware is released while idle: a running context keeps the
    // output unit powered even in silence.
    expect(audio.suspend).toHaveBeenCalled();
  });

  it('sleeps between steps instead of polling every frame', async () => {
    audio.currentTime = 5;
    await service.start();

    // One timer for the playhead, armed for the next step — not a rAF loop.
    expect(setTimeoutMock).toHaveBeenCalledTimes(1);
    expect(setTimeoutMock.mock.calls[0][1]).toBeGreaterThan(0);

    service.stop();
    expect(clearTimeoutMock).toHaveBeenCalledWith(1);
  });

  it('declares media playback so iOS keeps clicking with the screen off', async () => {
    audio.currentTime = 5;
    await service.start();
    expect(audio.setBackgroundPlayback).toHaveBeenCalledWith(true);

    service.stop();
    expect(audio.setBackgroundPlayback).toHaveBeenLastCalledWith(false);
  });

  it('queues clicks far ahead while hidden and leaves a healthy timeline alone on return', async () => {
    enableEveryStep();
    audio.currentTime = 5;
    await service.start();
    tick?.();
    expect(audio.clickTimes.at(-1)).toBeLessThan(5 + 1);

    // Screen locks: timers get throttled, so several seconds of clicks are
    // queued before the page goes quiet, and painting stops.
    visibilityState = 'hidden';
    visibilityHandler?.();
    expect(audio.clickTimes.at(-1)).toBeGreaterThan(5 + 4);
    expect(clearTimeoutMock).toHaveBeenCalled();

    // Back to the foreground with the audio clock intact: the queue is still
    // valid, so nothing is cancelled, resumed or rebuilt.
    const ensures = audio.ensureRunning.mock.calls.length;
    const cancels = audio.cancelPending.mock.calls.length;
    const timeouts = setTimeoutMock.mock.calls.length;
    visibilityState = 'visible';
    visibilityHandler?.();

    expect(audio.ensureRunning.mock.calls.length).toBe(ensures);
    expect(audio.cancelPending.mock.calls.length).toBe(cancels);
    expect(setTimeoutMock.mock.calls.length).toBeGreaterThan(timeouts);
    expect(service.getState().currentBeatIndex).toBe(0);
  });

  it('carries the grid on where the hidden queue ended', async () => {
    enableEveryStep();
    audio.currentTime = 5;
    await service.start();
    tick?.();
    visibilityState = 'hidden';
    visibilityHandler?.();
    visibilityState = 'visible';
    visibilityHandler?.();

    // The hidden queue stopped at 12.975 s; the scheduler continues on the
    // same 125 ms grid instead of restarting a bar.
    audio.currentTime = 13;
    tick?.();
    const added = audio.clickTimes.filter((time) => time > 13);
    expect(added[0]).toBeCloseTo(13.1, 6);
    expect(added[1] - added[0]).toBeCloseTo(0.125, 6);
  });

  it('rebuilds the timeline on return when the audio clock stopped with the page', async () => {
    audio.currentTime = 5;
    await service.start();
    tick?.();
    visibilityState = 'hidden';
    visibilityHandler?.();

    // The browser suspended the context while the page was away: resuming and
    // re-anchoring is the only way back.
    audio.state = 'suspended';
    const ensures = audio.ensureRunning.mock.calls.length;
    const cancels = audio.cancelPendingAfter.mock.calls.length;
    visibilityState = 'visible';
    visibilityHandler?.();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    expect(audio.ensureRunning.mock.calls.length).toBeGreaterThan(ensures);
    expect(audio.cancelPendingAfter.mock.calls.length).toBeGreaterThan(cancels);
    expect(service.getState().isRunning).toBe(true);
  });

  it('emits a new pattern reference when a cell is toggled', () => {
    const before = service.getPattern();
    const initial = before[0][1];
    service.toggleCell(0, 1);
    const after = service.getPattern();

    expect(after).not.toBe(before);
    expect(after[0][1]).toBe(!initial);
  });
});
