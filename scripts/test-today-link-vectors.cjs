// The shared Today-link vectors, run through the real Obsidian gestures. The
// source is bob-cli `tests/fixtures/today_links/vectors.json`; the copy here
// stays byte-identical to it.
const assert = require("node:assert/strict");
const test = require("node:test");
const vectors = require("./fixtures/today_links/vectors.json");
const { themesWith } = require("./question-tasks-harness.cjs");
const { atLocalTime, closePomodoro, todayVault, toggleTodayLink } = require("./today-links-harness.cjs");

const DAY = vectors.day_path;
const lineOf = (text, id) => text.split("\n").findIndex((line) => line.endsWith(`^${id}`));

// Ctrl+Shift+Enter with the cursor on the task.
async function toggle(testCase) {
  const vault = todayVault({
    notes: { ...testCase.notes, [DAY]: testCase.day },
    themes: testCase.type
      ? themesWith({ [testCase.note]: { type: "[[area]]", task_type: "BUILD" } }, {})
      : undefined,
  });
  const mints = testCase.gesture === "mint";
  await toggleTodayLink(vault, testCase.note, {
    line: mints ? 0 : lineOf(vault.store.get(testCase.note), testCase.block_id),
    newId: mints ? testCase.block_id : undefined,
    retype: Boolean(testCase.type),
  });
  return vault;
}

// Ctrl+Enter on the running Pomodoro.
async function work(testCase) {
  const vault = todayVault({ notes: { ...testCase.notes, [DAY]: testCase.day } });
  await closePomodoro(vault, DAY, 1);
  return vault;
}

const GESTURES = { toggle, retype: toggle, mint: toggle, work };

test("every vector names a known gesture and runner", () => {
  assert.equal(vectors.schema_version, 1);
  for (const { id, gesture, runners } of vectors.cases) {
    assert.ok(vectors.gestures[gesture], `${id} ${gesture}`);
    assert.ok(runners.length > 0 && runners.every((runner) => ["rust", "js"].includes(runner)), id);
    if (runners.includes("js")) assert.ok(GESTURES[gesture], `${id} has no Obsidian gesture`);
  }
});

for (const testCase of vectors.cases.filter(({ runners }) => runners.includes("js"))) {
  test(`${testCase.id} ${testCase.title}`, async (context) => {
    const vault = await atLocalTime(context.mock, vectors.date, vectors.now, () =>
      GESTURES[testCase.gesture](testCase));
    for (const [path, text] of Object.entries(testCase.notes_after)) {
      assert.equal(vault.store.get(path), text, `${testCase.id} ${path}`);
      if (text === testCase.notes[path]) {
        assert.ok(!vault.writes.includes(path), `${testCase.id} wrote ${path} without a change`);
      }
    }
    const day = typeof testCase.day_after === "string" ? testCase.day_after : testCase.day_after.js;
    assert.equal(vault.store.get(DAY), day, `${testCase.id} ledger`);
  });
}
