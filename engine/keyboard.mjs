// The on-screen keyboard at phone and tablet sizes (docs/keyboard.md).
//
// The Linux browsers at a phone's size have no on-screen keyboard: a field takes the cursor and the whole window
// stays visible. On a phone the keyboard then covers the lower part of the screen, and that is where bugs live: the
// "Save" button under the keyboard, the bar fixed to the bottom that can no longer be reached, the field that
// brings up letters where digits are wanted.
//
// So, while a text field has the cursor after a step that a person's finger could have made, a session
//   - draws the space the keyboard takes at the bottom of the window (a stand-in drawing, in every picture),
//   - scrolls the field into the part that stays visible, as a phone does,
//   - names the keyboard that field brings up (letters, number pad, email, phone...) and why, with what the field
//     says about capitals, autocorrect and the return key,
//   - gives the covered area to the layout check, which lists what lies under it,
//   - scrolls what is tapped out from under the keyboard; where the page cannot, taps it and says that a person
//     had to drag the view or close the keyboard first (a phone lets them; this stand-in cannot move the view).
//
// What it is not: a real keyboard. Its height is a typical figure for the device family, the page's visual
// viewport does not shrink, nothing is autocorrected. The real iPhone and Android modes show the real one.

// Heights in CSS px: the keys with the suggestion bar above them and, on phones without a home button, the strip
// below them. Typical figures for the default keyboard of each family; a result says that they are typical.
const HEIGHTS = {
  iphone: { portrait: 336, landscape: 209, source: 'typical for an iPhone with Face ID and the default keyboard' },
  ipad: { portrait: 320, landscape: 408, source: 'typical for an iPad with the default keyboard docked' },
  android: { portrait: 306, landscape: 198, source: 'typical for an Android phone with Gboard' },
  androidTablet: { portrait: 330, landscape: 330, source: 'typical for an Android tablet with Gboard' },
};
export function familyOf(device, userAgent = '') {
  const s = `${device} ${userAgent}`;
  if (/ipad|tablet(?!.*android)/i.test(device) || /iPad/.test(userAgent)) return 'ipad';
  if (/iphone|ipod|^mobile$/i.test(device) || /iPhone|iPod/.test(userAgent)) return 'iphone';
  if (/Android/i.test(s)) return /tab|nexus (7|9|10)|pixel (c|tablet)/i.test(device) && !/Mobile/.test(userAgent) ? 'androidTablet' : 'android';
  if (/pixel|galaxy|nexus|moto|android/i.test(device)) return /tab/i.test(device) ? 'androidTablet' : 'android';
  return 'iphone';
}

