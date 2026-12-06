// Shared day-ribbon tests: GAPS fact selection, the shared ribbon
// model/render contract, the minute-tick runtime, copy, keyboard, and
// toggles. Presentation fixtures only; never vault results.
const assert = require("node:assert/strict");
const test = require("node:test");
const { LedgerToolsPlugin } = require("./ledger-tools-harness.cjs");

const helpers = LedgerToolsPlugin.helpers;
const fixtures = require("../plugins/bob-ledger-tools/scripts/fixtures/stats/day-strip-fixtures.cjs");

function hideNodeFields(node, fields) {
  for (const field of fields) {
    Object.defineProperty(node, field, {
      enumerable: false,
      configurable: true,
      writable: true,
    });
  }
  assert.deepEqual(fields.filter((field) => Object.keys(node).includes(field)), []);
}

class FakeNode {
  constructor(tagName, ownerDocument) {
    this.tagName = String(tagName).toUpperCase();
    this.ownerDocument = ownerDocument;
    this.parentNode = null;
    this.children = [];
    this.attrs = new Map();
    this.listeners = new Map();
    this.style = {};
    this._text = "";
    hideNodeFields(this, ["ownerDocument", "parentNode"]);
  }

  [require("node:util").inspect.custom]() {
    const cls = this.getAttribute("class");
    const kids = Array.isArray(this.children) ? this.children.length : 0;
    return `FakeNode(${this.tagName}.${String(cls || "").split(/\s+/).filter(Boolean).join(".")} children=${kids})`;
  }

  set textContent(value) {
    this._text = String(value);
    for (const child of this.children) child.parentNode = null;
    this.children = [];
  }

  get textContent() {
    return [this._text, ...this.children.map((child) => child.textContent)].filter(Boolean).join("");
  }

  setAttribute(name, value) { this.attrs.set(name, String(value)); }
  getAttribute(name) { return this.attrs.has(name) ? this.attrs.get(name) : null; }
  removeAttribute(name) { this.attrs.delete(name); }
  hasAttribute(name) { return this.attrs.has(name); }

  appendChild(child) {
    child.parentNode = this;
    this.children.push(child);
    return child;
  }

  replaceChildren(...children) {
    for (const child of this.children) child.parentNode = null;
    this.children = [];
    this._text = "";
    for (const child of children) this.appendChild(child);
  }

  addEventListener(type, handler) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(handler);
  }

  dispatch(type, init = {}) {
    let prevented = false;
    let stopped = false;
    const event = {
      type,
      target: this,
      currentTarget: null,
      ...init,
      preventDefault() { prevented = true; },
      stopPropagation() { stopped = true; },
      get defaultPrevented() { return prevented; },
    };
    let node = this;
    while (node) {
      event.currentTarget = node;
      for (const handler of node.listeners.get(type) || []) handler(event);
      if (stopped) break;
      node = node.parentNode;
    }
    return event;
  }
}

function fakeDocument() {
  const doc = {
    createElement(tag) { return new FakeNode(tag, doc); },
    createElementNS(ns, tag) { return new FakeNode(tag, doc); },
  };
  return doc;
}

function findAll(root, predicate, result = []) {
  if (predicate(root)) result.push(root);
  for (const child of root.children) findAll(child, predicate, result);
  return result;
}

function byClass(root, name) {
  return findAll(root, (node) => (node.getAttribute("class") || "").split(/\s+/).includes(name));
}

function byAttribute(root, name, value) {
  return findAll(root, (node) => node.getAttribute(name) === value);
}

const DAY = "2026-10-24";

function ribbonReport(variant, overrides = {}) {
  const report = fixtures.createReport({ day: DAY, today: DAY, provisional: true });
  const isToday = overrides.isToday !== undefined ? overrides.isToday : true;
  report.day_spans = [fixtures.createDaySpan(DAY, variant, { ...overrides, isToday })];
  if (overrides.extraDaySpans) {
    report.day_spans.push(...overrides.extraDaySpans);
  }
  if (variant === "noSpan") {
    // A no-span day carries no timed sessions: bob reports the GAPS
    // point as missing, and the ribbon stays absent.
    const gaps = report.metrics.find((metric) => metric.id === "gaps");
    const point = gaps && gaps.points.find((candidate) => candidate.date === DAY);
    if (point) {
      point.value = null;
      point.display = "–";
      point.quality = "missing";
      point.reason = "No timed Pomodoros yet.";
      point.provisional = false;
      delete point.typical;
    }
  }
  return report;
}

