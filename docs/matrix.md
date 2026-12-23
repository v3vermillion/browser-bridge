# One page on several devices, side by side, and what an older iPhone lacks

A page that is fine on the phone in your hand can be broken on a smaller one. `matrix` opens the page the session
is on, once per device, and returns them next to each other.

```
python3 client/bridge.py session do <id> matrix
  matrix: 4 devices side by side in matrix.jpg: iPhone SE (3rd gen) 375x667, iPhone 15 Pro Max 430x739, Pixel 7 412x839, iPad (gen 7) 810x1080
    iPhone SE (3rd gen) (a small iPhone): 1 thing wider than the screen, 1 tap target under 44 px; the page is 37 px wider than the screen  [matrix/01-iphone-se-3rd-gen.jpg]
    iPhone 15 Pro Max (a large iPhone): 1 tap target under 44 px  [matrix/02-iphone-15-pro-max.jpg]
    Pixel 7 (an Android phone): 1 tap target under 44 px  [matrix/03-pixel-7.jpg]
    iPad (gen 7) (a tablet): nothing found on this screen (...)  [matrix/04-ipad-gen-7.jpg]
    what differs:
      - only on iPhone SE (3rd gen): 1 thing wider than the screen
      - only on iPhone SE (3rd gen) and iPhone 15 Pro Max and Pixel 7: 1 tap target under 44 px
      - the page is wider than the screen only on iPhone SE (3rd gen) (by 37 px): it scrolls sideways there
  an older iOS: on an iPhone that stops at iOS 15, 2 things this page uses are missing: the popover attribute (iOS 17), container queries (@container) (iOS 16)
```

| Step | |
|---|---|
| `matrix` | A small iPhone (iPhone SE, 3rd generation), a large one (iPhone 15 Pro Max), an Android phone (Pixel 7) and a tablet (iPad), plus the older-iOS list. |
| `matrix "iPhone 8" "Galaxy S24" laptop` | Any devices the session knows (`mobile`, `android`, `tablet`, `laptop`, `desktop`, or a Playwright device name), up to 8. |
| `matrix ios=16` | The older-iOS list against another iOS version (15 unless given); `ios=0` leaves the list out. |
| `compat` \| `compat ios=16` | Only the older-iOS list, for the page as it is now. No page is reloaded. |

What comes back:

- **`matrix.jpg`**: all the devices in one picture at their true relative sizes, each under its name and window size.
- **One picture per device** (`matrix/01-….jpg`), the first screenful.
- **The layout check for each device** in words (the same check every look gets, [layout.md](layout.md)).
- **What differs**: what the check found on some devices and not on others, and where the page is wider than the
  screen. This is the line to read first.
- **An older iOS, in words** (below).

Afterwards the session is back on the device it was on, at the same address. The page was loaded again on the way:
what was typed into it or scrolled is gone, and the result says so. Sign-in, blocked writes, hidden secrets and the
conditions in force (dark colours, a slow connection, text size) hold on every device of the matrix. They are in
force from the first moment of each page (a page does not load at the normal text size and then grow), and they are
still in force afterwards. Where one cannot hold on a device, that column says so (`not on this device: text size
150% does not hold on this device ...` under a laptop).

## An older iOS

An older iOS cannot be run on these machines: every browser here is a current one. What can be told is which of the
features the page uses came to Safari on the iPhone later than a given iOS. `matrix` and `compat` read the page's own
style sheets and markup and compare them with MDN's browser-compat-data (version 8.1.14, December 2026): about forty
features, among them `:has()`, container queries, nested rules, `dvh` units, `<dialog>`, `popover`, `text-wrap:
balance`, `light-dark()`, anchor positioning, and properties that older Safari only knows with a `-webkit-` prefix
(`backdrop-filter`, `user-select`, `hyphens`). A prefixed twin next to the plain form counts as covered.

The list says which iPhones are stuck where (iPhone 6s, 7 and the first SE at iOS 15; iPhone 8 and X at iOS 16;
iPhone XS and XR at iOS 18), and for some features what a person sees without them (a `<dialog>` that is always
open, a sheet that drags the page behind it).

## Faithful, and not

