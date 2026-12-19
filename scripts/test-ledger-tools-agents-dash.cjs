// Agents dash: pure model, grouping, ordering, zero state, and off-switch.
const assert = require("node:assert/strict");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");

class StubWidgetType {}
class StubRangeSetBuilder {
  constructor() { this.adds = []; }
  add(from, to, value) { this.adds.push({ from, to, value }); }
  finish() { return { adds: this.adds.slice() }; }
}
const StubDecoration = {
  none: { none: true },
  widget: (spec) => ({ ...spec, widgetDecoration: true }),
  mark: (spec) => ({ ...spec, markDecoration: true }),
};
const StubStateEffect = {
  define() {
    const type = {};
    type.of = (value) => ({ value, is: (other) => other === type });
    return type;
  },
};
class FakePlugin {
  constructor(app) { this.app = app; }
}

const originalLoad = Module._load;
Module._load = function loadAgentsDashStubs(request, parent, isMain) {
  if (request === "obsidian") {
    return {
      MarkdownRenderChild: class {},
      Notice: class {},
      Plugin: FakePlugin,
      normalizePath: (value) => value,
      parseYaml: () => ({}),
      editorInfoField: { _agentField: "info" },
      editorLivePreviewField: { _agentField: "live" },
    };
  }
  if (request === "@codemirror/state") {
    return { Prec: { highest: (value) => value }, StateEffect: StubStateEffect, RangeSetBuilder: StubRangeSetBuilder };
  }
  if (request === "@codemirror/view") {
    return {
      EditorView: { updateListener: { of: (listener) => ({ listener }) } },
      keymap: { of: (value) => value },
      ViewPlugin: { fromClass: (cls, options) => ({ cls, options }) },
      Decoration: StubDecoration,
      WidgetType: StubWidgetType,
    };
  }
  if (request === "@codemirror/language") {
    return { syntaxTree: () => ({ resolveInner: () => null }) };
  }
  return originalLoad.call(this, request, parent, isMain);
};

const LedgerToolsPlugin = require("../plugins/bob-ledger-tools/main.js");
Module._load = originalLoad;

const h = LedgerToolsPlugin.helpers;
const NOW = new Date("2026-12-17T19:00:00-05:00");

function fm(overrides = {}) {
  return Object.freeze({
    agent: "sase-1yx.8.1.7",
    run: "req-1",
    state: "running",
    state_since: "2026-12-17T18:00:00-05:00",
    evidence: 0,
    origin: "dispatch",
    request: "req-1",
    bead: "sase-1yx.8.1.7",
    project: "sase",
    mode: "direct",
    visibility: "private",
    ...overrides,
  });
}

function entry(stem, frontmatter, extra = {}) {
  return { stem, path: `agents/2026/${stem}.md`, frontmatter, taskClosed: false, taskLine: "", ...extra };
}

class FakeElement {
  constructor(doc) {
    this.ownerDocument = doc;
    this.children = [];
    this.attributes = new Map();
    this.listeners = new Map();
    this.parentNode = null;
    this._text = "";
  }
  set textContent(value) { this._text = String(value ?? ""); this.children = []; }
  get textContent() { return this._text + this.children.map((child) => child.textContent).join(""); }
  appendChild(child) { child.parentNode = this; this.children.push(child); return child; }
  setAttribute(key, value) { this.attributes.set(key, String(value)); }
  getAttribute(key) { return this.attributes.has(key) ? this.attributes.get(key) : null; }
  addEventListener(type, listener) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(listener);
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  querySelectorAll(selector) {
    const found = [];
    const visit = (node) => {
      for (const child of node.children || []) {
        const classes = String(child.getAttribute("class") || "").split(/\s+/);
        if (selector.startsWith(".") && classes.includes(selector.slice(1))) found.push(child);
        if (selector === "[data-bob-agents-row]" && child.getAttribute("data-bob-agents-row") !== null) found.push(child);
        visit(child);
      }
    };
    visit(this);
    return found;
  }
  focus() { this.ownerDocument.activeElement = this; }
  scrollIntoView() {}
  empty() { this._text = ""; this.children = []; }
}

