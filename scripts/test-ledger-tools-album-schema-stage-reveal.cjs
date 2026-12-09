const assert = require("node:assert/strict");
const Module = require("node:module");
const test = require("node:test");

class TestPlugin {
  constructor(app) { this.app = app; }
  registerEditorExtension() {}
  registerMarkdownPostProcessor() {}
  registerEvent() {}
}
class TestNotice { constructor(message) { TestNotice.messages.push(String(message)); } }
TestNotice.messages = [];

const editorInfoField = { info: true };
const editorLivePreviewField = { live: true };
const StateEffect = { define: () => ({ of(value) { return { effect: this, value }; }, is(other) { return this === other; } }) };
class WidgetType {}
class RangeSetBuilder { constructor() { this.rows = []; } add(from, to, deco) { this.rows.push({ from, to, deco }); } finish() { return this.rows; } }
const Decoration = { none: [], widget: (options) => ({ widget: options.widget, side: options.side }) };
const originalLoad = Module._load;
Module._load = function loadWithStubs(request, parent, isMain) {
  if (request === "obsidian") return {
    MarkdownRenderChild: class { constructor(el) { this.containerEl = el; } },
    Notice: TestNotice, Plugin: TestPlugin, Platform: { isDesktopApp: true },
    normalizePath: (value) => value, editorInfoField, editorLivePreviewField,
  };
  if (request === "@codemirror/state") return { Prec: { highest: (value) => value }, StateEffect, RangeSetBuilder };
  if (request === "@codemirror/view") return {
    Decoration, WidgetType, ViewPlugin: { fromClass: (cls, options) => ({ cls, options }) },
  };
  return originalLoad.call(this, request, parent, isMain);
};
const LedgerToolsPlugin = require("../plugins/bob-ledger-tools/main.js");
const { helpers } = LedgerToolsPlugin;
Module._load = originalLoad;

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
    this.disabled = false;
    const self = this;
    this.classList = {
      add(name) { const xs = new Set((self.getAttribute("class") || "").split(/\s+/).filter(Boolean)); xs.add(name); self.setAttribute("class", [...xs].join(" ")); },
      remove(name) { const xs = (self.getAttribute("class") || "").split(/\s+/).filter((x) => x && x !== name); self.setAttribute("class", xs.join(" ")); },
      contains(name) { return (self.getAttribute("class") || "").split(/\s+/).includes(name); },
    };
  }
  get textContent() { return this.nodeType === 3 ? this._text : this.children.map((child) => child.textContent).join(""); }
  set textContent(value) { this._text = String(value); if (this.nodeType === 1) this.children = [new FakeNode("", this.ownerDocument, this._text)]; }
  get firstChild() { return this.children[0] || null; }
  setAttribute(name, value) { this.attrs.set(name, String(value)); }
  getAttribute(name) { return this.attrs.has(name) ? this.attrs.get(name) : null; }
  removeAttribute(name) { this.attrs.delete(name); }
  appendChild(node) { node.parentNode?.removeChild?.(node); node.parentNode = this; this.children.push(node); return node; }
  insertBefore(node, before) {
    node.parentNode?.removeChild?.(node);
    node.parentNode = this;
    const index = this.children.indexOf(before);
    if (index < 0) this.children.push(node);
    else this.children.splice(index, 0, node);
    return node;
  }
  removeChild(node) { const i = this.children.indexOf(node); if (i >= 0) this.children.splice(i, 1); node.parentNode = null; return node; }
  empty() { while (this.firstChild) this.removeChild(this.firstChild); }
  addEventListener(type, fn) { const rows = this.listeners.get(type) || []; rows.push(fn); this.listeners.set(type, rows); }
  contains(node) { return node === this || this.children.some((child) => child.contains(node)); }
  focus() { if (!this.disabled) this.ownerDocument.activeElement = this; }
  setSelectionRange(start, end, direction = "none") { this.selectionStart = start; this.selectionEnd = end; this.selectionDirection = direction; }
  getBoundingClientRect() { return { left: 0, top: 0, width: 10, height: 10 }; }
  dispatchEvent(event) {
    const payload = event || {};
    if (!payload.target) payload.target = this;
    let current = this;
    while (current) {
      for (const callback of current.listeners?.get?.(payload.type) || []) callback(payload);
      current = current.parentNode;
    }
    return true;
  }
  click() { if (!this.disabled) this.dispatchEvent({ type: "click", preventDefault() {} }); }
  matches(selector) {
    return String(selector).split(",").some((part) => {
      const value = part.trim();
      const cls = /^\.([\w-]+)$/.exec(value);
      const tag = /^[a-z][\w-]*$/i.exec(value);
      const attr = /^\[([\w-]+)(?:="([^"]*)")?\]$/.exec(value);
      const taggedAttr = /^([a-z][\w-]*)\[([\w-]+)(?:="([^"]*)")?\]$/i.exec(value);
      const hasAttr = (name, expected) => this.attrs.has(name) && (expected === undefined || this.getAttribute(name) === expected);
      return Boolean((cls && this.classList.contains(cls[1])) || (tag && this.tagName === tag[0].toUpperCase()) ||
        (attr && hasAttr(attr[1], attr[2])) ||
        (taggedAttr && this.tagName === taggedAttr[1].toUpperCase() && hasAttr(taggedAttr[2], taggedAttr[3])));
    });
  }
  closest(selector) { let node = this; while (node) { if (node.nodeType === 1 && node.matches(selector)) return node; node = node.parentNode; } return null; }
  querySelectorAll(selector) { const found = []; const walk = (node) => { for (const child of node.children || []) { if (child.matches(selector)) found.push(child); walk(child); } }; walk(this); return found; }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
}

