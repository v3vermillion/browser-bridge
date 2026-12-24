# Real Android and Chrome

`session start URL --os android` opens the page in real Chrome on a real Android system, in Google's own emulator,
and takes the same steps as every other session. A finger touches the glass, Android's own keyboard comes up and is in
the pictures, and every picture is the phone's whole screen: status bar, Chrome's bar, menus, questions.

```bash
bridge.py session start https://example.org --os android --brief brief.md     # Android 17, a phone like a Pixel 7
bridge.py session start https://example.org --os android --android 16 ...     # the Android before it
bridge.py session start https://example.org --os android --device small ...   # small | large | tablet | 1080x2340@420
bridge.py session do tap "Add to list" until "Added"
bridge.py session do type 4 rice
bridge.py session do back                                                     # the back button
bridge.py session do camera barcode 4006381333931                             # what the phone's camera sees
bridge.py session end --cleanup

bridge.py run --os android --url https://example.org --devices phone,small,tablet --no-brief "quick look"   # a batch run
```

It runs on GitHub's Linux machines, which are free for public repositories, and works over the private relay like any
session.

## Start time

START_TIME

`session warm --os android` starts one ahead of need (with the relay).

## Steps

| Step | On the phone |
|---|---|
| `observe`, `tour`, `zoom`, `inspect` | As in other sessions; pictures show the whole screen, and the result says where the page begins in them. The layout check comes with every look |
| `tap`, `longpress`, `swipe`, `drag`, `pinch`, `pull` | A finger on the screen, through Android itself. A tap that the page did not feel, or felt somewhere else, is said. Something behind the keyboard is scrolled out from under it first, or the keyboard is closed, as a person does. `longpress` says what came: Chrome's own menu (with its entries), selected words with Android's bar, or a menu of the page. `pull` says whether Chrome's own refresh loaded the page again |
| `type`, `press` | The field is tapped, Android's keyboard comes up, and the text goes in key by key. The result names the keyboard and what it leaves of the page. What then stands in the field is read back, and said if the page changed it. Long text and letters without a key go in as one piece (said) |
| `back`, `edgeswipe` | Android's back button and its back gesture, with what they did: closed the keyboard, closed a dialog or sheet, went to the view or page before, or left Chrome |
| `keyboard hide` | Closes the keyboard |
| `answer "Allow"` | Presses a button of whatever stands in front of the page: a question of the phone or of Chrome (camera, location, notifications), a message of the page (`alert`, `confirm`), an entry of a menu, a list, the share sheet. While it stands, the result says it with its answers, and other steps wait. `answer back` closes it with the back button |
| `orientation`, `colors`, `motion`, `textsize` | The phone's own settings. For another text size Chrome is started afresh, as the page is |
| `network offline \| online` | Aeroplane mode: the whole phone loses its connection |
| `network slow \| 3g \| 4g` | Chrome's own brake for this page (emulated, and the stamp says so) |
| `background [SECONDS]`, `foreground` | The home button, and Chrome opened again |
| `camera FILE`, `camera barcode NUMBER`, `camera blurred tilted ...` | What the phone's back camera looks at ([camera.md](camera.md)). The page gets the phone's own camera, with Android's camera software between, and the phone asks whether it may film: `answer "While using the app"` |
| `location LAT,LON` | Where the phone is (its GPS). Whether the page may know it, the phone asks by itself |
| `upload FILE`, `download 5` | The page's file field receives the file; a file that Chrome saves is fetched from the phone's Download folder |
| `device small \| large \| tablet \| 1080x2340@420` | Another screen. Chrome is started afresh and the page loaded again |
| `goto`, `reset`, `scroll`, `wait`, `evaluate`, `until`, `tabs`, batches | As in other sessions |

Requests that would send something (a form, POST) are stopped before they leave the phone and counted, unless the
session was started with `--allow-writes`.

## What it shows faithfully, and what it cannot

Real: Android, Chrome and its engine, layout and fonts, touches, the keyboard, the back button, bars, menus, pickers and
questions, dark mode, fewer animations, turning, aeroplane mode.

The phone itself is Google's emulator on a computer, and every result says so. So these are not shown:

- **Speed.** The computer's processor draws everything. Loading and smoothness say nothing about a phone.
- **Autocorrect, suggestions and automatic capitals.** The text goes in as from a keyboard with keys; a thumb on the
  screen's keyboard would get them.
- **Another maker's phone.** This is Google's plain Android: Samsung's browser, keyboard and settings are not in it.
- **The front camera.** There is one camera; a page that asks for the front one gets it too.
- **Vibration, fingerprint, payments, phone calls, push messages.** There is no Google account on the phone.
- **Bold text** (Android's setting) was not seen to change a page and is not offered.

Not offered, and refused in words: signing in with stored secrets (Android shows the last character typed into a password
field for a moment, and it would be in the picture), `--installed`, `--clock`, `--timezone`, `human`, `hover`, `matrix`,
`print`.

## How it works

`android/setup.sh` fetches Google's emulator, system image and tools (fixed builds, checked against Google's
checksums) and starts the phone while the engine installs. `engine/android.mjs` switches on what a person has on their
phone, touches it through Android's own `input`, reads its questions through Android's list of what is on the screen, and
connects to Chrome the way a developer reads a phone on a cable. The camera is a loopback device of the machine that the
emulator shows to Android. Everything else (which element a step means, the layout check, what comes and goes between
steps, the conditions stamp, the channels) is shared with the other modes.

The weekly self-check runs `android` on Android 17 and Android 16.

## Proof

PROOF
