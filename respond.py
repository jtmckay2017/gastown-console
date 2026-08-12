"""Dispatching a response to a review — the console's ninth write, and the one that
closes the planning loop (gc-v9x).

THE GAP. Everything else on the Plans tab now has a mechanism: a plan is written, drawn,
marked up, questioned, decided and closed. The RESPONSE did not. A review posted a
comment and mailed whoever the operator typed into a box — in practice the mayor — and
no agent watched for it. The operator, an hour after sending his first one: "when i
submit a set of comments it should auto dispatch to whatever role is best suited to spin
up a response, including any new open questions".

So this module answers one question — WHO responds to this review — records the answer on
the plan, and writes the work order that the mail beside it carries.

================================================================================
WHY THE CHANNEL IS MAIL AND NOT `gt sling`, WHICH IS THE WHOLE SAFETY ARGUMENT
================================================================================

gc-v9x's warning is the biggest thing in it, and it is not hypothetical: two hours before
it was filed a polecat picked up zombie-prototype-zj3 and began implementing a decision
the operator had not made. "why did it start before it was planned?" That is hq-y1te, a
P0, and it was still OPEN when this was built — the awaiting-owner gate does not exist.

Auto-dispatch on review recreates that risk exactly, with a friendlier face. A note
saying "option 2 is better" must produce a REVISED PLAN, not an implementation of option
2. The obvious build — reuse dispatch.py, sling a polecat, put "please only plan" in the
message — fights the machine: `gt sling` puts the bead on a hook and attaches
mol-polecat-work, whose steps are branch, implement, test, submit. Prose does not beat a
formula, which is hq-y1te's own finding in one line: "the bead's text ALREADY said
nothing built until he picks, and that did not stop anything, because prose is not a
mechanism."

Mail is a mechanism. `gt mail send` wakes an agent and hands it a message; it does not
hook a bead, does not attach a formula, does not spawn a polecat and does not create a
convoy. So "no code is written" (gc-v9x acceptance 2) and "a bead awaiting the owner does
not get implemented as a side effect" (acceptance 4) are STRUCTURAL here rather than
requested politely — there is no path from this write to an implementation, whatever the
responder decides to make of the message.

Two more reasons, either of which would be enough on its own:

  · `dispatch` is loopback-only and permanently so, because it can merge code. The
    operator reads plans on a phone — that is the case gc-cgp was built for and the case
    this one is used in. A responder built on sling would silently do nothing for every
    review written from the sofa, which is a worse answer than today's.
  · It is not a new door. gc-ljj settled that the send after a review is `POST /api/mail`
    "posted separately and second — so waking an agent is still the one write that has
    ever meant that". This module does not send anything. It picks, it records, and it
    writes the letter; the front end posts the same mail it already posted.

WHAT IS STILL ASKED FOR RATHER THAN ENFORCED, said plainly because the bead asks for it:
the scope below is prose in a message, and prose is not a mechanism. What makes that
acceptable here — and did not make it acceptable in hq-y1te — is that nothing in this
path can dispatch. There is no formula pulling the other way. If hq-y1te lands, its gate
applies on top of this and this message never overrides it; SCOPE says so out loud, so a
responder reading it a month from now is not left to guess which document wins.

================================================================================
THE ROLE RULE — the simplest defensible one, which the bead asked for by name
================================================================================

"Decide how the role is chosen and say why. Simplest defensible rule beats a clever one."

In order, first that applies:

  1. THE AGENT HOLDING THE BEAD. The assignee, if the `status` read carries that address
     and it is running. It wrote this plan and is mid-flight on it; a review of a plan its
     author is still holding goes to its author.
  2. THE RIG'S WITNESS, if running. The rig's standing agent — it outlives the polecat
     that wrote the plan, and putting the right work in front of the right worker is
     already its job.
  3. THE MAYOR, if running. The town's coordinator, which is the role whose whole
     function is to spin a response up, and the only answer for a TOWN-LEVEL bead — the
     town has no rig, no witness and no polecats.
  4. NOBODY. Every candidate is asleep. Then nothing is recorded and nothing is claimed:
     the refusal names who it would have picked and says the review is safe on the bead,
     and the operator can name an address themselves and press again. A response the
     console cannot deliver has to be said out loud — the failure this whole bead is
     about is a review that looked sent and reached no one.

WHAT IS DELIBERATELY NOT IN THE RULE, and each of these is a decision:

  · CLASSIFYING THE NOTE. gc-v9x lists four kinds of review — a design disagreement, a
    factual challenge, a question about the town, taste already settled — and observes
    they want different responders. They do, and this console cannot tell them apart:
    there is no model here and constraint 1 says there will not be one, so it would be a
    word-matcher deciding who gets woken. close.py makes that bargain and gets away with
    it because its guess is shown, corrected in a select, and only then filed. A guess
    about the ADDRESS has no such moment — it is spent the instant Send is pressed. And
    all four kinds resolve to the same instruction anyway (revise the plan; the responder
    decides whether that needs a code read), so the guess would buy nothing. The one
    distinction from that list that DOES change the address is town-versus-rig, and it is
    rule 3.
  · THE REFINERY. It merges a queue. A review is not a merge request.
  · THE CREW. A rig may or may not have one, so a rule that named it would answer
    differently per rig for no reason the operator could see, and `crew/joel` is the
    operator's own worker — mailing him his own review is a loop, not a dispatch. The
    witness is structural (`has_witness`), which is what makes rule 2 answerable
    everywhere.
  · A POLECAT THAT IS NOT THE ASSIGNEE. A fresh polecat is what `gt sling` is for, and
    that is the thing this module exists not to do.

THE OPERATOR OVERRIDES IT BY TYPING ONE. The To box is still there and still wins — and
when it is used the record says the operator named the address rather than that the
console picked it, because six weeks later "who decided this" is the whole question. An
address they type is bounded exactly like a dispatch target is: it has to be one the
`status` read carried, so a crafted `target` has nothing to reach.

================================================================================
ONE PASS, ONE DISPATCH — and the record
================================================================================

The operator reviews in passes: several notes, one Send (gc-ljj). "Five notes on a plan
is one job, and five polecats arguing with each other about the same document is a mess."
So this is one call per Send, beside the one review comment and the one answers comment,
not one per note. The front end holds a `dispatched` flag for the same reason it holds
`recorded` and `answered`: a mail that failed must not write the record twice.

The record is a `bd comment`, for review.py's three reasons unchanged — it survives the
rewrite of the plan it is about, it touches no field `dispatch.py` pins, and it lands in
gc-tmj's decisions list for free, which is where "the plan says so" (acceptance 1)
actually happens. It is written BEFORE the mail, exactly as dispatch.py records an
approval before it slings, and for the same reason: a dispatch with no record is hq-9q2.
If the mail then fails, `failed()` puts that on the record too, so the trail never claims
somebody was woken when nobody was.

DEMO records nothing and calls nothing. The pick is pure — it reads the `status` panel
and the bead — so the whole judgement, including "nobody in this rig is running", is
verifiable against the fixtures with no town attached. Only the `bd comment` is skipped.
"""

