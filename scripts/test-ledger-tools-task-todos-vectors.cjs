// Task TODO detector vector test (bob-cli-13p.4).
//
// Runs every canonical TT and TR vector through the built bob-ledger-tools
// bundle. The contract is bob-cli's `docs/task-todos.md`; the fixture copies
// stay byte-identical (see test-ledger-tools-task-todos-copies.cjs).
const assert = require("node:assert/strict");
const Module = require("node:module");
const test = require("node:test");
const {
  readFixture,
  assertTodoCase,
  assertArmingCase,
} = require("./task-todos-vectors.cjs");

const originalLoad = Module._load;
Module._load = function loadWithObsidianStubs(request, parent, isMain) {
  if (request === "obsidian") {
    class EmptyClass {}
    return {
      MarkdownRenderChild: EmptyClass,
      MarkdownView: EmptyClass,
      Notice: EmptyClass,
      Plugin: EmptyClass,
      normalizePath: (value) => value,
      parseYaml: () => ({}),
    };
  }
  if (request === "@codemirror/language") throw new Error("not installed");
  return originalLoad.call(this, request, parent, isMain);
};

const { helpers } = require("../plugins/bob-ledger-tools/main.js");
Module._load = originalLoad;

function casesOf(name, prefix) {
  const fixture = readFixture("bob-ledger-tools", name);
  assert.equal(fixture.schema_version, 1);
  assert.equal(fixture.contract, "docs/task-todos.md");
  fixture.cases.forEach((testCase, index) => {
    assert.equal(testCase.id, `${prefix}${index + 1}`, "IDs never renumber");
  });
  return fixture.cases;
}

const vectors = casesOf("vectors.json", "TT");
const arming = casesOf("arming.json", "TR");

test("the shared fixtures carry every case", () => {
  assert.ok(vectors.length >= 41, "TT1–TT41");
  assert.ok(arming.length >= 27, "TR1–TR27");
});

for (const testCase of vectors) {
  test(`${testCase.id}: ${testCase.title}`, () => assertTodoCase(helpers, testCase));
}

test("every warning Bob writes stays out, on the task and in a drawer", () => {
  for (const marker of ["⚠️ AGENT:", "⚠️ **GMAIL ROUTE:**", "⚠️ **KEEP ROUTE:**"]) {
    const row = `- ${marker} TODO: x · fix it`;
    const source = ["- [ ] #task Owner", `\t${row}`, `\t\t- TODO: beneath`, "\t- **Notes**", `\t\t${row}`, "\t\t- TODO: mine"];
    const [record] = helpers.taskTodosScan(source.join("\n"));
    assert.deepEqual(record.items.map((item) => item.line), [6], marker);
  }
});

for (const testCase of arming) {
  test(`${testCase.id}: ${testCase.title}`, () => assertArmingCase(helpers, testCase));
}

const scan = (lines, eol = "\n") => helpers.taskTodosScan(lines.join(eol));

test("a failed scan is null and an empty note is a successful zero", () => {
  assert.equal(helpers.taskTodosScan(null), null);
  assert.equal(helpers.taskTodosScan(undefined), null);
  assert.equal(helpers.taskTodosScan({}), null);
  assert.deepEqual(helpers.taskTodosScan(""), []);
  assert.deepEqual(helpers.taskTodosScan("Prose TODO: not in a task\n"), []);
  const [record] = scan(["- [ ] #task Quiet ^q"]);
  assert.deepEqual(record, {
    line: 1,
    blockId: "q",
    count: 0,
    armed: false,
    closed: false,
    items: [],
    faded: [],
  });
});

test("a reader that throws makes the scan null, never a short count", () => {
  const original = Map.prototype.set;
  const source = "- [ ] #task T\n\t- [ ] TODO: x\n";
  assert.equal(helpers.taskTodosScan(source)[0].count, 1);
  Map.prototype.set = function failing(key, value) {
    if (value && value.markChar) throw new Error("req forest");
    return original.call(this, key, value);
  };
  try {
    assert.equal(helpers.taskTodosScan(source), null);
    assert.deepEqual(helpers.taskReqForest(source), [], "the display forest still fails soft");
    assert.deepEqual(helpers.taskAnatomyForest(source), []);
  } finally {
    Map.prototype.set = original;
  }
});

// The cases of bob-cli's `line_tags_skip_wikilinks_but_not_the_tags_around_them`.
test("a tag inside a wikilink never arms a task, and one beside it does", () => {
  const armed = (line) => scan([line, "\t- TODO: ask"])[0].armed;
  for (const line of [
    "- [ ] #task Read [[mail/a|Ask #agent to pay]]",
    "- [ ] #task Read [[mail/a|Pay now #agent]]",
    "- [ ] #task Read [[mail/a|#agent]] and [[b| #agent ]]",
    "- [ ] #task Read [[notes #agent list]]",
    "- [ ] #task Read ![[mail/a|Ask #agent to pay]]",
    "- [ ] #task Read [[mail/a|Fix `x` then #agent go]]",
    "- [ ] #task Read [[mail/a|It`s time to #agent go]]",
    "- [ ] #task Read [[mail/a|`[[` then #agent go]]",
    "- [ ] #task Glued [[mail/a]]#agent",
  ]) {
    assert.equal(armed(line), false, line);
    assert.equal(armed(`${line} #agent ^id`), true, line);
  }
  assert.equal(armed("- [ ] #task Never closed [[mail/a #agent"), true);
  assert.equal(armed("- [ ] #task Code `[[` #agent `]]`"), true);
});

test("a long body is kept whole beside its excerpt", () => {
  const body = "word ".repeat(60).trim();
  const [item] = scan(["- [ ] #task Long", `\t- TODO: ${body}`])[0].items;
  assert.equal(item.body, body);
  assert.equal(Array.from(item.excerpt).length, helpers.TASK_TODO_MAX_EXCERPT);
  assert.ok(item.excerpt.endsWith("…"));
});

test("spans are editor offsets beside emoji, accents, CRLF, and recipe indentation", () => {
  const lines = [
    "- [ ] #task 🧑‍🚀 Café #agent",
    "\t```sase",
    "\t  #plan 🙂 TODO(é🙂): déjà `x` vu",
    "\t```",
    "\t- 😀é TODO: naïve 🎉 end",
  ];
  for (const eol of ["\n", "\r\n"]) {
    const [record] = scan(lines, eol);
    assert.equal(record.armed, true);
    assert.deepEqual(
      record.items.map((item) => [
        item.kind,
        lines[item.line - 1].slice(...item.headerSpan),
        item.paintSpans.map((span) => lines[item.line - 1].slice(...span)),
      ]),
      [
        ["sase-block", "TODO(é🙂):", ["déjà", "vu"]],
        ["note", "TODO:", ["naïve 🎉 end"]],
      ],
    );
  }
});
