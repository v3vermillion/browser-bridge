// Secrets: text a session may type into a page (a password, a login name) that must never appear in anything the
// session publishes. Session commands and results travel through git branches, which anyone can read in a public
// repo, so a secret is never written in a command: it is stored as a GitHub Actions secret named
// BRIDGE_SECRET_<NAME>, and a command only names it ("type 4 secret:NAME").
//
// What keeps it out of the output:
//   - the field it is typed into is drawn as dots from then on, in every kind of picture (page screenshots,
//     whole-screen screenshots, recordings, printed pages);
//   - every text result is searched for the value before it is written, and the value replaced by [secret NAME];
//   - if the page itself shows the value as readable text (a "hello, <name>" line, the address bar, another
//     field), the pictures of that step are withheld and the result says so;
//   - a secret is only typed on the sites listed for it in the repo variable BRIDGE_SECRET_SITES, so a command
//     can't send it somewhere else;
//   - every value is registered with GitHub's log masking the moment it is read (GitHub itself only hides the
//     stored lines "NAME=value", not a value printed on its own, e.g. in an error);
//   - a session that types a secret never runs script, CSS or HTML supplied in a command, before or after
//     (session.mjs): removing the value from results only catches forms it can recognise, and a script could
//     hand it back in any other.
// This guards against accidents. Anyone who can change the repo's workflows can read its secrets anyway.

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
    const allowed = this.sites.get(key) || [];
    if (!allowed.length) throw new Error(`Secret ${key} has no site it may be typed on. Add it to the repository variable BRIDGE_SECRET_SITES, e.g. {"${key}": ["${host || 'example.org'}"]} ("file" allows pages opened from a file), then start a new session.`);
    if (!allowed.some((h) => host === h || host.endsWith('.' + h))) throw new Error(`Secret ${key} may only be typed on ${allowed.join(', ')}; this page is on ${host || 'an unknown site'}. Not typed.`);
    this.used.add(key);
    return value;
  }

  // Every form a value can take in text results: as is, inside JSON, in a web address, in form encoding.
  forms(value) {
    const out = new Set([value, JSON.stringify(value).slice(1, -1), encodeURIComponent(value), encodeURIComponent(value).replace(/%20/g, '+'), encodeURI(value)]);
    return [...out].filter((v) => v.length >= MIN).sort((a, b) => b.length - a.length);
  }

  scrub(text) {
    if (typeof text !== 'string' || !this.values.size) return text;
    let out = text;
    for (const [name, value] of this.values) {
      for (const f of this.forms(value)) if (out.includes(f)) out = out.split(f).join(`[secret ${name}]`);
    }
    return out;
  }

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
  text: document.body ? document.body.innerText : '',
  title: document.title,
  // A field counts as hidden only while it is really drawn as dots (a page's own styles could undo the marking).
  fields: [...document.querySelectorAll('input,textarea,select')].filter((el) => !(el.type === 'password' || (el.hasAttribute('data-bridge-secret') && getComputedStyle(el).webkitTextSecurity === 'disc'))).map((el) => el.value || '').join('\n'),
});