import subprocess
import json
import time

import beads
import edit
import queued

# The line every response record starts with, and the whole of how one is recognised on
# the way back in (history.py imports it). Stable for review.py's reason: change it and
# every response dispatched before the change reads as somebody's loose prose.
MARK = "RESPONSE DISPATCHED"
# ...and the line that says one of them never reached anybody. Deliberately NOT starting
# with MARK, exactly as dispatch.FAIL_MARK does not start with dispatch.MARK: it is part
# of the record and is read back with it, but counting it as a dispatch would tell the
# next reader that two agents were woken when none was.
FAIL_MARK = "RESPONSE NOT DELIVERED"
# What a request may say about the pass it is reporting. These are counts of things that
# have ALREADY been written by the two endpoints beside this one, so they are describing
# a record rather than making one — but they go into permanent prose, so they are bounded
# rather than trusted. Above the bound is a refusal, never a quietly different number.
MAX_COUNT = 200
# How much of the operator's failure text goes onto the bead. It is a `fetch` rejection
# or a `gt mail` refusal, not prose somebody wrote.
FAIL_MAX = 600
PHASES = ("send", "failed")


# ---------------------------------------------------------------- the work order

# The scope, written down ONCE and carried in both the record and the mail, so the
# responder and the reader six weeks later are looking at the same words. Everything in
# it is gc-v9x: point 2 is "the response is a revised plan, not code", point 3 is "it may
# raise new open questions, in gc-cgp's format", and the last block is the warning that
# is the whole risk.
SCOPE = """\
WHAT IS BEING ASKED OF YOU — this is PLANNING work, and it is the whole of the request.

  · Read the review on this bead first. It is a comment, and every note quotes the
    passage of the plan it is about. The answers, if there are any, are a second comment
    and carry the options that were on the table as well as the one that was taken.
  · Revise the plan so that it answers the notes — `bd update <bead> --design` and
    `--acceptance`. Where a note settles something, say so in the plan and say why; where
    you disagree with one, say that in the plan too rather than only in a reply.
  · WHERE YOU CANNOT PROCEED WITHOUT A DECISION, ASK — do not guess, and do not pick the
    option you would have picked. Write the question into the plan as a fenced block, so
    it is answerable in one press:

        ```question
        Which way should the retry budget be spent?
        - Retry three times with a fixed delay
        - Retry twice, then surface the failure
        recommend: 2 — the second failure is almost never transient here
        ```

    The question, `-` bullets for the options, and a `recommend:` line naming one of them
    with your reasoning after a dash. It is rendered as multiple choice with your
    recommendation marked, plus an open text box, and the answer comes back as a comment
    on this bead.
  · Reply by mail when the plan is revised, saying what changed and what is still open.

WHAT IS NOT BEING ASKED, AND IS NOT AUTHORISED BY THIS MESSAGE — read this part twice.

  · NO CODE. Do not implement any part of this plan, do not open a merge request, and do
    not sling anybody who will. A note saying "option 2 is better" is a change to the
    PLAN. It is not permission to build option 2.
  · This message did not put anything on a hook. It is mail: it wakes you and hands you a
    plan to revise. Nothing about it makes this bead ready to work.
  · Approval to build is a separate act by a human — reading the plan in the Gas Town
    console and pressing Approve, which is what dispatches it. If that has not happened,
    this plan has not been approved, however finished it looks.
  · If a bead is marked as awaiting the owner's decision, that gate applies on top of
    everything above and nothing in this message overrides it. (hq-y1te, the town's
    awaiting-owner dispatch gate, was still open when this console was built, so this
    scope travels in the message rather than being enforced by a gate. If the gate now
    exists, it wins.)"""


