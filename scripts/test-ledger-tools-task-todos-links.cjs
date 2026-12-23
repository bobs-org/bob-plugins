// TODO pills on task links in Live Preview, and in the chips of managed rows
// (bob-cli-13p.5, docs/task-todo-marks.md "On links and query rows").
const assert = require("node:assert/strict");
const test = require("node:test");
const { helpers, livePreview, makeVaultPlugin } = require("./task-todos-harness.cjs");
const { dom } = require("./task-todos-dom.cjs");

const TARGET = [
  "- [ ] #task Pick a host #agent ^pick",
  "\t- TODO: name it",
  "\t- TODO: price it",
  "- [ ] #task Nothing open ^none",
  "- [x] #task Closed ^shut",
  "\t- TODO: late",
  "- [ ] #task Twice ^twin",
  "\t- TODO: one",
  "- a bullet ^twin",
].join("\n");

const LEDGER = [
  "## Pomodoros",
  "- [ ] (0900-0930)",
  "\t- [[t#^pick]]",
  "\t- 🍅 ~~[[t#^pick]]~~ #",
].join("\n");

// The text just before each pill, once the target has been read.
async function pillsIn(text, { path = "note.md", notes = {} } = {}) {
  const env = makeVaultPlugin({ "dir/t.md": TARGET, [path]: text, ...notes });
  const editor = env.open(path);
  assert.deepEqual(editor.pills(), [], "unknown shows nothing");
  await env.vault.settle();
  return { ...env, editor, pills: editor.pills() };
}

test("every form of task link gets the count, right after the link", async () => {
  const { pills, vault } = await pillsIn([
    "See [[dir/t#^pick]] and [[t#^pick|the pick]] and [it](dir/t.md#^pick).",
    "- [ ] #task Do [[t#^pick]] first",
  ].join("\n"));
  assert.deepEqual(pills, [
    ["pick]]", "TODO 2"], [" pick]]", "TODO 2"], ["^pick)", "TODO 2"], ["pick]]", "TODO 2"],
  ].map(([before, text]) => [before.slice(-6), text]));
  assert.deepEqual(vault.reads, ["dir/t.md"], "one read for four links");
});

test("closed, zero, missing, ambiguous and unresolved targets, plain links and embeds show nothing", async () => {
  const { pills } = await pillsIn([
    "[[t#^shut]] [[t#^none]] [[t#^gone]] [[t#^twin]] [[nowhere#^pick]] [[t]] [[t#Heading]]",
    "![[t#^pick]] `[[t#^pick]]` %%[[t#^pick]]%%",
    "```",
    "[[t#^pick]]",
    "```",
  ].join("\n"));
  assert.deepEqual(pills, []);
});

test("a same-note link follows the unsaved text of its own editor", async () => {
  const { editor, pills, vault } = await pillsIn("Start at [[#^here]].\n\n- [ ] #task Here ^here\n\t- a child");
  assert.deepEqual(pills, []);
  editor.edit("a child", "TODO: ");
  assert.deepEqual(editor.pills(), [["here]]", "TODO 1"]]);
  editor.edit("TODO: ", "", 6);
  assert.deepEqual(editor.pills(), []);
  assert.deepEqual(vault.reads, []);
});

test("an unsaved child-only edit in another editor repaints the link, down to the last TODO", async () => {
  const { editor, open, vault } = await pillsIn("[[t#^pick]]");
  const target = open("dir/t.md");
  target.edit("TODO: name", "done", 5);
  await vault.settle();
  assert.deepEqual(editor.pills().map(([, text]) => text), ["TODO 1"]);
  target.edit("TODO: price", "done", 5);
  await vault.settle();
  assert.deepEqual(editor.pills(), []);
  assert.deepEqual(vault.reads, ["dir/t.md"]);
});

test("the pill stands between the robot and the off-clock chip, and before the next link's ring", async () => {
  const { editor } = await pillsIn("[[t#^pick]][[t#^pick]]");
  const sides = [];
  editor.instance.decorations.between(0, 100, (_from, _to, value) => { sides.push(value.spec.side); });
  assert.equal(sides.length, 2);
  for (const side of sides) assert.ok(side > -1 && side < 0);
});

