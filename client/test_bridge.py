"""Unit tests for the client's command parsing (no network). Run: python3 -m unittest client/test_bridge.py"""
import argparse
import json
import os
import shutil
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


class FakeGitHub:
    """Stands in for bridge.request: capture runs that end as a script says, and a results branch."""

    def __init__(self, endings, results=()):
        self.endings = list(endings)      # per dispatch: "success" | "dropped" (cancelled, never got a machine) | "stopped" (cancelled while working)
        self.results = set(results)       # labels with a folder on the results branch
        self.runs, self.dispatched, self.reruns = [], [], []

    def __call__(self, token, method, path, body=None, accept=None, raw=False):
        if method == "POST" and path.endswith("/dispatches"):
            label = body["inputs"]["label"]
            how = self.endings.pop(0) if self.endings else "success"
            run = {"id": 100 + len(self.runs), "display_title": label, "status": "completed", "how": how, "run_attempt": 1,
                   "conclusion": "success" if how == "success" else "cancelled", "html_url": f"https://github.test/runs/{100 + len(self.runs)}",
                   "created_at": "2099-01-01T00:00:00Z"}
            self.runs.insert(0, run)      # newest first, as GitHub lists them
            self.dispatched.append(label)
            if how == "success":
                self.results.add(label)
            return {}
        if method == "POST" and path.endswith("/rerun"):
            run = self.run(path.split("/")[-2])
            self.reruns.append(run["id"])
            run.update(status="queued", conclusion=None, run_attempt=run["run_attempt"] + 1)
            return {}
        if path.endswith("/jobs?per_page=50"):
            how = self.run(path.split("/")[-2].split("?")[0])["how"]
            return {"jobs": [] if how == "dropped" else [{"runner_id": 7, "steps": [{"name": "Capture"}]}]}
        if "/actions/workflows/" in path and "/runs?" in path:
            return {"workflow_runs": self.runs if "capture.yml" in path else []}
        if "/actions/runs/" in path:
            return self.run(path.rsplit("/", 1)[1])
        if "/git/trees/" in path:
            return {"tree": [{"type": "blob", "path": f"results/{l}/summary.md", "size": 20} for l in self.results]}
        if "/contents/results/" in path:
            return b"# summary\n"
        raise AssertionError(f"unexpected request: {method} {path}")

    def run(self, run_id):
        return next(r for r in self.runs if str(r["id"]) == str(run_id))


