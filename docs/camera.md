# A camera for pages that ask for one

The machines that run the browsers have no camera, so a page that asks for one (a barcode scanner, a video call,
a photo for a profile) could only ever show its "no camera" state. A session can now give it one: a stand-in that
shows a picture, a short video, or a barcode made on the spot, and that you can change at any moment, also while
the page is filming.

```bash
python3 client/bridge.py session start https://example.org/scan --device mobile --camera barcode 4006381333931
python3 client/bridge.py session do 'tap "Scan" until "4006381333931"'      # the page films and reads it
python3 client/bridge.py session do 'camera label.jpg'                      # a picture of yours instead
python3 client/bridge.py session do 'camera barcode 4006381333931 blurred'  # the same code, out of focus
python3 client/bridge.py session do 'camera deny'                           # the person says no
```

It works the same in Chromium, Firefox, WebKit and real Edge on Windows. Sessions that do not use it are not
touched: nothing is put into their pages.

## The `camera` step

| | |
|---|---|
| `camera FILE` | A picture (PNG, JPEG, WebP, GIF, SVG) or a short video (WebM; MP4 where the browser can play it), from your side or a web address, up to 6 MB. A picture fills the frame, as if the camera were pointed at just that. |
| `camera barcode DIGITS` | Makes the barcode: EAN-13 (13 digits), UPC-A (12) or EAN-8 (8), shown as a label on a table. One digit fewer and the check digit is worked out; a wrong check digit is refused with the right one named. For QR and other codes, give a picture of one. |
| `camera A B` or `camera barcode N1 N2` | Two things in view at once. |
| `blurred` `dim` `glare` `tilted` `curved` `damaged` `moving` `far` | How it is held in front of the lens: out of focus, in poor light, with a lamp mirrored in it, turned, wrapped round a can, scratched and torn, moving about, small in the frame. Add to any of the above, or alone (`camera dim`) to change the current one; several at once work. `blurred=2` is twice the usual amount; `plain` takes them all away. |
| `camera allow` `camera deny` | The answer to the browser's "allow this page to use the camera?". |
| `camera ask` | Leaves the question open: the page waits, as it does while a person reads the prompt, until `camera allow` or `camera deny`. |
| `camera none` `camera busy` | A device with no camera; a camera that another app is using. |
| `camera` | What the camera shows and what the page is doing with it. |

`session start --camera ...` takes the same words, so the camera is there before the page loads. A session started
without it gets one with its first `camera` step.

A step that touches the camera, or in which the page does, says so:

```
  camera: the page is allowed the camera; it shows a made EAN-13 barcode 4006381333931; the page is filming (480x640)
    - the page asked for the back camera
    - it got Back Camera, 480x640 at 30 frames a second
```

and every result's conditions stamp carries `camera shows a made EAN-13 barcode 4006381333931 (emulated)`, or
`camera denied (emulated)`, so no picture can be mistaken for one taken with a real camera.

Use `until` to wait for what the page does with it: `camera barcode 4006381333931 damaged until "Scanned" within=5`
ends when the word appears, and says so when it does not.

## What it reproduces faithfully, and what it cannot

Faithful:

- **The page's own request.** The page calls the browser's camera function with its own wishes and gets a real,
  live video stream back, at 30 frames a second, of the size it asked for. Its `<video>`, its canvas and its
  barcode library work on that stream as on any other. Proven with an open-source barcode library reading the
  made codes (below).
- **A phone's two cameras.** On a phone-sized device there is a "Back Camera" and a "Front Camera", and a page
  that asks for the back one (`facingMode: environment`) gets it. A phone held upright gives an upright frame. On
  a desktop device there is one camera that faces nowhere in particular, and a page that insists on the back
  camera fails, as it does on a laptop.
- **The answers a person can give**, with the same error the browser reports for each: denied
  (`NotAllowedError`), no camera (`NotFoundError`), camera in use (`NotReadableError`), no such camera
  (`OverconstrainedError`), and the wait while the question is open. What the page can find out about cameras
  before and after it is allowed (the list of devices, the permission state) follows the same rules.
- **A page that changes its mind while filming.** Scanner pages often ask for the wide shape or a larger picture
  once they have the camera. They get the nearest a camera has, whole and upright on a phone held upright (360
  points across for the wide shape, as Chrome on a phone gives), and the result says so. A made barcode is drawn
  with bars a whole number of points wide, so it stays readable at these sizes.
