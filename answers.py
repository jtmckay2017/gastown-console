"""Answering a plan's open questions — the console's seventh write, and review.py's twin.

WHAT IT IS. A plan asks the operator something. He picks one of the options the agent
offered, or writes a third thing, or both. Pressing Send records the whole pass as ONE
comment on the bead and mails the agent. That is the entire capability: append prose to a
bead the console has already drawn.

WHY IT IS NOT A NEW RISK CLASS. Word for word review.py's argument, because it is word
for word the same write: `bd comment` is append-only, it touches no field an agent or an
operator writes a plan in, it cannot close, delete, reassign or dispatch anything, and it
is bounded by the same two checks — the rig has to be one the `backlog` read carried and
the id has to be a bead that rig's block carried. What it adds to what the console can
destroy is nothing.

WHY IT IS NOT review.py, then. Because the RECORD is a different record, and that is the
whole of gc-cgp's fifth point: an answer has to carry the question it answers, the options
that were on the table, the one the agent recommended, and which one the operator took.
A review note is {passage, what I think of it}; there is no place in that shape for "and
these were the three choices". Six weeks later the question is not "what did he say", it
is "what else was offered and why did we not take it" — which is exactly the gap gc-tmj
was filed about, one level down. Two shapes, two parsers, one per file; a second format
hiding inside review.py's would be the divergent-copies failure this town keeps paying
for (hq-m2p).

THE ANCHOR IS THE QUESTION TEXT, NEVER A POSITION. gc-ljj settled this for a quoted
passage and the reasoning transfers exactly: a plan is rewritten constantly, so "question
3" means nothing a week later. An answer therefore carries the question verbatim and is
placed by finding it again — anchored where it sits, or drawn with its original wording
and marked as a question the plan no longer asks. Nothing is ever re-anchored by guessing.

WHAT THIS FILE DOES NOT KNOW is how a question is WRITTEN. That format — a ```question
fence, or the OPEN QUESTIONS section this town's agents were already writing — is parsed
in one place, `qBlocks()` in app.js, next to the renderer that draws it, because it is a
markdown dialect and this console has exactly one markdown parser on purpose (gc-cmk).
Everything here takes the question as a STRING the front end already extracted. The seam
is deliberate: questions.py finds the source of a question, app.js decides what it says,
and this file records what was answered. None of the three restates another's rules.

WHAT IT DOES NOT DO. It does not resolve, edit or withdraw an answer — a comment is
append-only in `bd` and it stays append-only here, so answering twice leaves two answers
in the record with their times on them, which is the truth. It mails nothing: the send is
the existing `POST /api/mail`, posted separately and second, so waking an agent is still
the one write that has ever meant that.

DEMO records nothing and calls nothing: the same validation, the same payload, with the
`bd` call skipped and history.apply_comment() patching the cached panel instead.
"""

import time

import beads
import edit
import review

# The line every answer comment starts with. Stable for the same reason review.MARK is:
# change it and every answer recorded before the change reads as somebody's loose prose.
MARK = "ANSWERED"
# One answer's parts, on the wire. `[n] <field label>` opens it, `?` carries the question
# a line at a time, `[ ]`/`[x]` are the options with the taken one marked, `~` is what the
# agent recommended, and the rule opens whatever was typed underneath.
ASK = "?"
OPEN, TAKEN = "[ ]", "[x]"
REC = "~"
RULE = review.RULE
# The five long fields a plan is written in, under the console's own names — review.py's
# table rather than a second copy of it, so a field this console cannot draw is a field an
# answer cannot claim to have been asked in.
FIELDS = review.FIELDS

# What a request may carry. Generous for a real plan's worth of questions and nowhere near
# what a bead can hold, so these bite only on something that is not a set of answers.
MAX_ANSWERS = 20
QUESTION_MAX = 2000
OPTION_MAX = 600
MAX_OPTIONS = 12
REC_MAX = 1200
TEXT_MAX = 4000


# ---------------------------------------------------------------- the format

