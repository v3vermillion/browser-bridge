# Before / after cmp-web-27014

Status: ok (2/2 compared). 126 changes in 2 of 2 page views. Created 2026-12-21T23:45:04.806Z.

Notes: No brief: proof run

## Before / after: the address itself — chromium / desktop

- Before: https://docs.python.org/3.12/library/secrets.html
- After: https://docs.python.org/3.13/library/secrets.html
- Conditions, the same for both: Linux 7.0.0-1020-azure | Chromium 153.0.8010.12 | desktop (emulated) | window 1440x900 (emulated) | scale 100% (emulated) | pixel ratio 1 | scrollbar takes no space | contrast off (emulated) | light colours (emulated) | sent through public git

**46 changes** (13 added +, 7 removed −, 26 changed ~); 19 more lines for what only moved >

The page title changed: “secrets — Generate secure random numbers for managing secrets — Python 3.12.16 documentation” → “secrets — Generate secure random numbers for managing secrets — Python 3.13.18 documentation”. The page is 126 px taller (3255 → 3381 px).

1. ~ In 2 places (marks 1, 43): Changed: the drop-down “Python version” (select.version-select): value 3.12 → 3.13.
2. ~ In 2 places (marks 2, 44): Changed: the link “3.13.18 Documentation” (a): text “3.12.16 Documentation” → “3.13.18 Documentation”.
3. ~ In 2 places (marks 3, 45): Changed: the link “The Python standard library” (a): text “The Python Standard Library” → “The Python standard library”.
4. ~ Changed: the link “Lib/secrets.py” (a.extlink-source): link target https://github.com/python/cpython/tree/3.12/Lib/secrets.py → https://github.com/python/cpython/tree/3.13/Lib/secrets.py; no difference to see in the picture.
5. ~ In 6 places (marks 5, 6, 10, 11, 33, 42): Changed: the text “secrets” (span.pre): text colour #0072aa → #000000.
7. ~ Changed: the heading “This page” (h3): text “This Page” → “This page”.
8. ~ Changed: the link “Report a bug” (a): text “Report a Bug” → “Report a bug”.
9. ~ Changed: the link “Show source” (a): text “Show Source” → “Show source”; link target https://github.com/python/cpython/blob/main/Doc/library/secrets.rst → https://github.com/python/cpython/blob/3.13/Doc/library/secrets.rst?plain=1.
12. − In 3 places (marks 12, 19, 26): Removed: the text “[” (span.optional), 12×23 px.
13. − In 3 places (marks 13, 20, 27): Removed: the text “]” (span.optional), 12×23 px.
14. ~ In 3 places (marks 14, 21, 28): Changed: the text “nbytes” (span.pre): text “nbytes=None” → “nbytes”.
15. + In 3 places (marks 15, 22, 29): Added: the text “=” (span.pre), 10×18 px.
16. + In 3 places (marks 16, 23, 30): Added: the text “None” (span.pre), 38×18 px.
17. ~ Changed: the paragraph “Return a random byte string containing nbytes number of byt…” (p): text “Return a random byte string containing nbytes number of bytes. If nbytes is None or not supplied, a reasonable default is used.” → “Return a random byte string containing nbytes number of bytes.”.
18. + In 3 places (marks 18, 25, 32): Added: the paragraph “If nbytes is not specified or None, DEFAULT_ENTROPY is used…” (p), 770×27 px, with 1 more element inside.
24. ~ Changed: the paragraph “Return a random text string, in hexadecimal. The string has…” (p): text “…byte converted to two hex digits. If nbytes is None or not supplied, a reasonable default is used.” → “…byte converted to two hex digits.”.
31. ~ Changed: the paragraph “Return a random URL-safe text string, containing nbytes ran…” (p): text “…in approximately 1.3 characters. If nbytes is None or not supplied, a reasonable default is used.” → “…in approximately 1.3 characters.”.
34. − Removed: the box holding “Note” (div.admonition), 800×42 px, with 1 more element inside.
35. ~ Changed: the paragraph “Otherwise, if no argument is provided, or if the argument i…” (p): text “Otherwise, if no argument is provided, or if the argument is None, the token_* functions will use a reasonable default instead.” → “Otherwise, if no argument is provided, or if the argument is None, the token_* functions use DEFAULT_ENTROPY instead.”.
36. + Added: the text “DEFAULT_ENTROPY” (span.pre), 139×18 px.
37. + Added: the text “DEFAULT_ENTROPY” (span.pre), 158×20 px.
38. + Added: the text “secrets.” (span.pre), 77×18 px.
39. + Added: the paragraph “Default number of bytes of randomness used by the token_* f…” (p), 770×27 px, with 2 more elements inside.
40. ~ Changed: the paragraph “The exact value is subject to change at any time, including…” (p): text “That default is subject to change at any time, including during maintenance releases.” → “The exact value is subject to change at any time, including during maintenance releases.”.
41. ~ Changed: the link “timing attacks” (a.reference): link target https://codahale.com/a-lesson-in-timing-attacks/ → https://web.archive.org/web/20250815071532/https://codahale.com/a-lesson-in-timing-attacks/; no difference to see in the picture.
46. ~ Changed: the text “© Copyright 2001-2026, Python Software Foundation. This pag…” (div.footer): text “…Please donate. Last updated on Dec 09, 2026 (14:32 UTC). Found a bug? Created using…” → “…Please donate. Last updated on Dec 10, 2026 (16:13 UTC). Found a bug? Created using…”.

