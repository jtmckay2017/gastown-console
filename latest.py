"""Running the latest — the `latest` read and the `run-latest` write behind one button.

WHAT PROBLEM THIS IS. Agents merge to origin all day. The operator's checkout does not
move on its own. On 2026-08-08 he played a build, filed three bugs against it, and none
of the fixes were in it: the build was 12:57, the merges were 13:56, and the tree it was
built from was ten commits behind origin/main. Nothing was broken — the build script
faithfully built the tree it was given, and nothing on any screen said that tree was
stale. "The latest" was three commands he had to remember every single time, and missing
the first two costs a play session and a round of bug reports about code that no longer
exists.

So: one button per rig, and the button means "give me the latest, running".

WHY A DECLARATION FILE AND NOT A SCRIPT. The obvious cheap answer is a conventional
`run-latest.sh` in each rig that the console just executes. It was rejected for two
reasons, neither of them taste:

  * The git safety is the expensive part, and a script makes every rig re-implement it.
    The rule below — fetch, refuse on divergence, `--ff-only`, and NEVER stash, force or
    reset — is not something to write four times and get right three. Earlier the same
    day a stash that looked harmless dropped a `prefix:` line out of `.beads/config.yaml`
    and broke bead routing for a whole rig. Every uncommitted file is load-bearing until
    proven otherwise, and that judgement belongs in one place.
  * A script hands back a log blob. The bead asks the console to say WHAT IT DID —
    commits pulled, build pass or fail, how long, what was launched — and a blob cannot
    be asked any of that. Steps that the console runs are steps the console can name.

The trust boundary is identical either way: both designs run whatever the rig directory
declares, and neither is reachable off the loopback. The difference is entirely in what
the console can say afterwards, which is most of what this bead is about.

ADDING A RIG REQUIRES NO CONSOLE EDIT, and that is the acceptance test rather than a
nicety. Nothing in this file names a rig. A rig with no declaration is not an error and
not a silence — it draws a row saying so, which is how the convention is discovered.

    {
      "label":    "Build and play the latest",     // the words on the button
      "note":     "this restarts the console",     // printed above it, optional
      "checkout": "mayor/rig",                     // the tree to bring up to date
      "remote":   "origin",                        // optional, defaults to origin
      "branch":   "main",                          // optional, defaults to the checkout's
      "steps": [
        {"name": "build",  "run": ["./verify.sh", "build"], "timeout": 2400},
        {"name": "launch", "run": ["open", "Builds/macOS/Zombie_Prototype-main.app"]}
      ]
    }

TWO PLACES IT MAY LIVE, and they are the two answers to "whose fact is this", in order:

    ~/gt/<rig>/run-latest.json            the machine's answer. Not in any repo, wins.
    ~/gt/<rig>/mayor/rig/run-latest.json  the RIG's own answer, shipped in its repo.

The second is what makes "the rig declares it" true rather than aspirational: a rig can
carry its own run-latest.json the way it carries its build script, and every checkout of
that repo on every machine gets it. `mayor/rig` is `gt`'s own convention for where a
rig's canonical working tree lives — it is not a list of rigs and it is not a guess about
any particular one, so adding a rig is still a file in that rig and no edit here. The
first exists because the machine sometimes disagrees: a different checkout, a different
port, a game built somewhere else. Whichever one answered is named in the panel, because
a declaration you cannot find is worse than none.

`checkout` is relative to the rig directory and may not climb out of it: the console will
fast-forward a tree belonging to the rig whose button was pressed and no other. A
declaration found INSIDE a checkout may leave it out, and then it means "this tree" —
which is the only thing a file shipped in a repo can sensibly mean. Steps run with the
checkout as their working directory, as an argv — there is no shell, so there is nothing
to quote and nothing to inject.

The runner's environment carries `GT_CONSOLE_PORT` and `GT_CONSOLE_BIND`, which is how a
rig whose "latest" is this very console can restart it on the port it was already on
rather than on a guess. That is the whole of what the console tells a step about itself.

A JOB, NOT A CALL. A Unity build is twenty minutes. Even a POST may not sit on that: the
operator would be staring at a spinner with no way to see what it was doing, and a browser
would give up long before the build did. So the write starts a DETACHED runner — a second
process in its own session (`--run` below) — writes a claim, and returns. The runner owns
the whole job and writes its progress to disk; the `latest` read picks it up on the
scheduler like every other slow thing in this console. Nothing here ever blocks a handler.

WHICH IS ALSO THE ANSWER TO "IT IS RESTARTING ITSELF". The console's own rig declares a
step that kills the server on its port and starts a new one. That works, and it works for
a structural reason rather than by luck: the runner is not a child of the server (it is
started with `start_new_session=True`), and every byte of its state is on disk rather than
in the server's memory. So the old server dies mid-job, the runner carries on, records the
result, and the NEW server reads the same two files and shows the finished run — including
the restart step that ended the process that started it. The page's next poll fails for
one beat and then lands on the new server. Nothing is ambiguous and nothing is lost.

FOUR GUARDS, the same shape dispatch.py's are, because this is the same class of thing:
it builds and launches a binary, which is the most powerful act the console has.

1. LOOPBACK ONLY, absent rather than disabled. `run-latest` is only added to
   WRITE_ACTIONS when the server is bound to the loopback, so off it the POST is a 404
   like a route nobody wrote — and the `latest` read carries `local: false`, so the front
   end never builds the control either. That flag lives in the READ and not in a second
   `_page()` marker on purpose: server.py says one marker, and that a second one means
   something belongs in a read instead. This is that something.
2. THE RIG IS ONE THE CONSOLE HAS ALREADY BEEN TOLD ABOUT. The rig must appear in the
   `status` read, and its declaration must parse, before anything runs. A crafted `rig`
   has nothing to reach: it is matched against a list the console fetched, never used as
   a path component on its own.
3. THE FAST-FORWARD IS A FAST-FORWARD. Divergence stops the job with a message and no
   side effects. `--ff-only` is what actually enforces it — git itself refuses when a
   local modification would be overwritten, and that refusal is reported with the dirty
   files named rather than worked around. This file contains no `stash`, no `--force`, no
   `reset` and no `checkout`, and it must stay that way.
4. ONE RUN PER RIG AT A TIME. A second press while a build is in flight is refused and
   says so; the button is drawn disabled with the reason beside it in words. Per rig and
   not per console, because a Unity build and a web server restart have nothing to do
   with each other and serialising them would only make the second one wait.

DEMO RUNS NOTHING, EVER. `start()` refuses on its first line under `--demo`, before it
looks at an argument, so there is no path through this file to a subprocess with fixtures
loaded — and `refresh()` never calls the read there either.
"""

