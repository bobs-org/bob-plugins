// `api.taskSplit` v2: `carryReq` plans one requirement carry, persists
// every postimage destination-first, and refuses stale/missing targets.
// The pure planner (`taskSplitPlanCarryReq`), the SHA-256 twin, and the
// guarded persistence are pinned here; the command route owns its own
// notice/navigation tests through `splitRequirementCarry` below.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const {
  helpers,
  NavigationHotkeysPlugin,
  TransactionEditor,
  notices,
} = require("./navigation-hotkeys-harness.cjs");

const SETTINGS = {
  linked_from_mentions: true,
  linked_from_lines: true,
  inbox_route: "inbox.md",
};
const TODAY = "2026-11-03";

function rustTrimEnd(line) {
  return String(line || "").replace(
    /[\t\n\v\f\r \u0085\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000]+$/,
    "",
  );
}

function digest(line) {
  return crypto
    .createHash("sha256")
    .update(rustTrimEnd(line), "utf8")
    .digest("hex")
    .slice(0, 8);
}

const SOURCE = [
  "- [ ] #task Ship the exporter [created:: 2026-10-20] ^export",
  "  - [ ] Handles supported inputs",
  "    - Fixture: inputs.zip",
  "  - [ ] Docs cover every flag",
  "",
].join("\n");

function fakeVault(files, hooks = {}) {
  return {
    getAbstractFileByPath: (filePath) => files.get(filePath) || null,
    getMarkdownFiles: () => [...files.values()],
    cachedRead: async (file) => {
      if (hooks.failReads && hooks.failReads.has(file.path)) {
        throw new Error(`injected read failure: ${file.path}`);
      }
      return file.content;
    },
    process: async (file, transform) => {
      if (hooks.failPaths && hooks.failPaths.has(file.path)) {
        throw new Error(`injected write failure: ${file.path}`);
      }
      file.content = transform(file.content);
    },
    create: async (filePath, content) => {
      if (hooks.failCreate && hooks.failCreate.has(filePath)) {
        throw new Error(`injected create failure: ${filePath}`);
      }
      const file = { path: filePath, content };
      files.set(filePath, file);
      return file;
    },
    delete: async (file) => {
      files.delete(file.path);
    },
  };
}

function carryPlugin(entries, hooks = {}) {
  const files = new Map(
    Object.entries(entries).map(([filePath, content]) => [
      filePath,
      { path: filePath, content },
    ]),
  );
  const plugin = new NavigationHotkeysPlugin();
  plugin.app = { vault: fakeVault(files, hooks) };
  plugin.isMarkdownFile = (file) =>
    Boolean(file && typeof file.path === "string" && file.path.endsWith(".md"));
  const editors = new Map();
  plugin.getOpenMarkdownEditorForPath = (filePath) =>
    editors.get(filePath) || null;
  plugin.ensureVimJumpHistory = () => {};
  plugin.vimJumpHistory = helpers.createVimJumpHistory();
  let activeView = null;
  plugin.getActiveMarkdownView = () => activeView;
  plugin.setActiveView = (view) => {
    activeView = view;
  };
  plugin.openMarkdownFileWithLeafReuse = async (file) => {
    if (hooks.failOpen) {
      return false;
    }
    activeView = { file, editor: hooks.destinationEditor || null };
    return true;
  };
  const undoNotices = [];
  plugin.showGuardedUndoNotice = (...args) => {
    undoNotices.push(args);
  };
  return { plugin, files, editors, undoNotices };
}

function openSource(harness, filePath, content, cursor) {
  const editor = new TransactionEditor(content, cursor);
  harness.editors.set(filePath, editor);
  harness.plugin.setActiveView({
    file: harness.files.get(filePath),
    editor,
  });
  return editor;
}

