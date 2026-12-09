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
  get nextSibling() { const xs = this.parentNode?.children || []; return xs[xs.indexOf(this) + 1] || null; }
  setAttribute(name, value) { this.attrs.set(name, String(value)); }
  getAttribute(name) { return this.attrs.has(name) ? this.attrs.get(name) : null; }
  removeAttribute(name) { this.attrs.delete(name); }
  appendChild(node) { node.parentNode?.removeChild?.(node); node.parentNode = this; this.children.push(node); return node; }
  removeChild(node) { const i = this.children.indexOf(node); if (i >= 0) this.children.splice(i, 1); node.parentNode = null; return node; }
  empty() { while (this.firstChild) this.removeChild(this.firstChild); }
  addEventListener(type, fn) { const rows = this.listeners.get(type) || []; rows.push(fn); this.listeners.set(type, rows); }
  contains(node) { return node === this || this.children.some((child) => child.contains(node)); }
  focus() { if (!this.disabled) this.ownerDocument.activeElement = this; }
  setSelectionRange(start, end, direction = "none") { this.selectionStart = start; this.selectionEnd = end; this.selectionDirection = direction; }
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
  path: "eat.md", stem: "eat", title: "Restaurants", noun: "restaurant",
  parent: "body", parent_kind: "area", owner: "body", root: "body",
  breadcrumb: ["This is only a display string"], fields: [], issues: [],
  index: { state: "current" }, ...overrides,
});

function report(entry = album()) {
  return helpers.albumIndexReport({
    schema_version: 1, ok: true, albums: [entry], catalogs: [], counts: {}, capabilities: [],
  });
}

