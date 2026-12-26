"use strict";
const { CONFIG_HOME } = require("./hermetic-bob-env.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { setTimeout: delay } = require("node:timers/promises");
const { ChangeSet, EditorState, StateField, Transaction } = require("@codemirror/state");
const fake = path.join(__dirname, "fake-sase.cjs");
const note = "A #1/é.md";

// The machines Bob's shared config lists, or no config at all. JSON is YAML, so
// the fake `parseYaml` below can read it.
function setMachines(agents) {
  const file = path.join(CONFIG_HOME, "bob", "config.yml");
  fs.rmSync(file, { force: true });
  if (!agents) return;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ agents }));
}

// `missing` is true for no node modules at all, or a list of the absent ones.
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
  const renders = [];
  class Component {
    load() { this.loaded = true; }
    unload() { this.loaded = false; }
  }
  // Like the real one, this fills the element some time after the call.
  const MarkdownRenderer = {
    async render(_app, markdown, el, path, component) {
      const entry = { markdown, el, path, component };
      renders.push(entry);
      await null;
      el.textContent = markdown;
    },
  };
  class Scope {
    constructor() { this.keys = {}; }
    register(modifiers, key, run) { this.keys[[...modifiers, key].join("+")] = run; }
  }
  const load = name => {
    if (name === "obsidian") {
      return {
        Platform: { isMobile: mobile }, Scope, Component, MarkdownRenderer, editorInfoField, editorLivePreviewField,
        MarkdownRenderChild: class { register() {} }, parseYaml: JSON.parse,
      };
    }
    if (name.startsWith("@codemirror/")) return require(name);
    loads.push(name);
    if (missing === true || (missing && missing.includes(name))) throw Error("Unavailable");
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
  return { instance, events, views, loads, renders };
}

// Just enough DOM for the completion menu and the recipe card.
class FakeElement extends EventTarget {
  constructor(tag = "div") {
    super();
    Object.assign(this, {
      tag, children: [], attributes: {}, className: "", own: "", parent: null, style: {}, hidden: false,
      scrollTop: 0, clientHeight: 160, offsetHeight: 20, dataset: {},
      classList: { toggle() {}, add: name => { this.className = [...new Set(this.className.split(" ").filter(Boolean)).add(name)].join(" "); } },
    });
    this.ownerDocument = { createElement: name => new FakeElement(name), documentElement: { clientHeight: 800 } };
  }
  get textContent() { return this.own + this.children.map(child => child.textContent).join(""); }
  set textContent(text) {
    this.children = [];
    this.own = text;
  }
  get offsetTop() { return this.parent.children.indexOf(this) * this.offsetHeight; }
  replaceChildren() { this.textContent = ""; }
  find(name) {
    return this.children.flatMap(child => [...(child.className.split(" ").includes(name) ? [child] : []), ...child.find(name)]);
  }
  createEl(tag, { cls = "", text = "" } = {}) {
    const el = new FakeElement(tag);
    Object.assign(el, { className: cls, textContent: text, parent: this });
    this.children.push(el);
    return el;
  }
  createDiv(options) { return this.createEl("div", options); }
  createSpan(options) { return this.createEl("span", options); }
  createSvg(tag) { return this.createEl(tag); }
  append(text) { this.createEl("text", { text }); }
  querySelector(selector) { return this.find(selector.slice(1))[0] ?? null; }
  setAttribute(name, value) { this.attributes[name] = value; }
  removeAttribute(name) { delete this.attributes[name]; }
  remove() { this.parent.children.splice(this.parent.children.indexOf(this), 1); }
}

