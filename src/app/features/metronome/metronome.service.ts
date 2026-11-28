import { inject, Injectable, NgZone } from '@angular/core';

import { BehaviorSubject, Observable } from 'rxjs';

import { AudioRunState, MetronomeAudioService } from './metronome-audio.service';
import { MetronomeStorageService } from './metronome-storage.service';
import {
  ClickKind,
  ClickSoundId,
  GroupingPreset,
  MetronomeState,
  parseTimeSignature,
  SavedPattern,
  SubdivisionId,
  TimeSignature,
} from './metronome.models';
import {
  advanceStep,
  clampBpm,
  computeAccentBeats,
  defaultGrouping,
  defaultPattern,
  isValidSubdivision,
  lastDueStep,
  normalizePattern,
  stepDurationSec,
  uid,
} from './metronome.utils';

interface VisualEvent {
  time: number;
  beatIndex: number;
  levelIndex: number;
}

/** How often the scheduler wakes up (ms). */
const LOOKAHEAD_INTERVAL_MS = 25;

/** Longest a single visual timer may sleep before re-checking the clock (ms). */
const VISUAL_MAX_WAIT_MS = 250;

/** Re-check delay when no step is queued yet (ms). */
const VISUAL_FALLBACK_MS = 40;

/**
 * How far ahead to schedule while the page is hidden (screen locked).
 *
 * Background tabs get their timers throttled to roughly one wake-up per
 * second, so the normal 0.15–0.8 s lookahead would run dry and the click
 * would stutter. Queueing eight seconds of clicks on the way out survives
 * that, and playback keeps going with the display off.
 */
const BACKGROUND_LOOKAHEAD_SEC = 8;

/** Lookahead ceiling while visible, so tempo changes stay responsive (s). */
const MAX_LOOKAHEAD_SEC = 0.8;

/** Delay before the first click after a (re)start, in seconds. */
const START_DELAY_SEC = 0.1;

/** A tick this far behind the clock means the loop stalled. */
const LATE_TOLERANCE_SEC = 0.15;

/** Hard cap on the scheduling loop — a degenerate step must never spin. */
const MAX_STEPS_PER_TICK = 512;

/** Hard cap on queued visual events (a stalled frame loop may not flush). */
const MAX_VISUAL_EVENTS = 512;

/** If the audio clock stands still this long while playing, recover (ms). */
const CLOCK_STALL_MS = 1500;

/**
 * Orchestrates the metronome: state, pattern grid, scheduling loop,
 * stopwatch, wake lock and persistence.
 *
 * Timing is driven entirely by the Web Audio clock (`AudioContext.currentTime`):
 * - a lightweight interval keeps notes scheduled `lookahead` seconds ahead,
 *   which the browser guarantees sample-accurate playback of;
 * - the playhead is rendered from an animation-frame loop that compares the
 *   *audible* clock (`currentTime - outputLatency`) against the scheduled
 *   step times, so the highlight is painted when the click is heard, and it
 *   is re-derived from the clock every frame instead of accumulating;
 * - if the tab was throttled in the background, or the audio context was
 *   interrupted (iOS), the timeline is re-anchored and the visual queue is
 *   dropped, so the next click and the next highlight always agree.
 *
 * The transport also keeps the audio context honest: it never reports itself
 * as running when the context cannot be resumed, which is what used to leave
 * iOS stuck after a pause.
 */
@Injectable({ providedIn: 'root' })
export class MetronomeService {
  private readonly stateSubject: BehaviorSubject<MetronomeState>;
  private readonly patternSubject: BehaviorSubject<boolean[][]>;

  readonly state$: Observable<MetronomeState>;
  readonly pattern$: Observable<boolean[][]>;

  private readonly audio = inject(MetronomeAudioService);
  private readonly storage = inject(MetronomeStorageService);
  private readonly zone = inject(NgZone);

  // Scheduler
  private timer: number | undefined;
  private visualTimer: number | undefined;
  private nextNoteTime = 0;
  private beatIndex = 0;
  private levelIndex = 0;
  private generation = 0;
  private visualQueue: VisualEvent[] = [];

  // Transport lifecycle
  private starting = false;
  private startToken = 0;
  private recovering: Promise<void> | null = null;
  private visibilityAttached = false;

  // Audio-clock watchdog
  private clockValue = 0;
  private clockWall = 0;
  private clockRecoveries = 0;

  // Pattern grid: pattern[beat][level] — true means the step sounds.
  private pattern: boolean[][] = [];

