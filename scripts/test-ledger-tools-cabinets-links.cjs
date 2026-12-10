// Focused tests for the derived record Links cabinet (bob-cli-wc.3):
// provider gating, display projection, thresholds, hosting digests,
// subscriptions, body/snippets/navigation, and the Walk footer.
"use strict";

const assert = require("node:assert/strict");
const Module = require("node:module");
const test = require("node:test");
const appliedIcons = [];

const originalLoad = Module._load;
Module._load = function loadWithObsidianStubs(request, parent, isMain) {
  if (request === "obsidian") {
    return {
      MarkdownView: class {},
      Notice: class {},
      Platform: { isDesktopApp: true },
      Plugin: class {},
      normalizePath: (value) => value,
      setIcon(element, name) {
        appliedIcons.push(name);
        element?.setAttribute?.("data-icon", name);
      },
    };
  }
  if (request === "@codemirror/state") return { Prec: { highest: (value) => value } };
  if (request === "@codemirror/view") return { EditorView: {}, keymap: { of: (value) => value } };
  return originalLoad.call(this, request, parent, isMain);
};
const LedgerToolsPlugin = require("../plugins/bob-ledger-tools/main.js");
const { helpers: H } = LedgerToolsPlugin;
Module._load = originalLoad;

const {
  CABINET_LINKS_KIND,
  PROPERTY_CARD_CABINET_KINDS,
  cabinetLinksAppliesFor,
  cabinetLinksPaintKeyFor,
  cabinetLinksProjectionFor,
  cabinetLinksNewestVisiblePosition,
  cabinetLinksFirstVisiblePosition,
  cabinetLinksSetReveal,
  cabinetLinksRevealFor,
  cabinetLinksBuildBody,
  cabinetLinksEnsureSubscription,
  cabinetLinksReleaseSubscription,
  cabinetLinksReleaseAllForPlugin,
  cabinetLinksSyncRecordSubscriptions,
  cabinetLinksHandleBuilt,
  cabinetLinksResetForTests,
  cabinetLinksRegisterProvider,
  linksWalkerFooterRecordWalk,
  linksWalkerFooterView,
  cabinetLinksFormatDate,
  recordLinkIndexMentionStamp,
  cabinetLinksAlbumTitle,
  cabinetLinksGroupChipVisible,
  cabinetLinksRevealMention,
  propertyCardCabinetNumbering,
  propertyCardCabinetIsOpen,
  propertyCardCabinetSetOpen,
  propertyCardCabinetRegisterMount,
  propertyCardCabinetRequestRepaint,
  propertyCardCabinetProvidersResetForTests,
  propertyCardCabinetStateResetForTests,
  propertyCardFootRegisterMount,
  propertyCardFootReleasePath,
  propertyCardFootResetAll,
  recordLinkIndexResetForTests,
  resetPropertyCardCabinetDefaultsCache,
} = H;

assert.ok(typeof cabinetLinksAppliesFor === "function", "links helpers are exported");

function resetAll() {
  propertyCardCabinetProvidersResetForTests();
  propertyCardCabinetStateResetForTests();
  propertyCardFootResetAll();
  recordLinkIndexResetForTests();
  resetPropertyCardCabinetDefaultsCache();
  cabinetLinksResetForTests();
}

function link(target, line, ch = 0, displayText = "", original = "") {
  const raw = original || "[[" + target + (displayText ? "|" + displayText : "") + "]]";
  const end = { line, col: ch + raw.length };
  return { link: target, displayText, original: raw, position: { start: { line, col: ch }, end } };
}

function linksWorld() {
  const files = new Map();
  const caches = new Map();
  const reads = new Map();
  let bodyReads = 0;
  const sources = new Map();
  const frontmatter = (title, extra = {}) => ({
    type: "[[record]]", parent: "[[eat]]", title, status: "open", created: "2026-12-01", ...extra,
  });
  const add = (path, fm, cache = {}) => {
    files.set(path, { path, extension: "md" });
    caches.set(path, { frontmatter: fm, links: [], embeds: [], frontmatterLinks: [], tags: [], listItems: [], sections: [], ...cache });
  };
  add("eat.md", { type: "[[album]]", title: "Eat" });
  const walkA = [link("eat/c", 0, 0, "‹ Charlie"), link("eat", 0, 0, "↑ Eat"), link("eat/b", 0, 0, "Bravo ›")];
  walkA[1].position.start.col = walkA[0].position.end.col + 3;
  walkA[1].position.end.col = walkA[1].position.start.col + walkA[1].original.length;
  walkA[2].position.start.col = walkA[1].position.end.col + 3;
  walkA[2].position.end.col = walkA[2].position.start.col + walkA[2].original.length;
  add("eat/a.md", frontmatter("Alpha"), {
    links: [
      ...walkA,
      link("eat/b", 4, 2),
      link("eat/b", 5, 2),
      link("eat/c", 6, 0),
      link("eat/d", 10, 6),
      link("eat/b", 9, 9),
      link("eat/missing", 12, 2),
    ],
    tags: [{ tag: "#hide", position: { start: { line: 7, col: 4 }, end: { line: 7, col: 9 } } }],
    listItems: [
      { task: "", parent: -1, position: { start: { line: 7, col: 0 }, end: { line: 10, col: 16 } } },
      { task: "", parent: 7, position: { start: { line: 8, col: 2 }, end: { line: 8, col: 18 } } },
      { task: "", parent: 7, position: { start: { line: 9, col: 2 }, end: { line: 9, col: 18 } } },
      { task: "", parent: 7, position: { start: { line: 10, col: 2 }, end: { line: 10, col: 18 } } },
    ],
    sections: [{ type: "paragraph", position: { start: { line: 0, col: 0 }, end: { line: 0, col: walkA[2].position.end.col } } }],
  });
  add("eat/b.md", frontmatter("Bravo", { status: "done" }), { links: [link("eat/a", 4, 2)] });
  add("eat/c.md", frontmatter("Charlie"), {
    links: [link("eat/a", 8, 2)],
    tags: [{ tag: "#hide", position: { start: { line: 7, col: 4 }, end: { line: 7, col: 9 } } }],
    listItems: [
      { task: "", parent: -1, position: { start: { line: 7, col: 0 }, end: { line: 8, col: 24 } } },
      { task: "", parent: 7, position: { start: { line: 8, col: 2 }, end: { line: 8, col: 24 } } },
    ],
  });
  add("eat/d.md", frontmatter("Delta"), {});
  add("eat/e.md", frontmatter("Echo"), { links: [link("eat/ghost", 3, 0)] });
  add("eat/f.md", frontmatter("Foxtrot"), { links: [link("eat/a", 4, 2)] });
  add("quiet.md", { type: "[[album]]", title: "Quiet" });
  add("quiet/only.md", { type: "[[record]]", parent: "[[quiet]]", title: "Only" });
  sources.set("eat/a.md", [
    "## Notes",
    "- **2026-12-01 08:30** See [[eat/b|Bravo]] and keep snake_case.",
    "- plain line",
    "- plain line",
    "- *2026-12-08 09:15* — cross ref [[eat/b]] here",
    "- *2026-12-09 07:00* — second b mention [[eat/b]]",
    "- plain line",
    "- hidden root #hide",
    "  - hidden [[eat/c]] mention",
    "  - hidden [[eat/b]] mention",
    "  - hidden [[eat/d]] mention",
    "- plain line",
    "- plain line",
    "- points at [[eat/missing]]",
  ].join("\n"));
  sources.set("eat/b.md", ["## Notes", "- plain", "- plain", "- plain", "- back to [[eat/a]]"].join("\n"));
  sources.set("eat/c.md", [
    "## Notes",
    "- plain",
    "- plain",
    "- plain",
    "- plain",
    "- plain",
    "- plain",
    "- hidden root #hide",
    "  - hidden [[eat/a]] mention",
  ].join("\n"));
  sources.set("eat/f.md", ["## Notes", "- plain", "- plain", "- plain", "- from f [[eat/a]]"].join("\n"));
  const metaHandlers = new Map();
  const vaultHandlers = new Map();
  const on = (table) => (event, callback) => {
    const rows = table.get(event) || [];
    rows.push(callback);
    table.set(event, rows);
    return { event, callback };
  };
  const fire = (table, event, ...args) => { for (const callback of table.get(event) || []) callback(...args); };
  const resolve = (raw, sourcePath) => {
    const target = String(raw || "").split("|", 1)[0].split("#", 1)[0].split("^", 1)[0].replace(/\.md$/i, "");
    const dir = String(sourcePath || "").split("/").slice(0, -1).join("/");
    const candidates = target.includes("/") ? [target, target + ".md"] : [`${dir}/${target}.md`, `${target}.md`];
    for (const candidate of candidates) if (files.has(candidate)) return files.get(candidate);
    return null;
  };
  const metadataCache = {
    resolvedLinks: {},
    unresolvedLinks: {},
    getFileCache(file) {
      const path = file?.path || "";
      reads.set(path, (reads.get(path) || 0) + 1);
      return caches.get(path) || null;
    },
    getFirstLinkpathDest: resolve,
    on: on(metaHandlers),
  };
  const vault = {
    getAbstractFileByPath: (path) => files.get(path) || null,
    getMarkdownFiles: () => [...files.values()],
    cachedRead: async (file) => { bodyReads += 1; return sources.get(file?.path || "") || ""; },
    on: on(vaultHandlers),
  };
  return {
    app: { vault, metadataCache },
    files, caches, reads, sources,
    get bodyReads() { return bodyReads; },
    fireMetadata: (event, ...args) => fire(metaHandlers, event, ...args),
    setCache: (path, spec) => caches.set(path, spec),
  };
}

