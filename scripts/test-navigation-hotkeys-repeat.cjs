// Task Card Repeat stage (bob-cli-105.12): `r` opens the stage, presets and
// free input commit `[repeat::]` in one settled undo step, Ctrl+D stops
// repeating, and overdue fixed-cadence rows offer a fast-forward.
const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");

const originalLoad = Module._load;
Module._load = function loadWithLedgerStubs(request, parent, isMain) {
  if (request === "obsidian") {
    class EmptyClass {}
    class TestModal {
      constructor(app) {
        this.app = app;
      }
    }
    return {
      MarkdownRenderChild: EmptyClass,
      MarkdownView: EmptyClass,
      Modal: TestModal,
      Notice: EmptyClass,
      Plugin: EmptyClass,
      normalizePath: (value) => value,
      parseYaml: () => ({}),
    };
  }
  if (request === "@codemirror/state") {
    return { Prec: { highest: (value) => value } };
  }
  if (request === "@codemirror/view") {
    return { EditorView: class EditorView {}, keymap: { of: (value) => value } };
  }
  return originalLoad.call(this, request, parent, isMain);
};
const {
  notices,
  helpers,
  createBulletPropertyPickerHarness,
} = require("./navigation-hotkeys-harness.cjs");
const LedgerToolsPlugin = require("../plugins/bob-ledger-tools/main.js");
const ledgerHelpers = LedgerToolsPlugin.helpers;
Module._load = originalLoad;

// The real recurrence twin: presets, parsing, and date math are verified
// against the engine Bryan's closes already use.
const taskRecur = {
  version: 1,
  parseRule: ledgerHelpers.taskRecurParseRule,
  ruleFromLine: ledgerHelpers.taskRecurRuleFromLine,
  normalizeShorthand: ledgerHelpers.taskRecurNormalizeShorthand,
  describe: ledgerHelpers.taskRecurDescribe,
  upcoming: ledgerHelpers.taskRecurUpcoming,
  firstOnOrAfter: ledgerHelpers.taskRecurFirstOnOrAfter,
  nextDates: ledgerHelpers.taskRecurNextDates,
  planClose: () => ({ ok: false, message: "not used by the Repeat stage" }),
};

const BASE_DATE = new Date(2026, 7, 3);
const TODAY_ISO = "2026-08-03";

function buildRepeatConfig() {
  const config = helpers.validateBulletPropertyConfig({
    properties: [{ name: "scheduled", values: "date" }],
  });
  assert.ok(config);
  return config;
}

function makeApp() {
  return {
    plugins: { plugins: { "bob-ledger-tools": { api: { taskRecur } } } },
    vault: { getAbstractFileByPath: (path) => ({ path }) },
  };
}

function openRepeatCard(harnessOptions = {}, openOptions = {}) {
  const harness = createBulletPropertyPickerHarness({
    config: buildRepeatConfig(),
    baseDate: BASE_DATE,
    now: new Date(2026, 7, 3, 14, 32),
    app: makeApp(),
    ...harnessOptions,
  });
  assert.equal(harness.open(openOptions), true);
  return harness;
}

function openRepeatStage(harnessOptions = {}) {
  const harness = openRepeatCard(harnessOptions);
  const picker = harness.plugin.activeBulletPropertyPicker;
  return { harness, picker };
}

async function dispatchRepeatKey(picker) {
  const handled = await picker.dispatchTaskCardIntent(
    helpers.resolveTaskCardKey(picker.taskCardModel, { key: "r" }),
  );
  assert.equal(handled, false);
  assert.equal(picker.stage, "repeat");
}

function repeatItems(picker, query = "") {
  picker.inputEl = { value: query };
  picker.visibleItems = picker.getFilteredItems();
  return picker.visibleItems;
}

test("presets pin the base weekday and month-day", () => {
  const presets = helpers.repeatStagePresets(new Date(2026, 7, 3));
  assert.deepEqual(
    presets.map((item) => item.canonical),
    [
      "every day",
      "every weekday",
      "every week on Monday",
      "every month on the 3rd",
      "every year",
    ],
  );
  for (const item of presets) {
    assert.equal(item.kind, "repeat-preset");
    assert.ok(ledgerHelpers.taskRecurParseRule(item.canonical), item.canonical);
  }
});

