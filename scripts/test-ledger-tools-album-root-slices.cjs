"use strict";

const assert = require("node:assert/strict");
const Module = require("node:module");
const test = require("node:test");
const util = require("node:util");

const originalLoad = Module._load;
Module._load = function loadWithStubs(request, parent, isMain) {
  if (request === "obsidian") {
    return {
      MarkdownView: class {},
      MarkdownRenderChild: class { constructor(el) { this.containerEl = el; } },
      Modal: class {},
      Notice: class { constructor() {} },
      Plugin: class { constructor(app) { this.app = app; } addCommand() {} registerEditorExtension() {}
        registerEvent() {} registerMarkdownCodeBlockProcessor() {} registerMarkdownPostProcessor() {}
        registerInterval(handle) { return handle; } registerDomEvent() {} },
      Platform: { isDesktopApp: true },
      normalizePath: (value) => value,
      parseYaml: () => ({}),
    };
  }
  if (request === "@codemirror/state") return { Prec: { highest: (value) => value }, StateEffect: { define: () => ({ of: (v) => v, is: () => false }) }, RangeSetBuilder: class { add() {} finish() { return []; } } };
  if (request === "@codemirror/view") return { EditorView: class {}, keymap: { of: (v) => v }, ViewPlugin: { fromClass: () => ({}) }, Decoration: { none: {}, widget: () => ({}) }, WidgetType: class {} };
  return originalLoad.call(this, request, parent, isMain);
};
const LedgerToolsPlugin = require("../plugins/bob-ledger-tools/main.js");
const { helpers: H } = LedgerToolsPlugin;
Module._load = originalLoad;

function healthyAlbum(overrides = {}) {
  return {
    stem: "eat",
    path: "eat.md",
    title: "Eat",
    emoji: "🍽️",
    summary: "Places to eat.",
    noun: "restaurant",
    label: "Restaurant",
    plural: "restaurants",
    parent: "body",
    parent_kind: "area",
    owner: "body",
    root: "body",
    breadcrumb: ["body", "Eat"],
    fields: [{
      key: "status", label: "Status", kind: "choices", required: true, list: false,
      choices: [{ value: "to_try", label: "🔖 To try" }],
    }],
    group_field: "status",
    index_by: null,
    index_facets: [],
    records: 1,
    groups: [{ value: "to_try", label: "🔖 To try", count: 1, peek: ["One"] }],
    needs_status: 0,
    last_record: "2026-11-01",
    index: { state: "current" },
    issues: [],
    ...overrides,
  };
}

function slice(overrides = {}) {
  return {
    area_path: "dev.md",
    area_stem: "dev",
    area_title: "Dev",
    count: 11,
    last_record: "2026-04-03",
    lead: { value: "open", label: "Open", count: 8, peek: ["One", "Two", "Three", "Four"] },
    first_record_path: "podcasts/one.md",
    ...overrides,
  };
}

function rootAlbum(overrides = {}) {
  return healthyAlbum({
    stem: "podcasts",
    path: "podcasts.md",
    title: "Podcasts",
    emoji: "🎧",
    parent: "root",
    parent_kind: "root",
    root_album: true,
    owner: "root",
    root: "root",
    breadcrumb: ["Podcasts"],
    records: 15,
    groups: [{ value: "open", label: "Open", count: 12, peek: ["One"] }],
    slices: [slice(), slice({ area_path: "gtd.md", area_stem: "gtd", area_title: "GTD", count: 4, first_record_path: "podcasts/inbox.md", last_record: "2026-04-01" })],
    ...overrides,
  });
}

function indexed(albums, catalogs = []) {
  return H.albumIndexReport({
    ok: true,
    schema_version: 1,
    albums,
    catalogs,
    counts: { albums: albums.length, records: 0, roots: 1 },
  });
}

function wrapCatalog(kind, body) {
  const heading = kind[0].toUpperCase() + kind.slice(1);
  return ["---", 'type: "[[area]]"', "---", "", "# Host", "", `## ${heading}`, "", `> [!${kind}]`, ">", ...body, ""].join("\n");
}

