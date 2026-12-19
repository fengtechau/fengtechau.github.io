# FengTech — company site & free tools

The FengTech (Sydney) company site plus **fifteen free browser tools**, built
with **Angular 22**. Bilingual: English and Simplified Chinese.

## Pages

| Route       | Page                                                              |
| ----------- | ----------------------------------------------------------------- |
| `/home`     | Landing page: hero, practical AI, stats, why-us, free-tools bento |
| `/services` | Six service lines plus the four-step "how we work"                |
| `/about`    | Company story and FAQs                                            |
| `/contact`  | Email, phone, coverage, enquiry form and what happens next        |
| `/tools`    | Tools index — task shortcuts, search, category filters, recents   |

## Free tools

Every tool runs in the browser with no account. All except the IP lookup are
fully local: nothing typed or dropped into them is uploaded. The IP lookup asks
a third-party service for the current public address. Tools are all listed in
`src/app/core/tools/tool-registry.ts`, which drives the navigation, the tools
index, the command palette and the home-page bento.

| Route        | Tool                                                              |
| ------------ | ----------------------------------------------------------------- |
| `/ip`        | IP address lookup — current public IP, city, region, network      |
| `/subnet`    | Subnet calculator — IPv4 CIDR maths and subnet splitting          |
| `/qrcode`    | QR code generator — URL, text, Wi-Fi, vCard, email, SMS, phone    |
| `/image`     | Image compressor — resize and re-encode a photo locally           |
| `/password`  | Password generator — passwords, passphrases, PINs                 |
| `/hash`      | Hash & checksum — SHA-256/1/384/512 for text or a file            |
| `/encode`    | Encoder & decoder — Base64, URL, HTML, hex, JWT inspection        |
| `/json`      | JSON formatter — format, minify, validate, sort                   |
| `/texttools` | Case converter — eight naming formats                             |
| `/contrast`  | Colour contrast checker — WCAG ratios and a passing alternative   |
| `/gst`       | GST & ABN calculator — Australian GST maths and number validation |
| `/timezone`  | Sydney meeting planner — shared working hours across time zones   |
| `/redact`    | Sensitive text scrubber — remove common details before using AI   |
| `/diff`      | Text compare — line-by-line differences between two drafts        |
| `/metronome` | Metronome — sample-accurate click with a synthesized drum kit     |

---

## Prerequisites

| Tool    | Version               | Note                       |
| ------- | --------------------- | -------------------------- |
| Node.js | 20.19+, 22.12+ or 24+ | Required by Angular CLI 22 |
| npm     | 11+                   |                            |

## Getting started

```bash
npm install
npm start          # dev server at http://localhost:4200
```

## Scripts

| Command                  | Description                                                     |
| ------------------------ | --------------------------------------------------------------- |
| `npm start`              | Dev server with live reload                                     |
| `npm run build`          | Production build → `dist/root/browser` (also writes `404.html`) |
| `npm test`               | Unit tests (Vitest)                                             |
| `npm run lint`           | ESLint (angular-eslint, strict templates)                       |
| `npm run format`         | Prettier write                                                  |
| `npm run format:check`   | Prettier check (CI)                                             |
| `npm run check:contrast` | Recompute the design tokens' WCAG contrast ratios               |

## Deploy (GitHub Pages)

```bash
npm run build
npx angular-cli-ghpages --dir=dist/root/browser
```

The site is served from the custom domain in `CNAME`
(`www.fengtech.com.au`), so asset paths are absolute (`/assets/...`).

`npm run build` also runs `scripts/make-404.mjs`, which copies the built
`index.html` to `404.html`. GitHub Pages has no server-side rewrite, so
without that copy a deep link such as `/subnet` would fail on refresh.

---

## Architecture

```
src/app/
├── app.config.ts            # Router (incl. View Transitions), HTTP, i18n
├── app.routes.ts            # Lazy-loaded feature routes
├── app.component.*          # App shell: header, tools menu, drawer, footer
├── core/
│   ├── services/            # seo, clipboard, theme, locale, embedded
│   └── tools/               # tool registry + recent-tool history
├── features/
│   ├── home/ services/ about/ contact/
│   ├── tools-hub/           # /tools index: shortcuts, search, filters, recents
│   ├── ip/ subnet/ qrcode/ image/ password/ hash/ encode/ json/
│   ├── tools/               # case converter
│   └── metronome/
└── shared/ui/
    ├── tool-shell/          # chrome every tool page shares
    ├── command-palette/     # Ctrl/⌘ + K jump menu
    └── modal/               # native <dialog> wrapper
```

### Conventions

- **Standalone components** only; every feature page is lazy-loaded.
- **Signals** for state, `input()` / `computed()` / `linkedSignal()`.
- **Strict TypeScript** and strict template checks (`strictTemplates`).
- **One design system** in `src/styles.scss`: colour, type scale, spacing,
  radii, elevation, motion and a control kit (`.ft-panel`, `.ft-field`,
  `.ft-input`, `.ft-segmented`, `.ft-kv`, `.ft-alert`, …). No CSS framework.
  Components consume `var(--ft-*)` tokens — never raw hex.
- **All copy lives in `src/assets/i18n/{en,zh}.json`.** No hardcoded English
  anywhere, including `alt`, `title`, `placeholder` and `aria-label`.
- **Typography** uses Geist and Geist Mono throughout; Instrument Serif is
  reserved for short Latin display accents (the English hero headline and tool
  hub figures). Chinese keeps the sans-serif voice.
