"""Offline tests for the iOS engine's image and report code (no simulator needed).
Run: python3 -m unittest ios/test_ios.py   (needs Pillow)"""
import json
import os
import sys
import tempfile
import unittest

from PIL import Image, ImageDraw

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import simulator as ios  # noqa: E402


def keyboard_frames(folder, n=30, start=10, end=18):
    """Frames of a fake phone screen where a grey 'keyboard' slides up between frames start..end."""
    out = []
    for i in range(n):
        im = Image.new("RGB", (390, 844), "white")
        d = ImageDraw.Draw(im)
        d.rectangle((0, 0, 390, 50), fill="#1d3557")
        progress = 0 if i < start else 1 if i >= end else (i - start) / (end - start)
        top = int(844 - 336 * progress)
        d.rectangle((0, top, 390, 844), fill="#d1d3d9")
        p = os.path.join(folder, f"f-{i:04d}.jpg")
        im.save(p)
        out.append((i * 1000 / 30, p))
    return out


class Filmstrip(unittest.TestCase):
    def test_finds_keyboard_motion_window(self):
        with tempfile.TemporaryDirectory() as d:
            ios.OUT = d
            frames = keyboard_frames(d)
            t_action = frames[8][0]
            facts = ios.filmstrip(frames, t_action, os.path.join(d, "filmstrip.jpg"))
            self.assertEqual(facts["frames"], 30)
            self.assertEqual(facts["fps"], 30)
            # motion spans frames 11..18 (first changed frame .. last changed frame), relative to frame 8
            self.assertAlmostEqual(facts["motionStartMs"], (11 - 8) * 1000 / 30, delta=1)
            self.assertAlmostEqual(facts["motionEndMs"], (18 - 8) * 1000 / 30, delta=1)
            self.assertLessEqual(len(facts["picked"]), 12)
            self.assertTrue(os.path.exists(os.path.join(d, "filmstrip.jpg")))

    def test_still_video(self):
        with tempfile.TemporaryDirectory() as d:
            ios.OUT = d
            frames = keyboard_frames(d, n=6, start=99, end=100)
            facts = ios.filmstrip(frames, 0, os.path.join(d, "filmstrip.jpg"))
            self.assertNotIn("motionStartMs", facts)
            self.assertEqual(facts["picked"], [0, round(frames[-1][0])])


class FakePhone:
    """Stands in for ios/service.mjs: a page whose window shrinks once its field has been tapped."""

    def __init__(self, opens=True):
        self.calls, self.opens, self.up = [], opens, False

    def call(self, what, body=None, timeout=0):
        self.calls.append((what, body))
        if what == "tap":
            if body.get("selector") == "#gone":
                raise ios.PhoneError("Target not visible (map may be stale: run observe again).")
            self.up = self.opens
            return {"tapped": 'field "Price"', "at": 1000.0}
        return "3.49" if what == "type" else None

    def js(self, script, *args, timeout=0):
        if script == ios.STATE_JS:
            return {"innerHeight": 659, "scrollY": 0, "visualViewport": {"height": 368 if self.up else 659},
                    "focused": {"id": "price"} if self.up else None, "fixedElements": []}
        return []


