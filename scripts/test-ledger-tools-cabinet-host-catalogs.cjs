"use strict";

const assert = require("node:assert/strict");
const Module = require("node:module");
const test = require("node:test");

const originalLoad = Module._load;
Module._load = function loadWithStubs(request, parent, isMain) {
  if (request === "obsidian") return {
    MarkdownView: class {}, Modal: class {}, Notice: class {}, Plugin: class {},
    Platform: { isDesktopApp: true }, normalizePath: (value) => value, parseYaml: () => ({}),
  };
  if (request === "@codemirror/state") return {};
  if (request === "@codemirror/view") return {};
  return originalLoad.call(this, request, parent, isMain);
};
const LedgerToolsPlugin = require("../plugins/bob-ledger-tools/main.js");
const { helpers: H } = LedgerToolsPlugin;
Module._load = originalLoad;

function notebookPlugin(catalog, stateOverrides = {}) {
  const state = {
    report: { catalogsByHostPath: new Map([["Areas/work.md", catalog]]) },
    stale: false,
    refreshing: false,
    syncBusy: false,
    ...stateOverrides,
  };
  return {
    notebookCatalogState: () => state,
    notebookCatalogPaintOptions: () => ({ handlers: { sync() {}, retry() {} } }),
  };
}

const REGION = [
  "<!-- bob:notebooks:begin v1 -->",
  "> [!notebooks]",
  "> - [[Notebook One]]",
  ">   - [[Nested Notebook]]",
  "<!-- bob:notebooks:end -->",
].join("\n");

test("host catalog source summaries count direct and nested links", () => {
  const scans = H.propertyCardCatalogRegions(REGION);
  const counts = H.propertyCardCabinetHostSourceCounts(scans.notebooks.regions[0]);
  assert.deepEqual(counts, { direct: 1, nested: 1, closed: 0 });

  const plugin = notebookPlugin({ state: "current", notebooks: 2 });
  const applied = H.propertyCardCabinetHostApply(plugin, "notebooks", {
    path: "Areas/work.md", species: "area", source: REGION,
  });
  assert.equal(applied.summary, "2 notebooks · 1 nested");
  assert.equal(applied.count, 2);
  assert.equal(applied.attention, null);
  assert.equal(applied.problems, "");
  assert.equal(applied.actions.length, 0);
});

test("missing, stale, and damaged host catalogs stay actionable, including empty reports", () => {
  const missing = H.propertyCardCabinetHostApply(
    notebookPlugin({ state: "missing", notebooks: 0 }),
    "notebooks",
    { path: "Areas/work.md", species: "area", source: "# Work\n" },
  );
  assert.equal(missing.summary, "0 notebooks");
  assert.equal(missing.count, 0);
  assert.equal(missing.attention.word, "missing");
  assert.match(missing.actions[0].label, /Sync/);

  const stale = H.propertyCardCabinetHostApply(
    notebookPlugin({ state: "stale", notebooks: 0 }),
    "notebooks",
    { path: "Areas/work.md", species: "area", source: "# Work\n" },
  );
  assert.equal(stale.attention.word, "stale");
  assert.match(stale.actions[0].label, /Sync/);

  const damaged = H.propertyCardCabinetHostApply(
    notebookPlugin({ state: "current", notebooks: 1 }),
    "notebooks",
    {
      path: "Areas/work.md", species: "area",
      source: "<!-- bob:notebooks:begin v1 -->\n> [!notebooks]\n> - [[Notebook One]]\n",
    },
  );
  assert.ok(damaged.damage);
  assert.equal(damaged.attention.word, "damaged");
  assert.match(damaged.actions[0].label, /Sync/);
});

test("current empty catalogs disappear and non-property card species do not acquire providers", () => {
  const plugin = notebookPlugin({ state: "current", notebooks: 0 });
  assert.equal(H.propertyCardCabinetHostApply(plugin, "notebooks", {
    path: "Areas/work.md", species: "area", source: "# Work\n",
  }), null);
  assert.equal(H.propertyCardCabinetHostApply(plugin, "notebooks", {
    path: "Inbox.md", species: "prose", source: REGION,
  }), null);
});

const { loadPluginWithVaultRoot } = require("./vault-root-test-helper.cjs");

