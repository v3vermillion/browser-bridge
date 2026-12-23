// One page on several devices, side by side, and what an older iPhone lacks (docs/matrix.md).
//
//   matrix                                 a small iPhone, a large one, an Android phone and a tablet
//   matrix "iPhone 8" "Galaxy S24" laptop  any devices the session knows
//   compat [ios=16]                        which features this page's styles and markup use that an older iOS lacks
//
// The session opens the page it is on once per device (the same way the `device` step does, so sign-in, blocked
// writes, hidden secrets and the conditions in force all hold), takes the first screenful and runs the layout
// check on it, then goes back to the device it was on. One picture shows them next to each other at their true
// relative sizes, and the result says what differs: what is only wrong on some of them.
//
// An older iOS cannot be emulated: the browser engine here is a current one. What can be told is which of the
// features this page uses came to Safari on the iPhone later than a given iOS version; that list is the fifth
// column, in words.

export const MATRIX_DEFAULT = ['iPhone SE (3rd gen)', 'iPhone 15 Pro Max', 'Pixel 7', 'iPad (gen 7)'];
const ROLES = { 'iPhone SE (3rd gen)': 'a small iPhone', 'iPhone 15 Pro Max': 'a large iPhone', 'Pixel 7': 'an Android phone', 'iPad (gen 7)': 'a tablet' };
export const roleOf = (name) => ROLES[name] || null;

