"""Closing a plan — the console's seventh write, and the one CLAUDE.md used to say was
deliberately absent.

WHY IT IS HERE NOW, said first because the absence was a decision rather than an
oversight and reversing one needs the same weight as making one. The operator asked for
it directly (gc-43d): "how do i close a plan in the console? like one we dont need. it
should analyze my close reason and confirm and add as a revision history". That is the
human sign-off the security section reserves this call for — a row in that table is a
design decision that needs a human, and this is the human asking. What the old note
said was that "closing one is a claim about work that the console cannot verify", and
that is still true: the console cannot check that anything shipped. So this endpoint
does not make that claim. It records the operator's own claim, in their own words, with
a kind attached, and everything below is about making the record worth having.

WHAT IT DOES NOT DO, so the sentence above cannot quietly widen. It closes ONE bead the
console has already drawn. There is still no delete, no reopen, no bulk close, no close
on a timer or a threshold (see hq-ayx and the note in CLAUDE.md), and nothing here
touches a field a plan is written in — `bd close --reason` writes `close_reason` and
nothing else. Reopening is `bd update`'s job, deliberately: a console that could close
and reopen is a console that can toggle the meaning of every list on the page.

=========================================================================
THE FAILURE THIS IS DESIGNED AROUND, which is the other half of gc-43d
=========================================================================

Minutes after asking for the button, the operator went looking for a plan and could not
find it: "where is the plan for zombie hit feel from last night? i dont see it at a
glance in the plans. and thats a problem". zombie-prototype-zj3 was a DIAGNOSIS bead —
the deliverable WAS the analysis, and the instruction was to build nothing until he
picked from a ranked shortlist. The agent wrote 5,003 characters of diagnosis and
options into `design` and closed the bead, because its work was complete. It was.

And the Plans tab swallowed it, because that tab opens on plans that are not closed
(gc-6z8, which is right about towns finishing most of what they plan). Nothing was lost
and nothing misbehaved. The MODEL was wrong: **a status tracks whether WORK is
outstanding; it does not track whether the DOCUMENT still matters**, and this tab is an
index of documents.

So closing may not mean hiding, and a close button wired straight to `bd close` would
have shipped the bug it was asked to fix. Four kinds of closure exist and they want
different things from the index:

    superseded   another plan carries it now. Findable, and pointing at its successor.
    delivered    the work shipped. History, low prominence.
    reading      the document IS the deliverable, or it is waiting on a decision.
                 MUST STAY VISIBLE. zj3 is this one.
    abandoned    genuinely not needed. Out of the way, reason kept.

ONE FIELD AND A GOOD DEFAULT, which is what gc-43d asked for instead of four statuses.
The field is `close_reason`, which already exists, is already read (backlog.PROSE), is
already drawn ("Why it closed"), and is already the thing a closure is about. The kind
goes on its FIRST LINE, in the format below, and the operator's own words follow. No
schema change, no new field, no fifth status, and `bd`'s vocabulary is untouched.

And the default is the safe direction: **anything this module cannot classify is
`reading`**, and a plan closed outside the console — which is how zj3 closed, and how
most beads close — carries no marker at all, so the Plans tab keeps it in view for a few
days on its own (PLAN_FRESH in app.js) and says out loud that nobody filed it. A console
that guesses wrong toward showing a plan costs a row in a list. One that guesses wrong
toward hiding costs the operator a morning, which has already happened once.

=========================================================================
THE FORMAT — a contract, like review.py's
=========================================================================

    CLOSED: superseded by zombie-prototype-508
    The rounding rule moved to 508 wholesale; this bead only ever tracked the symptom.

One line, greppable (`grep '^CLOSED:'` in a terminal finds every filed closure), legible
to a human reading `bd show`, and legible to an agent, which matters because agents read
these beads far more often than people do. It goes FIRST because the panel clips
close_reason at backlog.CLIP: the operator's prose may be cut, the kind may not.

`render()` writes it and `standing()` reads it back, and both live here. The other reader
is `planStanding()` in app.js, which is the Plans tab deciding what to draw — that is a
cross-language copy of one regex and it is the one place in this project where a format
is parsed in two languages, so it is named at both ends. It is deliberately as small as
a format can be for exactly that reason: the alternative was carrying a derived field
through backlog.py, and backlog.py cannot import this module without a cycle
(close -> edit -> backlog).

=========================================================================
THE CONFIRMING PASS — "it should analyze my close reason and confirm"
=========================================================================

A reason like "not needed" is worthless in three months; the valuable ones say what
superseded a plan or what was learned from it. So a close is TWO phases over one
endpoint, and one round trip as far as the operator is concerned: they write a reason,
press once, and are answered with what the console made of it — "you mean this was
superseded by ba-40" — which they confirm or correct before pressing again.

WHAT READS IT IS NOT AN AGENT, and this file will not pretend otherwise. There is no
model in this console and constraint 1 says there will not be one; mailing an agent and
waiting for a reply is not one round trip and would not survive the operator closing the
tab. So `read()` is a word matcher, in the exact spirit of history._classify(): it
GUESSES, it shows the words it guessed from, it never hides anything on the strength of
a guess, and the operator's correction always wins. That is weaker than an agent reading
the sentence and it is honest about being weaker — the page says "the console read this
as", not "this is".

It earns its place anyway, because the two things it is actually good at are the two
things the operator asked for. It spots a bead id in the sentence and proposes the
supersession — that is the "you mean superseded by 508.2" case verbatim. And it spots a
reason that says nothing (`_thin()`), which is the "not needed" case, and pushes back
once with the question rather than filing it.

=========================================================================
THE FOUR THINGS IT CHECKS, and none of them is optional
=========================================================================

1. IT CAN ONLY CLOSE A BEAD THE CONSOLE HAS DRAWN. The rig has to be one the `backlog`
   read carried and the id has to be one that rig's block carried, the same two bounds
   edit.py and review.py take and in the same order. The repo comes from beads.repos()
   by exact label, never from the request (hq-rin), and a named successor has to be
   carried by that same block — a plan cannot be filed as superseded by an id nobody
   can resolve, which is the "blocked by an id nobody has heard of" row again.

2. IT PINS WHAT CLOSING DEPENDS ON. `status` and `assignee`, re-read from the store and
   refused if either moved, in edit.py's conflict shape. Not the whole plan: a closure
   is not an assertion about what the design field says, and pinning seven fields on a
   bead agents rewrite continuously would reject closures over a paragraph nobody was
   arguing about — the exact "cried wolf" failure edit.py's header describes. Status is
   pinned because closing something somebody has just reopened, or closing what is
   already closed, are both writes the operator did not mean.

3. THE CLOSURE IS RECORDED BEFORE IT HAPPENS, as a `bd comment`, and that is gc-43d's
   part 4: closing is arguably the most consequential decision a plan gets, and it
   belongs in the decisions view (history.py) beside every other decision, so a reader
   six weeks later finds out WHY it stopped rather than that it stopped. It is a comment
   and not just the field because a comment is where a decision already lives, it
   survives the rewrite of the body the version list beside it is recording, and
   history.py already reads it. dispatch.py does the same thing in the same order for
   the same reason, including appending the failure if the act that follows the record
   does not happen — a trail that claims something was closed when nothing was is worse
   than no trail.

4. IT SAYS WHAT IT IS ABOUT TO STEP ON, once, and needs a second press. A bead somebody
   is holding, a bead with no plan on it, a bead whose close reason is about to be
   replaced. Same mechanism as dispatch.py's guard 4 — keyed objections, confirmed by
   their keys rather than by a bare yes, so an objection that appears between the read
   and the press stops the press.

DEMO writes nothing and calls nothing: same validation, same reading pass, same payload,
with the two `bd` calls skipped and the cached panel patched instead — which is what the
live path does anyway so a closure is on the page before the next read lands.
"""