// An editor that follows CM6's update cycle: the state first, then the view
// plugin, then tooltips. A dispatch inside an update throws, as it does in
// CM6. A tooltip keeps its DOM while `create` stays the same function.
function openEditor(t, instance, doc, caret) {
  const anchor = caret ?? doc.indexOf("|");
  const view = {
    dom: new FakeElement(), requestMeasure() {}, contentDOM: { contains: () => true }, hasFocus: true, composing: false, destroyed: false,
    state: EditorState.create({ doc: doc.replace("|", ""), selection: { anchor }, extensions: instance.extension }),
    edits: [], shown: null, opened: 0,
    dispatch(spec) {
      assert.ok(!view.updating, "CM6 rejects a dispatch during an update");
      const tr = spec instanceof Transaction ? spec : view.state.update(spec);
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
    press(key, ctrlKey = false, extra = {}) {
      const event = {
        key, ctrlKey, ...extra, defaultPrevented: false, target: view.contentDOM,
        preventDefault() { this.defaultPrevented = true; }, stopImmediatePropagation() {},
      };
      view.controller.onKey(event);
      return event.defaultPrevented;
    },
    get open() { return instance.api.isCompletionOpen(view); },
    get list() { return view.state.field(instance.editor.popup); },
    get options() { return view.open ? view.shown.menu.dom.find("bob-sase-option") : []; },
    get labels() { return view.options.map(row => row.children[0].textContent); },
    get selected() {
      return view.options.filter(row => row.attributes["aria-selected"]).map(row => row.children[0].textContent).join();
    },
    get docs() { return view.shown.menu.dom.find("bob-sase-docs")[0]; },
    get count() { return view.shown.menu.dom.find("bob-sase-count")[0].textContent; },
    get message() { return view.shown && !view.open ? view.shown.menu.dom.textContent : null; },
    get payload() {
      const [fence] = instance.fences(view.state.doc);
      return fence?.text;
    },
  }));
}

const recipe = (payload, indent = "\t") => ["- [ ] #task Sketch", indent + "~~~sase",
  ...payload.split("\n").map(line => indent + line), indent + "~~~"].join("\n");

async function until(condition, label = String(condition), timeout = 8000) {
  const end = Date.now() + timeout;
  while (!condition()) {
    if (Date.now() >= end) assert.fail("Expected: " + label);
    await delay(5);
  }
}

// A warm server with the given mode and an editor at the | in the payload.
async function open(t, payload, config = {}, { ready = true, doc = recipe(payload), ...options } = {}) {
  const { SaseDocuments } = require("../plugins/bob-sase/main.js").helpers;
  const { instance, renders } = await loadPlugin(t, options);
  instance.cancelScans();
  clearTimeout(instance.warmTimer);
  let launches = 0;
  const env = { ...process.env, FAKE_SASE: JSON.stringify({ immediate: true, ...config }) };
  const runtime = {
    spawn() { launches++; return spawn(process.execPath, [fake, "lsp"], { env, stdio: ["pipe", "pipe", "inherit"] }); },
    preview: async () => null,
  };
  const resume = () => instance.resumeCompletions();
  const docs = new SaseDocuments(runtime, {
    onAnalysis() {}, onSync: resume, onReady: resume, onLost: resume, previewDelay: 30000,
  });
  docs.client.retryMs = 5;
  const view = openEditor(t, instance, doc);
  const connect = () => {
    instance.documents = docs;
    docs.update(note, instance.fences(view.state.doc));
  };
  const { client } = docs;
  // Hold a reply in this process, so releasing it after a key press never
  // races the accept deadline. A parked reply also outlives its cancellation.
  const parked = [];
  let parking = false;
  const canned = {};
  client.request = (method, ...rest) => {
    if (canned[method]) return canned[method]();
    const sent = Object.getPrototypeOf(client).request.call(client, method, ...rest);
    return parking && method === "textDocument/completion"
      ? sent.then(result => new Promise(resolve => parked.push(() => resolve(result)))) : sent;
  };
  const log = async method => {
    const all = await client.request("test/messages", {});
    return method ? all.filter(message => message.method === "textDocument/" + method) : all;
  };
  if (ready) {
    connect();
    await until(() => client.ready, "server ready");
  }
  return {
    instance, docs, client, view, connect, log, renders, scopes: instance.app.keymap.scopes,
    get launches() { return launches; },
    canned,
    park() { parking = true; },
    parked: count => until(() => parked.length === count, "parked replies"),
    unpark() {
      parking = false;
      for (const send of parked.splice(0)) send();
    },
    contexts: async () => (await log("completion")).map(message => message.params.context),
    // Works before the server is ready too.
    release: (next = {}) => client.rpc.request("test/release", next),
    // One round trip: every reply sent before it has been handled.
    settle: () => client.request("test/messages", {}),
  };
}

module.exports = { loadPlugin, openEditor, open, recipe, until, setMachines, FakeElement, fake, note };
