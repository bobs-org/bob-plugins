// A small in-memory vault with the Tasks plugin's cache on top, and the real
// ledger plugin class over it. Shared by the Gmail pill and the review group
// tests. Load it after setting `TZ` and `XDG_CONFIG_HOME`.
const assert = require("node:assert/strict");
const Module = require("node:module");

const Platform = { isDesktopApp: true };
class TestMarkdownView {}
class TestPlugin {
  constructor(app) { this.app = app; }
  addCommand(command) { (this.commands ||= []).push(command); }
  registerEvent(ref) { (this.refs ||= []).push(ref); }
}
const notices = [];
class TestNotice { constructor(message) { notices.push(String(message)); } }
class TestMenu {
  constructor() { this.items = []; TestMenu.last = this; }
  addItem(build) {
    const item = {
      setTitle(title) { this.title = title; return this; },
      setIcon(icon) { this.icon = icon; return this; },
      onClick(run) { this.run = run; return this; },
    };
    build(item);
    this.items.push(item);
    return this;
  }
  showAtMouseEvent() {}
}

const originalLoad = Module._load;
Module._load = function loadWithStubs(request, parent, isMain) {
  if (request === "obsidian") {
    return {
      MarkdownView: TestMarkdownView,
      Menu: TestMenu,
      Notice: TestNotice,
      Platform,
      Plugin: TestPlugin,
      normalizePath: (value) => value,
      parseYaml: () => ({}),
      setIcon: (node, name) => { node.iconName = name; },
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
Module._load = originalLoad;

const mail = (who, turn, turnSince) => ({ type: "[[mail]]", who, turn, turn_since: turnSince });

// --- A small vault ----------------------------------------------------------

class El {
  constructor(tag) {
    Object.assign(this, { tag, children: [], attrs: {}, handlers: {}, textContent: "", className: "" });
    const names = () => new Set(this.className.split(/\s+/).filter(Boolean));
    const write = (set) => { this.className = [...set].join(" "); };
    this.classList = {
      add: (name) => write(names().add(name)),
      remove: (name) => { const set = names(); set.delete(name); write(set); },
      contains: (name) => names().has(name),
    };
  }
  createEl(tag, { cls = "" } = {}) {
    const child = new El(tag);
    child.className = cls;
    this.children.push(child);
    return child;
  }
  setAttribute(name, value) { this.attrs[name] = String(value); }
  removeAttribute(name) { delete this.attrs[name]; }
  addEventListener(name, run) { this.handlers[name] = run; }
}

// Notes are strings; mail notes are their frontmatter objects.
class Vault {
  constructor(notes) {
    this.notes = new Map(Object.entries(notes));
    this.listeners = {};
    this.reads = [];
    this.holdReads = false;
    this.held = [];
    this.failReads = false;
    this.leaves = [];
    this.onLayout = [];
    const on = (event, run) => {
      (this.listeners[event] ||= []).push(run);
      return { event, run };
    };
    // Anything not listed here (`modify`, `process`, `create`, …) is a
    // write or an unplanned read, and throws when the pill calls it.
    this.app = {
      vault: {
        on,
        getAbstractFileByPath: (path) => (this.notes.has(path) ? this.file(path) : null),
        getMarkdownFiles: () => [...this.notes.keys()].map((path) => this.file(path)),
        cachedRead: (file) => this.read(file.path),
      },
      metadataCache: {
        on,
        getFileCache: (file) => this.cache(file.path),
        getFirstLinkpathDest: (target) => {
          const wanted = String(target).toLowerCase();
          const path = [...this.notes.keys()].find((candidate) => {
            const bare = candidate.replace(/\.md$/, "").toLowerCase();
            return bare === wanted || bare.endsWith(`/${wanted}`);
          });
          return path ? this.file(path) : null;
        },
      },
      workspace: {
        on: () => ({}),
        onLayoutReady: (run) => { this.onLayout.push(run); },
        trigger: () => {},
        iterateAllLeaves: (visit) => this.leaves.forEach(visit),
        revealLeaf: () => {},
        setActiveLeaf: (leaf) => { this.active = leaf; },
        getLeaf: (kind) => {
          assert.equal(kind, "tab");
          const leaf = {};
          leaf.openFile = async (file) => { this.openIn(leaf, file.path); };
          return leaf;
        },
      },
      plugins: {
        plugins: { "obsidian-tasks-plugin": { getTasks: () => this.tasks(), getState: () => this.tasksState } },
      },
    };
    this.tasksState = "Warm";
  }

  layoutReady() { this.onLayout.forEach((run) => run()); }

  file(path) { return { path, name: path.split("/").pop(), extension: "md" }; }

  emit(event, ...args) { for (const run of this.listeners[event] || []) run(...args); }

  read(path) {
    this.reads.push(path);
    if (this.failReads) return Promise.reject(new Error("read failed"));
    const text = this.notes.get(path);
    if (!this.holdReads) return Promise.resolve(text);
    return new Promise((resolve) => this.held.push(() => resolve(text)));
  }

  cache(path) {
    const note = this.notes.get(path);
    if (note && typeof note === "object") return { frontmatter: note };
    const at = (line) => ({ start: { line } });
    const cache = { listItems: [], links: [], tags: [] };
    String(note || "").split("\n").forEach((text, line) => {
      const item = /^\s*(?:[-*+]|\d+[.)])\s+(?:\[(.)\]\s)?/.exec(text);
      if (item) cache.listItems.push({ position: at(line), ...(item[1] === undefined ? {} : { task: item[1] }) });
      for (const [, link] of text.matchAll(/(?<!!)\[\[([^\]|]+)/g)) cache.links.push({ link, position: at(line) });
      for (const [tag] of text.matchAll(/(?<=\s)#[\w/-]+/g)) cache.tags.push({ tag, position: at(line) });
    });
    return cache;
  }

  // What the Tasks plugin caches: the task line alone, never its children,
  // and nothing from frontmatter or a fence.
  // Like Tasks, it hands back the same objects until a note changes.
  // `frozenTasks` holds that cache back, as when it lags an edit.
  tasks() {
    if (this.frozenTasks) return this.frozenTasks;
    const key = JSON.stringify([...this.notes]);
    if (this.taskCache && this.taskCache.key === key) return this.taskCache.tasks;
    const types = { " ": "TODO", "*": "TODO", "/": "IN_PROGRESS", "?": "ON_HOLD", x: "DONE", "-": "CANCELLED" };
    const tasks = [];
    for (const [path, note] of this.notes) {
      if (typeof note !== "string") continue;
      const lines = note.split("\n");
      const frontmatterEnd = lines[0] === "---" ? lines.indexOf("---", 1) : -1;
      let fenced = false;
      lines.forEach((text, lineNumber) => {
        if (lineNumber <= frontmatterEnd) return;
        if (/^\s*```/.test(text)) fenced = !fenced;
        const match = /^\s*(?:[-*+]|\d+[.)])\s+\[(.)\]\s+(.*)$/.exec(text);
        if (!match || fenced || !/(?:^|\s)#task(?:\s|$)/.test(match[2])) return;
        tasks.push({
          path,
          lineNumber,
          originalMarkdown: text,
          description: match[2],
          tags: match[2].match(/#[\w/-]+/g) || [],
          blockLink: (/ \^[A-Za-z0-9-]+$/.exec(text) || [""])[0],
          status: { symbol: match[1], type: types[match[1]] },
          id: (/\[id:: ([\w-]+)\]/.exec(text) || ["", ""])[1],
          dependsOn: (/\[dependsOn:: ([\w-]+)\]/.exec(text) || []).slice(1),
          isBlocked(all) {
            return all.some((other) =>
              this.dependsOn.includes(other.id) && !["DONE", "CANCELLED"].includes(other.status.type));
          },
        });
      });
    }
    this.taskCache = { key, tasks };
    return tasks;
  }

  edit(path, note) {
    this.notes.set(path, note);
    const leaf = this.leaves.find((candidate) => candidate.view.file.path === path);
    if (leaf) leaf.view.text = note;
    this.emit("changed", this.file(path));
  }

  remove(path) {
    this.notes.delete(path);
    this.emit("deleted", this.file(path));
  }

  openIn(leaf, path) {
    const view = new TestMarkdownView();
    view.file = this.file(path);
    view.text = this.notes.get(path);
    view.cursor = null;
    view.states = [];
    view.setEphemeralState = (state) => { view.states.push(state); };
    view.editor = {
      getValue: () => view.text,
      setCursor: (position) => { view.cursor = position; },
      scrollIntoView: () => {},
      focus: () => { view.focused = true; },
    };
    leaf.view = view;
    this.leaves.push(leaf);
    this.active = leaf;
  }

  // The live line the last jump landed on.
  get landed() {
    const view = this.active && this.active.view;
    return view && view.cursor ? view.text.split("\n")[view.cursor.line] : null;
  }
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

module.exports = { El, LedgerToolsPlugin, Platform, TestMenu, Vault, flush, mail, notices };
