import { inject, Injectable, NgZone } from '@angular/core';

import { BehaviorSubject, Observable } from 'rxjs';

import { AudioRunState, MetronomeAudioService } from './metronome-audio.service';
import { MetronomeStorageService } from './metronome-storage.service';
import {
  ClickKind,
  ClickSoundId,
  DRUM_VOICES,
  DrumPattern,
  DrumVoice,
  GroupingPreset,
  MetronomeState,
  parseTimeSignature,
  SavedPattern,
  SubdivisionId,
  TimeSignature,
} from './metronome.models';
import {
  advanceStep,
  cloneDrumPattern,
  clampBpm,
  computeAccentBeats,
  defaultDrumPattern,
  defaultGrouping,
  defaultPattern,
  drumStepHasVoices,
  isValidSubdivision,
  lastDueStep,
  normalizeDrumPattern,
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
 * second, so the normal lookahead would run dry and the click would stutter.
 * Queueing eight seconds of clicks on the way out survives that, and playback
 * keeps going with the display off.
 */
const BACKGROUND_LOOKAHEAD_SEC = 8;

/**
 * How many steps to keep queued while the page is visible.
 *
 * The queue is the only protection against a busy main thread: clicks that
 * were already handed to the audio thread play on time even if a tick is
 * late. Four steps is one beat of sixteenths and a whole bar of quarters, so
 * ordinary jank costs nothing instead of a hole in the click.
 */
const LOOKAHEAD_STEPS = 4;

/** Absolute floor for the visible queue, so very fast steps still get slack (s). */
const MIN_LOOKAHEAD_SEC = 0.15;

/** Ceiling for the visible queue, so a tempo change is heard soon after (s). */
const MAX_LOOKAHEAD_SEC = 1.5;

/** Earliest a re-anchored click may be scheduled after "now" (s). */
const REANCHOR_LEAD_SEC = 0.05;

/**
 * Earliest a tempo-re-timed click may be scheduled after "now" (s).
 *
 * Much smaller than `REANCHOR_LEAD_SEC` because the queue is rebuilt and
 * scheduled in the same task: a click that is already less than a tick away
 * must still play there, or a tempo increase would skip a step.
 */
const RETIME_LEAD_SEC = 0.005;

/**
 * Smoothing applied to the measured output latency on every tick.
 *
 * `outputLatency` jumps by tens of milliseconds when the output route changes
 * (headphones, Bluetooth, another device); following it raw makes the
 * highlight wobble around a click that never moved.
 */
const LATENCY_SMOOTHING = 0.12;

/** Delay before the first click after a start, in seconds. */
const START_DELAY_SEC = 0.1;

/**
 * A next step this far in the past can no longer be scheduled cleanly.
 *
 * Scheduling it anyway would make Web Audio play it immediately, i.e. a late
 * click or a flam with the next one, so the timeline is re-anchored instead.
 */
const LATE_TOLERANCE_SEC = 0.02;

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
 * - a lightweight interval keeps a few steps queued (up to 1.5 s) on the Web
 *   Audio clock, which the browser guarantees sample-accurate playback of;
 *   a tempo edit re-times that queue from the last click already on its way to
 *   the speakers, so the new speed lands on the next click without moving the
 *   bar;
 * - the playhead is painted by one timer per step against the *audible* clock
 *   (`currentTime - outputLatency`), so the highlight lands with the click,
 *   and the latency reading is smoothed so a route change cannot make it
 *   wobble;
 * - a stall, a throttled period or an interrupted context (iOS) re-anchors
 *   the schedule *in place*: whole steps are skipped and the next click lands
 *   on the same grid, so the bar position survives the hiccup. Only a
 *   user-driven change (meter, subdivision, loaded pattern) restarts the bar.
 *
 * The transport also keeps the audio context honest: it never reports itself
 * as running when the context cannot be resumed, which is what used to leave
 * iOS stuck after a pause.
 */
@Injectable({ providedIn: 'root' })
export class MetronomeService {
  private readonly stateSubject: BehaviorSubject<MetronomeState>;
  private readonly patternSubject: BehaviorSubject<boolean[][]>;
  private readonly drumPatternSubject: BehaviorSubject<DrumPattern>;

  readonly state$: Observable<MetronomeState>;
  readonly pattern$: Observable<boolean[][]>;
  readonly drumPattern$: Observable<DrumPattern>;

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
  /** Smoothed latency between a scheduled click and the moment it is heard (s). */
  private visualLatencySec = 0;
  /**
   * The last step the listener actually heard.
   *
   * A tempo edit re-times the queue from here, so the new speed starts one
   * *new* step after the last click rather than after the last one that was
   * merely queued. Kept undefined whenever the schedule skipped steps (a
   * stall, a huge tempo jump): the position has moved on and the anchor would
   * be stale.
   */
  private lastHeard: VisualEvent | undefined;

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
  // Independent three-track drum pattern used while clickSound = drumkit.
  private drumPattern: DrumPattern = { kick: [], snare: [], hihat: [] };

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
    this.drumPattern = defaultDrumPattern(beatsPerBar, levelsPerBeat);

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
    this.drumPatternSubject = new BehaviorSubject<DrumPattern>(this.drumPattern);
    this.state$ = this.stateSubject.asObservable();
    this.pattern$ = this.patternSubject.asObservable();
    this.drumPattern$ = this.drumPatternSubject.asObservable();

    this.audio.setVolume(settings.volume);
    this.audio.subscribeState(this.onAudioStateChange);
  }

  getState(): MetronomeState {
    return this.stateSubject.value;
  }

  getPattern(): boolean[][] {
    return this.patternSubject.value;
  }

  getDrumPattern(): DrumPattern {
    return this.drumPattern;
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
    this.lastHeard = undefined;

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
    const next = clampBpm(bpm);
    if (next === this.getState().bpm) {
      return;
    }
    this.patchState({ bpm: next });
    this.persistSettings();
    if (this.getState().isRunning) {
      this.retimeTransport();
    }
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
    this.drumPattern = defaultDrumPattern(beatsPerBar, levelsPerBeat);
    this.drumPatternSubject.next(this.drumPattern);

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
      this.reanchorTransport(true);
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
    this.drumPattern = defaultDrumPattern(state.beatsPerBar, levelsPerBeat);
    this.drumPatternSubject.next(this.drumPattern);

    this.patchState({ subdivision, levelsPerBeat });
    this.persistSettings();

    if (state.isRunning) {
      this.reanchorTransport(true);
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
    const wasDrumKit = this.getState().clickSound === 'drumkit';
    this.patchState({ clickSound: sound });
    this.persistSettings();
    // Entering or leaving the drum sequencer changes the pattern language, so
    // start the bar cleanly instead of letting queued tonal clicks mix with it.
    if (wasDrumKit !== (sound === 'drumkit') && this.getState().isRunning) {
      this.reanchorTransport(true);
    }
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

  /** Toggles one instrument on one step; the other drum tracks are untouched. */
  toggleDrumCell(voice: DrumVoice, step: number): void {
    const row = this.drumPattern[voice];
    if (row?.[step] === undefined) {
      return;
    }
    this.drumPattern = {
      ...this.drumPattern,
      [voice]: row.map((cell, index) => (index === step ? !cell : cell)),
    };
    this.drumPatternSubject.next(this.drumPattern);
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
      drumPattern: cloneDrumPattern(this.drumPattern),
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
    this.drumPattern = pattern.drumPattern
      ? normalizeDrumPattern(pattern.drumPattern, beatsPerBar, levelsPerBeat)
      : defaultDrumPattern(beatsPerBar, levelsPerBeat);
    this.drumPatternSubject.next(this.drumPattern);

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
      this.reanchorTransport(true);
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
    this.lastHeard = undefined;
    this.nextNoteTime = this.audio.currentTime + START_DELAY_SEC;
    this.beatIndex = 0;
    this.levelIndex = 0;
    // Start from the current device reading, so the very first flash is in
    // sync; later changes are smoothed by `sampleVisualLatency`.
    this.visualLatencySec = this.audio.outputLatencySec;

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

    this.sampleVisualLatency();

    // Safety net for throttled timers: the per-step visual timer usually
    // paints first, but a 25 ms re-check keeps the playhead moving even if
    // that timer is delayed or dropped. Nothing to paint while hidden.
    if (!hidden) {
      this.flushVisuals(now - this.visualLatencySec);
    }
    this.watchClock(now);

    // Drift guard: after background throttling, a long main-thread stall or
    // an interrupted audio context, put the schedule back on the grid. The
    // bar position is preserved (whole steps are skipped), so this is a gap
    // in the click — never a restart or a burst of late clicks.
    if (this.nextNoteTime < now - LATE_TOLERANCE_SEC) {
      this.reanchorTransport();
      return;
    }

    // While the page is hidden (screen locked) the timers are throttled, so
    // queue clicks far ahead; while visible keep a few steps of cushion, and
    // cap it so a tempo change is heard soon after it is made.
    const horizon = hidden
      ? BACKGROUND_LOOKAHEAD_SEC
      : Math.min(
          MAX_LOOKAHEAD_SEC,
          Math.max(MIN_LOOKAHEAD_SEC, stepSec * LOOKAHEAD_STEPS),
        );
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

    if (st.clickSound === 'drumkit') {
      const step = this.beatIndex * st.levelsPerBeat + this.levelIndex;
      if (!drumStepHasVoices(this.drumPattern, step)) {
        return;
      }
      for (const voice of DRUM_VOICES) {
        if (this.drumPattern[voice][step]) {
          this.audio.playDrumHit(time, voice, this.generation);
        }
      }
      return;
    }

    const enabled = this.pattern[this.beatIndex]?.[this.levelIndex] ?? true;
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
    this.lastHeard = last;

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
   * Puts the schedule back on the grid after a stall, a throttled period or
   * an audio interruption.
   *
   * The transport keeps its *phase*: steps that passed while the loop was
   * away are skipped in whole steps, so the next click lands on the grid the
   * listener was already counting and the bar position (and therefore the
   * accents) does not move. The only exceptions are a user-driven change
   * (`restartBar`) and a clock that visibly restarted (context rebuilt), both
   * of which legitimately begin a new bar.
   */
  private reanchorTransport(restartBar = false): void {
    const st = this.getState();
    const stepSec = stepDurationSec(st.bpm, st.denominator, st.levelsPerBeat);
    const now = this.audio.currentTime;
    const validStep = Number.isFinite(stepSec) && stepSec > 0;

    this.generation++;
    // The click that is already sounding plays out; only queued ones go.
    this.audio.cancelPendingAfter(this.generation, now);
    this.visualQueue.length = 0;

    // A fresh AudioContext starts its clock at zero, so an anchor far ahead
    // of "now" (or not a number) can only mean the old clock is gone.
    const anchorGone =
      !Number.isFinite(this.nextNoteTime) ||
      !validStep ||
      this.nextNoteTime > now + Math.max(MAX_LOOKAHEAD_SEC, stepSec * 2);

    if (restartBar || anchorGone) {
      this.nextNoteTime = now + START_DELAY_SEC;
      this.beatIndex = 0;
      this.levelIndex = 0;
      this.lastHeard = undefined;
      this.patchState({ currentBeatIndex: 0, currentLevelIndex: 0 });
    } else if (this.nextNoteTime < now + REANCHOR_LEAD_SEC) {
      const ahead = Math.ceil((now + REANCHOR_LEAD_SEC - this.nextNoteTime) / stepSec);
      this.nextNoteTime += ahead * stepSec;
      this.advanceSteps(ahead, st.beatsPerBar, st.levelsPerBeat);
      // The position moved past the last heard step, so it can no longer
      // anchor a tempo edit.
      this.lastHeard = undefined;
    }

    this.clockValue = now;
    this.clockWall = performance.now();
    this.armVisualTimer();
  }

  /**
   * Re-times the queue when the tempo is edited during playback.
   *
   * Clicks already queued belong to the old step length, so they are dropped
   * (the one sounding plays out) and the next step is placed one *new* step
   * after the last click the listener heard. The new tempo is therefore
   * audible on the very next click, and the bar keeps its place.
   */
  private retimeTransport(): void {
    const st = this.getState();
    const stepSec = stepDurationSec(st.bpm, st.denominator, st.levelsPerBeat);
    if (!Number.isFinite(stepSec) || stepSec <= 0) {
      return;
    }

    const now = this.audio.currentTime;
    // Anchor on the last step that has started by now — including one that is
    // in flight to the speakers but not painted yet. Anchoring on the painted
    // step instead would place the next click a fragment of a step too early.
    const due = lastDueStep(this.visualQueue, now);
    const anchor = due >= 0 ? this.visualQueue[due] : this.lastHeard;
    if (!anchor) {
      // Nothing has been heard or scheduled yet: there is no phase to keep,
      // and the first steps are only a fraction of a beat away.
      return;
    }

    const next = advanceStep(
      anchor.beatIndex,
      anchor.levelIndex,
      st.beatsPerBar,
      st.levelsPerBeat,
    );
    let at = anchor.time + stepSec;

    this.generation++;
    this.audio.cancelPendingAfter(this.generation, now);
    this.visualQueue.length = 0;
    this.lastHeard = anchor;

    this.beatIndex = next.beatIndex;
    this.levelIndex = next.levelIndex;

    // A large tempo jump can put "one step after the heard click" in the past;
    // skip whole steps so the pattern position stays aligned.
    if (at < now + RETIME_LEAD_SEC) {
      const ahead = Math.ceil((now + RETIME_LEAD_SEC - at) / stepSec);
      at += ahead * stepSec;
      this.advanceSteps(ahead, st.beatsPerBar, st.levelsPerBeat);
      this.lastHeard = undefined;
    }

    this.nextNoteTime = at;
    // Fill the queue right away: waiting for the next tick would push a click
    // that is only a few milliseconds away into the past.
    this.tick();
    this.armVisualTimer();
  }

  /** Moves the schedule position forward by whole steps, wrapping at the bar. */
  private advanceSteps(
    count: number,
    beatsPerBar: number,
    levelsPerBeat: number,
  ): void {
    const stepsPerBar = beatsPerBar * levelsPerBeat;
    if (
      !Number.isInteger(count) ||
      count <= 0 ||
      !Number.isFinite(stepsPerBar) ||
      stepsPerBar <= 0
    ) {
      return;
    }
    const flat =
      (this.beatIndex * levelsPerBeat + this.levelIndex + count) % stepsPerBar;
    this.beatIndex = Math.floor(flat / levelsPerBeat);
    this.levelIndex = flat % levelsPerBeat;
  }

  /**
   * Follows the device output latency with a slow filter, so a route change
   * glides instead of teleporting the playhead away from the click.
   */
  private sampleVisualLatency(): void {
    const raw = this.audio.outputLatencySec;
    const target = Number.isFinite(raw) ? raw : 0;
    this.visualLatencySec += (target - this.visualLatencySec) * LATENCY_SMOOTHING;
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
    const heardNow = this.audio.currentTime - this.visualLatencySec;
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
    this.flushVisuals(this.audio.currentTime - this.visualLatencySec);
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
        this.reanchorTransport();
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
      // queued clips may have been dropped by the browser, so rebuild the
      // schedule — on the same grid, so the bar does not restart.
      this.reanchorTransport();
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

    // Rebuilding the timeline is only justified when the audio clock actually
    // stopped with the page. A hidden tab that kept playing is still perfectly
    // in phase, and re-anchoring it would cut a click and restart the bar for
    // no reason. `tick()` below catches up if the queue ran dry meanwhile.
    if (this.audio.state !== 'running') {
      void this.recoverAudio();
      return;
    }
    this.tick();
    this.armVisualTimer();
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
