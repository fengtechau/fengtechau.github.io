# FengTech site — recurring refresh playbook

This site gets a full review **once a month or once a quarter**. This file is
the standing brief: what "a refresh" means here, where the last one left off,
and the exact prompt to paste into a new session.

Last full refresh: see the "Refresh log" at the bottom.

---

## 1. What a refresh always covers

| # | Area | What "done" looks like |
| --- | --- | --- |
| 1 | **Copy (EN + ZH)** | Every user-visible string lives in `src/assets/i18n/*.json`. No hardcoded English anywhere — including `alt`, `title`, `placeholder` and `aria-label`. The Chinese reads like Chinese, not like translated English (雅信达): one term per concept, 你 (not 您), no English words left inside a Chinese sentence, no 官方腔. |
| 2 | **Visual style** | Tokens in `src/styles.scss` still describe the design; no raw hex/rgba or magic radii in component SCSS; motion respects `prefers-reduced-motion`; the look still reads as current rather than last-year. |
| 3 | **Accessibility** | WCAG 2.2 AA. Focus is always visible and meets SC 2.4.13 (an opaque indicator, not a translucent glow). Every token pair used as text clears 4.5:1. Keyboard-only operation works for the header, the drawer, the palette and every tool. |
| 4 | **Tools** | Client-side only, no backend, no account. Each one is genuinely useful to a Sydney small business or household, and its pure logic is unit tested. |
| 5 | **Discoverability** | `index.html` structured data, `src/root/llms.txt`, `robots.txt` and `sitemap.xml` list every route. Per-page `<title>` and meta description come from `SeoService` and follow the language switch. |
| 6 | **Verification** | `npm run build`, `npm test`, `npm run lint`, `npm run format:check` all clean, plus rendered screenshots and an axe pass (see §5). |

---

## 2. Where things live

```
src/styles.scss                     design system: tokens, control kit, motion
src/app/core/tools/tool-registry.ts the single list of free tools
src/app/core/services/              seo, clipboard, theme, locale, embedded
src/app/shared/ui/tool-shell/       chrome every tool page shares
src/app/shared/ui/command-palette/  Ctrl/⌘ + K jump menu
src/app/features/<id>/              one folder per page or tool
src/assets/i18n/{en,zh}.json        all copy
src/root/                           robots.txt, llms.txt, sitemap.xml
docs/TOOL-BUILD-SPEC.md             how to add a free tool
scripts/make-404.mjs                deep-link support for GitHub Pages
scripts/contrast-check.mjs          token contrast calculator
```

**Adding a tool** is four steps: a folder under `src/app/features/`, an entry
in `tool-registry.ts`, a lazy route in `app.routes.ts`, and a `CATALOG.*`
block in both i18n files. Everything else — navigation, the tools hub, the
command palette, the home-page bento, the "more tools" row — reads from the
registry and needs no edit.

---

## 3. Known gaps that need the owner's input

These are real omissions, and filling them means stating facts only the
business can supply. Do **not** invent values for them.

1. **ABN.** Australian business customers routinely check the ABN Lookup
   register before paying a deposit. The site shows none. Add it to the
   footer and the contact page once the number is confirmed.
2. **A price signal.** The copy promises "you pay less" and "fixed quotes",
   but no number appears anywhere. Something like "on-site visits from $X"
   and "websites from $Y" would remove the biggest hesitation.
3. **Guarantee.** "Fixed right the first time" is claimed repeatedly with no
   statement of what happens if a repair fails next week.
4. **Business hours and public holidays.** "Same day, Monday to Saturday" is
   stated without hours or a time zone.
5. **A real address or service boundary.** "Greater Sydney" has no defined
   edge; a customer in Penrith or Wollongong cannot tell whether they are
   covered.

---

## 4. Roadmap ideas, roughly in value order

- **Offline support (PWA).** Almost every tool already runs without a server, so
  a service worker would let all fifteen work with no connection and be
  installable. Highest-value thing not yet done.
- **A logo in the centre of generated QR codes**, with the error-correction
  level raised to compensate.
- **Multi-file image compression** with a "download all" step.
- **Sensitive text scrubber: custom terms.** Let visitors add their own client
  names, project codes or account formats in addition to the built-in
  detectors, and consider IPv6 support.
