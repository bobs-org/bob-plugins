// What closing a question needs from ledger-tools (docs/question-tasks.md,
// "Closing a question"): `api.answers` says what a question is and whether its
// answer is filed, files until bob has it, changes the question's note, and
// Accept & close settles first.
"use strict";
const assert = require("node:assert/strict");
const test = require("node:test");
const { Platform, helpers, QUESTIONS, setConfig, makeQuestionPlugin } = require("./question-tasks-harness.cjs");

const DEV = "dev.md";
const RUN = "agents/2026/demo.md";
const ASK = "- [/] #task Pair it? [type:: QUESTION] ^pair";
const answer = (link) => `\t- 🅰️ **ANSWER:** *2026-12-23 09:00* — Run it.${link ? ` · [[${link}|❓ record]]` : ""}`;
const NOTES = {
  [DEV]: { type: "[[area]]", task_type: "BUILD" },
  "asks.md": { type: "[[area]]", task_type: "QUESTION" },
  "question/pair.md": {},
  "ref/pair.md": {},
  [RUN]: { type: "agent", state: "review", task: "[[dev#^pair]]" },
};

function make() {
  setConfig({ questions: QUESTIONS });
  const plugin = makeQuestionPlugin(NOTES);
  return { plugin, answers: plugin.answerCardApi() };
}

test("a question is named and known to be filed", () => {
  const { answers } = make();
  const at = (rows, line = 1, path = DEV) => answers.question({ path, text: rows.join("\n"), line });
  assert.equal(answers.version, 4);
  assert.deepEqual(at([ASK]), { title: "Pair it?", filed: false, declined: false });
  assert.deepEqual(at(["# Dev", ASK, answer("question/pair")], 2), { title: "Pair it?", filed: true, declined: false });
  for (const [why, ...rows] of [
    ["an answer without a record", answer()],
    ["a record that is gone", answer("question/gone")],
    ["a record in another album", answer("ref/pair")],
    ["two answers", answer("question/pair"), answer("question/pair")],
    ["another task's answer", "- [ ] #task Next ^next", answer("question/pair")],
  ]) assert.equal(at([ASK, ...rows]).filed, false, why);
  // A closed one is still a question, and a note can make its tasks ones.
  assert.equal(at([ASK.replace("[/]", "[-]")]).filed, false);
  assert.equal(at(["- [ ] #task Pair it ^pair"], 1, "asks.md").title, "Pair it");
  assert.equal(at(["- [ ] #task Pair it ^pair"]), null);
  assert.equal(at([ASK], 9), null);
  assert.equal(answers.question(), null);
});

test("a declined question says so, unless a record holds its answer", () => {
  const { answers } = make();
  const state = (...rows) => {
    const { filed, declined } = answers.question({ path: DEV, text: [ASK, ...rows].join("\n"), line: 1 });
    return [filed, declined];
  };
  const MARK = " · ❓ no record";
  assert.deepEqual(state(answer() + MARK), [false, true]);
  assert.deepEqual(state(`\t- 🅰️ **ANSWER:** *2026-12-30 14:05*${MARK}`), [false, true], "no answer is needed");
  assert.deepEqual(state(answer("question/pair") + MARK), [true, false]);
  assert.deepEqual(state(answer("question/gone") + MARK), [false, true]);
  assert.deepEqual(state(`${answer()} ❓ no record`), [false, false], "without the dot it is part of the answer");
  assert.deepEqual(state(answer() + MARK, answer()), [false, false]);
});

test("without the questions block nothing is a question", () => {
  const { answers } = make();
  setConfig({});
  assert.equal(answers.question({ path: DEV, text: ASK, line: 1 }), null);
});

test("a phone goes by the type's usual name, and by any record", (t) => {
  const { answers } = make();
  setConfig(null);
  Platform.isDesktopApp = false;
  t.after(() => { Platform.isDesktopApp = true; });
  const at = (...rows) => answers.question({ path: DEV, text: rows.join("\n"), line: 1 });
  assert.deepEqual(at(ASK), { title: "Pair it?", filed: false, declined: false });
  assert.equal(at(ASK, answer("question/pair")).filed, true);
  assert.equal(at("- [ ] #task Build it [type:: BUILD]"), null);
  assert.equal(at("- [ ] #task Ask [type:: QUESTION] [repeat:: every day]"), null);
});