  // Stopwatch
  private stopwatchTimer: number | undefined;
  private stopwatchStartedAt = 0;
  private stopwatchAccumulated = 0;

  // Wake lock (mobile: keep playing with the screen off)
  private wakeLock: WakeLockSentinel | undefined;

  constructor() {
    const settings = this.storage.loadSettings();
    const { beatsPerBar, denominator } = parseTimeSignature(settings.timeSignature);
    const levelsPerBeat = this.levelsPerBeatFor(settings.subdivision, denominator);

    this.pattern = defaultPattern(beatsPerBar, levelsPerBeat);

    this.stateSubject = new BehaviorSubject<MetronomeState>({
      isRunning: false,
      beatsPerBar,
      denominator,
      levelsPerBeat,
      accentBeats: computeAccentBeats(
        beatsPerBar,
        denominator,
        settings.groupingPreset,
      ),
      currentBeatIndex: 0,
      currentLevelIndex: 0,
      elapsedMs: 0,
      stopwatchRunning: false,
      ...settings,
    });
    this.patternSubject = new BehaviorSubject<boolean[][]>(this.pattern);
    this.state$ = this.stateSubject.asObservable();
    this.pattern$ = this.patternSubject.asObservable();

    this.audio.setVolume(settings.volume);
    this.audio.subscribeState(this.onAudioStateChange);
  }

  getState(): MetronomeState {
    return this.stateSubject.value;
  }

  getPattern(): boolean[][] {
    return this.patternSubject.value;
  }

  // ============================================================
  // Transport
  // ============================================================

  async start(): Promise<void> {
    if (this.getState().isRunning || this.starting) {
      return;
    }

    this.starting = true;
    const token = ++this.startToken;
    try {
      const ready = await this.audio.ensureRunning();
      // The user may have pressed stop while the context was resuming, and
      // the context may be unusable (iOS `interrupted`). Either way, do not
      // pretend to play: a stopped transport can be started again.
      if (!ready || token !== this.startToken || this.getState().isRunning) {
        return;
      }
      // Ask iOS to treat this as media playback, so the click keeps going when
      // the screen locks (and the ring/silent switch does not mute it).
      this.audio.setBackgroundPlayback(true);
      this.beginTransport();
    } catch {
      // Audio unavailable — leave the transport stopped so the play button
      // stays usable instead of reporting a running, silent metronome.
    } finally {
      this.starting = false;
    }
  }

  stop(): void {
    const wasRunning = this.getState().isRunning;
    this.startToken++;
    this.clearSchedulerTimer();
    this.clearVisualTimer();
    this.detachVisibilityRecovery();
    this.generation++;
    this.audio.cancelPending(this.generation);
    this.visualQueue.length = 0;

    if (wasRunning) {
      this.patchState({
        isRunning: false,
        currentBeatIndex: 0,
        currentLevelIndex: 0,
      });
    }
    this.releaseWakeLock();
    // A running AudioContext keeps the output unit powered even in silence;
    // releasing it is what makes an idle metronome page cheap on a phone.
    this.audio.suspend();
    // Drop the media-playback session too, so iOS does not keep a "now
    // playing" entry (or background audio rights) for a stopped metronome.
    this.audio.setBackgroundPlayback(false);
  }

  toggle(): void {
    if (this.getState().isRunning) {
      this.stop();
    } else {
      void this.start();
    }
  }

  // ============================================================
  // Settings (each persists to localStorage)
  // ============================================================

  setBpm(bpm: number): void {
    this.patchState({ bpm: clampBpm(bpm) });
    this.persistSettings();
  }

  setTimeSignature(signature: TimeSignature): void {
    const { beatsPerBar, denominator } = parseTimeSignature(signature);
    const subdivision = isValidSubdivision(this.getState().subdivision, denominator)
      ? this.getState().subdivision
      : denominator === 4
        ? 'quarter'
        : 'eighth';
    const levelsPerBeat = this.levelsPerBeatFor(subdivision, denominator);
    const groupingPreset = defaultGrouping(beatsPerBar, denominator);

    this.pattern = defaultPattern(beatsPerBar, levelsPerBeat);
    this.patternSubject.next(this.pattern);

    this.patchState({
      timeSignature: signature,
      beatsPerBar,
      denominator,
      subdivision,
      levelsPerBeat,
      groupingPreset,
      accentBeats: computeAccentBeats(beatsPerBar, denominator, groupingPreset),
    });
    this.persistSettings();

    if (this.getState().isRunning) {
      this.resyncTransport();
    }
  }

