// Root Card (bob-cli-t6.2 card-core): path identity, model, DOM, and host
// fallback contract. Cabinets stay out of this phase.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");

class TestPlugin {
  constructor(app) { this.app = app; }
  registerEditorExtension() {}
  registerMarkdownPostProcessor() {}
  registerEvent() {}
}

const editorInfoField = { info: true };
const editorLivePreviewField = { live: true };
const StateEffect = { define: () => { const type = { of(value) { return { type, value, is: (other) => other === type }; } }; return type; } };
class WidgetType {}
class RangeSetBuilder { constructor() { this.rows = []; } add(from, to, deco) { this.rows.push({ from, to, deco }); } finish() { return this.rows; } }
const Decoration = { none: [], widget: (options) => ({ ...options }) };
const originalLoad = Module._load;
Module._load = function loadWithStubs(request, parent, isMain) {
  if (request === "obsidian") return {
    MarkdownRenderChild: class {}, MarkdownView: class {}, Notice: class {}, Plugin: TestPlugin,
    Platform: { isDesktopApp: true }, normalizePath: (value) => value, parseYaml: () => ({}),
    editorInfoField, editorLivePreviewField,
  };
  if (request === "@codemirror/state") return { Prec: { highest: (value) => value }, StateEffect, RangeSetBuilder };
  if (request === "@codemirror/view") return {
    Decoration, WidgetType, ViewPlugin: { fromClass: (cls, options) => ({ cls, options }) },
    EditorView: { editorAttributes: { of: (attributes) => attributes } },
  };
  return originalLoad.call(this, request, parent, isMain);
};
const LedgerToolsPlugin = require("../plugins/bob-ledger-tools/main.js");
const { helpers: H } = LedgerToolsPlugin;
Module._load = originalLoad;

class FakeText {
  constructor(text, doc) { this.nodeType = 3; this.nodeValue = String(text); this.ownerDocument = doc; this.parentNode = null; }
  get textContent() { return this.nodeValue; }
  contains(node) { return node === this; }
}

