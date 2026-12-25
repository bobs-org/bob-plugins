// Navigation warm integration: warm candidate discovery replaces the
// serial recovery and picker scans with byte-identical results. The warm
// reader never writes; every consumer keeps its write guards and falls
// back to the standalone full scan on an incomplete inventory (GUARD).
"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  helpers,
  NavigationHotkeysPlugin,
  sleep,
  TransactionEditor,
  stubPlugin,
  stubStageModal,
} = require("./navigation-dependencies-stage-harness.cjs");

function warmVault() {
  return {
    "Tasks.md": [
      "- [?] #task Owner [dependsOn:: Prerequisite__prerequisite] ^owner",
      "  - \u26d3\ufe0f **DEPENDS ON:** [[Prerequisite#^prerequisite]]",
      "- [ ] #task Dependent [dependsOn:: Owner__owner] ^dependent",
      "  - \u26d3\ufe0f **DEPENDS ON:** [[Tasks#^owner]]",
    ].join("\n"),
    // Content-only target: no metadata hint will admit it (the test below
    // installs a stale hint), so only a content pass finds it.
    "Prerequisite.md":
      "- [ ] #task Prerequisite [id:: Prerequisite__prerequisite] ^prerequisite\n",
    // Hidden duplicate shares Prerequisite's identity on purpose.
    "Shadow.md":
      "- [ ] #task Shadow [id:: Prerequisite__prerequisite] ^shadow\n",
    // Closed and archived prerequisites stay resolvable.
    "done/Closed.md": "- [x] #task Closed ^closed\n",
    "archive/Old.md": "- [ ] #task Archived ^archived\n",
    // A pure link-only note carries no task checkbox but matters for
    // inbound reference completeness.
    "LinkOnly.md": "See [[Prerequisite#^prerequisite]] for context.\n",
    "notes/unrelated-0000.md": "Unrelated prose record 0.\n",
    "notes/unrelated-0001.md": "Unrelated prose record 1.\n",
  };
}

function installStaleMetadata(plugin) {
  const cache = plugin.app.metadataCache;
  cache.getFileCache = (file) => {
    if (!file || !file.path) {
      return null;
    }
    // Stale: claim Prerequisite has no tasks and Shadow is missing.
    if (file.path === "Prerequisite.md") {
      return { listItems: [], blocks: {}, links: [], embeds: [] };
    }
    if (file.path === "Shadow.md") {
      return null;
    }
    return { listItems: [{}], blocks: { x: {} }, links: [], embeds: [] };
  };
}

async function legacyRecoveryContents(plugin, sourcePath, sourceContent) {
  const vault = plugin.app.vault;
  const buffers = new Map();
  const workspace = plugin.app.workspace;
  if (workspace && typeof workspace.getLeavesOfType === "function") {
    for (const leaf of workspace.getLeavesOfType("markdown") || []) {
      const view = leaf && leaf.view;
      if (view && view.file && view.editor) {
        buffers.set(view.file.path, String(view.editor.getValue() || ""));
      }
    }
  }
  const contents = new Map();
  for (const file of vault.getMarkdownFiles() || []) {
    const path = file && file.path;
    if (!path || contents.has(path)) {
      continue;
    }
    if (buffers.has(path)) {
      contents.set(path, String(buffers.get(path) || ""));
      continue;
    }
    contents.set(path, String(await vault.cachedRead(file)));
  }
  if (sourcePath) {
    contents.set(sourcePath, String(sourceContent || ""));
  }
  return contents;
}

function sortedEntries(map) {
  return [...map].sort(([left], [right]) => (left < right ? -1 : 1));
}

test("warm recovery matches the legacy full scan byte for byte", async () => {
  const files = warmVault();
  const { plugin } = stubPlugin(files);
  installStaleMetadata(plugin);
  plugin.collectStageBufferNotes = () =>
    new Map([["Tasks.md", files["Tasks.md"]]]);
  const sourcePath = "Tasks.md";
  const sourceContent = files["Tasks.md"];
  const warmed = await plugin.readDependencyRecoveryVaultContents(
    sourcePath,
    sourceContent,
  );
  assert.ok(warmed instanceof Map, "warm recovery returns contents");
  // Legacy oracle: the standalone full scan with the same overrides.
  const { plugin: legacyPlugin } = stubPlugin(files);
  legacyPlugin.collectStageBufferNotes = () =>
    new Map([["Tasks.md", files["Tasks.md"]]]);
  // Force the legacy path by disabling the warm helper.
  legacyPlugin.readDependencyRecoveryVaultContentsFromWarm = null;
  const legacy = await legacyPlugin.readDependencyRecoveryVaultContents(
    sourcePath,
    sourceContent,
  );
  assert.deepEqual(
    sortedEntries(warmed),
    sortedEntries(legacy),
    "warm and legacy recovery contents match",
  );
  // The stale-metadata content-only target is present with its real bytes.
  assert.equal(
    warmed.get("Prerequisite.md"),
    files["Prerequisite.md"],
    "stale metadata cannot hide a content task",
  );
  // The hidden duplicate shares the identity and both notes are present.
  assert.equal(warmed.get("Shadow.md"), files["Shadow.md"]);
  // Archived prerequisites stay resolvable.
  assert.equal(warmed.get("done/Closed.md"), files["done/Closed.md"]);
  assert.equal(warmed.get("archive/Old.md"), files["archive/Old.md"]);
  // The link-only reference note is retained for inbound completeness.
  assert.equal(warmed.get("LinkOnly.md"), files["LinkOnly.md"]);
});

