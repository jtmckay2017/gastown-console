# The console's design language

**Status: research (gc-lpb). Nothing here has been built. This document is a LOOKUP —
an agent adding a surface reads it INSTEAD of exercising taste.**

Taste does not compose across nine polecats. Every bead so far added a surface, each
agent made a locally sensible call, and nobody held a picture of the whole; the visible
result is in §1.4. That is not a skill gap, it is a missing lookup. This is the lookup.

It blocks the Preact pilot (gc-4bf) because the pilot rebuilds the Plans tab, and
rebuilding toward an unknown target means rebuilding twice.

---

## 0. How to read this

### 0.1 Provenance marks

The value of this document is in what it OBSERVED, not in what it asserts. Every rule
carries one of four marks, and a rule with no mark is a bug in this document:

| Mark | Means | What to do if you disagree |
|---|---|---|
| **[css]** | Transcribed from a decision `static/app.css` already made and explained, with the line. | Argue with the CSS comment, not with this file. |
| **[measured]** | Measured in this repo on 2026-08-09 at `bb485f1`, against `python3 server.py --demo`. The method is in §6.4 and reproducible. | Re-measure. |
| **[outside]** | Observed on a surface outside this project, cited with a link in §5.2. | Read the source. |
| **[proposed]** | No source. It is this document's own invention, filling a hole. | These are the ones to challenge — they are collected in §7. |

Most of this file is **[css]**. Much of the design language was already decided
correctly, in comments, and never written down in one place. This is closer to
transcription than to invention.

### 0.2 Precedence

**`app.css` wins.** If a rule here contradicts a decision the CSS already made and
explained, the CSS is right and this file is stale — amend this file. A document that
contradicts a decision app.css already argued through is a document that will be ignored.

### 0.3 What this does not cover

Colour theory, iconography, motion design, and anything about *what* a panel says. This
is about SHAPE: which container a thing goes in, how tight it is, which token it uses,
and where it is read.

---

## 1. Layout vocabulary

### 1.1 The structure, drawn once

Every claim in the rest of this document is a statement about a part named here. A fact
with no place in this diagram means the diagram is short a part — extend it first, then
place the fact.

```mermaid
flowchart TD
  subgraph SHELL["SHELL — always on screen, one per page"]
    TOP["TOPBAR · sticky top:0 z:30 · identity + services + 3 global controls"]
    TABS["TAB STRIP · sticky top:55 z:25 · 8 tabs, one is active"]
    BAR["STATUS BAR · sticky bottom · data age + what this console may write"]
  end

  SHELL --> VIEW

  subgraph VIEW["VIEW — one per tab, only the active one is in flow"]
    TOOL["TOOLBAR · search + chip groups + at most one primary button"]
    COLS["COLUMN LAYOUT · 1 or 2 columns"]
  end

  COLS --> INDEXCOL & CONTENTCOL

  subgraph INDEXCOL["INDEX COLUMN — how the reader CHOOSES"]
    RAIL["RAIL · sticky, own scroll, 320px · .plans-index"]
    BOARD["BOARD · sideways scroll, lanes of cards · .board"]
    SECT["SECTIONS · heading + stack of rows · .section"]
    GRID["CARD GRID · 3 → 2 → 1 columns · .grid"]
  end

  subgraph CONTENTCOL["CONTENT COLUMN — what the reader READS"]
    DOC["DOCUMENT · page-scrolled, 74ch measure · #plans-doc"]
    PANE["PANE · sticky, own scroll, 390px · .board-pane"]
  end

  SECT --> UNITS
  GRID --> CARD
  RAIL --> UNITS
  BOARD --> BCARD

  subgraph UNITS["UNITS — the repeating things"]
    ROW["ROW · one record, one line of payload · .row"]
    EXPROW["EXPANDING ROW · row + detail under a fold · .exp"]
    CARD["CARD · titled box of one subject · .card"]
    BCARD["BOARD CARD · one bead in a column · .bcard"]
    QCARD["DECISION CARD · one question to answer · .q-card"]
    FIG["FIGURE · a drawing + its readout · .fig"]
    FORM["FORM · the only things that write · .form-body"]
  end

  UNITS --> ATOMS

  subgraph ATOMS["ATOMS — never containers"]
    A1["chip · a filter, on/off"]
    A2["badge · a fact about the row it sits in"]
    A3["pill · a count on a tab"]
    A4["dot · a state, always beside the same word"]
    A5["stat · a number with its noun"]
    A6["bar · a proportion"]
    A7["prose-box · borrowed text, scrolls, tabbable"]
    A8["note · what just happened, never auto-dismissed"]
  end
```

Three properties of that diagram are load-bearing and are stated here once:

1. **A VIEW has at most two columns**, and they are the INDEX COLUMN and the CONTENT
   COLUMN. There is no third. **[css]** — `.plans-layout` (`app.css:1019`) and
   `.board-layout` (`app.css:690`) are the only two-column layouts in the file.
2. **UNITS nest inside INDEX or CONTENT, never inside each other**, with one declared
   exception: an EXPANDING ROW contains a detail region, which may contain ATOMS and a
   `.prose-box`. **[css]** `app.css:292–305`.
3. **ATOMS never contain anything.** A badge with a row inside it is a category error.

### 1.2 The eleven parts, and the rule for each

Read this table as: *the smallest part whose rule fits is the correct one.* Reaching for
a bigger part than the content needs is how a page grows a rail it did not need.