function albumPlugin(report, extras = {}) {
  const state = {
    report,
    stale: false,
    refreshing: false,
    syncBusy: false,
    today: "2026-04-10",
    ...extras,
  };
  return {
    albumReportState: () => state,
    albumCatalogOptions: (path) => ({
      sourcePath: path,
      state,
      hue: "aqua",
      handlers: { sync() {}, retry() {}, openAlbum() {}, openSlice() {} },
    }),
  };
}

const { loadPluginWithVaultRoot } = require("./vault-root-test-helper.cjs");

test("list decode keeps extra slices and indexes them by normalized area_path", () => {
  const album = rootAlbum({
    slices: [
      slice(),
      slice({ area_path: "./GTD.md", area_stem: "gtd", area_title: "GTD", count: 4, first_record_path: "podcasts/inbox.md" }),
      slice({ area_path: "love.md", count: 0, first_record_path: "podcasts/none.md" }),
      { area_path: "job.md", count: 3 },
    ],
  });
  const decoded = H.albumDecodeListReport(JSON.stringify({
    ok: true,
    schema_version: 1,
    albums: [album],
    catalogs: [{ host: "body", path: "body.md", root: "body", state: "current", albums: 0, issues: [] }],
    counts: { albums: 1, records: 15, roots: 1 },
  }), "");
  assert.equal(decoded.ok, true, decoded.message || "");
  const report = decoded.report;
  assert.ok(report.slicesByAreaPath instanceof Map);
  assert.equal(report.slicesByAreaPath.get("dev.md").length, 1);
  assert.equal(report.slicesByAreaPath.get("GTD.md").length, 1, "./ prefix is stripped; vault case is kept");
  assert.equal(report.slicesByAreaPath.has("gtd.md"), false);
  assert.equal(report.slicesByAreaPath.has("love.md"), false, "zero-count slices stay omitted");
  assert.equal(report.slicesByAreaPath.has("job.md"), false, "malformed slices stay omitted");
  assert.equal(H.albumSliceCountForArea({ report }, "dev.md"), 1);
  assert.equal(H.albumSliceCountForArea({ report }, "./GTD.md"), 1);
  assert.equal(H.albumSliceCountForArea({ report }, "GTD.md"), 1);
});

test("a cold report without slices omits area rows instead of painting zeros", () => {
  const decoded = H.albumDecodeListReport(JSON.stringify({
    ok: true,
    schema_version: 1,
    albums: [healthyAlbum()],
    catalogs: [{ host: "body", path: "body.md", root: "body", state: "current", albums: 1, issues: [] }],
    counts: { albums: 1, records: 1, roots: 1 },
  }), "");
  assert.equal(decoded.ok, true);
  assert.equal(decoded.report.slicesByAreaPath.size, 0);
  assert.deepEqual(H.albumSlicesForArea({ report: decoded.report }, "body.md"), []);
  assert.equal(H.albumSliceCountForArea({ report: null }, "gtd.md"), 0);
  assert.equal(H.albumSliceCountForArea({}, "gtd.md"), 0);
});

test("one root album can appear on every area that has a positive slice", () => {
  const report = indexed([rootAlbum()]);
  assert.equal(H.albumSlicesForArea({ report }, "dev.md")[0].album.path, "podcasts.md");
  assert.equal(H.albumSlicesForArea({ report }, "gtd.md")[0].album.path, "podcasts.md");
  assert.deepEqual(H.albumSlicesForArea({ report }, "love.md"), []);
});

test("slice row copy uses the area-hued local count and the root-album accessible name", () => {
  const model = H.albumSliceRowModel(rootAlbum(), slice(), "2026-04-10");
  assert.equal(model.badge, "🌳 ROOT");
  assert.equal(model.count, "11 in Dev / 15");
  assert.equal(model.countAria, "Podcasts, root album, 11 records in Dev of 15 total");
  assert.equal(model.lead.tally, "8 open");
  assert.equal(model.lead.peek.length, 3);
  assert.equal(model.firstRecordPath, "podcasts/one.md");
  assert.equal(H.albumSliceRowModel(rootAlbum(), slice({ count: 0 }), "2026-04-10"), null);
  assert.equal(H.albumSliceCabinetSummary({ direct: 3, nested: 0, root: 2 }), "3 albums · 2 root");
  assert.equal(H.albumSliceCabinetSummary({ direct: 0, nested: 0, root: 2 }), "2 root albums");
  assert.equal(H.albumSliceCabinetSummary({ direct: 1, nested: 0, root: 0 }), "1 album");
  assert.equal(H.albumSliceCabinetSummary({ direct: 1, nested: 1, root: 0 }), "2 albums · 1 nested");
  assert.equal(H.albumSliceCabinetCount({ direct: 3, nested: 0, root: 2 }), 5);
});

