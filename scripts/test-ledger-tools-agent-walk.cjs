// Agent walk runtime: bob-cli's A vectors through the live plugin, then the
// caching, indexing, and attention rules around them. A fake vault fires the
// events Obsidian and Tasks would, the real debounces run on a mock clock, and
// a stand-in for navigation's `walkMode` v10 records the marks.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const Module = require("node:module");
const test = require("node:test");
const {
  agentWalkFixture, vectorConfig, vectorNoteFrontmatter, vectorQueueRows, vectorTasks,
} = require("./agent-walk-vector-helpers.cjs");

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
  addClass(name) { this.classes.add(name); }
  empty() { this.children = []; this.text = ""; }
  setText(value) { this.text = String(value == null ? "" : value); this.children = []; }
  setAttribute(key, value) { this.attrs[key] = String(value); }
  removeAttribute(key) { delete this.attrs[key]; }
  addEventListener() {}
  removeEventListener() {}
}
class TestPlugin {
  constructor(app) { this.app = app; }
  addCommand() {}
  addStatusBarItem() { return new Node(); }
  register(callback) { (this.cleanups = this.cleanups || []).push(callback); }
  registerEditorExtension() {}
  registerEvent() {}
  registerInterval(handle) { return handle; }
  registerMarkdownCodeBlockProcessor() {}
}
class TestMarkdownView {}

const originalLoad = Module._load;
Module._load = function loadWithObsidianStubs(request, parent, isMain) {
  if (request === "obsidian") {
    return {
      MarkdownView: TestMarkdownView, Modal: class {}, Notice: class {}, Platform: { isDesktopApp: true },
      Plugin: TestPlugin, normalizePath: (value) => value, parseYaml: (text) => JSON.parse(text),
    };
  }
  if (request === "@codemirror/state") return { Prec: { highest: (value) => value } };
  if (request === "@codemirror/view") {
    return {
      EditorView: { updateListener: { of: (listener) => ({ listener }) } },
      keymap: { of: (value) => value },
    };
  }
  return originalLoad.call(this, request, parent, isMain);
};
const LedgerToolsPlugin = require("../plugins/bob-ledger-tools/main.js");
const { helpers: nav } = require("../plugins/bob-navigation-hotkeys/main.js");
Module._load = originalLoad;
const {
  agentLinkTokens, agentNoteFactsFromFrontmatter, agentWalkConfigFromParsed, agentWalkConfigLive,
  agentWalkIsLivePath, agentWalkLinks, agentWalkQueueFromTasks, sharedConfigTestCounters,
  walkerFooterPushAgentAttention, walkerFooterPushTodayAttention,
} = LedgerToolsPlugin.helpers;

const HINT = " — click to show";
const agentNote = (name, state, extra = "") =>
  `---\nagent: ${name}\nrun: run-${name}\nstate: ${state}\nstate_since: "2026-11-17T09:00:00-05:00"\nevidence: 1\n${extra}---\n`;
const link = (name, folder = "agents/2026") => `[[${folder}/${name}|🤖 ${name}]]`;

// Navigation as this family will find it: the real v9 walkMode, which still
// refuses `a`, with `a` accepted on top from v10 on.
function makeNav({ mode = "w", version = 10 } = {}) {
  const host = {
    bracketModeAttention: null,
    mode,
    readBracketRepeatType() { return this.mode; },
    refreshBracketModeIndicator() {},
  };
  const real = nav.createWalkModeApi(host);
  const calls = [];
  const side = { host, calls, refuse: false };
  side.api = {
    version: 3,
    walkMode: {
      ...real,
      version,
      setAttention(type, value) {
        calls.push({ type, value });
        if (type !== "a") return real.setAttention(type, value);
        if (version < 10 || side.refuse) return { ok: false, reason: "invalid-type" };
        host.bracketModeAttention = { ...host.bracketModeAttention, a: value || undefined };
        return { ok: true };
      },
    },
  };
  side.agentCalls = () => calls.filter((call) => call.type === "a").map((call) => call.value);
  return side;
}

