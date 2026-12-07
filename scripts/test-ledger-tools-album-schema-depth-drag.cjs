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

// FakeNode with painted-outline rects: left follows the nearest
// data-outline-depth ancestor (one 22 px step per level) and top follows
// creation order, so the real rect-collection and gap math run unmodified.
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
    this._seq = doc && Number.isInteger(doc.seq) ? doc.seq++ : 0;
    const self = this;
    this.style = {
      setProperty(name, value) { this[name] = value; },
    };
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
  insertBefore(node, before) {
    if (!node) return null;
    node.parentNode?.removeChild?.(node);
    node.parentNode = this;
    if (!before) { this.children.push(node); return node; }
    const i = this.children.indexOf(before);
    if (i < 0) this.children.push(node);
    else this.children.splice(i, 0, node);
    return node;
  }
  empty() { while (this.firstChild) this.removeChild(this.firstChild); }
  addEventListener(type, fn) { const rows = this.listeners.get(type) || []; rows.push(fn); this.listeners.set(type, rows); }
  contains(node) { return node === this || this.children.some((child) => child.contains(node)); }
  focus() { if (!this.disabled) this.ownerDocument.activeElement = this; }
  setSelectionRange(start, end, direction = "none") { this.selectionStart = start; this.selectionEnd = end; this.selectionDirection = direction; }
  getBoundingClientRect() {
    let depth = 0;
    let cursor = this.parentNode;
    while (cursor) {
      const raw = cursor.getAttribute?.("data-outline-depth");
      if (raw != null) { depth = Number(raw) || 0; break; }
      cursor = cursor.parentNode;
    }
    return { left: depth * 22, right: depth * 22 + 10, top: this._seq * 24, bottom: this._seq * 24 + 20, width: 10, height: 20 };
  }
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
    seq: 0,
    activeElement: null,
    createElement(tag) { return new FakeNode(tag, this); },
    createTextNode(text) { return new FakeNode("", this, String(text)); },
  };
}

const nestedField = (overrides = {}) => ({
  key: "section",
  label: "Section",
  kind: "choices",
  list: false,
  choices: [
    { value: "intro", label: "Intro", count: 0 },
    { value: "what", label: "What is SASE?", count: 2 },
    { value: "macros", label: "Tools + Compute", parent: "what", count: 1 },
    { value: "cli", label: "CLI", parent: "what", count: 0 },
    { value: "tui", label: "TUI", parent: "macros", count: 0 },
  ],
  ...overrides,
});

const album = (overrides = {}) => ({
  path: "eat.md", stem: "eat", title: "Restaurants", noun: "restaurant",
  parent: "body.md", parent_kind: "area", owner: "body", root: "body",
  breadcrumb: ["This is only a display string"], fields: [], issues: [],
  index: { state: "current" }, ...overrides,
});
function report(entry = album(), capabilities = ["album_subtracks_v1"]) {
  return helpers.albumIndexReport({ schema_version: 1, ok: true, albums: [entry], catalogs: [], counts: {}, capabilities });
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
  return { app, doc, plugin, state };
}
function openCard(entryOverrides = {}) {
  const entry = album({
    schema_fingerprint: "sha256:depth",
    emoji: "🍽️", label: "Restaurant", noun: "restaurant", plural: "restaurants",
    records: 4, dated_notes: true, index_by: "status",
    fields: [nestedField()],
    ...entryOverrides,
  });
  const { app, plugin, state } = fixture(entry);
  plugin.apiAlbumUpdatePreview = async () => ({
    ok: true, report: { ok: true, changed: false, consequence: "ok", per_op: [], group_before: "x", group_after: "x", warnings: [] },
  });
  plugin.apiAlbumApply = async () => ({ ok: true, report: { ok: true, changed: false } });
  plugin.apiAlbumUpdateApply = async () => ({ ok: true, report: { ok: true, changed: false } });
  plugin.apiAlbumSubscribe = () => () => {};
  const model = helpers.albumHeaderModel(state.report, "eat.md", {
    sourcePath: "eat.md", metadataCache: app.metadataCache, vault: app.vault,
  });
  const modal = plugin.openAlbumSchemaCard(model, "eat.md").modal;
  return { app, plugin, state, model, modal };
}
function outlineKeys(modal) {
  return modal.contentEl.querySelectorAll("[data-choice-value]").map((node) => node.getAttribute("data-choice-value"));
}
// Row centers from the same rect source the modal's gap math reads, so the
// pointer coordinates stay valid no matter when nodes were created.
function rowCenters(modal) {
  const rects = helpers.schemaDragCollectFieldRects(modal.contentEl, modal.schemaArrangement, "section");
  const out = {};
  for (const [id, rect] of rects) out[id] = (rect.top + rect.bottom) / 2;
  return out;
}
function gapY(modal, rows, gap) {
  const centers = rowCenters(modal);
  if (gap <= 0) return centers[rows[0]] - 24;
  if (gap >= rows.length) return centers[rows[rows.length - 1]] + 24;
  return (centers[rows[gap - 1]] + centers[rows[gap]]) / 2;
}

