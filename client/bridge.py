#!/usr/bin/env python3
"""browser-bridge client: run capture jobs on GitHub Actions and pull back the results.

Standard library only (works in locked-down sandboxes that can reach api.github.com).

Configuration (flags override env):
  --repo / BRIDGE_REPO          owner/name of your browser-bridge repo
  --token-file, or env GH_TOKEN / GITHUB_TOKEN / BRIDGE_TOKEN,
      or ~/.config/browser-bridge/token
  BRIDGE_WORKFLOW               workflow file name (default capture.yml)
  BRIDGE_API                    API base (default https://api.github.com)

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
  session end                   close the live browser
  --os windows                  (run, session start) real Microsoft Edge on a real Windows desktop: Windows
                                scrollbars and fonts, display scale, contrast themes, printing (docs/windows.md)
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
import json
import os
import re
import sys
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
LABEL_RE = re.compile(r"^[A-Za-z0-9._-]{1,80}$")


class BridgeError(Exception):
    pass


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


def windows_device(name):
    if name in WINDOWS_PCS or re.fullmatch(r"\d{3,4}x\d{3,4}(@\d{2,3})?", name):
        return name
    raise BridgeError(f'On Windows --device is a PC: {" | ".join(WINDOWS_PCS)} (desktop = 1920x1080 at 100%, laptop = 1920x1080 at 125%, '
                      f'laptop-150 = 150%, laptop-hd = 1366x768), or a screen such as 1600x900 or 1920x1080@150. Got "{name}".')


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
    if args.browsers and args.browsers != "edge":
        raise BridgeError("A Windows run uses Microsoft Edge; leave --browsers out.")
    if args.print:
        job["print"] = True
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
    if getattr(args, "file", None) or getattr(args, "print", None) or getattr(args, "theme", None):
        raise BridgeError("--file, --print and --theme belong to Windows runs: add --os windows.")
    if args.url:
        job = {"url": args.url, "preset": args.preset or "standard"}
        if args.devices:
            job["devices"] = args.devices.split(",")
        if args.browsers:
            job["browsers"] = args.browsers.split(",")
        return job
    if not args.job:
        raise BridgeError("Give a job file/JSON or --url.")
    text = sys.stdin.read() if args.job == "-" else (args.job if args.job.strip().startswith("{") else open(args.job).read())
    job = json.loads(text)
    if args.preset:
        job["preset"] = args.preset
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
    label = args.label or f"run-{dt.datetime.now(dt.timezone.utc).strftime('%Y%m%d-%H%M%S')}"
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


def fetch_and_report(token, repo, label, args, run=None):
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
    chosen = select(files, args.include, args.all)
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
    if args.idb:
        job["idb"] = True
    return job


def cmd_ios(token, repo, args):
    """Real iPhone Safari (iOS Simulator on a macOS runner): keyboard, address bar, notch, native pickers."""
    job = build_ios_job(args)
    brief = load_brief(args)
    if brief:
        job["brief"] = brief
    elif args.no_brief:
        job["notes"] = f"No brief: {args.no_brief}"
    label = args.label or f"ios-{dt.datetime.now(dt.timezone.utc).strftime('%Y%m%d-%H%M%S')}"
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


def load_session():
    if not os.path.exists(SESSION_FILE):
        raise BridgeError("No active session here. Start one: session start --url URL")
    return json.load(open(SESSION_FILE))


def save_session(st):
    json.dump(st, open(SESSION_FILE, "w"), indent=2)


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


def print_result(res, saved):
    if res.get("action") == "batch":
        print(f"[{res['seq']}] batch: {res['steps']} of {res['of']} steps run, {'all ok' if res['ok'] else 'stopped at a failure'}")
        for sub in res["results"]:
            print_result(sub, [p for p in saved if f"/{str(sub['seq']).split('.')[-1]}/" in p.replace(os.sep, "/")])
        return
    state = "ok" if res.get("ok") else f"ERROR: {res.get('error')}"
    print(f"[{res.get('seq')}] {res.get('action')} {state} ({res.get('ms')}ms)")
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
                    data = get_raw(token, repo, f"{seq_dir}/{f}", sha)
                    if data is not None:
                        dest = os.path.join(local, f)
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
           "inspect", "fullpage", "frames", "inject", "render", "reset", "analyze", "device", "goto", "back", "wait",
           "evaluate", "end",
           # every browser that can (Chromium family): the page as its print engine lays it out
           "print",
           # Windows + Edge sessions (docs/windows.md)
           "screen", "keys", "browserzoom", "theme", "contrast", "window", "restart"}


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
        if c.get("action") in ("type", "fill") and "secret" not in c and c.get("ref") in (st.get("passwordRefs") or []):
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

    def target(tok):
        return {"ref": int(tok)} if tok.isdigit() else {"text": tok}
    if a in ("click", "tap", "hover", "zoom", "inspect") and rest:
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
    elif a == "goto" and rest:
        cmd["url"] = rest[0]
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
                    cur.extend(t.split())  # allow "scroll 600" ; inject ... mixed styles
        else:              # do "tap 4" "swipe left"
            groups = [t.split() for t in tokens]
        return {"action": "batch", "actions": [parse_action(g, args) for g in groups]}
    cmd = parse_action(tokens, args)
    if isinstance(cmd.get("actions"), list):  # a batch given via --json
        cmd.setdefault("action", "batch")
    if "action" not in cmd:
        raise BridgeError('Each command needs "action" (or "actions": [...] for a batch).')
    return cmd


def cmd_session(token, repo, args):
    if args.session_cmd == "start":
        brief = load_brief(args)  # decide before creating anything
        sid = args.id or f"s{dt.datetime.now(dt.timezone.utc).strftime('%m%d%H%M%S')}"
        if not re.match(r"^[A-Za-z0-9._-]{1,60}$", sid):
            raise BridgeError("Session id may only contain letters, numbers, dot, dash, underscore.")
        windows = args.os == "windows"
        files = args.file or []
        if not windows and (files or args.screen or args.scale or args.contrast or args.dark or args.zoom or args.browser == "edge"):
            raise BridgeError("--file, --screen, --scale, --contrast, --dark, --zoom and Edge belong to Windows sessions: add --os windows.")
        if not args.url and not files:
            raise BridgeError("Give --url URL" + (" or --file PATH" if windows else "") + ".")
        if windows:
            if args.browser not in (None, "edge"):
                raise BridgeError("A Windows session runs Microsoft Edge; leave --browser out.")
            windows_device(args.device)
            if args.contrast and args.dark:
                raise BridgeError("Choose --contrast or --dark, not both (a contrast theme replaces light/dark).")
            for f in files:
                if not re.match(r"https?://", f) and not os.path.isfile(f):
                    raise BridgeError(f"--file {f}: no such file.")
        browser = "edge" if windows else (args.browser or "chromium")
        ref = args.ref or default_branch(token, repo)
        base = ref_sha(token, repo, ref)
        cmd_branch = f"bs-{sid}-cmd"
        if not ref_sha(token, repo, cmd_branch):
            request(token, "POST", f"/repos/{repo}/git/refs", body={"ref": f"refs/heads/{cmd_branch}", "sha": base})
        if brief:
            put_file(token, repo, "brief.md", brief.encode(), cmd_branch, "session brief")
        config = {"url": args.url, "device": args.device, "browser": browser, "detail": args.detail,
                  "maxMinutes": args.minutes, "idleMinutes": args.idle, "prescroll": not args.no_prescroll}
        if args.hide:
            config["hide"] = args.hide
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
                put_file(token, repo, f"files/{name}", open(f, "rb").read(), cmd_branch, f"file: {name}")
                sent.append(f"files/{name}")
                print(f"sent {name} to the session (it sits on branch {cmd_branch} until the session is ended with --cleanup;"
                      " anyone who can read the repo can read it there)")
            if sent:
                config["file"], config["files"] = sent[0], sent[1:]
        request(token, "POST", f"/repos/{repo}/actions/workflows/{SESSION_WORKFLOW}/dispatches",
                body={"ref": ref, "inputs": {"id": sid, "config": json.dumps(config)}})
        st = {"id": sid, "repo": repo, "seq": 0, "out": os.path.join(args.out, sid), "startedAt": time.time(),
              "brief": "attached" if brief else f"none ({args.no_brief})"}
        save_session(st)
        print(f"starting live session {sid} ({browser}/{args.device}{' on Windows' if windows else ''}); brief: {st['brief']}. "
              f"{'A Windows machine is usually ready in under a minute...' if windows else 'Usually ready in about a minute...'}")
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

    st = load_session()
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
    refuse_public_passwords(st, cmd)
    st["seq"] += 1
    seq = st["seq"]
    save_session(st)
    put_file(token, repo, f"cmd/{seq:04d}.json", json.dumps(cmd).encode(), f"bs-{st['id']}-cmd", f"cmd {seq}: {cmd['action']}")
    slow = {"device", "theme", "contrast", "restart", "print"} & {c.get("action") for c in cmd.get("actions", [cmd])}
    res, saved = wait_result(token, repo, st, seq, timeout_s=max(args.timeout, 240) if slow else args.timeout, want_frames=getattr(args, "frames", False))
    remember_fields(st, res)
    print_result(res, saved)
    if args.session_cmd == "end":
        if args.cleanup:
            # Wait for the runner's final "ended" status push, or it would recreate the branch after we delete it.
            deadline = time.time() + 30
            while time.time() < deadline:
                sha = ref_sha(token, repo, f"bs-{st['id']}-out")
                raw = get_raw(token, repo, "status.json", sha) if sha else None
                if not raw or json.loads(raw).get("state") in ("ended", "failed"):
                    break
                time.sleep(1.5)
            for b in (f"bs-{st['id']}-cmd", f"bs-{st['id']}-out"):
                try:
                    request(token, "DELETE", f"/repos/{repo}/git/refs/heads/{b}")
                except BridgeError:
                    pass
            print("session branches deleted")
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
    sub = p.add_subparsers(dest="cmd", required=True)

    sub.add_parser("check")
    r = sub.add_parser("run")
    r.add_argument("job", nargs="?", help="path to job JSON, inline JSON, or - for stdin")
    r.add_argument("--url", help="quick job for a single URL")
    r.add_argument("--preset", choices=["glance", "standard", "deep"])
    r.add_argument("--devices", help="comma list, e.g. desktop,mobile (with --url)")
    r.add_argument("--browsers", help="comma list, e.g. chromium,webkit (with --url)")
    r.add_argument("--os", choices=["linux", "windows"], default="linux",
                   help="windows = real Microsoft Edge on a Windows machine (docs/windows.md); --devices are then PCs: desktop,laptop,...")
    r.add_argument("--windows", choices=["11", "10"], default="11", help="(--os windows) Windows generation; 10 is lightly tested")
    r.add_argument("--file", help="(--os windows) web address of an HTML file to download and open from disk, like a desktop shortcut")
    r.add_argument("--print", action="store_true", help="(--os windows) also print each page to PDF through Edge and return the pages")
    r.add_argument("--theme", choices=list(WINDOWS_THEMES), help="(--os windows) Windows theme: light, dark, or a contrast theme")
    r.add_argument("--zoom", type=int, help="(--os windows) Edge's own zoom in percent, e.g. 125")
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
    io.add_argument("--idb", action="store_true", help="also install idb for real HID touches (slower start)")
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
    st.add_argument("--url")
    st.add_argument("--device", default="desktop", help="desktop | laptop | tablet | mobile | android | Playwright device name. "
                    "With --os windows, a PC: desktop (1920x1080, 100%%) | laptop (125%%) | laptop-150 | laptop-hd (1366x768) | WxH[@scale]")
    st.add_argument("--browser", choices=["chromium", "chrome", "webkit", "firefox", "edge"],
                    help="chrome = Google Chrome: plays H.264/MP4 video, which Playwright's chromium can't. Default chromium; edge with --os windows")
    st.add_argument("--os", choices=["linux", "windows"], default="linux",
                    help="windows = real Microsoft Edge in a real window on a Windows machine (docs/windows.md)")
    st.add_argument("--windows", choices=["11", "10"], default="11", help="(--os windows) Windows generation; 10 is lightly tested")
    st.add_argument("--screen", help="(--os windows) screen resolution, e.g. 1600x900 (overrides the device's)")
    st.add_argument("--scale", type=int, help="(--os windows) Windows display scale in percent: 100, 125, 150, 175...")
    st.add_argument("--contrast", nargs="?", const="aquatic", choices=["aquatic", "desert", "dusk", "night-sky"],
                    help="(--os windows) a Windows contrast theme (high contrast); default aquatic")
    st.add_argument("--dark", action="store_true", help="(--os windows) Windows dark mode")
    st.add_argument("--zoom", type=int, help="(--os windows) Edge's own zoom in percent (Ctrl +/-), e.g. 125")
    st.add_argument("--file", action="append", help="(--os windows) an HTML file (path, or web address to download) to open from the "
                    "Documents folder, as a desktop shortcut would; repeat for files that belong with it (the first is opened)")
    st.add_argument("--folder", help="(--os windows) name of the folder under Documents the file is put in")
    st.add_argument("--detail", type=int, default=2, help="pixel ratio for zoom crops (default 2)")
    st.add_argument("--minutes", type=int, default=30, help="max session length (cap 60)")
    st.add_argument("--idle", type=int, default=10, help="auto-close after this many idle minutes")
    st.add_argument("--hide", action="append", help="CSS selector to hide (cookie banners...)")
    st.add_argument("--no-prescroll", action="store_true",
                    help="don't pre-scroll the page at load (keeps one-time scroll effects for the first real scroll)")
    st.add_argument("--id")
    st.add_argument("--ref")
    st.add_argument("--timeout", type=int, default=300)
    st.add_argument("--out", default="bridge-sessions")
    st.add_argument("--brief", help="expert brief markdown file; kept with the session's evidence")
    st.add_argument("--no-brief", metavar="REASON", help="start without a brief, stating why")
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
        token = load_token(args)
        repo = load_repo(args)
        {"check": cmd_check, "run": cmd_run, "ios": cmd_ios, "status": cmd_status, "fetch": cmd_fetch, "list": cmd_list,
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