function makeVault(t, { notes = {}, config = {}, navOptions = {}, warm = true } = {}) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: new Date(agentWalkFixture.defaults.now) });
  const configRoot = fs.mkdtempSync(path.join(os.tmpdir(), "bob-agent-walk-"));
  const savedXdg = process.env.XDG_CONFIG_HOME;
  process.env.XDG_CONFIG_HOME = configRoot;
  fs.mkdirSync(path.join(configRoot, "bob"));
  let edits = 0;
  // Each edit gets its own size, so a coarse mtime never hides one.
  const setConfig = (value) => {
    edits += 1;
    const text = typeof value === "string" ? value : JSON.stringify(value);
    fs.writeFileSync(path.join(configRoot, "bob/config.yml"), text + " ".repeat(edits));
  };
  setConfig(config);

  const sources = new Map();
  const files = new Map();
  const caches = new Map();
  const handlers = {};
  const on = (event, handler) => { (handlers[event] = handlers[event] || []).push(handler); return {}; };
  const fire = (event, ...args) => { for (const handler of handlers[event] || []) handler(...args); };
  const counts = { tasks: 0, caches: 0 };
  const tasksApi = {
    list: [],
    state: warm ? "Warm" : "Initializing",
    getTasks() { counts.tasks += 1; return this.list; },
    getState() { return this.state; },
  };
  const refuseWrite = () => { throw new Error("the walk must not write"); };
  let side = makeNav(navOptions);
  let view = null;
  const app = {
    internalPlugins: { plugins: {} },
    commands: { commands: {} },
    vault: {
      on: (event, handler) => on(`vault:${event}`, handler),
      getAbstractFileByPath: (notePath) => files.get(notePath) || null,
      cachedRead: (file) => Promise.resolve(sources.get(file.path) ?? null),
      modify: refuseWrite, process: refuseWrite, create: refuseWrite, append: refuseWrite,
    },
    fileManager: { processFrontMatter: refuseWrite },
    metadataCache: {
      on: (event, handler) => on(`metadata:${event}`, handler),
      getFileCache: (file) => { counts.caches += 1; return caches.get(file.path) || null; },
      getCache: (notePath) => caches.get(notePath) || null,
      getFirstLinkpathDest: (target) => files.get(`${String(target).replace(/\.md$/i, "")}.md`) || null,
    },
    workspace: {
      on: (event, handler) => on(`workspace:${event}`, handler),
      offref() {}, onLayoutReady() {}, trigger() {},
      getActiveFile: () => null,
      getActiveViewOfType: () => view,
      getLeavesOfType: () => [],
    },
    plugins: { plugins: { "bob-navigation-hotkeys": { api: side.api }, "obsidian-tasks-plugin": tasksApi } },
  };

  // Tasks keeps one array object and refills it, as its cache may.
  const reindexTasks = () => {
    tasksApi.list.splice(0, Infinity, ...vectorTasks(Object.fromEntries(sources)));
    fire("workspace:obsidian-tasks-plugin:cache-update");
  };
  const index = (notePath) => {
    caches.set(notePath, { frontmatter: vectorNoteFrontmatter(sources.get(notePath)) });
    fire("metadata:changed", files.get(notePath));
  };
  const vault = {
    app, sources, files, caches, counts, fire, index, reindexTasks, setConfig, tasksApi,
    nav: () => side,
    reloadNav(options) {
      side = makeNav(options || { mode: side.host.mode });
      app.plugins.plugins["bob-navigation-hotkeys"] = { api: side.api };
      return side;
    },
    put(notePath, text) {
      const created = !files.has(notePath);
      sources.set(notePath, text);
      if (created) {
        files.set(notePath, { path: notePath });
        fire("vault:create", files.get(notePath));
      }
    },
    write(notePath, text) {
      if (text === null) {
        const file = files.get(notePath);
        for (const map of [sources, files, caches]) map.delete(notePath);
        fire("vault:delete", file);
        fire("metadata:deleted", file);
      } else {
        vault.put(notePath, text);
        index(notePath);
      }
      reindexTasks();
      fire("metadata:resolved");
    },
    rename(from, to, tasksToo = true) {
      const file = files.get(from);
      for (const map of [sources, files, caches]) {
        if (map.has(from)) map.set(to, map.get(from));
        map.delete(from);
      }
      file.path = to;
      fire("vault:rename", file, from);
      if (tasksToo) reindexTasks();
    },
    caret(notePath, line, ch = 0) {
      view = new TestMarkdownView();
      const lines = String(sources.get(notePath)).split("\n");
      view.file = files.get(notePath);
      view.editor = {
        getCursor: () => ({ line, ch }),
        getLine: (at) => lines[at],
        getValue: () => lines.join("\n"),
      };
      return view;
    },
    flush(rounds = 6) {
      for (let round = 0; round < rounds; round += 1) t.mock.timers.tick(160);
    },
    queue: () => vault.plugin.api.agentWalk.queue(),
    mark: () => (side.host.bracketModeAttention || {}).a || null,
    show(mode) {
      side.host.mode = mode;
      vault.plugin.updateFreshnessStatusBar();
      return vault.plugin.freshnessFooterLastView;
    },
  };
  const plugin = new LedgerToolsPlugin(app, {});
  vault.plugin = plugin;
  plugin.onload();
  plugin.freshnessStatusEl = plugin.freshnessStatusEl || new Node();
  t.after(() => {
    plugin.onunload();
    if (savedXdg === undefined) delete process.env.XDG_CONFIG_HOME;
    else process.env.XDG_CONFIG_HOME = savedXdg;
    fs.rmSync(configRoot, { recursive: true, force: true });
  });
  for (const [notePath, text] of Object.entries(notes)) vault.write(notePath, text);
  vault.flush();
  return vault;
}

