// A question becomes Done only after its answer is filed (docs/question-tasks.md,
// "Closing a question"). Every gesture that closes tasks runs here against the
// real type rules of ledger-tools. The Answer Card and bob are stand-ins: like
// bob, this one writes the file on disk, and the editor shows it a moment later.
// `scripts/obsidian-question-close-e2e.cjs` runs the real ones.
"use strict";
const assert = require("node:assert/strict");
const test = require("node:test");
const { Platform: toolsPlatform, QUESTIONS, makeQuestionPlugin, setConfig } = require("./question-tasks-harness.cjs");
const {
  Platform, TaskStatusCyclerPlugin, helpers, notices, createInMemoryObsidianApp, createTextEditor,
  attachActiveMarkdownView, installTasksCloseCommand,
} = require("./task-status-cycler-harness.cjs");
const { createCancelApi } = require("./navigation-hotkeys-harness.cjs").helpers;

const DEV = "dev.md";
const DAY = "2026/20261223.md";
const PAIR = "- [/] #task How do I pair the gateway? [type:: QUESTION] ^pair";
const PORT = "- [/] #task Which port does it use? [type:: QUESTION]";
const BUILD = "- [/] #task Build the gateway [type:: BUILD] ^build";
const ANSWER = "\t- 🅰️ **ANSWER:** *2026-12-23 09:00* — Run the pair command.";
const FILED = `${ANSWER} · [[question/pair|❓ record]]`;
// One step before Done in the status cycle.
const next = (task) => task.replace("[/]", "[*]");
const YES = { filing: true };
const ESC = { cancel: true, error: null };

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(test, label) {
  for (let turn = 0; turn < 200; turn += 1) {
    if (test()) return;
    await wait(5);
  }
  assert.fail(`never happened: ${label}`);
}