function ribbonModel(report, day = DAY, extra = {}) {
  return helpers.dayStripModel(report, day, {
    localToday: DAY,
    fetchedAt: DAY + "T17:45:00",
    ...extra,
  });
}

const PAST_DAY = "2026-10-21";

function ribbonPastReport(variant, overrides = {}) {
  const report = fixtures.createReport({ day: PAST_DAY, today: DAY, provisional: false });
  report.day_spans = [fixtures.createDaySpan(PAST_DAY, variant, { ...overrides, isToday: false })];
  return report;
}

function ribbonPastModel(report, day = PAST_DAY) {
  return helpers.dayStripModel(report, day, {
    localToday: DAY,
    fetchedAt: DAY + "T17:45:00",
  });
}

function paintRibbon(model, handlers = {}, record = null) {
  const doc = fakeDocument();
  const root = new FakeNode("div", doc);
  const rec = record || {};
  helpers.paintDayStrip(root, model, { ribbonEnabled: true, __record: rec, ...handlers });
  return { root, record: rec };
}

test("GAPS fact keeps bob's display and typical relation; older bob omits it", () => {
  const model = ribbonModel(ribbonReport("closed"));
  const gaps = model.facts.find((fact) => fact.id === "gaps");
  assert.ok(gaps, "gaps fact is present");
  assert.equal(gaps.display, "6h 05m");
  assert.equal(gaps.label, "Gaps");
  assert.equal(gaps.ref.mark, null, "today has no relation mark");
  assert.match(gaps.ariaLabel, /Gaps 6h 05m so far/);
  assert.match(gaps.tooltip, /timed Pomodoros/);

  const past = ribbonPastModel(ribbonPastReport("closed"));
  assert.equal(past.facts.find((fact) => fact.id === "gaps").display, "6h 05m");

  const oldBob = helpers.dayStripModel(fixtures.areaOnly.report, fixtures.areaOnly.day, {
    localToday: fixtures.areaOnly.localToday,
  });
  assert.ok(!oldBob.facts.some((fact) => fact.id === "gaps"), "an older bob without gaps omits the fact");
  assert.equal(oldBob.ribbon.present, false, "no day_spans means no ribbon");
});

test("ribbon selects only the matching date with a supported version", () => {
  const report = ribbonReport("closed", {
    extraDaySpans: [fixtures.createDaySpan("2026-10-23", "closed", { isToday: false })],
  });
  const model = ribbonModel(report);
  assert.equal(model.ribbon.present, true);
  assert.equal(model.ribbon.daySpan.date, DAY);

  const other = ribbonModel(report, "2026-10-23", { localToday: DAY });
  assert.equal(other.ribbon.present, true);
  assert.equal(other.ribbon.daySpan.date, "2026-10-23");

  // A date covered by the metric series but omitted from bounded
  // day_spans degrades safely instead of borrowing another date.
  const missing = ribbonModel(report, "2026-10-22", { localToday: DAY });
  assert.equal(missing.state, "ready");
  assert.equal(missing.ribbon.present, false);
  assert.equal(missing.facts.find((fact) => fact.id === "gaps").display, "5h 25m");

  const badVersion = ribbonReport("closed", { version: 2 });
  assert.equal(ribbonModel(badVersion).ribbon.present, false, "unknown versions are ignored");

  const badState = ribbonReport("closed");
  badState.day_spans[0].state = "napping";
  assert.equal(ribbonModel(badState).ribbon.present, false, "unknown states are ignored");

  const malformed = ribbonReport("closed");
  malformed.day_spans[0].span = { start: "25:00", end: "17:10" };
  assert.equal(ribbonModel(malformed).ribbon.present, false, "malformed spans never break the strip");
  assert.equal(ribbonModel(malformed).state, "ready");

  const noSpan = ribbonReport("noSpan");
  const noSpanModel = ribbonModel(noSpan);
  assert.equal(noSpanModel.ribbon.present, false, "a no-span day has no ribbon");
  assert.equal(noSpanModel.facts.find((fact) => fact.id === "gaps").display, "–",
    "a no-span day displays the supplied missing value");
  assert.equal(byClass(paintRibbon(noSpanModel, {}, {}).root, "bob-day-strip-ribbon").length, 0,
    "a no-span day paints no ribbon row");
});