test("Areas on the Root Card require the report's exact root.md catalog", () => {
  const source = "---\n---\n\n## Areas\n\n> [!areas]\n> - [[body]]\n";
  const reportState = (catalogs) => ({
    report: { catalogsByHostPath: new Map(catalogs), areasByPath: new Map() },
    stale: false,
    refreshing: false,
    syncBusy: false,
  });
  const plugin = (catalogs) => ({ areasCatalogState: () => reportState(catalogs) });
  const rootCatalog = {
    path: "root.md", host: "root", kind: "root", state: "current",
    rows: [{ path: "body.md", link: "body", depth: 0 }], issues: [],
  };

  const applied = H.propertyCardCabinetHostApply(plugin([["root.md", rootCatalog]]), "areas", {
    path: "root.md", species: "root", source,
  });
  assert.ok(applied, "the report-listed root catalog receives the Areas provider");
  assert.equal(applied.count, 1);

  assert.equal(H.propertyCardCabinetHostApply(plugin([]), "areas", {
    path: "root.md", species: "root", source,
  }), null, "a callout alone cannot make the Root Card an Areas host");
  assert.equal(H.propertyCardCabinetHostApply(plugin([["sub/root.md", rootCatalog]]), "areas", {
    path: "sub/root.md", species: "root", source,
  }), null, "a nested namesake is never the vault-root host");

  const rawPlugin = {
    areasCatalogState: () => ({
      report: {
        catalogs: [rootCatalog],
        areas: [{ path: "body.md", stem: "body", link: "body", hue: "blue" }],
      },
      stale: false, refreshing: false, syncBusy: false,
    }),
  };
  const fromArray = H.propertyCardCabinetHostApply(rawPlugin, "areas", {
    path: "root.md", species: "", source,
  });
  assert.ok(fromArray, "a JSON catalogs array is enough to host Areas on root.md");
  assert.equal(fromArray.count, 1);
  const emptySource = H.propertyCardCabinetHostApply(rawPlugin, "areas", {
    path: "root.md", species: "root", source: "",
  });
  assert.ok(emptySource, "the root catalog still hosts Areas while source is catching up");
  assert.equal(emptySource.count, 1);
});

test("re-rooted Root Card Areas cabinet mounts six depth-0 rows, Sync, and problems", () => {
  const six = ["body", "cash", "dev", "gtd", "job", "love"];
  const source = [
    "---", "---", "", "## Areas", "", "> [!areas]",
    ...six.map((stem) => `> - [[${stem}]]`),
    "",
  ].join("\n");
  const rootCatalog = {
    path: "root.md", host: "root", kind: "root", state: "stale",
    rows: six.map((stem) => ({ path: `${stem}.md`, link: stem, depth: 0 })),
    issues: [{ path: "root.md", code: "area_catalog_stale", severity: "warning", line: null, message: "catalog missing" }],
  };
  const plugin = {
    areasCatalogState: () => ({
      report: { catalogsByHostPath: new Map([["root.md", rootCatalog]]), areasByPath: new Map() },
      stale: true, refreshing: false, syncBusy: false,
    }),
    areasCatalogOptions: () => ({ handlers: { sync() {}, retry() {} } }),
  };
  const applied = H.propertyCardCabinetHostApply(plugin, "areas", {
    path: "root.md", species: "root", source,
  });
  assert.ok(applied, "the six-row root catalog receives the Areas provider");
  assert.equal(applied.count, 6);
  assert.equal(applied.attention.word, "stale");
  assert.match(applied.actions[0].label, /sync/i);
  assert.match(applied.problems, /stale/);
  assert.deepEqual(H.propertyCardCabinetNumbering(["areas", "branches"]), [
    { kind: "areas", number: 2 }, { kind: "branches", number: 1 },
  ], "Areas is cabinet -2 when Branches is -1");

  const heading = new ReadingNode("h2", "", "Areas");
  const callout = new ReadingNode("div", "callout", "", { "data-callout": "areas" });
  const preview = new ReadingNode("div", "markdown-preview-view").append(
    new ReadingNode("div", "markdown-preview-sizer").append(
      new ReadingNode("div").append(heading),
      new ReadingNode("div").append(callout),
    ),
  );
  const view = { containerEl: preview, file: { path: "root.md" } };
  const host = { homeCardSourceCache: new Map([["root.md", source]]) };
  const plan = H.propertyCardCatalogRegionForHide(source, "areas");
  const release = H.propertyCardCabinetHostMountClaim("areas", host, {
    path: "root.md", view, panel: {}, applied: { plan }, source, readingScope: preview,
  });
  assert.equal(typeof release, "function");
  assert.equal(heading.classList.contains("bob-cabinet-absorbed"), true);
  assert.equal(callout.classList.contains("bob-cabinet-absorbed"), true);
  release();
  assert.equal(heading.classList.contains("bob-cabinet-absorbed"), false);
});

