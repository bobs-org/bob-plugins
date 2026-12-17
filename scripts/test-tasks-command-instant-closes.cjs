// Tasks-command closes (task birth and close minutes, bob-cli-y6, phase
// bob-cli-y6.11.1.3): after a Bob gesture runs an Obsidian Tasks set-status
// command (Ctrl+Enter, status cycling, completeTaskAtCursor, Pomodoro
// reopen, the project lifecycle fallback), one follow-up edit gives the one
// closed occurrence the gesture's witnessed `[closed_at::]` beside the date
// Tasks wrote, never a spawned recurrence, and a reopen strips it. The close
// verify, settle, locate, and finalize chain reads the stamped line. Every
// written line is checked through the real bob-ledger-tools resolver.
const assert = require("node:assert/strict");
const test = require("node:test");
const {
  TaskStatusCyclerPlugin,
  helpers: cycler,
  createInMemoryObsidianApp,
  createTextEditor,
  attachActiveMarkdownView,
  registerTaskToggleVimAction,
  flushAsyncActions,
} = require("./task-status-cycler-harness.cjs");
const { helpers: ledger } = require("./ledger-tools-harness.cjs");
const LedgerToolsPlugin = require("../plugins/bob-ledger-tools/main.js");

const api = ledger.createTaskInstantsApi();
const D = "2026-12-15";
const M = "2026-12-15T19:42";
const TASKS_PREFIX = "obsidian-tasks-plugin:set-status-symbol-to-";
const DATE_KEYS = { x: "completion", "-": "cancelled" };

function assertClosed(line, status, minute = M, date = D) {
  const resolved = api.resolve(line);
  assert.deepEqual(resolved.issues, [], `${JSON.stringify(line)} resolves cleanly`);
  assert.deepEqual(resolved.closed, { status, date, minute }, `${JSON.stringify(line)} carries the close minute`);
}

function assertNoCompanion(line) {
  assert.doesNotMatch(line, /closed_at|created_at/, `${JSON.stringify(line)} carries no companion`);
  assert.deepEqual(api.resolve(line).issues, [], `${JSON.stringify(line)} resolves cleanly`);
}

// A Tasks stand-in for the dataview format: a close appends
// `  [completion:: D]` / `  [cancelled:: D]` before the block ID, a reopen
// drops both, a recurring close inserts `spawn` above or below, and
// `onCompletion: delete` removes the closed line. Each command is one
// `replaceRange`, like Tasks' own editor write.
function installTasks(plugin, editor, options = {}) {
  const { date = D, writeDates = true, recurrence = null, spawn = null, deleteOnCompletion = false } = options;
  const executed = [];
  const edits = [];
  const commands = {};
  for (const symbol of [" ", "x", "-", "/", "*", "?"]) {
    commands[`${TASKS_PREFIX}${symbol === " " ? "space" : symbol}`] = {};
  }
  const realReplace = editor.replaceRange;
  editor.replaceRange = (text, from, to = from) => {
    edits.push({ text, from: { ...from }, to: { ...to } });
    return realReplace(text, from, to);
  };
  plugin.app.commands = {
    commands,
    executeCommandById: (commandId) => {
      executed.push(commandId);
      const raw = commandId.slice(TASKS_PREFIX.length);
      const symbol = raw === "space" ? " " : raw;
      const cursor = editor.getCursor();
      const current = editor.getLine(cursor.line);
      let next = current
        .replace(/\[[^\]\n]\]/, `[${symbol}]`)
        .replace(/ +\[(?:completion|cancelled):: \d{4}-\d{2}-\d{2}\]/g, "");
      if (DATE_KEYS[symbol] && writeDates) {
        const field = `  [${DATE_KEYS[symbol]}:: ${date}]`;
        const id = / \^[A-Za-z0-9_-]+$/.exec(next);
        next = id ? `${next.slice(0, id.index)}${field}${id[0]}` : `${next}${field}`;
      }
      let replacement = next;
      if (symbol === "x" && deleteOnCompletion) replacement = null;
      else if (symbol === "x" && recurrence === "above") replacement = `${spawn}\n${next}`;
      else if (symbol === "x" && recurrence === "below") replacement = `${next}\n${spawn}`;
      if (replacement === null) {
        const last = cursor.line + 1 < editor.lineCount();
        realReplace(
          "",
          last ? { line: cursor.line, ch: 0 } : { line: Math.max(cursor.line - 1, 0), ch: editor.getLine(Math.max(cursor.line - 1, 0)).length },
          last ? { line: cursor.line + 1, ch: 0 } : { line: cursor.line, ch: current.length },
        );
      } else {
        realReplace(replacement, { line: cursor.line, ch: 0 }, { line: cursor.line, ch: current.length });
      }
      edits.push({ tasks: commandId });
      return true;
    },
  };
  return { executed, edits };
}

