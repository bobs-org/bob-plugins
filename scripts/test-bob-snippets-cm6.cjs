"use strict";

const assert = require("node:assert/strict");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");

const cmState = require("@codemirror/state");
const cmView = require("@codemirror/view");
const isolateHistory = cmState.Annotation.define();

function makeFakeElement(doc, tag = "div", className = "") {
  const listeners = new Map();
  const el = {
    tagName: tag.toUpperCase(),
    ownerDocument: doc,
    className,
    style: {},
    attrs: {},
    children: [],
    parentElement: null,
    isConnected: true,
    _text: "",
    get textContent() {
      if (this.children.length > 0) {
        return this.children.map((child) => child.textContent).join("");
      }
      return this._text;
    },
    set textContent(value) {
      this.children = [];
      this._text = String(value == null ? "" : value);
    },
    get firstChild() {
      return this.children[0] || null;
    },
    setText(value) {
      this.textContent = value;
    },
    empty() {
      this.children = [];
      this._text = "";
    },
    appendChild(child) {
      if (child) {
        child.parentElement = this;
        this.children.push(child);
      }
      return child;
    },
    removeChild(child) {
      const idx = this.children.indexOf(child);
      if (idx >= 0) {
        this.children.splice(idx, 1);
        child.parentElement = null;
      }
      return child;
    },
    remove() {
      this.isConnected = false;
      if (this.parentElement) this.parentElement.removeChild(this);
    },
    createSpan(opts = {}) {
      const child = makeFakeElement(doc, "span", opts.cls || "");
      this.appendChild(child);
      return child;
    },
    createEl(childTag, opts = {}) {
      const child = makeFakeElement(doc, childTag, opts.cls || "");
      this.appendChild(child);
      return child;
    },
    addClass(cls) {
      const parts = this.className.split(/\s+/).filter(Boolean);
      if (!parts.includes(cls)) parts.push(cls);
      this.className = parts.join(" ");
    },
    removeClass(cls) {
      this.className = this.className.split(/\s+/).filter((p) => p && p !== cls).join(" ");
    },
    hasClass(cls) {
      return this.className.split(/\s+/).filter(Boolean).includes(cls);
    },
    setAttribute(name, value) {
      this.attrs[name] = String(value);
    },
    getAttribute(name) {
      return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = listeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
    dispatchEvent(event) {
      const ev = Object.assign({ defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } }, event);
      for (const fn of (listeners.get(ev.type) || []).slice()) fn(ev);
      return !ev.defaultPrevented;
    },
  };
  return el;
}

function makeFakeDocument() {
  const selectors = new Map();
  const doc = {
    createElement(tag) {
      return makeFakeElement(doc, tag);
    },
    createTextNode(text) {
      return {
        nodeType: 3,
        textContent: String(text == null ? "" : text),
        parentElement: null,
      };
    },
    setQueryMatch(selector, el) {
      if (el) selectors.set(selector, el);
      else selectors.delete(selector);
    },
    querySelector(query) {
      for (const part of String(query).split(",").map((s) => s.trim())) {
        if (selectors.has(part)) return selectors.get(part);
      }
      return null;
    },
  };
  return doc;
}

class FakeMarkdownView {
  constructor(editor, file) {
    this.editor = editor;
    this.file = file || { path: "notes/test.md" };
  }
}

class FakePlugin {
  constructor(app) {
    this.app = app;
    this.commands = [];
    this.extensions = [];
    this.events = [];
    this.domEvents = [];
    this.statusBarItems = [];
  }
  addCommand(cmd) { this.commands.push(cmd); }
  registerEditorExtension(ext) { this.extensions.push(ext); }
  registerEvent(ref) { this.events.push(ref); return ref; }
  registerDomEvent(target, type, fn) { this.domEvents.push({ target, type, fn }); }
  registerMarkdownPostProcessor() {}
  register() {}
  registerInterval(handle) { return handle; }
  addStatusBarItem() {
    const doc = (this.app && this.app._doc) || makeFakeDocument();
    const item = makeFakeElement(doc, "div", "status-bar-item");
    this.statusBarItems.push(item);
    return item;
  }
  async loadData() { return {}; }
  async saveData() {}
}

const originalLoad = Module._load;
Module._load = function loadWithRealCodeMirror(request, parent, isMain) {
  if (request === "obsidian") {
    return {
      Plugin: FakePlugin,
      Notice: class {},
      MarkdownView: FakeMarkdownView,
      MarkdownRenderChild: class {},
      PluginSettingTab: class {},
      Setting: class {},
      Modal: class {},
      Platform: { isDesktopApp: true },
      normalizePath: (v) => v,
      parseYaml: () => ({}),
      editorInfoField: { _fake: "info" },
      editorLivePreviewField: { _fake: "live" },
    };
  }
  if (request === "@codemirror/language") {
    return {
      syntaxTree(state) {
        if (typeof global.__bobSnippetsCm6SyntaxTree === "function") {
          return global.__bobSnippetsCm6SyntaxTree(state);
        }
        return {
          resolveInner() {
            return { type: { name: "Paragraph" }, parent: null };
          },
        };
      },
    };
  }
  if (request === "@codemirror/commands" || request === "@codemirror/history") {
    return { isolateHistory };
  }
  return originalLoad.call(this, request, parent, isMain);
};

