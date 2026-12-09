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

const CAPABILITY = "album_track_numbers_v1";
const album = (overrides = {}) => ({
  path: "eat.md", stem: "eat", title: "Zettel", noun: "note",
  parent: "body.md", parent_kind: "area", owner: "body", root: "body",
  breadcrumb: ["This is only a display string"], fields: [], issues: [],
  index: { state: "current" }, ...overrides,
});
const numberedFields = () => [
  { key: "status", label: "Status", kind: "choices", required: true, list: false, line: 12, numbered: true,
    choices: [
      { value: "seed", label: "🌱 Seed", count: 0 },
      { value: "draft", label: "✍️ Draft", count: 4 },
    ] },
  { key: "section", label: "Section", kind: "choices", required: false, list: false, line: 24,
    choices: [
      { value: "intro", label: "🪝 Intro", count: 0 },
      { value: "sase", label: "🧱 What is SASE?", count: 1 },
    ] },
  { key: "flag", label: "Flag", kind: "choices", required: false, list: false, line: 28, numbered: false,
    choices: [{ value: "hot", label: "🔥 Hot", count: 0 }] },
  { key: "claim", label: "Claim", kind: "text", required: true, list: false, line: 32, choices: [] },
  { key: "tags", label: "Tags", kind: "choices", required: false, list: true, line: 36,
    choices: [{ value: "sase", label: "SASE", count: 1 }] },
];
function report(entry = album(), extras = {}) {
  return helpers.albumIndexReport({
    schema_version: 1, ok: true, albums: [entry], catalogs: [], counts: {},
    capabilities: [CAPABILITY],
    ...extras,
  });
}
function fixture(entry = album(), extras = {}) {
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
  const state = { report: report(entry, extras), stale: false, refreshing: false, generation: 1, reportGeneration: 1 };
  plugin.albumReportState = () => state;
  plugin.albumHeaderActive = true;
  plugin.albumVaultGeneration = 1;
  return { app, doc, plugin, state };
}
function spySession(modal) {
  const drafts = [];
  const orig = modal.session.setDraft.bind(modal.session);
  modal.session.setDraft = (ops) => {
    drafts.push(JSON.parse(JSON.stringify(ops)));
    return orig(ops);
  };
  return drafts;
}
function openCard(entryOverrides = {}, extras = {}) {
  const inverse = extras.inverseOps || [{ op: "field.set", field: "section", unset: ["numbered"] }];
  const applies = [];
  const previews = [];
  const entry = album({
    schema_fingerprint: "sha256:numbered",
    emoji: "🗂️", label: "Zettel", noun: "note", plural: "notes",
    records: 4, dated_notes: false, fields: numberedFields(), issues: [],
    ...entryOverrides,
  });
  const { app, plugin, state, doc } = fixture(entry, extras.report || {});
  plugin.apiAlbumUpdatePreview = async (stem, text) => {
    previews.push({ stem, body: JSON.parse(text) });
    return {
      ok: true,
      report: {
        ok: true, changed: true, consequence: "number track sections",
        per_op: [], warnings: [], inverse_ops: inverse,
      },
    };
  };
  plugin.apiAlbumUpdateApply = async (stem, text) => {
    applies.push({ stem, body: JSON.parse(text) });
    return {
      ok: true,
      report: {
        ok: true, changed: true, dry_run: false, after_fingerprint: "sha256:numbered-after",
        inverse_ops: inverse, sync: { post: "ok" }, warnings: [],
      },
    };
  };
  plugin.apiAlbumSubscribe = () => () => {};
  const model = helpers.albumHeaderModel(state.report, "eat.md", {
    sourcePath: "eat.md", metadataCache: app.metadataCache, vault: app.vault,
  });
  const modal = plugin.openAlbumSchemaCard(model, "eat.md").modal;
  const drafts = spySession(modal);
  return { app, plugin, state, model, modal, drafts, applies, previews, inverse, doc };
}
function press(modal, targetKey, event) {
  const node = targetKey
    ? modal.contentEl.querySelector(`[data-target-key="${targetKey}"]`)
    : modal.contentEl;
  assert.ok(node, `target ${targetKey || "content"} exists`);
  const payload = { type: "keydown", defaultPrevented: false, target: node, ...event };
  const inner = payload.preventDefault;
  payload.preventDefault = function preventDefault() {
    payload.defaultPrevented = true;
    if (typeof inner === "function") inner.call(payload);
  };
  node.dispatchEvent(payload);
  return payload;
}
function announceText(modal) {
  return modal.contentEl.querySelector("[data-arrange-announcer]")?.textContent || "";
}
function hintFor(model, selectedKey, extras = {}) {
  return helpers.albumSchemaCardHintItems(model, {
    editable: true, fresh: true, selectedKey, state: {}, stage: null, ...extras,
  }).find((item) => item.action === "toggle-numbered");
}
function actionFor(model, selectedKey, extras = {}) {
  return helpers.albumSchemaCardAllActions(model, {
    fresh: true, selectedKey, state: {}, stage: null, ...extras,
  }).find((item) => item.action === "toggle-numbered");
}

