# Page health

What a careful person with the developer tools open would notice while using a page, reported with every result,
beside the picture:

```
errors          console errors, uncaught script errors, requests that failed, answers with an HTTP error status
load            how long the page took: first byte, DOM ready, load, first paint, largest paint; requests and bytes
accessibility   an automated scan: which rules the page breaks, worst first, and on which elements
```

It is **off unless asked for**. A session or job that does not ask is not watched, nothing is put into its pages,
and its results are what they were.

## Asking for it

```bash
# a live session: health with every step from the start
python3 client/bridge.py session start --url https://example.org --health --no-brief "health check"

# ...or later, in a session that was started without it (errors are then counted from that step on)
python3 client/bridge.py session do health

# a batch run: health.json for each page, browser and device, and a line in the summary
python3 client/bridge.py run --url https://example.org --health --no-brief "health check"
python3 client/bridge.py run --url https://example.org --health --os windows --no-brief "health check"
```

In a job file it is `"health": true` (see [job-spec.md](job-spec.md)); the `deep` preset includes it.

## What a step says

Each step's result gets one line, then the entries behind it:

```
[2] goto ok (1840ms)
  page: A broken page | https://example.org/broken
  health: 1 console error, 1 uncaught script error, 1 failed request, 1 HTTP error since the previous step; loaded in 310 ms (first byte 40 ms, first paint 180 ms, largest paint 180 ms, 5 requests, 12 KB); accessibility: 4 rules broken on 6 elements (2 critical, 2 serious)
    uncaught script error: BOOM-uncaught  [https://example.org/broken:3]
    console error: BOOM-console 42  [https://example.org/broken:3]
    failed request: GET https://api.example.org/nothing: net::ERR_CONNECTION_REFUSED
    HTTP error: 404 GET https://example.org/missing.png
    critical: Images must have alternative text [image-alt] on 1: img[src$="dot.png"]
    critical: Form elements must have labels [label] on 1: #nolabel
    serious: Elements must meet minimum color contrast ratio thresholds [color-contrast] on 1: p
    serious: <html> element must have a lang attribute [html-has-lang] on 1: html
```

The result (`result.json`, under `health`) holds the numbers and the first 8 entries of each kind; `health.json`
beside the picture holds every entry, the conditions the step ran under, and the scan in full: for each broken
rule, the elements, their markup and why each fails.

### Errors

- Counted **from one step to the next**: a step's report covers everything since the previous report, so what
  went wrong between two steps (a timer, a late request) belongs to the later one. `session` beside it is the
  count for the whole session.
- Watched in **every window** of the browser, the ones a page opens included.
- Each entry has its text and where it came from (file and line), or the request's method, address and status
  or failure.
- **Not counted**, and said so in the line when it happens:
  - a request the tool stopped itself because it sends data (sessions block those unless started with
    `--allow-writes`), and the browser's console line about it;
  - a request the browser gave up because nobody wanted the answer any more: the page moved on, a link turned
    into a download, a video was paused;
  - the browser's own console line about a request that is already listed as failed or as an HTTP error (the
    same thing said twice).
- Console **warnings** are not reported, only errors.

### Load

Reported with the step that brought a new page (a `goto`, a click on a link, the start of the session), not with
steps that stay on it.

| | |
|---|---|
| first byte | when the first byte of the page's answer arrived |
| DOM ready | when the page's markup was read and its scripts had run (`DOMContentLoaded`) |
| load | when the page and what it needs (pictures, styles) had loaded |
| first paint | when the first text or picture was drawn (first contentful paint) |
| largest paint | when the largest text or picture of the first screen was drawn, as it stood when the page had loaded (the tool scrolls through a page afterwards to make late pictures load, which is left out) |
| requests, bytes | how many requests the page made and how many bytes came over the network for them |

These are the browser's own record (its Navigation Timing and Paint Timing), on the machine that ran it: a GitHub
machine in a data centre, on a fast connection, with an empty cache. **They compare one version of a page with
another under the same conditions; they are not what a person on a phone connection waits.** What a browser does
not report is named under `notMeasured` (not every browser reports a largest paint, for example) and not left
out silently.

### Accessibility