test("ledger Task Link rows and legacy Sub-projects rows qualify; chip rows are their renderer's", async () => {
  const daily = await pillsIn(LEDGER, { path: "2026/20261221.md" });
  assert.deepEqual(daily.pills, [["pick]]", "TODO 2"], ["ck]]~~", "TODO 2"]]);
  const lines = LEDGER.split("\n");
  for (const line of [2, 3]) {
    assert.ok(helpers.taskLinkMarkIsLedgerTaskLinkLine(lines, line, "2026/20261221.md"), "a row without a ring");
  }
  const managed = await pillsIn([
    "- [ ] #task Owner ^own",
    "\t- ⛓️ **DEPENDS ON:** [[t#^pick]]",
    "\t- 🧱 **BLOCKS:** [[t#^pick]]",
    "\t- 🪢 **LINKS:** [[t#^pick]]",
    "\t- 🧩 **Sub-projects:** [[t#^pick]]",
  ].join("\n"));
  assert.equal(managed.pills.length, 1);
  assert.ok(managed.editor.painted()[0].at > managed.vault.texts.get("note.md").indexOf("Sub-projects"));
});

test("rings and robots can be off while the pills stay; the TODO toggle and source mode hide them", async () => {
  const { editor, plugin, vault } = await pillsIn("[[t#^pick]]");
  plugin.taskLinkMarksEnabled = false;
  plugin.agentChipsEnabled = false;
  plugin.refreshTaskTodoLinks();
  assert.equal(editor.pills().length, 1);
  await plugin.toggleTaskTodoMarks();
  assert.deepEqual(editor.pills(), []);
  assert.equal(plugin.taskTodosApi().countFor("dir/t.md", { blockId: "pick" }), 2, "the API does not depend on it");
  await plugin.toggleTaskTodoMarks();
  assert.equal(editor.pills().length, 1);
  await vault.settle();

  const { view } = editor;
  view.state = { doc: view.state.doc, field: (field) => (field === livePreview ? false : view.state0.field(field, false)) };
  assert.equal(plugin.buildTaskTodoLinkDecorations({ ...view, state: view.state }).size, 0);
});

test("a link that starts to resolve, moves or breaks repaints", async () => {
  const { editor, plugin, vault } = await pillsIn("[[later#^pick]] [[t#^pick]]");
  assert.equal(editor.pills().length, 1);
  assert.equal(plugin.taskTodoLinksUnresolved, true);
  vault.write("later.md", TARGET);
  vault.fire("cache:resolved");
  await vault.settle();
  assert.equal(editor.pills().length, 2);
  const settled = plugin.linkRefreshes;
  vault.fire("cache:resolved");
  await vault.settle();
  assert.equal(plugin.linkRefreshes, settled, "nothing is waiting any more");
  vault.rename("dir/t.md", "dir/other.md");
  await vault.settle();
  assert.equal(editor.pills().length, 1);
  vault.delete("later.md");
  await vault.settle();
  assert.deepEqual(editor.pills(), []);
});

test("the pill's text is its accessible name; the excerpts are for the pointer", async () => {
  const { editor, plugin, vault } = await pillsIn("[[t#^pick]]");
  let widget = null;
  editor.instance.decorations.between(0, 20, (_from, _to, value) => { widget = value.spec.widget; });
  const { doc } = dom();
  const view = { dom: { ownerDocument: doc }, posAtDOM: () => 11, focus() { this.focused = true; }, dispatch(spec) { this.sent = spec; } };
  const pill = widget.toDOM(view);
  assert.equal(pill.textContent, "TODO 2", "no ⚠: the armed warning belongs to the task's own line");
  assert.equal(pill.getAttribute("aria-label"), null);
  assert.equal(pill.getAttribute("title"), null);
  assert.equal(pill.getAttribute("role"), null);
  assert.equal(
    pill.getAttribute("data-bob-todo-tip"),
    "#agent task with 2 TODOs\nTODO: name it\nTODO: price it",
  );

  const shown = [];
  globalThis.displayTooltip = (...args) => shown.push(args);
  try {
    plugin.showTaskTodoTip({ target: pill });
    plugin.showTaskTodoTip({ target: doc.body });
  } finally {
    delete globalThis.displayTooltip;
  }
  assert.deepEqual(shown, [[pill, pill.getAttribute("data-bob-todo-tip"), { placement: "top" }]]);

  pill.fire("mousedown", { button: 0 });
  assert.deepEqual(view.sent, { selection: { anchor: 11 } });
  pill.fire("mousedown", { button: 0, ctrlKey: true });
  assert.deepEqual(vault.opened.map((args) => args.slice(0, 2)), [["t#^pick", "note.md"]]);
});