test("r opens Repeat on one open task; repeats stay held", async () => {
  const { harness, picker } = openRepeatStage({
    content: "- [ ] #task Water the plants ^plants",
  });
  const intent = helpers.resolveTaskCardKey(picker.taskCardModel, { key: "r" });
  assert.equal(intent.type, "open-action");
  assert.equal(intent.action, "repeat");
  assert.equal(intent.rowId, "repeat");
  const held = helpers.resolveTaskCardKey(picker.taskCardModel, {
    key: "r",
    repeat: true,
  });
  assert.equal(held.type, "ignored");
  const ordered = helpers.orderedTaskCardRows(picker.taskCardModel);
  assert.deepEqual(
    ordered.map((row) => row.id),
    [
      "schedule",
      "snooze",
      "repeat",
      "depends-on",
      "blocks",
      "links-to",
      "linked-from",
      "review-every",
      "lane",
      "theme",
      "tags",
      "cancel",
    ],
  );
  assert.equal(
    ordered.find((row) => row.id === "repeat").shortcut,
    "r",
  );
  const row = picker.taskCardModel.rows.find((entry) => entry.id === "repeat");
  assert.equal(row.enabled, true);
  assert.equal(row.detail, "Not repeating");
  await dispatchRepeatKey(picker);
  picker.close();
  harness.plugin.activeBulletPropertyPicker = null;
});

test("repeat row names the current rule and refuses batches", async () => {
  const recurring = openRepeatStage({
    content: "- [ ] #task Pay rent [repeat:: every month] ^rent",
  });
  const row = recurring.picker.taskCardModel.rows.find(
    (entry) => entry.id === "repeat",
  );
  assert.equal(row.enabled, true);
  assert.equal(row.detail, "every month");
  recurring.picker.close();
  recurring.harness.plugin.activeBulletPropertyPicker = null;

  const batched = openRepeatCard(
    {
      content:
        "- [ ] #task One [repeat:: every week] ^one\n- [ ] #task Two ^two",
    },
    { countExplicit: true, additionalTaskCount: 1 },
  );
  const batchPicker = batched.plugin.activeBulletPropertyPicker;
  const batchRow = batchPicker.taskCardModel.rows.find(
    (entry) => entry.id === "repeat",
  );
  assert.equal(batchRow.enabled, false);
  assert.match(batchRow.unavailableReason, /one open task/);
  const refused = helpers.resolveTaskCardKey(batchPicker.taskCardModel, {
    key: "r",
  });
  assert.equal(refused.type, "unavailable");
  batchPicker.close();
  batched.plugin.activeBulletPropertyPicker = null;
});

test("free input parses shorthand and full English, rejects the rest", () => {
  assert.equal(
    helpers.parseRepeatRuleText(taskRecur, "1w").canonical,
    "every week",
  );
  assert.equal(
    helpers.parseRepeatRuleText(taskRecur, "mon,wed").canonical,
    "every week on Monday, Wednesday",
  );
  assert.equal(
    helpers.parseRepeatRuleText(taskRecur, "every month on the 3rd").canonical,
    "every month on the 3rd",
  );
  assert.equal(helpers.parseRepeatRuleText(taskRecur, "1w!").whenDone, true);
  assert.equal(
    helpers.parseRepeatRuleText(taskRecur, "every week when done").whenDone,
    true,
  );
  const bad = helpers.parseRepeatRuleText(taskRecur, "someday maybe");
  assert.equal(bad.ok, false);
  assert.match(bad.error, /Tasks repeat rule/);
  const missing = helpers.parseRepeatRuleText(null, "every week");
  assert.equal(missing.ok, false);
  assert.match(missing.error, /Ledger Tools/);
});