function attachSettle(harness, observations = {}) {
  observations.notes = observations.notes || [];
  observations.editorCalls = observations.editorCalls || [];
  const settleContents = (contents) => {
    const text = String(contents || "");
    const lines = text.split(/\r?\n/);
    const marker = "<!-- task-settled -->";
    const existing = lines.indexOf(marker);
    if (existing >= 0) {
      const lineMap = {};
      lines.forEach((_, index) => { lineMap[index] = index; });
      return { contents: text, changed: false, lineMap, warnings: [] };
    }
    lines.unshift(marker);
    const lineMap = {};
    for (let index = 0; index < lines.length - 1; index += 1) {
      lineMap[index] = index + 1;
    }
    return { contents: lines.join("\n"), changed: true, lineMap, warnings: [] };
  };
  harness.plugin.app.plugins = { plugins: {
    "bob-ledger-tools": { api: { taskSettle: {
      version: 1,
      settleNote(request) {
        observations.notes.push({ path: request.path, contents: request.contents });
        return settleContents(request.contents);
      },
      applyToEditor(editor, path, options) {
        observations.editorCalls.push({ path, expected: options.expected, contents: options.contents });
        const live = String(editor.getValue() || "");
        if (live !== String(options.expected)) {
          return { applied: false, changed: false, contents: live, lineMap: {}, cursor: options.cursor, jumpTarget: null, reason: "preimage" };
        }
        const settled = settleContents(options.contents);
        const lastLine = Math.max(0, live.split(/\r?\n/).length - 1);
        const cursor = options.cursor || null;
        const mappedCursor = cursor && Number.isInteger(settled.lineMap[cursor.line])
          ? { ...cursor, line: settled.lineMap[cursor.line] }
          : cursor;
        editor.transaction({
          changes: [{ from: { line: 0, ch: 0 }, to: { line: lastLine, ch: String(live.split(/\r?\n/)[lastLine] || "").length }, text: settled.contents }],
          selection: mappedCursor ? { from: mappedCursor, to: mappedCursor } : undefined,
        });
        return { applied: true, changed: settled.contents !== live, contents: settled.contents, lineMap: settled.lineMap, cursor: mappedCursor, jumpTarget: null, reason: null, warnings: [], provider: "v1" };
      },
      flushPending() { return []; },
    } } },
  } };
  return observations;
}

test("the SHA-256 twin matches node crypto, including unicode", () => {
  const cases = [
    "",
    "hello",
    "  - [ ] Handles supported inputs  ",
    "- [>] [[#^export-docs|Docs cover every flag]]",
    "🪢 **LINKED FROM:** [[#^export]] (💬 mentions)",
    "— restore it first",
    "◯ title",
    "café \u0085",
    "x".repeat(200),
    "Fixture: windows.csv   \t",
  ];
  for (const entry of cases) {
    assert.equal(
      helpers.taskSplitSha256Hex(entry),
      crypto.createHash("sha256").update(entry, "utf8").digest("hex"),
      JSON.stringify(entry),
    );
    assert.equal(helpers.taskSplitLineDigest(entry), digest(entry));
  }
});

test("taskSplitPlanCarryReq carries a same-note requirement", () => {
  const planned = helpers.taskSplitPlanCarryReq(
    { "db.md": SOURCE },
    { notePath: "db.md", line: 2, today: TODAY, settings: SETTINGS },
  );
  assert.equal(planned.ok, true, planned.message);
  assert.deepEqual(planned.task, {
    path: "db.md",
    line: 4,
    blockId: "handles-supported",
    text: "Handles supported inputs",
  });
  assert.deepEqual(planned.moveMap, {
    sourcePath: "db.md",
    destinationPath: "db.md",
    moves: [{ from: 3, to: 6 }],
  });
  assert.equal(
    planned.plan.files["db.md"],
    "- [ ] #task Ship the exporter [created:: 2026-10-20] ^export\n" +
      "  - [>] [[#^handles-supported|Handles supported inputs]]\n" +
      "  - [ ] Docs cover every flag\n" +
      "- [ ] #task Handles supported inputs [created:: 2026-11-03] ^handles-supported\n" +
      "  - 🪢 **LINKED FROM:** [[#^export]] (💬 mentions)\n" +
      "  - Fixture: inputs.zip\n",
  );
  assert.equal(planned.plan.notice.includes("1 requirement"), true);
});