function pluginFor(world) {
  return { app: world.app, registerEvent: (ref) => ref };
}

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
    const self = this;
    this.classList = {
      add(name) { self.setAttribute("class", [...new Set([...(self.getAttribute("class") || "").split(/\s+/).filter(Boolean), name])].join(" ")); },
      remove(name) { self.setAttribute("class", (self.getAttribute("class") || "").split(/\s+/).filter((item) => item && item !== name).join(" ")); },
      contains(name) { return (self.getAttribute("class") || "").split(/\s+/).includes(name); },
    };
  }
  get textContent() { return this.nodeType === 3 ? this._text : this.children.map((child) => child.textContent).join(""); }
  set textContent(value) { this._text = String(value); if (this.nodeType === 1) this.children = [new FakeNode("", this.ownerDocument, this._text)]; }
  get firstChild() { return this.children[0] || null; }
  get isConnected() { let item = this; while (item) { if (item.root === true) return true; item = item.parentNode; } return false; }
  setAttribute(name, value) { this.attrs.set(String(name), String(value)); }
  getAttribute(name) { return this.attrs.has(String(name)) ? this.attrs.get(String(name)) : null; }
  removeAttribute(name) { this.attrs.delete(String(name)); }
  appendChild(node) { if (node.parentNode) node.parentNode.removeChild(node); node.parentNode = this; this.children.push(node); return node; }
  removeChild(node) { const index = this.children.indexOf(node); if (index >= 0) this.children.splice(index, 1); node.parentNode = null; return node; }
  remove() { if (this.parentNode) this.parentNode.removeChild(this); }
  contains(node) { return node === this || this.children.some((child) => child.contains(node)); }
  closest(selector) {
    const cls = /^\.([\w-]+)$/.exec(selector);
    let item = this;
    while (item) {
      if (cls && item.classList && item.classList.contains(cls[1])) return item;
      item = item.parentNode;
    }
    return null;
  }
  matches(selector) {
    const cls = /^\.([\w-]+)$/.exec(selector);
    const attr = /^\[([\w-]+)(?:="([^"]*)")?\]$/.exec(selector);
    const tag = /^[A-Za-z][\w-]*$/.exec(selector);
    const tagCls = /^([A-Za-z][\w-]*)\.([\w-]+)$/.exec(selector);
    return Boolean((cls && this.classList.contains(cls[1]))
      || (attr && this.attrs.has(attr[1]) && (attr[2] === undefined || this.getAttribute(attr[1]) === attr[2]))
      || (tag && this.tagName === tag[0].toUpperCase())
      || (tagCls && this.tagName === tagCls[1].toUpperCase() && this.classList.contains(tagCls[2])));
  }
  querySelectorAll(selector) {
    const found = [];
    const parts = selector.split(",").map((part) => part.trim()).filter(Boolean);
    const walk = (node) => {
      for (const child of node.children || []) {
        if (child.nodeType === 1 && parts.some((part) => child.matches(part))) found.push(child);
        walk(child);
      }
    };
    walk(this);
    return found;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  addEventListener(type, callback) { const items = this.listeners.get(type) || []; items.push(callback); this.listeners.set(type, items); }
}

function fakeDoc() {
  return {
    createElement(tag) { return new FakeNode(tag, this); },
    createTextNode(text) { return new FakeNode("", this, String(text)); },
  };
}

function fakeRoot(doc) {
  const root = doc.createElement("div");
  root.root = true;
  return root;
}

const flush = () => new Promise((resolve) => { setTimeout(resolve, 10); });

test("links kind sits at rank 68 and is the record's only numbered extra", () => {
  assert.equal(CABINET_LINKS_KIND, "links");
  assert.equal(PROPERTY_CARD_CABINET_KINDS.links.rank, 68);
  assert.equal(PROPERTY_CARD_CABINET_KINDS.links.noun, "Links");
  assert.equal(PROPERTY_CARD_CABINET_KINDS.links.role, "content");
  assert.deepEqual(propertyCardCabinetNumbering(["links"]), [{ kind: "links", number: 1 }]);
});

