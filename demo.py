"""Synthetic fixtures for `--demo`, so the console can be explored (and screenshotted)
without a live Gas Town workspace."""

import time
from collections import Counter
from datetime import datetime, timedelta, timezone

import answers
import beads
import close
import graph
import history
import queued
import questions
import respond
import review


def _ago(**kw):
    return (datetime.now(timezone.utc) - timedelta(**kw)).isoformat().replace("+00:00", "Z")


def _epoch(seconds_ago):
    """A `latest` run stamps itself with time.time() rather than an ISO string — it is
    written by a detached runner and read back by a different process, and epoch seconds
    are the one spelling neither of them can disagree about. See latest.py."""
    return time.time() - seconds_ago


def _agent(name, address, role, session, running=True, state="idle", work=False, mail=0,
           subject=None):
    # first_subject is always present in `gt status --json` — null when there is no
    # unread mail. It is the subject of the oldest unread message.
    return {"name": name, "address": address, "session": session, "role": role,
            "running": running, "acp": False, "has_work": work, "state": state,
            "unread_mail": mail, "first_subject": subject,
            "agent_alias": "claude", "agent_info": "claude"}


def _mail(mid, sender, subject, *, body="", read=False, type="notification",
          priority="normal", thread="", reply_to="", wisp=False, **when):
    """One row of `gt mail inbox --json`. Every key here is one gt actually sends; the
    optional ones are omitted when empty exactly as gt omits them, so the console's
    "field missing" path is the one the demo exercises for them."""
    m = {"id": mid, "from": sender, "to": "mayor/", "subject": subject, "body": body,
         "timestamp": _ago(**when), "read": read, "priority": priority, "type": type,
         "delivery_state": "acked", "delivery_acked_by": "mayor/",
         "delivery_acked_at": _ago(**when)}
    if thread:
        m["thread_id"] = thread
    if reply_to:
        m["reply_to"] = reply_to
    if wisp:
        m["wisp"] = True
    return m


def _pane(activity, note="", staged="", attached=False):
    """One entry of the `panes` read, shaped exactly as panes.by_session() returns it.
    Demo mode never opens a real tmux socket, so these are the only panes it sees."""
    return {"activity": activity, "note": note, "staged": staged, "attached": attached}


def _screen(pane, *body):
    """A synthetic Claude Code screen for the `watch` read, shaped the way capture-pane
    hands one over: transcript, the status line, the input box, the footer. Box-drawing
    characters are in here on purpose — they are most of what a real pane is made of,
    and the watch panel has to render them at phone width without breaking the page."""
    rule = "─" * 66
    lines = ["", *body, ""]
    if pane["note"]:
        lines += [pane["note"], ""]
    lines += ["╭" + rule + "╮",
              ("│ ❯ " + pane["staged"]).ljust(67) + "│",
              "╰" + rule + "╯",
              "  esc to interrupt · ctrl+t for todos" if pane["activity"] == "working"
              else "  ? for shortcuts · /help for commands"]
    return "\n".join(lines)


def _issue(id_, title, priority, type_="task", parent=None, hours=3):
    return {"id": id_, "title": title, "priority": priority, "issue_type": type_,
            "status": "open", "parent": parent, "created_at": _ago(days=2),
            "updated_at": _ago(hours=hours), "description": ""}


def _flight(id_, title, priority, status, assignee, rig, type_="task", **ago):
    """One entry of the `flight` read, shaped exactly as flight.in_flight() returns it
    — already projected down, so no description and no acceptance criteria."""
    return {"id": id_, "title": title, "priority": priority, "issue_type": type_,
            "status": status, "assignee": assignee, "rig": rig, "parent": None,
            "created_at": _ago(days=2), "updated_at": _ago(**ago)}


def _bead(id_, title, type_, priority, status="open", parent=None, assignee="",
          reason="", desc="", blocked_by=(), more=False, plan=False, labels=(), **ago):
    """One entry of the `backlog` read, shaped exactly as backlog._project() returns it
    — already trimmed, empty fields absent rather than null, and prose (`desc`,
    `close_reason`) only where prose is the answer."""
    at = _ago(**(ago or {"hours": 5}))
    out = {"id": id_, "title": title, "issue_type": type_, "priority": priority,
           "status": status, "created_at": _ago(days=9), "updated_at": at}
    if status == "closed":
        out["closed_at"] = at
    for key, value in (("parent", parent), ("assignee", assignee),
                       ("close_reason", reason), ("desc", desc),
                       # Carried for one reason and it is the journey strip's (gc-ovv):
                       # `research` on a bead is one of the two ways research gets asked
                       # for, and it is the only trace of that request there is.
                       ("labels", list(labels)),
                       ("blocked_by", list(blocked_by))):
        if value:
            out[key] = value
    if more:
        out["more"] = True          # the server clipped it at backlog.CLIP
    if plan:
        # Somebody wrote a design or acceptance criteria for this one. The board marks
        # it; the pane draws it, out of prose() rather than out of the panel.
        out["plan"] = True
    return out


def _backlog_rig(label, rows, scaffolding=0):
    """One rig's block of the `backlog` read. The counts are computed off the beads
    rather than written down, so a fixture can never claim a distribution it does not
    have; `scaffolding` is the convoy/molecule/rig beads the real read counts in
    `total` and then declines to draw."""
    closed = [b for b in rows if b["status"] == "closed"]
    # `kids`/`kids_closed` are the server's own count over the whole backlog rather than
    # over what survived its caps (see backlog.py) — here nothing is capped, so counting
    # the fixture is the same thing, and keeps the two from drifting apart by hand.
    kids = Counter(b["parent"] for b in rows if b.get("parent"))
    for b in rows:
        if kids[b["id"]]:
            b["kids"] = kids[b["id"]]
            b["kids_closed"] = sum(1 for k in rows
                                   if k.get("parent") == b["id"] and k["status"] == "closed")
    return {"rig": label, "total": len(rows) + scaffolding, "work": len(rows),
            "status": dict(Counter(b["status"] for b in rows)),
            "type": dict(Counter(b["issue_type"] for b in rows)),
            "open_total": len(rows) - len(closed), "closed_total": len(closed),
            "beads": rows,
            # Drawn by the same code the live read draws with, off the same beads, so
            # demo exercises the layout rather than a picture of a picture.
            "graphs": graph.build(rows)}