// Runs in a frame: the field that has the cursor, if it is one that brings up a keyboard, and what it asks for.
export const fieldInPage = () => {
  let el = document.activeElement;
  while (el && el.shadowRoot && el.shadowRoot.activeElement) el = el.shadowRoot.activeElement;
  if (!el || el === document.body || el === document.documentElement) return null;
  if (el.tagName === 'IFRAME' || el.tagName === 'FRAME') return { frame: true };
  const tag = el.tagName.toLowerCase();
  const type = tag === 'input' ? (el.getAttribute('type') || 'text').toLowerCase() : tag;
  const TEXT = ['text', 'search', 'email', 'url', 'tel', 'number', 'password'];
  const editable = el.isContentEditable;
  const r = el.getBoundingClientRect();
  const name = (() => {
    const lab = el.labels && el.labels[0] ? el.labels[0].innerText : '';
    return String(el.getAttribute('aria-label') || lab || el.getAttribute('placeholder') || el.getAttribute('name') || el.id || '').replace(/\s+/g, ' ').trim().slice(0, 60);
  })();
  const base = { tag, type, name, box: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)] };
  if (!(editable || tag === 'textarea' || (tag === 'input' && TEXT.includes(type)))) {
    if (tag === 'select') return { ...base, none: 'a list to choose from: a phone shows its own picker (a wheel or a sheet), not a keyboard' };
    if (tag === 'input' && ['date', 'time', 'datetime-local', 'month', 'week', 'color', 'file'].includes(type)) return { ...base, none: `a ${type} field: a phone shows its own picker, not a keyboard` };
    return null;
  }
  if (el.disabled || el.readOnly) return { ...base, none: 'the field cannot be changed (read-only), so no keyboard opens' };
  const attr = (n) => (el.getAttribute(n) || '').toLowerCase().trim();
  // Fixed to the window (or inside something that is): it does not move when the page is scrolled.
  let fixed = false;
  for (let n = el; n && n.nodeType === 1; n = n.parentElement) { const p = getComputedStyle(n).position; if (p === 'fixed') { fixed = true; break; } }
  const meta = document.querySelector('meta[name="viewport"]');
  return {
    ...base, editable,
    inputmode: attr('inputmode') || (editable ? attr('inputmode') : ''), pattern: el.getAttribute('pattern') || '',
    enterkeyhint: attr('enterkeyhint'), autocapitalize: attr('autocapitalize'), autocorrect: attr('autocorrect'), spellcheck: attr('spellcheck'),
    autocomplete: attr('autocomplete'), hint: `${el.getAttribute('name') || ''} ${el.id || ''} ${attr('autocomplete')} ${name}`.toLowerCase(),
    fixed, inForm: !!el.form, multiline: tag === 'textarea' || editable,
    ua: navigator.userAgent, resizes: !!meta && /interactive-widget\s*=\s*resizes-content/i.test(meta.getAttribute('content') || ''),
    overlays: !!(navigator.virtualKeyboard && navigator.virtualKeyboard.overlaysContent),
    window: [innerWidth, innerHeight], scroll: [Math.round(scrollX), Math.round(scrollY)], canScroll: Math.round(document.documentElement.scrollHeight - innerHeight - scrollY),
  };
};

