// What closing a question needs from ledger-tools (docs/question-tasks.md,
// "Closing a question"): `api.answers` says what a question is and whether its
// answer is filed, files until bob has it, and Accept & close files first.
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
  assert.equal(answers.version, 3);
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
  at.plugin.app.vault.read = async () => text;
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
