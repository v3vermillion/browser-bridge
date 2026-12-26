"""Unit tests for the client's command parsing (no network). Run: python3 -m unittest client/test_bridge.py"""
import argparse
import base64
import re
import json
import os
import subprocess
import shutil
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

    def test_windows_browsers(self):
        ns = argparse.Namespace(os="windows", job=None, url="https://example.org", file=None, devices=None, browsers="edge,firefox",
                                print=False, theme=None, zoom=None, windows="11", preset=None)
        self.assertEqual(bridge.build_job(ns)["browsers"], ["edge", "firefox"])
        ns.browsers = "edge,safari"
        with self.assertRaisesRegex(bridge.BridgeError, "not safari"):
            bridge.build_job(ns)

    def test_mac_windows(self):
        self.assertEqual(build("scrollbars", "always"), {"action": "scrollbars", "value": "always"})
        for ok in ("desktop", "macbook", "small", "1280x800"):
            self.assertEqual(bridge.mac_device(ok), ok)
        for bad in ("mobile", "iPhone 15", "1280x800@2"):
            with self.assertRaises(bridge.BridgeError):
                bridge.mac_device(bad)

    def test_what_a_mac_session_does_not_offer_is_said_before_a_machine_is_started(self):
        for extra, says in ((["--camera", "FILE"], "--camera"), (["--location", "48.8,2.3"], "--location"), (["--browser", "firefox"], "runs Safari"),
                            (["--device", "mobile"], "size of the Safari window"), (["--scale", "125"], "belong to Windows")):
            args = ["session", "start", "https://example.org", "--os", "mac", "--no-brief", "test", *extra]
            here = subprocess.run([sys.executable, bridge.__file__, *args], capture_output=True, text=True, timeout=30,
                                  env={**os.environ, "GH_TOKEN": "none", "BRIDGE_REPO": "o/r", "HTTPS_PROXY": "http://127.0.0.1:9"})
            self.assertNotEqual(here.returncode, 0)
            self.assertIn(says, here.stderr + here.stdout)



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
        self.wait, bridge.PUSH_AGAIN_S = bridge.PUSH_AGAIN_S, 0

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
        bridge.PUSH_AGAIN_S = self.wait
        os.chdir(self.old[1])
        os.environ.clear()
        os.environ.update(self.old[2])
        tempfile.tempdir = None
        self.tmp.cleanup()

    def origin_git(self, *a):
        return subprocess.run(["git", "--git-dir", self.origin, *a], capture_output=True, text=True)

    def refuse_pushes(self, times):
        """GitHub (the throwaway repository) refuses the next pushes, as a busy proxy or a dropped connection would."""
        hook = os.path.join(self.origin, "hooks", "pre-receive")
        left = os.path.join(self.tmp.name, "refusals-left")
        with open(left, "w") as fh:
            fh.write(str(times))
        with open(hook, "w") as fh:
            fh.write(f'#!/bin/sh\nn=$(cat "{left}")\nif [ "$n" -gt 0 ]; then echo $((n-1)) > "{left}"; echo "busy, try again" >&2; exit 1; fi\n')
        os.chmod(hook, 0o755)

    @unittest.skipIf(os.name == "nt", "the stand-in for a refusing server is a shell hook")
    def test_a_push_that_is_refused_or_lost_is_sent_again(self):
        st = {}
        ch = bridge.CommandBranch("tok", "o/r", "t5", st)
        ch.create("0" * 40, {"brief.md": b"# brief"})
        self.refuse_pushes(2)
        ch.add("cmd/0001.json", b'{"action":"observe"}', "cmd 1: observe")
        self.assertEqual(self.origin_git("show", "bs-t5-cmd:cmd/0001.json").stdout, '{"action":"observe"}')
        self.assertEqual(self.origin_git("rev-list", "--count", "bs-t5-cmd").stdout.strip(), "2")   # sent once, not twice
        self.refuse_pushes(99)
        with self.assertRaises(bridge.BridgeError) as e:
            ch.add("cmd/0002.json", b'{"action":"end"}', "cmd 2: end")
        self.assertIn("busy, try again", str(e.exception))                                          # the reason, not just "failed"
        self.assertNotEqual(self.origin_git("show", "bs-t5-cmd:cmd/0002.json").returncode, 0)

    def test_a_second_session_with_the_same_name_is_refused(self):
        bridge.CommandBranch("tok", "o/r", "twin", {}).create("0" * 40, {"brief.md": b"first"})
        saved = bridge.ref_sha
        bridge.ref_sha = lambda token, repo, branch: self.origin_git("rev-parse", "-q", "--verify", f"refs/heads/{branch}").stdout.strip() or None
        try:
            with self.assertRaises(bridge.BridgeError) as e:
                bridge.CommandBranch("tok", "o/r", "twin", {}).create("0" * 40, {"brief.md": b"second"})
        finally:
            bridge.ref_sha = saved
        self.assertIn("already exists", str(e.exception))
        self.assertEqual(self.origin_git("show", "bs-twin-cmd:brief.md").stdout, "first")      # the first session's branch is untouched
        self.assertEqual(self.origin_git("rev-list", "--count", "bs-twin-cmd").stdout.strip(), "1")

    def test_names_given_by_default_differ_even_in_the_same_second(self):
        names = {bridge.default_name("s", "%m%d%H%M%S") for _ in range(200)}
        self.assertGreater(len(names), 190)
        for n in names:
            self.assertRegex(n, r"^s\d{10}-[0-9a-f]{4}$")
        self.assertTrue(bridge.LABEL_RE.match(bridge.default_name("run-", "%Y%m%d-%H%M%S")))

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



class HumanPace(unittest.TestCase):
    """The shorthand for actions carried out at a person's pace."""

    def cmd(self, *tokens):
        return bridge.build_command(list(tokens), args())

    def test_targets(self):
        self.assertEqual(self.cmd("human", "hover", "3", "until=.menu"), {"action": "human", "do": "hover", "ref": 3, "until": ".menu"})
        self.assertEqual(self.cmd("human", "click", "Sign", "in"), {"action": "human", "do": "click", "text": "Sign in"})
        self.assertEqual(self.cmd("human", "drag", "5", "to", "9", "clip=1"), {"action": "human", "do": "drag", "from": {"ref": 5}, "to": {"ref": 9}, "clip": 1})
        self.assertEqual(self.cmd("human", "drag", "Card", "one", "to", "Done", "column")["to"], {"text": "Done column"})

    def test_typing_keeps_the_text_as_written(self):
        self.assertEqual(self.cmd("human", "type", "4", "a=b", "and", "more"), {"action": "human", "do": "type", "ref": 4, "value": "a=b and more", "submit": False})
        self.assertEqual(self.cmd("human", "type", "4", "x=1")["value"], "x=1")
        self.assertEqual(self.cmd("human", "type", "4", "secret:login"), {"action": "human", "do": "type", "ref": 4, "secret": "LOGIN", "submit": False})

    def test_scrolling(self):
        self.assertEqual(self.cmd("human", "scroll", "1200"), {"action": "human", "do": "scroll", "dy": 1200})
        self.assertEqual(self.cmd("human", "scroll", "-400")["dy"], -400)
        self.assertEqual(self.cmd("human", "scroll", "to", "7"), {"action": "human", "do": "scroll", "ref": 7})
        self.assertEqual(self.cmd("human", "scroll", "to", "bottom"), {"action": "human", "do": "scroll", "to": "bottom"})
        self.assertEqual(self.cmd("human", "scroll"), {"action": "human", "do": "scroll"})

    def test_several_in_one_command(self):
        batch = self.cmd("human hover 3", "human click Chairs")
        self.assertEqual([a["do"] for a in batch["actions"]], ["hover", "click"])

    def test_refusals(self):
        for bad in (["human"], ["human", "fly", "3"], ["human", "drag", "5"], ["human", "drag", "to", "9"], ["human", "type", "4"], ["human", "hover"], ["human", "scroll", "sideways"]):
            with self.assertRaises(bridge.BridgeError):
                bridge.build_command(bad, args())

    def test_plain_text_is_stopped_before_a_password_field_here_too(self):
        with self.assertRaises(bridge.BridgeError):
            bridge.refuse_public_passwords({"passwordRefs": [4]}, self.cmd("human", "type", "4", "hunter2"))
        bridge.refuse_public_passwords({"passwordRefs": [4]}, self.cmd("human", "type", "4", "secret:login"))