const BobSnippetsPlugin = require(path.join(__dirname, "..", "plugins", "bob-snippets", "main.js"));
const BobLedgerToolsPlugin = require(path.join(__dirname, "..", "plugins", "bob-ledger-tools", "main.js"));
Module._load = originalLoad;

const { helpers } = BobSnippetsPlugin;

function makeEntry(trigger, text, options = {}) {
  const plan = helpers.snippetsPlanRich(options.template != null ? options.template : text, "utf16");
  const hasStops = options.template != null;
  return {
    trigger,
    canonical: options.canonical || trigger,
    match: options.match || "word",
    text: hasStops ? plan.text : text,
    stops_utf16: options.stops_utf16 || (hasStops ? plan.stops : []),
    exit_utf16: options.exit_utf16 != null ? options.exit_utf16 : (hasStops ? plan.exit : text.length),
    direct_tab: options.direct_tab !== false,
    description: options.description || null,
  };
}

function defaultCatalogSnapshot() {
  return helpers.snippetsBuildSnapshot([
    makeEntry("--", "—", { match: "suffix", description: "Em dash" }),
    makeEntry("fe", "for example"),
    makeEntry("Fe", "For example", { canonical: "fe" }),
    makeEntry("cb", "", { template: "```$1\n$2\n```" }),
    makeEntry("send", "", { template: "send $1 to $2" }),
    makeEntry("cmd", "", { template: "run($1) => $2" }),
    makeEntry("keys", "", { template: "k($1, $2)" }),
    makeEntry("def", "", { template: "try ${1:default} then ${2:end}" }),
    makeEntry("taDef", "", { template: "use ${1:ta} then $2" }),
    makeEntry("ooo", "", { template: "$2 / $1" }),
    makeEntry("atrp", "", { template: "link(\"\", \"$0\")" }),
    makeEntry("pref", "", { template: "${1:alpha} and ${2:beta}" }),
    makeEntry("left0", "", { template: "$1tail" }),
  ], {
    revision: "test-cm6",
    tabMode: "all",
    profile: "obsidian",
    source: "cli",
    skippedCount: 0,
  });
}

