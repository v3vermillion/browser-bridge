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
| `clock forward 2h` (or `clock +2h`) | **A jump ahead.** Timers that came due fire once each, as in a tab nobody looked at for that long. Spans: `90s`, `15m`, `2h`, `3d`, `1h30m`, up to 400 days. A jump of more than 23 days is made in parts, and the result says so: a timer that repeats then fires once per part. |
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
| What came and went between steps ([between.md](between.md)) | Timed in **real** seconds; where the session moved the clock meanwhile, the span on the page's clock is given beside it. |
| A jump (`forward`, `sleep`) | Timers that came due fire **once**, not once per missed tick, which is what browsers do for a tab that was not shown. Nothing in between is drawn. On a real computer `performance.now()` after a sleep differs between systems; here it moves with the jump. |
| Sleep and wake | **What the page is told** (hidden, offline, online, visible) and the jump. On a real computer every open connection is dead afterwards (a live feed, a chat socket) and the page must connect again; here they stay open. Combine with `network offline` … `network online` to see the page reconnect. If the session already has a network condition in force, `sleep` leaves the connection as it is and says so. |
| Through midnight | **Real ticking** across the boundary, in the session's time zone. For a page that was asleep or behind at midnight: `clock set 23:50`, then `clock sleep 20m`. |
| The time zone | **Emulated by the browser**, for dates, `Intl` and `getTimezoneOffset()`. The server still sees the machine's address, not a place. |
| An installed web app (`--installed`) | The clock is not available there yet; the step is refused in words. |

**Time:** nothing in a session that does not use it. `clock set`, `forward`, `sleep`: under a second (plus one
reload the first time, see above); `clock midnight`: 7 seconds.

## Proof on a public page

Run from this change's branch on GitHub's machines (Chromium 153 on Linux, private sessions).

**On `https://the-internet.herokuapp.com/windows`**, one step each:

- `clock`: `the page's clock says Wed 23 Dec 2026 10:41:53 (UTC), the real time; the session has not touched it`.
- `clock set 2026-12-31T23:59:50`: `the clock was changed from Wed 23 Dec 2026 10:41:53 to Thu 31 Dec 2026 23:59:50 (UTC)`, `no timer fired`, and `1 cookie ran out in that time and was removed, as the browser does: optimizelyPendingLogEvents (the-internet.herokuapp.com)`. The stamp says `the page's clock 9 days ahead (emulated)` from then on.
- `clock midnight`: `through midnight: Thu 31 Dec 2026 23:59:55 → Fri 1 Jan 2027 00:00:02 (UTC)`.
- `clock forward 2h`: `2 h later: Fri 1 Jan 2027 00:00:04 → Fri 1 Jan 2027 02:00:04 (UTC)`, `the page was loaded again first, so that its timers follow the session's clock`.
- `clock sleep 8h`: `asleep for 8 h, then awake: Fri 1 Jan 2027 02:00:05 → Fri 1 Jan 2027 10:00:05 (UTC)`, with what the page was told before and after, and `on a real computer every open connection is dead after a sleep ...; here they stayed open`.
- `clock zone Asia/Tokyo`: `the time zone was changed from UTC to Asia/Tokyo: it is Fri 1 Jan 2027 19:00:06 there`; the stamp adds `time zone Asia/Tokyo (emulated)`.
- `clock real`: `the clock is back on the real time`, `cookies that were removed after a jump ahead stay removed`.

**A page whose calendar follows the computer's clock**, the jQuery UI date picker's demo (`https://jqueryui.com/resources/demos/datepicker/default.html`), in a session started with `--clock 2031-05-05T12:00 --timezone Europe/Berlin`: `click selector=#datepicker until "May 2031"` opens the calendar on May 2031 with the 5th marked as today. After `clock forward 40d` (`40 days later: Mon 5 May 2031 12:00:04 → Sat 14 Jun 2031 12:00:04 (Europe/Berlin)`, `a jump this long is made in 2 parts of at most 23 days, so a timer that repeats ... fired 2 times, not once`) the same click opens it on June 2031 with the 14th marked. `clock sleep 300d` then gives `asleep for 300 days, then awake: Sat 14 Jun 2031 12:00:16 → Fri 9 Apr 2032 12:00:16`, in 13 parts.

**A page that does not follow it**, `https://www.timeanddate.com/countdown/newyear`, started with `--clock 2026-12-31T23:59:30 --timezone Europe/Berlin`: the stamp says `the page's clock 9 days ahead (emulated) | time zone Europe/Berlin (emulated)` and `clock midnight` reports `through midnight: Thu 31 Dec 2026 23:59:55 → Fri 1 Jan 2027 00:00:02 (Europe/Berlin)`, yet the countdown in the picture still shows 8 days and 19 hours to go. That page takes the time, and the place, from its own server, which is the limit named above ("The server keeps the real time"): the tool moved the page's clock, and the picture shows that this page does not go by it.

**A fault found by this proof and corrected with it**: what came and went while the clock was moved was timed on the page's own clock, so that page's fireworks were said to have been "on the screen for 22.5 s" in a step of 7 seconds, and a message that vanished during `clock forward 2h` "7200.7 s after it appeared". Such spans are now measured on a clock that the session does not move, and the span on the page's clock is given beside it: `0.7 s of real time (2 h on the page's clock, which the session moved)`. A new check fails without the correction.

**A second fault found by it**: `clock forward 40d` failed with `clock.fastForward: Error: Cannot fast-forward to the past`. The browser driver takes a jump as a 32-bit number of milliseconds, so anything over 24 days failed, though spans up to 400 days are offered. A longer jump is now made in parts of at most 23 days, and the result says what that does: a timer that repeats fires once per part, not once. A new check fails without the correction.

**A third, in the layout check**: on the date picker's page it called the calendar's arrow icons cut off (`"Prev" ... is clipped by its own box, 99999 px on the right not shown`). Their words are pushed out of the icon's box on purpose (`text-indent: -99999px`) and a picture stands in their place; such words are now left alone, like text kept only for screen readers. A new check fails without the correction.

## Self-check

`engine/selftest-clock.mjs` (20 checks, in every browser on each push) and the weekly check's `tabs` line, which
also takes a public page through midnight.