class PrivateRelay(unittest.TestCase):
    """The private channel's sealing and its place-keeping, against a small relay kept in this process."""
    KEY = bytes([7]) * 32
    RELAY = ("http://x", KEY)
    # Sealed by engine/channel.mjs with the key above for session "vector-1", machine -> client.
    FROM_NODE = ("AXJLjoRGASKbW5kbWvvoREUR0+xgRuYiXWpIPXWqzGka/DfMRQSFvmFkXu287aB/7CNdgagTCknA6Irgh2LhWRxHcFW5UOjQjXxH14iP0zVtBLy2L4uSlADO81"
                 "JjiSelq3fM2kJuGl0liRnqAVBC+JHH5MJNXZtWhjrxiPufKWA5tidjei7K")

    def test_reads_what_the_machine_sealed(self):
        import base64
        link = bridge.RelayLink(self.RELAY, "vector-1")
        header, files = bridge.open_sealed(link.read_keys, base64.b64decode(self.FROM_NODE))
        self.assertEqual(header, {"t": "result", "seq": 3, "note": "café"})
        self.assertEqual(files, [("a.txt", b"alpha"), ("d/b.bin", bytes([0, 1, 2, 255]))])
        self.assertEqual(bridge.relay_token(self.KEY), "dbfdcdac4dd903a23c02ba0a0ab9df15bfb3cbb75b6fb091f8cae781f65794da")
        self.assertEqual(link.sid, "f0dd91a74f9b7a4de40dbad8767edbe392386629")

    def test_refuses_a_changed_message_and_one_for_another_session(self):
        client, machine = bridge.RelayLink(self.RELAY, "s1"), bridge.RelayLink(self.RELAY, "s1", me="machine")
        sealed = bridge.seal(client.send_keys, {"t": "cmd", "seq": 1, "cmd": {"action": "type", "value": "hello"}}, [("f", b"x" * 1000)])
        self.assertNotIn(b"hello", sealed)
        self.assertEqual(bridge.open_sealed(machine.read_keys, sealed)[0]["cmd"]["value"], "hello")
        changed = bytearray(sealed)
        changed[40] ^= 1
        for keys, data in ((machine.read_keys, bytes(changed)), (client.read_keys, sealed),
                           (bridge.RelayLink(self.RELAY, "s2", me="machine").read_keys, sealed),
                           (bridge.RelayLink(("http://x", bytes(32)), "s1", me="machine").read_keys, sealed)):
            with self.assertRaises(bridge.RelayError):
                bridge.open_sealed(keys, data)

    def test_relay_address_and_key(self):
        url, key = bridge.parse_relay("https://relay.example.workers.dev/#" + "A" * 43)
        self.assertEqual((url, len(key)), ("https://relay.example.workers.dev", 32))
        for bad in ("https://relay.example.workers.dev", "relay#" + "A" * 43, "https://x#short"):
            with self.assertRaises(bridge.RelayError):
                bridge.parse_relay(bad)

    def fake_relay(self):
        """call() replaced by mailboxes in memory, numbered and confirmed as relay/core.mjs does."""
        state = {"epoch": "e1", "boxes": {}}

        def call(link, method, path, body=None, wait=0):
            box, _, query = path.rsplit("/", 1)[1].partition("?")
            frames = state["boxes"].setdefault(box, [])
            if method == "POST":
                n = (frames[-1][0] if frames else state.get("n" + box, 0)) + 1
                state["n" + box] = n
                frames.append((n, body))
                return json.dumps({"n": n, "epoch": state["epoch"]}).encode(), {}
            q = dict(p.split("=") for p in query.split("&"))
            after = int(q["after"]) if q["epoch"] == state["epoch"] else 0
            frames[:] = [f for f in frames if f[0] > after]
            import struct
            return b"".join(struct.pack(">II", n, len(b)) + b for n, b in frames), {"x-relay-epoch": state["epoch"]}
        return state, call

    def test_keeps_its_place_and_notices_a_restart(self):
        state, call = self.fake_relay()
        old, bridge.RelayLink.call = bridge.RelayLink.call, call
        try:
            st = {}
            client, machine = bridge.RelayLink(self.RELAY, "s1", st), bridge.RelayLink(self.RELAY, "s1", me="machine")
            big = os.urandom(bridge.RELAY_PART * 2 + 5)
            machine.send({"t": "result", "seq": 1, "result": {"ok": True}}, [("big.bin", big)])
            self.assertEqual(len(state["boxes"]["c"]), 3)               # a large message travels as several frames
            got = client.receive(wait=0)
            self.assertEqual((got[0][0]["seq"], got[0][1][0][1] == big), (1, True))
            self.assertEqual(st["relay"], {"after": 3, "epoch": "e1"})  # the place is kept in the session's state
            self.assertEqual(bridge.RelayLink(self.RELAY, "s1", st).receive(wait=0), [])   # a later run does not read it twice
            state.update(epoch="e2", boxes={}, nc=0)                    # the relay restarts: memory gone, numbers start again
            machine.send({"t": "result", "seq": 2, "result": {}})
            later = bridge.RelayLink(self.RELAY, "s1", st)
            self.assertEqual([h["seq"] for h, _ in later.receive(wait=0) + later.receive(wait=0)], [2])
            self.assertTrue(later.restarted)
        finally:
            bridge.RelayLink.call = old

    def test_a_result_cannot_write_outside_its_folder(self):
        with tempfile.TemporaryDirectory() as d:
            st = {"out": os.path.join(d, "session")}
            saved = bridge.relay_save(st, 4, {"ok": True}, [("shot.jpg", b"1"), ("2/shot.jpg", b"2"), ("../../escape.txt", b"3"), ("/abs.txt", b"4")])
            self.assertEqual(sorted(os.path.relpath(p, st["out"]) for p in saved), [os.path.join("0004", "2", "shot.jpg"), os.path.join("0004", "shot.jpg")])
            self.assertFalse(os.path.exists(os.path.join(d, "escape.txt")))
class FakeGitHub:
    """Stands in for bridge.request: capture runs that end as a script says, and a results branch."""

    def __init__(self, endings, results=()):
        self.endings = list(endings)      # per dispatch: "success" | "dropped" (cancelled, never got a machine) | "stopped" (cancelled while working)
        self.results = set(results)       # labels with a folder on the results branch
        self.runs, self.dispatched, self.reruns = [], [], []
        self.files = ["summary.md"]       # what a results folder holds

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
            return {"tree": [{"type": "blob", "path": f"results/{l}/{f}", "size": 20} for l in self.results for f in self.files]}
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