for (const vector of agentWalkFixture.vectors) {
  test(`${vector.id} live: ${vector.title}`, (t) => {
    const vault = makeVault(t);
    // Neither the chips' switch nor the Agents Dash's (off here) touches `a`.
    vault.plugin.toggleAgentChips();
    for (const step of vector.steps) {
      const where = `${vector.id} ${step.name}`;
      if (step.config !== undefined) {
        vault.setConfig(vectorConfig(step.config));
        vault.plugin.agentWalkMinuteTick();
      }
      for (const [notePath, text] of Object.entries(step.notes)) vault.write(notePath, text);
      vault.flush();
      const expected = step.agent_walk;
      const queue = vault.queue();
      assert.equal(queue.available, expected.available, where);
      if (expected.available) {
        assert.deepEqual(queue.counts, expected.counts, where);
        const folder = vault.plugin.agentWalkFolder();
        assert.deepEqual(vectorQueueRows(queue.entries, (line) => agentLinkTokens(line, folder)), step.queue, where);
      } else {
        assert.equal(queue.reason, "config", where);
        assert.match(queue.message, new RegExp(`^${expected.reason.replace("<config>", ".*/bob/config\\.yml")}$`));
      }
      const value = (hint) => (expected.attention
        ? { tier: expected.tier, label: expected.label + hint, count: expected.counts.tasks }
        : null);
      assert.deepEqual(vault.mark(), value(HINT), `${where}: mark from events alone`);
      vault.show("a");
      assert.deepEqual(vault.mark(), value(""), `${where}: selected`);
      vault.show("w");
    }
  });
}

const TWO = {
  "work.md": `- [ ] #task One ${link("k1")}\n- [ ] #task Two ${link("k2")}\n`,
  "agents/2026/k1.md": agentNote("k1", "review"),
  "agents/2026/k2.md": agentNote("k2", "failed", "reason: finalizer failed\n"),
};

test("one frozen snapshot serves the mark, the panel, and navigation", (t) => {
  const vault = makeVault(t, { notes: TWO });
  const queue = vault.queue();
  assert.equal(vault.plugin.api.agentWalk.version, 1);
  assert.equal(vault.queue(), queue);
  for (const value of [queue, queue.entries, queue.counts, queue.entries[0]]) assert.ok(Object.isFrozen(value));
  vault.caret("work.md", 1);
  const view = vault.show("a");
  assert.equal(vault.queue(), queue, "painting rebuilds nothing");
  assert.equal(view.panel, "agents");
  assert.equal(view.dueText, "Agents 1/2");
  assert.equal(view.contextText, "FAILED 1/1");
  assert.equal(vault.mark().label, queue.label);
});

