# Metronome — Verification Checklist

How to verify the metronome against the acceptance criteria defined for
this release. Run the app with `npm start` and open `/metronome`.

## Automated verification (already run in CI-style checks)

| Check                                   | Result                                  |
| --------------------------------------- | --------------------------------------- |
| 120 BPM, 4/4, 16ths — scheduler probe     | clicks on the 125 ms grid; no accumulation over a 3-minute run |
| Highlight vs click (Chromium, 5 min)      | highlight lands at `scheduled time + outputLatency`: p50 +41 ms with 40 ms latency, +59 ms (one frame) after a 1.8 s main-thread stall, **no growth over the run** |
| iOS-style wedged AudioContext             | `resume()` that never settles → context rebuilt, playing again in ~0.8 s; non-standard `interrupted` state → rebuilt in ~0.2 s; no reload needed |
| Power (Chromium, 390×844, software raster) | playing main-thread task time **~21 % → ~3 % of a core**; no animation-frame loop (one timer per step), one CSS animation and it animates `transform`/`opacity` only; AudioContext suspended while stopped |
| Background playback (Chromium, visibility simulated) | `navigator.audioSession.type` `auto` → `playback` while playing → `auto` on stop; hiding the page queues **7.7 s** of clicks and produces **0 repaints**; a return with the clock still running touches no scheduled audio, and a return after a real stop re-anchors in place |
| Rapid start/stop ×10, BPM 20↔300 swings, 6 signature changes while playing | no page errors, state consistent |
| 40 structural UI checks (shell, grid, modals, keyboard, a11y, mobile overflow) | all passed |
| 13 theme checks (light/dark unification, persistence, auto mode, post-switch playback) | all passed |
| `npm run build` / `lint` / `test` / `format:check` | all green (503 unit tests) |

Screenshots are committed under `docs/screenshots/`
(`01-home-desktop.png` … `10-home-dark.png`).

## 8. Color series (theme) checks

- [ ] Default (light) series: the metronome page background, cards,
      text, buttons and borders share the exact same tone as the rest
      of the site — no dark navy panel remains.
- [ ] Header theme switcher: Light / Dark / Auto buttons reflect the
      current series; pressing one restyles every page instantly.
- [ ] Dark series: all pages (home, IP, tools, metronome) switch
      together; no leftover hardcoded light or orange elements.
- [ ] Reload keeps the chosen series (stored in `localStorage`); a hard
      refresh shows no light flash before paint.
- [ ] Auto follows the OS preference and reacts to changes.
- [ ] Metronome playback, tap tempo, modals and stopwatch behave
      identically in both series.

## 1. Timing accuracy (P0)

- [ ] Set **120 BPM, 4/4, sixteenth subdivision** and start.
- [ ] Run continuously for **5 minutes**.
- [ ] **Expected:** no perceivable drift or unsteadiness. Each beat lands
      evenly; the LED / grid highlight stays in sync with the click, and the
      offset does not grow over the five minutes.
- [ ] Compare against an external reference (phone metronome / watch) if
      available: within the 5 minutes there should be no audible flam.
- [ ] Listen on the device speaker **and** on Bluetooth / wired headphones:
      the highlight should coincide with the click, not lead it (the page
      compensates for reported output latency).
- [ ] Block the main thread (open a heavy tab / run a long task) for ~2 s
      while playing: playback continues, the next click lands on the same
      grid (the missed time is skipped in whole steps, no flam) and the
      highlight is back in sync — no need to stop and restart.

## 2. Rapid adjustments (P0)

- [ ] While playing, drag the BPM slider from 20 → 300 → 20 quickly.
- [ ] While playing, switch time signatures rapidly:
      4/4 → 7/8 → 3/4 → 12/8 → 1/4.
- [ ] While playing, toggle subdivisions (quarter / eighth / triplet /
      sixteenth) repeatedly.
- [ ] Toggle Start/Stop 10 times in quick succession.
- [ ] **Expected:** no clicks/pops, no overlapping or ghost notes, no
      freeze or crash. Dragging the tempo is heard on the very next click and
      the bar keeps its place; meter and subdivision changes restart the bar.

## 3. Features

- [ ] **BPM input:** type 150 in the number field — the slider, chips and
      playback update live; typing `10` clamps to 20, `999` clamps to 300.
- [ ] **± buttons:** long-press accelerates; releasing stops the repeat.
- [ ] **Tap tempo:** tap 4× at roughly 120 BPM (button or `T` key) — the
      tempo converges to ~120 and playback follows.
- [ ] **Tempo chips:** Largo/Adagio/… set the marked BPM.
- [ ] **Time signatures:** all 10 options produce the correct number of
      beats; 7/8 defaults to grouping 2+2+3 with accents on beats 1, 3, 5.
