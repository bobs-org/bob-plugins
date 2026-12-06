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
function report(entry = album(), capabilities = []) {
  return helpers.albumIndexReport({
    schema_version: 1, ok: true, albums: [entry], catalogs: [], counts: {}, capabilities,
  });
}
function fixture(entry = album(), capabilities = []) {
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
  const state = { report: report(entry, capabilities), stale: false, refreshing: false, generation: 1, reportGeneration: 1 };
  plugin.albumReportState = () => state;
  plugin.albumHeaderActive = true;
  plugin.albumVaultGeneration = 1;
  return { app, doc, plugin, state };
}
const CAPABILITY = ["album_choice_descriptions_v1"];
const FIELD_CAPABILITY = ["album_choice_descriptions_v1", "album_field_descriptions_v1"];
function describedEntry() {
  return album({
    schema_fingerprint: "sha256:described",
    emoji: "🍽️", label: "Restaurant", noun: "restaurant", plural: "restaurants",
    records: 4, dated_notes: true, index_by: "status",
    fields: [{
      key: "status", label: "Status", kind: "choices", required: true, list: false, line: 12,
      description: "Climb Seed → Draft → Ready.",
      choices: [
        { value: "to_try", label: "🔖 To try", count: 11, description: "Somewhere we want to eat but have not been yet." },
        { value: "liked", label: "💚 Liked", count: 3, description: "We have eaten here and would happily go back." },
        { value: "skip", label: "Skip", count: 0 },
      ],
    }],
  });
}
function openCard(entry = describedEntry(), capabilities = CAPABILITY) {
  const { app, plugin, state } = fixture(entry, capabilities);
  plugin.apiAlbumUpdatePreview = async () => ({ ok: true, report: { ok: true, consequence: "preview", per_op: [] } });
  plugin.apiAlbumUpdateApply = async () => ({ ok: true, report: { ok: true, changed: false } });
  plugin.apiAlbumSubscribe = () => () => {};
  const model = helpers.albumHeaderModel(state.report, "eat.md", {
    sourcePath: "eat.md", metadataCache: app.metadataCache, vault: app.vault,
  });
  const modal = plugin.openAlbumSchemaCard(model, "eat.md").modal;
  return { app, plugin, state, model, modal };
}
function typeInto(modal, name, value) {
  const input = modal.schemaInput(name);
  assert.ok(input, `input ${name} exists`);
  input.value = value;
  input.dispatchEvent({ type: "input" });
  return input;
}

test("capability gates the Description inputs, marks, and chips", () => {
  const capable = openCard();
  assert.equal(helpers.albumSchemaDescriptionsCapable(capable.model), true);
  capable.modal.schemaStage("choice", "choice:status:to_try");
  assert.ok(capable.modal.schemaInput("choiceDescription"), "choice edit has a Description input");
  assert.ok(capable.modal.schemaInput("choiceDescription").value.includes("Somewhere we want"),
    "the input starts from the stored description");
  capable.modal.schemaCancelStage();
  capable.modal.schemaStage("choice-add", "add-choice:status");
  assert.ok(capable.modal.schemaInput("choiceDescription"), "choice-add has a Description input");
  capable.modal.schemaCancelStage();
  capable.modal.schemaStage("field", "field:status");
  assert.ok(capable.modal.schemaInput("fieldDescription"), "field edit has a Description input");
  assert.equal(capable.modal.schemaInput("fieldDescription").getAttribute("aria-label"), "Field description");
  assert.ok(capable.modal.schemaInput("fieldDescription").value.includes("Climb Seed"),
    "the rule starts from the stored field description");
  capable.modal.schemaCancelStage();
  capable.modal.schemaStage("field-add", "add-field");
  assert.equal(capable.modal.schemaInput("fieldDescription"), null,
    "Add field Description waits for album_field_descriptions_v1");
  capable.modal.close();

  const fields = openCard(describedEntry(), FIELD_CAPABILITY);
  assert.equal(helpers.albumSchemaFieldDescriptionsCapable(fields.model), true);
  fields.modal.schemaStage("field-add", "add-field");
  assert.ok(fields.modal.schemaInput("fieldDescription"), "Add field has a Description input");
  assert.equal(fields.modal.schemaInput("fieldDescription").getAttribute("aria-label"), "Field description");
  fields.modal.close();

  const legacy = openCard(describedEntry(), []);
  assert.equal(helpers.albumSchemaDescriptionsCapable(legacy.model), false);
  legacy.modal.schemaStage("choice", "choice:status:to_try");
  assert.equal(legacy.modal.schemaInput("choiceDescription"), null, "no Description input without the capability");
  legacy.modal.schemaCancelStage();
  legacy.modal.schemaStage("field", "field:status");
  assert.equal(legacy.modal.schemaInput("fieldDescription"), null, "no Description input without the capability");
  legacy.modal.close();
});

