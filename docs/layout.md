# The layout check, and looking closer

What a person holding the device notices at a glance, said in words with every picture a step returns:

```
no phone layout      a page laid out for a desk (980 px wide) and shrunk to fit a phone: every size below is then
                     judged as it is shown, not as the page states it
wider than screen    the page scrolls sideways, and which elements stick out, by how much
text cut off         clipped by its own box, by the box around it, or inside a field
shortened            text that ends in "…" or is kept to a number of lines on purpose (told apart from cut off)
overlapping          text drawn on top of other text
tap targets          buttons, links and fields under 44 px on a touch screen (24 px with a mouse), smallest first
small text           under 12 px
low contrast         text against its background below WCAG AA (4.5:1; 3:1 for large text), worst first
under something      controls and text under the notch, home bar or on-screen keyboard, in modes that know where
                     those are (see "What it cannot say")
```

It is **on by default** in live sessions and batch runs, in every mode that runs a real page (Linux browsers,
Windows + Edge). It reads the page and changes nothing in it. One look takes a few milliseconds (the result says how
many: `ms`), so a session is not slower for it. `session start --no-layout`, or `"layout": false` in a job's
`capture`, leaves it out.

## What a step says

```
$ python3 client/bridge.py session do observe
  layout: 3 texts cut off, 2 tap targets under 44 px, 1 text with low contrast
    - cut off: "A long label that does not fit in its box" (div#clipped.clip) is clipped by its own box, 144 px on the right not shown (at 16,80, 122x20 px)
    - tap target 21x20 px, under 44: "OK" (button#smallbtn.small, number 7) (at 16,227, 21x20 px)
    - low contrast 1.92:1 (needs 4.5:1): "Faint grey words on white" (p#faint.faint), rgb(187, 187, 187) on rgb(255, 255, 255) (at 16,193, 358x18 px)
    note: 1 link inside sentences is as small as the text and not listed
```

- Each line is one thing: what is wrong, the words on it, the element (with its number from `observe` when it has
  one, so `tap 7` or `zoom 7` works on it), and where it is (`at x,y, WxH px`, in the page's own pixels from the top
  left of the window). `zoom X Y W H` with those four numbers returns that spot enlarged.
- Only what is **on the screen now** is looked at, like a person does. Scroll and the next step looks at the next
  screen; `tour` looks at every screen in one step.
- A step that finds exactly what the look before it found says so in one line (`the same as in step 3`) instead of
  repeating the list.
- At most 6 of each kind are listed, worst first; a note says how many more there are.
- Steps without a picture (`shot=0`, `text`) have no layout check.

In the step's `result.json` it is `layout`: `line`, `found`, `counts`, `issues[]` (`kind`, `element`, `text`, `box`,
`ref`, `words` and the measurement), `checked` (what was looked at, and the target size used), `notes`, `ms`.

## Looking closer

| Step | What comes back |
|---|---|
| `tour` | The whole page as a person scrolling it sees it: every screenful as its own picture (`tour/01.jpg`, ...), top to bottom, and the layout check of all of them, each thing once, placed from the top of the page. The page is left where it was. `max=N` screens (15; at most 30), `tall=1` adds the page as one tall picture too. |
| `zoom X Y W H` | That part of the window as its own picture, at the session's full pixel density. Start the session with `--detail device` for the device's own density (3 on most phones): a 200x60 spot comes back as 600x180 pixels, and the page picks the pictures it would pick on that device. `zoom N` (an element) works as before. |
| `STEP until "WORDS"` | Any step, then wait until those words are on the screen, instead of a fixed wait: `tap 5 until "Added"`. The result says after how long they came. If they do not come within 10 s (`within=SECONDS`, at most 60) the step is reported as failed, saying so, with the page as it was then, and the steps after it in the same command are not run. `until gone "Loading"` waits for words to leave. Words that were on the screen before the step and still are after it are reported as proving nothing; if the step took them away (a result replaced by "loading"), their coming back is what is waited for. For steps whose own words are free text (`type`, `fill`, `human`) write it as an option: `type 4 hello until="Saved"` (`human` steps already use `until=` for the element a hover waits for: there it is `until_text="Saved"`). |

```bash
python3 client/bridge.py session do tour
python3 client/bridge.py session do "zoom 16 227 120 60"
python3 client/bridge.py session do 'tap 5 until "Added"' 'tap 9 until gone "Saving" within=20'
```

## Batch runs

A batch run has no "now", so it looks at every screen of the page (up to 12), as `tour` does. Each page, browser and
device gets `layout.json` and its `summary.md` gets a `- Layout:` line followed by one line per thing found. A
Windows batch run lists the first screen's check in the summary (its steps carry their own).

## What it reproduces faithfully, and what it cannot say

Faithful:

- Sizes, places, clipping and colours are the browser's own measurements of the page as it is laid out in that
  browser at that screen size, the same numbers its developer tools show.
- A page with no phone layout is measured as a phone shows it (shrunk), which is what makes its text unreadable.
- "Wider than the screen" is the page really scrolling sideways, not an element merely being clipped.

It cannot say:

- **Whether it looks right.** It finds measurable faults. Alignment, spacing, hierarchy and taste need the picture
  and a person (or `docs/expert-brief.md`).
- **Contrast over pictures and gradients**: not measured, and the result says for how many texts. Contrast is
  computed from the stated colours; a text made faint by a see-through layer above it is not noticed.