def brief(rig, ident, title, pass_, why):
    """The work order, as it goes into the mail and into the record. One text, so the
    covering letter the operator can edit and the record they cannot are never two
    different requests."""
    what = _what(pass_)
    lines = [
        f"A human read the plan on {ident} ({rig}) in the Gas Town console and {what}. "
        "This is the console dispatching a response to that review.",
        f"The plan: {title}" if title else "",
        f"Why you: {why}",
    ]
    if pass_.get("open"):
        n = pass_["open"]
        lines.append(
            f"NOTE: {n} question{'' if n == 1 else 's'} on this plan {'is' if n == 1 else 'are'}"
            " still unanswered by the owner. Silence is not agreement — revise around them "
            "and ask again if the revision needs them settled.")
    return "\n".join([line for line in lines if line]) + "\n\n" + SCOPE


def _what(pass_):
    notes, said = pass_.get("notes", 0), pass_.get("answers", 0)
    parts = [f"left {notes} note{'' if notes == 1 else 's'} on it, each quoting the passage "
             "it is about" if notes else "",
             f"answered {said} open question{'' if said == 1 else 's'} on it" if said else ""]
    return " and ".join(p for p in parts if p) or "reviewed it"


def render(target, role, why, pass_, at, client, nth, rig, ident, title):
    """One response dispatch, as it goes onto the bead. Written for the responder first —
    it is the same work order the mail carries, so an agent that reads the bead and never
    reads its inbox is told the same thing — and for a reader six weeks later second,
    which is why it says who chose the address and what this console cannot know about
    who pressed the button (dispatch.py's honesty, for dispatch.py's reason)."""
    return "\n".join([
        f"{MARK} — {at} (response #{nth} on this bead)",
        f"To: {target} ({role}). {why}",
        f"About: {_what(pass_)}, recorded on this bead just now, through the Gas Town "
        f"console from {client}.",
        "The console has no per-operator authentication: that names the machine that "
        "pressed the button, not a person.",
        "The mail that wakes the responder is sent separately, immediately after this "
        "record. If it did not go, a second entry below says so.",
        "",
        "--- the work order the responder was sent, verbatim ---",
        brief(rig, ident, title, pass_, why),
        "--- end of the work order ---",
    ])