test("helpers normalize, list gaps, and validate descriptions", () => {
  assert.equal(helpers.albumSchemaChoiceDescription({ description: "  folded   text  " }), "folded text");
  assert.equal(helpers.albumSchemaChoiceDescription({ description: 42 }), null, "non-string is absent");
  assert.equal(helpers.albumSchemaChoiceDescription({ description: "a\nb" }), null, "multiline is absent");
  assert.equal(helpers.albumSchemaChoiceDescription({}), null);
  assert.equal(helpers.albumSchemaFieldDescription({ description: "Pick one." }), "Pick one.");

  const { model } = openCard();
  assert.deepEqual(
    helpers.albumSchemaUndescribedChoices(model).map((row) => row.value),
    ["skip"],
  );
  assert.equal(helpers.albumSchemaUndescribedCount(model), 1);
  assert.deepEqual(
    helpers.albumSchemaFirstUndescribed(model),
    { kind: "choice", fieldKey: "status", value: "skip", label: "Skip" },
  );

  const nearby = helpers.albumSchemaNearbyChoices(model.fields[0], "liked");
  assert.equal(nearby.prev.label, "🔖 To try");
  assert.match(nearby.prev.description, /Somewhere we want/);
  assert.equal(nearby.next.label, "Skip");
  assert.equal(nearby.next.description, null);

  assert.deepEqual(helpers.albumSchemaDescriptionCounter("x".repeat(101)).tone, "is-warn");
  assert.deepEqual(helpers.albumSchemaDescriptionCounter("x".repeat(141)).tone, "is-long");
  assert.equal(helpers.albumSchemaDescriptionWarning("x".repeat(141)), "Long — aim for one line.");
  assert.equal(helpers.albumSchemaDescriptionWarning("short"), "");

  assert.equal(helpers.albumSchemaDescriptionError("", { required: true, touched: false }), "",
    "no error on an untouched field");
  assert.equal(
    helpers.albumSchemaDescriptionError("", { required: true, touched: true, noun: "restaurant" }),
    "Add one sentence: what makes a restaurant this?",
  );
  assert.match(helpers.albumSchemaDescriptionError("a\nb", {}), /one line/);

  assert.equal(
    helpers.albumSchemaDescriptionPlaceholder("restaurant", "🔖 To try"),
    "What makes a restaurant 🔖 To try? One sentence.",
  );
  assert.equal(
    helpers.albumSchemaFieldDescriptionPlaceholder("choices", "restaurant", "Status"),
    "How do you pick a restaurant's Status? One sentence.",
  );
  assert.equal(
    helpers.albumSchemaFieldDescriptionPlaceholder("text", "restaurant", ""),
    "What goes in a restaurant's this field? One sentence.",
  );
  assert.equal(
    helpers.albumSchemaFieldDescriptionPlaceholder("date", "restaurant", "Visited"),
    "Which day does Visited record? One sentence.",
  );
  assert.equal(
    helpers.albumSchemaFieldDescriptionPlaceholder("number", "restaurant", "Amount"),
    "What does Amount count, and in what unit? One sentence.",
  );
  assert.equal(
    helpers.albumSchemaFieldDescriptionPlaceholder("url", "restaurant", "Url"),
    "Which page should Url open? One sentence.",
  );
  assert.equal(
    helpers.albumSchemaFieldDescriptionPlaceholder("link", "restaurant", "Note"),
    "Which note should Note link to? One sentence.",
  );
  assert.equal(
    helpers.albumSchemaDescriptionError("", {
      required: true, touched: true, subject: "field", label: "Visited",
    }),
    "Add one sentence: what belongs in Visited?",
  );
});