class FakeDocument {
  createElement() { return new FakeElement(this); }
}

function mountDash(rawNotes, { folder = "agents" } = {}) {
  const files = rawNotes.flatMap((note) => [
    { path: `${folder}/2026/${note.stem}.md` },
    ...(note.task ? [{ path: note.task.path }] : []),
  ]);
  const byPath = new Map(rawNotes.map((note) => [`${folder}/2026/${note.stem}.md`, note]));
  const taskByPath = new Map(rawNotes.filter((note) => note.task).map((note) => [note.task.path, note]));
  const cache = {
    getFileCache(file) {
      const note = byPath.get(file.path);
      if (!note) {
        const taskNote = taskByPath.get(file.path);
        if (!taskNote) return null;
        const start = { line: 3 };
        return {
          blocks: { [taskNote.task.blockId]: { position: { start } } },
          listItems: [{ position: { start }, task: taskNote.task.status || " " }],
        };
      }
      const task = note.task ? { start: { line: 3 } } : null;
      return {
        frontmatter: note.frontmatter,
        blocks: task ? { [note.task.blockId]: { position: { start: task.start } } } : {},
        listItems: task ? [{ position: { start: task.start }, task: note.task.status || " " }] : [],
      };
    },
    getFirstLinkpathDest(path) {
      const normalized = String(path).replace(/\.md$/i, "");
      return files.find((file) => file.path.replace(/\.md$/i, "") === normalized) || null;
    },
  };
  const doc = new FakeDocument();
  const opens = [];
  const plugin = Object.create(h.BobLedgerToolsAgentsDashMixin.prototype);
  plugin.app = {
    vault: { getMarkdownFiles: () => files, getAbstractFileByPath: (path) => files.find((file) => file.path === path) || null },
    metadataCache: cache,
    workspace: { openLinkText: (...args) => opens.push(args) },
  };
  plugin.agentsDashFolder = () => folder;
  plugin.agentsDashIsEnabled = () => true;
  plugin.taskThemeLineTextFor = (path) => {
    const note = taskByPath.get(path);
    if (!note || !note.task) return "";
    const checked = note.task.status === "x" || note.task.status === "-" ? note.task.status : " ";
    return `- [${checked}] ${note.task.text} #agent ^${note.task.blockId}`;
  };
  plugin.openAgentCard = (data) => opens.push(["card", data]);
  const root = doc.createElement("div");
  plugin.renderAgentsDashBlock(root, { sourcePath: "dash_agents.md", addChild() {} }, "");
  const view = [...plugin.agentsDashViews][0];
  return { plugin, view, root, doc, opens, files, cache };
}

test("DASH1: exact five-section order, newest first with stem tie-break", () => {
  const model = h.agentsDashModelFromEntries([
    entry("run-a", fm({ agent: "run-a", state: "queued", state_since: "2026-12-17T17:00:00-05:00", bead: "b-a", request: "r-a" })),
    entry("held-a", fm({ agent: "held-a", state: "held", state_since: "2026-12-17T16:00:00-05:00", bead: "b-h", request: "r-h" })),
    entry("rev-a", fm({ agent: "rev-a", state: "review", state_since: "2026-12-17T15:00:00-05:00", bead: "b-r", request: "r-r" })),
    entry("fail-a", fm({ agent: "fail-a", state: "failed", state_since: "2026-12-17T14:00:00-05:00", bead: "b-f", request: "r-f" })),
    entry("need-a", fm({ agent: "need-a", state: "needs_you", state_since: "2026-12-17T13:00:00-05:00", bead: "b-n", request: "r-n" })),
  ], NOW);
  assert.equal(model.empty, false);
  assert.deepEqual(model.sections.map((s) => s.id), ["needs_you", "failed", "review", "held", "running"]);
  assert.deepEqual(model.sections.map((s) => s.name), ["Needs you", "Failed", "Ready to review", "Held", "Running"]);
  const running = model.sections.find((s) => s.id === "running");
  assert.equal(running.rows[0].pillText, "◌ Queued");
});