def prose(backlog_block):
    """The Board tab's planning pane, seeded. This is NOT part of fixtures() — the
    prose rides beside the backlog panel rather than in it (see backlog.py), so it is
    seeded through backlog.load_prose() instead, and fixtures() keeps returning exactly
    the keys in READS. It is handed the backlog fixture because the live table's key set
    is every carried bead, prose or not: a bead with nothing written on it must answer
    "nothing written down" and not "not carried", so the blanks are filled in below off
    the same beads the board will draw.

    Five cases here are load-bearing, and they are the ones the beads ask demo to show:

      wp-110  an epic with nineteen children, whose description runs past the clip the
              panel carries — so the pane visibly holds more than the card does.
      wp-120  a card carrying BOTH a proposed plan and acceptance criteria, which is
              the pair the pane exists for — and, since gc-cgp, THE QUESTIONS CASE: two
              ```question fences with options and a recommendation, one of which is
              answered in the `history` fixture and one of which is not. Between them
              they carry both spellings a recommendation is written in (by number and
              by the option's own words), which is the part of that parser most likely
              to rot. The prose spelling of a question is covered by ba-30 and ba-34
              below, which had OPEN QUESTIONS sections in them before this bead existed
              and were not touched for it — that is the point of them: gc-cgp's first
              acceptance criterion is that a plan already written becomes answerable
              without anybody rewriting it.
      ba-30   THE PLANS TAB'S CASE (gc-e71): a design of the size and shape agents
              actually write — a caps heading, a numbered list of steps with hanging
              indents and sub-points under one of them, a fenced fragment, and a list of
              open questions. It is here so the renderer can be checked with no town
              attached, and so a change to it is checked against real structure rather
              than against one flat paragraph. Keep it structured; a fixture that was
              only prose would let planBlocks() rot silently.
      ba-34   THE MARKDOWN CASE (gc-cmk): a plan written the way the operator asked to
              be able to write one — headings, a table with an alignment row, a nested
              list, a fenced C# block, a blockquote, a rule, emphasis and inline code.
              It is the fixture the renderer is developed against, and the last section
              of it is the SECURITY case: the plan quotes a hostile webhook payload and
              a `javascript:` link, both of which have to arrive on the page as visible
              text. That check belongs in the fixtures rather than in a scratch bead
              somebody has to remember to recreate — this is a page that can dispatch
              work, and the demo is the only test harness this project has.
      ma-12   THE DIAGRAM CASE (gc-8v0): a plan whose argument is pictures, which is
              what a plan about a lifecycle, a data model or a protocol actually is.
              It carries all five diagram kinds that bead names — flowchart,
              stateDiagram-v2, sequenceDiagram, erDiagram, classDiagram — plus one that
              deliberately does not parse, which must say so IN PLACE while the rest of
              the plan renders, plus the security case for a picture: two node labels
              that have to arrive as visible characters rather than as markup or a
              handler. Same bargain as ba-34's last section — a page that can dispatch
              work does not take that on trust, and the demo is the only harness here.
      wp-122  a blocked card, so the pane's blocked-by list has something real above
              prose that says what the block is actually about.
      ba-33   the journey strip's two ends (gc-ovv). Both carry a plan because they are on
      ba-29   the Plans tab, and both are deliberately SHORT: what they are for is the
              phase they land in, not the prose, and a third long plan here would only
              slow the demo down.
      wp-90   closed with a reason, and notes underneath it — the retro case.
      hq-33p  THE PLANS TAB'S OTHER CASE (gc-6z8): a plan that is FINISHED. Most plans a
      wp-98   town has ever written are, which is why that tab opens on the ones that
      ma-9    are not — so three of these carry a plan into the closed column, in three
              different rigs, and the default filter has something real to hold back.
              Since gc-43d each of them also carries a STANDING, which is what that
              filter actually reads: hq-33p is filed `delivered` and ma-9 is filed
              `superseded by ma-12` (both by close.render(), so the fixture cannot
              disagree with the format), while wp-98 is left unfiled — closed three
              hours ago and therefore still in the reading list on the recency default.
      ma-7    THE CASE gc-43d WAS FILED FOR, and the one its acceptance names: a closed
              DIAGNOSIS bead whose whole deliverable is the analysis in its design
              field, closed from a terminal fourteen hours ago with nobody having filed
              what kind of closure it was. It is the plan the operator went looking for
              and could not find. It must be in the index at a glance, marked as an
              unfiled recent closure — and pushing its `hours` past PLAN_FRESH must drop
              it into history, which is the other half of that default.

    Most beads carry nothing, which is also true of most real beads: the pane says so
    rather than drawing four empty headings."""
    written = {
        "town": {
            "hq-51c": {
                "desc": "Three rigs want to cut a release in the same week and two of "
                        "them share a dependency. Freeze order matters.",
                "acceptance": "A written order of freeze, agreed by each rig's witness, "
                              "with the shared dependency named explicitly.",
            },
            "hq-33p": {
                "design": "The retry wrapper re-sends whatever the last call was, and "
                          "the escalation path calls notify() first — so a retry sends "
                          "the notification twice and the escalation never. Move the "
                          "retry inside the escalation call rather than around the pair.",
                "acceptance": "A failed escalation retries the escalation; a reader of "
                              "the mail log sees one notification per event.",
                "reason": "Fixed in gt 0.9.4 — the retry loop was re-sending the "
                          "notification instead of the escalation.",
            },
        },
        "web_platform": {
            "wp-110": {
                "desc": "Six button variants exist across the app, and two of them "
                        "differ only in a border radius nobody chose deliberately. "
                        "Every new screen picks one at random, so the difference is "
                        "load-bearing in a handful of places and cosmetic in the rest "
                        "— which is why this cannot be a find-and-replace.\n\n"
                        "The work is to land two variants, primary and quiet, behind "
                        "shared tokens, and then migrate call sites screen by screen "
                        "rather than in one sweep, so any regression is always "
                        "traceable to a single screen's diff.\n\n"
                        "Scope explicitly excludes the marketing site, which has its "
                        "own design system and its own team.",
                "design": "Tokens first (wp-142), then repoint the shared Button "
                          "component at them (wp-141), then migrate screens, then "
                          "delete the dead variants last (wp-140). Deleting first "
                          "would strand every unmigrated screen.",
                "acceptance": "Two variants remain in the component library; no screen "
                              "imports a deleted variant; the visual diff on each "
                              "migrated screen is reviewed by its owner.",
            },
            # THE QUESTIONS CASE (gc-cgp). See the note at the top of this function: the
            # rich form, which is a ```question fence carrying options and the agent's
            # recommendation, and the two ways a recommendation can name what it points
            # at. One of these is answered in the history fixture and one is not, so both
            # halves of the loop are visible with no town attached. The third is the
            # SECURITY case, and it is here for ba-34's and ma-12's reason: a question and
            # its options are written by an AGENT and land on controls in a page that can
            # dispatch work, so a `<script>` in a question and a `javascript:` link in an
            # option label both have to arrive as visible characters. Open this plan in
            # --demo after touching the renderer.
            "wp-120": {
                "desc": "A session cookie survives a privilege change, so a token "
                        "minted before an account was granted admin still carries the "
                        "old claims until it expires.",
                "design": """Rotate on every privilege transition rather than on elevation only —
demotion is the case that actually leaks, and it is the one nobody writes the
test for. The rotation hook goes in the session middleware, not in each caller.

## Open questions

```question
Rotating mid-request invalidates the cookie the browser is still holding. What
should the old session id do between the rotation and the next request?
- Reject it immediately — one request may fail, and it will be retried
- Accept it for a five second grace window
- Accept it until the response is written, then reject
recommend: 1 — this is a privilege change, and a grace window is exactly the
window an attacker with the old cookie needs. A failed request is visible and
recoverable; a five second hole is neither.
```

```question
Do concurrent sessions for one account all rotate together, or only the one
that changed?
- All of them
- Only the session that made the change
recommend: All of them — a demotion that leaves the user's other tab holding
admin claims is the leak this whole bead is about.
```

```question
The audit line for a rotation quotes the old cookie's claims verbatim. Do we
log <script>alert(1)</script> as it arrived, or strip it first?
- Log it verbatim — the audit trail is evidence and evidence is not edited
- Strip anything below U+0020 and leave the rest, as [click](javascript:alert(1))
recommend: 1 — the console renders it as text and never as markup, which is
where the escaping belongs.
```""",
                "acceptance": "A privilege change issues a new session id; the old id "
                              "is rejected immediately; a test covers demotion as well "
                              "as elevation.",
                "notes": "Toast: middleware hook is in. Writing the demotion test now.",
            },
            "wp-122": {
                "desc": "Checkout retries can double-charge when the network drops "
                        "between the authorisation and the confirmation.",
                "acceptance": "A replayed retry with the same idempotency key returns "
                              "the first result rather than charging twice.",
                "notes": "Waiting on wp-120: the key is derived from the session id, "
                         "so the rotation has to land first or the key changes under "
                         "the retry.",
            },
            "wp-98": {
                "design": "Per-request memo rather than a shared cache: the table is "
                          "read four times in one render and never twice in one second "
                          "across requests, so a TTL would only add a way to serve a "
                          "stale price.",
                "acceptance": "One query per request for the pricing table; no shared "
                              "state between requests.",
                "reason": "Merged in #479.",
            },
            "wp-90": {
                "reason": "Closed without a change: the second copy is the one every "
                          "screen imports, and the 'original' has no call sites left.\n"
                          "Deleting the original instead — filed as wp-111.",
                "notes": "Checked all 41 import sites by hand before closing this. The "
                         "two copies had drifted: the 'original' still parsed two-digit "
                         "years, which is why nothing imports it.",
            },
        },
        "billing_api": {
            "ba-30": {
                "desc": "Three separate reports of totals drifting by a cent, all of "
                        "them on refunds split across two payment methods. Treat the "
                        "rounding rule as the deliverable, not each symptom.",
                # Structured on purpose — see the note at the top of this function. The
                # shape is copied from a real one: caps headings, a numbered list whose
                # continuation lines hang under the number, sub-points under the step
                # that needs them, a fenced fragment, and questions at the end.
                "design": """ROUNDING AT THE LEDGER BOUNDARY, NOT PER METHOD

One rounding rule, applied once, where the ledger is written. Each payment
method rounding its own share is what produces the drift: two halves of a
refund each round to the nearest cent and the pair no longer sums to the
whole.

THE CHANGE

  1. StripAdapterRounding      delete
     Each method adapter rounds on the way out today. Delete that and let them
     return exact rational amounts.

  2. LedgerPost                the one rounding site
     The boundary is the only place that knows the whole refund, and therefore
     the only place that can round it without losing a cent somewhere else.

  3. AllocateRemainder         largest-remainder
     A three-way split of 10.00 cannot divide evenly, so somebody takes the
     extra cent. Ties break on the method id:
     - never random, or two runs of the same refund disagree
     - never "the first method", which is insertion order and therefore not
       stable across a retry
     - recorded on the ledger line, so a support question has an answer

  4. Backfill                  by hand, three rows
     A migration for three rows is a bigger risk than the three rows.

THE INVARIANT

```
sum(line.amount for line in refund.lines) == refund.total
```

Assert it in `Ledger.post()` rather than in a test: the test proves it for the
fixtures, the assertion proves it for production.

OPEN QUESTIONS — these change the shape, so answer before building:

  1. Does the ledger already store the split, or only the total? If only the
     total, step 3 needs a schema change and this is two beads.
  2. Are refunds ever split across currencies? If so, "the whole" is not a
     single number and the rule above is wrong.""",
                "acceptance": "A split refund reconciles to the cent against the "
                              "ledger for every split the fixtures cover.",
            },
            # Markdown, and the two things the renderer must refuse — see the note at the
            # top of this function. Keep the last section: it is the acceptance test for
            # gc-cmk, and a fixture nobody can see is a check nobody runs.
            "ba-34": {
                "design": """## Retry schedule

Deliveries retry on a **fixed ladder** rather than a jittered exponential. Support
has to be able to say *when* the next attempt is, and "somewhere between four and
eleven minutes" is not an answer to give a customer.

| Attempt | Delay | Cumulative |
| :--- | ---: | ---: |
| 1 | 30s | 30s |
| 2 | 2m | 2m 30s |
| 3 | 10m | 12m 30s |
| 4 | 1h | 1h 12m |
| 5 | 6h | 7h 12m |

After the fifth the delivery is parked and the endpoint's owner is mailed once.

## The change

1. `DeliveryAttempt` gains `next_at`
   - written by the scheduler, never by the handler
   - indexed, because the poller reads it every second
2. The handler becomes idempotent
   - keyed on `(endpoint_id, event_id)`
   - a replay returns the first result rather than posting again
3. Parking is a state, not a deleted row

```csharp
public sealed record RetryPolicy(TimeSpan[] Ladder)
{
    public TimeSpan? Next(int attempt) =>
        attempt < Ladder.Length ? Ladder[attempt] : null;   // null means park it
}
```

> Endpoint owners can see the ladder in the dashboard, so changing it is a product
> decision rather than an ops one. Ask before you touch the numbers.

---

## Quoting payloads is the part that bites

The failure log shows the payload that failed, and a webhook payload is text somebody
else wrote. It is quoted, never interpreted: a payload of <script>alert(1)</script> is
twenty characters on a page, and a link written as [docs](javascript:alert(1)) is not a
link at all. The [payload format](https://example.com/webhooks) is fixed, and the
delivery log lives at https://example.com/status.

OPEN QUESTIONS

  1. Does the ladder restart after a manual replay, or carry on where it stopped?
  2. Do we park per endpoint or per event? Per endpoint is one angry customer; per
     event is a queue that never drains.""",
                "acceptance": "A delivery that fails five times is parked, its owner is "
                              "mailed once, and a replay of a delivered event returns "
                              "the first result rather than posting twice.",
            },
            "ba-40": {
                "desc": "Reconcile the split-refund rounding against the ledger and "
                        "write down which side is authoritative.",
                "notes": "Toast: the ledger is authoritative. Two of the three reports "
                         "are the same bug seen from different currencies.",
            },
            # The journey strip's two ends (gc-ovv). Both are short on purpose: what
            # these two fixtures are for is the phase they land in, not the prose, and a
            # second fourteen-kilobyte plan here would only slow the demo down.
            "ba-33": {
                "design": "Delete `InvoiceRendererV1` and the two templates only it "
                          "reads. Every caller has been on v2 since the tax-id "
                          "backfill; the v1 path is reached by one test and nothing "
                          "else.",
                "acceptance": "No import of InvoiceRendererV1 remains, and the invoice "
                              "golden files are byte-identical before and after.",
            },
            "ba-29": {
                "design": "Backfill the customer tax ids we already hold in the billing "
                          "profile but never copied onto the customer record. Read-only "
                          "against the profile, one write per customer, resumable.",
                "acceptance": "Every customer with a tax id on their billing profile "
                              "has the same id on their customer record, and re-running "
                              "the backfill writes nothing.",
            },
        },
        "mobile_app": {
            # THE DIAGRAM CASE (gc-8v0). See the note in this function's docstring: the
            # five kinds the bead names, one that deliberately does not parse, and the
            # security case for a picture, all in one plan because that is the only
            # place this check can live without a town attached.
            "ma-12": {
                "design": """## What the trace says

Cold start is 2.4s on a Pixel 4a and was 0.9s on the same device a release ago. It is
not one regression: it is three synchronous things where there used to be two, and the
third of them blocks the first frame.

```mermaid
flowchart TD
  A[Process start] --> B[Application.onCreate]
  B --> C{Flags cached on disk?}
  C -- yes --> D[Read flags from disk]
  C -- no --> E[Fetch flags over the network]
  E --> F[Block the first frame]
  D --> G[First frame]
  F --> G
  G --> H[Home screen ready]
```

The branch on the right is the regression. It arrived with the pricing experiment and
nothing put it behind the cache.

## The lifecycle we actually want

```mermaid
stateDiagram-v2
  [*] --> Cold
  Cold --> Warming: onCreate
  Warming --> Ready: flags read from disk
  Warming --> Degraded: nothing cached yet
  Degraded --> Ready: fetch lands
  Ready --> [*]
```

`Degraded` is the whole proposal. Today it does not exist, so a phone with no cached
flags waits for the network instead of starting with last week's answer.

## Who talks to whom on a cold start

```mermaid
sequenceDiagram
  participant App
  participant Cache as Disk cache
  participant Flags as Flag service
  App->>Cache: read(flags)
  Cache-->>App: miss
  App->>Flags: GET /v2/flags
  Flags-->>App: 200 OK, 620ms at p50
  App->>Cache: write(flags)
  App->>App: render the first frame
```

## What is on disk

```mermaid
erDiagram
  DEVICE ||--o{ FLAG_SNAPSHOT : caches
  FLAG_SNAPSHOT ||--|{ FLAG : contains
  FLAG_SNAPSHOT {
    string etag
    int fetched_at
  }
  FLAG {
    string key
    string value
  }
```

## And the seam it goes behind

```mermaid
classDiagram
  class FlagStore {
    +read(key) Flag
    +warm() void
  }
  class DiskFlags {
    +read(key) Flag
  }
  class RemoteFlags {
    +read(key) Flag
  }
  FlagStore <|-- DiskFlags
  FlagStore <|-- RemoteFlags
```

## A diagram that does not parse

Plans are written by agents and agents mistype. This one is wrong on purpose — the
brace is never closed — and what has to happen is that it says so where it stands and
everything above and below it still reads:

```mermaid
flowchart TD
  A[Start] --> B{Is it cached?
  B -- yes --> C[Done]
```

## Quoting things in a label is the part that bites

A diagram is text an agent wrote, drawn by a layout engine, on a page that can dispatch
work. Neither label below may become markup or a handler. What actually happens to them
is not the same thing twice, and both answers are correct: mermaid's own strict mode
takes the script tag out of the first one, so it draws as an EMPTY node — and the second
is not markup at all, so it draws as the characters it is. The source under the picture
is where the first one is still readable, which is the reason that button is there:

```mermaid
flowchart LR
  X["<script>alert(1)</script>"] --> Y["onerror=alert(1)"]
```

OPEN QUESTIONS

  1. Does `warm()` run on a background thread at onCreate, or on first miss?
  2. How stale is too stale — do we serve a week-old snapshot, or refuse past a day?""",
                "acceptance": "Cold start is under 1.1s at p50 on a Pixel 4a with an "
                              "empty flag cache, and the first frame never waits on a "
                              "network call.",
            },
            "ma-9": {
                "acceptance": "An empty push payload is dropped with a log line and no "
                              "crash; the case is covered by a test on both platforms.",
                "notes": "The payload is empty when the sender omits `data` entirely, "
                         "which the marketing tool does on every silent push.",
                # The whole close reason, marker included — the pane and the plan
                # document read this field, and the Plans tab reads the kind off its
                # first line. The panel beside it carries the same string clipped.
                "reason": close.render(
                    "superseded", "ma-12",
                    "The crash and the cold start are the same startup path — the "
                    "payload guard belongs in the same rewrite. ma-12 carries both."),
            },
            # gc-43d's acceptance case. A closed plan whose CONTENT is the deliverable:
            # a diagnosis, a ranked shortlist, and an explicit instruction to build
            # nothing until somebody picks. Long, because the length is the point — this
            # is the shape of document the Plans tab used to lose the moment its bead
            # was closed, and reading it is what proves it is not lost any more.
            "ma-7": {
                "desc": "Hits register and damage applies, but nothing about a hit "
                        "FEELS like one. Three separate reports use the word "
                        "\u201cfloaty\u201d. This bead is a diagnosis, not a fix: "
                        "nothing gets built until one of the options below is picked.",
                "design": """DIAGNOSIS

Recorded 40 hits at 240fps and stepped through them frame by frame. The damage
number is correct, the hit registers on the right frame, and the animation plays.
What is missing is that nothing else in the scene acknowledges the hit at all.

Four separate systems are silent, and they are silent for four different reasons:

  1. HIT PAUSE — there is none. The reference games all freeze both actors for
     2-5 frames on a connect. We run `Time.timeScale` untouched, so the swing
     passes through the target at constant speed and the eye reads it as a miss
     that happened to reduce a number.

  2. KNOCKBACK — applied to the ragdoll, which is disabled until death. The
     living zombie has a NavMeshAgent that overrides the transform every
     FixedUpdate, so the impulse is written and then discarded in the same frame.
     This is why heavy hits and light hits look identical.

  3. CAMERA — no shake, no punch, no FOV kick. The camera rig has a shake
     channel and nothing writes to it.

  4. AUDIO — one impact sample, no variation, no low end. It sits at -18dB under
     the music bed and is inaudible in a fight with three zombies in it.

RANKED SHORTLIST — pick ONE, and the rest stay filed

  A. HIT PAUSE ALONE. Two days. Scales `Time.timeScale` to 0.05 for 3 frames on
     a connect, on a coroutine that cannot stack. Highest feel per hour of work
     by a wide margin, and it is reversible in one line. Risk: interacts with
     the fixed timestep, so the physics tick has to be scaled with it or the
     zombies teleport on resume.

  B. HIT PAUSE + CAMERA PUNCH. Four days. A adds a 0.3-unit camera kick along
     the hit normal with a 120ms settle. This is what the reference footage
     actually reads as, and it is the option I would pick.

  C. THE LOT, INCLUDING KNOCKBACK. Two weeks, and it is a NavMeshAgent rewrite
     rather than a feel task — the agent has to be disabled and re-enabled
     around an impulse window, and every pathing bug in the game gets a second
     chance during it. Not recommended as a first move.

WHAT I AM NOT DOING

Nothing, until somebody picks. B is a recommendation and not a decision, and
option C in particular is a rewrite wearing a feel task\u2019s clothes.""",
                "acceptance": "Not applicable — the deliverable is this analysis and a "
                              "decision on A, B or C. A follow-up bead carries whatever "
                              "is picked.",
                "reason": "Investigation complete. The ranked shortlist is in the plan "
                          "— nothing is built until one is picked.",
            },
            "ma-18": {
                "desc": "Push tokens are not re-registered after a device restore, so "
                        "a restored phone silently stops receiving notifications.",
                "notes": "Marked blocked by hand — waiting on the platform team to say "
                         "whether the restore hook fires at all on Android 14. No bead "
                         "to point at yet.",
            },
        },
    }
    return {r["rig"]: {b["id"]: written.get(r["rig"], {}).get(b["id"], {})
                       for b in r["beads"]}
            for r in backlog_block["rigs"]}