class BeforeAfter(unittest.TestCase):
    """compare: what a version may be, and what is sent for it (docs/compare.md)."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.old = os.getcwd()
        os.chdir(self.tmp.name)
        env = {**os.environ, **bridge.GIT_IDENT}
        git = lambda *a: subprocess.run(["git", *a], check=True, capture_output=True, env=env)  # noqa: E731
        git("init", "-q", ".")
        os.makedirs("site/img")
        open("site/index.html", "w").write("<p>one</p>")
        open("site/img/a b (1).svg", "w").write("<svg/>")
        open("notes.txt", "w").write("not part of the site")
        os.symlink("/etc/hostname", "site/link.html")
        git("add", "-A"), git("commit", "-q", "-m", "one")
        open("site/index.html", "w").write("<p>two</p>")
        git("add", "-A"), git("commit", "-q", "-m", "two")
        open("site/index.html", "w").write("<p>three, not committed</p>")

    def tearDown(self):
        os.chdir(self.old)
        self.tmp.cleanup()

    def args(self, **kw):
        ns = argparse.Namespace(before=None, after=None, pages=None, devices=None, browsers=None, os="linux", windows="11", theme=None,
                                zoom=None, hide=None, wait=None, detail=None, steps=None, once=False)
        ns.__dict__.update(kw)
        return ns

    def test_two_addresses_send_no_files(self):
        job, files = bridge.build_compare_job(self.args(before="https://example.org/", after="https://staging.example.org/", pages="/,/about", devices="desktop,mobile"))
        self.assertEqual(files, {})
        self.assertEqual(job, {"compare": {"before": "https://example.org/", "after": "https://staging.example.org/"}, "pages": ["/", "/about"], "devices": ["desktop", "mobile"]})

    def test_two_commits_are_read_with_git_and_sent_as_files(self):
        job, files = bridge.build_compare_job(self.args(before="HEAD~1:site", after="HEAD:site/"))
        self.assertEqual(job["compare"], {"before": {"sent": "before", "name": "HEAD~1:site"}, "after": {"sent": "after", "name": "HEAD:site/"}})
        self.assertEqual(files["before/index.html"], b"<p>one</p>")
        self.assertEqual(files["after/index.html"], b"<p>two</p>")   # the commit, not what is on disk now
        self.assertEqual(files["after/img/a b (1).svg"], b"<svg/>")
        self.assertEqual(sorted(files), ["after/img/a b (1).svg", "after/index.html", "before/img/a b (1).svg", "before/index.html"])   # the link is not sent

    def test_a_commit_against_what_is_on_disk_now(self):
        job, files = bridge.build_compare_job(self.args(before="HEAD:site/index.html", after="site/index.html"))
        self.assertEqual(files, {"before/index.html": b"<p>two</p>", "after/index.html": b"<p>three, not committed</p>"})
        _, files = bridge.build_compare_job(self.args(before="HEAD:site", after="site"))
        self.assertNotIn("after/link.html", files)   # a link on disk is not followed either
        self.assertEqual(files["after/index.html"], b"<p>three, not committed</p>")

    def test_an_address_against_files(self):
        job, files = bridge.build_compare_job(self.args(before="https://example.org/", after="site", os="windows", theme="dark", zoom=150, once=True))
        self.assertEqual(job["compare"], {"before": "https://example.org/", "after": {"sent": "after", "name": "site"}})
        self.assertEqual((job["os"], job["theme"], job["zoom"], job["twice"]), ("windows", "dark", 150, False))
        self.assertTrue(all(f.startswith("after/") for f in files))

    def test_what_is_refused(self):
        for kw, said in [
            (dict(before="nowhere.html", after="site"), "not a web address, a file or folder here, or REV:PATH"),
            (dict(before="nosuchrev:site", after="site"), "not a web address"),
            (dict(before="HEAD:nothing-here", after="site"), "there is nothing at"),
            (dict(before="site", after="site", theme="dark"), "add --os windows"),
            (dict(before="site", after="site", os="windows", browsers="firefox"), "uses Microsoft Edge"),
        ]:
            with self.assertRaises(bridge.BridgeError) as e:
                bridge.build_compare_job(self.args(**kw))
            self.assertIn(said, str(e.exception))
        os.makedirs("odd")
        open("odd/a;b.html", "w").write("x")
        with self.assertRaises(bridge.BridgeError) as e:
            bridge.build_compare_job(self.args(before="odd", after="site"))
        self.assertIn("cannot be sent", str(e.exception))
        os.makedirs("big")
        for i in range(bridge.COMPARE_MAX_FILES + 1):
            open(f"big/{i}.txt", "w").write("x")
        with self.assertRaises(bridge.BridgeError) as e:
            bridge.build_compare_job(self.args(before="big", after="site"))
        self.assertIn("more than one comparison takes", str(e.exception))

    def test_the_command_is_reached_from_the_command_line(self):
        seen = []
        saved = (bridge.cmd_compare, sys.argv, dict(os.environ))
        bridge.cmd_compare = lambda token, repo, args: seen.append((repo, args.before, args.after, args.os))
        sys.argv = ["bridge.py", "compare", "--before", "HEAD~1:site", "--after", "site", "--os", "windows"]
        os.environ.update(BRIDGE_REPO="o/r", BRIDGE_TOKEN="t", GH_TOKEN="t")
        try:
            bridge.main()
        finally:
            bridge.cmd_compare, sys.argv = saved[0], saved[1]
            os.environ.clear()
            os.environ.update(saved[2])
        self.assertEqual(seen, [("o/r", "HEAD~1:site", "site", "windows")])

    def test_the_files_go_to_the_job_branch_and_the_marked_pictures_come_back(self):
        import contextlib
        import io
        github = FakeGitHub(["success"])
        github.files = ["summary.md", "manifest.json", "index-html/chromium-desktop/after-marked.jpg", "index-html/chromium-desktop/before-marked.jpg",
                        "index-html/chromium-desktop/before.jpg", "index-html/chromium-desktop/changes/01.jpg"]
        made = []

        def fake(token, method, path, body=None, **kw):
            if method == "POST" and path.endswith("/git/refs"):
                return made.append(body["ref"])
            if method == "POST" and path.endswith("/dispatches"):
                self.job = json.loads(body["inputs"]["job"])
            return github(token, method, path, body, **kw)
        sent = {}
        saved = (bridge.request, bridge.FIND_EVERY_S, bridge.WAIT_EVERY_S, bridge.put_file, bridge.ref_sha)
        bridge.request, bridge.FIND_EVERY_S, bridge.WAIT_EVERY_S = fake, 0, 0
        bridge.put_file = lambda token, repo, path, data, branch, message: sent.setdefault(branch, {}).update({path: data})
        bridge.ref_sha = lambda token, repo, ref: None if ref.startswith("bj-") else "abc"
        os.environ["BRIDGE_BRANCH_WRITES"] = "api"
        ns = self.args(before="HEAD~1:site/index.html", after="site/index.html", label="cmp1", ref="main", no_wait=False, timeout=30,
                       requeue=0, include=None, all=False, out=os.path.join(self.tmp.name, "got"), brief=None, no_brief="test")
        out = io.StringIO()
        try:
            with contextlib.redirect_stdout(out):
                bridge.cmd_compare("t", "o/r", ns)
        finally:
            bridge.request, bridge.FIND_EVERY_S, bridge.WAIT_EVERY_S, bridge.put_file, bridge.ref_sha = saved
            os.environ.pop("BRIDGE_BRANCH_WRITES", None)
        self.assertEqual(sent, {"bj-cmp1": {"before/index.html": b"<p>one</p>", "after/index.html": b"<p>three, not committed</p>"}})
        self.assertEqual(made, ["refs/heads/bj-cmp1"])
        self.assertEqual(self.job["compare"]["before"], {"sent": "before", "name": "HEAD~1:site/index.html"})
        self.assertIn("PUBLIC while they are there", out.getvalue())
        got = sorted(os.path.relpath(os.path.join(d, f), ns.out).replace(os.sep, "/") for d, _, fs in os.walk(ns.out) for f in fs)
        self.assertEqual([g.split("/", 1)[-1] for g in got if g.endswith(".jpg")],
                         ["index-html/chromium-desktop/after-marked.jpg", "index-html/chromium-desktop/before-marked.jpg"])


class FilesInAndOut(unittest.TestCase):
    """download, save and upload (docs/files.md): the shorthand, what is sent with a step, and what is printed."""

    def setUp(self):
        self.dir = tempfile.mkdtemp()
        self.pdf = os.path.join(self.dir, "my report (final).pdf")
        self.png = os.path.join(self.dir, "pic=1.png")
        open(self.pdf, "wb").write(b"%PDF-1.4 test")
        open(self.png, "wb").write(b"\x89PNG test")
        self.addCleanup(shutil.rmtree, self.dir, True)

    def test_download_and_save(self):
        self.assertEqual(build("download", "7"), {"action": "download", "ref": 7})
        self.assertEqual(build("download", "Export", "my", "data", "wait=60"), {"action": "download", "text": "Export my data", "wait": 60})
        self.assertEqual(build("download", "https://example.org/a.zip?x=1"), {"action": "download", "url": "https://example.org/a.zip?x=1"})
        self.assertEqual(build("download", "selector=#export"), {"action": "download", "selector": "#export"})
        self.assertEqual(build("save"), {"action": "save"})

    def test_upload_shorthand(self):
        self.assertEqual(build("upload", "7", self.pdf), {"action": "upload", "ref": 7, "files": [self.pdf]})
        self.assertEqual(build("upload", self.pdf), {"action": "upload", "files": [self.pdf]})
        self.assertEqual(build("upload", "Choose", "a", "file", self.pdf, self.png), {"action": "upload", "text": "Choose a file", "files": [self.pdf, self.png]})
        self.assertEqual(build("upload", "selector=#drop", self.png, "https://example.org/b.csv", "drop=1"),
                         {"action": "upload", "selector": "#drop", "files": [self.png, "https://example.org/b.csv"], "drop": 1})
        for bad in (["upload"], ["upload", "7"], ["upload", self.pdf, "7"], ["upload", "7", os.path.join(self.dir, "missing.pdf")]):
            with self.assertRaises(bridge.BridgeError):
                build(*bad)

    def test_files_are_sent_under_plain_names_and_no_local_path_leaves(self):
        cmd = {"action": "batch", "actions": [
            {"action": "upload", "ref": 3, "files": [self.pdf, "https://example.org/b.csv", "files/sent-at-start.html", self.png]},
            {"action": "tap", "ref": 4},
            {"action": "upload", "file": self.pdf}]}
        send = bridge.take_uploads(cmd, 12)
        self.assertEqual(cmd["actions"][0]["files"], ["up/12/my report (final).pdf", "https://example.org/b.csv", "files/sent-at-start.html", "up/12/pic_1.png"])
        self.assertEqual(cmd["actions"][2], {"action": "upload", "files": ["up/12/2_my report (final).pdf"]})
        self.assertEqual({k: v[:4] for k, v in send.items()}, {"up/12/my report (final).pdf": b"%PDF", "up/12/pic_1.png": b"\x89PNG", "up/12/2_my report (final).pdf": b"%PDF"})
        self.assertNotIn(self.dir, json.dumps(cmd))
        # every name is one the machine accepts as "sent with the command", and nothing else
        for name in send:
            self.assertRegex(name, r"^up/\d{1,6}/(?![. ]+$)[A-Za-z0-9 ._()-]{1,120}$")

    def test_what_is_refused_before_anything_is_sent(self):
        with self.assertRaises(bridge.BridgeError) as e:
            bridge.take_uploads({"action": "upload", "files": [os.path.join(self.dir, "gone.txt")]}, 1)
        self.assertIn("Nothing was sent", str(e.exception))
        old = bridge.UPLOAD_MAX_BYTES
        bridge.UPLOAD_MAX_BYTES = 10
        try:
            with self.assertRaises(bridge.BridgeError) as e:
                bridge.take_uploads({"action": "upload", "files": [self.pdf]}, 1)
            self.assertIn("Nothing was sent", str(e.exception))
        finally:
            bridge.UPLOAD_MAX_BYTES = old

    def _do(self, st, tokens, result):
        """Runs `session do ...` against stand-ins for the two channels; returns (what was sent, what was printed)."""
        import contextlib
        import io
        sent = []

        class Branch:
            def __init__(self, *a, **k):
                pass

            def add(self, path, data, message):
                sent.append(("git", path, data))

        class Link:
            def __init__(self, *a, **k):
                pass

            def send(self, header, files=()):
                sent.append(("relay", header, list(files)))

        saved = {k: getattr(bridge, k) for k in ("load_session", "save_session", "CommandBranch", "RelayLink", "wait_result", "relay_wait", "load_relay")}
        bridge.load_session, bridge.save_session = (lambda: dict(st)), (lambda s: None)
        bridge.CommandBranch, bridge.RelayLink, bridge.load_relay = Branch, Link, (lambda a=None: {"url": "https://relay.test", "key": "k"})
        bridge.wait_result = lambda *a, **k: (result, [])
        bridge.relay_wait = lambda *a, **k: (result, [])
        out = io.StringIO()
        try:
            with contextlib.redirect_stdout(out):
                bridge.cmd_session("tok", "o/r", argparse.Namespace(session_cmd="do", tokens=tokens, json=None, submit=False, css_file=None, css=None,
                                                                    html_file=None, no_shot=False, timeout=60, frames=False))
        finally:
            for k, v in saved.items():
                setattr(bridge, k, v)
        return sent, out.getvalue()

    RESULT = {"seq": 5, "action": "upload", "ok": True, "ms": 900, "upload": {"files": [{"name": "my report (final).pdf", "bytes": 13}], "how": "the file field",
                                                                               "into": 'input#cv ("Your CV")', "received": [{"name": "my report (final).pdf", "bytes": 13}]}}

    def test_public_session_the_file_goes_to_the_command_branch_before_the_command_and_is_called_public(self):
        sent, said = self._do({"id": "s1", "seq": 4, "out": self.dir}, ["upload", "7", self.pdf], self.RESULT)
        self.assertEqual([(how, path) for how, path, _ in sent], [("git", "up/5/my report (final).pdf"), ("git", "cmd/0005.json")])
        self.assertEqual(sent[0][2], b"%PDF-1.4 test")
        self.assertEqual(json.loads(sent[1][2]), {"action": "upload", "ref": 7, "files": ["up/5/my report (final).pdf"]})
        self.assertIn("anyone who can read the repo can read it there", said)
        self.assertIn('uploaded: my report (final).pdf (13 bytes) into input#cv ("Your CV") (the file field)', said)

    def test_private_session_the_file_travels_sealed_with_the_command(self):
        sent, said = self._do({"id": "p1", "seq": 4, "out": self.dir, "channel": "relay"}, ["upload", self.pdf], self.RESULT)
        self.assertEqual(len(sent), 1)
        how, header, files = sent[0]
        self.assertEqual((how, header["cmd"], files), ("relay", {"action": "upload", "files": ["up/5/my report (final).pdf"]}, [("up/5/my report (final).pdf", b"%PDF-1.4 test")]))
        self.assertIn("through the private relay", said)
        self.assertNotIn("anyone who can read", said)

    def test_what_is_said_about_downloads(self):
        import contextlib
        import io
        res = {"seq": 3, "action": "click", "ok": True, "ms": 1200, "downloads": [
            {"name": "backup.zip", "from": "https://example.org/backup", "bytes": 2 * 1048576, "type": "ZIP archive", "sha256": "ab" * 32, "file": "downloads/backup.zip"},
            {"name": "my-data.csv", "bytes": 900, "type": "CSV table", "sha256": "cd" * 32, "notReturned": "this session is signed in and its results are public"},
            {"name": "huge.iso", "state": "still downloading", "note": "it is returned with the step during which it finishes"},
            {"name": "x.bin", "failed": "canceled"}],
            "fileChooser": {"note": "the page opened a file chooser"}, "shows": {"type": "application/pdf", "note": '"save" returns the file itself'}}
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            bridge.print_result(res, [os.path.join(self.dir, "0003", "downloads", "backup.zip")])
        said = out.getvalue()
        self.assertIn(f"downloaded: backup.zip (2.0 MB, ZIP archive) -> {os.path.join(self.dir, '0003', 'downloads', 'backup.zip')}", said)
        self.assertIn("downloaded but NOT returned: my-data.csv (900 bytes, CSV table): this session is signed in", said)
        self.assertIn("download: huge.iso: still downloading", said)
        self.assertIn("download FAILED: x.bin: canceled", said)
        self.assertIn("file chooser: the page opened a file chooser", said)
        self.assertIn("the window shows a file (application/pdf)", said)

    def test_a_result_on_the_public_channel_cannot_write_outside_its_folder(self):
        res = {"seq": 2, "action": "click", "ok": True, "files": ["shot.jpg", "downloads/a.zip", "../../escape.txt", "downloads/../../../escape2.txt"]}
        saved = {k: getattr(bridge, k) for k in ("ref_sha", "get_raw")}
        bridge.ref_sha = lambda *a: "sha1"
        bridge.get_raw = lambda token, repo, path, ref: json.dumps(res).encode() if path.endswith("result.json") else b"data"
        try:
            st = {"id": "s1", "out": os.path.join(self.dir, "session")}
            _, files = bridge.wait_result("tok", "o/r", st, 2, timeout_s=5)
        finally:
            for k, v in saved.items():
                setattr(bridge, k, v)
        self.assertEqual(sorted(os.path.relpath(p, st["out"]).replace(os.sep, "/") for p in files), ["0002/downloads/a.zip", "0002/shot.jpg"])
        self.assertFalse(os.path.exists(os.path.join(self.dir, "escape.txt")))
        self.assertFalse(os.path.exists(os.path.join(self.dir, "escape2.txt")))


class LayoutTourZoomUntil(unittest.TestCase):

    def test_quoted_names_inside_a_step_written_as_one_string(self):
        ns = argparse.Namespace(json=None, submit=False, css_file=None, css=None, html_file=None, no_shot=False)
        build = lambda *t: bridge.build_command(list(t), ns)
        # The quotes mark where the name begins and ends; they are not part of it.
        self.assertEqual(build('tap "Add to basket"'), {"action": "tap", "text": "Add to basket"})
        self.assertEqual(build('tap "Start" until "Hello World!" within=20'),
                         {"action": "tap", "until": "Hello World!", "within": 20, "text": "Start"})
        self.assertEqual(build('tap "Start"', 'wait 500', 'observe')["actions"][0], {"action": "tap", "text": "Start"})
        self.assertEqual(build('watch tap "Open menu"')["after"], {"action": "tap", "text": "Open menu"})
        # Text to type keeps its quotes; so do quotes inside a word, and a quote that never closes.
        self.assertEqual(build('type 3 He said "yes"')["value"], 'He said "yes"')
        self.assertEqual(build('click selector=a[href="x"]')["selector"], 'a[href="x"]')
        self.assertEqual(build('tap "unclosed')["text"], '"unclosed')
    """The layout check's output, tour, zoom by place and until (docs/layout.md): what is sent and what is printed."""

    def test_zoom_by_place_and_by_element(self):
        self.assertEqual(build("zoom", "16", "227", "120", "60"), {"action": "zoom", "clip": {"x": 16.0, "y": 227.0, "width": 120.0, "height": 60.0}})
        self.assertEqual(build("zoom", "7"), {"action": "zoom", "ref": 7})
        with self.assertRaises(bridge.BridgeError):
            build("zoom", "16", "227", "0", "60")

    def test_evaluate_takes_its_script(self):
        a = bridge.parse_action(["evaluate", "[1, 2].map((x) => x * 2) + ' a=b'"], argparse.Namespace(json=None, no_shot=False))
        self.assertEqual(a["script"], "[1, 2].map((x) => x * 2) + ' a=b'")
        with self.assertRaisesRegex(bridge.BridgeError, "needs a script"):
            bridge.parse_action(["evaluate"], argparse.Namespace(json=None, no_shot=False))

    def test_tour_is_a_step(self):
        self.assertIn("tour", bridge.ACTIONS)
        self.assertEqual(build("tour", "max=5", "tall=1"), {"action": "tour", "max": 5, "tall": 1})

    def test_until_after_any_step(self):
        self.assertEqual(build("tap", "5", "until", "Added"), {"action": "tap", "ref": 5, "until": "Added"})
        self.assertEqual(build("tap", "Add", "to", "cart", "until", "Added to the basket", "within=20"),
                         {"action": "tap", "text": "Add to cart", "until": "Added to the basket", "within": 20})
        self.assertEqual(build("tap", "9", "until", "gone", "Saving"), {"action": "tap", "ref": 9, "until": {"gone": "Saving"}})
        self.assertEqual(build("scroll", "600", "until", "gone"), {"action": "scroll", "dy": 600, "until": "gone"})
        with self.assertRaises(bridge.BridgeError):
            build("tap", "5", "until")
        both = build('tap Start until "Hello World!" within=20', 'wait 100 until gone "Loading"')
        self.assertEqual(both["actions"][0], {"action": "tap", "text": "Start", "until": "Hello World!", "within": 20})
        self.assertEqual(both["actions"][1]["until"], {"gone": "Loading"})
        self.assertEqual(build('tap 5 until "Added"'), {"action": "tap", "ref": 5, "until": "Added"})

    def test_until_is_an_option_where_a_step_takes_free_text(self):
        typed = build("type", "4", "wait", "until", "dawn")
        self.assertEqual(typed["value"], "wait until dawn")
        self.assertNotIn("until", typed)
        self.assertEqual(build("type", "4", "hello", "until=Saved")["until"], "Saved")

    def test_detail_may_be_the_devices_own(self):
        self.assertEqual(bridge.session_detail("device"), "device")
        self.assertEqual(bridge.session_detail("3"), 3)
        with self.assertRaises(bridge.BridgeError):
            bridge.session_detail("9")

    def test_a_result_prints_the_line_each_thing_and_the_notes(self):
        import contextlib
        import io
        res = {"tour": {"note": "4 screens, top to bottom"}, "until": {"text": "Added", "met": True, "afterMs": 1400, "waitedFor": "the words to appear"},
               "layout": {"line": "1 text cut off, 1 tap target under 44 px",
                          "issues": [{"words": 'cut off: "A long label" (div#a) is clipped by its own box, 144 px on the right not shown (at 16,80, 122x20 px)'},
                                     {"words": 'tap target 21x20 px, under 44: "OK" (button#b, number 7) (at 16,227, 21x20 px)'}],
                          "notes": ["1 link inside sentences is as small as the text and not listed"]}}
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            bridge.print_layout(res)
        text = out.getvalue()
        for part in ("tour: 4 screens, top to bottom", 'until: "Added" there after 1.4 s', "layout: 1 text cut off, 1 tap target under 44 px",
                     '- cut off: "A long label" (div#a)', "- tap target 21x20 px, under 44", "note: 1 link inside sentences"):
            self.assertIn(part, text)
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            bridge.print_layout({"layoutError": "page closed", "until": {"text": "Saving", "met": True, "afterMs": 300, "waitedFor": "the words to go"}})
        self.assertIn("layout could not be checked: page closed", out.getvalue())
        self.assertIn('until: "Saving" gone after 0.3 s', out.getvalue())

    def test_a_tap_says_what_it_touched(self):
        import contextlib
        import io
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            bridge.print_result({"ok": True, "action": "tap", "seq": 3, "ms": 900, "title": "Shop", "url": "https://example.org/",
                                 "tapped": 'link "Blue kettle", which lies over the words "Only two left" (they show through it)'}, [])
        self.assertIn('  tapped: link "Blue kettle", which lies over the words "Only two left" (they show through it)', out.getvalue())
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            bridge.print_result({"ok": True, "action": "observe", "seq": 4, "ms": 90, "title": "Shop", "url": "https://example.org/"}, [])
        self.assertNotIn("tapped", out.getvalue())



