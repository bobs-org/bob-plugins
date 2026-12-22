"use strict";
require("./hermetic-bob-env.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { ChangeSet, EditorState, StateField } = require("@codemirror/state");
const fake = path.join(__dirname, "fake-sase.cjs");
const note = "A #1/é.md";

async function loadPlugin(t, { mobile = false, missing = false, live = false, enabled, editorSuggest } = {}) {
  const editorInfoField = StateField.define({ create: () => ({ file: { path: note } }), update: v => v });
  const editorLivePreviewField = StateField.define({ create: () => live, update: v => v });
  const loads = [];
  const events = {};
  const views = [];
  const on = (event, callback) => { events[event] = callback; };
  const compiled = fs.readFileSync(require.resolve("../plugins/bob-sase/main.js"), "utf8");
  const pluginModule = { exports: {} };
  const scopes = [];
  class Scope {
    constructor() { this.keys = {}; }
    register(modifiers, key, run) { this.keys[[...modifiers, key].join("+")] = run; }
  }
  const load = name => {
    if (name === "obsidian") return { Platform: { isMobile: mobile }, Scope, editorInfoField, editorLivePreviewField };
    if (name.startsWith("@codemirror/")) return require(name);
    loads.push(name);
    if (missing) throw Error("Unavailable");
    return require(name);
  };
  new Function("require", "module", compiled)(load, pluginModule);
  const instance = new pluginModule.exports();
  Object.assign(instance, {
    app: {
      keymap: {
        scopes, pushScope(scope) { scopes.push(scope); },
        popScope(scope) { scopes.splice(scopes.indexOf(scope), 1); },
      },
      workspace: { editorSuggest, on, onLayoutReady(fn) { fn(); }, getLeavesOfType() { return views.map(view => ({ view })); } },
      vault: { on, adapter: { getBasePath: () => __dirname } },
    },
    registerMarkdownCodeBlockProcessor(language, fn) { this.processor = { language, fn }; },
    registerEditorExtension(extension) { this.extension = [editorInfoField, editorLivePreviewField, extension]; },
    commands: {}, addCommand(command) { this.commands[command.id] = command; },
    registerEvent() {}, addSettingTab() {}, saveData() {},
    async loadData() { return { enabled, sasePath: fake }; },
  });
  await instance.onload();
  t.after(() => instance.onunload());
  return { instance, events, views, loads };
}

// Just enough DOM for the completion menu.
class FakeElement extends EventTarget {
  constructor(tag = "div") {
    super();
    Object.assign(this, { tag, children: [], attributes: {}, className: "", textContent: "", parent: null });
    this.ownerDocument = { createElement: name => new FakeElement(name) };
  }
  createEl(tag, { cls = "", text = "" } = {}) {
    const el = new FakeElement(tag);
    Object.assign(el, { className: cls, textContent: text, parent: this });
    this.children.push(el);
    return el;
  }
  createDiv(options) { return this.createEl("div", options); }
  setAttribute(name, value) { this.attributes[name] = value; }
  removeAttribute(name) { delete this.attributes[name]; }
  remove() { this.parent.children.splice(this.parent.children.indexOf(this), 1); }
  scrollIntoView() {}
}

// An editor that follows CM6's update cycle: the state first, then the view
// plugin, then tooltips. A dispatch inside an update throws, as it does in
// CM6. A tooltip keeps its DOM while `create` stays the same function.
function openEditor(t, instance, doc, caret) {
  const anchor = caret ?? doc.indexOf("|");
  const view = {
    dom: new FakeElement(), contentDOM: { contains: () => true }, hasFocus: true, composing: false, destroyed: false,
    state: EditorState.create({ doc: doc.replace("|", ""), selection: { anchor }, extensions: instance.extension }),
    edits: [], shown: null, opened: 0,
    dispatch(spec) {
      assert.ok(!view.updating, "CM6 rejects a dispatch during an update");
      const tr = view.state.update(spec);
      if (tr.docChanged) view.edits.push(tr);
      run([tr], tr.changes);
    },
  };
  function run(transactions, changes, focusChanged = false) {
    const state = transactions.at(-1)?.state ?? view.state;
    const update = {
      state, startState: view.state, transactions, changes, focusChanged, view,
      docChanged: transactions.some(tr => tr.docChanged), selectionSet: transactions.some(tr => tr.selection),
    };
    view.updating = true;
    try {
      view.state = state;
      view.controller.update(update);
      const list = state.field(instance.editor.popup);
      const tip = list?.open || list?.status ? list : null;
      if (view.shown && view.shown.create !== tip?.create) {
        view.shown.menu.destroy?.();
        view.shown = null;
      }
      if (tip && !view.shown) {
        view.shown = { create: tip.create, menu: tip.create(view) };
        view.shown.menu.mount?.(view);
        view.opened++;
      } else if (tip) view.shown.menu.update?.(update);
    } finally {
      view.updating = false;
    }
  }
  view.controller = instance.editor.assist.create(view);
  t.after(() => {
    view.destroyed = true;
    view.controller.destroy();
  });
  // Not Object.assign, which would read each getter once and freeze it.
  return Object.defineProperties(view, Object.getOwnPropertyDescriptors({
    type(text) {
      for (const insert of text) {
        const { from, to } = view.state.selection.main;
        view.dispatch({ changes: { from, to, insert }, selection: { anchor: from + insert.length }, userEvent: "input.type" });
      }
    },
    backspace() {
      const { head } = view.state.selection.main;
      view.dispatch({ changes: { from: head - 1, to: head }, userEvent: "delete.backward" });
    },
    move(offset) { view.dispatch({ selection: { anchor: view.state.selection.main.head + offset } }); },
    focus(hasFocus) {
      view.hasFocus = hasFocus;
      run([], ChangeSet.empty(view.state.doc.length), true);
    },
    // True when completion took the key from the editor.
    press(key, ctrlKey = false) {
      const event = {
        key, ctrlKey, defaultPrevented: false, target: view.contentDOM,
        preventDefault() { this.defaultPrevented = true; }, stopImmediatePropagation() {},
      };
      view.controller.onKey(event);
      return event.defaultPrevented;
    },
    get open() { return instance.api.isCompletionOpen(view); },
    get list() { return view.state.field(instance.editor.popup); },
    get labels() { return view.open ? view.shown.menu.dom.children.map(row => row.children[0].textContent) : []; },
    get selected() {
      return view.shown?.menu.dom.children.filter(row => row.attributes["aria-selected"]).map(row => row.children[0].textContent).join();
    },
    get message() { return view.shown && !view.open ? view.shown.menu.dom.textContent : null; },
    get payload() {
      const [fence] = instance.fences(view.state.doc);
      return fence?.text;
    },
  }));
}

module.exports = { loadPlugin, openEditor, fake, note };
