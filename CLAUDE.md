# Gas Town Console — agent guide

A single-page web console over the [Gas Town](https://github.com/steveyegge/gastown) `gt` CLI.
Two constraints define this project. Both are easy to break with a change that looks like an
improvement, so read them before you touch anything.

## Hard constraint 1: Python standard library only

No pip, no npm, no build step, no bundler, no framework — server and front end alike.

The whole value proposition is `git clone && python3 server.py --demo`. A dependency breaks
that even when it makes some code nicer. This is not negotiable for a "nicer HTTP framework",
a template engine, a JS build, or a CSS toolchain. If you find yourself wanting one, write the
twenty lines by hand instead.

Runtime floor is Python 3.9 and a modern browser. `static/app.js` is one plain `<script src>`,
not a module; `static/app.css` is hand-written CSS with custom properties.

### The one carve-out: vendored static assets — `static/vendor/`

**Amended 2026-08-08 by the operator, directly.** He was asked whether to vendor mermaid for
diagram rendering in the Plans tab and said: *"i dont mind vendoring. as long as it is safe
code and ships well"*, then *"Approve we need this to be a good app."*

A committed static file is not the thing this constraint was written against. It breaks no
install step, needs no toolchain, and survives `git clone && python3 server.py`. What the
constraint protects is the *absence of a build*, and a vendored file honours that — the clone
still installs nothing.

So a vendored asset is permitted when ALL of these hold, and a change that breaks any one of
them breaks the constraint above:

* **Pinned, hashed and provenanced** — an exact version, committed, never fetched at run time,
  with its source URL, its SHA-256 and (where upstream publishes one) the tarball's own
  integrity hash recorded beside it, plus the script that checks the whole chain. A vendored
  file whose provenance nobody can check is worse than a dependency.
* **Served locally from `/static`. Never a CDN.** This is a localhost tool: a CDN is both a
  privacy leak and an outage waiting to happen, and "works with the network off" is an
  acceptance criterion, not a nicety. The bundle itself must ask the network for nothing
  either — no `import()`, no `fetch`, no XHR — and that is checkable with `grep`.
* **Loaded lazily** if it is large, so panels that do not need it do not pay for it. Mermaid's
  3.4&nbsp;MiB is not paid on page load, or by a plan with no diagram in it, or by an operator
  who never opens one: `mermaidReady()` fetches it on the first mermaid fence.
* **Not trusted with the page.** Mermaid emits a *string of SVG*, which is markup with
  `<script>` in its vocabulary — so it goes through this console's own allowlist and into a
  shadow root rather than into `innerHTML`. See the "diagrams" section of `app.js`, and the
  security section below. Anything vendored that produces markup inherits this obligation.
* **One file.** A second one is a design decision that needs a human, exactly like a new write
  endpoint is. `static/vendor/README.md` says so at the top, where somebody adding one will
  read it.

Anything failing those is still a hold, and the refinery should hold it. A CDN link, an
unpinned file, or one with no recorded hash is exactly what constraint 1 exists to stop.

Hand-write it when hand-writing is reasonable — the markdown renderer is hand-rolled and
stays that way. Vendor when it plainly is not: mermaid is 3.4&nbsp;MiB of layout algorithms and
writing it by hand is not an engineering trade, it is a joke.

**What is actually in `static/vendor/` is mermaid, and it is the only third-party code here**
(gc-8v0). The operator asked for diagrams in plans and approved the cost in the same breath,
because the work heading for the Plans tab is state machines, data models and netcode, all of
which are diagrams before they are code — and every renderer for one is somebody else's code.
Server-side was rejected on this same constraint: `mermaid-cli` needs Node and Puppeteer,
which is a headless browser inside a tool whose whole virtue is the standard library.

*Why this section exists:* the refinery refused to merge the mermaid MR because the constraint
as written forbade it, and refused to accept the mayor relaying the operator's approval —
correctly, since the doc reserved that call for the operator. The judgement was right and the
document was stale. Amending it is the fix; overriding it would not have been.

## Hard constraint 2: never shell out on a *read* path

`gt status` takes seconds, and concurrent `gt` calls contend on the Dolt server. Every read
here is polled every eight seconds by every open tab, so a slow one is not slow once — it is
slow forever, on everyone's page at the same time. So:

- A background scheduler thread (`scheduler()` in `server.py`) refreshes each panel on its own
  cadence into `_cache`. Cadences live in the `READS` table — that table is the single place a
  read is declared: name → (source, refresh interval). A source is normally `gt` argv; it may
  also be a callable returning `(data, error)`, for a read that is not a `gt` call at all (the
  `models` panel, see `models.py`; the `panes` panel, see `panes.py`; the `flight` and
  `backlog` panels, see `flight.py` and `backlog.py`; the `history` panel, see
  `history.py`; the `questions` panel, see `questions.py`) — or for one that is a `gt` call plus a
  judgement about what it means (the `queue` panel, see `queued.py`). Adding a read means
  adding a row here, nowhere else — a read that does not fit the `gt`-argv shape is a
  callable, not a second table.
- HTTP handlers **only read memory the scheduler filled** — never a subprocess, never a file,
  never anything that can be slow. `GET /api/snapshot` returns every panel plus its age;
  `GET /api/panel/<name>` returns one panel in the same shape — the UI uses `/api/snapshot`,
  `POST /api/mail`, `/api/panel/watch` for the live terminal view, which wants a faster
  poll than the page render, and `/api/panel/history` once, when a plan is picked, so a
  lease that did not exist when the last snapshot was taken is not eight seconds of
  "reading…" under a plan somebody just chose. `GET /api/bead?rig=&id=` is the one handler that serves
  something that is not a panel: one bead's long prose for the Board tab's planning pane,
  out of a dict the `backlog` refresh filled in the same pass that built the panel (see
  `backlog.py`). It is a two-string dict lookup and it obeys the rule for the reason the rule
  exists — the rule is about slow work on a request path, and there is none here. Carrying
  that prose in the snapshot instead would have doubled the largest panel on every poll to
  serve a pane that reads one bead at a time; the measurement is in that file.
- `?fresh=1` does **not** block — `mark_due()` just sets panels due, and the scheduler picks
  them up a beat later. The UI compensates by re-polling (see `#refresh` in `app.js`).
- `?watch=<session>` is the same idea one step further, and one of the only two pieces of
  server state the front end can set: it renews a **lease** naming the tmux session an
  operator has a live terminal view open on (`panes.watch()`), and the scheduler captures
  that one pane at a fast cadence.
  The handler writes a dict entry and returns; the capture stays on the scheduler like every
  other slow thing. A lease expires on its own, so a closed panel, a backgrounded tab and a
  crashed browser all stop the capture the same way — by no longer asking.
- `?plan=<rig>/<id>` is the other one, and the same shape for the same reason
  (`history.watch()`, gc-tmj): it names the plan the Plans tab has open, and the scheduler
  reads that one bead's version history and decision record. It is the most expensive read
  in the console — over a second and several megabytes of `bd history` for ONE bead — which
  is exactly why it may not run for every plan in town on a cadence, and exactly why it is
  free when nobody is reading one. Two leases at a time here against the watch view's three,
  because a lease here is two `bd` calls where one there is a `capture-pane`.
- A failed refresh **keeps the last good data** and attaches an error (`refresh()`), so a
  transient `gt` hiccup never blanks a live panel. Panels carry their own `age`; the UI shows
  the oldest.
- `POOL` is a 3-worker `ThreadPoolExecutor` on purpose. Raising it increases Dolt contention.

Any change that makes a **read** handler block on a subprocess is wrong, no matter how fast it
looks on a quiet town. Measure on a busy town, not yours. The rule is about slow work, not
subprocesses specifically — `models.py` reads the filesystem rather than shelling out,
`panes.py` shells out to `tmux` rather than to `gt`, and `flight.py` shells out to `bd`; all
three live behind the same scheduler for the same reason. `panes` costs one `capture-pane` per
session in town and `flight` one `bd list` per beads repo, which is milliseconds each and still
has no business on a request path. `queue` is a single `gt scheduler status`, which takes one
to three seconds on a *quiet* town — the plainest case in the table for the rule, and a read
whose whole job is to be trustworthy when the town is not quiet. `watch` costs one
`capture-pane` for each session under
lease — never more than `panes.MAX_WATCHED`, and none at all when nobody is watching, which is
nearly always. `backlog` is the heaviest of the lot *per pass* — a whole `bd list --all` per beads repo —
which is why it runs on the slowest cadence in the table and trims hard before it caches.
`questions` is the one read that spends nothing of its own on the *scan* — it reads the
prose the `backlog` refresh already fetched and kept beside its panel — and everything it
does spend is the `bd comments` under it, which is why only beads that actually carry a
question are asked and never more than `questions.MAX_ASK` of them in a pass, with what
was skipped said on the page rather than left to look like nothing waiting.
`history` is the heaviest *per bead* and the reason the second lease exists: `bd history` on
one bead is the whole issue at every commit in that rig's database since the row existed —
1030 entries and 5.5MB for a bead with two real versions — so it is deduped down to a few
kilobytes before it is cached, and it is never asked for a plan nobody has open. `mq` is
the smallest, and the only read here that draws no panel at all: one `gt mq list` per rig,
1.4s for this town's two, and it exists solely so the Plans tab's journey strip can tell a
bead that is in review from one that merged — a distinction `gt done` destroys by closing
the source bead at submission time (gc-ovv). `latest`
is the cheapest — two small JSON files and a seek to the end of a log per rig, no `gt`, no
`bd`, no Dolt — and it runs at the *fastest* cadence in the table anyway, for the opposite
reason to everything else here: it is the one panel somebody sits and watches, because it
is the progress of a build they just started.

`refresh()` is called only from the scheduler pool, and it returns immediately under `--demo`
so no read path can shell out — or touch a real transcript, or a real tmux socket, or a real
beads repo — with fixtures loaded.

**Writes are the other shape and they are allowed to block.** `POST /api/mail`, the seven
bead writes (`edit.py`, `review.py`, `answers.py`, `close.py`, `respond.py`) and the
dispatch (`dispatch.py`) call `gt`/`bd` on the request thread on
purpose. A write happens when somebody presses a button, it is one call rather than a poll, and
it has to be synchronous: the operator is owed an answer about whether it landed, and a write
queued onto the scheduler could not give one — it would be exactly the fire-and-forget the
feature exists to rule out. That is a licence for a POST and for nothing else. If you find
yourself wanting a GET to shell out, you want a scheduler entry.

`run-latest` is the exception inside that exception, and it is worth being exact about
what it does and does not bend. The handler does no slow work at all — it validates, writes
a claim file and spawns a **detached runner**, then returns. It is a POST rather than a
scheduler entry because a human pressed a button and is owed an answer about whether it
started; it does not block, because the *result* is a twenty-minute Unity build and no
answer that takes twenty minutes is a response. So "it started" is the synchronous answer,
and the `latest` read is where it finishes. That is also what makes the console able to
restart itself — see latest.py.

The dispatch is the longest of the blocking ones by far — `gt sling` spawns a polecat and
boots a rig, and it is allowed three minutes. That is deliberate: the worst answer this console can give is "it
failed" about a dispatch that actually ran, so on a timeout it says it does not know, rather
than guessing at the cheaper-sounding half.

Every place that spawns a subprocess (`refresh()`, `send_mail()`, `edit.py`, `review.py`,
`answers.py`, `close.py`, `respond.py`, `dispatch.py`, `latest.py`, and `panes.py`/`beads.py`
beneath them) is demo-guarded. Keep it that way.

## Hard constraint 3: nothing is reachable by mouse only

The operator reads this console on a phone. A hover is not available there, a hover is not
available to a keyboard, and a hover was never available to a screen reader — so anything
that only a hover can reach is not in the console at all. This is a constraint like the two
above it: check a change against every line here before you claim it is done.

- **No information is hover-only.** Hover is an enhancement, never the only path to content.
  Whatever a hover reveals must also be reachable by tap, by keyboard focus, or by an
  always-visible control. A `title=` attribute is a hover; so is a `<title>` in SVG.
- **Truncation requires a recovery path**, and a native tooltip is not one. If text is
  clipped, there is a discoverable, non-hover way to read all of it. Three shapes of that
  answer are already here, so copy one rather than inventing a fourth: a row that clips and
  expands (`expandRow()` in `app.js` — or `beadRow()`, which predates it, with the whole
  prose under the fold); a card that clips and opens a pane (`.bcard-title` →
  `paneHtml()`); a diagram node that clips and reads out (`graph.py` `_node()` →
  `paintRead()` in `app.js`). Where something still clips, the CSS rule says which of
  those is its recovery path — keep that comment true. A **review note** is the first
  shape once more (gc-ljj) rather than a fifth: a highlighted passage is a colour, so the
  note card under the block repeats the quote in words, in a box that scrolls and carries
  `tabindex="0"`, and the "Comment on this" control that puts one there is drawn plainly
  in markup mode rather than appearing under a pointer. A `.prose-box` is the far side of
  the first shape: it scrolls rather than clips, and carries `tabindex="0"` so that
  scroll belongs to the keyboard too, not only to a wheel. A **mermaid diagram** is the
  first shape again rather than a fourth (gc-8v0): the picture is `role="img"` with a name
  in a box the keyboard can scroll, and the **Diagram source** button under it is the
  expander — which is also the answer for anything mermaid puts in an SVG `<title>`, since
  that content is in the source too and the button is not a hover.
- **Keyboard reachable, and visibly so.** Every interactive element is focusable and
  operable without a mouse, with a focus indicator. `:focus-visible` in `app.css` is the
  floor for anything nobody styled. Expanders carry `aria-expanded` and `aria-controls`, and
  focus survives the 8s refresh that rebuilds the markup under it — `paint()` restores
  `document.activeElement` for every panel built on `expandRow()`, `renderBacklog()` and
  `renderBoard()` do it for the older three, `renderMap()` restores the focused node, and
  `renderPlans()`/`paintPlansDoc()` restore the index row, the action button and the
  scrollable `<pre>` alike.
  That is the standard to match, not exceed. `paint()` restores the panel's scroll
  position for the same reason: a card that jumps back to its first row every eight
  seconds is unreadable by anyone who cannot re-find their place at a glance.
  **A restore may never move the page** (gc-tf5), which is why all ten of them go
  through `restore()` and none calls a bare `focus()`. A plain `focus()` scrolls its
  element into view, and a *restore* is precisely the case where nobody asked to go
  anywhere: the element has not moved, and the operator may have scrolled a long way
  from it. A scrollable block carries `tabindex="0"` because of the rule above it, so
  tapping a diagram to drag it sideways focuses it — and every repaint then dragged the
  page back down to that diagram, 2,390px on the demo's own fixture and again eight
  seconds later. The three places focus is moved because somebody *asked* — the map's
  arrow keys, the history jump, a form opening — still scroll, and must.
- **Many stops or one stop with arrows, never a wall.** A list of controls is fine. Seven
  hundred tab stops between the filter box and the next section is not: the map gives one
  stop per diagram and walks the beads inside it with the arrow keys (roving tabindex —
  `mapRoving()`/`mapFocus()`), and says so in words on the page.
- **Touch targets.** Real tap targets, not hover-only affordances, and comfortably hittable
  on a phone — the `max-width: 760px` block grows the rows, the chips and the icon buttons
  for exactly this. An **option on an open question** is the most deliberate case of it
  (gc-cgp): it is a full-width button that grows again under 760px, because the whole
  feature is "clear three decisions from the sofa". It is a button and not a radio input on
  purpose — see the note on `PL_ATTRS` — and what it means is told three ways, none of them
  the colour alone: a filled mark, a border, and `aria-pressed`. The recommendation carries
  the *word* "Recommended", not a highlight somebody has to be taught to read.
- **Contrast and theme.** Legible in **both** themes; there is a toggle and both are used.
  Colour is never the only carrier of meaning: a blocked bead is red *and* dashed *and*
  flagged (`graph.py` `_node()`, `.g-block` in `app.css`), and every status dot sits beside
  the same status in words. **The topbar's three service chips were the one place this was
  never applied** (gc-5x4), and they are the most important state in the console — every
  tab, every page. A stopped daemon differed from a running one by a six-pixel dot changing
  colour and by a pid *disappearing*, which is the one change a reader never notices; the
  operator parked his town and could not tell from the page that he had. The chip carries
  the word now — `daemon stopped` / `daemon running pid 57243` — and the colour is
  reinforcement. Three states and not two: before the `status` read lands it says so,
  because "stopped" about a service nobody has looked at is the same optimism pointed the
  other way. **The greyscale test is the check**: turn the page monochrome and every stop
  on it must still be a sentence.
- **A count may not imply liveness unless it counts what is alive** (gc-5x4). This is that
  rule applied to numbers rather than to colour, and it is the same failure the Agents tab
  already fixed once — `renderKpis` carries the note that "counting gt's `state='working'`
  here was the same lie in a bigger font". The Rigs card said "13 polecats" with zero alive:
  thirteen registry identities whose sandboxes and sessions were gone. Counts say what they
  count — `2 of 16 polecats up`, and `0 polecats registered` where gt named no agents to
  count. The same applies to a fallback: the dog pack is trusted when the pane read is
  empty, because an empty pane read is usually the console's problem — but not when the
  status read says tmux is stopped, which is the town's.
- **Screen-reader sanity.** Meaningful names on controls and diagrams. An SVG gets a role and
  an `aria-label` — but note `role="img"` makes its children presentational, which is why the
  figures are `role="group"` now that the nodes inside them are controls. Decorative glyphs
  are `aria-hidden`.

## Every `bd` call runs in the rig's directory — always

Every rig keeps its **own** Dolt database, and `bd` chooses one from the directory it runs in.
`bd list` run from the town root therefore returns an **empty list** for a rig's beads, with no
error and no warning — which is indistinguishable from an empty backlog and has already cost
this town once (hq-rin). So every `bd` call goes through `beads.py`, which passes `-C repo`
*and* `cwd=repo` and owns the only definition of where a rig's beads live. Do not assemble a
`bd` argv anywhere else, and treat a repo that answers with nothing as suspicious rather than
as empty — `backlog.py` reports it as an error instead of drawing a rig that planned nothing.

The writes make this sharper, not looser. A read against the wrong database answers "nothing";
a *write* against the wrong database puts somebody's bead in it. So `edit.py` resolves the repo
from `beads.repos()` by exact rig label and refuses a rig that does not resolve, rather than
falling back to the nearest database — and `beads.write()` is the same one door with the same
two flags on it.

## Security posture

Read-mostly, with a **write allowlist** — `WRITE_ACTIONS`; `do_POST` refuses anything not in
it. There is no shell passthrough and no command palette. That is a deliberate design, not an
unfinished feature.

| Action | Runs | Owned by | Where it is reachable |
|---|---|---|---|
| `mail` | `gt mail send` | `send_mail()` in `server.py` | anywhere the console is |
| `bead-new` | `bd create` in the rig's own repo | `edit.py` | anywhere |
| `bead-edit` | `bd update` — title, type, priority, description, design, acceptance, notes | `edit.py` | anywhere |
| `bead-link` | `bd dep add`, or `bd update --parent` | `edit.py` | anywhere |
| `bead-review` | `bd comment` — a human's markup of a plan, each note quoting its passage | `review.py` | anywhere |
| `plan-answer` | `bd comment` — a human's answers to the questions a plan asks, each carrying its options | `answers.py` | anywhere |
| `bead-close` | `bd comment`, then `bd close --reason` — one plan, filed as one of four kinds of closure | `close.py` | anywhere |
| `plan-respond` | `bd comment` — who was sent to answer a review, why that role, and the work order they were sent | `respond.py` | anywhere |
| `dispatch` | `bd comment`, then `gt sling` | `dispatch.py` | **the loopback only** |
| `run-latest` | `git fetch`, `git merge --ff-only`, then the rig's declared steps | `latest.py` | **the loopback only** |

Two *surfaces* open these forms — the Board tab's pane and the Plans tab — and that is a
front-end fact, not an eighth and ninth endpoint. `HOSTS` in `app.js` is the whole of the
difference between them (which element the form paints into, what repaints around it,
which bead it opens on, and the words on its five buttons); everything below it — what is
sent, what a conflict is, how a refusal is spoken — is one implementation that does not
know which tab it is on. Keep it that way: a second copy of the conflict handling is a
second thing to get wrong about somebody else's writing.

**The sixth row is the smallest thing in this table and it is still a decision** (gc-ljj).
`bead-review` appends ONE comment carrying the operator's markup of a plan — several notes,
each quoting the passage it was written against. It is in this table rather than beside the
two loopback-only rows because it adds nothing to what the console can destroy: a comment is
append-only, it touches no field an agent or an operator writes a plan in (which is also why
it cannot invalidate `dispatch`'s pin the way a write to `notes` would), and it is bounded by
the same two checks as the three above it — a rig the `backlog` read carried, and a bead that
rig's block carried. It starts nothing: the mail that wakes the agent is the send that
already existed, posted separately and second, so "a review reached somebody" is still the
one write that has always meant that. Read `review.py`'s header before touching the format —
`history.py` parses it back, so it is a contract between two files rather than a string.

**And the seventh is the sixth's twin** (gc-cgp). `plan-answer` appends ONE comment
carrying the operator's answers to the questions a plan asks him — each one with the
question as it was asked, every option the agent offered, and the one he took. It is in
this table for word-for-word `bead-review`'s reasons: append-only, no field an agent or an
operator writes a plan in, bounded by the same two checks, and it starts nothing (the mail
that wakes the agent is the send that already existed, posted separately and second).

It is a SEPARATE endpoint from `bead-review` and not a second shape inside it, because it
is a separate record. A review note is *{passage, what I think of it}*; an answer has to
carry what else was on the table, which is the whole point of writing it down — six weeks
later nobody asks what he said, they ask what was rejected and why. Two records, two
parsers, one owner each: `review.py` and `answers.py`, both read back by `history.py`. The
line that opens an entry (`[n] <field>`) is shared and lives in `review.head_of()`; a
second spelling of it is the divergent-copies failure this town keeps paying for.

**The eighth row is the one this document used to say would never be here** (gc-43d), and
reversing an absence needs the same weight as declaring one. The operator asked for it in
as many words — "how do i close a plan in the console? like one we dont need. it should
analyze my close reason and confirm and add as a revision history" — which is exactly the
sign-off the paragraph below reserves this call for. What the old note said was that
"closing one is a claim about work that the console cannot verify", and that is still true:
so this endpoint does not make the claim. It records the OPERATOR's claim, in their own
words, with a kind attached, and everything in `close.py` is about making that record worth
having. It is in this table rather than beside the two loopback-only rows because what it
can do to a machine is nothing — one bead's status, one appended reason, one comment. It
cannot delete, cannot reopen, cannot touch a field a plan is written in, and starts nothing.

What made it a design decision rather than a feature is the OTHER half of that bead, and it
is in the Plans tab section below rather than here because it is not about the endpoint at
all: **a closed plan may still be the document somebody needs, so closing must not mean
hiding.** A close button wired straight to `bd close` would have shipped the bug it was
asked to fix.

**The ninth row closes the planning loop, and WHERE IT SITS IN THIS TABLE IS THE WHOLE
DESIGN** (gc-v9x). The operator, an hour after sending his first review: *"when i submit a
set of comments it should auto dispatch to whatever role is best suited to spin up a
response, including any new open questions"*. He was right that nothing did. A review
posted a comment and mailed whoever was in the To box — in practice the mayor — and no
agent watched for it; everything else on the Plans tab had a mechanism and the *response*
did not.

So `plan-respond` appends ONE comment saying who was sent to answer the review, why that
role, and the work order they were sent. It is in this table rather than beside the two
loopback-only rows for `bead-review`'s reasons exactly — append-only, no field a plan is
written in, the same two checks — and it is there **because it cannot make a bead
dispatchable**, which is the argument rather than a detail of it. (It said "because it does
not sling" until 2026-08-12; see the correction four paragraphs down. What it starts is
review-only and enumerated in a test — the property was never "no subprocess", it was
"nothing here can become an implementation".)

The obvious build was to reuse `dispatch` and put "please only revise the plan" in the
message. That is the bug this bead was filed *about*. Two hours before it was written a
polecat picked up zombie-prototype-zj3 and began implementing a decision the operator had
not made — "why did it start before it was planned?" — which is hq-y1te, a P0 that was
still OPEN when this shipped. `gt sling` hooks the bead and attaches `mol-polecat-work`,
whose steps are branch, implement, test, submit; a sentence asking it not to would lose,
and hq-y1te says why in one line: *the bead's text already said nothing built until he
picks, and that did not stop anything, because prose is not a mechanism.*

Mail is a mechanism. It wakes an agent and hands it a message; it does not hook a bead,
attach a formula, spawn a polecat or make anything dispatchable. So "the response is a
revised plan, not code" and "a bead awaiting the owner is not implemented as a side
effect" are **structural** here rather than asked for politely — there is no path from
this endpoint to an implementation, whatever the responder makes of the message. Two more
reasons, either sufficient on its own: `dispatch` is loopback-only and permanently so, and
the operator reads plans on a phone, so a responder built on it would silently do nothing
for every review written from the sofa; and gc-ljj already settled that the wake after a
review is `POST /api/mail`, posted separately and second, so waking an agent stays the one
write that has ever meant that. **That argument was overtaken on 2026-08-12 and the shape
of it survived**: mail turned out to be a mechanism for waking an agent and not for
starting work, so a review still reached a coordinator that had to be poked (hq-56kp), and
`respond.py` now starts the revision itself — `gt sling mol-plan-revise --on <bead> <rig>`
for a rig bead, `gt dog dispatch` for a town one. What did NOT change is the thing this
paragraph is about: the startable set is exactly two review-only things, asserted in
`test_planning_only.py` so that adding a third is a deliberate act with a failing test
attached. It is still not `dispatch`, still not `mol-polecat-work`, and still cannot make a
bead dispatchable. Read that test and `respond.py`'s header together before touching either.
And since gc-5x4 it inherits `dispatch`'s fifth check as well, answered the other way: a
town that cannot dispatch does not get a rig sling, and the response says so rather than
claiming a revision started — reporting rather than refusing, because refusing would throw
away the review this whole path exists to deliver. This module picks, records and writes the letter. It sends
nothing.

What is asked-for rather than enforced is the scope itself, and `respond.py`'s header says
so out loud: it is prose in a message, and prose is not a mechanism. What makes that
acceptable *here* and not in hq-y1te is that nothing on this path can dispatch, so there is
no formula pulling the other way. If hq-y1te lands, its gate applies on top and the work
order says so in its own words rather than leaving a responder to guess which document
wins.

**The role rule is deliberately dull**, because the bead asked for the simplest defensible
one: the agent holding the bead if the `status` read says it is running, else the rig's
witness, else the mayor — which is also the answer for a town-level bead, since the town
has no rig and no polecats. If none of them is up, nothing is recorded and nothing is
claimed: the refusal names who it would have picked and says the review is safe, because a
review that looked sent and reached nobody is the failure this row exists to end.
Classifying the *note* was considered and rejected. gc-v9x lists four kinds of review that
want different responders, and this console cannot tell them apart — there is no model here
and constraint 1 says there will not be one, so it would be a word-matcher choosing who
gets woken. `close.py` makes that bargain and gets away with it because its guess is shown,
corrected in a select, and only then filed; a guess about the ADDRESS is spent the instant
Send is pressed, and all four kinds resolve to the same instruction anyway. The one
distinction from that list that changes the address is town-versus-rig, and it is in the
rule. The operator overrides it by typing one, bounded exactly like a dispatch target —
an address the `status` read carried — and the record says which of the two it was.

**One pass, one dispatch.** Five notes on a plan is one job; five polecats arguing about
one document is a mess. The record is written BEFORE the mail, exactly as `dispatch.py`
records an approval before it slings and for the same reason, and if the mail then fails
the front end posts back with `phase: "failed"` so the bead says nobody was woken. A trail
that claims somebody was woken when nobody was is worse than no trail.

**All six writes are on both surfaces, `dispatch` and `bead-close` included** (gc-d6t,
gc-43d), out of one block — `beadActs()`. gc-e71 left the approval on the Board only, on the reasoning that approving
**All six writes are on both surfaces, `dispatch` and `bead-close` included** (gc-d6t,
gc-43d), out of one block — `beadActs()`. gc-e71 left the approval on the Board only, on the reasoning that approving
a plan and reading one are different acts; the operator used it and said otherwise: "i
should be able to send for approval from the plans tab right?" They are right, and the
scoping was the error. The whole gate is *that a human read the plan*, and the Plans tab
is where a plan gets read — leaving the button on the other tab put the decision one tab
away from the reading it depends on, and made the operator re-find the card to act on what
they had just finished reading. It is placement and not capability: same endpoint, same
four guards, and the control is still a form rather than a fire, because the plan has to
be read on the way through. On Plans that form does not redraw the plan — the document
above it *is* the pinned copy, held still for the life of the form — but it does name any
part of the plan that is empty, which the document cannot, since it draws what is written.

Closing joined that block on the same reasoning and it did not need arguing twice: a plan
is closed when somebody has finished reading it, and that is this tab. It sits between the
three that describe a bead and the one that starts an agent, because those three change
what a plan says and these two decide what happens to it.

**What is deliberately absent is as much of the design as what is there.** There is no delete,
no reopen, no unlink, no bulk anything, and no status change other than the closure above —
and no pause, resume or clear on the scheduler either. A planning surface that can destroy a
bead is a different risk class. Reopening is `bd update`'s job on purpose: a console that
could close AND reopen could toggle the meaning of every list on the page, where one that can
only close is a console that can file a decision and not take one back. The Work tab's queue view can say in
words why nothing is dispatching precisely *because* it cannot do anything about it: reading a
stalled queue and restarting one are two different risk classes as well, and a scheduler
control is not a thing that arrives as part of a diagnostic. `bd`'s vocabulary is much larger
than this table and the gap is the point — adding a row to it is a design decision that needs a
human, exactly like a new endpoint is.

**And one row builds and launches a binary** (gc-7xg). `run-latest` brings a rig's
checkout up to date and runs whatever *that rig* declares "the latest, running" means. It
is the same posture as `dispatch` — loopback only, absent rather than disabled — for the
same reason: it is the most powerful thing the console can do to a machine, even though it
is the least powerful thing it can do to a *plan*. Three things about it are decisions
rather than implementation, and the header of `latest.py` argues each one:

- **The rig declares, the console reads.** A `run-latest.json` in the rig, in either of two
  places — the machine's own, or one the rig ships in its repo. Nothing in the console names
  a rig, so adding a third one is a file in that rig and no code change here. That property
  is the acceptance test, not a nicety: a hardcoded pair of rigs is the same defect this
  town spent a day removing from the game, a list somebody has to remember to update.
- **The git half belongs to the console, not to the rig.** Fetch, refuse a divergence,
  `merge --ff-only`, and never a stash, a force, a reset or a checkout. That is written once
  because it is the expensive part: a stash that looked harmless dropped a `prefix:` line out
  of a `.beads/config.yaml` on 2026-08-07 and broke a rig's bead routing for a day. A tree
  that cannot move forward is left exactly as it was and the console says why. It is also
  what lets the panel say what it DID — commits pulled, which step failed, what was launched
  — which a rig-side shell script could never have been asked.
- **It is a job, not a call.** See the writes section above, and `docs/run-latest.md`.

**The console can now start an agent, and that is the fifth row.** `dispatch` approves a plan
and slings the bead, which spawns a fresh polecat that will write code and open a merge
request — so this endpoint can merge code. It was argued for and decided rather than added
(gc-dzd): dispatch already happens on the Mayor's judgement with the operator seeing a
*description* of a plan, and a button that will not fire until a human has read the actual plan
text is more gate than exists today, not less. Read the header of `dispatch.py` before you
touch any of it. Four guards hold it up and **none of them is optional**:

1. **Loopback only, and absent rather than disabled.** Bound anywhere but `127.0.0.1`, the
   action is not in `WRITE_ACTIONS` (so the POST is a 404, like a route nobody wrote) and the
   served page carries `<meta name="gt-dispatch" content="off">` (so the control is never
   built). `curl -s http://…/ | grep gt-dispatch` is the check, and it has two possible
   answers — which is the whole reason the marker exists. The token a LAN binding generates is
   a speed bump, and a speed bump in front of "start an autonomous agent" is not a lock.
   Reaching this from a phone is an authentication decision and a separate bead.
2. **The approval pins the plan.** The request carries every field as the console *showed* it
   — including status and assignee — and the server re-reads the bead and refuses if any of
   them moved, naming the field and handing back what the store says now. Agents rewrite these
   beads continuously, so approving one plan and executing another is the expected failure
   here, not the paranoid one.
3. **The approval is recorded before anything runs**, as a `bd comment`: who, when, to what,
   a sha256 over everything pinned, and the plan text as it was on screen. A comment and not a
   field, because `notes` is one of the fields guard 2 pins — an approval written there would
   move the thing it had just promised had not moved. If the sling then fails, that goes on the
   record too, so the trail never claims something ran when nothing did.
4. **One at a time, confirm on repeat.** One dispatch in flight across the whole console; a
   bead that was already approved, is already on a hook, or has no plan written on it at all
   takes a second deliberate press with the reason printed above the button.

**And a fifth check, which asks about the TOWN rather than about the plan** (gc-5x4). The four
above ask whether an approval is sound. This one asks whether the dispatch it authorises can
happen at all, and until that bead nothing asked: with the scheduler paused, this endpoint
recorded an approval, ran `gt sling`, watched it queue a bead nothing was draining, and
reported success. The operator had approved a plan and put an agent on nothing.

It is a **refusal and not a confirmation**, which is the bargain gc-7xg already struck for Run
the latest — a declared-but-unrunnable rig says so instead of offering a press — and the
control is *absent* on the page for the same reason, replaced by the stop and the command that
clears it. What it refuses on is **not decided in `dispatch.py`**: `queued.stops()` owns "can
this town dispatch", read off the `queue` panel the page drew, so the button and the endpoint
cannot disagree. **Ignorance is not a refusal**: a queue panel that never landed joins guard
4's reasons and takes a deliberate second press, because one failed read may not wall off the
only dispatch path in the console.

Two boundaries in it are facts about `gt`, read out of the fork's source rather than assumed,
and a change that drops either one breaks the check by making it fire where it should not:
**direct dispatch** (`scheduler.max_polecats <= 0`) never touches the scheduler — a sling
spawns the polecat itself, so neither stop applies — and a **dog** is not a rig polecat slot,
so a paused scheduler does not hold one. `respond.py` inherits the same check and answers it
differently on purpose; see its row in the table below.

**Permanently out of scope, and not by omission:** auto-approve, batch approve, approve on a
timer, or any dispatch triggered by a condition rather than a human pressing a button for one
bead. `plan-respond` (the ninth row) is not an exception to this and should not be read as
one: it fires when a human presses Send on one plan's review, and what it starts is one of
exactly two review-only things named in `test_planning_only.py` — never `mol-polecat-work`,
and nothing in it can make a bead dispatchable. It is *a human pressing a button for one
bead*, which is the line this paragraph draws; a timer, a threshold or a batch on this path
would need all four guards above. This town spent 2026-08-07 cataloguing threshold-triggered destructive actions (hq-y89,
hq-97l, hq-g7g); hq-ayx is the finding that ties them together, and a timer that slings would
contradict it directly.

Three properties hold for every bead write — `edit.py`'s three, `review.py`'s one,
`answers.py`'s one, `close.py`'s one, `respond.py`'s one and `dispatch.py`'s one alike —
and a change that breaks any of them is wrong:

- **It can only touch a bead the console has already drawn.** `edit.apply()` and
  `dispatch.apply()` check the rig against the backlog panel and the id against that rig's
  carried beads before anything else, so a crafted `rig`, `id` or `target` has nothing to reach.
  The repo comes from `beads.repos()` by exact label — never from the request — and under
  `--demo` the repo list handed in is empty, so a demo write has no path to a database even in
  principle. A dispatch is bounded twice over: its *destination* has to be an agent address or
  rig name the `status` read actually carried, so it cannot hand work to something nobody told
  the console about either — and `respond.py` bounds a typed responder the same way, off the
  same read, because an address the console has never been told about is one it has no
  business naming in a permanent record, still less waking.
- **It cannot silently overwrite an agent.** Every edit carries what the console had for each
  field it writes; `edit.py` re-reads the bead from the store and refuses the whole write if
  any of them moved, naming the field and showing both versions. It is per field rather than per
  bead because an agent claiming a bead changes its status every few minutes, and a check that
  cried wolf over that would train people to click through it. Read the header of `edit.py`
  before touching this: divergent copies of one fact is this town's most expensive failure class
  (hq-m2p, hq-r1e), and last-write-wins is how you get them.
- **It cannot fail quietly.** Every path returns `ok:true` with what the store now holds, or
  `ok:false` with a reason. The response is a re-read, never an echo of the form, so "saved"
  means the database agrees. The front end never clears a form on a failure and never
  auto-dismisses the message — and the note a landing leaves behind carries the **store's**
  time beside it (`writeNote()`, off the re-read's own `updated_at`), because "saved design"
  in the same words after the second save as after the first is an editor that might not have
  saved. It is a clock time and not an `ago()`: that note is a live region, and a relative
  time would rewrite itself — and re-announce itself — every eight seconds.

Three things follow for the front end, all easy to undo by accident: an
open form **freezes the pane** against the 8s repaint (`paintPane`), because rebuilding a
`<textarea>` under somebody discards what they typed; a save posts **only the fields whose
value differs from the baseline**, because asserting a baseline for a field nobody opened is a
chance to reject — or clobber — an edit that was never in dispute; and **one form at a time is
enforced in `openForm()`** rather than left to whether a button happens to be on screen
(gc-m2f). That distinction is the whole of it: on the Board a form *replaces* the pane, so the
controls that open one are not in the document while one is open, and the rule looked held when
it was only hidden. The Plans tab opens the form **under** the plan on purpose, which leaves
Edit, Link, Send and Approve on screen beside a half-written plan — so every path that builds a
`state.form` refuses instead (`formInTheWay()`), and it refuses on the surface that was
*pressed*, because a form on the other tab speaks into a view nobody is looking at. `closePane()`
closes this surface's form for the same reason: a press on the Board may not discard writing on
Plans.

The Board tab's `GET /api/bead` predates all of this and is still just a read. It takes two
strings and uses them as dict keys into data the scheduler already read — it opens no file,
spawns no process, and can only answer for a bead the backlog read carried. The Plans tab
asks it a **second** time for the same bead whenever the `backlog` panel lands a newer read,
which is how it notices an agent rewriting a plan under the reader. That is still two dict
keys and no work, and it is bounded by the backlog cadence rather than by the poll: the
answer cannot change between two backlog reads, so asking oftener could only cost more and
learn nothing.

Why this matters more than it looks: **sending mail nudges the recipient agent awake, and Gas
Town agents typically run with permission checks disabled.** The compose box is "start an
autonomous agent", not "send a chat message". A new write endpoint is a design decision that
needs a human — never a routine addition.

The live terminal view on the Agents tab is **read-only and must stay that way.** It shows an
agent's screen; it can never touch it. There is no keystroke path, not even Enter, and adding
one is not a small feature: synthetic input into a pane merges with whatever the agent has
staged in its input box and submits the pair (hq-97l, hq-cat), so a send button there would
submit half-written instructions belonging to somebody else. The secondary affordance beside
it is deliberately just *text* — the `tmux attach` command to paste into a real terminal —
because running it for the operator would mean a shell endpoint, which this console does not
have. Interaction is a separate bead with its own scrutiny, not an extension of watching.

Other things not to erode:

- Binding off localhost auto-generates a token (`--token`, or `--no-auth` to opt out). The token
  is a speed bump, not authentication; the README correctly points people at Tailscale/WireGuard.
  That is exactly why the console **drops a capability** rather than trusting the token when it
  is bound past the loopback: reads and the seven bead writes stay, `dispatch` goes. Startup says
  which of the two consoles you are running, out loud, in the banner.
- `_page()` fills one named marker into `index.html` and nothing else fills anything anywhere.
  It is there so the loopback-only rule can be *inspected* rather than believed — a control
  that a script decides not to draw looks identical, in the served HTML, to one that was never
  built. One marker, substituted once. It is not a template engine and it must not become one:
  a second marker means something belongs in a read instead.
- The front end builds HTML with `innerHTML` and hand-escapes **every** interpolated value
  through `esc()`. Every value from `gt` is untrusted, and the `panes` read is worse — it is
  whatever an agent wrote on its own screen, including tmux session names. If you add markup,
  `esc()` it. The `watch` read is the worst of the lot, being a whole screen of it: escape
  sequences and control characters are stripped server-side in `panes.py` (stripped, not
  rendered — colour is worth nothing here and an escape parser would be a second injection
  surface), and `paintWatch()` sets the text through `textContent` so it never becomes markup
  at all. The **one** exception is the Backlog tab's map, which arrives from the server as
  SVG and is assigned straight through `innerHTML` — so `graph.py` takes on that escaping
  obligation itself, for every bead title and id it draws, and emits a closed tag set with no
  script, no handler and no URL in it. The attribute set is closed the same way, and two of
  them carry bead data — `aria-label` and `data-node`, which is what makes a clipped title
  readable without a mouse — so `_txt()` escapes quotes as well as angle brackets. Read the
  note at the top of that file before adding to it. SVG text is an injection surface exactly
  like HTML is, and a second such exception should be argued for rather than assumed.
- **The Plans tab's markdown renderer goes the other way, and that is the model to copy for
  anything this rich** (gc-cmk). A plan is not a field value with an angle bracket in it — it
  is a whole document an *agent* wrote, rendered into the page that carries `bead-edit`,
  `mail` and `dispatch`. `esc()` would have worked; it would also have meant every future
  branch of a several-hundred-line renderer getting escaping right, forever. So
  `planBlocks()` parses to a **structure** and `planNodes()` builds **DOM nodes** —
  `createElement` for elements this console named, `createTextNode` for everything the plan
  said — and no string of markup is ever assembled, so there is no context in which a `<`
  could be parsed as a tag. Three rules hold it up and none is optional: `PL_TAGS`/`PL_ATTRS`
  are a closed allowlist and `pel()` **throws** on anything else; there is no raw-HTML
  passthrough and markdown's inline-HTML rule is deliberately not implemented; and `href` is
  http, https or mailto only (`planHref()`), with a refused link drawn as the author's own
  source text so the refusal is *visible* rather than a silently dead link. The tab's own
  chrome is still `innerHTML` and still `esc()`ed — `paintPlansDoc()` writes that first and
  appends the plan as nodes afterwards, which is the seam. The **source toggle** is part of
  the same argument rather than a convenience: a renderer interprets somebody else's writing,
  so the unrendered text is always one press away.
- **A mermaid fence is that same argument with somebody else's code inside it** (gc-8v0), and
  it is why the vendoring in constraint 1 is allowed at all. Mermaid returns a **string of
  SVG**, and SVG is markup with `<script>` in its vocabulary — so handing that string to
  `innerHTML` would undo gc-cmk on the very tab gc-cmk was written for. Three layers instead,
  in the "diagrams" section of `app.js`, and none is optional: mermaid's own
  `securityLevel: "strict"` with `htmlLabels` off and its `bindFunctions` never called; then
  **our** allowlist — `MMD_EL`/`MMD_AT`, a third list beside `PL_TAGS`/`PL_ATTRS` because it
  is a different language in a different namespace with a different threat in it — which
  parses that string as XML and *rebuilds* it with `createElementNS`, counting what it refused
  and saying so on the page; then a **shadow root**, because a diagram's own `classDef` is
  interpolated into a `<style>` element and an element allowlist cannot scope CSS, but the
  browser can. A diagram that does not parse shows mermaid's error with its caret, in place,
  with its source underneath, and the rest of the plan renders. Drawn diagrams are cached per
  `(source, theme)` — mermaid bakes the palette into the SVG — so the 8s repaint clones a node
  instead of re-running a layout engine, and the theme toggle asks for the other drawing.
  Two things about *where* and *when* it draws are the reader's, not the renderer's
  (gc-tf5). It draws on `#mmd-stage`, a `position: fixed` box, because handed no
  container mermaid appends its working copy to the end of `<body>` in normal flow, at
  the drawing's full height — a plan's worth of that arriving and leaving under somebody
  is a page that changes size while they read it. And while a redraw is in flight the
  drawing already in hand stands in for it (`mmdOther()`), so a theme toggle is the same
  diagrams in the wrong palette for a moment rather than six pictures collapsing to six
  lines of grey text and taking the reader's place with them.
- `_file()` refuses paths that escape `static/`.

## Layout

| Path | What it is |
|---|---|
| `server.py` | HTTP handlers + the refresh scheduler + `READS`/`WRITE_ACTIONS`. ~580 lines, most of it comment, and it should not grow much: handlers, the scheduler, the two tables, nothing else. Anything a handler needs to *know* belongs in the module that owns the read — or, for a write, the one that owns the write. `write_bead()` is the shape to copy: resolve, delegate, fold the answer into the cache, mark due. It also owns the one thing that is decided by where the console is bound — `LOCAL`, and the four places it shows up: the allowlist (two entries now), `_page()`, the `latest` read, and the startup banner. |
| `demo.py` | Synthetic fixtures for `--demo`. Two towns out of one set of fixtures: the healthy one, and — with `--parked` — the same town with the scheduler paused, the daemon stopped and nothing up (gc-5x4). Only what a parked town actually changes changes; the beads, plans and mail are the same, so what moves on the page is the console's reading of a stopped town rather than a different town. |
| `models.py` | The `models` read: which model each agent runs, from its Claude Code transcript. |
| `panes.py` | Two reads off the same tmux screens. `panes`: what each agent is *doing*, one summary line per session — `gt`'s `state` field means "has a bead on its hook", not "is working", so this is the console's only source of activity. `watch`: one agent's *whole* screen, for the live terminal view, and only while somebody has that view open. |
| `beads.py` | The one way to run `bd` — reads (`run_bd`, `show`, `comments`, `history`) and writes (`write`) alike. Owns repo discovery and the invocation, because a `bd` call against the wrong directory answers "nothing" instead of failing — see the section above. |
| `edit.py` | The bead writes: create, edit, link. Owns what may be written, what a conflict is, and the re-read that makes "saved" mean the store agrees. Allowed to be slow on a request path, and the header says why. Its `values`/`norm`/`carried`/`done`/`no` are public because `dispatch.py` answers in the same shape — one payload shape for the pane, not two. |
| `questions.py` | The `questions` read: every open question in every plan in town, and which have been answered. Scans prose the `backlog` refresh already fetched — so a question is never a cadence apart from the plan it is in — and asks `bd comments` only of the beads that carry one. Owns WHERE a question starts (a ```question fence, an OPEN QUESTIONS heading) and deliberately not what one SAYS: that is `qBlocks()` in `app.js`, beside the renderer, because it is a markdown dialect and this console has one markdown parser. The cut is generous on purpose — a tighter one would need this file to know what a heading is, which is the front end's rule and would be a second copy of it. |
| `answers.py` | The seventh write, and `review.py`'s twin: one `bd comment` carrying the operator's answers — the question, the options that were offered, the one taken, and whatever he wrote instead. Owns that record's FORMAT (parsed back in `history.py`) and every bound on it. It knows nothing about how a question is written down; it is handed the question as a string the front end already read. It mails nothing. |
| `close.py` | The eighth write, and the one this document used to say would never exist (gc-43d). Owns four things: the FORMAT a closure is filed in (the kind on the first line of `close_reason`, read back here and in `app.js`'s `planStanding()` — the one format in this project parsed in two languages, and named at both ends); the reading pass that answers "you mean this was superseded by ba-40" without an agent and says which word it went on; the four checks around the write; and the decision record that puts a closure in the decisions view beside every other decision. Read its header before changing what a kind means — the DEFAULT is the half that matters, and it errs toward showing. |
| `review.py` | The sixth write, and the smallest: one `bd comment` carrying a human's review of a plan, each note quoting the passage it is about. Owns the record's FORMAT — written here, parsed back in `history.py`, which is why that is an import and not a second copy of a marker — and every bound on what a note may say. It mails nothing: the send beside it is `POST /api/mail`, unchanged and posted second. |
| `respond.py` | The ninth write, and the one that closes the planning loop (gc-v9x): who answers the review that was just recorded. Owns three things and nothing else — the ROLE RULE (assignee if it is running, else the rig's witness, else the mayor, else a refusal that says so out loud), the WORK ORDER that rule's answer is sent (`SCOPE`, written once and carried in both the record and the mail), and the record's FORMAT, recognised back in `history.py`. The wake is still `POST /api/mail`, unchanged and posted second, exactly as `review.py`'s is — and since 2026-08-12 it also STARTS the revision, because mail wakes an agent and does not give it work (hq-56kp). The safety argument is no longer "it slings nothing"; it is that the startable set is two review-only things and is asserted in `test_planning_only.py`. Since gc-5x4 it also reads `queued.stops_of()`: a town that cannot dispatch gets no rig sling and is told so, rather than being told a revision started. Read its header before you reach for `dispatch.py` here. |
| `dispatch.py` | The fifth write, and the only one that *starts* something: approve a plan, record the approval, `gt sling`. Loopback only. Owns all four guards and its own `gt` invocation, because `gt sling` answers in prose rather than JSON and a write wants its failure text. Read its header before changing a line of it — every paragraph in there is a decision somebody already argued through. |
| `latest.py` | The `latest` read and the `run-latest` write: what each rig declares "the latest, running" means, and the detached runner that does it. Loopback only. The one write that does not block on its own work — the job is a second process, in its own session, with its state on disk, which is what lets the console's own rig restart the console and still have the finished run to show afterwards. Owns the fast-forward safety for every rig, because that is the part nobody should be writing twice. |
| `flight.py` | The `flight` read: every bead that is neither open nor closed, and who holds it. `gt ready` drops a bead the moment it is picked up and no `gt` read carries an agent's work, so this is the only answer to "what is being worked on". One `bd list` per beads repo in town. |
| `queued.py` | The `queue` read: what the scheduler is holding, what each item is blocked behind, and — in words — why nothing is dispatching. With deferred dispatch on, a stalled queue and a finished town draw the same blank page; this is the only thing that tells them apart, so it returns a *verdict* and the arithmetic behind it, not just a list. One `gt scheduler status --json`. Not `queue.py` (stdlib, and this directory is `sys.path[0]`) and not `dispatch.py` (the write above): this is the read that can only ever *say* why nothing is dispatching. It also owns the one definition of **whether the town can dispatch at all** — `stops()`, a LIST because a town can be stopped twice over and this file used to pick a winner (gc-5x4). Three readers, no second opinion: the panel draws a badge per stop, the Overview's Scheduled card styles itself off the list, and the two writes that start work refuse or report off it through `stops_of()`. |
| `backlog.py` | The `backlog` read: each rig's whole backlog with its structure intact — the epic hierarchy, the `blocks` edges, and why every closed bead closed. The Work tab's reads are all about this minute; this is the one a ceremony reads. Slowest cadence, biggest payload, trimmed hardest. Also owns the prose table behind `GET /api/bead` — the four long fields, kept beside the panel rather than in it — and `apply_write()`, which folds a bead the console just wrote into that cache so a save is visible before the next read lands. |
| `history.py` | The `history` read: how the plan somebody is reading got to be what it says, and what was decided on the way. Two sources, kept apart on purpose — versions from `bd history` (Dolt's own record, and 99% redundant: 1030 entries and 5.5MB for a bead with two real versions, so the dedupe *is* the read), decisions from `bd comments`, because that is where a decision already lives and a comment survives the rewrite of the body that the version list beside it is recording. The second read in the console built on a LEASE, and for the same reason as the first: far too expensive for every plan in town on a cadence, and free when nobody is reading one. Owns the prose differ too — `difflib` on lines, with reworded lines drawn once with the changed words marked rather than twice in red and green. And it owns the payload budget, which is the second half of "no unbounded query": forty versions of five prose fields would be a megabyte on every eight-second poll, so each half of the read spends a character budget newest-first and says what it could not carry, rather than dropping a row and reporting a shorter history than the store holds. |
| `mq.py` | The `mq` read: which beads are sitting in each rig's merge queue right now. The smallest read in the table and the only one that draws no panel of its own — it decorates the Plans tab's journey strip the way `models.py` decorates the agent lists. It exists because `gt done` CLOSES a bead when the work is SUBMITTED, not when it merges (measured on gc-8v0: closed_at 00:03, the refinery still holding it at 00:26), so nothing written on a closed bead can tell "in review" from "merged" and only the queue can. Keeps an empty queue and an unreadable one strictly apart, because "no merge request for this bead" is what promotes a closed bead to *merged* and a rig whose refinery is down must never do that. One `gt mq list <rig> --json` per rig. |
| `graph.py` | The same beads, drawn: epic trees and the `blocks` graph as SVG, laid out in stdlib Python. Not a read — it takes what `backlog.py` has already trimmed and rides inside that panel, so the picture and the lists beside it can never be a cadence apart. The one place markup is generated on the server, which is why it does its own escaping. Its nodes are controls rather than boxes — focusable, named, and read out in full by `app.js` — because every title in here is clipped to a pixel budget. |
| `static/vendor/` | The one piece of third-party code in the project: mermaid, pinned and hashed, plus its licence and the provenance chain in a README beside it. Loaded lazily by `app.js` on the first mermaid fence and never otherwise; served from here and never from a CDN. Read that README before adding anything to this directory — a second file in it is a design decision that needs a human. |
| `static/index.html` | The whole page skeleton; every panel is an empty `<div id=…>`. The one exception to "static" is `<meta name="gt-dispatch">`, which the server fills in — see `_page()`. Note that the *second* loopback-only capability does NOT get a second marker: `run-latest` carries its answer in the `latest` read instead, which is exactly what that function's note asks for. |

The **Plans tab** is the one view that is a document rather than a panel. It draws the same
`backlog` panel and the same `GET /api/bead` the Board's pane does, and opens the same
forms — all of them, approval included (gc-d6t); what it adds is a measure a
three-thousand-character plan can be read at, a renderer for the structure inside it, and a
beat that says when an agent revised it mid-read (gc-e71). Since gc-cmk that renderer is
**markdown** — enough of it for an engineering document and no more: headings, emphasis,
inline code, fenced blocks that keep their language, nested lists, tables, blockquotes,
rules and links. Not in scope, and not by omission: HTML passthrough, footnotes, task
lists and remote images.

**And a ```mermaid fence is a picture** (gc-8v0). That was the one thing gc-cmk left out —
"every renderer for one is a dependency" — and the operator, who had already written a plan
with a flowchart in it and got literal text back, decided the dependency was worth it under
conditions. Those conditions are in constraint 1 above and the threat model is in the
security section; what belongs here is what the tab does with it. It draws in the console's
own palette rather than mermaid's, at the diagram's own size in a box that scrolls (a state
machine squeezed to a phone's width is a thumbnail of a diagram, not a diagram), with a
**Diagram source** button under every picture — because a drawing is the one thing on this
tab a screen reader cannot read, and the plan-level Source toggle is a heavier move than
"show me this one". A diagram that will not parse shows why, in place, with its source
already open and no toggle, because a picture nobody can see is exactly when its text stops
being optional. The five kinds the bead asked to confirm — flowchart, stateDiagram-v2,
sequenceDiagram, erDiagram, classDiagram — all draw; nothing restricts the set, so whatever
else the pinned version supports works too. All of it rests on a fence keeping its info
string, which is why `planBlocks()` carries `lang` and why `data-lang` is still on the
`<code>` in the source view.

**It opens on the plans that are still worth reading, and that default is the feature**
(gc-6z8, corrected by gc-43d). A town finishes most of what it plans — nineteen plans, two of
them live, the first time this tab was pointed at a real backlog — so an unfiltered list is a
history book with this week's work buried in it. The status chips are `bd`'s own words, read
off the plans actually in hand so an unfamiliar status gets a chip rather than a silent
omission; the groupings over that vocabulary are defined by subtraction, in those words, on
the page. Whatever the filters hold back is said in the index head, by count and by status — a
filtered list that looks like the whole list is a failure this console has hit more than once,
and the number above the rows is never the whole answer.

**The default was `active` and that was the bug** (gc-43d). `active` is everything the store
has not closed, which is a statement about WORK. The operator lost a plan to it within a day
of using this tab for real: zombie-prototype-zj3 was a diagnosis bead whose whole deliverable
was the 5,003 characters of analysis in its design field, the agent wrote them and closed the
bead because its work was genuinely finished — and the document went off the tab. "where is
the plan for zombie hit feel from last night? i dont see it at a glance in the plans. and
thats a problem". Nothing misbehaved. **A status tracks whether work is outstanding; it does
not track whether the document still matters**, and this is an index of documents.

So the default grouping is `reading`: everything `active` held, plus the closed plans whose
document is still the point. Which those are is ONE FIELD and a GOOD DEFAULT rather than four
new statuses — `close_reason`, with the kind on its first line, written by `close.py` and read
back by `planStanding()`. `superseded` and `still reading` stay in the list; `delivered` and
`abandoned` file the plan away with its reason intact; a supersession is drawn at BOTH ends,
so the plan that was replaced points at its successor and the successor points back.

And the default is the half that matters, because almost every closed bead in any town was
closed from a terminal by an agent and carries no marker at all. An unfiled closure less than
`PLAN_FRESH` old stays in the reading list and the row says nobody filed it; an older one
drops to history. Wrong toward showing costs a row in a list. Wrong toward hiding costs
somebody a morning, and that is the thing that already happened. Do not tighten that window,
or make the default `delivered`, without reading gc-43d first.

Note what this tab does *not* borrow:
`workLane()`'s "being worked" substitution belongs to the two surfaces that ask what is
happening right now, and a derived lane here would be a third spelling of a bead's state on a
tab that asks what was written down.

**And a plan can be closed from here, with a reason that gets read back** (gc-43d). "it
should analyze my close reason and confirm and add as a revision history." Three things
about that are decisions rather than implementation:

* **It is two presses over one endpoint, and the first writes nothing.** The reason goes up
  to be read, the console answers with what it made of it — "You mean ba-40 carries this
  now" — with the kind already picked in the box beside it, and the second press closes it.
  What reads the sentence is a WORD MATCHER and not an agent: there is no model in this
  console and constraint 1 says there will not be one, and mailing an agent to ask is not
  one round trip. So it is `history._classify()`'s bargain exactly — it guesses, it shows
  the word it guessed from, and the correction is a select away and is what gets filed. The
  page says "the console read that as", never "this is".
* **A reason that says nothing is pushed back on once.** "not needed" is worthless in three
  months; the valuable ones name what superseded a plan or what was learned. `close.py`'s
  `_thin()` is that check, and it asks the operator's own question back at them rather than
  refusing their words.
* **The closure is a decision, so it goes in the decisions list** (part 4 of that bead). A
  `bd comment` written before the `bd close`, the same order and for the same reason
  `dispatch.py` records an approval before it slings — and, like it, a failure afterwards
  goes on the record too, because a trail claiming something closed when nothing did is
  worse than no trail. Six weeks later the question is never *that* a plan stopped.

**And a passage can be marked up and argued with** (gc-ljj). The operator, after reading
plans here for real: "i need a way to highlight and leave comments and send that. gives
better context and is more user friendly." Everything else on this tab renders a plan or
rewrites it; this is the thing an engineer actually does to one — point at a paragraph and
say why it is wrong. It is a REVIEW and not a reply box: several notes in one pass, held
in the browser and said out loud to be unsaved, then one Send that records them and wakes
the agent. Four things about it are decisions rather than implementation:

* **The anchor is the quoted text, never a position.** "Paragraph 4" breaks the moment a
  plan is edited, and gc-m2f made editing easy on purpose. So a note carries the passage
  verbatim and is placed by finding it again, with three outcomes the page draws
  differently and names in words: *anchored* (marked where it sits), *unplaced* (not on
  screen, but still in the stored field — what the Source toggle and a shut diagram look
  like), and *stale* (gone from the field entirely, drawn with its original quote). Nothing
  is ever re-anchored by guessing: a comment silently moved to the wrong paragraph is worse
  than one that is lost. Both sides of that comparison are flattened by ONE function
  (`rvIndex`), and the stored side is rendered with the real renderer into a detached
  element — a quote is taken off the page, where `**a fixed ladder**` is four words.

  **And a quote is the DOCUMENT's text, not the screen's** (gc-aor). That is the same
  sentence one step further down, and the first real review anybody wrote broke on the
  step: a selection stringifies to what is on screen, and what is on screen is what CSS
  made of it, so `text-transform: uppercase` on a field's own heading turned "Proposed
  plan" into a quote of "PROPOSED PLAN" — characters on no node and in no field. The
  note was recorded perfectly and reported as having no place in the plan it was written
  on, which is the loudest thing this feature says, said about a heading in front of
  him. So the quote comes off the **Range** (`rvRangeText`), which is the tree rather
  than the rendering, it is searched for over the whole **section** rather than one
  block at a time — a reader drags across a heading and the sentence under it, and a
  per-block search could only ever find a quote that began and ended in one block — and
  the field's own heading is part of the field on *both* sides of the comparison, since
  it is the first line of the document as drawn and a note on it is a note about the
  field. Quotes recorded before this are recovered by matching the same characters
  case-blind, which moves nothing: a passage that is nowhere is still nowhere.
* **The store is `bd` comments, one per pass.** Not a new store (nothing survives a
  session) and not a field (an agent rewriting the plan destroys it — the very loss gc-tmj
  is about, and `notes` is a field `dispatch` pins). One comment rather than one per note,
  because a review is one act and every comment is a permanent Dolt commit.
* **The send is the send that already existed.** `POST /api/mail`, prefilled with the notes
  and their quotes, posted after the record and separately from it — so waking an agent is
  still the one write that has ever meant that, and a failed mail says the notes are
  recorded rather than offering to write them twice.
* **Two ways in, because one of them is a phone.** Selecting a passage raises a bar docked
  to the bottom of the viewport; markup mode also puts a plain "Comment on this" button
  after every block, so a whole paragraph needs no precision at all. Neither is a hover and
  neither is required.

A recorded review turns up in the decisions list below as well as in place, which is the
connection gc-tmj's view was for: a comment that changed the plan IS a decision.

**And the review is answered by somebody, without the operator picking who** (gc-v9x).
Sending was the last manual link in the loop: he wrote the notes, and then had to know
which agent to type into a To box, and whether it was awake. Now the same Send does three
things instead of two — record the notes, record who is being sent to answer them and why,
then wake that agent — and the To box starts EMPTY, with the rule printed under it. Leaving
it empty means "you choose"; typing an address still wins, and the record says which of the
two it was. What the responder is asked for is on the page above the button in words
(a revised plan, a structured question rather than a guess, no code, approval still a
separate press), because a review that silently spawns work is worse than one that waits.
Two things the tab does with this are not obvious. The **unanswered question count** for
this plan travels in the work order, taken off the same cross-plan list the index draws
from, so a responder cannot read the operator's silence on four open decisions as
agreement — that is precisely how zombie-prototype-zj3 got built. And the send **fails
loudly in both halves**: the console never has more than one record in flight, so a mail
that does not go leaves a second entry on the bead saying nobody was woken, and pressing
Send again addresses the same responder with the same work order rather than quietly
choosing afresh. The rule itself, and why it is not cleverer than it is, is in the security
section above and in `respond.py`'s header.

**And a question in a plan can be answered where it is asked** (gc-cgp). The operator:
*"is it possible to have specific question as the typical agent formula where its multiple
choice and open text open… i like when agents recommend options in there multi choice as
well."* Agents already write open questions and they write them as prose, so they sit —
four of them, all genuinely his, sat unanswered on a real plan while this was built, with
nothing anywhere saying anything was waiting on him. The same interaction works well in a
chat window, and this tab has no business being worse at it than a chat window. Five things
are decisions rather than implementation:

* **A question is a markdown construct, not a field.** A ```question fence, exactly the way
  a diagram is a ```mermaid fence — so it survives being read as plain text in a terminal,
  and an agent writes one with `bd update --design` and no new verb. Inside it: the
  question, `-` bullets for options, and a `recommend:` line naming one of them (by number,
  by letter or by its own words) with the reasoning after a dash.
* **The town's existing spelling works too, and that is the first acceptance criterion.**
  Under a heading — or a paragraph — that says OPEN QUESTIONS, a numbered item or a `Q1`
  paragraph is a question. It has no options, so it gets the open text box and nothing
  else, which is the honest rendering of what was actually written and is *answerable*,
  which was the whole complaint. Same bargain `PL_CAPS` makes for headings: a plan already
  written does not get worse the day a format arrives. `ba-30`, `ba-34` and `ma-12` in the
  demo fixtures were not touched for this bead and all three now carry answerable
  questions — that is the test, not a coincidence.
* **A recommendation is first-class and is never a default.** He asked for this by name.
  The recommended option is marked with the word "Recommended", its reasoning is printed
  under the options, and NOTHING is preselected — a preselected recommendation is an agent
  choosing and a human confirming, which is the opposite of the point.
* **Open text is always there**, under every question, options or not. Half his best
  answers are "none of these, here is a third thing", and the demo's own answered question
  is exactly that case.
* **An answer is a decision**, so it goes where decisions live: one `bd` comment per pass
  (`answers.py`), which lands in gc-tmj's list under the plan for free and cannot be
  destroyed by an agent rewriting the field the question was asked in. The anchor is the
  question's own text, never a position, for gc-ljj's reasons exactly — and an answer to a
  question the plan no longer asks is drawn under the document with the wording it was
  given, never re-anchored by guessing.

Answers ride the review's own Send: one act, one mail, up to two comments. The bar above
the plan counts both and says out loud that neither is saved yet.

**And there is one list of everything waiting on him** (gc-cgp again, and the half he will
use most). Every open question in every plan the town has not closed, at the TOP of the
index column — which on a phone is the top of the page, because "he reads a plan on the
sofa and clears three decisions" is the case this was asked for. Pressing a row opens that
plan and goes to that question. It is drawn only when there is something in it, and what it
could not carry — a plan not scanned, a plan whose answers were not checked this pass — is
said by count, because a list of what is waiting that is quietly short reads as *nothing is
waiting*, which is the failure this whole feature exists to end.

**And it opens with where the bead has got to** (gc-ovv). The mayor proposed a progress
bar over a formula's steps and the operator refused it in one sentence: *"those steps you
listed look like nothing to do with planning or research. just want to follow one bead
during its journey easily through the process"*. He is right — those steps are
`mol-polecat-work`'s, they are the implementation phase only, and a bar over them reads 0%
for a bead that has been planned, argued over and decided, then jumps to 100% the moment it
merges. So the strip above the plan is the whole journey — filed, research ⇄ plan,
decided, working, in review, merged — with the current phase marked, the revision count
on the loop it counts, and the signpost into the history it already had. Five things
about it are decisions rather than implementation:

* **Nothing is hand-maintained, and there is no phase field.** Every phase is
  reconstructed from a trace something else already writes: `created_at`, the design
  field, a comment gc-tmj's classifier read as a decision, a status or an assignee in the
  version history, gt's own `MR created:` back-link, the merge queue. A derived view
  cannot drift from reality; a status somebody has to remember to update always does,
  which is the pattern this town spent two days removing from the game.
* **`gt done` closes a bead when the work is SUBMITTED, not when it merges.** Measured on
  gc-8v0: `closed_at` 00:03, the refinery still arguing about it at 00:26. A strip that
  read `closed_at` as "merged" would tell an operator their work had landed while it sat
  in a queue — so the `mq` read asks the queue, and three answers stay apart: a request
  still in the queue is IN REVIEW, a closed bead whose request has left it is MERGED, and
  a queue that could not be read is NOT KNOWN. Ignorance here never defaults to merged.
* **Researched can only ever be half-known, and it says which half.**
  `mol-idea-to-plan`'s research step is told to *"write the findings into the plan beside
  the decision they inform"*, so a finished pass is indistinguishable from any other
  paragraph an agent wrote. What is visible is that research was ASKED for — the step's
  own two triggers, a `research` label or RESEARCH: in the plan — so it is never drawn as
  done, and the sentence under the bar says whether anybody asked. What the step should
  write instead is filed as hq-442 against the formula, because that is a change to
  gastown and not to this console.
* **A phase that never happened is not a phase that is pending.** A bug found in a
  playtest goes filed → working → merged and must not look 60% stalled forever, so the
  phases are placed against the FRONTIER — the furthest one reached — and anything behind
  it with no trace reads "skipped" while anything ahead of it reads "not yet". A closed
  bead's journey is over, so its unreached phases are skipped too — unless a merge
  request is still in the queue, which is the one thing that genuinely still moves under
  a closed bead.
* **Every phase can be disbelieved.** Each segment clips its answer to two words, so the
  recovery path is a real button under the bar (never a hover) that prints what each
  phase was read from, in a sentence. Same posture as `workLane()` and gc-tmj's
  classifier: the console may say what it thinks, and may never stop showing what it read.

**And the strip names WHERE a bead is, never WHAT KIND of work it is** (gc-d76). That
distinction is the whole of this bead and everything below follows from it:

```
AXIS 1 — WHERE IS IT?        the strip.  The SAME words for every bead.
AXIS 2 — WHAT KIND OF WORK?  a badge in the header, beside the priority.
```

They are independent. A research bead and a code bead move through the same phases; the
kind never changes WHERE you are, only WHAT you get when you arrive. The strip shipped
with them confused, and it contradicted itself in front of the operator: gc-lpb's first
line reads "THIS BEAD PRODUCES A DOCUMENT. NOTHING BUILT. If a pull request comes out of
this bead, it is wrong", and while an agent researched it the strip read `● Building ·
now`. It was watching one activity and naming it as its opposite. Joel: *"and here it
says building. as a user this doesnt make sense"*.

* **"Building" became "Working", one word, everywhere.** "Building" encoded BOTH axes in
  one word — an agent is on it (axis 1, correct) and the work is code (axis 2, wrong
  here). Take the axis-2 half away and the word cannot be wrong again. Only the label
  changed; the trace it reads and the frontier logic are untouched. Joel asked whether
  writing and building should be told apart and the answer is NO — per-kind phase words
  need a rule that classifies each bead, and that rule can itself be wrong. "Building" on
  a research bead is annoying; a misclassifier is wrong silently and forever. Per-kind
  phase SETS were proposed and killed in the same bead: a document bead's deliverable is
  still a commit, a branch, a merge request and a merge, so the journey really is the
  same for every kind and only the word was lying.
* **Research moved AHEAD of plan, and the two are ONE cell.** *"i already thought
  research should be before planned since those are kind of a loop that can be back and
  forth."* You research, then you plan, then the two loop — plan, find a gap, research,
  revise. A row of boxes can draw a sequence and cannot draw a loop, so the loop is
  inside one cell and the ⇄ is the whole of it. The cell's state is the FURTHEST of its
  two halves, which is the plan whenever a plan is written, and the frontier rule is
  unchanged. The research half keeps the honesty above — never "done" — and the evidence
  button prints BOTH traces under that one cell, which is the only place it can now be
  said. The revision count moved onto that cell for the same reason: it is the loop's own
  counter, and under the bar it was a number with no phase beside it.
* **Two stages, so the strip answers its question before a phase word is read.** The one
  question an operator asks of it is "is this still being figured out, or is it being
  done?" — so `Filed · Research ⇄ Plan · Decided` sit under SETTLING WHAT TO DO and
  `Working · In review · Merged` under DOING IT.
* **The kind gets a badge, because axis 2 needs somewhere to live.** It was already on
  screen and doing no work — `task` in a row of grey prose beside the rig name,
  indistinguishable from it. As a badge it is a sibling of the status and the priority.
  A `research` LABEL beats the type (`beadKind()`), because this rig's types are a
  dumping ground and gc-lpb is typed `task` and labelled `research`; when the label wins
  the type stays in the grey meta line, so the badge promotes a word and loses none.
  Nothing else is inferred: no classifier, no keyword pass, and no badge at all where
  neither is written down.

**And it shows how the plan got here, and what was decided** (gc-tmj). Everything else on
this tab draws the plan as it stands now, which is all the `backlog` read carries — so a
principle proposed on Tuesday and withdrawn on Wednesday appeared nowhere at all, and the
question six weeks later is never "what does the plan say", it is "did we already consider
that, and why did we say no". Under the plan sit two lists, and the split is the design:
**decisions**, read out of the bead's comments, and **revisions**, read out of Dolt. They are
in that order because the more valuable one is not the diff — on the very bead gc-tmj cites,
the design field never changed and both the proposal and its retraction are comments, so a
version list alone would have drawn a blank on the case it was specified against. Three
things about it are decisions rather than implementation, and `history.py`'s header argues
each one: comments are where a decision lives (a comment survives the rewrite the version
list is recording, and needs no new field and no new write path); the classification is a
GUESS and says so on every row, showing the word it read and never hiding a comment on the
strength of one; and the reading is leased rather than precomputed, because it is the most
expensive read here. It is on the CHROME side of the seam gc-cmk drew — `esc()`ed `innerHTML` like the
eight other expandable lists, not DOM nodes like the plan above it — because a diff line has
five fixed shapes and a comment body goes through the shared `prose()`, where a markdown
renderer is the several-hundred-line parser that argument is about. It stays **read-only** —
nothing on it writes, and "promote this comment into the plan" would be a new write endpoint, which is a design decision needing a human like
every other row of that table. What it draws is bounded and says when it was: a truncated
`bd history`, a dropped version, a clipped comment and a half-failed read each say so in
words rather than looking like a plan that was never revised.

**And the reading finishes with a decision, on this tab** (gc-d6t). The four things that can
be done to a bead — edit it, link it, mail an agent about it, approve it and sling it — are
one block (`beadActs()`) drawn identically here and on the Board's pane, so neither tab can
quietly grow a capability the other one lacks. `HOSTS[…].acts` is the only difference and it
is only the wording.
| `static/app.js` | Fetch, state, and all rendering. Vanilla JS, no framework. Nine lists drill a row down into the rest of what its read already carried; the shared half of that is the "expandable detail" section near the top — `state.open`, `expandRow()`, `detailGrid()`, `prose()`, `paint()`, `expander()`. Expansion keys are namespaced per panel, because one flat set would let a mail id and a rig name mean the same row. It also carries the console's **one renderer** — `planBlocks()`/`planNodes()` in the "plans" section, which turns an agent's `design` field into a document: markdown headings, emphasis, links, tables, blockquotes, rules, nested lists and fenced code that keeps its language, plus the caps headings and hanging-indent numbered states this town's agents were writing first. It is hand-rolled and stays hand-rolled (a markdown dependency breaks constraint 1) and it stays on the *client* (a second server-side markup generator is what `graph.py`'s header asks not to have). **It builds DOM nodes and never a string of markup** — see the next section. The "diagrams" section below it is where the one vendored dependency lives: it loads mermaid on the first ```mermaid fence, rebuilds the SVG that comes back through its own allowlist, and puts it in a shadow root. The section under that is the review (gc-ljj): one flattener (`rvIndex`) that both takes a quote and finds it again, the three placements a note can end up in, and note cards built through the same `pel()` allowlist as the plan — because a note round-trips through the database and comes back untrusted. And the section under THAT is the questions (gc-cgp): `qBlocks()`, the console's only definition of what a question in a plan IS — a recognition pass over blocks `planBlocks()` already produced rather than a branch inside it, which is what lets the same code read a snippet from a plan nobody has open for the cross-plan list, with no second parser anywhere and none on the server. The cards it draws go through `pel()` for the review's reason twice over: the question and every option are an agent's words, on controls, on a page that can dispatch. `planStanding()` is over in the plans section and is the other end of `close.py`'s format (gc-43d) — the one place in this project a format is parsed in two languages, which is why it is a single anchored regex and is named at both ends. `sendFromPane()` is where a review pass actually goes out (gc-v9x): three records and a mail, in that order, each one flagged on the form so a failure at any step never writes an earlier one twice — and `qStillOpen()` beside the questions, which counts what this plan still asks off the same cross-plan list the index draws, so the responder is told what the operator has not decided. Who responds is decided on the SERVER and nowhere here; this file asks, and prints the answer. The "journey" section beside those is gc-ovv's, and it is derivation rather than rendering: `planJourney()` joins the `backlog` bead, the leased `history` and the `mq` read into six phases in two stages, each carrying the trace it was read from and, where there is none, saying so — three kinds of ignorance (a comment read that failed, a version history not in hand, a merge queue that could not be reached) are kept apart from the absence of the thing itself. `JOURNEY` is where the phases and their stages are declared, and gc-d76's argument is in the comment above it: the strip says WHERE a bead is in the same words for every bead, and WHAT KIND of work it is belongs to `beadKind()` and the badge in the header — a phase word that names a kind of work can be wrong, and was. |
| `static/app.css` | Themes via `:root` custom properties + `:root[data-theme="light"]`. |
| `start.sh` | Restart helper; `--lan` binds `0.0.0.0` and prints a tokenized URL. |

## Testing reality

There is no test suite in the sense of a runner over the whole project — there are three
unittest files, and each one exists because a specific SAFETY property stopped being
obvious from reading the code: `test_panel_freshness.py`, `test_planning_only.py` (what a
review may start), and `test_parked_town.py` (what a stopped town may be told to do).
`python3 -m unittest test_panel_freshness test_planning_only test_parked_town` runs the lot
in under a second and needs no town. Add to them the same way — when a property is worth an
argument in a header, it is worth a failing test under whoever ignores the header.

**`python3 server.py --demo` is how you verify a change** without a
live town — it seeds `_cache` from `demo.fixtures()`, never starts the scheduler, and never
runs `gt`.

**`--demo --parked` is the same town with the operator's hand off it** — scheduler paused,
daemon stopped, no tmux, nobody up — and it exists because five P0 defects shipped for want
of anybody ever looking at one (gc-5x4). A console that can only be checked against a
healthy town will keep saying a stopped town is fine, and every one of those five erred in
the same direction. **Check both.** The parked town is where a service chip must read
`stopped` in words, where the Scheduled card must alert, where both stops must be named at
once, where a count must not imply anybody is alive, and where the approval button must be
a sentence instead. Nothing else about the fixtures moves, which is what makes the
difference legible: `polecat_count` still says 4 in the parked town, and none of the four
is running. `POST /api/mail` returns 400 in demo rather than sending, which doubles as the
demo's one worked example of a write failing loudly.

**The bead writes work in demo, against the fixtures.** They run the same validation, produce
the same payloads and the same conflict shape, and skip only the `bd` call — `backlog.apply_write()`
patches the cached panel instead, which is what the live path uses anyway to stop the board
sitting on a stale title while the next read runs. So creating a bead, editing one and linking
two are all verifiable with no town attached, and the demo is where you check that a change to
`edit.py` still refuses what it should. Live is still where you check that `bd` agrees.

**So does closing one** (gc-43d), and both halves of it: the reading pass never touches `bd`
at all, so it is the same code live and in demo, and the closure itself patches the `backlog`
panel and the `history` one — a closed plan moves in the index and its record appears in the
decisions list under it in the same beat. `--demo` is therefore where you check what a kind
does to the index, which is the part of that bead that is not about the endpoint. `bd close`'s
own flags are the one thing demo cannot check; that needs a town.

Demo mode must keep working. It is the project's 10-second first impression and the only
verification path a contributor without a town has.

Two rules follow from that:

- **`demo.fixtures()` must return exactly the keys in `READS`** — the demo seed loop iterates
  the fixtures, so a read added to `READS` without a fixture leaves that panel dead in demo.
  `demo.prose()` is the exception that proves it: the planning pane's text is not a panel, so
  it cannot be a fixture key, and it is seeded through `backlog.load_prose()` beside them. It
  is handed the backlog fixture and fills a blank for every carried bead, because the live
  table's key set is every carried bead — a bead with nothing written on it has to answer
  "nothing written down" and not "not carried".
- **Fixtures must match the real shape of `gt --json` output.** If you change what a renderer
  expects, change `demo.py` in the same commit.
- **`ma-7` is gc-43d's acceptance test and it is a whole bead rather than a prose entry.**
  A closed DIAGNOSIS plan, closed from a terminal fourteen hours ago with nobody having
  filed what kind of closure it was — zombie-prototype-zj3's exact shape, which is the plan
  the operator went looking for and could not find. It must be visible in the index on the
  default filter, marked as an unfiled recent closure; push its `hours` past `PLAN_FRESH`
  and it must drop into history, which is the other half of the same default. Beside it,
  `hq-33p` is filed `delivered` and `ma-9` is filed `superseded by ma-12` — both written by
  `close.render()` rather than pasted, so a change to the format cannot leave the fixtures
  agreeing with the old one — and `wp-98` is left unfiled and recent. Those four are the
  four outcomes of `planStanding()` on one page.
- **The review fixture is the anchoring test, and it lives in the `history` fixture rather
  than beside the prose** (gc-ljj), because a recorded review IS a comment. `ba-34` carries
  one, written by `review.render()` rather than pasted in, with three notes chosen to be
  three different outcomes: one anchored in `design`, one anchored in `acceptance` (which
  is what proves a note does not go looking for itself in the wrong field), and one whose
  passage is no longer in the plan at all — the STALE case, which is the thing gc-ljj is
  most explicit about and is otherwise unreachable without a town.
- **`ba-34` carries the RESPONSE to that review too** (gc-v9x), directly under it, a minute
  later, which is the order the two are written in and the order they have to read in. It
  is written by `respond.render()`, and the sentence saying WHY that role comes out of
  `respond.pick()` run against the `status` fixture rather than being typed — so a change
  to the rule shows up here as a fixture that says something else, instead of one quietly
  agreeing with the old rule. In this town `ba-34` has no assignee and `billing_api`'s
  witness is in session, which is rule 2; `wp-120` is assigned to a polecat that IS running
  and `mobile_app` has nothing up at all, so the other two branches are one POST away in
  demo. And the whole chain is checkable with no town: review, respond, mail (which `--demo`
  refuses, on purpose), and the `phase: "failed"` record that follows a refused mail — all
  four land in the decisions list under the plan.
- **The questions fixture is on `wp-120`, and its answer is in the `history` one** (gc-cgp),
  for the same reason the review's is: an answer IS a comment. Two ```question fences with
  options and a recommendation — one recommendation written as a number, the other as the
  option's own words, which is the half of that parser most likely to rot — and one of the
  two answered, taking NEITHER option offered, which is the case the bead is most explicit
  about. The record is written by `answers.render()` rather than pasted in, so a change to
  the format shows up as an answer that stops landing under its question. The `questions`
  panel itself is derived from those two fixtures by the read's own scanner (`_questions()`),
  not written out. And note what was *not* touched for this bead: `ba-30`, `ba-34` and
  `ma-12` already had OPEN QUESTIONS sections, and they are the proof that a plan written
  before this existed becomes answerable without anybody rewriting it.
- **`ba-33` and `ba-29` are one fixture, not two beads** (gc-ovv), and they are the only
  place the journey strip's hardest distinction can be checked without a town. Both are
  closed, both carry gt's own `MR created:` back-link comment, and both were built and
  submitted — what separates them is the `mq` fixture: ba-33's merge request is still in
  billing_api's queue and ba-29's is not, so one reads IN REVIEW and the other MERGED.
  That is exactly the difference `gt done` destroys by closing a bead at submission time,
  and it is invisible in anything either bead says about itself. The `mq` fixture's third
  rig is the other half: mobile_app is parked, its queue cannot be READ, and a queue
  nobody could read must produce "not known" rather than promoting a closed bead to
  merged. `ba-30` carries the `research` label for the same reason — it is the only way to
  reach the "asked for, and nothing records the answer" phase.
- **Three prose fixtures are the plan renderer's test suite, and none is decoration.**
  `ba-30` is the shape agents were writing before markdown — caps headings, numbered states
  with hanging indents, a fenced fragment — and it is what catches a markdown change that
  quietly breaks an existing plan. `ba-34` is the markdown one, and its last section is the
  **security** case: it quotes `<script>alert(1)</script>` and a `javascript:` link, both of
  which must arrive on the page as visible text. `ma-12` is the **diagram** one (gc-8v0):
  all five mermaid kinds, one that deliberately does not parse — which must say so in place
  while everything around it still renders — and its own security pair, two node labels that
  may not become markup or a handler. Open the Plans tab in `--demo` and read those sections
  after touching anything in the renderer, in **both** themes, since a diagram is drawn per
  theme rather than styled by CSS. A page that can dispatch work has no business taking any
  of that on trust, and the fixtures are the only place these checks live.

When you do have a town, check a change against real `gt` output too — demo fixtures are the
happy path, and the real CLI is messier than they suggest.

## Working with `gt` output — assume it drifts

`gt`'s JSON is not a stable contract, and the code is written defensively on purpose. Keep it
that way rather than "simplifying":

- `run_gt()` strips leading warning text before the first `{`/`[`, and returns
  `(data, error)` — never raises.
- `app.js` uses `pick(obj, [...aliases])` for fields whose spelling varies (`read`/`is_read`,
  `from`/`sender`/`from_address`, `at`/`created_at`/`timestamp`), tolerates a list *or* an
  object for `trail`, and defaults everything.
- An agent's address and a bead's assignee name the same agent and spell it differently —
  `gastown_console/chrome` on one side, `gastown_console/polecats/chrome` on the other, and
  crew carries `/crew/` in the address instead. `addrKeys()` in `app.js` indexes both sides
  under both spellings; never assume either one is canonical.
- **A bead's status is not activity, and no read in this console says outright who is
  working.** `gt sling` writes `hooked`; nothing on the sling path ever writes
  `in_progress`. The transition exists in gastown — `polecat_spawn.go` calls
  `polecat.Manager.SetState(StateWorking)` when the session starts — and that function
  skips the update when the bead is already `hooked`, which on the sling path it always
  is (gt-zecmc), while the compensating claim in `gt prime` was never built. So a lane
  keyed on status alone leaves an "in progress" column empty while polecats work in plain
  sight, which is one fact with three disagreeing sources again (hq-m2p, hq-r1e): the
  bead says hooked, `gt` says working, the pane says thinking. `workLane()` in `app.js`
  is the **one** place that answers "is somebody on this", by cross-referencing the
  assignee against the `panes` read, and both the Work tab and the Board tab draw through
  it. Every surface that draws the derived lane also prints the stored status beside it —
  the console may say what it thinks is happening and may never stop saying what the
  store holds (gc-sa1).
- Renderers must survive `null` data, an error string, and a still-loading panel — that is
  what `loadingOf()`, `errNote()`, and the skeleton placeholders are for.

## Conventions

- Commit messages reference the issue: `feat: thing (gc-xxx)`.
- Keep it one page and one file per concern; this project's readability *is* its documentation.