import re
import time

import backlog
import beads
import edit

# The first line of a filed close reason, and the whole of how one is recognised coming
# back. Stable like review.MARK and dispatch.MARK are stable: change it and every plan
# filed before the change reads as unfiled — which is not a data loss, but it is the
# index quietly forgetting four operator decisions.
MARK = "CLOSED"
# What a closure can be, as (key, what it means to the index). The keys are the wire
# vocabulary and app.js draws from the same four; the order is the order the form offers
# them, which is most-informative first rather than most-common first.
STANDINGS = (
    ("superseded", "another plan carries this now"),
    ("delivered", "the work shipped — this is history"),
    ("reading", "the document is still the deliverable, or it awaits a decision"),
    ("abandoned", "not needed, and not coming back"),
)
KINDS = tuple(k for k, _ in STANDINGS)
# The one the console falls back to, every single time it is unsure. See the header: the
# expensive direction of a wrong guess is hiding, not showing.
SAFE = "reading"
# `CLOSED: superseded by ba-40`. Anchored to the whole first line, so a plan whose reason
# merely BEGINS with the word closed is not read as filed.
HEAD = re.compile(r"^%s:[ \t]*([A-Za-z]+)(?:[ \t]+by[ \t]+(\S+))?[ \t]*$" % MARK)
# What a request may carry. The panel clips close_reason at backlog.CLIP, so anything
# past that is read in the plan document rather than on a card — which is fine, and is
# why the marker is on the first line.
REASON_MAX = 4000
# Under this, with nothing in it the matcher recognised, is a reason that has not said
# anything: "not needed", "done", "n/a". It is not refused — refusing somebody's own
# words is not this console's business — but it is the case `read()` pushes back on,
# because it is the exact case gc-43d says is worthless in three months.
THIN = 40
# A bead id as this town spells one: a prefix, a dash, and a short tail. Used only to
# FIND a candidate in the operator's sentence; whether it is real is decided by the
# backlog block, never by this pattern.
IDISH = re.compile(r"\b([a-z][a-z0-9_]{1,20}-[a-z0-9]{2,8})\b", re.I)

