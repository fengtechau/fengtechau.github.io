# Free-tool build spec

Every page under `src/app/features/` that ships a free tool follows this spec.
It exists so fifteen independently built tools still read as one product.

## 0. Ground rules

- **Angular 22**, standalone components, `signal()` / `computed()` / `input()`.
  Zone.js is enabled, so do **not** add `ChangeDetectionStrategy.OnPush`
  unless you also keep every template read inside a signal (the existing
  components do not set it — match them).
- **No backend, no network.** Every tool runs entirely in the browser. A tool
  must keep working with the network disconnected, except the IP lookup.
- **No new npm dependencies** without asking. `qrcode` is the one approved
  addition.
- **Bilingual (EN / ZH).** Every user-visible string — including
  `placeholder`, `title`, `aria-label`, `alt` and `<option>` text — comes from
  the translation files. A hardcoded English string on a Chinese page is a
  defect.
- **Australian English** in the English copy: organise, colour, centre,
  licence, optimise.

## 1. File layout

```
src/app/features/<id>/
├── <id>.component.ts            # standalone component (selector: app-<id>)
├── <id>.component.html
├── <id>.component.scss          # layout only; tokens for everything else
├── <id>.utils.ts                # pure, testable logic (no Angular imports)
└── <id>.utils.spec.ts           # unit tests for <id>.utils.ts
```

Anything that can be expressed as a pure function — parsing, formatting,
validation, colour maths, checksums — belongs in `<id>.utils.ts` so it can be
unit tested without a browser. The component only wires signals to it.

## 2. Page chrome

Import and wrap the page in the shared shell. It renders the breadcrumb back
to the tools hub, the icon + title + summary from the tool registry, sets the
page `<title>` and meta description, and adds a "more tools" row.

```ts
import { ToolShellComponent } from '../../shared/ui/tool-shell/tool-shell.component';

@Component({
  selector: 'app-subnet',
  standalone: true,
  imports: [FontAwesomeModule, TranslatePipe, ToolShellComponent],
  templateUrl: './subnet.component.html',
  styleUrl: './subnet.component.scss',
})
export class SubnetComponent {}
```

```html
<app-tool-shell toolId="subnet">
  <div class="ft-tool__split">
    <!-- your panels -->
  </div>
</app-tool-shell>
```

- `toolId` is the id from `src/app/core/tools/tool-registry.ts`.
- `wide` (`[wide]="true"`) widens the column to 1160px for grid-heavy tools.
- Do **not** inject `SeoService` or set the title yourself — the shell owns it.
- Do **not** add a route — routes are registered centrally.

## 3. Styling

Read `src/styles.scss` first: it is the design system and it already contains
almost every class you need. Reuse it; write component SCSS only for layout
that is specific to your tool.

Available globals (see `styles.scss` for the full behaviour):

| Group | Classes |
| --- | --- |
| Layout | `ft-page`, `ft-container`, `ft-tool`, `ft-tool--wide`, `ft-tool__split`, `ft-tool__split--aside`, `ft-tool__body`, `ft-grid-2`, `ft-stack`, `ft-row`, `ft-spread` |
| Surfaces | `ft-panel`, `ft-panel--flat`, `ft-panel--glass`, `ft-panel__head`, `ft-panel__title`, `ft-panel__sub`, `ft-card`, `ft-card--interactive` |
| Fields | `ft-field`, `ft-label`, `ft-label__optional`, `ft-hint`, `ft-input`, `ft-textarea`, `ft-textarea--plain`, `ft-select`, `ft-check`, `ft-range` |
| Choice | `ft-segmented`, `ft-segmented__item`, `ft-tabs`, `ft-tab` |
| Actions | `ft-btn`, `ft-btn--primary`, `ft-btn--secondary`, `ft-btn--outline`, `ft-btn--ghost`, `ft-btn--success`, `ft-btn--danger`, `ft-btn--sm`, `ft-btn--icon`, `ft-toolbar`, `ft-toolbar__push` |
| Output | `ft-output`, `ft-kv`, `ft-kv__row`, `ft-kv__key`, `ft-kv__value`, `ft-kv__value--lg`, `ft-copy` |
| Feedback | `ft-chip`, `ft-chip--brand`, `ft-chip--accent`, `ft-chip--violet`, `ft-chip--danger`, `ft-chip--success`, `ft-alert`, `ft-alert--info`, `ft-alert--success`, `ft-alert--warning`, `ft-alert--danger`, `ft-alert__icon`, `ft-spinner`, `ft-drop` |
| Utility | `ft-mono`, `ft-muted`, `ft-sr-only`, `ft-kbd`, `ft-in` (scroll-in reveal), `ft-reveal--1…6` |

