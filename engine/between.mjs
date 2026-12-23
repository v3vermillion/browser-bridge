// Nothing missed between steps (docs/between.md).
//
// A picture is taken when a step ends. Whatever came and went before that picture, or after it and before the next
// one, would never be seen: a toast ("Added. Undo"), a spinner, a text that was wrong for half a second, a layout
// that jumped. This module watches the page the whole time and reports those with the next result:
//
//   came and went     something appeared on the screen and was gone again before the picture
//   text changed twice  a text that was shown only in between ("Saving..." between "Save" and "Saved")
//   was there at first  something the page showed when it loaded and then took away (a placeholder, a wrong number)
//   went              something that was in the last picture and has gone by itself, with how long it stayed
//   takes turns       several things shown one after another in the same place (a carousel)
//   keeps changing    a text that changes for ever (a clock): one line, not one per change
//   jumped            the layout moved without being touched (the browser's own measure, where it has one)
//
// The page side notes what happens; this side takes a picture the moment something appears, and keeps it only if
// the thing has gone by the time the step's own picture is taken. Shared by every mode that drives a real page.

export const LIMITS = { pictures: 10, listed: 10, text: 110, tracked: 60, hidden: 4000, initial: 250 };

// Runs in the page, in its main document, from before the page's own scripts.
export const betweenInPage = (opts) => {
  if (window.__bridgeBetween || window.top !== window) return;
  const S = (window.__bridgeBetween = { on: true, lastCollect: 0, startedAt: Date.now() });
  // How long something was on the screen is measured on a clock that the session's "clock" step does not move:
  // the browser's own performance.now, taken here, before the session's clock can put its own in its place (this
  // script is put into the page first). Date and the page's performance.now() are the page's clock and jump with it.
  // (The document's timeline will not do: without anything to draw it stands still in Firefox and headless Chromium.)
  // wall() is the page's own clock: when the two disagree, the session moved the clock meanwhile, and the result
  // gives both.
  const ownNow = (() => { try { const p = performance, f = p.now; f.call(p); return () => f.call(p); } catch { return null; } })();
  const steady = () => (ownNow ? ownNow() + 1 : Date.now());   // never 0: 0 means "not yet" below
  const wall = () => Date.now();
  const moved = (ms, sinceWall) => { const by = wall() - sinceWall; return ownNow && Math.abs(by - ms) > 2000 ? { clockMs: Math.round(by) } : {}; };
  const send = (kind, data) => { try { window.__bridgeBetweenTell && window.__bridgeBetweenTell({ kind, ...data }); } catch {} };
  const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  const short = (s) => { s = clean(s); return s.length > opts.text ? `${s.slice(0, opts.text - 1)}…` : s; };
  const own = (n) => !!(n.id && /^__bridge/.test(n.id)) || !!(n.closest && n.closest('[id^="__bridge"]'));
  const skip = (n) => n.nodeType !== 1 || /^(SCRIPT|STYLE|LINK|META|TITLE|HEAD|NOSCRIPT|TEMPLATE|BR|WBR|SOURCE|TRACK|PARAM|BASE)$/.test(n.tagName) || own(n) || !!(n.closest && n.closest('head'));
  const describe = (n) => {
    let d = n.tagName.toLowerCase() + (n.id ? `#${n.id}` : '') + (typeof n.className === 'string' && n.className.trim() ? `.${n.className.trim().split(/\s+/).slice(0, 2).join('.')}` : '');
    const role = n.getAttribute('role');
    if (role) d += `[role=${role}]`;
    return d;
  };
  const words = (n) => short(n.getAttribute('aria-label') || n.innerText || n.getAttribute('alt') || n.getAttribute('title') || (n.querySelector && n.querySelector('[aria-label]') ? n.querySelector('[aria-label]').getAttribute('aria-label') : ''));
  // What kind of thing it is, where the page says so itself.
  const kindOf = (n) => {
    const sig = `${n.getAttribute('role') || ''} ${typeof n.className === 'string' ? n.className : ''} ${n.id || ''} ${n.getAttribute('aria-busy') === 'true' ? 'busy' : ''} ${n.tagName}`.toLowerCase();
    if (/progressbar|spinner|spinning|loading|loader|skeleton|shimmer|busy|\bprogress\b/.test(sig)) return 'loading indicator';
    if (/\balert\b|status|toast|snackbar|notification|banner|\blog\b/.test(sig) || n.getAttribute('aria-live')) return 'message';
    if (/dialog|modal|popover|tooltip|menu|sheet|drawer/.test(sig)) return 'panel';
    return '';
  };
  const fast = typeof Element.prototype.checkVisibility === 'function';
  const shown = (n) => {
    if (!n.isConnected) return false;
    if (fast) { if (!n.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false; } else {
      for (let e = n; e && e.nodeType === 1; e = e.parentElement) { const s = getComputedStyle(e); if (s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) < 0.05) return false; }
    }
    const r = n.getBoundingClientRect();
    return r.width >= 3 && r.height >= 3 ? r : false;
  };
  const inView = (r) => r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
  const box = (r) => [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)];

  const hidden = new Set();      // elements known to be in the page but not shown: one of them showing is an appearance
  const live = new Map();        // element -> what is shown now and being followed
  const texts = new Map();       // element -> { text, since } for texts that changed
  let nextId = 1, dirty = false, timer = null, loadedAt = 0, loadedWall = 0, overflow = 0, quiet = false;

  const follow = (n, r, origin) => {
    for (let p = n.parentElement; p; p = p.parentElement) if (live.has(p) && live.get(p).origin === origin) return;   // inside something already followed
    let following = 0;
    for (const x of live.values()) if (x.origin !== 'initial') following++;
    if (following >= opts.tracked) { overflow++; return; }
    const rec = { id: nextId++, at: steady(), wall: wall(), origin, element: describe(n), kind: kindOf(n), text: words(n), box: box(r), seen: inView(r) };
    live.set(n, rec);
    for (const [e] of live) if (e !== n && n.contains(e) && live.get(e).origin === origin) live.delete(e);
    if (rec.seen && origin !== 'initial' && !quiet) send('seen', { ids: [...live.values()].filter((x) => x.seen && x.origin !== 'initial').map((x) => x.id) });
  };
  const gone = (n, rec, how) => {
    live.delete(n);
    if (n.isConnected) hidden.add(n);
    if (!rec.seen) return;       // it was never on the screen: nobody could have seen it
    send('done', { id: rec.id, origin: rec.origin, element: rec.element, what: rec.kind, text: rec.text, box: rec.box, shownMs: Math.round(steady() - rec.at), ...moved(steady() - rec.at, rec.wall), how, inPicture: rec.at <= S.lastCollect });
  };
  // A look at everything followed: what has shown itself, what has gone. The timer looks ten times a second, and
  // the end of a step looks itself (collect) instead of trusting that the timer has run: a page busy with its own
  // work runs timers late, and what went just before the step's picture would then pass as still being there.
  const look = () => {
    if (dirty) {
      dirty = false;
      for (const n of hidden) {
        if (!n.isConnected) { hidden.delete(n); continue; }
        const r = shown(n);
        if (r) { hidden.delete(n); follow(n, r, 'shown'); }
      }
    }
    for (const [n, rec] of live) {
      const r = shown(n);
      if (!r) { gone(n, rec, n.isConnected ? 'hidden' : 'removed'); continue; }
      if (!rec.seen && inView(r)) { rec.seen = true; rec.box = box(r); if (rec.origin !== 'initial' && !quiet) send('seen', { ids: [rec.id] }); }
      else if (inView(r)) rec.box = box(r);
      // Its words may still be arriving (a toast filled in after it is shown). Once it is in a picture, or for what
      // the page showed at first, the words are the ones seen then.
      if (rec.origin !== 'initial' && rec.at > S.lastCollect) {
        const t = words(n);
        if (t && t.length >= rec.text.length) rec.text = t;
        if (!rec.kind) rec.kind = kindOf(n);
      }
    }
  };
  const tick = () => {
    timer = null;
    if (!S.on) return;
    look();
    if (live.size || dirty) arm();
  };
  const arm = () => { if (!timer) timer = setTimeout(tick, 100); };

  const textChanged = (el, before) => {
    if (!el || el.nodeType !== 1 || own(el) || !S.on) return;
    for (let p = el; p; p = p.parentElement) { const f = live.get(p); if (f && f.origin !== 'initial') return; }   // part of something followed as a whole
    const now = steady(), after = clean(el.innerText !== undefined ? el.innerText : el.textContent);
    before = clean(before);
    const known = texts.get(el);
    // What the element said before this change, and since when: since the change before it, or since the page loaded.
    const prev = known || (before && loadedAt && loadedAt > S.lastCollect ? { text: before, since: loadedAt, wall: loadedWall, first: true } : null);
    if (prev && prev.text && prev.text !== after && prev.since > S.lastCollect) {
      const r = shown(el);
      if (r && inView(r)) send('text', { element: describe(el), text: short(prev.text), became: short(after), shownMs: Math.round(now - prev.since), ...moved(now - prev.since, prev.wall), box: box(r), first: !!prev.first });
    }
    if (!known || known.text !== after) texts.set(el, { text: after, since: now, wall: wall() });
    if (texts.size > 400) texts.delete(texts.keys().next().value);
  };

  const mo = new MutationObserver((list) => {
    if (!S.on || document.readyState === 'loading') return;
    for (const m of list) {
      if (m.type === 'childList') {
        let textBefore = null;
        for (const n of m.removedNodes) {
          if (n.nodeType === 3) textBefore = (textBefore || '') + n.textContent;
          else if (n.nodeType === 1) { const rec = live.get(n); if (rec) gone(n, rec, 'removed'); for (const [e, x] of live) if (n.contains(e)) gone(e, x, 'removed'); }
        }
        let textAdded = false;
        for (const n of m.addedNodes) {
          if (n.nodeType === 3) { textAdded = true; continue; }
          if (skip(n)) continue;
          const r = shown(n);
          if (r) follow(n, r, 'added');
          else if (hidden.size < opts.hidden) hidden.add(n);
        }
        if ((textAdded || textBefore !== null) && m.target.nodeType === 1 && !skip(m.target)) {
          // The element's own text was replaced: what it said before is what was taken out of it.
          const stays = [...m.target.childNodes].filter((c) => ![...m.addedNodes].includes(c)).map((c) => c.textContent).join('');
          textChanged(m.target, textBefore !== null ? stays + textBefore : null);
        }
      } else if (m.type === 'characterData') {
        const el = m.target.parentElement;
        if (el && !skip(el)) textChanged(el, el.childNodes.length === 1 ? m.oldValue : null);
      } else dirty = true;
    }
    arm();
  });
  const start = () => {
    mo.observe(document.documentElement, { subtree: true, childList: true, characterData: true, characterDataOldValue: true, attributes: true, attributeFilter: ['class', 'style', 'hidden', 'aria-hidden', 'open', 'data-state', 'data-show', 'data-visible', 'data-open'] });
  };
  // What is in the page but not shown (a toast kept ready, a closed dialog): one of these showing is an appearance.
  S.census = () => {
    hidden.clear();
    if (!document.body) return;
    let n = 0;
    for (const e of document.body.querySelectorAll('*')) {
      if (++n > 20000 || hidden.size >= opts.hidden) break;
      if (skip(e) || live.has(e)) continue;
      if (fast ? !e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) : !shown(e)) hidden.add(e);
    }
  };
  // What the page shows when it has just loaded: if the page takes it away again before the first picture, it was
  // a placeholder or a wrong first value, and nobody would know.
  const initial = () => {
    loadedAt = steady(); loadedWall = wall();
    S.census();
    if (!document.body) return;
    let n = 0;
    for (const e of document.body.querySelectorAll('*')) {
      if (n >= opts.initial) break;
      if (skip(e)) continue;
      let ownText = '';
      for (const c of e.childNodes) if (c.nodeType === 3) ownText += c.textContent;
      const marked = kindOf(e) === 'loading indicator';
      if (!clean(ownText) && !marked) continue;
      const r = shown(e);
      if (!r || !inView(r)) continue;
      n++;
      live.set(e, { id: nextId++, at: loadedAt, wall: loadedWall, origin: 'initial', element: describe(e), kind: kindOf(e), text: words(e), box: box(r), seen: true });
    }
    if (n) send('seen', { ids: [0] });   // a picture of the page as it first showed itself (0: the load)
    arm();
  };
  // The step's own picture has been taken: what is shown now is in it.
  S.collect = () => {
    quiet = true;                // no picture is asked for here: the step's own has just been taken
    try { look(); } finally { quiet = false; }
    S.lastCollect = steady();
    for (const [n, rec] of live) if (rec.origin === 'initial') live.delete(n);
    const still = [...live.values()].filter((x) => x.seen).map((x) => ({ id: x.id, element: x.element, what: x.kind, text: x.text, box: x.box, shownMs: Math.round(steady() - x.at) }));
    const over = overflow; overflow = 0;
    S.census();
    return { still, overflow: over, jumps: typeof PerformanceObserver === 'function' && (PerformanceObserver.supportedEntryTypes || []).includes('layout-shift') };
  };

  // The layout moving without being touched, as the browser itself measures it (Chromium and Edge).
  try {
    if ((PerformanceObserver.supportedEntryTypes || []).includes('layout-shift')) {
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) {
          if (e.hadRecentInput || e.value < 0.005 || !S.on) continue;
          const moved = [];
          for (const s of (e.sources || []).slice(0, 4)) {
            const n = s.node && s.node.nodeType === 3 ? s.node.parentElement : s.node;
            if (!n || n.nodeType !== 1 || own(n)) continue;
            const a = s.previousRect, b = s.currentRect;
            moved.push({ element: describe(n), text: /^(HTML|BODY|MAIN)$/.test(n.tagName) ? '' : words(n), from: [Math.round(a.x), Math.round(a.y)], to: [Math.round(b.x), Math.round(b.y)], size: [Math.round(b.width), Math.round(b.height)] });
          }
          // What had just appeared is the likely cause: a banner put in above the content, a picture that got its size late.
          const now = steady(), cause = [...live.values()].filter((x) => x.origin !== 'initial' && now - x.at < 700).pop();
          send('jump', { value: +e.value.toFixed(3), moved, cause: cause ? { element: cause.element, text: cause.text, what: cause.kind } : null });
        }
      }).observe({ type: 'layout-shift', buffered: true });
    }
  } catch {}

  if (document.readyState === 'loading') addEventListener('DOMContentLoaded', () => { start(); initial(); }, { once: true });
  else { start(); S.census(); }
};

