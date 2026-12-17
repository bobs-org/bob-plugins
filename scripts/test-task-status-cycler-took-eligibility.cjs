// Took eligibility (plan:202612/took_ctrl_enter.md, phase eligibility):
// the cycler predicate mirrors bob-cli `check_eligibility` against the
// shared vectors. bob-cli owns `tests/fixtures/took/eligibility.json`;
// the copy under `plugins/task-status-cycler/scripts/fixtures/took/` is
// byte-for-byte identical and is never hand-edited. Every case not marked
// `rust_only` applies here (44 of 45 today).
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { helpers } = require("./task-status-cycler-harness.cjs");

const vectorsPath = path.join(
  __dirname,
  "../plugins/task-status-cycler/scripts/fixtures/took/eligibility.json",
);
const vectors = JSON.parse(fs.readFileSync(vectorsPath, "utf8"));

function snapshotFor(vector) {
  if (!vector.day_path) {
    return null;
  }
  const text = vector.notes && vector.notes[vector.day_path];
  if (typeof text !== "string") {
    return null;
  }
  return {
    path: vector.day_path,
    day: vector.today,
    text,
  };
}

function runVector(vector) {
  const taskText = vector.notes[vector.task_path];
  assert.equal(typeof taskText, "string", `${vector.name}: task note`);
  const result = helpers.checkTookEligibility({
    snapshot: snapshotFor(vector),
    taskText,
    settings: vector.settings || {},
    identity: vector.identity,
    taskPath: vector.task_path,
    mode: vector.mode,
    today: vector.today,
    resolver: helpers.createTookNotesResolver(vector.notes, {
      catalog: vector.catalog || [],
      plan: vector.plan || {},
    }),
  });
  const expected = vector.expected || {};
  if (expected.reason) {
    assert.equal(result.ok, false, `${vector.name}: expected refusal`);
    assert.equal(result.reason, expected.reason, `${vector.name}: reason`);
    return;
  }
  assert.equal(result.ok, true, `${vector.name}: unexpected ${result.reason}`);
  assert.equal(result.identity.path, vector.identity.path, `${vector.name}: identity path`);
  assert.equal(
    result.identity.block_id,
    vector.identity.block_id,
    `${vector.name}: identity block ID`,
  );
  assert.equal(result.source_line, expected.source_line, `${vector.name}: source line`);
  assert.equal(result.name, expected.name, `${vector.name}: placeholder name`);
  assert.equal(
    result.sibling_link_count,
    expected.sibling_link_count,
    `${vector.name}: sibling link count`,
  );
  assert.deepEqual(result.bullet_range, expected.bullet_range, `${vector.name}: bullet range`);
  assert.equal(
    result.effective_type,
    expected.effective_type,
    `${vector.name}: effective type`,
  );
  assert.equal(result.ledger_line, expected.ledger_line, `${vector.name}: ledger line`);
  assert.equal(
    result.placeholder_ordinal,
    expected.placeholder_ordinal,
    `${vector.name}: placeholder ordinal`,
  );
  assert.equal(
    result.clock.off_clock,
    expected.clock.off_clock,
    `${vector.name}: clock`,
  );
  assert.equal(
    result.clock.source,
    expected.clock.source,
    `${vector.name}: clock source`,
  );
  assert.equal(
    result.clock.conflict,
    expected.clock.conflict,
    `${vector.name}: clock conflict`,
  );
}

test("Took eligibility mirrors every shared vector except rust_only", () => {
  assert.ok(Array.isArray(vectors.cases) && vectors.cases.length > 0);
  const applicable = vectors.cases.filter((vector) => !vector.rust_only);
  assert.equal(applicable.length, 44);
  assert.equal(
    vectors.cases.filter((vector) => vector.rust_only).map((vector) => vector.name).join(),
    "ambiguous-basename-is-unresolved",
  );
  for (const vector of applicable) {
    runVector(vector);
  }
});

test("readTookTodaySnapshot treats a missing or invalid API as null", () => {
  assert.equal(helpers.readTookTodaySnapshot(null), null);
  assert.equal(helpers.readTookTodaySnapshot({}), null);
  assert.equal(
    helpers.readTookTodaySnapshot({
      snapshot: () => {
        throw new Error("missing");
      },
    }),
    null,
  );
  assert.equal(
    helpers.readTookTodaySnapshot({
      snapshot: () => ({ path: 1, day: "2026-12-16", text: "x" }),
    }),
    null,
  );
  const snapshot = Object.freeze({
    path: "2026/20261216.md",
    day: "2026-12-16",
    text: "## Pomodoros\n",
  });
  assert.equal(
    helpers.readTookTodaySnapshot({ snapshot: () => snapshot }),
    snapshot,
  );
});
