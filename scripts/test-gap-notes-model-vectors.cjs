const assert = require("node:assert/strict");
const test = require("node:test");
const { helpers } = require("./ledger-tools-harness.cjs");
const {
  ALL_GROUPS,
  CONSUMER_GROUPS,
  IMPLEMENTED_GROUPS,
  assertGapNotesParseVector,
  assertGapNotesWriteVector,
  readGapNotesVectors,
  validateGapNotesVectors,
} = require("./gap-notes-model-vectors.cjs");

test("canonical gap notes fixture validates every group, mode, and runner", () => {
  const fixture = readGapNotesVectors("bob-ledger-tools");
  assert.deepEqual(Object.keys(fixture.groups).sort(), ALL_GROUPS.slice().sort());
  assert.deepEqual(
    Object.fromEntries(ALL_GROUPS.map((group) => [group, fixture.groups[group].length])),
    { rows: 18, write: 21, join: 19, offer: 13 },
  );
  assert.throws(() => validateGapNotesVectors({ ...fixture, groups: { ...fixture.groups, surprise: [] } }), /unknown gap notes vector group/);
  const badMode = structuredClone(fixture);
  badMode.groups.rows[0].mode = "scan";
  assert.throws(() => validateGapNotesVectors(badMode), /unknown mode/);
  const badRunner = structuredClone(fixture);
  badRunner.groups.rows[0].runners = ["javascript"];
  assert.throws(() => validateGapNotesVectors(badRunner), /unknown runner/);
});

test("join and offer vectors stay Rust-owned with explicit coverage", () => {
  const fixture = readGapNotesVectors("bob-ledger-tools");
  const coverage = Object.fromEntries(["join", "offer"].map((group) => [
    group,
    { cases: fixture.groups[group].length, modes: Array.from(new Set(fixture.groups[group].map((row) => row.mode))).sort() },
  ]));
  assert.deepEqual(coverage, {
    join: { cases: 19, modes: ["join"] },
    offer: { cases: 13, modes: ["offer"] },
  });
  assert.deepEqual(IMPLEMENTED_GROUPS, ["rows", "write"]);
  assert.deepEqual(CONSUMER_GROUPS["bob-ledger-tools"], ["rows", "write"]);
  assert.deepEqual(CONSUMER_GROUPS["bob-cli"], ["rows", "write", "join", "offer"]);
});

test("ledger-tools runs every canonical gap notes rows vector", () => {
  const fixture = readGapNotesVectors("bob-ledger-tools");
  const model = helpers.gapNotesModel;
  assert.ok(model, "ledger-tools exports gapNotesModel");
  for (const testCase of fixture.groups.rows) assertGapNotesParseVector(model, testCase, assert);
});

test("ledger-tools runs every canonical gap notes write vector", () => {
  const fixture = readGapNotesVectors("bob-ledger-tools");
  const model = helpers.gapNotesModel;
  for (const testCase of fixture.groups.write) assertGapNotesWriteVector(model, testCase, assert);
});