- [ ] **Subdivisions:** grid shows 1/2/3/4 rows per beat for
      quarter/eighth/triplet/sixteenth; triplet grid plays true triplets.
- [ ] **Accent first beat:** toggle off — the downbeat loses its emphasis
      but the rhythm continues.
- [ ] **Sounds:** classic / woodblock / beep / pulse are clearly distinct;
      volume slider changes loudness without clicks.
- [ ] **Pattern grid:** click cells to mute/unmute; muted steps stay
      silent while the highlight still passes over them.
- [ ] **Patterns:** Save As "Warm-up" → change settings → reload the
      pattern → everything (BPM, signature, subdivision, grid, sound)
      restores. Overwrite and Delete work; deleting shows a confirmation.
- [ ] **Keyboard:** `Space` toggles play, `↑/↓` ±1 BPM,
      `Shift+↑/↓` ±10 BPM, `T` taps. Keys are ignored while typing in
      inputs.
- [ ] **Practice timer:** start/pause/reset behaves like a stopwatch and
      survives transport start/stop.

## 4. Visual / UX

- [ ] Play button pulses while running; beat LEDs advance with the click;
      the active grid cell flashes in sync with the sound.
- [ ] EN / 中文 switch updates all labels instantly and persists on reload.
- [ ] Settings (BPM, signature, subdivision, sound, volume) persist after
      a page reload.
- [ ] Fullscreen button enters/exits fullscreen; ESC and the button both
      work.
- [ ] Keep-screen-awake toggle (mobile) requests the Wake Lock and
      releases it on stop.
- [ ] Narrow viewport (< 640 px): controls stack vertically, grid scrolls
      horizontally, nothing overflows.
- [ ] Narrow viewport: the beating grid (LED row + pattern grid) sits directly
      **under the play/tap/stop row and above the time signature**, so the
      playhead and transport are reachable with one thumb; everything else
      keeps the desktop order. On a wide screen the two-column layout is
      unchanged (grid on the right).

## 5. Mobile / background (P0)

- [ ] **iPhone, pause → play:** press pause, then play again. Audio must
      resume immediately and the page must stay responsive — no frozen UI and
      no page reload.
- [ ] **iPhone, repeated pause/play** (5×) and pause → play with the volume
      hardware buttons used in between: same expectation.
- [ ] **iPhone, screen off:** with "Keep the screen awake" **off**, start the
      metronome and lock the screen. The click must keep going with the display
      dark (this relies on Safari 16.4+ `audioSession`; older iOS stops when the
      screen locks). Unlock: the click continues on the same grid (whole steps
      are skipped, the bar does not jump back to beat 1) and the highlight
      matches the click.
- [ ] The ring/silent switch does **not** mute the metronome (the page
      declares a `playback` audio session, like a music app).
- [ ] **iOS interruption:** take a phone call / play other audio while the
      metronome runs, then come back. Playback resumes in phase (the bar keeps
      its position) or shows as stopped — it must never look like it is running
      while silent.
- [ ] Without the wake lock, background the app for ~30 s and return:
      playback resumes in time (no burst of missed clicks) and the highlight
      matches the click again.
- [ ] With "Keep the screen awake" enabled, locking the screen manually still
      stops the click (the wake lock only prevents auto-lock).

## 6. Battery (mobile)

- [ ] Play for 10 minutes on a phone: the device should stay merely warm, not
      hot, and the battery percentage should not fall noticeably faster than
      when the screen is on without the metronome.
- [ ] **Low-power way to practise:** leave "Keep the screen awake" **off** and
      lock the screen — the click continues (iOS 16.4+) with the display
      dark, which is far cheaper than holding the screen lit.
- [ ] Play with the screen **off**: there must be no highlight work — the page
      schedules ahead and stops painting while hidden.
- [ ] Pause and leave the page open: after a pause there must be no audio
      hardware activity (the context is suspended) and no timed work in
      flight — the page should sit at ~0 % CPU.
- [ ] Optional "Keep screen awake" off is the low-power default; turning it on
      keeps the display lit (the largest single drain) — that is expected.

## 7. Accessibility

- [ ] Tab through every control — focus ring is visible; buttons,
      sliders, selects and switches are reachable by keyboard.
- [ ] Grid cells expose `aria-pressed` and a meaningful label
      ("Beat 1, step e, muted").
- [ ] Modals trap Escape/backdrop close and announce their title via
      `aria-label`.
- [ ] With "reduce motion" enabled in the OS, pulse animations are
      minimized.

## 8. Non-regression

- [ ] Home, IP Tools and Case Converter pages load and work as before
      (IP shows data or a retry state; converter copies text).
- [ ] `npm run build`, `npm run lint`, `npm test` all pass.