function makeDoc() {
  return {
    activeElement: null,
    createElement(tag) { return new FakeNode(tag, this); },
    createTextNode(text) { return new FakeNode("", this, String(text)); },
  };
}

const album = (overrides = {}) => ({
  path: "eat.md", stem: "eat", title: "Zettel", noun: "note",
  parent: "body.md", parent_kind: "area", owner: "body", root: "body",
  breadcrumb: ["This is only a display string"], fields: [], issues: [],
  index: { state: "current" }, ...overrides,
});
const zettelFields = () => [
  { key: "status", label: "Status", kind: "choices", required: true, list: false, line: 12,
    description: "Climb Seed → Draft → Ready.",
    choices: [
      { value: "seed", label: "🌱 Seed", count: 0, description: "Just planted." },
      { value: "draft", label: "✍️ Draft", count: 4, description: "Being written." },
      { value: "ready", label: "✅ Ready", count: 0, description: "Ready to publish." },
    ] },
  { key: "claim", label: "Claim", kind: "text", required: true, list: false, line: 20,
    description: "The sentence this note is trying to prove." },
  { key: "section", label: "Section", kind: "choices", required: false, list: false, line: 24,
    description: "Where this note lives in the outline.",
    choices: [
      { value: "intro", label: "🪝 Intro", count: 0, description: "Opening." },
      { value: "sase", label: "🧱 What is SASE?", count: 1, description: "The SASE section." },
    ] },
];
const FIELD_CAPABILITY = ["album_choice_descriptions_v1", "album_field_descriptions_v1"];
function report(entry = album(), capabilities = []) {
  return helpers.albumIndexReport({
    schema_version: 1, ok: true, albums: [entry], catalogs: [], counts: {}, capabilities,
  });
}
function fixture(entry = album(), capabilities = []) {
  const doc = makeDoc();
  const files = new Map(["eat.md", "body.md"].map((path) => [path, { path }]));
  const caches = new Map([
    ["eat.md", { frontmatter: { type: "[[album]]" }, headings: [{ level: 1, heading: "Zettel" }] }],
    ["body.md", { frontmatter: { type: "[[area]]", root_parent: true }, headings: [{ level: 1, heading: "Body" }] }],
  ]);
  const app = {
    document: doc,
    vault: { getAbstractFileByPath: (path) => files.get(path) || null },
    metadataCache: {
      getFirstLinkpathDest: (target) => files.get(`${String(target).replace(/\.md$/i, "")}.md`) || null,
      getFileCache: (file) => caches.get(file?.path) || null,
    },
    workspace: { getLeavesOfType: () => [] },
  };
  const plugin = new LedgerToolsPlugin(app);
  const state = { report: report(entry, capabilities), stale: false, refreshing: false, generation: 1, reportGeneration: 1 };
  plugin.albumReportState = () => state;
  plugin.albumHeaderActive = true;
  plugin.albumVaultGeneration = 1;
  return { app, doc, plugin, state };
}
function openCard(entryOverrides = {}, capabilities = []) {
  const entry = album({
    schema_fingerprint: "sha256:stage-reveal",
    emoji: "🗂️", label: "Zettel", noun: "note", plural: "notes",
    records: 4, dated_notes: false, fields: zettelFields(), issues: [],
    ...entryOverrides,
  });
  const { app, plugin, state } = fixture(entry, capabilities);
  plugin.apiAlbumUpdatePreview = async () => {
    return { ok: true, report: { ok: true, changed: false, consequence: "ok", per_op: [], group_before: "a", group_after: "a", warnings: [] } };
  };
  plugin.apiAlbumUpdateApply = async () => ({ ok: true, report: { ok: true, changed: false } });
  plugin.apiAlbumSubscribe = () => () => {};
  const model = helpers.albumHeaderModel(state.report, "eat.md", {
    sourcePath: "eat.md", metadataCache: app.metadataCache, vault: app.vault,
  });
  const modal = plugin.openAlbumSchemaCard(model, "eat.md").modal;
  return { app, plugin, state, model, modal };
}
function setNewFieldKind(modal, kind) {
  const input = modal.schemaInput("newFieldKind");
  assert.ok(input, "kind select exists");
  input.value = kind;
  input.dispatchEvent({ type: "change" });
  return input;
}
function press(modal, targetKey, event) {
  const node = modal.contentEl.querySelector(`[data-target-key="${targetKey}"]`);
  assert.ok(node, `target ${targetKey} exists`);
  node.dispatchEvent({ type: "keydown", preventDefault() {}, ...event });
  return node;
}
function region(modal, name) {
  return modal.contentEl.querySelector(`[data-schema-region="${name}"]`);
}
async function withScrollLog(fn) {
  const seen = [];
  const had = FakeNode.prototype.scrollIntoView;
  FakeNode.prototype.scrollIntoView = function scrollIntoView(options) {
    seen.push({ node: this, options: options || {} });
  };
  try {
    return await fn(seen);
  } finally {
    if (had === undefined) delete FakeNode.prototype.scrollIntoView;
    else FakeNode.prototype.scrollIntoView = had;
  }
}
function assertNearest(seen, message) {
  for (const item of seen) {
    assert.deepEqual(item.options, { block: "nearest" }, message || "every reveal uses nearest");
  }
}
function openReveal(modal, inputName) {
  const hints = region(modal, "hints");
  const panel = modal.contentEl.querySelector("[data-schema-stage]");
  const input = modal.schemaInput(inputName);
  return { hints, panel, input };
}

