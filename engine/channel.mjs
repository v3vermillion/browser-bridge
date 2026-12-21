// The private channel: how the machine that runs the browser talks to the client through the relay (relay/)
// without the relay, GitHub or anyone else being able to read it.
//
// One string connects the two ends: BRIDGE_RELAY = "<relay address>#<key>". The key never leaves the two ends:
//   - the relay is shown only a token derived from it (enough to be let in, useless for reading),
//   - every message is encrypted and signed with keys derived from it for this one session and direction.
// So the relay passes sealed frames it cannot open, and a frame that was changed, or made for another session
// or direction, is refused by the receiver.
//
// Sealing uses only what both Node and Python's standard library have (the client is a single stdlib file):
// a SHAKE-256 keystream to encrypt, then HMAC-SHA-256 over the result ("encrypt, then authenticate").
//
//   message   = [4 bytes: header length][header JSON][file bytes, one after another]      header.files = [[name, size], ...]
//   sealed    = [1][16 random bytes][message XOR SHAKE-256(encryption key + the 16 bytes)][HMAC-SHA-256 of all before]
//   one frame = [1][8 random bytes naming the message][part number][number of parts][that part of "sealed"]
//
// The same code is written in Python in client/bridge.py; engine/selftest-relay.mjs checks they agree.

import crypto from 'node:crypto';

const PART = 3 * 1024 * 1024;
const VERSION = 1;

export class RelayError extends Error {}

