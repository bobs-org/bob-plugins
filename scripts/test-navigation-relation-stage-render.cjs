// Links stage render path (`plan 202610/links_stage_blocked_ranking.md`,
// decision `blocked_ties = peer`). `getFilteredItems()` must render through
// the relation planner, never the Depends-on planner's BLOCKED section.
const assert = require("node:assert/strict");
const Module = require("node:module");
const test = require("node:test");

const notices = [];
const originalLoad = Module._load;
Module._load = function loadWithObsidianStubs(request, parent, isMain) {
  if (request === "obsidian") {
    class EmptyClass {}
    class TestModal {
      constructor(app) {
        this.app = app;
        this.contentEl = { empty: () => {} };
        this.modalEl = { removeClass: () => {} };
      }
    }
    return {
      MarkdownView: EmptyClass,
      Modal: TestModal,
      Notice: class {
        constructor(message) {
          notices.push(String(message));
        }
      },
      Plugin: EmptyClass,
      parseYaml: () => ({}),
    };
  }
  if (request === "@codemirror/view") {
    return { EditorView: class EditorView {} };
  }
  return originalLoad.call(this, request, parent, isMain);
};
const NavigationHotkeysPlugin = require("../plugins/bob-navigation-hotkeys/main.js");
const { helpers } = NavigationHotkeysPlugin;
Module._load = originalLoad;

function snapshotMap(notes) {
  return helpers.createDependencySnapshotMap(
    Object.entries(notes).map(([path, content]) => ({ path, content })),
  );
}

function buildRelationVaultStage(notes, ownerPath, parentLines, direction = "to") {
  const snapshots = snapshotMap(notes);
  const index = helpers.indexDependencyStageNotesFromSnapshots(snapshots);
  const ownerContent = String(notes[ownerPath] || "");
  const currentRows = [];
  const linkedKeys = new Set();
  for (const parentLine of parentLines) {
    const resolved = helpers.resolveRelationStageCurrent(
      ownerContent,
      parentLine,
      ownerPath,
      index,
      snapshots.get(ownerPath) || null,
    );
    assert.equal(resolved.ok, true);
    for (const row of resolved.rows) {
      const key =
        row.path && row.blockId
          ? helpers.relationStageRowKey(row.path, row.blockId)
          : `missing:${row.path}#^${row.blockId}`;
      if (row.path && row.blockId) linkedKeys.add(key);
      currentRows.push(row);
    }
  }
  const candidates = helpers.collectVaultRelationCandidatesFromSnapshots(
    snapshots,
    { dependentPath: ownerPath, dependentLines: new Set(parentLines) },
  );
  const raw = {
    direction,
    candidates,
    current: currentRows,
    linkedKeys,
    files: new Map(Object.entries(notes)),
    index,
    cacheReady: true,
    prerequisiteIds: new Set(),
    todayMap: new Map(),
    dependent: { path: ownerPath, line: parentLines[0] },
    sources: [
      {
        path: ownerPath,
        line: parentLines[0],
        blockId: null,
        displayText: "owner",
        text: "owner",
      },
    ],
    parentLines,
    poolSize: candidates.length,
    refreshOf: null,
  };
  const decorated = helpers.decorateRelationVaultStage(raw);
  if (direction === "from") {
    return { ...decorated, direction: "from", current: [], linkedKeys: new Set(), previousDailyPath: "" };
  }
  return decorated;
}

function makeRenderPicker(vaultStage, query, flags = {}) {
  const picker = Object.create(helpers.BulletPropertyPickerModal.prototype);
  picker.stage = "value";
  picker.selectedPropertyItem = {
    property: { name: flags.propertyName || "linksTo", values: "local_task_id" },
  };
  picker.blocksStage = flags.blocksStage === true;
  picker.relationStage = flags.relationStage === true;
  picker.relationStageScope = flags.scope === "closed" ? "closed" : "open";
  picker.vaultStage = vaultStage;
  picker.inputEl = { value: query };
  picker.markedLines = new Set();
  picker.taskItemsByLine = new Map();
  return picker;
}

function resultsRows(items) {
  return items.filter((item) => item && item.stageSection === "results");
}

