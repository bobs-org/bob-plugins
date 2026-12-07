// Property editor public entry points and props YAML excursion
// (bob-cli-pf.4.1.5 entrypoints-yaml): the `+` chord table, palette
// command, drawer hook and actions, public API targeting, species
// hand-offs, and the kind:"props" excursion with Done return.
const assert = require("node:assert/strict");
const Module = require("node:module");
const test = require("node:test");

class TestNotice {
  constructor(message) {
    TestNotice.messages.push(String(message));
  }
}
TestNotice.messages = [];

const editorInfoField = { info: true };
const editorLivePreviewField = { live: true };
const StateEffect = {
  define: () => {
    const type = { of(value) { return { type, value, is: (other) => other === type }; } };
    return type;
  },
};
const StateField = { define: (spec) => ({ stateField: true, spec }) };
class WidgetType {}
class RangeSetBuilder {
  constructor() { this.rows = []; }
  add(from, to, deco) { this.rows.push({ from, to, deco }); }
  finish() { return this.rows; }
}
const Decoration = {
  none: [],
  widget: (options) => ({ ...options, startSide: options.side }),
  replace: (options) => ({ ...options, startSide: 0, replace: true, spec: options, range(from, to) { return { from, to, value: this }; } }),
  set: (ranges) => ranges,
};
const EditorView = {
  decorations: { from: (field, get) => ({ facet: "decorations", field, get }) },
  editorAttributes: { of: (value) => value, from: (field, get) => ({ facet: "editorAttributes", field, get }) },
};
class TestModal {
  constructor(app) { this.app = app; }
  open() {}
  close() {}
}
class TestMarkdownView {}
class TestPluginSettingTab {}
class TestSetting {}

const originalLoad = Module._load;
Module._load = function loadWithStubs(request, parent, isMain) {
  if (request === "obsidian") {
    return {
      MarkdownRenderChild: class { constructor(el) { this.containerEl = el; } },
      MarkdownView: TestMarkdownView,
      Modal: TestModal,
      Notice: TestNotice,
      Plugin: class {},
      PluginSettingTab: TestPluginSettingTab,
      Setting: TestSetting,
      Platform: { isDesktopApp: true },
      normalizePath: (value) => value,
      editorInfoField,
      editorLivePreviewField,
      parseYaml: () => ({}),
    };
  }
  if (request === "@codemirror/state") {
    return { Prec: { highest: (value) => value }, StateEffect, StateField, RangeSetBuilder };
  }
  if (request === "@codemirror/view") {
    return { Decoration, WidgetType, ViewPlugin: { fromClass: (cls, options) => ({ cls, options }) }, EditorView };
  }
  return originalLoad.call(this, request, parent, isMain);
};
const LedgerToolsPlugin = require("../plugins/bob-ledger-tools/main.js");
Module._load = originalLoad;
const H = LedgerToolsPlugin.helpers;

