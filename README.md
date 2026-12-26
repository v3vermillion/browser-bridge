# browser-bridge

**Give any AI assistant real eyes and hands on live websites, from any chat, for free.**

Most AI chats can talk about a website but can't actually see one. browser-bridge changes that. The AI opens
your site in a real browser, taps, types and scrolls like a person, watches what happens frame by frame, measures
what it sees, and comes back with screenshots and evidence instead of guesses.

- **Works where you already are:** a regular AI chat, even on a phone. No local install, no browser extension.
- **Free:** runs on GitHub Actions, free for public repositories and within GitHub Free's included minutes
  for private ones. No subscriptions or paid device clouds.
- **Sees like a person, measures like an engineer:** real Chromium, Safari's engine (WebKit) and Firefox; phone,
  tablet and desktop sizes; millisecond filmstrips; contrast, layout-shift and accessibility measurements.
- **Judges like an expert team:** every review starts from a written brief with the right expert panel and
  criteria, and every finding cites what was seen.
- **Safe by default:** form submissions are blocked, so it can test sign-up and checkout flows without
  sending anything.

It is a small, self-hosted toolkit (a few GitHub workflows, a Node capture engine and two Python scripts),
not a hosted service. It works anywhere an AI can run Python and reach GitHub's API, and through a single
link (the `see` worker) in chats that can only open links.

## What people use it for

| Use | What the AI does |
|---|---|
| **Pre-launch QA** | Walks through an app the way a volunteer or customer would, checks every total and message, and records each interaction to catch flicker, jumps and double-click mistakes. |
| **Design and accessibility reviews** | Measures every text color's contrast, tap-target sizes and layout, then critiques against named standards (WCAG, platform guidelines) instead of taste alone. |
| **Previewing a fix before anyone codes it** | Injects the proposed change into the real page and returns a before/after image for the owner to approve. |
| **Motion and timing bugs** | Films page loads, menus, hovers and keyboard focus frame by frame, with timestamps, so "it glitches for a second" becomes something you can see and fix. |
| **Checking another AI's or developer's work** | Opens the live result and verifies claims against what the page actually does. |

## Example results

From early use on real projects (December 2026):

- **Design review, iPhone view:** measured every text color (all passed WCAG AA, lowest 4.74:1) and found that a
  "this price is out of date" notice looked like ordinary information. A previewed amber warning, shown on the
  live page, made the case in one picture.
- **Pre-launch test of a totals app:** built donations by keyboard and mouse and checked the running
  total at every step, filming each keystroke, add, remove and undo. It found no flicker or jumps, confirmed that
  hurried double-clicks couldn't add or remove the wrong item, and surfaced two small polish issues that were
  fixed before launch.
- **Keyboard timing:** timed a search box's focus highlight to the millisecond (about 90-170 ms) and showed
  exactly where emulation stops being a real phone. That finding started the iPhone Simulator mode below.

## Roadmap: closing the gap to "exactly what a person sees"

The goal is any device a person might use. Each gap between emulation and the real thing gets a free route:

| Capability | Route | Status |
|---|---|---|
| Phone, tablet and desktop web (Chromium, WebKit, Firefox) | Linux runners | Working |
| One-link access for chats without a code sandbox | `see` Cloudflare Worker | Working |
| **Real iPhone Safari**: on-screen keyboard, address bar, notch, menus, the phone's own questions | `session start URL --os ios` opens a live session on Apple's simulated iPhone (GitHub's Macs, free): the same steps as every other session with a finger on the screen, each picture the phone's whole screen, files in and out (`docs/iphone.md`). `bridge.py ios` is the batch run, which also records the keyboard opening (`docs/ios.md`) | Working on iOS 26 and 18. The simulator has no camera, and its speed says nothing about a phone |
| **Real Safari on a Mac**: its layout, fonts, form fields, scroll bars, dark mode | `session start URL --os mac` opens a live session in the Safari of one of GitHub's Macs (free): the same steps as every other session with a mouse, a wheel and keys (`docs/mac.md`) | Working on macOS 26 and 15. No Retina screen, and Safari's own permission questions cannot be answered |
| **Real Firefox on Windows** | `--os windows --browser firefox`, or `--browsers edge,firefox` in a batch run (`docs/windows.md`) | Working on both Windows generations |
| Real Microsoft Edge on Windows: Windows scrollbars and fonts, display scale (125%, 150%), contrast themes, browser zoom, apps opened from a file, printing | GitHub's Windows runners (`docs/windows.md`) | Working: `--os windows`. What it can and can't reproduce, with a screenshot for each claim, is in `docs/windows.md` |
| **Real Android and Chrome**: Android's own keyboard, back button, questions, menus, camera and settings | `session start URL --os android` opens a live session on Android 17 in Google's emulator (GitHub's Linux machines, free): the same steps as every other session with a finger on the screen, each picture the whole phone. A page can film with the phone's camera (`camera barcode 4006381333931`), Android's own questions are answered (`answer "Allow"`), `back` is the real button. `run --os android --devices phone,small,tablet` is the batch run. What the emulator cannot show is listed in [docs/android.md](docs/android.md) | Working |

---

## Why it exists

Ask an AI in a typical chat to "look at this website and tell me what a top design team would change,"
and it hits a series of walls:

- **Its sandbox usually can't reach the website** (network allowlists).
- **Scraping tools can take screenshots, but return links the AI can't open.**
- **Text-based browser agents describe pages in words, and can describe things that aren't there.** In the
  audit that led to this project, one such tool got 16 of 32 checkable claims about a site wrong, several
  of them invented details.
- **Even with a screenshot, feedback tends to be generic:** "add more whitespace," not what an accessibility
  specialist, a brand designer, and a fundraising lead would each actually say about *this* site.

browser-bridge routes around the first three through GitHub, which these sandboxes can typically reach,
and addresses the fourth with a working method (the expert brief) built into how the AI is told to operate.

## What it does

| | |
|---|---|
| **Quick look** | One screenshot plus page text and metadata. Measured: ~75 seconds end to end. |
| **Batch capture** | Many pages × desktop/tablet/phone × Chromium/WebKit (Safari engine)/Firefox in one run: full pages, readable tiles, and measurements (headings, SEO tags, structured data, links, image sharpness and alt text, rendered fonts/colors/sizes, form label wiring, axe-core accessibility scan, accessibility tree, optional link checks and Lighthouse). Any number of runs can be dispatched at once: they run side by side (GitHub starts up to 20 at a time on the free plan and queues the rest), each adds its own folder to the results branch, and a run GitHub cancels is said so in plain words (and queued again if it never started). |
| **Live session** | A browser stays open and the AI acts in it: tap, swipe (real touch events in Chromium), scroll, type, hover, zoom, inspect an element's exact typography/contrast/tap-target size, watch motion (page loads, hover effects, menus opening, carousels: a filmstrip of the frames that changed, plus each animation's real settings read from the browser, with optional slow motion and reduced-motion emulation), record a live scroll (frames plus motion metrics: dropped frames, elements jumping, scroll snapping back) to catch bugs that only exist in motion, and inject CSS or HTML to preview proposed changes on the real page. Each response includes a screenshot and a numbered map of what's tappable on screen. Measured: ~70 s to start, ~5-6 s per round trip; several actions can share one round trip. |
| **Perception** | `perceive.py` measures on the pixels what people describe in words ("bland," "doesn't blend," "cluttered"): palette, hue relationships, colorfulness (Hasler & Süsstrunk 2003 scale), tonal range, abrupt section seams vs smooth fades, visual density. Also builds before/after composites. |
| **Expert brief** | Before critiquing, the AI captures the user's direction, profiles the site's genre, assembles the expert panel that genre calls for, gathers current standards, research, and live exemplars, and writes criteria. Every finding must cite a criterion, a source, and what was seen; anything else is labeled opinion. Every run requires `--brief FILE` or an explicit `--no-brief "reason"`. |
| **Windows + Edge** | Add `--os windows` to a session or batch run and the page is shown in the real Microsoft Edge, in a real window on a real Windows desktop: the scrollbar that takes up space, Windows fonts, the display scale laptops use (125%, 150%) set in Windows itself, contrast themes and dark mode, Edge's own zoom, a page opened from a file like a desktop shortcut, and the pages Edge would print. Every result is stamped with the exact conditions it was taken under (Windows and Edge versions, window size, scale, scrollbar width, contrast) and whether each was real or emulated. A session is usually ready in under a minute and closes itself when idle. See `docs/windows.md`. |
| **Private sessions** | `session start --private`: the session's address, commands, results and pictures go through a small relay on your own Cloudflare account (free plan), sealed end to end, instead of through the public repository. Nothing about the session is in the repo, its branches, the Actions tab or the run log, and a step takes one to three seconds instead of five to eight (measured; `docs/relay.md`). |
| **Private sessions from an AI chat** | The relay key never goes into a chat. `session start --private` with no relay key set agrees a key for that one session with the machine (X25519; only public halves are ever sent) and gets a pass the relay takes for that session alone, while its machine is there. Same speed as any private session. | [docs/relay.md](docs/relay.md) |
| **Before / after** | `compare --before A --after B`: the same pages, sizes and conditions on two versions (two addresses, two files or folders, or two commits) and exactly what changed between them: a numbered list in words (added, removed, changed with the old and the new value, looks different, moved) and the same numbers framed on both pictures, with a close-up of each. Text smoothing does not count, and what the page changes by itself between two loads is listed apart. Linux browsers and real Edge on Windows (`docs/compare.md`). |
| **Files in and out** | Whatever a page downloads during a session step (a backup, a PDF, an export) comes back with that step, described by name, size, what its bytes are and a checksum; `download` clicks and waits for the file, `save` returns a file the browser shows in its own viewer. `upload` puts a file from your computer (or a web address) into a file field, the chooser a button opens, or an area files are dropped on. A signed-in session with public results gets a download's description, not its content; a private session gets the file. Works in every session browser and in real Edge. See [docs/files.md](docs/files.md). |
| **A camera for pages that ask for one** | `session start --camera FILE` (a picture or short video) or `--camera barcode 4006381333931` (made on the spot), and the step `camera ...` to change what it shows at any moment, also while the page is filming: blurred, dim, with glare, tilted, on a curved can, damaged, moving, far away, two at once. `camera deny`, `ask`, `none` and `busy` give the page what it gets when a person says no, has not answered yet, has no camera, or has it open elsewhere. A stand-in made in the page, the same in every browser and real Edge, and every result says so. See [docs/camera.md](docs/camera.md). |
| **Conditions changed mid-session** | `network offline\|slow\|3g\|4g\|online`, `orientation portrait\|landscape`, `colors dark\|light`, `motion reduced\|normal`, `cpu 4`, `textsize 150` as steps at any point of a session: the connection drops and comes back, the phone is turned, evening comes, the phone is an old one, its owner reads with larger text. Each stays until changed back and is said in the conditions stamp of every result from then on. Also life interrupting: `background 10` (the app away and back), `storage clear` (the browser removed the site's data, as Safari does after seven days), `storage full`. | [docs/conditions-live.md](docs/conditions-live.md) |
| **The on-screen keyboard at phone sizes** | While a text field is in use on a phone or tablet device, the space the keyboard takes is drawn in every picture (a stand-in), the result names the keyboard that field brings up (letters, email, number pad, an iPhone's numbers page for `type="number"`...) with its return key, capitals and autocorrect, the layout check lists what is fixed behind it, and a tap on something behind it says what a person had to do first (scroll, drag the view, or close the keyboard). `keyboard hide` closes it. | [docs/keyboard.md](docs/keyboard.md) |
| **Gestures, and what back does** | `longpress`, `pinch out\|in`, `pull`, `drag A to B`, `back` and `edgeswipe` send real touches (Chromium, phone devices) and say in words what the phone would then show: the context menu an Android page gets and an iPhone page does not, a zoom the page's viewport forbids (Android obeys, Safari ignores), a pull that refreshes twice or not at all, and whether back closed the open dialog or sheet, lost the page, or left the site. See [docs/gestures.md](docs/gestures.md). |
| **The phone's own prompts** | On a phone device a page's request for the location, for notifications or for the share sheet is held open as a phone holds it, drawn in the picture, and answered by the session (`location allow\|deny\|LAT,LON`, `notifications allow\|deny`, `share done\|cancel`). Results say when the page asked (on load, or after a tap), that a refused page is not asked twice, what a notification said, what was shared, and how the phone vibrated; an iPhone device has no notifications in a tab and no vibration, as in Safari. See [docs/prompts.md](docs/prompts.md). |
| **Several tabs, and the clock** | A tab the page opens (a link with `target="_blank"`, a sign-in window) comes to the front as it does for a person, and the result says which tab is in front and which are behind; a pop-up opened without a tap is closed and reported as what a browser blocks. `tabs`, `tab 2`, `tab new`, `tab close` do what a person does with tabs, which share the session's cookies and storage (sign out in one, see what the other does). `clock set 23:59`, `clock forward 20m`, `clock sleep 8h`, `clock midnight` and `clock zone Asia/Tokyo` move the time the page lives in: an idle sign-out fires, cookies that ran out are gone, the date turns, the computer wakes up. The stamp says how far the page's clock is from the real one. See [docs/tabs.md](docs/tabs.md) and [docs/clock.md](docs/clock.md). |
| **One page on several devices, side by side** | `matrix` opens the session's page on a small iPhone, a large one, an Android phone and a tablet (or the devices you name), returns one picture with all of them at their true sizes and the layout check for each, and says what differs: wider than the screen only on the small one, a tap target too small only on the phones. With it comes what an older iPhone lacks: an older iOS cannot be run on these machines, so `compat ios=15` reads the page's style sheets and markup and lists the features Safari on that iOS does not have (`:has()`, container queries, `<dialog>`, `popover`…), each with the iOS it came in. See [docs/matrix.md](docs/matrix.md). |
| **A page as an installed web app** | `session start URL --installed`: Chromium's own installer puts the page into the session's profile and opens it in its own app window: no browser bars, the phone's whole screen, `display-mode: standalone`, started at the manifest's `start_url`, told the safe areas. The first result says what the manifest and Chrome's install rules say. `app update` looks for a new version after a deploy (the page's "Update now" then shows and can be tapped); `app relaunch` closes and reopens the app. | [docs/installed.md](docs/installed.md) |
| **Nothing missed between steps** | A live session watches the page the whole time, also while it waits for your next command, and tells with the next result what came and went: a toast ("Added. Undo") and how long it stayed, a spinner, a text shown only in between ("Saving…"), a wrong first number, a layout that jumped and what pushed it, each with its place and a picture taken at that moment. On by default in every browser and in real Edge; no pictures between steps once a secret is in use. See [docs/between.md](docs/between.md). |
| **Layout check, tour, zoom, until** | Every picture a step returns comes with what a person would notice at a glance, in words: a page with no phone layout, anything wider than the screen, text cut off or overlapping, tap targets under 44 px, text under 12 px, low contrast, each with the element and where it is. `tour` returns every screenful of a page in one step, `zoom X Y W H` a spot at the device's full pixel density, and `tap 5 until "Added"` waits for the expected change instead of a fixed time and says so when it does not come. On by default, a few milliseconds a look. See [docs/layout.md](docs/layout.md). |
| **Page health** | With `--health`, every result carries what a person with the developer tools open would notice: console and script errors, failed requests and HTTP errors since the previous step (in every window), how a new page loaded (first byte, DOM ready, load, first and largest paint, requests, bytes), and an accessibility scan of it (axe-core: WCAG 2.0-2.2 A and AA), worst rule first, in one line and in `health.json`. `health` scans the page again as it is now. Off unless asked for; in a signed-in session with public results it gives numbers and places, not the page's text. Sessions and batch runs, every browser and real Edge. See [docs/health.md](docs/health.md). |
| **At a person's pace** | `session do human hover 3`, `human type 4 …`, `human drag 5 to 9`, `human scroll 1800`: one command states the intent and the machine carries it out with the timing of a hand (a pointer that travels, keys with a rhythm, scrolling in strokes), so hover menus, live validation, drag and drop and load-on-scroll behave as they do for a person. `clip=1` returns a filmstrip of what moved. |
| **Safe by default** | Form submissions and other write requests are blocked and logged, so forms can be tested without sending anything to the site owner. |

```
AI's code sandbox                                   GitHub Actions
  bridge.py run / session  --(GitHub API)-->   real browser (Playwright)
        ^                                           |
        |                                screenshots + measurements
        +-----(GitHub API: fetch only what's needed)--+   (results / session branches)
```

## Measured performance

From the first live tests on GitHub-hosted runners (October 2026; one site, small sample, so treat as indicative):

| Operation | Time |
|---|---|
| Quick look (dispatch -> screenshot downloaded) | 75 s |
| Live session start (phone emulation, first screen + element map) | 70 s |
| Live session round trip, one action | 5-6.4 s |
| Live session round trip, two actions batched | 5.0 s |
| The same through the private relay (December 2026, Linux and Windows; `docs/relay.md`, "Measured") | 0.7-2.9 s per step; start 36-45 s, or 9-17 s with a machine warmed ahead |

Browser installs are cached between runs, so later starts may be faster; Safari-engine and Firefox runs
install extra browsers and take longer.

## When to use it, and when not to

**Good fit:**
- You're working in a regular AI chat (including on a phone) and need the AI to genuinely see and use a site.
- Design, UX, content, and accessibility reviews where evidence matters: claims tied to screenshots and measurements.
- Iterating on a redesign: preview changes on the real page, compare before/after, keep the evidence in git.

**Better alternatives exist when:**
- You're in Claude Code or Claude Desktop with a local browser tool (e.g. Playwright MCP) or Claude in Chrome:
  those are interactive in real time with no round trip. browser-bridge is for when those aren't available.
- You only need page text: a normal web fetch or scraping tool is faster.
- You need logged-in areas, physical-device hardware (camera, Face ID), or real visitor analytics: out of scope.

**Terms:** GitHub's Actions terms permit using Actions to develop and test your own applications, which is
this tool's natural use (your site, its references, its redesign). Don't run it as a bulk scraping service
or offer it as a commercial service built on Actions.

## Requirements

- A GitHub account and a repository containing these files (private recommended: results are stored in it).
- An AI assistant that can **run Python and reach `api.github.com`** from its sandbox (and ideally
  `raw.githubusercontent.com` or `github.com` to download the client). If the AI's environment has a
  network allowlist, these domains must be on it.
  Live sessions also work where a sandbox's proxy refuses branch writes through GitHub's API: the client
  then pushes with `git` (docs/sessions.md).
- A fine-grained GitHub token for that repo (below).

## Setup (about 10 minutes, once)

1. **Put these files in a repo you own**: copy, fork, or upload them. Keep it private unless you're sure
   you want captured screenshots public.
2. **Allow Actions**: repo Settings -> Actions -> General. If a run's "Publish results" step fails with a
   permission error, set "Workflow permissions" to "Read and write" on that page.
3. **Create a fine-grained token** at https://github.com/settings/personal-access-tokens:
   - Repository access: only this repo.
   - Permissions: **Actions: Read and write** and **Contents: Read and write**. Add **Workflows: Read and
     write** only if you want an AI to update the repo's own code.
   - A short expiry. Tokens can be edited later without changing their value.
4. **Check it** (from any terminal, or let the AI do it):
   ```bash
   export GH_TOKEN=...  BRIDGE_REPO=you/browser-bridge
   python3 client/bridge.py check
   python3 client/bridge.py run --url https://example.org --preset glance --no-brief "setup test"
   ```

## Using it in a chat

**Easiest: one link, no setup in the chat.** Deploy the small Cloudflare Worker in `worker/` once (see
`worker/README.md`). Then paste a link like this into any AI chat that can open links:

> Open this and follow it to the results, then tell me how the page loads and animates:
> `https://see.<you>.workers.dev/<key>/https://www.apple.com/airpods-pro/`

The link starts a live session on GitHub Actions and answers at once. Its pages link to each next check while
the browser works, and then to the results: readable text (animation settings, load timings, layout shifts)
plus filmstrip and screenshot images the AI can open. Follow-up actions (hover, tap, inspect, watch longer) are
links too. No token, Python, or downloads are needed in the chat.

**Full control: the Python client.** Start the conversation with something like:

> I have a browser-bridge repo at `OWNER/REPO`. Read its `AGENTS.md` first (via the GitHub API or
> raw.githubusercontent.com), then use `client/bridge.py`. For any critique, follow `docs/expert-brief.md`.
> My token: `...`. Task: ...

The AI should then download the client, run `check`, decide how much to capture, write a brief when the
task is evaluative, look, measure, and report findings tied to evidence, including before/after images
for proposed changes.

**From a phone:** [docs/guide.md](docs/guide.md) has every command on one page in short lines, for you or for a
chat (`python3 client/bridge.py guide` prints it). Every command written there is tested against the client on
each change, and the weekly self-check carries out each of its steps on a public page.

## Safety and privacy

- **Tokens**: anything pasted into a chat stays in that chat's history. Limit the token to this repo, keep
  the expiry short, and revoke it when you're done.
- **Job inputs and session settings are visible** in the repo's Actions tab. Never put secrets in them.
- **Write requests are blocked by default.** Turning that off makes form submissions real.
- **Everything a session or run writes is readable by anyone who can read the repo** (commands, results,
  screenshots; everyone, if the repo is public). Plain text typed into a page is therefore public, and the
  tool refuses to type plain text into password fields at all.
- **Unless the session is private.** With the private relay set up (`docs/relay.md`), `session start --private`
  sends a session's address, commands, results and pictures through a relay on your own Cloudflare account,
  sealed end to end: nothing about it is in the repository, its branches, the Actions tab or the run's log, and
  a step takes one to three seconds instead of five to eight. Every result says which channel it came through.
  Batch runs, real iPhone sessions and `see` links are not covered yet.
- **Signing in**, for sites behind a password: the name and password are stored in a repository secret and a
  session signs in by name (`session do signin SHOP`). The values never appear in commands, results, logs,
  screenshots or recordings; a sign-in can be kept between sessions, encrypted, and deleted on request. How it
  works and how it was proved: `docs/signin.md`.
- Be a considerate visitor: reviews, not load testing or mass scraping.

## Costs

- Private repos use GitHub Actions minutes (GitHub Free includes 2,000/month): roughly 1-5 minutes per
  batch run; a live session uses minutes while open (it auto-closes when idle, 60 minutes max).
  Public repos: Actions minutes are free.
- Storage: results older than 30 days are pruned automatically (repo variable `BRIDGE_KEEP_DAYS`). The
  **maintenance** workflow can wipe results (`reset-results`) or delete leftover session branches
  (`clean-sessions`).

## Limitations

- Phone captures emulate devices (size, touch, user agent): close to, not identical with, real hardware.
  Real touch swipes work in Chromium; WebKit and Firefox approximate swipes with scrolling (Firefox with the
  wheel; WebKit at a phone's size takes no wheel from the tool either, so the page or the list under the finger is
  moved by script, and the result says so).
- Live sessions are fast, not instant: seconds per round trip, not milliseconds.
- Motion recording is richest in Chromium (a frame stream, layout-shift data, slow motion for every animation,
  throttling); WebKit/Firefox capture fewer frames and no layout-shift data. Animation data (what animates,
  how, for how long) works in all three, but script-driven motion (GSAP, canvas, WebGL, video) can be judged
  only from frames. Headless frame timing is indicative, not a device benchmark.
- Styles can change with scroll position, hover, and "current section" states; inspections include a
  same-moment image of the element so values and pictures match.
- Windows runs on GitHub's Windows Server machines: the same Edge and Firefox, scrollbars and Windows fonts as a
  home PC, but no graphics card, no touch screen, a fresh profile, and screens up to 1920x1080.
  `docs/windows.md` lists what is real, what is approximated and what can't be shown.
- Some sites block datacenter traffic or show CAPTCHAs to automated browsers.
- Very tall full-page screenshots are scaled down when viewed; tiles, zoom, and element captures keep detail.
- The expert brief raises the floor and consistency of feedback; it doesn't replace human taste or user
  research. Automated checks (axe, Lighthouse, perceive.py) are evidence, not verdicts.

## Repo layout

```
AGENTS.md / CLAUDE.md            operating guide for AI assistants (start here if you're an AI)
docs/expert-brief.md             the expert layer: panel, references, rubric, evidence contract
docs/sessions.md                 live session actions
docs/job-spec.md                 batch job options, step actions, output files
docs/iphone.md                   a live session on real iPhone Safari: what is real, what Apple's simulator cannot show, start time, with proof
docs/android.md                  real Android and Chrome, live and in batch runs: what is real, what the emulator cannot show, start time, with proof
docs/mac.md                      a live session in real Safari on a Mac: what is real, what is missing, what stops a page from sending there
docs/ios.md                      the batch run on real iPhone Safari, with the keyboard opening recorded
docs/signin.md                   signing in with values kept in GitHub secrets, and the proof that nothing leaks
docs/windows.md                  Windows mode, Edge and Firefox: what it reproduces of a real Windows PC, with proof screenshots
docs/compare.md                  before/after: what changed between two versions, what counts and what does not, with proof
docs/files.md                    files in and out: downloads returned, files put into a page, what is never returned, with proof
docs/health.md                   page health with every result: errors, load time, accessibility scan; what it cannot say, with proof
docs/camera.md                   a camera for pages that ask for one: pictures, videos, made barcodes, the answers a person can give; what it cannot do, with proof
docs/conditions-live.md          conditions changed mid-session: the connection, the way the phone is held, colours, motion, a slow processor; what each cannot do
docs/keyboard.md                 the on-screen keyboard at phone sizes: the space it takes, which keyboard a field brings up, what it covers; what a stand-in cannot show
docs/gestures.md                 long press, pinch, pull to refresh, drag, and what back does with a dialog or sheet open; what stands in for the phone's own menus
docs/prompts.md                  location, notifications, the share sheet and vibration: held open until answered, drawn as a stand-in; what differs between iPhone and Android
docs/guide.md                    the commands on one page, short enough for a phone; every command in it is tested against the client
docs/tabs.md                     several tabs in one session: what comes to the front, pop-ups a browser blocks, what a tab behind is told
docs/clock.md                    the page's clock: set, jump ahead, sleep and wake, through midnight, time zone; what keeps the real time
docs/matrix.md                   one page on several devices side by side; what an older iPhone lacks, as a list and not a picture
docs/installed.md                a page opened as an installed web app: what is real (Chromium's own install), what is emulated, updates after a deploy, what cannot be shown
docs/between.md                  nothing missed between steps: what came and went, with a picture of each; what it cannot say, with proof
docs/layout.md                   the layout check with every look, tour, zoom by place, until; what it cannot say, with proof
engine/conditions.mjs            shared base for every mode: which devices exist, and the conditions stamp on each result
.github/workflows/weekly-check.yml  Monday self-check against a public page; opens an issue if something broke
docs/proposals/                  planned capabilities (live observation) and the original Windows/Edge proposal
android/                         the emulated Android phone: fetching and starting it, its camera
ios/                             the simulated iPhone: starting it, touches, reading the page, the live session, the batch run
mac/                             Safari on a Mac: its driver, the live session, what stops a page from sending, the Mac's settings
templates/                       brief and findings templates
playbooks/                       shared, reusable expert knowledge, written during audits
examples/                        ready-to-edit batch jobs
client/bridge.py                 dependency-free client: check, run, fetch, session, playbook
client/perceive.py               visual measurements and before/after composites (numpy, Pillow)
relay/                           the private relay: a Cloudflare Worker (free plan) and the same code as a local server (docs/relay.md)
worker/                          "see": browser-bridge behind one link, for chats with no code sandbox (Cloudflare Worker)
engine/capture.mjs               batch capture engine (Node, Playwright, axe-core)
engine/session.mjs               live session runner
engine/selftest.mjs              engine self-test against local pages with known motion (engine/test-pages/)
engine/plan.mjs                  browser install planning
engine/publish.mjs               adds a run's folder to the `results` branch (many runs at once take turns), prunes old ones
engine/compare.mjs               before/after: pairs the elements of two versions, lists the changes in words, marks the pictures
engine/compare-run.mjs           before/after jobs: takes both versions under the same conditions (any mode), serves files sent with the job
engine/files.mjs                 files in and out: catches downloads, describes and returns them, puts files into a page (sessions and batch runs)
engine/health.mjs                page health: errors in every window, the browser's record of a load, the accessibility scan (sessions and batch runs)
engine/camera.mjs                the camera stand-in: a stream that shows a picture, a video or a made barcode, and the answers to the browser's question
engine/live.mjs                  conditions changed mid-session (network, orientation, colors, motion, cpu), kept across page loads and devices
engine/keyboard.mjs              the on-screen keyboard stand-in for phone and tablet devices
engine/target.mjs                which thing a step means by its words, where a finger can reach it, and what a tap touched
engine/gestures.mjs              long press, pinch, pull, drag, and what back does
engine/prompts.mjs               the phone's own prompts (location, notifications, share sheet) and vibration
engine/tabs.mjs                  the tabs of a session, and the rule for pop-ups
engine/clock.mjs                 the page's clock and time zone
engine/matrix.mjs                one page on several devices in one step; which features an older iOS lacks
engine/installed.mjs             a page installed and opened as a web app (Chromium's PWA commands), its facts, update checks, relaunch
engine/barcode.mjs               EAN-13, UPC-A and EAN-8 barcodes as pictures
engine/between.mjs               watches a page between steps: what appeared and went, texts shown only in between, layout jumps
engine/layout.mjs                the layout check: what is cut off, overlapping, too wide, too small or too faint on a screen, in words
engine/addresses.mjs             which addresses may be opened: web addresses and files sent with a session, never the machine's own files
client/check_runs.py             dispatches several runs at once and confirms each finishes with its results
.github/actions/browser          the Linux browser and its system packages, from the cache when they are there (used by every workflow)
.github/workflows/capture.yml    batch runs -> `results` branch
.github/workflows/session.yml    live sessions -> `bs-<id>-cmd` / `bs-<id>-out` branches
.github/workflows/ios.yml        iPhone Simulator runs
.github/workflows/maintenance.yml  housekeeping
```

MIT licensed.