class BetweenSteps(unittest.TestCase):
    """Nothing missed between steps (docs/between.md): what is printed."""

    def test_a_result_prints_the_line_each_event_and_the_notes(self):
        import contextlib
        import io
        res = {"between": {"line": "1 thing came and went, the layout jumped once", "since": 4,
                           "events": [{"words": 'came and went: "Added. Undo" (message, div.toast) at 16,597, 361x46 px, on the screen for 2.2 s, 1.2 s after step 4; picture: between/01.jpg'},
                                      {"words": "the layout jumped without being touched (shift score 0.07), during this step"}],
                           "notes": ["layout jumps are not measured in this browser (it does not report them)"]}}
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            bridge.print_between(res)
        text = out.getvalue()
        for part in ("between: 1 thing came and went, the layout jumped once", '- came and went: "Added. Undo"', "picture: between/01.jpg",
                     "- the layout jumped without being touched", "note: layout jumps are not measured"):
            self.assertIn(part, text)

    def test_nothing_is_printed_when_nothing_happened(self):
        import contextlib
        import io
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            bridge.print_between({"ok": True})
        self.assertEqual(out.getvalue(), "")
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            bridge.print_between({"betweenError": "page closed"})
        self.assertIn("between steps could not be read: page closed", out.getvalue())