test("choice-add requires a description and carries it on the op", () => {
  const { modal } = openCard();
  modal.schemaStage("choice-add", "add-choice:status");
  const input = modal.schemaInput("choiceDescription");
  assert.ok(input);
  assert.equal(input.getAttribute("placeholder"), "What makes a restaurant choice? One sentence.");
  typeInto(modal, "choiceLabel", "Regular");
  assert.equal(modal.schemaBuildStageOp(), null, "a blank Description blocks the op");
  const error = modal.contentEl.querySelector('[data-description-error="choiceDescription"]');
  assert.equal(error.getAttribute("hidden"), "", "preview builds never flash the error");
  assert.equal(error.textContent, "");

  typeInto(modal, "choiceDescription", "A regular repeat visit.");
  const op = modal.schemaBuildStageOp();
  assert.deepEqual(op, {
    op: "choice.add", field: "status", label: "Regular", position: 3,
    description: "A regular repeat visit.",
  });
  modal.close();
});

test("choice edits update and clear descriptions; capability-off omits the key", () => {
  const { modal } = openCard();
  modal.schemaStage("choice", "choice:status:liked");
  const nearby = modal.contentEl.querySelector(".bob-album-schema-description-nearby");
  assert.ok(nearby, "Nearby context sits under the edit input");
  assert.match(nearby.textContent, /To try/, "the previous sibling shows with its meaning");
  assert.match(nearby.textContent, /Skip/, "the next sibling shows even undescribed");
  typeInto(modal, "choiceDescription", "Would happily go back.");
  assert.deepEqual(modal.schemaBuildStageOp(), {
    op: "choice.set", field: "status", value: "liked",
    set: { description: "Would happily go back." },
  });
  typeInto(modal, "choiceDescription", "   ");
  assert.deepEqual(modal.schemaBuildStageOp(), {
    op: "choice.set", field: "status", value: "liked",
    set: { description: null },
  }, "clearing sends an explicit null");
  modal.close();

  const legacy = openCard(describedEntry(), []);
  legacy.modal.schemaStage("choice-add", "add-choice:status");
  typeInto(legacy.modal, "choiceLabel", "Regular");
  const op = legacy.modal.schemaBuildStageOp();
  assert.equal(op.description, undefined, "no description key without the capability");
  assert.equal(op.op, "choice.add");
  legacy.modal.close();
});

test("field edits carry the how-to-choose rule and field-add rows require descriptions", () => {
  const { modal } = openCard();
  modal.schemaStage("field", "field:status");
  typeInto(modal, "fieldDescription", "Pick the status that fits today.");
  assert.deepEqual(modal.schemaBuildStageOp(), {
    op: "field.set", field: "status", set: { description: "Pick the status that fits today." }, unset: [],
  });
  modal.schemaCancelStage();

  modal.schemaStage("field-add", "add-field");
  const kind = modal.schemaInput("newFieldKind");
  kind.value = "choices";
  kind.dispatchEvent({ type: "change" });
  modal.schemaStageRead("newFieldKind");
  const rows = modal.stageDraft.initialChoices;
  assert.equal(rows.length, 1);
  typeInto(modal, "choiceLabel0", "Morning");
  assert.equal(modal.schemaBuildStageOp(), null, "a blank row Description blocks field-add");
  typeInto(modal, "choiceDescription0", "Fits the short morning slot.");
  const op = modal.schemaBuildStageOp();
  assert.equal(op.op, "field.add");
  assert.deepEqual(op.choices, [{ label: "Morning", description: "Fits the short morning slot." }]);
  modal.close();
});

