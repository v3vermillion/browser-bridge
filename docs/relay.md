# The private channel (relay)

By default a live session travels through the repository: commands on one branch, results on another, settings in
the Actions tab. That works everywhere and costs nothing, but everyone who can read the repository can read the
session, and every step is a git round trip of several seconds.

The private channel replaces that with a small relay on your own Cloudflare account (free plan). The machine
running the browser and the client both connect out to it over plain HTTPS. Everything a session says or sees
passes through it sealed, so:

- **nothing public holds the session**: not the repository, its branches, the Actions tab or the run's log;
- **the relay cannot read it either**: it passes frames it has no key for, and keeps them only in memory;
- **a step takes about one to three seconds** instead of five to eight, because nothing is committed, pushed or
  polled (measured below).

The repository stays public, so runs stay free on every system.

## Using it

Once it is set up (below), nothing changes in how you work:

```
python3 bridge.py session start --url https://example.org --private --no-brief "customer page"
python3 bridge.py session do tap 4
python3 bridge.py session end
```

| Option | What happens |
|---|---|
| (none) / `--channel auto` | The relay when one is set up and answers; otherwise the public git channel, with a NOTE saying so. |
| `--private` / `--channel relay` | The relay or nothing: if it cannot be reached, no session is started. **Use this for anything that must not be public.** Where no relay key is set (an AI chat), the session gets a key of its own: see "A key per session" below. |
| `--channel git` | The public git channel, as before. |

