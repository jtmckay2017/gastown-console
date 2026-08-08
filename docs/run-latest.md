# Run the latest

One button per rig on the Overview tab: bring that rig's checkout up to date, then run
whatever *that rig* means by "the latest, running" — build a player and open it, restart a
server, whatever it is.

It exists because of a fact that has no screen anywhere else. Agents merge to `origin` all
day; your checkout does not move on its own. A build of a tree ten commits behind looks
exactly like a current one, right up until the bugs you filed against it turn out to have
been fixed an hour before you played it. That happened on 2026-08-08 and cost a session
(gc-7xg).

## The convention

Nothing in the console names a rig or knows what any of them build. A rig **declares**
what its latest means, in a `run-latest.json`, and the console reads the declaration.
Adding a third rig is a file in that rig — there is no console change, ever.

The file may live in either of two places, searched in this order:

| Path | Whose fact it is |
|---|---|
| `~/gt/<rig>/run-latest.json` | **the machine's.** Not in any repo. Wins if present. |
| `~/gt/<rig>/mayor/rig/run-latest.json` | **the rig's.** Shipped in the rig's own repo, so every checkout on every machine has it. |

The panel names which one answered, under the row's fold. A file that is present but
malformed stops the search where it is rather than quietly falling through to the other —
fixing a typo for twenty minutes while the console reads a different file is not a thing
anyone should have to discover.

```json
{
  "label":    "Build and play the latest",
  "note":     "takes about four minutes",
  "checkout": "mayor/rig",
  "remote":   "origin",
  "branch":   "main",
  "steps": [
    {"name": "build",  "run": ["./verify.sh", "build"], "timeout": 2400},
    {"name": "launch", "run": ["open", "Builds/macOS/Zombie_Prototype-main.app"]}
  ]
}
```

| Key | |
|---|---|
| `label` | the words on the button. Default: "Run the latest". |
| `note` | one line printed beside the button, before it is pressed. Optional. |
| `checkout` | the tree to bring up to date, relative to the rig directory. It may not climb out of it — the button belongs to one rig and moves that rig's tree. **Optional when the file itself is inside a checkout**, where it means "this tree". |
| `remote` | default `origin`. |
| `branch` | default: whatever branch the checkout is on. |
| `steps` | run in order, in the checkout, after the fast-forward. Each is a `name` and a `run` argv — no shell, so nothing to quote and nothing to inject. Optional `timeout` (seconds, default 1800) and `env`. |

The runner's environment carries `GT_CONSOLE_PORT` and `GT_CONSOLE_BIND`. That is the
whole of what the console tells a step about itself, and it exists for one case — see
"Restarting the console" below.

## What the console does, and what it refuses

Every run is the same four moves, and the first three belong to the console rather than to
any rig, because the safety in them must be written once:

1. **Read the tree.** Uncommitted files are noted, not judged.
2. **Fetch** the declared remote and branch.
3. **Compare.** If your checkout has commits the remote does not, it has *diverged* — the
   run stops there with a message and nothing changed. Merging or rebasing somebody's
   commits is a decision, and this button is not where decisions get made.
4. **`git merge --ff-only`.** Git itself refuses if an uncommitted edit would be
   overwritten; that refusal is reported with the files named, and nothing is changed.

Then the declared steps, in order, stopping at the first failure.

**It never stashes, forces, resets or checks out.** A tree it cannot move forward is left
exactly as it was, and it says why. This is not caution for its own sake: on 2026-08-08 a
stash that looked harmless dropped a `prefix:` line out of a `.beads/config.yaml` and
broke a whole rig's bead routing. Assume every uncommitted file is load-bearing.

The panel shows what it did — commits pulled and their subjects, each step's verdict and
duration, and the end of the log, which is where you read a build failure without opening
a terminal.

## Restarting the console

The `gastown_console` rig's own declaration restarts the console you are reading. That
works, and it works structurally rather than by luck:

* The POST does not run the job. It writes a claim and spawns a **detached runner** — its
  own process, in its own session, not a child of the server.
* Every byte of the run's state is on disk (`~/gt/<rig>/.runtime/run-latest/`), not in the
  server's memory.

So the old server dies mid-job, the runner carries on, records the result, and the **new**
server reads the same two files and shows the finished run — including the restart step
that ended the process which started it. The page's next poll fails for one beat and then
lands on the new server.

`start.sh` reads `GT_CONSOLE_PORT`, so the restart lands on the port the console was
actually on rather than on the default.

## Safety

Same posture as approve-and-dispatch, because this builds and launches a binary:

* **Loopback only, and absent rather than disabled.** Bound anywhere but `127.0.0.1`,
  `run-latest` is not in the server's allowlist (the POST is a 404, like a route nobody
  wrote) and the `latest` read carries `local: false`, so the buttons are never built. The
  startup banner says which of the two consoles you are running, out loud.
* **Only a rig the console has already read a status for**, and only a declaration that
  parses. A crafted `rig` has nothing to reach.
* **One run per rig at a time.** A second press is refused and says so; the button is
  drawn disabled with the reason beside it in words.
* **Demo runs nothing, ever.** `latest.start()` refuses on its first line under `--demo`.