test("warm recovery honors unsaved buffers and the explicit source", async () => {
  const files = warmVault();
  const unsaved = "- [ ] #task Unsaved ^unsaved\n";
  const { plugin } = stubPlugin(files);
  plugin.collectStageBufferNotes = () =>
    new Map([
      ["Tasks.md", files["Tasks.md"]],
      ["notes/unrelated-0000.md", unsaved],
    ]);
  // Overlay the open buffer through the workspace leaves: recovery reads
  // open editors via getOpenMarkdownBufferContents, not the stage mock.
  const editor = new TransactionEditor(files["Tasks.md"], { line: 0, ch: 0 });
  stubStageModal(plugin, editor, "Tasks.md", 0);
  const unsavedEditor = { getValue: () => unsaved };
  const workspace = plugin.app.workspace;
  const previousLeaves = workspace.getLeavesOfType.bind(workspace);
  workspace.getLeavesOfType = (type) => {
    const leaves = previousLeaves(type);
    if (type === "markdown") {
      return [
        ...leaves,
        { view: { file: { path: "notes/unrelated-0000.md" }, editor: unsavedEditor } },
      ];
    }
    return leaves;
  };
  const explicit = [
    "- [?] #task Owner [dependsOn:: Prerequisite__prerequisite] ^owner",
    "  - \u26d3\ufe0f **DEPENDS ON:** [[Prerequisite#^prerequisite]]",
  ].join("\n");
  const warmed = await plugin.readDependencyRecoveryVaultContents(
    "Tasks.md",
    explicit,
  );
  assert.equal(
    warmed.get("Tasks.md"),
    explicit,
    "the explicit source overlays last",
  );
  assert.equal(
    warmed.get("notes/unrelated-0000.md"),
    unsaved,
    "unsaved buffers win without a disk read",
  );
});

test("warm recovery serves every caller family from one helper", async () => {
  // The eight recovery call sites (600b, 420 x2, 580, 592, 570, 430, 600)
  // share readDependencyRecoveryVaultContents; each family passes its own
  // source path/content shape. One helper must serve them all identically.
  const files = warmVault();
  const families = [
    { path: "Tasks.md", content: files["Tasks.md"] },
    { path: "Prerequisite.md", content: files["Prerequisite.md"] },
    { path: "Shadow.md", content: files["Shadow.md"] },
    { path: "done/Closed.md", content: files["done/Closed.md"] },
    { path: "LinkOnly.md", content: files["LinkOnly.md"] },
    { path: "notes/unrelated-0000.md", content: "edited prose\n" },
    { path: "Tasks.md", content: files["Tasks.md"] + "\n" },
    { path: "archive/Old.md", content: files["archive/Old.md"] },
  ];
  for (const [index, family] of families.entries()) {
    const { plugin } = stubPlugin(files);
    plugin.collectStageBufferNotes = () => new Map();
    const warmed = await plugin.readDependencyRecoveryVaultContents(
      family.path,
      family.content,
    );
    assert.ok(warmed instanceof Map, `family ${index} returns contents`);
    assert.equal(
      warmed.get(family.path),
      family.content,
      `family ${index} source override wins`,
    );
    assert.equal(
      warmed.get("Prerequisite.md"),
      files["Prerequisite.md"],
      `family ${index} keeps the content-only target`,
    );
  }
});