  setSubdivision(subdivision: SubdivisionId): void {
    const state = this.getState();
    if (!isValidSubdivision(subdivision, state.denominator)) {
      return;
    }

    const levelsPerBeat = this.levelsPerBeatFor(subdivision, state.denominator);
    this.pattern = defaultPattern(state.beatsPerBar, levelsPerBeat);
    this.patternSubject.next(this.pattern);

    this.patchState({ subdivision, levelsPerBeat });
    this.persistSettings();

    if (state.isRunning) {
      this.resyncTransport();
    }
  }

  setAccentFirstBeat(on: boolean): void {
    this.patchState({ accentFirstBeat: on });
    this.persistSettings();
  }

  setGrouping(preset: GroupingPreset): void {
    const { beatsPerBar, denominator } = this.getState();
    this.patchState({
      groupingPreset: preset,
      accentBeats: computeAccentBeats(beatsPerBar, denominator, preset),
    });
    this.persistSettings();
  }

  setClickSound(sound: ClickSoundId): void {
    this.patchState({ clickSound: sound });
    this.persistSettings();
  }

  setVolume(volume: number): void {
    const clamped = Math.min(1, Math.max(0, volume));
    this.audio.setVolume(clamped);
    this.patchState({ volume: clamped });
    this.persistSettings();
  }

  setKeepAwake(on: boolean): void {
    this.patchState({ keepAwake: on });
    this.persistSettings();
    if (on && this.getState().isRunning) {
      void this.requestWakeLock();
    } else {
      this.releaseWakeLock();
    }
  }

  // ============================================================
  // Pattern grid
  // ============================================================

  toggleCell(beat: number, level: number): void {
    if (this.pattern[beat]?.[level] === undefined) {
      return;
    }
    // Immutable update, then emit a copy: a signal watching the same array
    // reference would not notify, and Angular would only repaint on the next
    // unrelated tick.
    this.pattern = this.pattern.map((row, rowIndex) =>
      row.map((cell, levelIndex) =>
        rowIndex === beat && levelIndex === level ? !cell : cell,
      ),
    );
    this.patternSubject.next(this.pattern);
  }

  // ============================================================
  // Saved patterns
  // ============================================================

  listPatterns(): SavedPattern[] {
    return this.storage.listPatterns();
  }

  loadPattern(id: string): SavedPattern | null {
    return this.storage.loadPattern(id);
  }

  exportCurrentPattern(name: string): SavedPattern {
    const st = this.getState();
    return {
      id: uid(),
      name,
      updatedAt: Date.now(),
      bpm: st.bpm,
      timeSignature: st.timeSignature,
      subdivision: st.subdivision,
      accentFirstBeat: st.accentFirstBeat,
      groupingPreset: st.groupingPreset,
      clickSound: st.clickSound,
      pattern: this.pattern.map((row) => [...row]),
    };
  }

  savePattern(pattern: SavedPattern): void {
    this.storage.savePattern(pattern);
  }

  deletePattern(id: string): void {
    this.storage.deletePattern(id);
  }

  /** Applies a saved pattern; keeps the transport position if running. */
  applyPattern(pattern: SavedPattern): void {
    const wasRunning = this.getState().isRunning;
    const { beatsPerBar, denominator } = parseTimeSignature(pattern.timeSignature);
    // Defensive: a stored subdivision can never be invalid here, but never
    // let a bad value produce an empty grid.
    const subdivision = isValidSubdivision(pattern.subdivision, denominator)
      ? pattern.subdivision
      : denominator === 4
        ? 'quarter'
        : 'eighth';
    const levelsPerBeat = this.levelsPerBeatFor(subdivision, denominator);

    this.pattern = normalizePattern(pattern.pattern, beatsPerBar, levelsPerBeat);
    this.patternSubject.next(this.pattern);

    this.patchState({
      bpm: clampBpm(pattern.bpm),
      timeSignature: pattern.timeSignature,
      beatsPerBar,
      denominator,
      subdivision,
      levelsPerBeat,
      accentFirstBeat: pattern.accentFirstBeat,
      groupingPreset: pattern.groupingPreset,
      accentBeats: computeAccentBeats(beatsPerBar, denominator, pattern.groupingPreset),
      clickSound: pattern.clickSound,
    });
    this.persistSettings();

    if (wasRunning) {
      this.resyncTransport();
    }
  }

  // ============================================================
  // Stopwatch
  // ============================================================