test("albumHeaderModel exposes trackNumbersCapable and authored numbered presence", () => {
  const { app, state } = fixture(album({ fields: numberedFields() }));
  const model = helpers.albumHeaderModel(state.report, "eat.md", {
    sourcePath: "eat.md", metadataCache: app.metadataCache, vault: app.vault,
  });
  assert.equal(model.trackNumbersCapable, true);
  const byKey = new Map(model.fields.map((field) => [field.key, field]));
  assert.equal(byKey.get("status").numbered, true);
  assert.equal(byKey.get("status").numberedAuthored, true);
  assert.equal(byKey.get("section").numbered, false);
  assert.equal(byKey.get("section").numberedAuthored, null);
  assert.equal(byKey.get("flag").numbered, false);
  assert.equal(byKey.get("flag").numberedAuthored, false);
  const old = helpers.albumHeaderModel(
    report(album({ fields: numberedFields() }), { capabilities: ["record_walk_v1"] }),
    "eat.md",
    { sourcePath: "eat.md", metadataCache: app.metadataCache, vault: app.vault },
  );
  assert.equal(old.trackNumbersCapable, false);
  assert.notEqual(helpers.albumHeaderSignature(model), helpers.albumHeaderSignature(old));
});

test("n on an absent or explicit-false field queues field.set numbered true", async () => {
  const { modal, drafts, applies, model } = openCard();
  assert.equal(model.trackNumbersCapable, true);
  modal.schemaSelect("field:section");
  press(modal, "field:section", { key: "n" });
  assert.deepEqual(drafts.at(-1), [{ op: "field.set", field: "section", set: { numbered: true } }]);
  await modal.session.previewNow();
  assert.equal(modal.session.getState().canApply, true);
  await modal.schemaApply();
  assert.equal(applies.length, 1);
  assert.deepEqual(applies[0].body.ops, [{ op: "field.set", field: "section", set: { numbered: true } }]);
  modal.close();

  const off = openCard();
  off.modal.schemaSelect("field:flag");
  press(off.modal, "field:flag", { key: "n" });
  assert.deepEqual(off.drafts.at(-1), [{ op: "field.set", field: "flag", set: { numbered: true } }]);
  off.modal.close();
});

test("n on a numbered field queues the minimal unset with no set key", () => {
  const { modal, drafts } = openCard();
  modal.schemaSelect("field:status");
  press(modal, "field:status", { key: "n" });
  assert.deepEqual(drafts.at(-1), [{ op: "field.set", field: "status", unset: ["numbered"] }]);
  modal.close();
});

test("n on a selected choice row resolves to its owning field", () => {
  const { modal, drafts } = openCard();
  modal.schemaSelect("choice:section:intro");
  press(modal, "choice:section:intro", { key: "n" });
  assert.deepEqual(drafts.at(-1), [{ op: "field.set", field: "section", set: { numbered: true } }]);
  modal.close();

  const numbered = openCard();
  numbered.modal.schemaSelect("choice:status:seed");
  press(numbered.modal, "choice:status:seed", { key: "n" });
  assert.deepEqual(numbered.drafts.at(-1), [{ op: "field.set", field: "status", unset: ["numbered"] }]);
  numbered.modal.close();
});

test("n on a non-Choices field or stats refuses with a teaching hint", () => {
  const { modal, drafts, previews } = openCard();
  const before = previews.length;
  modal.schemaSelect("field:claim");
  press(modal, "field:claim", { key: "n" });
  assert.equal(drafts.length, 0);
  assert.equal(previews.length, before);
  assert.match(announceText(modal), /Numbering applies to a Choices field/);
  modal.schemaSelect("stats");
  press(modal, "stats", { key: "n" });
  assert.equal(drafts.length, 0);
  assert.match(announceText(modal), /Numbering applies to a Choices field/);
  modal.close();
});

