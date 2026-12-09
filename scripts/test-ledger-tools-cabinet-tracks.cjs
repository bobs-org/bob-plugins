// Track entry points (bob-cli-tz track_entry_points): the Album Card
// Tracks cabinet, Record Card choice-chip track links, Schema cabinet
// choice-chip track links, and the quiet Records heading jump. Pure tests
// only: no Obsidian, no vault, no bob spawn.
const assert = require("node:assert/strict");
const Module = require("node:module");
const test = require("node:test");

const originalLoad = Module._load;
Module._load = function loadWithStubs(request, parent, isMain) {
  if (request === "obsidian") return {
    MarkdownRenderChild: class {}, MarkdownRenderer: {}, MarkdownView: {}, Modal: class {},
    Notice: class {}, Platform: { isDesktopApp: true }, Plugin: class {},
    PluginSettingTab: class {}, Setting: class {}, normalizePath: (value) => value,
    parseYaml: () => ({}),
  };
  if (request === "@codemirror/state") return { Prec: { highest: (value) => value }, StateEffect: { define: () => ({}) }, StateField: { define: () => ({}) }, RangeSetBuilder: class {} };
  if (request === "@codemirror/view") return { EditorView: {}, keymap: { of: (value) => value }, ViewPlugin: { fromClass: (value) => value }, Decoration: {}, WidgetType: class {} };
  return originalLoad.call(this, request, parent, isMain);
};
const LedgerToolsPlugin = require("../plugins/bob-ledger-tools/main.js");
const { helpers: H } = LedgerToolsPlugin;
Module._load = originalLoad;

class TextNode {
  constructor(text, ownerDocument) { this.nodeType = 3; this.nodeValue = String(text); this.ownerDocument = ownerDocument; this.parentNode = null; }
  get textContent() { return this.nodeValue; }
  set textContent(value) { this.nodeValue = String(value); }
}

