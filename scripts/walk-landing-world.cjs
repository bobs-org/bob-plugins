// A small vault and a stand-in Obsidian that load the real bob-ledger-tools and
// bob-navigation-hotkeys builds together, with five tabs open in one group.
//
// Every `bob` process, refresh lane, and editor update goes into `world.log`
// with the fake clock's time, so a test can count work instead of timing it.
// `bob` answers from the vault's current text.
"use strict";

require("./hermetic-bob-env.cjs");
const Module = require("node:module");
const { mock } = require("node:test");
const { ModalStub } = require("./modal-harness.cjs");

const DAY = "2026-12-26";
const START = new Date(`${DAY}T09:00:00-05:00`).getTime();
const FRAME_MS = 16;
const BOB_MS = 40;
// Each save and read of a note. A landing makes several, so it takes longer
// than the 100 ms refresh timers its own write starts.
const DISK_MS = 60;

class MarkdownView {}

class PluginBase {
  constructor(app, manifest = {}) {
    this.app = app;
    this.manifest = manifest;
    this.cleanups = [];
  }
  addCommand(command) { return command; }
  addStatusBarItem() { return element(); }
  register(cleanup) { this.cleanups.push(cleanup); }
  registerCliHandler() {}
  registerDomEvent(target, type, handler, options) { target?.addEventListener?.(type, handler, options); }
  registerEditorExtension() {}
  registerEvent() {}
  registerInterval(id) { return id; }
  registerMarkdownCodeBlockProcessor() {}
  registerMarkdownPostProcessor() {}
  registerObsidianProtocolHandler() {}
  async loadData() { return null; }
  async saveData() {}
}

// Any DOM element the plugins build outside an editor. Nothing here is read back.
function element() {
  const node = {
    style: { setProperty() {}, removeProperty() {} }, dataset: {}, children: [],
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    querySelector: () => null, querySelectorAll: () => [], closest: () => null, contains: () => false,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 0, height: 0 }), getAttribute: () => null,
  };
  for (const name of ["createEl", "createSpan", "createDiv", "appendChild", "cloneNode"]) node[name] = () => element();
  for (const name of [
    "addClass", "removeClass", "toggleClass", "setText", "setAttr", "setAttribute", "removeAttribute", "empty", "remove",
    "detach", "append", "prepend", "replaceChildren", "addEventListener", "removeEventListener", "insertBefore",
  ]) node[name] = () => {};
  return node;
}

function events() {
  const handlers = new Map();
  return {
    on(name, handler) {
      handlers.set(name, [...(handlers.get(name) || []), handler]);
      return { name };
    },
    offref() {},
    trigger(name, ...args) { for (const handler of handlers.get(name) || []) handler(...args); },
  };
}

// The builds ask for `child_process` when they start `bob`, so the stubs stay
// in place for as long as the world lives.
let current = null;
const realLoad = Module._load;
const StateEffect = {
  define() {
    const type = { of: (value) => ({ value, is: (other) => other === type }) };
    return type;
  },
};
const inert = new Proxy(function inert() {}, {
  get: (_target, name) => (name === Symbol.toPrimitive ? () => "" : inert),
  apply: () => inert,
  construct: () => inert,
});
const STUBS = {
  obsidian: () => ({
    MarkdownRenderChild: class { constructor(el) { this.containerEl = el; } },
    MarkdownView,
    Modal: class extends ModalStub {},
    Notice: class { constructor(message) { current.note("notice", String(message)); } hide() {} },
    Platform: { isDesktopApp: true },
    Plugin: PluginBase,
    editorInfoField: { field: "info" },
    editorLivePreviewField: { field: "live" },
    normalizePath: (value) => value,
    parseYaml: () => ({}),
    setIcon() {},
  }),
  "@codemirror/state": () => ({
    Prec: { highest: (value) => value, high: (value) => value, low: (value) => value, lowest: (value) => value },
    RangeSetBuilder: class { add() {} finish() { return {}; } },
    StateEffect,
    StateField: { define: (spec) => ({ spec }) },
  }),
  "@codemirror/view": () => ({
    Decoration: { none: {}, line: inert, mark: inert, replace: inert, widget: inert, set: inert },
    EditorView: { updateListener: inert, domEventHandlers: inert, decorations: inert, editorAttributes: inert, theme: inert },
    ViewPlugin: { fromClass: (cls, spec) => ({ cls, spec }) },
    WidgetType: class {},
    keymap: inert,
  }),
  "@codemirror/language": () => ({ syntaxTree: () => ({ resolveInner: () => null, iterate() {} }) }),
  child_process: () => ({ ...realLoad("node:child_process"), execFile: (...args) => current.bob(...args) }),
};
STUBS["node:child_process"] = STUBS.child_process;
const loaded = new Map();
function loadStub(request, parent, isMain) {
  if (!Object.hasOwn(STUBS, request)) return realLoad.call(this, request, parent, isMain);
  if (!loaded.has(request)) loaded.set(request, STUBS[request]());
  return loaded.get(request);
}

