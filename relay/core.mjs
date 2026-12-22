// The private relay's whole logic: mailboxes held in memory.
//
// The machine that runs the browser and the client both connect OUT to the relay over plain HTTPS; each leaves
// sealed frames for the other and picks its own up with a long poll. The relay cannot read a frame (they are
// encrypted end to end, see engine/channel.mjs), keeps them only in memory, deletes each one as soon as the
// receiver confirms it, and forgets one nobody collected after ten minutes. It writes nothing to storage and
// logs nothing.
//
// This file has no platform code in it: the Cloudflare Worker (worker.js) and the local test server (local.mjs)
// both run exactly this.
//
//   POST   /v1/s/<sid>/<box>                      leave a frame in a box          -> {"n": 7, "epoch": "..."}
//   GET    /v1/s/<sid>/<box>?after=6&epoch=...&wait=25
//                                                 frames after number 6 (confirming 1..6, which are deleted);
//                                                 waits up to 25 s for one to arrive
//   GET    /v1/s/<sid>/<box>?take=1&wait=25       take one frame out (for a box several machines wait at)
//   POST   /v1/s/<sid>/<box>?ifwaiting=1           leave a frame only if someone is waiting to take one (else 409)
//   DELETE /v1/s/<sid>                            forget everything for this session now
//   GET    /v1/health                             {"ok": true}
//
// Who may call: the holder of the relay's token (every request above), or the holder of a SESSION PASS: a note
// signed with a key derived from the token that names one session and a time it runs out. A pass opens the
// mailboxes of its own session only (POST and GET), and only while the machine that issued it is serving the
// session: the machine says so every few seconds, and when it stops (the session ended, or the machine died)
// the pass opens nothing.
//
//   POST   /v1/s/<sid>?serve=1                    (token only) passes for this session are welcome for 90 s more
//   DELETE /v1/s/<sid>?close=1                    (token only) forget everything, and refuse passes from now on
//
// Checking a pass needs no storage and no list of passes: the signature, the time and the session's name.
//
// "epoch" names this copy of the mailboxes. If the relay is restarted its memory is gone and the epoch changes:
// both ends see that and send again whatever had not been answered. A confirmation from before a restart is
// ignored (its "epoch" does not match), so it can never delete a newer frame.

export const LIMITS = {
  frame: 4 * 1024 * 1024,        // one frame; a larger message is sent as several
  queued: 64 * 1024 * 1024,      // everything waiting in one session
  reply: 16 * 1024 * 1024,       // one answer to a poll
  waitSeconds: 25,               // longest a poll is held
  keepSeconds: 600,              // a frame nobody collected is forgotten after this
};

const hex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');

export class Mailboxes {
  constructor({ now = Date.now } = {}) {
    this.now = now;
    this.epoch = hex(crypto.getRandomValues(new Uint8Array(8)));
    this.boxes = new Map();
    this.bytes = 0;
    this.servedUntil = 0;     // passes are let in until then (the machine says "serve" every few seconds)
    this.closed = false;      // the session was closed: passes are refused
  }

  box(name) {
    let b = this.boxes.get(name);
    if (!b) this.boxes.set(name, (b = { n: 0, frames: [], waiters: new Set() }));
    return b;
  }

  drop(b, keep) {
    const kept = [];
    for (const f of b.frames) { if (keep(f)) kept.push(f); else this.bytes -= f.bytes.length; }
    b.frames = kept;
  }

  expire() {
    const oldest = this.now() - LIMITS.keepSeconds * 1000;
    for (const b of this.boxes.values()) if (b.frames.length && b.frames[0].at < oldest) this.drop(b, (f) => f.at >= oldest);
  }

  // ifWaiting: only if someone is waiting to take a frame from this box right now (else nothing is kept).
  post(name, bytes, { ifWaiting = false } = {}) {
    this.expire();
    if (ifWaiting && ![...this.box(name).waiters].some((w) => w.take)) return { error: 'nobody is waiting', status: 409 };
    if (!bytes || !bytes.length) return { error: 'empty frame', status: 400 };
    if (bytes.length > LIMITS.frame) return { error: 'frame too large', status: 413 };
    if (this.bytes + bytes.length > LIMITS.queued) return { error: 'too much waiting to be collected', status: 429 };
    const b = this.box(name);
    b.frames.push({ n: ++b.n, bytes, at: this.now() });
    this.bytes += bytes.length;
    // A "take" waiter consumes the frame, so only one is woken; the others keep waiting.
    for (const w of [...b.waiters]) { w.wake(); if (w.take) break; }
    return { n: b.n };
  }