import argparse
import json
import os
import shutil
import subprocess
import sys
import threading
import time

HERE = os.path.dirname(os.path.abspath(__file__))
PATH = "/opt/homebrew/bin:/usr/local/bin:" + os.environ.get("PATH", "")
# The declaration, and where a run's two files live. Under `.runtime/`, which every rig
# already has, because this is state about a machine rather than anything a rig ships.
DECL = "run-latest.json"
# Where a rig's declaration may be, nearest-answer-first: the machine's own, then the one
# the rig ships in its repo. The second is a path `gt` itself establishes for every rig,
# not a list of rigs — which is what keeps "adding a rig needs no console edit" true.
DECL_DIRS = (".", os.path.join("mayor", "rig"))
RUNDIR = os.path.join(".runtime", "run-latest")
STATE = "state.json"
LOG = "log.txt"

# Git is fast and it is on a job thread anyway, but a fetch that decides to ask for a
# password would hang for as long as the job is allowed to live. GIT_TERMINAL_PROMPT=0
# turns that into a failure with a readable reason, which is the whole difference between
# "the build is taking a while" and "the build will never finish".
GIT_TIMEOUT = 180
GIT_ENV = {"GIT_TERMINAL_PROMPT": "0", "GIT_ASKPASS": "", "SSH_ASKPASS": ""}
# A declared step's default and ceiling. The default is generous because the step this was
# built for is a Unity player build; the ceiling exists so a step that has genuinely hung
# eventually says so rather than holding the rig's button down forever.
STEP_TIMEOUT = 1800
STEP_TIMEOUT_MAX = 10800
# A declaration is a short file written by hand. These are not security limits — the file
# is already trusted, it is on the local disk and this endpoint is loopback-only — they are
# there so a mistake reads as a mistake instead of as a console that hung.
MAX_STEPS = 8
MAX_ARGS = 40
# How much of the log the panel carries. Enough to read a build failure without a
# terminal, which is what the bead asks for, and small enough to sit in a snapshot that is
# polled every eight seconds by every open tab.
TAIL_BYTES = 6000
TAIL_LINES = 40
# The pulled commits, listed. A fast-forward of a hundred commits is a real thing after a
# weekend; the count is always exact and this is the readable part of it.
MAX_COMMITS = 25
# A claim with no pid yet is a runner that has been spawned and has not had its first
# scheduling slice. Past this it is a runner that never started.
CLAIM_GRACE = 60

