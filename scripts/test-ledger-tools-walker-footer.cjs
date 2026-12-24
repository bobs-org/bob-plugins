// Walker footer's w panel: queue counts, validated positions, clear states,
// work-log detail, host routing, and parity with the dashboard lane badges.
const assert = require("node:assert/strict");
const Module = require("node:module");
const test = require("node:test");

class TestPlugin {
  constructor(app) {
    this.app = app;
  }

  addCommand() {}
  registerEditorExtension() {}
  registerEvent() {}
  registerMarkdownCodeBlockProcessor() {}
  registerInterval(handle) {
    return handle;
  }
}

class TestMarkdownView {}

class TestElement {
  constructor(tag = "div", className = "") {
    this.tagName = tag;
    this.text = "";
    this.children = [];
    this.attrs = {};
    this.handlers = {};
    this.classes = new Set(String(className).split(/\s+/).filter(Boolean));
    this.classList = {
      add: (name) => this.classes.add(name),
      remove: (name) => this.classes.delete(name),
      contains: (name) => this.classes.has(name),
    };
    this.clientWidth = 0;
    this.scrollWidth = 0;
  }

  createEl(tag, options = {}) {
    const child = new TestElement(tag, options.cls || "");
    this.children.push(child);
    return child;
  }

  empty() {
    this.text = "";
    this.children = [];
  }

  setText(value) {
    this.text = String(value == null ? "" : value);
    this.children = [];
  }

  setAttribute(name, value) {
    this.attrs[name] = String(value);
  }

  removeAttribute(name) {
    delete this.attrs[name];
  }

  addEventListener(name, callback) {
    this.handlers[name] = callback;
  }
}

const originalLoad = Module._load;
Module._load = function loadWithObsidianStubs(request, parent, isMain) {
  if (request === "obsidian") {
    return {
      MarkdownView: TestMarkdownView,
      Notice: class {},
      Platform: { isDesktopApp: true },
      Plugin: TestPlugin,
      normalizePath: (value) => value,
      parseYaml: (text) => JSON.parse(text),
    };
  }
  if (request === "@codemirror/state") {
    return { Prec: { highest: (value) => value } };
  }
  if (request === "@codemirror/view") {
    return {
      EditorView: { updateListener: { of: (listener) => ({ listener }) } },
      keymap: { of: (value) => value },
    };
  }
  return originalLoad.call(this, request, parent, isMain);
};

const LedgerToolsPlugin = require("../plugins/bob-ledger-tools/main.js");
const { helpers } = LedgerToolsPlugin;
Module._load = originalLoad;

const {
  dashboardLaneBadgeModel,
  dashboardLaneBudgetFromTasks,
  defaultPlanCaps,
  freshnessFooterFit,
  freshnessFooterHiddenView,
  freshnessFooterPaint,
  laneWalkQueueFromTasks,
  laneWalkerFooterCapFor,
  laneWalkerFooterGroups,
  laneWalkerFooterOverLanes,
  laneWalkerFooterReadLatestWorkLog,
  laneWalkerFooterView,
  walkerFooterPushLaneAttention,
  linksWalkerFooterActivate,
  linksWalkerFooterLabel,
  linksWalkerFooterRequest,
  linksWalkerFooterStripNavGlyphs,
  linksWalkerFooterView,
  walkerFooterClearView,
  walkerFooterReviewView,
  walkerFooterPushReviewAttention,
  walkerFooterPushBankAttention,
  walkerFooterWalkMode,
  readyBadgeModel,
  readyBudgetFromTasks,
  bankWalkBuildEntries,
  bankWalkLocate,
  bankWalkPlan,
  bankWalkerFooterView,
  todayWalkerFooterView,
  todayWalkerFooterRequest,
  todayWalkerFooterSubscribeThemes,
  bankWalkerFooterMeterFromReport,
  bankWalkerFooterArm,
  bankWalkerFooterActivate,
  bankWalkerFooterRequest,
  bankWalkerFooterTakeMeter,
  bankWalkerFooterRequestList,
  bankWalkerFooterCachedList,
  bankWalkerFooterListCacheKey,
  bankCacheKey,
  bankBuildArgs,
  walkerFooterOverlayIsCabinets,
  walkerFooterOverlayPaint,
  walkerFooterOverlayPaintText,
  walkerFooterOverlayNudge,
  walkerFooterOverlayFit,
} = helpers;

const DAY = new Date(2026, 9, 28);
const DAY_TEXT = "2026-10-28";

class OverlayNode {
  constructor(doc, text = "") {
    this.ownerDocument = doc;
    this.childNodes = [];
    this.ownText = text;
    this.className = "";
    this.attrs = {};
    this.parentNode = null;
    this.classList = {
      add: (name) => {
        const names = new Set(this.className.split(/\s+/).filter(Boolean));
        names.add(name);
        this.className = [...names].join(" ");
      },
      remove: (name) => {
        this.className = this.className.split(/\s+/).filter((value) => value && value !== name).join(" ");
      },
      contains: (name) => this.className.split(/\s+/).includes(name),
    };
  }
  appendChild(node) {
    node.parentNode = this;
    this.childNodes.push(node);
    return node;
  }
  setAttribute(name, value) { this.attrs[name] = String(value); }
  getAttribute(name) { return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null; }
  removeAttribute(name) { delete this.attrs[name]; }
  get textContent() { return this.ownText + this.childNodes.map((node) => node.textContent).join(""); }
  set textContent(value) { this.ownText = String(value); this.childNodes = []; }
  matches(selector) {
    if (selector.startsWith(".")) return this.className.split(/\s+/).includes(selector.slice(1));
    const attr = /^\[([\w-]+)(?:=['"]([^'"]*)['"])?\]$/.exec(selector);
    if (attr) {
      const actual = this.getAttribute(attr[1]);
      if (actual === null) return false;
      return attr[2] === undefined || actual === attr[2];
    }
    return false;
  }
  querySelectorAll(selector) {
    const result = [];
    const visit = (node) => {
      for (const child of node.childNodes || []) {
        if (child.matches?.(selector)) result.push(child);
        visit(child);
      }
    };
    visit(this);
    return result;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
}

function overlayTree() {
  const doc = {};
  doc.createElement = () => new OverlayNode(doc);
  doc.createTextNode = (text) => new OverlayNode(doc, text);
  return new OverlayNode(doc);
}

function visualOverlayText(overlay) {
  return overlay.childNodes
    .filter((node) => !String(node.className || "").includes("bob-walker-footer-overlay-announce"))
    .map((node) => node.textContent)
    .join("")
    .replace(/\s+/g, " ")
    .trim();
}

const TODAY_CABINETS_TEXT = "▤ Cabinets   [-] no other cabinets   0 Properties ▸ · 1 Albums ▸ · 2 Notebooks ▸   esc";
const TODAY_CABINETS_PAYLOAD = {
  kind: "cabinets",
  label: "▤ Cabinets",
  lead: { key: "-", verb: "no other cabinets", noun: "", muted: true },
  chips: [
    { key: "0", noun: "Properties", state: "closed", target: null, role: "properties" },
    { key: "1", noun: "Albums", state: "closed", target: null, role: "rung" },
    { key: "2", noun: "Notebooks", state: "closed", target: null, role: "rung" },
  ],
  cancel: "esc",
  text: TODAY_CABINETS_TEXT,
  announce: "Cabinets. Minus: no other cabinets. 0 Properties, closed. 1 Albums, closed. 2 Notebooks, closed. Escape cancels.",
};

test("the armed cabinet payload shows the -0 prefix, bottom-up rungs, and resolver lead", () => {
  assert.equal(walkerFooterOverlayIsCabinets(TODAY_CABINETS_PAYLOAD), true);
  assert.equal(TODAY_CABINETS_PAYLOAD.text, TODAY_CABINETS_TEXT);
  assert.equal(walkerFooterOverlayIsCabinets("ordinary footer text"), false);
});

test("string payloads still render as plain text", () => {
  const overlay = overlayTree();
  assert.equal(walkerFooterOverlayPaintText(overlay, "ordinary footer text"), false);
  assert.equal(overlay.textContent, "ordinary footer text");
  assert.equal(overlay.attrs["aria-label"], "ordinary footer text");
});

test("cabinet footer overlay paints chips, targets, and a dedicated nudge slot", () => {
  const overlay = overlayTree();
  const payload = {
    kind: "cabinets",
    label: "▤ Cabinets",
    lead: { key: "-", verb: "open", noun: "Albums", muted: false },
    chips: [
      { key: "0", noun: "Properties", state: "closed", target: null, role: "properties" },
      { key: "1", noun: "Prose", state: "open", target: null, role: "rung" },
      { key: "2", noun: "Albums", state: "closed", target: "open", role: "rung" },
    ],
    cancel: "esc",
    text: "▤ Cabinets   [-] open Albums   0 Properties ▸ │ 1 Prose ▾ · ⟨2 Albums ▸⟩   esc",
    announce: "Cabinets. Minus opens Albums. 0 Properties, closed. 1 Prose, open. 2 Albums, closed. Escape cancels.",
  };
  assert.equal(walkerFooterOverlayPaint(overlay, payload), true);
  assert.equal(overlay.attrs["aria-label"], payload.text);
  assert.equal(overlay.attrs["data-cabinets-preview"], "true");
  const lead = overlay.querySelector(".bob-walker-footer-overlay-lead");
  assert.equal(lead.querySelector(".bob-walker-footer-overlay-key").textContent, "-");
  assert.equal(lead.querySelector(".bob-walker-footer-overlay-verb").textContent, "open");
  assert.equal(lead.querySelector(".bob-walker-footer-overlay-lead-noun").textContent, "Albums");
  const chips = overlay.querySelectorAll(".bob-walker-footer-overlay-chip");
  assert.equal(chips.length, 3);
  assert.equal(chips[0].attrs["data-role"], "properties");
  assert.equal(chips[0].attrs["data-state"], "closed");
  assert.equal(chips[0].classList.contains("bob-walker-footer-overlay-divider"), true);
  assert.equal(chips[1].attrs["data-state"], "open");
  assert.equal(chips[2].attrs["data-target"], "open");
  assert.equal(overlay.querySelector(".bob-walker-footer-overlay-announce").textContent, payload.announce);
  const plugin = {
    freshnessStatusEl: {
      querySelector: (selector) => selector === ".bob-walker-footer-overlay" ? overlay : null,
    },
  };
  assert.equal(walkerFooterOverlayNudge(plugin, "Choose 0–2"), true);
  assert.equal(overlay.querySelector(".bob-walker-footer-overlay-nudge").textContent, "Choose 0–2");
});

test("the armed payload paints its resolver lead before the numbered chips", () => {
  const overlay = overlayTree();
  assert.equal(walkerFooterOverlayPaintText(overlay, TODAY_CABINETS_PAYLOAD), true);
  assert.equal(overlay.attrs["aria-label"], TODAY_CABINETS_TEXT);
  assert.ok(overlay.querySelector(".bob-walker-footer-overlay-lead"));
  assert.equal(visualOverlayText(overlay), "▤ Cabinets - no other cabinets 0 Properties 1 Albums ▸ 2 Notebooks ▸ esc");
});

test("cabinet footer overlay fits the window's room and sheds esc before nouns truncate", () => {
  const fitted = (layout) => {
    const classes = new Set(["bob-walker-footer-overlay"]);
    const nouns = layout.nouns.map(([scrollWidth, clientWidth]) => ({ scrollWidth, clientWidth }));
    const overlay = {
      classList: { add: (name) => classes.add(name), remove: (name) => classes.delete(name), contains: (name) => classes.has(name) },
      style: {},
      ownerDocument: { defaultView: { innerWidth: layout.viewport } },
      getBoundingClientRect: () => ({ width: layout.overlayWidth }),
      scrollWidth: layout.scrollWidth,
      clientWidth: layout.clientWidth,
      querySelectorAll: () => nouns,
    };
    const bar = { getBoundingClientRect: () => ({ width: layout.barWidth }) };
    const host = layout.statusBar ? { closest: () => bar, parentElement: bar } : null;
    const cramped = walkerFooterOverlayFit(overlay, host);
    return { cramped, shed: classes.has("bob-walker-footer-overlay-shed"), maxWidth: overlay.style.maxWidth };
  };
  // 420 px window: the bar's siblings take 204 px, so the overlay is capped
  // at the rest and, with nouns now truncating, sheds esc.
  assert.deepEqual(fitted({ statusBar: true, viewport: 420, barWidth: 618, overlayWidth: 414,
    scrollWidth: 208, clientWidth: 208, nouns: [[43, 12], [62, 14]] }), { cramped: true, shed: true, maxWidth: "208px" });
  // A wide window leaves every part whole: capped, but nothing sheds.
  assert.deepEqual(fitted({ statusBar: true, viewport: 1400, barWidth: 628, overlayWidth: 423,
    scrollWidth: 423, clientWidth: 423, nouns: [[43, 43], [62, 62]] }), { cramped: false, shed: false, maxWidth: "1187px" });
  // A fallback strip keeps its own width and sheds when its parts overflow it.
  assert.deepEqual(fitted({ statusBar: false, viewport: 420, barWidth: 0, overlayWidth: 400,
    scrollWidth: 430, clientWidth: 400, nouns: [[43, 43]] }), { cramped: true, shed: true, maxWidth: "" });
});

test("the lead never sheds, and cancel sheds first", () => {
  const overlay = overlayTree();
  walkerFooterOverlayPaint(overlay, {
    kind: "cabinets",
    label: "▤ Cabinets",
    lead: { key: "-", verb: "open", noun: "Albums", muted: false },
    chips: [
      { key: "0", noun: "Properties", state: "closed", target: null, role: "properties" },
      { key: "1", noun: "Albums", state: "closed", target: "open", role: "rung" },
    ],
    cancel: "esc",
    text: "lead",
    announce: "announce",
  });
  overlay.scrollWidth = 400;
  overlay.clientWidth = 200;
  overlay.style = {};
  overlay.getBoundingClientRect = () => ({ width: 200 });
  const cramped = walkerFooterOverlayFit(overlay);
  assert.equal(cramped, true);
  assert.equal(overlay.classList.contains("bob-walker-footer-overlay-shed"), true);
  const lead = overlay.querySelector(".bob-walker-footer-overlay-lead");
  assert.ok(lead);
  assert.equal(lead.querySelector(".bob-walker-footer-overlay-verb").textContent, "open");
  assert.ok(overlay.querySelector(".bob-walker-footer-overlay-cancel"));
  assert.equal(overlay.querySelectorAll(".bob-walker-footer-overlay-noun").length, 2);
});

function entry(lane, path, lineNumber, overrides = {}) {
  return {
    key: `${path}:${lineNumber + 1}`,
    path,
    line: lineNumber + 1,
    lineNumber,
    originalMarkdown: `- [ ] #task ${lane} task`,
    text: `${lane} task`,
    created: null,
    lane,
    rank: 1,
    total: 1,
    laneRank: 1,
    laneTotal: 1,
    ...overrides,
  };
}

function snapshot(entries, counts = {}, date = DAY_TEXT) {
  return {
    available: true,
    date,
    entries,
    counts: {
      pending: 0,
      next: 0,
      ready: 0,
      total: entries.length,
      todayPending: 0,
      todayNext: 0,
      todayReady: 0,
      reviewReady: 0,
      ...counts,
    },
  };
}

function task(overrides = {}) {
  return {
    status: { type: "TODO", name: "Todo", symbol: " " },
    tags: ["#task"],
    path: "notes/a.md",
    lineNumber: 0,
    blockLink: " ^a1",
    originalMarkdown: "- [ ] #task body",
    description: "body",
    isBlocked: () => false,
    ...overrides,
  };
}

function pendingTask(overrides = {}) {
  return task({
    status: { type: "IN_PROGRESS", name: "In Progress", symbol: "/" },
    ...overrides,
  });
}

function nextTask(overrides = {}) {
  return task({
    status: { type: "ON_HOLD", name: "Next", symbol: "*" },
    ...overrides,
  });
}

function deepText(node) {
  if (!node) return "";
  return String(node.text || "") + (node.children || []).map(deepText).join("");
}

test("off-row panel shows lane membership, over-cap counts, and the Today meter", () => {
  const entries = [
    entry("pending", "notes/a.md", 0, { rank: 1, total: 3, laneRank: 1, laneTotal: 2 }),
    entry("pending", "notes/a.md", 4, { rank: 2, total: 3, laneRank: 2, laneTotal: 2 }),
    entry("ready", "notes/b.md", 1, { rank: 3, total: 3, laneRank: 1, laneTotal: 1 }),
  ];
  const view = laneWalkerFooterView(
    snapshot(entries, { pending: 2, ready: 1, total: 3, todayNext: 2 }),
    { caps: { maxPending: 1, maxNext: 4, maxReady: 9 } },
  );

  assert.equal(view.visible, true);
  assert.equal(view.panel, "lanes");
  assert.equal(view.dueText, "Lanes 3");
  assert.equal(view.contextText, "]] next");
  assert.equal(view.meterText, "TODAY 2");
  assert.deepEqual(view.groups, [
    { key: "pending", label: "WIP", count: "2/1", over: true },
    { key: "next", label: "NEXT", count: "0", over: false },
    { key: "ready", label: "READY", count: "1", over: false },
  ]);
  assert.match(view.tooltip, /WIP 2 of 1 \(over\)/);
  assert.match(view.tooltip, /NEXT 0 of 4/);
  assert.match(view.tooltip, /TODAY 2 already planned/);
});

test("validated row shows its lane rank, answer hint, and newest Work Log age", () => {
  const sourceLines = [
    "- [*] #task next task",
    "  - 🛠️ **WORK LOG**",
    "    - *2026-10-27 14:15* — shipped the patch",
  ];
  const next = entry("next", "notes/a.md", 0, {
    originalMarkdown: sourceLines[0],
    rank: 1,
    total: 1,
    laneRank: 1,
    laneTotal: 1,
  });
  const workLog = laneWalkerFooterReadLatestWorkLog(sourceLines, 0);
  const view = laneWalkerFooterView(
    snapshot([next], { next: 1, total: 1 }),
    {
      caps: { maxPending: 10, maxNext: 15, maxReady: 100 },
      cursor: { path: "notes/a.md", line0: 0, sourceLine: sourceLines[0] },
      workLog,
    },
  );

  assert.deepEqual(workLog, {
    date: "2026-10-27",
    time: "14:15",
    summary: "shipped the patch",
  });
  assert.equal(view.dueText, "Lanes 1/1");
  assert.equal(view.contextText, "NEXT 1/1");
  assert.equal(view.detailText, "worked yesterday");
  assert.equal(view.hintText, "Alt+N release");
  assert.equal(view.current.lane, "next");
  assert.match(view.tooltip, /🛠️ Oct 27 14:15 — shipped the patch/);
});

test("READY rows hint Alt+N next and stale or invalid rows never get a position", () => {
  const row = entry("ready", "notes/a.md", 3, {
    originalMarkdown: "- [ ] #task ready",
    rank: 2,
    total: 2,
    laneRank: 1,
    laneTotal: 1,
  });
  const queue = snapshot(
    [
      entry("pending", "notes/a.md", 0, { rank: 1, total: 2, laneRank: 1, laneTotal: 1 }),
      row,
    ],
    { pending: 1, ready: 1, total: 2 },
  );
  const cursor = { path: "notes/a.md", line0: 3, sourceLine: row.originalMarkdown };
  const view = laneWalkerFooterView(queue, { cursor });
  assert.equal(view.dueText, "Lanes 2/2");
  assert.equal(view.contextText, "READY 1/1");
  assert.equal(view.hintText, "Alt+N next");

  const stale = laneWalkerFooterView(queue, {
    cursor: { ...cursor, sourceLine: "- [ ] #task different" },
  });
  assert.equal(stale.current, null);
  assert.equal(stale.dueText, "Lanes 2");
  assert.equal(stale.contextText, "]] next");

  const invalidRank = laneWalkerFooterView(
    snapshot([entry("ready", "notes/a.md", 3, {
      originalMarkdown: row.originalMarkdown,
      rank: 0,
      total: 1,
      laneRank: 1,
      laneTotal: 1,
    })], { ready: 1, total: 1 }),
    { cursor: { path: "notes/a.md", line0: 3, sourceLine: row.originalMarkdown } },
  );
  assert.equal(invalidRank.current, null);
  assert.equal(invalidRank.dueText, "Lanes 1");
});

test("clear states distinguish Today, review, no work, and unavailable data", () => {
  const today = laneWalkerFooterView(
    snapshot([], { todayPending: 2, todayReady: 1 }),
  );
  assert.equal(today.visible, true);
  assert.equal(today.dueText, "Lanes clear");
  assert.equal(today.meterText, "TODAY 3");

  const review = laneWalkerFooterView(
    snapshot([], { todayNext: 1, reviewReady: 2 }),
  );
  assert.equal(review.dueText, "Lanes clear");
  assert.equal(review.groupsText, "NEW/ROTTEN 2");
  assert.match(review.tooltip, /^NEW\/ROTTEN 2 wait in \]s$/m);
  assert.equal(review.meterText, "TODAY 1");
  assert.equal(review.hintText, "]s walks NEW and ROTTEN");

  const none = laneWalkerFooterView(snapshot([]));
  assert.equal(none.visible, true);
  assert.equal(none.dueText, "No Pending, Next, or Ready tasks");
  assert.equal(none.meterText, "");

  assert.equal(
    laneWalkerFooterView({ available: false, reason: "today" }).visible,
    false,
  );
});