test("cursor moves read no disk, no Tasks, and no agent notes", (t) => {
  const vault = makeVault(t, { notes: TWO });
  for (const mode of ["a", "s", "n"]) {
    vault.show(mode);
    const queue = vault.queue();
    const paint = (line) => {
      vault.caret("work.md", line);
      vault.plugin.updateFreshnessStatusBar({ contextOnly: true });
    };
    const agentReads = () => {
      let calls = 0;
      const read = vault.app.metadataCache.getFileCache;
      vault.app.metadataCache.getFileCache = (file) => {
        if (file.path.startsWith("agents/")) calls += 1;
        return read(file);
      };
      const build = vault.plugin.apiAgentWalkQueue;
      vault.plugin.apiAgentWalkQueue = () => { calls += 1; return queue; };
      const refresh = vault.plugin.agentWalkRefreshConfig;
      vault.plugin.agentWalkRefreshConfig = () => { calls += 1; };
      for (const line of [0, 1, 0, 1]) paint(line);
      vault.app.metadataCache.getFileCache = read;
      delete vault.plugin.apiAgentWalkQueue;
      delete vault.plugin.agentWalkRefreshConfig;
      assert.equal(vault.plugin.apiAgentWalkQueue, build);
      assert.equal(vault.plugin.agentWalkRefreshConfig, refresh);
      return calls;
    };
    assert.equal(agentReads(), 0, mode);
    // A pending change is left to its scheduled repaint.
    vault.plugin.agentWalkInvalidate();
    assert.equal(agentReads(), 0, `${mode}: stale`);
    vault.flush();
    assert.equal(vault.queue().entries.length, 2);
  }
  const { stats, reads } = sharedConfigTestCounters();
  vault.plugin.agentWalkSnapshotForPaint(true);
  vault.queue();
  assert.deepEqual([sharedConfigTestCounters().stats, sharedConfigTestCounters().reads], [stats, reads]);
});

test("every relevant event repaints the mark, and a burst repaints once", (t) => {
  const vault = makeVault(t, { notes: { ...TWO, "eat/tracks/a.md": `- [ ] #task Three ${link("k1")}\n` } });
  const label = () => (vault.mark() || {}).label || null;
  const after = (change) => { change(); vault.flush(); return label(); };
  assert.equal(label(), `Agents: 1 failed · 2 to review${HINT}`);

  assert.equal(after(() => {
    vault.sources.set("agents/2026/k2.md", agentNote("k2", "needs_you"));
    vault.index("agents/2026/k2.md");
  }), `Agents: 1 needs you · 2 to review${HINT}`, "agent metadata");
  assert.equal(after(() => vault.write("agents/2026/k2.md", null)), `Agents: 2 to review${HINT}`, "agent deleted");
  assert.equal(after(() => vault.write("agents/2026/k2.md", TWO["agents/2026/k2.md"])),
    `Agents: 1 failed · 2 to review${HINT}`, "agent created");
  // The rename alone is enough: an agent note holds no tasks to reindex.
  assert.equal(after(() => vault.rename("agents/2026/k2.md", "archive/k2.md", false)),
    `Agents: 2 to review${HINT}`, "agent renamed out of the folder");
  assert.equal(after(() => vault.rename("archive/k2.md", "agents/2026/k2.md", false)),
    `Agents: 1 failed · 2 to review${HINT}`, "agent renamed into the folder");
  // `eat.md` makes `eat/tracks/` an album's, without any Tasks update.
  assert.equal(after(() => vault.put("eat.md", "# Eat\n")), `Agents: 1 failed · 1 to review${HINT}`, "album created");
  const before = vault.tasksApi.list;
  assert.equal(after(() => vault.write("work.md", `- [x] #task One ${link("k1")}\n`)), null, "task closed");
  assert.equal(vault.tasksApi.list, before, "Tasks refilled the same array");
  vault.write("work.md", TWO["work.md"]);
  vault.flush();

  let paints = 0;
  const paint = vault.plugin.updateFreshnessStatusBar;
  vault.plugin.updateFreshnessStatusBar = function counted(options) {
    if (!options || !options.contextOnly) paints += 1;
    return paint.call(this, options);
  };
  for (let burst = 0; burst < 20; burst += 1) vault.index("agents/2026/k1.md");
  vault.flush();
  assert.equal(paints, 1);
  vault.index("work.md");
  const generation = vault.plugin.agentWalkGeneration;
  vault.index("notes.md");
  vault.fire("metadata:resolved");
  assert.equal(vault.plugin.agentWalkGeneration, generation, "unrelated saves invalidate nothing");
});