// "https://relay.example.workers.dev#<43 characters>" -> { url, key }
export function parseRelay(text) {
  const m = /^(https?:\/\/[^\s#]+?)\/?#([A-Za-z0-9_-]{43})=?$/.exec(String(text || '').trim());
  if (!m) throw new RelayError('BRIDGE_RELAY must be the relay address, then #, then its key (bridge.py relay new makes one).');
  return { url: m[1], key: Buffer.from(m[2], 'base64url') };
}
export const newRelayKey = () => crypto.randomBytes(32).toString('base64url');

const hmac = (key, text) => crypto.createHmac('sha256', key).update(text).digest();
// What the relay is given to recognise its users by. It cannot be turned back into the key.
export const relayToken = (key) => hmac(key, 'browser-bridge relay token v1').toString('hex');
// The session's address at the relay: not the public session id, and not guessable from it.
export const relaySid = (key, id) => hmac(key, `browser-bridge relay session v1|${id}`).toString('hex').slice(0, 40);
const keysFor = (key, id, direction) => ({ enc: hmac(key, `browser-bridge enc v1|${id}|${direction}`), mac: hmac(key, `browser-bridge mac v1|${id}|${direction}`) });

function xorStream(k, nonce, data) {
  const stream = crypto.createHash('shake256', { outputLength: data.length || 1 }).update(k.enc).update(nonce).digest();
  const out = Buffer.allocUnsafe(data.length);
  for (let i = 0; i < data.length; i++) out[i] = data[i] ^ stream[i];
  return out;
}

export function seal(k, header, files = []) {
  const head = Buffer.from(JSON.stringify({ ...header, files: files.map((f) => [f.name, f.data.length]) }));
  const len = Buffer.alloc(4);
  len.writeUInt32BE(head.length);
  const message = Buffer.concat([len, head, ...files.map((f) => f.data)]);
  const nonce = crypto.randomBytes(16);
  const body = Buffer.concat([Buffer.from([VERSION]), nonce, xorStream(k, nonce, message)]);
  return Buffer.concat([body, crypto.createHmac('sha256', k.mac).update(body).digest()]);
}

export function open(k, sealed) {
  if (sealed.length < 1 + 16 + 4 + 32 || sealed[0] !== VERSION) throw new RelayError('A message from the relay was not in a form this version reads.');
  const body = sealed.subarray(0, sealed.length - 32);
  const tag = crypto.createHmac('sha256', k.mac).update(body).digest();
  if (!crypto.timingSafeEqual(tag, sealed.subarray(sealed.length - 32))) throw new RelayError('A message from the relay was not made with this session\'s key (changed on the way, or meant for another session); it was not used.');
  const message = xorStream(k, body.subarray(1, 17), body.subarray(17));
  const headLen = message.readUInt32BE(0);
  const header = JSON.parse(message.subarray(4, 4 + headLen).toString());
  const files = [];
  let at = 4 + headLen;
  for (const [name, size] of header.files || []) { files.push({ name, data: message.subarray(at, at + size) }); at += size; }
  delete header.files;
  return { header, files };
}

function frames(sealed) {
  const id = crypto.randomBytes(8);
  const count = Math.max(1, Math.ceil(sealed.length / PART));
  return Array.from({ length: count }, (_, i) => {
    const head = Buffer.alloc(13);
    head[0] = VERSION; id.copy(head, 1); head.writeUInt16BE(i, 9); head.writeUInt16BE(count, 11);
    return Buffer.concat([head, sealed.subarray(i * PART, (i + 1) * PART)]);
  });
}

// One end of a session's private channel. me: 'machine' or 'client'.
export class RelayLink {
  constructor({ url, key, id, me }) {
    const [mine, theirs] = me === 'machine' ? ['m', 'c'] : ['c', 'm'];
    Object.assign(this, { url, id, inbox: mine, outbox: theirs, token: relayToken(key), sid: relaySid(key, id) });
    this.sendKeys = keysFor(key, id, `${mine}>${theirs}`);
    this.readKeys = keysFor(key, id, `${theirs}>${mine}`);
    this.after = 0; this.epoch = null; this.restarted = false;
    this.parts = new Map(); this.seen = [];
  }

  async call(method, path, body, waitSeconds = 0) {
    let res;
    try {
      res = await fetch(this.url + path, { method, body, headers: { authorization: `Bearer ${this.token}`, ...(body ? { 'content-type': 'application/octet-stream' } : {}) }, signal: AbortSignal.timeout((waitSeconds + 20) * 1000) });
    } catch (e) { throw new RelayError(`The relay could not be reached (${e.cause?.code || e.name || 'network error'}).`); }
    if (res.status === 401) throw new RelayError('The relay refused this key: BRIDGE_RELAY here does not match the relay\'s token.');
    if (!res.ok && res.status !== 409) throw new RelayError(`The relay answered HTTP ${res.status}.`);
    return res;
  }

  async retrying(run, tries = 4) {
    for (let i = 1; ; i++) {
      try { return await run(); }
      catch (e) { if (i >= tries || /refused this key/.test(e.message)) throw e; await new Promise((r) => setTimeout(r, 400 * i * i)); }
    }
  }

  async health() { return (await (await this.call('GET', '/v1/health')).json()).ok === true; }

  noteEpoch(epoch) {
    if (this.epoch && epoch && epoch !== this.epoch) { this.restarted = true; this.after = 0; this.parts.clear(); }
    if (epoch) this.epoch = epoch;
  }

  // ifWaiting: hand the message over only if the other end is waiting for one right now ("take"); returns
  // false, and leaves nothing behind, when nobody is.
  async send(header, files = [], { ifWaiting = false } = {}) {
    for (const frame of frames(seal(this.sendKeys, header, files))) {
      const r = await this.retrying(async () => {
        const res = await this.call('POST', `/v1/s/${this.sid}/${this.outbox}${ifWaiting ? '?ifwaiting=1' : ''}`, frame);
        return res.status === 409 ? null : res.json();
      });
      if (!r) return false;
      this.noteEpoch(r.epoch);
    }
    return true;
  }

  // Messages that have arrived (waiting up to waitSeconds for one). Sets `restarted` when the relay lost its
  // memory since the last call: whatever was sent and not answered should be sent again.
  async receive(waitSeconds = 25, { take = false } = {}) {
    const res = await this.call('GET', `/v1/s/${this.sid}/${this.inbox}?${take ? 'take=1' : `after=${this.after}&epoch=${this.epoch || ''}`}&wait=${waitSeconds}`, null, waitSeconds);
    const bytes = Buffer.from(await res.arrayBuffer());
    this.noteEpoch(res.headers.get('x-relay-epoch'));
    const out = [];
    for (let at = 0; at + 8 <= bytes.length;) {
      const n = bytes.readUInt32BE(at), len = bytes.readUInt32BE(at + 4);
      const frame = bytes.subarray(at + 8, at + 8 + len);
      at += 8 + len;
      if (!take) this.after = Math.max(this.after, n);
      if (frame.length < 13 || frame[0] !== VERSION) continue;
      const id = frame.subarray(1, 9).toString('hex'), i = frame.readUInt16BE(9), count = frame.readUInt16BE(11);
      if (this.seen.includes(id)) continue;                       // a part sent twice after a retry
      const got = this.parts.get(id) || new Array(count).fill(null);
      got[i] = frame.subarray(13);
      this.parts.set(id, got);
      if (got.every(Boolean)) {
        this.parts.delete(id);
        this.seen.push(id); if (this.seen.length > 200) this.seen.shift();
        // A message that does not open with this session's key is left out, and counted.
        try { out.push(open(this.readKeys, Buffer.concat(got))); } catch { this.refused = (this.refused || 0) + 1; }
      }
    }
    return out;
  }

  async forget() { await this.call('DELETE', `/v1/s/${this.sid}`).catch(() => {}); }
}
