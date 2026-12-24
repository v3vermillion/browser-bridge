# Files in and out

A session catches whatever a page downloads and returns it with the step, and puts a file you give it into a
page. Nothing has to be switched on, and a step that downloads nothing waits for nothing.

```bash
# out: any step that makes the browser download something returns the file with that step
python3 client/bridge.py session do click "Export"
python3 client/bridge.py session do download "Download backup"         # click, and wait for the file
python3 client/bridge.py session do download https://example.org/report.pdf   # an address, with the browser's cookies
python3 client/bridge.py session do save                               # the file the window is showing (a PDF in Edge's viewer)

# in: a file from this computer, or a web address
python3 client/bridge.py session do upload backup.json                 # the page's file field, or the chooser it opened
python3 client/bridge.py session do upload "Choose file" photo.jpg     # a field, its label, or a button that opens a chooser
python3 client/bridge.py session do upload selector=#files a.csv b.csv # several, into a field that takes several
python3 client/bridge.py session do upload "Drop files here" scan.pdf drop=1   # an area that only takes dropped files
```

On real iPhone Safari (`--os ios`) the same `download` and `upload` work: Safari's own question "Do you want to
download ...?" is answered and the file it saved is returned ([iphone.md](iphone.md)). In real Chrome on Android
(`--os android`) the file is fetched from the phone's Download folder ([android.md](android.md)).

## Out: what a page downloads

Every window of a session is watched. A file the browser downloads during a step comes back with that step,
under `downloads/`, and is listed in the result:

```
[4] download ok (172ms)
  downloaded: tzdata2026f.tar.gz (472 KB, gzip archive) -> bridge-sessions/<id>/0004/downloads/tzdata2026f.tar.gz
```

```json
"downloads": [{ "name": "tzdata2026f.tar.gz", "from": "https://data.iana.org/time-zones/releases/tzdata2026f.tar.gz",
                "bytes": 483310, "type": "gzip archive", "sha256": "01b4a91c...", "file": "downloads/tzdata2026f.tar.gz" }]
```

`type` is read from the file's first bytes, not from its name or what the site called it. `sha256` lets you
check that two runs returned the same file.

| Command | What it does |
|---|---|
| any step (`click`, `tap`, `press`, `goto`, ...) | If the browser downloads something because of it, the file is returned with the step. The step waits for a download that has started (up to 30 s); it does not wait for one to start |
| `download TARGET [wait=60]` | Clicks, and waits up to 30 s (or `wait`) for a download to start. Use it when the file is the point of the step: a plain `click` returns before a slow export has begun, and the file then comes with the *next* step |
| `download ADDRESS` | Fetches the address with the session's cookies, without opening it in the window |
| `save` | Returns the file the window is showing. Browsers show some files instead of downloading them (see below) |

How each case is handled:

- **A file the browser shows instead of downloading.** Edge and Chrome open a PDF in their viewer; WebKit shows
  text and data files in the window even when the site sends them as attachments. The result then says
  `the window shows a file (application/pdf) ... "save" returns the file itself`. `download TARGET` handles
  this itself: when the click leads to a file in the window, it fetches that file and says so under `how`.
  Both are a **second request** for the same address, made with the browser's cookies.
- **A download in a new window.** The file is caught and the empty window it leaves behind is closed, as the
  browser does for a person.
- **A file the page makes itself** (an export built in the browser, a `blob:` link) is caught like any other.
- **A slow download.** A step waits up to 30 s for a download to finish. After that it is listed as
  `still downloading`, later steps are not held up, and the file is returned with the step during which it
  finishes.
- **`goto` to an address that is a file.** The browser downloads it and the window stays where it was; the
  result says so.
- **Limits.** A file up to 25 MB is returned, and 40 MB per step. A larger one is described (name, size,
  type, checksum) with the reason, and not returned.

### What is never returned

- **A file of the machine.** A download whose address is `file:` is dropped, as is everything caught while
  the window was on a page of the machine.
- **In a signed-in session with public results, the file itself.** A backup or an export from an account is
  that account's data, and a public session's results are readable by anyone. The download is described (name,
  size, type, checksum) and not published; the result says why and names the way to get it:
  a private session (`session start --private`, [relay.md](relay.md)) returns the file.
- **A file that contains a secret.** If a downloaded file holds a typed secret or the sign-in itself (a
  cookie or token) in readable form, it is not returned on either channel. This looks at the bytes as they
  are: a value inside a compressed or encrypted file is not seen. That is why the rule above does not depend
  on it.