class AppStep(unittest.TestCase):
    """A page opened as an installed web app (docs/installed.md)."""

    def ns(self):
        return argparse.Namespace(json=None, submit=False, css_file=None, css=None, html_file=None, no_shot=False)

    def test_app_update_relaunch(self):
        self.assertEqual(bridge.build_command(["app"], self.ns()), {"action": "app"})
        self.assertEqual(bridge.build_command(["app", "update"], self.ns()), {"action": "app", "value": "update"})
        self.assertEqual(bridge.build_command(["app", "Relaunch"], self.ns()), {"action": "app", "value": "relaunch"})

    def test_other_words_are_refused(self):
        with self.assertRaisesRegex(bridge.BridgeError, "app takes 'update'"):
            bridge.build_command(["app", "install"], self.ns())


class KeyboardStep(unittest.TestCase):
    """The on-screen keyboard at phone sizes (docs/keyboard.md)."""

    def ns(self):
        return argparse.Namespace(json=None, submit=False, css_file=None, css=None, html_file=None, no_shot=False)

    def test_keyboard_and_keyboard_hide(self):
        self.assertEqual(bridge.build_command(["keyboard"], self.ns()), {"action": "keyboard"})
        self.assertEqual(bridge.build_command(["keyboard", "hide"], self.ns()), {"action": "keyboard", "value": "hide"})

    def test_other_words_are_refused(self):
        with self.assertRaisesRegex(bridge.BridgeError, "keyboard takes 'hide'"):
            bridge.build_command(["keyboard", "show"], self.ns())


class Prompts(unittest.TestCase):
    """The phone's own prompts (docs/prompts.md)."""

    def ns(self):
        return argparse.Namespace(json=None, submit=False, css_file=None, css=None, html_file=None, no_shot=False)

    def test_each_answer(self):
        for words, want in ((["location"], {"action": "location"}),
                            (["location", "allow"], {"action": "location", "value": "allow"}),
                            (["location", "48.8584,2.2945"], {"action": "location", "value": "48.8584,2.2945"}),
                            (["location", "-33.86,", "151.21", "accuracy=50"], {"action": "location", "value": "-33.86,151.21", "accuracy": 50}),
                            (["notifications", "deny"], {"action": "notifications", "value": "deny"}),
                            (["notifications"], {"action": "notifications"}),
                            (["share", "done"], {"action": "share", "value": "done"}),
                            (["share", "cancel"], {"action": "share", "value": "cancel"}),
                            (["location", "allow", "until", "You", "are", "at"], {"action": "location", "value": "allow", "until": "You are at"})):
            self.assertEqual(bridge.build_command(words, self.ns()), want, words)

    def test_wrong_words_are_refused_with_the_right_ones(self):
        with self.assertRaisesRegex(bridge.BridgeError, "location takes: allow, deny, ask, or a place as LAT,LON"):
            bridge.build_command(["location", "Paris"], self.ns())
        with self.assertRaisesRegex(bridge.BridgeError, "notifications takes: allow, deny or ask"):
            bridge.build_command(["notifications", "on"], self.ns())
        with self.assertRaisesRegex(bridge.BridgeError, "share takes: done"):
            bridge.build_command(["share", "send"], self.ns())


