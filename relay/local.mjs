#!/usr/bin/env node
// The relay on this computer: the same mailboxes as the Cloudflare Worker (core.mjs), behind Node's own web
// server. For the tests, and for trying the private channel without any account:
//
//   RELAY_TOKEN=<token> node relay/local.mjs [port]
//
// `down: true` makes it refuse every request, to rehearse "the relay is down".

import http from 'node:http';
import { pathToFileURL } from 'node:url';
import { Mailboxes, LIMITS, handle, parsePath, admit, json } from './core.mjs';

export async function startLocalRelay({ token, port = 0 } = {}) {
  const sessions = new Map();
  // seen: every body that passed through, for the tests; now: the relay's clock (the tests move it)
  const state = { down: false, requests: 0, seen: [], now: () => Date.now() };
  const server = http.createServer(async (req, res) => {
    const send = (r) => { res.writeHead(r.status, r.headers); res.end(typeof r.body === 'string' ? r.body : Buffer.from(r.body)); };
    try {
      state.requests++;
      if (state.down) { res.destroy(); return; }
      const url = new URL(req.url, 'http://relay');
      const p = parsePath(url.pathname);
      const who = await admit(req.headers.authorization, token, p, state.now());
      if (!who.as) return send(json(401, { error: who.why }));
      if (!p) return send(json(404, { error: 'no such address' }));
      if (p.health) return send(json(200, { ok: true, relay: 'browser-bridge', v: 1 }));
      let body = null;
      if (req.method === 'POST') {
        const parts = [];
        let size = 0;
        for await (const chunk of req) { size += chunk.length; if (size > LIMITS.frame) return send(json(413, { error: 'frame too large' })); parts.push(chunk); }
        body = new Uint8Array(Buffer.concat(parts));
        state.seen.push(Buffer.from(body));
      }
      if (!sessions.has(p.sid)) sessions.set(p.sid, new Mailboxes({ now: () => state.now() }));
      const gone = new AbortController();
      res.on('close', () => { if (!res.writableEnded) gone.abort(); });
      const r = await handle(sessions.get(p.sid), { method: req.method, box: p.box, params: url.searchParams, body, signal: gone.signal, as: who.as });
      // (A closed session's object is kept, as the Worker's is while it stays in memory: it is what refuses.)
      if (req.method === 'DELETE' && r.status === 200 && !sessions.get(p.sid).closed) sessions.delete(p.sid);
      send(r);
    } catch { try { send(json(500, { error: 'relay error' })); } catch {} }
  });
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    state, sessions,
    // Forget everything, as a restarted relay would.
    restart: () => { for (const s of sessions.values()) s.wipe(); sessions.clear(); },
    close: () => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }),
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  if (!process.env.RELAY_TOKEN) { console.error('Set RELAY_TOKEN (bridge.py relay token prints the one for your key).'); process.exit(1); }
  const relay = await startLocalRelay({ token: process.env.RELAY_TOKEN, port: Number(process.argv[2]) || 8787 });
  console.log(`relay listening at ${relay.url}`);
}
