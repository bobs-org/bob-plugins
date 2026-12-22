// Today walk navigation: 5-tier origin, anchor-gap recovery, `]t` / `[t`
// and `]T` / `[T` planners, runtime, toast, and review/lane isolation.
// Covers conformance vectors TW7–TW15.
const assert = require("node:assert/strict");
const Module = require("node:module");
const test = require("node:test");

const notices = [];
global.Notice = class {
  constructor(message) {
    notices.push(message && typeof message === "object" ? "[fragment]" : String(message));
    this.message = message;
  }

  hide() {
    this.hidden = true;
  }
};
global.window = global.window || { setTimeout: (callback) => callback() };
if (typeof global.document === "undefined") {
  // Keep the fallback path: no DOM in these tests unless a case installs one.
}

class TestMarkdownView {}
class TestPlugin {}
const originalLoad = Module._load;
Module._load = function loadWithObsidianStubs(request, parent, isMain) {
  if (request === "obsidian") {
    return {
      MarkdownView: TestMarkdownView,
      Modal: class {},
      Notice: global.Notice,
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
    class TestEditorView {}
    TestEditorView.updateListener = { of: (listener) => ({ listener }) };
    return { EditorView: TestEditorView, keymap: { of: (listener) => ({ listener }) } };
  }
  return originalLoad.call(this, request, parent, isMain);
};

const NavigationHotkeysPlugin = require("../plugins/bob-navigation-hotkeys/main.js");
const { helpers } = NavigationHotkeysPlugin;
Module._load = originalLoad;

const {
  getTodayWalkApi,
  todayWalkResolveEntryLine,
  buildTodayWalkAnchor,
  resolveTodayWalkOrigin,
  planTodayWalkJump,
  planTodayWalkGroupJump,
  buildTodayWalkNoticeModel,
  buildTodayWalkEmptyNoticeModel,
  todayWalkFormatWakeClock,
  formatTodayWalkNoticeText,
  renderTodayWalkNoticeFragment,
  renderTodayWalkEmptyFragment,
  showTodayWalkNotice,
  normalizeBracketRepeatType,
  planBracketRepeat,
  BRACKET_REPEAT_EMPTY_NOTICE,
  BRACKET_MODE_FAMILIES,
  buildBracketModeView,
  createWalkModeApi,
} = helpers;

const DAY = "2026-10-28";
const DAILY = "2026/20261028.md";

function twTask(groupLabel, line, blockId, text, extra = {}) {
  return {
    path: "n.md",
    line,
    blockId,
    text,
    originalMarkdown: `- [ ] #task ${text} ^${blockId}`,
    statusSymbol: " ",
    lane: "pending",
    isBlocked: false,
    isEvent: false,
    offClock: false,
    extraGroups: 0,
    alsoRunningRange: null,
    created: null,
    ...extra,
  };
}

// Build a queue from group specs:
// [{ label, entryLine, tasks: [{line, blockId, text, ...}], running, range,
//    hue, exempt, unnamed }]. Groups keep spec order (ledger order).
function makeTodayQueue(specs, options = {}) {
  const entries = [];
  const groups = [];
  let runningGroupIndex = -1;
  for (const [specIndex, spec] of specs.entries()) {
    const tasks = Array.isArray(spec.tasks) ? spec.tasks : [];
    if (tasks.length === 0) {
      continue;
    }
    const groupId = String(spec.entryLine);
    const label = spec.unnamed ? "Unnamed Pomodoro" : spec.label;
    const groupIndex = groups.length;
    if (spec.running === true) {
      runningGroupIndex = groupIndex;
    }
    for (const [taskIndex, task] of tasks.entries()) {
      entries.push({
        key: `${task.path || "n.md"}:${task.line}`,
        path: task.path || "n.md",
        line: task.line,
        lineNumber: task.line - 1,
        originalMarkdown: task.originalMarkdown || `- [ ] #task ${task.text} ^${task.blockId}`,
        text: task.text,
        blockId: task.blockId,
        statusSymbol: task.statusSymbol || " ",
        statusName: "Todo",
        lane: task.lane || "pending",
        created: task.created || null,
        isEvent: task.isEvent === true,
        isBlocked: task.isBlocked === true,
        offClock: task.offClock === true,
        groupId,
        groupIndex,
        groupRank: taskIndex + 1,
        groupTotal: tasks.length,
        groupLabel: spec.unnamed ? "Unnamed Pomodoro" : spec.label,
        groupHue: spec.hue || null,
        groupExempt: spec.exempt === true,
        groupRunning: spec.running === true,
        groupRange: spec.range || null,
        groupParts: spec.parts || null,
        ledgerLine: task.ledgerLine ?? null,
        extraGroups: task.extraGroups || 0,
        alsoRunningRange: task.alsoRunningRange || null,
        rank: 0,
        total: 0,
      });
    }
    const firstIndex = entries.length - tasks.length;
    groups.push({
      id: groupId,
      entryLine: spec.entryLine,
      endLine: spec.entryLine + 2,
      name: spec.unnamed ? null : spec.label,
      label,
      displayLabel: label,
      parts: spec.parts || null,
      baseHue: spec.hue || null,
      exempt: spec.exempt === true,
      unnamed: spec.unnamed === true,
      running: spec.running === true,
      range: spec.range || null,
      placeholder: false,
      first: null,
      last: null,
      count: tasks.length,
      duplicateIndex: 1,
      duplicateTotal: 1,
      _firstIndex: firstIndex,
    });
  }
  for (const [index, entry] of entries.entries()) {
    entry.rank = index + 1;
    entry.total = entries.length;
  }
  for (const group of groups) {
    group.first = entries[group._firstIndex] || null;
    group.last = entries[group._firstIndex + group.count - 1] || null;
    delete group._firstIndex;
  }
  const linksByLine = {};
  const entrySpanByLine = {};
  if (options.ledger) {
    for (const [line, value] of Object.entries(options.ledger.linksByLine || {})) {
      linksByLine[line] = value;
    }
    for (const [line, value] of Object.entries(options.ledger.entrySpanByLine || {})) {
      entrySpanByLine[line] = value;
    }
  }
  return Object.freeze({
    available: true,
    date: DAY,
    dailyPath: options.dailyPath || null,
    entries: Object.freeze(entries),
    groups: Object.freeze(groups),
    ledgerMap: Object.freeze({
      linksByLine: Object.freeze(linksByLine),
      entrySpanByLine: Object.freeze(entrySpanByLine),
    }),
    counts: Object.freeze({
      total: entries.length,
      groups: groups.length,
      runningGroupIndex,
      linksCount: 0,
      linksCap: 0,
      linksOver: false,
      offClockLinks: 0,
      hasSection: options.hasSection !== false,
      unresolved: options.unresolved || 0,
      snoozed: options.snoozed || 0,
      nextWakeAt: options.nextWakeAt || null,
    }),
  });
}

function makePlugin({ queue, cursor = null, landings = null, failFirstStale = false }) {
  const plugin = Object.create(NavigationHotkeysPlugin.prototype);
  plugin.app = {
    plugins: {
      plugins: {
        "bob-ledger-tools": {
          api: { todayWalk: { version: 1, queue: () => queue } },
        },
      },
    },
    vault: {},
    workspace: {},
  };
  plugin.todayWalkAnchor = null;
  plugin.todayWalkChain = Promise.resolve();
  plugin.todayWalkNotice = null;
  plugin.laneWalkAnchor = { key: "lane", day: DAY };
  plugin.reviewAnchor = { key: "review", day: DAY };
  plugin.reviewLanding = { path: "review.md" };
  plugin.reviewWalkCurrent = { path: "review.md" };
  plugin.reviewWalkBusy = () => false;
  plugin.isVimNormalModeEditor = () => false;
  plugin.laneReleaseDateText = () => DAY;
  plugin.getReviewWalkOriginCursor = () => null;
  plugin.getReviewJumpCursor = () => cursor;
  plugin.getActiveMarkdownView = () => null;
  const calls = [];
  let staleOnce = failFirstStale;
  plugin.landOnWalkEntry = async (entry, options = {}) => {
    calls.push({ key: entry.key, jumpOrigin: options.jumpOrigin === null ? null : "origin" });
    if (staleOnce) {
      staleOnce = false;
      return { ok: false, stale: true, settled: Promise.resolve(false) };
    }
    if (landings) {
      landings.push(entry.key);
    }
    return { ok: true, stale: false, settled: Promise.resolve(true) };
  };
  plugin.readLinkPickerNoteContent = async () => null;
  plugin._todayCalls = calls;
  return plugin;
}

class FakeEl {
  constructor(tag) {
    this.tag = tag;
    this.classes = [];
    this.attrs = {};
    this.children = [];
    this.text = null;
  }

  createEl(tag, options = {}) {
    const el = new FakeEl(tag);
    if (typeof options.cls === "string" && options.cls) {
      el.classes.push(...options.cls.split(/\s+/).filter(Boolean));
    }
    if (typeof options.text === "string") el.text = options.text;
    if (options.attr && typeof options.attr === "object") {
      for (const [key, value] of Object.entries(options.attr)) {
        el.attrs[key] = String(value);
      }
    }
    this.children.push(el);
    return el;
  }

  createDiv(options = {}) {
    return this.createEl("div", options);
  }

  createSpan(options = {}) {
    return this.createEl("span", options);
  }

  setAttribute(key, value) {
    this.attrs[String(key)] = String(value);
  }
}

function collect(node, predicate, out = []) {
  if (predicate(node)) out.push(node);
  for (const child of node.children || []) collect(child, predicate, out);
  return out;
}

function classOf(node) {
  return (node.classes || []).join(" ");
}

function queueKeys(queue) {
  return queue.entries.map((entry) => entry.key);
}

// TW7: cold start — running Pomodoro vs placeholders (running_entry).
test("TW7: forward cold start enters the running Pomodoro first", () => {
  const queue = makeTodayQueue([
    { label: "BUILD", entryLine: 10, tasks: [twTask("BUILD", 1, "a1", "alpha"), twTask("BUILD", 2, "a2", "beta")] },
    { label: "FIX", entryLine: 20, running: true, range: "1400–1425", tasks: [twTask("FIX", 3, "b1", "gamma"), twTask("FIX", 4, "b2", "delta")] },
  ]);
  const plan = planTodayWalkJump(queue, { direction: 1, todayText: DAY });
  assert.equal(plan.kind, "jump");
  assert.equal(plan.entry.text, "gamma");
  assert.equal(plan.origin, "cold");
  assert.equal(plan.wrapped, false);
  const groupPlan = planTodayWalkGroupJump(queue, { direction: 1, todayText: DAY });
  assert.equal(groupPlan.entry.text, "gamma");
});

test("TW7: cold start without a running Pomodoro enters entries[0]", () => {
  const queue = makeTodayQueue([
    { label: "BUILD", entryLine: 10, tasks: [twTask("BUILD", 1, "a1", "alpha")] },
    { label: "FIX", entryLine: 20, tasks: [twTask("FIX", 2, "b1", "beta")] },
  ]);
  assert.equal(planTodayWalkJump(queue, { direction: 1, todayText: DAY }).entry.text, "alpha");
  assert.equal(planTodayWalkGroupJump(queue, { direction: 1, todayText: DAY }).entry.text, "alpha");
});

test("TW7: backward cold start enters the last entry / last group", () => {
  const queue = makeTodayQueue([
    { label: "BUILD", entryLine: 10, running: true, tasks: [twTask("BUILD", 1, "a1", "alpha")] },
    { label: "FIX", entryLine: 20, tasks: [twTask("FIX", 2, "b1", "beta")] },
  ]);
  const plan = planTodayWalkJump(queue, { direction: -1, todayText: DAY });
  assert.equal(plan.entry.text, "beta");
  const groupPlan = planTodayWalkGroupJump(queue, { direction: -1, todayText: DAY });
  assert.equal(groupPlan.entry.text, "beta");
});

test("TW7: counted cold start applies repeat steps with wrap", () => {
  const queue = makeTodayQueue([
    { label: "BUILD", entryLine: 10, running: true, tasks: [twTask("BUILD", 1, "a1", "alpha")] },
    { label: "FIX", entryLine: 20, tasks: [twTask("FIX", 2, "b1", "beta"), twTask("FIX", 3, "b2", "gamma")] },
  ]);
  const plan = planTodayWalkJump(queue, { direction: 1, todayText: DAY, repeat: 3 });
  assert.equal(plan.entry.text, "gamma");
  assert.equal(plan.wrapped, false);
  const wrapped = planTodayWalkJump(queue, { direction: 1, todayText: DAY, repeat: 4 });
  assert.equal(wrapped.entry.text, "alpha");
  assert.equal(wrapped.wrapped, true);
});

// TW8: ]T skips unoccupied Pomodoros; [T from mid-group lands on the
// previous occupied Pomodoro's first task.
test("TW8: ]T cycles occupied groups landing on each first task", () => {
  const queue = makeTodayQueue([
    { label: "BUILD", entryLine: 10, tasks: [twTask("BUILD", 1, "a1", "alpha"), twTask("BUILD", 2, "a2", "beta")] },
    { label: "FIX", entryLine: 20, tasks: [twTask("FIX", 3, "b1", "gamma")] },
  ]);
  const cursor = { path: "n.md", line: 1, text: queue.entries[0].originalMarkdown };
  const first = planTodayWalkGroupJump(queue, { direction: 1, cursor, todayText: DAY });
  assert.equal(first.entry.text, "gamma");
  assert.equal(first.wrapped, false);
  const wrapCursor = { path: "n.md", line: 3, text: queue.entries[2].originalMarkdown };
  const wrapped = planTodayWalkGroupJump(queue, { direction: 1, cursor: wrapCursor, todayText: DAY });
  assert.equal(wrapped.entry.text, "alpha");
  assert.equal(wrapped.wrapped, true);
});

test("TW8: [T from mid-group lands on the previous occupied Pomodoro first", () => {
  const queue = makeTodayQueue([
    { label: "BUILD", entryLine: 10, tasks: [twTask("BUILD", 1, "a1", "alpha"), twTask("BUILD", 2, "a2", "beta")] },
    { label: "FIX", entryLine: 20, tasks: [twTask("FIX", 3, "b1", "gamma"), twTask("FIX", 4, "b2", "delta")] },
  ]);
  const midCursor = { path: "n.md", line: 4, text: queue.entries[3].originalMarkdown };
  const plan = planTodayWalkGroupJump(queue, { direction: -1, cursor: midCursor, todayText: DAY });
  assert.equal(plan.entry.text, "alpha");
  assert.equal(plan.wrapped, false);
});

test("TW8: duplicate Pomodoro names stay distinct groups", () => {
  const queue = makeTodayQueue([
    { label: "BUILD", entryLine: 10, tasks: [twTask("BUILD", 1, "a1", "alpha")] },
    { label: "BUILD", entryLine: 30, tasks: [twTask("BUILD", 3, "b1", "beta")] },
  ]);
  assert.equal(queue.groups.length, 2);
  const cursor = { path: "n.md", line: 1, text: queue.entries[0].originalMarkdown };
  const plan = planTodayWalkGroupJump(queue, { direction: 1, cursor, todayText: DAY });
  assert.equal(plan.entry.text, "beta");
});

// TW9: single-Pomodoro / single-entry wrap.
test("TW9: single entry self-wraps with alreadyThere", () => {
  const queue = makeTodayQueue([
    { label: "BUILD", entryLine: 10, tasks: [twTask("BUILD", 1, "a1", "alpha")] },
  ]);
  const plan = planTodayWalkJump(queue, { direction: 1, todayText: DAY });
  assert.equal(plan.entry.text, "alpha");
  assert.equal(plan.wrapped, true);
  assert.equal(plan.alreadyThere, true);
  const groupPlan = planTodayWalkGroupJump(queue, { direction: -1, todayText: DAY });
  assert.equal(groupPlan.entry.text, "alpha");
  assert.equal(groupPlan.wrapped, true);
  assert.equal(groupPlan.alreadyThere, true);
});

test("TW9: single group with several tasks wraps end to start", () => {
  const queue = makeTodayQueue([
    { label: "BUILD", entryLine: 10, tasks: [twTask("BUILD", 1, "a1", "alpha"), twTask("BUILD", 2, "a2", "beta")] },
  ]);
  const cursor = { path: "n.md", line: 2, text: queue.entries[1].originalMarkdown };
  const plan = planTodayWalkJump(queue, { direction: 1, cursor, todayText: DAY });
  assert.equal(plan.entry.text, "alpha");
  assert.equal(plan.wrapped, true);
});

// TW10: counted walks land once with one jump (planner folds repeat into a
// single plan; runtime performs a single landing).
test("TW10: counted 3]t lands on the third entry in one plan", () => {
  const queue = makeTodayQueue([
    { label: "BUILD", entryLine: 10, tasks: [twTask("BUILD", 1, "a1", "a"), twTask("BUILD", 2, "a2", "b"), twTask("BUILD", 3, "a3", "c"), twTask("BUILD", 4, "a4", "d")] },
  ]);
  const plan = planTodayWalkJump(queue, { direction: 1, todayText: DAY, repeat: 3 });
  assert.equal(plan.entry.text, "c");
  assert.equal(plan.rank, 3);
  assert.equal(plan.wrapped, false);
});

test("TW10: counted 2]T steps two occupied groups", () => {
  const queue = makeTodayQueue([
    { label: "A", entryLine: 10, tasks: [twTask("A", 1, "a1", "a")] },
    { label: "B", entryLine: 20, tasks: [twTask("B", 2, "b1", "b")] },
    { label: "C", entryLine: 30, tasks: [twTask("C", 3, "c1", "c")] },
  ]);
  const plan = planTodayWalkGroupJump(queue, { direction: 1, todayText: DAY, repeat: 2 });
  assert.equal(plan.entry.text, "b");
  const wrapped = planTodayWalkGroupJump(queue, { direction: 1, todayText: DAY, repeat: 4 });
  assert.equal(wrapped.entry.text, "a");
  assert.equal(wrapped.wrapped, true);
});

test("TW10: counted runtime lands once with a single jump origin", async () => {
  notices.length = 0;
  const queue = makeTodayQueue([
    { label: "BUILD", entryLine: 10, tasks: [twTask("BUILD", 1, "a1", "a"), twTask("BUILD", 2, "a2", "b"), twTask("BUILD", 3, "a3", "c")] },
  ]);
  const landings = [];
  const plugin = makePlugin({ queue, landings });
  plugin.getReviewWalkOriginCursor = () => ({ token: 7 });
  const ok = await plugin.jumpToTodayTask(1, { repeat: 3 });
  assert.equal(ok, true);
  assert.deepEqual(landings, [queue.entries[2].key]);
  assert.equal(plugin._todayCalls.length, 1);
  assert.equal(plugin._todayCalls[0].jumpOrigin, "origin");
});

test("TW10: single-item self-wrap re-lands without a jump origin", async () => {
  const queue = makeTodayQueue([
    { label: "BUILD", entryLine: 10, tasks: [twTask("BUILD", 1, "a1", "a")] },
  ]);
  const landings = [];
  const plugin = makePlugin({ queue, landings });
  const ok = await plugin.jumpToTodayTask(1);
  assert.equal(ok, true);
  assert.deepEqual(landings, [queue.entries[0].key]);
  assert.equal(plugin._todayCalls[0].jumpOrigin, null);
});

test("TW10: 2]] repeats the t walk once via the repeat registry", () => {
  const forward = planBracketRepeat("t", 1);
  assert.deepEqual(forward, { method: "jumpToTodayTask", args: [1] });
  const backward = planBracketRepeat("t", -1);
  assert.deepEqual(backward, { method: "jumpToTodayTask", args: [-1] });
  assert.equal(normalizeBracketRepeatType("t"), "t");
  assert.ok(String(BRACKET_REPEAT_EMPTY_NOTICE).includes("]t"));
});

// TW11: stale lines reject once and retry from the refreshed queue.
test("TW11: resolve requires both the queue line and a unique open task", () => {
  const entry = {
    key: "n.md:a1",
    path: "n.md",
    line: 2,
    originalMarkdown: "- [ ] #task alpha ^a1",
    blockId: "a1",
  };
  const good = ["# Notes", "- [ ] #task alpha ^a1", ""].join("\n");
  const resolved = todayWalkResolveEntryLine(good, entry);
  assert.equal(resolved.ok, true);
  assert.equal(resolved.line, 1);
  const duplicated = ["- [ ] #task alpha ^a1", "- [ ] #task copy ^a1"].join("\n");
  assert.equal(todayWalkResolveEntryLine(duplicated, entry).ok, false);
  const closed = ["# Notes", "- [x] #task alpha ^a1"].join("\n");
  assert.equal(todayWalkResolveEntryLine(closed, entry).ok, false);
  const nonTask = ["# Notes", "- plain bullet ^a1"].join("\n");
  assert.equal(todayWalkResolveEntryLine(nonTask, entry).ok, false);
  const moved = ["# Notes", "- [ ] #task other ^zz"].join("\n");
  assert.equal(todayWalkResolveEntryLine(moved, entry).ok, false);
});

test("TW11: stale landing re-plans once from the refreshed queue", async () => {
  notices.length = 0;
  const queue = makeTodayQueue([
    { label: "BUILD", entryLine: 10, tasks: [twTask("BUILD", 1, "a1", "alpha")] },
  ]);
  const plugin = makePlugin({ queue, failFirstStale: true });
  const ok = await plugin.jumpToTodayTask(1);
  assert.equal(ok, true);
  assert.equal(plugin._todayCalls.length, 2);
  assert.ok(notices.every((message) => !String(message).includes("try again")));
});

// TW12–TW13: daily-note ## Pomodoros cursor behavior (dive).
function makeDailyQueue() {
  const specs = [
    { label: "BUILD", entryLine: 10, tasks: [twTask("BUILD", 1, "a1", "alpha"), twTask("BUILD", 2, "a2", "beta")] },
    { label: "FIX", entryLine: 20, tasks: [twTask("FIX", 3, "b1", "gamma")] },
  ];
  const queue = makeTodayQueue(specs, { dailyPath: DAILY });
  const linksByLine = {
    11: { entryIndex: 0, groupIndex: 0, groupId: "10", entryLine: 10 },
    12: { entryIndex: 1, groupIndex: 0, groupId: "10", entryLine: 10 },
    21: { entryIndex: 2, groupIndex: 1, groupId: "20", entryLine: 20 },
  };
  const entrySpanByLine = {
    10: { entryLine: 10, endLine: 12, groupIndex: 0, groupId: "10" },
    11: { entryLine: 10, endLine: 12, groupIndex: 0, groupId: "10" },
    12: { entryLine: 10, endLine: 12, groupIndex: 0, groupId: "10" },
    20: { entryLine: 20, endLine: 21, groupIndex: 1, groupId: "20" },
    21: { entryLine: 20, endLine: 21, groupIndex: 1, groupId: "20" },
    22: { entryLine: 20, endLine: 21, groupIndex: 1, groupId: "20" },
  };
  return {
    ...queue,
    ledgerMap: { linksByLine, entrySpanByLine },
  };
}

test("TW12: ]t on a daily Task Link lands on that task as step 1", () => {
  const queue = makeDailyQueue();
  const cursor = { path: DAILY, line: 11, text: "[[n#^a1]]" };
  const origin = resolveTodayWalkOrigin(queue, { cursor, todayText: DAY, direction: 1 });
  assert.equal(origin.kind, "daily-link");
  assert.equal(origin.entryIndex, 0);
  const plan = planTodayWalkJump(queue, { direction: 1, cursor, todayText: DAY });
  assert.equal(plan.entry.text, "alpha");
  const stepped = planTodayWalkJump(queue, { direction: 1, cursor, todayText: DAY, repeat: 2 });
  assert.equal(stepped.entry.text, "beta");
});

test("TW12: ]T on a daily Task Link steps groups from the enclosing Pomodoro", () => {
  const queue = makeDailyQueue();
  const cursor = { path: DAILY, line: 12, text: "[[n#^a2]]" };
  const plan = planTodayWalkGroupJump(queue, { direction: 1, cursor, todayText: DAY });
  assert.equal(plan.entry.text, "gamma");
  const back = planTodayWalkGroupJump(queue, { direction: -1, cursor, todayText: DAY });
  assert.equal(back.entry.text, "gamma");
  assert.equal(back.wrapped, true);
});

test("TW12: ]T and [T use the ledger position of a duplicate-only Pomodoro", () => {
  const queue = makeTodayQueue([
    { label: "BUILD", entryLine: 10, tasks: [twTask("BUILD", 1, "a1", "alpha")] },
    { label: "DUPLICATE ONLY", entryLine: 15, tasks: [] },
    { label: "FIX", entryLine: 20, tasks: [twTask("FIX", 2, "b1", "beta")] },
  ], {
    dailyPath: DAILY,
    ledger: {
      linksByLine: { 16: { entryIndex: 0, groupIndex: -1, groupId: "15", entryLine: 15 } },
      entrySpanByLine: { 16: { entryLine: 15, endLine: 16, groupIndex: -1, groupId: "15" } },
    },
  });
  const cursor = { path: DAILY, line: 16, text: "[[n#^a1]]" };
  const origin = resolveTodayWalkOrigin(queue, { cursor, groupJump: true, todayText: DAY });
  assert.equal(origin.kind, "daily-link");
  assert.equal(origin.entryIndex, 0);
  assert.equal(origin.groupIndex, -1);
  assert.equal(planTodayWalkGroupJump(queue, { direction: 1, cursor, todayText: DAY }).entry.text, "beta");
  assert.equal(planTodayWalkGroupJump(queue, { direction: -1, cursor, todayText: DAY }).entry.text, "alpha");
});

test("TW12: header lines enter the Pomodoro edge, empty headers step past", () => {
  const specs = [
    { label: "BUILD", entryLine: 10, tasks: [twTask("BUILD", 1, "a1", "alpha"), twTask("BUILD", 2, "a2", "beta")] },
    { label: "EMPTY", entryLine: 15, tasks: [] },
    { label: "FIX", entryLine: 20, tasks: [twTask("FIX", 3, "b1", "gamma")] },
  ];
  const queue = {
    ...makeTodayQueue(specs, { dailyPath: DAILY }),
    ledgerMap: {
      linksByLine: {
        11: { entryIndex: 0, groupIndex: 0, groupId: "10", entryLine: 10 },
      },
      entrySpanByLine: {
        10: { entryLine: 10, endLine: 11, groupIndex: 0, groupId: "10" },
        11: { entryLine: 10, endLine: 11, groupIndex: 0, groupId: "10" },
        15: { entryLine: 15, endLine: 15, groupIndex: -1, groupId: "15" },
        20: { entryLine: 20, endLine: 20, groupIndex: 1, groupId: "20" },
      },
    },
  };
  const header = { path: DAILY, line: 10, text: "- [ ] 🍅 14:00 BUILD" };
  assert.equal(planTodayWalkJump(queue, { direction: 1, cursor: header, todayText: DAY }).entry.text, "alpha");
  assert.equal(planTodayWalkJump(queue, { direction: -1, cursor: header, todayText: DAY }).entry.text, "beta");
  const emptyHeader = { path: DAILY, line: 15, text: "- [ ] 🍅 15:00 EMPTY" };
  assert.equal(planTodayWalkJump(queue, { direction: 1, cursor: emptyHeader, todayText: DAY }).entry.text, "gamma");
  assert.equal(planTodayWalkJump(queue, { direction: -1, cursor: emptyHeader, todayText: DAY }).entry.text, "beta");
});

test("TW13: duplicate Task Links resolve to the same walked task", () => {
  const queue = makeDailyQueue();
  const withDup = {
    ...queue,
    ledgerMap: {
      ...queue.ledgerMap,
      linksByLine: {
        ...queue.ledgerMap.linksByLine,
        23: { entryIndex: 0, groupIndex: 0, groupId: "10", entryLine: 10 },
      },
    },
  };
  const cursor = { path: DAILY, line: 23, text: "[[n#^a1]]" };
  const plan = planTodayWalkJump(withDup, { direction: 1, cursor, todayText: DAY });
  assert.equal(plan.entry.text, "alpha");
  const groupPlan = planTodayWalkGroupJump(withDup, { direction: 1, cursor, todayText: DAY });
  assert.equal(groupPlan.entry.text, "gamma");
});

test("TW13: off-daily cursors ignore Pomodoro lines and use the anchor", () => {
  const queue = makeDailyQueue();
  const anchor = buildTodayWalkAnchor(queue.entries, queue.groups, 2, DAY);
  const cursor = { path: "other.md", line: 11, text: "[[n#^a1]]" };
  const plan = planTodayWalkJump(queue, { direction: 1, cursor, anchor, todayText: DAY });
  assert.equal(plan.entry.text, "alpha");
  assert.equal(plan.wrapped, true);
});

// TW14–TW15: anchor-gap recovery, zero auto-advance, and ]s / ]w isolation.
test("TW14: anchor key gone resumes at the first surviving neighbor", () => {
  const queue = makeTodayQueue([
    { label: "BUILD", entryLine: 10, tasks: [twTask("BUILD", 1, "a1", "alpha"), twTask("BUILD", 2, "a2", "beta"), twTask("BUILD", 3, "a3", "gamma")] },
  ]);
  const anchor = {
    day: DAY,
    key: "n.md:9",
    groupId: "10",
    afterKeys: ["n.md:3"],
    beforeKeys: ["n.md:1"],
    afterGroupIds: [],
    beforeGroupIds: [],
  };
  const forward = planTodayWalkJump(queue, { direction: 1, anchor, todayText: DAY });
  assert.equal(forward.entry.text, "gamma");
  assert.equal(forward.origin, "anchor-gap");
  const backward = planTodayWalkJump(queue, { direction: -1, anchor, todayText: DAY });
  assert.equal(backward.entry.text, "alpha");
  const anchorEnd = {
    day: DAY,
    key: "n.md:9",
    groupId: "10",
    afterKeys: [],
    beforeKeys: ["n.md:3"],
    afterGroupIds: [],
    beforeGroupIds: [],
  };
  const wrapped = planTodayWalkJump(queue, { direction: 1, anchor: anchorEnd, todayText: DAY });
  assert.equal(wrapped.entry.text, "gamma");
  assert.equal(wrapped.wrapped, true);
});

test("TW14: group anchor-gap resumes at the surviving group", () => {
  const queue = makeTodayQueue([
    { label: "A", entryLine: 10, tasks: [twTask("A", 1, "a1", "a")] },
    { label: "B", entryLine: 20, tasks: [twTask("B", 2, "b1", "b")] },
    { label: "C", entryLine: 30, tasks: [twTask("C", 3, "c1", "c")] },
  ]);
  const anchor = {
    day: DAY,
    key: "gone",
    groupId: "20",
    afterKeys: [],
    beforeKeys: [],
    afterGroupIds: ["30"],
    beforeGroupIds: ["10"],
  };
  const forward = planTodayWalkGroupJump(queue, { direction: 1, anchor, todayText: DAY });
  assert.equal(forward.entry.text, "c");
  const backward = planTodayWalkGroupJump(queue, { direction: -1, anchor, todayText: DAY });
  assert.equal(backward.entry.text, "a");
});

test("TW14: yesterday anchor is ignored in favor of cold start", () => {
  const queue = makeTodayQueue([
    { label: "BUILD", entryLine: 10, running: true, tasks: [twTask("BUILD", 1, "a1", "alpha")] },
    { label: "FIX", entryLine: 20, tasks: [twTask("FIX", 2, "b1", "beta")] },
  ]);
  const anchor = buildTodayWalkAnchor(queue.entries, queue.groups, 1, "2026-10-27");
  const plan = planTodayWalkJump(queue, { direction: 1, anchor, todayText: DAY });
  assert.equal(plan.entry.text, "alpha");
  assert.equal(plan.origin, "cold");
});

test("TW15: runtime never touches review or lane walk state", async () => {
  notices.length = 0;
  const queue = makeTodayQueue([
    { label: "BUILD", entryLine: 10, tasks: [twTask("BUILD", 1, "a1", "alpha"), twTask("BUILD", 2, "a2", "beta")] },
  ]);
  const landings = [];
  const plugin = makePlugin({ queue, landings });
  const ok = await plugin.jumpToTodayTask(1);
  assert.equal(ok, true);
  assert.deepEqual(landings, [queue.entries[0].key]);
  assert.equal(plugin.reviewAnchor.key, "review");
  assert.deepEqual(plugin.reviewLanding, { path: "review.md" });
  assert.equal(plugin.laneWalkAnchor.key, "lane");
  assert.ok(plugin.todayWalkAnchor && plugin.todayWalkAnchor.key === queue.entries[0].key);
  assert.deepEqual(Array.from(plugin.todayWalkAnchor.afterKeys), [queue.entries[1].key]);
});

test("TW15: review lock swallows the press silently", async () => {
  notices.length = 0;
  const queue = makeTodayQueue([
    { label: "BUILD", entryLine: 10, tasks: [twTask("BUILD", 1, "a1", "alpha")] },
  ]);
  const plugin = makePlugin({ queue });
  plugin.reviewWalkBusy = () => true;
  const ok = await plugin.jumpToTodayTask(1);
  assert.equal(ok, false);
  assert.equal(notices.length, 0);
});

test("TW15: missing or old api shows the required notice", async () => {
  for (const todayWalk of [undefined, { version: 0, queue: () => ({}) }, { version: 1 }]) {
    notices.length = 0;
    const queue = makeTodayQueue([
      { label: "BUILD", entryLine: 10, tasks: [twTask("BUILD", 1, "a1", "alpha")] },
    ]);
    const plugin = makePlugin({ queue });
    plugin.app.plugins.plugins["bob-ledger-tools"].api.todayWalk = todayWalk;
    const ok = await plugin.jumpToTodayTask(1);
    assert.equal(ok, false);
    assert.ok(notices.some((message) => String(message).includes("today walk api required")));
  }
});

test("TW15: unavailable reasons show their notices and never the empty card", async () => {
  for (const [reason, fragment] of [
    ["tasks", "Tasks is still indexing"],
    ["today", "today's plan is still loading"],
  ]) {
    notices.length = 0;
    const plugin = makePlugin({ queue: { available: false, reason } });
    const ok = await plugin.jumpToTodayTask(1);
    assert.equal(ok, false);
    assert.ok(notices.some((message) => String(message).includes(fragment)));
  }
});

test("TW15: empty queue shows the empty card and clears the anchor", async () => {
  notices.length = 0;
  const plugin = makePlugin({
    queue: {
      available: true,
      entries: [],
      groups: [],
      ledgerMap: { linksByLine: {}, entrySpanByLine: {} },
      counts: { total: 0, hasSection: true, snoozed: 0, unresolved: 0 },
    },
  });
  plugin.todayWalkAnchor = { day: DAY, key: "n.md:1" };
  const ok = await plugin.jumpToTodayTask(1);
  assert.equal(ok, false);
  assert.equal(plugin.todayWalkAnchor, null);
  assert.ok(notices.some((message) => String(message).includes("Today clear")));
});

test("TW15: no vault write happens", async () => {
  const queue = makeTodayQueue([
    { label: "BUILD", entryLine: 10, tasks: [twTask("BUILD", 1, "a1", "alpha")] },
  ]);
  const plugin = makePlugin({ queue });
  let wrote = false;
  plugin.app.vault.modify = () => {
    wrote = true;
    return Promise.resolve();
  };
  plugin.app.vault.create = () => {
    wrote = true;
    return Promise.resolve();
  };
  await plugin.jumpToTodayTask(1);
  assert.equal(wrote, false);
});

test("TW15: three queued presses land three different entries in order", async () => {
  const queue = makeTodayQueue([
    { label: "BUILD", entryLine: 10, tasks: [twTask("BUILD", 1, "a1", "a"), twTask("BUILD", 2, "a2", "b")] },
    { label: "FIX", entryLine: 20, tasks: [twTask("FIX", 3, "b1", "c")] },
  ]);
  const landings = [];
  const plugin = makePlugin({ queue, landings });
  const cursors = [
    { path: "n.md", line: 1, text: queue.entries[0].originalMarkdown },
    { path: "n.md", line: 2, text: queue.entries[1].originalMarkdown },
    { path: "n.md", line: 3, text: queue.entries[2].originalMarkdown },
  ];
  let cursorIndex = 0;
  plugin.getReviewJumpCursor = () => cursors[Math.min(cursorIndex, cursors.length - 1)];
  const pending = [plugin.jumpToTodayTask(1), plugin.jumpToTodayTask(1), plugin.jumpToTodayTask(1)];
  const originalLand = plugin.landOnWalkEntry;
  plugin.landOnWalkEntry = async (entry, options) => {
    const result = await originalLand(entry, options);
    cursorIndex += 1;
    return result;
  };
  await Promise.all(pending);
  assert.equal(landings.length, 3);
  assert.deepEqual(new Set(landings).size, 3);
});

test("api: getTodayWalkApi feature-detects version and queue", () => {
  assert.equal(getTodayWalkApi(null), null);
  assert.equal(getTodayWalkApi({ plugins: { plugins: {} } }), null);
  const old = { plugins: { plugins: { "bob-ledger-tools": { api: { todayWalk: { version: 0, queue: () => ({}) } } } } } };
  assert.equal(getTodayWalkApi(old), null);
  const noQueue = { plugins: { plugins: { "bob-ledger-tools": { api: { todayWalk: { version: 1 } } } } } };
  assert.equal(getTodayWalkApi(noQueue), null);
  const api = { version: 1, queue: () => ({}) };
  const good = { plugins: { plugins: { "bob-ledger-tools": { api: { todayWalk: api } } } } };
  assert.equal(getTodayWalkApi(good), api);
});

test("anchor: snapshot tracks ledger order across closes and reorders", () => {
  const queue = makeTodayQueue([
    { label: "A", entryLine: 10, tasks: [twTask("A", 1, "a1", "a"), twTask("A", 2, "a2", "b")] },
    { label: "B", entryLine: 20, tasks: [twTask("B", 3, "b1", "c")] },
  ]);
  const anchor = buildTodayWalkAnchor(queue.entries, queue.groups, 0, DAY);
  assert.equal(anchor.key, queue.entries[0].key);
  assert.deepEqual(Array.from(anchor.afterKeys), [queue.entries[1].key, queue.entries[2].key]);
  assert.deepEqual(Array.from(anchor.beforeKeys), []);
  assert.deepEqual(Array.from(anchor.afterGroupIds), ["20"]);
  assert.equal(anchor.day, DAY);
  assert.ok(Object.isFrozen(anchor));
});

test("toast: model carries group, rank, hue, and rail state", () => {
  const queue = makeTodayQueue([
    {
      label: "BUILD",
      entryLine: 10,
      hue: "amber",
      range: "1400–1425",
      running: true,
      tasks: [twTask("BUILD", 1, "a1", "alpha", { extraGroups: 1, alsoRunningRange: null })],
    },
    { label: "FIX", entryLine: 20, hue: "teal", tasks: [twTask("FIX", 3, "b1", "beta", { offClock: true })] },
  ]);
  const model = buildTodayWalkNoticeModel(queue.entries[0], {
    rank: 1,
    total: 2,
    wrapped: false,
    list: Array.from(queue.entries),
    groups: Array.from(queue.groups),
    workLog: { date: "2026-10-28", time: "09:00", summary: "half done" },
  });
  assert.equal(model.empty, false);
  assert.equal(model.groupLabel, "BUILD");
  assert.equal(model.groupRank, 1);
  assert.equal(model.groupTotal, 1);
  assert.equal(model.groupRunning, true);
  assert.equal(model.groupRange, "1400–1425");
  assert.equal(model.extraGroups, 1);
  assert.ok(model.text.includes("🍅 ▶ BUILD 1/1 · Today 1/2"));
  assert.ok(model.text.includes("+1 more"));
  assert.ok(model.text.includes("half done"));
  assert.equal(model.railMode, "dots");
  assert.equal(model.railEntries.length, 2);
  assert.equal(model.railGroups.length, 2);
});

test("toast: text covers off-clock, blocked, event, and wrap", () => {
  const queue = makeTodayQueue([
    { label: "FIX", entryLine: 20, tasks: [twTask("FIX", 1, "b1", "beta", { offClock: true, isBlocked: true })] },
  ]);
  const model = buildTodayWalkNoticeModel(queue.entries[0], { wrapped: true });
  assert.ok(model.text.includes("◌ off-clock"));
  assert.ok(model.text.includes("[Ctrl+Shift+B] deps"));
  assert.ok(model.text.includes("wrapped around"));
  const eventQueue = makeTodayQueue([
    { label: "FIX", entryLine: 20, tasks: [twTask("FIX", 1, "e1", "standup", { isEvent: true })] },
  ]);
  const eventModel = buildTodayWalkNoticeModel(eventQueue.entries[0], {});
  assert.ok(eventModel.text.includes("[Ctrl+Enter] done"));
  assert.ok(!eventModel.text.includes("[Alt+Z]"));
  assert.ok(formatTodayWalkNoticeText(eventModel).length > 0);
});

test("toast: rail switches past 30 entries and empty variants read correctly", () => {
  const tasks = [];
  for (let index = 0; index < 31; index += 1) {
    tasks.push(twTask("BUILD", index + 1, `x${index}`, `task ${index}`));
  }
  const queue = makeTodayQueue([{ label: "BUILD", entryLine: 10, tasks }]);
  const model = buildTodayWalkNoticeModel(queue.entries[0], {
    list: Array.from(queue.entries),
    groups: Array.from(queue.groups),
  });
  assert.equal(model.railMode, "bar");
  const noPlan = buildTodayWalkEmptyNoticeModel({ hasSection: false });
  assert.ok(noPlan.text.includes("No plan yet"));
  const clearSnoozed = buildTodayWalkEmptyNoticeModel({ hasSection: true, total: 0, snoozed: 2, nextWakeAt: "09:30" });
  assert.ok(clearSnoozed.text.includes("⏰ 2 snoozed"));
  assert.ok(clearSnoozed.text.includes("next 09:30"));
  const clearLanes = buildTodayWalkEmptyNoticeModel({ hasSection: true, total: 0, snoozed: 0 });
  assert.ok(clearLanes.text.includes("]w pulls from lanes"));
  const clearUnresolved = buildTodayWalkEmptyNoticeModel({ hasSection: true, total: 0, snoozed: 0, unresolved: 3 });
  assert.ok(clearUnresolved.text.includes("3 links unresolved"));
});

test("toast: RFC 3339 wake time is formatted and daily-note tasks say Today", () => {
  assert.equal(todayWalkFormatWakeClock("2026-10-28T14:30:00Z"), "14:30");
  assert.equal(todayWalkFormatWakeClock("14:30"), "14:30");
  const empty = buildTodayWalkEmptyNoticeModel({ hasSection: true, total: 0, snoozed: 1, nextWakeAt: "2026-10-28T14:30:00Z" });
  assert.equal(empty.nextWakeAt, "14:30");
  assert.match(empty.text, /next 14:30/);
  const emptyRoot = new FakeEl("div");
  renderTodayWalkEmptyFragment(empty, emptyRoot);
  assert.match(collect(emptyRoot, () => true).map((node) => node.text || "").join(" "), /next 14:30/);
  const daily = twTask("BUILD", 1, "a1", "Today task", { path: DAILY });
  const model = buildTodayWalkNoticeModel(daily, { dailyPath: DAILY });
  assert.equal(model.noteName, "Today");
});

test("toast: renderer emits hue dots with gaps and a proportional bar", () => {
  const queue = makeTodayQueue([
    { label: "BUILD", entryLine: 10, hue: "amber", tasks: [twTask("BUILD", 1, "a1", "alpha")] },
    { label: "FIX", entryLine: 20, hue: "teal", tasks: [twTask("FIX", 2, "b1", "beta")] },
  ]);
  const model = buildTodayWalkNoticeModel(queue.entries[0], {
    list: Array.from(queue.entries),
    groups: Array.from(queue.groups),
  });
  const root = new FakeEl("div");
  renderTodayWalkNoticeFragment(model, root);
  assert.equal(root.children.length, 1);
  const card = root.children[0];
  assert.ok(classOf(card).includes("bob-nh-today-walk"));
  const dots = collect(card, (node) => classOf(node).includes("bob-nh-today-walk-dot"));
  assert.equal(dots.length, 2);
  const gaps = collect(card, (node) => classOf(node).includes("bob-nh-today-walk-gap"));
  assert.equal(gaps.length, 1);
  assert.ok(classOf(dots[0]).includes("is-current"));
  const sameGroup = makeTodayQueue([
    { label: "BUILD", entryLine: 10, hue: "blue", tasks: [twTask("BUILD", 1, "c1", "one"), twTask("BUILD", 2, "c2", "two")] },
  ]);
  const sameGroupModel = buildTodayWalkNoticeModel(sameGroup.entries[0], { list: Array.from(sameGroup.entries), groups: Array.from(sameGroup.groups) });
  const sameGroupRoot = new FakeEl("div");
  renderTodayWalkNoticeFragment(sameGroupModel, sameGroupRoot);
  const sameGroupDots = collect(sameGroupRoot, (node) => classOf(node).includes("bob-nh-today-walk-dot"));
  assert.ok(classOf(sameGroupDots[1]).includes("is-current-group"));
  const many = [];
  for (let index = 0; index < 31; index += 1) {
    many.push(twTask("BUILD", index + 1, `y${index}`, `task ${index}`));
  }
  const big = makeTodayQueue([{ label: "BUILD", entryLine: 10, hue: "amber", tasks: many }]);
  const bigModel = buildTodayWalkNoticeModel(big.entries[0], {
    list: Array.from(big.entries),
    groups: Array.from(big.groups),
  });
  const bigRoot = new FakeEl("div");
  renderTodayWalkNoticeFragment(bigModel, bigRoot);
  const bars = collect(bigRoot, (node) => classOf(node).includes("bob-nh-today-walk-bar-seg"));
  assert.equal(bars.length, 1);
  const multiTasks = [];
  for (let index = 0; index < 31; index += 1) {
    multiTasks.push(twTask(index < 16 ? "BUILD" : "FIX", index + 1, `z${index}`, `task ${index}`));
  }
  const multi = makeTodayQueue([
    { label: "BUILD", entryLine: 10, hue: "blue", tasks: multiTasks.slice(0, 16) },
    { label: "FIX", entryLine: 20, hue: "green", tasks: multiTasks.slice(16) },
  ]);
  const active = multi.entries[7];
  const multiModel = buildTodayWalkNoticeModel(active, { list: Array.from(multi.entries), groups: Array.from(multi.groups) });
  const multiRoot = new FakeEl("div");
  renderTodayWalkNoticeFragment(multiModel, multiRoot);
  const multiBars = collect(multiRoot, (node) => classOf(node).includes("bob-nh-today-walk-bar-seg"));
  assert.equal(multiBars.length, 2);
  assert.match(multiBars[0].attrs.style, /flex-grow: 16; color: var\(--bob-hue-blue/);
  assert.match(multiBars[1].attrs.style, /flex-grow: 15; color: var\(--bob-hue-green/);
  const caret = collect(multiBars[0], (node) => classOf(node).includes("bob-nh-today-walk-caret"))[0];
  assert.ok(caret);
  assert.equal(caret.attrs.style, "left: calc(46.875% - 1px)");
  const exempt = buildTodayWalkNoticeModel({ ...sameGroup.entries[0], groupHue: "blue", groupExempt: true }, {});
  const exemptRoot = new FakeEl("div");
  renderTodayWalkNoticeFragment(exempt, exemptRoot);
  assert.equal(exemptRoot.children[0].attrs.style, "border-left-color: var(--text-muted)");
  assert.match(require("node:fs").readFileSync(require("node:path").join(__dirname, "../plugins/bob-navigation-hotkeys/styles.css"), "utf8"), /bob-nh-today-walk-dot\.is-current-group\s*\{\s*opacity: 0\.55;/);
  const emptyRoot = new FakeEl("div");
  renderTodayWalkEmptyFragment(buildTodayWalkEmptyNoticeModel({ hasSection: false }), emptyRoot);
  assert.equal(emptyRoot.children.length, 1);
});

test("toast: previous today-walk notice is hidden and fallback text is used", () => {
  notices.length = 0;
  const queue = makeTodayQueue([
    { label: "BUILD", entryLine: 10, tasks: [twTask("BUILD", 1, "a1", "alpha")] },
  ]);
  const plugin = { todayWalkNotice: null };
  let hidden = 0;
  plugin.todayWalkNotice = { hide: () => { hidden += 1; } };
  showTodayWalkNotice(plugin, buildTodayWalkNoticeModel(queue.entries[0], {}));
  assert.equal(hidden, 1);
  assert.ok(notices.some((message) => String(message).includes("alpha")));
});

test("selector: t sits between s and w with calm active ink", () => {
  assert.deepEqual(
    BRACKET_MODE_FAMILIES.map((family) => family.type),
    ["s", "t", "w", "a", "n", "b"],
  );
  const view = buildBracketModeView("t", {});
  assert.equal(view.mode, "t");
  assert.equal(view.index, 1);
  assert.ok(view.ariaLabel.includes("today walk"));
  for (const segment of view.segments) {
    if (segment.type === "t") {
      assert.equal(segment.active, true);
      assert.equal(segment.attention, false);
      assert.equal(segment.attentionInk, false);
    }
  }
  const withAttention = buildBracketModeView("t", { s: { tier: "due", label: "x" } });
  const selected = withAttention.segments.find((segment) => segment.type === "t");
  assert.equal(selected.attention, false);
  assert.equal(selected.attentionInk, false);
  const red = buildBracketModeView("t", { t: { tier: "over", label: "Today: 12/10 links · 2 over limit" } })
    .segments.find((segment) => segment.type === "t");
  assert.equal(red.attention, false);
  assert.equal(red.attentionInk, true);
  assert.equal(red.attentionTier, "over");
});

test("selector: walkMode v10 selects t and accepts t attention without changing the family", () => {
  const plugin = Object.create(NavigationHotkeysPlugin.prototype);
  const storage = new Map();
  plugin.bracketRepeatType = undefined;
  plugin.app = {
    loadLocalStorage: (key) => storage.get(key),
    saveLocalStorage: (key, value) => storage.set(key, value),
  };
  plugin.refreshBracketModeIndicator = () => {};
  const api = createWalkModeApi(plugin);
  assert.equal(api.version, 10);
  assert.deepEqual(api.select("t"), { ok: true });
  assert.equal(api.current(), "t");
  const mark = { tier: "over", label: "Today: 12/10 links · 2 over limit" };
  assert.deepEqual(api.setAttention("t", mark), { ok: true });
  assert.deepEqual(plugin.bracketModeAttention, { t: mark });
  assert.equal(api.current(), "t");
  assert.deepEqual(api.setAttention("t", null), { ok: true });
  assert.deepEqual(plugin.bracketModeAttention, {});
  assert.equal(api.current(), "t");
});

test("commands: four today-walk commands are registered with no hotkeys", () => {
  const plugin = new NavigationHotkeysPlugin();
  const commands = [];
  plugin.app = {
    workspace: {
      getActiveFile: () => null,
      on: () => ({}),
      onLayoutReady: () => {},
    },
  };
  plugin.addCommand = (spec) => commands.push(spec);
  plugin.register = () => {};
  plugin.registerEvent = () => {};
  plugin.registerEditorExtension = () => {};
  plugin.registerVimMappingsWhenReady = () => {};
  plugin.registerVimJumpHistoryVaultEvents = () => {};
  plugin.registerOpenTaskJumpInputListeners = () => {};
  plugin.registerReviewRefreshInputListeners = () => {};
  plugin.registerCountedBulletPropertyInputListeners = () => {};
  plugin.registerCountedTaskMoveInputListeners = () => {};
  plugin.registerCountedLaneToggleInputListeners = () => {};
  plugin.registerClearSearchHighlightInputListeners = () => {};
  plugin.captureActiveFilePosition = () => {};
  plugin.refreshDashScrollCaptureTarget = () => {};
  plugin.ensureTemplaterNewNoteTrigger = () => {};
  plugin.onload();
  const ids = commands.map((command) => command.id);
  for (const id of [
    "jump-to-next-today-task",
    "jump-to-prev-today-task",
    "jump-to-next-today-pomodoro",
    "jump-to-prev-today-pomodoro",
  ]) {
    assert.ok(ids.includes(id), `missing command ${id}`);
    const spec = commands.find((command) => command.id === id);
    assert.equal(Object.hasOwn(spec, "hotkeys"), false);
  }
  const next = commands.find((command) => command.id === "jump-to-next-today-task");
  assert.equal(next.name, "Today walk: Jump to next task on today's plan");
  const nextPomodoro = commands.find((command) => command.id === "jump-to-next-today-pomodoro");
  assert.equal(nextPomodoro.name, "Today walk: Jump to first task of next open Pomodoro");
  const repeat = commands.find((command) => command.id === "repeat-next-bracket-walk");
  assert.ok(repeat.name.includes("]t"));
  const repeatUpper = commands.find((command) => command.id === "repeat-next-uppercase-bracket-walk");
  assert.ok(repeatUpper.name.includes("]T"));
});
