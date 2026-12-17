const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const {
  notices,
  NavigationHotkeysPlugin,
  helpers,
  TestEditor,
  TransactionEditor,
  compatibleTasksSettings,
  createBulletPropertyPickerHarness,
  createFragmentNode,
  findFragmentNode,
  collectFragmentNodes,
  runCardAction,
  buildScheduleReasonConfig,
  createLinkPickerHarness,
} = require("./navigation-hotkeys-harness.cjs");

function cancelRowIndex(picker) {
  return picker.propertyItems.findIndex((item) => item.kind === "cancel-task");
}

// Complete the cancel reason-stage prompt through the same openItemAtIndex
// entry point production code uses. The test harness never calls onOpen(), so
// resultsEl stays unset and renderAll() never refreshes visibleItems; refresh
// it manually here the way renderResults() would.
async function confirmCancelReasonStage(picker, reasonText = "") {
  assert.equal(picker.stage, "cancel-reason");
  picker.inputEl = { value: reasonText };
  picker.visibleItems = picker.getFilteredItems();
  return await picker.openItemAtIndex(0);
}

function openCancelReasonStage(harnessOptions = {}, openOptions = {}) {
  const harness = createBulletPropertyPickerHarness({
    config: buildScheduleReasonConfig(),
    baseDate: new Date(2026, 7, 3),
    now: new Date(2026, 7, 3, 14, 32),
    ...harnessOptions,
  });
  assert.equal(harness.open(openOptions), true);
  return harness;
}

test("getCancelTaskRowTitle names single, counted, and link sessions", () => {
  assert.equal(
    helpers.getCancelTaskRowTitle({ kind: "task", openCount: 1, count: 1 }),
    "Cancel task",
  );
  assert.equal(
    helpers.getCancelTaskRowTitle({ kind: "task", openCount: 3, count: 3 }),
    "Cancel 3 tasks",
  );
  assert.equal(
    helpers.getCancelTaskRowTitle({ kind: "link", openCount: 1, count: 1 }),
    "Cancel linked task",
  );
  assert.equal(
    helpers.getCancelTaskRowTitle({ kind: "link", openCount: 2, count: 2 }),
    "Cancel 2 linked tasks",
  );
  assert.equal(
    helpers.getCancelTaskRowTitle({ skipStop: true, kind: "task", openCount: 1 }),
    "Skip or stop",
  );
});

test("getCancelReasonHints labels Enter per state and Esc as Keep open", () => {
  assert.deepEqual(helpers.getCancelReasonHints({ empty: true, count: 1 }), [
    { keys: ["↵"], label: "Cancel task" },
    { keys: ["esc"], label: "Keep open" },
  ]);
  assert.deepEqual(helpers.getCancelReasonHints({ empty: true, count: 3 }), [
    { keys: ["↵"], label: "Cancel tasks" },
    { keys: ["esc"], label: "Keep open" },
  ]);
  assert.deepEqual(
    helpers.getCancelReasonHints({ empty: true, fallback: true }),
    [
      { keys: ["↵"], label: "Cancel & log 🤷" },
      { keys: ["esc"], label: "Keep open" },
    ],
  );
  assert.deepEqual(helpers.getCancelReasonHints({ empty: false }), [
    { keys: ["↵"], label: "Cancel & log reason" },
    { keys: ["esc"], label: "Keep open" },
  ]);
});

test("the Cancel property item and the card's cancel row describe an open task", () => {
  const harness = openCancelReasonStage({
    content: "- [ ] #task Ship it [priority:: high] ^ship",
  });
  const picker = harness.plugin.activeBulletPropertyPicker;
  assert.ok(picker.propertyItems.length > 1);
  const index = cancelRowIndex(picker);
  assert.notEqual(index, -1);
  assert.equal(index, picker.propertyItems.length - 1);
  const item = picker.propertyItems[index];
  assert.equal(item.property.name, "cancel");
  assert.equal(item.title, "Cancel task");
  assert.equal(item.detail, "Ready → Cancelled · asks why");
  assert.equal(item.recurring, false);
  // The card owns the surface: its cancel row is enabled and no list opens.
  assert.equal(picker.stage, "task-card");
  const row = picker.taskCardModel.rows.find((entry) => entry.id === "cancel");
  assert.equal(row.enabled, true);
  assert.equal(picker.taskCardSelectedRowId, "schedule");
  picker.close();
  harness.plugin.activeBulletPropertyPicker = null;
});

