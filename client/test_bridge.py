"""Unit tests for the client's command parsing (no network). Run: python3 -m unittest client/test_bridge.py"""
import argparse
import json
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bridge  # noqa: E402


def args(**kw):
    base = dict(json=None, submit=False, css_file=None, css=None, html_file=None, no_shot=False)
    base.update(kw)
    return argparse.Namespace(**base)


def build(*tokens, **kw):
    return bridge.build_command(list(tokens), args(**kw))


class WatchParsing(unittest.TestCase):
    def test_hold_still_with_duration(self):
        self.assertEqual(build("watch", "3s"), {"action": "watch", "ms": 3000})
        self.assertEqual(build("watch", "800ms"), {"action": "watch", "ms": 800})
        self.assertEqual(build("watch", "2.5"), {"action": "watch", "ms": 2500})

    def test_page_load(self):
        self.assertEqual(build("watch", "load", "4s"), {"action": "watch", "fresh": 1, "ms": 4000})
        self.assertEqual(build("watch", "fresh=1", "reduced=1"), {"action": "watch", "fresh": 1, "reduced": 1})

    def test_action_trigger(self):
        c = build("watch", "hover", "7", "2s")
        self.assertEqual(c["after"], {"action": "hover", "ref": 7})
        self.assertEqual(c["ms"], 2000)
        self.assertEqual(build("watch", "press", "Escape")["after"], {"action": "press", "key": "Escape"})
        self.assertEqual(build("watch", "scroll", "600")["after"], {"action": "scroll", "dy": 600})

    def test_text_target_with_spaces_stays_one_action(self):
        c = build("watch", "tap", "Open menu", "slowmo=0.25")
        self.assertEqual(c["action"], "watch")
        self.assertEqual(c["after"], {"action": "tap", "text": "Open menu"})
        self.assertEqual(c["slowmo"], "0.25")

    def test_options(self):
        c = build("watch", "load", "network=4g", "cpu=4", "max=16")
        self.assertEqual((c["network"], c["cpu"], c["max"], c["fresh"]), ("4g", 4, 16, 1))

    def test_unknown_trigger(self):
        with self.assertRaises(bridge.BridgeError):
            build("watch", "zoom", "3")


class Batching(unittest.TestCase):
    def test_quoted_groups(self):
        c = build("tap 4", "swipe left", "zoom 7")
        self.assertEqual(c["action"], "batch")
        self.assertEqual([a["action"] for a in c["actions"]], ["tap", "swipe", "zoom"])

    def test_semicolons(self):
        c = build("tap", "4", ";", "swipe", "left")
        self.assertEqual([a["action"] for a in c["actions"]], ["tap", "swipe"])

    def test_quoted_text_target_is_not_a_batch(self):
        self.assertEqual(build("tap", "Donate now"), {"action": "tap", "text": "Donate now"})

    def test_batch_of_watches(self):
        c = build("watch load 3s", "watch load 3s reduced=1")
        self.assertEqual([a.get("reduced") for a in c["actions"]], [None, 1])

    def test_single_word_first_group(self):
        c = build("observe", "tap 3")
        self.assertEqual([a["action"] for a in c["actions"]], ["observe", "tap"])


class Describe(unittest.TestCase):
    def test_keyframes_listed_when_more_than_two(self):
        line = bridge.describe_animation({"type": "CSSAnimation", "name": "pulse", "target": "div.dot", "duration": 1200, "easing": "ease-in-out",
                                          "iterations": "infinite", "changes": [{"property": "transform", "from": "scale(1)", "to": "scale(1)",
                                                                                 "values": ["scale(1)", "scale(1.4)", "scale(1)"]}]})
        self.assertEqual(line, "animation pulse on div.dot: 1200ms ease-in-out, loops | transform scale(1) -> scale(1.4) -> scale(1)")

    def test_animation_line(self):
        line = bridge.describe_animation({
            "type": "CSSAnimation", "name": "rise", "target": "h1#title", "text": "Motion fixture", "duration": 600, "delay": 200,
            "easing": "ease-out", "iterations": 1, "direction": "normal", "startedAt": 21, "timeline": "DocumentTimeline",
            "changes": [{"property": "opacity", "from": "0", "to": "1"}],
        })
        self.assertEqual(line, 'animation rise on h1#title "Motion fixture": 600ms ease-out, delay 200ms, starts +0.02s | opacity 0 -> 1')


def ios_args(**kw):
    base = dict(url=None, device=None, ios=None, steps=None, keyboard=None, probe=False, idb=False)
    base.update(kw)
    return argparse.Namespace(**base)


class IOSJob(unittest.TestCase):
    def test_no_url_runs_probe(self):
        self.assertEqual(bridge.build_ios_job(ios_args()), {"probe": True})

    def test_ios_version(self):
        self.assertEqual(bridge.build_ios_job(ios_args(ios="18.6"))["ios"], "18.6")

    def test_keyboard_shortcut(self):
        job = bridge.build_ios_job(ios_args(url="https://example.org", keyboard="#email"))
        self.assertEqual(job["url"], "https://example.org")
        self.assertNotIn("probe", job)
        self.assertEqual(job["steps"][-1], {"action": "keyboard", "selector": "#email", "name": "keyboard"})

    def test_steps_validated(self):
        ok = bridge.build_ios_job(ios_args(url="https://x.org", steps='[{"action":"swipe","direction":"up"}]'))
        self.assertEqual(ok["steps"], [{"action": "swipe", "direction": "up"}])
        with self.assertRaises(bridge.BridgeError):
            bridge.build_ios_job(ios_args(url="https://x.org", steps='[{"action":"hover"}]'))