class DocsCommands(unittest.TestCase):
    """What the docs tell people to type is what the client accepts (docs/guide.md and every other page)."""

    ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
    NEEDS_A_FILE = ("is not a file here", "needs a file")

    def ns(self):
        return argparse.Namespace(json=None, submit=False, css_file=None, css=None, html_file=None, no_shot=False)

    @staticmethod
    def read(page):
        with open(page, encoding="utf-8") as f:
            return f.read()

    def accepted(self, words, where):
        a, tokens, skip = self.ns(), [], 0
        for t in words:
            if skip:
                skip -= 1
            elif t == "--submit":
                a.submit = True
            elif t in ("--timeout", "--json", "--css", "--css-file", "--html-file"):
                skip = 1
            elif t not in ("--frames", "--no-shot", "--cleanup"):
                tokens.append(t)
        try:
            bridge.build_command(tokens, a)
        except bridge.BridgeError as e:
            if not any(n in str(e) for n in self.NEEDS_A_FILE):   # an example file that is not on this machine
                self.fail(f"{where}: {' '.join(words)!r} is refused: {e}")

    def test_every_session_do_line_in_the_docs_is_accepted(self):
        import glob, shlex
        pages = sorted(glob.glob(os.path.join(self.ROOT, "docs", "*.md"))) + [os.path.join(self.ROOT, n) for n in ("README.md", "AGENTS.md")]
        seen = 0
        for page in pages:
            for i, line in enumerate(self.read(page).splitlines(), 1):
                m = re.search(r"(?:bridge\.py|^bridge) session do (.+)$", line.rstrip())
                if not m:
                    continue
                rest = re.sub(r"\s+#\s.*$", "", m.group(1)).split("`")[0].strip()
                self.accepted(shlex.split(rest), f"{os.path.basename(page)}:{i}")
                seen += 1
        self.assertGreater(seen, 40)

    def test_every_step_in_the_guide_is_accepted(self):
        import shlex
        text = self.read(os.path.join(self.ROOT, "docs", "guide.md"))
        steps = text.split("<!-- steps -->")[1].split("<!-- /steps -->")[0]
        words_only = {"dim", "glare", "tilted", "curved", "damaged", "moving", "--installed"}
        seen = 0
        for code in re.findall(r"`([^`]+)`", steps):
            if code in words_only:
                continue
            self.assertIn(code.split()[0], bridge.ACTIONS, f"guide.md: `{code}` is not a step")
            self.accepted(shlex.split(code), "guide.md")
            seen += 1
        self.assertGreater(seen, 60)

    def test_the_client_prints_the_guide(self):
        import io, contextlib
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            bridge.cmd_guide()
        text = out.getvalue()
        self.assertTrue(text.startswith("# The commands, on one page"))
        self.assertIn("- `tap 7` or `tap \"Add to basket\"`: tap it.", text)
        self.assertIn("(docs/tabs.md)", text)
        self.assertNotIn("<!--", text)
        self.assertNotIn("](", text)

    def test_the_guide_fits_a_phone(self):
        text = self.read(os.path.join(self.ROOT, "docs", "guide.md"))
        for block in re.findall(r"```\n(.*?)```", text, re.S):
            for line in block.splitlines():
                self.assertLessEqual(len(line), 48, f"guide.md: a line in a code block is too wide for a phone: {line}")


class TabsAndClock(unittest.TestCase):
    """Several tabs in one session, and the page's clock (docs/tabs.md, docs/clock.md)."""

    def ns(self):
        return argparse.Namespace(json=None, submit=False, css_file=None, css=None, html_file=None, no_shot=False)

    def test_tabs(self):
        for words, want in ((["tabs"], {"action": "tab"}),
                            (["tab", "2"], {"action": "tab", "value": "2"}),
                            (["tab", "new"], {"action": "tab", "value": "new"}),
                            (["tab", "new", "https://example.org/x"], {"action": "tab", "value": "new", "url": "https://example.org/x"}),
                            (["tab", "close"], {"action": "tab", "value": "close"}),
                            (["tab", "close", "3"], {"action": "tab", "value": "close", "tab": 3})):
            self.assertEqual(bridge.build_command(words, self.ns()), want, words)
        for words in (["tab", "two"], ["tabs", "2"], ["tab", "close", "all"], ["tab", "new", "a", "b"]):
            with self.assertRaises(bridge.BridgeError, msg=words):
                bridge.build_command(words, self.ns())

    def test_clock(self):
        for words, want in ((["clock"], {"action": "clock"}),
                            (["clock", "set", "2026-12-31", "23:59:50"], {"action": "clock", "value": "set", "to": "2026-12-31 23:59:50"}),
                            (["clock", "set", "23:59"], {"action": "clock", "value": "set", "to": "23:59"}),
                            (["clock", "forward", "2h"], {"action": "clock", "value": "forward", "to": "2h"}),
                            (["clock", "+90s"], {"action": "clock", "value": "forward", "to": "90s"}),
                            (["clock", "sleep", "8h", "until", "Signed", "out"], {"action": "clock", "value": "sleep", "to": "8h", "until": "Signed out"}),
                            (["clock", "midnight"], {"action": "clock", "value": "midnight"}),
                            (["clock", "zone", "Asia/Tokyo"], {"action": "clock", "value": "zone", "to": "Asia/Tokyo"}),
                            (["clock", "real"], {"action": "clock", "value": "real"})):
            self.assertEqual(bridge.build_command(words, self.ns()), want, words)
        for words in (["clock", "set"], ["clock", "midnight", "now"], ["clock", "back", "2h"]):
            with self.assertRaisesRegex(bridge.BridgeError, "clock takes: set TIME", msg=words):
                bridge.build_command(words, self.ns())

    def test_results_are_printed(self):
        import io, contextlib
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            bridge.print_tabs({"action": "click", "tabs": {"line": "2 tabs open; in front: tab 2", "did": ["a new tab opened (tab 2)"], "note": "n"},
                               "clock": {"line": "2 h later", "notes": ["timers fired once"]}})
        self.assertEqual(out.getvalue(), "  tabs: 2 tabs open; in front: tab 2\n    - a new tab opened (tab 2)\n  clock: 2 h later\n    - timers fired once\n")


class Matrix(unittest.TestCase):
    """One page on several devices, and what an older iPhone lacks (docs/matrix.md)."""

    def ns(self):
        return argparse.Namespace(json=None, submit=False, css_file=None, css=None, html_file=None, no_shot=False)

    def test_matrix(self):
        for words, want in ((["matrix"], {"action": "matrix"}),
                            (["matrix", "iPhone 8", "Galaxy S24", "laptop"], {"action": "matrix", "devices": ["iPhone 8", "Galaxy S24", "laptop"]}),
                            (["matrix", "ios=16"], {"action": "matrix", "ios": 16}),
                            (["matrix", "mobile", "tablet", "ios=0"], {"action": "matrix", "devices": ["mobile", "tablet"], "ios": 0}),
                            (["compat"], {"action": "compat"}),
                            (["compat", "ios=17"], {"action": "compat", "ios": 17})):
            self.assertEqual(bridge.build_command(words, self.ns()), want, words)

    def test_wrong_words_are_refused(self):
        with self.assertRaisesRegex(bridge.BridgeError, "at most 8 devices"):
            bridge.build_command(["matrix"] + ["mobile"] * 9, self.ns())
        with self.assertRaisesRegex(bridge.BridgeError, "compat takes the iOS version as ios=16"):
            bridge.build_command(["compat", "16"], self.ns())


class Gestures(unittest.TestCase):
    """What a finger does beyond tap and swipe (docs/gestures.md)."""

    def ns(self):
        return argparse.Namespace(json=None, submit=False, css_file=None, css=None, html_file=None, no_shot=False)

    def test_each_gesture(self):
        for words, want in ((["longpress", "5"], {"action": "longpress", "ref": 5}),
                            (["longpress", "Blue", "kettle", "hold=900"], {"action": "longpress", "text": "Blue kettle", "hold": 900}),
                            (["longpress", "120,300"], {"action": "longpress", "x": 120.0, "y": 300.0}),
                            (["pinch", "out"], {"action": "pinch", "direction": "out"}),
                            (["pinch", "in", "7", "factor=3"], {"action": "pinch", "direction": "in", "ref": 7, "factor": 3}),
                            (["pinch", "reset"], {"action": "pinch", "direction": "reset"}),
                            (["pull"], {"action": "pull"}),
                            (["edgeswipe"], {"action": "edgeswipe"}),
                            (["back"], {"action": "back"}),
                            (["drag", "5", "to", "9"], {"action": "drag", "from": {"ref": 5}, "to": {"ref": 9}}),
                            (["drag", "Item", "A", "to", "100,500", "hold=500"], {"action": "drag", "from": {"text": "Item A"}, "to": {"x": 100.0, "y": 500.0}, "hold": 500})):
            self.assertEqual(bridge.build_command(words, self.ns()), want, words)

    def test_until_goes_with_a_gesture(self):
        self.assertEqual(bridge.build_command(["pull", "until", "Updated"], self.ns()), {"action": "pull", "until": "Updated"})
        self.assertEqual(bridge.build_command(["longpress", "5", "until", "Copy"], self.ns()), {"action": "longpress", "ref": 5, "until": "Copy"})

    def test_wrong_words_are_refused_with_the_right_ones(self):
        with self.assertRaisesRegex(bridge.BridgeError, "pinch takes: out"):
            bridge.build_command(["pinch", "5"], self.ns())
        with self.assertRaisesRegex(bridge.BridgeError, "drag needs where the finger goes down"):
            bridge.build_command(["drag", "5"], self.ns())
        with self.assertRaisesRegex(bridge.BridgeError, "longpress needs what to press"):
            bridge.build_command(["longpress"], self.ns())
        with self.assertRaisesRegex(bridge.BridgeError, "pull takes no words"):
            bridge.build_command(["pull", "down"], self.ns())


