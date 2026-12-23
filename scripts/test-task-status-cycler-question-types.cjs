// A question keeps its type when a successor lands in a named Pomodoro
// (bob-cli-13r.1.8; bob-cli `docs/questions.md`). Runs against the real
// ledger-tools type API.
const assert = require("node:assert/strict");
const test = require("node:test");
const { themesWith } = require("./question-tasks-harness.cjs");
const { helpers } = require("./task-status-cycler-harness.cjs");

const NOTE = "sase.md";
const QUESTION = "- [?] #task Pair it [type:: QUESTION] ^pair";

function write(entry, { retype = true, config, line = QUESTION } = {}) {
  const themes = themesWith({ [NOTE]: { type: "[[area]]", task_type: "WRITE" } }, config);
  const shown = themes.effectiveTypeFor({ path: NOTE, line: 1, text: line });
  const result = helpers.resolveSuccessorThemeWrite({
    override: { kind: "new", name: entry, themeIntent: { deliberate: true, retype, shown } },
    task: { path: NOTE, line: 0, rawLine: line, blockId: "pair" },
    noteTexts: { [NOTE]: line },
    dailyLines: ["## Pomodoros"],
    dailyPath: "2026/20261222.md",
    themesApi: themes,
    ledgerApi: { caps: () => ({ exempt: ["PLAN"] }) },
  });
  return { task: result.themeEdit ? result.themeEdit.apply(line) : line, name: result.mergeName || result.destinationThemeName };
}

test("retargeting a question successor grows the name", () => {
  for (const retype of [true, false]) {
    assert.deepEqual(write("BUILD", { retype }), { task: QUESTION, name: "BUILD + QUESTION" });
    assert.deepEqual(write("MEET", { retype }), { task: QUESTION, name: "MEET" });
  }
  assert.deepEqual(write("BUILD + QUESTION"), { task: QUESTION, name: "BUILD + QUESTION" });
});

test("ordinary successors, and every successor while questions are off, retype as before", () => {
  const typed = "- [?] #task Pair it [type:: BUILD] ^pair";
  assert.deepEqual(write("BUILD", { config: {} }), { task: typed, name: "BUILD" });
  assert.deepEqual(
    write("BUILD", { line: "- [?] #task Pair it [type:: FIX] ^pair" }),
    { task: typed, name: "BUILD" },
  );
});