const secs = (ms) => (ms < 950 ? `${(Math.max(ms, 50) / 1000).toFixed(1)} s` : `${(ms / 1000).toFixed(1)} s`);
// The same span on the page's own clock, when the session moved that clock meanwhile ("clock forward 2h").
const span = (ms) => { const a = Math.abs(ms) / 1000; return a < 90 ? `${Math.round(a)} s` : a < 5400 ? `${Math.round(a / 60)} min` : a < 172800 ? `${+(a / 3600).toFixed(1)} h` : `${Math.round(a / 86400)} days`; };
const onClock = (e) => (e.clockMs ? ` of real time (${span(e.clockMs)}${e.clockMs < 0 ? ' back' : ''} on the page's clock, which the session moved)` : '');
const named = (e) => `${e.text ? `"${e.text}"` : e.what ? `a ${e.what}` : 'something with no text'} (${e.what && e.text ? `${e.what}, ` : ''}${e.element})`;
const dir8 = (dx, dy) => [Math.abs(dy) >= 2 ? `${Math.abs(dy)} px ${dy > 0 ? 'down' : 'up'}` : '', Math.abs(dx) >= 2 ? `${Math.abs(dx)} px ${dx > 0 ? 'right' : 'left'}` : ''].filter(Boolean).join(' and ');

