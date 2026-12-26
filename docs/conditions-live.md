# Conditions changed mid-session

A phone's surroundings do not hold still. The connection drops in a lift and comes back, the phone is turned on its
side, evening comes and the colours go dark, the phone is an old one. Each of these is a step that can be given at
any point of a session, between any two other steps, and each is noted in the conditions stamp of every result from
then on.

| Step | What it does |
|---|---|
| `network offline` | The connection is cut: the page is told (`navigator.onLine`, the `offline` event), and every request made from then on fails. |
| `network slow` \| `3g` \| `4g` | A slower connection: 0.4 Mbit/s with a 2 s delay; 0.7 Mbit/s down with 0.3 s; 1.6 Mbit/s down with 0.15 s (the last two are Lighthouse's figures). Chromium and Edge. |
| `network online` | Back at the machine's own speed; the page is told (`online` event). |
| `orientation landscape` \| `portrait` | The phone or tablet is turned. The window becomes the maker's figure for that device on its side (iPhone 15: 734x343), and the page is told (`resize`, the `orientation` media query, in Chromium also `screen.orientation`). |
| `colors dark` \| `light` | The system's colour scheme (`colours` works too). Pages that follow it change; others stay as they are. |
| `motion reduced` \| `normal` | The system's "reduce motion" setting. |
| `cpu 4` \| `cpu normal` | A processor that many times slower (2 to 20; 4 is a mid-range phone, 6 an old one). Chromium and Edge. |
| `textsize 150` \| `larger` \| `largest` \| `normal` | The text, and only the text, at that size (50 to 300 percent; `larger` is 130, `largest` 200), as with the text-size setting ("aA") of Safari on an iPhone: boxes, pictures and the window keep their size, so the layout check then shows what is cut off or overlaps. Phone and tablet devices in Chromium. |

And life interrupting:

| Step | What it does |
|---|---|
| `background` \| `background 10` \| `foreground` | The app is sent to the background or the phone is locked, then comes back: the page is told that it is hidden (`visibilitychange`, `blur`) and later visible again. With seconds, away for that long and back in one step. |
| `storage clear` | The browser removes what the site stored (localStorage, IndexedDB, caches, service workers, cookies that scripts can read; cookies only the server reads are kept), as Safari does for a site not opened for seven days unless it is installed on the home screen. Then the page is opened again: the picture shows what a person finds when they return. |
| `storage full` \| `storage normal` | The site's storage is nearly full (16 KB left): larger writes to IndexedDB and the Cache API fail with `QuotaExceededError`. Chromium and Edge. |

The conditions stay until changed back: across page loads, a change of device (`device android` after `orientation landscape`
gives an Android phone on its side), a recording (`watch`), and on Windows a restart of Edge. They combine with
everything else in the same command: `network offline` then `tap 5 until "No connection"`.

```
python3 client/bridge.py session do 'network offline'
python3 client/bridge.py session do 'tap "Save" until "offline"'
python3 client/bridge.py session do 'network online'
python3 client/bridge.py session do 'orientation landscape'
python3 client/bridge.py session do 'colors dark'
python3 client/bridge.py session do 'cpu 4'
```

The stamp then reads, for example: `... | dark colours (emulated) | network 3g (emulated) | orientation landscape
(emulated) | cpu 4x slower (emulated) | ...`. A session that changes none of them says none of them and is no slower:
nothing runs until the first such step.

## What it reproduces faithfully, and what it cannot

| | Faithful | Not |
|---|---|---|
| `network offline` | The page is told at once; requests, page loads and reloads made from then on fail as they do without a connection. A failed page load is reported in words ("The connection is cut (network offline), so the page could not be loaded"). | **A transfer already under way is not broken off** (measured in Chromium: a 4-second download ran to its end after the cut). On a real phone it would stall or fail. So "the connection drops in the middle of a download" is only reproduced for what the page asks for afterwards (the next piece, the retry). Breaking a running transfer needs a connection that the session itself owns (a relay inside the machine); that is not built. |
| `network slow/3g/4g` | Requests made from then on take as long as the figures say: delay, and speed down and up. | Only Chromium and Edge; WebKit and Firefox refuse the step and say so. Not a radio: no packet loss, no changing signal. Transfers already under way keep their speed. |
| `orientation` | The window's shape, the media queries, `resize`; in Chromium `screen.orientation` and its event. The landscape window is the maker's figure, with the browser's bars taken off as on that phone. | It is still the emulated device of the Linux modes, not a turned phone: no rotation animation, no notch moving to the side (the safe areas stay zero). Where no landscape figure is known for a device, the upright window is turned, and the result says so. A PC is not turned; the step is refused there. |
| `colors` | `prefers-color-scheme` and everything a page derives from it; the stamp's colours are measured in the page. | On real Windows the colours are Windows' own setting: use `theme dark`, which really changes it (Edge starts again). |
| `motion` | `prefers-reduced-motion`. In the installed Firefox on Windows it is Windows' own "Animation effects" setting, and the step fails if the page is not told. | Only pages that honour it change. |
| `cpu` | Scripts, layout and drawing take that many times longer (measured in the self-test). | Only Chromium and Edge. A slowed desktop processor is not a phone's: memory, graphics and heat are not reproduced. |
| `textsize` | Every piece of text grows by the same factor while the layout keeps its width, which is what breaks layouts when people enlarge text. | Approximate, and the stamp says so. It stands in for Safari's text size on an iPhone. Text for which the page sets `text-size-adjust` itself (below the page's root) keeps its size here and is counted in the result; on the iPhone it grows too. Chrome on Android enlarges the whole page instead (its "Zoom" setting), which is kinder to layouts. The system-wide larger-text setting (iOS Dynamic Type) only reaches pages that use the system's text styles, and is not reproduced. Not in WebKit, Firefox or on Windows (there: `zoom`, `browserzoom`). After `device` to a device where it cannot hold (a laptop), the result says so and it is no longer in force. |