test("Cancel row hides on closed tasks, plain bullets, and all-closed sessions", () => {
  for (const content of [
    "- [x] #task Done ^done",
    "- [-] #task Cancelled ^cancelled",
    "- just a bullet",
  ]) {
    const harness = openCancelReasonStage({ content });
    const picker = harness.plugin.activeBulletPropertyPicker;
    assert.equal(
      cancelRowIndex(picker),
      -1,
      content,
    );
    picker.close();
    harness.plugin.activeBulletPropertyPicker = null;
  }

  const counted = openCancelReasonStage(
    { content: "- [x] #task One ^one\n- [x] #task Two ^two" },
    { countExplicit: true, additionalTaskCount: 1 },
  );
  assert.equal(
    cancelRowIndex(counted.plugin.activeBulletPropertyPicker),
    -1,
  );
  counted.plugin.activeBulletPropertyPicker.close();
  counted.plugin.activeBulletPropertyPicker = null;
});

test("Cancel row reports skipped closed targets in a counted session", () => {
  const harness = openCancelReasonStage(
    {
      content:
        "- [ ] #task One ^one\n- [ ] #task Two ^two\n- [x] #task Done ^done",
    },
    { countExplicit: true, additionalTaskCount: 2 },
  );
  const picker = harness.plugin.activeBulletPropertyPicker;
  const index = cancelRowIndex(picker);
  assert.notEqual(index, -1);
  assert.equal(index, picker.propertyItems.length - 1);
  assert.equal(picker.propertyItems[index].title, "Cancel 2 tasks");
  assert.equal(
    picker.propertyItems[index].detail,
    "2 tasks → Cancelled · 1 already closed",
  );
  picker.close();
  harness.plugin.activeBulletPropertyPicker = null;
});

test("the card opens Skip or stop on a single recurring task", async () => {
  notices.length = 0;
  const harness = openCancelReasonStage({
    content: "- [ ] #task Ship it 🔁 ^ship",
  });
  const picker = harness.plugin.activeBulletPropertyPicker;
  const index = cancelRowIndex(picker);
  assert.notEqual(index, -1);
  assert.equal(picker.propertyItems[index].title, "Skip or stop");
  assert.equal(
    picker.propertyItems[index].detail,
    "Skip this occurrence · or stop repeating",
  );
  assert.equal(picker.propertyItems[index].skipStop, true);
  const row = picker.taskCardModel.rows.find((entry) => entry.id === "cancel");
  assert.equal(row.enabled, true);
  const handled = await picker.dispatchTaskCardIntent(
    helpers.resolveTaskCardKey(picker.taskCardModel, { key: "x" }),
  );
  assert.equal(handled, false);
  assert.equal(picker.stage, "skip-stop");
  picker.inputEl = { value: "" };
  picker.visibleItems = picker.getFilteredItems();
  assert.equal(picker.visibleItems.length, 2);
  assert.equal(picker.visibleItems[0].closeKind, "skip");
  assert.equal(picker.visibleItems[1].closeKind, "stop");
  assert.deepEqual(helpers.getSkipStopHints({ kind: "skip", empty: true }), [
    { keys: ["↵"], label: "Skip this occurrence" },
    { keys: ["esc"], label: "Keep repeating" },
  ]);
  assert.deepEqual(helpers.getSkipStopHints({ kind: "stop", empty: false }), [
    { keys: ["↵"], label: "Stop & log reason" },
    { keys: ["esc"], label: "Keep repeating" },
  ]);
  assert.equal(
    harness.editor.content,
    "- [ ] #task Ship it 🔁 ^ship",
  );
  picker.close();
  harness.plugin.activeBulletPropertyPicker = null;
});

test("Skip this occurrence commits through taskRecur.commitClose", async () => {
  notices.length = 0;
  const commits = [];
  const harness = openCancelReasonStage({
    content: "- [ ] #task Ship it [repeat:: every week] ^ship",
  });
  const picker = harness.plugin.activeBulletPropertyPicker;
  const taskRecur = {
    version: 1,
    planClose: () => ({ ok: true, postimage: "" }),
    commitClose: async (request) => {
      commits.push(request);
      return { ok: true, notice: "Skipped Dec 17 · next Dec 24", swallowed: false };
    },
  };
  harness.plugin.app = {
    vault: {
      getAbstractFileByPath: (path) => ({ path }),
    },
    plugins: {
      plugins: {
        "bob-ledger-tools": { api: { taskRecur } },
        "task-status-cycler": {
          api: {
            version: 3,
            completeTaskLineText: () => ({ ok: true, unchanged: false, lineText: "" }),
            finalizeClosedTasks: async () => ({}),
          },
        },
      },
    },
  };
  picker.showSkipStopStage(picker.propertyItems[cancelRowIndex(picker)]);
  picker.inputEl = { value: "on vacation" };
  picker.visibleItems = picker.getFilteredItems();
  await picker.openItemAtIndex(0);
  assert.equal(commits.length, 1);
  assert.equal(commits[0].kind.type, "skip");
  assert.equal(commits[0].kind.reason, "on vacation");
  assert.ok(notices.some((entry) => /Skipped/.test(entry)));
});

