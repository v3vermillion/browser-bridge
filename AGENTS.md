# browser-bridge: guide for AI agents

You're probably here because a user wants you to see, use, or professionally critique a live website, and
your own tools can't (sandboxes often block websites; screenshot links from scraping tools can't be
opened; text-only browser agents can describe things that aren't there). This repo gives you a real
browser through GitHub Actions, plus tools to judge what you see like an expert would.

It describes judgment, not a checklist. Adapt to what the user actually needs.

## What you get

**Seven ways to look** (pick the lightest that answers the question):

| Mode | Use it for | Speed |
|---|---|---|
| Quick look: `run --url URL --preset glance --no-brief "quick look"` | What a page says / roughly looks like | ~75 s measured |
| Batch capture: `run job.json --brief brief.md` | Broad coverage: many pages x devices x browsers, plus measurements | a few minutes, more with WebKit/Firefox/Lighthouse |
| Live session: `session start --brief brief.md` / `session do ...` | Exploring and interacting like a person: swipe, tap, open menus, zoom, inspect exact styles, watch animations (on load, on hover, on tap) and live scrolling, try design changes live | ~70 s to start, ~5-6 s per round trip (measured); batch several actions into one round trip |
| Real Android and Chrome: `session start URL --os android` (`--device small\|large\|tablet`), batch: `run --os android` | What only a real Android shows: its keyboard and what it hides, the back button with a sheet or dialog open, Chrome's menus and questions, the camera with Android's own question before it, dark mode and fewer animations as the phone's settings. About two minutes to start (docs/android.md) |
| Real iPhone Safari, live: `session start URL --os ios` (`--ios 18` for the older iOS, `--device small\|large\|tablet`) | What only real iOS shows: its keyboard (and what it hides), the folding address bar, notch/safe areas, menus, pickers, the phone's own questions (`answer "Allow"`). The same steps as other sessions; each picture is the whole screen. See docs/iphone.md | 3 to 6 minutes to start (iOS 18 sooner than the newest) |
| The same as one batch: `ios --url URL --keyboard SELECTOR` / `ios --url URL --steps steps.json` | A list of steps in one run, plus a video of the keyboard opening. See docs/ios.md | a few minutes (macOS runner + simulator boot) |
| Real Safari on a Mac: `session start URL --os mac` (`--mac 15` for the older macOS, `--device desktop\|macbook\|small\|1280x800`, `--dark`) | What only Safari on a Mac shows: its form fields, fonts, focus, scroll bars (`scrollbars always`), layout faults that no other browser has. The same steps as other sessions. No Retina screen. See docs/mac.md | about a minute to start, a second or two per step on the Mac |
| Real Microsoft Edge on Windows: add `--os windows` to `session start` or `run` (`--device desktop\|laptop\|laptop-150\|laptop-hd`, `--contrast`, `--dark`, `--zoom 125`, `--file app.html`) | What only a Windows PC shows (`--browser firefox`: the real Firefox there instead of Edge): the scrollbar that takes up space (and what hides behind it), Windows fonts, 125%/150% display scale, contrast themes, Edge's zoom, a page opened from a file, Edge's print output (`session do print`). Whole-screen pictures (`session do screen`) show Edge's own parts. Every result says which PC it was and lists anything approximated. See docs/windows.md | ~2 min to start, ~10 s per round trip; changing PC or theme restarts Edge (~15 s) |
| Before / after: `compare --before A --after B [--pages ...] [--devices ...] [--os windows]`, where A and B are web addresses, files or folders, or `REV:PATH` in a git repository | What changed between two versions: a numbered list in words plus both pictures with the same numbers framed. Use it to check a fix, a redesign or a deploy instead of eyeballing two screenshots. See docs/compare.md | about a minute on the machine per comparison (measured: 53-80 s), plus the wait for a machine; longer with several browsers |

**Measurements**, as much as the request needs (quick looks include text and page metadata; `standard`
and `deep` batch presets add the rest): headings, SEO/meta, structured data, links and where they go,
image alt text and sharpness, fonts/colors/sizes actually rendered, form wiring, accessibility scan
(axe-core), accessibility tree, network/JS errors, Lighthouse. In sessions: `analyze` for the page and
`inspect N` for one element's exact typography, contrast ratio, and tap-target size.

