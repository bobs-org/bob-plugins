const assert = require("node:assert/strict");
const Module = require("node:module");
const test = require("node:test");

class TestPlugin { registerEvent(ref) { (this.registeredEvents ||= []).push(ref); } }
class TestMarkdownView {}
const originalLoad = Module._load;
Module._load = function loadWithObsidianStubs(request, parent, isMain) {
  if (request === "obsidian") return { MarkdownView: TestMarkdownView, Notice: class {}, Platform: { isDesktopApp: true }, Plugin: TestPlugin, normalizePath: (value) => value, parseYaml: () => ({}) };
  if (request === "@codemirror/state") return { Prec: { highest: (value) => value } };
  if (request === "@codemirror/view") return { EditorView: { updateListener: { of: (listener) => ({ listener }) } }, keymap: { of: (value) => value } };
  return originalLoad.call(this, request, parent, isMain);
};
const LedgerToolsPlugin = require("../plugins/bob-ledger-tools/main.js");
const { createBurstRefreshCoordinator } = LedgerToolsPlugin.helpers;
Module._load = originalLoad;

class FakeTimers {
  constructor() { this.time = 0; this.next = 1; this.rows = new Map(); }
  setTimeout = (callback, delay = 0) => {
    const id = this.next++;
    this.rows.set(id, { id, callback, at: this.time + Math.max(0, Number(delay) || 0) });
    return id;
  };
  clearTimeout = (id) => { this.rows.delete(id); };
  runNext() {
    const next = Array.from(this.rows.values()).sort((a, b) => a.at - b.at || a.id - b.id)[0];
    if (!next) return false;
    this.time = Math.max(this.time, next.at);
    this.rows.delete(next.id);
    next.callback();
    return true;
  }
  runAt(at) {
    const next = Array.from(this.rows.values()).filter((row) => row.at === at).sort((a, b) => a.id - b.id)[0];
    if (!next) return false;
    this.time = Math.max(this.time, next.at);
    this.rows.delete(next.id);
    next.callback();
    return true;
  }
  advance(ms) {
    const end = this.time + ms;
    while (true) {
      const next = Array.from(this.rows.values()).filter((row) => row.at <= end).sort((a, b) => a.at - b.at || a.id - b.id)[0];
      if (!next) break;
      this.time = next.at;
      this.rows.delete(next.id);
      next.callback();
    }
    this.time = end;
  }
}

class Events {
  constructor() { this.listeners = new Map(); }
  on(name, callback) {
    const rows = this.listeners.get(name) || [];
    rows.push(callback);
    this.listeners.set(name, rows);
    return { name, callback };
  }
  emit(name, ...args) { for (const callback of this.listeners.get(name) || []) callback(...args); }
}

test("metadata parsing starts a burst and coalesces relation-index-publish", () => {
  const timers = new FakeTimers();
  const vault = new Events();
  const metadata = new Events();
  const plugin = Object.create(LedgerToolsPlugin.prototype);
  plugin.app = { vault, metadataCache: metadata };
  plugin.registerEvent = () => {};
  const coordinator = plugin.setupBurstRefreshCoordinator({ now: () => timers.time, setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout });

  vault.emit("modify", { path: "notes/one.md" });
  metadata.emit("changed", { path: "notes/one.md" });
  assert.equal(coordinator.isActive(), false, "duplicate vault/metadata delivery for one path is isolated");
  metadata.emit("changed", { path: "notes/two.md" });
  assert.equal(coordinator.isActive(), true, "cold-index metadata parsing starts a burst");

  let publishes = 0;
  assert.equal(plugin.burstRefreshRunLane("relation-index-publish", () => { publishes += 1; }), false, "publish work coalesces while the burst is active");
  assert.equal(publishes, 0);
  metadata.emit("changed", { path: "notes/three.md" });
  assert.equal(plugin.burstRefreshRunLane("relation-index-publish", () => { publishes += 1; }), false, "later metadata keeps coalescing the same lane");
  timers.advance(149);
  assert.equal(coordinator.isActive(), true, "metadata parsing extends the burst");
  assert.equal(publishes, 0, "nothing publishes before quiet release");
  timers.advance(1);
  assert.equal(coordinator.isActive(), false, "quiet release occurs after 150 ms");
  assert.equal(publishes, 1, "quiet release publishes the coalesced lane once");

  vault.emit("rename", { path: "notes/renamed.md" }, "notes/old.md");
  assert.equal(coordinator.isActive(), true, "rename observes both the removed and new identity");
  plugin.teardownBurstRefreshCoordinator();
  timers.advance(5000);
  assert.equal(coordinator.pendingLanes().length, 0);
  assert.equal(coordinator.isActive(), false);
});