test("legend copies the supplied span, coverage, and live minute", () => {
  const model = ribbonModel(ribbonReport("openGap"));
  assert.equal(model.ribbon.legendLeft, "07:35 → 17:10 · span 9h 35m");
  assert.equal(model.ribbon.legendRight, "37% tracked · so far · 17:45");
  assert.equal(model.ribbon.summary, model.ribbon.daySpan.display.summary);

  const pastModel = ribbonPastModel(ribbonPastReport("closed"));
  assert.equal(pastModel.ribbon.legendRight, "37% tracked", "past days carry no live suffixes");

  const partial = ribbonModel(ribbonReport("partial"));
  assert.equal(partial.ribbon.quality, "partial");
  const { root } = paintRibbon(partial);
  assert.ok(byClass(root, "bob-day-strip-ribbon-warning").length > 0, "doubtful days paint the ◆ warning");
  assert.match(root.textContent, /1 open row needs closing/);
});

test("tooltips use the exact copy deck, with fills only for today", () => {
  const model = ribbonModel(ribbonReport("openGap"));
  const gap = model.ribbon.segments.find((segment) => segment.kind === "gap" && segment.labelled);
  assert.equal(gap.tooltip, "Gap 11:30–12:55 · 1h 25m · click to copy x=~1130");
  assert.equal(model.ribbon.live.tooltip,
    "Open gap since 17:10 · 35m · counts once the next session starts · click to copy x=~1710");
  const session = model.ribbon.segments.find((segment) => segment.name === "BLOG");
  assert.equal(session.tooltip, "BLOG 07:35–08:00 · 25m · sase.md");
  const offClock = model.ribbon.segments.find((segment) => segment.clock === "off-clock");
  assert.equal(offClock.tooltip, "◌ MEET 09:30–09:45 · 15m off-clock · gtd.md");

  const running = ribbonModel(ribbonReport("running"));
  const live = running.ribbon.segments.find((segment) => segment.running === true);
  assert.equal(live.tooltip, "BUILD running since 17:20 · 25m so far");

  const past = ribbonPastModel(ribbonPastReport("openGap"));
  const pastGap = past.ribbon.segments.find((segment) => segment.kind === "gap" && segment.labelled);
  assert.equal(pastGap.tooltip, "Gap 11:30–12:55 · 1h 25m", "past days never offer fills");

  const absent = ribbonReport("closed", { fills: false });
  const absentModel = ribbonModel(absent);
  const absentGap = absentModel.ribbon.segments.find((segment) => segment.kind === "gap" && segment.labelled);
  assert.equal(absentGap.tooltip, "Gap 11:30–12:55 · 1h 25m", "absent fills stay absent");
});

test("open-gap hint is today-only and opens Stats with gaps focused", () => {
  const calls = [];
  const model = ribbonModel(ribbonReport("openGap"));
  const gaps = model.facts.find((fact) => fact.id === "gaps");
  assert.equal(gaps.hint.display, "35m");
  assert.equal(gaps.hint.fill, "x=~1710");
  const { root } = paintRibbon(model, { openStats: (options) => calls.push(options) });
  const hint = byAttribute(root, "data-day-strip-hint", "gaps")[0];
  assert.ok(hint, "the open-gap hint renders as its own stop");
  assert.match(hint.textContent, /┄ \+35m open/);
  hint.dispatch("click", {});
  assert.deepEqual(calls.pop(), { day: DAY, metric: "gaps", panel: undefined, clock: "worked", newLeaf: false });

  const past = ribbonPastModel(ribbonPastReport("openGap"));
  assert.equal(past.facts.find((fact) => fact.id === "gaps").hint, null, "past days carry no open hint");
  const zero = ribbonModel(ribbonReport("zeroOpenGap"));
  assert.equal(zero.facts.find((fact) => fact.id === "gaps").hint, null, "zero-length open gap has no hint");
});