test("score wins over status; no blocked section", () => {
  const notes = {
    "Current.md": "- [ ] #task Owner task ^owner",
    "Other.md": "- [?] #task widget maker ^blk\n- [ ] #task small thing mentions widget here ^rdy",
  };
  const stage = buildRelationVaultStage(notes, "Current.md", [0], "to");
  const picker = makeRenderPicker(stage, "widget", { relationStage: true });
  const rendered = picker.getFilteredItems();
  assert.ok(rendered.length > 0);
  assert.ok(rendered.every((row) => row.stageSection !== "blocked"));
  const first = resultsRows(rendered)[0];
  assert.ok(first, "expected a RESULTS row");
  assert.equal(first.blockId, "blk");
  assert.equal(first.status, "?");
});

test("blocked rows are not hidden behind the cap", () => {
  const lines = ["- [?] #task widget champion ^blk"];
  for (let i = 0; i < 70; i += 1) {
    lines.push(`- [ ] #task filler task number ${i} widget tail ^r${i}`);
  }
  const notes = {
    "Current.md": "- [ ] #task Owner task ^owner",
    "Other.md": lines.join("\n"),
  };
  const stage = buildRelationVaultStage(notes, "Current.md", [0], "to");
  const picker = makeRenderPicker(stage, "widget champion", { relationStage: true });
  const rendered = picker.getFilteredItems();
  const found = rendered.filter((row) => row && row.blockId === "blk");
  assert.equal(found.length, 1);
  assert.equal(found[0].stageSection, "results");
});

test("Open and Closed scopes match the relation planner in both directions", () => {
  const notes = {
    "Current.md": "- [ ] #task Owner task ^owner",
    "Other.md": "- [?] #task widget maker ^blk\n- [ ] #task widget helper ^rdy\n- [x] #task widget done ^done",
  };
  for (const direction of ["to", "from"]) {
    const stage = buildRelationVaultStage(notes, "Current.md", [0], direction);
    for (const scope of ["open", "closed"]) {
      for (const query of ["", "widget"]) {
        const picker = makeRenderPicker(stage, query, { relationStage: true, scope });
        const rendered = picker.getFilteredItems();
        const planned = helpers.planRelationStageItemsFromVault(stage, query, null, scope);
        assert.deepEqual(rendered, planned, `direction=${direction} scope=${scope} query=${JSON.stringify(query)}`);
        const results = resultsRows(rendered).filter((row) => row.kind === "local-task");
        assert.ok(results.every((row) => (row.closed === true || row.archived === true) === (scope === "closed")));
        if (direction === "from") assert.ok(results.every((row) => row.archived !== true));
      }
    }
  }
});

test("Closed scope contains only closed matches and uses newest-first close ordering", () => {
  const notes = {
    "Current.md": "- [ ] #task Owner task ^owner",
    "Other.md": [
      "- [x] #task Widget launch [completion:: 2026-12-20] [closed_at:: 2026-12-20T09:00] ^early",
      "- [x] #task Widget late [completion:: 2026-12-20] [closed_at:: 2026-12-20T13:00] ^late",
      "- [-] #task Widget cancelled [cancelled:: 2026-12-20] [closed_at:: 2026-12-20T11:00] ^cancel",
      "- [ ] #task Polish the widget ^polish",
    ].join("\n"),
  };
  const stage = buildRelationVaultStage(notes, "Current.md", [0], "to");
  const picker = makeRenderPicker(stage, "widget", { relationStage: true, scope: "closed" });
  const rendered = picker.getFilteredItems();
  assert.deepEqual(rendered, helpers.planRelationStageItemsFromVault(stage, "widget", null, "closed"));
  assert.deepEqual(resultsRows(rendered).map((row) => row.blockId), ["late", "cancel", "early"]);
  const openPicker = makeRenderPicker(stage, "widget", { relationStage: true, scope: "open" });
  assert.deepEqual(resultsRows(openPicker.getFilteredItems()).map((row) => row.blockId), ["polish"]);
});