test("Stop repeating commits through taskRecur.commitClose", async () => {
  notices.length = 0;
  const commits = [];
  const harness = openCancelReasonStage({
    content: "- [ ] #task Ship it [repeat:: every week] ^ship",
  });
  const picker = harness.plugin.activeBulletPropertyPicker;
  const taskRecur = {
    version: 1,
    planClose: () => ({ ok: true, postimage: "" }),
    commitClose: async (request) => {
      commits.push(request);
      return { ok: true, notice: "Stopped repeating · Dec 17 was the last", swallowed: false };
    },
  };
  harness.plugin.app = {
    vault: {
      getAbstractFileByPath: (path) => ({ path }),
    },
    plugins: {
      plugins: {
        "bob-ledger-tools": { api: { taskRecur } },
        "task-status-cycler": {
          api: {
            version: 3,
            completeTaskLineText: () => ({ ok: true, unchanged: false, lineText: "" }),
            finalizeClosedTasks: async () => ({}),
          },
        },
      },
    },
  };
  picker.showSkipStopStage(picker.propertyItems[cancelRowIndex(picker)]);
  picker.inputEl = { value: "" };
  picker.visibleItems = picker.getFilteredItems();
  await picker.openItemAtIndex(1);
  assert.equal(commits.length, 1);
  assert.equal(commits[0].kind, "stop");
  assert.ok(notices.some((entry) => /Stopped repeating/.test(entry)));
});

test("a counted recurring batch keeps cancel disabled and names the Task Card", () => {
  const harness = openCancelReasonStage(
    {
      content:
        "- [ ] #task One [repeat:: every week] ^one\n- [ ] #task Two ^two",
    },
    { countExplicit: true, additionalTaskCount: 1 },
  );
  const picker = harness.plugin.activeBulletPropertyPicker;
  const index = cancelRowIndex(picker);
  assert.notEqual(index, -1);
  assert.equal(picker.propertyItems[index].skipStop, false);
  assert.equal(
    picker.propertyItems[index].detail,
    "recurring · skip or stop from the Task Card",
  );
  const row = picker.taskCardModel.rows.find((entry) => entry.id === "cancel");
  assert.equal(row.enabled, false);
  assert.equal(
    row.unavailableReason,
    "Repeats — skip or stop it from the Task Card (Ctrl+Shift+P x)",
  );
  picker.close();
  harness.plugin.activeBulletPropertyPicker = null;
});

test("cancel reason stage previews the typed, empty, fallback, and :: cases", () => {
  const config = buildScheduleReasonConfig();
  const lineText = "- [ ] #task Ship it [priority:: high] ^ship";
  const editor = new TestEditor(lineText);
  const picker = new helpers.BulletPropertyPickerModal(
    {},
    {},
    editor,
    { line: 0, ch: 0 },
    lineText,
    config,
    { filePath: "Tasks.md", baseDate: new Date(2026, 7, 3) },
  );
  picker.showCancelReasonStage({
    title: "Cancel task",
    cancelKind: "task",
    openCount: 1,
    fromStatus: "Next",
  });
  assert.equal(picker.stage, "cancel-reason");
  assert.equal(
    picker.getCancelReasonSubtitle(),
    "Next → Cancelled · Mon 2026-08-03 · nothing written yet",
  );

  picker.inputEl = { value: "Superseded by [[other]]" };
  const [typed] = picker.getFilteredItems();
  assert.equal(typed.kind, "cancel-reason-preview");
  assert.equal(typed.empty, false);
  assert.equal(typed.fallback, false);
  assert.equal(typed.reason, "Superseded by [[other]]");
  assert.equal(
    helpers.formatCancelLogEntryText({ stamp: "2026-08-03 14:32", reason: typed.reason }),
    "*2026-08-03 14:32* — Superseded by [[other]]",
  );

  picker.inputEl = { value: "" };
  const [empty] = picker.getFilteredItems();
  assert.equal(empty.empty, true);
  assert.equal(empty.fallback, false);

  picker.inputEl = { value: "blocked:: x" };
  const [warning] = picker.getFilteredItems();
  assert.equal(warning.empty, false);
  assert.equal(warning.hasInlineField, true);

  // A task that already keeps a log falls back on an empty reason.
  const loggedLines = [
    "- [ ] #task Ship it ^ship",
    "  - ❌ **CANCEL LOG**",
    "    - *2026-08-01* — first reason",
  ];
  const loggedEditor = new TestEditor(loggedLines.join("\n"));
  const loggedPicker = new helpers.BulletPropertyPickerModal(
    {},
    {},
    loggedEditor,
    { line: 0, ch: 0 },
    loggedLines[0],
    config,
    { filePath: "Tasks.md", baseDate: new Date(2026, 7, 3) },
  );
  loggedPicker.showCancelReasonStage({
    title: "Cancel task",
    cancelKind: "task",
    openCount: 1,
    fromStatus: "Ready",
  });
  loggedPicker.inputEl = { value: "" };
  const [fallback] = loggedPicker.getFilteredItems();
  assert.equal(fallback.empty, true);
  assert.equal(fallback.fallback, true);
});

