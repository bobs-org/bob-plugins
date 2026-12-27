// Dashboard collections: PROJECTS / REFERENCES membership, Base contracts,
// snapshot isolation, and chip rendering (`api.dashboardCollections` v1).
const assert = require("node:assert/strict");
const Module = require("node:module");
const test = require("node:test");

class TestPlugin {
  constructor(app) {
    this.app = app;
  }

  addCommand() {}
  registerEditorExtension() {}
  registerEvent() {}
  registerMarkdownCodeBlockProcessor(language, handler) {
    this.codeBlocks = this.codeBlocks || {};
    this.codeBlocks[language] = handler;
  }

  registerInterval(handle) {
    return handle;
  }
}

const originalLoad = Module._load;
Module._load = function loadWithObsidianStubs(request, parent, isMain) {
  if (request === "obsidian") {
    return {
      MarkdownView: class {},
      Notice: class {},
      Platform: { isDesktopApp: true },
      Plugin: TestPlugin,
      normalizePath: (value) => value,
      parseYaml: (text) => JSON.parse(text),
    };
  }
  if (request === "@codemirror/state") {
    return { Prec: { highest: (value) => value } };
  }
  if (request === "@codemirror/view") {
    return {
      EditorView: { updateListener: { of: (listener) => ({ listener }) } },
      keymap: { of: (value) => value },
    };
  }
  return originalLoad.call(this, request, parent, isMain);
};

const LedgerToolsPlugin = require("../plugins/bob-ledger-tools/main.js");
const { helpers } = LedgerToolsPlugin;
Module._load = originalLoad;

const {
  DASHBOARD_COLLECTIONS_VERSION,
  DASHBOARD_COLLECTION_PROJECTS_VIEW,
  DASHBOARD_COLLECTION_REFERENCES_VIEW,
  dashboardCollectionIsProjectMember,
  dashboardCollectionIsReferenceMember,
  dashboardCollectionValidateProjectsBase,
  dashboardCollectionValidateRefsBase,
  dashboardCollectionEntryFor,
  dashboardCollectionChipModel,
  dashboardCollectionChipClass,
  setReadyAnchorContent,
} = helpers;

function resolverTo(destPath) {
  return () => (destPath === null ? null : { path: destPath });
}

function projectNote(overrides = {}) {
  return {
    path: "work.md",
    frontmatter: { type: "[[project]]", status: "wip" },
    ...overrides,
    frontmatter: {
      type: "[[project]]",
      status: "wip",
      ...(overrides.frontmatter || {}),
    },
  };
}

test("collections namespace version is additive v1", () => {
  assert.equal(DASHBOARD_COLLECTIONS_VERSION, 1);
  assert.equal(DASHBOARD_COLLECTION_PROJECTS_VIEW, "🚀 Active");
  assert.equal(DASHBOARD_COLLECTION_REFERENCES_VIEW, "🔖 Reading Queue");
});

test("collection chip classes stay collection-specific through paint and refresh", () => {
  for (const kind of ["projects", "references"]) {
    const plainModel = { placeholder: false };
    const placeholderModel = { placeholder: true };
    const expectedClass = `bob-plan-chip bob-plan-${kind}`;
    assert.equal(dashboardCollectionChipClass(kind, plainModel), expectedClass);
    assert.equal(
      dashboardCollectionChipClass(kind, placeholderModel),
      `${expectedClass} bob-plan-unavailable`,
    );

    const direct = {
      attrs: {},
      cls: "",
      children: [],
      setAttribute(name, value) {
        this.attrs[name] = value;
      },
    };
    setReadyAnchorContent(
      direct,
      { count: null, cap: null, over: false, tooltip: "", aria: "" },
      { kind, label: kind.toUpperCase() },
    );
    assert.equal(direct.attrs.class, expectedClass);
    assert.equal(direct.cls, expectedClass);

    const plugin = pluginWith(stubApp({ "a.md": { type: "[[project]]", status: "wip" } }));
    const host = stubHost();
    const chip = plugin.dashboardCollectionsRenderChip(host, {
      kind,
      sourcePath: "dash.md",
      component: { register() {} },
    });
    assert.ok(chip);
    assert.equal(chip.attrs.class, expectedClass);
    assert.equal(chip.cls, expectedClass);
    assert.equal(chip.attrs.class.includes("bob-plan-ready"), false);
    const firstPaintClass = chip.attrs.class;
    assert.equal(plugin.refreshDashboardCollectionChips(new Date()), true);
    assert.equal(chip.attrs.class, firstPaintClass);

    const placeholderPlugin = pluginWith(stubApp({}));
    placeholderPlugin.dashboardCollectionsBase = null;
    const placeholder = placeholderPlugin.dashboardCollectionsRenderChip(stubHost(), {
      kind,
      sourcePath: "dash.md",
      component: { register() {} },
    });
    assert.ok(placeholder);
    assert.equal(
      placeholder.attrs.class,
      `${expectedClass} bob-plan-unavailable`,
    );
  }
});

