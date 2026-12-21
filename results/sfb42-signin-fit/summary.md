# Run sfb42-signin-fit

Status: ok (4/4 variants ok). Windows + Microsoft Edge (docs/windows.md). Created 2026-12-21T20:36:22.882Z.

Notes: SEFB 4.2 sign-in fit check in real Edge (no sign-in)

How this differs from a person's own Windows PC:
- This is Windows Server (a GitHub-hosted machine), not Windows 11 Home/Pro: same Microsoft Edge and Windows fonts, but no fonts added by Microsoft 365 or other installed apps.
- No graphics card: Edge draws with software rendering. Layout, fonts and colours are unaffected; animation smoothness and timing are not those of a real PC.
- A fresh Edge profile for every session: not signed in, no extensions, no saved zoom or site data, default settings.
- The screen is at most 1920x1080, with a mouse and keyboard only (no touch screen, one monitor).

## sfb42-signin - edge / 1366x768@125
- URL: https://sfb-value.forgetraining.workers.dev/
- Title: SEFB Donation Inventory
- Conditions: Microsoft Windows Server 2025 Datacenter (build 26100, the Windows 11 generation) | Microsoft Edge 159.0.4402.55 | 1366x768@125 | screen 1366x768 | window 1086x483 maximized | scale 125% | zoom 100% | pixel ratio 1.25 | scrollbar takes no space | contrast off | light colours | text smoothing cleartype - all real
- Page area: 1086x483 CSS px; usable width 1086px; page height 483px
- Steps: 3 of 6 run, 1 failed (This is a password (or one-time-code / card) field. Session commands and results are public, so plain text is not typed into it. Store the value as a repository secret named BRIDGE_SECRET_<NAME> and use: type <field> secret:<NAME> (see docs/windows.md, "Signing in").)
- Files: shot.jpg, screen.jpg, marks.jpg, elements.json, text.md, full.jpg, steps/01-screen.jpg, steps.json

## sfb42-signin - edge / 1366x768@150
- URL: https://sfb-value.forgetraining.workers.dev/
- Title: SEFB Donation Inventory
- Conditions: Microsoft Windows Server 2025 Datacenter (build 26100, the Windows 11 generation) | Microsoft Edge 159.0.4402.55 | 1366x768@150 (approximate) | screen 1366x768 | window 899x392 maximized (approximate) | scale 150% (approximate) | zoom 100% | pixel ratio 1.5 | scrollbar 15px | contrast off | light colours | text smoothing cleartype - NOT all real (see the marks in brackets)
- Page area: 899x392 CSS px; usable width 884px (a 15px scrollbar takes the rest); page height 462px
- Approximated: Windows itself would not go to 150% on a 1366x768 screen: Windows does not offer 150% at this screen resolution (it stayed at 125%). (Windows only offers scales that leave a usable desktop for the screen's size.) Edge alone was started at 150% instead: the page has the right pixel ratio and width, but Edge's own bars and the taskbar are not sized as Windows would size them (so the page's height is approximate) and the page is told the wrong screen size (screen.width/height).
- Steps: 3 of 6 run, 1 failed (This is a password (or one-time-code / card) field. Session commands and results are public, so plain text is not typed into it. Store the value as a repository secret named BRIDGE_SECRET_<NAME> and use: type <field> secret:<NAME> (see docs/windows.md, "Signing in").)
- Files: shot.jpg, screen.jpg, marks.jpg, elements.json, text.md, full.jpg, steps/01-screen.jpg, steps.json

## sfb42-signin - edge / laptop-hd
- URL: https://sfb-value.forgetraining.workers.dev/
- Title: SEFB Donation Inventory
- Conditions: Microsoft Windows Server 2025 Datacenter (build 26100, the Windows 11 generation) | Microsoft Edge 159.0.4402.55 | laptop-hd | screen 1366x768 | window 1358x636 maximized | scale 100% | zoom 100% | pixel ratio 1 | scrollbar takes no space | contrast off | light colours | text smoothing cleartype - all real
- Page area: 1358x636 CSS px; usable width 1358px; page height 636px
- Steps: 3 of 6 run, 1 failed (This is a password (or one-time-code / card) field. Session commands and results are public, so plain text is not typed into it. Store the value as a repository secret named BRIDGE_SECRET_<NAME> and use: type <field> secret:<NAME> (see docs/windows.md, "Signing in").)
- Files: shot.jpg, screen.jpg, marks.jpg, elements.json, text.md, full.jpg, steps/01-screen.jpg, steps.json

## sfb42-signin - edge / 1280x720@100
- URL: https://sfb-value.forgetraining.workers.dev/
- Title: SEFB Donation Inventory
- Conditions: Microsoft Windows Server 2025 Datacenter (build 26100, the Windows 11 generation) | Microsoft Edge 159.0.4402.55 | 1280x720@100 | screen 1280x720 | window 1272x588 maximized | scale 100% | zoom 100% | pixel ratio 1 | scrollbar takes no space | contrast off | light colours | text smoothing cleartype - all real
- Page area: 1272x588 CSS px; usable width 1272px; page height 588px
- Steps: 3 of 6 run, 1 failed (This is a password (or one-time-code / card) field. Session commands and results are public, so plain text is not typed into it. Store the value as a repository secret named BRIDGE_SECRET_<NAME> and use: type <field> secret:<NAME> (see docs/windows.md, "Signing in").)
- Files: shot.jpg, screen.jpg, marks.jpg, elements.json, text.md, full.jpg, steps/01-screen.jpg, steps.json