# ---------------------------------------------------------------- who responds

def pick(status, rig, bead):
    """Who should respond to a review of this bead, as (target, role, why) or None.

    Pure: it reads the `status` panel the scheduler already filled and the bead the
    `backlog` panel already carried, and nothing else. That is what makes the rule
    checkable in --demo, where the whole point is that a fixture town with a sleeping
    witness answers differently from one with a live assignee.

    The rule is in this file's header. Each branch names itself in `why`, because the
    reason is recorded and read back by a human — "the rig's witness" is not an
    explanation, "the polecat that wrote this plan is no longer running, so the rig's
    standing agent takes it" is."""
    status = status if isinstance(status, dict) else {}
    live = _live(status)
    assignee = str((bead or {}).get("assignee") or "").strip()

    # 1. The agent holding the bead. Both spellings of an address are tried, because a
    # bead's assignee and an agent's address disagree about `/polecats/` and about
    # `/crew/` — app.js's addrKeys() has the same problem from the other end and neither
    # spelling is canonical.
    if assignee:
        for name in _spellings(assignee):
            hit = live.get(name)
            if hit:
                return (hit["address"], hit["role"],
                        f"{hit['address']} is holding this bead and is running, so the "
                        "review goes to whoever is mid-flight on the plan.")
    # 2. The rig's witness. Structural — every rig has one — and it outlives the polecat.
    for agent in _rig_agents(status, rig):
        if agent.get("role") == "witness" and agent.get("running"):
            return (agent["address"], "witness",
                    (f"{assignee} is not running" if assignee
                     else "nobody is holding this bead")
                    + f", so it goes to {rig}'s own standing agent, which outlives the "
                      "polecat that wrote the plan.")
    # 3. A DOG — the town's worker pool — before the coordinator.
    #
    # A coordinator is not a worker. Mail to mayor/ has no hook, no schedule and no
    # execution path, so before 2026-08-12 a review sat in that inbox until a human
    # happened to prompt it: the operator decided and nothing moved (hq-56kp). A dog
    # discovers work through its own inbox and runs a plugin to completion unwatched.
    #
    # This changes only the ADDRESS. The dispatch still appends one comment and sends
    # one mail, exactly as before — it does not sling, cannot hook a bead, cannot
    # attach an implementation formula and cannot start a polecat. The safety argument
    # in server.py's plan-respond note is unchanged, and the plan-review-response
    # plugin the dog follows is planning-only by construction.
    dog = _idle_dog()
    if dog:
        return (dog, "dog",
                f"nothing in {rig} that could take this is running, so it goes to "
                f"{dog} — a worker that will pick this up from its own inbox and revise "
                "the plan without waiting to be prompted.")
    # 4. The mayor, last. A coordinator has to be poked by a human before anything
    # happens, so it is a worse answer than a dog but a better one than nobody.
    for agent in status.get("agents") or []:
        if not isinstance(agent, dict) or not str(agent.get("address") or "").strip():
            continue
        if agent.get("role") == "coordinator" and agent.get("running"):
            return (agent["address"], str(agent.get("role") or "coordinator"),
                    f"nothing in {rig} that could take this is running and no dog is "
                    "idle, so it goes to the town's coordinator — who must be prompted "
                    "by a human before this moves.")
    return None


def _idle_dog():
    """The address of an idle dog, or None.

    Shells out because `gt status --json` does not carry dogs: the town exposes only
    mayor/ and deacon/ as addressable agents, which is precisely why the fallback here
    used to be a coordinator. Read-only — it lists, it does not dispatch."""
    try:
        p = subprocess.run(["gt", "dog", "list", "--json"],
                           capture_output=True, text=True, timeout=20)
        if p.returncode != 0:
            return None
        dogs = json.loads(p.stdout or "[]")
    except Exception:
        return None
    for d in dogs if isinstance(dogs, list) else []:
        if isinstance(d, dict) and str(d.get("state") or "").lower() == "idle":
            name = str(d.get("name") or "").strip()
            if name:
                return f"deacon/dogs/{name}"
    return None


