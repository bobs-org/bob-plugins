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

const album = (overrides = {}) => ({
  path: "eat.md", stem: "eat", title: "Zettel", noun: "note",
  parent: "body.md", parent_kind: "area", owner: "body", root: "body",
  breadcrumb: ["This is only a display string"], fields: [], issues: [],
  index: { state: "current" }, ...overrides,
});

function nestedChoices() {
  return [
    { value: "macros", label: "📜 Prompt language (macros)", parent: "what", count: 1 },
    { value: "intro", label: "🪝 Intro", count: 0 },
    { value: "what", label: "🧱 What is SASE?", count: 2 },
    { value: "cli", label: "CLI", parent: "what", count: 0 },
  ];
}

function nestedFields() {
  return [{
    key: "section", label: "Section", kind: "choices", required: false, list: false, line: 12,
    choices: nestedChoices(),
  }, {
    key: "tags", label: "Tags", kind: "choices", required: false, list: true, line: 20,
    choices: [
      { value: "sase", label: "SASE", parent: "other", count: 1 },
      { value: "other", label: "Other", count: 0 },
    ],
  }];
}

function report(entry = album(), capabilities = ["album_subtracks_v1"]) {
  return helpers.albumIndexReport({ schema_version: 1, ok: true, albums: [entry], catalogs: [], counts: {}, capabilities });
}