| Part | Use it when | Never use it for | Source |
|---|---|---|---|
| **VIEW** | A whole tab. One subject, one question the tab answers. | Two subjects sharing a scroll. | **[css]** `app.css:152` |
| **TOOLBAR** | Narrowing what the view below shows: search, chip groups, at most one primary action. | Anything that writes. | **[css]** `index.html:101,152,188,253` |
| **SECTION** | A named run of rows inside a view, with a count in its heading. | A single row. Use the row. | **[css]** `app.css:554–558` |
| **CARD GRID** | Three-to-six independent panels of comparable weight on one tab. | Two panels of unequal weight — that is a section and a card. | **[css]** `app.css:167–172` |
| **CARD** | One bounded subject with a heading and a count: a panel. | A document. A card that scrolls past `420px` is a document in the wrong box. | **[css]** `app.css:174–185` |
| **RAIL** | Indexing content that is beside it, when the reader will pick repeatedly and the content is long. | Content. See §2. | **[css]** `app.css:1023–1028` |
| **PANE** | The detail of whichever unit the reader just picked, held beside the picking surface. | The primary reading surface. A 390px column is not a container for 3,000 characters — that is gc-e71, and it is why the Plans tab exists. | **[css]** `app.css:792–803`, `index.html:172–186` |
| **DOCUMENT** | Prose somebody else wrote, read at length, at the measure. Page-scrolled, never its own scroll. | Records. A document of rows is a section. | **[css]** `app.css:1006–1018` |
| **ROW** | One record, scannable in one line, in a list of its peers. | A record that needs a paragraph — that is an EXPANDING ROW or a CARD. | **[css]** `app.css:193–210` |
| **EXPANDING ROW** | A row whose recovery path is its own detail: the row is the button, the whole value is under the fold. | A row with nothing under the fold — draw it flat (`.is-flat`). | **[css]** `app.css:231–252` |
| **FIGURE** | A drawing plus the readout that makes it legible without a mouse. | A picture with no text path. | **[css]** `app.css:473–506` |

### 1.3 The two-column rule: rail and pane are ROLES, not sides

This is the part of the vocabulary most easily got wrong, because the two existing
two-column views put their columns on opposite sides:

| View | Left column | Right column | Which is the index |
|---|---|---|---|
| Board | the board of cards (`.board-main`) | the planning pane, 390px (`.board-pane`) | **left** |
| Plans | the rail, 320px (`.plans-index`) | the document (`.plans-main`) | **left** |

So the rule is not about sides. **[css]** `app.css:690–691, 1019–1022`:

> **The INDEX is whatever the reader picks from. The CONTENT is whatever they picked.
> The index is the narrower, fixed, self-scrolling column when it is a rail; the content
> is the column that grows.**

And the rule that follows when the two columns cannot both fit — this is already decided
and must be preserved by anything that rebuilds either view. **[css]** `app.css:1497–1510`:

> **Below 1080px the columns collapse to one, and the INDEX comes first.** On the Board
> the pane stacks *under* the board; on Plans the rail goes *on top* of the document. In
> both cases the reader meets the thing they choose with before the thing they chose.
> A sticky panel taller than the viewport traps scroll, so both drop `position: sticky`
> at the same breakpoint.

### 1.4 Diagnosing "Waiting on you" from §1 alone

"Waiting on you" (`qWaitingHtml()`, `app.js:7290`; `.q-waiting`, `app.css:1883`) is the
cross-plan list of every unanswered question in town. It is drawn at the top of the
Plans RAIL. It is a reasonable idea added to a page nobody owned, and it has four
distinct defects. Each one is a rule that already existed in the CSS and had never been
written down anywhere an author would read it.

All figures below are **[measured]**: headless Chrome, `--demo` fixtures, Plans tab, the
window widths given.

**Defect 1 — it is CONTENT drawn in an INDEX.** The row's title is the whole question,
wrapping (`.title wrap`, `app.js:7317`), while the same question is drawn again as a
DECISION CARD in the DOCUMENT beside it. At 1440px, with `wp-120` open: 8 rows in the
rail, 3 cards in the document, **2 of them the same question at full text twice on one
screen**. Rule broken: §1.3 and §2.

**Defect 2 — the index has eaten its own list.** The rail's job is choosing a plan. With
8 questions in it, the rail's `scrollHeight` is **5,183px against a `clientHeight` of
1,074px**, and the first plan row sits at y=1,495 — **420px below the bottom of the
rail**. Not one plan is visible in the index of plans. Rule broken: §1.2, RAIL.

**Defect 3 — the row overflows the rail and clips a badge with no recovery path.** The
row is a `<button>` that sets neither `width: 100%` nor `min-width: 0`, so it sizes to
`max-content`: **466.9px inside a 320px rail** at 1440px, and **464.9px inside a 366px
rail** at 390px. The overflow is clipped by the rail's own `overflow-y: auto`, so the
`2 options` / `open text` badge — the only thing that says whether a decision has choices
— is cut in half and reachable by nothing. Rule broken: constraint 3 (`CLAUDE.md`), and
§3.6 here. Every other row-shaped control in this console sets `width: 100%`:
`app.css:241, 738, 1041, 1795`.