test("attention chip counts gaps and jumps to the first undescribed choice", () => {
  const { modal } = openCard();
  const attention = modal.contentEl.querySelector('[data-schema-action="attention-undescribed"]');
  assert.ok(attention, "the header carries the attention chip");
  assert.match(attention.textContent, /1 undescribed/);
  attention.click();
  assert.equal(modal.selectedKey, "choice:status:skip");
  assert.equal(modal.stage.kind, "choice");
  assert.equal(modal.stageDraft.focusName, "choiceDescription", "Description owns focus");
  modal.close();

  const full = describedEntry();
  full.fields[0].choices = full.fields[0].choices.map((choice) => ({
    ...choice, description: choice.description || "Filled in.",
  }));
  const done = openCard(full);
  const doneCard = helpers.albumSchemaCardBuildEl(done.model, { editable: true, selectedKey: "stats", handlers: {}, model: done.model }, makeDoc());
  assert.equal(doneCard.querySelector('[data-schema-action="attention-undescribed"]'), null,
    "no gaps means no attention chip");
  done.modal.close();
});

test("choice chips mark gaps and tooltip meanings", () => {
  const { model } = openCard();
  const doc = makeDoc();
  for (const choice of model.fields[0].choices) {
    const host = doc.createElement("div");
    helpers.albumSchemaCardPaintChoiceChip(doc, host, model.fields[0], choice, { model, selectedKey: "" });
    const chip = host.children[0];
    if (choice.value === "skip") {
      assert.ok(chip.querySelector(".bob-album-schema-choice-undescribed"), "undescribed chips wear the hollow mark");
      assert.equal(chip.getAttribute("title"), "No description yet");
    } else {
      assert.equal(chip.querySelector(".bob-album-schema-choice-undescribed"), null);
      assert.match(chip.getAttribute("title") || "", /Somewhere we want|happily go back/);
    }
  }
});

test("Enter on a blank required add surfaces the inline error instead of applying", () => {
  const { modal } = openCard();
  modal.schemaStage("choice-add", "add-choice:status");
  typeInto(modal, "choiceLabel", "Regular");
  modal.schemaStageEnter();
  assert.ok(modal.stage, "the stage stays open");
  const error = modal.contentEl.querySelector('[data-description-error="choiceDescription"]');
  assert.match(error.textContent, /Add one sentence/);
  modal.close();
});

test("the ghost entry point round-trips through the open flow", () => {
  const pending = helpers.albumSchemaOpenChoiceDescription("eat.md", "status", "skip");
  assert.equal(pending.ok, true);
  assert.deepEqual(helpers.albumSchemaConsumeChoiceDescription("other.md"), null, "other albums do not consume it");
  const kept = helpers.albumSchemaConsumeChoiceDescription("eat.md");
  assert.deepEqual(kept, { albumPath: "eat.md", fieldKey: "status", value: "skip" });
  assert.equal(helpers.albumSchemaConsumeChoiceDescription("eat.md"), null, "one-shot consumption");

  const { modal, plugin } = openCard();
  helpers.albumSchemaOpenChoiceDescription("eat.md", "status", "skip");
  const reopened = plugin.openAlbumSchemaCard(modal.schemaModel, "eat.md").modal;
  assert.equal(reopened.selectedKey, "choice:status:skip");
  assert.equal(reopened.stage.kind, "choice");
  assert.equal(reopened.stageDraft.focusName, "choiceDescription");
  reopened.close();
});

