// Bob Ledger Tools live against a fake vault that fires the events Obsidian and
// Tasks would. The real debounces run on a mock clock, and a stand-in for
// navigation's `walkMode` v10 records the marks. Shared by the agent walk and
// REVIEW lane tests.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const Module = require("node:module");
const { agentWalkFixture, vectorNoteFrontmatter, vectorTasks } = require("./agent-walk-vector-helpers.cjs");

class Node {
  constructor(cls = "") {
    this.children = [];
    this.attrs = {};
    this.text = "";
    this.listeners = {};
    this.classes = new Set(String(cls).split(/\s+/).filter(Boolean));
    this.classList = {
      add: (name) => this.classes.add(name),
      remove: (name) => this.classes.delete(name),
      contains: (name) => this.classes.has(name),
    };
  }
  createEl(tag, options = {}) {
    const child = new Node(options.cls);
    child.tag = tag;
    child.parentNode = this;
    child.setText(options.text);
    for (const key of ["title", "href"]) if (options[key]) child.attrs[key] = options[key];
    Object.assign(child.attrs, options.attr);
    this.children.push(child);
    return child;
  }
  insertBefore(child, anchor) {
    if (anchor.parentNode !== this) throw new Error("the anchor is not a child");
    child.parentNode?.removeChild(child);
    this.children.splice(this.children.indexOf(anchor), 0, child);
    child.parentNode = this;
    return child;
  }
  removeChild(child) {
    this.children.splice(this.children.indexOf(child), 1);
    child.parentNode = null;
    return child;
  }
  get previousElementSibling() { return this.parentNode?.children[this.parentNode.children.indexOf(this) - 1] || null; }
  createDiv(options) { return this.createEl("div", options); }
  get cls() { return [...this.classes].join(" "); }
  get className() { return this.cls; }
  set cls(value) { this.classes = new Set(String(value).split(/\s+/).filter(Boolean)); }
  addClass(name) { this.classes.add(name); }
  empty() { for (const child of this.children) child.parentNode = null; this.children = []; this.text = ""; }
  setText(value) { this.text = String(value == null ? "" : value); this.children = []; }
  setAttribute(key, value) { this.attrs[key] = String(value); }
  getAttribute(key) { return Object.hasOwn(this.attrs, key) ? this.attrs[key] : null; }
  hasAttribute(key) { return Object.hasOwn(this.attrs, key); }
  removeAttribute(key) { delete this.attrs[key]; }
  addEventListener(type, handler) { this.listeners[type] = handler; }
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

function makeVault(t, { notes = {}, config = {}, navOptions = {}, warm = true, indexed = true } = {}) {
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
  const triggers = [];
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
      offref() {}, onLayoutReady() {}, trigger: (event) => { triggers.push(event); },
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
    app, sources, files, caches, counts, fire, index, reindexTasks, setConfig, tasksApi, triggers,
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
    // What the daily note's own events would load, without their file reads.
    loadToday() {
      const now = new Date();
      const daily = plugin.currentTodayDailyPath(now);
      const text = sources.get(daily) || "";
      plugin.rebuildTodayCache(text, daily, now);
      plugin.rebuildSnoozedCache(text, daily, now, { zone: "UTC" });
      vault.flush();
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
  // Unindexed, Tasks is warm but Obsidian has read no note's metadata yet.
  for (const [notePath, text] of Object.entries(notes)) (indexed ? vault.write : vault.put)(notePath, text);
  if (!indexed) vault.reindexTasks();
  vault.flush();
  return vault;
}

module.exports = { LedgerToolsPlugin, Node, TestMarkdownView, agentNote, link, makeNav, makeVault };