test("Linked from Closed offers editable closed living-note sources only", () => {
  const stage = buildRelationVaultStage({
    "Current.md": "- [ ] #task Owner task ^owner",
    "Open.md": "- [ ] #task Open source ^open",
    "Closed.md": "- [x] #task Closed source [completion:: 2026-12-20] ^closed",
    "done/Archive.md": "- [x] #task Archived source [completion:: 2026-12-19] ^archive",
    "2026/20261220.md": "# Events\n- [x] #task Daily source [completion:: 2026-12-20] ^daily",
  }, "Current.md", [0], "from");
  const closed = helpers.planRelationStageItemsFromVault(stage, "", null, "closed");
  assert.deepEqual(resultsRows(closed).map((row) => row.blockId), ["closed"]);
  const open = helpers.planRelationStageItemsFromVault(stage, "", null, "open");
  assert.deepEqual(resultsRows(open).map((row) => row.blockId), ["open"]);
});

test("zero-match scope copy names the matching rows in the other scope", () => {
  const stage = buildRelationVaultStage({
    "Current.md": "- [ ] #task Owner task ^owner",
    "Other.md": "- [x] #task Needle task [completion:: 2026-12-20] ^needle",
  }, "Current.md", [0], "to");
  const closedMatch = helpers.planRelationStageItemsFromVault(stage, "needle", null, "open")
    .find((row) => row.kind === "relation-scope-empty");
  assert.equal(closedMatch.displayText, "No open tasks match “needle”");
  assert.equal(closedMatch.toggleLabel, "Ctrl+X shows 1 closed");
  const noMatch = helpers.planRelationStageItemsFromVault(stage, "absent", null, "open")
    .find((row) => row.kind === "relation-scope-empty");
  assert.equal(noMatch.displayText, "No tasks match “absent”");
  assert.equal(noMatch.toggleLabel, "");
});

test("Linked from Closed miss names read-only archives and offers no toggle", () => {
  const stage = buildRelationVaultStage({
    "Current.md": "- [ ] #task Owner task ^owner",
    "Open.md": "- [ ] #task Needle open ^open",
    "done/Archive.md": "- [x] #task Needle archived [completion:: 2026-12-19] ^archive",
  }, "Current.md", [0], "from");
  const miss = (target, query) => helpers.planRelationStageItemsFromVault(target, query, null, "closed")
    .find((row) => row.kind === "relation-scope-empty");

  const filtered = miss(stage, "needle");
  assert.equal(
    filtered.displayText,
    "No editable closed tasks match “needle” · archived tasks are read-only (~ flips to Links To)",
  );
  assert.equal(filtered.toggleLabel, "", "an Open match never adds a toggle label");

  const unfiltered = miss(stage, "  ");
  assert.equal(
    unfiltered.displayText,
    "No editable closed tasks · archived tasks are read-only (~ flips to Links To)",
  );
  assert.equal(unfiltered.toggleLabel, "");

  const toStage = buildRelationVaultStage({
    "Current.md": "- [ ] #task Owner task ^owner",
    "Open.md": "- [ ] #task Needle open ^open",
  }, "Current.md", [0], "to");
  const linksTo = miss(toStage, "needle");
  assert.equal(linksTo.displayText, "No closed tasks match “needle”");
  assert.equal(linksTo.toggleLabel, "Ctrl+X shows 1 open");
});

test("Linked from shows its miss row below CURRENT rows", () => {
  const stage = buildRelationVaultStage({
    "Current.md": "- [ ] #task Owner task ^owner",
    "Open.md": "- [ ] #task Open source ^open",
  }, "Current.md", [0], "from");
  const linked = {
    ...stage,
    current: [{ path: "Linked.md", blockId: "linked", line: 0, displayText: "Linked source", text: "Linked source" }],
    linkedKeys: new Set([helpers.relationStageRowKey("Linked.md", "linked")]),
  };
  const closed = helpers.planRelationStageItemsFromVault(linked, "absent", null, "closed");
  assert.deepEqual(closed.map((row) => row.kind), ["local-task", "relation-scope-empty"]);
  assert.equal(closed[0].stageSection, "current");
  assert.equal(closed[1].stageSection, "results");
  assert.equal(
    closed[1].displayText,
    "No editable closed tasks match “absent” · archived tasks are read-only (~ flips to Links To)",
  );
  const open = helpers.planRelationStageItemsFromVault(linked, "absent", null, "open");
  assert.deepEqual(open.map((row) => row.kind), ["local-task", "relation-scope-empty"]);
  assert.equal(open[1].displayText, "No tasks match “absent”");
  const matched = helpers.planRelationStageItemsFromVault(linked, "source", null, "open");
  assert.ok(matched.every((row) => row.kind !== "relation-scope-empty"), "a match adds no miss row");
});

