# Nothing missed between steps

A step returns a picture of the page when the step ends. A person watching the phone sees more: the message that
slid in and was gone two seconds later, the spinner, the number that was wrong for a moment. A live session
watches the page the whole time, also while it waits for the next command, and tells with the next result what
came and went, with a picture of each:

```
came and went        something appeared on the screen and was gone again before a picture showed it: a toast
                     ("Added. Undo"), a spinner, a banner. With how long it was there, and a picture taken then
went by itself       something that was in the last picture and has gone since without the page being touched,
                     with how long it stayed (2 s is not long to find and tap "Undo")
text shown only      a text that was there only in between: "Saving…" between "Save" and "Saved"; a price that
in between           read "0.00" before the real one arrived, with what it became
there at first       something the page showed when it loaded and then took away: a placeholder, a flash of the
                     wrong content
the layout jumped    the page moved without being touched, by how much, what moved, and what appeared just
                     before (the likely cause). Chromium and Edge; other browsers do not report this
takes turns          several things shown one after another in the same place (a carousel): one line
keeps changing       a text that changes for ever (a clock, a counter): one line, not one per change
```

It is on in every live session, in every browser and in real Edge on Windows. `session start --no-between` turns it
off. Nothing is installed or started for it; a step that has nothing to report says nothing.

## What a step says

```
$ python3 client/bridge.py session do 'tap "Add to basket"'
  between: 1 thing came and went
    - came and went: a loading indicator (span.spinner[role=progressbar]) at 16,260, 30x30 px, on the screen
      for 0.4 s, during this step; picture: between/01.jpg
$ python3 client/bridge.py session do 'tap Save'          (sent three seconds later)
  between: 1 text was shown only in between, 1 thing from the last picture has gone
    - went by itself: "Added to basket Undo" (message, div.toast[role=status]) at 16,597, 361x46 px was in the
      picture of step 2 and has gone, 2.2 s after it appeared
    - text shown only in between: "Saving…" (button#save) at 140,114, 120x48 px for 0.5 s, then "Saved";
      during this step
```

Each line says what it was (its words, the kind where the page states one: a message, a loading indicator, a
panel), the element, where on the screen, for how long, and when: `during this step`, or `1.8 s after step 4` for
what happened while the session was waiting. Pictures are in the step's folder under `between/`, at most ten per
step. In the result they are `between.events` (`kind`, `element`, `what`, `text`, `box`, `shownMs`, `picture`,
`words`), with `between.line` as the summary.

To wait for something expected instead of finding out afterwards, use `until` ([layout.md](layout.md)):
`tap 5 until "Added"` ends when the word is there, and what came and went on the way is reported with it.

## What it reproduces faithfully, and what it cannot say

Faithful:

- **What came and went, and for how long.** The page itself is watched from before its own scripts run: every
  element added, removed, shown or hidden, every text changed. Times come from the page's own clock, checked ten
  times a second, so they are right to about a tenth of a second.
- **The picture is of the moment.** It is taken when the thing appears, not afterwards, and kept only if the
  thing had gone by the time the step's own picture was taken.
- **Only what could be seen.** Something that appeared below the part of the page on the screen, or stayed
  transparent, is not reported.

It cannot say:

- **Anything shorter than a picture takes** (about a tenth of a second) is told in words, with `gone before a
  picture could be taken`. Something that flashes for a single frame between two checks may be missed entirely.
- **Things that are drawn, not built**: a spinner painted on a canvas, a video, a CSS animation that moves or
  recolours something that stays in place. For those, record the step (`watch`, `frames`; [sessions.md](sessions.md)).
- **Embedded frames and the inside of web components** are not watched; a component appearing or going as a
  whole is.
- **What a step itself took away** is not listed (a sheet it closed, a view it left): the picture shows that. A
  message or loading sign from the last picture is listed whenever it goes.
- **Layout jumps** are the browser's own measure, which only Chromium and Edge have; in Firefox and WebKit the
  result says they are not measured. A jump lists up to four things that moved.
- **Busy pages** are cut short, and the result says so: sixty things followed at once, ten pictures and ten lines
  per step.
- **Batch runs** take one set of pictures per page and do not watch in between; use `watch` in a job for a
  recording of a moment.

Privacy: once a secret or a saved sign-in is in use in a session, **no picture is taken between steps** (a
password shown for a moment could be in it); what came and went is still told in words, and those pass through the
same removal of secret values as every result. Pictures between steps travel the same way as the session's other
pictures: only to you in a private session, public in a `--channel git` session.

## Proof on a public page

On GitHub's machines, 22 December 2026, on a public practice page that shows "Loading..." for five seconds after a
tap and then "Hello World!" (`https://the-internet.herokuapp.com/dynamic_loading/2`):

- **Live session, phone size, Chromium** (started from this change's branch):
  `session do 'tap "Start" until "Hello World!" within=20'` returned after 5.1 s with
  `between: 1 thing came and went` / `came and went: "Loading..." (loading indicator, div#loading) at 16,269,
  361x19 px, on the screen for 5.0 s, during this step; picture: between/01.jpg`. The picture shows the page with
  "Loading..." on it; the step's own picture shows "Hello World!".
- **Two steps instead of one**: `tap "Start"`, then a look seven seconds later:
  `between: 1 thing from the last picture has gone` / `went by itself: "Loading..." ... was in the picture of
  step 6.2 and has gone, 5.0 s after it appeared`.
- **Real Edge on Windows** (Edge 159 on Windows Server 2025, the weekly self-check's line): the same two reports,
  `on the screen for 5.1 s`, with the picture.
- The 25 checks on pages whose toasts, spinners, in-between texts and layout jumps are known in advance pass in
  Chromium, Firefox, WebKit and real Edge on Windows Server 2022 and 2025.
- **A later run found a fault**, since corrected: on one Windows machine the one-step report above came back
  empty. The loading sign goes at the very moment the awaited words come, and the watcher noticed things going
  only on its timer, ten times a second; when the step's picture and report were quicker than the timer, the sign
  passed as still being there. The end of a step now looks for itself, and a test page whose timers run three
  seconds late checks it.
- **A second fault, found by the installed-app proof** and corrected: a picture the watcher asked for at the very
  moment a page loads again (a reload, a redirect) is never answered by the browser. It waited out half a minute,
  and the step's own picture waited behind it: on a public web app every second start and one relaunch in three
  took 30 seconds instead of 2. The watcher's pictures now give up after a second and a half, a step's picture
  that gets stuck is asked for again, and the installed self-test opens an app five times and fails if any step
  waits.

## Start time

None added: nothing is installed or started for it. Measured on a page of 12,500 elements: 10 to 20 ms more per
step (a look 85 ms instead of 77, a tap 800 ms instead of 780), nothing more to open the page. A page load costs one
extra picture, taken while the step goes on.

## Self-checks

- `engine/selftest-between.mjs`: pages that do known things at known times (a spinner, a toast added to the page,
  a toast kept ready and shown by a class, "Saving…", a wrong first number, a late banner that pushes the page
  down), and things that must not be reported (a still page, the tool's own marks, scrolling, a sheet opened and
  closed by steps, what appeared and stayed), a clock and a carousel as one line each, no picture once a secret is
  in use, and the off switch. Runs on every change in Chromium, Firefox and WebKit, and in real Edge on Windows.
- The weekly self-check has the item `between`: the same pages, then a public practice page that shows
  "Loading..." for five seconds after a tap, once inside one step and once across two.