function world(notes, {
  active = DEV, line = 0, ch = 3, config = { questions: QUESTIONS }, card = YES, bob = null, records = [],
  answers = true,
} = {}) {
  // Ledger Tools reads JSON here, and the cycler, asked only without it, YAML.
  if (answers) setConfig(config);
  else setConfig(config, "questions:\n  type: QUESTION\n  album: question\n");
  notices.length = 0;
  const sources = Object.fromEntries(Object.entries(notes).map(([path, rows]) => [path, rows.join("\n")]));
  const harness = createInMemoryObsidianApp(sources);
  const { app } = harness;
  const editor = createTextEditor(sources[active], { line, ch });
  const plugin = new TaskStatusCyclerPlugin();
  const { file, view } = attachActiveMarkdownView(plugin, harness, editor, active);
  const { doneCommand, executed } = installTasksCloseCommand(plugin, editor);
  const at = {
    app, plugin, editor, file, view, executed, doneCommand, log: [], opened: [], filed: [], closed: [], walks: [],
    records: new Set(records), card, bob, took: { status: "bypass" },
    disk: (path) => harness.getSource(path),
    row: (needle, text = editor.getValue()) => text.split("\n").find((entry) => entry.includes(needle)),
  };

  const find = app.metadataCache.getFirstLinkpathDest;
  app.metadataCache.getFirstLinkpathDest = (link) => (at.records.has(link) ? { path: `${link}.md` } : find(link));
  const tools = makeQuestionPlugin(Object.fromEntries(Object.keys(notes).map((path) => [path, {}])));
  tools.app.metadataCache.getFirstLinkpathDest = app.metadataCache.getFirstLinkpathDest;
  if (answers) {
    app.plugins.plugins["bob-ledger-tools"].api.answers = {
      ...tools.answerCardApi(),
      open: async (request) => {
        at.log.push("answer");
        at.opened.push(request);
        return at.card.filing ? { filing: { locator: request.locator } } : at.card;
      },
      finish: async ({ locator }) => {
        at.log.push("file");
        if (at.bob) return at.bob;
        const [, path, id] = /^(.*?\.md)(?:#\^(.+)|@[0-9a-f]{8}(?:~\d+)?)$/.exec(locator);
        const rows = at.disk(path).split("\n");
        const line = rows.findIndex((row) => (id ? row.endsWith(`^${id}`) : row.includes("Which port")));
        const block = id || "port";
        if (!id) rows[line] += ` ^${block}`;
        const answer = rows[line + 1]?.startsWith("\t- 🅰️") ? line + 1 : 0;
        const record = `question/${block}`;
        rows.splice(line + 1, answer ? 1 : 0, `${ANSWER} · [[${record}|❓ record]]`);
        at.filed.push([record, at.records.has(record) ? "updated" : "filed"]);
        at.records.add(record);
        await app.vault.modify(app.vault.getAbstractFileByPath(path), rows.join("\n"));
        setTimeout(() => {
          if (path !== active) return;
          const last = editor.lastLine();
          editor.replaceRange(rows.join("\n"), { line: 0, ch: 0 }, { line: last, ch: editor.getLine(last).length });
        }, 30);
        return { ok: true, question: { note: path, line: line + 1, block_id: block } };
      },
    };
  }

  plugin.referenceMutationQueue = Promise.resolve();
  plugin.scheduleCenterEditorLineInView = () => {};
  plugin.openTookCaptureBeforeClose = async () => {
    at.log.push("took");
    return at.took;
  };
  plugin.settleTookCaptureAfterClose = async () => ({ status: "bypass" });
  plugin.finalizeClosedTasks = async (identities) => {
    at.log.push("successors");
    at.closed.push(...identities);
    return {};
  };
  // Ctrl+Enter from a walk, which has to hear back exactly once.
  at.ctrlEnter = () => plugin.runCtrlEnterTaskRowGesture({
    editor, activeFile: file, view, taskStatus: plugin.getActiveTaskStatus(editor), reviewOrigin: {},
    walk: { continue: async (_origin, outcome) => { at.walks.push(outcome && outcome.kind); } },
  });
  return at;
}

function assertUntouched(at, notes) {
  for (const [path, rows] of Object.entries(notes)) assert.equal(at.disk(path), rows.join("\n"), path);
  assert.deepEqual([at.filed, at.closed, at.executed], [[], [], []]);
}

// --- One question ---------------------------------------------------------------

test("Ctrl+Enter asks, takes the time, files, and then closes", async () => {
  const at = world({ [DEV]: ["# Dev", PAIR, ANSWER, BUILD] }, { line: 1 });
  assert.equal(await at.ctrlEnter(), true);
  assert.deepEqual(at.log, ["answer", "took", "file", "successors"]);
  assert.deepEqual(at.opened[0], {
    locator: "dev.md#^pair", title: "How do I pair the gateway?", note: DEV, openingKeys: ["Control", "Enter"],
  });
  assert.deepEqual(at.editor.getValue().split("\n"), ["# Dev", PAIR.replace("[/]", "[x]"), FILED, BUILD]);
  assert.deepEqual(at.closed.map(({ path, blockId }) => [path, blockId]), [[DEV, "pair"]]);
  assert.deepEqual(at.walks, ["complete"], "the walk advances once");
  assert.deepEqual(notices, []);
});

test("Esc on either card leaves every file as it was", async () => {
  const notes = { [DEV]: ["# Dev", PAIR, ANSWER] };
  let at = world(notes, { line: 1, card: ESC });
  assert.equal(await at.ctrlEnter(), false);
  assert.deepEqual(at.log, ["answer"]);
  assert.deepEqual(at.walks, [null]);
  assertUntouched(at, notes);

  at = world(notes, { line: 1 });
  at.took = { status: "cancelled" };
  assert.equal(await at.ctrlEnter(), false);
  assert.deepEqual(at.log, ["answer", "took"]);
  assertUntouched(at, notes);
  assert.deepEqual(notices, []);
});

test("a question without a block ID is named by its text and closed with its new ID", async () => {
  const at = world({ [DEV]: ["# Dev", PORT, BUILD] }, { line: 1 });
  assert.equal(await at.ctrlEnter(), true);
  assert.match(at.opened[0].locator, /^dev\.md@[0-9a-f]{8}$/);
  assert.equal(at.row("Which port"), `${PORT.replace("[/]", "[x]")} ^port`);
  assert.deepEqual(at.closed.map(({ blockId }) => blockId), ["port"]);
});

test("a close that fails leaves the question open, and closing again keeps one record", async () => {
  const at = world({ [DEV]: ["# Dev", PAIR] }, { line: 1 });
  at.plugin.setActiveCheckboxStatus = () => false;
  assert.equal(await at.ctrlEnter(), false);
  assert.deepEqual(at.editor.getValue().split("\n"), ["# Dev", PAIR, FILED]);

  delete at.plugin.setActiveCheckboxStatus;
  at.plugin.ctrlEnterGesturePendingKeyup = false;
  assert.equal(await at.ctrlEnter(), true);
  assert.deepEqual(at.filed, [["question/pair", "filed"], ["question/pair", "updated"]]);
  assert.deepEqual(at.editor.getValue().split("\n"), ["# Dev", PAIR.replace("[/]", "[x]"), FILED]);
});

test("a filing that bob refuses keeps the question open and says why", async () => {
  const notes = { [DEV]: [PAIR] };
  const at = world(notes, { bob: { cancel: true, error: { ok: false, code: "lock_busy", message: "The vault is locked." } } });
  assert.equal(await at.ctrlEnter(), false);
  assertUntouched(at, notes);
  assert.deepEqual(notices, ["❓ Not closed — The vault is locked."]);
});

test("a close stops when the note changes while bob files", async () => {
  const at = world({ [DEV]: ["# Dev", PAIR] }, { line: 1 });
  const { answers } = at.app.plugins.plugins["bob-ledger-tools"].api;
  const { finish } = answers;
  answers.finish = async (filing) => {
    const done = await finish(filing);
    const rows = at.disk(DEV).split("\n").map((row) => row.replace("- [/] #task How", "- [-] #task How"));
    await at.app.vault.modify(at.file, rows.join("\n"));
    setTimeout(() => {
      const last = at.editor.lastLine();
      at.editor.replaceRange(rows.join("\n"), { line: 0, ch: 0 }, { line: last, ch: at.editor.getLine(last).length });
    }, 40);
    return done;
  };
  assert.equal(await at.ctrlEnter(), false);
  assert.match(at.row("How do I"), /^- \[-\]/);
  assert.match(notices[0], /its note changed before the task could close/);
});

// --- Every other gesture ----------------------------------------------------------

test("a review walk's completion files first", async () => {
  const at = world({ [DEV]: [PAIR, BUILD] });
  const result = await at.plugin.completeTaskAtCursor(at.editor);
  assert.equal(result.ok, true);
  assert.deepEqual(at.log, ["answer", "file", "successors"]);
  assert.match(at.row("How do I"), /^- \[x\]/);

  const kept = world({ [DEV]: [PAIR] }, { card: ESC });
  assert.deepEqual(await kept.plugin.completeTaskAtCursor(kept.editor), { ok: false, reason: "answer-not-filed" });
  assertUntouched(kept, { [DEV]: [PAIR] });
});

test("cycling into Done opens the card; any other step does not", async () => {
  const at = world({ [DEV]: ["# Dev", next(PAIR), BUILD] }, { line: 1 });
  assert.equal(at.plugin.handleCycleCommand(false, at.editor, at.view, 1), true);
  await until(() => at.closed.length || /\[x\]/.test(at.row("How do I")), "the cycle into Done");
  assert.deepEqual(at.opened[0].openingKeys, ["Alt", "[", "]"]);
  assert.deepEqual(at.filed, [["question/pair", "filed"]]);

  const early = world({ [DEV]: ["# Dev", PAIR] }, { line: 1 });
  early.plugin.handleCycleCommand(false, early.editor, early.view, 1);
  await wait(20);
  assert.match(early.row("How do I"), /^- \[\*\]/);
  assert.deepEqual(early.log, []);
});

test("cancelling a question asks nothing", async () => {
  const at = world({ [DEV]: [PAIR.replace("[/]", "[x]")] });
  at.plugin.handleCycleCommand(false, at.editor, at.view, 1);
  await wait(20);
  assert.match(at.row("How do I"), /^- \[-\]/);
  assert.deepEqual([at.opened, at.filed], [[], []]);
  assert.deepEqual((await at.plugin.askQuestionClose([
    { path: DEV, text: PAIR, line: 1, lineText: PAIR, before: "/", after: "-" },
  ])).filing, null);
});

test("a cancelled question steps back to Done only when its answer is filed", async () => {
  const cancelled = PAIR.replace("[/]", "[-]");
  for (const [active, rows] of [[DEV, ["# Dev", cancelled]], [DAY, ["# Day", "- ![[dev#^pair]]"]]]) {
    const at = world({ [DEV]: ["# Dev", cancelled], [active]: rows }, { active, line: 1 });
    at.plugin.handleCycleCommand(false, at.editor, at.view, -1);
    await until(() => notices.length, "the refusal");
    assert.match(notices[0], /reopen the question first/);
    assertUntouched(at, { [DEV]: ["# Dev", cancelled] });
  }
  const filed = world({ [DEV]: ["# Dev", cancelled, FILED] }, { line: 1, records: ["question/pair"] });
  filed.plugin.handleCycleCommand(false, filed.editor, filed.view, -1);
  await until(() => /^- \[x\]/.test(filed.row("How do I")), "the step back");
  assert.deepEqual([filed.opened, notices], [[], []]);
});

for (const [shape, line, gesture] of [
  ["a Task Link", "- [[dev#^pair]]", (at) => at.plugin.handleActiveTaskBlockLinkOpenDone(at.editor, at.file)],
  ["an embed", "- ![[dev#^pair]]", (at) => at.plugin.handleActiveTaskBlockLinkOpenDone(at.editor, at.file)],
]) {
  test(`Ctrl+Enter on ${shape} files in the question's own note`, async () => {
    const notes = { [DAY]: ["# Day", line], [DEV]: ["# Dev", PAIR, BUILD] };
    const at = world(notes, { active: DAY, line: 1 });
    assert.deepEqual(await gesture(at), { resolved: true, changed: true });
    assert.deepEqual(at.log.slice(0, 3), ["answer", "took", "file"]);
    assert.match(at.disk(DEV), /# Dev\n- \[x\] #task How do I .*\^pair\n\t- 🅰️ .*❓ record\]\]\n- \[\/\] #task Build/);

    const kept = world(notes, { active: DAY, line: 1, card: ESC });
    assert.deepEqual(await gesture(kept), { resolved: true, changed: false });
    assertUntouched(kept, notes);
  });
}

test("cycling an embed into Done files first", async () => {
  const at = world({ [DAY]: ["# Day", "- ![[dev#^pair]]"], [DEV]: [next(PAIR)] }, { active: DAY, line: 1 });
  at.plugin.handleCycleCommand(false, at.editor, at.view, 1);
  await until(() => /^- \[x\]/.test(at.disk(DEV)), "the embedded close");
  assert.deepEqual(at.log.slice(0, 2), ["answer", "file"]);
  assert.match(at.disk(DEV), /❓ record\]\]$/);
});

