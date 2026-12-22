# Before / after

`compare` takes the same pages, on the same devices and browsers, under the same conditions, on two versions,
and says exactly what changed: a numbered list in words, and the same numbers marked on the pictures.

```bash
# two addresses (live against staging, last release against this one, ...)
python3 client/bridge.py compare --before https://example.org/ --after https://staging.example.org/ \
    --pages /,/pricing --devices desktop,mobile

# two files or folders on this computer
python3 client/bridge.py compare --before old/index.html --after new/index.html
python3 client/bridge.py compare --before build-old/ --after build-new/ --pages index.html,about.html

# two commits (run inside the project's git repository): REV:PATH, a file or a folder
python3 client/bridge.py compare --before HEAD~1:site/ --after HEAD:site/
python3 client/bridge.py compare --before v1.4:index.html --after index.html      # a commit against what is on disk now

# the same on a real Windows PC with Microsoft Edge (docs/windows.md)
python3 client/bridge.py compare --before ... --after ... --os windows --devices laptop
```

The two sides may be of different kinds (an address against a folder, a commit against a file).

| Option | What it sets |
|---|---|
| `--before`, `--after` | A web address; a file or folder on this computer; or `REV:PATH` in the git repository the command is run in |
| `--pages a,b` | The pages to compare within each version. For addresses each is resolved against the address (`/pricing`); for files each is a file among them. Default: the address itself, or `index.html` (or the only file) |
| `--devices`, `--browsers` | As for `run`: `desktop,laptop,tablet,mobile`; `chromium,webkit,firefox`. Up to 12 page x device x browser combinations per comparison |
| `--os windows` | Real Edge on Windows; `--devices` are then PCs (`desktop`, `laptop` = 125%, `laptop-150`, ...), and `--theme`, `--zoom`, `--windows 10` apply |
| `--hide SELECTOR` | Hide something in both versions first (a cookie banner, a chat bubble). Repeatable |
| `--steps '[...]'` | Steps to run in each version before it is compared (open a menu, fill a form): the step actions of `docs/job-spec.md`, or session actions with `--os windows` |
| `--wait MS`, `--detail 1\|2\|3` | Settle time after load; pixel ratio of the pictures |
| `--once` | Load the before version once instead of twice (see "What does not count") |

## What comes back

```
results/<label>/
  summary.md                      every page view: the conditions, the count, the list of changes in words
  manifest.json                   machine-readable: per view "same", "changes", "counts", "conditions"
  <page>/<browser>-<device>/
    changes.md                    the list for this view
    changes.json                  the same as data: each change with its number, kind, and place in both pictures
    before.jpg  after.jpg         the two versions, whole page
    before-marked.jpg             what was removed (−) and changed (~), framed and numbered where it was
    after-marked.jpg              what was added (+), changed (~) and moved (>), framed and numbered where it is
    changes/NN.jpg                change NN close up: before on the left, after on the right
```

The client downloads `summary.md`, `manifest.json` and the two marked pictures of each view. Close-ups:
`fetch LABEL --include '*/*/changes/*.jpg'`. Everything: `--all`.