test("provider gates to canonical record hosts", () => {
  resetAll();
  const world = linksWorld();
  const plugin = pluginFor(world);
  assert.equal(cabinetLinksAppliesFor(plugin, { path: "eat/a.md", species: "album" }), null);
  assert.equal(cabinetLinksAppliesFor(plugin, { path: "eat/a.md", species: "track" }), null);
  const applies = cabinetLinksAppliesFor(plugin, { path: "eat/a.md", species: "record" });
  assert.ok(applies && typeof applies.summary === "string");
  assert.match(applies.summary, /(?:⇄|→|←) \d+/);
  assert.equal(cabinetLinksAppliesFor(plugin, { path: "eat/a.md", species: "" }) !== null, true,
    "empty species falls back to the canonical record check");
});

test("summary counts unique neighbours and merges a two-way neighbour onto one row", () => {
  resetAll();
  const world = linksWorld();
  const plugin = pluginFor(world);
  const projection = cabinetLinksProjectionFor(plugin, "eat/a.md");
  assert.equal(projection.state, "warm");
  const paths = projection.rows.map((row) => row.path);
  assert.deepEqual([...new Set(paths)], paths, "neighbour paths are unique");
  assert.deepEqual(paths, ["eat/b.md", "eat/c.md", "eat/f.md"],
    "⇄ rows, then remaining → rows, then ← rows, each in index walk order");
  const bravo = projection.rows.find((row) => row.path === "eat/b.md");
  assert.equal(bravo.direction, "both");
  assert.equal(bravo.out.visibleCount, 2, "the walk line is excluded while authored body mentions deduplicate");
  assert.equal(bravo.in.visibleCount, 1);
  const charlie = projection.rows.find((row) => row.path === "eat/c.md");
  assert.equal(charlie.direction, "out");
  assert.equal(charlie.out.visibleCount, 1);
  assert.equal(charlie.in, null, "a hidden-only inbound half stays off the displayed row");
  const foxtrot = projection.rows.find((row) => row.path === "eat/f.md");
  assert.equal(foxtrot.direction, "in");
  assert.equal(foxtrot.in.visibleCount, 1);
  assert.equal(foxtrot.out, null);
  assert.equal(projection.hiddenOnly, 2, "unique neighbours with a hidden-only half: Charlie and Delta");
  assert.equal(projection.count, projection.rows.length);
  const applies = cabinetLinksAppliesFor(plugin, { path: "eat/a.md", species: "record" });
  assert.equal(applies.count, projection.count, "threshold count agrees with the body projection");
  assert.equal(applies.summary, "⇄ 1 · → 1 · ← 1 · 2 hidden");
  assert.deepEqual(projection.broken.map((row) => row.path), ["eat/missing.md"]);
  assert.ok(applies.attention && applies.attention.count === 1, "broken targets get an attention chip");
  assert.equal(applies.problems, "links-broken:1");
});

test("hidden-only and broken-only results mount while warm-empty mounts nothing", () => {
  resetAll();
  const world = linksWorld();
  const plugin = pluginFor(world);
  const hiddenOnly = cabinetLinksProjectionFor(plugin, "eat/d.md");
  assert.ok(hiddenOnly, "hidden-only neighbours still mount a cabinet");
  assert.equal(hiddenOnly.out.length, 0);
  assert.equal(hiddenOnly.in.length, 0, "hidden-only rows are excluded from the displayed count");
  assert.equal(hiddenOnly.rows.length, 0);
  assert.equal(hiddenOnly.hiddenOnly, 1);
  assert.equal(cabinetLinksAppliesFor(plugin, { path: "eat/d.md", species: "record" }).summary, "none · 1 hidden");
  const revealed = (() => {
    cabinetLinksSetReveal("eat/d.md", true);
    return cabinetLinksProjectionFor(plugin, "eat/d.md");
  })();
  assert.equal(revealed.in.length, 1);
  assert.equal(revealed.count, 1, "Show hidden presents hidden-only rows without writing frontmatter");
  assert.equal(cabinetLinksRevealFor("eat/d.md"), true, "reveal persists across repaint");
  cabinetLinksSetReveal("eat/d.md", false);
  const brokenOnly = cabinetLinksProjectionFor(plugin, "eat/e.md");
  assert.ok(brokenOnly, "broken-only results mount");
  assert.deepEqual(brokenOnly.broken.map((row) => row.path), ["eat/ghost.md"]);
  assert.equal(cabinetLinksAppliesFor(plugin, { path: "eat/e.md", species: "record" }).summary, "none");
  assert.equal(cabinetLinksAppliesFor(plugin, { path: "quiet/only.md", species: "record" }), null,
    "warm-empty mounts nothing");
});

test("never-warm cold mounts nothing while last-warm rows persist through a cold window", () => {
  resetAll();
  const world = linksWorld();
  const plugin = pluginFor(world);
  world.setCache("quiet/only.md", null);
  world.fireMetadata("changed", world.files.get("quiet/only.md"));
  assert.equal(cabinetLinksAppliesFor(plugin, { path: "quiet/only.md", species: "record" }), null,
    "a never-warm cold host mounts nothing and is never recorded as warm-empty");
  const warm = cabinetLinksProjectionFor(plugin, "eat/a.md");
  assert.equal(warm.state, "warm");
  world.setCache("eat/a.md", null);
  world.fireMetadata("changed", world.files.get("eat/a.md"));
  const cold = cabinetLinksProjectionFor(plugin, "eat/a.md");
  assert.equal(cold.state, "cold");
  assert.ok(cold.out.length > 0, "a previously warm mount retains its rows during a cold window");
  assert.match(cabinetLinksAppliesFor(plugin, { path: "eat/a.md", species: "record" }).summary, /updating/,
    "cold mounts carry a quiet updating stamp");
});

test("paint key agrees with the projection and reveal invalidates the digest", () => {
  resetAll();
  const world = linksWorld();
  const plugin = pluginFor(world);
  const before = cabinetLinksPaintKeyFor(plugin, "eat/d.md");
  assert.notEqual(before, "links-empty");
  cabinetLinksSetReveal("eat/d.md", true);
  const after = cabinetLinksPaintKeyFor(plugin, "eat/d.md");
  assert.notEqual(after, before, "reveal state is part of the paint key");
  cabinetLinksSetReveal("eat/d.md", false);
  assert.equal(cabinetLinksPaintKeyFor(plugin, "eat/d.md"), before);
});