test("field-add requires a Description, updates placeholders by kind, and carries it on the op", () => {
  const { modal } = openCard(describedEntry(), FIELD_CAPABILITY);
  modal.schemaStage("field-add", "add-field");
  const input = modal.schemaInput("fieldDescription");
  assert.ok(input, "Add field paints Description");
  assert.equal(
    input.getAttribute("placeholder"),
    "What goes in a restaurant's this field? One sentence.",
  );
  typeInto(modal, "newFieldLabel", "Visited");
  assert.equal(
    modal.schemaInput("fieldDescription").getAttribute("placeholder"),
    "What goes in a restaurant's Visited? One sentence.",
  );
  assert.equal(modal.schemaBuildStageOp(), null, "a blank Description blocks field-add");
  const error = modal.contentEl.querySelector('[data-description-error="fieldDescription"]');
  assert.equal(error.getAttribute("hidden"), "", "preview builds never flash the error");
  assert.equal(error.textContent, "");

  const kind = modal.schemaInput("newFieldKind");
  kind.value = "date";
  kind.dispatchEvent({ type: "change" });
  assert.equal(
    modal.schemaInput("fieldDescription").getAttribute("placeholder"),
    "Which day does Visited record? One sentence.",
  );
  kind.value = "choices";
  kind.dispatchEvent({ type: "change" });
  assert.equal(
    modal.schemaInput("fieldDescription").getAttribute("placeholder"),
    "How do you pick a restaurant's Visited? One sentence.",
  );
  kind.value = "number";
  kind.dispatchEvent({ type: "change" });
  assert.equal(
    modal.schemaInput("fieldDescription").getAttribute("placeholder"),
    "What does Visited count, and in what unit? One sentence.",
  );
  kind.value = "url";
  kind.dispatchEvent({ type: "change" });
  assert.equal(
    modal.schemaInput("fieldDescription").getAttribute("placeholder"),
    "Which page should Visited open? One sentence.",
  );
  kind.value = "link";
  kind.dispatchEvent({ type: "change" });
  assert.equal(
    modal.schemaInput("fieldDescription").getAttribute("placeholder"),
    "Which note should Visited link to? One sentence.",
  );
  kind.value = "date";
  kind.dispatchEvent({ type: "change" });

  typeInto(modal, "fieldDescription", "The most recent day we ate here; move it forward after each visit.");
  const op = modal.schemaBuildStageOp();
  assert.equal(op.op, "field.add");
  assert.equal(op.label, "Visited");
  assert.equal(op.kind, "date");
  assert.equal(
    op.description,
    "The most recent day we ate here; move it forward after each visit.",
  );
  modal.close();
});

test("field-add omits description without album_field_descriptions_v1", () => {
  const { modal } = openCard();
  modal.schemaStage("field-add", "add-field");
  typeInto(modal, "newFieldLabel", "Visited");
  assert.equal(modal.schemaInput("fieldDescription"), null);
  const op = modal.schemaBuildStageOp();
  assert.equal(op.op, "field.add");
  assert.equal(op.description, undefined, "no description key without the field capability");
  modal.close();
});

test("blurring a blank required Description surfaces the inline error", () => {
  const { modal } = openCard(describedEntry(), FIELD_CAPABILITY);
  modal.schemaStage("field-add", "add-field");
  typeInto(modal, "newFieldLabel", "Visited");
  const input = modal.schemaInput("fieldDescription");
  modal.schemaStageBlur({ target: input });
  const error = modal.contentEl.querySelector('[data-description-error="fieldDescription"]');
  assert.match(error.textContent, /what belongs in Visited/);
  modal.close();
});

