// Turning tagged text into a task, and carrying several requirements when a
// task closes, over the real TODO detector and the real carry planner
// (bob-cli-13p.7): what asks, what a no leaves alone, what a note that changed
// under the card does, and what happens without Bob Navigation Hotkeys.
"use strict";
const assert = require("node:assert/strict");
const test = require("node:test");
const { Cm6MappingEditor } = require("./cm6-mapping-editor.cjs");
const {
  TaskStatusCyclerPlugin, helpers, notices, Notice, createInMemoryObsidianApp,
  attachActiveMarkdownView, findPromptHeading, acceptPickerDestination, flushAsyncActions,
  ledgerToolsHelpers: ledger,
} = require("./task-status-cycler-harness.cjs");
const nav = require("./navigation-hotkeys-harness.cjs");
const LedgerToolsPlugin = require("../plugins/bob-ledger-tools/main.js");

const PATH = "work.md";
const DATE = helpers.formatLocalDate();

// Every TODO card is answered by `answer()`, after whatever else it does to
// the note meanwhile. Buttons on notices are kept so a test can press them.
const cards = [];
let answer = () => false;
nav.helpers.AgentTodoCardModal.prototype.open = function open() {
  cards.push(this.review.copy.title);
  const reply = answer();
  queueMicrotask(() => {
    const settle = this.onSettle;
    this.onSettle = null;
    settle(reply);
  });
};
const buttons = [];
Notice.prototype.noticeEl = {
  createEl: (_tag, { text }) => {
    const button = { text, addEventListener: (_name, press) => { button.press = press; } };
    buttons.push(button);
    return button;
  },
};

function setup(source, line, { reply = false, withNav = true, api = () => ({}) } = {}) {
  cards.length = 0;
  notices.length = 0;
  buttons.length = 0;
  const text = Array.isArray(source) ? source.join("\n") : source;
  const harness = createInMemoryObsidianApp({ [PATH]: text, "inbox.md": "## Tasks\n" });
  const editor = new Cm6MappingEditor(text, { line, ch: 4 });
  editor.replaceRange = (replacement, from, to = from) =>
    editor.transaction({ changes: [{ from, to, text: replacement }] });
  const plugin = new TaskStatusCyclerPlugin();
  for (const name of ["getCreatedDateString", "getCompletionDateString", "getScheduleLogDateString"]) {
    plugin[name] = () => DATE;
  }
  plugin.centerEditorLineInView = () => true;
  plugin.scheduleCenterEditorLineInView = () => {};
  plugin.retireClosedTaskReferencesNow = async () => ({ retired: 0, failures: [] });
  const { view } = attachActiveMarkdownView(plugin, harness, editor, PATH);
  // Both plugins look for the view, each with its own MarkdownView.
  Object.assign(harness.app.workspace, {
    getActiveViewOfType: () => view,
    iterateAllLeaves: (visit) => visit({ view }),
    getLeavesOfType: (type) => (type === "markdown" ? [{ view }] : []),
  });
  harness.app.commands = { commands: {}, executeCommandById: () => false };
  const plugins = harness.app.plugins.plugins;
  const tools = Object.assign(new LedgerToolsPlugin(harness.app), { app: harness.app });
  Object.assign(plugins["bob-ledger-tools"].api, {
    taskTodos: { version: 1, scan: ledger.taskTodosScan }, taskSettle: tools.taskSettleApi(),
  });
  const keys = new nav.NavigationHotkeysPlugin();
  keys.app = harness.app;
  keys.isMarkdownFile = (file) => Boolean(file);
  keys.getOpenMarkdownEditorForPath = (path) => (path === PATH ? editor : null);
  keys.api = {
    agentTodoGuard: nav.helpers.createAgentTodoGuardApi(keys),
    taskSplit: nav.helpers.createTaskSplitApi(keys),
  };
  Object.assign(keys.api, api(keys.api));
  if (withNav) plugins["bob-navigation-hotkeys"] = keys;
  answer = typeof reply === "function" ? () => reply(editor) : () => reply;
  return {
    plugin, editor, view, plugins, keys,
    text: () => editor.getValue(),
    line: (needle) => editor.getValue().split("\n").find((entry) => entry.includes(needle)),
    toggle: (additional = 0) => plugin.toggleActiveObsidianTask(
      editor, plugin.getActiveObsidianTaskToggle(editor, additional), view,
    ),
  };
}

