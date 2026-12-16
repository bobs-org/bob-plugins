const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const {
  CANONICAL_DIR,
  IMPLEMENTED_GROUPS,
  readGapNotesVectors,
} = require("./gap-notes-model-vectors.cjs");
const { helpers: ledgerTools } = require("./ledger-tools-harness.cjs");
const { BOB_CLI_SKIP } = require("./bob-cli-checkout.cjs");

const ROOT = path.join(__dirname, "..");
const PLUGINS = Object.freeze([
  { id: "bob-ledger-tools", helpers: ledgerTools, firstPrefix: 65, export: "390-gap-notes-model-exports.js" },
]);
const SUFFIXES = ["gap-notes-rows-twin.js", "gap-notes-write-twin.js"];
const fragment = (prefix, suffix) => String(prefix).padStart(3, "0") + "-" + suffix;
const src = (plugin, name) => path.join(ROOT, "plugins", plugin, "src", name);
const manifest = (plugin) => JSON.parse(fs.readFileSync(src(plugin, "fragments.json"), "utf8"));

test("gap notes twin sources are byte-identical across consumers", () => {
  for (let index = 0; index < SUFFIXES.length; index += 1) {
    const suffix = SUFFIXES[index];
    const source = fs.readFileSync(src("bob-ledger-tools", fragment(65 + index, suffix)));
    for (const plugin of PLUGINS.slice(1)) {
      const copyName = fragment(plugin.firstPrefix + index, suffix);
      assert.ok(fs.readFileSync(src(plugin.id, copyName)).equals(source), plugin.id + " " + copyName + " matches ledger-tools");
    }
  }
});

test("gap notes model fragments are ordered before consumers and present verbatim in each built bundle", () => {
  for (const plugin of PLUGINS) {
    const files = manifest(plugin.id);
    const modelNames = SUFFIXES.map((suffix, index) => fragment(plugin.firstPrefix + index, suffix));
    const positions = modelNames.map((name) => files.indexOf(name));
    positions.forEach((position, index) => {
      assert.ok(position >= 0, plugin.id + " lists " + modelNames[index]);
      if (index > 0) assert.ok(position > positions[index - 1], plugin.id + " keeps the model fragment order");
    });
    assert.ok(files.indexOf(plugin.export) > positions[positions.length - 1], plugin.id + " exports after model definitions");
    const bundle = fs.readFileSync(path.join(ROOT, "plugins", plugin.id, "main.js"), "utf8");
    for (const name of modelNames) {
      const text = fs.readFileSync(src(plugin.id, name), "utf8");
      assert.ok(bundle.includes("// ---- src/" + name + " ----\n" + text), plugin.id + " bundle includes " + name);
    }
  }
  const modelKeys = Object.keys(ledgerTools.gapNotesModel).sort();
  for (const plugin of PLUGINS.slice(1)) assert.deepEqual(Object.keys(plugin.helpers.gapNotesModel).sort(), modelKeys, plugin.id + " exposes the same model surface");
  assert.deepEqual(IMPLEMENTED_GROUPS, ["rows", "write"]);
});

test("all plugin gap notes fixture copies match the canonical bob-cli fixture", { skip: BOB_CLI_SKIP }, () => {
  const canonical = fs.readFileSync(path.join(CANONICAL_DIR, "vectors.json"));
  for (const plugin of PLUGINS) {
    const copy = path.join(ROOT, "plugins", plugin.id, "scripts", "fixtures", "gap_notes", "vectors.json");
    assert.ok(fs.readFileSync(copy).equals(canonical), plugin.id + " gap notes vectors match bob-cli byte for byte");
    const fixture = readGapNotesVectors(plugin.id);
    assert.deepEqual(Object.keys(fixture.groups).sort(), ["join", "offer", "rows", "write"], plugin.id + " carries every vector group");
  }
});
