// Active-editor recurring Done and reopen reversal (bob-cli-105.8).
const assert = require("node:assert/strict");
const test = require("node:test");
const {
  TaskStatusCyclerPlugin,
  helpers: cycler,
  createInMemoryObsidianApp,
  createTextEditor,
  attachActiveMarkdownView,
  installTasksCloseCommand,
} = require("./task-status-cycler-harness.cjs");
const LedgerToolsPlugin = require("../plugins/bob-ledger-tools/main.js");

const CLOCK = "2026-12-16T10:35";
const PATH = "Areas/home.md";

function attachRealTaskRecur(harness, plugin) {
  const ledgerPlugin = new LedgerToolsPlugin(harness.app);
  ledgerPlugin.app = harness.app;
  const holder = harness.app.plugins.plugins["bob-ledger-tools"];
  holder.api = holder.api || { version: 3 };
  holder.api.taskRecur = LedgerToolsPlugin.helpers.createTaskRecurApi(ledgerPlugin);
  holder.api.taskSettle = typeof ledgerPlugin.taskSettleApi === "function" ? ledgerPlugin.taskSettleApi() : holder.api.taskSettle;
  plugin.getWitnessClock = () => ({ date: CLOCK.slice(0, 10), minute: CLOCK });
  plugin.getCompletionDateString = () => CLOCK.slice(0, 10);
  return holder.api.taskRecur;
}

function setup(source, cursor = { line: 0, ch: 4 }, path = PATH) {
  const harness = createInMemoryObsidianApp({ [path]: source });
  const editor = createTextEditor(source, cursor);
  const plugin = new TaskStatusCyclerPlugin();
  attachActiveMarkdownView(plugin, harness, editor, path);
  attachRealTaskRecur(harness, plugin);
  return { harness, editor, plugin };
}

test("completeTaskAtCursor closes a recurring row through commitClose and never runs Tasks", async () => {
  const source = "- [ ] #task Brush teeth #gtd #pre [repeat:: every day] [due:: 2026-12-16]";
  const { editor, plugin } = setup(source);
  const tasks = installTasksCloseCommand(plugin, editor);
  const finalized = [];
  plugin.finalizeClosedTasks = async (identities, context) => {
    finalized.push({ identities, context });
    return { successorNotice: null };
  };
  const result = await plugin.completeTaskAtCursor(editor);
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(tasks.executed.length, 0);
  assert.match(editor.getValue(), /\[x\].*Brush teeth/);
  assert.match(editor.getValue(), /\[due:: 2026-12-17\]/);
  assert.match(editor.getValue(), /\[closed_at:: 2026-12-16T10:35\]/);
  assert.match(result.notice, /^Done · next tomorrow/);
  assert.equal(finalized.length, 0, "idless PRE rows skip successor finalize");
});

test("a missing taskRecur API refuses without falling through to Tasks", async () => {
  const source = "- [ ] #task Brush teeth [repeat:: every day] [due:: 2026-12-16]";
  const harness = createInMemoryObsidianApp({ [PATH]: source });
  const editor = createTextEditor(source, { line: 0, ch: 4 });
  const plugin = new TaskStatusCyclerPlugin();
  attachActiveMarkdownView(plugin, harness, editor, PATH);
  const tasks = installTasksCloseCommand(plugin, editor);
  const result = await plugin.completeTaskAtCursor(editor);
  assert.equal(result.ok, false);
  assert.equal(result.reason, "recurring_unavailable");
  assert.equal(tasks.executed.length, 0);
  assert.equal(editor.getValue(), source);
});