test("Area Cards mount Albums for slice-only hosts and never offer Sync for those rows", () => {
  const report = indexed([rootAlbum()]);
  const plugin = albumPlugin(report);
  const applied = H.propertyCardCabinetHostApply(plugin, "albums", {
    path: "gtd.md", species: "area", source: "# GTD\n",
  });
  assert.ok(applied, "gtd.md mounts Albums from root slices with no stored catalog");
  assert.equal(applied.summary, "1 root album");
  assert.equal(applied.count, 1);
  assert.equal(applied.attention, null);
  assert.equal(applied.actions.length, 0);
  assert.equal(applied.region, null);
  assert.equal(applied.tally.root, 1);
  assert.equal(applied.reportCount, 0, "owned tally stays slice-free so Sync does not treat slices as a missing catalog");
});

test("owned catalog rows keep their stored summary and append a root count", () => {
  const source = wrapCatalog("albums", ["> - [[Loose]]", ">   - [[Nested]]"]);
  const scans = H.propertyCardCatalogRegions(source);
  assert.deepEqual(H.propertyCardCabinetHostSourceCounts(scans.albums.regions[0], "albums"), {
    direct: 1, nested: 1, closed: 0,
  });
  const withoutReport = H.propertyCardCabinetHostApply({}, "albums", {
    path: "dev.md", species: "area", source,
  });
  assert.equal(withoutReport.summary, "2 albums · 1 nested");
  assert.equal(withoutReport.count, 2);

  const report = indexed(
    [rootAlbum(), rootAlbum({ stem: "journal", path: "journal.md", title: "Journal", slices: [slice({ count: 2, first_record_path: "journal/a.md" })] })],
    [{ host: "dev", path: "dev.md", root: "dev", state: "current", albums: 2, issues: [] }],
  );
  const mixed = H.propertyCardCabinetHostApply(albumPlugin(report), "albums", {
    path: "dev.md", species: "area", source,
  });
  assert.equal(mixed.summary, "2 albums · 1 nested · 2 root");
  assert.equal(mixed.count, 4);
  assert.equal(mixed.attention, null);
});

class FakeNode {
  constructor(tag, doc, nodeType) {
    this.tag = tag;
    this.tagName = tag ? String(tag).toUpperCase() : "";
    this.nodeName = this.tagName || "#text";
    this.nodeType = nodeType || 1;
    this.doc = doc;
    this.ownerDocument = doc;
    this.parentNode = null;
    this._childNodes = [];
    this.attrs = new Map();
    this.listeners = new Map();
    this._text = "";
    this.disabled = false;
    this.isConnected = true;
    this.innerHTMLWrites = [];
  }
  [util.inspect.custom]() { return `FakeNode(${this.nodeName})`; }
  get children() { return this._childNodes.filter((node) => node.nodeType === 1); }
  get childNodes() { return this._childNodes; }
  get className() { return this.getAttribute("class") || ""; }
  set className(value) { this.setAttribute("class", value); }
  get classList() {
    const node = this;
    return {
      add(name) {
        const set = new Set(String(node.className || "").split(/\s+/).filter(Boolean));
        set.add(name);
        node.className = Array.from(set).join(" ");
      },
      contains(name) { return String(node.className || "").split(/\s+/).includes(name); },
    };
  }
  get textContent() {
    if (this.nodeType === 3) return this._text;
    return this._childNodes.map((child) => child.textContent).join("");
  }
  set textContent(value) {
    this._text = String(value);
    if (this.nodeType === 1) {
      this._childNodes = [];
      if (this._text) {
        const text = new FakeNode("", this.doc, 3);
        text._text = this._text;
        text.parentNode = this;
        this._childNodes.push(text);
      }
    }
  }
  setAttribute(name, value) { this.attrs.set(name, String(value)); }
  getAttribute(name) { return this.attrs.has(name) ? this.attrs.get(name) : null; }
  removeAttribute(name) { this.attrs.delete(name); }
  appendChild(child) {
    if (child.parentNode && child.parentNode !== this) child.parentNode.removeChild(child);
    child.parentNode = this;
    this._childNodes.push(child);
    return child;
  }
  removeChild(child) {
    const at = this._childNodes.indexOf(child);
    if (at !== -1) {
      this._childNodes.splice(at, 1);
      child.parentNode = null;
    }
    return child;
  }
  remove() { if (this.parentNode) this.parentNode.removeChild(this); }
  addEventListener(type, handler) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(handler);
  }
  fire(type, extra = {}) {
    const event = { type, preventDefault() { this.prevented = true; }, stopPropagation() {}, ...extra };
    for (const handler of this.listeners.get(type) || []) handler(event);
    return event;
  }
  contains(node) { return node === this || this._childNodes.some((child) => child.contains?.(node)); }
  matches(selector) { return selectorParts(selector).some((part) => matchPart(this, part)); }
  closest(selector) {
    let node = this;
    while (node) {
      if (node.nodeType === 1 && node.matches(selector)) return node;
      node = node.parentNode;
    }
    return null;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  querySelectorAll(selector) {
    const parts = selectorParts(selector);
    const found = [];
    const walk = (node) => {
      if (node.nodeType === 1 && parts.some((part) => matchPart(node, part))) found.push(node);
      for (const child of node._childNodes || []) walk(child);
    };
    for (const child of this._childNodes) walk(child);
    return found;
  }
}

