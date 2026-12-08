// Mint-confirm seam phase 1 (bob-cli-vu.1): planner overrides, mint reports,
// and the commit callback. No picker UI: every interactive commit path takes
// an optional confirmMintedIds callback (cancel writes nothing, no callback
// stays byte-identical).
const assert = require("node:assert/strict");
const Module = require("node:module");
const test = require("node:test");

const notices = [];
const originalLoad = Module._load;
Module._load = function loadWithObsidianStubs(request, parent, isMain) {
  if (request === "obsidian") {
    class EmptyClass {}
    return {
      MarkdownView: EmptyClass,
      Modal: class {},
      Notice: class { constructor(message) { notices.push(String(message)); } },
      Plugin: EmptyClass,
      parseYaml: () => ({}),
    };
  }
  if (request === "@codemirror/view") return { EditorView: class {} };
  return originalLoad.call(this, request, parent, isMain);
};
const NavigationHotkeysPlugin = require("../plugins/bob-navigation-hotkeys/main.js");
const { helpers } = NavigationHotkeysPlugin;
Module._load = originalLoad;

function compatibleTasksSettings() {
  return {
    globalFilter: "#task",
    statusSettings: {
      coreStatuses: [],
      customStatuses: [{ symbol: "?", name: "Blocked", nextStatusSymbol: " ", availableAsCommand: true, type: "ON_HOLD" }],
    },
  };
}

class TestEditor {
  constructor(content) { this.content = String(content || ""); this.undoGroups = 0; this.lastAnnotation = null; }
  getValue() { return this.content; }
  transaction(transaction) {
    this.lastAnnotation = transaction.annotation || null;
    const changes = [...(transaction.changes || [])].sort((a, b) => b.from.line - a.from.line || b.from.ch - a.from.ch);
    if (changes.length > 0) this.undoGroups += 1;
    const lines = this.content.split(/\r?\n/);
    for (const change of changes) {
      const offset = (position) => lines.slice(0, position.line).reduce((sum, line) => sum + line.length + (this.content.includes("\r\n") ? 2 : 1), 0) + position.ch;
      const start = offset(change.from);
      const end = offset(change.to || change.from);
      this.content = this.content.slice(0, start) + change.text + this.content.slice(end);
    }
  }
}

function makePlugin(notes) {
  const store = new Map(Object.entries(notes));
  const openEditors = new Map();
  const settingsPath = ".obsidian/plugins/obsidian-tasks-plugin/data.json";
  const vault = {
    getMarkdownFiles: () => [...store.keys()].filter((path) => /\.md$/i.test(path)).map((path) => ({ path })),
    getAbstractFileByPath: (path) => (store.has(path) || path === settingsPath ? { path } : null),
    cachedRead: async (file) => (file.path === settingsPath ? JSON.stringify(compatibleTasksSettings()) : String(store.get(file.path) || "")),
    read: async (file) => (file.path === settingsPath ? JSON.stringify(compatibleTasksSettings()) : vault.cachedRead(file)),
    process: async (file, transform) => { store.set(file.path, String(transform(String(store.get(file.path) || "")))); },
  };
  const metadataCache = {
    getFirstLinkpathDest: (linkpath) => {
      const wanted = String(linkpath || "").replace(/\.md$/i, "");
      const exact = `${wanted}.md`;
      if (store.has(exact)) return { path: exact };
      const matches = [...store.keys()].filter((path) => /\.md$/i.test(path) && path.split("/").pop().replace(/\.md$/i, "").toLowerCase() === wanted.toLowerCase());
      return matches.length === 1 ? { path: matches[0] } : null;
    },
  };
  const plugin = new NavigationHotkeysPlugin();
  plugin.app = {
    vault,
    metadataCache,
    workspace: {
      getLeavesOfType: () => [...openEditors].map(([path, editor]) => ({ view: { file: { path }, editor } })),
      getActiveFile: () => null,
    },
  };
  return { plugin, store, openEditors };
}

function planFiles(obj) {
  return new Map(Object.entries(obj).map(([path, content]) => [path, String(content)]));
}