- **Text inside pictures, canvases and videos**: not read.
- **The notch and home bar**: the Linux browsers at a phone's size draw neither, so nothing is checked against
  them and each result says so. **The on-screen keyboard** is a stand-in there ([keyboard.md](keyboard.md)): while
  it is up, what is fixed to the window behind it is listed (hidden on a phone until the keyboard is closed or the
  view dragged down), and what merely scrolls under it is counted in a note. Only what a person would see there
  without the keyboard: the page behind an open search or dialog that already hides it is left out.
- **Fonts**: text is measured in the fonts of the machine that ran it. A font missing there (a system font of
  another platform) is replaced, and a replaced font can fit where the real one would be cut off, or the reverse.
  The conditions stamp names the machine.
- **Overlaps on purpose**: a badge on an icon or a caption on a photo is text on top of something by design. Only
  text on top of text is reported, and text hidden behind a panel that covers it (a dialog over the page) is not.
- **Links inside sentences** are as tall as the line they are in; they are counted in a note, not listed one by one.
- **44 px** is the size Apple and Google ask for on touch screens; WCAG 2.2 level AA asks for 24 px. With a mouse
  the check uses 24 px and leaves the browser's own form fields alone.
- **Firefox at a phone's size** has no phone mode here: a page with no phone layout is laid out at the screen's
  width there instead of being shrunk, so "no phone layout" is only found in Chromium, WebKit and (later) the
  real phone modes.
- **Embedded frames** (a page inside the page: a payment form, a map) are not looked into; the result says how
  many were on the screen. Content inside web components is looked at, except components that are closed to
  the page itself.
- Only the first 6000 elements of a page are looked at; a result says when a page has more.

## Proof on public pages

Run on GitHub's machines on 22 December 2026, in public sessions at a phone's size (Chromium, 393x659, pixel
ratio 3; the conditions stamp marks the device as emulated).

**The W3C's demonstration of a badly made page** (`https://www.w3.org/WAI/demos/bad/before/home.html`), first look,
15 ms:

```
layout: no phone layout (the page is shown at 40% of its size), 20 tap targets under 44 px, 77 texts under 12 px, 2 texts with low contrast
  - no phone layout: the page is laid out 980 px wide and shown at 40% to fit a 393 px screen, so everything is that much smaller than the page states (a person has to pinch to read it)
  - tap target 29x6 px as shown (72x16 in the page), under 44: "W3C Home" (a, number 1) (at 699,60, 72x16 px)
  - small text, 4 px as shown (10 px in the page): "Copyright © 2012 W3C® (MIT, ERCIM, Keio)" (font) (at 689,958, 191x11 px)
  - low contrast 3.88:1 (needs 4.5:1): "Free Penguins" (b), rgb(65, 84, 93) on rgb(169, 184, 191) (at 733,359, 79x15 px)
  note: contrast of 2 texts over a picture or gradient is not measured (look at the picture)
  note: 35 links inside sentences are as small as the text and not listed
```

| The look (as a phone shows the page) | `zoom 680 340 290 330`: the spot the low-contrast line points at |
|---|---|
| ![the page on a phone](layout/phone-w3c-demo.jpg) | ![the Free Penguins panel](layout/zoom-free-penguins.jpg) |

**A long public page with a phone layout** (`https://the-internet.herokuapp.com/`): `tour` returned 8 screens in
2.1 s with `74 tap targets under 44 px, 1 text shortened on purpose` for the whole page (the look at the first
screen alone had said 6).

**Words that come five seconds after a tap** (`https://the-internet.herokuapp.com/dynamic_loading/2`):

```
$ session do 'tap Start until "Hello World!" within=20' 'wait 100 until "Goodbye" within=3'
[4.2] tap ok (5117ms)
  until: "Hello World!" there after 4.3 s
[4.3] wait ERROR: The step was done, but "Goodbye" did not appear within 3 s. ...
```

**Real Edge on Windows** (Windows Server 2025, Edge 159, a 1912x948 window), same demonstration page: `10 tap
targets under 24 px, 2 texts with low contrast` on the first screen; `tour` (2 screens) added `7 texts under 12 px`
from the footer; `tap Start until "Hello World!"` on the practice page: `there after 4.4 s`.

**A batch run** of the demonstration page in three browsers at two sizes (`layout.json` for each):

| | phone size | desktop |
|---|---|---|
| Chromium | no phone layout (shown at 40%), 20 tap targets under 44 px, 77 texts under 12 px, 2 low contrast | 10 tap targets under 24 px, 2 low contrast, 7 texts under 12 px |
| WebKit | the same | the same |
| Firefox | the page is wider than the screen instead (Firefox has no phone mode here, see above) | the same |

## Start time

None added: nothing is installed or started for it. A look costs a few milliseconds per step (`ms` in the result);
`tour` costs about a third of a second per screen, for the page to settle before each picture.

## Self-checks

- `engine/selftest-layout.mjs`: pages whose faults are known in advance, and pages that must come back clean
  (text kept for screen readers, a link in a sentence, a checkbox with a tall label, text behind a dialog, a strip
  that scrolls sideways). Runs on every change in Chromium, Firefox and WebKit, and in real Edge on Windows.
- The weekly self-check has the item `layout`: the same pages, then public pages (the W3C's demonstration of a
  badly made page; a practice page that shows words five seconds after a tap) on a phone-sized screen on Linux and
  in real Edge on Windows.