test("taskSplitPlanCarryReq refuses a stale expectedLine", () => {
  const lines = SOURCE.split("\n");
  const stale = helpers.taskSplitPlanCarryReq(
    { "db.md": SOURCE },
    { notePath: "db.md", line: 2, expectedLine: "deadbeef", today: TODAY, settings: SETTINGS },
  );
  assert.equal(stale.ok, false);
  assert.equal(stale.code, "split_stale_ref");
  const fresh = helpers.taskSplitPlanCarryReq(
    { "db.md": SOURCE },
    { notePath: "db.md", line: 2, expectedLine: digest(lines[1]), today: TODAY, settings: SETTINGS },
  );
  assert.equal(fresh.ok, true, fresh.message);
});

test("taskSplitPlanCarryReq refuses lines that are not requirements", () => {
  const taskLine = helpers.taskSplitPlanCarryReq(
    { "db.md": SOURCE },
    { notePath: "db.md", line: 1, today: TODAY, settings: SETTINGS },
  );
  assert.equal(taskLine.ok, false);
  assert.equal(taskLine.code, "not_a_req");
  assert.equal(taskLine.message, "This line is not a requirement");
  const noteLine = helpers.taskSplitPlanCarryReq(
    { "db.md": SOURCE },
    { notePath: "db.md", line: 3, today: TODAY, settings: SETTINGS },
  );
  assert.equal(noteLine.ok, false);
  assert.equal(noteLine.code, "not_a_req");
  const beyond = helpers.taskSplitPlanCarryReq(
    { "db.md": SOURCE },
    { notePath: "db.md", line: 99, today: TODAY, settings: SETTINGS },
  );
  assert.equal(beyond.ok, false);
  assert.equal(beyond.code, "split_stale_ref");
  const missing = helpers.taskSplitPlanCarryReq(
    { "db.md": SOURCE },
    { notePath: "gone.md", line: 1, today: TODAY, settings: SETTINGS },
  );
  assert.equal(missing.ok, false);
  assert.equal(missing.code, "split_owner_missing");
});

test("taskSplitPlanCarryReq refuses dropped, carried, and excluded rows", () => {
  const dropped = [
    "- [ ] #task Ship the exporter [created:: 2026-10-20] ^export",
    "  - [-] Benchmarks within 5% of v1",
    "    - ❌ **CANCEL LOG**",
    "      - *2026-11-01* — v1 is gone",
    "",
  ].join("\n");
  const refusedDrop = helpers.taskSplitPlanCarryReq(
    { "db.md": dropped },
    { notePath: "db.md", line: 2, today: TODAY, settings: SETTINGS },
  );
  assert.equal(refusedDrop.ok, false);
  assert.equal(refusedDrop.code, "split_not_splittable");
  assert.equal(refusedDrop.message, "Dropped — restore it first");
  const carried = [
    "- [ ] #task Ship the exporter [created:: 2026-10-20] ^export",
    "  - [>] [[#^export-docs|Docs cover every flag]]",
    "- [ ] #task Docs cover every flag [created:: 2026-11-01] ^export-docs",
    "",
  ].join("\n");
  const refusedCarry = helpers.taskSplitPlanCarryReq(
    { "db.md": carried },
    { notePath: "db.md", line: 2, today: TODAY, settings: SETTINGS },
  );
  assert.equal(refusedCarry.ok, false);
  assert.equal(refusedCarry.code, "split_not_splittable");
  assert.equal(refusedCarry.message, "Carried — open the linked task");
  const excluded = [
    "- [ ] #task Ship the exporter [created:: 2026-10-20] ^export",
    "  - [-] Handles supported inputs",
    "    - [ ] Handles Windows files",
    "",
  ].join("\n");
  const refusedExcluded = helpers.taskSplitPlanCarryReq(
    { "db.md": excluded },
    { notePath: "db.md", line: 3, today: TODAY, settings: SETTINGS },
  );
  assert.equal(refusedExcluded.ok, false);
  assert.equal(refusedExcluded.code, "split_req_excluded");
});