function createHarness(options = {}) {
  const docDom = makeFakeDocument();
  const listeners = new Map();
  let activeView = null;
  const app = {
    _doc: docDom,
    plugins: { plugins: {} },
    workspace: {
      editorSuggest: { currentSuggest: null },
      getActiveViewOfType(ctor) {
        if (ctor === FakeMarkdownView) return activeView;
        return null;
      },
      on(event, fn) {
        if (!listeners.has(event)) listeners.set(event, []);
        listeners.get(event).push(fn);
        return { event, fn };
      },
    },
  };

  const ledger = new BobLedgerToolsPlugin(app);
  app.plugins.plugins["bob-ledger-tools"] = ledger;
  const ledgerTabKeymap = cmState.Prec.highest(cmView.keymap.of([
    { key: "Tab", run: (cm) => ledger.expandFromActiveEditor(cm) },
  ]));

  const snapshot = options.snapshot || defaultCatalogSnapshot();
  const settings = Object.assign({}, helpers.snippetsDefaultSettings(), options.settings || {});
  const timers = [];
  const fakeTimers = options.fakeTimers ? {
    setTimeout(fn, ms) {
      const entry = { fn, ms, cleared: false };
      timers.push(entry);
      return entry;
    },
    clearTimeout(entry) {
      if (entry) entry.cleared = true;
    },
    flush() {
      for (const entry of timers.splice(0)) {
        if (!entry.cleared) entry.fn();
      }
    },
    items: timers,
  } : null;

  let statusPill = null;
  const plugin = new BobSnippetsPlugin(app);
  plugin.settings = settings;
  plugin.store = { snapshot, sase: options.sase };
  const cm6 = helpers.snippetsCreateCm6Extension({
    app,
    getSnapshot: () => snapshot,
    getStore: () => plugin.store,
    getSettings: () => plugin.settings,
    syntaxTree: options.syntaxTree,
    isolateHistory,
    prefersReducedMotion: options.prefersReducedMotion || (() => false),
    setTimeout: fakeTimers ? fakeTimers.setTimeout : undefined,
    clearTimeout: fakeTimers ? fakeTimers.clearTimeout : undefined,
    onSessionStateChange(view, sessionState, meta) {
      if (statusPill) statusPill.syncFromView(view, sessionState, meta);
    },
  });
  statusPill = helpers.snippetsCreateStatusPill(plugin, {
    sessionField: cm6.snippetSessionField,
    onClear(view) {
      cm6.clearSession(view, { restoreFocus: true });
    },
  });
  plugin.cm6Extension = cm6;
  plugin.statusPill = statusPill;

  const extensions = [
    ...(options.includeLedger === false ? [] : [ledgerTabKeymap]),
    ...cm6.extensions,
  ];
  let state = cmState.EditorState.create({
    doc: options.doc || "",
    selection: options.selection || { anchor: (options.doc || "").length },
    extensions,
  });

  let lastTransaction = null;
  const view = {
    get state() { return state; },
    set state(next) { state = next; },
    composing: false,
    dom: makeFakeElement(docDom, "div", "cm-editor"),
    cm: options.vimState ? { state: { vim: options.vimState } } : undefined,
    focused: 0,
    focus() { this.focused += 1; },
    dispatch(...specs) {
      const startState = state;
      const tr = startState.update(...specs);
      lastTransaction = tr;
      state = tr.state;
      const update = {
        state,
        startState,
        view,
        docChanged: tr.docChanged,
        selectionSet: tr.selection != null,
        transactions: [tr],
      };
      for (const listener of state.facet(cmView.EditorView.updateListener)) {
        listener(update);
      }
      return tr;
    },
  };

  const editor = {
    cm: view,
    posToOffset(pos) { return state.doc.line(pos.line + 1).from + pos.ch; },
    getCursor() {
      const line = state.doc.lineAt(state.selection.main.head);
      return { line: line.number - 1, ch: state.selection.main.head - line.from };
    },
    getLine(lineNum) {
      return state.doc.line(lineNum + 1).text;
    },
    getValue() {
      return state.doc.toString();
    },
    lineCount() {
      return state.doc.lines;
    },
    listSelections() {
      return state.selection.ranges.map((range) => {
        const a = state.doc.lineAt(range.anchor);
        const h = state.doc.lineAt(range.head);
        return {
          anchor: { line: a.number - 1, ch: range.anchor - a.from },
          head: { line: h.number - 1, ch: range.head - h.from },
        };
      });
    },
    replaceRange(text, from, to) {
      const fromOff = state.doc.line(from.line + 1).from + from.ch;
      const toOff = state.doc.line(to.line + 1).from + to.ch;
      view.dispatch({
        changes: { from: fromOff, to: toOff, insert: text },
        selection: { anchor: fromOff + text.length },
      });
    },
    setCursor(pos) {
      const off = state.doc.line(pos.line + 1).from + pos.ch;
      view.dispatch({ selection: { anchor: off } });
    },
  };
  activeView = new FakeMarkdownView(editor, { path: options.path || "notes/test.md" });

  function pressKey(spec) {
    const ev = Object.assign({
      type: "keydown",
      key: "Tab",
      code: "",
      keyCode: 9,
      ctrlKey: false,
      shiftKey: false,
      metaKey: false,
      altKey: false,
      defaultPrevented: false,
      preventDefault() { this.defaultPrevented = true; },
    }, spec);
    if (options.fireDomObservers) {
      for (const ext of cm6.extensions) {
        const obs = ext && ext.inner && ext.inner.extension && ext.inner.extension[0] &&
          ext.inner.extension[0].value && ext.inner.extension[0].value.plugin &&
          ext.inner.extension[0].value.plugin.domEventObservers;
        if (obs && typeof obs.keydown === "function") obs.keydown(ev, view);
      }
      if (typeof options.afterDomObservers === "function") {
        options.afterDomObservers(ev, view);
      }
    }
    return cmView.runScopeHandlers(view, ev, "editor");
  }

  function typeText(text) {
    const sel = state.selection.main;
    view.dispatch({
      changes: { from: sel.from, to: sel.to, insert: text },
      selection: { anchor: sel.from + text.length },
      userEvent: "input.type",
    });
  }

  function decorationList() {
    const providers = state.facet(cmView.EditorView.decorations);
    const items = [];
    for (const setOrFn of providers) {
      const set = typeof setOrFn === "function" ? setOrFn(view) : setOrFn;
      if (!set || set === cmView.Decoration.none) continue;
      set.between(0, state.doc.length, (from, to, value) => {
        items.push({
          from,
          to,
          class: value.spec && value.spec.class ? value.spec.class : "",
          widgetKind: value.spec && value.spec.widget ? value.spec.widget.kind : "",
        });
      });
    }
    return items;
  }

  return {
    app,
    docDom,
    plugin,
    ledger,
    cm6,
    statusPill,
    view,
    editor,
    settings,
    fakeTimers,
    pressKey,
    typeText,
    decorationList,
    sessionState: () => state.field(cm6.snippetSessionField, false),
    shimmerState: () => state.field(cm6.shimmerField, false),
    lastTransaction: () => lastTransaction,
    tab: () => pressKey({ key: "Tab", keyCode: 9 }),
    shiftTab: () => pressKey({ key: "Tab", keyCode: 9, shiftKey: true }),
    escape: () => pressKey({ key: "Escape", keyCode: 27 }),
    ctrlBracket: () => pressKey({ key: "[", code: "BracketLeft", keyCode: 219, ctrlKey: true }),
  };
}

