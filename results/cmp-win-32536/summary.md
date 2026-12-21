# Before / after cmp-win-32536

Status: ok (1/1 compared). 65 changes in 1 of 1 page view. Windows + Microsoft Edge (docs/windows.md). Created 2026-12-21T23:45:03.241Z.

Notes: No brief: proof run

How this differs from a person's own Windows PC:
- This is Windows Server (a GitHub-hosted machine), not Windows 11 Home/Pro: same Microsoft Edge and Windows fonts, but no fonts added by Microsoft 365 or other installed apps.
- No graphics card: Edge draws with software rendering. Layout, fonts and colours are unaffected; animation smoothness and timing are not those of a real PC.
- A fresh Edge profile for every session: not signed in, no extensions, no saved zoom or site data, default settings.
- The screen is at most 1920x1080, with a mouse and keyboard only (no touch screen, one monitor).

## Before / after: the address itself — edge / desktop

- Before: https://docs.python.org/3.12/library/secrets.html
- After: https://docs.python.org/3.13/library/secrets.html
- Conditions, the same for both: Microsoft Windows Server 2025 Datacenter (build 26100, the Windows 11 generation) | Microsoft Edge 159.0.4402.55 | desktop | screen 1920x1080 | window 1912x948 maximized | scale 100% | zoom 100% | pixel ratio 1 | scrollbar 15px | contrast off | light colours | text smoothing cleartype | sent through public git

**46 changes** (13 added +, 7 removed −, 26 changed ~); 19 more lines for what only moved >

The page title changed: “secrets — Generate secure random numbers for managing secrets — Python 3.12.16 documentation” → “secrets — Generate secure random numbers for managing secrets — Python 3.13.18 documentation”. The page is 125 px taller (3271 → 3396 px).

1. ~ In 2 places (marks 1, 43): Changed: the link “3.13.18 Documentation” (a): text “3.12.16 Documentation” → “3.13.18 Documentation”.
2. ~ In 2 places (marks 2, 44): Changed: the link “The Python standard library” (a): text “The Python Standard Library” → “The Python standard library”.
3. ~ In 2 places (marks 3, 45): Changed: the drop-down “Python version” (select.version-select): value 3.12 → 3.13.
4. ~ Changed: the link “Lib/secrets.py” (a.extlink-source): link target https://github.com/python/cpython/tree/3.12/Lib/secrets.py → https://github.com/python/cpython/tree/3.13/Lib/secrets.py; no difference to see in the picture.
5. ~ In 6 places (marks 5, 6, 10, 11, 33, 42): Changed: the text “secrets” (span.pre): text colour #0072aa → #000000.
7. ~ Changed: the heading “This page” (h3): text “This Page” → “This page”.
8. ~ Changed: the link “Report a bug” (a): text “Report a Bug” → “Report a bug”.
9. ~ Changed: the link “Show source” (a): text “Show Source” → “Show source”; link target https://github.com/python/cpython/blob/main/Doc/library/secrets.rst → https://github.com/python/cpython/blob/3.13/Doc/library/secrets.rst?plain=1.
12. − In 3 places (marks 12, 19, 26): Removed: the text “[” (span.optional), 11×24 px.
13. − In 3 places (marks 13, 20, 27): Removed: the text “]” (span.optional), 11×24 px.
14. ~ In 3 places (marks 14, 21, 28): Changed: the text “nbytes” (span.pre): text “nbytes=None” → “nbytes”.
15. + In 3 places (marks 15, 22, 29): Added: the text “=” (span.pre), 9×19 px.
16. + In 3 places (marks 16, 23, 30): Added: the text “None” (span.pre), 35×19 px.
17. ~ Changed: the paragraph “Return a random byte string containing nbytes number of byt…” (p): text “Return a random byte string containing nbytes number of bytes. If nbytes is None or not supplied, a reasonable default is used.” → “Return a random byte string containing nbytes number of bytes.”.
18. + In 3 places (marks 18, 25, 32): Added: the paragraph “If nbytes is not specified or None, DEFAULT_ENTROPY is used…” (p), 770×27 px, with 1 more element inside.
24. ~ Changed: the paragraph “Return a random text string, in hexadecimal. The string has…” (p): text “…byte converted to two hex digits. If nbytes is None or not supplied, a reasonable default is used.” → “…byte converted to two hex digits.”.
31. ~ Changed: the paragraph “Return a random URL-safe text string, containing nbytes ran…” (p): text “…in approximately 1.3 characters. If nbytes is None or not supplied, a reasonable default is used.” → “…in approximately 1.3 characters.”.
34. − Removed: the box holding “Note” (div.admonition), 800×42 px, with 1 more element inside.
35. ~ Changed: the paragraph “Otherwise, if no argument is provided, or if the argument i…” (p): text “Otherwise, if no argument is provided, or if the argument is None, the token_* functions will use a reasonable default instead.” → “Otherwise, if no argument is provided, or if the argument is None, the token_* functions use DEFAULT_ENTROPY instead.”.
36. + Added: the text “DEFAULT_ENTROPY” (span.pre), 127×18 px.
37. + Added: the text “DEFAULT_ENTROPY” (span.pre), 145×20 px.
38. + Added: the text “secrets.” (span.pre), 70×19 px.
39. + Added: the paragraph “Default number of bytes of randomness used by the token_* f…” (p), 770×27 px, with 2 more elements inside.
40. ~ Changed: the paragraph “The exact value is subject to change at any time, including…” (p): text “That default is subject to change at any time, including during maintenance releases.” → “The exact value is subject to change at any time, including during maintenance releases.”.
41. ~ Changed: the link “timing attacks” (a.reference): link target https://codahale.com/a-lesson-in-timing-attacks/ → https://web.archive.org/web/20250815071532/https://codahale.com/a-lesson-in-timing-attacks/; no difference to see in the picture.
46. ~ Changed: the text “© Copyright 2001-2026, Python Software Foundation. This pag…” (div.footer): text “…Please donate. Last updated on Dec 09, 2026 (14:32 UTC). Found a bug? Created using…” → “…Please donate. Last updated on Dec 10, 2026 (16:13 UTC). Found a bug? Created using…”.

Only moved, nothing else about them changed (most often pushed along by a change above):
47. > Pushed along: 2 elements 4 px left, from the list item “Cryptographic Services »” (li.nav-item) on.
48. > Pushed along: 2 elements 5 px left, from the link “secrets — Generate secure random numbers for managing secre…” (a) on.
49. > Moved: the text “)” (span.sig-paren), 23 px left.
50. > Moved: the text “nbytes” (em), 455 px left and 40 px down.
51. > Pushed along: 2 elements 341 px left and 40 px down, from the box holding “None” (code.docutils) on.
52. > Pushed along: 8 elements 15 px down, from the box holding “>>>” (div.highlight) on.
53. > Moved: the text “)” (span.sig-paren), 23 px left and 14 px down.
54. > Pushed along: 4 elements 14 px down, from the text “secrets.” (span.pre) on.
…and 11 more of the kind, all in changes.json and marked on after-marked.jpg.

Addresses inside the page that differ only by where each version lives (https://docs.python.org/3.12/ and https://docs.python.org/3.13/) are counted as the same.

Limits of this comparison:
- compared at the window's width with its scrollbar out of the way, as Edge draws a whole-page picture

Pictures: before-marked.jpg (what was removed − and changed ~, where it was), after-marked.jpg (added +, changed ~, moved >), changes/NN.jpg (change NN close up: before on the left, after on the right; the first 24 only).