test("ribbon paints above the lanes with one tab stop and bob's summary label", () => {
  const model = ribbonModel(ribbonReport("openGap"));
  const record = {};
  const { root } = paintRibbon(model, {}, record);
  const ribbon = byClass(root, "bob-day-strip-ribbon")[0];
  assert.ok(ribbon, "the ribbon renders");
  assert.equal(ribbon.getAttribute("role"), "img");
  assert.equal(ribbon.getAttribute("tabindex"), "0");
  assert.equal(ribbon.getAttribute("aria-label"), model.ribbon.summary);
  const tabStops = findAll(root, (node) =>
    node.getAttribute("tabindex") === "0" && (node.getAttribute("class") || "").split(/\s+/).includes("bob-day-strip-ribbon"));
  assert.equal(tabStops.length, 1, "never one tab stop per bead");
  const facts = byClass(root, "bob-day-strip-facts")[0];
  const lanes = byClass(root, "bob-day-strip-mix-row")[0];
  const order = root.children.map((child) => child.getAttribute("class") || "");
  assert.ok(order.indexOf(facts.getAttribute("class")) < order.findIndex((cls) => cls.includes("bob-day-strip-ribbon")),
    "facts paint first");
  assert.ok(order.findIndex((cls) => cls.includes("bob-day-strip-ribbon")) < order.findIndex((cls) => cls.includes("bob-day-strip-mix-row")),
    "the ribbon sits above the lanes");
  void lanes;
  const sessions = byAttribute(root, "data-ribbon-kind", "session");
  assert.ok(sessions.length >= 4, "sessions paint as beads");
  const offClock = sessions.find((node) => node.getAttribute("data-off-clock") === "true");
  assert.ok(offClock, "off-clock beads keep their identity");
  assert.ok((offClock.getAttribute("class") || "").includes("bob-day-strip-ribbon-off-clock"));
  const running = byAttribute(root, "data-ribbon-kind", "session").filter((node) => (node.getAttribute("class") || "").includes("bob-day-strip-ribbon-running"));
  assert.equal(running.length, 0, "closed days have no running bead");
  const runningModel = ribbonModel(ribbonReport("running"));
  const runningPaint = paintRibbon(runningModel, {}, {}).root;
  assert.ok(byClass(runningPaint, "bob-day-strip-ribbon-running").length > 0, "running beads paint to now");
  const openPaint = paintRibbon(ribbonModel(ribbonReport("openGap")), {}, {}).root;
  assert.ok(byClass(openPaint, "bob-day-strip-ribbon-now").length > 0, "the open gap threads to a now tick");
});

test("gap clicks copy the fill and never open Stats; blank track opens Stats", () => {
  const statsCalls = [];
  const copied = [];
  const model = ribbonModel(ribbonReport("openGap"));
  const record = {};
  const { root } = paintRibbon(model, {
    openStats: (options) => statsCalls.push(options),
    copyText: (text) => { copied.push(text); return Promise.resolve({ ok: true }); },
  }, record);
  const gap = byAttribute(root, "data-ribbon-kind", "gap").find((node) =>
    (node.getAttribute("title") || "").includes("x=~1130"));
  assert.ok(gap, "a fill-carrying gap paints");
  gap.dispatch("click", {});
  assert.deepEqual(copied, ["x=~1130"], "clicking a gap copies its fill verbatim");
  assert.equal(statsCalls.length, 0, "segment events never also open Stats");
  const track = byClass(root, "bob-day-strip-ribbon-track")[0];
  track.dispatch("click", {});
  assert.deepEqual(statsCalls.pop(), { day: DAY, metric: "gaps", panel: undefined, clock: "worked", newLeaf: undefined },
    "blank track opens Stats pinned to D with gaps focused");
});

test("copy falls back to the clipboard and never flashes false success", async () => {
  const model = ribbonModel(ribbonReport("openGap"));
  const record = {};
  const flashes = [];
  const doc = fakeDocument();
  const root = new FakeNode("div", doc);
  const failingApi = { copy: () => Promise.resolve({ ok: false, reason: "denied" }) };
  helpers.paintDayStrip(root, model, {
    ribbonEnabled: true,
    __record: record,
    copyApi: failingApi,
    copyText: (text) => helpers.dayStripRibbonLedgerHandlers
      ? Promise.resolve({ ok: false, reason: "denied" })
      : Promise.resolve({ ok: false, reason: "denied" }),
  });
  const gap = findAll(root, (node) => (node.getAttribute("title") || "").includes("x=~1130"))[0];
  assert.ok(gap);
  gap.dispatch("click", {});
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(findAll(root, (node) => (node.getAttribute("class") || "").includes("bob-day-strip-ribbon-flash")).length, 0,
    "failure shows no Copied flash");
  void flashes;
});

