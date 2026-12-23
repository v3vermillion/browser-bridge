# Gestures: long press, pinch, pull to refresh, drag, and what back does

A person with a phone does more than tap and swipe. They hold a finger on a link, spread two fingers to read small
print, pull the page down to refresh it, drag a slider, and press back to close whatever is in front of them. Each
of these has its own way to go wrong on a page, and none of it shows up when a session only taps.

| Step | What it does |
|---|---|
| `longpress 5` \| `longpress "Blue kettle"` \| `longpress 120,300` `[hold=900]` | A finger held on something (700 ms unless said). |
| `pinch out` \| `pinch in` \| `pinch reset` `[TARGET] [factor=3]` | Two fingers spread or brought together, at the target or the middle of the window. |
| `pull` | The page pulled down from its top, as for pull-to-refresh. |
| `drag 5 to 9` \| `drag "Item A" to "Item C"` \| `drag 100,200 to 100,500` `[hold=500]` | A finger put down, moved and lifted (the mouse on a device without a touch screen). `hold` waits before moving, for lists that sort after a long press. |
| `back` | The back button (Android), the back arrow or swipe (iPhone), the browser's button (PC), with what it did in words. |
| `edgeswipe` | The swipe from the left edge of a phone: it is "back". |

The fingers are real touch events, sent by Chromium, so the page's own handlers run as they do on a phone. What the
**phone's system** does in answer is not in these browsers: they draw no context menu, have no pull-to-refresh and
no back button. So each step sends the real touches, watches what the page does with them, then does what the
phone's browser would do next where that follows from the page itself (zoom it, reload it, close the dialog, go
back), and says in words what would be on the screen that cannot be drawn. Every stand-in is named as one.

## Long press

```
long press (700 ms) on the link "Blue kettle": Chrome on Android shows Chrome's menu for the link (open in new tab, copy link address, share…)
    - Not drawn in the picture: Chrome's own menu, preview and selection handles (these browsers have none). What the page itself shows is in the picture.
```

- **Android** sends the page a `contextmenu` event after the hold; the step does the same. A page that cancels it has
  taken the long press for itself (its own menu is then in the picture), and the result says that the browser's menu
  for a link is not offered there.
- **An iPhone sends no `contextmenu` event.** A menu that waits for it never opens on an iPhone, and when the page
  listens for that event at the place pressed, the result says so. This is the commonest long-press bug.
- A long hold is **not a click**: nothing is followed or pressed. Where the phone takes the touch over (a link, a
  picture, words that can be selected) the page is told the touch was cancelled; otherwise the finger lifts.
- On words that may be selected, the word under the finger is selected (shown in the picture). Words with
  `user-select: none` are not, and the result says why.
- The page's own long-press timer (on `touchstart`) runs, since the finger really is held.

## Pinch

```
pinch out on the picture: the browser zoomed the page from 100% to 200%; the picture shows the part around the fingers (206x420 px of the page)
pinch out: the browser does not zoom: the page's viewport says user-scalable=no, and Chrome on Android obeys that ...
    - People who need larger text cannot enlarge this page with their fingers. WCAG 1.4.4 asks that text can be enlarged to 200%.
```

- The page sees two fingers (a map or a picture viewer zooms its own way; that is in the picture).
- If the page took the fingers for itself (it cancels the touch moves), or `touch-action` at that place forbids
  pinch-zoom (`none`, `pan-y`...), the browser does not zoom, and the result names the element and the rule.
- **A viewport that forbids zoom** (`user-scalable=no`, `maximum-scale=1`): Chrome on Android obeys it, so the page
  stays at 100% and the result says what that costs people. **Safari on an iPhone ignores it**, so on an iPhone
  device the zoom is shown, with a note that Android would refuse. An installed web app on an iPhone obeys it.
- Otherwise the browser zooms. The picture then shows the enlarged part around the fingers, later steps work on the
  enlarged page (a tap pans to its target, as scrolling would), and the stamp says `page enlarged to 200% by a pinch`
  until `pinch in`, `pinch reset` or a new page.