test("isolated edits run immediately and a quiet release slices coalesced lanes one per timer", () => {
  const timers = new FakeTimers();
  const coordinator = createBurstRefreshCoordinator({ now: () => timers.time, setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout });
  const calls = new Map();
  const run = (lane, value) => coordinator.run(lane, () => calls.set(lane, value));
  run("isolated", 1);
  assert.equal(calls.get("isolated"), 1, "an isolated lane does not gain a new debounce");

  coordinator.observe("notes/a.md");
  timers.advance(20);
  coordinator.observe("notes/b.md");
  const lanes = ["relation-publish", "plan", "widgets", "dashboard", "stats", "day-strip", "freshness", "dependency", "review"];
  for (const lane of lanes) {
    run(lane, 1);
    run(lane, 2);
  }
  assert.equal(calls.get("plan"), undefined, "expensive work waits while the burst is active");
  assert.equal(coordinator.pendingLanes().length, 9);
  timers.advance(149);
  assert.equal(calls.get("plan"), undefined);
  timers.runNext();
  assert.equal(coordinator.isActive(), false);
  assert.equal(calls.get(lanes[0]), 2, "the first lane runs in the release task");
  assert.equal(calls.get(lanes[1]), undefined, "the next lane waits for a macrotask");
  assert.equal(coordinator.pendingLanes().length, lanes.length - 1);
  for (const lane of lanes.slice(1)) {
    assert.equal(timers.runNext(), true, "each remaining lane has its own timer callback");
    assert.equal(calls.get(lane), 2, `${lane} uses the newest facts and runs once`);
    assert.equal(coordinator.hasQueued(lane), false);
  }
  assert.equal(coordinator.pendingLanes().length, 0);
  for (const lane of lanes) {
    assert.equal(calls.get(lane), 2, `${lane} uses the newest facts and runs once`);
  }
});

test("re-queue during slicing replaces a pending lane without changing insertion order", () => {
  const timers = new FakeTimers();
  const coordinator = createBurstRefreshCoordinator({ now: () => timers.time, setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout });
  const calls = [];
  coordinator.observe("notes/a.md");
  timers.advance(10);
  coordinator.observe("notes/b.md");
  coordinator.run("first", () => {
    calls.push("first");
    coordinator.run("first", () => calls.push("first-duplicate"));
    coordinator.run("third", () => calls.push("third-old"));
    coordinator.run("second", () => calls.push("second-new"));
  });
  coordinator.run("second", () => calls.push("second-old"));
  coordinator.run("third", () => calls.push("third-old"));
  timers.advance(149);
  timers.runNext();
  assert.deepEqual(calls, ["first"], "only the first lane runs in the release task");
  assert.equal(coordinator.pendingLanes().length, 2);
  timers.runNext();
  timers.runNext();
  assert.deepEqual(calls, ["first", "second-new", "third-old"]);
});

test("a direct run during slicing consumes its pending slice", () => {
  const timers = new FakeTimers();
  const coordinator = createBurstRefreshCoordinator({ now: () => timers.time, setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout });
  const calls = [];
  coordinator.observe("notes/a.md");
  timers.advance(10);
  coordinator.observe("notes/b.md");
  coordinator.run("first", () => calls.push("first"));
  coordinator.run("direct", () => calls.push("queued-old"));
  timers.advance(149);
  timers.runNext();
  assert.deepEqual(calls, ["first"]);
  coordinator.run("direct", () => calls.push("direct-now"));
  assert.deepEqual(calls, ["first", "direct-now"]);
  assert.equal(coordinator.hasQueued("direct"), false);
  timers.runNext();
  assert.deepEqual(calls, ["first", "direct-now"]);
  assert.equal(coordinator.pendingLanes().length, 0);
});