test("session activation opens the canonical daily note at bob's line", () => {
  const opened = [];
  const cursors = [];
  const model = ribbonModel(ribbonReport("closed"));
  const record = { path: "2026/20261024.md" };
  const workspace = {
    openLinkText: (path, source, newLeaf) => {
      opened.push({ path, source, newLeaf });
      return null;
    },
    activeLeaf: { view: { editor: { setCursor: (pos) => cursors.push(pos), scrollIntoView: () => {} } } },
  };
  const handlers = helpers.dayStripRibbonLedgerHandlers({ app: { workspace } }, record);
  const { root } = paintRibbon(model, { openLedgerLine: handlers.openLedgerLine }, record);
  const session = byAttribute(root, "data-ribbon-kind", "session")[0];
  session.dispatch("click", {});
  assert.equal(opened.length, 1);
  assert.equal(opened[0].path, "2026/20261024.md");
  assert.deepEqual(cursors, [{ line: 30, ch: 0 }], "1-based ledger lines convert at the navigation boundary");
});

test("warning rows jump to the row when a line exists", () => {
  const jumps = [];
  const model = ribbonModel(ribbonReport("partial"));
  const { root } = paintRibbon(model, { openLedgerLine: (line) => jumps.push(line) });
  const warning = byClass(root, "bob-day-strip-ribbon-warning").find((node) => node.getAttribute("role") === "link");
  assert.ok(warning, "a line-backed warning is actionable");
  warning.dispatch("click", {});
  assert.deepEqual(jumps, [61]);
});

test("keyboard walks segments, Enter acts, and selection survives repaint", () => {
  const copied = [];
  const model = ribbonModel(ribbonReport("openGap"));
  const record = {};
  const { root } = paintRibbon(model, { copyText: (text) => { copied.push(text); return Promise.resolve({ ok: true }); } }, record);
  const ribbon = byClass(root, "bob-day-strip-ribbon")[0];
  ribbon.dispatch("keydown", { key: "ArrowRight" });
  assert.equal(record.ribbonSelected, 0);
  ribbon.dispatch("keydown", { key: "ArrowRight" });
  assert.equal(record.ribbonSelected, 1);
  ribbon.dispatch("keydown", { key: "End" });
  const total = model.ribbon.segments.length + 1;
  assert.equal(record.ribbonSelected, total - 1, "End selects the open gap");
  ribbon.dispatch("keydown", { key: "Home" });
  assert.equal(record.ribbonSelected, 0);
  const gapIndex = model.ribbon.segments.findIndex((segment) => segment.kind === "gap" && segment.fill);
  record.ribbonSelected = gapIndex;
  ribbon.dispatch("keydown", { key: "Enter" });
  assert.deepEqual(copied, [model.ribbon.segments[gapIndex].fill], "Enter copies the selected fill");
  const selected = byAttribute(root, "data-selected", "true");
  assert.ok(selected.length > 0, "selection is perceivable without color");
  helpers.paintDayStrip(root, model, { ribbonEnabled: true, __record: record });
  assert.equal(record.ribbonSelected, gapIndex, "focus/selection survives ticks and lane repaints");
});

test("dedup key covers fills, live minutes, toggles, lanes, and warnings", () => {
  const report = ribbonReport("openGap");
  const model = ribbonModel(report);
  const base = helpers.dayRibbonDedupKey(model.ribbon, "both", true, "17:45");
  assert.equal(helpers.dayRibbonDedupKey(model.ribbon, "both", true, "17:45"), base, "identical inputs repaint nothing");
  assert.notEqual(helpers.dayRibbonDedupKey(model.ribbon, "both", true, "17:46"), base, "the live minute repaints");
  assert.notEqual(helpers.dayRibbonDedupKey(model.ribbon, "both", false, "17:45"), base, "the toggle repaints");
  assert.notEqual(helpers.dayRibbonDedupKey(model.ribbon, "roots", true, "17:45"), base, "the lane view repaints");
  const changed = ribbonReport("openGap");
  changed.day_spans[0].segments.find((segment) => segment.kind === "gap" && segment.labelled).fill = "x=~1145";
  const changedModel = ribbonModel(changed);
  assert.notEqual(helpers.dayRibbonDedupKey(changedModel.ribbon, "both", true, "17:45"), base,
    "a changed gap fill repaints even when fact values are unchanged");
  assert.equal(changedModel.facts.find((fact) => fact.id === "gaps").display,
    model.facts.find((fact) => fact.id === "gaps").display, "settled totals stay authoritative");
});

