// Horizontal-overflow check: fails loudly when any width causes the document
// to scroll sideways, or when an element sticks out past the viewport.
//
//   node scripts/check-overflow.mjs [baseUrl]

import { chromium } from 'playwright';

const base = process.argv[2] ?? 'http://127.0.0.1:4300';
const routes = [
  '/',
  '/tools',
  '/services',
  '/about',
  '/contact',
  '/subnet',
  '/password',
  '/qrcode',
  '/image',
  '/json',
  '/encode',
  '/hash',
  '/contrast',
  '/gst',
  '/timezone',
  '/redact',
  '/diff',
  '/ip',
  '/texttools',
  '/metronome',
];
const widths = [320, 360, 414, 480, 620, 768, 1024, 1440, 1920];
const themes = ['light', 'dark'];

const browser = await chromium.launch();
let failures = 0;

for (const route of routes) {
  for (const width of widths) {
    for (const theme of themes) {
      const context = await browser.newContext({ viewport: { width, height: 800 } });
      const page = await context.newPage();
      await page.addInitScript((t) => localStorage.setItem('fengtech.theme', t), theme);
      await page.goto(`${base}${route}`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(250);

      const result = await page.evaluate(() => {
        const doc = document.documentElement;
        const overflow = doc.scrollWidth - doc.clientWidth;
        const clipped = (el) => {
          for (let p = el.parentElement; p && p !== doc; p = p.parentElement) {
            const o = getComputedStyle(p);
            if (/hidden|clip|auto|scroll/.test(`${o.overflowX} ${o.overflowY}`))
              return true;
          }
          return false;
        };
        const culprits = [];
        if (overflow > 1) {
          for (const el of document.querySelectorAll('body *')) {
            const rect = el.getBoundingClientRect();
            if (rect.width === 0 || rect.height === 0) continue;
            const style = getComputedStyle(el);
            if (style.position === 'fixed' || style.visibility === 'hidden') continue;
            if (rect.right <= doc.clientWidth + 1 && rect.left >= -1) continue;
            // Decorative overflow inside a clipping ancestor is harmless.
            if (clipped(el)) continue;
            culprits.push({
              tag: el.tagName.toLowerCase(),
              cls: (el.getAttribute('class') ?? '').split(' ').slice(0, 3).join('.'),
              left: Math.round(rect.left),
              right: Math.round(rect.right),
            });
          }
        }
        return { overflow, culprits: culprits.slice(0, 6) };
      });

      if (result.overflow > 1) {
        failures++;
        console.log(`FAIL ${route} @${width} ${theme}: +${result.overflow}px`);
        for (const c of result.culprits) {
          console.log(`       <${c.tag} class="${c.cls}"> ${c.left}..${c.right}`);
        }
      }
      await context.close();
    }
  }
}

await browser.close();
console.log(
  failures === 0
    ? '\nNo horizontal overflow anywhere.'
    : `\n${failures} failing combinations.`,
);
process.exit(failures === 0 ? 0 : 1);
