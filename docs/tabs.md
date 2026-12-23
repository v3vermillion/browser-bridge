# Several windows and tabs in one session

A link opens a new tab. A "Sign in with…" button opens a window and closes it again. A person has the shop open
twice and signs out in one of them. A session follows all of this the way a person's eyes do: **one tab is in
front**, the others stay open behind it, and every result is about the one in front.

```
python3 client/bridge.py session do <id> 'click "Help"'
  tabs: 2 tabs open; in front: tab 2 "Help" (https://example.org/help); behind: tab 1 "Shop" (https://example.org/)
    - a new tab opened (tab 2) and is in front now, as a person sees it; tab 1 is behind it and was told that it is hidden. "tab 1" goes back to it, "tab close" closes this one
```

| Step | |
|---|---|
| `tabs` | Which tabs are open (number, title, address, who opened it) and which one is in front. No picture. |
| `tab 2` | Look at tab 2. The tab that was in front goes behind. |
| `tab new` \| `tab new ADDRESS` | The person opens another tab: on the address of the tab in front, or on the one given. It has the session's cookies and stored data, as a second tab in one browser has. |
| `tab close` \| `tab close 3` | Close the tab in front (the one that opened it comes forward), or tab 3. The last tab stays open. |

Numbers are given in the order tabs open and are not used twice. A session keeps at most 8 tabs open.

## What a result tells you, without asking

- **A new tab the page opened** (a link with `target="_blank"`, `window.open()` in a click): it is in front, the
  picture and the layout check are of it, and the result names the tab behind and how to get back.
- **A tab that closed itself** (`window.close()`, a sign-in window that is done): said, and which tab is in front again.
- **A tab that opened and closed again by itself** during one step: said, so a flash of a window is not missed.
- **A pop-up the page opened without a tap or click** (on load, from a timer): this is what every browser's pop-up
  blocker stops; a person sees at most a small "pop-up blocked" note. The tab is closed here and the result says
  what the page tried to open. A browser lets a page open a window for about five seconds after a tap, and only
  the document that was tapped; the session applies the same rule.
- **On an iPhone device, a window that opens more than about a second after the tap**: Safari only lets a page open
  a window while the tap is being handled, so a window opened after waiting for a request may be blocked there.
  The result warns, with the usual fix (open the window in the tap, fill it when the answer arrives).
- **While more than one tab is open**, every result carries the `tabs:` line, so it is always clear which tab a
  picture shows.
- **What came and went in a tab behind** (a toast, a spinner) is not reported as seen: a person looking at the tab
  in front did not see it. It is counted in one line.

## What is the same in every tab

Cookies, stored data, sign-in, blocked writes, hidden secrets, the camera stand-in, the phone's prompts, the clock
and the time zone belong to the session, not to a tab. Conditions set mid-session (dark colours, a slow connection,
text size) are applied to a tab when it comes to the front. After a secret has been typed, `evaluate` is refused in
every tab.

A new device (`device`, `matrix`) or a restart is a new browser window: the other tabs are gone, and the result
says so.

## Faithful, and not

| | |
|---|---|
| Tabs opening, closing, sharing cookies and storage, hearing each other (`storage` events, `BroadcastChannel`, `window.opener`) | **Real.** They are tabs of one browser. |
| Which tab is in front | **The session's choice, following the browser's rules**: a tab the page opens comes forward, as in every desktop and phone browser. |
| What a tab behind is told | In the Windows mode, **real** (Edge tells it). In the other modes the browser treats every tab as visible, so the session tells the page that it is hidden (`visibilitychange`, `blur`) when it goes behind and visible when it comes back: **emulated**. A tab behind that loads a new page there is not told again. |
| Timers in a tab behind | **Not slowed.** A browser runs them at most once a second, later once a minute, and a phone stops them; here they run at full speed. The result says so while tabs are open. |
| The pop-up blocker | **The rule, not the browser's own blocker** (these browsers run with it switched off): opened during a step in which the session taps, clicks or types, or within five seconds after one, in the document that was tapped. A person's settings ("always allow pop-ups from this site") are not reproduced. |
| The tab strip, the "pop-up blocked" icon, a window with its own size (`window.open(…, "width=400")`) | Not in the pictures, except in the Windows mode's `screen` picture, which shows Edge's own tab strip. A sized pop-up is shown as a tab. |
| An installed web app (`--installed`) | A window the app opens is followed like any other, and `tab 1` goes back to the app. The stamp says "installed web app" only while the app's own window is in front. |
| The browser's own pages (Edge's Downloads panel, which Edge opens over the window as a page of its own; the developer tools) | **Not tabs**: not counted, not followed, not closed. The Downloads panel is named in the result of the step it opened in. |
| A tab that closes while it is being tapped (its own "Close" button) | The step counts as done, and the result says which tab is in front now. Some browsers end such a click with an error of their own; a person sees a tab that closed. |
| A new tab whose page is slow to answer | A browser shows the new tab at once, empty and loading. The session hears of it only when its page begins to arrive, so the step that opened it **waits for it, up to 10 seconds**, and then shows it like any other new tab. After that it says that the page asked for a tab of which nothing has arrived, shows the tab it was opened from, and reports the new one with the step in which it arrives. |

**Time:** nothing at session start and nothing per step while one tab is open; `tab new` takes about as long as
`goto`, `tab 2` about 0.3 s.

## Proof on a public page

Run from this change's branch on GitHub's machines (Chromium 153 on Linux, a private session), on `https://the-internet.herokuapp.com/windows`, whose link opens a new window:

- `click "Click Here"`: `2 tabs open; in front: tab 2 "New Window" (https://the-internet.herokuapp.com/windows/new); behind: tab 1 "The Internet" (https://the-internet.herokuapp.com/windows)`, `a new tab opened (tab 2) and is in front now, as a person sees it; tab 1 is behind it and was told that it is hidden. "tab 1" goes back to it, "tab close" closes this one`. The picture is of the new window.
- `tab 1`: `tab 1 is in front now; tab 2 is behind it and was told that it is hidden`, with the standing note `a tab behind is told that it is hidden, and no more: its timers run at full speed here, where a browser slows them down`.
- `tab close 2`: `1 tab open`, `tab 2 was closed`.
- `tab new https://the-internet.herokuapp.com/login`: `the person opened another tab (tab 3) and went to that address; it has the session's cookies and storage, as a second tab in one browser has` (numbers are not used twice). `tab close`: `tab 3 was closed; tab 1 is in front`.

## Self-check

`engine/selftest-tabs.mjs` (25 checks, in every browser on each push; four more in the Windows self-test with the
clock) and the weekly check's `tabs` line, which runs the test pages and a public page that opens a new window
(`CHECK_TABS`).
