# iOS Safari run ios-probe-pr37-35

Device: **iPhone 16**, iOS 18.5 Simulator (real Mobile Safari, real touches). Status: **partial**.

Notes: Automatic keyboard probe for a pull request

## Page as loaded

- Screen 393x852 pt at 3x; layout viewport 393x659 CSS px; visual viewport 393x659.
- Safe-area insets (notch / Dynamic Island / home indicator): {'top': 0, 'bottom': 0, 'left': 0, 'right': 0} (0 on edges Safari's own bars cover, and unless the page uses `viewport-fit=cover`).
- JavaScript measurements: working.

## On-screen keyboard

- `#price`: keyboard **appeared** via tap, 223 CSS px tall (visual viewport shrank by that much).
  - tap: open=True, focused={'tag': 'input', 'id': 'price', 'type': 'number', 'inputmode': 'decimal'}, visual viewport 659 -> 436; screen motion 2467..2467 ms after the action. Shot: `shots/02-keyboard.jpg`, filmstrip: `keyboard-02-1/filmstrip.jpg`
    - fixed/sticky `header` "Price check": outside the visible area.
    - fixed/sticky `div#bar` "Total: $0.00": visible above the keyboard.
- `#name`: keyboard **appeared** via tap, 223 CSS px tall (visual viewport shrank by that much).
  - tap: open=True, focused={'tag': 'input', 'id': 'name', 'type': 'text', 'inputmode': None}, visual viewport 659 -> 436; screen motion 539..1072 ms after the action. Shot: `shots/05-keyboard.jpg`, filmstrip: `keyboard-05-1/filmstrip.jpg`
    - fixed/sticky `header` "Price check": visible above the keyboard.
    - fixed/sticky `div#bar` "Total: $0.00": hidden 224 CSS px behind the keyboard.

## Steps

| # | step | result | keyboard | shot |
|---|---|---|---|---|
| 1 | loaded | ok | False | `shots/01-loaded.jpg` |
| 2 | keyboard-number | ok | True | `shots/02-keyboard.jpg` |
| 3 | typed-price | error: PhoneError: The target could not be brought into view (it stays outside the part of the page that is seen after scrolling), so nothing was done. observe shows what is on the screen. | None | `shots/03-typed-price-error.jpg` |
| 4 | keyboard-dismissed | ok | False | `shots/04-keyboard-dismissed.jpg` |
| 5 | keyboard-text | ok | True | `shots/05-keyboard.jpg` |
| 6 | dismissed-2 | ok | False | `shots/06-dismissed-2.jpg` |
| 7 | picker-select | real touch: list "Unit" | False | `shots/07-picker-select.jpg` |
| 8 | picker-closed | ok | False | `shots/08-picker-closed.jpg` |
| 9 | picker-date | real touch: text field "Date" | False | `shots/09-picker-date.jpg` |
| 10 | date-closed | ok | False | `shots/10-date-closed.jpg` |
| 11 | top | ok | False | `` |
| 12 | swipe-up | real touch: innerHeight 659 -> 741, address bar collapsed, scrolled 1028 px | False | `shots/11-swipe-up.jpg` |

Shots are the whole device screen (Safari's bars, keyboard, pickers included). `steps.json` has every measurement; `keyboard-*/` has the video, frames, and filmstrip of each keyboard attempt.