## In: a file for a page

`upload [TARGET] FILE...` takes files from this computer or web addresses. The client sends a file from this
computer along with the command; the machine never reads a path of its own (`C:\...`, `/etc/...`, `file:`
are refused).

| Target | What happens |
|---|---|
| a file field, or its label | The file is set in the field; the page's `change` handlers run as for a person |
| a button or link that opens a file chooser | It is clicked and the chooser is answered with the file |
| an area that contains one file field (a "drop files here" box) | The file goes in through that field |
| none | The chooser the page already opened, or the page's only file field. With several fields the answer lists them |
| any element, with `drop=1` | The files are dropped on it (see approximations) |

The result says what was done and what the page now holds:

```
  uploaded: sample.pdf (659 bytes) into input#fileInput (the file field); the page's field now holds: sample.pdf
```

When a step opens a file chooser (a click on "Choose file"), no dialog appears on the machine. The step's
result says `file chooser: the page opened a file chooser and is waiting for a file ...; answer it with:
upload <file>`.

Up to 10 files and 25 MB per step.

### Whether the file leaves the browser

Sessions block every request that sends data (see "Safety" in `AGENTS.md`), and that does not change here. So:

- A page that reads the file **in the browser** (a preview, an importer, "restore from backup", a PDF viewer)
  works as for a person.
- A page that **sends** the file to its server is stopped at that request. The step during which it tries
  says so: `NOT SENT: the page tried to send a request (POST to example.org) and it was blocked ... a file
  put into the page has not left the browser.` When the send was a form, the browser then shows its error page.
- `session start --allow-writes` starts a session that really sends: forms, uploads, everything. It reaches
  the site and its owner, so use it only when a real submission is wanted. Signed-in sessions already send
  to the sites their secrets belong to ([signin.md](signin.md)).

### Where your file is while it is in transit

- **Public channel:** the file is put on the session's command branch (`bs-<id>-cmd`, under `up/<step>/`)
  and anyone who can read the repository can read it there until the session is ended with `--cleanup`. The
  client says so each time.
- **Private channel:** the file travels sealed with its command through the relay and is written nowhere
  public.

## Batch runs

A job's `steps` may contain `download` and `upload` ([job-spec.md](job-spec.md)). Downloads are kept with the
variant's files under `downloads/` and listed in `summary.md`. A batch job is public and brings no files of
its own, so `upload` takes a **web address** there. Windows jobs use the session actions above, with files
kept as `steps/NN-downloads-<name>`. Jobs without steps are not watched at all and are no slower.

## Conditions

Results carry the same conditions stamp as every other result, from the shared base (`engine/conditions.mjs`):
which system, which browser, what is real and what is emulated, and which channel the result came through.
Nothing about files is added to the stamp.

## What it does faithfully

- The download is the browser's own: same cookies, same redirects, same name the browser would save under,
  byte for byte.
- A file put into a field arrives as it does from a person's chooser: name, size, type and content, with
  the page's own events.
- Real Edge on Windows, Chromium, Firefox and WebKit on Linux all take the same commands.

## What it cannot do, and where it approximates

Said in the result where it applies:

- **No dialogs.** No "Save as" and no "Open" dialog is ever shown; the file is saved and chosen without one.
  You cannot test what a person sees in those dialogs (the `accept` filter, the starting folder). When a
  field asks for certain types and the file is not one of them, the result notes that a person's chooser
  would not have offered it.
- **Dropping is done by script.** `drop=1` dispatches the page's `dragenter`, `dragover` and `drop` events
  with the files; it does not drag a file from a desktop. Pages that check for a real drag from the system
  may behave differently. Up to 8 MB. The result marks it `approximation`.
- **A shown file is fetched a second time.** `save`, and `download` when the browser shows the file, ask the
  site again. A link that works once, or an export that is different every time, gives the second answer.
- **Edge's Downloads panel.** In real Edge a download opens Edge's own panel over the top right of the
  window. For a person it closes at the next click in the page; the tool's clicks do not go through Windows,
  so it stays open. It names the file by a temporary name, because the tool saves it and not Edge. The page's
  own pictures do not show it; a picture of the whole screen does, until `keys Escape` closes it (a real key
  press, which the page may also act on). The result says so.
- **Two downloads at once.** Browsers ask a person before a page may download several files in a row. The
  ones the browser lets through are returned.
