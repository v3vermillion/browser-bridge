// Secrets: text a session may type into a page (a sign-in name, a password) that must never appear in anything the
// session publishes. Session commands and results travel through git branches, which anyone can read in a public
// repo, so a secret is never written in a command: it is a line NAME=value in the repository secret
// BRIDGE_SECRETS, and a command only names it ("type 4 secret:NAME", "signin SHOP").
//
// What keeps it out of the output:
//   - the field it is typed into is drawn as dots from then on, in every kind of picture (page screenshots,
//     whole-screen screenshots, recordings, printed pages);
//   - where the page itself shows the value as text (a "hello, <name>" line, another field), that text is drawn
//     as dots too before any picture is taken;
//   - every text result is searched for the value (also URL-encoded, JSON-escaped, base64) before it is written,
//     and the value replaced by [secret NAME]; the same goes for every line the engine logs;
//   - if the value is still readable somewhere that can't be drawn as dots (the address bar, the page title),
//     the pictures of that step are withheld and the result says so;
//   - a secret is only typed on the sites listed for it in the repo variable BRIDGE_SECRET_SITES, so a command
//     can't send it somewhere else;
//   - every value is registered with GitHub's log masking the moment it is read (GitHub itself only hides the
//     stored lines "NAME=value", not a value printed on its own, e.g. in an error);
//   - a session that types a secret never runs script, CSS or HTML supplied in a command, before or after
//     (session.mjs): removing the value from results only catches forms it can recognise, and a script could
//     hand it back in any other.
// A saved sign-in (cookies and site storage, to stay signed in between sessions) is only ever written encrypted
// (sealState), outside every git checkout.
// This guards against accidents. Anyone who can change the repo's workflows can read its secrets anyway.
import crypto from 'node:crypto';

const PREFIX = 'BRIDGE_SECRET_';
const MIN = 4;   // shorter values can't be kept out of results reliably: they are dropped when read, never typed

// A workflow command's text: GitHub reads %, CR and LF in it as escapes.
const commandData = (s) => s.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');