// The card and bob, scripted: each `cards` entry settles one card, and each
// `replies` entry is what bob says to one filing.
function script({ plugin }, { cards = [], replies = [] }) {
  const log = [];
  plugin.answerCardOpen = async (request) => {
    log.push(["card", request.locator, request.error]);
    plugin.lastCard = request;
    return cards.shift();
  };
  plugin.answerCardFile = async () => {
    log.push(["file"]);
    return replies.shift();
  };
  return log;
}
const LOCATOR = "dev.md#^pair";
const YES = { filing: { locator: LOCATOR, question: { title: "Pair it?", note: DEV } } };
const NO = { cancel: true, error: null };
const FILED = { ok: true, action: "filed", question: { note: DEV, line: 1, block_id: "pair" } };
const FAILED = { ok: false, code: "digest_mismatch", message: "The answer changed." };

test("finish asks again with the reason until the answer is filed", async () => {
  const at = make();
  const log = script(at, { cards: [YES], replies: [FAILED, FILED] });
  assert.equal(await at.plugin.answerCardApi().finish(YES.filing), FILED);
  assert.deepEqual(log, [["file"], ["card", LOCATOR, "The answer changed."], ["file"]]);

  const stopped = make();
  const stops = script(stopped, { cards: [NO], replies: [FAILED] });
  assert.equal(await stopped.plugin.answerCardApi().finish(YES.filing), NO);
  assert.deepEqual(stops, [["file"], ["card", LOCATOR, "The answer changed."]]);
});

// An open Agent Card on a run in review, and the bob command it would run.
function accept(options, text = ASK) {
  const at = make();
  at.log = script(at, options);
  const { vault } = at.plugin.app;
  let disk = text;
  vault.read = async () => disk;
  vault.process = async (_file, change) => {
    disk = change(disk);
    at.log.push(["note", disk.split("\n")[1]]);
  };
  at.plugin.agentCardSpawnJson = async (args) => {
    at.log.push(["bob", ...args.slice(0, 2)]);
    return { ok: true, report: { changed: true } };
  };
  const modal = {
    file: { path: RUN }, stem: "demo", model: { cardActionsEnabled: true, agentStem: "demo", pill: { state: "review" } },
    agentCardHasAction: () => true,
    agentCardActionStarted: () => { modal.agentCardActionPending = true; },
    agentCardActionFinished: (ok) => {
      modal.agentCardActionPending = false;
      at.log.push(["done", ok]);
    },
  };
  at.run = (action = "accept") => at.plugin.agentCardRunAction(modal, action);
  return at;
}

test("Accept & close files the answer, then accepts", async () => {
  const at = accept({ cards: [YES], replies: [FILED] });
  assert.equal((await at.run()).ok, true);
  assert.deepEqual(at.log, [["card", LOCATOR, undefined], ["file"], ["bob", "agents", "accept"], ["done", true]]);
});

test("Accept & close has the note's change on disk before bob accepts", async () => {
  const text = [ASK, answer()].join("\n");
  for (const [mark, filing, reply] of [
    [`${answer()} · ❓ no record`, { declined: true }, { action: "declined" }],
    [answer("question/pair"), {}, { action: "filed" }],
  ]) {
    const noteEdit = { path: DEV, line: 1, before: [ASK, answer()], after: [ASK, mark] };
    const at = accept({ cards: [{ filing: { ...YES.filing, ...filing } }], replies: [{ ...FILED, ...reply, noteEdit }] }, text);
    assert.equal((await at.run()).ok, true);
    assert.deepEqual(at.log, [["card", LOCATOR, undefined], ["file"], ["note", mark], ["bob", "agents", "accept"], ["done", true]]);
    assert.deepEqual(at.plugin.lastCard, {
      locator: LOCATOR, title: "Pair it?", note: DEV, text, line: 1, decline: true, leaveNote: true, openingKeys: ["Enter"],
    });
  }
});

// --- The change to the note --------------------------------------------------------

const change = (before, after, line = 1) => ({ path: DEV, line, before, after });
const put = (text, edit) => {
  const at = helpers.answerCardPlaceEdit(text, edit);
  return at && text.slice(0, at.from) + at.insert + text.slice(at.to);
};

