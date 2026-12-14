# Proposal: Windows + Microsoft Edge mode

Status: planned. Owner approval needed before building.

## Why

browser-bridge's browsers run on Linux. Some real setups can't be reproduced there:

- **Microsoft Edge on Windows**, the default browser on most office PCs.
- **Apps opened from a file** (`file:///C:/Users/.../app.html`) instead of a link. Browsers treat saved data,
  downloads, printing and security rules differently for files than for websites.

The first case is the SEFB Donation Inventory: one HTML file, saved to
`Documents\SEFB Donation Inventory\` on the food bank's Windows PC and opened in Edge from a desktop shortcut.
The setup email tells staff to sign in, set the administrator password, save a backup copy to Documents,
print the instructions and run a test donation. Today only the test link can be checked, in Linux Chromium.

## What it does

A new option, `--os windows` (with `--browser edge`), runs sessions and captures on GitHub's `windows-latest` runner:

1. **Real Edge.** Use the Edge that comes installed on the runner, driven by Playwright (`channel: "msedge"`),
   with a normal (headed) window, so printing and downloads behave as on a PC.
2. **Open from a file.** A new `--file URL` (or a repo path) downloads the file to
   `C:\Users\runneradmin\Documents\<folder>\<name>.html` and opens it as `file:///...`, exactly as staff would.
3. **Downloads are kept.** Accept downloads into `Documents`, report each file's name and size, and let the AI
   fetch it (needed to verify "Save a backup copy").
4. **Restart test.** A `restart` action closes Edge and reopens the same file with the same profile, to prove the
   saved data survives. Also offer `new-profile` (a fresh computer) and `load-file` (choose a file in a picker).
5. **Printing.** Record the print request and save the print preview as a PDF through Edge's printing, so
   "Print the list" and "Print the instructions" can be checked as pages.
6. **Same interface.** Same actions, screenshots, element map and `watch` filmstrips as the Linux sessions.
   Report `os`, Edge version and how the page was opened (file or link) in every result.

## Out of scope (first version)

- Right-clicking in File Explorer and making desktop shortcuts. These are standard Windows actions; the mode
  checks what happens once the file is open.
- Windows logins and other Microsoft accounts.

## First test (go / no-go)

Run the SEFB Donation Inventory setup email's steps 4-8 from a file in real Edge:

1. Sign in with the volunteers' login (passed in as a GitHub secret, never in job inputs or results).
2. Set an administrator password and check the "must differ from the volunteers' password" message.
3. Save a backup copy and confirm the file lands in Documents.
4. Open Instructions and save the print preview as a PDF.
5. Run a test donation, Finish, start a new one.
6. Close and reopen Edge on the same file and confirm the password and price list are still there.

Go if all six pass and each takes under about 10 s per step after start-up. Also time the Windows runner's
start-up; it is likely slower than Linux.

## Costs

Free on public repositories. In private repositories, Windows minutes count double against GitHub Free's
included minutes.