// What `bob` says in a vault with no albums, bank, mail, or snapshots.
const EMPTY = { schema_version: 1, ok: true };
const REPLIES = {
  __catalog: { ...EMPTY, protocol: 1, features: ["props_v1", "props_contract_v1", "props_ref_contract_v1", "props_prose_contract_v1", "props_ref_reparent_v1"] },
  albums: { ...EMPTY, albums: [], catalogs: [], counts: { albums: 0, records: 0, roots: 0, errors: 0, warnings: 0 } },
  bank: { ...EMPTY, teaching_empty: true, state: "teaching_empty", status: "teaching_empty", today: DAY },
  gmail: { ...EMPTY, threads: [], diagnostics: [], duplicates: [], shown: 0, total: 0, skipped_malformed: 0, truncated: false },
  logs: { ...EMPTY, query: null, half_life_days: 7, logs: [] },
  notebooks: { ...EMPTY, notebooks: [], catalogs: [], counts: { notebooks: 0, roots: 0, errors: 0, warnings: 0 } },
  props: { ...EMPTY, capabilities: ["props_v1", "props_contract_v1"], path: "note.md", note_kind: "area", fingerprint: null, frontmatter: { state: "valid", error: null }, properties: [] },
  snapshots: { ...EMPTY, command: "snapshots.list", capabilities: ["snapshots_v1"], subjects: [] },
  themes: { ...EMPTY, today: DAY, window_days: 90, counts: { known: 0, listed: 0, today: 0, hidden: 0 }, themes: [], hints: [], renamed_reappeared: [], warnings: [] },
};

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const flush = () => new Promise((resolve) => setImmediate(resolve));

