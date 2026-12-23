# Brief: full UI/UX review in dark mode - sfb-barcode - 2026-12-23
Depth: full on standards, short on exemplars (an internal tool, colours already decided by its owner)

## Direction (user's words, verbatim)
- "full ui/ux review of sfb-barcode while in dark mode" ; report only, no fixes
- Decided earlier by the owner, not up for debate: neon green on black, no page zoom, glossy primary buttons, wordless kinds of badge colours kept

## Context
- Offline web app for food bank volunteers: scan or type a donated item, see its Walmart price, add to a tally
- Volunteers of all ages, one hand on a can, phone first, often in poor light; also a laptop with a keyboard scanner

## Panel
- Mobile product designer (hierarchy, thumb reach) ; dark-theme / visual designer (elevation, glare, accents)
- Accessibility specialist (WCAG 2.2 AA) ; food bank shift lead (speed, mistakes) ; UX writer

## Floor
- WCAG 2.2: 1.4.3 text 4.5:1 (3:1 large), 1.4.11 controls and their state 3:1, 2.4.11/2.4.13 focus, 2.5.8 target 24px (44 Apple HIG)
- Apple HIG Dark Mode: 4.5:1 minimum, 7:1 aim for small text; elevated surfaces lighter than base

## Rubric
R1 all text readable on its own background | 1.4.3 | layout check, inspect, computed colours
R2 every control and its on/off/pressed state visible | 1.4.11 | zoom, computed colours
R3 sheets, cards, dialogs read as in front of the page | HIG elevation | screenshots, pixels
R4 one obvious next action per screen; accent means "act" | hierarchy | screenshots
R5 dark everywhere, no light flash, native parts dark too | HIG, NN/g | watch load, privacy page, forced theme
R6 core job works first time: search, scan, unknown code, denied camera, quantity, tally, undo, offline | task success | live session
R7 fits small phone, tablet, laptop, landscape | matrix
R8 warnings and errors stand out from ordinary text | screenshots
