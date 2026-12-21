# Proposal: Windows + Microsoft Edge mode

> **Status: built.** This was the proposal; the mode as it exists, with what it can and can't reproduce, is
> described in [../windows.md](../windows.md). Differences from the proposal are listed at the end of that page.

Status: planned. Owner approval needed before building.

## Why

browser-bridge's browsers run on Linux, which leaves two common real-world setups out of reach:

- **Microsoft Edge on Windows**, the default browser on most office and school PCs.
- **Apps opened from a file** (`file:///C:/Users/.../app.html`) instead of a link. Browsers treat saved data,
  downloads, printing and security rules differently for local files than for websites, so a page that works
  at a link can behave differently when it is opened from a file.

Any project that ships an HTML file to run on a Windows PC, or that needs to be checked in Edge as people
actually use it, needs this mode.

## What it adds

New options, available in both sessions and batch captures: `--os windows`, `--browser edge`, and
`--file <URL or repo path>`. These runs use GitHub's `windows-latest` runner:

1. **Real Edge.** Use the Edge already installed on the runner, driven by Playwright (`channel: "msedge"`), in a
   normal (headed) window, so printing and downloads behave as on a PC.
2. **Open from a file.** `--file` downloads the file to a folder the job names (default
   `C:\Users\runneradmin\Documents\<folder>\`) and opens it as `file:///...`, the way a person opens it from a
   desktop shortcut.
3. **Kept downloads.** Accept downloads into that folder, report each file's name and size, and let the AI fetch
   them, so "export", "save a copy" or "backup" buttons can be verified end to end.
4. **Restart actions.** `restart` closes Edge and reopens the same page with the same profile, to prove saved data
   survives. `new-profile` simulates a fresh computer, and `choose-file` picks a file in an upload or open dialog.
5. **Printing.** Record print requests and save the print preview as a PDF the AI can read, so printable lists,
   receipts and instructions can be checked as pages.
6. **Same interface.** Same actions, screenshots, element map and `watch` filmstrips as the Linux sessions. Every
   result reports the OS, the Edge version and how the page was opened (file or link).

## Safety

- Logins and other secrets are passed to the job as repository secrets and typed through a `secret:` reference.
  They never appear in job inputs, session branches or results.
  This matters for every mode: session commands are committed to branches, which are public in a public repo.

## Out of scope (first version)

- Windows desktop actions outside the browser (File Explorer right-click menus, creating shortcuts).
- Windows sign-in and Microsoft accounts.

## First test (go / no-go)

Add `engine/test-pages/file-app.html`: a small local-file app that saves data in the browser, offers a download,
a file upload and a print button. Then, in real Edge, opened from a file:

1. Enter data, then confirm it is saved.
2. Download a file and confirm it lands in the folder.
3. Print, and confirm the PDF contains the expected page.
4. Restart Edge on the same file and confirm the saved data is still there.
5. Start with a new profile and load the downloaded file back in through `choose-file`.

Go if all five pass and each step after start-up takes under about 10 s. Also time the Windows runner's start-up,
which is likely slower than Linux.

## Costs

Free on public repositories. In private repositories, Windows minutes count double against GitHub Free's
included minutes.