function fixture(entry = album()) {
  const doc = makeDoc();
  const files = new Map(["eat.md", "body.md"].map((path) => [path, { path }]));
  const caches = new Map([
    ["eat.md", { frontmatter: { type: "[[album]]" }, headings: [{ level: 1, heading: "Restaurants" }] }],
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
  const state = { report: report(entry), stale: false, refreshing: false, generation: 1, reportGeneration: 1 };
  plugin.albumReportState = () => state;
  plugin.albumHeaderActive = true;
  plugin.albumVaultGeneration = 1;
  plugin.apiAlbumUpdatePreview = async () => ({ ok: true, report: { ok: true, consequence: "preview", per_op: [] } });
  plugin.apiAlbumUpdateApply = async () => ({ ok: true, report: { ok: true, changed: false } });
  plugin.apiAlbumSubscribe = () => () => {};
  return { app, doc, plugin, state };
}

function gatingEntry() {
  return album({
    schema_fingerprint: "sha256:kind-gating",
    fields: [
      {
        key: "status", label: "Status", kind: "choices", required: true, list: false,
        choices: [{ value: "liked", label: "💚 Liked" }],
      },
      { key: "title", label: "Title", kind: "text", required: false, list: false, choices: [] },
      { key: "amount", label: "Amount", kind: "number", required: false, list: false, default: 0, min: 0, choices: [] },
      { key: "year", label: "Year", kind: "number", required: false, list: false, min: 1888, max: 2100, choices: [] },
      { key: "visited", label: "Visited", kind: "date", required: false, list: false, choices: [] },
      { key: "page", label: "Page", kind: "url", required: false, list: false, choices: [] },
      { key: "note", label: "Note", kind: "link", required: false, list: false, choices: [] },
    ],
  });
}

function openCard(entry = gatingEntry()) {
  const { app, plugin, state } = fixture(entry);
  const model = helpers.albumHeaderModel(state.report, "eat.md", {
    sourcePath: "eat.md", metadataCache: app.metadataCache, vault: app.vault,
  });
  const modal = plugin.openAlbumSchemaCard(model, "eat.md").modal;
  return { app, plugin, state, model, modal };
}

function boundNames(modal) {
  return (modal.contentEl.querySelectorAll("[data-schema-input]") || [])
    .map((input) => input.getAttribute("data-schema-input"))
    .filter((name) => name === "fieldMin" || name === "fieldMax");
}

function identityNote(modal) {
  return modal.contentEl.querySelector(".bob-album-schema-identity-note")?.textContent || "";
}

function setKind(modal, kind) {
  const input = modal.schemaInput("newFieldKind");
  assert.ok(input, "kind select exists");
  input.value = kind;
  input.dispatchEvent({ type: "change" });
  return input;
}

test("field stages hide bound inputs on every non-number kind", () => {
  const { modal } = openCard();
  for (const key of ["status", "title", "visited", "page", "note"]) {
    modal.schemaStage("field", `field:${key}`);
    assert.deepEqual(boundNames(modal), [], `${key} has no bound inputs`);
    assert.equal(modal.schemaInput("minPresent"), null, `${key} has no Use minimum`);
    assert.equal(modal.contentEl.querySelector('[data-schema-action="unset-minimum"]'), null);
    assert.equal(modal.contentEl.querySelector('[data-schema-action="unset-maximum"]'), null);
    modal.schemaCancelStage();
  }
  modal.close();
});

test("number fields show exactly two blank-means-unset bound inputs", () => {
  const { modal } = openCard();
  modal.schemaStage("field", "field:amount");
  assert.deepEqual(boundNames(modal), ["fieldMin", "fieldMax"]);
  assert.equal(modal.schemaInput("minPresent"), null);
  assert.equal(modal.schemaInput("maxPresent"), null);
  assert.equal(modal.contentEl.querySelector('[data-schema-action="unset-minimum"]'), null);
  assert.equal(modal.contentEl.querySelector('[data-schema-action="unset-maximum"]'), null);
  assert.equal(modal.schemaInput("fieldMin").value, "0");
  assert.equal(modal.schemaInput("fieldMax").value, "");
  assert.equal(modal.schemaInput("fieldMin").getAttribute("aria-label"), "Minimum");
  assert.equal(modal.schemaInput("fieldMax").getAttribute("aria-label"), "Maximum");
  modal.close();
});

test("blank bound inputs unset; unchanged and 0 round-trip without NaN", () => {
  const { modal } = openCard();
  modal.schemaStage("field", "field:amount");
  assert.equal(modal.schemaBuildStageOp(), null, "untouched {default: 0, min: 0} is a no-op");

  modal.schemaInput("fieldMin").value = "0";
  assert.equal(modal.schemaBuildStageOp(), null, "re-entering 0 keeps the authored bound");

  modal.schemaInput("fieldMin").value = "";
  assert.deepEqual(modal.schemaBuildStageOp(), {
    op: "field.set", field: "amount", set: {}, unset: ["min"],
  }, "clearing an authored bound unsets it");

  modal.schemaInput("fieldMin").value = "0";
  assert.deepEqual(modal.schemaBuildStageOp(), null, "typing 0 back matches the authored bound");

  modal.schemaCancelStage();
  modal.schemaStage("field", "field:year");
  assert.equal(modal.schemaBuildStageOp(), null, "untouched min/max is a no-op");
  modal.schemaInput("fieldMin").value = "0";
  assert.deepEqual(modal.schemaBuildStageOp(), {
    op: "field.set", field: "year", set: { min: 0 }, unset: [],
  }, "0 is a real bound, not blank");

  modal.schemaInput("fieldMin").value = "nope";
  const invalid = modal.schemaBuildStageOp();
  assert.equal(invalid.set.min, "nope");
  assert.equal(JSON.parse(JSON.stringify(invalid)).set.min, "nope", "unparsable bounds never become JSON null");
  modal.close();
});

test("a stale draft carrying bounds on a Choices field emits no bound op", () => {
  const { modal } = openCard();
  modal.schemaStage("field", "field:status");
  modal.stageDraft.values.minPresent = true;
  modal.stageDraft.values.maxPresent = true;
  modal.stageDraft.values.fieldMin = "1";
  modal.stageDraft.values.fieldMax = "9";
  assert.equal(modal.schemaBuildStageOp(), null);
  modal.schemaInput("fieldLabel").value = "Lifecycle";
  const op = modal.schemaBuildStageOp();
  assert.deepEqual(op, {
    op: "field.set", field: "status", set: { label: "Lifecycle" }, unset: [],
  });
  assert.equal(Object.prototype.hasOwnProperty.call(op.set, "min"), false);
  assert.equal(Object.prototype.hasOwnProperty.call(op.set, "max"), false);
  modal.close();
});

test("status hides Default controls and never emits a default op", () => {
  const { modal } = openCard();
  modal.schemaStage("field", "field:status");
  assert.equal(modal.schemaInput("defaultPresent"), null);
  assert.equal(modal.schemaInput("fieldDefault"), null);
  assert.equal(modal.contentEl.querySelector('[data-schema-action="unset-default"]'), null);
  modal.stageDraft.values.defaultPresent = true;
  modal.stageDraft.values.fieldDefault = "liked";
  assert.equal(modal.schemaBuildStageOp(), null, "a stale default draft is ignored on status");

  modal.schemaCancelStage();
  modal.schemaStage("field", "field:amount");
  assert.ok(modal.schemaInput("defaultPresent"), "non-status fields still show Default");
  assert.ok(modal.schemaInput("fieldDefault"));
  assert.ok(modal.contentEl.querySelector('[data-schema-action="unset-default"]'));
  modal.close();
});

test("Initial choices appear only for kind choices, and switching kinds repaints", () => {
  const { modal } = openCard();
  modal.schemaStage("field-add", "add-field");
  assert.equal(modal.schemaInput("newFieldKind").value, "text");
  assert.equal(modal.contentEl.querySelector("[data-schema-initial-choices]"), null);
  assert.equal(modal.contentEl.querySelector('[data-schema-action="add-initial-choice"]'), null);
  assert.equal(modal.schemaInput("choiceLabel0"), null);

  setKind(modal, "number");
  assert.equal(modal.contentEl.querySelector("[data-schema-initial-choices]"), null);
  assert.equal(modal.schemaBuildStageOp().kind, "number");
  assert.equal(modal.schemaBuildStageOp().choices, undefined);

  setKind(modal, "choices");
  assert.ok(modal.contentEl.querySelector("[data-schema-initial-choices]"));
  assert.ok(modal.contentEl.querySelector('[data-schema-action="add-initial-choice"]'));
  assert.ok(modal.schemaInput("choiceLabel0"));
  modal.schemaInput("newFieldLabel").value = "Quality";
  modal.schemaInput("choiceLabel0").value = "Excellent";
  const added = modal.schemaBuildStageOp();
  assert.equal(added.kind, "choices");
  assert.deepEqual(added.choices, [{ label: "Excellent" }]);

  setKind(modal, "text");
  assert.equal(modal.contentEl.querySelector("[data-schema-initial-choices]"), null);
  assert.equal(modal.schemaInput("choiceLabel0"), null);
  const textOp = modal.schemaBuildStageOp();
  assert.equal(textOp.kind, "text");
  assert.equal(textOp.choices, undefined);
  assert.equal(textOp.label, "Quality", "kind switches keep the captured label");

  setKind(modal, "choices");
  assert.equal(modal.schemaInput("choiceLabel0").value, "Excellent", "switching back restores the draft row");
  modal.close();
});

test("identity notes name the missing migration and warn that YAML renames orphan values", () => {
  const { modal } = openCard();
  modal.schemaStage("album", "stats");
  assert.match(identityNote(modal), /Record type restaurant needs a migration \(not yet supported\)/);
  assert.match(identityNote(modal), /y opens YAML/);
  assert.match(identityNote(modal), /orphans existing record values/);

  modal.schemaCancelStage();
  modal.schemaStage("field", "field:status");
  assert.match(identityNote(modal), /Stored key status and kind choices need a migration \(not yet supported\)/);
  assert.match(identityNote(modal), /orphans existing record values/);

  modal.schemaCancelStage();
  modal.schemaStage("choice", "choice:status:liked");
  assert.match(identityNote(modal), /Stored choice value liked needs a migration \(not yet supported\)/);
  assert.match(identityNote(modal), /orphans existing record values/);
  modal.close();
});