  toggleStopwatch(): void {
    if (this.getState().stopwatchRunning) {
      this.pauseStopwatch();
    } else {
      this.startStopwatch();
    }
  }

  startStopwatch(): void {
    if (this.getState().stopwatchRunning) {
      return;
    }
    this.stopwatchStartedAt = performance.now();
    this.patchState({ stopwatchRunning: true });

    this.zone.runOutsideAngular(() => {
      this.stopwatchTimer = window.setInterval(() => {
        this.patchState({
          elapsedMs:
            this.stopwatchAccumulated + (performance.now() - this.stopwatchStartedAt),
        });
      }, 100);
    });
  }

  pauseStopwatch(): void {
    if (!this.getState().stopwatchRunning) {
      return;
    }
    this.stopwatchAccumulated += performance.now() - this.stopwatchStartedAt;
    this.clearStopwatchTimer();
    this.patchState({
      stopwatchRunning: false,
      elapsedMs: this.stopwatchAccumulated,
    });
  }

  resetStopwatch(): void {
    this.clearStopwatchTimer();
    this.stopwatchAccumulated = 0;
    this.stopwatchStartedAt = 0;
    this.patchState({ stopwatchRunning: false, elapsedMs: 0 });
  }

  // ============================================================
  // Lifecycle — called by the component when the page is left
  // ============================================================

  shutdown(): void {
    this.stop();
    this.resetStopwatch();
    this.releaseWakeLock();
    this.detachVisibilityRecovery();
    void this.audio.close();
  }

  // ============================================================
  // Scheduler internals
  // ============================================================

  private beginTransport(): void {
    this.generation++;
    this.audio.cancelPending(this.generation);
    this.visualQueue.length = 0;
    this.nextNoteTime = this.audio.currentTime + START_DELAY_SEC;
    this.beatIndex = 0;
    this.levelIndex = 0;

    this.patchState({
      isRunning: true,
      currentBeatIndex: 0,
      currentLevelIndex: 0,
    });

    this.attachVisibilityRecovery();
    this.clockValue = this.audio.currentTime;
    this.clockWall = performance.now();
    this.zone.runOutsideAngular(() => {
      this.clearSchedulerTimer();
      this.timer = window.setInterval(() => this.tick(), LOOKAHEAD_INTERVAL_MS);
      this.armVisualTimer();
    });

    if (this.getState().keepAwake) {
      void this.requestWakeLock();
    }
  }

  private tick(): void {
    const st = this.getState();
    if (!st.isRunning) {
      return;
    }

    const now = this.audio.currentTime;
    const stepSec = stepDurationSec(st.bpm, st.denominator, st.levelsPerBeat);
    const hidden = document.visibilityState === 'hidden';

    // Defensive: a degenerate step (0 / NaN) would spin the while-loop and
    // freeze the tab. There is no valid transport without a positive step.
    if (!Number.isFinite(stepSec) || stepSec <= 0) {
      this.stop();
      return;
    }

    // Safety net for throttled timers: the per-step visual timer usually
    // paints first, but a 25 ms re-check keeps the playhead moving even if
    // that timer is delayed or dropped. Nothing to paint while hidden.
    if (!hidden) {
      this.flushVisuals(now - this.audio.outputLatencySec);
    }
    this.watchClock(now);

    // Drift guard: after background throttling, a long main-thread stall or
    // an interrupted audio context, rebuild the timeline from "now" instead
    // of bursting every missed click at once.
    if (this.nextNoteTime < now - LATE_TOLERANCE_SEC) {
      this.resyncTransport();
      return;
    }

    // While the page is hidden (screen locked) the timers are throttled, so
    // queue clicks far ahead; while visible keep the lookahead short so a
    // tempo change is heard almost immediately.
    const horizon = hidden
      ? BACKGROUND_LOOKAHEAD_SEC
      : Math.min(MAX_LOOKAHEAD_SEC, Math.max(0.15, stepSec * 2.5));
    let scheduled = 0;
    while (this.nextNoteTime < now + horizon && scheduled < MAX_STEPS_PER_TICK) {
      this.scheduleStep(this.nextNoteTime);
      const next = advanceStep(
        this.beatIndex,
        this.levelIndex,
        st.beatsPerBar,
        st.levelsPerBeat,
      );
      this.beatIndex = next.beatIndex;
      this.levelIndex = next.levelIndex;
      this.nextNoteTime += stepSec;
      scheduled++;
    }
  }