# The words each kind announces itself with, tested in this order. Ordered rather than
# scored on purpose: a scored classifier that is 80% right is one the operator learns to
# trust, and this one is not good enough to be trusted — it is good enough to be
# CORRECTED, which is a different contract and the one the form implements.
SIGNALS = (
    ("superseded", re.compile(
        r"\b(supersed\w*|replaced\s+by|replaces|rolled\s+into|folded\s+into|"
        r"moved\s+to|merged\s+into|in\s+favou?r\s+of|carried\s+on\s+in|"
        r"split\s+into|refiled|re-?filed)\b", re.I)),
    ("abandoned", re.compile(
        r"\b(abandon\w*|not\s+needed|no\s+longer\s+needed|never\s+worth|not\s+worth|"
        r"won'?t\s+do|will\s+not\s+do|out\s+of\s+scope|obsolete|duplicate|"
        r"dead\s+end|dropping|dropped\s+it|scrapp?ed|wontfix)\b", re.I)),
    ("delivered", re.compile(
        r"\b(shipped|merged\b|landed|released|delivered|implemented|deployed|"
        r"in\s+production|fixed\s+in|done\s+in|closed\s+by\s+#|#\d{2,})\b", re.I)),
    ("reading", re.compile(
        r"\b(investigation|analysis|diagnosis|findings|shortlist|options|"
        r"for\s+reference|still\s+worth\s+reading|awaiting|awaits|decide|decision|"
        r"pick\s+from|keep\s+this|read\s+this|the\s+deliverable)\b", re.I)),
)


# ---------------------------------------------------------------- the format

def render(kind, successor, reason):
    """One filed closure, as it goes into `close_reason`. The marker first, the
    operator's own words after it and never rewritten — this console files a closure, it
    does not edit one."""
    head = f"{MARK}: {kind}" + (f" by {successor}" if successor else "")
    body = str(reason or "").strip()
    return f"{head}\n{body}\n" if body else f"{head}\n"