  collect(b, after, take) {
    if (take) {
      const f = b.frames.shift();
      if (!f) return [];
      this.bytes -= f.bytes.length;
      return [f];
    }
    if (after > 0) this.drop(b, (f) => f.n > after);
    const out = [];
    let size = 0;
    for (const f of b.frames) {
      if (out.length && size + f.bytes.length > LIMITS.reply) break;
      out.push(f);
      size += f.bytes.length;
    }
    return out;
  }

  // after: the last frame number the caller has (0 = none); epoch: the epoch it was numbered under.
  async get(name, { after = 0, epoch = null, wait = 0, take = false } = {}, signal) {
    this.expire();
    const b = this.box(name);
    if (epoch !== this.epoch) after = 0;
    let frames = this.collect(b, after, take);
    const ms = Math.min(Math.max(Number(wait) || 0, 0), LIMITS.waitSeconds) * 1000;
    if (!frames.length && ms > 0 && !(signal && signal.aborted)) {
      let gone = false;
      await new Promise((resolve) => {
        const w = { take, wake: () => { clearTimeout(timer); b.waiters.delete(w); resolve(); } };
        const timer = setTimeout(w.wake, ms);
        b.waiters.add(w);
        if (signal) signal.addEventListener('abort', () => { gone = true; w.wake(); }, { once: true });
      });
      // A caller that hung up gets nothing (so a "take" does not swallow a frame nobody will read).
      frames = gone ? [] : this.collect(b, after, take);
    }
    return frames;
  }

  wipe() {
    for (const b of this.boxes.values()) for (const w of [...b.waiters]) w.wake();
    this.boxes.clear();
    this.bytes = 0;
  }
}

// Frames in one answer: [number, 4 bytes][length, 4 bytes][bytes] and so on.
export function packFrames(frames) {
  const out = new Uint8Array(frames.reduce((s, f) => s + 8 + f.bytes.length, 0));
  const view = new DataView(out.buffer);
  let at = 0;
  for (const f of frames) {
    view.setUint32(at, f.n); view.setUint32(at + 4, f.bytes.length);
    out.set(f.bytes, at + 8);
    at += 8 + f.bytes.length;
  }
  return out;
}
export function unpackFrames(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const frames = [];
  for (let at = 0; at + 8 <= bytes.length;) {
    const n = view.getUint32(at), len = view.getUint32(at + 4);
    if (at + 8 + len > bytes.length) throw new Error('The relay sent a cut-off answer.');
    frames.push({ n, bytes: bytes.subarray(at + 8, at + 8 + len) });
    at += 8 + len;
  }
  return frames;
}

// "/v1/s/<sid>/<box>" -> { sid, box }; "/v1/s/<sid>" -> { sid }; "/v1/health" -> { health: true }; else null.
export function parsePath(pathname) {
  if (pathname === '/v1/health') return { health: true };
  const m = /^\/v1\/s\/([a-f0-9]{16,64})(?:\/([a-z0-9]{1,16}))?$/.exec(pathname);
  return m ? { sid: m[1], box: m[2] || null } : null;
}

// Is this the right "Authorization: Bearer <token>"? Compared without stopping at the first wrong character.
export function authorized(header, token) {
  const given = String(header || '').replace(/^Bearer\s+/i, '');
  if (!token || given.length !== token.length) return false;
  let diff = 0;
  for (let i = 0; i < token.length; i++) diff |= given.charCodeAt(i) ^ token.charCodeAt(i);
  return diff === 0;
}