test("field rows mark undescribed fields; the chip counts fields and choices in schema order", () => {
  const entry = describedEntry();
  delete entry.fields[0].description;
  entry.fields.push({
    key: "location", label: "Location", kind: "text", required: true, list: false, line: 20,
    description: "The town it's in, reusing an earlier spelling so places group together.",
  });
  const { modal, model } = openCard(entry, FIELD_CAPABILITY);
  assert.deepEqual(
    helpers.albumSchemaUndescribedGaps(model).map((row) => `${row.kind}:${row.fieldKey}:${row.value || ""}`),
    ["field:status:", "choice:status:skip"],
  );
  assert.deepEqual(helpers.albumSchemaUndescribedSummary(model), {
    fields: 1,
    choices: 1,
    total: 2,
    aria: "1 field and 1 choice without a description",
  });

  const card = helpers.albumSchemaCardBuildEl(model, {
    editable: true, selectedKey: "stats", handlers: {}, model,
  }, makeDoc());
  const statusRow = card.querySelector('[data-field-key="status"]');
  assert.ok(statusRow.querySelector(".bob-album-schema-field-undescribed"), "undescribed fields wear the hollow mark");
  assert.equal(statusRow.getAttribute("title"), "No description yet");
  const locationRow = card.querySelector('[data-field-key="location"]');
  assert.equal(locationRow.querySelector(".bob-album-schema-field-undescribed"), null);
  assert.match(locationRow.getAttribute("title") || "", /town it's in/);

  const attention = modal.contentEl.querySelector('[data-schema-action="attention-undescribed"]');
  assert.match(attention.textContent, /2 undescribed/);
  assert.match(attention.getAttribute("aria-label") || "", /1 field and 1 choice without a description/);
  attention.click();
  assert.equal(modal.selectedKey, "field:status");
  assert.equal(modal.stage.kind, "field");
  assert.equal(modal.stageDraft.focusName, "fieldDescription");
  attention.click();
  assert.equal(modal.selectedKey, "choice:status:skip");
  assert.equal(modal.stage.kind, "choice");
  assert.equal(modal.stageDraft.focusName, "choiceDescription");
  modal.close();
});

test("plugin instance methods open the Schema Card on the requested description", () => {
  const { plugin } = openCard(describedEntry(), FIELD_CAPABILITY);
  const choice = plugin.albumSchemaOpenChoiceDescription("eat.md", "status", "skip");
  assert.equal(choice.ok, true);
  assert.equal(choice.modal.selectedKey, "choice:status:skip");
  assert.equal(choice.modal.stage.kind, "choice");
  assert.equal(choice.modal.stageDraft.focusName, "choiceDescription");
  choice.modal.close();

  const field = plugin.albumSchemaOpenFieldDescription("eat.md", "status");
  assert.equal(field.ok, true);
  assert.equal(field.modal.selectedKey, "field:status");
  assert.equal(field.modal.stage.kind, "field");
  assert.equal(field.modal.stageDraft.focusName, "fieldDescription");
  field.modal.close();
});

test("Esc, q, and Ctrl+[ back out of a Description stage then close", () => {
  const { modal, app } = openCard(describedEntry(), FIELD_CAPABILITY);
  modal.schemaStage("field-add", "add-field");
  assert.ok(modal.stage, "Add field stage opens");
  assert.equal(modal.schemaHandleEscape(), "stay");
  assert.equal(modal.stage, null, "Esc cancels the stage");

  modal.schemaStage("field-add", "add-field");
  const input = modal.schemaInput("fieldDescription");
  assert.ok(input);
  const typed = {
    key: "q", target: input,
    preventDefault() { this.defaultPrevented = true; }, stopPropagation() {},
  };
  modal.schemaOnKeyDown(typed);
  assert.equal(typed.defaultPrevented, undefined, "q types in Description");
  assert.ok(modal.stage, "q leaves the stage open");

  const bracket = {
    key: "[", ctrlKey: true, code: "BracketLeft", target: input,
    preventDefault() { this.defaultPrevented = true; }, stopPropagation() {},
  };
  modal.schemaOnKeyDown(bracket);
  assert.equal(bracket.defaultPrevented, true, "Ctrl+[ in Description is consumed");
  assert.equal(modal.stage, null, "Ctrl+[ cancels the stage");
  assert.ok(modal.session, "the card stays open after cancelling");

  const outside = app.document.createElement("div");
  let closed = 0;
  const origClose = modal.close.bind(modal);
  modal.close = () => { closed += 1; return origClose(); };
  const qClose = {
    key: "q", target: outside,
    preventDefault() { this.defaultPrevented = true; }, stopPropagation() {},
  };
  modal.schemaOnKeyDown(qClose);
  assert.equal(qClose.defaultPrevented, true);
  assert.equal(closed, 1, "q from outside the card closes it");
  modal.close = origClose;
  try { modal.close(); } catch (_) {}
});
