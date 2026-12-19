import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { MetronomeAudioService, safeLatencySec } from './metronome-audio.service';

class FakeParam {
  value = 0;
  setValueAtTime = vi.fn();
  exponentialRampToValueAtTime = vi.fn();
  setTargetAtTime = vi.fn();
}

class FakeNode {
  connect = vi.fn();
  disconnect = vi.fn();
}

class FakeGain extends FakeNode {
  gain = new FakeParam();
}

class FakeOscillator extends FakeNode {
  type = 'sine';
  frequency = new FakeParam();
  start = vi.fn();
  stop = vi.fn();
  addEventListener = vi.fn();
}

class FakeBufferSource extends FakeNode {
  buffer: unknown = null;
  start = vi.fn();
  stop = vi.fn();
  addEventListener = vi.fn();
}

class FakeFilter extends FakeNode {
  type = 'bandpass';
  frequency = new FakeParam();
  Q = new FakeParam();
}

/**
 * Web Audio double. `state` mimics Safari, including the non-standard
 * `interrupted` value, and `hangResumeFor` reproduces the iOS bug where
 * `resume()` never settles.
 */
class FakeAudioContext {
  static instances: FakeAudioContext[] = [];
  static hangResumeFor = 0;

  state: 'suspended' | 'running' | 'interrupted' | 'closed' = 'suspended';
  currentTime = 0;
  baseLatency = 0.01;
  outputLatency: number | undefined = 0.04;
  sampleRate = 48000;
  destination = new FakeNode();
  gains: FakeGain[] = [];
  oscillators: FakeOscillator[] = [];
  bufferSources: FakeBufferSource[] = [];
  filters: FakeFilter[] = [];
  resumeCalls = 0;
  suspendCalls = 0;
  close = vi.fn(async () => {
    this.setState('closed');
  });

  private readonly listeners = new Set<() => void>();

  constructor() {
    FakeAudioContext.instances.push(this);
  }

  addEventListener = vi.fn((type: string, listener: () => void) => {
    if (type === 'statechange') {
      this.listeners.add(listener);
    }
  });

  removeEventListener = vi.fn((type: string, listener: () => void) => {
    if (type === 'statechange') {
      this.listeners.delete(listener);
    }
  });

  setState(state: FakeAudioContext['state']): void {
    this.state = state;
    for (const listener of this.listeners) {
      listener();
    }
  }

  resume(): Promise<void> {
    this.resumeCalls++;
    if (FakeAudioContext.hangResumeFor > 0) {
      FakeAudioContext.hangResumeFor--;
      return new Promise<void>(() => undefined);
    }
    this.setState('running');
    return Promise.resolve();
  }

  suspend(): Promise<void> {
    this.suspendCalls++;
    this.setState('suspended');
    return Promise.resolve();
  }

  createGain(): FakeGain {
    const gain = new FakeGain();
    this.gains.push(gain);
    return gain;
  }

  createOscillator(): FakeOscillator {
    const oscillator = new FakeOscillator();
    this.oscillators.push(oscillator);
    return oscillator;
  }

  createBufferSource(): FakeBufferSource {
    const source = new FakeBufferSource();
    this.bufferSources.push(source);
    return source;
  }

  createBiquadFilter(): FakeFilter {
    const filter = new FakeFilter();
    this.filters.push(filter);
    return filter;
  }

  createBuffer(
    _channels: number,
    length: number,
  ): {
    getChannelData: () => Float32Array;
  } {
    return { getChannelData: () => new Float32Array(length) };
  }
}

const deferToGlobalTimers = {
  setTimeout: (fn: () => void, ms?: number) => setTimeout(fn, ms) as unknown as number,
  clearTimeout: (id: number) => clearTimeout(id as unknown as number),
};

describe('safeLatencySec', () => {
  it('clamps readings into a usable compensation range', () => {
    expect(safeLatencySec(0.04)).toBeCloseTo(0.04);
    expect(safeLatencySec(undefined)).toBe(0);
    expect(safeLatencySec(null)).toBe(0);
    expect(safeLatencySec(Number.NaN)).toBe(0);
    expect(safeLatencySec(-1)).toBe(0);
    expect(safeLatencySec(10)).toBe(0.35);
  });
});