test("DASH2: redo next: chain folds into one delegation with a generation count", () => {
  const oldFm = fm({ agent: "gen-1", state: "running", bead: "b-1", request: "r-1", next: "gen-2" });
  const headFm = fm({ agent: "gen-2", state: "running", bead: "b-1", request: "r-1" });
  const model = h.agentsDashModelFromEntries([entry("gen-1", oldFm), entry("gen-2", headFm)], NOW);
  assert.equal(model.count, 1);
  assert.equal(model.sections.length, 1);
  assert.equal(model.sections[0].rows[0].stem, "gen-2");
  assert.equal(model.sections[0].rows[0].generations, 2);
});

test("DASH3: closed tasks and resolved-terminal notes are omitted", () => {
  const model = h.agentsDashModelFromEntries([
    entry("closed-1", fm({ agent: "closed-1", state: "running", bead: "b-c", request: "r-c" }), { taskClosed: true }),
    entry("acc-1", fm({ agent: "acc-1", state: "accepted", bead: "b-a", request: "r-a" })),
    entry("drop-1", fm({ agent: "drop-1", state: "dropped", bead: "b-d", request: "r-d" })),
    entry("dec-1", fm({ agent: "dec-1", state: "declined", bead: "b-x", request: "r-x" })),
    entry("unk-1", fm({ agent: "unk-1", state: "unknown", bead: "b-u", request: "r-u" })),
    entry("live-1", fm({ agent: "live-1", state: "needs_you", bead: "b-live", request: "r-live" })),
  ], NOW);
  assert.equal(model.count, 1);
  assert.equal(model.sections[0].rows[0].stem, "live-1");
});

test("DASH4: Epic k/n, stale Checking, Review thin, and gh_* suppression", () => {
  const fresh = NOW.getTime() - 60 * 1000;
  const stale = NOW.getTime() - 10 * 60 * 1000;
  const epic = h.agentsDashModelFromEntries([
    entry("epic-1", fm({
      agent: "epic-1", state: "running", bead: "b-e", request: "r-e",
      observed_at: new Date(fresh).toISOString(), progress: "Epic · 1/2", project: "gh_sase",
    })),
  ], NOW);
  assert.match(epic.sections[0].rows[0].pillText, /Epic · 1\/2/);
  assert.equal(epic.sections[0].rows[0].projectLabel, "", "gh_* keys never render");

  const checking = h.agentsDashModelFromEntries([
    entry("old-1", fm({
      agent: "old-1", state: "running", bead: "b-o", request: "r-o",
      observed_at: new Date(stale).toISOString(), progress: "Epic · 2/5",
    })),
  ], NOW);
  assert.match(checking.sections[0].rows[0].pillText, /Checking/);

  const thin = h.agentsDashModelFromEntries([
    entry("thin-1", fm({ agent: "thin-1", state: "review_thin", bead: "b-t", request: "r-t" })),
  ], NOW);
  assert.equal(thin.sections[0].id, "review");
  assert.equal(thin.sections[0].rows[0].pillText, "✓ Review · thin");
});

test("DASH5: real zero state carries no badge", () => {
  const model = h.agentsDashModelFromEntries([], NOW);
  assert.equal(model.empty, true);
  assert.equal(model.count, 0);
  assert.deepEqual(model.sections, []);
  assert.equal(h.AGENTS_DASH_ZERO_TEXT, "No active delegations");
});

test("DASH6: dash stays inert until agents_dash.enabled is true", () => {
  assert.equal(h.agentsDashEnabled({ fsModule: null }), false);
  const fsModule = { readFileSync: () => "agents_dash:\n  enabled: true\n", statSync: () => ({ mtimeMs: 1, size: 10 }) };
  const enabled = h.agentsDashEnabled({ fsModule, parseYaml: () => ({ agents_dash: { enabled: true } }), configPath: "/tmp/bob/config.yml" });
  assert.equal(enabled, true);
  const disabled = h.agentsDashEnabled({ fsModule, parseYaml: () => ({}), configPath: "/tmp/bob/config.yml" });
  assert.equal(disabled, false);
});