function setup(source, cursor, { withLedger = true, minute = M, path = "Daily.md" } = {}) {
  const harness = createInMemoryObsidianApp({ [path]: source });
  const editor = createTextEditor(source, cursor);
  const plugin = new TaskStatusCyclerPlugin();
  const attached = attachActiveMarkdownView(plugin, harness, editor, path);
  if (withLedger) harness.app.plugins.plugins["bob-ledger-tools"].api.taskInstants = api;
  plugin.getWitnessClock = () => ({ date: minute.slice(0, 10), minute });
  plugin.getCompletionDateString = () => D;
  return { harness, editor, plugin, view: attached.view, path };
}

async function ctrlEnter(plugin) {
  const action = registerTaskToggleVimAction(plugin);
  action({});
  await flushAsyncActions();
  await plugin.referenceMutationQueue;
  await new Promise((resolve) => setTimeout(resolve, 10));
  await flushAsyncActions();
}

// --- Pure planner -------------------------------------------------------------

function plan(nextSymbol, lines, line, lineDelta, minute = M, withApi = api) {
  return cycler.planTasksCommandInstantFollowUp({
    nextSymbol, line, lineDelta, minute, api: withApi, readLine: (at) => lines[at],
  });
}

test("the planner places closed_at on the one closed occurrence and nothing on doubt", () => {
  const done = "- [x] #task Ship it [created::2026-12-01]  [completion:: 2026-12-15] ^ship";
  const [edit] = plan("x", [done], 0, 0);
  assert.equal(edit.text, "- [x] #task Ship it [closed_at:: 2026-12-15T19:42] [created::2026-12-01]  [completion:: 2026-12-15] ^ship");
  assertClosed(edit.text, "done");
  const cancelled = "- [-] #task Ship it  [cancelled:: 2026-12-15] ^ship";
  assertClosed(plan("-", [cancelled], 0, 0)[0].text, "cancelled");
  // A close in the wrong state, two closed candidates, an unexpected
  // delta, a missing API, or a non-task line plans nothing.
  assert.deepEqual(plan("-", [done], 0, 0), []);
  assert.deepEqual(plan("x", [done, done], 0, 1), []);
  for (const delta of [-1, 2, null, undefined]) assert.deepEqual(plan("x", [done], 0, delta), [], String(delta));
  assert.deepEqual(plan("x", [done], 0, 0, M, null), []);
  assert.deepEqual(plan("x", [done], 0, 0, M, { place: api.place }), []);
  assert.deepEqual(plan("x", ["- [x] Groceries  [completion:: 2026-12-15]"], 0, 0), []);
  // Uppercase X is a Done the resolver reads too.
  assertClosed(plan("x", [done.replace("[x]", "[X]")], 0, 0)[0].text, "done");
});