# One start at a time inside one console process. The claim file below is what actually
# serialises a rig's runs — this only closes the window between two POSTs that arrive
# together, which threads in a ThreadingHTTPServer routinely do.
_GATE = threading.Lock()


# ---------------------------------------------------------------- paths and files

def _rig_dir(town, rig):
    return os.path.join(os.path.abspath(os.path.expanduser(town)), rig)


def _run_dir(town, rig):
    return os.path.join(_rig_dir(town, rig), RUNDIR)


def _read_json(path):
    """(parsed, error). A missing file is (None, None) — absence is a state this module
    draws rather than a failure it reports."""
    try:
        with open(path, "r", encoding="utf-8", errors="replace") as fh:
            return json.load(fh), None
    except FileNotFoundError:
        return None, None
    except json.JSONDecodeError as e:
        return None, f"{os.path.basename(path)} is not valid JSON: {e}"
    except OSError as e:
        return None, str(e)


def _write_json(path, data):
    """Atomically, because the scheduler reads this file every few seconds and a reader
    that catches a half-written state file would report a run that does not exist."""
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(data, fh)
    os.replace(tmp, path)


def _alive(pid):
    """Whether a recorded runner is still there. Signal 0 checks for the process without
    touching it — this module never signals a runner, it only ever asks."""
    if not isinstance(pid, int) or pid <= 0:
        return False
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True          # somebody else's process, but a process
    return True


def _tail(path):
    """The end of a run's log, for reading a build failure without a terminal. Seeks
    rather than reads: a Unity build log is megabytes and this runs on a cadence."""
    try:
        size = os.path.getsize(path)
        with open(path, "rb") as fh:
            if size > TAIL_BYTES:
                fh.seek(size - TAIL_BYTES)
            raw = fh.read()
    except OSError:
        return ""
    text = raw.decode("utf-8", errors="replace")
    if size > TAIL_BYTES:
        text = text.split("\n", 1)[-1]      # drop the half line the seek landed in
    lines = text.splitlines()
    return "\n".join(lines[-TAIL_LINES:])


# ---------------------------------------------------------------- the declaration