| `background` | What the page is told: `document.visibilityState`, `document.hidden`, `visibilitychange`, `blur` and `focus`. That is what pages use to save a draft, stop a camera, or refresh on return. | **A stand-in: only what the page is told changes.** Its timers, requests and videos run on; a real phone stops them after a few seconds, and after a long time away may throw the page out and load it anew on return. Measured: Chromium's own "freeze" command does nothing in these browsers. |
| `storage clear` | The page starts again with nothing a script stored, the server-only cookies kept. | When Safari does it (seven days of browser use without a visit to the site) is not reproduced, only the result. Other browsers remove data under storage pressure instead, with the same result for the page. |
| `storage full` | Real: Chromium refuses the writes itself. | Only Chromium and Edge. `localStorage` has its own limit (about 5 MB) and is not affected; `navigator.storage.estimate()` may still report the old room. |

Not here, because an emulated browser has no such setting: the phone's bold-text setting (it changes the system's
own fonts, and a page shows it only where it uses them) and battery saver. On real Android (`--os android`) these
conditions are the phone's own settings, except the slower connections ([android.md](android.md)).

## Start time and cost

None at the start of a session. Each of these steps takes about half a second (the page is given a moment to hear
of the change before the picture is taken).

## Self-check

`engine/selftest-live.mjs` runs on every change, in Chromium, Firefox, WebKit and real Edge, against a page that
reports what it is told: the offline and online events, failing and working requests, measured download times on
3g, slow and 4g, the window of a turned phone, colours, motion, a measured slowdown of the processor, that each
holds across a page load, a change of device and a recording, that each is refused in words where a browser
cannot do it, the app in the background and back, the site's data removed (and the server-only cookie kept), and
writes failing with the storage full. The weekly check (`live`) runs the same and then a public page: dark colours, the phone turned,
the connection cut (a page load fails and says why), restored, and slowed; the text twice as large with the
window as wide as before.

## Proof on a public page

On GitHub's machines, 23 December 2026, on a public documentation page that follows the system's colours
(`https://developer.mozilla.org/en-US/docs/Web/CSS/@media/prefers-color-scheme`).

**Live session at phone size (Chromium)**, started from this change's branch, each a step of its own:

- `colors dark`: the stamp reads `dark colours (emulated)`; the page's background went from brightness 255 to 25
  (of 255).
- `orientation landscape`: `the device is held on its side: the window is 734x343`, the page 7,565 px long instead
  of 11,087, `layout: 11 tap targets under 44 px` (13 upright). `orientation portrait`: back at 393x659.
- `network offline`, then opening the page again: `The connection is cut (network offline), so the page could not
  be loaded; the browser shows its own "no connection" page.` `network online`: it loads again in 4.6 s.
- `network 3g`: the same page takes 11.2 s; on `network slow` 23.9 s. The stamp says which.
- `cpu 4`: `cpu 4x slower (emulated)` in the stamp of every result after it.
- `background 3`: `the page is told that it is hidden (visibilitychange, blur) ... after 3 s the page is told that
  it is visible again`.
- `storage clear`: `the site's stored data was removed (5 localStorage entries, ...), as Safari does for a site not
  opened for seven days unless it is installed on the home screen; then the page was opened again`.

**Larger text** (added later, on `https://en.m.wikipedia.org/wiki/Barcode` at iPhone size): `textsize largest`
gives `text is enlarged to 200%, and only the text: boxes, pictures and the window keep their size`, the stamp says
`window 393x659 (emulated) | ... | text size 200% (approximate)`, and in the picture the article's text is twice
as large and wraps within the same 393 px while the header's logo and icons keep their size. The layout check
measures the page as it now is (the "Article" tab went from 42x15 px to 85x31 px). On a desktop device the step is
refused in words and points to `zoom`. This run found one fault, corrected with it: the step's result said `the
layout jumped without being touched`, listing the paragraphs that had moved because the text had just grown. That
is the step's own doing, and is no longer reported for it.

**Real Edge on Windows** (Edge 159, Windows Server 2025 and 2022, the weekly self-check's line): the connection
cut (the page is told, the load fails in the same words), restored, and slowed: 4.1 s against 23.2 s.

The checks on a page that reports what it is told pass in Chromium, Firefox, WebKit and real Edge. The first
WebKit run found one fault, corrected here: `motion normal` handed the choice back to the machine's own setting,
which is "reduce" for WebKit on these Linux machines, so the page went on being told to reduce motion. The same
slip was in `watch ... reduced=1`, which left WebKit sessions on reduced motion afterwards.
