import { Injectable } from '@angular/core';

import { ClickKind, ClickSoundId } from './metronome.models';

interface ClickSpec {
  /** Oscillator frequency in Hz. */
  freq: number;
  type: OscillatorType;
  gain: number;
  durationMs: number;
}

interface SoundProfile {
  downbeat: ClickSpec;
  accent: ClickSpec;
  main: ClickSpec;
  sub: ClickSpec;
}

/**
 * Synthesized click profiles. Accent hierarchy is always audible:
 * downbeat > group accent > normal beat > subdivision.
 */
const SOUND_PROFILES: Record<ClickSoundId, SoundProfile> = {
  classic: {
    downbeat: { freq: 1900, type: 'square', gain: 0.95, durationMs: 30 },
    accent: { freq: 1450, type: 'square', gain: 0.8, durationMs: 24 },
    main: { freq: 980, type: 'square', gain: 0.62, durationMs: 20 },
    sub: { freq: 660, type: 'triangle', gain: 0.34, durationMs: 12 },
  },
  wood: {
    downbeat: { freq: 1150, type: 'sine', gain: 0.95, durationMs: 26 },
    accent: { freq: 950, type: 'sine', gain: 0.78, durationMs: 22 },
    main: { freq: 820, type: 'sine', gain: 0.62, durationMs: 18 },
    sub: { freq: 640, type: 'sine', gain: 0.34, durationMs: 10 },
  },
  beep: {
    downbeat: { freq: 1568, type: 'sine', gain: 0.9, durationMs: 45 },
    accent: { freq: 1318, type: 'sine', gain: 0.7, durationMs: 38 },
    main: { freq: 1046, type: 'sine', gain: 0.5, durationMs: 32 },
    sub: { freq: 784, type: 'sine', gain: 0.3, durationMs: 18 },
  },
  pulse: {
    downbeat: { freq: 880, type: 'square', gain: 0.85, durationMs: 24 },
    accent: { freq: 740, type: 'square', gain: 0.68, durationMs: 20 },
    main: { freq: 600, type: 'square', gain: 0.52, durationMs: 16 },
    sub: { freq: 440, type: 'square', gain: 0.28, durationMs: 10 },
  },
};

/**
 * The non-standard state iOS Safari uses while another app or the system
 * owns the audio session. `resume()` cannot leave it.
 */
export type AudioRunState = AudioContextState | 'interrupted';

/**
 * How long the context may take to leave a suspended/interrupted state
 * before it is torn down and rebuilt. iOS Safari is known to leave
 * `resume()` pending forever after a system audio takeover.
 */
const RESUME_TIMEOUT_MS = 700;

/** Largest visual latency compensation accepted, in seconds. */
const MAX_LATENCY_SEC = 0.35;

/**
 * The `navigator.audioSession` API (Safari 16.4+) lets a page declare that it
 * is playing media rather than incidental UI sound. With `playback`, iOS keeps
 * the audio running when the screen locks or the app goes to the background —
 * and bypasses the ring/silent switch, which is what a practice metronome
 * needs.
 */
interface AudioSessionLike {
  type: 'auto' | 'playback' | 'ambient' | 'transient' | 'transient-solo';
}

interface NavigatorWithAudioSession extends Navigator {
  audioSession?: AudioSessionLike;
}

/** Coerces a browser latency reading into a safe compensation value. */
export function safeLatencySec(value: number | null | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return 0;
  }
  return Math.min(MAX_LATENCY_SEC, Math.max(0, value));
}

/** A clip currently scheduled on the Web Audio clock. */
interface PendingClip {
  generation: number;
  /** Audio-clock time the clip starts at. */
  time: number;
  sources: AudioScheduledSourceNode[];
  gainNode: GainNode;
  osc?: OscillatorNode;
  noiseSrc?: AudioBufferSourceNode;
  noiseGain?: GainNode;
}

/**
 * Owns the AudioContext and all click synthesis.
 *
 * Every clip belongs to a transport "generation". Stopping the transport
 * bumps the generation and hard-stops every pending clip of older
 * generations, so rapid start/stop and tempo changes can never produce
 * overlapping or ghost clicks.
 *
 * Context lifecycle is defensive on purpose: mobile Safari can suspend the
 * context, put it into a non-standard `interrupted` state, or leave
 * `resume()` pending forever. `ensureRunning()` therefore never hangs — it
 * times out, rebuilds the context and reports whether audio is actually
 * usable, so the transport can stay honest instead of pretending to play.
 */
