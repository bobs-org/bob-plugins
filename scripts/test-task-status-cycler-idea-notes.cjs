// A project and its idea note are one project (bob-cli docs/idea-notes.md):
// blocking, recovery, pull-in, and keep-moving offers span both notes.
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  TaskStatusCyclerPlugin,
  helpers,
  createInMemoryObsidianApp,
  createTextEditor,
  attachActiveMarkdownView,
} = require("./task-status-cycler-harness.cjs");

const TODAY = "2026-10-09";
const DAILY = "2026/20261009.md";
const DAY = ["# 2026-10-09", "", "## Pomodoros", "- [ ] () — SHIP", "\t- [[ship#^a]]"].join("\n");
const note = (properties, ...body) => ["---", ...properties, "---", ...body].join("\n");
const project = (...body) => note(['type: "[[project]]"', "status: wip", 'idea_note: "[[ship_ideas]]"'], ...body);
const ideas = (...body) => note(['parent: "[[ship]]"', 'type: "[[idea_note]]"'], ...body);
const CLOSED_X = [{ path: "other.md", blockId: "x", taskId: "other__x", text: "X" }];
const OTHER = "- [x] #task X [id:: other__x] ^x";

function plan(notes, closed, options = {}) {
  const tasks = helpers.tasksFromDocuments(Object.entries(notes).map(([path, text]) => ({ path, text })));
  return helpers.planSuccessors({
    closed,
    index: helpers.buildDependentsIndex(tasks),
    dailyBefore: DAY,
    dailyPath: DAILY,
    today: TODAY,
    linkUnblocked: true,
    noteTexts: notes,
    selection: [],
    dependencySnapshotAvailable: true,
    leafProject: () => true,
    ...options,
  });
}

const editsOf = (result) => Object.fromEntries(result.edits.map((edit) => [`${edit.path}:${edit.line}`, edit.after]));

test("a project's last reason clears in both notes, and offers go under the project", () => {
  const notes = {
    "other.md": OTHER,
    "ship.md": project(
      "- [?] #task #prj Ship [dependsOn:: other__x] ^prj",
      "- [?] #task Live #prj_is_blocked ^live",
    ),
    "ship_ideas.md": ideas(
      "- [?] #task Parked #p2 #prj_is_blocked ^parked",
      `- [?] #task Later #p3 #prj_is_blocked [scheduled:: 2026-12-01] ^later`,
      "> - [?] #task Quoted #prj_is_blocked ^quoted",
    ),
  };
  const result = plan(notes, CLOSED_X);
  assert.deepEqual(editsOf(result), {
    "ship.md:5": "- [ ] #task #prj Ship [dependsOn:: other__x] ^prj",
    "ship.md:6": "- [ ] #task Live ^live",
    "ship_ideas.md:4": "- [ ] #task Parked #p2 ^parked",
    "ship_ideas.md:5": "- [?] #task Later #p3 [scheduled:: 2026-12-01] ^later",
  });
  const offers = result.offers.filter((offer) => offer.group === "project");
  assert.deepEqual(offers.map((offer) => [offer.notePath, offer.project]), [
    ["ship.md", "ship.md"],
    ["ship_ideas.md", "ship.md"],
  ]);
  const muted = result.still_blocked.find((row) => row.block_id === "later");
  assert.equal(muted.project, "ship.md");
});

test("parked tasks stay blocked while another project reason is left", () => {
  const notes = {
    "other.md": OTHER,
    "ship.md": project("- [?] #task #prj Ship [scheduled:: 2026-12-01] ^prj"),
    "ship_ideas.md": ideas("- [?] #task Parked #p2 #prj_is_blocked [dependsOn:: other__x] ^parked"),
  };
  const result = plan(notes, CLOSED_X);
  assert.deepEqual(result.edits, []);
  assert.deepEqual(result.still_blocked.map((row) => [row.note_path, row.project, row.reason]), [
    ["ship_ideas.md", "ship.md", "project"],
  ]);
});

test("a ^prj that waits for its own parked task does not block its project", () => {
  const notes = {
    "other.md": OTHER,
    "ship.md": project(
      "- [?] #task #prj Ship [dependsOn:: other__x, ship_ideas__parked] ^prj",
      "- [?] #task Live #prj_is_blocked ^live",
    ),
    "ship_ideas.md": ideas("- [?] #task Parked #p2 [scheduled:: 2026-12-01] [id:: ship_ideas__parked] ^parked"),
  };
  assert.deepEqual(Object.keys(editsOf(plan(notes, CLOSED_X))), ["ship.md:5", "ship.md:6"]);
  const recovery = helpers.buildBlockedDependentRecoveryPlan(
    Object.entries(notes).map(([path, text]) => ({ path, text })),
    CLOSED_X,
    { today: TODAY },
  );
  assert.deepEqual(recovery.edits.map((edit) => `${edit.path}:${edit.line}`), ["ship.md:5", "ship.md:6"]);
});

test("an idea note without its owner's key still belongs to the project; an area never blocks", () => {
  const parked = ideas("- [?] #task Parked #p2 #prj_is_blocked ^parked");
  const prj = "- [?] #task #prj Ship [dependsOn:: other__x] ^prj";
  const keyless = { "other.md": OTHER, "ship.md": note(['type: "[[project]]"', "status: wip"], prj), "ship_ideas.md": parked };
  assert.ok(editsOf(plan(keyless, CLOSED_X))["ship_ideas.md:4"]);
  const area = { "other.md": OTHER, "ship.md": note(['type: "[[area]]"', "status: wip"], prj), "ship_ideas.md": parked };
  assert.equal(editsOf(plan(area, CLOSED_X))["ship_ideas.md:4"], undefined);
});