// One event in words.
export function inWords(e) {
  const where = e.box ? ` at ${e.box[0]},${e.box[1]}, ${e.box[2]}x${e.box[3]} px` : '';
  switch (e.kind) {
    case 'came-and-went': return `came and went: ${named(e)}${where}, on the screen for ${secs(e.shownMs)}${onClock(e)}, ${e.when}`;
    case 'went': return `went${e.byItself ? ' by itself' : ''}: ${named(e)}${where} was in ${e.inPictureOf === null ? 'the last picture' : `the picture of step ${e.inPictureOf}`} and has gone, ${secs(e.shownMs)}${onClock(e)} after it appeared`;
    case 'at-first': return `there at first, then taken away: ${named(e)}${where}, ${secs(e.shownMs)}${onClock(e)} after the page loaded`;
    case 'text': return `text shown only in between: "${e.text}" (${e.element})${where} for ${secs(e.shownMs)}${onClock(e)}${e.first ? ' from when the page loaded' : ''}, then "${e.became}"; ${e.when}`;
    case 'takes-turns': return `takes turns: ${e.times} things were shown one after another${where} (a carousel or rotating banner)${e.others && e.others.length ? `, among them ${e.others.map((t) => `"${t}"`).join(', ')}` : ''}`;
    case 'repeats': return `keeps changing: ${e.element}${where} changed ${e.times} times (a clock, counter or rotating banner); last "${e.text}"`;
    case 'jump': return `the layout jumped${e.times > 1 ? ` ${e.times} times` : ''} without being touched (shift score ${e.value}), ${e.when}${e.cause ? `, when ${named(e.cause)} appeared` : ''}${e.moved && e.moved.length ? `: ${e.moved.map((m) => `${m.text ? `"${m.text}" ` : ''}(${m.element}) moved ${dir8(m.to[0] - m.from[0], m.to[1] - m.from[1]) || 'slightly'}`).join('; ')}` : ''}`;
    default: return `${e.kind}: ${e.element || ''}`;
  }
}

