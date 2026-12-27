// Live Preview task-link agent marks (dev-1d.1.2 phase `live`).
// Covers TA placement, TR13 same-frame close, TI click/keyboard/fallback,
// and TL liveness through the CM6 decoration builder with fake views.
const assert = require("node:assert/strict");
const Module = require("node:module");
const test = require("node:test");

class StubWidgetType {}
class StubRangeSetBuilder {
  constructor() { this.adds = []; }
  add(from, to, value) { this.adds.push({ from, to, value }); }
  finish() { return { adds: this.adds.slice() }; }
}
class StubPlugin { constructor(app) { this.app = app; } }
const StubDecoration = {
  none: { _none: true },
  widget: (spec) => ({ ...spec }),
};
const StubEffect = {
  define() {
    const type = {};
    type.of = (value) => {
      const effect = { value, _type: type };
      effect.is = (other) => other === type;
      return effect;
    };
    return type;
  },
};
const editorInfoField = { _f: "info" };
const editorLivePreviewField = { _f: "live" };
const PlatformStub = { isDesktopApp: true, isMacOS: false };

function installStubs() {
  const originalLoad = Module._load;
  Module._load = function (request, ...rest) {
    if (request === "obsidian") {
      return {
        MarkdownView: class {}, Notice: class {}, Platform: PlatformStub,
        Plugin: StubPlugin, normalizeValue: (v) => v, parseYaml: () => ({}),
        editorInfoField, editorLivePreviewField,
      };
    }
    if (request === "@codemirror/state") {
      return { Prec: { highest: (v) => v }, StateEffect: StubEffect, RangeSetBuilder: StubRangeSetBuilder };
    }
    if (request === "@codemirror/view") {
      return {
        EditorView: {}, ViewPlugin: { fromClass: (cls, o) => ({ cls, o }) },
        Decoration: StubDecoration, WidgetType: StubWidgetType,
      };
    }
    if (request === "@codemirror/language") return { syntaxTree: () => null };
    return originalLoad.call(this, request, ...rest);
  };
  return originalLoad;
}

const MAIN_PATH = require.resolve("../plugins/bob-ledger-tools/main.js");
function loadPlugin() {
  const restore = installStubs();
  try {
    delete require.cache[MAIN_PATH];
    return require(MAIN_PATH);
  } finally {
    Module._load = restore;
  }
}
const LedgerToolsPlugin = loadPlugin();
const h = LedgerToolsPlugin.helpers;

const NOW = new Date("2026-12-21T18:00:00Z");
const AGENT_FRONT = {
  agent: "bob-cli-k3", run: "run-7", state: "running",
  evidence: 0, state_since: "2026-12-21T17:48:00Z", origin: "bind",
};
const BOB = "bob.md";
const SOURCE = "notes/area.md";
const DAILY = "2026/20261221.md";

function taskRow(path, blockId, symbol, desc) {
  return {
    path, blockLink: ` ^${blockId}`,
    status: { symbol, type: symbol === "x" ? "DONE" : symbol === "-" ? "CANCELLED" : symbol === "/" ? "IN_PROGRESS" : "TODO" },
    description: desc, originalMarkdown: `- [${symbol}] #task ${desc} ^${blockId}`,
  };
}