test("cancel reason footer flips between plain, log, and fallback labels", () => {
  const config = buildScheduleReasonConfig();
  const lineText = "- [ ] #task Ship it ^ship";
  const editor = new TestEditor(lineText);
  const picker = new helpers.BulletPropertyPickerModal(
    {},
    {},
    editor,
    { line: 0, ch: 0 },
    lineText,
    config,
    { filePath: "Tasks.md", baseDate: new Date(2026, 7, 3) },
  );
  picker.showCancelReasonStage({
    title: "Cancel task",
    cancelKind: "task",
    openCount: 1,
    fromStatus: "Ready",
  });
  // renderResults() drives real DOM rendering through the base class; stub it
  // out here so only this subclass override's post-super.renderResults()
  // footer-hint logic (the thing under test) actually runs.
  const originalRenderResults =
    helpers.FilteredPickerModal.prototype.renderResults;
  helpers.FilteredPickerModal.prototype.renderResults = function stubbedRenderResults() {
    this.visibleItems = this.getFilteredItems();
  };
  try {
    picker.inputEl = { value: "" };
    picker.renderResults();
    assert.deepEqual(picker.footerHints, [
      { keys: ["↵"], label: "Cancel task" },
      { keys: ["esc"], label: "Keep open" },
    ]);
    picker.inputEl = { value: "obsolete" };
    picker.renderResults();
    assert.deepEqual(picker.footerHints, [
      { keys: ["↵"], label: "Cancel & log reason" },
      { keys: ["esc"], label: "Keep open" },
    ]);
  } finally {
    helpers.FilteredPickerModal.prototype.renderResults = originalRenderResults;
  }
});

test("Esc from the cancel reason stage writes nothing", async () => {
  notices.length = 0;
  const harness = openCancelReasonStage({
    content: "- [ ] #task Ship it ^ship",
  });
  const picker = harness.plugin.activeBulletPropertyPicker;
  await runCardAction(picker, "cancel");
  assert.equal(picker.stage, "cancel-reason");
  picker.close();
  harness.plugin.activeBulletPropertyPicker = null;
  assert.equal(harness.editor.content, "- [ ] #task Ship it ^ship");
  assert.equal(notices.length, 0);
});

test("single cancel writes [-], stamp, and first-child log in one transaction", async () => {
  notices.length = 0;
  const harness = openCancelReasonStage({
    content: "- [ ] #task Ship it [priority:: high] ^ship",
  });
  const picker = harness.plugin.activeBulletPropertyPicker;
  await runCardAction(picker, "cancel");
  await confirmCancelReasonStage(picker, "Superseded by [[other]]");
  assert.deepEqual(harness.editor.content.split("\n"), [
    "- [-] #task Ship it [priority:: high] [cancelled:: 2026-08-03] ^ship",
    "\t- ❌ **CANCEL LOG**",
    "\t\t- *2026-08-03 14:32* — Superseded by [[other]]",
  ]);
  assert.equal(harness.editor.transactions.length, 1);
  assert.equal(harness.editor.cursor.line, 0);
  assert.match(
    notices.at(-1),
    /Cancelled task · “Superseded by \[\[other\]\]”/,
  );
});

test("empty reason writes no log unless one already exists", async () => {
  notices.length = 0;
  const plain = openCancelReasonStage({
    content: "- [ ] #task Ship it ^ship",
  });
  await runCardAction(plain.plugin.activeBulletPropertyPicker, "cancel");
  await confirmCancelReasonStage(plain.plugin.activeBulletPropertyPicker, "");
  assert.equal(
    plain.editor.content,
    "- [-] #task Ship it [cancelled:: 2026-08-03] ^ship",
  );
  assert.doesNotMatch(plain.editor.content, /CANCEL LOG/);
  assert.match(notices.at(-1), /^Cancelled task$/);

  notices.length = 0;
  const logged = openCancelReasonStage({
    content: [
      "- [ ] #task Ship it ^ship",
      "  - ❌ **CANCEL LOG**",
      "    - *2026-08-01* — first reason",
    ].join("\n"),
  });
  await runCardAction(logged.plugin.activeBulletPropertyPicker, "cancel");
  await confirmCancelReasonStage(logged.plugin.activeBulletPropertyPicker, "");
  assert.deepEqual(logged.editor.content.split("\n"), [
    "- [-] #task Ship it [cancelled:: 2026-08-03] ^ship",
    "  - ❌ **CANCEL LOG**",
    "    - *2026-08-03 14:32* — 🤷 no reason given",
    "    - *2026-08-01* — first reason",
  ]);
  assert.match(notices.at(-1), /🤷 no reason given · logged/);
});

