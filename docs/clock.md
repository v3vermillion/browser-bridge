# The page's clock: jump ahead, through midnight, sleep and wake

"You were signed out after 15 minutes." "Today's orders" at 00:01. A countdown after the laptop was closed
overnight. A deadline shown in Tokyo. None of it can be seen by waiting for it. The `clock` step moves the time the
page lives in.

```
python3 client/bridge.py session do <id> 'clock forward 20m until "signed out"'
  clock: 20 min later: Thu 31 Dec 2026 23:30:04 → Thu 31 Dec 2026 23:50:04 (UTC)
    - timers that came due in that time fired once each (a counter that ticks every second ticked once), as in a tab that nobody looked at for that long
    - 1 cookie ran out in that time and was removed, as the browser does: sess (example.org)
```

| Step | What happens to the page |
|---|---|
| `clock` | Nothing. Says what time the page thinks it is, in which time zone, and how far that is from the real time. |
| `clock set 23:59` \| `clock set 2026-12-31` \| `clock set 2026-12-31T23:59:50` | **The clock is changed**, as when a person or the network sets it, or summer time begins. No timer fires. A time alone means today; all are read in the session's time zone (add `Z` or `+01:00` for an exact moment). |
| `clock forward 2h` (or `clock +2h`) | **A jump ahead.** Timers that came due fire once each, as in a tab nobody looked at for that long. Spans: `90s`, `15m`, `2h`, `3d`, `1h30m`, up to 400 days. |
| `clock sleep 8h` | **The computer sleeps and wakes.** The page is told that it is hidden and that the connection is gone, the same jump is made, then it is told that the connection is back and that it is visible. |
| `clock midnight` | **Through midnight awake.** The clock is set to five seconds before the next midnight and then runs for seven real seconds, with every timer firing as on a real evening. |
| `clock zone Asia/Tokyo` | **Another time zone**, mid-session (Chromium and Edge). The moment stays, the wall clock and the date may not. |
| `clock real` | Back to the real time. |

`session start --url URL --clock 2026-12-31T23:50 --timezone Europe/Berlin` puts the clock and the time zone in before
the first page loads (`--timezone` works in every browser; GitHub's machines are in UTC). The clock then runs on
from that time at normal speed.

The conditions stamp of every result says so while the clock is off the real time: `the page's clock 9 days 2 h
ahead (emulated)`, `time zone Europe/Berlin (emulated)`.

## The first jump loads the page again, once

Timers that a page started before the session's clock was put in run on the real clock; a jump would not reach
them. So the first `clock forward` or `clock sleep` in a session loads each open page again first and says so (what
was typed into it is gone). `clock set` and `clock midnight` need no reload, and neither does anything in a session
started with `--clock`. For a flow where the state of the page matters (a half-filled form, then twenty idle
minutes), start the session with `--clock`.

## Cookies run out with the page's clock

The browser's own clock cannot be moved, and cookies run by it. So when the page's clock moves, the remaining life
of every cookie is moved by as much: a cookie that ran out in that time is removed and named in the result (its
name and site, never its value), the others run out that much sooner. A sign-in that lasts an hour is gone after
`clock forward 2h`, as it is for a person who comes back after lunch.

## Faithful, and not

| | |
|---|---|
| `Date`, `setTimeout`, `setInterval`, animation frames, `performance.now()`, `Intl` dates, in every tab of the session | **Emulated, by the page's script clock** (Playwright's clock). Between steps the clock runs at normal speed and every timer fires as usual. |
| Cookies | **Follow** (above). A cookie the *server* dates by its own clock (`Expires=` a fixed date) is as the server wrote it. |
| The server | **Keeps the real time.** A sign-in the server ends after 15 minutes is still valid on the server after `clock forward 20m`; what you see is what the page does on its own. Tokens whose dates the server checks are judged by the real time. |
| Workers and service workers | **Keep the real time.** A page that computes dates in a worker disagrees with itself here, and would not on a real computer. |
| CSS animations and transitions, video, the HTTP cache, certificates | Real time. |
| A jump (`forward`, `sleep`) | Timers that came due fire **once**, not once per missed tick, which is what browsers do for a tab that was not shown. Nothing in between is drawn. On a real computer `performance.now()` after a sleep differs between systems; here it moves with the jump. |
| Sleep and wake | **What the page is told** (hidden, offline, online, visible) and the jump. On a real computer every open connection is dead afterwards (a live feed, a chat socket) and the page must connect again; here they stay open. Combine with `network offline` … `network online` to see the page reconnect. If the session already has a network condition in force, `sleep` leaves the connection as it is and says so. |
| Through midnight | **Real ticking** across the boundary, in the session's time zone. For a page that was asleep or behind at midnight: `clock set 23:50`, then `clock sleep 20m`. |
| The time zone | **Emulated by the browser**, for dates, `Intl` and `getTimezoneOffset()`. The server still sees the machine's address, not a place. |
| An installed web app (`--installed`) | The clock is not available there yet; the step is refused in words. |

**Time:** nothing in a session that does not use it. `clock set`, `forward`, `sleep`: under a second (plus one
reload the first time, see above); `clock midnight`: 7 seconds.

## Proof on a public page

PROOF

## Self-check

`engine/selftest-clock.mjs` (18 checks, in every browser on each push) and the weekly check's `tabs` line, which
also takes a public page through midnight.