test("the planner refuses a date Tasks did not write or a midnight mismatch, and drops a stale minute", () => {
  assert.deepEqual(plan("x", ["- [x] #task Ship it ^ship"], 0, 0), []);
  assert.deepEqual(plan("x", ["- [x] #task Ship it  [completion:: 2026-12-16] ^ship"], 0, 0), []);
  assert.deepEqual(plan("x", ["- [x] #task Ship it  [completion:: 2026-12-15] ^ship"], 0, 0, null), []);
  // A refused re-close never keeps the earlier close's minute; the
  // resolver's `remove` collapses the gap it leaves to one space.
  const stale = "- [x] #task Ship it [closed_at:: 2026-12-14T08:00]  [completion:: 2026-12-16] ^ship";
  const [edit] = plan("x", [stale], 0, 0);
  assert.equal(edit.text, "- [x] #task Ship it [completion:: 2026-12-16] ^ship");
  assertNoCompanion(edit.text);
});

test("reopens strip closed_at; a status change that moved lines plans nothing", () => {
  const reopened = "- [ ] #task Ship it [closed_at:: 2026-12-15T19:42] [created::2026-12-01] ^ship";
  for (const symbol of [" ", "/", "*", "?"]) {
    const line = reopened.replace("[ ]", `[${symbol}]`);
    const [edit] = plan(symbol, [line], 0, 0);
    assert.equal(edit.text, line.replace(" [closed_at:: 2026-12-15T19:42]", ""), symbol);
    assertNoCompanion(edit.text);
    assert.deepEqual(plan(symbol, [line], 0, 1), [], `${symbol} delta`);
  }
  // The landed status must be the requested one.
  assert.deepEqual(plan("/", [reopened], 0, 0), []);
  assert.deepEqual(plan(" ", ["- [ ] #task Clean ^c"], 0, 0), []);
});

test("tasksCommandInstantSpan is the smallest single edit", () => {
  assert.equal(cycler.tasksCommandInstantSpan("abc", "abc"), null);
  assert.deepEqual(cycler.tasksCommandInstantSpan("- [x] A  [c:: 1]", "- [x] A [k:: 2]  [c:: 1]"), { from: 7, to: 7, insert: " [k:: 2]" });
  assert.deepEqual(cycler.tasksCommandInstantSpan("a [k:: 2] b", "a b"), { from: 1, to: 9, insert: "" });
  assert.deepEqual(cycler.tasksCommandInstantSpan("aa", "aaa"), { from: 0, to: 0, insert: "a" });
  const tasks = "- [x] #task Ship it [created::2026-12-01]  [completion:: 2026-12-15] ^ship";
  assert.deepEqual(
    cycler.tasksCommandInstantSpan(tasks, tasks.replace(" [created", " [closed_at:: 2026-12-15T19:42] [created")),
    { from: 19, to: 19, insert: " [closed_at:: 2026-12-15T19:42]" },
  );
});

// --- Ctrl+Enter and cycling --------------------------------------------------

test("Ctrl+Enter Done adds the witnessed closed_at beside Tasks' completion as its own edit", async () => {
  const source = "- [ ] #task Ship it [created::2026-12-01] ^ship";
  const { editor, plugin } = setup(source, { line: 0, ch: 4 });
  const tasks = installTasks(plugin, editor);
  await ctrlEnter(plugin);
  const line = editor.getLine(0);
  assert.equal(line, "- [x] #task Ship it [closed_at:: 2026-12-15T19:42] [created::2026-12-01]  [completion:: 2026-12-15] ^ship");
  assertClosed(line, "done");
  assert.deepEqual(tasks.executed, [`${TASKS_PREFIX}x`]);
  // Tasks' write, then one follow-up insert right of the caret.
  const after = tasks.edits.slice(tasks.edits.findIndex((edit) => edit.tasks) + 1);
  assert.equal(after.length, 1);
  assert.equal(after[0].text, " [closed_at:: 2026-12-15T19:42]");
  assert.deepEqual(after[0].from, after[0].to);
  assert.ok(after[0].from.ch > 4, "the insert lands right of the caret");
  assert.deepEqual(editor.getCursor(), { line: 0, ch: 4 });
});

