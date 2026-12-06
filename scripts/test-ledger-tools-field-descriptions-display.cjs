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
    this.value = "";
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
  matches(selector) {
    return String(selector).split(",").some((part) => {
      const value = part.trim();
      const cls = /^\.([\w-]+)$/.exec(value);
      const tag = /^[a-z][\w-]*$/i.exec(value);
      const attr = /^\[([\w-]+)(?:="([^"]*)")?\]$/.exec(value);
      return Boolean((cls && this.classList.contains(cls[1])) || (tag && this.tagName === tag[0].toUpperCase()) ||
        (attr && this.attrs.has(attr[1]) && (attr[2] === undefined || this.getAttribute(attr[1]) === attr[2])));
    });
  }
  closest(selector) { let node = this; while (node) { if (node.nodeType === 1 && node.matches(selector)) return node; node = node.parentNode; } return null; }
}

function makeDoc() {
  return {
    activeElement: null,
    createElement(tag) { return new FakeNode(tag, this); },
    createTextNode(text) { return new FakeNode("", this, String(text)); },
  };
}

function findByClass(root, cls) {
  return root.querySelectorAll(`.${cls}`);
}

test("field rule element carries a stable id for described-by wiring", () => {
  const doc = makeDoc();
  const rule = helpers.recordCardFieldRuleEl(doc, "The town it is in.");
  assert.ok(rule);
  assert.equal(rule.getAttribute("id"), "bob-record-card-field-rule");
  assert.equal(helpers.recordCardFieldRuleEl(doc, "   "), null, "blank stays absent");
  assert.equal(helpers.recordCardFieldDescriptionText("  folded   text  "), "folded text");
  assert.equal(helpers.recordCardFieldDescriptionText("a\nb"), null, "multiline stays absent");
  assert.equal(helpers.recordCardFieldDescriptionText(42), null);
});

test("choices stage wires the rule id onto the filter and the listbox", () => {
  const doc = makeDoc();
  const host = doc.createElement("div");
  helpers.recordCardPaintChoices(host, [], { filter: "", fieldRule: "The town it is in." }, doc);
  const rule = findByClass(host, "bob-record-card-field-rule")[0];
  assert.ok(rule, "rule paints");
  assert.equal(rule.getAttribute("id"), "bob-record-card-field-rule");
  const filter = host.querySelector("[data-record-input]");
  assert.equal(filter.getAttribute("aria-describedby"), "bob-record-card-field-rule");
  const list = findByClass(host, "bob-record-card-choice-list")[0];
  assert.equal(list.getAttribute("aria-describedby"), "bob-record-card-field-rule");
  assert.equal(list.getAttribute("role"), "listbox");
});

test("choices stage without a rule wires nothing", () => {
  const doc = makeDoc();
  const host = doc.createElement("div");
  helpers.recordCardPaintChoices(host, [], { filter: "" }, doc);
  assert.equal(findByClass(host, "bob-record-card-field-rule").length, 0);
  assert.equal(host.querySelector("[data-record-input]").getAttribute("aria-describedby"), null);
  assert.equal(findByClass(host, "bob-record-card-choice-list")[0].getAttribute("aria-describedby"), null);
});

test("typed stage wires the rule id onto its input", () => {
  const doc = makeDoc();
  const host = doc.createElement("div");
  const target = {
    key: "location", label: "Location", kind: "text",
    field: { key: "location", label: "Location", kind: "text", description: "The town it is in." },
  };
  const input = helpers.recordCardPaintTypedStage(doc, host, {
    kind: "text", target, fieldRule: "The town it is in.",
    draft: { text: "" }, preview: null, stageNote: "", softLine: null,
  });
  assert.ok(input);
  const rule = findByClass(host, "bob-record-card-field-rule")[0];
  assert.ok(rule);
  assert.equal(rule.getAttribute("id"), "bob-record-card-field-rule");
  assert.equal(input.getAttribute("aria-describedby"), "bob-record-card-field-rule");
  const hostile = helpers.recordCardFieldRuleEl(doc, "<img src=x onerror=alert(1)>");
  assert.equal(hostile.textContent, "<img src=x onerror=alert(1)>", "hostile text stays text");
});