test("typed and invalid rows preview the rule or the error", async () => {
  const { harness, picker } = openRepeatStage({
    content: "- [ ] #task Water the plants ^plants",
  });
  await dispatchRepeatKey(picker);
  const typed = repeatItems(picker, "1w");
  const typedRow = typed.find((item) => item.kind === "repeat-typed");
  assert.ok(typedRow);
  assert.equal(typedRow.canonical, "every week");
  picker.selectedIndex = typed.indexOf(typedRow);
  const subtitle = picker.getSubtitle();
  assert.match(subtitle, /weekly/);
  assert.match(subtitle, /next 2026-08-10, 2026-08-17, 2026-08-24/);
  const invalid = repeatItems(picker, "someday maybe");
  const invalidRow = invalid.find((item) => item.kind === "repeat-invalid");
  assert.ok(invalidRow);
  assert.match(invalidRow.error, /Tasks repeat rule/);
  picker.selectedIndex = invalid.indexOf(invalidRow);
  assert.match(picker.getSubtitle(), /Tasks repeat rule/);
  const before = harness.editor.content;
  assert.equal(picker.confirmRepeat(picker.visibleItems[picker.selectedIndex]), false);
  assert.equal(harness.editor.content, before);
  picker.close();
  harness.plugin.activeBulletPropertyPicker = null;
});

test("when done toggle flips presets without writing", async () => {
  const { harness, picker } = openRepeatStage({
    content: "- [ ] #task Water the plants ^plants",
  });
  await dispatchRepeatKey(picker);
  const items = repeatItems(picker, "");
  const toggle = items.find((item) => item.kind === "repeat-when-done");
  assert.ok(toggle);
  assert.equal(toggle.on, false);
  assert.equal(picker.confirmRepeat(items[items.indexOf(toggle)]), false);
  assert.equal(picker.pendingRepeat.whenDone, true);
  assert.equal(harness.editor.content, "- [ ] #task Water the plants ^plants");
  const next = repeatItems(picker, "");
  const daily = next.find(
    (item) => item.kind === "repeat-preset" && item.id === "daily",
  );
  assert.equal(picker.getRepeatEffectiveRule(daily), "every day when done");
  picker.selectedIndex = next.indexOf(
    next.find((item) => item.kind === "repeat-when-done"),
  );
  assert.match(picker.getSubtitle(), /when done on/);
  picker.close();
  harness.plugin.activeBulletPropertyPicker = null;
});

test("a preset writes repeat plus first-run scheduled in one undo", async () => {
  notices.length = 0;
  const { harness, picker } = openRepeatStage({
    content: "- [ ] #task Water the plants ^plants",
  });
  await dispatchRepeatKey(picker);
  const items = repeatItems(picker, "");
  const daily = items.find(
    (item) => item.kind === "repeat-preset" && item.id === "daily",
  );
  const transactions = harness.editor.transactions.length;
  assert.equal(picker.confirmRepeat(items[items.indexOf(daily)]), true);
  assert.equal(
    harness.editor.content,
    "- [ ] #task Water the plants [repeat:: every day] [scheduled:: 2026-08-03] ^plants",
  );
  assert.equal(harness.editor.transactions.length, transactions + 1);
  assert.ok(notices.some((entry) => /Repeats daily/.test(entry)));
  assert.ok(notices.some((entry) => /first run 2026-08-03/.test(entry)));
  harness.plugin.activeBulletPropertyPicker = null;
});

test("a preset on a dated task keeps its date and adds no scheduled", async () => {
  notices.length = 0;
  const { harness, picker } = openRepeatStage({
    content: "- [ ] #task Pay rent [due:: 2026-08-01] ^rent",
  });
  await dispatchRepeatKey(picker);
  const items = repeatItems(picker, "");
  const weekly = items.find(
    (item) => item.kind === "repeat-preset" && item.id === "weekly",
  );
  // Enter commits through the list's openItem path, then closes the modal.
  await picker.openItemAtIndex(items.indexOf(weekly));
  assert.equal(
    harness.editor.content,
    "- [ ] #task Pay rent [due:: 2026-08-01] [repeat:: every week on Monday] ^rent",
  );
  harness.plugin.activeBulletPropertyPicker = null;
});