test("a click on a question's checkbox opens one card", async () => {
  const at = world({ [DEV]: ["# Dev", PAIR] }, { line: 1 });
  let release;
  const { answers } = at.app.plugins.plugins["bob-ledger-tools"].api;
  const { open } = answers;
  answers.open = async (request) => {
    await new Promise((resolve) => { release = resolve; });
    return open(request);
  };
  const input = {
    closest: (selector) => (selector === "input.task-list-item-checkbox" ? input
      : selector === "li.task-list-item" ? { getAttribute: () => "1" } : null),
  };
  let native = 0;
  const event = (type) => at.plugin.cyclerMailCloseGuardClick({
    target: input, type, preventDefault() { native += 1; }, stopPropagation() {},
  });
  assert.deepEqual(["pointerdown", "mousedown"].map(event), [true, true]);
  await until(() => release, "the card");
  assert.equal(event("click"), true, "the end of the same click");
  assert.equal(native, 3);
  release();
  await until(() => at.closed.length, "the close");
  assert.equal(at.opened.length, 1);
  assert.match(at.row("How do I"), /^- \[x\]/);

  // Esc leaves the caret where it was, too.
  const kept = world({ [DEV]: ["# Dev", PAIR] }, { line: 0, ch: 2, card: ESC });
  kept.plugin.cyclerMailCloseGuardClick({ target: input, type: "click" });
  await until(() => kept.plugin.cyclerMailCloseClickPending === false, "the click is over");
  assert.equal(kept.opened.length, 1);
  assertUntouched(kept, { [DEV]: ["# Dev", PAIR] });
  const { line, ch } = kept.editor.getCursor();
  assert.deepEqual([line, ch], [0, 2]);

  const plain = world({ [DEV]: ["# Dev", BUILD] }, { line: 1 });
  assert.equal(plain.plugin.cyclerMailCloseGuardClick({ target: input, type: "click" }), false, "Obsidian keeps it");
});

