const test = require("node:test");
const assert = require("node:assert/strict");
const {
  TaskStatusCyclerPlugin,
  helpers,
  MarkdownView,
  notices,
  createInMemoryObsidianApp,
  createTextEditor,
  attachActiveMarkdownView,
  registerTaskToggleVimAction,
  flushAsyncActions,
  createCompleteAtCursorPlugin,
  installTasksCloseCommand,
} = require("./task-status-cycler-harness.cjs");
const LedgerToolsPlugin = require("../plugins/bob-ledger-tools/main.js");

test("plain Task Link in an open Pomodoro closes the task root-only and strikes the link", async () => {
  for (const symbol of [" ", "*", "/"]) {
    const daily = [
      "## Pomodoros",
      "- [ ] (**0920-0950** [t:: 30m])",
      "\t- [[Tasks#^a]]",
    ].join("\n");
    const harness = createInMemoryObsidianApp({
      "Daily.md": daily,
      "Tasks.md": `- [${symbol}] #task A ^a`,
    });
    const editor = createTextEditor(daily, { line: 2, ch: 5 });
    const plugin = new TaskStatusCyclerPlugin();
    plugin.getCompletionDateString = () => "2026-07-16";
    plugin.scheduleCenterEditorLineInView = () => {};
    attachActiveMarkdownView(plugin, harness, editor);
    const action = registerTaskToggleVimAction(plugin);

    action({});
    await flushAsyncActions();
    await plugin.referenceMutationQueue;

    assert.equal(editor.getLine(1), "- [ ] (**0920-0950** [t:: 30m])", `symbol [${symbol}]`);
    assert.equal(editor.getLine(2), "\t- ~~[[Tasks#^a]]~~", `symbol [${symbol}]`);
    assert.match(harness.getSource("Tasks.md"), /^- \[x\] #task A .*\[completion:: 2026-07-16\] \^a/m);
    assert.equal(editor.getValue().includes("- [ ] ()"), false, `symbol [${symbol}]`);
  }
});

test("marked plain Task Link drops its marker when struck under Pomodoro ancestry", async () => {
  const daily = [
    "## Pomodoros",
    "- [ ] (**0920-0950** [t:: 30m])",
    "\t- 🍅 [[Tasks#^a|A]]",
  ].join("\n");
  const harness = createInMemoryObsidianApp({
    "Daily.md": daily,
    "Tasks.md": "- [ ] #task A ^a",
  });
  const editor = createTextEditor(daily, { line: 2, ch: 6 });
  const plugin = new TaskStatusCyclerPlugin();
  plugin.getCompletionDateString = () => "2026-07-16";
  plugin.scheduleCenterEditorLineInView = () => {};
  attachActiveMarkdownView(plugin, harness, editor);
  const action = registerTaskToggleVimAction(plugin);

  action({});
  await flushAsyncActions();
  await plugin.referenceMutationQueue;

  assert.equal(editor.getLine(1), "- [ ] (**0920-0950** [t:: 30m])");
  assert.equal(editor.getLine(2), "\t- ~~[[Tasks#^a|A]]~~");
  assert.match(harness.getSource("Tasks.md"), /^- \[x\] #task A/m);
});

test("plain Pomodoro Task Link closes root-only while embedded closes recursively", async () => {
  const daily = "## Pomodoros\n- [ ] Focus\n\t- [[Tree#^root]]";
  const tree = [
    "- [ ] #task Root ^root",
    "\t- ![[#^child]]",
    "- [ ] #task Child ^child",
  ].join("\n");
  const harness = createInMemoryObsidianApp({
    "Daily.md": daily,
    "Tree.md": tree,
  });
  const editor = createTextEditor(daily, { line: 2, ch: 4 });
  const plugin = new TaskStatusCyclerPlugin();
  plugin.getCompletionDateString = () => "2026-07-16";
  plugin.scheduleCenterEditorLineInView = () => {};
  attachActiveMarkdownView(plugin, harness, editor);
  const action = registerTaskToggleVimAction(plugin);

  action({});
  await flushAsyncActions();
  await plugin.referenceMutationQueue;

  assert.equal(editor.getLine(1), "- [ ] Focus");
  assert.equal(editor.getLine(2), "\t- ~~[[Tree#^root]]~~");
  assert.match(harness.getSource("Tree.md"), /^- \[x\] #task Root/m);
  assert.match(harness.getSource("Tree.md"), /^- \[ \] #task Child \^child/m);
});

test("embedded Pomodoro Task Link still closes recursively and retires to struck form", async () => {
  const daily = "## Pomodoros\n- [ ] Focus\n\t- ![[Tree#^root]]";
  const tree = [
    "- [ ] #task Root ^root",
    "\t- ![[#^child]]",
    "- [ ] #task Child ^child",
  ].join("\n");
  const harness = createInMemoryObsidianApp({
    "Daily.md": daily,
    "Tree.md": tree,
  });
  const editor = createTextEditor(daily, { line: 2, ch: 4 });
  const plugin = new TaskStatusCyclerPlugin();
  plugin.getCompletionDateString = () => "2026-07-16";
  plugin.scheduleCenterEditorLineInView = () => {};
  attachActiveMarkdownView(plugin, harness, editor);
  const action = registerTaskToggleVimAction(plugin);

  action({});
  await flushAsyncActions();
  await plugin.referenceMutationQueue;

  assert.equal(editor.getLine(1), "- [ ] Focus");
  assert.equal(editor.getLine(2), "\t- ~~[[Tree#^root]]~~");
  assert.match(harness.getSource("Tree.md"), /^- \[x\] #task Root/m);
  assert.match(harness.getSource("Tree.md"), /^- \[x\] #task Child/m);
});

test("Ctrl+Enter toggles a struck plain Pomodoro link back to open", async () => {
  const daily = "## Pomodoros\n- [ ] Focus\n\t- ~~[[Tasks#^a]]~~";
  const harness = createInMemoryObsidianApp({
    "Daily.md": daily,
    "Tasks.md": "- [x] #task A [completion:: 2026-07-16] ^a",
  });
  const editor = createTextEditor(daily, { line: 2, ch: 6 });
  const plugin = new TaskStatusCyclerPlugin();
  plugin.scheduleCenterEditorLineInView = () => {};
  attachActiveMarkdownView(plugin, harness, editor);
  const action = registerTaskToggleVimAction(plugin);

  action({});
  await flushAsyncActions();
  await plugin.referenceMutationQueue;

  assert.match(harness.getSource("Tasks.md"), /^- \[ \] #task A \^a/m);
  assert.equal(editor.getLine(2), "\t- [[Tasks#^a]]");
  assert.equal(editor.getLine(1), "- [ ] Focus");
});

test("same-file plain Task Link closes and strikes the correct line", async () => {
  const daily = [
    "## Pomodoros",
    "- [ ] Focus",
    "\t- [[#^a]]",
    "- [ ] #task Same-file ^a",
  ].join("\n");
  const harness = createInMemoryObsidianApp({ "Daily.md": daily });
  const editor = createTextEditor(daily, { line: 2, ch: 5 });
  const plugin = new TaskStatusCyclerPlugin();
  plugin.getCompletionDateString = () => "2026-07-16";
  plugin.scheduleCenterEditorLineInView = () => {};
  attachActiveMarkdownView(plugin, harness, editor);
  const action = registerTaskToggleVimAction(plugin);

  action({});
  await flushAsyncActions();
  await plugin.referenceMutationQueue;

  assert.equal(editor.getLine(1), "- [ ] Focus");
  assert.equal(editor.getLine(2), "\t- ~~[[#^a]]~~");
  assert.match(editor.getValue(), /^- \[x\] #task Same-file .*\[completion:: 2026-07-16\] \^a/m);
});

test("cursor selects which of several Task Links closes and strikes", async () => {
  const daily = [
    "## Pomodoros",
    "- [ ] Focus",
    "\t- [[Tasks#^a|A]] and [[Tasks#^b|B]]",
  ].join("\n");
  const tasks = [
    "- [ ] #task A ^a",
    "- [ ] #task B ^b",
  ].join("\n");
  const harness = createInMemoryObsidianApp({
    "Daily.md": daily,
    "Tasks.md": tasks,
  });
  const line = "\t- [[Tasks#^a|A]] and [[Tasks#^b|B]]";
  const secondStart = line.indexOf("[[Tasks#^b");
  const editor = createTextEditor(daily, { line: 2, ch: secondStart + 3 });
  const plugin = new TaskStatusCyclerPlugin();
  plugin.getCompletionDateString = () => "2026-07-16";
  plugin.scheduleCenterEditorLineInView = () => {};
  attachActiveMarkdownView(plugin, harness, editor);
  const action = registerTaskToggleVimAction(plugin);

  action({});
  await flushAsyncActions();
  await plugin.referenceMutationQueue;

  assert.equal(editor.getLine(1), "- [ ] Focus");
  assert.equal(editor.getLine(2), "\t- [[Tasks#^a|A]] and ~~[[Tasks#^b|B]]~~");
  assert.match(harness.getSource("Tasks.md"), /^- \[ \] #task A \^a/m);
  assert.match(harness.getSource("Tasks.md"), /^- \[x\] #task B/m);
});

test("plain links to Blocked or non-task blocks still complete the Pomodoro", async () => {
  for (const targetSource of [
    "- [?] #task Blocked ^blocked",
    "- Just a bullet ^plain",
  ]) {
    const daily = [
      "## Pomodoros",
      "- [ ] Focus",
      targetSource.includes("#task")
        ? "\t- [[Tasks#^blocked|Blocked]]"
        : "\t- [[Tasks#^plain|Plain]]",
    ].join("\n");
    const blockId = targetSource.includes("#task") ? "blocked" : "plain";
    const harness = createInMemoryObsidianApp({
      "Daily.md": daily,
      "Tasks.md": targetSource,
    });
    const editor = createTextEditor(daily, { line: 2, ch: 5 });
    const plugin = new TaskStatusCyclerPlugin();
    plugin.scheduleCenterEditorLineInView = () => {};
    attachActiveMarkdownView(plugin, harness, editor);
    const action = registerTaskToggleVimAction(plugin);

    action({});
    await flushAsyncActions();
    await plugin.referenceMutationQueue;

    assert.equal(editor.getLine(1), "- [x] Focus", targetSource);
    assert.equal(harness.getSource("Tasks.md"), targetSource, targetSource);
  }
});

test("strike and unstrike helpers are idempotent, alias-preserving, and marker-aware", () => {
  const selection = { pathPart: "Tasks", blockId: "a", startIndex: 3, embedded: false };
  assert.equal(
    helpers.strikeSelectedTaskBlockLinkInLine("\t- ~~[[Tasks#^a]]~~", selection, { pomodoro: true }),
    null,
  );
  assert.equal(
    helpers.unstrikeSelectedTaskBlockLinkInLine("\t- ~~before [[Tasks#^a]] after~~", selection),
    null,
  );
  assert.equal(
    helpers.strikeSelectedTaskBlockLinkInLine("\t- [[Tasks#^a|Alias]]", selection, { pomodoro: true }),
    "\t- ~~[[Tasks#^a|Alias]]~~",
  );
  assert.equal(
    helpers.strikeSelectedTaskBlockLinkInLine("\t- 🍅 [[Tasks#^a]]", selection, { pomodoro: false }),
    "\t- 🍅 ~~[[Tasks#^a]]~~",
  );
  assert.equal(
    helpers.strikeSelectedTaskBlockLinkInLine("\t- 🍅 [[Tasks#^a]]", selection, { pomodoro: true }),
    "\t- ~~[[Tasks#^a]]~~",
  );
  const struck = helpers.strikeSelectedTaskBlockLinkInLine("\t- [[Tasks#^a|A]]", selection, { pomodoro: true });
  assert.equal(struck, "\t- ~~[[Tasks#^a|A]]~~");
  assert.equal(
    helpers.unstrikeSelectedTaskBlockLinkInLine(struck, selection),
    "\t- [[Tasks#^a|A]]",
  );
  assert.equal(
    helpers.unstrikeSelectedTaskBlockLinkInLine(struck, selection, {}),
    "\t- [[Tasks#^a|A]]",
  );
  assert.equal(
    helpers.unstrikeSelectedTaskBlockLinkInLine(
      "\t- ~~[[Tasks#^a]]~~",
      selection,
      { closedPomodoro: true },
    ),
    "\t- 🍅 [[Tasks#^a]]",
  );
  assert.equal(
    helpers.unstrikeSelectedTaskBlockLinkInLine(
      "\t- 🍅 ~~[[Tasks#^a]]~~",
      selection,
      { closedPomodoro: true },
    ),
    "\t- 🍅 [[Tasks#^a]]",
  );
  assert.equal(
    helpers.unstrikeSelectedTaskBlockLinkInLine(
      "\t- ~~[[Tasks#^a]]~~",
      selection,
      { closedPomodoro: false },
    ),
    "\t- [[Tasks#^a]]",
  );
  assert.equal(
    helpers.strikeSelectedTaskBlockLinkInLine("\t- [[Tasks#^a]]", selection, {
      keepPomodoroMarker: true,
    }),
    "\t- 🍅 ~~[[Tasks#^a]]~~",
  );
  assert.equal(
    helpers.strikeSelectedTaskBlockLinkInLine("\t- 🍅 [[Tasks#^a]]", selection, {
      keepPomodoroMarker: true,
    }),
    "\t- 🍅 ~~[[Tasks#^a]]~~",
  );
  const mentionSelection = {
    pathPart: "Tasks",
    blockId: "a",
    startIndex: "\t- Planned ".length,
    embedded: false,
  };
  assert.equal(
    helpers.strikeSelectedTaskBlockLinkInLine(
      "\t- Planned [[Tasks#^a]]!",
      mentionSelection,
      { keepPomodoroMarker: true },
    ),
    "\t- Planned ~~[[Tasks#^a]]~~!",
  );
  assert.equal(
    helpers.unstrikeSelectedTaskBlockLinkInLine(
      "\t- Planned ~~[[Tasks#^a]]~~!",
      mentionSelection,
      { closedPomodoro: true },
    ),
    "\t- Planned [[Tasks#^a]]!",
  );
});

test("completeTaskAtCursor closes each open symbol through the Tasks command", async () => {
  for (const symbol of [" ", "*", "/", "?"]) {
    const editor = createTextEditor(
      `- [${symbol}] #task Brush teeth ^chore`,
      { line: 0, ch: 4 },
    );
    const plugin = createCompleteAtCursorPlugin(editor);
    const { doneCommand, executed } = installTasksCloseCommand(plugin, editor);
    const finalized = [];
    plugin.finalizeClosedTasks = async (identities) => {
      finalized.push(identities);
      return { reopened: 0, retired: 0, recoveryFailures: [], retirementFailures: [] };
    };

    const result = await plugin.completeTaskAtCursor(editor);
    assert.deepEqual(result, { ok: true, lineDelta: 0, successorNotice: null }, symbol);
    assert.deepEqual(executed, [doneCommand], symbol);
    assert.equal(editor.getLine(0), "- [x] #task Brush teeth ^chore", symbol);
    assert.ok(!editor.getValue().includes("[fresh::"), symbol);
    assert.deepEqual(
      finalized,
      [[{ path: "gtd_daily.md", blockId: "chore" }]],
      symbol,
    );
  }
});

test("completeTaskAtCursor returns an opted-in successor jump to its walk caller", async () => {
  const editor = createTextEditor("- [ ] #task Brush teeth ^chore", { line: 0, ch: 4 });
  const plugin = createCompleteAtCursorPlugin(editor);
  installTasksCloseCommand(plugin, editor);
  const jump = { key: "Tasks.md#^next", path: "Tasks.md", blockId: "next", label: "Next task" };
  let seenContext = null;
  plugin.finalizeClosedTasks = async (_identities, context) => {
    seenContext = context;
    return { successorNotice: "Recovered tasks", jump };
  };

  const result = await plugin.completeTaskAtCursor(editor, { successorJumpTarget: "return" });
  assert.equal(seenContext.successorNoticeTarget, "return");
  assert.equal(seenContext.successorJumpTarget, "return");
  assert.deepEqual(result, {
    ok: true,
    lineDelta: 0,
    successorNotice: "Recovered tasks",
    jump,
  });
});

test("completeTaskAtCursor insert-above reports lineDelta 1 and never stamps", async () => {
  const clock = "2026-12-16T10:35";
  const editor = createTextEditor(
    "- [ ] #task Brush teeth [repeat:: every day] [due:: 2026-12-16] ^chore",
    { line: 0, ch: 4 },
  );
  const plugin = createCompleteAtCursorPlugin(editor);
  const ledgerPlugin = new LedgerToolsPlugin(plugin.app);
  ledgerPlugin.app = plugin.app;
  plugin.app.plugins = {
    plugins: {
      "bob-ledger-tools": {
        api: { version: 3, taskRecur: LedgerToolsPlugin.helpers.createTaskRecurApi(ledgerPlugin) },
      },
    },
  };
  plugin.getWitnessClock = () => ({ date: "2026-12-16", minute: clock });
  plugin.getCompletionDateString = () => "2026-12-16";
  const { executed } = installTasksCloseCommand(plugin, editor, {
    insertAbove: true,
  });
  let stampCalls = 0;
  plugin.getFreshnessStampLine = () => (line, dateText) => {
    stampCalls += 1;
    return `${line} [fresh:: ${dateText}]`;
  };
  const finalized = [];
  plugin.finalizeClosedTasks = async (identities) => {
    finalized.push(identities);
    return { reopened: 0, retired: 0, recoveryFailures: [], retirementFailures: [] };
  };

  const result = await plugin.completeTaskAtCursor(editor);
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.ok(result.lineDelta >= 1);
  assert.deepEqual(executed, []);
  assert.equal(stampCalls, 0);
  assert.match(editor.getValue(), /\[x\].*Brush teeth/);
  assert.match(editor.getValue(), /\[due:: 2026-12-17\]/);
  assert.ok(!editor.getValue().includes("[fresh::"));
  assert.deepEqual(finalized, [[{ path: "gtd_daily.md", blockId: "chore" }]]);
});

test("completeTaskAtCursor refuses closed, cancelled, and non-task lines", async () => {
  for (const [lineText, reason] of [
    ["- [x] #task Already done ^chore", "not-open"],
    ["- [-] #task Cancelled ^chore", "not-open"],
    ["- [ ] plain checkbox", "not-task"],
    ["Just a paragraph with #task in it", "not-task"],
  ]) {
    const editor = createTextEditor(lineText, { line: 0, ch: 0 });
    const plugin = createCompleteAtCursorPlugin(editor);
    const { executed } = installTasksCloseCommand(plugin, editor);
    const result = await plugin.completeTaskAtCursor(editor);
    assert.deepEqual(result, { ok: false, reason }, lineText);
    assert.deepEqual(executed, [], lineText);
    assert.equal(editor.getValue(), lineText, lineText);
  }
});

test("completeTaskAtCursor refuses a missing Tasks command with no write", async () => {
  const editor = createTextEditor("- [ ] #task Brush teeth ^chore", { line: 0, ch: 4 });
  const plugin = createCompleteAtCursorPlugin(editor);
  let wrote = false;
  const originalReplace = editor.replaceRange;
  editor.replaceRange = (...args) => {
    wrote = true;
    return originalReplace(...args);
  };
  let finalized = 0;
  plugin.finalizeClosedTasks = async () => {
    finalized += 1;
  };

  const result = await plugin.completeTaskAtCursor(editor);
  assert.deepEqual(result, { ok: false, reason: "tasks-command-missing" });
  assert.equal(wrote, false);
  assert.equal(finalized, 0);
  assert.equal(editor.getLine(0), "- [ ] #task Brush teeth ^chore");
});

test("Ctrl+Enter closes [?] with a completion date while completeTaskAtCursor still closes it", async () => {
  const lineText = "- [?] #task Brush teeth ^chore";
  const harness = createInMemoryObsidianApp({ "gtd_daily.md": lineText });
  harness.app.commands = { commands: {}, executeCommandById: () => false };
  const editor = createTextEditor(lineText, { line: 0, ch: 4 });
  const plugin = new TaskStatusCyclerPlugin();
  plugin.getCompletionDateString = () => "2026-08-07";
  const { view } = attachActiveMarkdownView(plugin, harness, editor, "gtd_daily.md");
  assert.equal(plugin.handleToggleOpenDoneCommand(true, editor, view), true);
  assert.equal(plugin.handleToggleOpenDoneCommand(false, editor, view), true);
  await flushAsyncActions();
  await plugin.referenceMutationQueue;
  assert.equal(
    editor.getLine(0),
    "- [x] #task Brush teeth  [completion:: 2026-08-07] ^chore",
  );

  const checklist = createTextEditor(lineText, { line: 0, ch: 4 });
  const completePlugin = createCompleteAtCursorPlugin(checklist);
  installTasksCloseCommand(completePlugin, checklist);
  const result = await completePlugin.completeTaskAtCursor(checklist);
  assert.deepEqual(result, { ok: true, lineDelta: 0, successorNotice: null });
  assert.equal(checklist.getLine(0), "- [x] #task Brush teeth ^chore");
});

test("completeTaskAtCursor reports not-closed when Tasks does not write [x]", async () => {
  const editor = createTextEditor("- [ ] #task Brush teeth ^chore", { line: 0, ch: 4 });
  const plugin = createCompleteAtCursorPlugin(editor);
  const doneCommand = "obsidian-tasks-plugin:set-status-symbol-to-x";
  plugin.app.commands = {
    commands: { [doneCommand]: {} },
    executeCommandById: () => true,
  };
  let finalized = 0;
  plugin.finalizeClosedTasks = async () => {
    finalized += 1;
  };

  const result = await plugin.completeTaskAtCursor(editor);
  assert.deepEqual(result, { ok: false, reason: "not-closed" });
  assert.equal(finalized, 0);
  assert.equal(editor.getLine(0), "- [ ] #task Brush teeth ^chore");
});

test("recovery api is frozen at version 3 and recovers without striking references", async () => {
  const plugin = new TaskStatusCyclerPlugin();
  plugin.addCommand = () => {};
  plugin.registerEvent = () => {};
  plugin.registerChildBulletInputListeners = () => {};
  plugin.registerPomodoroBulletToggleInputListeners = () => {};
  plugin.registerCountedTaskCycleInputListeners = () => {};
  plugin.app = {
    workspace: { on: () => ({}), onLayoutReady: () => {} },
    vault: { on: () => ({}) },
  };
  plugin.onload();

  assert.equal(plugin.api.version, 8);
  assert.equal(Object.isFrozen(plugin.api), true);
  assert.equal(typeof plugin.api.recoverBlockedDependents, "function");
  assert.equal(typeof plugin.api.completeTaskAtCursor, "function");
  assert.equal(typeof plugin.api.completeTaskLineText, "function");
  assert.equal(typeof plugin.api.finalizeClosedTasks, "function");
  assert.equal(typeof plugin.api.offerParkedSuccessors, "function");
  assert.equal(typeof plugin.api.describeOfferCloses, "function");
  assert.equal(typeof plugin.api.applyOfferCloses, "function");

  const harness = createInMemoryObsidianApp({
    "Daily.md": "## Pomodoros\n- [ ] Focus\n\t- ![[Tasks#^root]]",
    "Tasks.md": [
      "- [-] #task Root [id:: root] ^root",
      "- [?] #task Dependent [dependsOn:: root] ^dependent",
    ].join("\n"),
  });
  plugin.app = harness.app;

  assert.deepEqual(
    await plugin.api.recoverBlockedDependents([], {}),
    { reopened: 0, failures: [] },
  );

  const result = await plugin.api.recoverBlockedDependents(
    [{ path: "Tasks.md", blockId: "root" }],
    {},
  );
  assert.deepEqual(result, { reopened: 1, failures: [] });
  assert.match(harness.getSource("Tasks.md"), /^- \[ \] #task Dependent .* \^dependent/m);
  assert.match(harness.getSource("Tasks.md"), /^- \[-\] #task Root \[id:: root\] \^root/m);
  assert.equal(
    harness.getSource("Daily.md"),
    "## Pomodoros\n- [ ] Focus\n\t- ![[Tasks#^root]]",
  );
});

test("recovery api never throws and reports failures", async () => {
  const plugin = new TaskStatusCyclerPlugin();
  plugin.referenceMutationQueue = Promise.resolve();
  plugin.recoverBlockedDependentsNow = async () => {
    throw new Error("vault unavailable");
  };
  const result = await plugin.recoverBlockedDependents(
    [{ path: "Tasks.md", blockId: "root" }],
    {},
  );
  assert.deepEqual(result, { reopened: 0, failures: ["vault unavailable"] });
});

test("future-scheduled dependents stay Blocked on the planner, api, and close paths", async () => {
  const documents = [
    {
      path: "Tasks.md",
      text: [
        "- [x] #task Root [id:: root] ^root",
        "- [?] #task Future bracket [dependsOn:: root] [scheduled:: 2026-10-05] ^future-bracket",
        "- [?] #task Future paren [dependsOn:: root] (scheduled:: 2026-10-05) ^future-paren",
        "- [?] #task Today [dependsOn:: root] [scheduled:: 2026-09-30] ^today",
        "- [?] #task Past [dependsOn:: root] [scheduled:: 2026-09-01] ^past",
        "- [?] #task Plain [dependsOn:: root] ^plain",
      ].join("\n"),
    },
  ];
  const plan = helpers.buildBlockedDependentRecoveryPlan(
    documents,
    [{ path: "Tasks.md", blockId: "root" }],
    { today: "2026-09-30" },
  );
  assert.deepEqual(
    plan.edits.map((edit) => edit.sourceLineText.match(/\^([^ ]+)$/)[1]).sort(),
    ["past", "plain", "today"],
  );

  const defaulted = helpers.buildBlockedDependentRecoveryPlan(documents, [
    { path: "Tasks.md", blockId: "root" },
  ]);
  assert.ok(Array.isArray(defaulted.edits));

  const harness = createInMemoryObsidianApp({
    "Tasks.md": [
      "- [x] #task Root [id:: root] ^root",
      "- [?] #task Future [dependsOn:: root] [scheduled:: 2026-10-05] ^future",
      "- [?] #task Plain [dependsOn:: root] ^plain",
    ].join("\n"),
  });
  const plugin = new TaskStatusCyclerPlugin();
  plugin.app = harness.app;
  plugin.getScheduleLogDateString = () => "2026-09-30";

  const apiResult = await plugin.recoverBlockedDependentsNow(
    [{ path: "Tasks.md", blockId: "root" }],
    {},
  );
  assert.equal(apiResult.reopened, 1);
  assert.match(harness.getSource("Tasks.md"), /^- \[\?\] #task Future/m);
  assert.match(harness.getSource("Tasks.md"), /^- \[ \] #task Plain .* \^plain/m);

  const closeHarness = createInMemoryObsidianApp({
    "Tasks.md": [
      "- [x] #task Root [id:: root] ^root",
      "- [?] #task Future [dependsOn:: root] [scheduled:: 2026-10-05] ^future",
      "- [?] #task Plain [dependsOn:: root] ^plain",
    ].join("\n"),
  });
  const closePlugin = new TaskStatusCyclerPlugin();
  closePlugin.app = closeHarness.app;
  closePlugin.getScheduleLogDateString = () => "2026-09-30";
  const finalized = await closePlugin.finalizeClosedTasks(
    [{ path: "Tasks.md", blockId: "root" }],
    {},
  );
  // One gated plan recovers Plain to its derived rank, so the reopened
  // count propagates from that same plan instead of a legacy second scan.
  // SO15: no day/section/open entry → no_destination (not_planned_today retired).
  assert.equal(finalized.reopened, 1);
  assert.equal(finalized.successors.unblocked.length, 1);
  assert.equal(
    finalized.successors.unblocked[0].not_linked,
    "no_destination",
  );
  assert.match(closeHarness.getSource("Tasks.md"), /^- \[\?\] #task Future/m);
  assert.match(closeHarness.getSource("Tasks.md"), /^- \[ \] #task Plain .* \^plain/m);
});

test("Task Link Ctrl+Enter strikes the link before landing the jump", async () => {
  const daily = [
    "## Pomodoros",
    "- [ ] (**0920-0950** [t:: 30m])",
    "\t- [[Tasks#^a]]",
  ].join("\n");
  const harness = createInMemoryObsidianApp({
    "Daily.md": daily,
    "Tasks.md": "- [ ] #task A ^a",
  });
  const editor = createTextEditor(daily, { line: 2, ch: 5 });
  const plugin = new TaskStatusCyclerPlugin();
  plugin.getCompletionDateString = () => "2026-07-16";
  plugin.scheduleCenterEditorLineInView = () => {};
  attachActiveMarkdownView(plugin, harness, editor, "Daily.md");
  const order = [];
  const jump = { key: "Tasks.md#^b", path: "Tasks.md", blockId: "b", label: "B" };
  plugin.finalizeClosedTasks = async (identities, context) => {
    order.push("finalize");
    assert.equal(context.successorJumpTarget, "return");
    assert.ok(context.successorJumpBox && typeof context.successorJumpBox === "object");
    assert.ok(
      context.successorJumpReceipt !== "follow",
      "non-walk Task Link close owns the ↗ receipt",
    );
    context.successorJumpBox.jump = jump;
    return { successorNotice: "notice", jump };
  };
  const realStrike = plugin.strikeActiveSelectedTaskBlockLink.bind(plugin);
  plugin.strikeActiveSelectedTaskBlockLink = async (...args) => {
    order.push("strike");
    return realStrike(...args);
  };
  plugin.landSuccessorJump = async (model, context) => {
    order.push("land");
    assert.deepEqual(model, { jump });
    assert.ok(!context.successorJumpTarget || context.successorJumpTarget !== "return");
    return jump;
  };
  plugin.resolveTranscludedBlockTarget = async () => ({
    file: { path: "Tasks.md" },
    blockId: "a",
    taskStatus: { symbol: " ", lineText: "- [ ] #task A ^a" },
  });
  plugin.replaceResolvedTranscludedTaskLine = async () => true;

  const result = await plugin.handleActiveTaskBlockLinkOpenDone(
    editor,
    { path: "Daily.md" },
  );
  assert.deepEqual(order, ["finalize", "strike", "land"]);
  assert.deepEqual(result.jump, jump);
  assert.equal(result.resolved, true);
});

test("Task Link Ctrl+Enter with a walk return never self-lands", async () => {
  const harness = createInMemoryObsidianApp({
    "Daily.md": "## Pomodoros\n- [ ] Focus\n\t- [[Tasks#^a]]",
    "Tasks.md": "- [ ] #task A ^a",
  });
  const editor = createTextEditor("## Pomodoros\n- [ ] Focus\n\t- [[Tasks#^a]]", { line: 2, ch: 5 });
  const plugin = new TaskStatusCyclerPlugin();
  attachActiveMarkdownView(plugin, harness, editor, "Daily.md");
  const jump = { key: "Tasks.md#^b", path: "Tasks.md", blockId: "b", label: "B" };
  const box = {};
  let landed = 0;
  plugin.finalizeClosedTasks = async (_identities, context) => {
    assert.equal(context.successorJumpTarget, "return");
    context.successorJumpBox.jump = jump;
    return { successorNotice: "notice", jump };
  };
  plugin.strikeActiveSelectedTaskBlockLink = async () => true;
  plugin.landSuccessorJump = async () => { landed += 1; return null; };
  plugin.resolveTranscludedBlockTarget = async () => ({
    file: { path: "Tasks.md" },
    blockId: "a",
    taskStatus: { symbol: " ", lineText: "- [ ] #task A ^a" },
  });
  plugin.replaceResolvedTranscludedTaskLine = async () => true;

  const result = await plugin.handleActiveTaskBlockLinkOpenDone(
    editor,
    { path: "Daily.md" },
    { successorJumpTarget: "return", successorJumpBox: box },
  );
  assert.deepEqual(box.jump, jump);
  assert.deepEqual(result.jump, jump);
  assert.equal(landed, 0);
});

test("Ctrl+Enter on a Task Link to a Cancelled task leaves the Pomodoro open", async () => {
  notices.length = 0;
  const daily = [
    "## Pomodoros",
    "- [ ] (**0920-0950** [t:: 30m])",
    "\t- [[Tasks#^a]]",
  ].join("\n");
  const harness = createInMemoryObsidianApp({
    "Daily.md": daily,
    "Tasks.md": "- [-] #task A ^a",
  });
  const editor = createTextEditor(daily, { line: 2, ch: 5 });
  const plugin = new TaskStatusCyclerPlugin();
  plugin.getCompletionDateString = () => "2026-07-16";
  plugin.scheduleCenterEditorLineInView = () => {};
  attachActiveMarkdownView(plugin, harness, editor);
  const action = registerTaskToggleVimAction(plugin);

  action({});
  await flushAsyncActions();
  await plugin.referenceMutationQueue;

  assert.equal(editor.getLine(1), "- [ ] (**0920-0950** [t:: 30m])");
  assert.equal(editor.getLine(2), "\t- [[Tasks#^a]]");
  assert.equal(editor.getValue(), daily);
  assert.equal(harness.getSource("Tasks.md"), "- [-] #task A ^a");
  assert.match(notices.at(-1), /Task is cancelled; reopen it with ⌥\] first/);

  assert.deepEqual(
    await plugin.handleActiveTaskBlockLinkOpenDone(
      editor,
      harness.app.vault.getAbstractFileByPath("Daily.md"),
    ),
    { resolved: true, changed: false },
  );
  assert.equal(editor.getValue(), daily);
});