- **Markdown preview** — needs a parser, so weigh the bundle cost.
- **Per-tool `<h1>`/description copy review** once the Chinese tool strings
  have been through a native speaker.

---

## 5. How this repo is verified

```powershell
$env:PATH = "D:\FengLi\Web\fengtechau.github.io\.tools\node-v24.19.0;" + $env:PATH

npm run build          # also writes 404.html via postbuild
npm test               # Vitest units
npm run lint           # eslint + strict templates
npm run format:check   # prettier
npm run check:contrast # recompute token contrast ratios
node scripts/unused-i18n-keys.mjs   # report unreferenced copy
node scripts/check-overflow.mjs     # no sideways scrolling at 320–1920px
```

`playwright` (Chromium) and `axe-core` are installed as dev dependencies for
screenshots and accessibility checks. Start a preview with a **managed
background job** rather than blocking the session:

```powershell
node scripts/serve-dist.mjs 4300     # dependency-free static server
```

Then, in a Node script, drive Chromium with `playwright` to capture
`/`, `/tools`, and each tool route at 360 px, 768 px, 1440 px and 1920 px in
**both themes and both languages**, and inject `axe-core` for an automated
pass. Screenshots are the only way to catch the things a diff cannot show: an
orphaned heading, a colour that reads wrong in dark mode, a panel that
overflows at 360 px.

`scripts/verify-site.mjs` does exactly this and writes everything to
`docs/audit/<date>/` (`report.json` holds the axe findings and any console
errors). Two deliberate settings in its accessibility half, both worth
knowing before you "fix" a report:

- The axe pass emulates `prefers-reduced-motion: reduce`. Without it, axe
  measures elements part-way through the `.ft-in` scroll reveal and reports
  their colours blended with the background — a fade-in artefact, not a
  contrast defect. Reduced motion skips the reveal, so the measurement is of
  the resting state, which is what WCAG assesses.
- `.contrast-preview` is excluded from the `color-contrast` rule. That preview
  deliberately renders a failing pair on load, because demonstrating a failure
  is the whole point of the contrast checker.

### Fonts

The site loads **Geist**, **Geist Mono** and **Instrument Serif** (Latin display
italic only) from Google Fonts (`index.html`). Chinese falls back to the system
stack (`PingFang SC`, `Microsoft YaHei`, `Noto Sans SC`) — do not add a CJK
webfont: the download cost dwarfs the gain.

---

## 6. The prompt to paste next time

Everything above is context for this one block. Paste it as-is into a new
session in this workspace.