export class Secrets {
  constructor(values = {}, sites = {}) {
    this.values = new Map();
    this.tooShort = new Set();
    for (const [k, v] of Object.entries(values)) {
      if (typeof v !== 'string' || !v.length) continue;
      if (v.length < MIN) this.tooShort.add(String(k).toUpperCase());
      else this.values.set(String(k).toUpperCase(), v);
    }
    this.sites = new Map();
    for (const [k, v] of Object.entries(sites || {})) this.sites.set(String(k).toUpperCase(), (Array.isArray(v) ? v : [v]).map((h) => String(h).toLowerCase().trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '')).filter(Boolean));
    this.used = new Set();
    // What a sign-in leaves in the browser (cookie values, stored tokens): not typed, but as good as a password
    // to whoever reads them, so they are kept out of text results too.
    this.session = new Set();
  }

  // Reads BRIDGE_SECRETS (one repository secret holding a line per value, NAME=value, or a JSON object), any
  // BRIDGE_SECRET_<NAME> variables (local use), and BRIDGE_SECRET_SITES. Removes them from the environment so the
  // browser and other child processes never inherit them. (GitHub will not run a manually started workflow
  // that is handed every repository secret at once, so the workflow names this one secret.)
  // On a GitHub machine every value is registered for log masking before anything else can print it.
  static fromEnv(env = process.env, write = (line) => console.log(line)) {
    const values = {};
    const put = (k, v) => {
      let key = String(k).trim().toUpperCase();
      if (key.startsWith(PREFIX)) key = key.slice(PREFIX.length);
      if (/^[A-Z0-9_]{1,60}$/.test(key) && key !== 'SITES' && typeof v === 'string' && v.length) values[key] = v;
    };
    const raw = String(env.BRIDGE_SECRETS || '').trim();
    let parsed = null;
    if (raw.startsWith('{')) { try { parsed = JSON.parse(raw); } catch { parsed = null; } }
    if (parsed && typeof parsed === 'object') for (const [k, v] of Object.entries(parsed)) put(k, v);
    else for (const line of raw.split(/\r?\n/)) { const i = line.indexOf('='); if (i > 0) put(line.slice(0, i), line.slice(i + 1).replace(/\r$/, '')); }
    for (const k of Object.keys(env)) {
      if (!k.toUpperCase().startsWith(PREFIX) || k.toUpperCase() === 'BRIDGE_SECRET_SITES') continue;
      values[k.toUpperCase().slice(PREFIX.length)] = env[k];
      delete env[k];
    }
    let sites = {};
    try { sites = JSON.parse(env.BRIDGE_SECRET_SITES || '{}') || {}; } catch { sites = {}; }
    delete env.BRIDGE_SECRETS;
    delete env.BRIDGE_SECRET_SITES;
    const secrets = new Secrets(values, sites);
    if (env.GITHUB_ACTIONS === 'true') secrets.maskInLogs(write);
    return secrets;
  }

  // The lines that tell GitHub Actions to hide each value in the run log: the value itself, each of its lines
  // (GitHub masks line by line), and the forms it takes inside JSON or a web address.
  maskLines() {
    const out = new Set();
    for (const value of this.values.values()) {
      for (const piece of [value, ...value.split(/\r?\n/), ...this.forms(value)]) if (piece.trim().length >= MIN) out.add(`::add-mask::${commandData(piece)}`);
    }
    return [...out];
  }
  maskInLogs(write = (line) => console.log(line)) {
    for (const line of this.maskLines()) write(line);
  }

  names() { return [...this.values.keys()]; }

  // The value, if this secret exists and may be typed on this page. Throws a message that says what to set up.
  valueFor(name, pageUrl) {
    const key = String(name || '').toUpperCase().replace(/^SECRET:/, '');
    if (!/^[A-Z0-9_]{1,60}$/.test(key)) throw new Error('A secret name may only contain letters, numbers and underscores.');
    const value = this.values.get(key);
    if (this.tooShort.has(key)) throw new Error(`Secret ${key} is shorter than ${MIN} characters, too short to keep out of results reliably; not typed.`);
    if (value === undefined) throw new Error(`No secret named ${key}. Add the line ${key}=your-value to the repository secret BRIDGE_SECRETS (repo Settings > Secrets and variables > Actions), then start a new session.`);
    let host = '';
    try { const u = new URL(pageUrl); host = u.protocol === 'file:' ? 'file' : u.hostname.toLowerCase(); } catch {}
    const allowed = this.hostsFor(key);
    if (!allowed.length) throw new Error(`Secret ${key} has no site it may be typed on. Add it to the repository variable BRIDGE_SECRET_SITES, e.g. {"${key}": ["${host || 'example.org'}"]} ("file" allows pages opened from a file), then start a new session.`);
    if (!allowed.some((h) => host === h || host.endsWith('.' + h))) throw new Error(`Secret ${key} may only be typed on ${allowed.join(', ')}; this page is on ${host || 'an unknown site'}. Not typed.`);
    this.used.add(key);
    return value;
  }

  // The sites a secret may be typed on. SHOP_USER and SHOP_PASS are covered by an entry for SHOP.
  hostsFor(name) {
    const key = String(name).toUpperCase();
    return this.sites.get(key) || this.sites.get(key.replace(/_(USER|USERNAME|NAME|LOGIN|EMAIL|PASS|PASSWORD|CODE|PIN)$/, '')) || [];
  }
  has(name) { return this.values.has(String(name).toUpperCase()); }

  // Every form a value can take in text results: as is, inside JSON, in a web address, in form encoding.
  forms(value) {
    const out = new Set([value, JSON.stringify(value).slice(1, -1), encodeURIComponent(value), encodeURIComponent(value).replace(/%20/g, '+'), encodeURI(value),
      Buffer.from(value).toString('base64'), Buffer.from(value).toString('base64').replace(/=+$/, ''), Buffer.from(value).toString('base64url')]);
    return [...out].filter((v) => v.length >= MIN).sort((a, b) => b.length - a.length);
  }

  scrub(text) {
    if (typeof text !== 'string' || !(this.values.size || this.session.size)) return text;
    let out = text;
    for (const [name, value] of this.values) {
      for (const f of this.forms(value)) if (out.includes(f)) out = out.split(f).join(`[secret ${name}]`);
    }
    for (const value of this.session) for (const f of this.forms(value)) if (out.includes(f)) out = out.split(f).join('[sign-in data]');
    return out;
  }

  // The forms of every secret that has been typed (for drawing them as dots where a page shows them).
  usedForms() { return [...this.used].flatMap((n) => [this.values.get(n), encodeURIComponent(this.values.get(n))]).filter((v, i, a) => v && v.length >= 4 && a.indexOf(v) === i); }

  // Which typed secrets appear in these texts (page text, title, address, other fields' values).
  shownIn(parts) {
    const hits = [];
    for (const name of this.used) {
      const value = this.values.get(name);
      for (const [where, text] of Object.entries(parts)) {
        if (typeof text !== 'string' || !text) continue;
        if (this.forms(value).some((f) => text.includes(f))) hits.push({ name, where });
      }
    }
    return hits;
  }
}