class LiveConditions(unittest.TestCase):
    """Conditions changed mid-session (docs/conditions-live.md)."""

    def ns(self):
        return argparse.Namespace(json=None, submit=False, css_file=None, css=None, html_file=None, no_shot=False)

    def test_each_condition_is_one_word(self):
        for words, want in ((["network", "offline"], {"action": "network", "value": "offline"}),
                            (["orientation", "Landscape"], {"action": "orientation", "value": "landscape"}),
                            (["colours", "dark"], {"action": "colors", "value": "dark"}),
                            (["motion", "reduced"], {"action": "motion", "value": "reduced"}),
                            (["cpu", "4"], {"action": "cpu", "value": "4"})):
            self.assertEqual(bridge.build_command(words, self.ns()), want)

    def test_until_can_follow(self):
        cmd = bridge.build_command(["network", "online", "until", "Back online", "within=20"], self.ns())
        self.assertEqual(cmd, {"action": "network", "value": "online", "until": "Back online", "within": 20})

    def test_text_size(self):
        self.assertEqual(bridge.build_command(["textsize", "150"], self.ns()), {"action": "textsize", "value": "150"})
        self.assertEqual(bridge.build_command(["textsize", "larger"], self.ns()), {"action": "textsize", "value": "larger"})
        with self.assertRaisesRegex(bridge.BridgeError, "textsize takes one word"):
            bridge.build_command(["textsize"], self.ns())

    def test_life_interrupting(self):
        self.assertEqual(bridge.build_command(["background"], self.ns()), {"action": "background"})
        self.assertEqual(bridge.build_command(["background", "10"], self.ns()), {"action": "background", "value": 10})
        self.assertEqual(bridge.build_command(["foreground"], self.ns()), {"action": "foreground"})
        self.assertEqual(bridge.build_command(["storage", "clear"], self.ns()), {"action": "storage", "value": "clear"})
        with self.assertRaisesRegex(bridge.BridgeError, "storage takes one of"):
            bridge.build_command(["storage", "empty"], self.ns())
        with self.assertRaisesRegex(bridge.BridgeError, "background takes how many seconds"):
            bridge.build_command(["background", "long"], self.ns())

    def test_wrong_words_are_refused_with_the_right_ones(self):
        with self.assertRaisesRegex(bridge.BridgeError, "offline, slow, 3g, 4g, online"):
            bridge.build_command(["network", "5g"], self.ns())
        with self.assertRaisesRegex(bridge.BridgeError, "orientation takes one word"):
            bridge.build_command(["orientation"], self.ns())


class CameraWords(unittest.TestCase):
    """The camera stand-in (docs/camera.md): what `camera ...` sends, and what a result prints."""

    def test_what_it_shows_and_how_it_is_held(self):
        self.assertEqual(build("camera", "barcode", "4006381333931", "tilted", "blurred=2"),
                         {"action": "camera", "barcode": "4006381333931", "look": {"tilted": True, "blurred": 2.0}})
        self.assertEqual(build("camera", "barcode", "4006381333931", "96385074")["barcode"], ["4006381333931", "96385074"])
        self.assertEqual(build("camera", "plain"), {"action": "camera", "look": {}})
        self.assertEqual(build("camera", "https://example.org/code.png", "far"),
                         {"action": "camera", "files": ["https://example.org/code.png"], "look": {"far": True}})
        self.assertEqual(build("camera"), {"action": "camera"})

    def test_the_answer_to_the_browsers_question(self):
        for answer in ("allow", "deny", "ask", "none", "busy"):
            self.assertEqual(build("camera", answer), {"action": "camera", "answer": answer})
        self.assertEqual(build("camera", "allow", "until", "Scanned", "within=5"),
                         {"action": "camera", "answer": "allow", "until": "Scanned", "within": 5})

    def test_what_is_neither_is_refused_in_words(self):
        for words in (("camera", "no-such-file.png"), ("camera", "barcode"), ("camera", "barcode", "4006381333931", "https://example.org/a.png"),
                      ("camera", "blurred=lots")):
            with self.assertRaises(bridge.BridgeError):
                build(*words)

    def test_a_file_on_this_side_is_sent_under_a_name_not_a_path(self):
        import tempfile
        with tempfile.TemporaryDirectory() as d:
            f = os.path.join(d, "code.png")
            with open(f, "wb") as fh:
                fh.write(b"\x89PNG....")
            cmd = build("camera", f, "dim")
            send = bridge.take_uploads(cmd, 7)
            self.assertEqual(cmd["files"], ["up/7/code.png"])
            self.assertEqual(list(send), ["up/7/code.png"])
            self.assertNotIn(d, json.dumps(cmd))

    def test_a_result_prints_what_changed_and_what_the_page_did(self):
        import contextlib
        import io
        res = {"cameraSaid": ["the camera shows a made EAN-13 barcode 4006381333931, tilted"],
               "camera": {"line": "the page is allowed the camera; it shows a made EAN-13 barcode 4006381333931, tilted; the page is filming (480x640)",
                          "did": ["the page asked for the back camera", "it got Back Camera, 480x640 at 30 frames a second"],
                          "notes": ["the page is waiting for an answer to the camera question"]}}
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            bridge.print_camera(res)
        text = out.getvalue()
        for part in ("the camera shows a made EAN-13 barcode 4006381333931, tilted", "camera: the page is allowed the camera", "- the page asked for the back camera",
                     "- it got Back Camera", "note: the page is waiting"):
            self.assertIn(part, text)
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            bridge.print_camera({"ok": True})
        self.assertEqual(out.getvalue(), "")


class PageHealth(unittest.TestCase):
    """--health and the health command (docs/health.md): what is sent, and what a step's result prints."""

    def test_the_command_and_the_job_option(self):
        self.assertEqual(build("health"), {"action": "health"})
        self.assertIn("health", bridge.ACTIONS)
        ns = argparse.Namespace(os="linux", job=None, url="https://example.org", file=None, devices=None, browsers=None, preset="glance",
                                print=False, theme=None, zoom=None, windows="11", health=True)
        self.assertEqual(bridge.build_job(ns), {"url": "https://example.org", "preset": "glance", "health": True})
        ns.os = "windows"
        self.assertEqual(bridge.build_job(ns), {"os": "windows", "url": "https://example.org", "health": True})
        ns.health = False
        self.assertNotIn("health", bridge.build_job(ns))

    def test_a_result_prints_the_line_each_entry_and_what_was_left_out(self):
        import contextlib
        import io
        res = {"healthOn": "page health is on from this step", "health": {
            "line": "1 console error, 1 HTTP error since the previous step; loaded in 1.2 s; accessibility: 2 rules broken on 3 elements (1 critical, 1 serious)",
            "consoleErrors": [{"text": "boom", "at": "https://example.org/app.js:12"}],
            "httpErrors": [{"status": 404, "method": "GET", "url": "https://example.org/x.png", "type": "image"}],
            "failedRequests": [{"method": "GET", "url": "https://example.org/api", "error": "net::ERR_CONNECTION_REFUSED"}],
            "pageErrors": [{"at": "https://example.org/account:3"}], "pageErrorsMore": 4,
            "session": {"consoleErrors": 3, "pageErrors": 1, "failedRequests": 0, "httpErrors": 2},
            "load": {"loadMs": 1200, "notMeasured": ["largest paint (this browser does not report it)"]},
            "accessibility": {"rulesBroken": 2, "rules": [{"id": "label", "impact": "critical", "help": "Form elements must have labels", "elements": 2, "examples": ["#q", "#r"]},
                                                          {"id": "color-contrast", "impact": "serious", "help": "Contrast", "elements": 1}],
                              "moreRules": 1, "scanned": "step 3: the page's address has not changed since"},
            "withheld": "this session is signed in and its results are public"}}
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            bridge.print_health(res)
        text = out.getvalue()
        for part in ("health: page health is on from this step", "health: 1 console error, 1 HTTP error since the previous step",
                     "console error: boom  [https://example.org/app.js:12]", "HTTP error: 404 GET https://example.org/x.png",
                     "failed request: GET https://example.org/api: net::ERR_CONNECTION_REFUSED",
                     "uncaught script error: (text not published)  [https://example.org/account:3]", "...and 4 more of these",
                     "in the whole session: 1 uncaught script error, 3 console errors, 2 HTTP errors",
                     "not measured: largest paint", "critical: Form elements must have labels [label] on 2: #q, #r",
                     "serious: Contrast [color-contrast] on 1", "...and 1 more rules", "accessibility was scanned in step 3",
                     "note: this session is signed in and its results are public"):
            self.assertIn(part, text)
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            bridge.print_health({"ok": True})
        self.assertEqual(out.getvalue(), "")


