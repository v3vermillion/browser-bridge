// The page's connection on the iPhone: what is held up, and what is not let out.
import { listenScript } from './felt.mjs';
export const NETWORKS = {
  slow: { latency: 2000, down: 50000, words: 'a poor connection: 0.4 Mbit/s down, 2 s delay' },
  '3g': { latency: 300, down: 87500, words: '3G: 0.7 Mbit/s down, 0.3 s delay' },
  '4g': { latency: 150, down: 200000, words: '4G: 1.6 Mbit/s down, 0.15 s delay' },
};
// Runs in every document before the page's own script. Requests are stopped at the inspector (iphone.mjs); this
// stops what the inspector does not see leave (a beacon as the page closes), and tells a page that opens without a
// connection that it is offline. A form that opens its answer in a new window is stopped here too: that window would
// send it before the inspector knows of it. The page's own handling of the form runs as always.
// own: the page's own address while its first request is not held up (iphone.mjs, handedOver). What would send something
// to just that address is kept in here: a form is stopped, a request goes to an address that is held up (HELD).
export const HELD = 'bridge-held';
export const guardScript = (blockWrites, offline, own = null) => `(() => {
  try { ${listenScript}; } catch {}
  ${blockWrites ? "try { Object.defineProperty(navigator, 'sendBeacon', { configurable: true, value: () => true }); } catch {}" : ''}
  ${blockWrites ? `if (!window.__bridge_posts) try {
    const posts = window.__bridge_posts = [], own = ${JSON.stringify(own)}, bare = (u) => { try { return new URL(u, document.baseURI).href.split('#')[0]; } catch { return ''; } };
    const out = (f, by) => {
      const say = (k) => (by && by.getAttribute('form' + k)) || f.getAttribute(k) || '';
      const to = say('target') || (document.querySelector('base[target]') || { target: '' }).target;
      if (!/^post$/i.test(say('method'))) return false;
      const there = bare(say('action') || location.href);
      posts.push({ f, there, at: Date.now() });
      return (own && there === own) || (window !== top && /^_(parent|top)$/i.test(to)) || to && !/^_(self|parent|top)$/i.test(to) && ![...document.querySelectorAll('iframe')].some((x) => x.name === to);
    };
    const stop = (f) => { const n = window.__bridge_stopped || { count: 0 }; window.__bridge_stopped = { count: n.count + 1, url: String(f.action && f.action.href || f.getAttribute('action') || location.href) }; };
    addEventListener('submit', (e) => { if (e.target instanceof HTMLFormElement && out(e.target, e.submitter)) { e.preventDefault(); stop(e.target); } }, true);
    const send = HTMLFormElement.prototype.submit;
    HTMLFormElement.prototype.submit = function submit() { if (out(this)) stop(this); else send.call(this); };
    if (own) {
      const aside = (how, u) => (!/^(get|head|options)$/i.test(how || 'GET') && bare(u) === own ? own + (own.includes('?') ? '&' : '?') + '${HELD}' : null);
      const get = window.fetch, open = XMLHttpRequest.prototype.open;
      window.fetch = function fetch(what, how) { const r = what instanceof Request, u = aside((how && how.method) || (r && what.method), r ? what.url : what); return get.call(this, u ? (r ? new Request(u, what) : u) : what, how); };
      XMLHttpRequest.prototype.open = function (how, u, ...more) { return open.call(this, how, aside(how, u) || u, ...more); };
    }
  } catch {}` : ''}
  ${offline ? "try { Object.defineProperty(Navigator.prototype, 'onLine', { configurable: true, get: () => false }); } catch {}" : ''}
})()`;