test("threshold opens 1..10, stays closed at 0, 11, and unknown counts", () => {
  resetAll();
  const stubFs = (text) => ({
    readFileSync: () => text,
    statSync: () => ({ mtimeMs: 1, size: text.length }),
  });
  const opts = (count) => ({
    species: "record",
    count,
    fsModule: stubFs("cabinets:\n  record:\n    links: { open_up_to: 10 }\n"),
    parseYaml: () => ({ cabinets: { record: { links: { open_up_to: 10 } } } }),
    configPath: "/tmp/links-threshold/config.yml",
  });
  resetPropertyCardCabinetDefaultsCache();
  assert.equal(propertyCardCabinetIsOpen("eat/a.md", "links", opts(10)), true, "10 opens");
  resetPropertyCardCabinetDefaultsCache();
  assert.equal(propertyCardCabinetIsOpen("eat/b.md", "links", opts(11)), false, "11 stays closed");
  resetPropertyCardCabinetDefaultsCache();
  assert.equal(propertyCardCabinetIsOpen("eat/c.md", "links", opts(0)), false, "zero never opens");
  resetPropertyCardCabinetDefaultsCache();
  assert.equal(propertyCardCabinetIsOpen("eat/c.md", "links", {
    species: "record",
    fsModule: stubFs("x"),
    parseYaml: () => ({ cabinets: { record: { links: { open_up_to: 10 } } } }),
    configPath: "/tmp/links-threshold-unknown/config.yml",
  }), false, "unknown counts stay closed");
  resetPropertyCardCabinetDefaultsCache();
  assert.equal(propertyCardCabinetIsOpen("eat/a.md", "links", opts(5)), true);
  assert.equal(propertyCardCabinetIsOpen("eat/a.md", "links", opts(11)), true,
    "a latched open choice holds while the cabinet is read");
  resetPropertyCardCabinetDefaultsCache();
  propertyCardCabinetSetOpen("eat/a.md", "links", true);
  assert.equal(propertyCardCabinetIsOpen("eat/a.md", "links", opts(99)), true,
    "an explicit session choice always wins over config");
  propertyCardCabinetSetOpen("eat/a.md", "links", false);
});

test("every mounted record path holds one shared subscription, released with its mounts", () => {
  resetAll();
  const world = linksWorld();
  const plugin = pluginFor(world);
  const doc = fakeDoc();
  const root = fakeRoot(doc);
  const foot = doc.createElement("div");
  root.appendChild(foot);
  propertyCardFootRegisterMount(foot, "quiet/only.md", "foot-1", "record");
  cabinetLinksSyncRecordSubscriptions(plugin);
  assert.equal(cabinetLinksReleaseAllForPlugin(plugin), 1, "one shared subscription per mounted path");
  cabinetLinksSyncRecordSubscriptions(plugin);
  assert.equal(cabinetLinksReleaseAllForPlugin(plugin), 1, "repeated paints share it, never one per repaint");
  propertyCardFootReleasePath("quiet/only.md");
  cabinetLinksSyncRecordSubscriptions(plugin);
  assert.equal(cabinetLinksReleaseAllForPlugin(plugin), 0, "stale paths release with their mounts");
});

test("a mounted warm-empty host gains its inbound link when the source changes", async () => {
  resetAll();
  const world = linksWorld();
  const plugin = pluginFor(world);
  const doc = fakeDoc();
  const root = fakeRoot(doc);
  const foot = doc.createElement("div");
  root.appendChild(foot);
  propertyCardFootRegisterMount(foot, "eat/b.md", "foot-2", "record");
  cabinetLinksSyncRecordSubscriptions(plugin);
  const repaints = [];
  const view = {};
  const stack = doc.createElement("div");
  root.appendChild(stack);
  propertyCardCabinetRegisterMount(plugin, view, "eat/b.md", stack, () => { repaints.push("eat/b.md"); return true; });
  assert.equal(cabinetLinksAppliesFor(plugin, { path: "eat/b.md", species: "record" }).count, 1);
  const cache = world.caches.get("eat/a.md");
  cache.links.push(link("eat/b", 20, 0));
  world.fireMetadata("changed", world.files.get("eat/a.md"));
  await flush();
  assert.ok(repaints.length > 0, "the index notification repaints the mounted host");
  assert.equal(cabinetLinksProjectionFor(plugin, "eat/b.md").in[0].visibleCount, 3,
    "multiplicity follows the source edit");
});

test("closed cabinets read no bodies; open ones read each body source once for dates and snippets", async () => {
  resetAll();
  const world = linksWorld();
  world.caches.get("eat/a.md").frontmatterLinks.push({ link: "eat/b", key: "related" });
  world.caches.get("eat/c.md").frontmatterLinks.push({ link: "eat/b", key: "related" });
  const plugin = { app: world.app, recordSheetOpenSource: () => {} };
  const readsBefore = world.bodyReads;
  cabinetLinksProjectionFor(plugin, "eat/b.md");
  cabinetLinksPaintKeyFor(plugin, "eat/b.md");
  assert.equal(world.bodyReads, readsBefore, "applies and paintKey never read bodies");
  const doc = fakeDoc();
  const root = fakeRoot(doc);
  const container = doc.createElement("div");
  root.appendChild(container);
  const projection = cabinetLinksProjectionFor(plugin, "eat/b.md");
  cabinetLinksBuildBody(plugin, { doc, container, path: "eat/b.md", view: null, component: null, container, readingScope: null });
  await flush();
  const snippets = container.querySelectorAll("[data-links-snippet]");
  assert.ok(snippets.length > 0, "incoming rows carry snippet buttons");
  assert.equal(world.bodyReads, readsBefore + 1, "the body-bearing incoming source is read once for the merged row's date and snippet");
  for (const button of snippets) {
    assert.notEqual(button.textContent, "…", "late reads fill the reserved snippet line");
    assert.equal(button.classList.contains("is-loading"), false);
  }
  assert.match(container.textContent, /second b mention/, "snippet text strips stamps and Markdown");
  assert.match(container.textContent, /Dec 9/, "the newest visible mention stamp supplies the row date");
  assert.equal(snippets.some((button) => String(button.getAttribute("data-links-snippet")).startsWith("eat/c.md\u0000")), false,
    "a frontmatter-only incoming row has no snippet button");
  assert.doesNotMatch(container.textContent, /Open source mention/, "frontmatter-only mentions never show the placeholder");
  void projection;
});

