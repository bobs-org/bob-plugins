// Question tasks (bob-cli-13r.1.8): the one rule for what counts as a
// question, and the type API every Pomodoro gesture asks. The cases mirror
// bob-cli `src/native/questions.rs`; the contract is bob-cli
// `docs/questions.md`.
const assert = require("node:assert/strict");
const test = require("node:test");
const { helpers, QUESTIONS, setConfig, makeQuestionPlugin } = require("./question-tasks-harness.cjs");

const NOTE = "dev.md";
const ASKS = "asks.md";
const DAY = "2026/20261222.md";
const NOTES = {
  [NOTE]: { type: "[[area]]", task_type: "BUILD" },
  [ASKS]: { type: "[[area]]", task_type: "QUESTION" },
  "loose.md": {},
};
const plugin = makeQuestionPlugin(NOTES);
const themes = plugin.pomodoroThemesApi();
const isQuestion = (path, text) =>
  Boolean(themes.effectiveTypeFor({ path, line: 1, text, asIfOpen: true })?.question);

test("the effective type decides", () => {
  setConfig({ questions: QUESTIONS });
  for (const [path, line, expected] of [
    [NOTE, "- [ ] #task Pair it? [type:: QUESTION] ^pair", true],
    [NOTE, "- [ ] #task Pair it [type:: question] ^pair", true],
    [NOTE, "- [ ] #task Pair it [theme:: QUESTION]", true],
    [NOTE, "  - [/] #task Pair it [type:: QUESTION] ^pair", true],
    [NOTE, "> - [ ] #task Pair it [type:: QUESTION]", true],
    [ASKS, "- [ ] #task Pair it ^pair", true],
    [ASKS, "- [ ] #task Pair it [type:: BUILD] ^pair", false],
    // Done and cancelled questions are still questions.
    [NOTE, "- [x] #task Pair it [type:: QUESTION] ^pair", true],
    [NOTE, "- [-] #task Pair it [type:: QUESTION] ^pair", true],
    // A question mark means nothing.
    [NOTE, "- [ ] #task Pair it? ^pair", false],
  ]) {
    assert.equal(isQuestion(path, line), expected, `${path}: ${line}`);
  }
});

test("a default type can be the question type", () => {
  setConfig({ plan: { default_type: "QUESTION" }, questions: QUESTIONS });
  assert.equal(isQuestion("loose.md", "- [ ] #task Pair it ^pair"), true);
  assert.equal(isQuestion(NOTE, "- [ ] #task Pair it ^pair"), false);
});

test("other task kinds never count", () => {
  setConfig({ questions: QUESTIONS });
  for (const [path, line] of [
    [NOTE, "- [ ] #task Ask [type:: QUESTION] [repeat:: every day]"],
    [NOTE, "- [ ] #task Ask [type:: QUESTION] (repeat:: every day)"],
    [NOTE, "- [ ] #task Ask [type:: QUESTION] 🔁 every day"],
    [NOTE, "- [ ] #task #ref Ask [type:: QUESTION] ^ref-ask"],
    [NOTE, "- [ ] #task Ask [type:: QUESTION] ^ref-ask"],
    [NOTE, "- [ ] #task #prj Ask [type:: QUESTION] ^prj"],
    [NOTE, "- [ ] #task #gtd #pre Ask [type:: QUESTION]"],
    [DAY, "- [ ] #task **0900-0930** Ask [type:: QUESTION] ^ask"],
    [NOTE, "- [ ] Ask [type:: QUESTION] ^ask"],
    [NOTE, "- #task Ask [type:: QUESTION] ^ask"],
    [NOTE, "- [ ] #tasks Ask [type:: QUESTION] ^ask"],
  ]) {
    assert.equal(isQuestion(path, line), false, `${path}: ${line}`);
  }
  // Outside a daily note a leading span is ordinary prose, and a time that
  // is no time of day names no event.
  assert.equal(isQuestion(NOTE, "- [ ] #task **0900-0930** Ask [type:: QUESTION] ^ask"), true);
  assert.equal(isQuestion(DAY, "- [ ] #task **0900-2460** Ask [type:: QUESTION] ^ask"), true);
  assert.equal(isQuestion(NOTE, "- [ ] #task Ask about #gtdx [type:: QUESTION] ^ask"), true);
});

