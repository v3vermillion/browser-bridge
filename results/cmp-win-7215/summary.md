# Before / after cmp-win-7215

Status: ok (1/1 compared). 78 changes in 1 of 1 page view. Windows + Microsoft Edge (docs/windows.md). Created 2026-12-21T23:31:46.340Z.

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

**57 changes** (7 added +, 1 removed −, 36 changed ~, 13 looking different ~); 21 more lines for what only moved >

The page title changed: “secrets — Generate secure random numbers for managing secrets — Python 3.12.16 documentation” → “secrets — Generate secure random numbers for managing secrets — Python 3.13.18 documentation”. The page is 125 px taller (3271 → 3396 px).

1. ~ Changed: the link “3.13.18 Documentation” (a): text “3.12.16 Documentation” → “3.13.18 Documentation”.
2. ~ Changed: the list item “»” (li.nav-item): size 191×20 → 186×20 px (5 px narrower).
3. ~ Changed: the link “The Python standard library” (a): text “The Python Standard Library” → “The Python standard library”; size 180×20 → 175×20 px (5 px narrower).
4. > Moved, nothing else about it changed: the list item “»” (li.nav-item), 4 px left.
5. ~ Looks different: the link “— Generate secure random numbers for managing secrets” (a): it is drawn differently, though its text, size and styles are the same; also moved 5 px left.
6. ~ Changed: the drop-down “Python version” (select.version-select): value 3.12 → 3.13.
7. > Moved, nothing else about it changed: the text “secrets” (span.pre), 5 px left.
8. ~ Changed: the image “Python logo” (img): picture address https://docs.python.org/3.12/_static/py.svg → https://docs.python.org/3.13/_static/py.svg; no difference to see in the picture.
9. ~ Looks different: the link “Cryptographic Services” (a): it is drawn differently, though its text, size and styles are the same; also moved 4 px left.
10. ~ Changed: the link “Lib/secrets.py” (a.extlink-source): link target https://github.com/python/cpython/tree/3.12/Lib/secrets.py → https://github.com/python/cpython/tree/3.13/Lib/secrets.py; no difference to see in the picture.
11. ~ Changed: the text “secrets” (span.pre): text colour #0072aa → #000000.
12. ~ Changed: the text “secrets” (span.pre): text colour #0072aa → #000000.
13. ~ Changed: the heading “This page” (h3): text “This Page” → “This page”.
14. ~ Changed: the link “Report a bug” (a): text “Report a Bug” → “Report a bug”.
15. ~ Changed: the link “Show source” (a): text “Show Source” → “Show source”; link target https://github.com/python/cpython/blob/main/Doc/library/secrets.rst → https://github.com/python/cpython/blob/3.13/Doc/library/secrets.rst?plain=1.
16. ~ Changed: the text “secrets” (span.pre): text colour #0072aa → #000000.
17. ~ Changed: the text “secrets” (span.pre): text colour #0072aa → #000000.
18. > Moved, nothing else about it changed: the text “)” (span.sig-paren), 23 px left.
19. ~ Changed: the text “nbytes” (span.pre): text “[” → “nbytes”; text size 20.8px → 16px; slant normal → italic; size 11×24 → 53×19 px (42 px wider, 5 px shorter); moved 3 px down.
20. ~ Changed: the text “=” (span.pre): text “nbytes=None” → “=”; size 97×19 → 9×19 px (88 px narrower); moved 41 px right.
21. ~ Changed: the text “None” (span.pre): text “]” → “None”; text size 20.8px → 16px; slant normal → italic; size 11×24 → 35×19 px (24 px wider, 5 px shorter); moved 47 px left and 3 px down.
22. ~ Changed: the paragraph “Return a random byte string containing number of bytes.” (p): text “Return a random byte string containing number of bytes. If is or not supplied, a reasonable default is used.” → “Return a random byte string containing number of bytes.”; size 770×52 → 770×26 px (26 px shorter).
23. + Added: the paragraph “If is not specified or , is used instead.” (p), 770×27 px, with 1 more element inside.
24. > Moved, nothing else about it changed: the text “nbytes” (em), 455 px left and 40 px down.
25. > Pushed along, nothing else about them changed: 2 elements 341 px left and 40 px down, from the box holding “None” (code.docutils) on (the mark is on the first).
26. > Pushed along, nothing else about them changed: 8 elements 15 px down, from the box holding “>>>” (div.highlight) on (the mark is on the first).
27. > Moved, nothing else about it changed: the text “)” (span.sig-paren), 23 px left and 14 px down.
28. > Pushed along, nothing else about them changed: 4 elements 14 px down, from the text “secrets.” (span.pre) on (the mark is on the first).
29. ~ Changed: the text “nbytes” (span.pre): text “[” → “nbytes”; text size 20.8px → 16px; slant normal → italic; size 11×24 → 53×19 px (42 px wider, 5 px shorter); moved 18 px down.
30. ~ Changed: the text “=” (span.pre): text “nbytes=None” → “=”; size 97×19 → 9×19 px (88 px narrower); moved 41 px right and 14 px down.
31. ~ Changed: the text “None” (span.pre): text “]” → “None”; text size 20.8px → 16px; slant normal → italic; size 11×24 → 35×19 px (24 px wider, 5 px shorter); moved 46 px left and 18 px down.
32. ~ Changed: the paragraph “Return a random text string, in hexadecimal. The string has…” (p): text “Return a random text string, in hexadecimal. The string has random bytes, each byte converted to two hex digits. If is or not supplied, a reasonable default is…” → “Return a random text string, in hexadecimal. The string has random bytes, each byte converted to two hex digits.”.
33. + Added: the paragraph “If is not specified or , is used instead.” (p), 770×27 px, with 1 more element inside.
34. > Moved, nothing else about it changed: the text “nbytes” (em), 76 px left and 55 px down.
35. > Moved, nothing else about it changed: the box holding “None” (code.docutils), 38 px right and 55 px down.
36. ~ Looks different: the text “None” (span.pre): it is drawn differently, though its text, size and styles are the same; also moved 38 px right and 55 px down.
37. > Pushed along, nothing else about them changed: 8 elements 56 px down, from the box holding “>>>” (div.highlight) on (the mark is on the first).
38. > Moved, nothing else about it changed: the text “)” (span.sig-paren), 23 px left and 55 px down.
39. > Pushed along, nothing else about them changed: 4 elements 55 px down, from the text “secrets.” (span.pre) on (the mark is on the first).
40. ~ Changed: the text “nbytes” (span.pre): text “[” → “nbytes”; text size 20.8px → 16px; slant normal → italic; size 11×24 → 53×19 px (42 px wider, 5 px shorter); moved 59 px down.
41. ~ Changed: the text “=” (span.pre): text “nbytes=None” → “=”; size 97×19 → 9×19 px (88 px narrower); moved 42 px right and 55 px down.
42. ~ Changed: the text “None” (span.pre): text “]” → “None”; text size 20.8px → 16px; slant normal → italic; size 11×24 → 35×19 px (24 px wider, 5 px shorter); moved 46 px left and 59 px down.
43. ~ Changed: the paragraph “Return a random URL-safe text string, containing random byt…” (p): text “Return a random URL-safe text string, containing random bytes. The text is Base64 encoded, so on average each byte results in approximately 1.3 characters. If …” → “Return a random URL-safe text string, containing random bytes. The text is Base64 encoded, so on average each byte results in approximately 1.3 characters.”; size 770×78 → 770×51 px (27 px shorter).
44. + Added: the paragraph “If is not specified or , is used instead.” (p), 770×27 px, with 1 more element inside.
45. > Moved, nothing else about it changed: the text “nbytes” (em), 410 px left and 96 px down.
46. > Moved, nothing else about it changed: the box holding “None” (code.docutils), 296 px left and 96 px down.
47. ~ Looks different: the text “None” (span.pre): it is drawn differently, though its text, size and styles are the same; also moved 296 px left and 96 px down.
48. > Pushed along, nothing else about them changed: 12 elements 71 px down, from the box holding “>>>” (div.highlight) on (the mark is on the first).
49. > Pushed along, nothing else about them changed: 5 elements 70 px down, from the text “'Drmhze6EPcv0fN_81Bj-nA'” (span.go) on (the mark is on the first).
50. ~ Looks different: the paragraph “To be secure against , tokens need to have sufficient rando…” (p): it is drawn differently, though its text, size and styles are the same.
51. ~ Changed: the text “secrets” (span.pre): text colour #0072aa → #000000.
52. ~ Looks different: the paragraph “For those who want to manage their own token length, you ca…” (p): it is drawn differently, though its text, size and styles are the same.
53. − Removed: the box holding “Note” (div.admonition), 800×42 px.
54. ~ Changed: the paragraph “Otherwise, if no argument is provided, or if the argument i…” (p): text “Otherwise, if no argument is provided, or if the argument is , the functions will use a reasonable default instead.” → “Otherwise, if no argument is provided, or if the argument is , the functions use instead.”.
55. + Added: the text “DEFAULT_ENTROPY” (span.pre), 127×18 px.
56. + Added: the text “DEFAULT_ENTROPY” (span.pre), 145×20 px.
57. + Added: the text “secrets.” (span.pre), 70×19 px.
58. ~ Changed: the paragraph “Default number of bytes of randomness used by the functions.” (p): text “Note” → “Default number of bytes of randomness used by the functions.”; text weight 700 → 400; size 42×21 → 770×27 px (728 px wider, 6 px taller); moved 22 px right and 84 px down.
59. + Added: the box holding “token_*” (code.docutils), 61×18 px, with 1 more element inside.
60. ~ Changed: the paragraph “The exact value is subject to change at any time, including…” (p): text “That default is subject to change at any time, including during maintenance releases.” → “The exact value is subject to change at any time, including during maintenance releases.”; size 595×21 → 770×26 px (175 px wider, 5 px taller); moved 34 px left and 127 px down.
61. > Pushed along, nothing else about them changed: 150 elements 125 px down, from the heading “Other functions” (h2) on (the mark is on the first).
62. > Pushed along, nothing else about them changed: 66 elements 126 px down, from the text “,” (dt#secrets.compare_digest) on (the mark is on the first).
63. ~ Looks different: the text “bytes-like objects” (span.xref): it is drawn differently, though its text, size and styles are the same.
64. ~ Changed: the link “timing attacks” (a.reference): link target https://codahale.com/a-lesson-in-timing-attacks/ → https://web.archive.org/web/20250815071532/https://codahale.com/a-lesson-in-timing-attacks/; no difference to see in the picture.
65. ~ Looks different: the paragraph “Return if strings or and are equal, otherwise , using a “co…” (p): it is drawn differently, though its text, size and styles are the same.
66. ~ Changed: the text “secrets” (span.pre): text colour #0072aa → #000000.
67. ~ Looks different: the box holding “import” (pre): it is drawn differently, though its text, size and styles are the same.
68. ~ Looks different: the paragraph “Generate a ten-character alphanumeric password with at leas…” (p): it is drawn differently, though its text, size and styles are the same.
69. ~ Changed: the link “3.13.18 Documentation” (a): text “3.12.16 Documentation” → “3.13.18 Documentation”.
70. ~ Changed: the list item “»” (li.nav-item): size 191×20 → 186×20 px (5 px narrower).
71. ~ Changed: the link “The Python standard library” (a): text “The Python Standard Library” → “The Python standard library”; size 180×20 → 175×20 px (5 px narrower).
72. > Moved, nothing else about it changed: the list item “»” (li.nav-item), 4 px left and 126 px down.
73. ~ Looks different: the link “— Generate secure random numbers for managing secrets” (a): it is drawn differently, though its text, size and styles are the same; also moved 5 px left and 126 px down.
74. ~ Changed: the drop-down “Python version” (select.version-select): value 3.12 → 3.13.
75. > Moved, nothing else about it changed: the text “secrets” (span.pre), 5 px left and 126 px down.
76. ~ Changed: the image “Python logo” (img): picture address https://docs.python.org/3.12/_static/py.svg → https://docs.python.org/3.13/_static/py.svg; no difference to see in the picture.
77. ~ Looks different: the link “Cryptographic Services” (a): it is drawn differently, though its text, size and styles are the same; also moved 4 px left and 126 px down.
78. ~ Looks different: the text “© 2001-2026, Python Software Foundation. This page is licen…” (div.footer): it is drawn differently, though its text, size and styles are the same.

Limits of this comparison:
- compared at the window's width with its scrollbar out of the way, as Edge draws a whole-page picture

Pictures: before-marked.jpg (what was removed − and changed ~, where it was), after-marked.jpg (added +, changed ~, moved >), changes/NN.jpg (change NN close up: before on the left, after on the right; the first 24 only).