- **The camera taken away while in use.** `camera deny` or `camera none` while the page films ends its video
  and tells the page (the track's `ended` event), as when a person withdraws the permission.
- **A page that is not served securely** (http) gets no camera, as in every browser, and the result says why.
- **No two frames are the same** (a little sensor noise), as with a real camera.

It cannot:

- **It is not the browser's own camera path.** The stream is made inside the page (a canvas that is filmed). The
  page gets a real stream, but nothing that belongs to camera hardware: no torch, zoom, focus or exposure
  controls, and no high-resolution still photo. A page that inspects its camera functions closely could tell they
  have been replaced.
- **The browser's prompt itself is not shown.** It is not part of the page and these browsers do not draw one.
  What is reproduced is what the page experiences: waiting, allowed, denied.
- **Optics.** `blurred`, `dim`, `glare` and the others are picture effects, the same every time. They are not a
  lens hunting for focus, a sensor adapting to light, or a shaking hand. Use them to see what the page does when
  reading is hard or fails (does it say anything? does it offer typing the number?), not to measure how good its
  reader is. In a trial with a common barcode library the plain, dim, tilted, curved, moving and glare frames were
  read, and the blurred, damaged and far ones were not.
- **The built-in barcode reader of phones.** Chrome on Android has one (`BarcodeDetector`); the browsers here do
  not, as on any Linux or Windows computer. A page that relies on it takes its fallback here.
- **The microphone** is not stood in for. A page that asks for picture and sound gets the picture, and the result
  says so.
- **Videos** play only in formats the browser can decode: WebM in Chromium, Edge and Firefox; MP4 in real Edge.
  The result says when a video cannot be played.
- **A page that kept its own copy of the camera function** before the first `camera` step would not see the
  stand-in. Start the session with `--camera` to be sure.
- **The iPhone mode** (Apple's simulator) has no camera; batch runs have none either, except on Android.

**Real Android is different** (`session start --os android`, [android.md](android.md)): there the page gets the phone's own
camera through Android and Chrome, which films what these steps show, and the phone's own question comes first
(`answer "Allow while visiting the site"`). So the answers (`camera allow`, `camera deny`, `ask`, `none`, `busy`) belong to
the phone there and are refused as steps, and a page's own copy of the camera function films too.

Why not Chromium's own "use a file as the camera": tried, and it fits worse. It is missing from the headless
build these sessions use, it names the camera after the file's path on the machine, and it has no back camera, so
a phone page that insists on one fails with it. (It can be changed while running, by rewriting the file in place.)

Privacy: a file you give the camera travels like any file sent with a session: sealed through the private relay,
or, in a `--channel git` session, on the session's public branch until `session end --cleanup`. The client says
which when it sends one. A made barcode involves no file.

## Proof on public pages

On GitHub's machines, 23 December 2026, in live sessions at phone size (Chromium) started from this change's
branch with `--camera ask`, so that the question whether to allow the camera was open:

**A public scanner page, walked as a person would** (`https://scanapp.org/`):

- `camera barcode 4006381333931`, then `tap "Use camera"`: `the question whether to allow the camera is left
  open ... the page is waiting for the answer` / `the page asked for a camera`.
- `camera allow`: `it got Front Camera, 480x640 at 30 frames a second` / `the page stopped the camera` /
  `the page asked for a camera` / `it got Back Camera, 480x640` / `the page changed what it wants of the camera
  while filming; it now gets 360x640`. The picture shows the label inside the page's viewfinder, as on a phone
  held over a product.
- Held perfectly still in the middle, this page did not read the code within 15 seconds.
  `camera barcode 4006381333931 moving until "4006381333931"` (the slight movement of a hand): `there after
  0.5 s`, and the page shows "Scan Result / 4006381333931 / Barcode Format EAN_13".
- `camera deny` while it films: `the camera was taken from the page while it was filming (the permission was
  withdrawn): its video ended`. Opened again while denied, the page says "Camera unavailable. Check your browser
  permissions or choose an image." and films nothing; the stamp says `camera denied (emulated)`.

**A second public scanner page**, the live demonstration of another open-source reader
(`https://serratus.github.io/quaggaJS/examples/live_w_locator.html`): it asked for `the back camera at 640x480`,
got it, and read the still code a tenth of a second after being set to EAN codes.

What the proof changed: the first runs showed the scanner page an enlarged strip of the picture (its request for
the wide shape was answered by cutting the picture down), a hidden copy of the words "Use camera" was tapped
instead of the button on the screen, and a withdrawn camera went on filming. All three are corrected here and
have checks of their own. The address first planned for this proof (a library's demonstration page) no longer
exists; the weekly self-check uses the first page above.

**Real Edge on Windows** (Edge 159 on Windows Server 2025 and 2022, the weekly self-check's line, same first
page): `it got Camera (a stand-in), 640x480 at 30 frames a second`, the code was read as soon as the camera was
allowed, and the page denied the camera said "Camera unavailable" (since December 2026: "Camera access is blocked") and
filmed nothing.

The 45 checks on a test page that reads what it films pass in Chromium, Firefox, WebKit and real Edge.

## Start time

None added. Nothing is installed, and nothing is put into a page unless the session uses a camera. A `camera`
step takes about half a second: the time for the page to see a few frames of the change before the picture.

## Self-checks

- `engine/selftest-camera.mjs` (45 checks): a page that films and reads barcodes with a small reader of its own. Made codes
  read back from the stream (EAN-13, known patterns, check digits); what the camera shows changed while filming;
  each way of holding it; two codes at once; a picture and a video sent with the session; allow, deny, ask, none,
  busy; what a page can find out before and after; a frame inside a page; a session without a camera left alone.
  Runs on every change in Chromium, Firefox and WebKit, and in real Edge on Windows.
- The weekly self-check has the item `camera`: the same, then a public scanner page reading a made barcode
  through its own request for a camera, and the same page denied the camera.