// Marks a field as holding a secret: drawn as dots from now on, with no "show password" button.
export const SECRET_CSS = '[data-bridge-secret]{-webkit-text-security:disc !important}[data-bridge-secret]::-ms-reveal,[data-bridge-secret]::-ms-clear{display:none !important}';
export const markSecretField = (el, css) => {
  el.setAttribute('data-bridge-secret', '');
  const root = el.getRootNode();
  const host = root instanceof ShadowRoot ? root : document.head || document.documentElement;
  if (!host.querySelector('style[data-bridge-secret-style]')) {
    const s = document.createElement('style');
    s.setAttribute('data-bridge-secret-style', '');
    s.textContent = css;
    host.appendChild(s);
  }
};
// Fields where typed text is private by nature. Plain text in a command is public, so these only take secrets.
export const isPrivateField = (el) => {
  const ac = (el.getAttribute('autocomplete') || '').toLowerCase();
  return el.type === 'password' || /(^|\s)(current-password|new-password|one-time-code|cc-number|cc-csc|cc-exp)/.test(ac);
};
// What the page currently shows as readable text, for checking that no secret is among it. Runs in the page; no
// secret is passed in (the comparison happens outside the page).
export const visibleText = () => ({
  title: document.title,
  // A field counts as hidden only while it is really drawn as dots: a password field, or a marked field whose
  // masking style is in effect (a page can replace an element or drop a style).
  fields: [...document.querySelectorAll('input,textarea,select')].filter((el) => !(el.type === 'password' || (el.hasAttribute('data-bridge-secret') && getComputedStyle(el).webkitTextSecurity === 'disc'))).map((el) => el.value || '').join('\n'),
  // Text the page shows that has been drawn as dots (see hideShown) is no longer readable in a picture.
  text: (() => {
    if (!document.body) return '';
    const marked = [...document.querySelectorAll('span[data-bridge-secret]')].filter((el) => getComputedStyle(el).webkitTextSecurity === 'disc');
    const keep = marked.map((el) => el.textContent);
    marked.forEach((el) => { el.textContent = '\u2022'.repeat(8); });
    const t = document.body.innerText;
    marked.forEach((el, i) => { el.textContent = keep[i]; });
    return t;
  })(),
});

// Where the page shows a typed secret as text, draw that text as dots; where another field holds it, mark that
// field. Runs in the page before pictures are taken. Returns how many places were covered.
export const hideShown = ({ forms, css }) => {
  let n = 0;
  const style = (root) => {
    const host = root instanceof ShadowRoot ? root : document.head || document.documentElement;
    if (!host.querySelector('style[data-bridge-secret-style]')) { const s = document.createElement('style'); s.setAttribute('data-bridge-secret-style', ''); s.textContent = css; host.appendChild(s); }
  };
  const walk = (root) => {
    const tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const nodes = [];
    for (let t = tw.nextNode(); t; t = tw.nextNode()) nodes.push(t);
    for (let node of nodes) {
      const parent = node.parentElement;
      if (!parent || parent.closest('[data-bridge-secret],script,style,noscript,textarea')) continue;
      for (let guard = 0; guard < 20; guard++) {
        const text = node.nodeValue || '';
        let at = -1, len = 0;
        for (const f of forms) { const i = text.indexOf(f); if (i >= 0 && (at < 0 || i < at)) { at = i; len = f.length; } }
        if (at < 0) break;
        const hit = node.splitText(at);
        const rest = hit.splitText(len);
        const span = document.createElement('span');
        span.setAttribute('data-bridge-secret', '');
        hit.parentNode.insertBefore(span, hit);
        span.appendChild(hit);
        style(span.getRootNode());
        n++;
        node = rest;
      }
    }
    for (const el of root.querySelectorAll('*')) if (el.shadowRoot) walk(el.shadowRoot);
  };
  if (document.body) walk(document.body);
  for (const el of document.querySelectorAll('input,textarea')) {
    if (el.type === 'password' || el.hasAttribute('data-bridge-secret')) continue;
    if (forms.some((f) => (el.value || '').includes(f))) { el.setAttribute('data-bridge-secret', ''); style(el.getRootNode()); n++; }
  }
  return n;
};

// ------------------------------------------------------------------------------------------- saved sign-ins
// A saved sign-in is the browser's cookies and site storage. It is only ever written sealed: AES-256-GCM with a
// key stretched (scrypt) from the repository secret BRIDGE_STATE_KEY. Without that secret it can't be read.
const MAGIC = Buffer.from('BBSIGNIN1');
export function sealState(state, passphrase) {
  if (!passphrase || String(passphrase).length < 16) throw new Error('BRIDGE_STATE_KEY must be at least 16 characters.');
  const salt = crypto.randomBytes(16), iv = crypto.randomBytes(12);
  const key = crypto.scryptSync(String(passphrase), salt, 32);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([c.update(Buffer.from(JSON.stringify(state))), c.final()]);
  return Buffer.concat([MAGIC, salt, iv, c.getAuthTag(), body]);
}
export function openState(buf, passphrase) {
  if (!Buffer.isBuffer(buf) || buf.length < MAGIC.length + 44 || !buf.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error('not a saved sign-in');
  let o = MAGIC.length;
  const salt = buf.subarray(o, o += 16), iv = buf.subarray(o, o += 12), tag = buf.subarray(o, o += 16);
  const d = crypto.createDecipheriv('aes-256-gcm', crypto.scryptSync(String(passphrase), salt, 32), iv);
  d.setAuthTag(tag);
  return JSON.parse(Buffer.concat([d.update(buf.subarray(o)), d.final()]).toString());
}