test("projects: scalar resolved links count, lists never widen", () => {
  const toProject = resolverTo("project.md");
  assert.equal(
    dashboardCollectionIsProjectMember(projectNote(), toProject),
    true,
  );
  assert.equal(
    dashboardCollectionIsProjectMember(
      projectNote({ frontmatter: { type: "[[project|P]]", status: "wip" } }),
      toProject,
    ),
    true,
  );
  assert.equal(
    dashboardCollectionIsProjectMember(
      projectNote({ frontmatter: { type: "project", status: "wip" } }),
      toProject,
    ),
    true,
  );
  assert.equal(
    dashboardCollectionIsProjectMember(
      projectNote({ frontmatter: { type: "[[area]]", status: "wip" } }),
      resolverTo("area.md"),
    ),
    false,
  );
  assert.equal(
    dashboardCollectionIsProjectMember(
      projectNote({ frontmatter: { type: ["[[project]]"], status: "wip" } }),
      toProject,
    ),
    false,
  );
  assert.equal(
    dashboardCollectionIsProjectMember(
      projectNote({ frontmatter: { type: undefined, status: "wip" } }),
      toProject,
    ),
    false,
  );
});

test("projects: templates and exact scalar status", () => {
  const toProject = resolverTo("project.md");
  assert.equal(
    dashboardCollectionIsProjectMember(
      projectNote({ path: "_templates/work.md" }),
      toProject,
    ),
    false,
  );
  assert.equal(
    dashboardCollectionIsProjectMember(
      projectNote({ path: "a/_templates/work.md" }),
      toProject,
    ),
    false,
  );
  assert.equal(
    dashboardCollectionIsProjectMember(
      projectNote({ path: "_templates.md" }),
      toProject,
    ),
    true,
  );
  const rejected = [
    "waiting",
    "WIP",
    "wip-extra",
    ["wip"],
    "done",
    "canceled",
    "active",
    undefined,
    null,
    42,
  ];
  for (const status of rejected) {
    assert.equal(
      dashboardCollectionIsProjectMember(
        projectNote({ frontmatter: { type: "[[project]]", status } }),
        toProject,
      ),
      false,
      `status ${JSON.stringify(status)}`,
    );
  }
});

test("references: exact prefix, md only, exact scalar status", () => {
  const ref = (path, status) => ({ path, frontmatter: { status } });
  assert.equal(dashboardCollectionIsReferenceMember(ref("ref/a.md", "next")), true);
  assert.equal(dashboardCollectionIsReferenceMember(ref("ref/nested/b.md", "wip")), true);
  assert.equal(dashboardCollectionIsReferenceMember(ref("ref/a.md", "ready")), true);
  assert.equal(dashboardCollectionIsReferenceMember(ref("ref.md", "next")), false);
  assert.equal(dashboardCollectionIsReferenceMember(ref("refs/a.md", "next")), false);
  assert.equal(dashboardCollectionIsReferenceMember(ref("Ref/a.md", "next")), false);
  assert.equal(dashboardCollectionIsReferenceMember(ref("ref/a.pdf", "next")), false);
  assert.equal(dashboardCollectionIsReferenceMember(ref("lib/a.md", "next")), false);
  assert.equal(dashboardCollectionIsReferenceMember(ref("ref/a.md", "read")), false);
  assert.equal(dashboardCollectionIsReferenceMember(ref("ref/a.md", "Next")), false);
  assert.equal(dashboardCollectionIsReferenceMember(ref("ref/a.md", "unread")), false);
  assert.equal(dashboardCollectionIsReferenceMember(ref("ref/a.md", ["next"])), false);
  assert.equal(dashboardCollectionIsReferenceMember(ref("ref/a.md", null)), false);
  assert.equal(dashboardCollectionIsReferenceMember({ path: "ref/a.md", frontmatter: null }), false);
});

