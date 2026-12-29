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
const mockPlatform = { isDesktopApp: true, isMobile: false };
Module._load = function loadAgentsDashStubs(request, parent, isMain) {
  if (request === "obsidian") {
    return {
      MarkdownRenderChild: class {},
      Notice: class {},
      Platform: mockPlatform,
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
  removeAttribute(key) { this.attributes.delete(key); }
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
  const stale = NOW.getTime() - 26 * 60 * 1000;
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

test("DASH4b: a task changed during the run shows in the row", () => {
  const pill = (extra) => h.agentsDashModelFromEntries([entry("c-1", fm({ ...extra }))], NOW).sections[0].rows[0];
  assert.match(pill({ state: "running", task_changes_state: "blocked", task_changes_reason: "private_note" }).pillText, /✎ not sent$/);
  const missed = pill({ state: "review_thin", task_changes_state: "missed", task_changes_missed: 2 });
  assert.equal(missed.pillText, "✓ Review · 2 changes missed");
  assert.equal(missed.pillTone, "thin");
  assert.equal(pill({ state: "review_thin", task_changes_state: "read" }).pillText, "✓ Review · thin");
});

test("DASH4a: rows name the assigned machine", () => {
  const machines = { machines: [{ name: "apollo", label: "rendezvous", color: "orange" }], defaultName: null, invalid: false };
  const row = (state) => {
    const frontmatter = fm({ state, dispatch_host: "apollo" });
    const facts = h.agentFactsWithMachine(h.agentCardFactsFromFrontmatter(frontmatter), machines);
    return h.agentsDashModelFromEntries([entry("a-1", frontmatter, { facts })], NOW).sections[0].rows[0].pillText;
  };
  assert.equal(row("queued"), "◌ Queued for apollo");
  assert.equal(row("needs_you"), "? Needs you · apollo");
  assert.equal(row("review_thin"), "✓ Review · apollo · thin");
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

  const fs = require("node:fs");
  const os = require("node:os");
  const cfgRoot = fs.mkdtempSync(path.join(os.tmpdir(), "dash-cfg-real-fs-"));
  try {
    fs.mkdirSync(path.join(cfgRoot, "bob"), { recursive: true });
    fs.writeFileSync(
      path.join(cfgRoot, "bob", "config.yml"),
      JSON.stringify({ agents: { folder: "delegations" }, agents_dash: { enabled: true, status_bar: true } }),
    );
    h.resetSharedConfigSnapshotCache();
    const env = { XDG_CONFIG_HOME: cfgRoot };
    assert.equal(h.agentsDashEnabled({ env, parseYaml: JSON.parse }), true);
    assert.equal(h.agentsDashConfiguredFolder({ env, parseYaml: JSON.parse }), "delegations");
    assert.equal(h.agentsStatusBarEnabled({ env, parseYaml: JSON.parse }), true);
  } finally {
    fs.rmSync(cfgRoot, { recursive: true, force: true });
  }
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
  ], new Date(NOW.getTime() + 26 * 60 * 1000));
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

test("DASH13: agentsDashFilterModel slices one valid section and falls back to full when unfiltered", () => {
  const full = h.agentsDashModelFromEntries([
    entry("need-1", fm({ agent: "need-1", state: "needs_you", bead: "b-n", request: "r-n" })),
    entry("rev-1", fm({ agent: "rev-1", state: "review", bead: "b-r1", request: "r-r1" })),
    entry("rev-2", fm({ agent: "rev-2", state: "review_thin", bead: "b-r2", request: "r-r2" })),
    entry("run-1", fm({ agent: "run-1", state: "running", bead: "b-run", request: "r-run" })),
  ], NOW);

  const review = h.agentsDashFilterModel(full, "review");
  assert.equal(review.empty, false);
  assert.equal(review.count, 2);
  assert.equal(review.totalCount, 4);
  assert.equal(review.filter, "review");
  assert.equal(review.filterName, "Ready to review");
  assert.deepEqual(review.sections.map((s) => s.id), ["review"]);
  assert.deepEqual(review.sections[0].rows.map((r) => r.stem), ["rev-1", "rev-2"]);

  const failedEmpty = h.agentsDashFilterModel(full, "failed");
  assert.equal(failedEmpty.empty, true);
  assert.equal(failedEmpty.count, 0);
  assert.equal(failedEmpty.totalCount, 4);
  assert.equal(failedEmpty.filter, "failed");
  assert.equal(failedEmpty.filterName, "Failed");
  assert.deepEqual(failedEmpty.sections, []);

  assert.equal(h.agentsDashFilterModel(full, null), full);
  assert.equal(h.agentsDashFilterModel(full, ""), full);
  assert.equal(h.agentsDashFilterModel(full, "not_a_section"), full);
});

test("DASH14: openAgentsDash filters in memory, focuses first row, never mutates notes, and Open command clears", () => {
  const notes = [
    { stem: "need-1", frontmatter: fm({ agent: "need-1", state: "needs_you", bead: "b-n", request: "r-n" }) },
    { stem: "rev-1", frontmatter: fm({ agent: "rev-1", state: "review", bead: "b-r", request: "r-r" }) },
    { stem: "run-1", frontmatter: fm({ agent: "run-1", state: "running", bead: "b-u", request: "r-u" }) },
  ];
  const mounted = mountDash(notes);
  const { plugin, view, doc, opens } = mounted;
  const writes = [];
  plugin.app.vault.modify = (...args) => writes.push(["modify", ...args]);
  plugin.app.vault.create = (...args) => writes.push(["create", ...args]);

  let command;
  plugin.addCommand = (value) => { command = value; };
  plugin.registerMarkdownCodeBlockProcessor = () => {};
  plugin.registerEvent = () => {};
  plugin.subscribeMinuteTick = () => {};
  plugin.setupAgentsDashBlock();

  const priorDocument = global.document;
  global.document = doc;
  try {
    assert.equal(plugin.openAgentsDash({ filter: "review" }), true);
    assert.equal(plugin.agentsDashActiveFilter, "review");
    assert.deepEqual(opens.at(-1), ["dash_agents", "", false]);
    const filterHeader = mounted.root.querySelector(".bob-agents-filter-label");
    assert.equal(filterHeader.textContent, "Queue: Ready to review");
    const clearBtn = mounted.root.querySelector(".bob-agents-filter-clear");
    assert.equal(clearBtn.textContent, "Show all (a)");
    const rows = plugin.agentsDashRowNodes(view);
    assert.deepEqual(rows.map((n) => n.getAttribute("data-bob-agents-row")), ["rev-1"]);
    assert.equal(doc.activeElement, rows[0]);
    assert.equal(mounted.root.querySelector(".bob-agents-count").textContent, "1");

    // Clicking Show all (a) button clears filter, and pressing Enter on Show all button does too.
    clearBtn.listeners.get("click")[0]({ preventDefault() {}, stopPropagation() {} });
    assert.equal(plugin.agentsDashActiveFilter, null);
    assert.equal(plugin.agentsDashRowNodes(view).length, 3);
    plugin.openAgentsDash({ filter: "review" });
    const clearBtnAgain = mounted.root.querySelector(".bob-agents-filter-clear");
    clearBtnAgain.focus();
    view.board.root.listeners.get("keydown")[0]({ key: "Enter", preventDefault() {} });
    assert.equal(plugin.agentsDashActiveFilter, null);
    assert.equal(plugin.agentsDashRowNodes(view).length, 3);

    // Distinct render key even if review was the only visible section.
    const proto = h.BobLedgerToolsAgentsDashMixin.prototype;
    const unfilteredOnlyReview = h.agentsDashModelFromEntries([entry("rev-1", fm({ agent: "rev-1", state: "review" }))], NOW);
    const filteredOnlyReview = h.agentsDashFilterModel(unfilteredOnlyReview, "review");
    assert.notEqual(proto.agentsDashRenderKey(unfilteredOnlyReview), proto.agentsDashRenderKey(filteredOnlyReview));

    // Open Agents Dash command clears the active filter.
    assert.equal(command.callback(), true);
    assert.equal(plugin.agentsDashActiveFilter, null);
    assert.equal(mounted.root.querySelector(".bob-agents-filter"), null);
    assert.equal(plugin.agentsDashRowNodes(view).length, 3);
    assert.equal(writes.length, 0);

    // Disabled dash refuses openAgentsDash.
    plugin.agentsDashIsEnabled = () => false;
    assert.equal(plugin.openAgentsDash({ filter: "needs_you" }), false);
    assert.equal(plugin.agentsDashActiveFilter, null);
  } finally {
    if (priorDocument === undefined) delete global.document;
    else global.document = priorDocument;
  }
});

test("DASH15: filtered zero state, a/Esc keys, and Show all button clear cleanly without eating unfiltered Escape", () => {
  const mounted = mountDash([
    { stem: "run-1", frontmatter: fm({ agent: "run-1", state: "running", bead: "b-u", request: "r-u" }) },
  ]);
  const { plugin, view, doc, root } = mounted;
  const priorDocument = global.document;
  global.document = doc;
  try {
    plugin.openAgentsDash({ filter: "failed" });
    assert.equal(root.querySelector(".bob-agents-count"), null);
    const zero = root.querySelector(".bob-agents-zero");
    assert.equal(zero.textContent, "No failed delegations · Show all");
    assert.equal(plugin.agentsDashRowNodes(view).length, 0);

    // `a` clears even when the filtered queue is empty.
    let prevented = 0;
    let stopped = 0;
    view.board.root.listeners.get("keydown")[0]({
      key: "a",
      preventDefault() { prevented += 1; },
      stopPropagation() { stopped += 1; },
    });
    assert.equal(prevented, 1);
    assert.equal(stopped, 1);
    assert.equal(plugin.agentsDashActiveFilter, null);
    assert.equal(plugin.agentsDashRowNodes(view).length, 1);
    assert.equal(doc.activeElement, plugin.agentsDashRowNodes(view)[0]);

    // Unfiltered Escape does not preventDefault.
    let unfilteredPrevented = 0;
    view.board.root.listeners.get("keydown")[0]({
      key: "Escape",
      preventDefault() { unfilteredPrevented += 1; },
    });
    assert.equal(unfilteredPrevented, 0);

    // Filtered Escape clears filter.
    plugin.openAgentsDash({ filter: "running" });
    assert.equal(plugin.agentsDashActiveFilter, "running");
    let escPrevented = 0;
    view.board.root.listeners.get("keydown")[0]({
      key: "Escape",
      preventDefault() { escPrevented += 1; },
      stopPropagation() {},
    });
    assert.equal(escPrevented, 1);
    assert.equal(plugin.agentsDashActiveFilter, null);

    // Clicking Show all button in zero state clears filter.
    plugin.openAgentsDash({ filter: "needs_you" });
    const zeroBtn = root.querySelector(".bob-agents-zero-clear");
    zeroBtn.listeners.get("click")[0]({ preventDefault() {}, stopPropagation() {} });
    assert.equal(plugin.agentsDashActiveFilter, null);
    assert.equal(root.querySelector(".bob-agents-filter"), null);
  } finally {
    if (priorDocument === undefined) delete global.document;
    else global.document = priorDocument;
  }
});

test("SBAR1: agentsStatusBarEnabled requires both agents_dash.enabled and agents_dash.status_bar", () => {
  assert.equal(h.agentsStatusBarEnabled({ fsModule: null }), false);
  const fsModule = { readFileSync: () => "agents_dash:\n  enabled: true\n", statSync: () => ({ mtimeMs: 1, size: 20 }) };
  const check = (parsed, mtimeMs) => {
    h.resetSharedConfigSnapshotCache();
    return h.agentsStatusBarEnabled({
      fsModule: {
        readFileSync: () => "yaml",
        statSync: () => ({ mtimeMs, size: 20 }),
      },
      parseYaml: () => parsed,
      configPath: "/tmp/bob/status-bar-config.yml",
    });
  };
  assert.equal(check({}, 1), false);
  assert.equal(check({ agents_dash: { enabled: true } }, 2), false);
  assert.equal(check({ agents_dash: { status_bar: true } }, 3), false);
  assert.equal(check({ agents_dash: { enabled: false, status_bar: true } }, 4), false);
  assert.equal(check({ agents_dash: { enabled: "true", status_bar: "true" } }, 5), false);
  assert.equal(check({ agents_dash: { enabled: true, status_bar: true } }, 6), true);
  assert.equal(h.agentsStatusBarEnabled({ fsModule, parseYaml: () => ({ agents_dash: { enabled: true } }), configPath: "/tmp/bob/missing.yml" }), false);
});

test("SBAR2: agentsStatusBarModel formats non-zero segments, omits zero/held, hides at zero/disabled", () => {
  const dash = h.agentsDashModelFromEntries([
    entry("run-1", fm({ agent: "run-1", state: "running", bead: "b-1", request: "r-1" })),
    entry("run-2", fm({ agent: "run-2", state: "queued", bead: "b-2", request: "r-2" })),
    entry("need-1", fm({ agent: "need-1", state: "needs_you", bead: "b-3", request: "r-3" })),
    entry("held-1", fm({ agent: "held-1", state: "held", bead: "b-4", request: "r-4" })),
    entry("rev-1", fm({ agent: "rev-1", state: "review", bead: "b-5", request: "r-5" })),
    entry("rev-2", fm({ agent: "rev-2", state: "review_thin", bead: "b-6", request: "r-6" })),
    entry("rev-3", fm({ agent: "rev-3", state: "review", bead: "b-7", request: "r-7" })),
  ], NOW);

  const disabled = h.agentsStatusBarModel(dash, { enabled: false });
  assert.equal(disabled.visible, false);
  assert.deepEqual(disabled.segments, []);
  assert.equal(disabled.paintKey, "disabled");

  const normal = h.agentsStatusBarModel(dash, { enabled: true });
  assert.equal(normal.visible, true);
  assert.equal(normal.text, "🤖 2 · ? 1 · ✓ 3");
  assert.deepEqual(normal.segments.map((s) => [s.section, s.count]), [
    ["running", 2],
    ["needs_you", 1],
    ["review", 3],
  ]);
  assert.equal(normal.paintKey, "running:2|needs_you:1|review:3");

  const withFailed = h.agentsDashModelFromEntries([
    entry("run-1", fm({ agent: "run-1", state: "running", bead: "b-1", request: "r-1" })),
    entry("fail-1", fm({ agent: "fail-1", state: "failed", bead: "b-2", request: "r-2" })),
  ], NOW);
  const failedBar = h.agentsStatusBarModel(withFailed, { enabled: true });
  assert.equal(failedBar.visible, true);
  assert.equal(failedBar.text, "🤖 1 · ✕ 1");

  const heldOnly = h.agentsDashModelFromEntries([
    entry("held-1", fm({ agent: "held-1", state: "held", bead: "b-4", request: "r-4" })),
  ], NOW);
  const hiddenHeld = h.agentsStatusBarModel(heldOnly, { enabled: true });
  assert.equal(hiddenHeld.visible, false);
  assert.deepEqual(hiddenHeld.segments, []);
  assert.equal(hiddenHeld.paintKey, "empty");

  const empty = h.agentsStatusBarModel(h.agentsDashModelFromEntries([], NOW), { enabled: true });
  assert.equal(empty.visible, false);
  assert.equal(empty.paintKey, "empty");
});

test("SBAR3: agentsStatusBarPaint creates accessible buttons, skips unchanged paintKey, and collapses at zero", () => {
  const doc = new FakeDocument();
  const el = doc.createElement("div");
  const model = h.agentsStatusBarModel(h.agentsDashModelFromEntries([
    entry("run-1", fm({ agent: "run-1", state: "running", bead: "b-1", request: "r-1" })),
    entry("need-1", fm({ agent: "need-1", state: "needs_you", bead: "b-2", request: "r-2" })),
  ], NOW), { enabled: true });

  const selected = [];
  assert.equal(h.agentsStatusBarPaint(el, model, (sec) => selected.push(sec)), true);
  assert.equal(el.getAttribute("aria-hidden"), "false");
  assert.equal(el.getAttribute("class").includes("bob-agents-status-hidden"), false);
  assert.equal(el.textContent, "🤖 1 · ? 1");
  const buttons = el.querySelectorAll(".bob-agents-status-seg");
  assert.equal(buttons.length, 2);
  assert.equal(buttons[0].getAttribute("data-bob-agents-section"), "running");
  assert.match(buttons[0].getAttribute("aria-label"), /1 running delegation/i);
  assert.equal(buttons[1].getAttribute("data-bob-agents-section"), "needs_you");
  assert.match(buttons[1].getAttribute("aria-label"), /1 delegation needs you/i);

  // Same paintKey keeps existing button instances (no DOM rebuild).
  assert.equal(h.agentsStatusBarPaint(el, model, (sec) => selected.push("v2:" + sec)), true);
  assert.equal(el.querySelectorAll(".bob-agents-status-seg")[0], buttons[0]);
  buttons[1].listeners.get("click")[0]({ preventDefault() {}, stopPropagation() {} });
  assert.deepEqual(selected, ["v2:needs_you"]);

  // Zero state hides completely.
  const empty = h.agentsStatusBarModel(h.agentsDashModelFromEntries([], NOW), { enabled: true });
  assert.equal(h.agentsStatusBarPaint(el, empty), false);
  assert.equal(el.getAttribute("aria-hidden"), "true");
  assert.equal(el.getAttribute("class").includes("bob-agents-status-hidden"), true);
  assert.equal(el.querySelectorAll(".bob-agents-status-seg").length, 0);
});

test("SBAR4: desktop status bar mounts in setupStatusBarItems, debounces metadata/vault events (150ms), opens filtered queue, and tears down", () => {
  // Mobile and non-desktop refuse to mount.
  mockPlatform.isMobile = true;
  try {
    const mobilePlugin = new LedgerToolsPlugin({ workspace: {}, vault: {}, metadataCache: {} }, {});
    let added = 0;
    mobilePlugin.addStatusBarItem = () => { added += 1; return new FakeDocument().createElement("div"); };
    mobilePlugin.setupAgentsStatusBar();
    assert.equal(added, 0);
  } finally {
    mockPlatform.isMobile = false;
  }
  mockPlatform.isDesktopApp = false;
  try {
    const nonDesktop = new LedgerToolsPlugin({ workspace: {}, vault: {}, metadataCache: {} }, {});
    let added = 0;
    nonDesktop.addStatusBarItem = () => { added += 1; return new FakeDocument().createElement("div"); };
    nonDesktop.setupAgentsStatusBar();
    assert.equal(added, 0);
  } finally {
    mockPlatform.isDesktopApp = true;
  }

  const doc = new FakeDocument();
  const statusEl = doc.createElement("div");
  let statusMounts = 0;
  let scans = 0;
  const opens = [];
  const metaHandlers = new Map();
  const vaultHandlers = new Map();
  let layoutReadyCb = null;
  let rawNotes = [
    { stem: "need-1", frontmatter: fm({ agent: "need-1", state: "needs_you", bead: "b-n", request: "r-n" }) },
    { stem: "gen-1", frontmatter: fm({ agent: "gen-1", state: "running", bead: "b-g", request: "r-g", next: "gen-2" }) },
    { stem: "gen-2", frontmatter: fm({ agent: "gen-2", state: "running", bead: "b-g", request: "r-g" }) },
    {
      stem: "closed-1",
      frontmatter: fm({ agent: "closed-1", state: "review", bead: "b-c", request: "r-c", task: "[[Tasks/Done#^d1]]" }),
      task: { path: "Tasks/Done.md", blockId: "d1", status: "x" },
    },
  ];

  const makeFiles = () => rawNotes.flatMap((note) => [
    { path: `agents/2026/${note.stem}.md` },
    ...(note.task ? [{ path: note.task.path }] : []),
  ]);

  const app = {
    workspace: {
      onLayoutReady: (cb) => { layoutReadyCb = cb; },
      openLinkText: (...args) => opens.push(args),
    },
    vault: {
      getMarkdownFiles: () => { scans += 1; return makeFiles(); },
      getAbstractFileByPath: (p) => makeFiles().find((f) => f.path === p) || null,
      on: (ev, cb) => { vaultHandlers.set(ev, cb); return { ev }; },
    },
    metadataCache: {
      getFileCache: (file) => {
        const note = rawNotes.find((n) => `agents/2026/${n.stem}.md` === file.path);
        if (note) {
          return { frontmatter: note.frontmatter };
        }
        const taskNote = rawNotes.find((n) => n.task && n.task.path === file.path);
        if (taskNote) {
          const start = { line: 2 };
          return {
            blocks: { [taskNote.task.blockId]: { position: { start } } },
            listItems: [{ position: { start }, task: taskNote.task.status }],
          };
        }
        return null;
      },
      getFirstLinkpathDest: (target) => makeFiles().find((f) => f.path.replace(/\.md$/i, "") === String(target).replace(/\.md$/i, "")) || null,
      on: (ev, cb) => { metaHandlers.set(ev, cb); return { ev }; },
    },
  };

  const plugin = new LedgerToolsPlugin(app, {});
  const dashRoot = doc.createElement("div");
  plugin.addStatusBarItem = () => { statusMounts += 1; return statusEl; };
  plugin.registerEvent = () => {};
  plugin.registerInterval = () => { throw new Error("zero polling allowed"); };
  // Isolated try/catch in setupStatusBarItems protects setupAgentsStatusBar.
  plugin.setupFreshnessStatusBar = () => { throw new Error("freshness failed"); };
  plugin.setupGmailTasksIndicator = () => { throw new Error("gmail failed"); };
  plugin.setupKeepInboxIndicator = () => { throw new Error("keep failed"); };
  plugin.setupMachineCapacity = () => {};
  plugin.agentsDashFolder = () => "agents";
  plugin.agentsDashIsEnabled = () => true;
  let barEnabled = false;
  plugin.agentsStatusBarIsEnabled = () => barEnabled;
  plugin.taskThemeLineTextFor = (p) => {
    const note = rawNotes.find((n) => n.task && n.task.path === p);
    return note ? `- [${note.task.status}] Task #agent ^${note.task.blockId}` : "";
  };

  plugin.setupStatusBarItems();
  assert.equal(statusMounts, 0, "disabled status bar does not mount a DOM item at startup");

  // Disabled by default: layoutReady and events perform zero vault scans.
  layoutReadyCb();
  assert.equal(scans, 0);

  // Enable status bar and trigger layoutReady: lazily mounts and counts match Agents Dash (redo folded, closed excluded).
  barEnabled = true;
  layoutReadyCb();
  assert.equal(statusMounts, 1);
  assert.equal(scans, 1);
  assert.equal(statusEl.getAttribute("aria-hidden"), "false");
  assert.equal(statusEl.textContent, "🤖 1 · ? 1");

  // Enabled-at-boot plugin mounts hidden immediately in setupStatusBarItems until layoutReady.
  const bootEl = doc.createElement("div");
  const bootApp = {
    workspace: { onLayoutReady: () => {} },
    vault: { on: () => ({}) },
    metadataCache: { on: () => ({}) },
  };
  const bootPlugin = new LedgerToolsPlugin(bootApp, {});
  bootPlugin.addStatusBarItem = () => bootEl;
  bootPlugin.registerEvent = () => {};
  bootPlugin.setupFreshnessStatusBar = () => {};
  bootPlugin.setupGmailTasksIndicator = () => {};
  bootPlugin.setupKeepInboxIndicator = () => {};
  bootPlugin.setupMachineCapacity = () => {};
  bootPlugin.agentsStatusBarIsEnabled = () => true;
  bootPlugin.setupStatusBarItems();
  assert.equal(bootEl.getAttribute("aria-hidden"), "true");
  assert.equal(bootEl.getAttribute("class").includes("bob-agents-status-hidden"), true);
  bootPlugin.teardownAgentsStatusBar();

  // Clicking `? 1` opens filtered Agents Dash for `needs_you`.
  plugin.renderAgentsDashBlock(dashRoot, { sourcePath: "dash_agents.md", addChild() {} }, "");
  const dashView = [...plugin.agentsDashViews][0];
  const needsBtn = statusEl.querySelectorAll(".bob-agents-status-seg")[1];
  needsBtn.listeners.get("click")[0]({ preventDefault() {}, stopPropagation() {} });
  assert.equal(plugin.agentsDashActiveFilter, "needs_you");
  assert.deepEqual(opens.at(-1), ["dash_agents", "", false]);
  assert.deepEqual(plugin.agentsDashRowNodes(dashView).map((n) => n.getAttribute("data-bob-agents-row")), ["need-1"]);

  // Debounce check (150ms) and folder scoping with mocked timers.
  const priorSetTimeout = global.setTimeout;
  const priorClearTimeout = global.clearTimeout;
  const scheduled = new Map();
  let nextId = 1;
  global.setTimeout = (fn, ms) => {
    const id = nextId++;
    scheduled.set(id, { fn, ms });
    return id;
  };
  global.clearTimeout = (id) => { scheduled.delete(id); };
  try {
    const beforeScans = scans;
    metaHandlers.get("changed")({ path: "notes/daily.md" });
    vaultHandlers.get("create")({ path: "notes/other.md" });
    vaultHandlers.get("rename")({ path: "notes/b.md" }, "notes/a.md");
    assert.equal(scheduled.size, 0, "unrelated files never schedule status-bar refresh");

    // Rapid burst on agents/ coalesces to one 150ms timer.
    metaHandlers.get("changed")({ path: "agents/2026/need-1.md" });
    assert.equal(scheduled.size, 1);
    const [firstTimer] = scheduled.values();
    assert.equal(firstTimer.ms, 150);

    rawNotes = [
      { stem: "need-1", frontmatter: fm({ agent: "need-1", state: "accepted", bead: "b-n", request: "r-n" }) },
      { stem: "gen-2", frontmatter: fm({ agent: "gen-2", state: "accepted", bead: "b-g", request: "r-g" }) },
    ];
    vaultHandlers.get("delete")({ path: "agents/2026/gen-1.md" });
    assert.equal(scheduled.size, 1, "burst resets to a single pending timer");
    assert.equal(scans, beforeScans, "debounced wait has not scanned yet");

    // Fire debounced timer -> all active delegations settled -> status bar hides completely.
    const pending = [...scheduled.values()][0];
    scheduled.clear();
    pending.fn();
    assert.equal(scans, beforeScans + 1);
    assert.equal(statusEl.getAttribute("aria-hidden"), "true");
    assert.equal(statusEl.getAttribute("class").includes("bob-agents-status-hidden"), true);

    // Rename out of agents folder also schedules; teardown cancels pending timers.
    vaultHandlers.get("rename")({ path: "archive/gen-2.md" }, "agents/2026/gen-2.md");
    assert.equal(scheduled.size, 1);
    plugin.teardownLedgerToolsSurfaces();
    assert.equal(scheduled.size, 0, "teardown clears pending status-bar timer");
    assert.equal(plugin.agentsStatusBarEl, null);
  } finally {
    global.setTimeout = priorSetTimeout;
    global.clearTimeout = priorClearTimeout;
  }
});
