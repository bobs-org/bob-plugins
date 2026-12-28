"use strict";

const assert = require("node:assert/strict");
const Module = require("node:module");
const test = require("node:test");

class TestPlugin {
  constructor(app) { this.app = app; }
}

const originalLoad = Module._load;
Module._load = function loadObsidianStubs(request, parent, isMain) {
  if (request === "obsidian") {
    return {
      MarkdownRenderChild: class {},
      MarkdownView: class {},
      Modal: class {},
      Notice: class { constructor() {} },
      Plugin: TestPlugin,
      Platform: { isDesktopApp: true },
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

const TODAY = "2026-11-21";

function areaNote(parent) {
  return { frontmatter: { type: "[[area]]", ...(parent === undefined ? {} : { parent }) } };
}

function projectNote(parent, task = " ") {
  return {
    frontmatter: { type: "[[project]]", ...(parent === undefined ? {} : { parent }) },
    blocks: { prj: { position: { start: { line: 0 } } } },
    listItems: [{ position: { start: { line: 0 } }, task }],
  };
}

function proseNote(parent, { title = null, alias = null, summary = null } = {}) {
  return {
    frontmatter: {
      type: "[[prose]]",
      ...(parent === undefined ? {} : { parent }),
      ...(title === null ? {} : { title }),
      ...(alias === null ? {} : { aliases: [alias] }),
      ...(summary === null ? {} : { summary }),
    },
  };
}

function articleNote(parent, opts = {}) {
  const note = proseNote(parent, opts);
  note.frontmatter.type = "[[article]]";
  return note;
}

function notebookNote(parent) {
  return { frontmatter: { type: "[[notebook]]", ...(parent === undefined ? {} : { parent }) } };
}

function makeHarness(fixtures, { today = TODAY } = {}) {
  const files = new Set();
  const caches = new Map();
  for (const [path, spec] of Object.entries(fixtures)) {
    files.add(path);
    caches.set(path, {
      frontmatter: spec && spec.frontmatter ? spec.frontmatter : {},
      headings: spec && Array.isArray(spec.headings) ? spec.headings : [],
      blocks: spec && spec.blocks ? spec.blocks : {},
      listItems: spec && Array.isArray(spec.listItems) ? spec.listItems : [],
    });
  }
  const vaultHandlers = {};
  const metaHandlers = {};
  const layoutCallbacks = [];
  const onList = (table) => (event, callback) => {
    table[event] = table[event] || [];
    table[event].push(callback);
    return { event, callback };
  };
  const fireAll = (table) => (event, ...args) => {
    for (const callback of table[event] || []) callback(...args);
  };
  function resolveLink(target, sourcePath) {
    const clean = String(target || "").replace(/\.md$/i, "");
    const dir = String(sourcePath || "").split("/").slice(0, -1).join("/");
    const direct = [];
    if (dir) direct.push(dir + "/" + clean + ".md");
    direct.push(clean + ".md");
    for (const candidate of direct) {
      if (files.has(candidate)) return { path: candidate };
    }
    const base = (clean.split("/").pop() || "") + ".md";
    const hits = [...files].filter((path) => path === base || path.endsWith("/" + base)).sort();
    return hits.length > 0 ? { path: hits[0] } : null;
  }
  const app = {
    workspace: { onLayoutReady(callback) { layoutCallbacks.push(callback); } },
    vault: {
      getAbstractFileByPath: (path) => (files.has(path) ? { path } : null),
      getMarkdownFiles: () => [...files].map((path) => ({ path })),
      on: onList(vaultHandlers),
    },
    metadataCache: {
      getFileCache: (file) => {
        const path = file && typeof file.path === "string" ? file.path : "";
        return caches.get(path) || null;
      },
      getFirstLinkpathDest: (target, sourcePath) => resolveLink(target, sourcePath),
      on: onList(metaHandlers),
    },
  };
  const plugin = Object.create(LedgerToolsPlugin.prototype);
  plugin.app = app;
  plugin.addCommand = () => {};
  plugin.registerEvent = (reference) => reference;
  plugin.navGroupsTodayOverride = today;
  plugin.setupNavGroups();
  return {
    plugin, app, files, caches,
    fireLayoutReady() { for (const callback of layoutCallbacks.splice(0)) callback(); },
    fireVault: fireAll(vaultHandlers),
    fireMetaChanged: fireAll(metaHandlers),
    setCache(path, spec) {
      caches.set(path, {
        frontmatter: spec && spec.frontmatter ? spec.frontmatter : {},
        headings: spec && Array.isArray(spec.headings) ? spec.headings : [],
        blocks: spec && spec.blocks ? spec.blocks : {},
        listItems: spec && Array.isArray(spec.listItems) ? spec.listItems : [],
      });
    },
    addFile(path, spec) {
      files.add(path);
      caches.set(path, {
        frontmatter: spec && spec.frontmatter ? spec.frontmatter : {},
        headings: spec && Array.isArray(spec.headings) ? spec.headings : [],
        blocks: spec && spec.blocks ? spec.blocks : {},
        listItems: spec && Array.isArray(spec.listItems) ? spec.listItems : [],
      });
    },
  };
}

function resetProse() {
  H.propertyCardCabinetProvidersResetForTests();
  H.propertyCardCabinetStateResetForTests();
  H.cabinetProseResetForTests();
}

function registerProse(plugin) {
  const release = H.cabinetProseRegisterProvider(plugin);
  assert.equal(typeof release, "function");
  return release;
}

function warm(plugin) {
  plugin.navGroupsTreeEnsureBuilt();
}

test("prose kind sits at rank 45 and keeps fold mapping", () => {
  assert.equal(H.PROPERTY_CARD_CABINET_KINDS.prose.rank, 45);
  assert.equal(H.PROPERTY_CARD_CABINET_KINDS.prose.noun, "Prose");
  assert.equal(H.PROPERTY_CARD_CABINET_KINDS.prose.role, "content");
  assert.deepEqual(H.propertyCardCabinetOrder(["outline", "prose", "tracks", "albums"]), ["albums", "prose", "tracks", "outline"]);
  assert.equal(H.propertyCardCabinetKindForFold("prose"), "outline");
});

test("childrenOf returns direct children only, never grandchildren", () => {
  const h = makeHarness({
    "Areas/work.md": areaNote("[[area]]"),
    "kid-a.md": proseNote("[[Areas/work]]", { title: "Kid A" }),
    "kid-b.md": proseNote("[[Areas/work]]", { title: "Kid B" }),
    "grand.md": proseNote("[[kid-a]]", { title: "Grand" }),
  });
  warm(h.plugin);
  const rows = h.plugin.navGroupsTreeChildrenOf("prose", "Areas/work.md");
  assert.ok(Array.isArray(rows));
  assert.deepEqual(rows.map((row) => row.path).sort(), ["kid-a.md", "kid-b.md"]);
  assert.equal(Object.isFrozen(rows), true);
  const kids = h.plugin.navGroupsTreeChildrenOf("prose", "kid-a.md");
  assert.deepEqual(kids.map((row) => row.path), ["grand.md"]);
});

test("legacy article children count as prose", () => {
  const h = makeHarness({
    "Areas/work.md": areaNote("[[area]]"),
    "old.md": articleNote("[[Areas/work]]", { title: "Old" }),
  });
  warm(h.plugin);
  const rows = h.plugin.navGroupsTreeChildrenOf("prose", "Areas/work.md");
  assert.deepEqual(rows.map((row) => row.path), ["old.md"]);
});

test("duplicate basenames both appear", () => {
  const h = makeHarness({
    "Areas/work.md": areaNote("[[area]]"),
    "a/note.md": proseNote("[[Areas/work]]", { title: "Note A" }),
    "b/note.md": proseNote("[[Areas/work]]", { title: "Note B" }),
  });
  warm(h.plugin);
  const rows = h.plugin.navGroupsTreeChildrenOf("prose", "Areas/work.md");
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map((row) => row.path).sort(), ["a/note.md", "b/note.md"]);
});

test("missing, list, self, and cyclic parents never join a ring", () => {
  const h = makeHarness({
    "Areas/work.md": areaNote("[[area]]"),
    "orphan.md": proseNote("[[missing-parent]]", { title: "Orphan" }),
    "listed.md": { frontmatter: { type: "[[prose]]", parent: ["[[Areas/work]]", "[[other]]"] } },
    "self.md": proseNote("[[self]]", { title: "Self" }),
    "y.md": proseNote("[[z]]", { title: "Y" }),
    "z.md": proseNote("[[y]]", { title: "Z" }),
    "other.md": areaNote("[[area]]"),
  });
  warm(h.plugin);
  const rows = h.plugin.navGroupsTreeChildrenOf("prose", "Areas/work.md");
  assert.deepEqual(rows, []);
  assert.deepEqual(h.plugin.navGroupsTreeChildrenOf("prose", "missing-parent.md"), []);
  assert.deepEqual(h.plugin.navGroupsTreeChildrenOf("prose", "self.md"), []);
});

test("done and _templates children are excluded", () => {
  const h = makeHarness({
    "Areas/work.md": areaNote("[[area]]"),
    "done/kid.md": proseNote("[[Areas/work]]", { title: "Done Kid" }),
    "_templates/kid.md": proseNote("[[Areas/work]]", { title: "Template Kid" }),
    "real.md": proseNote("[[Areas/work]]", { title: "Real" }),
  });
  warm(h.plugin);
  const rows = h.plugin.navGroupsTreeChildrenOf("prose", "Areas/work.md");
  assert.deepEqual(rows.map((row) => row.path), ["real.md"]);
});

test("children follow ring order (folded label, then path)", () => {
  const h = makeHarness({
    "Areas/work.md": areaNote("[[area]]"),
    "z.md": proseNote("[[Areas/work]]", { title: "apple" }),
    "a.md": proseNote("[[Areas/work]]", { title: "Zebra" }),
    "m.md": proseNote("[[Areas/work]]", { title: "mango" }),
  });
  warm(h.plugin);
  const rows = h.plugin.navGroupsTreeChildrenOf("prose", "Areas/work.md");
  assert.deepEqual(rows.map((row) => row.path), ["z.md", "m.md", "a.md"]);
});

test("labels follow the prose title rule and snapshots are frozen", () => {
  const h = makeHarness({
    "Areas/work.md": areaNote("[[area]]"),
    "titled.md": proseNote("[[Areas/work]]", { title: "Explicit" }),
    "aliased.md": proseNote("[[Areas/work]]", { alias: "Alias Name" }),
    "stemmed.md": proseNote("[[Areas/work]]"),
  });
  warm(h.plugin);
  const rows = h.plugin.navGroupsTreeChildrenOf("prose", "Areas/work.md");
  const byPath = new Map(rows.map((row) => [row.path, row.label]));
  assert.equal(byPath.get("titled.md"), "Explicit");
  assert.equal(byPath.get("aliased.md"), "Alias Name");
  assert.equal(byPath.get("stemmed.md"), "stemmed");
  for (const row of rows) assert.equal(Object.isFrozen(row), true);
});

test("empty ring and cold index give no cabinet, then the cabinet mounts after warm", () => {
  resetProse();
  const h = makeHarness({
    "Areas/work.md": areaNote("[[area]]"),
    "kid.md": proseNote("[[Areas/work]]", { title: "Kid" }),
  });
  registerProse(h.plugin);
  const cold = h.plugin.navGroupsTreeChildrenOf("prose", "Areas/work.md");
  assert.equal(cold, null);
  const coldApplies = H.cabinetProseAppliesFor(h.plugin, { path: "Areas/work.md", species: "area" });
  assert.equal(coldApplies, null);
  warm(h.plugin);
  const applies = H.cabinetProseAppliesFor(h.plugin, { path: "Areas/work.md", species: "area" });
  assert.ok(applies);
  assert.equal(applies.summary, "1 prose note");
  assert.equal(applies.count, 1);
  const key = H.cabinetProsePaintKeyFor(h.plugin, "Areas/work.md");
  assert.match(key, /kid\.md/);
  resetProse();
});

test("a new plugin generation repaints a previously painted child after its index warms", () => {
  resetProse();
  const h = makeHarness({
    "Areas/work.md": areaNote("[[area]]"),
    "kid.md": proseNote("[[Areas/work]]", { title: "Kid" }),
  });
  warm(h.plugin);
  registerProse(h.plugin);
  H.cabinetProseAppliesFor(h.plugin, { path: "Areas/work.md", species: "area" });

  const repaints = [];
  const view = { name: "reloaded", dom: {} };
  const stack = { isConnected: true, dispatchEvent: () => true, ownerDocument: { defaultView: {} } };
  H.propertyCardCabinetRegisterMount(h.plugin, view, "Areas/work.md", stack, () => {
    repaints.push("Areas/work.md");
    return true;
  });

  const release = h.plugin.cabinetProseUnregister;
  assert.equal(typeof release, "function");
  assert.equal(release(), true);
  assert.deepEqual(h.plugin.navGroupsTreeChildrenOf("prose", "Areas/work.md").map((row) => row.path), ["kid.md"]);
  registerProse(h.plugin);
  assert.equal(H.cabinetProseHandleBuilt(h.plugin), 1);
  assert.deepEqual(repaints, ["Areas/work.md"]);
  resetProse();
});

test("a tree build that lands before stack registration is reconciled after mount", async () => {
  resetProse();
  const h = makeHarness({
    "Areas/work.md": areaNote("[[area]]"),
    "kid.md": proseNote("[[Areas/work]]", { title: "Kid" }),
  });
  registerProse(h.plugin);
  assert.equal(h.plugin.navGroupsTreeChildrenOf("prose", "Areas/work.md"), null);
  // The first build notifies providers before any mounted host exists.
  warm(h.plugin);

  const repaints = [];
  const view = { name: "late-stack", dom: {} };
  const stack = { isConnected: true, dispatchEvent: () => true, ownerDocument: { defaultView: {} } };
  H.propertyCardCabinetRegisterMount(h.plugin, view, "Areas/work.md", stack, () => {
    repaints.push("Areas/work.md");
    return true;
  });
  assert.equal(H.propertyCardCabinetProvidersNotifyStackMounted(h.plugin, {
    path: "Areas/work.md", view, stack,
  }), 1);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(repaints, ["Areas/work.md"]);
  resetProse();
});

test("a stable child digest repaints mounted hosts after the tree index is invalidated", () => {
  resetProse();
  const h = makeHarness({
    "Areas/work.md": areaNote("[[area]]"),
    "kid.md": proseNote("[[Areas/work]]", { title: "Kid" }),
  });
  warm(h.plugin);
  registerProse(h.plugin);
  H.cabinetProseAppliesFor(h.plugin, { path: "Areas/work.md", species: "area" });

  const repaints = [];
  const view = { name: "stable", dom: {} };
  const stack = { isConnected: true, dispatchEvent: () => true, ownerDocument: { defaultView: {} } };
  H.propertyCardCabinetRegisterMount(h.plugin, view, "Areas/work.md", stack, () => {
    repaints.push("Areas/work.md");
    return true;
  });

  h.plugin.navGroupsTreeBumpGeneration();
  h.plugin.navGroupsTreeEnsureBuilt();
  assert.deepEqual(repaints, ["Areas/work.md"]);
  resetProse();
});

test("species gating: no cabinet on notebook, ref, or day cards", () => {
  resetProse();
  const h = makeHarness({
    "Areas/work.md": areaNote("[[area]]"),
    "Notes/parent.md": notebookNote("[[area]]"),
    "kid.md": proseNote("[[Notes/parent]]", { title: "Kid" }),
  });
  warm(h.plugin);
  registerProse(h.plugin);
  assert.equal(H.cabinetProseAppliesFor(h.plugin, { path: "Notes/parent.md", species: "notebook" }), null);
  assert.equal(H.cabinetProseAppliesFor(h.plugin, { path: "Notes/parent.md", species: "ref" }), null);
  assert.equal(H.cabinetProseAppliesFor(h.plugin, { path: "Notes/parent.md", species: "day" }), null);
  assert.equal(H.cabinetProseAppliesFor(h.plugin, { path: "", species: "area" }), null);
  resetProse();
});

test("applies counts direct children on area, project, and prose hosts", () => {
  resetProse();
  const h = makeHarness({
    "Areas/work.md": areaNote("[[area]]"),
    "Projects/p.md": projectNote("[[Areas/work]]"),
    "Prose/parent.md": proseNote("[[Areas/work]]", { title: "Parent" }),
    "a.md": proseNote("[[Areas/work]]", { title: "A" }),
    "b.md": proseNote("[[Areas/work]]", { title: "B" }),
    "c.md": proseNote("[[Projects/p]]", { title: "C" }),
    "d.md": proseNote("[[Prose/parent]]", { title: "D" }),
  });
  warm(h.plugin);
  registerProse(h.plugin);
  const areaApplies = H.cabinetProseAppliesFor(h.plugin, { path: "Areas/work.md", species: "area" });
  assert.equal(areaApplies.count, 3);
  assert.equal(areaApplies.summary, "3 prose notes");
  const projectApplies = H.cabinetProseAppliesFor(h.plugin, { path: "Projects/p.md", species: "project" });
  assert.equal(projectApplies.count, 1);
  const proseApplies = H.cabinetProseAppliesFor(h.plugin, { path: "Prose/parent.md", species: "prose" });
  assert.equal(proseApplies.count, 1);
  resetProse();
});

test("paintKey tracks the child digest so membership changes rebuild", () => {
  resetProse();
  const h = makeHarness({
    "Areas/work.md": areaNote("[[area]]"),
    "a.md": proseNote("[[Areas/work]]", { title: "A" }),
  });
  warm(h.plugin);
  registerProse(h.plugin);
  H.cabinetProseAppliesFor(h.plugin, { path: "Areas/work.md", species: "area" });
  const before = H.cabinetProsePaintKeyFor(h.plugin, "Areas/work.md");
  h.addFile("b.md", proseNote("[[Areas/work]]", { title: "B" }));
  h.plugin.navGroupsTreeHandleChanged({ path: "b.md" }, h.caches.get("b.md"));
  h.plugin.navGroupsTreeEnsureBuilt();
  const afterChildren = h.plugin.navGroupsTreeChildrenOf("prose", "Areas/work.md");
  assert.equal(afterChildren.length, 2);
  H.cabinetProseAppliesFor(h.plugin, { path: "Areas/work.md", species: "area" });
  const after = H.cabinetProsePaintKeyFor(h.plugin, "Areas/work.md");
  assert.notEqual(before, after);
  resetProse();
});

test("reparenting repaints both parent cards", () => {
  resetProse();
  const h = makeHarness({
    "Areas/a.md": areaNote("[[area]]"),
    "Areas/b.md": areaNote("[[area]]"),
    "kid.md": proseNote("[[Areas/a]]", { title: "Kid" }),
  });
  warm(h.plugin);
  registerProse(h.plugin);
  H.cabinetProseAppliesFor(h.plugin, { path: "Areas/a.md", species: "area" });
  H.cabinetProseAppliesFor(h.plugin, { path: "Areas/b.md", species: "area" });
  const repaints = [];
  const fakeView = (name) => ({ name, dom: {} });
  const viewA = fakeView("a");
  const viewB = fakeView("b");
  const stackA = { isConnected: true, dispatchEvent: () => true, ownerDocument: { defaultView: {} } };
  const stackB = { isConnected: true, dispatchEvent: () => true, ownerDocument: { defaultView: {} } };
  H.propertyCardCabinetRegisterMount(h.plugin, viewA, "Areas/a.md", stackA, () => { repaints.push("a"); return true; });
  H.propertyCardCabinetRegisterMount(h.plugin, viewB, "Areas/b.md", stackB, () => { repaints.push("b"); return true; });
  h.setCache("kid.md", proseNote("[[Areas/b]]", { title: "Kid" }));
  h.plugin.navGroupsTreeHandleChanged({ path: "kid.md" }, h.caches.get("kid.md"));
  h.plugin.navGroupsTreeEnsureBuilt();
  assert.deepEqual(repaints.sort(), ["a", "b"]);
  const requested = H.cabinetProseHandleBuilt(h.plugin);
  assert.equal(requested, 0);
  const afterA = H.cabinetProseAppliesFor(h.plugin, { path: "Areas/a.md", species: "area" });
  const afterB = H.cabinetProseAppliesFor(h.plugin, { path: "Areas/b.md", species: "area" });
  assert.equal(afterA, null);
  assert.equal(afterB.count, 1);
  resetProse();
});

test("count feeds the latch: open_up_to 5 stays open after a sixth arrives", () => {
  resetProse();
  H.resetPropertyCardCabinetDefaultsCache();
  let stat = { mtimeMs: 1, size: 10 };
  const parsed = { cabinets: { area: { prose: { open_up_to: 5 } } } };
  const options = (count) => ({
    configPath: "/tmp/cabinet-prose-latch/config.yml",
    fsModule: { readFileSync: () => "dummy", statSync: () => ({ ...stat }) },
    parseYaml: () => parsed,
    species: "area",
    count,
  });
  assert.equal(H.propertyCardCabinetIsOpen("Areas/latch.md", "prose", options(3)), true);
  assert.equal(H.propertyCardCabinetIsOpen("Areas/latch.md", "prose", options(6)), true,
    "a count change alone never re-folds the cabinet");
  H.propertyCardCabinetSetOpen("Areas/latch.md", "prose", false);
  assert.equal(H.propertyCardCabinetIsOpen("Areas/latch.md", "prose", options(3)), false,
    "an explicit session choice wins over the latch");
  resetProse();
  H.resetPropertyCardCabinetDefaultsCache();
});

test("buildBody renders one row per child with links and deks", () => {
  resetProse();
  const h = makeHarness({
    "Areas/work.md": areaNote("[[area]]"),
    "b.md": proseNote("[[Areas/work]]", { title: "Bee", summary: "A dek" }),
    "a.md": proseNote("[[Areas/work]]", { title: "Ay" }),
  });
  warm(h.plugin);
  registerProse(h.plugin);
  const applies = H.cabinetProseAppliesFor(h.plugin, { path: "Areas/work.md", species: "area" });
  assert.equal(applies.count, 2);
  const doc = {
    createElement: (tag) => new FakeNode(tag, doc),
    createTextNode: (text) => ({ nodeType: 3, textContent: String(text), parentNode: null }),
  };
  const container = new FakeNode("div", doc);
  H.cabinetProseBuildBody(h.plugin, { doc, path: "Areas/work.md", container });
  const items = container.children.filter((node) => node.tag === "ul")[0]?.children || [];
  assert.equal(items.length, 2);
  const byHref = new Map();
  for (const item of items) {
    const link = item.children.find((node) => node.tag === "a");
    byHref.set(link.attrs["data-href"], item);
  }
  assert.deepEqual([...byHref.keys()].sort(), ["a.md", "b.md"]);
  const beeRow = byHref.get("b.md");
  const beeLink = beeRow.children.find((node) => node.tag === "a");
  assert.match(beeLink.textContent, /Bee/);
  const dek = beeRow.children.find((node) => node.tag === "span");
  assert.ok(dek);
  assert.match(dek.textContent, /A dek/);
  resetProse();
});

test("card signatures gain the derived Prose key once a cold first paint's index warms", () => {
  resetProse();
  const h = makeHarness({
    "Areas/work.md": areaNote("[[area]]"),
    "Prose/parent.md": proseNote("[[Areas/work]]", { title: "Parent" }),
    "kid.md": proseNote("[[Prose/parent]]", { title: "Kid" }),
  });
  registerProse(h.plugin);
  // Cold first paint: no cabinet, and both card signatures record the empty key.
  assert.equal(H.cabinetProseAppliesFor(h.plugin, { path: "Areas/work.md", species: "area" }), null);
  const coldDerived = H.propertyCardCabinetDerivedDigest(h.plugin, "Areas/work.md");
  assert.match(coldDerived, /prose-empty/);
  const coldHome = h.plugin.homeCardFootExtra("Areas/work.md", null).cabinetDigest;
  const coldProse = h.plugin.proseNoteCardFootExtra("Prose/parent.md", null).cabinetDigest;
  warm(h.plugin);
  // The OnBuilt repaint recomputes the signature; it must differ, or the card
  // reuses the header painted without the Prose cabinet.
  const warmDerived = H.propertyCardCabinetDerivedDigest(h.plugin, "Areas/work.md");
  assert.match(warmDerived, /Prose\/parent\.md/);
  assert.notEqual(h.plugin.homeCardFootExtra("Areas/work.md", null).cabinetDigest, coldHome);
  assert.notEqual(h.plugin.proseNoteCardFootExtra("Prose/parent.md", null).cabinetDigest, coldProse);
  assert.equal(H.cabinetProseAppliesFor(h.plugin, { path: "Areas/work.md", species: "area" }).count, 1);
  resetProse();
});

test("the derived digest covers only derived providers of the calling plugin", () => {
  resetProse();
  const h = makeHarness({
    "Areas/work.md": areaNote("[[area]]"),
    "kid.md": proseNote("[[Areas/work]]", { title: "Kid" }),
  });
  warm(h.plugin);
  registerProse(h.plugin);
  H.propertyCardRegisterCabinetProvider(h.plugin, "albums", {
    applies: () => null, buildBody: () => {}, paintKey: () => "stored-albums",
  });
  const digest = H.propertyCardCabinetDerivedDigest(h.plugin, "Areas/work.md");
  assert.doesNotMatch(digest, /stored-albums/);
  assert.match(digest, /kid\.md/);
  assert.equal(H.propertyCardCabinetDerivedDigest({ other: true }, "Areas/work.md"), "");
  assert.equal(H.propertyCardCabinetDerivedDigest(h.plugin, ""), "");
  resetProse();
});

test("a cold window after an index invalidation keeps the last warm children", () => {
  resetProse();
  const h = makeHarness({
    "Areas/work.md": areaNote("[[area]]"),
    "kid.md": proseNote("[[Areas/work]]", { title: "Kid" }),
  });
  warm(h.plugin);
  registerProse(h.plugin);
  const warmApplies = H.cabinetProseAppliesFor(h.plugin, { path: "Areas/work.md", species: "area" });
  const warmKey = H.cabinetProsePaintKeyFor(h.plugin, "Areas/work.md");
  h.plugin.navGroupsTreeBumpGeneration();
  assert.equal(h.plugin.navGroupsTreeChildrenOf("prose", "Areas/work.md"), null);
  // A repaint in the cold window keeps the cabinet and its signature: no flash.
  assert.deepEqual(H.cabinetProseAppliesFor(h.plugin, { path: "Areas/work.md", species: "area" }), warmApplies);
  assert.equal(H.cabinetProsePaintKeyFor(h.plugin, "Areas/work.md"), warmKey);
  // A host never seen warm still gets no cabinet while cold.
  assert.equal(H.cabinetProseAppliesFor(h.plugin, { path: "kid.md", species: "prose" }), null);
  // Releasing the provider forgets every snapshot.
  h.plugin.cabinetProseUnregister();
  assert.equal(H.cabinetProseReadChildren(h.plugin, "Areas/work.md"), null);
  resetProse();
});

test("two mounts of the same parent both repaint on add, removal, and reparent", () => {
  resetProse();
  const h = makeHarness({
    "Areas/work.md": areaNote("[[area]]"),
    "kid.md": proseNote("[[Areas/work]]", { title: "Kid" }),
  });
  warm(h.plugin);
  registerProse(h.plugin);
  H.cabinetProseAppliesFor(h.plugin, { path: "Areas/work.md", species: "area" });
  const repaints = [];
  const viewA = { name: "pane-a", dom: {} };
  const viewB = { name: "pane-b", dom: {} };
  const stackA = { isConnected: true, dispatchEvent: () => true, ownerDocument: { defaultView: {} } };
  const stackB = { isConnected: true, dispatchEvent: () => true, ownerDocument: { defaultView: {} } };
  H.propertyCardCabinetRegisterMount(h.plugin, viewA, "Areas/work.md", stackA, () => { repaints.push("pane-a"); return true; });
  H.propertyCardCabinetRegisterMount(h.plugin, viewB, "Areas/work.md", stackB, () => { repaints.push("pane-b"); return true; });
  H.cabinetProseHandleBuilt(h.plugin);
  repaints.length = 0;
  h.addFile("kid2.md", proseNote("[[Areas/work]]", { title: "Kid Two" }));
  h.plugin.navGroupsTreeHandleChanged({ path: "kid2.md" }, h.caches.get("kid2.md"));
  h.plugin.navGroupsTreeEnsureBuilt();
  assert.deepEqual(repaints.sort(), ["pane-a", "pane-b"]);
  assert.equal(H.cabinetProseHandleBuilt(h.plugin), 0);
  assert.equal(H.cabinetProseHandleBuilt(h.plugin), 0, "no endless repaint loop");
  repaints.length = 0;
  h.caches.delete("kid2.md");
  h.files.delete("kid2.md");
  h.plugin.navGroupsTreeBumpGeneration();
  h.plugin.navGroupsTreeEnsureBuilt();
  assert.deepEqual(repaints.sort(), ["pane-a", "pane-b"]);
  assert.equal(H.cabinetProseHandleBuilt(h.plugin), 0);
  resetProse();
});

test("same-path reparent repaints both views and failed repaints retry", () => {
  resetProse();
  const h = makeHarness({
    "Areas/a.md": areaNote("[[area]]"),
    "Areas/b.md": areaNote("[[area]]"),
    "kid.md": proseNote("[[Areas/a]]", { title: "Kid" }),
  });
  warm(h.plugin);
  registerProse(h.plugin);
  H.cabinetProseAppliesFor(h.plugin, { path: "Areas/a.md", species: "area" });
  const repaints = [];
  let failAOnce = true;
  const viewA = { name: "a", dom: {} };
  const viewB = { name: "b", dom: {} };
  const stackA = { isConnected: true, dispatchEvent: () => true, ownerDocument: { defaultView: {} } };
  const stackB = { isConnected: true, dispatchEvent: () => true, ownerDocument: { defaultView: {} } };
  H.propertyCardCabinetRegisterMount(h.plugin, viewA, "Areas/a.md", stackA, () => {
    if (failAOnce) {
      failAOnce = false;
      repaints.push("a-fail");
      return false;
    }
    repaints.push("a");
    return true;
  });
  H.propertyCardCabinetRegisterMount(h.plugin, viewB, "Areas/a.md", stackB, () => { repaints.push("b"); return true; });
  h.setCache("kid.md", proseNote("[[Areas/a]]", { title: "Kid", summary: "Dek v2" }));
  h.plugin.navGroupsTreeHandleChanged({ path: "kid.md" }, h.caches.get("kid.md"));
  h.plugin.navGroupsTreeEnsureBuilt();
  assert.equal(H.cabinetProseHandleBuilt(h.plugin), 1, "both siblings repaint on dek change");
  assert.ok(repaints.includes("b"), `sibling mounts repaint together, got ${JSON.stringify(repaints)}`);
  assert.ok(repaints.includes("a-fail"), `failed mount attempted, got ${JSON.stringify(repaints)}`);
  assert.equal(H.cabinetProseHandleBuilt(h.plugin), 1, "failed mount retries while sibling stays quiet");
  assert.equal(H.cabinetProseHandleBuilt(h.plugin), 0, "no endless loop after retry");
  resetProse();
});

test("late cold mounts, stack replacement, and release cleanup reconcile once", () => {
  resetProse();
  const h = makeHarness({
    "Areas/work.md": areaNote("[[area]]"),
    "kid.md": proseNote("[[Areas/work]]", { title: "Kid" }),
  });
  registerProse(h.plugin);
  assert.equal(h.plugin.navGroupsTreeChildrenOf("prose", "Areas/work.md"), null);
  const repaints = [];
  const view = { name: "late", dom: {} };
  const stack = { isConnected: true, dispatchEvent: () => true, ownerDocument: { defaultView: {} } };
  H.propertyCardCabinetRegisterMount(h.plugin, view, "Areas/work.md", stack, () => { repaints.push("late"); return true; });
  assert.equal(H.cabinetProseHandleBuilt(h.plugin), 0, "cold first paint has no cabinet");
  warm(h.plugin);
  assert.deepEqual(repaints, ["late"], "late mount gains cabinet once warm via built");
  assert.equal(H.cabinetProseHandleBuilt(h.plugin), 0);
  const stack2 = { isConnected: true, dispatchEvent: () => true, ownerDocument: { defaultView: {} } };
  H.propertyCardCabinetRegisterMount(h.plugin, view, "Areas/work.md", stack2, () => { repaints.push("replaced"); return true; });
  assert.equal(H.cabinetProseHandleBuilt(h.plugin), 1, "replaced stack repaints");
  assert.equal(H.cabinetProseHandleBuilt(h.plugin), 0);
  H.propertyCardCabinetMountsReleasePlugin(h.plugin);
  assert.equal(H.cabinetProseHandleBuilt(h.plugin), 0, "released mounts stay quiet");
  resetProse();
});

test("title, alias, and summary edits invalidate signatures and bodies", () => {
  resetProse();
  const h = makeHarness({
    "Areas/work.md": areaNote("[[area]]"),
    "a.md": proseNote("[[Areas/work]]", { title: "Alpha", summary: "Old dek" }),
    "b.md": proseNote("[[Areas/work]]", { title: "Beta", summary: "Same" }),
  });
  warm(h.plugin);
  registerProse(h.plugin);
  H.cabinetProseAppliesFor(h.plugin, { path: "Areas/work.md", species: "area" });
  const beforeKey = H.cabinetProsePaintKeyFor(h.plugin, "Areas/work.md");
  const beforeHome = h.plugin.homeCardFootExtra("Areas/work.md", null).cabinetDigest;
  h.setCache("a.md", proseNote("[[Areas/work]]", { title: "Alpha Renamed", summary: "Old dek" }));
  h.plugin.navGroupsTreeHandleChanged({ path: "a.md" }, h.caches.get("a.md"));
  h.plugin.navGroupsTreeEnsureBuilt();
  const afterTitleKey = H.cabinetProsePaintKeyFor(h.plugin, "Areas/work.md");
  assert.notEqual(beforeKey, afterTitleKey, "same-path title change invalidates paint key");
  assert.notEqual(beforeHome, h.plugin.homeCardFootExtra("Areas/work.md", null).cabinetDigest);
  const childrenAfterTitle = h.plugin.navGroupsTreeChildrenOf("prose", "Areas/work.md");
  assert.deepEqual(childrenAfterTitle.map((row) => row.path), ["a.md", "b.md"], "ring order preserved");
  h.setCache("a.md", proseNote("[[Areas/work]]", { title: null, alias: "Aliased", summary: "Old dek" }));
  h.plugin.navGroupsTreeHandleChanged({ path: "a.md" }, h.caches.get("a.md"));
  h.plugin.navGroupsTreeEnsureBuilt();
  const afterAliasKey = H.cabinetProsePaintKeyFor(h.plugin, "Areas/work.md");
  assert.notEqual(afterTitleKey, afterAliasKey, "alias fallback change invalidates");
  h.setCache("b.md", proseNote("[[Areas/work]]", { title: "Beta", summary: "New dek" }));
  h.plugin.navGroupsTreeHandleChanged({ path: "b.md" }, h.caches.get("b.md"));
  h.plugin.navGroupsTreeEnsureBuilt();
  const afterSummaryKey = H.cabinetProsePaintKeyFor(h.plugin, "Areas/work.md");
  assert.notEqual(afterAliasKey, afterSummaryKey, "summary-only change invalidates");
  const doc = {
    createElement: (tag) => new FakeNode(tag, doc),
    createTextNode: (text) => ({ nodeType: 3, textContent: String(text), parentNode: null }),
  };
  const container = new FakeNode("div", doc);
  H.cabinetProseBuildBody(h.plugin, { doc, path: "Areas/work.md", container });
  const items = container.children.filter((node) => node.tag === "ul")[0]?.children || [];
  const byHref = new Map();
  for (const item of items) {
    const link = item.children.find((node) => node.tag === "a");
    byHref.set(link.attrs["data-href"], item);
  }
  assert.match(byHref.get("b.md").children.find((node) => node.tag === "span").textContent, /New dek/);
  h.setCache("b.md", proseNote("[[Areas/work]]", { title: "Beta", summary: null }));
  h.plugin.navGroupsTreeHandleChanged({ path: "b.md" }, h.caches.get("b.md"));
  h.plugin.navGroupsTreeEnsureBuilt();
  const afterRemovalKey = H.cabinetProsePaintKeyFor(h.plugin, "Areas/work.md");
  assert.notEqual(afterSummaryKey, afterRemovalKey, "summary removal invalidates");
  const unchangedKey = H.cabinetProsePaintKeyFor(h.plugin, "Areas/work.md");
  h.setCache("b.md", proseNote("[[Areas/work]]", { title: "Beta", summary: null }));
  h.plugin.navGroupsTreeHandleChanged({ path: "b.md" }, h.caches.get("b.md"));
  h.plugin.navGroupsTreeEnsureBuilt();
  assert.equal(H.cabinetProsePaintKeyFor(h.plugin, "Areas/work.md"), unchangedKey, "unchanged display keeps signature");
  resetProse();
});

test("missing summaries paint an inline ghost, a header chip, and problems", () => {
  resetProse();
  const h = makeHarness({
    "Areas/work.md": areaNote("[[area]]"),
    "a.md": proseNote("[[Areas/work]]", { title: "Alpha", summary: "Old dek" }),
    "b.md": proseNote("[[Areas/work]]", { title: "Beta" }),
  });
  warm(h.plugin);
  registerProse(h.plugin);
  const applies = H.cabinetProseAppliesFor(h.plugin, { path: "Areas/work.md", species: "area" });
  assert.equal(applies.count, 2);
  assert.equal(H.cabinetProseMissingCount(h.plugin, h.plugin.navGroupsTreeChildrenOf("prose", "Areas/work.md")), 1);
  assert.deepEqual(applies.attention, {
    icon: "⚠",
    word: "no summary",
    count: 1,
    title: "1 prose note needs a one-line summary",
  });
  assert.equal(applies.problems, "summary-missing:1");

  const doc = {
    createElement: (tag) => new FakeNode(tag, doc),
    createTextNode: (text) => ({ nodeType: 3, textContent: String(text), parentNode: null }),
  };
  const container = new FakeNode("div", doc);
  H.cabinetProseBuildBody(h.plugin, { doc, path: "Areas/work.md", container });
  const items = container.children.filter((node) => node.tag === "ul")[0]?.children || [];
  assert.equal(items.length, 2);
  const byHref = new Map();
  for (const item of items) {
    const link = item.children.find((node) => node.tag === "a");
    byHref.set(link.attrs["data-href"], item);
  }
  const dekRow = byHref.get("a.md");
  const dek = dekRow.children.find((node) => node.tag === "span");
  assert.ok(dek);
  assert.match(dek.textContent, /Old dek/);
  assert.match(dek.attrs.class || "", /bob-cabinet-prose-dek/);
  const ghostRow = byHref.get("b.md");
  const ghost = ghostRow.children.find((node) => node.tag === "button");
  assert.ok(ghost, "a row without a summary ends in an inline ghost");
  assert.match(ghost.attrs.class || "", /bob-cabinet-prose-add-summary/);
  assert.equal(ghost.textContent, "＋ Add summary");
  assert.equal(ghost.attrs["aria-label"], "Add summary to Beta");
  assert.equal(ghost.attrs.title, "Open this prose note and edit its summary");

  // Filling the summary clears the chip and the ghost while keeping the cabinet.
  h.setCache("b.md", proseNote("[[Areas/work]]", { title: "Beta", summary: "Fresh dek" }));
  h.plugin.navGroupsTreeHandleChanged({ path: "b.md" }, h.caches.get("b.md"));
  h.plugin.navGroupsTreeEnsureBuilt();
  const full = H.cabinetProseAppliesFor(h.plugin, { path: "Areas/work.md", species: "area" });
  assert.equal(full.attention, null);
  assert.equal(full.problems, "");
  resetProse();
});

test("the prose ghost opens the child and focuses its summary", () => {
  resetProse();
  const h = makeHarness({
    "Areas/work.md": areaNote("[[area]]"),
    "b.md": proseNote("[[Areas/work]]", { title: "Beta" }),
  });
  warm(h.plugin);
  const calls = [];
  h.plugin.apiNotebookOpenSummary = async (target, source) => {
    calls.push([target, source]);
    return { ok: true, focused: true };
  };
  assert.equal(H.cabinetProseOpenSummary(h.plugin, "b.md", "Areas/work.md"), true);
  assert.deepEqual(calls, [["b.md", "Areas/work.md"]]);
  assert.equal(H.cabinetProseOpenSummary(h.plugin, "", "Areas/work.md"), false);
  assert.equal(H.cabinetProseProblemsFor(0), "");
  assert.equal(H.cabinetProseProblemsFor(2), "summary-missing:2");
  assert.equal(H.cabinetProseAttentionFor(0), null);
  resetProse();
});

class FakeNode {
  constructor(tag, doc) {
    this.tag = tag;
    this.ownerDocument = doc;
    this.children = [];
    this.attrs = {};
    this.parentNode = null;
    this.firstChild = null;
    this.isConnected = true;
    this.nodeType = 1;
    this.listeners = new Map();
  }
  get textContent() {
    return this.children.map((child) => child.textContent || "").join("");
  }
  set textContent(value) {
    this.children = [{ nodeType: 3, textContent: String(value), parentNode: this }];
    this.firstChild = this.children[0];
  }
  setAttribute(name, value) { this.attrs[String(name)] = String(value); }
  getAttribute(name) { return this.attrs[String(name)] ?? null; }
  appendChild(child) {
    child.parentNode = this;
    this.children.push(child);
    this.firstChild = this.children[0];
    return child;
  }
  removeChild(child) {
    const index = this.children.indexOf(child);
    if (index >= 0) this.children.splice(index, 1);
    this.firstChild = this.children[0] || null;
    return child;
  }
  addEventListener(name, callback) { this.listeners.set(name, callback); }
  querySelectorAll(selector) {
    const out = [];
    const visit = (node) => {
      for (const child of node.children || []) {
        if (selector === "a.internal-link" && child.tag === "a") out.push(child);
        visit(child);
      }
    };
    visit(this);
    return out;
  }
}

function resetBranches() {
  H.propertyCardCabinetProvidersResetForTests();
  H.propertyCardCabinetStateResetForTests();
  H.cabinetBranchesResetForTests();
}

test("Root Branches is exactly-once with AREAS and TIME, including a cold index window", () => {
  resetBranches();
  const h = makeHarness({
    "root.md": { frontmatter: {} },
    "body.md": { frontmatter: { type: "[[area]]", parent: "[[root]]" } },
    "all_time.md": { frontmatter: { type: "[[all_time]]", parent: "[[root]]" } },
    "type.md": { frontmatter: { type: "[[type]]", parent: "[[root]]", title: "Kinds", summary: "Note types." } },
    "stray.md": { frontmatter: { parent: "[[root]]", aliases: ["Alpha"] } },
    "_generated/tag_pages/topic/root.md": { frontmatter: { parent: "[[root]]", title: "Tag page" } },
    "_templates/template.md": { frontmatter: { parent: "[[root]]" } },
    "_conflicts/merge.md": { frontmatter: { parent: "[[root]]" } },
    "done/old.md": { frontmatter: { parent: "[[root]]" } },
  });
  const resolveLink = h.app.metadataCache.getFirstLinkpathDest;
  h.app.metadataCache.getFirstLinkpathDest = (target, source) => {
    if (source === "_generated/tag_pages/topic/root.md" && target === "root") return { path: "root.md" };
    return resolveLink(target, source);
  };

  assert.equal(H.cabinetBranchesAppliesFor(h.plugin, { path: "root.md", species: "root" }), null,
    "a host never seen warm has no cabinet");
  assert.equal(H.cabinetBranchesPaintKeyFor(h.plugin, "root.md"), "branches-empty");
  warm(h.plugin);
  const rootApplies = H.cabinetBranchesAppliesFor(h.plugin, { path: "root.md", species: "root" });
  assert.deepEqual(rootApplies, {
    summary: "2 notes · Alpha, Kinds",
    count: 2,
    attention: { icon: "⚠", word: "no summary", count: 1, title: "1 direct root child needs a one-line summary" },
    problems: "summary-missing:1",
  });
  assert.equal(H.cabinetBranchesAppliesFor(h.plugin, { path: "sub/root.md", species: "root" }), null);
  assert.equal(H.cabinetBranchesAppliesFor(h.plugin, { path: "root.md", species: "area" }), null);

  const direct = h.plugin.navGroupsTreeDirectChildrenOf("root.md").map((row) => row.path);
  assert.deepEqual(direct, ["stray.md", "type.md", "body.md", "all_time.md"].sort((left, right) => {
    const labels = { "stray.md": "Alpha", "type.md": "Kinds", "body.md": "body", "all_time.md": "all_time" };
    const a = labels[left].toLowerCase();
    const b = labels[right].toLowerCase();
    return a < b ? -1 : a > b ? 1 : left < right ? -1 : left > right ? 1 : 0;
  }));
  assert.ok(!direct.some((path) => path.includes("_generated")), "the namesake tag page is excluded even when its parent resolves to root.md");
  assert.ok(!direct.some((path) => path.startsWith("_templates/") || path.startsWith("_conflicts/") || path.startsWith("done/")));

  const life = ["body.md"];
  const time = ["all_time.md"];
  const branches = H.cabinetBranchesReadChildren(h.plugin, "root.md").map((row) => row.path);
  assert.deepEqual(branches, ["stray.md", "type.md"]);
  const placements = [...life, ...time, ...branches].reduce((counts, path) => {
    counts.set(path, (counts.get(path) || 0) + 1);
    return counts;
  }, new Map());
  assert.deepEqual([...placements.entries()].sort(), [["all_time.md", 1], ["body.md", 1], ["stray.md", 1], ["type.md", 1]]);

  h.plugin.navGroupsTreeBumpGeneration();
  const coldBranches = H.cabinetBranchesReadChildren(h.plugin, "root.md").map((row) => row.path);
  assert.deepEqual(coldBranches, branches, "a cold repaint keeps its last warm Branches snapshot");
  const coldPlacements = [...life, ...time, ...coldBranches].reduce((counts, path) => {
    counts.set(path, (counts.get(path) || 0) + 1);
    return counts;
  }, new Map());
  assert.ok([...coldPlacements.values()].every((count) => count <= 1));
  resetBranches();
});

test("Branches body shows links, one-line deks, and the summary editor ghost without writes", () => {
  resetBranches();
  const h = makeHarness({
    "root.md": { frontmatter: {} },
    "type.md": { frontmatter: { type: "[[type]]", parent: "[[root]]", title: "Kinds", summary: "Kind catalog\nsecond line" } },
    "stray.md": { frontmatter: { parent: "[[root]]", aliases: ["Alpha"] } },
  });
  warm(h.plugin);
  const opened = [];
  h.plugin.apiNotebookOpenSummary = (target, source) => { opened.push([target, source]); };
  let writes = 0;
  let spawns = 0;
  h.app.vault.modify = () => { writes += 1; };
  h.plugin.spawnBob = () => { spawns += 1; };

  const doc = {
    createElement: (tag) => new FakeNode(tag, doc),
    createTextNode: (text) => ({ nodeType: 3, textContent: String(text), parentNode: null }),
  };
  const container = new FakeNode("div", doc);
  H.cabinetBranchesBuildBody(h.plugin, { doc, path: "root.md", container });
  const list = container.children.find((node) => node.tag === "ul");
  assert.ok(list);
  assert.equal(list.children.length, 2);
  const rows = new Map(list.children.map((row) => [row.children[0].attrs["data-href"], row]));
  assert.equal(rows.get("type.md").children[1].textContent, " — Kind catalog");
  const ghost = rows.get("stray.md").children.find((node) => node.tag === "button");
  assert.equal(ghost.textContent, "＋ Add summary");
  assert.equal(ghost.attrs["aria-label"], "Add summary to Alpha");
  ghost.listeners.get("click")({ preventDefault() {}, stopPropagation() {} });
  assert.deepEqual(opened, [["stray.md", "root.md"]]);
  assert.equal(writes, 0);
  assert.equal(spawns, 0);
  resetBranches();
});

test("Root Branches lists a type-album child of root.md with zero records and never reads a stored catalog", () => {
  resetBranches();
  const h = makeHarness({
    "root.md": { frontmatter: {} },
    "podcasts.md": { frontmatter: { type: "[[album]]", parent: "[[root]]", title: "Podcasts" } },
  });
  let catalogReads = 0;
  h.plugin.albumReportState = () => {
    catalogReads += 1;
    return { report: null };
  };
  let writes = 0;
  let spawns = 0;
  h.app.vault.modify = () => { writes += 1; };
  h.app.vault.cachedRead = async () => { catalogReads += 1; return ""; };
  h.plugin.spawnBob = () => { spawns += 1; };
  assert.equal(H.cabinetBranchesAppliesFor(h.plugin, { path: "root.md", species: "root" }), null,
    "a host never seen warm has no cabinet");
  warm(h.plugin);
  const applies = H.cabinetBranchesAppliesFor(h.plugin, { path: "root.md", species: "root" });
  assert.ok(applies);
  assert.match(applies.summary, /Podcasts/);
  assert.equal(applies.count, 1);
  const children = H.cabinetBranchesReadChildren(h.plugin, "root.md");
  assert.deepEqual(children.map((row) => row.path), ["podcasts.md"]);
  assert.notEqual(children[0].kind, "area", "albums stay out of AREAS; Branches still lists them");
  const doc = {
    createElement: (tag) => new FakeNode(tag, doc),
    createTextNode: (text) => ({ nodeType: 3, textContent: String(text), parentNode: null }),
  };
  const container = new FakeNode("div", doc);
  H.cabinetBranchesBuildBody(h.plugin, { doc, path: "root.md", container });
  const list = container.children.find((node) => node.tag === "ul");
  assert.equal(list.children.length, 1);
  assert.equal(list.children[0].children[0].attrs["data-href"], "podcasts.md");
  assert.equal(catalogReads, 0, "Branches never requests a stored root.md album catalog");
  assert.equal(writes, 0);
  assert.equal(spawns, 0);
  resetBranches();
});

test("Root Branches follows configured vault.root_file=life and rejects decoy root.md, sub/life.md, and tag pages", () => {
  const { PluginClass: LifePlugin, helpers: L } = require("./vault-root-test-helper.cjs").loadPluginWithVaultRoot("bob-ledger-tools", { rootFile: "life" });
  L.cabinetBranchesResetForTests();
  const files = {
    "life.md": { frontmatter: {} },
    "root.md": { frontmatter: { parent: "[[life]]", title: "Decoy root" } },
    "sub/life.md": { frontmatter: { parent: "[[life]]", title: "Nested life" } },
    "_generated/tag_pages/topic/root.md": { frontmatter: { parent: "[[life]]", title: "Tag page" } },
    "body.md": { frontmatter: { type: "[[area]]", parent: "[[life]]" } },
    "all_time.md": { frontmatter: { parent: "[[life]]" } },
    "type.md": { frontmatter: { parent: "[[life]]", title: "Kinds", summary: "Note kinds." } },
  };
  const entries = Object.keys(files).map((p) => ({ path: p, extension: "md" }));
  const app = {
    vault: {
      getMarkdownFiles: () => entries,
      getAbstractFileByPath: (p) => entries.find((f) => f.path === p) || null,
      on: () => ({}),
    },
    metadataCache: {
      getFileCache: (f) => files[f?.path || f] || null,
      getFirstLinkpathDest: (target) => {
        const clean = String(target || "").replace(/\.md$/i, "");
        return entries.find((f) => f.path === `${clean}.md`) || null;
      },
      on: () => ({}),
    },
    workspace: { on: () => ({}), getLeavesOfType: () => [], activeLeaf: null },
  };
  const plugin = new LifePlugin(app);
  plugin.navGroupsTodayOverride = "2026-12-28";
  plugin.setupNavGroups();
  plugin.navGroupsTreeEnsureBuilt();
  const applies = L.cabinetBranchesAppliesFor(plugin, { path: "life.md", species: "root" });
  assert.ok(applies);
  const paths = L.cabinetBranchesReadChildren(plugin, "life.md").map((row) => row.path);
  assert.deepEqual(paths, ["root.md", "type.md", "sub/life.md"].sort((a, b) => {
    const labels = { "root.md": "Decoy root", "type.md": "Kinds", "sub/life.md": "Nested life" };
    return labels[a].toLowerCase().localeCompare(labels[b].toLowerCase());
  }));
  assert.ok(!paths.some((p) => p.includes("_generated")));
  assert.equal(L.cabinetBranchesAppliesFor(plugin, { path: "root.md", species: "root" }), null);
  assert.equal(L.cabinetBranchesAppliesFor(plugin, { path: "sub/life.md", species: "root" }), null);
  assert.equal(L.cabinetBranchesAppliesFor(plugin, { path: "_generated/tag_pages/topic/root.md", species: "root" }), null);
  L.cabinetBranchesResetForTests();
});
