// Bracket repeat remembers the last command family and repeats in key-owned direction.
const assert = require("node:assert/strict");
const Module = require("node:module");
const test = require("node:test");

const notices = [];
global.Notice = class {
  constructor(message) {
    notices.push(String(message));
    this.message = message;
  }
};
global.window = global.window || { setTimeout: (callback) => callback() };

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
    return { EditorView: TestEditorView, keymap: { of: (value) => value } };
  }
  return originalLoad.call(this, request, parent, isMain);
};

const NavigationHotkeysPlugin = require("../plugins/bob-navigation-hotkeys/main.js");
const { helpers } = NavigationHotkeysPlugin;
Module._load = originalLoad;

const {
  normalizeBracketRepeatType,
  planBracketRepeat,
  BRACKET_REPEAT_UPPERCASE_PLANS,
  BRACKET_REPEAT_STORAGE_KEY,
  BRACKET_REPEAT_EMPTY_NOTICE,
} = helpers;

function createLoadedPlugin({ storage = new Map() } = {}) {
  const plugin = new NavigationHotkeysPlugin();
  const commands = [];
  plugin.app = {
    workspace: {
      getActiveFile: () => null,
      on: () => ({}),
      onLayoutReady: () => {},
    },
    loadLocalStorage: (key) => storage.get(key),
    saveLocalStorage: (key, value) => storage.set(key, value),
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
  return { plugin, commands, storage };
}

function makeBarePlugin({ storage = new Map(), load, save } = {}) {
  const plugin = Object.create(NavigationHotkeysPlugin.prototype);
  plugin.bracketRepeatType = undefined;
  plugin.app = {
    loadLocalStorage: load || ((key) => storage.get(key)),
    saveLocalStorage: save || ((key, value) => storage.set(key, value)),
  };
  return { plugin, storage };
}

function command(commands, id) {
  const found = commands.find((item) => item.id === id);
  assert.ok(found, `missing command ${id}`);
  return found;
}

test("pure helpers accept s, t, w, a, n, and b and return frozen direction plans", () => {
  for (const type of ["s", "t", "w", "a", "n", "b"]) {
    assert.equal(normalizeBracketRepeatType(type), type);
  }
  for (const value of ["S", "W", "A", "", "x", null, 1, undefined]) {
    assert.equal(normalizeBracketRepeatType(value), null);
  }

  const rows = [
    ["s", 1, "jumpToDueTask", [1]],
    ["s", -1, "jumpToDueTask", [-1]],
    ["t", 1, "jumpToTodayTask", [1]],
    ["t", -1, "jumpToTodayTask", [-1]],
    ["w", 1, "jumpToLaneTask", [1]],
    ["w", -1, "jumpToLaneTask", [-1]],
    ["a", 1, "jumpToAgentTask", [1]],
    ["a", -1, "jumpToAgentTask", [-1]],
    ["n", 1, "openLabeledBodyLink", ["next", { viaRepeat: true }]],
    ["n", -1, "openLabeledBodyLink", ["prev", { viaRepeat: true }]],
    ["b", 1, "jumpToBankRow", [1]],
    ["b", -1, "jumpToBankRow", [-1]],
  ];
  for (const [type, direction, method, args] of rows) {
    const plan = planBracketRepeat(type, direction);
    assert.deepEqual(plan, { method, args });
    assert.ok(Object.isFrozen(plan));
    assert.ok(Object.isFrozen(plan.args));
  }
  assert.equal(planBracketRepeat("unknown", 1), null);
});

test("registration adds repeat commands and keeps all bracket family commands", () => {
  const { plugin, commands } = createLoadedPlugin();
  assert.equal(plugin.bracketRepeatType, undefined);
  const ids = new Set(commands.map((item) => item.id));
  for (const id of [
    "open-next-link",
    "open-prev-link",
    "jump-to-next-due-task",
    "jump-to-prev-due-task",
    "jump-to-first-due-task",
    "jump-to-last-due-task",
    "jump-to-next-lane-task",
    "jump-to-prev-lane-task",
    "jump-to-next-lane",
    "jump-to-prev-lane",
    "jump-to-next-agent-task",
    "jump-to-prev-agent-task",
    "jump-to-next-agent-group",
    "jump-to-prev-agent-group",
    "jump-to-next-bank-row",
    "jump-to-prev-bank-row",
    "jump-to-next-bank-day",
    "jump-to-prev-bank-day",
  ]) {
    assert.ok(ids.has(id), `missing family command ${id}`);
  }

  const next = command(commands, "repeat-next-bracket-walk");
  const prev = command(commands, "repeat-prev-bracket-walk");
  assert.equal(next.name, "Repeat last bracket walk forward (]s, ]t, ]w, ]a, ]n, or ]b)");
  assert.equal(prev.name, "Repeat last bracket walk backward ([s, [t, [w, [a, [n, or [b)");
  assert.equal(Object.hasOwn(next, "hotkeys"), false);
  assert.equal(Object.hasOwn(prev, "hotkeys"), false);
});

test("each family callback records its family and preserves its original arguments", () => {
  const saves = [];
  const { plugin, commands } = createLoadedPlugin();
  plugin.app.saveLocalStorage = (key, value) => saves.push([key, value]);
  const sentinel = {};
  const rows = [
    ["open-next-link", "n", "openLabeledBodyLink", ["next"]],
    ["open-prev-link", "n", "openLabeledBodyLink", ["prev"]],
    ["jump-to-next-due-task", "s", "jumpToDueTask", [1]],
    ["jump-to-prev-due-task", "s", "jumpToDueTask", [-1]],
    ["jump-to-first-due-task", "s", "jumpToDueTask", [-1, { groupJump: true }]],
    ["jump-to-last-due-task", "s", "jumpToDueTask", [1, { groupJump: true }]],
    ["jump-to-next-lane-task", "w", "jumpToLaneTask", [1]],
    ["jump-to-prev-lane-task", "w", "jumpToLaneTask", [-1]],
    ["jump-to-next-lane", "w", "jumpToLaneTask", [1, { laneJump: true }]],
    ["jump-to-prev-lane", "w", "jumpToLaneTask", [-1, { laneJump: true }]],
    ["jump-to-next-today-task", "t", "jumpToTodayTask", [1]],
    ["jump-to-prev-today-task", "t", "jumpToTodayTask", [-1]],
    ["jump-to-next-today-pomodoro", "t", "jumpToTodayTask", [1, { groupJump: true }]],
    ["jump-to-prev-today-pomodoro", "t", "jumpToTodayTask", [-1, { groupJump: true }]],
    ["jump-to-next-agent-task", "a", "jumpToAgentTask", [1]],
    ["jump-to-prev-agent-task", "a", "jumpToAgentTask", [-1]],
    ["jump-to-next-agent-group", "a", "jumpToAgentTask", [1, { groupJump: true }]],
    ["jump-to-prev-agent-group", "a", "jumpToAgentTask", [-1, { groupJump: true }]],
    ["jump-to-next-bank-row", "b", "jumpToBankRow", [1]],
    ["jump-to-prev-bank-row", "b", "jumpToBankRow", [-1]],
    ["jump-to-next-bank-day", "b", "jumpToBankRow", [1, { dayJump: true }]],
    ["jump-to-prev-bank-day", "b", "jumpToBankRow", [-1, { dayJump: true }]],
  ];
  for (const [id, type, method, args] of rows) {
    const calls = [];
    plugin[method] = (...actual) => {
      calls.push(actual);
      return sentinel;
    };
    assert.strictEqual(command(commands, id).callback(), sentinel);
    assert.deepEqual(calls, [args]);
    assert.equal(plugin.bracketRepeatType, type);
  }
  assert.deepEqual(saves, [
    [BRACKET_REPEAT_STORAGE_KEY, "n"],
    [BRACKET_REPEAT_STORAGE_KEY, "s"],
    [BRACKET_REPEAT_STORAGE_KEY, "w"],
    [BRACKET_REPEAT_STORAGE_KEY, "t"],
    [BRACKET_REPEAT_STORAGE_KEY, "a"],
    [BRACKET_REPEAT_STORAGE_KEY, "b"],
  ]);
});

test("repeat delegates every type in both directions with key-owned direction", () => {
  for (const [type, rows] of [
    ["s", [[1, "jumpToDueTask", [1]], [-1, "jumpToDueTask", [-1]]]],
    ["t", [[1, "jumpToTodayTask", [1]], [-1, "jumpToTodayTask", [-1]]]],
    ["w", [[1, "jumpToLaneTask", [1]], [-1, "jumpToLaneTask", [-1]]]],
    ["a", [[1, "jumpToAgentTask", [1]], [-1, "jumpToAgentTask", [-1]]]],
    ["n", [[1, "openLabeledBodyLink", ["next", { viaRepeat: true }]], [-1, "openLabeledBodyLink", ["prev", { viaRepeat: true }]]]],
    ["b", [[1, "jumpToBankRow", [1]], [-1, "jumpToBankRow", [-1]]]],
  ]) {
    for (const [direction, method, expectedArgs] of rows) {
      const { plugin } = makeBarePlugin();
      const actual = [];
      const result = {};
      plugin.rememberBracketRepeatType(type);
      plugin[method] = (...args) => {
        actual.push(args);
        return result;
      };
      assert.strictEqual(plugin.repeatBracketWalk(direction), result);
      assert.deepEqual(actual, [expectedArgs]);
    }
  }
});

test("a review direction key followed by ]] repeats forward; the last family wins", () => {
  const { plugin, commands, storage } = createLoadedPlugin();
  const writes = [];
  plugin.app.saveLocalStorage = (key, value) => {
    writes.push([key, value]);
    storage.set(key, value);
  };
  plugin.jumpToDueTask = () => true;
  command(commands, "jump-to-prev-due-task").callback();
  const dueCalls = [];
  plugin.jumpToDueTask = (...args) => dueCalls.push(args);
  command(commands, "repeat-next-bracket-walk").callback();
  assert.deepEqual(dueCalls, [[1]]);

  command(commands, "jump-to-next-due-task").callback();
  command(commands, "jump-to-next-lane-task").callback();
  const laneCalls = [];
  plugin.jumpToLaneTask = (...args) => laneCalls.push(args);
  const saveCount = writes.length;
  command(commands, "repeat-next-bracket-walk").callback();
  command(commands, "repeat-next-bracket-walk").callback();
  assert.deepEqual(laneCalls, [[1], [1]]);
  assert.equal(plugin.bracketRepeatType, "w");
  assert.equal(storage.get(BRACKET_REPEAT_STORAGE_KEY), "w");
  assert.equal(writes.length, saveCount);
});

test("cold start and invalid stored values show the empty notice without moving", () => {
  for (const stored of [undefined, "garbage"]) {
    notices.length = 0;
    const storage = new Map();
    if (stored !== undefined) {
      storage.set(BRACKET_REPEAT_STORAGE_KEY, stored);
    }
    const { plugin } = makeBarePlugin({ storage });
    let moved = false;
    plugin.jumpToDueTask = () => {
      moved = true;
    };
    assert.equal(plugin.repeatBracketWalk(1), false);
    assert.equal(moved, false);
    assert.deepEqual(notices, [BRACKET_REPEAT_EMPTY_NOTICE]);
  }
});

test("a fresh instance lazily restores its stored type", () => {
  const storage = new Map([[BRACKET_REPEAT_STORAGE_KEY, "w"]]);
  const { plugin } = makeBarePlugin({ storage });
  const calls = [];
  plugin.jumpToLaneTask = (...args) => calls.push(args);
  plugin.repeatBracketWalk(1);
  assert.equal(plugin.bracketRepeatType, "w");
  assert.deepEqual(calls, [[1]]);
});

test("missing or throwing local storage keeps repeat state in memory", () => {
  const missing = Object.create(NavigationHotkeysPlugin.prototype);
  missing.app = {};
  missing.bracketRepeatType = undefined;
  missing.rememberBracketRepeatType("s");
  const missingCalls = [];
  missing.jumpToDueTask = (...args) => missingCalls.push(args);
  missing.repeatBracketWalk(1);
  assert.deepEqual(missingCalls, [[1]]);

  const throwing = Object.create(NavigationHotkeysPlugin.prototype);
  throwing.app = {
    loadLocalStorage() {
      throw new Error("unavailable");
    },
    saveLocalStorage() {
      throw new Error("unavailable");
    },
  };
  throwing.bracketRepeatType = undefined;
  throwing.rememberBracketRepeatType("w");
  const throwingCalls = [];
  throwing.jumpToLaneTask = (...args) => throwingCalls.push(args);
  throwing.repeatBracketWalk(-1);
  assert.deepEqual(throwingCalls, [[-1]]);

  const loadThrowing = Object.create(NavigationHotkeysPlugin.prototype);
  loadThrowing.app = {
    loadLocalStorage() {
      throw new Error("unavailable");
    },
  };
  loadThrowing.bracketRepeatType = undefined;
  assert.equal(loadThrowing.repeatBracketWalk(1), false);
});

function laneEntry(line, text) {
  const originalMarkdown = `- [ ] #task ${text}`;
  return {
    key: `walk.md:${line}`,
    path: "walk.md",
    line,
    lineNumber: line - 1,
    originalMarkdown,
    text,
    blockId: null,
    lane: "pending",
    laneLabel: "PENDING",
    created: null,
    rank: line,
    total: 3,
    laneRank: line,
    laneTotal: 3,
  };
}

test("repeat delegates synchronously so the real lane walk consumes Vim count before landing", async () => {
  const entries = [laneEntry(1, "one"), laneEntry(2, "two"), laneEntry(3, "three")];
  const queue = {
    available: true,
    entries,
    counts: { pending: 3, next: 0, ready: 0, total: 3, todayPending: 0, todayNext: 0, todayReady: 0, reviewReady: 0 },
  };
  const plugin = Object.create(NavigationHotkeysPlugin.prototype);
  const order = [];
  const landings = [];
  plugin.app = {
    plugins: { plugins: { "bob-ledger-tools": { api: { laneWalk: { version: 2, queue: () => queue } } } } },
    loadLocalStorage: () => "w",
    vault: { getAbstractFileByPath: () => null },
  };
  plugin.bracketRepeatType = undefined;
  plugin.laneWalkAnchor = null;
  plugin.laneWalkChain = Promise.resolve();
  plugin.reviewWalkBusy = () => false;
  plugin.consumePendingLaneWalkRepeat = () => {
    order.push("count");
    return 2;
  };
  plugin.getReviewJumpCursor = () => ({
    path: entries[0].path,
    line: entries[0].line,
    text: entries[0].originalMarkdown,
  });
  plugin.getReviewWalkOriginCursor = () => null;
  plugin.laneReleaseDateText = () => "2026-10-28";
  plugin.getActiveMarkdownView = () => null;
  plugin.landOnWalkEntry = async (entry) => {
    order.push("land");
    landings.push(entry.key);
    return { ok: true, stale: false, settled: Promise.resolve(true) };
  };
  plugin.readLinkPickerNoteContent = async () => null;
  plugin.showLaneWalkNotice = () => {};

  const pending = plugin.repeatBracketWalk(1);
  assert.equal(typeof pending.then, "function");
  assert.deepEqual(order, ["count"]);
  await pending;
  assert.deepEqual(landings, [entries[2].key]);
  assert.deepEqual(order, ["count", "land"]);
});

test("other navigation, internal advances, and blank-line commands do not record", () => {
  const saves = [];
  const { plugin, commands } = createLoadedPlugin();
  plugin.app.saveLocalStorage = (key, value) => saves.push([key, value]);
  plugin.rememberBracketRepeatType("w");
  const initialSaves = saves.length;
  plugin.refreshTaskFreshness = () => true;
  plugin.jumpToOpenObsidianTask = () => true;
  plugin.jumpToDueTask = () => true;
  plugin.insertBlankLine = () => true;

  command(commands, "refresh-task-freshness-and-advance").editorCallback({});
  command(commands, "jump-to-next-open-task").editorCallback({});
  plugin.jumpToDueTask(1, { fromAdvance: true });
  command(commands, "insert-blank-line-above").editorCallback({});
  command(commands, "insert-blank-line-below").editorCallback({});

  assert.equal(plugin.bracketRepeatType, "w");
  assert.equal(saves.length, initialSaves);
});

test("uppercase planner returns group, lane, bank, and guarded link jumps", () => {
  assert.ok(Object.isFrozen(BRACKET_REPEAT_UPPERCASE_PLANS));
  const rows = [
    ["s", 1, "jumpToDueTask", [1, { groupJump: true }]],
    ["s", -1, "jumpToDueTask", [-1, { groupJump: true }]],
    ["t", 1, "jumpToTodayTask", [1, { groupJump: true }]],
    ["t", -1, "jumpToTodayTask", [-1, { groupJump: true }]],
    ["w", 1, "jumpToLaneTask", [1, { laneJump: true }]],
    ["w", -1, "jumpToLaneTask", [-1, { laneJump: true }]],
    ["b", 1, "jumpToBankRow", [1, { dayJump: true }]],
    ["b", -1, "jumpToBankRow", [-1, { dayJump: true }]],
  ];
  for (const [type, direction, method, args] of rows) {
    const plan = planBracketRepeat(type, direction, { uppercase: true });
    assert.deepEqual(plan, { method, args });
    assert.ok(Object.isFrozen(plan));
    assert.ok(Object.isFrozen(plan.args));
  }
  assert.deepEqual(planBracketRepeat("n", 1, { uppercase: true }), { method: "openGroupLink", args: ["next", { viaRepeat: true }] });
  assert.deepEqual(planBracketRepeat("n", -1, { uppercase: true }), { method: "openGroupLink", args: ["prev", { viaRepeat: true }] });
  assert.equal(planBracketRepeat("unknown", 1, { uppercase: true }), null);
});

test("registration adds uppercase repeat commands with no hotkeys", () => {
  const { commands } = createLoadedPlugin();
  const next = command(commands, "repeat-next-uppercase-bracket-walk");
  const prev = command(commands, "repeat-prev-uppercase-bracket-walk");
  assert.equal(next.name, "Repeat last bracket walk forward, uppercase (]S, ]T, ]W, ]A, ]N, or ]B)");
  assert.equal(prev.name, "Repeat last bracket walk backward, uppercase ([S, [T, [W, [A, [N, or [B)");
  assert.equal(Object.hasOwn(next, "hotkeys"), false);
  assert.equal(Object.hasOwn(prev, "hotkeys"), false);
  const legacyNext = command(commands, "repeat-next-bracket-walk");
  const legacyPrev = command(commands, "repeat-prev-bracket-walk");
  assert.equal(legacyNext.name, "Repeat last bracket walk forward (]s, ]t, ]w, ]a, ]n, or ]b)");
  assert.equal(legacyPrev.name, "Repeat last bracket walk backward ([s, [t, [w, [a, [n, or [b)");
});

test("uppercase repeat delegates with fresh unfrozen options objects", () => {
  const rows = [
    ["s", 1, "jumpToDueTask", [1, { groupJump: true }]],
    ["s", -1, "jumpToDueTask", [-1, { groupJump: true }]],
    ["t", 1, "jumpToTodayTask", [1, { groupJump: true }]],
    ["t", -1, "jumpToTodayTask", [-1, { groupJump: true }]],
    ["w", 1, "jumpToLaneTask", [1, { laneJump: true }]],
    ["w", -1, "jumpToLaneTask", [-1, { laneJump: true }]],
    ["a", 1, "jumpToAgentTask", [1, { groupJump: true }]],
    ["a", -1, "jumpToAgentTask", [-1, { groupJump: true }]],
  ];
  for (const [type, direction, method, expectedArgs] of rows) {
    const { plugin } = makeBarePlugin();
    const seen = [];
    const result = {};
    plugin.rememberBracketRepeatType(type);
    plugin[method] = (...args) => {
      seen.push(args);
      for (const arg of args) {
        if (arg !== null && typeof arg === "object") {
          assert.equal(Object.isFrozen(arg), false);
        }
      }
      return result;
    };
    assert.strictEqual(plugin.repeatBracketWalk(direction, { uppercase: true }), result);
    assert.deepEqual(seen, [expectedArgs]);
    const firstOptions = seen[0].find((arg) => arg !== null && typeof arg === "object");
    const secondSeen = [];
    plugin[method] = (...args) => {
      secondSeen.push(args);
      return result;
    };
    plugin.repeatBracketWalk(direction, { uppercase: true });
    const secondOptions = secondSeen[0].find((arg) => arg !== null && typeof arg === "object");
    assert.notStrictEqual(firstOptions, secondOptions);
    assert.deepEqual(secondOptions, firstOptions);
  }
});

test("uppercase sequence keeps family and writes no new storage", () => {
  const { plugin, commands, storage } = createLoadedPlugin();
  const writes = [];
  plugin.app.saveLocalStorage = (key, value) => {
    writes.push([key, value]);
    storage.set(key, value);
  };
  plugin.jumpToDueTask = () => true;
  command(commands, "jump-to-prev-due-task").callback();
  const dueCalls = [];
  plugin.jumpToDueTask = (...args) => dueCalls.push(args);
  const saveCount = writes.length;
  command(commands, "repeat-next-uppercase-bracket-walk").callback();
  assert.deepEqual(dueCalls, [[1, { groupJump: true }]]);
  assert.equal(plugin.bracketRepeatType, "s");
  assert.equal(writes.length, saveCount);

  command(commands, "jump-to-next-lane-task").callback();
  const laneCalls = [];
  plugin.jumpToLaneTask = (...args) => laneCalls.push(args);
  const laneSaveCount = writes.length;
  command(commands, "repeat-prev-uppercase-bracket-walk").callback();
  assert.deepEqual(laneCalls, [[-1, { laneJump: true }]]);
  assert.equal(plugin.bracketRepeatType, "w");
  assert.equal(storage.get(BRACKET_REPEAT_STORAGE_KEY), "w");
  assert.equal(writes.length, laneSaveCount);
});

test("uppercase cold start shows the empty notice; n dispatches a group jump", () => {
  for (const stored of [undefined, "garbage"]) {
    notices.length = 0;
    const storage = new Map();
    if (stored !== undefined) {
      storage.set(BRACKET_REPEAT_STORAGE_KEY, stored);
    }
    const { plugin } = makeBarePlugin({ storage });
    let moved = false;
    plugin.jumpToDueTask = () => {
      moved = true;
    };
    plugin.jumpToLaneTask = () => {
      moved = true;
    };
    assert.equal(plugin.repeatBracketWalk(1, { uppercase: true }), false);
    assert.equal(moved, false);
    assert.deepEqual(notices, [BRACKET_REPEAT_EMPTY_NOTICE]);
    notices.length = 0;
    assert.equal(plugin.repeatBracketWalk(-1, { uppercase: true }), false);
    assert.deepEqual(notices, [BRACKET_REPEAT_EMPTY_NOTICE]);
  }
  for (const direction of [1, -1]) {
    const { plugin } = makeBarePlugin();
    plugin.rememberBracketRepeatType("n");
    let call;
    plugin.openGroupLink = (...args) => { call = args; return true; };
    assert.equal(plugin.repeatBracketWalk(direction, { uppercase: true }), true);
    assert.deepEqual(call, [direction < 0 ? "prev" : "next", { viaRepeat: true }]);
  }
});

test("uppercase repeat delegates synchronously so Vim count is consumed before landing", async () => {
  const entries = [
    { ...laneEntry(1, "one"), lane: "pending" },
    { ...laneEntry(2, "two"), lane: "next" },
    { ...laneEntry(3, "three"), lane: "ready" },
  ];
  const queue = {
    available: true,
    entries,
    counts: { pending: 1, next: 1, ready: 1, total: 3, todayPending: 0, todayNext: 0, todayReady: 0, reviewReady: 0 },
  };
  const plugin = Object.create(NavigationHotkeysPlugin.prototype);
  const order = [];
  const landings = [];
  plugin.app = {
    plugins: { plugins: { "bob-ledger-tools": { api: { laneWalk: { version: 2, queue: () => queue } } } } },
    loadLocalStorage: () => "w",
    vault: { getAbstractFileByPath: () => null },
  };
  plugin.bracketRepeatType = undefined;
  plugin.laneWalkAnchor = null;
  plugin.laneWalkChain = Promise.resolve();
  plugin.reviewWalkBusy = () => false;
  plugin.consumePendingLaneWalkRepeat = () => {
    order.push("count");
    return 2;
  };
  plugin.getReviewJumpCursor = () => ({
    path: entries[0].path,
    line: entries[0].line,
    text: entries[0].originalMarkdown,
  });
  plugin.getReviewWalkOriginCursor = () => null;
  plugin.laneReleaseDateText = () => "2026-10-28";
  plugin.getActiveMarkdownView = () => null;
  plugin.landOnWalkEntry = async (entry) => {
    order.push("land");
    landings.push(entry.key);
    return { ok: true, stale: false, settled: Promise.resolve(true) };
  };
  plugin.readLinkPickerNoteContent = async () => null;
  plugin.showLaneWalkNotice = () => {};

  const pending = plugin.repeatBracketWalk(1, { uppercase: true });
  assert.equal(typeof pending.then, "function");
  assert.deepEqual(order, ["count"]);
  await pending;
  assert.deepEqual(landings, [entries[2].key]);
  assert.deepEqual(order, ["count", "land"]);
});

// walkMode v1 (`api.walkMode`) plus the `bob-navigation-hotkeys:walk-mode`
// doorbell: no visible behavior change, only the additive namespace and the
// workspace event fired on change and once at setup.
const {
  WALK_MODE_DOORBELL_EVENT,
  createWalkModeApi,
} = helpers;

function createDoorbellPlugin({ storage = new Map(), trigger = null } = {}) {
  const events = [];
  const fire =
    typeof trigger === "function"
      ? trigger
      : (name) => {
          events.push(String(name));
        };
  const plugin = new NavigationHotkeysPlugin();
  const commands = [];
  plugin.app = {
    workspace: {
      getActiveFile: () => null,
      on: () => ({}),
      onLayoutReady: () => {},
      trigger: fire,
    },
    loadLocalStorage: (key) => storage.get(key),
    saveLocalStorage: (key, value) => storage.set(key, value),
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
  return { plugin, commands, storage, events };
}

test("walkMode v10 api is versioned and the top-level api version is unchanged", () => {
  const { plugin } = createDoorbellPlugin();
  assert.equal(plugin.api.version, 3);
  assert.ok(plugin.api.walkMode);
  assert.equal(plugin.api.walkMode.version, 10);
  assert.equal(
    WALK_MODE_DOORBELL_EVENT,
    "bob-navigation-hotkeys:walk-mode",
  );
});

test("doorbell fires once at setup and once per actual change", () => {
  const { plugin, commands, events } = createDoorbellPlugin();
  assert.deepEqual(events, [WALK_MODE_DOORBELL_EVENT]);
  assert.equal(plugin.api.walkMode.current(), null);
  plugin.jumpToDueTask = () => true;
  plugin.jumpToLaneTask = () => true;
  plugin.openLabeledBodyLink = () => true;
  plugin.jumpToBankRow = () => true;
  command(commands, "jump-to-next-due-task").callback();
  assert.deepEqual(events, [
    WALK_MODE_DOORBELL_EVENT,
    WALK_MODE_DOORBELL_EVENT,
  ]);
  assert.equal(plugin.api.walkMode.current(), "s");
  command(commands, "jump-to-prev-due-task").callback();
  assert.equal(events.length, 2);
  command(commands, "repeat-next-bracket-walk").callback();
  command(commands, "repeat-prev-bracket-walk").callback();
  command(commands, "repeat-next-uppercase-bracket-walk").callback();
  assert.equal(events.length, 2);
  command(commands, "jump-to-next-lane-task").callback();
  assert.equal(events.length, 3);
  assert.equal(plugin.api.walkMode.current(), "w");
  command(commands, "jump-to-prev-lane-task").callback();
  assert.equal(events.length, 3);
  command(commands, "open-next-link").callback();
  assert.equal(events.length, 4);
  assert.equal(plugin.api.walkMode.current(), "n");
  command(commands, "jump-to-next-bank-row").callback();
  assert.equal(events.length, 5);
  assert.equal(plugin.api.walkMode.current(), "b");
});

test("select records like a letter click without walking; invalid types refuse", () => {
  const { plugin, storage, events } = createDoorbellPlugin();
  assert.equal(events.length, 1);
  const walks = [];
  plugin.jumpToDueTask = (...args) => {
    walks.push(["due", args]);
  };
  plugin.jumpToLaneTask = (...args) => {
    walks.push(["lane", args]);
  };
  plugin.openLabeledBodyLink = (...args) => {
    walks.push(["link", args]);
  };
  plugin.jumpToBankRow = (...args) => {
    walks.push(["bank", args]);
  };
  assert.deepEqual(plugin.api.walkMode.select("w"), { ok: true });
  assert.equal(plugin.bracketRepeatType, "w");
  assert.equal(storage.get(BRACKET_REPEAT_STORAGE_KEY), "w");
  assert.equal(plugin.api.walkMode.current(), "w");
  assert.deepEqual(walks, []);
  assert.equal(events.length, 2);
  assert.deepEqual(plugin.api.walkMode.select("b"), { ok: true });
  assert.equal(plugin.bracketRepeatType, "b");
  assert.equal(storage.get(BRACKET_REPEAT_STORAGE_KEY), "b");
  assert.equal(plugin.api.walkMode.current(), "b");
  assert.equal(events.length, 3);
  assert.deepEqual(plugin.api.walkMode.select("w"), { ok: true });
  assert.equal(events.length, 4);
  for (const bad of ["S", "x", "", null, undefined, 1, "sw"]) {
    assert.deepEqual(plugin.api.walkMode.select(bad), {
      ok: false,
      reason: "invalid-type",
    });
  }
  assert.equal(plugin.bracketRepeatType, "w");
  assert.deepEqual(walks, []);
  assert.equal(events.length, 4);
});

test("current normalizes invalid stored values to null", () => {
  for (const stored of ["garbage", "S", "", 0]) {
    const storage = new Map([[BRACKET_REPEAT_STORAGE_KEY, stored]]);
    const { plugin, events } = createDoorbellPlugin({ storage });
    assert.equal(plugin.api.walkMode.current(), null);
    assert.deepEqual(events, [WALK_MODE_DOORBELL_EVENT]);
  }
  const stored = new Map([[BRACKET_REPEAT_STORAGE_KEY, "n"]]);
  const { plugin } = createDoorbellPlugin({ storage: stored });
  assert.equal(plugin.api.walkMode.current(), "n");
});

test("a throwing workspace trigger never breaks recording or selection", () => {
  const { plugin, commands } = createDoorbellPlugin({
    trigger: () => {
      throw new Error("listener blew up");
    },
  });
  plugin.jumpToDueTask = () => true;
  plugin.jumpToLaneTask = () => true;
  command(commands, "jump-to-prev-due-task").callback();
  assert.equal(plugin.bracketRepeatType, "s");
  assert.deepEqual(plugin.api.walkMode.select("w"), { ok: true });
  assert.equal(plugin.bracketRepeatType, "w");
  assert.equal(plugin.api.walkMode.current(), "w");
});

test("walkMode v10 degrades with a null plugin", () => {
  const api = createWalkModeApi(null);
  assert.equal(api.version, 10);
  assert.ok(Object.isFrozen(api));
  assert.equal(api.current(), null);
  assert.deepEqual(api.select("s"), { ok: false, reason: "unavailable" });
  assert.deepEqual(api.select("bogus"), {
    ok: false,
    reason: "invalid-type",
  });
  assert.deepEqual(api.links({ path: "note.md", content: "" }), {
    ok: false,
    reason: "unavailable",
  });
});

test("walkMode.setAttention validates type and value", () => {
  const { plugin } = createDoorbellPlugin();
  const api = plugin.api.walkMode;
  assert.deepEqual(api.setAttention("w", { tier: "over", label: "x" }), { ok: true });
  assert.deepEqual(api.setAttention("t", { tier: "over", label: "x" }), { ok: true });
  for (const value of [null, { tier: "over", label: "x" }]) {
    assert.deepEqual(api.setAttention("n", value), { ok: false, reason: "invalid-type" });
  }
  assert.deepEqual(api.setAttention("b", { tier: "waiting", label: "x" }), { ok: true });
  for (const bad of ["x", "", null, undefined, 1, "ss"]) {
    assert.deepEqual(api.setAttention(bad, { tier: "next", label: "x" }), {
      ok: false,
      reason: "invalid-type",
    }, `type ${String(bad)}`);
  }
  for (const bad of [42, "tier", [], { tier: "", label: "x" }, { tier: "next", label: "" }, { tier: "  ", label: "x" }, { tier: "next", label: "  " }, { tier: null, label: "x" }]) {
    for (const type of ["s", "t"]) {
      assert.deepEqual(api.setAttention(type, bad), { ok: false, reason: "invalid-value" }, `${type} value ${JSON.stringify(bad)}`);
    }
  }
  assert.deepEqual(plugin.bracketModeAttention.t, { tier: "over", label: "x" }, "a refused value keeps the last t mark");
});

test("setting, updating, and clearing t leaves the other marks, selection, walks, and doorbell alone", () => {
  const { plugin, commands, storage, events } = createDoorbellPlugin();
  const api = plugin.api.walkMode;
  const walks = [];
  for (const walk of ["jumpToDueTask", "jumpToTodayTask", "jumpToLaneTask", "openLabeledBodyLink", "jumpToBankRow"]) {
    plugin[walk] = () => {
      walks.push(walk);
      return true;
    };
  }
  const others = {
    s: { tier: "next", label: "Review: 9 due" },
    w: { tier: "over", label: "Lanes over limit: WIP 12/10" },
    b: { tier: "waiting", label: "Bank: 3 waiting" },
  };
  for (const [type, value] of Object.entries(others)) assert.deepEqual(api.setAttention(type, value), { ok: true });
  for (const selected of ["w", "t"]) {
    assert.deepEqual(api.select(selected), { ok: true });
    const before = events.length;
    for (const label of ["Today: 11/10 links · 1 over limit", "Today: 12/10 links · 2 over limit", null, null]) {
      assert.deepEqual(api.setAttention("t", label && { tier: "over", label }), { ok: true });
      assert.deepEqual(plugin.bracketModeAttention, label ? { ...others, t: { tier: "over", label } } : others);
      assert.equal(api.current(), selected);
      assert.equal(storage.get(BRACKET_REPEAT_STORAGE_KEY), selected);
    }
    assert.equal(events.length, before, "attention never rings the walk-mode doorbell");
  }
  assert.deepEqual(walks, []);
  command(commands, "repeat-next-bracket-walk").callback();
  assert.equal(walks.length, 1, "repeat still walks the selected family once");
});

test("walkMode.setAttention clears, normalizes, freezes, and never throws", () => {
  const { plugin } = createDoorbellPlugin();
  const api = plugin.api.walkMode;
  let refreshed = 0;
  plugin.refreshBracketModeIndicator = () => {
    refreshed += 1;
  };
  assert.deepEqual(api.setAttention("b", { tier: "WAITING", label: "  Bank: 2 waiting  " }), { ok: true });
  refreshed = 0;
  assert.deepEqual(api.setAttention("s", { tier: "NEXT", label: "  Review: 9 due  " }), { ok: true });
  assert.equal(refreshed, 1);
  assert.deepEqual(plugin.bracketModeAttention, {
    b: { tier: "waiting", label: "Bank: 2 waiting" },
    s: { tier: "next", label: "Review: 9 due" },
  });
  assert.ok(Object.isFrozen(plugin.bracketModeAttention));
  assert.deepEqual(api.setAttention("s", null), { ok: true });
  assert.deepEqual(plugin.bracketModeAttention, { b: { tier: "waiting", label: "Bank: 2 waiting" } });
  assert.deepEqual(api.setAttention("s", undefined), { ok: true });
  assert.deepEqual(plugin.bracketModeAttention, { b: { tier: "waiting", label: "Bank: 2 waiting" } });
  plugin.refreshBracketModeIndicator = () => {
    throw new Error("paint down");
  };
  assert.deepEqual(api.setAttention("s", { tier: "next", label: "x" }), { ok: true });
  assert.deepEqual(plugin.bracketModeAttention, { b: { tier: "waiting", label: "Bank: 2 waiting" }, s: { tier: "next", label: "x" } });
});

test("walkMode.setAttention on a null plugin reports unavailable", () => {
  const api = createWalkModeApi(null);
  assert.deepEqual(api.setAttention("s", null), { ok: false, reason: "unavailable" });
  assert.deepEqual(api.setAttention("s", { tier: "next", label: "x" }), {
    ok: false,
    reason: "unavailable",
  });
});