test("nothing is a question while the block is absent or names no type", () => {
  const line = "- [ ] #task Pair it? [type:: QUESTION] ^pair";
  for (const config of [
    null,
    {},
    { types: { QUESTION: "auto" } },
    { questions: null },
    { questions: "QUESTION" },
    { questions: ["QUESTION"] },
    { questions: { album: "question" } },
    { questions: { type: "BUILD + QUESTION", album: "question" } },
    { questions: { type: "off", album: "question" } },
    { questions: { type: "agent", album: "question" } },
  ]) {
    setConfig(config);
    const suggestion = themes.effectiveTypeFor({ path: NOTE, line: 1, text: line });
    assert.equal(suggestion.theme.name, "QUESTION");
    assert.equal("question" in suggestion, false, JSON.stringify(config));
    assert.equal(isQuestion(ASKS, "- [ ] #task Pair it ^pair"), false);
    // Naming an entry retypes it, as it always has.
    assert.deepEqual(
      themes.planLanding({ field: { state: "set" }, effective: suggestion, destination: "FIX", retype: true }),
      { kind: "set", name: "FIX", key: "fix" },
    );
  }
});

test("a broken album or a half-saved config keeps the protection", () => {
  const line = "- [ ] #task Pair it [type:: QUESTION] ^pair";
  setConfig({ questions: { type: "question", album: 7 } });
  assert.equal(isQuestion(NOTE, line), true);
  setConfig({}, "{ half an edit");
  assert.equal(isQuestion(NOTE, line), true, "the last readable config stands");
  setConfig({});
  assert.equal(isQuestion(NOTE, line), false);
  setConfig({}, "{ half an edit");
  assert.equal(isQuestion(NOTE, line), false);
});

test("naming a Pomodoro grows its name for a question and never retypes it", () => {
  setConfig({ questions: QUESTIONS });
  const plan = (path, line, destination, options = {}) => {
    const effective = themes.effectiveTypeFor({ path, line: 1, text: line });
    const request = {
      field: themes.taskThemeOf(line), effective, inherited: effective.inherited || effective, destination, ...options,
    };
    const landing = themes.planLanding(request);
    if (options.retype) assert.deepEqual(themes.planRetype(request), landing);
    return landing;
  };
  const explicit = "- [ ] #task Pair it [type:: QUESTION] ^pair";
  for (const [path, line] of [[NOTE, explicit], [ASKS, "- [ ] #task Pair it ^pair"]]) {
    for (const options of [{ retype: true }, { retype: false }, { retype: true, tabPick: "build" }]) {
      assert.deepEqual(plan(path, line, "BUILD", options), { kind: "merge", name: "BUILD + QUESTION" });
    }
    assert.deepEqual(plan(path, line, "BUILD + QUESTION", { retype: true }), { kind: "consistent" });
    assert.deepEqual(plan(path, line, "MEET", { retype: true }), { kind: "keep" });
    assert.deepEqual(plan(path, line, "MEET"), { kind: "keep" });
  }
  assert.equal(plan(NOTE, "- [ ] #task Ship it [type:: FIX] ^ship", "WRITE", { retype: true }).kind, "set");
});

test("a question under MEET is an accepted mismatch", async () => {
  setConfig({ questions: QUESTIONS });
  const day = ["## Pomodoros", "- [ ] () — MEET", "\t- [[asks#^pair]]", "\t- [[dev#^ship]]"].join("\n");
  const notes = {
    [ASKS]: "- [ ] #task Pair it ^pair",
    [NOTE]: "- [ ] #task Ship it ^ship",
  };
  plugin.pomodoroThemeOpenEditorContent = (path) => notes[path] ?? null;
  plugin.progressMarkResolveTarget = (target) => `${target}.md`;
  const outcome = await themes.agreeLedgerEntries({ path: DAY, content: day });
  assert.equal(outcome.changed, false);
  assert.deepEqual(outcome.unrepaired.map((item) => [item.code, item.key]), [["meet_mismatch", "build"]]);

  const sources = plugin.taskTypeSources();
  assert.equal(helpers.ledgerTypeMarkKind("question", "MEET", sources, true), null);
  assert.equal(helpers.ledgerTypeMarkKind("question", "MEET", sources, false), "disagree");
  assert.equal(helpers.ledgerTypeMarkKind("question", "BUILD", sources, true), "disagree");
});