**Perception** (`client/perceive.py`): turns what people say about visuals into measurements on the
pixels (palette, color harmony, colorfulness, tonal range, section seams vs smooth fades, visual density)
and makes before/after composites. Use it to check impressions, not to replace them.

**The brief is a required choice.** Every `run` and `session start` takes either `--brief FILE` (saved
with the results) or `--no-brief "reason"`. Skipping is allowed, but it's always a stated decision.

**The expert brief** (`docs/expert-brief.md`): how to put the right experts' knowledge in front of
yourself *before* you look, so critiques come from current standards, research, and the best comparable
sites, not from generic instincts. **Read that file before any design, UX, content, or accessibility
critique.** It's the difference between "looks fine, maybe add more spacing" and an audit a professional
would sign.

## Decide what the request needs

- Plain facts or wording: a normal web fetch may suffice; if yours works, use it. No brief needed.
- Anything about how it looks or behaves: use the bridge.
- Anything evaluative ("critique", "audit", "make it premium", "what would a top agency change"):
  run the expert brief at the depth the request deserves, then look.
- The user's own words about what they see ("bland", "doesn't blend", "cluttered") are direction:
  record them, translate them into professional terms and checks, and test them (expert-brief.md, step 1).

## If you were given a "see" link

If the user gave you a link like `https://see.<name>.workers.dev/<key>/https://site.com/`, you don't need any of
the setup below: open the link, follow its "next check" links until the results appear, and open the image
links to look at the frames. Its pages explain themselves. Follow-up actions (hover, tap, inspect, watch
longer, reduced motion, 4G load) are links on the results page.

## Setup in your sandbox

You need the user's token and repo name (`owner/name`). Never print the token back, never save it to
memory or persistent notes, and never put it in a job file, session setting, or command argument (those
can show up in the Actions UI). Store it once in the file the client reads automatically:

```bash
mkdir -p ~/.config/browser-bridge && (umask 077; printf '%s' 'TOKEN_FROM_USER' > ~/.config/browser-bridge/token)
export GH_TOKEN="$(cat ~/.config/browser-bridge/token)" BRIDGE_REPO='OWNER/REPO'
curl -fsSL -H "Authorization: Bearer $GH_TOKEN" \
  https://raw.githubusercontent.com/OWNER/REPO/main/client/bridge.py -o bridge.py      # private repo
curl -fsSL -H "Authorization: Bearer $GH_TOKEN" \
  https://raw.githubusercontent.com/OWNER/REPO/main/client/perceive.py -o perceive.py   # optional
pip install numpy pillow 2>/dev/null   # for perceive.py, if missing
python3 bridge.py check
```
(Public repo: drop the auth header. If raw.githubusercontent.com is blocked, the contents API works:
`curl -H "Authorization: Bearer $GH_TOKEN" -H "Accept: application/vnd.github.raw" https://api.github.com/repos/OWNER/REPO/contents/client/bridge.py`.)

If `check` fails, its message says why. Tell the user plainly what to fix.

## A professional audit, end to end (adapt freely)

1. **Brief** at the right depth (docs/expert-brief.md): direction -> context -> panel -> floor and
   ceiling references (capture exemplars with the bridge) -> rubric. Load a playbook if one fits.
2. **Look**: batch capture for coverage; a live session to explore and interact where it matters
   (mobile menu, carousels, forms, hover states, scroll effects).
3. **Measure** what's measurable: extractors, `analyze`, `inspect N` (exact type, contrast, tap size,
   with a same-moment image), `perceive.py`, zoom crops.
4. **Findings** that meet the evidence contract (what / evidence / criterion / source / lens /
   severity / confidence / fix). Opinions labeled as opinions.
5. **Show, don't just tell**: for proposed visual changes, preview them on the real page (`inject` +
   screenshot) or render a mockup at real device sizes (`render`), and pair before/after with
   `perceive.py compare`. Share the images with the user.
6. **Challenge pass**, then **keep what you learned** (playbook for reusable knowledge; the project's
   taste/decisions file for what this user decided).

## Reading results efficiently

- Batch runs can be dispatched several at once (`run ... --no-wait`, then `status LABEL` / `fetch LABEL`);
  each has its own folder. `status` says in plain words whether a run is waiting, running, finished or
  cancelled. Read `summary.md` first; download only what you need with `fetch LABEL --include GLOB`
  (`'*/tiles/*'` for readable detail, `'*/forms.json'`, `'*/a11y.json'`, `'*/styles.json'`, ...).