**Defect 4 — it is centred, because nobody said "left", and it is grey, because nobody
said "none".** A `<button>` defaults to `text-align: center` and to the UA `buttonface`
background. Six row-shaped controls in this file set `text-align: left` explicitly
(`app.css:241, 717, 738, 820, 1041, 1795`); `.q-wait-row` sets neither that nor a
background. Measured computed values on the row: `text-align: center`,
`background-color: rgb(107,107,107)` — **in both themes**, because `<meta
name="color-scheme" content="dark light">` (`index.html:6`) hands form controls a dark
default palette. The consequences are contrast, not taste:

| Text on that accidental grey | Light theme | Dark theme | Floor |
|---|---|---|---|
| the question (`--text`) | **3.47:1** | **4.49:1** | 4.5:1 |
| which plan it belongs to (`--muted`) | **1.08:1** | **1.80:1** | 4.5:1 |

The feature exists so the operator can clear three decisions from the sofa. It currently
tells him which plan each decision belongs to at **1.08:1**.

**What §1 says to do about it, without asking anybody a question.** The rail is an index,
so its rows are pointers (§2.3): one clipped line of the question, the bead id, and a
state mark — and nothing else, no options and no wrapping. `.plan-row` (`app.css:1040`)
is the row directly underneath it in the same rail and is already exactly this shape;
`.q-wait-row` should be that row's twin, with `width: 100%`, `text-align: left`,
`background: none`, and one-line clipping whose recovery path is the press itself, which
opens the plan (§2.3, shape A). The content — the question at heading size, its options,
its recommendation, the open text box — stays in the DOCUMENT, where it already is
(`.q-card`, `app.css:1766`). §5 says what should then happen to the document column.

---

## 2. When a list is an index, and when it is content

### 2.1 The rule

> **Two surfaces may not both render the same thing at full weight. Whichever surface the
> reader picks FROM carries a pointer; whichever surface they picked INTO carries the
> content. If a reader can read the whole thing in the index, the content column has no
> job.**

**[proposed]** as a stated rule — but it is the rule three separate CSS comments already
apply without naming, which is why it is here rather than in §7.

### 2.2 The three precedents already in `app.css`

| Where | What it does | What the comment says |
|---|---|---|
| `.pane-link-title` (`app.css:827`) | one line, ellipsis | *"One line, because these are a list of pointers rather than the thing being read — and every one of them is a button that opens that bead in this same pane, title and all."* |
| `.bcard-title` (`app.css:757`) | clamp to 3 lines | *"a column is 200px wide and a card that grew to fit any title would make one bead as tall as the six beside it. The recovery path is the card: it is a button, it opens the pane, and the pane wraps the title whole."* |
| `.lane-title` (`app.css:726`) | one line, ellipsis | *"Clipped, and allowed to be… The recovery path is the control itself — the lane head is a button, and it opens the pane, where the same title wraps in full."* |

The same bargain appears twice more on peeks rather than titles: `.bead-reason`
(`app.css:458`) and `.mail-peek` (`app.css:648`), both one clipped line whose whole text
is under the row's own fold.

### 2.3 What an index row may carry

Three shapes, and no fourth. Each one names its recovery path, because a clip without one
is content that cannot be read (constraint 3).

| Shape | Row carries | Recovery path | Precedent |
|---|---|---|---|
| **A · pointer** | one clipped line + identifiers + state atoms | the press opens the content elsewhere | `.pane-link`, `.lane-head`, `.plan-row` |
| **B · clamp** | 2–3 clamped lines, when one line genuinely cannot identify the record | the press opens the content elsewhere | `.bcard-title` |
| **C · fold** | one clipped line, whole value beneath the row | the row is the expander; `aria-expanded` + `.prose-box` | `.exp`, `.bead-reason` |

Anything wider than shape B in an index column is content in the wrong place.

### 2.4 The test

Three questions, in order. The first "no" decides it.

1. **Can the reader act on this row without leaving it?** If yes it is not an index row
   at all — it is a unit, and it belongs in the content column. *(A decision card is
   acted on. That is why it is content.)*
2. **Does the row fit shape A, B or C?** If not, cut it until it does.
3. **Does the content column draw this same text?** If yes, the index copy must be
   shorter — strictly. Two full-weight copies is the defect in §1.4.

### 2.5 The one legitimate repetition

A fact may appear twice when the two appearances are two different readings of one fact,
and the repetition is deliberate and commented. **[css]** `app.css:361–364`: the Work
tab's in-flight row and the Agents tab's working row are the same blue for the same bead,
*"one fact said twice, from two directions."* Two views, never two columns of one view.

---

## 3. Density and hierarchy, in numbers

This console is deliberately dense. Here is what dense means, so nobody has to guess.
All figures are **[measured]** censuses of `static/app.css` at `bb485f1` unless marked.

### 3.1 The type scale

Seventeen distinct pixel sizes exist. Five carry 79% of the declarations. Use these five
unless the part you are building is in the table below them.

| Size | Uses | Role |
|---|---|---|
| **12.5px** | 37 | the default for secondary text: hints, sub-lines, notes, captions |
| **11.5px** | 32 | labels and eyebrows, almost always uppercase + `.06em` tracking |
| **12px** | 31 | tertiary: counts, timestamps, muted asides |
| **11px** | 16 | the smallest allowed: `dt` labels, badges, marks |
| **13px** | 11 | small body |
| 14px | body | `body` is `14px/1.5` (`app.css:49`) — inherited, rarely restated |
| 13.5px | 5 | operator-authored text, where it is the payload (`.rv-text`, `.q-opt`) |
| 14.5px | 8 | **document body only** (`.pl-p`, `.pl-mark`, `.pl-lead`) |
| 15–16.5px | 5 | document headings and the question ask |
| 19–26px | 5 | KPI values and the plan title — the only sizes above 16.5px |