def render(rows, at, client):
    """One pass of answers, as it goes onto the bead. Written to be read by an AGENT
    first — that is why the question and every option travel with it — and by a person six
    weeks later second, which is why it says where it came from and what it cannot know
    about who wrote it. This console has no per-operator authentication, so it names the
    machine and not a person, exactly as dispatch.py and review.py do."""
    n = len(rows)
    head = [
        f"{MARK} — {n} question{'' if n == 1 else 's'} on this plan answered, {at}, "
        f"in the Gas Town console from {client}.",
        "Each answer carries the question as the plan asked it and every option that was "
        "offered, with the one taken marked [x]. Where the answer is written out instead, "
        "that is the answer — an option was offered and not taken. If a question below is "
        "no longer in the plan, the plan moved after it was answered.",
    ]
    body = []
    for i, row in enumerate(rows, 1):
        body.append(f"[{i}] {FIELDS.get(row['field'], '') or 'The plan'}")
        body.extend(f"{ASK}{' ' + line if line else ''}"
                    for line in row["question"].split("\n"))
        for j, opt in enumerate(row["options"]):
            body.append(f"{TAKEN if j == row['choice'] else OPEN} {opt}")
        if row["recommended"]:
            body.append(f"{REC} Recommended: {row['recommended']}")
        body.append(RULE)
        body.append(row["text"])
        body.append("")
    return "\n".join([*head, "", *body]).rstrip() + "\n"


def parse(text):
    """An answer comment, back into the answers it carries — or [] if this is not one.

    Forgiving in one direction only, like review.parse(): a line it does not recognise
    ends the answer it was in rather than being swallowed by it, so the worst a malformed
    record can do is show fewer answers than were given. It can never show an answer
    attached to a question nobody asked, which is the failure that matters.
    """
    lines = str(text or "").splitlines()
    if not lines or not lines[0].lstrip().startswith(MARK):
        return []
    labels = {label: name for name, label in FIELDS.items()}
    out, cur = [], None
    for line in lines[1:]:
        # The one thing borrowed from the other record: the line that opens an entry. See
        # review.head_of() — the insides below are this file's, that envelope is shared.
        head = review.head_of(line)
        if head is not None:
            if cur:
                out.append(cur)
            cur = {"field": labels.get(head, ""), "label": head, "question": [],
                   "options": [], "choice": -1, "recommended": "", "text": [],
                   "in": "ask"}
            continue
        if cur is None:
            continue
        if cur["in"] != "text":
            if line.startswith(ASK):
                cur["question"].append(line[2:] if line.startswith(f"{ASK} ") else line[1:])
                continue
            if line.startswith((OPEN, TAKEN)):
                if line.startswith(TAKEN):
                    cur["choice"] = len(cur["options"])
                cur["options"].append(line[3:].strip())
                cur["in"] = "opt"
                continue
            if line.startswith(REC):
                cur["recommended"] = line[1:].strip().removeprefix("Recommended:").strip()
                continue
            if line.strip() == RULE:
                cur["in"] = "text"
                continue
            if line.strip():
                # Not shaped the way render() writes one, so the answer stops here rather
                # than absorbing prose that might belong to something else.
                out.append(cur)
                cur = None
            continue
        cur["text"].append(line)
    if cur:
        out.append(cur)
    done = []
    for a in out:
        question = "\n".join(a["question"]).strip()
        body = "\n".join(a["text"]).strip()
        if not question or (a["choice"] < 0 and not body):
            # A question with nothing said about it is not an answer. Dropping it is the
            # honest reading: the alternative is a row on the page claiming a decision was
            # taken when the record says only that somebody looked.
            continue
        done.append({"field": a["field"], "label": a["label"], "question": question,
                     "options": a["options"], "choice": a["choice"],
                     "chosen": a["options"][a["choice"]] if 0 <= a["choice"] < len(a["options"]) else "",
                     "recommended": a["recommended"], "text": body})
    return done


# ---------------------------------------------------------------- the write

