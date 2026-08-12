"""The "questions" read: every open question in every plan, and which of them have been
answered. The cross-plan half of gc-cgp.

WHY IT IS ITS OWN READ AND NOT A FIELD OF THE BACKLOG. The bead asks for two places a
question is visible — in the plan, where it belongs contextually, and ACROSS plans, one
list of everything waiting on the operator. The first needs nothing from the server: the
Plans tab already has the plan's prose. The second is a different question entirely and it
is the one the operator will actually use, said in his own terms — he is often on a phone
with five minutes, and a list of decisions he can clear in that time is worth more than
any other view here.

That list cannot be built in the browser, because the browser has one bead's prose at a
time (`GET /api/bead`, one card) and the backlog panel carries no prose at all — putting
it there would double the largest panel on the page to serve a pane that reads one bead
(see backlog.py). So the scan happens here, over prose the `backlog` refresh has ALREADY
fetched, and what rides the snapshot is only the questions themselves.

WHAT THIS FILE KNOWS ABOUT THE FORMAT, AND IT IS DELIBERATELY ALMOST NOTHING. It knows
where a question STARTS — a ```question fence, or a heading that says OPEN QUESTIONS — and
it cuts out from there generously. What a question SAYS is decided in exactly one place,
`qBlocks()` in app.js, beside the renderer that draws it, because it is a markdown dialect
and this console has one markdown parser on purpose (gc-cmk). The front end runs that one
parser over the snippets below, the same way it runs it over a plan.

The cut being generous is what keeps it that way. A tighter cut would need this file to
know where a section ENDS, which means knowing what a heading is, which is the front end's
rule — so it would be a second copy of it, and a second copy that drifted would silently
change which questions this town thinks it has. Instead the snippet runs from the heading
to the end of the field (capped), and the front end's own parser stops where it should.
The only thing a generous cut can cost is a few hundred bytes on a panel.

WHAT IT COSTS. The scan is a regex pass over strings already in memory — free. The `bd
comments` calls are not, so they are bounded twice: only beads that actually carry a
question are asked (in a real town that is a handful, not the backlog), and never more
than MAX_ASK of them in one pass, newest first, with what was skipped reported rather than
silently dropped. It runs on a slow cadence for the same reason `backlog` does — a plan's
open questions change when somebody writes or answers one, not between two blinks.

WHY ANSWERS COME BACK THROUGH THE SAME DOOR. An answer is a `bd` comment (see answers.py),
which is where gc-tmj's decisions view already reads, so "has this been answered" needs no
second store and no new write path. This read parses them back with answers.parse() and
carries the question each one names; the front end matches question to answer by the
question's own text, which is the anchor gc-ljj settled on and for the same reason — a
plan is rewritten constantly and a position means nothing a week later.

NOTHING IN THIS FILE WRITES ANYTHING.
"""

import re

import answers
import backlog
import beads

# Where a question can start. Two spellings, because agents write both and an existing
# plan does not get worse the day a format arrives (the same bargain PL_CAPS makes for
# headings in app.js):
#
#   the FENCE is the rich form — a question, its options, and the agent's recommendation,
#   which is what gc-cgp asked for and what an agent should write from now on;
#   the HEADING is what this town's plans already say. Four questions sat unanswered on a
#   real plan under one of these while this was being written, and the bead's first
#   acceptance criterion is that they become answerable without anybody rewriting them.
FENCE = re.compile(r"^[ \t]*(`{3,}|~{3,})[ \t]*question[ \t]*$", re.I | re.M)
HEADING = re.compile(r"^[ \t]*(?:#{1,6}[ \t]*)?open questions\b.*$", re.I | re.M)

# How much of a field one candidate may carry. A fence is taken whole and is small by
# construction; a heading is cut to the end of the field, so this is what stops a plan
# whose last section is "OPEN QUESTIONS" followed by six kilobytes of appendix from
# putting all six on every poll.
SNIPPET_MAX = 2400
# Candidates per bead, beads per pass, and beads asked for their comments. The first two
# bound the payload; the third bounds the `bd` calls, which is the only cost here that is
# not free. All three are reported when they bite — a list of open questions that is
# quietly short is worse than no list, because it reads as "nothing is waiting on you".
MAX_PER_BEAD = 12
MAX_BEADS = 40
MAX_ASK = 14
# One recorded answer, trimmed for a panel that rides every snapshot. The whole thing is
# on the plan itself (through the `history` read) and in `bd comments`; what the list
# needs is enough to say the question was settled and what was settled.
ANSWER_TEXT_MAX = 400


def _snippets(text):
    """One field's question sources, in the order they appear. Strings, not parsed —
    see the header: what they say is the front end's to decide."""
    out = []
    for m in FENCE.finditer(text):
        mark = m.group(1)[0] * 3
        shut = re.compile(rf"^[ \t]*[{mark[0]}]{{3,}}[ \t]*$", re.M)
        end = shut.search(text, m.end())
        out.append((m.start(), text[m.start():end.end() if end else len(text)][:SNIPPET_MAX]))
    for m in HEADING.finditer(text):
        # A heading inside a fence is part of the fence's own text — a plan quoting a
        # plan — and taking it as a second candidate would draw the same questions twice.
        if any(start <= m.start() < start + len(snip) for start, snip in out):
            continue
        out.append((m.start(), text[m.start():m.start() + SNIPPET_MAX]))
    out.sort(key=lambda p: p[0])
    return [snip for _at, snip in out]


