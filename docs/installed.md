# A page opened as an installed web app

"Add to Home Screen" turns a web page into something that looks like an app: its own window with no browser bars,
the whole screen, `display-mode: standalone`, started from the manifest's `start_url`. Pages behave differently
there: the "install me" banner goes, the layout reaches under the notch, and the page's own "Update now" lives
there.

```
python3 client/bridge.py session start https://example.org/app/ --device mobile --installed --brief brief.md
python3 client/bridge.py session do 'app'   # how it runs: display mode, window, service worker
python3 client/bridge.py session do 'app update'   # look for a new version now
python3 client/bridge.py session do 'tap "Update now" until "Updated"'
python3 client/bridge.py session do 'app relaunch'   # the person closes the app and opens it again
```

This is not an imitation of an installed app. **Chromium itself installs the page**, with its own web-app
installer, into a profile made for the session, and opens it in its own app window. So `display-mode: standalone`
is true for the page's CSS and its scripts alike, the app starts at the manifest's `start_url`, and its service
worker lives and updates as it does for an installed app. What is emulated is the phone around it: the screen's
size, touch, and the areas the phone keeps for itself.

| | |
|---|---|
| The window | The device's whole screen with no browser bars: 393x852 for the `mobile` iPhone (a tab there is 393x659). On an Android phone the screen without the system's own two bars: 412x867. |
| Safe areas | On an iPhone the page is told where the status bar / Dynamic Island and the home indicator are (`env(safe-area-inset-top)` 59 px, bottom 34 px: typical figures for the model family), from the first moment. The layout check lists what lies under them: anything at the top of the page, and what is fixed to the window there. |
| The first result | What the manifest says (name, the name under the icon, `start_url`, `display`, icons), whether Chrome's rules for offering "Install app" are met and which are not, the service worker's state, and what cannot be shown. |
| `app` | The same facts at any later point. |
| `app update` | Asks the server for a new service worker now, as a phone does when the app is opened or a page in it loads. Says whether a new version was found, and whether it waits or took over at once. The page's own "A new version is ready" then shows in the picture and can be tapped like anything else. |
| `app relaunch` | The person closes the app (swipes it away) and opens it from the home screen again. A version that was waiting takes over then. |

Everything else in a session works as before (steps, the layout check, the keyboard stand-in, conditions such as
`network offline`: the way to see what an installed app does without a connection).

## Seeing an update after a deploy

Keep the session open, deploy the new version of the site, then:

```
python3 client/bridge.py session do 'app update'   # "a new version was found and installed; it waits ..."
python3 client/bridge.py session do 'tap "Update now" until "version 2"'   # the page's own button
```

or, for an app that shows no button: `app relaunch`, which is what a person does without knowing it. The session
cannot deploy anything itself; it shows what the installed app does once a new version is on the server.

## What it reproduces faithfully, and what it cannot

Faithful: that the page runs installed (Chromium's own install, not a setting told to the page); `display-mode`;
the start address; the window without bars; service-worker registration, update checks, a waiting version, taking
over on "Update now" or on reopening; Chrome's own verdict on its install rules.

Not:

- **"Add to Home Screen" itself.** The browser's menu and its sheet, the icon and name on the home screen, the launch
  screen: there is no home screen here. The first result says what would go on it (names, icons) and whether Chrome
  would offer the install.
- **`beforeinstallprompt`**, the event behind a page's own "Install" button: Chromium does not fire it in this
  window. A page's install button stays hidden or does nothing; say so rather than report it as broken.
- **An iPhone's installed app.** This is Chromium on an emulated iPhone screen. Safari's engine, the separate
  storage an installed app gets on iOS, `navigator.standalone`, iOS's rules for the status bar
  (`apple-mobile-web-app-status-bar-style`), push and badges are not here. In particular the page is always given
  the whole screen and told the safe areas; how a real iPhone places a page that does not ask for
  `viewport-fit=cover` is for the iPhone mode. The result says which of those settings the page has.
- **A page with no manifest, or no usable icon**, cannot be installed; the session does not start and says why,
  and what a phone would do with that page instead.
- **Timing of update checks.** A phone checks when the app is opened or navigates, and at most a day apart
  otherwise; `app update` checks now.
- Only Chromium on the Linux machines. Firefox has no installed web apps; real Edge on Windows is not wired up.
- The safe areas are typical figures for the model family, not measured; no notch or home bar is drawn into the
  picture.

## Start time and cost

Starting takes about 3 to 4 seconds longer than an ordinary session (the full Chromium instead of its headless
shell, the install, the app window, one reload so that the safe areas are there from the first moment). Sessions
that do not ask for `--installed` are untouched.

## Self-check

`engine/selftest-installed.mjs` runs on every change (Chromium): a small web app is installed, found standalone by
its CSS and scripts, opened at its `start_url` on the whole screen with safe areas; a new version is deployed and
found, "Update now" is tapped, a second one is left waiting and takes over on reopening; things under the status bar
and home indicator are found; an Android phone; a worker that does not wait; a page with no manifest, one with no
usable icon, another browser; and an app opened five times over, where no step may wait (see the proof below). The weekly check (`installed`) runs the same and then installs a public example web
app.

## Proof on a public page

PROOF