test("Linked from Open miss keeps the shared scope copy", () => {
  const stage = buildRelationVaultStage({
    "Current.md": "- [ ] #task Owner task ^owner",
    "Other.md": "- [x] #task Needle task [completion:: 2026-12-20] ^needle",
  }, "Current.md", [0], "from");
  const miss = (query) => helpers.planRelationStageItemsFromVault(stage, query, null, "open")
    .find((row) => row.kind === "relation-scope-empty");
  assert.equal(miss("needle").displayText, "No open tasks match “needle”");
  assert.equal(miss("needle").toggleLabel, "Ctrl+X shows 1 closed");
  assert.equal(miss("absent").displayText, "No tasks match “absent”");
  assert.equal(miss("absent").toggleLabel, "");
});

test("marked subtitle keeps the marked count in either scope", () => {
  assert.equal(
    helpers.relationStageSubtitle({ current: [], candidates: [], direction: "to" }, { marked: 2, add: 1, remove: 1 }, { scope: "closed" }),
    "2 marked · 1 to link · 1 to unlink · ↵ to apply",
  );
});

test("scope toggles preserve query, caret, and marks, then select a non-CURRENT candidate", () => {
  const stage = buildRelationVaultStage({
    "Current.md": "- [ ] #task Owner task ^owner\n  - 🪢 **LINKS:** [[Other#^current]]",
    "Other.md": "- [x] #task Current closed [completion:: 2026-12-20] ^current\n- [ ] #task Live match ^live\n- [x] #task Closed match [completion:: 2026-12-19] ^closed",
  }, "Current.md", [0], "to");
  const picker = makeRenderPicker(stage, "match", { relationStage: true });
  const openRow = picker.getFilteredItems().find((row) => row.blockId === "live");
  assert.ok(openRow);
  picker.markedLines.add(openRow.markKey);
  picker.taskItemsByLine.set(openRow.markKey, openRow);
  picker.inputEl.selectionStart = 2;
  picker.inputEl.selectionEnd = 2;
  picker.inputEl.setSelectionRange = (start, end) => {
    picker.inputEl.selectionStart = start;
    picker.inputEl.selectionEnd = end;
  };
  picker.inputEl.focus = () => {};
  assert.equal(picker.toggleRelationStageScope(), true);
  assert.equal(picker.relationStageScope, "closed");
  assert.equal(picker.inputEl.value, "match");
  assert.deepEqual([picker.inputEl.selectionStart, picker.inputEl.selectionEnd], [2, 2]);
  assert.equal(picker.getMarkedCount(), 1);
  assert.equal(picker.visibleItems[0].blockId, "current");
  assert.equal(picker.visibleItems[0].stageSection, "current");
  assert.equal(picker.visibleItems[picker.selectedIndex].blockId, "closed");
  assert.notEqual(picker.visibleItems[picker.selectedIndex].stageSection, "current");
});

test("LG28 keeps external daily Event Tasks out of both empty-filter scopes", () => {
  const source = { path: "Current.md", line: 0, blockId: "owner" };
  const candidates = [
    { path: "Current.md", route: "Current", note: "Current", line: 1, rawLine: "- [x] #task Same day ^same", status: "x", displayText: "Same day", text: "Same day", blockId: "same", open: false, closed: true, archived: false, hidden: false, dailyNote: true },
    { path: "2026/20261220.md", route: "2026/20261220", note: "20261220", line: 1, rawLine: "- [x] #task External event ^event", status: "x", displayText: "External event", text: "External event", blockId: "event", open: false, closed: true, archived: false, hidden: false, dailyNote: true },
    { path: "2026/20261220.md", route: "2026/20261220", note: "20261220", line: 2, rawLine: "- [ ] #task Running event ^running", status: "/", displayText: "Running event", text: "Running event", blockId: "running", open: true, closed: false, archived: false, hidden: false, dailyNote: true },
  ];
  for (const scope of ["open", "closed"]) {
    const items = helpers.planRelationStageView({ sources: [source], current: [], candidates, linkedKeys: new Set(), scope });
    assert.ok(!items.some((row) => row.blockId === "event"));
    if (scope === "closed") {
      assert.ok(items.some((row) => row.blockId === "same"));
      assert.ok(!items.some((row) => row.blockId === "running"));
    } else {
      assert.ok(items.some((row) => row.blockId === "running"));
      assert.ok(!items.some((row) => row.blockId === "same"));
    }
  }
});

