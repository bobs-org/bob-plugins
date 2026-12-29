// Loads the ledger-tools bundle over the real CodeMirror state and view
// packages, with the Obsidian editor fields and folding stubbed, and builds
// the smallest plugin that carries the TODO marks.
"use strict";
const Module = require("node:module");
const { EditorState, StateEffect, StateField, RangeSetBuilder } = require("@codemirror/state");

const livePreview = StateField.define({ create: () => true, update: (value) => value });
const info = StateField.define({ create: () => ({ file: { path: "note.md" } }), update: (value) => value });
const unfoldEffect = StateEffect.define();
const foldEffect = StateEffect.define();
// What Obsidian folds under a list item: the lines that are indented deeper.
function foldable(state, from) {
  const depth = (text) => /^\s*/.exec(text)[0].length;
  const first = state.doc.lineAt(from);
  let last = first;
  for (let at = first.number + 1; at <= state.doc.lines && depth(state.doc.line(at).text) > depth(first.text); at += 1) last = state.doc.line(at);
  return last === first ? null : { from: first.to, to: last.to };
}
// Folds the test set for the state it dispatches on.
let folds = [];

const notices = [];
const Platform = { isDesktopApp: true };
class Empty {}
class Child {
  constructor(el) {
    this.el = el;
    this.cleanups = [];
  }
  register(cleanup) { this.cleanups.push(cleanup); }
}

const originalLoad = Module._load;
Module._load = function loadWithStubs(request, parent, isMain) {
  if (request === "obsidian") {
    return {
      MarkdownRenderChild: Child,
      MarkdownView: Empty,
      Notice: class { constructor(text) { notices.push(text); } },
      Platform,
      Plugin: Empty,
      normalizePath: (value) => value,
      parseYaml: (text) => JSON.parse(text || "{}"),
      editorLivePreviewField: livePreview,
      editorInfoField: info,
    };
  }
  if (request === "@codemirror/language") {
    return {
      syntaxTree: () => null,
      unfoldEffect,
      foldEffect,
      foldable,
      foldedRanges: () => {
        const builder = new RangeSetBuilder();
        const { Decoration } = originalLoad("@codemirror/view", parent, isMain);
        for (const [from, to] of folds) builder.add(from, to, Decoration.replace({}));
        return builder.finish();
      },
    };
  }
  return originalLoad.call(this, request, parent, isMain);
};
const LedgerTools = require("../plugins/bob-ledger-tools/main.js");
Module._load = originalLoad;
const { helpers } = LedgerTools;

// `stored` is the plugin's saved data; the returned object records what the
// plugin registered and wrote.
function makePlugin({ stored = {}, app = {} } = {}) {
  const gates = new Set();
  return Object.assign(Object.create(LedgerTools.prototype), {
    app: { workspace: { events: [], trigger(name) { this.events.push(name); } }, ...app },
    gates,
    stored,
    commands: new Map(),
    extensions: [],
    processors: [],
    cleanups: [],
    refreshes: 0,
    documents: [],
    applyMarkGateClass(name, on) { gates[on ? "add" : "delete"](name); },
    registerMarkGatePopoutSync() {},
    markGateDocuments() { return this.documents; },
    addCommand(command) { this.commands.set(command.id, command); },
    registerEditorExtension(extension) { this.extensions.push(extension); },
    registerMarkdownPostProcessor(run, order) { this.processors.push({ run, order }); },
    register(cleanup) { this.cleanups.push(cleanup); },
    refreshTaskTagMarkEditors() { this.refreshes += 1; },
    async loadLedgerToolsPluginData() { return this.stored; },
    async saveLedgerToolsPluginDataPatch(patch) { Object.assign(this.stored, patch); },
  });
}

// A view as the extension sees it: no DOM, the whole note visible. `file` is
// the note's shared file object, `extra` the rest of its editor info.
function makeView(text, selection, file = { path: "note.md" }, extra = {}) {
  const view = {
    state: EditorState.create({
      doc: text,
      selection,
      extensions: [livePreview, info.init(() => ({ file, ...extra }))],
    }),
    dispatched: [],
    focused: false,
    get visibleRanges() { return [{ from: 0, to: this.state.doc.length }]; },
    dispatch(spec) { this.dispatched.push(spec); },
    focus() { this.focused = true; },
  };
  return view;
}

// Drives one registered ViewPlugin class the way CodeMirror does.
function mountExtension(extension, view) {
  // Prec.highest(ViewPlugin) → the plugin spec's constructor.
  const instance = (extension.inner || extension).create(view);
  return {
    view,
    instance,
    painted: () => decorationsOf(instance.decorations, view.state.doc.toString()),
    dispatch(change) {
      const transaction = view.state.update(change);
      const startState = view.state;
      view.state = transaction.state;
      instance.update({
        view,
        startState,
        state: view.state,
        transactions: [transaction],
        changes: transaction.changes,
        docChanged: transaction.docChanged,
        selectionSet: Boolean(transaction.selection),
        viewportChanged: false,
      });
    },
  };
}