test("walk identity still finds the closed row after a multi-row recipe spawn above PRE", async () => {
  const source = [
    "- [ ] #task Daily inbox review [repeat:: every day] [due:: 2026-12-16] ^daily-review",
    "\t- [ ] Triage the inbox",
    "\t- [ ] Review follow-ups",
    "\t- **Template**",
    "\t\t- keep this step",
    "- [ ] #task Other PRE chore #gtd #pre",
  ].join("\n");
  const { editor, plugin } = setup(source);
  installTasksCloseCommand(plugin, editor);
  const finalized = [];
  plugin.finalizeClosedTasks = async (identities) => {
    finalized.push(identities);
    return { successorNotice: null };
  };
  const result = await plugin.completeTaskAtCursor(editor);
  assert.equal(result.ok, true, JSON.stringify(result));
  const lines = editor.getValue().split(/\n/u);
  const closedAt = lines.findIndex((line) => line.startsWith("- [x] #task Daily inbox review") && line.includes("^daily-review"));
  const spawnAt = lines.findIndex((line) => /^- \[[ ?]\] #task Daily inbox review/.test(line) && line.includes("[due:: 2026-12-17]"));
  assert.ok(closedAt >= 0, "closed row still has ^daily-review");
  assert.ok(spawnAt >= 0 && spawnAt < closedAt, "spawn lands above the closed row");
  assert.match(editor.getValue(), /Triage the inbox/);
  assert.match(editor.getValue(), /\*\*Template\*\*/);
  assert.deepEqual(finalized, [[{ path: PATH, blockId: "daily-review" }]]);
  assert.equal(cycler.closedTaskIdentity(PATH, source.split("\n")[0]).blockId, "daily-review");
});

test("Ctrl+Enter reopen reverses a pristine spawn", async () => {
  const source = "- [ ] #task Brush teeth [repeat:: every day] [due:: 2026-12-16] ^teeth";
  const { editor, plugin } = setup(source);
  assert.equal((await plugin.completeTaskAtCursor(editor)).ok, true);
  const closed = plugin.getActiveTaskStatus(editor);
  assert.equal(closed.symbol, "x");
  const reopened = await plugin.toggleActiveCheckboxOpenDoneAndPropagate(
    editor,
    { path: PATH },
    closed,
  );
  assert.equal(reopened, true);
  assert.match(editor.getValue(), /^- \[ \] #task Brush teeth/m);
  assert.doesNotMatch(editor.getValue(), /\[completion::/);
});

test("Alt+] reaching x on a recurring row commits through taskRecur", async () => {
  const source = "- [ ] #task Brush teeth [repeat:: every day] [due:: 2026-12-16]";
  const { editor, plugin, harness } = setup(source);
  const tasks = installTasksCloseCommand(plugin, editor);
  const view = { file: { path: PATH } };
  harness.app.workspace.getActiveViewOfType = () => view;
  assert.equal(plugin.writeCycledLocalTask(editor, view, plugin.getActiveTaskStatus(editor), "x"), true);
  const deadline = Date.now() + 500;
  while (Date.now() < deadline && !/\[x\].*Brush teeth/.test(editor.getValue())) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.equal(tasks.executed.length, 0);
  assert.match(editor.getValue(), /\[x\].*Brush teeth/);
  assert.match(editor.getValue(), /\[due:: 2026-12-17\]/);
});

test("completeTaskLineText still refuses a line-only recurring rewrite", () => {
  const plugin = new TaskStatusCyclerPlugin();
  plugin.app = { plugins: { plugins: {} } };
  plugin.getCompletionDateString = () => "2026-12-16";
  plugin.getWitnessClock = () => ({ date: "2026-12-16", minute: CLOCK });
  const result = plugin.completeTaskLineText("- [ ] #task Water [repeat:: every day] [due:: 2026-12-16]");
  assert.equal(result.ok, false);
  assert.equal(result.reason, "recurring");
});

test("counted-range first-line writes still run Tasks on a recurring Done", () => {
  const source = "- [*] #task Recurring 🔁 every week ^recurring\n- [ ] #task Second ^second";
  const editor = createTextEditor(source, { line: 0, ch: 0 });
  const plugin = new TaskStatusCyclerPlugin();
  plugin.app = { commands: {}, workspace: { getActiveFile: () => null } };
  const tasks = installTasksCloseCommand(plugin, editor, { insertAbove: true });
  const wrote = plugin.setActiveCheckboxStatus(editor, plugin.getActiveTaskStatus(editor), "x");
  assert.equal(wrote, true);
  assert.equal(tasks.executed.length, 1);
});