test("a config edit lands on the next minute, and a broken one says why", (t) => {
  const vault = makeVault(t, {
    notes: {
      "work.md": `- [ ] #task Old ${link("k1")}\n- [ ] #task New ${link("k1", "runs/bots/2026")}\n`,
      "agents/2026/k1.md": agentNote("k1", "review"),
      "runs/bots/2026/k1.md": agentNote("k1", "failed"),
    },
  });
  const minute = (config) => {
    vault.setConfig(config);
    vault.plugin.agentWalkMinuteTick();
    vault.flush();
  };
  assert.equal(vault.mark().tier, "review");
  minute({ agents: { folder: "runs/bots/" } });
  assert.equal(vault.mark().tier, "failed");
  minute("{ not json");
  assert.equal(vault.mark(), null);
  assert.equal(vault.queue().reason, "config");
  assert.match(vault.queue().message, /^parse .*config\.yml: /);
  assert.equal(vault.show("a").dueText, "Agents unavailable");
  minute({ plan: { max_links: 3 } });
  assert.equal(vault.mark().tier, "review");
});

test("a note being indexed waits, and only its own last facts stand in", (t) => {
  const vault = makeVault(t, { notes: { "work.md": TWO["work.md"], "agents/2026/k2.md": agentNote("k2", "failed") } });
  assert.deepEqual(vault.queue().counts, { tasks: 1, needs_you: 0, failed: 1, review: 0 });
  // The file exists before Obsidian has read it.
  vault.put("agents/2026/k1.md", agentNote("k1", "review"));
  vault.flush();
  assert.equal(vault.queue().indexing, 1);
  assert.equal(vault.queue().entries.length, 1);
  assert.match(vault.show("a").tooltip, /1 agent note is still indexing/);
  // `resolved` alone is enough once the entry is there.
  vault.caches.set("agents/2026/k1.md", { frontmatter: vectorNoteFrontmatter(agentNote("k1", "review")) });
  vault.fire("metadata:resolved");
  vault.flush();
  assert.equal(vault.queue().indexing, 0);
  assert.equal(vault.queue().entries.length, 2);

  const drop = () => { vault.caches.delete("agents/2026/k1.md"); vault.reindexTasks(); vault.flush(); };
  drop();
  assert.equal(vault.queue().entries.length, 2, "the same file keeps its last facts while it reindexes");
  assert.equal(vault.queue().indexing, 0);
  // A different file at that path is a different agent run.
  vault.files.set("agents/2026/k1.md", { path: "agents/2026/k1.md" });
  drop();
  assert.equal(vault.queue().entries.length, 1);
  assert.equal(vault.queue().indexing, 1);

  // Damage evicts, so later indexing cannot bring the old state back.
  vault.index("agents/2026/k1.md");
  vault.flush();
  assert.equal(vault.queue().entries.length, 2);
  vault.write("agents/2026/k1.md", "---\nagent: k1\n---\n");
  vault.flush();
  assert.equal(vault.queue().entries.length, 1);
  drop();
  assert.equal(vault.queue().entries.length, 1);
  assert.equal(vault.queue().indexing, 1);
});

test("cold Tasks is indexing, not clear, and warms by itself", (t) => {
  const vault = makeVault(t, { notes: TWO, warm: false });
  assert.deepEqual({ ...vault.queue() }, { available: false, reason: "tasks" });
  assert.equal(vault.mark(), null);
  assert.equal(vault.show("a").dueText, "Agents indexing…");
  vault.tasksApi.state = "Warm";
  vault.reindexTasks();
  vault.flush();
  assert.equal(vault.plugin.freshnessFooterLastView.dueText, "Agents 2");
  assert.equal(vault.mark().count, 2);
});