class Steps(unittest.TestCase):
    """The steps against a stand-in phone: what is asked of it, and what is said when it goes wrong."""

    def setUp(self):
        self.keep = {k: getattr(ios, k) for k in ("Recorder", "extract_frames", "device_shot", "OUT")}
        self.dir = tempfile.TemporaryDirectory()
        ios.OUT = self.dir.name
        ios.Recorder = lambda udid, path: type("R", (), {"started": 0.5, "stop": lambda self: True})()
        ios.extract_frames = lambda *a, **k: []
        ios.device_shot = lambda *a: None

    def tearDown(self):
        for k, v in self.keep.items():
            setattr(ios, k, v)
        self.dir.cleanup()

    def bridge(self, **k):
        br = ios.IOSBridge({})
        br.dev, br.phone, br.baseline_vv = {"udid": "X"}, FakePhone(**k), 659
        br.blur = lambda: setattr(br.phone, "up", False)
        return br

    def test_tap_and_type_are_real_touches(self):
        br = self.bridge()
        r = br.run_step({"action": "tap", "text": "Price", "waitMs": 0})
        self.assertEqual((r["method"], r["tapped"]), ("real touch", 'field "Price"'))
        r = br.run_step({"action": "type", "selector": "#price", "value": "3.49", "waitMs": 0})
        self.assertEqual(r["valueAfter"], "3.49")
        self.assertEqual(br.phone.calls, [("tap", {"text": "Price"}), ("type", {"selector": "#price", "value": "3.49"})])

    def test_keyboard(self):
        r = self.bridge().run_step({"action": "keyboard", "selector": "#price", "ms": 0, "waitMs": 0})
        self.assertTrue(r["keyboardOpen"])
        self.assertEqual((r["keyboardHeightCss"], len(r["attempts"])), (291, 1))
        r = self.bridge(opens=False).run_step({"action": "keyboard", "selector": "#price", "ms": 0, "waitMs": 0})
        self.assertFalse(r["keyboardOpen"])
        self.assertEqual(len(r["attempts"]), 2)

    def test_what_is_not_there_is_said(self):
        for step in ({"action": "tap", "selector": "#gone"}, {"action": "keyboard", "selector": "#gone", "ms": 0}, {"action": "tap"}):
            with self.assertRaises(ios.PhoneError):
                self.bridge().run_step(step)


class Report(unittest.TestCase):
    def test_summary_and_manifest(self):
        with tempfile.TemporaryDirectory() as d:
            ios.OUT = d
            br = ios.IOSBridge({})
            br.dev = {"udid": "X", "name": "iPhone 16", "ios": "18.5", "state": "Booted"}
            state = {"screen": {"width": 393, "height": 852}, "dpr": 3, "innerWidth": 393, "innerHeight": 659,
                     "visualViewport": {"width": 393, "height": 659}, "safeArea": {"top": 59, "bottom": 34, "left": 0, "right": 0}}
            br.steps = [
                {"action": "screenshot", "name": "loaded", "state": state, "shot": "shots/01-loaded.jpg", "keyboardOpen": False},
                {"action": "keyboard", "name": "keyboard-number", "selector": "#price", "keyboardOpen": True,
                 "strategy": "tap", "keyboardHeightCss": 291, "shot": "shots/02-k.jpg",
                 "attempts": [{"strategy": "tap", "keyboardOpen": True, "focused": {"id": "price"},
                               "visualViewportBefore": 659, "visualViewportAfter": 368, "shot": "shots/02-k.jpg",
                               "motion": {"motionStartMs": 40, "motionEndMs": 420, "filmstrip": "keyboard-02-1/filmstrip.jpg"},
                               "fixedElements": [{"tag": "div", "id": "bar", "text": "Total", "visibleInVisualViewport": False,
                                                  "coveredBelowVisualViewport": 48}]}]},
                {"action": "swipe", "name": "swipe-up", "method": "real touch", "innerHeightBefore": 659,
                 "innerHeightAfter": 739, "addressBarCollapsed": True, "scrolled": 300, "shot": "shots/03.jpg"},
            ]
            m = ios.write_report(br, {"label": "t1"}, "ok")
            summary = open(os.path.join(d, "summary.md")).read()
            self.assertIn("iPhone 16", summary)
            self.assertIn("keyboard **appeared** via tap, 291 CSS px", summary)
            self.assertIn("hidden 48 CSS px behind the keyboard", summary)
            self.assertIn("address bar collapsed", summary)
            self.assertEqual(m["keyboard"][0]["heightCss"], 291)
            self.assertEqual(json.load(open(os.path.join(d, "steps.json")))[2]["innerHeightAfter"], 739)


if __name__ == "__main__":
    unittest.main()