test("live Record Link dates and cabinet snippets follow ListItemCache sibling ancestry", async () => {
  resetAll();
  const world = linksWorld();
  const plugin = pluginFor(world);
  const sourceText = [
    "## Notes",
    "- *2026-12-08 10:00* — older root",
    "  - first child",
    "  - second sibling older mention [[eat/b|Bravo]]",
    "- *2026-12-09 10:00* — newer root",
    "  - sibling subtree",
    "    - nested child",
    "  - later sibling",
    "    - child",
    "      - grandchild newest mention [[eat/b|Bravo]]",
  ].join("\n");
  assert.equal(recordLinkIndexMentionStamp(sourceText, { line: 3 }), "2026-12-08");
  assert.equal(recordLinkIndexMentionStamp(sourceText, { line: 9 }), "2026-12-09");
  const listItem = (line, parent, end = line) => ({
    task: "", parent,
    position: { start: { line, col: 0 }, end: { line: end, col: 80 } },
  });
  const sourceFile = world.files.get("eat/a.md");
  const sourceCache = world.caches.get("eat/a.md");
  sourceCache.links = [link("eat/b", 3), link("eat/b", 9)];
  sourceCache.tags = [];
  sourceCache.listItems = [
    listItem(1, -1, 3), listItem(2, 1), listItem(3, 1),
    listItem(4, -1, 9), listItem(5, 4), listItem(6, 5),
    listItem(7, 4), listItem(8, 7), listItem(9, 8),
  ];
  assert.equal(sourceCache.listItems.some((item) => Object.prototype.hasOwnProperty.call(item, "original")), false,
    "Obsidian ListItemCache entries do not provide original text");

  // Prime the real index, then feed the same event Obsidian sends after a file edit.
  cabinetLinksProjectionFor(plugin, "eat/b.md");
  world.sources.set("eat/a.md", sourceText);
  world.fireMetadata("changed", sourceFile, sourceText);

  const projection = cabinetLinksProjectionFor(plugin, "eat/b.md");
  const inbound = projection.in.find((row) => row.path === "eat/a.md");
  assert.equal(inbound.newestDate, "2026-12-09",
    `the row date comes from the newest first-level owner stamp: ${JSON.stringify(inbound.positions)}`);
  assert.deepEqual(cabinetLinksNewestVisiblePosition(inbound), {
    line: 9, ch: 0, date: "2026-12-09",
  }, "the latest dated sibling subtree owns the selected mention");

  const doc = fakeDoc();
  const root = fakeRoot(doc);
  const container = doc.createElement("div");
  root.appendChild(container);
  cabinetLinksBuildBody(plugin, {
    doc, container, path: "eat/b.md", view: null, component: null, container, readingScope: null,
  });
  await flush();
  assert.match(container.textContent, /Dec 9/);
  assert.match(container.textContent, /grandchild newest mention Bravo/,
    "the cabinet snippet comes from the newest-dated mention");
  assert.doesNotMatch(container.textContent, /second sibling older mention/,
    "an older dated mention does not replace the newest snippet");
});

test("a hidden-only record notice keeps the painted rows and lets an in-flight snippet finish", async () => {
  resetAll();
  const world = linksWorld();
  const plugin = pluginFor(world);
  const doc = fakeDoc();
  const root = fakeRoot(doc);
  const stack = doc.createElement("div");
  const container = doc.createElement("div");
  root.appendChild(stack);
  stack.appendChild(container);
  const view = { file: { path: "eat/b.md" }, dom: root };
  let repaints = 0;
  propertyCardCabinetRegisterMount(plugin, view, "eat/b.md", stack, () => { repaints += 1; return true; });
  cabinetLinksEnsureSubscription(plugin, "eat/b.md");
  assert.equal(cabinetLinksHandleBuilt(plugin), 1, "the first subscribed paint records its actual row digest");
  repaints = 0;
  world.fireMetadata("changed", world.files.get("eat/a.md"), world.sources.get("eat/a.md"));
  await flush();
  cabinetLinksHandleBuilt(plugin);
  repaints = 0;
  const focus = doc.createElement("button");
  doc.activeElement = focus;
  let finishSource;
  let delayedReads = 0;
  const originalCachedRead = world.app.vault.cachedRead;
  world.app.vault.cachedRead = async (file) => {
    if (file?.path === "eat/a.md") {
      delayedReads += 1;
      return new Promise((resolve) => { finishSource = resolve; });
    }
    return originalCachedRead(file);
  };
  cabinetLinksBuildBody(plugin, { doc, container, path: "eat/b.md", view, component: null, readingScope: null });
  await flush();
  const readsWithPendingBody = world.bodyReads + delayedReads;
  assert.equal(typeof finishSource, "function", "the visible inbound snippet is waiting on its source read");

  const hiddenEdit = world.sources.get("eat/a.md").split("\n");
  hiddenEdit[7] = "- *2026-12-10 10:00* — hidden root #hide";
  world.fireMetadata("changed", world.files.get("eat/a.md"), hiddenEdit.join("\n"));
  await flush();
  assert.equal(repaints, 0, "a hidden-only stamp change does not rebuild the painted rows");
  assert.equal(world.bodyReads + delayedReads, readsWithPendingBody, "the notification starts no new cachedRead");
  assert.equal(doc.activeElement, focus, "the open card keeps focus");

  finishSource(world.sources.get("eat/a.md"));
  await flush();
  const snippets = container.querySelectorAll("[data-links-snippet]");
  assert.ok(snippets.some((button) => /second b mention/.test(button.textContent)),
    "the pending visible snippet completes after the hidden-only notification");
});

test("late reads after detach paint nothing and failures keep the link", async () => {
  resetAll();
  const world = linksWorld();
  const plugin = { app: world.app, recordSheetOpenSource: () => {} };
  const doc = fakeDoc();
  const root = fakeRoot(doc);
  const container = doc.createElement("div");
  root.appendChild(container);
  cabinetLinksBuildBody(plugin, { doc, container, path: "eat/b.md", view: null, component: null, container, readingScope: null });
  container.remove();
  await flush();
  const snippets = container.querySelectorAll("[data-links-snippet]");
  for (const button of snippets) {
    assert.equal(button.textContent, "…", "detached late reads paint nothing");
  }
  world.app.vault.cachedRead = async () => { throw new Error("gone"); };
  const failing = { app: world.app, recordSheetOpenSource: () => {} };
  const doc2 = fakeDoc();
  const root2 = fakeRoot(doc2);
  const container2 = doc2.createElement("div");
  root2.appendChild(container2);
  cabinetLinksBuildBody(failing, { doc: doc2, container: container2, path: "eat/b.md", view: null, component: null, container: container2, readingScope: null });
  await flush();
  const links = container2.querySelectorAll("a.internal-link");
  assert.ok(links.length > 0, "a quiet read failure drops no valid neighbour link");
});

