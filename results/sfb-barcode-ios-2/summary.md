# iOS Safari run sfb-barcode-ios-2

Device: **iPhone 16e**, iOS 18.6 Simulator (real Mobile Safari, Safari 18.6). Status: **partial**.

Notes: No brief: Thorough test of the SFB Value barcode app on real iPhone Safari

## Page as loaded

- Screen 390x844 pt at 3x; layout viewport 390x663 CSS px; visual viewport 390x663.
- Safe-area insets (notch / Dynamic Island / home indicator): {'bottom': 0, 'top': 0, 'right': 0, 'left': 0} (0 on edges Safari's own bars cover, and unless the page uses `viewport-fit=cover`).
- JavaScript measurements: working.

## On-screen keyboard

- `#q`: keyboard **did NOT appear**.
  - webdriver-tap: open=False, focused=None, visual viewport 663 -> 663. Shot: `shots/04-keyboard-webdriver-tap.jpg`, filmstrip: `keyboard-04-1/filmstrip.jpg`. Error: element not interactable: 
  - send-keys: open=False, focused=None, visual viewport 663 -> 663. Shot: `shots/05-keyboard-send-keys.jpg`, filmstrip: `keyboard-05-2/filmstrip.jpg`. Error: element not interactable: The target element is not interactable and could not be clicked
  - simulator-app+webdriver-tap: open=False, focused=None, visual viewport 663 -> 663. Shot: `shots/06-keyboard-simulator-app-webdriver-tap.jpg`, filmstrip: `keyboard-06-3/filmstrip.jpg`. Error: element not interactable: 

## Steps

| # | step | result | keyboard | shot |
|---|---|---|---|---|
| 1 | downloading | ok | False | `shots/01-downloading.jpg` |
| 2 | home-after-15s | ok | False | `shots/02-home-after-15s.jpg` |
| 3 | wait | ok | False | `` |
| 4 | skip-tour | via touch | False | `shots/03-skip-tour.jpg` |
| 5 | search-keyboard | ok | False | `` |
| 6 | typed | error: WebDriverError: element not interactable: The target element is not interactable and could not be clicked | None | `shots/07-typed-error.jpg` |
| 7 | results | ok | False | `shots/08-results.jpg` |
| 8 | keyboard-closed | ok | False | `shots/09-keyboard-closed.jpg` |
| 9 | open-item | error: WebDriverError: no element matches #list li:first-child button.row | None | `shots/10-open-item-error.jpg` |
| 10 | item-sheet | ok | False | `shots/11-item-sheet.jpg` |
| 11 | sheet-scrolled | webdriver-touch: innerHeight 663 -> 663, address bar unchanged, scrolled 0 px | False | `shots/12-sheet-scrolled.jpg` |
| 12 | added | error: WebDriverError: no element matches #sheet .btn--primary, #sheet button.add, #sheet button[data-act=add] | None | `shots/13-added-error.jpg` |
| 13 | after-add | ok | False | `shots/14-after-add.jpg` |
| 14 | scan-pressed | via touch | False | `shots/15-scan-pressed.jpg` |
| 15 | scanner | ok | False | `shots/16-scanner.jpg` |

Shots are the whole device screen (Safari's bars, keyboard, pickers included). `steps.json` has every measurement; `keyboard-*/` has the video, frames, and filmstrip of each keyboard attempt.