export class Between {
  // shoot(page): a picture of the window as a JPEG buffer, or null when none may be taken now (a secret in use).
  constructor({ shoot, limits = LIMITS } = {}) {
    this.shoot = shoot; this.limits = limits;
    this.events = []; this.shots = []; this.contexts = new WeakSet();
    this.shooting = false; this.wanted = null; this.lastShotAt = 0; this.budgetOut = 0; this.noPictures = null;
    this.paused = false; this.mark = { seq: null, at: Date.now() }; this.stepStart = Date.now();
  }

  async watch(context) {
    if (this.contexts.has(context)) return;
    this.contexts.add(context);
    await context.exposeBinding('__bridgeBetweenTell', (source, data) => this.told(source.page, data)).catch(() => {});
    await context.addInitScript(betweenInPage, { text: this.limits.text, tracked: this.limits.tracked, hidden: this.limits.hidden, initial: this.limits.initial });
    for (const p of context.pages()) await p.evaluate(betweenInPage, { text: this.limits.text, tracked: this.limits.tracked, hidden: this.limits.hidden, initial: this.limits.initial }).catch(() => {});
  }

  told(page, data) {
    if (!data || typeof data !== 'object') return;
    const now = Date.now();
    if (data.kind === 'seen') { if (!this.paused) this.picture(page, data.ids || []); return; }
    if (['done', 'text', 'jump'].includes(data.kind)) { if (this.events.length < 400) this.events.push({ ...data, got: now, page }); }
  }

