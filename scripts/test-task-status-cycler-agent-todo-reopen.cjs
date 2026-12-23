// Reopening a closed #agent task that still has TODOs (bob-cli-13p.8): which
// gestures ask, what a no and a changed note leave alone, that each gesture
// asks once, and that a reopen planned by bob asks with bob's own report.
"use strict";
const assert = require("node:assert/strict");
const test = require("node:test");
const {
  setup, cards, heldKeys, buttons, notices, PATH, flushAsyncActions,
} = require("./agent-todo-cycler-harness.cjs");

const STALE = "The note changed before the task could be reopened; it stays closed";
const MISSING = /may have TODOs, and Bob Navigation Hotkeys is not ready to ask about them\. Nothing changed\./;
const ONE = "Reopen #agent task with 1 TODO?";

const DONE = [
  "# Work",
  "- [x] #task Pick a host #agent [completion:: 2026-12-20] ^host",
  "  - TODO: compare prices",
  "- [ ] #task Name it ^name",
  "",
];
const swap = (editor, from, to) => {
  const lines = editor.getValue().split("\n");
  const line = lines.findIndex((entry) => entry.includes(from));
  const ch = lines[line].indexOf(from);
  editor.replaceRange(to, { line, ch }, { line, ch: ch + from.length });
};
// Everything a landed reopen does besides the write.
function watchSideEffects(note) {
  const calls = [];
  for (const name of [
    "restoreReopenedTaskReferences", "consumeSuccessorReopenReceipt", "takeBackCtrlEnterTookReceipt",
    "showMovedDependentsReopenNotice", "scheduleTaskCycleSettle",
  ]) note.plugin[name] = async () => { calls.push(name); };
  return calls;
}
const settled = async () => { for (let turn = 0; turn < 4; turn += 1) await flushAsyncActions(); };
const cycle = async (note, direction = -1) => {
  assert.equal(note.plugin.handleCycleCommand(false, note.editor, note.view, direction), true);
  await settled();
};
const press = async (note) => {
  const wrote = await note.plugin.runCtrlEnterTaskRowGesture({
    editor: note.editor, activeFile: note.file, view: note.view,
    taskStatus: note.plugin.getActiveTaskStatus(note.editor),
  });
  await settled();
  return wrote;
};
const pressLink = async (note) => {
  const result = await note.plugin.handleActiveTaskBlockLinkOpenDone(note.editor, note.file, { view: note.view });
  await settled();
  return result;
};

// --- One task under the cursor ----------------------------------------------