## Pull

```
pull down from the top: the page asked its server for something (1 request); the browser's own refresh: none: overscroll-behavior-y: contain on <html> switches Chrome's pull-to-refresh off
```

The result says both halves: what the **page** did with the pull (fetched something, loaded itself again, took the
touches) and what the **browser** does (reloads the page, or why not).

- The browser's refresh is off when the page cancels the touch moves, when `overscroll-behavior-y` on the page's root
  is `contain` or `none` (Chrome on Android), and in an installed web app on an iPhone, which has none.
- Otherwise the page is reloaded, as the phone's browser does.
- A page with a refresh of its own that leaves the browser's on gets **two refreshes for one pull**; the result says
  so and what switches the browser's off.
- "Its own refresh" is read from what the page asks its server for during the pull. A page that asks all the time
  anyway (a ticker, a chat, statistics) is watched for half a second first with no finger on it, and the result
  then says that the requests may have nothing to do with the pull.
- When neither refreshes, the result says that nothing does (in an installed app on an iPhone: only closing the app
  and opening it again loads the page anew).
- Not at the top of the page, the pull just scrolls, and the result says so.

## Back

```
Android's back button (or back gesture): back closed the modal dialog "Remove this item?": Android's back button closes a modal <dialog>, a popover or full screen by itself, and the page stayed
Android's back button (or back gesture): back left the page (/basket) for the one before (/shop) while what looks like an open sheet or overlay "Add item" was open: it is not tied to the back button, so pressing back to close it loses the page
    - What was typed or chosen on /basket may be gone. (Opening it with history.pushState and closing it on "popstate" ties it to back.)
```

Before going back, the step looks at what is open over the page: a `<dialog>`, a popover, anything with a dialog
role, and fixed boxes that cover a good part of the window and are named like a sheet, drawer, modal or overlay.
Then it does what the device does, in this order:

1. **Android, keyboard up:** back closes the keyboard and nothing else.
2. **Android, a modal `<dialog>`, an open popover or full screen:** back closes it and the page stays. A dialog that
   refuses to close (it cancels the request) stays, and the result says so.
3. **Otherwise, and always on an iPhone or a PC:** history goes back. The result says which of these happened:
   the open thing closed and the page stayed (the page ties it to back with `history.pushState`), the view changed
   without loading a page, the page before was loaded **while the thing was still open** (back did not close it and
   the page is lost), or there was nothing to go back to, so on a phone **back leaves the site**.

An iPhone has no back button and closes no dialog for the page; the result says so when a dialog stays open there.

## What it reproduces faithfully, and what it cannot

Faithful: the touch events the page receives (one finger held, two fingers moving, a pull, a drag); whether the page
cancels them; the `contextmenu` event on Android and its absence on an iPhone; what `touch-action`, the viewport
setting and `overscroll-behavior` allow, read from the page; the browser's zoom itself (the same page scale a pinch
sets); the order in which Android's back button closes things; where history goes.

Not:

- **The phone's own drawings**: the context menu, the link preview, selection handles and the Copy bar, the
  pull-to-refresh spinner, the page sliding away under a back swipe. The result names what would be there.
- **The zoom is set, not pinched.** The two fingers are real, then the page scale is set to what they ask for; there
  is no rubber-band, and a zoom limit lifted for an iPhone is lifted by changing the page's viewport setting (the
  page sees the window change size by a pixel and back).
- **Pull-to-refresh is a reload**, with no spinner and no threshold: any pull at the top counts. Whether Safari
  honours `overscroll-behavior` for its own refresh could not be checked here; on an iPhone device the reload is
  shown and the note says so.
