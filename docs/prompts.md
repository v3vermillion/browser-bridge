# The phone's own prompts: location, notifications, the share sheet, vibration

A page asks the phone for things, and the phone asks the person: "Allow this site to use your location?", "...to send
you notifications?", or it opens the share sheet. The Linux browsers that run sessions show none of this. A page that
asks for the location is refused at once, there is no share sheet, and nobody would know the page had asked.

So on a phone or tablet device a session holds these requests as a phone does:

- **The question stays open until it is answered**, and the page waits, as it does while a person reads the prompt.
- **A stand-in drawing of the prompt is in every picture** while it is open, labelled as a stand-in.
- **Each result says** what the page asked for, when (on load, or after a tap), what is open, and how to answer.
- **The stamp says** how things stand: `location prompt open (emulated)`, `location allowed at 48.8584, 2.2945
  (emulated)`, `notifications refused (emulated)`.

```
python3 client/bridge.py session do <id> 'tap "Use my location"'
  prompts: a prompt is open: example.org wants to use your device's location [Allow while visiting the site] [Allow this time] [Never allow]: answer with "location allow", "location LAT,LON" or "location deny"
    - the page asked for the location after a tap
python3 client/bridge.py session do <id> 'location 48.8584,2.2945 until "Paris"'
```

| Step | |
|---|---|
| `location allow` \| `location deny` | The answer. Allowed with no place given, the phone is at a made-up place (Greenwich, London), and the result says so. |
| `location LAT,LON` `[accuracy=50]` | Where the phone is (and allowed). Again later to move it: a page that follows the location gets each new place. |
| `location ask` | Leaves the question open again (as before any answer). |
| `notifications allow` \| `deny` \| `ask` | The answer to "send you notifications?". |
| `share done` \| `share cancel` | With the share sheet open: the person shares it with something, or closes the sheet. |
| `location` \| `notifications` \| `share` | How things stand: what is open, what the page may do. |

The place you give appears in the results and the stamp, and a session that is not private is public: give a place
that is not your own home.

`session start --location 48.8584,2.2945` (or `allow` / `deny`) and `--notifications allow|deny` give the answers
before the page asks, so no question comes up. `--no-prompts` switches all of this off. On a desktop device nothing
is put into the page until the session uses `location` or `notifications`; the share sheet and vibration are for
phone and tablet devices only.

## What a result tells you

- **A page that asks on load**, before the person did anything: said, with what that costs (people cannot know what
  it is for and mostly refuse; for notifications Safari and Firefox ignore such a request).
- **After a refusal the page is not asked again**, as on a phone: the next request is refused at once, with no
  prompt, and the result says that only the person can change it in settings. A page that still shows its "use my
  location" button and does nothing is the bug to look for.
- **What the page may find out without asking** (the Permissions API: `prompt`, `granted`, `denied`) follows the
  answers, with its change event.
- **Notifications**: what the page showed, with its words, whether through `new Notification()` or the service
  worker's `showNotification()`; or that it tried without permission and nothing was shown.
- **The share sheet**: what the page gave it (title, text, address, files with kind and size); refused without a
  tap, with nothing to share, or while a sheet is already open, as on a phone.
- **Vibration**: `the phone vibrates: 200, 100, 200 ms (on, off, on…), 500 ms in all`; ignored before the person has
  tapped anything, as Chrome does.

## iPhone and Android differ, and the session follows the device

| | iPhone device | Android device |
|---|---|---|
| Notifications in a browser tab | **None.** `Notification` does not exist in Safari on an iPhone; only a web app on the home screen has it (`--installed`). A page that uses it without checking fails, and the result says why. | Asked with Chrome's question. |
| `new Notification(...)` | Works in an installed app. | **Fails** ("Illegal constructor"), as in Chrome on Android: it must be `registration.showNotification(...)`. The result says so. |
| Vibration | **None.** `navigator.vibrate` does not exist; a page that calls it without checking fails, and the result says why. | Reported with its pattern. |
| The prompt's words and buttons | "example.org" would like to use your current location. [Don't Allow] [Allow] | example.org wants to use your device's location [Allow while visiting the site] [Allow this time] [Never allow] |

## What it reproduces faithfully, and what it cannot

Faithful: that the page waits while the question is open; the answers a person can give and what the page gets for
each (a position, the browser's refusal with code 1, `granted` / `denied` / `default`, a share that went through or
was cancelled with `AbortError`); that a refusal sticks; that a share needs a tap; what exists on which phone (the
table above); the order in which things happen for the page.

Not:

- **It is not the system's prompt.** The drawing is a stand-in with typical words; the real ones differ by version
  and language. Nothing can be tapped in it: the session answers. While it is open a real phone lets the person do
  nothing else; here later steps still reach the page, and every result with an open prompt says so.
- **The position is the one given.** No GPS warming up, no drift, no "approximate location" switch, no timeout.
  `accuracy` is a number passed on, not a behaviour. Altitude, heading and speed are empty.