class Element {
  constructor(tagName, ownerDocument) {
    this.nodeType = 1;
    this.tagName = String(tagName).toUpperCase();
    this.ownerDocument = ownerDocument;
    this.parentNode = null;
    this.children = [];
    this.attributes = new Map();
    this.listeners = new Map();
    this.isConnected = true;
    this.classList = {
      add: (...values) => { const names = new Set(this.className.split(/\s+/).filter(Boolean)); values.forEach((value) => names.add(value)); this.className = [...names].join(" "); },
      remove: (...values) => { const names = new Set(values); this.className = this.className.split(/\s+/).filter((value) => value && !names.has(value)).join(" "); },
      contains: (value) => this.className.split(/\s+/).includes(value),
    };
  }
  get className() { return this.getAttribute("class") || ""; }
  set className(value) { this.setAttribute("class", value); }
  get childNodes() { return this.children; }
  get firstChild() { return this.children[0] || null; }
  get textContent() { return this.children.map((child) => child.textContent || "").join(""); }
  set textContent(value) { while (this.firstChild) this.removeChild(this.firstChild); this.appendChild(this.ownerDocument.createTextNode(value)); }
  appendChild(child) { child.parentNode?.removeChild?.(child); child.parentNode = this; this.children.push(child); return child; }
  removeChild(child) { const index = this.children.indexOf(child); if (index >= 0) this.children.splice(index, 1); child.parentNode = null; return child; }
  insertBefore(child, before) { child.parentNode?.removeChild?.(child); const index = this.children.indexOf(before); child.parentNode = this; this.children.splice(index < 0 ? this.children.length : index, 0, child); return child; }
  remove() { this.parentNode?.removeChild?.(this); this.isConnected = false; }
  setAttribute(name, value) { this.attributes.set(String(name), String(value)); }
  getAttribute(name) { return this.attributes.has(String(name)) ? this.attributes.get(String(name)) : null; }
  removeAttribute(name) { this.attributes.delete(name); }
  addEventListener(name, callback) { const list = this.listeners.get(name) || []; list.push(callback); this.listeners.set(name, list); }
  fire(name, event = {}) { for (const callback of this.listeners.get(name) || []) callback({ preventDefault() {}, stopPropagation() {}, ...event }); }
  contains(node) { return node === this || this.children.some((child) => child === node || child.contains?.(node)); }
  matches(selector) {
    const parts = String(selector).trim().split(/\s+/);
    if (!fakeMatchesToken(this, parts[parts.length - 1])) return false;
    let node = this.parentNode;
    for (let index = parts.length - 2; index >= 0; index -= 1) {
      let found = false;
      while (node) {
        if (fakeMatchesToken(node, parts[index])) { found = true; node = node.parentNode; break; }
        node = node.parentNode;
      }
      if (!found) return false;
    }
    return true;
  }
  closest(selector) { let node = this; while (node) { if (node.matches?.(selector)) return node; node = node.parentNode; } return null; }
  querySelectorAll(selector) {
    const result = [];
    const visit = (node) => { for (const child of node.children || []) { if (child.matches?.(selector)) result.push(child); visit(child); } };
    visit(this);
    return result;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
}

function fakeMatchesToken(node, token) {
  if (!node || node.nodeType !== 1) return false;
  const tag = /^([a-z][a-z0-9-]*)/i.exec(token)?.[1];
  if (tag && String(node.tagName || "").toUpperCase() !== tag.toUpperCase()) return false;
  for (const name of token.match(/\.[\w-]+/g) || []) {
    if (!node.classList.contains(name.slice(1))) return false;
  }
  for (const match of token.matchAll(/\[([\w-]+)(?:=['"]([^'"]*)['"])?\]/g)) {
    const actual = node.getAttribute(match[1]);
    if (actual === null || actual === undefined) return false;
    if (match[2] !== undefined && String(actual) !== match[2]) return false;
  }
  return true;
}

class Document {
  constructor() { this.activeElement = null; }
  createElement(tag) { return new Element(tag, this); }
  createTextNode(text) { return new TextNode(text, this); }
}

function trackEntry(overrides = {}) {
  return {
    path: "eat.md",
    stem: "eat",
    title: "Eat",
    emoji: "🍽️",
    noun: "restaurant",
    singular: "restaurant",
    plural: "restaurants",
    schema_fingerprint: "sha256:eat",
    group_field: "status",
    index_by: "",
    index_group_by: "",
    fields: [
      { key: "status", label: "Status", kind: "choice", list: false, required: true, choices: [{ value: "to_try", label: "To try" }, { value: "loved", label: "💚 Loved" }] },
      { key: "cuisine", label: "Cuisine", kind: "choice", list: true, required: false, choices: [{ value: "pizza", label: "Pizza" }, { value: "burgers", label: "Burgers" }] },
      { key: "notes", label: "Notes", kind: "text", list: false, required: false, choices: [] },
    ],
    groups: [{ value: "to_try", label: "To try", count: 1, peek: [] }],
    tracks: {
      state: "current",
      selection: "listed",
      fields: [
        { key: "status", label: "Status", list: false, tracks: 2 },
        { key: "cuisine", label: "Cuisine", list: true, tracks: 1 },
      ],
      total: 3,
      counts: { current: 3, missing: 0, stale: 0, edited: 0, orphan: 0 },
      items: [
        { field: "status", value: "to_try", label: "To try", count: 1, path: "eat/tracks/status/to_try.md", state: "current" },
        { field: "status", value: "loved", label: "💚 Loved", count: 2, path: "eat/tracks/status/loved.md", state: "current" },
        { field: "cuisine", value: "pizza", label: "Pizza", count: 1, path: "eat/tracks/cuisine/pizza.md", state: "current" },
      ],
      orphans: [],
    },
    ...(overrides.tracks === undefined ? {} : { tracks: overrides.tracks }),
    ...(overrides.entry || {}),
  };
}

function trackReport(entry) {
  return {
    capabilities: ["record_values_v1", "album_tracks_v1"],
    albums: [entry],
    albumsByPath: new Map([[entry.path, entry]]),
    albumsByStem: new Map([[entry.stem, entry]]),
  };
}

function trackPlugin(entry, extra = {}) {
  const syncCalls = [];
  return {
    syncCalls,
    albumReportState: () => ({ report: trackReport(entry), stale: false, reportGeneration: 7 }),
    apiAlbumSync: (options) => { syncCalls.push(options); },
    ...extra,
  };
}

test("tracks provider registers, applies, and releases per plugin", () => {
  H.propertyCardCabinetProvidersResetForTests();
  const plugin = trackPlugin(trackEntry());
  const release = H.cabinetTracksRegisterProvider(plugin);
  assert.equal(typeof release, "function");
  assert.equal(H.cabinetTracksRegisterProvider(plugin), plugin.cabinetTracksUnregister);
  const provider = H.propertyCardCabinetProviderFor("tracks");
  assert.ok(provider && typeof provider.applies === "function");
  const applied = provider.applies({ path: "eat.md", species: "album", source: "x" });
  assert.equal(applied.summary, "3 tracks · 2 fields");
  assert.equal(release(), true);
  assert.equal(H.propertyCardCabinetProviderFor("tracks"), null);
  H.cabinetTracksTeardownPlugin(plugin);
  H.propertyCardCabinetProvidersResetForTests();
});

test("tracks cabinet applies to album cards with a track summary", () => {
  const plugin = trackPlugin(trackEntry());
  const applied = H.cabinetTracksAppliesFor(plugin, { path: "eat.md", species: "album", source: "x" });
  assert.equal(applied.summary, "3 tracks · 2 fields");
  assert.equal(applied.count, 3);
  assert.equal(applied.attention, undefined);
  assert.equal(applied.actions, undefined);
});

test("tracks cabinet ignores non-album cards and trackless albums", () => {
  const plugin = trackPlugin(trackEntry());
  assert.equal(H.cabinetTracksAppliesFor(plugin, { path: "eat.md", species: "record", source: "x" }), null);
  assert.equal(H.cabinetTracksAppliesFor(plugin, { path: "eat.md", species: "track", source: "x" }), null);
  const bare = trackEntry({ entry: { tracks: undefined } });
  delete bare.tracks;
  assert.equal(H.cabinetTracksAppliesFor(trackPlugin(bare), { path: "eat.md", species: "album", source: "x" }), null);
});

test("tracks cabinet applies to a track and marks its exact choice current", () => {
  const entry = trackEntry();
  entry.tracks.items.push({ field: "cuisine", value: "burgers", label: "Burgers", count: 0, path: "eat/tracks/cuisine/burgers.md", state: "current" });
  const plugin = trackPlugin(entry);
  const applied = H.cabinetTracksAppliesFor(plugin, {
    path: "eat/tracks/status/loved.md", species: "track", source: "x",
  });
  assert.equal(applied.summary, "2 tracks · Status");
  assert.equal(applied.count, 2);
  const doc = new Document();
  const container = doc.createElement("div");
  H.cabinetTracksBuildBody(plugin, { doc, path: "eat/tracks/status/loved.md", container });
  const current = container.querySelectorAll("a.bob-cabinet-tracks-tree-link")
    .find((chip) => chip.getAttribute("data-href") === "eat/tracks/status/loved.md");
  assert.ok(current);
  assert.equal(current.getAttribute("data-current"), "true");
  assert.equal(current.getAttribute("aria-current"), "page");
  assert.ok(current.getAttribute("aria-label").includes("2 restaurants"));

  const empty = container.querySelectorAll("a.bob-cabinet-tracks-tree-link")
    .find((chip) => chip.getAttribute("data-href") === "eat/tracks/cuisine/burgers.md");
  assert.equal(empty, undefined, "a Track Card shows only the current field's tree");
});

test("a Track Card Tracks header counts its own field with nested subtracks", () => {
  const entry = trackEntry();
  entry.tracks.fields = [
    { key: "status", label: "Status", list: false, tracks: 5 },
    { key: "cuisine", label: "Cuisine", list: true, tracks: 2 },
  ];
  entry.tracks.items = [
    { field: "status", value: "root", label: "Root", count: 4, path: "eat/tracks/status/root.md", state: "current" },
    { field: "status", value: "branch", label: "Branch", parent: "root", count: 2, path: "eat/tracks/status/root/branch.md", state: "current" },
    { field: "status", value: "peer", label: "Peer", parent: "root", count: 1, path: "eat/tracks/status/root/peer.md", state: "current" },
    { field: "status", value: "deep", label: "Deep", parent: "branch", count: 1, path: "eat/tracks/status/root/branch/deep.md", state: "current" },
    { field: "status", value: "empty", label: "Empty", parent: "peer", count: 0, path: "eat/tracks/status/root/peer/empty.md", state: "current" },
    { field: "cuisine", value: "pizza", label: "Pizza", count: 1, path: "eat/tracks/cuisine/pizza.md", state: "current" },
    { field: "cuisine", value: "burgers", label: "Burgers", count: 0, path: "eat/tracks/cuisine/burgers.md", state: "current" },
  ];
  entry.tracks.total = 7;
  const plugin = trackPlugin(entry);
  const applied = H.cabinetTracksAppliesFor(plugin, {
    path: "eat/tracks/status/root/branch/deep.md", species: "track", source: "x",
  });
  assert.equal(applied.summary, "5 tracks · Status");
  assert.equal(applied.count, 5);
  const albumApplied = H.cabinetTracksAppliesFor(plugin, { path: "eat.md", species: "album", source: "x" });
  assert.equal(albumApplied.summary, "7 tracks · 2 fields");
  assert.equal(albumApplied.count, 7);
});

test("a Track Card Tracks header uses the singular and falls back to the field key", () => {
  const solo = trackEntry();
  solo.tracks.fields = [{ key: "status", label: "Status", list: false, tracks: 1 }];
  solo.tracks.items = [
    { field: "status", value: "loved", label: "💚 Loved", count: 2, path: "eat/tracks/status/loved.md", state: "current" },
  ];
  solo.tracks.total = 1;
  const singular = H.cabinetTracksAppliesFor(trackPlugin(solo), {
    path: "eat/tracks/status/loved.md", species: "track", source: "x",
  });
  assert.equal(singular.summary, "1 track · Status");
  assert.equal(singular.count, 1);

  const unlabeled = trackEntry();
  unlabeled.tracks.fields = [{ key: "mood", list: false, tracks: 1 }];
  unlabeled.tracks.items = [
    { field: "mood", value: "chill", label: "Chill", count: 1, path: "eat/tracks/mood/chill.md", state: "current" },
  ];
  unlabeled.tracks.total = 2;
  const fallback = H.cabinetTracksAppliesFor(trackPlugin(unlabeled), {
    path: "eat/tracks/mood/chill.md", species: "track", source: "x",
  });
  assert.equal(fallback.summary, "1 track · mood");
  assert.equal(fallback.count, 1);
});

test("tracks cabinet flags stale tracks with a sync action", () => {
  const stale = trackEntry();
  stale.tracks.items[1] = { ...stale.tracks.items[1], state: "stale" };
  stale.tracks.counts = { ...stale.tracks.counts, current: 2, stale: 1 };
  const plugin = trackPlugin(stale);
  const applied = H.cabinetTracksAppliesFor(plugin, { path: "eat.md", species: "album", source: "x" });
  assert.equal(applied.attention.word, "1 to sync");
  assert.equal(applied.actions.length, 1);
  applied.actions[0].onClick();
  assert.deepEqual(plugin.syncCalls, [{ automatic: false }]);
});

test("tracks cabinet teaches when tracks are off and holds on invalid", () => {
  const off = trackEntry({ tracks: { state: "off", selection: "off", fields: [], total: 0, counts: {}, items: [], orphans: [] } });
  assert.deepEqual(
    H.cabinetTracksAppliesFor(trackPlugin(off), { path: "eat.md", species: "album", source: "x" }),
    { summary: "Tracks off", count: 0, tracksDisabled: true },
  );
  const held = trackEntry({ tracks: { state: "held", selection: "invalid", fields: [], total: 0, counts: {}, items: [], orphans: [] } });
  const applied = H.cabinetTracksAppliesFor(trackPlugin(held), { path: "eat.md", species: "album", source: "x" });
  assert.equal(applied.attention.word, "held");
  assert.equal(applied.actions, undefined);
});

test("tracks cabinet paint key moves with item states", () => {
  const entry = trackEntry();
  const plugin = trackPlugin(entry);
  const before = H.cabinetTracksPaintKeyFor(plugin, "eat.md");
  entry.tracks.items[0] = { ...entry.tracks.items[0], state: "missing" };
  const after = H.cabinetTracksPaintKeyFor(trackPlugin(entry), "eat.md");
  assert.notEqual(before, after);
});

test("tracks cabinet body lists field rows with track chip links", () => {
  const doc = new Document();
  const container = doc.createElement("div");
  H.cabinetTracksBuildBody(trackPlugin(trackEntry()), { doc, path: "eat.md", container });
  const rows = container.querySelectorAll(".bob-cabinet-tracks-row");
  assert.equal(rows.length, 2);
  const chips = container.querySelectorAll("a.bob-cabinet-tracks-chip");
  assert.deepEqual(chips.map((chip) => chip.getAttribute("data-href")), [
    "eat/tracks/status/to_try.md",
    "eat/tracks/status/loved.md",
    "eat/tracks/cuisine/pizza.md",
  ]);
});

test("tracks cabinet chip titles carry the choice description when present", () => {
  const entry = trackEntry();
  entry.fields[0].choices = [
    { value: "to_try", label: "To try", description: "Places I have not been yet." },
    { value: "loved", label: "💚 Loved" },
  ];
  const doc = new Document();
  const container = doc.createElement("div");
  H.cabinetTracksBuildBody(trackPlugin(entry), { doc, path: "eat.md", container });
  const chips = container.querySelectorAll("a.bob-cabinet-tracks-chip");
  const toTry = chips.find((chip) => chip.getAttribute("data-href") === "eat/tracks/status/to_try.md");
  const loved = chips.find((chip) => chip.getAttribute("data-href") === "eat/tracks/status/loved.md");
  assert.equal(toTry.getAttribute("title"), "To try — Places I have not been yet. · 1 restaurant");
  assert.equal(loved.getAttribute("title"), "💚 Loved · 2 restaurants");
});

test("a Track Card Tracks cabinet renders a nested choice tree with its current branch open", () => {
  const entry = trackEntry();
  entry.tracks.items = [
    { field: "status", value: "root", label: "Root", count: 4, path: "eat/tracks/status/root.md", state: "current" },
    { field: "status", value: "branch", label: "Branch", parent: "root", count: 2, path: "eat/tracks/status/root/branch.md", state: "current" },
    { field: "status", value: "peer", label: "Peer", parent: "root", count: 1, path: "eat/tracks/status/root/peer.md", state: "current" },
    { field: "status", value: "deep", label: "Deep", parent: "branch", count: 1, path: "eat/tracks/status/root/branch/deep.md", state: "current" },
    { field: "status", value: "empty", label: "Empty", parent: "peer", count: 0, path: "eat/tracks/status/root/peer/empty.md", state: "current" },
  ];
  const opened = [];
  const plugin = trackPlugin(entry, {
    trackCardOpenPath: (target, source) => { opened.push({ target, source }); },
  });
  const doc = new Document();
  const container = doc.createElement("div");
  H.cabinetTracksBuildBody(plugin, {
    doc,
    path: "eat/tracks/status/root/branch/deep.md",
    container,
  });
  const tree = container.querySelector(".bob-cabinet-tracks-choice-tree");
  assert.ok(tree);
  assert.equal(tree.getAttribute("data-field"), "status");
  const branches = container.querySelectorAll("details.bob-cabinet-tracks-branch");
  const openByChoice = Object.fromEntries(branches.map((details) => [
    details.closest("li")?.getAttribute("data-choice"), details.getAttribute("open") !== null,
  ]));
  assert.deepEqual(openByChoice, { root: true, branch: true, peer: false });
  const current = container.querySelector('.bob-cabinet-tracks-tree-link[data-current="true"]');
  assert.equal(current.getAttribute("data-href"), "eat/tracks/status/root/branch/deep.md");
  assert.equal(current.getAttribute("aria-current"), "page");
  const empty = container.querySelector('.bob-cabinet-tracks-tree-node[data-choice="empty"] .bob-cabinet-tracks-tree-link');
  assert.ok(empty.getAttribute("aria-label").includes("0 restaurants"));
  current.fire("click");
  assert.deepEqual(opened, [{ target: "eat/tracks/status/root/branch/deep.md", source: "eat/tracks/status/root/branch/deep.md" }]);
});

test("a Track Card Tracks cabinet offers a desktop subtrack ghost only for a capable outline", () => {
  const entry = trackEntry();
  const selected = [];
  const started = [];
  const modal = {
    schemaSelect: (key) => selected.push(key),
    schemaStartAddSubtrack: (key) => { started.push(key); return true; },
  };
  const plugin = trackPlugin(entry, {
    albumHeaderDesktop: () => true,
    albumHeaderModelFor: (path) => ({ path }),
    openAlbumSchemaCard: (model, path, options) => {
      assert.equal(model.path, "eat.md");
      assert.equal(path, "eat.md");
      assert.deepEqual(options, { field: "status", choice: "loved" });
      return { ok: true, modal };
    },
  });
  plugin.albumReportState = () => ({
    report: {
      ...trackReport(entry),
      capabilities: ["record_values_v1", "album_tracks_v1", "album_subtracks_v1"],
    },
    stale: false,
    reportGeneration: 7,
  });
  const doc = new Document();
  const container = doc.createElement("div");
  H.cabinetTracksBuildBody(plugin, {
    doc,
    path: "eat/tracks/status/loved.md",
    container,
  });
  const ghost = container.querySelector("button.bob-cabinet-tracks-subtrack");
  assert.ok(ghost);
  assert.equal(ghost.textContent, "＋ subtrack");
  ghost.fire("click");
  assert.deepEqual(selected, ["choice:status:loved"]);
  assert.deepEqual(started, ["choice:status:loved"]);

  const mobile = trackPlugin(entry, {
    albumHeaderDesktop: () => false,
    albumHeaderModelFor: () => ({}),
    openAlbumSchemaCard: () => ({ modal }),
  });
  mobile.albumReportState = plugin.albumReportState;
  const mobileContainer = doc.createElement("div");
  H.cabinetTracksBuildBody(mobile, {
    doc,
    path: "eat/tracks/status/loved.md",
    container: mobileContainer,
  });
  assert.equal(mobileContainer.querySelector("button.bob-cabinet-tracks-subtrack"), null);

  const held = trackEntry();
  held.tracks.fields[0].held = true;
  const heldPlugin = trackPlugin(held, {
    albumHeaderDesktop: () => true,
    albumHeaderModelFor: () => ({}),
    openAlbumSchemaCard: () => ({ modal }),
  });
  heldPlugin.albumReportState = () => ({
    report: { ...trackReport(held), capabilities: ["album_subtracks_v1"] },
    stale: false,
    reportGeneration: 7,
  });
  const heldContainer = doc.createElement("div");
  H.cabinetTracksBuildBody(heldPlugin, {
    doc,
    path: "eat/tracks/status/loved.md",
    container: heldContainer,
  });
  assert.equal(heldContainer.querySelector("button.bob-cabinet-tracks-subtrack"), null);
});

test("tracks cabinet body mutes empty values and teaches when off", () => {
  const doc = new Document();
  const entry = trackEntry();
  entry.tracks.items.push({ field: "cuisine", value: "burgers", label: "Burgers", count: 0, path: "eat/tracks/cuisine/burgers.md", state: "current" });
  const container = doc.createElement("div");
  H.cabinetTracksBuildBody(trackPlugin(entry), { doc, path: "eat.md", container });
  const burgers = container.querySelectorAll("a.bob-cabinet-tracks-chip").find((chip) => chip.getAttribute("data-href") === "eat/tracks/cuisine/burgers.md");
  assert.ok(burgers.classList.contains("is-empty"));

  const off = trackEntry({ tracks: { state: "off", selection: "off", fields: [], total: 0, counts: {}, items: [], orphans: [] } });
  const offBox = doc.createElement("div");
  H.cabinetTracksBuildBody(trackPlugin(off), { doc, path: "eat.md", container: offBox });
  assert.match(offBox.textContent, /tracks:/);
});

test("record choice chips link to their track at this record", () => {
  const entry = trackEntry();
  const link = H.recordSheetTrackLink("status", "loved", { tracksEntry: entry, recordTitle: "Pizza" });
  assert.deepEqual(link, { target: "eat/tracks/status/loved.md", href: "eat/tracks/status/loved.md#Pizza" });
  assert.equal(H.recordSheetTrackLink("notes", "x", { tracksEntry: entry, recordTitle: "Pizza" }), null);
  assert.equal(H.recordSheetTrackLink("status", "nope", { tracksEntry: entry, recordTitle: "Pizza" }), null);

  const scalar = H.recordSheetValueModel(
    { key: "status", label: "Status", kind: "choice", list: false, required: true, choices: [{ value: "loved", label: "💚 Loved" }] },
    "loved",
    { tracksEntry: entry, recordTitle: "Pizza" },
  );
  assert.equal(scalar.chips[0].link.href, "eat/tracks/status/loved.md#Pizza");

  const list = H.recordSheetValueModel(
    { key: "cuisine", label: "Cuisine", kind: "choice", list: true, required: false, choices: [{ value: "pizza", label: "Pizza" }, { value: "burgers", label: "Burgers" }] },
    ["pizza"],
    { tracksEntry: entry, recordTitle: "Pizza" },
  );
  assert.equal(list.chips[0].link.href, "eat/tracks/cuisine/pizza.md#Pizza");
});

test("record sheet threads the track entry and title into chips", () => {
  const entry = trackEntry();
  const model = H.recordSheetModel({
    gate: {
      mount: true, state: "ready", reason: "ok", hideEligible: true, editable: true,
      filePath: "eat/pizza.md", albumPath: "eat.md", album: entry,
    },
    frontmatter: { title: "Pizza", status: "loved", cuisine: ["pizza"] },
    report: trackReport(entry),
    metadataCache: null,
    vault: null,
  });
  const status = model.rows.find((row) => row.key === "status");
  assert.equal(status.chips[0].link.href, "eat/tracks/status/loved.md#Pizza");
  const cuisine = model.rows.find((row) => row.key === "cuisine");
  assert.equal(cuisine.chips[0].link.href, "eat/tracks/cuisine/pizza.md#Pizza");
  assert.ok(!model.rows.some((row) => row.key === "notes"), "untracked text stays out of rows");
  assert.ok(model.ghosts.some((ghost) => ghost.key === "notes"), "empty notes field is a ghost");
});

test("choice chips land on the sanitized H2 for escaped and untitled records", () => {
  const entry = trackEntry();
  const trackPath = "eat/tracks/status/loved.md";
  const escapedHeading = "A \\[bracket\\] title";
  const vault = { getAbstractFileByPath: (path) => (path === trackPath ? { path: trackPath } : null) };
  const metadataCache = {
    getFileCache: () => ({
      headings: [
        { heading: escapedHeading, level: 2, position: { start: { line: 4 } } },
        { heading: "Other", level: 2, position: { start: { line: 20 } } },
      ],
      links: [{ link: "eat/nagi", position: { start: { line: 6, col: 0 } } }],
    }),
    getFirstLinkpathDest: (target) => ({ path: "eat/nagi.md" }),
  };
  const resolved = H.recordSheetTrackAnchorFor(trackPath, "eat/nagi.md", metadataCache, vault);
  assert.equal(resolved, escapedHeading);
  const link = H.recordSheetTrackLink("status", "loved", {
    tracksEntry: entry, recordTitle: "A [bracket] title", sourcePath: "eat/nagi.md", metadataCache, vault,
  });
  assert.equal(link.href, `${trackPath}#${escapedHeading}`);

  const untitledVault = { getAbstractFileByPath: (path) => (path === trackPath ? { path: trackPath } : null) };
  const untitledCache = {
    getFileCache: () => ({
      headings: [{ heading: "Nagi", level: 2, position: { start: { line: 2 } } }],
      links: [{ link: "eat/nagi", position: { start: { line: 4, col: 0 } } }],
    }),
    getFirstLinkpathDest: (target) => ({ path: "eat/nagi.md" }),
  };
  const untitled = H.recordSheetTrackAnchorFor(trackPath, "eat/nagi.md", untitledCache, untitledVault);
  assert.equal(untitled, "Nagi");

  assert.equal(
    H.recordSheetTrackLink("status", "loved", { tracksEntry: entry, recordTitle: "Pizza" }).href,
    "eat/tracks/status/loved.md#Pizza",
    "no cache still falls back to the raw title",
  );
});

test("chapter anchors find nested record headings and skip section headings", () => {
  const trackPath = "eat/tracks/section/what.md";
  const vault = { getAbstractFileByPath: (path) => (path === trackPath ? { path: trackPath } : null) };
  const metadataCache = {
    getFileCache: () => ({
      headings: [
        { heading: "Breadth and Depth", level: 2, position: { start: { line: 0 } } },
        { heading: "Prompt language (macros)", level: 2, position: { start: { line: 4 } } },
        { heading: "Agent Control Flow", level: 3, position: { start: { line: 8 } } },
      ],
      links: [
        { link: "eat/breadth", position: { start: { line: 1, col: 0 } } },
        { link: "eat/tracks/section/what/macros", position: { start: { line: 5, col: 0 } } },
        { link: "eat/agent", position: { start: { line: 9, col: 0 } } },
      ],
    }),
    getFirstLinkpathDest: (target) => ({ path: `${target}.md` }),
  };
  assert.equal(H.recordSheetTrackAnchorFor(trackPath, "eat/agent.md", metadataCache, vault), "Agent Control Flow");
  assert.equal(H.recordSheetTrackAnchorFor(trackPath, "eat/breadth.md", metadataCache, vault), "Breadth and Depth");
});

test("schema choice chips link to their tracks", () => {
  const doc = new Document();
  const entry = trackEntry();
  const options = {
    sourcePath: "eat.md",
    state: { report: trackReport(entry) },
    handlers: { openPath: (target, event) => { options.opened.push([target, event]); } },
    opened: [],
  };
  const chip = H.albumSchemaPaintChoice(doc, "status", { value: "loved", label: "💚 Loved", display: "💚 Loved 2" }, options);
  assert.equal(chip.tagName, "A");
  assert.equal(chip.getAttribute("data-href"), "eat/tracks/status/loved.md");
  chip.fire("click", { type: "click" });
  assert.deepEqual(options.opened.map(([target]) => target), ["eat/tracks/status/loved.md"]);

  const plain = H.albumSchemaPaintChoice(doc, "notes", { value: "x", label: "x" }, options);
  assert.equal(plain.tagName, "SPAN");
});

test("records group headings resolve their track by label", () => {
  const entry = trackEntry();
  assert.equal(H.albumRecordsTrackPathFor(entry, "💚 Loved"), "eat/tracks/status/loved.md");
  assert.equal(H.albumRecordsTrackPathFor(entry, "Needs status"), "");
  const grouped = trackEntry({ entry: { index_group_by: "cuisine" } });
  assert.equal(H.albumRecordsTrackPathFor(grouped, "Pizza"), "eat/tracks/cuisine/pizza.md");
  assert.equal(H.albumRecordsTrackPathFor(grouped, "💚 Loved"), "");
});

function nestedTrackEntry() {
  return trackEntry({
    entry: {
      group_field: "section",
      index_group_by: "section",
      fields: [
        {
          key: "section",
          label: "Section",
          kind: "choice",
          list: false,
          required: true,
          choices: [
            { value: "what", label: "🧱 What is SASE?" },
            { value: "macros", label: "📜 Prompt language (macros)" },
            { value: "root_macros", label: "📜 Prompt language (macros)" },
          ],
        },
      ],
      tracks: {
        state: "current",
        selection: "listed",
        fields: [{ key: "section", label: "Section", list: false, tracks: 3 }],
        total: 3,
        counts: { current: 3, missing: 0, stale: 0, edited: 0, orphan: 0 },
        items: [
          {
            field: "section", value: "what", label: "🧱 What is SASE?", parent: null,
            depth: 0, ancestors: [], children: ["macros"],
            path: "eat/tracks/section/what.md", state: "current",
          },
          {
            field: "section", value: "macros", label: "📜 Prompt language (macros)", parent: "what",
            depth: 1, ancestors: ["what"], children: [],
            path: "eat/tracks/section/what/macros.md", state: "current",
          },
          {
            field: "section", value: "root_macros", label: "📜 Prompt language (macros)", parent: null,
            depth: 0, ancestors: [], children: [],
            path: "eat/tracks/section/root_macros.md", state: "current",
          },
        ],
        orphans: [],
      },
    },
  });
}

test("records group headings resolve nested tracks by label path, not label alone", () => {
  const entry = nestedTrackEntry();
  assert.equal(
    H.albumTrackItemForLabelPath(entry, "section", ["🧱 What is SASE?", "📜 Prompt language (macros)"]).path,
    "eat/tracks/section/what/macros.md",
  );
  assert.equal(
    H.albumTrackItemForLabelPath(entry, "section", ["📜 Prompt language (macros)"]).path,
    "eat/tracks/section/root_macros.md",
  );
  assert.equal(
    H.albumTrackItemForLabelPath(entry, "section", ["🌱 Seed"]),
    null,
  );
  assert.equal(
    H.albumRecordsTrackPathFor(entry, "📜 Prompt language (macros)", ["🧱 What is SASE?", "📜 Prompt language (macros)"]),
    "eat/tracks/section/what/macros.md",
  );
  assert.equal(
    H.albumRecordsTrackPathFor(entry, "📜 Prompt language (macros)", ["📜 Prompt language (macros)"]),
    "eat/tracks/section/root_macros.md",
  );
  assert.equal(H.albumRecordsTrackPathFor(entry, "🌱 Seed", ["🧱 What is SASE?", "🌱 Seed"]), "");
  assert.equal(
    H.albumRecordsGroupIdentity(entry, "📜 Prompt language (macros)", 1, ["🧱 What is SASE?", "📜 Prompt language (macros)"]),
    "what/macros",
  );
});

function groupCallout(doc, rows) {
  const callout = doc.createElement("div");
  callout.setAttribute("data-callout", "records");
  const content = doc.createElement("div");
  content.setAttribute("class", "callout-content");
  callout.appendChild(content);
  const list = doc.createElement("ul");
  content.appendChild(list);
  for (const [label, count] of rows) {
    const li = doc.createElement("li");
    const strong = doc.createElement("strong");
    strong.appendChild(doc.createTextNode(label));
    li.appendChild(strong);
    li.appendChild(doc.createTextNode(` · ${count}`));
    list.appendChild(li);
  }
  return callout;
}

test("records group headings gain a quiet track jump", () => {
  const doc = new Document();
  const callout = groupCallout(doc, [["💚 Loved", 2], ["Needs status", 1]]);
  const opened = [];
  H.albumPaintRecordsCallout(callout, {
    album: trackEntry(),
    folds: new Map(),
    sourcePath: "eat.md",
    hue: "",
    today: "",
    metadataCache: null,
    vault: null,
    handlers: { toggleFold: () => {}, openTrack: (target, event) => { opened.push(target); } },
  });
  const jumps = callout.querySelectorAll(".bob-records-track-jump");
  assert.equal(jumps.length, 1);
  assert.equal(jumps[0].textContent, "↗");
  jumps[0].fire("click", { type: "click" });
  assert.deepEqual(opened, ["eat/tracks/status/loved.md"]);
  // The jump is chrome, never an own link: the heading still parses as a group.
  const headed = H.albumRecordsParseGroupHeading(callout.querySelectorAll("li")[0]);
  assert.deepEqual([headed.label, headed.count], ["💚 Loved", 2]);
  H.albumCleanRecordsDom(callout);
  assert.equal(callout.querySelectorAll(".bob-records-track-jump").length, 0);
});