test("mint-confirm: planBlocksForDependencyEdit reports the SB mint it would make", () => {
  const dependent = "- [ ] #task Dependent";
  const target = "- [ ] #task Prerequisite ^target";
  const files = planFiles({ "Tasks.md": `${dependent}\n${target}` });
  const plan = helpers.planBlocksForDependencyEdit({
    content: `${dependent}\n${target}`,
    nextContent: `${dependent}\n${target}`,
    parentPath: "Tasks.md",
    parentLine: 0,
    existing: [],
    resolved: [{ path: "Tasks.md", blockId: "target" }],
    files,
    vaultFiles: ["Tasks.md"],
    resolveLinkpath: null,
    blocksLinesEnabled: true,
  });
  assert.ok(plan.mintedDependent, "reports a mint");
  assert.equal(plan.mintedDependent.reason, "blocks");
  assert.equal(plan.mintedDependent.path, "Tasks.md");
  assert.equal(plan.mintedDependent.line, 0);
  assert.equal(plan.mintedDependent.key, "Tasks.md\x000");
  assert.match(plan.nextContent.split("\n")[0], /\^[A-Za-z0-9-]+/);
  assert.equal(plan.mintedDependent.suggestedId, helpers.mintDependentBlockId(dependent, new Set()));
});

test("mint-confirm: dependentBlockId override is written in place of the mint", () => {
  const dependent = "- [ ] #task Dependent";
  const target = "- [ ] #task Prerequisite ^target";
  const before = `${dependent}\n${target}`;
  const files = planFiles({ "Tasks.md": before });
  const plan = helpers.planBlocksForDependencyEdit({
    content: before,
    nextContent: before,
    parentPath: "Tasks.md",
    parentLine: 0,
    existing: [],
    resolved: [{ path: "Tasks.md", blockId: "target" }],
    files,
    vaultFiles: ["Tasks.md"],
    resolveLinkpath: null,
    blocksLinesEnabled: true,
    dependentBlockId: "custom-id",
  });
  assert.equal(plan.mintedDependent, null);
  assert.match(plan.nextContent.split("\n")[0], /\^custom-id/);
  // An override never applies to a line that already has an ID.
  const withId = "- [ ] #task Dependent ^old\n- [ ] #task Prerequisite ^target";
  const files2 = planFiles({ "Tasks.md": withId });
  const plan2 = helpers.planBlocksForDependencyEdit({
    content: withId,
    nextContent: withId,
    parentPath: "Tasks.md",
    parentLine: 0,
    existing: [],
    resolved: [{ path: "Tasks.md", blockId: "target" }],
    files: files2,
    vaultFiles: ["Tasks.md"],
    resolveLinkpath: null,
    blocksLinesEnabled: true,
    dependentBlockId: "custom-id",
  });
  assert.match(plan2.nextContent.split("\n")[0], /\^old/);
  assert.doesNotMatch(plan2.nextContent.split("\n")[0], /custom-id/);
});

test("mint-confirm: planDependencyEdit surfaces the dependent mint report", () => {
  const plan = helpers.planDependencyEdit({
    content: "- [ ] #task Dependent\n- [ ] #task Prereq ^target",
    parentLine: 0,
    parentPath: "Tasks.md",
    add: [{ path: "Tasks.md", blockId: "target" }],
    remove: [],
    files: { "Tasks.md": "- [ ] #task Dependent\n- [ ] #task Prereq ^target" },
    vaultFiles: ["Tasks.md"],
    resolveLinkpath: null,
    blocksLinesEnabled: true,
  });
  assert.equal(plan.ok, true);
  assert.ok(plan.mintedDependent, "surfaces blocks mint");
  assert.equal(plan.mintedDependent.reason, "blocks");
});

