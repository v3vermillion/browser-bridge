# Windows + Microsoft Edge

Add `--os windows` and the page is opened in the real Microsoft Edge, in a real window, on a real Windows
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
| `--file app.html` | open a local HTML file (or one downloaded from a web address) from the Documents folder, the way a desktop shortcut would; repeat for files that belong with it |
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

Each result says which PC it was shown on (`env`), and lists under `approximations` anything Windows would
not really do. `observe` also lists elements that reach under the scrollbar.

### Batch runs

A job with `"os": "windows"` (or `run --os windows`) produces, for each target and PC: the page as Edge draws it
(`shot.jpg`), the whole screen (`screen.jpg`), numbered elements, the visible text, a full-page picture, and
with `"print": true` the printed PDF and pages. A target is a `url` or a `file` (a web address of an HTML file
to download and open from disk). `steps` is a list of session actions to run afterwards, each keeping its
files as `steps/NN-...`. Windows jobs don't run the Linux analysers (accessibility, performance, HAR); use a
normal job for those. Example: [`examples/windows.json`](../examples/windows.json).

### Signing in

Session commands and results are public, so a password must never be typed as a command.

1. Create one repository secret named `BRIDGE_SECRETS` (Settings > Secrets and variables > Actions) with a line
   for each value: `NAME=value` (for example `SHOP_USER=ada@example.org` and `SHOP_PASS=...`).
2. Say where it may be typed, in the repository variable `BRIDGE_SECRET_SITES`:
   `{"NAME": ["accounts.example.org"]}` (use `"file"` for pages opened from a file).
3. `session do type 4 secret:NAME`.

The value is typed by the engine and never written out: the field is shown as dots in every picture, every
result is scrubbed of it, and if a page shows it back as readable text the pictures of that step are
withheld. Plain text is refused in password, one-time-code and card-number fields, by the client before
anything is sent and again by the engine.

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

- `selftest.yml` runs about 60 checks in real Edge on both Windows generations, against a page whose
  behaviour is known (`engine/test-pages/windows.html`): scrollbar width, each scale, zoom, themes, clicking and
  typing at every scale, file opening, printing, secrets, restart. It also runs a whole live session - start,
  a file sent with it, commands, a secret, print, end - over a throwaway git repository on the Windows machine.
- The proof pictures above and the demonstration came from two real batch runs through the client.

**Not checked end to end**, because the sandbox this was built in is not allowed to create branches on GitHub:
driving a live Windows session over GitHub from the client (including `--file` uploading a local file), typing
a secret that comes from real repository secrets, and the phone link (the Worker has to be redeployed first).
The engine side of each is covered by the tests above; the first real session is worth watching.

## Differences from the proposal

Compared with [proposals/windows-edge.md](proposals/windows-edge.md): downloads are not kept and there is no
`choose-file` action (a file is sent when the session starts, with `--file`); the proposal's
`new-profile` is `restart new=1`.