test("a sliced drain suppresses completed lanes and queues new lanes between tasks", () => {
  const timers = new FakeTimers();
  const coordinator = createBurstRefreshCoordinator({ now: () => timers.time, setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout });
  const calls = [];
  coordinator.observe("notes/a.md");
  timers.advance(10);
  coordinator.observe("notes/b.md");
  coordinator.run("first", () => calls.push("first"));
  coordinator.run("second", () => calls.push("second"));
  timers.advance(149);
  timers.runNext();

  coordinator.run("first", () => calls.push("first-duplicate"));
  coordinator.run("third", () => calls.push("third"));
  assert.deepEqual(calls, ["first"], "completed lanes stay coalesced and new work waits for a slice");
  assert.equal(coordinator.hasQueued("third"), true);

  timers.runNext();
  assert.deepEqual(calls, ["first", "second"]);
  timers.runNext();
  assert.deepEqual(calls, ["first", "second", "third"]);
});

test("a bypass during an active sliced flush consumes the pending lane", () => {
  const timers = new FakeTimers();
  const coordinator = createBurstRefreshCoordinator({ now: () => timers.time, setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout });
  const calls = [];
  coordinator.observe("notes/a.md");
  timers.time = 10;
  coordinator.observe("notes/b.md");
  coordinator.run("first", () => calls.push("first"));
  coordinator.run("bypass", () => calls.push("queued-old"));
  timers.time = 2009;
  coordinator.observe("notes/c.md");
  assert.equal(timers.runAt(2010), true, "maximum deferral begins the sliced flush");
  assert.deepEqual(calls, ["first"]);
  coordinator.run("bypass", () => calls.push("bypass-now"), { bypass: true });
  assert.deepEqual(calls, ["first", "bypass-now"]);
  assert.equal(coordinator.hasQueued("bypass"), false);
  timers.runNext();
  assert.deepEqual(calls, ["first", "bypass-now"]);
});

test("dispose mid-flush cancels the pending slice timer and drops remaining lanes", () => {
  const timers = new FakeTimers();
  const coordinator = createBurstRefreshCoordinator({ now: () => timers.time, setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout });
  const calls = [];
  coordinator.observe("notes/a.md");
  timers.advance(10);
  coordinator.observe("notes/b.md");
  coordinator.run("first", () => calls.push("first"));
  coordinator.run("second", () => calls.push("second"));
  coordinator.run("third", () => calls.push("third"));
  timers.advance(149);
  timers.runNext();
  assert.deepEqual(calls, ["first"]);
  coordinator.dispose();
  assert.equal(coordinator.pendingLanes().length, 0);
  timers.advance(5000);
  assert.deepEqual(calls, ["first"]);
});

test("continuous bursts across two maximum-deferral intervals share one slice chain", () => {
  const timers = new FakeTimers();
  const coordinator = createBurstRefreshCoordinator({ now: () => timers.time, setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout });
  const calls = [];
  coordinator.observe("notes/a.md");
  timers.time = 1;
  coordinator.observe("notes/b.md");
  coordinator.run("first", () => calls.push("first"));
  coordinator.run("second", () => calls.push("second"));
  timers.time = 1900;
  coordinator.observe("notes/c.md");
  assert.equal(timers.runAt(2001), true, "the first maximum-deferral timer fires");
  assert.deepEqual(calls, ["first"], "maximum deferral starts one lane and schedules its successor");
  coordinator.run("third", () => calls.push("third"));
  timers.time = 3900;
  coordinator.observe("notes/d.md");
  assert.equal(timers.runAt(4001), true, "the second maximum-deferral timer fires before pending slices");
  assert.deepEqual(calls, ["first"], "the second cap merges work into the existing chain");
  timers.runNext();
  assert.deepEqual(calls, ["first", "second"]);
  timers.runNext();
  assert.deepEqual(calls, ["first", "second", "third"]);
});