// Which keyboard a field brings up, and what it does with what is typed. family: iphone | ipad | android | ...
export function keyboardOf(f, family) {
  const ios = family === 'iphone' || family === 'ipad';
  const digitsOnly = /^(\[0-9\]|\\d)[*+]$/.test(f.pattern || '');
  let kind, why;
  const im = f.inputmode;
  if (im === 'none') return { none: 'inputmode="none": the page asks for no keyboard (it brings its own, or reads a scanner)' };
  if (im === 'numeric') [kind, why] = ['number pad', 'inputmode="numeric"'];
  else if (im === 'decimal') [kind, why] = ['number pad with a decimal point', 'inputmode="decimal"'];
  else if (im === 'tel') [kind, why] = ['phone pad', 'inputmode="tel"'];
  else if (im === 'email') [kind, why] = ['email keyboard', 'inputmode="email"'];
  else if (im === 'url') [kind, why] = ['address keyboard', 'inputmode="url"'];
  else if (im === 'search') [kind, why] = ['letters', 'inputmode="search"'];
  else if (f.type === 'email') [kind, why] = ['email keyboard', 'type="email"'];
  else if (f.type === 'tel') [kind, why] = ['phone pad', 'type="tel"'];
  else if (f.type === 'url') [kind, why] = ['address keyboard', 'type="url"'];
  else if (f.type === 'number') {
    if (ios && digitsOnly) [kind, why] = ['number pad', `type="number" with pattern="${f.pattern}"`];
    else if (ios) [kind, why] = ['numbers and punctuation', 'type="number": on an iPhone that is the letters keyboard switched to its numbers page, not the number pad (inputmode="numeric" or "decimal" gives the pad)'];
    else [kind, why] = ['number pad with a decimal point', 'type="number"'];
  } else if (ios && digitsOnly) [kind, why] = ['number pad', `pattern="${f.pattern}"`];
  else [kind, why] = ['letters', f.type === 'password' ? 'type="password"' : f.type === 'search' ? 'type="search"' : im === 'text' ? 'inputmode="text"' : f.editable ? 'editable text' : f.tag === 'textarea' ? 'a textarea' : 'type="text"'];

  const letters = kind === 'letters' || kind === 'email keyboard' || kind === 'address keyboard';
  // The key at the bottom right.
  const HINTS = { enter: 'return', done: 'done', go: 'go', next: 'next', previous: 'previous', search: 'search', send: 'send' };
  const returnKey = !letters && kind !== 'numbers and punctuation' ? null
    : HINTS[f.enterkeyhint] || (f.type === 'search' || im === 'search' ? 'search' : f.multiline ? 'return' : f.inForm ? 'go' : 'return');
  // Capitals and autocorrect: what the phone does to typed text unless the field says otherwise.
  const plainKinds = f.type === 'email' || f.type === 'url' || f.type === 'password' || im === 'email' || im === 'url';
  let capitals = null, autocorrect = null;
  if (kind === 'letters') {       // a number field takes digits only: there is nothing to capitalise or correct
    const ac = f.autocapitalize;
    capitals = plainKinds ? 'off' : ac === 'off' || ac === 'none' ? 'off' : ac === 'words' ? 'each word' : ac === 'characters' ? 'every letter' : 'the first letter of each sentence';
    autocorrect = plainKinds ? 'off' : f.autocorrect === 'off' || f.spellcheck === 'false' ? 'off' : 'on';
  } else if (letters) { capitals = 'off'; autocorrect = 'off'; }

  const notes = [];
  const h = f.hint || '';
  const says = (re) => re.test(h);
  if (kind === 'letters' && f.type !== 'password') {
    if (says(/e-?mail/)) notes.push('the field looks like an email address but brings up the plain letters keyboard: type="email" (or inputmode="email") puts @ and . on the first page and turns capitals and autocorrect off');
    else if (says(/\b(tel|phone|mobile)\b|telephone/)) notes.push('the field looks like a phone number but brings up letters: type="tel" gives the phone pad');
    else if (says(/\b(otp|pin|zip|postal|postcode|cvc|cvv|qty|quantity|amount|barcode|ean|upc|digits?)\b|one-time-code|cc-number|card.?number/)) notes.push('the field looks like one for digits but brings up letters: inputmode="numeric" gives the number pad');
    else if (says(/user.?name|login|\bcode\b|coupon|voucher|sku|serial/) && (capitals !== 'off' || autocorrect !== 'off')) notes.push('the field looks like one for a name or code that must be typed exactly, and the phone would capitalise and autocorrect it: autocapitalize="none" autocorrect="off" stop that');
  }
  if (autocorrect === 'on' || (capitals && capitals !== 'off')) notes.push(`a real phone may change what is typed here (capitals: ${capitals}; autocorrect: ${autocorrect}); this browser types exactly what a step gives it`);
  if (f.autocomplete === 'one-time-code') notes.push('autocomplete="one-time-code": a phone offers the code from a text message above the keyboard');
  return { kind, why, returnKey, capitals, autocorrect, notes };
}