Every result's conditions stamp ends with the channel it came through: `sent through private relay (encrypted end
to end)`, `sent through private relay (encrypted end to end, session key)`, `sent through public git`, or `sent
through public git (the private relay could not be reached)`.

A private session's public name is random (`p3f9c…`); a name given with `--id` stays on your computer. Plain text
may be typed into password fields in a private session, since the command is not public (the `secret:NAME` way
still works and still keeps the value out of results).

## A machine kept warm

Most of the wait for a session is GitHub finding a machine and setting it up (about 40 s on Linux, 45 to 55 s
on Windows). Measured with a warm machine: 8.6 s on Linux and 16.5 s on Windows instead. `session warm` does that ahead of need:

```
python3 bridge.py session warm                  # or: --os windows, --browser firefox, --minutes 15
python3 bridge.py session start --private --url https://example.org --no-brief "..."
```

The warm machine waits at the relay. The next private session of the same kind (Linux + browser, or Windows)
takes it at once instead of starting one; if none does within 10 minutes (`--minutes`, at most 20) it stops by
itself. Publicly it is a run with a random name and its kind; which session claimed it is not recorded anywhere.
If no machine is waiting, or the waiting one does not answer within 20 s, a fresh one is started as usual. Warm
it when a session is likely (for example while the brief is being written), not routinely: an unclaimed machine
is a few minutes of GitHub's free runner time spent on nothing.

## A key per session (for AI chats)

The relay key opens every private session, so it belongs on your own computer and in the repository's secrets,
and nowhere a chat could repeat it. A chat still gets the private, fast channel:

```
python3 bridge.py session start --url https://example.org --private --no-brief "from a chat"
```

With `--private` and **no relay key set**, the client and the machine agree on a key for that one session without
ever sending it:

1. The client makes a throwaway key pair. The private half stays in the client's memory; the public half goes
   with the request that starts the machine, where anyone may read it.
2. The machine makes its own pair and both work out the same secret from their own private half and the other's
   public half (X25519, the key agreement TLS uses). The session key is derived from that secret, the session's
   name and both public halves.
3. The machine, which holds the relay key as the repository secret, writes one small note to the branch
   `bs-<name>-key`: its public half, and, sealed with the session key, the relay's address and a **pass**. The
   note is taken off the repository as soon as the client has it.
4. From there the session is an ordinary private session, sealed with the session key in the relay key's place.

**The pass** is what lets the client into the relay in place of the relay's token. It names one session and a
time it runs out, and is signed with a key derived from the relay's token (never the token itself). The relay
checks it with arithmetic alone and keeps no list. It accepts the pass:

- only for that session's own mailboxes (not another session, not the health check, not "forget" or "close");
- only while the session's machine is there: the machine tells the relay so every 20 seconds, and 90 seconds
  after the last time, the pass opens nothing. So it stops when the session ends (at once: the machine closes the
  session at the relay as its last act) **and** when the machine dies without saying goodbye;
- never after its own time (75 minutes from the start, a little more than a machine can live).

What is where:

| Place | What is there | What someone who reads it can do |
|---|---|---|
| Chat text, the client's output | Nothing: no key, no pass, not the relay's address | Nothing |
| The repository, the run's settings and log | The two public halves; the sealed note, for a few seconds | Nothing: the secret cannot be worked out from them |
| The client's session file (`.bridge-session.json`, readable by its owner only, deleted by `session end`) | The session key, the pass, the relay's address | Read and steer **that one session** while it runs |
| The relay | What it has today: the token derived from the relay key | Let in or refuse; it cannot read sessions |
| The repository secret, your own computer | The relay key, as before | Everything, as before |

What it does not do:

- What a chat sees in a session is in that chat. No key scheme changes that; it is what the session is for.
- Anyone who may start workflows in the repository may start such a session (they could start public ones
  already). They cannot read anyone else's: every session's keys are made fresh and thrown away.
- The client believes the machine's note because it sits in your repository. Someone who can write to the
  repository could put a note of their own there, lead the client to a relay of their own, and receive what the
  client then sends (the address and its commands). Write access already gives a person more than that: they can
  run a workflow that reads the repository's secrets, the relay key among them. So this adds no new way in, but
  it is the reason to keep write access to the repository narrow.
- A machine kept warm (`session warm`) is claimed with the relay key, so a session-key start always starts its
  own machine.
- The chat's environment must be able to reach the relay's address. If its network rules refuse it, the client
  says so and stops; nothing falls back to the public channel.
- The client stays one file with no installs, so its side of X25519 is about 30 lines of plain Python (1 ms per
  session). It is checked against the test vectors of RFC 7748 and, on 40 fresh key pairs each run, against
  Node's built-in X25519 on the machine's side. It is not hardened against timing measurements, which matters
  little for a key used once on a machine nobody else can time.

Start time: the same as any private session plus the note (measured on one computer: 3.9 s against 2.9 s; on
GitHub's machines PROOF). Steps take what they take in any private session.

## Measured

On GitHub's machines, through the deployed relay, with the client in an AI chat's sandbox (so every request
also crosses that sandbox's proxy). December 2026; the same page (a Wikipedia article) and the same steps on
each; one session per column, so treat the figures as indicative. Seconds, from giving the command to having
the result and its pictures on disk.

| | Linux, public git | Linux, relay | Windows + Edge, public git | Windows + Edge, relay |
|---|---|---|---|---|
| Start (command to first screen and element map) | 45 | 36-38 | 55 | 45 |
| Start, taking a machine warmed ahead (`session warm`) | - | 8.6 | - | 16.5 |
| `observe` (whole window + numbered map) | 4.8 | 0.8 | 5.7 | 0.7 |
| Type into a field | 6.1 | 1.0 | 6.7 | 1.5 |
| Scroll | 6.2 | 1.8 | 6.7 | 1.4 |
| Two actions in one command (scroll, observe) | 6.4 | 2.1 | 7.7 | 1.6 |
| Open another page | 7.7 | 2.9 | 8.2 | 2.8 |
| End | 4.3 | 0.5 | 4.9 | 0.7 |

What the figures say:

- A step is about four times faster, and what is left is mostly the action itself (loading, drawing, taking
  the picture) plus one trip through the relay. With client, relay and machine on one computer the same steps
  take 0.15 to 0.9 s, so the rest is distance.
- That is still not how a hand feels. Anything where timing matters (typing rhythm, a menu that opens on
  hover, a drag) is done on the machine at a person's pace in one step: `human ...` (docs/sessions.md).
- Starting is only a little faster by itself: nearly all of it is GitHub finding and preparing a machine.
  A machine warmed ahead removes most of that wait.

**Nothing public held the session.** A private session opened a Wikipedia article chosen because nothing in
the repository mentions it, typed a made-up phrase into its search box, scrolled, opened a second article and
ended (7 steps, 19 files returned). Afterwards everything public was searched for the two addresses, the
articles' distinctive words, the typed phrase and the returned files:

| Searched | Found |
|---|---|
| GitHub's code search over the repository | 0 |
| The files of all 29 branches (none was created for the session; no commit was made anywhere while it ran) | 0 |
| The 19 returned files (pictures, element maps, text) against every object in the repository | 0 |
| The run's records in the Actions tab (run, job, step names; no artifacts) | 0 |
| The run's complete log (465 lines; also searched for picture data) | 0 |

What the public can see of that session is its random name, `{"channel": "relay", "browser": "chromium"}`,
when it ran, and these log lines: `connected to the private relay; waiting for the client`, `session ready`,
`step 1 done` ... `step 7 done`, `session ended: ended by client`.

## What is still visible, and to whom

| Who | Sees |
|---|---|
| Anyone (the public repository) | That a session ran: when, for how long, on Linux or Windows, with which browser, its random name, and log lines like `step 3 done`. For a session with a key of its own, also the two public key halves and, for a few seconds, a sealed note. Never the address, options, commands, typed text, page text, pictures or files. |
| Cloudflare (the relay) | Sealed frames: their size and timing, and the network addresses of the two ends. Not their content. |
| GitHub's machine | Everything, for the life of the run: it is the computer the browser runs on. It is discarded afterwards. |
| The site you visit | A visit from one of GitHub's datacenter addresses, as before. |

Not covered yet, and still public: batch runs (`run`), the iPhone mode, and `see` phone links.

## How it is sealed

One string connects the two ends: `BRIDGE_RELAY`, the relay's address, then `#`, then a random key. It lives in
exactly two kinds of place: a repository secret (for the machine) and local configuration on the client
(`~/.config/browser-bridge/relay`, or the `BRIDGE_RELAY` environment variable). Never in the repository, a
command, a result or a log.

