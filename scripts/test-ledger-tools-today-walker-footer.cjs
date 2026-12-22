// Today Walk `t` footer: task, daily-note dive, off-task, clear states and paint.
const assert = require("node:assert/strict");
const Module = require("node:module");
const test = require("node:test");

class TestPlugin {}
const originalLoad = Module._load;
Module._load = function loadWithObsidianStubs(request, parent, isMain) {
  if (request === "obsidian") {
    return {
      MarkdownView: class {}, Notice: class {}, Platform: { isDesktopApp: true },
      Plugin: TestPlugin, normalizePath: (value) => value,
      parseYaml: (text) => JSON.parse(text),
    };
  }
  if (request === "@codemirror/state") return { Prec: { highest: (value) => value } };
  if (request === "@codemirror/view") {
    return { EditorView: { updateListener: { of: (listener) => ({ listener }) } }, keymap: { of: (value) => value } };
  }
  return originalLoad.call(this, request, parent, isMain);
};
const LedgerToolsPlugin = require("../plugins/bob-ledger-tools/main.js");
Module._load = originalLoad;

const {
  freshnessFooterFit,
  freshnessFooterHiddenView,
  freshnessFooterPaint,
  freshnessFooterPaintTodayAttributes,
  todayWalkerFooterNextWake,
  todayWalkerFooterView,
} = LedgerToolsPlugin.helpers;

class Node {
  constructor(cls = "") {
    this.children = [];
    this.attrs = {};
    this.text = "";
    this.classes = new Set(String(cls).split(/\s+/).filter(Boolean));
    this.classList = {
      add: (name) => this.classes.add(name),
      remove: (name) => this.classes.delete(name),
      contains: (name) => this.classes.has(name),
    };
  }
  createEl(_tag, options = {}) { const child = new Node(options.cls); this.children.push(child); return child; }
  empty() { this.children = []; this.text = ""; }
  setText(value) { this.text = String(value == null ? "" : value); this.children = []; }
  setAttribute(key, value) { this.attrs[key] = String(value); }
  removeAttribute(key) { delete this.attrs[key]; }
  addEventListener() {}
}

const queue = () => {
  const groups = [
    { id: "10", label: "BUILD", displayLabel: "BUILD #1", count: 1, baseHue: "blue", running: true, range: "1400–1425", first: null, exempt: false, unnamed: false },
    { id: "20", label: "BUILD", displayLabel: "BUILD #2", count: 1, baseHue: "green", running: false, first: null, exempt: false, unnamed: false },
    { id: "30", label: "PLAN", displayLabel: "PLAN", count: 1, baseHue: "red", running: false, first: null, exempt: true, unnamed: false },
  ];
  const entries = [
    { key: "a.md#a", path: "a.md", lineNumber: 4, originalMarkdown: "- [ ] #task run ^a", text: "run", rank: 1, total: 3, groupIndex: 0, groupRank: 1, groupTotal: 1, groupLabel: "BUILD #1", groupHue: "blue", groupRunning: true, groupRange: "1400–1425", groupExempt: false, offClock: false, isBlocked: false, created: "2026-12-18" },
    { key: "b.md#b", path: "b.md", lineNumber: 8, originalMarkdown: "- [ ] #task queued ^b", text: "queued", rank: 2, total: 3, groupIndex: 1, groupRank: 1, groupTotal: 1, groupLabel: "BUILD #2", groupHue: "green", groupRunning: false, groupRange: null, groupExempt: false, offClock: false, isBlocked: true, created: "2026-12-17" },
    { key: "c.md#c", path: "c.md", lineNumber: 11, originalMarkdown: "- [ ] #task blocked ^c", text: "blocked", rank: 3, total: 3, groupIndex: 2, groupRank: 1, groupTotal: 1, groupLabel: "PLAN", groupHue: null, groupRunning: false, groupRange: null, groupExempt: true, offClock: true, isBlocked: false, created: null, extraGroups: 2 },
  ];
  groups.forEach((group, index) => { group.first = entries[index]; });
  return {
    available: true, date: "2026-12-19", dailyPath: "Daily/2026-12-19.md", entries, groups,
    ledgerMap: {
      linksByLine: { 11: { entryIndex: 1, groupIndex: 1 }, 12: { entryIndex: -1, groupIndex: -1 } },
      entrySpanByLine: { 10: { groupIndex: 0 }, 11: { groupIndex: 1 }, 12: { groupIndex: 2 } },
    },
    counts: { total: 3, groups: 3, runningGroupIndex: 0, linksCount: 8, linksCap: 6, linksOver: true, hasSection: true, unresolved: 0, snoozed: 2, nextWakeAt: "2026-12-19T14:35:00.000Z" },
  };
};