// Reading view hides its editor, which lags behind the note and is never saved.
test("a click in Reading view closes through the shown editor, and goes back", async () => {
  for (const card of [YES, ESC]) {
    const at = world({ [DEV]: ["# Dev", PAIR] }, { card });
    const shown = [];
    let mode = "preview";
    const { view } = at;
    at.editor.replaceRange("stale\n", { line: 0, ch: 0 }, { line: 0, ch: 0 });
    at.editor.setValue ||= (text) => {
      const last = at.editor.lineCount() - 1;
      at.editor.replaceRange(text, { line: 0, ch: 0 }, { line: last, ch: at.editor.getLine(last).length });
    };
    // Any element outside the editor is placed at its end.
    at.editor.cm = { dom: { contains: () => false }, posAtDOM: () => 0, state: { doc: { lineAt: () => ({ number: 1 }) } } };
    Object.assign(view, {
      getMode: () => mode, getState: () => ({ mode }), getViewData: () => at.disk(DEV),
      getEphemeralState: () => ({ scroll: 7 }), setEphemeralState: (state) => shown.push(state.scroll),
      setState: async (state, { history }) => {
        mode = state.mode;
        shown.push(mode, history);
      },
      previewMode: { renderer: { getSectionInfo: () => ({ lineStart: 1 }) } },
    });
    const row = { getAttribute: () => "0" };
    const input = { closest: (selector) => (selector === "input.task-list-item-checkbox" ? input : selector === "li.task-list-item" ? row : null) };
    assert.equal(at.plugin.cyclerMailCloseGuardClick({ target: input, type: "click" }), true);
    await until(() => at.plugin.cyclerMailCloseClickPending === false, "the click is over");
    assert.equal(at.opened.length, 1);
    assert.match(at.row("How do I"), card === YES ? /^- \[x\]/ : /^- \[\/\]/);
    assert.deepEqual(shown, ["source", false, "preview", false, 7]);
  }
});