test("an explicit bypass consumes queued passive work; a sustained stream flushes every two seconds", () => {
  const timers = new FakeTimers();
  const coordinator = createBurstRefreshCoordinator({ now: () => timers.time, setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout });
  let statsCalls = 0;
  coordinator.observe("notes/a.md");
  timers.advance(10);
  coordinator.observe("notes/b.md");
  coordinator.run("stats", () => { statsCalls += 1; });
  coordinator.run("stats", () => { statsCalls += 10; });
  coordinator.run("stats", () => { statsCalls += 100; }, { bypass: true });
  assert.equal(statsCalls, 100, "explicit completion refresh runs now and replaces the queued copy");
  coordinator.run("visibility", () => { statsCalls += 1000; });
  coordinator.run("visibility", () => { statsCalls += 10000; }, { bypass: true });
  assert.equal(statsCalls, 10100, "visibility catch-up can consume queued passive work immediately");
  timers.advance(150);
  assert.equal(statsCalls, 10100, "quiet release does not duplicate explicit refreshes");

  coordinator.observe("notes/c.md");
  timers.advance(20);
  coordinator.observe("notes/d.md");
  coordinator.run("long-stream", () => { statsCalls += 1; });
  for (let index = 0; index < 20; index += 1) {
    timers.advance(100);
    coordinator.observe(`notes/stream-${index}.md`);
  }
  assert.equal(statsCalls, 10101, "maximum deferral releases queued work at two seconds");
  assert.equal(coordinator.isActive(), true, "the coordinator keeps tracking a sustained stream");
  coordinator.run("long-stream", () => { statsCalls += 10; });
  timers.advance(149);
  coordinator.observe("notes/stream-end.md");
  timers.advance(150);
  assert.equal(statsCalls, 10111, "quiet release flushes the newer post-cap work once");
});

test("an in-flight lane gets one follow-up and unload drops queued callbacks", async () => {
  const timers = new FakeTimers();
  const coordinator = createBurstRefreshCoordinator({ now: () => timers.time, setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout });
  let settle;
  let calls = 0;
  coordinator.run("async-stats", () => {
    calls += 1;
    return new Promise((resolve) => { settle = resolve; });
  });
  coordinator.observe("notes/a.md");
  timers.advance(5);
  coordinator.observe("notes/b.md");
  for (let index = 0; index < 4; index += 1) coordinator.run("async-stats", () => { calls += 1; });
  timers.advance(150);
  assert.equal(calls, 2, "multiple invalidations during an in-flight request create one follow-up");
  settle();
  await Promise.resolve();

  coordinator.observe("notes/c.md");
  timers.advance(5);
  coordinator.observe("notes/d.md");
  coordinator.run("unload", () => { calls += 100; });
  coordinator.dispose();
  timers.advance(5000);
  assert.equal(calls, 2, "unload cancels timers and drops queued callbacks");
});