test("Prec.highest bob-ledger-tools yields word--/fe/cb to Prec.high bob-snippets while handling se5/d0/ta/-", () => {
  for (const trigger of ["se5", "d0", "ta"]) {
    const h = createHarness({ doc: trigger });
    assert.equal(h.tab(), true, trigger + " must be handled");
    assert.notEqual(h.view.state.doc.toString(), trigger, trigger + " expanded by ledger-tools");
    assert.equal(h.sessionState(), null, trigger + " leaves snippets idle");
  }

  const loneDash = createHarness({ doc: "prose -" });
  assert.equal(loneDash.tab(), true);
  assert.equal(loneDash.view.state.doc.toString(), "prose \u2014 ");

  const wordDash = createHarness({ doc: "word--" });
  assert.equal(wordDash.tab(), true);
  assert.equal(wordDash.view.state.doc.toString(), "word\u2014");
  assert.equal(wordDash.sessionState(), null);

  const fe = createHarness({ doc: "see fe" });
  assert.equal(fe.tab(), true);
  assert.equal(fe.view.state.doc.toString(), "see for example");
  assert.equal(fe.lastTransaction().annotation(isolateHistory), "full");
  assert.equal(fe.lastTransaction().isUserEvent("input.complete"), true);
  assert.equal(fe.sessionState(), null);

  const atrp = createHarness({ doc: "atrp" });
  assert.equal(atrp.tab(), true);
  assert.equal(atrp.view.state.doc.toString(), "link(\"\", \"\")");
  assert.equal(atrp.view.state.selection.main.head, 10);
  assert.equal(atrp.sessionState(), null, "$0-only snippet places caret at exit without active session");

  const plain = createHarness({ doc: "unmatched" });
  assert.equal(plain.tab(), false);
});

test("d0<Tab> inside an active Snipstop field expands via bob-ledger-tools and remaps outer stops", () => {
  const h = createHarness({ doc: "send" });
  assert.equal(h.tab(), true);
  assert.equal(h.view.state.doc.toString(), "send  to ");
  assert.equal(h.view.state.selection.main.head, 5);

  h.typeText("d0");
  assert.equal(h.view.state.doc.toString(), "send d0 to ");
  assert.equal(h.tab(), true);

  const afterD0 = h.view.state.doc.toString();
  assert.match(afterD0, /^send \d{4}-\d{2}-\d{2} to $/);
  const stops = h.sessionState().session.stops;
  assert.equal(stops[1].offset, afterD0.length);

  // First Tab advances to $2 at end; second Tab exits $2.
  assert.equal(h.tab(), true);
  assert.equal(h.view.state.selection.main.head, afterD0.length);
  assert.equal(h.sessionState().session.index, 1);
  assert.equal(h.tab(), true);
  assert.equal(h.sessionState(), null);
});

test("ranged ${1:ta} and ${1:default} selections pass through bob-ledger-tools and advance via bob-snippets", () => {
  const ta = createHarness({ doc: "taDef" });
  assert.equal(ta.tab(), true);
  assert.equal(ta.view.state.doc.toString(), "use ta then ");
  assert.equal(ta.view.state.selection.main.from, 4);
  assert.equal(ta.view.state.selection.main.to, 6);

  assert.equal(ta.tab(), true);
  assert.equal(ta.view.state.doc.toString(), "use ta then ", "non-empty selection must not expand ta");
  assert.equal(ta.view.state.selection.main.head, 12);
  assert.equal(ta.tab(), true);
  assert.equal(ta.sessionState(), null);

  const def = createHarness({ doc: "def" });
  assert.equal(def.tab(), true);
  assert.equal(def.view.state.selection.main.from, 4);
  assert.equal(def.view.state.selection.main.to, 11);
  // Selection extending outside active stop yields false.
  def.view.dispatch({ selection: { anchor: 3, head: 11 } });
  assert.equal(def.tab(), false);
});

test("cb<Tab> preserves continuation indent and advances inside fenced-code AST nodes before exiting past ```", () => {
  const tree = (state) => ({
    resolveInner(pos) {
      const text = state.doc.toString();
      const open = text.indexOf("```");
      const close = text.lastIndexOf("```");
      if (open >= 0 && close > open && pos >= open && pos <= close + 3) {
        return { type: { name: "HyperMD-codeblock" }, parent: null };
      }
      return { type: { name: "Paragraph" }, parent: null };
    },
  });
  const h = createHarness({ doc: "    cb", syntaxTree: tree });
  assert.equal(h.tab(), true);
  assert.equal(h.view.state.doc.toString(), "    ```\n    \n    ```");
  assert.equal(h.view.state.selection.main.head, 7);

  // Typing a trigger inside fenced code must NOT expand; Tab advances to $2 then exits past ```.
  h.typeText("fe");
  assert.equal(h.tab(), true);
  assert.equal(h.view.state.doc.toString(), "    ```fe\n    \n    ```");
  assert.equal(h.view.state.selection.main.head, 14);

  h.typeText("fe");
  assert.equal(h.tab(), true);
  assert.equal(h.view.state.doc.toString(), "    ```fe\n    fe\n    ```");
  assert.equal(h.view.state.selection.main.head, 24);
  assert.equal(h.sessionState(), null);

  // Tab-indented cb also preserves tab continuation indent.
  const tabCb = createHarness({ doc: "\tcb", syntaxTree: tree });
  assert.equal(tabCb.tab(), true);
  assert.equal(tabCb.view.state.doc.toString(), "\t```\n\t\n\t```");
  assert.equal(tabCb.tab(), true);
  assert.equal(tabCb.tab(), true);
  assert.equal(tabCb.sessionState(), null);
});

