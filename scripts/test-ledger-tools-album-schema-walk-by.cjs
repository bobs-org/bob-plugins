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

const CAPABILITY = "record_walk_groups_v1";
const album = (overrides = {}) => ({
  path: "eat.md", stem: "eat", title: "Zettel", noun: "note",
  parent: "body.md", parent_kind: "area", owner: "body", root: "body",
  breadcrumb: ["This is only a display string"], fields: [], issues: [],
  index: { state: "current" }, ...overrides,
});
const zettelFields = () => [
  { key: "status", label: "Status", kind: "choices", required: true, list: false, line: 12,
    choices: [
      { value: "seed", label: "🌱 Seed", count: 0 },
      { value: "draft", label: "✍️ Draft", count: 4 },
      { value: "ready", label: "✅ Ready", count: 0 },
    ] },
  { key: "claim", label: "Claim", kind: "text", required: true, list: false, line: 20 },
  { key: "section", label: "Section", kind: "choices", required: false, list: false, line: 24,
    choices: [
      { value: "intro", label: "🪝 Intro", count: 0 },
      { value: "sase", label: "🧱 What is SASE?", count: 1 },
    ] },
  { key: "tags", label: "Tags", kind: "choices", required: false, list: true, line: 30,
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
  const inverse = extras.inverseOps || [{ op: "walk_by.set", field: null }];
  const applies = [];
  const previews = [];
  const entry = album({
    schema_fingerprint: "sha256:walk-by",
    emoji: "🗂️", label: "Zettel", noun: "note", plural: "notes",
    records: 4, dated_notes: false, fields: zettelFields(), issues: [],
    ...entryOverrides,
  });
  const { app, plugin, state, doc } = fixture(entry, extras.report || {});
  plugin.apiAlbumUpdatePreview = async (stem, text) => {
    previews.push({ stem, body: JSON.parse(text) });
    return {
      ok: true,
      report: {
        ok: true, changed: true, consequence: "walk records by Section",
        per_op: [], warnings: [], inverse_ops: inverse,
      },
    };
  };
  plugin.apiAlbumUpdateApply = async (stem, text) => {
    applies.push({ stem, body: JSON.parse(text) });
    return {
      ok: true,
      report: {
        ok: true, changed: true, dry_run: false, after_fingerprint: "sha256:walk-by-after",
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
  }).find((item) => item.action === "toggle-walk");
}
function actionFor(model, selectedKey, extras = {}) {
  return helpers.albumSchemaCardAllActions(model, {
    fresh: true, selectedKey, state: {}, stage: null, ...extras,
  }).find((item) => item.action === "toggle-walk");
}
function fieldPills(modal, key) {
  const row = modal.contentEl.querySelector(`[data-target-key="field:${key}"]`);
  return (row?.querySelectorAll(".bob-album-schema-pill") || []).map((node) => ({
    text: node.textContent, walk: node.classList.contains("is-walk"),
  }));
}

test("albumHeaderModel exposes walkEditable from record_walk_groups_v1", () => {
  const { app, state } = fixture(album({ fields: zettelFields() }));
  const model = helpers.albumHeaderModel(state.report, "eat.md", {
    sourcePath: "eat.md", metadataCache: app.metadataCache, vault: app.vault,
  });
  assert.equal(model.walkEditable, true);
  const old = helpers.albumHeaderModel(
    report(album({ fields: zettelFields() }), { capabilities: ["record_walk_v1"] }),
    "eat.md",
    { sourcePath: "eat.md", metadataCache: app.metadataCache, vault: app.vault },
  );
  assert.equal(old.walkEditable, false);
  assert.notEqual(helpers.albumHeaderSignature(model), helpers.albumHeaderSignature(old));
});

test("w on an eligible field queues walk_by.set, previews, and applies that envelope", async () => {
  const { modal, drafts, applies, model } = openCard();
  assert.equal(model.walkBy, null);
  modal.schemaSelect("field:section");
  press(modal, "field:section", { key: "w" });
  assert.deepEqual(drafts.at(-1), [{ op: "walk_by.set", field: "section" }]);
  await modal.session.previewNow();
  assert.equal(modal.session.getState().canApply, true);
  await modal.schemaApply();
  assert.equal(applies.length, 1);
  assert.deepEqual(applies[0].body.ops, [{ op: "walk_by.set", field: "section" }]);
  modal.close();
});

test("w on the current walk field queues field null", () => {
  const { modal, drafts } = openCard({ walk_by: "section" });
  modal.schemaSelect("field:section");
  press(modal, "field:section", { key: "w" });
  assert.deepEqual(drafts.at(-1), [{ op: "walk_by.set", field: null }]);
  modal.close();
});

test("w cycles a root area between explicit, disabled, and root-default modes", () => {
  const fields = [...zettelFields(), { key: "area", label: "Area", kind: "area", list: false }];
  const reportExtras = { capabilities: [CAPABILITY, "album_area_field_v1", "root_albums_v1"] };
  const cases = [
    { label: "root default", entry: { walk_by: null, walk_by_effective: "area", walk_by_origin: "root_default" }, expected: "area" },
    { label: "authored area", entry: { walk_by: "area", walk_by_origin: "authored" }, expected: false },
    { label: "disabled root default", entry: { walk_by: false, walk_by_origin: "disabled" }, expected: null },
  ];
  for (const item of cases) {
    const { modal, drafts, model } = openCard({ root_album: true, fields, ...item.entry }, { report: reportExtras });
    assert.equal(model.rootAlbum, true, `${item.label} root fixture is capability-gated`);
    modal.schemaSelect("field:area");
    press(modal, "field:area", { key: "w" });
    assert.deepEqual(drafts.at(-1), [{ op: "walk_by.set", field: item.expected }], item.label);
    modal.close();
  }
});

const rootFields = [...zettelFields(), { key: "root", label: "Root", kind: "root", list: false, required: true, choices: [] }];
const rootReport = (...more) => ({ capabilities: [CAPABILITY, "root_albums_v1", ...more], roots: [] });

test("w cycles a root field like an area, and its pill names the mode", () => {
  const cases = [
    [{ walk_by: null, walk_by_effective: "root", walk_by_origin: "root_default" }, "root", /root default/i],
    [{ walk_by: "root", walk_by_effective: "root", walk_by_origin: "authored" }, false, /Root/],
    [{ walk_by: false, walk_by_effective: null, walk_by_origin: "disabled" }, null, /Flat \(disabled\)/],
  ];
  for (const [entry, expected, text] of cases) {
    const { modal, drafts, model } = openCard({ root_album: true, fields: rootFields, ...entry }, { report: rootReport("album_root_field_v1") });
    const row = helpers.albumHeaderPresentField(model.fields.find((field) => field.key === "root"), model);
    assert.equal(row.kindText, "root");
    assert.equal(row.rootLocked, true);
    assert.match(row.walkModeText, text);
    modal.schemaSelect("field:root");
    press(modal, "field:root", { key: "w" });
    assert.deepEqual(drafts.at(-1), [{ op: "walk_by.set", field: expected }]);
    modal.close();
  }
});

test("without album_root_field_v1, or off the vault root, a root field has no lock and no walk toggle", () => {
  for (const [entry, capabilities] of [[{ root_album: true }, rootReport()], [{ root_album: false }, rootReport("album_root_field_v1")]]) {
    const { modal, drafts, model } = openCard({ fields: rootFields, ...entry }, { report: capabilities });
    const row = helpers.albumHeaderPresentField(model.fields.find((field) => field.key === "root"), model);
    assert.equal(row.rootLocked, false);
    assert.equal(row.walkModeText, helpers.albumHeaderPresentField(model.fields.find((field) => field.key === "claim"), model).walkModeText);
    modal.schemaSelect("field:root");
    press(modal, "field:root", { key: "w" });
    assert.equal(drafts.length, 0);
    assert.match(announceText(modal), /Record walks group only by a single-value choices field/);
    modal.close();
  }
});

test("w on a text field or list choices field teaches and does not draft or spawn", () => {
  const { modal, drafts, previews } = openCard();
  const before = previews.length;
  modal.schemaSelect("field:claim");
  press(modal, "field:claim", { key: "w" });
  assert.equal(drafts.length, 0);
  assert.equal(previews.length, before);
  assert.match(announceText(modal), /Record walks group only by a single-value choices field/);
  modal.schemaSelect("field:tags");
  press(modal, "field:tags", { key: "w" });
  assert.equal(drafts.length, 0);
  assert.equal(previews.length, before);
  assert.match(announceText(modal), /Record walks group only by a single-value choices field/);
  modal.close();
});

test("w is inert in an input, with a stage, with a modifier, while stale or busy, and without the capability", () => {
  const { modal, drafts, state } = openCard();
  modal.schemaSelect("field:section");
  assert.equal(modal.schemaStage("field", "field:section"), true);
  const input = modal.schemaInput("fieldLabel");
  assert.ok(input);
  input.dispatchEvent({
    type: "keydown", key: "w", defaultPrevented: false,
    preventDefault() { this.defaultPrevented = true; },
  });
  assert.equal(drafts.length, 0, "input typing does not toggle walk");
  press(modal, "field:section", { key: "w" });
  assert.equal(drafts.length, 0, "w is inert while a stage is open");
  modal.schemaCancelStage();

  press(modal, "field:section", { key: "w", ctrlKey: true });
  press(modal, "field:section", { key: "w", altKey: true });
  press(modal, "field:section", { key: "w", metaKey: true });
  press(modal, "field:section", { key: "w", shiftKey: true });
  assert.equal(drafts.length, 0, "modifiers leave w inert");

  state.stale = true;
  press(modal, "field:section", { key: "w" });
  assert.equal(drafts.length, 0, "stale report leaves w inert");
  state.stale = false;

  const kept = modal.sessionState;
  modal.sessionState = { ...kept, status: "applying" };
  press(modal, "field:section", { key: "w" });
  assert.equal(drafts.length, 0, "busy apply leaves w inert");
  modal.sessionState = kept;
  modal.close();

  const unsupported = openCard({}, { report: { capabilities: ["record_walk_v1"] } });
  assert.equal(unsupported.model.walkEditable, false);
  unsupported.modal.schemaSelect("field:section");
  press(unsupported.modal, "field:section", { key: "w" });
  assert.equal(unsupported.drafts.length, 0);
  assert.equal(hintFor(unsupported.model, "field:section"), undefined);
  assert.equal(actionFor(unsupported.model, "field:section"), undefined);
  unsupported.modal.close();
});

test("in Move-to hint mode w still drops at its gap badge", () => {
  const fields = Array.from({ length: 11 }, (_, i) => ({
    key: `f${i + 1}`, label: `F${i + 1}`, kind: "choices", list: false,
    choices: [{ value: "a", label: "A" }],
  }));
  const { modal, drafts } = openCard({ fields });
  modal.schemaSelect("field:f1");
  assert.equal(modal.schemaArrangeEnterHintMode(), true);
  assert.ok(modal.schemaHintMode.labels.includes("w"), "w is a gap badge with 11 fields");
  press(modal, "field:f1", { key: "w" });
  assert.equal(modal.schemaHintMode, null, "a matching badge leaves hint mode");
  assert.equal(modal.schemaArrangeDirty(), true, "w placed the field at its gap");
  const walkDrafts = drafts.filter((ops) => (ops || []).some((op) => op && op.op === "walk_by.set"));
  assert.equal(walkDrafts.length, 0, "hint-mode w never queues walk_by.set");
  modal.close();
});

test("walks records pill and cabinet note paint only on the walk field", () => {
  const { modal, plugin, doc, model } = openCard({ walk_by: "section", index_by: "status" });
  const sectionPills = fieldPills(modal, "section");
  const statusPills = fieldPills(modal, "status");
  assert.ok(sectionPills.some((pill) => pill.walk && pill.text === "walks records"));
  assert.equal(statusPills.some((pill) => pill.walk), false);
  const presented = model.fields.map((field) => helpers.albumHeaderPresentField(field, model));
  assert.equal(presented.find((field) => field.key === "section").walksRecords, true);
  assert.equal(presented.find((field) => field.key === "status").walksRecords, false);
  assert.equal(presented.find((field) => field.key === "claim").walksRecords, false);

  plugin.albumHeaderSetExpanded("eat.md", true);
  const root = doc.createElement("div");
  root.setAttribute("class", "markdown-preview-view");
  plugin.paintAlbumHeaderReading(root, "eat.md");
  const notes = (root.querySelectorAll(".bob-album-schema-group") || []).map((node) => node.textContent);
  assert.ok(notes.includes("walks records"), "the Schema cabinet notes walks records");
  const sectionRow = root.querySelector('[data-field-key="section"]');
  assert.ok(sectionRow, "cabinet paints the section field");
  assert.match(sectionRow.textContent, /walks records/);
  const statusRow = root.querySelector('[data-field-key="status"]');
  assert.doesNotMatch(statusRow.textContent, /walks records/);
  modal.close();
});

test("hint strip and All actions show walk-by only on eligible rows", () => {
  const { model } = openCard();
  const by = hintFor(model, "field:section");
  assert.deepEqual(by, { keys: "w", label: "walk by", action: "toggle-walk", enabled: true });
  assert.equal(actionFor(model, "field:section").text, "Walk records by this field");
  assert.equal(hintFor(model, "field:claim"), undefined);
  assert.equal(actionFor(model, "field:claim"), undefined);
  assert.equal(hintFor(model, "field:tags"), undefined);
  assert.equal(actionFor(model, "stats"), undefined);

  const walking = openCard({ walk_by: "section" }).model;
  assert.equal(hintFor(walking, "field:section").label, "stop walk");
  assert.equal(actionFor(walking, "field:section").text, "Stop walking records by this field");
  assert.equal(hintFor(walking, "field:status").label, "walk by");
});

test("Undo after a successful apply previews the fake report inverse_ops unchanged", async () => {
  const inverse = [{
    op: "walk_by.set", field: null,
    restore: { spans: [{ key_path: "walk_by", expected: null, prior: "walk_by: section" }] },
  }];
  const { modal } = openCard({}, { inverseOps: inverse });
  modal.schemaSelect("field:section");
  press(modal, "field:section", { key: "w" });
  await modal.session.previewNow();
  const applied = await modal.schemaApply();
  assert.equal(applied?.ok, true);
  assert.equal(modal.session.getState().undoAvailable, true);
  modal.schemaAction("undo");
  assert.deepEqual(modal.session.getState().draftOps, inverse);
  modal.close();
});