// The membership-affecting parts of today's `projects.base`, plus some
// presentation keys the contract ignores. Each rejection test changes one
// thing, so a passing fixture proves which change was refused.
function currentProjectsBase() {
  return {
    filters: { and: ['note.type == link("project")', 'file.inFolder("_templates") == false'] },
    formulas: { title_link: "file.asLink()" },
    views: [
      {
        type: "table",
        name: "🚀 Active",
        filters: { and: ['status == "wip"'] },
        groupBy: { property: "parent", direction: "ASC" },
        order: ["formula.title_link"],
        sort: [{ property: "file.mtime", direction: "DESC" }],
      },
      {
        type: "table",
        name: "✅ Closed",
        filters: { or: ['status == "done"', 'status == "canceled"'] },
      },
      { type: "table", name: "📦 All Projects" },
    ],
  };
}

test("projects base contract: accept the current file, name each drift", () => {
  assert.deepEqual(dashboardCollectionValidateProjectsBase(currentProjectsBase()), {
    ok: true,
    reason: null,
  });

  const missing = 'projects.base "🚀 Active" view is missing';
  const limited = 'projects.base "🚀 Active" view has a result limit';
  const changed = 'projects.base "🚀 Active" view filters changed';
  const cases = [
    ["old view name", missing, (base) => { base.views[0].name = "🚀 Active & Waiting"; }],
    ["view limit", limited, (base) => { base.views[0].limit = 10; }],
    ["old filter", changed, (base) => {
      base.views[0].filters.and = ['status.containsAny("wip", "waiting")'];
    }],
    ["extra filter", changed, (base) => { base.views[0].filters.and.push('priority == 0'); }],
    ["extra nested filter", changed, (base) => {
      base.views[0].filters.and.push({ or: ['priority == 0'] });
    }],
    ["only a nested filter", changed, (base) => {
      base.views[0].filters.and = [{ or: ['status == "wip"'] }];
    }],
    ["or instead of and", changed, (base) => {
      base.views[0].filters = { or: ['status == "wip"'] };
    }],
    ["no view filters", changed, (base) => { delete base.views[0].filters; }],
    ["missing global filter", "projects.base global filters changed", (base) => {
      base.filters.and.pop();
    }],
    ["base limit", "projects.base has a result limit", (base) => { base.limit = 10; }],
  ];
  for (const [label, reason, change] of cases) {
    const base = currentProjectsBase();
    change(base);
    assert.deepEqual(
      dashboardCollectionValidateProjectsBase(base),
      { ok: false, reason },
      label,
    );
  }
});

test("refs base contract: accept the current file, reject drift", () => {
  const refs = {
    filters: { and: ['file.path.startsWith("ref/")', 'file.ext == "md"'] },
    views: [
      {
        name: "🔖 Reading Queue",
        filters: { or: ['status == "next"', 'status == "wip"', 'status == "ready"'] },
      },
      { name: "📚 All Refs", filters: { and: ['status.containsAny("next", "wip", "ready")'] } },
    ],
  };
  assert.equal(dashboardCollectionValidateRefsBase(refs).ok, true);
  assert.equal(
    dashboardCollectionValidateRefsBase({
      filters: { and: ['file.path.startsWith("ref/")', 'file.ext == "md"'] },
      views: [{ name: "🔖 Reading Queue", filters: { or: ['status == "next"', 'status == "wip"'] } }],
    }).ok,
    false,
  );
  assert.equal(dashboardCollectionValidateRefsBase(null).ok, false);
});

test("entries: true zero vs unavailable with reason, failure isolation", () => {
  const zero = dashboardCollectionEntryFor("projects", 0, true, null);
  assert.equal(zero.count, 0);
  assert.equal(zero.available, true);
  assert.equal(zero.valueText, "0");
  assert.equal(zero.tooltip, "0 projects in Active (wip). Open Projects.");
  const missing = dashboardCollectionEntryFor("projects", null, false, "projects.base is unreadable");
  assert.equal(missing.available, false);
  assert.equal(missing.valueText, "–");
  assert.match(missing.tooltip, /unreadable/);
  const chip = dashboardCollectionChipModel("references", null);
  assert.equal(chip.valueText, "–");
  assert.equal(chip.placeholder, true);
  assert.equal(chip.destination, "dash_references");
});

