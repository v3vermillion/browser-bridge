#!/usr/bin/env python3
"""browser-bridge client: run capture jobs on GitHub Actions and pull back the results.

Standard library only (works in locked-down sandboxes that can reach api.github.com).

Configuration (flags override env):
  --repo / BRIDGE_REPO          owner/name of your browser-bridge repo
  --token-file, or env GH_TOKEN / GITHUB_TOKEN / BRIDGE_TOKEN,
      or ~/.config/browser-bridge/token
  BRIDGE_WORKFLOW               workflow file name (default capture.yml)
  BRIDGE_API                    API base (default https://api.github.com)
  BRIDGE_BRANCH_WRITES          how session branches are written: auto (default: GitHub's API, and git push when
                                the API refuses, as behind an AI sandbox's proxy) | api | git
  BRIDGE_GIT_REMOTE             the repo's git address for that (default: this checkout's remote, else github.com)

Commands:
  check                         verify token, repo access, and workflow
  run JOB|--url URL [...]       dispatch a capture, wait, download summary
                                (needs --brief FILE or --no-brief "reason")
  status LABEL                  show the run's state; a run GitHub cancelled before it started is said so
                                and queued again (run and ios do the same while they wait)
  fetch LABEL [--include GLOB]  download result files (default: summaries only)
  list                          list result labels on the results branch
  ios [--url URL] [--steps F]   real iPhone Safari (iOS Simulator): real keyboard, address bar, notch,
                                pickers; whole-device screenshots (docs/ios.md; same brief rule)
  session start --url URL       open a live browser (see docs/sessions.md; same brief rule)
  session do ACTION [ARGS]      act in the live browser and get a screenshot back
                                several at once: session do "tap 4" "swipe left" "zoom 7"
                                motion: session do watch load | watch hover 7 | watch 3s
                                files: session do download "Export" | save | upload "Choose file" backup.json
                                (what a page downloads comes back with the step; docs/files.md)
                                health: session start --health ... (errors, load time and an accessibility scan
                                with every result), or later: session do health (docs/health.md)
  session end                   close the live browser
  --os windows                  (run, session start) real Microsoft Edge on a real Windows desktop: Windows
                                scrollbars and fonts, display scale, contrast themes, printing (docs/windows.md);
                                --browser firefox (run: --browsers firefox) for Mozilla Firefox there
  --os mac                      (session start) real Safari in a real window on a Mac (docs/mac.md)
  playbook list|get|put         shared expert briefs (see docs/expert-brief.md)

Examples:
  python3 bridge.py check
  python3 bridge.py run --url https://example.org --preset glance --no-brief "quick look"
  python3 bridge.py run job.json --label myaudit-001 --brief brief.md
  python3 bridge.py fetch myaudit-001 --include "*/chromium-desktop/full.jpg" --include "*/forms.json"
  python3 bridge.py fetch myaudit-001 --all
  python3 bridge.py session start --url https://example.org --device mobile --brief brief.md
  python3 bridge.py session do swipe up
  python3 bridge.py session do tap 7
  python3 bridge.py session do watch hover 7 slowmo=0.25
  python3 bridge.py ios --url https://example.org --keyboard "input[type=email]" --no-brief "keyboard check"
  python3 bridge.py session start --os windows --device laptop --url https://example.org --no-brief "125% check"
  python3 bridge.py session start --os windows --file app.html --no-brief "single-file app"
  python3 bridge.py session do print paper=a4
  python3 bridge.py run --os windows --url https://example.org --devices desktop,laptop --print --no-brief "print check"
"""
import argparse
import base64
import datetime as dt
import fnmatch
import hashlib
import hmac
import json
import os
import re
import shutil
import struct
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request

API = os.environ.get("BRIDGE_API", "https://api.github.com").rstrip("/")
WORKFLOW = os.environ.get("BRIDGE_WORKFLOW", "capture.yml")
IOS_WORKFLOW = os.environ.get("BRIDGE_IOS_WORKFLOW", "ios.yml")
RESULTS_BRANCH = "results"
REQUEUE = 2          # how many times a run that GitHub cancelled before it started is queued again
FIND_EVERY_S = 5     # how often to look for a run that was just dispatched
WAIT_EVERY_S = 8     # how often to look at a run that is in progress
PUSH_AGAIN_S = 1.5   # wait before sending a refused or lost git push again (longer each time)
LABEL_RE = re.compile(r"^[A-Za-z0-9._-]{1,80}$")


class BridgeError(Exception):
    pass


def default_name(prefix, when):
    """A name for a run or session that was given none: the time, then a few random characters, so that two
    started in the same second (two chats, or several at once) never share a name, a branch or a results folder."""
    return f"{prefix}{dt.datetime.now(dt.timezone.utc).strftime(when)}-{os.urandom(2).hex()}"


# --------------------------------------------------------------------------- config
def load_token(args):
    if args.token_file:
        return open(os.path.expanduser(args.token_file)).read().strip()
    for var in ("GH_TOKEN", "GITHUB_TOKEN", "BRIDGE_TOKEN"):
        if os.environ.get(var):
            return os.environ[var].strip()
    default = os.path.expanduser("~/.config/browser-bridge/token")
    if os.path.exists(default):
        return open(default).read().strip()
    raise BridgeError(
        "No token found. Set GH_TOKEN, or write it to ~/.config/browser-bridge/token, or pass --token-file."
    )


def load_repo(args):
    repo = args.repo or os.environ.get("BRIDGE_REPO")
    if not repo or not re.match(r"^[\w.-]+/[\w.-]+$", repo):
        raise BridgeError("Repo not set. Pass --repo owner/name or set BRIDGE_REPO.")
    return repo


# --------------------------------------------------------------------------- http
HINTS = {
    401: "Token rejected (expired, revoked, or mistyped).",
    403: "Forbidden. The token may lack a permission (needs Actions: write and Contents: read on this repo), "
         "or you hit a rate limit.",
    404: "Not found. Check the repo name, that the token has access to this repo, and that "
         ".github/workflows/capture.yml exists on the default branch.",
    422: "GitHub rejected the request. Usually: the workflow file is missing on that branch, "
         "or Actions is disabled for the repo.",
}


def request(token, method, path, body=None, accept="application/vnd.github+json", raw=False):
    url = path if path.startswith("http") else f"{API}{path}"
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(url, data=data, method=method)
    req.add_header("Authorization", f"Bearer {token}")
    req.add_header("Accept", accept)
    req.add_header("X-GitHub-Api-Version", "2022-11-28")
    req.add_header("User-Agent", "browser-bridge-client")
    if data is not None:
        req.add_header("Content-Type", "application/json")
    for attempt in range(3):
        try:
            with urllib.request.urlopen(req, timeout=60) as resp:
                payload = resp.read()
                if raw:
                    return payload
                return json.loads(payload) if payload else {}
        except urllib.error.HTTPError as e:
            detail = e.read().decode(errors="replace")[:300]
            if e.code in (502, 503, 504) and attempt < 2:
                time.sleep(3 * (attempt + 1))
                continue
            raise BridgeError(f"HTTP {e.code} on {method} {path}. {HINTS.get(e.code, '')} GitHub said: {detail}")
        except urllib.error.URLError as e:
            if attempt < 2:
                time.sleep(3)
                continue
            raise BridgeError(f"Network error reaching {url}: {e.reason}. Is api.github.com reachable from here?")


# --------------------------------------------------------------------------- operations
def default_branch(token, repo):
    return request(token, "GET", f"/repos/{repo}").get("default_branch", "main")


def find_run(token, repo, label, since, wait_s=120, workflow=None, skip=()):
    deadline = time.time() + wait_s
    while time.time() < deadline:
        runs = request(token, "GET", f"/repos/{repo}/actions/workflows/{workflow or WORKFLOW}/runs?event=workflow_dispatch&per_page=30")
        for r in runs.get("workflow_runs", []):
            created = dt.datetime.fromisoformat(r["created_at"].replace("Z", "+00:00"))
            if r.get("display_title") == label and r["id"] not in skip and created >= since - dt.timedelta(minutes=2):
                return r
        time.sleep(FIND_EVERY_S)
    raise BridgeError(f"Dispatched, but no run titled '{label}' appeared within {wait_s}s. Check the repo's Actions tab.")


def latest_run_for_label(token, repo, label):
    for wf in (WORKFLOW, IOS_WORKFLOW):
        try:
            runs = request(token, "GET", f"/repos/{repo}/actions/workflows/{wf}/runs?event=workflow_dispatch&per_page=50")
        except BridgeError:
            continue
        for r in runs.get("workflow_runs", []):
            if r.get("display_title") == label:
                return r
    return None


def wait_for(token, repo, run, timeout_s):
    start = time.time()
    last_note = 0
    while True:
        run = request(token, "GET", f"/repos/{repo}/actions/runs/{run['id']}")
        if run["status"] == "completed":
            return run
        elapsed = time.time() - start
        if elapsed - last_note >= 30:
            print(f"  ...{run['status']} ({int(elapsed)}s)", flush=True)
            last_note = elapsed
        if elapsed > timeout_s:
            raise BridgeError(f"Still running after {timeout_s}s. Check later with: status {run['display_title']}  ({run['html_url']})")
        time.sleep(WAIT_EVERY_S)


# ----- runs that GitHub cancelled
# GitHub can end a run as "cancelled" without it ever getting a machine: it was dropped from a queue. Such a
# run did no work and left no results, so it is always safe to queue again. A run cancelled while it was
# working is different: someone pressed Cancel in the Actions tab, or GitHub stopped the machine.
def never_started(token, repo, run):
    """True when the run was cancelled before any machine picked it up."""
    try:
        jobs = request(token, "GET", f"/repos/{repo}/actions/runs/{run['id']}/jobs?per_page=50").get("jobs", [])
    except BridgeError:
        return False
    return not any(j.get("runner_id") or j.get("runner_name") or j.get("steps") for j in jobs)


def dispatch_and_follow(token, repo, workflow, ref, label, job_json, args, said):
    """Start a run and wait for it to end; returns the finished run (None with --no-wait).

    No run is lost quietly: one that GitHub cancelled before it started is said so and queued again, up to
    --requeue times. One cancelled while it was working is said so too and left for the caller to report."""
    seen = set()
    again = max(0, getattr(args, "requeue", REQUEUE))
    for attempt in range(again + 1):
        since = dt.datetime.now(dt.timezone.utc)
        resp = request(token, "POST", f"/repos/{repo}/actions/workflows/{workflow}/dispatches",
                       body={"ref": ref, "inputs": {"label": label, "job": job_json}})
        print(said if attempt == 0 else f"queued again: {label} (try {attempt + 1} of {again + 1})", flush=True)
        run = None
        if isinstance(resp, dict) and resp.get("workflow_run_id"):
            run = request(token, "GET", f"/repos/{repo}/actions/runs/{resp['workflow_run_id']}")
        if args.no_wait:
            return None
        run = run or find_run(token, repo, label, since, workflow=workflow, skip=seen)
        print(f"run: {run['html_url']}")
        run = wait_for(token, repo, run, args.timeout)
        if run["conclusion"] != "cancelled":
            print(f"finished: {run['conclusion']}")
            return run
        seen.add(run["id"])
        if not never_started(token, repo, run):
            print(f"CANCELLED while it was working: someone pressed Cancel in the Actions tab, or GitHub stopped the "
                  f"machine. Results may be missing or incomplete. Not queued again: run the same command again if "
                  f"you still want it.  {run['html_url']}")
            return run
        print(f"CANCELLED by GitHub before it started: it got no machine and produced nothing.  {run['html_url']}")
    raise BridgeError(f"GitHub cancelled '{label}' before it started, {again + 1} time(s) in a row. It has NOT run and "
                      f"there are no results. Run the same command again in a few minutes.")


def rerun(token, repo, run):
    """Queue a finished run again with the settings it had. Returns True if GitHub accepted."""
    try:
        request(token, "POST", f"/repos/{repo}/actions/runs/{run['id']}/rerun")
        return True
    except BridgeError:
        return False


def what_became_of(token, repo, label, requeue=True):
    """Plain words on the latest run with this label, or None if there is none. A run GitHub cancelled before
    it started is queued again (unless requeue is False, or it has already been queued again twice)."""
    run = latest_run_for_label(token, repo, label)
    if not run:
        return None
    url = run.get("html_url", "")
    if run["status"] != "completed":
        waiting = run["status"] in ("queued", "waiting", "pending", "requested")
        return f"{label}: {'waiting for a machine' if waiting else 'running'} ({run['status']})  {url}"
    if run["conclusion"] != "cancelled":
        return f"{label}: finished ({run['conclusion']})  {url}"
    if not never_started(token, repo, run):
        return (f"{label}: CANCELLED while it was working (someone pressed Cancel in the Actions tab, or GitHub stopped "
                f"the machine). Results may be missing or incomplete. Run the same command again if you still want it.  {url}")
    said = f"{label}: CANCELLED by GitHub before it started. It got no machine and produced nothing."
    if requeue and run.get("run_attempt", 1) <= REQUEUE and rerun(token, repo, run):
        return f"{said} Queued it again with the same settings; check with: status {label}  {url}"
    return f"{said} It has NOT been queued again: run the same command again.  {url}"


def result_files(token, repo, label):
    try:
        tree = request(token, "GET", f"/repos/{repo}/git/trees/{RESULTS_BRANCH}?recursive=1")
    except BridgeError as e:
        if "HTTP 404" in str(e) or "HTTP 409" in str(e):
            raise BridgeError("No results branch yet. It is created by the first completed capture run.")
        raise
    prefix = f"results/{label}/"
    files = [(t["path"][len(prefix):], t.get("size", 0)) for t in tree.get("tree", []) if t["type"] == "blob" and t["path"].startswith(prefix)]
    if tree.get("truncated"):
        print("  note: file listing was truncated by GitHub; consider running maintenance reset-results.", file=sys.stderr)
    return files


def download(token, repo, label, rel_paths, out_dir):
    saved = []
    for rel in rel_paths:
        quoted = urllib.parse.quote(f"results/{label}/{rel}")
        data = request(token, "GET", f"/repos/{repo}/contents/{quoted}?ref={RESULTS_BRANCH}", accept="application/vnd.github.raw", raw=True)
        dest = os.path.join(out_dir, rel)
        os.makedirs(os.path.dirname(dest) or ".", exist_ok=True)
        with open(dest, "wb") as fh:
            fh.write(data)
        saved.append(dest)
    return saved


def select(files, includes, take_all):
    if take_all:
        return [f for f, _ in files]
    patterns = includes or ["summary.md", "manifest.json"]
    return [f for f, _ in files if any(fnmatch.fnmatch(f, p) for p in patterns)]


# --------------------------------------------------------------------------- commands
def cmd_check(token, repo, args):
    info = request(token, "GET", f"/repos/{repo}")
    print(f"repo: {info['full_name']} (private={info['private']}, default branch={info['default_branch']})")
    perms = info.get("permissions")
    if perms:
        print(f"token permissions on repo: {perms}")
    wf = request(token, "GET", f"/repos/{repo}/actions/workflows/{WORKFLOW}")
    print(f"workflow: {wf['name']} ({wf['state']})")
    try:
        request(token, "GET", f"/repos/{repo}/branches/{RESULTS_BRANCH}")
        print("results branch: present")
    except BridgeError:
        print("results branch: not yet created (appears after the first run)")
    print("OK - ready to run captures.")


WINDOWS_PCS = ("desktop", "laptop", "laptop-150", "laptop-hd")
WINDOWS_THEMES = ("light", "dark", "aquatic", "desert", "dusk", "night-sky")


WINDOWS_BROWSERS = ("edge", "firefox")
MAC_WINDOWS = ("desktop", "macbook", "small")


def mac_device(name):
    """The Safari window of a Mac session: a name, or a size of your own in points."""
    if name in MAC_WINDOWS or re.fullmatch(r"\d{3,4}x\d{3,4}", name):
        return name
    raise BridgeError(f'On a Mac --device is the size of the Safari window: {" | ".join(MAC_WINDOWS)} (desktop = the whole of a 1920x1080 screen, '
                      f'macbook = 1470x860, as on a 13-inch MacBook, small = 1024x700), or one of your own such as 1280x800. Got "{name}".')


def windows_device(name):
    if name in WINDOWS_PCS or re.fullmatch(r"\d{3,4}x\d{3,4}(@\d{2,3})?", name):
        return name
    raise BridgeError(f'On Windows --device is a PC: {" | ".join(WINDOWS_PCS)} (desktop = 1920x1080 at 100%, laptop = 1920x1080 at 125%, '
                      f'laptop-150 = 150%, laptop-hd = 1366x768), or a screen such as 1600x900 or 1920x1080@150. Got "{name}".')


ANDROID_PHONES = ("phone", "small", "large", "tablet")


def android_device(name):
    """A phone's screen in an Android session or run: a name, or a screen of your own in the phone's own pixels."""
    name = {"desktop": "phone", "mobile": "phone", "android": "phone"}.get(name, name)
    if name in ANDROID_PHONES or re.fullmatch(r"\d{3,4}x\d{3,4}@\d{2,3}", name):
        return name
    raise BridgeError(f'On Android --device is {" | ".join(ANDROID_PHONES)} (phone = as a Pixel 7), or a screen as WIDTHxHEIGHT@DENSITY '
                      f'in the phone\'s own pixels, e.g. 1080x2340@420. Got "{name}".')


def build_android_job(args):
    """A batch run in Chrome on a real Android, on Google's emulator (docs/android.md)."""
    not_here = [n for n in ("file", "print", "theme", "zoom") if getattr(args, n, None)]
    if not_here:
        raise BridgeError(f"--{', --'.join(not_here)}: belongs to Windows runs, not to Android.")
    if args.job:
        text = sys.stdin.read() if args.job == "-" else (args.job if args.job.strip().startswith("{") else open(args.job).read())
        job = json.loads(text)
    elif args.url:
        job = {}
    else:
        raise BridgeError("Give a job file/JSON or --url.")
    job["os"] = "android"
    if args.url:
        job["url"] = args.url
    if args.devices:
        job["devices"] = args.devices.split(",")
    if job.get("devices"):
        job["devices"] = [android_device(d) for d in job["devices"]]
    if args.browsers and args.browsers != "chrome":
        raise BridgeError("An Android run uses Chrome; leave --browsers out.")
    if getattr(args, "health", False):
        job["health"] = True
    return job


def build_windows_job(args):
    if args.job:
        text = sys.stdin.read() if args.job == "-" else (args.job if args.job.strip().startswith("{") else open(args.job).read())
        job = json.loads(text)
    elif args.url or args.file:
        job = {}
    else:
        raise BridgeError("Give a job file/JSON, --url, or --file URL.")
    job["os"] = "windows"
    if args.url:
        job["url"] = args.url
    if args.file:
        if not re.match(r"https?://", args.file):
            raise BridgeError("In a batch run --file must be a web address the Windows machine can download. To open a file from "
                              "this computer, use a session: session start --os windows --file PATH")
        job["file"] = args.file
    if args.devices:
        job["devices"] = args.devices.split(",")
    for d in job.get("devices", []):
        windows_device(d)
    if args.browsers:
        job["browsers"] = args.browsers.split(",")
    other = [b for b in job.get("browsers") or [] if b not in WINDOWS_BROWSERS]
    if other:
        raise BridgeError(f"A Windows run uses the browsers installed there: --browsers edge, firefox or edge,firefox (not {', '.join(map(str, other))}).")
    if args.print:
        job["print"] = True
    if getattr(args, "health", False):
        job["health"] = True
    if args.theme:
        job["theme"] = args.theme
    if args.zoom:
        job["zoom"] = args.zoom
    if args.windows == "10":
        job["windows"] = "10"
    return job


def build_job(args):
    if getattr(args, "os", None) == "windows":
        return build_windows_job(args)
    if getattr(args, "os", None) == "android":
        return build_android_job(args)
    if getattr(args, "file", None) or getattr(args, "print", None) or getattr(args, "theme", None):
        raise BridgeError("--file, --print and --theme belong to Windows runs: add --os windows.")
    if args.url:
        job = {"url": args.url, "preset": args.preset or "standard"}
        if args.devices:
            job["devices"] = args.devices.split(",")
        if args.browsers:
            job["browsers"] = args.browsers.split(",")
        if getattr(args, "health", False):
            job["health"] = True
        return job
    if not args.job:
        raise BridgeError("Give a job file/JSON or --url.")
    text = sys.stdin.read() if args.job == "-" else (args.job if args.job.strip().startswith("{") else open(args.job).read())
    job = json.loads(text)
    if args.preset:
        job["preset"] = args.preset
    if getattr(args, "health", False):
        job["health"] = True
    return job


def load_brief(args):
    """Every run/session states its brief: a file, or an explicit reason for going without one."""
    if getattr(args, "brief", None):
        return open(args.brief).read()
    if getattr(args, "no_brief", None):
        return None
    raise BridgeError('State the brief: --brief FILE (see docs/expert-brief.md), or --no-brief "reason" '
                      '(e.g. --no-brief "quick look at wording"). Critiques should use a brief.')


