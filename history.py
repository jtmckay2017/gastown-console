"""The "history" read: how a plan got to be what it says, and what was decided on the
way there.

WHY THIS EXISTS. A plan in this town is written, corrected, and rewritten — three of
them were on 2026-08-08 alone. Every one of those corrections was a design decision, and
the console showed none of them: the `backlog` read carries a bead as it stands *now*, so
a principle proposed on Tuesday and withdrawn on Wednesday leaves nothing on the page at
all. Six weeks later the question is never "what does the plan say" — it is "did we
already consider that, and why did we say no", and an agent with no memory of a rejection
cheerfully re-proposes it. That happened on zombie-prototype-1fd the day this was
written (gc-tmj).

So this read answers two questions beside the plan: what changed, and what was decided.
They are different questions with different sources, and keeping them apart is most of
the design.

WHERE THE TWO ANSWERS COME FROM

  VERSIONS come from `bd history <id> --json`, which is Dolt's own record and therefore
  costs no new storage. It is not, however, a list of changes. It is the WHOLE issue as
  it stood at every commit in the rig's database since the row existed, whether that
  commit touched this bead or not — so it is enormous and almost entirely redundant.
  Measured on the beads gc-tmj names:

      zombie-prototype-41l   1030 entries   5.5 MB   1.7s   ->   2 real versions
      zombie-prototype-1fd    106 entries   0.8 MB   0.2s   ->   5 real versions
      zombie-prototype-xb3     58 entries   0.3 MB   0.2s   ->   6 real versions

  Note what the entry count tracks: the rig's commit rate, not the plan's. A plan nobody
  has touched in a month has a longer history than one rewritten twice today. Dedupe is
  therefore not a nicety, it is the whole read — `_versions()` collapses runs of
  identical content and keeps the commit where each content first appears, which is the
  commit that made it.

  DECISIONS come from `bd comments`, and choosing comments over the other two candidates
  gc-tmj offered (a labelled section inside `design`, or a new field) is the one judgement
  call in this file. Three reasons, in order of weight:

    1. That is where they already are. The acceptance test gc-tmj sets — find that "the
       pad wins" was proposed and retracted on zombie-prototype-1fd — cannot be answered
       from the design field at all: 1fd's design has never changed since it was created.
       Both the proposal and the retraction are comments. A decisions view that read a
       field would have drawn a blank on the very case it was specified against.
    2. A comment is append-only, and the loss this bead is about is a rewrite. A decision
       kept inside `design` dies the next time an agent rewrites `design` — which is
       exactly the event the version list beside it is recording. Storing the memory of a
       rewrite in the thing being rewritten is the failure, not the fix.
    3. It needs no new field, no new write path and no schema change. gc-tmj is read-only
       by its own terms, and the console's write allowlist is a design rather than an
       oversight (see CLAUDE.md).

  What that costs, said out loud rather than hidden: a comment is prose, so "this one is
  a decision" is a JUDGEMENT and not a fact. `_classify()` matches words, keeps every
  comment either way, and reports the words it matched on — so a reader can see why a
  row is labelled and disbelieve it. Nothing is dropped by the classifier; it only sorts.

WHERE IT RUNS — A LEASE, NOT A PANEL

  1.7s and five megabytes is nowhere near a request path (CLAUDE.md constraint 2), and it
  is far too expensive to precompute for every plan in town on a cadence: nineteen plans
  would be half a minute of `bd` per pass to serve a tab nobody may have open. So this is
  the second read in the console built on a LEASE, and it is the same lease panes.watch()
  uses for the live terminal, for the same reasons — the Plans tab names the plan it has
  open on each of its polls, the scheduler reads whatever is unexpired, and a closed tab,
  a backgrounded phone and a crashed browser all stop the work the same way, by no longer
  asking. Nobody reading a plan costs nothing at all.

  The cap is lower than the watch view's (MAX_PLANS vs panes.MAX_WATCHED) because one
  lease here is a `bd history` and a `bd comments`, where one there is a capture-pane.

  MAX_COMMITS is the other bound, and it is a bound on COST, not on interest: `--limit`
  is all `bd` offers and it takes the newest n commits, so a plan in a very busy rig can
  have its oldest versions fall off the end. That is reported (`truncated`) rather than
  left to look like a plan that was never revised — a truncation nobody is told about is
  the failure this console keeps writing down.

WHAT IS DELIBERATELY NOT HERE. No branching, no merge, no restore, no "open version 3 in
full" — gc-tmj asks for one linear history plus a decisions view and says to stop if it
starts growing a graph. The diff is what a reader wants ("how did my correction land"),
and full old copies of a fourteen-kilobyte design would be the payload without being the
answer. Nothing in this file writes anything, anywhere.
"""