def _first(by, written, values, **ago):
    """The version a bead was filed as. `written` is which prose fields already had
    something in them; `values` is everything short, spelled as strings the way
    history._fields() spells them."""
    return {"at": _ago(**ago), "by": by, "first": True, "changed": [],
            "written": written, "values": values}


def _rev(by, diffs, **ago):
    return {"at": _ago(**ago), "by": by, "first": False,
            "changed": list(diffs), "diffs": diffs}


def _prose_diff(was, now):
    """A revision to a prose field, run through the REAL differ rather than written out
    by hand — the same bargain _backlog_rig() makes with graph.build(). A fixture that
    carried a hand-typed diff would let the hunk shapes drift out from under the
    renderer, which is the one thing --demo exists to catch."""
    return history._field_diff("design", was, now)


def _decisions(rows):
    """The decision record, built by running history's own classifier over comments
    written the way this town writes them. Same bargain again: the kinds, the quoted
    phrase and the pairing of a retraction to what it withdraws are all DERIVED here, so
    a change to that judgement shows up in the demo instead of hiding behind a fixture
    that agrees with the old version of it."""
    return history._decisions([
        {"id": f"c-{i:03d}", "author": author, "created_at": _ago(**ago), "text": text}
        for i, (author, text, ago) in enumerate(rows)])