def apply(body, repos, panel, demo, client):
    """One pass of answers recorded on one bead, as (payload, http status) — the shape
    every WRITE_ACTIONS entry returns.

    The two bounds are edit.py's, checked in the same order for the same reasons: the rig
    has to be one the backlog read carried, which is what keeps a crafted `rig` from
    reaching a database, and the repo comes from `beads.repos()` by exact label rather
    than from the request, which is what keeps a `bd` call out of the wrong rig's Dolt
    (hq-rin)."""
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
    rows, err = _clean(body.get("answers"))
    if err:
        return edit.no(err, 400)

    at = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    text = render(rows, at, client)
    if not demo:
        _, err = beads.write(repo, ["comment", ident, text])
        if err:
            # Nothing partial is possible — it is one comment — so the front end can keep
            # every answer it was holding and the operator can press again.
            return edit.no(f"the answers could not be recorded on {ident}: {err}. Nothing "
                           "was written and nothing was sent — your answers are still "
                           "here", 502)
    n = len(rows)
    return ({"ok": True, "rig": rig, "id": ident, "at": at,
             "comment": {"id": f"answers-{at}", "author": beads.ACTOR, "created_at": at,
                         "text": text},
             "detail": f"recorded {n} answer{'' if n == 1 else 's'} on {ident}"}, 200)


def _clean(raw):
    """The answers a request is asking to record, as (rows, error). Every bound is a
    refusal rather than a truncation: an answer silently recorded shorter than it was
    given is the console lying about what the operator decided."""
    if not isinstance(raw, list) or not raw:
        return None, "there is nothing here to record"
    if len(raw) > MAX_ANSWERS:
        return None, (f"{len(raw)} answers is more than the {MAX_ANSWERS} the console "
                      "records in one pass — send these, then carry on")
    out = []
    for i, row in enumerate(raw, 1):
        if not isinstance(row, dict):
            return None, f"answer {i} is not shaped like an answer"
        field = str(row.get("field") or "").strip()
        if field and field not in FIELDS:
            return None, (f"answer {i} claims to be about {field}, which is not a field "
                          "of a plan")
        question = _one(row.get("question"))
        if not question:
            return None, f"answer {i} does not say which question it answers"
        if len(question) > QUESTION_MAX:
            return None, (f"answer {i} carries a {len(question)}-character question and "
                          f"the console records {QUESTION_MAX}")
        opts = row.get("options")
        if not isinstance(opts, list):
            opts = []
        if len(opts) > MAX_OPTIONS:
            return None, (f"answer {i} offers {len(opts)} options and the console records "
                          f"{MAX_OPTIONS}")
        options = [_one(o) for o in opts]
        if any(len(o) > OPTION_MAX for o in options):
            return None, f"answer {i} has an option longer than {OPTION_MAX} characters"
        try:
            choice = int(row.get("choice", -1))
        except (TypeError, ValueError):
            choice = -1
        if choice >= len(options):
            # A choice pointing past the options offered is the one shape here that could
            # put words in somebody's mouth, so it is refused rather than clamped.
            return None, (f"answer {i} chooses option {choice + 1} of {len(options)} — "
                          "reload the plan and answer it again")
        text = _one(row.get("text"), keep_lines=True)
        if choice < 0 and not text:
            return None, f"answer {i} neither chooses an option nor says anything"
        if len(text) > TEXT_MAX:
            return None, (f"answer {i} is longer than the {TEXT_MAX} characters the "
                          "console records")
        rec = _one(row.get("recommended"))[:REC_MAX]
        out.append({"field": field, "question": question, "options": options,
                    "choice": choice if choice >= 0 else -1, "recommended": rec,
                    "text": text})
    return out, None


def _one(v, keep_lines=False):
    """A string off the wire, normalised the way the record stores it. Line breaks are
    kept only where the format carries them a line at a time; an option is one line by
    construction, and one that arrived with a newline in it would break its own marker."""
    s = str(v or "").replace("\r\n", "\n").strip()
    return s if keep_lines else " ".join(s.split())