def _rig_agents(status, rig):
    for block in status.get("rigs") or []:
        if isinstance(block, dict) and block.get("name") == rig:
            return [a for a in block.get("agents") or []
                    if isinstance(a, dict) and str(a.get("address") or "").strip()]
    return []


def _live(status):
    """Every running agent in the town, under every spelling of its address. Town agents
    and rig agents alike, because an assignee is not required to be in the bead's own rig
    — a plan written by the mayor is assigned to the mayor."""
    out = {}
    for agent in _all_agents(status):
        if not agent.get("running"):
            continue
        address = str(agent["address"]).strip()
        row = {"address": address, "role": str(agent.get("role") or "agent")}
        for name in _spellings(address):
            out.setdefault(name, row)
    return out


def _spellings(address):
    """One agent, under the names this town writes it. `gastown_console/chrome` on the
    status read and `gastown_console/polecats/chrome` on a bead's assignee are the same
    agent; a trailing slash (`mayor/`) is the same agent as `mayor`."""
    raw = str(address or "").strip().strip("/")
    out = {raw, raw.replace("/polecats/", "/"), raw.replace("/crew/", "/")}
    rig, _, rest = raw.partition("/")
    if rest and "/" not in rest:
        out.add(f"{rig}/polecats/{rest}")
        out.add(f"{rig}/crew/{rest}")
    return [name for name in out if name]


def _all_agents(status):
    """Every agent row the `status` read carried, town and rigs alike, running or not."""
    status = status if isinstance(status, dict) else {}
    rows = list(status.get("agents") or [])
    for block in status.get("rigs") or []:
        if isinstance(block, dict):
            rows += list(block.get("agents") or [])
    return [a for a in rows
            if isinstance(a, dict) and str(a.get("address") or "").strip()]


def addresses(status):
    """Every address the `status` read carried, for bounding an operator-typed target.
    The same rule dispatch.targets() applies to a sling target and for the same reason:
    an address this console has not been told about is one it has no business naming in a
    permanent record, still less waking.

    Not filtered by `running`, unlike the pick above it. Mailing a sleeping agent is a
    real thing to want — its inbox survives, and the operator can see from the Agents tab
    that it is down. What the console will not do is name an address nobody told it about."""
    return {str(a["address"]).strip() for a in _all_agents(status)}


# ---------------------------------------------------------------- the write

