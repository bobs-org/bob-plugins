// One physical Markdown scanner for task readers and standalone editor clients.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { helpers: cycler } = require("./task-status-cycler-harness.cjs");
const { helpers: nav } = require("./navigation-hotkeys-harness.cjs");
const { helpers: prompt } = require("./block-id-prompt-harness.cjs");
const { helpers: ledger } = require("./ledger-tools-harness.cjs");

const plugins = path.join(__dirname, "..", "plugins");
const readers = new Map([
  ["task-status-cycler", cycler],
  ["bob-navigation-hotkeys", nav],
  ["block-id-prompt", prompt],
  ["bob-ledger-tools", ledger],
]);

test("all task fence fragments match the cycler, including future copies", () => {
  const source = fs.readFileSync(path.join(plugins, "task-status-cycler", "src", "021b-task-fences-twin.js"));
  for (const name of fs.readdirSync(plugins)) {
    const src = path.join(plugins, name, "src");
    if (!fs.existsSync(src)) continue;
    const copies = fs.readdirSync(src).filter((file) => file.endsWith("-task-fences-twin.js"));
    if (!readers.has(name) && copies.length === 0) continue;
    assert.equal(copies.length, 1, name);
    const [file] = copies;
    assert.ok(fs.readFileSync(path.join(src, file)).equals(source), name);
    const manifest = JSON.parse(fs.readFileSync(path.join(src, "fragments.json"), "utf8"));
    assert.ok(manifest.includes(file), name);
    const bundle = fs.readFileSync(path.join(plugins, name, "main.js"), "utf8");
    assert.ok(bundle.includes("// ---- src/" + file + " ----\n" + source), name);
  }
});

for (const [name, h] of readers) {
  test(name + " exposes dedented direct spans with physical columns and UTF-16 offsets", () => {
    const lines = [
      "- [ ] #task Parent", "\t- note", "\t\t```sase", "\t\tignored", "\t\t```",
      "\t- [x] #task Closed", "      + ~~~~  SaSe\t", "\t\t  café 🙂\t  ",
      "        \t#plan", "", "\t    +dev  ", "\t\t", "        ~~~~~\t",
      "- [ ] #task Next", "  ````sase", "\t#plan", "  ```", "  - ````", "  `````",
    ];
    const spans = h.taskSaseFences(lines.join("\r\n"));
    assert.deepEqual(spans.map((f) => [f.ownerIndex, f.openIndex, f.closeIndex, f.endIndex, f.contentColumn, f.marker]), [
      [5, 6, 12, 13, 8, "~~~~"],
      [13, 14, 18, 19, 2, "````"],
    ]);
    assert.deepEqual(spans[0].payloadLines, ["  café 🙂\t  ", "\t#plan", "", "+dev  ", ""]);
    assert.deepEqual(spans[0].payloadOffsets, [2, 8, 0, 5, 2]);
    assert.deepEqual(spans[1].payloadLines, ["\t#plan", "```", "- ````"]);
    assert.equal(spans[0].containerPrefix, "      + ");
    assert.equal(spans[1].list, false);
  });

  test(name + " distinguishes editor spans from invalid and non-task candidates", () => {
    const lines = [
      "---", "```sase", "- [ ] #work yaml", "---",
      "```sase", "- [ ] #work example", "```", "> - [ ] #work quote",
      "- [ ] #task Default", "  ```sase", "  ```",
      "- [ ] #work A", "  ```sase extra", "  ```", "  ```sase`", "  ```sase", "  ```",
      "- [ ] #work B", "\t\t```sase", "\t\t```",
      "- [ ] #work C", "  ```sase", "  ```", "  ~~~sase", "  ~~~",
      "- [ ] #work D", "  1) ```sase", "     unfinished", "  - [ ] sibling",
    ];
    const md = h.taskMarkdownIndex(lines, "#work");
    assert.deepEqual([...md.tasks.keys()], [11, 17, 20, 25]);
    assert.equal(md.saseByOwner.get(17)[0].ambiguousIndent, true);
    assert.equal(md.saseByOwner.get(20).length, 2);
    assert.equal(md.saseByOwner.get(25)[0].closeIndex, null);
    assert.equal(md.saseByOwner.get(25)[0].endIndex, 28);
    assert.equal(md.parents[28], 25);
    // `sase extra` is an invalid SASE candidate, so task A holds two
    // candidates and exposes no editor span, like a duplicate block.
    assert.equal(md.saseByOwner.get(11).length, 2);
    assert.equal(md.saseByOwner.get(11)[0].invalid, true);
    assert.equal(md.saseByOwner.get(11)[1].invalid, false);
    assert.deepEqual(h.taskSaseFences(lines, "#work").map((f) => f.payloadLines), []);
  });
}