test("status cycling into Cancel writes closed_at beside Tasks' cancelled date", () => {
  const source = "- [/] #task Ship it ^ship";
  const { editor, plugin, view } = setup(source, { line: 0, ch: 4 });
  installTasks(plugin, editor);
  const status = cycler.getTaskStatusForLine(source, 0);
  assert.equal(plugin.writeCycledLocalTask(editor, view, status, "-"), true);
  assertClosed(editor.getLine(0), "cancelled");
});

test("Ctrl+Enter reopen strips closed_at before the freshness stamp", async () => {
  const source = "- [x] #task Ship it [closed_at:: 2026-12-15T19:42] [created::2026-12-01]  [completion:: 2026-12-15] ^ship";
  const { editor, plugin } = setup(source, { line: 0, ch: 4 });
  let stamped = null;
  plugin.getFreshnessStampLine = () => (line) => {
    stamped = line;
    return line;
  };
  installTasks(plugin, editor);
  await ctrlEnter(plugin);
  const line = editor.getLine(0);
  assert.equal(line, "- [ ] #task Ship it [created::2026-12-01] ^ship");
  assertNoCompanion(line);
  assert.equal(stamped, line, "the freshness stamper reads the stripped line");
});

test("without bob-ledger-tools, on another day, or with no Tasks date the Tasks bytes stand", async () => {
  const source = "- [ ] #task Ship it [created::2026-12-01] ^ship";
  const tasksBytes = "- [x] #task Ship it [created::2026-12-01]  [completion:: 2026-12-15] ^ship";
  for (const [name, options, tasksOptions, expected] of [
    ["ledger missing", { withLedger: false }, {}, tasksBytes],
    ["midnight", { minute: "2026-12-14T23:59" }, {}, tasksBytes],
    ["no done date", {}, { writeDates: false }, "- [x] #task Ship it [created::2026-12-01] ^ship"],
  ]) {
    const { editor, plugin } = setup(source, { line: 0, ch: 4 }, options);
    const tasks = installTasks(plugin, editor, tasksOptions);
    await ctrlEnter(plugin);
    assert.equal(editor.getLine(0), expected, name);
    const marker = tasks.edits.findIndex((edit) => edit.tasks);
    assert.ok(marker >= 0, name);
    assert.deepEqual(tasks.edits.slice(marker + 1), [], `${name}: only Tasks wrote`);
  }
});

// --- completeTaskAtCursor: recurrence, delete, verify, settle, finalize ------

const RECURRING = "- [ ] #task Water plants [repeat:: every day] [created:: 2026-12-14] [due:: 2026-12-16]";

function attachRealTaskRecur(harness, plugin, minute = "2026-12-16T10:35") {
  const ledgerPlugin = new LedgerToolsPlugin(harness.app);
  ledgerPlugin.app = harness.app;
  const holder = harness.app.plugins.plugins["bob-ledger-tools"];
  holder.api = holder.api || { version: 3 };
  holder.api.taskInstants = api;
  holder.api.taskRecur = LedgerToolsPlugin.helpers.createTaskRecurApi(ledgerPlugin);
  plugin.getWitnessClock = () => ({ date: minute.slice(0, 10), minute });
  plugin.getCompletionDateString = () => minute.slice(0, 10);
}