test("keep-moving: a close in either note offers what is left in both, by lane", () => {
  const notes = {
    "ship.md": project("- [ ] #task #prj Ship ^prj", "- [x] #task A ^a", "- [ ] #task Ready ^ready"),
    "ship_ideas.md": ideas("- [x] #task B ^b", "- [*] #task Next ^next", "- [?] #task Parked #p1 [scheduled:: 2026-12-01] ^parked"),
  };
  for (const [path, blockId] of [["ship.md", "a"], ["ship_ideas.md", "b"]]) {
    const day = DAY.replace("ship#^a", `${path.slice(0, -3)}#^${blockId}`);
    const options = { keepMoving: true, dailyBefore: day, dailyAfter: day };
    const closed = [{ path, blockId, text: "done" }];
    assert.deepEqual(helpers.successorKeepMovingPotentialProjects(closed, notes, TODAY), ["ship.md"]);
    const result = plan(notes, closed, options);
    assert.deepEqual(result.keep_moving.map((row) => [row.note_path, row.offer.project]), [
      ["ship_ideas.md", "ship.md"],
      ["ship.md", "ship.md"],
    ]);
    const busy = `${day}\n\t- [[ship_ideas#^next]]`;
    assert.equal(plan(notes, closed, { ...options, dailyBefore: busy, dailyAfter: busy }).keep_moving.length, 0);
  }
});

test("a project whose remaining tasks are all parked is not finished", () => {
  const closed = [{ path: "ship.md", blockId: "a", taskId: "ship__a", text: "A" }];
  const ship = project("- [ ] #task #prj Ship #hide ^prj", "- [x] #task A [id:: ship__a] ^a");
  const parked = ideas("- [?] #task Parked #p2 [scheduled:: 2026-12-01] ^parked");
  assert.equal(plan({ "ship.md": ship, "ship_ideas.md": parked }, closed).unblocked.length, 0);
  assert.equal(plan({ "ship.md": ship, "ship_ideas.md": ideas() }, closed).unblocked[0].trigger, "project_empty");
  const lastParked = [{ path: "ship_ideas.md", blockId: "parked", text: "P" }];
  const both = { "ship.md": ship, "ship_ideas.md": ideas("- [x] #task Parked #p2 ^parked") };
  assert.equal(plan(both, lastParked).unblocked[0].block_id, "prj");
});

test("a new block ID is free in both notes", () => {
  const notes = {
    "ship.md": project("- [ ] #task Wash car ^Wash-Car"),
    "ship_ideas.md": ideas("- [ ] #task Wash car"),
  };
  assert.ok(helpers.collectPairUsedIds(notes, "ship_ideas.md").has("wash-car"));
  assert.ok(!helpers.collectPairUsedIds({ "ship_ideas.md": notes["ship_ideas.md"] }, "ship_ideas.md").has("wash-car"));
});

test("a parked task's blocked notice names the project", () => {
  const text = ideas("- [?] #task Parked #prj_is_blocked ^parked");
  assert.match(helpers.projectBlockedResidentNotice(text, "ship_ideas.md", 4, TODAY), /reason in ship\.md$/);
});

function makePlugin(sources, active) {
  const harness = createInMemoryObsidianApp(sources);
  const editor = createTextEditor(sources[active], { line: 5, ch: 4 });
  const plugin = new TaskStatusCyclerPlugin();
  plugin.getScheduleLogDateString = () => TODAY;
  attachActiveMarkdownView(plugin, harness, editor, active);
  return { harness, editor, plugin };
}

test("unblocking ^prj by hand releases the parked tasks in the other note", async () => {
  const sources = {
    "ship.md": project("- [ ] #task #prj Ship ^prj", "- [?] #task Live #prj_is_blocked ^live"),
    "ship_ideas.md": ideas("- [?] #task Parked #p2 #prj_is_blocked ^parked"),
  };
  const { harness, editor, plugin } = makePlugin(sources, "ship.md");
  await plugin.recoverProjectResidentsAfterPrjUnblock(editor, "ship.md");
  assert.match(editor.getValue(), /^- \[ \] #task Live/m);
  assert.match(harness.getSource("ship_ideas.md"), /^- \[ \] #task Parked #p2/m);
  assert.doesNotMatch(harness.getSource("ship_ideas.md"), /#prj_is_blocked/);
});

test("closing a prerequisite reads the other note of each pair", async () => {
  const sources = {
    "other.md": "- [ ] #task X [id:: other__x] ^x",
    "ship.md": project("- [?] #task #prj Ship [dependsOn:: other__x] ^prj"),
    "ship_ideas.md": ideas("- [?] #task Parked #p2 #prj_is_blocked ^parked"),
  };
  sources["other.md"] = OTHER;
  const { harness, editor, plugin } = makePlugin(sources, "other.md");
  const context = { editor, activePath: "other.md", today: TODAY };
  const recovered = await plugin.recoverBlockedDependentsNow(CLOSED_X, context);
  assert.deepEqual(recovered.failures, []);
  assert.match(harness.getSource("ship_ideas.md"), /^- \[ \] #task Parked #p2/m);

  const second = makePlugin(sources, "other.md");
  await second.plugin.finalizeClosedTasks(CLOSED_X, { ...context, editor: second.editor });
  assert.match(second.harness.getSource("ship.md"), /^- \[ \] #task #prj Ship/m);
  assert.match(second.harness.getSource("ship_ideas.md"), /^- \[ \] #task Parked #p2/m);
});
