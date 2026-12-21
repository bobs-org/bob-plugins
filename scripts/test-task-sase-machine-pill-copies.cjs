// Task SASE machine pill fragment drift test.
//
// The pill model (`task-sase-machine-pill.js`) is shared verbatim by
// bob-sase, bob-ledger-tools and bob-navigation-hotkeys: one pill rule for
// the recipe card badge, the opener row and the Delegate view. Only the
// numeric filename prefix differs per plugin.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const plugins = path.join(__dirname, "..", "plugins");
const COPIES = new Map([
  ["bob-sase", "069p-task-sase-machine-pill.js"],
  ["bob-ledger-tools", "264p-task-sase-machine-pill.js"],
  ["bob-navigation-hotkeys", "319b-task-sase-machine-pill.js"],
]);

const read = (plugin) => fs.readFileSync(path.join(plugins, plugin, "src", COPIES.get(plugin)));

test("machine pill fragments are byte-identical and under the fragment cap", () => {
  const [first, ...rest] = [...COPIES.keys()];
  const source = read(first);
  for (const plugin of rest) {
    assert.ok(read(plugin).equals(source), `${plugin} pill fragment is a byte-for-byte copy; recopy it`);
  }
  const lines = source.toString("utf8").split("\n").length;
  assert.ok(lines <= 1000, `pill fragment is ${lines} lines (cap 1000)`);
});

test("each plugin lists its pill fragment and bundles it verbatim", () => {
  for (const [plugin, fragment] of COPIES) {
    const manifest = JSON.parse(
      fs.readFileSync(path.join(plugins, plugin, "src", "fragments.json"), "utf8"),
    );
    assert.ok(manifest.includes(fragment), `${plugin} lists ${fragment}`);
    const bundle = fs.readFileSync(path.join(plugins, plugin, "main.js"), "utf8");
    const text = read(plugin).toString("utf8");
    assert.ok(bundle.includes(`// ---- src/${fragment} ----\n${text}`), `${plugin} main.js carries ${fragment}; run npm run build`);
  }
});
