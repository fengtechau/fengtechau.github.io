// Screenshot and accessibility verification for the built site.
//
//   node scripts/serve-dist.mjs 4300 &      # or a managed background job
//   node scripts/verify-site.mjs [baseUrl] [outDir]
//
// Captures the pages across widths, both themes and both languages, and runs
// axe-core against every route. Screenshots land in `docs/audit/<outDir>`.

import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import axe from 'axe-core';
import { chromium } from 'playwright';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const baseUrl = process.argv[2] ?? 'http://127.0.0.1:4300';
const stamp = process.argv[3] ?? new Date().toISOString().slice(0, 10);
const outDir = join(root, 'docs', 'audit', stamp);

const ROUTES = [
  { path: '/', name: 'home' },
  { path: '/services', name: 'services' },
  { path: '/tools', name: 'tools-hub' },
  { path: '/subnet', name: 'subnet' },
  { path: '/password', name: 'password' },
  { path: '/qrcode', name: 'qrcode' },
  { path: '/image', name: 'image' },
  { path: '/json', name: 'json' },
  { path: '/encode', name: 'encode' },
  { path: '/hash', name: 'hash' },
  { path: '/contrast', name: 'contrast' },
  { path: '/gst', name: 'gst' },
  { path: '/timezone', name: 'timezone' },
  { path: '/redact', name: 'redact' },
  { path: '/diff', name: 'diff' },
  { path: '/ip', name: 'ip' },
  { path: '/texttools', name: 'case-converter' },
  { path: '/metronome', name: 'metronome' },
  { path: '/about', name: 'about' },
  { path: '/contact', name: 'contact' },
];

/** Pages that get the full width x theme x language matrix. */
const FULL_MATRIX = new Set(['home', 'tools-hub', 'subnet', 'gst']);

const WIDTHS = [360, 768, 1440];
const THEMES = ['light', 'dark'];
const LANGS = ['en', 'zh'];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function prime(page, { theme, lang }) {
  await page.addInitScript(
    ([t, l]) => {
      try {
        localStorage.setItem('fengtech.theme', t);
        localStorage.setItem('fengtech.lang', l);
      } catch {
        // Storage unavailable; the defaults still render.
      }
    },
    [theme, lang],
  );
}

async function shoot(page, route, { theme, lang, width }) {
  await page.setViewportSize({ width, height: 900 });
  await page.goto(`${baseUrl}${route.path}`, { waitUntil: 'networkidle' });
  // Let fonts, the aurora backdrop and any entrance animation settle.
  await page.evaluate(() => document.fonts?.ready);
  await sleep(500);
  const file = join(outDir, `${route.name}--${width}--${theme}--${lang}.png`);
  await page.screenshot({ path: file, fullPage: false });
  return file;
}

async function runAxe(page, route, { theme, lang, width, results }) {
  await page.setViewportSize({ width, height: 900 });
  await page.goto(`${baseUrl}${route.path}`, { waitUntil: 'networkidle' });
  await sleep(400);
  await page.addScriptTag({ content: axe.source });
  const outcome = await page.evaluate(async () => {
    // eslint-disable-next-line no-undef
    return await window.axe.run(
      {
        // The colour contrast checker renders a deliberately failing pair on
        // load — demonstrating a failure is the tool's entire purpose — so its
        // preview is excluded. Everything else on those pages is measured.
        exclude: [['.contrast-preview']],
      },
      {
        runOnly: {
          type: 'tag',
          values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
        },
      },
    );
  });

  for (const violation of outcome.violations) {
    results.push({
      route: route.path,
      theme,
      lang,
      width,
      id: violation.id,
      impact: violation.impact,
      help: violation.help,
      nodes: violation.nodes.length,
      targets: violation.nodes.slice(0, 3).map((n) => n.target.join(' ')),
    });
  }
  return outcome.violations.length;
}

await mkdir(outDir, { recursive: true });

const browser = await chromium.launch();
const context = await browser.newContext({ deviceScaleFactor: 1 });
const page = await context.newPage();

const consoleErrors = [];
page.on('console', (message) => {
  if (message.type() === 'error') {
    consoleErrors.push(message.text());
  }
});
page.on('pageerror', (error) => consoleErrors.push(String(error)));

console.log(`[verify] ${baseUrl} -> ${outDir}`);

for (const route of ROUTES) {
  const combos = FULL_MATRIX.has(route.name)
    ? THEMES.flatMap((theme) =>
        LANGS.flatMap((lang) => WIDTHS.map((width) => ({ theme, lang, width }))),
      )
    : [
        { theme: 'light', lang: 'en', width: 1440 },
        { theme: 'dark', lang: 'zh', width: 360 },
      ];

  for (const combo of combos) {
    await prime(page, combo);
    await shoot(page, route, combo);
  }
  console.log(`[verify] shot ${route.name} (${combos.length})`);
}

await browser.close();

// Accessibility pass: every route, one light/wide and one dark/narrow run.
// A fresh context per combination keeps `addInitScript` from accumulating.
const axeResults = [];
const axeBrowser = await chromium.launch();
for (const route of ROUTES) {
  for (const combo of [
    { theme: 'light', lang: 'en', width: 1440 },
    { theme: 'dark', lang: 'zh', width: 360 },
  ]) {
    const context = await axeBrowser.newContext({
      // Measure the resting state, not a frame of the scroll-driven reveal:
      // with reduced motion the `.ft-in` animation never runs, so axe sees the
      // final colours instead of a half-faded element.
      reducedMotion: 'reduce',
    });
    const page = await context.newPage();
    await prime(page, combo);
    try {
      await runAxe(page, route, { ...combo, results: axeResults });
    } catch (error) {
      axeResults.push({
        route: route.path,
        ...combo,
        id: 'axe-failed',
        impact: 'error',
        help: String(error),
        nodes: 0,
        targets: [],
      });
    }
    await context.close();
  }
  console.log(`[verify] axe ${route.name}`);
}
await axeBrowser.close();

const summary = {
  generatedAt: new Date().toISOString(),
  baseUrl,
  consoleErrors: [...new Set(consoleErrors)],
  axeViolations: axeResults,
};

await writeFile(
  join(outDir, 'report.json'),
  `${JSON.stringify(summary, null, 2)}\n`,
  'utf8',
);

console.log('\n[verify] === console errors ===');
console.log(summary.consoleErrors.length ? summary.consoleErrors.join('\n') : 'none');

console.log('\n[verify] === axe violations ===');
if (!axeResults.length) {
  console.log('none');
} else {
  const byId = new Map();
  for (const v of axeResults) {
    const key = `${v.id} (${v.impact})`;
    byId.set(key, (byId.get(key) ?? 0) + 1);
  }
  for (const [key, count] of [...byId].sort((a, b) => b[1] - a[1])) {
    console.log(`${String(count).padStart(3)}  ${key}`);
  }
  console.log('\nfirst targets per rule:');
  const seen = new Set();
  for (const v of axeResults) {
    if (seen.has(v.id)) continue;
    seen.add(v.id);
    console.log(
      `- ${v.id} @ ${v.route} [${v.theme}/${v.lang}/${v.width}]: ${v.targets.join(', ')}`,
    );
  }
}
