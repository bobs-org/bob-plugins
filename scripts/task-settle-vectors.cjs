// Shared drivers for bob-cli's task settle fixtures (`vectors.json`).
//
// Each runner takes the ledger-tools bundle's exported twin helpers, so the
// vector test and the fixture-copy test drive the same projection bob-cli's
// own tests use (`src/native/task_settle/tests.rs`).
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const PLUGINS_DIR = path.join(__dirname, "..", "plugins");
const TASK_SETTLE_FIXTURE_FILES = Object.freeze(["README.md", "vectors.json"]);

function isLinkedPluginCheckout() {
  const normalized = path.resolve(__dirname).split(path.sep).join("/");
  return normalized.includes("/sase/repos/linked/");
}

// Walk up from this scripts/ directory looking for bob-cli's canonical
// fixtures. A linked checkout lives under <workspace>/sase/repos/linked/;
// a standalone plugin checkout has no bob-cli tree beside it.
function resolveCanonicalDir() {
  let dir = path.resolve(__dirname);
  for (let i = 0; i < 12; i += 1) {
    const candidate = path.join(dir, "tests", "fixtures", "task_settle");
    if (TASK_SETTLE_FIXTURE_FILES.every((name) => fs.existsSync(path.join(candidate, name)))) {
      return candidate;
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

const CANONICAL_DIR = resolveCanonicalDir();

function fixtureDir(pluginId) {
  return path.join(PLUGINS_DIR, pluginId, "scripts", "fixtures", "task_settle");
}

function readFixture(pluginId, name) {
  return JSON.parse(fs.readFileSync(path.join(fixtureDir(pluginId), name), "utf8"));
}

// A fixture text value joined with its line ending plus a final one.
function textOf(value) {
  const lines = value.lines || [];
  const ending = value.ending || "\n";
  let result = lines.join(ending);
  if (value.final_newline) result += ending;
  return result;
}

function classificationOf(helpers, classification) {
  return helpers.taskSettleFromStatusTypes(
    classification.global_filter,
    (classification.status_types || []).map((status) => ({
      symbol: Array.from(status.symbol)[0],
      type: status.type,
    })),
  );
}

// What a case tells the engine besides the note, by the fixture's README. A
// task the case does not list has an unknown answer.
function groupingOf(testCase, layout = testCase.layout || "keep") {
  assert.ok(["keep", "split", "joined"].includes(layout), `${testCase.id} layout ${layout}`);
  const answers = testCase.agents || {};
  return {
    layout,
    agents(line) {
      const id = (/\^([A-Za-z0-9-]+)\s*$/.exec(line) || [])[1];
      const answer = Object.hasOwn(answers, id) ? answers[id] : "unknown";
      assert.ok(["waiting", "not_waiting", "unknown"].includes(answer), `${testCase.id} answer ${answer}`);
      return answer;
    },
  };
}

// One settle of `contents` as the note of `testCase`, by default the case's own
// input and layout.
function runSettle(helpers, testCase, vectors, contents = textOf(testCase.input), layout) {
  return helpers.taskSettleNote(
    testCase.path,
    contents,
    vectors.today,
    classificationOf(helpers, vectors.classification),
    vectors.daily_path,
    groupingOf(testCase, layout),
  );
}

function expectedMap(helpers, testCase, input) {
  if (testCase.expect.line_map === "identity") {
    const map = {};
    helpers.taskSettleLogicalLines(input).forEach((_, index) => {
      map[index] = index;
    });
    return map;
  }
  return Object.fromEntries(testCase.expect.line_map);
}

function assertSettleCase(helpers, testCase, vectors) {
  const input = textOf(testCase.input);
  const result = runSettle(helpers, testCase, vectors);
  const expected = testCase.expect;
  assert.equal(result.contents, textOf(expected.text), `${testCase.id} bytes`);
  assert.equal(result.changed, expected.changed, `${testCase.id} changed`);
  assert.deepEqual(result.lineMap, expectedMap(helpers, testCase, input), `${testCase.id} line_map`);
  assert.deepEqual(
    result.warnings.map((warning) => warning.code),
    expected.warning_codes,
    `${testCase.id} warning_codes`,
  );
  // A settled note settles to a fixed point.
  const second = runSettle(helpers, testCase, vectors, result.contents);
  assert.equal(second.contents, result.contents, `${testCase.id} second pass bytes`);
  assert.equal(second.changed, false, `${testCase.id} second pass is a no-op`);
}

// With unchanged facts, `keep` leaves every conversion alone, whichever way the
// note was converted before. Returns whether the two conversions differ.
function assertKeepHoldsConversions(helpers, testCase, vectors) {
  let contents = textOf(testCase.input);
  const converted = ["split", "joined"].map((layout) => {
    contents = runSettle(helpers, testCase, vectors, contents, layout).contents;
    const kept = runSettle(helpers, testCase, vectors, contents, "keep");
    assert.equal(kept.contents, contents, `${testCase.id} keep after ${layout}`);
    assert.equal(kept.changed, false, `${testCase.id} keep after ${layout} is a no-op`);
    return contents;
  });
  return converted[0] !== converted[1];
}

module.exports = {
  CANONICAL_DIR,
  TASK_SETTLE_FIXTURE_FILES,
  isLinkedPluginCheckout,
  resolveCanonicalDir,
  fixtureDir,
  readFixture,
  textOf,
  classificationOf,
  groupingOf,
  runSettle,
  expectedMap,
  assertSettleCase,
  assertKeepHoldsConversions,
};