function stubApp(filesByPath, { baseOk = true, isUserIgnored } = {}) {
  const files = Object.keys(filesByPath).map((path) => ({ path }));
  const caches = {};
  for (const [path, frontmatter] of Object.entries(filesByPath)) {
    caches[path] = frontmatter === null ? null : { frontmatter };
  }
  return {
    vault: {
      getMarkdownFiles: () => files.slice(),
      getAbstractFileByPath: () => null,
    },
    metadataCache: {
      getFileCache: (file) => {
        const path = file && file.path;
        if (!(path in caches)) {
          return null;
        }
        return caches[path];
      },
      getFirstLinkpathDest: (target) => {
        if (String(target).toLowerCase() === "project" || String(target).toLowerCase() === "project.md") {
          return { path: "project.md" };
        }
        return { path: `${target}.md` };
      },
      ...(isUserIgnored ? { isUserIgnored } : {}),
    },
    workspace: {},
    baseOk,
  };
}

function pluginWith(app) {
  const plugin = new LedgerToolsPlugin(app);
  plugin.dashboardCollectionWidgets = new Set();
  plugin.dashboardCollectionsRefreshTimer = null;
  plugin.dashboardCollectionsBaseToken = 0;
  plugin.dashboardCollectionsBase = {
    projects: { ok: true, reason: null },
    references: { ok: true, reason: null },
  };
  return plugin;
}

test("snapshot counts both collections once, true zero stays clickable", () => {
  const app = stubApp({
    "a.md": { type: "[[project]]", status: "wip" },
    "b.md": { type: "[[project]]", status: "done" },
    "ref/r1.md": { status: "next" },
    "ref/r2.md": { status: "read" },
    "plain.md": {},
  });
  const plugin = pluginWith(app);
  const snapshot = plugin.dashboardCollectionsSnapshot();
  assert.equal(snapshot.projects.count, 1);
  assert.equal(snapshot.projects.available, true);
  assert.equal(snapshot.projects.destination, "dash_projects");
  assert.equal(snapshot.references.count, 1);
  assert.equal(snapshot.references.available, true);
  assert.equal(snapshot.references.destination, "dash_references");
  const empty = pluginWith(stubApp({ "plain.md": {} })).dashboardCollectionsSnapshot();
  assert.equal(empty.projects.count, 0);
  assert.equal(empty.projects.available, true);
});

test("snapshot never presents partial counts as final", () => {
  const app = stubApp({
    "a.md": { type: "[[project]]", status: "wip" },
    "missing.md": null,
  });
  const plugin = pluginWith(app);
  const snapshot = plugin.dashboardCollectionsSnapshot();
  assert.equal(snapshot.projects.available, false);
  assert.equal(snapshot.projects.count, null);
  assert.match(snapshot.projects.reason, /metadata pending/);
  assert.equal(snapshot.references.available, false);
});

const WIP_PROJECT = { type: "[[project]]", status: "wip" };

test("snapshot leaves out notes that Excluded files hides, in both counts", () => {
  const asked = [];
  const ignored = new Set([
    "_conflicts/work.md",
    "done/old.md",
    "ref/hidden.md",
    "_conflicts/uncached.md",
  ]);
  const app = stubApp(
    {
      "work.md": WIP_PROJECT,
      "_conflicts/work.md": WIP_PROJECT,
      "done/old.md": WIP_PROJECT,
      "ref/shown.md": { status: "next" },
      "ref/hidden.md": { status: "next" },
      "_conflicts/uncached.md": null,
      "plain.md": {},
      "done/plain.md": {},
    },
    {
      isUserIgnored: (path) => {
        asked.push(path);
        return ignored.has(path);
      },
    },
  );
  const snapshot = pluginWith(app).dashboardCollectionsSnapshot();
  assert.equal(snapshot.projects.available, true);
  assert.equal(snapshot.projects.count, 1);
  assert.equal(snapshot.references.available, true);
  assert.equal(snapshot.references.count, 1);
  // Only notes that would count, or have no metadata yet, are checked.
  assert.deepEqual(asked.sort(), [
    "_conflicts/uncached.md",
    "_conflicts/work.md",
    "done/old.md",
    "ref/hidden.md",
    "ref/shown.md",
    "work.md",
  ]);
});

