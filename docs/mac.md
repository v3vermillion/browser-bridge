# A live session in real Safari on a Mac

`session start URL --os mac` opens the page in the real Safari of a real Mac (one of GitHub's, free for public
repositories) and takes the same steps as every other session: with a mouse, a wheel and keys, through Apple's own
driver for Safari.

```bash
bridge.py session start https://example.org --os mac --brief brief.md      # macOS 26
bridge.py session start https://example.org --os mac --mac 15 ...          # macOS 15 and its Safari
bridge.py session start https://example.org --os mac --device macbook ...  # desktop | macbook | small | 1280x800
bridge.py session start https://example.org --os mac --dark ...            # the Mac in dark mode
bridge.py session do click "Add to list" until "Added"
bridge.py session do hover "Products"
bridge.py session do device small
bridge.py session do screen                                                # the whole screen, with Safari's own bars
bridge.py session end --cleanup
```

It works over the private relay like any session, and `session warm --os mac` starts one ahead of need.

## Start time

Quick, for a Mac: the page was open 12 to 21 seconds after the engine was installed (seven starts, on both macOS
versions). One session had its first picture 26 seconds after the start command; another waited 53 seconds just for
GitHub to hand it a Mac. The first result says how long each part took. Safari's driver once gave up on a Mac that had
just been switched on; it is now asked again, up to three times.

## Steps

| Step | On the Mac |
|---|---|
| `observe`, `tour`, `zoom`, `inspect`, `until`, `text:` and numbers, batches | As in other sessions. The layout check comes with every look, for a mouse |
| `click`, `hover`, `drag`, `type`, `press` | The real mouse and keys, as far as the page can tell (`isTrusted`). `press` takes keys with others held: `press Shift+Tab`, `press Cmd+a` |
| `scroll`, `swipe` | The mouse wheel |
| `back`, `tab N`, `tab new`, `tab close` | Safari's own history and tabs. A tab the page opens is followed, and that is said |
| `answer "OK"`, `answer "Cancel"` | A message of the page (`alert`, `confirm`, `prompt`). While it stands other steps wait, and the picture is the whole screen with the message, the page behind it empty |
| `device desktop \| macbook \| small \| 1280x800` | The size of Safari's window |
| `colors dark \| light`, `motion reduced \| normal` | The Mac's own settings, so Safari's bars change too |
| `scrollbars always \| automatic` | The Mac's own setting: "always" is what a Mac with a mouse plugged in shows, bars that take space beside the page; "automatic" (at the start) is a trackpad's, bars that lie over it while scrolling |
| `screen` | The whole screen of the Mac: menu bar, Safari's own bars, Dock. These Macs leave the page out of a picture of the screen, so Safari's picture of it is laid in at its place, and the result says so |
| `upload FILE`, `download ...` | The page's file field receives the file by script; a download is the file Safari saved |

## Nothing is sent

As in every session, what would send something is stopped unless the session was started with `--allow-writes`, and the
result counts it. Safari lets nobody hold its requests up from outside, so two things do it:

- **Forms** are refused by Safari itself, by a rule in a small extension of this repository (`mac/guard/`). It asks for no
  access to pages, holds from the first moment, in every frame, and also stops a form that a page sends while it loads.
- **Requests by script** (`fetch`, `XMLHttpRequest`, `sendBeacon`) are stopped in the page. This is put into the page and
  its frames as soon as it arrives and made sure of before every step.

What is left open: what a page's script sends in its first moments of loading, what a worker sends, and what a frame
inside another site's frame sends after it has moved on to another page. What is stopped in frames of other sites is
not counted. Use Chromium
(or `--os ios`) where even that must not happen.

## What it shows faithfully, and what it cannot

Real: macOS, Safari and its engine, its layout and fonts, form fields, focus rings, scroll bars, dark mode, less motion,
window sizes, mouse, wheel and keys, tabs, messages of the page, downloads.

Different from a Mac on a desk, and said on the stamp or here:

- **No Retina screen.** GitHub's Macs have a plain 1920x1080 screen: one picture pixel for each CSS pixel. Hairlines,
  image sharpness (`srcset`) and text weight look as on an ordinary monitor. `macbook` is therefore marked approximate.
- **Safari knows that it is driven.** Its address bar is coloured, and `navigator.webdriver` is true.
- **Speed.** A virtual Mac: loading and smoothness say nothing about a real one.
- **An empty Safari.** No history, no saved passwords, no iCloud, no content blockers.

Not offered, and refused in words with where to go instead: Safari's own permission questions (location, camera,
notifications), signing in with stored secrets, printing, one long picture (`tour` goes down the page), Safari's zoom,
the network (`network`), the clock, recordings, page health, touch gestures.

There is no batch run (`run --os mac`): a session does it.

## How it works

`mac/driver.mjs` speaks to `safaridriver`, which comes with macOS. `mac/mac.mjs` is the iPhone session
(`ios/iphone.mjs`) with other hands: finding what a step means, the numbered elements, the layout check, files and
results are the same code. `mac/mac-host.py` sets the screen, dark mode and the scroll bars.

## Proof

A private session on `https://en.wikipedia.org/wiki/Web_browser`, macOS 15 switched to dark mode, `session do screen`.
Safari's bars and the menu bar are dark; this page stays light until its reader chooses otherwise, as on any Mac.

![Safari on the Mac's screen](mac/wikipedia-dark-screen.jpg)

(Wikipedia text and images are CC BY-SA 4.0, by Wikipedia contributors.)

The self-test runs in real Safari on macOS 26 and macOS 15 with every change (`selftest.yml`, job `mac`), and the weekly
self-check runs `mac-safari` on a public page on both.