test("record card rows carry the field sentence on labels, ghosts, and missing pills", () => {
  const doc = makeDoc();
  const described = {
    key: "location", label: "Location", required: false, walkBy: false, ghost: false,
    state: "set", field: { key: "location", label: "Location", description: "The town it is in." },
    row: { state: "valid", spans: [{ kind: "text", text: "Cranford" }] },
  };
  const row = helpers.recordCardPaintRow(doc, described, "location", {});
  const label = findByClass(row, "bob-record-card-label")[0];
  assert.equal(label.getAttribute("title"), "The town it is in.");
  assert.equal(label.getAttribute("aria-description"), "The town it is in.");

  const ghostTarget = { ...described, ghost: true, state: "none", label: "Visited" ,
    field: { key: "visited", label: "Visited", description: "The most recent day we went." } };
  const ghostHost = doc.createElement("div");
  const ghostRow = helpers.recordCardPaintRow(doc, ghostTarget, "", {});
  const ghost = findByClass(ghostRow, "bob-record-card-ghost")[0];
  assert.ok(ghost);
  assert.equal(ghost.getAttribute("title"), "The most recent day we went.");
  assert.equal(ghost.getAttribute("aria-label"), "Add Visited — The most recent day we went.");

  const missingTarget = { ...described, key: "location", label: "Location", state: "missing", required: true,
    field: { key: "location", label: "Location", description: "The town it is in." } };
  const missingRow = helpers.recordCardPaintRow(doc, missingTarget, "", {});
  const pill = findByClass(missingRow, "bob-record-card-missing")[0];
  assert.ok(pill);
  assert.equal(pill.getAttribute("title"), "Location is required — The town it is in.");

  const plain = helpers.recordCardPaintRow(doc,
    { ...described, field: { key: "location", label: "Location" } }, "", {});
  assert.equal(findByClass(plain, "bob-record-card-label")[0].getAttribute("title"), null,
    "undescribed labels carry no tooltip");
});

test("record sheet models carry the field sentence on rows and ghosts", () => {
  const textField = { key: "location", label: "Location", kind: "text", description: "The town it is in." };
  const valid = helpers.recordSheetValueModel(textField, "Cranford", { clock: { today: "2026-12-06" } });
  assert.equal(valid.description, "The town it is in.");
  const missing = helpers.recordSheetValueModel(
    { key: "location", label: "Location", kind: "text", required: true, description: "The town it is in." },
    "", { clock: { today: "2026-12-06" } });
  assert.equal(missing.state, "missing");
  assert.equal(missing.description, "The town it is in.");
  assert.equal(helpers.recordSheetFieldDescription({ description: "  folded   text  " }), "folded text");
  assert.equal(helpers.recordSheetFieldDescription({ description: "a\nb" }), null);
  assert.equal(helpers.recordSheetFieldDescription({}), null);
});

test("record sheet rows paint label, ghost, and missing tooltips", () => {
  const doc = makeDoc();
  const list = doc.createElement("dl");
  const row = {
    key: "location", label: "Location", kind: "text", state: "valid",
    description: "The town it is in.", spans: [{ kind: "text", text: "Cranford" }],
  };
  helpers.recordSheetRenderRow(list, row, {}, doc);
  const dt = findByClass(list, "bob-record-sheet-label")[0];
  assert.ok(dt);
  assert.equal(dt.getAttribute("title"), "The town it is in.");
  assert.equal(dt.getAttribute("aria-description"), "The town it is in.");

  const missingList = doc.createElement("dl");
  helpers.recordSheetRenderRow(missingList, { ...row, state: "missing" }, {}, doc);
  const pill = findByClass(missingList, "bob-record-sheet-missing")[0];
  assert.ok(pill);
  assert.equal(pill.getAttribute("title"), "Location is required — The town it is in.");

  const sheet = doc.createElement("section");
  helpers.recordSheetRenderGhosts(sheet, {
    ghosts: [{ key: "visited", label: "Visited", description: "The most recent day we went." }],
  }, {}, doc);
  const ghost = findByClass(sheet, "bob-record-sheet-ghost")[0];
  assert.ok(ghost);
  assert.equal(ghost.getAttribute("title"), "The most recent day we went.");
  assert.equal(ghost.getAttribute("aria-label"), "Add Visited — The most recent day we went.");

  const plainSheet = doc.createElement("section");
  helpers.recordSheetRenderGhosts(plainSheet, { ghosts: [{ key: "x", label: "X" }] }, {}, doc);
  assert.equal(findByClass(plainSheet, "bob-record-sheet-ghost")[0].getAttribute("title"), null);
});