describe('MetronomeAudioService', () => {
  let service: MetronomeAudioService;

  beforeEach(() => {
    FakeAudioContext.instances = [];
    FakeAudioContext.hangResumeFor = 0;
    vi.stubGlobal('window', {
      AudioContext: FakeAudioContext,
      ...deferToGlobalTimers,
    });
    service = new MetronomeAudioService();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('creates a context and resumes it', async () => {
    await expect(service.ensureRunning()).resolves.toBe(true);
    expect(FakeAudioContext.instances).toHaveLength(1);
    expect(service.state).toBe('running');
  });

  it('reports failure when the browser has no Web Audio', async () => {
    vi.stubGlobal('window', deferToGlobalTimers);
    await expect(service.ensureRunning()).resolves.toBe(false);
  });

  it('rebuilds a context whose resume() never settles (iOS)', async () => {
    vi.useFakeTimers();
    FakeAudioContext.hangResumeFor = 1;

    const ready = service.ensureRunning();
    await vi.advanceTimersByTimeAsync(800);
    await vi.advanceTimersByTimeAsync(800);

    await expect(ready).resolves.toBe(true);
    expect(FakeAudioContext.instances).toHaveLength(2);
    expect(FakeAudioContext.instances[0].state).toBe('closed');
    expect(service.state).toBe('running');
  });

  it('recovers from the non-standard interrupted state immediately', async () => {
    await service.ensureRunning();
    const wedged = FakeAudioContext.instances[0];
    wedged.setState('interrupted');

    await expect(service.ensureRunning()).resolves.toBe(true);

    // A fresh context is created (and resumed) instead of waiting on a
    // resume() that iOS will never settle.
    expect(FakeAudioContext.instances).toHaveLength(2);
    expect(FakeAudioContext.instances[1].resumeCalls).toBe(1);
    expect(service.state).toBe('running');
  });

  it('exposes a safe output-latency reading', async () => {
    await service.ensureRunning();
    const ctx = FakeAudioContext.instances[0];

    ctx.outputLatency = 0.06;
    expect(service.outputLatencySec).toBeCloseTo(0.06);

    ctx.outputLatency = undefined;
    ctx.baseLatency = 0.02;
    expect(service.outputLatencySec).toBeCloseTo(0.02);

    ctx.outputLatency = Number.NaN;
    expect(service.outputLatencySec).toBe(0);
  });

  it('applies a volume set before the context exists', async () => {
    service.setVolume(0.4);
    await service.ensureRunning();

    expect(FakeAudioContext.instances[0].gains[0].gain.value).toBeCloseTo(0.4);
  });

  it('notifies subscribers about context state changes', async () => {
    const seen: string[] = [];
    service.subscribeState((state) => seen.push(state));

    await service.ensureRunning();
    FakeAudioContext.instances[0].setState('suspended');

    expect(seen).toEqual(['running', 'suspended']);
  });

  it('switches the iOS audio session to playback while running', () => {
    const session = { type: 'auto' };
    Object.defineProperty(navigator, 'audioSession', {
      configurable: true,
      value: session,
    });

    try {
      service.setBackgroundPlayback(true);
      expect(session.type).toBe('playback');

      service.setBackgroundPlayback(false);
      expect(session.type).toBe('auto');
    } finally {
      Reflect.deleteProperty(navigator, 'audioSession');
    }
  });

  it('ignores a missing audio session API', () => {
    Object.defineProperty(navigator, 'audioSession', {
      configurable: true,
      value: undefined,
    });

    try {
      expect(() => service.setBackgroundPlayback(true)).not.toThrow();
    } finally {
      Reflect.deleteProperty(navigator, 'audioSession');
    }
  });

  it('suspends when idle and resumes from the next call', async () => {
    await service.ensureRunning();
    service.suspend();
    await Promise.resolve();

    expect(service.state).toBe('suspended');

    await expect(service.ensureRunning()).resolves.toBe(true);
    expect(FakeAudioContext.instances[0].resumeCalls).toBe(2);
    expect(service.state).toBe('running');
  });

  it('closes once and never schedules on a closed context', async () => {
    await service.ensureRunning();
    await service.close();
    await expect(service.close()).resolves.toBeUndefined();

    expect(service.state).toBe('closed');
    expect(() => service.playClick(0.1, 'classic', 'main', 1)).not.toThrow();
  });

  it('schedules and disposes clicks for a generation', async () => {
    await service.ensureRunning();
    const ctx = FakeAudioContext.instances[0];
    ctx.currentTime = 1;

    service.playClick(1.1, 'classic', 'downbeat', 7);
    expect(ctx.gains).toHaveLength(2); // master + clip

    service.cancelPending(8);
    expect(ctx.gains[1].disconnect).toHaveBeenCalled();
  });

  it.each([
    ['kick', 2, [['bandpass', 1800]]],
    ['snare', 2, [['highpass', 1300]]],
    [
      'hihat',
      0,
      [
        ['highpass', 5600],
        ['bandpass', 8600],
      ],
    ],
  ] as const)(
    'synthesizes the layered %s drum-kit voice',
    async (voice, toneCount, filters) => {
      await service.ensureRunning();
      const ctx = FakeAudioContext.instances[0];
      ctx.currentTime = 1;

      service.playDrumHit(1.1, voice, 4);

      expect(ctx.oscillators).toHaveLength(toneCount);
      expect(ctx.bufferSources).toHaveLength(voice === 'hihat' ? 2 : 1);
      expect(ctx.filters).toHaveLength(voice === 'hihat' ? 2 : 1);
      expect(ctx.filters.map((filter) => filter.type)).toEqual(
        filters.map(([type]) => type),
      );
      for (const [index, [, frequency]] of filters.entries()) {
        expect(ctx.filters[index].frequency.setValueAtTime).toHaveBeenCalledWith(
          frequency,
          1.1,
        );
      }
      // master + clip bus + one gain per layered tone + one gain per noise layer
      expect(ctx.gains).toHaveLength(toneCount + (voice === 'hihat' ? 4 : 3));
      for (const oscillator of ctx.oscillators) {
        expect(oscillator.start).toHaveBeenCalledWith(1.1);
        expect(oscillator.frequency.setValueAtTime).toHaveBeenCalled();
        expect(oscillator.frequency.exponentialRampToValueAtTime).toHaveBeenCalled();
      }
      for (const source of ctx.bufferSources) {
        expect(source.start).toHaveBeenCalledWith(1.1);
        expect(source.stop).toHaveBeenCalled();
      }
    },
  );

  it('keeps the cymbal layers prominent enough to be heard in the mix', async () => {
    await service.ensureRunning();
    const ctx = FakeAudioContext.instances[0];

    service.playDrumHit(1.1, 'hihat', 4);

    const peakGains = ctx.gains
      .slice(2)
      .map((layer) =>
        Math.max(
          ...layer.gain.exponentialRampToValueAtTime.mock.calls.map(([gain]) =>
            typeof gain === 'number' ? gain : 0,
          ),
        ),
      );
    expect(peakGains).toHaveLength(2);
    expect(peakGains[0]).toBeGreaterThanOrEqual(0.3);
    expect(peakGains[1]).toBeGreaterThanOrEqual(0.17);
  });

  it('cancels every layer of an outdated drum-kit hit', async () => {
    await service.ensureRunning();
    const ctx = FakeAudioContext.instances[0];
    ctx.currentTime = 1;

    service.playDrumHit(1.1, 'snare', 3);
    service.cancelPending(4);

    for (const oscillator of ctx.oscillators) {
      expect(oscillator.disconnect).toHaveBeenCalled();
    }
    expect(ctx.bufferSources[0].disconnect).toHaveBeenCalled();
    expect(ctx.gains[1].disconnect).toHaveBeenCalled(); // the hit's bus
  });

  it('drops only the queued clips when the grid is re-timed', async () => {
    await service.ensureRunning();
    const ctx = FakeAudioContext.instances[0];
    ctx.currentTime = 1;

    service.playClick(1.0, 'classic', 'main', 3); // already sounding
    service.playClick(1.5, 'classic', 'main', 3); // still queued
    const [sounding, queued] = ctx.gains.slice(1);

    service.cancelPendingAfter(4, 1.2);

    expect(sounding.disconnect).not.toHaveBeenCalled();
    expect(queued.disconnect).toHaveBeenCalled();
  });
});
