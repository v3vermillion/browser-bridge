# iOS Safari run ios-20261223-222705-d233

Device: **iPhone 16e**, iOS 18.6 Simulator (real Mobile Safari, Safari 18.6). Status: **partial**.

## Page as loaded

- Screen 390x844 pt at 3x; layout viewport 390x663 CSS px; visual viewport 390x663.
- Safe-area insets (notch / Dynamic Island / home indicator): {'bottom': 0, 'top': 0, 'right': 0, 'left': 0} (0 on edges Safari's own bars cover, and unless the page uses `viewport-fit=cover`).
- JavaScript measurements: working.

## On-screen keyboard

- `#q`: keyboard **did NOT appear**.
  - webdriver-tap: open=False, focused=None, visual viewport 663 -> 663; screen motion 1892..1925 ms after the action. Shot: `shots/06-keyboard-webdriver-tap.jpg`, filmstrip: `keyboard-06-1/filmstrip.jpg`
  - send-keys: open=False, focused={'id': 'q', 'inputmode': 'search', 'type': 'search', 'tag': 'input'}, visual viewport 663 -> 663. Shot: `shots/07-keyboard-send-keys.jpg`, filmstrip: `keyboard-07-2/filmstrip.jpg`
  - simulator-app+webdriver-tap: open=False, focused={'id': 'q', 'inputmode': 'search', 'type': 'search', 'tag': 'input'}, visual viewport 663 -> 663; screen motion 599..599 ms after the action. Shot: `shots/08-keyboard-simulator-app-webdriver-tap.jpg`, filmstrip: `keyboard-08-3/filmstrip.jpg`

## Steps

| # | step | result | keyboard | shot |
|---|---|---|---|---|
| 1 | set-dark | ok | False | `shots/01-set-dark.jpg` |
| 2 | reload-dark | ok | False | `shots/02-reload-dark.jpg` |
| 3 | boot-dark | ok | False | `shots/03-boot-dark.jpg` |
| 4 | wait | ok | False | `shots/04-wait.jpg` |
| 5 | home-dark | ok | False | `shots/05-home-dark.jpg` |
| 6 | search-keyboard | ok | False | `` |
| 7 | typed | field value now '' | False | `shots/09-typed.jpg` |
| 8 | results | ok | False | `shots/10-results.jpg` |
| 9 | open-item | error: WebDriverError: javascript error: A JavaScript exception occured: null is not an object (evaluating 'document.querySelector('#list .row').click') | None | `shots/11-open-item-error.jpg` |
| 10 | item-sheet | ok | False | `shots/12-item-sheet.jpg` |
| 11 | close-item | ok | False | `shots/13-close-item.jpg` |
| 12 | open-settings | ok | False | `shots/14-open-settings.jpg` |
| 13 | settings-dark | ok | False | `shots/15-settings-dark.jpg` |
| 14 | privacy | ok | False | `shots/16-privacy.jpg` |
| 15 | privacy-dark | ok | False | `shots/17-privacy-dark.jpg` |

## Notes

- launching Safari on iPhone 16e iOS 18.6 timed out
- safaridriver could not connect to Safari on iPhone 16e iOS 18.6 (attempt 1): session not created: Could not create a session: The session timed out while connecting to a Safari instance. The following asynchronous operation timed out: Finding or launching a compatible remote S

Shots are the whole device screen (Safari's bars, keyboard, pickers included). `steps.json` has every measurement; `keyboard-*/` has the video, frames, and filmstrip of each keyboard attempt.