test("a pane in Reading view is no editor to write to", () => {
  const at = world({ [DAY]: ["# Day"], [DEV]: [PAIR] }, { active: DAY });
  let mode = "source";
  const pane = { file: { path: DEV }, editor: createTextEditor(PAIR), getMode: () => mode };
  at.app.workspace.getLeavesOfType = () => [{ view: at.view }, { view: pane }];
  const open = () => [
    at.plugin.getOpenMarkdownEditors().has(DEV), helpers.cyclerTookCaptureViews(at.app, { taskPath: DEV }).byPath.size,
  ];
  assert.deepEqual(open(), [true, 1]);
  mode = "preview";
  assert.deepEqual(open(), [false, 0]);
});

// --- Several tasks ----------------------------------------------------------------

test("a counted cycle that closes several tasks refuses an unfiled question", async () => {
  const notes = { [DEV]: [PAIR, BUILD].map(next) };
  const at = world(notes);
  assert.equal(await at.plugin.cycleTaskStatusRange(at.editor, at.file, 1, 1), false);
  assertUntouched(at, notes);
  assert.equal(at.editor.getValue(), notes[DEV].join("\n"));
  assert.deepEqual(notices, ["❓ Nothing closed — file this answer first: “How do I pair the gateway?”"]);

  const both = world({ [DEV]: [PAIR, PORT].map(next) });
  await both.plugin.cycleTaskStatusRange(both.editor, both.file, 1, 1);
  assert.deepEqual(notices, [
    "❓ Nothing closed — file these answers first: “How do I pair the gateway?”, “Which port does it use?”",
  ]);
});

test("a group closes when every question in it is filed", async () => {
  const at = world({ [DEV]: [next(PAIR), FILED, next(BUILD)] }, { records: ["question/pair"] });
  assert.equal(await at.plugin.cycleTaskStatusRange(at.editor, at.file, 1, 2), true);
  assert.deepEqual([at.opened, notices], [[], []]);
  assert.deepEqual(at.editor.getValue().match(/^- \[.\]/gm), ["- [x]", "- [x]"]);

  // A link that reaches no record is not a filed answer.
  const lost = world({ [DEV]: [next(PAIR), FILED, next(BUILD)] });
  assert.equal(await lost.plugin.cycleTaskStatusRange(lost.editor, lost.file, 1, 2), false);
});

test("a counted cycle that closes only the question files, then cycles every row", async () => {
  const ready = "- [ ] #task Order the cable ^cable";
  const at = world({ [DEV]: [ready, next(PORT), ready.replace("cable ^cable", "case ^case"), BUILD] });
  assert.equal(await at.plugin.cycleTaskStatusRange(at.editor, at.file, 1, 2), true);
  assert.equal(at.opened.length, 1);
  assert.deepEqual(at.filed, [["question/port", "filed"]]);
  const rows = at.editor.getValue().split("\n");
  assert.deepEqual(rows.filter((row) => row.startsWith("- [")).map((row) => row.slice(0, 5)), ["- [/]", "- [x]", "- [/]", "- [/]"]);
  assert.match(rows[2], /❓ record\]\]$/);
});

