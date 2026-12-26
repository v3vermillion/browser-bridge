# Windows + Microsoft Edge

Add `--os windows` and the page is opened in the real Microsoft Edge (or Firefox, [below](#firefox-on-the-same-machines)), in a real window, on a real Windows
desktop (one of GitHub's free Windows machines). Use it for anything that only shows on a Windows PC: the
scrollbar that takes up space, Windows fonts, the 125% and 150% display scales laptops ship with, contrast
themes, Edge's own zoom, apps delivered as a single HTML file, and print layouts.

It costs nothing on a public repository. (On a private repository GitHub bills Windows minutes at twice the
Linux rate against the free allowance.) No paid service is used.

Every picture on this page was taken by this mode, on GitHub's machines, through `bridge.py run --os windows`.

## Using it

```bash
# live session (click, type, scroll, look - the same commands as on Linux)
python3 client/bridge.py session start --os windows --url https://example.org --device laptop
python3 client/bridge.py session do observe
python3 client/bridge.py session do screen        # the whole Windows screen, Edge's own bars included
python3 client/bridge.py session do print         # the pages Edge would print
python3 client/bridge.py session end

# one-off run from a job file, or straight from the command line
python3 client/bridge.py run --os windows --url https://example.org --devices desktop,laptop --print

# from a phone or a chat (after the Worker in worker/ is redeployed)
https://<your-see-link>/windows,laptop,print/https://example.org/
```

| Option | What it sets |
|---|---|
| `--device desktop` (default) | 1920x1080 screen at 100% |
| `--device laptop` | 1920x1080 at 125% (the usual 14-15" laptop) |
| `--device laptop-150` | 1920x1080 at 150% (the usual 13" laptop) |
| `--device laptop-hd` | 1366x768 at 100% (older, cheaper laptops) |
| `--device 1600x900@125`, or `--screen 1600x900 --scale 125` | any resolution the machine offers, at any Windows scale |
| `--contrast [aquatic\|desert\|dusk\|night-sky]` | a Windows contrast theme (high contrast) |
| `--dark` | Windows dark mode |
| `--zoom 125` | Edge's own zoom, as Ctrl + would set it |
| `--file app.html` | open a local HTML file (or one downloaded from a web address) from the Documents folder, the way a desktop shortcut would; repeat for files that belong with it. The client sends the file with the session; the Windows machine never opens a path of its own, only a web address or a file sent this way |
| `--folder NAME` | the folder under Documents the file is put in (default `browser-bridge`). It is emptied first, so it is always a folder of its own inside Documents: names like `..` are refused |
| `--windows 10` | the Windows 10 generation (Server 2022) instead of the Windows 11 generation (Server 2025) |

Inside a session the usual actions work (`observe`, `click`, `type`, `press`, `scroll`, `text`, `inspect`,
`zoom`, `fullpage`, `watch`, ...) plus:

| Action | What it does |
|---|---|
| `screen` | A picture of the whole Windows screen: Edge's title bar, address bar, scrollbar, the taskbar. |
| `device laptop` | Changes the Windows resolution and scale. Edge is closed and reopened, as it must be on a real PC too; the profile is kept. |
| `contrast aquatic`, `contrast off`, `theme dark`, `theme light` | Changes the Windows theme. |
| `browserzoom 150` | Edge's zoom, by pressing Ctrl + / Ctrl - for real. |
| `window half`, `window 1200x800`, `window maximized` | Resizes the Edge window (half = snapped to half the screen). |
| `keys ctrl+p` | Real key presses sent to the Edge window by Windows, for shortcuts Edge handles itself. Returns a whole-screen picture. |
| `print [paper=a4] [landscape=1] [background=1] [headers=0] [margins=none] [scale=80]` | The PDF Edge's print engine makes, each page as a picture, and the text per page. If the page itself calls `window.print()`, the printed pages are produced the same way. |
| `restart`, `restart new=1` | Closes and reopens Edge: same profile (what a returning user has), or an empty one. |

`observe` also lists elements that reach under the scrollbar.

### Firefox on the same machines

`--browser firefox` opens Mozilla Firefox instead of Edge: the one installed on the machine, in a real window. A batch
run takes `--browsers firefox`, or `--browsers edge,firefox` for both, one after the other.

```bash
python3 client/bridge.py session start --os windows --browser firefox --url https://example.org --device laptop
python3 client/bridge.py run --os windows --url https://example.org --browsers edge,firefox --devices desktop,laptop
```

The same steps and options work, and the stamp says Firefox and its version. What is different:

- **Scroll bars** lie over the page on the Windows 11 generation and take no space, as Firefox does there. With
  `--windows 10` they take space.
- **Zoom** goes by Firefox's own steps (110, 120, 133, 150 ...).
- **Printing**: the pages come from Firefox's own print engine (`print`), without the headers and footers of its dialog; Ctrl+P opens its own preview.
- **Starting**: 50 seconds from the start command to the first picture (one session, Wikipedia).
- **Drag and drop**: things a page moves with its own mouse handling (sliders, most sortable lists) can be dragged.
  What the browser itself carries (`draggable="true"`) is picked up and carried but never dropped while Firefox is
  driven, and the step says so. Use Edge for it.
- **`motion reduced`** changes Windows' own "Animation effects" setting, which Firefox passes on to its pages; the step
  fails if the page is not told.
- **A download** has no panel of Edge's to look at; the file comes back all the same.
- **Its question whether it may be pinned to the taskbar is switched off**: on a new profile that notice would stand over
  the page.
- **A file field pressed a second time**: Firefox opens no second chooser for it while it is driven. The file is put into
  that field all the same.
- **Steered through WebDriver BiDi**, so what uses Chromium's own tools is not there: `cpu`, `network slow | 3g | 4g`
  (`network offline` is) and `storage full`. Firefox shows a striped address bar while it is driven, and
  `navigator.webdriver` is true.
- **A scale Windows does not offer** cannot be made up for as in Edge without changing Firefox's own setting for it; the
  stamp says approximate then too.

| `https://en.wikipedia.org/wiki/Web_browser` in a live session | |
|---|---|
| The whole screen: Firefox's own bars, no scroll bar beside the page. | ![Firefox](windows/firefox-screen.jpg) |
| `session do keys ctrl+p`: Firefox's own print preview. | ![Firefox's print preview](windows/firefox-print-preview.jpg) |

The self-tests run in real Firefox on both Windows generations with every change, and the weekly self-check runs
`windows-firefox` on a public page.

### The conditions stamp

Every result carries `conditions`: exactly what it was taken under, and for each item whether it was **real**
(the machine's own setting), **emulated** (the browser was told to behave that way) or **approximate**. Its
one-line form, from a real session:

```
Microsoft Windows Server 2025 Datacenter (build 26100, the Windows 11 generation) | Microsoft Edge 159.0.4402.55 |
laptop | screen 1920x1080 | window 1528x732 maximized | scale 125% | zoom 100% | pixel ratio 1.25 | scrollbar 15px |
contrast off | light colours | text smoothing cleartype
```

Nothing in brackets means real. Windows' own setting is used wherever the machine allows it; when it doesn't,
Edge's emulation is used and the item is marked, for example `scale 150% (approximate)`, with the reason under
`approximations`. Linux results carry the same stamp (`desktop (emulated) | window 1440x900 (emulated) | ...`).

The stamp and the list of devices come from one small shared base, `engine/conditions.mjs`. Linux browsers and
Windows are two modes registered with it; Android, iPhone and Mac register their devices there and fill in the same stamp
rather than inventing their own.

### A session's life

- **Starting.** Measured on three real sessions (Wikipedia, laptop at 125%): **36 to 42 seconds** from the
  start command to the first picture. About 20 seconds of that is GitHub handing over a machine and installing
  the engine; about 17 is setting Windows, opening Edge and taking the first look. When GitHub is busy the wait
  for a machine is longer, and the client says so.
- **Running.** Windows and Edge start once and stay up for the whole session; each command works on the
  same window. Only `device`, `theme`, `contrast` and `restart` reopen Edge, as they would on a PC.
- **Ending.** A session closes itself after 10 idle minutes (`--idle`) or 30 minutes in total (`--minutes`,
  at most 60), and GitHub stops the machine after 70 whatever happens. Checked for real: sessions started
  with a 1-minute idle limit ended themselves a minute after their last activity.
- **Never silent.** While starting, the client prints where things are: *"Waiting for a machine: GitHub has
  queued the run"*, *"A machine has been assigned and is setting up"*; and if the start failed, why, with a
  link to the run. `session status` and a command that gets no answer say the same.

### Versions

Pinned, so behaviour doesn't change by itself: the engine's packages (Playwright 1.63.0 and the others, exact
versions with a lock file), every GitHub Action (by commit), and the machine images (`windows-2025`,
`windows-2022`, `ubuntu-24.04`). **Not pinnable:** GitHub updates Windows and Edge inside those images about
weekly, and Node stays on the latest 22.x. So the stamp records the exact Windows build and Edge version of
every result, and the weekly check below reports when they change.

`weekly-check.yml` runs every Monday on both Windows generations, against a public page: real Edge opens it,
every condition is real, the scrollbar takes space, 125% is set in Windows, zoom, a contrast theme, printing.
If something broke it opens an issue saying which item (GitHub emails you); when it works again it closes
the issue. Later capabilities add their own item to `engine/weekly-check.mjs`.

### Batch runs

A job with `"os": "windows"` (or `run --os windows`) produces, for each target and PC: the page as Edge draws it
(`shot.jpg`), the whole screen (`screen.jpg`), numbered elements, the visible text, a full-page picture, and
with `"print": true` the printed PDF and pages. A target is a `url` or a `file` (a web address of an HTML file
to download and open from disk). `steps` is a list of session actions to run afterwards, each keeping its
files as `steps/NN-...`. Windows jobs don't run the Linux analysers (accessibility, performance, HAR); use a
normal job for those. Example: [`examples/windows.json`](../examples/windows.json).

### Signing in

Passwords are never typed as commands. `session do signin NAME` uses values kept in a repository secret; see
[signin.md](signin.md).

Two more rules keep a value out of what is published:

- **A session either types secrets or runs its own script, never both.** Once a secret has been typed,
  `evaluate`, `render` and `inject` with `css` or `html` are refused for the rest of the session; and a
  session that has already run one of those will not type a secret. Removing a value from results only
  catches the forms it can recognise: a script could return it backwards or encoded, CSS can undo the dots
  a field is drawn with, and a script planted earlier could wait for the typing. `inject` that only hides,
  removes or sets text is unaffected. Use one session to sign in and look, another to experiment.
- **Every value is hidden in the run log from the first moment.** GitHub itself only hides the stored lines
  (`NAME=value`) in the Actions log, so the engine registers each value on its own with GitHub's log masking
  as soon as it starts. Values shorter than 4 characters are dropped unread: they can't be kept out reliably.

## What it reproduces, and what it can't

### Real - the same as a Windows PC

| Claim | Proof |
|---|---|
| **The Windows scrollbar takes 15px of the window**, so a bar sized to the full window width is cut off under it. Here the "END" marker at the right of a green header is clipped, and the result says so: *"Reaches under the scrollbar: div#bar (fixed; 15px of its right end hidden)"*. Linux browsers draw an overlay scrollbar and show nothing wrong. | ![scrollbar](windows/fixture-scrollbar.jpg) |
| **Real Edge in a real window**: title bar, tabs, address bar (here a file address under `C:/Users/.../Documents`), the Windows taskbar. | ![desktop](windows/fixture-desktop.jpg) |
| **Windows fonts**: Segoe UI, Calibri, Arial, Times New Roman, Consolas and Segoe UI Emoji, drawn by Windows' own text renderer with ClearType. | ![fonts](windows/fixture-fonts.jpg) |
| **What Edge draws itself**: form fields, the open drop-down list, the date picker, focus rings. | ![dropdown](windows/fixture-dropdown.jpg) |
| **125% display scale, set in Windows itself.** The page gets 1528x732 CSS px and pixel ratio 1.25; Edge's bars and the taskbar grow as they do on a laptop. | ![125%](windows/fixture-125.jpg) |
| **150% display scale**: 1272x588 CSS px, pixel ratio 1.5. | ![150%](windows/fixture-150.jpg) |
| **Edge's own zoom** (Ctrl +, here 150%): 1275x632 CSS px. Unlike display scale, the scrollbar stays the same physical size (10 CSS px) and Edge shows its zoom bubble. | ![zoom](windows/fixture-edge-zoom-150.jpg) |
| **Contrast themes** (here Aquatic): Windows switches theme, Edge follows, and the page is in real forced-colours mode. | ![contrast](windows/fixture-contrast-aquatic.jpg) |
| **Windows dark mode**: Edge's frame goes dark; a page that doesn't support dark stays light, as it would. | ![dark](windows/fixture-dark.jpg) |
| **Window sizes**: maximized, snapped to half the screen (936px of page), or any size. | ![half](windows/fixture-half-window.jpg) |
| **Edge's print preview**, opened with a real Ctrl+P: "Microsoft Print to PDF", 5 sheets. | ![preview](windows/fixture-print-preview.jpg) |
| **The printed pages**, from Edge's print engine with the dialog's defaults (US Letter, default margins, headers and footers on, background graphics off). Print-only content appears; the background colour is dropped, as on paper. | ![print](windows/fixture-print-page-1.jpg) |
| **A typed secret stays secret**: the password field shows dots; the value is in no result. | ![secret](windows/secret-dots.jpg) |
| **The Windows 10 generation** (`--windows 10`): square window corners and the Windows 10 taskbar. Lightly tested: the self-tests run on it, the proof runs did not. | ![windows 10](windows/windows10-desktop.jpg) |

### Approximated - and the result says so

| Situation | What happens | Proof |
|---|---|---|
| A scale Windows won't offer at that resolution (150% on 1366x768) | Windows stays at the nearest scale it allows and Edge alone is started at the scale asked for. Page width and pixel ratio are right; Edge's bars, the taskbar and so the page height are not, and the page is told the wrong screen size. The result carries a note saying exactly this. | ![approx](windows/fixture-1366-at-150-approx.jpg) |
| A resolution the machine doesn't have (above 1920x1080, e.g. 2560x1440) | The nearest one it has is used, and the note lists the resolutions available. | |
| A full-page picture | Drawn at the window's width without the scrollbar; fixed bars appear once. Use `observe` or `screen` to judge what a user sees. | |
| Running the Windows mode on a non-Windows machine (local development only) | A stand-in Chromium with everything emulated; every result is marked `real: false`. | |

### Can't be shown

- **Windows Home/Pro extras.** These are Windows Server machines: the same Edge, the same scrollbars and the
  same built-in fonts, but no fonts added by Microsoft 365 or other installed programs.
- **Graphics-card behaviour.** There is no graphics card; Edge draws in software. Layout, fonts and colours
  are unaffected; animation smoothness and timing are not those of a real PC.
- **A used profile.** Every session starts with an empty Edge profile: not signed in to Microsoft, no
  extensions, no saved zoom, default settings. (`restart` keeps the profile within one session.)
- **Screens above 1920x1080, touch screens, pens, several monitors.**
- **Sending to a physical printer.** The preview and the PDF are Edge's own; a printer's driver margins are not.
- **The Windows key and system dialogs** (`keys` refuses Windows-key shortcuts, so a session can't wander off
  into the operating system).

## Demonstration on a public site

`https://en.wikipedia.org/wiki/Web_browser`, run as
`bridge.py run --os windows --devices desktop,laptop --print` (label `win-demo-wikipedia-1` on the `results`
branch; 3 minutes 20 seconds from start to results for both PCs).

| | |
|---|---|
| **A Windows scrollbar.** Desktop, 100%: the window is 1912 CSS px wide and the scrollbar takes 15 of them, leaving 1897 for the page. | ![scrollbar](windows/demo-scrollbar.jpg) |
| The whole screen of that run. | ![desktop](windows/demo-desktop.jpg) |
| **A 125% page.** Laptop: 1528x732 CSS px, pixel ratio 1.25, set in Windows display settings. The same article now has room for far less. | ![125%](windows/demo-125.jpg) |
| **A printed PDF.** 9 pages on US Letter: [demo-print.pdf](windows/demo-print.pdf). Page 1: the site's print layout drops the sidebars and Edge adds its header and footer. | ![print](windows/demo-print-page-1.jpg) |

(Wikipedia text and images are CC BY-SA 4.0, by Wikipedia contributors.)

## How it was checked

- `selftest.yml` runs about 60 checks in real Edge, and again in real Firefox, on both Windows generations, against a page whose
  behaviour is known (`engine/test-pages/windows.html`): scrollbar width, each scale, zoom, themes, clicking and
  typing at every scale, file opening, printing, secrets, restart. It also runs a whole live session - start,
  a file sent with it, commands, a secret, print, end - over a throwaway git repository on the Windows machine.
- The proof pictures above and the demonstration came from two real batch runs through the client.

- Live sessions were started for real through the session workflow: ready in 36-42 seconds, stamped, and closed
  by their own idle limit.
- The weekly check ran on both Windows generations and passed.

**Checked end to end since**, from an AI sandbox whose proxy refuses branch writes through GitHub's API (the
client now falls back to `git push`, see [sessions.md](sessions.md)): starting a live Windows session with
`--file` sending a local file (ready in 54 seconds, opened from `Documents\My test app`), sending it commands
(about 6 seconds each; printing 10), ending it and having its branches deleted; and a session asked to open
`.git/config`, which failed to start saying why.

**Still not checked end to end**: typing a value that comes from the real `BRIDGE_SECRETS` repository secret
(this sandbox may not create secrets), and the phone link (the Worker has to be redeployed first).

## Differences from the proposal

Compared with [proposals/windows-edge.md](proposals/windows-edge.md): downloads are not kept and there is no
`choose-file` action (a file is sent when the session starts, with `--file`); the proposal's
`new-profile` is `restart new=1`.