test("Shift-Tab retreats preserving edited text and consumes at stop 1 without outdenting", () => {
  const idle = createHarness({ doc: "  plain" });
  assert.equal(idle.shiftTab(), false);

  const h = createHarness({ doc: "pref" });
  assert.equal(h.tab(), true);
  assert.equal(h.view.state.doc.toString(), "alpha and beta");
  h.typeText("ALPHA+");
  assert.equal(h.tab(), true);
  assert.equal(h.view.state.doc.toString(), "ALPHA+ and beta");
  h.typeText("BETA+");

  assert.equal(h.shiftTab(), true);
  assert.equal(h.view.state.doc.toString(), "ALPHA+ and BETA+");
  assert.equal(h.view.state.selection.main.from, 0);
  assert.equal(h.view.state.selection.main.to, 6);

  // At stop 1 (index 0), Shift-Tab keeps stop 1 selected and returns true.
  assert.equal(h.shiftTab(), true);
  assert.equal(h.view.state.selection.main.from, 0);
  assert.equal(h.view.state.selection.main.to, 6);
  assert.equal(h.view.state.doc.toString(), "ALPHA+ and BETA+");
});

test("1-step Undo restores trigger text and parent session checkpoint; Redo never resurrects stops", () => {
  const top = createHarness({ doc: "send" });
  top.tab();
  assert.equal(top.view.state.doc.toString(), "send  to ");
  assert.ok(top.sessionState());

  top.view.dispatch({
    changes: { from: 0, to: 9, insert: "send" },
    selection: { anchor: 4 },
    userEvent: "undo",
  });
  assert.equal(top.view.state.doc.toString(), "send");
  assert.equal(top.sessionState(), null);

  top.view.dispatch({
    changes: { from: 0, to: 4, insert: "send  to " },
    selection: { anchor: 5 },
    userEvent: "redo",
  });
  assert.equal(top.sessionState(), null, "redo must not resurrect stale stop cursors");

  // Nested checkpoint restore.
  const nested = createHarness({ doc: "cmd" });
  nested.tab();
  assert.equal(nested.view.state.doc.toString(), "run() => ");
  nested.typeText("keys");
  assert.equal(nested.view.state.doc.toString(), "run(keys) => ");
  nested.tab();
  assert.equal(nested.view.state.doc.toString(), "run(k(, )) => ");
  assert.equal(nested.sessionState().session.sessions.length, 2);

  // Typing inside inner stop and undoing that edit does not pop expansion checkpoint.
  nested.typeText("z");
  assert.equal(nested.view.state.doc.toString(), "run(k(z, )) => ");
  nested.view.dispatch({
    changes: { from: 6, to: 7, insert: "" },
    selection: { anchor: 6 },
    userEvent: "undo",
  });
  assert.equal(nested.sessionState().session.sessions.length, 2);

  // Undoing the inner expansion restores the outer session checkpoint cleanly.
  nested.view.dispatch({
    changes: { from: 4, to: 9, insert: "keys" },
    selection: { anchor: 8 },
    userEvent: "undo",
  });
  assert.equal(nested.view.state.doc.toString(), "run(keys) => ");
  assert.equal(nested.sessionState().session.sessions.length, 1);
  assert.equal(nested.sessionState().session.sessions[0].trigger, "cmd");
});

test("Vim Insert Esc pauses with 1-char line-local grace; Normal Esc clears; popups and IME block Tab", () => {
  const vimState = {
    insertMode: true,
    visualMode: false,
    replaceMode: false,
    inputState: { keyBuffer: [], prefixRepeat: [], motionRepeat: [], operator: null, getRepeat: () => 0 },
  };
  // Simulate @replit/codemirror-vim flipping insertMode=false and stepping caret back in domEventHandlers
  // before keymap runs on the same Esc keydown!
  const h = createHarness({
    doc: "hello left0",
    vimState,
    fireDomObservers: true,
    afterDomObservers(ev) {
      if (ev.key === "Escape" && vimState.insertMode) {
        vimState.insertMode = false;
        h.view.dispatch({ selection: { anchor: 5 } });
      }
    },
  });
  assert.equal(h.tab(), true);
  assert.equal(h.view.state.doc.toString(), "hello tail");
  assert.equal(h.view.state.selection.main.head, 6);

  // Insert Esc -> domEventObservers pauses before Vim steps back 1 char to offset 5 (outer.start - 1).
  assert.equal(h.escape(), false);
  assert.equal(h.sessionState().paused, true);
  assert.ok(h.sessionState(), "1-char grace preserves session at outer.start - 1");
  assert.match(h.statusPill.contentEl.textContent, /^1\/1 \u00b7 Esc clear$/);

  // Pending Vim operator or count keeps session alive on Normal Esc.
  vimState.inputState.operator = "d";
  assert.equal(h.escape(), false);
  assert.ok(h.sessionState());
  vimState.inputState.operator = null;
  vimState.inputState.prefixRepeat = ["2"];
  assert.equal(h.escape(), false);
  assert.ok(h.sessionState());
  vimState.inputState.prefixRepeat = [];

  // Clean Normal Esc clears the session.
  assert.equal(h.ctrlBracket(), false);
  assert.equal(h.sessionState(), null);
  assert.equal(h.statusPill.el.style.display, "none");

  // Moving 2 chars left (or across a newline onto line 1) clears even when paused.
  vimState.insertMode = true;
  const line2 = createHarness({ doc: "line1\nleft0", vimState });
  assert.equal(line2.tab(), true);
  assert.equal(line2.escape(), false);
  vimState.insertMode = false;
  line2.view.dispatch({ selection: { anchor: 5 } });
  assert.equal(line2.sessionState(), null, "line-local grace must not cross onto previous line");

  // Suggest popup, IME, and non-Insert Vim gate Tab/Shift-Tab.
  const gated = createHarness({ doc: "fe", vimState: { insertMode: false, visualMode: false, replaceMode: false } });
  assert.equal(gated.tab(), false);
  const ime = createHarness({ doc: "fe" });
  ime.view.composing = true;
  assert.equal(ime.tab(), false);
  ime.view.composing = false;
  ime.app.workspace.editorSuggest.currentSuggest = { isOpen: true };
  assert.equal(ime.tab(), false);
  ime.app.workspace.editorSuggest.currentSuggest = null;
  const popupEl = ime.docDom.createElement("div");
  ime.docDom.setQueryMatch(".suggestion-container", popupEl);
  assert.equal(ime.tab(), false);
  ime.docDom.setQueryMatch(".suggestion-container", null);
  assert.equal(ime.tab(), true);

  // Non-Vim Esc clears and returns true.
  const nonVim = createHarness({ doc: "send" });
  nonVim.tab();
  assert.ok(nonVim.sessionState());
  assert.equal(nonVim.escape(), true);
  assert.equal(nonVim.sessionState(), null);
});