test("body lists one merged row per neighbour with a direction pill", () => {
  resetAll();
  const world = linksWorld();
  const plugin = { app: world.app, recordSheetOpenSource: () => {} };
  const doc = fakeDoc();
  const root = fakeRoot(doc);
  const container = doc.createElement("div");
  root.appendChild(container);
  cabinetLinksBuildBody(plugin, { doc, container, path: "eat/a.md", view: null, component: null, container, readingScope: null });
  assert.doesNotMatch(container.textContent, /LINKS TO/);
  assert.doesNotMatch(container.textContent, /LINKED FROM/);
  assert.match(container.textContent, /BROKEN · 1/);
  assert.match(container.textContent, /not in Eat/, "broken targets name the album display title without creating a note");
  assert.match(container.textContent, /Show hidden \(2\)/);
  const shown = container.querySelectorAll("[data-links-hidden]");
  assert.equal(shown.length, 0, "hidden-only rows stay hidden until revealed");
  const rows = container.querySelectorAll("li.bob-cabinet-links-row").filter((node) => !node.classList.contains("bob-cabinet-links-row-broken"));
  const hrefs = rows.map((row) => row.querySelector("a.internal-link")?.getAttribute("data-href")).filter(Boolean);
  assert.deepEqual(hrefs, ["eat/b.md", "eat/c.md", "eat/f.md"]);
  assert.equal(new Set(hrefs).size, hrefs.length, "one row per neighbour");
  const bravo = rows.find((row) => row.querySelector("a.internal-link")?.getAttribute("data-href") === "eat/b.md");
  const pill = bravo.querySelector(".bob-cabinet-links-dir");
  assert.equal(pill.getAttribute("data-direction"), "both");
  assert.match(pill.textContent, /→ 2/);
  assert.match(pill.textContent, /← 1/);
  assert.match(pill.getAttribute("aria-label"), /both ways/i);
  const jumps = container.querySelectorAll("button.bob-cabinet-links-jump").filter((node) => {
    const row = node.closest(".bob-cabinet-links-row");
    return row && !row.classList.contains("bob-cabinet-links-row-broken");
  });
  const jumpHrefs = jumps.map((node) => node.closest(".bob-cabinet-links-row")?.querySelector("a.internal-link")?.getAttribute("data-href"));
  assert.deepEqual(jumpHrefs.sort(), ["eat/b.md", "eat/c.md"].sort(), "↧ only on rows with an out half");
  const snippets = container.querySelectorAll("[data-links-snippet]");
  const snippetHrefs = snippets.map((node) => node.closest(".bob-cabinet-links-row")?.querySelector("a.internal-link")?.getAttribute("data-href"));
  assert.deepEqual(snippetHrefs.sort(), ["eat/b.md", "eat/f.md"].sort(), "snippets only on rows with an in half");
  assert.doesNotMatch(container.textContent, /⇄/);
  assert.doesNotMatch(container.textContent, /×/);
  for (const node of container.querySelectorAll("button")) {
    assert.ok(node.getAttribute("aria-label"), "every control has an accessible name");
  }
  for (const node of container.querySelectorAll(".bob-cabinet-links-dir")) {
    assert.match(node.getAttribute("aria-label") || "", /link/i, "every pill names the direction in words");
  }
});

test("record footer says Walk while other note types keep Links", () => {
  const ok = linksWalkerFooterRecordWalk({
    state: "ok", title: "Ramen Nagi", position: 3, total: 104, album: { title: "Eat", emoji: "🍽️" },
  });
  assert.equal(ok.dueText, "Walk 3/104");
  assert.match(ok.tooltip, /3 of 104 in 🍽️ Eat/);
  assert.equal(ok.ariaLabel, "Walk 3 of 104");
  const syncing = linksWalkerFooterRecordWalk({ state: "syncing", title: "Ramen Nagi", album: { title: "Eat" } });
  assert.equal(syncing.dueText, "Walk ⟳");
  assert.equal(linksWalkerFooterRecordWalk(null).dueText, "Links");
  const recordView = linksWalkerFooterView({
    ok: true, prev: null, next: null,
    recordWalk: { state: "ok", title: "Only", position: 1, total: 1, album: { title: "Eat", emoji: "🍽️" } },
  });
  assert.equal(recordView.dueText, "Walk 1/1");
  assert.match(recordView.tooltip, /⇄ Walk · Only is 1 of 1/);
  assert.match(recordView.ariaLabel, /Walk · Walk 1 of 1/);
  const plain = linksWalkerFooterView({
    ok: true,
    prev: { text: "‹ Part 2", target: "part_2", path: "part_2.md", exists: true },
    next: { text: "Part 4 ›", target: "part_4", path: "part_4.md", exists: true },
  });
  assert.match(plain.tooltip, /⇄ Links ·/, "non-records keep Links");
});

test("record hosting numbers Links 1 above Properties 0 and keeps details-only without Links", () => {
  resetAll();
  const world = linksWorld();
  const plugin = pluginFor(world);
  cabinetLinksRegisterProvider(plugin);
  assert.equal(typeof H.propertyCardCabinetProviderFor(CABINET_LINKS_KIND), "object");
  const withLinks = propertyCardCabinetNumbering(["links"]);
  assert.deepEqual(withLinks, [{ kind: "links", number: 1 }], "Links is rung 1 above Properties 0");
  assert.deepEqual(propertyCardCabinetNumbering([]), [], "without Links the details-only ladder remains");
  const applies = H.propertyCardCabinetProviderApplies(CABINET_LINKS_KIND, { path: "eat/a.md", species: "record" });
  assert.ok(applies && typeof applies.summary === "string", "the registered provider applies through the shared kit");
  H.propertyCardCabinetProvidersReleasePlugin(plugin);
  assert.equal(H.propertyCardCabinetProviderFor(CABINET_LINKS_KIND), null, "teardown releases the provider");
});

test("paint key is content-only: unrelated edits and empty resolved events neither rebuild nor re-read", async () => {
  resetAll();
  const world = linksWorld();
  const plugin = pluginFor(world);
  const doc = fakeDoc();
  const root = fakeRoot(doc);
  const view = {};
  const stack = doc.createElement("div");
  root.appendChild(stack);
  const repaints = [];
  propertyCardCabinetRegisterMount(plugin, view, "eat/a.md", stack, () => { repaints.push("eat/a.md"); return true; });
  const before = cabinetLinksPaintKeyFor(plugin, "eat/a.md");
  const readsBefore = world.reads.get("eat/a.md") || 0;
  assert.notEqual(before, "links-empty");
  assert.equal(cabinetLinksHandleBuilt(plugin), 1, "the first pass primes the mount");
  repaints.length = 0;
  world.files.set("2026-12-09.md", { path: "2026-12-09.md", extension: "md" });
  world.caches.set("2026-12-09.md", { frontmatter: {}, links: [], embeds: [], frontmatterLinks: [], tags: [], listItems: [], sections: [] });
  world.fireMetadata("changed", world.files.get("2026-12-09.md"));
  world.fireMetadata("resolved", undefined);
  await flush();
  assert.equal(cabinetLinksPaintKeyFor(plugin, "eat/a.md"), before, "unrelated notes leave the digest alone");
  assert.equal(world.reads.get("eat/a.md") || 0, readsBefore, "no rescan of the record");
  assert.equal(cabinetLinksHandleBuilt(plugin), 0, "nothing to repaint");
  assert.deepEqual(repaints, [], "no repaint request for unchanged rows");
});