- The relay is given only a **token derived from the key**. It lets a caller in; it cannot be turned back into the
  key or used to read anything.
- Every message is encrypted and signed with keys derived from the key **for that one session and direction**.
  A message that was changed on the way, belongs to another session, or is sent back the way it came is refused.
- The sealing uses only what both Node and Python's standard library have (the client is one stdlib file, and
  Python has no AES built in): a SHAKE-256 keystream to encrypt, then HMAC-SHA-256 over the result. Standard
  parts, put together in the standard order; `engine/channel.mjs` is the whole of it, and the tests check that
  the Python and JavaScript versions agree byte for byte.
- There is no forward secrecy: someone who recorded the sealed traffic *and* later obtained the key could read
  it. Replace the key (`relay new --replace`) if it may have been exposed.

- A session with a key of its own ("A key per session" above) is sealed the same way with that session's key.
  Its key agreement does give forward secrecy against the relay key: someone who recorded the traffic and later
  obtained the relay key still cannot read that session.

The relay (`relay/core.mjs`, about 240 lines) holds each frame in memory until the receiver confirms it, forgets
an uncollected frame after ten minutes, writes nothing to storage and logs nothing. Whether a session is being
served, and whether it was closed, are two values held in memory with it.

## Setting it up (once)

It creates, on your Cloudflare account's free plan: one Worker (`bridge-relay`), one Durable Object class
(`Mailbox`, no stored data), and one Worker secret (`RELAY_TOKEN`). Nothing else.

```
cd relay
npx wrangler deploy                                   # prints the relay's address
python3 ../client/bridge.py relay new https://bridge-relay.<you>.workers.dev
python3 ../client/bridge.py relay token | npx wrangler secret put RELAY_TOKEN
python3 ../client/bridge.py relay check               # a sealed message through the relay and back
```

Then put the contents of `~/.config/browser-bridge/relay` in the repository secret **`BRIDGE_RELAY`**
(Settings > Secrets and variables > Actions). Any other client (another computer, an AI chat's sandbox) needs the
same string as its `BRIDGE_RELAY`, and must be allowed to reach the relay's address.

To try it without any account: `RELAY_TOKEN=$(python3 client/bridge.py relay token) node relay/local.mjs` runs the
same relay on your computer.

## When the relay is down

- **Before a session starts**: `--private` starts nothing and says why. Without it, the session starts on the
  public git channel, says so when it starts, and says so in every result.
- **During a session**: commands wait and are sent again when the relay answers; the browser stays open. A relay
  that restarted (and so forgot what it held) is noticed by both ends, which send again whatever was unanswered.
  A session never moves to the public channel by itself.
- **The repository has no `BRIDGE_RELAY` secret, or a different key**: the machine stops with one line saying so,
  and the client reports it within seconds.

## Limits

- Free-plan allowances: 100,000 requests a day, and about 28 hours a day of sessions held open (the relay counts
  as busy while a machine waits on it). A step uses 4 to 6 requests; an idle session, about 150 an hour. Beyond
  the allowance Cloudflare refuses requests until the next day rather than charging.
- One message may be large (it is sent in 3 MB parts), but at most 64 MB may be waiting uncollected per session.
- The client must be able to reach the relay's address over HTTPS. Sandboxed AI chats often allow only listed
  hosts: add the relay's.
- A session with a key of its own adds about 180 requests an hour (the machine saying that it is there).
- Speed is bounded by the action itself: a screenshot of a heavy page still takes as long as it takes.

## Checked by

`engine/selftest-relay.mjs` (run on every change, on Linux and on real Windows + Edge) runs a client, the relay and
a machine on one computer and checks the session works, survives a relay restart and outage, and that the public
settings, the run's log and what the relay held contain none of the session's address, text or pictures. The
weekly self-check runs the same, and, when the repository has a `BRIDGE_RELAY` secret, also sends a sealed message
through the deployed relay.

The same file checks the key per session: passes at the relay (own session only, served only, forged, run out,
closed, after a restart) and in the Worker file itself; RFC 7748's vector with Node's X25519, and the client's
plain-Python X25519 against Node's on fresh keys (the RFC's vectors for the Python side are in
`client/test_bridge.py`); and a whole session started with no relay key on the client, with a search of
everything public for the key, the pass and the relay's address. The weekly self-check (`session-key`) runs that
and, with a `BRIDGE_RELAY` secret, checks on the deployed relay that a pass is refused while nobody serves,
carries a message while served, and is refused after the session is closed.