test("Areas cabinet on configured life.md rejects decoy root.md, sub/life.md, and tag page", () => {
  const { helpers: L } = loadPluginWithVaultRoot("bob-ledger-tools", { rootFile: "life" });
  const source = "---\n---\n\n## Areas\n\n> [!areas]\n> - [[body]]\n";
  const lifeCatalog = {
    path: "life.md", host: "life", kind: "root", state: "current",
    rows: [{ path: "body.md", link: "body", depth: 0 }], issues: [],
  };
  const decoyCatalog = {
    path: "root.md", host: "root", kind: "root", state: "current",
    rows: [{ path: "body.md", link: "body", depth: 0 }], issues: [],
  };
  const plugin = (catalogs) => ({
    areasCatalogState: () => ({
      report: { catalogsByHostPath: new Map(catalogs), areasByPath: new Map() },
      stale: false, refreshing: false, syncBusy: false,
    }),
  });
  const applied = L.propertyCardCabinetHostApply(plugin([["life.md", lifeCatalog]]), "areas", {
    path: "life.md", species: "root", source,
  });
  assert.ok(applied);
  assert.equal(applied.count, 1);
  assert.equal(L.propertyCardCabinetHostApply(plugin([["life.md", decoyCatalog]]), "areas", {
    path: "life.md", species: "root", source,
  }), null, "catalog path must match configured life.md");
  for (const wrong of ["root.md", "sub/life.md", "_generated/tag_pages/topic/root.md"]) {
    assert.equal(L.propertyCardCabinetHostApply(plugin([[wrong, lifeCatalog]]), "areas", {
      path: wrong, species: "root", source,
    }), null, `${wrong} never hosts root Areas`);
  }
});

test("provider installation registers each host catalog and digest follows report changes", () => {
  H.propertyCardCabinetProvidersResetForTests();
  const releases = [];
  let notebookCount = 1;
  const plugin = {
    app: {},
    homeCardSourceCache: new Map([["Areas/work.md", REGION]]),
    homeCardCardModelFor: () => ({ kind: "area" }),
    notebookCatalogState: () => ({ report: {
      catalogsByHostPath: new Map([["Areas/work.md", { state: "current", notebooks: notebookCount }]]),
    } }),
    notebookCatalogPaintOptions: () => ({ handlers: { sync() {}, retry() {} } }),
    apiNotebookSubscribe(callback) { releases.push(callback); return () => {}; },
    registerDomEvent() {},
  };
  assert.equal(H.propertyCardCabinetHostInstall(plugin), true);
  assert.deepEqual(H.PROPERTY_CARD_HOST_CATALOG_KINDS.map((kind) => H.propertyCardCabinetProviderFor(kind) != null), [true, true, true, true]);
  const before = H.propertyCardCabinetHostDigest(plugin, "Areas/work.md", REGION);
  notebookCount = 2;
  const after = H.propertyCardCabinetHostDigest(plugin, "Areas/work.md", REGION);
  assert.notEqual(before, after);
  assert.equal(H.propertyCardCabinetHostPaintKey(plugin, "notebooks", "Areas/work.md"),
    H.propertyCardCabinetHostDigest(plugin, "Areas/work.md", REGION));
  H.propertyCardCabinetProvidersReleasePlugin(plugin);
  H.propertyCardCabinetProvidersResetForTests();
});