| | |
|---|---|
| Each device's window size, pixel ratio, touch, and the name the browser gives the site | **Emulated**, the same as `device NAME`: a page lays itself out as it does there. |
| The browser engine | **Not the device's.** An iPhone column is Chromium (or the session's browser) at an iPhone's size; what only Safari does differently is not in the picture. The real iPhone mode is for that. |
| An older iOS | **A list, not a picture.** It names features the page uses that are missing there. It cannot say what the page then looks like (that depends on the page's fallbacks), does not look at scripts, and does not see styles a script adds later. A style sheet that could not be read is named. |
| The notch, home bar, on-screen keyboard | Not drawn in a matrix (a session with a text field in use draws the keyboard; see [keyboard.md](keyboard.md)). |
| What is below the first screenful | Not in the matrix. `device NAME` then `tour` for one device's whole page. |
| Windows + Edge, an installed web app | `matrix` is refused there in words: the Windows mode has one real screen (`device` changes it), and an installed app stays in its own window. |

**Time:** about 2 seconds per device on a small page (9 s for the four on the test page, on a GitHub-sized machine a
little more); a session that never uses `matrix` or `compat` runs none of this.

For recorded jobs (`run`), a job's `devices` list already gives one result per device
([job-spec.md](job-spec.md)); `matrix` is the same idea for a live session, in one step and one picture.

## Proof on a public page

Run from this change's branch on GitHub's machines (Chromium 153 on Linux, private sessions), on `https://en.wikipedia.org/wiki/Barcode`, the session at iPhone size.

**`matrix`** (18 s for the four devices on this page):

```
matrix: 4 devices side by side in matrix.jpg: iPhone SE (3rd gen) 375x667, iPhone 15 Pro Max 430x739, Pixel 7 412x839, iPad (gen 7) 810x1080
  iPhone SE (3rd gen) (a small iPhone): 6 tap targets under 44 px  [matrix/01-iphone-se-3rd-gen.jpg]
  iPhone 15 Pro Max (a large iPhone): 6 tap targets under 44 px  [matrix/02-iphone-15-pro-max.jpg]
  Pixel 7 (an Android phone): 5 tap targets under 44 px  [matrix/03-pixel-7.jpg]
  iPad (gen 7) (a tablet): 10 tap targets under 44 px  [matrix/04-ipad-gen-7.jpg]
  (the session is back on mobile, at the same address (the page was loaded again: what was typed into it or scrolled is gone))
an older iOS: on an iPhone that stops at iOS 15, 2 things this page uses are missing: content-visibility (iOS 18), overflow: clip (iOS 16)
```

The picture shows the four next to each other at their relative sizes. It also shows something the words alone would not: on that day the two iPhones got the site's donation banner over the article and the Pixel and the iPad did not.

**`compat ios=16`**: `on an iPhone that stops at iOS 16, 1 thing this page uses is missing: content-visibility (iOS 18)`, in 56 ms, nothing reloaded.

**With a condition in force** (`textsize largest`, then `matrix "iPhone SE (3rd gen)" "Galaxy S24" laptop ios=0`):

```
  iPhone SE (3rd gen) (a small iPhone): 3 tap targets under 44 px
  Galaxy S24: 2 texts cut off, 3 tap targets under 44 px
  laptop: 10 tap targets under 24 px
    not on this device: text size 200% does not hold on this device: only the text of a phone or tablet in Chromium can be enlarged (here: zoom)
  what differs:
    - only on Galaxy S24: 2 texts cut off
```

The phones' columns show the page with its text twice as large; on the 360 px wide Galaxy S24 the banner's three buttons no longer fit their row, which is the kind of difference the step is for. Afterwards the stamp still says `mobile (emulated) | window 393x659 (emulated) | ... | text size 200% (approximate)`. `device laptop` then says `text size 200% does not hold on this device ...; it is no longer in force`.

**Two faults found by this proof and corrected with it**: after a matrix with a laptop in it the session's text size was gone without a word; and every page of the matrix was reported as jumping "without being touched", because its text was enlarged only after it had loaded. Conditions are now in force from each page's first moment and are kept through the matrix; what cannot hold on a device is said, in the matrix and after `device`. Four new checks fail without the correction.

What the between-steps report lists for a matrix step comes from the pages loaded on the way, on any of its devices (here: the banner pushing the article down as it came in).

## Self-check

`engine/selftest-matrix.mjs` (in every browser, on each push) and the weekly check's `matrix` line, which runs the
test page and a public page (`CHECK_MATRIX`) on the four devices.
