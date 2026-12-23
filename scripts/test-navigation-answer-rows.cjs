// The answer row (`- 🅰️ **ANSWER:** …`) in the navigation writers that no
// shared vector covers: link slots, project promotion and the split refusal.
// Contract: bob-cli `docs/questions.md`.
const test = require("node:test");
const assert = require("node:assert/strict");
const { helpers } = require("./navigation-hotkeys-harness.cjs");

const ANSWER = "\t- 🅰️ **ANSWER:** *2026-12-21 10:02 · 🤖 cfg-2* — Yes · [[question/engine|❓ record]]";

test("new link lines go below a leading Cancel Log and answer, each with its details", () => {
  const lines = [
    "- [ ] #task Which engine? ^engine",
    "\t- ❌ **CANCEL LOG**",
    "\t\t- *2026-12-20* — duplicate",
    ANSWER,
    "\t\t- because it is simpler",
    "\t- [ ] A requirement",
  ];
  assert.equal(helpers.getDependencyInsertLine(lines, 0), 5);
  assert.equal(helpers.blocksInsertLine(lines, 0), 5);
  for (const kind of ["links", "linked-from"]) {
    assert.deepEqual({ ...helpers.relationInsertSlot(lines, 0, kind) }, { lineIndex: 5, indent: "\t" }, kind);
  }
  // Alone, and with nothing after it.
  assert.equal(helpers.getDependencyInsertLine([lines[0], ANSWER], 0), 2);
  // A nested answer belongs to its own task, and a note is no answer.
  const nested = [lines[0], "\t- [ ] #task Child", `\t${ANSWER}`, "\t- 🅰️ ANSWER without its bold label"];
  assert.equal(helpers.getDependencyInsertLine(nested, 0), 1);
  assert.equal(helpers.relationInsertSlot(nested, 0, "links").lineIndex, 1);
});

test("a promoted question's answer becomes a project note without its marker", () => {
  const seed = helpers.buildProjectSeedFromChildBullets(
    [ANSWER, "\t\t- because it is simpler", "\t- a loose note"],
    "2026-12-21",
  );
  assert.equal(seed.lossless, true);
  assert.deepEqual(seed.taskLines, []);
  assert.deepEqual(seed.sections, [{
    title: "Notes",
    noteLines: [
      "- *2026-12-21 10:02 · 🤖 cfg-2* — Yes · [[question/engine|❓ record]]",
      "\t- because it is simpler",
      "- a loose note",
    ],
  }]);
});

test("an answer that would not read as a note keeps its marker when promoted", () => {
  for (const text of ["", "[ ] a checkbox", "**Notes**", "🛠️ **WORK LOG**"]) {
    const line = `\t- 🅰️ **ANSWER:** ${text}`;
    const { sections } = helpers.buildProjectSeedFromChildBullets([line], "2026-12-21");
    assert.deepEqual(sections[0].noteLines, [line.slice(1)], JSON.stringify(text));
  }
});