class WindowsParsing(unittest.TestCase):
    def test_windows_actions(self):
        self.assertEqual(build("keys", "ctrl+p"), {"action": "keys", "keys": "ctrl+p"})
        self.assertEqual(build("keys", "ctrl", "shift", "i"), {"action": "keys", "keys": "ctrl+shift+i"})
        self.assertEqual(build("browserzoom", "125%"), {"action": "browserzoom", "percent": 125})
        self.assertEqual(build("contrast", "desert"), {"action": "contrast", "name": "desert"})
        self.assertEqual(build("theme", "dark"), {"action": "theme", "name": "dark"})
        self.assertEqual(build("window", "half"), {"action": "window", "size": "half"})
        self.assertEqual(build("restart", "here"), {"action": "restart", "here": 1})
        self.assertEqual(build("print", "paper=a4", "landscape=1"), {"action": "print", "paper": "a4", "landscape": 1})
        self.assertEqual(build("device", "1366x768@125"), {"action": "device", "name": "1366x768@125"})
        self.assertEqual(build("screen"), {"action": "screen"})

    def test_secret_is_a_name_never_a_value(self):
        c = build("type", "4", "secret:login_pw")
        self.assertEqual(c, {"action": "type", "ref": 4, "secret": "LOGIN_PW", "submit": False})
        self.assertNotIn("value", c)
        # text that merely mentions the word is ordinary text
        self.assertEqual(build("type", "4", "secret:", "sauce")["value"], "secret: sauce")

    def test_plain_text_never_sent_to_a_password_field(self):
        st = {"passwordRefs": [4]}
        with self.assertRaises(bridge.BridgeError):
            bridge.refuse_public_passwords(st, build("type", "4", "hunter2"))
        with self.assertRaises(bridge.BridgeError):
            bridge.refuse_public_passwords(st, build("type 3 ada", "type 4 hunter2"))
        bridge.refuse_public_passwords(st, build("type", "4", "secret:PW"))
        bridge.refuse_public_passwords(st, build("type", "3", "ada"))

    def test_windows_devices(self):
        for ok in ("desktop", "laptop", "laptop-150", "laptop-hd", "1600x900", "1920x1080@150"):
            self.assertEqual(bridge.windows_device(ok), ok)
        for bad in ("mobile", "iPhone 15", "1920x1080@"):
            with self.assertRaises(bridge.BridgeError):
                bridge.windows_device(bad)

    def test_windows_batch_job(self):
        ns = argparse.Namespace(os="windows", job=None, url="https://example.org", file=None, devices="desktop,laptop", browsers=None,
                                print=True, theme="dark", zoom=125, windows="11", preset=None)
        self.assertEqual(bridge.build_job(ns), {"os": "windows", "url": "https://example.org", "devices": ["desktop", "laptop"],
                                                "print": True, "theme": "dark", "zoom": 125})
        ns.devices = "mobile"
        with self.assertRaises(bridge.BridgeError):
            bridge.build_job(ns)
        with self.assertRaises(bridge.BridgeError):   # Windows-only options without --os windows
            bridge.build_job(argparse.Namespace(os="linux", job=None, url="https://example.org", file=None, devices=None, browsers=None,
                                                print=True, theme=None, zoom=None, windows="11", preset=None))



class WhereIsIt(unittest.TestCase):
    """A session that is waiting for a machine or failed to start says so in plain words."""

    def where(self, status=None, run=None):
        saved = (bridge.ref_sha, bridge.get_raw, bridge.session_run)
        bridge.ref_sha = lambda *a: "sha" if status else None
        bridge.get_raw = lambda *a: json.dumps(status).encode() if status else None
        bridge.session_run = lambda *a: run
        try:
            return bridge.where_is_it("t", "o/r", "s1")
        finally:
            bridge.ref_sha, bridge.get_raw, bridge.session_run = saved

    def test_states(self):
        self.assertIn("not started a run", self.where())
        self.assertIn("Waiting for a machine", self.where(run={"status": "queued"}))
        self.assertIn("setting up", self.where(run={"status": "in_progress"}))
        self.assertIn("holding the run for approval", self.where(run={"status": "completed", "conclusion": "action_required", "html_url": "u"}))
        self.assertIn("machine stopped (failure)", self.where(run={"status": "completed", "conclusion": "failure", "html_url": "u"}))
        self.assertIn("failed to start: no Edge", self.where(status={"state": "failed", "error": "no Edge"}))
        self.assertIn("ended (idle timeout)", self.where(status={"state": "ended", "reason": "idle timeout"}))
        self.assertIn("is running", self.where(status={"state": "ready", "lastSeq": 3, "config": {"idleMinutes": 10}}))



class SignIn(unittest.TestCase):
    def test_signin_takes_only_a_name(self):
        self.assertEqual(build("signin", "shop"), {"action": "signin", "name": "SHOP"})
        self.assertEqual(build("signin", "shop", "submit=0"), {"action": "signin", "name": "SHOP", "submit": 0})
        self.assertEqual(build("save-signin"), {"action": "save-signin"})
        with self.assertRaises(bridge.BridgeError):
            build("signin", "hunter2!")          # looks like a value, not a name
        with self.assertRaises(bridge.BridgeError):
            build("signin")


if __name__ == "__main__":
    unittest.main()