import difflib
import re
import threading
import time

import answers
import beads
import respond
import review

# The fields a plan is actually written in, named the way the Plans tab names them
# (app.js PLAN_FIELDS) so one label table serves both — as (key the console uses, field
# `bd` stores). Status, assignee and the rest ride along because "hooked to lapis" is
# part of how a plan changed, and a version list that showed only prose would say
# nothing happened on the day the work was handed out.
FIELDS = (
    ("design", "design"),
    ("acceptance", "acceptance_criteria"),
    ("desc", "description"),
    ("notes", "notes"),
    ("reason", "close_reason"),
    ("title", "title"),
    ("status", "status"),
    ("priority", "priority"),
    ("type", "issue_type"),
    ("assignee", "assignee"),
)
# The ones a diff is worth drawing for. The rest are single values and are shown as
# "was -> now", which is both smaller and easier to read than a one-line diff.
PROSE_FIELDS = {"design", "acceptance", "desc", "notes", "reason"}

# How far back `bd history` is asked to go. Roughly eleven megabytes at the entry sizes
# measured above, which is a scheduler thread's problem for a second and nobody else's.
# See the note on truncation at the top.
MAX_COMMITS = 2000
# Versions kept, newest first. A plan revised more than this is not being read, it is
# being audited, and the count of what was dropped is carried beside the list.
MAX_VERSIONS = 40
# Comments kept, newest first, and the length one may run to. Both are reported when
# they bite.
MAX_COMMENTS = 120
COMMENT_MAX = 4000
# AND THE BOUND THAT ACTUALLY MATTERS, because the two above multiply: forty versions of
# five prose fields, or a hundred comments of four kilobytes, is a megabyte riding every
# eight-second snapshot poll. gc-tmj asks for no unbounded query that gets slow when a
# plan has two hundred revisions, and a query that stays fast while its payload does not
# is the same defect one layer along. So each half of this read gets a character budget,
# spent NEWEST FIRST — the revision somebody is reading about is this morning's, not the
# one from six weeks ago — and what the budget did not cover is reported rather than
# quietly missing. For scale: the `backlog` panel, the largest on the page, is 58KB.
DIFF_BUDGET = 60000
DEC_BUDGET = 60000
# One line of a diff, and how many lines of one field's diff are drawn before it says
# how many more there were.
DIFF_LINE = 500
MAX_HUNKS = 80
# Unchanged lines kept either side of a change, so a hunk reads as part of a document
# rather than as a fragment.
CONTEXT = 1
# The smallest run of unchanged lines worth saying "and N lines the same" about instead
# of just drawing them.
SKIP_MIN = 3
# Opening lines shown for a field that was written, or cleared, in one go — enough to
# recognise which field it was without reprinting it.
PREVIEW = 4
# Below this, two lines that replaced each other are different lines rather than an edit
# of one line, and a word-level diff of them would be confetti.
EDIT_LIKE = 0.55

# A plan under lease costs two `bd` calls per refresh, so this is deliberately tighter
# than panes.MAX_WATCHED. Two is a reader and a second tab, which is as many plans as
# one person reads at once.
MAX_PLANS = 2
# Longer than the page's 8s poll by enough to ride out a slow one, short enough that a
# tab left on another view stops costing `bd` calls within one refresh.
PLAN_TTL = 20.0

_leases = {}                     # "rig/id" -> (rig, id, monotonic expiry)
_leases_guard = threading.Lock()


def key(rig, ident):
    """The one spelling of "which plan" — used by the lease, the payload and the front
    end alike, so a plan can never be leased under one name and looked up under another."""
    return f"{rig}/{ident}"


def watch(rig, ident):
    """Renew (or open) a lease on one plan's history, returning True if this opened one.

    Called from the HTTP path, and a dict assignment is all it does: no `bd`, no
    subprocess, nothing that can block. The read itself stays on the scheduler where
    every other slow thing in this console lives. Over the cap the least-recently-renewed
    lease is dropped rather than the new one refused, so a forgotten tab cannot lock a
    live reader out — the same bargain panes.watch() makes.

    The return value is what lets the caller wake the scheduler for a NEW lease and only
    for one. Marking the panel due on every renewal would quietly move this read's
    cadence out of the READS table and into the browser's poll rate.
    """
    rig, ident = str(rig or "").strip(), str(ident or "").strip()
    if not rig or not ident or len(rig) > 120 or len(ident) > 120:
        return False
    k = key(rig, ident)
    now = time.monotonic()
    with _leases_guard:
        for dead in [n for n, (_r, _i, exp) in _leases.items() if exp <= now]:
            del _leases[dead]
        fresh = k not in _leases
        while fresh and len(_leases) >= MAX_PLANS:
            del _leases[min(_leases, key=lambda n: _leases[n][2])]
        _leases[k] = (rig, ident, now + PLAN_TTL)
        return fresh