@Injectable({ providedIn: 'root' })
export class MetronomeAudioService {
  private ctx: AudioContext | undefined;
  private master: GainNode | undefined;
  private noiseBuffer: AudioBuffer | undefined;
  private readonly pending = new Set<PendingClip>();
  private readonly stateListeners = new Set<(state: AudioRunState) => void>();
  private masterVolume = 1;

  /**
   * Makes sure the context exists and is running. Resolves `false` when the
   * browser will not give us audio (blocked, out of contexts, or a context
   * stuck in `interrupted`); it never rejects and never hangs.
   *
   * Context creation and `resume()` are called synchronously from the caller's
   * task whenever possible, because iOS only unlocks audio inside a user
   * gesture — which is exactly the "pause, then play" tap.
   */
  async ensureRunning(): Promise<boolean> {
    if (!this.ctx || this.isClosed(this.ctx)) {
      this.createContext();
    }
    if (!this.ctx) {
      return false;
    }

    if ((this.ctx.state as string) === 'interrupted') {
      // `resume()` can never leave this state, and waiting for a timeout
      // would spend the gesture: swap the context right away.
      this.replaceContext();
    }

    if (this.ctx && (await this.resume(this.ctx))) {
      return true;
    }

    // Still not running (a `resume()` that never settled). A fresh context
    // is the only way back; the gesture may have expired by now, in which
    // case the transport simply stays stopped and the next tap retries.
    this.replaceContext();
    return this.ctx ? this.resume(this.ctx) : false;
  }

  /** Current position on the audio clock (seconds). */
  get currentTime(): number {
    return this.ctx?.currentTime ?? 0;
  }

  /** Current context state, including Safari's `interrupted`. */
  get state(): AudioRunState {
    return (this.ctx?.state ?? 'closed') as AudioRunState;
  }

  /**
   * How far the sound trails the audio clock (seconds).
   *
   * A click scheduled at `t` is *heard* at `t + outputLatency`, so the
   * visual playhead must wait for that too; otherwise the highlight leads
   * the click (by 20–150 ms on phones, more over Bluetooth).
   */
  get outputLatencySec(): number {
    const ctx = this.ctx;
    if (!ctx) {
      return 0;
    }
    return safeLatencySec(ctx.outputLatency ?? ctx.baseLatency);
  }

  /** Notified whenever the underlying context changes state. */
  subscribeState(listener: (state: AudioRunState) => void): () => void {
    this.stateListeners.add(listener);
    return () => {
      this.stateListeners.delete(listener);
    };
  }

  /** Smoothed master volume (0..1). Applies to future contexts too. */
  setVolume(volume: number): void {
    this.masterVolume = Math.min(1, Math.max(0, volume));
    if (!this.ctx || !this.master || this.isClosed(this.ctx)) {
      return;
    }
    this.master.gain.setTargetAtTime(this.masterVolume, this.ctx.currentTime, 0.02);
  }

  /** Schedules one click at an absolute audio-clock time. */
  playClick(
    time: number,
    sound: ClickSoundId,
    kind: ClickKind,
    generation: number,
  ): void {
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx || !master || this.isClosed(ctx)) {
      return;
    }

    const spec = SOUND_PROFILES[sound][kind];
    const clip: PendingClip = {
      generation,
      time,
      sources: [],
      gainNode: ctx.createGain(),
    };

    const { gainNode } = clip;
    const attack = Math.min(0.004, spec.durationMs / 4000);
    const peakAt = time + attack;
    const endAt = time + spec.durationMs / 1000;

    gainNode.gain.setValueAtTime(0.0001, time);
    gainNode.gain.exponentialRampToValueAtTime(spec.gain, peakAt);
    gainNode.gain.exponentialRampToValueAtTime(0.0001, endAt);
    gainNode.connect(master);

