// Shared reference home picker (reparent-surfaces phase of
// plan:202612/ref_reparent_obsidian_gestures.md): ref-note detection,
// current-parent extraction, debounced generation-guarded previews,
// single-mutation commit rules, close cancellation, dirty-buffer and
// source-context guards, refresh after apply, and the modal's Lives-under
// presentation with Esc/q/Ctrl-[ handling.
const assert = require("node:assert/strict");
const test = require("node:test");
const Module = require("node:module");

const fs = require("node:fs");
const path = require("node:path");
const { ElementStub, ModalStub } = require("./modal-harness.cjs");

const notices = [];
class RecordingNotice {
  constructor(message) {
    notices.push(String(message));
  }
}

const originalLoad = Module._load;
Module._load = function loadWithStubs(request, parent, isMain) {
  if (request === "obsidian") return {
    MarkdownRenderChild: class { constructor(el) { this.containerEl = el; } },
    Modal: ModalStub,
    Notice: RecordingNotice,
    Plugin: class {},
    Platform: { isDesktopApp: true },
    normalizePath: (value) => value,
  };
  if (request === "@codemirror/state") return { Prec: { highest: (value) => value } };
  if (request === "@codemirror/view") return {};
  return originalLoad.call(this, request, parent, isMain);
};
const LedgerToolsPlugin = require("../plugins/bob-ledger-tools/main.js");
const { helpers: H } = LedgerToolsPlugin;
Module._load = originalLoad;