test("selecting a field and pressing Enter reveals hints, the stage, then the focused input", async () => {
  const { modal } = openCard();
  press(modal, "stats", { key: "1" });
  assert.equal(modal.selectedKey, "field:status");
  await withScrollLog((seen) => {
    press(modal, "field:status", { key: "Enter" });
    const { hints, panel, input } = openReveal(modal, "fieldLabel");
    assert.ok(modal.stage && modal.stage.kind === "field", "field stage opens");
    assert.ok(hints && panel && input, "hints, panel, and fieldLabel exist");
    assert.equal(seen.length, 3, "open reveal is three nearest scrolls");
    assert.equal(seen[0].node, hints, "hints region first");
    assert.equal(seen[1].node, panel, "stage panel second");
    assert.equal(seen[2].node, input, "focused fieldLabel last");
    assertNearest(seen);
  });
  modal.close();
});

test("choice, + choice, + field, and album stages reveal in the same order", async () => {
  const cases = [
    { kind: "choice", key: "choice:status:seed", input: "choiceLabel" },
    { kind: "choice-add", key: "add-choice:status", input: "choiceLabel" },
    { kind: "field-add", key: "add-field", input: "newFieldLabel" },
    { kind: "album", key: "stats", input: "albumLabel" },
  ];
  for (const row of cases) {
    const { modal } = openCard();
    modal.schemaSelect(row.key);
    await withScrollLog((seen) => {
      assert.equal(modal.schemaStage(row.kind, row.key), true, `${row.kind} opens`);
      const { hints, panel, input } = openReveal(modal, row.input);
      assert.ok(hints && panel && input, `${row.kind} paints hints, panel, and ${row.input}`);
      assert.equal(seen[0].node, hints, `${row.kind}: hints first`);
      assert.equal(seen[1].node, panel, `${row.kind}: panel second`);
      assert.equal(seen[2].node, input, `${row.kind}: ${row.input} last`);
      assert.equal(seen.length, 3, `${row.kind} reveal is three nearest scrolls`);
      assertNearest(seen, `${row.kind} uses nearest`);
    });
    modal.close();
  }
});