**Rules.**
- **Nothing below 11px** except three existing things: `10.5px` for a mono language tag
  and for a diagram's id, and `10px` for the `.bcard-plan` marker. Do not add a fourth.
  **[css]**
- **The document is one step larger than the chrome.** Body prose in a plan is 14.5px
  against the chrome's 12.5px. This is the whole point of the Plans tab and it survives
  the phone: *"the plan keeps its type size… what gives instead is the chrome around
  it."* **[css]** `app.css:1586–1596`
- **Line height by job.** 1.5 default; 1.45 for captions; 1.55–1.65 for prose the reader
  is expected to actually read; 1.3–1.35 for headings and clamped titles. **[measured]**

### 3.2 The weight ladder

Six weights, and they are a ladder, not a palette. **[measured]**

`400` explicit reset · `500` de-emphasised name · `550` a row's title · `600` a heading or
an active tab · **`650` the workhorse** (22 uses: labels, stats, `.title` in a card head)
· `680` document `<strong>` and `.pl-h`.

**Rule:** a step in this ladder is worth about one step in the size scale. Prefer changing
weight over changing size when the two things are peers. **[proposed]**

### 3.3 The spacing scale

Six values carry everything. **[measured]** — gaps: `8px` (28) · `6px` (21) · `10px` (18)
· `9px` (9) · `12px` (7) · `4px` (5).

| Where | Value |
|---|---|
| gap between atoms in a row (`.row`) | `12px` |
| gap between rows in a stack (`.stack`) | `8px` |
| gap between cards in the grid (`.grid`) | `12px` |
| gap between sections (`.section + .section`) | `24px` |
| row padding | `10px 12px` |
| card head padding | `11px 14px` |
| card body padding | `6px` |
| main padding | `18px 16px 28px`, → `14px 12px 24px` at ≤760px |

**Rule:** **there is no 16px in the interior.** 16px appears at the shell (`.topbar` gap,
`main` side padding, `.plans-layout` gap) and nowhere inside a card. If a gap feels
wrong, the answer is 6, 8, 10 or 12. **[measured]**

### 3.4 The unit sizes

| Thing | Desktop | ≤760px | Source |
|---|---|---|---|
| expanding row min height | `52px` | `56px` | **[css]** `app.css:240, 1535` |
| plan row min height | — | `56px` | **[css]** `app.css:1591` |
| small button padding | `5px 10px` | `8px 13px` | **[css]** `app.css:843, 1581` |
| icon button padding | `6px` | `9px` | **[css]** `app.css:103, 1518` |
| chip padding | `5px 11px` | `8px 13px` | **[css]** `app.css:599, 1529` |
| option button padding | `10px 12px` | `12px 14px` | **[css]** `app.css:1796, 1896` |
| watch button width | `46px` | `52px` | **[css]** `app.css:313, 1550` |

**Rule:** every interactive thing grows at ≤760px. A control that does not have a line in
the phone block is a control nobody has checked with a thumb. **[css]**

### 3.5 The measure, and what may exceed it

`74ch`, in six places (`app.css:1138, 1392, 1410, 1442, 1639, 1769`). **[css]**
`app.css:1134`: *"A plan is prose and prose has a comfortable line length; wider than this
the eye loses the start of the next line."*

Three things are allowed past it, each because squeezing them produces a different
artefact rather than a smaller one, and each takes its own scroll in its own focusable
box: a **table** (`.pl-tw`), a **diagram** (`.pl-mmd-box`), a **fenced block**
(`.pl-pre`). **[css]** `app.css:1226, 1269, 1182`

### 3.6 The sticky ladder

Everything that sticks, and to what. Get this wrong and a panel parks under the chrome.
**[css]**

| Element | Top | z | Note |
|---|---|---|---|
| `.topbar` | `0` | 30 | |
| `.tabs` | `55px` | 25 | `0` at ≤760px, where the topbar scrolls away |
| `.fig-read`, `.board-pane`, `.plans-index` | `104px` | — | 55 + the tab strip's 44 + 5 |
| `.fig-read` at ≤760px | `96px` | — | the topbar takes two rows there; *"Measured, not guessed"* |
| `.plans-selbar` | bottom `14px` | 40 | the only thing above the topbar |
| `.statusbar` | bottom `0` | — | |

Height caps that follow from it: a sticky side column is `calc(100vh - 124px)`; at
≤1080px it stops being sticky; at ≤760px the rail caps at `46vh`. **[css]**
`app.css:799, 1024, 1509, 1590`

### 3.7 Hierarchy: five ladders, and how many you may use at once

| Ladder | Steps |
|---|---|
| **size** | 11 → 11.5 → 12 → 12.5 → 14 → 14.5 → 16.5 → 22 |
| **weight** | 400 → 550 → 650 → 680 (the four to reach for; 500 and 600 exist) |
| **ink** | `--faint` → `--muted` → `--text` |
| **surface** | `--bg` → `--surface` → `--surface-2` → `--surface-3` |
| **edge** | none → `--border-soft` → `--border` → 3px inset colour bar |

