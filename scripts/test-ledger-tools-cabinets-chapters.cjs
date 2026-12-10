// Focused tests for the Ref Card Chapters cabinet: stored-catalog parse,
// ownership, header/spine, fail-open matching, and paint-never-spawns.
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");

class TestPlugin {
  constructor(app) { this.app = app; }
}

const originalLoad = Module._load;
Module._load = function loadObsidianStubs(request, parent, isMain) {
  if (request === "obsidian") {
    return {
      MarkdownView: class {},
      Notice: class { constructor() {} },
      Platform: { isDesktopApp: true },
      Plugin: TestPlugin,
      normalizePath: (value) => value,
      parseYaml: () => ({}),
    };
  }
  if (request === "@codemirror/state") return { Prec: { highest: (value) => value } };
  if (request === "@codemirror/view") return { EditorView: class {}, keymap: { of: (value) => value } };
  if (request === "@codemirror/language") return { syntaxTree: () => ({ resolveInner: () => null }) };
  return originalLoad.call(this, request, parent, isMain);
};

let LedgerToolsPlugin;
try {
  LedgerToolsPlugin = require("../plugins/bob-ledger-tools/main.js");
} finally {
  Module._load = originalLoad;
}

const { helpers: H } = LedgerToolsPlugin;
assert.ok(typeof H.cabinetChaptersAppliesFor === "function", "chapters helpers are exported");

const {
  CABINET_CHAPTERS_KIND,
  PROPERTY_CARD_CABINET_KINDS,
  cabinetChaptersParseRegion,
  cabinetChaptersJoin,
  cabinetChaptersHeader,
  cabinetChaptersSpineGeometry,
  cabinetChaptersFormatLength,
  cabinetChaptersRemainingLength,
  cabinetChaptersRingState,
  cabinetChaptersStateLabel,
  cabinetChaptersAppliesFor,
  cabinetChaptersPaintKeyFor,
  cabinetChaptersBuildBody,
  cabinetChaptersEnsureSubscription,
  cabinetChaptersAcquireSubscription,
  cabinetChaptersMountCandidate,
  cabinetChaptersMountStack,
  cabinetChaptersMountClaim,
  cabinetChaptersReleaseAllForPlugin,
  cabinetChaptersResetForTests,
  cabinetChaptersRegisterProvider,
  propertyCardCatalogRegionForHide,
  propertyCardCabinetNumbering,
  propertyCardCabinetIsOpen,
  propertyCardCabinetStateResetForTests,
  propertyCardCabinetProvidersResetForTests,
  resetPropertyCardCabinetDefaultsCache,
  propertyCardCabinetConfiguredOpen,
} = H;