// Nested, so a conversion stays in place.
const BULLET = ["- Hosting", "  - Pick a host #agent", "    - TODO: compare prices", "  - Later"];

test("a tagged bullet asks before it becomes a task", async () => {
  const kept = setup(BULLET, 1);
  assert.equal(kept.toggle(), true, "the shortcut was handled");
  assert.equal(kept.text(), BULLET.join("\n"), "nothing is written while the card is open");
  await flushAsyncActions();
  assert.deepEqual(cards, ["Promote to an #agent task with 1 TODO?"]);
  assert.equal(kept.text(), BULLET.join("\n"));
  assert.deepEqual(notices, []);

  const yes = setup(BULLET, 1, { reply: true });
  yes.toggle();
  await flushAsyncActions();
  assert.match(yes.line("Pick a host"), /^ {2}- \[ \] #task Pick a host #agent/);
  assert.match(yes.text(), /TODO: compare prices/);
});

test("ordinary conversions stay synchronous and quiet", () => {
  for (const [name, source] of [
    ["no tag", ["- Hosting", "  - Pick a host", "    - TODO: compare prices"]],
    ["no TODO", ["- Hosting", "  - Pick a host #agent", "    - Compare prices"]],
    ["tag in code", ["- Hosting", "  - Pick a host `#agent`", "    - TODO: compare prices"]],
    ["TODO of a nested task", ["- Hosting", "  - Pick a host #agent", "    - [ ] #task Ask ^ask", "      - TODO: who?"]],
  ]) {
    const note = setup(source, 1);
    assert.equal(note.toggle(), true, name);
    assert.match(note.line("Pick a host"), /- \[ \] #task Pick a host/, name);
    assert.deepEqual(cards, [], name);
  }
});

test("a demotion asks nothing, whatever the task carries", () => {
  const note = setup(["- Hosting", "  - [ ] #task Pick a host #agent TODO ^pick"], 1);
  assert.equal(note.toggle(), true);
  assert.doesNotMatch(note.line("Pick a host"), /#task/);
  assert.deepEqual(cards, []);
});

test("a counted conversion asks once, about the tasks it makes", async () => {
  const source = [
    "- Hosting",
    "  - Pick a host #agent",
    "    - TODO: compare prices",
    "  - Write the runbook TODO",
    "  - Name it #agent",
    "  - Ask around #agent TODO(bryan): who?",
  ];
  const note = setup(source, 1, { reply: true });
  note.toggle(3);
  await flushAsyncActions();
  assert.deepEqual(cards, ["Promote to 3 #agent tasks with 2 TODOs?"]);
  assert.equal(note.text().match(/- \[ \] #task/g).length, 4);
});

const SECTIONS = [
  "## Ideas", "",
  "- Pick a host #agent",
  "  - TODO: compare prices",
  "  - [ ] #task Ask around #agent ^ask",
  "    - TODO: who?",
  "", "## Tasks", "", "- [ ] #task Other ^other", "",
];

test("the section picker waits under the card and stays open on a no", async () => {
  const note = setup(SECTIONS, 2);
  note.toggle();
  const picker = note.plugin.demotionSectionPicker;
  assert.ok(picker, "a promotion picks its section first");
  assert.deepEqual(cards, []);
  const destination = { kind: "existing", heading: findPromptHeading(picker.snapshot.plan, "Tasks") };
  assert.equal(acceptPickerDestination(note.plugin, destination), true);
  assert.equal(acceptPickerDestination(note.plugin, destination), false, "one answer at a time");
  await flushAsyncActions();
  // The armed subtask only moves along, so it is not counted.
  assert.deepEqual(cards, ["Promote to an #agent task with 1 TODO?"]);
  assert.equal(note.text(), SECTIONS.join("\n"));
  assert.equal(note.plugin.demotionSectionPicker, picker);

  answer = () => true;
  acceptPickerDestination(note.plugin, destination);
  await flushAsyncActions();
  assert.equal(note.plugin.demotionSectionPicker, null);
  const lines = note.text().split("\n");
  const at = lines.findIndex((line) => line.includes("#task Pick a host #agent"));
  assert.ok(at > lines.indexOf("## Tasks"));
  assert.deepEqual(lines.slice(at + 1, at + 4), SECTIONS.slice(3, 6));
});

test("a note that changes under the card is left alone", async () => {
  const edit = (line) => (editor) => {
    editor.replaceRange("TODO: ", { line, ch: 4 }, { line, ch: 4 });
    return true;
  };
  const inline = setup(BULLET, 1, { reply: edit(3) });
  inline.toggle();
  await flushAsyncActions();
  assert.doesNotMatch(inline.text(), /#task/);
  assert.deepEqual(notices, ["The note changed while the card was open; nothing was converted"]);

  const picked = setup(SECTIONS, 2, { reply: edit(9) });
  picked.toggle();
  const heading = findPromptHeading(picked.plugin.demotionSectionPicker.snapshot.plan, "Tasks");
  acceptPickerDestination(picked.plugin, { kind: "existing", heading });
  await flushAsyncActions();
  assert.doesNotMatch(picked.text(), /#task Pick/);
  assert.equal(picked.plugin.demotionSectionPicker, null, "a stale picker closes");
  assert.equal(notices.length, 1);
});

test("a checkbox on a tagged #task bullet asks too", async () => {
  const source = ["- #task Pick a host #agent", "  - TODO: compare prices"];
  for (const reply of [false, true]) {
    const note = setup(source, 0, { reply });
    assert.equal(note.plugin.toggleActiveCheckboxMarker(note.editor), true);
    await flushAsyncActions();
    assert.deepEqual(cards, ["Promote to an #agent task with 1 TODO?"]);
    assert.equal(note.line("Pick a host").startsWith("- [ ] "), reply);
  }
  // Taking the checkbox away again is a demotion.
  const off = setup(["- [ ] #task Pick a host #agent TODO"], 0);
  if (off.plugin.toggleActiveCheckboxMarker(off.editor)) assert.deepEqual(cards, []);
});

test("without Bob Navigation Hotkeys a risky conversion warns and can be retried", async () => {
  const note = setup(BULLET, 1, { reply: true, withNav: false });
  assert.equal(note.toggle(), true);
  assert.equal(note.text(), BULLET.join("\n"));
  assert.equal(notices.length, 1);
  assert.match(notices[0], /may have TODOs, and Bob Navigation Hotkeys is not ready.* Nothing changed\./);
  assert.deepEqual(buttons.map(({ text }) => text), ["Try again"]);

  buttons[0].press();
  assert.equal(notices.length, 2, "still missing: it says so again");
  note.plugins["bob-navigation-hotkeys"] = note.keys;
  buttons[1].press();
  await flushAsyncActions();
  assert.equal(cards.length, 1);
  assert.match(note.line("Pick a host"), /#task Pick a host #agent/);

  // A retry on a note that moved on, and conversions with nothing to ask.
  const moved = setup(BULLET, 1, { withNav: false });
  moved.toggle();
  moved.editor.replaceRange("!", { line: 3, ch: 9 }, { line: 3, ch: 9 });
  buttons[0].press();
  assert.equal(notices.at(-1), "The note changed; run the shortcut again");
  assert.doesNotMatch(moved.text(), /#task/);
  for (const line of ["  - Pick a host #agent, see TODOs", "  - Pick a host #agents TODO"]) {
    const quiet = setup(["- Hosting", line], 1, { withNav: false });
    quiet.toggle();
    assert.match(quiet.text(), /#task Pick a host/);
    assert.deepEqual(notices, []);
  }
});

// --- Requirement carries on the close card ----------------------------------

const CLOSING = [
  "- [ ] #task Move the site [id:: work__site] ^site",
  "  - [ ] Pick a host #agent",
  "    - TODO: compare prices",
  "  - [ ] Write the runbook",
  "  - [ ] Name it #agent TODO(bryan): ask around",
  "  - [ ] Skip the blog",
  "",
].join("\n");

// Closes the task and answers the close card: carry what `carry` names, drop
// the blog, leave the rest met.
async function close({ carry, api = () => ({}), ...options }) {
  const receipts = [];
  const note = setup(CLOSING, 0, { ...options, api: (real) => ({
    version: 6,
    landOnTask: async () => ({ ok: true }),
    reviewWalk: { version: 2 },
    notice: { version: 6, showUnblocked: (model) => { receipts.push(model); return true; } },
    successors: { version: 6, pick: async (model) => ({
      reqs: model.groups.filter((group) => group.group === "requirements").flatMap((group) => group.rows)
        .flatMap((row) => {
          const key = (row.offer && row.offer.key) || row.key;
          const text = row.text || row.req.text;
          if (carry.some((name) => text.startsWith(name))) return [{ key, verdict: "carry" }];
          return text === "Skip the blog" ? [{ key, verdict: "drop", reason: "no time" }] : [];
        }),
    }) },
    ...api(real),
  }) });
  await note.plugin.toggleActiveCheckboxOpenDoneAndPropagate(
    note.editor, { path: PATH }, note.plugin.getActiveTaskStatus(note.editor),
  );
  await flushAsyncActions();
  assert.match(note.text(), /^- \[x\] #task Move the site/, "the task stays closed");
  const [receipt] = receipts;
  return {
    ...note,
    receipt,
    said: [...receipt.req_outcomes, ...receipt.req_met].map((row) => row.receipt),
  };
}

test("closing a task asks once about all of its carries", async () => {
  const note = await close({ carry: ["Pick", "Write", "Name"], reply: true });
  assert.deepEqual(cards, ["Carry into 2 #agent tasks with 2 TODOs?"]);
  for (const name of ["Pick a host #agent", "Write the runbook", "Name it #agent"]) {
    assert.ok(note.text().includes(`- [ ] #task ${name}`), name);
  }
  assert.match(note.text(), /- \[-\] Skip the blog/);
  assert.equal(note.said.filter((line) => /is its own task now$/.test(line)).length, 3);
});

test("a no skips every carry and keeps the rest of the close", async () => {
  const note = await close({ carry: ["Pick", "Write"] });
  assert.equal(cards.length, 1);
  assert.equal(note.text().match(/#task/g).length, 1, "no new task");
  assert.match(note.text(), /- \[ \] Pick a host #agent\n {4}- TODO: compare prices/);
  assert.match(note.text(), /- \[-\] Skip the blog/);
  assert.deepEqual(note.said.sort(), [
    "⊘ Dropped “Skip the blog” · “no time”",
    "✓ 1 requirements met with “Move the site”",
    "“Pick a host #agent” was not carried",
    "“Write the runbook” was not carried",
  ].sort());
  assert.equal(note.receipt.failures, undefined, "a no is not a failure");
});

test("carries without anything to ask about do not ask", async () => {
  const note = await close({ carry: ["Write"] });
  assert.deepEqual(cards, []);
  assert.match(note.text(), /- \[ \] #task Write the runbook/);
});

test("a TODO that changes before its carry stops that carry alone", async () => {
  // A sync lands between the first carry and the second.
  let open = null;
  const note = await close({
    carry: ["Pick", "Name"],
    reply: (editor) => { open = editor; return true; },
    api: ({ taskSplit }) => ({ taskSplit: { ...taskSplit, carryReq: (request) => {
      if (request.line !== 2) return taskSplit.carryReq(request);
      open.replaceRange("all ", { line: 2, ch: 12 }, { line: 2, ch: 12 });
      return taskSplit.carryReq({ ...request, expectedOwnerPreimage: undefined });
    } } }),
  });
  assert.match(note.text(), /- \[ \] #task Name it #agent/);
  assert.doesNotMatch(note.text(), /#task Pick a host/);
  assert.ok(note.said.includes(
    "⚠ “Pick a host #agent” was not carried: The task's TODOs changed; nothing was split",
  ), note.said.join("\n"));
  assert.ok(note.receipt.undo.restores.length > 0, "what was written can still be undone");
});

test("a requirement that changes under the card stops the whole card", async () => {
  const note = await close({ carry: ["Pick", "Name"], reply: (editor) => {
    editor.replaceRange("all ", { line: 2, ch: 12 }, { line: 2, ch: 12 });
    return true;
  } });
  assert.equal(note.text().match(/#task/g).length, 1);
  assert.ok(note.receipt.failures.some((row) => row.code === "req_close_stale"));
});

test("a Bob Navigation Hotkeys that cannot ask carries only what is safe", async () => {
  const note = await close({
    carry: ["Pick", "Write"],
    api: ({ taskSplit }) => ({ taskSplit: { version: 1, carryReq: taskSplit.carryReq } }),
  });
  assert.deepEqual(cards, []);
  assert.match(note.text(), /- \[ \] #task Write the runbook/);
  assert.doesNotMatch(note.text(), /#task Pick a host/);
  assert.ok(note.said.some((line) => /^⚠ “Pick a host #agent” was not carried: it may have TODOs.*Ctrl\+Shift\+T$/.test(line)));
});
