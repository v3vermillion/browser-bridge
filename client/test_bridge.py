"""Unit tests for the client's command parsing (no network). Run: python3 -m unittest client/test_bridge.py"""
import argparse
import json
import os
import subprocess
import sys
import tempfile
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


class GitFallback(unittest.TestCase):
    """Session branches written with git push when the API refuses (as behind an AI sandbox's proxy).
    GitHub is a throwaway repository on this machine; the API is replaced by a stand-in that refuses writes."""
    REFUSAL = "HTTP 403 on POST /repos/o/r/git/refs. Forbidden. GitHub said: Write access to this GitHub API path is not permitted through this proxy"

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.origin = os.path.join(self.tmp.name, "origin.git")
        subprocess.run(["git", "init", "-q", "--bare", self.origin], check=True)
        self.old = (bridge.request, os.getcwd(), dict(os.environ))
        os.chdir(self.tmp.name)  # not a checkout: the client uses a scratch repository of its own
        os.environ["BRIDGE_GIT_REMOTE"] = self.origin
        os.environ.pop("BRIDGE_BRANCH_WRITES", None)
        os.environ["TMPDIR"] = self.tmp.name
        tempfile.tempdir = None
        self.calls = []

        def fake(token, method, path, body=None, **kw):
            self.calls.append((method, path))
            if method == "GET" and "/git/ref/heads/" in path:
                raise bridge.BridgeError("HTTP 404 on GET. Not found.")
            if method in ("POST", "PUT", "DELETE") and ("/git/refs" in path or "/contents/" in path):
                raise bridge.BridgeError(self.REFUSAL)
            if method == "POST" and path.endswith("/dispatches"):
                self.dispatched = body
                return {}
            if method == "GET" and path.endswith("/repos/o/r"):
                return {"default_branch": "main"}
            raise AssertionError(f"unexpected call {method} {path}")
        bridge.request = fake

    def tearDown(self):
        bridge.request = self.old[0]
        os.chdir(self.old[1])
        os.environ.clear()
        os.environ.update(self.old[2])
        tempfile.tempdir = None
        self.tmp.cleanup()

    def origin_git(self, *a):
        return subprocess.run(["git", "--git-dir", self.origin, *a], capture_output=True, text=True)

    def test_branch_and_commands_travel_by_git_when_the_api_refuses(self):
        st = {}
        ch = bridge.CommandBranch("tok", "o/r", "t1", st)
        ch.create("0" * 40, {"brief.md": b"# brief", "files/My app.html": b"<p>hi</p>"})
        self.assertEqual(st["writes"], "git")
        self.assertEqual(self.origin_git("show", "bs-t1-cmd:brief.md").stdout, "# brief")
        self.assertEqual(self.origin_git("show", "bs-t1-cmd:files/My app.html").stdout, "<p>hi</p>")
        before = len(self.calls)
        # a later command, from a new process: straight to git, no further API attempt, built on the first commit
        ch2 = bridge.CommandBranch("tok", "o/r", "t1", st)
        ch2.add("cmd/0001.json", b'{"action":"observe"}', "cmd 1: observe")
        ch2.add("cmd/0002.json", b'{"action":"end"}', "cmd 2: end")
        self.assertEqual(len(self.calls), before)
        self.assertEqual(self.origin_git("show", "bs-t1-cmd:cmd/0001.json").stdout, '{"action":"observe"}')
        self.assertEqual(self.origin_git("show", "bs-t1-cmd:cmd/0002.json").stdout, '{"action":"end"}')
        self.assertEqual(self.origin_git("show", "bs-t1-cmd:brief.md").stdout, "# brief")
        log = self.origin_git("log", "--format=%an <%ae> %s", "bs-t1-cmd").stdout.strip().splitlines()
        self.assertEqual(len(log), 3)
        self.assertTrue(all(l.startswith("browser-bridge <browser-bridge@users.noreply.github.com>") for l in log), log)

    def test_empty_branch_and_lost_local_copy(self):
        st = {}
        bridge.CommandBranch("tok", "o/r", "t2", st).create("0" * 40, {})
        self.assertEqual(self.origin_git("rev-list", "--count", "bs-t2-cmd").stdout.strip(), "1")
        # the client's own copy of the commits is gone (another machine, a cleared temp folder): it fetches and carries on
        import shutil
        shutil.rmtree(os.path.join(self.tmp.name, "browser-bridge-git"))
        bridge.CommandBranch("tok", "o/r", "t2", st).add("cmd/0001.json", b"{}", "cmd 1")
        self.assertEqual(self.origin_git("rev-list", "--count", "bs-t2-cmd").stdout.strip(), "2")

    def test_someone_else_moved_the_branch(self):
        st = {}
        ch = bridge.CommandBranch("tok", "o/r", "t3", st)
        ch.create("0" * 40, {"brief.md": b"x"})
        other = {"writes": "git", "cmdTip": st["cmdTip"]}
        bridge.CommandBranch("tok", "o/r", "t3", other).add("cmd/0001.json", b"1", "cmd 1")
        ch.add("cmd/0002.json", b"2", "cmd 2")  # st still points at the first commit
        self.assertEqual(self.origin_git("show", "bs-t3-cmd:cmd/0001.json").stdout, "1")
        self.assertEqual(self.origin_git("show", "bs-t3-cmd:cmd/0002.json").stdout, "2")

    def test_api_only_mode_does_not_fall_back(self):
        os.environ["BRIDGE_BRANCH_WRITES"] = "api"
        with self.assertRaises(bridge.BridgeError) as e:
            bridge.CommandBranch("tok", "o/r", "t4", {}).create("0" * 40, {})
        self.assertIn("not permitted through this proxy", str(e.exception))
        self.assertNotEqual(self.origin_git("rev-parse", "bs-t4-cmd").returncode, 0)

    def test_other_api_errors_are_not_hidden_by_a_fallback(self):
        def conflict(token, method, path, body=None, **kw):
            if method == "GET":
                raise bridge.BridgeError("HTTP 404 on GET. Not found.")
            raise bridge.BridgeError("HTTP 422 on POST /repos/o/r/git/refs. GitHub said: Reference already exists")
        bridge.request = conflict
        with self.assertRaises(bridge.BridgeError) as e:
            bridge.CommandBranch("tok", "o/r", "t5", {}).create("0" * 40, {})
        self.assertIn("HTTP 422", str(e.exception))

    def test_both_ways_refused_says_both(self):
        os.environ["BRIDGE_GIT_REMOTE"] = os.path.join(self.tmp.name, "no-such-repo.git")
        with self.assertRaises(bridge.BridgeError) as e:
            bridge.CommandBranch("tok", "o/r", "t6", {}).create("0" * 40, {"brief.md": b"x"})
        self.assertIn("Through the API", str(e.exception))
        self.assertIn("With git", str(e.exception))

    def test_cleanup_by_git_then_by_workflow(self):
        st = {}
        ch = bridge.CommandBranch("tok", "o/r", "t7", st)
        ch.create("0" * 40, {})
        self.assertEqual(ch.delete_branches(["bs-t7-cmd"]), "git")
        self.assertNotEqual(self.origin_git("rev-parse", "--verify", "-q", "bs-t7-cmd").returncode, 0)
        # where git may not delete either (an AI sandbox's proxy), the repo's maintenance workflow is asked to
        ch = bridge.CommandBranch("tok", "o/r", "t8", {"ref": "some-branch"})
        ch.create("0" * 40, {})
        os.environ["BRIDGE_GIT_REMOTE"] = os.path.join(self.tmp.name, "no-such-repo.git")
        ch2 = bridge.CommandBranch("tok", "o/r", "t8", {"writes": "git", "ref": "some-branch"})
        self.assertEqual(ch2.delete_branches(["bs-t8-cmd", "bs-t8-out"]), "workflow")
        self.assertEqual(self.dispatched, {"ref": "some-branch", "inputs": {"action": "clean-sessions", "id": "t8"}})

    def test_token_never_on_a_command_line(self):
        seen = []
        real = subprocess.run

        def spy(cmd, *a, **kw):
            seen.append(" ".join(map(str, cmd)))
            return real(cmd, *a, **kw)
        subprocess.run = spy
        try:
            bridge.CommandBranch("s3cr3t-token-value", "o/r", "t9", {}).create("0" * 40, {"brief.md": b"x"})
        finally:
            subprocess.run = real
        self.assertTrue(seen)
        self.assertFalse(any("s3cr3t-token-value" in c for c in seen))



if __name__ == "__main__":
    unittest.main()
