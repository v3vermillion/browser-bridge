#!/usr/bin/env python3
"""Check that runs dispatched at the same moment all finish with their results.

Dispatches several capture runs one straight after another (Linux and Windows) against a public page, waits
for all of them, and confirms that each one ended in success AND left its own results folder on the results
branch. Exits 1 and says which run was lost if any did not. Used by the weekly self-check; can be run by hand:

  python3 client/check_runs.py --repo owner/name [--ref BRANCH] [--linux 2] [--windows 2]

Same token as bridge.py (GH_TOKEN / ~/.config/browser-bridge/token). The runs use GitHub's free machines for
public repositories. Their result folders (a few small files each) stay on the results branch until the
usual 30-day clean-up.
"""
import argparse
import datetime as dt
import json
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bridge  # noqa: E402

PAGE = os.environ.get("CHECK_URL", "https://example.org")


def jobs(linux, windows):
    note = "No brief: self-check of runs dispatched at the same moment"
    out = []
    for i in range(linux):
        out.append((f"linux-{i + 1}", {"url": PAGE, "preset": "glance", "devices": ["desktop"], "browsers": ["chromium"], "notes": note}))
    for i in range(windows):
        out.append((f"windows-{i + 1}", {"os": "windows", "url": PAGE, "notes": note}))
    return out


def check(token, repo, ref, linux, windows, timeout_s, say=print):
    """Returns a list of (label, passed, what happened)."""
    stamp = dt.datetime.now(dt.timezone.utc).strftime("%Y%m%d-%H%M%S")
    since = dt.datetime.now(dt.timezone.utc)
    started = []
    for name, job in jobs(linux, windows):                       # all dispatched before any is looked at
        label = f"atonce-{stamp}-{name}"
        resp = bridge.request(token, "POST", f"/repos/{repo}/actions/workflows/{bridge.WORKFLOW}/dispatches",
                              body={"ref": ref, "inputs": {"label": label, "job": json.dumps(job, separators=(",", ":"))}})
        started.append({"label": label, "id": resp.get("workflow_run_id") if isinstance(resp, dict) else None})
    say(f"dispatched {len(started)} runs within {(dt.datetime.now(dt.timezone.utc) - since).total_seconds():.1f}s on {ref}")
    for s in started:
        if not s["id"]:
            s["id"] = bridge.find_run(token, repo, s["label"], since)["id"]
    deadline = time.time() + timeout_s
    runs = {}
    while time.time() < deadline:
        for s in started:
            if runs.get(s["label"], {}).get("status") != "completed":
                runs[s["label"]] = bridge.request(token, "GET", f"/repos/{repo}/actions/runs/{s['id']}")
        waiting = [s["label"] for s in started if runs[s["label"]]["status"] != "completed"]
        if not waiting:
            break
        say(f"  ...waiting for {len(waiting)} of {len(started)}")
        time.sleep(20)
    results = []
    for s in started:
        label, run = s["label"], runs.get(s["label"], {})
        url = run.get("html_url", "")
        if run.get("status") != "completed":
            results.append((label, False, f"still {run.get('status')} after {timeout_s}s  {url}"))
            continue
        if run.get("conclusion") != "success":
            lost = " before it started (GitHub dropped it from a queue)" if run.get("conclusion") == "cancelled" and bridge.never_started(token, repo, run) else ""
            results.append((label, False, f"ended {run.get('conclusion')}{lost}  {url}"))
            continue
        try:
            files = dict(bridge.result_files(token, repo, label))
        except bridge.BridgeError as e:
            files = {}
            say(f"  {e}")
        manifest = {}
        if "manifest.json" in files:
            manifest = json.loads(bridge.request(token, "GET", f"/repos/{repo}/contents/results/{label}/manifest.json?ref={bridge.RESULTS_BRANCH}",
                                                 accept="application/vnd.github.raw", raw=True))
        pictures = [f for f in files if f.endswith(".jpg") and files[f] > 2000]
        if manifest.get("label") != label:
            results.append((label, False, f"the run succeeded but its results folder is not on the results branch  {url}"))
        elif manifest.get("status") != "ok" or not pictures:
            results.append((label, False, f"results are there but not complete (status {manifest.get('status')}, {len(pictures)} pictures)  {url}"))
        else:
            took = ""
            if run.get("run_started_at") and run.get("updated_at"):
                iso = lambda t: dt.datetime.fromisoformat(t.replace("Z", "+00:00"))  # noqa: E731
                took = f", {int((iso(run['updated_at']) - iso(run['run_started_at'])).total_seconds())}s"
            results.append((label, True, f"finished with its results ({len(files)} files, {len(pictures)} pictures{took})"))
    return results


def report(results):
    lost = [r for r in results if not r[1]]
    lines = [f"## {'BROKEN' if lost else 'OK'}: runs dispatched at the same moment all finish with their results (`runs-at-once`)", ""]
    lines += [f"- {'ok' if passed else '**FAILED**'}: {label} - {what}" for label, passed, what in results]
    lines += ["", f"Result: BROKEN - runs-at-once ({len(lost)} of {len(results)} runs lost)" if lost
              else f"Result: all {len(results)} runs dispatched at once finished with their results."]
    return "\n".join(lines) + "\n"


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--repo")
    p.add_argument("--token-file")
    p.add_argument("--ref", help="branch holding the workflow (default: the repo's default branch)")
    p.add_argument("--linux", type=int, default=2)
    p.add_argument("--windows", type=int, default=2)
    p.add_argument("--timeout", type=int, default=1500)
    p.add_argument("--report", help="also write the report (markdown) to this file")
    args = p.parse_args()
    try:
        token, repo = bridge.load_token(args), bridge.load_repo(args)
        results = check(token, repo, args.ref or bridge.default_branch(token, repo), args.linux, args.windows, args.timeout)
        text = report(results)
    except bridge.BridgeError as e:
        text = f"## BROKEN: runs dispatched at the same moment all finish with their results (`runs-at-once`)\n\n- **FAILED**: the check could not run - {e}\n\nResult: BROKEN - runs-at-once\n"
        results = [("check", False, str(e))]
    print("\n" + text)
    if args.report:
        os.makedirs(os.path.dirname(os.path.abspath(args.report)), exist_ok=True)
        with open(args.report, "w") as fh:
            fh.write(text)
    if os.environ.get("GITHUB_STEP_SUMMARY"):
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a") as fh:
            fh.write(text)
    sys.exit(0 if all(r[1] for r in results) else 1)


if __name__ == "__main__":
    main()