test("DASH7: scanner resolves task path and block separately in a configured folder", () => {
  const config = h.agentsDashConfiguredFolder({
    fsModule: {
      readFileSync: () => "agents:\n  folder: delegations\n",
      statSync: () => ({ mtimeMs: 1, size: 30 }),
    },
    parseYaml: () => ({ agents: { folder: "delegations" } }),
    configPath: "/tmp/bob/config.yml",
  });
  assert.equal(config, "delegations");
  assert.deepEqual(h.agentsDashParseTaskTarget("[[Projects/Work#^task-17|Write plan]]"), {
    path: "Projects/Work",
    blockId: "task-17",
  });

  const task = { path: "Projects/Work.md", blockId: "task-17", text: "Write plan", status: " " };
  const note = {
    stem: "run-1",
    frontmatter: fm({
      mode: "plan",
      project: "sase",
      visibility: "private",
      task: "[[Projects/Work#^task-17|Write plan]]",
    }),
    task,
  };
  const hiddenKey = {
    stem: "run-2",
    frontmatter: fm({ agent: "run-2", state: "needs_you", project: "gh_sase" }),
  };
  const mounted = mountDash([note, hiddenKey], { folder: config });
  const rows = mounted.view.model.sections.flatMap((section) => section.rows);
  const row = rows.find((item) => item.stem === "run-1");
  const keyRow = rows.find((item) => item.stem === "run-2");
  assert.equal(row.path, "delegations/2026/run-1.md");
  assert.equal(row.taskPath, "Projects/Work.md");
  assert.equal(row.taskBlockId, "task-17");
  assert.equal(row.taskResolved, true);
  assert.equal(row.taskTitle, "Write plan");
  assert.equal(row.modeLabel, "Plan");
  assert.equal(row.projectLabel, "sase");
  assert.equal(row.visibility, "private");
  assert.equal(keyRow.projectLabel, "");
  assert.equal(mounted.plugin.agentsDashShouldRefreshFor("Projects/Work.md"), true);
  assert.equal(mounted.plugin.agentsDashShouldRefreshFor("delegations/2026/run-1.md"), true);
  assert.equal(mounted.plugin.agentsDashShouldRefreshFor("agents/2026/run-1.md"), false);
});

test("DASH8: closed and unresolved task targets are omitted or stay unopened", () => {
  const closed = {
    stem: "closed-run",
    frontmatter: fm({ agent: "closed-run", task: "[[Tasks/Done#^done-1]]" }),
    task: { path: "Tasks/Done.md", blockId: "done-1", text: "Done", status: "x" },
  };
  const unresolved = {
    stem: "unresolved-run",
    frontmatter: fm({ agent: "unresolved-run", task: "[[Tasks/Missing#^missing-1]]" }),
  };
  const mounted = mountDash([closed, unresolved]);
  assert.deepEqual(mounted.view.model.sections.map((section) => section.rows.map((row) => row.stem)), [
    ["unresolved-run"],
  ]);
  const [row] = mounted.view.model.sections[0].rows;
  assert.equal(row.taskResolved, false);
  assert.equal(row.taskTitle, "");
  mounted.plugin.agentsDashOpenTask(row);
  assert.deepEqual(mounted.opens, []);
});