- **No virus scan and no opening.** A file is returned as it is. Its type is told from its first bytes;
  nothing is unpacked or run.
- **Inside a compressed file** a secret is not recognised (see "What is never returned").
- **Folders** cannot be uploaded (a field with `webkitdirectory`), only files.
- **Phones.** The iPhone and Android sessions have both, as said above ([iphone.md](iphone.md), [android.md](android.md)).

## Proof

### On public pages

All of this ran on GitHub's machines from this repository; the checksums are of the returned files.

**Download** from the IANA time zone database's page (`https://www.iana.org/time-zones`, its newest release):

| Where | Result |
|---|---|
| Session, Chromium on Linux | `tzdata2026f.tar.gz`, 483,310 bytes, `gzip archive`, sha256 `01b4a91c...3d`; unpacks |
| Session, real Edge 159 on Windows Server 2025 | the same file, the same checksum |
| Batch run in Chromium, Firefox and WebKit | the same checksum three times |
| Batch run in real Edge | the same checksum |

**A PDF that Edge shows instead of downloading** (`https://mozilla.github.io/pdf.js/web/compressed.tracemonkey-pldi-09.pdf`):
`goto` answered `the window shows a file (application/pdf)`; `save` returned the 1,016,315-byte PDF.

| | |
|---|---|
| Edge showing the PDF in its viewer; `save` returned the file itself. | ![Edge's PDF viewer](files/edge-pdf-viewer.jpg) |
| The whole screen after a download in Edge: its own Downloads panel, with the temporary name. | ![Edge's Downloads panel](files/edge-downloads-panel.jpg) |

**Upload** into the public PDF viewer page (`https://mozilla.github.io/pdf.js/web/viewer.html`), which reads
the file in the browser and sends it nowhere:

| | |
|---|---|
| Chromium on Linux: `upload selector=#fileInput sample.pdf`. The page shows the one-page PDF that was sent. | ![uploaded, Linux](files/linux-uploaded.jpg) |
| Real Edge: `tap Open` (the result says a chooser is waiting, and the screen shows no dialog), then `upload sample.pdf`. | ![uploaded, Edge](files/edge-uploaded.jpg) |

Then the page's own Save button, with `download`: the file that came out is byte for byte the file that went in.

**Sending for real**, on a practice site made for upload tests (`https://the-internet.herokuapp.com/upload`):

- In a normal session, pressing its Upload button answered `NOT SENT: the page tried to send a request (POST
  to the-internet.herokuapp.com) and it was blocked ...`.
- In a session started with `--allow-writes`, the site answered:

![File Uploaded! sample.pdf](files/sent.jpg)

**Privately**: a session through the relay put `private-note.pdf` into the viewer and got it back from the
Save button, byte for byte. The public run log of that session contains neither the file's name, the field,
nor the site (searched); no branch was created for it.

**Signed in**, on the practice sign-in site (`https://the-internet.herokuapp.com/login`, whose name and password
are published on the page itself), in real Edge, as part of the weekly self-check:

- with public results, a file of the site fetched after signing in was described (name, 132,435 bytes, type,
  checksum) and **not published**: no `downloads` folder was written;
- with private results, the same file was returned;
- neither the name nor the password is in any file either session wrote.

### Nothing that should stay private is published

`engine/selftest-files.mjs` runs these against a local site, in Chromium, Firefox, WebKit and real Edge:

- signed in, public results: the export is described and **not** in any file the session wrote (searched
  for its content);
- signed in, private results: the export is returned; an export that contains the typed password is not;
- the password is in nothing either session wrote;
- eight ways of naming a file of the machine for upload are refused, and the page receives nothing;
- a download from a `file:` address is never returned;
- a file name sent by a site (`..\..\evil: <name>?.txt`) cannot put a file anywhere but the step's
  `downloads` folder; the client refuses a result that names a file outside the step's folder.

`engine/selftest-relay.mjs` sends a file in and gets a file out through the relay, then searches the run's
log and every frame that passed through the relay for the files' names and contents, and checks that no
results branch was made.

## Self-checks

- `engine/selftest-files.mjs` on every change (three Linux browsers and real Edge on two Windows versions).
- The weekly self-check has an item `files`: the cases above on the machine itself, then a download from
  the public IANA page, an upload into the public PDF viewer, and a signed-in download on the practice
  sign-in site with public and with private results. If it breaks, the report names `files`.