- **Back is worked out, not pressed.** A close watcher the page makes itself (`new CloseWatcher()`) is not seen.
  "Leaves the site" is said, not shown: there is no home screen or other app here. A sheet is found by its role or
  its name and size; one that is neither is not seen as open (the result's `wasOpen` list shows what was found).
- **iOS and Android differ in more than this**: haptic touch previews, drag and drop between apps, text selection
  loupes, three-finger gestures. The real iPhone and Android modes are for those.
- **Chromium only**, on a phone or tablet device. In WebKit, Firefox and on Windows, `longpress`, `pinch` and `pull`
  are refused in words (those browsers send no real touches here); `drag` uses the mouse and `back` still reports.

## Start time and cost

None at the start, and nothing for sessions that do not use these steps. A long press takes its hold (0.7 s) plus
about 0.6 s; a pinch about 1 s; a pull about 2.5 s (longer when the page reloads); back about 0.5 s.

## Self-check

`engine/selftest-gestures.mjs` runs on every change (Chromium): 39 checks on local pages, covering long presses on a
link, words, a picture-less box with its own menu and one with its own timer, on Android and an iPhone; the browser's
zoom, a viewport that forbids it on both phones, `touch-action` and a page that takes the fingers; five kinds of
pull and a page that asks its server all the time; a drag; back with the keyboard up, a dialog, a popover, a dialog that refuses, a sheet tied to history, one
that is not, and one on the first page of a tab; and a PC. The weekly check (`gestures`) runs the same and then a
public page on an Android phone: hold a link, enlarge the page, pull it down, follow a link and go back twice.

## Proof on a public page

Run from this pull request's branch on GitHub's machines (Chromium 153 on Linux), on the public page
`https://en.m.wikipedia.org/wiki/Barcode`:

```
python3 client/bridge.py session start https://en.m.wikipedia.org/wiki/Barcode --device android --no-brief "proof"
python3 client/bridge.py session do 'longpress "Universal Product Code"'
python3 client/bridge.py session do 'pinch out'
python3 client/bridge.py session do 'pinch reset'
python3 client/bridge.py session do 'pull'
python3 client/bridge.py session do 'tap "Universal Product Code"'
python3 client/bridge.py session do 'back'
python3 client/bridge.py session do 'back'
python3 client/bridge.py session do 'device mobile'
python3 client/bridge.py session do 'longpress "Universal Product Code"'
```

- **Long press** (Android): `long press (700 ms) on the link "Universal Product Code": Chrome on Android shows
  Chrome's menu for the link (open in new tab, copy link address, share…)`, with `Not drawn in the picture: Chrome's
  own menu, preview and selection handles`. The page was not left: a hold is not a tap.
- **Pinch**: `the browser zoomed the page from 100% to 200%; the picture shows the part around the fingers (206x420
  px of the page)`, the picture is the enlarged middle of the window, and the stamp carries `page enlarged to 200%
  by a pinch (emulated)` until `pinch reset` (`the page is back at 100%`).
- **Pull**, further down the page: `the page was 3404 px down, so the pull scrolled it (to 2999 px). Pull again at
  the top to see what a refresh does`. At the top: `pull down from the top: the browser's own refresh: Chrome
  reloads the page (shown by reloading it: these browsers have no pull-to-refresh of their own)`.
- **Back** after following the link: `Android's back button (or back gesture): back went to the page before:
  /wiki/Barcode`. Once more: `there is nothing to go back to in this tab, so on a phone back now leaves the site`.
- **The same hold on an iPhone**: `Safari on an iPhone shows Safari's preview of the link with its menu (Open, Open
  in New Tab, Copy Link, Share…)`.
- The weekly check's line (`gestures`) does the same on this page.

A dialog, a popover, a sheet tied to history and one that is not, a page that forbids zoom, and a page with its own
refresh are shown by the self-test's pages, where what must happen is known in advance; no public page was found
that holds still for all of them.

**A fault found by this proof and corrected here**: the first pull on this page came back with `The page refreshed
itself AND the browser reloads it: two refreshes for one pull`. Wikipedia has no refresh of its own. The requests
that the browser's reload makes were being counted as the page's, so every pull that ended in a reload said this.
They no longer are, and a page that asks its server all the time anyway is watched for half a second first with no
finger on it; two new checks fail without the correction.
