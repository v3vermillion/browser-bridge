// The private relay as a Cloudflare Worker (free plan): one Durable Object per session holds that session's
// mailboxes in memory. All of the logic is in core.mjs; this file only checks the caller and hands the request
// to the right session.
//
// It needs one secret, RELAY_TOKEN: a value derived from the relay key (never the key itself, so this Worker
// cannot read what passes through it). It uses no storage, and prints nothing: there are no logs to read.
// Setting it up: docs/relay.md.

import { Mailboxes, LIMITS, handle, parsePath, authorized, json } from './core.mjs';

const respond = (r) => new Response(r.body, { status: r.status, headers: r.headers });

export class Mailbox {
  constructor() { this.boxes = new Mailboxes(); }

  async fetch(request) {
    const url = new URL(request.url);
    const p = parsePath(url.pathname);
    const body = request.method === 'POST' ? new Uint8Array(await request.arrayBuffer()) : null;
    return respond(await handle(this.boxes, { method: request.method, box: p.box, params: url.searchParams, body, signal: request.signal }));
  }
}

export default {
  async fetch(request, env) {
    if (!authorized(request.headers.get('authorization'), env.RELAY_TOKEN)) return respond(json(401, { error: 'not allowed' }));
    const p = parsePath(new URL(request.url).pathname);
    if (!p) return respond(json(404, { error: 'no such address' }));
    if (p.health) return respond(json(200, { ok: true, relay: 'browser-bridge', v: 1 }));
    if (Number(request.headers.get('content-length')) > LIMITS.frame) return respond(json(413, { error: 'frame too large' }));
    return env.MAILBOX.get(env.MAILBOX.idFromName(p.sid)).fetch(request);
  },
};
