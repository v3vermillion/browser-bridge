// Nothing is sent from a Mac session unless it was started to allow it (--allow-writes). Safari lets nobody hold its
// requests up from outside, so two things stand in the way of what would send something:
//   - forms: Safari itself refuses to submit them, from the first moment, in every frame (guard/, a small extension
//     that Safari's driver loads; it needs no access to pages);
//   - requests a page's script makes (fetch, XMLHttpRequest, sendBeacon): Safari's rules do not see their method, so
//     they are stopped in the page, by the function here. It is put into the page and its frames as soon as a page
//     arrives, and looked for again before every step.
// What gets past it: what a script sends in the first moments of loading, before this is in place, and what a worker
// sends. docs/mac.md says so.

// Runs in the page, for one window; frames of the same site are done from here. Says how many frames there are that
// only the driver can reach, and how far the page had come when this was put in.
export const guardPage = () => {
  const guard = (w) => {
    if (w.__bridge_guard) return;
    w.__bridge_guard = w.document.readyState;
    const stopped = (how, url) => { const n = w.__bridge_stopped || { count: 0 }; w.__bridge_stopped = { count: n.count + 1, how, url: String(url || w.location.href) }; };
    const writes = (how) => !/^(get|head|options)$/i.test(String(how || 'GET'));
    const there = (u) => { try { return new URL(u, w.document.baseURI).href; } catch { return String(u); } };
    const no = () => new w.TypeError('Load failed');   // what Safari says when a request did not come through
    const get = w.fetch;
    w.fetch = function fetch(what, how) {
      const r = what instanceof w.Request, m = (how && how.method) || (r ? what.method : 'GET');
      if (!writes(m)) return get.apply(this, arguments);
      stopped(String(m).toUpperCase(), there(r ? what.url : what));
      return w.Promise.reject(no());
    };
    const X = w.XMLHttpRequest.prototype, open = X.open, send = X.send, asked = new w.WeakMap();
    X.open = function (how, url) { asked.set(this, [how, url]); return open.apply(this, arguments); };
    X.send = function () {
      const [how, url] = asked.get(this) || [];
      if (!writes(how)) return send.apply(this, arguments);
      stopped(String(how).toUpperCase(), there(url));
      w.setTimeout(() => { for (const t of ['error', 'loadend']) this.dispatchEvent(new w.ProgressEvent(t)); }, 0);
      return undefined;
    };
    try { Object.defineProperty(w.navigator, 'sendBeacon', { configurable: true, value: (u) => { stopped('POST', there(u)); return true; } }); } catch {}
    // Safari shows an error page for a form it has refused, so a form is stopped here first and the page stays.
    const way = (f, by) => (by && by.getAttribute('formmethod')) || f.getAttribute('method') || '';
    const to = (f, by) => (by && by.getAttribute('formaction')) || f.getAttribute('action') || w.location.href;
    w.addEventListener('submit', (e) => {
      if (e.target instanceof w.HTMLFormElement && /^post$/i.test(way(e.target, e.submitter))) { e.preventDefault(); stopped('POST', there(to(e.target, e.submitter))); }
    }, true);
    const submit = w.HTMLFormElement.prototype.submit;
    w.HTMLFormElement.prototype.submit = function () { if (/^post$/i.test(way(this))) stopped('POST', there(to(this))); else submit.call(this); };
  };
  let far = 0, count = 0, last = null;
  const each = (w) => {
    guard(w);
    if (w.__bridge_stopped) { count += w.__bridge_stopped.count; last = w.__bridge_stopped; w.__bridge_stopped = null; }
    for (const f of w.document.querySelectorAll('iframe,frame')) {
      let inner = null; try { inner = f.contentDocument && f.contentWindow; } catch {}
      if (inner) { try { each(inner); } catch {} continue; }
      // Another site's: the driver goes in once for each page it loads (going in takes the keyboard's focus along).
      if (f.__bridge_in === undefined) { f.__bridge_in = 0; f.addEventListener('load', () => { f.__bridge_in = 0; }); }
      if (!f.__bridge_in && f.getClientRects().length) far++;
    }
  };
  each(window);
  return { far, ready: document.readyState === 'complete', from: window.__bridge_guard, url: location.href, stopped: count ? { count, how: last.how, url: last.url } : null };
};
