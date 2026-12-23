// Several windows and tabs in one session (docs/tabs.md).
//
//   tabs                 which tabs are open, and which one is in front
//   tab 2                look at tab 2 (the one in front before is told that it is hidden, as a browser does)
//   tab new [ADDRESS]    the person opens another tab (on this page's address unless one is given)
//   tab close [N]        close the tab in front, or tab N
//
// A tab that the page opens (a link with target="_blank", window.open) comes to the front as it does for a
// person, and the result says so. One that the page opens without a tap or click is what a browser's pop-up
// blocker stops: it is closed and reported. Tabs share the session's cookies and storage, as in one browser.
//
// This module keeps the list; the session decides what is in front (session.mjs).

// Steps in which a person touches the page: what a page opens then, a browser lets through.
export const GESTURES = new Set(['click', 'tap', 'press', 'fill', 'human', 'longpress', 'drag', 'keys', 'signin', 'upload', 'download', 'back', 'edgeswipe', 'share', 'watch']);
// How long after a tap a page may still open a window (Chrome and Firefox: about five seconds).
export const ACTIVATION_MS = 5000;
// Safari is stricter: about a second.
export const SAFARI_MS = 1500;
export const MAX_TABS = 8;
// A page of the browser itself, not one a person has as a tab: Edge's Downloads panel (edge://downloads-hub), which
// Edge opens over the window when a file arrives, the developer tools, an extension's page.
export const ownPage = (url) => /^(edge|chrome|chrome-untrusted|chrome-extension|devtools|moz-extension|webkit-extension):/i.test(String(url || ''));

export class Tabs {
  constructor() { this.list = []; this.n = 0; this.events = []; this.context = null; }

  // A new browser window (a new device, a restart): the tabs of the old one are gone with it.
  // Returns how many other tabs were lost.
  // The browser window is about to be closed (before a new one is opened).
  leaving() { this.lost = Math.max(this.list.length - 1, 0); this.context = null; this.list = []; this.events = []; }
  watch(context) {
    const lost = this.lost || 0;
    this.lost = 0; this.list = []; this.n = 0; this.events = []; this.context = context;
    for (const p of context.pages()) this.add(p, context);
    context.on('page', (p) => this.add(p, context));
    return lost;
  }
  add(p, context) {
    if (context !== this.context || this.list.some((t) => t.page === p)) return null;
    if (ownPage(p.url())) return null;
    const t = { n: ++this.n, page: p, by: 'page', at: Date.now(), loadedAt: 0, hidden: false, quiet: false };
    this.list.push(t);
    this.events.push({ kind: 'opened', t });
    // A new document has no tap of its own yet: what it opens by itself is a pop-up.
    p.on('domcontentloaded', () => { t.loadedAt = Date.now(); });
    p.on('close', () => {
      const i = this.list.indexOf(t);
      if (i < 0 || context !== this.context) return;
      this.list.splice(i, 1);
      t.closedAt = Date.now();
      if (!t.quiet) this.events.push({ kind: 'closed', t });
    });
    return t;
  }
  // A tab the session itself opened: no news.
  adopt(p) {
    const t = this.of(p) || this.add(p, this.context);
    if (!t) return null;
    t.by = 'session';
    this.events = this.events.filter((e) => e.t !== t);
    return t;
  }
  // Not a tab after all (a page of the browser itself): forgotten without news, and left open.
  drop(t) { t.quiet = true; const i = this.list.indexOf(t); if (i >= 0) this.list.splice(i, 1); this.events = this.events.filter((e) => e.t !== t); }
  of(p) { return this.list.find((t) => t.page === p) || null; }
  number(n) { return this.list.find((t) => t.n === Number(n)) || null; }
  take() { const e = this.events; this.events = []; return e; }
  // Close without news (the session closes it itself).
  async close(t) { t.quiet = true; await t.page.close().catch(() => {}); const i = this.list.indexOf(t); if (i >= 0) this.list.splice(i, 1); }

  async describe(front) {
    const out = [];
    for (const t of this.list) {
      const title = await t.page.title().catch(() => '');
      out.push({ tab: t.n, title: title.slice(0, 80), address: t.page.url(), front: t.page === front, openedBy: t.by === 'session' ? 'the session' : 'the page' });
    }
    return out;
  }
}

const name = (d) => `tab ${d.tab}${d.title ? ` "${d.title}"` : ''} (${d.address})`;
export function tabsLine(list) {
  const front = list.find((d) => d.front), behind = list.filter((d) => !d.front);
  if (list.length === 1) return `1 tab open: ${name(list[0])}`;
  return `${list.length} tabs open; in front: ${front ? name(front) : 'none'}; behind: ${behind.map(name).join(', ')}`;
}
