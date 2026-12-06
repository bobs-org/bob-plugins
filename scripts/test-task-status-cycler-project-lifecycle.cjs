// Project lifecycle delegation for task-status-cycler (project-cancel-takes-its-work,
// cycler phase): single-line ^prj cycles go through bob's projectLifecycle API,
// ranges/transclusions/rescues settle once through it, and the local fallback
// writes [cancelled::] with the fallback notice when there is no capability.
const assert = require("node:assert/strict");
const test = require("node:test");
const {
  TaskStatusCyclerPlugin,
  helpers,
  MarkdownView,
  createInMemoryObsidianApp,
  getEmbeddedTarget,
  createTextEditor,
  attachActiveMarkdownView,
  flushAsyncActions,
  notices,
} = require("./task-status-cycler-harness.cjs");

function installProjectLifecycle(harness, stubs = {}) {
  const calls = [];
  const api = {
    version: 1,
    capability: async () => {
      calls.push(["capability"]);
      return stubs.capability || { ok: true, report: { present: true } };
    },
    preview: async (path) => {
      calls.push(["preview", path]);
      return { ok: true, report: {} };
    },
    cancel: async (path, reason) => {
      calls.push(["cancel", path, reason]);
      return stubs.cancel || { ok: true, report: {} };
    },
    reopen: async (path, options) => {
      calls.push(["reopen", path, options]);
      return stubs.reopen || { ok: true, report: {} };
    },
    settle: async () => {
      calls.push(["settle"]);
      return stubs.settle || { ok: true, report: {} };
    },
  };
  harness.app.plugins.plugins["bob-ledger-tools"].api.projectLifecycle = api;
  return { api, calls };
}

function projectNote(prjLine, ...rest) {
  return ["---", 'type: "[[project]]"', "status: wip", "---", prjLine, ...rest].join("\n");
}

test("single-line ^prj into Cancelled delegates to bob with no local write", async () => {
  const source = projectNote("- [ ] #task #prj Launch ^prj", "- [ ] #task Resident ^resident");
  const harness = createInMemoryObsidianApp({ "projects/launch.md": source });
  const { calls } = installProjectLifecycle(harness, {
    cancel: {
      ok: true,
      report: {
        project: { name: "launch", path: "projects/launch.md" },
        cascade: { tasks: 1, in_progress: 0, next: 0, subprojects: [], notes: 1, rows: [] },
        pomodoro_links_removed: 0,
        dependents_unblocked: 0,
      },
    },
  });
  const editor = createTextEditor(source, { line: 4, ch: 4 });
  const plugin = new TaskStatusCyclerPlugin();
  plugin.getScheduleLogDateString = () => "2026-08-17";
  plugin.getCompletionDateString = () => "2026-08-17";
  plugin.getTaskLogStamp = () => "2026-08-17 14:32";
  const { view } = attachActiveMarkdownView(plugin, harness, editor, "projects/launch.md");
  plugin.app.commands = { commands: {}, executeCommandById: () => false };
  notices.length = 0;

  assert.equal(plugin.handleCycleCommand(false, editor, view, -1), true);
  await flushAsyncActions();
  await flushAsyncActions();
  await flushAsyncActions();

  assert.deepEqual(calls.filter((call) => call[0] === "cancel"), [["cancel", "projects/launch.md", ""]]);
  assert.equal(editor.getValue(), source);
  assert.match(notices[notices.length - 1], /⊘ Cancelled launch · 1 task with it · Alt\+\] on \^prj restores them/);
});

test("single-line ^prj out of Cancelled delegates to reopen with no local write", async () => {
  const source = projectNote(
    "- [-] #task #prj Launch [cancelled:: 2026-08-17] ^prj",
    "- [-] #task Resident [cancelled:: 2026-08-17] ^resident",
  );
  const harness = createInMemoryObsidianApp({ "projects/launch.md": source });
  const { calls } = installProjectLifecycle(harness, {
    reopen: {
      ok: true,
      report: {
        project: { name: "launch", path: "projects/launch.md" },
        restore: { tasks: 2, still_blocked: 1, rows: [] },
      },
    },
  });
  const editor = createTextEditor(source, { line: 4, ch: 4 });
  const plugin = new TaskStatusCyclerPlugin();
  plugin.getScheduleLogDateString = () => "2026-08-17";
  plugin.getCompletionDateString = () => "2026-08-17";
  plugin.getTaskLogStamp = () => "2026-08-17 14:32";
  const { view } = attachActiveMarkdownView(plugin, harness, editor, "projects/launch.md");
  plugin.app.commands = { commands: {}, executeCommandById: () => false };
  notices.length = 0;

  assert.equal(plugin.handleCycleCommand(false, editor, view, 1), true);
  await flushAsyncActions();
  await flushAsyncActions();
  await flushAsyncActions();

  assert.deepEqual(calls.filter((call) => call[0] === "reopen"), [["reopen", "projects/launch.md", undefined]]);
  assert.equal(editor.getValue(), source);
  assert.match(notices[notices.length - 1], /↺ Reopened launch · 2 tasks restored · 1 still Blocked/);
});