def standing(close_reason):
    """A close reason, back into (kind, successor, the words after the marker).

    An EMPTY kind means nobody filed this closure, which is most closed beads in any town
    — almost all of them are closed from a terminal — and every one closed before this
    shipped. It is deliberately not SAFE here: what the default should be is the reader's
    judgement and it depends on how old the closure is, so this function reports the fact
    and the caller applies the rule. `planStanding()` in app.js is the reader that does,
    and it is the other end of this format: the Plans tab draws its index off the
    `backlog` panel, and backlog.py cannot import this module. See the header."""
    text = str(close_reason or "").strip()
    if not text:
        return "", "", ""
    first, _, rest = text.partition("\n")
    hit = HEAD.match(first.strip())
    if not hit or hit.group(1).lower() not in KINDS:
        return "", "", text
    return hit.group(1).lower(), (hit.group(2) or "").strip(), rest.strip()


# ---------------------------------------------------------------- the confirming pass

def read(reason, block, ident):
    """What the console makes of a typed close reason, as the payload the form draws.

    It is a GUESS and the payload says so in every field: `kind` is what it thinks,
    `signal` is the words it thought it from, and `question` is the sentence the operator
    confirms or corrects. Nothing here writes anything or decides anything — the kind
    that gets filed is the one that comes back on the second press.
    """
    text = str(reason or "").strip()
    # A bead id in the sentence is the strongest signal there is, and it is the one
    # gc-43d names — "you mean this was superseded by 508.2". Only a bead this rig's
    # backlog actually carried counts: an id nobody can resolve is not a successor, it is
    # a typo, and proposing a link to it would make the index point at nothing.
    successor = ""
    for cand in IDISH.findall(text):
        if cand != ident and edit.carried(block, cand):
            successor = cand
            break
    kind, signal = _guess(text, successor)
    thin = _thin(text, signal, successor)
    return {"kind": kind, "successor": successor, "signal": signal, "thin": thin,
            "question": _question(kind, successor, signal, thin, block)}


def _guess(text, successor):
    """(kind, the words it was decided from). Ordered, first match wins — see SIGNALS."""
    if successor:
        return "superseded", successor
    for kind, pattern in SIGNALS:
        found = pattern.search(text)
        if found:
            return kind, found.group(0)
    return SAFE, ""


def _thin(text, signal, successor):
    """Whether this reason has actually said anything. Short AND unrecognised: a long
    sentence the matcher missed is somebody explaining themselves in words this file
    does not know, which is not the same as "not needed" and must not be treated as it."""
    return not successor and not signal and len(text) < THIN


def _question(kind, successor, signal, thin, block):
    """The one sentence the operator confirms or corrects. Written as a question, in the
    second person, because that is what was asked for — and every branch of it says what
    the choice DOES to the index, since that is the part the operator cannot see from the
    form and the part gc-43d is actually about.

    The two kinds that take a plan out of the reading list — delivered and abandoned —
    both offer the alternative in the same breath. That is the operator's own example
    ("you mean this was superseded by 508.2, or that it was never worth doing?"), and it
    belongs on the hiding branches rather than the showing ones: being asked twice about
    a plan that stays visible costs a sentence, and about one that vanishes costs a
    morning."""
    if thin:
        return ("That does not say what happened to this plan — in three months it will "
                "not tell anybody anything. Did another plan take it over, did the work "
                "ship, or was it never worth doing? It stays in the reading list until "
                "you say which.")
    if kind == "superseded" and successor:
        title = (edit.carried(block, successor) or {}).get("title") or ""
        return (f"You mean {successor} carries this now"
                + (f" — “{title}”" if title else "")
                + ". This plan will point at it, and it will point back.")
    if kind == "superseded":
        return ("You mean another plan took this over. Name it below if you can — a "
                "successor is what makes a superseded plan findable again.")
    if kind == "delivered":
        return (f"The word “{signal}” reads as: the work shipped, so this is history and "
                "it comes out of the reading list. If the plan itself is still the thing "
                "somebody needs to read, say so instead — that keeps it in.")
    if kind == "abandoned":
        return (f"The word “{signal}” reads as: never worth doing, so this goes out of "
                "the way and only the reason stays. If another plan took it over, say "
                "which one instead — that keeps it findable.")
    if signal:
        return (f"The word “{signal}” reads as: the document is still the deliverable — "
                "findings to act on, or a decision waiting on you. It stays in the "
                "reading list where you can find it.")
    return ("The console could not tell what kind of closure this is, so it will keep "
            "this plan in the reading list — which is the safe way to be wrong. Say "
            "which of the four it is if you know.")


