# The commands, on one page

For driving browser-bridge from a phone, in a chat or by hand. Short lines, nothing to scroll sideways.
Every command here is checked against the tool on each change, and the weekly self-check carries out each step on a public page, so what is written here works.

The longer explanations are in [sessions.md](sessions.md) and the page each section names.

## Once

```
export GH_TOKEN=...
export BRIDGE_REPO=you/browser-bridge
```

Below, `bridge` stands for `python3 client/bridge.py`. `bridge guide` prints this page.

## The loop: start, step, end

```
bridge session start URL --device mobile \
  --no-brief "quick look"
bridge session do observe
bridge session do 'tap 7'
bridge session end --cleanup
```

- Start takes about a minute. A step takes about a second through the private relay, 5 to 6 on the public channel.
- One step: `bridge session do 'STEP'`.
- Several in one round trip: `bridge session do 'tap 7' 'wait 500' observe`.
- Every result names its pictures and says under which conditions it was taken.
- Real Safari on a Mac: `--os mac` at the start (`--mac 15` for the older macOS, `--device macbook`). ([mac.md](mac.md))
- Real iPhone Safari: `--os ios` at the start (`--ios 18` for the older iOS). It takes minutes to start. A question of the phone is answered with `answer "Allow"`. ([iphone.md](iphone.md))
- Real Android and Chrome: `--os android` at the start, about two minutes. Its questions are answered with `answer "Allow"`; `back` is the real button. ([android.md](android.md))
- Devices: `mobile` (iPhone), `android`, `tablet`, `laptop`, `desktop`, or a name such as `"iPhone 15 Pro Max"`.
- A session goes through the private relay when one is set up, and its results are then not public. `--private` at the start refuses to fall back to the public channel ([relay.md](relay.md)).
- Nothing is sent to the site (forms, orders) unless started with `--allow-writes`.

## Steps

What goes in place of `STEP`. Numbers come from the last `observe`; words in quotes work too. After a step that changes the page a lot (`matrix`, `device`, a new address), `observe` again for fresh numbers: a step with an old number says so.

<!-- steps -->

### Look

- `observe`: a picture and a numbered list of what can be tapped.
- `tour`: every screenful of the page, top to bottom.
- `fullpage`: the whole page in one picture.
- `zoom 7`: element 7, sharp. `zoom 0 300 200 150`: that part of the screen (x y width height).
- `inspect 7`: its font, colours, contrast, size.
- `matrix`: this page on a small iPhone, a large one, an Android phone and a tablet, side by side. `compat`: what an older iPhone lacks. ([matrix.md](matrix.md))
- `health`: errors, load, accessibility. ([health.md](health.md))

### Touch

- `tap 7` or `tap "Add to basket"`: tap it.
  The result names what was touched. Words that are on the page but behind something else are not tapped:
  the step says what is in front.
- `tap "Add to basket" until "Added"`: tap, then wait for those words instead of guessing how long.
- `type 3 hello@example.org`: write into field 3.
- `press Enter`: a key.
- `swipe up`: the finger moves up, the page scrolls down. `swipe left 4`: on element 4 (a carousel).
- `scroll 600` (down by that much), `scroll top`, `scroll bottom`, `scroll "Reviews"` (bring those words into view).
- `longpress 7`, `pinch out`, `pinch in`, `pull` (to refresh), `drag 5 to 9`. ([gestures.md](gestures.md))
- `back`: the back button. Says what it did: closed a dialog, went a page back, or left the site.
- `keyboard`: which on-screen keyboard is up. `keyboard hide`: close it. ([keyboard.md](keyboard.md))
- `goto https://example.org/contact`, `reset` (reload), `wait 2000` (milliseconds).

### What the phone asks

- `location allow`, `location deny`, `location 48.8584,2.2945`. ([prompts.md](prompts.md))
- `notifications allow`, `notifications deny`.
- `share done`, `share cancel`: with the share sheet open.
- `camera barcode 4006381333931`: what the page's camera sees. `camera barcode 4006381333931 blurred` (or `dim`, `glare`, `tilted`, `curved`, `damaged`, `moving`). `camera deny`. ([camera.md](camera.md))

### Conditions, at any point

- `network offline`, `network slow`, `network 3g`, `network online`. ([conditions-live.md](conditions-live.md))
- `orientation landscape`, `orientation portrait`.
- `colors dark`, `colors light`.
- `textsize larger`, `textsize normal`. `motion reduced`. `cpu 4` (a phone four times slower).
- `background 10`: the app is away for ten seconds. `storage clear`: the browser forgot the site.
- `device android`: the same page on another device.

### Time

- `clock forward 20m`: twenty minutes later. ([clock.md](clock.md))
- `clock sleep 8h`: the computer slept and woke.
- `clock midnight`: through midnight.
- `clock set 23:59`, `clock zone Asia/Tokyo`, `clock real`.

### Tabs

- `tabs`: which are open. A tab the page opens comes to the front by itself. ([tabs.md](tabs.md))
- `tab 1`: look at tab 1. `tab new`: open another. `tab close`: close this one.

### Motion

- `watch tap 7`: record what a tap sets moving (a filmstrip).
- `watch load`: record the page loading.
- `livescroll bottom`: scroll the page with a finger and record how smooth it is.

### Files and sign-in

- `download "Export"`: click it and get the file. ([files.md](files.md))
- `signin SHOP`: sign in with the secrets SHOP_USER and SHOP_PASS, which never appear in results. ([signin.md](signin.md))
- `type 4 secret:SHOP_PASS`: one secret into one field.

### In a session started with `--installed`

- `app`: how the installed web app runs. `app update`: look for a new version. `app relaunch`: close and reopen. ([installed.md](installed.md))

<!-- /steps -->

## Starting with something set

```
bridge session start URL --device android \
  --camera barcode 4006381333931 \
  --location 48.8584,2.2945 \
  --clock 2026-12-31T23:50 \
  --timezone Europe/Berlin \
  --no-brief "scanner check"
```

Also: `--installed` (as an app from the home screen), `--health`, `--private`, `--signin SHOP`, `--os windows` (real Edge on Windows, or Firefox with `--browser firefox`, [windows.md](windows.md)), `--os mac` (real Safari on a Mac, [mac.md](mac.md)).

## Without a session

```
bridge run --url URL --preset glance \
  --no-brief "quick look"
bridge ios --url URL --no-brief "real Safari"
bridge compare --before URL1 --after URL2
```

- `run`: pictures and measurements of a page, no interaction (about 75 seconds).
- `ios`: real Safari on an iPhone simulator ([ios.md](ios.md)).
- `compare`: before and after, side by side ([compare.md](compare.md)).

## Reading a result

- `conditions:` what the picture was taken under, and whether each part is real or emulated.
- `layout:` what a person would notice at a glance: cut-off text, small tap targets, low contrast.
- `between:` what came and went since the last step: a toast, a spinner.
- `tabs:` more than one tab is open; which one the picture shows.
- `prompts:` the page asked the phone for something and waits for the answer.
- A line about the on-screen keyboard: which one is up, and what it covers.

## When something goes wrong

- "No active session here": start one. `bridge session status` says whether one is open.
- A step that is refused says what to write instead.
- A session ends by itself after 10 idle minutes (`--idle 20` at the start for longer); `bridge session end --cleanup` ends it now and removes its branches.