function fixture(entry = album()) {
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
  const state = { report: report(entry), stale: false, refreshing: false, generation: 1, reportGeneration: 1 };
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

function openCard(entryOverrides = {}) {
  const inverse = [{ op: "choice.set", field: "section", value: "macros", set: { parent: null } }];
  const applies = [];
  const previews = [];
  const entry = album({
    schema_fingerprint: "sha256:choice-pickers",
    emoji: "🗂️", label: "Zettel", noun: "note", plural: "notes",
    records: 4, dated_notes: false, fields: nestedFields(), issues: [],
    ...entryOverrides,
  });
  const { app, plugin, state } = fixture(entry);
  plugin.apiAlbumUpdatePreview = async (stem, text) => {
    previews.push({ stem, body: JSON.parse(text) });
    return {
      ok: true,
      report: {
        ok: true, changed: true,
        consequence: "set parent of 📜 Prompt language (macros)",
        per_op: [], warnings: [], inverse_ops: inverse,
        tracks: [{
          field: "section",
          choices: [{
            key: "macros",
            before: ["📜 Prompt language (macros)"],
            after: ["🧱 What is SASE?", "📜 Prompt language (macros)"],
          }],
          moves: [{ key: "macros", from: "sase/tracks/section/macros.md", to: "sase/tracks/section/what/macros.md" }],
          rewrites: ["sase/tracks/section/what.md", "sase/tracks/section/what/macros.md", "sase/tracks/section/intro.md"],
        }],
      },
    };
  };
  plugin.apiAlbumUpdateApply = async (stem, text) => {
    applies.push({ stem, body: JSON.parse(text) });
    return {
      ok: true,
      report: {
        ok: true, changed: true, dry_run: false, after_fingerprint: "sha256:choice-pickers-after",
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
  return { app, plugin, state, model, modal, drafts, applies, previews };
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

test("choice outline is iterative pre-order and fail-opens invalid trees", () => {
  const outline = helpers.albumChoiceOutline(nestedChoices());
  assert.equal(outline.ok, true);
  assert.equal(outline.hasNesting, true);
  assert.deepEqual(outline.preorder().map((node) => node.key), ["intro", "what", "macros", "cli"]);
  assert.deepEqual(outline.node("macros").ancestors, ["what"]);
  assert.equal(outline.node("macros").depth, 1);
  assert.equal(outline.isDescendant("macros", "what"), true);
  assert.equal(outline.isDescendant("what", "macros"), false);
  assert.deepEqual(helpers.albumChoiceOutlinePreorder(nestedChoices()), ["intro", "what", "macros", "cli"]);

  const cycle = helpers.albumChoiceOutline([
    { value: "a", label: "A", parent: "c" },
    { value: "b", label: "B", parent: "a" },
    { value: "c", label: "C", parent: "b" },
  ]);
  assert.equal(cycle.ok, false);
  assert.deepEqual(cycle.preorder().map((node) => node.key), ["a", "b", "c"]);

  const list = helpers.albumChoiceOutline(nestedChoices(), { list: true });
  assert.equal(list.ok, false);
  assert.equal(list.hasNesting, false);
});

test("parent picker excludes self and descendants and leads with No parent", () => {
  const rows = helpers.albumChoiceParentCandidates(nestedChoices(), "what");
  assert.equal(rows[0].none, true);
  assert.equal(rows[0].label, "No parent");
  assert.deepEqual(rows.map((row) => row.value), ["", "intro"]);
  const macros = helpers.albumChoiceParentCandidates(nestedChoices(), "macros");
  assert.deepEqual(macros.map((row) => row.value), ["", "intro", "what", "cli"]);
  assert.ok(macros.every((row) => row.code));
});

test("tracks preview renders old → new breadcrumbs with move and rewrite counts", () => {
  const report = {
    tracks: [{
      field: "section",
      choices: [{
        key: "macros",
        before: ["📜 Prompt language (macros)"],
        after: ["🧱 What is SASE?", "📜 Prompt language (macros)"],
      }],
      moves: [{ key: "macros", from: "a", to: "b" }],
      rewrites: ["x", "y", "z"],
    }],
  };
  const model = { fields: [{ key: "section", label: "Section", choices: nestedChoices() }] };
  assert.equal(
    helpers.albumChoiceTracksPreviewText(report, model),
    "📜 Prompt language (macros): Section › → Section › 🧱 What is SASE? · 1 page moves · 3 pages rewritten",
  );
});

test("record chips use muted ancestor breadcrumbs", () => {
  const field = { key: "section", kind: "choices", list: false, choices: nestedChoices() };
  const chip = helpers.albumChoiceChipModel(field, "macros");
  assert.equal(chip.valid, true);
  assert.equal(chip.label, "📜 Prompt language (macros)");
  assert.deepEqual(chip.ancestors, ["🧱 What is SASE?"]);
  assert.equal(chip.text, "🧱 What is SASE? › 📜 Prompt language (macros)");
  const row = helpers.recordSheetValueModel(field, "macros");
  assert.equal(row.chips[0].text, chip.text);
  assert.deepEqual(row.chips[0].ancestors, chip.ancestors);
});

test("record choice picker is pre-order with padded codes and filtered breadcrumbs", () => {
  const field = { key: "section", kind: "choices", list: false, choices: nestedChoices() };
  const all = helpers.recordCardChoiceList(field);
  assert.deepEqual(all.map((row) => row.value), ["intro", "what", "macros", "cli"]);
  assert.deepEqual(all.map((row) => row.code), ["1", "2", "3", "4"]);
  assert.equal(all.find((row) => row.value === "macros").depth, 1);
  const filtered = helpers.recordCardFilterChoices(all, "intro");
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].value, "intro");
  const crumb = helpers.recordCardFilterChoices(all, "what is");
  assert.ok(crumb.some((row) => row.value === "macros"));

  const doc = makeDoc();
  const host = doc.createElement("div");
  helpers.recordCardPaintChoices(host, all, { filter: "", currentValue: "macros" }, doc);
  const nested = host.querySelector('[data-choice-value="macros"]');
  assert.equal(nested.getAttribute("data-depth"), "1");
  helpers.recordCardPaintChoices(host, helpers.recordCardFilterChoices(all, "macros"), { filter: "macros" }, doc);
  const match = host.querySelector('[data-choice-value="macros"]');
  assert.equal(match.getAttribute("data-depth"), null);
  assert.match(match.textContent, /What is SASE?/);
});

test("schema present fields expose nested depth and painted order follows pre-order", () => {
  const field = { key: "section", label: "Section", kind: "choices", list: false, choices: nestedChoices() };
  const presented = helpers.albumHeaderPresentField(field, { records: 3 });
  assert.equal(presented.hasNesting, true);
  assert.deepEqual(presented.choices.map((choice) => choice.value), ["intro", "what", "macros", "cli"]);
  assert.equal(presented.choices.find((choice) => choice.value === "macros").depth, 1);
  assert.deepEqual(helpers.albumSchemaPaintedChoiceOrder(field, null), ["intro", "what", "macros", "cli"]);
});

test("Parent action and p key open a Move stage whose pick keeps the stage and previews", async () => {
  const { modal, drafts, model } = openCard();
  modal.schemaSelect("choice:section:intro");
  const hint = helpers.albumSchemaCardHintItems(model, {
    editable: true, fresh: true, selectedKey: "choice:section:intro", state: {},
  }).find((item) => item.action === "parent");
  assert.deepEqual(hint, { keys: "p", label: "parent", action: "parent", enabled: true });
  const action = helpers.albumSchemaCardAllActions(model, {
    fresh: true, selectedKey: "choice:section:intro", state: {},
  }).find((item) => item.action === "parent");
  assert.equal(action.text, "Parent…  p");
  assert.equal(action.enabled, true);

  const listHint = helpers.albumSchemaCardHintItems(model, {
    editable: true, fresh: true, selectedKey: "choice:tags:sase", state: {},
  }).find((item) => item.action === "parent");
  assert.equal(listHint, undefined);

  press(modal, "choice:section:intro", { key: "p" });
  assert.equal(modal.stage?.kind, "choice-parent");
  assert.equal(modal.stageDraft?.parentPickerOpen, true);
  assert.match(modal.contentEl.textContent, /Move 🪝 Intro/);
  const input = modal.schemaInput("parentFilter");
  assert.ok(input, "combobox input exists");
  assert.equal(input.getAttribute("role"), "combobox");
  const list = modal.contentEl.querySelector(".bob-album-schema-parent-list");
  assert.ok(list, "listbox region exists");
  assert.equal(list.getAttribute("role"), "listbox");
  const parentButtons = modal.contentEl.querySelectorAll(".bob-album-schema-parent-choice");
  const byValue = (value) => parentButtons.find((node) => node.getAttribute("data-choice-value") === value) || null;
  const none = byValue("");
  const what = byValue("what");
  const self = byValue("intro");
  const child = byValue("macros");
  assert.ok(none, "No parent is offered");
  assert.ok(what, "other roots remain");
  assert.ok(child, "non-descendants remain");
  assert.equal(self, null, "self is excluded");
  assert.equal(what.getAttribute("role"), "option");
  what.click();
  assert.equal(modal.stage?.kind, "choice-parent", "a pick keeps the Move stage");
  assert.equal(modal.stageDraft?.parentPickerOpen, false, "a pick closes the picker");
  assert.equal(modal.stageDraft?.selectedParent, "what");
  assert.match(modal.contentEl.textContent, /None.*→.*What is SASE\?/);
  const ops = modal.session.getState().draftOps;
  assert.ok(Array.isArray(ops) && ops.length, "a pick dry-runs at once");
  assert.equal(ops[0].op, "choice.set");
  assert.equal(ops[0].set.parent, "what");
  await modal.session.previewNow();
  assert.match(modal.contentEl.textContent, /1 page moves/);
  assert.match(modal.contentEl.textContent, /3 pages rewritten/);
  assert.match(modal.contentEl.textContent, /Move ⏎/);
  modal.close();
});

test("Parent picker filters live, highlights with arrows and Ctrl+N/P, and digits type while filtering", () => {
  const { modal } = openCard();
  modal.schemaSelect("choice:section:intro");
  press(modal, "choice:section:intro", { key: "p" });
  const input = modal.schemaInput("parentFilter");
  assert.ok(input, "filter input exists");
  const beforeNode = input;
  const beforeList = modal.contentEl.querySelectorAll(".bob-album-schema-parent-choice").length;
  assert.ok(beforeList >= 3, "unfiltered picker shows candidates");
  // Typing filters and repaints only the list region.
  input.value = "what is";
  input.dispatchEvent({ type: "input", target: input });
  assert.equal(modal.schemaInput("parentFilter"), input, "the filter input node is preserved");
  assert.equal(input.value, "what is", "caret text survives the list repaint");
  const after = modal.contentEl.querySelectorAll(".bob-album-schema-parent-choice");
  assert.ok(after.length >= 1 && after.length < beforeList, "filtering narrows the list");
  assert.ok(after.every((node) => /what is/i.test(node.textContent)), "visible rows match the filter");
  // Arrows move the highlight without rebuilding the input.
  const first = String(modal.stageDraft.parentHighlight ?? "");
  press(modal, null, { key: "ArrowDown" });
  const second = String(modal.stageDraft.parentHighlight ?? "");
  assert.notEqual(second, "", "arrow moves the highlight");
  press(modal, null, { key: "ArrowUp" });
  assert.equal(String(modal.stageDraft.parentHighlight ?? ""), first, "arrow up restores the highlight");
  // Ctrl+N / Ctrl+P step the highlight.
  press(modal, null, { key: "n", ctrlKey: true });
  const viaCtrlN = String(modal.stageDraft.parentHighlight ?? "");
  assert.ok(viaCtrlN, "Ctrl+N highlights a row");
  press(modal, null, { key: "p", ctrlKey: true });
  // Digits type while filtering instead of navigating.
  const prefixBefore = String(modal.stageDraft.choiceDigitPrefix || "");
  press(modal, null, { key: "1" });
  assert.equal(String(modal.stageDraft.choiceDigitPrefix || ""), prefixBefore, "digits do not navigate while filtering");
  assert.equal(modal.stageDraft.parentPickerOpen, true, "digit while filtering keeps the picker open");
  // Enter picks the highlight, not the current parent.
  const highlight = String(modal.stageDraft.parentHighlight ?? "");
  assert.notEqual(highlight, "", "a highlight exists");
  press(modal, null, { key: "Enter" });
  assert.equal(modal.stageDraft.selectedParent, highlight, "Enter picks the highlight");
  assert.equal(modal.stageDraft.parentPickerOpen, false, "Enter closes the picker but keeps the stage");
  assert.equal(modal.stage?.kind, "choice-parent");
  modal.close();
});

test("Parent picker digit codes fire only on an empty filter and Esc walks picker then stage", () => {
  const { modal } = openCard();
  modal.schemaSelect("choice:section:intro");
  press(modal, "choice:section:intro", { key: "p" });
  // Empty filter: a full code picks immediately.
  const rows = helpers.albumSchemaParentCandidates(
    modal.schemaModel.fields.find((field) => field.key === "section"), "intro");
  assert.ok(rows.length >= 2, "candidates exist");
  const code = String(rows[1].code || "");
  assert.ok(/^\d+$/.test(code), "candidate has a digit code");
  press(modal, null, { key: code });
  assert.equal(modal.stageDraft.selectedParent, rows[1].value, "digit code picks on an empty filter");
  assert.equal(modal.stageDraft.parentPickerOpen, false);
  // Reopen with p, then Esc closes the picker first and the stage next.
  press(modal, null, { key: "p" });
  assert.equal(modal.stageDraft.parentPickerOpen, true);
  press(modal, null, { key: "Escape" });
  assert.equal(modal.stageDraft.parentPickerOpen, false, "first Esc closes the picker");
  assert.equal(modal.stage?.kind, "choice-parent", "first Esc keeps the stage");
  modal.schemaCancelStage();
  assert.equal(modal.stage, null, "second Esc cancels the stage");
  modal.close();
});

test("schema choice chips carry data-depth when the outline nests", () => {
  const { modal } = openCard();
  const chip = modal.contentEl.querySelector('[data-target-key="choice:section:macros"]');
  assert.ok(chip, "nested choice chip exists");
  assert.equal(chip.getAttribute("data-depth"), "1");
  const intro = modal.contentEl.querySelector('[data-target-key="choice:section:intro"]');
  assert.equal(intro.getAttribute("data-depth"), "0");
  modal.close();
});

test("header choice model preserves parent and optional description", () => {
  const modeled = helpers.albumHeaderChoiceModel
    ? helpers.albumHeaderChoiceModel({ value: "macros", label: "Macros", parent: "what", description: "note" })
    : helpers.albumHeaderPresentField({
      key: "section", kind: "choices", choices: [{ value: "macros", label: "Macros", parent: "what", description: "note" }],
    }, {}).choices[0];
  assert.equal(modeled.parent, "what");
  assert.equal(modeled.description, "note");
});

function describedField() {
  return {
    key: "section", label: "Section", kind: "choices", required: false, list: false, line: 12,
    description: "Pick the section whose argument the zettel makes.",
    choices: [
      { value: "seed", label: "🌱 Seed", count: 69, description: "A title and a real one-sentence claim; no prose yet." },
      { value: "draft", label: "✍️ Draft", count: 0 },
    ],
  };
}

test("record choice list carries descriptions and normalizes absence", () => {
  const field = {
    key: "section", kind: "choices",
    choices: [
      { value: "seed", label: "Seed", description: "A title and a real one-sentence claim." },
      { value: "folded", label: "Folded", description: "  folded   whitespace  " },
      { value: "blank", label: "Blank", description: "   " },
      { value: "null", label: "Null", description: null },
      { value: "num", label: "Num", description: 42 },
      { value: "multi", label: "Multi", description: "line one\nline two" },
      { value: "plain", label: "Plain" },
    ],
  };
  const all = helpers.recordCardChoiceList(field);
  assert.equal(all.find((row) => row.value === "seed").description, "A title and a real one-sentence claim.");
  assert.equal(all.find((row) => row.value === "folded").description, "folded whitespace");
  for (const value of ["blank", "null", "num", "multi", "plain"]) {
    assert.equal(all.find((row) => row.value === value).description, null, `${value} has no description`);
  }
  assert.deepEqual(all.map((row) => row.code), ["1", "2", "3", "4", "5", "6", "7"]);
  assert.equal(helpers.recordCardFilterChoices(all, "seed").length, 1);
});

test("record field rule prefers the album note and tolerates absence", () => {
  const rule = "Pick the section whose argument the zettel makes.";
  assert.equal(
    helpers.recordCardFieldRule({ description: rule }, { description: "Reported rule." }),
    rule,
  );
  assert.equal(helpers.recordCardFieldRule({}, { description: "Reported rule." }), "Reported rule.");
  assert.equal(helpers.recordCardFieldRule({}, {}), null);
  assert.equal(helpers.recordCardFieldRule(null, null), null);
});

test("choice rows render two-line descriptions with uniform geometry", () => {
  const doc = makeDoc();
  const host = doc.createElement("div");
  const choices = helpers.recordCardChoiceList(describedField());
  helpers.recordCardPaintChoices(host, choices, {
    filter: "", fieldRule: "Climb as it earns it.", currentValue: "seed",
  }, doc);
  const rule = host.querySelector(".bob-record-card-field-rule");
  assert.ok(rule, "field rule renders above the list");
  assert.equal(rule.textContent, "Climb as it earns it.");
  const list = host.querySelector(".bob-record-card-choice-list");
  assert.ok(list.classList.contains("has-descriptions"), "mixed field uses uniform two-line geometry");
  const seed = host.querySelector('[data-choice-value="seed"]');
  assert.equal(seed.getAttribute("role"), "option");
  assert.match(seed.getAttribute("aria-label"), /Seed/);
  const describedBy = seed.getAttribute("aria-describedby");
  assert.ok(describedBy, "described row names its description");
  const desc = seed.querySelector(".bob-record-card-choice-desc");
  assert.ok(desc, "description rides under the label column");
  assert.equal(desc.getAttribute("id"), describedBy);
  assert.equal(desc.textContent, "A title and a real one-sentence claim; no prose yet.");
  assert.deepEqual(
    seed.querySelectorAll("kbd").map((node) => node.textContent),
    [seed.querySelector("kbd").textContent],
    "digit badge stays on row one",
  );
  const draft = host.querySelector('[data-choice-value="draft"]');
  assert.equal(draft.getAttribute("aria-describedby"), null, "undescribed row has no describedby");
  assert.equal(draft.querySelector(".bob-record-card-choice-desc"), null);
});

test("undescribed fields keep compact rows with no rule line", () => {
  const doc = makeDoc();
  const host = doc.createElement("div");
  const choices = helpers.recordCardChoiceList({
    key: "section", kind: "choices",
    choices: [{ value: "a", label: "A" }, { value: "b", label: "B" }],
  });
  helpers.recordCardPaintChoices(host, choices, { filter: "" }, doc);
  const list = host.querySelector(".bob-record-card-choice-list");
  assert.equal(list.classList.contains("has-descriptions"), false);
  assert.equal(host.querySelector(".bob-record-card-field-rule"), null);
  assert.equal(host.querySelector(".bob-record-card-choice-desc"), null);
  assert.deepEqual(
    host.querySelectorAll(".bob-record-card-choice").map((node) => node.getAttribute("data-choice-value")),
    ["a", "b"],
  );
});

test("filtered breadcrumb and description share a row", () => {
  const doc = makeDoc();
  const host = doc.createElement("div");
  const field = {
    key: "section", label: "Section", kind: "choices", list: false,
    choices: [
      { value: "macros", label: "📜 Prompt language (macros)", parent: "what", count: 1, description: "Prompts as a language." },
      { value: "what", label: "🧱 What is SASE?", count: 2 },
    ],
  };
  const all = helpers.recordCardChoiceList(field);
  const visible = helpers.recordCardFilterChoices(all, "macros");
  assert.equal(visible.length, 1);
  helpers.recordCardPaintChoices(host, visible, { filter: "macros" }, doc);
  const row = host.querySelector('[data-choice-value="macros"]');
  assert.ok(row.querySelector(".bob-record-card-choice-crumb"), "breadcrumb rides line one while filtering");
  assert.equal(row.getAttribute("data-depth"), null, "filtering still skips indent");
  assert.match(row.textContent, /Prompts as a language\./);
  assert.ok(row.querySelector(".bob-record-card-choice-desc"), "description stays on line two while filtering");
});

test("choice descriptions and rules stay inert text", () => {
  const doc = makeDoc();
  const host = doc.createElement("div");
  const evil = "<b>bold</b> [[link]] #tag | pipe";
  const choices = [{
    value: "x", label: "X <em>em</em>", code: "1", depth: 0, ancestorLabels: [], description: evil,
  }];
  helpers.recordCardPaintChoices(host, choices, { filter: "", fieldRule: evil }, doc);
  const row = host.querySelector('[data-choice-value="x"]');
  const desc = row.querySelector(".bob-record-card-choice-desc");
  assert.equal(desc.textContent, evil);
  assert.ok(desc.children.every((node) => node.nodeType === 3), "description holds no elements");
  assert.equal(row.querySelector(".bob-record-card-choice-label").children.length, 1, "label holds only its text node");
  assert.equal(host.querySelector(".bob-record-card-field-rule").textContent, evil);
});

test("typed stages show the field rule above the input", () => {
  const doc = makeDoc();
  const host = doc.createElement("div");
  helpers.recordCardPaintTypedStage(doc, host, {
    kind: "text",
    target: { key: "section", label: "Section", field: { key: "section", kind: "text" } },
    draft: { text: "", list: [], itemDraft: "", selectedChoice: "" },
    fieldRule: "Pick the section whose argument the zettel makes.",
  });
  const rule = host.querySelector(".bob-record-card-field-rule");
  assert.ok(rule, "typed stage renders the field rule");
  assert.equal(rule.textContent, "Pick the section whose argument the zettel makes.");
  const input = host.querySelector('[data-record-input="stage-text"]');
  assert.ok(input, "input still renders");
  assert.ok(host.children.indexOf(rule) < host.children.indexOf(input), "rule precedes the input");
});

test("record stage passes the field rule to typed stages", () => {
  const doc = makeDoc();
  const card = doc.createElement("div");
  const region = doc.createElement("div");
  region.setAttribute("data-record-card-region", "stage");
  card.appendChild(region);
  helpers.recordCardPaintStage(card, {
    stage: { kind: "text", field: "section" },
    targets: [{ key: "section", label: "Section", field: { key: "section", kind: "text" } }],
    fieldRule: "Pick the section whose argument the zettel makes.",
  }, doc);
  const rule = region.querySelector(".bob-record-card-field-rule");
  assert.ok(rule, "field rule reaches the typed stage through the stage painter");
  assert.equal(rule.textContent, "Pick the section whose argument the zettel makes.");
});

test("record sheet choice chips carry description tooltips", () => {
  const field = {
    key: "status", label: "Status", kind: "choices",
    choices: [
      { value: "seed", label: "🌱 Seed", description: "A title and a real one-sentence claim; no prose yet." },
      { value: "draft", label: "✍️ Draft" },
    ],
  };
  const single = helpers.recordSheetValueModel(field, "seed", {});
  assert.equal(single.chips[0].description, "A title and a real one-sentence claim; no prose yet.");
  assert.equal(single.spans[0].description, "A title and a real one-sentence claim; no prose yet.");
  const plain = helpers.recordSheetValueModel(field, "draft", {});
  assert.equal(plain.chips[0].description, undefined);
  assert.equal(plain.spans[0].description, undefined);
  const doc = makeDoc();
  const spansHost = doc.createElement("div");
  helpers.recordSheetRenderSpans(spansHost, doc, single.spans, {});
  const spanChip = spansHost.querySelector(".bob-record-sheet-chip");
  assert.ok(spanChip, "chip span renders");
  assert.equal(spanChip.getAttribute("title"), "A title and a real one-sentence claim; no prose yet.");
  const chipsHost = doc.createElement("div");
  helpers.recordSheetRenderChips(chipsHost, doc, single.chips, {});
  assert.equal(
    chipsHost.querySelector(".bob-record-sheet-chip").getAttribute("title"),
    "A title and a real one-sentence claim; no prose yet.",
  );
  const plainHost = doc.createElement("div");
  helpers.recordSheetRenderSpans(plainHost, doc, plain.spans, {});
  assert.equal(plainHost.querySelector(".bob-record-sheet-chip").getAttribute("title"), null);
});