test("stale single preimage refuses with nothing written", async () => {
  notices.length = 0;
  const harness = openCancelReasonStage({
    content: "- [ ] #task Ship it ^ship",
  });
  const picker = harness.plugin.activeBulletPropertyPicker;
  await runCardAction(picker, "cancel");
  harness.editor.content = "- [ ] #task Ship it, edited ^ship";
  await confirmCancelReasonStage(picker, "too late");
  assert.match(
    notices.at(-1),
    /Current task changed while the picker was open; no tasks were updated/,
  );
  assert.equal(
    harness.editor.content,
    "- [ ] #task Ship it, edited ^ship",
  );
  // The modal stays open on the reason stage after a refused confirm.
  assert.equal(picker.stage, "cancel-reason");
  picker.close();
  harness.plugin.activeBulletPropertyPicker = null;
});

test("cancel writes [-] with no NOW chip", async () => {
  notices.length = 0;
  const harness = openCancelReasonStage({
    content: "- [*] #task Ship it ^ship",
  });
  const picker = harness.plugin.activeBulletPropertyPicker;
  await runCardAction(picker, "cancel");
  await confirmCancelReasonStage(picker, "obsolete");
  assert.match(harness.editor.content, /\[-]/);
  assert.match(notices.at(-1), /Cancelled task/);
  assert.doesNotMatch(notices.at(-1), /NOW/);
});

test("TSC recovery runs with cancelled identities; a missing API still succeeds", async () => {
  const calls = [];
  const withApi = openCancelReasonStage({
    content: "- [ ] #task Ship it [id:: Tasks/ship] ^ship",
    app: {
      plugins: {
        plugins: {
          "task-status-cycler": {
            api: {
              version: 1,
              recoverBlockedDependents: async (identities, context) => {
                calls.push({ identities, context });
                return { reopened: 1, failures: [] };
              },
            },
          },
        },
      },
    },
  });
  notices.length = 0;
  await runCardAction(withApi.plugin.activeBulletPropertyPicker, "cancel");
  await confirmCancelReasonStage(
    withApi.plugin.activeBulletPropertyPicker,
    "obsolete",
  );
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].identities, [
    { path: "Tasks.md", blockId: "ship", taskId: "Tasks/ship" },
  ]);
  assert.match(notices.at(-1), /unblocked 1 dependent/);

  notices.length = 0;
  const withoutApi = openCancelReasonStage({
    content: "- [ ] #task Ship it ^ship",
  });
  await runCardAction(withoutApi.plugin.activeBulletPropertyPicker, "cancel");
  await confirmCancelReasonStage(
    withoutApi.plugin.activeBulletPropertyPicker,
    "obsolete",
  );
  assert.match(withoutApi.editor.content, /\[-]/);
  assert.doesNotMatch(notices.at(-1), /unblocked/);
});

test("a throwing TSC API is skipped silently with no chip", async () => {
  notices.length = 0;
  const harness = openCancelReasonStage({
    content: "- [ ] #task Ship it ^ship",
    app: {
      plugins: {
        plugins: {
          "task-status-cycler": {
            api: {
              version: 1,
              recoverBlockedDependents: async () => {
                throw new Error("queue busy");
              },
            },
          },
        },
      },
    },
  });
  await runCardAction(harness.plugin.activeBulletPropertyPicker, "cancel");
  await confirmCancelReasonStage(
    harness.plugin.activeBulletPropertyPicker,
    "obsolete",
  );
  assert.match(harness.editor.content, /\[-]/);
  assert.doesNotMatch(notices.at(-1), /unblocked/);
});