def _history(status=None):
    """The `history` read, seeded. What each plan looked like at each revision, and the
    decisions recorded against it — see history.py.

    THE SHAPE IS NOT QUITE THE LIVE ONE, on purpose. Live, this panel holds only the
    plans somebody currently has open — at most history.MAX_PLANS of them — because a
    `bd history` per plan in town is unaffordable on a cadence. There is no scheduler in
    demo and nothing to renew a lease, so every plan is seeded instead and the tab can
    be explored. Two are deliberately left out (mobile_app's ma-9 and ma-7), because "the
    console has not read this one yet" is a real state a live reader sees for a second
    after picking a plan, and it needs to be reachable here too.

    Five cases are load-bearing:

      town/hq-51c        the showcase, and what the tab opens on: filed, revised four
                         times, and carrying a decision that was PROPOSED AND THEN
                         WITHDRAWN — which is the whole argument of gc-tmj, and the
                         thing the version list alone cannot show.
      web_platform/wp-120  a plan the console itself approved and dispatched, so the
                         audit record dispatch.py writes appears as its own kind rather
                         than as somebody's prose.
      web_platform/wp-122  NOTHING has happened to it since it was filed. It has to
                         render as a plan with a beginning and no revisions, not as an
                         error and not as a blank.
      billing_api/ba-30  read against the cap: a rig busy enough that `bd history` ran
                         out of commits before it ran out of bead, which the page has to
                         say rather than draw as a plan that was never revised.
      web_platform/wp-98  half of it failed. The versions came back and the comments did
                         not, and the page has to show the half it has.
      billing_api/ba-34  a sentence REWORDED rather than added to, which is the case the
                         word-level diff exists for. gc-cmk's markdown plan, so the two
                         renderers are checked on one bead.
      billing_api/ba-34  ALSO carries the response the review below it was dispatched to
                         (gc-v9x), which is the pair that bead is about: a review, and
                         directly under it the console's record of who was sent to answer
                         it and why that role. The `why` is not written here — it comes
                         out of respond.pick() run against the `status` fixture, so a
                         change to the rule shows up as a fixture that says something
                         else rather than one that quietly agrees with the old rule. In
                         this town ba-34 has no assignee and billing_api's witness is in
                         session, which is rule 2.
      town/hq-33p        a plan the console itself CLOSED (gc-43d), so the closure shows
                         up in the decisions list beside every other decision — which is
                         that bead's part 4, and the reason a closure is a comment and
                         not only a field. The version beside it shows the same closure
                         from the other side: status moving to closed and the reason
                         being written, marker and all.
      billing_api/ba-33  and ba-29 beside it: ONE fixture in two halves (gc-ovv). Both
      billing_api/ba-29  closed, both carrying gt's own "MR created:" back-link, and only
                         the `mq` fixture separates them — ba-33's merge request is still
                         in the queue and ba-29's is gone. That is the journey strip's
                         in-review-versus-merged distinction, which nothing either bead
                         says about itself can answer.
    """
    freeze_was = (
        "Three rigs want to cut a release in the same week and two of them share a\n"
        "dependency. Freeze order matters, and we have never written one down.")
    freeze_now = (
        "Three rigs want to cut a release in the same week and two of them share a\n"
        "dependency. Freeze order matters, and nobody has written one down.\n\n"
        "The shared dependency is the pricing table. billing_api reads it, web_platform\n"
        "caches it, and mobile_app ships a copy compiled in.")
    accept_was = (
        "A written order of freeze, agreed by each rig's witness, with the shared\n"
        "dependency named explicitly.")
    accept_now = (
        "A written order of freeze, agreed by each rig's witness, with the shared\n"
        "dependency named explicitly and a named owner for it.\n"
        "Every rig's witness has acknowledged the order in writing before any freeze\n"
        "begins.")
    # Who the console would send to answer ba-34's review, decided by the rule itself
    # rather than typed out here (gc-v9x). Handed no status at all — which happens only
    # if this is called outside fixtures() — it falls back to naming the witness with the
    # sentence the rule would have used, so the fixture is never a lie about the rule.
    ba34_to = respond.pick(status, "billing_api", {"assignee": ""}) or (
        "billing_api/witness", "witness",
        "nobody is holding this bead, so it goes to billing_api's own standing agent, "
        "which outlives the polecat that wrote the plan.")
    return {"plans": {
        "town/hq-51c": {
            "rig": "town", "id": "hq-51c", "commits": 214, "truncated": False,
            "error": None, "decisionsError": None,
            "versions": [
                _rev("mayor", {"status": {"kind": "value", "was": "open",
                                          "now": "in_progress"},
                               "assignee": {"kind": "value", "was": "", "now": "mayor/"}},
                     minutes=3),
                _rev("mayor", {"acceptance": _prose_diff(accept_was, accept_now)},
                     minutes=41),
                _rev("web_platform/witness",
                     {"desc": _prose_diff(freeze_was, freeze_now)}, hours=6),
                _rev("mayor", {"acceptance": history._field_diff(
                    "acceptance", "", accept_was)}, hours=20),
                _first("mayor", ["desc"],
                       {"title": "Draft the cross-rig freeze plan for the release",
                        "status": "open", "priority": "1", "type": "feature"}, days=2),
            ],
            "decisions": _decisions([
                ("mayor",
                 "FREEZE ORDER — billing_api first, then web_platform, then mobile_app.\n\n"
                 "billing_api owns the pricing table, so it has to be still before "
                 "anybody who reads it can be. web_platform caches it per connection and "
                 "invalidates on the table's own version column, so it can freeze the "
                 "moment billing_api has. mobile_app compiles a copy in and cannot move "
                 "at all once it has built, so it goes last.\n\n"
                 "REJECTED: freezing all three at once. It reads as fairer and it is the "
                 "thing we did in March, when web_platform spent two days holding a "
                 "release for a pricing change it had already cached.",
                 {"hours": 19}),
                ("web_platform/witness",
                 "Agreed on the order. One condition: web_platform's freeze starts when "
                 "billing_api's tag is pushed, not when its freeze is declared. We have "
                 "twice frozen against a declaration that then moved.",
                 {"hours": 5}),
                ("mayor",
                 "CORRECTION — I wrote that mobile_app 'cannot move at all once it has "
                 "built, so it goes last', and I am withdrawing that reasoning. It is "
                 "not that mobile_app cannot move; it is that moving costs it a store "
                 "review. The order is unchanged and the argument for it is not: if a "
                 "cheap rebuild ever appears, this stops being a reason and nobody "
                 "should have to re-derive that from a sentence that says 'cannot'.",
                 {"minutes": 52}),
            ]),
        },
        "town/hq-33p": {
            "rig": "town", "id": "hq-33p", "commits": 188, "truncated": False,
            "error": None, "decisionsError": None,
            "versions": [
                _rev("mayor", {"status": {"kind": "value", "was": "in_progress",
                                          "now": "closed"},
                               "reason": history._field_diff(
                                   "reason", "", close.render(
                                       "delivered", "",
                                       "Fixed in gt 0.9.4 — the retry loop was "
                                       "re-sending the notification instead of the "
                                       "escalation."))},
                     days=2),
                _first("mayor", ["design"],
                       {"title": "Escalations were mailed twice on every retry",
                        "status": "open", "priority": "1", "type": "bug"}, days=6),
            ],
            "decisions": _decisions([
                ("deacon/",
                 "Confirmed against the patrol log: 41 duplicate notifications, 0 "
                 "escalations delivered, over four days.",
                 {"days": 5}),
                # gc-43d part 4: closing is the most consequential decision a plan
                # gets, so it lands in this list beside every other one. Written by
                # close._record() rather than pasted in — the same bargain _decisions()
                # makes with the classifier, so the record and the reader cannot drift.
                (beads.ACTOR,
                 close._record("hq-33p", "delivered", "",
                               "Fixed in gt 0.9.4 — the retry loop was re-sending the "
                               "notification instead of the escalation.",
                               _ago(days=2), "127.0.0.1"),
                 {"days": 2}),
            ]),
        },
        "web_platform/wp-110": {
            "rig": "web_platform", "id": "wp-110", "commits": 402, "truncated": False,
            "error": None, "decisionsError": None,
            "versions": [
                _rev("web_platform/witness", {"desc": _prose_diff(
                    "Six button variants, four of them one-offs. Consolidate to two.",
                    "Six button variants, four of them one-offs. Consolidate to two:\n"
                    "primary and quiet. Migrate screen by screen rather than in one\n"
                    "sweep, so any regression is traceable to a single screen.")},
                    hours=9),
                _first("mayor", ["desc"],
                       {"title": "Design system: consolidate 6 button variants into 2",
                        "status": "open", "priority": "2", "type": "epic"}, days=8),
            ],
            "decisions": _decisions([
                ("web_platform/witness",
                 "DECIDED: screen by screen, not one sweep. A single sweep is one review "
                 "nobody can read and one bisect nobody can run. Nineteen children is "
                 "the cost and it is the right cost.",
                 {"days": 7}),
            ]),
        },
        "web_platform/wp-120": {
            "rig": "web_platform", "id": "wp-120", "commits": 402, "truncated": False,
            "error": None, "decisionsError": None,
            "versions": [
                _rev("web_platform/witness",
                     {"status": {"kind": "value", "was": "open", "now": "hooked"},
                      "assignee": {"kind": "value", "was": "",
                                   "now": "web_platform/polecats/Toast"}}, minutes=6),
                _rev("mayor", {"design": _prose_diff(
                    "Rotate the session cookie whenever the user's privileges change.\n"
                    "Do it in the privilege-change handler.",
                    "Rotate the session cookie whenever the user's privileges change.\n"
                    "Do it in the session layer, not in the privilege-change handler:\n"
                    "there are three call sites that change privileges and only one of\n"
                    "them goes through that handler.")}, hours=3),
                _first("mayor", ["design", "acceptance"],
                       {"title": "Rotate the session cookie on privilege change",
                        "status": "open", "priority": "1", "type": "bug"}, days=1),
            ],
            "decisions": _decisions([
                ("mayor",
                 "Rotating in the handler was the obvious place and it is wrong — two of "
                 "the three privilege paths bypass it. Chose the session layer instead.",
                 {"hours": 3}),
                # THE ANSWER CASE (gc-cgp), written by answers.render() rather than
                # pasted in, for the reason the review fixture below is: a change to the
                # record's format then shows up here as an answer that stops landing
                # under its question, instead of hiding behind a fixture that agrees with
                # the old version of it. It answers the FIRST of wp-120's two questions
                # and takes NEITHER option offered — the case gc-cgp is most explicit
                # about, since half the operator's best answers are a third thing — so
                # the second question is still open, still in the cross-plan list, and
                # the tab shows both states of one plan at once.
                (beads.ACTOR, answers.render([{
                    "field": "design",
                    "question": "Rotating mid-request invalidates the cookie the browser "
                                "is still holding. What should the old session id do "
                                "between the rotation and the next request?",
                    "options": [
                        "Reject it immediately — one request may fail, and it will be "
                        "retried",
                        "Accept it for a five second grace window",
                        "Accept it until the response is written, then reject",
                    ],
                    "choice": -1,
                    "recommended": "1 — this is a privilege change, and a grace window is "
                                   "exactly the window an attacker with the old cookie "
                                   "needs. A failed request is visible and recoverable; a "
                                   "five second hole is neither.",
                    "text": "None of those. Rotate on the RESPONSE, not mid-request: the "
                            "request that changed the privilege finishes on the old id "
                            "and the new one goes out in the Set-Cookie beside it. "
                            "Nothing fails and there is no window at all.",
                }], _ago(minutes=25), "127.0.0.1"), {"minutes": 25}),
                ("gastown-console",
                 "APPROVED FOR DISPATCH by 127.0.0.1 — approval 1 of wp-120 to "
                 "web_platform/polecats/Toast.\n"
                 "sha256 of everything pinned: 7f3c1a9e…\n"
                 "The plan as it stood on screen is recorded below this line.",
                 {"minutes": 7}),
            ]),
        },
        # Filed and untouched. The page has to say that in words rather than draw an
        # empty box — gc-tmj's fourth acceptance criterion.
        "web_platform/wp-122": {
            "rig": "web_platform", "id": "wp-122", "commits": 402, "truncated": False,
            "error": None, "decisionsError": None,
            "versions": [
                _first("mayor", ["design"],
                       {"title": "Checkout retry needs the new idempotency key",
                        "status": "blocked", "priority": "2", "type": "task"}, hours=4),
            ],
            "decisions": [],
        },
        # The versions came back; the comments did not. Half an answer, drawn as half an
        # answer — see refresh() for the same bargain one level up.
        "web_platform/wp-98": {
            "rig": "web_platform", "id": "wp-98", "commits": 402, "truncated": False,
            "error": None,
            "decisionsError": "bd: timed out after 20s",
            "versions": [
                _rev("web_platform/Nux",
                     {"status": {"kind": "value", "was": "in_progress", "now": "closed"},
                      "reason": history._field_diff("reason", "", "Merged in #479.")},
                     hours=3),
                _first("mayor", ["design"],
                       {"title": "Cache the pricing table per request",
                        "status": "open", "priority": "2", "type": "task"}, days=4),
            ],
            "decisions": [],
        },
        # gc-cmk's markdown plan, carrying gc-tmj's other real shape: a decision that is
        # not a correction of anybody, and a revision that REWORDED a sentence rather
        # than adding one — which is the case the word-level diff exists for, and the one
        # a fixture of pure additions would never exercise.
        "billing_api/ba-34": {
            "rig": "billing_api", "id": "ba-34", "commits": history.MAX_COMMITS,
            "truncated": True, "error": None, "decisionsError": None,
            "versions": [
                _rev("billing_api/witness", {"design": _prose_diff(
                    "## Backoff\n\nRetry on 5xx and on a timeout. Wait 1s, then 4s, then 16s,\n"
                    "and give up after the third try.\n\n"
                    "The retry queue is per endpoint.",
                    "## Backoff\n\nRetry on 5xx and on a timeout, but never on a 4xx. Wait 1s, "
                    "then 4s, then 16s,\nand give up after the fourth try.\n\n"
                    "The retry queue is per endpoint, and per customer within it.")},
                    hours=2),
                _first("mayor", ["design", "acceptance"],
                       {"title": "Retry webhook deliveries with exponential backoff",
                        "status": "open", "priority": "2", "type": "feature"}, days=3),
            ],
            "decisions": _decisions([
                ("billing_api/witness",
                 "Not retrying 4xx. A 400 from a customer's endpoint is their bug and "
                 "sixteen seconds of backoff will not fix it; retrying just multiplies "
                 "the noise in their log. Chose to fail fast and surface it instead.",
                 {"hours": 2}),
                # THE REVIEW CASE (gc-ljj), and it is written by review.render() rather
                # than pasted in — so a change to the record's format shows up here as a
                # review that no longer anchors, instead of hiding behind a fixture that
                # agrees with the old version of it. Three notes, and each one is a
                # different outcome the Plans tab has to draw:
                #   1  a passage that IS in ba-34's design, quoted exactly -> anchored,
                #      marked where it sits, with the note under its block.
                #   2  a passage against the acceptance criteria, one field over, which
                #      is what proves a note does not go looking for itself in the wrong
                #      field.
                #   3  a passage that is NOT in the plan any more -> STALE, drawn with
                #      the words it was written against and never re-anchored. That is
                #      the case gc-ljj is most explicit about, and it is unreachable in
                #      demo unless a fixture carries it.
                (beads.ACTOR, review.render([
                    {"field": "design",
                     "quote": "Deliveries retry on a fixed ladder rather than a jittered "
                              "exponential.",
                     "text": "Say what happens to a delivery already in flight when the "
                             "ladder is changed under it. Support will be asked this on "
                             "day one."},
                    {"field": "acceptance",
                     "quote": "its owner is mailed once",
                     "text": "Once ever, or once per parking? A customer with forty dead "
                             "endpoints reads those two very differently."},
                    {"field": "design",
                     "quote": "The queue drains oldest-first and never reorders.",
                     "text": "This is the sentence I disagreed with — it has since been "
                             "taken out of the plan, which is why the console shows this "
                             "note as stale rather than pinning it somewhere new."},
                ], _ago(minutes=40), "127.0.0.1"), {"minutes": 40}),
                # THE RESPONSE CASE (gc-v9x), written by respond.render() for the same
                # reason the review above it is written by review.render(). It is the row
                # that answers "what happened to my comments" — the console's own record
                # of who was sent to answer that review and why that role — and it sits
                # directly under it, a minute later, which is the order the two are
                # written in and the order they have to read in. The work order inside it
                # is the same text the mail carried, so what the demo shows is what a
                # responder would actually have been asked for: a revised plan, a
                # structured question rather than a guess, and no code.
                (beads.ACTOR, respond.render(
                    ba34_to[0], ba34_to[1], ba34_to[2],
                    {"notes": 3, "answers": 0, "open": 0}, _ago(minutes=39), "127.0.0.1",
                    1, "billing_api", "ba-34",
                    "Retry webhook deliveries with exponential backoff"), {"minutes": 39}),
            ]),
        },
        # THE TWO ENDS OF A JOURNEY (gc-ovv), and they are one fixture pair rather than
        # two beads that happen to be closed. Both went out as a merge request, so both
        # carry gt's own back-link comment — "MR created: <wisp>", written verbatim by
        # `gt done`, which is the ONLY durable evidence that a bead ever reached review
        # once the merge request itself has been compacted away. What separates them is
        # the `mq` fixture below: ba-33's request is still in billing_api's queue and
        # ba-29's is not. Same bead shape, same comment, opposite verdicts — which is
        # exactly the distinction `gt done` destroys by closing a bead at submission
        # time, and the only place it can be checked without a town.
        "billing_api/ba-33": {
            "rig": "billing_api", "id": "ba-33", "commits": 1204, "truncated": False,
            "error": None, "decisionsError": None,
            "versions": [
                _rev("billing_api/Nux",
                     {"status": {"kind": "value", "was": "in_progress", "now": "closed"}},
                     hours=2),
                _rev("billing_api/Nux",
                     {"status": {"kind": "value", "was": "hooked", "now": "in_progress"}},
                     hours=6),
                _rev("mayor", {"status": {"kind": "value", "was": "open", "now": "hooked"},
                               "assignee": {"kind": "value", "was": "",
                                            "now": "billing_api/Nux"}}, hours=8),
                _first("mayor", ["design", "acceptance"],
                       {"title": "Retire the v1 invoice renderer",
                        "status": "open", "priority": "2", "type": "task"}, days=1),
            ],
            "decisions": _decisions([
                ("mayor",
                 "Chose to delete it rather than deprecate it. A deprecation warning "
                 "nobody reads is a second renderer we still have to keep compiling, "
                 "and the only caller left is a test of the renderer itself.",
                 {"hours": 9}),
                ("billing_api/Nux", "MR created: ba-wisp-77c", {"hours": 2}),
            ]),
        },
        "billing_api/ba-29": {
            "rig": "billing_api", "id": "ba-29", "commits": 1204, "truncated": False,
            "error": None, "decisionsError": None,
            "versions": [
                _rev("billing_api/Toast",
                     {"status": {"kind": "value", "was": "in_progress", "now": "closed"},
                      "reason": history._field_diff("reason", "", "Merged in #477.")},
                     hours=7),
                _rev("mayor", {"status": {"kind": "value", "was": "open", "now": "hooked"},
                               "assignee": {"kind": "value", "was": "",
                                            "now": "billing_api/Toast"}}, days=1),
                _first("mayor", ["design", "acceptance"],
                       {"title": "Backfill missing customer tax ids",
                        "status": "open", "priority": "2", "type": "chore"}, days=3),
            ],
            "decisions": _decisions([
                ("billing_api/Toast", "MR created: ba-wisp-31a", {"hours": 8}),
            ]),
        },
        # Read against the cap. billing_api commits often enough that `bd history` ran
        # out of budget before it ran out of bead, so the oldest versions are simply not
        # in hand — which the page says, rather than drawing a plan that began here.
        "billing_api/ba-30": {
            "rig": "billing_api", "id": "ba-30",
            "commits": history.MAX_COMMITS, "truncated": True,
            "error": None, "decisionsError": None,
            "versions": [
                _rev("billing_api/witness", {"acceptance": _prose_diff(
                    "The three reported discrepancies reconcile to zero.",
                    "The three reported discrepancies reconcile to zero, and the "
                    "rounding rule is\nwritten down where the ledger can be checked "
                    "against it.")}, hours=1),
                _rev("mayor", {"desc": _prose_diff(
                    "Three separate reports of totals drifting by a cent, all of them "
                    "on refunds\nsplit across two payment methods.",
                    "Three separate reports of totals drifting by a cent, all of them "
                    "on refunds\nsplit across two payment methods. Treat the rounding "
                    "rule as the\ndeliverable, not each symptom.")}, hours=14),
            ],
            "decisions": _decisions([
                ("mayor",
                 "The rounding rule is the deliverable. We have closed two of these one "
                 "symptom at a time and both came back.",
                 {"hours": 14}),
            ]),
        },
    }}


