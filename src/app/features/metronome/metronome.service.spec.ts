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
  clickTimes: number[] = [];
  ensureRunning = vi.fn<() => Promise<boolean>>(async () => true);
  setVolume = vi.fn();
  suspend = vi.fn();
  setBackgroundPlayback = vi.fn();
  cancelPending = vi.fn();
  close = vi.fn(async () => undefined);
  playClick = vi.fn((time: number) => {
    this.clickTimes.push(time);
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

  it('re-anchors the timeline after a stall instead of bursting missed clicks', async () => {
    audio.currentTime = 5;
    await service.start();
    tick?.();
    const beforeJump = audio.clickTimes.length;

    // Ten seconds of main-thread stall: the clock is far ahead of the queue.
    audio.currentTime = 15;
    tick?.();
    expect(audio.clickTimes.length).toBe(beforeJump);
    expect(audio.cancelPending).toHaveBeenCalled();
    expect(service.getState().currentBeatIndex).toBe(0);

    // The next tick schedules from the new anchor, not from the stale grid.
    tick?.();
    const resumed = audio.clickTimes.slice(beforeJump);
    expect(resumed.length).toBeGreaterThan(0);
    expect(resumed[0]).toBeCloseTo(15.1, 6);
    expect(resumed.every((time) => time >= 15)).toBe(true);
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

  it('re-anchors when the context comes back from an interruption', async () => {
    audio.currentTime = 5;
    await service.start();
    tick?.();
    audio.currentTime = 5.5;
    tick?.();

    audio.emitState('running');

    expect(service.getState().currentBeatIndex).toBe(0);
    expect(service.getState().currentLevelIndex).toBe(0);
    expect(audio.cancelPending).toHaveBeenCalled();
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

  it('queues clicks far ahead while hidden and rebuilds on return', async () => {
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

    // Back to the foreground: the timeline is rebuilt from one clock again.
    visibilityState = 'visible';
    visibilityHandler?.();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    expect(service.getState().currentBeatIndex).toBe(0);
    // Stale clicks from the long hidden schedule must be cancelled, or they
    // would overlap the rebuilt timeline.
    expect(audio.cancelPending.mock.calls.length).toBeGreaterThan(1);
    tick?.();
    expect(audio.clickTimes.at(-1)).toBeLessThan(audio.currentTime + 1);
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
