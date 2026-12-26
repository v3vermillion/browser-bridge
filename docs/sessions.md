# Live sessions

A live session keeps one browser open (desktop, phone, or tablet) so you can look, decide, and act in
seconds: the same loop a person uses. Measured on GitHub-hosted runners: about 70 seconds to start, then
about 5-6 seconds per round trip. Each session uses GitHub Actions minutes while open (closes after `--idle` minutes, max 60).

```bash
python3 bridge.py session start --url https://example.org --device mobile --brief brief.md   # first look arrives with "ready"
python3 bridge.py session do swipe up
python3 bridge.py session do tap 7            # numbers come from the element map of the last observe
python3 bridge.py session do observe          # fresh screenshot + numbered map (marks.jpg shows the numbers)
python3 bridge.py session do "inspect 7" "swipe left 4" "zoom 7"   # several actions, one round trip
python3 bridge.py session do watch hover 7    # record what a hover does: animation data + filmstrip.jpg
python3 bridge.py session end --cleanup
```

Each result prints the action outcome, page state, any layout issue (e.g. horizontal overflow), and the
local paths of the screenshots it downloaded. Open them with your image tool. When something came and went
that the picture does not show (a toast, a spinner, a text shown only in between, a layout jump), the result
says so in a `between:` line with a picture of it; see [between.md](between.md).

## Actions