def _leased():
    now = time.monotonic()
    with _leases_guard:
        return [(r, i) for r, i, exp in _leases.values() if exp > now]


# ---------------------------------------------------------------------------
# The diff
#
# "Readable — prose diff, not a wall of red and green" is the requirement, and the two
# things that make the difference are both here: unchanged text is skipped rather than
# printed, and a line that was EDITED is drawn as one line with the changed words marked
# rather than as a deleted line above an added one. A correction to a plan is usually a
# sentence being reworded, and seeing the sentence twice is what makes a diff unreadable.

# Words and the whitespace between them, kept as separate pieces so a rejoin is exact.
_WORDS = re.compile(r"(\s+)")


def _lines(text):
    return [ln.rstrip()[:DIFF_LINE] for ln in str(text or "").replace("\r\n", "\n").split("\n")]


def _segments(was, now):
    """One reworded line as [(mark, text)] — "=" kept, "-" gone, "+" arrived. Word
    granularity, because a character-level diff of prose marks the insides of words and
    reads as noise."""
    a, b = _WORDS.split(was), _WORDS.split(now)
    out = []
    for tag, i1, i2, j1, j2 in difflib.SequenceMatcher(None, a, b, autojunk=False).get_opcodes():
        if tag in ("equal", "delete", "replace") and i1 != i2:
            out.append(("=" if tag == "equal" else "-", "".join(a[i1:i2])))
        if tag in ("insert", "replace") and j1 != j2:
            out.append(("+", "".join(b[j1:j2])))
    return [[mark, text] for mark, text in out if text]


def _blank(rows):
    return all(not r.strip() for r in rows)


def _hunks(was, now):
    """Two versions of one prose field -> the changed parts of it, with a little context.

    Returns (hunks, added, removed, dropped). A hunk is one of:
      ["skip", n]              n unchanged lines passed over
      ["same", text]           a line of context
      ["cut",  text]           a line that went
      ["put",  text]           a line that arrived
      ["edit", [[mark, text]]] one line reworded, marked word by word
    """
    a, b = _lines(was), _lines(now)
    ops = difflib.SequenceMatcher(None, a, b, autojunk=False).get_opcodes()
    out, added, removed, dropped = [], 0, 0, 0

    def emit(hunk):
        # Past the cap only the CHANGED lines are counted as dropped: context and skip
        # markers are the diff talking about itself, and reporting "and 40 more lines"
        # when thirty of them were unchanged would overstate what is missing.
        nonlocal dropped
        if len(out) < MAX_HUNKS:
            out.append(hunk)
        elif hunk[0] in ("cut", "put", "edit"):
            dropped += 1

    for n, (tag, i1, i2, j1, j2) in enumerate(ops):
        if tag == "equal":
            rows = a[i1:i2]
            # No context before the first change or after the last one: a diff does not
            # start by quoting the paragraph above it.
            want_head, want_tail = n > 0, n < len(ops) - 1
            if len(rows) <= CONTEXT * (want_head + want_tail):
                for r in rows:
                    emit(["same", r])
                continue
            head = rows[:CONTEXT] if want_head else []
            tail = rows[len(rows) - CONTEXT:] if want_tail else []
            gap = len(rows) - len(head) - len(tail)
            # "1 unchanged line" costs a reader more than the line does. Below the
            # threshold the gap is simply drawn.
            if gap < SKIP_MIN:
                head, tail, gap = rows, [], 0
            for r in head:
                emit(["same", r])
            if gap:
                emit(["skip", gap])
            for r in tail:
                emit(["same", r])
            continue
        cut, put = a[i1:i2], b[j1:j2]
        # A change that is only blank lines is a reflow, not a revision. It still counts
        # in the tallies below — the field did move — but it is not drawn.
        if _blank(cut) and _blank(put):
            continue
        removed += len(cut)
        added += len(put)
        # A correction to a plan is usually a sentence being reworded, sometimes with
        # more added under it. Lines that clearly replaced each other are paired off the
        # front and drawn as ONE line with the changed words marked; the moment two lines
        # stop resembling each other the pairing stops and the rest is a plain
        # removal-then-addition. Printing a reworded sentence twice, once in red and once
        # in green, is most of what makes a diff unreadable — and pairing two lines that
        # have nothing to do with each other is the other half.
        paired = 0
        while (paired < min(len(cut), len(put))
               and difflib.SequenceMatcher(None, cut[paired], put[paired]).ratio() >= EDIT_LIKE):
            paired += 1
        for x, y in zip(cut[:paired], put[:paired]):
            emit(["edit", _segments(x, y)] if x != y else ["same", x])
        for r in cut[paired:]:
            emit(["cut", r])
        for r in put[paired:]:
            emit(["put", r])
    return out, added, removed, dropped


