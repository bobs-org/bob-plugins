// The "is this block ID taken?" twin: one source, verbatim in each plugin that
// names or moves rows. Cases mirror bob-cli block_ids_in_use.rs.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { helpers: nav } = require("./navigation-hotkeys-harness.cjs");
const { helpers: ledger } = require("./ledger-tools-harness.cjs");
const { helpers: prompt } = require("./block-id-prompt-harness.cjs");

const plugins = path.join(__dirname, "..", "plugins");
const readers = new Map([
  ["block-id-prompt", prompt],
  ["bob-ledger-tools", ledger],
  ["bob-navigation-hotkeys", nav],
]);

test("the block ID fragments are one source, in every plugin that has a copy", () => {
  let source = null;
  const owners = [];
  for (const name of fs.readdirSync(plugins)) {
    const src = path.join(plugins, name, "src");
    if (!fs.existsSync(src)) continue;
    const copies = fs.readdirSync(src).filter((file) => file.endsWith("-block-ids-in-use-twin.js"));
    if (copies.length === 0) continue;
    assert.equal(copies.length, 1, name);
    const [file] = copies;
    const text = fs.readFileSync(path.join(src, file), "utf8");
    source ??= text;
    assert.equal(text, source, name);
    const manifest = JSON.parse(fs.readFileSync(path.join(src, "fragments.json"), "utf8"));
    const fences = manifest.findIndex((entry) => entry.endsWith("-task-fences-twin.js"));
    assert.ok(fences >= 0 && manifest.indexOf(file) > fences, `${name} loads it after the fences twin`);
    const bundle = fs.readFileSync(path.join(plugins, name, "main.js"), "utf8");
    assert.ok(bundle.includes(`// ---- src/${file} ----\n${source}`), name);
    owners.push(name);
  }
  assert.deepEqual(owners.sort(), [...readers.keys()]);
});

for (const [name, h] of readers) {
  test(`${name} counts only live rows`, () => {
    const note = [
      "---", "up: x ^front", "---", "- [ ] #task A ^Live", "> quoted ^quoted",
      "```", "code ^code", "```", "%%", "hidden ^hidden", "%%", "<!--", "note ^html", "-->",
      "text^glued", "- `x` ^with_underscore", "- last ^last  ",
    ].join("\r\n");
    assert.deepEqual(h.blockIdsLiveRows(note), [
      { id: "Live", line: 3 }, { id: "quoted", line: 4 }, { id: "last", line: 16 },
    ]);
    const inUse = h.BlockIdsInUse.inNote(note);
    assert.ok(inUse.has("live") && inUse.has("LAST"));
    for (const id of ["front", "code", "hidden", "html", "glued"]) assert.ok(!inUse.has(id), id);
  });

  test(`${name} names the row in the range and ignores case`, () => {
    const inUse = h.BlockIdsInUse.inNote(["- a ^one", "- b ^QA", "- c ^qa", "- d ^two"]);
    assert.deepEqual(inUse.duplicateIn({ start: 2, end: 3 }), { row: { id: "qa", line: 2 }, other: { id: "QA", line: 1 } });
    assert.equal(inUse.duplicateIn({ start: 0, end: 0 }), null);
    assert.equal(inUse.duplicateIn({ start: 3, end: 3 }), null);
  });

  test(`${name} treats a claimed ID as taken but never as a duplicate`, () => {
    const inUse = h.BlockIdsInUse.inNote(["- a ^one"]);
    const copy = inUse.clone();
    copy.claim("One");
    copy.claim("two");
    assert.ok(copy.has("TWO") && !inUse.has("two"));
    assert.equal(copy.duplicateIn({ start: 0, end: 0 }), null);
  });
}