test("a Pomodoro that closes one question files it; one that closes more refuses", async () => {
  const day = (...links) => ["## Pomodoros", "", "- [ ] (**0900-0930**) — QUESTION", ...links, "", "## Tasks"];
  const at = world({ [DAY]: day("\t- ![[dev#^pair]]"), [DEV]: [PAIR, BUILD] }, { active: DAY, line: 2 });
  assert.equal(await at.plugin.completeActivePomodoroTask(at.editor, at.file), true);
  assert.deepEqual(at.log.slice(0, 2), ["answer", "file"]);
  assert.match(at.disk(DEV), /^- \[x\] #task How do I/);
  assert.match(at.row("0900"), /^- \[x\]/);

  const notes = { [DAY]: day("\t- ![[dev#^pair]]", "\t- ![[dev#^build]]"), [DEV]: [PAIR, BUILD] };
  const group = world(notes, { active: DAY, line: 2 });
  assert.equal(await group.plugin.completeActivePomodoroTask(group.editor, group.file), false);
  assertUntouched(group, notes);
  assert.equal(group.editor.getValue(), notes[DAY].join("\n"));
  assert.match(notices[0], /How do I pair the gateway\?/);
});

test("a question in the Pomodoro's own note moves the rows below it", async () => {
  const at = world({
    [DAY]: ["## Tasks", PAIR, "", "## Pomodoros", "", "- [ ] (**0900-0930**) — QUESTION", "\t- ![[#^pair]]"],
  }, { active: DAY, line: 5 });
  assert.equal(await at.plugin.completeActivePomodoroTask(at.editor, at.file), true);
  assert.match(at.row("How do I"), /^- \[x\]/);
  assert.match(at.row("0900"), /^- \[x\]/);
});

for (const [shape, question, id] of [["with", PAIR, "pair"], ["without", PORT, "port"]]) {
  test(`marking an offered question Done files it first (${shape} a block ID)`, async () => {
    const apply = (at, lines, dropped = []) => {
      const text = at.disk(DEV);
      const noteTexts = new Map([[DEV, text]]);
      const table = helpers.buildSuccessorNoteDigestTable(noteTexts);
      const offers = [...lines, ...dropped].map((line) => {
        const task = helpers.tasksFromDocuments([{ path: DEV, text }]).find((row) => row.line === line);
        const key = helpers.assignSuccessorOfferKeys([task], table).get(task);
        return { key, text: task.text, notePath: DEV, status: task.status, group: "hand_off", line, task, noteText: text };
      });
      return at.plugin.applyOfferClosesNow({
        closes: offers.map(({ key, line }) => ({ key, outcome: dropped.includes(line) ? "cancelled" : "done" })),
        offers,
        offersByKey: new Map(offers.map((offer) => [offer.key, offer])),
        expectedLines: new Map(offers.map(({ key, line }) => [key, text.split("\n")[line]])),
        noteTexts,
        context: {
          dailyBefore: [], dailyAfter: [], dailyPath: "", dependencySnapshotAvailable: true, noteTexts,
          today: "2026-12-23", markUnblockedLine: (line) => line,
        },
      });
    };
    const setup = (options) => {
      const at = world({ [DAY]: ["# Day"], [DEV]: ["# Dev", question, BUILD] }, { active: DAY, ...options });
      at.app.plugins.plugins["bob-navigation-hotkeys"] = {
        api: { successors: { version: 4, pick() {} }, cancel: createCancelApi() },
      };
      return at;
    };
    const at = setup();
    const result = await apply(at, [1]);
    assert.equal(result.offer_closes.length, 1, JSON.stringify([at.log, result]));
    assert.equal(result.offer_close_refused, null);
    // The card's row is resolved by what it showed, and a jump finds the task by what it is now.
    const [resolved] = result.resolved;
    assert.deepEqual([resolved.line, resolved.raw, resolved.blockId], [1, question, id]);
    assert.equal(resolved.afterLine, at.disk(DEV).split("\n")[1]);
    assert.deepEqual(at.log.slice(0, 2), ["answer", "file"]);
    assert.match(at.disk(DEV), /# Dev\n- \[x\] #task .*\n\t- 🅰️ .*❓ record\]\]\n- \[\/\] #task Build/);

    // Filing moves the row below, which this pass cancels.
    const both = setup();
    assert.equal((await apply(both, [1], [2])).offer_closes.length, 2);
    assert.match(both.disk(DEV), /# Dev\n- \[x\] #task .*\n\t- 🅰️ .*❓ record\]\]\n- \[-\] #task Build/);

    const kept = setup({ card: ESC });
    assert.deepEqual((await apply(kept, [1])).offer_closes, []);
    assertUntouched(kept, { [DEV]: ["# Dev", question, BUILD] });

    const group = setup();
    assert.deepEqual((await apply(group, [1, 2])).offer_closes, []);
    assertUntouched(group, { [DEV]: ["# Dev", question, BUILD] });
    assert.match(notices[0], /^❓ Nothing closed — file this answer first/);
  });
}

test("a writer that finishes a task as a side effect gets the reason to stop", () => {
  const at = world({ [DEV]: [PAIR, BUILD] });
  const close = (after, line = 1) => ({
    path: DEV, text: at.disk(DEV), line, lineText: at.disk(DEV).split("\n")[line - 1], before: "/", after,
  });
  assert.match(at.plugin.questionCloseRefusal([close("x")]), /file this answer first: “How do I pair the gateway\?”/);
  assert.equal(at.plugin.questionCloseRefusal([close("-")]), null, "cancelling needs no answer");
  assert.equal(at.plugin.questionCloseRefusal([close("x", 2)]), null);
});

// --- Without bob, or without questions ----------------------------------------------

test("without an up-to-date card a question stays open, and other tasks close", async () => {
  for (const answers of [undefined, { version: 1, open() {}, file() {} }]) {
    const at = world({ [DEV]: [PAIR] }, { answers: false });
    if (answers) at.app.plugins.plugins["bob-ledger-tools"].api.answers = answers;
    else delete at.app.plugins.plugins["bob-ledger-tools"];
    assert.equal(await at.ctrlEnter(), false);
    assertUntouched(at, { [DEV]: [PAIR] });
    assert.deepEqual(notices, ["❓ Not closed — filing a question's answer needs an up-to-date Bob Ledger Tools"]);

    const other = world({ [DEV]: [BUILD] }, { answers: false });
    assert.equal(await other.ctrlEnter(), true);
    assert.deepEqual(notices, []);
  }
});

test("an old bob refuses the close with its reason", async () => {
  const error = { ok: false, code: "unsupported", message: "This bob can't file answers yet." };
  const at = world({ [DEV]: [PAIR] }, { card: { cancel: true, error } });
  assert.equal(await at.ctrlEnter(), false);
  assertUntouched(at, { [DEV]: [PAIR] });
  assert.deepEqual(notices, ["❓ Not closed — This bob can't file answers yet."]);
});

test("on mobile a question closes with a notice", async () => {
  Platform.isDesktopApp = toolsPlatform.isDesktopApp = false;
  try {
    const at = world({ [DEV]: [PAIR] });
    assert.equal(await at.ctrlEnter(), true);
    assert.match(at.row("How do I"), /^- \[x\]/);
    assert.deepEqual([at.opened, at.filed], [[], []]);
    assert.deepEqual(notices, ["❓ Closing without a filed answer; `bob questions check` lists it on the desktop"]);

    const filed = world({ [DEV]: [PAIR, FILED] }, { records: ["question/pair"] });
    assert.equal(await filed.ctrlEnter(), true);
    assert.deepEqual(notices, []);
  } finally {
    Platform.isDesktopApp = toolsPlatform.isDesktopApp = true;
  }
});

test("without the questions block every gesture closes as before", async () => {
  const at = world({ [DEV]: [PAIR, BUILD] }, { config: {} });
  assert.equal(await at.ctrlEnter(), true);
  assert.deepEqual(at.log, ["took", "successors"]);
  const group = world({ [DEV]: [PAIR, BUILD].map(next) }, { config: {} });
  assert.equal(await group.plugin.cycleTaskStatusRange(group.editor, group.file, 1, 1), true);
  assert.deepEqual([group.opened, notices], [[], []]);
  assert.deepEqual(group.editor.getValue().match(/^- \[.\]/gm), ["- [x]", "- [x]"]);
});