    try {
      if (sound === 'wood') {
        // Woodblock = quick downward-pitched sine body + a short noise burst.
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(spec.freq * 1.4, time);
        osc.frequency.exponentialRampToValueAtTime(spec.freq * 0.62, endAt);
        osc.connect(gainNode);
        osc.start(time);
        osc.stop(endAt + 0.01);
        clip.osc = osc;
        clip.sources.push(osc);

        const noiseSrc = ctx.createBufferSource();
        noiseSrc.buffer = this.getNoiseBuffer(ctx);
        const bandpass = ctx.createBiquadFilter();
        bandpass.type = 'bandpass';
        bandpass.frequency.value = 2200;
        bandpass.Q.value = 1.2;
        const noiseGain = ctx.createGain();
        noiseGain.gain.setValueAtTime(0.0001, time);
        noiseGain.gain.exponentialRampToValueAtTime(spec.gain * 0.5, peakAt);
        noiseGain.gain.exponentialRampToValueAtTime(
          0.0001,
          time + Math.min(0.02, spec.durationMs / 2000),
        );
        noiseSrc.connect(bandpass);
        bandpass.connect(noiseGain);
        noiseGain.connect(gainNode);
        noiseSrc.start(time);
        noiseSrc.stop(time + 0.05);
        clip.noiseSrc = noiseSrc;
        clip.noiseGain = noiseGain;
        clip.sources.push(noiseSrc);
      } else {
        const osc = ctx.createOscillator();
        osc.type = spec.type;
        osc.frequency.setValueAtTime(spec.freq, time);
        osc.connect(gainNode);
        osc.start(time);
        osc.stop(endAt + 0.01);
        clip.osc = osc;
        clip.sources.push(osc);
      }
    } catch {
      // A context that died between the guard and here: drop the clip.
      this.disposeClip(clip);
      return;
    }

    this.pending.add(clip);