test("newest visible mention prefers the newest body stamp, else document order", () => {
  assert.deepEqual(cabinetLinksNewestVisiblePosition({ positions: [] }), null);
  assert.deepEqual(
    cabinetLinksNewestVisiblePosition({ positions: [
      { line: 5, ch: 2 }, { line: 4, ch: 2 }, { line: 0, ch: 0, frontmatter: true },
    ] }),
    { line: 5, ch: 2 },
    "undated body mentions fall back to the last in document order and skip frontmatter",
  );
  assert.deepEqual(
    cabinetLinksNewestVisiblePosition({
      positions: [
        { line: 4, ch: 2, date: "2026-12-08" },
        { line: 5, ch: 2, date: "2026-12-01" },
        { line: 6, ch: 0 },
        { line: 0, ch: 0, date: "2026-12-31", frontmatter: true },
      ],
    }),
    { line: 4, ch: 2, date: "2026-12-08" },
    "the newest dated mention wins over document order",
  );
  assert.deepEqual(
    cabinetLinksNewestVisiblePosition({ positions: [
      { line: 4, ch: 2 }, { line: 5, ch: 2 },
    ] }, ["## Notes", "- plain", "- plain", "- plain", "- *2026-12-01 08:00* — older", "- *2026-12-08 08:00* — newest"].join("\n")),
    { line: 5, ch: 2, date: "2026-12-08" },
    "source note text supplies real mention dates without cache.original",
  );
});

test("dates render as short month-day and only when present", () => {
  assert.equal(cabinetLinksFormatDate("2026-12-08"), "Dec 8");
  assert.equal(cabinetLinksFormatDate("2026-01-05"), "Jan 5");
  assert.equal(cabinetLinksFormatDate(null), "");
  assert.equal(cabinetLinksFormatDate(""), "");
  assert.equal(cabinetLinksFormatDate("not-a-date"), "");
});

test("group chip shows only across walk groups", () => {
  assert.equal(cabinetLinksGroupChipVisible({ group: { key: "done", label: "Done" } }, { key: "open", label: "Open" }), true);
  assert.equal(cabinetLinksGroupChipVisible({ group: { key: "open", label: "Open" } }, { key: "open", label: "Open" }), false);
  assert.equal(cabinetLinksGroupChipVisible({ group: { key: "", label: "" } }, { key: "", label: "" }), false);
  assert.equal(cabinetLinksGroupChipVisible({ group: { key: "done", label: "Done" } }, null), true);
  resetAll();
  const world = linksWorld();
  const plugin = pluginFor(world);
  const doc = fakeDoc();
  const root = fakeRoot(doc);
  const container = doc.createElement("div");
  root.appendChild(container);
  cabinetLinksBuildBody(plugin, { doc, container, path: "eat/a.md", view: null, component: null, container, readingScope: null });
  assert.equal(container.querySelectorAll(".bob-cabinet-links-group").length, 0,
    "an ungrouped album shows no group chips");
  const album = world.caches.get("eat.md");
  album.frontmatter = {
    ...album.frontmatter,
    walk_by: "status",
    fields: [{ key: "status", choices: [
      { value: "open", label: "Open", emoji: "🟢" },
      { value: "done", label: "Done", emoji: "🔴" },
    ] }],
  };
  world.fireMetadata("changed", world.files.get("eat.md"));
  const projection = cabinetLinksProjectionFor(plugin, "eat/a.md");
  assert.equal(projection.hostGroup.key, "open", "the host carries its own walk group");
  assert.equal(projection.out.find((row) => row.path === "eat/b.md").group.key, "done");
  const doc2 = fakeDoc();
  const root2 = fakeRoot(doc2);
  const container2 = doc2.createElement("div");
  root2.appendChild(container2);
  cabinetLinksBuildBody(plugin, { doc: doc2, container: container2, path: "eat/a.md", view: null, component: null, container: container2, readingScope: null });
  const chips = container2.querySelectorAll(".bob-cabinet-links-group").map((node) => node.textContent);
  assert.ok(chips.includes("Done"), "the cross-group neighbour keeps its chip");
  assert.ok(!chips.includes("Open"), "same-group neighbours show no chip");
});

test("merged rows are a labelled list, focusable, and titles name their direction", () => {
  resetAll();
  const world = linksWorld();
  const plugin = pluginFor(world);
  const doc = fakeDoc();
  const root = fakeRoot(doc);
  const container = doc.createElement("div");
  root.appendChild(container);
  cabinetLinksBuildBody(plugin, { doc, container, path: "eat/a.md", view: null, component: null, container, readingScope: null });
  const lists = container.querySelectorAll("ul.bob-cabinet-links-list");
  assert.ok(lists.length >= 1, "neighbours render as one list");
  assert.equal(lists[0].getAttribute("aria-label"), "Record links");
  const rows = container.querySelectorAll("li.bob-cabinet-links-row");
  assert.ok(rows.length > 0);
  for (const row of rows) {
    assert.equal(row.getAttribute("tabindex"), "0", "rows are focusable");
  }
  const names = container.querySelectorAll("a.internal-link").map((node) => node.getAttribute("aria-label") || "");
  assert.ok(names.some((name) => /^Links both ways to /.test(name)), "two-way titles name both directions");
  assert.ok(names.some((name) => /^Links to /.test(name)), "outgoing titles name their direction");
  assert.ok(names.some((name) => /^Linked from /.test(name)), "incoming titles name their direction");
});