class FakeNode {
  constructor(tag, doc, text = "") {
    this.tagName = tag ? tag.toUpperCase() : "#TEXT";
    this.nodeType = tag ? 1 : 3;
    this.ownerDocument = doc;
    this.parentNode = null;
    this.children = [];
    this.attrs = new Map();
    this.listeners = new Map();
    this._text = text;
  }
  get textContent() {
    return this.nodeType === 3 ? this._text : this.children.map((child) => child.textContent).join("");
  }
  set textContent(value) {
    this._text = String(value);
    if (this.nodeType === 1) this.children = [];
  }
  setAttribute(name, value) { this.attrs.set(name, String(value)); }
  getAttribute(name) { return this.attrs.has(name) ? this.attrs.get(name) : null; }
  hasAttribute(name) { return this.attrs.has(name); }
  removeAttribute(name) { this.attrs.delete(name); }
  appendChild(node) {
    if (node.parentNode && typeof node.parentNode.removeChild === "function") node.parentNode.removeChild(node);
    node.parentNode = this;
    this.children.push(node);
    return node;
  }
  removeChild(node) {
    const i = this.children.indexOf(node);
    if (i >= 0) this.children.splice(i, 1);
    node.parentNode = null;
    return node;
  }
  remove() { if (this.parentNode) this.parentNode.removeChild(this); }
  addEventListener(type, fn) {
    const rows = this.listeners.get(type) || [];
    rows.push(fn);
    this.listeners.set(type, rows);
  }
  dispatchEvent(event) {
    const payload = event || {};
    if (!payload.target) payload.target = this;
    if (typeof payload.preventDefault !== "function") payload.preventDefault = () => {};
    for (const callback of this.listeners.get(payload.type) || []) callback(payload);
    return true;
  }
  click() { this.dispatchEvent({ type: "click" }); }
  keydown(key, extra = {}) { this.dispatchEvent({ type: "keydown", key, ...extra }); }
  matches(selector) {
    return String(selector).split(",").some((part) => {
      const value = part.trim();
      const cls = /^\.([\w-]+)$/.exec(value);
      const tag = /^[a-z][\w-]*$/i.exec(value);
      const attr = /^\[([\w-]+)(?:="([^"]*)")?\]$/.exec(value);
      const taggedAttr = /^([a-z][\w-]*)\[([\w-]+)(?:="([^"]*)")?\]$/i.exec(value);
      const hasAttr = (name, expected) => this.attrs.has(name) && (expected === undefined || this.getAttribute(name) === expected);
      return Boolean(
        (cls && (this.getAttribute("class") || "").split(/\s+/).includes(cls[1]))
        || (tag && this.tagName === tag[0].toUpperCase())
        || (attr && hasAttr(attr[1], attr[2]))
        || (taggedAttr && this.tagName === taggedAttr[1].toUpperCase() && hasAttr(taggedAttr[2], taggedAttr[3])),
      );
    });
  }
  closest(selector) {
    let node = this;
    while (node) {
      if (node.nodeType === 1 && node.matches(selector)) return node;
      node = node.parentNode;
    }
    return null;
  }
  querySelectorAll(selector) {
    const found = [];
    const walk = (node) => {
      for (const child of node.children || []) {
        if (child.matches(selector)) found.push(child);
        walk(child);
      }
    };
    walk(this);
    return found;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
}

function makeDoc() {
  const doc = {
    createElement(tag) { return new FakeNode(tag, doc); },
    createTextNode(text) { return new FakeNode("", doc, String(text)); },
  };
  return doc;
}

function makeLeaf(path, source = "---\ntitle: x\n---\nbody\n") {
  const editor = {
    cursors: [],
    setCursor(pos) { this.cursors.push(pos); },
    scrollIntoView() {},
    focus() {},
  };
  const view = {
    file: { path },
    containerEl: null,
    editor,
    viewState: { type: "markdown", state: { mode: "preview", source: false, file: path } },
    async setViewState(next) { this.viewState = next; },
    getState() { return { ...(this.viewState.state || {}), file: path }; },
    async setState(next) { this.viewState = { type: "markdown", state: { ...next, file: path } }; },
    async openFile(file, options) { this.file = file; this.openOptions = options; },
  };
  const leaf = {
    view,
    workspaceState: { type: "markdown", state: { mode: "preview", source: false, file: path } },
    async getViewState() { return this.workspaceState; },
    async setViewState(next) { this.workspaceState = next; },
    async openFile(file, options) { this.view.file = file; this.openOptions = options; },
    source,
  };
  return leaf;
}

function makeApp({ files = ["notes/groceries.md"], activePath = "notes/groceries.md", frontmatter = { title: "x" } } = {}) {
  const vaultFiles = new Map(files.map((path) => [path, "---\ntitle: x\ncount: 1\n---\nbody\n"]));
  const leaf = activePath ? makeLeaf(activePath) : null;
  return {
    vault: {
      getAbstractFileByPath: (path) => (vaultFiles.has(path) ? { path } : null),
      read: async (file) => vaultFiles.get(file && file.path) ?? null,
    },
    metadataCache: {
      getFileCache: (file) => (file && vaultFiles.has(file.path) ? { frontmatter } : null),
    },
    workspace: {
      activeLeaf: leaf,
      leaves: leaf ? [leaf] : [],
      getLeavesOfType: () => (leaf ? [leaf] : []),
      getMostRecentLeaf: () => leaf,
      getActiveViewOfType: () => (leaf ? leaf.view : null),
      setActiveLeaf: () => {},
      openLinkText: async () => {},
    },
  };
}

function makeEntrypoints(app) {
  const inst = Object.create(LedgerToolsPlugin.prototype);
  inst.app = app;
  inst.commands = [];
  inst.addCommand = (spec) => { inst.commands.push(spec); return spec; };
  inst.apiPropertyShow = async () => ({ ok: false, code: "unavailable", message: "offline" });
  return inst;
}

function showReport(rows) {
  return {
    schema_version: 1,
    ok: true,
    path: "notes/groceries.md",
    note_kind: "note",
    capabilities: ["props_v1"],
    fingerprint: "sha256:aaa",
    frontmatter: { state: "ok", start_line: 1, end_line: 4 },
    properties: rows,
  };
}

function wireRow(overrides = {}) {
  return {
    key: "title",
    line: 2,
    end_line: 2,
    value: "Hello",
    kind: "text",
    style: {},
    role: "loose",
    owner: "props",
    editor: null,
    reason: null,
    duplicate: false,
    opaque: false,
    ...overrides,
  };
}

test("entry paths accept Markdown and resolve explicit over active", () => {
  assert.equal(H.propertyEditorEntryIsMarkdownPath("notes/groceries.md"), true);
  assert.equal(H.propertyEditorEntryIsMarkdownPath("notes/GROCERIES.MD"), true);
  assert.equal(H.propertyEditorEntryIsMarkdownPath("notes/groceries.txt"), false);
  assert.equal(H.propertyEditorEntryIsMarkdownPath(""), false);
  assert.equal(H.propertyEditorEntryIsMarkdownPath(null), false);
  const app = makeApp({ activePath: "notes/active.md", files: ["notes/active.md", "notes/other.md"] });
  const inst = makeEntrypoints(app);
  assert.deepEqual(H.propertyEditorEntryResolvePath(inst, { filePath: "notes/other.md" }), { ok: true, path: "notes/other.md" });
  assert.deepEqual(H.propertyEditorEntryResolvePath(inst, {}), { ok: true, path: "notes/active.md" });
  const empty = makeEntrypoints(makeApp({ files: [], activePath: "" }));
  empty.app.workspace.activeLeaf = null;
  assert.deepEqual(H.propertyEditorEntryResolvePath(empty, {}), { ok: false, reason: "missing-path" });
});

test("species hand-off maps owners and refuses unknown editors", () => {
  assert.equal(H.propertyEditorHandoffSpecies({ owner: "record", editor: "=" }), "record");
  assert.equal(H.propertyEditorHandoffSpecies({ owner: "intentions", editor: "=" }), "intentions");
  assert.equal(H.propertyEditorHandoffSpecies({ owner: "album", editor: "=" }), "album");
  assert.equal(H.propertyEditorHandoffSpecies({ owner: "bank", editor: "=" }), "bank");
  assert.equal(H.propertyEditorHandoffSpecies({ owner: "props", editor: null }), null);
  assert.equal(H.propertyEditorHandoffSpecies({ owner: "", editor: "=" }), null);
  assert.equal(H.propertyEditorHandoffSpecies({}), null);
});

test("recovery line prefers the earliest row, then frontmatter, then line one", () => {
  assert.equal(H.propertyEditorYamlIssueLine(showReport([wireRow({ key: "b", line: 4 }), wireRow({ key: "a", line: 3 })])), 3);
  assert.equal(H.propertyEditorYamlIssueLine({ frontmatter: { start_line: 7 } }), 7);
  assert.equal(H.propertyEditorYamlIssueLine({}), 1);
  assert.equal(H.propertyEditorYamlIssueLine(null), 1);
});

const actingVim = Object.freeze({
  readable: true,
  insertMode: false,
  visualMode: false,
  replaceMode: false,
  operator: null,
  keyBufferEmpty: true,
  countPending: false,
  registerPending: false,
});

function plusGateInput(overrides = {}) {
  return {
    key: "+",
    ctrlKey: false,
    altKey: false,
    metaKey: false,
    shiftKey: true,
    repeat: false,
    isComposing: false,
    defaultPrevented: false,
    inContent: true,
    livePreview: true,
    vim: actingVim,
    arm: { key: "+", canAct: () => true, run: () => {} },
    context: {},
    ...overrides,
  };
}

test("the + arm acts on a bare normal-mode plus, shifted included, and every guard refuses", () => {
  assert.equal(H.propertyCardBareKeyGate(plusGateInput()).act, true);
  assert.equal(H.propertyCardBareKeyGate(plusGateInput({ shiftKey: false })).act, true);
  for (const [name, override] of [
    ["modified", { ctrlKey: true }],
    ["repeat", { repeat: true }],
    ["composing", { isComposing: true }],
    ["not-content", { inContent: false }],
    ["not-live-preview", { livePreview: false }],
    ["no-vim", { vim: { ...actingVim, readable: false } }],
    ["insert", { vim: { ...actingVim, insertMode: true } }],
    ["counted", { vim: { ...actingVim, countPending: true } }],
    ["register", { vim: { ...actingVim, registerPending: true } }],
    ["operator", { vim: { ...actingVim, operator: "delete" } }],
    ["pending-equals", { vim: { ...actingVim, operator: "indentAuto" } }],
    ["unregistered-arm", { arm: null }],
    ["arm-refuses", { arm: { key: "+", canAct: () => false, run: () => {} } }],
  ]) {
    assert.equal(H.propertyCardBareKeyGate(plusGateInput(override)).act, false, name);
  }
});

test("setup registers the palette command, the + arm, and the drawer hook", () => {
  const inst = makeEntrypoints(makeApp());
  try {
    inst.setupPropertyEditorEntrypoints();
    const command = inst.commands.find((item) => item.id === "edit-note-properties");
    assert.ok(command, "palette command registered");
    assert.equal(command.name, "Edit note properties");
    const arm = inst.propertyCardSecondKeyArmRegistry().get("+");
    assert.ok(arm, "+ arm registered");
    assert.equal(arm.canAct({ path: "notes/groceries.md" }), true);
    assert.equal(arm.canAct({ path: "notes/groceries.txt" }), false);
    assert.equal(arm.canAct({}), false);
    const handlers = H.propertyCardFootAdapterHandlers(inst, "notes/groceries.md", {});
    assert.equal(typeof handlers.onOpenEditor, "function");
    assert.equal(typeof handlers.onAddProperty, "function");
    assert.equal(typeof handlers.onEditAll, "function");
  } finally {
    inst.teardownPropertyEditorEntrypoints();
  }
  const cleared = H.propertyCardFootAdapterHandlers(inst, "notes/groceries.md", {});
  assert.equal(cleared.onOpenEditor, null);
  assert.equal(cleared.onAddProperty, null);
  assert.equal(cleared.onEditAll, null);
});

test("bare + opens the generic Property Editor on bank.md", () => {
  const inst = makeEntrypoints(makeApp({
    files: ["bank.md"], activePath: "bank.md", frontmatter: { type: "[[area]]" },
  }));
  const calls = [];
  inst.openPropertyEditor = (options) => { calls.push(options); return { ok: true }; };
  try {
    inst.setupPropertyEditorEntrypoints();
    const arm = inst.propertyCardSecondKeyArmRegistry().get("+");
    assert.ok(arm, "the production + arm is registered");
    arm.run({ path: "bank.md" });
    assert.deepEqual(calls, [{ filePath: "bank.md" }]);
  } finally {
    inst.teardownPropertyEditorEntrypoints();
  }
});

test("drawer opener actions route through the editor hook with add/browse modes", async () => {
  const inst = makeEntrypoints(makeApp());
  try {
    inst.setupPropertyEditorEntrypoints();
    const hookCalls = [];
    H.propertyCardFootSetEditorHook((path, options = {}) => { hookCalls.push({ path, options }); });
    const handlers = H.propertyCardFootAdapterHandlers(inst, "notes/groceries.md", {});
    handlers.onOpenEditor("title");
    handlers.onAddProperty();
    handlers.onEditAll();
    assert.deepEqual(hookCalls, [
      { path: "notes/groceries.md", options: { key: "title", mode: undefined } },
      { path: "notes/groceries.md", options: { key: undefined, mode: "add" } },
      { path: "notes/groceries.md", options: { key: undefined, mode: "browse" } },
    ]);
  } finally {
    inst.teardownPropertyEditorEntrypoints();
  }
});

test("record sheet drawer exposes the same hook-gated opener actions", () => {
  const inst = makeEntrypoints(makeApp());
  try {
    inst.setupPropertyEditorEntrypoints();
    const handlers = inst.recordSheetFootHandlers("records/r.md");
    assert.equal(typeof handlers.onOpenEditor, "function");
    assert.equal(typeof handlers.onAddProperty, "function");
    assert.equal(typeof handlers.onEditAll, "function");
  } finally {
    inst.teardownPropertyEditorEntrypoints();
  }
  const cleared = makeEntrypoints(makeApp()).recordSheetFootHandlers("records/r.md");
  assert.equal(cleared.onOpenEditor, null);
  assert.equal(cleared.onAddProperty, null);
  assert.equal(cleared.onEditAll, null);
});

test("drawer body shows Add and Edit-all actions only while the hook is registered", () => {
  const doc = makeDoc();
  const inventory = {
    state: "ok",
    groups: [{ id: "loose", rows: [{ key: "title", value: "Hello", valueState: "text", line: 2 }] }],
    count: 1,
  };
  const withHook = H.propertyCardFootBuildEl(doc, {
    path: "notes/groceries.md",
    disclosureId: "foot-1",
    open: true,
    inventory,
    stamp: null,
    handlers: { onToggle: () => {}, onOpenEditor: () => {}, onAddProperty: () => {}, onEditAll: () => {} },
  });
  assert.ok(withHook && withHook.element, "foot builds");
  const actions = withHook.element.querySelectorAll('[data-property-foot-action]');
  assert.deepEqual(actions.map((node) => node.getAttribute("data-property-foot-action")), ["add", "edit-all"]);
  assert.equal(actions[0].textContent, "＋ Add property");
  assert.equal(actions[1].textContent, "✎ Edit all (+)");
  const keyButtons = withHook.element.querySelectorAll(".bob-property-card-foot-key-button");
  assert.equal(keyButtons.length, 1, "key label becomes a button while the hook is registered");

  const plain = H.propertyCardFootBuildEl(makeDoc(), {
    path: "notes/groceries.md",
    disclosureId: "foot-2",
    open: true,
    inventory,
    stamp: null,
    handlers: { onToggle: () => {} },
  });
  assert.equal(plain.element.querySelectorAll('[data-property-foot-action]').length, 0);
  assert.equal(plain.element.querySelectorAll(".bob-property-card-foot-key-button").length, 0);
});

test("drawer key buttons open the editor while value links keep navigating", () => {
  const doc = makeDoc();
  const inventory = {
    state: "ok",
    groups: [{ id: "loose", rows: [{ key: "link", value: "[[Target]]", valueState: "text", line: 2 }] }],
    count: 1,
  };
  const opened = [];
  const navigated = [];
  const built = H.propertyCardFootBuildEl(doc, {
    path: "notes/groceries.md",
    disclosureId: "foot-3",
    open: true,
    inventory,
    stamp: null,
    handlers: {
      onToggle: () => {},
      onOpenEditor: (key) => { opened.push(key); },
      onAddProperty: () => {},
      onEditAll: () => {},
      openPath: (target) => { navigated.push(target); },
    },
  });
  const keyButton = built.element.querySelector(".bob-property-card-foot-key-button");
  assert.ok(keyButton, "key button rendered");
  keyButton.click();
  assert.deepEqual(opened, ["link"]);
  keyButton.keydown("Enter");
  assert.deepEqual(opened, ["link", "link"]);
  const link = built.element.querySelector('a[data-href="[[Target]]"]') || built.element.querySelector("a");
  assert.ok(link, "value link rendered");
  link.click();
  assert.ok(navigated.length >= 1, "value link navigates instead of editing");
  assert.deepEqual(opened, ["link", "link"], "navigation never opens the editor");
});

test("openPropertyEditor refuses unusable targets with useful reasons", async () => {
  const unloaded = makeEntrypoints(makeApp());
  unloaded.propertyEditorEntrypointsActive = false;
  assert.deepEqual((await unloaded.openPropertyEditor({})).reason, "unloaded");

  const noActive = makeEntrypoints(makeApp({ files: [], activePath: "" }));
  noActive.app.workspace.activeLeaf = null;
  assert.deepEqual((await noActive.openPropertyEditor({})).reason, "missing-path");

  const text = makeEntrypoints(makeApp({ files: ["notes/a.txt"], activePath: "notes/a.txt" }));
  assert.deepEqual((await text.openPropertyEditor({})).reason, "non-markdown");

  const gone = makeEntrypoints(makeApp({ files: ["notes/kept.md"], activePath: "notes/kept.md" }));
  assert.deepEqual((await gone.openPropertyEditor({ filePath: "notes/missing.md" })).reason, "missing-note");
});

test("openPropertyEditor opens the shared modal and resolves the active note", async () => {
  const inst = makeEntrypoints(makeApp());
  try {
    inst.setupPropertyEditorEntrypoints();
    const first = await inst.openPropertyEditor({});
    assert.equal(first.ok, true);
    assert.equal(first.modal.filePath, "notes/groceries.md");
    assert.equal(first.modal.mode, "browse");
    assert.equal(inst.propertyEditorModal, first.modal);
    const explicit = await inst.openPropertyEditor({ filePath: "notes/groceries.md", key: "title", mode: "add" });
    assert.equal(explicit.ok, true);
    assert.equal(explicit.modal.mode, "add");
    assert.equal(explicit.modal.filePath, "notes/groceries.md");
    const busy = inst.propertyEditorModal;
    busy.pendingApply = true;
    const refused = await inst.openPropertyEditor({});
    assert.deepEqual(refused, { ok: false, reason: "busy" });
    busy.pendingApply = false;
  } finally {
    inst.teardownPropertyEditorEntrypoints();
  }
  assert.equal(inst.propertyEditorModal, null, "teardown closes the modal");
});

function fakeHandoffModal(filePath = "notes/groceries.md") {
  return {
    filePath,
    closed: false,
    closes: 0,
    painted: 0,
    refusal: null,
    status: null,
    close() { this.closed = true; this.closes += 1; },
    paintPropertyEditor() { this.painted += 1; },
  };
}

test("species hand-offs close the modal and pass the field", async () => {
  const inst = makeEntrypoints(makeApp());
  const calls = [];
  inst.openRecordCard = async (options) => { calls.push(["record", options]); return { ok: true }; };
  inst.openIntentionCard = async (options) => { calls.push(["intentions", options]); return { ok: true }; };
  inst.openAlbumSchemaEntry = async (options) => { calls.push(["album", options]); return { ok: true }; };
  inst.openBankSetupCard = async (options) => { calls.push(["bank", options]); return { ok: true }; };
  const modal = fakeHandoffModal();
  inst.propertyEditorModal = modal;
  await inst.propertyEditorHandoff({ modal, key: "field", owner: "record", editor: "=" });
  await inst.propertyEditorHandoff({ modal: fakeHandoffModal(), key: "summary", owner: "intentions", editor: "=" });
  await inst.propertyEditorHandoff({ modal: fakeHandoffModal(), key: "record", owner: "album", editor: "=" });
  await inst.propertyEditorHandoff({ modal: fakeHandoffModal(), key: "bank", owner: "bank", editor: "=" });
  assert.deepEqual(calls, [
    ["record", { filePath: "notes/groceries.md", field: "field" }],
    ["intentions", { filePath: "notes/groceries.md", field: "summary" }],
    ["album", { filePath: "notes/groceries.md", field: "record" }],
    ["bank", {}],
  ]);
  assert.equal(modal.closed, true, "hand-off closes the property modal");
});

test("ordinary notes keep the modal open with a missing-route explanation", async () => {
  const inst = makeEntrypoints(makeApp());
  const modal = fakeHandoffModal();
  const outcome = await inst.propertyEditorHandoff({ modal, key: "title", owner: "props", editor: null });
  assert.deepEqual(outcome, { ok: false, reason: "no-route" });
  assert.equal(modal.closed, false, "the modal stays open without a species editor");
  assert.equal(modal.refusal.code, "no-route");
  assert.match(modal.refusal.hint, /YAML/);
  assert.equal(modal.painted, 1);
});

test("browse equals hands card rows to the species editor and keeps drafts", async () => {
  const handed = [];
  const plugin = { onCardHandoff: undefined, onYamlEscape: undefined };
  const modal = new H.PropertyEditorModal({}, {
    plugin,
    filePath: "notes/groceries.md",
    report: showReport([wireRow({ key: "field", role: "card", owner: "record", editor: "=", line: 2 })]),
  });
  modal.onCardHandoff = (info) => { handed.push(info); };
  await modal.propertyEditorPerform("equals");
  assert.equal(handed.length, 1);
  assert.equal(handed[0].owner, "record");

  handed.length = 0;
  modal.stage = { id: "draft" };
  modal.announce = "";
  await modal.propertyEditorPerform("equals");
  assert.equal(handed.length, 0, "an open draft never routes");
  assert.match(modal.announce, /drafting/);

  modal.stage = null;
  modal.addName = { name: "n" };
  await modal.propertyEditorPerform("equals");
  assert.equal(handed.length, 0, "an open add draft never routes");
});

test("props excursion begins with the note path and stays leaf-pinned", () => {
  const inst = makeEntrypoints(makeApp());
  const leaf = makeLeaf("notes/groceries.md");
  inst.app.workspace.leaves = [leaf];
  inst.app.workspace.activeLeaf = leaf;
  const record = inst.albumYamlExcursionBegin(leaf, {
    kind: "props",
    notePath: "notes/groceries.md",
    viewState: { type: "markdown", state: {} },
    selectedKey: "title",
    reopenCard: true,
  });
  assert.ok(record, "excursion begins");
  assert.equal(record.kind, "props");
  assert.equal(H.albumYamlExcursionOwnPath(record), "notes/groceries.md");
  assert.equal(inst.albumYamlExcursionStillCurrent(leaf, record), true);
  leaf.view.file = { path: "notes/other.md" };
  assert.equal(inst.albumYamlExcursionStillCurrent(leaf, record), false, "leaf switches never follow");
  assert.equal(inst.albumYamlExcursionForLeaf(leaf), record, "the record stays until cleared");
});

test("y excursion jumps to the reported key line and installs Done state", async () => {
  const inst = makeEntrypoints(makeApp());
  const leaf = inst.app.workspace.activeLeaf;
  inst.apiPropertyShow = async () => ({
    ok: true,
    report: showReport([wireRow({ key: "title", line: 2 }), wireRow({ key: "count", line: 5, value: 1, kind: "number" })]),
  });
  const outcome = await inst.propertyEditorStartYamlExcursion({ filePath: "notes/groceries.md", key: "count" });
  assert.equal(outcome.ok, true);
  assert.equal(outcome.line, 5, "the reported source line wins over the text scan");
  const record = inst.albumYamlExcursionForLeaf(leaf);
  assert.ok(record, "excursion record installed");
  assert.equal(record.kind, "props");
  assert.equal(record.selectedKey, "count");
  assert.deepEqual(record.selection, { key: "count", ordinal: 0, line: 5 });
  assert.deepEqual(leaf.openOptions, { state: { mode: "source", source: true } });
  assert.equal(leaf.view.file.path, "notes/groceries.md");
});

test("YAML recovery uses the parser line even when a cached key is selected", async () => {
  for (const [state, line] of [["invalid", 4], ["unclosed", 1]]) {
    const inst = makeEntrypoints(makeApp());
    const report = showReport([wireRow({ key: "title", line: 2 })]);
    report.frontmatter = { state, start_line: 1, error: { message: "damaged YAML", line } };
    inst.apiPropertyShow = async () => ({ ok: true, report });
    const outcome = await inst.propertyEditorYamlEscape({ filePath: report.path, key: "title" });
    assert.equal(outcome.ok, true);
    assert.equal(outcome.line, line, state);
  }
});

test("YAML escape retains the selected duplicate occurrence through modal close", async () => {
  const inst = makeEntrypoints(makeApp());
  const report = showReport([
    wireRow({ key: "title", line: 2, duplicate: true }),
    wireRow({ key: "title", line: 3, duplicate: true }),
  ]);
  report.frontmatter = { state: "invalid", start_line: 1, error: { code: "prop_duplicate_key", line: 2 } };
  inst.apiPropertyShow = async () => ({ ok: true, report });
  let excursion;
  const modal = new H.PropertyEditorModal(inst.app, {
    plugin: inst, filePath: report.path, report,
    onYamlEscape: (info) => { excursion = inst.propertyEditorYamlEscape(info); },
  });
  modal.selectedId = "title::3";
  modal.close = () => { modal.closed = true; inst.propertyEditorModal = null; };
  inst.propertyEditorModal = modal;
  await modal.propertyEditorPerform("yaml");
  const outcome = await excursion;
  assert.equal(modal.closed, true);
  assert.equal(outcome.ok, true);
  assert.equal(outcome.line, 3, "the second occurrence must not collapse to the first key");
  const record = inst.albumYamlExcursionForLeaf(inst.app.workspace.activeLeaf);
  assert.deepEqual(record.selection, { key: "title", ordinal: 1, line: 3 });
});

test("Done refuses stale excursions and failed saves without reopening", async () => {
  const inst = makeEntrypoints(makeApp());
  const leaf = makeLeaf("notes/groceries.md");
  const record = inst.albumYamlExcursionBegin(leaf, { kind: "props", notePath: "notes/groceries.md", selectedKey: "title" });
  let opened = 0;
  inst.openPropertyEditor = async () => { opened += 1; return { ok: true }; };
  inst.albumYamlSaveExcursionEditors = async () => ({ ok: false, code: "save-failed", message: "nope" });
  const failed = await inst.propertyEditorYamlDoneAttempt(leaf, record);
  assert.deepEqual(failed, { ok: false, reason: "save-failed" });
  assert.equal(opened, 0);

  inst.albumYamlSaveExcursionEditors = async () => ({ ok: true });
  const other = makeLeaf("notes/other.md");
  const stale = await inst.propertyEditorYamlDoneAttempt(other, record);
  assert.deepEqual(stale, { ok: false, reason: "stale-excursion" });
  assert.equal(opened, 0);
});

test("Done saves, restores the leaf mode, and reopens the same surviving key", async () => {
  const inst = makeEntrypoints(makeApp());
  const leaf = makeLeaf("notes/groceries.md");
  leaf.workspaceState = { type: "markdown", state: { mode: "preview", source: false, file: "notes/groceries.md" } };
  const record = inst.albumYamlExcursionBegin(leaf, {
    kind: "props",
    notePath: "notes/groceries.md",
    viewState: leaf.workspaceState,
    selectedKey: "count",
    selection: { key: "count", ordinal: 0, line: 5 },
    reopenCard: true,
  });
  leaf.view.viewState = { type: "markdown", state: { mode: "source", source: true, file: "notes/groceries.md" } };
  const saved = [];
  inst.albumYamlSaveExcursionEditors = async (paths) => { saved.push(paths); return { ok: true }; };
  inst.apiPropertyShow = async () => ({
    ok: true,
    report: showReport([wireRow({ key: "title", line: 2 }), wireRow({ key: "count", line: 5, value: 1, kind: "number" })]),
  });
  const reopened = [];
  inst.openPropertyEditor = async (options) => { reopened.push(options); return { ok: true, modal: {} }; };
  const outcome = await inst.propertyEditorYamlDoneAttempt(leaf, record);
  assert.deepEqual(outcome, { ok: true, reopened: true });
  assert.deepEqual(saved, [["notes/groceries.md"]], "every target pane saves before Done restores");
  assert.equal(leaf.workspaceState.state.mode, "preview", "the leaf mode is restored");
  assert.equal(leaf.view.getState().source, false, "the view leaves raw Source");
  assert.equal(reopened[0].filePath, "notes/groceries.md");
  assert.equal(reopened[0].key, "count");
  assert.deepEqual(reopened[0].selection, { key: "count", ordinal: 0, line: 5 });
  assert.equal(inst.albumYamlExcursionForLeaf(leaf), null, "the excursion clears after Done");
});

test("Done after an external delete lands on the nearest surviving source position", async () => {
  const inst = makeEntrypoints(makeApp());
  const leaf = makeLeaf("notes/groceries.md");
  leaf.workspaceState = { type: "markdown", state: { mode: "preview", source: false, file: "notes/groceries.md" } };
  const record = inst.albumYamlExcursionBegin(leaf, {
    kind: "props",
    notePath: "notes/groceries.md",
    viewState: leaf.workspaceState,
    selectedKey: "keep_me",
    selection: { key: "keep_me", ordinal: 0, line: 3 },
    reopenCard: true,
  });
  inst.albumYamlSaveExcursionEditors = async () => ({ ok: true });
  inst.apiPropertyShow = async () => ({
    ok: true,
    report: showReport([
      wireRow({ key: "type", line: 2, role: "identity" }),
      wireRow({ key: "edit_me", line: 3 }),
    ]),
  });
  const reopened = [];
  inst.openPropertyEditor = async (options) => { reopened.push(options); return { ok: true, modal: {} }; };
  const outcome = await inst.propertyEditorYamlDoneAttempt(leaf, record);
  assert.deepEqual(outcome, { ok: true, reopened: true });
  assert.equal(reopened[0].key, "edit_me", "nearest survivor is edit_me at the deleted line, not the first row");
  assert.deepEqual(reopened[0].selection, { key: "edit_me", ordinal: 0, line: 3 });
});

test("Done retains the second duplicate after a source line shift", async () => {
  const inst = makeEntrypoints(makeApp());
  const leaf = makeLeaf("notes/groceries.md");
  leaf.workspaceState = { type: "markdown", state: { mode: "preview", source: false, file: "notes/groceries.md" } };
  const record = inst.albumYamlExcursionBegin(leaf, {
    kind: "props",
    notePath: "notes/groceries.md",
    viewState: leaf.workspaceState,
    selectedKey: "repeat",
    selection: { key: "repeat", ordinal: 1, line: 9 },
    reopenCard: true,
  });
  inst.albumYamlSaveExcursionEditors = async () => ({ ok: true });
  inst.apiPropertyShow = async () => ({
    ok: true,
    report: showReport([
      wireRow({ key: "repeat", line: 6, value: "first", duplicate: true }),
      wireRow({ key: "repeat", line: 11, value: "second", duplicate: true }),
    ]),
  });
  const reopened = [];
  inst.openPropertyEditor = async (options) => { reopened.push(options); return { ok: true, modal: {} }; };
  const outcome = await inst.propertyEditorYamlDoneAttempt(leaf, record);
  assert.deepEqual(outcome, { ok: true, reopened: true });
  assert.equal(reopened[0].key, "repeat");
  assert.deepEqual(reopened[0].selection, { key: "repeat", ordinal: 1, line: 11 },
    "ordinal plus nearest line beat an obsolete key::line");
});

test("legacy Done records without selection still reopen by key", async () => {
  const inst = makeEntrypoints(makeApp());
  const leaf = makeLeaf("notes/groceries.md");
  const record = inst.albumYamlExcursionBegin(leaf, {
    kind: "props",
    notePath: "notes/groceries.md",
    viewState: leaf.workspaceState,
    selectedKey: "count",
    reopenCard: true,
  });
  assert.equal(record.selection, null);
  inst.albumYamlSaveExcursionEditors = async () => ({ ok: true });
  inst.apiPropertyShow = async () => ({
    ok: true,
    report: showReport([wireRow({ key: "title", line: 2 }), wireRow({ key: "count", line: 5, value: 1, kind: "number" })]),
  });
  const reopened = [];
  inst.openPropertyEditor = async (options) => { reopened.push(options); return { ok: true, modal: {} }; };
  await inst.propertyEditorYamlDoneAttempt(leaf, record);
  assert.equal(reopened[0].key, "count");
});

test("Done reopens recovery mode when the YAML stays damaged", async () => {
  const inst = makeEntrypoints(makeApp());
  const leaf = makeLeaf("notes/groceries.md");
  const record = inst.albumYamlExcursionBegin(leaf, {
    kind: "props",
    notePath: "notes/groceries.md",
    viewState: leaf.workspaceState,
    selectedKey: "title",
    reopenCard: true,
  });
  inst.albumYamlSaveExcursionEditors = async () => ({ ok: true });
  inst.apiPropertyShow = async () => ({ ok: false, code: "failed", message: "no report" });
  const reopened = [];
  inst.openPropertyEditor = async (options) => { reopened.push(options); return { ok: true, modal: {} }; };
  const outcome = await inst.propertyEditorYamlDoneAttempt(leaf, record);
  assert.deepEqual(outcome, { ok: true, reopened: true });
  assert.equal(reopened[0].filePath, "notes/groceries.md");
  assert.equal(reopened[0].key, "title", "the kept key reopens in recovery");
});

test("props excursion snapshots derived rows and warns once per changed value", async () => {
  const inst = makeEntrypoints(makeApp());
  const before = showReport([
    wireRow({ key: "parent", line: 3, value: "[[bob]]", role: "derived", owner: "reading task", reason: "Projected from where the reading task lives; move the task." }),
    wireRow({ key: "title", line: 2, value: "Hello", role: "loose" }),
  ]);
  inst.apiPropertyShow = async () => ({ ok: true, report: before });
  const started = await inst.propertyEditorStartYamlExcursion({ filePath: "notes/groceries.md", key: "parent" });
  assert.equal(started.ok, true);
  const leaf = inst.app.workspace.activeLeaf;
  const record = inst.albumYamlExcursionForLeaf(leaf);
  assert.ok(Array.isArray(record.derivedSnapshot), "the excursion stores a derived snapshot");
  assert.equal(record.derivedSnapshot.length, 1);
  assert.equal(record.derivedSnapshot[0].key, "parent");
  TestNotice.messages = [];
  inst.albumYamlSaveExcursionEditors = async () => ({ ok: true });
  inst.apiPropertyShow = async () => ({
    ok: true,
    report: showReport([
      wireRow({ key: "parent", line: 3, value: "[[sase_blog]]", role: "derived", owner: "reading task", reason: "Projected from where the reading task lives; move the task." }),
      wireRow({ key: "title", line: 2, value: "Hello", role: "loose" }),
    ]),
  });
  const reopened = [];
  inst.openPropertyEditor = async (options) => { reopened.push(options); return { ok: true, modal: {} }; };
  const outcome = await inst.propertyEditorYamlDoneAttempt(leaf, record);
  assert.deepEqual(outcome, { ok: true, reopened: true });
  assert.equal(reopened.length, 1, "Done still reopens after a derived warning");
  const warnings = TestNotice.messages.filter((message) => message.includes("is derived"));
  assert.equal(warnings.length, 1, "one notice per changed derived value");
  assert.match(warnings[0], /parent/);
  assert.match(warnings[0], /Bob will restore it/);
});

test("props Done stays quiet for loose edits", async () => {
  const inst = makeEntrypoints(makeApp());
  inst.apiPropertyShow = async () => ({
    ok: true,
    report: showReport([wireRow({ key: "title", line: 2, value: "Hello", role: "loose" })]),
  });
  await inst.propertyEditorStartYamlExcursion({ filePath: "notes/groceries.md", key: "title" });
  const leaf = inst.app.workspace.activeLeaf;
  const record = inst.albumYamlExcursionForLeaf(leaf);
  TestNotice.messages = [];
  inst.albumYamlSaveExcursionEditors = async () => ({ ok: true });
  inst.apiPropertyShow = async () => ({
    ok: true,
    report: showReport([wireRow({ key: "title", line: 2, value: "Changed", role: "loose" })]),
  });
  inst.openPropertyEditor = async () => ({ ok: true, modal: {} });
  const outcome = await inst.propertyEditorYamlDoneAttempt(leaf, record);
  assert.deepEqual(outcome, { ok: true, reopened: true });
  assert.equal(TestNotice.messages.filter((message) => message.includes("is derived")).length, 0);
});

test("props excursion keeps the original view state on re-entry", async () => {
  const inst = makeEntrypoints(makeApp());
  inst.apiPropertyShow = async () => ({ ok: true, report: showReport([wireRow({ key: "title", line: 2 })]) });
  await inst.propertyEditorStartYamlExcursion({ filePath: "notes/groceries.md", key: "title" });
  const leaf = inst.app.workspace.activeLeaf;
  const first = inst.albumYamlExcursionForLeaf(leaf);
  const prior = first.viewState;
  await inst.propertyEditorStartYamlExcursion({ filePath: "notes/groceries.md", key: "title" });
  const second = inst.albumYamlExcursionForLeaf(leaf);
  assert.equal(second.viewState, prior, "the second excursion keeps the first prior view");
});

test("task-owned library refs capture the original parent span and skip its derived warning", async () => {
  const path = "ref/papers/attention.md";
  const original = "---\ntype: \"[[ref]]\"\nparent: \"[[reading]]\"\ntitle: Attention\n---\nbody\n";
  const inst = makeEntrypoints(makeApp({
    files: [path],
    activePath: path,
    frontmatter: { type: "[[ref]]", parent: "[[reading]]" },
  }));
  inst.app.vault.read = async () => original;
  const report = showReport([
    wireRow({ key: "parent", line: 3, value: "[[reading]]", role: "derived", owner: "reading task", reason: "Projected from where the reading task lives; move the task." }),
    wireRow({ key: "title", line: 4, value: "Attention", role: "loose" }),
  ]);
  report.path = path;
  report.note_kind = "reference";
  report.contract = { settings: [{ id: "parent", action: "ref_reparent" }] };
  inst.apiPropertyShow = async () => ({ ok: true, report });
  const started = await inst.propertyEditorStartYamlExcursion({ filePath: path, key: "parent" });
  assert.equal(started.ok, true);
  const leaf = inst.app.workspace.activeLeaf;
  const record = inst.albumYamlExcursionForLeaf(leaf);
  assert.ok(record.parentBaseline, "the original parent span is captured");
  assert.equal(record.parentBaseline.span.route, "reading");
  const again = await inst.propertyEditorStartYamlExcursion({ filePath: path, key: "parent" });
  assert.equal(again.ok, true);
  assert.equal(inst.albumYamlExcursionForLeaf(leaf).parentBaseline, record.parentBaseline, "re-entry keeps the original span");

  TestNotice.messages = [];
  inst.albumYamlSaveExcursionEditors = async () => ({ ok: true });
  inst.app.vault.read = async () => "---\ntype: \"[[ref]]\"\nparent: \"[[sase_blog]]\"\ntitle: Attention\n---\nbody\n";
  inst.propertyEditorYamlOfferAfterDone = async () => ({ handled: true, ok: true, action: "put-back" });
  inst.apiPropertyShow = async () => ({
    ok: true,
    report: showReport([
      wireRow({ key: "parent", line: 3, value: "[[sase_blog]]", role: "derived", owner: "reading task", reason: "Projected from where the reading task lives; move the task." }),
      wireRow({ key: "title", line: 4, value: "Attention", role: "loose" }),
    ]),
  });
  inst.openPropertyEditor = async () => ({ ok: true, modal: {} });
  const outcome = await inst.propertyEditorYamlDoneAttempt(leaf, inst.albumYamlExcursionForLeaf(leaf));
  assert.deepEqual(outcome, { ok: true, reopened: true });
  assert.equal(TestNotice.messages.filter((message) => message.includes("is derived")).length, 0, "the handled parent does not warn");
});

test("ordinary notes still warn on derived parent and never capture a baseline", async () => {
  const inst = makeEntrypoints(makeApp());
  inst.apiPropertyShow = async () => ({
    ok: true,
    report: showReport([wireRow({ key: "parent", line: 3, value: "[[bob]]", role: "derived", owner: "reading task" })]),
  });
  await inst.propertyEditorStartYamlExcursion({ filePath: "notes/groceries.md", key: "parent" });
  const record = inst.albumYamlExcursionForLeaf(inst.app.workspace.activeLeaf);
  assert.equal(record.parentBaseline, null);
});

test("failed restores never present the YAML parent offer", async () => {
  const path = "ref/papers/attention.md";
  const inst = makeEntrypoints(makeApp({
    files: [path],
    activePath: path,
    frontmatter: { type: "[[ref]]", parent: "[[reading]]" },
  }));
  let offered = 0;
  inst.propertyEditorYamlOfferAfterDone = async () => { offered += 1; return { handled: true }; };
  const leaf = inst.app.workspace.activeLeaf;
  const record = inst.albumYamlExcursionBegin(leaf, {
    kind: "props",
    notePath: path,
    parentBaseline: { notePath: path, span: { raw: 'parent: "[[reading]]"\n' } },
    selectedKey: "parent",
  });
  inst.albumYamlSaveExcursionEditors = async () => ({ ok: true });
  inst.albumYamlExcursionRestoreView = async () => ({ ok: false, reason: "restore-failed" });
  inst.openPropertyEditor = async () => ({ ok: true });
  const failed = await inst.propertyEditorYamlDoneAttempt(leaf, record);
  assert.deepEqual(failed, { ok: false, reason: "restore-failed" });
  assert.equal(offered, 0);
});

test("failed saves never present the YAML parent offer", async () => {
  const path = "ref/papers/attention.md";
  const inst = makeEntrypoints(makeApp({
    files: [path],
    activePath: path,
    frontmatter: { type: "[[ref]]", parent: "[[reading]]" },
  }));
  let offered = 0;
  inst.propertyEditorYamlOfferAfterDone = async () => { offered += 1; return { handled: true }; };
  const leaf = inst.app.workspace.activeLeaf;
  const record = inst.albumYamlExcursionBegin(leaf, {
    kind: "props",
    notePath: path,
    parentBaseline: { notePath: path, span: { raw: 'parent: "[[reading]]"\n' } },
    selectedKey: "parent",
  });
  inst.albumYamlSaveExcursionEditors = async () => ({ ok: false, code: "save-failed", message: "nope" });
  inst.openPropertyEditor = async () => ({ ok: true });
  const failed = await inst.propertyEditorYamlDoneAttempt(leaf, record);
  assert.deepEqual(failed, { ok: false, reason: "save-failed" });
  assert.equal(offered, 0);
});

test("a closed or replaced leaf after the offer does not reopen another note", async () => {
  const path = "ref/papers/attention.md";
  const inst = makeEntrypoints(makeApp({ files: [path], activePath: path }));
  const leaf = inst.app.workspace.activeLeaf;
  const record = inst.albumYamlExcursionBegin(leaf, {
    kind: "props",
    notePath: path,
    viewState: leaf.workspaceState,
    parentBaseline: { notePath: path, span: { raw: 'parent: "[[reading]]"\n' } },
    selectedKey: "parent",
    reopenCard: true,
  });
  inst.albumYamlSaveExcursionEditors = async () => ({ ok: true });
  inst.propertyEditorYamlOfferAfterDone = async () => {
    inst.albumYamlExcursionClear(leaf);
    return { handled: true, ok: true, action: "put-back" };
  };
  let opened = 0;
  inst.openPropertyEditor = async () => { opened += 1; return { ok: true }; };
  const outcome = await inst.propertyEditorYamlDoneAttempt(leaf, record);
  assert.deepEqual(outcome, { ok: false, reason: "stale-excursion" });
  assert.equal(opened, 0);
});