A list reads like this (the repository's own test pages, `engine/test-pages/compare/`):

```
**6 changes** (1 added +, 1 removed −, 3 changed ~, 1 looking different ~); 2 more lines for what only moved >

1. + Added: the paragraph “New: free delivery on orders over 50.” (p.banner), 1440×48 px.
2. ~ Changed: the paragraph “Everything is 25% off this week.” (p.lead): text “Everything is 20% off this week.” → “Everything is 25% off this week.”.
3. ~ Changed: the link “Shop now” (a.cta): background #0055aa → #d00000.
4. ~ Looks different: the image “A basket of spring flowers” (img#hero): the picture itself is different (same address, size and place in the page).
5. ~ Changed: the paragraph “Bright yellow, long lasting.” (p#daff): text colour #444444 → #006600.
6. − Removed: the paragraph “Free returns for 30 days.” (p#old), 720×24 px.

Only moved, nothing else about them changed (most often pushed along by a change above):
7. > Pushed along: 10 elements 48 px down, from the heading “Spring sale” (h1) on.
8. > Pushed along: 3 elements 8 px down, from the paragraph “Visitors today: 457355667” (p) on.

Not counted, because the same differed between two loads of the before version (the page changes by itself there):
- Changed: the text “457355667” (span#count): text “738908613” → “457355667”.
```

## How it decides

Each version is read twice over: as a **description** (every visible element: what it is, its words, place,
size, colours, font, border, picture address, link target, ticked or disabled) and as a **picture** (lossless,
whole page).

1. Elements of the two descriptions are paired: first those of the same kind with the same words, in order;
   then, between them, those of the same kind whose words resemble each other (a reworded sentence), and a
   single leftover of a kind on each side in the same place (a renamed button, a new price). What has no
   partner was **added** or **removed**.
2. For each pair the descriptions are compared: words, each style, size. A difference is **changed**, with
   the old and the new value. Long texts are cut down to the part that differs.
3. For each pair whose description is the same, the two pictures are compared at the element's own place in
   each (so an element that was pushed down is compared with itself, not with what now stands where it was).
   A difference is **looks different**: a picture file with new content at the same address, a drawing, a
   font that loaded differently, anything the description cannot say.
4. An element that is the same but in another place **moved**. These come after the changes, grouped: what
   moved by the same amount, or inside something that moved, is one line.

The same change in several places (a word restyled wherever it stands, a navigation bar shown at the top and
at the bottom) is said once, with all its numbers.

## What does not count

- **Smoothing.** Browsers blur the edges of letters and lines, and may draw the same thing a fraction of a
  pixel off from one load to the next. At an edge, that changes a pixel by at most half the edge's height and
  leaves it a blend of the colours around it; a pixel counts only when it differs by more, or shows a colour
  that was not there. A place or size differing by one pixel is ignored, and a spot must differ clearly (three
  such pixels in an 8x8 px cell, or 10 of 255 levels on average).
- **The same text set a pixel or two to the side.** Browsers place words on whole pixels or fractions of one,
  and Windows' ClearType colours the edges of each letter by where it falls. For text and boxes, whose colours
  the description already states, the pictures are therefore compared by lightness, softened over 3x3 pixels,
  and a point counts only if its lightness is found nowhere within two pixels of it in the other picture.
  Pictures, drawings and embedded pages are compared strictly.
- **What the page changes by itself.** The before version is loaded twice. Whatever differs between those two
  loads (a clock, a rotating banner, a visitor count, an advertisement) is taken out of the count and listed
  apart under "Not counted", so it is still visible. `--once` skips the second load: faster, and such parts
  then count as changes; the result says so.
- **Consequences.** An element that holds something that was added, removed, reworded, restyled or resized
  changes size because of it: the cause is listed, the new size of what is around it is not. Likewise a run of
  text whose line now breaks elsewhere, and the page itself getting taller (its old and new height are given
  once, above the list).
- **Addresses that differ only by where each version lives.** Comparing `https://example.org/1.0/page` with
  `https://example.org/2.0/page`, a picture at `/1.0/logo.svg` and at `/2.0/logo.svg` is the same picture
  address. The result says which two homes it took.

On Linux the pictures are taken with animations stopped, and the page is scrolled through once before it is
read, so lazy pictures are loaded. A part that is still moving shows up under "Not counted".

## The same conditions for both

Both versions are opened by the same browser on the same machine in the same run, each in a fresh profile
(no cookies or cache carried from one to the other), with the same window, scale, colour scheme and network
rules. The conditions stamp (`engine/conditions.mjs`, the shared device-and-conditions base) is taken for each
version and printed once as "Conditions, the same for both"; if the two stamps ever differ, the result says so
in its first lines instead.

Form submissions and other write requests are blocked in both versions, as everywhere in browser-bridge.

## Files and commits

A version that is not a web address is sent as files. The client reads them (from disk, or from the commit
with `git`, without touching the working folder) and puts them on a branch of their own, `bj-<label>`, under
`before/` and `after/`. On the machine they are served to the browser from `http://127.0.0.1`, **the same
address for both versions**, one version at a time, so nothing in the description differs because of where
the files were.

- A job never names a path on the machine that runs the browser, only "the before files" or "the after
  files" that came with it. Links (symlinks) are not sent and not accepted; file names must be plain.
- At most 300 files and 8 MB per version. Send the folder the pages and what they load are in, not the whole
  project (`node_modules`, `.git` and the like are skipped).
- **The branch is public while it is there**, like every batch result. The run deletes it when it ends,
  whatever became of the run. If no run ever started, the client deletes it, or tells you it could not.
- Pages are opened over `http://127.0.0.1`, not from a `file:` address. A page that behaves differently when
  opened from disk (the Windows mode's `--file` covers that case, in a session) is not reproduced here.
- A page that needs a server of its own (server-side code, an API) cannot be compared from files: publish the
  two versions at two addresses and compare those.

## What it cannot do

Said in the result where it applies:

- **Signed-in pages.** A comparison is a batch run, and batch runs do not sign in (`docs/signin.md` is for
  sessions).
- **Inside frames and closed components.** The description covers the page's own elements and open shadow
  roots. What is inside an `<iframe>`, a `<canvas>`, a video or a closed shadow root is compared by picture
  only: it is reported as "looks different", without saying what inside it changed.
- **Boxes with content.** The picture check covers each element's own area minus its children's, so a
  background picture behind text is checked around the text, not under it.
- **Very long pages.** The picture stops at 16,000 device pixels (a browser cannot draw taller in one piece).
  Below that only the descriptions are compared, and the result says where the picture stopped. More than
  2,500 visible elements: the rest are not described, and the result says so.
- **Pairing is a judgement.** A paragraph that was rewritten entirely is reported as one removed and one
  added, not as changed. A list that was reordered is reported as moves, or as removals and additions when
  many items changed place at once.
- **Windows.** Edge is restarted with an empty profile for each version. The description and the picture are
  taken with the scrollbar out of the way (it would otherwise be drawn over the right edge of the picture);
  the conditions stamp still gives the real scrollbar width, and the page is laid out for it.
- **Results are public**, as for every batch run (`results` branch). There is no private channel for batch
  runs yet; use a private session for pages that must not be published.

## Proof

Every run below was made by this command on GitHub's machines on 21 December 2026, through
`bridge.py compare`, from a sandbox that could reach the two versions only this way.

| What was compared | On | Found | Machine time |
|---|---|---|---|
| Two published versions of one public page: `docs.python.org/3.12/library/secrets.html` and `.../3.13/...` | Linux, Chromium, desktop | 46 changes: 13 added, 7 removed, 26 changed | 53 s (desktop and phone together) |
| The same two | Windows 11 generation, real Edge 159, desktop | **the same 46**: 13 added, 7 removed, 26 changed | 70 s |
| The same two | Linux, Chromium, phone (393 px wide) | 45 changes: 13 added, 7 removed, 25 changed | |
| That page against itself | Linux: Chromium, WebKit, Firefox | No differences found, in each | 119 s (three browsers) |
| That page against itself | Windows, real Edge, laptop at 125% | No differences found | 80 s |
| Two folders sent with the job (`engine/test-pages/compare/`, six known changes) | Windows, real Edge, laptop at 125% | exactly the six; the paragraph drawn 0.4 px off not counted; the visitor number listed apart | 60 s |
| Two commits of one file: `01db42a:engine/test-pages/index.html` and `5cf9cf8:...` | Linux, Chromium, desktop and phone | 1 change: "Added: the box div#below" | |

Machine time is the whole run on GitHub (install, both versions, the comparison, publishing). Add the wait for
a machine and the download.

**It reads like the real difference.** On the public page the list says, among others: the title and the
navigation went from 3.12.16 to 3.13.18; three function signatures lost their square brackets
(`[nbytes=None]` became `nbytes=None`, three times: "Removed: the text “[”", "Changed: the text “nbytes”:
text “nbytes=None” → “nbytes”", "Added: the text “=”", "Added: the text “None”"); three paragraphs "If
nbytes is not specified or None, DEFAULT_ENTROPY is used instead." were added, and the sentence they replace
was cut from the paragraph above each; a "Note" box was removed; the word `secrets` went from blue to black
in six places; a link now points to an archived copy; the footer's "Last updated" date differs. Linux and
Windows agree on every one of them.

The two-commits result is what `git diff 01db42a 5cf9cf8 -- engine/test-pages/index.html` shows: the commit
added one visible element, `<div id="below">` (and a menu that is hidden, which is rightly not listed).

After the public page, marked (a part of `after-marked.jpg`; brown ~ changed, green + added, blue > moved):

![The after version of the public page with each change framed and numbered](compare/public-after-marked.jpg)

Before, marked (what was changed or removed, where it was):

![The before version of the public page with what changed or was removed framed and numbered](compare/public-before-marked.jpg)

The test pages in real Edge on Windows at 125%, after and before:

![The after version of the test page in Edge on Windows](compare/windows-after-marked.jpg)
![The before version of the test page in Edge on Windows](compare/windows-before-marked.jpg)

Two of its close-ups (`changes/03.jpg`: the button's background; `changes/04.jpg`: a picture with the same
address and size whose content changed):

![Close-up of change 3: before on the left, after on the right](compare/windows-change-03.jpg)
![Close-up of change 4: before on the left, after on the right](compare/windows-change-04.jpg)

**What the first real run taught.** The first comparison of the public page listed 57 changes on Windows, 13
of them "looks different" that were not: text that sat a fraction of a pixel elsewhere, coloured differently
at its edges by ClearType. It also listed boxes as "narrower" because a link inside them had new words, and
paired `[` with `nbytes` because both came first. The rules under "What does not count" and "How it decides"
are what came out of that; each has a check in the self-test.

**Files sent with a job are gone afterwards.** Five of these runs sent files on a branch `bj-<label>`. After
the runs, `git ls-remote --heads origin 'bj-*'` lists none.

## Self-checks

`engine/selftest-compare.mjs` runs on every change, in Chromium, WebKit and Firefox on Linux and in real
Edge on Windows 10 and 11: two versions of a test page with six known changes (each must be found, once,
under the right name, with the old and the new value), a paragraph drawn 0.4 px off (must not count), a
number the page makes up on every load (must be listed apart), a version against itself (must be "No
differences"), the rules above one by one on made-up pictures and descriptions, and the rules for sent files
(nothing outside `before/` and `after/`, no links, no path on the machine).

The weekly self-check (`before-after` in its report) runs the same on that week's machines and then compares
the two published versions of the public page above; if it breaks, the issue it opens names this item.