# ---------------------------------------------------------------------------
# The versions

def _fields(issue):
    """One history entry, reduced to the fields a reader is being shown. Everything is a
    string: `bd` sends priority as a number and status as a word, and comparing them for
    "did this move" wants one type, not two."""
    out = {}
    for name, stored in FIELDS:
        v = issue.get(stored)
        out[name] = "" if v is None else str(v).strip()
    return out


def _versions(rows):
    """`bd history`'s entries -> the versions a person would recognise, newest first.

    The collapse is the read. Runs of identical content become one version stamped with
    the OLDEST commit in the run, because that is the commit where the content first
    appeared and therefore the one that made it — the newest is merely the last commit
    that happened to leave it alone.
    """
    # Oldest first, so a run of identical content starts at its start. `bd` hands these
    # back newest-first today; the sort is asserted rather than inherited for the same
    # reason every list in app.js asserts its own (gc-feh) — the order is load-bearing
    # here, and a reversal would silently stamp every version with the LAST commit that
    # left it alone instead of the one that made it.
    entries = sorted(reversed(rows),
                     key=lambda e: str((e or {}).get("CommitDate") or "")
                     if isinstance(e, dict) else "")
    seen = []
    for entry in entries:
        issue = entry.get("Issue") if isinstance(entry, dict) else None
        if not isinstance(issue, dict):
            continue
        fields = _fields(issue)
        if seen and seen[-1]["fields"] == fields:
            continue
        seen.append({"at": str(entry.get("CommitDate") or ""),
                     "by": str(entry.get("Committer") or "").strip(),
                     "fields": fields})

    out = []
    for i, v in enumerate(seen):
        prev = seen[i - 1]["fields"] if i else None
        moved = [] if prev is None else [k for k, _s in FIELDS if prev[k] != v["fields"][k]]
        row = {"at": v["at"], "by": v["by"], "first": prev is None, "changed": moved}
        if prev is None:
            # The bead as it was filed. No diff — the "diff" against nothing is the whole
            # plan, which the reader already has above them. What it says instead is what
            # was already written down at the moment it was created, which is the useful
            # fact: a bead filed with a plan on it was thought about before it was filed.
            row["written"] = [k for k, _s in FIELDS
                              if v["fields"][k] and k in PROSE_FIELDS]
            row["values"] = {k: v["fields"][k] for k, _s in FIELDS
                             if v["fields"][k] and k not in PROSE_FIELDS}
        else:
            row["diffs"] = {k: _field_diff(k, prev[k], v["fields"][k]) for k in moved}
        out.append(row)
    out.reverse()                                # newest first, like every list here
    return out


def _lead(text, rows=PREVIEW):
    """The first few lines that say something — what a field opens with. Enough to
    recognise it by; not the field."""
    out = [ln for ln in _lines(text) if ln.strip()][:rows]
    return "\n".join(out)


def _field_diff(name, was, now):
    """What one field's change looks like on the page.

    Three shapes, because one diff renderer for all of them would be the wall of red and
    green gc-tmj asks not to have. A short field (status, assignee) is "was -> now",
    which is smaller and clearer than a diff of one line. A field written for the FIRST
    time is not a change to anything — diffing it against nothing marks every line of a
    fourteen-kilobyte plan as new, which says only that it is new, at the price of the
    whole plan. It is drawn as its size and its opening lines instead, and the plan
    itself is already on the page above. Only a field that was there before and is
    different now gets hunks — which is where a diff is actually the answer."""
    if name not in PROSE_FIELDS:
        return {"kind": "value", "was": was[:DIFF_LINE], "now": now[:DIFF_LINE]}
    if not was:
        return {"kind": "new", "lines": len(_lines(now)), "chars": len(now),
                "lead": _lead(now)}
    if not now:
        return {"kind": "cleared", "lines": len(_lines(was)), "chars": len(was),
                "lead": _lead(was)}
    hunks, added, removed, dropped = _hunks(was, now)
    return {"kind": "prose", "hunks": hunks, "added": added, "removed": removed,
            "dropped": dropped, "wasLen": len(was), "nowLen": len(now)}