test("depth ranges run from the row below up to one past the row above", () => {
  assert.deepEqual(
    helpers.schemaDepthDragRange({ aboveDepth: 0, belowDepth: 1, subtreeHeight: 0 }),
    { min: 1, max: 1, ok: true },
    "a gap between a parent and its first child holds only the child depth",
  );
  assert.deepEqual(
    helpers.schemaDepthDragRange({ aboveDepth: 1, belowDepth: 0, subtreeHeight: 0 }),
    { min: 0, max: 2, ok: true },
    "a gap after a nested row back out to a root row spans sibling to grandchild",
  );
  assert.deepEqual(
    helpers.schemaDepthDragRange({ aboveDepth: null, belowDepth: 0, subtreeHeight: 0 }),
    { min: 0, max: 0, ok: true },
    "the top gap holds only the top depth",
  );
  assert.deepEqual(
    helpers.schemaDepthDragRange({ aboveDepth: 2, belowDepth: null, subtreeHeight: 1 }),
    { min: 0, max: 3, ok: true },
    "the end gap reaches one past the last row",
  );
});

test("the cap bounds the range and starves deep gaps", () => {
  const capped = helpers.schemaDepthDragRange({ aboveDepth: 5, belowDepth: 5, subtreeHeight: 11 });
  assert.deepEqual(capped, { min: 5, max: 5, ok: true }, "a tall subtree nests only where it fits");
  const starved = helpers.schemaDepthDragRange({ aboveDepth: 5, belowDepth: 5, subtreeHeight: 12 });
  assert.equal(starved.ok, false, "no depth fits when even the row below breaks the cap");
  assert.ok(starved.max < starved.min);
});

test("sideways steps truncate toward zero and need a measurable indent", () => {
  assert.equal(helpers.schemaDepthDragSteps(0, 22), 0);
  assert.equal(helpers.schemaDepthDragSteps(21.9, 22), 0, "under one step stays a sibling drag");
  assert.equal(helpers.schemaDepthDragSteps(22, 22), 1);
  assert.equal(helpers.schemaDepthDragSteps(50, 22), 2);
  assert.equal(helpers.schemaDepthDragSteps(-23, 22), -1, "a left step lifts one level");
  assert.equal(helpers.schemaDepthDragSteps(10, null), null, "no indent measurement means no depth drag");
  assert.equal(helpers.schemaDepthDragSteps(10, 0), null);
});

test("filtered rows exclude the dragged subtree so parents never land inside it", () => {
  const tree = helpers.choiceTree.fromChoices([
    { value: "a" }, { value: "b", parent: "a" }, { value: "c", parent: "b" }, { value: "d" },
  ]);
  assert.deepEqual(
    helpers.schemaDepthDragRows(tree, "a").map((row) => row.key),
    ["d"],
    "dragging a parent hides its whole subtree",
  );
  assert.deepEqual(
    helpers.schemaDepthDragRows(tree, "d").map((row) => [row.key, row.depth]),
    [["a", 0], ["b", 1], ["c", 2]],
  );
});

test("a sideways plan nests under the previous sibling and lands last", () => {
  const tree = helpers.choiceTree.fromChoices([
    { value: "intro" }, { value: "what" },
    { value: "macros", parent: "what" }, { value: "cli", parent: "what" },
    { value: "tui", parent: "macros" },
  ]);
  const rows = helpers.schemaDepthDragRows(tree, "cli");
  assert.deepEqual(rows.map((row) => row.key), ["intro", "what", "macros", "tui"]);
  const parentOf = { ...tree.parentOf };
  const plan = helpers.schemaDepthDragPlan({
    rows, parentOf, draggedKey: "cli", currentDepth: 1,
    gap: 4, dx: 22, indentPx: 22,
  });
  assert.equal(plan.ok, true);
  assert.equal(plan.depth, 2);
  assert.equal(plan.parent, "macros", "the nearest row above at depth 1 parents the drop");
  assert.equal(plan.index, 1, "cli lands after tui as macros' last child");
});