test("hidden ribbons leave GAPS available and old-bob geometry stays empty", () => {
  const model = ribbonModel(ribbonReport("closed"));
  const hidden = paintRibbon(model, { ribbonEnabled: false }, {}).root;
  assert.equal(byClass(hidden, "bob-day-strip-ribbon").length, 0, "hiding the ribbon paints no row");
  assert.ok(byAttribute(hidden, "data-day-strip-metric", "gaps").length > 0, "GAPS stays available");
  const oldBob = helpers.dayStripModel(fixtures.areaOnly.report, fixtures.areaOnly.day, {
    localToday: fixtures.areaOnly.localToday,
  });
  const oldRoot = paintRibbon(oldBob, {}, {}).root;
  assert.equal(byClass(oldRoot, "bob-day-strip-ribbon").length, 0, "older bob paints no ribbon row");
});

test("minute ticks advance only the live edge, share one timer, and clean up", () => {
  const Ribbon = helpers.BobLedgerToolsDayRibbonMixin;
  const plugin = new Ribbon();
  const timers = [];
  const cleared = [];
  const realSet = globalThis.setInterval;
  const realClear = globalThis.clearInterval;
  globalThis.setInterval = (fn, ms) => { const id = timers.length + 1; timers.push({ id, fn, ms }); return id; };
  globalThis.clearInterval = (id) => { cleared.push(id); };
  try {
    const liveReport = ribbonReport("openGap");
    const liveModel = ribbonModel(liveReport);
    const pastReport = ribbonReport("closed", { isToday: false });
    const pastModel = ribbonModel(pastReport, DAY, { localToday: "2026-10-25" });
    const liveRecord = { el: {}, visible: true, lastRibbon: liveModel.ribbon };
    const liveRecordB = { el: {}, visible: true, lastRibbon: liveModel.ribbon };
    const pastRecord = { el: {}, visible: true, lastRibbon: pastModel.ribbon };
    const store = new Set([liveRecord, liveRecordB, pastRecord]);
    plugin.dayStripViewsStore = () => store;
    plugin.dayStripRecordIsShown = () => true;
    plugin.dayStripLocalNow = () => DAY;
    plugin.dayRibbonNowOverride = "17:46";
    let paints = 0;
    let spawns = 0;
    plugin.dayStripPaint = () => { paints += 1; };
    plugin.statsEnqueueFetch = () => { spawns += 1; };
    plugin.dayRibbonEnsureTick();
    assert.equal(timers.length, 1, "one 60 s timer per plugin");
    assert.equal(timers[0].ms, 60 * 1000);
    plugin.dayRibbonTickOnce();
    assert.equal(spawns, 0, "a paint tick never spawns bob");
    assert.equal(paints, 2, "only live records repaint");
    assert.equal(liveRecord.ribbonLiveMinute, "17:46");
    assert.equal(pastRecord.ribbonLiveMinute, undefined, "past records never tick");
    liveRecord.visible = false;
    liveRecordB.visible = false;
    plugin.dayRibbonEnsureTick();
    assert.deepEqual(cleared, [1], "hidden hosts stop the timer");
    plugin.dayRibbonNowOverride = "17:47";
    liveRecord.visible = true;
    plugin.dayStripLocalNow = () => "2026-10-25";
    let rolled = 0;
    plugin.dayStripHandleRollover = () => { rolled += 1; };
    plugin.dayRibbonTickOnce();
    assert.equal(rolled, 1, "midnight stops the stretch instead of stretching yesterday into today");
  } finally {
    globalThis.setInterval = realSet;
    globalThis.clearInterval = realClear;
  }
});

test("overlapping sessions respect geometry instead of adding minutes", () => {
  const model = ribbonModel(ribbonReport("overlapping"));
  assert.equal(model.ribbon.present, true);
  const overlap = model.ribbon.segments.filter((segment) =>
    segment.kind === "session" && segment.start === "13:55");
  assert.equal(overlap.length, 1, "the overlapping session paints once");
  assert.equal(model.ribbon.daySpan.tracked.overlap, 10, "overlap stays a diagnostic");
  assert.equal(model.ribbon.quality, "ok", "overlap alone is never partial");
  const { root } = paintRibbon(model, {}, {});
  assert.ok(byAttribute(root, "data-ribbon-kind", "session").length >= 5);
});

function lunchNote() {
  return { at: "11:30", text: "lunch + school pickup", start: "11:30", end: "12:55", minutes: 85, line: 20 };
}

