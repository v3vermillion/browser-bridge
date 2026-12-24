# A live session on real iPhone Safari

`session start URL --os ios` opens the page in the real Safari of iOS, on Apple's simulated iPhone, and takes the
same steps as every other session. A finger touches the screen, the iPhone's own keyboard comes up and is in the
pictures, and every picture is the phone's whole screen: status bar, notch, Safari's bars, menus, questions.

```bash
bridge.py session start https://example.org --os ios --brief brief.md      # an iPhone with the newest iOS
bridge.py session start https://example.org --os ios --ios 18 ...          # the older iOS
bridge.py session start https://example.org --os ios --device small ...    # small | large | tablet | "iPhone 17 Pro"
bridge.py session do tap "Add to list" until "Added"
bridge.py session do type 4 rice
bridge.py session do edgeswipe
bridge.py session end --cleanup
```

It runs on GitHub's Macs, which are free for public repositories, and works over the private relay like any session.

## Start time

Minutes, because a Mac has to switch a whole phone on. Measured from the moment the Mac was ready until the page was
open: 2.5 to 6 minutes on iOS 18.6 and 4 to 8 on iOS 26.5 (more than 25 starts in all; these Macs vary a lot). The first
result says how long each part took.

`session warm --os ios` starts one ahead of need (with the relay).

## Steps

| Step | On the iPhone |
|---|---|
| `observe`, `tour`, `zoom`, `inspect` | As in other sessions; pictures show the whole screen. The layout check comes with every look |
| `tap`, `longpress`, `swipe`, `drag`, `pinch`, `pull`, `edgeswipe`, `back` | A finger on the screen, through Apple's own test framework. The page gets trusted touch events; a long press opens iOS's own preview or menu; a swipe has momentum and folds Safari's address bar (said in the result). A `tap` is followed until the finger has lifted: if the page did not feel it, or felt it somewhere else, the step says so. On a busy phone iOS sometimes takes a touch away before it is a tap; the page makes no click of it, so it is made again (up to three times in all), and that is said |
| `type`, `press` | The field is tapped and the text goes in key by key. The result names the keyboard, its height and what it leaves of the page. If the field then holds something else than was typed, that is said |
| `keyboard hide` | Puts the keyboard away with its own "Done" button |
| `answer "Allow"` | Presses a button of whatever is in front of the page: a question of the phone (camera, location), a message of the page (`alert`, `confirm`), an entry of a menu, a list, the share sheet or the file chooser. While a question stands, the result says it with its answers, and other steps wait |
| `edgeswipe` | iOS sometimes misses this swipe while a page is still settling. It is tried twice, then Safari's back arrow is pressed, and the result says so |
| `orientation`, `colors`, `textsize` | The phone's own settings, so iOS, Safari's bars and the keyboard change too |
| `network offline \| slow \| 3g \| 4g \| online` | For this page's requests, held or refused as they leave Safari |
| `background [SECONDS]`, `foreground` | The home button, and Safari opened again |
| `upload FILE` | The page's file field receives the file by script. Tapping the field shows the phone's own chooser |
| `download 5`, `download "words"`, `download ADDRESS` | Taps the link, answers Safari's "Do you want to download...?" and returns the file Safari saved, from where the phone keeps it (from iOS 26 on in Downloads of "On My iPhone") |
| `goto`, `reset`, `scroll`, `wait`, `evaluate`, `until`, batches | As in other sessions |

Requests that would send something (a form, POST) are stopped before they leave the phone and counted, unless the
session was started with `--allow-writes`. The window stays on the form. That covers forms sent to another site and
forms that open a new window; a page on another site is held until this guard and the chosen network are in place.
A page that asks for windows of its own (`Cross-Origin-Opener-Policy`) is opened by Safari in two goes. Its own address is
let through once for that, so that the site is not asked twice; what the page sends to that address is still stopped.
If the phone is too busy to confirm the guard, the page stays held and a step on it is refused ("Nothing was done: ..."):
do it again in a moment. One gap is left: a page that opens in a new tab starts loading before the guard reaches it, so
what such a page sends by itself in its first moments is not stopped. No step is done on it before the guard is there.

A step takes about 2 to 5 seconds with its picture. In the first minutes iOS 26 still does its own chores after being
switched on, and single steps have taken 20 seconds and more. A question of the phone can then come up later than the
step that caused it: the next step shows it.

## What it shows faithfully, and what it cannot

Real: iOS, Safari and its engine, layout and fonts, touches, the keyboard, bars, menus, pickers and questions, safe
areas, dark mode, text size, turning.

The phone itself is Apple's simulator on a Mac, and every result says so. So these are not shown:

- **Speed.** The Mac's processor and graphics do the work. Loading and smoothness say nothing about a phone.
- **Camera.** Apple's simulator has none: a page that asks is told there is no camera. For a camera use
  `--device iphone --camera FILE` without `--os ios` ([camera.md](camera.md)).
- **Vibration, Face ID, Apple Pay, phone calls, real notifications.**
- **Autocorrect.** The text goes in as keys, and iOS does not correct it as it does under a thumb.
- **Installing to the home screen** and service workers there: [installed.md](installed.md) says what is known.

Not offered yet, and refused in words: signing in with stored secrets (iOS shows the last letter typed into a password
field, and it would be in the picture), `--camera`, `--installed`, `--health`, `--clock`, `--location`, recordings,
several tabs, and what appears and vanishes between steps.

## How it works

`ios/touch.mjs` speaks to WebDriverAgent (Appium, open source), an app built from pinned source on the Mac and
installed on the simulated phone; it uses Apple's XCTest to touch the screen. `ios/inspector.mjs` reads the page through
Safari's Web Inspector, so Safari is an ordinary window and not an automated one: `navigator.webdriver` is false.
Everything else (which element a step means, the layout check, the conditions stamp, the channels) is shared with the
other modes.

The weekly self-check runs `iphone` on both Macs, the newest iOS and iOS 18.