def declaration(town, rig):
    """(declaration, error) for one rig, validated. A rig with no file anywhere is
    (None, None): not declaring a run is the normal state of a rig nobody has set one up
    for, and it is drawn as an invitation rather than as a fault.

    Searched nearest-first — see DECL_DIRS. A file that is present but wrong stops the
    search where it is rather than falling through to the next candidate: silently using
    a rig's shipped declaration because the machine's own has a typo in it is how you fix
    a file for twenty minutes and wonder why nothing changed."""
    where = ""
    for rel in DECL_DIRS:
        raw, err = _read_json(os.path.join(_rig_dir(town, rig), rel, DECL))
        if err:
            return None, err
        if raw is not None:
            where = rel
            break
    else:
        return None, None
    if not isinstance(raw, dict):
        return None, f"{DECL} must be a JSON object"
    # A declaration that ships inside a checkout may say nothing about which tree it is
    # for: it is in one, and "this tree" is the only thing it could sensibly mean.
    checkout = str(raw.get("checkout") or "").strip() or (where if where != "." else "")
    if not checkout:
        return None, f"{DECL} declares no checkout — nothing to bring up to date"
    # Relative and inside the rig, checked lexically. The button belongs to one rig and it
    # will fast-forward that rig's tree; a typo must not reach somebody else's. Lexical
    # rather than realpath so a checkout that is a symlink still works — the point is to
    # bound what the DECLARATION can name, not to chase what the filesystem points at.
    norm = os.path.normpath(checkout)
    if os.path.isabs(norm) or norm == ".." or norm.startswith(".." + os.sep):
        return None, (f"{DECL}: checkout must be a path inside the rig directory, "
                      f"and {checkout!r} is not")
    steps, serr = _steps(raw.get("steps"))
    if serr:
        return None, f"{DECL}: {serr}"
    return {
        "label": str(raw.get("label") or "Run the latest").strip()[:80],
        "note": str(raw.get("note") or "").strip()[:200],
        # Which of the two files answered, as a path relative to the rig directory. Named
        # on the panel: two candidates means one of them can be the wrong one, and "the
        # console is reading a file you are not editing" is not a thing to have to guess.
        "source": os.path.normpath(os.path.join(where, DECL)),
        "checkout": norm,
        "remote": str(raw.get("remote") or "origin").strip(),
        "branch": str(raw.get("branch") or "").strip(),
        "steps": steps,
    }, None


def _steps(raw):
    """([step], error). Every step is a name and an argv — no shell, no string to split,
    nothing to quote. A declaration with no steps is legal and means fetch and
    fast-forward only, which is a perfectly good thing to want a button for."""
    if raw is None:
        return [], None
    if not isinstance(raw, list):
        return None, "steps must be a list"
    if len(raw) > MAX_STEPS:
        return None, f"more than {MAX_STEPS} steps — that is a script, not a declaration"
    out = []
    for i, s in enumerate(raw):
        if not isinstance(s, dict):
            return None, f"step {i + 1} is not an object"
        argv = s.get("run")
        if not isinstance(argv, list) or not argv or len(argv) > MAX_ARGS:
            return None, f"step {i + 1} needs a `run` argv of 1 to {MAX_ARGS} strings"
        if not all(isinstance(a, str) and a for a in argv):
            return None, f"step {i + 1}: every element of `run` must be a non-empty string"
        env = s.get("env") or {}
        if not isinstance(env, dict) or not all(
                isinstance(k, str) and isinstance(v, str) for k, v in env.items()):
            return None, f"step {i + 1}: `env` must be an object of strings"
        try:
            timeout = int(s.get("timeout") or STEP_TIMEOUT)
        except (TypeError, ValueError):
            return None, f"step {i + 1}: `timeout` must be a number of seconds"
        out.append({"name": str(s.get("name") or f"step {i + 1}").strip()[:40],
                    "run": list(argv), "env": dict(env),
                    "timeout": max(1, min(timeout, STEP_TIMEOUT_MAX))})
    return out, None


# ---------------------------------------------------------------- the read

def _is_checkout(town, rig, rel):
    """Whether a declared path is a git working tree. `exists` rather than `isdir`: a
    linked worktree — which is what half the trees in a Gas Town rig are — carries `.git`
    as a FILE pointing at the real one, and a check that insisted on a directory would
    refuse every polecat's tree while claiming it was not a checkout."""
    return os.path.exists(os.path.join(_rig_dir(town, rig), rel, ".git"))


