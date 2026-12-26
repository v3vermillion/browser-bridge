// Page health (docs/health.md), shared by live sessions and batch runs: what went wrong while a page was used,
// how long it took to load, and what an automated accessibility scan finds.
//
//   errors      console errors, uncaught script errors, requests that failed, answers with an HTTP error status;
//               watched in every window of the browser, counted from one step to the next
//   load        the browser's own record of the load (first byte, DOM ready, load, first paint), plus how many
//               requests it took and how many bytes came over the network
//   accessibility  axe-core's rules for WCAG 2.0/2.1/2.2 levels A and AA and its best practices
//
// Nothing here is on unless a run asks for it (a session started with --health, a job with "health": true):
// without it no page is watched, nothing is put into a page and results are what they were.
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

export const LIMITS = {
  kept: 400,          // events remembered in one run; counting goes on beyond that
  listed: 8,          // of each kind, spelled out in a step's result (all of them are in health.json)
  text: 300,          // characters of one message or address
  scanSeconds: 25,    // an accessibility scan that takes longer is given up
  rules: 12,          // broken rules spelled out in a step's result
  frames: 20,         // frames of a page the scan reaches into
};
export const A11Y_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'];
export const A11Y_NOTE = 'Automated scans catch only part of accessibility problems; absence of a violation is not proof of compliance.';

const oneLine = (e) => String((e && e.message) || e).split('\n')[0];
const cut = (s, n = LIMITS.text) => { s = String(s ?? ''); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };
// A request the browser gave up because nobody wanted the answer any more (the page moved on, a video was
// paused, a link turned into a download). Not something that went wrong.
const CANCELLED = /ERR_ABORTED|NS_BINDING_ABORTED|NS_ERROR_ABORT|NS_IMAGELIB_ERROR_FAILURE.*abort|cancell?ed/i;
const BROWSER_OWN = /^(edge|chrome|chrome-extension|chrome-error|devtools|about|moz-extension|webkit-extension):/i;
const FIREFOX_CORS = /^(Cross-Origin Request Blocked: )?The Same Origin Policy disallows reading the remote resource at /;
const KINDS = ['consoleErrors', 'pageErrors', 'failedRequests', 'httpErrors'];
const WORDS = { consoleErrors: ['console error', 'console errors'], pageErrors: ['uncaught script error', 'uncaught script errors'], failedRequests: ['failed request', 'failed requests'], httpErrors: ['HTTP error', 'HTTP errors'] };
const IMPACTS = ['critical', 'serious', 'moderate', 'minor'];