test("committing a bracket rule replaces the emoji source", async () => {
  const { harness, picker } = openRepeatStage({
    content: "- [ ] #task Ship it 🔁 every week ^ship",
  });
  await dispatchRepeatKey(picker);
  const items = repeatItems(picker, "every month");
  const typedRow = items.find((item) => item.kind === "repeat-typed");
  assert.equal(typedRow.canonical, "every month");
  assert.equal(picker.confirmRepeat(items[items.indexOf(typedRow)]), true);
  assert.equal(
    harness.editor.content,
    "- [ ] #task Ship it [repeat:: every month] [scheduled:: 2026-08-03] ^ship",
  );
  assert.ok(!harness.editor.content.includes("🔁"));
  harness.plugin.activeBulletPropertyPicker = null;
});

test("repeat Ctrl+D routes through the stage key handler", async () => {
  const { harness, picker } = openRepeatStage({
    content: "- [ ] #task Ship it [repeat:: every week] ^ship",
  });
  await dispatchRepeatKey(picker);
  const other = { key: "x", ctrlKey: true };
  assert.equal(picker.handleRepeatStageKeydown(other), false);
  const stop = {
    key: "d",
    ctrlKey: true,
    preventDefault() {},
    stopPropagation() {},
  };
  assert.equal(picker.handleRepeatStageKeydown(stop), true);
  assert.equal(picker.handleRepeatStageKeydown({ key: "d" }), false);
  picker.close();
  harness.plugin.activeBulletPropertyPicker = null;
});

test("Ctrl+D stops repeating with a schedule log in one undo", async () => {
  notices.length = 0;
  const { harness, picker } = openRepeatStage({
    content: "- [ ] #task Ship it [repeat:: every week] [scheduled:: 2026-08-03] ^ship",
  });
  await dispatchRepeatKey(picker);
  const transactions = harness.editor.transactions.length;
  assert.equal(await picker.stopRepeatingFromCard(), true);
  const lines = harness.editor.content.split("\n");
  assert.equal(lines[0], "- [ ] #task Ship it [scheduled:: 2026-08-03] ^ship");
  assert.ok(lines.some((line) => /SCHEDULE LOG/.test(line)));
  assert.ok(
    lines.some((line) => /stopped repeating every week/.test(line)),
  );
  assert.equal(harness.editor.transactions.length, transactions + 1);
  assert.ok(notices.some((entry) => /Stopped repeating/.test(entry)));
  harness.plugin.activeBulletPropertyPicker = null;
});

test("an overdue fixed-cadence row offers Skip missed runs", async () => {
  const { harness, picker } = openRepeatStage({
    content: "- [ ] #task Standup [scheduled:: 2026-07-27] [repeat:: every day] ^standup",
  });
  await dispatchRepeatKey(picker);
  const items = repeatItems(picker, "");
  const offer = items.find((item) => item.kind === "repeat-fast-forward");
  assert.ok(offer);
  assert.equal(offer.plan.to, "2026-08-04");
  assert.equal(offer.plan.missed.length, 7);
  assert.equal(offer.plan.missed[0], "2026-07-28");
  assert.equal(offer.plan.missed[6], "2026-08-03");
  picker.selectedIndex = items.indexOf(offer);
  assert.match(picker.getSubtitle(), /Skip 7 missed runs/);
  picker.close();
  harness.plugin.activeBulletPropertyPicker = null;
});