test("zero-shift tabstop decorations, out-of-order stops, and 180ms shimmer behave deterministically", () => {
  const h = createHarness({ doc: "def", fakeTimers: true });
  h.tab();
  let decos = h.decorationList();
  assert.ok(decos.some((d) => d.class === "bob-snippets-stop-active" && d.from === 4 && d.to === 11));
  assert.ok(decos.some((d) => d.class === "bob-snippets-stop-upcoming" && d.from === 17 && d.to === 20));
  assert.ok(decos.some((d) => d.class === "bob-snippets-shimmer" && d.from === 0 && d.to === 20));
  assert.equal(h.fakeTimers.items[0].ms, helpers.SNIPPETS_SHIMMER_DURATION_MS);

  // Shimmer clears after 180ms.
  h.fakeTimers.flush();
  decos = h.decorationList();
  assert.equal(decos.some((d) => d.class === "bob-snippets-shimmer"), false);

  // Next edit also clears shimmer early; cmd has both upcoming $2 and trailing $0 exit tick.
  const editClear = createHarness({ doc: "cb", fakeTimers: true });
  editClear.tab();
  assert.ok(editClear.decorationList().some((d) => d.class === "bob-snippets-shimmer"));
  assert.ok(editClear.decorationList().some((d) => d.widgetKind === "upcoming"));
  assert.ok(editClear.decorationList().some((d) => d.widgetKind === "exit"));
  editClear.typeText("x");
  assert.equal(editClear.decorationList().some((d) => d.class === "bob-snippets-shimmer"), false);

  // Out-of-order $2 / $1 renders without throwing.
  const ooo = createHarness({ doc: "ooo" });
  assert.equal(ooo.tab(), true);
  assert.ok(ooo.decorationList().some((d) => d.widgetKind === "upcoming" || d.widgetKind === "exit"));

  // showTabstopHints: false disables tabstop decorations; reduced motion suppresses shimmer.
  const quiet = createHarness({
    doc: "def",
    settings: { showTabstopHints: false },
    prefersReducedMotion: () => true,
  });
  quiet.tab();
  assert.deepEqual(quiet.decorationList(), []);
});

test("changing hints repaints decorations and the pill without editing or clearing a session", async () => {
  const h = createHarness({ doc: "def", settings: { showExpansionShimmer: false } });
  h.cm6.refreshView(h.view);
  assert.equal(h.lastTransaction(), null);
  assert.equal(h.tab(), true);
  const session = h.sessionState().session;
  const selection = h.view.state.selection;
  const before = h.decorationList();
  assert.ok(before.length);
  await h.plugin.updateSnippetSettings({ showTabstopHints: false });
  assert.deepEqual(h.decorationList(), []);
  assert.equal(h.statusPill.el.style.display, "none");
  assert.equal(h.sessionState().session, session);
  await h.plugin.updateSnippetSettings({ showTabstopHints: true });
  assert.deepEqual(h.decorationList(), before);
  assert.equal(h.statusPill.el.style.display, "");
  assert.equal(h.sessionState().session, session);
  assert.ok(h.view.state.selection.eq(selection));
});