class CancelledRuns(unittest.TestCase):
    """No run is lost quietly: a run GitHub cancels is said so in plain words, and queued again if it never started."""

    def go(self, fn, endings=(), results=(), **kw):
        import contextlib
        import io
        import tempfile
        fake = FakeGitHub(endings, results)
        saved = (bridge.request, bridge.FIND_EVERY_S, bridge.WAIT_EVERY_S)
        bridge.request, bridge.FIND_EVERY_S, bridge.WAIT_EVERY_S = fake, 0, 0
        ns = argparse.Namespace(no_wait=False, timeout=30, requeue=bridge.REQUEUE, include=None, all=False, no_requeue=False,
                                out=tempfile.mkdtemp(), label="L1")
        ns.__dict__.update(kw)
        out, err = io.StringIO(), None
        try:
            with contextlib.redirect_stdout(out):
                try:
                    fn(fake, ns)
                except bridge.BridgeError as e:
                    err = str(e)
        finally:
            bridge.request, bridge.FIND_EVERY_S, bridge.WAIT_EVERY_S = saved
            shutil.rmtree(ns.out, ignore_errors=True)
        return fake, out.getvalue(), err

    def follow(self, fake, ns):
        run = bridge.dispatch_and_follow("t", "o/r", bridge.WORKFLOW, "main", ns.label, "{}", ns, f"dispatched: {ns.label}")
        if run is not None:
            bridge.fetch_and_report("t", "o/r", ns.label, ns, run=run)
            bridge.cancelled_is_an_error(run)

    def test_a_run_dropped_from_the_queue_is_said_so_and_queued_again(self):
        fake, out, err = self.go(self.follow, ["dropped", "success"])
        self.assertIsNone(err)
        self.assertEqual(fake.dispatched, ["L1", "L1"])
        self.assertIn("CANCELLED by GitHub before it started", out)
        self.assertIn("queued again: L1 (try 2 of 3)", out)
        self.assertIn("finished: success", out)
        self.assertIn("# summary", out)                         # the second run's results were fetched
        self.assertIn("runs/101", out)                          # ...and it followed the new run, not the cancelled one again
        self.assertEqual(out.count("runs/100"), 2)              # the cancelled run: once when followed, once when said

    def test_dropped_every_time_ends_as_an_error_that_says_it_has_not_run(self):
        fake, out, err = self.go(self.follow, ["dropped"] * 5)
        self.assertEqual(len(fake.dispatched), 3)               # the first try and two more
        self.assertIn("3 time(s) in a row", err)
        self.assertIn("NOT run", err)
        self.assertEqual(out.count("CANCELLED by GitHub before it started"), 3)

    def test_requeue_0_only_reports(self):
        fake, out, err = self.go(self.follow, ["dropped", "success"], requeue=0)
        self.assertEqual(len(fake.dispatched), 1)
        self.assertIn("CANCELLED by GitHub before it started", out)
        self.assertIn("NOT run", err)

    def test_a_run_stopped_while_working_is_said_so_and_not_queued_again(self):
        fake, out, err = self.go(self.follow, ["stopped"], results=["L1"])
        self.assertEqual(len(fake.dispatched), 1)
        self.assertIn("CANCELLED while it was working", out)
        self.assertIn("Not queued again", out)
        self.assertIn("CANCELLED", err)                         # and the command ends as an error, even with partial results

    def test_no_wait_dispatches_once_and_does_not_look(self):
        fake, out, err = self.go(self.follow, ["dropped"], no_wait=True)
        self.assertEqual((len(fake.dispatched), err), (1, None))
        self.assertNotIn("CANCELLED", out)

    def status(self, fake, ns):
        fake(None, "POST", "/repos/o/r/actions/workflows/capture.yml/dispatches", body={"inputs": {"label": ns.label}})
        fake.dispatched.clear()
        bridge.cmd_status("t", "o/r", ns)

    def test_status_says_a_dropped_run_was_cancelled_and_queues_it_again(self):
        fake, out, err = self.go(self.status, ["dropped"])
        self.assertIn("L1: CANCELLED by GitHub before it started", out)
        self.assertIn("produced nothing", out)
        self.assertIn("Queued it again with the same settings", out)
        self.assertEqual(fake.reruns, [100])
        self.assertEqual(fake.dispatched, [])

    def test_status_no_requeue_only_reports(self):
        fake, out, err = self.go(self.status, ["dropped"], no_requeue=True)
        self.assertIn("CANCELLED by GitHub before it started", out)
        self.assertIn("NOT been queued again", out)
        self.assertEqual(fake.reruns, [])

    def test_status_stops_queueing_again_after_two_reruns(self):
        def thrice(fake, ns):
            fake(None, "POST", "/repos/o/r/actions/workflows/capture.yml/dispatches", body={"inputs": {"label": ns.label}})
            fake.runs[0]["run_attempt"] = 3
            bridge.cmd_status("t", "o/r", ns)
        fake, out, err = self.go(thrice, ["dropped"])
        self.assertIn("NOT been queued again", out)
        self.assertEqual(fake.reruns, [])

    def test_status_of_other_states(self):
        fake, out, err = self.go(self.status, ["success"])
        self.assertIn("L1: finished (success)", out)
        fake, out, err = self.go(self.status, ["stopped"])
        self.assertIn("CANCELLED while it was working", out)
        self.assertEqual(fake.reruns, [])
        fake, out, err = self.go(lambda f, ns: bridge.cmd_status("t", "o/r", ns))
        self.assertIn("No run titled 'L1' found", out)

    def test_fetch_with_nothing_to_fetch_says_what_became_of_the_run(self):
        def fetch(fake, ns):
            fake(None, "POST", "/repos/o/r/actions/workflows/capture.yml/dispatches", body={"inputs": {"label": ns.label}})
            bridge.cmd_fetch("t", "o/r", ns)
        fake, out, err = self.go(fetch, ["dropped"])
        self.assertIn("No result files for this label", out)
        self.assertIn("CANCELLED by GitHub before it started", out)
        self.assertIn("Queued it again", out)
        self.assertIn("No results for 'L1'", err)
        fake, out, err = self.go(fetch, ["success"])
        self.assertIsNone(err)
        self.assertIn("# summary", out)


if __name__ == "__main__":
    unittest.main()
