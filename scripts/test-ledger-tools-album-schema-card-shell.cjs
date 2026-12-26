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
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const album = (overrides = {}) => ({
  path: "eat.md", stem: "eat", title: "Restaurants", noun: "restaurant",
  parent: "body", parent_kind: "area", owner: "body", root: "body",
  breadcrumb: ["This is only a display string"], fields: [], issues: [],
  index: { state: "current" }, ...overrides,
});
function report(entry = album()) {
  return helpers.albumIndexReport({ schema_version: 1, ok: true, albums: [entry], catalogs: [], counts: {} });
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
function region(host, name) {
  return (host.querySelectorAll("[data-schema-region]") || [])
    .find((node) => node.getAttribute("data-schema-region") === name) || null;
}
function openCard(entryOverrides = {}) {
  const entry = album({
    schema_fingerprint: "sha256:shell",
    emoji: "🍽️", label: "Restaurant", noun: "restaurant", plural: "restaurants",
    records: 4, dated_notes: true, index_by: "status",
    fields: [{
      key: "status", label: "Status", kind: "choices", required: true, list: false, line: 12,
      choices: [
        { value: "to_try", label: "🔖 To try", count: 11 },
        { value: "skip", label: "Skip", count: 0 },
      ],
    }],
    ...entryOverrides,
  });
  const { app, plugin, state } = fixture(entry);
  plugin.apiAlbumUpdatePreview = async () => ({ ok: true, report: { ok: true, consequence: "preview", per_op: [] } });
  plugin.apiAlbumUpdateApply = async () => ({ ok: true, report: { ok: true, changed: false } });
  plugin.apiAlbumSubscribe = () => () => {};
  const model = helpers.albumHeaderModel(state.report, "eat.md", {
    sourcePath: "eat.md", metadataCache: app.metadataCache, vault: app.vault,
  });
  const modal = plugin.openAlbumSchemaCard(model, "eat.md").modal;
  return { app, plugin, state, model, modal, entry };
}
// An album that files by root, with a rule that names a closed project.
function openRootRulesCard(capable = true) {
  const { app, plugin, state } = fixture(album({
    root_album: true, schema_fingerprint: "sha256:root-rules",
    fields: [
      { key: "status", label: "Status", kind: "choices", list: false, always_sets: ["root"], choices: [
        { value: "work", label: "Work", count: 2, rules: { set: { root: "[[bob]]" } } },
        { value: "done", label: "Done", count: 3, rules: { set: { root: "[[attic]]" } } },
      ] },
      { key: "root", label: "Root", kind: "root", list: false, required: true },
    ],
  }));
  state.report.capabilities = ["album_choice_rules_v1", "album_area_field_v1", "root_albums_v1", ...(capable ? ["album_root_field_v1"] : [])];
  state.report.roots = [
    { link: "[[body]]", note: "body.md", title: "Body", kind: "area", area: "Body" },
    { link: "[[bob]]", note: "bob.md", title: "Bob", kind: "project", area: "Body" },
  ];
  plugin.apiAreasReport = async () => ({ report: { areas: [] } });
  plugin.apiAlbumUpdatePreview = async () => ({ ok: true, report: { ok: true, consequence: "preview", per_op: [] } });
  plugin.apiAlbumSubscribe = () => () => {};
  const model = helpers.albumHeaderModel(state.report, "eat.md", {
    sourcePath: "eat.md", metadataCache: app.metadataCache, vault: app.vault,
  });
  return { model, modal: plugin.openAlbumSchemaCard(model, "eat.md").modal };
}
function openRulesCard() {
  const entry = album({
    root_album: true,
    schema_fingerprint: "sha256:rules",
    fields: [
      { key: "status", label: "Status", kind: "choices", list: false, always_sets: ["area"], choices: [
        { value: "work", label: "Work", count: 2, rules: { set: { area: "[[body]]", score: 5 }, require: ["place"] } },
        { value: "done", label: "Done", count: 3, rules: { set: { area: "[[mind]]" } } },
      ] },
      { key: "area", label: "Area", kind: "area", list: false },
      { key: "score", label: "Score", kind: "number", list: false },
      { key: "place", label: "Place", kind: "text", list: false },
      { key: "cuisine", label: "Cuisine", kind: "choices", list: false, choices: [
        { value: "pizza", label: "Pizza", count: 0 },
      ] },
    ],
  });
  const { app, plugin, state } = fixture(entry);
  state.report.capabilities = ["album_choice_rules_v1", "album_area_field_v1", "root_albums_v1"];
  plugin.apiAreasReport = async () => ({ report: { areas: [
    { path: "unfiled.md", stem: "unfiled", link: "unfiled", title: "Unfiled", parent: null, depth: null, hue: "gray" },
    { path: "body.md", stem: "body", link: "body", title: "Body", summary: "Work area", parent: "root.md", depth: 1, hue: "blue" },
    { path: "mind.md", stem: "mind", link: "mind", title: "Mind", summary: "Study area", parent: "root.md", depth: 1, hue: "green" },
    { path: "body/health.md", stem: "health", link: "health", title: "Health", parent: "body.md", depth: 2, hue: "orange" },
    { path: "inbox.md", stem: "inbox", link: "inbox", title: "Inbox", parent: "root.md", depth: 1, hue: "gray" },
    { path: "inbox/old.md", stem: "old", link: "old", title: "Old", parent: "inbox.md", depth: 2, hue: "gray" },
  ] } });
  plugin.apiAlbumUpdatePreview = async () => ({ ok: true, report: { ok: true, consequence: "preview", per_op: [] } });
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

test("the schema card watches every report step and stages nothing behind a write", () => {
  const { plugin, state, model, modal } = openCard();
  modal.close?.();
  const subscriptions = [];
  plugin.apiAlbumSubscribe = (_fn, options) => { subscriptions.push(options); return () => {}; };
  const card = plugin.openAlbumSchemaCard(model, "eat.md").modal;
  assert.deepEqual(subscriptions, [{ transitions: true }]);
  assert.equal(card.schemaFresh(), true);
  for (const behind of [{ stale: true }, { refreshing: true }, { generation: 2 }, { unavailable: true }]) {
    assert.equal(card.schemaFresh({ ...state, ...behind }), false, JSON.stringify(behind));
  }
  state.stale = true;
  assert.equal(card.schemaStage("album", "stats"), false);
  assert.equal(card.stage, null);
});

test("Schema Card shell paints stable regions, pills, and a hidden empty status rule", () => {
  const { model } = openCard();
  const card = helpers.albumSchemaCardBuildEl(model, { editable: true, selectedKey: "stats", handlers: {} }, makeDoc());
  const names = (card.querySelectorAll("[data-schema-region]") || [])
    .map((node) => node.getAttribute("data-schema-region"));
  assert.deepEqual(names.filter((name) => ["header", "lint", "body", "stage", "status", "hints"].includes(name)).slice(0, 6),
    ["header", "lint", "body", "stage", "status", "hints"]);
  assert.match(helpers.albumSchemaCardTrail(model), /Body/);
  // The header leads with the species badge (stack tile carrying the album
  // emoji, then the word Album); the h2 shows the label without the emoji.
  const header = region(card, "header");
  const badge = header.children[0];
  assert.equal(badge.getAttribute("class"), "bob-property-card-identity");
  assert.equal(badge.getAttribute("data-card-kind"), "album");
  assert.equal(badge.getAttribute("role"), null);
  const [tile, word] = badge.children;
  assert.equal(tile.getAttribute("data-tile-form"), "stack");
  assert.equal(tile.getAttribute("aria-hidden"), "true");
  assert.equal(tile.textContent, "🍽️");
  assert.equal(word.textContent, "Album");
  const title = header.children[1];
  assert.equal(title.tagName, "H2");
  assert.equal(title.textContent, "Restaurant");
  assert.equal(helpers.albumSchemaCardHeadingText(model), "Restaurant");
  assert.equal(helpers.albumSchemaCardTitle(model), "🍽️ Restaurant", "the emoji-prefixed title is unchanged");
  assert.match(header.textContent, /4 restaurants/);
  // Without the kit badge the h2 keeps the emoji-prefixed title.
  const noEmoji = helpers.albumSchemaCardBuildEl({ ...model, emoji: "" }, { editable: true, selectedKey: "stats", handlers: {} }, makeDoc());
  const noEmojiTile = region(noEmoji, "header").children[0].children[0];
  assert.equal(noEmojiTile.children[0].getAttribute("data-icon"), "library");
  assert.equal(region(noEmoji, "header").children[1].textContent, "Restaurant");
  assert.equal((region(card, "body").querySelectorAll("[data-target-key]") || [])
    .some((node) => node.getAttribute("data-target-key") === "stats"), false);
  const pills = card.querySelectorAll(".bob-album-schema-pill").map((node) => node.textContent);
  assert.ok(pills.includes("required"));
  assert.ok(pills.includes("groups index"));
  assert.equal(card.querySelectorAll(".bob-album-schema-count-pill").map((node) => node.textContent).join(","), "11,0");
  assert.ok(card.querySelectorAll(".bob-album-schema-count-pill").some((node) => node.classList.contains("is-zero")));
  assert.match(card.querySelector(".bob-album-schema-add-choice").textContent, /\+ choice/);
  assert.match(card.querySelector(".bob-album-schema-add-field").textContent, /\+ field/);
  assert.equal(region(card, "status").getAttribute("hidden"), "");
  assert.equal(card.textContent.includes("Preview this edit"), false);
  assert.match(region(card, "hints").textContent, /y YAML/);
  assert.ok(card.querySelector('[data-schema-action="more"]'));
  const hiddenUndo = (card.querySelectorAll("[data-schema-action]") || [])
    .find((node) => node.getAttribute("data-schema-action") === "undo");
  assert.ok(hiddenUndo, "Undo stays queryable inside the hidden All actions list");
});

test("Schema Card authors capability-gated choice rules, always sets, and area values", async () => {
  const { model, modal } = openRulesCard();
  await pause(0);
  assert.equal(model.choiceRulesCapable, true);
  assert.equal(model.areaFieldCapable, true);
  assert.equal(model.rootAlbum, true);
  assert.deepEqual(model.areaChoices.map((row) => row.value), ["[[body]]", "[[mind]]", "[[health]]", "[[unfiled]]"]);
  assert.ok(modal.contentEl.querySelectorAll(".bob-album-schema-rule-gloss").some((node) => /→ ● Body/.test(node.textContent)),
    "browse pills resolve [[body]] after apiAreasReport");
  const card = helpers.albumSchemaCardBuildEl(model, { editable: true, selectedKey: "field:status", handlers: {}, model }, makeDoc());
  assert.ok(card.querySelectorAll(".bob-album-schema-pill").some((pill) => /Always sets: Area/.test(pill.textContent)));
  assert.ok(card.querySelectorAll(".bob-album-schema-rule-gloss").some((node) => /→ ● Body/.test(node.textContent)));

  modal.schemaStage("choice", "choice:status:work");
  assert.ok(modal.contentEl.querySelector(".bob-album-schema-rule-builder"));
  assert.equal(modal.schemaInput("ruleMode0").disabled, true, "always_sets rows are mandatory");
  assert.equal(modal.schemaInput("ruleValue0").tagName, "SELECT", "area rule values use the area picker");
  assert.equal(modal.schemaInput("ruleValue1").getAttribute("type"), "number");
  const score = modal.schemaInput("ruleValue1");
  score.value = "7.25";
  score.dispatchEvent({ type: "input" });
  await modal.session.previewNow();
  const choiceOps = modal.schemaBuildStageOp();
  const choiceOp = (Array.isArray(choiceOps) ? choiceOps : [choiceOps]).find((op) => op?.op === "choice.set");
  assert.equal(choiceOp.set.rules.set.score, 7.25, "number targets stay numeric in the schema operation");

  modal.schemaStage("choice-add", "add-choice:status");
  assert.ok(modal.contentEl.querySelector(".bob-album-schema-rule-builder"));
  assert.ok(modal.schemaInput("ruleValue0").querySelectorAll("option").some((option) => option.getAttribute("value") === "[[body]]"));
  modal.schemaInput("choiceLabel").value = "Review";
  modal.schemaInput("ruleValue0").value = "[[body]]";
  const addOps = modal.schemaBuildStageOp();
  const addOp = (Array.isArray(addOps) ? addOps : [addOps]).find((op) => op?.op === "choice.add");
  assert.ok(addOp, `choice-add op missing: ${JSON.stringify({ addOps, stage: modal.stage, draft: modal.stageDraft })}`);
  assert.equal(addOp.rules.set.area, "[[body]]", "new choices start with an area value picker for every always_sets target");
  assert.equal(addOp.rules.require, undefined, "set-only rules omit empty require");

  modal.schemaStage("field", "field:status");
  const scoreAlways = modal.schemaInput("alwaysSets:score");
  assert.ok(scoreAlways);
  scoreAlways.checked = true;
  scoreAlways.dispatchEvent({ type: "input" });
  assert.match(modal.contentEl.querySelector(".bob-album-schema-always-sets").textContent,
    /5 existing records would need review/);
  assert.match(modal.contentEl.querySelector(".bob-album-schema-always-sets").textContent,
    /Add a set value for score to every choice/);
  const fieldOps = modal.schemaBuildStageOp();
  const fieldOp = (Array.isArray(fieldOps) ? fieldOps : [fieldOps]).find((op) => op?.op === "field.set");
  assert.deepEqual(fieldOp.set.always_sets, ["area", "score"]);
  await modal.session.previewNow();

  modal.schemaStage("field-add", "add-field");
  assert.ok(modal.schemaInput("newFieldKind").querySelectorAll("option").some((option) => option.getAttribute("value") === "area"),
    "root albums can add an area field when that capability is present");
  modal.close();
});

const optionValues = (select) => select.querySelectorAll("option").map((option) => option.getAttribute("value"));

test("Schema Card locks a root field, names its rule values, and offers no second home field", async () => {
  const { model, modal } = openRootRulesCard();
  await pause(0);
  const pills = (key) => (modal.contentEl.querySelector(`[data-target-key="field:${key}"]`)
    ?.querySelectorAll(".bob-album-schema-pill") || []).map((pill) => pill.textContent);
  assert.deepEqual(pills("root"), ["required", "root", "🔒 root identity"], "the kind and the lock");
  assert.equal(helpers.albumHeaderPresentField(model.fields[1], model).rootLocked, true);
  const glosses = modal.contentEl.querySelectorAll(".bob-album-schema-rule-gloss").map((node) => node.textContent).join(" ");
  assert.match(glosses, /→ ● Bob/);
  assert.match(glosses, /attic/, "a closed project keeps its link");

  modal.schemaStage("choice", "choice:status:work");
  assert.deepEqual(optionValues(modal.schemaInput("ruleValue0")), ["", "[[body]]", "[[bob]]"]);
  modal.schemaCancelStage();
  modal.schemaStage("choice", "choice:status:done");
  assert.deepEqual(optionValues(modal.schemaInput("ruleValue0")), ["", "[[body]]", "[[bob]]", "[[attic]]"],
    "editing the choice cannot drop a rule that names a closed project");
  modal.schemaCancelStage();

  modal.schemaStage("field-add", "add-field");
  const kinds = optionValues(modal.schemaInput("newFieldKind"));
  assert.equal(kinds.includes("root"), false);
  assert.equal(kinds.includes("area"), false);
  modal.close();
});

test("without album_root_field_v1 the Schema Card treats a root field as an unknown kind", async () => {
  const { model, modal } = openRootRulesCard(false);
  await pause(0);
  assert.equal(model.rootChoices, null);
  assert.equal(helpers.albumHeaderPresentField(model.fields[1], model).rootLocked, false);
  modal.schemaStage("choice", "choice:status:work");
  assert.notEqual(modal.schemaInput("ruleValue0").tagName, "SELECT");
  modal.schemaCancelStage();
  modal.schemaStage("field-add", "add-field");
  assert.ok(optionValues(modal.schemaInput("newFieldKind")).includes("area"), "the add-field list is as it was");
  modal.close();
});

test("record field entry survives the host modal's initial focus and preserves Ctrl+J/K", () => {
  const { app, plugin, model, modal } = openCard({ fields: [
    { key: "status", label: "Status", kind: "text" },
    { key: "claim", label: "Claim", kind: "text" },
    { key: "section", label: "Section", kind: "text" },
  ] });
  const base = Object.getPrototypeOf(Object.getPrototypeOf(modal));
  const originalOpen = base.open;
  let beforeHostFocus;
  base.open = function () {
    originalOpen.call(this);
    beforeHostFocus = this.selectedKey;
    const first = this.contentEl.querySelector('[data-target-key="stats"]');
    first.focus();
    // Obsidian focuses its first control after onOpen; focusin updates the model.
    first.dispatchEvent({ type: "focusin" });
    assert.equal(this.selectedKey, "stats");
  };
  try {
    const opened = plugin.openAlbumSchemaCard(model, "eat.md", { field: "claim" }).modal;
    assert.equal(beforeHostFocus, "field:claim");
    assert.equal(opened.selectedKey, "field:claim");
    assert.equal(app.document.activeElement.getAttribute("data-target-key"), "field:claim");
    assert.equal(opened.contentEl.querySelector('[data-target-key="field:claim"]').getAttribute("aria-current"), "true");
    for (const [key, expected] of [["j", "field:section"], ["k", "field:claim"]]) {
      opened.schemaOnKeyDown({ key, ctrlKey: true, target: app.document.activeElement, preventDefault() {} });
      assert.equal(opened.selectedKey, expected);
      assert.equal(app.document.activeElement.getAttribute("data-target-key"), expected);
    }
    opened.close();
    const invalid = plugin.openAlbumSchemaCard(model, "eat.md", { field: "absent" }).modal;
    assert.equal(invalid.selectedKey, "stats");
    invalid.close();
  } finally {
    base.open = originalOpen;
    modal.close();
  }
});

test("Schema Card opens on a track choice and falls back to its field when the choice is gone", () => {
  const { plugin, model } = openCard();
  const selected = plugin.openAlbumSchemaCard(model, "eat.md", {
    field: "status",
    choice: "to_try",
  }).modal;
  assert.equal(selected.selectedKey, "choice:status:to_try");
  selected.close();
  const missing = plugin.openAlbumSchemaCard(model, "eat.md", {
    field: "status",
    choice: "removed",
  }).modal;
  assert.equal(missing.selectedKey, "field:status");
  missing.close();
});

test("a Track entrypoint forwards its stored field and choice to the Schema Card", async () => {
  const { plugin, model } = openCard();
  const albumFile = { path: "eat.md" };
  const target = helpers.albumResolveSchemaTargetForFile("eat/tracks/status/to_try.md", {
    frontmatter: {
      type: "[[track]]",
      album: "[[eat]]",
      track_field: "status",
      track_value: "to_try",
    },
    metadataCache: { getFirstLinkpathDest: () => albumFile },
    vault: { getAbstractFileByPath: (path) => path === "eat.md" ? albumFile : null },
    report: plugin.albumReportState().report,
  });
  assert.equal(target.kind, "track");
  assert.equal(target.field, "status");
  assert.equal(target.choice, "to_try");
  plugin.albumSchemaEntryTargetForFile = () => target;
  plugin.albumHeaderModelFor = () => model;
  let opened;
  plugin.openAlbumSchemaCard = (...args) => { opened = args; return { ok: true }; };
  await plugin.openAlbumSchemaEntry({ filePath: "eat/tracks/status/to_try.md" });
  assert.deepEqual(opened, [model, "eat.md", { field: "status", choice: "to_try" }]);
});

test("track consequences report refresh, held pages, and a sync-only retry", async () => {
  const consequence = helpers.albumSchemaTrackConsequence({
    tracks: [{
      field: "status",
      moves: [{ from: "eat/tracks/status/to_try.md", to: "eat/tracks/status/loved/to_try.md" }],
      rewrites: ["eat/tracks/status/loved.md"],
    }],
  });
  assert.deepEqual(consequence, {
    moves: [{ from: "eat/tracks/status/to_try.md", to: "eat/tracks/status/loved/to_try.md" }],
    rewrites: ["eat/tracks/status/loved.md"],
  });
  assert.equal(helpers.albumSchemaTrackConsequence({ tracks: [] }), null);

  const refreshed = {
    ok: true,
    refreshed: {
      stale: false,
      report: {
        albums: [{
          path: "eat.md",
          tracks: {
            state: "current",
            items: [{ path: "eat/tracks/status/loved.md", state: "current" }],
            orphans: [],
          },
        }],
      },
    },
  };
  const fresh = helpers.albumSchemaTrackSyncAssessment(refreshed, "eat.md", consequence);
  assert.equal(fresh.kind, "refreshed");
  assert.equal(fresh.moved, 1);
  assert.equal(helpers.albumSchemaTrackSyncStatusText(fresh), "Saved · tracks refreshed · 1 page moved");

  const staleOwnWrites = helpers.albumSchemaTrackSyncAssessment({
    ok: true,
    refreshed: {
      stale: true,
      unavailable: false,
      report: refreshed.refreshed.report,
    },
  }, "eat.md", consequence);
  assert.equal(staleOwnWrites.kind, "refreshed", "stale-after-own-writes is refreshed, not failed");
  assert.equal(staleOwnWrites.moved, 1);

  const joinedFlight = helpers.albumSchemaTrackSyncAssessment({
    ok: true,
    refreshed: {
      stale: true,
      report: {
        albums: [{
          path: "eat.md",
          tracks: {
            state: "current",
            items: [{ path: "eat/tracks/status/loved/to_try.md", state: "current" }],
            orphans: [],
          },
        }],
      },
    },
  }, "eat.md", consequence);
  assert.equal(joinedFlight.kind, "refreshed", "a joined automatic flight with stale-after-own-writes is refreshed");
  assert.equal(joinedFlight.moved, 1);

  const held = helpers.albumSchemaTrackSyncAssessment({
    ...refreshed,
    refreshed: {
      ...refreshed.refreshed,
      report: {
        albums: [{
          path: "eat.md",
          tracks: {
            state: "stale",
            items: [{ path: "eat/tracks/status/loved.md", state: "edited" }],
            orphans: [{ path: "eat/tracks/status/to_try.md", bob_written: true }],
          },
        }],
      },
    },
  }, "eat.md", consequence);
  assert.equal(held.kind, "held");
  assert.deepEqual(held.heldPaths, ["eat/tracks/status/to_try.md", "eat/tracks/status/loved.md"]);
  assert.equal(helpers.albumSchemaTrackSyncStatusText(held), "Saved · 2 tracks held — edited by hand");
  assert.equal(helpers.albumSchemaTrackSyncStatusText({ kind: "failed" }), "Saved · tracks could not refresh");

  const damagedCatalog = helpers.albumSchemaTrackSyncAssessment({
    ok: false,
    error: {
      code: "sync-refused",
      message: "bob albums sync found a damaged catalog or could not complete.",
    },
    report: {
      ok: false,
      changed: ["eat/tracks/status/loved.md"],
      albums: [{
        path: "eat.md",
        tracks: {
          state: "current",
          items: [{ path: "eat/tracks/status/loved.md", state: "current" }],
          orphans: [],
        },
      }],
    },
    refreshed: {
      stale: true,
      unavailable: false,
      report: refreshed.refreshed.report,
    },
  }, "eat.md", consequence);
  assert.equal(damagedCatalog.kind, "refreshed",
    "vault-wide damaged catalog still refreshes when this album's tracks were written");
  assert.equal(damagedCatalog.moved, 1);

  const damagedNoWrite = helpers.albumSchemaTrackSyncAssessment({
    ok: false,
    error: { code: "sync-refused" },
    report: { ok: false, changed: [], albums: [] },
    refreshed: { stale: false, unavailable: true, report: null },
  }, "eat.md", consequence);
  assert.equal(damagedNoWrite.kind, "failed",
    "a refused sync that did not run still fails");

  const { plugin, modal } = openCard();
  let mutations = 0;
  let syncs = 0;
  modal.session.apply = async () => { mutations += 1; return { ok: true, changed: true }; };
  plugin.apiAlbumSync = async (options) => {
    syncs += 1;
    assert.deepEqual(options, { automatic: true });
    return {
      ok: true,
      refreshed: {
        stale: false,
        report: { albums: [{ path: "eat.md", tracks: { state: "current", items: [], orphans: [] } }] },
      },
    };
  };
  modal.schemaTrackSyncState = { kind: "failed", moves: [], rewrites: [] };
  await modal.schemaRetryTrackSync();
  assert.equal(syncs, 1);
  assert.equal(mutations, 0, "Retry sync never replays the schema mutation");
  assert.equal(modal.schemaTrackSyncState.kind, "refreshed");

  const movedTo = { path: "eat/tracks/status/loved/to_try.md" };
  const followed = [];
  const matchingLeaf = {
    view: { file: { path: "eat/tracks/status/to_try.md" } },
    openFile: async (file) => followed.push(file.path),
  };
  const otherLeaf = {
    view: { file: { path: "eat/tracks/status/skip.md" } },
    openFile: async (file) => followed.push("wrong:" + file.path),
  };
  plugin.app.workspace.getLeavesOfType = () => [matchingLeaf, otherLeaf];
  plugin.app.vault.getAbstractFileByPath = (path) => path === movedTo.path ? movedTo : null;
  await modal.schemaFollowMovedTrackPages([{
    from: "eat/tracks/status/to_try.md",
    to: movedTo.path,
  }]);
  assert.deepEqual(followed, [movedTo.path]);

  TestNotice.messages.length = 0;
  let repainted = false;
  modal.paintSchemaCard = () => { repainted = true; };
  modal.schemaTrackSyncState = { kind: "failed" };
  plugin.albumSchemaCardModal = null;
  modal.schemaAnnounceTrackSyncOutcome();
  assert.equal(repainted, false);
  assert.deepEqual(TestNotice.messages, ["Saved · tracks could not refresh"]);
  modal.close();
});

test("a successful schema apply requests album sync for its track consequence", async () => {
  const { plugin, modal } = openCard();
  const calls = [];
  modal.session = {
    getState: () => ({ status: "browsing", canApply: true }),
    noteGenerationChanged: () => {},
    apply: async () => ({
      ok: true,
      changed: true,
      report: {
        tracks: [{
          moves: [{ from: "eat/tracks/status/to_try.md", to: "eat/tracks/status/skip/to_try.md" }],
          rewrites: ["eat/tracks/status/skip.md"],
        }],
      },
    }),
  };
  plugin.apiAlbumSync = async (options) => {
    calls.push(options);
    return {
      ok: true,
      refreshed: {
        stale: false,
        report: {
          albums: [{
            path: "eat.md",
            tracks: {
              state: "current",
              items: [],
              orphans: [],
            },
          }],
        },
      },
    };
  };
  plugin.albumSyncTrailing = true;
  plugin.albumSyncDebounceTimer = 99;
  plugin.albumClearTimeout = () => { plugin.albumSyncDebounceTimer = null; };
  plugin.albumSetTimeout = (fn) => { fn(); return 1; };
  plugin.albumCancelPendingSync = function albumCancelPendingSync() {
    this.albumSyncTrailing = false;
    this.albumClearTimeout(this.albumSyncDebounceTimer);
    this.albumSyncDebounceTimer = null;
  };
  plugin.albumUpdateOwnPaths = new Set();
  plugin.albumUpdateOwnPathsStore = function albumUpdateOwnPathsStore() {
    if (!(this.albumUpdateOwnPaths instanceof Set)) this.albumUpdateOwnPaths = new Set();
    return this.albumUpdateOwnPaths;
  };
  const result = await modal.schemaApplyCurrentPreview();
  assert.equal(result.changed, true);
  assert.deepEqual(calls, [{ automatic: true }]);
  assert.equal(modal.schemaTrackSyncState.kind, "refreshed");
  assert.equal(plugin.albumSyncTrailing, false, "follow-through consumes the apply's trailing sync");
  assert.equal(plugin.albumSyncDebounceTimer, null);
  assert.equal(plugin.albumUpdateOwnPaths.has("eat.md"), false);
  modal.close();
});

test("a schema apply with no track moves still runs one follow-through sync", async () => {
  const { plugin, modal } = openCard();
  const calls = [];
  modal.session = {
    getState: () => ({ status: "browsing", canApply: true }),
    noteGenerationChanged: () => {},
    apply: async () => ({ ok: true, changed: true, report: { tracks: [] } }),
  };
  plugin.apiAlbumSync = async (options) => {
    calls.push(options);
    return {
      ok: false,
      error: { code: "sync-refused" },
      report: {
        ok: false,
        changed: ["eat/tracks/status/loved.md"],
        albums: [{
          path: "eat.md",
          tracks: { state: "current", items: [], orphans: [] },
        }],
      },
      refreshed: {
        stale: false,
        unavailable: false,
        report: {
          albums: [{
            path: "eat.md",
            tracks: { state: "current", items: [], orphans: [] },
          }],
        },
      },
    };
  };
  plugin.albumCancelPendingSync = function albumCancelPendingSync() {};
  plugin.albumSetTimeout = (fn) => { fn(); return 1; };
  plugin.albumUpdateOwnPaths = new Set();
  plugin.albumUpdateOwnPathsStore = function albumUpdateOwnPathsStore() {
    if (!(this.albumUpdateOwnPaths instanceof Set)) this.albumUpdateOwnPaths = new Set();
    return this.albumUpdateOwnPaths;
  };
  await modal.schemaApplyCurrentPreview();
  assert.deepEqual(calls, [{ automatic: true }]);
  assert.equal(modal.schemaTrackSyncState.kind, "refreshed");
  modal.close();
});

test("selection and session paints keep body and stage input nodes", async () => {
  const { modal, plugin } = openCard();
  const field = modal.contentEl.querySelector('[data-target-key="field:status"]');
  assert.ok(field);
  modal.schemaSelect("choice:status:to_try");
  assert.equal(modal.contentEl.querySelector('[data-target-key="field:status"]'), field,
    "select paint does not rebuild the field row");
  assert.equal(field.classList.contains("is-selected"), false);
  const choice = modal.contentEl.querySelector('[data-target-key="choice:status:to_try"]');
  assert.equal(choice.getAttribute("aria-current"), "true");

  modal.schemaStage("field", "field:status");
  const input = modal.schemaInput("fieldLabel");
  assert.ok(input);
  input.value = "Status v2";
  input.setSelectionRange(4, 4, "forward");
  input.dispatchEvent({ type: "input" });
  assert.equal(modal.schemaInput("fieldLabel"), input, "typing does not replace the stage input");
  modal.schemaAlbumState(plugin.albumReportState());
  assert.equal(modal.schemaInput("fieldLabel"), input, "report paint keeps the same input node");
  assert.equal(input.selectionStart, 4);
  modal.schemaComposing = true;
  modal.paintSchemaCard("stage");
  assert.equal(modal.schemaInput("fieldLabel"), input, "composition skips stage rebuild");
  modal.schemaComposing = false;
  await pause(350);
  assert.equal(modal.schemaInput("fieldLabel"), input, "preview session paint keeps the input");
  assert.equal(modal.session.getState().canApply, true);
  modal.close();
});

test("Enter latches a pending preview and applies when that revision succeeds", async () => {
  const { modal, plugin } = openCard();
  const previews = [];
  let applies = 0;
  plugin.apiAlbumUpdatePreview = async (_stem, text) => new Promise((resolve) => previews.push({ request: JSON.parse(text), resolve }));
  plugin.apiAlbumUpdateApply = async () => {
    applies += 1;
    return { ok: true, report: { ok: true, changed: false } };
  };
  modal.schemaStage("field", "field:status");
  const input = modal.schemaInput("fieldLabel");
  input.value = "Latched";
  input.dispatchEvent({ type: "input" });
  await pause(300);
  assert.equal(previews.length, 1);
  assert.equal(modal.session.getState().status, "preview-pending");
  input.dispatchEvent({ type: "keydown", key: "Enter", preventDefault() {} });
  await pause(0);
  assert.equal(applies, 0);
  assert.equal(modal.schemaEnterLatch?.revision, modal.session.getState().revision);
  assert.match(modal.contentEl.querySelector(".bob-album-schema-dialog")?.textContent || "",
    /Saving as soon as bob confirms/);
  previews[0].resolve({ ok: true, report: { ok: true, consequence: "label updated", per_op: [] } });
  await pause(20);
  assert.equal(applies, 1, "the latched Enter applies once the current preview succeeds");
  assert.equal(modal.schemaEnterLatch, null);
  modal.close();
});

test("a further edit clears the Enter latch before a stale preview can apply", async () => {
  const { modal, plugin } = openCard();
  const previews = [];
  let applies = 0;
  plugin.apiAlbumUpdatePreview = async (_stem, text) => new Promise((resolve) => previews.push({ request: JSON.parse(text), resolve }));
  plugin.apiAlbumUpdateApply = async () => { applies += 1; return { ok: true, report: { ok: true, changed: false } }; };
  modal.schemaStage("field", "field:status");
  const type = (value) => {
    const input = modal.schemaInput("fieldLabel");
    input.value = value;
    input.dispatchEvent({ type: "input" });
  };
  type("First");
  await pause(300);
  modal.schemaInput("fieldLabel").dispatchEvent({ type: "keydown", key: "Enter", preventDefault() {} });
  const latchedRevision = modal.schemaEnterLatch?.revision;
  type("Second");
  assert.equal(modal.schemaEnterLatch, null, "typing clears the latch");
  previews[0].resolve({ ok: true, report: { ok: true, consequence: "first", per_op: [] } });
  await pause(20);
  assert.equal(applies, 0, "the superseded preview does not apply");
  assert.notEqual(modal.session.getState().revision, latchedRevision);
  modal.close();
});

function emojiApiFixture() {
  const rows = [
    { emoji: "🔖", name: "bookmark", alias: "bookmark", category: "Objects", keywords: ["mark", "saved"] },
    { emoji: "🔍", name: "magnifying glass tilted left", alias: "mag", category: "Objects", keywords: ["search"] },
    { emoji: "🚀", name: "rocket", alias: "rocket", category: "Travel & Places", keywords: ["space"] },
    { emoji: "👩🏽‍💻", name: "woman technologist medium skin tone", alias: "woman_technologist", category: "People & Body", keywords: ["computer"] },
    { emoji: "🇺🇳", name: "flag United Nations", alias: "flag_un", category: "Flags", keywords: ["flag"] },
    { emoji: "1️⃣", name: "keycap 1", alias: "one", category: "Symbols", keywords: ["keycap"] },
    { emoji: "🍕", name: "pizza", alias: "pizza", category: "Food & Drink", keywords: ["slice"] },
  ];
  const remembered = [];
  const calls = { browse: [], search: [], label: [] };
  const api = {
    version: 1,
    search(query, options = {}) {
      calls.search.push(String(query));
      const q = String(query || "").toLowerCase();
      return rows.filter((row) => `${row.name} ${row.alias} ${(row.keywords || []).join(" ")}`.toLowerCase().includes(q)).slice(0, options.limit || 30);
    },
    suggestForLabel(label) {
      calls.label.push(String(label || ""));
      return [rows[0], rows[1], rows[5]];
    },
    categories: () => ["Smileys & Emotion", "People & Body", "Animals & Nature", "Food & Drink", "Travel & Places", "Activities", "Objects", "Symbols", "Flags"],
    browse(category, options = {}) {
      calls.browse.push({ category, options });
      return rows.filter((row) => row.category === category);
    },
    recents: () => [rows[2]],
    remember(value) { remembered.push(value); return true; },
    info(glyph) { return rows.find((row) => row.emoji === glyph) || null; },
  };
  return { api, rows, remembered, calls };
}

test("Emoji Slot preserves graphemes and ports split_icon fixtures", () => {
  const fixtures = [
    ["✅ Done", { emoji: "✅", label: "Done" }],
    ["👩🏽‍💻 Dev", { emoji: "👩🏽‍💻", label: "Dev" }],
    ["🇺🇳 UN", { emoji: "🇺🇳", label: "UN" }],
    ["1️⃣ First", { emoji: "", label: "1️⃣ First" }],
    ["#️⃣ Tag", { emoji: "#️⃣", label: "Tag" }],
    ["🌱Seed", { emoji: "🌱", label: "Seed" }],
    ["★ Star", { emoji: "★", label: "Star" }],
    ["(x) Foo", { emoji: "(", label: "x) Foo" }],
    ["plain label", { emoji: "", label: "plain label" }],
    ["", { emoji: "", label: "" }],
  ];
  for (const [value, expected] of fixtures) assert.deepEqual(helpers.albumSchemaChoiceParts(value), expected, value);
  for (const glyph of ["👩🏽‍💻", "🇺🇳", "1️⃣", "#️⃣"]) {
    assert.deepEqual(helpers.albumEmojiSlotGraphemes(glyph), [glyph]);
    assert.equal(helpers.albumEmojiSlotIsEmojiGrapheme(glyph), true);
  }
  assert.equal(helpers.albumEmojiSlotIsDigitKeycap("1️⃣"), true);
  assert.equal(helpers.albumEmojiSlotIsEmojiGrapheme("rocket"), false);
});

test("Emoji Slot searches, browses, marks sibling duplicates, and Enter picks without saving the stage", () => {
  const { app, modal, plugin } = openCard();
  const fixture = emojiApiFixture();
  app.plugins = { plugins: { "bob-emoji": { api: fixture.api } } };
  let applies = 0;
  plugin.apiAlbumUpdateApply = async () => { applies += 1; return { ok: true, report: { ok: true, changed: false } }; };

  modal.schemaStage("choice-add", "add-choice:status");
  let well = modal.contentEl.querySelector("[data-emoji-well]");
  assert.ok(well, "the live bob-emoji v1 api builds a glyph well");
  well.click();
  let search = modal.contentEl.querySelector(".bob-emoji-slot-search");
  assert.equal(app.document.activeElement, search, "the panel search owns focus");
  assert.equal(modal.contentEl.querySelectorAll(".bob-emoji-slot-section-title")[0]?.textContent, "In your albums");
  assert.ok(modal.contentEl.querySelectorAll(".bob-emoji-slot-option").some((row) => row.querySelector(".bob-emoji-slot-duplicate-dot")),
    "an emoji used by a sibling has a duplicate dot");
  assert.equal(modal.contentEl.querySelectorAll("[data-emoji-category]").length, 9, "the empty query paints all category tabs");

  const food = modal.contentEl.querySelector('[data-emoji-category="Food & Drink"]');
  food.click();
  assert.ok(fixture.calls.browse.some((call) => call.category === "Food & Drink"));
  assert.ok(modal.contentEl.querySelectorAll("[data-emoji-option-index]").some((row) => row.textContent === "🍕pizza"));
  search = modal.contentEl.querySelector(".bob-emoji-slot-search");
  search.value = "rocket";
  search.dispatchEvent({ type: "input" });
  assert.equal(modal.contentEl.querySelectorAll("[data-emoji-option-index]").length, 1, "filter results repaint immediately");
  search.dispatchEvent({
    type: "keydown", key: "Enter",
    preventDefault() { this.defaultPrevented = true; }, stopPropagation() { this.propagationStopped = true; },
  });
  assert.deepEqual(modal.stage, { kind: "choice-add", targetKey: "add-choice:status" }, "picker Enter stays inside the stage");
  assert.equal(modal.schemaStageRead("choiceEmoji"), "🚀");
  assert.ok(fixture.remembered.includes("🚀"), "picks are sent to bob-emoji recents");
  assert.match(modal.contentEl.querySelector(".bob-emoji-slot-preview").textContent, /🚀/);
  assert.equal(applies, 0, "picking never applies the schema stage");
  assert.equal(modal.contentEl.querySelector(".bob-emoji-slot-panel").getAttribute("hidden"), "");

  well = modal.contentEl.querySelector("[data-emoji-well]");
  well.click();
  const tabEvent = { type: "keydown", key: "Tab", preventDefault() { this.defaultPrevented = true; }, stopPropagation() {} };
  modal.contentEl.querySelector(".bob-emoji-slot-search").dispatchEvent(tabEvent);
  assert.equal(tabEvent.defaultPrevented, undefined, "Tab closes without swallowing normal focus movement");
  assert.equal(modal.contentEl.querySelector(".bob-emoji-slot-panel").getAttribute("hidden"), "");
  modal.close();
});

test("Emoji Slot Escape closes the panel before the stage and direct pasted graphemes stay exact", () => {
  const { app, modal } = openCard();
  const fixture = emojiApiFixture();
  app.plugins = { plugins: { "bob-emoji": { api: fixture.api } } };
  modal.schemaStage("choice", "choice:status:to_try");
  modal.contentEl.querySelector("[data-emoji-well]").click();
  assert.equal(modal.schemaHandleEscape(), "stay");
  assert.ok(modal.stage, "the first Esc leaves the edit stage open");
  assert.equal(modal.contentEl.querySelector(".bob-emoji-slot-panel").getAttribute("hidden"), "");
  assert.equal(modal.schemaHandleEscape(), "stay");
  assert.equal(modal.stage, null, "the next Esc cancels the stage");

  modal.schemaStage("choice", "choice:status:to_try");
  for (const glyph of ["👩🏽‍💻", "🇺🇳", "1️⃣"]) {
    modal.contentEl.querySelector("[data-emoji-well]").click();
    const search = modal.contentEl.querySelector(".bob-emoji-slot-search");
    search.value = glyph;
    search.dispatchEvent({ type: "input" });
    assert.equal(modal.schemaStageRead("choiceEmoji"), glyph, `paste keeps ${glyph} byte-for-byte`);
  }
  assert.match(modal.contentEl.querySelector(".bob-emoji-slot-note").textContent,
    /leading digit keycap as label text/);
  modal.close();
});

test("every field-add initial choice gets an Emoji Slot and missing or v0 apis use the plain input", () => {
  const live = openCard();
  const fixture = emojiApiFixture();
  live.app.plugins = { plugins: { "bob-emoji": { api: fixture.api } } };
  live.modal.schemaStage("field-add", "add-field");
  setNewFieldKind(live.modal, "choices");
  assert.equal(live.modal.contentEl.querySelectorAll("[data-emoji-well]").length, 1);
  live.modal.schemaStageAddInitialChoice();
  assert.equal(live.modal.contentEl.querySelectorAll("[data-emoji-well]").length, 2,
    "dynamically added initial-choice rows use the shared component too");
  live.modal.close();

  for (const api of [null, { version: 0, search() {} }]) {
    const fallback = openCard();
    if (api) fallback.app.plugins = { plugins: { "bob-emoji": { api } } };
    fallback.modal.schemaStage("choice", "choice:status:to_try");
    const input = fallback.modal.contentEl.querySelector(".bob-emoji-slot-fallback");
    assert.ok(input);
    assert.match(input.getAttribute("placeholder"), /Enable Bob Emoji/);
    input.value = "👩🏽‍💻";
    input.dispatchEvent({ type: "input" });
    assert.equal(fallback.modal.schemaStageRead("choiceEmoji"), "👩🏽‍💻");
    fallback.modal.close();
  }
});

test("Emoji Slot result assembly handles full catalogs under the filter paint budget", () => {
  const catalog = Array.from({ length: 2500 }, (_, index) => ({
    emoji: String.fromCodePoint(0x1F300 + index), name: index % 2 ? "rocket trail" : "planet", alias: `row_${index}`, category: "Objects",
  }));
  const api = {
    categories: () => ["Objects"],
    search: () => catalog,
    suggestForLabel: () => [],
    browse: () => catalog,
    recents: () => [],
  };
  const started = performance.now();
  const result = helpers.albumEmojiSlotResultModel(api, { query: "rocket" });
  const elapsed = performance.now() - started;
  assert.ok(result.rows.length <= helpers.ALBUM_EMOJI_SLOT_RESULT_LIMIT);
  assert.ok(elapsed < 50, `filter model should stay below 50 ms (took ${elapsed.toFixed(2)} ms)`);
  assert.equal(helpers.albumEmojiSlotMoveHighlight(0, "ArrowDown", 40, 8), 8);
});

test("Emoji Slot Ctrl+N / Ctrl+P step one emoji at a time and wrap at the ends", () => {
  assert.equal(helpers.albumEmojiSlotMoveHighlight(7, "next", 11), 8, "next crosses a row");
  assert.equal(helpers.albumEmojiSlotMoveHighlight(10, "previous", 11), 9, "previous from the last row walks back one");
  assert.equal(helpers.albumEmojiSlotMoveHighlight(10, "next", 11), 0, "next on the last emoji wraps to the first");
  assert.equal(helpers.albumEmojiSlotMoveHighlight(0, "previous", 11), 10, "previous on the first emoji wraps to the last");
  assert.equal(helpers.albumEmojiSlotMoveHighlight(0, "ArrowDown", 40, 8), 8, "arrows still move by row");
  assert.equal(helpers.albumEmojiSlotMoveHighlight(2, "ArrowUp", 11), 0, "ArrowUp clamps at the top");
  assert.equal(helpers.albumEmojiSlotMoveHighlight(10, "ArrowRight", 11), 10, "ArrowRight clamps at the end");
  assert.equal(helpers.albumEmojiSlotMoveHighlight(0, "n", 11), 0, "raw n no longer moves a row");
  assert.equal(helpers.albumEmojiSlotMoveHighlight(0, "p", 11), 0, "raw p no longer moves a row");
});

test("Emoji Slot move-key alias matches the exact Ctrl chord only", () => {
  const moveKey = helpers.albumEmojiSlotMoveKey;
  assert.equal(moveKey({ key: "n", ctrlKey: true }), "next");
  assert.equal(moveKey({ key: "N", ctrlKey: true }), "next");
  assert.equal(moveKey({ key: "p", ctrlKey: true }), "previous");
  assert.equal(moveKey({ key: "P", ctrlKey: true }), "previous");
  assert.equal(moveKey({ key: "т", code: "KeyN", ctrlKey: true }), "next", "code covers non-QWERTY layouts");
  assert.equal(moveKey({ key: "ArrowDown" }), "ArrowDown");
  assert.equal(moveKey({ key: "ArrowUp", ctrlKey: true }), "ArrowUp", "arrows keep working with modifiers");
  for (const event of [
    { key: "n", ctrlKey: true, altKey: true },
    { key: "n", ctrlKey: true, metaKey: true },
    { key: "n", ctrlKey: true, shiftKey: true },
    { key: "p", ctrlKey: true, altKey: true },
    { key: "n" },
    { key: "Enter", ctrlKey: true },
  ]) {
    assert.equal(moveKey(event), null, `${JSON.stringify(event)} is not a move`);
  }
});

test("Emoji Slot Ctrl+N steps one emoji, Ctrl+P wraps to the last, and the highlight stays in view", () => {
  const { app, modal, plugin } = openCard();
  const fixture = emojiApiFixture();
  app.plugins = { plugins: { "bob-emoji": { api: fixture.api } } };
  let applies = 0;
  plugin.apiAlbumUpdateApply = async () => { applies += 1; return { ok: true, report: { ok: true, changed: false } }; };

  modal.schemaStage("choice-add", "add-choice:status");
  modal.contentEl.querySelector("[data-emoji-well]").click();
  const search = modal.contentEl.querySelector(".bob-emoji-slot-search");
  search.value = "a";
  search.dispatchEvent({ type: "input" });
  const options = () => modal.contentEl.querySelectorAll("[data-emoji-option-index]");
  assert.ok(options().length >= 3, "the query paints at least three options");
  const last = options().length - 1;
  const prefix = search.getAttribute("aria-activedescendant").replace(/-option-\d+$/, "");
  assert.match(search.getAttribute("aria-activedescendant"), /-option-0$/, "the highlight starts on the first emoji");

  const seen = [];
  const had = Object.prototype.hasOwnProperty.call(FakeNode.prototype, "scrollIntoView")
    ? FakeNode.prototype.scrollIntoView
    : undefined;
  FakeNode.prototype.scrollIntoView = function (scrollOptions) { seen.push({ node: this, options: scrollOptions }); };
  try {
    const step = {
      type: "keydown", key: "n", ctrlKey: true, code: "KeyN",
      preventDefault() { this.defaultPrevented = true; }, stopPropagation() {},
    };
    search.dispatchEvent(step);
    assert.equal(step.defaultPrevented, true, "the chord is consumed so the caret stays put");
    assert.equal(search.getAttribute("aria-activedescendant"), `${prefix}-option-1`);
    assert.equal(options()[1].getAttribute("aria-selected"), "true");
    assert.match(modal.contentEl.querySelector(".bob-emoji-slot-footer").textContent, /🔍/,
      "the footer names the newly highlighted emoji");
    assert.deepEqual(seen.map((call) => call.options), [{ block: "nearest" }],
      "the revealed option scrolls into view");
    assert.equal(seen[0].node.getAttribute("data-emoji-option-index"), "1");

    search.dispatchEvent({
      type: "keydown", key: "p", ctrlKey: true, code: "KeyP",
      preventDefault() { this.defaultPrevented = true; }, stopPropagation() {},
    });
    assert.equal(search.getAttribute("aria-activedescendant"), `${prefix}-option-0`);
    search.dispatchEvent({
      type: "keydown", key: "p", ctrlKey: true, code: "KeyP",
      preventDefault() { this.defaultPrevented = true; }, stopPropagation() {},
    });
    assert.equal(search.getAttribute("aria-activedescendant"), `${prefix}-option-${last}`,
      "Ctrl+P on the first option wraps to the last");
    assert.ok(modal.stage, "the stage stays open");
    assert.equal(applies, 0, "stepping never stages or applies");

    seen.length = 0;
    search.dispatchEvent({ type: "input" });
    assert.equal(seen.length, 0, "typing repaints without scrolling");
  } finally {
    if (had === undefined) delete FakeNode.prototype.scrollIntoView;
    else FakeNode.prototype.scrollIntoView = had;
  }
  modal.close();
});

test("lock wait paints the pending line and Esc stops without closing", () => {
  const { modal } = openCard();
  let stopped = 0;
  const waitingState = {
    status: "applying",
    busy: true,
    canApply: false,
    lockWait: { since: 0, elapsedMs: 42000, attempts: 3, stopping: false },
    lockNotice: null,
    preview: { ok: true, consequence: "add choice", per_op: [] },
    draftOps: [{ op: "choice.add" }],
    refusal: null,
  };
  const stoppedState = {
    status: "preview-ready",
    canApply: true,
    busy: false,
    lockWait: null,
    lockNotice: { message: "Stopped waiting for another Bob vault maintenance run.", hint: "Nothing was written. Press Enter to try again." },
    preview: { ok: true, consequence: "add choice", per_op: [] },
    draftOps: [{ op: "choice.add" }],
    refusal: null,
  };
  modal.session.getState = () => modal.sessionState;
  modal.session.stopWaiting = () => {
    stopped += 1;
    modal.sessionState = stoppedState;
    return modal.sessionState;
  };
  modal.sessionState = waitingState;
  modal.paintSchemaCard("session");
  const status = modal.contentEl.querySelector("[data-schema-region='status']")
    || modal.contentEl.querySelector(".bob-album-schema-status");
  assert.match(status.textContent, /Waiting for another Bob vault maintenance run… 42s/);
  assert.match(status.textContent, /Esc stops waiting/);
  assert.equal(status.classList.contains("is-previewing"), true);
  assert.equal(modal.schemaHandleEscape(), "stay");
  assert.equal(stopped, 1);
  assert.ok(modal.contentEl.querySelector(".bob-album-schema-dialog"), "the card stays open");
  modal.sessionState = {
    ...modal.sessionState,
    status: "preview-ready",
    canApply: true,
    busy: false,
    lockWait: null,
    lockNotice: { message: "Stopped waiting for another Bob vault maintenance run.", hint: "Nothing was written. Press Enter to try again." },
    preview: { ok: true, consequence: "add choice", per_op: [] },
    draftOps: [{ op: "choice.add" }],
  };
  modal.paintSchemaCard("session");
  const notice = modal.contentEl.querySelector(".bob-album-schema-status");
  assert.match(notice.textContent, /Stopped waiting/);
  assert.match(notice.textContent, /Nothing was written/);
  assert.equal(notice.textContent.includes("Preview again"), false);
  const hints = helpers.albumSchemaCardHintItems(modal.schemaModel, {
    editable: true, fresh: true, state: modal.sessionState,
  });
  assert.ok(hints.some((item) => item.action === "apply" && item.enabled !== false));
  const actions = helpers.albumSchemaCardAllActions(modal.schemaModel, {
    fresh: true, state: modal.sessionState,
  });
  assert.equal(actions.some((item) => item.action === "preview"), false);
  modal.close();
});

test("Emoji Slot hint teaches the gesture and follows open, pick, and clear", () => {
  const { app, modal } = openCard();
  const fixture = emojiApiFixture();
  app.plugins = { plugins: { "bob-emoji": { api: fixture.api } } };
  const hintVisible = (root) => {
    const hint = root.querySelector(".bob-emoji-slot-hint");
    return Boolean(hint) && hint.getAttribute("hidden") === null;
  };

  modal.schemaStage("choice-add", "add-choice:status");
  let well = modal.contentEl.querySelector("[data-emoji-well]");
  assert.ok(well, "choice-add builds a glyph well");
  assert.equal(well.getAttribute("title"), "Choose an emoji: click, or Tab here and type to search");
  assert.ok(hintVisible(modal.contentEl), "an empty, enabled, closed slot shows its hint");
  assert.match(modal.contentEl.querySelector(".bob-emoji-slot-hint").textContent, /Tab/);

  well.click();
  assert.equal(hintVisible(modal.contentEl), false, "the hint hides while the panel is open");

  const search = modal.contentEl.querySelector(".bob-emoji-slot-search");
  search.value = "rocket";
  search.dispatchEvent({ type: "input" });
  search.dispatchEvent({
    type: "keydown", key: "Enter",
    preventDefault() { this.defaultPrevented = true; }, stopPropagation() {},
  });
  assert.equal(modal.schemaStageRead("choiceEmoji"), "🚀");
  assert.equal(hintVisible(modal.contentEl), false, "the hint stays hidden after a pick");

  well = modal.contentEl.querySelector("[data-emoji-well]");
  well.click();
  assert.equal(hintVisible(modal.contentEl), false, "a filled slot keeps the hint hidden while open");
  const reopened = modal.contentEl.querySelector(".bob-emoji-slot-search");
  reopened.value = "";
  reopened.dispatchEvent({
    type: "keydown", key: "Backspace",
    preventDefault() { this.defaultPrevented = true; }, stopPropagation() {},
  });
  assert.equal(modal.schemaStageRead("choiceEmoji"), "");
  assert.ok(hintVisible(modal.contentEl), "Backspace clearing the glyph brings the hint back");
  modal.close();

  const filled = openCard();
  filled.app.plugins = { plugins: { "bob-emoji": { api: emojiApiFixture().api } } };
  filled.modal.schemaStage("choice", "choice:status:to_try");
  const filledWell = filled.modal.contentEl.querySelector("[data-emoji-well]");
  assert.ok(filledWell, "the choice edit stage builds a glyph well");
  assert.equal(filledWell.getAttribute("title"), "Choose an emoji: click, or Tab here and type to search");
  assert.equal(hintVisible(filled.modal.contentEl), false, "a pre-filled glyph hides the hint");
  filled.modal.close();
});

test("every field-add initial choice shows the hint until its glyph is set", () => {
  const live = openCard();
  live.app.plugins = { plugins: { "bob-emoji": { api: emojiApiFixture().api } } };
  live.modal.schemaStage("field-add", "add-field");
  setNewFieldKind(live.modal, "choices");
  const hints = () => live.modal.contentEl.querySelectorAll(".bob-emoji-slot-hint")
    .filter((node) => node.getAttribute("hidden") === null);
  assert.equal(hints().length, 1, "the first initial choice shows its hint");
  live.modal.schemaStageAddInitialChoice();
  assert.equal(hints().length, 2, "a dynamically added initial choice shows its hint too");
  live.modal.close();
});

test("close-key predicate accepts q/Q/Ctrl+[ and rejects modifiers/composition", () => {
  const { bobCardCloseKey, bobCardTypesText } = helpers;
  assert.equal(bobCardCloseKey({ key: "q" }), "q");
  assert.equal(bobCardCloseKey({ key: "Q", shiftKey: true }), "q");
  assert.equal(bobCardCloseKey({ key: "[", ctrlKey: true, code: "BracketLeft" }), "ctrl-bracket");
  assert.equal(bobCardCloseKey({ key: "[", ctrlKey: true }), "ctrl-bracket");
  assert.equal(bobCardCloseKey({ key: "Escape" }), "escape");
  assert.equal(bobCardCloseKey({ key: "q", ctrlKey: true }), null);
  assert.equal(bobCardCloseKey({ key: "q", metaKey: true }), null);
  assert.equal(bobCardCloseKey({ key: "q", altKey: true }), null);
  assert.equal(bobCardCloseKey({ key: "[", ctrlKey: true, shiftKey: true }), null);
  assert.equal(bobCardCloseKey({ key: "[", ctrlKey: true, altKey: true }), null);
  assert.equal(bobCardCloseKey({ key: "[", metaKey: true, ctrlKey: true }), null);
  assert.equal(bobCardCloseKey({ key: "[", ctrlKey: true, code: "KeyA" }), "ctrl-bracket");
  assert.equal(bobCardCloseKey({ key: "q", isComposing: true }), null);
  assert.equal(bobCardCloseKey({ key: "q", keyCode: 229 }), null);
  assert.equal(bobCardCloseKey({ key: "a" }), null);
  assert.equal(bobCardCloseKey({ key: "Enter" }), null);
  const { doc } = fixture();
  const panel = doc.createElement("div");
  const outside = doc.createElement("div");
  assert.equal(bobCardTypesText({ target: outside }, panel), false, "target outside the panel is not text");
});

test("q and Ctrl+[ close from the editor behind the modal and are consumed", () => {
  const { modal, app } = openCard();
  const doc = app.document;
  let closed = 0;
  const origClose = modal.close.bind(modal);
  modal.close = () => { closed += 1; return origClose(); };
  const outside = doc.createElement("div");
  for (const event of [{ key: "q", target: outside }, { key: "[", ctrlKey: true, code: "BracketLeft", target: outside }]) {
    const payload = {
      ...event,
      preventDefault() { this.defaultPrevented = true; },
      stopPropagation() {},
    };
    modal.schemaOnKeyDown(payload);
    assert.equal(payload.defaultPrevented, true, `${event.key} from the editor is consumed`);
  }
  assert.equal(closed, 2, "both keys close like Esc from outside the card");
  modal.close = origClose;
  try { modal.close(); } catch (_) {}
});

test("q types in a stage input while Ctrl+[ cancels the stage then closes", () => {
  const { modal } = openCard();
  modal.schemaStage("field", "field:status");
  assert.ok(modal.stage, "stage opens");
  const input = modal.schemaInput("fieldLabel");
  assert.ok(input, "stage has an input");
  const typed = {
    key: "q", target: input,
    preventDefault() { this.defaultPrevented = true; }, stopPropagation() {},
  };
  modal.schemaOnKeyDown(typed);
  assert.equal(typed.defaultPrevented, undefined, "q in an input is not consumed");
  assert.ok(modal.stage, "the stage stays open");
  const bracket = {
    key: "[", ctrlKey: true, code: "BracketLeft", target: input,
    preventDefault() { this.defaultPrevented = true; }, stopPropagation() {},
  };
  modal.schemaOnKeyDown(bracket);
  assert.equal(bracket.defaultPrevented, true, "Ctrl+[ in an input is consumed");
  assert.equal(modal.stage, null, "Ctrl+[ cancels the stage and the card stays");
  assert.ok(modal.session, "the card stays open after cancelling the stage");
  const closer = {
    key: "[", ctrlKey: true, code: "BracketLeft", target: modal.contentEl,
    preventDefault() { this.defaultPrevented = true; }, stopPropagation() {},
  };
  let closed = false;
  const origClose = modal.close.bind(modal);
  modal.close = () => { closed = true; return origClose(); };
  modal.schemaOnKeyDown(closer);
  assert.equal(closed, true, "a second Ctrl+[ closes from browsing");
  modal.close = origClose;
  try { modal.close(); } catch (_) {}
});

test("q and Ctrl+[ leave hint mode without picking a gap", () => {
  const { modal } = openCard();
  modal.selectedKey = "choice:status:skip";
  assert.equal(modal.schemaArrangeEnterHintMode(), true);
  assert.ok(modal.schemaHintMode, "hint mode opens");
  const labels = modal.schemaHintMode.labels.slice();
  const qEvent = {
    key: "q", target: modal.contentEl,
    preventDefault() { this.defaultPrevented = true; }, stopPropagation() {},
  };
  modal.schemaOnKeyDown(qEvent);
  assert.equal(modal.schemaHintMode, null, "q leaves hint mode");
  assert.equal(modal.session.getState().draftOps.length, 0, "leaving hint mode picks no gap");
  modal.selectedKey = "choice:status:skip";
  assert.equal(modal.schemaArrangeEnterHintMode(), true);
  const bracketEvent = {
    key: "[", ctrlKey: true, code: "BracketLeft", target: modal.contentEl,
    preventDefault() { this.defaultPrevented = true; }, stopPropagation() {},
  };
  modal.schemaOnKeyDown(bracketEvent);
  assert.equal(modal.schemaHintMode, null, "Ctrl+[ leaves hint mode");
  assert.deepEqual(modal.schemaHintMode, null);
  assert.ok(!labels.includes("q"), "no gap badge is q");
  modal.close();
});

test("close keys follow Esc through pending moves, All actions, drag, and applying", () => {
  const { modal } = openCard();
  modal.selectedKey = "choice:status:skip";
  modal.schemaArrangeNudge(-1, {});
  assert.equal(modal.schemaArrangeDirty(), true);
  modal.schemaBackOut({ preventDefault() {}, stopPropagation() {} });
  assert.equal(modal.schemaArrangeDirty(), false, "q/Ctrl+[ revert pending moves like Esc");
  modal.schemaMoreOpen = true;
  modal.schemaBackOut({ preventDefault() {}, stopPropagation() {} });
  assert.equal(modal.schemaMoreOpen, false, "an open All actions list closes first");
  assert.ok(modal.session, "the card stays open");
  modal.schemaDrag = { session: {}, active: true };
  modal.schemaDragActive = () => true;
  modal.schemaDragFinish = () => { modal.schemaDrag = null; return true; };
  modal.schemaBackOut({ preventDefault() {}, stopPropagation() {} });
  assert.equal(modal.schemaDrag, null, "a drag cancels like Esc");
  modal.sessionState = { ...(modal.sessionState || {}), status: "applying" };
  let closed = false;
  const origClose = modal.close.bind(modal);
  modal.close = () => { closed = true; };
  modal.schemaBackOut({ preventDefault() {}, stopPropagation() {} });
  assert.equal(closed, false, "applying ignores the keys exactly like Esc");
  modal.close = origClose;
  modal.sessionState = modal.session?.getState?.() || modal.sessionState;
  modal.close();
});

test("scope handler passes unrelated keys through and unregisters on close", () => {
  const { modal } = openCard();
  modal.close();
  const { app, plugin, state, model } = (() => { const f = openCard(); f.modal.close(); return f; })();
  const fresh = plugin.openAlbumSchemaCard(model, "eat.md").modal;
  const calls = [];
  fresh.scope = {
    register: (m, k, fn) => { calls.push(fn); return 7; },
    unregister: (ref) => { calls.push(["unregister", ref]); },
  };
  fresh.close();
  const reopened = plugin.openAlbumSchemaCard(model, "eat.md").modal;
  reopened.scope = fresh.scope;
  reopened.close();
  const second = plugin.openAlbumSchemaCard(model, "eat.md").modal;
  second.scope = {
    register: (m, k, fn) => { second.__captured = fn; return 9; },
    unregister: (ref) => { second.__unregistered = ref; },
  };
  second.open();
  assert.equal(typeof second.__captured, "function", "the scope handler is registered on open");
  for (const key of ["j", "a", "Enter"]) {
    const event = { key, target: second.contentEl, preventDefault() { this.touched = true; }, stopPropagation() {} };
    assert.equal(second.__captured(event), true, `${key} passes through untouched`);
    assert.equal(event.touched, undefined);
  }
  second.close();
  assert.equal(second.__unregistered, 9, "onClose unregisters the handler");
  try { fresh.close(); } catch (_) {}
  try { reopened.close(); } catch (_) {}
});

test("Emoji Slot search types q while Ctrl+[ closes only the picker", () => {
  const { modal } = openCard();
  const fixtureApi = emojiApiFixture().api;
  modal.app.plugins = { plugins: { "bob-emoji": { api: fixtureApi } } };
  modal.schemaStage("choice", "choice:status:to_try");
  const well = modal.contentEl.querySelector("[data-emoji-well]");
  assert.ok(well, "stage has an emoji well");
  well.click();
  const search = modal.contentEl.querySelector(".bob-emoji-slot-search");
  assert.ok(search, "the picker opens with a search input");
  const typed = {
    key: "q", target: search,
    preventDefault() { this.defaultPrevented = true; }, stopPropagation() {},
  };
  modal.schemaOnKeyDown(typed);
  assert.equal(typed.defaultPrevented, undefined, "q in the search types");
  assert.ok(modal.schemaEmojiSlotActive?.isOpen, "the picker stays open");
  const bracket = {
    key: "[", ctrlKey: true, code: "BracketLeft", target: search,
    preventDefault() { this.defaultPrevented = true; }, stopPropagation() {},
  };
  modal.schemaOnKeyDown(bracket);
  assert.equal(modal.schemaEmojiSlotActive, null, "Ctrl+[ closes only the panel");
  assert.ok(modal.stage, "the stage stays open");
  modal.close();
});

test("choice rule ops omit empty set and require keys", () => {
  const model = { fields: [
    { key: "area", kind: "area" },
    { key: "place", kind: "text" },
    { key: "score", kind: "number" },
  ] };
  const setOnly = helpers.albumSchemaRuleOps([{ mode: "set", field: "area", value: "[[mind]]" }], model);
  assert.deepEqual(setOnly, { set: { area: "[[mind]]" } });
  assert.equal("require" in setOnly, false);
  const requireOnly = helpers.albumSchemaRuleOps([{ mode: "require", field: "place", value: "" }], model);
  assert.deepEqual(requireOnly, { require: ["place"] });
  assert.equal("set" in requireOnly, false);
  const both = helpers.albumSchemaRuleOps([
    { mode: "set", field: "score", value: "3" },
    { mode: "require", field: "place", value: "" },
  ], model);
  assert.deepEqual(both, { set: { score: 3 }, require: ["place"] });
  assert.equal(helpers.albumSchemaRuleOps([], model), null);
  assert.deepEqual(helpers.albumSchemaRuleCanonical({ set: { b: 1, a: 2 }, require: [] }), { set: { a: 2, b: 1 } });
  assert.deepEqual(helpers.albumSchemaRuleCanonical({ set: {}, require: ["place"] }), { require: ["place"] });
  assert.equal(helpers.albumSchemaRuleCanonical({ set: {}, require: [] }), null);
  assert.equal(helpers.albumAreaWikilink({ link: "body" }), "[[body]]");
  assert.equal(helpers.albumAreaWikilink({ link: "[[body]]" }), "[[body]]");
  assert.equal(helpers.albumAreaWikilink({ stem: "mind" }), "[[mind]]");
  const rows = helpers.albumSchemaRuleAreaChoices({ areas: [
    { path: "unfiled.md", stem: "unfiled", link: "unfiled", title: "Unfiled", parent: null, depth: null, hue: "gray" },
    { path: "body.md", stem: "body", link: "body", title: "Body", parent: "root.md", depth: 1, hue: "blue" },
    { path: "body/health.md", stem: "health", link: "health", title: "Health", parent: "body.md", depth: 2, hue: "orange" },
    { path: "inbox.md", stem: "inbox", link: "inbox", title: "Inbox", parent: "root.md", depth: 1, hue: "gray" },
    { path: "inbox/old.md", stem: "old", link: "old", title: "Old", parent: "inbox.md", depth: 2, hue: "gray" },
  ] });
  assert.deepEqual(rows.map((row) => row.value), ["[[body]]", "[[health]]", "[[unfiled]]"]);
  assert.deepEqual(rows[1].ancestorLabels, ["Body"]);
});

test("r seeds a rule row when the choice has none, and rule-add queues a preview", async () => {
  const { modal } = openRulesCard();
  await pause(0);
  const previews = [];
  const original = modal.schemaQueueStagePreview.bind(modal);
  modal.schemaQueueStagePreview = function (...args) {
    previews.push(args);
    return original(...args);
  };
  modal.schemaSelect("choice:cuisine:pizza");
  const event = { key: "r", preventDefault() { this.defaultPrevented = true; } };
  modal.schemaOnKeyDown(event);
  assert.equal(event.defaultPrevented, true);
  assert.ok(modal.schemaInput("ruleMode0"), "r seeds the first rule row");
  assert.equal(previews.some((args) => args[0] === false), true, "rule-add queues a dry-run preview");
  modal.close();
});

test("plain-browsing close hint reads esc/q", () => {
  const { model } = openCard();
  const items = helpers.albumSchemaCardHintItems(model, { editable: true, fresh: true, state: {}, stage: null });
  const close = items.find((item) => item.label === "close");
  assert.ok(close, "a close chip exists");
  assert.equal(close.keys, "esc/q");
});

test("walk field pill reads groups walk and stays off other fields", () => {
  const { model } = openCard({ walk_by: "status" });
  assert.equal(model.walkBy, "status");
  const card = helpers.albumSchemaCardBuildEl(model, { editable: true, selectedKey: "stats", handlers: {} }, makeDoc());
  const pills = card.querySelectorAll(".bob-album-schema-pill").map((node) => node.textContent);
  assert.ok(pills.includes("groups walk"), "the walk field carries the pill");
  assert.equal(pills.filter((text) => text === "groups walk").length, 1);
  const walkPill = card.querySelectorAll(".bob-album-schema-pill").find((node) => node.textContent === "groups walk");
  assert.ok(walkPill.classList.contains("is-walk"));
  assert.ok(pills.includes("walks records"), "the landed w-gesture pill names the same walk field");
});