test("integrated refresh schedulers intercept timers that were already pending", () => {
  const timers = new FakeTimers();
  const previousWindow = global.window;
  global.window = { setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout };
  try {
    const plugin = Object.create(LedgerToolsPlugin.prototype);
    plugin.burstRefreshCoordinator = createBurstRefreshCoordinator({ now: () => timers.time, setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout });
    plugin.burstRefreshWasTornDown = false;
    const calls = Object.create(null);
    const bump = (name) => () => { calls[name] = (calls[name] || 0) + 1; };
    plugin.rerenderPlanBlocks = bump("plan");
    plugin.refreshReadyBadges = bump("ready");
    plugin.refreshDashboardLaneBadges = bump("dashboard-lane");
    plugin.refreshDashboardCollectionChips = bump("dashboard-collections");
    plugin.refreshReadyNotesBlocks = bump("ready-notes");
    plugin.refreshCrowdedChips = bump("crowded");
    plugin.updateFreshnessStatusBar = bump("freshness-status");
    plugin.refreshReviewChips = bump("review");
    plugin.rebuildFreshnessMarkSnapshot = bump("freshness-snapshot");
    plugin.refreshFreshnessMarkEditors = bump("freshness-editors");
    plugin.refreshNoteReadyReadingChips = bump("note-ready");
    plugin.refreshNoteReadyHeadingEditors = bump("note-heading");
    plugin.refreshDependencyChipEditors = bump("dependency");
    plugin.refreshDashboardCollectionChips = bump("dashboard-collections");
    plugin.revalidateStatsBlocks = bump("stats");
    plugin.statsBumpChangeGen = () => { calls.statsGeneration = (calls.statsGeneration || 0) + 1; };
    plugin.statsBlockViews = new Set([{}]);
    plugin.dayStripCheckAll = bump("day-strip");
    plugin.dayStripLocalNow = () => "";
    plugin.dayStripViewsStore = () => new Set();
    plugin.dayStripBurstPaintKeys = new Set();
    const originalDayStripRepaint = plugin.dayStripRepaintForKey;
    plugin.dayStripRepaintForKey = function repaintForKey(key) {
      if (this.dayStripBurstPaintFlushing === true) {
        calls[`day-strip-paint-${key}`] = (calls[`day-strip-paint-${key}`] || 0) + 1;
      }
      return originalDayStripRepaint.call(this, key);
    };
    plugin.planBlockRerenderTimer = null;
    plugin.readyRefreshTimer = null;
    plugin.dashboardLaneRefreshTimer = null;
    plugin.dashboardCollectionsRefreshTimer = null;
    plugin.reviewRefreshTimer = null;
    plugin.freshnessMarksTimer = null;
    plugin.noteReadyHeadingsRefreshTimer = null;
    plugin.dependencyChipsTimer = null;
    plugin.readyNotesRefreshTimer = null;
    plugin.crowdedRefreshTimer = null;
    plugin.freshnessStatusTimer = null;
    plugin.statsRevalidateTimer = null;
    plugin.dayStripRecheckTimer = null;

    plugin.schedulePlanBlockRerender();
    plugin.burstRefreshCoordinator.observe("notes/first.md");
    timers.advance(20);
    plugin.burstRefreshCoordinator.observe("notes/second.md");
    plugin.schedulePlanBlockRerender();
    plugin.scheduleLiveWidgetRefresh();
    plugin.scheduleDashboardCollectionsRefresh();
    plugin.scheduleStatsRevalidateForFile({ path: "notes/stat.md" });
    plugin.dayStripScheduleRecheck();
    plugin.dayStripRepaintForKey("week-one");
    plugin.dayStripRepaintForKey("week-two");
    plugin.scheduleStatsRevalidate("command-mode");
    assert.equal(calls.stats, 1, "command completion bypasses its queued passive stats refresh");
    assert.equal(calls.statsGeneration, 2, "stats generations advance immediately for each invalidation");
    timers.advance(150);

    assert.equal(calls.plan, 1, "the previously scheduled plan timer is canceled and released once");
    assert.equal(calls.ready, 1);
    assert.equal(calls["dashboard-lane"], 1);
    assert.equal(calls["dashboard-collections"], 1);
    assert.equal(calls["freshness-snapshot"], 1);
    assert.equal(calls["freshness-editors"], 1);
    assert.equal(calls.review, 1);
    assert.equal(calls["ready-notes"], 1);
    assert.equal(calls.crowded, 1);
    assert.equal(calls["freshness-status"], 1);
    assert.equal(calls["note-ready"], 1);
    assert.equal(calls["note-heading"], 1);
    assert.equal(calls.dependency, 1);
    assert.equal(calls["day-strip"], 1);
    assert.equal(calls["day-strip-paint-week-one"], 1);
    assert.equal(calls["day-strip-paint-week-two"], 1);
    assert.equal(calls.stats, 1, "bypass consumes the queued copy");
  } finally {
    global.window = previousWindow;
  }
});