  // A picture now, of whatever has just appeared. One at a time; while one is being taken the next waits its turn.
  picture(page, ids) {
    if (this.shots.length >= this.limits.pictures) { this.budgetOut++; return; }
    if (this.shooting) { this.wanted = { page, ids: [...(this.wanted ? this.wanted.ids : []), ...ids] }; return; }
    this.shooting = true;
    const at = Date.now();
    Promise.resolve().then(() => this.shoot(page)).then((buf) => {
      if (buf) this.shots.push({ at, done: Date.now(), ids: new Set(ids), buf, page });
      else if (buf === null) this.noPictures = this.noPictures || 'a secret has been used in this session';
    }).catch(() => {}).finally(() => {
      this.shooting = false; this.lastShotAt = Date.now();
      const next = this.wanted; this.wanted = null;
      if (next) this.picture(next.page, next.ids);
    });
  }

  stepStarts() { this.stepStart = Date.now(); }
  pause(on) { this.paused = !!on; }

  // What happened since the last report, for the result of step `seq`. Writes the pictures worth keeping to `dir`.
  // ownLayout: this step itself moved the layout (it changed the text size, say), so a jump during it is no news.
  async report(page, seq, { write, ownLayout = false } = {}) {
    for (let i = 0; i < 20 && this.shooting; i++) await new Promise((ok) => setTimeout(ok, 50));
    // What is still showing is in this step's picture; ask after the events so far have arrived.
    const state = await page.evaluate(() => (window.__bridgeBetween ? window.__bridgeBetween.collect() : null)).catch(() => null);
    // What came and went in a tab that is behind is not what the person saw: counted, not listed (tabs.mjs).
    const all = this.events; this.events = [];
    const events = all.filter((e) => !e.page || e.page === page);
    this.behind = all.length - events.length;
    const shots = this.shots.filter((x) => !x.page || x.page === page); this.shots = [];
    const since = this.mark;
    const when = (at) => (at >= this.stepStart ? 'during this step' : since.seq === null ? 'before the first step' : `${secs(Math.max(at - since.at, 0))} after step ${since.seq}`);
    const out = [];
    const repeats = new Map();
    for (const e of events) {
      if (e.kind === 'done') {
        const appeared = e.got - e.shownMs;
        const base = { element: e.element, what: e.what || '', text: e.text || '', box: e.box, shownMs: e.shownMs, ...(e.clockMs ? { clockMs: e.clockMs } : {}), id: e.id, goneAt: e.got };
        if (e.origin === 'initial') out.push({ kind: 'at-first', ...base, id: 0, at: appeared });
        else if (e.inPicture) {
          // What a step itself took away (a dialog it closed, a view it left) is no news: the picture shows it gone.
          // News is what went by itself: while nobody touched the page, or a message or loading sign at any time.
          if (e.got < this.stepStart || e.what === 'message' || e.what === 'loading indicator') out.push({ kind: 'went', ...base, inPictureOf: since.seq, byItself: e.got < this.stepStart, at: e.got });
        }
        else out.push({ kind: 'came-and-went', ...base, when: when(appeared), at: appeared });
      } else if (e.kind === 'text') {
        const key = `${e.element}|${(e.box || []).join(',')}`;
        const r = repeats.get(key) || { n: 0, last: null };
        r.n++; r.last = e; repeats.set(key, r);
        out.push({ kind: 'text', element: e.element, text: e.text, became: e.became, box: e.box, shownMs: e.shownMs, ...(e.clockMs ? { clockMs: e.clockMs } : {}), first: e.first, when: when(e.got - e.shownMs), at: e.got - e.shownMs, key, ...(e.first ? { allIds: [0], goneAt: e.got } : {}) });
      } else if (e.kind === 'jump') {
        if (ownLayout && e.got >= this.stepStart) continue;
        const last = out[out.length - 1];
        if (last && last.kind === 'jump' && e.got - last.lastAt < 500) { last.value = +(last.value + e.value).toFixed(3); last.times++; last.lastAt = e.got; for (const m of e.moved || []) if (last.moved.length < 4 && !last.moved.some((x) => x.element === m.element && x.text === m.text)) last.moved.push(m); }
        else out.push({ kind: 'jump', value: e.value, times: 1, moved: (e.moved || []).slice(0, 4), cause: e.cause || undefined, when: when(e.got), at: e.got, lastAt: e.got });
      }
    }
    // A clock or a rotating banner changes for ever: one line for it, not one per change.
    let list = out;
    for (const [key, r] of repeats) {
      if (r.n < 4) continue;
      list = list.filter((e) => e.key !== key);
      list.push({ kind: 'repeats', element: r.last.element, text: r.last.became, box: r.last.box, times: r.n, at: r.last.got });
    }
    // Things taking turns in the same place (a carousel, a rotating banner): one line for the place.
    const places = new Map();
    for (const e of list) if (e.kind === 'came-and-went' && e.box) { const k = e.box.join(','); places.set(k, [...(places.get(k) || []), e]); }
    for (const [k, group] of places) {
      if (group.length < 3 || new Set(group.map((e) => e.text)).size < 2) continue;
      list = list.filter((e) => !group.includes(e));
      const last = group[group.length - 1];
      list.push({ kind: 'takes-turns', element: last.element, text: last.text, box: last.box, times: group.length, allIds: group.map((e) => e.id), at: group[0].at, others: [...new Set(group.map((e) => e.text).filter(Boolean))].slice(0, 3) });
    }
    // The same thing coming and going again and again (a spinner that restarts): once, with how often.
    const merged = [];
    for (const e of list.sort((a, b) => a.at - b.at)) {
      const same = e.kind === 'came-and-went' && merged.find((m) => m.kind === e.kind && m.element === e.element && m.text === e.text);
      if (same) { same.times = (same.times || 1) + 1; same.shownMs = Math.max(same.shownMs, e.shownMs); same.goneAt = Math.max(same.goneAt, e.goneAt); if (!same.ids.includes(e.id)) same.ids.push(e.id); continue; }
      merged.push({ ...e, ids: e.allIds || (e.id !== undefined ? [e.id] : []) });
    }
    this.mark = { seq, at: Date.now() };
    if (!merged.length) return null;

    const kept = [], notes = [], listed = [];
    let n = 0;
    for (const e of merged.slice(0, this.limits.listed)) {
      if ((['came-and-went', 'at-first', 'takes-turns'].includes(e.kind) || (e.kind === 'text' && e.first)) && write) {
        // Only a picture that was finished while the thing was still there shows it for certain.
        const mine = shots.filter((s) => e.ids.some((id) => s.ids.has(id)) && (e.goneAt === undefined || s.done <= e.goneAt));
        const shot = mine.find((s) => !s.used) || mine[0];
        if (shot) {
          if (!shot.file) { shot.file = `between/${String(++n).padStart(2, '0')}.jpg`; await write(shot.file, shot.buf); kept.push(shot.file); }
          shot.used = true; e.picture = shot.file;
        } else if (e.kind === 'came-and-went') e.noPicture = this.noPictures ? `no picture: ${this.noPictures}` : shots.some((s) => e.ids.some((id) => s.ids.has(id))) || e.shownMs < 250 ? 'gone before a picture could be taken' : 'no picture was taken in time';
      }
      const { ids: _i, id: _d, key: _k, at: _a, lastAt: _l, goneAt: _g, allIds: _s, ...pub } = e;
      if (pub.times === 1) delete pub.times;
      pub.words = inWords(pub) + (pub.times > 1 && pub.kind === 'came-and-went' ? `, ${pub.times} times` : '') + (pub.picture ? `; picture: ${pub.picture}` : pub.noPicture ? `; ${pub.noPicture}` : '');
      listed.push(pub);
    }
    const count = (k) => merged.filter((e) => e.kind === k).length;
    const parts = [];
    const add = (k, one, many) => { const c = count(k); if (c) parts.push(`${c} ${c === 1 ? one : many}`); };
    add('came-and-went', 'thing came and went', 'things came and went');
    add('at-first', 'thing was there at first and then taken away', 'things were there at first and then taken away');
    add('text', 'text was shown only in between', 'texts were shown only in between');
    add('went', 'thing from the last picture has gone', 'things from the last picture have gone');
    add('repeats', 'thing keeps changing', 'things keep changing');
    add('takes-turns', 'place where things take turns', 'places where things take turns');
    if (count('jump')) parts.push(`the layout jumped ${merged.filter((e) => e.kind === 'jump').reduce((a, e) => a + e.times, 0) === 1 ? 'once' : `${merged.filter((e) => e.kind === 'jump').reduce((a, e) => a + e.times, 0)} times`}`);
    if (merged.length > listed.length) notes.push(`${merged.length - listed.length} more are not listed`);
    if (this.budgetOut) { notes.push(`pictures were taken of the first ${this.limits.pictures} appearances only`); this.budgetOut = 0; }
    if (this.noPictures) { notes.push(`no pictures between steps: ${this.noPictures} (what happened is still told in words)`); this.noPictures = null; }
    if (state && state.overflow) notes.push(`${state.overflow} more things appeared than are followed at once (${this.limits.tracked})`);
    if (state && !state.jumps) notes.push('layout jumps are not measured in this browser (it does not report them)');
    const res = { line: parts.join(', '), since: since.seq, events: listed, files: kept };
    if (notes.length) res.notes = notes;
    return res;
  }
}
