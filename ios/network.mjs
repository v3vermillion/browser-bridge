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
export const guardScript = (blockWrites, offline) => `(() => {
  try { ${listenScript}; } catch {}
  ${blockWrites ? "try { Object.defineProperty(navigator, 'sendBeacon', { configurable: true, value: () => true }); } catch {}" : ''}
  ${blockWrites ? `try {
    const out = (f, by) => {
      const say = (k) => (by && by.getAttribute('form' + k)) || f.getAttribute(k) || '';
      const to = say('target') || (document.querySelector('base[target]') || { target: '' }).target;
      return /^post$/i.test(say('method')) && to && !/^_(self|parent|top)$/i.test(to) && ![...document.querySelectorAll('iframe')].some((x) => x.name === to);
    };
    const stop = (f) => { const n = window.__bridge_stopped || { count: 0 }; window.__bridge_stopped = { count: n.count + 1, url: String(f.action && f.action.href || f.getAttribute('action') || location.href) }; };
    addEventListener('submit', (e) => { if (e.target instanceof HTMLFormElement && out(e.target, e.submitter)) { e.preventDefault(); stop(e.target); } }, true);
    const send = HTMLFormElement.prototype.submit;
    HTMLFormElement.prototype.submit = function submit() { if (out(this)) stop(this); else send.call(this); };
  } catch {}` : ''}
  ${offline ? "try { Object.defineProperty(Navigator.prototype, 'onLine', { configurable: true, get: () => false }); } catch {}" : ''}
})()`;