def _view(town, rig):
    """One rig's row: what it declares, and what its last or current run did."""
    decl, err = declaration(town, rig)
    run, rerr = _read_json(os.path.join(_run_dir(town, rig), STATE))
    row = {"rig": rig, "label": (decl or {}).get("label") or "Run the latest",
           "note": (decl or {}).get("note") or "", "declared": decl is not None,
           # Declared AND actually runnable, which are not the same thing — see below.
           # The front end draws a button on this rather than on `declared`, so it never
           # offers a press whose only possible outcome is a refusal.
           "ready": False, "error": err or rerr or None, "run": None, "tail": ""}
    if decl:
        # Checked by the read as well as by start(), so a declaration pointing at a tree
        # that is not there says so on the panel instead of only when somebody presses
        # the button and waits for a refusal.
        row["ready"] = _is_checkout(town, rig, decl["checkout"])
        if not row["ready"]:
            row["error"] = (f"{decl['source']} declares {decl['checkout']}, which is not "
                            "a git checkout — nothing there can be brought up to date")
        row["checkout"] = decl["checkout"]
        row["source"] = decl["source"]
        row["remote"] = decl["remote"]
        row["branch"] = decl["branch"]
        row["stepNames"] = [s["name"] for s in decl["steps"]]
    if isinstance(run, dict):
        # A runner that was killed outright leaves "running" behind forever. The READ says
        # so and does not repair it: a read that writes is a read that can corrupt a live
        # run, and start() below is where a stale claim is actually cleared.
        if run.get("state") == "running" and not _in_flight(run):
            run = dict(run, state="interrupted",
                       error=run.get("error") or "the runner is gone — it was killed, or "
                                                 "the machine restarted under it")
        row["run"] = run
        row["tail"] = _tail(os.path.join(_run_dir(town, rig), LOG))
    return row


def _in_flight(run):
    """Whether a claim describes a runner that is actually there. A claim with no pid is
    a runner that has been spawned and not yet recorded itself; past the grace it is one
    that never started at all."""
    if not isinstance(run, dict) or run.get("state") != "running":
        return False
    pid = run.get("pid")
    if pid is None:
        return (time.time() - float(run.get("started") or 0)) < CLAIM_GRACE
    return _alive(pid)


def state(status, town, local):
    """The `latest` read, as (data, error) — the shape a READS source returns.

    `local` rides in the data rather than in a second `_page()` marker: whether this
    console can run anything is decided by where it is bound, and server.py's note on
    that marker says a second one means something belongs in a read instead.

    Cheap on purpose. Per rig this is two small JSON files and a seek to the end of a
    log, which is why it can sit at a fast cadence and show a build's progress while it
    happens. It is still on the scheduler like everything else — nothing here has any
    business on a request path."""
    if status is None:
        return None, None
    rigs = [r.get("name") for r in ((status or {}).get("rigs") or [])
            if isinstance(r, dict) and r.get("name")]
    rows, failed = [], []
    for rig in sorted(rigs):
        try:
            row = _view(town, rig)
        except OSError as e:                      # a rig directory that cannot be read
            row = {"rig": rig, "declared": False, "error": str(e), "run": None, "tail": ""}
        if row.get("error"):
            failed.append(f"{rig}: {row['error']}")
        rows.append(row)
    return {"local": bool(local), "rigs": rows}, ("; ".join(failed[:3]) if failed else None)


# ---------------------------------------------------------------- the write

def _no(msg, code=400):
    return {"ok": False, "error": msg}, code