# ---------------------------------------------------------------- the write

def apply(body, repos, panel, demo, client):
    """One plan closed, as (payload, http status) — the shape every WRITE_ACTIONS entry
    returns. Two phases over one endpoint: `phase: "read"` answers with what the console
    made of the reason and writes nothing at all, `phase: "close"` does it."""
    rig = str(body.get("rig") or "").strip()
    block = next((r for r in ((panel or {}).get("rigs") or []) if r.get("rig") == rig), None)
    if block is None:
        return edit.no(f"{rig or '(none)'} is not a rig the console has read a backlog for", 400)
    repo = dict(repos).get(rig)
    if repo is None and not demo:
        return edit.no(f"no beads repo for {rig} — the console will not guess at one", 400)
    ident = str(body.get("id") or "").strip()
    have = edit.carried(block, ident)
    if not have:
        return edit.no(f"{ident or '(none)'} is not one of the beads this rig's backlog "
                       "carried — reload the plans list and try again", 404)
    reason = str(body.get("reason") or "").replace("\r\n", "\n").strip()
    if not reason:
        return edit.no("a closure needs a reason — the whole point of the record is that "
                       "somebody six weeks from now can read why this stopped", 400)
    if len(reason) > REASON_MAX:
        return edit.no(f"the reason is {len(reason)} characters and the console records "
                       f"{REASON_MAX} — say why it closed, not what it was", 400)

    phase = str(body.get("phase") or "read").strip()
    if phase == "read":
        return {"ok": True, "phase": "read", "rig": rig, "id": ident,
                "read": read(reason, block, ident),
                "reasons": [{"key": k, "text": t}
                            for k, t in _objections(have, block, ident)],
                "detail": "read, not closed — nothing has been written"}, 200
    if phase != "close":
        return edit.no(f"{phase} is not a phase of this write", 400)
    return _close(body, rig, ident, repo, block, have, reason, demo, client)


def _objections(have, block, ident):
    """What closing this would step on, as keyed sentences. Same shape as dispatch.py's,
    because it is the same mechanism and the front end draws both with one function."""
    out = []
    status = str(have.get("status") or "").strip().lower()
    if status in ("hooked", "in_progress"):
        who = str(have.get("assignee") or "").strip() or "an agent"
        out.append(("busy", f"{ident} is {status.replace('_', ' ')} and {who} has it — "
                            "closing it now says that work is finished when nobody has "
                            "said so"))
    if not have.get("plan"):
        out.append(("no-plan", f"{ident} has no proposed plan and no acceptance criteria "
                               "written on it, so there is no document here to file"))
    if str(have.get("close_reason") or "").strip():
        was, _succ, _rest = standing(have.get("close_reason"))
        out.append(("had-reason",
                    f"{ident} already carries a close reason from an earlier closure"
                    + (f", filed as {was}" if was else "")
                    + " — `bd close` replaces it rather than adding to it"))
    kids = int(have.get("kids") or 0) - int(have.get("kids_closed") or 0)
    if kids > 0:
        out.append(("open-kids", f"{ident} still has {kids} child bead"
                                 f"{'' if kids == 1 else 's'} that {'is' if kids == 1 else 'are'} "
                                 "not closed — closing the epic does not close them"))
    return out


