# iOS Safari run ios-probe-pr39-77

Device: **iPhone 16**, iOS 18.5 Simulator (real Mobile Safari, real touches). Status: **ok**.

Notes: Automatic keyboard probe for a pull request

## Page as loaded

- Screen 393x852 pt at 3x; layout viewport 393x659 CSS px; visual viewport 393x659.
- Safe-area insets (notch / Dynamic Island / home indicator): {'top': 0, 'bottom': 0, 'left': 0, 'right': 0} (0 on edges Safari's own bars cover, and unless the page uses `viewport-fit=cover`).
- JavaScript measurements: working.

## On-screen keyboard

- `#price`: keyboard **appeared** via tap, 223 CSS px tall (visual viewport shrank by that much).
  - tap: open=False, focused=None, visual viewport 659 -> 659. Shot: `shots/02-keyboard.jpg`, filmstrip: `keyboard-02-1/filmstrip.jpg`
  - tap: open=True, focused={'tag': 'input', 'id': 'price', 'type': 'number', 'inputmode': 'decimal'}, visual viewport 659 -> 436; screen motion 2281..2281 ms after the action. Shot: `shots/03-keyboard.jpg`, filmstrip: `keyboard-03-2/filmstrip.jpg`
    - fixed/sticky `header` "Price check": outside the visible area.
    - fixed/sticky `div#bar` "Total: $0.00": visible above the keyboard.
- `#name`: keyboard **appeared** via tap, 223 CSS px tall (visual viewport shrank by that much).
  - tap: open=True, focused={'tag': 'input', 'id': 'name', 'type': 'text', 'inputmode': None}, visual viewport 659 -> 436; screen motion 808..1175 ms after the action. Shot: `shots/06-keyboard.jpg`, filmstrip: `keyboard-06-1/filmstrip.jpg`
    - fixed/sticky `header` "Price check": outside the visible area.
    - fixed/sticky `div#bar` "Total: $0.00": hidden 46 CSS px behind the keyboard.

## Steps

| # | step | result | keyboard | shot |
|---|---|---|---|---|
| 1 | loaded | ok | False | `shots/01-loaded.jpg` |
| 2 | keyboard-number | ok | True | `shots/03-keyboard.jpg` |
| 3 | typed-price | field value now '3.49' | True | `shots/04-typed-price.jpg` |
| 4 | keyboard-dismissed | ok | False | `shots/05-keyboard-dismissed.jpg` |
| 5 | keyboard-text | ok | True | `shots/06-keyboard.jpg` |
| 6 | dismissed-2 | ok | False | `shots/07-dismissed-2.jpg` |
| 7 | picker-select | real touch: list "Unit" | False | `shots/08-picker-select.jpg` |
| 8 | picker-closed | ok | False | `shots/09-picker-closed.jpg` |
| 9 | picker-date | real touch: text field "Date" | False | `shots/10-picker-date.jpg` |
| 10 | date-closed | ok | False | `shots/11-date-closed.jpg` |
| 11 | top | ok | False | `` |
| 12 | swipe-up | real touch: innerHeight 659 -> 741, address bar collapsed, scrolled 1073 px | False | `shots/12-swipe-up.jpg` |

Shots are the whole device screen (Safari's bars, keyboard, pickers included). `steps.json` has every measurement; `keyboard-*/` has the video, frames, and filmstrip of each keyboard attempt.