test("a recurring Done writes Bob's spawn above the closed occurrence and never runs Tasks", async () => {
  const source = ["## Tasks", "", RECURRING].join("\n");
  const { harness, editor, plugin } = setup(source, { line: 2, ch: 4 }, { minute: "2026-12-16T10:35" });
  attachRealTaskRecur(harness, plugin);
  const tasks = installTasks(plugin, editor);
  const result = await plugin.completeTaskAtCursor(editor);
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(tasks.executed.length, 0);
  const lines = editor.getValue().split(/\n/u);
  const closedAt = lines.findIndex((line) => /^- \[x\] #task Water plants/.test(line));
  const spawnAt = lines.findIndex((line) => /^- \[[ ?]\] #task Water plants/.test(line) && line.includes("[due:: 2026-12-17]"));
  assert.ok(closedAt >= 0);
  assert.ok(spawnAt >= 0 && spawnAt < closedAt, "spawn lands above the closed row");
  assertClosed(lines[closedAt], "done", "2026-12-16T10:35", "2026-12-16");
  assertNoCompanion(lines[spawnAt]);
  assert.equal(lines[spawnAt].match(/\[created::/g).length, 1, "exactly one created");
});

test("a spawn never inherits a stale closed_at; the closed occurrence gets the new minute", async () => {
  const stale = RECURRING.replace(" [repeat", " [closed_at:: 2026-12-14T08:00] [repeat");
  const { harness, editor, plugin } = setup(stale, { line: 0, ch: 4 }, { minute: "2026-12-16T10:35" });
  attachRealTaskRecur(harness, plugin);
  installTasks(plugin, editor);
  const result = await plugin.completeTaskAtCursor(editor);
  assert.equal(result.ok, true, JSON.stringify(result));
  const lines = editor.getValue().split(/\n/u);
  const spawn = lines.find((line) => /^- \[[ ?]\] #task Water plants/.test(line) && line.includes("[due:: 2026-12-17]"));
  const closed = lines.find((line) => /^- \[x\] #task Water plants/.test(line));
  assert.ok(spawn);
  assertNoCompanion(spawn);
  assertClosed(closed, "done", "2026-12-16T10:35", "2026-12-16");
});

test("an onCompletion delete writes nothing", async () => {
  const source = ["- [ ] #task Throwaway [created::2026-12-01]", "- [ ] #task Keep [closed_at:: 2026-12-14T08:00] ^keep"].join("\n");
  const { editor, plugin } = setup(source, { line: 0, ch: 4 });
  const tasks = installTasks(plugin, editor, { deleteOnCompletion: true });
  const result = await plugin.completeTaskAtCursor(editor);
  assert.equal(result.ok, false, "the verify step finds no closed row");
  assert.equal(editor.getValue(), "- [ ] #task Keep [closed_at:: 2026-12-14T08:00] ^keep");
  assert.deepEqual(tasks.edits, [{ tasks: `${TASKS_PREFIX}x` }], "only Tasks wrote");
});

function attachRealTaskSettle(harness, view) {
  const ledgerPlugin = new LedgerToolsPlugin(harness.app);
  ledgerPlugin.app = harness.app;
  harness.app.plugins.plugins["bob-ledger-tools"].api.taskSettle = ledgerPlugin.taskSettleApi();
  const leaves = [{ view }];
  harness.app.workspace.iterateAllLeaves = (visit) => leaves.forEach((leaf) => visit(leaf));
  harness.app.workspace.getLeavesOfType = (type) => (type === "markdown" ? leaves.slice() : []);
}

test("completeTaskAtCursor verifies, settles, locates, and finalizes the stamped row", async () => {
  const path = "Areas/home.md";
  const source = [
    "---", "type: [[area]]", "---", "## Tasks", "",
    "- [ ] #task Root [id:: root] ^root",
    "- [?] #task Dependent [dependsOn:: root] ^dependent",
    "- [x] #task Agree on the scope  [completion:: 2026-12-01] ^scope",
    "",
  ].join("\n");
  const { harness, editor, plugin, view } = setup(source, { line: 5, ch: 4 }, { path });
  attachRealTaskSettle(harness, view);
  installTasks(plugin, editor);
  const verified = [];
  const realVerify = plugin.verifyClosedTaskAfterTasksWrite.bind(plugin);
  plugin.verifyClosedTaskAfterTasksWrite = (...args) => {
    const out = realVerify(...args);
    verified.push(out);
    return out;
  };
  const located = [];
  const realLocate = plugin.locateSettledClosedTask.bind(plugin);
  plugin.locateSettledClosedTask = (...args) => {
    const out = realLocate(...args);
    located.push(out);
    return out;
  };
  const finalized = [];
  const realFinalize = plugin.finalizeClosedTasks.bind(plugin);
  plugin.finalizeClosedTasks = (identities, context) => {
    finalized.push({ identities, text: editor.getValue(), settled: plugin.settleTargetContents(path, editor.getValue()) });
    return realFinalize(identities, context);
  };

  const result = await plugin.completeTaskAtCursor(editor);
  await plugin.referenceMutationQueue;
  assert.equal(result.ok, true);
  assert.equal(result.lineDelta, 0);
  assert.equal(verified.length, 1);
  assertClosed(verified[0].text, "done");
  // Settle grouped the note; the locator still found the stamped row.
  assert.match(editor.getValue(), /### Done & Canceled/);
  assert.equal(located.length, 1);
  assert.ok(Number.isInteger(located[0]));
  assert.equal(editor.getLine(located[0]), verified[0].text);
  // Finalize ran with the closed identity and recovered the dependent.
  assert.equal(finalized.length, 1);
  assert.deepEqual(finalized[0].identities, [{ path, blockId: "root", taskId: "root" }]);
  assert.match(finalized[0].text, /\[closed_at:: 2026-12-15T19:42\]/);
  assert.equal(finalized[0].settled.changed, false, "finalize reads a settled note");
  assert.match(editor.getValue(), /^- \[ \] #task Dependent/m);
});

test("an idless row still verifies, settles, and locates by its stamped text", async () => {
  const source = ["## Tasks", "", "- [ ] #task First", "- [ ] #task Second"].join("\n");
  const { harness, editor, plugin, view } = setup(source, { line: 3, ch: 4 });
  attachRealTaskSettle(harness, view);
  installTasks(plugin, editor);
  const result = await plugin.completeTaskAtCursor(editor);
  assert.equal(result.ok, true);
  // The resolver re-emits the trailing run with single spaces.
  const closedText = "- [x] #task Second [closed_at:: 2026-12-15T19:42] [completion:: 2026-12-15]";
  assert.equal(editor.getLine(3), closedText);
  assertClosed(closedText, "done");
  assert.equal(plugin.locateSettledClosedTask(editor, { blockId: null, closedText, hintLine: 3 }), 3);
});

test("the Pomodoro reopen path strips closed_at through the same follow-up", () => {
  const source = "- [x] #task Focus [closed_at:: 2026-12-15T19:42]  [completion:: 2026-12-15] ^focus";
  const { editor, plugin } = setup(source, { line: 0, ch: 4 });
  installTasks(plugin, editor);
  const status = cycler.getTaskStatusForLine(source, 0);
  assert.equal(plugin.setActiveCheckboxStatus(editor, status, " "), true);
  assert.equal(editor.getLine(0), "- [ ] #task Focus ^focus");
});

test("every Tasks set-status command runs through the follow-up", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const src = path.join(__dirname, "..", "plugins", "task-status-cycler", "src");
  const callers = [];
  for (const name of fs.readdirSync(src)) {
    if (!name.endsWith(".js")) continue;
    const text = fs.readFileSync(path.join(src, name), "utf8");
    if (/this\.tryExecuteTasksCommand\(/.test(text)) callers.push(name);
  }
  assert.deepEqual(callers, ["180-plugin-editor-edits.js"]);
  const edits = fs.readFileSync(path.join(src, "180-plugin-editor-edits.js"), "utf8");
  const body = edits.slice(edits.indexOf("applyTasksCommandAndMaybeStamp(editor"));
  assert.ok(
    body.indexOf("sampleTasksCommandInstant()") < body.indexOf("this.tryExecuteTasksCommand(") &&
      body.indexOf("this.tryExecuteTasksCommand(") < body.indexOf("applyTasksCommandInstantFollowUp(") &&
      body.indexOf("applyTasksCommandInstantFollowUp(") < body.indexOf("stampFreshnessOnEditorLine(") &&
      body.indexOf("applyTasksCommandInstantFollowUp(") < body.indexOf("taskStatusCyclerNotifyGmailClose("),
    "sample before the command, follow up after it and before the freshness stamp and Gmail notice",
  );
});