test("other stages still use their own planners", () => {
  const snapshots = snapshotMap({
    "Current.md": "- [ ] #task Owner task ^owner",
    "Other.md": "- [?] widget maker ^blk\n- [ ] widget helper ^rdy",
  });
  const index = helpers.indexDependencyStageNotesFromSnapshots(snapshots);
  const candidates = [
    {
      path: "Other.md",
      route: "Other",
      note: "Other",
      line: 0,
      rawLine: "- [?] widget maker ^blk",
      status: "?",
      displayText: "widget maker",
      text: "widget maker",
      blockId: "blk",
      section: null,
      open: true,
      closed: false,
      archived: false,
      blocked: true,
      hidden: false,
    },
    {
      path: "Other.md",
      route: "Other",
      note: "Other",
      line: 1,
      rawLine: "- [ ] widget helper ^rdy",
      status: " ",
      displayText: "widget helper",
      text: "widget helper",
      blockId: "rdy",
      section: null,
      open: true,
      closed: false,
      archived: false,
      blocked: false,
      hidden: false,
    },
  ];
  const vaultStage = {
    current: [],
    candidates,
    dependent: { path: "Current.md", line: 0, key: "Current.md\x00owner", displayText: "Owner" },
    edges: new Map(),
    linkedKeys: new Set(),
    sourceValueSets: null,
    index,
  };
  const picker = makeRenderPicker(vaultStage, "widget", {});
  const rendered = picker.getFilteredItems();
  // The Depends-on stage renders its own planner's rows, decorated with the
  // pair-tie pills like every relationship stage.
  const expected = helpers.planTieVisibilityItems(
    helpers.planDependencyStageView({
      current: vaultStage.current,
      candidates: vaultStage.candidates,
      query: "widget",
      dependent: vaultStage.dependent,
      edges: vaultStage.edges,
      linkedKeys: vaultStage.linkedKeys,
      sourceValueSets: vaultStage.sourceValueSets,
    }),
    vaultStage,
    "depends",
    "widget",
  );
  assert.deepEqual(rendered, expected);
  assert.ok(rendered.some((row) => row && row.stageSection === "blocked"));

  const blocksStage = {
    sources: [{ path: "Current.md", line: 0, displayText: "Owner" }],
    current: [],
    candidates,
    edges: new Map(),
    files: new Map(),
    todayLinks: [],
  };
  const blocksPicker = makeRenderPicker(blocksStage, "widget", { blocksStage: true });
  const blocksRendered = blocksPicker.getFilteredItems();
  assert.deepEqual(blocksRendered, helpers.planBlocksStageItemsFromVault(blocksStage, "widget"));
});

test("peer tie order: In Progress, Next, then Ready and Blocked together", () => {
  const ownerPath = "Current.md";
  const mk = (path, line, status, blockId) => ({
    path,
    line,
    status,
    blockId,
    displayText: `task ${blockId}`,
    text: `task ${blockId}`,
    hidden: false,
    archived: false,
    closed: false,
    open: true,
  });
  const inProgress = mk("B.md", 0, "/", "prog");
  const next = mk("B.md", 1, "*", "next");
  const readyLate = mk("B.md", 2, " ", "rdy");
  const blockedEarly = mk("A.md", 0, "?", "blk");
  const order = [readyLate, blockedEarly, next, inProgress]
    .slice()
    .sort((a, b) => helpers.compareRelationStageCanonical(a, b, ownerPath))
    .map((row) => row.blockId);
  assert.deepEqual(order, ["prog", "next", "blk", "rdy"]);

  // The shared Depends-on order is unchanged: Ready still precedes Blocked.
  const shared = helpers.compareDependencyStageCanonical(blockedEarly, readyLate, ownerPath);
  assert.ok(shared > 0);
});