**Rule:** **two ladders per distinction by default; a third is a decision; a fourth needs
a comment saying why.** A row's title is size + weight — two. A detail label is size + ink
(with the uppercase treatment that comes with it) — two. The working agent is edge +
surface + a live dot + the word "working" — four, and it carries a comment saying it is
deliberately the loudest thing on the page (`app.css:254–263`). **[proposed]**

**Rule:** **the 3px inset bar means "this one".** `box-shadow: inset 3px 0 0 <hue>` is the
console's single strongest emphasis and it is used for exactly five things: the working
agent, the in-flight bead, the live board card, the queue verdict, and the taken option.
Do not spend it on a sixth without argument. **[css]** `app.css:258, 366, 407, 386, 1805`

---

## 4. The tokens, each with a "use this when"

**20 distinct tokens, 36 declarations** — 20 in the dark `:root` (`app.css:4–25`), 16
overridden for light (`app.css:27–44`). Four are theme-invariant: `--radius`,
`--radius-sm`, `--mono`, `--sans`. **[measured]**

There is one further custom property that is **not** a token: `--bn`, the board's column
count, set from JS. Data in a custom property is data, not a design token; do not add a
second one. **[css]** `app.css:696`

### 4.1 Contrast, measured

Ratios of each ink/hue against each surface, both themes. **[measured]** — WCAG 2.x
relative luminance, flat token values (a `color-mix` tint shifts these slightly).

**Dark**

| | `--bg` | `--surface` | `--surface-2` | `--surface-3` |
|---|---|---|---|---|
| `--text` | 16.49 | 15.42 | 14.56 | 13.63 |
| `--muted` | 6.60 | 6.17 | 5.83 | 5.46 |
| `--faint` | 3.46 | 3.24 | 3.06 | **2.86** |
| `--accent` | 9.59 | 8.97 | 8.47 | 7.93 |
| `--blue` | 6.58 | 6.16 | 5.81 | 5.44 |
| `--green` | 9.11 | 8.53 | 8.05 | 7.54 |
| `--red` | 6.99 | 6.54 | 6.17 | 5.78 |
| `--yellow` | 10.28 | 9.61 | 9.07 | 8.50 |
| `--purple` | 6.98 | 6.53 | 6.16 | 5.77 |

**Light**

| | `--bg` | `--surface` | `--surface-2` | `--surface-3` |
|---|---|---|---|---|
| `--text` | 17.08 | 18.47 | 17.83 | 16.47 |
| `--muted` | 5.30 | 5.73 | 5.53 | 5.11 |
| `--faint` | **2.84** | **3.07** | **2.96** | **2.74** |
| `--accent` | **3.10** | **3.35** | **3.24** | **2.99** |
| `--blue` | **4.30** | 4.65 | **4.49** | **4.15** |
| `--green` | **3.42** | **3.70** | **3.57** | **3.30** |
| `--red` | **4.05** | **4.38** | **4.23** | **3.90** |
| `--yellow` | **3.48** | **3.76** | **3.63** | **3.36** |
| `--purple` | 4.82 | 5.22 | 5.03 | 4.65 |

**Two facts fall straight out of that table, and they are the most useful thing in this
section.**

1. **In dark, everything clears 4.5:1 except `--faint`.** The palette is comfortable.
2. **In light, only `--text`, `--muted` and `--purple` clear 4.5:1 on every surface.** The
   five hues are **3.0–4.7:1** — they are legal as borders, glyph fills, 3px bars and
   large text (≥18.66px bold / ≥24px, and ≥3:1 for non-text under WCAG 1.4.11), and they
   are **not body-size text colours in light theme**.

The CSS already knew this in two places and fixed it locally rather than generally —
`.pl-mark` is drawn in `--text` because *"the accent is 3.1:1 on the light background"*
(`app.css:1158`), and `.plan-sec-head` uses `--muted` where its neighbours use `--faint`
because *"`--faint` does not reach 4.5:1 against either theme's background"*
(`app.css:1125`). §7 asks what to do about the general case.

### 4.2 The surfaces — an elevation ladder, four rungs

| Token | Use this when | Never |
|---|---|---|
| `--bg` | The page behind everything, and the inside of a terminal screen (`.watch-screen`) — the one place "recessed below the page" is the right reading. | On a card. |
| `--surface` | **The default box.** Cards, expanding rows, board cards, the rail, the pane, figures. If you are drawing a box and have not thought about it, this is the answer. | As a nested box inside another `--surface` — you get no edge. |
| `--surface-2` | One step up or in: a card's head, an expansion's detail region, a board column, an inner well. | For a box that sits directly on `--bg` — it will read as a smudge. |
| `--surface-3` | The innermost step: a `.prose-box`, a `.stat` chip, a toggle track, a hover state. | For anything that then has to hold `--faint` text (2.86 / 2.74). |

**Rule:** never skip a rung and never go back down. `--bg` → `--surface` → `--surface-2` →
`--surface-3` is the only legal nesting order. **[css]** — observed in every card in the
file; **[proposed]** as a stated rule.

### 4.3 The lines

| Token | Use this when |
|---|---|
| `--border` | The edge of a thing that is its own object: a card, a row-card, an input, a chip, a badge. |
| `--border-soft` | A division *inside* an object: row-to-row, head-to-body, a section rule, a detail region's top edge. |

**Rule:** if the line separates two things, `--border`; if it separates two parts of one
thing, `--border-soft`. **[css]** — the pattern is universal in the file.

### 4.4 The ink

