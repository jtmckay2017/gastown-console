"""Reviewing a plan — the console's sixth write, and the smallest one.

WHAT IT IS. The operator reads a plan on the Plans tab, marks passages in it, and writes
a sentence against each one. Pressing Send records the whole pass as ONE comment on the
bead and mails the agent with the quotes in the message. That is the entire capability:
append prose to a bead the console has already drawn.

WHY IT IS NOT A NEW RISK CLASS, said plainly because CLAUDE.md is right that a new write
endpoint is a design decision rather than a routine addition. This one adds nothing to
what the console can destroy: `bd comment` is append-only, it touches no field an agent
or an operator is writing a plan in, it cannot close, delete, reassign or dispatch
anything, and it is bounded by the same two checks every other bead write here is — the
rig has to be one the `backlog` read carried and the id has to be a bead that rig's block
carried. It is `dispatch.py`'s guard 3 without the dispatch: the console already writes
comments on beads, and this is the same call with a human's sentence in it instead of an
audit record.

WHY A COMMENT AND NOT A FIELD. Three reasons, and history.py's header argues all three
for the read half of the same decision:

  1. A comment survives the rewrite of the plan it is about. A review written into
     `notes` dies the next time an agent rewrites `notes`, which is precisely the event
     a review is trying to cause.
  2. `notes` is one of the fields `dispatch.py` PINS. A review written there would move
     the very thing an approval promises has not moved, so the console would be
     invalidating its own approvals by leaving feedback.
  3. It is where the agent already looks, and where gc-tmj's decisions view already
     reads. A comment that changed the plan IS a decision, and it lands in that list for
     free rather than needing a second surface to be visible in.

ONE COMMENT PER PASS, NOT ONE PER NOTE. A review is one act — one reader, one sitting,
one timestamp — and the bead asked for review rather than chat. It is also the cheaper
answer by the margin that matters here: every comment is a permanent Dolt commit, so a
five-note review is one commit rather than five (see the town's dolt-health guidance).
The display shape and the storage shape differ on purpose; `parse()` below is what turns
one comment back into the notes it carries, and the front end draws them one per anchor.

THE FORMAT IS THE CONTRACT between this file and history.py, which reads it back. It is
written down once, here, and history.py imports it rather than restating it — two copies
of a marker string is the divergent-copies failure this town keeps paying for (hq-m2p),
and dispatch.py's marker is already restated in history.py, which is one too many.

WHAT IT DOES NOT DO. It does not resolve, edit or delete a note — a comment is
append-only in `bd` and it stays append-only here. It does not mail anything: the send
is the existing `POST /api/mail`, called separately by the front end after this one has
landed, so waking an agent stays the one write that has always done it. And it never
re-anchors a note whose quoted text has gone; the quote travels with the note precisely
so the reader can be shown what it was about and told it is stale.

DEMO records nothing and calls nothing: the same validation, the same payload, with the
`bd` call skipped and history.apply_comment() patching the cached panel instead — which
is what the live path uses anyway so a note is on the page before the next read lands.
"""

import time

import beads
import edit

# The line every review comment starts with, and the whole of how one is recognised on
# the way back in. It has to stay stable for the same reason dispatch.py's does: change
# it and every review recorded before the change reads as somebody's loose prose.
MARK = "REVIEW"
# One note's parts, on the wire. `[n] <field label>` opens it, `>` quotes the passage a
# line at a time (a blank line inside the quote is a bare `>`, so only a genuinely empty
# line ends it), and the note itself follows the rule.
RULE = "—"
# What a request may carry. Generous for a real review of a real plan and nowhere near
# what a bead can hold, so these bite only on something that is not a review.
MAX_NOTES = 40
QUOTE_MAX = 2000
NOTE_MAX = 4000
# The five long fields a plan is written in, under the console's own names for them —
# taken from backlog.PROSE via edit.py rather than restated, so a field this console
# cannot draw is a field a note cannot claim to be anchored in. A note with no field at
# all is allowed: that is one written against the plan as a whole.
FIELDS = {name: label for name, label in (
    ("design", "Proposed plan"), ("acceptance", "Acceptance criteria"),
    ("desc", "Gathered context"), ("notes", "Notes"), ("reason", "Why it closed"))}


# ---------------------------------------------------------------- the format

def render(notes, at, client):
    """One review pass, as it goes onto the bead. Written to be read by an AGENT first —
    that is the whole point of quoting the passage — and by a person six weeks later
    second, which is why it says where it came from and what it cannot know about who
    wrote it. Same honesty as dispatch.py's record: this console has no per-operator
    authentication, so it names the machine and not a person."""
    head = [
        f"{MARK} — {len(notes)} note{'' if len(notes) == 1 else 's'} on this plan, "
        f"{at}, read in the Gas Town console from {client}.",
        "Each note quotes the passage it is about, exactly as the plan read at the time. "
        "If a quote no longer matches the plan, the plan moved after the note was "
        "written — trust the plan and say so.",
    ]
    body = []
    for i, note in enumerate(notes, 1):
        label = FIELDS.get(note["field"], "") or "The plan"
        body.append(f"[{i}] {label}")
        body.extend(f">{' ' + line if line else ''}" for line in note["quote"].split("\n"))
        body.append(RULE)
        body.append(note["text"])
        body.append("")
    return "\n".join([*head, "", *body]).rstrip() + "\n"