  private scheduleStep(time: number): void {
    const st = this.getState();
    const enabled = this.pattern[this.beatIndex]?.[this.levelIndex] ?? true;

    // Visual event is queued regardless of audibility so the highlight
    // always matches the clock.
    this.visualQueue.push({
      time,
      beatIndex: this.beatIndex,
      levelIndex: this.levelIndex,
    });
    if (this.visualQueue.length > MAX_VISUAL_EVENTS) {
      this.visualQueue.splice(0, this.visualQueue.length - MAX_VISUAL_EVENTS);
    }

    if (!enabled) {
      return;
    }
    this.audio.playClick(
      time,
      st.clickSound,
      this.clickKindFor(this.beatIndex, this.levelIndex, st),
      this.generation,
    );
  }

  /**
   * Advances the highlight to the last step that has been *heard* by now.
   * `heardAt` already includes the output latency, so the flash lands with
   * the click rather than with the moment it was buffered.
   */
  private flushVisuals(heardAt: number): void {
    const index = lastDueStep(this.visualQueue, heardAt);
    if (index < 0) {
      return;
    }
    const last = this.visualQueue[index];
    this.visualQueue.splice(0, index + 1);

    const st = this.getState();
    if (
      st.currentBeatIndex === last.beatIndex &&
      st.currentLevelIndex === last.levelIndex
    ) {
      return;
    }
    this.patchState({
      currentBeatIndex: last.beatIndex,
      currentLevelIndex: last.levelIndex,
    });
  }

  private clickKindFor(beat: number, level: number, st: MetronomeState): ClickKind {
    if (level !== 0) {
      return 'sub';
    }
    if (!st.accentFirstBeat) {
      return 'main';
    }
    if (beat === 0) {
      return 'downbeat';
    }
    return st.accentBeats.includes(beat) ? 'accent' : 'main';
  }

  /**
   * Rebuilds the transport from "now": cancels audio that was scheduled on
   * the old timeline, drops the visual queue and restarts the bar. Used for
   * settings changes, stalls, visibility changes and audio recovery, so the
   * clicks and the highlight always share one timeline.
   */
  private resyncTransport(): void {
    this.generation++;
    this.audio.cancelPending(this.generation);
    this.visualQueue.length = 0;
    this.nextNoteTime = this.audio.currentTime + START_DELAY_SEC;
    this.beatIndex = 0;
    this.levelIndex = 0;
    this.clockValue = this.audio.currentTime;
    this.clockWall = performance.now();
    this.patchState({ currentBeatIndex: 0, currentLevelIndex: 0 });
    this.armVisualTimer();
  }

  // ------------------------------------------------------------
  // Visual playhead (one timer per step)
  // ------------------------------------------------------------

  /**
   * Sleeps until the next step is expected to be *heard*, then lights it up.
   *
   * This is a single `setTimeout` per step rather than an animation-frame
   * loop: a 60–120 Hz rAF callback keeps the whole rendering pipeline awake
   * every frame and is a serious battery cost on a phone, while the step
   * timer only wakes up when something actually changes. Because the delay
   * is derived from the audio clock each time, a late timer cannot make the
   * playhead drift — it lands on the current step, not the missed ones.
   */
  private armVisualTimer(): void {
    if (this.visualTimer !== undefined || !this.getState().isRunning) {
      return;
    }
    // Nothing is on screen while the page is hidden (screen locked), so do not
    // wake the main thread to paint a highlight nobody can see.
    if (document.visibilityState === 'hidden') {
      return;
    }
    const heardNow = this.audio.currentTime - this.audio.outputLatencySec;
    const next = this.visualQueue[0];
    const delayMs = next ? (next.time - heardNow) * 1000 : VISUAL_FALLBACK_MS;
    this.visualTimer = window.setTimeout(
      this.onVisualTick,
      Math.min(VISUAL_MAX_WAIT_MS, Math.max(1, delayMs)),
    );
  }

  private readonly onVisualTick = (): void => {
    this.visualTimer = undefined;
    if (!this.getState().isRunning) {
      return;
    }
    this.flushVisuals(this.audio.currentTime - this.audio.outputLatencySec);
    this.armVisualTimer();
  };

  private clearVisualTimer(): void {
    if (this.visualTimer !== undefined) {
      window.clearTimeout(this.visualTimer);
      this.visualTimer = undefined;
    }
  }