test("an accepted mark is sent once per navigation, and again after a reload", (t) => {
  const vault = makeVault(t, { notes: TWO });
  const paint = () => vault.plugin.updateFreshnessStatusBar();
  const first = vault.nav();
  const sent = first.agentCalls().length;
  for (let round = 0; round < 5; round += 1) paint();
  assert.equal(first.agentCalls().length, sent);
  vault.show("a");
  vault.show("w");
  assert.deepEqual(first.agentCalls().slice(sent).map((value) => value.label),
    ["Agents: 1 failed · 1 to review", `Agents: 1 failed · 1 to review${HINT}`]);

  const second = vault.reloadNav();
  vault.plugin.updateFreshnessStatusBar({ contextOnly: true });
  paint();
  assert.deepEqual(second.agentCalls().map((value) => value.count), [2], "a new peer gets it once");

  const third = vault.reloadNav();
  third.refuse = true;
  paint();
  paint();
  assert.equal(third.agentCalls().length, 2, "a refused mark is offered again");
  third.refuse = false;
  paint();
  paint();
  assert.equal(third.agentCalls().length, 3);
});

test("walkMode v9 is never offered a, and still gets every other mark", (t) => {
  const vault = makeVault(t, { notes: TWO, navOptions: { version: 9 } });
  vault.plugin.updateFreshnessStatusBar();
  assert.deepEqual(vault.nav().agentCalls(), []);
  assert.ok(vault.nav().calls.some((call) => call.type === "t"));
  assert.equal(vault.queue().entries.length, 2, "the queue itself does not need navigation");
});

test("a and t light together and clear alone", (t) => {
  const vault = makeVault(t, { notes: TWO });
  const { plugin } = vault;
  const route = { legacy: false, mode: "w" };
  const lit = () => Object.entries(vault.nav().host.bracketModeAttention || {})
    .filter(([, value]) => value).map(([type]) => type).sort().join("");
  const today = (count) => {
    plugin.isTodayCacheReady = () => true;
    plugin.todayCache = { ...plugin.todayCache, budgetSummary: { hasSection: true, links: { count, cap: 10 } } };
    walkerFooterPushTodayAttention(plugin, route);
  };
  // The two unreviewed tasks also light `s`, which neither change may touch.
  today(12);
  assert.equal(lit(), "ast");
  today(10);
  assert.equal(lit(), "as");
  today(12);
  walkerFooterPushAgentAttention(plugin, route, { available: false, reason: "tasks" });
  assert.equal(lit(), "st");
  walkerFooterPushAgentAttention(plugin, route, vault.queue());
  assert.equal(lit(), "ast");
  walkerFooterPushAgentAttention(plugin, { legacy: true, mode: null }, vault.queue());
  assert.equal(lit(), "st");
});

test("a broken navigation peer never breaks the push", () => {
  const snapshot = { available: true, tier: "review", label: "Agents: 1 to review", counts: { tasks: 1 } };
  const route = { legacy: false, mode: "w" };
  for (const walkMode of [null, {}, { version: 10 }, { version: 10, setAttention() { throw new Error("down"); } }]) {
    const plugin = { dependencyNavApi: () => ({ walkMode }) };
    assert.doesNotThrow(() => walkerFooterPushAgentAttention(plugin, route, snapshot));
    assert.equal(plugin.agentWalkAttentionSent, null);
  }
  assert.doesNotThrow(() => walkerFooterPushAgentAttention({}, route, snapshot));
});

test("unload clears a on v10 only", () => {
  for (const version of [10, 9]) {
    const side = makeNav({ version });
    const plugin = Object.create(LedgerToolsPlugin.prototype);
    plugin.app = {
      workspace: { on: () => ({}), onLayoutReady() {} }, commands: { commands: {} },
      plugins: { plugins: { "bob-navigation-hotkeys": { api: side.api } } },
    };
    plugin.setupFreshnessStatusBar();
    plugin.agentWalkAttentionSent = { walkMode: side.api.walkMode, key: "null" };
    side.calls.length = 0;
    for (const cleanup of plugin.cleanups) cleanup();
    const cleared = side.calls.filter((call) => call.value === null).map((call) => call.type).sort().join("");
    assert.equal(cleared, version === 10 ? "abstw" : "bstw");
    assert.equal(plugin.agentWalkAttentionSent, null);
  }
});