function selectorParts(selector) {
  return String(selector).split(",").map((part) => part.trim()).filter(Boolean);
}

function matchPart(node, selector) {
  let rest = selector;
  let tag = "*";
  const tagMatch = /^[a-zA-Z][\w-]*/.exec(rest);
  if (tagMatch) {
    tag = tagMatch[0].toUpperCase();
    rest = rest.slice(tagMatch[0].length);
  }
  const classes = [];
  const attrs = [];
  while (rest) {
    const cls = /^\.([\w-]+)/.exec(rest);
    if (cls) { classes.push(cls[1]); rest = rest.slice(cls[0].length); continue; }
    const attr = /^\[([^\]]+)\]/.exec(rest);
    if (attr) {
      const body = attr[1];
      const eq = body.indexOf("=");
      if (eq === -1) attrs.push({ name: body, value: null });
      else attrs.push({ name: body.slice(0, eq), value: body.slice(eq + 1).replace(/^["']|["']$/g, "") });
      rest = rest.slice(attr[0].length);
      continue;
    }
    return false;
  }
  if (tag !== "*" && node.tagName !== tag) return false;
  const className = String(node.getAttribute("class") || "");
  for (const name of classes) {
    if (!className.split(/\s+/).includes(name)) return false;
  }
  for (const attr of attrs) {
    const actual = node.getAttribute(attr.name);
    if (attr.value === null) { if (actual === null) return false; }
    else if (actual !== attr.value) return false;
  }
  return true;
}

function makeDoc() {
  const doc = {
    createElement(tag) { return new FakeNode(tag, doc, 1); },
    createTextNode(text) {
      const node = new FakeNode("", doc, 3);
      node._text = String(text);
      return node;
    },
  };
  return doc;
}

function el(doc, tag, attrs = {}, children = []) {
  const node = doc.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) {
    if (name === "className" || name === "class") node.className = value;
    else if (name === "text") node.appendChild(doc.createTextNode(value));
    else node.setAttribute(name, value);
  }
  for (const child of children) {
    if (typeof child === "string") node.appendChild(doc.createTextNode(child));
    else node.appendChild(child);
  }
  return node;
}

test("owned rows keep their stored links and ROOT slice rows paint after a quiet divider", () => {
  const doc = makeDoc();
  const owned = el(doc, "li", {}, [
    el(doc, "strong", {}, [el(doc, "a", { class: "internal-link", "data-href": "eat.md" }, ["Eat"])]),
  ]);
  const callout = el(doc, "div", { class: "callout", "data-callout": "albums" }, [
    el(doc, "div", { class: "callout-title" }, ["Albums"]),
    el(doc, "div", { class: "callout-content" }, [el(doc, "ul", {}, [owned])]),
  ]);
  const opened = [];
  const report = indexed([healthyAlbum({ records: 4 }), rootAlbum()]);
  H.albumPaintCallout(callout, {
    sourcePath: "dev.md",
    hue: "aqua",
    state: { report, today: "2026-04-10", stale: false, syncBusy: false },
    metadataCache: { getFirstLinkpathDest: (target) => ({ path: target.endsWith(".md") ? target : `${target}.md` }) },
    vault: { getAbstractFileByPath: (path) => ({ path }) },
    handlers: {
      openGroup() {},
      openAlbum(path, event) { opened.push(["album", path, event?.ctrlKey === true]); },
      openSlice(path, event) { opened.push(["slice", path, event?.ctrlKey === true]); },
    },
  });
  const rows = callout.querySelectorAll(".bob-album-root-row");
  assert.equal(rows.length, 1);
  assert.ok(callout.querySelector(".bob-album-root-divider"));
  assert.match(rows[0].textContent, /Podcasts/);
  assert.match(rows[0].querySelector(".bob-album-root-badge").textContent, /ROOT/);
  assert.equal(rows[0].querySelector(".bob-album-slice-count").getAttribute("aria-label"),
    "Podcasts, root album, 11 records in Dev of 15 total");
  assert.equal(owned.querySelector("a").getAttribute("data-href"), "eat.md");
  rows[0].querySelector("a.internal-link").fire("click", { ctrlKey: false });
  rows[0].querySelector(".bob-album-slice-count").fire("click", { ctrlKey: true });
  assert.deepEqual(opened, [["album", "podcasts.md", false], ["slice", "podcasts/one.md", true]]);
});

test("slice-only cabinet bodies paint ROOT rows without a missing-catalog Sync", () => {
  const doc = makeDoc();
  const container = el(doc, "div", {});
  const report = indexed([rootAlbum()]);
  const plugin = albumPlugin(report);
  const host = H.propertyCardCabinetHostPaintAlbumSlices(plugin, "albums", {
    doc, path: "gtd.md", container, view: null,
  }, { state: plugin.albumReportState(), tally: { root: 1 } });
  assert.ok(host);
  const row = host.querySelector(".bob-album-root-row");
  assert.ok(row);
  assert.equal(host.querySelectorAll(".bob-album-root-divider").length, 0);
  assert.equal(host.querySelectorAll(".bob-album-action").length, 0);
  assert.match(row.textContent, /Podcasts/);
  assert.match(row.textContent, /4 in GTD/);
});

test("configured vault.root_file=life paints 🌳 LIFE slice badges while keeping data-album-slice=root", () => {
  const { helpers: L } = loadPluginWithVaultRoot("bob-ledger-tools", { rootFile: "life" });
  const album = rootAlbum({ parent: "life", owner: "life", root: null });
  const model = L.albumSliceRowModel(album, slice(), "2026-04-10");
  assert.equal(model.badge, "🌳 LIFE");
  const doc = makeDoc();
  const container = el(doc, "div", {});
  const report = L.albumIndexReport({
    ok: true, schema_version: 1, albums: [album], catalogs: [],
    counts: { albums: 1, records: 15, roots: 1 },
  });
  const state = { report, stale: false, refreshing: false, syncBusy: false, today: "2026-04-10" };
  const plugin = {
    albumReportState: () => state,
    albumCatalogOptions: (p) => ({
      sourcePath: p, state, hue: "aqua",
      handlers: { sync() {}, retry() {}, openAlbum() {}, openSlice() {} },
    }),
  };
  const host = L.propertyCardCabinetHostPaintAlbumSlices(plugin, "albums", {
    doc, path: "dev.md", container, view: null,
  }, { state, tally: { root: 1 } });
  const row = host.querySelector(".bob-album-root-row");
  assert.equal(row.querySelector(".bob-album-root-badge").textContent, "🌳 LIFE");
  assert.equal(row.querySelector(".bob-album-chips").getAttribute("data-album-slice"), "root");
  // Empty badge on the model falls back to the configured badge in DOM too.
  const fallbackRow = L.albumBuildSliceRow(doc, { ...model, badge: "" }, {});
  assert.equal(fallbackRow.querySelector(".bob-album-root-badge").textContent, "🌳 LIFE");
});