test("an edit goes only where the note holds exactly the lines bob read", () => {
  const edit = change([ASK, answer()], [ASK, answer("question/pair")], 2);
  const note = ["# Dev", ASK, answer(), "- [ ] #task Next", ""];
  assert.equal(put(note.join("\n"), edit), ["# Dev", ASK, answer("question/pair"), "- [ ] #task Next", ""].join("\n"));
  assert.equal(put(note.join("\r\n"), edit), ["# Dev", ASK, answer("question/pair"), "- [ ] #task Next", ""].join("\r\n"));
  assert.equal(put(note.slice(0, 3).join("\n"), edit), ["# Dev", ASK, answer("question/pair")].join("\n"), "without a last newline");
  assert.equal(put([...note.slice(0, 3), "", "\tSomething else"].join("\n"), edit)?.split("\n").length, 5);
  for (const [why, ...rows] of [
    ["a line above", "# Dev", "", ...note.slice(1)],
    ["another answer", "# Dev", ASK, answer().replace("Run", "Walk"), ...note.slice(3)],
    ["a status", "# Dev", ASK.replace("[/]", "[x]"), ...note.slice(2)],
    ["a detail at the end", ...note.slice(0, 3), "\t\t- And more.", ...note.slice(3)],
    ["a note at the end", ...note.slice(0, 3), "\t- A note.", ...note.slice(3)],
    ["a missing answer", "# Dev", ASK],
  ]) assert.equal(put(rows.join("\n"), edit), null, why);
});

test("only what differs is replaced, so a caret in the row stays", () => {
  const text = [ASK, answer()].join("\n");
  assert.deepEqual(helpers.answerCardPlaceEdit(text, change([ASK, answer()], [ASK, `${answer()} · ❓ no record`])), {
    from: text.length, to: text.length, insert: " · ❓ no record",
  });
  assert.equal(put("- a\n- a", change(["- a"], ["- a", "- a"])), "- a\n- a\n- a", "a change that repeats what is there");
});

// The note in `panes` editors and on disk. Obsidian saves one when asked to.
function open(texts, disk = texts[0]) {
  const { plugin } = make();
  const at = { plugin, disk, saves: 0, stuck: 0 };
  const { vault, workspace } = plugin.app;
  const view = (text) => {
    const editor = {
      getValue: () => text,
      replaceRange: (insert, from, to) => {
        const offset = ({ line, ch }) => text.split("\n").slice(0, line).reduce((sum, row) => sum + row.length + 1, ch);
        text = text.slice(0, offset(from)) + insert + text.slice(offset(to));
      },
    };
    const save = async () => {
      at.saves += 1;
      if (at.stuck-- <= 0) at.disk = text;
    };
    return { file: { path: DEV }, editor, save, getMode: () => at.mode || "source" };
  };
  at.views = texts.map(view);
  workspace.getLeavesOfType = () => at.views.map((shown) => ({ view: shown }));
  vault.read = async () => at.disk;
  vault.process = async (_file, next) => { at.disk = next(at.disk); };
  return at;
}
const MARKED = `${answer()} · ❓ no record`;
const NOTE = [ASK, answer()].join("\n");
const DONE = [ASK, MARKED].join("\n");
const DECLINED = { locator: LOCATOR, request: { locator: LOCATOR }, declined: true, question: { ...YES.filing.question, line: 1 } };
const declined = { ...DECLINED, noteEdit: change([ASK, answer()], [ASK, MARKED]) };

test("the change is made in the editor and saved, or on disk for a closed note", async () => {
  const shown = open([NOTE]);
  const { drafts } = { drafts: shown.plugin.answerCardDrafts() };
  drafts.set(LOCATOR, {});
  const done = await shown.plugin.answerCardApi().settle(declined);
  assert.deepEqual([done.ok, done.action, done.note], [true, "declined", { path: DEV, text: DONE, line: 1 }]);
  assert.deepEqual([shown.views[0].editor.getValue(), shown.disk, shown.saves, drafts.size], [DONE, DONE, 1, 0]);

  const closed = open([], NOTE);
  assert.equal((await closed.plugin.answerCardSettle(declined)).note.text, DONE);
  assert.equal(closed.disk, DONE);

  // The editor behind Reading view lags, and Obsidian never saves it.
  const reading = open(["old text"], NOTE);
  reading.mode = "preview";
  assert.equal((await reading.plugin.answerCardSettle(declined)).ok, true);
  assert.deepEqual([reading.disk, reading.views[0].editor.getValue(), reading.saves], [DONE, "old text", 0]);

  // Already declined: nothing to change, and the note is still handed back.
  const same = open([DONE]);
  const kept = await same.plugin.answerCardSettle({ ...DECLINED, noteEdit: null });
  assert.deepEqual([kept.ok, kept.action, kept.note, same.saves], [true, "unchanged", { path: DEV, text: DONE, line: 1 }, 0]);
});

