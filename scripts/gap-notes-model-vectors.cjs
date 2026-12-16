// Shared driver for the canonical bob-cli Gap Notes vectors.
const fs = require("node:fs");
const path = require("node:path");

const { bobCliFixturePath } = require("./bob-cli-checkout.cjs");

const CANONICAL_DIR = bobCliFixturePath("gap_notes");
const FIXTURE_DIR = path.join(__dirname, "..", "plugins", "bob-ledger-tools", "scripts", "fixtures", "gap_notes");
const ALL_GROUPS = Object.freeze(["rows", "write", "join", "offer"]);
const IMPLEMENTED_GROUPS = Object.freeze(["rows", "write"]);
const CONSUMER_GROUPS = Object.freeze({
  "bob-ledger-tools": Object.freeze(["rows", "write"]),
  "bob-cli": Object.freeze(["rows", "write", "join", "offer"]),
});
const MODES = Object.freeze({
  rows: ["parse"],
  write: ["apply"],
  join: ["join"],
  offer: ["offer"],
});
const RUNNERS = Object.freeze(["rust", "js"]);

function validateGapNotesVectors(fixture) {
  if (!fixture || typeof fixture !== "object" || fixture.schema_version !== 1) {
    throw new Error("gap notes vectors must use schema_version 1");
  }
  const groups = fixture.groups;
  if (!groups || typeof groups !== "object" || Array.isArray(groups)) {
    throw new Error("gap notes vectors must contain groups");
  }
  const names = Object.keys(groups);
  for (const name of names) {
    if (!ALL_GROUPS.includes(name)) throw new Error("unknown gap notes vector group: " + name);
  }
  for (const required of ALL_GROUPS) {
    if (!Array.isArray(groups[required])) throw new Error("missing gap notes vector group: " + required);
  }
  for (const [group, cases] of Object.entries(groups)) {
    for (const testCase of cases) {
      if (!testCase || typeof testCase.id !== "string" || !testCase.id) throw new Error("gap notes vector has no id");
      if (!MODES[group].includes(testCase.mode)) throw new Error(group + " has unknown mode: " + testCase.mode);
      if (!Array.isArray(testCase.runners) || !testCase.runners.length) throw new Error(testCase.id + " has no runners");
      for (const runner of testCase.runners) {
        if (!RUNNERS.includes(runner)) throw new Error(testCase.id + " has unknown runner: " + runner);
      }
      if (!testCase.input || typeof testCase.input !== "object") {
        throw new Error(testCase.id + " is missing input");
      }
      const expected = testCase.expected;
      if (group === "offer" || group === "join") {
        if (expected !== null && (typeof expected !== "object" || Array.isArray(expected))) {
          throw new Error(testCase.id + " has a malformed expected output");
        }
      } else if (!expected || typeof expected !== "object" || Array.isArray(expected)) {
        throw new Error(testCase.id + " is missing input or expected output");
      }
    }
  }
  return fixture;
}

function readGapNotesVectors(pluginId) {
  const directory = path.join(__dirname, "..", "plugins", pluginId, "scripts", "fixtures", "gap_notes");
  return validateGapNotesVectors(JSON.parse(fs.readFileSync(path.join(directory, "vectors.json"), "utf8")));
}

function assertGapNotesParseVector(model, testCase, assert) {
  const sections = model.parseAllSections(testCase.input.note);
  const expected = testCase.expected;
  assert.equal(sections.length ? sections[0].headerNumber : null, expected.header, testCase.id + " header");
  assert.deepEqual(sections.slice(1).map((section) => section.headerNumber), expected.duplicates, testCase.id + " duplicate headers");
  assert.deepEqual(sections.flatMap((section) => section.rows).map((row) => ({
    line: row.line,
    kind: row.kind,
    hhmm: row.hhmm,
    text: row.text,
    children: row.children,
    malformed_reason: row.malformedReason,
    duplicate_pin: row.duplicatePin,
    too_long: row.tooLong,
  })), expected.rows, testCase.id + " rows");
}

function pinMinutesOf(pinText, testCase) {
  if (typeof pinText !== "string" || !/^\d{1,2}:\d{2}$/.test(pinText)) {
    throw new Error(testCase.id + " has a pin without HH:MM shape");
  }
  const [hour, minute] = pinText.split(":").map(Number);
  return hour * 60 + minute;
}

function assertGapNotesWriteVector(model, testCase, assert) {
  const input = testCase.input;
  const expected = testCase.expected;
  const pin = pinMinutesOf(input.pin, testCase);
  if (input.op === "upsert") {
    const result = model.upsert(input.note, pin, input.text);
    if (expected.refusal !== null && expected.refusal !== undefined) {
      assert.equal(result.ok, false, testCase.id + " refuses");
      assert.equal(result.refusal, expected.refusal, testCase.id + " refusal");
      return;
    }
    assert.equal(result.ok, true, testCase.id + " applies");
    assert.equal(result.postimage, expected.note, testCase.id + " postimage");
    return;
  }
  if (input.op === "clear") {
    assert.equal(expected.refusal, null, testCase.id + " clear never refuses");
    const result = model.clear(input.note, pin);
    assert.equal(result.ok, true, testCase.id + " clears");
    assert.equal(result.postimage, expected.note, testCase.id + " postimage");
    return;
  }
  throw new Error(testCase.id + " has unknown op: " + input.op);
}

module.exports = {
  CANONICAL_DIR,
  FIXTURE_DIR,
  ALL_GROUPS,
  IMPLEMENTED_GROUPS,
  CONSUMER_GROUPS,
  MODES,
  RUNNERS,
  validateGapNotesVectors,
  readGapNotesVectors,
  assertGapNotesParseVector,
  assertGapNotesWriteVector,
};