  /**
   * iOS Safari can leave `currentTime` frozen after an audio interruption:
   * the transport looks alive but nothing is heard and the highlight stops.
   * Recover the context (or stop honestly) instead of hanging.
   */
  private watchClock(now: number): void {
    if (now > this.clockValue) {
      this.clockValue = now;
      this.clockWall = performance.now();
      this.clockRecoveries = 0;
      return;
    }
    if (performance.now() - this.clockWall < CLOCK_STALL_MS) {
      return;
    }
    this.clockWall = performance.now();
    if (this.clockRecoveries >= 2) {
      // Still frozen after two recovery attempts: there is no audio to keep
      // time with, so stop instead of showing a running, silent metronome.
      this.stop();
      return;
    }
    this.clockRecoveries++;
    void this.recoverAudio();
  }

  // ------------------------------------------------------------
  // Audio recovery
  // ------------------------------------------------------------

  private async recoverAudio(): Promise<void> {
    if (this.recovering) {
      return this.recovering;
    }
    this.recovering = (async () => {
      const ready = await this.audio.ensureRunning();
      if (!this.getState().isRunning) {
        return;
      }
      if (ready) {
        this.resyncTransport();
      } else {
        this.stop();
      }
    })();
    try {
      await this.recovering;
    } finally {
      this.recovering = null;
    }
  }

  private readonly onAudioStateChange = (state: AudioRunState): void => {
    if (!this.getState().isRunning) {
      return;
    }
    if (state === 'closed') {
      this.stop();
      return;
    }
    if (state === 'running') {
      // Back from an interruption (phone call, screen lock, route change):
      // the audio clock and the playhead may have drifted apart.
      this.resyncTransport();
      return;
    }
    // suspended / interrupted while playing — try to get audio back.
    void this.recoverAudio();
  };

  private readonly onVisibilityChange = (): void => {
    if (!this.getState().isRunning) {
      return;
    }

    if (document.visibilityState === 'hidden') {
      // Screen locking or switching apps: timers are about to be throttled.
      // Queue several seconds of clicks now, and stop painting — the page is
      // not visible, so the highlight would only cost battery.
      this.clearVisualTimer();
      this.tick();
      return;
    }

    if (this.getState().keepAwake) {
      void this.requestWakeLock();
    }
    // Timers were throttled while hidden; the audio timeline and the visual
    // playhead cannot be trusted until they are rebuilt from one clock.
    void this.recoverAudio();
  };

  private attachVisibilityRecovery(): void {
    if (this.visibilityAttached) {
      return;
    }
    document.addEventListener('visibilitychange', this.onVisibilityChange);
    this.visibilityAttached = true;
  }

  private detachVisibilityRecovery(): void {
    if (!this.visibilityAttached) {
      return;
    }
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    this.visibilityAttached = false;
  }

  private levelsPerBeatFor(subdivision: SubdivisionId, denominator: 4 | 8): number {
    switch (subdivision) {
      case 'quarter':
        return denominator === 4 ? 1 : 0;
      case 'eighth':
        return denominator === 4 ? 2 : 1;
      case 'triplet':
        return denominator === 4 ? 3 : 0;
      case 'sixteenth':
        return denominator === 4 ? 4 : 2;
    }
  }

  private patchState(patch: Partial<MetronomeState>): void {
    this.stateSubject.next({ ...this.stateSubject.value, ...patch });
  }

  private persistSettings(): void {
    const st = this.getState();
    this.storage.saveSettings({
      bpm: st.bpm,
      timeSignature: st.timeSignature,
      subdivision: st.subdivision,
      accentFirstBeat: st.accentFirstBeat,
      groupingPreset: st.groupingPreset,
      clickSound: st.clickSound,
      volume: st.volume,
      keepAwake: st.keepAwake,
    });
  }

  private clearSchedulerTimer(): void {
    if (this.timer !== undefined) {
      window.clearInterval(this.timer);
      this.timer = undefined;
    }
  }

  private clearStopwatchTimer(): void {
    if (this.stopwatchTimer !== undefined) {
      window.clearInterval(this.stopwatchTimer);
      this.stopwatchTimer = undefined;
    }
  }

  // ============================================================
  // Wake lock (mobile keep-awake)
  // ============================================================

  private async requestWakeLock(): Promise<void> {
    try {
      this.wakeLock = await navigator.wakeLock?.request('screen');
      this.wakeLock?.addEventListener('release', () => {
        this.wakeLock = undefined;
      });
    } catch {
      // Not supported or permission denied — the metronome keeps working.
      this.wakeLock = undefined;
    }
  }

  private releaseWakeLock(): void {
    void this.wakeLock?.release().catch(() => undefined);
    this.wakeLock = undefined;
  }
}
