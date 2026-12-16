// The ledger-tools fixture copies stay byte-identical to bob-cli's canonical set.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { BOB_CLI_SKIP, bobCliFixturePath } = require("./bob-cli-checkout.cjs");
const PLUGIN_FIXTURES = path.join(__dirname, "../plugins/bob-ledger-tools/scripts/fixtures");
const TASK_RECUR_FILES = ["README.md", "rule_vectors.json", "id_vectors.json", "spawn_vectors.json", "lifecycle_vectors.json"];

test("task_recur fixture copies match bob-cli byte for byte", { skip: BOB_CLI_SKIP }, () => {
  for (const name of TASK_RECUR_FILES) {
    const source = bobCliFixturePath("task_recur", name);
    const copy = path.join(PLUGIN_FIXTURES, "task_recur", name);
    assert.ok(fs.existsSync(copy), `ledger-tools ships ${name}`);
    assert.deepEqual(fs.readFileSync(copy), fs.readFileSync(source), `${name} is canonical`);
  }
});

test("relation label vectors copy matches bob-cli byte for byte", { skip: BOB_CLI_SKIP }, () => {
  const source = bobCliFixturePath("relation_labels", "vectors.json");
  const copy = path.join(PLUGIN_FIXTURES, "relation_labels", "vectors.json");
  assert.deepEqual(fs.readFileSync(copy), fs.readFileSync(source));
});
