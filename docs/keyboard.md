# The on-screen keyboard at phone sizes

The Linux browsers at a phone's size have no on-screen keyboard: a field takes the cursor and the whole window stays
visible. On a phone the keyboard then covers the lower half of the screen, and that is where bugs live: the "Pay"
bar under the keyboard, the field typed into blind, the field that brings up letters where digits are wanted.

So in a session on a phone or tablet device (`mobile`, `android`, `tablet`, any Playwright phone), while a text field
has the cursor after a step a person's finger could have made (`tap`, `type`, `fill`, `press`, `human`):

- **The space the keyboard takes is drawn** across the bottom of the window, in every picture: a stand-in drawing of
  the keyboard that field brings up, labelled as a stand-in.
- **The result says which keyboard** and why: `on-screen keyboard for "Quantity": numbers and punctuation
  (type="number": on an iPhone that is the letters keyboard switched to its numbers page, not the number pad ...)`,
  with the return key's word (`go`, `search`, `done`, `send`...), what the phone would do with capitals and
  autocorrect in that field, and how much of the window stays visible.
- **The field is scrolled into the part that stays visible**, as a phone does, and the result says by how much.
- **The layout check is given the covered area** and lists what is fixed to the window under it (a bottom bar, a
  floating button): those cannot be scrolled out from under a keyboard. What merely scrolls under it is counted in a
  note.
- **A tap on something under the keyboard is refused** when scrolling does not bring it out: a person cannot tap it
  either. The step says so and what a person would do (`keyboard hide`). A button that scrolls with the page is
  scrolled into view and tapped as usual.
- **The stamp says so**: `on-screen keyboard: number pad, a stand-in drawing`.

| Step | |
|---|---|
| `keyboard` | Which keyboard is up now, or why none is. |
| `keyboard hide` | The person closes the keyboard (the cursor leaves the field). |

A keyboard opens only when a field is tapped or typed into. A field the page puts the cursor into by itself
(`autofocus`, `focus()` from a script) brings up none, as on a phone, and the result says so. `inputmode="none"`,
read-only fields, date and time fields and lists bring up none either (a phone shows its own picker for the last
three; that picker is not drawn). The keyboard goes when the cursor leaves the field, on a new page and with a
change of device. `session start --no-keyboard` turns all of this off.

## Which keyboard

| Field | iPhone, iPad | Android |
|---|---|---|
| `type="text"`, `textarea`, editable text, `type="password"`, `type="search"` | letters | letters |
| `type="email"` / `inputmode="email"` | email keyboard (@ and .) | the same |
| `type="url"` / `inputmode="url"` | address keyboard (. / .com) | the same |
| `type="tel"` / `inputmode="tel"` | phone pad | phone pad |
| `inputmode="numeric"` | number pad | number pad |
| `inputmode="decimal"` | number pad with a decimal point | the same |
| `type="number"` | **numbers and punctuation** (the letters keyboard on its numbers page); the pad only with `inputmode` or `pattern="[0-9]*"` | number pad with a decimal point |
| `pattern="[0-9]*"` on a text field | number pad | letters |

`inputmode` wins over `type`. Capitals are "the first letter of each sentence" and autocorrect is on unless the field
says otherwise (`autocapitalize`, `autocorrect="off"`, `spellcheck="false"`) or is an email, address or password
field. Where a field's name suggests something else than its keyboard (an "email" field with the letters keyboard, a
"quantity" field with letters, a "coupon code" that the phone would capitalise and autocorrect), a note says so.

## What it reproduces faithfully, and what it cannot

Faithful: which keyboard a field asks for and why (this follows from the field's own attributes); that a keyboard
covers the bottom of the window and what is fixed there stays under it (on an iPhone, and on Android since Chrome
108, the keyboard does not resize the page); that the focused field is brought into view; that no keyboard opens for
a field focused by the page itself.

Not:

- **It is a drawing, not a keyboard.** Its height is a typical figure for the device family (iPhone upright 336 px,
  on its side 209; Android phone 306 and 198; tablets 320 to 408), not measured on that phone, and every result says
  so. Real keyboards differ by model, language, suggestions bar and settings.
- **The page is not told.** `visualViewport` does not shrink and fires no `resize`; the VirtualKeyboard API reports
  nothing. A page that moves its bottom bar above the keyboard by listening to those will look broken here when it
  is not. The note is on every result with a keyboard.
- **An iPhone pans the view** to show a field that the page cannot scroll into the visible part; here such a field
  stays under the drawing, and the result says so.
- **Android pages that ask for `interactive-widget=resizes-content`** get a smaller window on a real phone; here the
  window keeps its size, and the result says what would differ.
- **Nothing is autocorrected or capitalised.** Steps type exactly what they are given. The result says what a real
  phone may change in that field; seeing it happen needs the real iPhone or Android mode.
- **No keys.** The drawing cannot be tapped; typing goes through `type` as before. The suggestions bar, the
  one-time-code offer, dictation, emoji and the pickers for dates and lists are not drawn.
- Only the Linux phone and tablet devices. A PC has no on-screen keyboard here, and the real iPhone mode shows the
  real one.

## Start time and cost

None at the start. After each step on a phone device, one look at where the cursor is (about 5 ms); with a keyboard
up, about 60 ms more for the drawing.

## Self-check

`engine/selftest-keyboard.mjs` runs on every change in Chromium, Firefox and WebKit: the drawing's place and size,
thirteen kinds of field with their keyboards, return keys, capitals and autocorrect, the fields that bring up none,
scrolling into view, the fixed bar reported and not tappable, a button that scrolls made tappable, `keyboard hide`,
a field focused by the page, a field in a frame, a dialog, a phone on its side, Android, a desktop, and off. The
weekly check (`keyboard`) runs the same and then a public page with a number field, on an iPhone and an Android
phone.

## Proof on a public page

PROOF