- **Adding a tool** is documented in [docs/TOOL-BUILD-SPEC.md](docs/TOOL-BUILD-SPEC.md).

### Keying the work

- **Rows** — the `.ft-kv` family for key/value output.
- **Feedback** — the `.ft-alert--{info,success,warning,danger}` family.
- **Motion** — `.ft-reveal` for above-the-fold entrances, `.ft-in` for
  scroll-driven reveals (progressive; it does nothing where
  `animation-timeline` is unsupported). Everything is disabled under
  `prefers-reduced-motion`.

### Colour theme

A switcher in the header offers **Light**, **Dark** and **Auto**. **Auto**
follows the day/night cycle in the _browser's time zone_ (06:00–18:00 light)
rather than the OS preference, falling back to `prefers-color-scheme` when
the local hour cannot be resolved. The choice is stored in `localStorage`
(`fengtech.theme`) and applied to `<html data-theme="…">` before first paint,
so there is no flash on reload; an open tab re-checks every minute and on tab
focus.

Both series define every token, so a component can never accidentally work in
one theme and break in the other.

### Language

The default language follows the browser (`navigator.languages`):
Chinese-prefixed browsers get **中文**, everything else English. The header
switcher (EN / 中文) overrides it and persists to `localStorage`
(`fengtech.lang`). Translations load before first paint via an
`APP_INITIALIZER`, so no raw keys ever flash, and `<html lang>` stays in sync.
`SeoService` re-applies the page title and meta description when the language
changes.

### Discoverability

`src/index.html` carries `ProfessionalService` structured data, Open Graph and
Twitter cards. `src/root/` holds `robots.txt`, `sitemap.xml` and `llms.txt` —
the last written for AI assistants and answer engines rather than for
crawlers, so the tools and services are described in plain text.
The home page explains three concrete practical-AI workflows and their
guardrails; the hub reads the registry for counts, shortcuts and per-browser
recent history.

### Verified without a browser?

No — the visual and accessibility pass uses Playwright. See
[docs/QUARTERLY-REFRESH.md](docs/QUARTERLY-REFRESH.md) §5:

```bash
node scripts/serve-dist.mjs 4300 &
node scripts/verify-site.mjs http://127.0.0.1:4300
```

Screenshots and an axe report land in `docs/audit/<date>/`.

### Metronome timing model

- A lightweight interval (25 ms) keeps a few steps queued on the **Web Audio
  clock** — four steps, never less than 0.15 s and never more than 1.5 s
  ahead — so playback is sample-accurate and immune to `setInterval` jitter.
  A tempo edit re-times that queue at once, from the last click already on its
  way to the speakers, so the new speed is audible on the next click without
  moving the bar.
- Visual highlights are queued with their audio timestamps and painted by a
  timer armed for the next step, against the **audible** clock
  (`currentTime − outputLatency`, smoothed over a few ticks), so the highlight
  matches the click you hear without jittering when the audio route changes.
  The delay is re-derived from the clock every step, so a late timer becomes a
  catch-up rather than a drift.
- Power: one wake-up per step, not per frame. There is no animation-frame loop;
  the highlight is a solid ring (no blur, no transitions) and the "playing"
  ring animates `transform`/`opacity` only, which the compositor handles
  without repainting the page. The AudioContext is suspended whenever the
  transport is stopped. Measured in Chromium at 390×844: main-thread task time
  while playing fell from ~21 % of a core to ~3 %.
- A wedged audio context is rebuilt: iOS Safari can report `interrupted` and
  leave `resume()` pending forever, so resuming is bounded by a timeout and a
  frozen audio clock triggers recovery — or stops the transport honestly.
- Background playback: on iOS the transport claims the `playback` audio
  session (`navigator.audioSession`, Safari 16.4+), so the click keeps going
  once the screen locks — and the ring/silent switch no longer mutes it. When
  the page hides, eight seconds of clicks are queued up front (background
  timers are throttled to ~1 Hz) and painting stops; on return the queue is
  simply topped up unless the audio clock actually stopped, in which case it
  is re-anchored. That makes "wake lock off, lock the screen" the low-power
  way to practise.
- Scheduled clicks belong to a transport _generation_; stop, restart and
  BPM/meter/subdivision changes bump the generation and cancel stale clips.
- Sound: the **Drum kit** profile opens a three-track step sequencer for kick,
  snare and hi-hat; every cell switches independently, and a 4/4 sixteenth grid
  starts with a basic rock groove. The instruments are original synthesized
  layers (the hi-hat has a bright cymbal transient), generated locally with
  Web Audio, working offline and shipping no third-party recordings. A
  previously saved sound choice is left untouched.
- A stall, a throttled period or an audio interruption re-anchors the timeline
  **in place**: whole steps are skipped and the next click lands on the same
  grid, so the bar position and its accents survive the hiccup — no restart,
  no flam, no burst of missed clicks. Only a user-driven change (meter,
  subdivision, a loaded pattern) starts a new bar.
- Mobile: optional **Wake Lock** keeps the screen on while practising, plus
  fullscreen mode.

See [docs/METRONOME-CHECKLIST.md](docs/METRONOME-CHECKLIST.md) for the
acceptance checklist (120 BPM / 5-minute stability test, rapid
BPM/signature switching, mobile behaviour).

## Recurring maintenance

This site gets a full review monthly or quarterly. The standing brief, the
known gaps that need the owner's own information, the roadmap and the prompt
to paste into a new session all live in
[docs/QUARTERLY-REFRESH.md](docs/QUARTERLY-REFRESH.md).