def start(body, status, town, demo):
    """Start one rig's run, as (payload, http status). Returns as soon as the runner is
    spawned — the job itself is the detached process, and everything the operator sees
    afterwards comes off the `latest` read.

    All four guards are here, in the order they can be checked cheapest-first."""
    if demo:
        # First line, before an argument is read: --demo must have no path to a
        # subprocess at all, not merely no path that validates.
        return _no("demo mode — the console never builds or launches anything, and this "
                   "is the fixture of a console that would")
    rig = str(body.get("rig") or "").strip()
    names = {r.get("name") for r in ((status or {}).get("rigs") or []) if isinstance(r, dict)}
    if rig not in names:
        return _no(f"{rig or '(none)'} is not a rig this console has read a status for")
    decl, err = declaration(town, rig)
    if err:
        return _no(f"{rig}: {err}")
    if decl is None:
        return _no(f"{rig} declares no {DECL} — the console will not guess at how to "
                   f"build or launch a rig it was told nothing about")
    if not _is_checkout(town, rig, decl["checkout"]):
        return _no(f"{rig}: {decl['checkout']} is not a git checkout — nothing there can "
                   "be brought up to date")

    run_dir = _run_dir(town, rig)
    state_path = os.path.join(run_dir, STATE)
    with _GATE:
        prev, _ = _read_json(state_path)
        if _in_flight(prev):
            return _no(f"{rig} is already running — one at a time. Started "
                       f"{_since(prev.get('started'))} ago, currently: "
                       f"{prev.get('step') or 'starting'}.", 409)
        claim = {"rig": rig, "state": "running", "pid": None, "started": time.time(),
                 "finished": None, "step": "starting", "label": decl["label"],
                 "checkout": decl["checkout"], "steps": [], "error": None}
        try:
            _write_json(state_path, claim)
        except OSError as e:
            return _no(f"{rig}: could not write the run state ({e})")
        try:
            # Its own session, so the console dying does not take the job with it — which
            # is not a corner case here, it is exactly what the console's own rig does.
            # Its stdio goes nowhere: the runner opens the log itself, so a step's output
            # is in the file whether anybody was holding a pipe or not.
            with open(os.devnull, "r+b") as null:
                p = subprocess.Popen(
                    [sys.executable, os.path.join(HERE, "latest.py"),
                     "--run", rig, "--town", town],
                    cwd=run_dir, start_new_session=True,
                    stdin=null, stdout=null, stderr=null,
                    env=dict(os.environ, PATH=PATH))
        except OSError as e:
            claim.update(state="failed", finished=time.time(),
                         error=f"could not start the runner: {e}")
            _write_json(state_path, claim)
            return _no(f"{rig}: could not start the runner ({e})", 502)
        claim["pid"] = p.pid
        _write_json(state_path, claim)
    return {"ok": True, "rig": rig, "run": claim,
            "detail": f"{decl['label']} — started for {rig}."}, 200


def _since(ts):
    s = max(0, time.time() - float(ts or 0))
    return f"{int(s)}s" if s < 90 else f"{int(s // 60)}m"


# ---------------------------------------------------------------- the runner

def _log(fh, line):
    fh.write(line.rstrip("\n") + "\n")
    fh.flush()


def _git(checkout, args, fh, timeout=GIT_TIMEOUT):
    """One git call, as (stdout, error). Its output goes into the log as well as back to
    the caller, so the record shows what git was actually asked and what it said."""
    exe = shutil.which("git", path=PATH) or "git"
    _log(fh, f"$ git {' '.join(args)}")
    try:
        p = subprocess.run([exe, *args], cwd=checkout, capture_output=True, text=True,
                           timeout=timeout, env=dict(os.environ, PATH=PATH, **GIT_ENV))
    except subprocess.TimeoutExpired:
        _log(fh, f"! git timed out after {timeout}s")
        return "", f"git {args[0]} timed out after {timeout}s"
    except OSError as e:
        return "", str(e)
    for stream in (p.stdout, p.stderr):
        if (stream or "").strip():
            _log(fh, stream.rstrip())
    if p.returncode:
        reason = ((p.stderr or "").strip() or (p.stdout or "").strip()
                  or f"git {args[0]} exited {p.returncode}")
        return (p.stdout or "").strip(), reason
    return (p.stdout or "").strip(), None