async function createWalkLandingWorld() {
  Module._load = loadStub;
  mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: START });
  const listeners = new Map();
  global.window = {
    addEventListener: (type, handler) => listeners.set(type, [...(listeners.get(type) || []), handler]),
    removeEventListener() {},
    requestAnimationFrame: (callback) => setTimeout(callback, FRAME_MS),
    cancelAnimationFrame: (id) => clearTimeout(id),
    setTimeout: (callback, ms) => setTimeout(callback, ms),
    clearTimeout: (id) => clearTimeout(id),
    setInterval: (callback, ms) => setInterval(callback, ms),
    clearInterval: (id) => clearInterval(id),
  };

  // Notes: a project, the areas it can belong to, and rows due for review in
  // two of them. `bob` counts open rows, so an answer changes what it says.
  const notes = new Map([
    ["boat.md", { type: "project", parent: "[[garden]]", lines: ["- [*] #task Paint the hull [fresh:: 2026-12-01]", "- [ ] #task Buy rope [fresh:: 2026-12-26]"] }],
    ["garden.md", { type: "area", parent: "[[area]]", lines: ["- [*] #task Prune the roses [fresh:: 2026-12-01]"] }],
    ["house.md", { type: "area", parent: "[[area]]", lines: ["Nothing due."] }],
    ["money.md", { type: "area", parent: "[[area]]", lines: ["Nothing due."] }],
    ["trip.md", { type: "project", parent: "[[house]]", lines: ["- [ ] #task Book a train [fresh:: 2026-12-26]"] }],
    ["work.md", { type: "area", parent: "[[area]]", lines: ["Nothing due."] }],
  ].map(([path, note]) => [path, {
    file: { path, name: path, basename: path.slice(0, -3), extension: "md", stat: { mtime: START, size: 1 } },
    frontmatter: { type: `[[${note.type}]]`, parent: note.parent, ...(note.type === "project" ? { status: "wip" } : {}) },
    kind: note.type,
    text: `# ${path}\n\n${note.lines.join("\n")}\n`,
  }]));
  const openRows = (text) => text.split("\n").filter((line) => /^- \[[ *]\] #task/.test(line)).length;

  const world = { log: [], notes, now: () => Date.now() - START };
  current = world;
  world.note = (kind, detail) => world.log.push({ kind, detail, at: world.now() });
  world.count = (kind, detail) =>
    world.log.filter((item) => item.kind === kind && (detail === undefined || item.detail === detail)).length;

  function bobReport(command) {
    const paths = [...notes].filter(([, note]) => note.kind === command.slice(0, -1)).map(([path]) => path);
    const stem = (path) => path.slice(0, -3);
    if (command === "areas") {
      return {
        schema_version: 1, ok: true, command: "list", root: { path: "area.md", stem: "area", state: "found" },
        areas: paths.map((path) => {
          const today = [...notes.values()]
            .filter((note) => note.file.path === path || note.frontmatter.parent === `[[${stem(path)}]]`)
            .reduce((sum, note) => sum + openRows(note.text), 0);
          return {
            path, stem: stem(path), link: stem(path), title: stem(path), titled: false, summary: null,
            parent: "area.md", parent_raw: "[[area]]", depth: 1, top: stem(path), hue: "blue", hue_source: "color",
            children: [], projects: { direct: 1, subtree: 1 }, today: { direct: today, subtree: today }, issues: [],
          };
        }),
        catalogs: [], findings: [],
        counts: { areas: paths.length, top_level: paths.length, hosts: 0, errors: 0, warnings: 0, catalogs: { current: 0, missing: 0, stale: 0, damaged: 0 } },
      };
    }
    if (command === "projects") {
      return {
        schema_version: 1, ok: true, command: "list", today: DAY,
        projects: paths.map((path) => ({
          path, stem: stem(path), status: "wip", state: "open", criterion: "Done.",
          parent: `${notes.get(path).frontmatter.parent.slice(2, -2)}.md`, children: [], closed_on: null,
          prj: { line: 3, mark: " ", hidden: false, scheduled: null }, blocked: null,
          tasks: { open: openRows(notes.get(path).text), shown: openRows(notes.get(path).text), today: 0 },
        })),
        catalogs: [], findings: [], counts: { projects: paths.length, catalogs: 0, errors: 0, warnings: 0 },
      };
    }
    return REPLIES[command] || null;
  }
  world.bob = (_path, args, _options, callback) => {
    world.note("bob", args.slice(0, 2).join(" "));
    const report = bobReport(args[0]);
    setTimeout(() => (report
      ? callback(null, JSON.stringify(report), "")
      : callback(Object.assign(new Error("unknown command"), { code: 2 }), "", "unknown command")), BOB_MS);
    return { stdin: { on() {}, write() {}, end() {} }, kill() {}, on() {} };
  };

  const vault = events();
  const metadataCache = events();
  const workspace = events();
  const shown = { leaf: null };
  const write = (path, text) => {
    const note = notes.get(path);
    if (note.text === text) return;
    note.text = text;
    note.file.stat = { mtime: Date.now(), size: text.length };
    world.note("write", path);
    vault.trigger("modify", note.file);
    setTimeout(() => {
      taskList = null;
      metadataCache.trigger("changed", note.file, text, metadataCache.getFileCache(note.file));
      workspace.trigger("obsidian-tasks-plugin:cache-update", { tasks: tasks(), state: "Warm" });
    }, 10);
  };

  // One tab. Its editor logs every update with whether anyone could see it, and
  // remembers what its card said then.
  function openTab(path) {
    const leaf = { getViewState: () => ({ type: "markdown", state: {} }), parent: null };
    const editor = {
      cursor: { line: 0, ch: 0 }, text: notes.get(path).text,
      getValue: () => editor.text,
      setValue(text) { editor.text = text; },
      getCursor: () => ({ ...editor.cursor }),
      setCursor(at, ch) { editor.cursor = typeof at === "object" ? { line: at.line, ch: at.ch || 0 } : { line: at, ch: ch || 0 }; },
      getLine: (line) => editor.text.split("\n")[line],
      lineCount: () => editor.text.split("\n").length,
      getScrollInfo: () => null,
      scrollIntoView() {},
      focus() {},
      cm: {
        dom: { ...element(), checkVisibility: () => shown.leaf === leaf },
        state: { field: (field) => (field.field === "live" ? true : field.field === "info" ? leaf.view : undefined) },
        dispatch({ effects }) {
          const cards = [effects].flat().filter((effect) => world.cardEffects().some((type) => effect?.is(type)));
          world.note(cards.length ? "card" : "marks", shown.leaf === leaf ? "shown" : "hidden");
          if (cards.length) leaf.card = world.card(leaf.view.file.path);
        },
      },
    };
    leaf.view = Object.assign(new MarkdownView(), {
      file: notes.get(path).file, editor, leaf, containerEl: element(), contentEl: element(),
      getMode: () => "source", getViewType: () => "markdown", getState: () => ({ mode: "source", source: false }),
      save: async () => {
        write(leaf.view.file.path, editor.text);
        await wait(DISK_MS);
      },
      requestSave: Object.assign(() => {}, { cancel() {} }),
    });
    leaf.openFile = async (file) => {
      await flush();
      world.note("open", file.path);
      leaf.view.file = file;
      editor.text = notes.get(file.path).text;
      editor.cursor = { line: 0, ch: 0 };
      setTimeout(() => {
        workspace.trigger("file-open", file);
        workspace.trigger("active-leaf-change", leaf);
      }, 0);
      setTimeout(() => workspace.trigger("layout-change"), 10);
    };
    return leaf;
  }
  // The refresh effect of every property-card host.
  world.cardEffects = () => Object.values(world.ledger)
    .filter((host) => typeof host?.ensureRefreshEffect === "function")
    .map((host) => host.ensureRefreshEffect());
  const leaves = ["boat.md", "house.md", "money.md", "trip.md", "work.md"].map(openTab);
  world.leaves = leaves;
  shown.leaf = leaves[0];

  // Show another tab, as a click on its header would.
  world.show = (path) => {
    const leaf = leaves.find((item) => item.view.file.path === path);
    shown.leaf = leaf;
    workspace.activeLeaf = leaf;
    setTimeout(() => {
      workspace.trigger("active-leaf-change", leaf);
      workspace.trigger("file-open", leaf.view.file);
    }, 0);
    setTimeout(() => workspace.trigger("layout-change"), 10);
  };

  // Change a note's text from the tab that shows it, and save it.
  world.edit = (path, change) => {
    const { editor, save } = leaves.find((item) => item.view.file.path === path).view;
    editor.setValue(change(editor.text));
    return save();
  };

  // Like the Tasks plugin, keep one list until a note changes.
  const STATUS = { " ": "TODO", "*": "ON_HOLD", x: "DONE" };
  let taskList = null;
  function tasks() {
    taskList ||= [...notes].flatMap(([path, note]) => note.text.split("\n").flatMap((line, lineNumber) => {
      const match = /^- \[(.)\] #task (.*)$/.exec(line);
      if (!match) return [];
      return [{
        status: { type: STATUS[match[1]], symbol: match[1], name: "" }, tags: ["#task"], path, lineNumber,
        description: match[2], originalMarkdown: line, isBlocked: () => false,
      }];
    }));
    return taskList;
  }

  const plugins = { "obsidian-tasks-plugin": { getTasks: tasks, getState: () => "Warm" } };
  Object.assign(vault, {
    adapter: { getBasePath: () => "/vault", basePath: "/vault", exists: async () => true, mkdir: async () => {}, write: async () => {}, append: async () => {} },
    getMarkdownFiles: () => [...notes.values()].map((note) => note.file),
    getFiles: () => vault.getMarkdownFiles(),
    getAbstractFileByPath: (path) => notes.get(path)?.file || null,
    getFileByPath: (path) => notes.get(path)?.file || null,
    read: async (file) => {
      await wait(DISK_MS);
      return notes.get(file.path).text;
    },
    cachedRead: async (file) => notes.get(file.path).text,
    getConfig: () => true,
  });
  Object.assign(metadataCache, {
    getFileCache: (file) => (notes.has(file?.path) ? { frontmatter: notes.get(file.path).frontmatter } : null),
    getCache: (path) => (notes.has(path) ? { frontmatter: notes.get(path).frontmatter } : null),
    getFirstLinkpathDest: (link) => notes.get(`${String(link).replace(/\.md$/, "")}.md`)?.file || null,
    resolvedLinks: {}, unresolvedLinks: {},
  });
  Object.assign(workspace, {
    activeLeaf: leaves[0], layoutReady: true, containerEl: element(),
    onLayoutReady: (callback) => setTimeout(callback, 0),
    getLeavesOfType: (type) => (type === "markdown" ? leaves : []),
    iterateAllLeaves: (visit) => leaves.forEach((leaf) => visit(leaf)),
    iterateRootLeaves: (visit) => leaves.forEach((leaf) => visit(leaf)),
    getActiveFile: () => workspace.activeLeaf.view.file,
    getActiveViewOfType: (type) => (type === MarkdownView ? workspace.activeLeaf.view : null),
    getLeaf: () => workspace.activeLeaf,
    getMostRecentLeaf: () => workspace.activeLeaf,
    setActiveLeaf() {},
    updateOptions() {},
  });
  const storage = new Map();
  const app = {
    vault, metadataCache, workspace, plugins: { plugins, enabledPlugins: new Set() },
    commands: { commands: { "app:reload": { callback() {} } }, executeCommandById: () => false }, keymap: { pushScope() {}, popScope() {} },
    fileManager: {}, setting: {}, internalPlugins: { plugins: {}, getPluginById: () => null },
    loadLocalStorage: (key) => storage.get(key) ?? null, saveLocalStorage: (key, value) => storage.set(key, value),
  };

  const load = async (id) => {
    const plugin = new (require(`../plugins/${id}/main.js`))(app, { id, dir: `.obsidian/plugins/${id}` });
    plugins[id] = plugin;
    await plugin.onload();
    return plugin;
  };
  world.app = app;
  world.ledger = await load("bob-ledger-tools");
  world.navigation = await load("bob-navigation-hotkeys");
  // What a project or area card says: a project's open rows, an area's today.
  world.card = (path) => {
    const kind = notes.get(path).kind;
    const patch = world.ledger.homeCardLivePatchFor?.(path, kind, { kind, lifecycle: null });
    return patch && (kind === "project" ? patch.open : patch.today);
  };
  world.key = (key) => {
    for (const handler of listeners.get("keydown") || []) {
      handler({ key, code: `Key${key.toUpperCase()}`, altKey: true, view: window, timeStamp: performance.now(), preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() {}, target: element() });
    }
  };
  // Run the clock in small steps, letting promises settle between them.
  world.pass = async (ms, until = () => false) => {
    for (let spent = 0; spent < ms && !until(); spent += 5) {
      mock.timers.tick(5);
      await flush();
    }
  };
  // The lanes start once the layout is ready.
  await world.pass(5000, () => world.ledger.burstRefreshCoordinator);
  const coordinator = world.ledger.burstRefreshCoordinator;
  const runLane = coordinator.run;
  // A hold lets `bypass` and `continuation` work through, so that is not a lane
  // the landing has to wait for.
  coordinator.run = (lane, work, options) => runLane(lane, () => {
    world.note(options?.bypass || options?.continuation ? "through" : "lane", String(lane));
    return work();
  }, options);
  world.close = () => {
    for (const plugin of [world.navigation, world.ledger]) {
      try { plugin.onunload?.(); } catch (_error) { /* the world is going away */ }
    }
    mock.timers.reset();
    Module._load = realLoad;
    delete global.window;
    current = null;
  };
  return world;
}

module.exports = { DAY, createWalkLandingWorld };