test("the Description path reveals the fieldDescription input last", async () => {
  const { modal } = openCard({}, FIELD_CAPABILITY);
  await withScrollLog((seen) => {
    assert.equal(modal.schemaStage("field", "field:status", "fieldDescription"), true);
    const { hints, panel, input } = openReveal(modal, "fieldDescription");
    assert.ok(input, "fieldDescription exists on a capable album");
    assert.equal(modal.stageDraft.focusName, "fieldDescription");
    assert.equal(seen[0].node, hints);
    assert.equal(seen[1].node, panel);
    assert.equal(seen[2].node, input, "Description-focused open reveals that input last");
    assertNearest(seen);
  });
  modal.close();
});

test("typing and same-key stage paints do not reveal the panel again", async () => {
  const { modal } = openCard();
  await withScrollLog((seen) => {
    modal.schemaStage("field", "field:status");
    const opened = seen.length;
    assert.ok(opened >= 3, "opening reveals");
    const input = modal.schemaInput("fieldLabel");
    input.value = "Status v2";
    input.dispatchEvent({ type: "input" });
    modal.paintSchemaCard("stage");
    modal.paintSchemaCard("session");
    assert.equal(seen.length, opened, "same-key paints do not reveal again");
  });
  modal.close();
});

test("Esc and a successful apply reveal the selected field row", async () => {
  const cancelled = openCard();
  cancelled.modal.schemaSelect("field:status");
  await withScrollLog((seen) => {
    cancelled.modal.schemaStage("field", "field:status");
    seen.length = 0;
    cancelled.modal.onEscapeKey({ key: "Escape", preventDefault() {}, stopPropagation() {} });
    assert.equal(cancelled.modal.stage, null, "Esc cancels the stage");
    assert.ok(seen.some((item) => item.node.getAttribute?.("data-target-key") === "field:status"),
      "Esc reveals the selected field row");
    assertNearest(seen);
  });
  cancelled.modal.close();

  const applied = openCard();
  applied.modal.schemaSelect("field:status");
  applied.modal.schemaStage("field", "field:status");
  const origGetState = applied.modal.session.getState.bind(applied.modal.session);
  applied.modal.session.getState = () => ({ ...origGetState(), canApply: true, status: "preview-ready" });
  applied.modal.session.apply = async () => ({ ok: true, changed: true });
  await withScrollLog(async (seen) => {
    seen.length = 0;
    await applied.modal.schemaApply();
    assert.equal(applied.modal.stage, null, "a changing apply closes the stage");
    assert.ok(seen.some((item) => item.node.getAttribute?.("data-target-key") === "field:status"),
      "apply reveals the selected field row");
    assertNearest(seen);
  });
  applied.modal.close();
});

test("Add initial choice reveals the new row and its label input", async () => {
  const { modal } = openCard();
  modal.schemaStage("field-add", "add-field");
  setNewFieldKind(modal, "choices");
  await withScrollLog((seen) => {
    modal.schemaStageAddInitialChoice();
    const row = modal.contentEl.querySelector('[data-choice-index="1"]');
    const input = modal.schemaInput("choiceLabel1");
    assert.ok(row && input, "the added initial-choice row exists");
    assert.ok(seen.some((item) => item.node === row || item.node === input),
      "Add initial choice reveals the new row or its label");
    assertNearest(seen);
  });
  modal.close();
});

test("opening and closing stages never throws without scrollIntoView", () => {
  const { modal } = openCard();
  assert.equal(typeof FakeNode.prototype.scrollIntoView, "undefined");
  modal.schemaSelect("field:status");
  assert.doesNotThrow(() => modal.schemaStage("field", "field:status"));
  assert.doesNotThrow(() => modal.schemaCancelStage());
  assert.doesNotThrow(() => modal.schemaStage("field-add", "add-field"));
  assert.doesNotThrow(() => modal.schemaStageAddInitialChoice());
  assert.doesNotThrow(() => modal.schemaStageRemoveInitialChoice(1));
  assert.doesNotThrow(() => modal.onEscapeKey({ key: "Escape", preventDefault() {}, stopPropagation() {} }));
  modal.close();
});
