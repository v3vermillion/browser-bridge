# Signing in safely

Session commands and results travel through public branches, so a password can never be typed as a command.
Instead the values live in GitHub's secret store and a session uses them **by name**. Works in every session
(Linux browsers and Windows + Edge). Free; nothing outside GitHub is used.

## Set up once

1. **The values.** Repo Settings > Secrets and variables > Actions > *New repository secret*, named
   `BRIDGE_SECRETS`, with one line per value:

   ```
   SHOP_USER=ada@example.org
   SHOP_PASS=the-password
   ```

2. **Where they may be used.** Same page, *Variables* tab, a variable named `BRIDGE_SECRET_SITES`:
   `{"SHOP": ["shop.example.org"]}`. A value is never typed on any other site, so a command can't send it
   elsewhere. (`SHOP` covers `SHOP_USER` and `SHOP_PASS`; `"file"` allows pages opened from a file.)

3. **Only if you want to stay signed in between sessions:** a third secret, `BRIDGE_STATE_KEY`, holding any
   long random text (16 characters or more). It encrypts the saved sign-in.

## Use

```bash
python3 client/bridge.py session start --url https://shop.example.org/login
python3 client/bridge.py session do signin SHOP          # types SHOP_USER and SHOP_PASS, sends the form
python3 client/bridge.py session do type 4 secret:SHOP_PASS   # or: one value into one numbered field
python3 client/bridge.py session do signin SHOP submit=0 # type, don't send (to look at the form first)

python3 client/bridge.py session do save-signin SHOP     # keep this sign-in for later sessions
python3 client/bridge.py session start --url https://shop.example.org/account --signin SHOP   # already signed in
python3 client/bridge.py session forget-signin SHOP      # delete it (no name = delete all)
```

`signin` finds the form itself, including sites that ask for the name first and the password on the next
screen. It reports what it did by name only (`typed [secret SHOP_USER]`, `typed [secret SHOP_PASS]`, `sent the
form`) and whether a password field is still on screen afterwards, which usually means the site said no.

Sessions normally block every form submission so a review can't change anything on a site. Once a value has
been typed, submissions **to that value's own sites** are let through - signing in is one. Everything else
stays blocked.

## What keeps the values out of the output

| Where it could show | What happens |
|---|---|
| The field it is typed into | Drawn as dots from then on, in every picture: screenshots, whole-screen pictures, recordings, full-page pictures, printed pages. "Show password" buttons can't undo it. |
| Text the page shows back ("Logged in as ada@...") and other fields holding it | That text is drawn as dots before any picture is taken. |
| Places that can't be drawn as dots: the address bar, the page title | The pictures of that step are withheld and the result says why. |
| Text results (element lists, page text, printed text) | Searched for every value, also URL-encoded, JSON-escaped and base64, and replaced by `[secret NAME]`. |
| Script, CSS or HTML sent in a command | Refused. A session that has signed in (or started from a saved sign-in) runs no `evaluate`, `render`, or `inject` with `css`/`html`, and a session that already ran one will not sign in: a script could hand a value back in a form nothing recognises, and CSS could undo the dots. Use a second session without sign-in for those. |
| A printed PDF | A PDF keeps the address behind every link. If a link on the page carries a secret or sign-in data in its address, the PDF is not published; the pictures of its pages are. |
| What the sign-in leaves behind (cookie values, stored tokens) | Replaced by `[sign-in data]` in text results, so nobody can copy a session out of them. |
| The Actions log | GitHub is told to mask each value the moment it is read (GitHub itself only hides the stored `NAME=value` lines), and the engine searches every line it prints as well. |
| Commands | Only names are accepted. Plain text is refused in password, one-time-code and card fields - by the client before anything is sent, and again by the engine. |

A saved sign-in (cookies and site storage) is encrypted with `BRIDGE_STATE_KEY` (AES-256-GCM) before it is
written anywhere, and kept in the repository's Actions cache - never in a branch, never among results. GitHub
deletes it after 7 days without use; `session forget-signin` deletes it at once.

**Forks and outside pull requests** never get any of this: the session workflow can only be started by hand
by someone with write access, GitHub gives no secrets to workflows started from forks, and a saved sign-in is
useless without the key. A self-test fails the build if any workflow that outsiders can trigger ever refers
to a secret or a saved sign-in.

## How it was proved

`engine/selftest-signin.mjs`, run on every change in Chromium on Linux and in real Edge on both Windows
generations:

1. **Two sessions, two different sets of made-up values of the same length**, sign in to a small site that
   shows the name back as text and in a field, read the fields by script, record, take full-page pictures and
   print. Then every file both sessions produced (about 40 each), the text inside the printed PDF, and every line
   they logged are searched for the name, the password and the session cookie, in six encodings. Nothing is found.
2. **The pictures of the two sessions are byte-for-byte identical** - the form with both values typed, the
   greeting that shows the name, the signed-in page, the full-page picture, the printed page. A picture that
   is the same whatever the value is cannot reveal the value.
3. **The saved sign-in**: the file contains no readable cookie, name or site; a new session with it is signed
   in without typing; with the wrong key it is refused and the session says so; once deleted, the next
   session is signed out.
4. Turning the masking off makes the test fail, so the test does look.

### On a public site

The practice sign-in page at `the-internet.herokuapp.com/login` (its name and password are published on the
page itself for this purpose), in real Edge on Windows, with the two values given to the engine as secrets.
This runs every week as part of `weekly-check.yml`.

| | |
|---|---|
| Both values typed by `signin DEMO submit=0`. Both fields are dots - and so is the page's own text where it spells out the name and password. | ![typed](signin/typed-screen.jpg) |
| The form, closer. | ![form](signin/typed-form.jpg) |
| After `signin DEMO`: the site let us in. "Logged in as" is followed by dots. None of the 13 result files contains the name or the password. | ![signed in](signin/signed-in.jpg) |

## What it can't do

- **Length shows.** Dots are drawn one per character, so a picture reveals how long a value is.
- **Second steps.** Codes from an app or a text message, CAPTCHAs and "confirm it's you" emails can't be
  answered; a saved sign-in made after you got past them once is the way round, where the site allows it.
- **Sites that tie a sign-in to the device or address** will not accept a saved sign-in from another machine.
- **Batch runs (`run`) and the phone link don't sign in**; only live sessions do.
- **Other browsers.** In a browser that can't draw a field as dots, the value is not typed at all; where shown
  text can't be drawn as dots, the pictures are withheld instead.
- **This guards against accidents, not against people with write access.** Anyone who can change the repo's
  workflows can read its secrets; that is how GitHub works.
- **Not tested with a real GitHub secret.** The sandbox this was built in can't create repository secrets, so
  the last link - GitHub handing `BRIDGE_SECRETS` to the session, and the Actions cache keeping and deleting a
  saved sign-in - has not been run for real. Everything after that link has. Try it first with a throwaway
  account.
