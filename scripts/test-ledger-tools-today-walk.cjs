// Today walk queue: TW1–TW6 oracle parity, extraGroups/alsoRunningRange,
// memo, unavailable, frozen shape, and detailsChanged footer refresh
// (api.todayWalk v1). T-vectors encode docs/plan.md "Today conformance
// examples"; SP5/SP13 encode docs/freshness.md (ledger membership only).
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

class TestNotice {
  constructor(message) {
    TestNotice.messages.push(String(message));
  }
}
TestNotice.messages = [];

const originalLoad = Module._load;
Module._load = function loadWithObsidianStubs(request, parent, isMain) {
  if (request === "obsidian") {
    return {
      MarkdownView: class {},
      Notice: TestNotice,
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
  TODAY_RELOAD_EVENT,
  computeTodayLinks,
  resolveTodayLinkKeys,
  todayCacheFields,
  todayHasPomodorosSection,
  todayOpenEntries,
  todayWalkQueueFromTasks,
} = helpers;

const DAILY = "2026/20261001.md";

function stubResolve(targets) {
  return (target) => {
    if (!Object.hasOwn(targets, target)) {
      return null;
    }
    return { path: targets[target] };
  };
}

function makeCache(content, dailyPath, targets, isOffClockLink) {
  const links = computeTodayLinks(content, dailyPath);
  const resolved = resolveTodayLinkKeys(
    links,
    dailyPath,
    stubResolve(targets),
  );
  return {
    date: "2026-10-01",
    dailyPath,
    ...todayCacheFields(
      content,
      dailyPath,
      links,
      resolved,
      new Map(),
      isOffClockLink,
    ),
  };
}

function task(overrides = {}) {
  const blockId =
    typeof overrides.blockId === "string" ? overrides.blockId : "x";
  const rest = { ...overrides };
  delete rest.blockId;
  return {
    status: { type: "TODO", name: "Todo", symbol: " " },
    tags: ["#task"],
    path: "a.md",
    lineNumber: 0,
    originalMarkdown: `- [ ] #task body ^${blockId}`,
    description: "body",
    blockLink: ` ^${blockId}`,
    isBlocked: () => false,
    ...rest,
  };
}

function queueKeys(built) {
  return built.entries.map((entry) => entry.key);
}

function withMissingConfig(run) {
  const savedXdg = process.env.XDG_CONFIG_HOME;
  process.env.XDG_CONFIG_HOME = "/definitely/missing/ledger-tools-today-walk";
  try {
    return run();
  } finally {
    if (savedXdg === undefined) {
      delete process.env.XDG_CONFIG_HOME;
    } else {
      process.env.XDG_CONFIG_HOME = savedXdg;
    }
  }
}

function makeTodayApp({ files, targets, triggers } = {}) {
  return {
    internalPlugins: { plugins: {} },
    vault: {
      getAbstractFileByPath: (path) =>
        files && files[path] ? { path } : null,
      cachedRead: (file) =>
        Promise.resolve(files && files[file.path] ? files[file.path] : null),
      on: () => ({}),
    },
    workspace: {
      on: () => ({}),
      offref: () => {},
      onLayoutReady: () => {},
      getActiveFile: () => null,
      getLeavesOfType: () => [],
      trigger: (event) => {
        triggers.push(event);
      },
    },
    metadataCache: {
      on: () => ({}),
      getFirstLinkpathDest: (target) =>
        targets && Object.hasOwn(targets, target)
          ? { path: targets[target] }
          : null,
      getCache: () => null,
    },
    plugins: { plugins: {} },
  };
}

function makeWalkPlugin({
  tasks,
  cacheState = "Warm",
  todayReady = true,
  dateText = "2026-10-01",
  todayCache,
  snoozedStamp = "stamp",
  themesRev = 0,
  editorStamp = "",
} = {}) {
  const plugin = Object.create(LedgerToolsPlugin.prototype);
  plugin.app = {
    plugins: {
      plugins: {
        "obsidian-tasks-plugin": {
          getTasks: () => tasks,
          getState: () => cacheState,
        },
      },
    },
    vault: {},
    workspace: { getLeavesOfType: () => [] },
    metadataCache: { getCache: () => null },
  };
  plugin.todayWalkMemo = null;
  plugin.todayCache = todayCache || emptyLikeCache();
  plugin.todayLocalDate = () => dateText;
  plugin.tasksCacheState = () => cacheState;
  plugin.isTodayCacheReady = () => todayReady;
  plugin.snoozedCacheStamp = () => snoozedStamp;
  plugin.snoozedPlannedKeys = () => [];
  plugin.snoozedNextWakeAt = () => null;
  plugin.pomodoroThemesGeneration = themesRev;
  plugin.pomodoroThemeHueFor = () => ({ hue: null, hue_source: "hash" });
  plugin.todayWalkOpenEditorBlockStamp = () => editorStamp;
  plugin.todayWalkBlockLineFor = () => null;
  return plugin;
}

function emptyLikeCache() {
  return {
    date: "2026-10-01",
    dailyPath: DAILY,
    keys: [],
    rank: new Map(),
    details: new Map(),
    detailsSignature: "",
    idsByPath: new Map(),
    openEntries: Object.freeze([]),
    resolvedLinks: Object.freeze([]),
    unresolvedLinksCount: 0,
    hasSection: true,
    homeLabels: new Map(),
    runningEntryLine: null,
    budgetSummary: null,
    offClockKeys: new Set(),
  };
}

test("todayOpenEntries records inclusive 1-based endLine", () => {
  const withChild =
    "## Pomodoros\n\n- [ ] () — GOALS\n    - [[a#^x]]\n";
  const childless = "## Pomodoros\n\n- [ ] () — OPEN\n";
  const child = todayOpenEntries(withChild);
  assert.equal(child.length, 1);
  assert.equal(child[0].entryLine, 3);
  assert.equal(child[0].endLine, 4);
  const empty = todayOpenEntries(childless);
  assert.equal(empty[0].entryLine, 3);
  assert.equal(empty[0].endLine, 3);
  assert.equal(todayHasPomodorosSection(withChild), true);
  assert.equal(todayHasPomodorosSection("# Other\n"), false);
});

test("TW1 PLAN: empty target resolves and the exempt group still walks", () => {
  const content = "## Pomodoros\n\n- [ ] () — PLAN\n    - [[#^gtd]]\n";
  const cache = makeCache(content, DAILY, {});
  const built = todayWalkQueueFromTasks(
    [
      task({
        path: DAILY,
        blockId: "gtd",
        lineNumber: 8,
        description: "Gtd chore",
      }),
    ],
    cache,
    { exemptKeys: new Set(["plan"]) },
  );
  assert.deepEqual(queueKeys(built), [`${DAILY}#gtd`]);
  assert.equal(built.entries[0].groupExempt, true);
  assert.equal(built.groups[0].exempt, true);
  assert.equal(built.groups[0].label, "PLAN");
  assert.equal(built.counts.total, 1);
  assert.equal(built.counts.hasSection, true);
});

test("TW2 markers: pomodoro mark and embed walk; struck drops at the link layer", () => {
  const content =
    "## Pomodoros\n\n" +
    "- [ ] () — GOALS\n" +
    "    - 🍅 [[a#^x]]\n" +
    "    - ~~[[a#^y]]~~\n" +
    "    - ![[a#^z]]\n";
  const cache = makeCache(content, DAILY, { a: "a.md" });
  const built = todayWalkQueueFromTasks(
    [
      task({ blockId: "x", lineNumber: 0, description: "x" }),
      task({ blockId: "y", lineNumber: 1, description: "y" }),
      task({ blockId: "z", lineNumber: 2, description: "z" }),
    ],
    cache,
  );
  assert.deepEqual(queueKeys(built), ["a.md#x", "a.md#z"]);
  assert.equal(built.counts.unresolved, 0);
});

test("TW3 closed entries: links under completed/cancelled entries drop", () => {
  const content =
    "## Pomodoros\n\n" +
    "- [x] () — DONE\n" +
    "    - [[a#^x]]\n" +
    "- [-] () — GONE\n" +
    "    - [[a#^y]]\n" +
    "- [ ] () — OPEN\n";
  const cache = makeCache(content, DAILY, { a: "a.md" });
  const built = todayWalkQueueFromTasks(
    [task({ blockId: "x" }), task({ blockId: "y" })],
    cache,
  );
  assert.deepEqual(queueKeys(built), []);
  assert.equal(built.groups.length, 0);
  assert.equal(built.counts.total, 0);
});

test("TW4 shapes: mixed text and deeper descendants drop", () => {
  const content =
    "## Pomodoros\n\n" +
    "- [ ] () — GOALS\n" +
    "    - Review [[a#^m]]\n" +
    "    - Note text\n" +
    "        - [[a#^deep]]\n";
  const cache = makeCache(content, DAILY, { a: "a.md" });
  const built = todayWalkQueueFromTasks(
    [task({ blockId: "m" }), task({ blockId: "deep" })],
    cache,
  );
  assert.deepEqual(queueKeys(built), []);
});

test("TW5 dedupe: first-owner group, extraGroups, alsoRunningRange, no hoist", () => {
  const content =
    "## Pomodoros\n\n" +
    "- [ ] () — ONE\n" +
    "    - [[a#^x]]\n" +
    "- [ ] (**0900-0930** [t:: 30m]) — TWO\n" +
    "    - [[a#^x]]\n" +
    "    - [[dir/a#^x]]\n";
  const cache = makeCache(content, DAILY, {
    a: "dir/a.md",
    "dir/a": "dir/a.md",
  });
  const built = todayWalkQueueFromTasks(
    [
      task({
        path: "dir/a.md",
        blockId: "x",
        lineNumber: 0,
        status: { type: "ON_HOLD", name: "Next", symbol: "*" },
      }),
    ],
    cache,
  );
  assert.deepEqual(queueKeys(built), ["dir/a.md#x"]);
  assert.equal(built.entries[0].extraGroups, 1);
  assert.equal(built.entries[0].alsoRunningRange, "0900-0930");
  assert.equal(built.entries[0].groupLabel, "ONE");
  assert.equal(built.groups.length, 1);
  assert.equal(built.groups[0].placeholder, true);
  assert.equal(built.groups[0].running, false);
  assert.equal(built.counts.runningGroupIndex, -1);
  const twoSpan = built.ledgerMap.entrySpanByLine[5];
  assert.equal(twoSpan.groupIndex, -1);
  assert.equal(twoSpan.entryLine, 5);
  const dupLink = built.ledgerMap.linksByLine[6];
  assert.equal(dupLink.entryIndex, 0);
  assert.equal(dupLink.groupIndex, -1);
});

test("TW queued above running: unique tasks keep ledger group order", () => {
  const content =
    "## Pomodoros\n\n" +
    "- [ ] () — ONE\n" +
    "    - [[a#^x]]\n" +
    "- [ ] (**0900-0930** [t:: 30m]) — TWO\n" +
    "    - [[a#^y]]\n";
  const cache = makeCache(content, DAILY, { a: "a.md" });
  const built = todayWalkQueueFromTasks(
    [
      task({ blockId: "x", lineNumber: 0, description: "one" }),
      task({ blockId: "y", lineNumber: 1, description: "two" }),
    ],
    cache,
  );
  assert.deepEqual(queueKeys(built), ["a.md#x", "a.md#y"]);
  assert.deepEqual(
    built.groups.map((group) => group.label),
    ["ONE", "TWO"],
  );
  assert.equal(built.counts.runningGroupIndex, 1);
  assert.equal(built.groups[1].running, true);
  assert.equal(built.entries[0].groupIndex, 0);
  assert.equal(built.entries[1].groupIndex, 1);
});

test("TW6 fenced: links inside fenced blocks drop", () => {
  const content =
    "## Pomodoros\n\n" +
    "- [ ] () — GOALS\n" +
    "    - [[a#^x]]\n" +
    "\n" +
    "```\n" +
    "- [[a#^q]]\n" +
    "```\n";
  const cache = makeCache(content, DAILY, { a: "a.md" });
  const built = todayWalkQueueFromTasks(
    [
      task({ blockId: "x", lineNumber: 0 }),
      task({ blockId: "q", lineNumber: 1 }),
    ],
    cache,
  );
  assert.deepEqual(queueKeys(built), ["a.md#x"]);
});

test("TW7 status: done/cancelled drop silently; blocked and open stay", () => {
  const content =
    "## Pomodoros\n\n" +
    "- [ ] () — GOALS\n" +
    "    - [[a#^x]]\n" +
    "    - [[a#^y]]\n" +
    "    - [[a#^z]]\n" +
    "    - [[a#^w]]\n";
  const cache = makeCache(content, DAILY, { a: "a.md" });
  const built = todayWalkQueueFromTasks(
    [
      task({
        blockId: "x",
        lineNumber: 0,
        status: { type: "DONE", name: "Done", symbol: "x" },
        description: "Done",
      }),
      task({
        blockId: "y",
        lineNumber: 1,
        status: { type: "CANCELLED", name: "Cancelled", symbol: "-" },
        description: "Gone",
      }),
      task({
        blockId: "z",
        lineNumber: 2,
        status: { type: "TODO", name: "Blocked", symbol: "?" },
        description: "Waiting",
        isBlocked: () => true,
      }),
      task({
        blockId: "w",
        lineNumber: 3,
        description: "Open",
      }),
    ],
    cache,
  );
  assert.deepEqual(queueKeys(built), ["a.md#z", "a.md#w"]);
  assert.equal(built.counts.unresolved, 0);
  assert.equal(built.entries[0].statusSymbol, "?");
  assert.equal(built.entries[0].isBlocked, true);
  assert.equal(built.entries[1].lane, "ready");
});

test("TW8 unresolved: missing notes increment unresolved and drop", () => {
  const content =
    "## Pomodoros\n\n- [ ] () — GOALS\n    - [[missing#^q]]\n";
  const cache = makeCache(content, DAILY, {});
  const built = todayWalkQueueFromTasks([], cache);
  assert.deepEqual(queueKeys(built), []);
  assert.equal(built.counts.unresolved, 1);
});

test("TW9 alias: aliased links walk under their target", () => {
  const content =
    "## Pomodoros\n\n- [ ] () — GOALS\n    - [[a#^x|alias]]\n";
  const cache = makeCache(content, DAILY, { a: "a.md" });
  const built = todayWalkQueueFromTasks(
    [task({ blockId: "x", description: "Ex" })],
    cache,
  );
  assert.deepEqual(queueKeys(built), ["a.md#x"]);
});

test("TW exempt PLAN + off-clock + blocked still walk", () => {
  const content =
    "## Pomodoros\n\n" +
    "- [ ] () — PLAN\n" +
    "    - [[a#^p]]\n" +
    "- [ ] () — GOALS\n" +
    "    - [[a#^o]]\n" +
    "    - [[a#^b]]\n";
  const cache = makeCache(content, DAILY, { a: "a.md" }, (target, blockId) =>
    blockId === "o",
  );
  const built = todayWalkQueueFromTasks(
    [
      task({ blockId: "p", lineNumber: 0, description: "plan" }),
      task({ blockId: "o", lineNumber: 1, description: "off" }),
      task({
        blockId: "b",
        lineNumber: 2,
        status: { type: "TODO", name: "Blocked", symbol: "?" },
        description: "blocked",
        isBlocked: () => true,
      }),
    ],
    cache,
    {
      exemptKeys: new Set(["plan"]),
      isOffClock: (key) => key === "a.md#o",
    },
  );
  assert.deepEqual(queueKeys(built), ["a.md#p", "a.md#o", "a.md#b"]);
  assert.equal(built.entries[0].groupExempt, true);
  assert.equal(built.entries[1].offClock, true);
  assert.equal(built.entries[2].isBlocked, true);
});

test("SP5: a live ledger link walks even when the task is also snoozed", () => {
  const content =
    "## Pomodoros\n\n- [ ] () — GOALS\n    - [[a#^x]]\n";
  const cache = makeCache(content, DAILY, { a: "a.md" });
  const row = task({
    blockId: "x",
    status: { type: "ON_HOLD", name: "Next", symbol: "*" },
    description: "PRE",
  });
  const built = todayWalkQueueFromTasks([row], cache, { snoozedCount: 1 });
  assert.deepEqual(queueKeys(built), ["a.md#x"]);
  assert.equal(built.counts.snoozed, 1);
  assert.equal(built.entries[0].lane, "next");
});

test("SP13: a newly linked task appears in the walk", () => {
  const before = makeCache("## Pomodoros\n\n- [ ] () — GOALS\n", DAILY, {
    a: "a.md",
  });
  const row = task({ blockId: "x", description: "woken" });
  const empty = todayWalkQueueFromTasks([row], before);
  assert.deepEqual(queueKeys(empty), []);
  const after = makeCache(
    "## Pomodoros\n\n- [ ] () — GOALS\n    - [[a#^x]]\n",
    DAILY,
    { a: "a.md" },
  );
  const linked = todayWalkQueueFromTasks([row], after);
  assert.deepEqual(queueKeys(linked), ["a.md#x"]);
});

test("TW5 duplicate ^blockId: two #task rows skip the target and increment unresolved", () => {
  const content =
    "## Pomodoros\n\n- [ ] () — GOALS\n    - [[a#^dup]]\n";
  const cache = makeCache(content, DAILY, { a: "a.md" });
  const built = todayWalkQueueFromTasks(
    [
      task({ blockId: "dup", lineNumber: 0, description: "one" }),
      task({ blockId: "dup", lineNumber: 4, description: "two" }),
    ],
    cache,
  );
  assert.deepEqual(queueKeys(built), []);
  assert.equal(built.counts.unresolved, 1);
});

test("TW6 duplicate ^blockId: #task plus a plain bullet via blockLineFor", () => {
  const content =
    "## Pomodoros\n\n- [ ] () — GOALS\n    - [[a#^dup]]\n";
  const cache = makeCache(content, DAILY, { a: "a.md" });
  const mismatch = todayWalkQueueFromTasks(
    [task({ blockId: "dup", lineNumber: 0 })],
    cache,
    { blockLineFor: () => ({ line: 9 }) },
  );
  assert.deepEqual(queueKeys(mismatch), []);
  assert.equal(mismatch.counts.unresolved, 1);
  const flagged = todayWalkQueueFromTasks(
    [task({ blockId: "dup", lineNumber: 0 })],
    cache,
    { blockLineFor: () => ({ duplicate: true }) },
  );
  assert.deepEqual(queueKeys(flagged), []);
  assert.equal(flagged.counts.unresolved, 1);
});

test("missing/NON_TASK resolved links increment unresolved; done stays silent", () => {
  const content =
    "## Pomodoros\n\n" +
    "- [ ] () — GOALS\n" +
    "    - [[a#^gone]]\n" +
    "    - [[a#^non]]\n" +
    "    - [[a#^done]]\n";
  const cache = makeCache(content, DAILY, { a: "a.md" });
  const built = todayWalkQueueFromTasks(
    [
      task({
        blockId: "non",
        lineNumber: 1,
        status: { type: "NON_TASK", name: "Unknown", symbol: "~" },
      }),
      task({
        blockId: "done",
        lineNumber: 2,
        status: { type: "DONE", name: "Done", symbol: "x" },
      }),
    ],
    cache,
  );
  assert.deepEqual(queueKeys(built), []);
  assert.equal(built.counts.unresolved, 2);
});

test("repeated Pomodoro names get BUILD #1 / BUILD #2 display labels", () => {
  const content =
    "## Pomodoros\n\n" +
    "- [ ] () — BUILD\n" +
    "    - [[a#^x]]\n" +
    "- [ ] () — BUILD\n" +
    "    - [[a#^y]]\n";
  const cache = makeCache(content, DAILY, { a: "a.md" });
  const built = todayWalkQueueFromTasks(
    [
      task({ blockId: "x", lineNumber: 0 }),
      task({ blockId: "y", lineNumber: 1 }),
    ],
    cache,
  );
  assert.deepEqual(
    built.groups.map((group) => group.displayLabel),
    ["BUILD #1", "BUILD #2"],
  );
  assert.equal(built.groups[0].duplicateIndex, 1);
  assert.equal(built.groups[1].duplicateTotal, 2);
  assert.equal(built.entries[0].groupLabel, "BUILD #1");
});

test("shape: entries, groups, ledgerMap, and counts are frozen", () => {
  const content =
    "## Pomodoros\n\n- [ ] () — GOALS\n    - [[a#^x]]\n";
  const cache = makeCache(content, DAILY, { a: "a.md" });
  const built = todayWalkQueueFromTasks([task({ blockId: "x" })], cache);
  assert.ok(Object.isFrozen(built));
  assert.ok(Object.isFrozen(built.entries));
  assert.ok(Object.isFrozen(built.groups));
  assert.ok(Object.isFrozen(built.counts));
  assert.ok(Object.isFrozen(built.ledgerMap));
  assert.ok(Object.isFrozen(built.entries[0]));
  assert.ok(Object.isFrozen(built.groups[0]));
  assert.equal(built.groups[0].first, built.entries[0]);
  assert.equal(built.groups[0].last, built.entries[0]);
  assert.equal(typeof built.counts.runningGroupIndex, "number");
});

test("mixin: memo hits and invalidates; version 1", () => {
  const content =
    "## Pomodoros\n\n- [ ] () — GOALS\n    - [[a#^x]]\n";
  const todayCache = makeCache(content, DAILY, { a: "a.md" });
  const tasks = [task({ blockId: "x" })];
  const plugin = makeWalkPlugin({ tasks, todayCache });
  const first = plugin.apiTodayWalkQueue();
  assert.equal(first.available, true);
  assert.equal(plugin.todayWalkApi().version, 1);
  assert.deepEqual(
    first.entries.map((entry) => entry.key),
    ["a.md#x"],
  );
  const second = plugin.apiTodayWalkQueue();
  assert.equal(second, first);

  const otherTasks = [task({ blockId: "x", description: "renamed" })];
  plugin.app.plugins.plugins["obsidian-tasks-plugin"].getTasks = () =>
    otherTasks;
  const afterTasks = plugin.apiTodayWalkQueue();
  assert.notEqual(afterTasks, first);

  plugin.app.plugins.plugins["obsidian-tasks-plugin"].getTasks = () => tasks;
  plugin.todayWalkMemo = null;
  const baseline = plugin.apiTodayWalkQueue();
  plugin.todayLocalDate = () => "2026-10-02";
  const afterDate = plugin.apiTodayWalkQueue();
  assert.notEqual(afterDate, baseline);

  plugin.todayLocalDate = () => "2026-10-01";
  plugin.todayWalkMemo = null;
  const baselineCache = plugin.apiTodayWalkQueue();
  plugin.todayCache = { ...todayCache };
  const afterCache = plugin.apiTodayWalkQueue();
  assert.notEqual(afterCache, baselineCache);

  plugin.todayCache = todayCache;
  plugin.todayWalkMemo = null;
  const baselineSnooze = plugin.apiTodayWalkQueue();
  plugin.snoozedCacheStamp = () => "other";
  const afterSnooze = plugin.apiTodayWalkQueue();
  assert.notEqual(afterSnooze, baselineSnooze);

  plugin.snoozedCacheStamp = () => "stamp";
  plugin.todayWalkMemo = null;
  const baselineThemes = plugin.apiTodayWalkQueue();
  plugin.pomodoroThemesGeneration = 2;
  const afterThemes = plugin.apiTodayWalkQueue();
  assert.notEqual(afterThemes, baselineThemes);

  plugin.pomodoroThemesGeneration = 0;
  plugin.todayWalkMemo = null;
  const baselineEditor = plugin.apiTodayWalkQueue();
  plugin.todayWalkOpenEditorBlockStamp = () => "changed";
  const afterEditor = plugin.apiTodayWalkQueue();
  assert.notEqual(afterEditor, baselineEditor);
});

test("mixin: unavailable reasons for tasks, today, and error", () => {
  const pluginTasks = makeWalkPlugin({ tasks: null });
  pluginTasks.app = { plugins: { plugins: {} } };
  assert.equal(pluginTasks.apiTodayWalkQueue().reason, "tasks");

  const pluginCold = makeWalkPlugin({
    tasks: [task()],
    cacheState: "Cold",
  });
  assert.equal(pluginCold.apiTodayWalkQueue().reason, "tasks");

  const pluginToday = makeWalkPlugin({
    tasks: [task()],
    todayReady: false,
  });
  assert.equal(pluginToday.apiTodayWalkQueue().reason, "today");

  const pluginError = makeWalkPlugin({ tasks: [task()] });
  pluginError.todayLocalDate = () => {
    throw new Error("date boom");
  };
  assert.equal(pluginError.apiTodayWalkQueue().reason, "error");
});

test("detailsChanged rename refreshes the footer without TODAY_RELOAD", () => {
  withMissingConfig(() => {
    const triggers = [];
    const app = makeTodayApp({ files: {}, targets: { a: "a.md" }, triggers });
    const plugin = new LedgerToolsPlugin(app, {});
    plugin.onload();
    try {
      const footer = [];
      plugin.scheduleFreshnessStatusBar = () => footer.push("footer");
      const first =
        "## Pomodoros\n\n- [ ] () — GOALS\n    - [[a#^x]]\n";
      const renamed =
        "## Pomodoros\n\n- [ ] () — BUILD\n    - [[a#^x]]\n";
      assert.equal(plugin.rebuildTodayCache(first, DAILY), true);
      assert.deepEqual(triggers, [TODAY_RELOAD_EVENT]);
      const footerAfterFirst = footer.length;
      assert.ok(footerAfterFirst >= 1);
      assert.equal(plugin.rebuildTodayCache(renamed, DAILY), false);
      assert.deepEqual(triggers, [TODAY_RELOAD_EVENT]);
      assert.ok(footer.length > footerAfterFirst);
      assert.equal(plugin.api.todayWalk.version, 1);
      assert.equal(plugin.api.version, 3);
    } finally {
      plugin.onunload();
    }
  });
});
