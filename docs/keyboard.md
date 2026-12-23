# The on-screen keyboard at phone sizes

The Linux browsers at a phone's size have no on-screen keyboard: a field takes the cursor and the whole window stays
visible. On a phone the keyboard then covers the lower half of the screen, and that is where bugs live: the "Pay"
bar hidden behind the keyboard, the field that brings up letters where digits are wanted, the code field that the
phone capitalises and autocorrects.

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
  floating button): scrolling the page does not bring those out, so on a phone they stay hidden until the person
  closes the keyboard or drags the view to its lower edge. What merely scrolls under it is counted in a note.
- **A tap on something behind the keyboard** first scrolls it out, as a person would. Where the page cannot scroll
  that far (a short page, a bar fixed to the bottom, a dialog), the tap is still made and the result says what a
  person had to do first: drag the view up, or close the keyboard. It is not refused, because a phone lets a person
  reach it. A tap **by place** inside the keyboard is refused: a finger there presses a key.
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
covers the bottom of the window and what is fixed there is behind it when it opens (on an iPhone, and on Android
since Chrome 108, the keyboard does not resize the page); that the focused field is brought into view where the page
can scroll; that no keyboard opens for a field focused by the page itself.

Not:

- **It is a drawing, not a keyboard.** Its height is a typical figure for the device family (iPhone upright 336 px,
  on its side 209; Android phone 306 and 198; tablets 320 to 408), not measured on that phone, and every result says
  so. Real keyboards differ by model, language, suggestions bar and settings.
- **The page is not told.** `visualViewport` does not shrink and fires no `resize`; the VirtualKeyboard API reports
  nothing. A page that moves its bottom bar above the keyboard by listening to those will look broken here when it
  is not. The note is on every result with a keyboard.
- **The view does not move.** On a phone the window keeps its size under the keyboard and the visible part can be
  dragged over it; the phone does that by itself to show the field being typed into, and a person does it to reach
  what is behind the keyboard, including a bar fixed to the bottom. Here the window stays put. So a picture shows
  what is hidden at the moment the keyboard opens, not what a person can bring out by dragging; a field or button
  the page cannot scroll out stays behind the drawing, and the result says so instead of calling it unreachable.
  How far the view moves, and when, differs between iPhone and Android versions: for a verdict on a covered bar or
  field, use the real iPhone or Android mode.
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

On GitHub's machines, 23 December 2026, on public practice pages, in live sessions started from this change's
branch.

**A number field** (`https://the-internet.herokuapp.com/inputs`):

- iPhone size, `tap` the field: `on-screen keyboard for "number": numbers and punctuation (type="number": on an
  iPhone that is the letters keyboard switched to its numbers page, not the number pad (inputmode="numeric" or
  "decimal" gives the pad)), "return" key; it covers the window from 323 px down (393x323 px of the window stay
  visible)`. The stamp reads `on-screen keyboard: numbers and punctuation, a stand-in drawing`. `keyboard hide`:
  `the keyboard for "number" was closed, and the cursor left the field`.
- `device android`, the same field: `number pad with a decimal point (type="number"); it covers the window from
  533 px down`.

**A sign-in page** (`https://the-internet.herokuapp.com/login`), `tap` the Username field:

- `on-screen keyboard for "Username": letters (type="text"), "go" key`, with a note a reviewer would want: `the
  field looks like one for a name or code that must be typed exactly, and the phone would capitalise and
  autocorrect it: autocapitalize="none" autocorrect="off" stop that`.
- On the Android size the picture shows the form with the keyboard drawn under it. On the iPhone size the page is
  too short to scroll, and the result says `the page cannot scroll far enough to bring the field above the keyboard
  (44 px of it are under it here); a phone moves the view to show the field being typed into, which this stand-in
  does not do`.

**What the proof changed.** With that keyboard up, a tap on the Password field and on the Login button was at first
refused with "a person cannot tap it while the keyboard is open". That is not so on a phone: a person drags the
view up under the keyboard, and the phone moves it by itself for the field being typed into. The tap is now made,
and the result says `"#password" was behind the on-screen keyboard and the page cannot scroll it out from under it.
On a phone a person first drags the view up ... or closes the keyboard; this stand-in cannot move the view, so it
tapped the element where it lies`. The notes about covered fields and bars fixed to the bottom were reworded the
same way: hidden when the keyboard opens, not unreachable. Only a tap by place on the keyboard itself is refused.

The self-test's 36 checks pass in Chromium, Firefox and WebKit, and the weekly check's line (`keyboard`) reports
the same two keyboards for the number field.

The weekly check's first line also showed a note that did not belong: a number field was said to be capitalised and
autocorrected by a phone. A number field takes digits only; the note is gone from such fields.