test("n on a list choices field still numbers it", () => {
  const { modal, drafts } = openCard();
  modal.schemaSelect("field:tags");
  press(modal, "field:tags", { key: "n" });
  assert.deepEqual(drafts.at(-1), [{ op: "field.set", field: "tags", set: { numbered: true } }]);
  modal.close();
});

test("n is inert in an input, with a stage, with a modifier, while stale or busy, and without the capability", () => {
  const { modal, drafts, state } = openCard();
  modal.schemaSelect("field:section");
  assert.equal(modal.schemaStage("field", "field:section"), true);
  const input = modal.schemaInput("fieldLabel");
  assert.ok(input);
  input.dispatchEvent({
    type: "keydown", key: "n", defaultPrevented: false,
    preventDefault() { this.defaultPrevented = true; },
  });
  assert.equal(drafts.length, 0, "input typing does not toggle numbering");
  press(modal, "field:section", { key: "n" });
  assert.equal(drafts.length, 0, "n is inert while a stage is open");
  modal.schemaCancelStage();

  press(modal, "field:section", { key: "n", ctrlKey: true });
  press(modal, "field:section", { key: "n", altKey: true });
  press(modal, "field:section", { key: "n", metaKey: true });
  press(modal, "field:section", { key: "n", shiftKey: true });
  assert.equal(drafts.length, 0, "modifiers leave n inert");

  state.stale = true;
  press(modal, "field:section", { key: "n" });
  assert.equal(drafts.length, 0, "stale report leaves n inert");
  state.stale = false;

  const kept = modal.sessionState;
  modal.sessionState = { ...kept, status: "applying" };
  press(modal, "field:section", { key: "n" });
  assert.equal(drafts.length, 0, "busy apply leaves n inert");
  modal.sessionState = kept;
  modal.close();

  const unsupported = openCard({}, { report: { capabilities: ["record_walk_v1"] } });
  assert.equal(unsupported.model.trackNumbersCapable, false);
  unsupported.modal.schemaSelect("field:section");
  press(unsupported.modal, "field:section", { key: "n" });
  assert.equal(unsupported.drafts.length, 0);
  assert.equal(hintFor(unsupported.model, "field:section"), undefined);
  assert.equal(actionFor(unsupported.model, "field:section"), undefined);
  unsupported.modal.close();
});

test("n is inert while an arrangement is pending, and the action flashes instead", () => {
  const { modal, drafts } = openCard();
  modal.schemaSelect("field:section");
  const dirty = modal.schemaArrangeDirty;
  let flashed = 0;
  modal.schemaArrangeDirty = () => true;
  modal.schemaArrangeFlashPending = () => { flashed += 1; };
  try {
    press(modal, "field:section", { key: "n" });
    assert.equal(drafts.length, 0, "arrangement pending leaves n inert");
    modal.schemaAction("toggle-numbered");
    assert.equal(drafts.length, 0, "the action also refuses while pending");
    assert.equal(flashed, 1, "the action flashes the pending arrangement");
  } finally {
    modal.schemaArrangeDirty = dirty;
  }
  modal.close();
});

test("in Move-to hint mode n still drops at its gap badge", () => {
  const fields = Array.from({ length: 26 }, (_, i) => ({
    key: `f${i + 1}`, label: `F${i + 1}`, kind: "choices", list: false,
    choices: [{ value: "a", label: "A" }],
  }));
  const { modal, drafts } = openCard({ fields });
  modal.schemaSelect("field:f1");
  assert.equal(modal.schemaArrangeEnterHintMode(), true);
  assert.ok(modal.schemaHintMode.labels.includes("n"), "n is a gap badge with 26 fields");
  press(modal, "field:f1", { key: "n" });
  assert.equal(modal.schemaHintMode, null, "a matching badge leaves hint mode");
  assert.equal(modal.schemaArrangeDirty(), true, "n placed the field at its gap");
  const numberedDrafts = drafts.filter((ops) => (ops || []).some((op) => op && op.op === "field.set"
    && Object.prototype.hasOwnProperty.call(op.set || {}, "numbered")));
  assert.equal(numberedDrafts.length, 0, "hint-mode n never queues numbered");
  modal.close();
});