- Sessions: each action returns a screenshot (and `observe` returns a numbered element map). Look at
  the images before making visual claims.
- Motion: describe animations from the animation list (`watch`), which is exact, and confirm them on the
  filmstrip. When the result says most visible change is "elsewhere" or in media, the motion is script-,
  canvas-, or video-driven: the frames are the only evidence, so say so.
- Styles can change with scroll position, hover, and "current section" states. Compare an inspection with
  its `element.jpg`, not with a screenshot taken at a different moment.
- "JS errors" caused by the write-blocking itself are filtered out and counted separately; the blocked
  requests (often analytics and video embeds) are grouped by site in `summary.md`.
- Very tall full-page images get scaled down when viewed; use tiles, `zoom`, or element screenshots for
  fine detail. `detail: 2` (default in sessions) keeps zoom crops sharp.

## Safety and respect

- Write requests are blocked by default: forms can be filled and "submitted" without sending anything.
  Only turn that off if the user explicitly wants a real submission and understands it reaches the site owner
  (`session start --allow-writes`; `capture.blockWrites: false` in a batch job). A file put into a page with
  `upload` stays in the browser unless the session was started that way; the result says `NOT SENT` when the
  page tried to send it.
- A file for `upload` is one on the user's computer (the client sends it) or a web address, never a path on the
  machine. On the public channel a sent file is readable on the session's command branch until
  `session end --cleanup`: use `--private` for a file that must not be public. A signed-in session with public
  results gets a download's description only; do not try to get the content out another way.
- No credentials in jobs or commands, ever: they are readable by anyone who can read the repo. If a review needs a
  sign-in, the user stores it as a line `NAME=value` in the repository secret `BRIDGE_SECRETS` and you type it by name:
  `session do signin NAME`, or `session do type 4 secret:NAME` for one field (docs/signin.md). Never ask the user to paste a password into the chat.
  Plain text is refused in password fields; if a result says pictures were withheld, the page was showing a secret.