test("status pill stays hidden when idle, renders breadcrumbs and live announcements, and clears on click", async () => {
  const h = createHarness({ doc: "cmd" });
  assert.equal(h.statusPill.el.style.display, "none");

  assert.equal(h.tab(), true);
  assert.equal(h.statusPill.el.style.display, "");
  assert.equal(h.statusPill.glyphEl.textContent, "\u21e5");
  assert.equal(h.statusPill.contentEl.textContent, "1/2 \u00b7 cmd");
  assert.equal(h.statusPill.liveEl.textContent, "Field 1 of 2");

  // Nested breadcrumb: 1/2 · cmd › 1/2 · keys.
  h.typeText("keys");
  assert.equal(h.tab(), true);
  assert.equal(h.statusPill.contentEl.textContent, "1/2 \u00b7 cmd \u203a 1/2 \u00b7 keys");
  assert.equal(h.statusPill.liveEl.textContent, "Field 1 of 2");

  // Advance inside inner to 2/2, then past inner to outer 2/2.
  assert.equal(h.tab(), true);
  assert.equal(h.statusPill.contentEl.textContent, "1/2 \u00b7 cmd \u203a 2/2 \u00b7 keys");
  assert.equal(h.statusPill.liveEl.textContent, "Field 2 of 2");
  assert.equal(h.tab(), true);
  assert.equal(h.statusPill.contentEl.textContent, "2/2 \u00b7 cmd");

  // Click clears session and restores editor focus.
  const focusBefore = h.view.focused;
  h.statusPill.el.dispatchEvent({ type: "click" });
  assert.equal(h.sessionState(), null);
  assert.equal(h.statusPill.el.style.display, "none");
  assert.equal(h.view.focused, focusBefore + 1);

  // Plugin onload registers CM6 extension immediately and cleans up on onunload.
  const plugin = new BobSnippetsPlugin(h.app);
  plugin.loadData = async () => ({});
  await plugin.onload();
  assert.equal(plugin.extensions.length, 1);
  assert.equal(plugin.statusBarItems.length, 1);
  assert.equal(plugin.statusBarItems[0].style.display, "none");
  plugin.onunload();
  assert.equal(plugin.statusBarItems[0].isConnected, false);
});

test("O(1) idle StateField.update returns exact null and Decoration.none without calling doc.toString()", () => {
  const h = createHarness({ doc: "alpha beta gamma\nsecond line\nthird line" });
  let toStringCalls = 0;
  const proto = Object.getPrototypeOf(h.view.state.doc);
  const origToString = proto.toString;
  proto.toString = function guardedToString() {
    toStringCalls += 1;
    return origToString.call(this);
  };
  try {
    h.typeText("!");
    h.view.dispatch({ selection: { anchor: 2 } });
    h.view.dispatch({ selection: { anchor: 10 }, scrollIntoView: true });

    assert.equal(toStringCalls, 0);
    assert.equal(h.sessionState(), null);
    assert.equal(h.shimmerState(), null);
    const providers = h.view.state.facet(cmView.EditorView.decorations);
    for (const provider of providers) {
      const set = typeof provider === "function" ? provider(h.view) : provider;
      assert.equal(set, cmView.Decoration.none);
    }
  } finally {
    proto.toString = origToString;
  }
});

function recipeHarness(doc, options = {}) {
  const snapshot = helpers.snippetsParseExportDocument({
    schema_version: 1, profile: "sase", revision: "recipes", entries: [
      makeEntry("rs", "#research_swarm"),
      makeEntry("bd", "", { template: "the #{project}-$1 bead" }),
      makeEntry("s", "#{project}"),
    ],
  }, "sase");
  return createHarness({
    doc, selection: { anchor: doc.lastIndexOf("\n") },
    sase: { snapshot, status: { kind: "ok" } },
    syntaxTree: () => ({ resolveInner: () => ({ name: "formatting-code", parent: { name: "CodeBlock" } }) }),
    ...options,
  });
}