// Runs in the main document: draw the keyboard's space (or take the drawing away).
export const drawInPage = (k) => {
  const old = document.getElementById('__bridge_keyboard');
  if (old) { try { old.hidePopover?.(); } catch {} old.remove(); }
  if (!k) return;
  const host = document.createElement('div');
  host.id = '__bridge_keyboard';
  host.setAttribute('aria-hidden', 'true');
  host.style.cssText = `position:fixed;left:0;top:${innerHeight - k.height}px;width:100vw;height:${k.height}px;margin:0;padding:0;border:0;background:transparent;overflow:hidden;pointer-events:none;z-index:2147483647;inset:auto;left:0;top:${innerHeight - k.height}px`;
  const root = host.attachShadow({ mode: 'closed' });
  const W = innerWidth, H = k.height, dark = k.dark;
  const bg = dark ? '#2b2b2d' : '#d1d3d9', key = dark ? '#6b6b6f' : '#fff', mod = dark ? '#47474a' : '#abb0bc', ink = dark ? '#fff' : '#111';
  const bar = k.bar, strip = k.strip, top = bar + 6, rowsH = H - top - strip - 4;
  const parts = [`<rect x="0" y="0" width="${W}" height="${H}" fill="${bg}"/>`, `<rect x="0" y="0" width="${W}" height="1" fill="${dark ? '#000' : '#9a9ca3'}"/>`];
  const text = (x, y, s, size = 13, anchor = 'middle', fill = ink) => `<text x="${x}" y="${y}" font-family="system-ui,-apple-system,Arial,sans-serif" font-size="${size}" text-anchor="${anchor}" fill="${fill}">${s}</text>`;
  parts.push(text(W / 2, bar / 2 + 4, `on-screen keyboard (a stand-in): ${k.kind}`, 11, 'middle', dark ? '#c9c9cf' : '#4a4d55'));
  const rect = (x, y, w, h, fill) => `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" rx="5" fill="${fill}"/>`;
  if (/pad/.test(k.kind)) {
    const rows = [['1', '2', '3'], ['4', '5', '6'], ['7', '8', '9'], [k.kind === 'phone pad' ? '+*#' : /decimal/.test(k.kind) ? '.' : '', '0', '⌫']];
    const rh = rowsH / 4, cw = (W - 24) / 3;
    rows.forEach((r, i) => r.forEach((c, j) => { const x = 6 + j * (cw + 6), y = top + i * rh; if (c !== '' && c !== '⌫') parts.push(rect(x, y, cw, rh - 6, key)); if (c) parts.push(text(x + cw / 2, y + rh / 2 + 3, c, 20)); }));
  } else {
    const rows = k.kind === 'numbers and punctuation' ? ['1234567890', '-/:;()$&@"', '.,?!\''] : ['qwertyuiop', 'asdfghjkl', 'zxcvbnm'];
    const rh = rowsH / 4, kw = (W - 6) / 10;
    rows.forEach((r, i) => { const x0 = (W - r.length * kw) / 2; [...r].forEach((c, j) => { parts.push(rect(x0 + j * kw + 3, top + i * rh, kw - 6, rh - 8, key)); parts.push(text(x0 + j * kw + kw / 2, top + i * rh + (rh - 8) / 2 + 5, c === '&' ? '&amp;' : c === '"' ? '&quot;' : c, 16)); }); });
    parts.push(rect(3, top + 2 * rh, kw * 1.3 - 3, rh - 8, mod), rect(W - kw * 1.3, top + 2 * rh, kw * 1.3 - 3, rh - 8, mod), text(W - kw * 0.65, top + 2 * rh + (rh - 8) / 2 + 5, '⌫', 15));
    const y = top + 3 * rh, side = W * 0.24;
    const middle = k.kind === 'email keyboard' ? ['space', '@', '.'] : k.kind === 'address keyboard' ? ['.', '/', '.com'] : ['space'];
    parts.push(rect(3, y, side - 6, rh - 8, mod), text(side / 2, y + (rh - 8) / 2 + 5, k.kind === 'numbers and punctuation' ? 'ABC' : '123', 13));
    const mw = (W - 2 * side) / middle.length;
    middle.forEach((m, i) => { parts.push(rect(side + i * mw + 3, y, mw - 6, rh - 8, key)); parts.push(text(side + i * mw + mw / 2, y + (rh - 8) / 2 + 5, m, 13)); });
    parts.push(rect(W - side + 3, y, side - 6, rh - 8, k.returnKey && k.returnKey !== 'return' ? '#0a7aff' : mod), text(W - side / 2, y + (rh - 8) / 2 + 5, k.returnKey || 'return', 13, 'middle', k.returnKey && k.returnKey !== 'return' ? '#fff' : ink));
  }
  if (strip > 20) parts.push(`<rect x="${W / 2 - 67}" y="${H - 13}" width="134" height="5" rx="2.5" fill="${dark ? '#fff' : '#111'}"/>`);
  root.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" style="display:block">${parts.join('')}</svg>`;
  document.documentElement.appendChild(host);
  // Above dialogs and menus in the browser's top layer too, as a keyboard is.
  if (typeof host.showPopover === 'function') { host.setAttribute('popover', 'manual'); try { host.showPopover(); } catch {} }
};

// Steps a person's finger makes: after one of these a field with the cursor has its keyboard up. A page that puts
// the cursor into a field by itself (autofocus, focus() from a script) gets no keyboard on a phone.
const BY_HAND = new Set(['tap', 'click', 'type', 'fill', 'human', 'press', 'focus', 'longpress', 'doubletap']);

export class Keyboard {
  // env(): { page, device, userAgent, touch } as they are now.
  constructor(env) { this.env = env; this.up = null; this.said = null; this.dragged = null; }