function makePlanPaintPlugin(timers) {
  const plugin = Object.create(LedgerToolsPlugin.prototype);
  plugin.burstRefreshCoordinator = createBurstRefreshCoordinator({
    now: () => timers.time,
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout,
  });
  plugin.burstRefreshWasTornDown = false;
  let paints = 0;
  plugin.paintPlanBlock = () => {
    paints += 1;
  };
  plugin.planBlockViews = new Set([{ el: {}, sourcePath: "notes/plan.md" }]);
  const bump = () => {};
  plugin.refreshReadyBadges = bump;
  plugin.refreshDashboardLaneBadges = bump;
  plugin.refreshDashboardCollectionChips = bump;
  plugin.refreshReadyNotesBlocks = bump;
  plugin.refreshCrowdedChips = bump;
  plugin.updateFreshnessStatusBar = bump;
  plugin.refreshReviewChips = bump;
  plugin.rebuildFreshnessMarkSnapshot = bump;
  plugin.refreshFreshnessMarkEditors = bump;
  plugin.refreshNoteReadyReadingChips = bump;
  plugin.refreshNoteReadyHeadingEditors = bump;
  plugin.refreshDependencyChipEditors = bump;
  plugin.refreshProgressMarkEditors = bump;
  plugin.refreshUnblockedGlyphEditors = bump;
  plugin.refreshFreesMarkEditors = bump;
  plugin.refreshOffClockLinkChips = bump;
  plugin.refreshKeepMovingMarkEditors = bump;
  plugin.refreshTodayMarkEditors = bump;
  plugin.refreshTaskLinkMarkEditors = bump;
  plugin.refreshEventLinkTimes = bump;
  plugin.refreshBlockMarkEditors = bump;
  plugin.planBlockRerenderTimer = null;
  plugin.readyRefreshTimer = null;
  plugin.dashboardLaneRefreshTimer = null;
  plugin.dashboardCollectionsRefreshTimer = null;
  plugin.reviewRefreshTimer = null;
  plugin.freshnessMarksTimer = null;
  plugin.noteReadyHeadingsRefreshTimer = null;
  plugin.dependencyChipsTimer = null;
  plugin.readyNotesRefreshTimer = null;
  plugin.crowdedRefreshTimer = null;
  plugin.freshnessStatusTimer = null;
  plugin.progressMarksTimer = null;
  plugin.unblockedGlyphTimer = null;
  plugin.freesMarksTimer = null;
  plugin.offClockLinkChipsTimer = null;
  plugin.keepMovingMarksTimer = null;
  plugin.todayMarksTimer = null;
  plugin.taskLinkMarksTimer = null;
  plugin.eventLinkTimesTimer = null;
  plugin.blockMarksTimer = null;
  return {
    plugin,
    paints: () => paints,
  };
}

test("live-widget fan-out paints each plan block once outside a burst", () => {
  const timers = new FakeTimers();
  const previousWindow = global.window;
  global.window = { setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout };
  try {
    const { plugin, paints } = makePlanPaintPlugin(timers);
    plugin.scheduleLiveWidgetRefresh();
    assert.equal(paints(), 0, "the 150 ms timer has not drained yet");
    timers.advance(149);
    assert.equal(paints(), 0);
    timers.advance(1);
    assert.equal(paints(), 1, "one registered plan block paints once");
  } finally {
    global.window = previousWindow;
  }
});

test("live-widget fan-out waits for quiet release during a burst, then paints once", () => {
  const timers = new FakeTimers();
  const previousWindow = global.window;
  global.window = { setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout };
  try {
    const { plugin, paints } = makePlanPaintPlugin(timers);
    plugin.burstRefreshCoordinator.observe("notes/first.md");
    timers.advance(20);
    plugin.burstRefreshCoordinator.observe("notes/second.md");
    plugin.scheduleLiveWidgetRefresh();
    assert.equal(paints(), 0, "plan blocks wait while the burst is active");
    timers.advance(149);
    assert.equal(paints(), 0);
    timers.advance(1);
    assert.equal(paints(), 1, "quiet release paints each registered plan block once");
  } finally {
    global.window = previousWindow;
  }
});

test("live-widget bypass during a burst paints immediately and not again on release", () => {
  const timers = new FakeTimers();
  const previousWindow = global.window;
  global.window = { setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout };
  try {
    const { plugin, paints } = makePlanPaintPlugin(timers);
    plugin.burstRefreshCoordinator.observe("notes/first.md");
    timers.advance(20);
    plugin.burstRefreshCoordinator.observe("notes/second.md");
    plugin.scheduleLiveWidgetRefresh({ bypass: true });
    assert.equal(paints(), 1, "bypass paints once immediately");
    timers.advance(150);
    assert.equal(paints(), 1, "quiet release does not paint again");
  } finally {
    global.window = previousWindow;
  }
});