| Token | Use this when | Floor |
|---|---|---|
| `--text` | The payload. The thing the reader came for. | — |
| `--muted` | Everything that qualifies the payload: labels, sub-lines, counts, timestamps, hints. Also **anything a light-theme reader must be able to read that cannot be `--text`**. | clears 4.5 everywhere, both themes |
| `--faint` | Non-text and near-text only: a chevron, a marker in a gutter, an `::before` swatch, a disabled tick, a diagram's default stroke. | **fails 4.5 on every surface in both themes** |

**Rule:** `--faint` is not a text colour. Where a label matters it is `--muted` — this is
an existing, argued exception in the CSS (`app.css:1125`), and it generalises. **[css]**

**Rule about the third telling:** an "empty" or "loading" or "nothing here" state is
`--faint` and that is fine, because the words themselves are the content and there is
nothing else to read. **[css]** `app.css:658`

### 4.5 The five hues, and the fact each one carries

Colour is **never** the only carrier of meaning in this console. Every hue below appears
alongside the same fact in words, and usually a third telling (a glyph, a dash pattern, a
border style, an `aria-` state). That is constraint 3 and it is not negotiable.

| Token | The fact it carries | Third telling already in use |
|---|---|---|
| `--blue` | **the live one / the chosen one.** A working agent, an in-flight bead, the open plan row, the taken option, the focus ring, a decision card's edge. | `aria-pressed`, `aria-current`, a filled mark, the word "working" |
| `--green` | **it landed, or it is safe to go.** A save that the store confirmed, an "ok" badge, an answered question, the approve-and-dispatch button. | the word "dispatch"; the note's own sentence |
| `--red` | **it is broken or it is blocked.** A failed write, a blocker, a diagram's dependency edge, a refused approval. | a dashed stroke, a `⚑` flag, the word "Blocked" |
| `--yellow` | **it is held, or the console does not know.** A stalled queue, a journey phase that could not be read, an agent with unsent text. | a dotted border, `not known` in words |
| `--accent` | **the operator's own mark.** A review highlight, a "Recommended" tag, the active tab's underline, the primary button, the beat that says an agent rewrote this. | the word "Recommended"; the note text |
| `--purple` | **structure rather than state.** An epic, a supersession, a cross-epic edge. | the word "epic"; a dashed edge |

**Rule:** grey is a decision, yellow is busy, red is broken. **[css]** `app.css:374–382` —
*"Grey is a decision (paused, or deferred dispatch switched off)… yellow is a town that is
merely busy or blocked; red is kept for the one case where something is actually
broken."* Spending red on "busy" is how red stops meaning anything.

**Rule:** in light theme, a hue is an edge, a fill, a bar or a large glyph — pair it with
`--text` or `--muted` for anything at 11–14px. See §4.1 and §7.Q3.

### 4.6 Shape, shadow, type

| Token | Use this when |
|---|---|
| `--radius` (10px) | An object that is its own box on the page: card, figure, rail, pane, lane. |
| `--radius-sm` (7px) | Everything inside one: rows, buttons, inputs, prose boxes, wells. **43 uses — the default.** |
| (99px) | Only for things that are conceptually round: chips, pills, dots, marks, the selection bar. Not a token, and it does not need to be. |
| `--shadow` | An object that floats over the page: card, row-card, pane, figure, the selection bar. **Never on a nested box** — 19 uses, all top-level. |
| `--mono` | An identifier, a path, a command, a timestamp, an agent's own screen. Anything the reader may need to compare character by character. Set at `.82em`, so it optically matches the sans beside it. |
| `--sans` | Everything else. |

---

## 5. One question at a time

### 5.1 What was asked

Joel: *"it should mirror other ai tools today where you select different questions and
view one at a time."* This is the concrete pattern the Preact pilot implements, so this
section is specified to the point where no second research pass is needed.

### 5.2 What outside surfaces actually do

Four references, each read for this bead. **[outside]**

**a. GOV.UK Design System — question pages.** The canonical statement of the pattern:
*"Asking just one question per question page helps users understand what you're asking
them to do, and focus on the specific question and its answer."* Two qualifications
matter more than the headline. On grouping: *"Sometimes it makes sense to group a number
of related questions on the same page"* — and the guidance notes services whose users
perform the same task repeatedly may reasonably show more per page, which is exactly this
console's operator. On position: *"Only include the total number of questions if you can
do so reliably."*
<https://design-system.service.gov.uk/patterns/question-pages/>

**b. GitHub — reviewing a pull request.** *"It's best to review changes in a pull request
one file at a time."* The surface is an index (file tree + filter) beside content (one
file's diff), with two things this console does not have: *"After reviewing a file, you
can mark the file as viewed. The file will collapse,"* and *"The progress bar in the pull
request header shows how many files you've viewed."*
<https://docs.github.com/en/pull-requests/collaborating-with-pull-requests/reviewing-changes-in-pull-requests/reviewing-proposed-changes-in-a-pull-request>

**c. Reviewable — discussions.** The same pattern with the motion made primary. The
documented shortcuts are `j` for the next unreplied discussion, `⇧J` for the next
unresolved one, and `n` to cycle the files still needing review; a "red discussions
counter" tracks what is outstanding. What is worth copying is the shape of the verb:
the reader's main control is not *pick one from the list*, it is *give me the next one
that still wants me*.
<https://docs.reviewable.io/reviews> · <https://docs.reviewable.io/discussions>

