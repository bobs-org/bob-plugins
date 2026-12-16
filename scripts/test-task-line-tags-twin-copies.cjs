// Parity checks for the task-line-tags JS twin (task_card_tags epic, phase
// nav-twin): the plugin-local vectors copy matches the canonical bob-cli
// fixture byte for byte, the twin fragments load before their consumers and
// verbatim in the built bundle, and every vector group passes in JS.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { helpers: navigation } = require("./navigation-hotkeys-harness.cjs");
const {
  BOB_CLI_SKIP,
  bobCliFixturePath,
} = require("./bob-cli-checkout.cjs");

const ROOT = path.join(__dirname, "..");
const PLUGIN = "bob-navigation-hotkeys";
const TWIN_FRAGMENTS = Object.freeze([
  "018-task-line-tags-twin.js",
  "019-task-line-tags-hide-owner-twin.js",
]);
const EXPORTS_FRAGMENT = "757-task-line-tags-exports.js";
const FIRST_CONSUMER = "020-config-load-and-tasks.js";
const FIXTURE_REL = path.join(
  "plugins",
  PLUGIN,
  "scripts",
  "fixtures",
  "task_line_tags",
  "vectors.json",
);
const EXPECTED_GROUPS = Object.freeze([
  "read",
  "apply",
  "refuse",
  "hide_owner",
  "capture_parity",
]);

const manifest = () =>
  JSON.parse(
    fs.readFileSync(
      path.join(ROOT, "plugins", PLUGIN, "src", "fragments.json"),
      "utf8",
    ),
  );

function readVectors(directory) {
  return JSON.parse(fs.readFileSync(path.join(directory, "vectors.json"), "utf8"));
}

function vectorEdits(input) {
  return (input.edits || []).map((edit) => {
    if (typeof edit.add === "string") return { add: edit.add };
    if (typeof edit.remove === "string") return { remove: edit.remove };
    throw new Error(`unknown edit vector: ${JSON.stringify(edit)}`);
  });
}

function namesOf(rows) {
  return rows.map((row) => row.name);
}

test("task-line-tags fixture copy matches the canonical bob-cli file", { skip: BOB_CLI_SKIP }, () => {
  const canonical = fs.readFileSync(bobCliFixturePath("task_line_tags", "vectors.json"));
  const copy = fs.readFileSync(path.join(ROOT, FIXTURE_REL));
  assert.ok(copy.equals(canonical), "vectors.json matches bob-cli byte for byte");
});

test("task-line-tags vectors carry every group on schema_version 1", () => {
  const fixture = readVectors(path.join(ROOT, "plugins", PLUGIN, "scripts", "fixtures", "task_line_tags"));
  assert.equal(fixture.schema_version, 1);
  assert.deepEqual(Object.keys(fixture.groups).sort(), EXPECTED_GROUPS.slice().sort());
  for (const group of EXPECTED_GROUPS) {
    assert.ok(Array.isArray(fixture.groups[group]), `${group} is a vector list`);
    for (const vector of fixture.groups[group]) {
      assert.ok(typeof vector.id === "string" && vector.id, "vector has an id");
    }
  }
});

test("twin fragments precede consumers and ship verbatim in the bundle", () => {
  const files = manifest();
  const twinAt = TWIN_FRAGMENTS.map((name) => files.indexOf(name));
  twinAt.forEach((position, index) => {
    assert.notEqual(position, -1, `manifest lists ${TWIN_FRAGMENTS[index]}`);
    if (index > 0) {
      assert.ok(position > twinAt[index - 1], "hide-owner twin loads after the read/apply twin");
    }
  });
  assert.ok(files.indexOf(FIRST_CONSUMER) > twinAt[twinAt.length - 1], "twins load before consumers");
  assert.ok(files.indexOf(EXPORTS_FRAGMENT) > twinAt[twinAt.length - 1], "exports load after the twins");
  const bundle = fs.readFileSync(path.join(ROOT, "plugins", PLUGIN, "main.js"), "utf8");
  for (const name of TWIN_FRAGMENTS) {
    const source = fs.readFileSync(path.join(ROOT, "plugins", PLUGIN, "src", name), "utf8");
    assert.ok(bundle.includes(`// ---- src/${name} ----\n${source}`), `bundle contains ${name} verbatim`);
  }
  for (const helper of ["taskLineTagsBuiltinCatalog", "taskLineTagsRead", "taskLineTagsApply", "taskLineTagsHideOwner"]) {
    assert.equal(typeof navigation[helper], "function", `exports ${helper}`);
  }
});