test("fast-forward shifts dates, logs the runs, and spawns nothing", async () => {
  notices.length = 0;
  const { harness, picker } = openRepeatStage({
    content: "- [ ] #task Standup [scheduled:: 2026-07-27] [repeat:: every day] ^standup",
  });
  await dispatchRepeatKey(picker);
  const items = repeatItems(picker, "");
  const offer = items.find((item) => item.kind === "repeat-fast-forward");
  const transactions = harness.editor.transactions.length;
  assert.equal(picker.confirmRepeat(items[items.indexOf(offer)]), true);
  const lines = harness.editor.content.split("\n");
  assert.equal(
    lines[0],
    "- [ ] #task Standup [scheduled:: 2026-08-04] [repeat:: every day] ^standup",
  );
  assert.ok(lines.some((line) => /SCHEDULE LOG/.test(line)));
  assert.ok(
    lines.some((line) =>
      /7 missed runs: 2026-07-28, 2026-07-29.*2026-08-03/.test(line),
    ),
  );
  assert.ok(!harness.editor.content.includes("- [ ] #task Standup [scheduled:: 2026-07-2"));
  assert.equal(harness.editor.transactions.length, transactions + 1);
  assert.ok(
    notices.some((entry) => /Skipped 7 missed runs → 2026-08-04/.test(entry)),
  );
  harness.plugin.activeBulletPropertyPicker = null;
});

test("fast-forward stays hidden for when-done, undated, and current rows", async () => {
  for (const content of [
    "- [ ] #task Churn [scheduled:: 2026-07-27] [repeat:: every day when done] ^churn",
    "- [ ] #task Someday [repeat:: every week] ^someday",
    "- [ ] #task Standup [scheduled:: 2026-08-03] [repeat:: every day] ^standup",
    "- [ ] #task Future [scheduled:: 2026-08-10] [repeat:: every day] ^future",
  ]) {
    const { harness, picker } = openRepeatStage({ content });
    await dispatchRepeatKey(picker);
    const items = repeatItems(picker, "");
    assert.equal(
      items.some((item) => item.kind === "repeat-fast-forward"),
      false,
      content,
    );
    picker.close();
    harness.plugin.activeBulletPropertyPicker = null;
  }
});

test("a moved line refuses instead of writing", async () => {
  notices.length = 0;
  const { harness, picker } = openRepeatStage({
    content: "- [ ] #task Water the plants ^plants",
  });
  await dispatchRepeatKey(picker);
  harness.editor.content = "- [ ] #task Something else ^other";
  const items = repeatItems(picker, "");
  const daily = items.find(
    (item) => item.kind === "repeat-preset" && item.id === "daily",
  );
  assert.equal(picker.confirmRepeat(items[items.indexOf(daily)]), false);
  assert.equal(harness.editor.content, "- [ ] #task Something else ^other");
  assert.ok(notices.some((entry) => /Task changed/.test(entry)));
  picker.close();
  harness.plugin.activeBulletPropertyPicker = null;
});

test("without the engine the stage refuses to write", async () => {
  notices.length = 0;
  const harness = openRepeatCard({
    content: "- [ ] #task Water the plants ^plants",
  });
  harness.plugin.app = { plugins: { plugins: {} } };
  const picker = harness.plugin.activeBulletPropertyPicker;
  picker.app = harness.plugin.app;
  await dispatchRepeatKey(picker);
  const items = repeatItems(picker, "");
  const daily = items.find(
    (item) => item.kind === "repeat-preset" && item.id === "daily",
  );
  assert.equal(picker.confirmRepeat(items[items.indexOf(daily)]), false);
  assert.equal(harness.editor.content, "- [ ] #task Water the plants ^plants");
  assert.ok(
    notices.some((entry) => /Bob Ledger Tools/.test(entry)),
  );
  picker.close();
  harness.plugin.activeBulletPropertyPicker = null;
});

test("repeat footer hints name the commit, stop, and close", () => {
  assert.deepEqual(helpers.getRepeatHints({}), [
    { keys: ["↵"], label: "Repeat with this rule" },
    { keys: ["ctrl+d"], label: "Stop repeating" },
    { keys: ["esc"], label: "Keep as-is" },
  ]);
  assert.deepEqual(
    helpers.getRepeatHints({ selected: "fast-forward" })[0],
    { keys: ["↵"], label: "Skip missed runs" },
  );
  assert.deepEqual(
    helpers.getRepeatHints({ selected: "invalid" })[0],
    { keys: ["↵"], label: "Fix the rule" },
  );
});