// Since which iOS Safari on the iPhone has each feature. Figures from MDN's browser-compat-data.
export const COMPAT_SOURCE = 'MDN browser-compat-data 8.1.14 (December 2026)';
// in: 'css' (looked for in the style sheets' own text) or 'html' (a selector looked for in the page).
// twin: a prefixed form that makes the feature work earlier; with it present the plain form is not reported.
const FEATURES = [
  { name: ':has()', since: 15.4, in: 'css', re: /:has\(/ },
  { name: '@layer', since: 15.4, in: 'css', re: /@layer\b/ },
  { name: 'dvh, svh, lvh units', since: 15.4, in: 'css', re: /\d(?:dvh|svh|lvh|dvw|svw|lvw)\b/ },
  { name: ':focus-visible', since: 15.4, in: 'css', re: /:focus-visible\b/ },
  { name: 'oklch() colours', since: 15.4, in: 'css', re: /\boklch\(/ },
  { name: 'scroll-behavior', since: 15.4, in: 'css', re: /(?:^|[;{\s])scroll-behavior\s*:/ },
  { name: '<dialog>', since: 15.4, in: 'html', sel: 'dialog', effect: 'the element is an ordinary box there: always shown, never modal' },
  { name: 'loading="lazy" on pictures', since: 15.4, in: 'html', sel: 'img[loading=lazy]', effect: 'the pictures load at once' },
  { name: 'the inert attribute', since: 15.5, in: 'html', sel: '[inert]', effect: 'what should be switched off can still be tapped' },
  { name: 'container queries (@container)', since: 16, in: 'css', re: /@container\b/ },
  { name: 'container query units (cqw, cqi…)', since: 16, in: 'css', re: /\d(?:cqw|cqh|cqi|cqb|cqmin|cqmax)\b/ },
  { name: 'subgrid', since: 16, in: 'css', re: /:\s*subgrid\b/ },
  { name: 'overflow: clip', since: 16, in: 'css', re: /overflow(?:-[xy])?\s*:\s*clip\b/ },
  { name: 'overscroll-behavior', since: 16, in: 'css', re: /overscroll-behavior(?:-[xy]|-block|-inline)?\s*:/, effect: 'scrolling a sheet or list on drags the page behind it' },
  { name: 'color-mix()', since: 16.2, in: 'css', re: /\bcolor-mix\(/ },
  { name: '@property', since: 16.4, in: 'css', re: /@property\b/ },
  { name: 'lh and rlh units', since: 16.4, in: 'css', re: /\d(?:r?lh)\b/ },
  { name: 'media queries written with < and >', since: 16.4, in: 'css', re: /@media[^{]*\([^){]*[<>]=?[^){]*\)/ },
  { name: ':user-invalid', since: 16.5, in: 'css', re: /:user-(?:in)?valid\b/ },
  { name: 'the popover attribute', since: 17, in: 'html', sel: '[popover]', effect: 'the popover is an ordinary box there: always shown' },
  { name: '<search>', since: 17, in: 'html', sel: 'search' },
  { name: 'hyphens without -webkit-hyphens', since: 17, in: 'css', re: /(?:^|[;{\s])hyphens\s*:/, twin: /-webkit-hyphens\s*:/ },
  { name: 'nested style rules (&)', since: 17.2, in: 'css', re: /[{;]\s*&[\s.:#[>+~]/, effect: 'the nested rules are dropped' },
  { name: '<details name>', since: 17.2, in: 'html', sel: 'details[name]' },
  { name: 'text-wrap: balance or pretty', since: 17.5, in: 'css', re: /text-wrap(?:-style)?\s*:\s*(?:balance|pretty)\b/ },
  { name: '@starting-style', since: 17.5, in: 'css', re: /@starting-style\b/ },
  { name: 'light-dark()', since: 17.5, in: 'css', re: /\blight-dark\(/, effect: 'the whole declaration is dropped, so that colour is missing' },
  { name: 'backdrop-filter without -webkit-backdrop-filter', since: 18, in: 'css', re: /(?:^|[;{\s])backdrop-filter\s*:/, twin: /-webkit-backdrop-filter\s*:/, effect: 'no blur behind bars and sheets' },
  { name: 'content-visibility', since: 18, in: 'css', re: /content-visibility\s*:/ },
  { name: 'view transitions', since: 18, in: 'css', re: /view-transition-name\s*:|@view-transition\b/ },
  { name: 'scrollbar-gutter', since: 18.2, in: 'css', re: /scrollbar-gutter\s*:/ },
  { name: 'scrollbar-width', since: 18.2, in: 'css', re: /scrollbar-width\s*:/ },
  { name: 'text-box', since: 18.2, in: 'css', re: /text-box(?:-trim|-edge)?\s*:/ },
  { name: 'anchor positioning', since: 26, in: 'css', re: /anchor-name\s*:|position-anchor\s*:|\banchor\(/, effect: 'what is placed that way lands somewhere else' },
  { name: 'scroll-driven animations (animation-timeline)', since: 26, in: 'css', re: /animation-timeline\s*:/ },
  { name: 'field-sizing', since: 26.2, in: 'css', re: /field-sizing\s*:/ },
  { name: 'scrollbar-color', since: 26.2, in: 'css', re: /scrollbar-color\s*:/ },
  { name: 'user-select without -webkit-user-select', since: 27.3, in: 'css', re: /(?:^|[;{\s])user-select\s*:/, twin: /-webkit-user-select\s*:/, effect: 'the text can still be selected: a long press on it brings up the selection' },
  { name: 'interpolate-size', since: null, in: 'css', re: /interpolate-size\s*:/ },
];
// Which iPhones stop at which iOS.
const STUCK = [[15, 'iPhone 6s, 7 and the first SE'], [16, 'iPhone 8 and X'], [18, 'iPhone XS and XR']];

const noComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, ' ');

// Runs in the page: the style text written into the page, the addresses of its style sheets, and which of the
// selectors match something.
const pageFacts = (selectors) => {
  const inline = [...document.querySelectorAll('style')].filter((s) => !(s.id || '').startsWith('__bridge')).map((s) => s.textContent || '').join('\n').slice(0, 2e6);
  const attrs = [...document.querySelectorAll('[style]')].slice(0, 3000).map((e) => `x{${e.getAttribute('style')}}`).join('\n').slice(0, 5e5);
  const sheets = [...document.querySelectorAll('link[rel~=stylesheet][href]')].map((l) => l.href).filter((h) => /^https?:/.test(h));
  const found = {};
  for (const s of selectors) { try { found[s] = document.querySelectorAll(s).length; } catch { found[s] = 0; } }
  return { inline: `${inline}\n${attrs}`, sheets: [...new Set(sheets)].slice(0, 40), found };
};

// What this page uses that Safari on an iPhone has only since a later iOS than `ios` (15 unless given).
// fetchText(url) returns a style sheet's text, or null.
export async function olderIos(page, fetchText, { ios = 15 } = {}) {
  const target = Number(ios);
  if (!(target >= 12 && target <= 30)) throw new Error('compat takes the iOS version to compare with, e.g. ios=15 (12 to 30).');
  const facts = await page.evaluate(pageFacts, FEATURES.filter((f) => f.in === 'html').map((f) => f.sel));
  let css = facts.inline, read = 0, bytes = facts.inline.length;
  const skipped = [];
  for (const url of facts.sheets) {
    if (bytes > 6e6) { skipped.push(url); continue; }
    const text = await fetchText(url).catch(() => null);
    if (text === null || text === undefined) { skipped.push(url); continue; }
    read++; bytes += text.length; css += `\n${text}`;
  }
  css = noComments(css);
  const uses = [];
  for (const f of FEATURES) {
    if (f.since !== null && Math.floor(f.since) <= target) continue;   // an iPhone on iOS 15 has every 15.x
    const hit = f.in === 'html' ? facts.found[f.sel] > 0 : f.re.test(css) && !(f.twin && f.twin.test(css));
    if (hit) uses.push({ feature: f.name, since: f.since, ...(f.effect ? { effect: f.effect } : {}) });
  }
  uses.sort((a, b) => (b.since ?? 99) - (a.since ?? 99));
  const stuck = STUCK.filter(([v]) => v >= target).map(([v, who]) => `${who} stop at iOS ${v}`).join('; ');
  const words = uses.map((u) => `${u.feature} (${u.since === null ? 'not in Safari yet' : `iOS ${u.since}`})`);
  const line = uses.length
    ? `on an iPhone that stops at iOS ${target}, ${uses.length} thing${uses.length === 1 ? '' : 's'} this page uses ${uses.length === 1 ? 'is' : 'are'} missing: ${words.join(', ')}`
    : `nothing found in this page's styles and markup that Safari on iOS ${target} lacks`;
  const notes = [`An older iOS cannot be run here: this is a list from the page's own style sheets and markup against ${COMPAT_SOURCE}, not a picture of the page there. Where a feature is missing the browser skips that rule; what the page looks like then depends on its fallbacks.`,
    'Scripts are not looked at (a script that uses a newer function fails there in its own way), and neither are styles added by script after this moment.'];
  if (stuck) notes.push(`${stuck}.`);
  if (skipped.length) notes.push(`${skipped.length} style sheet${skipped.length === 1 ? '' : 's'} could not be read and ${skipped.length === 1 ? 'is' : 'are'} not in the list: ${skipped.slice(0, 3).join(', ')}${skipped.length > 3 ? '…' : ''}`);
  return { line, ios: target, uses, scanned: { sheets: read, inPage: facts.inline.length > 1, bytes }, notes };
}

// What differs between the devices: findings that some have and others do not.
export function differences(cells) {
  const kinds = new Map();
  for (const c of cells) for (const [k, n] of Object.entries(c.counts || {})) { if (!kinds.has(k)) kinds.set(k, []); kinds.get(k).push({ device: c.device, n, words: c.words[k] }); }
  const out = [];
  for (const [, list] of kinds) {
    if (list.length === cells.length) { const ns = list.map((l) => l.n); if (Math.max(...ns) === Math.min(...ns)) continue; out.push(`on every device, but not equally: ${list.map((l) => `${l.words} on ${l.device}`).join('; ')}`); continue; }
    out.push(`only on ${list.map((l) => l.device).join(' and ')}: ${list.map((l) => l.words).filter((w, i, a) => a.indexOf(w) === i).join(' / ')}`);
  }
  const wide = cells.filter((c) => c.overflow);
  if (wide.length && wide.length < cells.length) out.push(`the page is wider than the screen only on ${wide.map((c) => `${c.device} (by ${c.overflow} px)`).join(' and ')}: it scrolls sideways there`);
  else if (wide.length) out.push(`the page is wider than the screen on every device (${wide.map((c) => `${c.device} by ${c.overflow} px`).join(', ')})`);
  return out;
}

// The pictures next to each other at their true relative sizes, each under its name. Returns a page's HTML.
export function sheetHtml(cells) {
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const cols = cells.map((c) => `<figure style="margin:0"><figcaption style="font:600 15px system-ui,Arial,sans-serif;color:#111;margin:0 0 2px">${esc(c.device)}</figcaption>
<div style="font:12px system-ui,Arial,sans-serif;color:#555;margin:0 0 8px">${esc([c.role, `${c.window[0]}x${c.window[1]}`].filter(Boolean).join(', '))}</div>
<img src="data:image/jpeg;base64,${c.data}" width="${c.window[0]}" height="${c.window[1]}" style="display:block;border:1px solid #999;box-sizing:content-box"></figure>`).join('');
  return `<!doctype html><html><body style="margin:0;background:#f2f2f4"><div id="sheet" style="display:inline-flex;gap:24px;align-items:flex-start;padding:20px">${cols}</div></body></html>`;
}
