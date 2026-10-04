// Reports translation keys that no template or TypeScript file references.
//
//   node scripts/unused-i18n-keys.mjs          # report only
//   node scripts/unused-i18n-keys.mjs --fix    # delete the SAFE_ORPHANS below
//
// Literal keys are matched directly; dynamically composed keys
// (`'PASSWORD.MODE_' + id`, `'CATALOG.' + id`) are matched by namespace
// prefix, so this errs towards keeping a key — but a prefix list can never be
// complete, so `--fix` only ever touches the explicit allowlist at the bottom
// of this file. Treat the report as a prompt to check, never as a to-do list.

import { readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const fix = process.argv.includes('--fix');

/**
 * Keys proven unused by reading the templates and components, and which
 * cannot be produced by string concatenation. Every entry here has been
 * checked by hand; do not add a key just because the report flagged it.
 */
const SAFE_ORPHANS = [
  'SHELL.META_TITLE',
  'SHELL.NAV_SEARCH',
  'TOOLS_HUB.KEYWORD_HINT',
  'HOME.CONTACT_CTA',
  'HOME.CONTACT_EMAIL_LABEL',
  'HOME.TOOL_IP_LABEL',
  'HOME.TOOL_IP_DESC',
  'HOME.TOOL_IP_ARIA',
  'HOME.TOOL_CASE_LABEL',
  'HOME.TOOL_CASE_DESC',
  'HOME.TOOL_CASE_ARIA',
  'HOME.TOOL_METRO_LABEL',
  'HOME.TOOL_METRO_DESC',
  'HOME.TOOL_METRO_ARIA',
  'TOOLS.TITLE',
  'TOOLS.SUBTITLE',
  'METRONOME.TITLE',
  'METRONOME.SUBTITLE',
  'METRONOME.BEAT',
  'METRONOME.STEP',
  'METRONOME.STOPWATCH',
];

async function walk(dir, out = []) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      await walk(full, out);
    } else if (['.ts', '.html'].includes(extname(entry.name))) {
      out.push(full);
    }
  }
  return out;
}

const sources = await walk(join(root, 'src', 'app'));
let sourceText = '';
for (const file of sources) {
  sourceText += await readFile(file, 'utf8');
}

const enPath = join(root, 'src/assets/i18n/en.json');
const zhPath = join(root, 'src/assets/i18n/zh.json');
const en = JSON.parse(await readFile(enPath, 'utf8'));

function flatten(value, prefix = '', into = new Map()) {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const [key, child] of Object.entries(value)) {
      flatten(child, prefix ? `${prefix}.${key}` : key, into);
    }
  } else {
    into.set(prefix, value);
  }
  return into;
}

const keys = [...flatten(en).keys()];

// Namespaces that are composed at runtime, so every key under them counts as
// possibly referenced.
const dynamicPrefixes = [
  'CATALOG.',
  'METRONOME.SUB_',
  'METRONOME.SOUND_',
  'METRONOME.TEMPO_',
  'ENCODE.',
  'QR.',
  'SUBNET.SCOPE',
];

const unused = keys.filter((key) => {
  if (sourceText.includes(`'${key}'`) || sourceText.includes(`"${key}"`)) return false;
  if (sourceText.includes(`'${key.split('.').pop()}'`)) return false;
  if (dynamicPrefixes.some((prefix) => key.startsWith(prefix))) return false;
  return true;
});

console.log(`${keys.length} keys, ${unused.length} never referenced:\n`);
for (const key of unused) console.log(`  ${key}`);

const targets = unused.filter((key) => SAFE_ORPHANS.includes(key));

if (!fix || targets.length === 0) {
  if (fix) {
    console.log('\nNothing from the safe allowlist is unreferenced.');
  } else if (unused.length) {
    console.log(
      `\n${unused.length - targets.length} of these are not on the safe allowlist — check each by hand before removing it.`,
    );
  }
  process.exit(0);
}

function remove(value, path) {
  const [head, ...rest] = path;
  if (!(head in value)) return;
  if (rest.length === 0) {
    delete value[head];
    return;
  }
  remove(value[head], rest);
  if (Object.keys(value[head] ?? {}).length === 0) {
    delete value[head];
  }
}

for (const [path, file] of [
  [en, enPath],
  [JSON.parse(await readFile(zhPath, 'utf8')), zhPath],
]) {
  for (const key of targets) {
    remove(path, key.split('.'));
  }
  await writeFile(file, `${JSON.stringify(path, null, 2)}\n`, 'utf8');
}

console.log(`\nRemoved ${targets.length} allowlisted keys from en.json and zh.json.`);