    // Self-cleanup once the clip has finished naturally.
    const cleanup = (): void => {
      this.disposeClip(clip);
      this.pending.delete(clip);
    };
    const longest = clip.sources.at(-1);
    longest?.addEventListener('ended', cleanup);
  }

  /**
   * Immediately silences every pending clip that does not belong to the
   * current generation. Prevents note overlap on stop / re-start /
   * meter changes.
   */
  cancelPending(generation: number): void {
    for (const clip of [...this.pending]) {
      if (clip.generation !== generation) {
        this.disposeClip(clip);
        this.pending.delete(clip);
      }
    }
  }

  /**
   * Silences clips of older generations that have **not started yet**, leaving
   * the one already sounding alone.
   *
   * This is what a tempo change needs: the queued clicks belong to the old
   * step length and must go, but the click the listener can already hear has
   * to play out, or dragging the tempo slider turns the click into a stutter
   * of cut-off blips.
   */
  cancelPendingAfter(generation: number, fromTime: number): void {
    for (const clip of [...this.pending]) {
      if (clip.generation !== generation && clip.time > fromTime) {
        this.disposeClip(clip);
        this.pending.delete(clip);
      }
    }
  }

  /**
   * Declares the page as media playback while the transport runs.
   *
   * Without this, Safari suspends Web Audio as soon as the screen locks, so a
   * metronome would force the display to stay awake (the single largest
   * battery cost on a phone). Reverting to `auto` on stop also keeps a ghost
   * "now playing" entry out of the iOS lock screen and Control Centre.
   *
   * No-op where the API does not exist (Safari < 16.4, other browsers).
   */
  setBackgroundPlayback(on: boolean): void {
    try {
      const session = (navigator as NavigatorWithAudioSession).audioSession;
      if (!session) {
        return;
      }
      session.type = on ? 'playback' : 'auto';
    } catch {
      // Older Safari, or a context where the session is not writable.
    }
  }

  /**
   * Releases the audio hardware while the transport is stopped.
   *
   * A running context keeps the output unit powered even when it is silent,
   * which is a real battery cost on a phone. The next play tap resumes it.
   */
  suspend(): void {
    const ctx = this.ctx;
    if (!ctx || this.isClosed(ctx) || !this.isRunning(ctx)) {
      return;
    }
    void this.settle(() => ctx.suspend());
  }

  /** Stops and releases the AudioContext (e.g. page navigation). */
  async close(): Promise<void> {
    this.disposeAll();
    const ctx = this.ctx;
    this.ctx = undefined;
    this.master = undefined;
    this.noiseBuffer = undefined;
    if (!ctx) {
      return;
    }
    ctx.removeEventListener('statechange', this.handleStateChange);
    if (!this.isClosed(ctx)) {
      await this.settle(() => ctx.close());
    }
  }

  // ------------------------------------------------------------
  // Context lifecycle
  // ------------------------------------------------------------

  private createContext(): void {
    const Ctor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!Ctor) {
      return;
    }
    try {
      const ctx = new Ctor();
      const master = ctx.createGain();
      master.gain.value = this.masterVolume;
      master.connect(ctx.destination);
      ctx.addEventListener('statechange', this.handleStateChange);
      this.ctx = ctx;
      this.master = master;
    } catch {
      // Out of contexts or audio disabled entirely.
      this.ctx = undefined;
      this.master = undefined;
    }
  }

  /**
   * Replaces a wedged context with a fresh, resumable one. The new context is
   * created synchronously so a caller inside a tap gesture can still
   * `resume()` it; the old one is closed in the background.
   */
  private replaceContext(): void {
    const old = this.ctx;
    this.disposeAll();
    this.ctx = undefined;
    this.master = undefined;
    this.noiseBuffer = undefined;
    this.createContext();
    if (!old) {
      return;
    }
    old.removeEventListener('statechange', this.handleStateChange);
    if (!this.isClosed(old)) {
      void this.settle(() => old.close());
    }
  }

  private async resume(ctx: AudioContext): Promise<boolean> {
    if (this.isRunning(ctx)) {
      return true;
    }
    let timer: number | undefined;
    try {
      await Promise.race([
        ctx.resume(),
        new Promise<void>((resolve) => {
          timer = window.setTimeout(resolve, RESUME_TIMEOUT_MS);
        }),
      ]);
    } catch {
      // NotAllowedError / InvalidStateError — treated as "not running".
    } finally {
      if (timer !== undefined) {
        window.clearTimeout(timer);
      }
    }
    // Re-read: the state changes asynchronously, after the early return above.
    return this.isRunning(ctx);
  }

  private isRunning(ctx: AudioContext): boolean {
    return (ctx.state as string) === 'running';
  }

  /** Runs a possibly-hanging close without ever blocking the caller. */
  private async settle(action: () => Promise<unknown>): Promise<void> {
    let timer: number | undefined;
    try {
      await Promise.race([
        Promise.resolve()
          .then(action)
          .then(
            () => undefined,
            () => undefined,
          ),
        new Promise<void>((resolve) => {
          timer = window.setTimeout(resolve, RESUME_TIMEOUT_MS);
        }),
      ]);
    } finally {
      if (timer !== undefined) {
        window.clearTimeout(timer);
      }
    }
  }

  private isClosed(ctx: AudioContext): boolean {
    return (ctx.state as string) === 'closed';
  }

  private readonly handleStateChange = (): void => {
    const state = this.state;
    for (const listener of [...this.stateListeners]) {
      listener(state);
    }
  };

  private disposeAll(): void {
    for (const clip of [...this.pending]) {
      this.disposeClip(clip);
      this.pending.delete(clip);
    }
  }

  private disposeClip(clip: PendingClip): void {
    for (const source of clip.sources) {
      source.onended = null;
      try {
        source.stop();
      } catch {
        // Already stopped — nothing to do.
      }
      try {
        source.disconnect();
      } catch {
        // Already disconnected.
      }
    }
    clip.gainNode.disconnect();
  }

  /** Lazily created white-noise buffer shared by all woodblock clicks. */
  private getNoiseBuffer(ctx: AudioContext): AudioBuffer {
    if (!this.noiseBuffer) {
      const length = Math.floor(ctx.sampleRate * 0.1);
      this.noiseBuffer = ctx.createBuffer(1, length, ctx.sampleRate);
      const data = this.noiseBuffer.getChannelData(0);
      for (let i = 0; i < length; i++) {
        data[i] = Math.random() * 2 - 1;
      }
    }
    return this.noiseBuffer;
  }
}
