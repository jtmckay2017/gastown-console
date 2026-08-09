# Gas Town Console

A web admin console for [Gas Town](https://github.com/steveyegge/gastown), the multi-agent
orchestrator. One page that answers *what are my agents doing, what work is queued, and what
needs me* — on a laptop or a phone.

**NOTE: This repo is constantly updated by my town as I give feedback during use.**

Python standard library only. No npm, no pip, no build step. One vendored file — mermaid,
for diagrams in a plan — pinned, hashed and served from `/static`, never a CDN, and fetched
only when a plan you open actually has a diagram in it. See `static/vendor/README.md`.

![Overview](docs/overview-dark.png)

## Try it in 10 seconds

Demo mode serves synthetic data and never runs `gt`, so you can look before you install
anything:

```bash
git clone https://github.com/jtmckay2017/gastown-console.git
cd gastown-console
python3 server.py --demo
# → http://localhost:8099
```

## Use it for real

```bash
./start.sh          # localhost only
```

It reads a live Gas Town workspace via the `gt` CLI. Nothing is configured — it finds your
town at `~/gt` (override with `--town`).

## What's in it

| Tab | What it shows |
|---|---|
| **Overview** | Agents up, rigs, ready work, active hooks, escalations, unread mail · rig health · priority histogram · recently closed · and **Run the latest**: one button per rig that brings that rig's checkout up to date and runs whatever that rig declares "the latest, running" means — build a player and open it, restart a server, whatever it is. Your checkout does not move while agents merge to `origin`, and a build of a stale tree looks exactly like a current one. See [docs/run-latest.md](docs/run-latest.md) |
| **Work** | What is in flight and who holds it; the scheduler's queue with each blocked item's blocker named, the capacity broken out and, in a sentence, why nothing is dispatching; convoy progress; and every ready issue, with live search and source/priority filters |
| **Board** | The same beads as a kanban — columns are beads' own statuses (blocked always among them), plus one derived from the agents' screens: "Being worked", because nothing in Gas Town ever writes `in_progress` and a column keyed on it stands empty while polecats work. Swimlanes are the epic hierarchy, and clicking a card opens its gathered context, proposed plan and acceptance criteria beside the board. Where the console writes: draft a bead, revise the plan on one, link two, mail an agent to go and redraft it, close one with a reason — and, on a console bound to your own machine, read a finished plan and approve it, which puts an agent on it. The same block of actions is on the Plans tab, which is the other place a plan gets read |
| **Plans** | The Board says a plan exists; this is where one gets read. Every bead carrying a proposed plan or acceptance criteria, newest first, and the plan itself at full width with its structure rendered — headings, numbered states, sub-points, tables, fenced code and **mermaid diagrams**, drawn in the console's own palette — instead of dumped as a block. A diagram that does not parse says so where it stands, with its source, and the rest of the plan still reads; the source of any diagram is one press away. It opens on the plans **still worth reading** — everything the store has not closed, plus the closed ones whose document is still the point, because a town finishes most of what it plans and the finished ones bury the live ones, but a closed plan can be exactly the thing you are looking for; filter by status (`bd`'s own words) or by rig, search by title, id or assignee, and the count says how many plans the filters are holding back and why. Send an agent feedback on one — and the console picks who answers it (the agent holding the plan if it is up, else the rig's witness, else the mayor), records that choice on the plan, and asks them for a revised plan rather than code — revise it yourself, close it with a reason the console reads back to you before it commits, or — on a console bound to your own machine — approve it and put an agent on it, all without leaving the plan you are reading; and if an agent rewrites it while you are reading, the page says so and says which parts moved. Above the plan sits **its whole journey** in two stages — settling what to do (filed, research ⇄ plan, decided) and doing it (working, in review, merged) — with the phase it is in now marked, the ones that never applied shown as skipped rather than pending, and the number of times the plan has been revised on the research-and-plan cell, since that loop is what the count counts. The phase words say WHERE a bead is and never what kind of work it is; what kind it is is a badge beside the title, where a `research` label beats the bead's type. Nothing there is a status somebody maintains: every phase is read off a trace something else already writes, and one press prints what each one was read from. It knows the difference between a bead that is in review and one that merged, which the bead itself does not — `gt done` closes it when the work is submitted, not when it lands. Under the plan sits **how it got there**: the decisions recorded against it — including the ones later withdrawn, which is the part a plan itself can never show — and every revision, with a readable prose diff of what each one changed |
| **Backlog** | Each rig's whole plan with its structure intact: epic trees and dependency chains drawn as SVG, what is blocked and behind what, and why every closed bead closed |
| **Agents** | Every agent in town — including the deacon's dogs and anything else holding a session — grouped by what it is actually doing, read from its screen: working, input staged, assigned, idle, done, parked, not started, stopped |
| **Mail** | Inbox, plus compose with address autocomplete and voice dictation |
| **Activity** | The `gt trail` event feed |

Dark and light themes, auto-refresh, and a layout that works on a phone.

<p align="center">
  <img src="docs/mobile.png" width="290" alt="Mobile layout">
  <img src="docs/overview-light.png" width="520" alt="Light theme">
</p>

## Why it's built this way

`gt status` takes several seconds, and concurrent `gt` calls contend on the Dolt server. So
the server **never shells out on the request path**. A background scheduler refreshes each
panel on its own cadence into a cache, and HTTP always serves that cache — requests answer in
single-digit milliseconds no matter how slow the CLI is. Panels carry their own age, and a
failed refresh keeps the last good data rather than blanking the panel.

The Agents tab does not trust `gt`'s `state` field, because it means "has a bead on its hook"
rather than "is doing something" — a mayor executing tool calls for an hour reads `idle`. So
activity is derived from the agent's tmux pane instead, on the same background scheduler. That
also makes the console the first thing in the town that spots a *stranding* — a finished turn
with an answer still sitting unsent in the input box — without somebody having to go and look.

## Security

The console is **read-only except for an allowlist of writes**, and there is no shell
passthrough and no command palette:

| Write | What it runs | Where |
|---|---|---|
| `POST /api/mail` | `gt mail send` | anywhere |
| `POST /api/bead-new` | `bd create` in the rig's own beads repo | anywhere |
| `POST /api/bead-edit` | `bd update` — title, type, priority, and the four long fields | anywhere |
| `POST /api/bead-link` | `bd dep add`, or `bd update --parent` | anywhere |
| `POST /api/bead-review` | `bd comment` — a review of a plan, each note quoting the passage it is about | anywhere |
| `POST /api/plan-answer` | `bd comment` — your answers to the questions a plan asks, each carrying the options it offered | anywhere |
| `POST /api/bead-close` | `bd comment`, then `bd close --reason` — one plan, with what kind of closure it was | anywhere |
| `POST /api/plan-respond` | `bd comment` — who was sent to answer a review, and the work order they were sent | anywhere |
| `POST /api/dispatch` | `bd comment`, then `gt sling` | **your own machine only** |
| `POST /api/run-latest` | `git fetch`, `git merge --ff-only`, then the rig's declared steps | **your own machine only** |

**Nothing deletes.** There is no delete, no reopen and no unlink, and closing is the only
status this console can set. `run-latest` never stashes, forces, resets or checks out
either: a tree it cannot fast-forward is left exactly as it was, and it says why.

Every edit is optimistic: the request carries what the console had, the server re-reads the
bead, and a field somebody else moved in the meantime is **rejected and shown**, never merged
and never overwritten. Agents rewrite these beads continuously, so a last-write-wins Save
would quietly drop their work. The Board and the Plans tab both open these forms; they are
the same endpoints and the same one implementation of that check, reached from two places.

Sending mail nudges the recipient agent awake, and Gas Town agents typically run with
permission checks disabled — so treat the compose box as "start an autonomous agent", not
"send a chat message".

Sending a review dispatches a response, and it does it **by mail rather than by slinging**.
The console picks who answers — the agent holding the plan if it is running, else the rig's
witness, else the mayor — records on the plan who it picked and why, and wakes them with a
work order asking for a *revised plan*: answer the notes, raise a structured question rather
than guess, write no code. That channel is the point. Mail cannot put a bead on a hook, so
there is no path from reviewing a plan to somebody implementing it; approving a plan is
still a separate, deliberate press on a console bound to your own machine.

`bead-review` is the smallest of them and adds nothing to what the console can destroy: a
comment is append-only, it touches no field an agent or an operator writes a plan in, and it
is bounded by the same two checks as every other bead write — a rig the console has read a
backlog for, and a bead that rig's backlog carried. It is how the Plans tab's markup gets
recorded: several notes in one pass, one comment, and the mail that wakes the agent is the
send that already existed.

### Closing a plan does not hide it

`bead-close` exists because a plan was lost to the alternative. A diagnosis bead whose whole
deliverable was its analysis was closed by the agent that wrote it — correctly, its work was
finished — and the Plans tab, which opens on plans that are not closed, swallowed the
document. A status tracks whether **work** is outstanding; it says nothing about whether the
**document** still matters, and that tab is an index of documents.

So closing asks what kind of closure it is: *superseded* (and by which plan — it points at
its successor, and the successor points back), *delivered*, *still worth reading*, or
*abandoned*. The first and third stay in the reading list; the other two file the plan away
with its reason intact. It is one field — the kind goes on the first line of `close_reason`,
so `grep '^CLOSED:'` finds every filed closure and no schema changed — and one good default:
anything unfiled stays in the reading list for a few days, because almost every bead in a
town is closed from a terminal and being wrong in that direction costs a row in a list rather
than somebody's morning.

The reason gets **one confirming pass** before it commits. You write it, press once, and the
console reads it back — "you mean ba-40 carries this now" — with the kind it inferred already
picked. Press again and it is closed. The first press writes nothing at all. What reads your
sentence is a word matcher and not an agent, so the page says which word it went on and the
correction is a select away. Nothing is deleted: the plan, its revisions and its decisions
stay where they are, and the closure joins them as a decision of its own — which is usually
the question somebody has six weeks later, not *that* it stopped but *why*.

### Approving a plan starts an agent

The last row of that table is different in kind from the others: `gt sling` spawns a fresh
polecat that will work the bead, write code and open a merge request. So it can merge code,
and it is fenced accordingly.

- **Your own machine only.** Bound to anything but the loopback, the endpoint does not exist
  (`404`) and the button is never drawn. Check it without trusting the page:
  `curl -s http://…/ | grep gt-dispatch` prints `content="on"` or `content="off"`, and the
  startup banner says which console you started.
- **You approve the plan you read.** The approval carries the bead exactly as it was on
  screen; if an agent has rewritten any of it in the meantime the dispatch is refused, tells
  you which field moved, and shows you what it says now.
- **The approval is on the bead before anything runs** — a `bd comment` with the time, the
  target, a sha256 of everything approved, and the plan text as it was read. If the sling then
  fails, that goes on the record too. There is no per-user login here, so it names the machine
  and the OS user rather than pretending to name a person.
- **One at a time.** A bead already approved, already on a hook, or with no plan written on it
  takes a second deliberate press with the reason on screen. There is no auto-approve, no batch
  approve, and nothing on a timer — by design, permanently.

Binding beyond localhost auto-generates a token:

```bash
./start.sh --lan     # binds 0.0.0.0, prints a URL carrying the token
```

Even so, prefer a private network overlay (Tailscale, WireGuard) over exposing this to a LAN
you don't control. The token is a speed bump, not authentication — which is exactly why the
console *drops* the dispatch write there instead of putting the token in front of it.

## Requirements

- Python 3.9+
- [Gas Town](https://github.com/steveyegge/gastown) (`gt` on your `PATH`) — except in `--demo`
- macOS or Linux

## Options

```
python3 server.py [--port 8099] [--bind 127.0.0.1] [--town ~/gt]
                  [--token TOKEN] [--no-auth] [--demo]
```

`?theme=dark` or `?theme=light` forces a theme, which is handy for a wall display.

## Not affiliated

An independent companion tool. Not affiliated with or endorsed by Gas Town or its authors. It
talks to the `gt` CLI's JSON output and contains none of Gas Town's code.

## License

MIT — see [LICENSE](LICENSE).