test("counted cancel skips closed targets and reports them", async () => {
  notices.length = 0;
  const harness = openCancelReasonStage(
    {
      content:
        "- [ ] #task One ^one\n- [ ] #task Two ^two\n- [x] #task Done ^done",
    },
    { countExplicit: true, additionalTaskCount: 2 },
  );
  const picker = harness.plugin.activeBulletPropertyPicker;
  await runCardAction(picker, "cancel");
  assert.equal(picker.getCancelReasonSubtitle(), "2 tasks → Cancelled · Mon 2026-08-03 · nothing written yet");
  await confirmCancelReasonStage(picker, "obsolete");
  assert.deepEqual(harness.editor.content.split("\n"), [
    "- [-] #task One [cancelled:: 2026-08-03] ^one",
    "\t- ❌ **CANCEL LOG**",
    "\t\t- *2026-08-03 14:32* — obsolete",
    "- [-] #task Two [cancelled:: 2026-08-03] ^two",
    "\t- ❌ **CANCEL LOG**",
    "\t\t- *2026-08-03 14:32* — obsolete",
    "- [x] #task Done ^done",
  ]);
  assert.match(notices.at(-1), /Cancelled 2 tasks · “obsolete”/);
  assert.match(notices.at(-1), /skipped 1 closed/);
});

