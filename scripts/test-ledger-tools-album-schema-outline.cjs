const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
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
    this.style = {
      setProperty(name, value) { this[name] = value; },
    };
    this.clientWidth = 800;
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
  getBoundingClientRect() { return { left: 0, top: 0, right: 10, bottom: 10, width: 10, height: 10 }; }
  matches(selector) {
    return String(selector).split(",").some((part) => {
      const value = part.trim();
      const cls = /^\.([\w-]+)$/.exec(value);
      const tag = /^[a-z][\w-]*$/i.exec(value);
      const idSel = /^#([\w-]+)$/.exec(value);
      const attr = /^\[([\w-]+)(?:="([^"]*)")?\]$/.exec(value);
      const taggedAttr = /^([a-z][\w-]*)\[([\w-]+)(?:="([^"]*)")?\]$/i.exec(value);
      const hasAttr = (name, expected) => this.attrs.has(name) && (expected === undefined || this.getAttribute(name) === expected);
      return Boolean((cls && this.classList.contains(cls[1])) || (tag && this.tagName === tag[0].toUpperCase()) ||
        (idSel && this.getAttribute("id") === idSel[1]) ||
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

function skeleton(node) {
  if (!node) return "";
  if (node.nodeType === 3) return "";
  const cls = node.getAttribute("class") || "";
  const role = node.getAttribute("role") || "";
  const key = node.getAttribute("data-choice-value") || node.getAttribute("data-field-key") || "";
  const scope = node.getAttribute("data-drag-scope") || "";
  const parts = [node.tagName.toLowerCase()];
  if (cls) parts.push(`.${cls.split(/\s+/).join(".")}`);
  if (role) parts.push(`[role=${role}]`);
  if (key) parts.push(`[key=${key}]`);
  if (scope) parts.push(`[scope=${scope}]`);
  const kids = (node.children || []).map(skeleton).filter(Boolean).join("");
  return `<${parts.join("")}>${kids}</${node.tagName.toLowerCase()}>`;
}

function nestedField(overrides = {}) {
  return {
    key: "section",
    label: "Section",
    kind: "choices",
    list: false,
    hasNesting: true,
    choices: [
      { value: "intro", label: "Intro", count: 0 },
      { value: "what", label: "What is SASE?", count: 2, ancestorLabels: [] },
      { value: "macros", label: "Tools + Compute", parent: "what", count: 1, ancestorLabels: ["What is SASE?"] },
      { value: "cli", label: "CLI", parent: "what", count: 0, ancestorLabels: ["What is SASE?"] },
      { value: "tui", label: "TUI", parent: "macros", count: 0, ancestorLabels: ["What is SASE?", "Tools + Compute"] },
    ],
    ...overrides,
  };
}

function flatField() {
  return {
    key: "status",
    label: "Status",
    kind: "choices",
    list: false,
    hasNesting: false,
    choices: [
      { value: "to_try", label: "To try", count: 2 },
      { value: "cooking", label: "Cooking", count: 1 },
      { value: "skip", label: "Skip", count: 0 },
    ],
  };
}

function paint(field, options = {}) {
  const doc = makeDoc();
  const host = doc.createElement("div");
  host.setAttribute("class", "bob-album-schema-dialog-body");
  helpers.albumSchemaCardPaintChoiceCloud(doc, host, field, options);
  return { doc, host, cloud: host.querySelector(".bob-album-schema-choice-cloud") };
}

const album = (overrides = {}) => ({
  path: "eat.md", stem: "eat", title: "Restaurants", noun: "restaurant",
  parent: "body.md", parent_kind: "area", owner: "body", root: "body",
  breadcrumb: ["This is only a display string"], fields: [], issues: [],
  index: { state: "current" }, ...overrides,
});
function report(entry = album(), capabilities = []) {
  return helpers.albumIndexReport({ schema_version: 1, ok: true, albums: [entry], catalogs: [], counts: {}, capabilities });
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
function openCard(entryOverrides = {}, capabilities = []) {
  const entry = album({
    schema_fingerprint: "sha256:outline",
    emoji: "🍽️", label: "Restaurant", noun: "restaurant", plural: "restaurants",
    records: 4, dated_notes: true, index_by: "status",
    fields: [nestedField({ hasNesting: undefined })],
    ...entryOverrides,
  });
  const { app, plugin, state } = fixture(entry, capabilities);
  plugin.apiAlbumUpdatePreview = async () => ({
    ok: true, report: { ok: true, changed: false, consequence: "ok", per_op: [], group_before: "x", group_after: "x", warnings: [] },
  });
  plugin.apiAlbumUpdateApply = async () => ({ ok: true, report: { ok: true, changed: false } });
  plugin.apiAlbumSubscribe = () => () => {};
  const model = helpers.albumHeaderModel(state.report, "eat.md", {
    sourcePath: "eat.md", metadataCache: app.metadataCache, vault: app.vault,
  });
  const modal = plugin.openAlbumSchemaCard(model, "eat.md").modal;
  return { app, plugin, state, model, modal };
}

test("outline cap is 5 on desktop and 3 at 480px and below", () => {
  assert.equal(helpers.albumSchemaOutlineCap(800), 5);
  assert.equal(helpers.albumSchemaOutlineCap(481), 5);
  assert.equal(helpers.albumSchemaOutlineCap(480), 3);
  assert.equal(helpers.albumSchemaOutlineCap(375), 3);
});

test("flat fields keep the wrapping chip cloud with no tree roles", () => {
  const first = paint(flatField(), { editable: true });
  const second = paint(flatField(), { editable: true });
  assert.equal(skeleton(first.cloud), skeleton(second.cloud), "flat markup is byte-identical across paints");
  assert.equal(first.cloud.classList.contains("is-outline"), false);
  assert.equal(first.cloud.getAttribute("data-drag-scope"), "choices:status");
  assert.equal(first.host.querySelector('[role="tree"]'), null);
  assert.equal(first.host.querySelector('[role="treeitem"]'), null);
  assert.equal(first.host.querySelector(".bob-album-schema-child-tally"), null);
  assert.deepEqual(
    first.host.querySelectorAll("[data-choice-value]").map((node) => node.getAttribute("data-choice-value")),
    ["to_try", "cooking", "skip"],
  );
  assert.ok(first.host.querySelector('[data-target-key="add-choice:status"]'));
});

test("nested fields paint a full WAI-ARIA tree with child tallies", () => {
  const { host, cloud } = paint(nestedField(), {
    editable: true,
    selectedKey: "choice:section:what",
    outlineCap: 5,
  });
  assert.ok(cloud.classList.contains("is-outline"));
  const tree = host.querySelector('[role="tree"]');
  assert.ok(tree);
  assert.equal(tree.getAttribute("tabindex"), "0");
  assert.equal(tree.getAttribute("aria-activedescendant"), "bob-schema-tree-section-what");
  const items = host.querySelectorAll('[role="treeitem"]');
  assert.equal(items.length, 5);
  const what = items.find((node) => node.getAttribute("data-outline-key") === "what");
  assert.equal(what.getAttribute("aria-level"), "1");
  assert.equal(what.getAttribute("aria-setsize"), "2");
  assert.equal(what.getAttribute("aria-posinset"), "2");
  assert.equal(what.getAttribute("aria-selected"), "true");
  assert.equal(what.getAttribute("aria-expanded"), "true");
  assert.equal(what.getAttribute("tabindex"), "-1");
  assert.match(what.textContent, /·2/);
  const macros = items.find((node) => node.getAttribute("data-outline-key") === "macros");
  assert.equal(macros.getAttribute("aria-level"), "2");
  assert.equal(macros.getAttribute("aria-setsize"), "2");
  assert.equal(macros.getAttribute("aria-posinset"), "1");
  assert.match(macros.textContent, /·1/);
  const tui = items.find((node) => node.getAttribute("data-outline-key") === "tui");
  assert.equal(tui.getAttribute("aria-level"), "3");
  const group = host.querySelector('[data-schema-outline-group="choices:section|what"]');
  assert.ok(group);
  assert.equal(group.getAttribute("role"), "group");
  assert.ok(group.classList.contains("is-selected-subtree"));
  const add = host.querySelector('[data-target-key="add-choice:section"]');
  assert.ok(add);
  assert.equal(tree.contains(add), false, "+ choice stays outside role=tree");
});

test("indent cap adds over-cap groups and an ancestor pill", () => {
  const choices = [];
  let parent = "";
  const labels = [];
  for (let index = 0; index < 8; index += 1) {
    const value = `n${index}`;
    choices.push({
      value,
      label: `Node ${index}`,
      parent: parent || undefined,
      ancestorLabels: labels.slice(),
    });
    labels.push(`Node ${index}`);
    parent = value;
  }
  const { host } = paint({
    key: "section", label: "Section", kind: "choices", list: false, hasNesting: true, choices,
  }, { editable: false, outlineCap: 5 });
  const over = host.querySelectorAll(".bob-album-schema-outline-group")
    .filter((node) => (node.getAttribute("class") || "").includes("is-over-cap"));
  assert.ok(over.length >= 1, "rows past the cap drop indent");
  const deep = host.querySelectorAll('[role="treeitem"]')
    .find((node) => node.getAttribute("data-outline-key") === "n6");
  assert.ok(deep);
  const pill = deep.querySelector(".bob-album-schema-ancestor-pill");
  assert.ok(pill, "deeper rows keep a compact ancestor pill");
  assert.match(pill.textContent, /… › Node 5/);
  assert.match(deep.getAttribute("aria-label") || "", /under Node 0 › Node 1/);
});

test("nested add ghosts land in the sibling group", () => {
  const { host } = paint(nestedField(), {
    editable: true,
    ghost: { kind: "choice", scope: "choices:section|what", gap: 1, label: "New child" },
  });
  const group = host.querySelector('[data-schema-outline-group="choices:section|what"]');
  assert.ok(group);
  const ghost = group.querySelector("[data-schema-ghost]");
  assert.ok(ghost, "the nested ghost paints inside the parent group");
  assert.match(ghost.textContent, /New child/);
  assert.equal(host.querySelectorAll("[data-schema-ghost]").length, 1, "exactly one ghost paints");
});

test("selected subtree tints the parent group and its descendants", () => {
  const { host } = paint(nestedField(), {
    editable: true,
    selectedKey: "choice:section:macros",
  });
  const macros = host.querySelectorAll('[role="treeitem"]')
    .find((node) => node.getAttribute("data-outline-key") === "macros");
  const tui = host.querySelectorAll('[role="treeitem"]')
    .find((node) => node.getAttribute("data-outline-key") === "tui");
  const intro = host.querySelectorAll('[role="treeitem"]')
    .find((node) => node.getAttribute("data-outline-key") === "intro");
  assert.ok(macros.classList.contains("is-selected-subtree"));
  assert.ok(tui.classList.contains("is-selected-subtree"));
  assert.equal(intro.classList.contains("is-selected-subtree"), false);
  const group = host.querySelectorAll(".bob-album-schema-outline-group")
    .find((node) => node.getAttribute("data-outline-key") === "macros");
  assert.ok(group && group.classList.contains("is-selected-subtree"));
});

test("first-nest helper FLIPs only when a cloud newly gains is-outline", () => {
  const doc = makeDoc();
  const card = doc.createElement("div");
  const flat = doc.createElement("div");
  flat.setAttribute("class", "bob-album-schema-choice-cloud");
  flat.setAttribute("data-field-key", "section");
  card.appendChild(flat);
  let painted = 0;
  const skipped = helpers.albumSchemaCardFlipFirstNest(card, () => { painted += 1; });
  assert.equal(painted, 1);
  assert.equal(skipped, false, "staying flat does not FLIP");
  const flipped = helpers.albumSchemaCardFlipFirstNest(card, () => {
    painted += 1;
    flat.setAttribute("class", "bob-album-schema-choice-cloud is-outline");
  });
  assert.equal(painted, 2);
  assert.equal(flipped, true, "the first nest plays FLIP");
  const again = helpers.albumSchemaCardFlipFirstNest(card, () => {
    painted += 1;
    flat.setAttribute("class", "bob-album-schema-choice-cloud is-outline");
  });
  assert.equal(again, false, "already nested clouds do not FLIP again");
});

test("narrow outline CSS draws rails with padding and keeps chips stretching", () => {
  const css = fs.readFileSync(path.join(__dirname, "../plugins/bob-ledger-tools/styles.css"), "utf8");
  const outline = css.slice(css.indexOf(".bob-album-schema-outline {"), css.indexOf(".bob-album-schema-detail:has(.bob-album-schema-choice[data-depth])"));
  assert.match(outline, /\.bob-album-schema-outline-group \{[\s\S]*padding-left:\s*var\(--bob-outline-step\)/);
  assert.match(outline, /\.bob-album-schema-outline-group \{[\s\S]*box-sizing:\s*border-box/);
  assert.match(outline, /--bob-outline-cap:\s*3/);
  const chipRule = outline.slice(outline.indexOf(".bob-album-schema-choice-cloud.is-outline .bob-album-schema-choice-button"));
  const chipBody = chipRule.slice(chipRule.indexOf("{"), chipRule.indexOf("}"));
  assert.equal(/(?:^|[^-])width:\s*100%/.test(chipBody), false,
    "outline chips must not use width 100% on a shrink-to-fit parent");
  const { host, cloud } = paint({
    key: "section", label: "Section", kind: "choices", list: false, hasNesting: true,
    choices: (() => {
      const choices = [];
      let parent = "";
      const labels = [];
      for (let index = 0; index < 7; index += 1) {
        const value = `n${index}`;
        choices.push({
          value,
          label: `Nested choice with a deliberately long label that would overflow a 375px card ${index}`,
          parent: parent || undefined,
          ancestorLabels: labels.slice(),
        });
        labels.push(`Nested choice with a deliberately long label that would overflow a 375px card ${index}`);
        parent = value;
      }
      return choices;
    })(),
  }, { editable: false, outlineCap: 3, outlineWidth: 375 });
  assert.ok(cloud.classList.contains("is-outline"));
  const over = host.querySelectorAll(".bob-album-schema-outline-group")
    .filter((node) => (node.getAttribute("class") || "").includes("is-over-cap"));
  assert.ok(over.length >= 1, "rows past the narrow cap drop indent");
  const deep = host.querySelectorAll('[role="treeitem"]')
    .find((node) => node.getAttribute("data-outline-key") === "n6");
  assert.ok(deep);
  assert.ok(deep.getAttribute("title"), "truncated chips keep a full-text tooltip");
});

test("nested move announcements name the parent", () => {
  const model = {
    fields: [nestedField()],
  };
  assert.equal(
    helpers.albumSchemaOutlineMoveAnnounce(model, "choices:section|what", "macros", 0, 2),
    "Tools + Compute, under What is SASE?, 1 of 2",
  );
  assert.equal(
    helpers.albumSchemaOutlineMoveAnnounce(model, "choices:section", "intro", 0, 2),
    "Intro, position 1 of 2",
  );
  assert.equal(
    helpers.albumSchemaOutlineAnnounce(nestedField(), nestedField().choices[2], { posinset: 4, setsize: 4 }),
    "Tools + Compute, under What is SASE?, 4 of 4",
  );
});

test("held and list fields stay a chip cloud", () => {
  const held = paint({
    key: "section", label: "Section", kind: "choices", list: false, hasNesting: false,
    choices: [
      { value: "a", label: "A", parent: "b" },
      { value: "b", label: "B", parent: "a" },
    ],
  }, { editable: true });
  assert.equal(held.cloud.classList.contains("is-outline"), false);
  const list = paint({
    key: "tags", label: "Tags", kind: "choices", list: true, hasNesting: true,
    choices: [
      { value: "a", label: "A" },
      { value: "b", label: "B", parent: "a" },
    ],
  }, { editable: true });
  assert.equal(list.cloud.classList.contains("is-outline"), false);
});

test("projected sibling order paints inside nested groups", () => {
  const field = nestedField();
  const { host } = paint(field, {
    editable: true,
    arrange: {
      projected: {
        "choices:section": ["what", "intro"],
        "choices:section|what": ["cli", "macros"],
        "choices:section|macros": ["tui"],
      },
    },
  });
  const painted = host.querySelectorAll("[data-choice-value]")
    .map((node) => node.getAttribute("data-choice-value"));
  assert.deepEqual(painted, ["what", "cli", "macros", "tui", "intro"]);
});

test("schema card paints the outline for nested YAML even without the capability", () => {
  const { modal } = openCard({
    fields: [{
      key: "section", label: "Section", kind: "choices", list: false, line: 8,
      choices: nestedField().choices,
    }],
  });
  const tree = modal.contentEl.querySelector('[role="tree"]');
  assert.ok(tree, "nested YAML still paints as a tree");
  assert.ok(modal.contentEl.querySelector(".bob-album-schema-choice-cloud")
    ?.classList?.contains?.("is-outline"));
  assert.ok(modal.contentEl.querySelector(".bob-album-schema-child-tally"));
  const chip = modal.contentEl.querySelector('[data-target-key="choice:section:macros"]');
  assert.equal(chip.getAttribute("role"), "treeitem");
  assert.equal(chip.getAttribute("data-depth"), "1");
  modal.close();
});

test("outline CSS uses padding rails, ellipsis, forced-colors, and a 375-safe cap", () => {
  const css = fs.readFileSync(
    path.join(__dirname, "../plugins/bob-ledger-tools/styles.css"),
    "utf8",
  );
  assert.match(css, /\.bob-album-schema-choice-cloud\.is-outline/);
  assert.match(css, /overflow-x:\s*hidden/);
  assert.match(css, /padding-left:\s*var\(--bob-outline-step\)/);
  assert.match(css, /box-sizing:\s*border-box/);
  assert.match(css, /text-overflow:\s*ellipsis/);
  assert.match(css, /--bob-outline-cap:\s*5/);
  assert.match(css, /@media \(max-width:\s*480px\)/);
  assert.match(css, /--bob-outline-cap:\s*3/);
  assert.match(css, /forced-colors:\s*active/);
  assert.match(css, /background:\s*CanvasText/);
  assert.match(css, /background:\s*Highlight/);
  assert.match(css, /prefers-reduced-motion:\s*reduce/);
  assert.doesNotMatch(css, /\.bob-album-schema-choice-cloud\.is-outline[^{]*\{[^}]*width:\s*100%[^}]*margin-left/);
});