test("a fence is one row even with unindented prose, wrong-column markers and fake children", () => {
  const raw = [
    "- [ ] #task One ^first", " \t```sase", "plain", "\t\t```", "\t~~~",
    "\t```suffix", "\t- [ ] #task fake ^first", "    ````",
  ].join("\r\n") + "\r\n";
  const contents = raw + "\r\n- [ ] #task Two ^next\n";
  for (const h of [cycler, nav, prompt]) {
    const tasks = h.taskReqNoteTasks(contents);
    assert.deepEqual(tasks.map((t) => t.blockId), ["first", "next"]);
    assert.equal(tasks[0].childCount, 1);
    assert.equal(tasks[0].blockEnd, raw.length);
  }
});

test("a broken owner releases its sibling without exposing fenced IDs, stamps, or jump targets", () => {
  const lines = [
    "- [ ] #task Broken ^bad", "\t```sase", "\t- ```", "\t- [ ] #task trap ^next",
    "\t- fake ^unused", "- [ ] #task Next ^next", "\t- ~~~sase",
    "\t  - [ ] #task another ^bad", "\t  ~~~~", "\t- [ ] Visible",
  ];
  const content = lines.join("\r\n");
  const index = new prompt.TaskWikilinkIndex();
  index.ingestNote("tasks.md", content);
  assert.deepEqual(index.blockIdsFor("tasks.md").sort(), ["bad", "next"]);
  assert.deepEqual(prompt.parseNoteTaskRows("tasks.md", content).map((t) => [t.line, t.duplicateId]), [[0, false], [5, false]]);
  for (const h of [nav, prompt]) {
    assert.equal(h.suggestPromptBlockId("- [ ] #task Unused", content), "unused");
  }
  assert.equal(nav.validateBlockIdCandidate("unused", content).valid, true);
  assert.equal(nav.validateBlockIdCandidate("next", content).valid, false);
  assert.equal(ledger.reqInstantsWriteContext(content, 3), null);
  assert.equal(ledger.reqInstantsWriteContext(content, 7), null);
  assert.equal(ledger.reqInstantsWriteContext(content, 9).ownerIndex, 5);
  assert.deepEqual(nav.getOpenTaskNavigationLines(lines), [0, 5]);
  assert.deepEqual(nav.getRealMarkdownTaskLines(content).map((t) => t.line), [0, 5, 9]);
  assert.deepEqual(nav.getMarkdownLineContexts(content).map((c) => c.inFence),
    [false, true, true, true, true, false, true, true, true, false]);
  assert.deepEqual(nav.getSectionHeaderLines(["- [ ] #task T", "  ```sase", "  # example", "# Outside"]), [3]);
});

test("blank CRLF lines inside a bullet fence do not release IDs or relations", () => {
  const lines = ["- [ ] #task Real ^owner", "  - ~~~", "", "    - literal ^owner", "    ~~~"];
  const content = lines.join("\r\n");
  const index = new prompt.TaskWikilinkIndex();
  index.ingestNote("tasks.md", content);
  assert.equal(index.blockIdsFor("tasks.md").length, 1);
  assert.equal(nav.relationMentionSourceUncertain(lines, 0), false);
  for (const h of [nav, prompt]) {
    assert.equal(h.suggestPromptBlockId("- [ ] #task Owner", content, { excludeId: "owner" }), "owner");
  }
});

test("a fenced drawer never hides the real drawer or contributes notes", () => {
  const lines = [
    "- [ ] #task Owner", "\t- ```sase", "\t  - **Example**", "\t  ```",
    "\t- **Notes**", "\t\t~~~", "\t\t- literal", "\t\t~~~", "\t\t- authored",
  ];
  const source = lines.join("\n");
  for (const h of readers.values()) {
    assert.equal(h.recognize_drawer_header(source, { lineIndex: 0 }, 2), null);
    assert.equal(h.recognize_drawer_header(source, { lineIndex: 0 }, 4).title, "Notes");
  }
  assert.deepEqual(ledger.taskDrawerForest(source).map((r) => [r.lineIndex, r.count]), [[4, 1]]);
});

test("many owners share one linear scan, including unclosed sibling recovery", () => {
  // Count physical line reads instead of timing the scheduler on CI.
  function scan(count) {
    const lines = [];
    for (let i = 0; i < count; i += 1) {
      lines.push("- [ ] #task " + i, "  ```sase", "  - [ ] #task fake", i % 2 ? "  ```" : "  more");
    }
    let reads = 0;
    const observed = new Proxy(lines, {
      get(target, key) {
        if (typeof key === "string" && /^\d+$/.test(key)) reads += 1;
        return target[key];
      },
    });
    const spans = cycler.taskSaseFences(observed);
    assert.equal(spans.length, count / 2);
    assert.equal(spans.at(-1).ownerIndex, lines.length - 4);
    assert.ok(reads >= lines.length && reads < 4 * lines.length);
    return reads;
  }
  assert.ok(scan(4096) <= 9 * scan(512));
});