  figures(landscape, ua = '') {
    const e = this.env(), family = familyOf(e.device, ua || e.userAgent), h = HEIGHTS[family];
    const bar = family === 'iphone' ? 44 : family === 'ipad' ? 55 : 42;
    const strip = family === 'iphone' ? (landscape ? 21 : 75) : family === 'ipad' ? 20 : (landscape ? 0 : 24);
    return { family, height: landscape ? h.landscape : h.portrait, bar, strip, source: h.source };
  }

  // The field with the cursor, wherever it is (the main document or a frame inside it).
  async field() {
    const { page } = this.env();
    let f = await page.evaluate(fieldInPage).catch(() => null);
    if (f && f.frame) {
      f = null;
      for (const fr of page.frames()) {
        if (fr === page.mainFrame()) continue;
        const inner = await fr.evaluate(fieldInPage).catch(() => null);
        if (inner && !inner.frame && (await fr.evaluate(() => document.hasFocus()).catch(() => false))) {
          // Where the frame sits in the window, so that the field's place is in the window's own pixels.
          const el = await fr.frameElement().catch(() => null), b = el ? await el.boundingBox().catch(() => null) : null;
          if (b) inner.box = [Math.round(inner.box[0] + b.x), Math.round(inner.box[1] + b.y), inner.box[2], inner.box[3]];
          inner.inFrame = true;
          const top = await page.evaluate(() => ({ window: [innerWidth, innerHeight], scroll: [Math.round(scrollX), Math.round(scrollY)], canScroll: Math.round(document.documentElement.scrollHeight - innerHeight - scrollY) })).catch(() => null);
          if (top) Object.assign(inner, top);
          f = inner; break;
        }
      }
    }
    return f;
  }

  // After a step: is the keyboard up now? Draws it (or takes the drawing away) and returns what a result says.
  //   action: the step that was just done; dark: the system's colours.
  async settle(action, { dark = false } = {}) {
    const e = this.env(), { page } = e;
    if (!e.touch) { if (this.up) await this.hide(); return null; }
    const f = await this.field();
    const was = this.up;
    const byHand = BY_HAND.has(action);
    if (!f || f.none || (!was && !byHand)) {
      if (was) await page.evaluate(drawInPage, null).catch(() => {});
      this.up = null;
      if (f && f.none) return { shown: false, field: f.name || f.type, why: f.none };
      if (f && !byHand) return { shown: false, field: f.name || f.type, why: 'the page put the cursor into this field by itself: on a phone no keyboard opens until a person taps the field' };
      return was ? { shown: false, why: 'the cursor left the field, so the keyboard closed' } : null;
    }
    const landscape = f.window[0] > f.window[1];
    const fig = this.figures(landscape, f.ua);
    const k = keyboardOf(f, fig.family);
    if (k.none) { if (was) await page.evaluate(drawInPage, null).catch(() => {}); this.up = null; return { shown: false, field: f.name || f.type, why: k.none }; }
    const height = Math.min(fig.height, Math.round(f.window[1] * 0.75));
    const top = f.window[1] - height;
    const out = { shown: true, kind: k.kind, why: k.why, field: f.name || f.type, box: [0, top, f.window[0], height], left: `${f.window[0]}x${top} px of the window stay visible`, figures: `${fig.source}, not measured on the device; drawn as a stand-in` };
    if (k.returnKey) out.returnKey = k.returnKey;
    if (k.capitals) out.capitals = k.capitals;
    if (k.autocorrect) out.autocorrect = k.autocorrect;
    const notes = [...k.notes];
    // A phone brings the field into the part that stays visible.
    const margin = 12, bottom = f.box[1] + f.box[3];
    if (bottom > top - margin && !f.fixed) {
      const need = Math.min(bottom - (top - margin), Math.max(0, f.box[1] - margin));
      const moved = need > 0 ? await page.evaluate((dy) => { const y0 = scrollY; scrollBy({ top: dy, behavior: 'instant' }); return Math.round(scrollY - y0); }, need).catch(() => 0) : 0;
      if (moved) { out.scrolled = moved; f.box[1] -= moved; }
      if (f.box[1] + f.box[3] > top) {
        out.fieldCovered = true;
        notes.push(`the page cannot scroll far enough to bring the field above the keyboard (${f.box[1] + f.box[3] - top} px of it are under it here); a phone moves the view to show the field being typed into, which this stand-in does not do`);
      }
    } else if (bottom > top && f.fixed) {
      out.fieldCovered = true;
      notes.push(`the field is fixed to the window and ${bottom - top} px of it are under the keyboard here; a phone moves the view to show the field being typed into, which this stand-in does not do, so look at this on a real phone before calling it hidden`);
    }
    if (f.resizes && /android/.test(fig.family)) notes.push(`the page asks for interactive-widget=resizes-content: on Android the window itself would shrink to ${f.window[0]}x${top}, and things fixed to the bottom would sit on top of the keyboard; here the window keeps its size`);
    if (f.overlays) notes.push('the page uses the VirtualKeyboard API (overlaysContent): it gets no keyboard measurements from this stand-in');
    notes.push("the page's visualViewport does not shrink here: a page that moves things when the keyboard opens is not told");
    out.notes = notes;
    await page.evaluate(drawInPage, { height, kind: k.kind, returnKey: k.returnKey, bar: fig.bar, strip: fig.strip, dark }).catch(() => {});
    this.up = { box: out.box, kind: k.kind, field: out.field };
    return out;
  }