def apply(body, repos, panel, status, queue, demo, client):
    """One response dispatched for one review pass, as (payload, http status) — the shape
    every WRITE_ACTIONS entry returns.

    The two bounds are edit.py's, checked first and in the same order for the same
    reasons: the rig has to be one the `backlog` read carried, and the repo comes from
    `beads.repos()` by exact label rather than from the request (hq-rin)."""
    rig = str(body.get("rig") or "").strip()
    block = next((r for r in ((panel or {}).get("rigs") or []) if r.get("rig") == rig), None)
    if block is None:
        return edit.no(f"{rig or '(none)'} is not a rig the console has read a backlog for", 400)
    repo = dict(repos).get(rig)
    if repo is None and not demo:
        return edit.no(f"no beads repo for {rig} — the console will not guess at one", 400)
    ident = str(body.get("id") or "").strip()
    bead = edit.carried(block, ident)
    if not bead:
        return edit.no(f"{ident or '(none)'} is not one of the beads this rig's backlog "
                       "carried — reload the plans list and try again", 404)
    phase = str(body.get("phase") or "send").strip() or "send"
    if phase not in PHASES:
        return edit.no(f"{phase!r} is not something this endpoint does", 400)
    if phase == "failed":
        return _failed(body, rig, ident, repo, demo)

    pass_, err = _pass(body)
    if err:
        return edit.no(err, 400)

    typed = str(body.get("target") or "").strip()
    if typed:
        if typed not in addresses(status):
            return edit.no(f"{typed} is not an agent the console has read — it will not "
                           "record a response to an address it has never been told about. "
                           "Leave To empty and it will choose one, or pick from the list", 400)
        target, role, why = typed, _role_of(status, typed), (
            "the operator named this address in the console rather than letting it choose.")
    else:
        chosen = pick(status, rig, bead)
        if chosen is None:
            return edit.no(
                f"nothing that could respond to this is running — no agent is holding "
                f"{ident}, {rig} has no witness in session, and the mayor is not up. Your "
                "notes are recorded on the bead and are safe; name an agent in To and press "
                "Send again, or start one and press again.", 409)
        target, role, why = chosen

    # How many responses this bead has already had asked for. A count rather than a
    # refusal: a plan reviewed three times has been responded to three times, and that is
    # the loop working. It is in the record so a reader can see the argument's length.
    nth = 1
    if not demo:
        said, err = beads.comments(repo, ident)
        if err:
            # Not fatal, and deliberately so: this is a serial number on a record, not a
            # guard. Refusing to dispatch a response because a count could not be read
            # would be the failure this bead is about — a review that reached nobody.
            nth = 0
        else:
            nth = 1 + sum(1 for c in said if isinstance(c, dict)
                          and str(c.get("text") or "").lstrip().startswith(MARK))

    at = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    order = brief(rig, ident, str(bead.get("title") or ""), pass_, why)
    text = render(target, role, why, pass_, at, client, nth, rig, ident,
                  str(bead.get("title") or ""))
    if not demo:
        _, err = beads.write(repo, ["comment", ident, text])
        if err:
            return edit.no(
                f"the console could not record on {ident} that it was dispatching a "
                f"response ({err}), so it did not dispatch one — it will not wake an agent "
                "it cannot leave a trail of. Your notes are recorded and are safe; press "
                "Send again", 502)
    # START THE WORK. Recording a comment and sending mail is not work: mail has no
    # hook, no schedule and no execution path, so a review reached a coordinator that
    # had to be poked or a dog that had to be started, and the operator's decision sat
    # (hq-56kp, hq-56kp.1 — both stalled this way).
    #
    # server.py's plan-respond note says this action must never let a review become an
    # IMPLEMENTATION. That guarantee is now STRUCTURAL rather than abstinent: the only
    # things startable from here are review_only, which gt done honours (done.go:1089)
    # and the scheduler pipeline carries. Nothing here can start implementation work.
    started, start_err = _start_planning_work(rig, ident, role, queue, demo)

    return ({"ok": True, "rig": rig, "id": ident, "at": at, "target": target, "role": role,
             "why": why, "brief": order, "started": started, "startError": start_err,
             "comment": {"id": f"respond-{at}", "author": beads.ACTOR, "created_at": at,
                         "text": text},
             "detail": f"dispatched a response to {target}"}, 200)


def _failed(body, rig, ident, repo, demo):
    """The other half of recording first: the mail that was meant to wake the responder
    did not go. Written as its own entry rather than by editing the one above, because a
    `bd` comment is append-only and because the pair reads correctly either way round —
    "a response was dispatched" followed by "and nobody was woken" is the truth in the
    order it happened. dispatch.py does exactly this after a failed sling."""
    why = str(body.get("reason") or "").strip()[:FAIL_MAX] or "the console did not say why"
    at = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    text = (f"{FAIL_MARK} — {at}. The mail that was to wake the responder named in the "
            f"entry above did not go, so nobody has been woken: {why}. The review itself "
            "is recorded and unaffected; the plan still needs a response.")
    if not demo:
        _, err = beads.write(repo, ["comment", ident, text])
        if err:
            return edit.no(f"the console could not record the failed send on {ident}: {err}",
                           502)
    return ({"ok": True, "rig": rig, "id": ident, "at": at,
             "comment": {"id": f"respond-failed-{at}", "author": beads.ACTOR,
                         "created_at": at, "text": text},
             "detail": f"recorded on {ident} that nobody was woken"}, 200)


def _role_of(status, address):
    """What the `status` read calls this agent. Off every row rather than the live ones,
    because the operator may deliberately name one that is down and the record should say
    "witness", not "agent", about it either way."""
    for agent in _all_agents(status):
        if str(agent["address"]).strip() == address:
            return str(agent.get("role") or "agent")
    return "agent"