- Be a considerate visitor: no tight loops, no load testing. Close sessions when done (`session end`).
- GitHub's terms allow Actions for developing and testing your own applications; that's this tool's
  natural use (the user's site, its references, its redesign). Don't turn it into a bulk scraping service.

## Honesty about what you saw

- Separate what you **saw**, what was **measured**, and what you **infer**.
- When code and screenshot disagree, say so and investigate.
- If a capture failed or a section didn't render, report it; don't fill gaps from assumptions.
- Automated checks (axe, Lighthouse, perceive.py) are partial evidence, not verdicts.
- If you shortened or skipped the brief, say so in one line.
- A page that needs a camera (a scanner, a video call) gets one with `session start --camera barcode 4006381333931` or `--camera FILE`, and `camera ...` changes it mid-session (docs/camera.md). Check the unhappy paths too: `camera deny`, `camera ask` (the page while the prompt is open), `camera none`, and a code that cannot be read (`blurred`, `damaged`, `far`): what does the page tell the person? It is a stand-in, said in every stamp: it shows what the page does, not how well a real lens would do.
- Check how a page takes real life, at any point of a session: `network offline` (then try the thing a person would try, then `network online`: does it recover, is anything lost?), `network 3g`, `orientation landscape`, `colors dark`, `motion reduced`, `cpu 4` (docs/conditions-live.md). Each stays until changed back and is in the stamp. Offline does not break a transfer that is already running; only what the page asks for afterwards. `background 10`, `storage clear` and `storage full` show what a page does when the person leaves and returns, when the browser has removed its data, and when the phone has no room.
- On a phone device, tapping a text field brings up a stand-in for the on-screen keyboard in the picture, and the result says which keyboard that field brings up and what is fixed under it (docs/keyboard.md). Read those lines: the wrong keyboard for a field, a bottom bar hidden behind the keyboard and a code field that the phone would autocorrect are things a person with a phone notices at once. When a tap's result says its target was behind the keyboard, a person had to drag the view or close the keyboard first: look at the picture before that step and judge whether they would know the thing is there. The stand-in cannot move the view as a phone does, so do not report "cannot be reached" from it. The keyboard is a drawing with typical sizes: say so when reporting, and do not report "the page does not move its bar above the keyboard" from it (the page is not told of the stand-in).
- On a phone device, do what a thumb does, not only taps: `back` with every dialog, sheet and menu open (the result says whether it closed, the page was lost, or back leaves the site), `longpress` on anything that offers a menu (on an iPhone no `contextmenu` event comes), `pinch out` once per page (a viewport that forbids zoom is an accessibility failure), `pull` on lists and feeds. Read the step's line and its notes: they say what the phone would show that the picture cannot (docs/gestures.md).
- A result line that starts `prompts:` means the page asked the phone for something (location, notifications, the share sheet). While a prompt is open the page waits: answer it (`location allow`, `location LAT,LON`, `location deny`, `notifications allow|deny`, `share done|cancel`) before going on, and try both answers. Check what the page does after a refusal (it is not asked again), and whether it asked on load before the person did anything (docs/prompts.md).
- A result line that starts `tabs:` means more than one tab is open or one just opened or closed: check which tab is in front before reading the picture (docs/tabs.md). `tab 1` goes back; a line about a blocked pop-up or about Safari is a finding to report. For anything that depends on time (idle sign-out, "today", countdowns, expiry dates, a deadline in another time zone) use `clock` instead of waiting (docs/clock.md): `clock forward 20m`, `clock midnight`, `clock sleep 8h`, `clock zone ZONE`. Only the page's own clock moves; say so when a finding depends on what the server would do.
- Before calling a phone layout fine, run `matrix` once on each kind of page (docs/matrix.md): it shows the page on a small iPhone, a large one, an Android phone and a tablet in one picture and says what the layout check found on some and not on others. Read "what differs" first; most phone-only bugs are on the smallest screen. The "an older iOS" line lists features the page uses that iPhones stuck on iOS 15 or 16 do not have; it is a list from the page's styles, not a picture, so say it as a risk to check on such a phone, not as a seen failure.
- A web app that people add to their home screen is reviewed installed: `session start URL --installed` (docs/installed.md). The first result says what the manifest and Chrome's install rules say; read the layout check for things under the status bar and home indicator. After the site's owner deploys a new version, `app update` shows what the installed app does (a version waiting, the page's own "Update now"), and `app relaunch` is the person closing and reopening it. It is Chromium on an emulated phone screen: do not report iPhone-only behaviour (status bar style, `navigator.standalone`, storage) from it, and a page's own "Install" button does nothing there (`beforeinstallprompt` is not fired).
- A step prints a `between:` line when something came and went that its picture does not show (a toast, a spinner, a text shown only in between, a layout jump), with how long it was there and a picture under `between/`. Read these before judging a flow: a message that stays two seconds, or a number that is wrong at first, is a finding. Canvas drawings and pure CSS animations are not seen this way; record those with `watch`.
- Every step with a picture prints a `layout:` line and one line per thing found (cut-off or overlapping text, wider than the screen, small tap targets, small text, low contrast), each with its place; `zoom X Y W H` with those numbers shows the spot. It covers the screen as it is now: `tour` covers the whole page. It finds measurable faults, not whether a page looks right; contrast over pictures is not measured. Prefer `tap 5 until "Added"` to a fixed `wait`.
- With `--health` each step prints a `health:` line (errors since the previous step, the load, the accessibility scan). Load times are a data centre's and are for comparing versions, not for quoting; "no rule broken" from a scan is not "accessible". Quote entries from `health.json`, with the step's conditions.
- Windows results carry `approximations` (printed as `APPROXIMATED:`) and, at session start, how the machine
  differs from a home PC. Pass these on with any finding they touch; don't present an approximated setting as real.

## Troubleshooting

| Symptom | Likely cause / what to do |
|---|---|
| `HTTP 401` | Token wrong or expired. Ask for a new one. |
| `HTTP 403` | Token missing a permission (Actions: write; Contents: write for sessions/playbooks), or a rate limit. |
| `HTTP 404` on check | Repo name wrong, token not granted this repo, or workflow file missing on the default branch. Note: GitHub answers **404, not 403**, when a fine-grained token lacks a permission or repo access, so check the token's repository list and permissions before concluding the repo is missing. |
| Push refused: "Write access to repository not granted" | Token lacks Contents (and, for workflow files, Workflows) write on this repo. Tokens can be edited at github.com/settings/personal-access-tokens without changing their value. |
| `using git push instead` when a session starts or acts | Not an error: your sandbox's proxy refuses branch writes through GitHub's API, so the client pushed with `git`. If that fails too it says both reasons; check `git` is installed and can reach github.com. |
| `"evaluate" is refused ... a secret has been typed` | By design: a session that types a secret runs no script, CSS or HTML from a command, before or after. Use a second session without secrets for `evaluate`, `render`, `inject --css/--html`. |
| Real personal or customer data on the page | Start the session with `--private` (`docs/relay.md`): nothing about it is then public. In a chat no relay key is set, and none should be: never ask for `BRIDGE_RELAY` or put it in a command; `--private` then agrees a key for the one session by itself. If it fails ("could not be reached", "needs the repository secret BRIDGE_RELAY", "refused this session's pass"), stop and tell the user; do not continue on the public channel. A NOTE saying a session "uses the PUBLIC git channel" means exactly that. |
| `HTTP 422` on run/session | Actions disabled, or the workflow isn't on the branch used. |
| Session never becomes ready | The client reports a failed session run with its link within ~15 s; otherwise check the repo's Actions tab (workflow "session") for a slow browser install or an unreachable URL. Unused sessions close themselves after the idle timeout. |
| "Element N is not in the current map" | The page changed; `observe` again and use the new numbers. |
| `CANCELLED by GitHub before it started` | GitHub dropped the run from a queue: it got no machine and produced nothing. `run` and `ios` say so and queue it again by themselves (up to twice; `--requeue N`); so do `status LABEL` and `fetch LABEL` for runs started with `--no-wait` (`--no-requeue` to only report). Batch runs don't wait on each other, so dispatch as many at once as you need. |
| `CANCELLED while it was working` | Someone pressed Cancel in the Actions tab, or GitHub stopped the machine. Results may be missing or incomplete; it is not queued again. Run the same command again if still wanted. |
| "Publish results" step failed: `Results for LABEL were NOT published` | The run worked but its folder could not be added to the results branch after 20 tries (the reason is in that line). Usually a permission: repo Settings -> Actions -> General -> Workflow permissions -> "Read and write". Run it again. |
| Variant `status: error` in a batch run | Read `summary.md`; `error-state.jpg` shows what the browser saw. |
| Page looks half-empty | Content appears on scroll or after a delay: `scroll`/`frames` in a session, or raise `waitMs`. |
| A menu closes before you can use it, a field misbehaves only when typed into, drag and drop, content that loads on scroll | Do it at a person's pace: `session do human hover N`, then `human click "Item"`; `human type N text`; `human drag N to M`; `human scroll 1800`. Add `clip=1` to get a filmstrip of what moved (docs/sessions.md, "At a person's pace"). |
| A step returned `changed.jpg` instead of `shot.jpg`, or no picture | By design: a step is answered with the part of the window that changed (its place is in `screen.box`), or nothing if the window looks the same. `session do observe` gives the whole window; `full=1` on a step does too. |
| The user is about to want a (private) session | `session warm` (add `--os windows` if that is what they will want) starts the machine now; `session start --private` then takes it in seconds instead of about a minute. Only with the relay set up. |
| Need to see an animation (on load, hover, menu, carousel) | `session do watch load`, `watch hover N`, `watch tap N`, or `watch 5s`; look at `filmstrip.jpg` and read the animation list. Screenshots from other actions finish animations instantly, so they never show one in progress. See docs/sessions.md "Motion". |
| A video shows only its poster / doesn't play | Playwright's Chromium lacks H.264/MP4 codecs. Start the session with `--browser chrome` (or `webkit`). |
| Suspected motion bug while scrolling (flicker, jumping, snap-back) | `session do livescroll bottom fresh=1 --frames`, then `perceive.py motion <folder>`; view flagged frames beside their predecessors. |
| Problem only on a real iPhone (keyboard covers a field or bar, layout jumps when the address bar collapses, picker looks wrong) | Phone emulation can't show iOS itself. Use `session start URL --os ios` (docs/iphone.md) and look at the pictures; for how the keyboard moves in, `ios --keyboard` (docs/ios.md). |
| Problem only on a Windows PC (something cut off at the right edge, a layout that breaks at 125% or 150%, fonts, high contrast, a print layout) | Linux browsers draw an overlay scrollbar and other fonts. Use `--os windows` (docs/windows.md): `observe` reports the scrollbar's width and anything reaching under it; `device laptop` is 125%; `contrast` and `print` do what they say. |
| Problem only in Safari on a Mac | Playwright's WebKit is close to Safari but is not Safari. Use `--os mac` (docs/mac.md). |
| Problem only in Firefox on Windows | `--os windows --browser firefox` (docs/windows.md, "Firefox on the same machines"). |
| A Windows result says `APPROXIMATED` | That setting could not be made for real on the machine (e.g. 150% on a 1366x768 screen); the note says what was done instead. Report it with the finding. |
| `type` refused: "password field" | Plain text would be public. Ask the user to add a line `NAME=value` to the repository secret `BRIDGE_SECRETS` and list its site in the variable `BRIDGE_SECRET_SITES`; then `type N secret:NAME`. |
| Bot protection / CAPTCHA | Datacenter IPs are sometimes blocked. Report it; don't try to evade it. |

## Reference

- `docs/expert-brief.md` - the expert layer (read before critiques)
- `docs/sessions.md` - live session actions
- `docs/job-spec.md` - batch job options and outputs
- `docs/iphone.md` - a live session on real iPhone Safari (`--os ios`): steps, what is real, what the simulator cannot show
- `docs/android.md` - real Android and Chrome (`--os android`), live and batch: steps, what is real, what the emulator cannot show
- `docs/ios.md` - the batch run on real iPhone Safari (keyboard opening recorded)
- Every result has `conditions`: what it was taken under and whether each item was real, emulated or approximate. Quote its `line` when reporting a finding, and never present an emulated or approximate condition as what a real device shows.
- `docs/signin.md` - signing in by name from repository secrets; saved sign-ins
- `docs/mac.md` - real Safari on a Mac (`--os mac`): steps, what is real, what stops a page from sending there and what gets past it
- `docs/windows.md` - real Microsoft Edge, or Firefox, on Windows (scrollbars, fonts, display scale, contrast, zoom, files, printing)
- `docs/compare.md` - before/after comparison: what it reports, what it does not count, what it cannot do
- `docs/files.md` - files in and out: downloads returned with the step, `download`, `save`, `upload`; what is never returned
- `docs/camera.md` - a camera for pages that ask for one (`--camera`, `camera`): what it shows, how it is held, the answers a person can give
- `docs/conditions-live.md` - conditions changed mid-session (`network`, `orientation`, `colors`, `motion`, `cpu`): what each does and cannot do
- `docs/keyboard.md` - the on-screen keyboard at phone sizes (`keyboard`, `keyboard hide`): what the stand-in shows and what only a real phone does
- `docs/gestures.md` - `longpress`, `pinch`, `pull`, `drag`, `back`, `edgeswipe`: what is real (the touches), what stands in for the phone's system, and what back does with something open
- `docs/prompts.md` - `location`, `notifications`, `share`: the phone's own prompts held open and drawn, what the page asked and got, what differs between iPhone and Android
- `docs/guide.md` - every command on one page, in short lines (`bridge.py guide` prints it); start here when you only need the syntax
- `docs/tabs.md` - `tabs`, `tab N`, `tab new`, `tab close`: several tabs in one session, what comes to the front, blocked pop-ups
- `docs/clock.md` - `clock set|forward|sleep|midnight|zone|real`, `--clock`, `--timezone`: the page's clock, and what keeps the real time
- `docs/matrix.md` - `matrix`, `compat`: one page on several devices side by side with what differs; what an older iOS lacks
- `docs/installed.md` - a page opened as an installed web app (`--installed`, `app`, `app update`, `app relaunch`)
- `docs/between.md` - nothing missed between steps: what came and went, with a picture of each; what it cannot say
- `docs/layout.md` - the layout check with every look, `tour`, `zoom X Y W H`, `until`; what it cannot say
- `docs/health.md` - page health (`--health`, `health`): errors, load time and an accessibility scan with every result; what the numbers do not say
- `templates/` - brief and findings templates; `playbooks/` - shared expert knowledge
- `examples/` - ready-to-edit batch jobs
