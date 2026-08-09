"""The "mq" read: which beads are sitting in a rig's merge queue right now.

WHY THIS EXISTS, AND WHY IT IS THE SMALLEST READ IN THE TABLE. It answers one question
for one strip of UI — the journey bar on the Plans tab (gc-ovv) — and that question is
the only one on the bar the bead itself cannot answer:

    `gt done` CLOSES the source bead at the moment the work is SUBMITTED, not when it
    merges. Measured on gc-8v0: closed_at 00:03, and the refinery was still arguing
    about it at 00:26.

So `closed_at` means "the worker finished", and a closed bead is either in review or
merged with nothing on the bead to tell the two apart. `bd` cannot say — the merge
request is a wisp in the rig's database with a `gt:merge-request` label, and the
console has no business reimplementing `gt mq list`'s hydration and rig filtering
against an ephemeral table. So it asks `gt`, once per rig.

The other half of the answer is already on the bead and needs no read at all: `gt`
writes a comment "MR created: <wisp id>" on the source issue when it submits
(mq_submit.go, done.go — both paths), and a comment is permanent where the wisp is
compacted away. That is what says the bead REACHED review, months later; this read is
what says it is still THERE. history.py recognises the comment; nothing here does.

A READ WITH NO PANEL, which is a first worth naming. `models` is the precedent — it
draws nothing of its own and decorates the agents every other read carries — and this
is the same shape: no tab renders `mq`, the journey strip joins against it by rig and
bead id, and a town where nothing is queued draws nothing anywhere. It is declared in
`READS` like everything else, because that table is the single place a read is declared
and a decorator that fetched itself would be exactly the request-path work constraint 2
is about.

COST. One `gt mq list <rig> --json` per rig — 1.4s for this town's two rigs, measured,
which is the same order as `queue`'s single `gt scheduler status` and nowhere near a
request path. It runs on the `history` read's cadence rather than the 20s work reads',
because those two are what one strip is drawn from and a visible skew between them
reads as a bug; a merge takes minutes rather than seconds, so 30s is well inside what
an operator watching their own bead land would notice.

AN EMPTY QUEUE AND AN UNREADABLE ONE ARE NOT THE SAME ANSWER, and this file exists to
keep them apart. `gt mq list` prints a bare `null` for an empty queue, which arrives
here as no data and no error — so it is recognised as empty explicitly rather than
falling through the "something went wrong" path. The distinction is load-bearing
downstream: "no merge request for this bead" promotes a closed bead to *merged*, and a
rig whose queue could not be read must never do that. It carries the failure per rig
instead, and says so on the strip.
"""

# The MR wisp's description is a block of `key: value` lines written by gt (see
# mq_submit.go) — the same shape `gt` parses back with ParseMRFields. Only the four
# that say what a reader wants to know are kept; the commit sha, the retry counters and
# the convoy bookkeeping are the refinery's business, not this console's.
FIELDS = ("source_issue", "branch", "target", "worker")
# Per rig. A merge queue longer than this is a refinery outage, not a queue, and the
# strip only ever looks up one bead in it.
MAX_MRS = 200


def _fields(text):
    """The `key: value` block gt writes into an MR's description, as a dict. Anything
    that is not one of those lines is ignored rather than guessed at — the description
    is gt's format, and this file reads the four keys it needs out of it."""
    out = {}
    for line in str(text or "").splitlines():
        key, sep, value = line.partition(":")
        key = key.strip().lower()
        if sep and key in FIELDS:
            out[key] = value.strip()
    return out


def _mr(row):
    """One merge request, trimmed to what the journey strip draws, or None if it does
    not name a source issue — an MR nothing can be joined to is not this read's
    business, and carrying it would only make the payload bigger."""
    fields = _fields(row.get("description"))
    source = fields.get("source_issue")
    if not source:
        return None
    return source, {
        "id": str(row.get("id") or ""),
        "at": str(row.get("created_at") or ""),
        "status": str(row.get("status") or "").strip().lower(),
        "branch": fields.get("branch", ""),
        "target": fields.get("target", ""),
        "worker": fields.get("worker", ""),
    }


def _rig(run_gt, name):
    """One rig's open merge queue as {source bead id: merge request}, plus the error if
    it could not be read at all. Keyed by source issue because that is the only way the
    journey strip ever asks the question — "is MY bead in the queue" — and a list would
    make every reader build the same index."""
    rows, err = run_gt(["mq", "list", name, "--json"], timeout=30)
    if err:
        return {}, err
    # A bare `null` is what gt prints for an empty queue. Not an error, not a missing
    # answer — an answer, and the one this read most often gets.
    if rows is None:
        return {}, None
    if not isinstance(rows, list):
        return {}, "gt mq list returned no list"
    out = {}
    for row in rows[:MAX_MRS]:
        if not isinstance(row, dict):
            continue
        found = _mr(row)
        # Newest wins on a repeat: an MR that superseded an earlier one for the same
        # bead is the one still in the queue, and gt closes the old one rather than
        # removing it the instant it is superseded.
        if found and (found[0] not in out or found[1]["at"] >= out[found[0]]["at"]):
            out[found[0]] = found[1]
    return out, None


def state(run_gt, status):
    """The whole panel, as (data, error) — the shape a `READS` source returns.

    `run_gt` is handed in for the reason queued.py's is: server.py owns it, importing
    it back would be a cycle, and a second copy of its JSON recovery is a second thing
    to keep in step with gt's warning output. The rig list is the `status` panel's,
    like every other fan-out here.

    A rig that fails costs that rig and not the panel: its error rides on its own entry,
    so the strip can say "the merge queue for billing_api could not be read" rather than
    reporting a bead as merged because nobody could see the queue it is sitting in.
    """
    rigs = (status or {}).get("rigs") if isinstance(status, dict) else None
    names = [r.get("name") for r in (rigs or [])
             if isinstance(r, dict) and r.get("name")]
    out, failed = {}, []
    for name in names:
        mrs, err = _rig(run_gt, name)
        if err:
            failed.append(f"{name}: {err}")
        out[name] = {"mrs": mrs, "error": err}
    # Only when EVERY rig failed is this a panel-level failure. One rig's dead refinery
    # is that rig's problem and is already on its own entry.
    return {"rigs": out}, ("; ".join(failed[:3]) if failed and len(failed) == len(names)
                           else None)