```text
请对这个网站做一次定期全面复盘与升级：D:\FengLi\Web\fengtechau.github.io
（FengTech 悉尼 IT 服务官网 + 免费在线工具，Angular 22，中英双语，部署在 GitHub Pages。）

先读 docs/QUARTERLY-REFRESH.md，它是这次任务的常备简报：包含范围清单、
代码结构、需要老板本人提供的信息（ABN、价格、保修、营业时间）、待办路线图，
以及验收命令。同时读 docs/TOOL-BUILD-SPEC.md，它是新增工具的施工规范。
再读上一次的审计结论（若 docs/ 下留有审计报告），避免重复劳动。

按下面五件事做，每件都要真正落地改代码，不要只给建议：

1. 全部内容重新审一遍并改写，中英文都要，标准是「雅信达」：
   中文必须像中文母语者写的，不能是英文的逐字翻译，不能有翻译腔、
   官方腔或残留英文单词；英文保持朴实、诚实、温暖的语气，用澳式英语拼写。
   先跑一遍全站是否还有硬编码的英文（包括 alt / title / placeholder / aria-label），
   再逐页读文案，把生硬、啰嗦、夸大或前后不一致的地方改掉。
   术语全站统一（报价 / 云端 / 当天 / 全澳 / 大悉尼地区 / 实话实说 等）。

2. 审核视觉风格并提升，跟进当下（2026）的审美潮流：
   检查 src/styles.scss 的令牌体系是否仍被遵守（组件里不该出现裸色值、随意的圆角半径和阴影），
   检查动效是否尊重 prefers-reduced-motion，检查暗色系列是否与亮色系列一一对应。
   再看整体观感是否还「新」：排版层级、留白、渐变与噪点、微交互、
   容器查询、滚动驱动动画、View Transitions 是否用到位。
   AI 时代的设计语言（克制的极光渐变、玻璃层、1px 发丝线、可变字体、
   大字号流体标题）要保持，但不要堆砌特效。

3. 审核免费工具，并考虑再增加 1–3 个真正有用的小工具。
   硬性约束：纯前端、不要后台数据库、不要后台服务、不要账号；
   能用纯函数写的逻辑必须写纯函数并配单元测试。
   新增工具按 docs/TOOL-BUILD-SPEC.md 走：功能文件夹 + tool-registry 注册
   + 懒加载路由 + 两个语言文件里的 CATALOG 文案。
   优先考虑悉尼本地小生意和家庭真的会用到的（参考 QUARTERLY-REFRESH.md 的路线图）。

4. 复核无障碍与可发现性并修好发现的问题：
   WCAG 2.2 AA；焦点指示必须是不透明的、满足 2.4.13；
   把用到文字上的配色逐一核算对比度（可以直接改 scripts/contrast-check.mjs 来算）；
   键盘能完整操作页头、抽屉、命令面板和每个工具。
   同时确认 index.html 的结构化数据、llms.txt、robots.txt、sitemap.xml
   覆盖了全部路由，每页 title 与 description 跟随语言切换。

5. 验收：npm run build / npm test / npm run lint / npm run format:check
   必须全绿；然后用后台任务起一个静态服务器，通过 playwright + axe-core
   在 360 / 768 / 1440 / 1920 四种宽度、明暗两个主题、中英两种语言下
   截图并跑无障碍检查，把发现的问题修完。
   需要装什么依赖就装（纯前端库优先），装完在报告里说明理由。

最后给我一份简短报告：改了什么、为什么、还剩什么问题需要我本人决定
（例如 ABN、价格、保修条款这类只有我能提供的信息）。
如果这次复盘产生了新的待办，更新 docs/QUARTERLY-REFRESH.md 的路线图和刷新日志。
```

---

## 7. Refresh log

| Date | Scope | Notes |
| --- | --- | --- |
| 2026-10 | Full refresh | First run of this playbook. Rebuilt the design system on WCAG-AA-verified tokens with a modern type scale (Geist / Geist Mono), an aurora-and-grain backdrop and a control kit; added the tools index, a Ctrl/⌘ + K command palette, a scroll-progress hairline, scroll-driven reveals, View Transitions, container queries, `prefers-contrast` support and opaque focus rings; rewrote all EN and ZH copy; grew the tool set from 3 to 12 (subnet, password, encode, JSON, hash, QR, contrast, image, GST/ABN); added `llms.txt`, structured data, `robots.txt`, `sitemap.xml` and a deep-link `404.html`; replaced the hand-rolled modal with a native `<dialog>`; migrated the shell, every tool page and all four company pages onto the design system and the shared tool shell; fixed a real mobile header overflow at 320–414 px. Verification: 449 unit tests, eslint and prettier clean, production build inside budget, and a Playwright + axe pass over 17 routes × two themes × two languages at 320–1920 px with no accessibility violations and no horizontal overflow. |
| 2026-12 | Quarterly refresh | Recentred the EN/ZH story on practical AI: a new hero, an invoice-intake example, three concrete workflow use cases with guardrails, and rewritten services, process, about, FAQ and contact copy that separates what AI can do from what still needs a person. Visual refresh: warm porcelain light series, Instrument Serif display accents, a calmer open stat rail, simplified eyebrows and pill buttons, an editorial AI feature panel and a restructured tools hub. Added three tools — Sydney meeting planner (DST-safe, opens on the next weekday), sensitive text scrubber for AI prompts (emails, phones, Luhn-valid cards, validated ABNs, IPv4) and text compare — taking the registry to 15; the hub gained Start-here shortcuts, New badges, local-only trust chips and per-browser recent tools. Updated meta/JSON-LD, `llms.txt`, sitemap, README and tool docs. Verification: 714 unit tests, production build (548.92 kB raw / 140.93 kB estimated initial), ESLint and Prettier clean, all checked text tokens ≥4.5:1, 69 Playwright interaction checks, screenshots plus axe across 20 routes with no violations, and no horizontal overflow at 320–1920 px. Owner-input gaps (ABN, price signal, guarantee terms, business hours, defined service boundary) remain open. |