test("taskSplitPlanCarryReq guards the owner preimage", () => {
  const lines = SOURCE.split("\n");
  const ownerBlock = `${lines[0]}\n${lines[1]}\n${lines[2]}\n${lines[3]}\n`;
  const guarded = helpers.taskSplitPlanCarryReq(
    { "db.md": SOURCE },
    {
      notePath: "db.md",
      line: 2,
      expectedOwnerPreimage: ownerBlock,
      today: TODAY,
      settings: SETTINGS,
    },
  );
  assert.equal(guarded.ok, true, guarded.message);
  const drifted = helpers.taskSplitPlanCarryReq(
    { "db.md": SOURCE },
    {
      notePath: "db.md",
      line: 2,
      expectedOwnerPreimage: `${ownerBlock}  - human edit\n`,
      today: TODAY,
      settings: SETTINGS,
    },
  );
  assert.equal(drifted.ok, false);
  assert.equal(drifted.code, "split_stale_ref");
});

test("taskSplitPlanCarryReq carries a daily-note requirement into its root note", () => {
  const source = [
    "- [ ] #task Deploy the release [created:: 2026-11-03] ^deploy [root:: projects/launch]",
    "  - [ ] Backups are current",
    "    - [ ] Restore drill passes",
    "    - Check the S3 bucket",
    "",
  ].join("\n");
  const destination = [
    "# Launch",
    "",
    "## Tasks",
    "- [ ] #task Existing work [created:: 2026-10-20] ^existing",
    "",
  ].join("\n");
  const planned = helpers.taskSplitPlanCarryReq(
    { "2026/20261103.md": source, "projects/launch.md": destination },
    {
      notePath: "2026/20261103.md",
      line: 2,
      today: TODAY,
      settings: SETTINGS,
    },
  );
  assert.equal(planned.ok, true, planned.message);
  assert.equal(planned.task.path, "projects/launch.md");
  assert.equal(planned.moveMap.destinationPath, "projects/launch.md");
  assert.equal(planned.moveMap.sourcePath, "2026/20261103.md");
  assert.ok(
    planned.plan.files["projects/launch.md"].includes(
      "- [ ] #task Backups are current [created:: 2026-11-03] ^backups-are-current",
    ),
  );
  assert.ok(
    planned.plan.files["2026/20261103.md"].includes(
      "- [>] [[projects/launch#^backups-are-current|Backups are current]]",
    ),
  );
});

test("reqkey selection carries through planSplitBullets", () => {
  const key = `owner${helpers.taskSplitReqRowSuffix([2], "Docs cover every flag")}`;
  const plan = helpers.planSplitBullets(
    { "db.md": SOURCE },
    {
      ownerPath: "db.md",
      ownerLine: 1,
      selection: { kind: "reqkey", key },
      today: TODAY,
      settings: SETTINGS,
    },
    {},
  );
  assert.equal(plan.ok, true, plan.message);
  assert.equal(plan.tasks.length, 1);
  assert.equal(plan.tasks[0].block_id, "docs-cover-every");
  assert.equal(plan.tasks[0].req_depth, 1);
  const stale = helpers.planSplitBullets(
    { "db.md": SOURCE },
    {
      ownerPath: "db.md",
      ownerLine: 1,
      selection: { kind: "reqkey", key: "owner/req/9.9~deadbeef" },
      today: TODAY,
      settings: SETTINGS,
    },
    {},
  );
  assert.equal(stale.ok, false);
  assert.equal(stale.code, "split_stale_ref");
});

test("createTaskSplitApi answers unavailable without a plugin", async () => {
  const api = helpers.createTaskSplitApi(null);
  assert.equal(api.version, 2);
  const result = await api.carryReq({ notePath: "db.md", line: 2 });
  assert.equal(result.ok, false);
  assert.equal(result.code, "split_unavailable");
});

