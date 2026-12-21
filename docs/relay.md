# The private channel (relay)

By default a live session travels through the repository: commands on one branch, results on another, settings in
the Actions tab. That works everywhere and costs nothing, but everyone who can read the repository can read the
session, and every step is a git round trip of several seconds.

The private channel replaces that with a small relay on your own Cloudflare account (free plan). The machine
running the browser and the client both connect out to it over plain HTTPS. Everything a session says or sees
passes through it sealed, so:

- **nothing public holds the session**: not the repository, its branches, the Actions tab or the run's log;
- **the relay cannot read it either**: it passes frames it has no key for, and keeps them only in memory;
- **a step takes about one to three seconds** instead of four to ten, because nothing is committed, pushed or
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
| `--private` / `--channel relay` | The relay or nothing: if it cannot be reached, no session is started. **Use this for anything that must not be public.** |
| `--channel git` | The public git channel, as before. |

Every result's conditions stamp ends with the channel it came through: `sent through private relay (encrypted end
to end)`, `sent through public git`, or `sent through public git (the private relay could not be reached)`.

A private session's public name is random (`p3f9c…`); a name given with `--id` stays on your computer. Plain text
may be typed into password fields in a private session, since the command is not public (the `secret:NAME` way
still works and still keeps the value out of results).

## A machine kept warm

Most of the wait for a session is GitHub finding a machine and setting it up (about 40 s on Linux, 45 to 50 s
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

## Measured

On GitHub's machines, through the deployed relay, with the client in an AI chat's sandbox (so every request
also crosses that sandbox's proxy). December 2026; the same page (a Wikipedia article) and the same steps on
each; one session per column, so treat the figures as indicative. Seconds, from giving the command to having
the result and its pictures on disk.

| | Linux, public git | Linux, relay | Windows + Edge, public git | Windows + Edge, relay |
|---|---|---|---|---|
| Start (command to first screen and element map) | 45-49 | 36-38 | 51 | 45 |
| Start, taking a machine warmed ahead (`session warm`) | - | 8.6 | - | 16.5 |
| `observe` (whole window + numbered map) | 4.8-6.6 | 0.8 | 3.8 | 0.7 |
| Type into a field | 6.1 | 1.0 | 6.4 | 1.5 |
| Scroll | 6.2-7.2 | 1.8 | 5.5 | 1.4 |
| Two actions in one command (scroll, observe) | 6.4-7.7 | 2.1 | 7.6 | 1.6 |
| Open another page | 7.7-10.6 | 2.9 | 9.1 | 2.8 |
| End | 4.3 | 0.5 | 4.7 | 0.7 |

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
| Anyone (the public repository) | That a session ran: when, for how long, on Linux or Windows, with which browser, its random name, and log lines like `step 3 done`. Never the address, options, commands, typed text, page text, pictures or files. |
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

The relay (`relay/core.mjs`, about 150 lines) holds each frame in memory until the receiver confirms it, forgets
an uncollected frame after ten minutes, writes nothing to storage and logs nothing.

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
- Speed is bounded by the action itself: a screenshot of a heavy page still takes as long as it takes.

## Checked by

`engine/selftest-relay.mjs` (run on every change, on Linux and on real Windows + Edge) runs a client, the relay and
a machine on one computer and checks the session works, survives a relay restart and outage, and that the public
settings, the run's log and what the relay held contain none of the session's address, text or pictures. The
weekly self-check runs the same, and, when the repository has a `BRIDGE_RELAY` secret, also sends a sealed message
through the deployed relay.