test("same-file cancel folds today's Pomodoro prune into one transaction", async () => {
  notices.length = 0;
  const today = new Date();
  today.setHours(14, 32, 0, 0);
  const year = String(today.getFullYear()).padStart(4, "0");
  const month = String(today.getMonth() + 1).padStart(2, "0");
  const day = String(today.getDate()).padStart(2, "0");
  const dateText = `${year}-${month}-${day}`;
  const stampText = `${dateText} 14:32`;
  const dailyPath = `${year}/${year}${month}${day}.md`;
  const content = [
    "## Pomodoros",
    "",
    "- [ ] Current (0900-0930)",
    "  - [[#^ship]]",
    "",
    "## Snoozed",
    "",
    "- **1530** [[#^ship]]",
    "  - keep this note",
    "",
    "## Later",
    "keep outside the cleaned sections",
    "",
    "- [ ] #task Ship it ^ship",
  ].join("\n");
  const editor = new TransactionEditor(content, { line: 13, ch: 0 });
  const dailyFile = { path: dailyPath, basename: `${year}${month}${day}`, extension: "md" };
  const plugin = new NavigationHotkeysPlugin();
  plugin.app = {
    plugins: { plugins: {} },
    workspace: { getLeavesOfType: () => [] },
    vault: {
      getMarkdownFiles: () => [dailyFile],
      cachedRead: async () => content,
      adapter: { read: async () => JSON.stringify(compatibleTasksSettings()) },
    },
  };
  plugin.getActiveMarkdownView = () => ({ editor, file: dailyFile });
  assert.equal(
    plugin.openBulletPropertyPicker(editor, {
      config: buildScheduleReasonConfig(),
      baseDate: today,
      now: today,
    }),
    true,
  );
  const picker = plugin.activeBulletPropertyPicker;
  await runCardAction(picker, "cancel");
  picker.inputEl = { value: "done" };
  picker.visibleItems = picker.getFilteredItems();
  await picker.openItemAtIndex(0);
  assert.match(editor.content, /^## Later\nkeep outside the cleaned sections$/m);
  assert.doesNotMatch(editor.content, /## Snoozed|- \*\*1530\*\*|\[\[#\^ship\]\]/);
  assert.match(editor.content, new RegExp(`^- \\[-\\] #task Ship it \\[cancelled:: ${dateText}\\] \\^ship`, "m"));
  assert.match(editor.content, /\t- ❌ \*\*CANCEL LOG\*\*/);
  assert.match(editor.content, new RegExp(`\\t\\t- \\*${stampText}\\* — done`));
  assert.equal(editor.transactions.length, 1);
  assert.equal(editor.undoGroups, 1);
  assert.match(editor.getLine(editor.cursor.line), /^- \[-\] #task Ship it/);
  assert.match(notices.at(-1), /removed 1 Pomodoro link/);
  plugin.activeBulletPropertyPicker = null;
});

test("link session cancels the target and removes the invoking link bullet", async () => {
  notices.length = 0;
  const today = new Date();
  today.setHours(14, 32, 0, 0);
  const year = String(today.getFullYear()).padStart(4, "0");
  const month = String(today.getMonth() + 1).padStart(2, "0");
  const day = String(today.getDate()).padStart(2, "0");
  const dateText = `${year}-${month}-${day}`;
  const stampText = `${dateText} 14:32`;
  const dailyPath = `${year}/${year}${month}${day}.md`;
  const linkContent = [
    "## Pomodoros",
    "",
    "- [ ] Current (0900-0930)",
    "  - [[Tasks#^a1]]",
  ].join("\n");
  const taskEditor = new TransactionEditor("- [ ] #task Ship it ^a1", {
    line: 0,
    ch: 0,
  });
  const harness = createLinkPickerHarness({
    linkPath: dailyPath,
    linkContent,
    cursor: { line: 3, ch: 0 },
    notes: { "Tasks.md": "- [ ] #task Ship it ^a1" },
    openEditors: { "Tasks.md": taskEditor },
  });
  assert.equal(
    await harness.plugin.openLinkPicker(harness.linkEditor, {
      config: harness.config,
      baseDate: today,
      now: today,
      random: () => 0,
    }),
    true,
  );
  const picker = harness.plugin.activeBulletPropertyPicker;
  assert.equal(picker.isLinkSession(), true);
  const index = cancelRowIndex(picker);
  assert.notEqual(index, -1);
  assert.equal(picker.propertyItems[index].title, "Cancel linked task");
  await runCardAction(picker, "cancel");
  assert.equal(picker.stage, "cancel-reason");
  picker.inputEl = { value: "superseded" };
  picker.visibleItems = picker.getFilteredItems();
  await picker.openItemAtIndex(0);
  assert.deepEqual(taskEditor.content.split("\n"), [
    `- [-] #task Ship it [cancelled:: ${dateText}] ^a1`,
    "\t- ❌ **CANCEL LOG**",
    `\t\t- *${stampText}* — superseded`,
  ]);
  assert.equal(harness.linkEditor.content, "## Pomodoros");
  assert.equal(harness.linkEditor.undoGroups, 1);
  assert.equal(harness.linkEditor.cursor.line, 0);
  assert.match(
    notices.at(-1),
    /Cancelled task via Task Link · “superseded” · removed 1 Pomodoro link/,
  );
});

test("buildCancelNoticeModel text covers every chip", () => {
  const model = helpers.buildCancelNoticeModel({
    count: 3,
    viaLinks: true,
    date: "2026-09-30",
    reason: "Superseded by X",
    removedPomodoroLinkCount: 2,
    reopenedDependents: 1,
    recoveryRan: true,
    planChip: "plan 7/10",
    skippedClosedCount: 1,
  });
  assert.equal(model.level, "Cancelled");
  assert.equal(model.countPill, "3 tasks via Task Links");
  assert.equal(model.receipt, "[cancelled:: 2026-09-30]");
  assert.equal(model.reasonBody, "❌ Superseded by X");
  assert.equal(model.reasonMuted, false);
  assert.equal(
    model.text,
    "Cancelled 3 tasks via Task Links · “Superseded by X” · removed 2 Pomodoro links · unblocked 1 dependent · plan 7/10 · skipped 1 closed",
  );
  assert.deepEqual(
    model.chips.map((chip) => chip.tone),
    ["info", "ok", "info", "muted"],
  );

  const single = helpers.buildCancelNoticeModel({
    count: 1,
    date: "2026-09-30",
    pomodoroPruneFailed: true,
  });
  assert.equal(single.countPill, "");
  assert.equal(single.reasonBody, "No reason recorded");
  assert.equal(single.reasonMuted, true);
  assert.equal(
    single.text,
    "Cancelled task · Pomodoro links not removed",
  );

  const fallback = helpers.buildCancelNoticeModel({
    count: 1,
    date: "2026-09-30",
    fallbackUsed: true,
  });
  assert.equal(fallback.reasonBody, "🤷 no reason given · logged");
  assert.match(fallback.text, /🤷 no reason given · logged/);

  const silent = helpers.buildCancelNoticeModel({
    count: 2,
    date: "2026-09-30",
    reason: "x",
    reopenedDependents: 2,
    recoveryRan: false,
  });
  assert.doesNotMatch(silent.text, /unblocked/);
});

test("renderCancelNoticeFragment builds the is-cancel card", () => {
  const model = helpers.buildCancelNoticeModel({
    count: 2,
    viaLinks: true,
    date: "2026-09-30",
    reason: "obsolete",
    removedPomodoroLinkCount: 1,
  });
  const root = createFragmentNode("fragment");
  const card = helpers.renderCancelNoticeFragment(model, root);
  assert.ok(
    card.classes.includes("bob-nh-notice") && card.classes.includes("is-cancel"),
  );
  assert.equal(card.attrs["aria-label"], model.text);
  const reason = findFragmentNode(
    card,
    (node) =>
      node.classes && node.classes.includes("bob-nh-notice-reason-text"),
  );
  assert.ok(reason);
  assert.match(reason.text, /❌ obsolete/);
  const chips = collectFragmentNodes(
    card,
    (node) => node.classes && node.classes.includes("bob-nh-notice-chip"),
  );
  assert.equal(chips.length, 1);
  assert.match(chips[0].text, /removed 1 Pomodoro link/);
});

function makeCancelPhrases(texts) {
  return texts.map((text, index) => ({
    text,
    key: String(text).toLowerCase(),
    uses: texts.length - index,
    last_used: "2026-11-19",
    score: texts.length - index,
    recency_rank: index,
    match: null,
  }));
}

function makeCancelLogsApi(phrasesByKind, noted) {
  const logs = Object.entries(phrasesByKind).map(([kind, texts]) => ({ kind, phrases: makeCancelPhrases(texts) }));
  const snapshot = { schema_version: 1, ok: true, overlay: {}, logs };
  return {
    snapshot: () => snapshot,
    fetch: async () => ({ status: "ok", catalog: snapshot, fetchedAt: Date.now() }),
    onChange: () => () => {},
    noteUsed: (kind, text) => { noted.push([kind, text]); return true; },
  };
}

function cancelKey(target, key, modifiers = {}) {
  return {
    key,
    target,
    isComposing: false,
    ...modifiers,
    preventDefault() { this.defaultPrevented = true; },
    stopPropagation() { this.stopped = true; },
  };
}

function fireCancelInput(inputEl) {
  for (const handler of [...((inputEl && inputEl._listeners && inputEl._listeners.input) || [])]) {
    handler.call(inputEl, {});
  }
}

test("cancel-reason recall fills, previews, and writes the exact text", async () => {
  const noted = [];
  const logsApi = makeCancelLogsApi({ cancel: ["duplicate task", "no longer needed"] }, noted);
  const app = {
    plugins: {
      plugins: {
        "bob-navigation-hotkeys": {
          api: {
            version: 3,
            logRecall: {
              version: 1,
              attach: (opts) => helpers.attachLogRecall({ ...opts, logsApi }),
              noteUsed: (kind, text) => { noted.push([kind, text]); return true; },
            },
          },
        },
        "bob-ledger-tools": { api: { logs: logsApi } },
      },
    },
  };
  const harness = createBulletPropertyPickerHarness({
    config: buildScheduleReasonConfig(),
    content: "- [ ] #task One ^a",
    cursor: { line: 0, ch: 0 },
    baseDate: new Date(2026, 7, 3),
    app,
  });
  assert.equal(harness.open(), true);
  const picker = harness.plugin.activeBulletPropertyPicker;
  await runCardAction(picker, "cancel");
  assert.equal(picker.stage, "cancel-reason");
  assert.ok(picker.logRecallHandle, "recall attached");
  picker.handleKeydown(cancelKey(picker.inputEl, "n", { ctrlKey: true }));
  assert.equal(picker.inputEl.value, "duplicate task");
  picker.renderResults();
  assert.equal(picker.visibleItems[0].reason, "duplicate task");
  await picker.openItemAtIndex(0);
  assert.deepEqual(noted, [["cancel", "duplicate task"]]);
  picker.close();
});

test("cancel-reason Esc restores the draft and without bob Ctrl+N stays inert", async () => {
  const noted = [];
  const logsApi = makeCancelLogsApi({ cancel: ["duplicate task"] }, noted);
  const app = {
    plugins: {
      plugins: {
        "bob-navigation-hotkeys": {
          api: {
            version: 3,
            logRecall: {
              version: 1,
              attach: (opts) => helpers.attachLogRecall({ ...opts, logsApi }),
              noteUsed: (kind, text) => { noted.push([kind, text]); return true; },
            },
          },
        },
        "bob-ledger-tools": { api: { logs: logsApi } },
      },
    },
  };
  const harness = createBulletPropertyPickerHarness({
    config: buildScheduleReasonConfig(),
    content: "- [ ] #task One ^a",
    cursor: { line: 0, ch: 0 },
    baseDate: new Date(2026, 7, 3),
    app,
  });
  assert.equal(harness.open(), true);
  const picker = harness.plugin.activeBulletPropertyPicker;
  await runCardAction(picker, "cancel");
  picker.inputEl.value = "dup";
  fireCancelInput(picker.inputEl);
  picker.handleKeydown(cancelKey(picker.inputEl, "n", { ctrlKey: true }));
  assert.equal(picker.inputEl.value, "duplicate task");
  picker.handleKeydown(cancelKey(picker.inputEl, "Escape"));
  assert.equal(picker.inputEl.value, "dup");
  picker.close();

  const plain = createBulletPropertyPickerHarness({
    config: buildScheduleReasonConfig(),
    content: "- [ ] #task One ^a",
    cursor: { line: 0, ch: 0 },
    baseDate: new Date(2026, 7, 3),
  });
  assert.equal(plain.open(), true);
  const plainPicker = plain.plugin.activeBulletPropertyPicker;
  await runCardAction(plainPicker, "cancel");
  assert.equal(plainPicker.logRecallHandle, null);
  plainPicker.inputEl.value = "dup";
  fireCancelInput(plainPicker.inputEl);
  plainPicker.handleKeydown(cancelKey(plainPicker.inputEl, "n", { ctrlKey: true }));
  assert.equal(plainPicker.inputEl.value, "dup");
  plainPicker.close();
});