def _pass(body):
    """What this review pass was, as (pass, error). Three counts, and they describe two
    records that have already landed rather than making one — but they end up in
    permanent prose, so each is bounded and a request past the bound is refused rather
    than quietly rewritten to something else."""
    out = {}
    for name in ("notes", "answers", "open"):
        raw = body.get(name, 0)
        if isinstance(raw, bool) or not isinstance(raw, int) or raw < 0:
            return None, f"{name} has to be a count, and this request says {raw!r}"
        if raw > MAX_COUNT:
            return None, (f"{raw} is more {name} than the console records in one pass "
                          f"({MAX_COUNT})")
        out[name] = raw
    if not out["notes"] and not out["answers"]:
        return None, ("a response is dispatched for a review, and this send carries "
                      "neither a note nor an answer")
    return out, None

# ------------------------------------------------------- starting the planning work

# The only two things this module may start. Both are review_only by construction:
# the plugin says so in prose and refuses code; the formula sets review_only = true,
# which gt done reads. Adding anything to this map that can produce a commit would
# undo the safety argument in server.py's plan-respond note — do not.
DOG_PLUGIN = "plan-review-response"
RIG_FORMULA = "mol-plan-revise"


def _start_planning_work(rig, ident, role, queue, demo):
    """Start the revision. Returns (what_started, error_or_None).

    Two paths, because the town and a rig are not the same shape:

      RIG bead   gt sling <formula> --on <bead> <rig>   -> a polecat
      TOWN bead  gt dog dispatch --plugin <plugin>      -> a dog

    A town bead CANNOT be slung — `gt sling --on hq-...` fails with "cannot resolve
    rig", because town beads have no rig and therefore no polecat. That is why every
    earlier attempt dead-ended, and it is why the dog path exists rather than being a
    fallback.

    AND THE RIG PATH DOES NOT START ANYTHING IN A TOWN THAT CANNOT DISPATCH (gc-5x4).
    `gt sling --on <bead> <rig>` under deferred dispatch is scheduleBead(), which writes
    a queue entry and reports success whether or not anything is draining that queue —
    so with the scheduler paused this would have answered "the revision started" about a
    bead nothing was coming for. That is defect 5 on a path that did not exist when the
    bead was written, and the same list decides it: `queued.stops()`, off the panel the
    console drew, exactly as dispatch.py's refusal does.

    IT IS REPORTED AND NOT REFUSED, which is this module's contract rather than a
    weaker version of dispatch.py's. Everything above this call is already recorded and
    the review is safe; refusing here would throw away the operator's notes to protect
    them from a queue. So the response stands, and the ONE thing that would have been a
    lie — "work started" — is replaced by what is true and by the command that fixes it.

    THE DOG PATH IS UNAFFECTED and is deliberately still taken. gt's own comment at
    sling.go:487 says dogs "are a self-managed pool owned by the Deacon, not rig polecat
    slots, and therefore don't participate in the capacity scheduler" — so a paused
    scheduler does not hold a dog, and refusing to start one would be inventing a stop."""
    if demo:
        return "demo: nothing started", None
    dog = role == "dog" or rig in ("town", "hq", "")
    stops = [] if dog else (queued.stops_of(queue) or [])
    if stops:
        what = ", and ".join(s["what"] for s in stops)
        fix = ", then ".join(f"`{s['fix']}`" for s in stops)
        return None, (f"the revision was not started: {what}, so slinging it would only "
                      f"queue a bead that nothing comes for. Your review is recorded on "
                      f"{ident} and the responder has been named on it — clear it with "
                      f"{fix} and start the revision, or a human can pick it up now")
    try:
        if dog:
            cmd = ["gt", "dog", "dispatch", "--plugin", DOG_PLUGIN]
        else:
            cmd = ["gt", "sling", RIG_FORMULA, "--on", ident, rig]
        p = subprocess.run(cmd, capture_output=True, text=True, timeout=90)
    except Exception as exc:                       # noqa: BLE001
        # Never fatal. The notes and answers are already recorded on the bead, so a
        # failure to START work loses nothing — it only means a human must start it.
        # Refusing the whole response because the worker would not wake would throw
        # away the review, which is the failure this exists to prevent.
        return None, f"could not start the revision: {exc}"
    if p.returncode != 0:
        return None, (p.stderr or p.stdout or "").strip()[:300]
    return " ".join(cmd), None
