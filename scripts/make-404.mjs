// GitHub Pages has no server-side rewrite, so a deep link such as
// /subnet returns its 404 page. Shipping that page as a copy of the built
// index.html lets the Angular router resolve the path client-side instead,
// which keeps every tool URL shareable and refreshable.
//
// Runs automatically as npm's `postbuild` step.

import { copyFile, access } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const browserDir = join(root, 'dist', 'root', 'browser');
const indexFile = join(browserDir, 'index.html');
const notFoundFile = join(browserDir, '404.html');

try {
  await access(indexFile);
} catch {
  console.error(`[make-404] ${indexFile} not found — run the build first.`);
  process.exit(1);
}

await copyFile(indexFile, notFoundFile);
console.log('[make-404] wrote dist/root/browser/404.html');