test("taskSplitCarryReq persists a same-note carry and returns restores", async () => {
  const harness = carryPlugin({ "db.md": SOURCE });
  const editor = openSource(harness, "db.md", SOURCE, { line: 1, ch: 2 });
  const lines = SOURCE.split("\n");
  const result = await harness.plugin.taskSplitCarryReq({
    notePath: "db.md",
    line: 2,
    expectedLine: digest(lines[1]),
  });
  assert.equal(result.ok, true, result.message);
  assert.equal(result.task.path, "db.md");
  assert.equal(result.task.blockId, "handles-supported");
  assert.equal(result.task.text, "Handles supported inputs");
  assert.equal(result.cursor.path, "db.md");
  assert.equal(result.cursor.line, result.task.line);
  assert.deepEqual(result.moveMap.moves, [{ from: 3, to: 6 }]);
  assert.equal(result.restores.length, 1);
  assert.deepEqual(result.restores[0], {
    path: "db.md",
    before: SOURCE,
    after: editor.content,
    created: false,
  });
  assert.ok(editor.content.includes("- [>] [[#^handles-supported|"));
});

test("taskSplitCarryReq settles its complete postimage and returns the final anchor", async () => {
  const harness = carryPlugin({ "db.md": SOURCE });
  const editor = openSource(harness, "db.md", SOURCE, { line: 1, ch: 2 });
  const observations = attachSettle(harness);
  const lines = SOURCE.split("\n");
  const result = await harness.plugin.taskSplitCarryReq({
    notePath: "db.md",
    line: 2,
    expectedLine: digest(lines[1]),
  });
  assert.equal(result.ok, true, result.message);
  assert.equal(observations.editorCalls.length, 1);
  assert.match(observations.editorCalls[0].contents, /\[>\].*Handles supported inputs/);
  assert.match(observations.editorCalls[0].contents, /#task Handles supported inputs/);
  assert.equal(result.task.line, 5);
  assert.equal(result.cursor.line, 5);
  assert.deepEqual(result.moveMap.moves, [{ from: 3, to: 7 }]);
  assert.match(editor.content, /^<!-- task-settled -->/);
  assert.equal(result.restores[0].after, editor.content);
});

test("split settles a newly created note before vault.create and returns settled receipts", async () => {
  const harness = carryPlugin({ "source.md": SOURCE });
  const observations = attachSettle(harness);
  const staged = [
    "- [ ] #task New work [created:: 2026-11-25] ^new-work",
    "  - follow-up",
  ].join("\n");
  const plan = {
    files: { "new.md": staged },
    tasks: [{ path: "new.md", line: 1, block_id: "new-work", title: "New work" }],
    cursor: { path: "new.md", line: 1 },
  };
  const persisted = await harness.plugin.persistTaskSplitPostimages(plan, {
    sourcePath: "source.md",
    before: {},
    today: TODAY,
  });
  assert.equal(persisted.ok, true, persisted.message);
  assert.equal(observations.notes.length, 1);
  assert.equal(observations.notes[0].contents, staged);
  assert.match(harness.files.get("new.md").content, /^<!-- task-settled -->/);
  assert.equal(persisted.anchor.line, 2);
  assert.equal(persisted.anchor.blockId, "new-work");
  assert.equal(persisted.restores[0].after, harness.files.get("new.md").content);
});

test("taskSplitCarryReq persists a daily-note carry destination-first", async () => {
  const source = [
    "- [ ] #task Deploy the release [created:: 2026-11-03] ^deploy [root:: projects/launch]",
    "  - [ ] Backups are current",
    "    - Check the S3 bucket",
    "",
  ].join("\n");
  const destination = [
    "# Launch",
    "",
    "## Tasks",
    "- [ ] #task Existing work [created:: 2026-10-20] ^existing",
    "",
  ].join("\n");
  const harness = carryPlugin({
    "2026/20261103.md": source,
    "projects/launch.md": destination,
  });
  openSource(harness, "2026/20261103.md", source, { line: 1, ch: 2 });
  const lines = source.split("\n");
  const result = await harness.plugin.taskSplitCarryReq({
    notePath: "2026/20261103.md",
    line: 2,
    expectedLine: digest(lines[1]),
  });
  assert.equal(result.ok, true, result.message);
  assert.equal(result.task.path, "projects/launch.md");
  assert.equal(result.restores.length, 2);
  assert.deepEqual(
    result.restores.map((restore) => restore.path).sort(),
    ["2026/20261103.md", "projects/launch.md"],
  );
  const created = result.restores.find(
    (restore) => restore.path === "projects/launch.md",
  );
  assert.equal(created.before, destination);
  assert.equal(created.created, false);
  assert.ok(
    harness.files.get("projects/launch.md").content.includes("^backups-are-current"),
  );
});

test("taskSplitCarryReq refuses a stale line without writing", async () => {
  const harness = carryPlugin({ "db.md": SOURCE });
  openSource(harness, "db.md", SOURCE, { line: 1, ch: 2 });
  const result = await harness.plugin.taskSplitCarryReq({
    notePath: "db.md",
    line: 2,
    expectedLine: "deadbeef",
  });
  assert.equal(result.ok, false);
  assert.equal(result.code, "split_stale_ref");
  assert.equal(harness.editors.get("db.md").content, SOURCE);
});

test("persistTaskSplitPostimages rolls back the destination when the source fails", async () => {
  const source = [
    "- [ ] #task Deploy the release [created:: 2026-11-03] ^deploy [root:: projects/launch]",
    "  - [ ] Backups are current",
    "",
  ].join("\n");
  const destination = [
    "# Launch",
    "",
    "## Tasks",
    "- [ ] #task Existing work [created:: 2026-10-20] ^existing",
    "",
  ].join("\n");
  const files = {
    "2026/20261103.md": source,
    "projects/launch.md": destination,
  };
  const plan = helpers.planSplitBullets(files, {
    ownerPath: "2026/20261103.md",
    ownerLine: 1,
    selection: { kind: "cursor", line: 2 },
    today: TODAY,
    settings: SETTINGS,
  });
  assert.equal(plan.ok, true, plan.message);
  const harness = carryPlugin(files, {
    failPaths: new Set(["2026/20261103.md"]),
  });
  attachSettle(harness);
  const persisted = await harness.plugin.persistTaskSplitPostimages(plan, {
    sourcePath: "2026/20261103.md",
    sourceEditor: null,
    before: files,
  });
  assert.equal(persisted.ok, false);
  assert.equal(persisted.code, "split_write_failed");
  assert.equal(
    harness.files.get("projects/launch.md").content,
    destination,
  );
  assert.equal(harness.files.get("2026/20261103.md").content, source);
});

test("persistTaskSplitPostimages removes a created destination when the source fails", async () => {
  const source = [
    "- [ ] #task Deploy the release [created:: 2026-11-03] ^deploy [root:: projects/launch]",
    "  - [ ] Backups are current",
    "",
  ].join("\n");
  const files = { "2026/20261103.md": source };
  const plan = helpers.planSplitBullets(files, {
    ownerPath: "2026/20261103.md",
    ownerLine: 1,
    selection: { kind: "cursor", line: 2 },
    today: TODAY,
    settings: SETTINGS,
  });
  assert.equal(plan.ok, true, plan.message);
  assert.ok(plan.files["projects/launch.md"].includes("^backups-are-current"));
  const harness = carryPlugin(files, {
    failPaths: new Set(["2026/20261103.md"]),
  });
  const persisted = await harness.plugin.persistTaskSplitPostimages(plan, {
    sourcePath: "2026/20261103.md",
    sourceEditor: null,
    before: files,
  });
  assert.equal(persisted.ok, false);
  assert.equal(persisted.code, "split_write_failed");
  assert.equal(harness.files.has("projects/launch.md"), false);
  assert.equal(harness.files.get("2026/20261103.md").content, source);
});

test("splitRequirementCarry lands on the new task with one jump", async () => {
  const harness = carryPlugin({ "db.md": SOURCE });
  const editor = openSource(harness, "db.md", SOURCE, { line: 1, ch: 2 });
  const before = notices.length;
  const result = await harness.plugin.splitRequirementCarry(
    editor,
    { path: "db.md" },
    SOURCE,
    { line: 1, ch: 2 },
  );
  assert.equal(result, true);
  assert.ok(editor.content.includes("- [>] [[#^handles-supported|"));
  assert.deepEqual(editor.cursor, { line: 3, ch: 0 });
  assert.equal(harness.plugin.vimJumpHistory.entries.length, 2);
  assert.deepEqual(harness.plugin.vimJumpHistory.entries[1], {
    path: "db.md",
    line: 3,
    ch: 0,
  });
  assert.match(notices[notices.length - 1], /Split 1 requirement/);
  assert.ok(notices.length > before);
});

test("splitRequirementCarry opens a cross-note carry with one guarded Undo", async () => {
  const source = [
    "- [ ] #task Deploy the release [created:: 2026-11-03] ^deploy [root:: projects/launch]",
    "  - [ ] Backups are current",
    "",
  ].join("\n");
  const destination = [
    "# Launch",
    "",
    "## Tasks",
    "- [ ] #task Existing work [created:: 2026-10-20] ^existing",
    "",
  ].join("\n");
  const harness = carryPlugin({
    "2026/20261103.md": source,
    "projects/launch.md": destination,
  });
  const editor = openSource(harness, "2026/20261103.md", source, { line: 1, ch: 2 });
  const destinationEditor = {
    cursor: null,
    setCursor(line, ch) {
      this.cursor = { line, ch };
    },
  };
  harness.plugin.openMarkdownFileWithLeafReuse = async (file) => {
    harness.plugin.setActiveView({ file, editor: destinationEditor });
    return true;
  };
  const result = await harness.plugin.splitRequirementCarry(
    editor,
    { path: "2026/20261103.md" },
    source,
    { line: 1, ch: 2 },
  );
  assert.equal(result, true, notices[notices.length - 1]);
  assert.equal(harness.undoNotices.length, 1);
  assert.equal(harness.undoNotices[0][2].actionLabel, "Undo split");
  assert.equal(harness.undoNotices[0][1].length, 2);
  assert.deepEqual(destinationEditor.cursor, { line: 4, ch: 0 });
  assert.equal(harness.plugin.vimJumpHistory.entries.length, 2);
  assert.deepEqual(harness.plugin.vimJumpHistory.entries[1], {
    path: "projects/launch.md",
    line: 4,
    ch: 0,
  });
});

// The shared vector for a carry into another note: two IDs are taken there,
// and the owner's note, the moved rows, and `notes.md` all link to them.
const RENAMED_CARRY = JSON.parse(fs.readFileSync(path.join(
  __dirname, "../plugins/bob-navigation-hotkeys/scripts/fixtures/task_split/vectors.json",
), "utf8")).cases.find((entry) => entry.id === "SP80");
const DAILY = "2026/20261103.md";

function renamedCarryHarness(hooks = {}, extra = {}) {
  const files = { ...RENAMED_CARRY.input.files, ...extra };
  const harness = carryPlugin(files, hooks);
  harness.plugin.now = () => new Date(2026, 10, 3, 9, 30);
  const editor = openSource(harness, DAILY, files[DAILY], { line: 1, ch: 2 });
  const read = (filePath) => harness.editors.has(filePath)
    ? harness.editors.get(filePath).getValue()
    : harness.files.get(filePath).content;
  return { ...harness, sources: files, editor, read };
}

// The vault's clock is not the vector's, so compare without birth fields.
function undated(text) {
  return text.replace(/ \[(?:created|created_at):: [^\]]*\]/g, "");
}

