// Real-handler tests for the decision-card commit paths (bob-cli-3v landing).
// Drives `refreshTaskFreshness` → `maybeOpenFreshnessDecayCard` →
// `applyFreshnessDecayCardChoice` / `revalidateFreshnessDecayCard` / the
// `applyFreshnessDecayCard*` adapters with a fake editor and the real ledger
// keep/stamp placers. "Today" is pinned through the plugin date hooks
// (including dates before the former 2026-10-19 gate); never the wall
// clock.
const assert = require("node:assert/strict");
const Module = require("node:module");
const test = require("node:test");

class TestMarkdownView {}

class TestPlugin {
  constructor(app) {
    this.app = app;
  }
  addCommand(command) {
    this.commands = this.commands || [];
    this.commands.push(command);
  }
  registerEditorExtension(extension) {
    this.editorExtensions = this.editorExtensions || [];
    this.editorExtensions.push(extension);
  }
  registerEvent(ref) {
    this.registeredEvents = this.registeredEvents || [];
    this.registeredEvents.push(ref);
    return ref;
  }
  registerMarkdownCodeBlockProcessor(language, handler) {
    this.codeBlocks = this.codeBlocks || {};
    this.codeBlocks[language] = handler;
  }
  registerInterval(handle) {
    this.intervals = this.intervals || [];
    this.intervals.push(handle);
    return handle;
  }
}

const notices = [];
class TestNotice {
  constructor(message) {
    notices.push(String(message));
  }
}
function clearNotices() {
  notices.length = 0;
}

const openedModals = [];
class TestModal {
  constructor(app) {
    this.app = app;
    this.isOpen = false;
    this.modalEl = { addClass: () => {} };
    this.contentEl = { empty: () => {} };
  }
  open() {
    this.isOpen = true;
    openedModals.push(this);
    return this;
  }
  close() {
    if (!this.isOpen) {
      return this;
    }
    this.isOpen = false;
    if (typeof this.onClose === "function") {
      this.onClose();
    }
    return this;
  }
}