def cmd_run(token, repo, args):
    job = build_job(args)
    brief = load_brief(args)
    if brief:
        job["brief"] = brief
    elif args.no_brief:
        job["notes"] = (job.get("notes") + " | " if job.get("notes") else "") + f"No brief: {args.no_brief}"
    label = args.label or default_name("run-", "%Y%m%d-%H%M%S")
    if not LABEL_RE.match(label):
        raise BridgeError("Label may only contain letters, numbers, dot, dash, underscore (max 80).")
    job_json = json.dumps(job, separators=(",", ":"))
    if len(job_json) > 60000:
        raise BridgeError("Job JSON is too large for a workflow input; split it into smaller jobs.")
    ref = args.ref or default_branch(token, repo)
    run = dispatch_and_follow(token, repo, WORKFLOW, ref, label, job_json, args, f"dispatched: {label}")
    if run is None:
        print(f"not waiting. Later: python3 bridge.py status {label}  /  fetch {label}")
        return
    fetch_and_report(token, repo, label, args, run=run)
    cancelled_is_an_error(run)


def cancelled_is_an_error(run):
    if run.get("conclusion") == "cancelled":
        raise BridgeError("This run was CANCELLED while it was working (see above); what was fetched may be incomplete.")


def fetch_and_report(token, repo, label, args, run=None, default=None):
    """Download and print a run's results. `run` is the finished run when the caller has just waited for it;
    without it (the fetch command) the latest run with this label is looked up when there is nothing to fetch."""
    out_dir = os.path.join(args.out, label)
    try:
        files = result_files(token, repo, label)
    except BridgeError as e:
        files = None
        print(f"no results to fetch: {e}")
    if not files:
        if files is not None:
            print("No result files for this label.")
        if run is None:
            said = what_became_of(token, repo, label, requeue=not getattr(args, "no_requeue", False))
            print(said or f"No run titled '{label}' was found either.")
        elif run.get("conclusion") != "cancelled":
            print(f"The run finished ({run.get('conclusion')}) without publishing: see its \"Publish results\" step.  {run.get('html_url', '')}")
        raise BridgeError(f"No results for '{label}'.")
    chosen = select(files, args.include or default, args.all)
    saved = download(token, repo, label, chosen, out_dir)
    summary = os.path.join(out_dir, "summary.md")
    if os.path.exists(summary) and not args.include and not args.all:
        print("\n" + open(summary).read())
    total = sum(s for _, s in files)
    print(f"\ndownloaded {len(saved)} of {len(files)} files ({total // 1024} KB available) to {out_dir}")
    for p in saved:
        print(f"  {p}")
    if not args.all and len(saved) < len(files):
        print("more: fetch LABEL --include '<glob>' (e.g. '*/full.jpg', '*/tiles/*', '*/forms.json') or --all")


# --------------------------------------------------------------------------- before / after (docs/compare.md)
COMPARE_MAX_FILES, COMPARE_MAX_BYTES = 300, 8 * 1024 * 1024
COMPARE_SKIP = {".git", ".hg", ".svn", "node_modules", "__pycache__", ".DS_Store"}
SENT_PART = re.compile(r"^(?![. ]+$)[A-Za-z0-9 ._()@+,=~-]{1,120}$")
COMPARE_FETCH = ["summary.md", "manifest.json", "*/*/before-marked.jpg", "*/*/after-marked.jpg"]


def _git_bytes(args):
    try:
        r = subprocess.run(["git", *args], capture_output=True, timeout=120)
    except FileNotFoundError:
        raise BridgeError("git is not installed here, and it is needed to read a version from a commit.")
    if r.returncode != 0:
        raise BridgeError(f"git {args[0]} failed: {_one_line(r.stderr.decode(errors='replace'))}")
    return r.stdout


def read_version(spec, side):
    """One side of a comparison: {"url": address}, or {"files": {path: bytes}, "name": what to call it}.

    spec is a web address, a file or a folder on this computer, or REV:PATH for a file or folder as it is in a
    commit of the git repository this is run in (HEAD~1:index.html, v1.2:site/, main:)."""
    if re.match(r"https?://", spec, re.I):
        return {"url": spec}
    files, skipped = {}, []
    if os.path.isfile(spec):
        files[os.path.basename(spec)] = open(spec, "rb").read()
    elif os.path.isdir(spec):
        for root, dirs, names in os.walk(spec):
            dirs[:] = sorted(d for d in dirs if d not in COMPARE_SKIP)
            for n in sorted(names):
                full = os.path.join(root, n)
                if n in COMPARE_SKIP or os.path.islink(full):
                    continue
                files[os.path.relpath(full, spec).replace(os.sep, "/")] = open(full, "rb").read()
    else:
        rev, sep, inside = spec.partition(":")
        known = bool(sep) and rev and subprocess.run(["git", "rev-parse", "--verify", "--quiet", f"{rev}^{{commit}}"], capture_output=True).returncode == 0
        if not known:
            raise BridgeError(f'--{side} "{spec}" is not a web address, a file or folder here, or REV:PATH in this git repository '
                              "(for example HEAD~1:index.html, or main:site/ for a folder).")
        inside = inside.strip("/")
        listing = _git_bytes(["ls-tree", "-r", "-z", rev] + (["--", inside] if inside else [])).decode("utf-8", "replace").split("\0")
        for line in filter(None, listing):
            meta, path = line.split("\t", 1)
            mode, kind, sha = meta.split()
            if kind != "blob" or mode not in ("100644", "100755"):
                skipped.append(path)   # links and nested repositories are not sent
                continue
            rel = os.path.basename(path) if path == inside else (path[len(inside) + 1:] if inside else path)
            if any(part in COMPARE_SKIP for part in rel.split("/")):
                continue
            files[rel] = _git_bytes(["cat-file", "blob", sha])
        if not files:
            raise BridgeError(f'--{side}: there is nothing at "{inside or "/"}" in {rev}.')
    if not files:
        raise BridgeError(f'--{side}: "{spec}" holds no files.')
    for path in files:
        if not all(SENT_PART.match(part) for part in path.split("/")):
            raise BridgeError(f'--{side}: "{path}" cannot be sent: file and folder names may hold letters, numbers, spaces and . _ ( ) @ + , = ~ - only.')
    size = sum(len(d) for d in files.values())
    if len(files) > COMPARE_MAX_FILES or size > COMPARE_MAX_BYTES:
        raise BridgeError(f"--{side}: {len(files)} files, {size // 1024} KB is more than one comparison takes ({COMPARE_MAX_FILES} files, "
                          f"{COMPARE_MAX_BYTES // 1024 // 1024} MB). Give the folder the pages and what they load are in, not the whole project.")
    return {"files": files, "name": spec, "skipped": skipped}


def build_compare_job(args):
    """(job, files to send). The two versions; the same pages, devices and browsers for both."""
    job, files = {"compare": {}}, {}
    for side in ("before", "after"):
        v = read_version(getattr(args, side), side)
        if "url" in v:
            job["compare"][side] = v["url"]
            continue
        job["compare"][side] = {"sent": side, "name": v["name"][:120]}
        files.update({f"{side}/{path}": data for path, data in v["files"].items()})
        if v["skipped"]:
            print(f"  {side}: not sent (links and nested repositories): {', '.join(v['skipped'][:5])}{' ...' if len(v['skipped']) > 5 else ''}")
    if args.pages:
        job["pages"] = [p.strip() for p in args.pages.split(",") if p.strip()]
    if args.os == "windows":
        job["os"] = "windows"
        if args.windows == "10":
            job["windows"] = "10"
        if args.browsers and args.browsers != "edge":
            raise BridgeError("A Windows comparison uses Microsoft Edge; leave --browsers out.")
        for d in (args.devices or "").split(","):
            if d:
                windows_device(d)
        for k in ("theme", "zoom"):
            if getattr(args, k):
                job[k] = getattr(args, k)
    else:
        if args.theme or args.zoom:
            raise BridgeError("--theme and --zoom belong to Windows comparisons: add --os windows.")
        if args.browsers:
            job["browsers"] = args.browsers.split(",")
    if args.devices:
        job["devices"] = args.devices.split(",")
    capture = {}
    if args.hide:
        capture["hide"] = args.hide
    if args.wait is not None:
        capture["waitMs"] = args.wait
    if args.detail:
        capture["detail"] = args.detail
    if capture:
        job["capture"] = capture
    if args.steps:
        text = args.steps if args.steps.strip().startswith("[") else open(args.steps).read()
        job["steps"] = json.loads(text)
    if args.once:
        job["twice"] = False
    return job, files


def cmd_compare(token, repo, args):
    job, files = build_compare_job(args)
    brief = load_brief(args)
    if brief:
        job["brief"] = brief
    else:
        job["notes"] = f"No brief: {args.no_brief}"
    label = args.label or default_name("cmp-", "%Y%m%d-%H%M%S")
    if not LABEL_RE.match(label):
        raise BridgeError("Label may only contain letters, numbers, dot, dash, underscore (max 80).")
    job_json = json.dumps(job, separators=(",", ":"))
    if len(job_json) > 60000:
        raise BridgeError("Job JSON is too large for a workflow input; give fewer pages or steps.")
    ref = args.ref or default_branch(token, repo)
    if files:
        base = ref_sha(token, repo, ref)
        if not base:
            raise BridgeError(f"Branch '{ref}' not found in {repo}.")
        size = sum(len(d) for d in files.values())
        print(f"sending {len(files)} file(s), {max(1, size // 1024)} KB, on the branch bj-{label} of {repo}. Like every batch result they are "
              "PUBLIC while they are there; the run deletes the branch when it ends.")
        # Many files go in one git push where git is at hand, instead of one API call each.
        st = {"writes": "git"} if len(files) > 12 and shutil.which("git") else {}
        CommandBranch(token, repo, label, st, branch=f"bj-{label}").create(base, files)
    try:
        run = dispatch_and_follow(token, repo, WORKFLOW, ref, label, job_json, args, f"dispatched: {label}")
    except BridgeError:
        if files:   # nothing ran, so nothing deleted the files: take them away, or say that they are still there
            try:
                request(token, "DELETE", f"/repos/{repo}/git/refs/heads/bj-{label}")
            except BridgeError:
                print(f"The files sent are still on the branch bj-{label}. Delete it on GitHub (Branches), or run the maintenance workflow with clean-sessions.", file=sys.stderr)
        raise
    if run is None:
        print(f"not waiting. Later: python3 bridge.py status {label}  /  fetch {label}")
        return
    fetch_and_report(token, repo, label, args, run=run, default=COMPARE_FETCH)
    print("the changes in words are above (summary.md); each change close up: fetch LABEL --include '*/*/changes/*.jpg'")
    cancelled_is_an_error(run)


IOS_ACTIONS = {"screenshot", "tap", "type", "blur", "keyboard", "swipe", "scroll", "wait", "goto", "evaluate"}


def build_ios_job(args):
    job = {}
    if args.url:
        job["url"] = args.url
    if args.device:
        job["device"] = args.device
    if getattr(args, "ios", None):
        job["ios"] = args.ios
    if args.steps:
        text = args.steps if args.steps.strip().startswith("[") else open(args.steps).read()
        job["steps"] = json.loads(text)
        if not isinstance(job["steps"], list):
            raise BridgeError("--steps must be a JSON list of steps (docs/ios.md).")
        bad = [s.get("action") for s in job["steps"] if not isinstance(s, dict) or s.get("action") not in IOS_ACTIONS]
        if bad:
            raise BridgeError(f"Unknown iOS step action(s) {bad}; allowed: {', '.join(sorted(IOS_ACTIONS))} (docs/ios.md).")
    if args.keyboard:
        job.setdefault("steps", [{"action": "screenshot", "name": "loaded"}])
        job["steps"].append({"action": "keyboard", "selector": args.keyboard, "name": "keyboard"})
    if args.probe or not args.url:
        job["probe"] = True
    return job


def cmd_ios(token, repo, args):
    """Real iPhone Safari (iOS Simulator on a macOS runner): keyboard, address bar, notch, native pickers."""
    job = build_ios_job(args)
    brief = load_brief(args)
    if brief:
        job["brief"] = brief
    elif args.no_brief:
        job["notes"] = f"No brief: {args.no_brief}"
    label = args.label or default_name("ios-", "%Y%m%d-%H%M%S")
    if not LABEL_RE.match(label):
        raise BridgeError("Label may only contain letters, numbers, dot, dash, underscore (max 80).")
    job_json = json.dumps(job, separators=(",", ":"))
    if len(job_json) > 60000:
        raise BridgeError("Job JSON is too large for a workflow input.")
    ref = args.ref or default_branch(token, repo)
    run = dispatch_and_follow(token, repo, IOS_WORKFLOW, ref, label, job_json, args,
                              f"dispatched iOS run: {label} (a macOS runner boots an iPhone Simulator: expect ~4-8 minutes)")
    if run is None:
        print(f"not waiting. Later: python3 bridge.py status {label}  /  fetch {label} --include 'shots/*'")
        return
    if not args.include and not args.all:
        args.include = ["summary.md", "manifest.json", "shots/*", "*/filmstrip.jpg"]
    fetch_and_report(token, repo, label, args, run=run)
    summary = os.path.join(args.out, label, "summary.md")
    if os.path.exists(summary):
        print("\n" + open(summary).read())
    cancelled_is_an_error(run)


def cmd_fetch(token, repo, args):
    fetch_and_report(token, repo, args.label, args)


def cmd_status(token, repo, args):
    said = what_became_of(token, repo, args.label, requeue=not args.no_requeue)
    print(said or f"No run titled '{args.label}' found.")


def cmd_list(token, repo, args):
    try:
        items = request(token, "GET", f"/repos/{repo}/contents/results?ref={RESULTS_BRANCH}")
    except BridgeError:
        print("No results yet.")
        return
    labels = sorted(i["name"] for i in items if i["type"] == "dir")
    print("\n".join(labels) if labels else "No results yet.")


# --------------------------------------------------------------------------- live sessions
SESSION_FILE = ".bridge-session.json"
SESSION_WORKFLOW = os.environ.get("BRIDGE_SESSION_WORKFLOW", "session.yml")
MAINTENANCE_WORKFLOW = os.environ.get("BRIDGE_MAINTENANCE_WORKFLOW", "maintenance.yml")


def ref_sha(token, repo, branch):
    try:
        return request(token, "GET", f"/repos/{repo}/git/ref/heads/{branch}")["object"]["sha"]
    except BridgeError as e:
        if "HTTP 404" in str(e):
            return None
        raise


def get_raw(token, repo, path, ref):
    try:
        return request(token, "GET", f"/repos/{repo}/contents/{urllib.parse.quote(path)}?ref={urllib.parse.quote(ref)}",
                       accept="application/vnd.github.raw", raw=True)
    except BridgeError as e:
        if "HTTP 404" in str(e):
            return None
        raise


def put_file(token, repo, path, content_bytes, branch, message, sha=None):
    body = {"message": message, "content": base64.b64encode(content_bytes).decode(), "branch": branch}
    if sha:
        body["sha"] = sha
    return request(token, "PUT", f"/repos/{repo}/contents/{urllib.parse.quote(path)}", body=body)


# --------------------------------------------------------------------------- session branches
# A session's command branch (bs-<id>-cmd) is written through GitHub's API. Some environments, such as AI
# sandboxes behind a proxy, may read the API and start workflows but not write branches through it ("Write access
# to this GitHub API path is not permitted through this proxy"). There the same commits are made with git and
# pushed instead. Nothing of the user's is touched: no working tree, no index, no branch of a local checkout,
# and the commits carry the name "browser-bridge", not the user's.
API_REFUSALS = ("HTTP 401", "HTTP 403", "HTTP 404", "HTTP 405", "HTTP 407")
GIT_IDENT = {"GIT_AUTHOR_NAME": "browser-bridge", "GIT_AUTHOR_EMAIL": "browser-bridge@users.noreply.github.com",
             "GIT_COMMITTER_NAME": "browser-bridge", "GIT_COMMITTER_EMAIL": "browser-bridge@users.noreply.github.com"}


def api_refused(err):
    return any(code in str(err) for code in API_REFUSALS)


def _one_line(text):
    lines = [l.strip() for l in str(text).splitlines() if l.strip()]
    pick = [l for l in lines if re.search(r"fatal|error|denied|rejected|403|not permitted", l, re.I)] or lines
    return (pick[-1] if pick else "no message")[:300]


class GitPusher:
    """Writes a session's command branch with git: builds each commit from the one before and pushes it."""

    def __init__(self, token, repo, cwd=None):
        self.token, self.repo = token, repo
        self.dir, self.remote = self._locate(cwd or os.getcwd())
        self.with_token = False

    def _locate(self, cwd):
        """The git folder to make commits in and the address to push to."""
        given = os.environ.get("BRIDGE_GIT_REMOTE")
        want = re.compile(r"[:/]" + re.escape(self.repo) + r"(\.git)?/?$", re.I)
        for d in (cwd, os.path.dirname(os.path.dirname(os.path.abspath(__file__)))):
            try:
                top = subprocess.run(["git", "-C", d, "rev-parse", "--git-dir"], capture_output=True, text=True, timeout=20)
                if top.returncode != 0:
                    continue
                remotes = subprocess.run(["git", "-C", d, "remote", "-v"], capture_output=True, text=True, timeout=20).stdout
            except (OSError, subprocess.SubprocessError):
                continue
            for line in remotes.splitlines():
                parts = line.split()
                if len(parts) >= 2 and (want.search(parts[1]) or (given and parts[1] == given)):
                    return d, given or parts[1]
        try:
            scratch = os.path.join(tempfile.gettempdir(), "browser-bridge-git")
            if not os.path.isdir(os.path.join(scratch, "objects")):
                subprocess.run(["git", "init", "-q", "--bare", scratch], check=True, capture_output=True, timeout=30)
        except (OSError, subprocess.SubprocessError) as e:
            raise BridgeError(f"git is needed to write the session's branches here and could not be used: {e}")
        host = urllib.parse.urlparse(API).netloc.replace("api.", "", 1) or "github.com"
        return scratch, given or f"https://{host}/{self.repo}.git"

    def _git(self, args, stdin=None, index=None, auth=False, check=True):
        env = {**os.environ, **GIT_IDENT, "GIT_TERMINAL_PROMPT": "0"}
        if index:
            env["GIT_INDEX_FILE"] = index
        if auth and self.with_token:
            # the token goes in through the environment, never on the command line
            basic = base64.b64encode(f"x-access-token:{self.token}".encode()).decode()
            env.update({"GIT_CONFIG_COUNT": "1", "GIT_CONFIG_KEY_0": "http.extraheader", "GIT_CONFIG_VALUE_0": f"AUTHORIZATION: basic {basic}"})
        try:
            r = subprocess.run(["git", "-C", self.dir, *args], input=stdin, capture_output=True, env=env, timeout=180)
        except FileNotFoundError:
            raise BridgeError("git is not installed here, and it is needed to write the session's branches when GitHub's API refuses.")
        except subprocess.TimeoutExpired:
            raise BridgeError(f"git {args[0]} did not finish within 3 minutes.")
        if check and r.returncode != 0:
            raise BridgeError(f"git {args[0]} failed: {_one_line(r.stderr.decode(errors='replace'))}")
        return r

    def _remote(self, args):
        """A git command that talks to GitHub: first as this machine is set up, then with the token."""
        r = self._git(args, auth=True, check=False)
        if r.returncode != 0 and not self.with_token and re.search(r"auth|403|401|denied|could not read|terminal prompts", r.stderr.decode(errors="replace"), re.I):
            self.with_token = True
            again = self._git(args, auth=True, check=False)
            if again.returncode == 0:
                return again
            self.with_token = False
        return r

    def _have(self, sha):
        return bool(sha) and self._git(["cat-file", "-e", f"{sha}^{{commit}}"], check=False).returncode == 0

    def _tip(self, branch):
        """The branch's newest commit on GitHub, fetched so the next commit can be built on it; None if absent."""
        r = self._remote(["fetch", "-q", "--no-tags", self.remote, f"+refs/heads/{branch}:refs/bridge/{branch}"])
        if r.returncode != 0:
            return None
        return self._git(["rev-parse", f"refs/bridge/{branch}"]).stdout.decode().strip()

    def commit(self, branch, files, message, parent=None):
        """Adds files ({path: bytes}) to the branch in one commit and pushes it. Returns the new commit."""
        if parent and not self._have(parent):
            parent = self._tip(branch)
        why = ""
        for attempt in range(4):
            fd, index = tempfile.mkstemp(prefix="bridge-index-")
            os.close(fd)
            os.remove(index)
            try:
                if parent:
                    self._git(["read-tree", parent], index=index)
                for path, data in files.items():
                    blob = self._git(["hash-object", "-w", "--stdin"], stdin=data).stdout.decode().strip()
                    self._git(["update-index", "--add", "--cacheinfo", f"100644,{blob},{path}"], index=index)
                tree = self._git(["write-tree"], index=index).stdout.decode().strip()
                sha = self._git(["commit-tree", tree, "-m", message] + (["-p", parent] if parent else [])).stdout.decode().strip()
            finally:
                if os.path.exists(index):
                    os.remove(index)
            r = self._remote(["push", "-q", self.remote, f"{sha}:refs/heads/{branch}"])
            if r.returncode == 0:
                return sha
            why = " | ".join(l.strip() for l in r.stderr.decode(errors="replace").splitlines() if l.strip())[-300:]
            if attempt == 3:
                break
            time.sleep(PUSH_AGAIN_S * (attempt + 1))
            tip = self._tip(branch)
            if tip == sha:
                return sha           # the push arrived although git reported an error (a connection cut off after it)
            if tip and tip != parent:
                parent = tip         # someone else moved the branch (or it already existed): build on what is there
            # otherwise the push did not arrive (a busy proxy, a dropped connection): send the same commit again
        raise BridgeError(f"git push to {branch} failed: {why}")

    def delete(self, branches):
        r = self._remote(["push", "-q", self.remote] + [f":refs/heads/{b}" for b in branches])
        if r.returncode != 0:
            raise BridgeError(f"git could not delete the branches: {_one_line(r.stderr.decode(errors='replace'))}")