  // Before a tap on something under the keyboard. A person scrolls it out from under it, and so does this. Where
  // the page cannot scroll that far, a phone still lets them: the view itself can be dragged up while the keyboard
  // is open (the visible part moves over the window, which keeps its size), and what is fixed to the bottom of the
  // window comes out at the end of that drag. This stand-in cannot move the view, so the tap is made where the
  // element lies and the result says what a person had to do first. A tap by place inside the keyboard is another
  // matter: a finger there presses a key. point: { x, y } in window pixels; returns the point to tap.
  async reach(point, describe, again) {
    if (!this.up) return point;
    const top = this.up.box[1];
    if (point.y < top) return point;
    if (!again) throw new Error(`That point is under the on-screen keyboard (the keyboard for "${this.up.field}" covers the window from ${top} px down): a finger there presses a key of the keyboard, not the page. Tap the element by its number, words or selector, or close the keyboard first (keyboard hide).`);
    const { page } = this.env();
    const moved = await page.evaluate((dy) => { const y0 = scrollY; scrollBy({ top: dy, behavior: 'instant' }); return Math.round(scrollY - y0); }, Math.round(point.y - top / 2)).catch(() => 0);
    const p = moved ? await again().catch(() => null) : null;
    if (p && p.y < top) return p;
    this.dragged = `${describe} was behind the on-screen keyboard and the page cannot scroll it out from under it. On a phone a person first drags the view up (the visible part moves over the window while the keyboard is open) or closes the keyboard; this stand-in cannot move the view, so it tapped the element where it lies. Whether a person would know it is there is for you to judge from the picture before this step`;
    return p || point;
  }

  // The keyboard closed by the person (the key or gesture for it): the cursor leaves the field.
  async hide() {
    const { page } = this.env();
    await page.evaluate(() => { let el = document.activeElement; while (el && el.shadowRoot && el.shadowRoot.activeElement) el = el.shadowRoot.activeElement; if (el && el.blur) el.blur(); }).catch(() => {});
    for (const fr of page.frames()) if (fr !== page.mainFrame()) await fr.evaluate(() => { const el = document.activeElement; if (el && el.blur) el.blur(); }).catch(() => {});
    await page.evaluate(drawInPage, null).catch(() => {});
    const was = this.up; this.up = null;
    return was;
  }

  covered() { return this.up ? [{ name: 'the on-screen keyboard', box: this.up.box, stuckOnly: true }] : []; }
  forget() { this.up = null; }
}

// One line for a result.
export function inWords(k) {
  if (!k) return null;
  if (!k.shown) return `no on-screen keyboard${k.field ? ` for "${k.field}"` : ''}: ${k.why}`;
  return `on-screen keyboard for "${k.field}": ${k.kind} (${k.why})${k.returnKey ? `, "${k.returnKey}" key` : ''}; it covers the window from ${k.box[1]} px down (${k.left})`;
}
