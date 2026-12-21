# Before / after cmp-win-15831

Status: ok (1/1 compared). 72 changes in 1 of 1 page view. Windows + Microsoft Edge (docs/windows.md). Created 2026-12-21T23:40:39.373Z.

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

**53 changes** (13 added +, 7 removed −, 27 changed ~, 6 looking different ~); 19 more lines for what only moved >

The page title changed: “secrets — Generate secure random numbers for managing secrets — Python 3.12.16 documentation” → “secrets — Generate secure random numbers for managing secrets — Python 3.13.18 documentation”. The page is 125 px taller (3271 → 3396 px).

1. ~ In 2 places (marks 1, 48): Changed: the link “3.13.18 Documentation” (a): text “3.12.16 Documentation” → “3.13.18 Documentation”.
2. ~ In 2 places (marks 2, 49): Changed: the link “The Python standard library” (a): text “The Python Standard Library” → “The Python standard library”.
3. ~ In 2 places (marks 3, 50): Changed: the drop-down “Python version” (select.version-select): value 3.12 → 3.13.
4. ~ In 2 places (marks 4, 51): Looks different: the link “Cryptographic Services” (a): it is drawn differently, though its text, size and styles are the same.
5. ~ Looks different: the link “secrets — Generate secure random numbers for managing secre…” (a): it is drawn differently, though its text, size and styles are the same; also moved 5 px left.
6. ~ Changed: the link “Lib/secrets.py” (a.extlink-source): link target https://github.com/python/cpython/tree/3.12/Lib/secrets.py → https://github.com/python/cpython/tree/3.13/Lib/secrets.py; no difference to see in the picture.
7. ~ In 6 places (marks 7, 8, 12, 13, 37, 47): Changed: the text “secrets” (span.pre): text colour #0072aa → #000000.
9. ~ Changed: the heading “This page” (h3): text “This Page” → “This page”.
10. ~ Changed: the link “Report a bug” (a): text “Report a Bug” → “Report a bug”.
11. ~ Changed: the link “Show source” (a): text “Show Source” → “Show source”; link target https://github.com/python/cpython/blob/main/Doc/library/secrets.rst → https://github.com/python/cpython/blob/3.13/Doc/library/secrets.rst?plain=1.
14. − In 3 places (marks 14, 21, 29): Removed: the text “[” (span.optional), 11×24 px.
15. − In 3 places (marks 15, 22, 30): Removed: the text “]” (span.optional), 11×24 px.
16. ~ In 3 places (marks 16, 23, 31): Changed: the text “nbytes” (span.pre): text “nbytes=None” → “nbytes”.
17. + In 3 places (marks 17, 24, 32): Added: the text “=” (span.pre), 9×19 px.
18. + In 3 places (marks 18, 25, 33): Added: the text “None” (span.pre), 35×19 px.
19. ~ Changed: the paragraph “Return a random byte string containing nbytes number of byt…” (p): text “Return a random byte string containing nbytes number of bytes. If nbytes is None or not supplied, a reasonable default is used.” → “Return a random byte string containing nbytes number of bytes.”.
20. + In 3 places (marks 20, 27, 35): Added: the paragraph “If nbytes is not specified or None, DEFAULT_ENTROPY is used…” (p), 770×27 px, with 1 more element inside.
26. ~ Changed: the paragraph “Return a random text string, in hexadecimal. The string has…” (p): text “…byte converted to two hex digits. If nbytes is None or not supplied, a reasonable default is used.” → “…byte converted to two hex digits.”.
28. ~ In 2 places (marks 28, 36): Looks different: the text “None” (span.pre): it is drawn differently, though its text, size and styles are the same.
34. ~ Changed: the paragraph “Return a random URL-safe text string, containing nbytes ran…” (p): text “…in approximately 1.3 characters. If nbytes is None or not supplied, a reasonable default is used.” → “…in approximately 1.3 characters.”.
38. − Removed: the box holding “Note” (div.admonition), 800×42 px.
39. ~ Changed: the paragraph “Otherwise, if no argument is provided, or if the argument i…” (p): text “Otherwise, if no argument is provided, or if the argument is None, the token_* functions will use a reasonable default instead.” → “Otherwise, if no argument is provided, or if the argument is None, the token_* functions use DEFAULT_ENTROPY instead.”.
40. + Added: the text “DEFAULT_ENTROPY” (span.pre), 127×18 px.
41. + Added: the text “DEFAULT_ENTROPY” (span.pre), 145×20 px.
42. + Added: the text “secrets.” (span.pre), 70×19 px.
43. ~ Changed: the paragraph “Default number of bytes of randomness used by the token_* f…” (p): text “Note” → “Default number of bytes of randomness used by the token_* functions.”; text weight 700 → 400.
44. + Added: the box holding “token_*” (code.docutils), 61×18 px, with 1 more element inside.
45. ~ Changed: the paragraph “The exact value is subject to change at any time, including…” (p): text “That default is subject to change at any time, including during maintenance releases.” → “The exact value is subject to change at any time, including during maintenance releases.”.
46. ~ Changed: the link “timing attacks” (a.reference): link target https://codahale.com/a-lesson-in-timing-attacks/ → https://web.archive.org/web/20250815071532/https://codahale.com/a-lesson-in-timing-attacks/; no difference to see in the picture.
52. ~ Looks different: the link “secrets — Generate secure random numbers for managing secre…” (a): it is drawn differently, though its text, size and styles are the same; also moved 5 px left and 126 px down.
53. ~ Changed: the text “© Copyright 2001-2026, Python Software Foundation. This pag…” (div.footer): text “…Please donate. Last updated on Dec 09, 2026 (14:32 UTC). Found a bug? Created using…” → “…Please donate. Last updated on Dec 10, 2026 (16:13 UTC). Found a bug? Created using…”.

Only moved, nothing else about them changed (most often pushed along by a change above):
54. > Moved: the list item “Cryptographic Services »” (li.nav-item), 4 px left.
55. > Moved: the text “secrets” (span.pre), 5 px left.
56. > Moved: the text “)” (span.sig-paren), 23 px left.
57. > Moved: the text “nbytes” (em), 455 px left and 40 px down.
58. > Pushed along: 2 elements 341 px left and 40 px down, from the box holding “None” (code.docutils) on.
59. > Pushed along: 8 elements 15 px down, from the box holding “>>>” (div.highlight) on.
60. > Moved: the text “)” (span.sig-paren), 23 px left and 14 px down.
61. > Pushed along: 4 elements 14 px down, from the text “secrets.” (span.pre) on.
…and 11 more of the kind, all in changes.json and marked on after-marked.jpg.

Addresses inside the page that differ only by where each version lives (https://docs.python.org/3.12/ and https://docs.python.org/3.13/) are counted as the same.

Limits of this comparison:
- compared at the window's width with its scrollbar out of the way, as Edge draws a whole-page picture

Pictures: before-marked.jpg (what was removed − and changed ~, where it was), after-marked.jpg (added +, changed ~, moved >), changes/NN.jpg (change NN close up: before on the left, after on the right; the first 24 only).