def _close(body, rig, ident, repo, block, have, reason, demo, client):
    """The write itself: pin, object, record, close, read it back."""
    kind = str(body.get("kind") or "").strip().lower()
    if kind not in KINDS:
        return edit.no(f"{kind or '(none)'} is not one of the four kinds of closure this "
                       f"console files ({', '.join(KINDS)})", 400)
    successor = str(body.get("successor") or "").strip()
    if successor:
        if kind != "superseded":
            return edit.no("only a superseded plan names a successor — say which kind "
                           "this is, or clear the successor", 400)
        if successor == ident:
            return edit.no("a plan cannot supersede itself", 400)
        if not edit.carried(block, successor):
            return edit.no(f"{successor} is not one of the beads this rig's backlog "
                           "carried, so the index could not point anybody at it", 400)
    base = body.get("base")
    if not isinstance(base, dict):
        return edit.no("the request did not say what the console had — refusing to close "
                       "a bead blind", 400)
    blind = sorted(n for n in PINNED if n not in base)
    if blind:
        return edit.no(f"the request did not say what the console had for "
                       f"{', '.join(blind)} — refusing to close a bead it cannot pin", 400)

    now, row, err = _read_bead(repo, rig, ident, demo, block, have)
    if err:
        return edit.no(f"could not re-read {ident} before closing it: {err} — nothing "
                       "was recorded and nothing was closed", 502)
    clashes = [{"field": n, "was": edit.norm(base.get(n), n), "now": now[n]}
               for n in PINNED if edit.norm(base.get(n), n) != now[n]]
    if clashes:
        return ({"ok": False, "conflict": True, "rig": rig, "id": ident, "now": now,
                 "conflicts": clashes,
                 "error": f"{ident} moved since the console drew it — "
                          f"{', '.join(c['field'] for c in clashes)} "
                          f"{'were' if len(clashes) > 1 else 'was'} changed. Nothing was "
                          "recorded and nothing was closed."}, 409)
    if now["status"] == "closed":
        return edit.no(f"{ident} is already closed — its reason is on the bead, and this "
                       f"console does not rewrite one. Reopen it with `bd update {ident} "
                       "--status=open` if that is what this is", 409)

    acked = body.get("confirm")
    acked = set(acked) if isinstance(acked, list) else set()
    objections = _objections(have, block, ident)
    unmet = [(k, t) for k, t in objections if k not in acked]
    if unmet:
        return ({"ok": False, "confirm": True, "rig": rig, "id": ident,
                 "reasons": [{"key": k, "text": t} for k, t in unmet],
                 "error": " · ".join(t for _k, t in unmet)
                          + ". Press again to close it anyway."}, 409)

    text = render(kind, successor, reason)
    at = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    record = _record(ident, kind, successor, reason, at, client)
    if demo:
        row = {**row, "status": "closed", "close_reason": text,
               "updated_at": at, "closed_at": at}
        payload, code = edit.done(rig, ident, row, edit.values(row),
                                  _said(ident, kind, successor), _extra(text))
        payload["comment"] = _comment(at, record)
        return payload, code

    # Recorded BEFORE the closure, like dispatch.py's approval — see the header. A
    # decision the console could not write down is one it does not take.
    _, err = beads.write(repo, ["comment", ident, record])
    if err:
        return edit.no(f"the closure could not be recorded on {ident} ({err}), so nothing "
                       "was closed — this console will not close a plan it cannot leave "
                       "a reason on", 502)
    _, err = beads.write(repo, ["close", ident, "--reason", text])
    if err:
        # There is now a comment saying this was closed. Left alone it would read as a
        # closure that happened, so the failure goes on the record too.
        _, back = beads.write(repo, ["comment", ident,
                                     f"{FAIL_MARK} — the closure recorded above did not "
                                     f"run and {ident} is still open: {err}"])
        also = "" if not back else (" (and the console could not record that failure on "
                                    f"the bead either: {back})")
        return edit.no(f"the reason is recorded on {ident}, but `bd close` refused it: "
                       f"{err}. The bead is still open{also}", 502)

    fresh, err = beads.show(repo, ident)
    if err:
        return edit.no(f"{ident} was closed, but the console could not read the bead back "
                       f"afterwards: {err} — refresh the plans list", 502)
    payload, code = edit.done(rig, ident, fresh, edit.values(fresh),
                              _said(ident, kind, successor),
                              _extra(edit.norm(fresh.get("close_reason"))))
    payload["comment"] = _comment(at, record)
    return payload, code