[axe-core](https://github.com/dequelabs/axe-core) (pinned with the engine) with its rules for WCAG 2.0, 2.1 and
2.2 at levels A and AA, and its best practices. For each broken rule: what it is, how serious axe rates it
(critical, serious, moderate, minor), on how many elements, and the first three of them.

- The page is scanned **as it is at the end of the step**: an open menu or dialog is scanned open.
- It is scanned again **when its address changes** (a new page, or a page that changes its address without
  loading anew). A step that stays on the same address repeats the numbers and says which step they are from;
  `health` scans the page again as it is now (after opening a panel that does not change the address).
- The scanner is handed to the page through the browser's own channel, so a page whose content security policy
  forbids inserted script is scanned all the same, and it is taken out again after the scan: no element is added
  to the page and nothing of it stays.
- A window that shows a file and not a page (a PDF, plain text) is not scanned, and the result says so.

**An automated scan finds only part of what makes a page hard to use**: whether alternative text is right, whether the reading order makes sense, whether a control can
be used with a keyboard are for a person. "No rule broken" is not "accessible", and every result says so.

## What is never published

A page's errors and markup are the page's own content. In a session that is **signed in** and whose results are
**public**, health gives numbers, kinds and places, and leaves out what could hold something of the account:

- the text of console messages and script errors (their file and line stay);
- what follows `?` in the address of a failed request (its method, host, path and status stay);
- the selectors and markup of the elements that break an accessibility rule (the rule and the count stay).

The result says so (`withheld`). A private session (`--private`) gets all of it, because its results reach only
the client. As everywhere, a value typed with `secret:NAME`, and the sign-in cookies that follow, are searched
for in everything a step writes before it leaves the machine.

Nothing of a health report is written to a run's log.

## Batch runs

`"health": true` in a job (or `run --health`) writes `health.json` for each page, browser and device, and one
line under it in `summary.md`:

```
- Page health: 1 console error, 1 HTTP error; loaded in 420 ms (first byte 60 ms, ...); accessibility: 3 rules broken on 9 elements (1 critical, 2 serious)
```

The load and the scan are of the page as it loaded, before any step; the errors are those of the whole run on
that page, its steps included. `network.json` is written as before for every job, from the same watching, so the
two never disagree; requests the browser cancelled are now counted apart (`cancelledRequests`) instead of among
the failed ones. `a11y.json` (the `a11y` option) is the same scan in full.

On Windows (`"os": "windows"`), each page and PC gets one `health.json`, and each step keeps its own report
beside its picture (`steps/NN-health.json`).

## Conditions

Health is measured under the conditions the step ran under, and those are in the result (`conditions`) and in
`health.json`: which browser and version, which system, which device or PC, what was real and what was emulated.
The code is one module ([engine/health.mjs](../engine/health.mjs)) used by Linux sessions, Windows sessions and
both kinds of batch run; modes added later use it the same way.

## What it does faithfully

- The errors are the browser's own: what its console and network record, in the browser the session runs (real
  Microsoft Edge on Windows; Chromium, Firefox or WebKit on Linux).
- The load times are the browser's own record of that load.
- The scan is of the real page in that browser, at that window size, in the state the step left it in.

## What it cannot do, and where it approximates

- **Load times are a data centre's**, not a phone's on mobile data or a laptop's on hotel Wi-Fi. They are for
  comparing, not for quoting to a customer.
- **Only errors the browser reports are seen.** A page that catches its own errors and shows "Something went
  wrong" has no console error; that is in the picture, not in health.
- **The first 400 events of a session are kept**; beyond that they are still counted and the result says how
  many were dropped.
- **An accessibility scan is not an audit** (see above). Frames of other sites inside a page are scanned as far
  as the browser lets a script into them, at most 20 frames.
- **A scan that takes more than 25 seconds is given up** and the result says so; the page may stay busy with it
  for a while.
- **WebKit on Linux is not Safari** and reports fewer timings; real Safari comes with the iPhone and Mac modes.
- **Requests a page's service worker makes on its own** are reported when they fail, but are not in a page's
  request and byte numbers.

## Proof

All of this ran on GitHub's machines on 22 December 2026, against public pages.

### In a live session

A public session in Chromium on Linux, started with `--health` at `https://example.com/`, then three pages with
known faults. Each line is the step's own, as the client printed it:

| Page | What health said |
|---|---|
| `https://example.com/` | no errors since the session started; loaded in 91 ms (first byte 63 ms, first paint 84 ms, largest paint 112 ms, 2 requests, 2 KB); accessibility: 3 rules broken on 9 elements (3 moderate) |
| `https://the-internet.herokuapp.com/javascript_error` (a practice page that throws on load) | 1 uncaught script error since the previous step; loaded in 517 ms (...); accessibility: 4 rules broken on 4 elements (1 serious, 3 moderate). The error: `Cannot read properties of undefined (reading 'xyz')  [https://the-internet.herokuapp.com/javascript_error:8]` |
| `https://the-internet.herokuapp.com/broken_images` (two pictures that do not exist) | 1 failed request, 2 HTTP errors since the previous step; loaded in 995 ms (..., 16 requests, 1.2 MB); accessibility: 3 rules broken on 5 elements (1 critical, 2 moderate). The HTTP errors: `404 GET .../asdf.jpg`, `404 GET .../hjkl.jpg`; the failed request is the page's own tracking call to a host that does not resolve; the critical rule is `image-alt` on three pictures |
| `https://www.w3.org/WAI/demos/bad/before/home.html` (the W3C's demonstration of an inaccessible page) | 1 console error, 1 HTTP error (1 cancelled by the browser, not counted) since the previous step; loaded in 196 ms (..., 42 requests, 120 KB); accessibility: 8 rules broken on 69 elements (2 critical, 4 serious, 2 moderate) |

The eight rules on the W3C page, worst first: pictures without alternative text (33), a select without a name,
links without text (7), low contrast (2), touch targets under 24 px (2), no `lang` on the page, content outside
landmarks (22), no main landmark. Missing alternative text, links and form controls without a name and the
missing language are faults the W3C built into that page on purpose.

The same pages in **real Microsoft Edge** (Windows Server 2025, Edge 159.0.4402.55, conditions all real) gave
the same errors and the same eight rules on 69 elements; the load times differ, as they do between two machines
(the W3C page: 334 ms in Edge, 196 ms in Chromium on Linux).

![The W3C's inaccessible demonstration page in real Edge; health reported 8 broken rules on 69 elements beside this picture](health/edge-inaccessible-demo.jpg)

### In a batch run, in three browsers and two sizes

One job with `"health": true`, two pages, Chromium, Firefox and WebKit, desktop and mobile (12 `health.json`
files, one line each in the summary):

| Page | Chromium | Firefox | WebKit |
|---|---|---|---|
| the W3C page, desktop | 1 console error, 1 HTTP error; loaded in 218 ms; 8 rules on 69 elements | 1 failed request, 1 HTTP error; loaded in 341 ms; 8 rules on 70 elements | 1 console error, 1 HTTP error; loaded in 323 ms; 8 rules on 69 elements |
| the script-error page, desktop | 1 uncaught script error; loaded in 519 ms; 4 rules on 4 elements | 1 uncaught script error; loaded in 497 ms; 4 rules on 4 elements | 1 uncaught script error; loaded in 478 ms; 4 rules on 4 elements |

The mobile sizes gave the same counts. The browsers differ where browsers differ: the W3C page asks for a script
that its server answers with "not found"; Chromium and WebKit refuse it with a console error, Firefox reports
it as a failed request. All three reported first and largest paint on these pages.

### Nothing that should stay private is published

`engine/selftest-health.mjs` signs in to a local account page whose console error, script error, failed
request (with a token after `?`) and markup all carry known marker texts, once with public and once with private
results:

- public: the three errors are counted and placed (the account page and its line, `/api/orders`), the scan's rules and counts are
  given, and no file the session wrote contains a marker text or the token;
- private: all of them are there in full;
- neither the password nor the sign-in cookie is in anything either session wrote.

It runs in Chromium, Firefox, WebKit and real Edge on every change.

## Self-checks

- `engine/selftest-health.mjs` runs on every change, in Chromium, Firefox and WebKit on Linux and in real Edge on
  both Windows machines: a local site with known faults (each kind of error once, a late server, known broken
  rules, a strict content security policy, an address change inside a page, a request the tool blocks, a
  cancelled request, a download, a second window), a session that did not ask, a signed-in session with public
  and with private results, and a batch job.
- The weekly self-check (`health`) runs that test and then visits public pages on both Windows machines: one that
  is fine, a practice page with a script error, one with missing pictures, and the W3C's demonstration of an
  inaccessible page. It reports which part broke.