test("Show hidden is a two-way toggle and revealed rows use Obsidian eye-off", () => {
  resetAll();
  const world = linksWorld();
  const plugin = pluginFor(world);
  const doc = fakeDoc();
  const root = fakeRoot(doc);
  const container = doc.createElement("div");
  root.appendChild(container);
  cabinetLinksBuildBody(plugin, { doc, container, path: "eat/a.md", view: null, component: null, container, readingScope: null });
  const show = container.querySelector(".bob-cabinet-links-show-hidden");
  assert.ok(show, "the toggle renders while hidden rows exist");
  assert.equal(show.getAttribute("aria-pressed"), "false");
  assert.match(show.textContent, /Show hidden \(2\)/);
  const paintBefore = cabinetLinksPaintKeyFor(plugin, "eat/a.md");
  cabinetLinksSetReveal("eat/a.md", true);
  const doc2 = fakeDoc();
  const root2 = fakeRoot(doc2);
  const container2 = doc2.createElement("div");
  root2.appendChild(container2);
  cabinetLinksBuildBody(plugin, { doc: doc2, container: container2, path: "eat/a.md", view: null, component: null, container: container2, readingScope: null });
  const hide = container2.querySelector(".bob-cabinet-links-show-hidden");
  assert.match(hide.textContent, /Hide hidden \(2\)/, "the toggle hides again");
  assert.equal(hide.getAttribute("aria-pressed"), "true");
  const revealed = cabinetLinksProjectionFor(plugin, "eat/a.md");
  assert.notEqual(cabinetLinksPaintKeyFor(plugin, "eat/a.md"), paintBefore, "reveal changes the paint key");
  assert.equal(revealed.count, 4, "Show hidden adds the hidden-only neighbour");
  assert.deepEqual(revealed.rows.map((row) => [row.path, row.direction]), [
    ["eat/b.md", "both"],
    ["eat/c.md", "both"],
    ["eat/d.md", "out"],
    ["eat/f.md", "in"],
  ]);
  const charlie = container2.querySelectorAll("li.bob-cabinet-links-row").find((row) => (
    row.querySelector("a.internal-link")?.getAttribute("data-href") === "eat/c.md"
  ));
  const charlieIn = charlie.querySelectorAll(".bob-cabinet-links-count").find((node) => node.classList.contains("is-in"));
  assert.ok(charlieIn.classList.contains("is-hidden"), "the hidden inbound half is a muted in-slot");
  assert.match(charlieIn.textContent, /← 1/);
  const hidden = container2.querySelectorAll('[data-links-hidden="true"]');
  assert.equal(hidden.length, 1, "the hidden-only row reveals");
  assert.ok(hidden[0].classList.contains("is-hidden"), "revealed rows stay muted");
  const marks = container2.querySelectorAll(".bob-cabinet-links-hidden-mark");
  assert.equal(marks.length, 1, "the hidden row carries its marker");
  assert.equal(marks[0].getAttribute("data-icon"), "eye-off", "setIcon receives Obsidian's eye-off icon name");
  assert.ok(appliedIcons.includes("eye-off"));
  cabinetLinksSetReveal("eat/a.md", false);
  assert.equal(cabinetLinksProjectionFor(plugin, "eat/a.md").rows.length, 3, "hiding again restores the displayed neighbours");
});

test("broken rows name the album title and jumps keep the leaf view mode", async () => {
  resetAll();
  const world = linksWorld();
  world.caches.get("eat.md").frontmatter.title = "Restaurants";
  const ephemeralStates = [];
  const openStates = [];
  const openedTabs = [];
  const openedFiles = [];
  const leaf = {
    view: {
      file: { path: "eat/a.md" },
      getMode: () => "preview",
      setEphemeralState: (state) => ephemeralStates.push(state),
    },
    openFile: async (file, state) => {
      openedFiles.push(file && file.path);
      openStates.push(state);
      leaf.view.file = file;
      return {};
    },
  };
  const workspace = {
    getLeavesOfType: () => [leaf],
    getMostRecentLeaf: () => leaf,
    activeLeaf: leaf,
    setActiveLeaf: () => {},
    openLinkText: async (linktext, sourcePath, pane) => { openedTabs.push([linktext, sourcePath, pane]); return {}; },
  };
  const plugin = { app: { vault: world.app.vault, metadataCache: world.app.metadataCache, workspace } };
  assert.equal(cabinetLinksAlbumTitle(plugin, "eat/a.md"), "Restaurants",
    "broken rows name the album display title, not the folder name");
  const same = await cabinetLinksRevealMention(plugin, "eat/a.md", 5, {});
  assert.equal(same.ok, true, "same-file jumps land");
  assert.deepEqual(openedFiles, [], "same-file jumps never reopen the file");
  assert.deepEqual(ephemeralStates, [{ line: 4 }], "same-file Reading jumps use the view-neutral line state");
  const other = await cabinetLinksRevealMention(plugin, "eat/b.md", 5, {});
  assert.equal(other.ok, true);
  assert.deepEqual(openedFiles, ["eat/b.md"], "other-file jumps open without forcing Source mode");
  assert.deepEqual(openStates, [{ eState: { line: 4 } }], "openFile receives the Reading-mode scroll line");
  assert.deepEqual(ephemeralStates, [{ line: 4 }, { line: 4 }]);
  assert.equal(leaf.view.getMode(), "preview", "jumping preserves Reading mode");
  const modded = await cabinetLinksRevealMention(plugin, "eat/b.md", 5, { ctrlKey: true });
  assert.equal(modded.tab, true, "mod-click still opens a new tab");
  assert.deepEqual(openedTabs, [["eat/b", "eat/b.md", true]]);
  const middle = await cabinetLinksRevealMention(plugin, "eat/c.md", 2, { type: "auxclick", button: 1 });
  assert.equal(middle.tab, true, "middle-click still opens a new tab");
});

test("record fallback empty state reads Walk while other notes keep Links", () => {
  const recordEmpty = linksWalkerFooterView({
    ok: true, prev: null, next: null,
    recordWalk: { state: "damaged", title: "Only", album: { title: "Eat", emoji: "🍽️" } },
  });
  assert.equal(recordEmpty.dueText, "Walk", "a damaged record walk falls back to the Walk label");
  assert.match(recordEmpty.tooltip, /⇄ Walk · no ‹ \/ › links in this note/);
  assert.match(recordEmpty.ariaLabel, /Walk · no previous or next links in this note/);
  const plainEmpty = linksWalkerFooterView({ ok: true, prev: null, next: null });
  assert.match(plainEmpty.tooltip, /⇄ Links · no ‹ \/ › links in this note/, "non-records keep Links");
});

test("Links CSS keeps rows on one line and beats Obsidian's button rule", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const css = fs.readFileSync(
    path.join(__dirname, "../plugins/bob-ledger-tools/styles.css"),
    "utf8",
  );
  const start = css.indexOf("/* Links cabinet");
  const end = css.indexOf("/* Links cabinet: end.");
  assert.ok(start >= 0 && end > start, "the Links cabinet stylesheet block is present");
  const block = css.slice(start, end);
  assert.match(block, /\.bob-cabinet-links-row\s*\{[^}]*flex-wrap:\s*nowrap/,
    "rows do not wrap a long snippet onto its own line");
  assert.match(block, /\.bob-cabinet-links-row button\.bob-cabinet-links-snippet/,
    "snippet selector is (0,2,1) so Obsidian's button:not(.clickable-icon) cannot win");
  assert.match(block, /\.bob-cabinet-links-row button\.bob-cabinet-links-jump/,
    "jump selector is (0,2,1) so Obsidian's button:not(.clickable-icon) cannot win");
});
