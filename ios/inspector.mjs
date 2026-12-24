// The page in Mobile Safari, seen through the Web Inspector: the same connection a Mac's Safari uses to inspect a
// phone ("Develop" menu). It reads and runs script in the page; it touches nothing. Safari stays as a person has it
// (safaridriver would put it into its automation window). Simulator only: a socket on this machine. No packages.
import net from 'node:net';
import { randomUUID } from 'node:crypto';
import { encode, decode } from './bplist.mjs';

const SAFARI = 'com.apple.mobilesafari';

export class Inspector {
  constructor(socketPath, { log = () => {} } = {}) {
    this.path = socketPath; this.log = log;
    this.me = randomUUID().toUpperCase();
    this.apps = new Map();       // application id -> { bundle, name }
    this.pages = new Map();      // "app/page" -> { app, page, url, title, type }
    this.links = new Map();      // sender id -> Link
    this.left = Buffer.alloc(0);
    this.heard = 0;              // messages received
  }
  async connect() {
    this.sock = net.connect(this.path);
    await new Promise((ok, no) => { this.sock.once('connect', ok); this.sock.once('error', no); });
    this.sock.on('error', () => {});
    this.sock.on('close', () => { this.closed = true; for (const l of this.links.values()) l.drop('the inspector connection closed'); });
    this.sock.on('data', (d) => {
      this.left = Buffer.concat([this.left, d]);
      while (this.left.length >= 4) {
        const n = this.left.readUInt32BE(0);
        if (this.left.length < 4 + n) break;
        const one = this.left.subarray(4, 4 + n);
        this.left = this.left.subarray(4 + n);
        let m; try { m = decode(one); } catch (e) { this.log('inspector: a message could not be read:', e.message); continue; }
        this.heard++;
        this.take(m);
      }
    });
    this.send('_rpc_reportIdentifier:', {});
  }
  send(selector, args) {
    const b = encode({ __selector: selector, __argument: { WIRConnectionIdentifierKey: this.me, ...args } });
    const n = Buffer.alloc(4); n.writeUInt32BE(b.length);
    this.sock.write(Buffer.concat([n, b]));
  }
  take({ __selector: s, __argument: a = {} }) {
    const app = (d) => {
      const id = d.WIRApplicationIdentifierKey;
      this.apps.set(id, { bundle: d.WIRApplicationBundleIdentifierKey, name: d.WIRApplicationNameKey, host: d.WIRHostApplicationIdentifierKey });
      this.send('_rpc_forwardGetListing:', { WIRApplicationIdentifierKey: id });
    };
    if (s === '_rpc_reportConnectedApplicationList:') Object.values(a.WIRApplicationDictionaryKey || {}).forEach(app);
    else if (s === '_rpc_applicationConnected:' || s === '_rpc_applicationUpdated:') app(a);
    else if (s === '_rpc_applicationDisconnected:') {
      const id = a.WIRApplicationIdentifierKey;
      this.apps.delete(id);
      for (const [k, p] of this.pages) if (p.app === id) this.pages.delete(k);
      for (const l of this.links.values()) if (l.page.app === id) l.drop('Safari was closed');
    } else if (s === '_rpc_applicationSentListing:') {
      const id = a.WIRApplicationIdentifierKey;
      const had = new Set(this.pages.keys());
      for (const [k, p] of this.pages) if (p.app === id) this.pages.delete(k);
      for (const p of Object.values(a.WIRListingKey || {})) {
        if (p.WIRPageIdentifierKey === undefined) continue;
        this.pages.set(`${id}/${p.WIRPageIdentifierKey}`, { app: id, page: p.WIRPageIdentifierKey, url: p.WIRURLKey || '', title: p.WIRTitleKey || '', type: p.WIRTypeKey || '' });
      }
      if (this.onTab) for (const t of this.tabs()) if (!had.has(`${t.app}/${t.page}`)) this.onTab(t);
    } else if (s === '_rpc_applicationSentData:') {
      const link = this.links.get(a.WIRDestinationKey);
      if (link) link.take(JSON.parse(a.WIRMessageDataKey.toString('utf8')));
    }
  }
  // Safari's own web pages (not other apps', nor service workers).
  tabs() {
    return [...this.pages.values()].filter((p) => /Page$/.test(p.type) && [this.apps.get(p.app), this.apps.get(this.apps.get(p.app)?.host)].some((x) => x?.bundle === SAFARI));
  }
  async waitForSafari(ms) {
    for (const end = Date.now() + ms; ;) {
      if ([...this.apps.values()].some((a) => a.bundle === SAFARI)) return true;
      if (this.closed || Date.now() > end) return false;
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  async waitForTab(ms = 20000, fits = () => true) {
    const end = Date.now() + ms;
    for (;;) {
      const t = this.tabs().filter(fits);
      if (t.length) return t;
      if (Date.now() > end) throw new Error(`Safari showed the inspector no page within ${Math.round(ms / 1000)} s (it lists: ${[...this.apps.values()].map((a) => a.bundle).join(', ') || 'no applications'})`);
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  // A page takes one link at a time: a second one is never answered, so the one there is is used again.
  async open(page, ms) {
    const had = [...this.links.values()].find((l) => l.page.page === page.page && l.page.app === page.app && !l.gone);
    if (had) { await had.started; return had; }
    const l = new Link(this, page);
    l.started = l.start(ms);
    try { await l.started; return l; } catch (e) { l.close(); throw e; }
  }
  close() { this.sock?.destroy(); }
}

// One page. Commands go to its current "target": Safari makes a new one when a navigation changes the process.
export class Link {
  constructor(inspector, page) { this.i = inspector; this.page = page; this.id = randomUUID().toUpperCase(); this.seq = 0; this.waiting = new Map(); this.targets = []; this.dead = new Set(); this.on = () => {}; }
  async start(ms = 10000) {
    this.i.links.set(this.id, this);
    this.i.send('_rpc_forwardSocketSetup:', { WIRApplicationIdentifierKey: this.page.app, WIRPageIdentifierKey: this.page.page, WIRSenderKey: this.id, WIRMessageDataTypeChunkSupportedKey: 0 });
    const end = Date.now() + ms;
    while (!this.targets.length) {
      if (this.gone) throw new Error(this.gone);
      if (Date.now() > end) throw new Error('the page did not answer the inspector');
      await new Promise((r) => setTimeout(r, 30));
    }
    // A page on another site is a new one. It waits, before its first request, until it is told to go on (take).
    this.holds = await this.command('Target.setPauseOnStart', { pauseOnStart: true }).then(() => true, () => false);
  }
  // A command about the pages themselves, not to one of them.
  command(method, params, ms = 5000) {
    const id = 1e6 + ++this.seq;
    return new Promise((ok, no) => {
      const t = setTimeout(() => { this.waiting.delete(id); no(new Error(`${method}: no answer`)); }, ms);
      this.waiting.set(id, { ok: (v) => { clearTimeout(t); ok(v); }, no: (e) => { clearTimeout(t); no(e); } });
      this.i.send('_rpc_forwardSocketData:', { WIRApplicationIdentifierKey: this.page.app, WIRPageIdentifierKey: this.page.page, WIRSenderKey: this.id, WIRSocketDataKey: Buffer.from(JSON.stringify({ id, method, params })) });
    });
  }
  // What has to be in place before the new page does anything is put there while it waits. It goes on only then: "on"
  // answers false for a page that must not (no time limit lets it go; a page let go early once sent a form).
  async arrives({ type, targetId, isPaused }) {
    if (type === 'page' && await this.on('arriving', {}, targetId) === false) return;
    for (let i = 0; isPaused && i < 5 && !this.gone && !this.dead.has(targetId); i++) if (await this.command('Target.resume', { targetId }).then(() => true, () => false)) return;
  }
  close() { this.i.send('_rpc_forwardDidClose:', { WIRApplicationIdentifierKey: this.page.app, WIRPageIdentifierKey: this.page.page, WIRSenderKey: this.id }); this.drop('the link to the page was closed'); }
  drop(why) { this.gone = why; for (const w of this.waiting.values()) w.no(new Error(why)); this.waiting.clear(); this.i.links.delete(this.id); }
  tell(s) { (this.i.trace ||= []).push(`${Date.now() % 1000000} ${s}`); }
  take(m) {
    const p = m.params || {};
    if (/^Target\./.test(m.method || '') && m.method !== 'Target.dispatchMessageFromTarget') this.tell(`${m.method.slice(7)} ${JSON.stringify(p).slice(0, 260)}`);
    if (m.error) this.tell(`ERR ${m.id} ${m.error.message}`);
    // Going back brings a page up again under the name it had: it is a new one, with nothing in place yet.
    if (m.method === 'Target.targetCreated') { this.dead.delete(p.targetInfo.targetId); this.guards?.delete(p.targetInfo.targetId); this.arrives(p.targetInfo).catch(() => {}); if (p.targetInfo.type === 'page') { if (p.targetInfo.isProvisional) this.next = p.targetInfo.targetId; else this.targets.push(p.targetInfo.targetId); } }
    else if (m.method === 'Target.didCommitProvisionalTarget') { this.targets = [p.newTargetId]; this.on('target', p, p.newTargetId); }
    else if (m.method === 'Target.targetDestroyed') {
      this.dead.add(p.targetId);
      this.targets = this.targets.filter((t) => t !== p.targetId);
      for (const [id, w] of this.waiting) if (w.target === p.targetId) { this.waiting.delete(id); w.no(new Error('the page changed while the script ran')); }
    } else if (m.method === 'Target.dispatchMessageFromTarget') {
      const inner = JSON.parse(p.message); if (inner.method === 'Network.requestIntercepted' || inner.error) this.tell(`from ${p.targetId}: ${JSON.stringify(inner).slice(0, 200)}`);
      const w = this.waiting.get(inner.id);
      if (w) { this.waiting.delete(inner.id); inner.error ? w.no(new Error(inner.error.message)) : w.ok(inner.result); } else if (inner.method) this.on(inner.method, inner.params, p.targetId);
    } else if (m.id > 1e6 && this.waiting.has(m.id)) { const w = this.waiting.get(m.id); this.waiting.delete(m.id); m.error ? w.no(new Error(m.error.message)) : w.ok(m.result);
    } else if (m.error && this.waiting.has(m.id)) { const w = this.waiting.get(m.id); this.waiting.delete(m.id); w.no(new Error(m.error.message)); }
  }
  // to: one target by its name (a page that is still arriving asks before it is the current one).
  async send(method, params = {}, ms = 15000, to = null) {
    if (this.gone) throw new Error(this.gone);
    const end = Date.now() + ms;
    while (!to && !this.targets.length) { if (Date.now() > end) throw new Error('the page did not answer the inspector'); await new Promise((r) => setTimeout(r, 20)); }
    const id = ++this.seq, target = to || this.targets[this.targets.length - 1];
    if (to) this.tell(`${id} ${method} -> ${to}`);
    const data = Buffer.from(JSON.stringify({ id, method: 'Target.sendMessageToTarget', params: { targetId: target, message: JSON.stringify({ id, method, params }) } }));
    return new Promise((ok, no) => {
      const t = setTimeout(() => { this.waiting.delete(id); no(new Error(`the page did not answer within ${Math.round(ms / 1000)} s`)); }, ms);
      this.waiting.set(id, { target, ok: (v) => { clearTimeout(t); ok(v); }, no: (e) => { clearTimeout(t); no(e); } });
      this.i.send('_rpc_forwardSocketData:', { WIRApplicationIdentifierKey: this.page.app, WIRPageIdentifierKey: this.page.page, WIRSenderKey: this.id, WIRSocketDataKey: data });
    });
  }
  // Runs a function in the page and returns what it returns (JSON). A promise is waited for.
  async evaluate(fn, arg, ms = 15000) {
    const src = typeof fn === 'function' ? `(${fn})(${JSON.stringify(arg) ?? 'undefined'})` : String(fn);
    let r = await this.send('Runtime.evaluate', { expression: `(async () => JSON.stringify(await (${src})))()`, objectGroup: 'bridge' }, ms);
    if (!r.wasThrown && r.result?.objectId) {
      r = await this.send('Runtime.awaitPromise', { promiseObjectId: r.result.objectId, returnByValue: true }, ms)
        .catch((e) => { throw /Missing injected script/.test(e.message) ? new Error('the page changed to another one while the script ran') : e; });
    }
    if (r.wasThrown) throw new Error(r.result?.description || String(r.result?.value ?? 'the script failed'));
    return r.result?.value === undefined ? undefined : JSON.parse(r.result.value);
  }
}
