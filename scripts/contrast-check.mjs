// One-off contrast calculator used while tuning the design tokens.
// Run: node scripts/contrast-check.mjs
const hex = (h) => {
  const s = h.replace('#', '');
  const v =
    s.length === 3
      ? s
          .split('')
          .map((c) => c + c)
          .join('')
      : s;
  return [0, 2, 4].map((i) => parseInt(v.slice(i, i + 2), 16) / 255);
};
const lin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const lum = (h) => {
  const [r, g, b] = hex(h).map(lin);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a, b) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};
const show = (label, fg, bg) => {
  const r = ratio(fg, bg);
  const ok = r >= 4.5 ? 'AA ' : r >= 3 ? 'AA-large' : 'FAIL';
  console.log(`${label.padEnd(46)} ${fg} on ${bg}  ${r.toFixed(2).padStart(6)}  ${ok}`);
};

console.log('--- light surface #ffffff / bg #f5f7fc / soft tints ---');
for (const c of ['#71808f', '#6b7a8c', '#66758a', '#5f6f80', '#5c6b7e', '#5a6a7d'])
  show('text-muted candidate', c, '#ffffff');
show('text-muted #5f6f80', '#5f6f80', '#f5f7fc');
show('text-muted #5f6f80', '#5f6f80', '#f7f9fd');
show('text-muted #5f6f80', '#5f6f80', '#eef2f9');

console.log('\n--- brand as text ---');
for (const c of ['#2f6ae8', '#2a60d6', '#2559cc', '#2153c2'])
  show('brand-text candidate', c, '#e9f0ff');
show('brand-text #2559cc', '#2559cc', '#ffffff');

console.log('\n--- accent / signal as text ---');
for (const c of ['#0a8f7c', '#0a8371', '#087a69', '#077264'])
  show('accent-strong candidate', c, '#ddf7f1');
for (const c of ['#0a8f7c', '#0b8471', '#0d7d6c'])
  show('signal-text candidate', c, '#ffffff');

console.log('\n--- warning chip text ---');
for (const c of ['#b56a03', '#a85f02', '#9c5802', '#8f5102'])
  show('warning-strong candidate', c, '#fdf3e2');

console.log('\n--- feedback text on soft ---');
for (const c of ['#d93a44', '#c62f39', '#b8272f'])
  show('danger-text candidate', c, '#fdecec');
for (const c of ['#128a52', '#0f7d4a', '#0d7444'])
  show('success-text candidate', c, '#e4f6ec');

console.log('\n--- white on filled colours (light series) ---');
for (const c of ['#128a52', '#0f7d4a', '#0d7444', '#0b6b3e'])
  show('on success', '#ffffff', c);
for (const c of ['#d93a44', '#c62f39']) show('on danger', '#ffffff', c);

console.log('\n--- dark series: on-colour text ---');
for (const c of ['#3ad184', '#2ec277', '#28b46c', '#22a763'])
  show('dark text on success', '#080c15', c);
for (const c of ['#ff6b78', '#f55a68']) show('dark text on danger', '#080c15', c);
show('brand-contrast #080c15 on #6d9bff', '#080c15', '#6d9bff');
show('brand-contrast #080c15 on #8db2ff', '#080c15', '#8db2ff');
show('light text on #6d9bff', '#eef2fa', '#6d9bff');

console.log('\n--- focus ring legibility (ring vs surface) ---');
show('brand ring', '#2f6ae8', '#ffffff');
show('brand ring on dark', '#6d9bff', '#101728');

console.log('\n--- dark series text ---');
show('muted #8b9ab1', '#8b9ab1', '#101728');
show('muted #98a7bd', '#98a7bd', '#101728');