def parse(text):
    """A review comment, back into the notes it carries — [{field, quote, text}], or []
    if this is not one.

    Deliberately forgiving in one direction only: a line it does not recognise ends the
    note it was in rather than being swallowed by it, so the worst a malformed record can
    do is show fewer notes than were written. It can never show a note anchored to a
    quote somebody did not write, which is the failure that matters — a comment attached
    to the wrong paragraph is worse than one that is lost.
    """
    lines = str(text or "").splitlines()
    if not lines or not lines[0].lstrip().startswith(MARK):
        return []
    labels = {label: name for name, label in FIELDS.items()}
    out, cur = [], None
    for line in lines[1:]:
        head = head_of(line)
        if head is not None:
            if cur:
                out.append(cur)
            cur = {"field": labels.get(head, ""), "quote": [], "text": [],
                   "in": "quote", "label": head}
            continue
        if cur is None:
            continue
        if cur["in"] == "quote":
            if line.startswith(">"):
                cur["quote"].append(line[2:] if line.startswith("> ") else line[1:])
            elif line.strip() == RULE:
                cur["in"] = "text"
            elif line.strip():
                # Neither a quote line nor the rule: this record is not shaped the way
                # render() writes one, so the note stops here rather than absorbing prose
                # that might belong to something else.
                out.append(cur)
                cur = None
            continue
        cur["text"].append(line)
    if cur:
        out.append(cur)
    done = []
    for n in out:
        body = "\n".join(n["text"]).strip()
        if not body:
            continue
        done.append({"field": n["field"], "label": n["label"],
                     "quote": "\n".join(n["quote"]).strip(), "text": body})
    return done


def head_of(line):
    """`[3] Proposed plan` -> "Proposed plan", or None. The number is the author's own
    and is not trusted to be sequential — it is a label in the record, not an index.

    Public, and the one thing in this file answers.py imports (gc-cgp). That record is a
    different record with a different parser, but the line that OPENS an entry is the same
    line — a number in brackets and which of the plan's five fields this one is about —
    and two spellings of it would be two ways for a record to stop being recognised. The
    entry's insides are each file's own; this envelope is shared, once."""
    stripped = line.strip()
    if not stripped.startswith("[") or "]" not in stripped:
        return None
    n, _, rest = stripped[1:].partition("]")
    return rest.strip() if n.strip().isdigit() else None


# ---------------------------------------------------------------- the write

def apply(body, repos, panel, demo, client):
    """One review pass recorded on one bead, as (payload, http status) — the shape every
    WRITE_ACTIONS entry returns.

    The two bounds are edit.py's and they are checked in the same order for the same
    reasons: the rig has to be one the backlog read carried, which is what keeps a
    crafted `rig` from reaching a database, and the repo comes from `beads.repos()` by
    exact label rather than from the request, which is what keeps a `bd` call out of the
    wrong rig's Dolt (hq-rin)."""
    rig = str(body.get("rig") or "").strip()
    block = next((r for r in ((panel or {}).get("rigs") or []) if r.get("rig") == rig), None)
    if block is None:
        return edit.no(f"{rig or '(none)'} is not a rig the console has read a backlog for", 400)
    repo = dict(repos).get(rig)
    if repo is None and not demo:
        return edit.no(f"no beads repo for {rig} — the console will not guess at one", 400)
    ident = str(body.get("id") or "").strip()
    if not edit.carried(block, ident):
        return edit.no(f"{ident or '(none)'} is not one of the beads this rig's backlog "
                       "carried — reload the plans list and try again", 404)
    notes, err = _clean(body.get("notes"))
    if err:
        return edit.no(err, 400)

    at = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    text = render(notes, at, client)
    if not demo:
        _, err = beads.write(repo, ["comment", ident, text])
        if err:
            # Nothing partial is possible here — it is one comment — so the front end can
            # keep every note it was holding and the operator can press again.
            return edit.no(f"the review could not be recorded on {ident}: {err}. Nothing "
                           "was written and nothing was sent — your notes are still here", 502)
    n = len(notes)
    return ({"ok": True, "rig": rig, "id": ident, "at": at,
             "comment": {"id": f"review-{at}", "author": beads.ACTOR, "created_at": at,
                         "text": text},
             "detail": f"recorded {n} note{'' if n == 1 else 's'} on {ident}"}, 200)


def _clean(raw):
    """The notes a request is asking to record, as (notes, error). Every bound is a
    refusal rather than a truncation: a review silently recorded shorter than it was
    written is the console lying about what the operator said."""
    if not isinstance(raw, list) or not raw:
        return None, "a review has to carry at least one note"
    if len(raw) > MAX_NOTES:
        return None, (f"{len(raw)} notes is more than the {MAX_NOTES} the console records "
                      "in one pass — send these, then carry on")
    out = []
    for i, note in enumerate(raw, 1):
        if not isinstance(note, dict):
            return None, f"note {i} is not shaped like a note"
        field = str(note.get("field") or "").strip()
        if field and field not in FIELDS:
            return None, f"note {i} claims to be about {field}, which is not a field of a plan"
        quote = str(note.get("quote") or "").replace("\r\n", "\n").strip()
        text = str(note.get("text") or "").replace("\r\n", "\n").strip()
        if not text:
            return None, f"note {i} has nothing written in it"
        if len(quote) > QUOTE_MAX:
            return None, (f"note {i} quotes {len(quote)} characters and the console "
                          f"carries {QUOTE_MAX} — quote the sentence, not the section")
        if len(text) > NOTE_MAX:
            return None, f"note {i} is longer than the {NOTE_MAX} characters the console carries"
        out.append({"field": field, "quote": quote, "text": text})
    return out, None