# ---------------------------------------------------------------------------
# The decisions
#
# A comment is prose and this is a guess at what kind of prose. Every guess is shown
# with the words it was made from, nothing is hidden on the strength of one, and the
# order is the order they were written.

# The console's own audit trail, from dispatch.py. Matched first and exactly, because
# these are the one kind of comment on a bead whose author is this program.
APPROVAL = "APPROVED FOR DISPATCH"
APPROVAL_FAILED = "DISPATCH FAILED AFTER APPROVAL"
# ...and from close.py, the third kind this program writes: the reason a plan stopped
# (gc-43d). It is the loudest decision in a plan's life — everything else in this list
# argues about what a plan should say, and this one ends it — so it gets its own label
# rather than landing under "note", which is where an unrecognised comment goes.
CLOSURE = "CLOSED THIS PLAN"
CLOSURE_FAILED = "CLOSE FAILED AFTER IT WAS RECORDED"
# ...and the other kind, from review.py: a human's markup of the plan, quoted passage by
# quoted passage (gc-ljj). IMPORTED rather than restated, unlike the two above it: this
# module does not merely recognise a review, it parses one back into the notes the Plans
# tab draws in place, so the format is a contract between two files and a second copy of
# it is the divergent-copies failure this town keeps paying for. The two strings above
# are restated because recognising a prefix is not reading a format; if either ever needs
# parsing, it should be imported the same way.
REVIEW = review.MARK
# ...and the third kind, from answers.py: the operator's answers to the questions a plan
# asked him (gc-cgp). Imported for the same reason REVIEW is and not for the reason the
# two above are restated — this module parses the record back into the answers the Plans
# tab draws against the questions, so the format is a contract between two files.
#
# It belongs in THIS list rather than in a store of its own because an answer IS a
# decision, which is gc-cgp's fifth point: "the durable record of WHY the plan says what
# it says, and exactly what stops the answer being re-litigated". Six weeks later the
# question is never "what did he say", it is "what else was on the table" — which is the
# gap gc-tmj was filed about, and the reason the options travel in the record.
ANSWERED = answers.MARK
# ...and the fifth kind, from respond.py: the console's own record of who was sent to
# answer a review, and why that role (gc-v9x). Restated-by-import like the two above it
# rather than typed out like APPROVAL, but for the weaker of the two reasons — nothing
# here parses the body back, it only recognises the prefix — so it is imported simply
# because respond.py already owns the string and a second copy of a marker is the
# divergent-copies failure this town keeps paying for (hq-m2p).
#
# It belongs in this list because "the plan says so" is gc-v9x's first acceptance
# criterion and this is where that happens: a review that quietly spawned work is worse
# than one that waited, so the dispatch is a row in the same list as the review that
# caused it, directly under it, in the order the two were written.
RESPONSE = respond.MARK
RESPONSE_FAILED = respond.FAIL_MARK
# ...and the last of them is the only one written by neither a human nor this console:
# gt's own back-link from a bead to the merge request that carries its work (gc-ovv —
# mq_submit.go and done.go both write it, verbatim, on every submission). Restated here
# rather than imported, because gastown is not a module this console can import and a
# regex over one line is not a format being parsed. It is recognised for two reasons: it
# is the ONLY durable trace that a bead ever reached review — the merge request itself is
# an ephemeral wisp and is compacted away, where this comment is permanent — and
# unlabelled it sat in the decisions list as somebody's Note, which is the one thing this
# classifier must not do to a comment whose meaning is exact. Anchored at the head like
# every prefix above it: "MR created:" three paragraphs down is prose.
MR_MADE = re.compile(r"^MR created:\s*(\S+)")