class FakeNode {
  constructor(tag, doc) {
    this.tagName = String(tag).toUpperCase();
    this.nodeType = 1;
    this.ownerDocument = doc;
    this.parentNode = null;
    this.childNodes = [];
    this.attrs = new Map();
    this.listeners = new Map();
    this.style = {};
    const self = this;
    this.classList = {
      add(name) { const xs = new Set(self.className.split(/\s+/).filter(Boolean)); xs.add(name); self.setAttribute("class", [...xs].join(" ")); },
      remove(name) { self.setAttribute("class", self.className.split(/\s+/).filter((x) => x && x !== name).join(" ")); },
      contains(name) { return self.className.split(/\s+/).includes(name); },
    };
  }
  get className() { return this.getAttribute("class") || ""; }
  get children() { return this.childNodes.filter((node) => node.nodeType === 1); }
  get textContent() { return this.childNodes.map((node) => node.textContent).join(""); }
  setAttribute(name, value) { this.attrs.set(name, String(value)); }
  getAttribute(name) { return this.attrs.has(name) ? this.attrs.get(name) : null; }
  hasAttribute(name) { return this.attrs.has(name); }
  appendChild(node) { node.parentNode?.removeChild?.(node); node.parentNode = this; this.childNodes.push(node); return node; }
  insertBefore(node, before) {
    node.parentNode?.removeChild?.(node);
    const at = before ? this.childNodes.indexOf(before) : -1;
    node.parentNode = this;
    if (at < 0) this.childNodes.push(node); else this.childNodes.splice(at, 0, node);
    return node;
  }
  replaceChild(next, previous) {
    const at = this.childNodes.indexOf(previous);
    if (at < 0) return previous;
    previous.parentNode = null;
    next.parentNode?.removeChild?.(next);
    next.parentNode = this;
    this.childNodes[at] = next;
    return previous;
  }
  removeChild(node) { const i = this.childNodes.indexOf(node); if (i >= 0) this.childNodes.splice(i, 1); node.parentNode = null; return node; }
  contains(node) { return node === this || this.childNodes.some((child) => child.contains(node)); }
  addEventListener(type, callback) { const list = this.listeners.get(type) || []; list.push(callback); this.listeners.set(type, list); }
  fire(type, extra = {}) {
    const event = { type, button: 0, ...extra, preventDefault() { this.defaultPrevented = true; } };
    for (const listener of this.listeners.get(type) || []) listener(event);
    return event;
  }
  matches(selector) {
    return String(selector).split(",").some((raw) => {
      const part = raw.trim();
      const tag = /^([a-z][a-z0-9-]*)/i.exec(part)?.[1];
      if (tag && this.tagName !== tag.toUpperCase()) return false;
      for (const cls of part.match(/\.[\w-]+/g) || []) if (!this.classList.contains(cls.slice(1))) return false;
      for (const [, name, value] of part.matchAll(/\[([\w-]+)(?:="([^"]*)")?\]/g)) {
        if (!this.hasAttribute(name)) return false;
        if (value !== undefined && this.getAttribute(name) !== value) return false;
      }
      return true;
    });
  }
  closest(selector) { let node = this; while (node) { if (node.nodeType === 1 && node.matches(selector)) return node; node = node.parentNode; } return null; }
  querySelectorAll(selector) {
    const found = [];
    const walk = (node) => { for (const child of node.children) { if (child.matches(selector)) found.push(child); walk(child); } };
    walk(this);
    return found;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
}

function makeDoc() {
  return {
    createElement(tag) { return new FakeNode(tag, this); },
    createTextNode(text) { return new FakeText(text, this); },
  };
}

const headingSource = "---\naliases: [Alias]\nsummary: Vault home\n---\n# Opening Title\n\nBody text.\n";

function warmAreas() {
  return {
    unavailable: false,
    report: {
      areas: [
        { path: "love.md", depth: 1, title: "Love", hue: "magenta" },
        { path: "work.md", depth: 1, title: "Work", hue: "blue" },
        { path: "grey.md", depth: 1, title: "Grey", hue: "grey" },
        { path: "nested.md", depth: 2, title: "Nested", hue: "green" },
      ],
      catalogs: [
        {
          kind: "root",
          rows: [
            { path: "love.md", link: "love", depth: 0 },
            { path: "work.md", link: "work", depth: 0 },
            { path: "grey.md", link: "grey", depth: 0 },
            { path: "nested.md", link: "nested", depth: 1 },
          ],
        },
      ],
    },
  };
}

const { loadPluginWithVaultRoot } = require("./vault-root-test-helper.cjs");

test("vaultRootIsPath is the exact vault-relative root.md after slash and ./ normalize", () => {
  assert.equal(H.vaultRootPath(), "root.md");
  assert.equal(H.vaultRootStem(), "root");
  assert.equal(H.vaultRootLabel(), "Root");
  assert.equal(H.vaultRootIsPath("root.md"), true);
  assert.equal(H.vaultRootIsPath("./root.md"), true);
  assert.equal(H.vaultRootIsPath("root.md/"), true);
  assert.equal(H.vaultRootIsPath("root.md\\"), true);
  assert.equal(H.vaultRootIsPath({ path: "root.md" }), true);
  assert.equal(H.vaultRootIsPath("Root.md"), false);
  assert.equal(H.vaultRootIsPath("ROOT.MD"), false);
  assert.equal(H.vaultRootIsPath("projects/root.md"), false);
  assert.equal(H.vaultRootIsPath("area.md"), false);
  assert.equal(H.vaultRootIsPath("bank.md"), false);
  assert.equal(H.vaultRootIsPath(""), false);
  assert.equal(H.vaultRootIsPath(null), false);
});

test("the registry carries the root species with a medallion tile", () => {
  assert.ok(H.PROPERTY_CARD_KINDS.includes("root"));
  assert.deepEqual(H.propertyCardSpecies("root"), {
    kind: "root", word: "Root", tile: "medallion", icon: "tree-deciduous",
    band: "", temporal: false,
  });
  assert.equal(H.propertyCardAccessibleName("root", "Home"), "Root: Home");
  assert.equal(H.propertyCardAccessibleName("root", "Root"), "Root");
});

test("styles.css ships the medallion tile and Root Card regions", () => {
  const css = fs.readFileSync(
    path.join(__dirname, "..", "plugins", "bob-ledger-tools", "styles.css"), "utf8",
  );
  for (const token of [
    '.bob-property-card-tile[data-tile-form="medallion"]',
    "/* Root Card (bob-cli-t6.2 card-core): start.",
    ".bob-root-card-ring",
    ".bob-root-card-chip.is-today",
    ".bob-root-card-chip.is-missing",
    "@media (forced-colors: active)",
  ]) {
    assert.ok(css.includes(token), `styles.css carries ${token}`);
  }
});

test("root omits a missing created stamp", () => {
  const stampOptions = (extra = {}) => ({
    now: new Date("2026-06-11T15:00:00.000Z"), timeZone: "America/Chicago", ...extra,
  });
  assert.equal(H.propertyCardFormatCreatedStamp(stampOptions({ kind: "root" })).text, "");
  assert.equal(
    H.propertyCardFormatCreatedStamp(stampOptions({ kind: "root", value: "2026-06-09" })).text,
    "created Jun 9",
  );
});

test("propertyCardNoteSpecies claims root.md immediately after bank, before exclusions", () => {
  assert.equal(H.propertyCardNoteSpecies({ path: "root.md", frontmatter: {} }), "root");
  assert.equal(H.propertyCardNoteSpecies({ path: "root.md", frontmatter: { type: "[[area]]" } }), "root");
  assert.equal(H.propertyCardNoteSpecies({ path: "root.md", frontmatter: { type: "[[album]]" } }), "root");
  assert.equal(H.propertyCardNoteSpecies({ path: "./root.md", frontmatter: {} }), "root");
  assert.equal(H.propertyCardNoteSpecies({ path: "bank.md", frontmatter: {} }), "bank");
  assert.equal(H.propertyCardNoteSpecies({ path: "projects/root.md", frontmatter: { type: "[[project]]" } }), "project");
  assert.equal(H.homeCardEligible("root.md", { type: "[[area]]" }), null);
  assert.equal(H.noteCardPathExcluded("root.md"), true);
});

test("root model uses opening H1, alias, and stem in order", () => {
  const headed = H.vaultRootCardModel({
    path: "root.md",
    frontmatter: { aliases: ["Alias"], summary: "Vault home" },
    sourceText: headingSource,
    clock: "2026-12-02",
  });
  assert.equal(headed.kind, "root");
  assert.equal(headed.path, "root.md");
  assert.equal(headed.title.text, "Opening Title");
  assert.equal(headed.title.source, "h1");
  assert.equal(headingSource.slice(headed.title.range.from, headed.title.range.to), "Opening Title");
  assert.equal(headed.dek, "Vault home");
  assert.equal(headed.dekMissing, false);

  const alias = H.vaultRootCardModel({
    path: "root.md", frontmatter: { aliases: ["Alias"] }, clock: "2026-12-02",
  });
  assert.equal(alias.title.text, "Alias");
  assert.equal(alias.title.source, "alias");
  assert.equal(alias.dekMissing, true);

  const stem = H.vaultRootCardModel({ path: "root.md", frontmatter: {}, clock: "2026-12-02" });
  assert.equal(stem.title.text, "root");
  assert.equal(stem.title.source, "stem");
  assert.equal(H.vaultRootCardModel({ path: "projects/root.md", frontmatter: {} }), null);
});

test("root model lints stray type and parent keys", () => {
  const lint = H.vaultRootCardModel({
    path: "root.md",
    frontmatter: { type: "[[area]]", parent: "[[area]]" },
    clock: "2026-12-02",
  }).lint;
  assert.deepEqual(lint.map((item) => item.key), ["type", "parent"]);
  assert.equal(H.vaultRootCardModel({ path: "root.md", frontmatter: {}, clock: "2026-12-02" }).lint.length, 0);
});

test("AREAS comes from root-catalog depth-0 else areas depth-1, and stays absent when cold", () => {
  const warm = H.vaultRootCardModel({
    path: "root.md", frontmatter: {}, clock: "2026-12-02", areas: warmAreas(),
  });
  assert.deepEqual(warm.areas.map((chip) => chip.label), ["Love", "Work", "Grey"]);
  assert.deepEqual(warm.areas.map((chip) => chip.path), ["love.md", "work.md", "grey.md"]);
  assert.deepEqual(warm.ring, ["magenta", "blue"]);

  const fromAreas = H.vaultRootCardModel({
    path: "root.md",
    frontmatter: {},
    clock: "2026-12-02",
    areas: { unavailable: false, report: { areas: warmAreas().report.areas } },
  });
  assert.deepEqual(fromAreas.areas.map((chip) => chip.label), ["Love", "Work", "Grey"]);

  const cold = H.vaultRootCardModel({
    path: "root.md", frontmatter: {}, clock: "2026-12-02", areas: { unavailable: true },
  });
  assert.equal(cold.areas, null);
  assert.equal(cold.ring, null);

  const empty = H.vaultRootCardModel({
    path: "root.md",
    frontmatter: {},
    clock: "2026-12-02",
    areas: { unavailable: false, report: { areas: [], catalogs: [] } },
  });
  assert.equal(empty.areas, null);
  assert.equal(empty.ring, null);
});

test("AREAS lists six named root-catalog areas in catalog order", () => {
  const six = [
    { path: "body.md", title: "Body", hue: "orange" },
    { path: "cash.md", title: "Cash", hue: "yellow" },
    { path: "dev.md", title: "Dev", hue: "blue" },
    { path: "gtd.md", title: "GTD", hue: "green" },
    { path: "job.md", title: "Job", hue: "violet" },
    { path: "love.md", title: "Love", hue: "magenta" },
  ];
  const model = H.vaultRootCardModel({
    path: "root.md",
    frontmatter: {},
    clock: "2026-12-02",
    areas: {
      unavailable: false,
      report: {
        areas: six.map((row) => ({ ...row, depth: 1 })),
        catalogs: [{
          kind: "root",
          rows: six.map((row) => ({ path: row.path, link: row.title.toLowerCase(), depth: 0 })),
        }],
      },
    },
  });
  assert.deepEqual(model.areas.map((chip) => chip.label), six.map((row) => row.title));
  assert.deepEqual(model.areas.map((chip) => chip.path), six.map((row) => row.path));
  assert.equal(model.areas.length, 6);
});

test("TIME uses ISO week-year edges and dashes missing notes", () => {
  const week53 = H.vaultRootCardModel({
    path: "root.md",
    frontmatter: {},
    clock: "2026-12-28",
    existsByPath: (target) => target === "all_time.md" || target === "2026.md",
  });
  assert.deepEqual(week53.time.map((chip) => chip.label), ["All time", "2026", "Q4", "W53", "Mon 28 Dec"]);
  assert.deepEqual(week53.time.map((chip) => chip.path), [
    "all_time.md", "2026.md", "2026/2026-Q4.md", "2026/2026-W53.md", "2026/20261228.md",
  ]);
  assert.equal(week53.time[0].exists, true);
  assert.equal(week53.time[1].exists, true);
  assert.equal(week53.time[2].exists, false);
  assert.equal(week53.time[3].exists, false);
  assert.equal(week53.time[4].exists, false);
  assert.equal(week53.time[4].today, true);
  assert.equal(H.vaultRootCardQuarter(53), 4);
  assert.equal(H.vaultRootCardQuarter(13), 1);
  assert.equal(H.vaultRootCardQuarter(14), 2);

  const newYear = H.vaultRootCardModel({
    path: "root.md", frontmatter: {}, clock: "2027-01-01",
  });
  assert.equal(newYear.time[1].label, "2026");
  assert.equal(newYear.time[3].label, "W53");
  assert.equal(newYear.time[3].path, "2026/2026-W53.md");
  assert.equal(newYear.time[4].label, "Fri 1 Jan");
  assert.equal(newYear.time[4].path, "2027/20270101.md");
  assert.equal(newYear.time.every((chip) => chip.exists === true), true, "missing existsByPath defaults to present");
});

test("root DOM builds a medallion, ring, kicker, AREAS, TIME, lint, and summary ghost", () => {
  const doc = makeDoc();
  const model = H.vaultRootCardModel({
    path: "root.md",
    frontmatter: { type: "[[area]]", summary: "Vault home" },
    sourceText: headingSource,
    clock: "2026-12-28",
    areas: warmAreas(),
    existsByPath: (target) => target !== "2026/2026-W53.md",
  });
  const opened = [];
  const links = [];
  const lints = [];
  const card = H.rootCardBuildEl(doc, model, {
    onAddSummary: () => opened.push(true),
    onOpenLint: (key) => lints.push(key),
    onLink: (target) => links.push(target),
    appendFoot: (parent, _current, ownerDoc) => {
      const foot = ownerDoc.createElement("div");
      foot.setAttribute("class", "bob-property-card-foot");
      parent.appendChild(foot);
    },
  });
  assert.ok(card.classList.contains("bob-root-card"));
  assert.ok(card.classList.contains("bob-property-card"));
  assert.equal(card.getAttribute("data-card-kind"), "root");
  assert.equal(card.getAttribute("data-root-source"), "root.md");
  assert.equal(card.getAttribute("aria-label"), "Root: Opening Title");
  assert.equal(card.querySelector(".bob-property-card-tile").getAttribute("data-tile-form"), "medallion");
  assert.ok(card.querySelector(".bob-root-card-medallion"));
  assert.equal(card.querySelector(".bob-root-card-ring").getAttribute("data-ring"), "hues");
  assert.equal(card.querySelector(".bob-property-card-kicker-species").textContent, "Root");
  assert.equal(card.querySelector(".bob-property-card-title").textContent, "Opening Title");
  assert.equal(card.querySelector(".bob-root-card-dek").textContent, "Vault home");
  const lint = card.querySelector(".bob-root-card-lint");
  assert.equal(lint.textContent, "root has a type");
  lint.fire("click");
  assert.deepEqual(lints, ["type"]);
  const areasRow = card.querySelector(".bob-root-card-row-areas");
  assert.equal(areasRow.querySelector(".bob-root-card-row-label").textContent, "AREAS");
  assert.equal(areasRow.querySelectorAll(".bob-root-card-areas-chip").length, 3);
  areasRow.querySelector(".bob-root-card-areas-chip").fire("click");
  assert.deepEqual(links, ["love.md"]);
  const time = card.querySelector(".bob-root-card-row-time");
  assert.equal(time.querySelector(".bob-root-card-row-label").textContent, "TIME");
  const chips = time.querySelectorAll(".bob-root-card-time-chip");
  assert.equal(chips.length, 5);
  assert.equal(chips[3].classList.contains("is-missing"), true);
  assert.equal(chips[3].getAttribute("aria-disabled"), "true");
  assert.equal(chips[4].classList.contains("is-today"), true);
  assert.ok(card.querySelector(".bob-property-card-foot"));
  assert.equal(card.querySelector(".bob-property-card-rail"), null);

  const ghost = H.rootCardBuildEl(doc, { ...model, dek: "", dekMissing: true, lint: [] }, {
    onAddSummary: () => opened.push(true),
  }).querySelector(".bob-root-card-add-summary");
  assert.equal(ghost.textContent, "＋ Add summary");
  ghost.fire("click");
  assert.deepEqual(opened, [true]);

  const cold = H.rootCardBuildEl(doc, { ...model, areas: null, ring: null, lint: [] }, {});
  assert.equal(cold.querySelector(".bob-root-card-row-areas"), null);
  assert.equal(cold.querySelector(".bob-root-card-ring").getAttribute("data-ring"), "neutral");
});

test("the mounted fallback recognizes a Reading card and a Live Preview widget", () => {
  const root = makeDoc().createElement("div");
  const readingCard = root.ownerDocument.createElement("section");
  readingCard.setAttribute("class", "bob-root-card");
  readingCard.setAttribute("data-root-source", "root.md");
  root.appendChild(readingCard);
  assert.equal(H.rootCardMountedInSurface(root, "root.md"), true);
  assert.equal(H.rootCardMountedInSurface(root, "other.md"), false);

  const editor = root.ownerDocument.createElement("div");
  editor.setAttribute("class", "cm-editor");
  const widget = root.ownerDocument.createElement("section");
  widget.setAttribute("class", "bob-root-card");
  widget.setAttribute("data-root-source", "root.md");
  widget.setAttribute("data-cm-widget", "true");
  editor.appendChild(widget);
  assert.equal(H.rootCardMountedInSurface(editor, "root.md"), true);
});

test("root card host reading priority is 46 and paint is passive", () => {
  assert.equal(H.ROOT_CARD_READING_PRIORITY, 46);
  const source = fs.readFileSync(
    path.join(__dirname, "..", "plugins", "bob-ledger-tools", "src", "249zc-plugin-root-card-host.js"),
    "utf8",
  );
  const start = source.indexOf("  paintRootCardReading(");
  const end = source.indexOf("\n  }", start);
  const body = source.slice(start, end + 4);
  assert.doesNotMatch(body, /processFrontMatter\s*\(|(?:vault\s*\.\s*(?:modify|create|delete|process)|spawnBob|execFileSync?|spawnSync|spawn)\s*\(/);
});

test("configured vault.root_file=life relabels the Root Card and rejects decoys and namesakes", () => {
  const { helpers: L } = loadPluginWithVaultRoot("bob-ledger-tools", { rootFile: "life" });
  assert.equal(L.vaultRootPath(), "life.md");
  assert.equal(L.vaultRootStem(), "life");
  assert.equal(L.vaultRootLabel(), "Life");
  assert.equal(L.vaultRootIsPath("life.md"), true);
  assert.equal(L.vaultRootIsPath("./life.md"), true);
  assert.equal(L.vaultRootIsPath("sub/life.md"), false);
  assert.equal(L.vaultRootIsPath("root.md"), false);
  assert.equal(L.vaultRootIsPath("_generated/tag_pages/topic/root.md"), false);
  assert.equal(L.vaultRootIsPath("_generated/tag_pages/topic/life.md"), false);

  assert.equal(L.rootCardParentIsRoot({ parent: "[[life]]" }), true);
  assert.equal(L.rootCardParentIsRoot({ parent: "[[LIFE]]" }), true);
  assert.equal(L.rootCardParentIsRoot({ parent: "[[life.md]]" }), true);
  assert.equal(L.rootCardParentIsRoot({ parent: "[[sub/life]]" }), false);
  assert.equal(L.rootCardParentIsRoot({ parent: "[[root]]" }), false);

  const model = L.vaultRootCardModel({
    path: "life.md",
    frontmatter: { type: "[[area]]", parent: "[[area]]", summary: "Vault home" },
    sourceText: "---\nsummary: Vault home\n---\n# Bugyi’s Obsidian\n",
    clock: "2026-12-28",
    areas: warmAreas(),
  });
  assert.ok(model);
  assert.equal(model.path, "life.md");
  assert.equal(model.title.text, "Bugyi’s Obsidian");
  assert.deepEqual(model.lint.map((item) => item.label), ["life has a type", "life has a parent"]);
  assert.equal(L.vaultRootCardModel({ path: "root.md", frontmatter: {} }), null);
  assert.equal(L.vaultRootCardModel({ path: "sub/life.md", frontmatter: {} }), null);
  assert.equal(L.vaultRootCardModel({ path: "_generated/tag_pages/topic/root.md", frontmatter: {} }), null);

  const doc = makeDoc();
  const card = L.rootCardBuildEl(doc, model, {});
  assert.equal(card.getAttribute("data-card-kind"), "root");
  assert.equal(card.getAttribute("data-root-source"), "life.md");
  assert.equal(card.getAttribute("aria-label"), "Life: Bugyi’s Obsidian");
  assert.equal(card.querySelector(".bob-property-card-kicker-species").textContent, "Life");
  assert.equal(card.querySelector(".bob-root-card-row-areas").querySelector(".bob-root-card-row-label").textContent, "AREAS");
  assert.equal(card.querySelector(".bob-root-card-row-life"), null);
});