test("work-log parser refuses ambiguous markers and malformed newest entries", () => {
  assert.equal(
    laneWalkerFooterReadLatestWorkLog(
      [
        "- [ ] #task body",
        "  - 🛠️ **WORK LOG**",
        "    - *2026-10-27* — first",
        "  - **Work log:**",
      ],
      0,
    ),
    null,
  );
  assert.equal(
    laneWalkerFooterReadLatestWorkLog(
      ["- [ ] #task body", "  - 🛠️ **WORK LOG**", "    - broken newest entry"],
      0,
    ),
    null,
  );
});

test("footer lane counts match the existing dashboard badges and TODAY exclusions", () => {
  const tasks = [
    pendingTask({ path: "notes/p.md", tags: ["#task"], description: "pending" }),
    pendingTask({ path: "notes/p2.md", tags: ["#task"], description: "pending two" }),
    pendingTask({ path: "notes/pt.md", tags: ["#task", "#today"], description: "pending today" }),
    nextTask({ path: "notes/n.md", tags: ["#task"], description: "next" }),
    nextTask({ path: "notes/n2.md", tags: ["#task"], description: "next two" }),
    nextTask({ path: "notes/nt.md", tags: ["#task", "#today"], description: "next today" }),
    task({ path: "notes/r.md", tags: ["#task"], description: "ready" }),
    task({ path: "notes/r2.md", tags: ["#task"], description: "ready two" }),
    task({ path: "notes/rt.md", tags: ["#task", "#today"], description: "ready today" }),
    task({ path: "notes/review.md", tags: ["#task", "#review"], description: "ready review" }),
  ];
  const caps = { ...defaultPlanCaps(), maxPending: 1, maxNext: 1, maxReady: 1 };
  const isToday = (item) => item.tags.includes("#today");
  const isReview = (item) => item.tags.includes("#review");
  const queue = laneWalkQueueFromTasks(tasks, DAY, isToday, {
    isReviewBucket: isReview,
  });
  const pendingBadge = dashboardLaneBadgeModel(
    dashboardLaneBudgetFromTasks(tasks, DAY, caps, "pending", isToday),
    "pending",
  );
  const nextBadge = dashboardLaneBadgeModel(
    dashboardLaneBudgetFromTasks(tasks, DAY, caps, "next", isToday),
    "next",
  );
  const readyBadge = readyBadgeModel(
    readyBudgetFromTasks(tasks, DAY, caps, isToday, isReview),
  );
  const view = laneWalkerFooterView(
    { available: true, date: DAY_TEXT, entries: queue.entries, counts: queue.counts },
    { caps },
  );

  assert.equal(queue.counts.pending, pendingBadge.section);
  assert.equal(queue.counts.next, nextBadge.section);
  assert.equal(queue.counts.ready, readyBadge.count);
  assert.deepEqual(
    view.groups.map(({ key, count }) => [key, count]),
    [
      ["pending", `${pendingBadge.section}/${pendingBadge.cap}`],
      ["next", `${nextBadge.section}/${nextBadge.cap}`],
      ["ready", `${readyBadge.count}/${readyBadge.cap}`],
    ],
  );
  assert.equal(queue.counts.todayPending, 1);
  assert.equal(queue.counts.todayNext, 1);
  assert.equal(queue.counts.todayReady, 1);
  assert.equal(queue.counts.reviewReady, 1);
});

test("painter marks the lane panel and uses the lane icon and hue", () => {
  const queue = snapshot(
    [entry("ready", "notes/a.md", 0, { originalMarkdown: "- [ ] #task ready" })],
    { ready: 1, total: 1 },
  );
  const view = laneWalkerFooterView(queue, {
    cursor: { path: "notes/a.md", line0: 0, sourceLine: "- [ ] #task ready" },
  });
  const host = new TestElement("div");
  const parts = freshnessFooterPaint(host, view);

  assert.equal(parts.icon.text, "≡");
  assert.equal(parts.context.attrs["data-review-tier"], "ready");
  assert.equal(host.classList.contains("bob-freshness-lanes"), true);
  assert.match(deepText(host), /Lanes 1\/1/);
});

test("status button repeats the persisted w walk and does not change the mode", () => {
  const queue = snapshot(
    [entry("next", "notes/a.md", 0, { originalMarkdown: "- [*] #task next" })],
    { next: 1, total: 1 },
  );
  const calls = [];
  const plugin = Object.create(LedgerToolsPlugin.prototype);
  plugin.app = {
    commands: {
      commands: { "bob-navigation-hotkeys:repeat-next-bracket-walk": {} },
      executeCommandById: (id) => calls.push(id),
    },
  };
  plugin.dependencyNavApi = () => ({
    walkMode: { version: 1, current: () => "w" },
  });
  plugin.laneWalkApi = () => ({ version: 2, queue: () => queue });
  plugin.freshnessFooterCursor = () => ({
    path: "notes/a.md",
    line0: 0,
    sourceLine: "- [*] #task next",
  });
  plugin.freshnessStatusEl = new TestElement("div");
  plugin.updateFreshnessStatusBar();

  assert.equal(plugin.freshnessFooterLastView.panel, "lanes");
  assert.equal(plugin.freshnessFooterLastView.dueText, "Lanes 1/1");
  plugin.freshnessStatusClicked();
  assert.deepEqual(calls, ["bob-navigation-hotkeys:repeat-next-bracket-walk"]);
});

test("links panel shows resolved destinations, dashed create targets, and safe clear states", () => {
  const both = linksWalkerFooterView({
    ok: true,
    prev: {
      text: "prev",
      target: "2026/20261111",
      path: "2026/20261111.md",
      exists: true,
    },
    next: {
      text: "next",
      target: "2026/20261113",
      path: "2026/20261113.md",
      exists: true,
    },
  });
  assert.equal(both.visible, true);
  assert.equal(both.panel, "links");
  assert.equal(both.glyph, "⇄");
  assert.equal(both.linkPrev.text, "‹ Wed Nov 11");
  assert.equal(both.linkNext.text, "Fri Nov 13 ›");
  assert.match(both.tooltip, /2026\/20261111\.md/);

  const duplicateBasenames = linksWalkerFooterView({
    ok: true,
    prev: {
      text: "prev",
      target: "areas/20261111",
      path: "areas/20261111.md",
      exists: true,
    },
    next: {
      text: "next",
      target: "projects/20261111",
      path: "projects/20261111.md",
      exists: true,
    },
  });
  assert.match(duplicateBasenames.linkPrev.text, /areas\/Wed Nov 11/);
  assert.match(duplicateBasenames.linkNext.text, /projects\/Wed Nov 11/);

  const missing = linksWalkerFooterView({
    ok: true,
    prev: null,
    next: {
      text: "W47 ›",
      target: "2026/2026-W47",
      path: "2026/2026-W47.md",
      exists: false,
      state: "creatable",
    },
  });
  assert.equal(missing.linkState, "next-only");
  assert.equal(missing.linkNext.text, "W47+ ›");
  assert.equal(missing.linkNext.createEligible, true);
  assert.match(missing.linkNext.tooltip, /No W47 note yet — \]\] creates it/);
  assert.equal(missing.linkStatusText, "no prev");

  const empty = linksWalkerFooterView({ ok: true, prev: null, next: null });
  assert.equal(empty.linkState, "empty");
  assert.equal(empty.linkStatusText, "no ‹ / › links in this note");
  const openNote = linksWalkerFooterView(null, { state: "open-note" });
  assert.equal(openNote.linkStatusText, "open a note");
  const unavailable = linksWalkerFooterView(null, { state: "unavailable" });
  assert.equal(unavailable.linkStatusText, "links unavailable");
});

test("links panel painter exposes safe direction buttons and dashed creation state", () => {
  const host = new TestElement("div");
  const view = linksWalkerFooterView({
    ok: true,
    prev: null,
    next: {
      text: "W47 ›",
      target: "2026/2026-W47",
      path: "2026/2026-W47.md",
      exists: false,
      state: "creatable",
    },
  });
  const parts = freshnessFooterPaint(host, view);
  assert.equal(parts.button.children[0].text, "⇄");
  assert.equal(parts.linkNext.tagName, "button");
  assert.equal(parts.linkNext.attrs.type, "button");
  assert.equal(parts.linkNext.attrs["data-walk-link-direction"], "next");
  assert.equal(parts.linkNext.disabled, false);
  assert.equal(parts.linkNext.classList.contains("bob-freshness-link-create"), true);
  assert.equal(parts.linkPrev.attrs.hidden, "hidden");
  assert.equal(host.classList.contains("bob-freshness-links"), true);
  assert.match(deepText(host), /W47\+ ›/);
  assert.doesNotMatch(deepText(host), /<script>/);
});