// A vault of `path → text`, with Obsidian's events, link resolution by name,
// and reads that finish when the test says so.
class Vault {
  constructor(notes) {
    this.files = new Map();
    this.texts = new Map();
    this.handlers = new Map();
    this.reads = [];
    this.pending = [];
    this.opened = [];
    this.now = 0;
    this.jobs = [];
    this.clock = 0;
    for (const [path, text] of Object.entries(notes)) this.write(path, text);
    const on = (scope) => (name, run) => {
      const key = `${scope}:${name}`;
      this.handlers.set(key, [...(this.handlers.get(key) || []), run]);
      return {};
    };
    this.app = {
      vault: {
        on: on("vault"),
        getAbstractFileByPath: (path) => this.files.get(path) || null,
        cachedRead: (file) => {
          this.reads.push(file.path);
          const text = this.texts.get(file.path);
          return new Promise((resolve, reject) => this.pending.push({ path: file.path, resolve: () => resolve(text), reject }));
        },
      },
      metadataCache: {
        on: on("cache"),
        getCache: () => null,
        getFirstLinkpathDest: (linkpath) => {
          const name = String(linkpath).replace(/\.md$/, "");
          return this.files.get(`${name}.md`) ||
            [...this.files.values()].find((file) => file.path.endsWith(`/${name}.md`)) || null;
        },
      },
      workspace: {
        events: [],
        on: on("workspace"),
        trigger(name) { this.events.push(name); },
        getLeavesOfType: () => [],
        openLinkText: (...args) => { this.opened.push(args); return Promise.resolve(); },
      },
    };
    // The plugin's timers, run by `settle`.
    this.timers = {
      now: () => this.now,
      set: (run, ms) => {
        const job = { run, at: this.now + ms, id: (this.clock += 1) };
        this.jobs.push(job);
        return job.id;
      },
      clear: (id) => { this.jobs = this.jobs.filter((job) => job.id !== id); },
    };
  }
  // Saved text, as a file on disk: a new revision and no event.
  write(path, text) {
    const file = this.files.get(path) || { path, extension: "md", stat: { mtime: 0, size: 0 } };
    file.stat = { mtime: file.stat.mtime + 1, size: text.length };
    this.files.set(path, file);
    this.texts.set(path, text);
    return file;
  }
  fire(name, ...args) { for (const run of this.handlers.get(name) || []) run(...args); }
  // Obsidian saves, then its index reads the file.
  save(path, text) { this.fire("cache:changed", this.write(path, text), text); }
  rename(from, to) {
    const file = this.files.get(from);
    this.files.delete(from);
    file.path = to;
    this.files.set(to, file);
    this.texts.set(to, this.texts.get(from));
    this.fire("vault:rename", file, from);
  }
  delete(path) {
    const file = this.files.get(path);
    this.files.delete(path);
    this.fire("vault:delete", file);
  }
  // Run timers that are due within `ms`, and let every read finish.
  async settle(ms = 1000) {
    const until = this.now + ms;
    for (;;) {
      await new Promise(setImmediate);
      if (this.pending.length) {
        for (const read of this.pending.splice(0)) read.resolve();
        continue;
      }
      if (!this.tick(until)) break;
    }
    this.now = until;
  }
  // The next timer due by `until`.
  tick(until = Infinity) {
    const [job] = this.jobs.filter(({ at }) => at <= until).sort((a, b) => a.at - b.at || a.id - b.id);
    if (!job) return false;
    this.jobs = this.jobs.filter((entry) => entry !== job);
    this.now = Math.max(this.now, job.at);
    job.run();
    return true;
  }
}

// A plugin over a vault, with its marks set up and its timers in the test's
// hands. `refreshes` counts repaints of the links.
function makeVaultPlugin(notes, options = {}) {
  const vault = new Vault(notes);
  const plugin = makePlugin({ ...options, app: vault.app });
  Object.assign(plugin, {
    taskTodoTimers: vault.timers,
    registerEvent() {},
    registerDomEvent(doc, name, run) { (doc.watchers ||= {})[name] = run; },
    taskLinkMarksEnabled: true,
    agentChipsEnabled: true,
    dependencyChipsEnabled: true,
    chipRefreshes: 0,
    scheduleDependencyChipsRefresh() { this.chipRefreshes += 1; },
    burstRefreshScheduleLane: () => false,
    burstRefreshRunLane: (_lane, work) => work(),
    taskLinkMarkReadingFrame: (run) => vault.timers.set(run, 1),
    linkRefreshes: 0,
  });
  const refresh = plugin.refreshTaskTodoLinks;
  plugin.refreshTaskTodoLinks = function counted() {
    this.linkRefreshes += 1;
    refresh.call(this);
  };
  plugin.setupTaskTodoMarks();
  plugin.linkRefreshes = 0;
  plugin.chipRefreshes = 0;
  // An open editor on a note: `edit` types without saving.
  const open = (path, text = vault.texts.get(path), extra) => {
    const view = makeView(text, undefined, vault.files.get(path), extra);
    const editor = mountExtension(plugin.extensions[1], view);
    view.dispatch = (spec) => editor.dispatch(spec);
    return Object.assign(editor, {
      edit: (needle, insert, remove = 0) => {
        const from = view.state.doc.toString().indexOf(needle);
        editor.dispatch({ changes: { from, to: from + remove, insert } });
      },
      close: () => editor.instance.destroy(),
      pills: () => editor.painted().map(({ at, pill }) => [view.state.doc.sliceString(Math.max(0, at - 6), at), pill.text]),
    });
  };
  return { plugin, vault, open, api: plugin.taskTodosApi() };
}

// Every decoration, as `{ from, to, className }` or `{ at, pill }`.
function decorationsOf(set, text) {
  const out = [];
  set.between(0, text.length, (from, to, value) => {
    out.push(
      from === to
        ? { at: from, pill: value.spec.widget.model }
        : { text: text.slice(from, to), className: value.spec.class },
    );
  });
  return out;
}

module.exports = {
  Platform,
  helpers,
  notices,
  livePreview,
  info,
  unfoldEffect,
  foldEffect,
  setFolds(next) { folds = next; },
  makePlugin,
  makeVaultPlugin,
  makeView,
  mountExtension,
  decorationsOf,
};