// An address without what follows "?" or "#": in a signed-in session that part can hold a token.
const bare = (u) => { try { const x = new URL(u); return /^(data|blob):/i.test(u) ? `${x.protocol}…` : `${x.origin === 'null' ? `${x.protocol}//` : x.origin}${x.pathname}`; } catch { return ''; } };
const seconds = (ms) => (ms >= 10000 ? `${Math.round(ms / 1000)} s` : ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms)} ms`);
const sizeWords = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : n >= 1024 ? `${Math.round(n / 1024)} KB` : `${n} bytes`);
const plural = (n, [one, many]) => `${n} ${n === 1 ? one : many}`;

// Runs in the page: the browser's own record of how this document loaded.
const readLoad = async () => {
  const out = { origin: performance.timeOrigin, address: location.href.split('#')[0], html: /^(text\/html|application\/xhtml\+xml)$/i.test(document.contentType || 'text/html') };
  const n = performance.getEntriesByType('navigation')[0];
  if (n) {
    Object.assign(out, { how: n.type, firstByte: n.responseStart, domReady: n.domContentLoadedEventEnd, load: n.loadEventEnd });
    if (n.responseStatus) out.status = n.responseStatus;
  }
  for (const p of performance.getEntriesByType('paint')) if (p.name === 'first-contentful-paint') out.firstPaint = p.startTime;
  const types = (typeof PerformanceObserver !== 'undefined' && PerformanceObserver.supportedEntryTypes) || [];
  if (types.includes('largest-contentful-paint')) {
    out.largestPaint = await new Promise((resolve) => {
      let last = null;
      try {
        const o = new PerformanceObserver((l) => { for (const e of l.getEntries()) last = e.startTime; });
        o.observe({ type: 'largest-contentful-paint', buffered: true });
        setTimeout(() => { for (const e of o.takeRecords()) last = e.startTime; o.disconnect(); resolve(last); }, 60);
      } catch { resolve(null); }
    });
  } else out.noLargestPaint = true;
  return out;
};

let axeSource = null, axeVersion = null;
const axe = () => {
  if (!axeSource) {
    axeSource = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
    try { axeVersion = require('axe-core/package.json').version; } catch { axeVersion = (axeSource.match(/axe v([\d.]+)/) || [])[1] || null; }
  }
  return axeSource;
};

// The accessibility scan, on the page as it is now (an open menu or dialog is scanned open). The scanner is put
// into the page for the scan and taken out again; it is handed over through the browser's own channel and not as
// a <script> element, so a page's content security policy does not stop it and the page's markup is not changed.
export async function scanAccessibility(page, { tags = A11Y_TAGS, timeoutSeconds = LIMITS.scanSeconds } = {}) {
  const src = axe();
  const frames = page.frames().slice(0, LIMITS.frames);
  const had = await page.evaluate(() => typeof window.axe !== 'undefined' && !!window.axe && typeof window.axe.run === 'function').catch(() => false);
  const put = [];
  if (!had) {
    for (const f of frames) {
      try { await f.evaluate(src); put.push(f); } catch { /* a frame that is gone, or one no script can enter */ }
    }
    if (!put.includes(page.mainFrame())) throw new Error('the scanner could not be put into this page');
  }
  let timer;
  try {
    const run = page.evaluate(async (values) => {
      const r = await window.axe.run(document, { runOnly: { type: 'tag', values }, resultTypes: ['violations', 'incomplete'] });
      return { violations: r.violations, incomplete: r.incomplete, passes: r.passes.length, inapplicable: r.inapplicable.length, engine: r.testEngine && r.testEngine.version };
    }, tags);
    run.catch(() => {});
    const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`the scan took more than ${timeoutSeconds} s on this page and was given up`)), timeoutSeconds * 1000); });
    const r = await Promise.race([run, late]);
    return {
      scanner: `axe-core ${r.engine || axeVersion || ''}`.trim(),
      rules: 'WCAG 2.0, 2.1 and 2.2 levels A and AA, and best practices',
      note: A11Y_NOTE,
      violations: r.violations.map((v) => ({
        id: v.id, impact: v.impact, help: v.help, helpUrl: v.helpUrl, count: v.nodes.length,
        examples: v.nodes.slice(0, 8).map((n) => ({ target: n.target.join(' '), html: n.html.slice(0, 200), why: (n.failureSummary || '').slice(0, 300) })),
      })),
      incompleteNeedsReview: r.incomplete.map((v) => ({ id: v.id, help: v.help, count: v.nodes.length })),
      passesCount: r.passes,
    };
  } finally {
    clearTimeout(timer);
    for (const f of put) f.evaluate(() => { try { delete window.axe; } catch { window.axe = undefined; } }).catch(() => {});
  }
}

// A scan in a few words and numbers, for a step's result. `texts: false` leaves out everything taken from the page.
export function accessibilityInShort(scan, { texts = true } = {}) {
  const order = (v) => { const i = IMPACTS.indexOf(v.impact); return i < 0 ? IMPACTS.length : i; };
  const sorted = [...scan.violations].sort((a, b) => order(a) - order(b) || b.count - a.count);
  const byImpact = {};
  for (const v of sorted) byImpact[v.impact || 'unknown'] = (byImpact[v.impact || 'unknown'] || 0) + 1;
  const out = {
    rulesBroken: sorted.length, elements: sorted.reduce((n, v) => n + v.count, 0), byImpact,
    rules: sorted.slice(0, LIMITS.rules).map((v) => ({ id: v.id, impact: v.impact, help: v.help, elements: v.count, ...(texts ? { examples: v.examples.slice(0, 3).map((e) => e.target) } : {}) })),
    needsReview: scan.incompleteNeedsReview.length, rulesPassed: scan.passesCount, scanner: scan.scanner, note: scan.note,
  };
  if (sorted.length > LIMITS.rules) out.moreRules = sorted.length - LIMITS.rules;
  return out;
}

export function accessibilityLine(a) {
  if (!a) return '';
  if (a.error) return `accessibility: not scanned (${a.error})`;
  if (!a.rulesBroken) return `accessibility: no rule broken that a scan can find${a.needsReview ? ` (${a.needsReview} to check by hand)` : ''}`;
  const by = IMPACTS.filter((k) => a.byImpact[k]).map((k) => `${a.byImpact[k]} ${k}`);
  return `accessibility: ${plural(a.rulesBroken, ['rule', 'rules'])} broken on ${plural(a.elements, ['element', 'elements'])}${by.length ? ` (${by.join(', ')})` : ''}`;
}

export class Health {
  // isBlocked(url): a request the tool itself stopped (write blocking); what follows from that is not the site's.
  constructor({ isBlocked = () => false } = {}) {
    this.isBlocked = isBlocked;
    this.events = []; this.seen = 0; this.dropped = 0;
    this.watched = new WeakSet();
    this.pages = new WeakMap();   // per window: requests and bytes since its last navigation
    this.loads = new Map();       // per document (its time origin): the load as it stood before the tool touched the page
    this.pending = new Set();
  }

  add(kind, e) {
    this.seen++;
    if (this.events.length >= LIMITS.kept) { this.dropped++; return; }
    this.events.push({ n: this.seen, kind, ...e });
  }

  stat(page) {
    let s = this.pages.get(page);
    if (!s) { s = { requests: 0, bytes: 0, unsized: 0 }; this.pages.set(page, s); }
    return s;
  }

  pageOf(request) { try { return request.frame().page(); } catch { return null; } }

  // Every window of this browser, those a page opens later included.
  watch(context) {
    if (this.watched.has(context)) return;
    this.watched.add(context);
    context.on('console', (m) => {
      try {
        if (m.type() !== 'error') return;
        const loc = m.location() || {};
        if (BROWSER_OWN.test(loc.url || '')) return;
        this.add('console', { text: cut(m.text()), url: loc.url || '', line: loc.lineNumber || 0 });
      } catch { /* a window that closed meanwhile */ }
    });
    context.on('weberror', (w) => {
      try {
        const err = w.error();
        const where = String((err && err.stack) || '').match(/((?:https?|file):\/\/[^\s)]+?):(\d+):\d+/);
        this.add('page', { text: cut(oneLine(err)), url: where ? where[1] : '', line: where ? Number(where[2]) : 0 });
      } catch {}
    });
    context.on('request', (r) => {
      try {
        if (BROWSER_OWN.test(r.url())) return;
        const p = this.pageOf(r);
        if (!p) return;
        if (r.isNavigationRequest() && r.frame() === p.mainFrame() && !r.redirectedFrom()) this.pages.set(p, { requests: 0, bytes: 0, unsized: 0 });
        this.stat(p).requests++;
      } catch {}
    });
    context.on('requestfinished', (r) => {
      const p = this.pageOf(r);
      if (!p || BROWSER_OWN.test(r.url())) return;
      const s = this.stat(p);
      const job = r.sizes().then((z) => { const n = Math.max(z.responseBodySize, 0) + Math.max(z.responseHeadersSize, 0); if (n > 0) s.bytes += n; else s.unsized++; }, () => { s.unsized++; }).finally(() => this.pending.delete(job));
      this.pending.add(job);
    });
    context.on('requestfailed', (r) => {
      try {
        const url = r.url();
        if (BROWSER_OWN.test(url)) return;
        const error = (r.failure() && r.failure().errorText) || '';
        this.add('failed', { method: r.method(), url: cut(url), full: url, error: cut(error, 120), type: r.resourceType(), cancelled: CANCELLED.test(error) });
      } catch {}
    });
    context.on('response', (r) => {
      try {
        if (r.status() < 400 || BROWSER_OWN.test(r.url())) return;
        const q = r.request();
        this.add('http', { status: r.status(), method: q.method(), url: cut(r.url()), full: r.url(), type: q.resourceType() });
      } catch {}
    });
  }

  mark() { return this.seen; }

  // What happened after `mark`, sorted into what counts and what does not.
  //   describeOnly: a signed-in session whose results are public. Message texts and what follows "?" in an address
  //   are left out, because either can hold something of the account.
  since(mark = 0, { describeOnly = false } = {}) {
    const all = this.events;
    const requestUrls = new Set(all.filter((e) => e.kind === 'failed' || e.kind === 'http').map((e) => e.full));
    const anyBlocked = all.some((e) => e.kind === 'failed' && this.isBlocked(e.full));
    const out = { consoleErrors: [], pageErrors: [], failedRequests: [], httpErrors: [] };
    const not = { causedByBlocking: 0, cancelled: 0, saidTwice: 0 };
    const at = (e) => (e.url ? `${describeOnly ? bare(e.url) : cut(e.url)}${e.line ? `:${e.line}` : ''}` : '');
    for (const e of all) {
      if (e.n <= mark) continue;
      if (e.kind === 'console' || (e.kind === 'page' && !e.url && FIREFOX_CORS.test(e.text))) {
        // The browser's own line about a request: when the tool stopped that request it is the tool's doing, and
        // when the request is listed below it would be the same thing said twice.
        // (Chromium and WebKit: "Failed to load resource", placed at the request's address. Firefox: "Cross-Origin
        // Request Blocked ... CORS request did not succeed" for a request that could not connect, with the address
        // in the text; the installed Firefox hands that line over as a script error, which it is not.)
        const about = /^Failed to load resource/i.test(e.text) ? e.url : (/The Same Origin Policy disallows reading the remote resource at (\S+?)\. \(Reason: CORS request did not succeed\)/.exec(e.text) || [])[1];
        if (this.isBlocked(e.url) || (about && this.isBlocked(about)) || (anyBlocked && /^Failed to load resource: net::ERR_FAILED/.test(e.text))) { not.causedByBlocking++; continue; }
        if (about && requestUrls.has(about)) { not.saidTwice++; continue; }
        out.consoleErrors.push(describeOnly ? { at: at(e) } : { text: e.text, at: at(e) });
      } else if (e.kind === 'page') {
        out.pageErrors.push(describeOnly ? { at: at(e) } : { text: e.text, at: at(e) });
      } else if (e.kind === 'failed') {
        if (this.isBlocked(e.full)) { not.causedByBlocking++; continue; }
        if (e.cancelled) { not.cancelled++; continue; }
        out.failedRequests.push({ method: e.method, url: describeOnly ? bare(e.full) : e.url, error: e.error, type: e.type });
      } else if (e.kind === 'http') {
        out.httpErrors.push({ status: e.status, method: e.method, url: describeOnly ? bare(e.full) : e.url, type: e.type });
      }
    }
    const counts = Object.fromEntries(KINDS.map((k) => [k, out[k].length]));
    const notCounted = Object.fromEntries(Object.entries(not).filter(([, v]) => v));
    return { ...out, counts, notCounted, withheld: describeOnly, dropped: this.dropped };
  }

  // To be called once a page has loaded and before the tool does anything to it (it scrolls through a page to make
  // late pictures load, which would move the "largest paint" the browser reports).
  async noteLoad(page) {
    try {
      const t = await page.evaluate(readLoad);
      if (this.loads.size > 50) this.loads.delete(this.loads.keys().next().value);
      this.loads.set(t.origin, t);
      return t;
    } catch { return null; }
  }

  // The load of the document the window shows now; `fresh` says whether it is a different document from `before`.
  async load(page, before = null) {
    let now;
    try { now = await page.evaluate(readLoad); } catch (e) { return { error: oneLine(e) }; }
    await Promise.allSettled([...this.pending]);
    const first = this.loads.get(now.origin);
    const s = this.stat(page);
    const ms = (v) => (typeof v === 'number' && v > 0 ? Math.round(v) : null);
    const t = {
      origin: now.origin, address: now.address, html: now.html, fresh: before === null || before !== now.origin,
      how: now.how || null, firstByteMs: ms(now.firstByte), domReadyMs: ms(now.domReady), loadMs: ms(now.load), firstPaintMs: ms(now.firstPaint),
      largestPaintMs: ms(first && first.largestPaint != null ? first.largestPaint : now.largestPaint),
      requests: s.requests, transferredBytes: s.bytes,
    };
    if (now.status) t.status = now.status;
    const missing = [];
    if (now.noLargestPaint) missing.push('largest paint (this browser does not report it)');
    else if (t.largestPaintMs === null) missing.push('largest paint (the browser reported none for this page)');
    if (t.firstPaintMs === null) missing.push('first paint (the browser reported none)');
    if (t.loadMs === null) missing.push('load (the page had not finished loading)');
    if (missing.length) t.notMeasured = missing;
    if (s.unsized) t.bytesNote = `${plural(s.unsized, ['answer', 'answers'])} without a size the browser could give (from its cache, or cut short): the bytes are a lower bound`;
    return t;
  }
}

export function loadLine(t) {
  if (!t || t.error) return '';
  const parts = [];
  if (t.loadMs !== null) parts.push(`loaded in ${seconds(t.loadMs)}`);
  else if (t.domReadyMs !== null) parts.push(`DOM ready in ${seconds(t.domReadyMs)}, still loading`);
  const more = [];
  if (t.firstByteMs !== null) more.push(`first byte ${seconds(t.firstByteMs)}`);
  if (t.firstPaintMs !== null) more.push(`first paint ${seconds(t.firstPaintMs)}`);
  if (t.largestPaintMs !== null) more.push(`largest paint ${seconds(t.largestPaintMs)}`);
  if (t.requests) more.push(`${plural(t.requests, ['request', 'requests'])}${t.transferredBytes ? `, ${sizeWords(t.transferredBytes)}${t.bytesNote ? ' or more' : ''}` : ''}`);
  if (!parts.length && !more.length) return '';
  return `${parts.join(', ') || 'load'}${more.length ? ` (${more.join(', ')})` : ''}`;
}

export function errorsLine(counts, notCounted = {}) {
  const said = KINDS.filter((k) => counts[k]).map((k) => plural(counts[k], WORDS[k]));
  const aside = [];
  if (notCounted.causedByBlocking) aside.push(`${notCounted.causedByBlocking} caused by the tool stopping a request that sends data, not counted`);
  if (notCounted.cancelled) aside.push(`${notCounted.cancelled} cancelled by the browser, not counted`);
  return `${said.length ? said.join(', ') : 'no errors'}${aside.length ? ` (${aside.join('; ')})` : ''}`;
}

export const LOAD_NOTE = "times are this browser's own record of the load, on the machine that ran it (a GitHub machine in a data centre, on a fast connection, with an empty cache): they compare one version of a page with another, and are not what a person on a phone connection waits";
export const WITHHELD_NOTE = 'this session is signed in and its results are public: the text of messages and what follows "?" in addresses are left out, because either can hold something of the account (a private session, --private, gets them in full)';

// One step's health, in the shape a result carries (health.json holds every entry; the result the first few).
export function inShort(full) {
  const out = { line: full.line, since: full.since };
  const total = KINDS.reduce((n, k) => n + full.counts[k], 0);
  if (total) out.counts = full.counts;
  for (const k of KINDS) {
    if (!full[k].length) continue;
    out[k] = full[k].slice(0, LIMITS.listed);
    if (full[k].length > LIMITS.listed) out[`${k}More`] = full[k].length - LIMITS.listed;
  }
  if (Object.keys(full.notCounted).length) out.notCounted = full.notCounted;
  if (full.session) out.session = full.session;
  if (full.load) out.load = full.load;
  if (full.accessibility) out.accessibility = full.accessibility;
  if (full.withheld) out.withheld = full.withheld;
  if (full.dropped) out.dropped = full.dropped;
  return out;
}

// Several steps' reports as one (a batch run on Windows opens a page in more than one step).
export function mergeReports(reports, since = 'the page was opened') {
  const out = { since, counts: Object.fromEntries(KINDS.map((k) => [k, 0])), notCounted: {} };
  for (const k of KINDS) out[k] = [];
  for (const r of reports) {
    if (!r) continue;
    for (const k of KINDS) { out[k].push(...(r[k] || [])); out.counts[k] += (r.counts && r.counts[k]) || 0; }
    for (const [k, v] of Object.entries(r.notCounted || {})) out.notCounted[k] = (out.notCounted[k] || 0) + v;
    if (r.load) out.load = r.load;
    if (r.accessibility && (r.accessibility.rules || r.accessibility.error)) out.accessibility = r.accessibility;
    if (r.withheld) out.withheld = r.withheld;
  }
  out.line = [errorsLine(out.counts, out.notCounted), loadLine(out.load), accessibilityLine(out.accessibility)].filter(Boolean).join('; ');
  return out;
}