function createLinkFooterHarness({ mode = "n", content = "[[target|next]]" } = {}) {
  const state = { mode, content, path: "notes/source.md" };
  const view = new TestMarkdownView();
  view.file = { path: state.path, extension: "md" };
  view.editor = {
    getValue: () => state.content,
    cm: { state: { doc: {} } },
  };
  const calls = [];
  const commands = {
    commands: {
      "bob-navigation-hotkeys:repeat-next-bracket-walk": {},
      "bob-navigation-hotkeys:open-prev-link": {},
      "bob-navigation-hotkeys:open-next-link": {},
      "bob-navigation-hotkeys:open-prev-group-link": {},
      "bob-navigation-hotkeys:open-next-group-link": {},
    },
    executeCommandById: (id) => calls.push(id),
  };
  const plugin = Object.create(LedgerToolsPlugin.prototype);
  plugin.app = {
    workspace: { getActiveViewOfType: () => view },
    commands,
  };
  plugin.dependencyNavApi = () => ({
    walkMode: {
      version: 2,
      current: () => state.mode,
      links: ({ path, content: source }) => ({
        ok: true,
        prev: null,
        next: {
          text: "next",
          target: source.includes("changed") ? "changed" : "target",
          path: source.includes("changed") ? "changed.md" : "target.md",
          exists: true,
        },
        path,
      }),
    },
  });
  plugin.freshnessStatusEl = new TestElement("div");
  return { plugin, state, view, calls };
}