async function flush(rounds = 24) {
  for (let i = 0; i < rounds; i += 1) {
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

function collectText(node) {
  if (!node) return "";
  const own = node.textContent || "";
  const kids = Array.isArray(node.children) ? node.children.map(collectText).join("") : "";
  return `${own}${kids}`;
}

function findByClass(node, name) {
  if (!node) return null;
  if (Array.isArray(node.classes) && node.classes.includes(name)) return node;
  for (const kid of node.children || []) {
    const found = findByClass(kid, name);
    if (found) return found;
  }
  return null;
}



function frontmatterOf(overrides = {}) {
  return { type: "[[ref]]", parent: "[[reading]]", ...overrides };
}

function candidate(route, overrides = {}) {
  return {
    route,
    path: `${route}.md`,
    basename: route,
    label: `${route}.md`,
    kind: "area",
    status: null,
    parent: null,
    aliases: [],
    eligible: true,
    index: 0,
    ...overrides,
  };
}

function readySnapshot(targets) {
  return {
    status: "ready", targets, all: targets.slice(), error: null,
    fetchedAt: Date.now(), stale: false, loading: false, key: "path:/fixture/bin/bob",
  };
}

function makeApp({ frontmatter = frontmatterOf(), notes = ["ref/papers/attention.md"], views = [] } = {}) {
  return {
    vault: {
      adapter: { basePath: "/fixture-vault" },
      getMarkdownFiles: () => [],
      getAbstractFileByPath: (path) => (notes.includes(path) ? { path } : null),
      on: () => ({}),
    },
    metadataCache: {
      on: () => ({}),
      getFileCache: () => ({ frontmatter }),
    },
    workspace: {
      on: () => ({}),
      iterateAllLeaves: (visit) => {
        for (const view of views) visit({ view });
      },
    },
  };
}

function previewedResult(route = "sase_blog") {
  return {
    ok: true, status: "previewed", code: "", message: "", dryRun: true,
    notePath: "ref/papers/attention.md", route, refresh: false, nothingWritten: true,
    reference: { path: "ref/papers/attention.md", to: { route }, from: { route: "reading" } },
    report: { ok: true }, appliedPaths: [], deferredPaths: [],
  };
}

function appliedResult(route = "sase_blog") {
  const base = previewedResult(route);
  return {
    ...base, status: "applied", dryRun: false, applied: true, committed: true,
    refresh: true, nothingWritten: false,
    reference: { ...base.reference, outcome: "moved", ownership: "live_task" },
  };
}

function refusedResult(route = "sase_blog") {
  return {
    ok: false, status: "refused", code: "blocked", message: "sase_blog is not a residence.",
    hint: "Pick an area or project.", dryRun: false, notePath: "ref/papers/attention.md",
    route, refresh: false, nothingWritten: true, reference: null, report: null,
  };
}

function makePlugin({ app, previewImpl, applyImpl, snapshotTargets } = {}) {
  const resolved = app || makeApp();
  const plugin = new LedgerToolsPlugin(resolved, {});
  // The obsidian stub's Plugin never stores its constructor app.
  plugin.app = resolved;
  plugin.registerEvent = () => {};
  plugin.registerInterval = () => {};
  plugin.__bobPath = "/fixture/bin/bob";
  plugin.apiStatsBobPath = () => ({ path: plugin.__bobPath, source: "candidate" });
  plugin.statsVaultBasePath = () => "/fixture-vault";
  plugin.propertyEditorRefreshDrawers = () => {};
  plugin.setupPropertyUpdate();
  const realSpawn = plugin.propertySpawnJson;
  plugin.propertySpawnJson = () => new Promise(() => {});
  plugin.setupPropertyCapabilityRouting();
  plugin.propertySpawnJson = realSpawn;
  plugin.propertyCapabilityFlight = null;
  plugin.propertyCapabilityContractFlight = null;
  plugin.propertyCapabilityByBobPath.clear();
  const targets = snapshotTargets || [
    candidate("reading", { kind: "area", index: 0 }),
    candidate("sase_blog", { kind: "project", status: "wip", parent: "reading", index: 1 }),
    candidate("inbox", { kind: "inbox", index: 2 }),
  ];
  const calls = { previews: [], applies: [], loads: 0, refreshes: 0 };
  plugin.refReparentLoadCandidates = async () => {
    calls.loads += 1;
    return readySnapshot(targets);
  };
  plugin.apiRefReparent = async (notePath, route, options = {}) => {
    if (options && options.dryRun === true) {
      calls.previews.push({ notePath, route });
      if (previewImpl) return previewImpl(notePath, route);
      return previewedResult(route);
    }
    calls.applies.push({ notePath, route });
    if (applyImpl) return applyImpl(notePath, route);
    return appliedResult(route);
  };
  plugin.propertyEditorRefreshDrawers = () => { calls.refreshes += 1; };
  plugin.scheduleRefNoteCardRefresh = () => { calls.refreshes += 1; };
  const { entry } = plugin.propertyCapabilityEntry();
  entry.refReparent = "confirmed";
  plugin.__pickerCalls = calls;
  return plugin;
}

async function openPicker(plugin, notePath = "ref/papers/attention.md", options = {}) {
  const modal = plugin.refReparentOpenPicker(notePath, {
    previewDelayMs: 0,
    schedule: (fn) => fn(),
    ...options,
  });
  assert.ok(modal && modal !== false, "the picker opens");
  await flush();
  return modal;
}

// --- Ref-note detection ---

test("only exact type [[ref]] notes under ref/ qualify", () => {
  assert.equal(H.refReparentIsRefLibraryNote("ref/x.md", { type: "[[ref]]" }), true);
  assert.equal(H.refReparentIsRefLibraryNote("ref/nested/x.md", { type: "ref" }), true);
  assert.equal(H.refReparentIsRefLibraryNote("ref/x.md", { type: ["[[ref]]"] }), true);
  assert.equal(H.refReparentIsRefLibraryNote('ref/x.md', { type: '"[[ref]]"' }), true);
  assert.equal(H.refReparentIsRefLibraryNote("ref/x.md", { type: "[[area]]" }), false);
  assert.equal(H.refReparentIsRefLibraryNote("ref/x.md", { type: ["[[ref]]", "[[area]]"] }), false, "mixed types never qualify");
  assert.equal(H.refReparentIsRefLibraryNote("ref/x.md", {}), false);
  assert.equal(H.refReparentIsRefLibraryNote("projects/x.md", { type: "[[ref]]" }), false);
  assert.equal(H.refReparentIsRefLibraryNote("ref/x.md", null), false);
  assert.equal(H.refReparentIsRefLibraryNote("ref/.hidden/x.md", { type: "[[ref]]" }), false);
  assert.equal(H.refReparentIsRefLibraryNote("ref/x.assets/y.md", { type: "[[ref]]" }), false);
  assert.equal(H.refReparentIsRefLibraryNote("ref/ref_history/x.md", { type: "[[ref]]" }), false);
  assert.equal(H.refReparentIsRefLibraryNote("ref/_generated/x.md", { type: "[[ref]]" }), false);
  assert.equal(H.refReparentIsRefLibraryNote("ref/x (conflict).md", { type: "[[ref]]" }), false);
  assert.equal(H.refReparentIsRefLibraryNote("ref/x conflicted copy.md", { type: "[[ref]]" }), false);
  assert.equal(H.refReparentIsRefLibraryNote("Ref/x.md", { type: "[[ref]]" }), false, "the library prefix is case-sensitive");
  assert.equal(H.refReparentIsRefLibraryNote("ref/x.pdf", { type: "[[ref]]" }), false);
  assert.equal(H.REF_REPARENT_PICKER_API_VERSION, 1);
});

// --- Current parent and opener gating ---

test("the current parent is a scalar frontmatter parent only", () => {
  assert.equal(H.refReparentPickerCurrentParentRoute({ parent: "[[reading]]" }), "reading");
  assert.equal(H.refReparentPickerCurrentParentRoute({ parent: "sase_blog" }), "sase_blog");
  assert.equal(H.refReparentPickerCurrentParentRoute({ parent: ["[[a]]", "[[b]]"] }), "", "lists stay unpinned");
  assert.equal(H.refReparentPickerCurrentParentRoute({}), "");
  assert.equal(H.refReparentPickerCurrentParentRoute(null), "");
});

test("the opener refuses bad paths, non-ref notes, and missing capability", () => {
  const plugin = makePlugin({});
  assert.equal(plugin.refReparentOpenPicker("", {}), false);
  assert.equal(plugin.refReparentOpenPicker("../escape.md", {}), false);
  const plain = makePlugin({ app: makeApp({ frontmatter: { type: "[[area]]" } }) });
  assert.equal(plain.refReparentOpenPicker("projects/x.md", {}), false, "non-ref notes never open");
  const unconfirmed = makePlugin({});
  const { entry } = unconfirmed.propertyCapabilityEntry();
  entry.refReparent = "unconfirmed";
  entry.refReparentAttempts = 0;
  assert.equal(unconfirmed.refReparentOpenPicker("ref/papers/attention.md", {}), false);
});

test("a confirmed capability opens one picker and focuses it on repeat", async () => {
  const plugin = makePlugin({});
  const modal = await openPicker(plugin);
  assert.equal(plugin.refReparentPickerActiveModal(), modal);
  const again = plugin.refReparentOpenPicker("ref/papers/attention.md", {});
  assert.equal(again, true, "a second open focuses instead of stacking");
  modal.close();
  assert.equal(plugin.refReparentPickerActiveModal(), null);
});

test("divergent open copies block preview and apply for the picker session", async () => {
  const views = [
    {
      getViewType: () => "markdown",
      file: { path: "ref/papers/attention.md" },
      editor: { getValue: () => "first unsaved copy" },
      save: async () => assert.fail("conflicting copies must not be saved"),
    },
    {
      getViewType: () => "markdown",
      file: { path: "ref/papers/attention.md" },
      editor: { getValue: () => "second unsaved copy" },
      save: async () => assert.fail("conflicting copies must not be saved"),
    },
  ];
  const plugin = makePlugin({ app: makeApp({ views }) });
  const modal = await openPicker(plugin);
  assert.equal(modal.session.openViewConflict.code, "conflict");
  assert.match(modal.session.previewState.message, /Two open panes/);
  assert.equal(plugin.__pickerCalls.previews.length, 0, "a conflicted pane never reaches Bob preview");
  assert.equal(await modal.commitSelection(), false);
  assert.equal(plugin.__pickerCalls.applies.length, 0, "a conflicted pane never reaches Bob apply");
  modal.close();
});

// --- Rows, selection, and Lives-under presentation ---

test("rows pin the disabled current home first, then direct children", async () => {
  const plugin = makePlugin({});
  const modal = await openPicker(plugin);
  const rows = modal.session.ranked.rows;
  assert.equal(rows.length, 3);
  assert.equal(rows[0].route, "reading");
  assert.equal(rows[0].disabled, true);
  assert.equal(rows[0].current, true);
  assert.equal(rows[1].route, "sase_blog");
  assert.equal(rows[1].child, true, "direct project children rank next");
  assert.equal(modal.session.selectedRoute, "sase_blog", "selection starts on the first enabled row");
  const items = modal.resultsEl.children.filter((child) => child.classes.includes("bob-ref-reparent-row"));
  assert.equal(items.length, 3);
  assert.ok(items[0].classes.includes("is-current"), "the current row carries the Lives-under badge class");
  assert.equal(items[0].getAttribute("aria-disabled"), "true");
  const currentChip = findByClass(items[0], "bob-ref-reparent-chip");
  assert.ok(currentChip && currentChip.classes.includes("is-current"));
  assert.equal(collectText(currentChip), "current");
  const kinds = items.map((item) => collectText(findByClass(item, "bob-parent-row-kind")));
  assert.deepEqual(kinds, ["area", "project", "inbox"]);
  const names = items.map((item) => collectText(findByClass(item, "bob-parent-row-name")));
  assert.deepEqual(names, ["reading", "sase_blog", "inbox"]);
  const subChip = findByClass(items[1], "bob-ref-reparent-chip");
  assert.ok(subChip && subChip.classes.includes("is-sub"));
  assert.equal(collectText(subChip), "sub-project");
  assert.ok(items[1].classes.includes("is-selected"));
  modal.close();
});

test("row hue pips, parent meta, and modal shell classes follow the restyle", async () => {
  const plugin = makePlugin({});
  plugin.pomodoroHomeResolve = (notePath) => (notePath === "sase_blog.md" ? { hue: "blue" } : { hue: "" });
  const modal = await openPicker(plugin);
  assert.ok(modal.modalEl.classes.includes("bob-ref-reparent-modal"));
  assert.ok(modal.contentEl.classes.includes("bob-ref-reparent"));
  const items = modal.resultsEl.children.filter((child) => child.classes.includes("bob-ref-reparent-row"));
  const currentPip = findByClass(items[0], "bob-parent-row-hue");
  const childPip = findByClass(items[1], "bob-parent-row-hue");
  assert.ok(currentPip.classes.includes("is-empty"));
  assert.equal(currentPip.getAttribute("data-hue"), undefined);
  assert.equal(childPip.getAttribute("data-hue"), "blue");
  assert.equal(collectText(findByClass(items[1], "bob-ref-reparent-row-meta")), "under reading");
  assert.equal(findByClass(items[0], "bob-ref-reparent-row-meta"), null);
  modal.close();
  assert.equal(modal.modalEl.classes.includes("bob-ref-reparent-modal"), false);
});

test("moveSelection scrolls the newly selected row into view", async () => {
  const seen = [];
  const original = ElementStub.prototype.scrollIntoView;
  ElementStub.prototype.scrollIntoView = function scrollIntoViewSpy(options) {
    seen.push({ classes: this.classes.slice(), options });
    return original.call(this, options);
  };
  try {
    const plugin = makePlugin({});
    const modal = await openPicker(plugin);
    seen.length = 0;
    modal.moveSelection(1);
    assert.equal(modal.session.selectedRoute, "inbox");
    const scrolled = seen.filter((entry) => entry.classes.includes("is-selected"));
    assert.ok(scrolled.length >= 1, "the selected row scrolls into view");
    assert.deepEqual(scrolled[scrolled.length - 1].options, { block: "nearest" });
    modal.close();
  } finally {
    ElementStub.prototype.scrollIntoView = original;
  }
});

test("the status line records preview kind after refused and ready dry runs", async () => {
  const refused = makePlugin({ previewImpl: (_notePath, route) => refusedResult(route) });
  const refusedModal = await openPicker(refused);
  assert.equal(refusedModal.statusEl.getAttribute("data-kind"), "refusal");
  refusedModal.close();
  const ready = makePlugin({});
  const readyModal = await openPicker(ready);
  assert.equal(readyModal.statusEl.getAttribute("data-kind"), "ready");
  readyModal.close();
});

test("the stylesheet contracts the restyled picker shell, rows, and hue pips", () => {
  const css = fs.readFileSync(path.join(__dirname, "../plugins/bob-ledger-tools/styles.css"), "utf8");
  assert.match(css, /\.modal\.bob-ref-reparent-modal\s*\{/);
  assert.match(css, /\.bob-ref-reparent-results\s*\{[^}]*overflow-y:\s*auto/s);
  assert.match(css, /\.bob-ref-reparent-row\.is-selected\s*\{/);
  assert.match(css, /\.bob-ref-reparent-row\.is-current\s*\{/);
  assert.match(css, /\.bob-parent-row-kind\s*[,\{]/);
  assert.match(css, /\.bob-property-editor-stage-suggestion\.is-parent-row\s*\{/);
  for (const hue of ["blue", "orange", "aqua", "yellow", "magenta", "green", "violet", "red"]) {
    assert.match(css, new RegExp(`\\.bob-parent-row-hue\\[data-hue="${hue}"\\]`));
  }
});

test("a current-only residence leaves no selectable row and Enter names it", async () => {
  const plugin = makePlugin({
    snapshotTargets: [candidate("reading", { kind: "area", index: 0 })],
  });
  const modal = await openPicker(plugin);
  assert.equal(modal.session.selectedRoute, "");
  notices.length = 0;
  assert.equal(await modal.commitSelection(), false);
  assert.equal(plugin.__pickerCalls.applies.length, 0, "unchanged selection never spawns");
  assert.match(notices[notices.length - 1], /already lives under reading/);
  modal.close();
});

// --- Debounced generation-guarded previews ---

test("stale previews are dropped after a selection change", async () => {
  let release = null;
  const queue = [];
  const plugin = makePlugin({
    previewImpl: () => new Promise((resolve) => {
      release = () => resolve(previewedResult("sase_blog"));
    }),
  });
  const modal = await openPicker(plugin, "ref/papers/attention.md", { schedule: (fn) => queue.push(fn) });
  for (const fn of queue.splice(0)) fn();
  await flush(4);
  assert.equal(modal.session.previewState.status, "pending");
  modal.moveSelection(1);
  assert.equal(modal.session.previewState.status, "idle", "moving resets the preview generation");
  assert.equal(modal.session.selectedRoute, "inbox");
  assert.equal(queue.length, 1, "the new selection schedules its own preview");
  release();
  await flush();
  assert.equal(modal.session.previewState.status, "idle", "the stale route never lands");
  assert.equal(H.refReparentPickerPreviewValid(modal.session), false);
  modal.close();
});

test("closing cancels pending preview work", async () => {
  let release = null;
  const plugin = makePlugin({
    previewImpl: () => new Promise((resolve) => {
      release = () => resolve(previewedResult("sase_blog"));
    }),
  });
  const modal = await openPicker(plugin);
  modal.close();
  release();
  await flush();
  assert.equal(modal.session.closed, true);
  assert.equal(modal.session.previewState.status, "pending", "the late response never lands");
  assert.equal(H.refReparentPickerPreviewValid(modal.session), false);
});

// --- Commit rules ---

test("Enter without a validated preview previews instead of committing", async () => {
  let release = null;
  const plugin = makePlugin({
    previewImpl: () => new Promise((resolve) => {
      release = () => resolve(previewedResult("sase_blog"));
    }),
  });
  const modal = await openPicker(plugin);
  assert.equal(await modal.commitSelection(), false);
  assert.equal(plugin.__pickerCalls.applies.length, 0);
  assert.equal(modal.session.announced, "Previewing that home — Enter again to move.");
  release();
  await flush();
  assert.equal(H.refReparentPickerPreviewValid(modal.session), true);
  assert.equal(await modal.commitSelection(), true);
  assert.equal(plugin.__pickerCalls.applies.length, 1);
  assert.equal(plugin.__pickerCalls.applies[0].route, "sase_blog");
  modal.close();
});

test("double Enter applies once", async () => {
  const plugin = makePlugin({});
  const modal = await openPicker(plugin);
  assert.equal(H.refReparentPickerPreviewValid(modal.session), true);
  const first = modal.commitSelection();
  const second = modal.commitSelection();
  assert.deepEqual([await first, await second].sort(), [false, true]);
  assert.equal(plugin.__pickerCalls.applies.length, 1, "at most one mutation per gesture");
});

test("a refused apply announces the reason and stays open", async () => {
  const plugin = makePlugin({ applyImpl: (notePath, route) => refusedResult(route) });
  const modal = await openPicker(plugin);
  notices.length = 0;
  assert.equal(await modal.commitSelection(), false);
  assert.equal(modal.pickerOpen, true, "the picker stays open for another home");
  assert.match(notices[notices.length - 1], /not a residence/);
  assert.equal(plugin.__pickerCalls.refreshes, 0, "nothing applied means no refresh");
  modal.close();
});

test("an applied move refreshes, announces now-lives-under, and closes", async () => {
  const plugin = makePlugin({});
  const modal = await openPicker(plugin);
  notices.length = 0;
  assert.equal(await modal.commitSelection(), true);
  assert.ok(plugin.__pickerCalls.refreshes > 0, "drawers and cards refresh after apply");
  assert.match(notices[notices.length - 1], /now lives under sase_blog/);
  assert.equal(modal.pickerOpen, false);
  assert.equal(await modal.commitSelection(), false, "committed gestures never re-apply");
});

// --- Dirty buffers and source context ---

test("an unsavable open buffer refuses the preview without spawning", async () => {
  const views = [{
    getViewType: () => "markdown",
    file: { path: "ref/papers/attention.md" },
    save: async () => { throw new Error("disk changed underneath"); },
  }];
  const plugin = makePlugin({ app: makeApp({ views }) });
  const modal = await openPicker(plugin);
  assert.equal(modal.session.previewState.status, "failed");
  assert.match(modal.session.previewState.message, /disk changed underneath/);
  assert.equal(plugin.__pickerCalls.previews.length, 0, "no CLI preview runs over a dirty buffer");
  assert.equal(await modal.commitSelection(), false);
  assert.equal(plugin.__pickerCalls.applies.length, 0);
  modal.close();
});

test("a parent change between preview and commit refuses the apply", async () => {
  const fm = frontmatterOf();
  const plugin = makePlugin({ app: makeApp({ frontmatter: fm }) });
  const modal = await openPicker(plugin);
  assert.equal(H.refReparentPickerPreviewValid(modal.session), true);
  fm.parent = "[[inbox]]";
  notices.length = 0;
  assert.equal(await modal.commitSelection(), false);
  assert.equal(plugin.__pickerCalls.applies.length, 0, "no write lands on a changed source");
  assert.match(notices[notices.length - 1], /changed while the panel was open/);
  modal.close();
});

test("a vanished note refuses the apply", async () => {
  const plugin = makePlugin({ app: makeApp({ notes: [] }) });
  assert.equal(plugin.refReparentOpenPicker("ref/papers/attention.md", { previewDelayMs: 0, schedule: (fn) => fn() }), false);
});

test("related preview paths join the pre-apply save", () => {
  const result = {
    ...previewedResult("sase_blog"),
    appliedPaths: ["reading.md"],
    deferredPaths: ["later.md"],
    reference: {
      path: "ref/papers/attention.md",
      task: { from: "reading.md", to: "sase_blog.md" },
      note: { path: "ref/papers/attention.md" },
    },
    report: { repaired_files: ["reading.md", "extra.md"] },
  };
  const paths = H.refReparentPickerRelatedPaths("ref/papers/attention.md", result);
  for (const expected of ["ref/papers/attention.md", "reading.md", "sase_blog.md", "later.md", "extra.md"]) {
    assert.ok(paths.includes(expected), expected);
  }
});

test("related paths normalize live routes and read per-reference repaired files", () => {
  const result = {
    ...previewedResult("sase_blog"),
    reference: {
      path: "ref/papers/attention.md",
      task: { from: "reading.md", to: "sase_blog" },
      note: { path: "ref/papers/attention.md" },
      repaired_files: ["ref/papers/attention.md", "reading.md"],
      related_family: ["ref/papers/sibling.md"],
    },
    report: {
      references: [
        {
          path: "ref/papers/attention.md",
          task: { from: "reading.md", to: "sase_blog" },
          note: { path: "ref/papers/attention.md" },
          repaired_files: ["extra.md"],
          related_family: ["ref/papers/other.md"],
        },
      ],
    },
  };
  const paths = H.refReparentPickerRelatedPaths("ref/papers/attention.md", result);
  for (const expected of ["ref/papers/attention.md", "reading.md", "sase_blog.md", "extra.md", "ref/papers/sibling.md", "ref/papers/other.md"]) {
    assert.ok(paths.includes(expected), expected);
  }
  assert.ok(!paths.includes("sase_blog"), "a bare route never leaks without its vault path");
});

test("reported apply refreshes the real task-query and plan/dashboard lanes", async () => {
  const calls = [];
  const plugin = {
    app: { workspace: { trigger: (event) => calls.push(["workspace.trigger", event]) } },
    propertyEditorRefreshDrawers: () => calls.push(["propertyEditorRefreshDrawers"]),
    scheduleRefNoteCardRefresh: () => calls.push(["scheduleRefNoteCardRefresh"]),
    schedulePlanBlockRerender: () => calls.push(["schedulePlanBlockRerender"]),
  };
  await H.refReparentPickerRefresh(plugin);
  assert.deepEqual(calls, [
    ["propertyEditorRefreshDrawers"],
    ["scheduleRefNoteCardRefresh"],
    ["workspace.trigger", "obsidian-tasks-plugin:reload-open-search-results"],
    ["schedulePlanBlockRerender"],
  ]);
});

test("reported apply refreshes saved open panes and preserves editor state without overwriting later edits", async () => {
  const disk = new Map([
    ["sase.md", "source before"],
    ["bob.md", "destination before"],
    ["ref/papers/attention.md", "reference before"],
    ["notes.md", "unchanged note"],
  ]);
  const views = [];
  const makeView = (path, original, cursorLine) => {
    let text = original;
    let cursor = { line: cursorLine, ch: 2 };
    let selectionFrom = cursor;
    let selectionTo = cursor;
    const scrollDOM = { scrollTop: cursorLine * 10, scrollLeft: 3 };
    const editor = {
      cm: { scrollDOM },
      getValue: () => text,
      getCursor: (which) => which === "from" ? selectionFrom : which === "to" ? selectionTo : cursor,
      setCursor: (next) => { cursor = next; },
      setSelection: (from, to) => { selectionFrom = from; selectionTo = to; cursor = to; },
    };
    const view = {
      file: { path },
      editor,
      setViewData: async (next) => { text = next; },
      state: () => ({ text, cursor, selectionFrom, selectionTo, scrollTop: scrollDOM.scrollTop, scrollLeft: scrollDOM.scrollLeft }),
    };
    views.push(view);
    return view;
  };
  const source = makeView("sase.md", "source before", 4);
  const destination = makeView("bob.md", "destination before", 7);
  const reference = makeView("ref/papers/attention.md", "reference before", 2);
  const edited = makeView("notes.md", "unchanged note", 1);
  const plugin = {
    app: {
      vault: {
        getAbstractFileByPath: (path) => disk.has(path) ? { path } : null,
        read: async (file) => disk.get(file.path),
      },
      workspace: { iterateAllLeaves: (visit) => views.forEach((view) => visit({ view })) },
    },
  };
  const paths = ["sase.md", "bob.md", "ref/papers/attention.md", "notes.md"];
  const snapshots = H.refReparentPickerSnapshotOpenViews(plugin, paths);
  assert.equal(snapshots.length, 4, "only affected markdown panes are captured");
  disk.set("sase.md", "source after move");
  disk.set("bob.md", "destination after move");
  disk.set("ref/papers/attention.md", "reference after move");
  disk.set("notes.md", "disk note update");
  // A user edit after the save must survive while other affected views refresh.
  edited.editor.getValue = () => "new unrelated edit";
  const result = await H.refReparentPickerRefreshOpenViews(plugin, paths, snapshots);
  assert.equal(result.updated, 3);
  assert.deepEqual(result.conflicts, ["notes.md"]);
  assert.equal(source.editor.getValue(), "source after move");
  assert.equal(destination.editor.getValue(), "destination after move");
  assert.equal(reference.editor.getValue(), "reference after move");
  assert.deepEqual(source.state().cursor, { line: 4, ch: 2 });
  assert.equal(source.state().scrollTop, 40);
  assert.equal(source.state().scrollLeft, 3);
  assert.equal(edited.editor.getValue(), "new unrelated edit");
});

test("conflicting open copies refuse before any save", async () => {
  const plugin = makePlugin({});
  const first = {
    getViewType: () => "markdown",
    file: { path: "reading.md" },
    editor: { getValue: () => "one" },
    save: async () => { throw new Error("must not save on conflict"); },
  };
  const second = {
    getViewType: () => "markdown",
    file: { path: "reading.md" },
    editor: { getValue: () => "two" },
    save: async () => { throw new Error("must not save on conflict"); },
  };
  const app = makeApp({ views: [first, second] });
  Object.assign(plugin.app, app);
  const saved = await H.refReparentPickerSaveViews(plugin, ["reading.md"]);
  assert.equal(saved.ok, false);
  assert.equal(saved.code, "conflict");
  assert.match(saved.message, /Two open panes/);
});

test("closing during an already-started apply still refreshes without reopening", async () => {
  let release = null;
  const plugin = makePlugin({
    applyImpl: () => new Promise((resolve) => {
      release = () => resolve(appliedResult("sase_blog"));
    }),
  });
  const modal = await openPicker(plugin);
  assert.equal(H.refReparentPickerPreviewValid(modal.session), true);
  const applying = modal.commitSelection();
  await flush(2);
  modal.close();
  assert.equal(modal.session.closed, true);
  release();
  const outcome = await applying;
  assert.equal(outcome, true, "the deferred apply reports its real outcome");
  assert.ok(plugin.__pickerCalls.refreshes > 0, "one apply records one refresh even after close");
  assert.equal(modal.pickerOpen, false, "no stale modal reopens");
});

// --- Modal keys and focus ---

test("q types in the search field but closes the picker elsewhere", async () => {
  const { pressKey } = require("./modal-harness.cjs");
  const plugin = makePlugin({});
  const modal = await openPicker(plugin);
  modal.inputEl.focus();
  pressKey(modal, "q");
  assert.equal(modal.pickerOpen, true, "q stays typeable in the search field");
  modal.inputEl.blur();
  pressKey(modal, "q");
  assert.equal(modal.pickerOpen, false, "q delegates to Esc outside the field");
});

test("Ctrl+[ closes and Escape closes while pending work cancels", async () => {
  const { pressKey } = require("./modal-harness.cjs");
  let plugin = makePlugin({});
  let modal = await openPicker(plugin);
  modal.inputEl.blur();
  pressKey(modal, "[", { ctrlKey: true });
  assert.equal(modal.pickerOpen, false);

  let release = null;
  plugin = makePlugin({
    previewImpl: () => new Promise((resolve) => {
      release = () => resolve(previewedResult("inbox"));
    }),
  });
  modal = await openPicker(plugin);
  pressKey(modal, "Escape");
  assert.equal(modal.pickerOpen, false);
  assert.equal(modal.session.closed, true);
  release();
  await flush();
  assert.equal(H.refReparentPickerPreviewValid(modal.session), false);
});

test("cancelling restores the invoking focus", async () => {
  const { pressKey } = require("./modal-harness.cjs");
  const plugin = makePlugin({});
  let focused = 0;
  const returnFocus = { focus: () => { focused += 1; } };
  const modal = await openPicker(plugin, "ref/papers/attention.md", { returnFocus });
  modal.inputEl.blur();
  pressKey(modal, "q");
  assert.equal(focused, 1, "the invoking focus returns on cancellation");
});

test("the capability-absent notice names the reading-task mover", () => {
  assert.match(H.refReparentPickerFallbackNotice(), /reverted/);
  assert.match(H.refReparentPickerFallbackNotice(), /Ctrl\+Shift\+M/);
});