test("a left step lifts to the parent's next slot, or to the top", () => {
  const tree = helpers.choiceTree.fromChoices([
    { value: "intro" }, { value: "what" },
    { value: "macros", parent: "what" }, { value: "cli", parent: "what" },
    { value: "tui", parent: "macros" },
  ]);
  const parentOf = { ...tree.parentOf };
  const rows = helpers.schemaDepthDragRows(tree, "tui");
  const lift = helpers.schemaDepthDragPlan({
    rows, parentOf, draggedKey: "tui", currentDepth: 2,
    gap: 3, dx: -22, indentPx: 22,
  });
  assert.equal(lift.ok, true);
  assert.deepEqual([lift.depth, lift.parent, lift.index], [1, "what", 1],
    "tui lifts between macros and cli as what's middle child");
  const topRows = helpers.schemaDepthDragRows(tree, "what");
  const top = helpers.schemaDepthDragPlan({
    rows: topRows, parentOf, draggedKey: "what", currentDepth: 0,
    gap: 1, dx: -22, indentPx: 22,
  });
  assert.equal(top.ok, false, "lifting a top-level row has no shallower slot at that gap");
  assert.equal(top.reason, "gap-fit");
});

test("overshoots and cap breaks refuse with teaching reasons", () => {
  const tree = helpers.choiceTree.fromChoices([
    { value: "intro" }, { value: "what" },
    { value: "macros", parent: "what" }, { value: "cli", parent: "what" },
  ]);
  const parentOf = { ...tree.parentOf };
  const rows = helpers.schemaDepthDragRows(tree, "cli");
  const over = helpers.schemaDepthDragPlan({
    rows, parentOf, draggedKey: "cli", currentDepth: 1,
    gap: 3, dx: 200, indentPx: 22,
  });
  assert.equal(over.ok, false);
  assert.equal(over.reason, "gap-fit");
  assert.deepEqual([over.min, over.max], [0, 2]);
  const capped = helpers.schemaDepthDragPlan({
    rows: [{ key: "y", depth: 15 }], parentOf: { y: null }, draggedKey: "x",
    currentDepth: 0, subtreeHeight: 1, gap: 1, dx: 400, indentPx: 22,
  });
  assert.equal(capped.ok, false);
  assert.equal(capped.reason, "depth-cap", "a candidate past the cap names the cap, not the gap");
  assert.match(helpers.schemaDepthDragRefusalCopy(capped), /Already 16 levels deep/);
  assert.match(helpers.schemaDepthDragRefusalCopy(over), /Depth 10 does not fit here \(depths 0–2\)/);
});

test("the indent step is the median parent-child offset, or null", () => {
  const rects = new Map([
    ["p", { left: 0 }], ["a", { left: 22 }], ["b", { left: 22 }], ["g", { left: 44 }],
  ]);
  assert.equal(helpers.schemaDepthDragIndentPx(rects, { a: "p", b: "p", g: "a" }, null), 22);
  assert.equal(
    helpers.schemaDepthDragIndentPx(new Map([["p", { left: 0 }], ["a", { left: 0 }]]), { a: "p" }, null),
    null,
    "flat-painted rows measure no step",
  );
  assert.equal(helpers.schemaDepthDragIndentPx(new Map(), {}, null), null);
});