def _extra(text):
    """The one field `edit.done()` does not carry, and the only one this write moves that
    the panel draws. It is clipped to backlog.CLIP because that is what the panel holds —
    a patch that put the whole reason in would make this one card the only one on the
    board carrying more than a read of it does, and the Plans index reads the kind off
    the FIRST line, which no clip can reach."""
    t = str(text or "").strip()
    return {"close_reason": t if len(t) <= backlog.CLIP
            else t[:backlog.CLIP].rstrip() + "…"}


# What a closure pins. Two fields, and the header says why it is not seven.
PINNED = ("status", "assignee")
# The line the decision record opens with, read back by history.py so a closure appears
# in the decisions view under the plan (gc-43d part 4). Restated there rather than
# imported for the same reason dispatch.py's is: recognising a prefix is not parsing a
# format, and there is nothing inside this one that anybody parses.
REC_MARK = "CLOSED THIS PLAN"
# ...and the line that says a recorded closure never happened.
FAIL_MARK = "CLOSE FAILED AFTER IT WAS RECORDED"


def _record(ident, kind, successor, reason, at, client):
    """The decision, as it goes into the bead's comments. Written to be read by a person
    six weeks later and by an agent tomorrow, which is why it says what kind of closure
    this is in words rather than only in the marker, and why it is honest about who: this
    console has no per-operator authentication, so it names the machine, like dispatch."""
    what = dict(STANDINGS)[kind]
    return "\n".join([
        f"{REC_MARK} — {kind}: {what}.",
        f"{ident} closed from the Gas Town console at {at}, from {client}.",
        *([f"Superseded by {successor}, which carries this work now."] if successor else []),
        "",
        "The reason given, in the operator's own words:",
        "",
        reason,
        "",
        "This closure is also on the bead's close_reason field, kind first, so the "
        "Plans tab can tell a document that is still worth reading from one that is "
        "history. Closing a plan does not mean it stops being readable.",
    ]) + "\n"


def _comment(at, text):
    """The record in the shape `bd comments` would hand it back, so the console can put a
    closure into the decisions view without waiting for the next read of it."""
    return {"id": f"close-{at}", "author": beads.ACTOR, "created_at": at, "text": text}


def _said(ident, kind, successor):
    return (f"closed {ident} as {kind}"
            + (f", superseded by {successor}" if successor else ""))


def _read_bead(repo, rig, ident, demo, block, have):
    """The bead as it stands right now, as (console-named values, whole row, error).

    Live it is a fresh `bd show`, for the reason edit._read() gives — a freshness check
    against a cache cannot fail. In demo the fixture IS the store, so it is assembled the
    same way the editor assembles it there."""
    if not demo:
        row, err = beads.show(repo, ident)
        return (None, None, err) if err else (_seen(row), row, None)
    fields, err = backlog.prose(rig, ident)
    if err:
        return None, None, err
    row = {**have, **{edit.FIELDS[n]: v for n, v in (fields or {}).items()
                      if n in edit.FIELDS}}
    return _seen(row), row, None


def _seen(row):
    """The two pinned fields, spelled the way the front end spells them. Lower-cased raw
    rather than through anything that invents a value for a bead with no status — two
    spellings of one value is what a pin exists to catch, so the pin may not have them."""
    return {"status": edit.norm(row.get("status")).lower(),
            "assignee": edit.norm(row.get("assignee"))}