test("Tab and picker only see sase within valid direct payload offsets, with or without bob-sase", () => {
  for (const doc of [
    "- [ ] #task T\n\t~~~sase\n\trs\n\t~~~",
    "- [x] #task T\n    \x60\x60\x60\x60sase\n    rs\n    \x60\x60\x60\x60\x60",
    "- [ ] #task T\n\t- ~~~sase\n\t  rs\n\t  ~~~",
  ]) {
    const h = recipeHarness(doc);
    const origin = h.plugin.snippetsCapturePickerOrigin();
    const catalog = h.plugin.snippetsPickerCatalog(origin);
    assert.equal(catalog.snapshot.profile, "sase");
    assert.equal(catalog.snapshot.wordMap.has("fe"), false);
    assert.equal(catalog.snapshot.wordMap.has("bd"), false);
    for (const pos of [doc.indexOf("sase"), doc.lastIndexOf("\n", origin.selectionFrom - 1) + 1, doc.length]) {
      assert.equal(h.plugin.snippetsPickerCatalog({ ...origin, selectionFrom: pos, selectionTo: pos }).snapshot.profile,
        "obsidian");
    }
    assert.equal(h.plugin.snippetsPickerCatalog({ ...origin, selectionTo: doc.length }).snapshot.profile, "obsidian");
    assert.equal(h.tab(), true);
    assert.equal(h.editor.getValue(), doc.replace("rs", "#research_swarm"));
  }
  for (const doc of [
    "rs\n", "~~~sase\nrs\n~~~", "- [ ] T\n\t~~~sase\n\trs\n\t~~~",
    "- [ ] #task T\n\t~~~js\n\trs\n\t~~~",
    "- [ ] #task T\n\t~~~sase extra\n\trs\n\t~~~",
    "- [ ] #task T\n\t- Note\n\t\t~~~sase\n\t\trs\n\t\t~~~",
    "- [ ] #task T\n\t~~~sase\n\trs\n", "- [ ] #task T\n\t~~~sase\n\t~~~\n\t~~~sase\n\trs\n\t~~~",
    "~~~~md\n- [ ] #task T\n\t~~~sase\n\trs\n~~~~",
  ]) {
    const h = recipeHarness(doc);
    assert.equal(h.plugin.snippetsPickerCatalog(h.plugin.snippetsCapturePickerOrigin()).snapshot.profile, "obsidian", doc);
    assert.equal(h.tab(), false, doc);
  }
  const doc = "- [ ] #task T\n\t~~~sase\n\trs\n\t~~~";
  for (const name of ["Math", "Link", "Table", "Comment", "Frontmatter"]) {
    const h = recipeHarness(doc, { syntaxTree: () => ({ resolveInner: () => ({ name, parent: { name: "Code" } }) }) });
    assert.equal(h.tab(), false, name);
  }
  assert.equal(recipeHarness(doc.replace("rs", "fe")).tab(), false);
  assert.equal(recipeHarness(doc.replace("sase", "js").replace("rs", "fe")).tab(), false);
  assert.equal(recipeHarness(doc, { settings: { directTabDenylist: ["rs"] } }).tab(), false);
});

test("explicit project precedes the note route, missing projects explain the veto, completion owns Tab", () => {
  const base = "- [ ] #task T\n\t~~~sase\n\t+demo-app #plan\n\tbd\n\t~~~";
  const h = recipeHarness(base);
  const api = {
    isCompletionOpen: v => v === h.view,
    effectiveProject: () => assert.fail("leading project wins"),
  };
  h.app.plugins.plugins["bob-sase"] = { api };
  assert.equal(h.tab(), false);
  api.isCompletionOpen = () => false;
  h.docDom.setQueryMatch(".bob-sase-completion", {});
  assert.equal(h.tab(), false);
  h.docDom.setQueryMatch(".bob-sase-completion", null);
  assert.equal(h.tab(), true);
  assert.equal(h.editor.getValue(), base.replace("bd", "the demo-app- bead"));
  assert.deepEqual(h.editor.getCursor(), { line: 3, ch: "\tthe demo-app-".length });
  const inferred = recipeHarness(base.replace("+demo-app #plan", "#plan +ignored"));
  assert.equal(inferred.tab(), false);
  assert.match(inferred.statusPill.contentEl.textContent, /need a leading \+project/);
  inferred.app.plugins.plugins["bob-sase"] = { api: {
    fenceAt(view, pos) {
      assert.equal(view, inferred.view);
      assert.equal(pos, view.state.selection.main.head);
      return { ownerIndex: 0, openIndex: 1, text: "#plan +ignored\nbd" };
    },
    effectiveProject(path, line) {
      assert.equal(path, "notes/test.md");
      assert.equal(line, 0);
      return "via-note";
    },
  } };
  assert.equal(inferred.tab(), true);
  assert.match(inferred.editor.getValue(), /the via-note- bead/);
  assert.equal(inferred.statusPill.el.getAttribute("data-state"), "active");
});

test("api reports a snippet session until the caret leaves it", () => {
  const h = recipeHarness("- [ ] #task T\n\t~~~sase\n\t+demo-app #plan\n\tbd\n\t~~~");
  const { snippets } = h.plugin.snippetsBuildApi();
  assert.equal(snippets.isSessionActive(h.view), false);
  assert.equal(h.tab(), true);
  assert.equal(snippets.isSessionActive(h.view), true);
  h.view.dispatch({ selection: { anchor: 0 } });
  assert.equal(snippets.isSessionActive(h.view), false);
});

test("picker refuses a changed recipe and expands a fresh bound preview with its stops", () => {
  const h = recipeHarness("- [ ] #task T\n\t~~~sase\n\t+one\n\t\n\t~~~");
  const origin = h.plugin.snippetsCapturePickerOrigin();
  const catalog = h.plugin.snippetsPickerCatalog(origin);
  const pos = h.editor.getValue().indexOf("one");
  h.view.dispatch({ changes: { from: pos, to: pos + 3, insert: "two" } });
  const stale = catalog.snapshot.wordMap.get("bd");
  assert.equal(h.plugin.snippetsInsertEntryAtOrigin(stale, origin, { catalog }).reason, "scope-changed");
  const fresh = h.plugin.snippetsPickerCatalog(origin);
  assert.equal(h.plugin.snippetsInsertEntryAtOrigin(fresh.snapshot.wordMap.get("bd"), origin, { catalog: fresh }).ok, true);
  assert.match(h.editor.getValue(), /the two- bead/);
  assert.deepEqual(h.editor.getCursor(), { line: 3, ch: 9 });
});