def _bead(bead, prose):
    """One bead's question sources across the five fields it might be written in, or None
    if it carries none. The field travels with each one because an answer records which
    field it was asked in, and a question that has left the design must not go looking for
    itself in the notes (gc-ljj's rule, one level along)."""
    found = []
    for name, _stored in backlog.PROSE:
        text = str((prose or {}).get(name) or "")
        if not text:
            continue
        for snip in _snippets(text):
            found.append({"field": name, "src": snip})
            if len(found) >= MAX_PER_BEAD:
                break
        if len(found) >= MAX_PER_BEAD:
            break
    if not found:
        return None
    return {"rig": "", "id": bead.get("id") or "", "title": bead.get("title") or "",
            "status": str(bead.get("status") or ""), "assignee": bead.get("assignee") or "",
            # Carried so the operator's list can rank by consequence instead of recency.
            # Without it every question sorts the same, and a parked plan's question
            # reaches the top of the list purely by being new (hq-91tx.6).
            "priority": bead.get("priority"),
            "updated": bead.get("updated_at") or bead.get("updated") or "",
            "sources": found, "answers": [], "answersError": None, "asked": False}


def _answers(repo, ident):
    """Every answer recorded on one bead, as (rows, error). Reads the comments this bead
    already carries — no new store, and the same call gc-tmj's decisions view makes."""
    rows, err = beads.comments(repo, ident)
    if err:
        return [], err
    out = []
    for c in rows:
        if not isinstance(c, dict):
            continue
        for a in answers.parse(str(c.get("text") or "")):
            out.append({
                "question": a["question"], "chosen": a["chosen"], "choice": a["choice"],
                "text": a["text"][:ANSWER_TEXT_MAX],
                "clipped": len(a["text"]) > ANSWER_TEXT_MAX,
                "by": str(c.get("author") or "").strip(),
                "at": str(c.get("created_at") or ""),
            })
    return out, None


def apply_answer(panel, rig, ident, comment):
    """Fold answers the console just recorded into the cached panel, and hand back a NEW
    panel dict. Same shape and same bargain as history.apply_comment(): `bd` has already
    answered, `mark_due("questions")` follows, and the authoritative read overwrites this
    a beat later.

    It exists because of what this panel IS. A question that has just been answered is no
    longer waiting on anybody, and the list it sits in is the one the operator opens to
    see what is. Leaving it there for a whole refresh reads as a press that did nothing —
    which is the failure the answer was pressed to end. In demo there is no scheduler at
    all, so this is the only thing that takes an answered question off that list, and
    without it the demo would teach the wrong thing about the loop.

    NOTHING IS MUTATED IN PLACE, for the reason snapshot() gives: a reader may be holding
    the old panel and serialising it outside the lock."""
    rows = answers.parse(str((comment or {}).get("text") or ""))
    if not rows:
        return panel
    beads_list = (panel or {}).get("beads")
    if not isinstance(beads_list, list):
        return panel
    fresh, hit = [], False
    for entry in beads_list:
        if entry.get("rig") != rig or entry.get("id") != ident:
            fresh.append(entry)
            continue
        hit = True
        said = [{"question": a["question"], "chosen": a["chosen"], "choice": a["choice"],
                 "text": a["text"][:ANSWER_TEXT_MAX],
                 "clipped": len(a["text"]) > ANSWER_TEXT_MAX,
                 "by": str((comment or {}).get("author") or ""),
                 "at": str((comment or {}).get("created_at") or "")} for a in rows]
        fresh.append({**entry, "answers": [*said, *(entry.get("answers") or [])]})
    if not hit:
        # The bead is not in this panel — it carries no question the scan found, or the
        # read has not run since it grew one. Either way there is nothing cached to be
        # stale about, and the read this write marks due will carry it.
        return panel
    return {**panel, "beads": fresh}


def state(panel, status, town):
    """The "questions" read, as (data, error) — the shape a `READS` source returns.

    It decorates the `backlog` panel rather than fetching anything of its own, like
    models.py decorates `status`: the prose it scans was read in that pass and is held
    beside that panel (backlog._PROSE), so a question can never be a cadence apart from
    the plan it is written in.
    """
    rigs = ((panel or {}).get("rigs") or [])
    if not rigs:
        # Not an empty list of questions — no backlog has landed yet. The two read very
        # differently on the page and the front end is told which this is.
        return {"beads": [], "waiting": True, "asked": 0, "skipped": 0}, None
    table = backlog.all_prose()
    found = []
    for block in rigs:
        rig = block.get("rig") or ""
        prose_rows = table.get(rig) or {}
        for bead in (block.get("beads") or []):
            # A closed plan's questions are history, not a decision waiting on anybody.
            if not isinstance(bead, dict) or bead.get("status") == "closed":
                continue
            entry = _bead(bead, prose_rows.get(bead.get("id")))
            if entry:
                entry["rig"] = rig
                found.append(entry)
    # Newest first, so what the cap drops is the oldest plan rather than an arbitrary one,
    # and so the beads whose comments get read are the ones somebody is likely working on.
    found.sort(key=lambda e: e["updated"], reverse=True)
    skipped = max(0, len(found) - MAX_BEADS)
    found = found[:MAX_BEADS]

    # Only now, and only for what survived the cap: the scan above is free and this is
    # not. A bead past MAX_ASK keeps `asked: false` and the page says its answers were not
    # checked, rather than drawing it as a question nobody has answered.
    asked = 0
    repos = dict(beads.repos(status, town))
    for entry in found:
        if asked >= MAX_ASK:
            break
        repo = repos.get(entry["rig"])
        if not repo:
            entry["answersError"] = f"no beads database for {entry['rig']!r} in this town"
            continue
        asked += 1
        entry["asked"] = True
        entry["answers"], entry["answersError"] = _answers(repo, entry["id"])
    return {"beads": found, "waiting": False, "asked": asked, "skipped": skipped}, None