test("read vectors report the same tag names in JS", () => {
  const fixture = readVectors(path.join(ROOT, "plugins", PLUGIN, "scripts", "fixtures", "task_line_tags"));
  const catalog = navigation.taskLineTagsBuiltinCatalog();
  const keys = { present: "present", group_members: "groupMembers", foreign: "foreign", bob_owned: "bobOwned", protected: "protected" };
  for (const vector of fixture.groups.read) {
    const actual = navigation.taskLineTagsRead(vector.input.line, catalog);
    for (const [vectorKey, resultKey] of Object.entries(keys)) {
      if (vector.expected[vectorKey] === undefined) continue;
      assert.deepEqual(namesOf(actual[resultKey]), vector.expected[vectorKey], `${vector.id}: ${vectorKey}`);
    }
  }
});

test("apply vectors rewrite the same bytes in JS", () => {
  const fixture = readVectors(path.join(ROOT, "plugins", PLUGIN, "scripts", "fixtures", "task_line_tags"));
  const catalog = navigation.taskLineTagsBuiltinCatalog();
  for (const vector of fixture.groups.apply) {
    const result = navigation.taskLineTagsApply(vector.input.line, catalog, vectorEdits(vector.input));
    assert.equal(result.ok, true, `${vector.id} applies`);
    assert.equal(result.line, vector.expected.line, vector.id);
  }
});

test("refuse vectors refuse with the same code in JS", () => {
  const fixture = readVectors(path.join(ROOT, "plugins", PLUGIN, "scripts", "fixtures", "task_line_tags"));
  const catalog = navigation.taskLineTagsBuiltinCatalog();
  for (const vector of fixture.groups.refuse) {
    const result = navigation.taskLineTagsApply(vector.input.line, catalog, vectorEdits(vector.input));
    assert.equal(result.ok, false, `${vector.id} refuses`);
    assert.equal(result.code, vector.expected.code, vector.id);
  }
});

test("hide_owner vectors resolve the same owner in JS", () => {
  const fixture = readVectors(path.join(ROOT, "plugins", PLUGIN, "scripts", "fixtures", "task_line_tags"));
  for (const vector of fixture.groups.hide_owner) {
    const actual = navigation.taskLineTagsHideOwner(vector.input.note, vector.input.line_index);
    assert.equal(actual, vector.expected.owner, vector.id);
  }
});

test("capture_parity vectors round-trip through the JS twin", () => {
  // The Rust test pins `expected.task_line` against the real capture
  // writer; without that writer the JS twin proves the round trip instead:
  // stripping the tags from the expected line must reproduce the tag-free
  // base, and re-adding them in typed order must rebuild the line exactly.
  const fixture = readVectors(path.join(ROOT, "plugins", PLUGIN, "scripts", "fixtures", "task_line_tags"));
  const catalog = navigation.taskLineTagsBuiltinCatalog();
  for (const vector of fixture.groups.capture_parity) {
    const tags = vector.input.tags;
    const strip = navigation.taskLineTagsApply(
      vector.expected.task_line,
      catalog,
      tags.slice().reverse().map((name) => ({ remove: name })),
    );
    assert.equal(strip.ok, true, `${vector.id} strips`);
    const rebuilt = navigation.taskLineTagsApply(
      strip.line,
      catalog,
      tags.map((name) => ({ add: name })),
    );
    assert.equal(rebuilt.ok, true, `${vector.id} rebuilds`);
    assert.equal(rebuilt.line, vector.expected.task_line, vector.id);
  }
});
