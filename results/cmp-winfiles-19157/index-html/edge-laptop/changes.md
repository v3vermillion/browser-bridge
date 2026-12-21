# Before / after: index.html — edge / laptop

- Before: HEAD:engine/test-pages/compare/before
- After: HEAD:engine/test-pages/compare/after
- Conditions, the same for both: Microsoft Windows Server 2025 Datacenter (build 26100, the Windows 11 generation) | Microsoft Edge 159.0.4402.55 | laptop | screen 1920x1080 | window 1528x732 maximized | scale 125% | zoom 100% | pixel ratio 1.25 | scrollbar takes no space | contrast off | light colours | text smoothing cleartype | sent through public git

**7 changes** (1 added +, 1 removed −, 3 changed ~, 2 looking different ~); 2 more lines for what only moved >

1. + Added: the paragraph “New: free delivery on orders over 50.” (p.banner), 1528×48 px.
2. ~ Changed: the paragraph “Everything is 25% off this week.” (p.lead): text “Everything is 20% off this week.” → “Everything is 25% off this week.”.
3. ~ Changed: the link “Shop now” (a.cta): background #0055aa → #d00000.
4. ~ Looks different: the image “A basket of spring flowers” (img#hero): the picture itself is different (same address, size and place in the page).
5. ~ Changed: the paragraph “Bright yellow, long lasting.” (p#daff): text colour #444444 → #006600.
6. − Removed: the paragraph “Free returns for 30 days.” (p#old), 720×24 px.
7. ~ Looks different: the paragraph “Orders placed before noon are sent the same day.” (p#steady): it is drawn differently, though its text, size and styles are the same.

Only moved, nothing else about them changed (most often pushed along by a change above):
8. > Pushed along: 9 elements 48 px down, from the heading “Spring sale” (h1) on.
9. > Pushed along: 3 elements 8 px down, from the paragraph “Visitors today: 717772631” (p) on.

Not counted, because the same differed between two loads of the before version (the page changes by itself there):
- Changed: the text “717772631” (span#count): text “667393021” → “717772631”.

Limits of this comparison:
- compared at the window's width with its scrollbar out of the way, as Edge draws a whole-page picture

Pictures: before-marked.jpg (what was removed − and changed ~, where it was), after-marked.jpg (added +, changed ~, moved >), changes/NN.jpg (change NN close up: before on the left, after on the right).