class CommandBranch:
    """The session's command branch, written through the API or, where that is refused, with git push."""

    def __init__(self, token, repo, sid, st=None, branch=None):
        self.token, self.repo, self.branch, self.st = token, repo, branch or f"bs-{sid}-cmd", st if st is not None else {}
        self.mode = os.environ.get("BRIDGE_BRANCH_WRITES") or self.st.get("writes") or "auto"
        if self.mode not in ("auto", "api", "git"):
            raise BridgeError("BRIDGE_BRANCH_WRITES must be auto, api or git.")
        self._git = None

    def _pusher(self):
        self._git = self._git or GitPusher(self.token, self.repo)
        return self._git

    def _switch(self, why):
        if self.mode == "api":
            raise why
        if self.mode != "git":
            print("  GitHub's API would not write the session's branch from here; using git push instead.")
        self.mode = self.st["writes"] = "git"

    def _by_git(self, files, message, api_error=None):
        try:
            self.st["cmdTip"] = self._pusher().commit(self.branch, files, message, parent=self.st.get("cmdTip"))
        except BridgeError as e:
            if api_error is not None:
                raise BridgeError(f"Could not write the session's branch either way. Through the API: {api_error} With git: {e}")
            raise

    def create(self, base, files):
        """Makes the branch, holding the files sent with the session ({path: bytes}; may be empty).

        A branch that is already there belongs to another session with the same name (two started in the same
        moment, or a name given twice): sharing it would mix the two sessions' commands, so it is refused."""
        if ref_sha(self.token, self.repo, self.branch):
            if not self.branch.startswith("bs-"):
                raise BridgeError(f"The branch {self.branch} is already on GitHub: another run is using this label. Give another --label, or leave it out.")
            raise BridgeError(f"A session named '{self.branch[3:-4]}' already exists (its branch {self.branch} is on GitHub). "
                              "Start with another --id, or leave --id out. If that session has ended, its branches are "
                              "removed within a minute or two.")
        if self.mode != "git":
            try:
                request(self.token, "POST", f"/repos/{self.repo}/git/refs", body={"ref": f"refs/heads/{self.branch}", "sha": base})
                for path, data in files.items():
                    put_file(self.token, self.repo, path, data, self.branch, f"session: {path}")
                return
            except BridgeError as e:
                if not api_refused(e):
                    raise
                self._switch(e)
                return self._by_git(files, "session start", api_error=e)
        self._by_git(files, "session start")

    def add(self, path, data, message):
        if self.mode != "git":
            try:
                return put_file(self.token, self.repo, path, data, self.branch, message)
            except BridgeError as e:
                if not api_refused(e):
                    raise
                self._switch(e)
                return self._by_git({path: data}, message, api_error=e)
        self._by_git({path: data}, message)

    def delete_branches(self, branches):
        """Deletes the session's branches; returns how ("api", "git", "workflow") or raises."""
        errors = []
        if self.mode != "git":
            try:
                for b in branches:
                    try:
                        request(self.token, "DELETE", f"/repos/{self.repo}/git/refs/heads/{b}")
                    except BridgeError as e:
                        if "HTTP 422" not in str(e) and "HTTP 404" not in str(e):  # already gone
                            raise
                return "api"
            except BridgeError as e:
                if self.mode == "api" or not api_refused(e):
                    raise
                errors.append(str(e))
        try:
            self._pusher().delete(branches)
            return "git"
        except BridgeError as e:
            errors.append(str(e))
        # Neither may delete from here: ask the repo's own maintenance workflow to do it.
        sid = self.branch[3:-4]
        try:
            request(self.token, "POST", f"/repos/{self.repo}/actions/workflows/{MAINTENANCE_WORKFLOW}/dispatches",
                    body={"ref": self.st.get("ref") or default_branch(self.token, self.repo), "inputs": {"action": "clean-sessions", "id": sid}})
            return "workflow"
        except BridgeError as e:
            errors.append(str(e))
        raise BridgeError("The session's branches could not be deleted from here: " + " | ".join(errors))


# --------------------------------------------------------------------------- private relay
# The private channel (docs/relay.md): commands, results and files pass through a relay, sealed so that only this
# client and the machine running the browser can read them. The same code, in JavaScript, is engine/channel.mjs.
RELAY_PART = 3 * 1024 * 1024
UNSERVED_WAIT_S = 30   # how long "no machine is serving this session" is waited out before it is believed


class RelayError(BridgeError):
    pass


def load_relay(args=None):
    """(address, key) from BRIDGE_RELAY or ~/.config/browser-bridge/relay, or None when no relay is set up."""
    text = os.environ.get("BRIDGE_RELAY", "").strip()
    path = os.path.expanduser(getattr(args, "relay_file", None) or "~/.config/browser-bridge/relay")
    if not text and os.path.exists(path):
        text = open(path).read().strip()
    return parse_relay(text) if text else None


def parse_relay(text):
    m = re.match(r"^(https?://[^\s#]+?)/?#([A-Za-z0-9_-]{43})=?$", text.strip())
    if not m:
        raise RelayError("BRIDGE_RELAY must be the relay address, then #, then its key (bridge.py relay new makes one).")
    return m.group(1), base64.urlsafe_b64decode(m.group(2) + "=")


def _hmac(key, text):
    return hmac.new(key, text.encode(), hashlib.sha256).digest()


def relay_token(key):
    """What the relay is given to recognise its users by. It cannot be turned back into the key."""
    return _hmac(key, "browser-bridge relay token v1").hex()


def relay_sid(key, sid):
    return _hmac(key, f"browser-bridge relay session v1|{sid}").hex()[:40]


def relay_keys(key, sid, direction):
    return {"enc": _hmac(key, f"browser-bridge enc v1|{sid}|{direction}"), "mac": _hmac(key, f"browser-bridge mac v1|{sid}|{direction}")}


def _xor_stream(k, nonce, data):
    stream = hashlib.shake_256(k["enc"] + nonce).digest(len(data) or 1)[:len(data)]
    return (int.from_bytes(data, "big") ^ int.from_bytes(stream, "big")).to_bytes(len(data), "big")


def seal(k, header, files=()):
    """files: [(name, bytes), ...]. Returns the sealed message (see engine/channel.mjs for the layout)."""
    head = json.dumps({**header, "files": [[n, len(d)] for n, d in files]}).encode()
    message = struct.pack(">I", len(head)) + head + b"".join(d for _, d in files)
    nonce = os.urandom(16)
    body = b"\x01" + nonce + _xor_stream(k, nonce, message)
    return body + hmac.new(k["mac"], body, hashlib.sha256).digest()


def open_sealed(k, sealed):
    if len(sealed) < 53 or sealed[0] != 1:
        raise RelayError("A message from the relay was not in a form this version reads.")
    body, tag = sealed[:-32], sealed[-32:]
    if not hmac.compare_digest(hmac.new(k["mac"], body, hashlib.sha256).digest(), tag):
        raise RelayError("A message from the relay was not made with this session's key (changed on the way, or meant for "
                         "another session); it was not used.")
    message = _xor_stream(k, body[1:17], body[17:])
    (head_len,) = struct.unpack(">I", message[:4])
    header = json.loads(message[4:4 + head_len])
    files, at = [], 4 + head_len
    for name, size in header.pop("files", []):
        files.append((name, message[at:at + size]))
        at += size
    return header, files


# ---- a key per session (docs/relay.md): for a client that must not hold the relay key, such as an AI chat.
# The client and the machine each make a throwaway X25519 key pair and exchange only the public halves (the
# client's with the request that starts the machine; the machine's on the branch bs-<id>-key). Both work out the
# same secret; the machine, which holds the relay key as a repository secret, seals a note with it: the relay's
# address and a pass the relay takes for this one session, while the machine serves it.
_X25519_P = 2 ** 255 - 19


def x25519(k, u):
    """RFC 7748's X25519: scalar k times the point with u-coordinate u, both 32 bytes. Checked against the RFC's
    test vectors (client/test_bridge.py) and against Node's own X25519 (engine/selftest-relay.mjs). Plain Python:
    its running time depends on the key, which matters little for a key used once on a machine nobody else can time."""
    if len(k) != 32 or len(u) != 32:
        raise RelayError("An X25519 key is 32 bytes.")
    p = _X25519_P
    n = bytearray(k)
    n[0] &= 248
    n[31] &= 127
    n[31] |= 64
    n = int.from_bytes(n, "little")
    x1 = int.from_bytes(u, "little") & ((1 << 255) - 1)
    x2, z2, x3, z3, swap = 1, 0, x1, 1, 0
    for t in range(254, -1, -1):
        bit = (n >> t) & 1
        if swap ^ bit:
            x2, x3, z2, z3 = x3, x2, z3, z2
        swap = bit
        a, b = (x2 + z2) % p, (x2 - z2) % p
        aa, bb = a * a % p, b * b % p
        e = (aa - bb) % p
        c, d = (x3 + z3) % p, (x3 - z3) % p
        da, cb = d * a % p, c * b % p
        x3 = (da + cb) ** 2 % p
        z3 = x1 * (da - cb) ** 2 % p
        x2 = aa * bb % p
        z2 = e * (aa + 121665 * e) % p
    if swap:
        x2, z2 = x3, z3
    return (x2 * pow(z2, p - 2, p) % p).to_bytes(32, "little")


X25519_BASE = bytes([9]) + bytes(31)


def shared_secret(secret, their_public):
    shared = x25519(secret, their_public)
    if not any(shared):
        # a public half chosen so that the result is the same whatever our half is
        raise RelayError("The other end's public key cannot be used for a key agreement.")
    return shared


def session_key(shared, sid, client_public, machine_public):
    """The session key: bound to this session's name and to both public halves."""
    return _hmac(shared, f"browser-bridge session key v1|{sid}|{client_public.hex()}|{machine_public.hex()}")


def accept_offer(secret, sid, offer):
    """offer: what the machine published ({"machine": its public half, "note": sealed}). Returns what a session-key
    session keeps: the relay's address, the session key, the session's address at the relay, the pass."""
    try:
        machine_public = bytes.fromhex(offer["machine"])
        note = base64.b64decode(offer["note"])
        if offer.get("v") != 1 or len(machine_public) != 32:
            raise ValueError
    except (KeyError, ValueError, TypeError):
        raise RelayError("The machine's note for this session is not in a form this version reads.")
    key = session_key(shared_secret(secret, machine_public), sid, x25519(secret, X25519_BASE), machine_public)
    try:
        header, _ = open_sealed(relay_keys(key, sid, "offer"), note)
    except RelayError:
        raise RelayError("The machine's note for this session does not open with the key agreed for it (it was changed "
                         "on the way, or made for another session); it was not used.")
    if not (re.match(r"^https?://[^\s#]+$", str(header.get("relay"))) and re.match(r"^[a-f0-9]{16,64}$", str(header.get("sid")))
            and re.match(r"^bp1\.[A-Za-z0-9._-]+$", str(header.get("pass")))):
        raise RelayError("The machine's note for this session is not in a form this version reads.")
    return {"url": header["relay"].rstrip("/"), "k": base64.b64encode(key).decode(), "sid": header["sid"],
            "pass": header["pass"], "runsOut": header.get("runsOut")}