test("running and queued task views show group context, detail priority, and wrap-ordered groups", () => {
  const snapshot = queue();
  const running = todayWalkerFooterView(snapshot, { navVersion: 8, cursor: { path: "a.md", line0: 4 } });
  assert.equal(running.dueText, "Today 1/3");
  assert.equal(running.contextText, "▶ BUILD #1 1/1");
  assert.equal(running.contextHue, "blue");
  assert.equal(running.detailText, "1400–1425");
  assert.deepEqual(running.groups.map((group) => group.key), ["20", "30"]);
  assert.equal(running.groups[1].themeHue, null);
  assert.match(running.groupsText, /BUILD #2 1 · PLAN 1/);

  const queued = todayWalkerFooterView(snapshot, {
    navVersion: 8,
    cursor: { path: "b.md", line0: 8 },
    workLog: { date: "2026-12-19" },
  });
  assert.equal(queued.contextText, "BUILD #2 1/1");
  assert.equal(queued.detailText, "worked today");
  assert.equal(queued.hintText, "Ctrl+Shift+B deps");
  const created = todayWalkerFooterView(snapshot, { navVersion: 8, cursor: { path: "b.md", line0: 8 } });
  assert.equal(created.detailText, "created 2d ago");
});

test("off-clock, duplicate-group, and daily-note cursors use their dedicated views", () => {
  const snapshot = queue();
  const offClock = todayWalkerFooterView(snapshot, { navVersion: 8, cursor: { path: "c.md", line0: 11 } });
  assert.equal(offClock.detailText, "◌ off-clock");
  assert.equal(offClock.contextHue, null);
  assert.equal(offClock.hintText, "Ctrl+Enter done");
  snapshot.groups[2].exempt = false;
  snapshot.groups[2].unnamed = true;
  assert.equal(todayWalkerFooterView(snapshot, { navVersion: 8, cursor: { path: "c.md", line0: 11 } }).contextHue, null);

  snapshot.entries[1].extraGroups = 2;
  const extra = todayWalkerFooterView(snapshot, { navVersion: 8, cursor: { path: "b.md", line0: 8 } });
  assert.equal(extra.detailText, "+2 more");
  snapshot.entries[1].alsoRunningRange = "1400–1425";
  const also = todayWalkerFooterView(snapshot, { navVersion: 8, cursor: { path: "b.md", line0: 8 } });
  assert.equal(also.detailText, "Also ▶ 1400–1425");

  const link = todayWalkerFooterView(snapshot, { navVersion: 8, cursor: { path: "Daily/2026-12-19.md", line0: 10 } });
  assert.equal(link.dueText, "Today 3");
  assert.equal(link.hintText, "]] open task");
  assert.equal(link.contextHue, "green");
  const header = todayWalkerFooterView(snapshot, { navVersion: 8, cursor: { path: "Daily/2026-12-19.md", line0: 11 } });
  assert.equal(header.hintText, "]] enter");
  assert.equal(header.contextText, "PLAN");
});

test("off-task, one-session, snoozed, over-cap, and calm empty states are explicit", () => {
  const snapshot = queue();
  const offTask = todayWalkerFooterView(snapshot, { navVersion: 8, quickRoll: { compact: "Alt+P · 25m" } });
  assert.equal(offTask.dueText, "Today 3");
  assert.equal(offTask.contextText, "]] next");
  assert.equal(offTask.hintText, "Alt+P · 25m");
  assert.equal(offTask.meterText, "8/6 links");
  assert.equal(offTask.meterOver, true);

  snapshot.counts.linksOver = false;
  snapshot.counts.snoozed = 0;
  snapshot.counts.groups = 1;
  assert.equal(todayWalkerFooterView(snapshot, { navVersion: 8 }).meterText, "1 session");
  snapshot.counts.snoozed = 2;
  assert.equal(todayWalkerFooterView(snapshot, { navVersion: 8 }).meterText, "⏰ 2 snoozed");

  const empty = (counts) => todayWalkerFooterView({ available: true, entries: [], groups: [], counts }, { navVersion: 8 });
  assert.equal(empty({ hasSection: false }).dueText, "No plan yet");
  const snoozed = empty({ hasSection: true, snoozed: 2, nextWakeAt: "2026-12-19T14:35:00Z" });
  assert.equal(snoozed.dueText, "Today clear");
  assert.equal(snoozed.contextText, "⏰ 2 snoozed");
  assert.equal(snoozed.hintText, "next 14:35");
  assert.equal(snoozed.meterText, "");
  assert.equal(empty({ hasSection: true, unresolved: 2 }).hintText, "2 links unresolved");
  assert.equal(empty({ hasSection: true }).hintText, "]w pulls from lanes");
  assert.equal(todayWalkerFooterNextWake("14:35"), "next 14:35");
});

test("a red budget with no walkable task keeps its meter and invents no landing", () => {
  const empty = (counts) => todayWalkerFooterView(
    { available: true, entries: [], groups: [], counts: { hasSection: true, linksCount: 3, linksCap: 2, linksOver: true, ...counts } },
    { navVersion: 9 },
  );
  const unresolved = empty({ unresolved: 3 });
  assert.equal(unresolved.dueText, "No walkable tasks");
  assert.equal(unresolved.contextText, "");
  assert.equal(unresolved.hintText, "3 links unresolved");
  assert.equal(unresolved.meterText, "3/2 links");
  assert.equal(unresolved.meterTone, "warn");
  assert.equal(unresolved.meterOver, true);
  assert.equal(unresolved.current, null);
  assert.equal(unresolved.walk, 0);
  assert.equal(unresolved.ariaLabel, "No walkable tasks · 3/2 links · 3 links unresolved");
  assert.equal(empty({ unresolved: 1 }).hintText, "1 link unresolved");
  assert.equal(empty({}).hintText, "", "prose links alone get no landing hint");
  const snoozed = empty({ snoozed: 2, nextWakeAt: "2026-12-19T14:35:00Z" });
  assert.equal(snoozed.contextText, "⏰ 2 snoozed");
  assert.equal(snoozed.hintText, "next 14:35");
  assert.equal(empty({ snoozed: 2, unresolved: 1, nextWakeAt: "2026-12-19T14:35:00Z" }).hintText, "1 link unresolved");

  const host = new Node();
  const parts = freshnessFooterPaint(host, unresolved);
  assert.ok(parts.meter.classes.has("bob-freshness-meter-over"));

  // At the cap, or with no section, the ordinary empty states stay.
  const full = empty({ linksCount: 2, linksOver: false, unresolved: 2 });
  assert.equal(full.dueText, "Today clear");
  assert.equal(full.meterText, "");
  assert.equal(full.meterOver, false);
  const noPlan = empty({ hasSection: false });
  assert.equal(noPlan.dueText, "No plan yet");
  assert.equal(noPlan.meterText, "");
  assert.equal(noPlan.meterOver, false);
});

test("loading stays hidden; paint applies context/group hues and red over-meter", () => {
  assert.deepEqual(todayWalkerFooterView({ available: false }, { navVersion: 8 }), freshnessFooterHiddenView());
  const snapshot = queue();
  const host = new Node();
  const view = todayWalkerFooterView(snapshot, { navVersion: 8, cursor: { path: "a.md", line0: 4 } });
  const parts = freshnessFooterPaint(host, view);
  assert.equal(host.attrs["data-walker-panel"], "t");
  assert.equal(parts.context.attrs["data-theme-hue"], "blue");
  assert.equal(host._bobFreshnessParts.groups._bobFreshnessGroupNodes[0].attrs["data-theme-hue"], "green");
  assert.equal(host._bobFreshnessParts.groups._bobFreshnessGroupNodes[1].attrs["data-theme-hue"], undefined);
  assert.ok(parts.meter.classes.has("bob-freshness-meter-over"));
  freshnessFooterPaintTodayAttributes(host, parts, { visible: false, panel: "other" });
  assert.equal(parts.context.attrs["data-theme-hue"], undefined);
  assert.equal(parts.meter.classes.has("bob-freshness-meter-over"), false);
});

test("t footer sheds remaining groups before its other content when space is tight", () => {
  const groupNodes = [new Node(), new Node()];
  const parts = {
    groups: Object.assign(new Node(), { _bobFreshnessGroupNodes: groupNodes, _bobFreshnessGroupsMore: new Node() }),
    detail: new Node(), hint: new Node(), meter: new Node(),
  };
  const result = freshnessFooterFit({ clientWidth: 20, scrollWidth: 100 }, parts, {
    panel: "today", groupsText: "BUILD 1 · FIX 2", detailText: "worked today",
    hintText: "Ctrl+Enter done", meterText: "2 sessions",
  });
  assert.equal(result.groupsShown, 0);
  assert.equal(result.detail, false);
  assert.equal(result.hint, false);
  assert.equal(result.meter, false);
});