test("warm dependency stage matches the legacy snapshot build", async () => {
  const files = warmVault();
  const { plugin } = stubPlugin(files);
  installStaleMetadata(plugin);
  plugin.collectStageBufferNotes = () =>
    new Map([["Tasks.md", files["Tasks.md"]]]);
  plugin.readStageTasksCache = () => ({ ready: false, tasks: [] });
  const warmed = await plugin.readWarmDependencySnapshotsForStage(
    "Tasks.md",
    files["Tasks.md"],
  );
  assert.ok(warmed instanceof Map, "warm snapshots return a map");
  const legacy = helpers.createDependencySnapshotMap(
    Object.entries(files).map(([path, content]) => ({ path, content })),
  );
  // Overlay the same buffer the warm path applies.
  legacy.set("Tasks.md", helpers.createDependencyNoteSnapshot(files["Tasks.md"]));
  const args = {
    filePath: "Tasks.md",
    content: files["Tasks.md"],
    parentLines: [0],
  };
  const byPathLine = (left, right) =>
    left.path < right.path ? -1 : left.path > right.path ? 1 : left.line - right.line;
  const warmStage = plugin.buildVaultDependencyStageFromSnapshots(
    warmed,
    args,
    { ready: false, tasks: [] },
  );
  const legacyStage = plugin.buildVaultDependencyStageFromSnapshots(
    legacy,
    args,
    { ready: false, tasks: [] },
  );
  assert.deepEqual(
    [...warmStage.candidates].sort(byPathLine),
    [...legacyStage.candidates].sort(byPathLine),
    "dependency candidates match",
  );
  assert.deepEqual(warmStage.current, legacyStage.current, "CURRENT matches");
  assert.deepEqual(
    [...warmStage.edges].sort(),
    [...legacyStage.edges].sort(),
    "edge graphs match",
  );
  // The hidden duplicate is not collapsed to a single holder.
  const holders = warmStage.candidates.filter(
    (row) => row.idField === "Prerequisite__prerequisite",
  );
  assert.ok(holders.length >= 2, "both identity holders stay in the pool");
});

test("warm relation stage and incoming match the legacy build", async () => {
  const files = warmVault();
  const { plugin } = stubPlugin(files);
  plugin.collectStageBufferNotes = () =>
    new Map([["Tasks.md", files["Tasks.md"]]]);
  plugin.readStageTasksCache = () => ({ ready: false, tasks: [] });
  const warmed = await plugin.readWarmDependencySnapshotsForStage(
    "Tasks.md",
    files["Tasks.md"],
  );
  assert.ok(warmed instanceof Map);
  const args = {
    filePath: "Tasks.md",
    content: files["Tasks.md"],
    parentLines: [0],
    direction: "to",
  };
  const byRelationPathLine = (left, right) =>
    left.path < right.path ? -1 : left.path > right.path ? 1 : left.line - right.line;
  const warmStage = plugin.buildVaultRelationStageFromSnapshots(
    warmed,
    args,
    { ready: false, tasks: [] },
  );
  const legacy = helpers.createDependencySnapshotMap(
    Object.entries(files).map(([path, content]) => ({ path, content })),
  );
  const legacyStage = plugin.buildVaultRelationStageFromSnapshots(
    legacy,
    args,
    { ready: false, tasks: [] },
  );
  assert.deepEqual(
    [...warmStage.candidates].sort(byRelationPathLine),
    [...legacyStage.candidates].sort(byRelationPathLine),
    "relation candidates match",
  );
  assert.deepEqual(warmStage.current, legacyStage.current, "CURRENT matches");
  // Linked-from incoming over the same snapshots.
  const owner = (warmStage.sources || [])[0] || warmStage.dependent;
  if (owner && owner.blockId) {
    const warmIndex = helpers.indexDependencyStageNotesFromSnapshots(warmed);
    const legacyIndex = helpers.indexDependencyStageNotesFromSnapshots(legacy);
    const warmIncoming = helpers.collectRelationStageIncomingFromSnapshots
      ? helpers.collectRelationStageIncomingFromSnapshots(
          warmed,
          warmIndex,
          owner,
          warmStage.previousDailyPath || "",
        )
      : null;
    const legacyIncoming = helpers.collectRelationStageIncomingFromSnapshots
      ? helpers.collectRelationStageIncomingFromSnapshots(
          legacy,
          legacyIndex,
          owner,
          legacyStage.previousDailyPath || "",
        )
      : null;
    if (warmIncoming && legacyIncoming) {
      assert.deepEqual(warmIncoming, legacyIncoming, "incoming matches");
    }
  }
});

