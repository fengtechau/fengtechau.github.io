// Merges the per-tool translation fragments in `i18n-staging/` into the two
// shipped locale files, then reports any key that exists in one language but
// not the other.
//
//   node scripts/merge-i18n.mjs           # merge and write
//   node scripts/merge-i18n.mjs --check   # verify parity only, write nothing
//
// Fragments use the shape { "en": { "NS": { … } }, "zh": { "NS": { … } } }.

import { readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const stagingDir = join(root, 'i18n-staging');
const i18nDir = join(root, 'src', 'assets', 'i18n');
const checkOnly = process.argv.includes('--check');

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Deep merge that lets the fragment win, but never drops sibling keys. */
function merge(target, source) {
  const out = { ...target };
  for (const [key, value] of Object.entries(source)) {
    out[key] =
      isPlainObject(value) && isPlainObject(out[key]) ? merge(out[key], value) : value;
  }
  return out;
}

function flatten(value, prefix = '', into = new Map()) {
  if (isPlainObject(value)) {
    for (const [key, child] of Object.entries(value)) {
      flatten(child, prefix ? `${prefix}.${key}` : key, into);
    }
  } else {
    into.set(prefix, value);
  }
  return into;
}

let fragments = [];
try {
  fragments = (await readdir(stagingDir))
    .filter((name) => name.endsWith('.json'))
    .sort();
} catch {
  console.log('[merge-i18n] no i18n-staging directory — nothing to do.');
  process.exit(0);
}

const locales = { en: {}, zh: {} };
for (const name of fragments) {
  const raw = await readFile(join(stagingDir, name), 'utf8');
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    console.error(`[merge-i18n] ${name} is not valid JSON: ${error.message}`);
    process.exit(1);
  }

  const en = flatten(parsed.en ?? {});
  const zh = flatten(parsed.zh ?? {});
  const onlyEn = [...en.keys()].filter((key) => !zh.has(key));
  const onlyZh = [...zh.keys()].filter((key) => !en.has(key));
  if (onlyEn.length || onlyZh.length) {
    console.error(`[merge-i18n] ${name} key mismatch`);
    if (onlyEn.length) console.error(`  missing from zh: ${onlyEn.join(', ')}`);
    if (onlyZh.length) console.error(`  missing from en: ${onlyZh.join(', ')}`);
    process.exit(1);
  }

  for (const locale of ['en', 'zh']) {
    locales[locale] = merge(locales[locale], parsed[locale] ?? {});
  }
  console.log(`[merge-i18n] ${name}: ${en.size} keys`);
}

if (checkOnly) {
  console.log('[merge-i18n] fragments are consistent.');
  process.exit(0);
}

for (const locale of ['en', 'zh']) {
  const file = join(i18nDir, `${locale}.json`);
  const existing = JSON.parse(await readFile(file, 'utf8'));
  const merged = merge(existing, locales[locale]);
  await writeFile(file, `${JSON.stringify(merged, null, 2)}\n`, 'utf8');

  const before = flatten(existing).size;
  const after = flatten(merged).size;
  console.log(`[merge-i18n] ${locale}.json: ${before} -> ${after} keys`);
}

// Final parity check across the two shipped files.
const flatEn = flatten(JSON.parse(await readFile(join(i18nDir, 'en.json'), 'utf8')));
const flatZh = flatten(JSON.parse(await readFile(join(i18nDir, 'zh.json'), 'utf8')));
const missingZh = [...flatEn.keys()].filter((key) => !flatZh.has(key));
const missingEn = [...flatZh.keys()].filter((key) => !flatEn.has(key));

if (missingZh.length || missingEn.length) {
  console.error('\n[merge-i18n] the shipped files are not in parity:');
  if (missingZh.length) console.error(`  en has, zh lacks: ${missingZh.join(', ')}`);
  if (missingEn.length) console.error(`  zh has, en lacks: ${missingEn.join(', ')}`);
  process.exit(1);
}

console.log(`[merge-i18n] parity OK — ${flatEn.size} keys in each language.`);
