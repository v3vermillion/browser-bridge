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
2. > Pushed along, nothing else about them changed: 10 elements 48 px down, from the heading “Spring sale” (h1) on (the mark is on the first).
3. ~ Changed: the paragraph “Everything is 25% off this week.” (p.lead): text “Everything is 20% off this week.” → “Everything is 25% off this week.”.
4. ~ Changed: the link “Shop now” (a.cta): background #0055aa → #d00000.
5. ~ Looks different: the image “A basket of spring flowers” (img#hero): the picture itself is different (same address, size and place in the page).
6. ~ Changed: the paragraph “Bright yellow, long lasting.” (p#daff): text colour #444444 → #006600.
7. − Removed: the paragraph “Free returns for 30 days.” (p#old), 720×24 px.
8. > Pushed along, nothing else about them changed: 3 elements 8 px down, from the paragraph “Visitors today:” (p) on (the mark is on the first).

Not counted, because the same differed between two loads of the before version (the page changes by itself there):
- Changed: the text “514432998” (span#count): text “645632049” → “514432998”.
```

## How it decides

Each version is read twice over: as a **description** (every visible element: what it is, its text, place,
size, colours, font, border, picture address, ticked or disabled) and as a **picture** (lossless, whole page).

1. Elements of the two descriptions are paired: first those with the same kind and text in the same order,
   then, in the gaps between them, those of the same kind that resemble each other most (a reworded sentence,
   a renamed button). What has no partner was **added** or **removed**.
2. For each pair the descriptions are compared: text, size, each style. A difference is **changed**, with the
   old and the new value.
3. For each pair whose description is the same, the two pictures are compared at the element's own place in
   each (so an element that was pushed down is compared with itself, not with what now stands where it was).
   A difference is **looks different**: a picture file with new content at the same address, a canvas, a web
   font that loaded differently, anything the description cannot say.
4. An element that is the same but in another place **moved**. When three or more moved by the same amount
   they were pushed along by something else, and get one line together rather than one each.

## What does not count

- **Smoothing.** Browsers blur the edges of letters and lines, and may draw the same thing a fraction of a
  pixel off from one load to the next. At an edge, that changes a pixel by at most half the edge's height and
  leaves it a blend of the colours around it; a pixel counts only when it differs by more, or shows a colour
  that was not there. A place or size differing by one pixel is ignored, and a spot must differ clearly (three
  such pixels in an 8x8 px cell, or 10 of 255 levels on average).
- **What the page changes by itself.** The before version is loaded twice. Whatever differs between those two
  loads (a clock, a rotating banner, a visitor count, an advertisement) is taken out of the count and listed
  apart under "Not counted", so it is still visible. `--once` skips the second load: faster, and such parts
  then count as changes; the result says so.
- **A box that only grew because of what is inside it**, and the page itself getting taller: the cause is
  listed, the consequence is not. The page's old and new size are in `changes.json`.

Animations are stopped and the page is scrolled through once before it is read, as for every batch capture, so
lazy pictures are loaded and nothing is caught mid-movement.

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

PROOF_GOES_HERE

## Self-checks

`engine/selftest-compare.mjs` runs on every change, in Chromium, WebKit and Firefox on Linux and in real
Edge on Windows 10 and 11: two versions of a test page with eight known differences (each must be found,
once, under the right name), a paragraph drawn 0.4 px off (must not count), a number the page makes up on
every load (must be listed apart), a version against itself (must be "No differences"), and the rules for
sent files (nothing outside `before/` and `after/`, no links, no path on the machine).

The weekly self-check (`before-after` in its report) runs the same on that week's machines and then compares
two published versions of one public page; if it breaks, the issue it opens names this item.