Rules:

- **Never hardcode a colour, radius, shadow or font.** Use `var(--ft-*)`.
  The list of tokens is at the top of `styles.scss`; both the light and the
  dark series define every token, so anything you pick works in both themes.
- Prefer `gap` over margins, and `clamp()`/`min()` over fixed widths.
- The page must not overflow horizontally at 320px.
- Component styles are budgeted at 16 kB (warning) / 24 kB (error) — do not
  inline a whole design system.

## 4. Interaction & accessibility

- Wrap controls in `ft-field` with a `<label [for]>`; use `<fieldset>` +
  `<legend>` when a group of controls belongs together.
- Results go in an `<output>` or an element with `role="status"` /
  `aria-live="polite"` so screen readers announce them.
- Toggle buttons use `aria-pressed`; tab strips use `role="tablist"` +
  `role="tab"` + `aria-selected` and arrow-key navigation.
- Every control is reachable and operable by keyboard alone, with a visible
  focus ring (the global `:focus-visible` rule provides it — do not remove it).
- Meet WCAG 2.2 AA: 4.5:1 for body text, 3:1 for large text and UI borders.
- Use `type="button"` on every non-submit button.
- Validate input and show a human explanation for bad input — never fail
  silently.

## 5. Clipboard

```ts
private readonly clipboard = inject(ClipboardService);

async copy(value: string): Promise<void> {
  await this.clipboard.copyWithFeedback(value, 'result');
}

protected readonly copied = computed(() => this.clipboard.isCopied('result'));
```

`ClipboardService` is at `src/app/core/services/clipboard.service.ts`. Do not
call `navigator.clipboard` directly.

## 6. Translations

**Do not edit `src/assets/i18n/en.json` or `zh.json`** — the orchestrator owns
those two files and merges your strings in.

Instead create `i18n-staging/<id>.json` in the repository root:

```json
{
  "en": {
    "SUBNET": {
      "TITLE": "…",
      "SUBTITLE": "…"
    }
  },
  "zh": {
    "SUBNET": {
      "TITLE": "…",
      "SUBTITLE": "…"
    }
  }
}
```

- The namespace is the tool's uppercase id (`SUBNET`, `HASH`, `PASSWORD`,
  `ENCODE`, `JSON`, `CONTRAST`, `QR`, `IMAGE`, `GST`).
- Reference keys in templates as `'SUBNET.TITLE' | translate`.
- EN and ZH must have **identical key sets**. No key in one and not the other.
- Write the Chinese as a native speaker would, not as a translation of the
  English. Keep one term per concept. Do not leave English words inside a
  Chinese sentence unless the term is genuinely used that way in Chinese
  (e.g. `JSON`, `Base64`, `SHA-256` are fine; `Tap`, `Copy`, `Reset` are not).

The orchestrator merges the fragments with `node scripts/merge-i18n.mjs`,
which deep-merges them into `src/assets/i18n/{en,zh}.json` and fails loudly if
the two languages disagree. `i18n-staging/` is transient and gitignored — it is
deleted once the merge is done and reviewed. Afterwards,
`node scripts/unused-i18n-keys.mjs` lists (or with `--fix`, removes) keys that
no template references, so a rename cannot leave dead copy behind.

## 7. Verification you must run

Other agents are editing this repository at the same time, so **do not run
`npm run build` or `npm test`** — the shared Angular build cache and the
vitest runner would race and produce misleading failures. The orchestrator
runs both once everything lands.

Run instead, from the repository root, with the bundled Node first on `PATH`:

```powershell
$env:PATH = "D:\FengLi\Web\fengtechau.github.io\.tools\node-v24.19.0;" + $env:PATH
npx prettier --write "src/app/features/<id>/**/*.{ts,html,scss}" "i18n-staging/<id>.json"
npx eslint "src/app/features/<id>/**/*.{ts,html}"
```

Both must come back clean. Re-read your own HTML/TS once more for: template
references to members that do not exist, missing `imports` entries, unused
imports, and i18n keys used in the template but absent from your staging JSON.

## 8. Quality bar

The deliverable is a tool a stranger would bookmark. That means:

- sensible defaults and a working example already on screen where it helps;
- no dead controls, no "coming soon", no buttons that do nothing;
- results update live where that is natural, or on submit where a "Convert"
  button is clearer;
- empty and error states that explain what to do;
- the output is selectable and copyable, and the tool says what it did.