**d. Claude Code / Agent SDK — `AskUserQuestion`.** The closest thing to what this console
already draws, and the "other ai tools" Joel is comparing against. Verified from the
schema: **1–4 questions per call, 2–4 options each**; each question carries a
`question` (full text), a **`header` — a short label, max 12 characters**, `options` of
`{label, description}`, and `multiSelect`. Free text is a UI convention on top:
*"Display an additional 'Other' choice after Claude's options that accepts text input"*
and *"Use the user's custom text as the answer value (not the word 'Other')."* The
reference implementation walks the `questions` array and prompts for one at a time.
<https://code.claude.com/docs/en/agent-sdk/user-input>

The `header` field is the single most useful observation in this section: **the format
these tools ship carries an index label and a content body as two separate fields**,
sized 12 characters and unbounded respectively. §2's rule is not this console's invention;
it is in the schema of the surface Joel is asking us to mirror.

### 5.3 The pattern, named

**INDEX → ONE PANE → STATED POSITION → EXPLICIT MOTION → ONE COMMIT.**

Five parts. Each maps onto §1's vocabulary and onto something this console already has.

| Part | What it is | Already here |
|---|---|---|
| **1 INDEX** | A queue of what still wants the reader. Shape A pointer rows (§2.3): one clipped line, the bead id, a state mark, nothing else. Ordered by *what is still open*, not by document order. | `.q-waiting` in the rail — after §1.4's four fixes |
| **2 PANE** | Exactly one question at a time, in the CONTENT column, at the document measure, with the plan's own context around it. Options, recommendation and open text live here and nowhere else. | `.q-card` (`app.css:1766`) — already the right unit, wrong number of them on screen |
| **3 POSITION** | *"Question 2 of 3 on this plan · 8 waiting in town."* Stated in words above the pane. | `qWaiting()` already computes both numbers |
| **4 MOTION** | **Next unanswered** as the primary control, Previous beside it, both keyboard-reachable. Answering advances. Crossing from one plan to another is announced before it happens, never silently. | `qJumpTo()` (`app.js:7338`) already moves the reader correctly |
| **5 COMMIT** | Answers are HELD and sent as one pass — one `bd` comment for all of them. The count of held answers is on screen and says out loud that nothing is saved yet. | `answers.py`; the bar above the plan |

### 5.4 The rules that hold it up

Six, and none is optional.

1. **The index never draws an option.** An option is a control; a control in an index is
   the reader acting without having read the question. §2.4, test 1.
2. **The position is honest or it is absent.** The `questions` read is bounded — it
   carries `skipped` and `unchecked` counts (`questions.py:70–80`) — so a total is *"of
   the ones I could read"*, and what could not be read is said by count. **[outside]**
   GOV.UK: *"Only include the total number of questions if you can do so reliably."*
   **[css]** the same bargain already exists as `.plans-index-hid` (`app.css:1035`):
   *"this tab hides rows by default, and the sentence that says so is the one thing on
   the card that must not read as small print."*
3. **Nothing is preselected, and "Recommended" is a word.** A preselected recommendation
   is an agent choosing and a human confirming. **[css]** `app.css:1817` and the gc-cgp
   section of `CLAUDE.md`.
4. **The anchor is the question's own text, never its position.** A plan is rewritten
   constantly; an answer that moved to the wrong question is worse than one that is
   lost. **[css]** the gc-ljj/gc-cgp rule, already implemented in `answers.py`.
5. **Motion is a control, not a scroll position.** Next/Previous are real buttons at
   thumb size and are in the tab order. `qJumpTo()` already establishes the one licence
   to move the page: the reader asked to be taken somewhere. **[css]** `app.css` gc-tf5
   note at `1006–1018`.
6. **Answering must not require the rail.** On a phone the rail is above the document and
   is 46vh of it; a reader who has answered question 2 must reach question 3 from the
   pane. This is the acceptance test for the phone. **[measured]** §6.3.

### 5.5 What the pilot should stop doing

- Drawing every question of the open plan as a stack of cards down the document. That is
  N panes, not one; the "one at a time" the operator asked for is the *pane*, not the
  index.
- Drawing the cross-plan list as content. §1.4, defect 1.
- Leaving the reader to find the next decision by scrolling. §5.3, part 4.

### 5.6 What it must not change

`qBlocks()` (`app.js`) stays the console's only definition of what a question IS; the
server's cut (`questions.py`) stays generous and format-blind; the record format in
`answers.py` is parsed back by `history.py` and is a contract between two files. The
pilot is a change to the *reading surface*, not to the question format, the store, or the
write.

---

## 6. Both themes and the phone

Every rule in this document is stated once and must hold in all three renderings. That is
the standard; here is how to check it.

### 6.1 The three renderings

| Rendering | How it is selected | The thing that usually breaks |
|---|---|---|
| **dark** | default; `<html data-theme="dark">` | nothing — the palette clears 4.5:1 everywhere but `--faint` (§4.1) |
| **light** | `:root[data-theme="light"]`, toggle in the topbar, persisted in `localStorage` | hue-on-surface contrast (§4.1) and anything relying on a UA default (§1.4, defect 4) |
| **phone** | `@media (max-width: 760px)`, with an intermediate step at 1080px | tap target size, a control with no line in the phone block, and a two-column layout that did not collapse index-first (§1.3) |

### 6.2 The check list for any new surface

Run all nine. Checks 1–7 can be settled by reading the diff; 8 and 9 need a browser, and
§6.4 is how to get one without a town.