const originalLoad = Module._load;
Module._load = function loadWithObsidianStubs(request, parent, isMain) {
  if (request === "obsidian") {
    return {
      MarkdownView: TestMarkdownView,
      Modal: TestModal,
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
    class TestEditorView {}
    TestEditorView.updateListener = { of: (listener) => ({ listener }) };
    return {
      EditorView: TestEditorView,
      keymap: { of: (value) => value },
    };
  }
  return originalLoad.call(this, request, parent, isMain);
};

const NavigationHotkeysPlugin = require("../plugins/bob-navigation-hotkeys/main.js");
const { helpers } = NavigationHotkeysPlugin;
const LedgerToolsPlugin = require("../plugins/bob-ledger-tools/main.js");
const { helpers: ledgerHelpers } = LedgerToolsPlugin;
Module._load = originalLoad;

const DATE = "2026-10-20";
const BEFORE = "2026-10-18";

function buildDecayConfig(options = {}) {
  const levels = [
    { label: "P1", value: "high", min_days: 2, max_days: 7 },
    { label: "P2", value: "medium", min_days: 8, max_days: 30 },
    { label: "P3", value: "low", min_days: 31, max_days: 90 },
    { label: "P4", value: "lowest", min_days: 91, max_days: 365 },
  ];
  const entry = {
    name: "priority",
    values: "priority",
    schedules: "scheduled",
    levels: options.levels || levels,
  };
  return helpers.validateBulletPropertyConfig({
    properties: [{ name: "scheduled", values: "date" }, entry],
  });
}

function decayConfig() {
  const config = buildDecayConfig();
  assert.ok(config);
  return config;
}

function decayYaml(options = {}) {
  const levels = options.levels || [
    { label: "P1", value: "high", min_days: 2, max_days: 7 },
    { label: "P2", value: "medium", min_days: 8, max_days: 30 },
    { label: "P3", value: "low", min_days: 31, max_days: 90 },
    { label: "P4", value: "lowest", min_days: 91, max_days: 365 },
  ];
  return JSON.stringify({
    properties: [
      { name: "scheduled", values: "date" },
      {
        name: "priority",
        values: "priority",
        schedules: "scheduled",
        levels,
      },
    ],
  });
}

function decayLoadOptions(state = {}) {
  const holder = {
    yaml: decayYaml(),
    missing: false,
    unreadable: false,
    parseYaml: JSON.parse,
    ...state,
  };
  return {
    configPath: "/tmp/bob/config.yml",
    fsModule: {
      readFileSync: () => {
        if (holder.missing) {
          const error = new Error("ENOENT");
          error.code = "ENOENT";
          throw error;
        }
        if (holder.unreadable) {
          throw new Error("EACCES");
        }
        return holder.yaml;
      },
    },
    parseYaml: (...args) => holder.parseYaml(...args),
    holder,
  };
}

const realKeep = (line, dateText, options) =>
  ledgerHelpers.freshnessKeepLine(line, dateText || DATE, options).line;
const realStamp = (line, dateText) =>
  ledgerHelpers.freshnessStampLine(line, dateText || DATE).line;

function rottenEntry(overrides = {}) {
  return {
    key: "a.md:3",
    path: "a.md",
    line: 3,
    lineNumber: 2,
    text: "Buy milk",
    originalMarkdown: "- [ ] #task Buy milk [fresh:: 2026-09-30] [keeps:: 3]",
    blockId: null,
    state: "rotten",
    bucket: "rotten",
    tier: "rotten",
    tierLabel: "ROTTEN",
    lane: "ready",
    fresh: "2026-09-30",
    dueOn: "2026-10-07",
    daysOverdue: 13,
    interval: 7,
    keeps: 3,
    decide: true,
    rank: 1,
    tierRank: 1,
    tierTotal: 1,
    ...overrides,
  };
}

const BASE_COUNTS = {
  due: 23,
  new: 3,
  resurfaced: 0,
  rotten: 5,
  fresh: 0,
  refreshedToday: 12,
  upkeepToday: 12,
  budget: null,
  budgetMet: false,
};

function applyTxChanges(state, changes) {
  const list = Array.isArray(changes) ? changes.slice() : [];
  if (
    list.length === 1 &&
    list[0] &&
    list[0].from &&
    list[0].to &&
    typeof list[0].text === "string" &&
    String(list[0].text).includes("\n") &&
    list[0].from.line === 0
  ) {
    state.lines = String(list[0].text).split("\n");
    return;
  }
  const sorted = list.sort((left, right) => right.from.line - left.from.line);
  for (const change of sorted) {
    const text = String(change.text);
    const fromLine = change.from.line;
    if (text.includes("\n")) {
      if (text.startsWith("\n")) {
        const insertLines = text.slice(1).split("\n");
        state.lines.splice(fromLine + 1, 0, ...insertLines);
      } else if (text.endsWith("\n")) {
        const insertLines = text.slice(0, -1).split("\n");
        state.lines.splice(fromLine, 0, ...insertLines);
      } else {
        state.lines.splice(fromLine, 1, ...text.split("\n"));
      }
    } else {
      state.lines[fromLine] = text;
    }
  }
}

function makeEditor(initial, cursorLine = 0) {
  const state = {
    lines: String(initial).split("\n"),
    cursor: { line: cursorLine, ch: 0 },
    transactions: [],
    replaceRanges: [],
    valueQueue: [],
    cursorSet: [],
  };
  const editor = {
    state,
    getCursor: () => ({ ...state.cursor }),
    getLine: (line) => state.lines[line],
    getValue: () =>
      state.valueQueue.length > 0
        ? state.valueQueue.shift()
        : state.lines.join("\n"),
    transaction: (tx) => {
      state.transactions.push(tx);
      applyTxChanges(state, tx.changes);
      if (tx.selection) {
        const from = tx.selection.from || tx.selection;
        if (from && Number.isInteger(from.line)) {
          state.cursor = { line: from.line, ch: from.ch || 0 };
          state.cursorSet.push({ ...state.cursor });
        }
      }
    },
    replaceRange: (text, from, to) => {
      state.replaceRanges.push({ text, from, to });
      applyTxChanges(state, [{ from, to, text }]);
    },
    getScrollInfo: () => null,
    setCursor: (line, ch) => {
      if (typeof line === "object" && line !== null) {
        state.cursor = { line: line.line, ch: line.ch || 0 };
      } else {
        state.cursor = { line, ch: ch || 0 };
      }
      state.cursorSet.push({ ...state.cursor });
    },
    focus: () => {},
  };
  return editor;
}

function freshnessCapable(queue, counts, overrides = {}) {
  const decayState = {
    enabled: true,
    keeps: 3,
    enter: null,
    ...(overrides.decay || {}),
  };
  return {
    version: 6,
    queue: () => queue.map((entry) => ({ ...entry })),
    counts: () => ({ ...counts }),
    stampLine: realStamp,
    setRefreshLine: (line, days, dateText) =>
      ledgerHelpers.freshnessSetRefreshLine(line, days, dateText || DATE).line,
    keepLine: realKeep,
    config: () => ({
      interval: 7,
      invalid: false,
      decay: { ...decayState },
    }),
    intervalFor: () => null,
    ...overrides.extra,
  };
}

function makePlugin({ filePath, editor, freshness, dateText = DATE }) {
  const file = { path: filePath, extension: "md", basename: filePath };
  const view = { file, editor };
  const plugin = Object.create(NavigationHotkeysPlugin.prototype);
  plugin.app = {
    plugins: {
      plugins: {
        "bob-ledger-tools": { api: { version: 3, freshness } },
      },
    },
    workspace: { getActiveViewOfType: () => view },
    vault: { getAbstractFileByPath: () => null },
  };
  plugin.freshnessDecayConfigLoadOptions = decayLoadOptions();
  plugin.reviewAnchor = null;
  plugin.view = view;
  plugin.laneReleaseDateText = () => dateText;
  plugin.getFreshnessDateText = () => dateText;
  plugin.jumpCalls = 0;
  const realJump = plugin.jumpToDueTask;
  plugin.jumpToDueTask = async (...args) => {
    plugin.jumpCalls += 1;
    return true;
  };
  plugin.openedCards = [];
  const realOpen = plugin.openFreshnessDecayCard;
  plugin.openFreshnessDecayCard = function (cardCtx) {
    plugin.openedCards.push(cardCtx);
    return realOpen.call(this, cardCtx);
  };
  return plugin;
}

const ROTTEN_AT_LIMIT = "- [ ] #task Buy milk [fresh:: 2026-09-30] [keeps:: 3]";

function singleAtLimitFixture({ dateText = DATE, line = ROTTEN_AT_LIMIT } = {}) {
  const content = ["# Tasks", "", line].join("\n");
  const editor = makeEditor(content, 2);
  const entry = rottenEntry({
    line: 3,
    originalMarkdown: line,
    keeps: 3,
    decide: true,
  });
  const plugin = makePlugin({
    filePath: "a.md",
    editor,
    freshness: freshnessCapable([entry], BASE_COUNTS),
    dateText,
  });
  return { editor, plugin, entry, content, line };
}

// --- 1. single Alt+F opens the card and writes nothing; Esc writes nothing ---

test("single Alt+F on an at-limit task opens the card and writes nothing", async () => {
  clearNotices();
  openedModals.length = 0;
  const { editor, plugin, content } = singleAtLimitFixture();
  const ok = await plugin.refreshTaskFreshness(editor, { dateText: DATE });
  assert.equal(ok, true);
  assert.equal(editor.state.lines.join("\n"), content);
  assert.equal(editor.state.transactions.length, 0);
  assert.equal(editor.state.replaceRanges.length, 0);
  assert.ok(plugin.activeFreshnessDecayCard);
  assert.equal(plugin.openedCards.length, 1);
  assert.doesNotMatch(notices.join("\n"), /kept \d+×/);
});

test("dismissing the card writes nothing and does not advance", async () => {
  clearNotices();
  openedModals.length = 0;
  const { editor, plugin, content } = singleAtLimitFixture();
  await plugin.refreshTaskFreshness(editor, { dateText: DATE });
  const modal = plugin.activeFreshnessDecayCard;
  assert.ok(modal);
  const before = editor.state.lines.join("\n");
  assert.equal(typeof modal.onDismiss, "function");
  modal.onDismiss();
  assert.equal(editor.state.lines.join("\n"), before);
  assert.equal(editor.state.lines.join("\n"), content);
  assert.equal(plugin.jumpCalls, 0);
});

// --- 2. early dates still open the card; older namespaces fall back ---

test("early dates open the card and write nothing", async () => {
  clearNotices();
  openedModals.length = 0;
  const { editor, plugin, content } = singleAtLimitFixture({
    dateText: BEFORE,
  });
  const ok = await plugin.refreshTaskFreshness(editor, { dateText: BEFORE });
  assert.equal(ok, true);
  assert.equal(editor.state.lines.join("\n"), content);
  assert.equal(editor.state.transactions.length, 0);
  assert.equal(editor.state.replaceRanges.length, 0);
  assert.ok(plugin.activeFreshnessDecayCard);
  assert.equal(plugin.openedCards.length, 1);
});

test("namespace v5 with decide true stamps counted and opens no card", async () => {
  clearNotices();
  openedModals.length = 0;
  const line = ROTTEN_AT_LIMIT;
  const editor = makeEditor(["# Tasks", "", line].join("\n"), 2);
  const entry = rottenEntry({
    line: 3,
    originalMarkdown: line,
    keeps: 3,
    decide: true,
  });
  const plugin = makePlugin({
    filePath: "a.md",
    editor,
    freshness: freshnessCapable([entry], BASE_COUNTS, {
      extra: { version: 5 },
    }),
    dateText: BEFORE,
  });
  const ok = await plugin.refreshTaskFreshness(editor, { dateText: BEFORE, keepReason: "still needed" });
  assert.equal(ok, true);
  assert.match(editor.state.lines[2], /\[fresh:: 2026-10-18\]/);
  assert.match(editor.state.lines[2], /\[keeps:: 4\]/);
  assert.match(editor.getValue(), /still needed · kept 4×/);
  assert.equal(plugin.openedCards.length, 0);
  assert.equal(Boolean(plugin.activeFreshnessDecayCard), false);
});

// --- 3. stale rejection rebuilds or closes without writing ---

async function openCard() {
  clearNotices();
  openedModals.length = 0;
  const fixture = singleAtLimitFixture();
  const ok = await fixture.plugin.refreshTaskFreshness(fixture.editor, {
    dateText: DATE,
  });
  assert.equal(ok, true);
  assert.equal(fixture.plugin.openedCards.length, 1);
  return fixture;
}

test("stale task-line change writes nothing", async () => {
  const { editor, plugin } = await openCard();
  const cardCtx = plugin.openedCards[0];
  editor.state.lines[2] = "- [ ] #task Buy milk edited [fresh:: 2026-09-30] [keeps:: 3]";
  const before = editor.state.lines.join("\n");
  const txBefore = editor.state.transactions.length;
  const ok = await plugin.applyFreshnessDecayCardChoice(cardCtx, "notNow");
  assert.equal(ok, false);
  assert.equal(editor.state.lines.join("\n"), before);
  assert.equal(editor.state.transactions.length, txBefore);
  assert.match(notices[notices.length - 1], /Review queue changed/);
});

test("stale local-day change writes nothing", async () => {
  const { editor, plugin } = await openCard();
  const cardCtx = plugin.openedCards[0];
  plugin.getFreshnessDateText = () => "2026-10-21";
  const before = editor.state.lines.join("\n");
  const ok = await plugin.applyFreshnessDecayCardChoice(cardCtx, "notNow");
  assert.equal(ok, false);
  assert.equal(editor.state.lines.join("\n"), before);
  assert.match(notices[notices.length - 1], /Review queue changed/);
});

test("stale decay-config change writes nothing", async () => {
  const { editor, plugin } = await openCard();
  const cardCtx = plugin.openedCards[0];
  const api = plugin.app.plugins.plugins["bob-ledger-tools"].api.freshness;
  const origConfig = api.config;
  api.config = () => ({ interval: 7, invalid: false, decay: { enabled: true, keeps: 5, enter: null } });
  try {
    const before = editor.state.lines.join("\n");
    const ok = await plugin.applyFreshnessDecayCardChoice(cardCtx, "notNow");
    assert.equal(ok, false);
    assert.equal(editor.state.lines.join("\n"), before);
    assert.match(notices[notices.length - 1], /Review queue changed/);
  } finally {
    api.config = origConfig;
  }
});

test("stale priority-ladder config writes nothing", async () => {
  const { editor, plugin } = await openCard();
  const cardCtx = plugin.openedCards[0];
  plugin.freshnessDecayConfigLoadOptions.holder.yaml = decayYaml({
    levels: [
      { label: "P1", value: "high", min_days: 2, max_days: 7 },
      { label: "P2", value: "medium", min_days: 8, max_days: 45 },
      { label: "P3", value: "low", min_days: 46, max_days: 90 },
      { label: "P4", value: "lowest", min_days: 91, max_days: 365 },
    ],
  });
  const before = editor.state.lines.join("\n");
  const ok = await plugin.applyFreshnessDecayCardChoice(cardCtx, "notNow");
  assert.equal(ok, false);
  assert.equal(editor.state.lines.join("\n"), before);
  assert.match(notices[notices.length - 1], /Review queue changed/);
});

test("stale child Schedule Log writes nothing", async () => {
  const { editor, plugin } = await openCard();
  const cardCtx = plugin.openedCards[0];
  editor.state.lines.splice(
    3,
    0,
    "\t- 📅 **SCHEDULE LOG**",
    "\t\t- *2026-10-19* — 🎲 P0 → P2 decay · kept 3×",
  );
  const before = editor.state.lines.join("\n");
  const txBefore = editor.state.transactions.length;
  const ok = await plugin.applyFreshnessDecayCardChoice(cardCtx, "notNow");
  assert.equal(ok, false);
  assert.equal(editor.state.lines.join("\n"), before);
  assert.equal(editor.state.transactions.length, txBefore);
  assert.match(notices[notices.length - 1], /Review queue changed/);
});

// --- 4. Not now writes the previewed date and reason in one transaction ---

test("Not now stamps, clears keeps, and advances exactly once", async () => {
  clearNotices();
  openedModals.length = 0;
  const content = ["# Tasks", "", ROTTEN_AT_LIMIT].join("\n");
  const editor = makeEditor(content, 2);
  const entry = rottenEntry({ line: 3, originalMarkdown: ROTTEN_AT_LIMIT });
  const plugin = makePlugin({
    filePath: "a.md",
    editor,
    freshness: freshnessCapable([entry], BASE_COUNTS),
    dateText: DATE,
  });
  const opened = await plugin.refreshTaskFreshness(editor, {
    dateText: DATE,
    advance: true,
  });
  assert.equal(opened, true);
  const cardCtx = plugin.openedCards[0];
  assert.ok(cardCtx.plan.notNow.available);
  const previewDate = cardCtx.plan.notNow.date;
  const previewReason = cardCtx.plan.notNow.reason;
  assert.ok(previewDate);
  assert.match(previewReason, /kept 3×/);
  const txBefore = editor.state.transactions.length;
  const ok = await plugin.applyFreshnessDecayCardChoice(cardCtx, "notNow");
  assert.equal(ok, true);
  assert.equal(editor.state.transactions.length, txBefore + 1);
  assert.doesNotMatch(editor.state.lines[2], /keeps::/);
  assert.match(editor.state.lines[2], /\[fresh:: 2026-10-20\]/);
  assert.ok(editor.state.lines[2].includes(previewDate));
  assert.equal(plugin.jumpCalls, 1);
});

// --- 5. Keep increments through keepLine and saturates at 999 ---

test("Keep counts once and saturates at 999 without reset", async () => {
  for (const [start, expected, keptTail] of [
    [ROTTEN_AT_LIMIT, /\[keeps:: 4\]/, /🤷 no reason given · kept 4×/],
    [
      "- [ ] #task Buy milk [fresh:: 2026-09-30] [keeps:: 999]",
      /\[keeps:: 999\]/,
      /🤷 no reason given · kept 999×/,
    ],
  ]) {
    clearNotices();
    const editor = makeEditor(["# Tasks", "", start].join("\n"), 2);
    const entry = rottenEntry({ line: 3, originalMarkdown: start });
    const plugin = makePlugin({
      filePath: "a.md",
      editor,
      freshness: freshnessCapable([entry], BASE_COUNTS),
      dateText: DATE,
    });
    await plugin.refreshTaskFreshness(editor, { dateText: DATE });
    const cardCtx = plugin.openedCards[0];
    const txBefore = editor.state.transactions.length;
    const ok = await plugin.applyFreshnessDecayCardChoice(cardCtx, "keep");
    assert.equal(ok, true, start);
    assert.match(editor.state.lines[2], expected, start);
    assert.match(editor.state.lines[2], /\[fresh:: 2026-10-20\]/, start);
    assert.match(editor.state.lines.join("\n"), /🥀 \*\*ROTTEN LOG\*\*/, start);
    assert.match(editor.state.lines.join("\n"), keptTail, start);
    assert.equal(editor.state.transactions.length, txBefore + 1, start);
    assert.match(
      notices.join("\n"),
      /Kept \d+× · Rotten Log updated · next review asks/,
      start,
    );
  }
});

test("Keep with a reason logs that reason in the Rotten Log entry", async () => {
  clearNotices();
  const editor = makeEditor(["# Tasks", "", ROTTEN_AT_LIMIT].join("\n"), 2);
  const entry = rottenEntry({ line: 3, originalMarkdown: ROTTEN_AT_LIMIT });
  const plugin = makePlugin({
    filePath: "a.md",
    editor,
    freshness: freshnessCapable([entry], BASE_COUNTS),
    dateText: DATE,
  });
  await plugin.refreshTaskFreshness(editor, { dateText: DATE });
  const cardCtx = plugin.openedCards[0];
  const ok = await plugin.applyFreshnessDecayCardChoice(cardCtx, "keep", {
    reason: "still the primer",
    now: new Date(2026, 9, 20, 14, 32),
  });
  assert.equal(ok, true);
  assert.match(editor.state.lines[2], /\[keeps:: 4\]/);
  assert.match(
    editor.state.lines.join("\n"),
    /\*2026-10-20 14:32\* — still the primer · kept 4× in Ready/,
  );
  assert.match(
    notices.join("\n"),
    /Kept 4× · Rotten Log updated · next review asks/,
  );
});

test("Stay stamps the task, clears keeps, and records the prior rung count once", async () => {
  clearNotices();
  const editor = makeEditor(["# Tasks", "", ROTTEN_AT_LIMIT].join("\n"), 2);
  const entry = rottenEntry({ line: 3, originalMarkdown: ROTTEN_AT_LIMIT });
  const plugin = makePlugin({
    filePath: "a.md",
    editor,
    freshness: freshnessCapable([entry], BASE_COUNTS),
    dateText: DATE,
  });
  await plugin.refreshTaskFreshness(editor, { dateText: DATE });
  const cardCtx = plugin.openedCards[0];
  const ok = await plugin.applyFreshnessDecayCardChoice(cardCtx, "stay", {
    reason: "still useful",
  });
  assert.equal(ok, true);
  assert.equal(editor.state.transactions.length, 1, JSON.stringify({ lines: editor.state.lines, notices }));
  assert.doesNotMatch(editor.state.lines[2], /keeps::/);
  assert.match(editor.state.lines[2], /\[fresh:: 2026-10-20\]/);
  const history = helpers.readRottenLog(editor.state.lines.join("\n"), 2);
  assert.equal(history.entries.length, 1, editor.state.lines.join("\n"));
  assert.equal(history.entries[0].kind, "stayed");
  assert.equal(history.entries[0].keeps, 3);
  assert.equal(history.entries[0].reason, "still useful");
  assert.equal(history.entries[0].keeps, 3);
});

test("WIP Step releases to Next and logs the transition in one transaction", async () => {
  clearNotices();
  const line = "- [/] #task Review outline [fresh:: 2026-10-01] [keeps:: 2]";
  const editor = makeEditor(["# Tasks", "", line].join("\n"), 2);
  const entry = rottenEntry({
    line: 3,
    originalMarkdown: line,
    lane: "pending",
    keeps: 2,
  });
  const plugin = makePlugin({
    filePath: "a.md",
    editor,
    freshness: freshnessCapable([entry], BASE_COUNTS),
    dateText: DATE,
  });
  const cardCtx = {
    cm: editor,
    filePath: "a.md",
    line: 2,
    rawLine: line,
    invokeCh: 0,
    dateText: DATE,
    rung: "WIP",
    keeps: 2,
    advance: false,
    plan: { step: { available: true, kind: "lane", toLabel: "Next" } },
  };
  const ok = await plugin.applyFreshnessDecayCardStep(cardCtx, {
    content: editor.getValue(),
    lineText: line,
  });
  assert.equal(ok, true);
  assert.equal(editor.state.transactions.length, 1, JSON.stringify({ lines: editor.state.lines, notices }));
  assert.match(editor.state.lines[2], /^- \[\*\]/);
  assert.match(editor.state.lines[2], /\[fresh:: 2026-10-20\]/);
  const history = helpers.readRottenLog(editor.state.lines.join("\n"), 2);
  assert.equal(history.entries.length, 1, editor.state.lines.join("\n"));
  assert.equal(history.entries[0].kind, "step");
  assert.equal(history.entries[0].rung, "WIP");
  assert.match(history.entries[0].reason, /🍂 WIP → Next/);
  assert.equal(history.entries[0].keeps, 2);
});

test("Ready Step writes priority, Schedule Log, and Rotten Log in one transaction", async () => {
  clearNotices();
  const editor = makeEditor(["# Tasks", "", ROTTEN_AT_LIMIT].join("\n"), 2);
  const entry = rottenEntry({ line: 3, originalMarkdown: ROTTEN_AT_LIMIT });
  const plugin = makePlugin({
    filePath: "a.md",
    editor,
    freshness: freshnessCapable([entry], BASE_COUNTS),
    dateText: DATE,
  });
  await plugin.refreshTaskFreshness(editor, { dateText: DATE });
  const cardCtx = plugin.openedCards[0];
  const step = cardCtx.plan.step;
  assert.equal(step.available, true);
  const ok = await plugin.applyFreshnessDecayCardChoice(cardCtx, "step", {
    now: new Date(2026, 9, 20, 14, 32),
  });
  assert.equal(ok, true);
  assert.equal(editor.state.transactions.length, 1);
  const content = editor.state.lines.join("\n");
  assert.match(editor.state.lines[2], /\[priority:: medium\]/);
  assert.match(editor.state.lines[2], /\[scheduled::/);
  assert.doesNotMatch(editor.state.lines[2], /keeps::/);
  assert.match(content, /SCHEDULE LOG/);
  assert.match(content, /ROTTEN LOG/);
  const scheduleStamp = content.match(/\*(2026-10-20 14:32) · [0-9]{4}-[0-9]{2}-[0-9]{2}\* — 🎲 P0 → P2 decay · .*kept 3× in Ready/);
  assert.ok(scheduleStamp, content);
  const history = helpers.readRottenLog(content, 2);
  assert.equal(history.entries.length, 1);
  assert.equal(history.entries[0].kind, "step");
  assert.equal(history.entries[0].reason, "🍂 Ready → P2");
  assert.equal(history.entries[0].keeps, 3);
  assert.equal(`${history.entries[0].date} ${history.entries[0].time}`, scheduleStamp[1]);
});

test("decay card uses the commit stamp after a 23:59 open", async () => {
  const { editor, plugin } = singleAtLimitFixture();
  await plugin.refreshTaskFreshness(editor, { dateText: DATE });
  const cardCtx = plugin.openedCards[0];
  const commitNow = new Date(2026, 9, 21, 0, 1);
  const ok = await plugin.applyFreshnessDecayCardChoice(cardCtx, "step", { now: commitNow });
  assert.equal(ok, true);
  const content = editor.state.lines.join("\n");
  assert.match(content, /\*2026-10-21 00:01 · [0-9]{4}-[0-9]{2}-[0-9]{2}\* — 🎲 P0 → P2 decay/);
  const history = helpers.readRottenLog(content, 2);
  assert.equal(`${history.entries[0].date} ${history.entries[0].time}`, "2026-10-21 00:01");
});

test("Keep carries the logged history and preview keeps in its context", async () => {
  clearNotices();
  const editor = makeEditor(["# Tasks", "", ROTTEN_AT_LIMIT].join("\n"), 2);
  const entry = rottenEntry({ line: 3, originalMarkdown: ROTTEN_AT_LIMIT });
  const plugin = makePlugin({
    filePath: "a.md",
    editor,
    freshness: freshnessCapable([entry], BASE_COUNTS),
    dateText: DATE,
  });
  await plugin.refreshTaskFreshness(editor, { dateText: DATE });
  const cardCtx = plugin.openedCards[0];
  assert.deepEqual(cardCtx.rottenHistory.entries, []);
  assert.equal(cardCtx.keepsAfter, 4);
  assert.doesNotMatch(editor.state.lines.join("\n"), /ROTTEN LOG/);
});

test("Keep with a stale child log during the stage refuses and rebuilds", async () => {
  const { editor, plugin } = await openCard();
  const cardCtx = plugin.openedCards[0];
  editor.state.lines.splice(
    3,
    0,
    "\t- 📅 **SCHEDULE LOG**",
    "\t\t- *2026-10-19* — 🎲 P0 → P2 decay · kept 3×",
  );
  const before = editor.state.lines.join("\n");
  const txBefore = editor.state.transactions.length;
  const openedBefore = plugin.openedCards.length;
  const ok = await plugin.applyFreshnessDecayCardChoice(cardCtx, "keep", {
    reason: "still needed",
  });
  assert.equal(ok, false);
  assert.equal(editor.state.lines.join("\n"), before);
  assert.equal(editor.state.transactions.length, txBefore);
  assert.match(notices[notices.length - 1], /Review queue changed/);
  assert.equal(plugin.openedCards.length, openedBefore + 1);
  assert.doesNotMatch(before, /ROTTEN LOG/);
});

test("Keep with advance commits once and advances exactly once", async () => {
  clearNotices();
  openedModals.length = 0;
  const editor = makeEditor(["# Tasks", "", ROTTEN_AT_LIMIT].join("\n"), 2);
  const entry = rottenEntry({ line: 3, originalMarkdown: ROTTEN_AT_LIMIT });
  const plugin = makePlugin({
    filePath: "a.md",
    editor,
    freshness: freshnessCapable([entry], BASE_COUNTS),
    dateText: DATE,
  });
  const opened = await plugin.refreshTaskFreshness(editor, {
    dateText: DATE,
    advance: true,
  });
  assert.equal(opened, true);
  const cardCtx = plugin.openedCards[0];
  assert.equal(cardCtx.advance, true);
  const ok = await plugin.applyFreshnessDecayCardChoice(cardCtx, "keep", {
    reason: "still needed",
  });
  assert.equal(ok, true);
  assert.match(editor.state.lines[2], /\[keeps:: 4\]/);
  assert.match(
    editor.state.lines.join("\n"),
    /still needed · kept 4×/,
  );
  assert.equal(plugin.jumpCalls, 1);
});

// --- 5a. an at-limit row an earlier answer moved in the same note ---

// The queue still holds the pre-write lines: the walk's previous answer moved
// a block from below this Next task to above it.
const MOVED_NEXT =
  "- [*] #task Allow only xlarge epics [fresh:: 2026-10-18] [keeps:: 2] ^only-xlarge-epics";
const MOVED_NEIGHBOUR =
  "- [*] #task Neighbour at its limit [fresh:: 2026-10-17] [keeps:: 2] ^neighbour";
const MOVED_LINE = 4;

async function openMovedNextCard() {
  clearNotices();
  openedModals.length = 0;
  const lines = [
    "# Tasks",
    "",
    "- [ ] #task Release the next version [fresh:: 2026-10-20] ^release-next-version",
    "\t- Moved above by its own decay step",
    MOVED_NEXT,
    "\t- 🥀 **ROTTEN LOG**",
    "\t\t- *2026-10-18 06:05* — second reason · kept 2× in Next",
    "\t\t- *2026-10-16 06:05* — first reason · kept 1× in Next",
    MOVED_NEIGHBOUR,
  ];
  const editor = makeEditor(lines.join("\n"), MOVED_LINE);
  const nextRow = (line, raw, blockId, rank) => rottenEntry({
    key: `a.md:${line}`, line, originalMarkdown: raw, blockId, rank,
    lane: "next", tier: "next", tierLabel: "NEXT", state: "next", keeps: 2, decide: true,
  });
  const queue = [
    nextRow(3, MOVED_NEXT, "only-xlarge-epics", 1),
    nextRow(7, MOVED_NEIGHBOUR, "neighbour", 2),
  ];
  const plugin = makePlugin({
    filePath: "a.md",
    editor,
    freshness: freshnessCapable(queue, BASE_COUNTS, { decay: { next: 2 } }),
  });
  let prompts = 0;
  plugin.requestFreshnessRefreshAnswers = async () => {
    prompts += 1;
    return { cancelled: false, failed: false, summary: "", keepReason: "" };
  };
  const ok = await plugin.refreshTaskFreshness(editor, { dateText: DATE, advance: true });
  assert.equal(ok, true);
  assert.equal(prompts, 0, "the card replaces the reason prompt");
  assert.deepEqual(editor.state.lines, lines, "opening the card writes nothing");
  assert.equal(editor.state.transactions.length, 0);
  assert.equal(plugin.jumpCalls, 0);
  assert.equal(plugin.openedCards.length, 1);
  const cardCtx = plugin.openedCards[0];
  assert.equal(cardCtx.line, MOVED_LINE);
  assert.equal(cardCtx.rung, "Next");
  assert.equal(cardCtx.limit, 2);
  assert.deepEqual(
    cardCtx.rottenHistory.entries.map((entry) => entry.reason),
    ["second reason", "first reason"],
  );
  // The Tasks cache catches up: every row reports its live line and text.
  const catchUp = () => {
    for (const entry of queue) {
      const at = editor.state.lines.findIndex((line) => line.endsWith(`^${entry.blockId}`));
      entry.line = at + 1;
      entry.originalMarkdown = editor.state.lines[at];
    }
  };
  return { editor, plugin, cardCtx, lines, catchUp };
}

test("a moved at-limit Next row opens its card and each choice lands once", async () => {
  for (const caughtUp of [false, true]) {
    for (const action of ["step", "stay"]) {
      const name = `${action} caughtUp=${caughtUp}`;
      const { editor, plugin, cardCtx, lines, catchUp } = await openMovedNextCard();
      if (caughtUp) catchUp();
      const ok = await plugin.applyFreshnessDecayCardChoice(cardCtx, action, {
        reason: "still the rule",
      });
      assert.equal(ok, true, `${name}: ${notices.join(" | ")}`);
      const after = editor.state.lines;
      const at = after.findIndex((line) => line.endsWith("^only-xlarge-epics"));
      assert.equal(
        after[at],
        `- [${action === "step" ? " " : "*"}] #task Allow only xlarge epics [fresh:: ${DATE}] ^only-xlarge-epics`,
        name,
      );
      const { entries } = helpers.readRottenLog(after.join("\n"), at);
      assert.equal(entries.length, 3, name);
      assert.equal(entries[0].kind, action === "step" ? "step" : "stayed", name);
      assert.equal(entries[0].keeps, 2, name);
      // Every other line survives byte for byte.
      const own = lines.indexOf(MOVED_NEXT);
      for (const line of lines.filter((_line, index) => index !== own)) {
        assert.equal(after.filter((text) => text === line).length, 1, `${name}: ${line}`);
      }
      assert.equal(after.length, lines.length + 1, name);
      assert.equal(plugin.jumpCalls, 1, name);
      assert.equal(plugin.openedCards.length, 1, name);
    }
  }
});

test("a moved row's card refuses a child-log edit and reopens under the stale queue", async () => {
  const { editor, plugin, cardCtx } = await openMovedNextCard();
  editor.state.lines[MOVED_LINE + 2] += " (edited)";
  const before = editor.state.lines.join("\n");
  assert.equal(await plugin.applyFreshnessDecayCardChoice(cardCtx, "step"), false);
  assert.equal(editor.state.lines.join("\n"), before);
  assert.equal(editor.state.transactions.length, 0);
  assert.equal(plugin.jumpCalls, 0);
  assert.equal(plugin.openedCards.length, 2);
  assert.equal(plugin.openedCards[1].rawLine, MOVED_NEXT);
  assert.equal(plugin.openedCards[1].line, MOVED_LINE);
});

test("a neighbour moved into the card's position is never answered or reopened", async () => {
  // `swap` leaves the card's task elsewhere in the note; `replace` removes it.
  for (const { shape, caughtUp } of [
    { shape: "swap", caughtUp: false },
    { shape: "swap", caughtUp: true },
    { shape: "replace", caughtUp: false },
  ]) {
    const name = `${shape} caughtUp=${caughtUp}`;
    const { editor, plugin, cardCtx, catchUp } = await openMovedNextCard();
    const { lines } = editor.state;
    const neighbour = lines.pop();
    const block = lines.splice(MOVED_LINE, 4, neighbour);
    if (shape === "swap") lines.push(...block);
    assert.equal(lines[MOVED_LINE], MOVED_NEIGHBOUR, name);
    if (caughtUp) catchUp();
    const before = lines.join("\n");
    for (const action of ["step", "stay"]) {
      assert.equal(await plugin.applyFreshnessDecayCardChoice(cardCtx, action), false, name);
    }
    assert.equal(editor.state.lines.join("\n"), before, name);
    assert.equal(plugin.openedCards.length, 1, name);
    assert.equal(plugin.jumpCalls, 0, name);
  }
});

// --- 6. Reword stamps, logs, places the cursor, and never advances ---

test("Reword stamps, clears, logs, and never advances", async () => {
  clearNotices();
  openedModals.length = 0;
  const editor = makeEditor(["# Tasks", "", ROTTEN_AT_LIMIT].join("\n"), 2);
  const entry = rottenEntry({ line: 3, originalMarkdown: ROTTEN_AT_LIMIT });
  const plugin = makePlugin({
    filePath: "a.md",
    editor,
    freshness: freshnessCapable([entry], BASE_COUNTS),
    dateText: DATE,
  });
  await plugin.refreshTaskFreshness(editor, {
    dateText: DATE,
    advance: true,
  });
  const cardCtx = plugin.openedCards[0];
  const ok = await plugin.applyFreshnessDecayCardChoice(cardCtx, "reword");
  assert.equal(ok, true);
  assert.doesNotMatch(editor.state.lines[2], /keeps::/);
  assert.match(editor.state.lines[2], /\[fresh:: 2026-10-20\]/);
  const after = editor.state.lines.join("\n");
  assert.match(after, /🎲 reword · kept 3× in Ready/);
  const placed = editor.state.cursorSet[editor.state.cursorSet.length - 1];
  const expectedCh = helpers.freshnessDecayRewordCursorCh(editor.state.lines[2]);
  assert.equal(placed.line, 2);
  assert.equal(placed.ch, expectedCh);
  assert.equal(plugin.jumpCalls, 0);
});

// --- 7. Drop goes through the cancel writer with the kept reason ---

test("Drop cancels with the dropped-after-keeps reason and keeps history", async () => {
  clearNotices();
  const editor = makeEditor(["# Tasks", "", ROTTEN_AT_LIMIT].join("\n"), 2);
  const entry = rottenEntry({ line: 3, originalMarkdown: ROTTEN_AT_LIMIT });
  const plugin = makePlugin({
    filePath: "a.md",
    editor,
    freshness: freshnessCapable([entry], BASE_COUNTS),
    dateText: DATE,
  });
  await plugin.refreshTaskFreshness(editor, { dateText: DATE });
  const cardCtx = plugin.openedCards[0];
  assert.match(cardCtx.plan.drop.reason, /dropped after 3 keeps/);
  const seen = [];
  plugin.applyTaskCancelFromPicker = async (picker, options) => {
    seen.push({
      picker: { ...picker, editor: undefined },
      reason: options.reason,
      rottenLogBody: options.rottenLogBody,
    });
    return true;
  };
  const ok = await plugin.applyFreshnessDecayCardChoice(cardCtx, "drop");
  assert.equal(ok, true);
  assert.equal(seen.length, 1);
  assert.match(seen[0].reason, /🍂 dropped after 3 keeps/);
  assert.match(seen[0].rottenLogBody, /Ready → dropped · after 3 keeps/);
});

test("Drop writes Cancel Log and Rotten Log with one shared stamp", async () => {
  clearNotices();
  const editor = makeEditor(["# Tasks", "", ROTTEN_AT_LIMIT].join("\n"), 2);
  const entry = rottenEntry({ line: 3, originalMarkdown: ROTTEN_AT_LIMIT });
  const plugin = makePlugin({
    filePath: "a.md",
    editor,
    freshness: freshnessCapable([entry], BASE_COUNTS),
    dateText: DATE,
  });
  await plugin.refreshTaskFreshness(editor, { dateText: DATE });
  plugin.finishTaskCancelNotice = async () => true;
  const commitNow = new Date(2026, 9, 20, 14, 32);
  const ok = await plugin.applyFreshnessDecayCardDrop(plugin.openedCards[0], {
    content: editor.getValue(),
    lineText: ROTTEN_AT_LIMIT,
  }, commitNow);
  assert.equal(ok, true);
  assert.equal(editor.state.transactions.length, 1, JSON.stringify({ lines: editor.state.lines, notices }));
  const content = editor.state.lines.join("\n");
  assert.match(content, /\[-\].*\[cancelled:: 2026-10-20\]/);
  assert.match(content, /CANCEL LOG/);
  assert.match(content, /\*2026-10-20 14:32\* — 🍂 dropped after 3 keeps/);
  const history = helpers.readRottenLog(content, 2);
  assert.equal(history.entries.length, 1);
  assert.equal(history.entries[0].kind, "drop");
  assert.match(history.entries[0].reason, /🍂 Ready → dropped/);
  assert.equal(history.entries[0].keeps, 3);
  assert.equal(history.entries[0].date, "2026-10-20");
  assert.equal(history.entries[0].time, "14:32");
});

// --- 8. Less often at 90+ opens the picker; dismiss writes nothing ---

test("Less often at 90+ opens the picker and dismiss writes nothing", async () => {
  clearNotices();
  const line90 = "- [ ] #task Long lease [fresh:: 2026-09-01] [refresh:: 90] [keeps:: 3]";
  const editor = makeEditor(["# Tasks", "", line90].join("\n"), 2);
  const entry = rottenEntry({
    line: 3,
    originalMarkdown: line90,
    keeps: 3,
    decide: true,
    interval: 90,
  });
  const plugin = makePlugin({
    filePath: "a.md",
    editor,
    freshness: freshnessCapable([entry], BASE_COUNTS),
    dateText: DATE,
  });
  await plugin.refreshTaskFreshness(editor, { dateText: DATE });
  const cardCtx = plugin.openedCards[0];
  assert.equal(cardCtx.plan.lessOften.mode, "picker");
  let pickerOpened = 0;
  plugin.openFreshnessDecayLessOftenPicker = () => {
    pickerOpened += 1;
    return true;
  };
  const before = editor.state.lines.join("\n");
  const ok = await plugin.applyFreshnessDecayCardChoice(cardCtx, "lessOften");
  assert.equal(ok, true);
  assert.equal(pickerOpened, 1);
  assert.equal(editor.state.lines.join("\n"), before);
  assert.equal(plugin.jumpCalls, 0);
});

// --- 9. counted session skips at-limit, counts below-limit ---

test("counted session skips at-limit and counts below-limit", async () => {
  clearNotices();
  const atLimit = ROTTEN_AT_LIMIT;
  const below = "- [ ] #task Walk dog [fresh:: 2026-09-29] [keeps:: 1]";
  const content = [atLimit, below].join("\n");
  const editor = makeEditor(content, 0);
  const plugin = makePlugin({
    filePath: "a.md",
    editor,
    freshness: freshnessCapable(
      [
        rottenEntry({ key: "a.md:1", line: 1, originalMarkdown: atLimit, keeps: 3, decide: true }),
        rottenEntry({ key: "a.md:2", line: 2, originalMarkdown: below, keeps: 1, decide: false, rank: 2, tierRank: 2, tierTotal: 2 }),
      ],
      BASE_COUNTS,
    ),
    dateText: DATE,
  });
  let promptCalls = 0;
  plugin.requestFreshnessRefreshAnswers = async (options) => {
    promptCalls += 1;
    assert.equal(options.keepTargets.length, 1);
    return { cancelled: false, failed: false, summary: "", keepReason: "still relevant" };
  };
  const ok = await plugin.refreshTaskFreshness(editor, {
    dateText: DATE,
    countExplicit: true,
    additionalTaskCount: 1,
  });
  assert.equal(ok, true);
  assert.equal(promptCalls, 1);
  assert.equal(editor.state.lines[0], atLimit);
  assert.match(editor.state.lines[1], /\[keeps:: 2\]/);
  assert.equal(helpers.readRottenLog(editor.state.lines.join("\n"), 1).entries.length, 1);
  assert.match(notices[notices.length - 1], /1 needs a decision/);
});

test("counted session skips at-limit on an early date", async () => {
  clearNotices();
  const atLimit = ROTTEN_AT_LIMIT;
  const below = "- [ ] #task Walk dog [fresh:: 2026-09-29] [keeps:: 1]";
  const content = [atLimit, below].join("\n");
  const editor = makeEditor(content, 0);
  const plugin = makePlugin({
    filePath: "a.md",
    editor,
    freshness: freshnessCapable(
      [
        rottenEntry({ key: "a.md:1", line: 1, originalMarkdown: atLimit, keeps: 3, decide: true }),
        rottenEntry({ key: "a.md:2", line: 2, originalMarkdown: below, keeps: 1, decide: false, rank: 2, tierRank: 2, tierTotal: 2 }),
      ],
      BASE_COUNTS,
    ),
    dateText: BEFORE,
  });
  let promptCalls = 0;
  plugin.requestFreshnessRefreshAnswers = async (options) => {
    promptCalls += 1;
    assert.equal(options.keepTargets.length, 1);
    return { cancelled: false, failed: false, summary: "", keepReason: "still relevant" };
  };
  const ok = await plugin.refreshTaskFreshness(editor, {
    dateText: BEFORE,
    countExplicit: true,
    additionalTaskCount: 1,
  });
  assert.equal(ok, true);
  assert.equal(promptCalls, 1);
  assert.equal(editor.state.lines[0], atLimit);
  assert.match(editor.state.lines[1], /\[keeps:: 2\]/);
  assert.match(editor.state.lines[1], /\[fresh:: 2026-10-18\]/);
  assert.equal(helpers.readRottenLog(editor.state.lines.join("\n"), 1).entries.length, 1);
  assert.match(notices[notices.length - 1], /1 needs a decision/);
});

test("counted session with every target skipped writes nothing", async () => {
  clearNotices();
  const content = [ROTTEN_AT_LIMIT, ROTTEN_AT_LIMIT].join("\n");
  const editor = makeEditor(content, 0);
  const plugin = makePlugin({
    filePath: "a.md",
    editor,
    freshness: freshnessCapable(
      [
        rottenEntry({ key: "a.md:1", line: 1, originalMarkdown: ROTTEN_AT_LIMIT, decide: true }),
        rottenEntry({ key: "a.md:2", line: 2, originalMarkdown: ROTTEN_AT_LIMIT, decide: true, rank: 2 }),
      ],
      BASE_COUNTS,
    ),
    dateText: DATE,
  });
  const ok = await plugin.refreshTaskFreshness(editor, {
    dateText: DATE,
    countExplicit: true,
    additionalTaskCount: 1,
  });
  assert.equal(ok, true);
  assert.equal(editor.state.lines.join("\n"), content);
  assert.match(notices[notices.length - 1], /need a decision/);
});

// --- 11. real config loader (no plugin.config injection) ---

function bryanDecayYaml() {
  return decayYaml({
    levels: [
      { label: "P1", value: "high", min_days: 3, max_days: 8 },
      { label: "P2", value: "medium", min_days: 9, max_days: 31 },
      { label: "P3", value: "low", min_days: 32, max_days: 100 },
      { label: "P4", value: "lowest", min_days: 101, max_days: 365 },
    ],
  });
}

test("real config loader offers P1 for Bryan's ladder without plugin.config", async () => {
  clearNotices();
  openedModals.length = 0;
  const content = ["# Tasks", "", ROTTEN_AT_LIMIT].join("\n");
  const editor = makeEditor(content, 2);
  const entry = rottenEntry({ line: 3, originalMarkdown: ROTTEN_AT_LIMIT });
  const plugin = makePlugin({
    filePath: "a.md",
    editor,
    freshness: freshnessCapable([entry], BASE_COUNTS, {
      extra: {
        config: () => ({
          interval: 3,
          invalid: false,
          decay: { enabled: true, keeps: 3, enter: null },
        }),
      },
    }),
    dateText: DATE,
  });
  plugin.freshnessDecayConfigLoadOptions = decayLoadOptions({ yaml: bryanDecayYaml() });
  assert.equal(plugin.config, undefined);
  const ok = await plugin.refreshTaskFreshness(editor, { dateText: DATE });
  assert.equal(ok, true);
  const cardCtx = plugin.openedCards[0];
  assert.ok(cardCtx.plan.notNow.available);
  assert.equal(cardCtx.plan.notNow.levelLabel, "P1");
  const step = cardCtx.rows.find((row) => row.action === "step");
  assert.equal(step.recommended, true);
  assert.match(step.detail, /Ready → P1/);
});

test("missing config file disables Step and recommends Stay", async () => {
  const { plugin } = singleAtLimitFixture();
  plugin.freshnessDecayConfigLoadOptions = decayLoadOptions({ missing: true });
  const ok = await plugin.refreshTaskFreshness(plugin.app.workspace.getActiveViewOfType().editor, {
    dateText: DATE,
  });
  assert.equal(ok, true);
  const cardCtx = plugin.openedCards[0];
  assert.equal(cardCtx.plan.notNow.available, false);
  assert.equal(cardCtx.plan.notNow.unavailableReason, "config file missing");
  const step = cardCtx.rows.find((row) => row.action === "step");
  const stay = cardCtx.rows.find((row) => row.action === "stay");
  assert.equal(step.available, false);
  assert.equal(stay.recommended, true);
});

test("unreadable config file uses distinct copy", async () => {
  const { plugin } = singleAtLimitFixture();
  plugin.freshnessDecayConfigLoadOptions = decayLoadOptions({ unreadable: true });
  await plugin.refreshTaskFreshness(plugin.app.workspace.getActiveViewOfType().editor, {
    dateText: DATE,
  });
  const cardCtx = plugin.openedCards[0];
  assert.equal(cardCtx.plan.notNow.unavailableReason, "config unreadable");
});

test("malformed config uses distinct copy", async () => {
  const { plugin } = singleAtLimitFixture();
  plugin.freshnessDecayConfigLoadOptions = decayLoadOptions({
    yaml: "not-json",
    parseYaml: () => {
      throw new Error("malformed yaml");
    },
  });
  await plugin.refreshTaskFreshness(plugin.app.workspace.getActiveViewOfType().editor, {
    dateText: DATE,
  });
  const cardCtx = plugin.openedCards[0];
  assert.equal(cardCtx.plan.notNow.unavailableReason, "config invalid");
});

test("config without a priority property uses distinct copy", async () => {
  const { plugin } = singleAtLimitFixture();
  plugin.freshnessDecayConfigLoadOptions = decayLoadOptions({
    yaml: JSON.stringify({
      properties: [{ name: "scheduled", values: "date" }],
    }),
  });
  await plugin.refreshTaskFreshness(plugin.app.workspace.getActiveViewOfType().editor, {
    dateText: DATE,
  });
  const cardCtx = plugin.openedCards[0];
  assert.equal(
    cardCtx.plan.notNow.unavailableReason,
    "no `priority` property in bob/config.yml",
  );
});

// --- T11 host safety: `((` naming a sibling while the Stay reason is open ---
// (phase bob-cli-oz.4). The decay card's Stay stage is a prose prompt (S5);
// its `((` can name an ID-less sibling through the real block-id-prompt
// `api.taskLinks` session while the card's own pending write waits.
const { createSiblingNamer } = require("./prompt-sibling-naming-helpers.cjs");

test("T11 decay Stay: naming a sibling during the Stay reason never makes the card stale", async () => {
  clearNotices();
  const editor = makeEditor(
    ["# Tasks", "", ROTTEN_AT_LIMIT, "- [ ] #task Sibling idea"].join("\n"),
    2,
  );
  const entry = rottenEntry({ line: 3, originalMarkdown: ROTTEN_AT_LIMIT });
  const plugin = makePlugin({
    filePath: "a.md",
    editor,
    freshness: freshnessCapable([entry], BASE_COUNTS),
    dateText: DATE,
  });
  await plugin.refreshTaskFreshness(editor, { dateText: DATE });
  const cardCtx = plugin.openedCards[0];
  assert.ok(cardCtx, "the decay card opened");
  const namer = createSiblingNamer({
    editors: [{ path: "a.md", editor }],
    sourcePath: "a.md",
    subjects: helpers.rottenKeepSubjects({
      raw: cardCtx.rawLine,
      entry: cardCtx.entry,
      line: cardCtx.line,
      sourcePath: cardCtx.filePath,
    }),
  });
  assert.deepEqual(
    helpers.rottenKeepSubjects({ raw: cardCtx.rawLine, entry: cardCtx.entry, line: cardCtx.line, sourcePath: "a.md" }),
    [{ path: "a.md", line: 2 }],
    "the Stay reason's `((` shows the decaying task disabled",
  );
  await namer.assertSubjectGuarded("Buy milk");
  await namer.nameSibling("Sibling idea", "sibling-idea");
  const ok = await plugin.applyFreshnessDecayCardChoice(cardCtx, "stay", { reason: "still useful" });
  assert.equal(ok, true, notices.join(" | "));
  assert.match(editor.state.lines[2], /\[fresh:: 2026-10-20\]/, "Stay stamped the decaying task's own line");
  assert.doesNotMatch(editor.state.lines[2], /keeps::/);
  assert.ok(
    editor.state.lines.includes("- [ ] #task Sibling idea ^sibling-idea"),
    "the named sibling kept its ID",
  );
  const history = helpers.readRottenLog(editor.state.lines.join("\n"), 2);
  assert.equal(history.entries[0].reason, "still useful");
  namer.close();
});

test("the decay card's keep options carry the decaying task's line for its prose subjects", async () => {
  clearNotices();
  openedModals.length = 0;
  const { editor, plugin } = singleAtLimitFixture();
  await plugin.refreshTaskFreshness(editor, { dateText: DATE });
  const cardCtx = plugin.openedCards[0];
  assert.equal(cardCtx.line, 2);
  const card = plugin.activeFreshnessDecayCard;
  assert.ok(card);
  assert.equal(card.rottenKeep.line, 2, "the Stay stage's options carry the card's task line");
  assert.deepEqual(helpers.rottenKeepSubjects(card.rottenKeep), [{ path: "a.md", line: 2 }]);
});