test("a carry into another note repairs links in every note, and Undo restores them", async () => {
  const { plugin, sources, files, editor, editors, read, undoNotices } = renamedCarryHarness();
  // An open note's unsaved text is ahead of its file.
  const unsaved = `${sources["notes.md"]}Unsaved words.\n`;
  editors.set("notes.md", new TransactionEditor(unsaved, { line: 0, ch: 0 }));
  const leaves = [DAILY, "notes.md"].map((filePath) => ({
    view: { file: files.get(filePath), editor: editors.get(filePath) },
  }));
  plugin.app.workspace = { getLeavesOfType: () => leaves, iterateAllLeaves: (visit) => leaves.forEach(visit) };
  assert.equal(
    await plugin.splitRequirementCarry(editor, { path: DAILY }, sources[DAILY], { line: 1, ch: 2 }),
    true,
    notices.at(-1),
  );
  const expected = RENAMED_CARRY.expect.files;
  assert.equal(undated(read(DAILY)), undated(expected[DAILY]));
  assert.equal(undated(read("projects/launch.md")), undated(expected["projects/launch.md"]));
  assert.equal(read("notes.md"), `${expected["notes.md"]}Unsaved words.\n`);

  const [message, restores] = undoNotices[0];
  assert.equal(message, RENAMED_CARRY.expect.notice);
  assert.deepEqual(restores.map((entry) => entry.path).sort(), [DAILY, "notes.md", "projects/launch.md"]);
  assert.equal(await plugin.restoreGuardedUndoChanges(restores, { failureLabel: "Could not undo split" }), true);
  assert.equal(read(DAILY), sources[DAILY]);
  assert.equal(read("notes.md"), unsaved);
  assert.equal(files.get("projects/launch.md").content, sources["projects/launch.md"]);
});