test("freshness rollover with a new date repaints plan blocks", () => {
  const timers = new FakeTimers();
  const previousWindow = global.window;
  global.window = { setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout };
  try {
    const { plugin, paints } = makePlanPaintPlugin(timers);
    plugin.freshnessMemo = { dateText: "2026-05-15" };
    plugin.freshnessEnsureMemo = (now) => {
      plugin.freshnessMemo = { dateText: plugin.freshnessTodayText(now) };
      return plugin.freshnessMemo;
    };
    const next = new Date(2026, 4, 16, 0, 1, 0);
    assert.equal(plugin.refreshFreshnessForRollover(next), true);
    assert.equal(paints(), 1, "rollover bypasses the debounce and paints immediately");
    timers.advance(150);
    assert.equal(paints(), 1, "no second paint after the debounce window");
    assert.equal(plugin.refreshFreshnessForRollover(next), false, "same date does not roll again");
    assert.equal(paints(), 1);
  } finally {
    global.window = previousWindow;
  }
});

test("continuations run every slice in one flush and freshFacts repaints once", () => {
  const timers = new FakeTimers();
  const coordinator = createBurstRefreshCoordinator({ now: () => timers.time, setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout });
  const calls = [];
  coordinator.observe("notes/a.md");
  timers.advance(10);
  coordinator.observe("notes/b.md");
  coordinator.run("first", () => {
    calls.push("first");
    coordinator.run("freshness-memo-slice", () => calls.push("slice-1"), { continuation: true });
    coordinator.run("freshness-memo-slice", () => calls.push("slice-2"), { continuation: true });
  });
  coordinator.run("second", () => calls.push("second"));
  timers.advance(149);
  timers.runNext();
  assert.deepEqual(calls, ["first", "slice-1", "slice-2"], "continuations never dedupe");
  assert.equal(coordinator.hasQueued("freshness-memo-slice"), false, "continuations consume no queued lane");
  coordinator.run("second", () => calls.push("second-again"), { freshFacts: true });
  timers.runNext();
  assert.ok(calls.includes("second-again"), "freshFacts forgets the flushed lane and re-runs it once");
  const before = calls.length;
  coordinator.run("second", () => calls.push("second-dup"));
  timers.advance(200);
  assert.equal(calls.length, before + 1, "plain lanes still run once per flush");
});

function heldCoordinator() {
  const timers = new FakeTimers();
  const coordinator = createBurstRefreshCoordinator({ now: () => timers.time, setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout });
  const calls = [];
  return { timers, coordinator, calls, run: (lane, options) => coordinator.run(lane, () => calls.push(lane), options) };
}

test("a hold queues ordinary lanes and its release drains them one per task", () => {
  const { timers, coordinator, calls, run } = heldCoordinator();
  const release = coordinator.hold();
  assert.equal(coordinator.isActive(), true, "a hold reads as active, so schedulers hand their timers over");
  assert.equal(run("cards"), false);
  assert.equal(run("marks"), false);
  assert.equal(run("cards"), false, "a repeat replaces the queued copy");
  assert.equal(run("urgent", { bypass: true }), true);
  assert.equal(run("slice", { continuation: true }), true);
  assert.equal(run("counts", { freshFacts: true }), false);
  timers.advance(2000);
  assert.deepEqual(calls, ["urgent", "slice"], "only bypass and continuation lanes run");

  release();
  assert.equal(coordinator.isActive(), false);
  assert.deepEqual(calls, ["urgent", "slice"], "nothing runs inside the caller's own task");
  for (const lane of ["cards", "marks", "counts"]) {
    timers.runNext();
    assert.equal(calls.at(-1), lane);
  }
  assert.equal(calls.length, 5);
  release();
  assert.equal(timers.rows.size, 0, "a second release does nothing, and no timer is left");
});