class RelayLink:
    """The client's end of one session's private channel. `st` (the session's saved state) keeps the place reached.
    session: what accept_offer() returned, for a session with a key of its own (then `relay` is not used)."""

    def __init__(self, relay, sid, st=None, me="client", session=None):
        self.keyed = bool(session)
        if session:
            self.url, key = session["url"], base64.b64decode(session["k"])
        else:
            self.url, key = relay
        mine, theirs = ("c", "m") if me == "client" else ("m", "c")
        self.inbox, self.outbox = mine, theirs
        self.token, self.sid = (session["pass"], session["sid"]) if session else (relay_token(key), relay_sid(key, sid))
        self.send_keys = relay_keys(key, sid, f"{mine}>{theirs}")
        self.read_keys = relay_keys(key, sid, f"{theirs}>{mine}")
        self.st = st if st is not None else {}
        self.place = self.st.setdefault("relay", {"after": 0, "epoch": None})
        self.restarted, self.refused = False, 0
        self.parts, self.seen = {}, []

    def call(self, method, path, body=None, wait=0):
        req = urllib.request.Request(self.url + path, data=body, method=method)
        req.add_header("Authorization", f"Bearer {self.token}")
        req.add_header("User-Agent", "browser-bridge-client")
        if body is not None:
            req.add_header("Content-Type", "application/octet-stream")
        try:
            with urllib.request.urlopen(req, timeout=wait + 20) as resp:
                return resp.read(), resp.headers
        except urllib.error.HTTPError as e:
            if e.code == 409:
                return None, e.headers     # "only if someone is waiting", and nobody was
            if self.keyed and e.code in (401, 403, 410):
                why = {401: "it has run out", 410: "the session has been closed",
                       403: "no machine is serving the session (it has ended or stopped)"}[e.code]
                err = RelayError(f"The relay refused this session's pass: {why}. Start a new session.")
                err.final, err.unserved = e.code != 403, e.code == 403
                raise err
            if e.code == 401:
                raise RelayError("The relay refused this key: BRIDGE_RELAY here does not match the relay's token.")
            raise RelayError(f"The relay answered HTTP {e.code}.")
        except (urllib.error.URLError, OSError) as e:
            raise RelayError(f"The relay could not be reached ({getattr(e, 'reason', e)}).")

    def retrying(self, run, tries=4):
        started, i = time.time(), 0
        while True:
            i += 1
            try:
                return run()
            except RelayError as e:
                # "Nobody is serving this session" can be a relay that has just restarted: the machine says it is
                # there again within seconds, so that is given half a minute before it is believed.
                unserved = getattr(e, "unserved", False)
                if ("refused this key" in str(e) or getattr(e, "final", False)
                        or (unserved and time.time() - started > UNSERVED_WAIT_S) or (not unserved and i >= tries)):
                    raise
                time.sleep(2 if unserved else 0.4 * i * i)

    def health(self):
        payload, _ = self.call("GET", "/v1/health")
        return json.loads(payload).get("ok") is True

    def _note_epoch(self, epoch):
        if self.place["epoch"] and epoch and epoch != self.place["epoch"]:
            self.restarted = True
            self.place["after"] = 0
            self.parts.clear()
        if epoch:
            self.place["epoch"] = epoch

    def send(self, header, files=(), if_waiting=False):
        """if_waiting: hand it over only if the other end is waiting to take one right now; False when nobody is."""
        sealed = seal(self.send_keys, header, files)
        msg_id = os.urandom(8)
        count = max(1, -(-len(sealed) // RELAY_PART))
        for i in range(count):
            frame = b"\x01" + msg_id + struct.pack(">HH", i, count) + sealed[i * RELAY_PART:(i + 1) * RELAY_PART]
            payload, _ = self.retrying(lambda: self.call("POST", f"/v1/s/{self.sid}/{self.outbox}{'?ifwaiting=1' if if_waiting else ''}", frame))
            if payload is None:
                return False
            self._note_epoch(json.loads(payload).get("epoch"))
        return True

    def receive(self, wait=25):
        """Messages that have arrived, as [(header, files)], waiting up to `wait` seconds for one."""
        payload, headers = self.call("GET", f"/v1/s/{self.sid}/{self.inbox}?after={self.place['after']}&epoch={self.place['epoch'] or ''}&wait={wait}", wait=wait)
        self._note_epoch(headers.get("x-relay-epoch"))
        out, at = [], 0
        while at + 8 <= len(payload):
            n, size = struct.unpack(">II", payload[at:at + 8])
            frame = payload[at + 8:at + 8 + size]
            at += 8 + size
            self.place["after"] = max(self.place["after"], n)
            if len(frame) < 13 or frame[0] != 1:
                continue
            msg_id, (i, count) = frame[1:9], struct.unpack(">HH", frame[9:13])
            if msg_id in self.seen:
                continue
            got = self.parts.setdefault(msg_id, [None] * count)
            got[i] = frame[13:]
            if all(p is not None for p in got):
                del self.parts[msg_id]
                self.seen.append(msg_id)
                try:
                    out.append(open_sealed(self.read_keys, b"".join(got)))
                except RelayError:
                    self.refused += 1  # not made with this session's key: left out
        return out

    def forget(self):
        """The session is over: the relay drops what it still held. With a key of its own, a session is closed by
        its machine (a pass cannot do that); the client says it has read the last result, and throws its key away."""
        try:
            if self.keyed:
                self.send({"t": "bye"})
                self.st.pop("key", None)
            else:
                self.call("DELETE", f"/v1/s/{self.sid}")
        except RelayError:
            pass


def relay_save(st, seq, res, files):
    """Writes one result and its files where the git channel would have put them."""
    local = os.path.join(st["out"], f"{seq:04d}")
    saved = []
    for name, data in files:
        dest = os.path.normpath(os.path.join(local, name))
        if not dest.startswith(os.path.normpath(local) + os.sep):
            continue
        os.makedirs(os.path.dirname(dest), exist_ok=True)
        open(dest, "wb").write(data)
        saved.append(dest)
    os.makedirs(local, exist_ok=True)
    json.dump(res, open(os.path.join(local, "result.json"), "w"), indent=2)
    return saved


def relay_wait(link, st, seq, timeout_s, again, on_status=None, where=None, tick=None, poll=25):
    """Waits for the result of step `seq`. `again()` sends the request once more (after the relay lost its memory);
    `tick()` is called between polls and may raise (the machine stopped); `where()` words a timeout."""
    deadline = time.time() + timeout_s
    unserved = None
    while time.time() < deadline:
        if tick:
            tick()
        try:
            messages = link.receive(wait=max(1, min(poll, int(deadline - time.time()))))
            unserved = None
        except RelayError as e:
            # A session's own pass that ran out or was closed stays refused. "Nobody is serving" can be a relay that
            # just restarted (the machine says it is there again within seconds), so that is given half a minute.
            unserved = unserved or (time.time() if getattr(e, "unserved", False) else None)
            if getattr(e, "final", False) or (unserved and time.time() - unserved > UNSERVED_WAIT_S):
                raise BridgeError(f"{e} {where() if where else ''}".strip())
            time.sleep(2)  # the relay is away for a moment; what was sent is sent again once it answers
            continue
        finally:
            save_session(st)
        if link.restarted:
            link.restarted = False
            again()
        ended = None
        for header, files in messages:
            if header.get("t") == "status":
                st["status"] = header.get("status") or {}
                if on_status:
                    on_status(st["status"])
                if st["status"].get("state") in ("ended", "failed"):
                    ended = st["status"]
            elif header.get("t") == "hello":
                if header.get("run"):
                    st["run"] = header["run"]     # the public name of the run behind this session (a claimed warm machine has its own)
                if on_status:
                    on_status({"state": "connected"})
            elif header.get("t") == "result" and header.get("seq") == seq:
                if header.get("status"):
                    st["status"] = header["status"]
                saved = relay_save(st, seq, header["result"], files)
                save_session(st)
                return header["result"], saved
        if ended:
            save_session(st)
            raise BridgeError(f"Session is {ended['state']} ({ended.get('reason') or ended.get('error')}). Start a new one.")
    raise BridgeError(f"No result for step {seq} within {timeout_s}s through the private relay. {where() if where else ''}")


def where_is_run(token, repo, sid):
    """For a private session: what GitHub says about the machine (the run holds nothing about the session itself)."""
    run = session_run(token, repo, sid)
    if not run:
        return "GitHub has not started a run for this session (yet)."
    if run["status"] == "completed":
        if run.get("conclusion") == "action_required":
            return f"GitHub is holding the run for approval and has not started it. Approve it here: {run['html_url']}"
        return (f"The machine has stopped ({run.get('conclusion')}). Its log says why in one line and holds nothing "
                f"about the session: {run['html_url']}")
    if run["status"] in ("queued", "waiting", "pending", "requested"):
        return "Waiting for a machine: GitHub has queued the run and not yet given it one."
    return "The machine is running."


def ios_version(text):
    v = str(text).strip()
    if not re.fullmatch(r"\d{2}(\.\d{1,2}){0,2}", v):
        raise BridgeError("--ios takes an iOS version, e.g. 18, 18.5 or 26.")
    return v


def pool_name(public):
    """Where machines of one kind wait to be claimed (the same name is made in engine/session.mjs)."""
    if public.get("os") == "windows":
        return f"pool|windows-{'10' if public.get('windows') == '10' else '11'}|{'firefox' if public.get('browser') == 'firefox' else 'edge'}"
    if public.get("os") == "mac":
        return f"pool|mac-{public.get('mac') or 'newest'}|safari"
    if public.get("os") == "ios":
        return f"pool|ios-{public.get('ios') or 'newest'}|safari"
    if public.get("os") == "android":
        return "pool|android|chrome"
    return f"pool|linux|{public.get('browser') or 'chromium'}"


def cmd_relay(args):
    """relay new ADDRESS | relay token | relay check: set up and test the private relay (docs/relay.md)."""
    if args.relay_cmd == "new":
        address = args.address.rstrip("/")
        if not re.match(r"^https?://[^\s#]+$", address):
            raise BridgeError("Give the relay's address, e.g. https://bridge-relay.<your-name>.workers.dev")
        text = f"{address}#{base64.urlsafe_b64encode(os.urandom(32)).decode().rstrip('=')}"
        path = os.path.expanduser(args.relay_file or "~/.config/browser-bridge/relay")
        if os.path.exists(path) and not args.replace:
            raise BridgeError(f"{path} already holds a relay key. Add --replace to make a new one (the old one stops working "
                              "once the relay and the repository secret are changed to the new one).")
        os.makedirs(os.path.dirname(path), exist_ok=True)
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w") as f:
            f.write(text + "\n")
        print(f"A new relay key was written to {path} (it is not shown here).\n"
              f"  1. Give the relay its token:   bridge.py relay token | npx wrangler secret put RELAY_TOKEN   (in relay/)\n"
              f"  2. Put the contents of {path} in the repository secret BRIDGE_RELAY (Settings > Secrets and variables > Actions).\n"
              "  3. bridge.py relay check")
        return
    relay = load_relay(args)
    if not relay:
        raise BridgeError("No relay is set up here: set BRIDGE_RELAY or write it to ~/.config/browser-bridge/relay (docs/relay.md).")
    if args.relay_cmd == "token":
        # The relay's token is derived from the key and cannot be turned back into it. It is the Worker's RELAY_TOKEN.
        print(relay_token(relay[1]))
        return
    name = "check-" + os.urandom(6).hex()
    echo, back = RelayLink(relay, name, me="machine"), RelayLink(relay, name)
    t0 = time.time()
    back.health()
    ms = int((time.time() - t0) * 1000)
    t0 = time.time()
    echo.send({"t": "check"}, [("blob", os.urandom(200000))])
    got = back.receive(wait=5)
    back.forget()
    ok = len(got) == 1 and got[0][0].get("t") == "check" and len(got[0][1][0][1]) == 200000
    print(f"relay reachable ({ms} ms); a sealed 200 KB message went through and back in {int((time.time() - t0) * 1000)} ms: {'ok' if ok else 'FAILED'}")
    if not ok:
        raise BridgeError("The relay answered, but a test message did not come back intact.")


def load_session():
    if not os.path.exists(SESSION_FILE):
        raise BridgeError("No active session here. Start one: session start --url URL")
    return json.load(open(SESSION_FILE))


def save_session(st):
    # Readable by this user only: a session with a key of its own keeps that key and its pass here.
    with os.fdopen(os.open(SESSION_FILE, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w") as f:
        json.dump(st, f, indent=2)
    try:
        os.chmod(SESSION_FILE, 0o600)
    except OSError:
        pass


def _secs(t):
    return "?" if t is None else f"{'-' if t < 0 else '+'}{abs(t) / 1000:.2f}s"


def describe_animation(a):
    """One line per animation the browser reported: what, where, timing, and what it changes."""
    kind = {"CSSTransition": "transition", "CSSAnimation": "animation", "Animation": "Web Animation (script)"}.get(a.get("type"), a.get("type"))
    where = a.get("target") or "?"
    if a.get("text"):
        where += f' "{a["text"][:30]}"'
    ms = lambda v: f"{v:g}ms" if isinstance(v, (int, float)) else str(v)
    timing = f"{ms(a.get('duration'))} {a.get('easing') or ''}".rstrip()
    if a.get("delay"):
        timing += f", delay {ms(a['delay'])}"
    it = a.get("iterations")
    if it == "infinite":
        timing += ", loops"
    elif it not in (None, 1):
        timing += f", x{it:g}" if isinstance(it, (int, float)) else f", x{it}"
    if a.get("direction") not in (None, "normal"):
        timing += f", {a['direction']}"
    if a.get("startedAt") is not None:
        timing += f", starts {_secs(a['startedAt'])}"
    if a.get("timeline") not in (None, "DocumentTimeline"):
        timing += f", driven by {a['timeline']}"
    changes = "; ".join(f"{c['property']} {' -> '.join(c.get('values') or [c['from'], c['to']])}" for c in a.get("changes") or [])
    return f"{kind} {a.get('name') or ''} on {where}: {timing}" + (f" | {changes}" if changes else "")


def print_watch(w):
    fr = w.get("frames") or {}
    cond = f" ({', '.join(w['conditions'])})" if w.get("conditions") else ""
    print(f"  watch: {w['what']}{cond}, {w['realMs'] / 1000:.1f}s real time, t=0 at {w['zero']}")
    print(f"  frames: {fr.get('inWindow')} recorded ({fr.get('source')}); {fr.get('picked')} picked for filmstrip.jpg")
    mo = w.get("motion")
    if mo:
        print(f"  motion: starts {_secs(mo['startsAt'])}, last change {_secs(mo['endsAt'])}"
              f"{' (still moving at the end)' if mo.get('stillMovingAtEnd') else ''}; biggest change {_secs(mo['biggestChangeAt'])}")
    else:
        print("  motion: nothing on screen changed")
    r = w.get("region")
    if r:
        print(f"  filmstrip is cropped to the area that moved: x{r['x']} y{r['y']} {r['w']}x{r['h']}")
    ex = w.get("explained")
    if ex:
        print(f"  visible change: {ex['animatedElements']}% on elements in the animation list, {ex['media']}% in video/canvas/iframes/GIFs, "
              f"{ex['elsewhere']}% elsewhere (script-driven styles, loading, layout)")
    anims = w.get("animations") or []
    shown = [a for a in anims if a.get("visible", True)]
    n = w.get("animationCount", len(anims))
    print(f"  animations the browser reported: {n}" + (f", {w['onScreen']} on screen" if "onScreen" in w and w["onScreen"] != n else "")
          + (" (none: any motion here was made by scripts or media)" if not anims else ""))
    for a in shown[:12]:
        print(f"    {describe_animation(a)}")
    if len(shown) > 12:
        print(f"    ... {len(shown) - 12} more on screen")
    if n > len(shown):
        print(f"    ... {n - len(shown)} off screen")
    if n > 12 or n > len(shown):
        print("    (all of them in watch.json)")
    ld = w.get("load")
    if ld:
        lcp = ld.get("largestContentfulPaint") or {}
        done = lambda t: _secs(t) if t else "not reached during the recording"
        print(f"  load: first contentful paint {done(ld.get('firstContentfulPaint'))}, largest contentful paint {done(lcp.get('t'))}"
              f"{' (' + lcp['element'] + ')' if lcp.get('element') else ''}, load event {done(ld.get('loadEvent'))}")
    for f in w.get("webFontsLoaded") or []:
        print(f"  web fonts finished loading {_secs(f.get('t'))}: {', '.join(f.get('families') or [])} (text set in them may reflow then)")
    print(f"  layout shifts: {w.get('layoutShifts', 0)} (total {w.get('layoutShiftTotal', 0)}); long tasks: {w.get('longTasks', 0)}")
    for n in w.get("notes") or []:
        print(f"  note: {n}")


def print_windows(res):
    """What a Windows + Edge result says about the PC it was shown on, and anything only approximated."""
    env = res if (res.get("conditions") or {}).get("mode") == "windows" else None
    if res.get("timeWent"):
        print(f"  this step took {res.get('ms', 0) / 1000:.0f} s: {res['timeWent']}")
    if res.get("scrollbarWidth"):
        print(f"  scrollbar: {res['scrollbarWidth']}px wide and takes up space; the page can use {res.get('clientWidth')}px of the window's "
              f"{(res.get('layoutViewport') or ['?'])[0]}px (100vw is the larger number)")
    for a in res.get("approximations") or []:
        print(f"  APPROXIMATED: {a}")
    under = res.get("underScrollbar")
    if under:
        print(f"  under the scrollbar: {under['note']}")
        for e in under["elements"]:
            print(f"    {e['element']} ({e['position']}, {e['width']}px wide): right {e['hiddenPx']}px hidden")
    si = res.get("signin")
    if si:
        print(f"  sign-in {si.get('name')}: {'; '.join(si.get('steps') or [])}{' - ' if si.get('steps') else ''}{si.get('note') or ''}")
    sv = res.get("savedSignin")
    if sv:
        print(f"  saved sign-in {sv.get('name')}: " + (f"restored (saved {sv.get('savedAt')}, {sv.get('cookies')} cookies)" if sv.get("restored") else f"NOT restored: {sv.get('why')}"))
    for key, label in (("restarted", "restarted"), ("typed", "typed"), ("sentTo", "keys sent to"), ("window", "window"), ("withheld", "WITHHELD"),
                       ("printRequested", "print"), ("printError", "print error")):
        if res.get(key) and not (key == "window" and env is None):
            print(f"  {label}: {res[key]}")
    if res.get("browserZoom"):
        print(f"  Edge zoom now {res['browserZoom']['zoom']}%, set by {res['browserZoom']['by']}")
    pr = res.get("print")
    if pr:
        st_ = pr["settings"]
        print(f"  printed by {pr['by']}: {pr.get('pages')} page(s) on {pr.get('sheet')}; margins {st_['margins']}, scale {st_['scale']}%, "
              f"headers and footers {'on' if st_['headersAndFooters'] else 'off'}, background graphics {'on' if st_['backgroundGraphics'] else 'off'}")
        for i, t in enumerate(pr.get("text") or []):
            print(f"    page {i + 1}: {t[:110]!r}")
        for n in pr.get("notes") or []:
            print(f"  note: {n}")
        print("  look at print/page-NN.jpg (the pages as images); print.pdf is the file itself; print.txt the text per page")
    if res.get("error") and "password" in str(res["error"]) and "public" in str(res["error"]):
        print("  IMPORTANT: the text you sent is in the session's command branch. If it was a real password, change that password.")


def _size(n):
    return f"{n / 1048576:.1f} MB" if n >= 1048576 else f"{round(n / 1024)} KB" if n >= 1024 else f"{n} bytes"


def print_files(res, saved):
    """Files in and out (docs/files.md): what the page downloaded, what was put into it, what it is waiting for."""
    for d in res.get("downloads") or []:
        what = f"{d.get('name')}" + (f" ({_size(d['bytes'])}, {d.get('type')})" if "bytes" in d else "")
        if d.get("file"):
            local = next((p for p in saved if p.replace(os.sep, "/").endswith("/" + d["file"])), None)
            print(f"  downloaded: {what} -> {local or d['file']}")
        elif d.get("failed"):
            print(f"  download FAILED: {what}: {d['failed']}")
        elif d.get("notReturned"):
            print(f"  downloaded but NOT returned: {what}: {d['notReturned']}" + (f"  (sha256 {d['sha256'][:16]}...)" if d.get("sha256") else ""))
        else:
            print(f"  download: {what}: {d.get('state')}; {d.get('note') or ''}")
        if d.get("how"):
            print(f"    how: {d['how']}")
    if res.get("downloadError"):
        print(f"  downloads could not be collected: {res['downloadError']}")
    if res.get("downloadsPanel"):
        print(f"  on the screen: {res['downloadsPanel']}")
    up = res.get("upload")
    if up:
        got = up.get("received")
        print(f"  uploaded: {', '.join(f['name'] + ' (' + _size(f['bytes']) + ')' for f in up.get('files', []))} into {up.get('into') or 'the target'} ({up.get('how')})"
              + (f"; the page's field now holds: {', '.join(g['name'] for g in got) or 'nothing'}" if got is not None else ""))
        for k in ("note", "approximation"):
            if up.get(k):
                print(f"    {'approximation' if k == 'approximation' else 'note'}: {up[k]}")
    if res.get("notSent"):
        print(f"  NOT SENT: {res['notSent']['note']}")
    if res.get("fileChooser"):
        print(f"  file chooser: {res['fileChooser']['note']}")
    if res.get("shows"):
        print(f"  the window shows a file ({res['shows']['type']}): {res['shows']['note']}")


UNTIL_AS_OPTION = {"type", "fill", "human", "evaluate", "inject", "render", "upload"}


def session_detail(value):
    """--detail for a session: a pixel ratio, or 'device' for the device's own."""
    if str(value) == "device":
        return "device"
    if str(value) in ("1", "2", "3"):
        return int(value)
    raise BridgeError("--detail is 1, 2, 3 or device.")


def print_app(res):
    """A page opened as an installed web app (docs/installed.md)."""
    a = res.get("app")
    if not a:
        return
    print(f"  {a.get('line')}")
    for line in a.get("install") or []:
        print(f"    {line}")
    for n in a.get("notes") or []:
        print(f"    - {n}")
    if a.get("cannotShow"):
        print("    cannot be shown here:")
        for n in a["cannotShow"]:
            print(f"      - {n}")


def cmd_guide():
    """The commands on one page (docs/guide.md). Needs no token and no network."""
    page = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "docs", "guide.md")
    if not os.path.isfile(page):
        raise BridgeError("The guide is docs/guide.md in the browser-bridge repository; this copy of the client is not inside a checkout of it.")
    with open(page, encoding="utf-8") as f:
        text = f.read()
    # As plain text: no markers that only a Markdown viewer needs.
    text = re.sub(r"<!--.*?-->\n?", "", text)
    text = re.sub(r"\[([^\]]+)\]\(([^)]+)\)", lambda m: f"docs/{m.group(2)}" if m.group(2).endswith(".md") else m.group(1), text)
    print(text.rstrip())


def print_tabs(res):
    """Several tabs in one session (docs/tabs.md) and the page's clock (docs/clock.md)."""
    t = res.get("tabs")
    if t:
        print(f"  tabs: {t.get('line')}")
        for d in t.get("did") or []:
            print(f"    - {d}")
        if t.get("behind"):
            print(f"    - {t['behind']}")
        if t.get("note") and res.get("action") in ("tab", "tabs"):
            print(f"    ({t['note']})")
    c = res.get("clock")
    if c:
        print(f"  clock: {c.get('line')}")
        for n in c.get("notes") or []:
            print(f"    - {n}")


def print_matrix(res):
    """One page on several devices (docs/matrix.md): each device's findings, what differs, and the older-iOS list."""
    m = res.get("matrix")
    if m:
        print(f"  matrix: {m.get('line')}")
        for d in m.get("devices") or []:
            role = f" ({d['role']})" if d.get("role") else ""
            print(f"    {d['device']}{role}: {d.get('layout') or 'layout not checked'}"
                  f"{'; the page is ' + str(d['overflow']) + ' px wider than the screen' if d.get('overflow') else ''}  [{d.get('picture')}]")
            for n in d.get("notThere") or []:
                print(f"      not on this device: {n}")
        print("    what differs:")
        for x in m.get("differences") or []:
            print(f"      - {x}")
        print(f"    ({m.get('back')})")
    c = (m or {}).get("olderIos") or res.get("compat")
    if c:
        print(f"  an older iOS: {c.get('line')}")
        for u in c.get("uses") or []:
            if u.get("effect"):
                print(f"    - {u['feature']}: {u['effect']}")
        for n in c.get("notes") or []:
            print(f"    - {n}")


def print_prompts(res):
    """The phone's own prompts (docs/prompts.md): what the page asked for, what is open, how to answer."""
    if res.get("startedIn"):
        print(f"  {'the Mac' if (res.get('conditions') or {}).get('mode') == 'mac' else 'the phone'}: {res['startedIn']}")
    if res.get("answered"):
        print(f"  pressed: {res['answered']}")
    if (res.get("question") or {}).get("line"):
        print(f"  {res['question']['line']}")
    for part in ("typedAs", "notSent"):
        if res.get(part):
            print(f"  note: {res[part].get('line') or res[part].get('note')}")
    for part in ("typedHow", "keyboardClosed", "fieldHolds", "restarted"):
        if res.get(part):
            print(f"  note: {res[part]}")
    if (res.get("pageAt") or {}).get("line"):
        print(f"  {res['pageAt']['line']}")
    if (res.get("reader") or {}).get("line"):
        print(f"  {res['reader']['line']}")
    if res.get("bars"):
        print(f"  {res['bars']}")
    if res.get("zoomed"):
        print(f"  {res['zoomed']}")
    elif res.get("shownAt"):
        print(f"  note: Safari shows the page at {res['shownAt']}% (it shrinks a page that is wider than the screen, or it was zoomed)")
    p = res.get("prompts")
    if not p:
        return
    print(f"  prompts: {p.get('line')}")
    for d in p.get("did") or []:
        print(f"    - {d}")
    for n in p.get("notes") or []:
        print(f"    - {n}")


def print_gesture(res):
    """A long press, pinch, pull, drag or back (docs/gestures.md): what happened, and what a phone would show."""
    g = res.get("gesture")
    if not g:
        return
    print(f"  {g.get('line')}")
    for n in g.get("notes") or []:
        print(f"    - {n}")


def print_keyboard(res):
    """The on-screen keyboard at phone sizes (docs/keyboard.md): which one is up, what it covers, what to know."""
    k = res.get("keyboard")
    if not k:
        return
    print(f"  {k.get('line')}")
    if k.get("dragged"):
        print(f"    - {k['dragged']}")
    if k.get("shown"):
        bits = [f"capitals: {k['capitals']}" if k.get("capitals") else "", f"autocorrect: {k['autocorrect']}" if k.get("autocorrect") else "",
                f"the page was scrolled {k['scrolled']} px to show the field" if k.get("scrolled") else ""]
        bits = [b for b in bits if b]
        if bits:
            print(f"    {'; '.join(bits)}")
        for n in k.get("notes") or []:
            print(f"    - {n}")
        if k.get("figures"):
            print(f"    ({k['figures']})")


def print_live(res):
    """A condition changed mid-session (docs/conditions-live.md): what was done, in words."""
    for line in (res.get("live") or {}).get("said") or []:
        print(f"  {line}")


def print_camera(res):
    """The camera stand-in (docs/camera.md): what it shows, and what the page did with it in this step."""
    for line in res.get("cameraSaid") or []:
        print(f"  {line}")
    cam = res.get("camera")
    if not cam:
        return
    print(f"  camera: {cam.get('line')}")
    for d in cam.get("did") or []:
        print(f"    - {d}")
    for n in cam.get("notes") or []:
        print(f"    note: {n}")


def print_between(res):
    """Nothing missed between steps (docs/between.md): what came and went before this step's picture."""
    if res.get("betweenError"):
        print(f"  between steps could not be read: {res['betweenError']}")
    b = res.get("between")
    if not b:
        return
    print(f"  between: {b.get('line')}")
    for e in b.get("events") or []:
        print(f"    - {e.get('words')}")
    for n in b.get("notes") or []:
        print(f"    note: {n}")


def print_layout(res):
    """The layout check (docs/layout.md): what a person would notice at a glance on this screen, in words."""
    if res.get("layoutError"):
        print(f"  layout could not be checked: {res['layoutError']}")
    if res.get("tour"):
        print(f"  tour: {res['tour']['note']}")
    if res.get("zoomNote"):
        print(f"  zoom: {res['zoomNote']}")
    u = res.get("until")
    if u and u.get("met"):
        how = "was already there" if u.get("alreadyThere") else f"{'gone' if 'go' in u.get('waitedFor', '') else 'there'} after {u.get('afterMs', 0) / 1000:.1f} s"
        print(f"  until: \"{u.get('text')}\" {how}" + (f" ({u['note']})" if u.get("note") else ""))
    lay = res.get("layout")
    if not lay:
        return
    print(f"  layout: {lay.get('line')}")
    for e in lay.get("issues") or []:
        print(f"    - {e.get('words')}")
    for n in lay.get("notes") or []:
        print(f"    note: {n}")


def print_health(res):
    """Page health (docs/health.md): what went wrong since the previous step, the load, the accessibility scan."""
    if res.get("healthOn"):
        print(f"  health: {res['healthOn']}")
    if res.get("healthError"):
        print(f"  health could not be read: {res['healthError']}")
    h = res.get("health")
    if not h:
        return
    print(f"  health: {h.get('line')}")
    names = (("pageErrors", "uncaught script error"), ("consoleErrors", "console error"), ("failedRequests", "failed request"), ("httpErrors", "HTTP error"))
    for key, name in names:
        for e in h.get(key) or []:
            if "status" in e:
                what = f"{e['status']} {e.get('method')} {e.get('url')}"
            elif "error" in e:
                what = f"{e.get('method')} {e.get('url')}: {e.get('error')}"
            else:
                what = (e.get("text") or "(text not published)") + (f"  [{e['at']}]" if e.get("at") else "")
            print(f"    {name}: {what}")
        if h.get(key + "More"):
            print(f"    ...and {h[key + 'More']} more of these (health.json has all)")
    total = h.get("session")
    if total:
        print("    in the whole session: " + ", ".join(f"{total[k]} {n}{'' if total[k] == 1 else 's'}" for k, n in names if total.get(k)))
    load = h.get("load") or {}
    for missing in load.get("notMeasured") or []:
        print(f"    not measured: {missing}")
    a = h.get("accessibility") or {}
    for r in a.get("rules") or []:
        where = f": {', '.join(r['examples'])}" if r.get("examples") else ""
        print(f"    {r.get('impact') or 'unrated'}: {r.get('help')} [{r.get('id')}] on {r.get('elements')}{where}")
    if a.get("moreRules"):
        print(f"    ...and {a['moreRules']} more rules (health.json has all)")
    if a.get("scanned") and a["scanned"] != "this step":
        print(f"    accessibility was scanned in {a['scanned']}")
    if h.get("withheld"):
        print(f"    note: {h['withheld']}")


def print_result(res, saved):
    if res.get("action") == "batch":
        print(f"[{res['seq']}] batch: {res['steps']} of {res['of']} steps run, {'all ok' if res['ok'] else 'stopped at a failure'}")
        for sub in res["results"]:
            print_result(sub, [p for p in saved if f"/{str(sub['seq']).split('.')[-1]}/" in p.replace(os.sep, "/")])
        return
    state = "ok" if res.get("ok") else f"ERROR: {res.get('error')}"
    print(f"[{res.get('seq')}] {res.get('action')} {state} ({res.get('ms')}ms)")
    h = res.get("human")
    if h:
        bits = [f"{h.get('ms')} ms"]
        if h.get("distance") is not None:
            bits.append(f"pointer travelled {h['distance']}px")
        if h.get("keys"):
            bits.append(f"{h['keys']} keys")
        if h.get("strokes"):
            bits.append(f"{h['strokes']} strokes, now at scrollY {h.get('reached')}")
        if "appeared" in h:
            bits.append(f"{h['appeared']} after {h.get('waitedMs')} ms" if h["appeared"] else f"nothing appeared in {h.get('waitedMs')} ms")
        print(f"  at a person's pace: {h.get('did')} ({', '.join(bits)})" + (f"; {h['hurried']}" if h.get("hurried") else ""))
    if res.get("note"):
        print(f"  note: {res['note']}")
    if (res.get("screen") or {}).get("note"):
        print(f"  screen: {res['screen']['note']}")
    if res.get("url"):
        print(f"  page: {res.get('title') or ''} | {res['url']}")
        print(f"  view: {res.get('device')} {res.get('viewport')} scrollY {res.get('scrollY')} of {res.get('pageHeight')}px")
    cnd = res.get("conditions")
    if cnd:
        print(f"  conditions: {cnd['line']}" + ("  [all real]" if cnd.get("allReal") else "  [not all real: see the marks in brackets]"))
    print_windows(res)
    if res.get("horizontalOverflow"):
        print(f"  layout issue: page is {res['horizontalOverflow']}px wider than the screen (sideways scrolling on this device)")
    if res.get("method") == "wheel-fallback":
        print("  note: this browser can't inject real touch; swipe was approximated with scrolling")
    elif str(res.get("method") or "").startswith("moved by script"):
        print(f"  note: the page was {res['method']}")
    if res.get("applied") is not None:
        print(f"  injected changes applied: {res['applied']}")
    if res.get("blockedWrites"):
        print(f"  write requests blocked so far (nothing sent): {res['blockedWrites']}")
    ins = res.get("inspect")
    if ins:
        f = ins["font"]
        print(f"  element: <{ins['tag']}> {ins['text'][:60]!r} box {ins['box']['w']}x{ins['box']['h']} at y={ins['box']['y']}")
        print(f"  type: {f['family'].split(',')[0]} {f['size']} weight {f['weight']}, line-height {f['lineHeight']}, letter-spacing {f['letterSpacing']}, {f['transform']} (measured on {ins.get('typographyMeasuredOn', 'the element')})")
        print(f"  color {ins['color']} on {ins['background']}")
        c = ins.get("contrast")
        if c:
            print(f"  contrast {c['ratio']}:1 -> WCAG AA {'pass' if c['wcagAA'] else 'FAIL'}, AAA {'pass' if c['wcagAAA'] else 'fail'} ({'large' if c['largeText'] else 'normal'} text)")
        t = ins["tapTarget"]
        print(f"  tap target {t['w']}x{t['h']}px -> WCAG 2.2 24px minimum {'met' if t['meetsWcag22Min24px'] else 'NOT met'}")
        print(f"  spacing: padding {ins['spacing']['padding']}, margin {ins['spacing']['margin']}; radius {ins['shape']['borderRadius']}")
        print("  (element.jpg shows this element at the same moment; styles can change with scroll, hover, or active states)")
    mo = res.get("motion")
    if mo:
        ft = mo.get("frameTiming") or {}
        print(f"  motion ({mo['mode']}{', fresh reload' if res.get('fresh') else ''}): y {mo['from']} -> {mo['to']} (reached {mo['reachedY']}); frames {mo['frames']['streamed']} streamed, {mo['frames']['saved']} saved")
        if not res.get("fresh"):
            print("  note: not a fresh reload; one-time scroll effects may already have fired. Add fresh=1 to record a first visit.")
        if ft:
            print(f"  frame timing: median {ft['medianMs']}ms, p95 {ft['p95Ms']}ms, worst {ft['worstMs']}ms, {ft['over50ms']} frames over 50ms")
        print(f"  layout shifts during scroll: {mo['layoutShifts']['count']} (total {mo['layoutShifts']['total']}); scroll reversals: {mo['scrollReversals']}; long tasks: {mo['longTasks']}")
        print("  details: motion.json; frames: add --frames to download, then perceive.py motion <dir>")
    if res.get("watch"):
        print_watch(res["watch"])
        print("  look at filmstrip.jpg; details in watch.json; add --frames for the full-size picked frames")
    print_files(res, saved)
    print_live(res)
    print_app(res)
    print_tabs(res)
    print_matrix(res)
    print_prompts(res)
    if res.get("tapped"):
        print(f"  tapped: {res['tapped']}")
    print_gesture(res)
    print_keyboard(res)
    print_camera(res)
    print_between(res)
    print_layout(res)
    print_health(res)
    if "value" in res:
        print(f"  value: {json.dumps(res['value'])[:500]}")
    els = res.get("elements")
    if els:
        print(f"  elements on screen ({len(els)}; use the number to act, e.g. 'tap 3'):")
        for e in els:
            kind = e.get("role") or (e["tag"] if e["tag"] != "input" else f"input:{e.get('type') or 'text'}")
            extra = " [covered]" if e.get("covered") else ""
            href = f" -> {e['href']}" if e.get("href") and not str(e["href"]).startswith("javascript") else ""
            print(f"   {e['ref']:>3} {kind:<12} {e['name'][:50]!r}{href}{extra}")
    for p in saved:
        print(f"  file: {p}")


def session_run(token, repo, sid):
    """The GitHub Actions run behind a session, or None."""
    try:
        runs = request(token, "GET", f"/repos/{repo}/actions/workflows/{SESSION_WORKFLOW}/runs?event=workflow_dispatch&per_page=20")
    except BridgeError:
        return None
    return next((r for r in runs.get("workflow_runs", []) if r.get("display_title") == sid), None)


def where_is_it(token, repo, sid):
    """In plain words: is the session waiting for a machine, starting, running, ended or failed?"""
    sha = ref_sha(token, repo, f"bs-{sid}-out")
    raw = get_raw(token, repo, "status.json", sha) if sha else None
    status = json.loads(raw) if raw else {}
    state = status.get("state")
    if state == "ready":
        return f"The session is running (last step done: {status.get('lastSeq')}); it closes itself at {status.get('endsAt')} or after {status.get('config', {}).get('idleMinutes')} idle minutes."
    if state == "ended":
        return f"The session has ended ({status.get('reason')}). Start a new one."
    if state == "failed":
        return f"The session failed to start: {status.get('error')}"
    run = session_run(token, repo, sid)
    if not run:
        return "GitHub has not started a run for this session (yet). If this lasts more than a minute, check that Actions are enabled for the repo."
    if run["status"] == "completed":
        if run.get("conclusion") == "action_required":
            return f"GitHub is holding the run for approval and has not started it. Approve it here: {run['html_url']}"
        return f"The machine stopped ({run.get('conclusion')}) before the session was ready. Details: {run['html_url']}"
    if run["status"] in ("queued", "waiting", "pending", "requested"):
        return "Waiting for a machine: GitHub has queued the run and not yet given it one."
    return "A machine has been assigned and is setting up (installing the engine, starting the browser)."


def wait_for_steps(steps, asked, iphone=False, android=False):
    """How many seconds to wait for the result of these steps: at least what --timeout says, more where steps take longer."""
    slow = {"device", "theme", "contrast", "restart", "print", "download", "save", "upload", "health", "tour", "matrix"} & {c.get("action") for c in steps}
    waits = [int(c.get("wait") or 0) for c in steps if c.get("action") in ("download", "save") and str(c.get("wait") or "").isdigit()]
    if iphone:   # a step takes 2 to 5 s there, and in the first minutes single ones have taken up to 110
        return max(asked, 240 + 20 * len(steps), sum(waits) + 240)
    if android:   # a second or two for most steps; Chrome starts afresh for another screen or text size
        return max(asked, 180 + 10 * len(steps), sum(waits) + 180)
    return max(asked, 240, max(waits or [0]) + 120) if slow else asked


def wait_result(token, repo, st, seq, timeout_s=120, want_frames=False):
    out_branch = f"bs-{st['id']}-out"
    seq_dir = f"out/{seq:04d}"
    deadline = time.time() + timeout_s
    last = None
    while time.time() < deadline:
        sha = ref_sha(token, repo, out_branch)
        if sha and sha != last:
            last = sha
            raw = get_raw(token, repo, f"{seq_dir}/result.json", sha)
            if raw:
                res = json.loads(raw)
                local = os.path.join(st["out"], f"{seq:04d}")
                os.makedirs(local, exist_ok=True)
                saved = []
                wanted = res.get("files", [])
                if want_frames:
                    wanted += res.get("frameFiles", [])
                for sub in res.get("results", []):
                    k = str(sub["seq"]).split(".")[-1]
                    wanted += [f"{k}/{f}" for f in sub.get("files", [])]
                    if want_frames:
                        wanted += [f"{k}/{f}" for f in sub.get("frameFiles", [])]
                for f in wanted:
                    dest = os.path.normpath(os.path.join(local, f))
                    if not dest.startswith(os.path.normpath(local) + os.sep):
                        continue   # a file name in a result never leads outside the step's folder
                    data = get_raw(token, repo, f"{seq_dir}/{f}", sha)
                    if data is not None:
                        os.makedirs(os.path.dirname(dest), exist_ok=True)
                        open(dest, "wb").write(data)
                        saved.append(dest)
                json.dump(res, open(os.path.join(local, "result.json"), "w"), indent=2)
                return res, saved
            status = get_raw(token, repo, "status.json", sha)
            if status and json.loads(status).get("state") in ("ended", "failed"):
                s = json.loads(status)
                raise BridgeError(f"Session is {s['state']} ({s.get('reason') or s.get('error')}). Start a new one.")
        time.sleep(1.2)
    raise BridgeError(f"No result for step {seq} within {timeout_s}s. {where_is_it(token, repo, st['id'])}")


ACTIONS = {"observe", "tap", "click", "hover", "type", "fill", "press", "scroll", "livescroll", "watch", "swipe", "zoom",
           # one intent carried out at a person's pace on the machine (docs/sessions.md, "At a person's pace")
           "human",
           "inspect", "fullpage", "frames", "inject", "render", "reset", "analyze", "device", "goto", "back", "wait",
           "evaluate", "end",
           # every browser that can (Chromium family): the page as its print engine lays it out
           "print",
           # Windows + Edge sessions (docs/windows.md)
           "screen", "keys", "browserzoom", "theme", "contrast", "window", "restart",
           # signing in with values kept in repository secrets (docs/signin.md)
           "signin", "save-signin",
           # files in and out (docs/files.md)
           "download", "save", "upload",
           # a camera for pages that ask for one (docs/camera.md): what it shows, and the answer to the browser's question
           "camera",
           # conditions changed mid-session (docs/conditions-live.md)
           "network", "orientation", "colors", "colours", "motion", "scrollbars", "cpu", "textsize", "background", "foreground", "storage",
           # the on-screen keyboard at phone sizes (docs/keyboard.md)
           "keyboard",
           # one page on several devices, and what an older iPhone lacks (docs/matrix.md)
           "matrix", "compat",
           # several tabs in one session, and the page's clock (docs/tabs.md, docs/clock.md)
           "tab", "tabs", "clock",
           # the phone's own prompts (docs/prompts.md)
           "location", "notifications", "share",
           # what a finger does beyond tap and swipe (docs/gestures.md); "back" says what it did
           "longpress", "pinch", "pull", "drag", "edgeswipe",
           # real iPhone sessions (docs/iphone.md): press a button or menu entry of the phone's own
           "answer",
           # a page opened as an installed web app (docs/installed.md)
           "app",
           # page health (docs/health.md): scans the page again as it is now; switches health on if it was off
           "health",
           # the whole page, screen by screen, in one step (docs/layout.md)
           "tour"}


def remember_fields(st, res):
    """Keeps which numbered elements are password fields, so plain text for them is stopped before it is sent."""
    results = res.get("results") or [res]
    for r in results:
        if r.get("elements") is not None:
            st["passwordRefs"] = [e["ref"] for e in r["elements"] if e.get("type") == "password"]
            save_session(st)


def refuse_public_passwords(st, cmd):
    """Commands travel through a branch anyone with repo access can read. A password must never be in one."""
    for c in cmd.get("actions", [cmd]):
        typing = c.get("action") in ("type", "fill") or (c.get("action") == "human" and c.get("do") == "type")
        if typing and "secret" not in c and c.get("ref") in (st.get("passwordRefs") or []):
            raise BridgeError(f"Element {c['ref']} is a password field. Nothing was sent: session commands and results are public, so a "
                              "password can't be typed as plain text. Add a line NAME=the-password to the repository secret BRIDGE_SECRETS "
                              f"and use: session do type {c['ref']} secret:<NAME>   (docs/windows.md, \"Signing in\")")
WATCH_TRIGGERS = {"hover", "tap", "click", "press", "focus", "swipe", "scroll"}


def parse_action(tokens, args):
    """Shorthand: 'tap 7', 'swipe left', 'scroll 600', 'type 4 hello', 'goto https://...'."""
    if args.json:
        return json.loads(args.json)
    if not tokens:
        raise BridgeError("Give an action, e.g. observe | tap 3 | swipe up | scroll 600 | zoom 5 | goto URL")
    a, rest = tokens[0], tokens[1:]
    cmd = {"action": a}
    # tap 5 until "Added" | tap 5 until gone "Loading" [within=20]: wait for what the step should lead to, not a
    # fixed time. Where a step's own words are free text (type, fill, human), write until="Added" instead.
    if "until" in rest and a not in UNTIL_AS_OPTION:
        at = len(rest) - 1 - rest[::-1].index("until")
        words = [t for t in rest[at + 1:] if not re.fullmatch(r"[a-z_]+=.*", t)]
        gone = len(words) > 1 and words[0] == "gone"
        if gone:
            words = words[1:]
        if not words:
            raise BridgeError('until needs the words to wait for: tap 5 until "Added" (or: until gone "Loading").')
        text = " ".join(words)
        if len(text) > 1 and text[0] == text[-1] and text[0] in "\"'":
            text = text[1:-1]   # quotes that came through inside a quoted step: 'tap 5 until "Added"'
        cmd["until"] = {"gone": text} if gone else text
        for t in rest[at + 1:]:   # options written after the words (within=20) stay options, not part of a target
            if re.fullmatch(r"[a-z_]+=.*", t):
                k, v = t.split("=", 1)
                cmd[k] = int(v) if v.lstrip("-").isdigit() else v
        rest = rest[:at]

    def target(tok):
        return {"ref": int(tok)} if tok.isdigit() else {"text": tok}
    if a == "zoom" and len(rest) == 4 and all(re.fullmatch(r"\d+(\.\d+)?", t) for t in rest):
        # zoom X Y W H: a part of the window, in page pixels (as the layout check gives them), at full pixel density
        x, y, w, h = (float(t) for t in rest)
        if w < 1 or h < 1:
            raise BridgeError("zoom X Y W H needs a width and height of at least 1.")
        cmd["clip"] = {"x": x, "y": y, "width": w, "height": h}
    elif a in ("click", "tap", "hover", "zoom", "inspect") and rest:
        cmd.update(target(" ".join(rest) if not rest[0].isdigit() else rest[0]))
    elif a in ("type", "fill"):
        if len(rest) < 2:
            raise BridgeError("type needs a target and text: type 4 hello@example.org")
        cmd.update(target(rest[0]))
        if len(rest) == 2 and re.fullmatch(r"secret:[A-Za-z0-9_]+", rest[1]):
            cmd["secret"] = rest[1].split(":", 1)[1].upper()   # the value lives in a repository secret, never here
        else:
            cmd["value"] = " ".join(rest[1:])
        cmd["submit"] = bool(args.submit)
    elif a == "human":
        # At a person's pace, carried out on the machine: human click 7 | human hover 3 | human type 4 hello |
        # human drag 5 to 9 | human scroll 1200 | human scroll to 7 (an element) | human scroll top
        verbs = ("move", "click", "tap", "hover", "type", "drag", "scroll")
        if not rest or rest[0] not in verbs:
            raise BridgeError(f"human needs one of: {', '.join(verbs)} (e.g. human hover 3, human type 4 hello, human drag 5 to 9)")
        cmd["do"] = rest[0]
        words = [t for t in rest[1:] if "=" not in t or t.startswith("http")]

        def spot(toks):
            return target(toks[0]) if toks[0].isdigit() else target(" ".join(toks))
        if cmd["do"] in ("move", "click", "tap", "hover"):
            if not words:
                raise BridgeError(f"human {cmd['do']} needs a target: an element number from observe, or its text")
            cmd.update(spot(words))
        elif cmd["do"] == "type":
            if len(rest) < 3:
                raise BridgeError("human type needs a target and text: human type 4 hello@example.org")
            cmd.update(target(rest[1]))
            if len(rest) == 3 and re.fullmatch(r"secret:[A-Za-z0-9_]+", rest[2]):
                cmd["secret"] = rest[2].split(":", 1)[1].upper()
            else:
                cmd["value"] = " ".join(rest[2:])     # the text as written, "=" and all
            cmd["submit"] = bool(args.submit)
            rest = rest[:1] if "value" in cmd else rest
        elif cmd["do"] == "drag":
            if "to" not in words or words.index("to") in (0, len(words) - 1):
                raise BridgeError("human drag needs what and where: human drag 5 to 9")
            cut = words.index("to")
            cmd["from"], cmd["to"] = spot(words[:cut]), spot(words[cut + 1:])
        elif words:   # scroll
            if words[0] == "to" and len(words) > 1 and words[1] not in ("top", "bottom"):
                cmd.update(spot(words[1:]))               # to an element: it ends up in the middle of the window
            elif words[-1] in ("top", "bottom"):
                cmd["to"] = words[-1]
            elif words[0].lstrip("-").isdigit():
                cmd["dy"] = int(words[0])
            else:
                raise BridgeError("human scroll takes a distance (human scroll 1200), an element (human scroll to 7), or top | bottom")
    elif a == "scroll" and rest:
        if rest[0] == "to" and len(rest) > 1:      # scroll to 1316 | scroll to top
            cmd["to"] = int(rest[1]) if rest[1].isdigit() else rest[1]
        elif rest[0] in ("top", "bottom"):
            cmd["to"] = rest[0]
        elif rest[0].lstrip("-").isdigit():         # scroll 600 = scroll BY 600px (wheel)
            cmd["dy"] = int(rest[0])
        else:
            cmd.update(target(" ".join(rest)))
    elif a == "swipe":
        cmd["direction"] = rest[0] if rest else "up"
        if len(rest) > 1:
            cmd.update(target(rest[1]))
    elif a == "evaluate":
        if not rest:
            raise BridgeError('evaluate needs a script whose value comes back: evaluate "document.title"')
        cmd["script"] = " ".join(rest)
    elif a == "goto" and rest:
        cmd["url"] = rest[0]
    elif a == "download" and rest:
        # download 7 | download "Export" | download https://... : click and wait for the file, or fetch the address
        words = [t for t in rest if "=" not in t or t.startswith("http")]
        if words and re.match(r"https?://", words[0]):
            cmd["url"] = words[0]
        elif words:
            cmd.update(target(words[0] if words[0].isdigit() else " ".join(words)))
    elif a == "upload":
        # upload [target] FILE [FILE...] [drop=1]: the files are on this side (or web addresses); they are sent with the step
        files, where = [], []
        for tok in rest:
            if re.match(r"https?://", tok) or os.path.isfile(tok):
                files.append(tok)
            elif "=" in tok:
                continue
            elif files:
                raise BridgeError(f"upload: '{tok}' is not a file here. The target comes first, then the files: upload 7 report.pdf")
            else:
                where.append(tok)
        if not files:
            raise BridgeError("upload needs a file: upload [target] FILE [FILE...]. The target is an element number, its text, or selector=...; "
                              "leave it out when the page has one file field or has just opened a file chooser.")
        if where:
            cmd.update(target(where[0] if where[0].isdigit() else " ".join(where)))
        cmd["files"] = files
        rest = [t for t in rest if t not in files]
    elif a in ("background", "foreground", "storage"):
        # Life interrupting (docs/conditions-live.md): background [SECONDS], foreground, storage clear|full|normal
        words = [t for t in rest if "=" not in t]
        if a == "storage":
            if len(words) != 1 or words[0].lower() not in ("clear", "full", "normal"):
                raise BridgeError("storage takes one of: clear (the browser removes the site's data, then the page is opened again), full, normal.")
            cmd["value"] = words[0].lower()
        elif a == "background":
            if len(words) > 1 or (words and not re.fullmatch(r"\d+(\.\d+)?", words[0])):
                raise BridgeError("background takes how many seconds the app stays away (up to 60), or nothing (until 'foreground').")
            if words:
                cmd["value"] = float(words[0]) if "." in words[0] else int(words[0])
        elif words:
            raise BridgeError("foreground takes no words.")
        rest = [t for t in rest if "=" in t]
    elif a == "app":
        # app: the installed web app as it runs. app update: look for a new version. app relaunch: close and reopen.
        words = [t for t in rest if "=" not in t]
        if len(words) > 1 or (words and words[0].lower() not in ("update", "relaunch")):
            raise BridgeError("app takes 'update' (look for a new version now), 'relaunch' (close the app and open it again) or nothing (say how it runs).")
        if words:
            cmd["value"] = words[0].lower()
        rest = [t for t in rest if "=" in t]
    elif a in ("tab", "tabs"):
        # tabs | tab 2 | tab new [ADDRESS] | tab close [N]: several tabs in one session (docs/tabs.md)
        words = [t for t in rest if not re.fullmatch(r"[a-z_]+=.*", t)]
        rest = [t for t in rest if re.fullmatch(r"[a-z_]+=.*", t)]
        cmd["action"] = "tab"
        if a == "tabs" and words:
            raise BridgeError("tabs lists the open tabs and takes nothing; 'tab 2' looks at tab 2.")
        if words:
            w = words[0].lower()
            if w == "new" and len(words) <= 2:
                cmd["value"] = "new"
                if len(words) == 2:
                    cmd["url"] = words[1]
            elif w == "close" and (len(words) == 1 or (len(words) == 2 and words[1].isdigit())):
                cmd["value"] = "close"
                if len(words) == 2:
                    cmd["tab"] = int(words[1])
            elif w.isdigit() and len(words) == 1:
                cmd["value"] = w
            else:
                raise BridgeError("tab takes a number (tab 2), 'new' with or without an address, or 'close' with or without a number; 'tabs' lists them.")
    elif a == "clock":
        # clock | clock set TIME | clock forward 2h | clock sleep 8h | clock midnight | clock zone Europe/Berlin | clock real (docs/clock.md)
        words = [t for t in rest if not re.fullmatch(r"[a-z_]+=.*", t)]
        rest = [t for t in rest if re.fullmatch(r"[a-z_]+=.*", t)]
        if words and words[0] == "until":
            rest, words = words + rest, []
        elif "until" in words:
            i = words.index("until")
            rest, words = words[i:] + rest, words[:i]
        if words:
            w = words[0].lower()
            if w.startswith("+") and len(words) == 1:
                w, words = "forward", ["forward", w[1:]]
            takes = {"set": 1, "forward": 1, "sleep": 1, "zone": 1, "midnight": 0, "real": 0}
            if w not in takes or (takes[w] == 0 and len(words) != 1) or (takes[w] == 1 and len(words) < 2):
                raise BridgeError("clock takes: set TIME (23:59, 2026-12-31, 2026-12-31T23:59), forward SPAN (90s, 15m, 2h, 3d), "
                                  "sleep SPAN, midnight, zone ZONE (Europe/Berlin), real; or nothing (what time the page thinks it is).")
            cmd["value"] = w
            if takes[w]:
                cmd["to"] = (" " if w == "set" else "").join(words[1:])
    elif a == "matrix":
        # matrix | matrix "iPhone 8" "Galaxy S24" tablet [ios=16]: this page on several devices, side by side (docs/matrix.md)
        names = [t for t in rest if not re.fullmatch(r"[a-z_]+=.*", t)]
        if len(names) > 8:
            raise BridgeError("matrix takes at most 8 devices.")
        if names:
            cmd["devices"] = names
        rest = [t for t in rest if re.fullmatch(r"[a-z_]+=.*", t)]
    elif a == "compat":
        # compat | compat ios=16: what this page uses that Safari on an older iPhone lacks (docs/matrix.md)
        words = [t for t in rest if not re.fullmatch(r"[a-z_]+=.*", t)]
        if words:
            raise BridgeError("compat takes the iOS version as ios=16 (15 unless given).")
    elif a in ("location", "notifications", "share"):
        # The phone's own prompts (docs/prompts.md): location allow|deny|ask | location 48.8584,2.2945 [accuracy=50]
        # notifications allow|deny|ask | share done|cancel. With nothing: what is open and what the page may do.
        words = [t for t in rest if not re.fullmatch(r"[a-z_]+=.*", t)]
        takes = {"location": "allow, deny, ask, or a place as LAT,LON (location 48.8584,2.2945)", "notifications": "allow, deny or ask",
                 "share": "done (the person shares it) or cancel (they close the sheet)"}[a]
        value = "".join(words).lower() if a == "location" else " ".join(words).lower()
        ok = {"location": ("allow", "deny", "ask"), "notifications": ("allow", "deny", "ask"), "share": ("done", "cancel")}[a]
        if words and value not in ok and not (a == "location" and re.fullmatch(r"-?\d+(\.\d+)?,-?\d+(\.\d+)?", value)):
            raise BridgeError(f"{a} takes: {takes} (not '{' '.join(words)}').")
        if words:
            cmd["value"] = value
        rest = [t for t in rest if re.fullmatch(r"[a-z_]+=.*", t)]
    elif a in GESTURES:
        # What a finger does beyond tap and swipe, and what back does (docs/gestures.md):
        #   longpress 5 | longpress "Some words" [hold=900]      pinch out|in|reset [TARGET] [factor=3]
        #   pull                                                 drag 5 to 9 | drag 100,200 to 100,500 [hold=500]
        #   back                                                 edgeswipe
        words = [t for t in rest if not re.fullmatch(r"[a-z_]+=.*", t)]

        def place(tok, what):
            m = re.fullmatch(r"(\d+(?:\.\d+)?),(\d+(?:\.\d+)?)", tok)
            if m:
                return {"x": float(m.group(1)), "y": float(m.group(2))}
            if not tok:
                raise BridgeError(f"{a} needs {what}: an element number from observe, text in quotes, or x,y.")
            return target(tok)
        if a == "longpress":
            cmd.update(place(" ".join(words), "what to press"))
        elif a == "pinch":
            if not words or words[0].lower() not in ("out", "in", "reset"):
                raise BridgeError("pinch takes: out (fingers apart, to enlarge), in (fingers together), or reset; then, if wanted, where: pinch out 5")
            cmd["direction"] = words[0].lower()
            if len(words) > 1:
                cmd.update(place(" ".join(words[1:]), "where"))
        elif a == "drag":
            if "to" not in words or words.index("to") in (0, len(words) - 1):
                raise BridgeError('drag needs where the finger goes down and where it lifts: drag 5 to 9, drag "Item A" to "Item C", drag 100,200 to 100,500')
            at = words.index("to")
            cmd["from"], cmd["to"] = place(" ".join(words[:at]), "a start"), place(" ".join(words[at + 1:]), "an end")
        elif words:
            raise BridgeError(f"{a} takes no words.")
        rest = [t for t in rest if re.fullmatch(r"[a-z_]+=.*", t)]
    elif a == "answer":
        # answer "Allow": the phone's own question, a message of the page, or an entry of one of iOS's menus
        words = [t for t in rest if not re.match(r"(waitMs|within)=", t)]
        if not words:
            raise BridgeError('answer needs the words on the button or menu entry to press: answer "Allow"')
        cmd["text"] = " ".join(words)
        rest = [t for t in rest if t not in words]
    elif a == "keyboard":
        # keyboard: which on-screen keyboard is up. keyboard hide: the person closes it (docs/keyboard.md).
        words = [t for t in rest if "=" not in t]
        if len(words) > 1 or (words and words[0].lower() != "hide"):
            raise BridgeError("keyboard takes 'hide' (the person closes the on-screen keyboard) or nothing (say which keyboard is up).")
        if words:
            cmd["value"] = "hide"
        rest = [t for t in rest if "=" in t]
    elif a in LIVE_CONDITIONS:
        # network offline | orientation landscape | colors dark | motion reduced | cpu 4 (docs/conditions-live.md)
        words = [t for t in rest if "=" not in t]
        if len(words) != 1:
            raise BridgeError(f"{a} takes one word: {a} {' | '.join(LIVE_CONDITIONS[a])}.")
        cmd["value"] = words[0].lower()
        if a not in ("cpu", "textsize") and cmd["value"] not in LIVE_CONDITIONS[a]:
            raise BridgeError(f"{a} takes one of: {', '.join(LIVE_CONDITIONS[a])} (not '{words[0]}').")
        if a == "colours":
            cmd["action"] = "colors"
        rest = [t for t in rest if "=" in t]
    elif a == "camera":
        cmd.update(camera_words(rest))
        rest = [t for t in rest if re.match(r"(waitMs|within|until|until_gone)=", t)]
    elif a == "press" and rest:
        cmd["key"] = rest[0]
    elif a == "device" and rest:
        cmd["name"] = " ".join(rest)
    elif a in ("theme", "contrast") and rest:
        cmd["name"] = rest[0]
    elif a == "keys" and rest:
        cmd["keys"] = "+".join(t for t in rest if "=" not in t)
    elif a == "browserzoom" and rest:
        cmd["percent"] = int(rest[0].rstrip("%"))
    elif a == "window" and rest:
        cmd["size"] = rest[0]
    elif a in ("signin", "save-signin"):
        for tok in rest:
            if tok in ("submit=0", "nosubmit"):
                cmd["submit"] = 0
            elif re.fullmatch(r"[A-Za-z0-9_]{1,50}", tok):
                cmd["name"] = tok.upper()     # only ever a name: the values live in the repository secret BRIDGE_SECRETS
            else:
                raise BridgeError(f"{a} takes a name (letters, numbers, underscores), e.g. '{a} SHOP'. Never a password.")
        if a == "signin" and "name" not in cmd:
            raise BridgeError("signin needs a name: 'signin SHOP' types the secrets SHOP_USER and SHOP_PASS (docs/signin.md).")
    elif a == "restart":
        for tok in rest:
            if tok in ("here", "new"):
                cmd[tok] = 1
    elif a == "frames" and rest:
        cmd["count"] = int(rest[0])
    elif a == "wait" and rest:
        cmd["ms"] = int(rest[0])
    elif a == "livescroll":
        for i, tok in enumerate(rest):
            if "=" in tok:
                continue
            if tok == "to" and i + 1 < len(rest):
                cmd["to"] = int(rest[i + 1]) if rest[i + 1].isdigit() else rest[i + 1]
            elif tok in ("top", "bottom"):
                cmd["to"] = tok
            elif tok.isdigit() and "to" not in cmd and (i == 0 or rest[i - 1] != "to"):
                cmd["distance"] = int(tok)
    elif a == "analyze":
        cmd["what"] = rest[0].split(",") if rest else ["meta", "styles", "images"]
    elif a == "watch":
        # watch [load] [3s|800ms|3] [ACTION ARGS] [key=value...], e.g. watch load 4s, watch hover 7, watch tap "Menu" 2s
        trig = []
        for tok in rest:
            if "=" in tok and not tok.startswith("http"):
                continue  # options (fresh=1 slowmo=0.25 reduced=1 network=4g cpu=4 max=16 crop=0), read below
            unit = re.fullmatch(r"(\d+(?:\.\d+)?)(ms|s)", tok)
            if unit:
                cmd["ms"] = int(float(unit.group(1)) * (1 if unit.group(2) == "ms" else 1000))
            elif not trig and tok == "load":
                cmd["fresh"] = 1
            elif not trig and re.fullmatch(r"\d+(?:\.\d+)?", tok):
                cmd["ms"] = int(float(tok) * 1000)  # a bare number before any action: seconds
            else:
                trig.append(tok)
        if trig:
            if trig[0] not in WATCH_TRIGGERS:
                raise BridgeError(f"watch can record one of: {', '.join(sorted(WATCH_TRIGGERS))} (e.g. watch hover 7); got '{trig[0]}'")
            cmd["after"] = parse_action(trig, argparse.Namespace(json=None, submit=args.submit, css_file=None, css=None, html_file=None, no_shot=False))
    for tok in rest:  # key=value extras, e.g. livescroll bottom speed=1500 mode=wheel
        if "=" in tok and not tok.startswith("http"):
            k, v = tok.split("=", 1)
            cmd[k] = int(v) if v.lstrip("-").isdigit() else v
    if a == "inject" and args.css_file:
        cmd["css"] = open(args.css_file).read()
    if a == "inject" and args.css:
        cmd["css"] = args.css
    if a == "render" and args.html_file:
        cmd["html"] = open(args.html_file).read()
    if args.no_shot:
        cmd["shot"] = False
    return cmd


UPLOAD_MAX_BYTES = 25 * 1024 * 1024


# What a finger does beyond tap and swipe, and what back does (docs/gestures.md)
GESTURES = ("longpress", "pinch", "pull", "drag", "edgeswipe")


# Conditions that can be changed at any point of a session, and what each takes (docs/conditions-live.md).
LIVE_CONDITIONS = {
    "network": ("offline", "slow", "3g", "4g", "online"),
    "orientation": ("portrait", "landscape"),
    "colors": ("dark", "light"),
    "colours": ("dark", "light"),
    "motion": ("reduced", "normal"),
    "scrollbars": ("always", "automatic"),   # Mac sessions (docs/mac.md)
    "cpu": ("2 to 20 (times slower)", "normal"),
    "textsize": ("50 to 300 (percent)", "larger", "largest", "normal"),
}
CAMERA_LOOKS = ("blurred", "dim", "glare", "tilted", "curved", "damaged", "moving", "far")
CAMERA_ANSWERS = ("allow", "deny", "ask", "none", "busy")


def camera_words(words):
    """`camera ...` in words (the step, and session start --camera), as what is sent: files, barcode, look, answer.

    camera code.png | camera face.jpg blurred | camera barcode 4006381333931 tilted | camera a.png b.png
    camera deny | camera ask | camera allow | camera none | camera busy | camera plain | camera dim=0.85"""
    out, look, files, codes, plain = {}, {}, [], [], False
    words = list(words)
    i = 0
    while i < len(words):
        tok = words[i]
        i += 1
        name, _, val = tok.partition("=")
        if name in ("waitMs", "within", "until", "until_gone"):
            continue
        if tok in CAMERA_ANSWERS:
            out["answer"] = tok
        elif tok == "plain":
            plain = True
        elif name in CAMERA_LOOKS:
            try:
                look[name] = float(val) if val else True
            except ValueError:
                raise BridgeError(f"camera: {name}= takes a number (how much), e.g. {name}=2; leave it out for the usual amount.")
        elif tok == "barcode":
            while i < len(words) and re.fullmatch(r"[\d-]{7,17}", words[i]):
                codes.append(words[i].replace("-", ""))
                i += 1
            if not codes:
                raise BridgeError("camera barcode needs the digits: camera barcode 4006381333931 (EAN-13, UPC-A or EAN-8).")
        elif re.match(r"https?://", tok) or os.path.isfile(tok) or re.match(r"(files|up/\d+)/", tok):
            files.append(tok)
        else:
            raise BridgeError(f"camera: '{tok}' is not a file here, nor one of: barcode DIGITS, {', '.join(CAMERA_ANSWERS)}, "
                              f"{', '.join(CAMERA_LOOKS)}, plain.")
    if files and codes:
        raise BridgeError("camera: either files to show or a barcode to make, not both in one step.")
    if len(files) > 2 or len(codes) > 2:
        raise BridgeError("camera: at most two things in view at once.")
    if files:
        out["files"] = files
    if codes:
        out["barcode"] = codes if len(codes) > 1 else codes[0]
    if look or plain:
        out["look"] = look
    return out


def take_uploads(cmd, seq):
    """The files of this command's "upload" steps that are on this side: {name they are sent under: bytes}.

    In the command each is replaced by that name (up/<step>/<file name>), so the machine never sees a path of
    this computer, and can't be given one of its own."""
    send = {}
    for c in cmd.get("actions", [cmd]):
        if c.get("action") not in ("upload", "camera") or (c.get("action") == "camera" and not c.get("files")):
            continue
        what = c["action"]
        given = c.pop("file", None)
        files = c.get("files") or ([given] if given else [])
        files = [files] if isinstance(files, str) else list(files)
        for i, f in enumerate(files):
            f = str(f)
            if re.match(r"https?://", f) or (re.match(r"(files|up/\d+)/", f) and not os.path.isfile(f)):
                continue   # a web address, or a file already sent with the session
            if not os.path.isfile(f):
                raise BridgeError(f"{what}: no file '{f}' here. Nothing was sent.")
            name = re.sub(r"[^A-Za-z0-9 ._()-]", "_", os.path.basename(f))
            if not name.strip(". "):
                raise BridgeError(f"{what}: '{f}' is not a usable file name. Nothing was sent.")
            sent, k = f"up/{seq}/{name}", 1
            while sent in send:
                k += 1
                sent = f"up/{seq}/{k}_{name}"[:140]
            send[sent] = open(f, "rb").read()
            files[i] = sent
        c["files"] = files
    if sum(len(d) for d in send.values()) > UPLOAD_MAX_BYTES:
        raise BridgeError(f"The files to send are larger than {UPLOAD_MAX_BYTES // (1024 * 1024)} MB together. Nothing was sent.")
    return send


def split_step(step):
    """The words of one step written as one string: 'tap "Add to basket" until "Added"'.

    Words in double quotes stay together and lose the quotes, as a shell would have done had the step been
    written without the outer quotes. Only a quote that opens a word counts (until="Added" and
    selector=a[href="x"] stay as written), and steps whose words are text to type are left alone, so that
    'type 3 He said "yes"' types the quotes.
    """
    words = step.split()
    if not words or words[0] in UNTIL_AS_OPTION or '"' not in step:
        return words
    out, i = [], 0
    while i < len(words):
        w = words[i]
        if w.startswith('"'):
            for j in range(i, len(words)):
                if words[j].endswith('"') and (j > i or len(w) > 1):
                    out.append(" ".join(words[i:j + 1])[1:-1])
                    i = j + 1
                    break
            else:   # a quote that never closes: leave the words as they are
                out.append(w)
                i += 1
        else:
            out.append(w)
            i += 1
    return out


def build_command(tokens, args):
    """One action, or a batch: `do tap 4 ; swipe left` or `do "tap 4" "swipe left"`.

    Quoted groups make a batch only when every group starts with an action name, so a quoted text target
    (`do tap "Donate now"`, `do watch tap "Open menu"`) stays one action.
    """
    quoted_batch = len(tokens) > 1 and any(" " in t for t in tokens) and all(t.split()[:1] and t.split()[0] in ACTIONS for t in tokens)
    if not args.json and (";" in tokens or quoted_batch):
        groups, cur = [], []
        if ";" in tokens:  # do tap 4 ; swipe left
            for t in tokens + [";"]:
                if t == ";":
                    if cur:
                        groups.append(cur)
                    cur = []
                else:
                    cur.extend(split_step(t) if " " in t else [t])  # allow "scroll 600" ; inject ... mixed styles
        else:              # do "tap 4" "swipe left"
            groups = [split_step(t) if " " in t else [t] for t in tokens]
        return {"action": "batch", "actions": [parse_action(g, args) for g in groups]}
    if not args.json and len(tokens) == 1 and " " in tokens[0] and tokens[0].split()[0] in ACTIONS:
        tokens = split_step(tokens[0])   # one step written as one quoted string: do 'tap 5 until "Added"'
    cmd = parse_action(tokens, args)
    if isinstance(cmd.get("actions"), list):  # a batch given via --json
        cmd.setdefault("action", "batch")
    if "action" not in cmd:
        raise BridgeError('Each command needs "action" (or "actions": [...] for a batch).')
    return cmd


def cmd_session(token, repo, args):
    if args.session_cmd == "warm":
        # Start a machine before it is needed. It waits at the relay until "session start --private" claims it.
        relay = load_relay(args)
        if not relay:
            raise BridgeError("Warm machines wait at the private relay: set one up first (docs/relay.md).")
        probe = RelayLink(relay, "probe")
        probe.retrying(probe.health, tries=2)
        windows = args.os == "windows"
        public = {"channel": "relay", "warm": True, "warmMinutes": max(1, min(args.minutes, 20)), "browser": (args.browser or "edge") if windows else (args.browser or "chromium")}
        if windows:
            public["os"] = "windows"
            if public["browser"] not in WINDOWS_BROWSERS:
                raise BridgeError("On Windows --browser is edge or firefox.")
            if args.windows == "10":
                public["windows"] = "10"
        mac = args.os == "mac"
        if mac:
            public.update({"os": "mac", "browser": "safari", **({"mac": args.mac} if args.mac else {})})
        iphone = args.os == "ios"
        if iphone:
            public.update({"os": "ios", "browser": "safari", **({"ios": ios_version(args.ios)} if args.ios else {})})
        android = args.os == "android"
        if android:
            public.update({"os": "android", "browser": "chrome"})
        kind = "Windows machine" if windows else "Mac" if mac else "Mac with an iPhone" if iphone else "machine with an Android phone" if android else "Linux machine"
        ref = args.ref or default_branch(token, repo)
        wid = "w" + os.urandom(8).hex()
        request(token, "POST", f"/repos/{repo}/actions/workflows/{SESSION_WORKFLOW}/dispatches",
                body={"ref": ref, "inputs": {"id": wid, "config": json.dumps(public)}})
        print(f"warming a {kind} ({public['browser']}); it is usually waiting within {'seven minutes' if iphone else 'three minutes' if android else 'a minute'} and stops by itself "
              f"after {public['warmMinutes']} minutes if no session claims it. Its public name is {wid}; nothing about a session is in it.\n"
              f"Then: session start --private{' --os ' + args.os if args.os != 'linux' else ''}{' --browser firefox' if windows and args.browser == 'firefox' else ''}{' --mac ' + args.mac if mac and args.mac else ''}{' --ios ' + args.ios if iphone and args.ios else ''} --url ...")
        return
    if args.session_cmd == "start":
        if args.address:   # "session start URL" and "session start --url URL" are the same
            if args.url:
                raise BridgeError("Give the address once: either first, or with --url.")
            args.url = args.address
        brief = load_brief(args)  # decide before creating anything
        sid = args.id or default_name("s", "%m%d%H%M%S")
        # Which way the session travels: the private relay when one is set up and answers, else the public git channel.
        want = "relay" if args.private else args.channel
        relay = load_relay(args) if want != "git" else None
        private, fallback = False, None
        # --private with no relay key here (an AI chat must not hold one): a key for this session alone is agreed
        # with the machine, which holds the relay key as a repository secret (docs/relay.md, "A key per session").
        keyed = want == "relay" and not relay
        if want == "auto" and not relay:
            print("NOTE: no relay key is set here, so this session uses the PUBLIC git channel. With --private it is private "
                  "and faster: a key for the one session is agreed with the machine (docs/relay.md).")
        if keyed:
            private = True
        elif relay:
            try:
                probe = RelayLink(relay, "probe")
                probe.retrying(probe.health, tries=2)
                private = True
            except RelayError as e:
                if want == "relay":
                    raise BridgeError(f"{e} Nothing was started (--private never uses the public channel).")
                fallback = str(e)
                print(f"NOTE: {e}\n      This session uses the PUBLIC git channel instead: its address, commands and results will be readable "
                      "in the repository.\n      Use --private to refuse that, or stop now with: session end --cleanup")
        if private:
            # Nothing public may say what the session is for, so the public id is random; a name given with --id stays here.
            own_name, sid = args.id, "p" + os.urandom(8).hex()
        if not re.match(r"^[A-Za-z0-9._-]{1,60}$", sid):
            raise BridgeError("Session id may only contain letters, numbers, dot, dash, underscore.")
        windows = args.os == "windows"
        iphone = args.os == "ios"
        if args.ios and not iphone:
            raise BridgeError("--ios chooses the iPhone's iOS: add --os ios.")
        if iphone:
            # Real iPhone Safari (docs/iphone.md). What it does not offer is said before a machine is started.
            not_yet = [n for n, v in (("--camera", args.camera), ("--installed", args.installed), ("--health", args.health), ("--signin", args.signin),
                                      ("--clock", args.clock), ("--timezone", args.timezone), ("--location", args.location),
                                      ("--notifications", args.notifications)) if v]
            if not_yet:
                raise BridgeError(f"{', '.join(not_yet)}: not offered in iPhone sessions (docs/iphone.md says why, and which mode has it).")
            if args.browser:
                raise BridgeError("An iPhone session runs Safari; leave --browser out.")
            if args.timeout == 300:
                args.timeout = 720   # a Mac is slower to come, and its phone to switch on
        mac = args.os == "mac"
        if args.mac and not mac:
            raise BridgeError("--mac chooses the Mac's macOS: add --os mac.")
        if mac:
            # Real Safari on a Mac (docs/mac.md). What it does not offer is said before a machine is started.
            not_yet = [n for n, v in (("--camera", args.camera), ("--installed", args.installed), ("--health", args.health), ("--signin", args.signin),
                                      ("--clock", args.clock), ("--timezone", args.timezone), ("--location", args.location),
                                      ("--notifications", args.notifications)) if v]
            if not_yet:
                raise BridgeError(f"{', '.join(not_yet)}: not offered in Mac sessions (docs/mac.md says why, and which mode has it).")
            if args.browser not in (None, "safari"):
                raise BridgeError("A Mac session runs Safari; leave --browser out.")
            mac_device(args.device)
        android = args.os == "android"
        if android:
            # Chrome on a real Android (docs/android.md). What it does not offer is said before a machine is started.
            not_yet = [n for n, v in (("--installed", args.installed), ("--signin", args.signin), ("--clock", args.clock),
                                      ("--timezone", args.timezone), ("--notifications", args.notifications)) if v]
            if not_yet:
                raise BridgeError(f"{', '.join(not_yet)}: not offered in Android sessions (docs/android.md says why, and which mode has it).")
            if args.browser not in (None, "chrome"):
                raise BridgeError("An Android session runs Chrome; leave --browser out.")
            args.device = android_device(args.device)
            if args.location and not re.fullmatch(r"-?\d+(\.\d+)?,-?\d+(\.\d+)?", "".join(args.location)):
                raise BridgeError("On Android --location takes a place, LAT,LON. Whether the page may know it, the phone asks by itself: answer \"While using the app\".")
            if args.timeout == 300:
                args.timeout = 480   # the phone is downloaded and switched on first
        files = args.file or []
        if not windows and (files or args.screen or args.scale or args.contrast or (args.dark and not mac) or args.zoom or args.browser == "edge"):
            raise BridgeError("--file, --screen, --scale, --contrast, --dark, --zoom and Edge belong to Windows sessions: add --os windows.")
        if not args.url and not files:
            raise BridgeError("Give --url URL" + (" or --file PATH" if windows else "") + ".")
        if windows:
            if args.browser not in (None, *WINDOWS_BROWSERS):
                raise BridgeError("A Windows session runs Microsoft Edge, or Firefox with --browser firefox.")
            windows_device(args.device)
            if args.contrast and args.dark:
                raise BridgeError("Choose --contrast or --dark, not both (a contrast theme replaces light/dark).")
            for f in files:
                if not re.match(r"https?://", f) and not os.path.isfile(f):
                    raise BridgeError(f"--file {f}: no such file.")
        browser = (args.browser or "edge") if windows else "safari" if iphone or mac else "chrome" if android else (args.browser or "chromium")
        if iphone and args.device == "desktop":
            args.device = "iphone"
        where_on = " on Windows" if windows else f" on a Mac{' with macOS ' + args.mac if args.mac else ''}" if mac else f", {'iOS ' + args.ios if args.ios else 'the newest iOS'}, on a Mac" if iphone else ", on an Android phone" if android else ""
        ref = args.ref or default_branch(token, repo)
        base = ref_sha(token, repo, ref)
        cmd_branch = f"bs-{sid}-cmd"
        st = {"id": sid, "repo": repo, "seq": 0, **({"os": args.os} if iphone or android or mac else {}), "out": os.path.join(args.out, sid), "startedAt": time.time(), "ref": ref,
              "brief": "attached" if brief else f"none ({args.no_brief})"}
        channel = None if private else CommandBranch(token, repo, sid, st)
        send = {"brief.md": brief.encode()} if brief else {}
        config = {"url": args.url, "device": args.device, "browser": browser, "detail": session_detail(args.detail),
                  "maxMinutes": args.minutes, "idleMinutes": args.idle, "prescroll": not args.no_prescroll}
        if args.health:
            config["health"] = True   # page health with every result (docs/health.md)
        if args.clock:
            config["clock"] = " ".join(args.clock)   # the page's clock, from before the first page loads (docs/clock.md)
        if args.timezone:
            if not re.fullmatch(r"[A-Za-z_]+(/[A-Za-z0-9_+-]+){0,2}", args.timezone):
                raise BridgeError("--timezone takes a time zone by its name, e.g. Europe/Berlin, America/New_York, Asia/Tokyo, UTC.")
            if args.installed:
                raise BridgeError("--timezone and --clock cannot be combined with --installed yet.")
            config["timezone"] = args.timezone
        if args.clock and args.installed:
            raise BridgeError("--timezone and --clock cannot be combined with --installed yet.")
        if args.no_layout:
            config["layout"] = False  # no layout check with each picture (docs/layout.md)
        if args.installed:
            config["installed"] = True  # the page as an installed web app (docs/installed.md)
        if args.no_keyboard:
            config["keyboard"] = False  # no stand-in for the on-screen keyboard (docs/keyboard.md)
        # The phone's own prompts (docs/prompts.md): where the phone is, and the answers given before the page asks.
        if args.location:
            place = "".join(args.location).lower()
            if place not in ("allow", "deny") and not re.fullmatch(r"-?\d+(\.\d+)?,-?\d+(\.\d+)?", place):
                raise BridgeError("--location takes a place as LAT,LON (--location 48.8584,2.2945), or allow or deny.")
            config["location"] = place
        if args.notifications:
            config["notifications"] = args.notifications
        if args.no_prompts:
            if args.location or args.notifications:
                raise BridgeError("--no-prompts switches off what --location and --notifications set: use one or the other.")
            config["prompts"] = False
        if args.no_between:
            config["between"] = False  # do not watch for what comes and goes between steps (docs/between.md)
        if args.camera:
            # A camera for pages that ask for one (docs/camera.md). Its files travel with the session, like --file.
            cam = camera_words(args.camera)
            for i, f in enumerate(cam.get("files") or []):
                if re.match(r"https?://", f):
                    continue
                name = re.sub(r"[^A-Za-z0-9 ._()-]", "_", os.path.basename(f))
                if not os.path.isfile(f) or not name.strip(". "):
                    raise BridgeError(f"--camera {f}: no such file.")
                send[f"files/{name}"] = open(f, "rb").read()
                cam["files"][i] = f"files/{name}"
                print(f"sent {name} to the session through the private relay" if private else
                      f"sent {name} to the session (it sits on branch {cmd_branch} until the session is ended with --cleanup;"
                      " anyone who can read the repo can read it there)")
            config["camera"] = cam
        if args.allow_writes:
            config["blockWrites"] = False
            print("NOTE: --allow-writes: this session really sends what its pages send (forms, uploads). It reaches the sites and their owners.")
        if not args.whole_window:
            config["changes"] = True   # a step is answered with the part of the window that changed (observe: the whole)
        if args.hide:
            config["hide"] = args.hide
        if args.signin:
            if not re.fullmatch(r"[A-Za-z0-9_]{1,50}", args.signin):
                raise BridgeError("--signin takes the name of a saved sign-in (letters, numbers, underscores).")
            config["signin"] = args.signin.upper()
        if iphone:
            config = {k: v for k, v in config.items() if k in ("url", "device", "browser", "maxMinutes", "idleMinutes", "layout", "blockWrites")}
            config["os"] = "ios"
            if args.ios:
                config["ios"] = ios_version(args.ios)
        if mac:
            config = {k: v for k, v in config.items() if k in ("url", "device", "browser", "maxMinutes", "idleMinutes", "layout", "blockWrites")}
            config["os"] = "mac"
            if args.mac:
                config["mac"] = args.mac
            if args.dark:
                config["theme"] = "dark"
        if android:
            config["os"] = "android"
        if windows:
            config.pop("detail")  # a real screen has the pixel ratio Windows gives it
            config["os"] = "windows"
            if args.windows == "10":
                config["windows"] = "10"
            for key, val in (("screen", args.screen), ("scale", args.scale), ("zoom", args.zoom), ("folder", args.folder)):
                if val:
                    config[key] = val
            if args.contrast or args.dark:
                config["theme"] = args.contrast or "dark"
            sent = []
            for f in files:
                if re.match(r"https?://", f):
                    sent.append(f)
                    continue
                name = re.sub(r"[^A-Za-z0-9 ._()-]", "_", os.path.basename(f))
                if not name.strip(". "):
                    raise BridgeError(f"--file {f}: not a usable file name.")
                send[f"files/{name}"] = open(f, "rb").read()
                sent.append(f"files/{name}")
                print(f"sent {name} to the session through the private relay" if private else
                      f"sent {name} to the session (it sits on branch {cmd_branch} until the session is ended with --cleanup;"
                      " anyone who can read the repo can read it there)")
            if sent:
                config["file"], config["files"] = sent[0], sent[1:]
        if private:
            # Publicly: only which kind of machine to start. The address, options and files go through the relay, sealed.
            public = {"channel": "relay", "browser": browser, **{k: config[k] for k in ("os", "windows", "ios", "mac") if k in config}}
            st.update({"channel": "relay", "name": own_name})
            sent_files = [(n, d) for n, d in send.items() if n.startswith("files/")]
            st["startedAt"] = time.time()

            def dispatch():
                request(token, "POST", f"/repos/{repo}/actions/workflows/{SESSION_WORKFLOW}/dispatches",
                        body={"ref": ref, "inputs": {"id": sid, "config": json.dumps(public)}})
            seen = {"at": time.time() - 9, "said": None, "claimed": False}
            if keyed:
                # This half never leaves this process; the public half goes with the request, where anyone may read it.
                secret = os.urandom(32)
                public["key"] = x25519(secret, X25519_BASE).hex()
                st["keyed"] = True
                dispatch()
                save_session(st)
                print(f"starting private live session {own_name or ''} ({browser}/{args.device}{where_on}) with a key "
                      f"of its own (no relay key is set here); its public name is {sid}; brief: {st['brief']}.")
                offer, deadline = None, time.time() + args.timeout
                while not offer:
                    if time.time() > deadline:
                        raise BridgeError(f"The machine did not offer a key for this session within {args.timeout}s. {where_is_run(token, repo, sid)}")
                    raw = get_raw(token, repo, "offer.json", f"bs-{sid}-key")
                    if raw:
                        try:
                            offer = json.loads(raw)
                        except ValueError:
                            raise BridgeError("The machine's note for this session is not in a form this version reads.")
                        break
                    if time.time() - seen["at"] >= 10:
                        seen["at"] = time.time()
                        where = where_is_run(token, repo, sid)
                        if where.startswith(("The machine has stopped", "GitHub is holding")):
                            raise BridgeError(where + " (A session with a key of its own needs the repository secret BRIDGE_RELAY; docs/relay.md.)")
                        if where != seen["said"]:
                            seen["said"] = where
                            print(f"  {int(time.time() - st['startedAt'])}s: {where}")
                    time.sleep(1.5)
                st["key"] = accept_offer(secret, sid, offer)
                del secret
                save_session(st)
                print(f"  {int(time.time() - st['startedAt'])}s: a key for this session is agreed; the machine is at the relay")
                link = RelayLink(None, sid, st, session=st["key"])
                try:
                    link.send({"t": "start", "config": config}, sent_files)
                except RelayError as e:
                    if "could not be reached" in str(e):
                        raise BridgeError(f"{e} The relay's address (the one in the repository's BRIDGE_RELAY secret) must be allowed by "
                                          "this environment's network rules. Nothing was sent, and nothing went through the public "
                                          "channel; the machine stops by itself within four minutes.")
                    raise
            else:
                link = RelayLink(relay, sid, st)
                link.send({"t": "start", "config": config}, sent_files)
                st["startedAt"] = time.time()
                # A machine started ahead of need (session warm) takes the session at once; otherwise one is started now.
                try:
                    seen["claimed"] = RelayLink(relay, pool_name(public)).send({"t": "claim", "id": sid}, if_waiting=True)
                except RelayError:
                    pass
                if not seen["claimed"]:
                    dispatch()
                save_session(st)
                print(f"starting private live session {own_name or ''} ({browser}/{args.device}{where_on}) through the relay"
                      + (", on a machine that was kept warm" if seen["claimed"] else f"; its public name is {sid}") + f"; brief: {st['brief']}.")

            def tick():
                if seen["claimed"] and not seen.get("joined") and time.time() - st["startedAt"] > 20:
                    seen["claimed"] = False
                    print("  the warm machine did not answer; starting a fresh one")
                    dispatch()
                if seen["claimed"] or time.time() - seen["at"] < 10:
                    return
                seen["at"] = time.time()
                where = where_is_run(token, repo, sid)
                if where.startswith(("The machine has stopped", "GitHub is holding")):
                    raise BridgeError(where)
                if where != seen["said"] and not seen.get("joined"):
                    seen["said"] = where
                    print(f"  {int(time.time() - st['startedAt'])}s: {where}")

            def on_status(status):
                if status.get("state") == "connected" and not seen.get("joined"):
                    seen["joined"] = True
                    print(f"  {int(time.time() - st['startedAt'])}s: the machine has joined through the relay and is opening the browser")

            res, saved = relay_wait(link, st, 0, args.timeout, lambda: link.send({"t": "start", "config": config}, sent_files),
                                    on_status=on_status, where=lambda: where_is_run(token, repo, sid), tick=tick, poll=8)
            remember_fields(st, res)
            print_result(res, saved)
            for c in (st.get("status") or {}).get("caveats") or []:
                print(f"  not like a home PC: {c}")
            return
        if fallback:
            config["channel"] = "git-fallback"
        channel.create(base, send)
        st["startedAt"] = time.time()
        request(token, "POST", f"/repos/{repo}/actions/workflows/{SESSION_WORKFLOW}/dispatches",
                body={"ref": ref, "inputs": {"id": sid, "config": json.dumps(config)}})
        save_session(st)
        print(f"starting live session {sid} ({browser}/{args.device}{where_on}); brief: {st['brief']}. "
              f"{'A Windows machine is usually ready in under a minute...' if windows else 'A Mac is usually ready in one to three minutes...' if mac else 'A Mac and its iPhone usually take three to eight minutes...' if iphone else 'Usually ready in about a minute...'}")
        out_branch = f"bs-{sid}-out"
        deadline = time.time() + args.timeout
        last_run_check = time.time() - 9
        said = None
        while time.time() < deadline:
            if time.time() - last_run_check > 10:  # say where it is, and surface a stopped run at once instead of waiting out the timeout
                last_run_check = time.time()
                where = where_is_it(token, repo, sid)
                if where.startswith(("The machine stopped", "GitHub is holding")):
                    raise BridgeError(where)
                if where != said and not where.startswith("The session"):
                    said = where
                    print(f"  {int(time.time() - st['startedAt'])}s: {where}")
            sha = ref_sha(token, repo, out_branch)
            if sha:
                raw = get_raw(token, repo, "status.json", sha)
                state = json.loads(raw)["state"] if raw else "starting"
                if state == "ready":
                    break
                if state == "failed":
                    raise BridgeError(f"Session failed to start: {json.loads(raw).get('error')}")
            time.sleep(3)
        else:
            raise BridgeError(f"Not ready after {args.timeout}s. {where_is_it(token, repo, sid)}")
        res, saved = wait_result(token, repo, st, 0)
        remember_fields(st, res)
        print_result(res, saved)
        if windows:
            status = json.loads(get_raw(token, repo, "status.json", ref_sha(token, repo, out_branch)) or "{}")
            for c in status.get("caveats") or []:
                print(f"  not like a home PC: {c}")
        return

    if args.session_cmd == "forget-signin":
        inputs = {"action": "forget-signins"}
        if args.name:
            if not re.fullmatch(r"[A-Za-z0-9_]{1,50}", args.name):
                raise BridgeError("forget-signin takes the name of a saved sign-in, or nothing for all of them.")
            inputs["name"] = args.name.upper()
        request(token, "POST", f"/repos/{repo}/actions/workflows/maintenance.yml/dispatches", body={"ref": default_branch(token, repo), "inputs": inputs})
        print(f"asked GitHub to delete {'the saved sign-in ' + inputs['name'] if args.name else 'every saved sign-in'}; "
              "it is gone within a minute (Actions tab, workflow: maintenance, shows the result).")
        return

    st = load_session()
    link = None
    if st.get("channel") == "relay" and st.get("key"):
        link = RelayLink(None, st["id"], st, session=st["key"])     # a session with a key of its own
    elif st.get("channel") == "relay":
        relay = load_relay(args)
        if not relay:
            raise BridgeError("This is a private session, and no relay key is set here (BRIDGE_RELAY or ~/.config/browser-bridge/relay)."
                              if not st.get("keyed") else "This session had a key of its own, and it has ended. Start a new one.")
        link = RelayLink(relay, st["id"], st)
    if args.session_cmd == "status" and link:
        print(where_is_run(token, repo, st.get("run") or st["id"]))
        try:
            link.send({"t": "status?"})
            deadline = time.time() + 8
            while time.time() < deadline:
                got = [h for h, _ in link.receive(wait=4) if h.get("t") == "status"]
                save_session(st)
                if got:
                    st["status"] = got[-1].get("status") or {}
                    save_session(st)
                    break
        except RelayError as e:
            print(f"{e} Last heard:")
        print(json.dumps(st.get("status") or {}, indent=2))
        return
    if args.session_cmd == "status":
        sha = ref_sha(token, repo, f"bs-{st['id']}-out")
        raw = get_raw(token, repo, "status.json", sha) if sha else None
        print(where_is_it(token, repo, st["id"]))
        if raw:
            print(json.dumps(json.loads(raw), indent=2))
        return
    if args.session_cmd == "end":
        args.tokens, args.json = ["end"], None
    tokens = args.tokens if args.session_cmd == "do" else ["end"]
    cmd = build_command(tokens, args) if args.session_cmd == "do" else parse_action(tokens, args)
    if not link:
        refuse_public_passwords(st, cmd)
    st["seq"] += 1
    seq = st["seq"]
    save_session(st)
    steps = cmd.get("actions", [cmd])
    timeout = wait_for_steps(steps, args.timeout, st.get("os") == "ios", st.get("os") == "android")
    uploads = take_uploads(cmd, seq)
    for name, data in uploads.items():
        print(f"sent {name.split('/')[-1]} ({len(data)} bytes) with this step " + ("through the private relay" if link else
              f"(it sits on branch bs-{st['id']}-cmd until the session is ended with --cleanup; anyone who can read the repo can read it there)"))
    if link:
        def send():
            link.send({"t": "cmd", "seq": seq, "cmd": cmd, "frames": bool(getattr(args, "frames", False))}, list(uploads.items()))
        send()
        res, saved = relay_wait(link, st, seq, timeout, send, where=lambda: where_is_run(token, repo, st.get("run") or st["id"]))
    else:
        channel = CommandBranch(token, repo, st["id"], st)
        for name, data in uploads.items():   # before the command, so the machine finds them when it reads it
            channel.add(name, data, f"file for step {seq}")
        channel.add(f"cmd/{seq:04d}.json", json.dumps(cmd).encode(), f"cmd {seq}: {cmd['action']}")
        save_session(st)
        res, saved = wait_result(token, repo, st, seq, timeout_s=timeout, want_frames=getattr(args, "frames", False))
    remember_fields(st, res)
    print_result(res, saved)
    if args.session_cmd == "end":
        if link:
            link.forget()   # the relay drops whatever it still held for this session
            save_session(st)  # (a session's own key is gone from the session file from here on)
        elif args.cleanup:
            # Wait for the runner's final "ended" status push, or it would recreate the branch after we delete it.
            deadline = time.time() + 30
            while time.time() < deadline:
                sha = ref_sha(token, repo, f"bs-{st['id']}-out")
                raw = get_raw(token, repo, "status.json", sha) if sha else None
                if not raw or json.loads(raw).get("state") in ("ended", "failed"):
                    break
                time.sleep(1.5)
            try:
                how = channel.delete_branches([f"bs-{st['id']}-cmd", f"bs-{st['id']}-out"])
                print("session branches deleted" if how != "workflow" else
                      "this environment may not delete branches, so the repo's maintenance workflow was asked to delete the session's two (done in about half a minute)")
            except BridgeError as e:
                print(f"session branches not deleted: {e}")
        os.remove(SESSION_FILE)
        print("session closed")


# --------------------------------------------------------------------------- playbooks
def cmd_playbook(token, repo, args):
    ref = default_branch(token, repo)
    if args.pb_cmd == "list":
        try:
            items = request(token, "GET", f"/repos/{repo}/contents/playbooks?ref={ref}")
        except BridgeError:
            print("No playbooks yet.")
            return
        names = sorted(i["name"][:-3] for i in items if i["name"].endswith(".md") and i["name"] != "README.md")
        print("\n".join(names) if names else "No playbooks yet.")
    elif args.pb_cmd == "get":
        raw = get_raw(token, repo, f"playbooks/{args.name}.md", ref)
        if raw is None:
            print(f"No playbook named '{args.name}'.")
            return
        os.makedirs("playbooks", exist_ok=True)
        open(f"playbooks/{args.name}.md", "wb").write(raw)
        print(raw.decode())
    elif args.pb_cmd == "put":
        if not re.match(r"^[a-z0-9][a-z0-9._-]{0,60}$", args.name):
            raise BridgeError("Playbook names: lowercase letters, numbers, dot, dash, underscore.")
        existing = None
        try:
            existing = request(token, "GET", f"/repos/{repo}/contents/playbooks/{args.name}.md?ref={ref}").get("sha")
        except BridgeError:
            pass
        put_file(token, repo, f"playbooks/{args.name}.md", open(args.file, "rb").read(), ref,
                 f"playbook: {args.name}", sha=existing)
        print(f"saved playbooks/{args.name}.md")


def main():
    p = argparse.ArgumentParser(description="browser-bridge client", formatter_class=argparse.RawDescriptionHelpFormatter, epilog=__doc__)
    p.add_argument("--repo")
    p.add_argument("--token-file")
    p.add_argument("--relay-file", help="file holding the private relay's address and key (default ~/.config/browser-bridge/relay)")
    sub = p.add_subparsers(dest="cmd", required=True)

    sub.add_parser("check")
    sub.add_parser("guide", help="the commands on one page, short enough for a phone (docs/guide.md)")
    r = sub.add_parser("run")
    r.add_argument("job", nargs="?", help="path to job JSON, inline JSON, or - for stdin")
    r.add_argument("--url", help="quick job for a single URL")
    r.add_argument("--preset", choices=["glance", "standard", "deep"])
    r.add_argument("--devices", help="comma list, e.g. desktop,mobile (with --url)")
    r.add_argument("--browsers", help="comma list, e.g. chromium,webkit (with --url)")
    r.add_argument("--os", choices=["linux", "windows", "android"], default="linux",
                   help="windows = real Microsoft Edge (or --browsers firefox) on a Windows machine (docs/windows.md); --devices are then PCs: desktop,laptop,...; "
                        "android = Chrome on a real Android in Google's emulator (docs/android.md); --devices: phone,small,large,tablet")
    r.add_argument("--windows", choices=["11", "10"], default="11", help="(--os windows) Windows generation; 10 is lightly tested")
    r.add_argument("--file", help="(--os windows) web address of an HTML file to download and open from disk, like a desktop shortcut")
    r.add_argument("--print", action="store_true", help="(--os windows) also print each page to PDF through the browser and return the pages")
    r.add_argument("--theme", choices=list(WINDOWS_THEMES), help="(--os windows) Windows theme: light, dark, or a contrast theme")
    r.add_argument("--zoom", type=int, help="(--os windows) the browser's own zoom in percent, e.g. 125")
    r.add_argument("--health", action="store_true",
                   help="page health for each page: errors, how it loaded and an accessibility scan, in health.json and the summary (docs/health.md)")
    r.add_argument("--label")
    r.add_argument("--ref", help="branch holding the workflow (default: repo default branch)")
    r.add_argument("--no-wait", action="store_true")
    r.add_argument("--requeue", type=int, default=REQUEUE, metavar="N",
                   help=f"queue the run again up to N times if GitHub cancels it before it starts (default {REQUEUE}; 0 = never)")
    r.add_argument("--timeout", type=int, default=1200, help="seconds to wait (default 1200)")
    r.add_argument("--include", action="append", help="glob of result files to download after the run")
    r.add_argument("--all", action="store_true")
    r.add_argument("--out", default="bridge-results")
    r.add_argument("--brief", help="expert brief markdown file (docs/expert-brief.md); saved with the results")
    r.add_argument("--no-brief", metavar="REASON", help='run without a brief, stating why (e.g. "quick look at wording")')
    c = sub.add_parser("compare", help="before/after: the same pages under the same conditions on two versions (docs/compare.md)")
    for side in ("before", "after"):
        c.add_argument(f"--{side}", required=True, metavar="VERSION",
                       help="a web address, a file or folder on this computer, or REV:PATH in this git repository (HEAD~1:index.html, main:site/)")
    c.add_argument("--pages", help='comma list of pages within each version, e.g. "index.html,pricing.html" or "/,/about" (default: the address or file itself)')
    c.add_argument("--devices", help="comma list, e.g. desktop,mobile (default desktop)")
    c.add_argument("--browsers", help="comma list, e.g. chromium,webkit,firefox (default chromium)")
    c.add_argument("--os", choices=["linux", "windows"], default="linux", help="windows = real Microsoft Edge on a Windows machine")
    c.add_argument("--windows", choices=["11", "10"], default="11", help="(--os windows) Windows generation")
    c.add_argument("--theme", choices=list(WINDOWS_THEMES), help="(--os windows) Windows theme")
    c.add_argument("--zoom", type=int, help="(--os windows) the browser's own zoom in percent")
    c.add_argument("--hide", action="append", help="CSS selector to hide in both versions (cookie banners...); repeatable")
    c.add_argument("--wait", type=int, metavar="MS", help="settle time after load, in milliseconds (default 800)")
    c.add_argument("--detail", type=int, choices=[1, 2, 3], help="pixel ratio of the pictures (default 1)")
    c.add_argument("--steps", help="JSON list of steps to run in each version before it is compared, or a file holding one")
    c.add_argument("--once", action="store_true", help="load the before version once only (faster; a part of the page that changes by itself then counts as a change)")
    c.add_argument("--label")
    c.add_argument("--ref", help="branch holding the workflow (default: repo default branch)")
    c.add_argument("--no-wait", action="store_true")
    c.add_argument("--requeue", type=int, default=REQUEUE, metavar="N", help="times to queue the run again if GitHub cancels it before it starts")
    c.add_argument("--timeout", type=int, default=1200, help="seconds to wait (default 1200)")
    c.add_argument("--include", action="append", help="glob of result files to download after the run")
    c.add_argument("--all", action="store_true")
    c.add_argument("--out", default="bridge-results")
    c.add_argument("--brief", help="expert brief markdown file; saved with the results")
    c.add_argument("--no-brief", metavar="REASON", help='run without a brief, stating why (e.g. "checking a fix")')
    s = sub.add_parser("status")
    s.add_argument("label")
    s.add_argument("--no-requeue", action="store_true", help="only report; do not queue again a run GitHub cancelled before it started")
    f = sub.add_parser("fetch")
    f.add_argument("label")
    f.add_argument("--include", action="append", help="glob relative to the run folder; repeatable")
    f.add_argument("--all", action="store_true")
    f.add_argument("--out", default="bridge-results")
    f.add_argument("--no-requeue", action="store_true", help="do not queue again a run GitHub cancelled before it started")
    sub.add_parser("list")
    io = sub.add_parser("ios", help="real iPhone Safari in the iOS Simulator (docs/ios.md)")
    io.add_argument("--url", help="page to open (omit to run the keyboard probe on the built-in test page)")
    io.add_argument("--device", help='simulator model, e.g. "iPhone 16 Pro" (default: a current iPhone on the newest iOS)')
    io.add_argument("--ios", help='iOS version, e.g. 18.6 (default: the one matching the runner\'s Xcode, then newest)')
    io.add_argument("--steps", help="JSON list of steps, or a file holding one (docs/ios.md)")
    io.add_argument("--keyboard", metavar="SELECTOR", help="shortcut: tap this field and record the real keyboard opening")
    io.add_argument("--probe", action="store_true", help="run the built-in keyboard/picker/address-bar probe")
    io.add_argument("--label")
    io.add_argument("--ref", help="branch holding the workflow (default: repo default branch)")
    io.add_argument("--no-wait", action="store_true")
    io.add_argument("--requeue", type=int, default=REQUEUE, metavar="N",
                    help="queue the run again up to N times if GitHub cancels it before it starts (0 = never)")
    io.add_argument("--timeout", type=int, default=1800)
    io.add_argument("--include", action="append")
    io.add_argument("--all", action="store_true")
    io.add_argument("--out", default="bridge-results")
    io.add_argument("--brief", help="expert brief markdown file; saved with the results")
    io.add_argument("--no-brief", metavar="REASON", help="run without a brief, stating why")

    se = sub.add_parser("session", help="live browser session")
    ss = se.add_subparsers(dest="session_cmd", required=True)
    st = ss.add_parser("start")
    st.add_argument("address", nargs="?", help="the page to open (the same as --url)")
    st.add_argument("--url")
    st.add_argument("--device", default="desktop", help="desktop | laptop | tablet | mobile | android | Playwright device name. "
                    "With --os windows, a PC: desktop (1920x1080, 100%%) | laptop (125%%) | laptop-150 | laptop-hd (1366x768) | WxH[@scale]. With --os android: phone | small | large | tablet | WxH@density")
    st.add_argument("--browser", choices=["chromium", "chrome", "webkit", "firefox", "edge", "safari"],
                    help="chrome = Google Chrome: plays H.264/MP4 video, which Playwright's chromium can't. Default chromium; edge with --os windows, where firefox is the other one")
    st.add_argument("--os", choices=["linux", "windows", "mac", "ios", "android"], default="linux",
                    help="windows = real Microsoft Edge (or --browser firefox) in a real window on a Windows machine (docs/windows.md); "
                         "mac = real Safari in a real window on a Mac (docs/mac.md); "
                         "ios = real iPhone Safari on Apple's simulator, on a Mac (docs/iphone.md); "
                         "android = Chrome on a real Android in Google's emulator (docs/android.md)")
    st.add_argument("--ios", metavar="VERSION", help="(--os ios) an iOS version: 18 is the older one, the default is the newest")
    st.add_argument("--mac", choices=["15", "26"], help="(--os mac) the Mac's macOS: the default is the newest, 26")
    st.add_argument("--windows", choices=["11", "10"], default="11", help="(--os windows) Windows generation; 10 is lightly tested")
    st.add_argument("--screen", help="(--os windows) screen resolution, e.g. 1600x900 (overrides the device's)")
    st.add_argument("--scale", type=int, help="(--os windows) Windows display scale in percent: 100, 125, 150, 175...")
    st.add_argument("--contrast", nargs="?", const="aquatic", choices=["aquatic", "desert", "dusk", "night-sky"],
                    help="(--os windows) a Windows contrast theme (high contrast); default aquatic")
    st.add_argument("--dark", action="store_true", help="(--os windows, mac) the system's dark mode")
    st.add_argument("--zoom", type=int, help="(--os windows) the browser's own zoom in percent (Ctrl +/-), e.g. 125")
    st.add_argument("--file", action="append", help="(--os windows) an HTML file (path, or web address to download) to open from the "
                    "Documents folder, as a desktop shortcut would; repeat for files that belong with it (the first is opened)")
    st.add_argument("--folder", help="(--os windows) name of the folder under Documents the file is put in")
    st.add_argument("--detail", default="2", help="pixel ratio for zoom crops: 1, 2 (default), 3, or 'device' for the device's own "
                                                    "(3 on most phones; the page then also picks the pictures it would pick there)")
    st.add_argument("--minutes", type=int, default=30, help="max session length (cap 60)")
    st.add_argument("--idle", type=int, default=10, help="auto-close after this many idle minutes")
    st.add_argument("--hide", action="append", help="CSS selector to hide (cookie banners...)")
    st.add_argument("--health", action="store_true",
                    help="page health with every result: console and script errors, failed requests, how each new page "
                         "loaded, and an accessibility scan of it (docs/health.md). Off, nothing is watched or scanned; "
                         "the command 'health' switches it on later")
    st.add_argument("--camera", nargs="+", metavar="WHAT",
                    help="a camera for pages that ask for one: a picture or short video (FILE or a web address), or "
                         "'barcode 4006381333931'; then how it is held (blurred dim glare tilted curved damaged moving far) "
                         "or the answer to the browser's question (allow deny ask none busy). The step 'camera ...' changes "
                         "it at any moment (docs/camera.md)")
    st.add_argument("--installed", action="store_true",
                    help="open the page as an installed web app: Chromium's own installer, its own app window with no "
                         "browser bars, the device's whole screen, display-mode standalone. Steps: app, app update, "
                         "app relaunch (docs/installed.md)")
    st.add_argument("--location", nargs="+", metavar="LAT,LON",
                    help="where the phone is, and the page may know it: --location 48.8584,2.2945 (or allow / deny as the "
                         "answer to the page's question). Without it the question stays open until a 'location' step "
                         "answers it. The place appears in the results: not your own home in a public session "
                         "(docs/prompts.md)")
    st.add_argument("--notifications", choices=["allow", "deny"],
                    help="the answer to \"allow this site to send notifications?\", given before the page asks "
                         "(docs/prompts.md)")
    st.add_argument("--clock", nargs="+", metavar="TIME",
                    help="what time the page thinks it is when the session starts: 23:59 (today), 2026-12-31, or "
                         "2026-12-31T23:59, in the session's time zone. The clock runs on from there; the step "
                         "'clock' moves it (docs/clock.md)")
    st.add_argument("--timezone", metavar="ZONE",
                    help="the time zone the browser is in, by name: Europe/Berlin, America/New_York, Asia/Tokyo "
                         "(GitHub's machines are in UTC) (docs/clock.md)")
    st.add_argument("--no-prompts", action="store_true",
                    help="at phone and tablet sizes, do not hold the page's requests for location, notifications and "
                         "sharing as a phone does; the browser's own answers apply (docs/prompts.md)")
    st.add_argument("--no-keyboard", action="store_true",
                    help="at phone and tablet sizes, do not draw the space the on-screen keyboard takes while a text "
                         "field is in use (docs/keyboard.md)")
    st.add_argument("--no-between", action="store_true",
                    help="do not watch the page between steps for what comes and goes (toasts, spinners, texts shown only "
                         "in between, layout jumps; docs/between.md)")
    st.add_argument("--no-layout", action="store_true",
                    help="leave out the layout check that comes with every picture (text cut off or overlapping, wider "
                         "than the screen, small tap targets, small text, low contrast; docs/layout.md)")
    st.add_argument("--allow-writes", action="store_true",
                    help="really send what pages send (forms, uploads). By default every request that sends data is "
                         "blocked and nothing leaves the browser; use this only when a real submission is wanted")
    st.add_argument("--no-prescroll", action="store_true",
                    help="don't pre-scroll the page at load (keeps one-time scroll effects for the first real scroll)")
    st.add_argument("--id")
    st.add_argument("--channel", choices=["auto", "relay", "git"], default="auto",
                    help="auto: the private relay when one is set up and answers, else public git (said in every result); "
                         "relay: private or not at all; git: public")
    st.add_argument("--private", action="store_true",
                    help="same as --channel relay: never fall back to the public channel. With no relay key set here (an AI chat), "
                         "a key for this one session is agreed with the machine (docs/relay.md)")
    st.add_argument("--whole-window", action="store_true",
                    help="answer every step with a picture of the whole window (default: only the part that changed; observe gives the whole)")
    st.add_argument("--ref")
    st.add_argument("--timeout", type=int, default=300)
    st.add_argument("--out", default="bridge-sessions")
    st.add_argument("--signin", metavar="NAME", help="start signed in from a saved sign-in of this name, if one exists (docs/signin.md); "
                                                      "'session do save-signin' saves one")
    st.add_argument("--brief", help="expert brief markdown file; kept with the session's evidence")
    st.add_argument("--no-brief", metavar="REASON", help="start without a brief, stating why")
    sw = ss.add_parser("warm", help="start a machine ahead of need; the next private session of that kind takes it at once")
    sw.add_argument("--os", choices=["linux", "windows", "mac", "ios", "android"], default="linux")
    sw.add_argument("--ios", metavar="VERSION", help="(--os ios) an iOS version")
    sw.add_argument("--mac", choices=["15", "26"], help="(--os mac) the Mac's macOS")
    sw.add_argument("--windows", choices=["11", "10"], default="11")
    sw.add_argument("--browser", choices=["chromium", "chrome", "webkit", "firefox"])
    sw.add_argument("--minutes", type=int, default=10, help="how long it waits to be claimed (1 to 20)")
    sw.add_argument("--ref")
    fs_ = ss.add_parser("forget-signin", help="delete saved sign-ins (one by name, or all)")
    fs_.add_argument("name", nargs="?")
    sd = ss.add_parser("do")
    sd.add_argument("tokens", nargs="*")
    for p_ in (sd, ss.add_parser("end"), ss.add_parser("status")):
        p_.add_argument("--json")
        p_.add_argument("--css")
        p_.add_argument("--css-file")
        p_.add_argument("--html-file")
        p_.add_argument("--submit", action="store_true")
        p_.add_argument("--no-shot", action="store_true")
        p_.add_argument("--cleanup", action="store_true", help="(end) delete the session branches afterwards")
        p_.add_argument("--timeout", type=int, default=120)
        p_.add_argument("--frames", action="store_true", help="(livescroll, watch) also download every saved frame")

    rl = sub.add_parser("relay", help="the private relay (docs/relay.md)")
    rls = rl.add_subparsers(dest="relay_cmd", required=True)
    rn = rls.add_parser("new", help="make a relay key and keep it in ~/.config/browser-bridge/relay")
    rn.add_argument("address", help="the relay's address, e.g. https://bridge-relay.<name>.workers.dev")
    rn.add_argument("--replace", action="store_true")
    rls.add_parser("token", help="print the token the relay is given (derived from the key; not the key)")
    rls.add_parser("check", help="send a sealed test message through the relay and back")
    pb = sub.add_parser("playbook", help="shared expert briefs")
    pbs = pb.add_subparsers(dest="pb_cmd", required=True)
    pbs.add_parser("list")
    pg = pbs.add_parser("get")
    pg.add_argument("name")
    pp = pbs.add_parser("put")
    pp.add_argument("name")
    pp.add_argument("file")

    args = p.parse_args()
    try:
        if args.cmd == "relay":
            return cmd_relay(args)
        if args.cmd == "guide":
            return cmd_guide()
        token = load_token(args)
        repo = load_repo(args)
        {"check": cmd_check, "run": cmd_run, "compare": cmd_compare, "ios": cmd_ios, "status": cmd_status, "fetch": cmd_fetch, "list": cmd_list,
         "session": cmd_session, "playbook": cmd_playbook}[args.cmd](token, repo, args)
    except BridgeError as e:
        print(f"error: {e}", file=sys.stderr)
        sys.exit(1)
    except KeyboardInterrupt:
        sys.exit(130)
    except BrokenPipeError:  # output piped into head/grep that closed early
        sys.stderr.close()
        sys.exit(0)


if __name__ == "__main__":
    main()
