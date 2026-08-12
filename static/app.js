const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => (
  { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const pick = (o, keys, dflt = "") => {
  for (const k of keys) if (o && o[k] !== undefined && o[k] !== null && o[k] !== "") return o[k];
  return dflt;
};
const num = (v) => (typeof v === "number" ? v : 0);

/* ---------------- ordering ----------------
   gt promises no order, so every list asserts its own instead of inheriting one.
   Newest first, sorted BEFORE any truncation, missing or unparseable timestamps
   last, and ties broken on a stable identity so an 8s auto-refresh never
   reshuffles rows. Field spelling differs per list, so timestamps are read
   through pick() with these alias lists. */
const CHANGELOG_DATE = ["closed_at", "updated_at", "created_at"];
const MAIL_DATE = ["created_at", "sent_at", "timestamp"];
const ESC_DATE = ["created_at", "at", "timestamp", "updated_at"];
const TRAIL_DATE = ["at", "created_at", "timestamp", "time", "updated_at"];
const WORK_DATE = ["updated_at", "created_at"];
const FLIGHT_DATE = ["updated_at", "created_at"];
const CONVOY_DATE = ["created_at", "updated_at", "at"];

/** Epoch millis for a gt timestamp (ISO string or epoch seconds), or null. */
function stamp(v) {
  if (v === null || v === undefined || v === "") return null;
  const t = typeof v === "number" ? v * 1000 : Date.parse(v);
  return Number.isFinite(t) ? t : null;
}

/** Newest first. Undated rows sink to the bottom rather than floating to the top. */
function byNewest(items, dateKeys, idKeys = ["id", "address", "name"]) {
  return items
    .map((it, i) => ({ it, i, t: stamp(pick(it, dateKeys, null)) }))
    .sort((a, b) => {
      if (a.t === null || b.t === null) {
        if (a.t !== b.t) return a.t === null ? 1 : -1;   // undated last
      } else if (a.t !== b.t) {
        return b.t - a.t;
      }
      const ai = String(pick(a.it, idKeys, "")), bi = String(pick(b.it, idKeys, ""));
      if (ai !== bi) return ai < bi ? -1 : 1;            // deterministic tie-break
      return a.i - b.i;
    })
    .map((x) => x.it);
}

/** For lists gt returns with no timestamp at all — gt builds some of them from Go
    maps, whose iteration order is randomised, so they still need a fixed order. */
const byKey = (items, keyFn) => [...items].sort((a, b) => {
  const x = keyFn(a), y = keyFn(b);
  return x < y ? -1 : x > y ? 1 : 0;
});

function ago(ts) {
  const t = stamp(ts);
  if (t === null) return "";
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return `${Math.round(s)}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}

/** The same instant, spelled out. Rows say "6m ago" because that is what a glance
    wants; a detail panel is where somebody went looking for the actual time. */
function when(ts) {
  const t = stamp(ts);
  return t === null ? "" : new Date(t).toLocaleString();
}

/** The clock time alone, for something that happened while the page was open — the day
    is not in question, so it would only be noise.

    It is deliberately NOT ago(). This spelling is used inside a live region (the note a
    write leaves behind, see writeNote), and that region is rebuilt on every 8s repaint:
    a relative time would change its own text four hundred times an hour and a screen
    reader would announce every one of them. A clock time is written once and stays
    written, which is what a note saying "this landed" wants to be anyway. */
function clock(ts) {
  const t = stamp(ts);
  return t === null ? "" : new Date(t).toLocaleTimeString();
}

const state = {
  snap: null, view: "overview", q: "", source: "all", prio: "all", busy: false,
  // Agents tab: which rows are expanded, keyed by agent address. Lives here rather
  // than in the DOM because every render replaces #agents wholesale — see renderAgents.
  expanded: new Set(),
  // Same, for the convoy rows on the Work tab, keyed by convoy id.
  convoys: new Set(),
  // The Backlog tab: its own filter pair (the Work tab's chips mean something else
  // there), and its own expansion set, keyed by bead id. One set across all four of
  // its sections — a bead expanded as an epic is the same bead expanded as a closure.
  bq: "", brig: "all", beads: new Set(),
  // Mail, Recently closed and Rigs share one set, because they share one expander —
  // see "expandable detail" below. Keys are namespaced by panel ("mail:hq-lzx"), which
  // is what keeps a mail id and a rig name from ever meaning the same row.
  open: new Set(),
  // The Board tab. Its own filter pair again — it draws the same beads as the Backlog
  // tab through a different question, and a shared filter box would mean answering one
  // of them changed the other. `lanes` holds the COLLAPSED swimlanes rather than the
  // open ones, because a board that started with every epic shut would be an empty
  // page; `boardMore` is the cells that have been asked for their whole contents.
  boardq: "", boardRig: "all", boardFlat: false,
  lanes: new Set(), boardMore: new Set(),
  // The focused card, and the prose behind it. The prose is not in the snapshot — see
  // backlog.py — so it is fetched per selection and kept here under the key it was
  // fetched for, which is what makes a late response for a card nobody is looking at
  // any more discardable rather than confusing.
  sel: null, selData: null,
  // The pane's open form — drafting a bead, editing one, linking two, or mailing an
  // agent about one — or null while the pane is only being read. One at a time, because
  // the pane is one room and two half-filled forms in it is two chances to lose
  // somebody's writing. While it is set the pane is NOT repainted by the 8s poll: see
  // paintPane. `paneNote` is what the last write said, shown once the form has closed,
  // and `paneAt` is when the store says it landed — a note that says only "saved design"
  // says the same thing after the second save as after the first (gc-m2f).
  form: null, paneNote: "", paneBad: false, paneAt: "",
  // The Plans tab. Its own filters again, and its own selection — the Board's pane
  // and this view read one bead each and they are not the same bead: opening a card to
  // check what is blocking it must not move what somebody is reading a plan in.
  // `plansStatus` starts at `reading` rather than at `all` on purpose: most plans a town
  // has ever written are finished, so `all` is a history book with this week's two live
  // plans buried in it (gc-6z8). It is `reading` rather than `active` because a plan can
  // be closed and still be the document somebody needs — which is the failure gc-43d was
  // filed for, and which cost the operator a morning. See PLAN_READING.
  // `planLanded` is when the backlog read behind the open plan last landed, which is
  // how this tab notices an agent has revised the plan under the reader; `planChange`
  // is what it says about that. See renderPlans().
  // `planRaw` is the source toggle, and it is a property of the READER rather than of
  // the plan: somebody checking the renderer against the text is checking more than one
  // bead, so it survives picking a different plan and is only ever changed by a press.
  plansq: "", plansRig: "all", plansStatus: "reading",
  plan: null, planData: null, planLanded: null, planChange: null,
  planNote: "", planBad: false, planAt: "", planRaw: false,
  // Whether the journey strip is showing what it read to reach its verdict (gc-ovv).
  // A property of the reader like `planRaw` above it and for the same reason: somebody
  // who distrusts one derived phase distrusts the next plan's too, so it survives
  // picking a different plan and is only ever changed by a press.
  planWhy: false,
  // The review in hand on the open plan (gc-ljj): `notes` are marked passages with a
  // sentence written against each, `draft` is the one being written right now, and `sel`
  // is the passage the selection bar is offering. All of it is per plan and none of it
  // is stored anywhere until Send — a draft review is writing, not a record, and the
  // page says so rather than implying an autosave that does not exist.
  review: { on: false, notes: [], draft: null, sel: null, seq: 0 },
  // The answers in hand to the questions the open plan asks (gc-cgp). `hold` is keyed by
  // the question itself — which field it was asked in and what it says — because a plan
  // is rewritten under the reader and a position would be wrong by Tuesday. Per plan and
  // stored nowhere until Send, exactly like the review above it: an answer is a decision,
  // and the page says out loud that it has not been recorded yet rather than implying an
  // autosave that does not exist. `jump` is a question the cross-plan list asked to be
  // taken to, held for the beat between choosing the plan and its prose arriving.
  answers: { hold: {}, jump: "" },
  // The `history` panel as fetched on its own, the moment a plan is picked. The steady
  // source is the snapshot — the poll that draws this tab is the poll that renews the
  // lease — but a lease opened a quarter of a second ago is not in the snapshot yet,
  // and eight seconds of "reading…" under a plan somebody just chose is the difference
  // between a feature and a spinner. See pullPlanHistory().
  planHist: null,
  // Which diagrams in the open plan are showing their source as well as their picture
  // (gc-8v0). Keyed by the diagram's own text rather than by position, so it survives
  // the repaint the press itself causes and does not move to a different diagram when
  // an agent adds one above it. A refused diagram is not in here — it shows its source
  // unconditionally, which is the point of the refusal.
  mmdSrc: new Set(),
  // The map's last markup. The pictures are the biggest subtree on the page and they
  // scroll inside their own boxes, so they are only rewritten when they change — see
  // renderMap.
  mapHtml: "",
  // What the last press of a "Run the latest" button said. It is the write's answer and
  // not the run's — the run itself is a detached job whose progress arrives in the
  // `latest` panel — so it says "started" or it says why nothing started, and it stays
  // put until the next press rather than being auto-dismissed (gc-7xg).
  latestNote: "", latestBad: false,
  // The tmux session whose terminal is open in the watch view, and the last `watch`
  // panel fetched for it. One at a time: watching is an act of attention, and two
  // live terminals on one screen is two things nobody is reading. See watchView().
  watch: null,
  watchPanel: null,
};

/* ---------------- theme ---------------- */
const theme = new URLSearchParams(location.search).get("theme")
  || localStorage.getItem("gt-theme")
  || (matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark");
document.documentElement.dataset.theme = theme;
$("#theme").onclick = () => {
  const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = next;
  localStorage.setItem("gt-theme", next);
  // Everything on this page is themed by CSS custom properties and needs no repaint —
  // except a drawn diagram, which is an SVG with the palette baked into it by a layout
  // engine (gc-8v0). Those are cached per theme, so this asks for the other drawing;
  // the one that was on screen a moment ago is still in hand if the toggle comes back.
  if (state.snap && $("#plans-doc")) paintPlansDoc();
};

/* ---------------- tabs ---------------- */
$$(".tab").forEach((t) => {
  t.onclick = () => {
    state.view = t.dataset.view;
    $$(".tab").forEach((x) => x.classList.toggle("is-active", x === t));
    $$(".view").forEach((v) => v.classList.toggle("is-active", v.id === `view-${state.view}`));
    // The Plans tab opens on the newest plan rather than on an invitation to click one,
    // and it only fetches that plan once somebody has actually come to read it — so it
    // is the one view that has something to do at the moment it is switched to, instead
    // of up to eight seconds later. Everything else is already painted.
    if (state.view === "plans" && state.snap) {
      renderPlans();
      // A lease lapses while the tab is on another view — that is the point of a lease —
      // so coming back has to re-open it rather than wait out two polls looking at
      // "reading…" under a plan that was on screen a minute ago.
      if (state.plan) pullPlanHistory();
    } else if (state.review) {
      // The selection bar is fixed to the viewport, so it is the one thing on this page
      // that would otherwise still be visible over a tab it does not belong to. The 8s
      // poll would take it away on its own; a tab switch is a press and gets an answer.
      state.review.sel = null;
      paintSelBar();
    }
  };
});

/* ---------------- fetching ---------------- */
async function load(fresh = false) {
  if (state.busy) return;
  state.busy = true;
  $("#refresh").classList.add("is-busy");
  try {
    // The poll that draws the Plans tab is also what renews the lease on the open
    // plan's history — the same bargain the watch view makes with `?watch=`, and the
    // reason a closed tab, a backgrounded phone and a crashed browser all stop the most
    // expensive read in the console the same way: by no longer asking. See history.py.
    const lease = state.view === "plans" && state.plan
      ? `plan=${encodeURIComponent(planRef())}` : "";
    const q = [fresh ? "fresh=1" : "", lease].filter(Boolean).join("&");
    const r = await fetch(`/api/snapshot${q ? `?${q}` : ""}`, { headers: { Accept: "application/json" } });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    state.snap = await r.json();
    render();
    const ages = Object.values(state.snap.panels).map((p) => p.age).filter((a) => a != null);
    const oldest = ages.length ? Math.round(Math.max(...ages)) : 0;
    // A panel the server has judged stale gets named, in units a person reads as
    // wrong. "data ≤44663s old" was technically true for 12.4 hours while the rigs
    // panel was frozen, and nobody read it as an alarm — which is the whole failure.
    const stale = Object.entries(state.snap.panels)
      .filter(([, p]) => p.stale)
      .map(([n, p]) => `${n} ${humanAge(p.age)}`);
    $("#updated").classList.toggle("is-stale", stale.length > 0);
    $("#updated").textContent = anyLoading()
      ? "loading panels…"
      : stale.length
        ? `⚠ STALE — not refreshing: ${stale.join(", ")} · everything else ≤${oldest}s old`
        : `updated ${new Date().toLocaleTimeString()} · data ≤${oldest}s old`;
    if (anyLoading()) setTimeout(() => load(false), 1500);
  } catch (e) {
    $("#updated").textContent = `refresh failed — ${e.message}`;
  } finally {
    state.busy = false;
    $("#refresh").classList.remove("is-busy");
  }
}
// fresh=1 only marks panels due; the results land a beat later.
$("#refresh").onclick = () => { load(true); setTimeout(() => load(false), 2200); setTimeout(() => load(false), 5000); };

let timer = null;
function schedule() {
  clearInterval(timer);
  if ($("#auto").checked) timer = setInterval(() => load(false), 8000);
}
$("#auto").onchange = schedule;
// The watch view keeps its own faster timer (see watchSchedule) — it is not the Auto
// toggle's business, but a hidden tab stops both.
document.addEventListener("visibilitychange", () => {
  if (document.hidden) clearInterval(timer); else schedule();
  watchSchedule();
});

const panel = (n) => state.snap?.panels?.[n] || {};
const dataOf = (n, dflt) => { const p = panel(n); return p.data ?? dflt; };

function errNote(name) {
  const e = panel(name).error;
  return e ? `<div class="error-note">${esc(name)}: ${esc(e)}</div>` : "";
}
const empty = (msg) => `<div class="empty">${esc(msg)}</div>`;
const SKEL = '<div class="skeleton"></div><div class="skeleton"></div>';
// Ages are read by people, not machines. 44663 reads as a number; "12h behind"
// reads as a problem.
const humanAge = (s) => (s == null ? "unknown"
  : s < 90 ? `${Math.round(s)}s behind`
  : s < 5400 ? `${Math.round(s / 60)}m behind`
  : `${(s / 3600).toFixed(1)}h behind`);

const loadingOf = (n) => panel(n).loading && panel(n).data == null;
const anyLoading = () => Object.keys(state.snap?.panels || {}).some(loadingOf);

/* ---------------- expandable detail ----------------
   Nine lists on this page now open a row onto the rest of what the read already carried,
   and every one of them meets the same two problems.

   The 8s refresh replaces a panel's markup wholesale, so <details>, a class on a node,
   or anything else that keeps "open" in the DOM is destroyed and rebuilt every cycle —
   an open panel slams shut while it is being read. Expansion therefore lives in module
   state and the markup is derived from it (gc-6gp). Keyboard focus goes the same way:
   the button under the operator's finger is a different element after a render, so it
   is found again by key rather than left to fall back to <body>.

   Keys are namespaced by panel. One flat set keyed by id would let a mail id and a rig
   name collide, and the DOM ids derived from them have to stay unique across a page
   that has every tab's markup in it at once.

   The three older expanders — agents, convoys, beads — predate this and keep their own
   sets and their own row builders. They are working, tested code and rewriting them to
   save a few lines would be a regression looking for somewhere to happen. What matters
   is shared already: .detail-grid, .detail-item, the chevron, aria-expanded /
   aria-controls, and the focus restore. */
const openKey = (ns, id) => `${ns}:${id}`;
const isOpen = (ns, id) => state.open.has(openKey(ns, id));
const openId = (ns, id) => `${ns}-detail-${String(id).replace(/[^a-zA-Z0-9]+/g, "-")}`;
const CHEV = '<svg viewBox="0 0 24 24" class="ico chev" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>';

/** The dl a detail panel is made of. Blank values are dropped rather than drawn empty:
    gt omits a field as often as it fills one, and "Thread —" answers nothing. */
const detailGrid = (fields) => `<dl class="detail-grid">${fields
  .filter(([, v]) => v !== "" && v !== null && v !== undefined)
  .map(([k, v, cls = ""]) => `<div class="detail-item"><dt>${esc(k)}</dt><dd class="${esc(cls)}">${esc(v)}</dd></div>`)
  .join("")}</dl>`;

/** Agent-authored prose — a mail body, a description, the reason something closed. It
    arrives with its own line breaks, so it is pre-wrapped rather than collapsed, and it
    is escaped here like every other string that came out of an agent. The box scrolls
    past a few hundred pixels and is focusable so that scroll is reachable from a
    keyboard, not just from a finger or a wheel. */
const prose = (label, text) => (text ? `<div class="prose-box" tabindex="0" role="group"
  aria-label="${esc(label)}"><span class="prose-label">${esc(label)}</span>${esc(text)}</div>` : "");

/** One expandable row: a button carrying the summary, and the panel it opens onto.
    `main`, `side`, `lead` and `detail` are already-escaped markup. A row with nothing
    under the fold is drawn flat rather than as a button that opens an empty box — the
    same bargain beadRow makes, for the same reason. */
function expandRow(ns, id, { cls = "", lead = "", main, side = "", detail = "" }) {
  const inner = `${lead}<span class="row-main">${main}</span>
      <span class="row-side">${side}${detail ? CHEV : ""}</span>`;
  if (!detail) return `<div class="exp ${esc(cls)}"><span class="row exp-row is-flat">${inner}</span></div>`;
  const open = isOpen(ns, id);
  return `
    <div class="exp ${esc(cls)}">
      <button type="button" class="row exp-row" data-open="${esc(openKey(ns, id))}"
              aria-expanded="${open}" aria-controls="${esc(openId(ns, id))}">${inner}</button>
      ${open ? `<div class="exp-detail" id="${esc(openId(ns, id))}">${detail}</div>` : ""}
    </div>`;
}

/** Put focus back on the element a repaint destroyed — WITHOUT MOVING THE PAGE (gc-tf5).

    Every panel here rebuilds its markup on the 8s poll and then puts focus back where
    the operator had it, because focus landing on <body> every eight seconds is not a
    console anybody can use with a keyboard. But a plain focus() also SCROLLS the element
    into view, and that is the opposite of what a restore wants: the element has not
    moved and nobody asked to go to it, so scrolling to it can only take the reader
    somewhere they were not.

    That is the bug the operator reported — "sometimes it shoots me down to the bottom of
    the scroll area. and i have to scroll up". A scrollable block in a plan carries
    tabindex="0" so its overflow belongs to the keyboard (constraint 3), which means
    TAPPING a diagram or a code block to drag it sideways focuses it. Scroll away from
    that block and the next repaint dragged the whole page back down to it — measured on
    the demo's own ma-12 at 2,390px for a diagram and 3,804px for a code block, the
    second of which is the bottom of the page — and again eight seconds later, and again.

    Every restore below therefore goes through here. The three places focus is moved
    because somebody ASKED — the map's arrow keys, the history jump, a form opening —
    still scroll, and should. */
const restore = (el) => el?.focus({ preventScroll: true });

/** Write a panel's markup without dropping the keyboard, or the reader's place in it.
    Called instead of a bare innerHTML by every panel that has expandable rows.
    Recently closed scrolls inside its own card (.scroll-y), and an innerHTML rewrite
    resets that scroll — so opening the ninth row would have thrown the page back to the
    first one, every eight seconds and again on every click. */
function paint(sel, html) {
  const el = $(sel);
  const focused = document.activeElement?.dataset?.open;
  const top = el.scrollTop;
  el.innerHTML = html;
  el.scrollTop = top;
  if (focused) restore($$(`${sel} [data-open]`).find((x) => x.dataset.open === focused));
}

/** One delegated listener per panel — the rows themselves are replaced every render,
    so per-row handlers would not survive the first refresh. */
function expander(sel, rerender) {
  $(sel).addEventListener("click", (ev) => {
    const row = ev.target.closest("[data-open]");
    if (!row) return;
    if (!state.open.delete(row.dataset.open)) state.open.add(row.dataset.open);
    rerender();
  });
}

/* ---------------- render ---------------- */
function render() {
  const status = dataOf("status", {}) || {};
  renderTop(status);
  renderKpis(status);
  renderLatest();
  renderRigs(status);
  renderEscalations();
  renderPriority();
  renderChangelog();
  renderWorkView();
  renderBoard();
  renderPlans();
  renderBacklog();
  renderAgents(status);
  renderMail();
  renderTrail();
}

/* The three service chips, and the one rule they were missing (gc-5x4, defect 1).

   These are the most important state in the console — the topbar of every tab, on every
   page — and until that bead a stopped daemon differed from a running one by a SIX PIXEL
   dot changing from green to red, plus the disappearance of a pid. A removal is the one
   change a reader never notices. Nothing anywhere said "stopped", so the operator parked
   his town and could not tell from the page that he had.

   Every other surface in this console already follows the rule this one did not: the
   journey strip puts the phase in words because "the glyph is aria-hidden and the colour
   is a class", standingWords() puts the fact inside the badge, and every status dot on
   the page sits beside the same status spelled out. So the chip carries the WORD and the
   colour is reinforcement. Turn the page greyscale and a stopped daemon is still obvious.

   THREE STATES AND NOT TWO. `running` is absent both before the status read lands and if
   gt ever stops carrying it, and "stopped" is a claim this console has no business making
   about a service it has not looked at — that would be the same optimism as the old chip,
   pointed the other way. So an unread panel says so. */
const SVC_WORDS = { true: ["on", "running"], false: ["off", "stopped"] };

function svcChip(name, up, extra, read) {
  const [dot, word] = read ? SVC_WORDS[!!up] : ["", "not read yet"];
  return `<span class="svc${up === false && read ? " is-down" : ""}">
    <i class="dot ${dot}" aria-hidden="true"></i>
    <span class="svc-name">${esc(name)}</span>
    <span class="svc-state">${esc(word)}</span>
    ${extra ? `<span class="muted">${esc(extra)}</span>` : ""}</span>`;
}

function renderTop(s) {
  $("#town-name").textContent = s.location || "—";
  // The panel rather than the field: `s.daemon` missing means the read has not landed,
  // and every chip is then unknown together rather than three of them reading "stopped".
  const read = dataOf("status", null) !== null;
  const svc = [
    ["daemon", s.daemon?.running, s.daemon?.pid ? `pid ${s.daemon.pid}` : ""],
    ["dolt", s.dolt?.running, s.dolt?.port ? `:${s.dolt.port}` : ""],
    ["tmux", s.tmux?.running, s.tmux?.session_count ? `${s.tmux.session_count} sessions` : ""],
  ];
  $("#services").innerHTML = svc.map(([n, up, extra]) => svcChip(n, up, extra, read)).join("");
}

/** A dog's tmux session. `gt dog list --json` names none, so match the pack against
    the live session list — `hq-dog-alpha` today, anything ending `dog-<name>` if the
    town prefix ever changes. "" means the dog is registered but has no session. */
const dogSession = (name, panes) => {
  const want = `dog-${name}`;
  return Object.keys(panes).find((s) => s === want || s.endsWith(`-${want}`)) || "";
};

/** Every agent in town, from three reads that each see a different slice of it:

      `gt status --json`     town agents and rig agents — but no dogs and no boot
      `gt dog list --json`   the deacon's dog pack, which status omits entirely
      the tmux session list  anything else holding a session, boot most often

    The third is the safety net, and the reason `panes` is keyed by session rather
    than by agent: whatever `gt` forgets to name still shows up, so a live agent can
    never be invisible. Dogs and loose sessions have no mail address, so they carry
    address:"" and the compose datalist drops them rather than offering an address
    that would bounce. */
function allAgents(s) {
  const panes = dataOf("panes", {}) || {};
  const read = Object.keys(panes).length > 0;
  const town = (s.agents || []).map((a) => ({ ...a, rig: "town", source: "gt status" }));
  const rigged = (s.rigs || []).flatMap((r) =>
    (r.agents || []).map((a) => ({ ...a, rig: r.name, source: "gt status" })));
  const claimed = new Set([...town, ...rigged].map((a) => a.session).filter(Boolean));

  // ...unless tmux itself is stopped, and then there are no sessions to have missed.
  // The fallback below trusts `gt dog list` when the pane read is empty, because an
  // empty pane read is usually the console's problem rather than the town's — but when
  // the status read says the session server is down it is the town's, and three dogs
  // reported as up in a town with no tmux is the same overstatement as counting polecat
  // identities as polecats (gc-5x4, defect 4). Undefined stays trusting: not knowing
  // whether tmux is up may not become a claim that it is down.
  const sessions = s.tmux?.running !== false;
  const dogs = (dataOf("dogs", []) || []).map((d) => {
    const session = dogSession(d.name, panes);
    if (session) claimed.add(session);
    // With no pane read there is no session to match, but `gt dog list` only lists
    // dogs that exist — trust it rather than reporting the whole pack never started.
    return {
      name: d.name, address: "", rig: "town", role: "dog", session,
      running: sessions && (!read || !!session), state: d.state || "", has_work: false,
      unread_mail: 0, last_active: d.last_active, source: "gt dog list",
    };
  });

  const loose = Object.keys(panes).filter((n) => !claimed.has(n)).map((n) => ({
    name: n, address: "", rig: "town", role: "session", session: n,
    running: true, state: "", has_work: false, unread_mail: 0, source: "tmux session",
  }));

  // Agents carry no timestamp (verified against live `gt status --json`), so there is
  // nothing to sort newest-first by; order town first, then rig, then address.
  return byKey([...town, ...rigged, ...dogs, ...loose], (a) =>
    `${a.rig === "town" ? "0" : "1" + a.rig}\u0000${a.address || a.name || ""}`);
}

/** What every agent row is read against: the pane map, which rigs are parked, and
    whether the pane read landed at all. Built once per render — `panes` can error
    (tmux down) or lag the first paint, and `live:false` is what makes the tab fall
    back to gt's own signals instead of declaring the whole town stopped. */
function agentCtx() {
  const panes = dataOf("panes", {}) || {};
  const parked = new Set((dataOf("rigs", []) || [])
    .filter((r) => String(r.status || "").toLowerCase() === "parked")
    .map((r) => r.name));
  return { panes, parked, live: Object.keys(panes).length > 0 };
}

function renderKpis(s) {
  const agents = allAgents(s);
  const ctx = agentCtx();
  const up = agents.filter((a) => a.running).length;
  // Derived from panes like the tab itself — counting gt's state="working" here was
  // the same lie in a bigger font.
  const busy = agents.filter((a) => agentState(a, ctx).key === "working").length;
  const stuck = agents.filter((a) => agentState(a, ctx).key === "staged").length;
  const ready = dataOf("ready", {}) || {};
  const esc_ = dataOf("escalations", []) || [];
  const mail = dataOf("mail", []) || [];
  const unread = mail.filter((m) => !pick(m, ["read", "is_read"], false)).length;
  // Who is working, then what they are working on — the second half of the question
  // the first half raises. Both are counts of the same town, from different reads, and
  // both are derived from the panes: "moving" used to mean "not blocked", which counted
  // a bead nobody had started as moving (gc-sa1). Now it means an agent is on it.
  const inflight = dataOf("flight", []) || [];
  const lw = { ix: agentIndex(agents), ctx };
  const lanes = inflight.map((b) => flightState(lw, b).key);
  const blocked = lanes.filter((k) => k === "blocked").length;
  const worked = lanes.filter((k) => k === "working").length;
  const convoys = (dataOf("convoys", []) || [])
    .filter((c) => String(c.status || "").toLowerCase() !== "closed").length;
  // And the third of that pair: what is scheduled behind it. A queue that has stalled
  // is invisible in both of the numbers above — they would read 0 and 0, which is what
  // a finished town reads too — so the headline the read decided (see queued.py) is
  // the sub-line here, in the same two words the Work tab's verdict box uses.
  const q = dataOf("queue", null);
  const scheduled = num(q?.totals?.queued);
  // Every reason the town cannot dispatch, decided by the read (queued.py) and never
  // here. "paused" used to fall through this card's styling to the empty string — no
  // alert, no emphasis — and appear lower-cased in a grey sub-line beside "4 of 4 slots
  // free", which reads as spare capacity rather than as a dead stop (gc-5x4, defect 2).
  // A town where nothing can dispatch is not a neutral condition.
  const stops = q?.stops || [];
  // ...and both of them when both are true, which is the same defect one further on: the
  // read no longer picks a winner, so this must not re-introduce one.
  const stopWords = stops.map((s) => s.what).join(" · ");
  // Polecats, which the Rigs card used to report as a flat "13 polecats" while zero were
  // alive — the same lie the Agents tab already stopped telling (see the note on `busy`
  // above), one card over. gt's `running` on a rig agent is whether it holds a live
  // session, which is exactly the identity/alive distinction this card was blurring.
  const pc = agents.filter((a) => a.role === "polecat");
  const crew = agents.filter((a) => a.role === "crew");
  const cards = [
    { v: `${busy}/${agents.length}`, l: "Agents working", cls: busy ? "good" : "",
      sub: `${up} up${stuck ? ` · ${stuck} with input staged` : ""}` },
    { v: inflight.length, l: "Work in flight", cls: inflight.length ? "good" : "",
      sub: `${worked} being worked${blocked ? ` · ${blocked} blocked` : ""}`
        + `${convoys ? ` · ${convoys} convoy${convoys === 1 ? "" : "s"}` : ""}` },
    { v: scheduled, l: "Scheduled",
      cls: stops.length ? "alert" : q?.state === "dispatching" ? "good" : "",
      // The stop leads and the capacity follows it, because the capacity is the thing
      // that reads as fine: "4 of 4 slots free" in front of "paused" is a town with room
      // to spare, and the same two facts the other way round is a town that has stopped.
      sub: !q ? "queue not read yet"
        : `${stopWords || q.headline.toLowerCase()} · ${num(q.capacity?.free)} of ${
          num(q.capacity?.max)} slots free` },
    // The number says what it counts. A capacity figure implies live agents, so it
    // counts live agents — and the identities it is out of are still on the row, since
    // "2 of 16" is the fact and neither half of it is.
    { v: num(s.summary?.rig_count), l: "Rigs",
      sub: pc.length || crew.length
        ? `${pc.filter((a) => a.running).length} of ${pc.length} polecats up · `
          + `${crew.filter((a) => a.running).length} of ${crew.length} crew up`
        : `${num(s.summary?.polecat_count)} polecat identities · `
          + `${num(s.summary?.crew_count)} crew · none carried in this read` },
    { v: num(ready.summary?.total), l: "Ready work", sub: `P1 ${num(ready.summary?.p1_count)} · P2 ${num(ready.summary?.p2_count)}` },
    { v: num(s.summary?.active_hooks), l: "Active hooks", sub: "work on an agent" },
    { v: esc_.length, l: "Escalations", cls: esc_.length ? "alert" : "", sub: esc_.length ? "needs a human" : "clear" },
    { v: unread || mail.length, l: unread ? "Unread mail" : "Mail", sub: `${mail.length} in inbox` },
  ];
  $("#kpis").innerHTML = cards.map((c) => `
    <div class="kpi ${c.cls || ""}">
      <div class="kpi-value">${esc(c.v)}</div>
      <div class="kpi-label">${esc(c.l)}</div>
      <div class="kpi-sub muted">${esc(c.sub || "")}</div>
    </div>`).join("");
  const pw = $("#pill-work"), pa = $("#pill-agents"), pm = $("#pill-mail");
  pw.textContent = num(ready.summary?.total);
  // The whole town's open backlog, not the tab's current rig selection — a pill that
  // moved when you filtered would be reporting the filter, not the backlog.
  $("#pill-backlog").textContent = ((dataOf("backlog", {}) || {}).rigs || [])
    .reduce((n, r) => n + num((r.status || {}).open), 0);
  pa.textContent = agents.length;
  pm.textContent = unread || mail.length;
  pm.classList.toggle("hot", unread > 0);
}

/* A rig's own crew, which `gt status --json` has always carried under `agents` and this
   card summed into "3 polecats · 1 crew". A count answers how many and never which, so
   the numbers stay on the row and the roster goes under the fold — each agent with the
   activity the Agents tab derives for it, because two places in this console saying
   different things about the same agent is worse than one place saying nothing.
   `hooks` is the same story: it was a count of the rig's hooks with work on them, and
   it names the agents holding them. */
const RIG_ROLE_RANK = { witness: 0, refinery: 1, polecat: 2, crew: 3 };

function rigAgents(r, ctx) {
  // `gt` builds this list per rig; order it here anyway, the way the Agents tab groups.
  const hooked = new Set((r.hooks || []).filter((h) => h.has_work).map((h) => h.agent));
  const agents = byKey(r.agents || [], (a) =>
    `${RIG_ROLE_RANK[a.role] ?? 4}\u0000${a.address || a.name || ""}`);
  if (!agents.length) return empty("No agents on this rig");
  return agents.map((a) => {
    // agentState reads the rig off the agent — a parked rig is why an agent has no
    // session — and the rig's agents do not carry one, so it is put back here.
    const st = agentState({ ...a, rig: r.name }, ctx);
    return `
      <div class="row rig-agent">
        <i class="dot ${st.dot}"></i>
        <div class="row-main">
          <div class="title wrap">${esc(a.name || "")}
            <span class="muted mono">${esc(a.address || "")}</span></div>
          <div class="sub">
            <span>${esc(a.role || "")}</span>
            <span class="mono">${esc(a.session || "no session")}</span>
            ${a.unread_mail ? `<span class="badge warn">${esc(a.unread_mail)} mail</span>` : ""}
            ${hooked.has(a.address) ? '<span class="badge ok">has work</span>' : ""}
          </div>
        </div>
        <div class="row-side"><span class="badge ${st.badge}">${esc(st.label)}</span></div>
      </div>`;
  }).join("");
}

/** "2 of 9", for a role on one rig — never a bare count of identities (gc-5x4, defect 4).

    A registry identity and a live agent are different things and this row was drawing
    only the first: nine polecats on a rig where every sandbox and session is gone is a
    true statement about the directory and a false one about the town. gt carries
    `running` per agent, so the row says both numbers and neither can be misread as the
    other. If gt ever stops naming the agents, the count it does carry is drawn with the
    word "registered" on it rather than silently becoming a claim about who is up. */
function upStat(r, role, count, label) {
  const of = (r.agents || []).filter((a) => a.role === role);
  if (!of.length) return `<span class="stat"><b>${num(count)}</b><span>${
    esc(label)} registered</span></span>`;
  const up = of.filter((a) => a.running).length;
  return `<span class="stat ${up ? "" : "is-none"}"><b>${up} of ${of.length}</b>
    <span>${esc(label)} up</span></span>`;
}

function rigRow(r, m, ctx) {
  const hooks = (r.hooks || []).filter((h) => h.has_work).length;
  // Parked is a decision, not a fault — grey, and named. Red is reserved for a rig
  // that is neither running nor deliberately stood down.
  const parked = String(m.status || "").toLowerCase() === "parked";
  return expandRow("rig", r.name, {
    cls: "rig",
    main: `
      <span class="rig-head">
        <i class="dot ${m.status === "operational" ? "on" : parked ? "done" : "off"}"></i>
        <span class="rig-name">${esc(r.name)}</span>
        ${parked ? '<span class="badge">parked</span>' : ""}
        ${m.beads_prefix ? `<span class="badge mono">${esc(m.beads_prefix)}</span>` : ""}
      </span>
      <span class="rig-stats">
        <span class="stat"><b>${r.has_witness ? "●" : "○"}</b><span>witness ${esc(m.witness || (r.has_witness ? "present" : "none"))}</span></span>
        <span class="stat"><b>${r.has_refinery ? "●" : "○"}</b><span>refinery ${esc(m.refinery || (r.has_refinery ? "present" : "none"))}</span></span>
        ${upStat(r, "polecat", r.polecat_count, "polecats")}
        ${upStat(r, "crew", r.crew_count, "crew")}
        <span class="stat"><b>${hooks}</b><span>hooks with work</span></span>
      </span>`,
    detail: `<div class="rig-roster">${rigAgents(r, ctx)}</div>` + detailGrid([
      ["Status", m.status, ""],
      ["Beads prefix", m.beads_prefix, "mono"],
      ["Witness", m.witness || (r.has_witness ? "present" : "none"), ""],
      ["Refinery", m.refinery || (r.has_refinery ? "present" : "none"), ""],
      ["Polecats", (r.polecats || []).join(", "), "wrap"],
      ["Crew", (r.crews || []).join(", "), "wrap"],
      ["Hooks with work", `${hooks} of ${(r.hooks || []).length}`, ""],
    ]),
  });
}

function renderRigs(s) {
  if (loadingOf("status")) return void ($("#rigs").innerHTML = SKEL);
  const meta = Object.fromEntries((dataOf("rigs", []) || []).map((r) => [r.name, r]));
  const rigs = byKey(s.rigs || [], (r) => r.name || "");   // no timestamp on a rig; keep it fixed
  const ctx = agentCtx();
  $("#rig-count").textContent = rigs.length ? `${rigs.length} registered` : "";
  paint("#rigs", errNote("status") + (rigs.length
    ? rigs.map((r) => rigRow(r, meta[r.name] || {}, ctx)).join("")
    : empty("No rigs registered")));
}
expander("#rigs", () => renderRigs(dataOf("status", {}) || {}));

/* ---------------- run the latest ----------------
   One button per rig: bring that rig's checkout up to date and run whatever the rig
   declares "the latest" means. The problem it solves is not a missing feature, it is a
   missing FACT — agents merge to origin all day, a checkout does not move on its own, and
   a build of a ten-commits-behind tree looks exactly like a current one right up until
   the bugs filed against it turn out to be already fixed (gc-7xg).

   Nothing in here names a rig or knows what any of them build. Every row is drawn from
   what the `latest` read found in that rig's own run-latest.json, so a third rig is a
   file in a directory and not a change to this file. A rig that declares nothing gets a
   row saying so, which is how anybody finds out the convention exists.

   The control is ABSENT, not disabled, unless the server says this console is bound to
   this machine only — the same posture as approve-and-dispatch, because this one builds
   and launches a binary. That answer rides in the read rather than in a second <meta>
   marker; see server.py `latest_runs()` and latest.py. */
const LAT_WORDS = {
  running: ["warn", "running"], ok: ["ok", "ready"], failed: ["bad", "failed"],
  interrupted: ["bad", "interrupted"],
};

/** A span of seconds, spelled the way somebody watching a build wants to read it. */
function dur(s) {
  const n = Math.max(0, Math.round(Number(s) || 0));
  if (n < 60) return `${n}s`;
  if (n < 3600) return `${Math.floor(n / 60)}m ${String(n % 60).padStart(2, "0")}s`;
  return `${Math.floor(n / 3600)}h ${String(Math.floor((n % 3600) / 60)).padStart(2, "0")}m`;
}
const latSecs = (run) => (run.finished || Date.now() / 1000) - (run.started || 0);

/** The one line under the rig's name: where this run got to, in words. Every state this
    panel exists to tell apart says something different here, because "failed" and "still
    building" and "nobody has ever pressed this" are three situations and one of them is
    fine. */
function latLine(row) {
  const run = row.run;
  // A declaration that is THERE and broken must not read as one that is absent: those are
  // opposite situations, and the fix for one is not the fix for the other.
  if (row.error) return row.error;
  if (!row.declared) {
    return `no run-latest.json in this rig — nothing is declared, so there is nothing `
      + `to run. Open the row to see what one looks like.`;
  }
  const steps = (row.stepNames || []).join(" → ");
  const how = `fetch → fast-forward${steps ? ` → ${steps}` : ""}`;
  if (!run) return `never run here · ${how}`;
  const pulled = run.pulled ? `${run.pulled} commit${run.pulled === 1 ? "" : "s"} pulled`
    : "already up to date";
  if (run.state === "running") {
    return `${run.step || "starting"} · ${dur(latSecs(run))} so far · ${pulled}`;
  }
  const ended = run.finished ? ago(run.finished) : "";
  if (run.state === "ok") {
    return `${pulled} · took ${dur(latSecs(run))}${ended ? ` · finished ${ended}` : ""}`;
  }
  return `${run.error || "it failed"}${ended ? ` · ${ended}` : ""}`;
}

/** What a run actually did, under the fold: the git half, then every declared step with
    its own verdict, then the end of the log — which is where a build failure is read,
    since the alternative is a terminal and the whole point is not needing one. */
function latDetail(row) {
  const run = row.run || {};
  const stepped = (run.steps || []).map((s) => `${s.name}: ${s.state}`
    + (s.seconds != null ? ` (${dur(s.seconds)})` : "")
    + (s.detail ? ` — ${s.detail}` : "")).join("\n");
  const grid = detailGrid(row.declared ? [
    // Which of the two candidate files answered. Two places a declaration may live means
    // one of them can be the one you are not editing, and that is not a thing to guess.
    ["Declared in", `~/gt/${row.rig}/${row.source || "run-latest.json"}`, "mono"],
    ["Checkout", row.checkout, "mono"],
    ["Branch", row.branch || (run.branch || "the checkout's own"), "mono"],
    ["Remote", row.remote, "mono"],
    ["Declared steps", (row.stepNames || []).join(" → ") || "none — fetch and fast-forward only", "wrap"],
    ["Started", run.started ? when(run.started) : "", ""],
    ["Finished", run.finished ? when(run.finished) : (run.state === "running" ? "still going" : ""), ""],
    ["Took", run.started ? dur(latSecs(run)) : "", ""],
    ["Moved", run.from && run.to && run.from !== run.to ? `${run.from} → ${run.to}` : (run.from ? `${run.from} (unchanged)` : ""), "mono"],
    ["Uncommitted files", (run.dirty || []).length ? String(run.dirty.length) : "", ""],
  ] : [["Rig directory", `~/gt/${row.rig}`, "mono"]]);
  const hint = row.declared ? "" : prose("What run-latest.json looks like",
    `{\n  "label": "Build and play the latest",\n  "checkout": "mayor/rig",\n`
    + `  "steps": [\n    {"name": "build",  "run": ["./verify.sh", "build"]},\n`
    + `    {"name": "launch", "run": ["open", "Builds/macOS/Game.app"]}\n  ]\n}\n\n`
    + `Put it at ~/gt/${row.rig}/run-latest.json — or ship it in the rig's own repo at `
    + `mayor/rig/run-latest.json, where it can leave "checkout" out and mean that tree. `
    + `The console fetches, refuses anything that is not a fast-forward, and then runs `
    + `these steps in the checkout — it never stashes, forces or resets, so a tree it `
    + `cannot move forward is left exactly as it was and says why.`);
  return grid + hint
    + prose("Commits pulled", (run.commits || []).join("\n"))
    + prose("Steps", stepped)
    + prose("Uncommitted in that checkout", (run.dirty || []).join("\n"))
    + prose("Why it stopped", run.state && run.state !== "ok" && run.state !== "running" ? run.error || "" : "")
    + prose("End of the log", row.tail);
}

function latRow(row, local) {
  const run = row.run || null;
  const busy = run && run.state === "running";
  const [badge, word] = LAT_WORDS[run && run.state] || ["", row.declared ? "idle" : "none"];
  const dot = busy ? "warn" : run && run.state === "ok" ? "on"
    : run && run.state ? "off" : "done";
  const open = isOpen("latest", row.rig);
  // Why the button is not there, or not pressable, is always in TEXT beside it. A control
  // that greys out and explains itself in a tooltip explains itself to a mouse and to
  // nobody else, and this console is read on a phone (gc-uu8).
  let act = "";
  if (!local) {
    // Short here and spelled out once in the card head: the same sentence repeated down
    // every rig is noise, and the reason is a fact about the console rather than the rig.
    act = `<span class="muted lat-why">Not on this console.</span>`;
  } else if (!row.ready) {
    // `ready`, not `declared`: a declaration pointing at a tree that is not there is
    // declared and unrunnable, and a button whose only outcome is a refusal is worse
    // than a sentence saying what is wrong. The sentence is already in the row's line.
    act = `<span class="muted lat-why">${esc(row.declared ? "Nothing to run yet."
      : "Nothing declared for this rig.")}</span>`;
  } else {
    act = `<button type="button" class="btn small go" data-run="${esc(row.rig)}"
        ${busy ? "disabled" : ""}>${esc(row.label)}</button>`
      + (busy ? `<span class="muted lat-why">Already running — one at a time.</span>`
        : row.note ? `<span class="muted lat-why">${esc(row.note)}</span>` : "");
  }
  return `
    <div class="exp lat">
      <button type="button" class="row exp-row" data-open="${esc(openKey("latest", row.rig))}"
              aria-expanded="${open}" aria-controls="${esc(openId("latest", row.rig))}">
        <i class="dot ${dot}"></i>
        <span class="row-main">
          <span class="title wrap">${esc(row.rig)}
            <span class="muted">${esc(row.declared ? row.label : "")}</span></span>
          <span class="sub"><span class="wrap">${esc(latLine(row))}</span></span>
        </span>
        <span class="row-side"><span class="badge ${badge}">${esc(word)}</span>${CHEV}</span>
      </button>
      <div class="lat-act">${act}</div>
      ${open ? `<div class="exp-detail" id="${esc(openId("latest", row.rig))}">${latDetail(row)}</div>` : ""}
    </div>`;
}

/** Its own painter rather than paint(), for one reason: this panel has a second kind of
    focusable control in it — the Run button — and paint() restores focus by [data-open]
    alone. A finger on Run when the 8s refresh lands would otherwise be dropped onto
    <body>, which on this panel means dropped in the middle of starting a build. */
function paintLatest(html) {
  const el = $("#latest");
  const a = document.activeElement || {};
  const key = a.dataset?.open ? ["data-open", a.dataset.open]
    : a.dataset?.run ? ["data-run", a.dataset.run] : null;
  const top = el.scrollTop;
  el.innerHTML = html;
  el.scrollTop = top;
  if (key) restore($$(`#latest [${key[0]}]`).find((x) => x.getAttribute(key[0]) === key[1]));
}

function renderLatest() {
  if (loadingOf("latest")) return void ($("#latest").innerHTML = SKEL);
  const d = dataOf("latest", {}) || {};
  const rows = d.rigs || [];
  $("#latest-note").textContent = state.latestNote
    || (d.local === false ? "not available — this console is not bound to this machine only" : "");
  $("#latest-note").className = state.latestNote && state.latestBad ? "lat-note is-bad" : "lat-note muted";
  paintLatest(errNote("latest") + (rows.length
    ? rows.map((r) => latRow(r, d.local !== false)).join("")
    : empty("No rigs to run anything for")));
}
expander("#latest", () => renderLatest());

/* The one press. It starts a job and returns — the build itself is a detached process on
   the other side of the POST (latest.py), so what comes back says it STARTED, and
   everything after that arrives through the `latest` read like any other panel.
   The extra polls are the same trick #refresh uses: `mark_due` only makes a panel
   eligible, so the first frame of the run lands a beat later rather than in this
   response. */
$("#latest").addEventListener("click", async (ev) => {
  const btn = ev.target.closest("[data-run]");
  if (!btn || btn.disabled) return;
  const rig = btn.dataset.run;
  btn.disabled = true;
  state.latestNote = `starting ${rig}…`;
  state.latestBad = false;
  $("#latest-note").textContent = state.latestNote;
  try {
    const r = await fetch("/api/run-latest", { method: "POST",
      headers: { "Content-Type": "application/json" }, body: JSON.stringify({ rig }) });
    // A 404 here is the loopback guard rather than a bug: off this machine the action is
    // not in the server's allowlist at all, so the route does not exist.
    const j = r.status === 404 ? { ok: false, error: "this console does not run builds" }
      : await r.json();
    state.latestNote = j.ok ? j.detail || `${rig} started.` : j.error || `HTTP ${r.status}`;
    state.latestBad = !j.ok;
  } catch (e) {
    state.latestNote = `could not start ${rig} — ${e.message}`;
    state.latestBad = true;
  }
  load(true);
  setTimeout(() => load(false), 2200);
  setTimeout(() => load(false), 6000);
});

function renderEscalations() {
  if (loadingOf("escalations")) return void ($("#escalations").innerHTML = SKEL);
  const items = byNewest(dataOf("escalations", []) || [], ESC_DATE);
  $("#escalations").innerHTML = errNote("escalations") + (items.length ? items.map((e) => {
    const at = ago(pick(e, ESC_DATE));
    return `
    <div class="row">
      <div class="row-main">
        <div class="title wrap">${esc(pick(e, ["title", "summary"], "(untitled)"))}</div>
        <div class="sub"><span class="mono">${esc(pick(e, ["id"]))}</span>${at ? `<span>${esc(at)}</span>` : ""}</div>
      </div>
      <div class="row-side"><span class="badge bad">escalated</span></div>
    </div>`;
  }).join("") : empty("Nothing escalated"));
}

function renderPriority() {
  if (loadingOf("ready")) return void ($("#prio").innerHTML = SKEL);
  const sum = (dataOf("ready", {}) || {}).summary || {};
  const rows = [0, 1, 2, 3, 4].map((p) => ({ p, n: num(sum[`p${p}_count`]) }));
  const max = Math.max(1, ...rows.map((r) => r.n));
  const colors = ["var(--red)", "var(--accent)", "var(--blue)", "var(--faint)", "var(--faint)"];
  $("#prio").innerHTML = rows.some((r) => r.n) ? rows.map((r) => `
    <div class="bar">
      <span class="badge p${r.p}">P${r.p}</span>
      <span class="bar-track"><span class="bar-fill" style="width:${(r.n / max) * 100}%;background:${colors[r.p]}"></span></span>
      <span class="bar-n">${r.n}</span>
    </div>`).join("") : empty("No ready work");
}

/* Recently closed. `close_reason` and `type` ride along on every row of this read and
   were drawn nowhere — and a close reason is routinely the most informative sentence
   anyone in this town writes about a bead. The row carries it clipped to a line and the
   expansion carries it whole, which is the same bargain the Backlog tab's closed
   section makes with the same field. */
function changelogRow(c) {
  const reason = pick(c, ["close_reason", "reason"]);
  const type = pick(c, ["type", "issue_type"]);
  return expandRow("closed", pick(c, ["id"], c.title), {
    main: `
      <span class="title wrap">${esc(c.title)}</span>
      <span class="sub">
        <span class="mono">${esc(pick(c, ["id"]))}</span>
        <span>${esc(c.rig || "")}</span>
        <span>${esc(ago(pick(c, CHANGELOG_DATE)))}</span>
      </span>
      ${reason ? `<span class="bead-reason">${esc(reason)}</span>` : ""}`,
    side: type && type !== "task"
      ? `<span class="badge ${type === "epic" ? "epic" : ""}">${esc(type)}</span>` : "",
    detail: prose("Why it closed", reason) + detailGrid([
      ["Id", pick(c, ["id"]), "mono"],
      ["Rig", c.rig, ""],
      ["Type", type, ""],
      ["Closed", when(pick(c, CHANGELOG_DATE)), ""],
    ]),
  });
}

function renderChangelog() {
  if (loadingOf("changelog")) return void ($("#changelog").innerHTML = SKEL);
  // Sort before the slice — truncating arrival order would drop the newest closures.
  const items = byNewest(dataOf("changelog", []) || [], CHANGELOG_DATE).slice(0, 40);
  paint("#changelog", errNote("changelog")
    + (items.length ? items.map(changelogRow).join("") : empty("Nothing closed yet")));
}
expander("#changelog", renderChangelog);

/* ---------------- work ----------------
   This tab answers "what is happening in this town right now", and no single read
   answers it. Three do, and stitching them is the whole job:

     flight   which beads are in flight        (bd, one call per rig — see flight.py)
     status   which agent each one sits with   (correlated by address — see addrKeys)
     panes    what that agent is doing this second   (the read gc-vy3 introduced)

   Alone each one is a half-answer. `gt status` carries no bead field on an agent,
   `gt ready` drops a bead the moment somebody picks it up, and a pane says a turn is
   in flight without saying what about. Joined they say "Toast holds wp-120, and its
   screen says it is running tests", which is what was asked for. Convoys sit on the
   same tab because they are the town's own answer to "how far along" — the progress
   dimension over the same beads, not a fourth widget.

   The sections read top to bottom as one sentence: what is moving, how far along it
   is, what could be started next. One filter bar drives all three. */

/* An agent's address and a bead's assignee name the same agent and do not spell it
   the same way. `gt status` calls this polecat gastown_console/chrome; the bead on
   its hook says assignee gastown_console/polecats/chrome. Crew runs the other way —
   there the address itself carries the /crew/ segment. So neither spelling is
   canonical: index each side under both its raw form and the form with the role
   segment dropped, and treat a hit on either as a match. */
const ROLE_SEG = new Set(["polecats", "polecat", "crew", "crews", "agents"]);
function addrKeys(addr) {
  const raw = String(addr ?? "").trim().toLowerCase().replace(/\/+$/, "");
  if (!raw) return [];
  const parts = raw.split("/").filter(Boolean);
  const bare = parts.filter((p, i) => !(i > 0 && i < parts.length - 1 && ROLE_SEG.has(p))).join("/");
  return bare && bare !== raw ? [raw, bare] : [raw];
}

/** Beads in flight, newest-first, plus an index from agent address to the beads that
    agent holds. Built once and read by both tabs — the Work tab draws the list, the
    Agents tab looks up its own row — so the two can never disagree. */
function flightModel() {
  const items = byNewest(dataOf("flight", []) || [], FLIGHT_DATE);
  const byAgent = new Map();
  for (const b of items) {
    for (const k of addrKeys(b.assignee)) {
      if (!byAgent.has(k)) byAgent.set(k, []);
      byAgent.get(k).push(b);
    }
  }
  return { items, byAgent };
}

/** What one agent is holding. Both spellings are looked up and the results merged,
    because a town can carry beads filed under each. */
function flightFor(fm, address) {
  const out = [], seen = new Set();
  for (const k of addrKeys(address)) {
    for (const b of fm.byAgent.get(k) || []) {
      if (!seen.has(b.id)) { seen.add(b.id); out.push(b); }
    }
  }
  return out;
}

/** address -> agent, under both spellings, so a bead can find who is holding it. */
function agentIndex(agents) {
  const ix = new Map();
  for (const a of agents) for (const k of addrKeys(a.address)) if (!ix.has(k)) ix.set(k, a);
  return ix;
}
function agentFor(ix, assignee) {
  for (const k of addrKeys(assignee)) { const a = ix.get(k); if (a) return a; }
  return null;
}

/* ---- which beads are actually being worked (gc-sa1) ----

   A BEAD'S STATUS DOES NOT SAY WHETHER ANYBODY IS WORKING IT, and for a long time this
   console drew as if it did. `gt sling` writes `hooked`; the one thing that would write
   `in_progress` afterwards refuses to. polecat_spawn.go calls SetState(StateWorking) the
   moment a session starts, and manager.go's SetState skips the update when the bead is
   already `hooked` — which, on the sling path, it always is. That skip is deliberate
   (gt-zecmc: changing status during spawn conflicted with `gt done`) and the half that
   was meant to compensate — the polecat claiming its own work in `gt prime` — was never
   built. So `in_progress` is reached only when an agent happens to run `bd update` by
   hand, and a lane keyed on status alone reads as an empty town with three polecats
   mid-task. The operator found it by looking at the board and an agent at once.

   It is this town's most expensive failure class again — one fact, three disagreeing
   sources: the bead says hooked, `gt` says working, the pane says thinking (hq-m2p,
   hq-r1e). The console cannot fix the store, and it does not get to invent a status.
   What it has is EVIDENCE, and it already reads it: the agent holding the bead has a
   turn in flight on its own screen (the `panes` read, gc-vy3).

   So a bead is drawn in the lane its stored status names, with exactly one substitution:
   a bead an agent has taken (`hooked`) whose holder is mid-turn is drawn as being worked,
   and whatever draws it says which status the store still holds. Nothing else moves.
   `blocked` outranks liveness, because a blocked bead somebody is poking at is still
   blocked and that is the cell a review needs to find. `open` never moves either: an
   agent being busy is no evidence about a bead nobody took. And the substitution reaches
   only as far as the evidence does — an agent mid-turn holding three hooked beads
   promotes all three, because a pane says a turn is in flight and never says about what.

   Both tabs derive it here, once. Two places deciding what "being worked" means is two
   places to disagree about it, which is the bug this section exists to answer. */

/** The agents and the pane map every liveness question is answered against — the same
    two panels the Agents tab reads, so a bead and the agent holding it can never be
    drawn from different evidence. Cheap enough to build per render. */
const liveWork = () => ({ ix: agentIndex(allAgents(dataOf("status", {}) || {})), ctx: agentCtx() });

/** Who holds a bead and what their screen says. null when nothing holds it; an entry
    with agent:null when the assignee matches no agent the console can see, which is a
    fact worth keeping rather than flattening into "nobody". */
function holder(lw, b) {
  if (!String(b.assignee || "").trim()) return null;
  const agent = agentFor(lw.ix, b.assignee);
  if (!agent) return { agent: null, st: null, note: "", live: false };
  const st = agentState(agent, lw.ctx);
  return { agent, st, note: agentNote(agent, lw.ctx), live: st.key === "working" };
}

/** The one line a row or a card carries about its holder: that agent's own screen, or
    that its assignee matches no agent at all — a gap there would read as "nobody is on
    it", which is the opposite of what an assignee means. */
const holderLine = (h) => (!h ? "" : !h.agent ? "no live session for this assignee"
  : `${h.st.label.toLowerCase()}${h.note ? ` · ${h.note}` : ""}`);

/** The store's own word for a bead, spelled for reading. Every surface that draws a
    derived lane prints this beside it — the console is allowed to say what it thinks is
    happening, and never allowed to stop saying what the store holds. */
const statusWord = (b) => String(b.status || "").toLowerCase().replace(/_/g, " ") || "?";

/** The lane a bead is drawn in: its stored status, or `working` where the evidence above
    says an agent is on it. Stored `in_progress` folds into the same lane because it is
    the same claim, made by the store rather than by the screen. */
function workLane(lw, b) {
  const st = String(b.status || "").toLowerCase();
  if (st === "in_progress") return "working";
  if (st !== "hooked") return st || "?";
  const h = holder(lw, b);
  return h && h.live ? "working" : "hooked";
}

/* The lanes of the Work tab's list, in reading order — what is moving first, what is
   stuck last, where it cannot be missed at the end of a short list. Same keys as the
   board's columns, from the same workLane(), for the same reason. */
const FLIGHT_STATES = [
  { key: "working", label: "Being worked", hint: "an agent has a turn in flight on it", badge: "ok" },
  { key: "hooked",  label: "On a hook",    hint: "slung to an agent, whose screen is quiet", badge: "ok" },
  { key: "blocked", label: "Blocked",      hint: "stalled behind something else", badge: "bad" },
  { key: "other",   label: "In flight",    hint: "neither open nor closed",   badge: "" },
];
const flightState = (lw, b) => FLIGHT_STATES.find((x) => x.key === workLane(lw, b))
  || FLIGHT_STATES[FLIGHT_STATES.length - 1];

/** The one filter bar over the tab. Applied to in-flight beads and ready issues
    alike — they are the same kind of thing at different moments of their life, and a
    filter that hid one but not the other would be lying about the other. */
function matches(o, source) {
  if (state.source !== "all" && source !== state.source) return false;
  if (state.prio !== "all" && String(o.priority) !== state.prio) return false;
  if (!state.q) return true;
  return `${o.id} ${o.title} ${source} ${o.assignee || ""}`.toLowerCase().includes(state.q);
}

$("#work-q").oninput = (e) => { state.q = e.target.value.toLowerCase(); renderWorkView(); };

function renderWorkView() {
  const s = dataOf("status", {}) || {};
  renderWorkChips();
  renderFlight();
  renderQueue();
  renderConvoys(s);
  renderReady();
}

function renderWorkChips() {
  // Sources are a fixed set (town + rigs) with no timestamp of their own, so they get
  // a fixed order, town first. A rig with work in flight or scheduled but nothing ready
  // still owns a chip — otherwise the filter could not reach the rows the tab leads
  // with, and a queued-but-idle rig is exactly the one somebody is filtering down to.
  const ready = dataOf("ready", {}) || {};
  const names = new Set((ready.sources || []).map((s) => s.name).filter(Boolean));
  (dataOf("flight", []) || []).forEach((b) => b.rig && names.add(b.rig));
  ((dataOf("queue", {}) || {}).rigs || []).forEach((b) => b.rig && names.add(b.rig));
  const sources = byKey([...names], (n) => (n === "town" ? "0" : "1" + n));
  $("#work-chips").innerHTML = [["all", "All"], ...sources.map((n) => [n, n])].map(([k, label]) =>
    `<button class="chip ${state.source === k ? "is-active" : ""}" data-src="${esc(k)}">${esc(label)}</button>`).join("")
    + ["all", "1", "2", "3"].map((p) =>
      `<button class="chip ${state.prio === p ? "is-active" : ""}" data-prio="${esc(p)}">${p === "all" ? "Any P" : "P" + p}</button>`).join("");
  $$("#work-chips [data-src]").forEach((b) => (b.onclick = () => { state.source = b.dataset.src; renderWorkView(); }));
  $$("#work-chips [data-prio]").forEach((b) => (b.onclick = () => { state.prio = b.dataset.prio; renderWorkView(); }));
}

/** One bead in flight: what it is, who has it, and — where the agent can be paired
    with a live pane — what that agent's screen says it is doing about it right now.
    The badge is the lane the row was grouped into, which is derived; the stored status
    sits in the sub beside the id. The row is where the two are seen to differ (gc-sa1),
    so it prints both rather than choosing. */
function flightRow(b, lw) {
  const st = flightState(lw, b);
  const h = holder(lw, b);
  // The live line is the point of the row: the agent's own screen, one line of it.
  const live = holderLine(h);
  return `
    <div class="row row-card flight ${h && h.live ? "is-live" : ""}">
      <i class="dot ${h && h.st ? h.st.dot : ""}"></i>
      <div class="row-main">
        <div class="title wrap">${esc(b.title)}</div>
        <div class="sub">
          <span class="mono">${esc(b.id)}</span>
          <span>${esc(statusWord(b))}</span>
          <span>${esc(b.rig || "")}</span>
          <span>${b.assignee ? esc(b.assignee) : "unassigned"}</span>
          <span>${esc(ago(pick(b, FLIGHT_DATE)))}</span>
        </div>
        ${live ? `<div class="flight-live">${esc(live)}</div>` : ""}
      </div>
      <div class="row-side">
        ${b.issue_type && b.issue_type !== "task" ? `<span class="badge ${b.issue_type === "epic" ? "epic" : ""}">${esc(b.issue_type)}</span>` : ""}
        ${b.priority == null ? "" : `<span class="badge p${esc(b.priority)}">P${esc(b.priority)}</span>`}
        <span class="badge ${st.badge}">${esc(st.label)}</span>
      </div>
    </div>`;
}

function renderFlight() {
  if (loadingOf("flight")) return void ($("#flight").innerHTML = SKEL);
  const fm = flightModel();
  const lw = liveWork();
  const items = fm.items.filter((b) => matches(b, b.rig));
  $("#flight-count").textContent = !fm.items.length ? ""
    : items.length === fm.items.length ? `${items.length} in flight`
      : `${items.length} of ${fm.items.length} in flight`;

  // Lane first, so blocked work cannot hide at the bottom of a long list. byNewest
  // ran in flightModel and byKey is stable, so newest-first survives inside a group.
  const ordered = byKey(items, (b) => String(FLIGHT_STATES.indexOf(flightState(lw, b))).padStart(2, "0"));
  const counts = {};
  ordered.forEach((b) => { const k = flightState(lw, b).key; counts[k] = (counts[k] || 0) + 1; });
  let last = null;
  const rows = ordered.map((b) => {
    const st = flightState(lw, b);
    const head = st.key === last ? ""
      : `<div class="group-head">${esc(st.label)} · ${counts[st.key]}
           <span class="group-hint">${esc(st.hint)}</span></div>`;
    last = st.key;
    return head + flightRow(b, lw);
  }).join("");

  $("#flight").innerHTML = errNote("flight") + (ordered.length ? rows
    : empty(fm.items.length ? "Nothing in flight matches that filter" : "Nothing in flight"));
}

/* ---------------- queue ----------------
   What the scheduler is holding but has not slung, and why none of it is moving.

   Deferred dispatch queues work instead of slinging it, and that turns a stalled town
   and a finished one into the same picture: In flight empty, nobody working, no error
   anywhere. So this section leads with a VERDICT and not with a list. The sentence, the
   capacity arithmetic behind it and the reason each item cannot go are all decided by
   the read (queued.py) rather than here — what is wrong with a town is not a
   rendering judgement, and two places deciding it is two places to disagree.

   Nothing here is carried by colour: the verdict is a word in the badge as well as a
   dot, every row's state is a badge that says "Blocked" or "Ready to dispatch", and a
   blocked row names its blocker in text on the row itself. The row clips that line at
   one line and expands onto the whole list of blockers — the first of the three
   recovery shapes CLAUDE.md names, and the reason this is an expandRow(). */

/* verdict -> how it is drawn. Grey is a deliberate state (paused, empty, direct
   dispatch off) exactly as a parked rig is grey: a decision, not a fault. Yellow is
   the town being busy or blocked, which is normal and still worth reading. Red is
   reserved for the one case where something is actually broken.

   `paused` keeps its grey — a pause IS a decision — but it no longer keeps the whole
   badge row to itself. A town can be stopped twice over and used to report only the
   first stop it matched, which was the milder and more reversible one (gc-5x4). The
   read now carries every stop and the state is the WORST of them, so paused-with-no-
   daemon lands on `no-daemon` here and is drawn as the broken thing it is, with both
   stops named beside the headline in words. */
const QUEUE_STATES = {
  dispatching: { dot: "busy", cls: "is-moving" },
  empty: { dot: "done", cls: "is-idle" },
  direct: { dot: "done", cls: "is-idle" },
  paused: { dot: "done", cls: "is-held" },
  "all-blocked": { dot: "warn", cls: "is-held" },
  "no-capacity": { dot: "warn", cls: "is-held" },
  "no-daemon": { dot: "off", cls: "is-stalled" },
};
const queueLook = (q) => QUEUE_STATES[q.state] || { dot: "", cls: "is-idle" };

/* The capacity breakdown, in the order the bead that asked for it named: the two
   numbers that decide whether anything can dispatch, then where the slots went. Every
   one is drawn even at zero — "recovery 0" is as much of the answer as "recovery 6",
   and a row that vanished when it was fine would be a row nobody could learn to read. */
const CAPACITY_FIELDS = [
  ["working", "working"], ["recovery_blocked", "in recovery"],
  ["reservations", "reserved"], ["reusable_idle", "reusable idle"],
  ["pending_mr", "pending MR"],
];

/** The verdict box: what the scheduler is doing, why, and the numbers it decided on.
    Always drawn when the read has landed, whatever the filters say — a filter is a
    question about the list, and this is a statement about the town. */
function queueBanner(q) {
  const look = queueLook(q);
  const cap = q.capacity || {};
  const notes = (q.notes || []).map((n) => `<li>${esc(n)}</li>`).join("");
  return `
    <div class="qstate ${look.cls}" role="group" aria-label="Dispatch state">
      <div class="qstate-head">
        <i class="dot ${look.dot}" aria-hidden="true"></i>
        <strong>${esc(q.headline || "Scheduler")}</strong>
        ${(q.stops || []).map((s) => `<span class="badge bad">${esc(s.what)}</span>`).join("")}
        ${q.last_dispatch_at
          ? `<span class="muted">last dispatch ${esc(ago(q.last_dispatch_at))}</span>` : ""}
      </div>
      <p class="qstate-why">${esc(q.reason || "")}</p>
      ${notes ? `<ul class="qstate-notes">${notes}</ul>` : ""}
      <div class="qstate-caps">
        <span class="stat"><b>${esc(num(cap.free))} of ${esc(num(cap.max))}</b><span>slots free</span></span>
        ${CAPACITY_FIELDS.map(([k, label]) =>
          `<span class="stat"><b>${esc(num(cap[k]))}</b><span>${esc(label)}</span></span>`).join("")}
      </div>
    </div>`;
}

/** "waiting on gc-ebv — Planning loop… (hooked)", on the row itself. The whole point
    of the bead: a blocked item names what is in the way rather than showing a glyph.
    One blocker on the row and the rest under the fold, because the row is one line. */
function blockerLine(it) {
  const bb = it.blocked_by || [];
  if (!bb.length) return it.blocked_note ? `blocked — ${it.blocked_note}` : "";
  const first = bb[0];
  const named = `${first.id}${first.title ? ` — ${first.title}` : ""}`
    + `${first.status ? ` (${first.status})` : ""}`;
  return `waiting on ${named}${bb.length > 1 ? ` · and ${bb.length - 1} more` : ""}`;
}

/** Every blocker, named, under the fold. A closed one is listed rather than hidden: a
    scheduler still holding a bead behind something that has already closed is not
    noise, it is the diagnosis. */
function blockerList(it) {
  const bb = it.blocked_by || [];
  if (!bb.length) return "";
  return `<div class="qblockers">
      <span class="prose-label">Waiting on</span>
      ${bb.map((b) => `
        <div class="row qblocker">
          <span class="row-main">
            <span class="mono">${esc(b.id)}</span>
            <span class="wrap">${esc(b.title || "not carried in this rig's backlog")}</span>
          </span>
          ${b.status ? `<span class="badge ${b.status === "closed" ? "ok" : "warn"}">${esc(b.status)}</span>` : ""}
        </div>`).join("")}
    </div>`;
}

function queueRow(it) {
  const line = blockerLine(it);
  return expandRow("queue", it.id, {
    cls: `queue-item ${it.blocked ? "is-blocked" : ""}`,
    lead: `<i class="dot ${it.blocked ? "warn" : "on"}"></i>`,
    main: `
      <span class="title wrap">${esc(it.title)}</span>
      <span class="sub">
        <span class="mono">${esc(it.id)}</span>
        <span>${esc(it.rig)}</span>
        ${it.assignee ? `<span>${esc(it.assignee)}</span>` : ""}
        ${it.created_at ? `<span>filed ${esc(ago(it.created_at))}</span>` : ""}
      </span>
      ${line ? `<span class="bead-blocked-line">${esc(line)}</span>` : ""}`,
    side: `
      ${it.issue_type && it.issue_type !== "task" ? `<span class="badge ${it.issue_type === "epic" ? "epic" : ""}">${esc(it.issue_type)}</span>` : ""}
      ${it.priority == null ? "" : `<span class="badge p${esc(it.priority)}">P${esc(it.priority)}</span>`}
      <span class="badge ${it.blocked ? "bad" : "ok"}">${it.blocked ? "Blocked" : "Ready to dispatch"}</span>`,
    detail: blockerList(it) + detailGrid([
      ["Bead", it.id, "mono"],
      ["Rig", it.rig, ""],
      ["Stored status", it.status, ""],
      ["Type", it.issue_type, ""],
      ["Priority", it.priority == null ? "" : `P${it.priority}`, ""],
      ["Assignee", it.assignee, ""],
      ["Filed", when(it.created_at), ""],
      ["Last touched", when(it.updated_at), ""],
      ["Why it cannot dispatch", it.blocked ? (it.blocked_note || "") : "", "wrap"],
    ]),
  });
}

function renderQueue() {
  const q = dataOf("queue", null);
  if (loadingOf("queue")) {
    $("#queue-state").innerHTML = "";
    return void ($("#queue").innerHTML = SKEL);
  }
  $("#queue-state").innerHTML = q ? queueBanner(q) : "";
  const blocks = (q?.rigs || []).filter((b) => state.source === "all" || b.rig === state.source);
  const all = (q?.rigs || []).reduce((n, b) => n + b.items.length, 0);
  let shown = 0;

  const html = blocks.map((b) => {
    const items = b.items.filter((it) => matches(it, b.rig));
    if (!items.length) return "";
    shown += items.length;
    return `<div class="group-head">${esc(b.rig)} · ${items.length}
        <span class="group-hint">${esc(`${b.ready} ready · ${b.blocked} blocked`)}</span>
      </div>` + items.map(queueRow).join("");
  }).join("");

  // The count reports the whole queue, not the carried slice: queued.py caps the list
  // it sends and takes the totals from gt's own counters, so a cap can shorten the rows
  // without shortening the number beside the heading.
  const queued = num(q?.totals?.queued);
  $("#queue-count").textContent = !queued ? ""
    : shown === queued ? `${queued} scheduled` : `${shown} of ${queued} scheduled`;
  paint("#queue", errNote("queue") + (html || empty(
    !q ? "The queue has not been read yet"
      : all ? "Nothing scheduled matches that filter"
        : "Nothing is scheduled")));
}
expander("#queue", renderQueue);

/* ---------------- convoys ----------------
   A convoy is the town's own unit of tracked work — an id, the beads it tracks, and
   its own completed/total. The read has been running since it was added and nothing
   drew it. It belongs beside the in-flight list rather than in a tab of its own: the
   list says what is moving, the convoy says how much of the batch is left. */
const convoyKey = (c) => String(pick(c, ["id", "name", "title"], ""));
const convoyDetailId = (key) => `convoy-detail-${key.replace(/[^a-zA-Z0-9]+/g, "-")}`;

function convoyDetail(c, key, ix, ctx) {
  // Outstanding first, closed after — the same reason the in-flight list groups by
  // status. Tracked entries carry no timestamp, so id is the tiebreak.
  const tracked = (Array.isArray(c.tracked) ? c.tracked : []).filter((t) => t && typeof t === "object");
  const rows = byKey(tracked, (t) => `${String(t.status || "").toLowerCase() === "closed" ? "1" : "0"}\u0000${t.id || ""}`)
    .map((t) => {
      const closed = String(t.status || "").toLowerCase() === "closed";
      const agent = closed ? null : agentFor(ix, t.assignee);
      const ast = agent ? agentState(agent, ctx) : null;
      return `
        <div class="row convoy-item">
          <i class="dot ${closed ? "done" : ast ? ast.dot : ""}"></i>
          <div class="row-main">
            <div class="title wrap">${esc(t.title || "(untitled)")}</div>
            <div class="sub">
              <span class="mono">${esc(t.id || "")}</span>
              ${t.assignee ? `<span>${esc(t.assignee)}</span>` : ""}
              ${ast ? `<span>${esc(ast.label.toLowerCase())}</span>` : ""}
            </div>
          </div>
          <div class="row-side"><span class="badge ${closed ? "ok" : ""}">${esc(t.status || "?")}</span></div>
        </div>`;
    }).join("");
  return `<div class="convoy-detail" id="${esc(convoyDetailId(key))}">${rows || empty("Nothing tracked")}</div>`;
}

function convoyRow(c, ix, ctx) {
  const key = convoyKey(c);
  const open = state.convoys.has(key);
  const tracked = Array.isArray(c.tracked) ? c.tracked : [];
  const total = num(c.total) || tracked.length;
  const done = Math.min(num(c.completed), total);
  const closed = String(c.status || "").toLowerCase() === "closed";
  return `
    <div class="convoy">
      <button type="button" class="row convoy-row" data-convoy="${esc(key)}"
              aria-expanded="${open}" aria-controls="${esc(convoyDetailId(key))}">
        <span class="row-main">
          <span class="title">${esc(pick(c, ["title", "name"], "(untitled convoy)"))}</span>
          <span class="sub">
            <span class="mono">${esc(key)}</span>
            <span>${esc(ago(pick(c, CONVOY_DATE)))}</span>
            <span>${done} of ${total} landed</span>
          </span>
          <span class="bar-track"><span class="bar-fill"
            style="width:${total ? Math.round((done / total) * 100) : 0}%;background:${closed ? "var(--green)" : "var(--blue)"}"></span></span>
        </span>
        <span class="row-side">
          <span class="badge ${closed ? "ok" : ""}">${esc(c.status || "open")}</span>
          <svg viewBox="0 0 24 24" class="ico chev" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>
        </span>
      </button>
      ${open ? convoyDetail(c, key, ix, ctx) : ""}
    </div>`;
}

function renderConvoys(s) {
  if (loadingOf("convoys")) return void ($("#convoys").innerHTML = SKEL);
  const raw = dataOf("convoys", []) || [];
  const all = byNewest(Array.isArray(raw) ? raw : (raw.convoys || raw.items || []), CONVOY_DATE);
  // A convoy has no priority and no single rig, so only the text filter can speak to
  // it; the other two chips would silently empty the section instead.
  const items = state.q
    ? all.filter((c) => `${convoyKey(c)} ${pick(c, ["title", "name"], "")} `
      .concat((c.tracked || []).map((t) => `${t.id} ${t.title}`).join(" ")).toLowerCase().includes(state.q))
    : all;
  const ix = agentIndex(allAgents(s));
  const ctx = agentCtx();
  $("#convoy-count").textContent = !all.length ? ""
    : items.length === all.length ? `${all.length} tracked` : `${items.length} of ${all.length}`;

  const focused = document.activeElement?.dataset?.convoy;
  $("#convoys").innerHTML = errNote("convoys") + (items.length
    ? items.map((c) => convoyRow(c, ix, ctx)).join("")
    : empty(all.length ? "No convoy matches that filter" : "No convoys tracked"));
  if (focused) restore($$("#convoys [data-convoy]").find((el) => el.dataset.convoy === focused));
}

// One delegated listener; #convoys is replaced wholesale on every render.
$("#convoys").addEventListener("click", (ev) => {
  const row = ev.target.closest("[data-convoy]");
  if (!row) return;
  if (!state.convoys.delete(row.dataset.convoy)) state.convoys.add(row.dataset.convoy);
  renderConvoys(dataOf("status", {}) || {});
});

/* ---------------- ready ----------------
   Unblocked and open: what could be started, which is a different question from the
   two above and now says so by sitting under its own heading. */
function renderReady() {
  const ready = dataOf("ready", {}) || {};
  const sources = byKey(ready.sources || [], (s) => (s.name === "town" ? "0" : "1" + s.name));
  const html = sources
    .filter((s) => state.source === "all" || s.name === state.source)
    .map((s) => {
      const items = byNewest((s.issues || []).filter((i) => matches(i, s.name)), WORK_DATE);
      if (!items.length) return "";
      return `<div class="group-head">${esc(s.name)} · ${items.length}</div>` + items.map((i) => `
        <div class="row row-card">
          <div class="row-main">
            <div class="title wrap">${esc(i.title)}</div>
            <div class="sub">
              <span class="mono">${esc(i.id)}</span>
              ${i.parent ? `<span>↳ ${esc(i.parent)}</span>` : ""}
              <span>${esc(ago(pick(i, WORK_DATE)))}</span>
            </div>
          </div>
          <div class="row-side">
            ${i.issue_type && i.issue_type !== "task" ? `<span class="badge ${i.issue_type === "epic" ? "epic" : ""}">${esc(i.issue_type)}</span>` : ""}
            <span class="badge p${esc(i.priority)}">P${esc(i.priority)}</span>
          </div>
        </div>`).join("");
    }).join("");

  const total = num((ready.summary || {}).total);
  $("#ready-count").textContent = total ? `${total} unblocked and open` : "";
  $("#work").innerHTML = loadingOf("ready") ? SKEL
    : errNote("ready") + (html || empty(state.q || state.prio !== "all" || state.source !== "all"
      ? "Nothing matches that filter" : "No ready work"));
}

/* ---------------- backlog ----------------
   The Work tab answers "what is happening"; this one answers "what did we plan", and
   they are not the same question asked at different volumes. Everything a ceremony
   reads is structurally absent from the reads the Work tab is built on: `gt ready` is
   unblocked-and-open, so epics with blocked children, everything already picked up and
   all 74 closed beads are excluded by definition rather than by omission.

   So this tab is built on the one read that keeps the structure (see backlog.py), and
   it is laid out as the four questions a ceremony actually asks, in the order it asks
   them:

     Epics       what is the plan, and what sits under each part of it
     Blocked     what is stuck, and behind WHAT — the blocks edges, drawn nowhere until now
     In flight   what is moving right now, and who has it
     Closed      what finished, and why — close_reason, fetched nowhere until now

   The third of those is the `flight` read the Work tab draws (gc-8ho), filtered to
   this tab's rig and rendered by the same flightRow(). It is deliberately not a second
   in-progress read: two answers to "who has what" that could disagree is worse than
   one answer in two places.

   Everything on this tab is agent-authored and untrusted — bead titles, descriptions,
   close reasons and assignee strings alike — so every interpolation goes through
   esc(), and the two prose fields are pre-wrapped rather than parsed. */

const CLOSED_DATE = ["closed_at", "updated_at", "created_at"];
const BEAD_DATE = ["updated_at", "created_at"];
const isClosed = (b) => String(b.status || "").toLowerCase() === "closed";

/** The selected slice of the backlog read, plus the two indexes every section below
    needs: id -> bead, and parent id -> its children. Built once per render so no two
    sections can disagree about the shape of the tree. */
function backlogModel(brig) {
  const rigs = ((dataOf("backlog", {}) || {}).rigs) || [];
  const sel = rigs.filter((r) => brig === "all" || r.rig === brig);
  const items = sel.flatMap((r) => (r.beads || []).map((b) => ({ ...b, rig: r.rig })));
  const byId = new Map(items.map((b) => [b.id, b]));
  // The children actually carried, which is not the same as the children that exist —
  // see `kids` on a parent bead for the true count (backlog.py). This map is what the
  // expansion can draw; that number is what the row is allowed to claim.
  const children = new Map();
  // The blocks edges read the other way: who is waiting on this bead. Nothing stores
  // that direction — `bd` keeps the edge on the blocked bead — so "what does closing
  // this unblock" is only answerable by inverting the map, which the planning pane asks
  // and no list on the Backlog tab does.
  const dependents = new Map();
  for (const b of items) {
    if (b.parent) {
      if (!children.has(b.parent)) children.set(b.parent, []);
      children.get(b.parent).push(b);
    }
    for (const id of b.blocked_by || []) {
      if (!dependents.has(id)) dependents.set(id, []);
      dependents.get(id).push(b);
    }
  }
  return { rigs, sel, items, byId, children, dependents };
}

/** What a bead is waiting on, resolved against the same view. backlog.py pulls every
    blocker into the payload even when a cap would have dropped it, so an id that does
    not resolve here is a genuinely foreign bead — say so rather than drawing a bare
    id and letting the reader assume it is a bug. */
const blockersOf = (m, b) => (b.blocked_by || [])
  .map((id) => m.byId.get(id) || { id, title: "(not in this rig's backlog)", status: "" });

/** Blocked means blocked *now*. An edge to a bead that has already closed is history,
    and counting it leaves work looking stuck forever — the fixture has one of each for
    exactly that reason. `bd`'s stored `blocked` status counts too: it is set by hand
    and carries no edge, so a viewer that only read edges would miss it. */
const unmetOf = (m, b) => blockersOf(m, b).filter((x) => !isClosed(x));
const isBlocked = (m, b) => !isClosed(b)
  && (String(b.status || "").toLowerCase() === "blocked" || unmetOf(m, b).length > 0);

const IN_FLIGHT = new Set(["in_progress", "hooked"]);
const beadDot = (m, b) => (isClosed(b) ? "done" : isBlocked(m, b) ? "off"
  : IN_FLIGHT.has(String(b.status || "").toLowerCase()) ? "busy" : "");

/** The text filter, over the fields a bead is searched by. The query is an argument
    rather than a global because two tabs now draw these beads through their own filter
    box — never called bare from a .filter(), where the index would arrive as `q`. */
const beadMatches = (b, q) => !q
  || `${b.id} ${b.title} ${b.assignee || ""} ${b.issue_type || ""} ${b.rig || ""}`
    .toLowerCase().includes(q);

const beadDetailId = (id) => `bead-detail-${String(id).replace(/[^a-zA-Z0-9]+/g, "-")}`;
const TRUNC = '<div class="bead-trunc">The server clipped this text — run '
  + '<code class="mono">bd show</code> on the id above for the whole thing.</div>';

/** One bead, as every section on this tab draws it — the sections differ only in what
    they put under the fold, because they are one object seen from four angles. A row
    with nothing under the fold is not a button at all: an expander that opens onto an
    empty box is worse than no expander. */
function beadRow(m, b, note, detail) {
  const st = String(b.status || "").toLowerCase();
  const open = state.beads.has(b.id);
  const body = `
    <i class="dot ${beadDot(m, b)}"></i>
    <span class="row-main">
      <span class="title wrap">${esc(b.title)}</span>
      <span class="sub">
        <span class="mono">${esc(b.id)}</span>
        <span>${esc(b.rig || "")}</span>
        ${b.assignee ? `<span>${esc(b.assignee)}</span>` : ""}
        <span>${esc(ago(pick(b, isClosed(b) ? CLOSED_DATE : BEAD_DATE)))}</span>
      </span>
      ${note || ""}
    </span>
    <span class="row-side">
      ${b.issue_type && b.issue_type !== "task"
    ? `<span class="badge ${b.issue_type === "epic" ? "epic" : ""}">${esc(b.issue_type)}</span>` : ""}
      ${b.priority == null ? "" : `<span class="badge p${esc(b.priority)}">P${esc(b.priority)}</span>`}
      <span class="badge ${st === "closed" ? "ok" : st === "blocked" ? "bad" : ""}">${esc(st || "?")}</span>
      ${detail ? '<svg viewBox="0 0 24 24" class="ico chev" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>' : ""}
    </span>`;
  if (!detail) return `<div class="bead"><span class="row bead-row is-flat">${body}</span></div>`;
  return `
    <div class="bead">
      <button type="button" class="row bead-row" data-bead="${esc(b.id)}"
              aria-expanded="${open}" aria-controls="${esc(beadDetailId(b.id))}">${body}</button>
      ${open ? `<div class="bead-detail" id="${esc(beadDetailId(b.id))}">${detail}</div>` : ""}
    </div>`;
}

/** A bead inside somebody else's expansion — a child of an epic, or a blocker. Flat
    and never itself expandable: one level of nesting is a tree, two is a maze. */
function beadLine(m, b) {
  const unmet = unmetOf(m, b);
  return `
    <div class="row bead-child">
      <i class="dot ${beadDot(m, b)}"></i>
      <div class="row-main">
        <div class="title wrap">${esc(b.title)}</div>
        <div class="sub">
          <span class="mono">${esc(b.id)}</span>
          ${b.assignee ? `<span>${esc(b.assignee)}</span>` : ""}
          ${b.updated_at || b.closed_at
    ? `<span>${esc(ago(pick(b, isClosed(b) ? CLOSED_DATE : BEAD_DATE)))}</span>` : ""}
          ${unmet.length ? `<span class="bead-blocked">blocked by ${esc(unmet.map((x) => x.id).join(", "))}</span>` : ""}
        </div>
      </div>
      <div class="row-side">
        ${b.priority == null ? "" : `<span class="badge p${esc(b.priority)}">P${esc(b.priority)}</span>`}
        <span class="badge ${isClosed(b) ? "ok" : String(b.status || "").toLowerCase() === "blocked" ? "bad" : ""}">${esc(b.status || "unknown")}</span>
      </div>
    </div>`;
}

/* ---- the four sections ---- */

/** Anything with children, whatever `bd` calls its type — a plan is made of the edges,
    not of the word "epic", and this town has parents typed feature and decision. */
function renderEpics(m) {
  // `kids` is the server's count over the whole backlog; m.children is what was carried
  // past the caps. The row states the first and draws the second, and says so when they
  // differ — an epic that quietly reported 15 of its 19 children would be wrong in
  // exactly the place a planning session is trusting it.
  const all = m.items.filter((b) => num(b.kids));
  // An epic matches if it matches or any of its children does. Filtering a tree on the
  // parent alone hides the row somebody was searching for inside a collapsed one.
  const hits = all.filter((b) => beadMatches(b, state.bq)
    || (m.children.get(b.id) || []).some((k) => beadMatches(k, state.bq)));
  // Open first, closed after — a finished epic is history, not plan. byNewest runs
  // first and byKey is stable, so newest-first survives inside each group.
  const items = byKey(byNewest(hits, BEAD_DATE), (b) => (isClosed(b) ? "1" : "0"));
  $("#epic-count").textContent = !all.length ? ""
    : items.length === all.length ? `${all.length} with children`
      : `${items.length} of ${all.length}`;
  $("#epics").innerHTML = items.length ? items.map((b) => {
    const total = num(b.kids), done = num(b.kids_closed);
    const drawn = byKey(byNewest(m.children.get(b.id) || [], BEAD_DATE),
      (k) => (isClosed(k) ? "1" : "0"));
    const note = `
      <span class="sub"><span>${total} child${total === 1 ? "" : "ren"} · ${done} closed</span></span>
      <span class="bar-track"><span class="bar-fill"
        style="width:${Math.round((done / total) * 100)}%;background:${done === total ? "var(--green)" : "var(--blue)"}"></span></span>`;
    const short = drawn.length < total
      ? `<div class="bead-trunc">${drawn.length} of ${total} children carried — the rest are older closed ones.</div>` : "";
    const detail = prose("Description", b.desc)
      + drawn.map((k) => beadLine(m, k)).join("") + short + (b.more ? TRUNC : "");
    return beadRow(m, b, note, detail);
  }).join("") : empty(all.length ? "No epic matches that filter" : "Nothing here has children");
}

function renderBlocked(m) {
  const all = m.items.filter((b) => isBlocked(m, b));
  const items = byNewest(all.filter((b) => beadMatches(b, state.bq)), BEAD_DATE);
  $("#blocked-count").textContent = !all.length ? ""
    : items.length === all.length ? `${all.length} stuck` : `${items.length} of ${all.length}`;
  $("#blocked").innerHTML = items.length ? items.map((b) => {
    const unmet = unmetOf(m, b);
    // The whole point of the section is the second half of the sentence, so it is on
    // the row rather than under the fold. The fold carries the blockers themselves.
    const note = `<span class="bead-blocked-line">${unmet.length
      ? `blocked by ${esc(unmet.map((x) => `${x.id} — ${x.title}`).join(" · "))}`
      : "marked blocked by hand — no blocking bead recorded"}</span>`;
    return beadRow(m, b, note, unmet.map((x) => beadLine(m, x)).join(""));
  }).join("") : empty(all.length ? "Nothing blocked matches that filter" : "Nothing is blocked");
}

/** The `flight` read the Work tab draws, narrowed to this tab's rig — not a second
    in-progress read. Two answers to "who has what" that could disagree is strictly
    worse than one answer shown in two places. */
function renderBacklogFlight() {
  if (loadingOf("flight")) return void ($("#backlog-flight").innerHTML = SKEL);
  const fm = flightModel();
  const lw = liveWork();
  const all = fm.items.filter((b) => state.brig === "all" || b.rig === state.brig);
  const items = all.filter((b) => beadMatches(b, state.bq));
  $("#progress-count").textContent = !all.length ? ""
    : items.length === all.length ? `${all.length} in flight` : `${items.length} of ${all.length}`;
  $("#backlog-flight").innerHTML = errNote("flight") + (items.length
    ? items.map((b) => flightRow(b, lw)).join("")
    : empty(all.length ? "Nothing in flight matches that filter" : "Nothing in flight here"));
}

// A retro reads the recent end of the history, not all of it. The server already caps
// what it carries per rig (backlog.MAX_CLOSED); this caps what one screen draws, and
// the Coverage card above says what both dropped.
const CLOSED_ROWS = 40;

function renderClosed(m) {
  const all = byNewest(m.items.filter(isClosed), CLOSED_DATE);
  const hits = all.filter((b) => beadMatches(b, state.bq));
  const items = hits.slice(0, CLOSED_ROWS);
  // The rigs' own totals, not this list's — the panel is showing a window onto them.
  const held = m.sel.reduce((n, r) => n + num(r.closed_total), 0);
  $("#closed-count").textContent = !held ? ""
    : `${items.length} of ${hits.length === all.length ? held : hits.length}`;
  $("#closed").innerHTML = items.length ? items.map((b) => beadRow(
    m, b,
    b.close_reason ? `<span class="bead-reason">${esc(b.close_reason)}</span>` : "",
    prose("Why it closed", b.close_reason) + (b.close_reason && b.more ? TRUNC : ""),
  )).join("") : empty(all.length ? "Nothing closed matches that filter" : "Nothing closed yet");
}

/* ---- the numbers above them ---- */

/* Reading order for the status bars: the pipeline in the shape it actually runs in,
   rather than whatever order the counts came back in. `hooked` is in here because it
   is what `gt sling` sets — see flight.py, it is where most live work sits. */
const STATUS_ORDER = ["open", "hooked", "in_progress", "blocked", "deferred", "closed"];
// Never data-derived: these land inside a style attribute, so the map is the allowlist.
const STATUS_COLOR = {
  open: "var(--blue)", hooked: "var(--green)", in_progress: "var(--green)",
  blocked: "var(--red)", deferred: "var(--faint)", closed: "var(--faint)",
  // Not a stored status and never counted by the bars below: the board's one derived
  // column borrows this table for its rule colour (see BOARD_COLUMNS).
  working: "var(--accent)",
};
const TYPE_COLOR = {
  bug: "var(--red)", epic: "var(--purple)", feature: "var(--green)",
  decision: "var(--accent)", task: "var(--blue)",
};

function sumCounts(rigs, key) {
  const out = {};
  for (const r of rigs) {
    for (const [k, v] of Object.entries(r[key] || {})) out[k] = (out[k] || 0) + num(v);
  }
  return out;
}

function barsHtml(counts, keys, colors) {
  const max = Math.max(1, ...keys.map((k) => counts[k]));
  return keys.map((k) => `
    <div class="bar wide">
      <span class="bar-label">${esc(k)}</span>
      <span class="bar-track"><span class="bar-fill"
        style="width:${(counts[k] / max) * 100}%;background:${colors[k] || "var(--faint)"}"></span></span>
      <span class="bar-n">${counts[k]}</span>
    </div>`).join("");
}

function renderDistribution(m) {
  const st = sumCounts(m.sel, "status");
  const ty = sumCounts(m.sel, "type");
  const stKeys = [...STATUS_ORDER.filter((k) => st[k]),
    ...Object.keys(st).filter((k) => !STATUS_ORDER.includes(k)).sort()];
  const tyKeys = Object.keys(ty).sort((a, b) => ty[b] - ty[a] || (a < b ? -1 : 1));
  $("#backlog-status").innerHTML = stKeys.length
    ? barsHtml(st, stKeys, STATUS_COLOR) : empty("No beads");
  $("#backlog-type").innerHTML = tyKeys.length
    ? barsHtml(ty, tyKeys, TYPE_COLOR) : empty("No beads");
}

/** What was read against what is drawn. A backlog viewer that silently truncated would
    be the same failure as reading the wrong database — an answer that looks complete
    and is not — so the caps are on the page, per rig, whether or not they bit. */
function renderCoverage(m) {
  const shown = m.sel.reduce((n, r) => n + (r.beads || []).length, 0);
  const work = m.sel.reduce((n, r) => n + num(r.work), 0);
  $("#backlog-coverage").textContent = work ? `${shown} of ${work} carried` : "";
  $("#backlog-rigs").innerHTML = errNote("backlog") + (m.rigs.length ? m.rigs.map((r) => `
    <div class="row">
      <div class="row-main">
        <div class="title">${esc(r.rig)}</div>
        <div class="sub">
          <span>${num(r.total)} in the database</span>
          <span>${num(r.work)} work${num(r.total) - num(r.work)
    ? ` · ${num(r.total) - num(r.work)} scaffolding` : ""}</span>
          <span>${num(r.open_total)} not closed · ${num(r.closed_total)} closed</span>
          <span>${(r.beads || []).length} carried to this page</span>
        </div>
      </div>
    </div>`).join("") : empty("No beads repo answered"));
}

/* ---- the map ----

   The one place on this page where markup arrives from the server instead of being
   built here. graph.py draws the epic trees and the blocks graph as SVG and escapes
   every bead title on the way out — read the note at the top of that file before
   touching this, because assigning it through innerHTML is what makes that escaping
   load-bearing rather than decorative. The captions are counts and the rig name goes
   through esc(); the readout below is the one part that interpolates bead values of its
   own, and every one of them is esc()'d for the same reason.

   THE READOUT IS THE RECOVERY PATH FOR EVERY CLIPPED TITLE IN A DIAGRAM. A node is a
   box of fixed pixels and a title is however long somebody typed, so graph.py clips it
   and hangs the whole thing off `<title>` and `aria-label`. A `<title>` is a mouse
   tooltip and this town reads the console on a phone: no hover, no way in (gc-uu8). So
   the nodes are controls — focus one or tap one and it is spelled out in full in a bar
   above the diagrams, with its status, its assignee and what it is waiting on.

   ONE TAB STOP PER DIAGRAM, ARROWS INSIDE IT. Twelve epics of sixty children is 720 tab
   stops between the filter box and the lists below, which is not "keyboard accessible",
   it is a keyboard trap with an exit. So each figure holds a single stop and the arrow
   keys (and Home/End) walk the beads inside it — the roving-tabindex pattern, the same
   bargain a toolbar or a grid makes. The bar says so in words, because a keyboard
   affordance nobody is told about is not one. */

const MAP_HINT = "Tap a bead in a diagram to read it in full — "
  + "or tab into one and walk it with the arrow keys.";

const readHtml = () => `<div class="fig-read" id="map-read">
  <span class="muted">${esc(MAP_HINT)}</span></div>`;

/** One node, spelled out: the whole id and the whole title, plus the things the drawing
    says in shape and colour. Falls back to the node's own `<title>` — which carries the
    same two strings — for a bead the current filter's model cannot resolve. */
function paintRead(node) {
  const box = $("#map-read");
  if (!box) return;
  const m = backlogModel(state.brig);
  const b = m.byId.get(node.dataset.node);
  box.classList.add("is-on");
  if (!b) {
    box.textContent = node.querySelector("title")?.textContent || node.dataset.node || "";
    return;
  }
  const unmet = unmetOf(m, b);
  box.innerHTML = `
    <i class="dot ${beadDot(m, b)}" aria-hidden="true"></i>
    <span class="mono">${esc(b.id)}</span>
    <span class="fig-read-title">${esc(b.title)}</span>
    ${b.assignee ? `<span class="muted">${esc(b.assignee)}</span>` : ""}
    ${b.priority == null ? "" : `<span class="badge p${esc(b.priority)}">P${esc(b.priority)}</span>`}
    <span class="badge ${isClosed(b) ? "ok" : isBlocked(m, b) ? "bad" : ""}">${
  esc(String(b.status || "unknown").toLowerCase())}</span>
    ${unmet.length ? `<span class="bead-blocked">blocked by ${
  esc(unmet.map((x) => `${x.id} — ${x.title}`).join(" · "))}</span>` : ""}`;
}

/** The nodes of the diagram a node belongs to, in drawing order — which is reading
    order in both pictures: an epic then its children down the column, and the blocks
    graph column by column. */
const mapNodes = (node) => $$(".gn", node.ownerSVGElement || node);

/** One stop per figure. Re-run after every rewrite of #map, because the tabindex lives
    in the markup and the markup is thrown away wholesale. */
function mapRoving(root) {
  $$(".fig-svg", root).forEach((svg) =>
    $$(".gn", svg).forEach((n, i) => n.setAttribute("tabindex", i ? "-1" : "0")));
}

/** Focus follows the arrow keys, and the stop follows focus — otherwise tabbing back
    into a diagram would land on its first bead rather than where the reader left. */
function mapFocus(node) {
  mapNodes(node).forEach((n) => n.setAttribute("tabindex", n === node ? "0" : "-1"));
  paintRead(node);
}

const MAP_STEP = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 };

$("#map").addEventListener("focusin", (ev) => {
  const node = ev.target.closest?.(".gn");
  if (node) mapFocus(node);
});
// Tapping is the whole point on a phone, and a tap does not focus a non-form element on
// its own everywhere — so focus is moved by hand and focusin does the painting.
$("#map").addEventListener("click", (ev) => {
  const node = ev.target.closest?.(".gn");
  if (node) node.focus();
});
$("#map").addEventListener("keydown", (ev) => {
  const node = ev.target.closest?.(".gn");
  if (!node) return;
  if (ev.key === "Enter" || ev.key === " ") return void (ev.preventDefault(), paintRead(node));
  const nodes = mapNodes(node);
  const at = nodes.indexOf(node);
  const to = MAP_STEP[ev.key] ? at + MAP_STEP[ev.key]
    : ev.key === "Home" ? 0 : ev.key === "End" ? nodes.length - 1 : null;
  if (to == null) return;
  ev.preventDefault();
  nodes[Math.max(0, Math.min(nodes.length - 1, to))].focus();
});

const LEGEND = [["g-open", "open"], ["g-live", "in flight"], ["g-block", "blocked"],
  ["g-done", "closed"], ["g-cross", "leaves its epic"]];

const legendHtml = () => `<div class="fig-key">${LEGEND
  .map(([k, l]) => `<span class="key ${k}">${esc(l)}</span>`).join("")}</div>`;

function figure(title, note, svg) {
  return `<figure class="fig">
    <figcaption class="fig-head"><h3>${esc(title)}</h3><span class="muted">${esc(note)}</span></figcaption>
    <div class="fig-scroll">${svg}</div>
  </figure>`;
}

/** Every selected rig's pictures: its dependency graph first, because the chains are
    the thing no list on this page can show, then one tree per open epic, biggest first.
    The text filter applies — an epic is drawn if it or any child matches — so the map
    narrows with the lists rather than sitting there contradicting them. */
function renderMap(m) {
  if (loadingOf("backlog")) {
    state.mapHtml = "";     // so the first real draw is never mistaken for a no-op
    return void ($("#map").innerHTML = SKEL);
  }
  const blocks = [], trees = [];
  for (const r of m.sel) {
    const g = r.graphs || {};
    const kids = (id) => (m.children.get(id) || []);
    if (g.blocks) {
      // Drawn whole, and drawn even while the filter is on: the server laid this one
      // out over every edge in the rig and a half of a dependency graph is not a
      // smaller dependency graph. The caption says so rather than letting it look
      // filtered.
      blocks.push(figure(`${r.rig} · dependencies`,
        [`${g.blocks.edges} blocks edges over ${g.blocks.nodes} beads`,
          `${g.blocks.depth} deep`,
          g.blocks.met ? `${g.blocks.met} already met` : "",
          g.blocks.cross ? `${g.blocks.cross} leaving an epic` : "none leave an epic",
          g.blocks.trimmed ? `${g.blocks.trimmed} trimmed` : "",
          state.bq ? "whole rig — not filtered" : ""].filter(Boolean).join(" · "),
        g.blocks.svg));
    }
    for (const e of g.epics || []) {
      const bead = m.byId.get(e.id);
      if (state.bq && !(bead && beadMatches(bead, state.bq))
        && !kids(e.id).some((k) => beadMatches(k, state.bq))) continue;
      trees.push(figure(`${r.rig} · ${e.id}`,
        [`${e.kids} children`, e.drawn < e.kids ? `${e.drawn} drawn` : "",
          e.blocked ? `${e.blocked} blocked` : "nothing blocked"].filter(Boolean).join(" · "),
        e.svg));
    }
  }
  const total = m.sel.reduce((n, r) => n + num((r.graphs || {}).epics_total), 0);
  $("#map-count").textContent = !total ? ""
    : trees.length === total ? `${total} open epic${total === 1 ? "" : "s"}`
      : `${trees.length} of ${total} open epics`;
  const drawn = blocks.join("") + trees.join("");
  const html = drawn ? readHtml() + legendHtml() + drawn
    : empty(total ? "Nothing in the map matches that filter"
      : "Nothing here has children or dependencies to draw");
  // These are the largest subtrees on the page and they scroll sideways inside their
  // own boxes, so rewriting them on every 8s poll would throw away the operator's
  // scroll position mid-read. The pictures only change when the backlog read does.
  if (html !== state.mapHtml) {
    // A rewrite is rare, but it must not drop the reader out of the diagram they are
    // reading — the same bargain the bead rows below make with document.activeElement.
    const focused = document.activeElement?.dataset?.node;
    state.mapHtml = html;
    const el = $("#map");
    el.innerHTML = html;
    mapRoving(el);
    if (focused) restore($$("#map .gn").find((n) => n.dataset.node === focused));
  }
}

function renderBacklog() {
  if (loadingOf("backlog")) {
    ["#epics", "#blocked", "#closed", "#backlog-rigs"].forEach((s) => ($(s).innerHTML = SKEL));
    return;
  }
  const rigs = ((dataOf("backlog", {}) || {}).rigs) || [];
  // The selected rig can vanish under the tab — unregistered, parked out of the status
  // read, or a repo that stopped answering. Fall back rather than draw an empty page.
  if (state.brig !== "all" && !rigs.some((r) => r.rig === state.brig)) state.brig = "all";
  const m = backlogModel(state.brig);
  // The 8s auto-refresh rebuilds these subtrees; expansion lives in state.beads so it
  // survives, and the focused row is restored so keyboard focus does not jump to <body>.
  const focused = document.activeElement?.dataset?.bead;
  renderBacklogChips(m);
  renderBacklogKpis(m);
  renderDistribution(m);
  renderCoverage(m);
  renderMap(m);
  renderEpics(m);
  renderBlocked(m);
  renderBacklogFlight();
  renderClosed(m);
  if (focused) restore($$("#view-backlog [data-bead]").find((el) => el.dataset.bead === focused));
}

function renderBacklogChips(m) {
  const names = byKey(m.rigs.map((r) => r.rig), (n) => (n === "town" ? "0" : "1" + n));
  $("#backlog-chips").innerHTML = [["all", "All rigs"], ...names.map((n) => [n, n])]
    .map(([k, label]) => `<button class="chip ${state.brig === k ? "is-active" : ""}"
      data-brig="${esc(k)}">${esc(label)}</button>`).join("");
  $$("#backlog-chips [data-brig]").forEach((b) =>
    (b.onclick = () => { state.brig = b.dataset.brig; renderBacklog(); }));
}

function renderBacklogKpis(m) {
  const st = sumCounts(m.sel, "status");
  const total = m.sel.reduce((n, r) => n + num(r.total), 0);
  const work = m.sel.reduce((n, r) => n + num(r.work), 0);
  const closed = m.sel.reduce((n, r) => n + num(r.closed_total), 0);
  // Neither open nor closed, counted off the rig's own totals rather than off the
  // capped list, so it agrees with the bars beside it.
  const moving = Object.entries(st)
    .filter(([k]) => k !== "open" && k !== "closed").reduce((n, [, v]) => n + v, 0);
  const blocked = m.items.filter((b) => isBlocked(m, b)).length;
  const epics = m.items.filter((b) => !isClosed(b) && num(b.kids)).length;
  const cards = [
    { v: total, l: "Beads", sub: `${work} work${total - work ? ` · ${total - work} scaffolding` : ""}` },
    { v: num(st.open), l: "Open", sub: "filed, not started" },
    { v: moving, l: "Not open, not closed", cls: moving ? "good" : "", sub: "hooked, in progress or blocked" },
    { v: blocked, l: "Blocked", cls: blocked ? "alert" : "", sub: blocked ? "waiting on another bead" : "nothing is stuck" },
    { v: epics, l: "Open epics", sub: "parents with children" },
    { v: closed, l: "Closed", sub: "the history below" },
  ];
  $("#backlog-kpis").innerHTML = cards.map((c) => `
    <div class="kpi ${c.cls || ""}">
      <div class="kpi-value">${esc(c.v)}</div>
      <div class="kpi-label">${esc(c.l)}</div>
      <div class="kpi-sub muted">${esc(c.sub || "")}</div>
    </div>`).join("");
}

$("#backlog-q").oninput = (e) => { state.bq = e.target.value.toLowerCase(); renderBacklog(); };

// One delegated listener; every section under #view-backlog is replaced wholesale on
// each render, so per-row handlers would not survive.
$("#view-backlog").addEventListener("click", (ev) => {
  const row = ev.target.closest("[data-bead]");
  if (!row) return;
  if (!state.beads.delete(row.dataset.bead)) state.beads.add(row.dataset.bead);
  renderBacklog();
});

/* ---------------- board ----------------
   The same beads again, and the third question about them. The Work tab asks what is
   happening, the Backlog tab asks what was planned, and both answer in lists — which is
   the wrong shape for the question a review actually opens with, "where is everything".
   A list can only be sorted by one thing at a time; a board shows the state machine at
   once, and the interesting cells are the ones nobody has to scroll to find.

   FOUR THINGS ARE DELIBERATE HERE.

   Columns are beads' OWN statuses, with ONE derived exception that is named as such.
   The store has open / hooked / in_progress / blocked / deferred / closed and every one
   of them means something the town set; a console that invented "To do / Doing / Done"
   over the top would be a second spelling of a fact that already has one, which is the
   failure class gc-5u3 was filed to avoid. Anything this town uses that the table below
   does not name gets a column of its own rather than being folded into "other".

   The exception is "Being worked", and it is there because the status it replaces was a
   lie by omission. Nothing on the sling path ever writes `in_progress` — see the long
   note in the work section above (gc-sa1) — so a column keyed on it stood permanently
   empty while polecats worked in plain sight, and every bead they were working sat in
   "On a hook" beside the ones nobody had started. That is not the store being drawn
   faithfully; it is one fact with three disagreeing sources and the board picking the
   only one that never moves. So the column is fed by workLane(): stored `in_progress`,
   plus a hooked bead whose agent has a turn in flight on its own screen. It is not a
   vocabulary over the statuses — every other column is still exactly its status, the
   substitution is one rule in one function shared with the Work tab, and every card
   that moved prints the status the store still holds, on the card, in words.

   BLOCKED IS ALWAYS A COLUMN, even when it is empty. It is the thing a ceremony most
   needs and the thing the Work tab structurally cannot show — `gt ready` is
   unblocked-and-open by definition — so it does not get to be absent on a good day and
   appear on a bad one. Same for open, being worked and closed: the four corners of the
   machine are fixed, so the shape of the board means something across rigs and days.

   Swimlanes are the parent-child edges, one lane per parent that has a card on the
   board. Nothing is grouped by anything the console decided — a lane exists because
   somebody filed those beads under that epic. The biggest epic in this town has 19
   children; a lane is a grid rather than a row of stacks so 19 spreads across six
   columns instead of into one very long one, and each cell still holds only a screenful
   before it says how many it is not showing.

   BLOCKED-BY IS ON THE CARD, not behind it. A card that cannot move says what is
   holding it, in the column, without being opened — that sentence is the entire reason
   the blocked column is worth having, and putting it under a fold would mean the board
   showed you the problem and hid the cause.

   The pane is the focused half, and it is a docked panel rather than the inline
   expansion the Backlog tab uses (gc-6gp). Same idea, different room: a column is 200px
   wide and the fields the pane exists for — gathered context, proposed plan, acceptance
   criteria — are paragraphs. Expanding one inside a column would either reflow the whole
   board on every click or render prose in a 200px gutter. It is docked, not modal:
   no overlay, no scrim, no focus trap, the board stays live and legible beside it, and
   on a narrow screen it simply stacks underneath. Read-only, like everything else here
   — the pane shows the plan, and approving one is somebody else's bead (gc-dzd).

   Its prose does not come from the snapshot. See backlog.py: carrying four long fields
   for every bead would have doubled the panel every poll for a pane that reads one, so
   the backlog refresh keeps them beside the panel and `GET /api/bead` hands over the one
   that is open. Everything else on this tab is the cached `backlog` panel, unchanged. */

/* Reading order is the order work moves in, which is not the order `bd` lists statuses.
   The four in ALWAYS are drawn whether or not anything is in them — see above. Every key
   here is a stored status except `working`, which is workLane()'s one substitution and
   says so in its hint: a column the operator has to trust is a column that has to
   declare where it got its answer. */
const BOARD_COLUMNS = [
  { key: "open",     label: "Open",         hint: "filed, nobody on it" },
  { key: "hooked",   label: "On a hook",    hint: "slung to an agent, whose screen is quiet" },
  { key: "working",  label: "Being worked", hint: "an agent's screen says it has a turn in flight" },
  { key: "blocked",  label: "Blocked",      hint: "cannot move until something else does" },
  { key: "deferred", label: "Deferred",     hint: "parked on purpose" },
  { key: "closed",   label: "Closed",       hint: "finished" },
];
const BOARD_ALWAYS = new Set(["open", "working", "blocked", "closed"]);
// Per cell, before it stops drawing and says how many it is holding back. A 19-child
// epic must not turn one column into a page of its own.
const BOARD_CARDS = 8;
/* Two identifiers name a card — a rig and a bead id — and they travel differently.
   In state they are one key; in markup they are two data attributes, because a
   separator inside an attribute is a bug waiting for the first id that contains it, and
   the obvious separator is worse than that: the HTML parser rewrites a NUL in an
   attribute value to U+FFFD, so a key built with one would not survive the round trip
   at all. JSON is the key here — no separator to collide with, and printable, which
   this file has already paid for once (gc-53s). */
const key2 = (rig, id) => JSON.stringify([rig || "", id]);
const boardKey = (b) => key2(b.rig, b.id);
const selKey = () => (state.sel ? key2(state.sel.rig, state.sel.id) : "");
const cardAttrs = (b) => `data-card="${esc(b.id)}" data-rig="${esc(b.rig || "")}"`;
const beadStatus = (b) => String(b.status || "").toLowerCase() || "?";

/** The columns this board draws: the four fixed ones, the rest of the known order where
    the beads use it, and then anything else the store came back with — a status the
    console has never heard of is a column, not a silent omission. Read off the lanes the
    cards will actually be placed in, so the column set and the placement can never
    disagree about a status this table does not name. */
function boardColumns(lw, cards) {
  const seen = new Set(cards.map((b) => workLane(lw, b)));
  const known = BOARD_COLUMNS.filter((c) => BOARD_ALWAYS.has(c.key) || seen.has(c.key));
  const extra = [...seen].filter((k) => !BOARD_COLUMNS.some((c) => c.key === k)).sort()
    .map((k) => ({ key: k, label: k, hint: "a status this console does not name" }));
  return [...known, ...extra];
}

/** One card. Everything on it is either structure the panel carries or a sentence the
    column would be useless without — the blocked line especially, which is the half of
    "blocked" that a status word alone never says. */
function boardCard(m, b, lw) {
  const unmet = unmetOf(m, b);
  const sel = selKey() === boardKey(b);
  const hand = !unmet.length && beadStatus(b) === "blocked";
  const kids = num(b.kids);
  // The two facts the "Being worked" column is made of, on the card that column moved:
  // the status the store still holds, and the agent screen that says otherwise. A card
  // that moved without saying why would be exactly the invented vocabulary this board
  // refuses (gc-sa1). Elsewhere the line appears only when it contradicts the column —
  // a bead held by an assignee no agent answers to is not "on a hook" in any useful
  // sense, and that is the shape a stalled sling leaves behind.
  const h = holder(lw, b);
  const said = holderLine(h);
  const worked = workLane(lw, b) === "working";
  const live = worked ? `stored ${statusWord(b)} · ${said || "unassigned"}`
    : h && !h.agent ? said : "";
  // Badges on their own line, the id down in the sub with the rest of the metadata —
  // the convention every other row in this app already follows, and the one a 200px
  // column forces anyway: this town's ids run to 23 characters, so an id sharing the top
  // line with two badges takes three lines of a card to say nothing the title does not.
  const tags = [
    b.plan ? '<span class="bcard-plan" title="carries a design or acceptance criteria">plan</span>' : "",
    b.issue_type && b.issue_type !== "task"
      ? `<span class="badge ${b.issue_type === "epic" ? "epic" : ""}">${esc(b.issue_type)}</span>` : "",
    b.priority == null ? "" : `<span class="badge p${esc(b.priority)}">P${esc(b.priority)}</span>`,
  ].filter(Boolean).join("");
  return `
    <button type="button" class="bcard ${isClosed(b) ? "is-done" : ""} ${sel ? "is-sel" : ""} ${worked ? "is-live" : ""}"
            ${cardAttrs(b)} aria-pressed="${sel}">
      ${tags ? `<span class="bcard-tags">${tags}</span>` : ""}
      <span class="bcard-title">${esc(b.title)}</span>
      <span class="bcard-sub">
        <span class="mono bcard-id">${esc(b.id)}</span>
        ${b.assignee ? `<span class="bcard-who">${esc(b.assignee)}</span>` : ""}
        <span>${esc(ago(pick(b, isClosed(b) ? CLOSED_DATE : BEAD_DATE)))}</span>
      </span>
      ${live ? `<span class="bcard-live">${esc(live)}</span>` : ""}
      ${kids ? `<span class="bcard-kids">${num(b.kids_closed)} of ${kids} children closed</span>` : ""}
      ${unmet.length ? `<span class="bcard-blocked">blocked by ${
    esc(unmet.map((x) => x.id).join(", "))}</span>` : ""}
      ${hand ? '<span class="bcard-blocked">marked blocked by hand — no blocking bead</span>' : ""}
    </button>`;
}

/** One lane's cell in one column. The cap is per cell rather than per lane so a crowded
    column cannot bury a quiet one beside it, and what it holds back is stated. */
function boardCell(m, lane, col, cards, lw) {
  const open = state.boardMore.has(key2(lane, col.key));
  const drawn = open ? cards : cards.slice(0, BOARD_CARDS);
  const rest = cards.length - drawn.length;
  return `<div class="bcol ${cards.length ? "" : "is-empty"}">
    ${drawn.map((b) => boardCard(m, b, lw)).join("")}
    ${rest > 0 || (open && cards.length > BOARD_CARDS)
    ? `<button type="button" class="bcol-more" data-more="${esc(col.key)}"
               data-more-lane="${esc(lane)}">${
      rest > 0 ? `+${rest} more` : "show fewer"}</button>` : ""}
  </div>`;
}

/** One swimlane: an epic across the top, its cards in the columns below. Two controls
    side by side for the same reason an agent row has two — collapsing a lane and reading
    its plan are different intentions, and buttons do not nest. Both are content-sized
    and pinned to the left edge: a lane is as wide as the whole board, so anything that
    floated to its right-hand end would be off screen exactly when somebody has scrolled
    out to the columns that made them want it. */
function laneHead(m, head, cards) {
  const collapsed = state.lanes.has(head.id);
  const total = num(head.kids), done = num(head.kids_closed);
  const sel = selKey() === boardKey(head);
  return `
    <div class="lane-bar">
      <button type="button" class="lane-toggle" data-lane="${esc(head.id)}"
              aria-expanded="${!collapsed}"
              aria-label="${collapsed ? "Expand" : "Collapse"} this epic">
        <svg viewBox="0 0 24 24" class="ico chev" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>
      </button>
      <button type="button" class="lane-head ${sel ? "is-on" : ""}" ${cardAttrs(head)}
              aria-pressed="${sel}" title="Open this epic in the planning pane">
        <span class="lane-main">
          <span class="lane-title">${esc(head.title)}</span>
          <span class="sub">
            <span class="mono">${esc(head.id)}</span>
            <span>${esc(head.rig || "")}</span>
            <span class="badge ${isClosed(head) ? "ok" : beadStatus(head) === "blocked" ? "bad" : ""}">${esc(beadStatus(head))}</span>
            <span>${cards.length} on the board${total ? ` · ${done} of ${total} closed` : ""}</span>
            ${head.parent ? `<span class="mono">↳ under ${esc(head.parent)}</span>` : ""}
          </span>
          ${total ? `<span class="bar-track lane-bar-track"><span class="bar-fill"
            style="width:${Math.round((done / total) * 100)}%;background:${
  done === total ? "var(--green)" : "var(--blue)"}"></span></span>` : ""}
        </span>
      </button>
    </div>`;
}

/** The board, as lanes over one shared set of columns. Every grid below uses the same
    template, so the tracks line up down the page and one horizontal scroll moves all of
    them — which is why the columns are named once at the top rather than per lane. */
function boardHtml(m, lanes, cols, lw) {
  const style = `--bn:${cols.length}`;
  // The column rule is coloured off the same allowlist the distribution bars use — the
  // value lands inside a style attribute, so it is never data-derived.
  // The hint is printed, not hung off `title=`: what "hooked" means is the reason the
  // column is worth reading, and a tooltip says it to a mouse and to nobody else — no
  // phone, no keyboard, no screen reader (gc-uu8). It is one line, once, at the top of
  // the board, which is what the Work tab's `.group-hint` already pays for its states.
  const head = `<div class="board-row board-head" style="${style}">${cols.map((c) => `
    <div class="bcol-head" style="border-bottom-color:${STATUS_COLOR[c.key] || "var(--border)"}">
      <span class="bcol-top">
        <span class="bcol-label">${esc(c.label)}</span>
        <span class="bcol-n">${lanes.reduce((n, l) => n + (l.cols.get(c.key) || []).length, 0)}</span>
      </span>
      <span class="bcol-hint">${esc(c.hint)}</span>
    </div>`).join("")}</div>`;
  const body = lanes.map((l) => {
    const collapsed = l.head && state.lanes.has(l.head.id);
    const cells = collapsed ? "" : `<div class="board-row lane-cols" style="${style}">${
      cols.map((c) => boardCell(m, l.id, c, l.cols.get(c.key) || [], lw)).join("")}</div>`;
    const bar = l.head ? laneHead(m, l.head, l.cards)
      : lanes.length > 1 ? `<div class="lane-bar"><div class="lane-loose muted">
          Under no epic · ${l.cards.length}</div></div>` : "";
    return `<section class="lane">${bar}${cells}</section>`;
  }).join("");
  return `<div class="board-inner">${head}${body}</div>`;
}

/** Which beads are on the board, and how they fall into lanes. A parent heads a lane
    because one of its children is on the board — never because it is typed "epic", the
    same rule the Epics section uses, since this town has parents typed feature and
    decision. A lane head is not also a card in its own lane. */
function boardModel(m, lw) {
  const inRig = m.items.filter((b) => state.boardRig === "all" || b.rig === state.boardRig);
  const shown = inRig.filter((b) => beadMatches(b, state.boardq));
  // A lane head is not a card in its own lane, so the number of cards is smaller than
  // the number of beads whether or not anything is filtered. Counted the same way on
  // both sides for that reason — "36 of 38" when nothing is filtered would read as a
  // filter that is on, which is the one thing the count is there to tell you about.
  const split = (rows) => {
    const laneIds = state.boardFlat ? new Set()
      : new Set(rows.map((b) => b.parent).filter((p) => p && m.byId.has(p)));
    return { laneIds, cards: rows.filter((b) => !laneIds.has(b.id)) };
  };
  const { laneIds, cards } = split(shown);
  const total = shown.length === inRig.length ? cards.length : split(inRig).cards.length;

  const buckets = new Map([["", []]]);
  for (const b of cards) {
    const key = laneIds.has(b.parent) ? b.parent : "";
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(b);
  }
  const order = (b) => `${isClosed(b) ? "1" : "0"} ${String(9999 - num(b.kids)).padStart(5, "0")} ${b.id}`;
  const lanes = byKey([...buckets.keys()].filter(Boolean).map((id) => ({ id, head: m.byId.get(id) })),
    (l) => order(l.head)).map((l) => ({ ...l, cards: buckets.get(l.id) }));
  // Loose beads last: they are what has not been placed in a plan, which is a useful
  // thing to see at the bottom and a useless thing to lead with.
  if (buckets.get("").length || !lanes.length) lanes.push({ id: "", head: null, cards: buckets.get("") });

  for (const l of lanes) {
    l.cols = new Map();
    for (const b of byNewest(l.cards, BEAD_DATE)) {
      const k = workLane(lw, b);
      if (!l.cols.has(k)) l.cols.set(k, []);
      l.cols.get(k).push(b);
    }
  }
  return { shown, cards, total, lanes };
}

function renderBoard() {
  const full = backlogModel("all");
  // The pill counts the whole town, not the chip selection — blocked work is the thing
  // this tab exists to surface, and a count that moved when you filtered would be
  // reporting the filter. It is also the one number the Work tab structurally cannot
  // show, which is why it rides on the tab rather than inside it.
  const stuck = full.items.filter((b) => isBlocked(full, b)).length;
  const pill = $("#pill-board");
  pill.textContent = stuck;
  pill.classList.toggle("hot", stuck > 0);

  renderBoardChips(full);
  if (loadingOf("backlog")) {
    $("#board").innerHTML = SKEL;
    $("#board-meta").textContent = "";
    paintPane(full);
    return;
  }
  // The selected rig can vanish under the tab, the same way it can under the Backlog
  // tab — unregistered, parked out of the status read, or a repo that stopped answering.
  if (state.boardRig !== "all" && !full.rigs.some((r) => r.rig === state.boardRig)) {
    state.boardRig = "all";
    renderBoardChips(full);
  }
  const lw = liveWork();
  const bm = boardModel(full, lw);
  const cols = boardColumns(lw, bm.cards);
  const blocked = bm.cards.filter((b) => isBlocked(full, b)).length;
  const laneCount = bm.lanes.filter((l) => l.head).length;
  const filtered = bm.cards.length !== bm.total;
  $("#board-meta").textContent = [
    `${filtered ? `${bm.cards.length} of ${bm.total}` : bm.cards.length} card${
      (filtered ? bm.total : bm.cards.length) === 1 ? "" : "s"}`,
    // Meaningless with swimlanes off, and a "0 epics" beside "swimlanes off" reads as
    // a town with no plan rather than as a board that was asked not to draw them.
    state.boardFlat ? "swimlanes off" : `${laneCount} epic${laneCount === 1 ? "" : "s"}`,
    blocked ? `${blocked} blocked` : "nothing blocked",
    state.sel ? "" : "pick a card to read its plan",
  ].filter(Boolean).join(" · ");

  // The board scrolls in both directions and is rebuilt by the 8s poll, so its scroll
  // position and the focused card are saved across the rewrite — otherwise reading a
  // lane on the right-hand columns is impossible while auto-refresh is on.
  const el = $("#board");
  const keep = { l: el.scrollLeft, t: el.scrollTop };
  const focused = document.activeElement?.dataset;
  const want = focused?.card || focused?.lane || focused?.more;
  el.innerHTML = errNote("backlog") + (bm.cards.length ? boardHtml(full, bm.lanes, cols, lw)
    : empty(bm.total ? "No card matches that filter" : "No backlog has been read yet"));
  el.scrollLeft = keep.l;
  el.scrollTop = keep.t;
  if (want) {
    restore($$("#board [data-card], #board [data-lane], #board [data-more]")
      .find((n) => (n.dataset.card || n.dataset.lane || n.dataset.more) === want));
  }
  paintPane(full);
}

function renderBoardChips(m) {
  const names = byKey(m.rigs.map((r) => r.rig), (n) => (n === "town" ? "0" : "1" + n));
  $("#board-chips").innerHTML = [["all", "All rigs"], ...names.map((n) => [n, n])]
    .map(([k, label]) => `<button class="chip ${state.boardRig === k ? "is-active" : ""}"
      data-brrig="${esc(k)}">${esc(label)}</button>`).join("")
    + `<button class="chip ${state.boardFlat ? "" : "is-active"}" data-lanes="on">Swimlanes</button>`
    + `<button class="chip ${state.boardFlat ? "is-active" : ""}" data-lanes="off">Flat</button>`;
  $$("#board-chips [data-brrig]").forEach((b) =>
    (b.onclick = () => { state.boardRig = b.dataset.brrig; renderBoard(); }));
  $$("#board-chips [data-lanes]").forEach((b) =>
    (b.onclick = () => { state.boardFlat = b.dataset.lanes === "off"; renderBoard(); }));
}

/* ---- the planning pane ---- */

/** A list of other beads the pane points at — what this one waits on, what waits on it,
    what sits under it. Each row selects that bead, so the pane walks the graph the card
    only names. A blocker backlog.py could not resolve is drawn as text rather than as a
    link: there is nothing to open. */
function paneRefs(m, label, hint, rows) {
  if (!rows.length) return "";
  return `<div class="pane-refs">
    <div class="pane-label">${esc(label)} <span class="muted">${esc(hint)}</span></div>
    ${rows.map((b) => (b.rig ? `
      <button type="button" class="pane-link" ${cardAttrs(b)}>
        <i class="dot ${beadDot(m, b)}"></i>
        <span class="pane-link-main">
          <span class="mono">${esc(b.id)}</span>
          <span class="pane-link-title">${esc(b.title)}</span>
        </span>
        <span class="badge ${isClosed(b) ? "ok" : beadStatus(b) === "blocked" ? "bad" : ""}">${esc(beadStatus(b))}</span>
      </button>` : `
      <div class="pane-link is-flat">
        <span class="pane-link-main"><span class="mono">${esc(b.id)}</span>
        <span class="pane-link-title">${esc(b.title)}</span></span>
      </div>`)).join("")}
  </div>`;
}

/** The prose half, out of `GET /api/bead` rather than out of the snapshot. Four states
    and all four are drawn: not asked yet, in flight, failed, and the common one — a
    bead nobody has written a plan on, which must read as "nothing here" rather than as
    four empty headings. */
function paneProse(key) {
  const d = state.selData && state.selData.key === key ? state.selData : null;
  if (!d || d.loading) return '<div class="pane-wait">reading the bead…</div>';
  if (d.error) return `<div class="error-note">${esc(d.error)}</div>`;
  const p = d.data || {};
  const blocks = [["Gathered context", p.desc], ["Proposed plan", p.design],
    ["Acceptance criteria", p.acceptance], ["Notes", p.notes],
    ["Why it closed", p.reason]].filter(([, v]) => v);
  if (!blocks.length) {
    return empty("Nothing written down on this bead — no description, plan or criteria");
  }
  return blocks.map(([k, v]) => prose(k, v)).join("");
}

/** What the last write said, and when the store says it landed — drawn identically on
    both surfaces, out of the pair each host's `say()` fills.

    THE TIME IS THE STORE'S, not this browser's. The whole reason a save here means
    anything is that the response is a re-read rather than an echo of the form (edit.py),
    so the timestamp beside "saved" comes from the same answer: the bead's own
    `updated_at`, as `bd` reports it after the write. "An editor that might not have
    saved is worse than none" (gc-m2f) — and an editor that says "saved design" in
    exactly the same words after the second save as after the first is one of those.

    A refusal carries no time. There is nothing that landed for a time to be about. */
function writeNote(text, bad, at) {
  if (!text) return "";
  const stamped = at ? clock(at) : "";
  return `<p class="pane-saved ${bad ? "is-bad" : ""}" role="${bad ? "alert" : "status"}">${
    esc(text)}${stamped ? ` <span class="pane-saved-at">· ${esc(stamped)}</span>` : ""}</p>`;
}

/** The pane's title bar, shared by the reading half and every form — one close button in
    one place, so escaping the pane is the same gesture whatever it is showing. */
function paneHead(eyebrow) {
  return `<div class="pane-head">
    <span class="pane-eyebrow muted">${esc(eyebrow)}</span>
    <button type="button" class="btn icon-only pane-close" data-close-pane="1"
            title="Close the pane" aria-label="Close the planning pane">
      <svg viewBox="0 0 24 24" class="ico" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>
    </button>
  </div>`;
}

function paneHtml(m) {
  // Nothing selected is nothing drawn: a permanently docked empty panel would cost the
  // board a third of its width to say "pick something". The invitation is one line in
  // the meta above the board instead, where it costs nothing.
  //
  // The one exception is a note with nowhere else to go — a card pressed while a form is
  // open on the Plans tab is refused HERE, because that is where the press was (see
  // formInTheWay), and a refusal nobody can read is a control that looks broken.
  if (!state.sel) {
    return state.paneNote ? paneHead("Planning")
      + `<div class="pane-body">${writeNote(state.paneNote, state.paneBad, state.paneAt)}</div>` : "";
  }
  const key = selKey();
  const b = m.byId.get(state.sel.id);
  const head = paneHead("Planning");
  if (!b) {
    return head + `<div class="pane-body">${empty(
      `${state.sel.id} is not in the backlog the console last read`)}</div>`;
  }
  const kids = byKey(byNewest(m.children.get(b.id) || [], BEAD_DATE), (k) => (isClosed(k) ? "1" : "0"));
  const waiting = (m.dependents.get(b.id) || []);
  const stuck = blockersOf(m, b);
  // The card's activity line is clamped to two lines inside a 200px column; this is
  // where it is readable in full, which is the recovery path CLAUDE.md requires of it (a
  // card that clips opens a pane). Status and Activity sit next to each other on purpose:
  // they are two sources on one fact and they disagree constantly (gc-sa1).
  const h = holder(liveWork(), b);
  const fields = [
    ["Rig", b.rig], ["Status", beadStatus(b)], ["Type", b.issue_type],
    ["Priority", b.priority == null ? "" : `P${b.priority}`],
    ["Assignee", b.assignee || "unassigned"],
    ["Activity", !h ? "" : h.agent ? `${h.st.label} — ${h.st.hint}`
      : "no live session for this assignee"],
    ["Agent screen", h && h.note ? h.note : ""],
    ["Under", b.parent], ["Children", num(b.kids) ? `${num(b.kids_closed)} of ${num(b.kids)} closed` : ""],
    ["Updated", ago(pick(b, BEAD_DATE))], ["Closed", isClosed(b) ? ago(pick(b, CLOSED_DATE)) : ""],
  ].filter(([, v]) => v);
  return head + `
    <div class="pane-body">
      ${writeNote(state.paneNote, state.paneBad, state.paneAt)}
      <h3 class="pane-title">${esc(b.title)}</h3>
      <div class="pane-id"><span class="mono">${esc(b.id)}</span>
        ${b.plan ? '<span class="bcard-plan">plan</span>' : ""}</div>
      ${beadActs("board")}
      <dl class="agent-detail pane-fields">${fields.map(([k, v]) =>
    `<div class="detail-item"><dt>${esc(k)}</dt><dd class="wrap">${esc(v)}</dd></div>`).join("")}</dl>
      ${paneRefs(m, "Blocked by", "must land first", stuck)}
      ${paneRefs(m, "Blocks", "waiting on this one", waiting)}
      ${paneRefs(m, "Children", "under this bead", kids)}
      <div class="pane-prose">${paneProse(key)}</div>
    </div>`;
}

/** The pane alone. Called by renderBoard and by the fetch below, so a landing response
    repaints one panel instead of rebuilding the whole board under the reader.

    WHILE A FORM IS OPEN THE PANE IS NOT REBUILT. The board behind it keeps refreshing on
    its own cadence — but replacing a half-typed plan with the server's copy every eight
    seconds is gc-6gp's bug with somebody's writing inside it, and the writing is the
    thing this tab now exists to produce. Forms repaint only when they have something new
    to say (a conflict, an error, a save), through paintForm(). */
function paintPane(m) {
  const el = $("#board-pane");
  // A form open on the PLANS tab is not this pane's business — it owns a different
  // element on a different view, and treating it as this one's would dock an empty
  // panel beside the board and then freeze it there.
  const mine = state.form && state.form.host === "board";
  $("#board-layout").classList.toggle("has-pane", !!state.sel || !!mine || !!state.paneNote);
  if (mine) return;
  const keep = el.scrollTop;
  el.innerHTML = paneHtml(m || backlogModel("all"));
  el.scrollTop = keep;
}

/** Open a card in the pane, or close it if it is already the open one — the same toggle
    every other expandable row on this page uses. */
function selectBead(rig, id) {
  // An open form owns the pane until it is saved or cancelled. Swapping the bead under
  // it would throw away whatever is typed in it, silently, on a stray click into the
  // board — so the click is refused out loud instead, here rather than in a form that
  // may well be on the other tab.
  if (state.form) return void formInTheWay("board");
  if (selKey() === key2(rig, id)) return void closePane();
  state.paneNote = "";
  state.paneBad = false;
  state.sel = { rig, id };
  state.selData = { key: key2(rig, id), loading: true };
  renderBoard();
  // Narrow screens stack the pane under a board that is several screens tall, so the
  // thing you just asked for would open somewhere below the fold. Only when it is
  // stacked: moving the page under a docked pane would be taking the scroll away from
  // somebody who is still reading the board beside it. On selection only, never on the
  // 8s repaint — a page that re-scrolled itself every eight seconds would be unusable.
  const pane = $("#board-pane");
  if (getComputedStyle(pane).position === "static") {
    pane.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }
  pullBead();
}
function closePane() {
  // Closing the pane with a form open closes the form and keeps the bead, rather than
  // both at once: one press, one thing lost, and the thing lost is the one you pressed.
  // THIS SURFACE'S form only — a press on the Board may not throw away what is typed on
  // the Plans tab, which is exactly the silent loss the guard above exists to stop.
  if (state.form && state.form.host === "board") return void closeForm();
  state.sel = null;
  state.selData = null;
  state.paneNote = "";
  state.paneBad = false;
  renderBoard();
}

/** The one fetch on this tab. It reads a dict the backlog refresh already filled (see
    backlog.py), so it cannot block on `bd` and does not need a cadence — it is asked
    once per card opened, and the answer changes only when the backlog read runs. */
async function pullBead() {
  const key = selKey();
  if (!key) return;
  const { rig, id } = state.sel;
  try {
    const r = await fetch(`/api/bead?rig=${encodeURIComponent(rig)}&id=${encodeURIComponent(id)}`,
      { headers: { Accept: "application/json" } });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const j = await r.json();
    if (selKey() !== key) return;                 // closed or switched mid-flight
    state.selData = { key, data: j.data, error: j.error };
  } catch (e) {
    if (selKey() !== key) return;
    state.selData = { key, error: e.message };
  }
  paintPane();
}

/* ---- the writing half ----
   The operator asked for a loop, not a form: "the agent should help me to create the
   plan and i give feedback". Most of that loop already shipped — the board and the map
   draw the plan, and mail wakes the agent that writes it. What was missing was the
   operator's own hand on the bead, so these four forms close it:

     New bead   a rough goal, filed where an agent can find it
     Edit       the operator's revision of what an agent drafted
     Link       where it sits in the plan, and what it waits on
     Send       "go and work on this one" — the existing mail write, nothing new

   THREE THINGS HERE ARE NOT NEGOTIABLE, and all three are somebody's bad day.

   A FORM FREEZES THE PANE. Every panel on this page is rebuilt every eight seconds. A
   textarea inside one of those rebuilds loses its contents, its cursor and its focus, so
   an open form stops the repaint outright (paintPane) and repaints only when it has
   something to say. gc-6gp was the same bug before there was any typing to lose.

   ONLY WHAT WAS TOUCHED IS SENT. The request carries the fields whose value differs from
   the baseline, and the baseline for exactly those. A form that posted all seven fields
   would assert a baseline for four the operator never opened, and every one of those is
   a chance to reject — or clobber — an agent's revision of a field nobody was arguing
   about.

   A REJECTED SAVE IS LOUD AND KEEPS YOUR WRITING. A 409 does not clear the form and does
   not merge anything. It says which field moved, shows what the store has now, and
   offers the two honest choices: take theirs, or overwrite it deliberately. Both
   re-baseline that one field, so the next Save is a decision rather than a retry. */

/* The four long fields, in the order a plan gets written, with what each is for. The
   hint is printed rather than hung off `title=` — a tooltip is a mouse affordance, and
   the phone is the screen this console is read on (gc-uu8). */
const FORM_PROSE = [
  ["desc", "Gathered context", 6,
    "What is actually going on. The facts an agent would otherwise rediscover."],
  ["design", "Proposed plan", 8,
    "How to do it, and what not to do. This is the field the loop is about."],
  ["acceptance", "Acceptance criteria", 4,
    "How anybody can tell it is finished."],
  ["notes", "Notes", 3, "Anything that does not belong above."],
];
/* bd's own vocabulary, not ours — same rule the board's columns follow. */
const FORM_TYPES = ["task", "bug", "feature", "epic", "chore", "decision"];
const FORM_LABEL = { title: "Title", priority: "Priority", type: "Type", parent: "Parent",
  // Not fields the editor writes — the two a dispatch and a closure PIN. They are in
  // here because a clash is drawn by field label and an unlabelled clash would say
  // "assignee changed" in the one place a reader most needs the plain word.
  status: "Status", assignee: "Assignee",
  ...Object.fromEntries(FORM_PROSE.map(([k, label]) => [k, label])) };
const POSTS = { new: "/api/bead-new", edit: "/api/bead-edit", link: "/api/bead-link",
  dispatch: "/api/dispatch", close: "/api/bead-close" };
/* The four kinds of closure, in close.py's order — most informative first rather than
   most common first, because the one that costs nothing to get wrong is last. The
   sentences are the same sentences, restated here rather than fetched: a picker whose
   options arrive over the network is a picker that can be empty. */
const FORM_STANDINGS = [
  ["superseded", "Superseded — another plan carries this now"],
  ["delivered", "Delivered — the work shipped, this is history"],
  ["reading", "Still worth reading — the document is the deliverable, or a decision is waiting"],
  ["abandoned", "Abandoned — not needed, and not coming back"],
];

/* Whether this console can approve a plan and put an agent on it — decided by the
   server, off the address it is bound to, and stamped into the page it served (see
   server.py `_page()` and dispatch.py). It is read once, at load, on purpose: a
   capability that could be switched on later is one a stray poll could switch on.

   OFF, THE CONTROL IS NEVER BUILT. Not disabled, not hidden — never in the document.
   Approving starts an autonomous agent that can merge code, and the token the server
   generates for a LAN binding is a speed bump rather than authentication, so the answer
   off the loopback is that this console does not have the feature at all. The endpoint
   is missing too: `dispatch` is not in the server's allowlist there, so the POST this
   file would send is a 404 even if something built the button anyway. */
const CAN_DISPATCH = $('meta[name="gt-dispatch"]')?.content === "on";

/* Two surfaces now read one bead and write to it: the Board's docked pane and the Plans
   tab (gc-e71). ONE set of forms serves both, because the thing that makes these forms
   worth having is the conflict handling underneath them — the 409 that names the field,
   shows what the store has now and refuses to merge — and a second copy of that is a
   second thing to get wrong about somebody else's writing.

   So a form carries the name of its host, and this table is everything the two surfaces
   disagree about: which element the form is painted into, what repaints around it, which
   bead and prose it opens on, and where a saved answer and a note land. Everything else
   below — the fields, what gets sent, what a clash is, how a refusal is spoken — is one
   implementation with no idea which tab it is on.

   The selections are deliberately SEPARATE rather than shared. Opening a card on the
   board to see what is blocking it must not move what somebody is reading on Plans, and
   the board's pane toggles shut when you press the same card twice, which is exactly the
   wrong gesture for an index of documents.

   `acts` is the last of those disagreements and the smallest: the same four controls in
   the same order, named for where they are. The Board's pane opens on any card, so its
   words are about a bead; the Plans tab is already looking at one plan and says so. */
const HOSTS = {
  board: {
    el: "#board-pane",
    repaint: () => renderBoard(),
    sel: () => state.sel,
    data: () => state.selData,
    rig: () => (state.boardRig !== "all" ? state.boardRig : ""),
    land: (sel, data) => { state.sel = sel; state.selData = data; },
    say: (msg, bad, at) => { state.paneNote = msg; state.paneBad = bad; state.paneAt = at || ""; },
    acts: { edit: "Edit", link: "Link", mail: "Send to an agent", close: "Close" },
  },
  plans: {
    el: "#plans-form",
    repaint: () => renderPlans(),
    sel: () => state.plan,
    data: () => state.planData,
    rig: () => (state.plansRig !== "all" ? state.plansRig : ""),
    // A write lands on the plan the operator is reading, and the store's answer is the
    // new baseline for the change beat too: a save must not then be announced back to
    // the person who made it as "an agent revised this".
    land: (sel, data) => {
      state.plan = sel;
      state.planData = data;
      state.planChange = null;
      state.planLanded = backlogLanded();
    },
    say: (msg, bad, at) => { state.planNote = msg; state.planBad = bad; state.planAt = at || ""; },
    acts: { edit: "Edit this plan", link: "Link", mail: "Send feedback to an agent",
      close: "Close this plan" },
  },
};
const hostOf = (name) => HOSTS[name] || HOSTS.board;
const formHost = () => hostOf(state.form && state.form.host);

/* The three writes that DESCRIBE a bead, in the order they are offered. Approving is not
   in the list because it does not belong beside them — see below. */
const BEAD_ACTS = ["edit", "link", "mail"];

/** Everything that can be done to the bead on screen, as one block for both surfaces.
    ONE implementation and not two (gc-d6t): the Board's pane and the Plans tab are two
    windows onto the same bead and the same five writes, and a second copy of this block
    is how they start disagreeing about what is possible — the operator learns a control
    on one tab and finds it missing on the other, which is what happened here.

    It was the Plans tab that was missing the approval, and the operator said so: they
    read a plan at full width, decided it was good, and then had to go to the Board and
    find the card again to act on it. The decision belongs where the reading finishes.

    Always live, never disabled-with-a-tooltip: a control that greys out for a beat and
    explains itself only on hover explains itself to a mouse and to nobody else (gc-uu8).
    If the prose has not landed yet, openForm() says so in words. */
function beadActs(hostName) {
  const words = hostOf(hostName).acts;
  return `<div class="pane-acts">
    ${BEAD_ACTS.map((kind) => `<button type="button" class="btn small"
      data-form="${esc(kind)}">${esc(words[kind])}</button>`).join("")}
    <!-- Not one of the three above, because it does not describe a bead — it ends one
         (gc-43d). It sits between them and the approval for the same reason the approval
         sits apart: those three change what a plan says, and these two decide what
         happens to it. It is a form and not a button because a closure without a reason
         is a row in a list nobody can read in three months, and because the reason gets
         a confirming pass before it commits. -->
    <button type="button" class="btn small end" data-form="close">${
  esc(words.close)}</button>
    <!-- Last, and only on a console bound to this machine — see CAN_DISPATCH. It is the
         one control here that starts something, so it sits apart from the three that
         describe things, and it opens a form rather than firing: the plan has to be read
         on the way through. On the Plans tab that is stronger rather than weaker — the
         plan is right there — and it is still not one press. -->
    ${CAN_DISPATCH ? dispatchAct() : ""}
  </div>`;
}

/** The approval control, or the sentence that replaces it (gc-5x4, defect 5).

    A town whose scheduler is paused, or whose daemon is stopped, queues a sling and
    never comes for it — verified in the fork's own source, and the whole argument is in
    `queued.stops()` and `dispatch.blocked()`. So the press is not offered. That is the
    bargain gc-7xg already struck for Run the latest, where a declared-but-unrunnable rig
    says so rather than offering a button whose only outcome is a refusal.

    IT IS A SENTENCE AND NOT A DISABLED BUTTON. A control that greys out and explains
    itself on hover explains itself to a mouse and to nobody else, and this console is
    read on a phone (gc-uu8). The sentence names each stop and the command that clears it,
    because the operator reading this is the person who can clear it.

    THE SERVER DECIDES ANYWAY. dispatch.py refuses off the same list, so this is the
    console being honest rather than the console being safe — a stale page cannot smuggle
    an approval past a stop, and the two agree by construction because they read the one
    list the `queue` panel carries. An unread queue draws the button: not knowing is not a
    stop, and the server turns that half into a press-through instead. */
function dispatchAct() {
  const stops = (dataOf("queue", null) || {}).stops || [];
  if (!stops.length) {
    return '<button type="button" class="btn small go" data-form="dispatch">'
      + "Approve &amp; dispatch</button>";
  }
  return `<span class="act-why">Nothing dispatches in this town right now — ${
    esc(stops.map((s) => s.what).join(", and "))}. Approving would queue a bead that
    nothing comes for. Clear ${stops.length > 1 ? "them" : "it"} with ${
  stops.map((s) => `<code class="mono">${esc(s.fix)}</code>`).join(", then ")}.</span>`;
}

/** One form at a time across the whole console, and the refusal says so wherever the
    stray click landed — including on the tab the form is NOT on, which is the case that
    would otherwise look like a dead control.

    IT IS A REFUSAL AND NOT A SWAP, and that is the whole of it. Opening a second form
    throws the first one away, and with it whatever is typed in it — silently, on one
    stray press. The Board hid that for a while by accident: a form REPLACES the pane
    there, so the buttons that open one are not in the document while one is open. The
    Plans tab opens the form UNDER the plan on purpose, which leaves the whole act block
    on screen beside it — so Edit, Link, Send and Approve are each one press away from a
    half-written plan, and the guard has to be real rather than incidental (gc-m2f).

    WHERE IT IS SAID depends on where the form is. A form on the surface that was pressed
    answers in its own note, which is right under the reader's eyes. A form on the OTHER
    tab cannot: its note is painted into a view nobody is looking at, so that refusal is
    spoken on the surface that was pressed instead — the only place it can be read. */
function formInTheWay(hostName) {
  const f = state.form;
  if (f.host === hostName) {
    formSays("Save or cancel this form first — one at a time.");
    // The form in the way can be a long way from the button that was just pressed — on
    // Plans it sits under the whole document — so the answer is pointed at as well as
    // spoken. `nearest`, so a form already on screen does not move under the reader.
    $(hostOf(hostName).el).scrollIntoView({ block: "nearest", behavior: "smooth" });
    return;
  }
  const h = hostOf(hostName);
  h.say(`A form is open on ${f.host === "plans" ? "the Plans tab" : "the Board tab"} — `
    + "save or cancel it there first.", true);
  h.repaint();
}

/** Open one form on one surface. `fields` is what it is editing and `base` is what the
    console had when it drew them — the two stay separate for the whole life of the form,
    because their difference is both what gets sent and what a conflict is measured
    against. */
function openForm(kind, hostName = "board") {
  // Before anything else, and on both surfaces: everything below this line builds a new
  // state.form, which is how an open one gets discarded along with what is typed in it.
  if (state.form) return void formInTheWay(hostName);
  // The other half of that rule, and it points the other way (gc-ljj): a half-written
  // review note is writing too, and every one of these forms is one press from it on the
  // Plans tab. Same refusal, same reason — opening a form over it would throw it away.
  if (rvState().draft) {
    return void rvSays("Keep or cancel the note you are writing first — one at a time.", true);
  }
  const m = backlogModel("all");
  const h = hostOf(hostName);
  const sel = h.sel();
  const selData = h.data();
  const key = sel ? key2(sel.rig, sel.id) : "";
  // Matched on rig AND id rather than through byId, which is keyed on the id alone. Two
  // rigs with one id is unlikely and reading the wrong one is only confusing; *writing*
  // the wrong one is somebody else's bead overwritten, so this end takes the long way.
  const b = sel
    ? m.items.find((x) => x.id === sel.id && x.rig === sel.rig) || null : null;
  const read = selData && selData.key === key;
  const prose = (read && !selData.error && selData.data) || {};
  const refuse = (msg) => { h.say(msg, true); h.repaint(); };
  if (kind !== "new" && !b) return void refuse("Pick a card first.");
  // Belt and braces behind CAN_DISPATCH: the button is never built off the loopback, and
  // this is what happens if some other path ever calls for one anyway.
  if (kind === "dispatch" && !CAN_DISPATCH) {
    return void refuse("This console cannot dispatch — it is not bound to this machine "
      + "only, and approving a plan starts an agent that can merge code.");
  }
  // Both of these have to be seeded from a read that landed, for two versions of one
  // reason. An editor opened on a half-arrived response would offer to save a blank over
  // somebody's plan, and the save would look like a deliberate deletion afterwards. An
  // approval opened on one would be a human signing off on a plan they were not shown.
  const needsProse = kind === "edit" || kind === "dispatch";
  if (needsProse && (!read || selData.loading)) {
    return void refuse("Still reading this bead — try again in a moment.");
  }
  if (needsProse && selData.error) {
    return void refuse(`This bead could not be read (${selData.error}), so there `
      + `is nothing safe to ${kind === "dispatch" ? "approve" : "edit"} from.`);
  }

  let fields = {};
  if (kind === "edit") {
    fields = { title: b.title || "", type: b.issue_type || "task",
      priority: b.priority == null ? "2" : String(b.priority),
      ...Object.fromEntries(FORM_PROSE.map(([k]) => [k, prose[k] || ""])) };
  } else if (kind === "new") {
    fields = { title: "", type: "task", priority: "2",
      ...Object.fromEntries(FORM_PROSE.map(([k]) => [k, ""])) };
  } else if (kind === "link") {
    fields = { kind: "parent", target: "", parent: b.parent || "" };
  } else if (kind === "dispatch") {
    fields = { target: (dispatchTargets(b.rig)[0] || [""])[0] };
  } else if (kind === "close") {
    // The kind starts EMPTY rather than at a default, and the form will not close a
    // plan until the reading pass has filled it in or the operator has. A pre-picked
    // kind is a filing nobody made, and the whole of gc-43d is that an unconsidered
    // closure is what put a live document out of sight.
    fields = { reason: "", kind: "", successor: "" };
  } else {
    // The review rides out on the send that already exists rather than growing a second
    // one (gc-ljj). The message is PREFILLED and still editable — the operator can add a
    // covering sentence, or take one out — and what is recorded on the bead is the notes
    // themselves, written by the server, so editing the covering letter cannot quietly
    // change the record of what was said about which passage.
    const notes = hostName === "plans" ? rvState().notes : [];
    const said = hostName === "plans" ? qInHand() : [];
    const subject = notes.length && said.length ? `Review of ${b.id} — ${b.title}`
      : said.length ? `Answers on ${b.id} — ${b.title}`
        : notes.length ? `Review of ${b.id} — ${b.title}` : `${b.id} — ${b.title}`;
    // A review send starts with To EMPTY on purpose (gc-v9x). The assignee is the right
    // guess for a plain mail and the wrong one here: the console's rule already prefers
    // the assignee when it is RUNNING, and prefilling the box would turn every send into
    // "the operator named this address" — a dead polecat's address, silently, for every
    // plan whose author has been nuked. Empty means "you choose", and the rule is printed
    // under the box rather than left to be discovered.
    fields = { to: notes.length || said.length ? "" : b.assignee || "", subject,
      message: notes.length || said.length ? rvMessage(b) : "" };
  }
  state.form = {
    kind,
    host: hostName,
    rig: b ? b.rig : (h.rig() || (m.rigs[0] || {}).rig || ""),
    id: b ? b.id : "",
    parent: b && kind === "new" ? b.id : "",
    fields,
    base: { ...fields },
    // Whichever long fields the server could only send part of. Editing one would save
    // the part over the whole — see backlog._prose(). Named, and refused, one by one.
    // An approval does not write them, so it is allowed to proceed over one; it says so
    // above the button instead, because approving a plan you were shown four fifths of
    // is a thing the operator has to know they are doing.
    clipped: new Set(kind === "edit" || kind === "dispatch" ? prose.clipped || [] : []),
    // What this approval is pinned to: every field as the console drew it, sent with the
    // dispatch and refused by the server if any of it moved. A closure pins TWO of the
    // same fields and no more — closing is not a statement about what the design says,
    // and pinning seven of them on a bead agents rewrite continuously would reject
    // closures over a paragraph nobody was arguing about (see close.py).
    pin: kind === "dispatch" ? pinnedOf(b, prose)
      : kind === "close" ? { status: String(b.status || "").toLowerCase(),
        assignee: b.assignee || "" } : null,
    // What the console made of the typed reason, filled in by the reading pass and
    // never guessed at here — see closeSubmit(). Null means nobody has read it yet,
    // which is also what makes the primary button say "Read my reason".
    read: null,
    // The review this send is carrying, taken as it stood when the form opened. Nothing
    // can move it while the form is up — reviewClick refuses every press — so this is a
    // copy for clarity rather than for safety, and `recorded` is what stops a second
    // press writing the same pass onto the bead twice when only the mail failed.
    notes: kind === "mail" && hostName === "plans" ? rvState().notes.map((n) => ({ ...n })) : [],
    recorded: false,
    // The same, for the answers this send is carrying (gc-cgp). Two records rather than
    // one because they ARE two records — a note is about a passage, an answer settles a
    // question and carries the options it was chosen from — and `answered` is what stops
    // a second press writing the same decisions onto the bead twice when only the mail
    // failed, exactly as `recorded` does for the notes.
    answers: kind === "mail" && hostName === "plans" ? qInHand().map((a) => ({ ...a })) : [],
    answered: false,
    // How many questions this plan still asks after the pass above is recorded, taken
    // when the form opens for the same reason the notes and the answers are: this form is
    // a snapshot of one review pass, and the count travels in the work order the responder
    // is sent (gc-v9x). `dispatched` is `recorded`'s twin one more time — a mail that
    // failed must not write a second dispatch record onto the bead.
    open: kind === "mail" && hostName === "plans" && b
      ? qStillOpen(b.rig, b.id, qInHand()) : 0,
    dispatched: false,
    respondedTo: "",
    order: "",
    failedNoted: false,
    // Set by the server's own refusal, never guessed at here: a repeat approval, a bead
    // already on a hook, a bead with no plan on it at all.
    reasons: [],
    conflicts: [], err: "", msg: "", busy: false,
  };
  h.say("", false);
  paintForm(true);
}

function closeForm() {
  const h = formHost();
  state.form = null;
  h.repaint();
}

/** A line the form says without anything having gone wrong — a stray click into the
    board while a form is open, or a Save with nothing to save. Separate from formFails()
    because red is a currency: spend it on writes that did not land, not on being told
    that nothing needed one. */
function formSays(msg) {
  if (!state.form) return;
  state.form.msg = msg;
  state.form.err = "";
  paintForm();
}

/** The form, painted. The only thing that rewrites the pane while one is open, so it is
    also where focus is put: on open, the first thing to fill in; after a refusal, the
    line that says why, which is what a screen reader is left on too. */
function paintForm(fresh = false) {
  const h = formHost();
  const el = $(h.el);
  if (state.form.host === "board") $("#board-layout").classList.toggle("has-pane", true);
  // Rewriting the pane resets its scroll, and a form is taller than the pane — so a note
  // arriving mid-form must not throw the reader back to the top of their own writing.
  const keep = el.scrollTop;
  el.innerHTML = formHtml(backlogModel("all"));
  if (fresh) {
    el.scrollTop = 0;
    ($(`${h.el} [data-edit]`) || $(`${h.el} .btn`))?.focus();
    // The board's pane is sticky beside the board on a wide screen and stacked under it
    // on a narrow one; the Plans tab's form is always below the plan it is about. Either
    // way, a form that opened off screen is a button that appeared to do nothing.
    if (getComputedStyle(el).position === "static") {
      el.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
  } else {
    el.scrollTop = keep;
    // A refusal is given focus so that it is read out and so that the next Tab starts
    // from it rather than from wherever the page happened to be.
    if (state.form.err) $(`${h.el} #form-note`)?.focus();
  }
}

function formHtml(m) {
  const f = state.form;
  const head = paneHead(f.kind === "new" ? "Drafting" : f.kind === "mail" ? "Sending"
    : f.kind === "link" ? "Linking" : f.kind === "dispatch" ? "Approving"
      : f.kind === "close" ? "Closing" : "Editing");
  const body = f.kind === "mail" ? mailForm(m, f) : f.kind === "link" ? linkForm(m, f)
    : f.kind === "dispatch" ? dispatchForm(m, f)
      : f.kind === "close" ? closingForm(m, f) : beadForm(m, f);
  return head + `<div class="pane-body form-body">${body}</div>`;
}

/** One labelled control, built here rather than by its caller so that the label, the
    hint and the field can be wired to each other in one place.

    The hint is DESCRIBED, not named: it hangs off aria-describedby instead of living
    inside the label, so a screen reader announces "Proposed plan, text area" and then
    the sentence, rather than reading a sentence as the name of the box every time focus
    lands in it. It is printed on the page for the same reason nothing else here is a
    `title=` — a tooltip is a mouse affordance and this console is read on a phone.

    `spec` says what to draw: options for a select, rows for a textarea, anything else
    is a one-line input. */
function formField(name, label, hint, spec) {
  const attrs = `id="f-${esc(name)}" data-edit="${esc(name)}"`
    + (hint ? ` aria-describedby="h-${esc(name)}"` : "");
  const value = spec.value ?? "";
  let control;
  if (spec.options) {
    control = `<select ${attrs}>${spec.options.map(([v, l]) => `<option value="${esc(v)}"${
      String(v) === String(value) ? " selected" : ""}>${esc(l)}</option>`).join("")}</select>`;
  } else if (spec.rows) {
    control = `<textarea ${attrs} rows="${spec.rows}">${esc(value)}</textarea>`;
  } else {
    control = `<input ${attrs} autocomplete="off"${spec.list ? ` list="${esc(spec.list)}"` : ""}${
      spec.placeholder ? ` placeholder="${esc(spec.placeholder)}"` : ""} value="${esc(value)}">`;
  }
  return `<div class="field${spec.narrow ? " narrow" : ""}">
    <label class="field-name" for="f-${esc(name)}">${esc(label)}</label>
    ${hint ? `<p class="field-hint" id="h-${esc(name)}">${esc(hint)}</p>` : ""}
    ${control}
  </div>`;
}

const PRIORITY_OPTIONS = [["0", "P0 urgent"], ["1", "P1 high"], ["2", "P2 normal"],
  ["3", "P3 low"], ["4", "P4 someday"]];

/** Drafting a bead and editing one are the same form: the same fields, written the same
    way, differing only in whether there is already something on the other end of them. */
function beadForm(m, f) {
  const isNew = f.kind === "new";
  const rigs = m.rigs.map((r) => [r.rig, r.rig]);
  const inRig = m.items.filter((b) => b.rig === f.rig && !isClosed(b));
  return `
    <h3 class="pane-title">${isNew ? "New bead" : "Editing this bead"}</h3>
    ${isNew ? "" : `<div class="pane-id"><span class="mono">${esc(f.id)}</span></div>`}
    ${isNew ? formField("rig", "Rig", "Which rig's beads this belongs in",
    { options: rigs, value: f.rig }) : ""}
    ${isNew ? formField("parent", "Under", "An epic to file it beneath — optional.",
    { value: f.parent, list: "form-beads", placeholder: "a bead id" }) : ""}
    ${formField("title", "Title", "One line. This is what the card says.",
    { value: f.fields.title })}
    <div class="field-row">
      ${formField("type", "Type", "", { options: FORM_TYPES.map((t) => [t, t]),
    value: f.fields.type, narrow: true })}
      ${formField("priority", "Priority", "", { options: PRIORITY_OPTIONS,
    value: f.fields.priority, narrow: true })}
    </div>
    ${FORM_PROSE.map(([k, label, rows, hint]) => (f.clipped.has(k)
    ? `<div class="field"><span class="field-name">${esc(label)}</span>
         <p class="form-clipped">This field is longer than the console carries, so it
         only has part of it — saving would delete the rest. Edit it with
         <code class="mono">bd update ${esc(f.id)}</code>.</p></div>`
    : formField(k, label, hint, { rows, value: f.fields[k] }))).join("")}
    ${isNew ? beadList(inRig) : ""}
    ${clashHtml(f)}
    ${formFoot(f, isNew ? "Create bead" : "Save")}`;
}

/** Two beads, joined. Parent is single-valued so a change to it is an overwrite and
    carries a baseline; a blocks edge is only ever added, so it does not — see edit.py. */
function linkForm(m, f) {
  const b = m.byId.get(f.id) || {};
  const others = m.items.filter((x) => x.rig === f.rig && x.id !== f.id);
  const parent = m.byId.get(f.fields.parent);
  return `
    <h3 class="pane-title">Link this bead</h3>
    <div class="pane-id"><span class="mono">${esc(f.id)}</span> ${esc(b.title || "")}</div>
    ${formField("kind", "How", "", { value: f.fields.kind, options: [
    ["parent", "goes under — as a child of"],
    ["blocks", "waits on — blocked by"]] })}
    ${formField("target", "The other bead",
    "One of this rig's beads. Type an id, or pick from the list.",
    { value: f.fields.target, list: "form-beads", placeholder: "a bead id" })}
    ${beadList(others)}
    ${f.fields.parent ? `<p class="form-hint">Currently under
      <span class="mono">${esc(f.fields.parent)}</span>${
  parent ? ` — ${esc(parent.title)}` : ""}. Choosing a new one replaces it.</p>` : ""}
    ${clashHtml(f)}
    ${formFoot(f, "Link")}`;
}

/** The other half of the loop, and not a new write: this is the same allowlisted
    `POST /api/mail` the Mail tab uses, prefilled with the bead so the agent it wakes
    knows which plan it is being asked about. */
/** One answer, as it reads in the list of what a press is about to record. The chosen
    option is spelled out rather than marked by position — an agent's option list is
    reordered by the next rewrite of the plan, and "B" is not what was decided. */
function answerSending(a) {
  const said = a.choice >= 0 ? a.options[a.choice] : "";
  return `<li><span class="rv-sending-where">${esc(a.label || "The plan")}</span>
    <span class="rv-sending-q">${esc(a.ask.length > 160 ? `${a.ask.slice(0, 160)}…` : a.ask)}</span>
    ${said ? `<span class="rv-sending-t"><strong>${esc(said)}</strong></span>` : ""}
    ${a.text ? `<span class="rv-sending-t">${esc(a.text)}</span>` : ""}
    ${!said && !a.text ? '<span class="rv-sending-t">— nothing —</span>' : ""}</li>`;
}

function mailForm(m, f) {
  const b = m.byId.get(f.id) || {};
  const n = f.notes.length;
  const a = f.answers.length;
  // Three shapes of the same form, because what it is ABOUT to write differs and the
  // sentence above the button is the last thing between a reading and a permanent record.
  const title = n && a ? "Send this review" : a ? "Send these answers"
    : n ? "Send this review" : "Send an agent to this bead";
  const what = [n ? `${n} note${n === 1 ? "" : "s"}` : "",
    a ? `${a} answer${a === 1 ? "" : "s"}` : ""].filter(Boolean).join(" and ");
  return `
    <h3 class="pane-title">${esc(title)}</h3>
    <div class="pane-id"><span class="mono">${esc(f.id)}</span> ${esc(b.title || "")}</div>
    ${n || a ? `<p class="form-hint">Three things happen when you press Send, in this order:
      the ${esc(what)} below ${n + a === 1 ? "is" : "are"} recorded on
      ${esc(f.id)} as ${n && a ? "two comments" : "one comment"}, each carrying the
      ${n && a ? "passage or the question" : n ? "passage" : "question and the options"}
      it is about — so ${n + a === 1 ? "it stays" : "they stay"} on the plan and in its
      decision record — then the console records who it is sending to answer the review
      and why that role, and then this mail wakes them. Editing the message changes
      the covering letter, not what is recorded and not what the responder is asked to
      do.</p>
      <p class="form-hint">What the responder is asked for is a REVISED PLAN — revise the
      design, say where a note settles something, and ask a structured question rather
      than guess. It is not asked to write code, and mail cannot put this bead on a hook,
      so nothing here starts an implementation. Approving the plan is still a separate
      press.${f.open ? ` ${f.open} question${f.open === 1 ? "" : "s"} on this plan
      ${f.open === 1 ? "is" : "are"} still unanswered, and the responder is told so.` : ""}</p>
      <ul class="rv-sending">${f.notes.map((x) => `<li><span class="rv-sending-where">${
  esc(x.label || "The plan")}</span>${x.quote ? `<span class="rv-sending-q">“${
  esc(x.quote.length > 120 ? `${x.quote.slice(0, 120)}…` : x.quote)}”</span>` : ""}
        <span class="rv-sending-t">${esc(x.text)}</span></li>`).join("")}
        ${f.answers.map(answerSending).join("")}</ul>`
    : `<p class="form-hint">Mail wakes the agent it is addressed to. Say what you want
      drafted or changed; the bead id travels with it, so it can write the plan onto the
      bead and you will see it here on the next read.</p>`}
    ${formField("to", "To", n || a
    ? "Leave this empty and the console picks: the agent holding this plan if it is "
      + "running, then this rig's witness, then the mayor. Type an address to send it "
      + "somewhere else — the record says which of the two it was."
    : "An agent's address.",
    { value: f.fields.to, list: "agent-addresses",
      placeholder: n || a ? "empty — the console will choose" : "rig/polecats/name" })}
    ${formField("subject", "Subject", "", { value: f.fields.subject })}
    ${formField("message", "Message", "The goal, or the feedback.",
    { rows: 8, value: f.fields.message })}
    ${formFoot(f, "Send")}`;
}

/* ---- approving a plan ----
   The one control on this page that starts something. Everything above it changes what a
   plan says; this hands the plan to an agent that will write code against it and open a
   merge request, so a bad press costs a branch, a worktree and some tokens.

   It is a form and not a button for one reason: the gate is that a HUMAN READ THE PLAN.
   So the plan is on the same screen as the control, in full, taken from the same values
   that are sent as the pin — the operator cannot be shown one thing and approve another,
   because there is only one copy of it here.

   THREE OF THE FOUR GUARDS SHOW UP IN THIS FILE. The fourth (localhost only) is above,
   at CAN_DISPATCH, and is the reason none of this is ever built off the loopback.
     · the pin travels with the request and the server refuses if the bead moved
     · a repeat, a bead already on a hook, or a bead with no plan comes back as a refusal
       that has to be pressed through deliberately — never a checkbox that starts ticked
     · the button disables itself for the whole round trip, because a second press is a
       second polecat and a second worktree, not a retry */

/** What the console showed, field for field — the thing the approval is pinned to.

    Spelled to match the server's own view of the same bead (dispatch.seen), NOT to be
    convenient here: the status is lower-cased raw rather than run through beadStatus(),
    which answers "?" for a bead with no status and would then disagree with the store on
    every dispatch. Two spellings of one value is what a pin exists to catch, so the pin
    itself may not have them. */
function pinnedOf(b, prose) {
  return {
    title: b.title || "",
    type: b.issue_type || "",
    priority: b.priority == null ? "" : String(b.priority),
    status: String(b.status || "").toLowerCase(),
    assignee: b.assignee || "",
    ...Object.fromEntries(FORM_PROSE.map(([k]) => [k, prose[k] || ""])),
  };
}

/** Where this console will sling a bead belonging to `rig`, as [value, label] pairs.

    The same rule dispatch.targets() enforces, off the same `status` read, and the server
    is the one that decides — this list is a picker. If the two ever drift, the picker
    offers something the server refuses, which is a visible error rather than a hole.

    The rig itself comes first because it is the ordinary answer: `gt sling <bead> <rig>`
    spawns a FRESH polecat, which is what dispatching a plan usually means. The agents
    under it carry what they are and whether they are already holding something, so
    sending work to somebody mid-task is a thing you can see yourself doing. */
function dispatchTargets(rig) {
  const s = dataOf("status", {}) || {};
  const out = [];
  for (const r of s.rigs || []) {
    if (r.name !== rig) continue;
    out.push([rig, `a fresh polecat in ${rig}`]);
    for (const a of r.agents || []) if (a.address) out.push([a.address, targetLabel(a)]);
  }
  // A bead in the town's own database has no rig to spawn into, so the town agents are
  // the whole list for it — and they can take a rig's bead too.
  for (const a of s.agents || []) if (a.address) out.push([a.address, targetLabel(a)]);
  return out.filter(([v], i, all) => all.findIndex(([x]) => x === v) === i);
}
const targetLabel = (a) => `${a.address} — ${String(a.role || "agent")}${
  a.running ? (a.has_work ? ", holding work already" : ", idle") : ", not running"}`;

/* The three fields an approval is an approval OF, in the order they are read. `notes`
   is pinned too but is not one of these: it is the running commentary, not the plan. */
const PIN_BLOCKS = [["design", "Proposed plan"], ["acceptance", "Acceptance criteria"],
  ["desc", "Gathered context"]];

/** One field of the plan, read-only, and drawn even when it is empty — an approval form
    that quietly omitted the empty half of the plan would be hiding exactly the thing the
    operator most needs to notice before pressing. */
function planBlock(label, text) {
  return `<div class="field">
    <span class="field-name">${esc(label)}</span>
    <div class="plan-text${text ? "" : " is-blank"}">${
  esc(text || "Nothing is written in this field.")}</div>
  </div>`;
}

/** The plan, when it is already on the screen above this form in full — which is the
    Plans tab, and only the Plans tab (gc-d6t).

    The gate is that a human read the plan, and there it has been read: at a measure, in
    the renderer, from `state.planData` — the same object `pinnedOf()` took the pin from,
    and one that tab freezes for the whole life of a form. So the two cannot drift, and
    redrawing three thousand characters inside the form would only put a second copy of
    them on the page for the operator to scroll past. The Board's pane draws them because
    the form takes the pane's place there and the plan would otherwise be gone.

    WHAT THE DOCUMENT ABOVE DOES NOT SAY IS SAID HERE. It draws the fields that were
    written; an approval has to name the ones that were not, because "there is no
    acceptance criterion on this" is the most important thing this form can tell somebody
    who is about to start an agent. */
function planAbove(f) {
  const blank = PIN_BLOCKS.filter(([k]) => !f.pin[k]).map(([, label]) => label);
  return `<div class="plan-above">
    <p class="form-hint">The plan above is what this approves, exactly as it reads now.
      It is held still while this form is open, and the dispatch is refused if the bead
      has moved since it was drawn.</p>
    ${blank.length ? `<p class="form-clipped">Nothing at all is written in
      ${esc(listWords(blank))} on this bead — approving it approves that too.</p>` : ""}
  </div>`;
}

/** The approval, as a form. Read the plan, pick where it goes, press once. */
function dispatchForm(m, f) {
  const b = m.byId.get(f.id) || {};
  const list = dispatchTargets(f.rig);
  const short = [...f.clipped];
  return `
    <h3 class="pane-title">Approve this plan and dispatch it</h3>
    <div class="pane-id"><span class="mono">${esc(f.id)}</span> ${esc(b.title || "")}</div>
    <p class="form-hint">Approving spawns an agent on this bead. It will work the plan
      ${f.host === "plans" ? "above" : "below"}, write code and open a merge request — so
      read it: this is exactly what is being approved, it is recorded on the bead as
      approved, and the dispatch is refused if any of it changes before you press.</p>
    ${short.length ? `<p class="form-clipped">The console only has part of ${
  esc(short.map((k) => FORM_LABEL[k] || k).join(" and "))} — the field is longer than one
      response carries. What is on screen is that part, and that part is what gets recorded
      as approved. Read the whole thing with <code class="mono">bd show ${esc(f.id)}</code>
      before you press.</p>` : ""}
    ${f.host === "plans" ? planAbove(f)
    : PIN_BLOCKS.map(([k, label]) => planBlock(label, f.pin[k])).join("")}
    ${list.length
    ? formField("target", "Send it to",
      "A fresh polecat in the rig is the usual answer. Anything else is an agent that "
      + "already exists, and one that is holding work says so.",
      { options: list, value: f.fields.target })
    : `<p class="form-note is-bad">The status read has not named anywhere to send
        ${esc(f.rig)}'s work yet, so there is nothing to dispatch to. Try again once the
        top of the page has loaded.</p>`}
    ${refuseHtml(f)}
    ${dispatchClash(f)}
    ${formFoot(f, f.reasons.length ? "Dispatch anyway" : "Approve and dispatch")}`;
}

/** The server's reasons for wanting a second press, printed as it sent them. Never
    pre-ticked, never remembered across forms: pressing through this is the confirmation,
    and it is confirmation of these words rather than of a checkbox somebody has learned
    the shape of. */
function refuseHtml(f) {
  if (!f.reasons.length) return "";
  // Two forms use this box and the cost of pressing through it is not the same one, so
  // the last line is the form's own. It is a sentence and not a label: "press again" on
  // its own is a dialog, and what a second press BUYS is the thing being confirmed.
  const cost = f.kind === "close"
    ? `Closing is not a delete — ${esc(f.id)} keeps its plan, its history and its
       decisions, and this reason goes on the record with it. Press again if that is
       what you mean.`
    : `Every sling spawns a fresh polecat rather than reusing an idle one, so doing it
       again is another agent and another worktree. Press again if that is what you mean.`;
  return `<div class="form-clash">
    <h4>This needs saying twice</h4>
    <ul class="refuse-list">${f.reasons.map((r) => `<li>${esc(r.text)}</li>`).join("")}</ul>
    <p>${cost}</p>
  </div>`;
}

/** A dispatch refused because the bead moved. Deliberately NOT the editor's clash box:
    there is no "keep mine" here, because there is nothing of the operator's to keep — an
    approval is a statement about what the bead said, and if the bead no longer says it
    the only honest answer is to read the new one. So there is one way out, and it is to
    go and look. */
function dispatchClash(f) {
  if (!f.conflicts.length) return "";
  return `<div class="form-clash">
    <h4>${f.conflicts.length === 1 ? "This bead changed" : "This bead changed in "
  + `${f.conflicts.length} places`} while you were reading it</h4>
    <p>Nothing was approved and nothing was dispatched. An approval is a statement about
      what the plan said, so this one cannot stand — read what it says now and approve
      that instead.</p>
    ${f.conflicts.map((c) => `
      <div class="clash">
        <div class="clash-head"><span class="clash-field">${
  esc(FORM_LABEL[c.field] || c.field)}</span></div>
        <div class="clash-text">${esc(c.now || "(empty)")}</div>
      </div>`).join("")}
    <div class="form-actions">
      <button type="button" class="btn" data-dispatch-reload="1">Read it again</button>
    </div>
  </div>`;
}

/* ---- closing a plan (gc-43d) ----
   "how do i close a plan in the console? like one we dont need. it should analyze my
   close reason and confirm and add as a revision history" — and, minutes later, having
   lost a closed plan he needed: "where is the plan for zombie hit feel from last night?
   i dont see it at a glance in the plans. and thats a problem".

   Those are one feature. A close button wired straight to `bd close` would have shipped
   the second complaint as the price of the first, because closing a plan on this tab
   used to mean taking the document off it.

   SO THE FORM ASKS WHAT THE CLOSURE IS, NOT JUST THAT IT HAPPENED. Four kinds; the two
   that keep a plan visible and the two that file it away; one field on the bead
   (close_reason, kind on the first line) and no new status. The kind is never
   pre-selected — this form will not close a plan on a default nobody chose.

   AND IT IS TWO PRESSES, WHICH IS THE "CONFIRM" HALF. The first sends the reason to be
   read and writes nothing at all; the answer comes back as a sentence in the second
   person — "You mean ba-40 carries this now" — with the kind it inferred already picked
   in the box beside it. The second press closes it. What reads the reason is a word
   matcher and not an agent (there is no model in this console and constraint 1 says
   there will not be one), so the page says "the console read this as" and shows the word
   it read, exactly the way the decisions view labels a comment. Correcting it is one
   select away, and the correction is what gets filed. */

/** The console's reading of the typed reason, and the two controls that confirm or
    correct it. Only drawn once the reading pass has answered — before that the form is a
    reason box and a button, which is the whole of what there is to do. */
function closeRead(f) {
  const r = f.read;
  const supersede = f.fields.kind === "superseded";
  return `<div class="close-read">
    <h4 class="close-read-head">The console read that as</h4>
    <p class="close-read-q">${esc(r.question)}</p>
    <p class="form-hint">This is a word match, not an agent reading your sentence${
  r.signal ? ` — it went on “${esc(r.signal)}”` : ""}. It is a guess, and the box below
      is what actually gets filed. ${r.thin ? "It could not make anything of what you "
    + "wrote, which is usually a sign the reason will not mean much later either."
    : "Change it if it is wrong."}</p>
    ${formField("kind", "File this closure as",
    "This is what the Plans tab does with the document afterwards. The first two keep it "
    + "in the reading list; the last two file it away and keep the reason.",
    { options: [["", "— pick one —"], ...FORM_STANDINGS], value: f.fields.kind })}
    ${supersede ? formField("successor", "Superseded by",
    "One of this rig's beads. This plan will point at it, and it will point back.",
    { value: f.fields.successor, list: "form-beads", placeholder: "a bead id" }) : ""}
    <div class="form-actions">
      <button type="button" class="btn small" data-close-again="1">Read my reason again</button>
    </div>
  </div>`;
}

/** Closing one plan, with the reason it is being closed for. */
function closingForm(m, f) {
  const b = m.byId.get(f.id) || {};
  const inRig = m.items.filter((x) => x.rig === f.rig && x.id !== f.id && !isClosed(x));
  return `
    <h3 class="pane-title">Close this plan</h3>
    <div class="pane-id"><span class="mono">${esc(f.id)}</span> ${esc(b.title || "")}</div>
    <p class="form-hint">Closing says the work is finished. It does not say the document
      is — a diagnosis whose whole deliverable was the analysis stays in the reading list,
      and this form is where you say which of those this is. Nothing is deleted: the plan,
      its history and its decisions stay exactly where they are, and the reason below is
      recorded as a decision on the bead as well as on the closure itself.</p>
    ${formField("reason", "Why it is closing",
    "What superseded it, or what was learned. “Not needed” tells nobody anything in "
    + "three months — this is the sentence somebody reads then.",
    { rows: 5, value: f.fields.reason })}
    ${f.read ? closeRead(f) : `<p class="form-hint">Press below and the console reads it
      back to you before anything is written.</p>`}
    ${beadList(inRig)}
    ${refuseHtml(f)}
    ${closeClash(f)}
    ${formFoot(f, !f.read ? "Read my reason"
    : f.reasons.length ? "Close it anyway" : "Close this plan")}`;
}

/** A closure refused because the bead moved. Like dispatchClash() and not like the
    editor's: there is nothing of the operator's to keep, because a closure is a
    statement about a bead that is no longer the bead it was made about. The one way on
    is to take what the store says now — which the refusal carried with it, so it is a
    press rather than a wait for the next read. */
function closeClash(f) {
  if (!f.conflicts.length) return "";
  return `<div class="form-clash">
    <h4>This bead moved while you were writing</h4>
    <p>Nothing was recorded and nothing was closed. ${
  f.conflicts.some((c) => c.field === "status" && c.now === "closed")
    ? "Somebody else has already closed it, and this console does not rewrite a "
      + "reason that is already on a bead."
    : "A closure is a statement about the bead as it stood — take what it says now, "
      + "then close that."}</p>
    ${f.conflicts.map((c) => `
      <div class="clash">
        <div class="clash-head"><span class="clash-field">${
  esc(FORM_LABEL[c.field] || c.field)}</span></div>
        <div class="clash-text">${esc(c.now || "(empty)")}</div>
      </div>`).join("")}
    <div class="form-actions">
      <button type="button" class="btn" data-close-repin="1">Take what it says now</button>
    </div>
  </div>`;
}

/** The refused closure, re-based on what the store actually holds. The refusal carried
    every pinned field as `bd` had it, which is fresher than the panel behind this form,
    so nothing has to be fetched — and nothing is closed here either: the operator still
    has to press. Deliberately does NOT clear the reason they wrote; the bead moving is
    not a reason to make somebody type their sentence again. */
function repinClose() {
  const f = state.form;
  if (!f || f.kind !== "close" || !f.now) return;
  f.pin = { ...f.now };
  f.conflicts = [];
  f.err = "";
  f.msg = "Re-based on what the bead says now. Read it, then close it.";
  paintForm();
  $("#form-note")?.focus();
}

/** The id picker behind both `parent` and `target`. A datalist rather than a select: a
    rig has hundreds of beads, and typing three characters of an id beats scrolling. */
function beadList(rows) {
  return `<datalist id="form-beads">${byKey(rows, (b) => b.id).slice(0, 400)
    .map((b) => `<option value="${esc(b.id)}">${esc(b.title)}</option>`).join("")}</datalist>`;
}

/** What the store has that the console did not. Shown in full, with the two choices that
    are actually available — never merged, and never resolved by guessing. */
function clashHtml(f) {
  if (!f.conflicts.length) return "";
  return `<div class="form-clash">
    <h4>${f.conflicts.length === 1 ? "One field" : `${f.conflicts.length} fields`}
      changed while you were writing</h4>
    <p>Nothing was saved. Read what the store has now, then either take it or write over
      it on purpose.</p>
    ${f.conflicts.map((c, i) => `
      <div class="clash">
        <div class="clash-head">
          <span class="clash-field">${esc(FORM_LABEL[c.field] || c.field)}</span>
          <button type="button" class="btn small" data-clash="theirs" data-clash-i="${i}">Take this one</button>
          <button type="button" class="btn small" data-clash="mine" data-clash-i="${i}">Keep mine</button>
        </div>
        <div class="clash-text">${esc(c.now || "(empty)")}</div>
      </div>`).join("")}
  </div>`;
}

/** The foot every form shares: what happened, then the way out and the way on. The note
    is focusable so a refusal can be given focus, and it is a live region so one that
    arrives while focus is elsewhere is still announced. */
function formFoot(f, label) {
  return `<div class="form-foot">
    <p id="form-note" tabindex="-1" class="form-note ${f.err ? "is-bad" : ""}"
       role="${f.err ? "alert" : "status"}" aria-live="polite">${esc(f.err || f.msg)}</p>
    <div class="form-actions">
      <button type="button" class="btn" data-form-cancel="1">Cancel</button>
      <button type="button" class="btn primary" data-form-save="1"${f.busy ? " disabled" : ""}>${
  esc(f.busy ? (f.kind === "dispatch" ? "Dispatching…"
    : f.kind === "close" ? (f.read ? "Closing…" : "Reading…") : "Saving…") : label)}</button>
    </div>
  </div>`;
}

/* ---- sending it ---- */

/** What differs from the baseline, and nothing else. See the note at the top of this
    section: a field nobody touched is a field this console has no business asserting. */
function touched(f) {
  return Object.fromEntries(Object.entries(f.fields)
    .filter(([k, v]) => !f.clipped.has(k) && v !== (f.base[k] ?? "")));
}

async function submitForm() {
  const f = state.form;
  if (!f || f.busy) return;
  if (f.kind === "mail") return void sendFromPane(f);
  if (f.kind === "close") return void closeSubmit(f);

  let body;
  if (f.kind === "new") {
    if (!f.fields.title.trim()) return void formFails("A new bead needs a title.");
    body = { rig: f.rig, parent: f.parent.trim(),
      fields: Object.fromEntries(Object.entries(f.fields).filter(([, v]) => v.trim())) };
    body.fields.title = f.fields.title;
  } else if (f.kind === "link") {
    if (!f.fields.target.trim()) return void formFails("Name the other bead.");
    body = { rig: f.rig, id: f.id, kind: f.fields.kind, target: f.fields.target.trim(),
      base: { parent: f.base.parent } };
  } else if (f.kind === "dispatch") {
    if (!CAN_DISPATCH) return void formFails("This console does not dispatch.");
    if (!f.fields.target) return void formFails("Say where this should go.");
    // `confirm` is exactly "the operator has now read the refusal below and pressed
    // again". It is set from what the server already objected to, so it can never say
    // yes to something nobody was warned about, and it is cleared on every new refusal.
    // The KEYS of the objections that are on screen right now — not a bare yes. The
    // server proceeds only over objections it can see were shown, so one that appeared
    // between the two presses stops this press too, which is what a confirmation is for.
    body = { rig: f.rig, id: f.id, target: f.fields.target, base: f.pin,
      confirm: f.reasons.map((r) => r.key) };
  } else {
    const fields = touched(f);
    if (!Object.keys(fields).length) return void formSays("Nothing has changed — nothing to save.");
    if (!f.fields.title.trim()) return void formFails("A bead has to keep a title.");
    body = { rig: f.rig, id: f.id, fields,
      base: Object.fromEntries(Object.keys(fields).map((k) => [k, f.base[k] ?? ""])) };
  }
  await postWrite(POSTS[f.kind], body, f);
}

/** One write, and everything that follows from it landing. The response is what the
    store now holds rather than what the form said, so the pane and the next baseline are
    both the truth — which is what keeps a second edit from colliding with the first. */
async function postWrite(path, body, f) {
  f.busy = true;
  f.err = "";
  // A dispatch spawns a polecat and boots a rig, so this is the one write here that can
  // sit for the better part of a minute. Saying so is the difference between waiting and
  // pressing again — and pressing again is a second agent.
  f.msg = f.kind === "dispatch"
    ? "Dispatching… spawning an agent takes a moment. Do not press again."
    : f.kind === "close" ? "Closing…" : "Saving…";
  paintForm();
  let j = null;
  try {
    const r = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body) });
    j = await r.json();
  } catch (e) {
    f.busy = false;
    return void formFails(`The console could not reach the server — ${e.message}. Nothing was saved.`);
  }
  f.busy = false;
  if (!j || !j.ok) {
    // Both are taken from THIS response rather than accumulated, so a refusal that has
    // been pressed through cannot leave `confirm` set for a later, different objection.
    f.conflicts = (j && j.conflicts) || [];
    f.reasons = (j && j.reasons) || [];
    // A refused dispatch comes back with the whole bead as the store has it — see
    // dispatch.py. Kept so "Read it again" is a re-read and not a request for one.
    f.now = (j && j.now) || null;
    f.nowClipped = (j && j.clipped) || [];
    return void formFails((j && j.error) || "The write failed and said nothing about why.");
  }
  // Landed. Take the store's answer as the new truth for the surface this form was on,
  // close the form, and ask for a fresh backlog — the server has already patched its
  // cached copy so the card moves now, and the real read overwrites that a beat later.
  const h = formHost();
  h.land({ rig: j.rig, id: j.id }, { key: key2(j.rig, j.id), data: j.prose || {} });
  // Through pick() rather than off `updated_at` directly, for the reason every other
  // date on this page goes through it: `bd`'s spelling of a field is not a contract. A
  // bead with no date at all leaves the note timeless rather than inventing one — this
  // console does not have a clock the store agrees with.
  h.say(j.detail || "Saved.", false, pick(j.bead || {}, BEAD_DATE));
  state.form = null;
  h.repaint();
  load(true);
  setTimeout(() => load(false), 2500);
}

/** Both presses of a closure, because they are one act and the difference between them
    is one word on the wire (gc-43d).

    THE FIRST PRESS WRITES NOTHING — not a comment, not a status, not a cache patch —
    and the server's read phase is explicit about that so a reader of either end can see
    it. That is what makes the confirming pass free to be refused: an operator who reads
    "you mean this was abandoned", decides they meant something else, and closes the tab
    leaves the bead exactly as they found it.

    THE SECOND PRESS IS AN ORDINARY WRITE and goes through postWrite() like every other
    one, because everything after "it landed" is the same everywhere — the store's answer
    becomes the surface's truth, the form closes, the note carries the store's own clock,
    and a fresh backlog is asked for. */
async function closeSubmit(f) {
  const reason = f.fields.reason.trim();
  if (!reason) {
    return void formFails("A closure needs a reason — that sentence is the whole point "
      + "of the record.");
  }
  if (!f.read) return void readCloseReason(f, reason);
  if (!f.fields.kind) {
    return void formFails("Say what kind of closure this is. The console guessed, and a "
      + "guess is not a filing — pick one, even if it is the one it guessed.");
  }
  if (f.fields.kind === "superseded" && !f.fields.successor.trim()) {
    return void formFails("A superseded plan names the plan that took it over — that id "
      + "is what makes this one findable again. Name it, or file this differently.");
  }
  await postWrite(POSTS.close, { rig: f.rig, id: f.id, phase: "close", reason,
    kind: f.fields.kind,
    successor: f.fields.kind === "superseded" ? f.fields.successor.trim() : "",
    base: f.pin,
    // The keys of the objections that are on screen right now, exactly as a dispatch
    // does it: confirming is confirming THESE, so one that appeared between the reading
    // pass and the press stops the press.
    confirm: f.reasons.map((r) => r.key) }, f);
}

/** The reading pass. Its answer seeds the kind box and nothing else — the operator's own
    corrections survive it, which is why the fields are only filled in where they are
    still empty. */
async function readCloseReason(f, reason) {
  f.busy = true;
  f.err = "";
  f.msg = "Reading it back…";
  paintForm();
  let j = null;
  try {
    const r = await fetch(POSTS.close, { method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rig: f.rig, id: f.id, phase: "read", reason }) });
    j = await r.json();
  } catch (e) {
    f.busy = false;
    return void formFails(`The console could not reach the server — ${e.message}. `
      + "Nothing was closed and your reason is still here.");
  }
  f.busy = false;
  if (!j || !j.ok) {
    f.reasons = (j && j.reasons) || [];
    return void formFails((j && j.error) || "The console could not read that back.");
  }
  f.read = j.read;
  f.reasons = j.reasons || [];
  if (!f.fields.kind) f.fields.kind = j.read.kind;
  if (!f.fields.successor) f.fields.successor = j.read.successor || "";
  f.msg = "Nothing has been written yet. Check the kind below, then press again.";
  paintForm();
  // The reading is the answer to the press, so it is what gets focus and what a screen
  // reader is left on — not the button that produced it.
  $("#form-note")?.focus();
}

/** One conflicted field, decided. Either way the baseline moves to what the store has,
    because that is now what this console knows about it — the difference between the two
    is only whose text is left in the box. Nothing is written until Save is pressed
    again, so "keep mine" is a decision the operator makes twice. */
function resolveClash(choice, i) {
  const f = state.form;
  const c = f && f.conflicts[i];
  if (!c) return;
  const label = FORM_LABEL[c.field] || c.field;
  f.base[c.field] = c.now;
  if (choice === "theirs") f.fields[c.field] = c.now;
  f.conflicts = f.conflicts.filter((_, n) => n !== i);
  f.msg = choice === "theirs"
    ? `${label} is now what the store has. Edit it if you wanted something else.`
    : `${label} will overwrite what the store has when you save.`;
  f.err = "";
  paintForm();
  $(`${formHost().el} [data-clash]`)?.focus();
}

/** A refused approval, taken up again on the plan the store actually holds.

    The bead does not have to be fetched for this: the refusal carried every pinned field
    as `bd` had it at the moment of the check, which is fresher than the surface behind
    this form (a backlog read runs every three minutes). So this re-seeds the form and the
    surface's own prose from that one answer — the plan is redrawn, the pin moves with it,
    and the next press approves what is now on screen. Nothing is dispatched here; the
    operator still has to read it and press.

    THE SURFACE HAS TO MOVE WITH THE PIN, on both tabs and for slightly different reasons.
    On the Board it is the pane the form will hand back to; on Plans it is the document
    above the form, which is where the plan is being read from in the first place — a pin
    that moved while the words above it did not would be an approval of something nobody
    was shown. Same fields, one place, whichever tab this is. */
function rereadForApproval() {
  const f = state.form;
  if (!f || f.kind !== "dispatch" || !f.now) return;
  f.pin = { ...f.now };
  f.clipped = new Set(f.nowClipped || []);
  f.conflicts = [];
  f.reasons = [];
  f.err = "";
  f.msg = "This is what the bead says now. Read it, then approve it.";
  const h = formHost();
  const key = key2(f.rig, f.id);
  const had = h.data();
  if (had && had.key === key) {
    // land() rather than a poke at the state: on Plans it also clears the "an agent
    // revised this" beat and re-bases the read that raises it, and being told about the
    // revision you were just shown by a refusal is the same noise twice.
    h.land(h.sel(), { key, data: { ...(had.data || {}), clipped: f.nowClipped || [],
      ...Object.fromEntries(FORM_PROSE.map(([k]) => [k, f.now[k] || ""])) } });
    h.repaint();
  }
  paintForm();
  $("#form-note")?.focus();
}

/** Put the reading pass back to the start, after the reason has been rewritten. The
    kind and the successor are cleared with it: they were seeded from a reading of a
    sentence that no longer exists, and carrying them forward would let a correction to
    the words leave the filing behind. */
function closeReadAgain() {
  const f = state.form;
  if (!f || f.kind !== "close") return;
  f.read = null;
  f.fields.kind = "";
  f.fields.successor = "";
  f.reasons = [];
  f.err = "";
  f.msg = "";
  paintForm();
  $(`${formHost().el} [data-edit="reason"]`)?.focus();
}

function formFails(reason) {
  const f = state.form;
  if (!f) return;
  f.err = reason;
  f.msg = "";
  paintForm();
}

/** The composer's Send, on the Board's pane and on the Plans tab alike. Deliberately the
    Mail tab's endpoint and nothing else — waking an agent is already an allowlisted
    write, and this is a second door onto it rather than a second write. The bead travels
    in the body so the agent knows which plan it is being asked about. */
async function sendFromPane(f) {
  let to = f.fields.to.trim();
  const subject = f.fields.subject.trim();
  let message = f.fields.message.trim();
  // A review send may leave To empty: the console picks the responder (gc-v9x), and the
  // pick comes back from the server below. Everything else still needs an address, because
  // a plain mail is the operator choosing who to wake and there is nothing to choose from.
  const picks = !!(f.notes.length || f.answers.length);
  if ((!to && !picks) || !subject || !message) {
    return void formFails(picks ? "Subject and message are both required."
      : "To, subject and message are all required.");
  }
  f.busy = true; f.err = ""; f.msg = "Sending…";
  paintForm();
  // The answers, first of the three (gc-cgp). They are the most consequential thing in
  // the pass — an answer is a decision, and the agent is about to act on it — so they are
  // recorded before anything else can fail, and they are recorded whether or not the
  // review beside them lands. Same bargain as the notes below: it says what it wrote and
  // never offers to write it twice.
  if (f.answers.length && !f.answered) {
    let j = null;
    try {
      const r = await fetch("/api/plan-answer", { method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rig: f.rig, id: f.id, answers: f.answers.map((a) => ({
          field: a.field, question: a.ask, options: a.options, choice: a.choice,
          recommended: a.rec, text: a.text })) }) });
      j = await r.json();
    } catch (e) {
      f.busy = false;
      return void formFails(`The console could not reach the server — ${e.message}. `
        + "Nothing was recorded and nothing was sent — your answers are still here.");
    }
    if (!j || !j.ok) {
      f.busy = false;
      return void formFails(`${(j && j.error) || "The answers could not be recorded."} `
        + "Nothing was sent — your answers are still here.");
    }
    f.answered = true;
    state.answers.hold = {};
    load(true);
  }
  // The review half of the send, and it goes BEFORE THE MAIL on purpose (gc-ljj). The
  // record is what makes the notes visible on the plan afterwards and what the agent can
  // go back to; the mail is the nudge that wakes it. A mail that went out about notes
  // nobody recorded is the pair the wrong way round — the agent would be asked to look at
  // a plan that says nothing about what it is being asked to look at.
  if (f.notes.length && !f.recorded) {
    let j = null;
    try {
      const r = await fetch("/api/bead-review", { method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rig: f.rig, id: f.id, notes: f.notes.map(
          (n) => ({ field: n.field, quote: n.quote, text: n.text })) }) });
      j = await r.json();
    } catch (e) {
      f.busy = false;
      return void formFails(`The console could not reach the server — ${e.message}. `
        + "Nothing was recorded and nothing was sent — your notes are still here.");
    }
    if (!j || !j.ok) {
      f.busy = false;
      return void formFails(`${(j && j.error) || "The review could not be recorded."} `
        + "Nothing was sent — your notes are still here.");
    }
    // Recorded, so they are the bead's now rather than this browser's. Emptying the
    // review here — before the mail — is what keeps a failed send from offering to
    // record the same pass a second time.
    f.recorded = true;
    state.review.notes = [];
    load(true);
  }
  // The third of the three, and the one that closes the loop (gc-v9x): who answers this.
  // It runs AFTER the two records and BEFORE the mail, which is the only order that reads
  // correctly afterwards — the record it writes says the notes were recorded "just now"
  // and names the responder the mail is about to wake. It is also the step that decides
  // the address, so nothing can be sent until it has answered.
  if (picks && !f.dispatched) {
    let j = null;
    try {
      const r = await fetch("/api/plan-respond", { method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rig: f.rig, id: f.id, target: to,
          notes: f.notes.length, answers: f.answers.length, open: f.open }) });
      j = await r.json();
    } catch (e) {
      f.busy = false;
      return void formFails(`The console could not reach the server — ${e.message}. `
        + "Nobody has been sent to answer this and no mail has gone; what you have already "
        + "recorded on the bead stays recorded. Press Send again.");
    }
    if (!j || !j.ok) {
      f.busy = false;
      return void formFails(`${(j && j.error) || "The console could not work out who "
        + "should answer this."} Nothing was sent.`);
    }
    f.dispatched = true;
    f.respondedTo = j.target;
    f.order = j.brief;
    load(true);
  }
  // Applied here rather than inside the block above, so that a SECOND press after a
  // failed mail addresses the same responder and carries the same work order. The record
  // on the bead names one agent; a retry that quietly went somewhere else — or, with the
  // box left empty, nowhere at all — would make that record wrong. The work order is
  // appended to whatever the operator wrote rather than merged into the box, for the
  // reason the hint above the box gives: the covering letter is theirs to edit, and what
  // the responder is ASKED to do is the console's, and is the same words that went onto
  // the bead. A responder reading only its inbox and a reader reading only the plan are
  // looking at one request, not two.
  if (picks && f.dispatched) {
    to = f.respondedTo;
    message = `${message}\n\n${f.order}`;
  }
  try {
    const r = await fetch("/api/mail", { method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ to, subject, type: "task", priority: 2,
        message: `${message}\n\n— from the Gas Town console, about ${f.rig} ${f.id}` }) });
    const j = await r.json();
    f.busy = false;
    // What is already on the bead, said in both failure and success — the two records are
    // separate writes and either can have landed while the mail did not.
    const kept = [f.recorded ? `${f.notes.length} note${f.notes.length === 1 ? "" : "s"}` : "",
      f.answered ? `${f.answers.length} answer${f.answers.length === 1 ? "" : "s"}` : ""]
      .filter(Boolean).join(" and ");
    const are = (f.recorded ? f.notes.length : 0) + (f.answered ? f.answers.length : 0) > 1
      ? "are" : "is";
    if (!j.ok) {
      // The bead now says a response was dispatched to somebody nobody woke. Left alone
      // that record would be a lie of exactly the kind gc-v9x is about, so it gets a
      // second entry saying so — dispatch.py's FAIL_MARK, one endpoint along. It is
      // fire-and-report: the send already failed and a failure to record the failure is
      // not something a second red box helps with, so it is folded into this one.
      // Once per dispatch record, not once per press: the bead already says nobody was
      // woken, and a second identical entry is a second permanent Dolt commit saying
      // what the first one said.
      const also = f.dispatched && !f.failedNoted ? await respondFailed(f, j.error) : "";
      return void formFails(`${j.error || "The send failed and said nothing about why."}${
        kept ? ` Your ${kept} ${are} recorded on ${f.id} and will not be written again — `
          + "this is only the mail that did not go, so nobody has been woken about it "
          + "yet." : ""}${also}`);
    }
    const h = formHost();
    h.say(`Sent to ${to}. It will wake and read ${f.id}.`
      + (f.respondedTo ? ` ${f.respondedTo} was sent to answer the review — that is `
        + `recorded on ${f.id} too, with why that role and what it was asked for: a `
        + "revised plan, not code." : "")
      + (kept ? ` The ${kept} ${are} recorded on the bead, each with the passage or the `
        + "question it is about." : ""), false);
    state.form = null;
    h.repaint();
    load(true);
  } catch (e) {
    f.busy = false;
    formFails(`The console could not reach the server — ${e.message}. Nothing was sent.`);
  }
}

/** The second half of recording the dispatch before the mail (gc-v9x): the mail did not
    go, so the bead is told that nobody was woken. Returns the sentence to add to the
    failure already on screen — never throws, and never turns into a second error, because
    the operator's problem is the send that failed and this is bookkeeping underneath it. */
async function respondFailed(f, why) {
  try {
    const r = await fetch("/api/plan-respond", { method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rig: f.rig, id: f.id, phase: "failed",
        reason: String(why || "the mail did not go and said nothing about why") }) });
    const j = await r.json();
    if (j && j.ok) {
      f.failedNoted = true;
      load(true);
      return ` The bead already says a response was dispatched to ${f.respondedTo}, so it `
        + "now also says nobody was woken for it.";
    }
  } catch { /* the sentence below covers this too — there is nothing else to try */ }
  return ` The bead says a response was dispatched to ${f.respondedTo} and the console `
    + "could not add that nobody was woken — say so there yourself, or press Send again.";
}

/* ---- wiring ---- */

// Typed values live in state, not in the DOM: a form that repaints (a conflict, a
// failure) has to come back with what was typed still in it. One handler, bound to both
// surfaces the forms can be painted on — see HOSTS.
function formTyping(ev) {
  const el = ev.target.closest("[data-edit]");
  if (!el || !state.form) return;
  const name = el.dataset.edit;
  if (name === "rig") {
    // The rig decides which beads the parent picker can offer, so this one redraws.
    state.form.rig = el.value;
    state.form.parent = "";
    return void paintForm();
  }
  // The kind of closure decides whether there is a successor to name, so this one
  // redraws — the same shape as `rig` above. Focus is put back on the control that was
  // just used, because a select the operator is arrowing through must not vanish from
  // under them; `restore` rather than a bare focus() so the page does not move (gc-tf5).
  if (name === "kind" && state.form.kind === "close") {
    state.form.fields.kind = el.value;
    paintForm();
    return void restore($(`${formHost().el} [data-edit="kind"]`));
  }
  if (name === "parent" && state.form.kind === "new") state.form.parent = el.value;
  else state.form.fields[name] = el.value;
}
$("#view-board").addEventListener("input", formTyping);
$("#view-plans").addEventListener("input", formTyping);

$("#board-new").onclick = () => {
  if (state.form) return void formInTheWay("board");
  state.sel = null;
  state.selData = null;
  openForm("new");
};

$("#board-q").oninput = (e) => { state.boardq = e.target.value.toLowerCase(); renderBoard(); };

// The foot of every page says what this console can write, so it has to say this too —
// a console that can start an agent is a different thing from one that cannot, and the
// operator should not have to open a tab to find out which one they are looking at.
if (CAN_DISPATCH) {
  $("#write-note").textContent = "read-only except mail, the bead editor, plan reviews, "
    + "closing a plan, approve-and-dispatch and Run the latest (those two, this machine "
    + "only) — no delete";
}

// One delegated listener over the whole tab: the board and the pane are both replaced
// wholesale on every render, and the pane's own links are cards by another name.
$("#view-board").addEventListener("click", (ev) => {
  if (ev.target.closest("[data-close-pane]")) return void closePane();
  // The form's own controls come first: they live inside the pane, which lives inside
  // this tab, and one of them (a pane link) is a card by another name.
  const open = ev.target.closest("[data-form]");
  if (open) return void openForm(open.dataset.form);
  if (ev.target.closest("[data-form-cancel]")) return void closeForm();
  if (ev.target.closest("[data-form-save]")) return void submitForm();
  if (ev.target.closest("[data-dispatch-reload]")) return void rereadForApproval();
  if (ev.target.closest("[data-close-again]")) return void closeReadAgain();
  if (ev.target.closest("[data-close-repin]")) return void repinClose();
  const clash = ev.target.closest("[data-clash]");
  if (clash) return void resolveClash(clash.dataset.clash, Number(clash.dataset.clashI));
  const card = ev.target.closest("[data-card]");
  if (card) return void selectBead(card.dataset.rig, card.dataset.card);
  const more = ev.target.closest("[data-more]");
  if (more) {
    const k = key2(more.dataset.moreLane, more.dataset.more);
    if (!state.boardMore.delete(k)) state.boardMore.add(k);
    return void renderBoard();
  }
  const lane = ev.target.closest("[data-lane]");
  if (!lane) return;
  if (!state.lanes.delete(lane.dataset.lane)) state.lanes.add(lane.dataset.lane);
  renderBoard();
});

/* ---------------- plans ----------------
   The Board tab says a plan EXISTS. This tab is where one gets read.

   It is here because of a specific failure, reported by the operator after using the
   planning pane for real: "it is impossible to view this." gc-ebv put the planning
   surface in a 390px aside that is hidden until the right card is clicked on the right
   tab at the right window width, and the first real plan written into it ran to three
   thousand characters of architecture — headings, ten numbered states, sub-points,
   an error-handling section and a list of open questions. A 390px column is not a
   container for that, and "hidden until you click the right thing" cost the operator
   three rounds of not finding it at all (gc-e71).

   FOUR THINGS ARE DELIBERATE HERE.

   THE PLAN IS THE CONTENT. It gets the width, a measure that reads like a document
   rather than a gutter, and an index beside it rather than above it. The index is every
   bead the backlog read marked as carrying one (`b.plan` — a design or acceptance
   criteria), newest first, which is the same bit the board draws on a card.

   IT IS RENDERED, NOT DUMPED. Agent-authored plans are structured documents: markdown
   headings, tables, nested lists and fenced code, alongside the caps headings and
   hanging-indent numbered states this town's agents wrote before markdown was on the
   table. Every other prose surface on this page is `.prose-box`, which pre-wraps and is
   correct there — those are excerpts. Here the structure IS the thing being read, so
   there is a renderer below (planBlocks/planNodes), it is hand-rolled, and it builds
   DOM nodes rather than markup because a plan is text an AGENT wrote into a page that
   can dispatch work. Read its header before touching a line of it — the parser is the
   small half and the reason it emits nodes is the whole of gc-cmk. The source is one
   press away at all times (`data-plan-raw`), because a rendered plan that looks wrong
   is a plan somebody needs to read unrendered, without going to a terminal for it.

   YOU REACT TO IT WITHOUT LEAVING IT. Feedback to an agent, the operator's own edit, and
   — since gc-d6t — the approval that puts an agent on it all open UNDER the plan rather
   than over it: this whole view exists because the plan was not readable while you were
   working on it, and a form that replaced it would put that back. Every one of them is an
   existing write (`POST /api/mail`, `bead-edit`, `bead-link`, `dispatch`) reached through
   the one block the Board's pane draws — beadActs(). No new endpoint, and no second copy
   of the conflict handling underneath them.

   THE APPROVAL BELONGS HERE MOST OF ALL, which is why gc-e71 was wrong to leave it out
   and the operator said so: "i should be able to send for approval from the plans tab
   right?" A dispatch is gated on a human having read the plan, and this is the tab where
   a plan gets read — sending them to the Board to find the card again put the decision
   one tab away from the reading it depends on. All four of gc-dzd's guards are the same
   guards: the control is not built at all off the loopback (CAN_DISPATCH), the approval
   pins every field as it was drawn, it is recorded on the bead before anything runs, and
   it is one at a time with a second press for a repeat.

   AND IT SAYS WHEN THE PLAN MOVED. Agents rewrite these beads continuously. Silent
   replacement under a reader is the failure mode, so the backlog read's landing time is
   tracked, the prose is re-read when it changes, and what changed is said out loud —
   in a beat on the page and in a live region for a screen reader. */

/* The five long fields a bead carries its thinking in, in the order a plan is READ
   rather than the order it is stored: what to do, how anybody will know it is done,
   the ground it was decided on, then the running commentary. */
const PLAN_FIELDS = [
  ["design", "Proposed plan"],
  ["acceptance", "Acceptance criteria"],
  ["desc", "Gathered context"],
  ["notes", "Notes"],
  ["reason", "Why it closed"],
];
const planKey = () => (state.plan ? key2(state.plan.rig, state.plan.id) : "");
/** The same plan, named the way the SERVER names it — history.key(). Deliberately not
    key2(): that one is an internal state key whose spelling nothing outside this file
    depends on, and this one goes on the wire and into a payload's keys. Two names for
    one thing is a bug waiting; two names for two things that only look alike is not. */
const planRef = () => (state.plan ? `${state.plan.rig}/${state.plan.id}` : "");
const planLabel = (k) => (PLAN_FIELDS.find(([f]) => f === k) || [k, k])[1];
/** "a", "a and b", "a, b and c" — a sentence, because the beat below is one. */
const listWords = (xs) => (xs.length < 2 ? xs.join("")
  : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

/** When the backlog read behind the open plan last landed, on the SERVER's clock: `age`
    is measured against the snapshot's own `at`, so this is stable even where the browser
    disagrees about the time. It is the only signal that separates a revision arriving
    from a repaint happening, and every other panel on this page gets away without one
    because none of them is a document somebody is in the middle of reading. */
function backlogLanded() {
  const p = panel("backlog");
  const at = state.snap && state.snap.at;
  return at == null || p.age == null ? null : at - p.age;
}

/* ---- the renderer ----
   Markdown, to the extent an engineering document needs it — headings, paragraphs,
   emphasis, inline code, fenced blocks that keep their language, nested lists, tables,
   blockquotes, rules and links — plus the four conventions this town's agents were
   already writing before markdown was on the table. It is hand-rolled and it stays
   hand-rolled: a markdown dependency breaks the project's first constraint, and putting
   the renderer on the server would make a second place that generates markup, which
   graph.py's header is explicit about not wanting company in. Vendoring one was the
   other option on gc-cmk and it lost on the second point below, not the first: the
   sanitising has to be ours either way, and a library's parser plus our own emitter is
   the same amount of code we own with a supply chain attached.

   THE SECURITY POINT IS THE WHOLE BEAD. Plans are written by AGENTS, and this page can
   start one: `bead-edit` and `mail` from anywhere, `dispatch` on the loopback. Rendering
   agent-authored text here is an injection path into a tool that dispatches work, and an
   agent does not have to be hostile to produce markup — a bead quoting a stack trace, a
   plan citing an HTML snippet, a summary of somebody's web page. All of those carry
   angle brackets in the ordinary course of the job. So this renderer never produces a
   string of markup at all, and four rules hold it to that:

   1. PARSE TO A STRUCTURE, THEN BUILD NODES. planBlocks() returns data; planNodes()
      turns it into elements with createElement and text with createTextNode. Nothing
      here is assigned to innerHTML, so there is no context in which a `<` from a plan
      could be parsed as a tag. That is a stronger property than escaping correctly,
      because it does not depend on somebody getting esc() right in a branch added next
      year — it is the difference between the page's one innerHTML exception (graph.py,
      which had to take on the obligation itself) and not needing an exception.
   2. ALLOWLIST WHAT IS EMITTED. PL_TAGS and PL_ATTRS are the complete set of elements
      and attributes this renderer can create; pel() throws on anything else. The list
      IS the specification, so growing it is a deliberate act with a diff attached.
   3. NO RAW HTML PASSTHROUGH, however convenient. Markdown's inline-HTML rule is not
      implemented and must not be: `<b>` in a plan is three characters and a letter. If
      a plan needs something markdown lacks, we extend the allowlist on purpose.
   4. HREF IS http, https OR mailto AND NOTHING ELSE — planHref(). A link that fails
      that test is drawn as the source text the author typed, so a plan that tries to
      link to `javascript:` LOOKS like one rather than reading as prose with a quietly
      dead link in it.

   FOUR CONVENTIONS ARE THE TOWN'S RATHER THAN MARKDOWN'S, and every one of them answers
   a real line from a real plan (gc-lzc) rather than a specification:

   IT REFLOWS. Plans arrive hard-wrapped at whatever width the agent's terminal was, and
   preserving those breaks means the measure is set by a tmux pane rather than by the
   reader's screen — which is `.prose-box`'s behaviour and is exactly what "it is
   impossible to view this" was about. So continuation lines are joined into their
   paragraph and the browser wraps them to the column. The three things that must NOT be
   reflowed are protected: a fenced block, a run of box-drawing characters, and a table,
   all of which come through verbatim or in a box that scrolls on its own.

   A CAPS LINE IS A HEADING. Agents here write section heads in capitals far more often
   than they write `##`, and both have to work — an existing plan does not get worse the
   day markdown arrives.

   EVERY MARKER IS THE AUTHOR'S. An ordered list draws the number that was typed rather
   than one the browser counted, because a plan says things like "states 7-8" about
   itself and a renumbered list would make that sentence wrong.

   A NAME, A GAP AND A KIND is a numbered state — see the `lead` block below. */

/* The complete set of elements and attributes the renderer may create. Anything not on
   these two lists is a bug rather than a fallback, and pel() says so loudly the first
   time it is asked — which in this project means the first run of `--demo`.

   `button` and the four attributes under it are gc-8v0's, and they are the deliberate
   act this comment asks for: a mermaid fence draws as a picture, and a picture needs a
   named, focusable control that shows the text it was drawn from. Nothing in a PLAN's
   text can reach them — every string that lands on one of these is a constant in this
   file or an id this file computed.

   `mark`, `textarea`, `label` and the five attributes on the last line are gc-ljj's, and
   they are the same deliberate act. A review anchors to a QUOTED PASSAGE, so the passage
   has to be marked where it sits in the plan, and the note written against it is a box
   that opens in place — both of which are elements built around text this console did
   not write. They go through pel() rather than beside it precisely because that is the
   guarantee: the operator's note round-trips through the database and comes back as
   untrusted input, so it is a text node like every sentence of the plan around it.

   `aria-pressed` and the three `data-q*` attributes are gc-cgp's, and they are the third.
   An open question in a plan draws as a card whose OPTIONS ARE BUTTONS — a question's
   options are written by an agent, so every one of them is untrusted text sitting on a
   control, which is precisely the case this allowlist exists for. Note what is NOT here
   and is not an oversight: no `input`, no `name`, no `value`. A radio group would have
   been the obvious way to draw a multiple choice and it would have meant putting an
   agent's text into a `value` attribute the page then reads back; a pressed button says
   the same thing to a screen reader, carries its text as a child node, and the choice
   lives in state where it was already going to live. */
const PL_TAGS = new Set(["section", "h3", "h4", "h5", "h6", "p", "span", "div", "ul",
  "ol", "li", "pre", "code", "blockquote", "hr", "table", "thead", "tbody", "tr", "th",
  "td", "a", "strong", "em", "button", "mark", "textarea", "label"]);
const PL_ATTRS = new Set(["class", "tabindex", "role", "scope", "aria-label",
  "aria-hidden", "href", "target", "rel", "data-lang",
  "id", "type", "aria-expanded", "aria-controls", "data-mmd",
  "data-field", "data-rv", "data-rvact", "rows", "for", "placeholder",
  "aria-describedby", "maxlength",
  "aria-pressed", "data-q", "data-qact", "data-qi"]);

/** One element, allowlisted. Children are Nodes or strings, and a string becomes a TEXT
    node — which is the whole point of the file: there is no path from a plan's text to
    markup, in any branch, including the ones nobody has written yet. */
function pel(tag, attrs, kids) {
  if (!PL_TAGS.has(tag)) throw new Error(`plan renderer: <${tag}> is not allowlisted`);
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (!PL_ATTRS.has(k)) throw new Error(`plan renderer: @${k} is not allowlisted`);
    node.setAttribute(k, String(v));
  }
  for (const kid of kids || []) if (kid != null) node.append(kid);
  return node;
}

/** Markup this console wrote itself, as nodes. It is here so the four "there is nothing
    to draw" boxes can be the same ones the rest of the page uses — every string that
    reaches it is a constant in this file, and anything from a bead goes through pel()
    and a text node instead. A `<template>` rather than a `<div>` so the element arrives
    without a wrapper around it. */
function planStatic(html) {
  const t = document.createElement("template");
  t.innerHTML = html;
  return t.content;
}

/** http, https and mailto. Nothing else, and nothing clever: everything at or below
    U+0020 (plus DEL) is stripped BEFORE the test, so `java\tscript:` and a newline in
    the middle of a scheme fail the same way the plain spelling does. Entities are not a
    concern here for the reason the whole file exists — this text is never parsed as
    HTML, so `&#106;avascript:` is literally those characters and matches nothing. */
function planHref(raw) {
  const url = String(raw || "").replace(/[\u0000-\u0020\u007F]/g, "");
  return /^(?:https?:|mailto:).+/i.test(url) ? url : null;
}

/* ---- inline ----
   A left-to-right scan rather than one large regex, because the rules interact: a code
   span suspends every other rule inside it, a backslash suspends the next character,
   and emphasis nests. Each matcher returns the node's ingredients and the index to
   carry on from; anything that does not match is literal text, which is the safe
   default at every step and the reason a half-written construct degrades to what the
   author typed instead of eating the rest of the paragraph.

   `_` is deliberately fussier than `*`: `max_retry_count` is ordinary prose in an
   engineering plan, so underscore emphasis only opens and closes at a word boundary.
   Asterisks have no such problem and take the loose rule. */
const PL_ESCAPABLE = "\\`*_{}[]()#+-.!|>~";
const PL_WORD = /[A-Za-z0-9_]/;
/* A URL written on its own, in either of the two spellings a plan uses: in angle
   brackets, or bare in the middle of a sentence. Both end up in planHref() like every
   other link, so there is one allowlist and not three. */
const PL_AUTO = /^<([A-Za-z][A-Za-z0-9+.-]*:[^\s<>]+)>/;
const PL_BARE = /^https?:\/\/[^\s<>`]+/i;

/** A code span: a run of n backticks closed by a run of exactly n. The longer-run rule
    is what lets a span carry a backtick — ``a ` b`` — and one leading and trailing
    space is dropped as a pair, which is how ``` ` ``` is written at all. */
function plCode(text, i) {
  let n = 0;
  while (text[i + n] === "`") n++;
  for (let j = i + n; j < text.length; j++) {
    if (text[j] !== "`") continue;
    let k = j;
    while (text[k] === "`") k++;
    if (k - j === n) {
      const body = text.slice(i + n, j);
      return body ? { end: k, text: body.replace(/^ (.*[^ ]) $/, "$1") } : null;
    }
    j = k - 1;
  }
  return null;
}

/** `[label](url "title")`. Brackets nest, parentheses nest one deep (a Wikipedia URL
    has a pair in it), a backslash escapes either, and the title is read and discarded.
    `href` comes back null when planHref() refuses the scheme — the caller draws the
    author's own source in that case rather than a link that goes nowhere. */
function plLink(text, i) {
  let depth = 0;
  let j = i;
  for (; j < text.length; j++) {
    const c = text[j];
    if (c === "\\") { j++; continue; }
    if (c === "`") { const code = plCode(text, j); if (code) { j = code.end - 1; continue; } }
    if (c === "[") depth++;
    else if (c === "]" && !--depth) break;
  }
  if (j >= text.length || text[j + 1] !== "(") return null;
  let par = 1;
  let raw = "";
  let k = j + 2;
  for (; k < text.length; k++) {
    const c = text[k];
    if (c === "\\" && text[k + 1]) { raw += text[++k]; continue; }
    if (c === "(") par++;
    else if (c === ")" && !--par) break;
    raw += c;
  }
  if (par) return null;
  const target = raw.trim().split(/\s/)[0] || "";
  return { end: k + 1,
    label: text.slice(i + 1, j),
    href: planHref(target.replace(/^<(.*)>$/, "$1")) };
}

/** `*em*`, `**strong**`, and `***both***` — the opener takes at most two delimiters and
    the closer is measured from the END of its run, which is what makes the three-star
    spelling nest instead of stranding a stray asterisk. A delimiter run that is not
    closed, or that wraps nothing, is not emphasis and comes back null. */
function plEmph(text, i) {
  const ch = text[i];
  let run = 0;
  while (text[i + run] === ch) run++;
  const n = Math.min(run, 2);
  if (ch === "_" && PL_WORD.test(text[i - 1] || "")) return null;
  if (!text[i + n] || /\s/.test(text[i + n])) return null;
  for (let j = i + n; j < text.length; j++) {
    const c = text[j];
    if (c === "\\") { j++; continue; }
    if (c === "`") { const code = plCode(text, j); if (code) { j = code.end - 1; continue; } }
    if (c !== ch) continue;
    let k = j;
    while (text[k] === ch) k++;
    const body = k - n > i + n ? text.slice(i + n, k - n) : "";
    if (k - j < n || !body || /\s$/.test(body)
        || (ch === "_" && PL_WORD.test(text[k] || ""))) { j = k - 1; continue; }
    return { end: k, body, strong: n === 2 };
  }
  return null;
}

/** A URL standing on its own. The trailing-punctuation trim is what keeps the full stop
    at the end of a sentence out of the href, and a closing bracket only leaves the URL
    when there is no opening one inside it — a wiki link ends in a parenthesis on
    purpose. Returns null when planHref() refuses the scheme, and the caller then leaves
    the author's characters exactly where they were. */
function plAuto(text, i) {
  const angled = PL_AUTO.exec(text.slice(i));
  if (angled) {
    const href = planHref(angled[1]);
    return href ? { end: i + angled[0].length, url: angled[1], href } : null;
  }
  if (PL_WORD.test(text[i - 1] || "")) return null;
  const bare = PL_BARE.exec(text.slice(i));
  if (!bare) return null;
  let url = bare[0].replace(/[.,;:!?'"]+$/, "");
  while (url.endsWith(")") && !url.includes("(")) url = url.slice(0, -1);
  const href = planHref(url);
  return href ? { end: i + url.length, url, href } : null;
}

/** One line of prose, as nodes. `noLink` is set while rendering a link's own label — an
    `<a>` inside an `<a>` is not markup the browser would have built from a string, and
    building it by hand is the one way this file could produce something a parser would
    have refused. Emphasis carries the flag down with it. */
function planInline(text, noLink) {
  const src = String(text || "");
  const out = [];
  let buf = "";
  const flush = () => { if (buf) { out.push(document.createTextNode(buf)); buf = ""; } };
  for (let i = 0; i < src.length;) {
    const c = src[i];
    if (c === "\\" && PL_ESCAPABLE.includes(src[i + 1] || "")) {
      buf += src[i + 1];
      i += 2;
      continue;
    }
    if (c === "`") {
      const m = plCode(src, i);
      if (m) { flush(); out.push(pel("code", { class: "mono pl-icode" }, [m.text])); i = m.end; continue; }
    }
    if (c === "[" && !noLink) {
      const m = plLink(src, i);
      if (m) {
        flush();
        // A refused scheme keeps the author's own characters, brackets and all. Dropping
        // to the label alone would read as ordinary prose and hide the refusal, which is
        // the one thing this branch exists to make visible (gc-cmk).
        out.push(m.href
          ? pel("a", { class: "pl-link", href: m.href, target: "_blank",
            rel: "noopener noreferrer" }, planInline(m.label, true))
          : document.createTextNode(src.slice(i, m.end)));
        i = m.end;
        continue;
      }
    }
    if (c === "*" || c === "_") {
      const m = plEmph(src, i);
      if (m) {
        flush();
        out.push(pel(m.strong ? "strong" : "em", { class: m.strong ? "pl-strong" : "pl-em" },
          planInline(m.body, noLink)));
        i = m.end;
        continue;
      }
    }
    if ((c === "<" || c === "h" || c === "H") && !noLink) {
      const m = plAuto(src, i);
      if (m) {
        flush();
        out.push(pel("a", { class: "pl-link", href: m.href, target: "_blank",
          rel: "noopener noreferrer" }, [m.url]));
        i = m.end;
        continue;
      }
    }
    buf += c;
    i++;
  }
  flush();
  return out;
}

/* ---- blocks ---- */
const PL_FENCE = /^\s*(`{3,}|~{3,})[ \t]*([^\s`~]*)/;
const PL_ATX = /^(#{1,6})\s+(.*)$/;
const PL_ORDER = /^(\(?\d{1,3}[.)])\s+(.*)$/;
const PL_BULLET = /^([-*•·+])\s+(.*)$/;
/* Three or more of ONE mark, alone on the line — the backreference matters, or `-*-` is
   a horizontal rule. Checked before the list rules, because `- - -` is a rule and `- x`
   is a bullet and they start with the same two characters. */
const PL_RULE = /^([-*_])[ \t]*(?:\1[ \t]*){2,}$/;
/* The row under a table's head. It has to have a pipe in it: a lone `---` is the rule
   above, and a one-column table nobody wrote a pipe in is not worth the ambiguity. */
const PL_TDELIM = /^\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?$/;
/* Box drawing and block elements only — U+2500..U+259F. Emphatically NOT the em dash at
   U+2014, which agent prose is full of and which sits nowhere near this range. */
const PL_ART = /[\u2500-\u259F]/g;
/* A caps line is this town's heading. It has to be short, have letters, have no
   lowercase and not end like a sentence — "THE ONLY NON-IDEMPOTENT STEP AND THE ONE
   THAT WILL HURT YOU. Card issuance" is a real line and is not a heading. */
const PL_CAPS = (t) => t.length <= 78 && /[A-Z]{2}/.test(t) && t === t.toUpperCase()
  && !/[.!?]$/.test(t);
/** The info string on a fence. Kept because the language is worth showing a reader and
    because gc-8v0 has to find its own blocks by it afterwards — and narrow on purpose,
    since it is written into an attribute: letters, digits and a little punctuation, or
    nothing at all. */
const planLang = (info) => (/^[A-Za-z0-9][\w+#.-]{0,23}$/.test(info || "") ? info : "");

/** A verbatim run, with the indent it was carrying stripped — a diagram indented under
    a list item is still a diagram, not a diagram plus five spaces of margin. */
function planDedent(rows) {
  const live = rows.filter((r) => r.trim());
  if (!live.length) return "";
  const width = Math.min(...live.map((r) => r.length - r.trimStart().length));
  return rows.map((r) => r.slice(width)).join("\n").replace(/\s+$/, "");
}

/** One table row, split on unescaped pipes, with the outer pair dropped. The `\|` a cell
    needs to contain a pipe is resolved HERE rather than in the inline scanner, because
    the split has to happen before anything else looks at the text. */
function plCells(row) {
  const src = row.trim().replace(/^\|/, "").replace(/([^\\])\|$/, "$1");
  const out = [];
  let cur = "";
  for (let i = 0; i < src.length; i++) {
    if (src[i] === "\\" && src[i + 1] === "|") { cur += "|"; i++; continue; }
    if (src[i] === "|") { out.push(cur.trim()); cur = ""; continue; }
    cur += src[i];
  }
  out.push(cur.trim());
  return out;
}
const plAlign = (c) => (c.startsWith(":") && c.endsWith(":") ? "c"
  : c.endsWith(":") ? "r" : c.startsWith(":") ? "l" : "");

/** One prose field, as a tree of blocks. Lists nest by indentation, with a ±2 tolerance
    because " 10." sits one column left of "  9." whenever the numbers are right-aligned
    — and losing the list there would restart the numbering mid-plan. */
function planBlocks(text) {
  const lines = String(text || "").replace(/\r\n?/g, "\n").replace(/\t/g, "    ").split("\n");
  const roots = [];
  const frames = [];        // open lists, outermost first
  let para = null;          // the paragraph currently taking continuation lines
  let paraAt = 0;           // the indent a line has to reach to continue it

  const items = (f) => f.list.items[f.list.items.length - 1].blocks;
  const into = () => (frames.length ? items(frames[frames.length - 1]) : roots);
  const closeTo = (indent) => {
    while (frames.length && frames[frames.length - 1].indent > indent) frames.pop();
  };
  /* Anything that is neither a list item nor prose: it lands inside whatever list is
     open at its indent, and it ends the paragraph that was taking continuations. */
  const block = (indent, node) => { closeTo(indent); para = null; into().push(node); };

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i].replace(/\s+$/, "");
    if (!raw.trim()) { para = null; continue; }
    const indent = raw.length - raw.trimStart().length;
    const body = raw.trim();

    const fence = raw.match(PL_FENCE);
    if (fence) {
      const shut = new RegExp(`^\\s*\\${fence[1][0]}{${fence[1].length},}\\s*$`);
      const buf = [];
      for (i++; i < lines.length && !shut.test(lines[i]); i++) buf.push(lines[i]);
      block(indent, { t: "pre", text: planDedent(buf), lang: planLang(fence[2]) });
      continue;
    }
    if (PL_RULE.test(body)) { block(indent, { t: "hr" }); continue; }
    const atx = body.match(PL_ATX);
    if (atx) {
      frames.length = 0;
      para = null;
      roots.push({ t: "h", level: Math.min(atx[1].length, 3),
        text: atx[2].replace(/\s+#+$/, "") });
      continue;
    }
    // Three box characters, not one: a stray glyph in a sentence must not turn the rest
    // of the paragraph into a code block, and a real diagram never has fewer.
    if ((raw.match(PL_ART) || []).length >= 3) {
      const buf = [raw];
      while (i + 1 < lines.length && lines[i + 1].trim()) buf.push(lines[++i]);
      block(indent, { t: "pre", text: planDedent(buf) });
      continue;
    }
    // A table is its head, the row of dashes under it, and every piped line after. The
    // dashes are what make it a table — a paragraph with a pipe in it is a paragraph.
    const delim = body.includes("|") && lines[i + 1] && lines[i + 1].includes("|")
      && PL_TDELIM.test(lines[i + 1].trim()) ? plCells(lines[i + 1].trim()) : null;
    if (delim && delim.length === plCells(body).length) {
      const head = plCells(body);
      const align = head.map((_, c) => plAlign(delim[c]));
      const rows = [];
      i++;
      while (lines[i + 1] && lines[i + 1].trim() && lines[i + 1].includes("|")) {
        const cells = plCells(lines[++i].trim());
        // Ragged rows are padded and over-long ones are cut, which is what every other
        // markdown does — a table that silently grew a column would be worse.
        rows.push(head.map((_, c) => cells[c] || ""));
      }
      block(indent, { t: "table", head, align, rows });
      continue;
    }
    if (body.startsWith(">")) {
      const buf = [];
      while (i < lines.length && lines[i].trim().startsWith(">")) {
        buf.push(lines[i++].trim().replace(/^>[ \t]?/, ""));
      }
      i--;
      block(indent, { t: "quote", blocks: planBlocks(buf.join("\n")) });
      continue;
    }
    const ord = body.match(PL_ORDER);
    const mark = ord || body.match(PL_BULLET);
    if (mark) {
      const ordered = !!ord;
      while (frames.length && indent < frames[frames.length - 1].indent - 2) frames.pop();
      let top = frames[frames.length - 1];
      // A bullet where numbers were is a different list at the same level, not the next
      // item of this one.
      if (top && Math.abs(indent - top.indent) <= 2 && top.list.ordered !== ordered) {
        frames.pop();
        top = frames[frames.length - 1];
      }
      if (!top || indent > top.indent + 2) {
        const list = { t: "list", ordered, items: [] };
        into().push(list);
        frames.push({ indent, list });
      }
      const list = frames[frames.length - 1].list;
      // A step written as a name, a gap, and what kind of thing it is —
      // "ValidateRequest            Task, Lambda" — is the shape this town's plans use
      // for a numbered state, and reflowing it into the sentence below would run all
      // three together. Three spaces or more is the signal; ordinary prose never has
      // them. The description then starts its own paragraph rather than trailing the
      // name, which is what makes the states visually distinct at all.
      const gap = mark[2].match(/^(\S.*?\S|\S)\s{3,}(\S.*)$/);
      para = gap ? null : { t: "p", text: mark[2] };
      list.items.push({ mark: mark[1],
        blocks: [gap ? { t: "lead", text: gap[1], aside: gap[2] } : para] });
      paraAt = indent + 1;
      continue;
    }
    if (para && indent >= paraAt) {
      para.text += ` ${body}`;
      continue;
    }
    if (!para && PL_CAPS(body)) {
      // Only where a block starts. Mid-paragraph a caps line is somebody shouting, and
      // promoting it to a heading would cut the sentence it belongs to in half. Its
      // level is not decided here: see the note at the end of this function.
      frames.length = 0;
      roots.push({ t: "h", level: null, text: body });
      continue;
    }
    closeTo(indent);
    para = { t: "p", text: body };
    paraAt = indent;
    into().push(para);
  }
  /* Heading levels are decided here, at the end, because they are relative to the field
     rather than absolute — and because a caps heading has no number on it to be relative
     to. Two rules, and both are about the outline a screen reader reads out:

     A CAPS LINE IS AS DEEP AS THE SHALLOWEST `#` IN THE FIELD. The two spellings are
     peers when a plan mixes them — an agent writing "OPEN QUESTIONS" under a run of `##`
     sections means another section, not a sub-section of the last one.

     THE SHALLOWEST HEADING IS THE TOP. A plan whose headings are all `##` still starts at
     the top of its own document; leaving it at `<h5>` under the section's `<h3>` puts a
     gap in the outline that nothing in the text explains.

     Headings only ever land in `roots`, so this is the whole set of them. */
  const heads = roots.filter((b) => b.t === "h");
  const atx = heads.filter((b) => b.level != null).map((b) => b.level);
  const top = atx.length ? Math.min(...atx) : 1;
  for (const b of heads) b.level = Math.max(1, (b.level ?? top) - top + 1);
  return roots;
}

/* ---- blocks, as elements ---- */

/** A verbatim block: a fence, or a run of box drawing. Focusable and named, because it
    scrolls sideways when the content is wider than the measure and a scroll only a mouse
    can reach is not on this page. A fence keeps its info string on the `<code>` element
    in `data-lang` — shown to the reader as a label beside the block, and left in the DOM
    for the diagram section below to find its own blocks by.

    ONE INFO STRING IS DRAWN RATHER THAN QUOTED (gc-8v0): a ```mermaid fence is a picture
    and goes to planDiagram(). Everything else — including a fence in a language nobody
    here has heard of — is text, which is the safe default and stays the default. */
function planPre(b) {
  if (b.lang === "mermaid") return planDiagram(b);
  return planCode(b);
}

function planCode(b) {
  const pre = pel("pre", { class: "pl-pre", tabindex: "0", role: "group",
    "aria-label": b.lang ? `Code block, ${b.lang}` : "Preformatted block" },
  [b.lang ? pel("code", { class: "pl-code", "data-lang": b.lang }, [b.text]) : b.text]);
  return b.lang
    ? pel("div", { class: "pl-codewrap" }, [pel("span", { class: "pl-lang" }, [b.lang]), pre])
    : pre;
}

/** A table, in a box that scrolls. The box is what keeps a nine-column table from
    widening the whole document, and it is focusable for the same reason the `<pre>`
    above it is: the scroll has to belong to the keyboard too. */
function planTable(b) {
  const cell = (tag, text, i) => pel(tag, {
    class: b.align[i] ? `pl-al-${b.align[i]}` : null,
    scope: tag === "th" ? "col" : null,
  }, planInline(text));
  return pel("div", { class: "pl-tw", tabindex: "0", role: "group", "aria-label": "Table" }, [
    pel("table", { class: "pl-table" }, [
      pel("thead", {}, [pel("tr", {}, b.head.map((c, i) => cell("th", c, i)))]),
      pel("tbody", {}, b.rows.map((r) => pel("tr", {}, r.map((c, i) => cell("td", c, i))))),
    ]),
  ]);
}

/** One block. `<ol>` keeps the semantics a screen reader announces; the marker beside it
    is the author's own and is hidden from that announcement so the item is not numbered
    twice. */
function planNode(b) {
  if (b.t === "question") return planQuestion(b);
  if (b.t === "h") return pel(`h${3 + b.level}`, { class: "pl-h" }, planInline(b.text));
  if (b.t === "hr") return pel("hr", { class: "pl-hr" });
  if (b.t === "pre") return planPre(b);
  if (b.t === "table") return planTable(b);
  if (b.t === "quote") return pel("blockquote", { class: "pl-quote" }, [planNodes(b.blocks)]);
  if (b.t === "lead") {
    return pel("p", { class: "pl-lead" }, [
      pel("span", { class: "pl-lead-main" }, planInline(b.text)),
      pel("span", { class: "pl-aside" }, planInline(b.aside)),
    ]);
  }
  if (b.t === "list") {
    return pel(b.ordered ? "ol" : "ul", { class: "pl-list" }, b.items.map((it) =>
      pel("li", { class: "pl-item" }, [
        pel("span", { class: "pl-mark", "aria-hidden": "true" }, [it.mark]),
        pel("div", { class: "pl-body" }, [planNodes(it.blocks)]),
      ])));
  }
  return pel("p", { class: "pl-p" }, planInline(b.text));
}

function planNodes(blocks) {
  const frag = document.createDocumentFragment();
  for (const b of blocks) if (b) frag.append(planNode(b));
  return frag;
}

/** One field, rendered. `qBlocks()` sits between the parser and the emitter rather than
    inside either (gc-cgp): a question is not a new markdown construct, it is a RECOGNITION
    over blocks the parser already produced — a fence with an info string, or a section the
    plan headed OPEN QUESTIONS. Keeping it a separate pass is what lets the same recognition
    run over a snippet from another plan for the cross-plan list, with no second parser and
    no server-side one. See the "open questions" section below. */
const planProse = (text, field) => planNodes(qBlocks(planBlocks(text), field));

/* ---- diagrams ----

   A ```mermaid fence draws as a picture (gc-8v0). The work heading for this tab is state
   machines, data models and eventually netcode, all of which are diagrams before they
   are code — and the plan that prompted this was already written, with a flowchart in
   it, and arrived on the page as literal text.

   VENDORED, PINNED, LOCAL, LAZY. Mermaid is the only third-party code in this project
   and it is here under conditions rather than by default — see static/vendor/README.md
   for the version, the source, the hash and the chain that ties them together, and
   CLAUDE.md for the argument. Four of those conditions are enforced here rather than
   there: it is served from /static (no CDN — this is a localhost tool, and a CDN is a
   privacy leak and an outage waiting to happen), it is 3.4 MiB and is therefore fetched
   the FIRST TIME A PLAN ACTUALLY HAS A DIAGRAM IN IT rather than on page load, it is
   fetched once per session, and nothing on any read path waits for it.

   IT IS NOT TRUSTED WITH THE PAGE, WHICH IS THE WHOLE POINT. Mermaid renders to a STRING
   of SVG, and SVG is markup with a script element in its vocabulary — so handing that
   string to innerHTML would undo gc-cmk's entire argument on the very tab that argument
   was made for. Three layers instead, and none of them is optional:

   1. MERMAID'S OWN GATE: securityLevel "strict", which is its strictest non-iframe
      setting. It encodes HTML tags found in diagram labels rather than parsing them,
      and it disables `click` — the directive that binds a callback or a link to a node.
      We also never call the `bindFunctions` its renderer hands back, which is the other
      half of that same switch. `htmlLabels` is off as well, so a label is SVG text and
      no <foreignObject> full of HTML is produced in the first place.
   2. OUR OWN ALLOWLIST, because "strict" is mermaid's promise and this page can dispatch
      work. The returned string is parsed as XML and then REBUILT — createElementNS for
      elements on MMD_EL, setAttribute for attributes on MMD_AT, createTextNode for text.
      Nothing is assigned to innerHTML, exactly as in the renderer above, so a <script>
      or an onclick in that string has no path into the document even if mermaid's gate
      let it through. What was dropped is COUNTED and said on the page: a diagram quietly
      missing a piece is the failure this console does not get to have.
   3. A SHADOW ROOT, for the one thing an element allowlist cannot hold. Mermaid puts a
      <style> element inside its SVG and interpolates the diagram's own `style` and
      `classDef` directives into it — so a hostile plan could otherwise write a selector
      that reaches the console's page. Inside a shadow root that CSS cannot escape, and
      the containment is the browser's rather than ours. (@import and any url() that is
      not a fragment are stripped on the way in as well, so the sheet cannot fetch.)

   A BAD DIAGRAM IS A BAD DIAGRAM, NOT A BLANK TAB. A parse failure shows mermaid's own
   error — with its caret, which points at the offending column — in place, with the
   source underneath it, and the rest of the plan renders exactly as it would have. The
   render happens off the document and nothing here throws into planNode().

   IT IS DRAWN ONCE, NOT EVERY EIGHT SECONDS. The plans document repaints on every poll,
   and re-running a layout engine over every diagram each time would be both slow and a
   flicker. So a drawn diagram is cached by its source text AND the theme it was drawn
   for — mermaid bakes colours into the SVG, so the two themes are two pictures — and a
   repaint clones the cached node. The cache is bounded; a long read of a long backlog
   must not accumulate megabytes of SVG. */

const MMD_SRC = "/static/vendor/mermaid-11.16.1.min.js";
/* Mermaid's own cap is 50000. Ours is lower and checked first, so an oversized block
   gets a sentence about what happened instead of an exception with a number in it. */
const MMD_MAX = 40000;
const MMD_KEEP = 24;            // drawn diagrams held at once, oldest evicted

const MMD_CACHE = new Map();    // key -> {svg, dropped} | {error}
const MMD_BUSY = new Set();     // keys with a render in flight
let MMD_LOAD = null;
let MMD_SEQ = 0;
let MMD_BEAT = 0;

/** Load the vendored bundle, once, on first need. A failure is remembered as a failure:
    a file that is not in /static will not appear between one diagram and the next, and
    re-fetching 3.4 MiB per block to prove that again would be the wrong kind of hope. */
function mermaidReady() {
  if (MMD_LOAD) return MMD_LOAD;
  MMD_LOAD = new Promise((ok, no) => {
    const s = document.createElement("script");
    s.src = MMD_SRC;
    s.onload = () => (globalThis.mermaid ? ok(globalThis.mermaid)
      : no(new Error(`${MMD_SRC} loaded but registered no mermaid`)));
    s.onerror = () => no(new Error(`could not load ${MMD_SRC} — is static/vendor there?`));
    document.head.append(s);
  });
  return MMD_LOAD;
}

/** The console's palette, handed to mermaid as its own theme variables. `base` is the
    only built-in theme that honours them; the alternative was mermaid's default, which
    is a white card in the middle of a dark page.

    They are read off the live custom properties rather than copied, so the two themes
    stay one definition in app.css — and `useMaxWidth` is off on purpose: a diagram
    scaled down to a phone's width is a picture of a diagram. It keeps its size and the
    box around it scrolls, which is what the tables on this tab already do. */
function mmdConfig() {
  const cs = getComputedStyle(document.documentElement);
  const v = (n) => cs.getPropertyValue(n).trim();
  const dark = document.documentElement.dataset.theme !== "light";
  const fit = { useMaxWidth: false };
  return {
    startOnLoad: false,
    securityLevel: "strict",
    htmlLabels: false,
    theme: "base",
    darkMode: dark,
    maxTextSize: MMD_MAX,
    maxEdges: 500,
    fontFamily: v("--sans"),
    flowchart: { ...fit, htmlLabels: false },
    sequence: fit,
    state: fit,
    class: { ...fit, htmlLabels: false },
    er: fit,
    gantt: fit,
    journey: fit,
    pie: fit,
    themeVariables: {
      darkMode: dark,
      background: v("--surface"),
      fontFamily: v("--sans"),
      fontSize: "14px",
      primaryColor: v("--surface-3"),
      primaryTextColor: v("--text"),
      primaryBorderColor: v("--border"),
      secondaryColor: v("--surface-2"),
      tertiaryColor: v("--surface"),
      mainBkg: v("--surface-3"),
      nodeBorder: v("--border"),
      nodeTextColor: v("--text"),
      textColor: v("--text"),
      titleColor: v("--text"),
      lineColor: v("--muted"),
      clusterBkg: v("--surface-2"),
      clusterBorder: v("--border"),
      edgeLabelBackground: v("--surface"),
      labelBackground: v("--surface"),
      noteBkgColor: v("--surface-2"),
      noteTextColor: v("--text"),
      noteBorderColor: v("--border"),
      actorBkg: v("--surface-3"),
      actorBorder: v("--border"),
      actorTextColor: v("--text"),
      actorLineColor: v("--muted"),
      signalColor: v("--text"),
      signalTextColor: v("--text"),
      labelBoxBkgColor: v("--surface-2"),
      labelBoxBorderColor: v("--border"),
      labelTextColor: v("--text"),
      loopTextColor: v("--text"),
      activationBkgColor: v("--surface-3"),
      activationBorderColor: v("--accent"),
      sequenceNumberColor: v("--bg"),
      altBackground: v("--surface-2"),
      attributeBackgroundColorOdd: v("--surface-2"),
      attributeBackgroundColorEven: v("--surface"),
      errorBkgColor: v("--red"),
      errorTextColor: v("--bg"),
    },
  };
}

/* ---- the SVG allowlist ----
   The complete vocabulary a drawn diagram may arrive in. It is a THIRD list beside
   PL_TAGS and PL_ATTRS rather than an extension of them, because it is a different
   language in a different namespace with a different threat in it — and because the
   two lists above are the specification of what a PLAN may say, which is a separate
   question from what a layout engine may draw.

   Absent on purpose, and each for a reason: <script> and <handler>; <foreignObject>,
   which is the door back into HTML and is why htmlLabels is off; <image>, <use> and
   <feImage>, each of which can name a document and therefore fetch;
   <animate>/<set>/<animateTransform>, which can retarget an attribute after the check
   has run. <a> is on the list as a CONTAINER only — href is not on MMD_AT, so a link in
   a diagram draws its label and goes nowhere, which is `securityLevel: strict` said a
   second time in our own words.

   The filter primitives ARE here, and they were the thing this list got wrong first
   time out: mermaid drops a shadow under every node, and refusing <filter> made every
   diagram in the demo report eleven to fifty-nine missing parts. They compute pixels
   out of pixels already on the canvas and can name nothing outside it. */
const SVG_NS = "http://www.w3.org/2000/svg";
const MMD_EL = new Set(["svg", "g", "a", "defs", "symbol", "marker", "clipPath", "mask",
  "pattern", "linearGradient", "radialGradient", "stop", "path", "rect", "circle",
  "ellipse", "line", "polyline", "polygon", "text", "tspan", "textPath", "style",
  "title", "desc", "switch", "filter", "feDropShadow", "feGaussianBlur", "feOffset",
  "feFlood", "feComposite", "feBlend", "feColorMatrix", "feMerge", "feMergeNode",
  "feMorphology", "feTile"]);
const MMD_AT = new Set(["id", "class", "style", "d", "x", "y", "dx", "dy", "x1", "x2",
  "y1", "y2", "cx", "cy", "r", "rx", "ry", "width", "height", "points", "transform",
  "viewbox", "viewBox", "preserveaspectratio", "preserveAspectRatio", "fill",
  "fill-opacity", "fill-rule", "stroke", "stroke-width", "stroke-opacity",
  "stroke-dasharray", "stroke-dashoffset", "stroke-linecap", "stroke-linejoin",
  "stroke-miterlimit", "opacity", "visibility", "display", "font-family", "font-size",
  "font-style", "font-weight", "letter-spacing", "text-anchor", "text-decoration",
  "dominant-baseline", "alignment-baseline", "baseline-shift", "white-space",
  "marker-start", "marker-mid", "marker-end", "markerwidth", "markerWidth",
  "markerheight", "markerHeight", "markerunits", "markerUnits", "orient", "refx", "refX",
  "refy", "refY", "gradientunits", "gradientUnits", "gradienttransform",
  "gradientTransform", "spreadmethod", "spreadMethod", "offset", "stop-color",
  "stop-opacity", "patternunits", "patternUnits", "clip-path", "clip-rule", "mask",
  "pointer-events", "cursor", "shape-rendering", "text-rendering", "vector-effect",
  "role", "aria-label", "aria-labelledby", "aria-describedby", "aria-hidden",
  "aria-roledescription",
  // the filter primitives above, and what they are made of
  "filter", "filterunits", "filterUnits", "primitiveunits", "primitiveUnits", "in",
  "in2", "result", "mode", "operator", "type", "values", "stddeviation", "stdDeviation",
  "flood-color", "flood-opacity", "color-interpolation-filters", "k1", "k2", "k3", "k4",
  "radius", "amplitude", "exponent", "slope", "intercept"]);

/** Bookkeeping a drawing carries that nothing on this page reads: mermaid's own
    `data-*` attributes and the `name` it hangs off an actor, and the namespace
    declarations a rebuilt tree has no use for — its elements are created in the SVG
    namespace already. These are dropped like anything else off the allowlist. They are
    simply not COUNTED, because the count is a promise to the reader about what they are
    missing from the picture, and none of these was ever going to be visible in it. */
const mmdQuiet = (n) => n.startsWith("data-") || n === "name" || n === "xmlns"
  || n.startsWith("xmlns:");

/** Every url() in a value must be a same-document fragment. That is what `fill="url(
    #grad)"`, `marker-end` and `clip-path` legitimately are, and it is the whole of what
    they are allowed to be — anything that could name a document is refused, along with
    anything this pattern cannot read confidently enough to say. */
function mmdFragmentsOnly(value) {
  const found = (value.match(/url\(/gi) || []).length;
  if (!found) return true;
  let seen = 0;
  const re = /url\(\s*(['"]?)([^)'"]*)\1\s*\)/gi;
  for (let m = re.exec(value); m; m = re.exec(value)) {
    seen++;
    if (!m[2].trim().startsWith("#")) return false;
  }
  return seen === found;
}

/** One attribute, checked by name and then by value. Namespaced names (`xlink:href`,
    and `xmlns`, which a rebuilt tree does not need because its elements are created in
    the SVG namespace already) never reach the allowlist. */
function mmdAttrOk(name, value) {
  const n = name.toLowerCase();
  if (n.startsWith("on") || n.includes(":") || n === "xmlns") return false;
  if (!MMD_AT.has(name) && !MMD_AT.has(n)) return false;
  if (!mmdFragmentsOnly(value)) return false;
  if (n === "style" && /@import|expression\s*\(|behaviou?r\s*:/i.test(value)) return false;
  return true;
}

/** Mermaid's stylesheet, with the two things a stylesheet can do that this one may not:
    pull another sheet in, and fetch. Its SELECTORS are left alone — they are contained
    by the shadow root, which is a boundary the browser enforces and this function does
    not have to be clever enough to replace. */
function mmdCss(text, drop) {
  const was = String(text || "");
  const css = was
    .replace(/@(?:import|charset|namespace)[^;{]*;?/gi, "")
    .replace(/url\(\s*(['"]?)([^)]*)\1\s*\)/gi,
      (all, q, u) => (u.trim().startsWith("#") ? all : "none"));
  if (css !== was) drop.n++;
  return css;
}

/** One element, rebuilt. Comments, processing instructions and CDATA are not copied at
    all; text is a text node; anything off either list is dropped and counted. */
function mmdNode(src, drop) {
  const el = document.createElementNS(SVG_NS, src.localName);
  for (const a of src.attributes) {
    if (mmdAttrOk(a.name, a.value)) el.setAttribute(a.name, a.value);
    else if (!mmdQuiet(a.name.toLowerCase())) drop.n++;
  }
  if (src.localName === "style") {
    el.textContent = mmdCss(src.textContent, drop);
    return el;
  }
  for (const kid of src.childNodes) {
    if (kid.nodeType === Node.TEXT_NODE) {
      el.append(document.createTextNode(kid.nodeValue));
    } else if (kid.nodeType !== Node.ELEMENT_NODE) {
      continue;
    } else if (MMD_EL.has(kid.localName)) {
      el.append(mmdNode(kid, drop));
    } else {
      drop.n++;
    }
  }
  return el;
}

/** Mermaid's output string, as a tree this console built itself. Parsed as XML — which
    runs nothing, and would not run anything even if it contained a script, since a
    parsed document is not a live one — and then rebuilt from the allowlist above. */
function mmdClean(markup) {
  const doc = new DOMParser().parseFromString(String(markup || ""), "image/svg+xml");
  const root = doc.documentElement;
  if (!root || root.localName !== "svg") {
    return { error: "mermaid returned something that is not an SVG document." };
  }
  const drop = { n: 0 };
  return { svg: mmdNode(root, drop), dropped: drop.n };
}

/** What went wrong, in mermaid's own words. Its parse errors carry a caret line that
    points at the offending column, which is the most useful thing anybody gets out of
    this path, so the newlines are kept and the block that shows it is preformatted. */
function mmdWhy(e) {
  const said = (e && (e.str || e.message)) || String(e || "");
  return said.length > 2000 ? `${said.slice(0, 2000)}\n…` : said;
}

/** A repaint, coalesced. Several diagrams in one plan settle at several moments and
    each one wants the document redrawn; a plan with five of them is not five repaints.
    The redraw hits the cache for whatever has finished and leaves the rest waiting. */
function mmdSettled() {
  if (MMD_BEAT) return;
  MMD_BEAT = setTimeout(() => {
    MMD_BEAT = 0;
    if (state.snap && $("#plans-doc")) paintPlansDoc();
  }, 0);
}

function mmdRemember(key, value) {
  MMD_CACHE.set(key, value);
  for (const stale of MMD_CACHE.keys()) {
    if (MMD_CACHE.size <= MMD_KEEP) break;
    MMD_CACHE.delete(stale);
  }
  return value;
}

/** The stage a diagram is drawn on, which is deliberately NOT the page (gc-tf5).

    Mermaid measures text by laying it out, so it renders into a real element in a real
    document — hand it nothing and it appends its working copy to the END OF <body>, in
    normal flow, at the drawing's full height. A five-diagram plan therefore grew the
    document by several thousand pixels for as long as the layout engine was busy and
    then took it away again, and a reader who scrolled into that phantom tail was
    clamped to the bottom of the page the moment it went: the "sometimes it shoots me
    down to the bottom" this bead is about.

    So the drawing happens on a stage of our own that is `position: fixed` — out of
    flow, contributing nothing to the page's height, ever. It has to stay RENDERED
    (`display: none` makes every getBBox() zero and mermaid measures with those), so it
    is parked off to the side and clipped instead. See #mmd-stage in app.css. */
function mmdStage() {
  let host = document.getElementById("mmd-stage");
  if (!host) {
    host = document.createElement("div");
    host.id = "mmd-stage";
    host.setAttribute("aria-hidden", "true");
    document.body.append(host);
  }
  return host;
}

/** Draw one diagram, off the document, and remember the answer either way. Nothing here
    is allowed to reject: the caller is a synchronous renderer building a plan, and the
    failure of a picture is a note on the page rather than an unhandled rejection. */
async function mmdDraw(key, text) {
  try {
    const mermaid = await mermaidReady();
    // Configuration is global to the library and the theme can have moved since the
    // last diagram, so it is set per render rather than once at load.
    mermaid.initialize(mmdConfig());
    const id = `mmd-r${(MMD_SEQ += 1)}`;
    // Its own cell on the stage rather than the stage itself: a plan with five diagrams
    // draws five at once, and mermaid empties whatever container it is handed.
    const cell = document.createElement("div");
    mmdStage().append(cell);
    let out;
    try {
      // `bindFunctions` is deliberately not called: it is what attaches a diagram's
      // `click` handlers, and strict mode having already refused them is not a reason
      // to keep the second door unlocked.
      out = await mermaid.render(id, text, cell);
    } finally {
      // The renderer measures text in a temporary element of its own. It usually takes
      // that away again; on a parse failure it does not always, and an orphan is a
      // stray graphic sitting in the page. The cell goes either way — it is ours.
      cell.remove();
      for (const stray of [id, `d${id}`]) document.getElementById(stray)?.remove();
    }
    mmdRemember(key, mmdClean(out && out.svg));
  } catch (e) {
    mmdRemember(key, { error: mmdWhy(e) });
  } finally {
    MMD_BUSY.delete(key);
    mmdSettled();
  }
}

/* A diagram is one picture per (source, theme): mermaid bakes the palette into the SVG,
   so the same flowchart in the two themes is two drawings and one cache key would show
   yesterday's colours after the toggle. */
const mmdKey = (text) => `${document.documentElement.dataset.theme || "dark"}\n${text}`;

/** A stable, short name for one diagram's source, so the "show me the text" toggle can
    be remembered across the repaint that the toggle itself causes. Not a checksum and
    not pretending to be one — two identical diagrams share a key, which is correct,
    since they are the same text and the toggle is about text. */
function mmdHash(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

/* The style that rides INSIDE each diagram's shadow root. It is a constant in this file
   — the shadow boundary keeps mermaid's sheet in, and this one is what keeps the
   console's own layout rules from having to reach across it. */
const MMD_SHADOW_CSS = `:host { display: block; }
svg { display: block; height: auto; max-width: none; }
svg text { white-space: pre; }`;

/** The kind of diagram, for the picture's accessible name — the first word of the
    source, which is `flowchart`, `sequenceDiagram`, `stateDiagram-v2` and so on. It is
    the author's own word and is clamped to something label-shaped rather than trusted. */
function mmdKind(text) {
  const first = String(text).trim().split(/\s|\n|;/)[0] || "";
  return /^[A-Za-z][\w-]{0,23}$/.test(first) ? first : "diagram";
}

/** The picture, in a box that scrolls and that the keyboard can scroll — the same
    bargain the tables on this tab make, and for the same reason. `role="img"` with a
    name, because the thing inside is a drawing and reading its text nodes out in
    layout order is not a description of it; the text is one press away underneath. */
function mmdBox(hit, kind) {
  const box = pel("div", { class: "pl-mmd-box", tabindex: "0", role: "img",
    "aria-label": `Diagram, ${kind}` });
  const root = box.attachShadow({ mode: "open" });
  const style = document.createElement("style");
  style.textContent = MMD_SHADOW_CSS;
  root.append(style, hit.svg.cloneNode(true));
  return box;
}

/** The source of one diagram, as the author typed it — the recovery path for a picture,
    and the whole of what a screen reader gets to read instead of the drawing. */
const mmdSource = (id, text) => pel("pre", {
  class: "pl-pre pl-mmd-src", id, tabindex: "0", role: "group",
  "aria-label": "Diagram source, mermaid",
}, [pel("code", { class: "pl-code", "data-lang": "mermaid" }, [text])]);

/** One ```mermaid fence, in whichever of its three states it is in: waiting to be drawn,
    drawn, or refused with a reason. Never throws — a fence that cannot become a picture
    becomes the fenced block it would have been anyway. */
function planDiagram(b) {
  try {
    return mermaidFigure(b);
  } catch (e) {
    const box = planCode(b);
    const note = pel("p", { class: "pl-mmd-err-note" },
      [`This diagram could not be drawn: ${mmdWhy(e)}`]);
    return pel("div", { class: "pl-mmd" }, [note, box]);
  }
}

/** The drawing we already have of this diagram in the OTHER theme (gc-tf5).

    The theme toggle changes the cache key, because mermaid bakes the palette into the
    SVG — so for as long as the redraw takes, every picture in the plan was a cache miss
    and collapsed back to a line of grey placeholder text. Six diagrams doing that at
    once takes two thousand pixels out of the document under the reader, and a page that
    short cannot hold their place: the browser clamps them to whatever bottom is left.

    So the picture that is already drawn stands in for the one being drawn. It is the
    same diagram at the same size in yesterday's colours for a moment, which is a far
    smaller lie than the plan appearing to lose its diagrams. */
function mmdOther(text, key) {
  for (const t of ["dark", "light"]) {
    const k = `${t}\n${text}`;
    if (k !== key && MMD_CACHE.has(k)) return MMD_CACHE.get(k);
  }
  return null;
}

function mermaidFigure(b) {
  const text = b.text;
  const id = `mmd-src-${mmdHash(text)}`;
  const kind = mmdKind(text);
  const key = mmdKey(text);
  const big = text.length > MMD_MAX
    ? { error: `The diagram is ${text.length} characters and the console draws up to `
        + `${MMD_MAX}. It is shown as text instead.` }
    : null;
  const drawn = big || MMD_CACHE.get(key);
  if (!drawn && !MMD_BUSY.has(key)) {
    MMD_BUSY.add(key);
    mmdDraw(key, text);
  }
  const hit = drawn || mmdOther(text, key);
  // Refused: the error where the picture would have been, and the source under it
  // permanently rather than behind a toggle — a diagram nobody can see is exactly when
  // its text stops being optional.
  if (hit && hit.error) {
    return pel("div", { class: "pl-mmd is-bad" }, [
      pel("div", { class: "pl-mmd-err" }, [
        pel("p", { class: "pl-mmd-err-note" }, ["This diagram did not parse. "
          + "The rest of the plan is unaffected."]),
        pel("pre", { class: "pl-mmd-why", tabindex: "0", role: "group",
          "aria-label": "Why the diagram did not draw" }, [hit.error]),
      ]),
      mmdSource(id, text),
    ]);
  }
  if (!hit) {
    return pel("div", { class: "pl-mmd" }, [
      pel("div", { class: "pl-mmd-wait" }, [`drawing the ${kind}…`]),
      mmdSource(id, text),
    ]);
  }
  const shown = state.mmdSrc.has(id);
  return pel("div", { class: "pl-mmd" }, [
    mmdBox(hit, kind),
    pel("div", { class: "pl-mmd-bar" }, [
      pel("button", { type: "button", class: `chip ${shown ? "is-active" : ""}`,
        "data-mmd": id, "aria-expanded": String(shown), "aria-controls": id },
      ["Diagram source"]),
      pel("span", { class: "pl-mmd-kind" }, [kind]),
      // Said, not swallowed: the allowlist above is the reason this console will render
      // a picture an agent wrote at all, and a reader is owed the fact that it fired.
      hit.dropped
        ? pel("span", { class: "pl-mmd-drop" },
          [`${hit.dropped} part${hit.dropped === 1 ? "" : "s"} of this drawing `
            + `${hit.dropped === 1 ? "was" : "were"} not on the console's allowlist `
            + "and were left out."])
        : null,
    ]),
    shown ? mmdSource(id, text) : null,
  ]);
}

/* ---- the view ----

   THE DEFAULT IS THE FEATURE (gc-6z8). A town writes plans for years and finishes most
   of them: the first real backlog this tab was pointed at had nineteen beads carrying a
   plan, of which two were live. Unfiltered, that is a history book with this week's work
   buried three screens down — and the operator's first words about it were "i need more
   filters for the plans tab right now its just closed". So the tab opens on what is not
   closed, and the seventeen finished ones are one chip away rather than in the way.
   Getting that default right matters more than the controls: most sessions nobody
   should have to filter at all.

   THE STATUS VOCABULARY IS `bd`'S, not one of ours — open, hooked, in_progress,
   blocked, deferred, closed — for the same reason the board's columns are (gc-5u3): a
   second spelling of a fact that already has one is a fact with two answers. The chips
   are read off the plans actually in hand, so a status this console has never heard of
   gets a chip rather than a silent omission, and a status nobody is using does not
   spend a tap target. `active` is the one grouping on top of that vocabulary and it is
   defined by subtraction — everything the store has not closed, said in those words on
   the page — so it can never disagree with the statuses beside it.

   Note what this tab does NOT do: workLane()'s "being worked" substitution belongs to
   the two surfaces that ask what is happening right now. This one asks what was
   written down, its rows are read against the store's own word, and a derived lane
   here would be a third spelling of a bead's state on a tab that has no use for it. */

/* The statuses in the order work moves in, which is not the order `bd` prints them.
   Only the ones the plans in hand actually use get a chip — see planStatusChips(). */
const PLAN_STATUSES = ["open", "hooked", "in_progress", "blocked", "deferred", "closed"];
const PLAN_ACTIVE = "active";
const PLAN_ALL = "all";
/** ...and the grouping this tab OPENS on (gc-43d), which is neither of those two.

    `active` is a statement about work and it was the default until now. The operator
    lost a plan to it: zombie-prototype-zj3 was a diagnosis bead whose deliverable WAS
    the 5,003 characters of analysis in its design field, the agent closed it because its
    work was genuinely finished, and the tab swallowed the document — "where is the plan
    for zombie hit feel from last night? i dont see it at a glance in the plans. and
    thats a problem".

    A status tracks whether WORK is outstanding. It does not track whether the DOCUMENT
    still matters, and this tab is an index of documents. So the default is the question
    this tab is actually asking: what is still worth reading. That is every plan the
    store has not closed — gc-6z8's rule, unchanged — plus every closed plan whose
    standing says the document is still the point. See planStanding(). */
const PLAN_READING = "reading";
/** A status as a chip reads it: `bd`'s word, in sentence case, underscore spelled out.
    A bead with no status at all is a real shape in this store and gets said out loud. */
const planStatusLabel = (k) => (k === "?" ? "No status"
  : k.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase()));

/* ---- what a closed plan's document is still for (gc-43d) ----

   Four kinds, one field, and a default that errs toward showing. The field is
   `close_reason` and the kind is on its first line — close.py writes that line and this
   is the other end of the same format, which is the one place in this project where a
   format is parsed in two languages. It is a single anchored regex for that reason, and
   close.py's header names this function as its reader.

   THE DEFAULT IS THE HALF THAT MATTERS, because almost every closed bead in any town
   was closed from a terminal by an agent and carries no marker at all. An unfiled
   closure is one nobody has said anything about, so:

     · closed within PLAN_FRESH — it stays in the reading list, and the row says it is
       unfiled. Nobody closes a plan at midnight and stops caring about it by morning,
       which is the exact case this bead was filed for.
     · older than that — it drops into history, where it is still one chip away.

   Wrong toward showing costs a row in a list. Wrong toward hiding costs somebody a
   morning, and that has already happened once. */
const PLAN_FRESH = 3 * 86400 * 1000;
const PLAN_STANDINGS = {
  reading: { label: "still reading", list: true,
    hint: "the document is the deliverable, or a decision is waiting on it" },
  superseded: { label: "superseded", list: false,
    hint: "another plan carries this now" },
  delivered: { label: "delivered", list: false,
    hint: "the work shipped — this is history" },
  abandoned: { label: "abandoned", list: false,
    hint: "not needed, and not coming back" },
};
/** close.MARK and close.HEAD, on this side of the wire. Anchored to the whole first
    line so a reason that merely begins with the word is not read as filed. */
const PL_FILED = /^CLOSED:[ \t]*([A-Za-z]+)(?:[ \t]+by[ \t]+(\S+))?[ \t]*$/;

/** What a closed plan's document is still for — or null for one that is not closed.

    `filed` is the difference between a decision somebody made and a default this
    console applied, and every surface that draws a standing prints it, because "we do
    not know" and "it was abandoned" are not the same sentence about somebody's plan. */
function planStanding(b) {
  if (!isClosed(b)) return null;
  const raw = String(b.close_reason || "");
  const hit = PL_FILED.exec(raw.split("\n")[0].trim());
  const kind = hit && PLAN_STANDINGS[hit[1].toLowerCase()] ? hit[1].toLowerCase() : "";
  const at = stamp(pick(b, CLOSED_DATE, null));
  const fresh = at !== null && Date.now() - at < PLAN_FRESH;
  const key = kind || (fresh ? PLAN_READING : "delivered");
  return { kind: key, filed: !!kind, fresh,
    successor: (hit && hit[2]) || "",
    // The words after the marker, or the whole reason when nobody filed one.
    reason: hit ? raw.split("\n").slice(1).join("\n").trim() : raw.trim(),
    ...PLAN_STANDINGS[key],
    // ...and the sentence is REPLACED for an unfiled closure rather than decorated,
    // because the filed one is a claim ("the work shipped") and nobody made it. The
    // console falls back to a kind so the list has a rule; it does not get to speak
    // as though somebody chose it.
    ...(kind ? {} : { hint: fresh
      ? "closed in the last few days, and nobody has said what kind of closure it was "
        + "— so it stays in the reading list until somebody does"
      : "nobody said what kind of closure this was, and it is old enough that the "
        + "console reads it as history" }) };
}

/** The one line a row or a header says about a closed plan, standing and provenance
    together — never the label on its own, since an unfiled plan the console is merely
    being careful about must not read as one somebody decided about. */
function standingWords(s) {
  if (s.filed) return s.label;
  return s.fresh ? "closed recently — not filed" : "not filed";
}

/** Whether a plan survives the status chip. `active` is every status except closed —
    deferred and blocked included, because a parked plan is a decision somebody may want
    back and history is exactly the thing that filter is separating out. `reading` is
    that plus the closed plans whose document is still the point; see PLAN_READING. */
function planStatusOk(b) {
  if (state.plansStatus === PLAN_ALL) return true;
  if (state.plansStatus === PLAN_ACTIVE) return !isClosed(b);
  if (state.plansStatus === PLAN_READING) {
    const s = planStanding(b);
    return !s || s.list;
  }
  return beadStatus(b) === state.plansStatus;
}

function plansModel() {
  const m = backlogModel("all");
  // The one bit the backlog read already computes: somebody has written a design or
  // acceptance criteria on this bead. The board draws it as a chip; here it is the
  // membership rule for the whole tab.
  const all = m.items.filter((b) => b.plan);
  // Everything held back, attributed to exactly ONE reason each — the first that
  // applies — so the counts below sum to precisely what is not on screen and no bead is
  // counted twice by two filters that both exclude it.
  const hid = { status: [], rig: 0, q: 0 };
  const shown = [];
  for (const b of all) {
    if (!planStatusOk(b)) hid.status.push(b);
    else if (!(state.plansRig === "all" || b.rig === state.plansRig)) hid.rig += 1;
    else if (!beadMatches(b, state.plansq)) hid.q += 1;
    else shown.push(b);
  }
  // "Should point at the successor, and be findable FROM it" — so the edge is indexed
  // both ways here rather than searched for twice. Built over every plan rather than
  // over the visible ones, because the whole point of a supersession is that the plan
  // it points at is the one still on screen while it is not.
  const back = new Map();
  for (const b of all) {
    const s = planStanding(b);
    if (!s || !s.successor) continue;
    const to = key2(b.rig, s.successor);
    back.set(to, [...(back.get(to) || []), b]);
  }
  return { m, all, shown: byNewest(shown, BEAD_DATE), hid, back };
}

/** What is not on screen and why, in words and in the store's own status names.
    "A filtered list that looks like the whole list" is a failure this console has hit
    more than once, and a bare "5" above a list of five is exactly that shape — so the
    number is never the whole answer here. Empty when nothing is being held back, which
    is the only time a reader is owed nothing. */
function plansHiddenNote(hid) {
  const byStatus = {};
  hid.status.forEach((b) => {
    // A closed plan held back by the reading filter is held back for a REASON the
    // reader chose or the console defaulted, and "17 closed" would hide that reason
    // behind the word it is a refinement of. So the standing is the word here — which
    // is also what makes "3 delivered" readable as "yes, that is what I filed".
    const s = state.plansStatus === PLAN_READING && planStanding(b);
    const k = s ? standingWords(s) : statusWord(b);
    byStatus[k] = (byStatus[k] || 0) + 1;
  });
  // Biggest group first — with seventeen closed and one blocked, the seventeen is the
  // sentence and the one is the footnote.
  const words = byKey(Object.keys(byStatus), (k) => `${String(999 - byStatus[k]).padStart(4, "0")}${k}`)
    .map((k) => `${byStatus[k]} ${k}`);
  const parts = [
    words.length ? listWords(words) : "",
    hid.rig ? `${hid.rig} in other rigs` : "",
    hid.q ? `${hid.q} not matching the search` : "",
  ].filter(Boolean);
  return parts.length ? `Hiding ${parts.join(" · ")}.` : "";
}

/** One row of the index. The title wraps rather than clipping — this is the list
    somebody is choosing from, so an ellipsis here would need a recovery path and the
    recovery path is the row itself. */
function planRow(m, b) {
  const on = planKey() === key2(b.rig, b.id);
  const st = beadStatus(b);
  // A closed row in this list is there for a reason, and the reason is the whole of
  // gc-43d: it says the standing beside the status rather than instead of it, because
  // the console may say what it thinks a document is for and may never stop saying what
  // the store holds (gc-sa1). Words, not a colour — the badge is both.
  const s = planStanding(b);
  return `
    <button type="button" class="row plan-row ${on ? "is-on" : ""}"
            data-plan="${esc(b.id)}" data-rig="${esc(b.rig || "")}" aria-pressed="${on}">
      <i class="dot ${beadDot(m, b)}"></i>
      <span class="row-main">
        <span class="title wrap">${esc(b.title)}</span>
        <span class="sub">
          <span class="mono">${esc(b.id)}</span>
          <span>${esc(b.rig || "")}</span>
          ${b.assignee ? `<span>${esc(b.assignee)}</span>` : ""}
          <span>${esc(ago(pick(b, isClosed(b) ? CLOSED_DATE : BEAD_DATE)))}</span>
        </span>
      </span>
      <span class="row-side">
        ${b.priority == null ? "" : `<span class="badge p${esc(b.priority)}">P${esc(b.priority)}</span>`}
        <span class="badge ${st === "closed" ? "ok" : st === "blocked" ? "bad" : ""}">${esc(st)}</span>
        ${s ? `<span class="badge stand st-${esc(s.kind)}${
  s.filed ? "" : " is-unfiled"}">${esc(standingWords(s))}</span>` : ""}
      </span>
    </button>`;
}

function plansIndexHtml(m, shown, all, hid) {
  const hidden = plansHiddenNote(hid);
  // Above the index, which on a phone means above everything on the tab (gc-cgp). It is
  // the one list here that is not about plans at all — it is about decisions waiting on
  // the operator, which is the thing he opens this console to clear.
  const head = qWaitingHtml() + `<div class="plans-index-head">
    <h2 class="section-head">Plans <span class="muted">${
  shown.length === all.length ? all.length : `${shown.length} of ${all.length}`}</span></h2>
    <p class="plans-index-note muted">Beads carrying a proposed plan or acceptance
      criteria, newest first.${state.plansStatus === PLAN_ACTIVE
    ? " Active is everything the store has not closed." : ""}${
  state.plansStatus === PLAN_READING
    ? " Still reading is everything the store has not closed, plus the closed plans"
      + " whose document is still the point — filed that way, or closed too recently"
      + " for anybody to have said." : ""}</p>
    ${hidden ? `<p class="plans-index-hid">${esc(hidden)}</p>` : ""}
  </div>`;
  if (loadingOf("backlog")) return head + SKEL;
  const rows = shown.length
    ? `<div class="stack plans-list">${shown.map((b) => planRow(m, b)).join("")}</div>`
    // The head above already says what is being held back and this box sits two lines
    // under it — so it says what to do about it rather than the same sentence twice.
    : empty(all.length ? "No plan matches these filters — widen the status or the rig."
      : "Nothing in this town has a plan written on it yet — draft one from the Board tab, "
        + "or ask an agent to.");
  return head + errNote("backlog") + rows;
}

/** What changed under the reader, and when. Not auto-dismissed and not a colour on its
    own: it says which fields moved, in words, and stays until it is acknowledged. */
function planBeat() {
  const c = state.planChange;
  if (!c) return "";
  return `<div class="plan-beat">
    <span class="plan-beat-said">Updated ${esc(ago(c.at))}, while you were reading it —
      ${esc(listWords(c.fields.map(planLabel)))} changed. Everything below is the new
      version.</span>
    <button type="button" class="btn small" data-plan-seen="1">Got it</button>
  </div>`;
}

/** Said where the field is, not once at the top: a plan can be whole and its acceptance
    criteria clipped, and the reader needs to know which of the two they are missing. */
const planClipped = () => pel("p", { class: "form-clipped" }, [
  "The console only has part of this field — it is longer than one response carries. "
    + "Read the whole thing with ",
  pel("code", { class: "mono" }, [`bd show ${state.plan.id}`]),
  ".",
]);

/** The prose half, out of `GET /api/bead` — the same fetch and the same four states the
    Board's pane draws, rendered rather than pre-wrapped. NODES rather than a string of
    markup: everything below this line is a bead an agent wrote, so see the renderer's
    header. The three "nothing to draw" answers are this console's own words and go
    through the page's own boxes; the one that is not — the server's error text — is a
    text node like every other borrowed string here.

    RAW IS THE SAME FUNCTION, not a second view (gc-cmk). The fields, their order, their
    headings and their clipped notes are one answer to "what is written on this bead";
    only the last line of each section changes, so the toggle cannot drift into showing
    a different set of fields from the one it is supposed to be the source of. */
function plansProseNodes() {
  const key = planKey();
  const d = state.planData && state.planData.key === key ? state.planData : null;
  if (!d || d.loading) return planStatic('<div class="pane-wait">reading the bead…</div>');
  if (d.error) return pel("div", { class: "error-note" }, [d.error]);
  const p = d.data || {};
  const written = PLAN_FIELDS.filter(([k]) => p[k]);
  if (!written.length) {
    return planStatic(empty("Nothing is written on this bead — no plan, no criteria, no context."));
  }
  const short = new Set(p.clipped || []);
  const frag = document.createDocumentFragment();
  for (const [k, label] of written) {
    // `data-field` is what a review note anchors THROUGH (gc-ljj): a note says which of
    // the five fields it was written against, so a quote that has left the design does
    // not go looking for itself in the notes. The value is a constant in this file.
    frag.append(pel("section", { class: "plan-sec", "data-field": k }, [
      pel("h3", { class: "plan-sec-head" }, [label]),
      short.has(k) ? planClipped() : null,
      state.planRaw
        // Focusable and scrolling sideways, like every other verbatim block on the page:
        // the source is hard-wrapped at somebody's terminal width and rewrapping it here
        // would make it a third rendering rather than the thing being checked against.
        ? pel("pre", { class: "pl-pre pl-raw", tabindex: "0", role: "group",
          "aria-label": `${label}, source` }, [p[k]])
        : planProse(p[k], k),
    ]));
  }
  // Answers to questions the plan has since stopped asking (gc-cgp). Last, under the
  // whole document, like a review's unplaced notes and for the same reason: nothing is
  // ever re-anchored by guessing, and a decision whose question was rewritten is still a
  // decision that was taken.
  if (!state.planRaw) frag.append(qStaleNodes() || document.createDocumentFragment());
  return frag;
}

/** One end of a supersession, as a row that opens the plan at the other end.

    A button when that plan is on this tab and plain text when it is not, because the
    successor of a plan is often a bead nobody has written a plan on yet — and a control
    that looks live and does nothing is worse than a sentence. Either way the id is
    printed, so the answer to "where did this go" is readable from the page even when it
    is not reachable from it. */
function planLink(m, rig, id, lead) {
  const b = m.items.find((x) => x.id === id && x.rig === rig);
  const title = b ? b.title : "";
  const body = `<span class="mono">${esc(id)}</span>${title ? ` ${esc(title)}` : ""}`;
  return b && b.plan
    ? `<button type="button" class="plan-jump" data-plan="${esc(id)}"
         data-rig="${esc(rig)}">${esc(lead)} ${body}</button>`
    : `<span class="plan-jump is-flat">${esc(lead)} ${body}${
  b ? "" : " — not in the backlog the console last read"}</span>`;
}

/** What a CLOSED plan is still for, at the top of the document it is about (gc-43d).

    It is here rather than only in the index because the index is where somebody finds a
    plan and this is where they read one: a document that opens with no sign it was
    closed, or with "closed" and nothing about what that means for the reader, is exactly
    how a diagnosis bead ends up mistaken for finished business. It says the standing, who
    said so, the reason as it was written, and both ends of a supersession.

    Nothing here is a control except the two links, and neither of those writes. */
function planStandingHtml(m, b, back) {
  const s = planStanding(b);
  const from = back.get(key2(b.rig, b.id)) || [];
  if (!s && !from.length) return "";
  return `<div class="plan-stand">
    ${s ? `<p class="plan-stand-head">
      <span class="badge stand st-${esc(s.kind)}${s.filed ? "" : " is-unfiled"}">${
  esc(standingWords(s))}</span>
      <span>${esc(s.hint)}.</span></p>` : ""}
    ${s && s.successor ? `<p class="plan-stand-link">${
  planLink(m, b.rig, s.successor, "Superseded by")}</p>` : ""}
    ${from.map((p) => `<p class="plan-stand-link">${
  planLink(m, p.rig, p.id, "Supersedes")}</p>`).join("")}
    ${s && s.reason ? `<div class="prose-box plan-stand-why" tabindex="0" role="group"
      aria-label="Why it closed">${esc(s.reason)}</div>` : ""}
  </div>`;
}

/** WHAT KIND OF WORK this bead is — axis 2, and the reason the journey strip above it
    can stop hinting at one (gc-d76). The kind was already on screen and doing no work:
    `task` sat in a row of grey prose beside the rig name, indistinguishable from it. As
    a badge it is a sibling of the priority and the status, which is what it is — a
    property of the bead, not a stage of its journey.

    A `research` LABEL beats the type, and that is the whole of the rule. This rig's
    types are a dumping ground — 24 features, 10 bugs, 2 epics, 3 tasks — so a bead typed
    `task` and labelled `research` is a research bead and the label is the word worth
    reading. Nothing is inferred beyond that: no classifier, no keyword pass over the
    prose, and where neither is written down no badge is drawn rather than a guessed one.
    When the label wins, the type stays in the grey meta line beside it, so the badge is
    a promotion of the more useful word and never a loss of the other. */
function beadKind(b) {
  const label = (b.labels || []).map((l) => String(l).trim())
    .find((l) => l.toLowerCase() === "research");
  const word = label || String(b.issue_type || "").trim();
  return word ? { word, from: label ? "label" : "type" } : null;
}

function plansDocHtml(m, back = new Map()) {
  const note = writeNote(state.planNote, state.planBad, state.planAt);
  if (!state.plan) {
    return note + `<div class="plan-none">${empty(
      "Pick a plan on the left to read it, react to it, or revise it.")}</div>`;
  }
  const b = m.items.find((x) => x.id === state.plan.id && x.rig === state.plan.rig);
  if (!b) {
    return note + `<div class="plan-none">${empty(
      `${state.plan.id} is not in the backlog the console last read.`)}</div>`;
  }
  const kind = beadKind(b);
  const meta = [b.rig, kind && kind.from === "label" ? b.issue_type : "",
    b.assignee || "unassigned",
    `updated ${ago(pick(b, isClosed(b) ? CLOSED_DATE : BEAD_DATE))}`].filter(Boolean);
  const st = beadStatus(b);
  return note + `
    <header class="plan-head">
      <h2 class="plan-title" tabindex="-1">${esc(b.title)}</h2>
      <div class="plan-meta">
        <span class="mono">${esc(b.id)}</span>
        <span class="badge ${st === "closed" ? "ok" : st === "blocked" ? "bad" : ""}">${esc(st)}</span>
        ${b.priority == null ? "" : `<span class="badge p${esc(b.priority)}">P${esc(b.priority)}</span>`}
        <!-- Axis 2, once, in the place that owns the question — so the strip below never
             has to hint at what kind of work this is (gc-d76). The word alone is
             ambiguous on a row of badges, so it says which question it answers. -->
        ${kind ? `<span class="badge kind"><span class="sr-only">kind: </span>${
  esc(kind.word)}</span>` : ""}
        ${meta.map((v) => `<span>${esc(v)}</span>`).join("")}
      </div>
      <!-- What a closed plan is still FOR, and both ends of a supersession. Above the
           source toggle and the acts because it changes how everything below it should
           be read: "closed" on its own has already sent one document out of sight. -->
      ${planStandingHtml(m, b, back)}
      <!-- The recovery path for the renderer, and the reason it is allowed to interpret
           somebody else's writing at all: whatever it decides a line meant, the line
           itself is one press away (gc-cmk). A toggle rather than two buttons, with a
           stable name and aria-pressed, because it is one control with a state — and it
           says which state it is in in words as well, since "pressed" is a colour. -->
      <div class="plan-view">
        <button type="button" class="chip ${state.planRaw ? "is-active" : ""}"
          data-plan-raw="1" aria-pressed="${state.planRaw}">Source</button>
        <span class="plan-view-note">${state.planRaw
    ? "Exactly as it is stored — markdown unrendered."
    : "Rendered from markdown. Open the source to check it."}</span>
      </div>
      <!-- WHERE IS THIS, AND HOW SETTLED IS IT (gc-ovv) — the two things you want
           about a plan before you have read a word of it, so they are above it rather
           than under it. The bar is one bead's whole journey, every phase of it derived
           from a trace something else already writes; the line inside it carries the
           revision count and the signpost down to the history, which is where reference
           material belongs but which nobody scrolls fourteen kilobytes to discover. -->
      ${planJourneyHtml(b)}
      <!-- The whole of the operator's loop, always live and the same block the Board's
           pane carries (beadActs): ask an agent to revise this, revise it yourself, or —
           on a console bound to this machine — approve it and put an agent on it. All of
           them open below, so the plan stays on screen while you write about it, and the
           approval reads the plan it is approving off the same copy. -->
      ${beadActs("plans")}
      <!-- Reviewing is not a fifth act on that row: the three above describe the bead and
           the fourth starts an agent, where this one is a MODE the plan is read in. It
           gets its own line for the same reason the source toggle does — it changes what
           the document below is, not what happens to the bead. -->
      ${reviewBar()}
    </header>
    ${planBeat()}
    <div id="plans-prose"></div>`;
}

/* ---- nothing that arrives late may move the reader (gc-tf5) ----

   The page scrolls this tab, not a box inside it, so a repaint that rebuilds the same
   document at the same height keeps the reader's place for free. What does NOT keep it
   is a repaint that rebuilds the document at a DIFFERENT height above the fold, and
   three things on this tab do exactly that, none of them at a moment the reader chose:
   a diagram finishing (a line of grey text becomes several hundred pixels of picture),
   the "this plan changed while you were reading it" beat appearing at the top, and the
   history signpost landing in the header. Each of those shoves the paragraph somebody
   is half way through down the page.

   Browsers have a tool for this and it does not cover us. Scroll anchoring is not
   implemented in Safari at all — this console is read on a phone — and where it does
   exist it is defeated by the repaint itself, which replaces #plans-doc wholesale and
   so removes whatever node the engine had anchored to.

   So it is done here, explicitly, and the correction is SELF-CANCELLING: the reference
   block is measured before the rebuild and again after it, and the page is moved by the
   difference. An engine that already compensated leaves a difference of zero and this
   is a no-op; one that did not gets the same answer the other one reached.

   The reference is found again by its position in the tree rather than by an id,
   because none of these nodes has one — they are rebuilt from a plan's text on every
   poll. A block whose path no longer resolves (the reader was inside the very diagram
   that just changed shape) simply forfeits the correction rather than guessing. */
const PL_BLOCKS = "#plans-doc > *, #plans-prose > *, #plans-doc .plan-sec > *";

const planPath = (root, el) => {
  const path = [];
  for (let n = el; n && n !== root && n.parentElement; n = n.parentElement) {
    path.unshift([...n.parentElement.children].indexOf(n));
  }
  return path;
};

/** The reference block: the first one that starts at or below the top of the window.

    Deliberately NOT the block the top of the window is sitting inside, which is what a
    browser's own scroll anchoring picks. On this tab that block is very often the thing
    that is about to change size — a diagram at the top of the screen turning from a line
    of placeholder text into a picture — and holding a block that is itself inflating
    holds nothing: every word below it still moves. The first block BELOW the fold is the
    first thing the reader is actually reading, and holding that one keeps the screenful
    of text under it exactly where it was, however much the diagram above it grows.

    A plan scrolled to its very end has no block below the fold; the last one stands in,
    which is the same promise measured from the other side. */
function planAnchor() {
  const doc = $("#plans-doc");
  if (!doc) return null;
  let last = null;
  for (const n of $$(PL_BLOCKS)) {
    const top = n.getBoundingClientRect().top;
    if (top >= 0) return { path: planPath(doc, n), top };
    last = { path: planPath(doc, n), top };
  }
  return last;
}

function planReanchor(was) {
  if (!was || !was.path.length) return;
  const node = was.path.reduce((n, i) => (n ? n.children[i] : null), $("#plans-doc"));
  if (!node) return;
  const moved = node.getBoundingClientRect().top - was.top;
  // A sub-pixel difference is rounding, not a jump, and scrolling by it would fight the
  // browser for no gain.
  if (Math.abs(moved) >= 1) window.scrollBy(0, moved);
}

/* The plan the document is currently showing. Choosing a different plan replaces the
   whole document, and holding the previous one's reading position over the top of a
   plan somebody just picked would be the same bug pointing the other way. */
let PL_DRAWN = "";

/** A plan somebody just picked starts at its beginning (gc-tf5).

    The index is sticky, so a plan can be chosen from three screens down inside the last
    one — and the window kept that pixel offset over a document that had just become the
    words "reading the bead…". The browser then clamped it to what little was left,
    which put the reader AT THE BOTTOM of a page with nothing on it, and then the prose
    landed around them at some arbitrary depth. Both halves of that are the same fault:
    a reading position from one document means nothing in another.

    Only ever upwards. A reader already above the plan asked to be there. The gap is the
    sticky index's own `top`, so the CSS stays the one place that number is written. */
function planToTop() {
  const el = $("#plans-doc");
  const idx = $(".plans-index");
  if (!el || !idx) return;
  const gap = parseFloat(getComputedStyle(idx).top) || 0;
  const y = Math.max(0, window.scrollY + el.getBoundingClientRect().top - gap);
  if (window.scrollY > y) window.scrollTo(0, y);
}

/** The document half, painted on its own. Focus does not survive a rebuild, so the
    controls and the scrollable blocks are found again by key like every other panel
    here, and the reading position is put back explicitly — see above.

    Two steps, and the order is the point: the chrome around the plan is this console's
    own markup and is written with innerHTML like the rest of the page, then the plan
    itself is APPENDED as nodes. Nothing an agent wrote passes through the first step.
    The scrollable blocks get their key after the append, since the count of them is
    whatever the plan turned out to contain. */
/** `back` is the supersession index (plansModel). It is passed in from the render that
    already built one and re-derived otherwise, because the four other callers here are
    presses — a toggle, a diagram settling, a prose read landing — and none of them is
    on a poll. */
function paintPlansDoc(m, back) {
  const el = $("#plans-doc");
  const key = planKey();
  const held = PL_DRAWN === key ? planAnchor() : null;
  const d = document.activeElement && document.activeElement.dataset;
  // A diagram's own source toggle is keyed by the diagram rather than by position
  // (gc-8v0): a picture that finishes drawing changes how many scrollable blocks are in
  // the document, so the positional key beside it would move under the very repaint
  // that finishing causes.
  // A review control is keyed by what it is FOR rather than by where it sits (gc-ljj):
  // the "comment on this" buttons are numbered by block, and a note's controls by the
  // note's own id, so neither moves when a diagram finishes drawing above them.
  // A question's controls are keyed by the question and the option (gc-cgp), for the
  // reason above it: the cards are rebuilt whenever anything on this tab repaints, and a
  // key made of a position would move the moment a diagram above them finished drawing.
  const was = d && (d.form ? `f:${d.form}` : d.mmd ? `m:${d.mmd}`
    : d.rvact ? `v:${d.rvact}:${d.rv || ""}`
      : d.qact ? `q:${d.qact}:${d.q || ""}:${d.qi || ""}`
        : d.pre ? `p:${d.pre}`
          : d.planRaw ? "r:1" : d.jrn ? "j:1" : "");
  // The two kinds of box on this tab whose CURSOR matters as well as their focus: the
  // review's note, and an answer to an open question. The 8s poll is held off while
  // either is being written in (see renderPlans), but a diagram settling or the theme
  // toggle can still redraw the document under one — and coming back to the start of what
  // you have typed is the same bug as coming back to an empty box. The answer box is
  // found again by its QUESTION rather than by its id, because the ids are handed out in
  // document order and a question that gained a card above it would take somebody else's.
  const at = document.activeElement;
  const typing = at && (at.id === "rv-draft" || (at.dataset && at.dataset.qact === "typing"));
  const caret = typing
    ? { sel: at.id === "rv-draft" ? "#rv-draft" : `#plans-doc .q-text[data-q="${cssq(at.dataset.q)}"]`,
      at: [at.selectionStart, at.selectionEnd] } : null;
  qResetIds();
  el.innerHTML = plansDocHtml(m || backlogModel("all"), back || plansModel().back);
  $("#plans-prose")?.append(plansProseNodes());
  // After the plan is in the document and before the scrollable blocks are keyed: the
  // notes and the marks are part of what a reader scrolls through, and a note's own
  // quote box is one of the blocks that has to be findable again.
  paintReview();
  // The answer boxes get their text as a property rather than as markup, for the reason
  // the review's draft box does — see paintQuestionBoxes.
  paintQuestionBoxes();
  $$("#plans-doc .pl-pre, #plans-doc .pl-tw, #plans-doc .pl-mmd-box, #plans-doc .rv-quote")
    .forEach((n, i) => { n.dataset.pre = String(i); });
  PL_DRAWN = key;
  // Before the focus restore below, not after: putting the page back where the reader
  // left it means the element about to be refocused is already on screen, so focus()
  // has nothing to scroll to and the two cannot argue.
  planReanchor(held);
  if (caret) {
    const box = $(caret.sel);
    if (box) {
      // Through restore() like every other put-it-back on this page (gc-tf5): the box has
      // not moved and nobody asked to go to it, so the repaint may not scroll to it — but
      // the CURSOR has to come back too, or a diagram settling mid-sentence would drop the
      // writer at the start of what they have already typed.
      restore(box);
      box.setSelectionRange(caret.at[0], caret.at[1]);
      qGo();
      return;
    }
  }
  if (was) {
    restore($$("#plans-doc [data-form], #plans-doc [data-mmd], #plans-doc [data-rvact], "
      + "#plans-doc [data-qact], #plans-doc [data-pre], #plans-doc [data-plan-raw], "
      + "#plans-doc [data-jrn]")
      .find((n) => (n.dataset.form ? `f:${n.dataset.form}`
        : n.dataset.mmd ? `m:${n.dataset.mmd}`
          : n.dataset.rvact ? `v:${n.dataset.rvact}:${n.dataset.rv || ""}`
            : n.dataset.qact ? `q:${n.dataset.qact}:${n.dataset.q || ""}:${n.dataset.qi || ""}`
              : n.dataset.pre ? `p:${n.dataset.pre}`
                : n.dataset.jrn ? "j:1" : "r:1") === was));
  }
  // Last, because it is the one thing here that is allowed to MOVE the page: somebody
  // pressed a row in the cross-plan list asking to be taken to this question.
  qGo();
}

function renderPlans() {
  const { m, all, shown, hid, back } = plansModel();
  // The pill counts LIVE plans across the whole town rather than every plan ever
  // written — the same reason the tab opens on them. It is deliberately not the number
  // in the list beside it: a pill that moved when you picked a rig or typed in the
  // filter box would be reporting the filter (the Board's pill says the same thing
  // about its own count).
  $("#pill-plans").textContent = all.filter((b) => !isClosed(b)).length;
  if (state.plansRig !== "all" && !m.rigs.some((r) => r.rig === state.plansRig)) {
    state.plansRig = "all";
  }
  renderPlansChips(m, all);

  const idx = $("#plans-index");
  const d = document.activeElement && document.activeElement.dataset;
  const want = d && d.plan ? key2(d.rig, d.plan) : "";
  // The waiting list's rows are rebuilt by the same poll and keyed by the question they
  // are about, for the reason every other key on this tab is not a position: a question
  // answered elsewhere leaves the list and everything under it moves up one.
  const wantQ = d && d.qjump ? `${d.qrig}/${d.qid}${d.qjump}` : "";
  const top = idx.scrollTop;
  idx.innerHTML = plansIndexHtml(m, shown, all, hid);
  idx.scrollTop = top;
  if (want) {
    restore($$("#plans-index [data-plan]")
      .find((n) => key2(n.dataset.rig, n.dataset.plan) === want));
  }
  if (wantQ) {
    restore($$("#plans-index [data-qjump]")
      .find((n) => `${n.dataset.qrig}/${n.dataset.qid}${n.dataset.qjump}` === wantQ));
  }

  const mine = state.form && state.form.host === "plans";
  // Landing on a document rather than on an invitation, but only once somebody has
  // actually opened the tab — this is a fetch, cheap as it is, and no other tab pays
  // for a panel nobody is looking at. Never with a form open ANYWHERE: selectBead's
  // refusal is an answer to a click, and nobody clicked this.
  if (!state.plan && !state.form && state.view === "plans" && shown.length) {
    return void selectPlan(shown[0].rig, shown[0].id);
  }
  // A revision landed under the reader. Only ever between reads — while a form is open
  // the prose behind it is frozen for the same reason the Board's pane is, and a plan
  // that moves under an editor is what the 409 is for.
  const landed = backlogLanded();
  if (state.plan && !mine && landed != null && state.planLanded != null
      && landed > state.planLanded) {
    state.planLanded = landed;
    pullPlan();
  }
  // A note being written freezes the document exactly the way an open form freezes the
  // Board's pane, and for the same reason: rebuilding a <textarea> under somebody
  // discards what they typed. It is the shorter freeze of the two — a note is a
  // sentence — and every explicit act below repaints on its own way through.
  // An answer box is the same case (gc-cgp) with one difference: there is one under every
  // question rather than one on the page, so the freeze is keyed on somebody actually
  // being IN one rather than on a box existing.
  if (!rvState().draft && !qTyping()) paintPlansDoc(m, back);
  paintSelBar();
  paintPlanHistory();
  if (!mine) $("#plans-form").innerHTML = "";
}

/** One chip. `aria-pressed` because `.is-active` is a colour and a weight, and a filter
    that is only ever ON in colour is a filter a screen reader cannot read the state of
    — which matters more here than anywhere else on the page, since this tab is hiding
    rows by default. */
const planChip = (attr, k, label, on) => `<button type="button" class="chip ${
  on ? "is-active" : ""}" data-${attr}="${esc(k)}" aria-pressed="${on}">${esc(label)}</button>`;

/** Write one chip group, keeping the keyboard's place. Chips are controls and this
    group is rebuilt by the 8s poll AND by its own click, so focus is restored by key
    exactly the way the index rows and the board cards are — otherwise picking a status
    with the keyboard would drop the reader back to the top of the page. */
function paintPlanChips(el, html) {
  const held = el.contains(document.activeElement) ? document.activeElement.dataset : null;
  const was = held ? held.plrig || held.plst || "" : "";
  el.innerHTML = html;
  if (was) restore($$("[data-plrig], [data-plst]", el).find((n) => (n.dataset.plrig || n.dataset.plst) === was));
}

/** The status chips: the two groupings, then every status the plans in hand actually
    carry, in the order work moves in. A status this table does not name still gets a
    chip (sorted, at the end) rather than being silently unreachable, and the current
    selection always keeps its chip even when it now matches nothing — a filter you can
    enter and not leave is a trap. */
function planStatusChips(all) {
  const seen = new Set(all.map((b) => beadStatus(b)));
  const known = PLAN_STATUSES.filter((k) => seen.has(k));
  const extra = [...seen].filter((k) => !PLAN_STATUSES.includes(k)).sort();
  const keys = [...known, ...extra];
  const sel = state.plansStatus;
  const groups = [PLAN_READING, PLAN_ACTIVE, PLAN_ALL];
  if (!groups.includes(sel) && !keys.includes(sel)) keys.push(sel);
  // The grouping this tab opens on comes first, because it is the question the tab is
  // asking; `active` stays beside it rather than being replaced by it, since "what has
  // the store not closed" is a different and perfectly good question.
  return [[PLAN_READING, "Still reading"], [PLAN_ACTIVE, "Active"], [PLAN_ALL, "All"],
    ...keys.map((k) => [k, planStatusLabel(k)])];
}

function renderPlansChips(m, all) {
  paintPlanChips($("#plans-status-chips"), planStatusChips(all)
    .map(([k, label]) => planChip("plst", k, label, state.plansStatus === k)).join(""));
  const names = byKey(m.rigs.map((r) => r.rig), (n) => (n === "town" ? "0" : `1${n}`));
  paintPlanChips($("#plans-chips"), [["all", "All rigs"], ...names.map((n) => [n, n])]
    .map(([k, label]) => planChip("plrig", k, label, state.plansRig === k)).join(""));
}

function selectPlan(rig, id) {
  // The form may be on the other tab entirely, where its own refusal would be spoken
  // into a panel nobody is looking at — formInTheWay is what knows the difference.
  if (state.form) return void formInTheWay("plans");
  // A REFUSAL AND NOT A SWAP, the same rule openForm() follows (gc-m2f). A review in
  // hand is unsent writing about THIS plan, and picking another row in the index is one
  // stray press away at all times — so it says so rather than quietly emptying the pass.
  const rv = rvState();
  const held = qInHand().length;
  if (state.plan && key2(rig, id) !== planKey() && (rv.draft || rv.notes.length || held)) {
    const what = [rv.notes.length ? `${rv.notes.length} note${rv.notes.length === 1 ? "" : "s"}`
      : "", held ? `${held} answer${held === 1 ? "" : "s"}` : ""].filter(Boolean).join(" and ");
    return void rvSays(rv.draft
      ? "Keep or cancel the note you are writing before opening another plan."
      : `${what} on ${state.plan.id} ${rv.notes.length + held === 1 ? "has" : "have"} not `
        + "been sent — send or discard before opening another plan.",
    true);
  }
  state.planNote = "";
  state.planBad = false;
  state.planChange = null;
  state.plan = { rig, id };
  state.planData = { key: key2(rig, id), loading: true };
  state.planHist = null;
  // A review belongs to the plan it was written against, so picking a different one puts
  // it down. Markup MODE survives, because it is a property of the reader — somebody
  // reviewing a plan is usually about to review the next one.
  state.review = { on: state.review.on, notes: [], draft: null, sel: null, seq: 0 };
  // The same rule for answers: they belong to the plan whose questions they answer. The
  // jump survives, because it is what asked for this plan in the first place.
  state.answers = { hold: {}, jump: qState().jump };
  state.planLanded = backlogLanded();
  renderPlans();
  planToTop();
  pullPlan();
  // A second fetch, and a second read entirely: the prose above is a dict lookup the
  // backlog refresh already filled, the history below is a `bd` call that has to be
  // asked for. See pullPlanHistory().
  pullPlanHistory();
}

/** One plan's prose, and — from the second read onwards — what moved since the last one.
    Same endpoint the Board's pane uses: a dict the backlog refresh already filled, so it
    can be asked again whenever that refresh lands without costing a `bd` call. */
async function pullPlan() {
  const key = planKey();
  if (!key) return;
  const { rig, id } = state.plan;
  const had = state.planData && state.planData.key === key && !state.planData.error
    ? state.planData.data : null;
  let got;
  try {
    const r = await fetch(`/api/bead?rig=${encodeURIComponent(rig)}&id=${encodeURIComponent(id)}`,
      { headers: { Accept: "application/json" } });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const j = await r.json();
    if (planKey() !== key) return;                // switched or closed mid-flight
    got = { key, data: j.data, error: j.error };
  } catch (e) {
    if (planKey() !== key) return;
    got = { key, error: e.message };
  }
  // Only against a copy this tab actually showed somebody: the first read of a bead is
  // not a revision of it, and neither is one that arrived while the pane said "reading".
  if (had && got.data) {
    const moved = PLAN_FIELDS.map(([k]) => k)
      .filter((k) => (had[k] || "") !== (got.data[k] || ""));
    if (moved.length) {
      state.planChange = { fields: moved, at: new Date().toISOString() };
      // The beat is markup that did not exist a moment ago, and a live region has to be
      // in the document BEFORE its text changes to be announced reliably — so the
      // announcement is a permanent region in index.html and the beat is what it says.
      $("#plans-live").textContent = `The plan on ${id} changed while you were reading it: `
        + `${listWords(moved.map(planLabel))} updated.`;
    }
  }
  state.planData = got;
  if (!rvState().draft) paintPlansDoc();      // frozen while a note is being written
}

function dismissPlanChange() {
  state.planChange = null;
  $("#plans-live").textContent = "";
  paintPlansDoc();
  // The button that was pressed no longer exists; leaving focus on <body> would drop a
  // keyboard reader back to the top of the page, so it goes to the plan it was about.
  $("#plans-doc .plan-title")?.focus();
}

/* ---- marking a plan up, and reviewing it (gc-ljj) ----

   The operator, after reading plans here for real: "i need a way to highlight and leave
   comments and send that. gives better context and is more user friendly." Everything
   above this point can render a plan, revise it, show how it changed and draw its
   diagrams. What it could not do is the thing an engineer actually does when reviewing
   one — point at a paragraph and say "this is wrong, and here is why". The alternative
   was a free-text message that had to re-describe what it was about, and a comment
   saying "the stick binding is wrong" is a paragraph of context poorer than the same
   comment attached to the sentence about the stick binding.

   IT IS A REVIEW, NOT A REPLY BOX. Several notes in one pass, then one send — the way a
   PR gets marked up. Nothing is written to the store while the reading is going on: the
   notes are held here, the page says out loud that they are not saved, and Send is the
   single act that records the whole pass and mails the agent.

   THE ANCHOR IS THE QUOTED TEXT, NEVER A POSITION. "Paragraph 4" breaks the moment a
   plan is edited and these plans are edited constantly — gc-m2f made that easy on
   purpose. So a note carries the passage it was written against, verbatim, and is placed
   by FINDING that passage again. There are three honest outcomes and the page draws all
   three differently:

     anchored   the quote is in the plan on screen — the passage is marked where it sits
                and the note is drawn under its block.
     unplaced   the quote is not on screen but IS still in the stored field. That is what
                the source toggle and a shut diagram look like, and it is not a stale
                note: it is drawn under the plan and says the passage is still there.
     stale      the quote is not in the stored field at all. The passage has gone. The
                note is drawn with its ORIGINAL quote and marked stale, and nothing is
                re-anchored — a comment silently reattached to the wrong paragraph is
                worse than one that is lost, which is exactly what gc-ljj asked for.

   ALL THREE ARE HONEST ONLY IF THE QUOTE IS THE DOCUMENT'S TEXT (gc-aor). "Unplaced" was
   written for a passage that is real but not on screen — the source toggle, a shut
   diagram — and the first review anybody wrote got it for a heading that was in front of
   him, because the quote had been taken off the SCREEN rather than out of the tree and
   CSS had uppercased it on the way. So a quote is captured from the Range (rvRangeText),
   it is searched for over the whole SECTION rather than one block at a time (rvMark), and
   the field's own heading counts as part of the field on both sides of that comparison.
   The loud answers on this list have to be rare and true, or they teach a reader to
   ignore them.

   TWO WAYS IN, BECAUSE ONE OF THEM IS A PHONE. Selecting a sentence gives a precise
   quote and a bar appears offering to comment on it. But selection on touch is fiddly,
   so markup mode also puts a plain, always-visible "Comment on this" button after every
   block — no hover anywhere, a generous tap target, and a whole paragraph is a perfectly
   good thing to comment on. Neither path is required and both end in the same note.

   THE NOTE TEXT IS UNTRUSTED, and not because the operator is. It goes into a database,
   comes back out of `bd comments`, and is drawn on a page that can dispatch work — so it
   is built as DOM nodes through pel() like the plan itself (gc-cmk), never as a string of
   markup, and there is no branch here where a `<` could become a tag.

   WHERE IT GOES. One `bd` comment per pass, written by review.py and read back by
   history.py, which is why a sent review turns up in the decisions list under the plan
   as well as in place: a comment that changed the plan IS a decision, and that is the
   connection gc-tmj's view was for. */

/* The same three bounds review.py enforces, restated here so the box can say "that is
   too long" while it is being typed rather than after it is sent. The server is the
   authority — these are courtesy, and a mismatch shows up as a refusal, not as a
   silent truncation. */
const RV_MAX_NOTES = 40;
const RV_QUOTE_MAX = 2000;
const RV_NOTE_MAX = 4000;
/** Whitespace, flattened. A quote is matched against the RENDERED plan and against the
    STORED field, and those two disagree about line breaks by definition — the renderer
    reflows hard-wrapped prose on purpose (see planBlocks). So both sides of every
    comparison come through here and neither one keeps a break the other lost. */
const rvFlat = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
const rvState = () => state.review;

/** Everything the console is holding about this plan's review, in the order it is drawn:
    the notes still being written, then the ones already recorded on the bead. */
function rvNotes() {
  const drafts = rvState().notes.map((n) => ({ ...n, draft: true }));
  const h = planHistory();
  const said = h.state === "ok" ? (h.entry.decisions || []) : [];
  const done = [];
  for (const d of said) {
    (d.notes || []).forEach((n, i) => done.push({
      ...n, id: `${d.id || d.at}#${i}`, draft: false, by: d.by, at: d.at,
    }));
  }
  // Recorded first: they are the plan's history and the drafts are this minute's work,
  // so within one block the older marks read above the newer ones.
  return [...done, ...drafts];
}

/** The same plan with every mermaid fence demoted to an ordinary fenced block. It is what
    lets the check below render a field with the REAL renderer without any of its side
    effects: a mermaid fence would otherwise attach a shadow root and start a layout
    engine every time a note was checked, which is a lot of machinery to answer "are these
    words still in the plan". A demoted fence draws its own source as text, which is
    exactly the text a note taken from a diagram's source was quoting. */
function rvNoDiagrams(blocks) {
  return blocks.map((b) => {
    if (!b) return b;
    if (b.t === "pre") return b.lang === "mermaid" ? { ...b, lang: "" } : b;
    if (b.t === "quote") return { ...b, blocks: rvNoDiagrams(b.blocks) };
    if (b.t === "list") {
      return { ...b, items: b.items.map((it) => ({ ...it, blocks: rvNoDiagrams(it.blocks) })) };
    }
    return b;
  });
}

/** One field's text as the RENDERER reads it out. Not the stored string: a quote is taken
    off the page, where `**a fixed ladder**` is four words, so comparing it against the
    stored markdown would call a passage gone the moment somebody emphasised a word in it.

    It renders the field into a DETACHED element and flattens it with rvIndex — the same
    function that flattens the real document — so the two sides of every comparison here
    are produced by one piece of code rather than by two that have to be kept agreeing.
    That is the whole reason this is not a regex over the markdown. */
const RV_PLAIN = new Map();

function rvFieldText(field, text) {
  // Keyed by BOTH, because the heading below is the field's name — two fields holding
  // the same words are two different flattenings now. The separator is a character no
  // field name and no plan has in it, rather than a space that could be read two ways.
  const memo = `${field}\u0000${text}`;
  if (RV_PLAIN.has(memo)) return RV_PLAIN.get(memo);
  const box = document.createElement("div");
  // The field's own HEADING, first, exactly as plansProseNodes() draws it (gc-aor). It is
  // the console's word rather than the agent's, but it is on the page, it is inside the
  // section, and it is the first thing at the top of a plan — so it is selectable, and the
  // first real review of a plan was a note taken on it. Leaving it out here would let a
  // note anchor to the heading on the page and be called STALE — "this passage is no
  // longer in the plan" — the moment the source toggle was opened. One section, drawn the
  // same way on both sides of the comparison.
  box.append(pel("h3", { class: "plan-sec-head" }, [planLabel(field)]));
  // qBlocks() runs here too, for the same reason rvNoDiagrams() does: this has to be the
  // document the reader is looking at, and on that page an open question is a card with
  // its options on buttons rather than four lines of fenced text. A quote taken from one
  // has to be findable again afterwards.
  box.append(planNodes(qBlocks(rvNoDiagrams(planBlocks(text)))));
  const flat = rvIndex(rvTextNodes(box)).text;
  // A plan is rewritten, not accumulated, so this only ever holds a handful of versions
  // of a handful of fields. The cap is a backstop, not a policy.
  if (RV_PLAIN.size > 40) RV_PLAIN.clear();
  RV_PLAIN.set(memo, flat);
  return flat;
}

/** Whether a quote is still in the plan AT ALL, judged against everything the store
    holds rather than against what is on screen. This is the whole difference between
    "the console cannot find a place to put this right now" and "this passage is gone" —
    and the second of those is the one a reader has to be told about. A note written
    against the plan as a whole (no field) is checked against every field, because that
    is what it was written against. */
function rvInStore(note) {
  const p = (state.planData && state.planData.data) || {};
  if (!note.quote) return true;
  const want = rvFlat(note.quote);
  const keys = note.field ? [note.field] : PLAN_FIELDS.map(([k]) => k);
  return keys.some((k) => p[k] && rvFind(rvFieldText(k, p[k]), want) >= 0);
}

/** Where a quote sits in a flattened passage, or -1. Exact first — a passage is its
    characters and that is the whole of the anchor.

    THE SECOND PASS IS A RECOVERY, NOT A GUESS (gc-aor). Every note recorded before that
    bead was fixed carries the text as the SCREEN showed it, and the screen shows what CSS
    made of it: `text-transform: uppercase` on a field's own heading turned "Proposed plan"
    into a quote of "PROPOSED PLAN". Those notes are in the store forever and their words
    are exactly right — only their case is the browser's. Matching the same characters
    case-blind puts them back where they were written, which is not the thing gc-ljj
    forbids: nothing is moved to a DIFFERENT passage, and a quote that is nowhere is still
    nowhere. Case mapping is not always length-preserving (U+0130 lowercases to two
    characters), and a shifted index would mark the wrong span, so a pair that changes
    length is simply not a match. */
function rvFind(text, want) {
  const hit = text.indexOf(want);
  if (hit >= 0) return hit;
  const lt = text.toLowerCase();
  const lw = want.toLowerCase();
  if (lt.length !== text.length || lw.length !== want.length) return -1;
  return lt.indexOf(lw);
}

/* ---- finding the passage again ---- */

/** Every text node under `root`, in document order, minus the places a quote may never be
    taken from or marked in: a diagram's shadow box (its text is a drawing, and its source
    is a block of its own), the review's own note cards (a note quoting a note is a loop),
    and a recorded answer under a question (gc-cgp) — which is somebody's decision written
    into the bead's comments, not a passage of the plan, and is quoted by answering the
    question rather than by marking it up. The QUESTION itself stays quotable: "this
    question is the wrong question" is a review note somebody will want to write.

    The clipped notice goes too, and it is the one exclusion that is about the CONSOLE
    rather than the plan: "the console only has part of this field" is this console
    talking about its own read, it appears and disappears with the size of a payload, and
    a note anchored to it would be a note about nothing. The field's HEADING is the
    opposite case and stays in — it names the field, it is there for as long as the field
    is, and a note on it is a note about the field (gc-aor). */
function rvTextNodes(root, out = []) {
  for (const n of root.childNodes) {
    if (n.nodeType === 3) {
      if (n.nodeValue) out.push(n);
    } else if (n.nodeType === 1
      && !n.classList.contains("rv-note") && !n.classList.contains("rv-bar")
      && !n.classList.contains("q-said") && !n.classList.contains("pl-mmd-box")
      && !n.classList.contains("form-clipped")) {
      rvTextNodes(n, out);
    }
  }
  return out;
}

/** A block's text as one flattened string, with every character still pointing back at
    the text node and offset it came from. That map is what lets a match found in the
    flattened string be marked in the real DOM — across `<strong>`, `<code>` and every
    other inline element the renderer put in the middle of the sentence. */
/* The elements the renderer puts INSIDE a line rather than around one. Everything else
   is a boundary: two table cells, a list marker and its item, two paragraphs. Markup
   generates no whitespace of its own, so without this a table flattens to
   "AttemptDelayCumulative130s" — which matches itself consistently but is not a passage
   anybody would recognise as the one they highlighted. */
const RV_INLINE = new Set(["SPAN", "A", "STRONG", "EM", "CODE", "MARK", "DEL", "INS",
  "B", "I", "U", "SMALL", "SUP", "SUB"]);
const rvOwner = (node) => {
  let el = node.parentElement;
  while (el && RV_INLINE.has(el.tagName)) el = el.parentElement;
  return el;
};

function rvIndex(nodes) {
  let text = "";
  const at = [];
  // A run of whitespace becomes ONE space in the flattened text, and that space points
  // at the FIRST whitespace character it stood for — not at the letter after it. Pointing
  // forward would give two flattened characters the same position in the document, which
  // is a range that starts after it ends the moment either of them is marked.
  let gap = null;
  let owner = null;
  for (let n = 0; n < nodes.length; n += 1) {
    const node = nodes[n];
    const mine = rvOwner(node);
    // Crossing out of one block and into the next reads as a space, positioned inside the
    // node just left — a real point in a node that exists, so a mark that happens to
    // start or end on it is still a range the document can carry. A quote is trimmed, so
    // one never begins or ends on one of these.
    if (owner && mine !== owner && !gap && text) gap = [nodes[n - 1], 0];
    owner = mine;
    const v = node.nodeValue;
    for (let i = 0; i < v.length; i += 1) {
      if (/\s/.test(v[i])) { if (!gap) gap = [node, i]; continue; }
      if (gap && text) { text += " "; at.push(gap); }
      gap = null;
      text += v[i];
      at.push([node, i]);
    }
  }
  return { text, at };
}

/** The blocks a note can be commented on and drawn under: the renderer's own top-level
    output, one section at a time. Headings included — a note against a section head is a
    note about the section, and refusing it would be a rule nobody could guess.

    THE FIELD'S OWN HEADING IS ONE OF THEM (gc-aor). It used to be skipped here, on the
    reading that it is chrome rather than plan — but it is the first line of the document
    as drawn, nothing distinguishes it from the plan's own headings on screen, and the
    very first review anybody wrote was a note taken on it about the plan as a whole.
    Skipping it meant that note could never be placed and was reported as having no place
    in the plan. It is also the honest home for "this whole field is wrong", which is a
    thing people want to say and had no way to say. */
function rvBlocks() {
  const out = [];
  for (const sec of $$("#plans-prose .plan-sec")) {
    for (const el of sec.children) {
      if (el.classList.contains("rv-note") || el.classList.contains("rv-bar")
        || el.classList.contains("form-clipped")) continue;
      out.push({ el, field: sec.dataset.field || "" });
    }
  }
  return out;
}

/** The top-level block of `sec` that a text node sits in — the thing a note card is
    drawn under. A passage that ends inside a table cell is a note about the table. */
function rvTop(sec, node) {
  let el = node.nodeType === 1 ? node : node.parentElement;
  while (el && el.parentElement && el.parentElement !== sec) el = el.parentElement;
  return el && el.parentElement === sec ? el : sec.lastElementChild;
}

/** Mark one passage where it sits, and say which block it ended in. Returns that block,
    or null if the passage is not on the page — which is a normal answer here, not a
    failure: the source toggle, a shut diagram and a rewritten plan all produce it.

    THE SEARCH IS PER SECTION, NOT PER BLOCK (gc-aor). A quote is a passage of a field and
    a reader drags across whatever they mean — a heading and the sentence under it, two
    paragraphs, a row and the row after it. Looking inside one block at a time could only
    ever find a quote that began and ended in the same one, so every selection that
    crossed a block boundary came back "not on the page" while it was plainly on the
    page. rvIndex already puts a space between two blocks, which is exactly what the
    flattened quote has in it, so the whole section is the right thing to look in and the
    per-block loop was the bug. It is also what makes the field's own heading anchorable
    together with the paragraph it heads.

    Nodes are wrapped from the END of the match backwards, because wrapping splits the
    text node it lands in and every offset after the split moves. A match spanning three
    paragraphs becomes three marks, which is what a highlight across three paragraphs
    looks like. */
function rvMark(quote, field, id) {
  const want = rvFlat(quote);
  if (!want) return null;
  for (const sec of $$("#plans-prose .plan-sec")) {
    const f = sec.dataset.field || "";
    if (field && f !== field) continue;
    const { text, at } = rvIndex(rvTextNodes(sec));
    const hit = rvFind(text, want);
    if (hit < 0) continue;
    // The map entry per character, grouped into one range per text node it touches.
    const spans = [];
    for (let i = hit; i < hit + want.length; i += 1) {
      const [node, off] = at[i];
      const last = spans[spans.length - 1];
      if (last && last.node === node && off < last.to) continue;   // already covered
      if (last && last.node === node && last.to === off) last.to = off + 1;
      else spans.push({ node, from: off, to: off + 1 });
    }
    // The block the passage ENDS in, read before the wrapping splits anything: a note
    // belongs under the last thing it is about, so a second note on the paragraph below
    // does not read as an answer to it.
    const end = rvTop(sec, at[hit + want.length - 1][0]);
    for (const s of spans.reverse()) {
      const range = document.createRange();
      range.setStart(s.node, s.from);
      range.setEnd(s.node, s.to);
      const mark = document.createElement("mark");
      mark.className = "rv-mark";
      mark.setAttribute("data-rv", id);
      range.surroundContents(mark);
    }
    return end ? { el: end, field: f } : null;
  }
  return null;
}

/* ---- drawing the notes ---- */

/** One note, as nodes. The quote is kept on the card even when the passage is marked in
    the plan above it, because a screen reader reads this linearly and "note on: …" is
    what tells it which passage the sentence is about — the highlight is a colour and a
    colour is never the only telling here. It scrolls rather than clips, with a tabindex,
    like every other long verbatim box on this page. */
function rvNoteNode(n, where) {
  const who = n.draft ? "Not sent yet" : `${n.by || "unknown"} · ${ago(n.at)}`;
  const why = where === "stale"
    ? "This passage is no longer in the plan, so the note is shown with the words it was "
      + "written against. The console does not guess at a new place for it."
    : where === "unplaced"
      ? "The passage is still in this plan but is not on the page as it is drawn right "
        + "now — open the rendered view, or the diagram source it was taken from."
      : "";
  return pel("div", { class: `rv-note rv-${where}${n.draft ? " is-draft" : ""}`,
    "data-rv": n.id }, [
    pel("div", { class: "rv-note-head" }, [
      pel("span", { class: "rv-note-kind" }, [n.draft ? "Draft note" : "Review note"]),
      pel("span", { class: "rv-note-who" }, [who]),
      pel("span", { class: "rv-note-where" }, [n.label || "The plan"]),
      n.draft ? pel("button", { type: "button", class: "btn small",
        "data-rvact": "drop", "data-rv": n.id },
      [`Discard this note${n.quote ? " and its highlight" : ""}`]) : null,
    ]),
    n.quote ? pel("blockquote", { class: "rv-quote", tabindex: "0", role: "group",
      "aria-label": "The passage this note is about" }, [n.quote]) : null,
    why ? pel("p", { class: "rv-why" }, [why]) : null,
    pel("p", { class: "rv-text" }, [n.text]),
  ]);
}

/** The box a note gets written in. It opens where the passage is, so the plan is still on
    screen while it is being written about — which is the whole reason this tab exists. */
function rvDraftNode(d) {
  return pel("div", { class: "rv-note rv-draft-box" }, [
    pel("div", { class: "rv-note-head" }, [
      pel("span", { class: "rv-note-kind" }, ["Writing a note"]),
      pel("span", { class: "rv-note-where" }, [d.label || "The plan"]),
    ]),
    d.quote ? pel("blockquote", { class: "rv-quote", tabindex: "0", role: "group",
      "aria-label": "The passage this note is about" }, [d.quote]) : null,
    pel("label", { class: "field-name", for: "rv-draft" }, ["What is wrong, or what to change"]),
    pel("p", { class: "field-hint", id: "rv-draft-hint" },
      ["It travels to the agent with the passage above it, so it can be a sentence."]),
    pel("textarea", { id: "rv-draft", class: "rv-draft-text", rows: "4",
      "data-rvact": "typing", "aria-describedby": "rv-draft-hint",
      maxlength: String(RV_NOTE_MAX),
      placeholder: "This is wrong because…" }, [d.text]),
    pel("div", { class: "rv-draft-acts" }, [
      pel("button", { type: "button", class: "btn small go", "data-rvact": "keep" },
        ["Keep this note"]),
      pel("button", { type: "button", class: "btn small", "data-rvact": "cancel" },
        ["Cancel"]),
    ]),
  ]);
}

/** The "comment on this" button under one block, in markup mode. Always visible, never a
    hover: this is the path that works on a phone, where selecting three words precisely
    is the fiddly part (constraint 3). */
const rvAddNode = (i) => pel("div", { class: "rv-bar" }, [
  pel("button", { type: "button", class: "btn small", "data-rvact": "block",
    "data-rv": String(i) }, ["Comment on this"]),
]);

/** The last thing already attached under one block, so a second note on the same
    paragraph lands after the first rather than in front of it. Reading order is the note
    order, and the note order is the order they were written. */
function rvTail(el) {
  let at = el;
  while (at.nextElementSibling
    && (at.nextElementSibling.classList.contains("rv-note")
      || at.nextElementSibling.classList.contains("rv-bar"))) {
    at = at.nextElementSibling;
  }
  return at;
}

/** Every note placed, every mark drawn, and the draft box put where it belongs. Called
    at the end of paintPlansDoc, after the plan itself is in the document — it works on
    the rendered result rather than on the parse, because "is this passage on the page"
    is a question about the page. */
function paintReview() {
  const host = $("#plans-prose");
  if (!host || !state.plan) return;
  // Nothing is drawn until the plan itself has landed. Against a half-arrived read every
  // note would be "not in the plan any more" for a beat — the loudest thing this feature
  // says, said about a plan the console has not finished reading. A plan that really is
  // empty is a different answer and still gets its notes, marked stale, which is true.
  const d = state.planData;
  if (!d || d.key !== planKey() || d.loading || d.error) return;
  const rv = rvState();
  const loose = [];
  for (const n of rvNotes()) {
    const block = state.planRaw ? null : rvMark(n.quote, n.field, n.id);
    if (block) rvTail(block.el).after(rvNoteNode(n, "at"));
    else loose.push([n, rvInStore(n) ? "unplaced" : "stale"]);
  }
  if (rv.on && !state.planRaw) {
    // Appended after the block's notes rather than immediately after the block, so the
    // reading order is passage, what was said about it, then the control that adds to
    // it — which is also the tab order.
    rvBlocks().forEach((b, i) => rvTail(b.el).after(rvAddNode(i)));
  }
  if (rv.draft) {
    const at = rv.draft.block != null ? (rvBlocks()[rv.draft.block] || {}).el : null;
    const box = rvDraftNode(rv.draft);
    if (at) rvTail(at).after(box); else host.append(box);
    // The value is set as a PROPERTY rather than as markup, and after the append, so a
    // repaint of the plan under an open box comes back with what was typed still in it.
    const area = $("#rv-draft");
    if (area) area.value = rv.draft.text;
  }
  if (loose.length) {
    const box = pel("section", { class: "rv-loose" }, [
      pel("h3", { class: "plan-sec-head" },
        [`${loose.length} note${loose.length === 1 ? "" : "s"} without a place in the plan`]),
      ...loose.map(([n, where]) => rvNoteNode(n, where)),
    ]);
    host.append(box);
  }
}

/** The review's own line above the plan: what is in hand, and the one act that sends it.
    Chrome, so it is esc()ed innerHTML like the rest of the header — nothing an agent or
    an operator wrote reaches it, only counts. */
function reviewBar() {
  const rv = rvState();
  const n = rv.notes.length;
  // Answers ride the same line and the same Send (gc-cgp). They are two ways of saying
  // something about one plan in one sitting — a note against a paragraph and a decision on
  // a question it asks — and two Send buttons would mean two mails waking the same agent
  // twice about the same reading. What is in hand is counted separately, because "3 notes"
  // and "3 answers" are different promises about what is about to be recorded.
  const a = qInHand().length;
  const held = [n ? `${n} note${n === 1 ? "" : "s"}` : "",
    a ? `${a} answer${a === 1 ? "" : "s"}` : ""].filter(Boolean);
  return `<div class="plan-review">
    <button type="button" class="chip ${rv.on ? "is-active" : ""}"
      data-rvact="mode" aria-pressed="${rv.on}">Mark up</button>
    <span class="plan-review-note">${rv.on
    ? "Select a passage, or use the button under any block. "
    : "Turn this on to comment on a block; selecting a passage works either way. "}${
  held.length ? `${esc(held.join(" and "))} in hand — not saved until you send.`
    : "Nothing marked or answered yet."}</span>
    ${held.length ? `<button type="button" class="btn small go" data-rvact="send">Send
      ${esc(held.join(" and "))}</button>
      <button type="button" class="btn small" data-rvact="clear">Discard all</button>` : ""}
  </div>`;
}

/* ---- the two ways in ---- */

/** The selected passage as the DOCUMENT holds it, flattened by the same function that
    will look for it again.

    DELIBERATELY NOT `sel.toString()`, AND THIS IS gc-aor. A selection stringifies to what
    the screen SHOWS, and the screen shows what CSS made of it: browsers apply
    `text-transform` when a selection is turned into text, because that string is meant
    for the clipboard. `.plan-sec-head` is uppercased in app.css, so highlighting the
    heading at the top of a plan — "Proposed plan", the first line of the document and a
    perfectly reasonable thing to comment on the whole plan against — produced a quote of
    "PROPOSED PLAN". Those characters are on no node and in no field, so the note could
    never be placed, and the first review anybody wrote reported that it had no place in
    the plan it was written on.

    A Range does no such thing: it is the tree, not the rendering. Cloning it and
    flattening the clone through rvTextNodes/rvIndex means the quote is produced by the
    same code that produces the text it is later searched in — including the space those
    two put between one block and the next, and including what neither of them will quote
    (a diagram's picture, a note card, the clipped notice). One function decides what the
    text of a passage is, on both sides, which is the property this whole section rests
    on. */
function rvRangeText(range) {
  const box = document.createElement("div");
  box.append(range.cloneContents());
  return rvFlat(rvIndex(rvTextNodes(box)).text);
}

/** The passage under the selection, or null. Read on `selectionchange` and KEPT, because
    pressing the bar's own button collapses the selection before the click is delivered —
    so the button acts on what was last seen rather than on what is left by then. */
function rvSelection() {
  const sel = window.getSelection();
  const host = $("#plans-prose");
  if (!sel || !host || sel.isCollapsed || !sel.rangeCount) return null;
  const range = sel.getRangeAt(0);
  if (!host.contains(range.commonAncestorContainer)) return null;
  const node = range.startContainer;
  const el = node.nodeType === 1 ? node : node.parentElement;
  const sec = el && el.closest(".plan-sec");
  // A drag that runs out of one field and into the next is one gesture but two passages,
  // and a note carries ONE field — so the quote stops where the field does. Left whole it
  // would be a passage that is in no single field and therefore findable in none of them:
  // a note that could never be placed, which is the failure this bead is about. The bar
  // shows what will be quoted before anything is written, so what is taken is what was
  // read back.
  const want = range.cloneRange();
  if (sec && !sec.contains(range.endContainer)) want.setEnd(sec, sec.childNodes.length);
  const quote = rvRangeText(want);
  if (quote.length < 3) return null;
  if (quote.length > RV_QUOTE_MAX) {
    return { quote: "", long: quote.length };
  }
  const block = rvBlocks().findIndex((b) => b.el.contains(node) || b.el === el);
  return { quote, field: (sec && sec.dataset.field) || "",
    label: planLabel((sec && sec.dataset.field) || ""), block: block < 0 ? null : block };
}

/** The bar that offers to comment on what is selected. It is a real control in the
    document rather than something that follows the pointer: a floating widget positioned
    at a mouse is a widget a phone and a keyboard cannot use. */
function paintSelBar() {
  const bar = $("#plans-selbar");
  if (!bar) return;
  const s = rvState().sel;
  const on = !!s && state.view === "plans" && !!state.plan && !rvState().draft;
  bar.hidden = !on;
  if (!on) return;
  $("#plans-selbar-q").textContent = s.long
    ? `That selection is ${s.long} characters — the console quotes up to ${RV_QUOTE_MAX}.`
    : `“${s.quote.length > 90 ? `${s.quote.slice(0, 90)}…` : s.quote}”`;
  $("#plans-selbar-go").disabled = !s.quote;
}

/** Open the note box on a passage. One at a time, and never beside an open form — both
    are places to lose somebody's writing, and openForm() refuses in the other direction
    for the same reason (gc-m2f). */
function rvOpenDraft(at) {
  if (state.form) return void formInTheWay("plans");
  const rv = rvState();
  if (rv.notes.length >= RV_MAX_NOTES) {
    return void rvSays(`${RV_MAX_NOTES} notes is as many as the console sends in one `
      + "pass — send these, then carry on marking up.", true);
  }
  rv.draft = { text: "", ...at };
  rv.sel = null;
  window.getSelection()?.removeAllRanges();
  paintSelBar();
  paintPlansDoc();
  $("#rv-draft")?.focus();
}

function rvKeepDraft() {
  const rv = rvState();
  const d = rv.draft;
  if (!d) return;
  const text = (d.text || "").trim();
  if (!text) return void rvSays("Write something in the note first, or cancel it.", true);
  rv.seq += 1;
  rv.notes.push({ id: `d${rv.seq}`, field: d.field || "", label: d.label || "",
    quote: d.quote || "", text });
  rv.draft = null;
  rvSays(`${rv.notes.length} note${rv.notes.length === 1 ? "" : "s"} in hand. `
    + "They are recorded on the bead when you send them.", false);
  // The box that had focus no longer exists. Leaving focus on <body> would drop a
  // keyboard reader to the top of the page, which on a fourteen-kilobyte plan is the
  // whole document — so it goes to the act this note was a step towards.
  rvFocus("send");
}

/** Focus one of the review's own controls after the press that rebuilt them. Keyed by
    what the control is FOR, like the restore in paintPlansDoc, so it survives a diagram
    settling in the same beat. */
const rvFocus = (act) => $(`#plans-doc [data-rvact="${act}"]`)?.focus();

/** A line the review says. It lands in the plan's own note area — the same place a save
    and a refusal speak from — so there is one place on this tab that answers a press. */
function rvSays(msg, bad) {
  state.planNote = msg;
  state.planBad = !!bad;
  state.planAt = "";
  $("#plans-live").textContent = msg;
  renderPlans();
}

/** Everything the review is holding, thrown away. Confirmed in words rather than with a
    dialog: the count is on the button, so pressing it is a decision made with the number
    in front of you. */
function rvClear() {
  const rv = rvState();
  const parts = [];
  if (rv.notes.length) parts.push(`${rv.notes.length} note${rv.notes.length === 1 ? "" : "s"}`);
  const a = qInHand().length;
  if (a) parts.push(`${a} answer${a === 1 ? "" : "s"}`);
  rv.notes = [];
  rv.draft = null;
  // One button, both kinds — it sits under one count and says both numbers, so pressing
  // it is a decision made with the whole of what is in hand in front of you.
  qState().hold = {};
  rvSays(`${parts.join(" and ") || "Nothing"} discarded. Nothing was sent and nothing was `
    + "written to the bead.", false);
}

/** The review as it travels to the agent. Deliberately NOT review.py's record format:
    that one is written by the server, is the permanent record, and is read back by
    history.py — this is a message a person is about to read in a textarea and may edit
    before it goes. The quotes are what both of them are for. */
function rvMessage(b) {
  const notes = rvState().notes;
  const said = qInHand();
  const what = [notes.length ? `left ${notes.length} note${notes.length === 1 ? "" : "s"} `
    + "on it, each quoting the passage it is about" : "",
  said.length ? `answered ${said.length} open question${said.length === 1 ? "" : "s"} on it`
    : ""].filter(Boolean).join(" and ");
  const out = [`I have read the plan on ${b.id} in the Gas Town console and ${what}. The `
    + "same notes and answers are recorded on the bead's comments.", ""];
  notes.forEach((n, i) => {
    out.push(`[${i + 1}] ${n.label || "The plan"}`);
    if (n.quote) out.push(...n.quote.split("\n").map((l) => `> ${l}`));
    out.push(n.text, "");
  });
  // The answers after the notes, and in the record's own shape (gc-cgp) — the question,
  // every option that was on the table with the one taken marked, and what he wrote. An
  // agent that reads only the choice cannot tell a considered "B" from the only option
  // that was ever offered.
  if (said.length) {
    out.push(`ANSWERS — ${said.length} question${said.length === 1 ? "" : "s"}:`, "");
    out.push(...qMessageLines(said));
  }
  return out.join("\n").trim();
}

/* ---- the questions a plan asks, made answerable (gc-cgp) ----

   The operator, who does most of his upfront work on this tab: "is it possible to have
   specific question as the typical agent formula where its multiple choice and open text
   open. So if a plan has open questions there is an open questions section somewhere in
   the plan tab. i like when agents recommend options in there multi choice as well."

   THE GAP ALREADY EXISTS IN EVERY PLAN. Agents write open questions constantly and they
   write them as prose, so they sit. A real plan had four of them, all genuinely his, all
   unanswerable without composing a message that re-described which one it was about — and
   nothing anywhere said that anything was waiting on him. Meanwhile the same interaction
   works well in chat: a question, two to four options, a recommendation and a way to say
   "none of those". This tab should not be worse than a chat window at the one thing the
   tab is for.

   FIVE THINGS ARE DECISIONS RATHER THAN IMPLEMENTATION.

   A QUESTION IS A MARKDOWN CONSTRUCT, NOT A FIELD. It has to survive being read as plain
   text in a terminal, and it has to be writable by an agent with the tools an agent
   already has — `bd update --design`, markdown, no new verb. So it is a ```question
   FENCE, exactly the way a diagram is a ```mermaid fence (gc-8v0): a fenced block is
   still a fenced block to anything that does not know about this, which is the whole
   property that makes it safe to add. The recognition is a pass over blocks the parser
   already produced (qBlocks below), not a branch inside planBlocks — which is what lets
   the same recognition run over a snippet from a plan nobody has open, for the cross-plan
   list, with no second parser anywhere and none at all on the server (questions.py).

   AND THE TOWN'S EXISTING SPELLING WORKS TOO, which is the bead's first acceptance
   criterion and the reason it names a plan that already exists. Under a heading that says
   OPEN QUESTIONS, a numbered item or a `Q1`-style paragraph is a question. It has no
   options and no recommendation, so it gets the open text box and nothing else — which is
   the honest rendering of what was actually written, and it is answerable, which is the
   whole point. Same bargain PL_CAPS makes for headings: an existing plan does not get
   worse the day a format arrives.

   A RECOMMENDATION IS FIRST-CLASS AND IS NOT A DEFAULT. He asked for this specifically:
   an agent that has done the reading should say which option it would take and why. So
   the recommended option is marked, its reasoning is printed under the options in words,
   and NOTHING IS PRESELECTED. A preselected recommendation is an agent choosing and a
   human confirming, which is the opposite of what this is for.

   OPEN TEXT IS ALWAYS THERE, under every question, whether it offers options or not. Half
   his best answers are "none of these, here is a third thing" — and on the plan this bead
   cites, the third thing was better than all three options offered. A UI that made him
   pick one of them would have lost it.

   AN ANSWER IS A DECISION, so it goes where decisions already live: one `bd` comment per
   pass (answers.py), which lands in gc-tmj's list under the plan for free and cannot be
   destroyed by an agent rewriting the field the question was asked in. It carries the
   question, every option that was offered and the one taken — because the thing somebody
   needs six weeks later is not what he said, it is what else was on the table. Nothing is
   held anywhere until Send, and the page says so rather than implying an autosave that
   does not exist, exactly as a review does (gc-ljj).

   THE ANCHOR IS THE QUESTION'S OWN TEXT. gc-ljj settled this for a marked passage and the
   reasoning is identical: plans are rewritten constantly, so "question 3" is wrong by
   Tuesday. An answer therefore carries the question verbatim and is matched back by it,
   with the two honest outcomes drawn differently — answered in place, or an answer to a
   question this plan no longer asks, shown with the wording it was given.

   SAFETY. A question, its options and its recommendation are all written by an AGENT and
   they land on a page that can dispatch work. They are built as DOM nodes through pel()
   like the plan around them — see the note on PL_ATTRS for why the options are buttons
   and not a radio group. The one place a question's text is interpolated into markup
   instead is the cross-plan list in the index, which is chrome like every other list on
   this page and is `esc()`ed like every other value in one. */

/* The same bounds answers.py enforces, restated so a box can say "that is too long" while
   it is being typed rather than after it is sent. The server is the authority — these are
   courtesy, and a mismatch shows up as a refusal, never as a silent truncation. */
const Q_TEXT_MAX = 4000;
const Q_MAX_ANSWERS = 20;
/** The fence's info string, and the heading this town already writes. Both are LOCATIONS
    rather than the format: what the block says is decided below, in one place. */
const Q_LANG = "question";
/* Leading punctuation is skipped because agents decorate their own headings — `===
   OPEN QUESTIONS — YOURS` is a real line from a real plan, and so is a bare `OPEN
   QUESTIONS`. The trailing text is not read at all: everything after the two words is
   the author's own gloss on the section. */
const Q_HEAD = /^[\s=#*_>-]*open questions\b/i;
/** A question written as prose: `Q1`, `Q2.`, `Q3)` at the start of what it asks. */
const Q_MARK = /\bQ(\d{1,3})[.):]?\s+/g;
const Q_BULLET = /^\s*[-*+•·]\s+(.*)$/;
/** `recommend: 2 — because…`, in the spellings an agent actually writes. */
const Q_REC = /^\s*[-*]?\s*recommend(?:s|ed|ation)?\s*[:\-—]\s*(.*)$/i;
/** Whitespace flattened — the one spelling of "is this the same question", used when a
    question is keyed, when an answer is matched back to one, and nowhere else. */
const qFlat = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
/** A question's identity: which field it was asked in, and what it asks. Not its position
    — see the header.

    The key goes into an attribute and comes back out of a CSS selector, so it is made of
    printable characters — a control character survives both in practice and is a parse
    error in the letter of neither spec. `::` needs no escaping and cannot make two
    different questions collide, because the field is one of PLAN_FIELDS' five words and
    the whole key is only ever compared, never split. */
const qKey = (field, ask) => `${field || ""}::${qFlat(ask)}`;
const qState = () => state.answers;

/* ---- reading a question ---- */

/** One ```question fence's body -> {ask, options, rec} or null if there is no question in
    it. Deliberately forgiving about everything except the shape of an option: a fence
    that says nothing recognisable is drawn as the code block it always was, which is the
    safe default and the one an older console shows. */
function qFence(text) {
  const ask = [];
  const options = [];
  let rec = null;
  for (const raw of String(text || "").split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    const r = line.match(Q_REC);
    if (r) { rec = { raw: r[1].trim() }; continue; }
    const b = line.match(Q_BULLET);
    if (b) { options.push(b[1].trim()); continue; }
    if (rec) { rec.raw = `${rec.raw} ${line}`.trim(); continue; }
    if (options.length) continue;      // stray prose after the options; not a fourth rule
    ask.push(line.replace(/^Q\s*\d*\s*[:.)-]?\s*/i, ""));
  }
  const question = ask.join(" ").trim();
  if (!question) return null;
  return { ask: question, options, rec: qRecOf(rec && rec.raw, options) };
}

/** What `recommend:` names, and why. Three spellings resolve to an option — its number,
    its letter, or its own words — and anything else is still SHOWN, as the agent's
    reasoning with no option marked. An unresolvable recommendation must never mark the
    wrong option: the whole value of the feature is that the operator trusts what it
    says, and a recommendation pointing at the wrong line is worse than none. */
function qRecOf(raw, options) {
  const text = String(raw || "").trim();
  if (!text) return null;
  const cut = text.match(/^(.*?)\s+[—–-]\s+(.*)$/s);
  const head = qFlat(cut ? cut[1] : text);
  const why = cut ? cut[2].trim() : "";
  let i = -1;
  const n = head.match(/^(\d{1,2})[.):]?$/);
  const letter = head.match(/^([A-Za-z])[.):]?$/);
  if (n) i = Number(n[1]) - 1;
  else if (letter) i = letter[1].toUpperCase().charCodeAt(0) - 65;
  else {
    const want = head.toLowerCase().replace(/[.,;:]+$/, "");
    i = options.findIndex((o) => {
      const flat = qFlat(o).toLowerCase();
      return flat === want || flat.startsWith(want) || want.startsWith(flat);
    });
  }
  // `raw` is what the agent actually wrote, kept whole because that is what goes into the
  // record (answers.py) and into the mail. A recommendation reduced to its reasoning
  // would record "the export path already works" with no trace of what it was arguing
  // for, which is exactly the context the record exists to carry.
  if (i < 0 || i >= options.length) return { i: -1, why: text, raw: text };
  return { i, why, raw: text };
}

/** One list item under an OPEN QUESTIONS heading -> a question. A nested list inside the
    item is its options: that is what a plan writing "1. Do we A or B?" with two bullets
    under it means, and reading it any other way would throw the options away. */
function qItem(blocks) {
  const head = (blocks || []).find((b) => b && (b.t === "p" || b.t === "lead"));
  if (!head) return null;
  const ask = (head.t === "lead" ? `${head.text} ${head.aside}` : head.text).trim();
  if (!ask) return null;
  const list = (blocks || []).find((b) => b && b.t === "list");
  const options = list ? list.items.map((it) => {
    const p = (it.blocks || []).find((x) => x && (x.t === "p" || x.t === "lead"));
    return p ? (p.t === "lead" ? `${p.text} ${p.aside}` : p.text).trim() : "";
  }).filter(Boolean) : [];
  return { ask, options, rec: null };
}

/** A `Q1 … Q2 … Q3 …` paragraph, split back into the questions it ran together. The
    renderer reflows hard-wrapped prose on purpose (see planBlocks), so four questions
    typed on four lines arrive here as one paragraph — and a split has to be safe, because
    "see Q2 below" in the middle of a sentence is not a new question. So it splits only on
    an ASCENDING run starting at the front: the paragraph has to begin with a marker, and
    each following one has to be the next number. Anything else is left as one question,
    which is at worst a card with two questions in it rather than a card that cut somebody's
    sentence in half. */
function qSplit(text) {
  const marks = [];
  Q_MARK.lastIndex = 0;
  for (let m = Q_MARK.exec(text); m; m = Q_MARK.exec(text)) marks.push([m.index, Number(m[1])]);
  if (!marks.length || marks[0][0] !== 0) return [text];
  const keep = [marks[0]];
  for (const m of marks.slice(1)) {
    if (m[1] === keep[keep.length - 1][1] + 1) keep.push(m);
  }
  if (keep.length < 2) return [text];
  return keep.map(([at], i) => text.slice(at, i + 1 < keep.length ? keep[i + 1][0] : undefined)
    .replace(Q_MARK, "").trim()).filter(Boolean);
}

/** Every question in one block of a plan, as blocks. Returns null when the block is not a
    question, which is almost always — this runs over every block of every field. */
function qOne(b, field) {
  if (!b || b.t !== "pre" || b.lang !== Q_LANG) return null;
  const q = qFence(b.text);
  return q ? [{ t: "question", field: field || "", ...q, src: b.text }] : null;
}

/** The recognition pass. Fences anywhere, the OPEN QUESTIONS section at the top level of
    a field — a section is a section of the document, and one nested inside a list item is
    not a thing plans write.

    It rebuilds only what it changes: a field with no questions in it comes back as the
    same array of the same objects, so the common case costs one walk and no allocation
    the renderer would then have to draw twice. */
function qBlocks(blocks, field) {
  let out = null;
  const put = (i, nodes) => {
    if (!out) out = blocks.slice();
    out.splice(i + (out.length - blocks.length), 1, ...nodes);
  };
  // Fences first, and recursively: an agent indenting a question fence under a list item
  // still wrote a question, and refusing it there would be a rule nobody could guess.
  const deep = (list) => list.map((b) => {
    const q = qOne(b, field);
    if (q) return q[0];
    if (!b) return b;
    if (b.t === "quote") return { ...b, blocks: deep(b.blocks) };
    if (b.t === "list") {
      return { ...b, items: b.items.map((it) => ({ ...it, blocks: deep(it.blocks) })) };
    }
    return b;
  });
  const rooted = deep(blocks);
  if (rooted.some((b, i) => b !== blocks[i])) out = rooted;
  // A COPY, and the copy is load-bearing: put() splices into `out`, which by this point
  // may be the very array the loop below is walking. Iterating what is being edited would
  // read a block twice or skip one the moment a question replaced a list of them.
  const src = (out || blocks).slice();

  // Then the section. Everything from an OPEN QUESTIONS heading to the next heading of
  // any level: a question is under a heading, and the heading after it starts something
  // else. The end is found here rather than by whoever cut the snippet out, which is what
  // lets questions.py hand over a generous slice and still get the right answer.
  let inside = false;
  for (let i = 0; i < src.length; i += 1) {
    const b = src[i];
    if (b && b.t === "h") { inside = Q_HEAD.test(b.text); continue; }
    // A PARAGRAPH can open the section too, and this is not a nicety — it is the
    // difference between working on real plans and not. `OPEN QUESTIONS — these change
    // the shape, so answer before building:` is a real line, and it is not a caps heading
    // by this renderer's own rule (it has lowercase in it), so it arrives here as prose.
    // The heading rule is right and this is the other half of it: what OPENS the section
    // is the words, and what CLOSES it is the next heading.
    if (b && b.t === "p" && Q_HEAD.test(b.text)) { inside = true; continue; }
    if (!inside || !b) continue;
    if (b.t === "list") {
      const qs = b.items.map((it) => qItem(it.blocks)).filter(Boolean);
      if (qs.length === b.items.length && qs.length) {
        put(i, qs.map((q) => ({ t: "question", field: field || "", ...q })));
      }
      continue;
    }
    if (b.t === "p") {
      const parts = qSplit(b.text);
      // A paragraph is a question if it is written as one — marked `Q1`, or asking
      // something. A section's own preamble is neither and stays prose.
      const asks = parts.length > 1 || /^Q\s*\d/i.test(b.text) || /\?\s*$/.test(b.text);
      if (asks) {
        put(i, parts.map((ask) => ({ t: "question", field: field || "", ask,
          options: [], rec: null })));
      }
    }
  }
  return out || blocks;
}

/** Every question in one field, flat. Cached on the text because the cross-plan list
    re-reads the same snippets on every 8s poll and a plan is rewritten, not accumulated
    — so this only ever holds a handful of versions of a handful of fields. */
const Q_PARSED = new Map();

function qFrom(text, field) {
  const k = `${field || ""}::${text}`;
  if (Q_PARSED.has(k)) return Q_PARSED.get(k);
  const out = [];
  const walk = (list) => list.forEach((b) => {
    if (!b) return;
    if (b.t === "question") out.push(b);
    else if (b.t === "list") b.items.forEach((it) => walk(it.blocks));
    else if (b.t === "quote") walk(b.blocks);
  });
  walk(qBlocks(planBlocks(text), field));
  if (Q_PARSED.size > 60) Q_PARSED.clear();
  Q_PARSED.set(k, out);
  return out;
}

/* ---- what has been answered ---- */

/** Every answer recorded against the plan on screen, newest first, keyed by the question
    it answers. Two sources and neither is preferred: the `history` read has this plan's
    whole comment record but only while it is leased, and the `questions` read has every
    plan's answers but trimmed. Merging them means an answer shows up under its question
    whichever one landed first — which on a phone, a beat after pressing Send, is the one
    that matters. */
let Q_SAID = null;

function qRecorded() {
  // Held for the life of one paint. Every question on the page asks this the same
  // question, and rebuilding it per card would walk the whole decision record once per
  // question on a document that repaints every eight seconds.
  if (Q_SAID) return Q_SAID;
  const out = new Map();
  const add = (a, by, at) => {
    const k = qFlat(a.question);
    if (!k) return;
    const row = { ...a, by, at };
    const had = out.get(k);
    if (!had) out.set(k, [row]);
    else if (!had.some((x) => x.at === at && x.text === a.text)) had.push(row);
  };
  const h = planHistory();
  if (h.state === "ok") {
    for (const d of (h.entry.decisions || [])) {
      for (const a of (d.answers || [])) add(a, d.by, d.at);
    }
  }
  const p = panel("questions");
  const b = ((p.data || {}).beads || []).find(
    (e) => state.plan && e.rig === state.plan.rig && e.id === state.plan.id);
  for (const a of ((b && b.answers) || [])) add(a, a.by, a.at);
  for (const rows of out.values()) rows.sort((x, y) => String(y.at).localeCompare(String(x.at)));
  Q_SAID = out;
  return out;
}

/** The answers in hand, in the order the plan asks them. An entry with neither a choice
    nor anything typed is not an answer and is not counted — the box being open is not a
    decision. */
function qInHand() {
  return Object.values(qState().hold)
    .filter((a) => a.choice >= 0 || (a.text || "").trim());
}

const qHeld = (key) => qState().hold[key] || null;

/** The entry a press or a keystroke writes into, made on demand. Everything a question
    needs to be RECORDED travels with it — the wording, the options, what was recommended
    — because by the time Send is pressed the plan may have been rewritten under the
    reader, and what the operator answered is what he was shown. */
function qFor(b) {
  const key = qKey(b.field, b.ask);
  const had = qState().hold[key];
  if (had) return had;
  const made = { key, field: b.field || "", label: planLabel(b.field || ""), ask: b.ask,
    options: b.options.slice(), rec: (b.rec && b.rec.raw) || "", choice: -1, text: "" };
  qState().hold[key] = made;
  return made;
}

/** Drop an entry that has nothing in it, so an opened-and-abandoned box does not sit in
    the count as an answer nobody gave. */
function qTidy(key) {
  const a = qState().hold[key];
  if (a && a.choice < 0 && !(a.text || "").trim()) delete qState().hold[key];
}

/* ---- drawing a question ---- */

/* Option letters, so an option can be referred to in words — "I'd take B" is how the
   operator and the agents already talk about these, and a recommendation written as
   `recommend: B` resolves against the same letters. */
const Q_LETTERS = "ABCDEFGHIJKL";
/* One id per textarea on the page, because a `<label for>` needs one and a question has
   no id of its own by design. Reset on every paint of the document: these are only ever
   used within one render and a counter that grew forever would be a leak in a page that
   repaints every eight seconds. */
let Q_SEQ = 0;
const qResetIds = () => { Q_SEQ = 0; Q_SAID = null; };

/** One recorded answer, as it reads under the question afterwards. */
function qSaidNode(a, stale) {
  return pel("div", { class: `q-said${stale ? " is-stale" : ""}` }, [
    pel("p", { class: "q-said-head" }, [
      pel("span", { class: "q-said-who" }, [`${a.by || "unknown"} · ${ago(a.at)}`]),
      a.chosen ? pel("span", { class: "q-said-pick" }, [a.chosen])
        : pel("span", { class: "q-said-pick is-own" }, ["Answered in their own words"]),
    ]),
    stale ? pel("p", { class: "q-why" }, [
      "This answers a question the plan no longer asks, so it is shown with the wording "
        + "it was given. Nothing is moved to a question it might have meant.",
    ]) : null,
    stale ? pel("blockquote", { class: "rv-quote", tabindex: "0", role: "group",
      "aria-label": "The question this answers" }, [a.question]) : null,
    a.text ? pel("p", { class: "q-said-text" }, [a.text]) : null,
    a.clipped ? pel("p", { class: "q-why" },
      ["Longer than the console carries — read the rest in the decisions below."]) : null,
  ]);
}

/** One question, as the card it is read and answered in. */
function planQuestion(b) {
  const key = qKey(b.field, b.ask);
  const held = qHeld(key);
  const said = (qRecorded().get(qFlat(b.ask)) || []);
  Q_SEQ += 1;
  const id = `q-text-${Q_SEQ}`;
  const rec = b.rec;
  const kids = [
    pel("p", { class: "q-kind" }, [
      pel("span", { class: "q-kind-tag" }, ["Open question"]),
      said.length ? pel("span", { class: "q-kind-said" },
        [`Answered ${ago(said[0].at)} by ${said[0].by || "unknown"}`]) : null,
      held ? pel("span", { class: "q-kind-hold" }, ["Answered here — not sent yet"]) : null,
    ]),
    pel("p", { class: "q-ask" }, planInline(b.ask)),
  ];
  if (b.options.length) {
    kids.push(pel("div", { class: "q-opts", role: "group",
      "aria-label": "The options this question offers" },
    b.options.map((opt, i) => pel("button", {
      type: "button",
      class: `q-opt${held && held.choice === i ? " is-on" : ""}${
        rec && rec.i === i ? " is-rec" : ""}`,
      "data-qact": "pick", "data-q": key, "data-qi": String(i),
      "aria-pressed": String(!!held && held.choice === i),
    }, [
      pel("span", { class: "q-opt-mark", "aria-hidden": "true" },
        [Q_LETTERS[i] || String(i + 1)]),
      pel("span", { class: "q-opt-text" }, planInline(opt)),
      rec && rec.i === i ? pel("span", { class: "q-opt-rec" }, ["Recommended"]) : null,
    ]))));
  }
  if (rec && (rec.why || rec.i >= 0)) {
    kids.push(pel("p", { class: "q-rec" }, [
      pel("span", { class: "q-rec-tag" }, ["The agent recommends"]),
      rec.i >= 0 ? pel("strong", {}, [`${Q_LETTERS[rec.i] || rec.i + 1}. `]) : null,
      ...planInline(rec.i >= 0 ? (rec.why || b.options[rec.i] || "") : rec.why),
    ]));
  }
  kids.push(
    pel("label", { class: "field-name", for: id },
      [b.options.length ? "Or answer in your own words" : "Your answer"]),
    pel("p", { class: "field-hint", id: `${id}-hint` },
      [b.options.length
        ? "None of the options is required. A third answer is a perfectly good answer, "
          + "and it travels to the agent with the question and the options above it."
        : "It travels to the agent with the question above it, so it can be a sentence."]),
    // The same condition as the label and the hint above it, for the same reason: with no
    // options offered there is nothing to be "neither" of, and a placeholder that names
    // options the question never had contradicted its own label one line above it
    // (gc-601). Every question the town had written by hand was of that kind.
    pel("textarea", { id, class: "q-text", rows: "3", "data-qact": "typing", "data-q": key,
      "aria-describedby": `${id}-hint`, maxlength: String(Q_TEXT_MAX),
      placeholder: b.options.length
        ? "Neither — what I actually want is…"
        : "Answer in your own words…" }, [held ? held.text : ""]),
  );
  if (held) {
    kids.push(pel("div", { class: "q-acts" }, [
      pel("button", { type: "button", class: "btn small", "data-qact": "drop",
        "data-q": key }, ["Clear this answer"]),
    ]));
  }
  for (const a of said) kids.push(qSaidNode(a, false));
  return pel("div", { class: `q-card${held ? " is-held" : ""}${said.length ? " is-said" : ""}`,
    "data-q": key, role: "group", "aria-label": "Open question" }, kids);
}

/** The recorded answers that no longer match anything the plan asks. Drawn at the end of
    the document like a review's unplaced notes and for the same reason: an answer whose
    question has been rewritten is not noise, it is the record of a decision, and silently
    dropping it would be the console losing exactly what it was built to keep. */
function qStaleNodes() {
  const asked = new Set();
  const p = (state.planData && state.planData.data) || {};
  for (const [k] of PLAN_FIELDS) {
    if (p[k]) for (const q of qFrom(p[k], k)) asked.add(qFlat(q.ask));
  }
  const loose = [];
  for (const [k, rows] of qRecorded()) if (!asked.has(k)) loose.push(...rows);
  if (!loose.length) return null;
  return pel("section", { class: "q-loose" }, [
    pel("h3", { class: "plan-sec-head" },
      [`${loose.length} answer${loose.length === 1 ? "" : "s"} to question${
        loose.length === 1 ? "" : "s"} this plan no longer asks`]),
    ...loose.map((a) => qSaidNode(a, true)),
  ]);
}

/** The values of every answer box, set as PROPERTIES after the document is in the page —
    the same trick the review's draft box uses, and for the same reason: a repaint that
    rebuilt a `<textarea>` from markup would come back with what was typed missing. */
function paintQuestionBoxes() {
  for (const box of $$('#plans-doc [data-qact="typing"]')) {
    const a = qHeld(box.dataset.q);
    box.value = a ? a.text : "";
  }
}

/** Whether somebody is writing in an answer box. The document freezes against the 8s poll
    while they are, exactly as it does for a review note — see renderPlans. */
const qTyping = () => !!(document.activeElement
  && document.activeElement.closest
  && document.activeElement.closest('#plans-doc [data-qact="typing"]'));

/* ---- answering ---- */

/** Every press a question makes. One function for the same reason reviewClick is one:
    they are one feature and the refusals between them have to agree. */
function qClick(act, key, i) {
  if (state.form) return void formInTheWay("plans");
  // A half-written review note is writing too, and both of these are ways to lose it.
  if (rvState().draft) {
    return void rvSays("Keep or cancel the note you are writing first — one at a time.", true);
  }
  if (act === "typing") return;
  if (act === "drop") {
    delete qState().hold[key];
    qSays("Answer cleared. Nothing was sent and nothing was written to the bead.", false);
    // The button that was pressed is gone with the answer it cleared. Focus goes to the
    // question it belonged to rather than to <body>, which would drop a keyboard reader
    // to the top of the whole plan.
    return void restore($(`#plans-doc .q-card[data-q="${cssq(key)}"] .q-text`));
  }
  if (act !== "pick") return;
  const b = qBlockFor(key);
  if (!b) return;
  const a = qFor(b);
  const n = Number(i);
  // Pressing the option already chosen takes the choice back off — a question this
  // console has no answer to must be reachable from one it has, or a stray tap on a phone
  // becomes a decision nobody can undo without clearing the whole card.
  a.choice = a.choice === n ? -1 : n;
  if (a.choice < 0 && !(a.text || "").trim()) delete qState().hold[key];
  else if (qInHand().length > Q_MAX_ANSWERS) {
    delete qState().hold[key];
    return void qSays(`${Q_MAX_ANSWERS} answers is as many as the console sends in one `
      + "pass — send these, then carry on.", true);
  }
  renderPlans();
  // The button that was pressed has been rebuilt underneath the press. Focus goes back to
  // the option itself rather than to <body>, which on a fourteen-kilobyte plan would drop
  // a keyboard reader to the top of the document — and through restore(), because nobody
  // asked to go anywhere and the card has not moved (gc-tf5).
  restore($(`#plans-doc [data-qact="pick"][data-q="${cssq(key)}"][data-qi="${n}"]`));
}

/** The question a key belongs to, found again in the plan as it stands now. It is looked
    up rather than remembered because the plan can be rewritten between two presses, and
    an answer must be recorded against the question that is on screen. */
function qBlockFor(key) {
  const p = (state.planData && state.planData.data) || {};
  for (const [k] of PLAN_FIELDS) {
    if (!p[k]) continue;
    const hit = qFrom(p[k], k).find((q) => qKey(q.field, q.ask) === key);
    if (hit) return hit;
  }
  return null;
}

/** A CSS attribute-selector value, quoted. Question keys are a plan's own words, so they
    contain quotes, brackets and backslashes as a matter of course. */
const cssq = (v) => String(v).replace(/["\\]/g, "\\$&");

/** A line the questions say, in the same place a save, a refusal and a review speak from
    — one place on this tab answers a press. */
function qSays(msg, bad) {
  state.planNote = msg;
  state.planBad = !!bad;
  state.planAt = "";
  $("#plans-live").textContent = msg;
  renderPlans();
}

/** Everything in hand, thrown away. Counted on the button that does it, so pressing it is
    a decision made with the number in front of you. */
function qClear() {
  const n = qInHand().length;
  qState().hold = {};
  qSays(`${n} answer${n === 1 ? "" : "s"} discarded. Nothing was sent and nothing was `
    + "written to the bead.", false);
}

/** The answers as they travel to the agent. Not answers.py's record format — that one is
    the server's, is permanent, and is read back by history.py; this is a message a person
    is about to read in a textarea and may edit before it goes. Both carry the question and
    the options for the same reason: an answer without them is a word with no context. */
function qMessageLines(rows) {
  const out = [];
  rows.forEach((a, i) => {
    out.push(`[${i + 1}] ${a.label || "The plan"}`);
    out.push(...a.ask.split("\n").map((l) => `? ${l}`));
    a.options.forEach((o, n) => out.push(`${a.choice === n ? "[x]" : "[ ]"} ${o}`));
    if (a.rec) out.push(`~ Recommended: ${a.rec}`);
    if (a.text) out.push(a.text);
    out.push("");
  });
  return out;
}

/* ---- one list of everything waiting on him ----

   The other half of the bead, and the half he will use most: "he is often on a phone with
   five minutes; a list of decisions he can clear in that time is worth more than any other
   view here." So it is the FIRST thing on this tab — above the index, which on a phone
   means above everything — and it costs nothing to open, because the scan behind it rides
   the `questions` read rather than happening when somebody looks.

   It is chrome and not the document, so it is `esc()`ed innerHTML like the index under it
   and unlike the cards above (the seam gc-cmk drew). A question's text is one line in a
   row here, exactly like a bead's title in the row beside it; a question's OPTIONS are not
   drawn at all, because choosing is done where the plan is, with the plan around it. */

/** Every unanswered question in town, newest plan first. Deduped on (plan, question): a
    fence inside an OPEN QUESTIONS section is carried by both of that read's cuts, and the
    same question twice in a list of what is waiting would be one decision that looks like
    two. */
/* A question with options and a recommendation is one tap and can be cleared from a
   phone. A prose question needs a keyboard and several minutes. Interleaving them makes
   the whole queue read as expensive, so the cheap ones never get cleared — which is the
   opposite of what the plans themselves argue for ("decisions cleared per minute").
   qCheap splits the list; qRank orders within each half. */
const qCheap = (r) => r.options > 0 && r.rec;

/* Rank by consequence, not recency. The list was "newest first", so a question on a
   parked plan reached the top by being new while a question blocking a working agent
   sat below it (hq-91tx.6). Lower sorts first. */
function qWeight(r) {
  const active = r.status === "in_progress" || r.status === "hooked";
  const pri = typeof r.priority === "number" ? r.priority : 3;
  // Blocking a live agent outranks everything: something is stopped until it is answered.
  return (active ? 0 : 10) + pri;
}

function qRank(a, b) {
  // Cheap first, so a sofa-and-phone pass can clear real decisions.
  if (qCheap(a) !== qCheap(b)) return qCheap(a) ? -1 : 1;
  const d = qWeight(a) - qWeight(b);
  if (d) return d;
  // Same weight: keep one plan's questions together rather than interleaved, so the
  // unit of attention is the plan.
  return (a.id || "").localeCompare(b.id || "");
}

function qWaiting() {
  const p = panel("questions");
  const d = p.data || {};
  const rows = [];
  const seen = new Set();
  let unchecked = 0;
  for (const b of (d.beads || [])) {
    const answered = new Set((b.answers || []).map((a) => qFlat(a.question)));
    if (!b.asked) unchecked += 1;
    for (const s of (b.sources || [])) {
      for (const q of qFrom(s.src, s.field)) {
        const flat = qFlat(q.ask);
        const k = `${b.rig}/${b.id}${flat}`;
        if (!flat || seen.has(k) || answered.has(flat)) continue;
        seen.add(k);
        rows.push({ rig: b.rig, id: b.id, title: b.title, status: b.status,
          assignee: b.assignee, ask: q.ask, options: q.options.length,
          rec: !!(q.rec && q.rec.i >= 0), key: qKey(q.field, q.ask),
          priority: b.priority });
      }
    }
  }
  rows.sort(qRank);
  return { rows, unchecked, skipped: d.skipped || 0, waiting: !!d.waiting,
    loading: p.loading, error: p.error };
}

/** How many questions THIS plan still asks that nobody has answered — counting the pass
    about to be sent as answered, because it is about to be.

    It is read off the same cross-plan list the index draws from rather than off the
    document, so it is the same arithmetic the operator can see above the plan and cannot
    disagree with it. It travels in the response dispatch (gc-v9x) for one reason: an
    agent asked to revise a plan around four decisions the owner has not made must not
    read the silence as agreement — which is exactly how zombie-prototype-zj3 got built.
    Zero is an honest answer here; so is zero because the read has not landed, which is
    why respond.py words it as a count of what the console knows about. */
function qStillOpen(rig, ident, answering) {
  const now = new Set((answering || []).map((a) => qFlat(a.ask)));
  return qWaiting().rows.filter(
    (r) => r.rig === rig && r.id === ident && !now.has(qFlat(r.ask))).length;
}

/* How many rows the list draws before it says how many more there are. A list of
   decisions is only useful if it can be cleared, and a hundred of them is a backlog
   rather than five minutes on a sofa. */
/* Said in the header because the split is the point: a queue of 8 that contains 3
   one-tap decisions is a very different afternoon from 8 essays. */
const qCheapCount = (rows) => rows.filter(qCheap).length;

const Q_WAIT_ROWS = 24;

function qWaitingHtml() {
  const w = qWaiting();
  if (w.loading && !w.rows.length) return "";
  // Nothing waiting is worth no section at all rather than an empty box on every plan the
  // operator opens. An ERROR is not nothing and always gets one — "no questions" and "the
  // read failed" must never look the same.
  if (!w.rows.length && !w.error) return "";
  const shown = w.rows.slice(0, Q_WAIT_ROWS);
  const more = w.rows.length - shown.length;
  const caveats = [
    more ? `${more} more not drawn` : "",
    w.unchecked ? `${w.unchecked} plan${w.unchecked === 1 ? " was" : "s were"} not checked `
      + "for answers this pass" : "",
    w.skipped ? `${w.skipped} older plan${w.skipped === 1 ? "" : "s"} not scanned` : "",
  ].filter(Boolean);
  return `<section class="q-waiting">
    <h2 class="section-head">Waiting on you <span class="muted">${esc(w.rows.length)}</span></h2>
    <p class="plans-index-note muted">Open questions across every plan this town has not
      closed. ${esc(qCheapCount(w.rows))} can be answered in one tap; the rest need
      writing. Ordered by what they hold up, not by when they were asked. Answering one is
      done on its plan, with the plan around it.</p>
    ${w.error ? `<div class="error-note">${esc(w.error)}</div>` : ""}
    ${shown.map((r) => `
      <!-- Deliberately NOT data-rig/data-plan, which are the index row's own attributes:
           these rows sit in the same element and a shared spelling would make one a row
           of the other list to every selector and every focus restore on this tab. -->
      <button type="button" class="row q-wait-row" data-qjump="${esc(r.key)}"
              data-qrig="${esc(r.rig)}" data-qid="${esc(r.id)}">
        <span class="row-main">
          <span class="title wrap">${esc(r.ask)}</span>
          <span class="sub">
            <span class="mono">${esc(r.id)}</span>
            <span>${esc(r.rig)}</span>
            <span class="q-wait-title">${esc(r.title)}</span>
          </span>
        </span>
        <span class="row-side">
          ${r.options ? `<span class="badge">${esc(r.options)} option${
  r.options === 1 ? "" : "s"}</span>` : '<span class="badge">open text</span>'}
          ${r.rec ? '<span class="badge ok">recommended</span>' : ""}
        </span>
      </button>`).join("")}
    ${caveats.length ? `<p class="plans-index-hid">${esc(`${caveats.join(" · ")}.`)}</p>` : ""}
  </section>`;
}

/** Open the plan a question is on and go to the question. This is one of the few places on
    this tab that MOVES the reader, and it is the shape gc-tf5 allows: somebody pressed a
    row asking to be taken somewhere, so it scrolls and it takes focus. Everything that
    puts something BACK goes through restore() and moves nothing. */
function qJumpTo(rig, id, key) {
  qState().jump = key;
  if (state.plan && state.plan.rig === rig && state.plan.id === id) {
    renderPlans();
    return void qGo();
  }
  selectPlan(rig, id);
}

/** Land on the question, once the plan carrying it is drawn. Called at the end of every
    paint of the document, because the prose arrives one fetch after the row was pressed.
    A question that is not there — the plan was rewritten between the read and the press —
    says so and clears the request, rather than waiting for a card that is never coming. */
function qGo() {
  const key = qState().jump;
  if (!key) return;
  const d = state.planData;
  if (!d || d.loading) return;
  const card = $(`#plans-doc .q-card[data-q="${cssq(key)}"]`);
  qState().jump = "";
  if (!card) {
    return void qSays("That question is not in this plan any more — it was rewritten "
      + "after the list was read. The plan itself is open above.", true);
  }
  card.scrollIntoView({ block: "center" });
  ($(".q-opt", card) || $(".q-text", card))?.focus();
}

/* ---- how the plan changed, and what was decided (gc-tmj) ----

   THE PROBLEM THIS SOLVES IS NOT "SHOW A CHANGELOG". Everything above this point draws
   a plan as it stands now, which is all the `backlog` read carries. So a principle
   proposed on Tuesday and withdrawn on Wednesday appears nowhere at all — and six weeks
   later the question is never "what does the plan say", it is "did we already consider
   that, and why did we say no". An agent with no memory of a rejection re-proposes it,
   which happened on a real bead the day this was written.

   TWO LISTS, NOT ONE, because they are two different questions with two different
   sources and the more valuable one is NOT the diff. Decisions come first for that
   reason: a retraction is the thing somebody needs to find, and a version list cannot
   show it — on the bead gc-tmj cites, the design field never changed at all and both
   the proposal and the withdrawal are comments. See history.py for why comments are
   where a decision lives.

   ESCAPING: this is CHROME, not the document, so it is `esc()`ed `innerHTML` like the
   eight other expandable lists on the page and unlike the markdown renderer above it. The
   seam gc-cmk drew is the right one and this is on the other side of it: a diff line has
   five fixed shapes and a comment body goes through the shared `prose()`, where a plan is
   a several-hundred-line parser whose every future branch would have had to get escaping
   right. Every interpolation below goes through `esc()`; a marker never reaches the page
   as anything but one of two element names this file chose.

   THE CLASSIFICATION IS A GUESS AND SAYS SO. A comment is prose; "this one is a
   decision" is the console reading words. So every labelled row shows the words it was
   labelled on, the pairing of a retraction to what it withdraws names the RULE it used
   rather than asserting the fact, and nothing is hidden on the strength of either — a
   comment the classifier made nothing of is still in the list. Same posture as
   workLane(): the console may say what it thinks, and may never stop showing what the
   store holds. */

/* Every field a version can move, in reading order — the prose a plan is written in
   first, then the short values that say who has it and where it got to. Labels come
   from PLAN_FIELDS wherever the two overlap, so the diff and the document above it can
   never call the same field two things. */
const HIST_FIELDS = ["design", "acceptance", "desc", "notes", "reason",
  "title", "status", "priority", "type", "assignee"];
const HIST_LABELS = { title: "Title", status: "Status", priority: "Priority",
  type: "Type", assignee: "Assignee" };
const histLabel = (k) => HIST_LABELS[k] || planLabel(k);
/* What a decision row is, in the reader's words rather than the classifier's. The
   `hint` is what the chip means, said once above the list. */
const DEC_KINDS = {
  retracted: { label: "Retraction", cls: "bad", reads: "reads as a retraction" },
  decision: { label: "Decision", cls: "warn", reads: "reads as a decision" },
  approval: { label: "Approved here", cls: "ok",
    reads: "is this console's own approval record" },
  "approval-failed": { label: "Approval, nothing ran", cls: "bad",
    reads: "is this console's record of an approval that never ran" },
  // The one kind here that is not a guess: review.py's own parser got notes out of it
  // (gc-ljj), so "reads as" would be the wrong word — it IS one, and it is drawn from
  // the notes rather than from the body, which is where they were carried instead.
  review: { label: "Review", cls: "warn", reads: "" },
  // Nor is this one (gc-cgp): answers.py's parser got answers out of it. It is the kind
  // with the strongest claim to being in this list at all — an answer to a question the
  // plan asked IS the decision the plan was waiting for, which is why it is recorded as a
  // comment rather than anywhere else.
  answer: { label: "Answered", cls: "ok", reads: "" },
  // Nor is this one, and it is the loudest decision a plan gets (gc-43d): every other
  // row in this list argues about what a plan should say, and this one ends it. It is
  // the console's own record, like the two approvals above, so "reads as" is again the
  // wrong word — the classifier recognised close.py's marker, it did not infer anything.
  closure: { label: "Closed here", cls: "ok",
    reads: "is this console's own record of the closure" },
  "closure-failed": { label: "Closure, nothing happened", cls: "bad",
    reads: "is this console's record of a closure that was never applied" },
  // Nor is this one (gc-v9x): it is the console's own record of who it sent to answer a
  // review, and why that role. It sits in this list because it is the answer to "what
  // happened to my comments" — the row directly under the review that caused it — and
  // because gc-v9x's first acceptance criterion is that the plan says a response was
  // dispatched, rather than the operator having to trust that one was.
  response: { label: "Response dispatched", cls: "ok",
    reads: "is this console's own record of who was sent to answer a review" },
  "response-failed": { label: "Response, nobody woken", cls: "bad",
    reads: "is this console's record of a response nobody was woken for" },
  // Not a guess either, and not this console's writing: gt's own back-link from a bead
  // to the merge request its work went out as (gc-ovv). It was already in this list,
  // labelled Note, which is what an exact fact should never be labelled — and it is the
  // only durable evidence a bead ever reached review, since the merge request itself is
  // a wisp and gets compacted away.
  mr: { label: "Submitted to merge", cls: "ok", reads: "" },
  note: { label: "Note", cls: "", reads: "" },
};
const decKind = (k) => DEC_KINDS[k] || { label: k, cls: "" };
const histSorted = (keys) => HIST_FIELDS.filter((k) => keys.includes(k))
  .concat(keys.filter((k) => !HIST_FIELDS.includes(k)));

/** The open plan's history, out of whichever source has it. The snapshot is the steady
    one — its own poll renews the lease — and the separate fetch below covers the first
    few seconds of a lease that did not exist when the last snapshot was taken. */
function planHistory() {
  const k = planRef();
  if (!k) return { state: "none" };
  const p = panel("history");
  const own = state.planHist && state.planHist.key === k ? state.planHist.panel : null;
  const entry = ((p.data || {}).plans || {})[k]
    || ((own && own.data ? own.data.plans : null) || {})[k];
  if (entry) return { state: "ok", entry };
  if (p.error) return { state: "error", error: p.error };
  // No entry is not an error and not an empty history: it is a lease the scheduler has
  // not answered yet. Everything else on this page distinguishes those three and so
  // does this.
  return { state: "waiting" };
}

/** A count of what is under the fold, for the line in the plan's header. Deliberately
    small: it is a signpost, not a summary of the history.

    It also returns the revision count, which is NOT in its sentence — the strip's loop
    cell draws that (gc-d76). One computation, two places it can be shown, and never two
    numbers that could disagree. `revs` is null rather than 0 when the history is not in
    hand: a plan still being read has not been revised zero times. */
function histSummary(h) {
  if (h.state === "error") {
    return { text: `The console could not read this plan's history: ${h.error}`, bad: true, revs: null };
  }
  if (h.state !== "ok") return { text: "Reading this plan's history…", revs: null };
  const e = h.entry;
  if (e.error && !e.versions.length) {
    return { text: `Its history could not be read: ${e.error}`, bad: true, revs: null };
  }
  const revs = e.versions.filter((v) => !v.first).length;
  const withdrawn = e.decisions.filter((d) => d.withdrawnBy).length;
  const text = e.decisions.length
    ? `${e.decisions.length} thing${e.decisions.length === 1 ? "" : "s"} recorded against it`
      + `${withdrawn ? `, ${withdrawn} of them later withdrawn` : ""}.`
    : "Nothing has been recorded against this plan.";
  return { text, revs };
}

/** The signpost that sits inside the journey strip. A button rather than an anchor: it
    moves focus as well as the page, so a keyboard reader arrives IN the history rather
    than somewhere above it with the scroll position changed under them.

    It no longer says the revision count. That number is the Research ⇄ Plan loop's own
    counter and since gc-d76 it is drawn ON that cell, where it means something — under
    the bar it was a number with no phase beside it. It is still computed in exactly one
    place (histSummary above), because "revised 4 times" written twice on one page is two
    numbers that can disagree. */
function histLine() {
  const s = histSummary(planHistory());
  return `<p class="plan-hist-line${s.bad ? " is-bad" : ""}">
    <span>${esc(s.text)}</span>
    <button type="button" class="btn small" data-hist-jump="1">Read the history</button>
  </p>`;
}

/* ---- one bead's whole journey (gc-ovv) ----

   THE BAR THAT WAS NEARLY BUILT WAS THE WRONG BAR. The obvious progress bar in this
   town is over a formula's steps — load-context, branch-setup, implement, commit,
   self-review, submit — and the operator said no to it in one sentence: "those steps
   you listed look like nothing to do with planning or research. just want to follow one
   bead during its journey easily through the process". He is right. Those steps are
   mol-polecat-work's, they are the IMPLEMENTATION phase only, and a bar over them reads
   0% for a bead that has been planned, argued over and decided, then jumps to 100% the
   moment it merges. The formula's steps are a fine sub-detail INSIDE the working phase;
   they are not the journey. (Note also that mol-polecat-work-verified has never run
   once, so a bar keyed to one formula's step list would be showing the wrong steps
   today and nobody would notice.)

   NOTHING IS HAND-MAINTAINED. There is no phase field and this file does not propose
   one: every phase below is reconstructed from a trace something else already writes,
   because a derived view cannot drift from reality and a hand-kept status field always
   eventually does — which is the pattern this town spent two days removing from the
   game. The price of that is that some phases cannot be known, and this strip says so
   in words rather than drawing a confident guess.

   WHAT EACH PHASE IS READ FROM, and every one of them is somebody else's write:

     filed       created_at. The one phase that is always true.
     plan        ONE cell with two traces in it (gc-d76), and the `why` names both.
                 The plan half: a design or acceptance criteria exists (the `backlog`
                 read's own definition of a plan), dated from the version that first
                 wrote one. The research half: SEE BELOW — it is the half with no trace
                 of its own, and it is never "done".
     decided     a comment the history read classified as a decision, a retraction, a
                 review or this console's own approval — gc-tmj's classifier, reused
                 rather than re-derived.
     working     hooked or in_progress, or an assignee, whichever came first in the
                 version history.
     in review   gt writes "MR created: <wisp>" on the bead when work is submitted, and
                 that comment is permanent where the merge request itself is compacted
                 away. history.py recognises it; this reads the result.
     merged      the hard one — see the paragraph after next.

   RESEARCHED CAN ONLY EVER BE HALF-KNOWN, and saying which half is the honest answer.
   mol-idea-to-plan's research step instructs in as many words: "Write the findings into
   the plan beside the decision they inform, not in a separate document nobody opens."
   So a finished research pass is indistinguishable from any other paragraph an agent
   wrote — there is nothing to read. What IS visible is that research was ASKED for,
   which is exactly the formula's own two triggers: a `research` label on the bead, or
   RESEARCH: / "needs research" written into the plan. So the phase is drawn as skipped
   when nobody asked (which is the common case, and is a real answer rather than a gap),
   and as not-known when somebody did. It is never drawn as done. gc-ovv asked for that
   determination and for a proposal if it came back empty; the proposal is filed as its
   own bead, because what the research step should write is a change to that formula and
   not to this console.

   MERGED IS NOT ON THE BEAD AT ALL, which is the trap this strip exists to avoid
   walking into. `gt done` CLOSES the source bead at the moment work is submitted, not
   when it lands — measured on gc-8v0: closed_at 00:03, the refinery still holding it at
   00:26. So closed_at means "the worker finished", and a bar that read it as "merged"
   would tell an operator their work had landed while it sat in a queue. The queue is
   the only thing that knows, so the `mq` read asks it, and the three answers stay apart:
   a merge request still in the queue is IN REVIEW, a closed bead whose merge request has
   left it is MERGED, and a queue that could not be read is NOT KNOWN — never merged by
   default. A bead closed with no merge request at all never went through the queue, and
   the strip says that instead of inventing a merge for it.

   AND A PHASE THAT NEVER HAPPENED IS NOT A PHASE THAT IS PENDING. That distinction is
   most of what makes this readable: a bug found in a playtest goes filed -> working ->
   merged and must not look 60% stalled forever. So the phases are placed against the
   FRONTIER — the furthest one reached — and anything behind it with no trace reads
   "skipped" (it did not happen here) while anything ahead of it reads "not yet". */

/* ---- the two axes, which is the whole of gc-d76 ----

   AXIS 1 — WHERE IS IT?        this strip. The SAME words for every bead.
   AXIS 2 — WHAT KIND OF WORK?  the bead's kind. A badge in the header (beadKind).

   They are independent, and confusing them is what put "Building · now" on gc-lpb —
   a bead whose first line reads "THIS BEAD PRODUCES A DOCUMENT. NOTHING BUILT. If a
   pull request comes out of this bead, it is wrong." While an agent researched it, the
   strip watched that activity and named it as its opposite.

   "Building" was the error and it was an error of ENCODING BOTH AXES IN ONE WORD: that
   an agent is on it (axis 1, this strip's business, correct) and that the work is code
   (axis 2, and wrong here). Take the axis-2 half away and the word cannot be wrong
   again — so the phase is "Working", one word, for a feature, a bug, a chore, a
   decision and a research task alike, which is exactly what the trace under it means
   (hooked, or in_progress, or an assignee).

   REJECTED — per-kind phase words ("Writing" for a document, "Building" for code).
   They need a rule that classifies each bead and that rule can itself be wrong;
   "Building" on a research bead is annoying, but a misclassifier produces wrong words
   silently and forever. A fixed error traded for a variable one is a bad trade.

   REJECTED — per-kind phase SETS (a research bead skipping In review and Merged). A
   document bead's deliverable is still a commit, a branch, a merge request and a merge.
   The journey really is the same for every kind; only the word was lying.

   The phases, in the order work moves in, and the STAGE each belongs to.

   SIX cells, not seven, because research and plan are ONE. Joel: "i already thought
   research should be before planned since those are kind of a loop that can be back and
   forth." Research comes first — you research, then you plan — and then the two loop:
   plan, find a gap, research, revise, research again. A row of boxes can draw a
   sequence and cannot draw a loop, so the loop goes INSIDE one cell and the ⇄ is the
   whole of it. The revision count sits on that cell for the same reason: it is the
   loop's own counter, and under the bar it was a number with no phase beside it.

   `key` is what the code joins on and `label` is what is drawn. `said` is a second
   spelling of exactly one label, and it exists because ⇄ is a picture: a screen reader
   may voice it as "left right arrow" or as nothing at all, so the loop cell is heard as
   words — and jrnSaid's sentence uses those same words rather than inventing a third. */
const JOURNEY = [
  { key: "filed", label: "Filed", stage: "settling" },
  { key: "plan", label: "Research ⇄ Plan", said: "Research and plan", stage: "settling" },
  { key: "decided", label: "Decided", stage: "settling" },
  { key: "working", label: "Working", stage: "doing" },
  { key: "review", label: "In review", stage: "doing" },
  { key: "merged", label: "Merged", stage: "doing" },
];
/* The two stages. The one question an operator actually asks of this strip is "is this
   still being figured out, or is it being done?", and a labelled grouping answers it
   before a single phase word is read — which is gc-d76's third acceptance criterion.
   Every phase belongs to exactly one, and the split is where the deciding stops. */
const JRN_STAGES = [
  { key: "settling", head: "Settling what to do" },
  { key: "doing", head: "Doing it" },
];
/* The five states a phase can be in, and the word for each. The word is not decoration:
   the glyph is aria-hidden and the colour is a class, so this is the only telling of a
   phase's state that a screen reader or a reader who cannot see colour actually gets. */
const JRN_STATES = {
  done: { word: "done", glyph: "✓" },
  now: { word: "now", glyph: "●" },
  skipped: { word: "skipped", glyph: "–" },
  pending: { word: "not yet", glyph: "○" },
  unknown: { word: "not known", glyph: "?" },
};
/* A comment that records a CHOICE ABOUT THE PLAN. gc-tmj's classifier has already sorted
   every comment; this is the subset that means somebody decided something, and the line
   it draws is worth stating because that list keeps growing:

     in    a decision, a retraction, a review, an answer to a question the plan asked
           (gc-cgp's own argument is that an answer IS the decision the plan was waiting
           for), an approval, and a closure (gc-43d — the loudest decision a plan gets).
     out   a response dispatch (gc-v9x) and gt's merge-request back-link. Those record
           that something was STARTED or SUBMITTED, not what was chosen, and the phases
           further along the bar are where they belong.

   The two "-failed" kinds are in for the same reason: the decision was made, and that
   the console then failed to act on it is a later phase's problem, not this one's. A
   kind this set has never heard of falls through as not-a-decision, which is the safe
   direction — it under-claims rather than inventing a decision nobody made. */
const JRN_DECIDING = new Set(["decision", "retracted", "review", "answer", "approval",
  "approval-failed", "closure", "closure-failed"]);
/* A bead somebody has picked up. `hooked` leads for the reason flight.py's list does:
   `gt sling` writes hooked and nothing on that path ever writes in_progress. */
const JRN_WORKING = new Set(["hooked", "in_progress"]);
/* The second of mol-idea-to-plan's two triggers for research, read out of the plan
   itself. The first is the `research` label. */
const JRN_RESEARCH = /(^|[^a-z])RESEARCH:|needs? research/i;

/** The open plan's merge queue, or why there is none to read. Five answers, and the
    difference between the last three is the whole reason this is a function: an empty
    queue promotes a closed bead to merged, and the other two must never. */
function jrnQueue(rig) {
  const p = panel("mq");
  if (p.data == null && p.loading) return { state: "waiting" };
  const rigs = (p.data || {}).rigs;
  if (!rigs) return { state: "error", error: p.error || "the merge queue has not been read" };
  const r = rigs[rig];
  // The town's own beads repo is not a rig and has no merge queue at all, so a plan in
  // it gets "there is no queue to read" rather than "the queue is empty".
  if (!r) return { state: "none" };
  if (r.error) return { state: "error", error: r.error };
  return { state: "ok", mrs: r.mrs || {} };
}

/** The oldest version that satisfies `hit`. Versions arrive newest first, so "when did
    this first happen" is a walk backwards through the list — and the answer is only as
    old as the reading: a truncated history (history.py MAX_COMMITS) can have had the
    event fall off the end, which is why every caller treats a miss as "no date" rather
    than as "it never happened". */
function jrnFirst(vers, hit) {
  for (let i = vers.length - 1; i >= 0; i -= 1) if (hit(vers[i])) return vers[i];
  return null;
}

/** Whether a version is the one that first wrote a plan. Only `new` counts — a diff
    that reworded a design says the design was already there, one revision earlier at
    least, and dating the plan from a rewrite of it would be a worse answer than none. */
const jrnWrote = (v) => (v.first
  ? (v.written || []).some((k) => k === "design" || k === "acceptance")
  : ["design", "acceptance"].some((k) => ((v.diffs || {})[k] || {}).kind === "new"));

/** Whether a version shows the bead in somebody's hands. BOTH sides of a value diff
    count, and that is not a detail: the version that closes a bead reads
    `status: in_progress -> closed`, so a check that only looked at `now` would decide
    that a bead which was worked and finished had never been worked at all. It happened
    on the first fixture this was pointed at. */
const jrnPicked = (v) => (v.first
  ? JRN_WORKING.has(String((v.values || {}).status || "")) || !!(v.values || {}).assignee
  : ["was", "now"].some((side) => JRN_WORKING.has(String(((v.diffs || {}).status || {})[side] || ""))
    || !!((v.diffs || {}).assignee || {})[side]));

/** Why the last phase says what it says. It is its own function because it is the one
    phase with six answers and the one it is easiest to get quietly wrong: five of these
    six are "no" or "not known", and the console arrives at "merged" only when a queue
    it could actually read has stopped holding the merge request. */
function jrnMergedWhy(b, f) {
  if (!f.closed) return "This bead is not closed.";
  if (!f.decOk && !f.reviewed) {
    return "Closed — but the comments on it could not be read, and the record that its "
      + "work went out as a merge request is a comment. Whether anything merged is not "
      + "known.";
  }
  if (!f.reviewed) {
    return "Closed without ever going through a merge queue"
      + (b.close_reason ? ` — “${b.close_reason}”.` : ".")
      + " Plenty of beads end this way and it is not a fault; there is simply nothing "
      + "here that merged.";
  }
  if (f.open) {
    return "Closed, but its merge request is still in the queue. gt done closes a bead "
      + "when the work is SUBMITTED, so closed does not mean merged.";
  }
  if (f.queueSaid) {
    return `Closed ${when(b.closed_at)}, and ${b.rig}'s merge queue no longer holds its `
      + "merge request.";
  }
  const why = f.q.state === "none" ? "is not one this console reads"
    : f.q.state === "waiting" ? "has not been read yet"
      : `could not be read: ${f.q.error}`;
  return `Closed — but ${b.rig}'s merge queue ${why}, so whether it merged is not known.`;
}

/** Every phase of the open plan's journey, as
    [{key, label, state, at, why}] — `why` being the trace it was read from, in a
    sentence, because a derived phase nobody can check is a phase nobody should believe.

    It answers for a plan with NO history read at all (the seconds after picking one, and
    every plan in a town whose lease has not landed), for one whose comments failed and
    whose versions did not, and for a rig with no merge queue. Those are three different
    kinds of ignorance and the strip draws all three as "not known" rather than as an
    absence of the thing itself. */
function planJourney(b) {
  const h = planHistory();
  const e = h.state === "ok" ? h.entry : null;
  const vers = (e && e.versions) || [];
  // The versions half and the comments half fail separately — see history._plan() — so
  // "can I trust an absence here" has to be asked of each of them on its own.
  const versOk = !!e && !e.error;
  const decOk = !!e && !e.decisionsError;
  const said = (e && e.decisions) || [];
  const prose = (state.planData && state.planData.key === planKey()
    && state.planData.data) || null;
  const closed = isClosed(b);
  const q = jrnQueue(b.rig);

  // -- the plan half of the loop cell
  const wrote = jrnFirst(vers, jrnWrote);
  const planned = !!b.plan || !!(prose && (prose.design || prose.acceptance));

  // -- the research half. Never "done": see the header.
  const labelled = (b.labels || []).some((l) => String(l).toLowerCase() === "research");
  const inPlan = !!prose && JRN_RESEARCH.test(["design", "acceptance", "desc", "notes"]
    .map((k) => prose[k] || "").join("\n"));
  const asked = labelled || inPlan;
  // The loop's counter, and the ONE place the number is spelled — histSummary computes
  // it for the signpost's sentence too. Null rather than 0 while the history is being
  // read: a plan whose history is not in hand has not been revised zero times, and the
  // cell says nothing rather than saying nothing happened.
  const revs = histSummary(h).revs;

  // -- decided
  const decided = said.filter((d) => JRN_DECIDING.has(d.kind));
  // Oldest last, like every list here: the first decision is the end of the array.
  const firstDec = decided.length ? decided[decided.length - 1] : null;

  // -- working
  const picked = jrnFirst(vers, jrnPicked);
  const working = JRN_WORKING.has(beadStatus(b)) || !!b.assignee || !!picked;

  // -- in review, and merged
  const mrs = said.filter((d) => d.kind === "mr");
  const firstMr = mrs.length ? mrs[mrs.length - 1] : null;
  const open = q.state === "ok" ? (q.mrs[b.id] || null) : null;
  const reviewed = !!firstMr || !!open;
  // The queue's answer is only usable when it actually answered. Anything else — a
  // rig with no queue, a rig whose refinery is down, a panel that has not landed —
  // leaves "has it merged" unknown rather than true.
  const queueSaid = q.state === "ok";
  const merged = closed && reviewed && queueSaid && !open;

  const phases = {
    filed: { on: true, at: b.created_at,
      why: "Every bead is filed. This one was created "
        + `${when(b.created_at) || "at an unrecorded time"}.` },
    // ONE cell holding two traces that loop (gc-d76). Its state is the FURTHEST of its
    // two halves, and since research is never "done" that is the plan whenever a plan
    // is written. Both traces are named in the `why`, which is what keeps the research
    // half's honesty on the page: the cell can read "done" while the sentence under the
    // bar still says nobody records whether research happened.
    plan: {
      on: planned,
      // Research asked for and no plan written yet is the one state this cell cannot
      // answer: there is nothing written down, and the thing that would have written it
      // leaves no trace of its own. A plan in hand settles the cell either way.
      known: planned || !asked,
      at: wrote ? wrote.at : "",
      // The loop's counter, on the loop's own cell. Nothing at all while the history is
      // being read, rather than a zero that would read as "never revised".
      note: revs == null ? ""
        : revs ? `revised ${revs} time${revs === 1 ? "" : "s"}` : "not revised",
      why: [
        planned
          ? ("The plan: a design or acceptance criteria is written on this bead, which "
            + "is what this console means by a plan." + (wrote ? "" : versOk
              ? " The version that first wrote one is further back than the history read "
                + "goes, so the date is not in hand."
              : " When it was written is not known — the version history could not be read."))
          : "The plan: nothing is written in the design or the acceptance criteria.",
        asked
          ? ("Research: it was asked for — " + (labelled
            ? "this bead carries the “research” label."
            : "the plan asks for it in writing.")
            + " Whether it happened is NOT recorded anywhere: the step that runs it is "
            + "told to write its findings into the plan beside the decision they inform, "
            + "so a finished research pass reads as ordinary prose. The console will not "
            + "guess either way.")
          : "Research: nobody asked for any on this one — no “research” label, and "
            + "nothing in the plan asks for it. It is opt-in by design, so this is an "
            + "answer rather than a gap.",
      ],
    },
    decided: {
      on: !!firstDec,
      known: decOk,
      at: firstDec ? firstDec.at : "",
      why: !decOk
        ? "The comments on this bead could not be read, so whether anything was decided "
          + "is not known."
        : firstDec
          // Raw text, like every other `why` here: they are escaped once, at the point
          // they are drawn (jrnWhyRow), and escaping here would double it.
          ? `${decided.length} comment${decided.length === 1 ? "" : "s"} on this bead `
            + `read as a decision. The first was ${firstDec.by || "somebody"}'s: `
            + `“${firstDec.head}”`
          : "No comment on this bead records a choice — no decision, retraction, review, "
            + "answer, approval or closure. Reading comments for that is a guess — see "
            + "the decision record below the plan for what it read.",
    },
    working: {
      on: working,
      // A CLOSED bead is the only one that needs its history to answer this. An open
      // bead nobody has picked up says so on its own face — status and assignee are
      // this minute's fact and they are enough. A closed one has already passed through
      // whatever happened to it, so "not yet" would be a lie and only the version
      // history can say; without one, the console says it does not know.
      known: working || versOk || !closed,
      at: picked ? picked.at : "",
      // The status named here is the bead's CURRENT one, not the one it had at the
      // version that proves it was picked up — those are different facts and the
      // sentence says which is which. It names no KIND of work, which is the whole of
      // change 3: what kind this is lives on the badge in the header.
      why: working
        ? ((picked ? "Picked up at the version dated above. It now reads"
          : "The bead says so now:")
          + ` status ${beadStatus(b)}`
          + (b.assignee ? `, held by ${b.assignee}.` : ", with no assignee on it."))
        : closed && !versOk
          ? "This bead is closed and its version history is not in hand, so whether "
            + "anybody was ever assigned to it is not known."
          : "Nobody has picked this up: it is not hooked, not in progress, and has no "
            + "assignee.",
    },
    review: {
      on: reviewed,
      // The evidence for this phase is a COMMENT, so a comments read that failed — or
      // has not landed — leaves it unknown rather than false. Saying "nothing was ever
      // submitted" on the strength of a list nobody could read is the one mistake that
      // would make the phase after this one lie as well.
      known: reviewed || decOk,
      at: firstMr ? firstMr.at : (open ? open.at : ""),
      why: reviewed
        ? ((firstMr
          ? `Its work went out as merge request ${firstMr.mr || "(unnamed)"} — gt writes `
            + "that on the bead when it submits, and the comment outlives the merge "
            + "request itself."
          : "The merge queue is holding a merge request for this bead.")
          + (open
            ? ` It is still in ${b.rig}'s queue${open.branch ? `, on ${open.branch}` : ""}.`
            : queueSaid ? " It is no longer in the queue." : ""))
        : decOk
          ? "Nothing on this bead says its work was ever submitted to a merge queue."
          : "Whether its work was submitted is not known — the comments could not be "
            + "read, and that comment is where the answer lives.",
    },
    merged: {
      on: merged,
      // Three ways this is knowable and every other way it is not: the bead is still
      // open (so it plainly has not merged), or it went through the queue and the queue
      // answered, or it never went through one AND the comments that would have said so
      // were readable. Anything else — a failed comments read, a rig whose queue is
      // down, a panel that has not landed — is ignorance, and ignorance here defaults to
      // NOT merged, never to merged.
      known: !closed || (reviewed ? queueSaid : decOk),
      at: merged ? b.closed_at : "",
      why: jrnMergedWhy(b, { closed, reviewed, decOk, open, queueSaid, q }),
    },
  };

  // The frontier: the furthest phase actually reached. Everything behind it that did
  // not happen is skipped rather than pending — which is the whole of gc-ovv's second
  // and third acceptance criteria, and the difference between a playtest bug reading as
  // finished and reading as 60% stalled forever.
  const keys = JOURNEY.map((j) => j.key);
  const front = keys.reduce((n, k, i) => (phases[k].on ? i : n), 0);
  // A closed bead's journey is over, so a phase AHEAD of the frontier that did not
  // happen will not happen either — "not yet" would be a promise nobody is keeping. The
  // exception is the one thing that genuinely still moves under a closed bead: a merge
  // request still in the queue, which is exactly the state `gt done` leaves behind, so
  // "merged — not yet" there is a true statement about work in progress.
  const over = closed && !open;
  return JOURNEY.map((j, i) => {
    const p = phases[j.key];
    const state_ = p.known === false ? "unknown"
      : p.on ? (i === front ? "now" : "done")
        : i < front || over ? "skipped" : "pending";
    return { ...j, state: state_, at: p.at || "", note: p.note || "", why: p.why };
  });
}

/** A phase's name inside a sentence. This line is TEXT — escaped once and never
    rendered — so the loop cell's ⇄ would arrive on the page as a bare symbol in the
    middle of a clause and be voiced as one. `said` is the same phase in words. */
const jrnSays = (p) => p.said || p.label;

/** The sentence under the bar: where this plan is, and how settled it is. Those are the
    two questions gc-ovv says you have about any plan, and they are still read together —
    a plan on its sixth revision that is still in the Research ⇄ Plan cell is churning,
    where a first draft that merged went straight through. Since gc-d76 the count is on
    that cell rather than in this sentence, which puts it beside the loop it counts and
    an inch above this line. */
function jrnSaid(b, phases) {
  const now = phases.find((p) => p.state === "now");
  const unknown = phases.filter((p) => p.state === "unknown");
  const parts = [];
  // The one closed bead that is NOT stopped, and the sentence an operator watching their
  // own work most needs: `gt done` closes a bead the moment it submits, so "closed" here
  // means the worker finished, not that anything landed. Leading with "Closed" about a
  // bead whose merge request is sitting in a queue is how somebody concludes their work
  // is on main when it is not.
  if (isClosed(b) && now && now.key === "review") {
    // Plain words, not a code span: this line is text, escaped once and never rendered
    // as markdown, so backticks in it would arrive on the page as backticks.
    parts.push(`In review since ${ago(now.at)} — closed when the work was submitted, `
      + "which is what gt done does, so this has not merged");
  // A CLOSED bead is otherwise not sitting in the phase the bar marks, and the marker
  // must not be allowed to imply it is. When the journey did not run all the way to
  // merged — because it stopped there, or because the console could not read far enough
  // to say — the closure is the first thing said and the marked phase is named as the
  // furthest one CONFIRMED rather than as what is happening now.
  } else if (isClosed(b) && (!now || now.key !== "merged")) {
    parts.push(`Closed ${ago(b.closed_at) || "at an unrecorded time"}`);
    if (now) parts.push(`the furthest phase the console can confirm is ${jrnSays(now)}`);
  } else if (now) {
    // "since" is for a phase the bead is sitting IN. The last one is not a place it is
    // waiting, it is where it stopped, so it gets the plain past tense.
    const at = now.at ? `${now.key === "merged" ? " " : " since "}${ago(now.at)}` : "";
    parts.push(jrnSays(now) + at);
  } else {
    parts.push("Nothing has happened to this bead yet");
  }
  if (unknown.length) {
    parts.push(`${listWords(unknown.map((p) => jrnSays(p).toLowerCase()))} `
      + `${unknown.length === 1 ? "is" : "are"} not known`);
  }
  return `${parts.join(" · ")}.`;
}

/** A phase's name as a heading: drawn with its symbol, heard as words. They differ for
    exactly one phase and only because ⇄ is a picture rather than a word — a screen
    reader may voice it as "left right arrow" or skip it, and either way the loop that is
    the whole of change 1 stops being said. See JOURNEY. */
function jrnName(p) {
  return p.said
    ? `<span aria-hidden="true">${esc(p.label)}</span><span class="sr-only">${esc(p.said)}</span>`
    : esc(p.label);
}

/** One segment. A list item rather than a button: the whole strip has ONE control under
    it (the evidence expander), because six expanders in a row is the wall of tab stops
    the map's arrow keys exist to avoid, and every segment's own answer is two words
    long anyway. */
function jrnItem(p) {
  const s = JRN_STATES[p.state] || JRN_STATES.pending;
  return `<li class="jrn jrn-${esc(p.state)}"${p.state === "now" ? ' aria-current="step"' : ""}>
    <span class="jrn-mark" aria-hidden="true">${s.glyph}</span>
    <span class="jrn-name">${jrnName(p)}</span>
    <span class="jrn-state">${esc(s.word)}${p.at ? ` · ${esc(ago(p.at))}` : ""}</span>
    ${p.note ? `<span class="jrn-note">${esc(p.note)}</span>` : ""}
  </li>`;
}

/** One phase, with what it was read from. This is the recovery path for the strip: every
    segment above clips its answer to two words, and this is where the whole of it is —
    reachable by a real button rather than by a title attribute, like every other clipped
    thing on this page. */
function jrnWhyRow(p) {
  const s = JRN_STATES[p.state] || JRN_STATES.pending;
  // A `why` is a list when the phase has more than one trace under it, which is exactly
  // the Research ⇄ Plan cell: one paragraph each, so a cell reading "done" off its plan
  // half can still say in full that its research half is not recorded anywhere.
  const why = Array.isArray(p.why) ? p.why : [p.why];
  return `<li class="jrn-wrow jrn-${esc(p.state)}">
    <p class="jrn-whead"><span class="jrn-mark" aria-hidden="true">${s.glyph}</span>
      <strong>${jrnName(p)}</strong> <span class="badge">${esc(s.word)}</span>
      ${p.at ? `<span class="muted">${esc(when(p.at))}</span>` : ""}
      ${p.note ? `<span class="muted">${esc(p.note)}</span>` : ""}</p>
    ${why.map((t) => `<p class="jrn-wwhy">${esc(t)}</p>`).join("")}
  </li>`;
}

/** The strip. It sits in the plan's header because it is the thing you want before you
    have read a word — where is this, and how settled is it. */
function planJourneyHtml(b) {
  const phases = planJourney(b);
  // Two lists rather than one, because the stages are the first thing read (gc-d76) and
  // a heading over a group is how that is said to a screen reader as well as drawn. The
  // numbering carries on across the break — `start` — so the six are still one sequence.
  let n = 0;
  const stages = JRN_STAGES.map((st) => {
    const mine = phases.filter((p) => p.stage === st.key);
    const from = n + 1;
    n += mine.length;
    return `<section class="jrn-stage">
      <h4 class="jrn-stage-head">${esc(st.head)}</h4>
      <ol class="jrn-bar" start="${from}">${mine.map(jrnItem).join("")}</ol>
    </section>`;
  }).join("");
  return `<div class="plan-journey">
    <h3 class="sr-only">This plan's journey</h3>
    <div class="jrn-stages">${stages}</div>
    <p class="jrn-said">${esc(jrnSaid(b, phases))}</p>
    ${histLine()}
    <button type="button" class="btn small jrn-why-btn" data-jrn="1"
      aria-expanded="${state.planWhy}" aria-controls="plan-journey-why">${
  state.planWhy ? "Hide what this was read from" : "What this was read from"}</button>
    ${state.planWhy ? `<div class="jrn-why" id="plan-journey-why">
      <p class="hist-note muted">No bead records which phase it is in, so every line
        below is DERIVED from something else's writing — a date, a field, a comment, a
        merge queue. Nothing here is hand-maintained, and nothing here is a status
        somebody has to remember to update.</p>
      <ol class="jrn-why-list">${phases.map(jrnWhyRow).join("")}</ol>
    </div>` : ""}
  </div>`;
}

/** One line of a diff. `<del>`/`<ins>` carry the meaning to a screen reader, the glyph
    carries it to a reader who cannot see colour, and the colour is the third telling —
    never the only one. */
function diffLine(h) {
  if (h[0] === "skip") {
    return `<p class="dl dl-skip">${esc(h[1])} unchanged line${h[1] === 1 ? "" : "s"}</p>`;
  }
  if (h[0] === "same") {
    return `<p class="dl dl-same"><span class="dl-m" aria-hidden="true"> </span><span
      class="dl-t">${esc(h[1])}</span></p>`;
  }
  if (h[0] === "cut" || h[0] === "put") {
    const tag = h[0] === "cut" ? "del" : "ins";
    return `<p class="dl dl-${esc(h[0])}"><span class="dl-m" aria-hidden="true">${
      h[0] === "cut" ? "−" : "+"}</span><${tag} class="dl-t">${esc(h[1])}</${tag}></p>`;
  }
  const words = (h[1] || []).map(([mark, text]) => (mark === "="
    ? esc(text)
    : `<${mark === "-" ? "del" : "ins"}>${esc(text)}</${mark === "-" ? "del" : "ins"}>`)).join("");
  return `<p class="dl dl-edit"><span class="dl-m" aria-hidden="true">~</span><span
    class="dl-t">${words}</span></p>`;
}

/** One field's change. Three shapes, because a field written for the first time and a
    field reworded are different events and a single renderer for both would mark every
    line of a new plan as an addition — see history._field_diff(). */
function diffHtml(field, d) {
  const label = histLabel(field);
  if (d.kind === "value") {
    return `<div class="hdiff">
      <h5 class="hdiff-head">${esc(label)}</h5>
      <p class="hdiff-value"><del>${esc(d.was || "— nothing —")}</del>
        <span aria-hidden="true">→</span> <ins>${esc(d.now || "— nothing —")}</ins></p>
    </div>`;
  }
  // The budget ran out before this revision (history.py _fit_versions). It is still a
  // real revision and still says how much moved — what it cannot say is which words,
  // and it says that rather than drawing an empty diff.
  if (d.kind === "over") {
    return `<div class="hdiff">
      <h5 class="hdiff-head">${esc(label)} <span class="muted">+${esc(d.added)} −${
  esc(d.removed)} lines</span></h5>
      <p class="hdiff-note muted">The diff for this revision is further back than one
        response carries, so it is not drawn: the field went from ${esc(d.wasLen)} to
        ${esc(d.nowLen)} characters. Read it with
        <code class="mono">bd history ${esc(state.plan.id)}</code>.</p>
    </div>`;
  }
  if (d.kind === "new" || d.kind === "cleared") {
    const gone = d.kind === "cleared";
    return `<div class="hdiff">
      <h5 class="hdiff-head">${esc(label)} <span class="muted">${
  gone ? "cleared" : "written"} — ${esc(d.lines)} line${d.lines === 1 ? "" : "s"}, ${
  esc(d.chars)} characters</span></h5>
      <p class="hdiff-note muted">${gone
    ? "What was there began:" : "It was not there before. It begins:"}</p>
      ${d.lead ? `<div class="hdiff-lead">${d.lead.split("\n")
    .map((ln) => `<p class="dl dl-same"><span class="dl-t">${esc(ln)}</span></p>`).join("")}</div>` : ""}
    </div>`;
  }
  return `<div class="hdiff">
    <h5 class="hdiff-head">${esc(label)} <span class="muted">+${esc(d.added)} −${esc(d.removed)} lines</span></h5>
    <div class="hdiff-body">${(d.hunks || []).map(diffLine).join("")}</div>
    ${d.dropped ? `<p class="hdiff-note muted">${esc(d.dropped)} further changed line${
  d.dropped === 1 ? "" : "s"} are not drawn — read the whole field with
      <code class="mono">bd show ${esc(state.plan.id)}</code>.</p>` : ""}
  </div>`;
}

/** One version. The row says what moved and who moved it; the diff is under the fold,
    because a plan revised five times is five rows and not five diffs. */
/** Expansion keys carry the plan as well as the row, because `state.open` is one set
    across the whole page and a version is identified by nothing but its timestamp —
    without the plan in the key, opening a diff on one plan would open a row on the next
    one that happened to have been committed in the same second. The timestamp itself is
    the row's identity rather than its position: a new revision arrives at the TOP of
    this list, and a key made of an index would slide every open row down one. */
const histKey = (id) => `${planRef()}|${id}`;

function versionRow(v, i) {
  const id = histKey(v.at || `#${i}`);
  if (v.first) {
    const written = (v.written || []).map(histLabel);
    const values = v.values || {};
    return expandRow("plrev", id, {
      cls: "hist-first",
      main: `<span class="title wrap">Filed${written.length
        ? ` with ${esc(listWords(written))} already written on it` : ""}</span>
        <span class="sub"><span>${esc(v.by || "unknown")}</span>
          <span>${esc(ago(v.at))}</span></span>`,
      side: '<span class="badge">first</span>',
      detail: detailGrid([["Filed", when(v.at)], ["By", v.by],
        ...histSorted(Object.keys(values)).map((k) => [histLabel(k), values[k]])]),
    });
  }
  const fields = histSorted(v.changed || []);
  const diffs = v.diffs || {};
  const moved = fields.reduce((n, k) => n + ((diffs[k] || {}).added || 0)
    + ((diffs[k] || {}).removed || 0), 0);
  return expandRow("plrev", id, {
    main: `<span class="title wrap">${esc(listWords(fields.map(histLabel)))} changed</span>
      <span class="sub"><span>${esc(v.by || "unknown")}</span>
        <span>${esc(ago(v.at))}</span></span>`,
    side: moved ? `<span class="badge">${esc(moved)} line${moved === 1 ? "" : "s"}</span>` : "",
    detail: `<p class="hdiff-when muted">${esc(when(v.at))}</p>`
      + fields.map((k) => diffHtml(k, diffs[k] || {})).join(""),
  });
}

/** One entry of the decision record. The quote is the subtitle because that is how this
    town writes a decision down — the operator's own words, in quotation marks, above
    the reasoning — so it is the line that actually says what was decided. */
function decisionRow(d) {
  const k = decKind(d.kind);
  const link = d.withdraws || d.withdrawnBy;
  return expandRow("pldec", histKey(d.id || d.at), {
    cls: `hist-dec hist-${esc(d.kind)}`,
    main: `<span class="title wrap">${esc(d.head)}</span>
      ${d.quote ? `<span class="hist-quote">“${esc(d.quote)}”</span>` : ""}
      <span class="sub"><span>${esc(d.by || "unknown")}</span>
        <span>${esc(ago(d.at))}</span>
        ${d.signal && k.reads ? `<span>${esc(k.reads)} — it says
          “${esc(d.signal)}”</span>` : ""}</span>`,
    side: `<span class="badge ${esc(k.cls)}">${esc(k.label)}</span>`,
    detail: `
      ${d.withdraws ? `<p class="hist-link">Taken to withdraw the nearest earlier
        decision by the same person: <strong>${esc(d.withdraws.head)}</strong>${
  d.withdraws.quote ? ` — “${esc(d.withdraws.quote)}”` : ""}
        <span class="muted">(${esc(ago(d.withdraws.at))})</span>. That pairing is the
        console's, not the author's.</p>` : ""}
      ${d.withdrawnBy ? `<p class="hist-link">Later withdrawn, or corrected, by
        <strong>${esc(d.withdrawnBy.head)}</strong>${
  d.withdrawnBy.quote ? ` — “${esc(d.withdrawnBy.quote)}”` : ""}
        <span class="muted">(${esc(ago(d.withdrawnBy.at))})</span>.</p>` : ""}
      ${detailGrid([["Written", when(d.at)], ["By", d.by]])}
      ${(d.notes || []).length ? `<div class="hist-review">${d.notes.map((n, i) => `
        <div class="hist-rvnote">
          <p class="hist-rvwhere"><span class="badge">${esc(i + 1)}</span>
            ${esc(n.label || "The plan")}</p>
          ${n.quote ? `<blockquote class="rv-quote" tabindex="0" role="group"
            aria-label="The passage this note is about">${esc(n.quote)}</blockquote>` : ""}
          <p class="rv-text">${esc(n.text)}</p>
        </div>`).join("")}</div>` : ""}
      ${(d.answers || []).length ? `<div class="hist-review">${d.answers.map((a, i) => `
        <div class="hist-rvnote">
          <p class="hist-rvwhere"><span class="badge">${esc(i + 1)}</span>
            ${esc(a.label || "The plan")}</p>
          <blockquote class="rv-quote" tabindex="0" role="group"
            aria-label="The question this answers">${esc(a.question)}</blockquote>
          ${a.options.length ? `<ul class="hist-qopts">${a.options.map((o, n) => `
            <li class="${n === a.choice ? "is-on" : ""}"><span class="hist-qmark"
              aria-hidden="true">${n === a.choice ? "✓" : "·"}</span>
              <span>${esc(o)}</span>${n === a.choice
    ? '<span class="sr-only"> — chosen</span>' : ""}</li>`).join("")}</ul>`
    : ""}
          ${a.recommended ? `<p class="hist-qrec muted">The agent recommended:
            ${esc(a.recommended)}</p>` : ""}
          ${a.choice < 0 && a.options.length ? `<p class="hist-qrec muted">None of the
            options was taken — the answer below is what was decided instead.</p>` : ""}
          ${a.text ? `<p class="rv-text">${esc(a.text)}</p>` : ""}
        </div>`).join("")}</div>` : ""}
      ${prose("What it says", d.text)}
      ${d.folded ? `<p class="hdiff-note muted">The text of this one is further back than
        one response carries. Read it with
        <code class="mono">bd comments ${esc(state.plan.id)}</code>.</p>` : ""}
      ${d.clipped ? `<p class="hdiff-note muted">Longer than the console carries — read
        the rest with <code class="mono">bd comments ${esc(state.plan.id)}</code>.</p>` : ""}`,
  });
}

function planHistoryHtml() {
  if (!state.plan) return "";
  const h = planHistory();
  const head = `<h2 class="section-head" id="plans-hist-head" tabindex="-1">How this
    plan changed</h2>`;
  if (h.state === "waiting") {
    return head + '<div class="pane-wait">reading this plan\'s history…</div>';
  }
  if (h.state === "error") return head + `<div class="error-note">${esc(h.error)}</div>`;
  const e = h.entry;
  const dec = e.decisions || [];
  const vers = e.versions || [];
  // "Nothing has changed since it was filed" is said in words rather than left to be
  // inferred from a list with one row in it: a plan that was filed and never touched is
  // the ordinary case, and it must not read as a list that failed to load (gc-tmj).
  return head + `
    <p class="hist-note muted">Two records, and they answer different questions. What was
      DECIDED is read out of the bead's comments, which nothing rewrites; what CHANGED is
      read out of the database's own version history. A plan can have one without the
      other.</p>
    ${e.decisionsError ? `<div class="error-note">The decisions could not be read:
      ${esc(e.decisionsError)}</div>` : ""}
    <h3 class="hist-sub">Decisions <span class="muted">${esc(dec.length)}</span></h3>
    <p class="hist-note muted">Every comment on this bead, newest first — none are held
      back. The labels are the console reading the words in them, and each row shows the
      word it read, so a label you disagree with can be seen for what it is.</p>
    ${dec.length ? `<div class="stack">${dec.map(decisionRow).join("")}</div>`
    : empty(e.decisionsError
      ? "The console has nothing to show here because that read failed — this is not an "
        + "empty record."
      : "Nothing has been recorded against this plan: no decision, no correction, no "
        + "approval.")}
    ${e.decisionsDropped ? `<p class="hist-note muted">${esc(e.decisionsDropped)} older
      entries are not drawn.</p>` : ""}

    <h3 class="hist-sub">Revisions <span class="muted">${esc(vers.length)}</span></h3>
    ${e.error ? `<div class="error-note">The versions could not be read: ${esc(e.error)}</div>` : ""}
    ${vers.length === 1 && vers[0].first ? `<p class="hist-note muted">Nothing on this
      bead has changed since it was filed — this is the whole record, not a short one.</p>` : ""}
    ${vers.length ? `<div class="stack">${vers.map(versionRow).join("")}</div>`
    : (e.error ? "" : empty("No version of this plan is on record."))}
    ${e.truncated ? `<p class="hist-note muted">Read back ${esc(e.commits)} commits of
      this rig's database, which is as far as the console goes. Anything this plan did
      before that is NOT in the list above — a busy rig commits far more often than any
      one bead changes, so this is a limit on the reading, not the age of the plan.</p>`
    : ""}
    ${e.dropped ? `<p class="hist-note muted">${esc(e.dropped)} older versions are not
      drawn.</p>` : ""}`;
}

/** Painted on its own, and keeping the keyboard's place: these rows are expanders, they
    are rebuilt by the 8s poll, and the button under somebody's finger is a different
    element afterwards. paint() is the shared answer to exactly that. */
function paintPlanHistory() {
  paint("#plans-history", planHistoryHtml());
}

/** The lease, opened the moment a plan is picked rather than on the next poll. The
    steady renewal rides the snapshot (see load()); this exists because a lease that did
    not exist when the last snapshot was taken has nothing in that snapshot, and eight
    seconds of "reading…" under a plan somebody just chose is a spinner rather than a
    feature. The retries are the same shape as the Refresh button's: marking a read due
    does not make it land, so ask again shortly afterwards. */
async function pullPlanHistory(tries = 3) {
  const k = planRef();
  if (!k) return;
  try {
    const r = await fetch(`/api/panel/history?plan=${encodeURIComponent(k)}`,
      { headers: { Accept: "application/json" } });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const p = await r.json();
    if (planRef() !== k) return;                 // switched or closed mid-flight
    state.planHist = { key: k, panel: p };
    paintPlanHistory();
    if (!((p.data || {}).plans || {})[k] && tries > 1) {
      setTimeout(() => pullPlanHistory(tries - 1), 1600);
    }
  } catch (e) {
    if (planRef() !== k) return;
    state.planHist = { key: k, panel: { error: e.message } };
    paintPlanHistory();
  }
}

/** Every press the review makes, in one place: the mode chip, the two ways of starting a
    note, the note box's own two buttons, discarding one note or all of them, and Send.
    One function rather than seven entries in the tab's click handler, because they are
    one feature and the refusals between them have to agree. */
function reviewClick(act, id) {
  // Every one of these either writes into the review or redraws the document under an
  // open form, and both are ways to change what a form is about while somebody is
  // filling it in. One refusal covers the lot, in the same words the forms use.
  if (state.form) return void formInTheWay("plans");
  const rv = rvState();
  if (act === "mode") {
    rv.on = !rv.on;
    rv.sel = null;
    return void renderPlans();
  }
  if (act === "typing" || act === "block-noop") return;
  if (act === "sel") {
    const s = rv.sel;
    if (!s || !s.quote) return;
    return void rvOpenDraft({ quote: s.quote, field: s.field, label: s.label, block: s.block });
  }
  if (act === "block") {
    const b = rvBlocks()[Number(id)];
    if (!b) return;
    // A live selection inside the block wins: pressing the block's own button with three
    // words highlighted plainly means those three words. Otherwise the whole block is
    // the quote, which is the point of this path — a paragraph is a perfectly good thing
    // to comment on and it needs no precision at all.
    const s = rv.sel && rv.sel.quote && b.el.contains(
      (window.getSelection()?.anchorNode) || document.body) ? rv.sel : null;
    // Flattened by rvIndex rather than read off textContent, so the quote a whole-block
    // note carries is character-for-character the string rvMark() will look for later —
    // one function decides what the text of this block is, not two.
    const quote = s ? s.quote : rvIndex(rvTextNodes(b.el)).text;
    if (!quote) return void rvSays("There is no text in that block to quote.", true);
    if (quote.length > RV_QUOTE_MAX) {
      return void rvSays(`That block is ${quote.length} characters and the console `
        + `quotes up to ${RV_QUOTE_MAX} — select the sentence you mean instead.`, true);
    }
    return void rvOpenDraft({ quote, field: b.field, label: planLabel(b.field),
      block: Number(id) });
  }
  if (act === "keep") return void rvKeepDraft();
  // Each of the three below destroys the control that was pressed, so each one says
  // where focus goes next rather than letting it fall to <body> — see rvFocus().
  if (act === "cancel") {
    rv.draft = null;
    renderPlans();
    return void rvFocus("mode");
  }
  if (act === "drop") {
    rv.notes = rv.notes.filter((n) => n.id !== id);
    rvSays("Note discarded.", false);
    return void rvFocus("mode");
  }
  if (act === "clear") {
    rvClear();
    return void rvFocus("mode");
  }
  if (act === "send") return void openForm("mail", "plans");
}

// The note box lives inside the document, which is rebuilt by every repaint, so what is
// typed lives in state exactly the way a form's fields do — see formTyping above.
$("#view-plans").addEventListener("input", (ev) => {
  const box = ev.target.closest('[data-rvact="typing"]');
  if (box && rvState().draft) rvState().draft.text = box.value;
  // An answer box is the same rule with one entry per question rather than one draft: the
  // cards are rebuilt by every repaint, so what is typed lives in state and is written
  // back by paintQuestionBoxes(). An entry emptied back out stops being an answer in hand
  // — an opened-and-cleared box is not a decision.
  const ans = ev.target.closest('[data-qact="typing"]');
  if (!ans) return;
  const b = qBlockFor(ans.dataset.q);
  if (!b) return;
  qFor(b).text = ans.value;
  qTidy(ans.dataset.q);
  // The bar above the plan carries the count, and it is outside the frozen document.
  $("#plans-doc .plan-review")?.replaceWith(planStatic(reviewBar()));
});

/* The selection, watched rather than asked for. `selectionchange` is the only event that
   fires for a touch drag, a double-tap, a shift-arrow and a mouse drag alike — which is
   the whole point, since this has to work the same on a phone, on a keyboard and on a
   desk. It is read into state and the bar is painted from that: pressing the bar's own
   button collapses the selection first, so a handler that asked the browser at click
   time would find nothing there. */
document.addEventListener("selectionchange", () => {
  if (state.view !== "plans") return;
  const was = rvState().sel;
  const now = rvSelection();
  if ((was && was.quote) === (now && now.quote) && (was && was.long) === (now && now.long)) return;
  rvState().sel = now;
  paintSelBar();
});

$("#plans-selbar-go").onclick = () => reviewClick("sel");

$("#plans-q").oninput = (e) => { state.plansq = e.target.value.toLowerCase(); renderPlans(); };

// One delegated listener over the tab, for the same reason the Board has one: the index
// and the document are both replaced wholesale on every render.
$("#view-plans").addEventListener("click", (ev) => {
  // The chips are in here too, and they are rewritten by every render — a per-button
  // handler would have to be re-bound each time, and the one that was just clicked
  // would be a different element by the time it finished.
  const rig = ev.target.closest("[data-plrig]");
  if (rig) { state.plansRig = rig.dataset.plrig; return void renderPlans(); }
  const st = ev.target.closest("[data-plst]");
  if (st) { state.plansStatus = st.dataset.plst; return void renderPlans(); }
  if (ev.target.closest("[data-close-pane]")) return void closeForm();
  const open = ev.target.closest("[data-form]");
  if (open) return void openForm(open.dataset.form, "plans");
  if (ev.target.closest("[data-form-cancel]")) return void closeForm();
  if (ev.target.closest("[data-form-save]")) return void submitForm();
  if (ev.target.closest("[data-dispatch-reload]")) return void rereadForApproval();
  if (ev.target.closest("[data-close-again]")) return void closeReadAgain();
  if (ev.target.closest("[data-close-repin]")) return void repinClose();
  if (ev.target.closest("[data-plan-seen]")) return void dismissPlanChange();
  const rvact = ev.target.closest("[data-rvact]");
  if (rvact) return void reviewClick(rvact.dataset.rvact, rvact.dataset.rv);
  // The questions (gc-cgp). Before the index row below it, because a row in the waiting
  // list is a jump to a question and not a plain selection of a plan.
  const qact = ev.target.closest("[data-qact]");
  if (qact) return void qClick(qact.dataset.qact, qact.dataset.q, qact.dataset.qi);
  const jump = ev.target.closest("[data-qjump]");
  if (jump) return void qJumpTo(jump.dataset.qrig, jump.dataset.qid, jump.dataset.qjump);
  // One diagram's source, shown beside its picture. Only the document repaints, like
  // the whole-plan toggle below — and for the same reason, since the two get pressed by
  // the same person checking the same thing.
  const mmd = ev.target.closest("[data-mmd]");
  if (mmd) {
    if (!state.mmdSrc.delete(mmd.dataset.mmd)) state.mmdSrc.add(mmd.dataset.mmd);
    return void paintPlansDoc();
  }
  if (ev.target.closest("[data-jrn]")) {
    // Only the document repaints, like the source toggle below it: what the strip was
    // read from is checked WHILE reading the plan, often with a form half written under
    // it, and rebuilding that form to open an expander in the header would be the same
    // fault gc-m2f is about.
    state.planWhy = !state.planWhy;
    return void paintPlansDoc();
  }
  if (ev.target.closest("[data-plan-raw]")) {
    // Only the document repaints. The form under it — if one is open — is a separate
    // element and keeps whatever is typed in it: reading the source of a plan you are
    // half way through writing feedback on is exactly when this button gets pressed.
    state.planRaw = !state.planRaw;
    return void paintPlansDoc();
  }
  if (ev.target.closest("[data-hist-jump]")) {
    const head = $("#plans-hist-head");
    head?.scrollIntoView({ block: "start" });
    return void head?.focus();
  }
  // The history's expanders. Same set and same keys as every other expandable list on
  // the page (see "expandable detail"), repainted on their own so opening a diff does
  // not rebuild the plan above it.
  const exp = ev.target.closest("[data-open]");
  if (exp) {
    if (!state.open.delete(exp.dataset.open)) state.open.add(exp.dataset.open);
    return void paintPlanHistory();
  }
  const clash = ev.target.closest("[data-clash]");
  if (clash) return void resolveClash(clash.dataset.clash, Number(clash.dataset.clashI));
  const row = ev.target.closest("[data-plan]");
  if (row) selectPlan(row.dataset.rig, row.dataset.plan);
});

/* ---------------- agents ----------------
   This tab exists to answer one question — which agent is working right now — so
   state is the primary sort key and each state gets its own labelled group.

   Until gc-vy3 it answered a different question. `gt status --json` has a `state`
   field and it does not mean activity: it means "is there a bead on this agent's
   hook". The Mayor executes tool calls for hours reading state=idle has_work=false
   because nothing is slung to it, and for the persistent agents — mayor, deacon,
   witness, refinery — that is nearly all the time. So activity now comes from the
   `panes` read, which looks at what is on the agent's screen (see panes.py), and
   the hook flag survives as its own separately labelled signal because it is real
   information about a different thing.

   The two states worth the trouble are `working` — a turn actually in flight — and
   `staged`, a finished turn with text sitting unsent in the input box. Every
   stranding this town has caught (hq-1e2, hq-cat, two more) had exactly that shape
   and was caught only because somebody happened to look at a pane.

   The rest of the table is about not crying wolf: a finished polecat (done), a
   parked rig's agents, and a workspace nobody ever started are all healthy, and
   none of them may read like the one row that means something broke. Order is the
   order of this table. */
const AGENT_STATES = [
  { key: "working",  label: "Working",      hint: "a turn is in flight",           dot: "busy", badge: "working" },
  { key: "staged",   label: "Input staged", hint: "turn ended, text never sent",   dot: "warn", badge: "warn" },
  { key: "assigned", label: "Assigned",     hint: "bead on the hook, not thinking", dot: "on",  badge: "ok" },
  { key: "idle",     label: "Idle",         hint: "alive at an empty prompt",      dot: "on",   badge: "" },
  { key: "unknown",  label: "Unreadable",   hint: "session up, screen not legible", dot: "", badge: "" },
  { key: "done",     label: "Done",         hint: "finished and exited",           dot: "done", badge: "ok" },
  { key: "parked",   label: "Parked",       hint: "rig is parked — expected",      dot: "done", badge: "" },
  { key: "unstarted", label: "Not started", hint: "no session — never launched",   dot: "done", badge: "" },
  { key: "stopped",  label: "Stopped",      hint: "session up, agent gone",        dot: "off",  badge: "bad" },
];

/** Bucket an agent into AGENT_STATES, from its pane where there is one and from gt
    where there is not. Ordering inside matters: a pane read beats everything because
    it is the only evidence of what is happening *now*, and "stopped" is reserved for
    the one genuinely wrong shape — tmux still holds the session but gt says the agent
    is gone. Missing pane + missing session is "never started", which is not a fault. */
function agentState(a, ctx) {
  const gt = String(a.state || "").toLowerCase();
  const pane = ctx.live ? ctx.panes[a.session || ""] : null;
  let key;
  if (pane) {
    key = pane.activity === "working" || pane.activity === "staged" ? pane.activity
      : !a.running && a.session ? "stopped"
        : pane.activity === "unknown" ? "unknown"
          : a.has_work ? "assigned" : "idle";
  } else if (!ctx.live) {
    // No pane read — tmux is down, or the panel has not landed yet. Fall back to gt's
    // own signals so the tab degrades to what it showed before rather than to nothing.
    key = gt === "done" ? "done" : a.running ? (a.has_work ? "assigned" : "idle")
      : ctx.parked.has(a.rig) ? "parked" : "unstarted";
  } else {
    key = gt === "done" ? "done" : ctx.parked.has(a.rig) ? "parked" : "unstarted";
  }
  const rank = AGENT_STATES.findIndex((x) => x.key === key);
  return { ...AGENT_STATES[rank], rank };
}

/** The one line of the agent's own screen worth putting on the row: what it is doing
    if it is doing something, what is sitting unsent if it is not. Agent-authored text
    — the server clips it, esc() escapes it, and neither is optional. */
function agentNote(a, ctx) {
  const pane = ctx.live ? ctx.panes[a.session || ""] : null;
  if (!pane) return "";
  if (pane.activity === "staged") {
    return `unsent: ${pane.staged}${pane.attached ? "  (someone is attached)" : ""}`;
  }
  return pane.note;
}

/** Stable identity for an agent across refreshes — the array index is not one. */
const agentKey = (a) => String(a.address || `${a.rig}/${a.name || ""}`);
const detailId = (key) => `agent-detail-${key.replace(/[^a-zA-Z0-9]+/g, "-")}`;

/** Everything gt actually carries per agent, plus the two things it does not: the
    model, and the work. `gt status --json` has no work/issue field — verified, the
    key is simply absent — so "Working on" is correlated from the flight read by
    assignee, the same model the Work tab draws. `models` is the models panel, keyed
    by address; it is a separate read because gt carries no model either. */
function agentDetail(a, models, ctx, work) {
  const runtime = [a.agent_alias, a.agent_info !== a.agent_alias ? a.agent_info : ""].filter(Boolean).join(" · ");
  const st = agentState(a, ctx);
  const pane = ctx.live ? ctx.panes[a.session || ""] : null;
  const fields = [
    ["Rig", a.rig, ""],
    ["Address", a.address, "mono"],
    ["Role", a.role, ""],
    // Derived here, from the agent's screen. Directly above gt's own word for the
    // same agent, because the two disagree constantly and both are worth seeing.
    ["Activity", `${st.label} — ${st.hint}`, ""],
    // What it is doing it to. Every bead, not the two the row has space for.
    ["Working on", work.map((b) => `${b.id} — ${b.title} (${b.status})`).join(" · "), "wrap"],
    ["Pane", pane ? pane.note || "(no status line)" : "", "wrap"],
    ["Unsent input", pane ? pane.staged : "", "wrap"],
    // What gt calls the state. It tracks the hook, not activity — see AGENT_STATES.
    ["gt state", a.state, ""],
    ["Process", a.running ? "running" : "not running", ""],
    ["Session", a.session ? a.session + (pane?.attached ? " (attached)" : "") : "no session", "mono"],
    ["Listed by", a.source, ""],
    ["Last active", a.last_active ? ago(a.last_active) : "", ""],
    ["Hook", a.has_work ? "has work" : "empty", ""],
    ["Unread mail", a.unread_mail ? `${a.unread_mail}` : "none", ""],
    // Fetched on every refresh and, until now, rendered nowhere.
    ["Oldest unread", pick(a, ["first_subject"]), "wrap"],
    ["Agent", runtime, ""],
    // "Agent" above is the tool (always "claude"); this is the model it runs. Blank
    // whenever the server could not map the agent to a transcript with certainty —
    // the filter below then drops the row, because a wrong model is worse than none.
    ["Model", (models || {})[agentKey(a)] || "", "mono"],
    ["ACP", a.acp ? "enabled" : "", ""],
  ];
  return `<dl class="agent-detail detail-grid" id="${esc(detailId(agentKey(a)))}">${fields
    .filter(([, v]) => v !== "" && v !== null && v !== undefined)
    .map(([k, v, cls]) => `<div class="detail-item"><dt>${esc(k)}</dt><dd class="${cls}">${esc(v)}</dd></div>`)
    .join("")}</dl>`;
}

/* ---------------- watching a terminal ----------------
   The operator wants to see what an agent is doing, and a browser cannot attach a
   tmux session. So the console shows the agent's screen instead — which is better
   than an attach rather than a substitute for one: it works on a phone, it needs no
   capability the console did not already have (panes.py has been capturing screens
   since gc-vy3), and it cannot type. A real attach is offered beside it, as a command
   to paste, for the times the operator wants to interact rather than to watch.

   READ-ONLY IS THE WHOLE POINT, not an unfinished edge. Synthetic input into a pane
   merges with whatever the agent has staged in its input box and submits the pair
   (hq-97l, hq-cat) — so a "just send Enter" button here would submit half-written
   instructions belonging to somebody else. There is no key path in this view and
   there is no write endpoint behind it.

   The cost is kept off both hot paths by a lease: naming the session on the poll
   below is what makes the scheduler capture it, and going quiet is what makes it
   stop. Nothing is captured for an agent nobody is looking at, and nothing at all is
   captured on the request path — see panes.watch(). */

/** Shell-quote for the attach command shown beside the view — it is text to paste,
    so it has to survive a session name with a space in it. */
const shq = (s) => (/^[\w@%+=:,./-]+$/.test(s) ? s : `'${String(s).replace(/'/g, "'\\''")}'`);

/** The `tmux attach` the operator would run themselves. The town's socket is in the
    status read; gt reports it either as a path (private socket file, -S) or as a bare
    name (-L). Offered as text, never run — the console has no shell passthrough. */
function attachCmd(session) {
  const t = (dataOf("status", {}) || {}).tmux || {};
  const sock = String(t.socket_path || t.socket || "").trim();
  const where = sock ? `${sock.includes("/") ? "-S" : "-L"} ${shq(sock)} ` : "";
  return `tmux ${where}attach -t ${shq(session)}`;
}

const watchAge = (p) => (p.error ? p.error
  : p.age == null ? "connecting…" : `live · ${Math.round(p.age)}s behind`);

/** The live view: one agent's whole screen, refreshed by pullWatch() on its own two
    second timer rather than by the page render, so the rest of the tab is not rebuilt
    twenty times a minute to keep one panel moving. */
function watchView(a) {
  const p = state.watchPanel || {};
  const text = (p.data || {})[a.session];
  const cmd = attachCmd(a.session);
  return `
    <div class="watch">
      <div class="watch-head">
        <i class="dot busy"></i>
        <span class="watch-title">Watching <span class="mono">${esc(a.session)}</span></span>
        <span class="watch-age muted" id="watch-age">${esc(watchAge(p))}</span>
        <button type="button" class="btn" data-watch="${esc(a.session)}">Close</button>
      </div>
      <pre class="watch-screen ${text === undefined ? "is-waiting" : ""}" id="watch-screen"
           tabindex="0" aria-label="Live terminal output for ${esc(a.session)}">${
    esc(text === undefined ? "waiting for the first capture…" : text)}</pre>
      <div class="watch-foot">
        <span class="muted">Read-only — this view cannot send keystrokes.</span>
        <code class="mono watch-cmd">${esc(cmd)}</code>
        <button type="button" class="btn" data-copy="${esc(cmd)}">Copy</button>
      </div>
    </div>`;
}

function agentRow(a, models, ctx, work) {
  const st = agentState(a, ctx);
  const key = agentKey(a);
  const open = state.expanded.has(key);
  const note = agentNote(a, ctx);
  // The bead itself, on the row, because "has work" answers a yes/no question nobody
  // was asking. Two fit; the rest are counted and shown in full in the detail panel.
  const held = work.slice(0, 2).map((b) =>
    `<span class="mono">${esc(b.id)}</span> ${esc(b.title)}`).join(" · ")
    + (work.length > 2 ? ` <span class="muted">+${work.length - 2} more</span>` : "");
  // Only an agent whose session tmux is actually serving right now can be watched,
  // so the affordance is absent — not disabled — everywhere else: a parked rig's
  // agents, a crew workspace nobody started, a dog that was never launched. The pane
  // map is that list, which is also why it is the thing tested rather than a.session.
  const live = !!(ctx.live && ctx.panes[a.session || ""]);
  const watching = live && state.watch === a.session;
  return `
    <div class="agent ${st.key === "working" ? "is-working" : ""} ${st.key === "staged" ? "is-staged" : ""}">
      <div class="agent-head">
        <button type="button" class="row agent-row" data-agent="${esc(key)}"
                aria-expanded="${open}" aria-controls="${esc(detailId(key))}">
          <i class="dot ${st.dot}"></i>
          <span class="row-main">
            <span class="title">${esc(a.name)} <span class="muted mono">${esc(a.address || "")}</span></span>
            <span class="sub">
              <span class="badge">${esc(a.rig)}</span>
              <span>${esc(a.role || "")}</span>
              <span class="mono">${esc(a.session || "no session")}</span>
              ${a.unread_mail ? `<span class="badge warn">${esc(a.unread_mail)} mail</span>` : ""}
            </span>
            ${work.length ? `<span class="agent-work">${held}</span>` : ""}
            ${note ? `<span class="agent-note">${esc(note)}</span>` : ""}
          </span>
          <span class="row-side">
            ${a.has_work ? '<span class="badge ok">has work</span>' : ""}
            <span class="badge ${st.badge}">${esc(st.label)}</span>
            <svg viewBox="0 0 24 24" class="ico chev" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>
          </span>
        </button>
        ${live ? `
        <button type="button" class="watch-btn ${watching ? "is-on" : ""}"
                data-watch="${esc(a.session)}" aria-pressed="${watching}"
                title="${watching ? "Stop watching" : "Watch this terminal (read-only)"}"
                aria-label="Watch ${esc(a.name)}'s terminal">
          <svg viewBox="0 0 24 24" class="ico" aria-hidden="true">
            <rect x="2.5" y="4" width="19" height="16" rx="2.5"/><path d="m7 10 2.6 2.6L7 15.2M13 15.2h4"/>
          </svg>
        </button>` : ""}
      </div>
      ${watching ? watchView(a) : ""}
      ${open ? agentDetail(a, models, ctx, work) : ""}
    </div>`;
}

function renderAgents(s) {
  if (loadingOf("status")) return void ($("#agents").innerHTML = SKEL);
  const all = allAgents(s);
  // Its own panel, on its own slower cadence, so it may still be empty for a beat
  // after the agents themselves land. Missing simply means no Model row.
  const models = dataOf("models", {}) || {};
  const ctx = agentCtx();
  // The watched agent exited, tmux dropped its session, or the pane read itself went
  // away. Any of those and the view cannot draw — so close it, rather than leave a
  // frozen screen on the page and a lease being renewed for a panel nobody has.
  if (state.watch && !(ctx.live && ctx.panes[state.watch])) closeWatch();
  // The same model the Work tab draws, read from the other end: there the bead finds
  // its agent, here the agent finds its beads. gc-vy3 owns whether a row is working;
  // this owns what it is working on.
  const fm = flightModel();
  // Dogs and loose tmux sessions have no mail address; offering one would bounce.
  $("#agent-addresses").innerHTML = all.filter((a) => a.address)
    .map((a) => `<option value="${esc(a.address)}">`).join("")
    + (s.rigs || []).map((r) => `<option value="${esc(r.name)}/">`).join("");

  // State first — working agents can never be buried mid-list. Array.prototype.sort
  // is stable, so allAgents()'s town/rig/address order survives as the tiebreak
  // inside each group (agents carry no timestamp to break ties on). Rank is padded
  // because the table outgrew one digit and "10" sorts before "2" as a string.
  const rank = (a) => String(agentState(a, ctx).rank).padStart(2, "0");
  const agents = byKey(all, rank);
  const counts = {};
  agents.forEach((a) => { const k = agentState(a, ctx).key; counts[k] = (counts[k] || 0) + 1; });
  let last = null;
  const rows = agents.map((a) => {
    const st = agentState(a, ctx);
    const head = st.key === last ? ""
      : `<div class="group-head ${st.key === "working" ? "is-working" : ""}">${esc(st.label)} · ${counts[st.key]}
           <span class="group-hint">${esc(st.hint)}</span></div>`;
    last = st.key;
    return head + agentRow(a, models, ctx, flightFor(fm, a.address));
  }).join("");

  // An 8s auto-refresh rebuilds this subtree; expansion lives in state.expanded so it
  // survives, and the focused row is restored so keyboard focus does not jump to <body>.
  const focused = document.activeElement?.dataset?.agent || document.activeElement?.dataset?.watch;
  // A watch view survives this rebuild, so its scroll position has to as well —
  // otherwise the terminal jumps to the top every eight seconds. Following the tail
  // is the default; a reader who scrolled up to look at something keeps their place.
  const keep = scrollOf($("#watch-screen"));
  // panes, dogs and flight each carry a slice of this tab; say so when one is failing
  // rather than quietly showing a town that looks asleep, or unassigned.
  $("#agents").innerHTML = errNote("status") + errNote("panes") + errNote("dogs")
    + errNote("flight") + (agents.length ? rows : empty("No agents"));
  restoreScroll($("#watch-screen"), keep);
  if (focused) {
    restore($$("#agents [data-agent], #agents [data-watch]")
      .find((el) => (el.dataset.agent || el.dataset.watch) === focused));
  }
}

/** Whether a scroller is parked at the tail, and where it is if not. */
const scrollOf = (el) => (el
  ? { top: el.scrollTop, tail: el.scrollHeight - el.scrollTop - el.clientHeight < 24 }
  : null);
function restoreScroll(el, s) {
  if (!el) return;
  el.scrollTop = !s || s.tail ? el.scrollHeight : s.top;
}

/** Swap the live view onto one session, or off it. One at a time, so the previous
    session's lease simply stops being renewed and its capture stops with it. */
function toggleWatch(session) {
  state.watch = state.watch === session ? null : session;
  state.watchPanel = null;
  renderAgents(dataOf("status", {}) || {});
  watchSchedule();
  if (state.watch) pullWatch();
}
function closeWatch() {
  state.watch = null;
  state.watchPanel = null;
  watchSchedule();
}

/** The watch panel alone, on its own timer. Deliberately not part of the 8s snapshot
    poll: a terminal wants a couple of seconds to look alive, and re-rendering the
    whole tab that often would churn every other row to animate one panel. */
let watchTimer = null;
function watchSchedule() {
  clearInterval(watchTimer);
  // A hidden tab stops asking, so the lease lapses and the server stops capturing —
  // the console does not watch a terminal nobody is looking at.
  if (state.watch && !document.hidden) watchTimer = setInterval(pullWatch, 2000);
}
async function pullWatch() {
  const session = state.watch;
  if (!session) return;
  try {
    // The `watch=` parameter is the lease renewal; the response is the last capture
    // the scheduler took. Neither half of that blocks on tmux — see panes.watch().
    const r = await fetch(`/api/panel/watch?watch=${encodeURIComponent(session)}`,
      { headers: { Accept: "application/json" } });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const p = await r.json();
    if (state.watch !== session) return;         // closed or switched mid-flight
    state.watchPanel = p;
  } catch (e) {
    state.watchPanel = { ...(state.watchPanel || {}), error: e.message };
  }
  paintWatch();
}

/** Patch the open panel in place. textContent, not innerHTML: this is the most
    directly agent-authored string in the app and it never becomes markup. */
function paintWatch() {
  const pre = $("#watch-screen");
  if (!pre) return;
  const p = state.watchPanel || {};
  const text = (p.data || {})[state.watch];
  const keep = scrollOf(pre);
  if (text !== undefined) {
    pre.textContent = text;
    pre.classList.remove("is-waiting");
  }
  const age = $("#watch-age");
  if (age) age.textContent = watchAge(p);
  restoreScroll(pre, keep);
}

// One delegated listener: #agents is replaced wholesale on every render, per-row
// handlers would not be. The terminal button is a sibling of the row button rather
// than a child — buttons do not nest — so it is matched first and on its own.
$("#agents").addEventListener("click", (ev) => {
  const watch = ev.target.closest("[data-watch]");
  if (watch) return void toggleWatch(watch.dataset.watch);
  const copy = ev.target.closest("[data-copy]");
  if (copy) return void copyCmd(copy);
  const row = ev.target.closest("[data-agent]");
  if (!row) return;
  const key = row.dataset.agent;
  if (!state.expanded.delete(key)) state.expanded.add(key);
  renderAgents(dataOf("status", {}) || {});
});

// Escape backs out of whatever is open — the live terminal on the Agents tab, the
// planning pane on the Board tab — the way it closes everything else on a page.
document.addEventListener("keydown", (ev) => {
  if (ev.key !== "Escape") return;
  if (state.watch) toggleWatch(state.watch);
  else if (state.sel) closePane();
});

/** Copy the attach command. The clipboard API needs a secure context, which a console
    reached over http on a LAN address is not — so the command is on the page as
    selectable text either way and this only ever saves a gesture. */
async function copyCmd(btn) {
  const was = btn.textContent;
  try {
    await navigator.clipboard.writeText(btn.dataset.copy);
    btn.textContent = "Copied ✓";
  } catch {
    btn.textContent = "Select it →";
  }
  setTimeout(() => { btn.textContent = was; }, 2500);
}

/* ---------------- mail ----------------
   This tab used to say that mail had arrived and never what it said. `body` is in every
   row of the read and was drawn nowhere, and so were the routing and delivery fields
   beside it — who it was addressed to, which thread it belongs to, what it is a reply
   to, whether the recipient ever acknowledged it. All of it arrives on the 12s refresh
   already; none of it cost a new read to surface (gc-f73).

   A mail body is the most agent-authored string on this tab and the longest — protocol
   headers, shell transcripts, a refinery arguing its case at four kilobytes. It is
   escaped through esc() like everything else and pre-wrapped so the line breaks the
   author wrote survive, and it never touches a markup path. */

const unreadOf = (m) => !pick(m, ["read", "is_read"], false);
const mailKey = (m) => String(pick(m, ["id", "thread_id", "subject"], ""));
const mailBody = (m) => String(pick(m, ["body", "message", "text"], ""));

/** gt spells a mail's priority as a word, not as the number a bead carries — so this
    is its own map rather than a `p${n}` class, and anything unrecognised stays plain
    instead of colouring a row on a guess. */
const MAIL_PRIO = { critical: "p0", urgent: "p0", high: "p1", normal: "", low: "" };

/** The one line of the message worth putting on a collapsed row: the first line with
    anything on it. A peek, not a summary — which is honest only because the whole body
    is one tap or one Enter away underneath, and that expansion is its recovery path. */
function mailPeek(m) {
  const line = mailBody(m).split("\n").map((l) => l.trim()).find(Boolean) || "";
  return line.length > 160 ? `${line.slice(0, 159)}…` : line;
}

function mailDetail(m) {
  // Two fields about one event, and neither says much alone: "acked" without who, or a
  // name without a time. Joined they are the delivery receipt.
  const acked = [pick(m, ["delivery_acked_by"]), when(pick(m, ["delivery_acked_at"]))]
    .filter(Boolean).join(" · ");
  return prose("Message", mailBody(m))
    + detailGrid([
      ["From", pick(m, ["from", "sender", "from_address"]), "mono"],
      ["To", pick(m, ["to", "to_address", "recipient"]), "mono"],
      ["Reply to", pick(m, ["reply_to", "in_reply_to"]), "mono"],
      ["Thread", pick(m, ["thread_id"]), "mono"],
      ["Received", when(pick(m, MAIL_DATE)), ""],
      ["Read", unreadOf(m) ? "no" : "yes", ""],
      ["Priority", pick(m, ["priority"]), ""],
      ["Type", pick(m, ["type"]), ""],
      ["Delivery", pick(m, ["delivery_state"]), ""],
      ["Acknowledged", acked, "wrap"],
      // Set on mail a wisp raised on its way past. Not documented anywhere the console
      // can see, so it is reported as the flag it is rather than translated.
      ["Wisp", m.wisp ? "yes" : "", ""],
      ["Id", pick(m, ["id"]), "mono"],
    ]);
}

function mailRow(m) {
  const unread = unreadOf(m);
  const peek = mailPeek(m);
  const prio = String(pick(m, ["priority"], "")).toLowerCase();
  const cls = MAIL_PRIO[prio];
  return expandRow("mail", mailKey(m), {
    cls: unread ? "is-unread" : "",
    main: `
      <span class="title wrap">${esc(pick(m, ["subject", "title"], "(no subject)"))}</span>
      <span class="sub">
        <span>from ${esc(pick(m, ["from", "sender", "from_address"], "?"))}</span>
        <span>${esc(ago(pick(m, MAIL_DATE)))}</span>
        ${m.type ? `<span class="badge">${esc(m.type)}</span>` : ""}
        ${cls ? `<span class="badge ${cls}">${esc(prio)}</span>` : ""}
      </span>
      ${peek ? `<span class="mail-peek">${esc(peek)}</span>` : ""}`,
    side: unread ? '<span class="badge p1">unread</span>' : "",
    detail: mailDetail(m),
  });
}

function renderMail() {
  if (loadingOf("mail")) return void ($("#mail").innerHTML = SKEL);
  // Unread first — it beats newest-first when the two conflict — and newest-first
  // orders within each group.
  const dated = byNewest(dataOf("mail", []) || [], MAIL_DATE);
  const items = [...dated.filter(unreadOf), ...dated.filter((m) => !unreadOf(m))];
  paint("#mail", errNote("mail")
    + (items.length ? items.map(mailRow).join("") : empty("Inbox empty")));
}
expander("#mail", renderMail);

$("#m-send").onclick = async () => {
  const body = {
    to: $("#m-to").value.trim(),
    subject: $("#m-subject").value.trim(),
    message: $("#m-body").value.trim(),
    type: $("#m-type").value,
    priority: Number($("#m-priority").value),
  };
  const st = $("#m-status");
  if (!body.to || !body.subject || !body.message) { st.textContent = "to, subject and message are required"; return; }
  $("#m-send").disabled = true;
  st.textContent = "sending…";
  try {
    const r = await fetch("/api/mail", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const j = await r.json();
    if (j.ok) { st.textContent = "sent ✓"; $("#m-subject").value = ""; $("#m-body").value = ""; load(true); }
    else st.textContent = j.error || "send failed";
  } catch (e) { st.textContent = e.message; }
  finally { $("#m-send").disabled = false; setTimeout(() => (st.textContent = ""), 6000); }
};

/* voice dictation, where the browser supports it */
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const mic = $("#mic");
if (!SR) { mic.title = "Dictation unsupported here — use your keyboard's mic key"; }
else {
  let rec = null;
  mic.onclick = () => {
    if (rec) { rec.stop(); return; }
    rec = new SR();
    rec.continuous = true; rec.interimResults = true; rec.lang = navigator.language || "en-US";
    const base = $("#m-body").value;
    rec.onresult = (ev) => {
      let out = "";
      for (let i = ev.resultIndex; i < ev.results.length; i++) out += ev.results[i][0].transcript;
      $("#m-body").value = (base ? base + " " : "") + out;
    };
    rec.onend = () => { rec = null; mic.classList.remove("is-live"); };
    rec.onerror = () => { rec = null; mic.classList.remove("is-live"); };
    rec.start();
    mic.classList.add("is-live");
  };
}

/* ---------------- activity ---------------- */
function renderTrail() {
  if (loadingOf("trail")) return void ($("#trail").innerHTML = SKEL);
  const raw = dataOf("trail", []) || [];
  const items = byNewest(Array.isArray(raw) ? raw : (raw.items || raw.entries || []), TRAIL_DATE);
  $("#trail").innerHTML = errNote("trail") + (items.length ? items.map((t) => `
    <div class="row row-card">
      <div class="row-main">
        <div class="title wrap">${esc(pick(t, ["title", "message", "summary", "event", "action"], "(event)"))}</div>
        <div class="sub">
          ${pick(t, ["agent", "actor", "who"]) ? `<span>${esc(pick(t, ["agent", "actor", "who"]))}</span>` : ""}
          ${pick(t, ["rig"]) ? `<span>${esc(t.rig)}</span>` : ""}
          ${pick(t, ["id"]) ? `<span class="mono">${esc(t.id)}</span>` : ""}
          <span>${esc(ago(pick(t, TRAIL_DATE)))}</span>
        </div>
      </div>
    </div>`).join("") : empty("No recent activity"));
}

/* ---------------- boot ---------------- */
["#rigs", "#escalations", "#prio", "#changelog", "#flight", "#queue", "#convoys", "#work", "#agents",
  "#mail", "#trail", "#epics", "#blocked", "#backlog-flight", "#closed", "#backlog-rigs",
  "#backlog-status", "#backlog-type", "#board"]
  .forEach((s) => ($(s).innerHTML = '<div class="skeleton"></div><div class="skeleton"></div>'));
load(true);
schedule();