| Action (shorthand) | What it does |
|---|---|
| `observe` | Screenshot + numbered map of everything tappable on screen (+ `marks.jpg` with numbers drawn on). |
| `tap N` / `tap "Donate"` | Touch tap (phones) at an element. Falls back to a click on desktop. |
| `click N` / `click "text"` | Mouse click. |
| `hover N` | Hover (menus, hover states). |
| `type N some text [--submit]` | Fill a field (writes are blocked: nothing is actually sent, unless the session was started with `--allow-writes`). |
| `press Enter` | Keyboard key. |
| `human click N` / `hover N` / `type N text` / `drag N to M` / `scroll 1200` / `move N` | The same intent carried out at a person's pace on the machine: see "At a person's pace" below. |
| `scroll [px\|top\|bottom\|N]` / `scroll to 1316` | `scroll 600` scrolls *by* 600px with the wheel; `scroll to 1316`, `scroll top`, `scroll bottom` jump to an exact position (instantly, even on smooth-scrolling sites); `scroll N` brings element N into view. |
| `watch [load\|ACTION] [3s] [slowmo=0.25] [reduced=1]` | Record motion without scrolling: a page load, the page holding still (carousels, loops), or what one action does (`watch hover 7`, `watch tap "Menu"`, `watch press Escape`). Returns `filmstrip.jpg` (the frames where the picture changed, cropped to what moved, with timestamps) and the animations the browser itself reports (element, properties, duration, delay, easing, repeats). See "Motion" below. |
| `livescroll [bottom\|to Y\|distance] [fresh=1] [mode=touch\|wheel] [speed=900]` | Continuous scroll with real input while recording frames (Chromium streams them as it paints) plus motion metrics: frame timing, elements jumping on their own (layout shifts), scroll position snapping back, long tasks. Returns `sheet.jpg` (contact sheet) and `motion.json`; add `--frames` to download all frames. See "Motion" below. |
| `swipe up\|down\|left\|right [N]` | Finger swipe (real touch events in Chromium; a wheel approximation in Firefox; in WebKit at a phone's size the page or list under the finger is moved by script, and the result says so: the page hears the scrolling, not a finger). "Up" moves the finger up, so content scrolls down. Start on element N to swipe a carousel. |
| `zoom N` | Sharp, device-pixel crop of one element: typography, spacing, image quality. |
| `inspect N` | Exact facts for one element: font family/size/weight/line height, color on background with WCAG contrast ratio (AA/AAA), tap-target size vs the WCAG 2.2 24px minimum, padding/margin, radius, shadow. |
| `fullpage` | Whole-page screenshot from here. |
| `frames [count]` | A sequence of frames while scrolling: motion, sticky headers, scroll effects. |
| `inject --css-file f.css` / `--css "..."` | Apply proposed styles live, then screenshot: before/after previews on the real page. `--json` also accepts `html`, `text`, `hide`, `remove` edits. |
| `render --html-file mock.html` | Render a standalone mockup at the session's device size. |
| `reset` | Reload (drops injected changes). |
| `analyze styles,images,a11y,...` | Run measurements on the current state (meta, styles, images, links, forms, a11y). |
| `device mobile\|desktop\|tablet\|...` | Switch device, same page. |
| `goto URL` / `back` / `wait ms` | Navigation and timing. `back` says in words what it did: closed the keyboard or a dialog (Android), went to the view or page before, or found nothing to go back to ([gestures.md](gestures.md)). |
| `print [paper=a4] [landscape=1] [background=1] [headers=0] [margins=none] [scale=80]` | The page as the browser's print engine lays it out (Chromium, Chrome, Edge): `print.pdf`, each page as `print/page-NN.jpg`, and the text per page. Defaults are the print dialog's. |
| `download N` / `download "Export"` / `download URL` | Click and wait for a file to download, or fetch an address with the session's cookies. Any step that makes the browser download something returns the file with the step (`downloads/`). See [files.md](files.md). |
| `save` | The file the window is showing instead of a page (a PDF in Edge's viewer). |
| `upload [N \| "label"] FILE... [drop=1]` | Put files from your computer (or web addresses) into a file field, the chooser a button opens, or an area files are dropped on. The file stays in the browser unless the session was started with `--allow-writes`. See [files.md](files.md). |
| `camera FILE` \| `camera barcode DIGITS` \| `camera allow\|deny\|ask\|none\|busy` | What the page's camera shows (a picture, a short video, a made barcode; add `blurred dim glare tilted curved damaged moving far`), or the answer to the browser's question. See [camera.md](camera.md). |
| `network offline\|slow\|3g\|4g\|online` · `orientation portrait\|landscape` · `colors dark\|light` · `motion reduced\|normal` · `cpu 4\|normal` · `textsize 150\|larger\|largest\|normal` | A condition changed at this point of the session; it stays until changed back and is said in the stamp of every result from then on. Slowing the connection or the processor needs Chromium or Edge. See [conditions-live.md](conditions-live.md). |
| `background [SECONDS]` \| `foreground` · `storage clear\|full\|normal` | Life interrupting: the app goes to the background and comes back (the page is told); the browser removes the site's stored data and the page is opened again; the site's storage is nearly full. See [conditions-live.md](conditions-live.md). |
| `keyboard` \| `keyboard hide` | On a phone or tablet device: which on-screen keyboard is up (a stand-in drawn in the picture while a text field is in use), or the person closes it. See [keyboard.md](keyboard.md). |
| `longpress TARGET` \| `pinch out\|in\|reset [TARGET]` \| `pull` \| `drag A to B` \| `edgeswipe` | What a finger does beyond tap and swipe, on a phone or tablet device in Chromium: real touches, and in words what the phone would show (context menu, zoom, refresh). See [gestures.md](gestures.md). |
| `location allow\|deny\|ask\|LAT,LON` \| `notifications allow\|deny\|ask` \| `share done\|cancel` | The answer to the phone's own prompt when the page asks for the location, for notifications or opens the share sheet; alone, how things stand. The question is held open and drawn until answered. See [prompts.md](prompts.md). |
| `tabs` \| `tab N` \| `tab new [ADDRESS]` \| `tab close [N]` | Several tabs in one session: list them, look at another, open one as a person does, close one. A tab the page opens comes to the front by itself and the result says so. See [tabs.md](tabs.md). |
| `clock` \| `clock set TIME` \| `clock forward SPAN` \| `clock sleep SPAN` \| `clock midnight` \| `clock zone ZONE` \| `clock real` | The time the page lives in: changed, jumped ahead, slept through, taken through midnight, moved to another time zone. In the conditions stamp while it is off the real time. See [clock.md](clock.md). |
| `matrix [DEVICE…] [ios=16]` \| `compat [ios=16]` | The page on several devices side by side (a small iPhone, a large one, an Android phone and a tablet unless named), with the layout check for each and what differs; and which features the page uses that Safari on an older iOS lacks. See [matrix.md](matrix.md). |
| `app` \| `app update` \| `app relaunch` | In a session started with `--installed`: how the installed web app runs, look for a new version now, or close the app and open it again. See [installed.md](installed.md). |
| `tour` | Every screenful of the page as its own picture, top to bottom, in one step, with the layout check of all of it (`max=N`, `tall=1`). See [layout.md](layout.md). |
| `zoom X Y W H` | That part of the window at full pixel density (`--detail device` at session start: the device's own, 3 on most phones). |
| `STEP until "WORDS"` | Any step, then wait for those words to appear (`until gone "WORDS"`: to leave) instead of a fixed wait; says after how long, or that they did not come (`within=SECONDS`, default 10). |
| `health` | Page health as the page is now: errors since the previous step, the load, and a fresh accessibility scan (an open menu or dialog is scanned open). A session started with `--health` reports health with every step; in any other session this switches it on from here. See [health.md](health.md). |
| `end` | Close the session. |

Every result carries `conditions`: the browser and system versions, window size, scale, scrollbar width and contrast
mode it was taken under, each marked real, emulated or approximate (`conditions.line` is the one-line form).

iPhone sessions (`session start --os ios`, see [iphone.md](iphone.md)) run these steps on real Safari on Apple's
simulated iPhone, and add `answer "Allow"` (a question of the phone, a message of the page, a menu entry),
`textsize`, and `background` / `foreground` with the real home button. What they do not offer is refused in words.

Android sessions (`session start --os android`, see [android.md](android.md)) run these steps in real Chrome on a real
Android in Google's emulator, with `answer "Allow"`, the real back button, the phone's own camera (`camera ...`), and its
own settings behind `orientation`, `colors`, `motion`, `textsize` and `network offline`.

Mac sessions (`session start --os mac`, see [mac.md](mac.md)) run these steps in real Safari on a Mac, and add
`answer "OK"` (a message of the page), `screen`, `scrollbars always | automatic`, and `device` for the size of the window
(`desktop`, `macbook`, `small`, `1280x800`).

Windows sessions, in Edge or with `--browser firefox` in Firefox (`session start --os windows`, see [windows.md](windows.md)) add: `screen` (the whole
Windows screen), `keys ctrl+p` (real key presses), `browserzoom 125`, `theme dark`, `contrast [name]`,
`window half`, `restart`, and `device` takes PCs (`desktop`, `laptop`, `1366x768@125`).

`type N secret:NAME` types a value stored in the repository secret `BRIDGE_SECRETS` (a line `NAME=value`) without it appearing in the command or any
result. Plain text is refused in password fields: commands and results are readable by anyone who can read the repo.
`signin NAME` types `NAME_USER` and `NAME_PASS` into the page's sign-in form and sends it; `save-signin` keeps the
sign-in (encrypted) for later sessions started with `--signin NAME`. See [signin.md](signin.md).

Full control: `session do --json '{"action":"swipe","direction":"left","ref":4,"distance":300}'`.

## At a person's pace

`click`, `hover`, `type` and `scroll` do their job in an instant: the pointer jumps, the text is simply there, the
page is at its new position. A person is slower and smoother than that, and pages react to the difference: a menu
that opens only after the pointer has rested on its button, and closes when the pointer leaves the path to it; a
field that validates while you type; drag and drop; things that load as they scroll into view.

That timing cannot be steered step by step from far away, so one command states the intent and the machine
carries it out itself, with the timing of a hand:

```bash
python3 bridge.py session do human hover 3                 # travel to it and stay until something appears; says how long that took
python3 bridge.py session do human hover 3 until=.submenu  # ...or until that element shows (timeoutMs=5000 to wait longer)
python3 bridge.py session do human click "Chairs"          # goes on from where the pointer is: into the open menu
python3 bridge.py session do human type 4 Dear team, see you at ten.     # click into the field, then key by key
python3 bridge.py session do human drag 5 to 9             # press, carry, hold over the target, release
python3 bridge.py session do human scroll 1800             # in strokes that tail off, with pauses between them
python3 bridge.py session do human scroll to 12            # until element 12 is mid-window (also: top, bottom)
python3 bridge.py session do "human hover 3" "human click Chairs"   # several in one command: no pause for a round trip between them
```

| | What the page receives |
|---|---|
| `move`, and the approach of every other one | The pointer travelling a slightly bowed path, speeding up and slowing down; longer for longer distances; a long move overshoots a little and comes back. It starts where the last one ended. |
| `click` | Arrive, settle, press, hold about a tenth of a second, release. |
| `hover` | Arrive and stay until something new is on show (a menu, tooltip, popover, expanded control, or simply more visible elements), at most 3 s. The result says what appeared and after how long, or that nothing did. |
| `type` | A click into the field, then keys at about 50 words a minute with an uneven rhythm: longer after punctuation and spaces, the odd pause before a word. `wpm=80` sets the pace; `append=1` keeps what was there. Over 20 s worth of text is typed faster, and the result says so. `secret:NAME` works as with `type`. |
| `drag` | Press on the first target, a short hold, a slower steadier path to the second, a pause over it, release. Works with pages that follow the mouse and with the browser's own drag and drop. |
| `scroll` | Wheel movement in strokes of about half a window, each starting fast and tailing off, a pause between strokes. Stops at the ends of the page. |

Every result has the end state (the usual screenshot and page facts) and a `human` part: what was done, how long
it took, how far the pointer travelled. **Add `clip=1` when the motion matters**: the step is recorded as it
happens and comes back with a filmstrip of what moved (the same recording as `watch`, so `--frames` gets every
frame). `watch` also accepts a human action as the thing to record.

What it is and is not:

- It is real browser input (mouse, keyboard, wheel) with human timing, so the page's own handlers run as they
  would for a person. On phones (`--device mobile`), scrolling by finger is `swipe`; `human scroll` uses the wheel.
- A target that is off screen is brought into view first, in one jump. Use `human scroll to N` before it if the
  way there matters.
- It is not a disguise. It does not try to pass a site's bot checks, and should not be used to.
- Plans are random within human ranges, so two runs differ slightly, as two people would.

## Motion

Some things exist only while they move: entrance animations, hover and menu transitions, carousels, loops,
flicker, sections blanking out, headers jittering, images popping in late, the page snapping back mid-scroll.
Still screenshots can't show these, and an animated GIF reaches an AI as a single frame. So the bridge turns
motion into two things an AI can read: **a few well-chosen stills with timestamps**, and **the animations'
actual settings, read from the browser**.

### `watch`: motion without scrolling

```bash
python3 bridge.py session do watch load 4s          # a first visit, from a blank tab: what loads and moves, when
python3 bridge.py session do watch hover 7          # what hovering element 7 does
python3 bridge.py session do watch tap "Menu" 2s    # a menu opening (text targets work too)
python3 bridge.py session do watch 5s               # the page holding still: carousels, loops, delayed popups
python3 bridge.py session do watch hover 7 slowmo=0.1   # 10x slower, for fast transitions
python3 bridge.py session do "watch load 3s" "watch load 3s reduced=1"   # with and without reduced motion, one round trip
```

Each result has:
- **`filmstrip.jpg`, the image to look at.** It keeps only the frames where the picture changed: the first, where
  motion starts and ends, the biggest change, and the rest spread over the moments when something changed (still
  stretches get none). The filmstrip is cropped to the area that moved (the first cell shows where that is on the
  screen), and each frame is captioned with its time. `t = 0` is the action, the navigation start, or the start
  of the recording.
- **The animations the browser reported**, printed and in `watch.json`: type (CSS animation, CSS transition, Web
  Animation), element and its text, properties with their keyframe values (`transform translateY(24px) -> none;
  opacity 0 -> 1`), duration, delay, easing, repeats, direction, and when each one started. These are exact,
  not inferred from pictures.
- **How much of the visible change those animations explain**: "92% on elements in the animation list, 0% in
  video/canvas/iframes, 8% elsewhere". Motion made by scripts (GSAP, Lottie, Framer, Webflow interactions,
  canvas, WebGL, video) isn't in the browser's animation list, so when much of the change is "elsewhere" or in
  media, the frames are the evidence. Detected libraries, videos, and canvases are listed.
- For `load`: first and largest contentful paint, load event, layout shifts with the elements that moved.

Options (`key=value`):

| Option | Meaning |
|---|---|
| `3s`, `800ms`, `ms=3000` | How much of the page's time to cover (default 3 s, max 20 s of real time). |
| `load` / `fresh=1` | Record a first visit: blank tab, then the page loading, with the HTTP cache cleared (Chromium; cookies kept). |
| `slowmo=0.1` | Slow every CSS and Web Animation (0.02-1). Captions show real time and the matching normal-speed time. Script-driven motion runs at normal speed. |
| `reduced=1` | Emulate `prefers-reduced-motion: reduce` for this recording. Compare with a normal recording to check the reduced-motion version. |
| `network=4g\|3g`, `cpu=4` | Throttle network and CPU for this recording (Chromium), so loading looks like it does on a phone, not a datacenter. `4g` is Lighthouse's mobile setting (150 ms, 1.6 Mbps). |
| `max=12` | How many frames go on the filmstrip (4-24). |
| `crop=0` | Show whole frames instead of cropping to what moved. |

Add `--frames` to download the picked frames at full size. `python3 perceive.py motion <folder> --gif motion.gif`
makes a GIF of them for a person to watch.

**Gotcha: other actions' screenshots don't show animations in progress.** To keep stills stable, screenshots
finish running CSS animations instantly and restart loops. To see an animation, record what starts it: `watch
load` for entrance animations, `watch hover N` for hover effects, `watch tap N` for menus.

### `livescroll`: motion while scrolling

```bash
python3 bridge.py session do livescroll bottom fresh=1 --frames      # first-visit scroll, top to bottom
python3 perceive.py motion bridge-sessions/<id>/<seq> --gif scroll.gif
```

- **`fresh=1`** reloads the page without the tool's lazy-load pre-scroll first. Use it when hunting
  motion bugs: many effects (reveal animations, one-time banners, sticky headers activating) fire only on
  the first scroll, and the pre-scroll would otherwise use them up before recording. To keep a whole
  session first-visit-faithful, start it with `--no-prescroll`.
- **`mode`**: `touch` (default on phones: repeated finger flicks with momentum) or `wheel` (steady mouse
  wheel; also the WebKit/Firefox path). Momentum flicks can override a page's own scroll scripts, so if a
  scroll-related bug is suspected, try both.
- **Reading results**: `motion.json` has frame timing (rAF intervals; ~16.7ms = 60fps), layout shifts
  with the elements that moved, scroll reversals (position going backward while scrolling forward), and
  long tasks, all on one clock (ms since the recording started). `frames.streamed` vs `frames.pageFrames`
  shows how many of the page's frames the stream caught. `perceive.py motion` compares consecutive frames
  after cancelling the scroll movement, so what's left is content changing on its own; it lists spikes and
  blank frames with the frame files to view.
- **Verify by looking**: open each flagged frame next to the one before it. Reveal animations are
  expected change; flicker, blanking, and pop-in at odd moments are bugs.

**Limits:** Chromium streams frames as it paints them (it can skip some under load; the counts say how many);
WebKit and Firefox take screenshots in a loop instead (roughly 10 per second, and none while a page is busy
loading; the result says which stretch is missing), and have no layout-shift data or throttling. Animation
data works in all three. Chromium's scroll anchoring hides some content jumps from users (and from the
metrics); Safari has historically handled scroll anchoring differently, so a jump that's invisible in
Chromium may still affect iPhone users. Headless frame timing is indicative, not a device benchmark. Canvas
and WebGL effects can be judged only from frames.

**Videos:** Playwright's Chromium can't play H.264/AAC (MP4) video, which most sites use, so a hero video can
sit on its poster image. `watch` says so when it happens. To watch videos, start the session with
`--browser chrome` (Google Chrome, preinstalled on GitHub's runners: same tools as Chromium, plus the codecs)
or `--browser webkit`.

## Only what changed

A step that asked for nothing in particular (`tap`, `type`, `press`, `wait`...) is answered with a picture of
**only the part of the window that changed** since the last picture: `changed.jpg`, with `screen.box` saying where
it sits (`x, y, width, height`) and since which step. If the window looks the same, no picture is sent and the
result says so. If more than half of it changed (a scroll, a new page), the whole window comes back as `shot.jpg`
as before. `observe` always gives the whole window (and its numbered map); `full=1` on any step, or
`session start --whole-window` for the whole session, does too.

Text smoothing and compression noise do not count as change: a part counts when a few pixels in a small cell
differ strongly, or the whole cell differs on average (`engine/imagediff.mjs`).

## Private sessions

Add `--private` to `session start` and nothing about the session is public: it travels through a relay, sealed,
instead of through branches, and each step takes one to three seconds instead of five to eight. It needs the relay set up once
(`docs/relay.md`). Without `--private` a session uses the relay when it can and the public channel otherwise;
every result's conditions line ends with the channel it came through.

## Where GitHub's API won't write branches (AI sandboxes)

The client writes a session's command branch (`bs-<id>-cmd`) through GitHub's API. Some sandboxes let the
API be read and workflows be started, but refuse branch writes ("Write access to this GitHub API path is not
permitted through this proxy"). The client then makes the same commits with `git` and pushes them, and says
so once: `GitHub's API would not write the session's branch from here; using git push instead.` Nothing else
changes. It pushes through the checkout it is run from if that is a clone of the repo, otherwise straight to
`https://github.com/OWNER/REPO.git`; the token is passed in the environment, never on a command line.
`BRIDGE_BRANCH_WRITES=git` (or `api`) skips the first attempt; `BRIDGE_GIT_REMOTE` names another address.

If the sandbox may not delete branches either, `session end --cleanup` asks the repo's `maintenance`
workflow to delete that session's two branches. Measured from such a sandbox: a push takes about 2 seconds,
and a round trip is the same 4-7 seconds as through the API.

## Rules that protect what is published

- `evaluate`, `render` and `inject` with `css` or `html` are refused once a secret has been typed in the
  session, and a session that has run one of them will not type a secret (see [windows.md](windows.md),
  "Signing in").
- `goto` takes a web address, not `javascript:` and not one of the browser's own pages.
- A session's `file` is a web address or a file the client sent with it; never a path on the machine that
  runs the browser.
- No page is opened from a file of that machine (`file:///...`), in a session or a batch job: only from the
  files sent with the session. If a page takes itself to one (a link, a redirect, a frame), the step fails,
  returns nothing from it, and the window is put on an empty page.

## Several actions per round trip

Each round trip costs about 5-6 seconds, so when you already know the next steps, send them together:
`session do "tap 3" "swipe up" "zoom 8"` (or `session do tap 3 ; swipe up ; zoom 8`). They run in order and
each returns its own result and screenshot. The batch stops at the first failure (later steps usually
depend on earlier ones); with `--json`, add `"continueOnError": true` to change that. Element numbers in a
batch refer to the map from the last `observe`, so observe again before batching after the page changes.

## Brief

`session start` requires `--brief FILE` (see docs/expert-brief.md) or `--no-brief "reason"`. The brief is
kept on the session's results branch next to the screenshots, so the criteria and the evidence stay together.

## Tips

- A selector that fits several things: a finger goes to the first one that can be seen (a page often keeps a
  hidden copy earlier in its source: a closed menu, a folded section).
- Words (`tap "Share"`) mean what a person would mean by them, and a finger touches whatever is on top:
  - Of several things that carry the words, the one a finger can reach: first one on the screen, and of those
    one that reads just the words before one that only holds them ("Share" before "Shared with you"); then an
    icon button or picture on the screen that carries them only as its name (`aria-label`, `title`, `alt`, a
    field's hint); then the same further up or down the page, which is scrolled to.
  - A target whose middle is covered (a badge over a wide button) is touched where it is free. This holds for
    numbers and selectors too.
  - Words that are on the page but that nothing shows are **not acted on**: behind something painted (a round
    "+" button over a closed menu's words, a sheet, a page dimmed behind a dialog) or fully transparent. The step
    fails and says what is in front, with its number when observe has numbered it: `"Share" is on the page, but
    button "Add" (element 4) is in front of it, so a finger cannot reach it: nothing was done. If that is what
    opens it, tap that (tap 4); if it is in the way, close it first.` Before this, the
    tap went to whatever was on top.
  - Words that show through something that paints nothing there (a link stretched over its whole card) are
    tapped, and the result says where the tap went.
  - Every tap, click and long press says what it touched: `tapped: button "Share" (element 7)`, or `tapped: link
    "Blue kettle", which lies over the words "Only two left" (they show through it)`. A number from observe that
    something covers (`[covered]` in the list) is tapped as before, and the line says what it landed on.
  - An icon button that keeps its words for screen readers under its icon (one pixel in size, or transparent) is
    tapped by those words. Words in a part of the page that is folded away, or that stay outside the window after
    scrolling, are refused in words; a tap at a place outside the window says `tapped: nothing`.
  - Limits: "in front" is judged at seven places of the target (its middle, the middle of its first line, and
    five across the part inside the window), so something small over another spot is not noticed. Whether what
    is in front paints anything is read from its colours, pictures and own words; a layer drawn only by a shadow
    or a border counts as see-through. Words inside a frame are not found by words (use the place).
- `type` into something that is no field is refused in words that say what the thing is (`Element 3 is not a text
  field (it is a link "Article")`): take a field's number from `observe`, or tap what opens the field first.
- A step that takes 8 seconds or longer says where the time went (`this step took 31 s: the step itself: 1.8 s; the
  picture: 29.0 s`), so that a slow page can be told from a slow tool.
- What a start waits for: GitHub hands out a machine, the engine and its browser are installed, the page opens.
  On Linux the browser and its system packages (fonts above all) come from the repository's Actions cache, so a
  start asks Ubuntu's package mirror for nothing; that mirror was once so slow for one machine that a start took
  17 minutes and the session was dead when its machine arrived. Only the first start on a new runner image (GitHub
  renews them about weekly) fetches the packages from the mirror, and keeps them for the starts after it. The
  weekly self-check says which of the two its machine did and how long it took (`install`). A start still takes
  minutes when GitHub has no machine free (other runs queued at the same time).
- The element map is a snapshot: after the page changes (menu opens, navigation), `observe` again
  before using numbers. A stale number fails immediately with that instruction.
- For design judgment, pair what you see with `perceive.py analyze <shot>` and zoom crops.
- For before/after proposals: `observe` (before) -> `inject` -> screenshot (after) -> `perceive.py compare`.
- Use batch captures (`run`) for broad coverage across many pages/devices; sessions for exploring and
  iterating on specific parts.
