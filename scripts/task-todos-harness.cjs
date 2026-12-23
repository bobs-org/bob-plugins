// Loads the ledger-tools bundle over the real CodeMirror state and view
// packages, with the Obsidian editor fields and folding stubbed, and builds
// the smallest plugin that carries the TODO marks.
"use strict";
const Module = require("node:module");
const { EditorState, StateEffect, StateField, RangeSetBuilder } = require("@codemirror/state");

const livePreview = StateField.define({ create: () => true, update: (value) => value });
const info = StateField.define({ create: () => ({ file: { path: "note.md" } }), update: (value) => value });
const unfoldEffect = StateEffect.define();
// Folds the test set for the state it dispatches on.
let folds = [];

const notices = [];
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
      Plugin: Empty,
      normalizePath: (value) => value,
      parseYaml: () => ({}),
      editorLivePreviewField: livePreview,
      editorInfoField: info,
    };
  }
  if (request === "@codemirror/language") {
    return {
      syntaxTree: () => null,
      unfoldEffect,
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
const { helpers } = require("../plugins/bob-ledger-tools/main.js");
Module._load = originalLoad;

function mixinMethods(...classes) {
  const methods = {};
  for (const mixin of classes) {
    for (const name of Object.getOwnPropertyNames(mixin.prototype)) {
      if (name !== "constructor") methods[name] = mixin.prototype[name];
    }
  }
  return methods;
}

// `stored` is the plugin's saved data; the returned object records what the
// plugin registered and wrote.
function makePlugin({ stored = {} } = {}) {
  const gates = new Set();
  const plugin = {
    ...mixinMethods(
      helpers.BobLedgerToolsTaskAnatomyMarksMixin,
      helpers.BobLedgerToolsTaskTodosMixin,
      helpers.BobLedgerToolsTaskTodosReadingMixin,
    ),
    app: { workspace: { events: [], trigger(name) { this.events.push(name); } } },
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
  };
  return plugin;
}

// A view as the extension sees it: no DOM, the whole note visible.
function makeView(text, selection) {
  const view = {
    state: EditorState.create({ doc: text, selection, extensions: [livePreview, info] }),
    dispatched: [],
    focused: false,
    get visibleRanges() { return [{ from: 0, to: this.state.doc.length }]; },
    dispatch(spec) { this.dispatched.push(spec); },
    focus() { this.focused = true; },
  };
  return view;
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
  helpers,
  notices,
  livePreview,
  unfoldEffect,
  setFolds(next) { folds = next; },
  makePlugin,
  makeView,
  decorationsOf,
};