def _questions(backlog_block, hist):
    """The `questions` read, seeded — every open question in every plan, and the answers
    already recorded against them (gc-cgp).

    DERIVED, NOT WRITTEN OUT, and by the read's own scanner: the sources come out of
    questions._bead() over the same prose the Plans tab draws, and the answers out of the
    `history` fixture beside it, which is where they live live. So a change to what counts
    as a question, or to the record's format, shows up here as a list that got shorter
    rather than as a fixture quietly disagreeing with the code — the same bargain
    _backlog_rig() makes with graph.build() and _decisions() makes with the classifier.

    It differs from the live shape in one way and it is the same way _history() does: live,
    only the first MAX_ASK beads are asked for their comments, so the rest carry
    `asked: false` and the page says their answers were not checked. There is no scheduler
    here and nothing to run out of budget, so every bead is asked. The unchecked state is
    reachable on a real town and is drawn from the same flag.
    """
    said = {}
    for k, entry in (hist.get("plans") or {}).items():
        rows = []
        for d in entry.get("decisions") or []:
            for a in d.get("answers") or []:
                rows.append({"question": a["question"], "chosen": a["chosen"],
                             "choice": a["choice"], "text": a["text"], "clipped": False,
                             "by": d["by"], "at": d["at"]})
        if rows:
            said[k] = rows
    table = prose(backlog_block)
    out = []
    for block in backlog_block["rigs"]:
        rig = block["rig"]
        rows = table.get(rig) or {}
        for bead in block["beads"]:
            if bead.get("status") == "closed":
                continue
            entry = questions._bead(bead, rows.get(bead["id"]))
            if not entry:
                continue
            entry["rig"] = rig
            entry["asked"] = True
            entry["answers"] = said.get(f"{rig}/{bead['id']}", [])
            out.append(entry)
    out.sort(key=lambda e: e["updated"], reverse=True)
    return {"beads": out, "waiting": False, "asked": len(out), "skipped": 0}


def _queue(status, backlog, parked=False):
    """The `queue` panel, built by running queued.py over a canned `gt scheduler
    status --json` — the same way _backlog_rig() draws its pictures with the real
    graph.build() rather than pasting in an SVG. The verdict, its wording and the
    blocker join are then the live code's, so the demo is where a change to any of them
    is checked, and a fixture cannot quietly claim a sentence the town would never say.

    The state it is canned into is the one this panel was built for (gc-cdt): every slot
    full, one of them held by a polecat in recovery rather than by a working agent, and
    five beads scheduled behind it. That is a town where nothing is in flight, nothing
    is wrong on any other panel, and the queue will not move — which used to be
    indistinguishable from a town that had finished its work.

    The blocked ids are the chain the backlog fixture already carries, so the queue and
    the Backlog tab's Blocked section name the same edges. wp-141 waits on wp-142 (in
    progress), wp-140 waits behind it, ba-31 waits on ba-40.

    `parked` is the other town this fixture can be — see fixtures(). The only thing it
    changes here is the flag gt itself would carry; every sentence, badge and refusal
    that follows from it is the live code's, which is the whole reason this fixture runs
    queued.state() instead of pasting in a payload."""
    raw = {
        "paused": parked,
        "queued_total": 5,
        "queued_ready": 2,
        "active_polecats": 2,
        "capacity": {"max": 3, "working": 2, "recovery_blocked": 1, "reusable_idle": 0,
                     "pending_mr": 0, "reservations": 0, "free": 0, "active_sessions": 2},
        "last_dispatch_at": _ago(minutes=26),
        "beads": [
            {"id": "wp-141", "title": "Point the shared Button at the new tokens",
             "status": "open", "target_rig": "web_platform", "blocked": True},
            {"id": "wp-140", "title": "Delete the four dead button variants",
             "status": "open", "target_rig": "web_platform", "blocked": True},
            {"id": "ba-31", "title": "Invoice totals drift by a cent on split refunds",
             "status": "open", "target_rig": "billing_api", "blocked": True},
            {"id": "ba-34", "title": "Retry webhook deliveries with exponential backoff",
             "status": "open", "target_rig": "billing_api", "blocked": False},
            {"id": "hq-48m", "title": "Adopting an existing repo skips provisioning",
             "status": "open", "target_rig": "town", "blocked": False},
        ],
    }
    data, _ = queued.state(lambda argv: (raw, None), status, backlog)
    return data


def _tracked(id_, title, status, assignee=""):
    """One entry of a convoy's `tracked` list, as `gt convoy list --json` carries it."""
    return {"id": id_, "title": title, "status": status, "assignee": assignee,
            "dependency_type": "tracks", "issue_type": "task"}