function attachGapNotes(report, extra = {}) {
  const block = report.day_spans[0];
  const labelled = block.segments.find((segment) => segment.kind === "gap" && segment.labelled);
  if (labelled) labelled.notes = extra.notes || [lunchNote()];
  if (extra.tiny) {
    const tiny = block.segments.find((segment) => segment.kind === "gap" && segment.minutes === 4);
    if (tiny) {
      tiny.notes = [{ at: "08:00", text: "blip", start: "08:00", end: "08:04", minutes: 4, line: 21 }];
    }
  }
  if (extra.live && block.live) {
    block.live.notes = extra.liveNotes || [
      { at: "17:10", text: "wind down", start: "17:10", end: "17:45", minutes: 35, line: 22 },
    ];
  }
  block.gap_notes = extra.gapNotes || {
    noted: extra.noted || 1,
    noteworthy: extra.noteworthy || 3,
    noted_minutes: 85,
    display: { summary: "◦ 1 of 3 noted · 1h 25m" },
  };
  return report;
}

test("noted gaps append tooltip text, GAPS caption, and hollow rings", () => {
  const model = ribbonModel(attachGapNotes(ribbonReport("openGap"), {
    live: true,
    tiny: true,
    gapNotes: {
      noted: 1,
      noteworthy: 3,
      noted_minutes: 85,
      empty_count: 2,
      empty: [{ at: "14:15", line: 25, start: "14:15", end: "14:50", minutes: 35 }],
      stale_empty: [{ at: "11:15", line: 26, reason: "noted" }],
      display: { summary: "◦ 1 of 3 noted · 1h 25m · 2 needs note" },
    },
  }));
  const gap = model.ribbon.segments.find((segment) => segment.kind === "gap" && segment.labelled);
  assert.equal(gap.tooltip, "Gap 11:30–12:55 · 1h 25m · ◦ lunch + school pickup · click to copy x=~1130");
  assert.match(model.ribbon.live.tooltip, /◦ wind down/);
  const gaps = model.facts.find((fact) => fact.id === "gaps");
  assert.equal(model.ribbon.gapNotes.emptyCount, 2);
  assert.deepEqual(model.ribbon.gapNotes.empty, [
    { at: "14:15", line: 25, start: "14:15", end: "14:50", minutes: 35 },
  ]);
  assert.deepEqual(model.ribbon.gapNotes.staleEmpty, [
    { at: "11:15", line: 26, reason: "noted" },
  ]);
  assert.equal(gaps.caption, "◦ 1 noted · 2 needs note");
  assert.equal(gaps.captionWarning, true);
  const { root } = paintRibbon(model);
  assert.equal(byClass(root, "bob-day-strip-caption")[0].textContent, "◦ 1 noted · 2 needs note");
  assert.equal(byClass(root, "bob-day-strip-caption--warning").length, 1);
  const labelled = byAttribute(root, "data-ribbon-kind", "gap").find((node) =>
    (node.getAttribute("title") || "").includes("lunch + school pickup"));
  assert.ok(labelled, "the noted labelled gap paints");
  assert.equal(byClass(labelled, "bob-day-strip-ribbon-note").length, 1, "a wide slice wears a ring");
  const tiny = byAttribute(root, "data-ribbon-kind", "gap").find((node) =>
    (node.getAttribute("title") || "").includes("blip"));
  assert.ok(tiny, "the four-minute noted gap still has a tooltip");
  assert.equal(byClass(tiny, "bob-day-strip-ribbon-note").length, 0, "a slice narrower than the ring stays unmarked");
  assert.ok(byClass(root, "bob-day-strip-ribbon-note").length >= 2, "the open thread also wears a ring");
  assert.equal(helpers.dayRibbonNoteRingVisible(
    { minutes: 4, start: "08:00", end: "08:04" }, 575, false,
    helpers.dayRibbonMinutes("08:00"), helpers.dayRibbonMinutes("08:04"),
  ), false);
  const past = ribbonPastModel(attachGapNotes(ribbonPastReport("closed")));
  assert.equal(past.facts.find((fact) => fact.id === "gaps").caption, "◦ 1 noted");
  const pastGap = past.ribbon.segments.find((segment) => segment.kind === "gap" && segment.labelled);
  assert.equal(pastGap.tooltip, "Gap 11:30–12:55 · 1h 25m · ◦ lunch + school pickup");
  const emptyOnly = ribbonModel(attachGapNotes(ribbonReport("closed"), {
    gapNotes: { empty_count: 2, display: { summary: "· 2 needs note" } },
  }));
  assert.equal(emptyOnly.ribbon.gapNotes.emptyCount, 2);
  assert.equal(emptyOnly.facts.find((fact) => fact.id === "gaps").caption, "· 2 needs note");
});