// A minimal Reading DOM: preview > sizer > sections, enough for the source-
// aware absorption scan in 240wh.
class ReadingNode {
  constructor(tagName, className = "", text = "", attrs = {}) {
    this.nodeType = 1;
    this.tagName = tagName.toUpperCase();
    this.children = [];
    this.parentNode = null;
    this.text = text;
    this.attrs = new Map(Object.entries(attrs));
    const names = new Set(String(className).split(/\s+/).filter(Boolean));
    this.classList = {
      add: (name) => names.add(name),
      remove: (name) => names.delete(name),
      contains: (name) => names.has(name),
    };
  }
  get textContent() { return this.text + this.children.map((child) => child.textContent).join(""); }
  append(...nodes) { for (const node of nodes) { node.parentNode = this; this.children.push(node); } return this; }
  getAttribute(name) { return this.attrs.has(name) ? this.attrs.get(name) : null; }
  matches(selector) {
    return String(selector).split(",").some((part) => {
      const value = part.trim();
      const cls = /^\.([\w-]+)$/.exec(value);
      return Boolean(cls && this.classList.contains(cls[1]));
    });
  }
  closest(selector) { let node = this; while (node) { if (node.matches(selector)) return node; node = node.parentNode; } return null; }
  querySelectorAll(selector) {
    const found = [];
    const visit = (node) => {
      for (const child of node.children) {
        if (selector === "[data-callout]" ? child.getAttribute("data-callout") !== null
          : selector === "h2" ? child.tagName === "H2" : child.matches(selector)) found.push(child);
        visit(child);
      }
    };
    visit(this);
    return found;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  compareDocumentPosition() { return 4; }
}

test("a superseded Reading mount leaves its replacement's absorption tags in place", () => {
  const path = "Areas/cash.md";
  const source = [
    "---", 'type: "[[area]]"', "---", "", "# Cash", "",
    "## Notebooks", "", "> [!notebooks]", "> - **[[tools|Tools]]** — Notes about tools.", "",
    "## Notes", "", "Body.", "",
  ].join("\n");
  const plan = H.propertyCardCatalogRegionForHide(source, "notebooks");
  assert.ok(plan && !plan.damage);
  const heading = new ReadingNode("h2", "", "Notebooks");
  const callout = new ReadingNode("div", "callout", "", { "data-callout": "notebooks" });
  const preview = new ReadingNode("div", "markdown-preview-view").append(
    new ReadingNode("div", "markdown-preview-sizer").append(
      new ReadingNode("div").append(heading),
      new ReadingNode("div").append(callout),
    ),
  );
  const view = { containerEl: preview, file: { path } };
  const plugin = { homeCardSourceCache: new Map([[path, source]]) };
  const mount = () => H.propertyCardCabinetHostMountClaim("notebooks", plugin, {
    path, view, panel: {}, applied: { plan }, source, readingScope: preview,
  });
  const absorbed = () => [heading, callout].map((node) => node.classList.contains("bob-cabinet-absorbed"));

  // The host re-renders the card: the replacement mounts and tags the same
  // rendered nodes before the registry releases the superseded mount.
  const first = mount();
  assert.equal(typeof first, "function");
  const second = mount();
  assert.equal(typeof second, "function");
  first();
  assert.deepEqual(absorbed(), [true, true], "the live replacement keeps the stored section hidden");
  second();
  assert.deepEqual(absorbed(), [false, false], "releasing the last mount fails open");

  // A lone mount still untags on release.
  const lone = mount();
  assert.deepEqual(absorbed(), [true, true]);
  lone();
  assert.deepEqual(absorbed(), [false, false]);
});

function wrapCatalog(kind, body) {
  const heading = kind[0].toUpperCase() + kind.slice(1);
  return ["---", 'type: "[[area]]"', "---", "", `# Host`, "", `## ${heading}`, "", `> [!${kind}]`, ">", ...body, ""].join("\n");
}

function projectsPlugin(rows) {
  const projectsByPath = new Map();
  for (const row of rows) projectsByPath.set(row.path, row);
  return {
    projectsReportState: () => ({
      report: {
        projectsByPath,
        catalogsByHostPath: new Map([["host.md", { state: "current", host: "host" }]]),
      },
      stale: false,
      refreshing: false,
      syncBusy: false,
    }),
    projectsCatalogOptions: () => ({ handlers: { sync() {}, retry() {} } }),
    projectsCatalogFoldMap: () => new Map(),
  };
}

test("notebook and album counters skip owner-group bullets and keep nested members", () => {
  const source = wrapCatalog("notebooks", [
    "> - [[Direct]]",
    "> - 🧩 [[proj]]",
    ">   - [[Nested One]]",
    ">   - [[Nested Two]]",
  ]);
  const scans = H.propertyCardCatalogRegions(source);
  assert.deepEqual(H.propertyCardCabinetHostSourceCounts(scans.notebooks.regions[0], "notebooks"), {
    direct: 1, nested: 2, closed: 0,
  });
  const applied = H.propertyCardCabinetHostApply({}, "notebooks", {
    path: "dev.md", species: "area", source,
  });
  assert.equal(applied.summary, "3 notebooks · 2 nested");
  assert.equal(applied.count, 3);

  const albums = wrapCatalog("albums", [
    "> - 🧩 [[owner]]",
    ">   - [[Movies]]",
    "> - [[Loose]]",
  ]);
  const albumApplied = H.propertyCardCabinetHostApply({}, "albums", {
    path: "dev.md", species: "area", source: albums,
  });
  assert.equal(albumApplied.summary, "2 albums · 1 nested");
  assert.equal(albumApplied.count, 2);
});

test("projects headers lead with the open count and treat Closed rows as closed", () => {
  const bob = wrapCatalog("projects", [
    "> - **[[alpha]]**",
    "> - **[[beta]]**",
    ">   - **[[nested-open]]**",
    "> - **[[gamma]]**",
    "> - **Closed**",
    ">   - ✅ **[[done-a]]** — shipped",
    ">   - ✅ **[[done-b]]**",
    ">   - ✅ **[[done-c]]**",
    ">   - ✅ **[[done-d]]**",
  ]);
  const bobScans = H.propertyCardCatalogRegions(bob);
  assert.deepEqual(H.propertyCardCabinetHostSourceCounts(bobScans.projects.regions[0], "projects"), {
    direct: 3, nested: 1, closed: 4,
  });
  const bobApplied = H.propertyCardCabinetHostApply({}, "projects", {
    path: "bob.md", species: "project", source: bob,
  });
  assert.equal(bobApplied.summary, "4 open · 4 closed · 1 nested");
  assert.equal(bobApplied.count, 4);

  const saseLines = [];
  for (let index = 1; index <= 23; index += 1) saseLines.push(`> - **[[open-${index}]]**`);
  saseLines.push("> - **Closed**");
  for (let index = 1; index <= 38; index += 1) saseLines.push(`>   - ✅ **[[closed-${index}]]**`);
  const sase = wrapCatalog("projects", saseLines);
  const saseApplied = H.propertyCardCabinetHostApply({}, "projects", {
    path: "sase.md", species: "project", source: sase,
  });
  assert.equal(saseApplied.summary, "23 open · 38 closed");
  assert.equal(saseApplied.count, 23);

  const emptyOpen = wrapCatalog("projects", [
    "> - **Closed**",
    ">   - ✅ **[[only-closed]]**",
  ]);
  const emptyApplied = H.propertyCardCabinetHostApply({}, "projects", {
    path: "quiet.md", species: "area", source: emptyOpen,
  });
  assert.equal(emptyApplied.summary, "0 open · 1 closed");
  assert.equal(emptyApplied.count, 0);
});

test("projects report fallback uses the open/closed partition and keeps tally meta", () => {
  const plugin = projectsPlugin([
    { path: "open.md", parent: "host.md", state: "open", stem: "open" },
    { path: "blocked.md", parent: "host.md", state: "blocked", stem: "blocked" },
    { path: "done.md", parent: "host.md", state: "done", stem: "done", closed_on: "2026-11-20" },
  ]);
  const applied = H.propertyCardCabinetHostApply(plugin, "projects", {
    path: "host.md", species: "area", source: "# Host\n",
  });
  assert.equal(applied.summary, "2 open · 1 closed");
  assert.equal(applied.count, 2);
  assert.equal(applied.meta, "2 open · 1 blocked · 1 closed");

  const quiet = projectsPlugin([
    { path: "done.md", parent: "host.md", state: "done", stem: "done", closed_on: "2026-11-20" },
  ]);
  const quietApplied = H.propertyCardCabinetHostApply(quiet, "projects", {
    path: "host.md", species: "area", source: "# Host\n",
  });
  assert.equal(quietApplied.summary, "0 open · 1 closed");
  assert.equal(quietApplied.count, 0);
});