test("depth sessions keep sibling drags legal-only and name depth drops", () => {
  const tree = helpers.choiceTree.fromChoices([
    { value: "intro" }, { value: "what" },
    { value: "macros", parent: "what" }, { value: "cli", parent: "what" },
    { value: "tui", parent: "macros" },
  ]);
  const rows = helpers.schemaDepthDragRows(tree, "cli");
  const start = (overrides = {}) => helpers.createSchemaDepthDragSession({
    scope: "choices:section|what", id: "cli", fieldKey: "section",
    order: ["macros", "cli"], legalGaps: [0, 3],
    startX: 100, indentPx: 22, rows, parentOf: { ...tree.parentOf },
    currentDepth: 1, currentParent: "what", subtreeHeight: 1,
    ...overrides,
  });
  const sibling = start();
  assert.equal(sibling.moveTo(0, "choices:section|what", 100), true, "a vertical move in scope stays valid");
  assert.deepEqual(sibling.drop(), { ok: true, kind: "sibling", gap: 0 });
  const foreign = start();
  assert.equal(foreign.moveTo(1, "choices:section", 100), false, "a vertical move out of scope is invalid");
  assert.equal(foreign.drop().code, "out-of-scope");
  const nested = start();
  assert.equal(nested.moveTo(4, "choices:section|macros", 122), true, "one right step validates a nest");
  assert.equal(nested.plan.parent, "macros");
  assert.deepEqual(
    nested.drop(),
    { ok: true, kind: "depth", gap: 4, depth: 2, parent: "macros", index: 1 },
  );
  const shallow = start();
  assert.equal(shallow.moveTo(3, "choices:section|what", 78), false, "a left step below the row below refuses");
  assert.equal(shallow.drop().code, "gap-fit");
  const unmeasured = start({ indentPx: null });
  assert.equal(unmeasured.moveTo(4, "choices:section|macros", 200), false, "no indent step means no depth drag");
});

test("depth caret labels name the destination parent", () => {
  assert.equal(helpers.schemaDragDepthCaretLabel("Tools + Compute"), "↳ Tools + Compute");
  assert.equal(helpers.schemaDragDepthCaretLabel(""), "↰ top");
  assert.equal(helpers.schemaDragDepthCaretLabel(null), "↰ top");
});

test("nested outlines begin depth sessions; flat fields stay legacy", () => {
  const { modal } = openCard();
  const grips = modal.contentEl.querySelectorAll(".bob-album-schema-grip");
  const cliGrip = grips.find((grip) => grip.getAttribute("data-drag-id") === "cli");
  assert.ok(cliGrip, "the nested choice paints a grip");
  assert.equal(modal.schemaDragBegin(cliGrip.getAttribute("data-drag-scope"), "cli",
    { preventDefault() {}, pointerId: 7, clientX: 100, target: { closest: () => null } }), true);
  assert.equal(modal.schemaDrag.session.kind, "depth", "an outline drag opens a depth session");
  assert.ok(Number(modal.schemaDrag.session.indentPx) > 0, "the indent step measures from painted rows");
  modal.schemaDragFinish(true);
  assert.equal(modal.schemaDragActive(), false);

  const flat = openCard({ fields: [{ key: "status", label: "Status", kind: "choices", list: false,
    choices: [{ value: "a", label: "A" }, { value: "b", label: "B" }] }] });
  assert.equal(flat.modal.schemaDragBegin("choices:status", "b",
    { preventDefault() {}, pointerId: 7, clientX: 100, target: { closest: () => null } }), true);
  assert.equal(flat.modal.schemaDrag.session.kind, undefined, "a flat cloud keeps the legacy session");
  flat.modal.schemaDragFinish(true);
  flat.modal.close();
  modal.close();
});

test("a sideways drag nests and saves as one pending transfer", () => {
  const { modal } = openCard();
  assert.deepEqual(outlineKeys(modal), ["intro", "what", "macros", "tui", "cli"],
    "the outline paints in pre-order with tui under macros");
  const grips = modal.contentEl.querySelectorAll(".bob-album-schema-grip");
  const cliGrip = grips.find((grip) => grip.getAttribute("data-drag-id") === "cli");
  modal.schemaDragBegin(cliGrip.getAttribute("data-drag-scope"), "cli",
    { preventDefault() {}, pointerId: 7, clientX: 100, target: { closest: () => null } });
  const step = modal.schemaDrag.session.indentPx;
  const rows = modal.schemaDrag.session.rows.map((row) => row.key);
  modal.schemaDragUpdate(100, gapY(modal, rows, 4), "choices:section|macros");
  assert.equal(modal.schemaDrag.session.valid, false, "a vertical move to the end gap needs a sideways push");
  modal.schemaDragUpdate(100 + step, gapY(modal, rows, 4), "choices:section|macros");
  assert.equal(modal.schemaDrag.session.valid, true, "one right step validates the nest");
  const caret = modal.contentEl.querySelector("[data-drag-caret]");
  assert.ok(caret, "the depth caret paints at the visual gap");
  assert.ok(String(caret.getAttribute("class") || "").includes("has-depth"), "the caret wears its depth style");
  assert.match(caret.textContent, /↳/, "the caret names the destination parent");
  assert.equal(modal.schemaDragFinish(false), true);
  assert.deepEqual(modal.schemaArrangement.projected("choices:section|macros"), ["tui", "cli"],
    "cli lands last under macros");
  const draft = modal.session.getState().draftOps;
  const sets = draft.filter((op) => op.op === "choice.set");
  assert.ok(sets.some((op) => op.value === "cli" && op.set?.parent === "macros"),
    "the envelope reparents cli under macros");
  assert.ok(modal.schemaArrangeDirty(), "the drop stays a pending arrangement");
  modal.close();
});