test("a chip carries its count before the ×, and in its tooltip and label", () => {
  const { h } = dom();
  const chip = h("span", { class: "bob-dep-chip", title: "Pick — t.md · Todo", "aria-label": "Dependency Pick (Todo)" },
    h("span", { class: "bob-dep-chip-text" }, "Pick"), h("span", { class: "bob-dep-chip-remove" }, "×"));
  const { taskTodoPaintChip } = helpers;
  taskTodoPaintChip(chip, 2);
  taskTodoPaintChip(chip, 2);
  assert.equal(chip.textContent, "PickTODO 2×");
  assert.equal(chip.getAttribute("title"), "Pick — t.md · Todo · 2 TODOs");
  assert.equal(chip.getAttribute("aria-label"), "Dependency Pick (Todo); 2 TODOs");
  assert.equal(chip.querySelector(".bob-todo-pill").getAttribute("aria-hidden"), "true", "the label says it once");
  taskTodoPaintChip(chip, 1);
  assert.equal(chip.textContent, "PickTODO 1×");
  assert.equal(chip.getAttribute("aria-label"), "Dependency Pick (Todo); 1 TODO");
  taskTodoPaintChip(chip, 0);
  assert.equal(chip.textContent, "Pick×");
  assert.equal(chip.getAttribute("title"), "Pick — t.md · Todo");
});

test("dependency, BLOCKS, MOVED and relation chips draw the count of their own task", async () => {
  const { plugin, vault } = makeVaultPlugin({ "dir/t.md": TARGET, "note.md": "" });
  const task = (path, id, line, symbol = " ") => ({
    path, blockLink: ` ^${id}`, description: `#task ${id}`, originalMarkdown: line,
    status: { symbol, type: symbol === "x" ? "DONE" : "TODO" }, lineNumber: 0, dependsOn: [],
  });
  const owner = task("note.md", "own", "- [ ] #task Owner ^own");
  const tasks = [
    owner,
    task("dir/t.md", "pick", TARGET.split("\n")[0]),
    task("dir/t.md", "none", TARGET.split("\n")[3]),
    task("dir/t.md", "shut", TARGET.split("\n")[4], "x"),
  ];
  const memo = { tasks, dateText: "2026-12-21" };
  plugin.freshnessEnsureMemo = () => memo;
  plugin.blockMarkModelForLine = () => null;
  plugin.relationIndexApi = () => null;
  const links = "[[t#^pick]] • [[t#^none]] • [[t#^shut]] • [[t#^gone]]";
  const rows = () => {
    const { doc } = dom();
    const { buildDependencyChipElement, buildBlocksChipElement, buildRelationChipElement } = helpers;
    const at = { path: "note.md" };
    return [
      buildDependencyChipElement(doc, plugin.dependencyChipModelForLine({ ...at, text: `\t- ⛓️ **DEPENDS ON:** ${links}` })),
      buildBlocksChipElement(doc, plugin.blocksChipModelForLine({ ...at, owner, text: `\t- 🧱 **BLOCKS:** ${links}` })),
      buildBlocksChipElement(doc, plugin.blocksChipModelForLine({ ...at, owner, text: "\t- 🧱 **MOVED:** [[t#^none]] • [[t#^shut]] → [[t#^pick]]" })),
      buildRelationChipElement(doc, plugin.relationChipModelForLine({ ...at, owner: null, text: `\t- 🪢 **LINKS:** ${links}` })),
    ].map((row) => row.querySelectorAll(".bob-todo-pill").map((pill) => [pill.textContent, pill.parentNode.getAttribute("aria-label")]));
  };
  assert.deepEqual(rows(), [[], [], [], []], "unknown shows nothing");
  await vault.settle();
  for (const row of rows()) {
    assert.equal(row.length, 1);
    assert.equal(row[0][0], "TODO 2");
    assert.match(row[0][1], /; 2 TODOs$/);
    assert.doesNotMatch(row[0][1], /name it/);
  }
  assert.equal(plugin.chipRefreshes, 1, "the rows repaint when the note is in");
  assert.deepEqual(vault.reads, ["dir/t.md"]);
  await plugin.toggleTaskTodoMarks();
  assert.deepEqual(rows(), [[], [], [], []]);
});