Only moved, nothing else about them changed (most often pushed along by a change above):
47. > Pushed along: 2 elements 8 px left, from the list item “Cryptographic Services »” (li.nav-item) on.
48. > Moved: the text “secrets” (span.pre), 7 px left.
49. > Moved: the text “)” (span.sig-paren), 25 px left.
50. > Moved: the text “nbytes” (em), 455 px left and 40 px down.
51. > Pushed along: 2 elements 342 px left and 40 px down, from the box holding “None” (code.docutils) on.
52. > Pushed along: 8 elements 15 px down, from the box holding “>>>” (div.highlight) on.
53. > Moved: the text “)” (span.sig-paren), 25 px left and 14 px down.
54. > Pushed along: 4 elements 14 px down, from the text “secrets.” (span.pre) on.
…and 11 more of the kind, all in changes.json and marked on after-marked.jpg.

Addresses inside the page that differ only by where each version lives (https://docs.python.org/3.12/ and https://docs.python.org/3.13/) are counted as the same.

Pictures: before-marked.jpg (what was removed − and changed ~, where it was), after-marked.jpg (added +, changed ~, moved >), changes/NN.jpg (change NN close up: before on the left, after on the right; the first 24 only).

## Before / after: the address itself — chromium / mobile

- Before: https://docs.python.org/3.12/library/secrets.html
- After: https://docs.python.org/3.13/library/secrets.html
- Conditions, the same for both: Linux 7.0.0-1020-azure | Chromium 153.0.8010.12 | mobile (emulated) | window 393x659 (emulated) | scale 100% (emulated) | pixel ratio 1 | scrollbar takes no space (emulated) | contrast off (emulated) | light colours (emulated) | sent through public git

**45 changes** (13 added +, 7 removed −, 25 changed ~); 16 more lines for what only moved >

The page title changed: “secrets — Generate secure random numbers for managing secrets — Python 3.12.16 documentation” → “secrets — Generate secure random numbers for managing secrets — Python 3.13.18 documentation”. The page is 180 px taller (3703 → 3883 px).

1. ~ Changed: the drop-down “Python version” (select.version-select): value 3.12 → 3.13.
2. ~ In 2 places (marks 2, 43): Changed: the link “3.13.18 Documentation” (a): text “3.12.16 Documentation” → “3.13.18 Documentation”.
3. ~ In 2 places (marks 3, 44): Changed: the link “The Python standard library” (a): text “The Python Standard Library” → “The Python standard library”.
4. ~ Changed: the link “Lib/secrets.py” (a.extlink-source): link target https://github.com/python/cpython/tree/3.12/Lib/secrets.py → https://github.com/python/cpython/tree/3.13/Lib/secrets.py; no difference to see in the picture.
5. ~ In 6 places (marks 5, 6, 10, 11, 33, 42): Changed: the text “secrets” (span.pre): text colour #0072aa → #000000.
7. ~ Changed: the heading “This page” (h3): text “This Page” → “This page”.
8. ~ Changed: the link “Report a bug” (a): text “Report a Bug” → “Report a bug”.
9. ~ Changed: the link “Show source” (a): text “Show Source” → “Show source”; link target https://github.com/python/cpython/blob/main/Doc/library/secrets.rst → https://github.com/python/cpython/blob/3.13/Doc/library/secrets.rst?plain=1.
12. − In 3 places (marks 12, 19, 26): Removed: the text “[” (span.optional), 11×20 px.
13. − In 3 places (marks 13, 20, 27): Removed: the text “]” (span.optional), 11×20 px.
14. ~ In 3 places (marks 14, 21, 28): Changed: the text “nbytes” (span.pre): text “nbytes=None” → “nbytes”.
15. + In 3 places (marks 15, 22, 29): Added: the text “=” (span.pre), 8×16 px.
16. + In 3 places (marks 16, 23, 30): Added: the text “None” (span.pre), 34×16 px.
17. ~ Changed: the paragraph “Return a random byte string containing nbytes number of byt…” (p): text “Return a random byte string containing nbytes number of bytes. If nbytes is None or not supplied, a reasonable default is used.” → “Return a random byte string containing nbytes number of bytes.”.
18. + In 3 places (marks 18, 25, 32): Added: the paragraph “If nbytes is not specified or None, DEFAULT_ENTROPY is used…” (p), 331×47 px, with 1 more element inside.
24. ~ Changed: the paragraph “Return a random text string, in hexadecimal. The string has…” (p): text “…byte converted to two hex digits. If nbytes is None or not supplied, a reasonable default is used.” → “…byte converted to two hex digits.”.
31. ~ Changed: the paragraph “Return a random URL-safe text string, containing nbytes ran…” (p): text “…in approximately 1.3 characters. If nbytes is None or not supplied, a reasonable default is used.” → “…in approximately 1.3 characters.”.
34. − Removed: the box holding “Note” (div.admonition), 361×61 px, with 1 more element inside.
35. ~ Changed: the paragraph “Otherwise, if no argument is provided, or if the argument i…” (p): text “Otherwise, if no argument is provided, or if the argument is None, the token_* functions will use a reasonable default instead.” → “Otherwise, if no argument is provided, or if the argument is None, the token_* functions use DEFAULT_ENTROPY instead.”.
36. + Added: the text “DEFAULT_ENTROPY” (span.pre), 122×15 px.
37. + Added: the text “DEFAULT_ENTROPY” (span.pre), 139×18 px.
38. + Added: the text “secrets.” (span.pre), 67×16 px.
39. + Added: the paragraph “Default number of bytes of randomness used by the token_* f…” (p), 331×46 px, with 2 more elements inside.
40. ~ Changed: the paragraph “The exact value is subject to change at any time, including…” (p): text “That default is subject to change at any time, including during maintenance releases.” → “The exact value is subject to change at any time, including during maintenance releases.”.
41. ~ Changed: the link “timing attacks” (a.reference): link target https://codahale.com/a-lesson-in-timing-attacks/ → https://web.archive.org/web/20250815071532/https://codahale.com/a-lesson-in-timing-attacks/; no difference to see in the picture.
45. ~ Changed: the text “© Copyright 2001-2026, Python Software Foundation. This pag…” (div.footer): text “…Please donate. Last updated on Dec 09, 2026 (14:32 UTC). Found a bug? Created using…” → “…Please donate. Last updated on Dec 10, 2026 (16:13 UTC). Found a bug? Created using…”.

Only moved, nothing else about them changed (most often pushed along by a change above):
46. > Moved: the text “)” (span.sig-paren), 22 px left.
47. > Moved: the text “nbytes” (em), 81 px left and 35 px down.
48. > Pushed along: 2 elements 18 px right and 35 px down, from the box holding “None” (code.docutils) on.
49. > Pushed along: 11 elements 36 px down, from the box holding “>>>” (div.highlight) on.
50. > Moved: the text “)” (span.sig-paren), 22 px left and 36 px down.
51. > Moved: the text “nbytes” (em), 35 px down.
52. > Moved: the text “nbytes” (em), 108 px left and 72 px down.
53. > Pushed along: 2 elements 9 px left and 72 px down, from the box holding “None” (code.docutils) on.
…and 8 more of the kind, all in changes.json and marked on after-marked.jpg.

Addresses inside the page that differ only by where each version lives (https://docs.python.org/3.12/ and https://docs.python.org/3.13/) are counted as the same.

Pictures: before-marked.jpg (what was removed − and changed ~, where it was), after-marked.jpg (added +, changed ~, moved >), changes/NN.jpg (change NN close up: before on the left, after on the right; the first 24 only).