- **Nothing is delivered.** A notification is reported, not shown in a tray; it cannot be tapped, and push messages
  from a server do not arrive (that needs a real push service). The service worker's own calls from inside the
  worker (on a push event) are not seen; calls from the page are.
- **The share sheet has no apps.** `share done` tells the page that the share went through; what an app would do
  with the text or file is not shown.
- **Remembering.** A phone remembers answers per site, sometimes for a day, sometimes forever, and Safari can be set
  to ask every time. Here an answer holds for the session, for every site in it.
- **How a refusal is undone** (the phone's settings) is said in words, not shown.
- **It is not the browser's own path.** The page's calls are answered by code put into the page, on a phone device
  also where the engine itself has no such function (WebKit on Linux has no notifications, Firefox and WebKit on a PC
  no vibration): the page finds what the phone's browser has, not what the engine on the machine has. A page that
  inspects these functions closely could tell that they have been replaced.
- **Not in the Windows mode yet**, and not the camera's or the microphone's question (the camera has its own:
  docs/camera.md).

## Start time and cost

None measurable: a small script in each page on phone and tablet devices (under a millisecond), and one look per
step. Sessions on desktop devices are not touched until they use `location` or `notifications`.

## Self-check

`engine/selftest-prompts.mjs` runs on every change in Chromium, Firefox and WebKit: 47 checks on local pages. The
location question open, drawn, answered both ways, refused once and not asked again, asked on load, followed while
the phone moves, and what the Permissions API says; notifications asked, allowed, refused, shown through the worker,
failing through `new Notification()` on Android, absent on an iPhone; what the page finds after the device is changed in mid-session; the share sheet opened, shared, cancelled,
refused without a tap; vibration reported, ignored before a tap, absent on an iPhone; set at the start; a desktop;
off. The weekly check (`prompts`) runs the same, then a public page that asks for the location (answered with a
place, which the page must show) and a public page with a share button.

## Proof on a public page

Run from this pull request's branch on GitHub's machines (Chromium 153 on Linux, private sessions).

**The location question**, on `https://the-internet.herokuapp.com/geolocation` (Android device):

```
python3 client/bridge.py session do 'tap "Where am I?"'
python3 client/bridge.py session do 'location 48.8584,2.2945 until "48.8584"'
python3 client/bridge.py session do 'location ask'
python3 client/bridge.py session do 'tap "Where am I?"'
python3 client/bridge.py session do 'location deny'
python3 client/bridge.py session do 'tap "Where am I?"'
```

- After the tap: `a prompt is open: the-internet.herokuapp.com wants to use your device's location [Allow while
  visiting the site] [Allow this time] [Never allow]`, `the page asked for the location after a tap`, the stamp says
  `location prompt open (emulated)`, and the picture shows the page dimmed behind the stand-in drawing of the
  prompt, labelled `a stand-in drawing of the phone's own prompt; its wording differs by version`.
- Answered with a place: `the phone is at 48.8584, 2.2945 (within 20 m); the page is allowed the location`, and
  `until: "48.8584" there after 0.0 s`: the page shows the place it was given.
- Refused, then tapped again: `the page asked for the location and was refused at once: it had been told no, and a
  phone does not ask a second time`, with `a page that keeps a "use my location" button should say so` (this page
  keeps its button and says nothing).
- On an iPhone device the same tap gives the iPhone's words: `“the-internet.herokuapp.com” would like to use your
  current location. [Don’t Allow] [Allow]`.

**The share sheet**, on MDN's example `https://mdn.github.io/dom-examples/web-share/`: after `tap "Share MDN!"`,
`the share sheet is open (title "MDN", text "Learn web development on MDN!", address
https://developer.mozilla.org/)`; `share done` gives `the person shared it (...); the page is told that the share
went through`; `share cancel` gives `the person closed the share sheet; the page is told that the share was
cancelled (AbortError)`.

**Notifications**, on MDN's example web app `https://mdn.github.io/pwa-examples/js13kpwa/`, which turned up two
things about that page that a reviewer would want:

- Android: after `tap "Request dummy notifications"`, `a prompt is open: mdn.github.io wants to send you
  notifications [Allow] [Block]`. After `notifications allow`: `the page tried to show a notification with new
  Notification("Spacewrecked") and failed`, `Chrome on Android refuses new Notification(...) with an error
  ("Illegal constructor"): a notification there has to be shown through the service worker`.
- iPhone (after `device mobile`): `The page used Notification and its script failed there: Safari on an iPhone has
  no notifications for a page in a browser tab, only for a web app added to the home screen.`

Vibration is shown by the self-test's pages only: no public page was found that vibrates on a tap.

**A fault found by this proof and corrected here**: after `device mobile` in a session started on Android, the
page still had Android's notifications and vibration, and the result explained Chrome on Android's rule on an
iPhone. The parts put into the page were installed before the session knew its new device. Two new checks change
the device in mid-session and ask the page what it finds; they fail without the correction.