// ---------------------------------------------------------------------------- session passes
// pass = "bp1.<sid>.<runs out, seconds since 1970>.<signature>"
// signature = HMAC-SHA-256(pass key, "browser-bridge pass v1|<sid>|<runs out>"), pass key = HMAC-SHA-256(token,
// "browser-bridge pass v1"): the token itself is only ever used to be let in, never to sign.
// (engine/channel.mjs makes passes with Node's own crypto; this file checks them with WebCrypto, which the
// Worker has. engine/selftest-relay.mjs checks that the two agree.)
export const PASS_LABEL = 'browser-bridge pass v1';
export const PASS_FORM = /^bp1\.([a-f0-9]{16,64})\.(\d{10})\.([A-Za-z0-9_-]{43})$/;
export const SERVE_SECONDS = 90;
const text = new TextEncoder();
const fromBase64Url = (t) => Uint8Array.from(atob(t.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const passKeys = new Map();
async function passKey(token) {
  let k = passKeys.get(token);
  if (!k) {
    const hmacKey = (raw, uses) => crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, uses);
    k = await hmacKey(await crypto.subtle.sign('HMAC', await hmacKey(text.encode(token), ['sign']), text.encode(PASS_LABEL)), ['verify']);
    passKeys.clear();
    passKeys.set(token, k);
  }
  return k;
}

// Who is calling? `p` is the parsed path. -> { as: 'master' } | { as: 'pass', sid, until } | { as: null, why }
export async function admit(header, token, p, now = Date.now()) {
  if (!token) return { as: null, why: 'not allowed' };
  if (authorized(header, token)) return { as: 'master' };
  const m = PASS_FORM.exec(String(header || '').replace(/^Bearer\s+/i, ''));
  if (!m) return { as: null, why: 'not allowed' };
  const good = await crypto.subtle.verify('HMAC', await passKey(token), fromBase64Url(m[3]), text.encode(`${PASS_LABEL}|${m[1]}|${m[2]}`));
  if (!good) return { as: null, why: 'not allowed' };
  if (Number(m[2]) * 1000 <= now) return { as: null, why: 'pass ran out' };
  // A pass opens the mailboxes of its own session, and nothing else (not another session, not "health").
  if (!p || p.sid !== m[1] || !p.box) return { as: null, why: 'not allowed' };
  return { as: 'pass', sid: m[1], until: Number(m[2]) * 1000 };
}

const JSON_HEADERS = { 'content-type': 'application/json', 'cache-control': 'no-store' };
export const json = (status, body) => ({ status, headers: JSON_HEADERS, body: JSON.stringify(body) });

// One request for one session's mailboxes. `params` is a URLSearchParams; `body` a Uint8Array (POST).
// `as`: 'master' (the relay's token) or 'pass' (a session pass, already checked by admit()).
export async function handle(boxes, { method, box, params, body, signal, as = 'master' }) {
  if (as !== 'master') {
    if (boxes.closed) return json(410, { error: 'session closed' });
    if (!(boxes.servedUntil > boxes.now())) return json(403, { error: 'nobody is serving this session' });
    if (!box || (method !== 'GET' && method !== 'POST')) return json(403, { error: 'not for a session pass' });
  }
  if (method === 'DELETE' && !box) {
    boxes.wipe();
    if (params.get('close') === '1') { boxes.closed = true; boxes.servedUntil = 0; }
    return json(200, { ok: true, ...(boxes.closed ? { closed: true } : {}) });
  }
  if (method === 'POST' && !box && params.get('serve') === '1') {
    if (boxes.closed) return json(410, { error: 'session closed' });
    boxes.servedUntil = boxes.now() + SERVE_SECONDS * 1000;
    return json(200, { ok: true, served: SERVE_SECONDS });
  }
  if (!box) return json(404, { error: 'no such address' });
  if (method === 'POST') {
    const r = boxes.post(box, body, { ifWaiting: params.get('ifwaiting') === '1' });
    return r.error ? json(r.status, { error: r.error }) : json(200, { n: r.n, epoch: boxes.epoch });
  }
  if (method === 'GET') {
    const frames = await boxes.get(box, {
      after: Number(params.get('after')) || 0, epoch: params.get('epoch'), wait: Number(params.get('wait')) || 0, take: params.get('take') === '1',
    }, signal);
    return { status: 200, headers: { 'content-type': 'application/octet-stream', 'cache-control': 'no-store', 'x-relay-epoch': boxes.epoch }, body: packFrames(frames) };
  }
  return json(405, { error: 'not a relay request' });
}