# How much of a comment a RETRACTION signal has to appear in. A retraction announces
# itself: every one this town has written opens with the word — "CORRECTION to my
# previous comment", "CORRECTION — RIGHT STICK, not left". Deep in the body the same
# words mean something else entirely, and the cost of getting that wrong is high, because
# "Retraction" is the loudest label on the page. One real comment already proved it: a
# mayor's note whose fourth paragraph said one of its own points was "superseded by T1"
# read as a withdrawal of an unrelated decision from the day before.
RETRACT_HEAD = 300
# Ordered: a retraction is also full of decision words, so it has to be tested first.
SIGNALS = (
    ("retracted", re.compile(
        r"\b(retract\w*|withdraw\w*|withdrawn|correction|corrected|supersed\w*|"
        r"reversed|revers\w*\s+course|i\s+was\s+wrong|that\s+is\s+wrong|"
        r"scratch\s+that|no\s+longer\s+(?:holds|stands|true|applies))\b", re.I)),
    ("decision", re.compile(
        r"\b(decision|decided|we\s+chose|chose\s+to|we\s+will\s+not|will\s+not\s+be|"
        r"reject\w*|ruled\s+out|out\s+of\s+scope|not\s+doing|agreed|chose|chosen|"
        r"direction\s+of\s+travel|principle|instead|the\s+right\s+shape|"
        r"deliberately|on\s+purpose)\b", re.I)),
)
# The first thing somebody actually said, as opposed to the first thing they wrote about
# it. Quotes are how this town's plans carry the operator's own words, and the phrase
# inside them is almost always the decision itself. The bounds on either side stop an
# apostrophe in "don't" from opening a quote that closes in "isn't".
QUOTE = re.compile(
    r"""(?:^|(?<=[\s(\[]))(?:['"“])([^\n'"“”]{12,240})(?:['"”])"""
    r"""(?=[\s.,;:)\]!?]|$)""", re.M)
HEAD_MAX = 160


def _classify(text, notes, said):
    """(kind, the words that decided it). "note" means nothing matched, which is most
    comments and is not a judgement about their worth.

    Every kind but two is an exact match rather than a guess. A review, a set of
    answers, an approval, a closure, a dispatched response and gt's own merge-request
    back-link are all formats written by a PROGRAM: `notes` and `said` are what
    review.py's and answers.py's own parsers got out of the body, so the label is "this
    parsed as one" rather than "this looks like one", and the rest are matched by prefix
    at the head. A comment opening with one of those words that does not parse is
    somebody's prose and is classified below with everything else. Only the two SIGNALS
    patterns are reading English."""
    head = text.lstrip()
    if notes:
        return "review", f"{REVIEW} — {len(notes)} note{'' if len(notes) == 1 else 's'}"
    if said:
        return "answer", f"{ANSWERED} — {len(said)} question{'' if len(said) == 1 else 's'}"
    if head.startswith(APPROVAL):
        return "approval", APPROVAL
    if head.startswith(APPROVAL_FAILED):
        return "approval-failed", APPROVAL_FAILED
    if head.startswith(CLOSURE):
        return "closure", CLOSURE
    if head.startswith(CLOSURE_FAILED):
        return "closure-failed", CLOSURE_FAILED
    if head.startswith(RESPONSE):
        return "response", RESPONSE
    if head.startswith(RESPONSE_FAILED):
        return "response-failed", RESPONSE_FAILED
    made = MR_MADE.match(head)
    if made:
        return "mr", made.group(0)
    for kind, pattern in SIGNALS:
        # A decision can be stated anywhere in a comment — "REJECTED: freezing all three
        # at once" three paragraphs down is still the decision. A retraction may only be
        # announced at the top; see RETRACT_HEAD.
        found = pattern.search(text[:RETRACT_HEAD] if kind == "retracted" else text)
        if found:
            return kind, found.group(0)
    return "note", ""


def _head(text):
    """The first line that says something, clipped. It is the row somebody scans."""
    for line in text.splitlines():
        line = line.strip()
        if line:
            return line[:HEAD_MAX] + ("…" if len(line) > HEAD_MAX else "")
    return ""