test("overlapping holds share the first one's deadline, and only the last release drains", () => {
  const { timers, coordinator, calls, run } = heldCoordinator();
  const first = coordinator.hold();
  run("cards");
  timers.advance(1000);
  const second = coordinator.hold();
  first();
  first();
  timers.advance(100);
  assert.deepEqual(calls, [], "releasing the first twice does not release the second");
  second();
  timers.advance(0);
  assert.deepEqual(calls, ["cards"]);

  coordinator.hold();
  run("cards");
  timers.advance(2400);
  const late = coordinator.hold();
  timers.advance(99);
  assert.deepEqual(calls, ["cards"]);
  timers.advance(1);
  assert.deepEqual(calls, ["cards", "cards"], "2.5 s after the first hold the queue drains although nobody released");
  assert.equal(coordinator.isActive(), false);

  const next = coordinator.hold();
  run("marks");
  late();
  timers.advance(100);
  assert.equal(coordinator.isActive(), true, "an expired hold cannot release a newer one");
  assert.deepEqual(calls, ["cards", "cards"]);
  next();
  timers.advance(0);
  assert.deepEqual(calls, ["cards", "cards", "marks"]);
});

test("a hold pauses a drain, and a lane that already ran can queue again", () => {
  const { timers, coordinator, calls, run } = heldCoordinator();
  const start = coordinator.hold();
  for (const lane of ["one", "two", "three"]) run(lane);
  start();
  timers.runNext();
  assert.deepEqual(calls, ["one"]);
  const release = coordinator.hold();
  timers.advance(500);
  assert.deepEqual(calls, ["one"], "the remaining slices wait");
  assert.equal(run("one"), false, "new facts for a finished lane are kept");
  assert.equal(run("two"), false, "a direct run of a paused slice waits too");
  release();
  timers.advance(0);
  assert.deepEqual(calls, ["one", "two", "three", "one"]);
});

test("a hold inside a burst outlasts the maximum flush, then the burst's quiet timer decides", () => {
  const { timers, coordinator, calls, run } = heldCoordinator();
  coordinator.observe("notes/a.md");
  coordinator.observe("notes/b.md");
  run("cards");
  const keepBusy = (ms) => {
    for (let at = 0; at < ms; at += 100) {
      timers.advance(100);
      coordinator.observe("notes/a.md");
    }
  };
  keepBusy(1500);
  const release = coordinator.hold();
  keepBusy(700);
  assert.deepEqual(calls, [], "the 2 s maximum flush leaves a held queue alone");
  release();
  timers.advance(149);
  assert.deepEqual(calls, [], "the burst is still running");
  timers.advance(1);
  assert.deepEqual(calls, ["cards"]);

  // The burst can also end first. The hold then drains the queue itself.
  coordinator.observe("notes/a.md");
  coordinator.observe("notes/b.md");
  run("marks");
  const outlasts = coordinator.hold();
  timers.advance(400);
  assert.deepEqual(calls, ["cards"]);
  outlasts();
  timers.advance(0);
  assert.deepEqual(calls, ["cards", "marks"]);
});

test("a burst still running after a hold keeps new work for lanes its flush already ran", () => {
  const { timers, coordinator, calls, run } = heldCoordinator();
  coordinator.observe("notes/a.md");
  coordinator.observe("notes/b.md");
  run("one");
  run("two");
  timers.time = 1950;
  coordinator.observe("notes/a.md");
  assert.equal(timers.runAt(2000), true, "the maximum flush starts a drain");
  assert.deepEqual(calls, ["one"]);
  coordinator.hold()();
  assert.equal(run("one"), false);
  timers.advance(300);
  assert.deepEqual(calls, ["one", "two", "one"]);
});

test("unload clears holds and timers, and a late take or release is harmless", () => {
  const timers = new FakeTimers();
  const plugin = Object.create(LedgerToolsPlugin.prototype);
  plugin.app = {};
  plugin.registerEvent = () => {};
  const api = plugin.landingHoldApi();
  assert.equal(api.version, 1);
  assert.equal(Object.isFrozen(api), true);
  api.take()();
  const coordinator = plugin.setupBurstRefreshCoordinator({ now: () => timers.time, setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout });
  const release = api.take();
  let ran = 0;
  plugin.burstRefreshRunLane("cards", () => { ran += 1; });
  assert.equal(coordinator.isActive(), true);
  plugin.teardownBurstRefreshCoordinator();
  assert.equal(coordinator.isActive(), false);
  assert.equal(timers.rows.size, 0);
  release();
  coordinator.hold()();
  api.take()();
  timers.advance(5000);
  assert.equal(ran, 0);
  assert.equal(timers.rows.size, 0);
});