test("track kicker crumb carries the field rule as its tooltip", () => {
  const plain = helpers.trackCardKickerParts({ albumTitle: "Eat", albumPath: "eat.md", fieldLabel: "Status" });
  assert.equal(plain.find((part) => part.text === "Status").tooltip, undefined);
  const described = helpers.trackCardKickerParts({
    albumTitle: "Eat", albumPath: "eat.md",
    fieldLabel: "Status", fieldDescription: "Whether we have eaten here yet.",
  });
  assert.equal(described.find((part) => part.text === "Status").tooltip,
    "Status — Whether we have eaten here yet.");
  assert.equal(
    helpers.trackCardFieldDescription(
      { record: { fields: { status: { label: "Status", description: "Whether we have eaten here yet." } } } },
      null, "status", false),
    "Whether we have eaten here yet.");
  assert.equal(helpers.trackCardFieldDescription({}, null, "status", false), null);
  assert.equal(helpers.trackCardFieldDescription(
    { record: { fields: { status: { label: "Status", description: "a\nb" } } } }, null, "status", false), null);
});

test("tracks cabinet field rows carry the field rule tooltip", () => {
  const entry = { fields: [{ key: "status", label: "Status", description: "Whether we have eaten here yet." }] };
  assert.equal(helpers.cabinetTracksFieldHoverTitle(entry, "status"),
    "Status — Whether we have eaten here yet.");
  assert.equal(helpers.cabinetTracksFieldHoverTitle({ fields: [] }, "status"), "");
  assert.equal(helpers.cabinetTracksFieldHoverTitle(entry, "missing"), "");
  const hostile = helpers.cabinetTracksFieldHoverTitle(
    { fields: [{ key: "status", label: "Status", description: "<b>bold</b>" }] }, "status");
  assert.equal(hostile, "Status — <b>bold</b>", "escaping happens at paint, not in the title string");
});

test("album schema cabinet paints the field second line and described chip tooltips", () => {
  const doc = makeDoc();
  const field = {
    key: "status", label: "Status", kindText: "choices",
    description: "Whether we have eaten here yet.",
    choices: [
      { value: "liked", label: "Liked", display: "Liked", description: "We would happily go back." },
      { value: "skip", label: "Skip", display: "Skip" },
    ],
  };
  const row = helpers.albumSchemaPaintField(doc, field, { state: {}, handlers: {} });
  assert.ok(row);
  const second = findByClass(row, "bob-album-schema-description")[0];
  assert.ok(second, "described fields gain a second line");
  assert.equal(second.textContent, "Whether we have eaten here yet.");
  assert.equal(second.getAttribute("title"), "Whether we have eaten here yet.");
  assert.equal(helpers.albumSchemaChoiceHoverTitle(field.choices[0]), "Open Liked track — We would happily go back.");
  assert.equal(helpers.albumSchemaChoiceHoverTitle(field.choices[1]), "Open Skip track");

  const plain = helpers.albumSchemaPaintField(doc,
    { key: "x", label: "X", choices: [] }, { state: {}, handlers: {} });
  assert.equal(findByClass(plain, "bob-album-schema-description").length, 0,
    "undescribed fields paint no second line");
});