def _decisions(rows):
    """`bd comments` -> the decision record, oldest first, with retractions tied to what
    they withdraw.

    The tie is by author and by position: a retraction withdraws the most recent earlier
    decision, preferring one by the same person, because that is what a correction to
    one's own comment is. It is a guess like the classification is, it is drawn as a
    link between two rows the reader can read both of, and it is never used to hide
    either of them.
    """
    out = []
    for c in rows:
        if not isinstance(c, dict):
            continue
        text = str(c.get("text") or "").strip()
        if not text:
            continue
        clipped = len(text) > COMMENT_MAX
        # Parsed BEFORE the clip, because a review's last note would otherwise be
        # truncated into a note anchored to half a quote — and a note that quotes half a
        # sentence would anchor to a passage nobody marked. A review past the clip loses
        # whole notes at the end and says so, rather than losing the end of one.
        notes = review.parse(text)
        # Parsed before the clip for the same reason the notes are, and one step further:
        # an answer's last line is the free text somebody typed, and truncating that would
        # record a decision as half a sentence.
        said = answers.parse(text)
        kind, signal = _classify(text, notes, said)
        quote = QUOTE.search(text)
        out.append({
            "id": str(c.get("id") or ""),
            "at": str(c.get("created_at") or ""),
            "by": str(c.get("author") or "").strip(),
            "kind": kind,
            "signal": signal,
            # The merge request this bead's work went out as, for the one comment that
            # names one. It is carried as a field rather than left in the text because
            # the journey strip joins on it against the `mq` read — "is this MR still
            # in the queue" is the difference between in review and merged — and a
            # front end re-parsing gt's sentence would be a second copy of the format
            # this classifier exists to own.
            "mr": (MR_MADE.match(text.lstrip()).group(1) if kind == "mr" else ""),
            "head": (f"{len(notes)} note{'' if len(notes) == 1 else 's'} on this plan"
                     if notes else
                     f"{len(said)} question{'' if len(said) == 1 else 's'} answered"
                     if said else _head(text)),
            # A review's notes, each with the passage it was written against. This is
            # what the Plans tab anchors in the rendered plan; the `text` beside it is
            # still the whole comment, because the decisions list draws every comment the
            # same way and a review has to be readable there too.
            "notes": notes,
            # An answer pass, each entry carrying the question it settles, the options
            # that were on the table and which one was taken (gc-cgp). This is what the
            # Plans tab matches against the questions in the plan above, and it is why
            # the record keeps the options rather than only the choice.
            "answers": said,
            "quote": (quote.group(1).strip() if quote else ""),
            # A review or an answer pass carries its parsed entries INSTEAD of its body,
            # not as well as it: the body is those same entries plus two sentences of the
            # console's own boilerplate, and carrying both would double the largest kind
            # of comment on the page for nothing. Every other comment is prose nobody
            # parsed and carries all of it.
            "text": "" if (notes or said) else text[:COMMENT_MAX] + ("…" if clipped else ""),
            "clipped": clipped and not notes and not said,
        })
    out.sort(key=lambda d: (d["at"], d["id"]))

    for i, d in enumerate(out):
        if d["kind"] != "retracted":
            continue
        before = out[:i]
        target = (next((e for e in reversed(before)
                        if e["by"] == d["by"] and e["kind"] == "decision"), None)
                  or next((e for e in reversed(before) if e["kind"] == "decision"), None))
        if target:
            d["withdraws"] = {"id": target["id"], "head": target["head"],
                              "quote": target["quote"], "at": target["at"]}
            target["withdrawnBy"] = {"id": d["id"], "head": d["head"],
                                     "quote": d["quote"], "at": d["at"]}
    out.reverse()                                # newest first, like every list here
    return out


# ---------------------------------------------------------------------------
# Fitting the payload
#
# Both of these spend a budget newest-first and REPLACE what they cannot afford with a
# note about what is missing. Neither drops a row: a version that lost its diff is still
# a version, with its date, its author and which fields moved, and a comment that lost
# its body still says who decided what and when. Losing the row would be the console
# quietly reporting a shorter history than the store holds, which is the one thing this
# feature exists to stop.

def _fit_versions(versions, budget=DIFF_BUDGET):
    """Versions, newest first, with the diffs that fit. A prose diff past the budget
    keeps its before-and-after sizes so the row can still say how much moved."""
    for v in versions:
        for name, d in (v.get("diffs") or {}).items():
            if d.get("kind") != "prose":
                continue
            if budget <= 0:
                v["diffs"][name] = {"kind": "over", "wasLen": d["wasLen"],
                                    "nowLen": d["nowLen"], "added": d["added"],
                                    "removed": d["removed"]}
                continue
            budget -= sum(_cost(h) for h in d["hunks"])
    return versions


def _cost(hunk):
    """What one hunk costs the payload. Three shapes carry text three ways — a line, a
    line-count, and a list of marked-up words — so this is the one place that knows all
    three, rather than a length calculation copied beside each of them."""
    body = hunk[1]
    if isinstance(body, str):
        return len(body)
    if isinstance(body, list):
        return sum(len(t) for _m, t in body)
    return 0                                     # ["skip", n] — a number, not text


def _fit_decisions(decisions, budget=DEC_BUDGET):
    """Decisions, newest first, with the bodies that fit. A comment past the budget keeps
    its headline, its quote and its classification — everything the list is read for —
    and says where to read the rest."""
    for d in decisions:
        if budget > 0:
            # A review's or an answer pass's cost is its parsed entries, since its body was
            # replaced by them above.
            budget -= (len(d["text"])
                       or sum(len(n["quote"]) + len(n["text"]) for n in d["notes"])
                       or sum(len(a["question"]) + len(a["text"])
                              + sum(len(o) for o in a["options"]) for a in d["answers"]))
            continue
        d["text"], d["notes"], d["answers"], d["folded"] = "", [], [], True
    return decisions