def _run(town, rig):
    """The detached runner. Owns the whole job: bring the checkout up to date, then walk
    the declared steps, writing its progress to the state file as it goes.

    Every exit path writes a final state. A job that ends without one is a button that
    stays disabled forever, so the whole body sits under a try/finally."""
    run_dir = _run_dir(town, rig)
    os.makedirs(run_dir, exist_ok=True)
    state_path = os.path.join(run_dir, STATE)
    decl, err = declaration(town, rig)
    st = {"rig": rig, "state": "running", "pid": os.getpid(), "started": time.time(),
          "finished": None, "step": "starting", "label": (decl or {}).get("label") or "",
          "checkout": (decl or {}).get("checkout") or "", "steps": [], "error": None,
          "dirty": [], "pulled": 0, "commits": [], "from": "", "to": "", "branch": ""}

    def save(**kw):
        st.update(kw)
        try:
            _write_json(state_path, st)
        except OSError:
            pass                                   # the job matters more than the report

    def stop(msg):
        save(state="failed", finished=time.time(), error=msg)
        return False

    save()
    # Truncated per run rather than appended to: the panel shows the tail of this file and
    # a tail of the previous run's build is the most confusing thing it could show.
    with open(os.path.join(run_dir, LOG), "w", encoding="utf-8", buffering=1) as fh:
        try:
            _log(fh, f"=== {rig}: {(decl or {}).get('label') or 'run the latest'}")
            _log(fh, f"=== started {time.strftime('%Y-%m-%d %H:%M:%S')}")
            if err or decl is None:
                stop(err or f"{rig} declares no {DECL}")
            elif _bring_up_to_date(town, rig, decl, fh, save, stop):
                _walk(town, rig, decl, fh, save, stop)
        except Exception as e:                     # a runner may not die silently
            _log(fh, f"! the runner failed: {e}")
            stop(f"the runner failed: {e}")
        finally:
            if st["state"] == "running":
                save(state="ok", finished=time.time(), step="done")
            _log(fh, f"=== {st['state']} after {int(time.time() - st['started'])}s")