test("a carry whose last write fails puts every linking note back", async () => {
  const { plugin, sources, editors, read } = renamedCarryHarness({ failPaths: new Set([DAILY]) });
  editors.clear();
  const result = await plugin.taskSplitCarryReq({ notePath: DAILY, line: 2 });
  assert.equal(result.ok, false);
  assert.equal(result.code, "split_write_failed");
  for (const [filePath, text] of Object.entries(sources)) assert.equal(read(filePath), text, filePath);
});

test("a carry is refused when a note that may link to it cannot be read", async () => {
  const { plugin, sources, read } = renamedCarryHarness({ failReads: new Set(["notes.md"]) });
  const result = await plugin.taskSplitCarryReq({ notePath: DAILY, line: 2 });
  assert.equal(result.ok, false);
  assert.equal(result.message, "Could not read every note that may link here; nothing was split");
  assert.equal(read(DAILY), sources[DAILY]);
  assert.equal(read("projects/launch.md"), sources["projects/launch.md"]);
});

test("a link by file name is left alone when two notes have that name", async () => {
  const { plugin, read } = renamedCarryHarness({}, { "archive/20261103.md": "- Another day ^bucket\n" });
  const result = await plugin.taskSplitCarryReq({ notePath: DAILY, line: 2 });
  assert.equal(result.ok, true, result.message);
  assert.equal(
    read("notes.md"),
    "See [[projects/launch#^backups-1]], [[20261103#^bucket|bucket]], and [[projects/launch#^drill]], not [[projects/launch#^bucket]].\n",
  );
  assert.equal(result.restores.some((restore) => restore.path === "archive/20261103.md"), false);
});