# ---------------------------------------------------------------------------
# The read

def _plan(repo, rig, ident):
    """One plan's history, as the payload entry the front end draws. A failure is
    reported on the entry rather than raised: one unreadable plan is that plan's problem,
    not the panel's, and the tab has to be able to say which half it could not get."""
    out = {"rig": rig, "id": ident, "versions": [], "decisions": [],
           "commits": 0, "truncated": False, "error": None, "decisionsError": None}
    rows, err = beads.history(repo, ident, MAX_COMMITS)
    if err:
        out["error"] = err
    else:
        out["commits"] = len(rows)
        # Exactly at the limit means `bd` stopped counting, not that the bead is that
        # old. Anything before this is not in hand and the page must not imply it is.
        out["truncated"] = len(rows) >= MAX_COMMITS
        versions = _versions(rows)
        out["dropped"] = max(0, len(versions) - MAX_VERSIONS)
        out["versions"] = _fit_versions(versions[:MAX_VERSIONS])

    said, err = beads.comments(repo, ident)
    if err:
        out["decisionsError"] = err
    else:
        decisions = _decisions(said)
        out["decisionsDropped"] = max(0, len(decisions) - MAX_COMMENTS)
        out["decisions"] = _fit_decisions(decisions[:MAX_COMMENTS])
    return out


def apply_comment(panel, rig, ident, comment):
    """Fold a comment the console just recorded into the cached panel, and hand back a NEW
    panel dict. The same shape and the same bargain as backlog.apply_write(): `bd` has
    already answered, `mark_due("history")` follows, and the authoritative read overwrites
    all of this a beat later.

    Named for the comment and not for the writer of it (gc-cgp): a review, a pass of
    answers and a closure (gc-43d) are three records, and this end of it is the same
    operation for all three — parse the one comment `bd` just took, put it at the top of
    the list. It knows about none of them: it runs whatever it is handed through the same
    _decisions() the read uses, so a record the classifier has never seen lands in the
    list as a plain note rather than not landing at all. A second copy of this keyed on
    which module called would be three places to get the newest-first ordering wrong.

    It exists for two reasons rather than one. Live, the `history` read is on a thirty
    second cadence and a note that took half a minute to appear under the passage it was
    written against reads as a write that did not land. In demo there is no scheduler at
    all, so this is the only thing that makes either record visible — which is what keeps
    the whole loop checkable with `--demo`, the way the bead writes already are.

    NOTHING IS MUTATED IN PLACE, for the reason snapshot() gives: a reader may be holding
    the old panel and serialising it outside the lock."""
    k = key(rig, ident)
    entry = ((panel or {}).get("plans") or {}).get(k)
    if entry is None:
        # No lease on this plan, so there is nothing cached to be stale — the read the
        # tab's own poll opens will carry the comment on its own.
        return panel
    said = _decisions([comment])
    if not said:
        return panel
    # Newest first, like the list this is joining. The budget is not re-spent: one more
    # comment cannot push the panel past it by more than that comment, and re-fitting
    # here would fold somebody else's row on the beat their own note landed.
    fresh = {**entry, "decisions": [*said, *(entry.get("decisions") or [])]}
    return {**panel, "plans": {**panel["plans"], k: fresh}}


def state(status, town):
    """The "history" read: {plan key: its versions and decisions} for the plans under
    lease, as (data, error) — the shape a `READS` source returns.

    Free when nobody is reading one, which is nearly always: an empty lease list returns
    before it asks `gt` for the repo list, let alone `bd` for anything.
    """
    live = _leased()
    if not live:
        return {"plans": {}}, None
    repos = dict(beads.repos(status, town))
    out = {}
    for rig, ident in live:
        repo = repos.get(rig)
        if not repo:
            # The rig list comes from the same `status` read the Plans tab's rigs come
            # from, so this is a plan in a rig the console can no longer see rather than
            # a name somebody invented — and it is worth saying which.
            out[key(rig, ident)] = {"rig": rig, "id": ident, "versions": [],
                                    "decisions": [], "commits": 0, "truncated": False,
                                    "error": f"no beads database for {rig!r} in this town",
                                    "decisionsError": None}
            continue
        out[key(rig, ident)] = _plan(repo, rig, ident)
    return {"plans": out}, None
