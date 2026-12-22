// The private relay as a Cloudflare Worker (free plan): one Durable Object per session holds that session's
// mailboxes in memory. All of the logic is in core.mjs; this file only checks the caller and hands the request
// to the right session.
//
// It needs one secret, RELAY_TOKEN: a value derived from the relay key (never the key itself, so this Worker
// cannot read what passes through it). It uses no storage, and prints nothing: there are no logs to read.
// A caller shows that token, or a session pass signed with a key derived from it (core.mjs, "session passes").
// Setting it up: docs/relay.md.

import { Mailboxes, LIMITS, handle, parsePath, admit, json } from './core.mjs';

const respond = (r) => new Response(r.body, { status: r.status, headers: r.headers });

export class Mailbox {
  constructor() { this.boxes = new Mailboxes(); }

  async fetch(request) {
    const url = new URL(request.url);
    const p = parsePath(url.pathname);
    const body = request.method === 'POST' ? new Uint8Array(await request.arrayBuffer()) : null;
    // Only the Worker below can reach this object, and it always says who it let in.
    const as = request.headers.get('x-relay-as') === 'master' ? 'master' : 'pass';
    return respond(await handle(this.boxes, { method: request.method, box: p.box, params: url.searchParams, body, signal: request.signal, as }));
  }
}

export default {
  async fetch(request, env) {
    const p = parsePath(new URL(request.url).pathname);
    const who = await admit(request.headers.get('authorization'), env.RELAY_TOKEN, p);
    if (!who.as) return respond(json(401, { error: who.why }));
    if (!p) return respond(json(404, { error: 'no such address' }));
    if (p.health) return respond(json(200, { ok: true, relay: 'browser-bridge', v: 1 }));
    if (Number(request.headers.get('content-length')) > LIMITS.frame) return respond(json(413, { error: 'frame too large' }));
    const headers = new Headers(request.headers);
    headers.set('x-relay-as', who.as);     // whatever the caller wrote there is replaced
    return env.MAILBOX.get(env.MAILBOX.idFromName(p.sid)).fetch(new Request(request, { headers }));
  },
};