def fixtures(parked=False):
    """The whole demo town. `parked` is the SAME town with the operator's hand off it —
    the scheduler paused and the daemon stopped, which is what `gt scheduler pause` and
    `gt daemon stop` leave behind.

    IT EXISTS BECAUSE THE PARKED CASE WAS NEVER VIEWED (gc-5x4). Five separate defects
    shipped, every one of them overstating what was alive, and all five were visible on
    one screen the moment somebody looked at a town that had stopped. A demo that can
    only draw a healthy town can only ever be checked against a healthy town, so this is
    the acceptance test for that bead as much as it is a fixture: `--demo --parked` and
    the page has to say, in words and without colour, that nothing is running.

    Nothing else about the town moves. The rigs, the beads, the plans and the mail are
    the same fixtures — the point is that a change of two booleans changes what the page
    SAYS, and a fixture that also rewrote the town would make that impossible to see."""
    # mobile_app is parked: a healthy state that used to be indistinguishable from a
    # crash, so the demo has to contain one. Its agents are stopped and stay stopped.
    rigs_meta = [
        ("web_platform", "wp", 3, "operational"),
        ("billing_api", "ba", 1, "operational"),
        ("mobile_app", "ma", 0, "parked"),
    ]

    rig_blocks = []
    for name, prefix, polecats, rig_status in rigs_meta:
        up = rig_status == "operational"
        agents = [
            _agent("witness", f"{name}/witness", "witness", f"{prefix}-witness", running=up),
            _agent("refinery", f"{name}/refinery", "refinery", f"{prefix}-refinery",
                   running=up, work=bool(polecats)),
        ]
        for i in range(polecats):
            pc = ["Toast", "Slit", "Nux"][i]
            # A finished polecat reports state="done" with its process gone; keep one
            # in the fixture so --demo shows the Done group, not just working/idle.
            done = pc == "Nux"
            agents.append(_agent(pc, f"{name}/{pc}", "polecat", f"{prefix}-{pc.lower()}",
                                 running=not done, state="done" if done else "idle",
                                 work=not done, mail=1 if i == 0 else 0,
                                 subject="PR ready: session rotation fix" if i == 0 else None))
        if polecats:
            # billing_api's crew workspace exists but was never started — no session,
            # no pane, nothing wrong. It must not read like the parked rig or a crash.
            started = name == "web_platform"
            agents.append(_agent("joel", f"{name}/crew/joel", "crew",
                                 f"{prefix}-crew-joel", running=started))
        # `gt status --json` names the polecats and the crew as well as counting them —
        # verified against a live town. The names go under the fold on the Rigs card,
        # so a fixture that carried only the counts would leave that panel half empty.
        rig_blocks.append({
            "name": name,
            "polecats": [a["name"] for a in agents if a["role"] == "polecat"],
            "polecat_count": polecats,
            "crews": [a["name"] for a in agents if a["role"] == "crew"],
            "crew_count": 1 if polecats else 0, "has_witness": True, "has_refinery": True,
            "hooks": [{"agent": f"{name}/{a['name']}", "role": a["role"],
                       "has_work": a["has_work"]} for a in agents],
            "agents": agents,
        })

    status = {
        "name": "gt", "location": "~/gt",
        "overseer": {"name": "Demo Overseer", "email": "demo@example.com",
                     "username": "demo", "source": "git-config", "unread_mail": 2},
        # A stopped daemon carries no pid — which is exactly the change gc-5x4 is about:
        # the whole textual difference between running and stopped used to be a pid
        # disappearing, and a removal is the one change a reader never notices.
        "daemon": {"running": False} if parked else {"running": True, "pid": 4242},
        "dolt": {"running": True, "pid": 4243, "port": 3307, "data_dir": "~/gt/.dolt-data"},
        "tmux": {"socket": "gt-demo", "running": True, "pid": 4244, "session_count": 11},
        # The mayor and the deacon are the demo's whole argument: gt reports both as
        # state=idle with an empty hook, and their panes (below) say one is mid-turn
        # and the other stranded on an unsent answer. Do not "fix" these to working —
        # reading idle here while the tab reads Working is the point.
        "agents": [_agent("mayor", "mayor/", "coordinator", "hq-mayor", mail=2,
                          subject="Escalation: invoice totals drift on split refunds"),
                   _agent("deacon", "deacon/", "health-check", "hq-deacon")],
        "rigs": rig_blocks,
        "summary": {"rig_count": 3, "polecat_count": 4, "crew_count": 2, "witness_count": 3,
                    "refinery_count": 3, "active_hooks": 6},
    }

    if parked:
        # Nobody is up, and the SUMMARY DOES NOT MOVE — which is the point of doing it
        # here rather than by editing the counts. `polecat_count` still says 4 because
        # four polecats still exist as identities, with their sandboxes and their beads;
        # what has gone is the sessions. A card that reads "4 polecats" off that number
        # is reporting the registry as if it were the town (gc-5x4, defect 4), and this
        # fixture is where that is visible: the same 4, none of them running.
        for block in [status, *rig_blocks]:
            for agent in block.get("agents") or []:
                agent["running"] = False
        status["tmux"] = {"socket": "gt-demo", "running": False, "session_count": 0}

    # `gt rig list --json`'s own words, and the two agent fields in it are about
    # SESSIONS rather than about the rig — which is why a parked town reports them the
    # way a parked rig already does. Left saying "running" they would have contradicted
    # the agents drawn from `gt status` three rows further down the same card.
    rigs = [{"name": n, "beads_prefix": p, "status": st,
             "witness": "running" if st == "operational" and not parked else "stopped",
             "refinery": "running" if st == "operational" and not parked else "stopped",
             "polecats": c, "crew": 1 if c else 0}
            for n, p, c, st in rigs_meta]

    # The deacon's dog pack. `gt dog list --json` names no tmux session, so the front
    # end matches a dog to one by name — charlie is registered but has no session at
    # all, which is how a dog that was never started should read.
    dogs = [
        {"name": "alpha", "state": "working", "last_active": _ago(minutes=1),
         "worktrees": {"web_platform": "~/gt/deacon/dogs/alpha/web_platform"}},
        {"name": "bravo", "state": "idle", "last_active": _ago(hours=2),
         "worktrees": {"web_platform": "~/gt/deacon/dogs/bravo/web_platform"}},
        {"name": "charlie", "state": "idle", "last_active": _ago(days=1), "worktrees": {}},
    ]

    # Keyed by tmux session, exactly as panes.by_session() returns it. Every session
    # a demo agent claims appears here; a stopped agent has none. hq-boot claims none
    # of them — it is the unclaimed-session case, an agent no `gt` read lists at all.
    # ("unknown" — a session whose screen we could not read — has no fixture; it is a
    # failure mode, not a state of the town.)
    panes = {
        "hq-mayor": _pane("working", "✳ Deliberating… (4m 12s · ↓ 18.2k tokens)"),
        "hq-deacon": _pane("staged", "✻ Brewed for 5m 7s",
                           "run continuously until something needs me"),
        "hq-boot": _pane("idle", "✻ Sautéed for 23s"),
        "hq-dog-alpha": _pane("working", "✻ Reaping… (48s · ↓ 2.1k tokens)"),
        "hq-dog-bravo": _pane("idle", "✻ Simmered for 1m 4s"),
        "wp-witness": _pane("working", "✽ Julienning… (11m 6s · ↓ 31.1k tokens)"),
        "wp-refinery": _pane("idle", "✻ Cooked for 19s · 1 shell still running"),
        "wp-toast": _pane("working", "✻ Churning… (2m 38s · ↓ 9.4k tokens)"),
        # Assigned but not thinking: a bead on its hook and an empty prompt. Before
        # gc-vy3 this and wp-toast were the same row.
        "wp-slit": _pane("idle", "✻ Cooked for 6s"),
        # Attached — someone is sitting in this pane, so unsent text is as likely to
        # be a human mid-sentence as a stranding, and the row says so.
        "wp-crew-joel": _pane("staged", "✻ Sautéed for 12s", "take wp-111", attached=True),
        "ba-witness": _pane("idle", "✻ Brewed for 3s"),
        "ba-refinery": _pane("idle", "✻ Cooked for 41s"),
        "ba-toast": _pane("working", "✳ Percolating… (55s · ↓ 3.7k tokens)"),
    }

    # The `watch` read: one agent's whole screen, keyed by tmux session exactly as
    # panes.watched() returns it. Every session above gets one, because the terminal
    # affordance appears on every session the panes read knows about — a demo where
    # half the icons open an empty panel would read as a bug in the feature.
    transcripts = {
        "hq-mayor": [
            "● I'll work out which rig should take the split-refund bug.",
            "",
            "● Bash(gt rig list --json)",
            "  ⎿  3 rigs · billing_api operational, 1 polecat idle",
            "",
            "● billing_api owns the ledger code, so it goes there. Slinging ba-31.",
        ],
        "hq-deacon": [
            "● Patrol complete. 3 rigs checked, no stalled sessions.",
            "",
            "  Next patrol would normally start on its own, but you asked me to",
            "  confirm the cadence first.",
        ],
        "wp-toast": [
            "● Read(app/session.py)",
            "  ⎿  Read 214 lines",
            "",
            "● The cookie is reissued on login but not on privilege change — that is",
            "  the whole bug. Rotating in _elevate() covers both call sites.",
            "",
            "● Update(app/session.py)",
            "  ⎿  Updated with 6 additions and 1 removal",
            "",
            "● Bash(pytest tests/test_session.py -q)",
            "  ⎿  14 passed in 1.82s",
        ],
        "wp-witness": [
            "● Bash(gt mq list --json)",
            "  ⎿  2 MRs queued · wp-120 pre-verified, wp-118 needs gates",
            "",
            "● Verifying wp-118 before the refinery batches it.",
        ],
        "wp-crew-joel": [
            "● Anything else you want picked up this afternoon?",
        ],
    }
    generic = [
        "● Bash(gt hook)",
        "  ⎿  Nothing on the hook.",
        "",
        "● Standing by.",
    ]
    watch = {s: _screen(p, *transcripts.get(s, generic)) for s, p in panes.items()}

    ready = {
        "sources": [
            {"name": "town", "issues": [
                _issue("hq-e2u", "Patrol wisps invisible to hook reporting", 1, "bug", hours=1),
                _issue("hq-48m", "Adopting an existing repo skips provisioning", 2, "bug", hours=6),
            ]},
            {"name": "web_platform", "issues": [
                _issue("wp-110", "Design system: consolidate 6 button variants into 2", 2, "epic", hours=9),
                _issue("wp-101", "Session cookie is not rotated after privilege change", 1, "bug", hours=2),
                _issue("wp-111", "Replace hand-rolled date parsing with the shared helper", 3, "task", "wp-110", 20),
                _issue("wp-104", "Checkout flow loses cart on slow networks", 1, "bug", hours=4),
            ]},
            {"name": "billing_api", "issues": [
                _issue("ba-31", "Invoice totals drift by a cent on split refunds", 0, "bug", hours=1),
                _issue("ba-34", "Retry webhook deliveries with exponential backoff", 2, "feature", hours=12),
                _issue("ba-38", "Drop the legacy /v1 pricing endpoint", 3, "chore", hours=30),
            ]},
            {"name": "mobile_app", "issues": [
                _issue("ma-12", "Cold start regressed to 2.4s on mid-tier Android", 1, "bug", hours=5),
                _issue("ma-15", "Offline queue replays out of order", 2, "bug", hours=26),
            ]},
        ],
    }
    counts = {f"p{i}_count": 0 for i in range(5)}
    for s in ready["sources"]:
        for i in s["issues"]:
            counts[f"p{i['priority']}_count"] += 1
    ready["summary"] = {"total": sum(counts.values()),
                        "by_source": {s["name"]: len(s["issues"]) for s in ready["sources"]},
                        **counts}

    # The models panel, keyed by agent address exactly as models.by_agent() returns it.
    # Demo never opens a real transcript. Slit is deliberately left out: an agent the
    # server cannot map to a transcript with certainty shows no model at all, and the
    # demo is the only place a contributor sees that case.
    by_role = {"coordinator": "claude-opus-5", "health-check": "claude-haiku-4-5-20251001",
               "witness": "claude-opus-5", "refinery": "claude-sonnet-5",
               "polecat": "claude-opus-5"}
    models = {a["address"]: by_role[a["role"]]
              for a in [*status["agents"], *(a for r in rig_blocks for a in r["agents"])]
              if a["role"] in by_role}
    models.pop("web_platform/Slit", None)

    # The `backlog` read: the whole planned shape, per rig, as backlog.by_rig() returns
    # it. Four things in here are load-bearing and none of them are decoration:
    #
    #   wp-110 and ba-30 are epics with children, so the tree has something to expand
    #     and the child counts have something to count. wp-110 carries a clipped
    #     description (more:True) — the only place a contributor sees that case.
    #   wp-122 is blocked by wp-120, which is hooked, so the Blocked section has a
    #     genuine unmet blocker to name.
    #   wp-111 is blocked by wp-98, which is CLOSED — so it must NOT appear as blocked.
    #     A viewer that reads the edge without reading the blocker's status shows this
    #     one as stuck forever, which is the bug this fixture exists to catch.
    #   The in-flight statuses match the `flight` fixture below bead for bead, because
    #     the tab's In progress section is that read, not a second copy of it.
    wp_epic = (
        "Six button variants exist across the app, and two of them differ only in a\n"
        "border radius nobody chose deliberately. Every new screen picks one at random,\n"
        "so the difference is load-bearing in a handful of places and cosmetic in the\n"
        "rest — which is why this cannot be a find-and-replace.\n\n"
        "The work is to land two variants, primary and quiet, behind shared tokens, and\n"
        "then migrate call sites screen by screen rather than in one sweep, so any\n"
        "regression is always traceable to a single…")
    backlog = {"rigs": [
        _backlog_rig("town", [
            _bead("hq-51c", "Draft the cross-rig freeze plan for the release", "feature",
                  1, "in_progress", assignee="mayor/", plan=True, minutes=3),
            _bead("hq-e2u", "Patrol wisps invisible to hook reporting", "bug", 1, hours=1),
            _bead("hq-48m", "Adopting an existing repo skips provisioning", "bug", 2, hours=6),
            # A FINISHED plan. Most plans a town has ever written are this — see the
            # note in the Plans tab's section of app.js — so the fixture has to carry
            # enough of them for the default filter to visibly hold something back.
            # ...and FILED, by the console's own close form (gc-43d): the marker on
            # the first line is what takes it out of the reading list, where an
            # unfiled closure two days old would still be sitting.
            _bead("hq-33p", "Escalations were mailed twice on every retry", "bug", 1,
                  "closed", plan=True, reason=close.render(
                      "delivered", "",
                      "Fixed in gt 0.9.4 — the retry loop was re-sending the "
                      "notification instead of the escalation."), days=2),
        ], scaffolding=2),
        _backlog_rig("web_platform", [
            _bead("wp-110", "Design system: consolidate 6 button variants into 2", "epic",
                  2, desc=wp_epic, more=True, plan=True, hours=9),
            _bead("wp-120", "Rotate the session cookie on privilege change", "bug", 1,
                  "hooked", parent="wp-110", assignee="web_platform/polecats/Toast",
                  plan=True, minutes=6),
            _bead("wp-121", "Consolidate the button variants behind shared tokens", "task",
                  2, "hooked", parent="wp-110", assignee="web_platform/Slit", minutes=52),
            _bead("wp-122", "Checkout retry needs the new idempotency key", "task", 2,
                  "blocked", parent="wp-110", blocked_by=["wp-120"], plan=True,
                  hours=4),
            _bead("wp-111", "Replace hand-rolled date parsing with the shared helper",
                  "task", 3, parent="wp-110", blocked_by=["wp-98"], hours=20),
            # A chain of three under one epic: wp-141 cannot start until wp-142 does,
            # and wp-140 waits on both. This is the shape the map exists for — in the
            # lists it is three rows in three places that each name one id.
            _bead("wp-142", "Land the primary and quiet tokens in the theme file", "task",
                  1, "in_progress", parent="wp-110", assignee="web_platform/Toast",
                  minutes=18),
            _bead("wp-141", "Point the shared Button at the new tokens", "task", 1,
                  parent="wp-110", blocked_by=["wp-142"], hours=7),
            _bead("wp-140", "Delete the four dead button variants", "task", 2,
                  parent="wp-110", blocked_by=["wp-141"], hours=8),
            # The expensive surprise: a dependency that leaves the epic. wp-104 is a
            # top-level bug, so this edge crosses two plans and draws as a crossing.
            _bead("wp-143", "Restyle the checkout call to action", "task", 2,
                  parent="wp-110", blocked_by=["wp-104"], hours=11),
            # And the crowded case — the one a five-child fixture never tests. Nineteen
            # children under one epic is what a screen-by-screen migration actually
            # looks like, and what the biggest epic in this town holds.
            *[_bead(f"wp-{150 + i}", f"Migrate {screen} to the shared button tokens",
                    "task", 3, status, parent="wp-110",
                    reason=f"Merged in #48{i}." if status == "closed" else "",
                    hours=12 + i * 3)
              for i, (screen, status) in enumerate([
                  ("the settings screens", "closed"), ("the onboarding flow", "closed"),
                  ("the profile editor", "closed"), ("search", "open"),
                  ("the admin console", "open"), ("billing", "open"),
                  ("the empty states", "open"), ("the mobile nav", "open"),
                  ("the marketing pages", "open"), ("the help centre", "open")])],
            _bead("wp-101", "Session cookie is not rotated after privilege change", "bug",
                  1, hours=2),
            _bead("wp-104", "Checkout flow loses cart on slow networks", "bug", 1, hours=4),
            _bead("wp-98", "Cache the pricing table per request", "task", 2, "closed",
                  parent="wp-110", plan=True, reason="Merged in #479.", hours=3),
            _bead("wp-90", "Drop the second copy of the date formatter", "chore", 3,
                  "closed", reason="Closed without a change: the second copy is the one\n"
                  "every screen imports, and the 'original' has no call sites left.\n"
                  "Deleting the original instead — filed as wp-111.", days=3),
        ], scaffolding=1),
        _backlog_rig("billing_api", [
            # THE RESEARCH CASE (gc-ovv). The `research` label is one of the two ways
            # mol-idea-to-plan says research gets asked for, and it is the only trace
            # that it was — the step is told to write its findings into the plan itself,
            # so a finished pass leaves nothing to read. This bead is what makes the
            # journey strip's "asked for, and nothing records the answer" reachable
            # without a town, and it is a plausible ask: rounding rules for split money
            # are a solved problem with a name, which is exactly what that step is for.
            _bead("ba-30", "Ledger correctness for split refunds", "epic", 1,
                  desc="Three separate reports of totals drifting by a cent, all of them "
                  "on refunds split across two payment methods. Treat the rounding rule "
                  "as the deliverable, not each symptom.", plan=True,
                  labels=["research"], hours=1),
            _bead("ba-40", "Reconcile split-refund rounding against the ledger", "bug", 0,
                  "in_progress", parent="ba-30", assignee="billing_api/Toast", minutes=22),
            _bead("ba-31", "Invoice totals drift by a cent on split refunds", "bug", 0,
                  parent="ba-30", blocked_by=["ba-40"], hours=1),
            # Slung to a polecat that is no longer there — no session, no pane, no row in
            # any `gt` read, and the bead still names it. This is what a sling that died
            # leaves behind, and it is the third of the three shapes gc-sa1's cross-
            # reference has to tell apart: being worked, on a hook with a quiet agent,
            # and held by nobody at all. It stays in the hooked column and says so.
            _bead("ba-36", "Split the settlement report by payment method", "task", 2,
                  "hooked", parent="ba-30", assignee="billing_api/polecats/Rictus",
                  hours=3),
            # THE MARKDOWN CASE (gc-cmk) — see the note in prose(). It carries the plan
            # the renderer is checked against, including the two things it must refuse.
            _bead("ba-34", "Retry webhook deliveries with exponential backoff", "feature",
                  2, plan=True, hours=12),
            _bead("ba-38", "Drop the legacy /v1 pricing endpoint", "chore", 3, hours=30),
            # THE IN-REVIEW CASE (gc-ovv), and the reason the `mq` read exists at all:
            # `gt done` CLOSES a bead when the work is submitted, so this one is closed
            # and its merge request is still sitting in billing_api's queue below. A
            # strip that read closed_at as "merged" would tell the operator this landed.
            _bead("ba-33", "Retire the v1 invoice renderer", "task", 2, "closed",
                  parent="ba-30", assignee="billing_api/Nux", plan=True,
                  reason="Closed", hours=2),
            # ...and the other side of the same coin: closed, went out as a merge
            # request, and that request is no longer in the queue. This is the only
            # shape that reads as MERGED, and the two beads have to sit side by side or
            # the difference between them is untestable.
            _bead("ba-29", "Backfill missing customer tax ids", "chore", 2, "closed",
                  parent="ba-30", assignee="billing_api/Toast", plan=True,
                  reason="Merged in #477.", hours=7),
        ]),
        # A parked rig still has a backlog, and a ceremony is exactly when somebody
        # wants to look at it.
        _backlog_rig("mobile_app", [
            # THE DIAGRAM CASE (gc-8v0) — see the note in prose(). Its design carries
            # every diagram kind the renderer is asked to draw, plus one that does not
            # parse, so the mermaid path is checkable with no town attached.
            _bead("ma-12", "Cold start regressed to 2.4s on mid-tier Android", "bug", 1,
                  plan=True, hours=5),
            _bead("ma-15", "Offline queue replays out of order", "bug", 2,
                  blocked_by=["ma-12"], hours=26),
            # Marked blocked by hand, with no edge to say by what. A common shape and
            # the one a viewer that only reads edges misses entirely.
            _bead("ma-18", "Push tokens are not re-registered after a restore", "bug", 2,
                  "blocked", hours=30),
            # FILED AS SUPERSEDED (gc-43d), which is the one standing that has two
            # ends: this plan points at ma-12 and ma-12's document points back, so a
            # plan that was folded into another is findable from the one that ate it.
            _bead("ma-9", "Fix crash on empty push payload", "bug", 1, "closed",
                  plan=True, reason=close.render(
                      "superseded", "ma-12",
                      "The crash and the cold start are the same startup path — the "
                      "payload guard belongs in the same rewrite. ma-12 carries both."),
                  days=1),
            # THE CASE gc-43d WAS FILED FOR, and the one the acceptance names: a
            # DIAGNOSIS bead whose deliverable was the analysis. The agent did exactly
            # what it was told, wrote the findings into the plan and closed the bead
            # because its work was finished — and nobody filed the closure, because it
            # was closed from a terminal like almost every bead in any town. Closed
            # fourteen hours ago and unfiled, so the Plans tab keeps it in the reading
            # list on the recency default and says out loud that nobody filed it.
            # Change `hours` to anything past PLAN_FRESH and it must drop into history,
            # which is the other half of the same default.
            _bead("ma-7", "Combat feel: why hits do not land", "bug", 1, "closed",
                  plan=True, reason="Investigation complete. The ranked shortlist is in "
                  "the plan — nothing is built until one is picked.", hours=14),
            # Closed with no reason recorded — most beads are. It has nothing under the
            # fold, so it must draw as a row rather than as a button onto an empty box.
            _bead("ma-4", "Bump the crash reporter past the 3.x deprecations", "chore", 3,
                  "closed", days=4),
        ]),
    ]}

    # The `latest` read — one row per rig, and the demo has to contain all three states
    # this panel exists to tell apart, because they look nothing alike and only one of
    # them is the happy path. web_platform is mid-build, which is the state somebody sits
    # and watches; billing_api's last run failed, with the end of the log carrying the
    # reason, because reading a build failure without a terminal is half of what this is
    # for; mobile_app declares nothing at all, which is the state EVERY rig is in until
    # somebody writes the file, and is drawn as an invitation rather than as a fault.
    # `local` is overwritten at seed time by where the server is actually bound — see
    # server.py; nothing else in these fixtures is allowed to know that.
    latest = {"local": True, "rigs": [
        {"rig": "billing_api", "declared": True, "ready": True,
         "label": "Build and run the latest",
         "note": "", "checkout": "mayor/rig", "source": "run-latest.json",
         "remote": "origin", "branch": "main",
         "stepNames": ["build", "launch"], "error": None,
         "run": {"rig": "billing_api", "state": "failed", "pid": 44121,
                 "started": _epoch(2400), "finished": _epoch(2280), "step": "build",
                 "label": "Build and run the latest", "checkout": "mayor/rig",
                 "branch": "main", "from": "9c1f0aa", "to": "3ad77e1", "pulled": 6,
                 "commits": ["3ad77e1 Reconcile split-refund rounding",
                             "8bb0c42 Retire the v1 invoice renderer",
                             "1f9e5d0 Backfill missing customer tax ids"],
                 "dirty": [" M .beads/issues.jsonl"],
                 "steps": [{"name": "build", "state": "failed", "seconds": 117,
                            "code": 1, "detail": "exited 1"}],
                 "error": "build failed — exited 1. The log below is the end of what it "
                          "printed."},
         "tail": "=== build: ./verify.sh build\n"
                 "  compiling 412 files…\n"
                 "  ledger/settle.go:88:12: undefined: RoundHalfEven\n"
                 "FAIL  build     1 error\n"
                 "=== build FAILED (exited 1) after 117s"},
        {"rig": "mobile_app", "declared": False, "ready": False, "label": "Run the latest",
         "note": "", "error": None, "run": None, "tail": ""},
        {"rig": "web_platform", "declared": True, "ready": True,
         "label": "Build and play the latest",
         "note": "", "checkout": ".", "source": "mayor/rig/run-latest.json",
         "remote": "origin", "branch": "main",
         "stepNames": ["build", "launch"], "error": None,
         "run": {"rig": "web_platform", "state": "running", "pid": 44907,
                 "started": _epoch(96), "finished": None, "step": "build",
                 "label": "Build and play the latest", "checkout": "mayor/rig",
                 "branch": "main", "from": "5e2c118", "to": "b704f93", "pulled": 4,
                 "commits": ["b704f93 Rotate the session cookie on privilege change",
                             "77a1d3e Land the primary and quiet tokens in the theme file",
                             "0cc9b21 Consolidate the button variants",
                             "aa4f107 Cache the pricing table per connection"],
                 "dirty": [], "steps": [{"name": "build", "state": "running"}],
                 "error": None},
         "tail": "=== web_platform: Build and play the latest\n"
                 "$ git merge --ff-only origin/main\n"
                 "Updating 5e2c118..b704f93\n"
                 "Fast-forward\n"
                 "\n=== build: ./verify.sh build\n"
                 "  compiling 412 files…"},
    ]}

    return {
        "status": status,
        "rigs": rigs,
        # One row per rig: what "the latest, running" means there, and what the current
        # or last run of it did. See latest.py.
        "latest": latest,
        "ready": ready,
        "dogs": dogs,
        "models": models,
        # A parked town has no screens to read: tmux is stopped, so there is no pane
        # for anybody and no terminal to watch. Emptied rather than frozen, because an
        # empty pane read is what the console would actually get — and `agentCtx()`'s
        # `live:false` path, which exists so that a missing pane read never becomes a
        # claim that the whole town has stopped, is only reachable with it.
        "panes": {} if parked else panes,
        "watch": {} if parked else watch,
        "backlog": backlog,
        # How each plan got to be what it says, and what was decided on the way. Keyed
        # "<rig>/<id>" exactly as history.key() spells it. See _history() for what this
        # fixture is and is not the same shape as, live.
        "history": _history(status),
        # Every open question in every plan, and which have been answered (gc-cgp).
        # Derived from the two fixtures above rather than written out — see _questions().
        "questions": _questions(backlog, _history(status)),
        # Which beads are in each rig's merge queue right now — the read that draws no
        # panel of its own and answers exactly one question for the journey strip: is
        # this closed bead in review, or did it merge. See mq.py, and the pair of
        # billing_api fixtures in _history() that this is the other half of.
        #
        # All three rig states are here because they are three different answers and
        # only one of them is "no". billing_api is holding ba-33's request, so that
        # bead reads as IN REVIEW while ba-29 beside it — same shape, same back-link
        # comment, no request in the queue — reads as MERGED. web_platform's queue is
        # empty, which is the ordinary state of a town that is keeping up. mobile_app
        # is parked, so its refinery is not running and its queue cannot be READ at
        # all — and that is deliberately not the same as an empty one: a queue nobody
        # could read must never promote a closed bead to merged, and the strip has to
        # say "not known" instead.
        "mq": {"rigs": {
            "web_platform": {"mrs": {}, "error": None},
            "billing_api": {"mrs": {"ba-33": {
                "id": "ba-wisp-77c", "at": _ago(hours=2), "status": "open",
                "branch": "polecat/Nux/ba-33", "target": "main", "worker": "Nux"}},
                "error": None},
            "mobile_app": {"mrs": {},
                           "error": "no refinery is running for mobile_app"},
        }},
        # Built last of the panels because it reads two of the others — see _queue().
        "queue": _queue(status, backlog, parked),
        # Every list below arrives deliberately out of order — the console sorts each one
        # newest-first itself (gc-feh), and a pre-sorted fixture would hide a regression.
        # `gt mail inbox --json`, real shape — verified against a live town, and richer
        # than this fixture used to admit. The body is the message and it is multi-line;
        # the routing (to, thread_id, reply_to) and the delivery receipt (state, who
        # acked it, when) all arrive on every row. gt dates these with `timestamp`, not
        # `created_at`. One message deliberately has no body at all — mail a wisp raised
        # often carries only a subject — so the detail panel's "no message to show" path
        # is exercised rather than only its happy one.
        "mail": [
            _mail("m-9c1", "deacon/", "Nightly patrol clean across 3 rigs", hours=8,
                  read=True, thread="thread-4b21c0", body=(
                      "Patrol complete. 3 rigs, 11 sessions, no stalls.\n\n"
                      "  web_platform   ok   5 sessions\n"
                      "  billing_api    ok   3 sessions\n"
                      "  mobile_app     parked (expected)\n\n"
                      "Next patrol in 6h.")),
            _mail("m-9e7", "billing_api/refinery", "Merge queue drained — 3 landed",
                  minutes=41, thread="thread-8f0d91", reply_to="m-9b3", type="reply",
                  body=("Queue is empty. Landed ba-29, ba-30 and wp-98 in that order; "
                        "ba-31 held back, it wants the escalation answered first.")),
            _mail("m-9f2", "web_platform/Toast", "PR ready: session rotation fix",
                  minutes=6, type="task", priority="high", thread="thread-8f0d91", body=(
                      "PR #482 is up and green.\n\n"
                      "WHAT CHANGED. The session cookie is now rotated on every "
                      "privilege change rather than only at login, which closes the "
                      "window where an escalated session kept its pre-escalation id.\n\n"
                      "WHAT I COULD NOT TEST. The SSO path — the staging IdP has been "
                      "down since yesterday. Everything else is covered.\n\n"
                      "Needs a review before it can go in the queue.")),
            _mail("m-9g8", "hq/wisp-2ka", "Wisp raised: stale hook on mobile_app/Nux",
                  minutes=18, wisp=True, thread="hq-wisp-2ka"),
        ],
        "escalations": [
            {"id": "ba-31", "title": "[HIGH] Invoice totals drift on split refunds — needs a human call",
             "created_at": _ago(hours=1)},
        ],
        "trail": [
            {"title": "slung ma-12 to Nux", "agent": "mayor/", "rig": "mobile_app", "at": _ago(minutes=35)},
            {"title": "restarted a stalled session", "agent": "web_platform/witness",
             "rig": "web_platform", "at": _ago(hours=2)},
            {"title": "opened PR #482 — rotate session cookie on privilege change",
             "agent": "web_platform/Toast", "rig": "web_platform", "at": _ago(minutes=4)},
            {"title": "merged #479 into main", "agent": "billing_api/refinery",
             "rig": "billing_api", "at": _ago(minutes=22)},
        ],
        # `gt changelog --json` carries `close_reason` on every row, and in a real town
        # those run from three words to three paragraphs — which is why the card clips
        # one to a line and puts the whole of it under the fold. Both lengths are here,
        # and so is a closure that gave no reason at all.
        "changelog": [
            {"id": "ma-9", "title": "Fix crash on empty push payload", "type": "bug",
             "rig": "mobile_app", "closed_at": _ago(days=1), "close_reason": "Merged in #471"},
            {"id": "wp-98", "title": "Cache the pricing table per request", "type": "task",
             "rig": "web_platform", "closed_at": _ago(hours=3), "close_reason": (
                 "Merged in #479, but not the way the bead described.\n\n"
                 "The per-request cache turned out to be the wrong layer — two requests "
                 "in the same checkout still paid for the lookup twice. It is cached per "
                 "connection instead, invalidated on the pricing table's own version "
                 "column, which is what the ledger already keys on.\n\n"
                 "FOLLOW-UP FILED: wp-131, the same treatment for the tax table.")},
            {"id": "ba-29", "title": "Backfill missing customer tax ids", "type": "chore",
             "rig": "billing_api", "closed_at": _ago(hours=7), "close_reason": "Merged in #477"},
            {"id": "ba-27", "title": "Retire the v1 invoice renderer", "type": "task",
             "rig": "billing_api", "closed_at": _ago(days=2)},
        ],
        # `gt convoy list --json`, real shape: a convoy carries its own progress and
        # the beads it tracks, each with the agent holding it. The tracked ids are the
        # in-flight ones above on purpose — expanding a convoy must land on the same
        # beads the In flight list is showing, or the tab is two widgets, not one view.
        "convoys": [
            {"id": "hq-cv-8kq", "title": "Work: checkout hardening", "status": "open",
             "created_at": _ago(days=1), "completed": 1, "total": 3,
             "tracked": [
                 _tracked("wp-120", "Rotate the session cookie on privilege change",
                          "hooked", "web_platform/polecats/Toast"),
                 _tracked("wp-122", "Checkout retry needs the new idempotency key", "blocked"),
                 _tracked("wp-98", "Cache the pricing table per request", "closed"),
             ]},
            {"id": "hq-cv-2rd", "title": "Work: split-refund rounding", "status": "open",
             "created_at": _ago(hours=5), "completed": 0, "total": 1,
             "tracked": [_tracked("ba-40", "Reconcile split-refund rounding against the ledger",
                                  "in_progress", "billing_api/Toast")]},
        ],
        # The `flight` read: not open, not closed — see flight.py. Two things the demo
        # has to contain, because both are load-bearing and neither is obvious:
        # wp-120's assignee is spelled web_platform/polecats/Toast while the agent's
        # own address is web_platform/Toast, which is the real spelling mismatch
        # addrKeys() exists to bridge; and wp-121 sits with Slit, whose pane is idle —
        # a bead on a hook is not the same as a turn in flight, and the row says both.
        "flight": [
            _flight("wp-120", "Rotate the session cookie on privilege change", 1,
                    "hooked", "web_platform/polecats/Toast", "web_platform", "bug", minutes=6),
            _flight("wp-121", "Consolidate the button variants behind shared tokens", 2,
                    "hooked", "web_platform/Slit", "web_platform", minutes=52),
            _flight("ba-40", "Reconcile split-refund rounding against the ledger", 0,
                    "in_progress", "billing_api/Toast", "billing_api", "bug", minutes=22),
            _flight("hq-51c", "Draft the cross-rig freeze plan for the release", 1,
                    "in_progress", "mayor/", "town", minutes=3),
            _flight("wp-122", "Checkout retry needs the new idempotency key", 2,
                    "blocked", "", "web_platform", hours=4),
            # Assigned to an agent no read carries — see the backlog fixture. Both reads
            # carry it because both draw it, and they must agree bead for bead.
            _flight("ba-36", "Split the settlement report by payment method", 2,
                    "hooked", "billing_api/polecats/Rictus", "billing_api", hours=3),
            # The head of the three-deep chain in the backlog fixture. It is here as
            # well as there because the two reads must agree bead for bead — see above.
            _flight("wp-142", "Land the primary and quiet tokens in the theme file", 1,
                    "in_progress", "web_platform/Toast", "web_platform", minutes=18),
        ],
    }