test("Alt+Click, keyboard n, and past-day clicks open the gap note card", () => {
  const opened = [];
  const copied = [];
  const model = ribbonModel(attachGapNotes(ribbonReport("openGap")));
  const record = {};
  const { root } = paintRibbon(model, {
    openGapNote: (args) => opened.push(args),
    copyText: (text) => { copied.push(text); return Promise.resolve({ ok: true }); },
  }, record);
  const gap = byAttribute(root, "data-ribbon-kind", "gap").find((node) =>
    (node.getAttribute("title") || "").includes("lunch + school pickup"));
  gap.dispatch("click", {});
  assert.deepEqual(copied, ["x=~1130"], "today's plain click still copies the fill");
  assert.equal(opened.length, 0);
  gap.dispatch("click", { altKey: true });
  assert.deepEqual(opened, [{ date: DAY, pin: "1130" }]);
  const ribbon = byClass(root, "bob-day-strip-ribbon")[0];
  const gapIndex = model.ribbon.segments.findIndex((segment) => segment.kind === "gap" && segment.labelled);
  record.ribbonSelected = gapIndex;
  ribbon.dispatch("keydown", { key: "n" });
  assert.equal(opened.length, 2);
  assert.deepEqual(opened[1], { date: DAY, pin: "1130" });

  const pastOpened = [];
  const pastCopied = [];
  const pastModel = ribbonPastModel(attachGapNotes(ribbonPastReport("closed")));
  const pastPaint = paintRibbon(pastModel, {
    openGapNote: (args) => pastOpened.push(args),
    copyText: (text) => { pastCopied.push(text); return Promise.resolve({ ok: true }); },
  });
  const pastGap = byAttribute(pastPaint.root, "data-ribbon-kind", "gap").find((node) =>
    (node.getAttribute("title") || "").includes("lunch + school pickup"));
  pastGap.dispatch("click", {});
  assert.deepEqual(pastCopied, [], "past days have no fill to copy");
  assert.deepEqual(pastOpened, [{ date: PAST_DAY, pin: "1130" }]);
});

test("dedup key includes gap notes so the caption and rings repaint", () => {
  const report = attachGapNotes(ribbonReport("closed"));
  const model = ribbonModel(report);
  const base = helpers.dayRibbonDedupKey(model.ribbon, "both", true, "17:45");
  report.day_spans[0].segments.find((segment) => segment.kind === "gap" && segment.labelled).notes[0].text = "changed";
  const changed = ribbonModel(report);
  assert.notEqual(helpers.dayRibbonDedupKey(changed.ribbon, "both", true, "17:45"), base);
  report.day_spans[0].gap_notes.noted = 2;
  const recounted = ribbonModel(report);
  assert.notEqual(helpers.dayRibbonDedupKey(recounted.ribbon, "both", true, "17:45"),
    helpers.dayRibbonDedupKey(changed.ribbon, "both", true, "17:45"));
  report.day_spans[0].gap_notes.empty_count = 1;
  const withEmpty = ribbonModel(report);
  assert.notEqual(helpers.dayRibbonDedupKey(withEmpty.ribbon, "both", true, "17:45"),
    helpers.dayRibbonDedupKey(recounted.ribbon, "both", true, "17:45"),
  "empty_count changes repaint the Day Strip caption");
});

test("ribbon toggle defaults on and repaints from cache without writes", () => {
  const Ribbon = helpers.BobLedgerToolsDayRibbonMixin;
  const plugin = new Ribbon();
  assert.equal(plugin.dayRibbonSessionOn(), true, "session defaults on");
  assert.equal(plugin.dayRibbonEffectiveOn(), true, "stats.day_ribbon defaults true");
  plugin.dayRibbonSessionEnabled = false;
  assert.equal(plugin.dayRibbonEffectiveOn(), false);
  plugin.dayRibbonSessionEnabled = true;
  assert.equal(plugin.dayRibbonEffectiveOn(), true, "a session change keeps bars switching stable");
});