test("a cycle asks before a tagged task leaves Done or Cancelled", async () => {
  for (const [mark, direction, next] of [["x", -1, "*"], ["-", 1, " "], ["-", -1, "x"]]) {
    const source = DONE.map((line) => line.replace("[x]", `[${mark}]`));
    const kept = setup(source, 1);
    const calls = watchSideEffects(kept);
    assert.equal(kept.plugin.handleCycleCommand(false, kept.editor, kept.view, direction), true);
    if (next === "x") {
      assert.match(kept.text(), /- \[x\] #task Pick a host/, "closed to closed writes at once");
      await settled();
      assert.deepEqual(cards, []);
      continue;
    }
    assert.equal(kept.text(), source.join("\n"), "nothing is written while the card is open");
    await settled();
    assert.deepEqual(cards, [ONE]);
    assert.equal(kept.text(), source.join("\n"));
    assert.deepEqual([calls, notices], [[], []], "a no is silent and has no side effects");

    const yes = setup(source, 1, { reply: true });
    const landed = watchSideEffects(yes);
    await cycle(yes, direction);
    assert.ok(yes.line("Pick a host").startsWith(`- [${next}] #task Pick a host #agent`), yes.line("Pick a host"));
    assert.deepEqual(landed, ["scheduleTaskCycleSettle"]);
    assert.deepEqual(notices, []);
  }
});

test("everything else stays synchronous and quiet", () => {
  const task = "- [x] #task Pick a host #agent ^host";
  for (const [name, source, direction, mark] of [
    ["no tag", ["- [x] #task Pick a host ^host", "  - TODO: compare"], -1, "*"],
    ["no TODO", [task, "  - Compare prices"], -1, "*"],
    ["tag in code", ["- [x] #task Pick a host `#agent` ^host", "  - TODO: compare"], -1, "*"],
    ["TODO of a nested task", [task, "  - [ ] #task Ask ^ask", "    - TODO: who?"], -1, "*"],
    ["Done to Cancelled", [task, "  - TODO: compare"], 1, "-"],
    ["Next to Done", [task.replace("[x]", "[*]"), "  - TODO: compare"], 1, "x"],
    ["Ready to In Progress", [task.replace("[x]", "[ ]"), "  - TODO: compare"], 1, "/"],
  ]) {
    const note = setup(source, 0);
    watchSideEffects(note);
    note.plugin.finalizeCycledClosedTasks = async () => {};
    assert.equal(note.plugin.handleCycleCommand(false, note.editor, note.view, direction), true, name);
    assert.ok(note.text().startsWith(`- [${mark}] #task Pick a host`), `${name}: ${note.text()}`);
    assert.deepEqual(cards, [], name);
  }
});

test("a child that changes under the card keeps the task closed", async () => {
  for (const [from, to] of [
    ["compare prices", "compare prices and terms"],
    ["  - TODO: compare prices", "  - TODO: compare prices\n  - TODO: ask Sam"],
    ["Pick a host #agent", "Pick two hosts #agent"],
  ]) {
    for (const act of [cycle, press]) {
      const note = setup(DONE, 1, { reply: (editor) => { swap(editor, from, to); return true; } });
      const calls = watchSideEffects(note);
      await act(note);
      assert.equal(note.text(), DONE.join("\n").replace(from, to), "only the other edit lands");
      assert.deepEqual([notices.slice(), calls], [[STALE], []]);
    }
  }
});

test("a task that moves under the card is the one that reopens", async () => {
  const note = setup(DONE, 1, { reply: (editor) => {
    // What the settle of an earlier tap does when the card takes the focus.
    const [head, task, child, other, end] = DONE;
    editor.transaction({ changes: [{
      from: { line: 0, ch: 0 }, to: { line: 4, ch: 0 }, text: [head, other, task, child, end].join("\n"),
    }] });
    editor.setCursor({ line: 1, ch: 4 });
    return true;
  } });
  await cycle(note);
  assert.deepEqual(cards, [ONE]);
  assert.equal(note.line("Name it"), DONE[3], "the task that took its place is untouched");
  assert.match(note.line("Pick a host"), /^- \[\*\] #task Pick a host #agent/);
  assert.equal(note.editor.getCursor().line, 2, "Tasks writes at the cursor, so it follows");
});

test("a second tap before the settle still reopens the right task", async () => {
  const source = [
    "---", "type: [[area]]", "---", "## Tasks", "", "### Ready",
    "- [x] #task Pick a host #agent ^host", "  - TODO: compare prices",
    "- [ ] #task Name it ^name", "- [ ] #task Tidy up ^tidy", "",
  ];
  let moved = null;
  const note = setup(source, 6, { path: "Areas/web.md", reply: (editor) => {
    // The card takes the focus, which flushes the settle of the first tap.
    note.tools.taskSettleApi().flushPending();
    moved = editor.getValue().split("\n").findIndex((line) => line.includes("Pick a host"));
    return true;
  } });
  note.plugin.finalizeCycledClosedTasks = async () => {};
  await cycle(note, 1);
  assert.match(note.editor.getLine(6), /^- \[-\] #task Pick a host/);
  await cycle(note, 1);
  assert.ok(moved > 6, "the settle moved the task under the card");
  assert.deepEqual(cards, [ONE]);
  assert.match(note.line("Pick a host"), /^- \[ \] #task Pick a host #agent/);
  for (const name of ["Name it", "Tidy up"]) assert.match(note.line(name), /^- \[ \] #task/);
  assert.match(note.editor.getLine(note.editor.getCursor().line), /Pick a host/);
  note.tools.taskSettleApi().flushPending();
});

test("Ctrl+Enter reopens a tagged task, and its side effects, only after a yes", async () => {
  const kept = setup(DONE, 1);
  const none = watchSideEffects(kept);
  assert.equal(await press(kept), false);
  assert.deepEqual([cards.slice(), kept.text(), none, notices], [[ONE], DONE.join("\n"), [], []]);

  const yes = setup(DONE, 1, { reply: true });
  const calls = watchSideEffects(yes);
  assert.equal(await press(yes), true);
  assert.equal(yes.line("Pick a host"), "- [ ] #task Pick a host #agent ^host");
  assert.deepEqual(calls, [
    "takeBackCtrlEnterTookReceipt", "restoreReopenedTaskReferences", "consumeSuccessorReopenReceipt",
  ]);
});

// The gesture guard of Ctrl+Enter stops Enter's release on its way to the card,
// so a card that waited for it could never be closed with Enter (bob-cli-13p.11).
test("a card opened by Ctrl+Enter takes the next Enter as a no", async () => {
  await press(setup(DONE, 1));
  assert.deepEqual(heldKeys, [[]]);
  await restore([refusal(REQUIRED, report("aaaaaaaaaaaa"))]);
  assert.deepEqual(heldKeys, [[]]);
  await cycle(setup(DONE, 1));
  assert.deepEqual(heldKeys, [["alt", "[", "]"]]);
});

test("a task and the task embedded in it are one question", async () => {
  const source = ["- [x] #task Lead #agent TODO: split it ![[other#^host]]", ""];
  const files = { "other.md": DONE.join("\n") };
  const kept = setup(source, 0, { files });
  assert.equal(await press(kept), false);
  assert.deepEqual(cards, ["Reopen 2 #agent tasks with 2 TODOs?"]);
  assert.deepEqual([kept.text(), kept.source("other.md")], [source.join("\n"), files["other.md"]]);

  const yes = setup(source, 0, { files, reply: true });
  assert.equal(await press(yes), true);
  assert.equal(cards.length, 1);
  assert.match(yes.text(), /^- \[ \] #task Lead/);
  assert.match(yes.source("other.md"), /^- \[ \] #task Pick a host #agent \^host$/m);
});

// --- Linked and embedded tasks ------------------------------------------------

const LINK = ["- Plan", "  - 🍅 ~~[[other#^host|Host]]~~", ""];

test("a linked task in another note asks, and is checked again inside the write", async () => {
  const files = { "other.md": DONE.join("\n") };
  const kept = setup(LINK, 1, { files });
  const none = watchSideEffects(kept);
  assert.deepEqual(await pressLink(kept), { resolved: true, changed: false });
  assert.deepEqual(cards, [ONE]);
  assert.deepEqual([kept.text(), kept.source("other.md"), none], [LINK.join("\n"), files["other.md"], []]);

  const yes = setup(LINK, 1, { files, reply: true });
  const calls = watchSideEffects(yes);
  assert.deepEqual(await pressLink(yes), { resolved: true, changed: true });
  assert.match(yes.source("other.md"), /^- \[ \] #task Pick a host #agent \^host$/m);
  assert.match(yes.text(), /🍅 \[\[other#\^host\|Host\]\]/, "the link is live again");
  assert.ok(calls.includes("restoreReopenedTaskReferences"));

  for (const [from, to, lands] of [
    ["compare prices", "compare terms", false],
    ["# Work", "# Work\n\nMoved down.", true],
  ]) {
    const note = setup(LINK, 1, { files, reply: () => {
      void note.harness.app.vault.process({ path: "other.md" }, (text) => text.replace(from, to));
      return true;
    } });
    assert.equal((await pressLink(note)).changed, lands, to);
    const text = files["other.md"].replace(from, to);
    assert.equal(note.source("other.md"), lands ? text.replace(/\[x\](.*?) \[completion:: .*?\]/, "[ ]$1") : text);
    assert.deepEqual(notices, lands ? [] : [STALE]);
  }
});

test("a linked task in this note never falls back to an older vault copy", async () => {
  const source = [...DONE.slice(0, 4), "- See [[#^host]]", ""];
  const yes = setup(source, 4, { reply: true });
  yes.editor.setCursor({ line: 4, ch: 9 });
  assert.equal((await pressLink(yes)).changed, true);
  assert.equal(yes.line("Pick a host"), "- [ ] #task Pick a host #agent ^host");

  const stale = setup(source, 4, { reply: (editor) => { swap(editor, "prices", "terms"); return true; } });
  stale.editor.setCursor({ line: 4, ch: 9 });
  assert.equal((await pressLink(stale)).changed, false);
  assert.match(stale.line("Pick a host"), /^- \[x\]/);
  assert.equal(stale.source(PATH), source.join("\n"), "the vault copy still matches, and is left alone");
  assert.deepEqual(notices, [STALE]);
});

test("cycling an embedded task or a dependency link asks", async () => {
  const files = { "other.md": DONE.join("\n") };
  for (const source of [
    ["- ![[other#^host]]", ""],
    ["- [ ] #task Launch ^launch", "  - ⛓ **DEPENDS ON:** [[other#^host]]", ""],
  ]) {
    const line = source.length - 2;
    const kept = setup(source, line, { files });
    kept.editor.setCursor({ line, ch: source[line].indexOf("other") });
    await cycle(kept);
    assert.deepEqual(cards, [ONE], source[line]);
    assert.equal(kept.source("other.md"), files["other.md"]);

    const yes = setup(source, line, { files, reply: true });
    yes.editor.setCursor({ line, ch: source[line].indexOf("other") });
    await cycle(yes);
    assert.match(yes.source("other.md"), /^- \[\*\] #task Pick a host #agent/m);
  }
});

// --- Counted cycles --------------------------------------------------------------

const RANGE = [
  "- [x] #task Pick a host #agent ^host",
  "  - TODO: compare prices",
  "- [x] #task Write the runbook ^runbook",
  "- [x] #task Name it #agent TODO(bryan): ask around",
  "- ![[other#^host]]",
  "- [ ] #task Tidy up #agent TODO: when? ^tidy",
  "",
];
const count = async (note, repeat, direction = -1) => {
  const changed = await note.plugin.cycleTaskStatusRange(note.editor, note.file, direction, repeat);
  await settled();
  return changed;
};

test("a counted cycle asks once, before its first write", async () => {
  const files = { "other.md": DONE.join("\n") };
  const kept = setup(RANGE, 0, { files });
  assert.equal(await count(kept, 4), false);
  assert.deepEqual(cards, ["Reopen 3 #agent tasks with 3 TODOs?"]);
  assert.deepEqual([kept.text(), kept.source("other.md")], [RANGE.join("\n"), files["other.md"]]);

  const yes = setup(RANGE, 0, { files, reply: true });
  assert.equal(await count(yes, 4), true);
  assert.equal(cards.length, 1);
  for (const name of ["Pick a host", "Write the runbook", "Name it"]) {
    assert.ok(yes.line(name).startsWith("- [*] #task"), yes.line(name));
  }
  assert.match(yes.source("other.md"), /^- \[\*\] #task Pick a host #agent/m);
  assert.equal(yes.line("Tidy up"), RANGE[5]);

  const quiet = setup(RANGE, 0, { files });
  assert.equal(await count(quiet, 3, 1), true, "Done to Cancelled closes nothing new and opens nothing");
  assert.deepEqual(cards, []);
});

test("a note that changes under the card ends a counted cycle", async () => {
  const note = setup(RANGE, 0, {
    files: { "other.md": DONE.join("\n") },
    reply: (editor) => { swap(editor, "- [x] #task Pick", "- New line\n- [x] #task Pick"); return true; },
  });
  assert.equal(await count(note, 4), false);
  assert.equal(note.text(), `- New line\n${RANGE.join("\n")}`);
  assert.deepEqual(notices, [STALE]);
});

test("one embedded task that changed stays closed while the rest of the range lands", async () => {
  const files = { "other.md": DONE.join("\n") };
  const note = setup(RANGE, 0, { files, reply: () => {
    void note.harness.app.vault.process({ path: "other.md" }, (text) => text.replace("prices", "terms"));
    return true;
  } });
  assert.equal(await count(note, 4), true);
  assert.ok(note.line("Name it").startsWith("- [*]"));
  assert.equal(note.source("other.md"), files["other.md"].replace("prices", "terms"));
  assert.deepEqual(notices, [STALE]);
});

// --- Pomodoros ---------------------------------------------------------------------

test("a reopened Pomodoro asks once about the closed tasks it takes with it", async () => {
  const day = [
    "## Pomodoros", "- [x] Focus (0900-0930)", "\t- 🍅 [[other#^host]]", "\t- 🍅 [[other#^name]]", "",
  ];
  const files = { "other.md": [
    "- [x] #task Pick a host #agent ^host", "  - TODO: compare prices",
    "- [x] #task Name it #agent TODO: ask Sam ^name", "",
  ].join("\n") };
  const kept = setup(day, 1, { files, path: "2026/20261223.md" });
  const none = watchSideEffects(kept);
  const reopen = (note) => note.plugin.reopenActivePomodoroTask(note.editor, note.file);
  assert.equal(await reopen(kept), false);
  assert.deepEqual(cards, ["Reopen 2 #agent tasks with 2 TODOs?"]);
  assert.deepEqual([kept.text(), kept.source("other.md"), none], [day.join("\n"), files["other.md"], []]);

  const yes = setup(day, 1, { files, path: "2026/20261223.md", reply: true });
  assert.equal(await reopen(yes), true);
  assert.equal(cards.length, 1, "both writes in one note share the answer");
  assert.equal(yes.source("other.md").match(/- \[ \] #task/g).length, 2);
  assert.match(yes.line("Focus"), /^- \[ \]/);
});

// --- Repeating tasks -----------------------------------------------------------------

const REPEAT = [
  "- [ ] #task Water the plants #agent [repeat:: every day] [due:: 2026-12-16] ^water",
  "\t- [ ] TODO: which ones?",
  "- [ ] #task Name it ^name",
  "",
];
// Closed for real, so the TODO sits on the next occurrence.
async function closedRepeat(options = {}) {
  const note = setup(REPEAT, 0, options);
  note.plugin.finalizeClosedTasks = async () => ({ successorNotice: null });
  assert.equal((await note.plugin.completeTaskAtCursor(note.editor)).ok, true);
  const line = note.text().split("\n").findIndex((entry) => entry.startsWith("- [x] #task Water"));
  assert.ok(line > 0);
  assert.ok(note.text().split("\n").findIndex((entry) => entry.includes("TODO")) < line, "the step moved on");
  note.editor.setCursor({ line, ch: 4 });
  notices.length = 0;
  return note;
}

test("a repeating task asks about the steps it takes back", async () => {
  for (const act of [press, cycle]) {
    const kept = await closedRepeat();
    const before = kept.text();
    await act(kept);
    assert.deepEqual(cards, [ONE]);
    assert.equal(kept.text(), before);
    assert.deepEqual(notices, []);

    const yes = await closedRepeat({ reply: true });
    await act(yes);
    assert.equal(cards.length, 1);
    assert.match(yes.text(), /^- \[ \] #task Water the plants #agent .*\^water\n/);
    assert.match(yes.text(), /\n\t- \[ \] TODO: which ones\?\n- \[ \] #task Name it/, "the step is back");
    assert.equal(yes.text().match(/Water the plants/g).length, 1, "the next occurrence is reversed");

    const stale = await closedRepeat({ reply: (editor) => { swap(editor, "which ones?", "which?"); return true; } });
    const text = stale.text().replace("which ones?", "which?");
    await act(stale);
    assert.equal(stale.text(), text);
    assert.deepEqual(notices, [STALE]);
  }
});

test("a counted cycle asks about a repeating task and the rows below it together", async () => {
  const rest = ["- [x] #task Pick a host #agent TODO: which? ^host", "- [x] #task Name it ^name", "- [x] #task Last ^last", ""];
  const range = async (reply) => {
    const note = setup([...REPEAT.slice(0, 2), ...rest], 0, { reply });
    note.plugin.finalizeClosedTasks = async () => ({ successorNotice: null });
    assert.equal((await note.plugin.completeTaskAtCursor(note.editor)).ok, true);
    const lines = note.text().split("\n");
    const line = lines.findIndex((entry) => entry.startsWith("- [x] #task Water"));
    note.editor.setCursor({ line, ch: 4 });
    notices.length = 0;
    return { ...note, before: note.text(), changed: await count(note, lines.length - 3 - line) };
  };
  const kept = await range(false);
  assert.deepEqual([kept.changed, kept.text(), cards.slice()], [
    false, kept.before, ["Reopen 2 #agent tasks with 2 TODOs?"],
  ]);
  // The reversal takes lines away above the rows that follow it.
  const yes = await range(true);
  assert.equal(yes.changed, true);
  assert.equal(yes.text().match(/Water the plants/g).length, 1);
  for (const name of ["Pick a host", "Name it"]) assert.match(yes.line(name), /^- \[\*\] #task/);
  assert.equal(yes.line("Last"), rest[2]);
  assert.deepEqual(notices, ["Reopened · next occurrence reversed"]);
});

test("a repeating task in another note is reopened only as it was shown", async () => {
  const closed = (await closedRepeat()).text();
  for (const [change, lands] of [[(text) => text, true], [(text) => text.replace("which ones?", "which?"), false]]) {
    const note = setup(["- See [[other#^water]]", ""], 0, { files: { "other.md": closed }, reply: () => {
      void note.harness.app.vault.process({ path: "other.md" }, change);
      return true;
    } });
    note.editor.setCursor({ line: 0, ch: 10 });
    assert.equal((await pressLink(note)).changed, lands);
    assert.deepEqual(cards, [ONE]);
    if (lands) assert.match(note.source("other.md"), /^- \[ \] #task Water the plants #agent/);
    else assert.equal(note.source("other.md"), change(closed));
  }
});

// --- Reopens that bob plans ----------------------------------------------------------

const report = (digest, total = 1) => ({
  digest, total, armed_count: 1, confirm: "bob …",
  title: `Reopen #agent task with ${total === 1 ? "1 TODO" : `${total} TODOs`}?`,
  subtitle: "work.md · Pick a host",
  consequence: "Reopening makes a live agent request and keeps the TODOs in the task.",
  tasks: [{ path: "work.md", line: 4, block_id: "host", title: "Pick a host", count: total, excerpts: ["TODO: compare"] }],
});
const refusal = (code, agentTodo) => ({
  schema_version: 1, ok: false, error: { code, message: `bob says ${code}` },
  ...(agentTodo ? { agent_todo: agentTodo } : {}),
});
const restored = (id = "host") => ({
  schema_version: 1, ok: true,
  moves: [{ source_path: "done/work_done.md", destination_path: "work.md", old_block_id: "host", new_block_id: id }],
});
const ARCHIVE = { "done/work_done.md": "- [x] #task Pick a host #agent ^host\n  - TODO: compare\n" };
const ARCHIVED_LINK = ["- Plan", "  - ~~[[done/work_done#^host|Host]]~~", ""];

async function restore(replies, options = {}) {
  const note = setup(ARCHIVED_LINK, 1, { files: ARCHIVE, ...options });
  const runs = [];
  const spawn = note.plugin.spawnBobTaskRestore;
  note.plugin.spawnBobTaskRestore = function run(path, id, context, digest) {
    return spawn.call(this, path, id, { ...context, bobExecFile: (_bob, args, _options, done) => {
      runs.push(args);
      const reply = replies[Math.min(runs.length, replies.length) - 1];
      done(reply.ok ? null : { code: 1 }, JSON.stringify(reply), "");
    } }, digest);
  };
  const restoredIds = [];
  note.plugin.restoreReopenedTaskReferences = async (identities) => { restoredIds.push(...identities); };
  note.plugin.showMovedDependentsReopenNotice = async () => {};
  note.result = await pressLink(note);
  assert.equal(note.source("done/work_done.md"), ARCHIVE["done/work_done.md"], "never rewritten here");
  return { ...note, runs, restoredIds };
}
const FIRST = ["task", "restore", "-o", "-r", "-f", "json", "done/work_done.md", "-b", "host"];
const REQUIRED = "agent_todo_confirmation_required";
const MISMATCH = "agent_todo_confirmation_mismatch";

test("an archived task asks with bob's report and passes its digest only after a yes", async () => {
  const kept = await restore([refusal(REQUIRED, report("aaaaaaaaaaaa", 2))]);
  assert.deepEqual(cards, ["Reopen #agent task with 2 TODOs?"], "bob's words, once");
  assert.deepEqual([kept.runs, kept.restoredIds, notices], [[FIRST], [], []]);
  assert.deepEqual(kept.result, { resolved: true, changed: false });
  assert.equal(kept.text(), ARCHIVED_LINK.join("\n"));

  // bob renamed the block because the note already had one like it.
  const yes = await restore([refusal(REQUIRED, report("aaaaaaaaaaaa")), restored("host-2")], { reply: true });
  assert.deepEqual(yes.runs, [FIRST, [...FIRST, "-A", "aaaaaaaaaaaa"]]);
  assert.equal(cards.length, 1);
  assert.deepEqual(yes.restoredIds, [{ path: "work.md", blockId: "host-2" }]);
  assert.match(yes.text(), / - \[\[done\/work_done#\^host\|Host\]\]/);
});

test("a mismatch needs a new yes, for the new report", async () => {
  const answers = [true, false];
  const kept = await restore([
    refusal(REQUIRED, report("aaaaaaaaaaaa")), refusal(MISMATCH, report("bbbbbbbbbbbb", 2)), restored(),
  ], { reply: () => answers.shift() });
  assert.deepEqual(cards, [ONE, "Reopen #agent task with 2 TODOs?"]);
  assert.equal(kept.runs.length, 2, "the second no stops there");
  assert.equal(kept.result.changed, false);

  const yes = await restore([
    refusal(REQUIRED, report("aaaaaaaaaaaa")), refusal(MISMATCH, report("bbbbbbbbbbbb", 2)), restored(),
  ], { reply: true });
  assert.deepEqual(yes.runs.map((args) => args.slice(9)), [[], ["-A", "aaaaaaaaaaaa"], ["-A", "bbbbbbbbbbbb"]]);
  assert.equal(yes.result.changed, true);
});

test("an archived restore that has nothing to ask, or can't, runs bob once", async () => {
  for (const [name, reply, changed, notice, options] of [
    ["an ordinary restore", restored(), true, null],
    ["a signed agent", refusal("agent_request_refused"), false, "bob says agent_request_refused"],
    ["a report the card can't draw", refusal(REQUIRED, { total: 1 }), false, `bob says ${REQUIRED}`],
    ["no Bob Navigation Hotkeys", refusal(REQUIRED, report("aaaaaaaaaaaa")), false, MISSING, { withNav: false }],
  ]) {
    const note = await restore([reply], { reply: true, ...options });
    assert.deepEqual(note.runs, [FIRST], name);
    assert.deepEqual(cards, [], name);
    assert.equal(note.result.changed, changed, name);
    if (notice instanceof RegExp) assert.match(notices.join("\n"), notice);
    else assert.deepEqual(notices, notice ? [notice] : [], name);
  }
});

const PROJECT = "projects/launch.md";
const project = (tag) => [
  "---", 'type: "[[project]]"', "---",
  `- [-] #task #prj Launch${tag} [cancelled:: 2026-12-20] ^prj`,
  "\t- TODO: pick a date",
  "- [-] #task Write it #agent TODO: where? [cancelled:: 2026-12-20] ^write",
  "",
];
async function reopenProject(tag, replies, options = {}) {
  const note = setup(project(tag), 3, { path: PROJECT, ...options });
  const calls = [];
  note.plugins["bob-ledger-tools"].api.projectLifecycle = {
    version: 1,
    capability: async () => options.capability || { ok: true },
    cancel: async () => assert.fail("not a cancel"),
    settle: async () => { calls.push("settle"); return { ok: true }; },
    reopen: async (...args) => {
      calls.push(args);
      return replies[Math.min(calls.length, replies.length) - 1];
    },
  };
  await cycle(note, 1);
  return { ...note, calls };
}
const REOPENED = {
  ok: true, report: { project: { name: "launch" }, restore: { tasks: 2, still_blocked: 0 } },
};
const refused = (code, agentTodo) => ({
  ok: false, code, message: `bob says ${code}`, agentTodo: agentTodo || null,
});

test("a tagged project asks with bob's report", async () => {
  const kept = await reopenProject(" #agent", [refused(REQUIRED, report("aaaaaaaaaaaa"))]);
  assert.deepEqual([cards.slice(), kept.calls, notices.slice()], [[ONE], [[PROJECT]], []]);

  const answers = [true, true];
  const yes = await reopenProject(" #agent", [
    refused(REQUIRED, report("aaaaaaaaaaaa")), refused(MISMATCH, report("bbbbbbbbbbbb", 2)), REOPENED,
  ], { reply: () => answers.shift() });
  assert.deepEqual(yes.calls, [
    [PROJECT], [PROJECT, { agentTodos: "aaaaaaaaaaaa" }], [PROJECT, { agentTodos: "bbbbbbbbbbbb" }],
  ]);
  assert.equal(cards.length, 2);
  assert.match(notices.join("\n"), /↺ Reopened launch · 2 tasks restored/);
  for (const note of [kept, yes]) assert.equal(note.text(), project(" #agent").join("\n"), "bob is the only writer");

  const signed = await reopenProject(" #agent", [refused("agent_request_refused")], { reply: true });
  assert.deepEqual([cards.slice(), signed.calls], [[], [[PROJECT]]]);
  assert.deepEqual(notices, ["bob says agent_request_refused"]);
  assert.equal(signed.text(), project(" #agent").join("\n"), "a refusal is never a local write");
});

test("an untagged project restores its cascade without a question", async () => {
  const note = await reopenProject("", [REOPENED]);
  assert.deepEqual([cards.slice(), note.calls], [[], [[PROJECT]]]);
  assert.match(notices.join("\n"), /↺ Reopened launch · 2 tasks restored/);
});

test("the local project fallback asks for itself", async () => {
  const capability = { ok: false, code: "unsupported" };
  const kept = await reopenProject(" #agent", [], { capability });
  assert.deepEqual([cards.slice(), kept.calls, notices.slice()], [[ONE], [], []]);
  assert.equal(kept.text(), project(" #agent").join("\n"));

  const yes = await reopenProject(" #agent", [], { capability, reply: true });
  assert.match(yes.line("Launch"), /^- \[ \] #task #prj Launch #agent/);
  assert.match(notices.join("\n"), /↺ Reopened launch locally/);

  const quiet = await reopenProject("", [], { capability });
  assert.deepEqual(cards, []);
  assert.match(quiet.line("Launch"), /^- \[ \] #task #prj Launch/);
});

// --- Without the guard -----------------------------------------------------------------

test("without Bob Navigation Hotkeys a reopen that may need the card stays closed", async () => {
  const files = { "other.md": DONE.join("\n") };
  for (const [source, line, act] of [
    [DONE, 1, cycle], [DONE, 1, press], [LINK, 1, pressLink], [RANGE, 0, (note) => count(note, 4)],
  ]) {
    const note = setup(source, line, { withNav: false, files });
    await act(note);
    assert.deepEqual([note.text(), note.source("other.md")], [source.join("\n"), files["other.md"]]);
    assert.equal(notices.length, 1);
    assert.match(notices[0], MISSING);
    assert.deepEqual(buttons, [], "the same key tries again");
  }
  const plain = setup(DONE.filter((text) => !text.includes("TODO")), 1, { withNav: false });
  await cycle(plain);
  assert.match(plain.line("Pick a host"), /^- \[\*\]/);
  assert.deepEqual(notices, []);
});