test("async link preview paints only for the still-selected mode and editor revision", async () => {
  const { plugin, state } = createLinkFooterHarness();
  let resolvePreview;
  plugin.dependencyNavApi = () => ({
    walkMode: {
      version: 2,
      current: () => state.mode,
      links: () => new Promise((resolve) => { resolvePreview = resolve; }),
    },
  });
  linksWalkerFooterRequest(plugin);
  await Promise.resolve();
  assert.equal(typeof resolvePreview, "function");
  state.mode = "w";
  resolvePreview({
    ok: true,
    prev: null,
    next: { text: "next", target: "target", path: "target.md", exists: true },
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.notEqual(plugin.freshnessFooterLastView?.panel, "links");

  state.mode = "n";
  plugin.linkWalkerFooterGeneration = 0;
  let resolveSecond;
  plugin.dependencyNavApi = () => ({
    walkMode: {
      version: 2,
      current: () => state.mode,
      links: () => new Promise((resolve) => { resolveSecond = resolve; }),
    },
  });
  linksWalkerFooterRequest(plugin);
  await Promise.resolve();
  state.content = "[[changed|next]]";
  resolveSecond({
    ok: true,
    prev: null,
    next: { text: "next", target: "target", path: "target.md", exists: true },
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.notEqual(plugin.freshnessFooterLastView?.panel, "links");
});

function groupStop(overrides = {}) {
  return {
    text: "« W46",
    target: "2026/20261109",
    path: "2026/20261109.md",
    exists: true,
    state: "exists",
    groupLabel: "W46",
    landingLabel: "Mon Nov 9",
    shortLabel: "W46",
    wraps: false,
    source: "calendar",
    ...overrides,
  };
}

test("links panel group arms, context, and hints match the footer table", () => {
  const daily = linksWalkerFooterView({
    ok: true,
    prev: { text: "prev", target: "2026/20261120", path: "2026/20261120.md", exists: true },
    next: { text: "next", target: "2026/20261122", path: "2026/20261122.md", exists: false, state: "creatable" },
    prevGroup: groupStop(),
    nextGroup: groupStop({
      text: "W48 »",
      target: "2026/20261123",
      path: "2026/20261123.md",
      exists: false,
      state: "creatable",
      createEligible: true,
      groupLabel: "W48",
      landingLabel: "Mon Nov 23",
      shortLabel: "W48",
    }),
    group: {
      noun: "day",
      label: "W47",
      shortLabel: "W47",
      position: 6,
      size: 7,
      atStart: false,
      atEnd: false,
      enteringNext: "W48",
      enteringPrev: "W46",
    },
  });
  assert.equal(daily.contextText, "W47 6/7");
  assert.equal(daily.linkGroupPrev.text, "W46", "the painted skip mark replaces «");
  assert.equal(daily.linkPrev.text, "‹ Fri Nov 20");
  assert.equal(daily.linkNext.text, "Sun Nov 22+ ›");
  assert.equal(daily.linkGroupNext.text, "W48+");
  assert.equal(daily.linkGroupNext.label, "W48+");
  assert.equal(daily.linkGroupNext.createEligible, true);
  assert.equal(daily.hintText, "]} next week");

  const week = linksWalkerFooterView({
    ok: true,
    prev: { text: "W29", target: "2026/2026-W29", path: "2026/2026-W29.md", exists: true },
    next: { text: "W31", target: "2026/2026-W31", path: "2026/2026-W31.md", exists: true },
    prevGroup: groupStop({
      shortLabel: "Q2", groupLabel: "Q2", landingLabel: "W14",
      target: "2026/2026-W14", path: "2026/2026-W14.md",
    }),
    nextGroup: groupStop({
      shortLabel: "Q4", groupLabel: "Q4", landingLabel: "W40",
      target: "2026/2026-W40", path: "2026/2026-W40.md",
      text: "Q4 »",
    }),
    group: {
      noun: "week", label: "Q3", shortLabel: "Q3",
      position: 4, size: 13, atStart: false, atEnd: false,
    },
  });
  assert.equal(week.contextText, "Q3 4/13");
  assert.equal(week.linkGroupPrev.text, "Q2");
  assert.equal(week.linkGroupNext.text, "Q4");
  assert.equal(week.hintText, "]} next quarter");

  const quarter = linksWalkerFooterView({
    ok: true,
    prev: { text: "Q3", target: "2026/2026-Q3", path: "2026/2026-Q3.md", exists: true },
    next: { text: "2027-Q1", target: "2027/2027-Q1", path: "2027/2027-Q1.md", exists: true },
    prevGroup: groupStop({
      shortLabel: "2025", groupLabel: "2025", landingLabel: "Q1",
      target: "2025/2025-Q1", path: "2025/2025-Q1.md",
      exists: false, state: "ghost", ghostReason: "2025-Q1 is before Bob's period notes began — navigation never creates it",
    }),
    nextGroup: groupStop({
      shortLabel: "2027", groupLabel: "2027", landingLabel: "Q1",
      target: "2027/2027-Q1", path: "2027/2027-Q1.md", text: "2027 »",
    }),
    group: {
      noun: "quarter", label: "2026", shortLabel: "2026",
      position: 4, size: 4, atStart: false, atEnd: true, enteringNext: "2027",
    },
  });
  assert.equal(quarter.contextText, "2026 4/4");
  assert.equal(quarter.linkGroupPrev.ghost, true);
  assert.equal(quarter.linkGroupPrev.text, "2025");
  // The next group arm already says 2027: the boundary hint moves to the
  // tooltip and the bar keeps the usual hint.
  assert.equal(quarter.hintText, "]} next year");
  assert.equal(quarter.boundaryHintText, "]n enters 2027");
  assert.match(quarter.tooltip, /\]n enters 2027/);
  assert.match(quarter.linkGroupPrev.tooltip, /before Bob's period notes began/);

  const year = linksWalkerFooterView({
    ok: true,
    prev: { text: "2025", target: "2025", path: "2025.md", exists: true },
    next: { text: "2027", target: "2027", path: "2027.md", exists: true },
    prevGroup: null,
    nextGroup: null,
    group: null,
    groupNone: { reason: "year", message: "Years have no group jump — ]n steps years" },
  });
  assert.equal(year.contextText, "");
  assert.equal(year.linkGroupPrev, null);
  assert.equal(year.hintText, "");
  assert.match(year.tooltip, /Years have no group jump/);

  const record = linksWalkerFooterView({
    ok: true,
    prev: { text: "‹ Bead Lifecycle", target: "zettel/bead", path: "sase_blog_zettel/bead.md", exists: true },
    next: { text: "SASE is Too… ›", target: "zettel/too", path: "sase_blog_zettel/too.md", exists: true },
    prevGroup: groupStop({
      shortLabel: "🛑 Why SASE is still NOT ready?",
      groupLabel: "🛑 Why SASE is still NOT ready?",
      landingLabel: "AI Slop",
      target: "zettel/why", path: "sase_blog_zettel/why.md",
      source: "record",
    }),
    nextGroup: groupStop({
      shortLabel: "🏁 Conclusion",
      groupLabel: "🏁 Conclusion",
      landingLabel: "Done",
      target: "zettel/end", path: "sase_blog_zettel/end.md",
      wraps: true, source: "record", text: "🏁 Conclusion »",
    }),
    group: {
      noun: "section",
      label: "🔮 Future Work",
      shortLabel: "🔮 Future Work",
      position: 2, size: 3, atStart: false, atEnd: false,
    },
    recordWalk: {
      state: "ok", title: "Middle", position: 8, total: 12,
      walkBy: "section",
      album: { title: "SASE Blog Zettel", emoji: "🗂" },
    },
  });
  assert.equal(record.dueText, "Walk 8/12");
  assert.equal(record.contextText, "🔮 Future Work 2/3");
  assert.equal(record.linkGroupPrev.text, "🛑 Why SASE is still NOT ready?");
  assert.equal(record.linkGroupNext.text, "🏁 Conclusion ↺");
  assert.equal(record.linkGroupNext.label, "🏁 Conclusion");
  assert.equal(record.linkGroupNext.wrapText, " ↺");
  assert.equal(record.hintText, "]} next section");
  assert.match(record.tooltip, /by section, then title · wraps around/);

  const authored = linksWalkerFooterView({
    ok: true,
    prev: { text: "‹ Part 2", target: "part_2", path: "part_2.md", exists: true },
    next: { text: "Part 4 ›", target: "part_4", path: "part_4.md", exists: true },
    prevGroup: groupStop({
      shortLabel: "Part 2", groupLabel: "Part 2", text: "« Part 2",
      target: "part_2", path: "part_2.md", source: "authored",
    }),
    nextGroup: groupStop({
      shortLabel: "Part 4", groupLabel: "Part 4", text: "Part 4 »",
      target: "part_4", path: "part_4.md", source: "authored",
    }),
  });
  assert.equal(authored.contextText, "");
  assert.equal(authored.hintText, "]} next group");
  assert.equal(authored.linkGroupPrev.text, "Part 2");
  for (const view of [daily, week, quarter, record, authored]) {
    for (const arm of [view.linkGroupPrev, view.linkGroupNext].filter(Boolean)) {
      assert.doesNotMatch(`${arm.text}|${arm.compactText}|${arm.label}|${arm.compactLabel}`, /[«»]|<<|>>/, arm.text);
    }
  }
});

test("links panel context drops 1/1 and the boundary hint shows only when no arm names the group", () => {
  const screenshot = {
    ok: true,
    prev: { text: "‹ sase is many abstractions", target: "z/many", path: "z/many.md", exists: true },
    next: { text: "Memory ›", target: "z/memory", path: "z/memory.md", exists: true },
    prevGroup: groupStop({ shortLabel: "🪨 What is SASE?", groupLabel: "🪨 What is SASE?", landingLabel: "What is SASE",
      target: "z/what", path: "z/what.md", source: "record" }),
    nextGroup: groupStop({ shortLabel: "🤖 Agent CLIs", groupLabel: "🤖 Agent CLIs", landingLabel: "Memory",
      target: "z/memory", path: "z/memory.md", source: "record" }),
    group: { noun: "section", label: "📜 Prompt language (macros)", shortLabel: "📜 Prompt language (macros)",
      position: 1, size: 1, atStart: true, atEnd: true, enteringNext: "🤖 Agent CLIs", enteringPrev: "🪨 What is SASE?" },
    recordWalk: { state: "ok", title: "Layers of Prompt Management", position: 3, total: 14, walkBy: "section",
      album: { title: "SASE Blog Zettel", emoji: "📇" } },
  };
  const view = linksWalkerFooterView(screenshot);
  assert.equal(view.dueText, "Walk 3/14");
  assert.equal(view.contextText, "📜 Prompt language (macros)", "a one-member group shows only its label");
  assert.equal(view.hintText, "]} next section", "the arm already names 🤖 Agent CLIs");
  assert.equal(view.boundaryHintText, "]n enters 🤖 Agent CLIs");
  assert.match(view.tooltip, /\]n enters 🤖 Agent CLIs/, "the tooltip keeps it");
  assert.match(view.tooltip, /\[n enters 🪨 What is SASE\?/);
  assert.equal(view.linkGroupPrev.text, "🪨 What is SASE?");
  assert.equal(view.linkGroupNext.text, "🤖 Agent CLIs");

  const noArm = linksWalkerFooterView({ ...screenshot, nextGroup: null });
  assert.equal(noArm.hintText, "]n enters 🤖 Agent CLIs", "without the arm the hint stays on the bar");
  assert.equal(noArm.boundaryHintText, "");
  const otherName = linksWalkerFooterView({ ...screenshot, nextGroup: groupStop({ shortLabel: "Elsewhere", groupLabel: "Elsewhere",
    target: "z/else", path: "z/else.md" }) });
  assert.equal(otherName.hintText, "]n enters 🤖 Agent CLIs", "an arm naming another group keeps the hint");
  const wraps = linksWalkerFooterView({ ...screenshot,
    nextGroup: { ...screenshot.nextGroup, wraps: true } });
  assert.equal(wraps.hintText, "]} next section");
  assert.equal(wraps.boundaryHintText, "]n wraps to 🤖 Agent CLIs");
  const two = linksWalkerFooterView({ ...screenshot, group: { ...screenshot.group, position: 2, size: 2, atStart: false } });
  assert.equal(two.contextText, "📜 Prompt language (macros) 2/2");
});

test("tree links footer names parent groups, carries project lanes, wraps, and singleton notices", () => {
  const stepNone = { reason: "only-child", message: "bar is foo's only open project — ]N visits goo's" };
  const groupNone = { reason: "single-group", message: "foo holds every open project — ]n walks them" };
  const view = linksWalkerFooterView({
    ok: true,
    route: "tree",
    kind: "project",
    lane: "open",
    prev: null,
    next: null,
    prevGroup: groupStop({
      shortLabel: "pig", groupLabel: "pig", landingLabel: "foo",
      target: "pig", path: "pig.md", exists: true, state: "exists", wraps: true,
    }),
    nextGroup: groupStop({
      shortLabel: "goo", groupLabel: "goo", landingLabel: "alpha",
      target: "goo", path: "goo.md", exists: false, state: "exists", createEligible: true,
      wraps: true,
    }),
    group: {
      noun: "parent", label: "bob", shortLabel: "bob",
      position: 2, size: 3, atStart: false, atEnd: false,
    },
    stepNone,
    groupNone,
  });
  assert.equal(view.contextText, "bob 2/3 open");
  assert.equal(view.linkGroupPrev.text, "pig ↺");
  assert.equal(view.linkGroupNext.text, "goo ↺");
  assert.equal(view.linkGroupNext.createEligible, false, "a derived exists stop never gets a create mark");
  assert.equal(view.linkGroupNext.text.includes("+"), false);
  assert.equal(view.hintText, "]} goo");
  assert.match(view.tooltip, /bar is foo's only open project/);
  assert.match(view.tooltip, /foo holds every open project/);

  const singleton = linksWalkerFooterView({
    ok: true,
    route: "tree",
    kind: "project",
    lane: "closed",
    prev: null,
    next: null,
    prevGroup: groupStop({ shortLabel: "pig", groupLabel: "pig", landingLabel: "zoo", wraps: true }),
    nextGroup: groupStop({ shortLabel: "goo", groupLabel: "goo", landingLabel: "alpha" }),
    group: { noun: "parent", label: "foo", position: 1, size: 1 },
    stepNone: { reason: "only-child", message: "zoo is pig's only closed project — ]N visits goo's" },
  });
  assert.equal(singleton.contextText, "foo", "one-member rings show the parent label only");
  assert.equal(singleton.hintText, "]} goo");
  assert.match(singleton.tooltip, /only closed project/);

  const noArms = linksWalkerFooterView({
    ok: true,
    route: "tree",
    kind: "area",
    lane: null,
    prev: null,
    next: null,
    prevGroup: null,
    nextGroup: null,
    group: { noun: "parent", label: "Top level", position: 1, size: 1 },
    stepNone: { reason: "only-child", message: "ada is Top level's only area" },
    groupNone: { reason: "single-group", message: "Top level holds every area — ]n walks them" },
  });
  assert.equal(noArms.contextText, "Top level");
  assert.match(noArms.tooltip, /ada is Top level's only area/);
  assert.match(noArms.tooltip, /Top level holds every area/);
});

test("links panel paints the kit skip mark beside group arm labels", () => {
  class DocElement extends TestElement {
    constructor(tag, className) { super(tag, className); this.ownerDocument = FAKE_DOC; }
    createEl(tag, options = {}) { const child = new DocElement(tag, options.cls || ""); this.children.push(child); return child; }
    appendChild(child) { this.children.push(child); return child; }
  }
  const FAKE_DOC = { createElement: (tag) => new DocElement(tag) };
  const host = new DocElement("div");
  const view = linksWalkerFooterView({
    ok: true,
    prev: null,
    next: null,
    prevGroup: groupStop(),
    nextGroup: groupStop({ shortLabel: "🏁 Conclusion", groupLabel: "🏁 Conclusion", wraps: true, text: "🏁 Conclusion »" }),
  });
  const parts = freshnessFooterPaint(host, view);
  const shape = (button) => button.children.map((child) => child.attrs.class || [...child.classes].join(" "));
  assert.deepEqual(shape(parts.linkGroupPrev), ["bob-property-card-group-glyph", "bob-freshness-link-group-label"]);
  assert.equal(parts.linkGroupPrev.children[0].attrs["data-icon"], "skip-back");
  assert.equal(parts.linkGroupPrev.children[0].attrs["aria-hidden"], "true");
  assert.deepEqual(shape(parts.linkGroupNext), [
    "bob-freshness-link-group-label", "bob-property-card-group-glyph", "bob-freshness-link-group-wrap",
  ]);
  assert.equal(parts.linkGroupNext.children[1].attrs["data-icon"], "skip-forward");
  assert.equal(deepText(parts.linkGroupPrev), "W46");
  assert.equal(deepText(parts.linkGroupNext), "🏁 Conclusion ↺");
  assert.doesNotMatch(deepText(host), /[«»]/);
  assert.match(parts.linkGroupPrev.attrs["aria-label"], /group: W46/);
});

test("links panel paints ghost and creatable group arms and keeps only-group notes useful", () => {
  const host = new TestElement("div");
  const view = linksWalkerFooterView({
    ok: true,
    prev: null,
    next: null,
    prevGroup: groupStop({
      exists: false, state: "ghost",
      ghostReason: "2025 is before Bob's period notes began — navigation never creates it",
      shortLabel: "2025", groupLabel: "2025",
    }),
    nextGroup: groupStop({
      exists: false, state: "creatable", createEligible: true,
      shortLabel: "W48", groupLabel: "W48",
      target: "2026/20261123", path: "2026/20261123.md", text: "W48 »",
    }),
  });
  assert.equal(view.linkState, "group-only");
  assert.notEqual(view.linkStatusText, "no ‹ / › links in this note");
  const parts = freshnessFooterPaint(host, view);
  assert.equal(parts.linkGroupPrev.classList.contains("bob-freshness-link-ghost"), true);
  assert.equal(parts.linkGroupPrev.attrs["aria-disabled"], "true");
  assert.equal(parts.linkGroupNext.classList.contains("bob-freshness-link-create"), true);
  assert.equal(parts.linkPrev.attrs.hidden, "hidden");
  assert.match(deepText(host), /2025/);
  assert.match(deepText(host), /W48\+/);
  assert.doesNotMatch(deepText(host), /[«»]/);
});

test("links panel reports group-link conflicts without dropping step arms", () => {
  const view = linksWalkerFooterView({
    ok: true,
    prev: { text: "prev", target: "a", path: "a.md", exists: true },
    next: { text: "next", target: "b", path: "b.md", exists: true },
    prevGroup: null,
    nextGroup: groupStop({ shortLabel: "End", groupLabel: "End", text: "End »" }),
    groupConflict: "prev",
  });
  assert.match(view.linkStatusText, /Two « links on nav lines — keep one/);
  assert.equal(view.linkGroupPrev, null);
  assert.equal(view.linkGroupNext.text, "End");
  assert.equal(view.linkPrev.text, "‹ a");
});

test("linksWalkerFooterLabel strips group glyphs so arms do not double them", () => {
  assert.equal(linksWalkerFooterStripNavGlyphs("« W46"), "W46");
  assert.equal(linksWalkerFooterStripNavGlyphs("W48 »"), "W48");
  assert.equal(linksWalkerFooterStripNavGlyphs("<< Part 2"), "Part 2");
  assert.equal(linksWalkerFooterStripNavGlyphs("Part 4 >>"), "Part 4");
  assert.equal(
    linksWalkerFooterLabel({ text: "« W46", path: "2026/2026-W46.md" }, "prev"),
    "W46",
  );
});

test("links footer sheds meter, hint, context, then group arms, then step arms", () => {
  const view = linksWalkerFooterView({
    ok: true,
    prev: { text: "Fri", target: "2026/20261120", path: "2026/20261120.md", exists: true },
    next: { text: "Sun", target: "2026/20261122", path: "2026/20261122.md", exists: true },
    prevGroup: groupStop({
      shortLabel: "W46", groupLabel: "Week 46 of 2026",
    }),
    nextGroup: groupStop({
      shortLabel: "W48", groupLabel: "Week 48 of 2026", text: "W48 »",
    }),
    group: {
      noun: "day", label: "W47", shortLabel: "W47",
      position: 6, size: 7, atStart: false, atEnd: false,
    },
  });
  view.meterText = "m";
  const el = new TestElement("div");
  const omitted = (node) => Boolean(node && node.classList.contains("bob-freshness-omit"));
  const widthOf = (node) => {
    if (!node || omitted(node)) return 0;
    if (node.classList.contains("bob-freshness-main")) return 40;
    if (node.classList.contains("bob-freshness-context")) return 28;
    if (node.classList.contains("bob-freshness-link-group")) {
      return deepText(node).length > 10 ? 40 : 16;
    }
    if (node.classList.contains("bob-freshness-link-arm")) return 20;
    if (node.classList.contains("bob-freshness-link-separator")) return 5;
    if (node.classList.contains("bob-freshness-hint")) return 22;
    if (node.classList.contains("bob-freshness-meter")) return 18;
    return 0;
  };
  Object.defineProperty(el, "scrollWidth", {
    configurable: true,
    get() {
      return this.children.reduce((sum, child) => sum + widthOf(child), 0);
    },
  });
  const parts = freshnessFooterPaint(el, view);
  el.clientWidth = 1000;
  const wide = freshnessFooterFit(el, parts, view);
  assert.equal(wide.meter, true);
  assert.equal(wide.hint, true);
  assert.equal(wide.context, true);
  assert.equal(wide.groupArms, true);
  assert.equal(wide.stepArms, true);
  el.clientWidth = 220;
  const afterMeter = freshnessFooterFit(el, parts, view);
  assert.equal(afterMeter.meter, false);
  assert.equal(afterMeter.hint, true);
  el.clientWidth = 200;
  const afterHint = freshnessFooterFit(el, parts, view);
  assert.equal(afterHint.hint, false);
  assert.equal(afterHint.context, true);
  el.clientWidth = 175;
  const afterContext = freshnessFooterFit(el, parts, view);
  assert.equal(afterContext.context, false);
  assert.equal(afterContext.groupCompact, false);
  assert.equal(afterContext.groupArms, true);
  el.clientWidth = 130;
  const afterCompact = freshnessFooterFit(el, parts, view);
  assert.equal(afterCompact.groupCompact, true);
  assert.equal(afterCompact.groupArms, true);
  el.clientWidth = 90;
  const afterGroup = freshnessFooterFit(el, parts, view);
  assert.equal(afterGroup.groupArms, false);
  assert.equal(afterGroup.stepArms, true);
  el.clientWidth = 50;
  const afterStep = freshnessFooterFit(el, parts, view);
  assert.equal(afterStep.stepArms, false);
});

test("a boundary hint the group arm already says returns only when that arm is shed", () => {
  const view = linksWalkerFooterView({
    ok: true,
    prev: { text: "Fri", target: "2026/20261120", path: "2026/20261120.md", exists: true },
    next: { text: "Sun", target: "2026/20261122", path: "2026/20261122.md", exists: true },
    prevGroup: groupStop({ shortLabel: "W46", groupLabel: "W46" }),
    nextGroup: groupStop({ shortLabel: "W48", groupLabel: "W48", text: "W48 »" }),
    group: { noun: "day", label: "W47", shortLabel: "W47", position: 7, size: 7, atStart: false, atEnd: true, enteringNext: "W48" },
  });
  assert.equal(view.hintText, "]} next week");
  assert.equal(view.boundaryHintText, "]n enters W48");
  const el = new TestElement("div");
  const omitted = (node) => Boolean(node && node.classList.contains("bob-freshness-omit"));
  const widthOf = (node) => {
    if (!node || omitted(node)) return 0;
    if (node.classList.contains("bob-freshness-main")) return 40;
    if (node.classList.contains("bob-freshness-context")) return 28;
    if (node.classList.contains("bob-freshness-link-group")) return 16;
    if (node.classList.contains("bob-freshness-link-arm")) return 20;
    if (node.classList.contains("bob-freshness-link-separator")) return 5;
    if (node.classList.contains("bob-freshness-hint")) return 22;
    return 0;
  };
  Object.defineProperty(el, "scrollWidth", {
    configurable: true,
    get() { return this.children.reduce((sum, child) => sum + widthOf(child), 0); },
  });
  const parts = freshnessFooterPaint(el, view);
  el.clientWidth = 1000;
  const wide = freshnessFooterFit(el, parts, view);
  assert.equal(wide.hint, true);
  assert.equal(parts.hint.text, "]} next week", "the arm says W48, so the bar keeps the usual hint");
  // 40 + 20 + 5 + 20 + 22 = 107: the group arms (32) are shed, and the
  // boundary hint takes their place because it now fits.
  el.clientWidth = 110;
  const shed = freshnessFooterFit(el, parts, view);
  assert.equal(shed.groupArms, false);
  assert.equal(shed.stepArms, true);
  assert.equal(shed.hint, true);
  assert.equal(parts.hint.text, "]n enters W48");
  // Too narrow for the hint too: it stays shed.
  el.clientWidth = 90;
  const tight = freshnessFooterFit(el, parts, view);
  assert.equal(tight.groupArms, false);
  assert.equal(tight.hint, false);
  el.clientWidth = 1000;
  freshnessFooterFit(el, parts, view);
  assert.equal(parts.hint.text, "]} next week", "widening restores the usual hint");
});

test("group arm activation revalidates the snapshot and refuses a stale target", async () => {
  const { plugin, state, calls } = createLinkFooterHarness();
  plugin.dependencyNavApi = () => ({
    walkMode: {
      version: 2,
      current: () => state.mode,
      links: ({ content: source }) => ({
        ok: true,
        prev: null,
        next: null,
        prevGroup: null,
        nextGroup: {
          text: "W48 »",
          target: source.includes("changed") ? "changed" : "2026/20261123",
          path: source.includes("changed") ? "changed.md" : "2026/20261123.md",
          exists: true,
          state: "exists",
          shortLabel: "W48",
        },
      }),
    },
  });
  linksWalkerFooterRequest(plugin);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(plugin.freshnessFooterLastView.linkGroupNext.text, "W48");
  assert.equal(linksWalkerFooterActivate(plugin, "next", { group: true }), true);
  assert.deepEqual(calls, ["bob-navigation-hotkeys:open-next-group-link"]);

  state.content = "[[changed|» changed]]";
  assert.equal(linksWalkerFooterActivate(plugin, "next", { group: true }), false);
  assert.deepEqual(calls, ["bob-navigation-hotkeys:open-next-group-link"]);
});

test("link direction activation revalidates the preview and calls the existing command", async () => {
  const { plugin, state, calls } = createLinkFooterHarness();
  linksWalkerFooterRequest(plugin);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(plugin.freshnessFooterLastView.panel, "links");
  assert.equal(linksWalkerFooterActivate(plugin, "next"), true);
  assert.deepEqual(calls, ["bob-navigation-hotkeys:open-next-link"]);

  state.mode = "w";
  assert.equal(linksWalkerFooterActivate(plugin, "next"), false);
  assert.deepEqual(calls, ["bob-navigation-hotkeys:open-next-link"]);
});

test("links main button repeats the n walk through the existing bracket command", () => {
  const calls = [];
  const plugin = Object.create(LedgerToolsPlugin.prototype);
  plugin.app = {
    commands: {
      commands: { "bob-navigation-hotkeys:repeat-next-bracket-walk": {} },
      executeCommandById: (id) => calls.push(id),
    },
  };
  plugin.dependencyNavApi = () => ({
    walkMode: { version: 2, current: () => "n", links: () => ({ ok: true }) },
  });
  plugin.freshnessStatusClicked();
  assert.deepEqual(calls, ["bob-navigation-hotkeys:repeat-next-bracket-walk"]);
});

test("walker painter stamps the active family and swaps panels synchronously", () => {
  const laneQueue = snapshot(
    [entry("pending", "notes/a.md", 0, { rank: 1, total: 1, laneRank: 1, laneTotal: 1 })],
    { pending: 1, total: 1 },
  );
  const host = new TestElement("div");
  freshnessFooterPaint(host, laneWalkerFooterView(laneQueue, {}));
  assert.equal(host.attrs["data-walker-panel"], "w");
  assert.equal(host.classList.contains("bob-freshness-lanes"), true);

  freshnessFooterPaint(host, linksWalkerFooterView({
    ok: true,
    prev: { text: "prev", target: "a", path: "a.md", exists: true },
    next: { text: "next", target: "b", path: "b.md", exists: true },
  }));
  assert.equal(host.attrs["data-walker-panel"], "n");
  assert.equal(host.classList.contains("bob-freshness-lanes"), false);
  assert.equal(host.classList.contains("bob-freshness-links"), true);

  freshnessFooterPaint(host, walkerFooterClearView(
    { counts: { walk: 0, byTier: {} }, tasksAvailable: true },
    { navAvailable: true },
  ));
  assert.equal(host.attrs["data-walker-panel"], "s");
  assert.equal(host.classList.contains("bob-freshness-links"), false);
  assert.match(deepText(host), /Review clear/);

  freshnessFooterPaint(host, freshnessFooterHiddenView());
  assert.equal(host.attrs["data-walker-panel"], "hidden");
  assert.equal(host.classList.contains("bob-freshness-hidden"), true);
});

test("walker count-only repaints update text in place without rebuilding the footer", () => {
  const host = new TestElement("div");
  const one = snapshot(
    [entry("pending", "notes/a.md", 0, { rank: 1, total: 1, laneRank: 1, laneTotal: 1 })],
    { pending: 1, total: 1 },
  );
  const parts = freshnessFooterPaint(host, laneWalkerFooterView(one, {}));
  const slots = host.children.slice();
  assert.ok(slots.length > 0);

  const two = snapshot(
    [
      entry("pending", "notes/a.md", 0, { rank: 1, total: 2, laneRank: 1, laneTotal: 2 }),
      entry("ready", "notes/b.md", 1, { rank: 2, total: 2, laneRank: 1, laneTotal: 1 }),
    ],
    { pending: 2, ready: 1, total: 2 },
  );
  const repainted = freshnessFooterPaint(host, laneWalkerFooterView(two, {}));
  assert.equal(host.attrs["data-walker-panel"], "w");
  assert.equal(repainted.button, parts.button);
  assert.equal(repainted.due, parts.due);
  assert.equal(repainted.context, parts.context);
  assert.equal(repainted.detail, parts.detail);
  assert.equal(repainted.hint, parts.hint);
  assert.equal(repainted.meter, parts.meter);
  assert.deepEqual(host.children, slots);
  assert.match(deepText(host), /Lanes 2/);
});

test("walker review export keeps the gated clear state behind the preview", () => {
  const view = walkerFooterReviewView(
    { counts: { walk: 0, byTier: {} }, queue: [], tasksAvailable: true },
    { navAvailable: true, todayText: "2026-10-28", queue: [] },
  );
  assert.equal(view.visible, true);
  assert.equal(view.mode, "clear");
  assert.equal(view.dueText, "Review clear");
});

function makePushPlugin({ mode = "w", version = 3, withSetAttention = true, throwing = false } = {}) {
  const calls = [];
  const walkMode = { version };
  if (withSetAttention) {
    walkMode.current = () => mode;
    walkMode.setAttention = (type, value) => {
      calls.push({ type, value });
      if (throwing) {
        throw new Error("nav down");
      }
      return { ok: true };
    };
  }
  const plugin = {
    dependencyNavApi: () => ({ walkMode }),
    freshnessMemo: null,
  };
  return { plugin, walkMode, calls };
}

function commitmentMemo({ byTier = {}, walk = 0, tasksAvailable = true } = {}) {
  return { counts: { byTier, walk }, tasksAvailable };
}

test("push sends the first nonzero commitment tier off-s", () => {
  const { plugin, calls } = makePushPlugin({ mode: "w" });
  walkerFooterPushReviewAttention(
    plugin,
    { legacy: false, mode: "w" },
    commitmentMemo({ byTier: { pending: 2, next: 1 }, walk: 9 }),
  );
  assert.equal(calls.length, 1);
  assert.equal(calls[0].type, "s");
  assert.equal(calls[0].value.tier, "pending");
  assert.match(calls[0].value.label, /Review: 9 due/);
  assert.match(calls[0].value.label, /3 commitments/);
});

test("rotten-only and post-only queues push their walk attention", () => {
  for (const { byTier, walk, tier, label } of [
    {
      byTier: { rotten: 4 },
      walk: 4,
      tier: "rotten",
      label: "Review: 4 due · commitments done — ROTTEN first; click to show",
    },
    {
      byTier: { post: 2 },
      walk: 2,
      tier: "post",
      label: "Review: 2 due · commitments done — POST first; click to show",
    },
  ]) {
    const { plugin, calls } = makePushPlugin({ mode: "w" });
    walkerFooterPushReviewAttention(plugin, { legacy: false, mode: "w" }, commitmentMemo({ byTier, walk }));
    assert.equal(calls.length, 1);
    assert.equal(calls[0].value.tier, tier);
    assert.equal(calls[0].value.label, label);
  }
});

test("selected s keeps attention without click hint; legacy and unavailable tasks push null", () => {
  const { plugin: onS, calls: onSCalls } = makePushPlugin({ mode: "s" });
  walkerFooterPushReviewAttention(onS, { legacy: false, mode: "s" }, commitmentMemo({ byTier: { next: 1 }, walk: 1 }));
  assert.equal(onSCalls[0].value.tier, "next");
  assert.match(onSCalls[0].value.label, /Review: 1 due/);
  assert.doesNotMatch(onSCalls[0].value.label, /click to show/);
  const { plugin: legacy, calls: legacyCalls } = makePushPlugin({ mode: "w" });
  walkerFooterPushReviewAttention(legacy, { legacy: true, mode: null }, commitmentMemo({ byTier: { next: 1 }, walk: 1 }));
  assert.deepEqual(legacyCalls[0].value, null);
  const { plugin: noTasks, calls: noTasksCalls } = makePushPlugin({ mode: "w" });
  walkerFooterPushReviewAttention(noTasks, { legacy: false, mode: "w" }, commitmentMemo({ byTier: { next: 1 }, walk: 1, tasksAvailable: false }));
  assert.deepEqual(noTasksCalls[0].value, null);
  const { plugin: noMemo, calls: noMemoCalls } = makePushPlugin({ mode: "w" });
  noMemo.freshnessMemo = null;
  noMemo.freshnessEnsureMemo = () => null;
  walkerFooterPushReviewAttention(noMemo, { legacy: false, mode: "w" }, null);
  assert.deepEqual(noMemoCalls[0].value, null);
});

test("old or missing nav attention makes no call and throwing never escapes", () => {
  const { plugin: old, calls: oldCalls } = makePushPlugin({ mode: "w", version: 2 });
  walkerFooterPushReviewAttention(old, { legacy: false, mode: "w" }, commitmentMemo({ byTier: { next: 1 }, walk: 1 }));
  assert.equal(oldCalls.length, 0);
  const { plugin: missing } = makePushPlugin({ mode: "w" });
  missing.dependencyNavApi = () => ({});
  assert.doesNotThrow(() => walkerFooterPushReviewAttention(missing, { legacy: false, mode: "w" }, commitmentMemo({ byTier: { next: 1 }, walk: 1 })));
  const { plugin: throwing, calls: throwingCalls } = makePushPlugin({ mode: "w", throwing: true });
  assert.doesNotThrow(() => walkerFooterPushReviewAttention(
    throwing,
    { legacy: false, mode: "w" },
    commitmentMemo({ byTier: { next: 1 }, walk: 1 }),
  ));
  assert.equal(throwingCalls.length, 1);
});

test("updateFreshnessStatusBar pushes non-null attention off-s and on s", () => {
  let mode = "w";
  const calls = [];
  const plugin = Object.create(LedgerToolsPlugin.prototype);
  plugin.app = {
    commands: { commands: {}, executeCommandById: () => {} },
    workspace: { getActiveViewOfType: () => null },
  };
  plugin.dependencyNavApi = () => ({
    walkMode: {
      version: 3,
      current: () => mode,
      setAttention: (type, value) => {
        calls.push({ mode, type, value });
        return { ok: true };
      },
    },
  });
  plugin.laneWalkApi = () => ({ version: 2, queue: () => ({ available: false }) });
  plugin.freshnessFooterCursor = () => null;
  plugin.freshnessStatusEl = new TestElement("div");
  plugin.freshnessEnsureMemo = () => commitmentMemo({ byTier: { next: 2 }, walk: 5 });
  plugin.freshnessMemo = plugin.freshnessEnsureMemo();
  plugin.freshnessMemoForPaint = () => plugin.freshnessMemo;
  mode = "w";
  plugin.updateFreshnessStatusBar();
  assert.ok(calls.length >= 1);
  assert.notEqual(calls.at(-1).value, null);
  assert.equal(calls.at(-1).value.tier, "next");
  mode = "s";
  plugin.updateFreshnessStatusBar();
  assert.equal(calls.at(-1).value.tier, "next");
  assert.doesNotMatch(calls.at(-1).value.label, /click to show/);
  assert.equal(walkerFooterWalkMode(plugin).mode, "s");
});

test("unload callback clears the dot and tolerates missing or old nav", () => {
  const seen = [];
  const plugin = Object.create(LedgerToolsPlugin.prototype);
  plugin.app = {
    workspace: { on: () => ({}), onLayoutReady: () => {} },
    commands: { commands: {} },
    plugins: { plugins: {} },
  };
  plugin.dependencyNavApi = () => ({
    walkMode: {
      version: 3,
      current: () => "w",
      setAttention: (type, value) => {
        seen.push({ type, value });
        return { ok: true };
      },
    },
  });
  plugin.addStatusBarItem = () => new TestElement("div");
  const registered = [];
  plugin.register = (fn) => registered.push(fn);
  plugin.registerEvent = () => {};
  plugin.registerEditorExtension = () => {};
  plugin.setupFreshnessStatusBar();
  assert.ok(registered.length >= 2);
  for (const fn of registered) {
    assert.doesNotThrow(fn);
  }
  assert.deepEqual(seen.at(-1), { type: "s", value: null });
  const missing = Object.create(LedgerToolsPlugin.prototype);
  missing.app = plugin.app;
  missing.dependencyNavApi = () => null;
  missing.addStatusBarItem = () => new TestElement("div");
  const missingRegistered = [];
  missing.register = (fn) => missingRegistered.push(fn);
  missing.registerEvent = () => {};
  missing.registerEditorExtension = () => {};
  missing.setupFreshnessStatusBar();
  for (const fn of missingRegistered) {
    assert.doesNotThrow(fn);
  }
  const old = Object.create(LedgerToolsPlugin.prototype);
  old.app = plugin.app;
  old.dependencyNavApi = () => ({ walkMode: { version: 2, setAttention: () => { throw new Error("should not be called"); } } });
  old.addStatusBarItem = () => new TestElement("div");
  const oldRegistered = [];
  old.register = (fn) => oldRegistered.push(fn);
  old.registerEvent = () => {};
  old.registerEditorExtension = () => {};
  old.setupFreshnessStatusBar();
  for (const fn of oldRegistered) {
    assert.doesNotThrow(fn);
  }
});

function bankRow(date, line, cents, payee, waiting = true) {
  return {
    path: "bank/2026-11.md",
    line,
    date,
    cents,
    waiting,
    payee,
    ackId: null,
    text: `- [${waiting ? " " : "x"}] ${cents >= 0 ? "+" : ""}$${(Math.abs(cents) / 100).toFixed(2)} ${payee}`,
  };
}

function bankSnap(rows, generation = 4) {
  const built = bankWalkBuildEntries(rows);
  const waiting = rows.filter((row) => row.waiting).length;
  const files = {
    "bank/2026-11.md": {
      month: "2026-11",
      headings: [...new Set(rows.map((row) => row.date))].map((date) => ({
        date,
        line: Math.min(...rows.filter((row) => row.date === date).map((row) => row.line)) - 1,
      })),
    },
  };
  return {
    available: true,
    version: 1,
    generation,
    scope: built.scope,
    counts: {
      rows: rows.length,
      waiting,
      days: built.days.length,
      waitingDays: built.days.filter((day) => day.waiting > 0).length,
      months: 1,
      waitingMonths: waiting > 0 ? 1 : 0,
    },
    entries: built.entries,
    days: built.days,
    files,
  };
}

const WAITING_ROWS = [
  bankRow("2026-11-10", 4, -1100, "Mon one"),
  bankRow("2026-11-10", 5, -1200, "Mon two"),
  bankRow("2026-11-10", 6, -1300, "Mon three"),
  bankRow("2026-11-12", 10, -2100, "Wed one"),
  bankRow("2026-11-12", 11, -2200, "Wed two"),
  bankRow("2026-11-13", 20, -4250, "ShopRite"),
  bankRow("2026-11-13", 21, -1500, "Thu two"),
  bankRow("2026-11-13", 22, -1600, "Thu three"),
  bankRow("2026-11-13", 23, -1700, "Thu four"),
  bankRow("2026-11-14", 30, -3100, "Fri one"),
];

const ALL_ROWS = [
  bankRow("2026-11-03", 3, -500, "Old one", false),
  bankRow("2026-11-04", 8, -1240, "Coffee", false),
  bankRow("2026-11-04", 9, 120000, "Payroll inflow", false),
  bankRow("2026-11-04", 10, -800, "Snack", false),
  bankRow("2026-11-04", 11, -900, "Fare", false),
  bankRow("2026-11-04", 12, -700, "Tip", false),
  bankRow("2026-11-05", 16, -300, "Later", false),
];

function bankArms(snapshot, cursor) {
  const prev = bankWalkPlan(snapshot, { direction: -1, dayJump: true, cursor, anchor: null });
  const next = bankWalkPlan(snapshot, { direction: 1, dayJump: true, cursor, anchor: null });
  return {
    prev: bankWalkerFooterArm(prev, "prev", snapshot.scope),
    next: bankWalkerFooterArm(next, "next", snapshot.scope),
    prevPlan: prev,
    nextPlan: next,
  };
}

function bankMeterOk() {
  return bankWalkerFooterMeterFromReport(
    {
      today: "2026-11-14",
      accounts: [
        { label: "Checking", kind: "checking", status: "balanced" },
        { label: "Card", kind: "credit", status: "balanced" },
      ],
    },
    { currentGeneration: 4, resultGeneration: 4 },
  );
}

test("bank panel paints every WAITING and ALL state from one snapshot", () => {
  const waiting = bankSnap(WAITING_ROWS);
  assert.equal(waiting.scope, "waiting");
  assert.equal(waiting.counts.waiting, 10);
  const shop = waiting.entries.find((entry) => entry.payee === "ShopRite");
  const onRowCursor = { path: shop.path, line0: shop.line - 1 };
  const onRowArms = bankArms(waiting, onRowCursor);
  const onRow = bankWalkerFooterView(waiting, {
    located: { inBank: true, path: shop.path, date: shop.date, line0: shop.line - 1, entry: shop, member: true },
    arms: onRowArms,
    meter: bankMeterOk(),
    hue: "magenta",
  });
  assert.equal(onRow.visible, true);
  assert.equal(onRow.panel, "bank");
  assert.equal(onRow.glyph, "$");
  assert.equal(onRow.dueText, `WAITING ${shop.rank}/${waiting.entries.length}`);
  assert.equal(onRow.contextText, `${shop.label} ${shop.dayRank}/${shop.dayTotal}`);
  assert.equal(onRow.detailText, "$42.50 ShopRite");
  assert.equal(onRow.detailCompactText, "$42.50");
  assert.equal(onRow.hintText, "Ctrl+Enter file");
  assert.equal(onRow.inflow, false);
  assert.equal(onRow.meterText, "✓ balanced");
  assert.equal(onRow.meterTone, "ok");
  assert.equal(onRow.linkPrev.text, "‹ Nov 12");
  assert.equal(onRow.linkNext.text, "Nov 14 ›");
  assert.equal(onRow.linkPrev.ariaLabel, `Previous bank day: ${onRowArms.prevPlan.entry.label}, 2 waiting`);
  assert.match(onRow.tooltip, /WAITING — 10 rows wait across 4 days/);
  assert.match(onRow.tooltip, /\$42\.50 ShopRite/);
  assert.match(onRow.tooltip, /bank\/2026-11\.md:20/);
  assert.doesNotMatch(onRow.dueText, /%/);

  const inBank = bankWalkerFooterView(waiting, {
    located: { inBank: true, path: shop.path, date: shop.date, line0: 18, entry: null, member: false },
    arms: bankArms(waiting, { path: shop.path, line0: 18 }),
    meter: bankMeterOk(),
  });
  assert.equal(inBank.dueText, "WAITING 10");
  assert.equal(inBank.contextText, shop.label);
  assert.equal(inBank.detailText, "");
  assert.equal(inBank.hintText, "]] next waiting");
  assert.equal(inBank.linkPrev.text, "‹ Nov 12");

  const outside = bankWalkerFooterView(waiting, {
    located: { inBank: false, path: "notes/gtd.md", date: null, line0: 0, entry: null, member: false },
    arms: { prev: { text: "should-not-show" }, next: { text: "nope" } },
    meter: bankMeterOk(),
  });
  assert.equal(outside.dueText, "WAITING 10");
  assert.equal(outside.contextText, "]] oldest");
  assert.equal(outside.detailText, "");
  assert.equal(outside.linkPrev, null);
  assert.equal(outside.linkNext, null);
  assert.deepEqual(
    outside.groups.map((group) => `${group.label} ${group.count}`),
    waiting.days.map((day) => `${day.label} ${day.count}`),
  );

  const daily = bankWalkerFooterView(waiting, {
    located: { inBank: false, path: "2026/20261113.md", date: null, line0: 2, entry: null, member: false },
    dailyEntry: { date: "2026-11-13", label: "Fri Nov 13" },
    meter: bankMeterOk(),
  });
  assert.equal(daily.contextText, "]] Fri Nov 13");

  const all = bankSnap(ALL_ROWS);
  assert.equal(all.scope, "all");
  const coffee = all.entries.find((entry) => entry.payee === "Coffee");
  const allRow = bankWalkerFooterView(all, {
    located: { inBank: true, path: coffee.path, date: coffee.date, line0: coffee.line - 1, entry: coffee, member: true },
    arms: bankArms(all, { path: coffee.path, line0: coffee.line - 1 }),
    meter: bankMeterOk(),
  });
  assert.equal(allRow.dueText, `ALL ${coffee.rank}/${all.entries.length}`);
  assert.match(allRow.contextText, /Nov 4 /);
  assert.equal(allRow.detailText, "$12.40 Coffee");
  assert.equal(allRow.hintText, "");
  assert.equal(allRow.linkPrev.text, "‹ Nov 3");
  assert.equal(allRow.linkNext.text, "Nov 5 ›");

  const payroll = all.entries.find((entry) => entry.payee === "Payroll inflow");
  const inflow = bankWalkerFooterView(all, {
    located: { inBank: true, path: payroll.path, date: payroll.date, line0: payroll.line - 1, entry: payroll, member: true },
    arms: bankArms(all, { path: payroll.path, line0: payroll.line - 1 }),
  });
  assert.equal(inflow.inflow, true);
  assert.match(inflow.detailText, /\+\$1,200\.00 Payroll inflow/);

  const allInBank = bankWalkerFooterView(all, {
    located: { inBank: true, path: coffee.path, date: coffee.date, line0: 6, entry: null, member: false },
    arms: bankArms(all, { path: coffee.path, line0: 6 }),
    meter: bankMeterOk(),
  });
  assert.equal(allInBank.dueText, `ALL ${all.counts.rows}`);
  assert.equal(allInBank.detailText, "");
  assert.equal(allInBank.hintText, "]] next row");

  const allOutside = bankWalkerFooterView(all, {
    located: { inBank: false, path: "inbox.md", date: null, line0: 0, entry: null, member: false },
    meter: bankMeterOk(),
  });
  assert.equal(allOutside.contextText, "]] latest day");
  assert.equal(allOutside.groups.length, 0);
  assert.equal(allOutside.linkPrev, null);

  const empty = bankWalkerFooterView({
    available: true,
    version: 1,
    generation: 1,
    scope: "all",
    counts: { rows: 0, waiting: 0, days: 0, waitingDays: 0, months: 0, waitingMonths: 0 },
    entries: [],
    days: [],
    files: {},
  }, { meter: bankMeterOk() });
  assert.equal(empty.dueText, "No bank rows");
  assert.equal(empty.hintText, "bob bank import");
  assert.equal(empty.meterText, "");
  assert.match(empty.tooltip, /bob bank import/);
});

test("bank money and day fractions appear only on the cursor row", () => {
  const waiting = bankSnap(WAITING_ROWS);
  const shop = waiting.entries.find((entry) => entry.payee === "ShopRite");
  const offMember = bankWalkerFooterView(waiting, {
    located: { inBank: true, path: shop.path, date: shop.date, line0: 18, entry: null, member: false },
    arms: bankArms(waiting, { path: shop.path, line0: 18 }),
  });
  assert.equal(offMember.detailText, "");
  assert.doesNotMatch(offMember.dueText, /\//);
  assert.doesNotMatch(offMember.contextText, /\d+\/\d+/);
  const outside = bankWalkerFooterView(waiting, {
    located: { inBank: false, path: "daily.md", date: null, line0: 0, entry: null, member: false },
  });
  assert.equal(outside.detailText, "");
  assert.doesNotMatch(outside.dueText, /\//);
});

test("bank day arms equal the shared planner including wrap", () => {
  const waiting = bankSnap(WAITING_ROWS);
  const first = waiting.entries[0];
  const last = waiting.entries[waiting.entries.length - 1];
  const fromLast = bankArms(waiting, { path: last.path, line0: last.line - 1 });
  assert.equal(fromLast.nextPlan.wrapped, true);
  assert.equal(fromLast.next.text, `↻ ${fromLast.nextPlan.entry.short} ›`);
  assert.match(fromLast.next.ariaLabel, /Next bank day:/);
  const fromFirst = bankArms(waiting, { path: first.path, line0: first.line - 1 });
  assert.equal(fromFirst.prevPlan.wrapped, true);
  assert.equal(fromFirst.prev.text, `‹ ↻ ${fromFirst.prevPlan.entry.short}`);
  const view = bankWalkerFooterView(waiting, {
    located: { inBank: true, path: last.path, date: last.date, line0: last.line - 1, entry: last, member: true },
    arms: { prev: fromLast.prev, next: fromLast.next },
  });
  assert.equal(view.linkNext.text, fromLast.next.text);
});

test("bank meter is honest about generation, ranking, and empty accounts", () => {
  const today = "2026-11-14";
  const balanced = bankWalkerFooterMeterFromReport({
    today,
    accounts: [
      { label: "Checking", kind: "checking", status: "balanced" },
      { label: "Cash", kind: "cash", status: "untracked" },
      { label: "Ghost", kind: "checking", status: "untracked" },
    ],
  }, { currentGeneration: 3, resultGeneration: 3 });
  assert.equal(balanced.text, "✓ balanced");
  assert.equal(balanced.state, "ok");

  const ranked = bankWalkerFooterMeterFromReport({
    today,
    accounts: [
      { label: "Card", kind: "credit", status: "unverified" },
      { label: "Savings", kind: "savings", status: "stale", balance_asof: "2026-11-02" },
      { label: "Checking", kind: "checking", status: "gap" },
      { label: "Brokerage", kind: "brokerage", status: "delta", delta_cents: 320 },
      { label: "Wallet", kind: "cash", status: "delta", delta_cents: 99999 },
    ],
  }, { currentGeneration: 3, resultGeneration: 3 });
  assert.equal(ranked.state, "delta");
  assert.equal(ranked.text, "Δ $3.20");
  assert.ok(ranked.lines.some((line) => line.includes("Checking gap")));
  assert.ok(ranked.lines.some((line) => /stale 12d/.test(line)));
  assert.equal(ranked.lines.some((line) => /Wallet/.test(line)), false);

  const staleGen = bankWalkerFooterMeterFromReport(
    { today, accounts: [{ label: "Checking", kind: "checking", status: "balanced" }] },
    { currentGeneration: 5, resultGeneration: 4 },
  );
  assert.equal(staleGen.state, "stale-generation");
  assert.equal(staleGen.text, "");

  const none = bankWalkerFooterMeterFromReport(
    { today, accounts: [{ label: "Cash", kind: "cash", status: "untracked" }] },
    { currentGeneration: 1, resultGeneration: 1 },
  );
  assert.equal(none.state, "empty");
  assert.equal(none.text, "");
});

test("bank shed order is groups, compact detail, detail, day arms, hint, then meter", () => {
  const waiting = bankSnap(WAITING_ROWS);
  const shop = waiting.entries.find((entry) => entry.payee === "ShopRite");
  const view = bankWalkerFooterView(waiting, {
    located: { inBank: true, path: shop.path, date: shop.date, line0: shop.line - 1, entry: shop, member: true },
    arms: bankArms(waiting, { path: shop.path, line0: shop.line - 1 }),
    meter: { text: "Δ $3.20", state: "delta", lines: ["Checking Δ $3.20"] },
  });
  view.groups = waiting.days.map((day) => ({ key: day.date, label: day.label, count: String(day.count) }));
  view.groupsText = view.groups.map((group) => `${group.label} ${group.count}`).join(" · ");
  const el = new TestElement("div");
  el.clientWidth = 1000;
  const omitted = (node) => Boolean(node && node.classList.contains("bob-freshness-omit"));
  const widthOf = (node) => {
    if (!node || omitted(node)) return 0;
    if (node.classList.contains("bob-freshness-main")) return 50;
    if (node.classList.contains("bob-freshness-context")) return 30;
    if (node.classList.contains("bob-freshness-link-arm")) return 25;
    if (node.classList.contains("bob-freshness-link-separator")) return 5;
    if (node.classList.contains("bob-freshness-detail")) {
      return String(node.text).length > 8 ? 40 : 18;
    }
    if (node.classList.contains("bob-freshness-hint")) return 20;
    if (node.classList.contains("bob-freshness-meter")) return 20;
    if (node.classList.contains("bob-freshness-groups")) {
      return node.children.reduce((sum, child) => {
        if (omitted(child)) return sum;
        return sum + (child.classList.contains("bob-freshness-group") ? 12 : 5);
      }, 0);
    }
    return 0;
  };
  Object.defineProperty(el, "scrollWidth", {
    configurable: true,
    get() {
      return this.children.reduce((sum, child) => sum + widthOf(child), 0);
    },
  });
  const parts = freshnessFooterPaint(el, view);
  el.clientWidth = 1000;
  assert.deepEqual(freshnessFooterFit(el, parts, view), {
    groups: true, groupsShown: 4, detail: true, hint: true, meter: true, arms: true,
  });
  el.clientWidth = 200;
  const afterGroups = freshnessFooterFit(el, parts, view);
  assert.equal(afterGroups.groups, false);
  assert.equal(afterGroups.detail, true);
  assert.equal(afterGroups.arms, true);
  assert.equal(parts.detail.text, "$42.50");
  el.clientWidth = 180;
  const afterDetail = freshnessFooterFit(el, parts, view);
  assert.equal(afterDetail.detail, false);
  assert.equal(afterDetail.arms, true);
  el.clientWidth = 119;
  const afterArms = freshnessFooterFit(el, parts, view);
  assert.equal(afterArms.arms, false);
  assert.equal(afterArms.hint, true);
  el.clientWidth = 99;
  const afterHint = freshnessFooterFit(el, parts, view);
  assert.equal(afterHint.hint, false);
  assert.equal(afterHint.meter, true);
  el.clientWidth = 50;
  const afterMeter = freshnessFooterFit(el, parts, view);
  assert.equal(afterMeter.meter, false);
});

test("bank painter stamps family b, hue, scope, inflow, and arm labels", () => {
  const waiting = bankSnap(WAITING_ROWS);
  const shop = waiting.entries.find((entry) => entry.payee === "ShopRite");
  const view = bankWalkerFooterView(waiting, {
    located: { inBank: true, path: shop.path, date: shop.date, line0: shop.line - 1, entry: shop, member: true },
    arms: bankArms(waiting, { path: shop.path, line0: shop.line - 1 }),
    meter: { text: "Δ $3.20", state: "delta", lines: [] },
    hue: "aqua",
  });
  const host = new TestElement("div");
  const parts = freshnessFooterPaint(host, view);
  assert.equal(host.attrs["data-walker-panel"], "b");
  assert.equal(host.attrs["data-bank-hue"], "aqua");
  assert.equal(host.attrs["data-bank-scope"], "waiting");
  assert.equal(host.classList.contains("bob-freshness-bank"), true);
  assert.equal(parts.icon.text, "$");
  assert.equal(parts.linkPrev.attrs["aria-label"], view.linkPrev.ariaLabel);
  assert.equal(parts.linkNext.disabled, false);
  assert.equal(parts.detail.classList.contains("bob-freshness-inflow"), false);
  assert.equal(parts.meter.classList.contains("bob-freshness-meter-warn"), true);
  const scope = parts.due.children.find((child) => child.classList.contains("bob-freshness-scope"));
  assert.ok(scope);
  assert.equal(scope.text, "WAITING");
  const payrollRows = ALL_ROWS.map((row) => ({ ...row }));
  const all = bankSnap(payrollRows);
  const payroll = all.entries.find((entry) => entry.payee === "Payroll inflow");
  const inflowView = bankWalkerFooterView(all, {
    located: { inBank: true, path: payroll.path, date: payroll.date, line0: payroll.line - 1, entry: payroll, member: true },
    arms: bankArms(all, { path: payroll.path, line0: payroll.line - 1 }),
    meter: bankMeterOk(),
  });
  const inflowParts = freshnessFooterPaint(host, inflowView);
  assert.equal(host.attrs["data-bank-scope"], "all");
  assert.equal(inflowParts.detail.classList.contains("bob-freshness-inflow"), false);
  const amount = inflowParts.detail.children.find((child) => child.classList.contains("bob-freshness-amount"));
  assert.ok(amount);
  assert.equal(amount.classList.contains("bob-freshness-inflow"), true);
});

function makeBankFooterPlugin({ mode = "b", version = 4, snapshot = null, cursor = null } = {}) {
  const calls = [];
  const fetches = [];
  const writes = [];
  const spawns = [];
  const walkMode = {
    version,
    current: () => mode,
    setAttention: (type, value) => {
      calls.push({ type, value });
      return { ok: true };
    },
  };
  const plugin = Object.create(LedgerToolsPlugin.prototype);
  plugin.app = {
    commands: {
      commands: {
        "bob-navigation-hotkeys:repeat-next-bracket-walk": {},
        "bob-navigation-hotkeys:jump-to-prev-bank-day": {},
        "bob-navigation-hotkeys:jump-to-next-bank-day": {},
      },
      executeCommandById: (id) => calls.push(id),
    },
    workspace: { getActiveViewOfType: () => null },
    vault: { modify: (...args) => writes.push(args) },
  };
  plugin.dependencyNavApi = () => ({ walkMode });
  plugin.bankWalkApi = () => ({
    version: 1,
    snapshot: () => snapshot,
    locate: (snap, cur) => bankWalkLocate(snap, cur),
    plan: (snap, options) => bankWalkPlan(snap, options),
    anchor: () => null,
  });
  plugin.freshnessFooterCursor = () => cursor;
  plugin.freshnessStatusEl = new TestElement("div");
  plugin.freshnessEnsureMemo = () => ({ counts: { walk: 0, byTier: {} }, tasksAvailable: true });
  plugin.freshnessMemo = plugin.freshnessEnsureMemo();
  plugin.bankVaultGeneration = snapshot && snapshot.generation ? snapshot.generation : 4;
  plugin.apiBankFetch = (options) => {
    fetches.push(options);
    return Promise.resolve({
      report: {
        today: "2026-11-14",
        accounts: [{ label: "Checking", kind: "checking", status: "balanced" }],
      },
      generation: plugin.bankVaultGeneration,
    });
  };
  plugin.bobSpawnJson = () => {
    spawns.push("bob");
    return Promise.resolve(null);
  };
  plugin.bankSpawnFetch = (...args) => {
    spawns.push(args);
    return Promise.resolve(null);
  };
  return { plugin, walkMode, calls, fetches, writes, spawns };
}

test("bank footer hides while indexing, on other families, and when nav predates v4", () => {
  const waiting = bankSnap(WAITING_ROWS);
  const hidden = bankWalkerFooterView(waiting, { navVersion: 3 });
  assert.equal(hidden.visible, false);
  const { plugin: oldNav } = makeBankFooterPlugin({ version: 3, snapshot: waiting });
  bankWalkerFooterRequest(oldNav);
  assert.equal(oldNav.freshnessFooterLastView.visible, false);

  const { plugin: indexing } = makeBankFooterPlugin({
    snapshot: { available: false, reason: "indexing" },
  });
  bankWalkerFooterRequest(indexing);
  assert.equal(indexing.freshnessFooterLastView.visible, false);

  const { plugin: other } = makeBankFooterPlugin({ mode: "w", snapshot: waiting });
  other.updateFreshnessStatusBar();
  assert.notEqual(other.freshnessFooterLastView.panel, "bank");

  const { plugin: unset } = makeBankFooterPlugin({ mode: null, snapshot: waiting });
  unset.dependencyNavApi = () => ({
    walkMode: { version: 4, current: () => null, setAttention: () => ({ ok: true }) },
  });
  unset.updateFreshnessStatusBar();
  assert.equal(unset.freshnessFooterLastView.visible, false);
});

test("bank attention is waiting-amber off-b and on b without click hint", () => {
  const waiting = bankSnap(WAITING_ROWS);
  const { plugin, calls } = makeBankFooterPlugin({ mode: "w", snapshot: waiting });
  walkerFooterPushBankAttention(plugin, { legacy: false, mode: "w" }, waiting);
  assert.equal(calls[0].type, "b");
  assert.equal(calls[0].value.tier, "waiting");
  assert.match(calls[0].value.label, /Bank: 10 waiting · oldest .* — click to show/);

  const onB = makeBankFooterPlugin({ mode: "b", snapshot: waiting });
  walkerFooterPushBankAttention(onB.plugin, { legacy: false, mode: "b" }, waiting);
  assert.equal(onB.calls[0].value.tier, "waiting");
  assert.doesNotMatch(onB.calls[0].value.label, /click to show/);

  const none = bankSnap(ALL_ROWS);
  const clear = makeBankFooterPlugin({ mode: "w", snapshot: none });
  walkerFooterPushBankAttention(clear.plugin, { legacy: false, mode: "w" }, none);
  assert.equal(clear.calls[0].value, null);

  const old = makeBankFooterPlugin({ mode: "w", version: 3, snapshot: waiting });
  walkerFooterPushBankAttention(old.plugin, { legacy: false, mode: "w" }, waiting);
  assert.equal(old.calls.length, 0);

  const { plugin: bar, calls: barCalls } = makeBankFooterPlugin({ mode: "w", snapshot: waiting });
  bar.updateFreshnessStatusBar();
  assert.ok(barCalls.some((call) => call.type === "b" && call.value && call.value.tier === "waiting"));
});

test("bank clicks route to bracket repeat and day-jump commands", () => {
  const waiting = bankSnap(WAITING_ROWS);
  const { plugin, calls } = makeBankFooterPlugin({ mode: "b", snapshot: waiting });
  plugin.freshnessStatusClicked();
  assert.deepEqual(calls.filter((call) => typeof call === "string"), [
    "bob-navigation-hotkeys:repeat-next-bracket-walk",
  ]);
  assert.equal(bankWalkerFooterActivate(plugin, "next"), true);
  assert.equal(bankWalkerFooterActivate(plugin, "prev"), true);
  assert.deepEqual(calls.filter((call) => typeof call === "string"), [
    "bob-navigation-hotkeys:repeat-next-bracket-walk",
    "bob-navigation-hotkeys:jump-to-next-bank-day",
    "bob-navigation-hotkeys:jump-to-prev-bank-day",
  ]);
  const { plugin: other } = makeBankFooterPlugin({ mode: "n", snapshot: waiting });
  assert.equal(bankWalkerFooterActivate(other, "next"), false);
});

test("bank paint fetches list through the data service and never writes or spawns bob", async () => {
  const waiting = bankSnap(WAITING_ROWS);
  const shop = waiting.entries.find((entry) => entry.payee === "ShopRite");
  const { plugin, fetches, writes, spawns } = makeBankFooterPlugin({
    mode: "b",
    snapshot: waiting,
    cursor: { path: shop.path, line0: shop.line - 1 },
  });
  bankWalkerFooterRequest(plugin);
  assert.equal(plugin.freshnessFooterLastView.panel, "bank");
  assert.deepEqual(fetches, [{ command: "list" }]);
  bankWalkerFooterRequest(plugin);
  assert.deepEqual(fetches, [{ command: "list" }]);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(plugin.freshnessFooterLastView.meterText, "✓ balanced");
  bankWalkerFooterRequest(plugin);
  assert.deepEqual(fetches, [{ command: "list" }]);
  plugin.bankVaultGeneration = 9;
  const stale = bankWalkerFooterTakeMeter(plugin);
  assert.equal(stale.state, "stale-generation");
  assert.equal(stale.text, "");
  assert.equal(writes.length, 0);
  assert.equal(spawns.length, 0);
});

test("an error or stale list result never paints balanced", async () => {
  const waiting = bankSnap(WAITING_ROWS);
  const shop = waiting.entries.find((entry) => entry.payee === "ShopRite");
  const { plugin } = makeBankFooterPlugin({
    mode: "b",
    snapshot: waiting,
    cursor: { path: shop.path, line0: shop.line - 1 },
  });
  const balanced = {
    today: "2026-11-14",
    accounts: [{ label: "Checking", kind: "checking", status: "balanced" }],
  };
  plugin.apiBankFetch = () => Promise.resolve({
    report: balanced,
    generation: plugin.bankVaultGeneration,
    error: { code: "failed" },
    stale: true,
  });
  bankWalkerFooterRequest(plugin);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(plugin.freshnessFooterLastView.meterText, "");
  assert.notEqual(plugin.freshnessFooterLastView.meterText, "✓ balanced");

  const { plugin: stalePlugin } = makeBankFooterPlugin({
    mode: "b",
    snapshot: waiting,
    cursor: { path: shop.path, line0: shop.line - 1 },
  });
  stalePlugin.bankCacheGet = () => ({
    report: balanced,
    generation: 2,
    error: null,
    stale: false,
  });
  stalePlugin.bankVaultGeneration = 5;
  stalePlugin.bankWalkerFooterMeterAttempted = 5;
  const meter = bankWalkerFooterTakeMeter(stalePlugin);
  assert.equal(meter.text, "");
  assert.equal(meter.state, "stale-generation");
});

test("list fetches once per vault generation even when overlapping or failing", async () => {
  const waiting = bankSnap(WAITING_ROWS);
  const shop = waiting.entries.find((entry) => entry.payee === "ShopRite");
  const { plugin, fetches } = makeBankFooterPlugin({
    mode: "b",
    snapshot: waiting,
    cursor: { path: shop.path, line0: shop.line - 1 },
  });
  let finish;
  plugin.apiBankFetch = (options) => {
    fetches.push(options);
    return new Promise((resolve) => { finish = resolve; });
  };
  bankWalkerFooterRequest(plugin);
  bankWalkerFooterRequest(plugin);
  bankWalkerFooterTakeMeter(plugin);
  assert.equal(fetches.length, 1);
  finish({
    report: null,
    generation: plugin.bankVaultGeneration,
    error: { code: "failed" },
  });
  await Promise.resolve();
  await Promise.resolve();
  bankWalkerFooterRequest(plugin);
  assert.equal(fetches.length, 1);
  plugin.bankVaultGeneration += 1;
  let finishNext;
  plugin.apiBankFetch = (options) => {
    fetches.push(options);
    return new Promise((resolve) => { finishNext = resolve; });
  };
  bankWalkerFooterRequest(plugin);
  assert.equal(fetches.length, 2);
  finishNext({
    report: {
      today: "2026-11-14",
      accounts: [{ label: "Checking", kind: "checking", status: "balanced" }],
    },
    generation: plugin.bankVaultGeneration,
  });
  await Promise.resolve();
  await Promise.resolve();
});

test("the footer list cache key matches the data-service args", () => {
  const expected = bankCacheKey(bankBuildArgs({ command: "list" }));
  assert.equal(bankWalkerFooterListCacheKey(), expected);
  const waiting = bankSnap(WAITING_ROWS);
  const { plugin } = makeBankFooterPlugin({ mode: "b", snapshot: waiting });
  const keys = [];
  plugin.bankCacheGet = (key) => {
    keys.push(key);
    return null;
  };
  plugin.bankWalkerFooterMeterAttempted = plugin.bankVaultGeneration;
  bankWalkerFooterCachedList(plugin);
  bankWalkerFooterTakeMeter(plugin);
  assert.ok(keys.includes(expected));
  assert.notEqual(expected, bankCacheKey(["bank", "list"]));
});

test("unload on walkMode v4 clears the bank attention without changing v3", () => {
  const seen = [];
  const plugin = Object.create(LedgerToolsPlugin.prototype);
  plugin.app = {
    workspace: { on: () => ({}), onLayoutReady: () => {} },
    commands: { commands: {} },
    plugins: { plugins: {} },
  };
  plugin.dependencyNavApi = () => ({
    walkMode: {
      version: 4,
      current: () => "w",
      setAttention: (type, value) => {
        seen.push({ type, value });
        return { ok: true };
      },
    },
  });
  plugin.addStatusBarItem = () => new TestElement("div");
  const registered = [];
  plugin.register = (fn) => registered.push(fn);
  plugin.registerEvent = () => {};
  plugin.registerEditorExtension = () => {};
  plugin.setupFreshnessStatusBar();
  for (const fn of registered) {
    assert.doesNotThrow(fn);
  }
  assert.deepEqual(seen.filter((call) => call.type === "b").at(-1), { type: "b", value: null });
  assert.deepEqual(seen.filter((call) => call.type === "s").at(-1), { type: "s", value: null });
});

test("bank walker footer stylesheet defines the b crossfade and bank tones", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const css = fs.readFileSync(
    path.join(__dirname, "../plugins/bob-ledger-tools/styles.css"),
    "utf8",
  );
  assert.match(css, /@keyframes bob-walker-panel-in-b/);
  assert.match(css, /data-walker-panel="b"/);
  assert.match(css, /data-bank-scope="waiting"/);
  assert.match(css, /bob-freshness-inflow/);
  assert.match(css, /bob-freshness-amount\.bob-freshness-inflow/);
  assert.match(css, /bob-freshness-scope/);
  assert.match(css, /--bob-bank-in-ink/);
  assert.match(css, /bob-freshness-meter-warn/);
  assert.match(css, /font-variant-numeric:\s*tabular-nums/);
});

test("laneWalkerFooterOverLanes respects at-cap, cap+1, and the READY fallback", () => {
  assert.deepEqual(laneWalkerFooterOverLanes({ pending: 10, next: 0, ready: 0 }, { maxPending: 10, maxNext: 15, maxReady: 100 }), []);
  assert.deepEqual(
    laneWalkerFooterOverLanes({ pending: 11, next: 0, ready: 0 }, { maxPending: 10, maxNext: 15, maxReady: 100 }),
    [{ key: "pending", label: "WIP", count: 11, cap: 10 }],
  );
  assert.deepEqual(laneWalkerFooterCapFor("pending", { maxPending: 10, maxNext: 15, maxReady: 100 }), 10);
  assert.deepEqual(laneWalkerFooterCapFor("next", { maxPending: 10, maxNext: 15, maxReady: 100 }), 15);
  assert.deepEqual(laneWalkerFooterCapFor("ready", { maxPending: 10, maxNext: 15 }), 100);
  assert.deepEqual(laneWalkerFooterOverLanes({ pending: 0, next: 0, ready: 100 }, { maxPending: 10, maxNext: 15 }), []);
  assert.deepEqual(
    laneWalkerFooterOverLanes({ pending: 0, next: 0, ready: 101 }, { maxPending: 10, maxNext: 15 }),
    [{ key: "ready", label: "READY", count: 101, cap: 100 }],
  );
  assert.deepEqual(laneWalkerFooterOverLanes(null, null), []);
  assert.deepEqual(laneWalkerFooterOverLanes({ pending: 5 }, null), []);
  assert.ok(Object.isFrozen(laneWalkerFooterOverLanes({ pending: 11 }, { maxPending: 10, maxNext: 15, maxReady: 100 })));
});

test("lane attention lights off-w and clears on w, no overage, unavailable, or legacy", () => {
  function lanePushPlugin({ mode = "s", version = 5, queue = null, caps = null } = {}) {
    const calls = [];
    const plugin = {
      dependencyNavApi: () => ({
        walkMode: {
          version,
          setAttention: (type, value) => {
            calls.push({ type, value });
            return { ok: true };
          },
        },
      }),
    };
    return { plugin, calls };
  }
  const overQueue = { available: true, counts: { pending: 12, next: 0, ready: 0 } };
  const caps = { maxPending: 10, maxNext: 15, maxReady: 100 };
  const { plugin, calls } = lanePushPlugin({ mode: "s" });
  walkerFooterPushLaneAttention(plugin, { legacy: false, mode: "s" }, overQueue, caps);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].type, "w");
  assert.equal(calls[0].value.tier, "over");
  assert.match(calls[0].value.label, /Lanes over limit: WIP 12\/10 — click to show/);
  const onW = lanePushPlugin({ mode: "w" });
  walkerFooterPushLaneAttention(onW.plugin, { legacy: false, mode: "w" }, overQueue, caps);
  assert.equal(onW.calls[0].value.tier, "over");
  assert.equal(onW.calls[0].value.label, "Lanes over limit: WIP 12/10");
  const none = lanePushPlugin({ mode: "s" });
  walkerFooterPushLaneAttention(none.plugin, { legacy: false, mode: "s" }, { available: true, counts: { pending: 1, next: 1, ready: 1 } }, caps);
  assert.deepEqual(none.calls[0].value, null);
  const unavailable = lanePushPlugin({ mode: "s" });
  walkerFooterPushLaneAttention(unavailable.plugin, { legacy: false, mode: "s" }, { available: false, reason: "tasks" }, caps);
  assert.deepEqual(unavailable.calls[0].value, null);
  const legacy = lanePushPlugin({ mode: "s" });
  walkerFooterPushLaneAttention(legacy.plugin, { legacy: true, mode: null }, overQueue, caps);
  assert.deepEqual(legacy.calls[0].value, null);
  const old = lanePushPlugin({ mode: "s", version: 4 });
  walkerFooterPushLaneAttention(old.plugin, { legacy: false, mode: "s" }, overQueue, caps);
  assert.equal(old.calls.length, 0);
  const throwing = lanePushPlugin({ mode: "s" });
  throwing.plugin.dependencyNavApi = () => ({
    walkMode: { version: 5, setAttention: () => { throw new Error("nav down"); } },
  });
  assert.doesNotThrow(() => walkerFooterPushLaneAttention(throwing.plugin, { legacy: false, mode: "s" }, overQueue, caps));
  const missing = lanePushPlugin({ mode: "s" });
  missing.plugin.dependencyNavApi = () => ({});
  assert.doesNotThrow(() => walkerFooterPushLaneAttention(missing.plugin, { legacy: false, mode: "s" }, overQueue, caps));
});

test("lane tooltip lists only over lanes in dash order", () => {
  function lanePushCapture(counts, caps) {
    const calls = [];
    const plugin = {
      dependencyNavApi: () => ({ walkMode: { version: 5, setAttention: (type, value) => { calls.push({ type, value }); return { ok: true }; } } }),
    };
    walkerFooterPushLaneAttention(plugin, { legacy: false, mode: "n" }, { available: true, counts }, caps);
    return calls[0].value.label;
  }
  const caps = { maxPending: 10, maxNext: 15, maxReady: 100 };
  assert.match(
    lanePushCapture({ pending: 12, next: 20, ready: 104 }, caps),
    /Lanes over limit: WIP 12\/10 · NEXT 20\/15 · READY 104\/100 — click to show/,
  );
  assert.match(lanePushCapture({ pending: 0, next: 16, ready: 0 }, caps), /Lanes over limit: NEXT 16\/15 — click to show/);
  assert.doesNotMatch(lanePushCapture({ pending: 0, next: 16, ready: 0 }, caps), /WIP/);
});

test("the w panel and selected-family attention read the same queue object within one paint", () => {
  const queue = snapshot(
    [entry("pending", "notes/a.md", 0, { rank: 1, total: 1, laneRank: 1, laneTotal: 1 })],
    { pending: 12, total: 1 },
  );
  const seen = [];
  const plugin = Object.create(LedgerToolsPlugin.prototype);
  plugin.app = { commands: { commands: {}, executeCommandById: () => {} }, workspace: { getActiveViewOfType: () => null } };
  plugin.dependencyNavApi = () => ({
    walkMode: {
      version: 5,
      current: () => "w",
      setAttention: (type, value) => { seen.push({ type, value }); return { ok: true }; },
    },
  });
  let queueCalls = 0;
  plugin.laneWalkApi = () => ({ version: 2, queue: () => { queueCalls += 1; return queue; } });
  plugin.freshnessFooterCursor = () => null;
  plugin.freshnessStatusEl = new TestElement("div");
  plugin.freshnessEnsureMemo = () => commitmentMemo({ byTier: {}, walk: 0, tasksAvailable: true });
  plugin.freshnessMemo = plugin.freshnessEnsureMemo();
  plugin.updateFreshnessStatusBar();
  assert.equal(queueCalls, 1);
  assert.ok(seen.some((call) => call.type === "w" && call.value && call.value.tier === "over"));
  assert.equal(plugin.freshnessFooterLastView.panel, "lanes");
});

test("over groups carry is-over and an over current lane stays in the strip", () => {
  const queue = snapshot(
    [
      entry("pending", "notes/a.md", 0, { rank: 1, total: 2, laneRank: 1, laneTotal: 1 }),
      entry("next", "notes/a.md", 4, { rank: 2, total: 2, laneRank: 1, laneTotal: 1 }),
    ],
    { pending: 12, next: 1, ready: 0, total: 2 },
  );
  const caps = { maxPending: 10, maxNext: 15, maxReady: 100 };
  const groups = laneWalkerFooterGroups({ pending: 12, next: 1, ready: 0 }, caps, "pending");
  assert.ok(groups.some((group) => group.key === "pending" && group.over === true && group.count === "12/10"));
  assert.ok(groups.some((group) => group.key === "next" && group.over === false));
  const view = laneWalkerFooterView(queue, { caps, cursor: { path: "notes/a.md", line0: 0, sourceLine: "- [ ] #task pending" } });
  assert.ok(view.groups.some((group) => group.key === "pending" && group.over === true));
  const host = new TestElement("div");
  const parts = freshnessFooterPaint(host, view);
  const groupNodes = (parts.groups && parts.groups._bobFreshnessGroupNodes) || host._bobFreshnessGroupNodes || [];
  const overNode = groupNodes.find((node) => node.attrs && node.attrs["data-review-tier"] === "pending");
  assert.ok(overNode, "missing pending group node");
  assert.ok(overNode.classes.has("is-over"));
  const notOver = laneWalkerFooterGroups({ pending: 1, next: 1, ready: 0 }, caps, "pending");
  assert.ok(!notOver.some((group) => group.key === "pending"));
});

test("the w dot means a badge is red on the same snapshot", () => {
  const tasks = [
    pendingTask({ path: "notes/p.md", tags: ["#task"], description: "pending" }),
    pendingTask({ path: "notes/p2.md", tags: ["#task"], description: "pending two" }),
    pendingTask({ path: "notes/pt.md", tags: ["#task", "#today"], description: "pending today" }),
    nextTask({ path: "notes/n.md", tags: ["#task"], description: "next" }),
    task({ path: "notes/r.md", tags: ["#task"], description: "ready" }),
    task({ path: "notes/rt.md", tags: ["#task", "#today"], description: "ready today" }),
    task({ path: "notes/review.md", tags: ["#task", "#review"], description: "ready review" }),
  ];
  const caps = { ...defaultPlanCaps(), maxPending: 1, maxNext: 1, maxReady: 1 };
  const isToday = (item) => item.tags.includes("#today");
  const isReview = (item) => item.tags.includes("#review");
  const queue = laneWalkQueueFromTasks(tasks, DAY, isToday, { isReviewBucket: isReview });
  const over = new Set(laneWalkerFooterOverLanes(queue.counts, caps).map((item) => item.key));
  const pendingBadge = dashboardLaneBadgeModel(dashboardLaneBudgetFromTasks(tasks, DAY, caps, "pending", isToday), "pending");
  const nextBadge = dashboardLaneBadgeModel(dashboardLaneBudgetFromTasks(tasks, DAY, caps, "next", isToday), "next");
  const readyBadge = readyBadgeModel(readyBudgetFromTasks(tasks, DAY, caps, isToday, isReview));
  const red = new Set();
  if (pendingBadge.tone === "red") red.add("pending");
  if (nextBadge.tone === "red") red.add("next");
  if (readyBadge.tone === "red") red.add("ready");
  assert.deepEqual(over, red);
  const atCap = laneWalkQueueFromTasks(tasks, DAY, isToday, { isReviewBucket: isReview });
  const atCaps = { ...defaultPlanCaps(), maxPending: atCap.counts.pending, maxNext: Math.max(1, atCap.counts.next), maxReady: Math.max(1, atCap.counts.ready) };
  assert.deepEqual(laneWalkerFooterOverLanes(atCap.counts, atCaps).map((item) => item.key), []);
});

test("unload on walkMode v5 clears w without disturbing s and b", () => {
  const seen = [];
  const plugin = Object.create(LedgerToolsPlugin.prototype);
  plugin.app = { workspace: { on: () => ({}), onLayoutReady: () => {} }, commands: { commands: {} }, plugins: { plugins: {} } };
  plugin.dependencyNavApi = () => ({
    walkMode: { version: 5, current: () => "w", setAttention: (type, value) => { seen.push({ type, value }); return { ok: true }; } },
  });
  plugin.addStatusBarItem = () => new TestElement("div");
  const registered = [];
  plugin.register = (fn) => registered.push(fn);
  plugin.registerEvent = () => {};
  plugin.registerEditorExtension = () => {};
  plugin.setupFreshnessStatusBar();
  for (const fn of registered) assert.doesNotThrow(fn);
  assert.deepEqual(seen.filter((call) => call.type === "w").at(-1), { type: "w", value: null });
  assert.deepEqual(seen.filter((call) => call.type === "s").at(-1), { type: "s", value: null });
  assert.deepEqual(seen.filter((call) => call.type === "b").at(-1), { type: "b", value: null });
});

test("checkReadyCapsAndDay schedules a footer repaint on a caps change", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const source = fs.readFileSync(
    path.join(__dirname, "../plugins/bob-ledger-tools/src/180-plugin-plan-and-ready.js"),
    "utf8",
  );
  assert.match(source, /scheduleFreshnessStatusBar/);
});

test("w panel over-limit counts wear the badge-red ink recipe", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const css = fs.readFileSync(path.join(__dirname, "../plugins/bob-ledger-tools/styles.css"), "utf8");
  assert.match(css, /\.bob-freshness \.bob-freshness-group\.is-over \.bob-freshness-group-count/);
  assert.match(css, /--bob-review-hue: var\(--color-red, #c65367\)/);
  assert.match(css, /color-mix\(/);
  assert.match(css, /oklch\(\s*from var\(--bob-review-hue\)/);
});

test("projected memo keeps the s mark and s panel in agreement; older nav falls back", () => {
  const { freshnessProjectAnswered } = helpers;
  const queue = [
    { key: "a.md:1", path: "a.md", originalMarkdown: "- [ ] #task One", text: "One", tier: "pending", rank: 1, tierRank: 1, tierTotal: 2, stage: null, stageRank: null, stageTotal: null },
    { key: "a.md:2", path: "a.md", originalMarkdown: "- [ ] #task Two", text: "Two", tier: "pending", rank: 2, tierRank: 2, tierTotal: 2, stage: null, stageRank: null, stageTotal: null },
  ];
  const counts = { walk: 2, commitments: 2, byTier: { pre: 0, new: 0, projects: 0, pending: 2, next: 0, recurring: 0, tickler: 0, rotten: 0, post: 0 }, upkeepToday: 3, refreshedToday: 3, budget: null, budgetMet: false };
  const memo = { queue, counts, dateText: DAY_TEXT, tasksAvailable: true };
  const at = Date.now();
  const projected = freshnessProjectAnswered(memo, [{ key: "a.md:1", text: "- [ ] #task One", at }]);
  assert.equal(projected.counts.walk, 1, "the s panel walk drops once");
  assert.equal(projected.counts.upkeepToday, 3, "the meter stays on the real memo");
  const panel = walkerFooterReviewView(projected, { queue: projected.queue, navAvailable: true });
  assert.equal(panel.dueText, "Review 1 due");
  assert.equal(freshnessProjectAnswered(memo, []), memo, "older nav without refs falls back cleanly");
  assert.equal(freshnessProjectAnswered(memo, [{ key: "a.md:1", text: "", at }]), memo);
});

function todayFooterSnapshot(overrides = {}) {
  const entries = [
    { key: "tasks/a.md#one", path: "tasks/a.md", lineNumber: 4, text: "Write a draft", rank: 1, total: 2, groupIndex: 0, groupRank: 1, groupTotal: 1, groupLabel: "Focus", groupHue: "blue" },
    { key: "tasks/b.md#two", path: "tasks/b.md", lineNumber: 8, text: "Review notes", rank: 2, total: 2, groupIndex: 1, groupRank: 1, groupTotal: 1, groupLabel: "Reading", groupHue: "green" },
  ];
  const groups = [
    { id: "10", first: entries[0], label: "Focus", displayLabel: "Focus", count: 1, baseHue: "blue", running: false },
    { id: "20", first: entries[1], label: "Reading", displayLabel: "Reading", count: 1, baseHue: "green", running: true },
  ];
  return {
    available: true,
    date: "2026-12-19",
    dailyPath: "Daily/2026-12-19.md",
    entries,
    groups,
    ledgerMap: {
      linksByLine: { 11: { entryIndex: 1, groupIndex: 1 } },
      entrySpanByLine: { 10: { groupIndex: 0 }, 12: { groupIndex: 1 } },
    },
    counts: {
      total: 2,
      groups: 2,
      runningGroupIndex: 1,
      linksCount: 8,
      linksCap: 6,
      linksOver: true,
      snoozed: 3,
      nextWakeAt: "2026-12-19T14:35:00.000Z",
      ...overrides,
    },
  };
}

test("today footer follows task and daily-note cursor locations; off-task is explicit", () => {
  const snapshot = todayFooterSnapshot();
  const direct = todayWalkerFooterView(snapshot, {
    navVersion: 8,
    cursor: { path: "tasks/a.md", line0: 4 },
  });
  assert.equal(direct.dueText, "Today 1/2");
  assert.equal(direct.contextText, "Focus 1/1");
  assert.equal(direct.contextHue, "blue");

  const ledgerLink = todayWalkerFooterView(snapshot, {
    navVersion: 8,
    cursor: { path: snapshot.dailyPath, line0: 10 },
  });
  assert.equal(ledgerLink.dueText, "Today 2");
  assert.equal(ledgerLink.contextText, "▶ Reading 1/1");

  const offTask = todayWalkerFooterView(snapshot, {
    navVersion: 8,
    quickRoll: { compact: "Alt+P · 25m" },
  });
  assert.equal(offTask.current, null);
  assert.equal(offTask.dueText, "Today 2");
  assert.equal(offTask.contextText, "]] next");
  assert.equal(offTask.hintText, "Alt+P · 25m");
});

test("today footer prioritizes link overage, then snoozes, then session count", () => {
  const over = todayWalkerFooterView(todayFooterSnapshot(), { navVersion: 8 });
  assert.equal(over.meterText, "8/6 links");
  assert.equal(over.meterTone, "warn");
  assert.equal(over.meterOver, true);

  const snoozed = todayWalkerFooterView(
    todayFooterSnapshot({ linksOver: false, snoozed: 3 }),
    { navVersion: 8 },
  );
  assert.equal(snoozed.meterText, "⏰ 3 snoozed");

  const sessions = todayWalkerFooterView(
    todayFooterSnapshot({ linksOver: false, snoozed: 0, nextWakeAt: null }),
    { navVersion: 8 },
  );
  assert.equal(sessions.meterText, "2 sessions");
});

test("today footer hides during cache warming and before walkMode v8", () => {
  assert.equal(todayWalkerFooterView({ available: false }, { navVersion: 8 }).visible, false);
  assert.equal(todayWalkerFooterView(todayFooterSnapshot(), { navVersion: 7 }).visible, false);
  assert.equal(walkerFooterWalkMode({
    dependencyNavApi: () => ({ walkMode: { version: 8, current: () => "t" } }),
  }).mode, "t");
});

test("today request paints Pomodoro hue and over-budget meter through the shared host", () => {
  const host = new TestElement("div");
  const plugin = {
    freshnessStatusEl: host,
    dependencyNavApi: () => ({ walkMode: { version: 8, current: () => "t" } }),
    todayWalkApi: () => ({ version: 1, queue: () => todayFooterSnapshot() }),
    freshnessFooterCursor: () => ({ path: "tasks/a.md", line0: 4 }),
  };
  assert.equal(todayWalkerFooterRequest(plugin), true);
  assert.equal(plugin.freshnessFooterLastView.panel, "today");
  assert.equal(host.attrs["data-walker-panel"], "t");
  assert.equal(host._bobFreshnessParts.context.attrs["data-theme-hue"], "blue");
  assert.ok(host._bobFreshnessParts.meter.classes.has("bob-freshness-meter-warn"));
  assert.ok(host._bobFreshnessParts.meter.classes.has("bob-freshness-meter-over"));
});

test("today footer theme changes request a repaint and detach on unload", () => {
  let listener = null;
  let removed = false;
  let paints = 0;
  let cleanup = null;
  const plugin = {
    onThemesChange: (callback) => {
      listener = callback;
      return () => { removed = true; };
    },
    scheduleFreshnessStatusBar: () => { paints += 1; },
    register: (callback) => { cleanup = callback; },
  };
  todayWalkerFooterSubscribeThemes(plugin);
  listener();
  assert.equal(paints, 1);
  cleanup();
  assert.equal(removed, true);
});

test("today footer CSS keeps Pomodoro hue and link overage readable", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const css = fs.readFileSync(
    path.join(__dirname, "../plugins/bob-ledger-tools/styles.css"),
    "utf8",
  );
  assert.match(css, /data-walker-panel="t"/);
  assert.match(css, /data-theme-hue="magenta"/);
  assert.match(css, /oklch\(\s*from var\(--bob-today-footer-hue\)/);
  assert.match(css, /bob-freshness-meter\.bob-freshness-meter-over/);
});
