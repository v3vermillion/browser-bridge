// Which thing on the page a step means, for a page reached through the Web Inspector (there are no Playwright
// locators there). The rules are target.mjs's, the same as in every other mode: of several things that carry the
// words, the one a finger can reach; words nobody can see are not acted on; a covered target is said to be covered.
import { NAMED, judge } from '../engine/target.mjs';

// Runs in the page (with judge handed in): finds the target, brings it into view if it is not, and says where a
// finger goes, in the page's own pixels. Marks it with data-bridge-target, for the steps that go on with it.
const findInPage = async (judgeOf, NAMED_, c) => {
  const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  const shown = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden'; };
  const everything = (root, out = []) => { for (const e of root.querySelectorAll('*')) { out.push(e); if (e.shadowRoot) everything(e.shadowRoot, out); } return out; };
  const pick = (el, extra = {}) => ({ el, ...extra });
  let got = null;
  if (c.ref !== undefined) {
    const el = document.querySelector(`[data-bridge-ref="${Number(c.ref)}"]`);
    if (!el) return { missing: 'ref' };
    got = pick(el);
  } else if (c.selector) {
    let all; try { all = [...document.querySelectorAll(c.selector)]; } catch { return { missing: 'selector-syntax' }; }
    if (!all.length) return { missing: 'selector' };
    got = pick(all.find(shown) || all[0]);
  } else if (c.text) {
    const words = norm(c.text).toLowerCase();
    // The innermost elements that hold the words, as text or as a button's value.
    const texts = everything(document).filter((e) => {
      if (/^(SCRIPT|STYLE|NOSCRIPT|HEAD|TITLE|TEMPLATE)$/.test(e.tagName)) return false;
      const own = e.tagName === 'INPUT' ? (/^(button|submit|reset)$/i.test(e.type) ? e.value : '') : e.textContent;
      if (!norm(own).toLowerCase().includes(words)) return false;
      for (const k of e.children) if (norm(k.textContent).toLowerCase().includes(words)) return false;
      return shown(e);
    });
    const first = (list, state) => { const i = list.findIndex((j) => j && j.state === state && j.exact); return i >= 0 ? i : list.findIndex((j) => j && j.state === state); };
    const tj = judgeOf(texts, { limit: 1000, text: String(c.text) });
    let i = first(tj, 'seen');
    if (i >= 0) got = pick(texts[i]);
    else {
      const names = [...document.querySelectorAll(NAMED_)].filter(shown), nj = judgeOf(names, { limit: 1000, words: String(c.text) });
      for (const [els, js, state] of [[names, nj, 'seen'], [texts, tj, 'off'], [names, nj, 'off'], [texts, tj, 'through'], [names, nj, 'through']]) {
        i = first(js, state);
        if (i >= 0) { got = pick(els[i], els === names ? { named: true } : {}); break; }
      }
      if (!got && texts.length) got = pick(texts[0]);
      if (!got && nj.some(Boolean)) got = pick(names[nj.findIndex(Boolean)], { named: true });
    }
    if (!got) return { missing: 'words' };
  } else return { missing: 'nothing' };
  const el = got.el;
  document.querySelectorAll('[data-bridge-target]').forEach((e) => e.removeAttribute('data-bridge-target'));
  el.setAttribute('data-bridge-target', '1');
  const now = () => {
    const j = judgeOf([el], { limit: 1, text: c.text })[0], r = el.getBoundingClientRect();
    return { j, x: r.left + r.width * (j.state === 'seen' ? j.fx : 0.5), y: r.top + r.height * (j.state === 'seen' ? j.fy : 0.5), box: [r.left, r.top, r.width, r.height] };
  };
  // What is seen of the page: with the keyboard up or the page enlarged, less than the window.
  // Where that begins is taken from the page's own place: iOS 18's offsetTop counts the scrolling twice once Safari has
  // zoomed in to a field.
  const seen = () => { const v = window.visualViewport, e = document.documentElement, o = e.getBoundingClientRect(), m = getComputedStyle(e); return v ? [v.pageLeft + o.left - (parseFloat(m.marginLeft) || 0), v.pageTop + o.top - (parseFloat(m.marginTop) || 0), v.width, v.height, v.scale] : [0, 0, innerWidth, innerHeight, 1]; };
  const inside = (p, v) => p.x >= v[0] && p.y >= v[1] && p.x < v[0] + v[2] && p.y < v[1] + v[3];
  // At the very bottom of the glass lies the phone's home bar: the page feels a finger there, but Safari makes no click
  // of it. What can be moved up is, as a person would; what is fixed there is not.
  const low = (p, v) => { if (v[4] > 1.01 || v[3] < innerHeight * 0.8 || p.y < v[1] + v[3] - 24) return false; for (let e = el; e; e = e.parentElement) if (/fixed|sticky/.test(getComputedStyle(e).position)) return false; return true; };
  let at = now(), scrolled = false;
  if (!c.stay && (at.j.state === 'off' || !inside(at, seen()) || low(at, seen()))) {
    el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
    await new Promise((ok) => setTimeout(ok, 120));
    // The window's middle can be under the keyboard: up again, by what is missing.
    at = now();
    const v = seen();
    if (at.y >= v[1] + v[3]) { scrollBy({ top: at.y - (v[1] + v[3] / 2), behavior: 'instant' }); await new Promise((ok) => setTimeout(ok, 120)); at = now(); }
    scrolled = true;
  }
  return { ...at, seen: seen(), inside: inside(at, seen()), scrolled, named: !!got.named };
};

// The script to run in the page for one target.
export const findScript = (c) => `(${findInPage})(${judge}, ${JSON.stringify(NAMED)}, ${JSON.stringify({ ref: c.ref, selector: c.selector, text: c.text, stay: c.stay })})`;
// Words on the screen now ("until", and whether they were there before).
export const wordsScript = (words) => `((w) => {
  const norm = (s) => String(s || '').replace(/\\s+/g, ' ').trim().toLowerCase(), t = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_ELEMENT);
  let n = 0;
  for (let e = t.nextNode(); e; e = t.nextNode()) {
    if (/^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/.test(e.tagName) || !norm(e.tagName === 'INPUT' ? (/^(button|submit|reset)$/i.test(e.type) ? e.value : '') : e.textContent).includes(w)) continue;
    if ([...e.children].some((k) => norm(k.textContent).includes(w))) continue;
    const r = e.getBoundingClientRect();
    if (r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden' && (typeof e.checkVisibility !== 'function' || e.checkVisibility())) n++;
  }
  return n;
})(${JSON.stringify(String(words).replace(/\s+/g, ' ').trim().toLowerCase())})`;