class FakeNode {
  constructor(tag, ownerDocument, text) {
    this.tagName = String(tag || "").toUpperCase();
    this.ownerDocument = ownerDocument;
    this.nodeType = tag ? 1 : 3;
    this.children = [];
    this.parentNode = null;
    this.attrs = new Map();
    this.listeners = new Map();
    this._text = text || "";
    const self = this;
    this.classList = {
      add(name) { self.setAttribute("class", [...new Set([...(self.getAttribute("class") || "").split(/\s+/).filter(Boolean), name])].join(" ")); },
      contains(name) { return (self.getAttribute("class") || "").split(/\s+/).includes(name); },
    };
  }
  get textContent() { return this.nodeType === 3 ? this._text : this.children.map((child) => child.textContent).join(""); }
  set textContent(value) { this._text = String(value); if (this.nodeType === 1) this.children = [new FakeNode("", this.ownerDocument, this._text)]; }
  get firstChild() { return this.children[0] || null; }
  setAttribute(name, value) { this.attrs.set(String(name), String(value)); }
  getAttribute(name) { return this.attrs.has(String(name)) ? this.attrs.get(String(name)) : null; }
  appendChild(node) { if (node.parentNode) node.parentNode.removeChild(node); node.parentNode = this; this.children.push(node); return node; }
  removeChild(node) { const index = this.children.indexOf(node); if (index >= 0) this.children.splice(index, 1); node.parentNode = null; return node; }
  addEventListener(type, callback) { const items = this.listeners.get(type) || []; items.push(callback); this.listeners.set(type, items); }
  querySelectorAll(selector) {
    const found = [];
    const walk = (node) => {
      for (const child of node.children || []) {
        if (child.nodeType === 1 && child.matches?.(selector)) found.push(child);
        walk(child);
      }
    };
    walk(this);
    return found;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  matches(selector) {
    const cls = /^\.([\w-]+)$/.exec(selector);
    const attr = /^\[([\w-]+)(?:="([^"]*)")?\]$/.exec(selector);
    return Boolean((cls && this.classList.contains(cls[1]))
      || (attr && this.attrs.has(attr[1]) && (attr[2] === undefined || this.getAttribute(attr[1]) === attr[2])));
  }
}

function fakeDoc() {
  let createdCount = 0;
  const doc = {
    createElement(tag) { createdCount += 1; return new FakeNode(tag, this); },
    createTextNode(text) { createdCount += 1; return new FakeNode("", this, String(text)); },
  };
  Object.defineProperty(doc, "createdCount", { get: () => createdCount });
  return doc;
}

const CATALOG = [
  "> [!chapters]+ Chapters",
  "> 4 chapters · 1 h 10 min",
  "> ###### Part I",
  "> - [[book_fine#^ch-01|1. Opening · 17 min]]",
  "> - [[book_fine#^ch-02|2. The Long One · 40 min]]",
  "> ###### Part II",
  "> - [[book_fine#^ch-03|3. Blocked · 8 min]]",
  "> - [[book_fine#^ch-04|4. Skipped · 5 min]]",
].join("\n");

const SOURCE = [
  "---",
  'type: "[[ref]]"',
  "---",
  "",
  "# Fine Book",
  "",
  "## Chapters",
  "",
  CATALOG,
  "",
  "## Highlights",
  "",
].join("\n");

function chapterRow(id, title, symbol, statusName, minutes, extra = {}) {
  return {
    block_id: id,
    title,
    link: `[[book_fine.md#^${id}]]`,
    status_symbol: symbol,
    status_name: statusName,
    length: { kind: "minutes", value: minutes },
    locator: { kind: "pdf_page", value: extra.page || 1 },
  };
}

function bookSummary() {
  return {
    project: "book_fine.md",
    chapters: {
      total: 4,
      read: 1,
      skipped: 1,
      current: { block_id: "ch-02", title: "2. The Long One", link: "[[book_fine.md#^ch-02]]", status_symbol: "*", status_name: "Next" },
    },
  };
}

function detailBook() {
  const summary = bookSummary();
  summary.chapters.rows = [
    chapterRow("ch-01", "1. Opening", "x", "Done", 17),
    chapterRow("ch-02", "2. The Long One", "*", "Next", 40),
    chapterRow("ch-03", "3. Blocked", "?", "Blocked", 8),
    chapterRow("ch-04", "4. Skipped", "-", "Cancelled", 5),
  ];
  return summary;
}

function makePlugin(options = {}) {
  const requests = [];
  const subscribers = [];
  let unsubscribeCount = 0;
  const book = options.book === undefined ? bookSummary() : options.book;
  const detail = options.detail === undefined
    ? { status: "ready", book: detailBook(), summary: bookSummary(), stale: false }
    : options.detail;
  const plugin = {
    app: {
      isMobile: false,
      metadataCache: {
        getFirstLinkpathDest(target) {
          const raw = String(target || "");
          const path = /\.md$/i.test(raw) ? raw : `${raw}.md`;
          return { path };
        },
      },
    },
    refNoteCardSourceCache: new Map([["ref/book_fine.md", options.source || SOURCE]]),
    refLibraryReportRow: (path) => {
      if (options.row === null) return null;
      if (options.row) return options.row;
      return book ? { path, book, book_status: "valid" } : { path, book: null, book_status: "missing" };
    },
    apiRefLibraryDetailCached: () => detail,
    apiRefLibraryDetailRequest: (path) => {
      requests.push(path);
      return Promise.resolve(detail);
    },
    apiRefLibraryDetailSubscribe: (callback, opts) => {
      subscribers.push({ callback, opts });
      callback(detail);
      return () => { unsubscribeCount += 1; };
    },
    scheduleRefNoteCardRefresh() { plugin.refreshes = (plugin.refreshes || 0) + 1; },
    requests,
    subscribers,
    get unsubscribeCount() { return unsubscribeCount; },
  };
  return plugin;
}

function resetAll() {
  propertyCardCabinetProvidersResetForTests();
  propertyCardCabinetStateResetForTests();
  resetPropertyCardCabinetDefaultsCache();
  cabinetChaptersResetForTests();
}

test("chapters kind sits at rank 50 and numbers as cabinet 1", () => {
  assert.equal(CABINET_CHAPTERS_KIND, "chapters");
  assert.equal(PROPERTY_CARD_CABINET_KINDS.chapters.rank, 50);
  assert.equal(PROPERTY_CARD_CABINET_KINDS.chapters.noun, "Chapters");
  assert.equal(PROPERTY_CARD_CABINET_KINDS.chapters.role, "content");
  assert.deepEqual(propertyCardCabinetNumbering(["chapters"]), [{ kind: "chapters", number: 1 }]);
  assert.deepEqual(
    propertyCardCabinetNumbering(["chapters", "properties"]),
    [{ kind: "chapters", number: 1 }],
    "Properties stays 0 and is not a numbered extra",
  );
});

test("parse keeps writer part headings, links, and empty catalogs", () => {
  const parsed = cabinetChaptersParseRegion({ lines: CATALOG.split("\n") });
  assert.equal(parsed.empty, false);
  assert.equal(parsed.tally, "4 chapters · 1 h 10 min");
  assert.deepEqual(parsed.ids, ["ch-01", "ch-02", "ch-03", "ch-04"]);
  assert.equal(parsed.items.filter((item) => item.kind === "part").length, 2);
  assert.equal(parsed.items.filter((item) => item.kind === "chapter").length, 4);
  const empty = cabinetChaptersParseRegion({ lines: ["> [!chapters]+ Chapters", "> No confident chapter source yet."] });
  assert.equal(empty.empty, true);
});

test("join enriches stored rows without inventing JSON-only chapters", () => {
  const parsed = cabinetChaptersParseRegion({ lines: CATALOG.split("\n") });
  const join = cabinetChaptersJoin(parsed, { status: "ready", book: detailBook() }, bookSummary(), makePlugin());
  assert.equal(join.match, "valid");
  const chapters = join.items.filter((item) => item.kind === "chapter");
  assert.equal(chapters.length, 4);
  assert.equal(chapters[0].ringState, "done");
  assert.equal(chapters[1].current, true);
  assert.equal(chapters[2].ringState, "blocked");
  assert.equal(chapters[3].ringState, "cancelled");
  assert.equal(chapters[3].stateLabel, "Skipped");
});

test("detail-ready unmatched or duplicate block ids fail matching", () => {
  const parsed = cabinetChaptersParseRegion({ lines: CATALOG.split("\n") });
  const missing = detailBook();
  missing.chapters.rows = missing.chapters.rows.slice(0, 3);
  missing.chapters.total = 3;
  const plugin = makePlugin();
  const unmatched = cabinetChaptersJoin(parsed, { status: "ready", book: missing }, bookSummary(), plugin);
  assert.equal(unmatched.match, "invalid");
  const extra = detailBook();
  extra.chapters.rows.push(chapterRow("ch-05", "Extra", " ", "Ready", 3));
  extra.chapters.total = 5;
  assert.equal(cabinetChaptersJoin(parsed, { status: "ready", book: extra }, bookSummary(), plugin).match, "invalid");
  const dupSource = CATALOG.replace("ch-02", "ch-01");
  const dupParsed = cabinetChaptersParseRegion({ lines: dupSource.split("\n") });
  const dup = cabinetChaptersJoin(dupParsed, { status: "ready", book: detailBook() }, bookSummary(), plugin);
  assert.equal(dup.match, "invalid");
});

test("same block id in a foreign project cannot prove stored catalog ownership", () => {
  const parsed = cabinetChaptersParseRegion({ lines: CATALOG.split("\n") });
  const book = detailBook();
  book.project = "book_other.md";
  for (const row of book.chapters.rows) row.link = `[[book_other.md#^${row.block_id}]]`;
  book.chapters.current.link = "[[book_other.md#^ch-02]]";
  const join = cabinetChaptersJoin(parsed, { status: "ready", book }, bookSummary(), makePlugin());
  assert.equal(join.match, "invalid");
});

test("cold or incomplete detail cannot establish ownership", () => {
  const parsed = cabinetChaptersParseRegion({ lines: CATALOG.split("\n") });
  const cold = cabinetChaptersJoin(parsed, { status: "loading", book: bookSummary() }, bookSummary(), makePlugin());
  assert.equal(cold.match, "incomplete");
  assert.equal(cold.items.filter((item) => item.kind === "chapter")[0].enriched, false);
});

test("header uses bob totals, skipped, remaining length, and never a percentage", () => {
  const parsed = cabinetChaptersParseRegion({ lines: CATALOG.split("\n") });
  const join = cabinetChaptersJoin(parsed, { status: "ready", book: detailBook() }, bookSummary(), makePlugin());
  const header = cabinetChaptersHeader(join, bookSummary());
  assert.equal(header.count, 4);
  assert.match(header.summary, /1 of 4 read/);
  assert.match(header.summary, /1 skipped/);
  assert.match(header.summary, /up next 2\. The Long One/);
  assert.match(header.summary, /40 min/);
  assert.match(header.summary, /left/);
  assert.doesNotMatch(header.summary, /%/);
  assert.equal(header.count, bookSummary().chapters.total);
});

test("remaining length sums only same-unit known open lengths including current", () => {
  const parsed = cabinetChaptersParseRegion({ lines: CATALOG.split("\n") });
  const join = cabinetChaptersJoin(parsed, { status: "ready", book: detailBook() }, bookSummary(), makePlugin());
  const remaining = cabinetChaptersRemainingLength(join);
  assert.equal(remaining.kind, "minutes");
  assert.equal(remaining.value, 40 + 8);
  const mixedBook = detailBook();
  mixedBook.chapters.rows[1].length = { kind: "pages", value: 12 };
  const mixed = cabinetChaptersJoin(parsed, { status: "ready", book: mixedBook }, bookSummary(), makePlugin());
  assert.equal(cabinetChaptersRemainingLength(mixed), null);
});

test("zero-chapter books do not acquire a progress fraction", () => {
  const header = cabinetChaptersHeader({ items: [{ kind: "empty", text: "No confident chapter source yet." }], empty: true }, {
    project: "book_empty.md",
    chapters: { total: 0, read: 0, skipped: 0, current: null },
  });
  assert.equal(header.count, 0);
  assert.equal(header.summary, "No chapters");
  assert.doesNotMatch(header.summary, /\d+ of \d+/);
});

test("spine is proportional for positive comparable lengths and equal otherwise", () => {
  const parsed = cabinetChaptersParseRegion({ lines: CATALOG.split("\n") });
  const join = cabinetChaptersJoin(parsed, { status: "ready", book: detailBook() }, bookSummary(), makePlugin());
  const spine = cabinetChaptersSpineGeometry(join);
  assert.equal(spine.proportional, true);
  assert.ok(spine.segments[1].weight > spine.segments[0].weight);
  const unknown = cabinetChaptersJoin(parsed, { status: "missing", book: bookSummary() }, bookSummary(), makePlugin());
  const equal = cabinetChaptersSpineGeometry(unknown);
  assert.equal(equal.proportional, false);
  assert.equal(equal.unavailable, true);
  assert.equal(new Set(equal.segments.map((segment) => segment.weight)).size, 1);
});

test("known 1:999 lengths retain exact proportional flex weights", () => {
  const source = [
    "> [!chapters] Chapters", "> - [[book_fine#^small|Small]]", "> - [[book_fine#^large|Large]]",
  ].join("\n");
  const parsed = cabinetChaptersParseRegion({ lines: source.split("\n") });
  const book = { project: "book_fine.md", chapters: { total: 2, read: 0, skipped: 0, current: null } };
  const detail = { status: "ready", book: { ...book, chapters: { ...book.chapters, rows: [
    chapterRow("small", "Small", " ", "Ready", 1), chapterRow("large", "Large", " ", "Ready", 999),
  ] } } };
  const join = cabinetChaptersJoin(parsed, detail, book, makePlugin());
  const geometry = cabinetChaptersSpineGeometry(join);
  assert.equal(geometry.proportional, true);
  assert.equal(geometry.segments[0].weight, 0.001);
  assert.equal(geometry.segments[1].weight, 0.999);
  const doc = fakeDoc();
  const spine = H.cabinetChaptersBuildSpine(doc, geometry);
  assert.equal(spine.querySelectorAll(".bob-chapters-spine-segment")[0].getAttribute("style"), "flex: 0.1 1 0");
  assert.equal(spine.querySelectorAll(".bob-chapters-spine-segment")[1].getAttribute("style"), "flex: 99.9 1 0");
});

test("provider applies only to book refs with a valid stored catalog", () => {
  resetAll();
  const plugin = makePlugin();
  const applied = cabinetChaptersAppliesFor(plugin, { path: "ref/book_fine.md", species: "ref", source: SOURCE });
  assert.ok(applied);
  assert.equal(applied.count, 4);
  assert.ok(applied.plan && !applied.plan.damage);
  assert.equal(cabinetChaptersAppliesFor(plugin, { path: "ref/book_fine.md", species: "area", source: SOURCE }), null);
  const nonBook = makePlugin({ book: null, detail: { status: "missing", book: null, summary: null } });
  assert.equal(cabinetChaptersAppliesFor(nonBook, { path: "ref/attention.md", species: "ref", source: SOURCE }), null);
});

test("invalid matching when detail is ready does not mount", () => {
  resetAll();
  const missing = detailBook();
  missing.chapters.rows = missing.chapters.rows.slice(0, 2);
  const plugin = makePlugin({ detail: { status: "ready", book: missing, summary: bookSummary() } });
  assert.equal(cabinetChaptersAppliesFor(plugin, { path: "ref/book_fine.md", species: "ref", source: SOURCE }), null);
});

test("applies, paintKey, and buildBody never request detail", () => {
  resetAll();
  const plugin = makePlugin();
  cabinetChaptersAppliesFor(plugin, { path: "ref/book_fine.md", species: "ref", source: SOURCE });
  cabinetChaptersPaintKeyFor(plugin, "ref/book_fine.md");
  const doc = fakeDoc();
  const container = doc.createElement("div");
  const parsed = cabinetChaptersParseRegion({ lines: CATALOG.split("\n") });
  const join = cabinetChaptersJoin(parsed, plugin.apiRefLibraryDetailCached(), bookSummary(), plugin);
  cabinetChaptersBuildBody(plugin, { doc, container, path: "ref/book_fine.md", join });
  assert.deepEqual(plugin.requests, []);
});

test("mounted subscriptions explicitly request detail; paint still does not", () => {
  resetAll();
  const plugin = makePlugin();
  cabinetChaptersEnsureSubscription(plugin, "ref/book_fine.md");
  assert.equal(plugin.subscribers.length, 1);
  assert.equal(plugin.subscribers[0].opts.path, "ref/book_fine.md");
  assert.deepEqual(plugin.requests, ["ref/book_fine.md"]);
  cabinetChaptersReleaseAllForPlugin(plugin);
});

function bookStack(species = "ref", inEmbed = false) {
  const card = { getAttribute: (name) => name === "data-card-kind" ? species : null };
  return {
    isConnected: true,
    closest(selector) {
      if (selector === "[data-card-kind]") return card;
      if (inEmbed && selector.includes("markdown-embed")) return {};
      return null;
    },
  };
}

test("provider mount shares one per-reference subscription and releases on last view", () => {
  resetAll();
  const plugin = makePlugin();
  const first = cabinetChaptersMountStack(plugin, { path: "ref/book_fine.md", stack: bookStack() });
  const second = cabinetChaptersMountStack(plugin, { path: "ref/book_fine.md", stack: bookStack() });
  assert.equal(typeof first, "function");
  assert.equal(typeof second, "function");
  assert.equal(plugin.subscribers.length, 1);
  assert.deepEqual(plugin.requests, ["ref/book_fine.md"]);
  first();
  assert.equal(plugin.unsubscribeCount, 0);
  plugin.subscribers[0].callback({ status: "ready", stale: true, error: { code: "failed" }, book: bookSummary() });
  assert.equal(plugin.refreshes, 1);
  second();
  second();
  assert.equal(plugin.unsubscribeCount, 1);
});

test("provider does not load detail for non-book, embedded, or non-Ref stacks", () => {
  resetAll();
  const plugin = makePlugin();
  assert.equal(cabinetChaptersMountCandidate(plugin, { path: "ref/book_fine.md", stack: bookStack("area") }), false);
  assert.equal(cabinetChaptersMountCandidate(plugin, { path: "ref/book_fine.md", stack: bookStack("ref", true) }), false);
  assert.equal(cabinetChaptersMountStack(plugin, { path: "ref/book_fine.md", stack: bookStack("area") }), null);
  assert.equal(plugin.subscribers.length, 0);
  assert.deepEqual(plugin.requests, []);
});

test("closed mount validates a built replacement before asking for an absorption claim", () => {
  resetAll();
  const plugin = makePlugin();
  const applied = cabinetChaptersAppliesFor(plugin, { path: "ref/book_fine.md", species: "ref", source: SOURCE });
  const doc = fakeDoc();
  const release = cabinetChaptersMountClaim(plugin, {
    path: "ref/book_fine.md", species: "ref", source: SOURCE, applied,
    panel: { ownerDocument: doc }, view: null,
  });
  assert.equal(release, null);
  assert.ok(doc.createdCount > 0, "detached replacement body was validated even while closed");
});

test("count-based defaults use total chapters and zero never opens", () => {
  resetAll();
  const plugin = makePlugin();
  const applied = cabinetChaptersAppliesFor(plugin, { path: "ref/book_fine.md", species: "ref", source: SOURCE });
  assert.equal(applied.count, 4);
  const injected = {
    parseYaml: () => ({ cabinets: { ref: { chapters: { open_up_to: 5 } } } }),
    fsModule: {
      readFileSync: () => "cabinets:\n",
      statSync: () => ({ mtimeMs: 11, size: 24 }),
    },
    configPath: "/tmp/bob-test/chapters-open-up-to.yml",
  };
  assert.equal(propertyCardCabinetConfiguredOpen("ref", "chapters", { ...injected, count: 4 }), true);
  assert.equal(propertyCardCabinetConfiguredOpen("ref", "chapters", { ...injected, count: 0 }), false);
  assert.equal(propertyCardCabinetIsOpen("ref/book_fine.md", "chapters", { species: "ref", count: 0, ...injected }), false);
});

test("count for defaults is book.chapters.total, not the stored tally caption", () => {
  resetAll();
  const book = bookSummary();
  book.chapters.total = 17;
  const ids = Array.from({ length: 17 }, (_, index) => `ch-${String(index + 1).padStart(2, "0")}`);
  const detail = detailBook();
  detail.chapters.total = ids.length;
  detail.chapters.rows = ids.map((id, index) => chapterRow(
    id,
    `Chapter ${index + 1}`,
    index === 0 ? "x" : index === 1 ? "*" : " ",
    index === 0 ? "Done" : index === 1 ? "Next" : "Ready",
    1,
  ));
  const source = SOURCE.replace(CATALOG, [
    "> [!chapters]+ Chapters",
    "> 4 chapters · 1 h 10 min",
    ...ids.map((id, index) => `> - [[book_fine#^${id}|${index + 1}. Chapter ${index + 1}]]`),
  ].join("\n"));
  const plugin = makePlugin({ book, detail: { status: "ready", book: detail, summary: book, stale: false }, source });
  const applied = cabinetChaptersAppliesFor(plugin, { path: "ref/book_fine.md", species: "ref", source: SOURCE });
  assert.equal(applied.count, 17);
  assert.match(applied.summary, /1 of 17 read/);
  assert.doesNotMatch(applied.summary, /4 of 4/);
});

test("stale ready detail still mounts stored rows", () => {
  resetAll();
  const plugin = makePlugin({
    detail: { status: "ready", book: detailBook(), summary: bookSummary(), stale: true },
  });
  const applied = cabinetChaptersAppliesFor(plugin, { path: "ref/book_fine.md", species: "ref", source: SOURCE });
  assert.ok(applied);
  assert.equal(applied.join.stale, true);
  assert.equal(applied.join.match, "valid");
  assert.equal(applied.meta, "stale");
});

test("identity-invalid stale detail cannot own or open the stored catalog", () => {
  resetAll();
  const plugin = makePlugin({ detail: {
    status: "ready", book: detailBook(), summary: bookSummary(), stale: true,
    error: { code: "identity-changed" },
  } });
  assert.equal(cabinetChaptersAppliesFor(plugin, { path: "ref/book_fine.md", species: "ref", source: SOURCE }), null);
  assert.throws(() => H.cabinetChaptersBuildBodyFor(plugin, {
    path: "ref/book_fine.md", species: "ref", source: SOURCE, doc: fakeDoc(), container: fakeDoc().createElement("div"),
  }), /no stored catalog/);
});

test("empty catalog still mounts with count 0 and never auto-opens", () => {
  resetAll();
  const emptySource = SOURCE.replace(CATALOG, "> [!chapters]+ Chapters\n> No confident chapter source yet.");
  const book = { project: "book_fine.md", chapters: { total: 0, read: 0, skipped: 0, current: null } };
  const plugin = makePlugin({
    book,
    source: emptySource,
    detail: { status: "ready", book, summary: book },
  });
  const applied = cabinetChaptersAppliesFor(plugin, { path: "ref/book_fine.md", species: "ref", source: emptySource });
  assert.ok(applied);
  assert.equal(applied.count, 0);
  assert.equal(applied.summary, "No chapters");
  assert.equal(propertyCardCabinetIsOpen("ref/book_empty.md", "chapters", { species: "ref", count: 0 }), false);
});

test("applies does not subscribe", () => {
  resetAll();
  const plugin = makePlugin();
  cabinetChaptersAppliesFor(plugin, { path: "ref/book_fine.md", species: "ref", source: SOURCE });
  assert.equal(plugin.subscribers.length, 0);
  assert.deepEqual(plugin.requests, []);
});

test("plugin CSS covers fallback callout, spine states, forced-colors, and reduced-motion", () => {
  const css = fs.readFileSync(path.join(__dirname, "../plugins/bob-ledger-tools/styles.css"), "utf8");
  assert.match(css, /\.callout\[data-callout="chapters"\]/);
  assert.match(css, /--bob-area-aqua/);
  assert.match(css, /\.bob-chapters-spine-segment\[data-state="done"\]/);
  assert.match(css, /\.bob-chapters-spine-segment\[data-state="current"\]/);
  assert.match(css, /\.bob-chapters-spine-segment\[data-state="blocked"\]/);
  assert.match(css, /\.bob-chapters-spine-segment\[data-state="cancelled"\]::after/);
  assert.match(css, /\.bob-chapters-spine[\s\S]*prefers-reduced-motion/);
  assert.match(css, /\.bob-chapters-spine[\s\S]*forced-colors: active/);
});

test("body paints spine, part labels, rings, and skipped glyph host", () => {
  const doc = fakeDoc();
  const container = doc.createElement("div");
  const parsed = cabinetChaptersParseRegion({ lines: CATALOG.split("\n") });
  const join = cabinetChaptersJoin(parsed, { status: "ready", book: detailBook() }, bookSummary(), makePlugin());
  assert.equal(cabinetChaptersBuildBody(makePlugin(), { doc, container, path: "ref/book_fine.md", join }), true);
  const html = container.textContent;
  assert.match(html, /Part I/);
  assert.match(html, /1\. Opening/);
  assert.match(html, /Skipped/);
  const spine = container.querySelector(".bob-chapters-spine");
  assert.ok(spine);
  assert.equal(spine.getAttribute("data-lengths"), "proportional");
  const skipped = container.querySelectorAll(".bob-chapters-row").find((row) => row.getAttribute("data-block-id") === "ch-04");
  assert.ok(skipped);
  assert.equal(skipped.getAttribute("data-state"), "cancelled");
});

test("source bytes are not rewritten by parse or join", () => {
  const original = SOURCE;
  const plugin = makePlugin({ source: original });
  cabinetChaptersAppliesFor(plugin, { path: "ref/book_fine.md", species: "ref", source: original });
  assert.equal(plugin.refNoteCardSourceCache.get("ref/book_fine.md"), original);
  assert.equal(SOURCE, original);
});

test("unknown symbols keep a truthful label instead of Done", () => {
  assert.equal(cabinetChaptersRingState(">"), null);
  assert.equal(cabinetChaptersStateLabel(null, "Queued"), "Queued");
  assert.equal(cabinetChaptersStateLabel("cancelled", "Cancelled"), "Skipped");
});

test("formatLength matches the catalog writer's minutes phrasing", () => {
  assert.equal(cabinetChaptersFormatLength({ kind: "minutes", value: 17 }), "17 min");
  assert.equal(cabinetChaptersFormatLength({ kind: "minutes", value: 60 }), "1 h");
  assert.equal(cabinetChaptersFormatLength({ kind: "minutes", value: 221 }), "3 h 41 min");
  assert.equal(cabinetChaptersFormatLength({ kind: "pages", value: 12 }), "12 pages");
});

test("provider registration is idempotent and tears down", () => {
  resetAll();
  const plugin = makePlugin();
  const first = cabinetChaptersRegisterProvider(plugin);
  const second = cabinetChaptersRegisterProvider(plugin);
  assert.equal(first, second);
  assert.equal(typeof plugin.cabinetChaptersUnregister, "function");
  assert.equal(first(), true);
});