def _bring_up_to_date(town, rig, decl, fh, save, stop):
    """fetch, compare, fast-forward. True if the tree is now at the remote branch.

    THE ONE RULE IN THIS FUNCTION: it moves the checkout forward or it stops. There is no
    stash here, no `--force`, no `reset` and no `checkout`, and there must never be one.
    A tree that cannot fast-forward is a tree with something in it somebody wants, and a
    button that quietly puts it somewhere else is how a `prefix:` line goes missing out
    of a config file and a rig's bead routing breaks for a day."""
    checkout = os.path.join(_rig_dir(town, rig), decl["checkout"])
    save(step="checking the tree")
    branch = decl["branch"]
    if not branch:
        branch, gerr = _git(checkout, ["rev-parse", "--abbrev-ref", "HEAD"], fh)
        if gerr or not branch or branch == "HEAD":
            return stop("this checkout is not on a branch, so there is no 'latest' to "
                        "bring it to — say which branch in run-latest.json")
    remote = decl["remote"]
    ref = f"{remote}/{branch}"
    save(branch=branch)

    # Read before touching anything. Uncommitted work does not stop a fast-forward on its
    # own — git allows one that does not touch those files — but if git does refuse, this
    # is the list that turns its message into something actionable.
    dirty, _ = _git(checkout, ["status", "--porcelain"], fh)
    save(dirty=[l for l in dirty.splitlines() if l.strip()][:20])

    save(step=f"fetching {ref}")
    _, gerr = _git(checkout, ["fetch", "--quiet", remote, branch], fh)
    if gerr:
        return stop(f"could not fetch {ref}: {gerr}")

    save(step="comparing")
    counts, gerr = _git(checkout, ["rev-list", "--left-right", "--count",
                                   f"HEAD...{ref}"], fh)
    if gerr:
        return stop(f"could not compare against {ref}: {gerr}")
    try:
        ahead, behind = (int(x) for x in counts.split()[:2])
    except (ValueError, IndexError):
        return stop(f"could not read how far this checkout is from {ref}")
    if ahead:
        # Diverged. Not a merge and not a rebase — both are decisions about somebody's
        # commits, and this button is not where those get made.
        return stop(f"this checkout has {ahead} commit(s) that {ref} does not, so it "
                    f"cannot be fast-forwarded. Nothing was changed. Push, rebase or "
                    f"drop them by hand first.")
    before, _ = _git(checkout, ["rev-parse", "--short", "HEAD"], fh)
    if not behind:
        save(step="already up to date", **{"from": before, "to": before}, pulled=0)
        _log(fh, f"=== already at {ref} ({before})")
        return True

    save(step=f"fast-forwarding {behind} commit(s)")
    _, gerr = _git(checkout, ["merge", "--ff-only", ref], fh)
    if gerr:
        # git's own refusal, which names the files it would have had to overwrite. The
        # dirty list is carried beside it because git names only the ones in the way.
        return stop(f"the fast-forward was refused and nothing was changed — {gerr}")
    after, _ = _git(checkout, ["rev-parse", "--short", "HEAD"], fh)
    log, _ = _git(checkout, ["log", "--oneline", "--no-decorate", f"{before}..{after}"], fh)
    save(pulled=behind, **{"from": before, "to": after},
         commits=[l for l in log.splitlines() if l.strip()][:MAX_COMMITS])
    return True


def _walk(town, rig, decl, fh, save, stop):
    """The declared steps, in order, stopping at the first failure. Their output streams
    straight into the log file rather than through a pipe, which is what lets the panel
    show a build's progress while it is still building."""
    checkout = os.path.join(_rig_dir(town, rig), decl["checkout"])
    done = []
    for step in decl["steps"]:
        save(step=step["name"], steps=done + [{"name": step["name"], "state": "running"}])
        _log(fh, f"\n=== {step['name']}: {' '.join(step['run'])}")
        began = time.time()
        env = dict(os.environ, PATH=PATH, **step["env"])
        try:
            p = subprocess.run(step["run"], cwd=checkout, stdout=fh,
                               stderr=subprocess.STDOUT, timeout=step["timeout"], env=env)
            code, why = p.returncode, None
        except subprocess.TimeoutExpired:
            code, why = None, f"timed out after {step['timeout']}s"
        except FileNotFoundError:
            code, why = None, f"{step['run'][0]} is not there"
        except OSError as e:
            code, why = None, str(e)
        secs = int(time.time() - began)
        if why or code:
            reason = why or f"exited {code}"
            done.append({"name": step["name"], "state": "failed", "seconds": secs,
                         "code": code, "detail": reason})
            save(steps=done)
            _log(fh, f"=== {step['name']} FAILED ({reason}) after {secs}s")
            return stop(f"{step['name']} failed — {reason}. The log below is the end of "
                        f"what it printed.")
        done.append({"name": step["name"], "state": "ok", "seconds": secs, "code": 0})
        save(steps=done)
        _log(fh, f"=== {step['name']} ok in {secs}s")
    return True


if __name__ == "__main__":
    # The detached half of this module. server.py spawns it and lets go; it is not a
    # thing to run by hand, but running it by hand is exactly what it does, which makes a
    # failing declaration debuggable without a browser.
    ap = argparse.ArgumentParser(description="run one rig's declared 'latest'")
    ap.add_argument("--run", required=True, metavar="RIG")
    ap.add_argument("--town", default=os.path.expanduser("~/gt"))
    a = ap.parse_args()
    _run(a.town, a.run)