function cacheFromText(text) {
  const blocks = {}; const listItems = []; const tags = [];
  text.split("\n").forEach((line, index) => {
    const item = line.match(/^\s*[-*+]\s+\[(.)\]/);
    if (/^\s*[-*+]\s/.test(line)) listItems.push({ position: { start: { line: index } }, ...(item ? { task: item[1] } : {}) });
    const id = line.match(/\s\^([A-Za-z0-9-]+)\s*$/);
    if (id) blocks[id[1]] = { id: id[1], position: { start: { line: index } } };
    if (/(^|\s)#task(?![\w/-])/.test(line.replace(/`[^`]*`/g, ""))) tags.push({ tag: "#task", position: { start: { line: index } } });
  });
  return { blocks, listItems, tags };
}

function makeEnv({ notes = {}, tasks = [], agentFront = AGENT_FRONT } = {}) {
  const handlers = { meta: {}, vault: {} };
  const opens = [];
  const app = {
    vault: { on: (n, fn) => { (handlers.vault[n] = handlers.vault[n] || []).push(fn); return {}; } },
    workspace: {
      on: () => ({}), getLeavesOfType: () => [],
      openLinkText: (...args) => { opens.push(args); return Promise.resolve(); },
    },
    metadataCache: {
      on: (n, fn) => { (handlers.meta[n] = handlers.meta[n] || []).push(fn); return {}; },
      getFirstLinkpathDest: (linkpath, sourcePath) => {
        const want = String(linkpath || "").replace(/\.md$/i, "");
        if (want === "") return { path: sourcePath, extension: "md" };
        if (want === "bob" || want === BOB.replace(/\.md$/, "")) return { path: BOB, extension: "md" };
        if (want === "agents/2026/bob-cli-k3") return { path: "agents/2026/bob-cli-k3.md", extension: "md" };
        return null;
      },
      getCache: (p) => (notes[p] === undefined ? null : cacheFromText(notes[p])),
      getFileCache: (file) => {
        const p = typeof file === "string" ? file : (file && file.path);
        if (p === "agents/2026/bob-cli-k3.md") return { frontmatter: { ...agentFront } };
        if (notes[p] !== undefined) return { frontmatter: {} };
        return null;
      },
    },
    plugins: { plugins: { "obsidian-tasks-plugin": { getTasks: () => tasks } } },
  };
  const plugin = Object.create(LedgerToolsPlugin.prototype);
  plugin.app = app;
  plugin.taskLinkMarksClock = () => NOW.getTime();
  plugin.minuteTickerClockNow = () => NOW;
  plugin.agentChipsNow = () => NOW;
  plugin.applyMarkGateClass = () => {};
  plugin.registerMarkGatePopoutSync = () => {};
  plugin.addCommand = function (c) { (this.commands = this.commands || []).push(c); };
  plugin.registerEditorExtension = function (e) { (this.editorExtensions = this.editorExtensions || []).push(e); };
  plugin.registerEvent = function (r) { return r; };
  plugin.register = function () {};
  plugin.registerDomEvent = function (target, type, handler) {
    (this.domEvents = this.domEvents || []).push({ target, type, handler });
  };
  plugin.burstRefreshScheduleLane = () => null;
  plugin.burstRefreshRunLane = (name, fn) => fn();
  plugin.subscribeMinuteTick = function (name, cb, options) {
    this.minuteTick = { name, cb, options };
  };
  plugin.unsubscribeMinuteTick = function () {};
  const index = new Map(tasks.map((t) => [`${t.path}\u0000${t.blockLink.trim().slice(1)}`, t]));
  plugin.dependencyTasksIndex = () => index;
  plugin.dependencyTasksDuplicateKeys = () => new Set();
  plugin.freshnessEnsureMemo = () => ({ tasks });
  plugin.setupTaskLinkAgentMarks();
  plugin.agentChipsEnabled = true;
  return { app, plugin, handlers, opens };
}

function makeView(text, filePath, { live = true } = {}) {
  const lines = String(text).split("\n");
  const starts = []; let offset = 0;
  for (const line of lines) { starts.push(offset); offset += line.length + 1; }
  return {
    state: {
      doc: {
        toString: () => text, length: text.length,
        lineAt: (pos) => {
          let idx = 0;
          for (let i = 0; i < starts.length; i += 1) if (starts[i] <= pos) idx = i;
          return { text: lines[idx], from: starts[idx], number: idx + 1 };
        },
      },
      field(f) {
        if (f === editorLivePreviewField) return live;
        if (f === editorInfoField) return { file: filePath ? { path: filePath } : null };
        throw new Error("unknown field");
      },
    },
    visibleRanges: [{ from: 0, to: text.length }],
    dispatched: [],
    dispatch(spec) { this.dispatched.push(spec); },
    posAtDOM: () => 0,
    focus() {},
  };
}

function marksOf(env, view, reason = "init") {
  const set = env.plugin.buildTaskLinkAgentMarkDecorations(view, reason);
  const adds = (set && set.adds) || [];
  return adds.map((add) => ({ from: add.from, to: add.to, side: add.value.side, widget: add.value.widget }));
}

const BOB_TASK = "- [ ] #task Fix the parser [[agents/2026/bob-cli-k3|🤖 bob-cli-k3]] ^fix";
function baseEnv(extra = {}) {
  const tasks = [taskRow(BOB, "fix", " ", "Fix the parser")];
  tasks[0].originalMarkdown = BOB_TASK;
  return makeEnv({ notes: { [BOB]: BOB_TASK, [SOURCE]: "", [DAILY]: "" }, tasks, ...extra });
}

test("TA1-TA6 and TA13: span ends use UTF-16 offsets", () => {
  const cases = [
    ["See [[bob#^fix]] now", [16]],
    ["[[bob#^fix|the fix]]", [20]],
    ["~~[[bob#^fix]]~~", [16]],
    ["[the fix](bob.md#^fix)", [22]],
    ["[[bob#^fix]] and [[bob#^fix]]", [12, 29]],
  ];
  for (const [line, expected] of cases) {
    const env = baseEnv();
    const marks = marksOf(env, makeView(line, SOURCE));
    assert.deepEqual(marks.map((m) => m.from), expected, line);
    assert.ok(marks.every((m) => m.side === -1), line);
  }
});

test("TA6 ledger row: mark before trailing ` #`", () => {
  const env = baseEnv();
  const lines = ["## Pomodoros", "- [ ] ()", "\t- 🍅 [[bob#^fix]] #"];
  const text = lines.join("\n");
  const marks = marksOf(env, makeView(text, DAILY));
  assert.equal(marks.length, 1);
  const start = lines[0].length + 1 + lines[1].length + 1;
  assert.equal(marks[0].from, start + "\t- 🍅 [[bob#^fix]]".length);
});

// The LINKS and LINKED FROM rows that do get one belong to their own chips:
// `test-ledger-tools-agent-wait-rows.cjs`.
test("TA8-TA10: embeds, code, comments, managed rows get no mark", () => {
  const env = baseEnv();
  for (const line of [
    "![[bob#^fix]]", "`[[bob#^fix]]`", "%%[[bob#^fix]]%%", "⛓️ **DEPENDS ON:** [[bob#^fix]]", "🪢 **LINKS:** starts after [[bob#^fix]]",
  ]) {
    assert.equal(marksOf(env, makeView(line, SOURCE)).length, 0, line);
  }
});

test("TA11 ring toggle off keeps the mark; TA12 agent-chips off clears it", () => {
  const env = baseEnv();
  env.plugin.taskLinkMarksEnabled = false;
  assert.equal(marksOf(env, makeView("See [[bob#^fix]] now", SOURCE)).length, 1);
  env.plugin.agentChipsEnabled = false;
  assert.equal(marksOf(env, makeView("See [[bob#^fix]] now", SOURCE)).length, 0);
  env.plugin.agentChipsEnabled = true;
});

test("TA13 adjacent links: robot precedes the next ring", () => {
  const env = baseEnv();
  const marks = marksOf(env, makeView("[[bob#^fix]][[bob#^fix]]", SOURCE));
  assert.deepEqual(marks.map((m) => m.from), [12, 24]);
  assert.ok(marks.every((m) => m.side === -1));
});

test("TR13 same-note close hides the mark on the same frame", () => {
  const tasks = [taskRow(SOURCE, "fix", " ", "Fix")];
  tasks[0].originalMarkdown = "- [ ] #task Fix [[agents/2026/bob-cli-k3|🤖 bob-cli-k3]] ^fix";
  const env = makeEnv({ notes: { [SOURCE]: "- [x] #task Fix [[agents/2026/bob-cli-k3|🤖 bob-cli-k3]] ^fix" }, tasks });
  const open = marksOf(env, makeView("- [ ] #task Fix [[agents/2026/bob-cli-k3|🤖 bob-cli-k3]] ^fix\n[[#^fix]]", SOURCE));
  assert.equal(open.length, 1);
  const closed = marksOf(env, makeView("- [x] #task Fix [[agents/2026/bob-cli-k3|🤖 bob-cli-k3]] ^fix\n[[#^fix]]", SOURCE));
  assert.equal(closed.length, 0);
});

test("TI1 plain click opens the Agent Card; TI2 Mod+click opens the note", () => {
  const env = baseEnv();
  let card = null;
  env.plugin.openAgentCard = (req) => { card = req; return { card: true }; };
  const text = "See [[bob#^fix]] now";
  const view = makeView(text, SOURCE);
  view.posAtDOM = () => 16;
  const opened = env.plugin.openTaskLinkAgentMarkFromEditor(view, {}, { type: "click", button: 0 });
  assert.deepEqual(card, { pathPart: "agents/2026/bob-cli-k3", stem: "bob-cli-k3", sourcePath: BOB, lineText: BOB_TASK });
  assert.ok(opened);
  card = null;
  const mod = env.plugin.openTaskLinkAgentMarkFromEditor(view, {}, { type: "click", button: 0, ctrlKey: true });
  assert.equal(card, null);
  assert.deepEqual(env.opens, [["agents/2026/bob-cli-k3", BOB, "tab"]]);
  assert.ok(mod);
});

test("TI4 Open agent card falls back to the ledger row mark", () => {
  const env = baseEnv();
  let card = null;
  env.plugin.openAgentCard = (req) => { card = req; return true; };
  const lines = ["## Pomodoros", "- [ ] ()", "\t- 🍅 [[bob#^fix]] #"];
  const editor = {
    getCursor: () => ({ line: 2, ch: 5 }),
    getLine: (n) => lines[n],
    getValue: () => lines.join("\n"),
  };
  const view = { file: { path: DAILY } };
  assert.equal(env.plugin.agentCardCommand(true, editor, view), true);
  env.plugin.agentCardCommand(false, editor, view);
  assert.equal(card && card.stem, "bob-cli-k3");
  assert.equal(card && card.sourcePath, BOB);
});

test("TI5 lines holding their own agent link keep today's behavior", () => {
  const env = baseEnv();
  let card = null;
  env.plugin.openAgentCard = (req) => { card = req; return true; };
  const editor = { getCursor: () => ({ line: 0, ch: 5 }), getLine: () => "- [ ] #task Mine [[agents/2026/other|🤖 other]] ^mine" };
  env.plugin.agentCardCommand(false, editor, { file: { path: SOURCE } });
  assert.equal(card && card.stem, "other");
});

test("TL1 repaint: running to needs_you flips the pip on rebuild", () => {
  const running = baseEnv();
  const before = marksOf(running, makeView("See [[bob#^fix]] now", SOURCE));
  assert.equal(before.length, 1);
  assert.equal(before[0].widget.model.pip, "dot");
  const needy = baseEnv({ agentFront: { ...AGENT_FRONT, state: "needs_you" } });
  const after = marksOf(needy, makeView("See [[bob#^fix]] now", SOURCE));
  assert.equal(after.length, 1);
  assert.equal(after[0].widget.model.pip, "ask");
  assert.notEqual(before[0].widget.key, after[0].widget.key);
});

test("TA7 ordering: the mark sorts before trailing widgets", () => {
  assert.equal(h.TASK_LINK_AGENT_MARK_SIDE, -1);
});

test("TL liveness: close hides, missing index waits, tick eligibility", () => {
  const env = baseEnv();
  assert.equal(env.plugin.taskLinkAgentMarksTickEligible(), false);
  env.plugin.taskLinkAgentMarksLiveAt = Date.now();
  assert.equal(env.plugin.taskLinkAgentMarksTickEligible(), true);
  env.plugin.agentChipsEnabled = false;
  assert.equal(env.plugin.taskLinkAgentMarksTickEligible(), false);
  env.plugin.agentChipsEnabled = true;
  const closedTasks = [taskRow(BOB, "fix", "x", "Fix the parser")];
  closedTasks[0].originalMarkdown = BOB_TASK;
  const closedEnv = makeEnv({ notes: { [BOB]: BOB_TASK.replace("- [ ]", "- [x]"), [SOURCE]: "" }, tasks: closedTasks });
  assert.equal(marksOf(closedEnv, makeView("See [[bob#^fix]]", SOURCE)).length, 0);
});

test("TI3 Enter and Space open the card; extra modifiers do not", () => {
  const env = baseEnv();
  const cards = [];
  env.plugin.openAgentCard = (req) => { cards.push(req); return req; };
  const view = makeView("See [[bob#^fix]] now", SOURCE);
  view.posAtDOM = () => 16;
  assert.ok(env.plugin.openTaskLinkAgentMarkFromEditor(view, {}, { type: "keydown", key: "Enter" }));
  assert.ok(env.plugin.openTaskLinkAgentMarkFromEditor(view, {}, { type: "keydown", key: " " }));
  assert.equal(cards.length, 2);
  assert.equal(env.plugin.openTaskLinkAgentMarkFromEditor(view, {}, {
    type: "click", button: 0, ctrlKey: true, shiftKey: true,
  }), null);
  assert.equal(cards.length, 2);
  env.plugin.agentChipsEnabled = false;
  assert.equal(env.plugin.openTaskLinkAgentMarkFromEditor(view, {}, { type: "click", button: 0 }), null);
});

test("editor activation requires the exact current span", () => {
  const env = baseEnv();
  let card = null;
  env.plugin.openAgentCard = (req) => { card = req; return req; };
  const view = makeView("See [[bob#^fix]] now", SOURCE);
  view.posAtDOM = () => 4;
  assert.equal(env.plugin.openTaskLinkAgentMarkFromEditor(view, {}, { type: "click", button: 0 }), null);
  assert.equal(card, null);
});

test("fallback checking is false on DEPENDS ON and unsaved close", () => {
  const env = baseEnv();
  const depends = {
    getCursor: () => ({ line: 0, ch: 20 }),
    getLine: () => "⛓️ **DEPENDS ON:** [[bob#^fix]]",
    getValue: () => "⛓️ **DEPENDS ON:** [[bob#^fix]]",
  };
  assert.equal(env.plugin.agentCardCommand(true, depends, { file: { path: SOURCE } }), false);
  const closed = "- [x] #task Fix the parser [[agents/2026/bob-cli-k3|🤖 bob-cli-k3]] ^fix\nSee [[#^fix]] now";
  const unsaved = {
    getCursor: () => ({ line: 1, ch: 8 }),
    getLine: (n) => closed.split("\n")[n],
    getValue: () => closed,
  };
  assert.equal(env.plugin.agentCardCommand(true, unsaved, { file: { path: SOURCE } }), false);
});

test("TL8 rebind opens only the current run", () => {
  const env = baseEnv({ agentFront: { ...AGENT_FRONT, agent: "bob-cli-k3", run: "run-9" } });
  let card = null;
  env.plugin.openAgentCard = (req) => { card = req; return req; };
  const view = makeView("See [[bob#^fix]] now", SOURCE);
  view.posAtDOM = () => 16;
  env.plugin.openTaskLinkAgentMarkFromEditor(view, {}, { type: "click", button: 0 });
  assert.equal(card && card.stem, "bob-cli-k3");
  assert.equal(card && card.pathPart, "agents/2026/bob-cli-k3");
});

test("connected paints renew liveness; detached editors do not (TL5)", () => {
  const env = baseEnv();
  const view = makeView("See [[bob#^fix]] now", SOURCE);
  assert.equal(env.plugin.taskLinkAgentMarksViewConnected(view), true);
  assert.equal(env.plugin.taskLinkAgentMarksViewConnected({ dom: { isConnected: false } }), false);
  marksOf(env, view);
  const stamped = env.plugin.taskLinkAgentMarksLiveAt;
  assert.ok(stamped > 0);
  env.plugin.taskLinkAgentMarksLiveAt = 1;
  view.dom = { isConnected: false };
  marksOf(env, view);
  assert.equal(env.plugin.taskLinkAgentMarksLiveAt, 1);
});

test("TL4: the first minute tick past 25 minutes switches dot to dashed", () => {
  let clock = new Date("2026-12-21T18:00:00Z");
  const env = baseEnv({
    agentFront: {
      ...AGENT_FRONT, origin: "dispatch", observed_at: "2026-12-21T17:35:30Z",
    },
  });
  env.plugin.agentChipsNow = () => clock;
  const view = makeView("See [[bob#^fix]] now", SOURCE);
  assert.equal(marksOf(env, view)[0].widget.model.pip, "dot");
  clock = new Date("2026-12-21T18:01:00Z");
  assert.equal(env.plugin.minuteTick.options.eligible(), true);
  assert.equal(marksOf(env, view)[0].widget.model.pip, "dashed");
});

test("TL7: restore after 26 minutes repaints dashed without tick eligibility", () => {
  let clock = new Date("2026-12-21T18:00:00Z");
  const env = baseEnv({
    agentFront: {
      ...AGENT_FRONT, origin: "dispatch", observed_at: "2026-12-21T17:59:00Z",
    },
  });
  env.plugin.agentChipsNow = () => clock;
  const view = makeView("See [[bob#^fix]] now", SOURCE);
  assert.equal(marksOf(env, view)[0].widget.model.pip, "dot");
  clock = new Date("2026-12-21T18:26:00Z");
  assert.equal(env.plugin.minuteTick.options.eligible(), false);
  const refreshes = [];
  const original = env.plugin.scheduleTaskLinkAgentMarksRefresh.bind(env.plugin);
  env.plugin.scheduleTaskLinkAgentMarksRefresh = function (options) {
    refreshes.push(options || {});
    return original(options);
  };
  env.plugin.scheduleTaskLinkAgentMarksRestore();
  assert.ok(refreshes.length >= 1);
  assert.equal(marksOf(env, view)[0].widget.model.pip, "dashed");
  env.plugin.domEvents = [];
  const previousDocument = globalThis.document;
  const previousWindow = globalThis.window;
  globalThis.document = { hidden: false, visibilityState: "visible" };
  globalThis.window = {};
  try {
    env.plugin.setupTaskLinkAgentMarkRestore();
  } finally {
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
  const types = (env.plugin.domEvents || []).map((entry) => entry.type);
  assert.ok(types.includes("visibilitychange"));
  assert.ok(types.includes("focus"));
  assert.equal(types.includes("layout-change"), false);
});