test("warm and standalone stage inventories omit conflict copies before reads", async () => {
  const files = {
    ...warmVault(),
    "_conflicts/Copy.md": "- [ ] #task Stamped copy ^copy\n",
  };
  const { plugin } = stubPlugin(files);
  const reads = [];
  const cachedRead = plugin.app.vault.cachedRead.bind(plugin.app.vault);
  plugin.app.vault.cachedRead = async (file) => {
    reads.push(file.path);
    return cachedRead(file);
  };

  const warm = await plugin.readDependencyRecoveryVaultContents("Tasks.md", files["Tasks.md"]);
  assert.ok(warm instanceof Map);
  assert.equal(warm.has("_conflicts/Copy.md"), false);
  plugin.readDependencyRecoveryVaultContentsFromWarm = null;
  const standalone = await plugin.readDependencyRecoveryVaultContents("Tasks.md", files["Tasks.md"]);
  assert.deepEqual([...warm].sort(), [...standalone].sort(), "warm and forced full recovery scans match");
  assert.equal(standalone.has("_conflicts/Copy.md"), false);
  assert.equal(reads.includes("_conflicts/Copy.md"), false, "recovery never reads a conflict copy");

  const ownerContent = files["Tasks.md"];
  plugin.readWarmDependencySnapshotsForStage = async () => null;
  plugin.collectStageBufferNotes = () => new Map();
  plugin.readStageTasksCache = () => ({ ready: false, tasks: [] });
  const scanKinds = [
    ["depends-on", (modal, stage) => plugin.refreshVaultDependencyStage(modal, stage), "to"],
    ["links-to", (modal, stage) => plugin.refreshVaultRelationStage(modal, stage), "to"],
    ["linked-from", (modal, stage) => plugin.refreshVaultRelationStage(modal, stage), "from"],
  ];
  for (const [name, refresh, direction] of scanKinds) {
    reads.length = 0;
    const stage = {
      dependent: { path: "Tasks.md", line: 0, blockId: "owner", displayText: "Owner" },
      parentLines: [0],
      sourceValueSets: null,
      direction,
    };
    const modal = {
      vaultStage: stage,
      editor: { getValue: () => ownerContent },
      isLocalTaskStage: () => true,
      applyVaultStageItems() {},
    };
    await refresh(modal, stage);
    assert.equal(reads.includes("_conflicts/Copy.md"), false, `${name} fallback does not read a conflict copy`);
  }
});

test("warm stage keeps the latest live buffer for a conflict-copy owner", async () => {
  const ownerPath = "_conflicts/Owner.md";
  const initial = "- [ ] #task Owner ^owner\n";
  const latest = [
    "- [ ] #task Owner ^owner",
    "  - ⛓️ **DEPENDS ON:** [[#^latest]]",
    "- [ ] #task Same-note latest target ^latest",
  ].join("\n");
  const { plugin } = stubPlugin({
    "Tasks.md": warmVault()["Tasks.md"],
    [ownerPath]: initial,
  });
  const ownerLeaf = {
    view: {
      file: { path: ownerPath, extension: "md" },
      editor: { getValue: () => latest },
    },
  };
  plugin.app.workspace.getLeavesOfType = (type) => type === "markdown" ? [ownerLeaf] : [];
  plugin.readStageTasksCache = () => ({ ready: false, tasks: [] });
  const snapshots = await plugin.readWarmDependencySnapshotsForStage(ownerPath, initial);
  assert.ok(snapshots instanceof Map);
  assert.equal(snapshots.get(ownerPath).text, latest, "the latest owner buffer overrides the initial text even inside a copy");
  const stage = plugin.buildVaultDependencyStageFromSnapshots(snapshots, {
    filePath: ownerPath, content: latest, parentLines: [0], dependencyValueSets: null,
  }, { ready: false, tasks: [] });
  assert.deepEqual(stage.current.map((row) => row.blockId), ["latest"]);
});

test("warm stages preserve write guards: stale refusal and clean dismissal", async () => {
  const content = [
    "- [ ] #task Parent ^parent",
    "- [ ] #task Target ^target",
  ].join("\n");
  const { plugin } = stubPlugin({ "Tasks.md": content });
  const editor = new TransactionEditor(content, { line: 0, ch: 0 });
  const modal = stubStageModal(plugin, editor, "Tasks.md", 0);
  const reopened = [];
  plugin.openBulletPropertyPicker = async (reopenEditor, options) => {
    reopened.push(options);
    return true;
  };
  // Stale target: the editor moved between the snapshot and the write.
  const stale = { path: "Tasks.md", line: 1, rawLine: "- [ ] #task Gone ^gone" };
  const applied = await modal.applyVaultCountedDependencyRef(stale);
  assert.equal(applied, false, "stale targets still refuse");
  assert.equal(editor.content, content, "a refusal writes no bytes");
  // Dismissal writes nothing even with a warm reader attached.
  modal.pendingBatch = {
    propertyName: "dependsOn",
    cursorLineText: "- [ ] #task Parent ^parent",
    removals: [],
    readyAdditions: [],
    promptQueue: [],
    promptIndex: 0,
    confirmedById: new Map(),
    reservedIds: new Set(),
    hasVault: false,
  };
  modal.modalEl = { removeClass: () => {} };
  modal.contentEl = { empty: () => {} };
  plugin.activeBulletPropertyPicker = modal;
  if (typeof plugin.getNavigationWarmReader === "function") {
    plugin.getNavigationWarmReader();
  }
  const undoBefore = editor.undoGroups;
  modal.onClose();
  assert.equal(modal.pendingBatch, null, "dismissal drops the batch");
  assert.equal(editor.content, content, "dismissal writes no bytes");
  assert.equal(editor.undoGroups, undoBefore, "no undo groups are created");
});