test("a visible note without metadata still pends when exclusions are known", () => {
  const app = stubApp(
    { "work.md": WIP_PROJECT, "uncached.md": null, "done/uncached.md": null },
    { isUserIgnored: (path) => path.startsWith("done/") },
  );
  const snapshot = pluginWith(app).dashboardCollectionsSnapshot();
  assert.equal(snapshot.projects.available, false);
  assert.match(snapshot.projects.reason, /metadata pending/);
  assert.match(snapshot.references.reason, /metadata pending/);
});

test("without a working isUserIgnored, only conflict copies are left out", () => {
  const notes = {
    "work.md": WIP_PROJECT,
    "_conflicts/work.md": WIP_PROJECT,
    "_conflicts/uncached.md": null,
    "done/old.md": WIP_PROJECT,
    "ref/shown.md": { status: "next" },
    "_conflicts/ref/shown.md": { status: "next" },
  };
  const broken = () => {
    throw new Error("private API changed");
  };
  for (const [label, options] of [
    ["missing", {}],
    ["throwing", { isUserIgnored: broken }],
  ]) {
    const snapshot = pluginWith(stubApp(notes, options)).dashboardCollectionsSnapshot();
    assert.equal(snapshot.projects.available, true, label);
    assert.equal(snapshot.projects.count, 2, label);
    assert.equal(snapshot.references.count, 1, label);
  }
});

test("changed definitions fail closed per collection, never stale", () => {
  const app = stubApp({ "a.md": { type: "[[project]]", status: "wip" } });
  const plugin = pluginWith(app);
  plugin.dashboardCollectionsBase = {
    projects: { ok: false, reason: 'projects.base "🚀 Active" view filters changed' },
    references: { ok: true, reason: null },
  };
  const snapshot = plugin.dashboardCollectionsSnapshot();
  assert.equal(snapshot.projects.available, false);
  assert.match(snapshot.projects.reason, /view filters changed/);
  assert.equal(snapshot.references.available, true);
});

function stubHost() {
  const children = [];
  const host = {
    children,
    createEl: (tag, opts = {}) => {
      const el = {
        tag,
        cls: opts.cls || "",
        attrs: {},
        children: [],
        parentNode: null,
        isConnected: true,
        setAttribute: (k, v) => {
          el.attrs[k] = String(v);
        },
        hasAttribute: () => false,
        addEventListener: (name, fn) => {
          el.listeners = el.listeners || {};
          el.listeners[name] = fn;
        },
        createEl: (childTag, childOpts = {}) => {
          const child = {
            tag: childTag,
            cls: childOpts.cls || "",
            text: childOpts.text || "",
            attrs: {},
            setAttribute: () => {},
          };
          el.children.push(child);
          return child;
        },
        querySelector: () => null,
      };
      el.parentNode = host;
      children.push(el);
      return el;
    },
  };
  return host;
}

test("renderChip links, labels, and cleans up per component", () => {
  const app = stubApp({ "a.md": { type: "[[project]]", status: "wip" } });
  const plugin = pluginWith(app);
  const host = stubHost();
  const cleanups = [];
  const component = { register: (fn) => cleanups.push(fn) };
  const first = plugin.dashboardCollectionsRenderChip(host, {
    kind: "projects",
    sourcePath: "dash.md",
    component,
  });
  assert.ok(first);
  assert.equal(plugin.dashboardCollectionWidgets.size, 1);
  const second = plugin.dashboardCollectionsRenderChip(host, {
    kind: "projects",
    sourcePath: "dash.md",
    component,
  });
  assert.ok(second);
  assert.equal(plugin.dashboardCollectionWidgets.size, 1);
  const other = plugin.dashboardCollectionsRenderChip(host, {
    kind: "references",
    sourcePath: "dash.md",
    component,
  });
  assert.ok(other);
  assert.equal(plugin.dashboardCollectionWidgets.size, 2);
  for (const fn of cleanups) {
    fn();
  }
  assert.equal(plugin.dashboardCollectionWidgets.size, 0);
  assert.equal(plugin.dashboardCollectionsRenderChip(host, { kind: "bogus" }), null);
});