test("- → x on a ^prj stays a local write and settles once", async () => {
  const source = projectNote("- [-] #task #prj Launch [cancelled:: 2026-08-17] ^prj");
  const harness = createInMemoryObsidianApp({ "projects/launch.md": source });
  const { calls } = installProjectLifecycle(harness, {});
  const editor = createTextEditor(source, { line: 4, ch: 4 });
  const plugin = new TaskStatusCyclerPlugin();
  plugin.getScheduleLogDateString = () => "2026-08-17";
  plugin.getCompletionDateString = () => "2026-08-17";
  plugin.getTaskLogStamp = () => "2026-08-17 14:32";
  const { view } = attachActiveMarkdownView(plugin, harness, editor, "projects/launch.md");
  plugin.app.commands = { commands: {}, executeCommandById: () => false };
  notices.length = 0;

  assert.equal(plugin.handleCycleCommand(false, editor, view, -1), true);
  await flushAsyncActions();
  await flushAsyncActions();
  await flushAsyncActions();

  assert.match(
    editor.getValue(),
    /^- \[x\] #task #prj Launch {2}\[completion:: 2026-08-17\] \^prj$/m,
  );
  assert.doesNotMatch(editor.getValue(), /\[cancelled::/);
  assert.equal(calls.filter((call) => call[0] === "settle").length, 1);
  assert.equal(calls.filter((call) => call[0] === "cancel").length, 0);
  assert.equal(calls.filter((call) => call[0] === "reopen").length, 0);
});

test("without capability a ^prj cancel writes locally with the fallback notice", async () => {
  const source = projectNote("- [ ] #task #prj Launch ^prj", "- [ ] #task Resident ^resident");
  const harness = createInMemoryObsidianApp({ "projects/launch.md": source });
  const editor = createTextEditor(source, { line: 4, ch: 4 });
  const plugin = new TaskStatusCyclerPlugin();
  plugin.getScheduleLogDateString = () => "2026-08-17";
  plugin.getCompletionDateString = () => "2026-08-17";
  plugin.getTaskLogStamp = () => "2026-08-17 14:32";
  const { view } = attachActiveMarkdownView(plugin, harness, editor, "projects/launch.md");
  plugin.app.commands = { commands: {}, executeCommandById: () => false };
  notices.length = 0;

  assert.equal(plugin.handleCycleCommand(false, editor, view, -1), true);
  await flushAsyncActions();
  await flushAsyncActions();
  await flushAsyncActions();

  assert.match(
    editor.getValue(),
    /^- \[-\] #task #prj Launch {2}\[cancelled:: 2026-08-17\] \^prj$/m,
  );
  assert.match(notices[notices.length - 1], /its open tasks follow on the next projects sync/);
});

test("a bob refusal surfaces its message and writes nothing", async () => {
  const source = projectNote("- [ ] #task #prj Launch ^prj");
  const harness = createInMemoryObsidianApp({ "projects/launch.md": source });
  installProjectLifecycle(harness, {
    cancel: { ok: false, code: "project_missing", message: "No project here", detail: "add a ^prj" },
  });
  const editor = createTextEditor(source, { line: 4, ch: 4 });
  const plugin = new TaskStatusCyclerPlugin();
  plugin.getScheduleLogDateString = () => "2026-08-17";
  plugin.getCompletionDateString = () => "2026-08-17";
  plugin.getTaskLogStamp = () => "2026-08-17 14:32";
  const { view } = attachActiveMarkdownView(plugin, harness, editor, "projects/launch.md");
  plugin.app.commands = { commands: {}, executeCommandById: () => false };
  notices.length = 0;

  assert.equal(plugin.handleCycleCommand(false, editor, view, -1), true);
  await flushAsyncActions();
  await flushAsyncActions();
  await flushAsyncActions();

  assert.equal(editor.getValue(), source);
  assert.match(notices[notices.length - 1], /No project here/);
});

test("a counted range that cancels a ^prj settles once through bob", async () => {
  const source = projectNote("- [ ] #task #prj Launch ^prj", "- [ ] #task Resident ^resident");
  const harness = createInMemoryObsidianApp({ "projects/launch.md": source });
  const { calls } = installProjectLifecycle(harness, {});
  const editor = createTextEditor(source, { line: 4, ch: 4 });
  const plugin = new TaskStatusCyclerPlugin();
  plugin.app = {
    commands: { commands: {}, executeCommandById: () => false },
    plugins: harness.app.plugins,
    vault: harness.app.vault,
    workspace: harness.app.workspace,
  };
  plugin.getScheduleLogDateString = () => "2026-08-17";
  plugin.getCompletionDateString = () => "2026-08-17";
  plugin.getTaskLogStamp = () => "2026-08-17 14:32";
  notices.length = 0;

  const changed = await plugin.cycleTaskStatusRange(editor, { path: "projects/launch.md" }, -1, 1);
  await flushAsyncActions();
  await flushAsyncActions();

  assert.equal(changed, true);
  assert.match(
    editor.getValue(),
    /^- \[-\] #task #prj Launch {2}\[cancelled:: 2026-08-17\] \^prj$/m,
  );
  assert.equal(calls.filter((call) => call[0] === "settle").length, 1);
});

test("rescuing a 📁-logged row reopens locally, settles, and nudges", async () => {
  const source = [
    "- [-] #task Old [cancelled:: 2026-08-17] ^old",
    "\t- ❌ **CANCEL LOG**",
    "\t\t- *2026-08-17 14:32* — 📁 project canceled · [[launch#^prj|launch]]",
    "- [ ] #task Other ^other",
  ].join("\n");
  const harness = createInMemoryObsidianApp({ "Tasks.md": source });
  const { calls } = installProjectLifecycle(harness, {});
  const editor = createTextEditor(source, { line: 0, ch: 4 });
  const plugin = new TaskStatusCyclerPlugin();
  plugin.getScheduleLogDateString = () => "2026-08-17";
  plugin.getCompletionDateString = () => "2026-08-17";
  plugin.getTaskLogStamp = () => "2026-08-17 14:32";
  const { view } = attachActiveMarkdownView(plugin, harness, editor, "Tasks.md");
  plugin.app.commands = { commands: {}, executeCommandById: () => false };
  // Keep the stubbed projectLifecycle installed by installProjectLifecycle.
  plugin.app.plugins = harness.app.plugins;
  notices.length = 0;

  assert.equal(plugin.handleCycleCommand(false, editor, view, 1), true);
  await flushAsyncActions();
  await flushAsyncActions();
  await flushAsyncActions();

  assert.match(editor.getValue(), /^- \[ \] #task Old \^old$/m);
  assert.equal(calls.filter((call) => call[0] === "settle").length, 1);
  assert.match(notices[notices.length - 1], /Reopened inside canceled launch · move it out/);
});

test("a transcluded ^prj into Cancelled writes locally and settles once", async () => {
  const project = projectNote("- [ ] #task #prj Launch ^prj");
  const harness = createInMemoryObsidianApp({
    "Daily.md": "- ![[launch#^prj]]",
    "projects/launch.md": project,
  });
  const { calls } = installProjectLifecycle(harness, {});
  const plugin = new TaskStatusCyclerPlugin();
  plugin.app = harness.app;
  plugin.app.plugins.plugins["bob-ledger-tools"].api.projectLifecycle =
    harness.app.plugins.plugins["bob-ledger-tools"].api.projectLifecycle;
  plugin.getScheduleLogDateString = () => "2026-08-17";
  plugin.getCompletionDateString = () => "2026-08-17";
  plugin.getTaskLogStamp = () => "2026-08-17 14:32";
  notices.length = 0;

  const wrote = await plugin.cycleResolvedTranscludedTaskLink(
    getEmbeddedTarget("![[launch#^prj]]"),
    { activePath: "Daily.md", originPath: "Daily.md", editor: null },
    -1,
  );
  await flushAsyncActions();
  await flushAsyncActions();

  assert.equal(wrote, true);
  assert.match(
    harness.getSource("projects/launch.md"),
    /^- \[-\] #task #prj Launch {2}\[cancelled:: 2026-08-17\] \^prj$/m,
  );
  assert.equal(calls.filter((call) => call[0] === "settle").length, 1);
});

test("the local fallback adds [cancelled::] on entry and strips it on exit", () => {
  assert.equal(
    helpers.rewriteTaskLineForLocalFallback("- [ ] #task T ^t", "-", "2026-08-17"),
    "- [-] #task T  [cancelled:: 2026-08-17] ^t",
  );
  assert.equal(
    helpers.rewriteTaskLineForLocalFallback("- [-] #task T [cancelled:: 2026-08-17] ^t", " ", "2026-08-17"),
    "- [ ] #task T ^t",
  );
  assert.equal(
    helpers.rewriteTaskLineForLocalFallback("- [-] #task T [cancelled:: 2026-08-17] ^t", "x", "2026-08-17"),
    "- [x] #task T  [completion:: 2026-08-17] ^t",
  );
});

test("📁 cascade entries resolve their project, and other entries do not", () => {
  const source = [
    "- [-] #task Old [cancelled:: 2026-08-17] ^old",
    "\t- ❌ **CANCEL LOG**",
    "\t\t- *2026-08-17 14:32* — 📁 project canceled · [[launch#^prj|launch]]",
  ].join("\n");
  const info = helpers.cyclerRescueGlyphInfo(source, 0);
  assert.ok(info);
  assert.equal(info.project, "launch");
  const plain = [
    "- [-] #task Old [cancelled:: 2026-08-17] ^old",
    "\t- ❌ **CANCEL LOG**",
    "\t\t- *2026-08-17 14:32* — Gave up",
  ].join("\n");
  assert.equal(helpers.cyclerRescueGlyphInfo(plain, 0), null);
  assert.equal(helpers.cyclerIsPrjLineText("- [ ] #task #prj Launch ^prj"), true);
  assert.equal(helpers.cyclerIsPrjLineText("- [ ] #task Regular ^regular"), false);
});