1. Every interactive element is focusable and has a visible ring. `:focus-visible` at
   `app.css:62` is the floor, not the design. **[css]**
2. Nothing is reachable only by hover. No `title=` carrying information, no SVG `<title>`
   as the only path. **[css]** constraint 3.
3. Every clip names its recovery path in a CSS comment, and the recovery path is one of
   §2.3's three shapes. **[css]**
4. Every value interpolated into markup goes through `esc()`, or is built as a DOM node
   through `pel()` in the document column. **[css]** `CLAUDE.md` security section.
5. Every row-shaped `<button>` sets `width: 100%`, `text-align: left` and an explicit
   background. **[measured]** — this is defect 3 and 4, generalised.
6. Every colour statement has a second and usually third telling in words. **[css]**
7. Every control has a line in the `@media (max-width: 760px)` block, or a stated reason
   it does not need one. **[css]** §3.4.
8. Focus and scroll survive the 8s repaint, and the restore moves nothing —
   `restore()`, never a bare `focus()`. **[css]** gc-tf5, `app.css:1006–1018`.
9. Read it in both themes. A drawing is rendered per theme rather than styled by CSS, so
   the theme toggle is a different picture, not a different stylesheet. **[css]**

### 6.3 The phone numbers

Measured at 390×844 on the Plans tab, `--demo`. **[measured]**

| | Value |
|---|---|
| rail height / its content height | `388px` / `3,215px` |
| where the document column starts | y = `786px` — below the fold |
| body scroll width | `390px` — the page never scrolls sideways, as designed |
| the waiting row | `465px` wide in a `366px` rail — clipped, no recovery path |

The first two are the reason §5.4 rule 6 exists. The last is defect 3.

### 6.4 The harness used for this document

No dependency was added and no code was changed. `python3 server.py --demo` on a spare
port, driven by headless Chrome over the DevTools protocol from a throwaway script in a
scratch directory: navigate, click the tab, read `getComputedStyle` and
`getBoundingClientRect`, capture a screenshot. Contrast ratios computed from the token
hex values with the WCAG 2.x relative-luminance formula.

Two properties make this worth repeating rather than trusting: it runs against the demo
fixtures, so it needs no town; and it reports *computed* values, which is what caught
defect 4 — a background nobody wrote, inherited from the user agent, invisible in the
source and obvious in `getComputedStyle`.

---

## 7. What this document does not decide

Four questions. They are asked on **gc-lpb** as `question` fences as well, so they appear
in *Waiting on you* and can be answered from the Plans tab on a phone. Nothing here
should be built until they are answered — the whole point of this bead is to stop agents
choosing by taste.

**Q1 — Where does the decision pane live on the Plans tab?** The three options are: it
*replaces* the plan document while answering (one thing on screen, GOV.UK's reading); it
sits *above* the plan document (the decision first, the plan as its context); or it stays
*inline where the question is written*, with Next scrolling between cards (closest to
today). Recommended: **above the document**, because the plan is the context the answer
is made in and removing it makes the reader answer from memory.

**Q2 — Does "Waiting on you" stay in the rail, or become its own tab?** It is a
cross-plan queue living inside a per-plan index, which is why it fights the rail for
room. Recommended: **stays in the rail**, capped at a few rows with the count and the
overflow stated, because a separate tab is one more place to remember to look.

**Q3 — What happens to the five hues in light theme?** They measure 3.0–4.7:1 (§4.1).
Three answers: darken the light-theme hue values until each clears 4.5:1; keep them and
state the rule that a hue is never body text in light theme; or accept the gap on the
grounds that every hue already has a word beside it. Recommended: **darken the values**,
once, in the `:root[data-theme="light"]` block — it is six lines, it is checkable, and it
removes a class of defect rather than a rule agents have to remember.

**Q4 — Is the type scale allowed to shrink to five sizes?** Seventeen exist; five carry
79%. Consolidating is a large diff across a file whose comments are its documentation.
Recommended: **no consolidation now** — write the five down (§3.1), forbid new sizes, and
let the outliers age out as surfaces are rebuilt.

---

## Appendix — the one-line index

For an agent that needs one answer and not a document.

| Question | Answer | § |
|---|---|---|
| Which container? | The smallest part whose rule fits. | §1.2 |
| Two columns — which side? | Index is what you pick from; content is what you picked. Below 1080px, index first. | §1.3 |
| List or content? | The picking surface carries a pointer. Never two full-weight copies. | §2.1 |
| How much text in a list row? | One clipped line, or 2–3 clamped, and name the recovery path. | §2.3 |
| What size? | 12.5 / 11.5 / 12 / 11 / 13 for chrome; 14.5 for document prose. | §3.1 |
| What gap? | 6, 8, 10 or 12. Never 16 inside a card. | §3.3 |
| What box colour? | `--surface`. Go in one rung at a time, never back. | §4.2 |
| What line colour? | Between things `--border`; inside a thing `--border-soft`. | §4.3 |
| What text colour? | Payload `--text`, qualifier `--muted`. `--faint` is not a text colour. | §4.4 |
| What hue? | Blue live, green landed, red broken, yellow held, accent the operator's, purple structure — and always a word too. | §4.5 |
| How wide may prose be? | 74ch. Tables, diagrams and fenced blocks may exceed it, in their own scrolling focusable box. | §3.5 |
| Where does it stick? | 104px under the two bars; 96px on a phone. | §3.6 |
| Is it done? | Run the nine checks. | §6.2 |