test("repaired notes keep code, line endings, and dependency IDs in step", () => {
  const plan = helpers.planSplitBullets({
    "2026/20261103.md": [
      "- [ ] #task Deploy [root:: launch] ^deploy",
      "  - Get ready",
      "    - [ ] #task Back up [id:: 2026__20261103__backups] ^backups",
      "",
    ].join("\r\n"),
    "launch.md": "- Old ^backups\n",
    "notes.md": [
      "- [ ] #task Later [dependsOn:: 2026__20261103__backups, other] ^later\r",
      "`[[20261103#^backups]]` is [here](2026/20261103.md#^backups) and ![[20261103#^backups]]",
      "```",
      "[[20261103#^backups]]",
      "```\r",
      "",
    ].join("\n"),
  }, {
    ownerPath: "2026/20261103.md", ownerLine: 1, selection: { kind: "cursor", line: 2 },
    today: TODAY, settings: SETTINGS,
  });
  assert.equal(plan.ok, true, plan.message);
  assert.match(plan.files["launch.md"], /- \[ \] #task Back up \[id:: launch__backups-1\] \^backups-1/);
  assert.equal(plan.files["notes.md"], [
    "- [ ] #task Later [dependsOn:: launch__backups-1, other] ^later\r",
    "`[[20261103#^backups]]` is [here](launch.md#^backups-1) and ![[launch#^backups-1]]",
    "```",
    "[[20261103#^backups]]",
    "```\r",
    "",
  ].join("\n"));
});