test("a left step lifts to the top with a ↰ caret", () => {
  const { modal } = openCard();
  const grips = modal.contentEl.querySelectorAll(".bob-album-schema-grip");
  const tuiGrip = grips.find((grip) => grip.getAttribute("data-drag-id") === "tui");
  modal.schemaDragBegin(tuiGrip.getAttribute("data-drag-scope"), "tui",
    { preventDefault() {}, pointerId: 9, clientX: 200, target: { closest: () => null } });
  const step = modal.schemaDrag.session.indentPx;
  const rows = modal.schemaDrag.session.rows.map((row) => row.key);
  modal.schemaDragUpdate(200 - 2 * step, gapY(modal, rows, 0), "choices:section");
  assert.equal(modal.schemaDrag.session.valid, true, "two left steps reach the top at the first gap");
  assert.equal(modal.schemaDrag.session.plan.parent, null);
  const caret = modal.contentEl.querySelector("[data-drag-caret]");
  assert.ok(caret && String(caret.getAttribute("class") || "").includes("has-depth"));
  assert.match(caret.textContent, /↰ top/);
  assert.equal(modal.schemaDragFinish(false), true);
  assert.deepEqual(modal.schemaArrangement.projected("choices:section"), ["tui", "intro", "what"]);
  const draft = modal.session.getState().draftOps;
  assert.ok(draft.some((op) => op.op === "choice.set" && op.value === "tui" && op.set?.parent === null),
    "the envelope lifts tui to the top");
  modal.close();
});

test("vertical-only drags to distant gaps snap back unwritten", () => {
  const { modal } = openCard();
  const grips = modal.contentEl.querySelectorAll(".bob-album-schema-grip");
  const tuiGrip = grips.find((grip) => grip.getAttribute("data-drag-id") === "tui");
  modal.schemaDragBegin(tuiGrip.getAttribute("data-drag-scope"), "tui",
    { preventDefault() {}, pointerId: 7, clientX: 100, target: { closest: () => null } });
  const rows = modal.schemaDrag.session.rows.map((row) => row.key);
  modal.schemaDragUpdate(100, gapY(modal, rows, 0), "choices:section");
  assert.equal(modal.schemaDrag.session.valid, false, "no sideways push keeps distant gaps invalid");
  assert.equal(modal.schemaDragFinish(false), true);
  assert.equal(modal.schemaArrangeDirty(), false, "the snap-back writes nothing");
  assert.equal(modal.session.getState().draftOps.length, 0);
  modal.close();
});

test("Esc cancels a live depth drag with nothing written", () => {
  const { modal } = openCard();
  const grips = modal.contentEl.querySelectorAll(".bob-album-schema-grip");
  const cliGrip = grips.find((grip) => grip.getAttribute("data-drag-id") === "cli");
  modal.schemaDragBegin(cliGrip.getAttribute("data-drag-scope"), "cli",
    { preventDefault() {}, pointerId: 7, clientX: 100, target: { closest: () => null } });
  const step = modal.schemaDrag.session.indentPx;
  const rows = modal.schemaDrag.session.rows.map((row) => row.key);
  modal.schemaDragUpdate(100 + step, gapY(modal, rows, 4), "choices:section|macros");
  assert.equal(modal.schemaDrag.session.valid, true);
  assert.equal(modal.schemaHandleEscape(), "stay", "Esc cancels the drag first");
  assert.equal(modal.schemaDragActive(), false);
  assert.equal(modal.schemaArrangeDirty(), false, "cancelling writes nothing");
  assert.equal(modal.contentEl.querySelector("[data-drag-caret]"), null, "the caret clears on cancel");
  modal.close();
});