test("Open agent card opens the walk's agent from its landing column", (t) => {
  const folder = "runs/bots/2026";
  const adjacent = link("quiet", folder) + link("ask", folder);
  const vault = makeVault(t, {
    config: { agents: { folder: "runs/bots" } },
    notes: {
      "work.md": [
        `- [ ] #task 🖼️ Adjacent ${adjacent} ^a`,
        `- [ ] #task Wrong year first ${link("ask", "runs/bots/2025")} ${link("ask", folder)}`,
        `- [ ] #task Alone ${link("ask", folder)}`,
        `- [ ] #task Default folder ${link("old")}`,
        "",
      ].join("\n"),
      [`${folder}/quiet.md`]: agentNote("quiet", "running"),
      [`${folder}/ask.md`]: agentNote("ask", "needs_you"),
      "agents/2026/old.md": agentNote("old", "review"),
    },
  });
  const opened = (line, ch) => {
    let request = null;
    vault.plugin.openAgentCard = (value) => { request = value; };
    const view = vault.caret("work.md", line, ch);
    assert.equal(vault.plugin.agentCardCommand(true, view.editor, view), true);
    vault.plugin.agentCardCommand(false, view.editor, view);
    delete vault.plugin.openAgentCard;
    return request.pathPart;
  };
  const { entries } = vault.queue();
  assert.deepEqual(entries.map((entry) => entry.line), [1, 2, 3], "only the configured folder walks");
  for (const entry of entries) assert.equal(opened(entry.lineNumber, entry.linkCh), entry.linkPath);
  const [first, second, third] = entries;
  assert.equal(first.linkCh, first.originalMarkdown.indexOf("]][[") + 4, "past the shared boundary");
  assert.equal(opened(0, first.linkCh - 2), `${folder}/quiet`, "the boundary itself belongs to the earlier link");
  assert.ok(second.linkCh > 0, "a dead first link still owns column 0");
  assert.equal(third.linkCh, 0);
  assert.equal(opened(3, 0), "agents/2026/old", "default-folder links keep their cards");
});

test("a change request settles a returned run but not a question", () => {
  const groupOf = (note) => {
    const facts = agentNoteFactsFromFrontmatter({ agent: "k", run: "r", evidence: 0, ...note });
    const [task] = vectorTasks({ "work.md": `- [ ] #task Work ${link("k")}` });
    return agentWalkQueueFromTasks([task], () => facts, {}).tier;
  };
  for (const [state, group] of [
    ["needs_you", "needs_you"], ["failed", "failed"], ["review", "review"], ["review_thin", "review"], ["Review ", "review"],
  ]) {
    assert.equal(groupOf({ state }), group, state);
    assert.equal(groupOf({ state, change_request: " " }), group, `${state}: blank request`);
    assert.equal(groupOf({ state, change_request: "0b0c" }), state === "needs_you" ? group : null, `${state}: sent back`);
    for (const next of ["newer", ["newer"], "[[agents/2026/newer]]"]) assert.equal(groupOf({ state, next }), null, state);
    for (const next of [null, "", [], [""]]) assert.equal(groupOf({ state, next }), group, `${state}: no successor`);
  }
});