class SessionKey(unittest.TestCase):
    """A key per session (docs/relay.md): the client's X25519 against RFC 7748's test vectors, and the offer."""
    h = staticmethod(bytes.fromhex)

    def test_rfc7748_5_2_vectors(self):
        self.assertEqual(bridge.x25519(self.h("a546e36bf0527c9d3b16154b82465edd62144c0ac1fc5a18506a2244ba449ac4"),
                                       self.h("e6db6867583030db3594c1a424b15f7c726624ec26b3353b10a903a6d0ab1c4c")).hex(),
                         "c3da55379de9c6908e94ea4df28d084f32eccf03491c71f754b4075577a28552")
        # this u has its top bit set, which must be ignored
        self.assertEqual(bridge.x25519(self.h("4b66e9d4d1b4673c5ad22691957d6af5c11b6421e0ea01d42ca4169e7918ba0d"),
                                       self.h("e5210f12786811d3f4b7959d0538ae2c31dbe7106fc03c3efc4cd549c715a493")).hex(),
                         "95cbde9476e8907d7aade45cb4b873f88b595a68799fa152e6f8f7647aac7957")

    def test_rfc7748_5_2_iterated(self):
        k = u = bridge.X25519_BASE
        for i in range(1000):
            k, u = bridge.x25519(k, u), k
            if i == 0:
                self.assertEqual(k.hex(), "422c8e7a6227d7bca1350b3e2bb7279f7897b87bb6854b783c60e80311ae3079")
        self.assertEqual(k.hex(), "684cf59ba83309552800ef566f2f4d3c1c3887c49360e3875f2eb94d99532c51")

    def test_rfc7748_6_1_key_agreement(self):
        a = self.h("77076d0a7318a57d3c16c17251b26645df4c2f87ebc0992ab177fba51db92c2a")
        b = self.h("5dab087e624a8a4b79e17f8b83800ee66f3bb1292618b6fd1c2f8b27ff88e0eb")
        A, B = bridge.x25519(a, bridge.X25519_BASE), bridge.x25519(b, bridge.X25519_BASE)
        self.assertEqual(A.hex(), "8520f0098930a754748b7ddcb43ef75a0dbf3a0d26381af4eba4a98eaa9b4e6a")
        self.assertEqual(B.hex(), "de9edb7d7b7dc1b4d35b61c2ece435373f8343c85b78674dadfc7e146f882b4f")
        self.assertEqual(bridge.shared_secret(a, B).hex(), "4a5d9d5ba4ce2de1728e3bf480350f25e07e21c947d19e3376f09b3c1e161742")
        self.assertEqual(bridge.shared_secret(b, A), bridge.shared_secret(a, B))

    def test_public_halves_that_give_everyone_the_same_secret_are_refused(self):
        # the points of small order (RFC 7748, section 6.1 asks for the all-zero result to be checked)
        for u in ("00" * 32, "01" + "00" * 31, "ecffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f",
                  "e0eb7a7c3b41b8ae1656e3faf19fc46ada098deb9c32b1fd866205165f49b800",
                  "5f9c95bca3508c24b1d0b1559c83ef5b04445cc4581c8e86d8224eddd09f1157"):
            with self.assertRaisesRegex(bridge.RelayError, "cannot be used for a key agreement"):
                bridge.shared_secret(os.urandom(32), self.h(u))

    def offer(self, sid="p0123456789abcdef"):
        """What a machine would publish for this client (made here the way engine/channel.mjs makes it)."""
        mine, theirs = os.urandom(32), os.urandom(32)
        A, B = bridge.x25519(mine, bridge.X25519_BASE), bridge.x25519(theirs, bridge.X25519_BASE)
        key = bridge.session_key(bridge.x25519(theirs, A), sid, A, B)
        note = bridge.seal(bridge.relay_keys(key, sid, "offer"), {"t": "offer", "relay": "https://relay.example", "sid": "ab" * 20,
                                                                  "pass": "bp1." + "ab" * 20 + ".1900000000." + "x" * 43, "runsOut": 1900000000})
        return mine, sid, key, {"v": 1, "machine": B.hex(), "note": base64.b64encode(note).decode()}

    def test_an_offer_opens_with_the_agreed_key_and_no_other(self):
        mine, sid, key, offer = self.offer()
        got = bridge.accept_offer(mine, sid, offer)
        self.assertEqual((got["url"], got["sid"], base64.b64decode(got["k"])), ("https://relay.example", "ab" * 20, key))
        with self.assertRaisesRegex(bridge.RelayError, "does not open with the key agreed"):
            bridge.accept_offer(os.urandom(32), sid, offer)            # someone else's private half
        with self.assertRaisesRegex(bridge.RelayError, "does not open with the key agreed"):
            bridge.accept_offer(mine, "p-another-session", offer)      # an offer made for another session
        swapped = dict(offer, machine=bridge.x25519(os.urandom(32), bridge.X25519_BASE).hex())
        with self.assertRaisesRegex(bridge.RelayError, "does not open with the key agreed"):
            bridge.accept_offer(mine, sid, swapped)                    # the machine's public half replaced on the way
        with self.assertRaisesRegex(bridge.RelayError, "not in a form this version reads"):
            bridge.accept_offer(mine, sid, {"v": 1, "machine": "zz", "note": "?"})

    def test_a_session_with_its_own_key_uses_its_pass_and_seals_with_its_key(self):
        mine, sid, key, offer = self.offer()
        st = {}
        link = bridge.RelayLink(None, sid, st, session=bridge.accept_offer(mine, sid, offer))
        self.assertTrue(link.keyed)
        self.assertEqual((link.url, link.sid), ("https://relay.example", "ab" * 20))
        self.assertTrue(link.token.startswith("bp1."))
        self.assertEqual(link.send_keys, bridge.relay_keys(key, sid, "c>m"))

    def test_the_session_file_is_readable_by_its_owner_only(self):
        if os.name == "nt":
            self.skipTest("file modes are not POSIX on Windows")
        with tempfile.TemporaryDirectory() as d:
            old = bridge.SESSION_FILE
            bridge.SESSION_FILE = os.path.join(d, "s.json")
            try:
                open(bridge.SESSION_FILE, "w").write("{}")
                os.chmod(bridge.SESSION_FILE, 0o644)
                bridge.save_session({"id": "x"})
                self.assertEqual(os.stat(bridge.SESSION_FILE).st_mode & 0o777, 0o600)
            finally:
                bridge.SESSION_FILE = old



class IPhoneSessions(unittest.TestCase):
    def test_the_button_or_entry_to_press(self):
        self.assertEqual(build("answer", "Allow While Using App"), {"action": "answer", "text": "Allow While Using App"})
        self.assertEqual(build("answer", "Don't", "Allow", "until", "refused", "within=5"),
                         {"action": "answer", "text": "Don't Allow", "until": "refused", "within": 5})
        with self.assertRaisesRegex(bridge.BridgeError, "answer needs the words"):
            build("answer")

    def test_the_ios_version(self):
        for good in ("18", "18.6", "26.5", " 26 "):
            self.assertEqual(bridge.ios_version(good), good.strip())
        for bad in ("newest", "8", "18;ls", "../18", ""):
            with self.assertRaises(bridge.BridgeError):
                bridge.ios_version(bad)

    def test_a_waiting_iphone_is_not_taken_for_another_kind(self):
        names = [bridge.pool_name(p) for p in ({}, {"os": "windows"}, {"os": "ios"}, {"os": "ios", "ios": "18"},
                                                      {"os": "android"}, {"os": "mac"}, {"os": "mac", "mac": "15"}, {"os": "windows", "browser": "firefox"})]
        self.assertEqual(len(set(names)), 8, names)


class AndroidRuns(unittest.TestCase):
    """Chrome on a real Android, in Google's emulator (docs/android.md)."""

    def ns(self, **kw):
        base = dict(job=None, url=None, file=None, devices=None, browsers=None, print=False, theme=None, zoom=None, health=False,
                    os="android", preset=None)
        return argparse.Namespace(**{**base, **kw})

    def test_a_job(self):
        self.assertEqual(bridge.build_job(self.ns(url="https://example.org")), {"os": "android", "url": "https://example.org"})
        job = bridge.build_job(self.ns(url="https://example.org", devices="mobile,small,1080x2340@420", health=True))
        self.assertEqual(job, {"os": "android", "url": "https://example.org", "devices": ["phone", "small", "1080x2340@420"], "health": True})
        self.assertEqual(bridge.build_job(self.ns(job='{"url": "https://example.org", "devices": ["tablet"]}'))["devices"], ["tablet"])

    def test_what_a_phone_does_not_have_is_refused(self):
        for kw, words in ((dict(print=True), "--print"), (dict(theme="dark"), "--theme"), (dict(browsers="firefox"), "uses Chrome"),
                          (dict(devices="iPhone 15"), "phone | small"), (dict(url=None), "Give a job")):
            with self.assertRaises(bridge.BridgeError) as e:
                bridge.build_job(self.ns(**{"url": "https://example.org", **kw}))
            self.assertIn(words, str(e.exception))


class StepWait(unittest.TestCase):
    def test_long_batches_on_an_iphone_are_waited_for(self):
        tap = {"action": "tap", "ref": 1}
        self.assertEqual(bridge.wait_for_steps([tap] * 11, 120), 120)
        self.assertGreaterEqual(bridge.wait_for_steps([tap] * 11, 120, iphone=True), 400)
        self.assertEqual(bridge.wait_for_steps([tap], 900, iphone=True), 900)
        self.assertGreaterEqual(bridge.wait_for_steps([tap] * 11, 120, android=True), 280)
        self.assertEqual(bridge.wait_for_steps([{"action": "download", "wait": 200}], 120), 320)


if __name__ == "__main__":
    unittest.main()