test("DASH9: Enter, t, and o perform the mounted card, task, and note opens", () => {
  const task = { path: "Tasks/Work.md", blockId: "work-17", text: "Write plan", status: " " };
  const note = {
    stem: "run-1",
    frontmatter: fm({ task: "[[Tasks/Work#^work-17|Write plan]]" }),
    task,
  };
  const mounted = mountDash([note]);
  const { doc, view, plugin, opens } = mounted;
  const keydown = view.board.root.listeners.get("keydown")[0];
  const priorDocument = global.document;
  global.document = doc;
  const event = (key) => ({ key, preventDefault() {} });
  try {
    keydown(event("Enter"));
    keydown(event("t"));
    keydown(event("o"));
  } finally {
    if (priorDocument === undefined) delete global.document;
    else global.document = priorDocument;
  }
  assert.equal(opens[0][0], "card");
  assert.equal(opens[0][1].pathPart, "agents/2026/run-1.md");
  assert.equal(opens[0][1].lineText, "- [ ] Write plan #agent ^work-17");
  assert.deepEqual(opens[1], ["Tasks/Work.md#^work-17", "agents/2026/run-1.md", false]);
  assert.deepEqual(opens[2], ["agents/2026/run-1", "", false]);
  assert.equal(h.agentCardTaskTitle(opens[0][1].lineText), "Write plan");
  assert.equal(plugin.agentsDashRowNodes(view).length, 1);
});

test("DASH10: same-state progress and stale transitions change the render key", () => {
  const first = h.agentsDashModelFromEntries([
    entry("run-1", fm({ progress: "Epic · 1/2", observed_at: NOW.toISOString() })),
  ], NOW);
  const advanced = h.agentsDashModelFromEntries([
    entry("run-1", fm({ progress: "Epic · 2/2", observed_at: NOW.toISOString() })),
  ], NOW);
  const stale = h.agentsDashModelFromEntries([
    entry("run-1", fm({ progress: "Epic · 2/2", observed_at: NOW.toISOString() })),
  ], new Date(NOW.getTime() + 10 * 60 * 1000));
  const proto = h.BobLedgerToolsAgentsDashMixin.prototype;
  assert.notEqual(proto.agentsDashRenderKey(first), proto.agentsDashRenderKey(advanced));
  assert.notEqual(proto.agentsDashRenderKey(advanced), proto.agentsDashRenderKey(stale));

  const note = {
    stem: "run-1",
    frontmatter: fm({ progress: "Epic · 1/2", observed_at: NOW.toISOString() }),
  };
  const mounted = mountDash([note]);
  const board = mounted.view.board;
  note.frontmatter = fm({ progress: "Epic · 2/2", observed_at: NOW.toISOString() });
  mounted.plugin.paintAgentsDashBlock(mounted.view, NOW);
  assert.notEqual(mounted.view.board, board);
  assert.equal(mounted.view.hasRunning, true);
});

test("DASH11: minute ticking only remains eligible for running rows", () => {
  const running = mountDash([{ stem: "run", frontmatter: fm({ state: "running" }) }]);
  const queued = mountDash([{ stem: "queue", frontmatter: fm({ state: "queued" }) }]);
  assert.equal(running.view.hasRunning, true);
  assert.equal(queued.view.hasRunning, false);
  assert.equal(running.plugin.agentsDashTickEligible(), true);
  assert.equal(queued.plugin.agentsDashTickEligible(), false);
  let ticks = 0;
  running.plugin.paintAgentsDashBlock = () => { ticks += 1; };
  queued.plugin.paintAgentsDashBlock = () => { ticks += 100; };
  running.plugin.agentsDashTick(NOW);
  queued.plugin.agentsDashTick(NOW);
  assert.equal(ticks, 1);
});

test("DASH12: disabled command callback does not open the dash", () => {
  const plugin = Object.create(h.BobLedgerToolsAgentsDashMixin.prototype);
  const opens = [];
  let command;
  plugin.app = { workspace: { openLinkText: (...args) => opens.push(args) } };
  plugin.addCommand = (value) => { command = value; };
  plugin.registerMarkdownCodeBlockProcessor = () => {};
  plugin.registerEvent = () => {};
  plugin.subscribeMinuteTick = () => {};
  plugin.agentsDashIsEnabled = () => false;
  plugin.setupAgentsDashBlock();
  assert.equal(command.callback(), false);
  assert.deepEqual(opens, []);
  plugin.agentsDashIsEnabled = () => true;
  assert.equal(command.callback(), true);
  assert.deepEqual(opens, [["dash_agents", "", false]]);
});