test("a save that Obsidian skips is asked for again", async () => {
  const at = open([NOTE]);
  at.stuck = 1;
  assert.equal((await at.plugin.answerCardSettle(declined)).ok, true);
  assert.deepEqual([at.disk, at.saves], [DONE, 2]);

  const never = open([NOTE]);
  never.stuck = 9;
  never.plugin.answerCardOpen = async (request) => ({ cancel: true, error: null, said: request.error });
  assert.equal((await never.plugin.answerCardSettle(declined)).said, "Obsidian could not save the question's note.");
});

test("two panes get a moment to agree, and are never guessed between", async () => {
  const late = open([NOTE, "old text"]);
  setTimeout(() => { late.views.pop(); }, 60);
  assert.equal((await late.plugin.answerCardSettle(declined)).ok, true);

  const split = open([NOTE, "old text"]);
  const { cancel, error } = await split.plugin.answerCardSettle(declined);
  assert.deepEqual([cancel, error.code], [true, "panes_differ"]);
  assert.equal(split.disk, NOTE);
});

test("a changed answer comes back to the card", async () => {
  const at = open([NOTE.replace("Run it.", "Walk it.")]);
  const asked = [];
  at.plugin.answerCardRun = async () => ({ ok: false, code: "digest_mismatch", message: "The answer changed." });
  at.plugin.answerCardOpen = async (request) => { asked.push(request.error); return NO; };
  assert.equal(await at.plugin.answerCardSettle(declined), NO);
  assert.deepEqual(asked, ["The answer changed."]);
});

test("a retry never writes a second time, and stops at another root", async () => {
  const edit = (text) => change([text, answer()], [text, answer("question/pair")]);
  const renamed = ASK.replace("Pair it?", "Pair them?");
  for (const [form, ok] of [
    [{ ready: true, files: [], root: { link: "[[dev]]" } }, true],
    [{ ready: true, files: [], root: { link: "[[home]]" } }, false],
    [{ ready: true, files: [{ path: "question/pair.md" }], root: { link: "[[dev]]" } }, false],
  ]) {
    const at = open([[renamed, answer()].join("\n")]);
    const runs = [];
    at.plugin.answerCardRun = async (request, dryRun) => {
      runs.push([dryRun, request.guard]);
      const question = { note: DEV, line: 1 };
      return { ok: true, report: { action: "filed", changed: true, question, form, note_edit: edit(dryRun ? renamed : ASK) } };
    };
    at.plugin.answerCardOpen = async (request) => ({ cancel: true, error: null, said: request.error });
    const done = await at.plugin.answerCardSettle({
      locator: LOCATOR, request: { locator: LOCATOR, guard: "g" }, question: YES.filing.question, opened: { decline: true, leaveNote: true },
      form: { files: [], root: { link: "[[dev]]" } },
    });
    assert.deepEqual(runs, [[false, "g"], [true, ""]]);
    assert.equal(done.ok === true, ok);
    if (!ok) assert.equal(done.said, "The question's root or its record just changed. Check it again.");
  }
});

test("Esc on either card accepts nothing", async () => {
  const first = accept({ cards: [NO] });
  assert.equal((await first.run()).code, "answer_not_filed");
  assert.deepEqual(first.log, [["card", LOCATOR, undefined], ["done", false]]);

  const second = accept({ cards: [YES, NO], replies: [FAILED] });
  assert.equal((await second.run()).code, "answer_not_filed");
  assert.deepEqual(second.log, [["card", LOCATOR, undefined], ["file"], ["card", LOCATOR, "The answer changed."], ["done", false]]);
});

test("other tasks and other actions open no Answer Card", async () => {
  const build = accept({}, ASK.replace("QUESTION", "BUILD"));
  await build.run();
  const drop = accept({});
  await drop.run("drop");
  const off = accept({});
  setConfig({});
  await off.run();
  assert.deepEqual([build, drop, off].map(({ log }) => log), [
    [["bob", "agents", "accept"], ["done", true]],
    [["bob", "agents", "drop"], ["done", true]],
    [["bob", "agents", "accept"], ["done", true]],
  ]);
});

test("a bob that still finds no filed answer says where to file it", () => {
  assert.match(helpers.agentCardActionNotice("accept", { ok: false, code: "question_answer_required" }), /File this question's answer first/);
});