test("field-stage checkbox appears only for capable Choices fields and diffs numbered", () => {
  const { modal } = openCard();
  modal.schemaStage("field", "field:section");
  const box = modal.schemaInput("fieldNumbered");
  assert.ok(box, "Choices fields show the checkbox when capable");
  assert.equal(box.checked, false);
  assert.match(modal.contentEl.textContent, /Section numbers follow title order/);

  assert.equal(modal.schemaBuildStageOp(), null, "untouched checkbox is a no-op");
  box.checked = true;
  assert.deepEqual(modal.schemaBuildStageOp(), {
    op: "field.set", field: "section", set: { numbered: true }, unset: [],
  });
  box.checked = false;
  assert.equal(modal.schemaBuildStageOp(), null, "unchecking back to absent is a no-op");
  modal.schemaCancelStage();

  modal.schemaStage("field", "field:status");
  assert.equal(modal.schemaInput("fieldNumbered").checked, true);
  assert.equal(modal.schemaBuildStageOp(), null, "untouched authored true is a no-op");
  modal.schemaInput("fieldNumbered").checked = false;
  assert.deepEqual(modal.schemaBuildStageOp(), {
    op: "field.set", field: "status", set: {}, unset: ["numbered"],
  });
  modal.schemaCancelStage();

  modal.schemaStage("field", "field:flag");
  assert.equal(modal.schemaInput("fieldNumbered").checked, false);
  assert.equal(modal.schemaBuildStageOp(), null, "untouched authored false stays silent and keeps its YAML");
  modal.schemaCancelStage();

  modal.schemaStage("field", "field:claim");
  assert.equal(modal.schemaInput("fieldNumbered"), null, "text fields show no checkbox");
  assert.doesNotMatch(modal.contentEl.textContent, /Section numbers follow title order/);
  modal.schemaCancelStage();
  modal.close();
});

test("a stale numbered draft on a text field emits no numbered op", () => {
  const { modal } = openCard();
  modal.schemaStage("field", "field:claim");
  assert.equal(modal.schemaInput("fieldNumbered"), null);
  modal.stageDraft.values.fieldNumbered = true;
  modal.schemaInput("fieldLabel").value = "Thesis";
  const op = modal.schemaBuildStageOp();
  assert.deepEqual(op, {
    op: "field.set", field: "claim", set: { label: "Thesis" }, unset: [],
  });
  assert.equal(Object.prototype.hasOwnProperty.call(op.set, "numbered"), false);
  modal.close();
});

test("capability-absent hosts show no checkbox even on Choices fields", () => {
  const { modal } = openCard({}, { report: { capabilities: ["record_walk_v1"] } });
  modal.schemaStage("field", "field:section");
  assert.equal(modal.schemaInput("fieldNumbered"), null);
  assert.equal(modal.schemaBuildStageOp(), null);
  modal.stageDraft.values.fieldNumbered = true;
  assert.equal(modal.schemaBuildStageOp(), null, "a stale draft is ignored without the capability");
  modal.close();
});

test("the guarded preview names the rewritten track pages for a numbered toggle", async () => {
  const rewrites = ["a.md", "b.md", "c.md"];
  assert.equal(
    helpers.albumChoiceTracksPreviewText(
      { tracks: [{ field: "section", choices: [], moves: [], rewrites }] },
      { fields: [{ key: "section", label: "Section" }] },
    ),
    "3 pages rewritten",
  );
  const { modal, plugin } = openCard();
  plugin.apiAlbumUpdatePreview = async () => ({
    ok: true,
    report: {
      ok: true, changed: true, consequence: 'set field "section" (numbered: true)',
      per_op: [], warnings: [],
      tracks: [{ field: "section", choices: [], moves: [], rewrites }],
      inverse_ops: [{ op: "field.set", field: "section", unset: ["numbered"] }],
    },
  });
  modal.schemaSelect("field:section");
  press(modal, "field:section", { key: "n" });
  await modal.session.previewNow();
  assert.match(modal.contentEl.textContent, /3 pages rewritten/);
  modal.close();
});

test("hint strip and All actions show numbering on eligible fields and resolving choices", () => {
  const { model } = openCard();
  assert.deepEqual(hintFor(model, "field:section"), { keys: "n", label: "number", action: "toggle-numbered", enabled: true });
  assert.equal(actionFor(model, "field:section").text, "Number track sections");
  assert.deepEqual(hintFor(model, "choice:section:intro"), { keys: "n", label: "number", action: "toggle-numbered", enabled: true });
  assert.equal(actionFor(model, "choice:section:intro").text, "Number track sections");

  const numbered = openCard().model;
  assert.equal(hintFor(numbered, "field:status").label, "unnumber");
  assert.equal(actionFor(numbered, "field:status").text, "Stop numbering track sections");
  assert.equal(actionFor(numbered, "field:section").text, "Number track sections");
  assert.equal(hintFor(numbered, "field:claim"), undefined);
  assert.equal(actionFor(numbered, "field:claim"), undefined);
  assert.equal(hintFor(numbered, "stats"), undefined);
});