test("only links Bob would count reach the queue", () => {
  const found = (line, folder = "agents") => agentWalkLinks(line, folder).map((item) => [item.linkPath, item.linkCh]);
  const good = "[[agents/2026/k|🤖 k]]";
  assert.deepEqual(found(`- [ ] #task ${good}`), [["agents/2026/k", 0]]);
  assert.deepEqual(found("- [ ] #task [[agents/2026/k.md#Notes|🤖 k]] [[agents/2026/k 2]]"),
    [["agents/2026/k", 0], ["agents/2026/k 2", 46]]);
  // Chips accept each of these; Bob does not.
  for (const line of [
    "[[Agents/2026/k]]", "[[agents/2026/k^frag]]", "[[agents/2026/k.MD]]", "[[agents/2026/.k]]", "[[agents/2026/a:b]]",
    "`open code [[agents/2026/k]]",
  ]) {
    assert.deepEqual(found(`- [ ] #task ${line}`), [], line);
  }
  assert.deepEqual(found(`- [ ] #task ${good}`, "agent"), []);
  assert.deepEqual(found("- [ ] #task [[runs+(x)/2026/k]] [[runsxx/2026/k]]", "runs+(x)"), [["runs+(x)/2026/k", 0]]);

  const albums = (stem) => stem === "eat";
  for (const live of ["work.md", "a/dash.md", "a/done/b.md", "done.md", "eat/list.md", "home/tracks/a.md", "a/eat/tracks/b.md"]) {
    assert.equal(agentWalkIsLivePath(live, albums), true, live);
  }
  for (const dead of [
    "", "dash.md", "Dash.md", "done/a.md", "eat/tracks/a.md", "eat/tracks/b/c.md", ".trash/a.md", "a/.b/c.md",
    "_templates/a.md", "a/_generated/b.md", "a/_conflicts/b.md",
  ]) {
    assert.equal(agentWalkIsLivePath(dead, albums), false, dead);
  }
});

test("the config rules are Bob's", () => {
  const read = (parsed) => agentWalkConfigFromParsed(parsed, "/c");
  for (const [parsed, folder] of [
    [null, "agents"], [undefined, "agents"], [{}, "agents"], [{ agents: null }, "agents"], [{ agents: {} }, "agents"],
    [{ agents: { folder: null } }, "agents"], [{ agents: { folder: " runs/bots// " } }, "runs/bots"],
    [{ agents: { folder: "a/./b" } }, "a/./b"],
    [{ agents: { folder: "x", evidence_link_hosts: ["GitHub.com", " a-b.dev "] } }, "x"],
    [{ agents: { folder: "x", evidence_link_hosts: null, machines: "bad", writer: 4 } }, "x"],
  ]) {
    assert.deepEqual({ ...read(parsed) }, { ok: true, folder }, JSON.stringify(parsed));
  }
  const relative = "agents.folder in /c must be a relative path without parent segments";
  for (const [parsed, message] of [
    [[], "parse /c: expected a mapping"], ["text", "parse /c: expected a mapping"],
    [{ agents: [] }, "agents in /c must be a mapping"], [{ agents: "agents" }, "agents in /c must be a mapping"],
    [{ agents: { folder: 3 } }, "agents.folder in /c must be a string"],
    [{ agents: { folder: "  " } }, "agents.folder in /c must not be empty"],
    ...["/abs", "../up", "a/../b", "./a", ".hidden", "a/.b", "."].map((folder) => [{ agents: { folder } }, relative]),
    [{ agents: { evidence_link_hosts: "github.com" } },
      "agents.evidence_link_hosts in /c must be a sequence of host names"],
    [{ agents: { evidence_link_hosts: [1], folder: 3 } },
      "agents.evidence_link_hosts in /c must contain only host names"],
    [{ agents: { evidence_link_hosts: ["Bad_Host"] } },
      'agents.evidence_link_hosts in /c contains invalid host "bad_host"'],
  ]) {
    assert.deepEqual({ ...read(parsed) }, { ok: false, message }, JSON.stringify(parsed));
  }
  const live = (fsModule) => agentWalkConfigLive({ configPath: "/c", fsModule, parseYaml: JSON.parse });
  const missing = Object.assign(new Error("gone"), { code: "ENOENT" });
  assert.equal(live({ statSync() { throw missing; }, readFileSync() { throw missing; } }).folder, "agents");
  assert.equal(live(null).folder, "agents", "a device with no filesystem has no config to break");
  const denied = Object.assign(new Error("denied"), { code: "EACCES" });
  assert.equal(live({ statSync: () => ({ mtimeMs: 1, size: 1 }), readFileSync() { throw denied; } }).message,
    "read /c: denied");
  let writes = 0;
  assert.equal(live({ statSync: () => ({ mtimeMs: writes += 1, size: 1 }), readFileSync: () => "{}" }), null,
    "a file still being written keeps the config the caller had");
});