test("mint-confirm: planBlocksEdit aggregates mintedDependents and honors overrides", () => {
  const files = planFiles({ "T.md": "- [ ] #task T-one\n- [ ] #task T-two\n- [ ] #task Source ^s" });
  const plan = helpers.planBlocksEdit({
    sources: [{ path: "T.md", line: 2, blockId: "s" }],
    add: [{ path: "T.md", line: 0 }, { path: "T.md", line: 1 }],
    remove: [],
    files,
    vaultFiles: ["T.md"],
    resolveLinkpath: null,
    blocksLinesEnabled: true,
  });
  assert.equal(plan.ok, true);
  assert.ok(Array.isArray(plan.mintedDependents));
  assert.equal(plan.mintedDependents.length, 2);
  const keys = new Set(plan.mintedDependents.map((entry) => entry.key));
  assert.equal(keys.size, 2);
  // Reservations: two queued dependents in one note never collide.
  const ids = plan.mintedDependents.map((entry) => entry.suggestedId);
  assert.equal(new Set(ids).size, 2);
  // Override the first dependent: the second suggestion skips the chosen ID.
  const firstKey = plan.mintedDependents[0].key;
  const replanned = helpers.planBlocksEdit({
    sources: [{ path: "T.md", line: 2, blockId: "s" }],
    add: [{ path: "T.md", line: 0 }, { path: "T.md", line: 1 }],
    remove: [],
    files,
    vaultFiles: ["T.md"],
    resolveLinkpath: null,
    blocksLinesEnabled: true,
    dependentBlockIds: new Map([[firstKey, "my-first"]]),
  });
  assert.equal(replanned.ok, true);
  assert.equal(replanned.mintedDependents.length, 1);
  assert.notEqual(replanned.mintedDependents[0].suggestedId, "my-first");
  const allConfirmed = helpers.planBlocksEdit({
    sources: [{ path: "T.md", line: 2, blockId: "s" }],
    add: [{ path: "T.md", line: 0 }, { path: "T.md", line: 1 }],
    remove: [],
    files,
    vaultFiles: ["T.md"],
    resolveLinkpath: null,
    blocksLinesEnabled: true,
    dependentBlockIds: new Map([
      [plan.mintedDependents[0].key, "my-first"],
      [plan.mintedDependents[1].key, "my-second"],
    ]),
  });
  assert.equal(allConfirmed.ok, true, allConfirmed.reason);
  assert.equal(allConfirmed.mintedDependents.length, 0);
  const writtenTasks = allConfirmed.sourceWrites.map((entry) => entry.nextContent).join("\n");
  for (const [index, request] of plan.mintedDependents.entries()) {
    const taskTitle = files.get("T.md").split(/\r?\n/)[request.line].match(/#task ([^[]+)/)?.[1].trim();
    const customId = index === 0 ? "my-first" : "my-second";
    assert.ok(taskTitle, `mint request has original task at line ${request.line}`);
    assert.match(writtenTasks, new RegExp(`#task ${taskTitle} .* \\^${customId}`));
  }
});

test("mint-confirm: relation pre-pass lists sources it would mint (reason relation)", () => {
  const files = planFiles({ "Tasks.md": "- [ ] #task Source\n- [ ] #task Target ^target" });
  const requests = helpers.planRelationSourceMints({
    sources: [{ path: "Tasks.md", line: 0 }],
    add: [{ path: "Tasks.md", blockId: "target" }],
    remove: [],
    relabel: [],
    files,
    vaultFiles: ["Tasks.md"],
    resolveLinkpath: null,
    linkedFromLinesEnabled: true,
    previousDailyPath: "",
  });
  assert.equal(requests.length, 1);
  assert.equal(requests[0].reason, "relation");
  assert.equal(requests[0].key, "Tasks.md\x000");
  assert.ok(requests[0].suggestedId);
  // Sources that already carry IDs never mint.
  const withId = planFiles({ "Tasks.md": "- [ ] #task Source ^source\n- [ ] #task Target ^target" });
  const none = helpers.planRelationSourceMints({
    sources: [{ path: "Tasks.md", line: 0, blockId: "source" }],
    add: [{ path: "Tasks.md", blockId: "target" }],
    remove: [],
    relabel: [],
    files: withId,
    vaultFiles: ["Tasks.md"],
    resolveLinkpath: null,
    linkedFromLinesEnabled: true,
    previousDailyPath: "",
  });
  assert.equal(none.length, 0);
});

test("mint-confirm: applyDependencyEdit with no callback stays byte-identical (BW1)", async () => {
  const before = "- [ ] #task Dependent\n- [ ] #task Prerequisite ^target";
  const h1 = makePlugin({ "Tasks.md": before });
  const e1 = new TestEditor(before);
  h1.openEditors.set("Tasks.md", e1);
  const o1 = await h1.plugin.applyDependencyEdit({
    editor: e1, parentPath: "Tasks.md", parentLine: 0,
    add: [{ path: "Tasks.md", blockId: "target" }],
  });
  assert.equal(o1.ok, true);
  const h2 = makePlugin({ "Tasks.md": before });
  const e2 = new TestEditor(before);
  h2.openEditors.set("Tasks.md", e2);
  const o2 = await h2.plugin.applyDependencyEdit({
    editor: e2, parentPath: "Tasks.md", parentLine: 0,
    add: [{ path: "Tasks.md", blockId: "target" }],
  });
  assert.equal(o2.ok, true);
  assert.equal(e1.getValue(), e2.getValue());
  assert.match(e1.getValue(), /\^dependent/);
});

test("mint-confirm: applyDependencyEdit override writes in place of the mint", async () => {
  const before = "- [ ] #task Dependent\n- [ ] #task Prerequisite ^target";
  const plan = helpers.planDependencyEdit({
    content: before,
    parentLine: 0,
    parentPath: "Tasks.md",
    add: [{ path: "Tasks.md", blockId: "target" }],
    remove: [],
    files: { "Tasks.md": before },
    vaultFiles: ["Tasks.md"],
    resolveLinkpath: null,
    blocksLinesEnabled: true,
  });
  const key = plan.mintedDependent.key;
  const h = makePlugin({ "Tasks.md": before });
  const e = new TestEditor(before);
  h.openEditors.set("Tasks.md", e);
  let seen = null;
  const outcome = await h.plugin.applyDependencyEdit({
    editor: e, parentPath: "Tasks.md", parentLine: 0,
    add: [{ path: "Tasks.md", blockId: "target" }],
    confirmMintedIds: async (requests) => {
      seen = requests;
      return new Map([[key, "my-own-id"]]);
    },
  });
  assert.equal(outcome.ok, true, JSON.stringify(outcome));
  assert.equal(seen.length, 1);
  assert.match(e.getValue(), /\^my-own-id/);
});

test("mint-confirm: applyDependencyEdit null writes nothing (same-note and cross-note)", async () => {
  const same = "- [ ] #task Dependent\n- [ ] #task Prerequisite ^target";
  const h = makePlugin({ "Tasks.md": same });
  const e = new TestEditor(same);
  h.openEditors.set("Tasks.md", e);
  const cancelled = await h.plugin.applyDependencyEdit({
    editor: e, parentPath: "Tasks.md", parentLine: 0,
    add: [{ path: "Tasks.md", blockId: "target" }],
    confirmMintedIds: async () => null,
  });
  assert.equal(cancelled.ok, false);
  assert.equal(cancelled.reason, "block-id-cancelled");
  assert.equal(e.getValue(), same);
  assert.equal(h.store.get("Tasks.md"), same);

  const crossDependent = "- [ ] #task Dependent";
  const crossTarget = "- [ ] #task Prereq ^target";
  const hx = makePlugin({ "Tasks.md": crossDependent, "Other.md": crossTarget });
  const ex = new TestEditor(crossDependent);
  hx.openEditors.set("Tasks.md", ex);
  const cancelledCross = await hx.plugin.applyDependencyEdit({
    editor: ex, parentPath: "Tasks.md", parentLine: 0,
    add: [{ path: "Other.md", blockId: "target" }],
    confirmMintedIds: async (requests) => {
      assert.ok(requests.length > 0);
      return null;
    },
  });
  assert.equal(cancelledCross.ok, false);
  assert.equal(cancelledCross.reason, "block-id-cancelled");
  assert.equal(ex.getValue(), crossDependent);
  assert.equal(hx.store.get("Other.md"), crossTarget);
});

test("mint-confirm: applyDependencyEdit re-plan mismatch refuses with changed — reopen", async () => {
  const before = "- [ ] #task Dependent\n- [ ] #task Prerequisite ^target";
  const h = makePlugin({ "Tasks.md": before });
  const e = new TestEditor(before);
  h.openEditors.set("Tasks.md", e);
  const outcome = await h.plugin.applyDependencyEdit({
    editor: e, parentPath: "Tasks.md", parentLine: 0,
    add: [{ path: "Tasks.md", blockId: "target" }],
    confirmMintedIds: async () => new Map([["Wrong.md\x0099", "nope"]]),
  });
  assert.equal(outcome.ok, false);
  assert.equal(outcome.reason, "changed — reopen");
  assert.equal(e.getValue(), before);
});

test("mint-confirm callback cancels only on null and rejects malformed decisions", async () => {
  const requests = [{ key: "Tasks.md\x000", path: "Tasks.md", line: 0, rawLine: "- [ ] #task One" }];
  assert.equal((await helpers.runMintConfirmCallback(requests, async () => null)).status, "cancelled");
  assert.equal((await helpers.runMintConfirmCallback(requests, async () => undefined)).status, "mismatch");
  assert.equal((await helpers.runMintConfirmCallback(requests, async () => ({}))).status, "mismatch");
  assert.equal((await helpers.runMintConfirmCallback(requests, async () => new Map())).status, "mismatch");
  assert.equal((await helpers.runMintConfirmCallback(requests, async () => new Map([
    [requests[0].key, "chosen"],
    ["Tasks.md\x0099", "extra"],
  ]))).status, "mismatch");
});

test("mint-confirm: a source edit during the prompt refuses without applying the gesture", async () => {
  const before = "- [ ] #task Dependent\n- [ ] #task Prerequisite ^target";
  const h = makePlugin({ "Tasks.md": before });
  const e = new TestEditor(before);
  h.openEditors.set("Tasks.md", e);
  const external = before.replace("#task Dependent", "#task Dependent ^external-id");
  const outcome = await h.plugin.applyDependencyEdit({
    editor: e,
    parentPath: "Tasks.md",
    parentLine: 0,
    add: [{ path: "Tasks.md", blockId: "target" }],
    confirmMintedIds: async (requests) => {
      e.content = external;
      return new Map([[requests[0].key, "confirmed-id"]]);
    },
  });
  assert.equal(outcome.ok, false);
  assert.equal(outcome.reason, "changed — reopen");
  assert.equal(e.getValue(), external);
  assert.equal(e.undoGroups, 0);
  assert.equal(h.store.get("Tasks.md"), before);
});

test("mint-confirm: stale source is caught before cross-note target preparation", async () => {
  const source = "- [ ] #task Source";
  const target = "- [ ] #task Target ^target";
  const h = makePlugin({ "Source.md": source, "Target.md": target });
  const e = new TestEditor(source);
  h.openEditors.set("Source.md", e);
  let targetPreparations = 0;
  const prepare = h.plugin.prepareDependencyTargetNote.bind(h.plugin);
  h.plugin.prepareDependencyTargetNote = async (...args) => {
    targetPreparations += 1;
    return prepare(...args);
  };
  const external = `${source}\nexternal edit`;
  const outcome = await h.plugin.applyDependencyEdit({
    editor: e,
    parentPath: "Source.md",
    parentLine: 0,
    add: [{ path: "Target.md", blockId: "target" }],
    confirmMintedIds: async (requests) => {
      e.content = external;
      return new Map([[requests[0].key, "source-id"]]);
    },
  });
  assert.equal(outcome.ok, false);
  assert.equal(outcome.reason, "changed — reopen");
  assert.equal(e.getValue(), external);
  assert.equal(e.undoGroups, 0);
  assert.equal(h.store.get("Target.md"), target);
  assert.equal(targetPreparations, 0);
});

test("mint-confirm: a target ID conflict during the prompt refuses the source write", async () => {
  const source = "- [ ] #task Dependent";
  const target = "- [ ] #task Prerequisite ^target";
  const h = makePlugin({ "Tasks.md": source, "Other.md": target });
  const e = new TestEditor(source);
  h.openEditors.set("Tasks.md", e);
  const outcome = await h.plugin.applyDependencyEdit({
    editor: e,
    parentPath: "Tasks.md",
    parentLine: 0,
    add: [{ path: "Other.md", blockId: "target" }],
    confirmMintedIds: async (requests) => {
      h.store.set("Other.md", `${target}\n- [ ] #task External ^chosen-id`);
      return new Map([[requests[0].key, "chosen-id"]]);
    },
  });
  assert.equal(outcome.ok, false);
  assert.equal(outcome.reason, "changed — reopen");
  assert.equal(e.getValue(), source);
  assert.equal(e.undoGroups, 0);
  assert.match(h.store.get("Other.md"), /External \^chosen-id/);
  assert.doesNotMatch(e.getValue(), /DEPENDS ON|\^chosen-id/);
});

test("mint-confirm: Blocks rereads the source after confirmation before writing", async () => {
  const source = "- [ ] #task Source ^source";
  const dependent = "- [ ] #task Dependent";
  const h = makePlugin({ "T.md": `${dependent}\n${source}` });
  const before = h.store.get("T.md");
  const outcome = await h.plugin.applyBlocksEdit({
    sources: [{ path: "T.md", line: 1, blockId: "source" }],
    add: [{ path: "T.md", line: 0 }],
    remove: [],
    confirmMintedIds: async (requests) => {
      h.store.set("T.md", `${before}\nexternal edit`);
      return new Map([[requests[0].key, "confirmed-dependent"]]);
    },
  });
  assert.equal(outcome.ok, false);
  assert.equal(outcome.reason, "changed — reopen");
  assert.equal(h.store.get("T.md"), `${before}\nexternal edit`);
  assert.doesNotMatch(h.store.get("T.md"), /\^confirmed-dependent/);
});

test("mint-confirm: relation refuses a target changed while the source ID prompt is open", async () => {
  const source = "- [ ] #task Source";
  const target = "- [ ] #task Target ^target";
  const h = makePlugin({ "Source.md": source, "Target.md": target });
  const e = new TestEditor(source);
  h.openEditors.set("Source.md", e);
  const outcome = await h.plugin.applyRelationEdit({
    sources: [{ path: "Source.md", line: 0 }],
    add: [{ path: "Target.md", blockId: "target" }],
    linkedFromLinesEnabled: true,
    confirmMintedIds: async (requests) => {
      h.store.set("Target.md", `${target}\n- [ ] #task New target ^new-target`);
      return new Map([[requests[0].key, "source-id"]]);
    },
  });
  assert.equal(outcome.ok, false);
  assert.equal(e.getValue(), source);
  assert.equal(e.undoGroups, 0);
  assert.equal(h.store.get("Source.md"), source);
  assert.match(h.store.get("Target.md"), /New target \^new-target/);
});

test("mint-confirm: counted planner keeps each custom ID on its original task", () => {
  const before = [
    "- [ ] #task Target ^target",
    "- [ ] #task First source",
    "- [ ] #task Second source",
  ].join("\n");
  const session = helpers.discoverCountedObsidianTaskTargets(before, 1, 1);
  const target = helpers.getOpenLocalTasks(before).find((task) => task.existingBlockId === "target");
  const options = { blocksLinesEnabled: true, vaultFiles: ["Tasks.md"] };
  const preview = helpers.planCountedLocalTaskDependency(before, session, target, "Tasks.md", options);
  assert.equal(preview.valid, true, preview.error);
  assert.equal(preview.mintedDependents.length, 2);
  const requestKeyAtLine = new Map(preview.mintedDependents.map((entry) => [entry.line, entry.key]));
  const overrides = new Map([
    [requestKeyAtLine.get(1), "first-custom"],
    [requestKeyAtLine.get(2), "second-custom"],
  ]);
  const confirmed = helpers.planCountedLocalTaskDependency(before, session, target, "Tasks.md", {
    ...options,
    dependentBlockIds: overrides,
  });
  assert.equal(confirmed.valid, true, confirmed.error);
  assert.match(confirmed.content, /#task First source .* \^first-custom/);
  assert.match(confirmed.content, /#task Second source .* \^second-custom/);
});

test("mint-confirm: counted source edits during confirmation refuse before the counted write", async () => {
  const before = [
    "- [ ] #task First source",
    "- [ ] #task Second source",
    "- [ ] #task Target ^target",
  ].join("\n");
  const h = makePlugin({ "Tasks.md": before });
  const e = new TestEditor(before);
  h.openEditors.set("Tasks.md", e);
  h.plugin.getActiveMarkdownView = () => ({ editor: e, file: { path: "Tasks.md", extension: "md" } });
  const session = helpers.discoverCountedObsidianTaskTargets(before, 0, 1);
  const target = helpers.getOpenLocalTasks(before).find((task) => task.existingBlockId === "target");
  const external = `${before}\nexternal edit`;
  const applied = await h.plugin.applyCountedLocalTaskDependency(
    e,
    { line: 0, ch: 0 },
    "Tasks.md",
    session,
    target,
    {
      confirmMintedIds: async (requests) => {
        e.content = external;
        return new Map(requests.map((request, index) => [request.key, `confirmed-${index}`]));
      },
    },
  );
  assert.equal(applied, false);
  assert.equal(e.getValue(), external);
  assert.equal(e.undoGroups, 0);
  assert.equal(h.store.get("Tasks.md"), before);
});

test("mint-confirm: removals and lines with IDs never call the callback", async () => {
  let calls = 0;
  const counting = async () => { calls += 1; return null; };
  const lined = "- [?] #task Dependent [dependsOn:: prerequisite] ^dependent\n  - ⛓️ **DEPENDS ON:** [[Other#^target]]";
  const hx = makePlugin({ "Tasks.md": lined, "Other.md": "- [ ] #task Prereq ^target" });
  const ex = new TestEditor(lined);
  hx.openEditors.set("Tasks.md", ex);
  await hx.plugin.applyDependencyEdit({
    editor: ex, parentPath: "Tasks.md", parentLine: 0,
    add: [], remove: [{ path: "Other.md", blockId: "target" }],
    confirmMintedIds: counting,
  });
  assert.equal(calls, 0);
  const withId = "- [ ] #task Dependent ^dependent\n- [ ] #task Prereq ^target";
  const h2 = makePlugin({ "Tasks.md": withId });
  const e2 = new TestEditor(withId);
  h2.openEditors.set("Tasks.md", e2);
  await h2.plugin.applyDependencyEdit({
    editor: e2, parentPath: "Tasks.md", parentLine: 0,
    add: [{ path: "Tasks.md", blockId: "target" }],
    confirmMintedIds: counting,
  });
  assert.equal(calls, 0);
});

test("mint-confirm: applyBlocksEdit null writes nothing; override commits", async () => {
  const notes = { "T.md": "- [ ] #task T-one\n- [ ] #task Source ^s" };
  const h = makePlugin(notes);
  const before = String(notes["T.md"]);
  const cancelled = await h.plugin.applyBlocksEdit({
    sources: [{ path: "T.md", line: 1, blockId: "s" }],
    add: [{ path: "T.md", line: 0 }],
    remove: [],
    confirmMintedIds: async () => null,
  });
  assert.equal(cancelled.ok, false);
  assert.equal(cancelled.reason, "block-id-cancelled");
  assert.equal(h.store.get("T.md"), before);
  const plan = helpers.planBlocksEdit({
    sources: [{ path: "T.md", line: 1, blockId: "s" }],
    add: [{ path: "T.md", line: 0 }],
    remove: [],
    files: planFiles(notes),
    vaultFiles: ["T.md"],
    resolveLinkpath: null,
    blocksLinesEnabled: true,
  });
  const key = plan.mintedDependents[0].key;
  const h2 = makePlugin(notes);
  const committed = await h2.plugin.applyBlocksEdit({
    sources: [{ path: "T.md", line: 1, blockId: "s" }],
    add: [{ path: "T.md", line: 0 }],
    remove: [],
    confirmMintedIds: async () => new Map([[key, "t-one-id"]]),
  });
  assert.equal(committed.ok, true);
  assert.match(h2.store.get("T.md"), /\^t-one-id/);
});

test("mint-confirm: applyRelationEdit null writes nothing; override commits (LG1)", async () => {
  const source = "- [ ] #task Source\n- [ ] #task Target ^target";
  const h = makePlugin({ "Tasks.md": source });
  const e = new TestEditor(source);
  h.openEditors.set("Tasks.md", e);
  const cancelled = await h.plugin.applyRelationEdit({
    sources: [{ path: "Tasks.md", line: 0 }],
    add: [{ path: "Tasks.md", blockId: "target" }],
    linkedFromLinesEnabled: true,
    confirmMintedIds: async () => null,
  });
  assert.equal(cancelled.ok, false);
  assert.equal(cancelled.reason, "block-id-cancelled");
  assert.equal(e.getValue(), source);
  const h2 = makePlugin({ "Tasks.md": source });
  const e2 = new TestEditor(source);
  h2.openEditors.set("Tasks.md", e2);
  const planRequests = helpers.planRelationSourceMints({
    sources: [{ path: "Tasks.md", line: 0 }],
    add: [{ path: "Tasks.md", blockId: "target" }],
    remove: [],
    relabel: [],
    files: planFiles({ "Tasks.md": source }),
    vaultFiles: ["Tasks.md"],
    resolveLinkpath: null,
    linkedFromLinesEnabled: true,
    previousDailyPath: "",
  });
  const key = planRequests[0].key;
  const committed = await h2.plugin.applyRelationEdit({
    sources: [{ path: "Tasks.md", line: 0 }],
    add: [{ path: "Tasks.md", blockId: "target" }],
    linkedFromLinesEnabled: true,
    confirmMintedIds: async () => new Map([[key, "my-source"]]),
  });
  assert.equal(committed.ok, true);
  assert.match(e2.getValue(), /\^my-source/);
  assert.match(e2.getValue(), /🪢 \*\*LINKS:\*\*/);
});
