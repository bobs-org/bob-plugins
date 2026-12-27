// What a template would add, from Obsidian's index: each row of bob's lookup,
// and the words the card shows.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { DAY, WEEK, listOf, makeFixture, task, template } = require("./task-templates-harness.cjs");

const DAY_LINE = (mark) => `- [${mark}] #task Summarize 2026-12-27 ^day-2026-12-27\n`;

async function planOf(notes, { templates = [template("week", "w", [DAY, WEEK])], open = null } = {}) {
  const fixture = makeFixture({ notes, list: listOf(templates) });
  await fixture.store.start();
  return fixture.plan(templates[0].id, open);
}
const states = (plan) => plan.tasks.map((item) => item.state);

test("nothing there: everything is added", async () => {
  const plan = await planOf({ "gtd_daily.md": "" });
  assert.deepEqual(states(plan), ["missing", "missing"]);
  assert.deepEqual([plan.missing, plan.agents, plan.last, plan.problem], [2, 2, null, null]);
  assert.deepEqual(plan.tasks[1].waits, ["starts after Summarize 2026-12-27"]);
  assert.equal(plan.tasks[1].note, "gtd_daily");
});

test("an open task is skipped, and the next one still waits for it", async () => {
  for (const mark of [" ", "/", "*", "?"]) {
    const plan = await planOf({ "gtd_daily.md": DAY_LINE(mark) });
    assert.deepEqual(states(plan), ["open", "missing"]);
    assert.deepEqual([plan.missing, plan.agents], [1, 1]);
    assert.deepEqual(plan.tasks[1].waits, ["starts after Summarize 2026-12-27"]);
    assert.deepEqual(plan.last, { path: "gtd_daily.md", blockId: "day-2026-12-27" });
  }
});

test("a finished task is skipped, and nothing waits for it", async () => {
  for (const mark of ["x", "X", "-"]) {
    const plan = await planOf({ "gtd_daily.md": DAY_LINE(mark) });
    assert.deepEqual(states(plan), ["closed", "missing"]);
    assert.deepEqual(plan.tasks[1].waits, []);
  }
});

test("any task in the archive is finished", async () => {
  const plan = await planOf({ "gtd_daily.md": "", "done/gtd_daily.md": DAY_LINE("x") });
  assert.deepEqual(states(plan), ["archived", "missing"]);
  assert.deepEqual(plan.tasks[1].waits, []);
  assert.deepEqual(plan.last, { path: "done/gtd_daily.md", blockId: "day-2026-12-27" });
});

test("IDs compare without case, and the note's own spelling is opened", async () => {
  const plan = await planOf({ "gtd_daily.md": "- [ ] #task Draft ^Week-2026-w52\n" });
  assert.deepEqual(states(plan), ["missing", "open"]);
  assert.equal(plan.last.blockId, "Week-2026-w52");
});

test("an ID on something else stops the template and names the line", async () => {
  for (const line of ["- Summarize ^day-2026-12-27", "- [ ] no tag ^day-2026-12-27", "A paragraph ^day-2026-12-27"]) {
    const plan = await planOf({ "gtd_daily.md": `Intro\n\n${line}\n` });
    assert.equal(plan.tasks[0].state, "blocked");
    assert.equal(plan.problem, "^day-2026-12-27 is on line 3 of gtd_daily.md, which is not a task.");
  }
});

test("a mended note counts at once, though the list still has the problem", async () => {
  const problems = [{ code: "id_not_a_task", line: 1, message: "old" }];
  const templates = [template("week", "w", [DAY], { problems })];
  assert.equal((await planOf({ "gtd_daily.md": DAY_LINE(" ") }, { templates })).problem, null);
});

test("an open task speaks for an ID that two lines share", async () => {
  const plan = await planOf({ "gtd_daily.md": DAY_LINE("x") + DAY_LINE(" ") });
  assert.equal(plan.tasks[0].state, "open");
});

test("bob's answer holds for a note that Obsidian has not read yet", async () => {
  const templates = [template("week", "w", [{ ...DAY, state: "open" }, { ...WEEK, state: "archived" }])];
  const plan = await planOf({ "gtd_daily.md": undefined }, { templates });
  assert.deepEqual(states(plan), ["open", "archived"]);
  assert.deepEqual(plan.last, { path: "done/gtd_daily.md", blockId: "week-2026-W52" });
});

test("a missing note has no tasks", async () => {
  assert.deepEqual(states(await planOf({})), ["missing", "missing"]);
});

test("a refused template says why, with the line", async () => {
  const problems = [{ code: "unknown_date_name", line: 2, message: "`{last_week}` is not a date name" }];
  const warnings = [{ code: "id_without_date", line: 1, message: "only once, ever" }];
  const plan = await planOf({}, { templates: [template("week", "w", [], { problems, warnings })] });
  assert.equal(plan.problem, "Line 2: `{last_week}` is not a date name.");
  assert.deepEqual(plan.warnings, ["Line 1: Only once, ever."]);
});

test("tasks without a note look in the note they would go to, and its archive", async () => {
  const walk = task("Take a walk", "walk-2026-12-28", { route: null, path: null, archive: null });
  const notes = {
    "health.md": '---\ntype: "[[area]]"\ndone_tasks: done/health\n---\n',
    "done/health.md": "- [x] #task Take a walk ^walk-2026-12-28\n",
    "mac_inbox.md": '---\ntype: "[[area]]"\n---\n',
  };
  const templates = [template("walk", null, [walk])];
  const here = await planOf(notes, { templates, open: "health.md" });
  assert.deepEqual([here.tasks[0].state, here.tasks[0].note, here.into], ["archived", "health", "health.md"]);
  const inbox = await planOf(notes, { templates });
  assert.deepEqual([inbox.tasks[0].state, inbox.tasks[0].note, inbox.into], ["missing", "mac_inbox", null]);
});

test("only an area or project note that capture can name takes such tasks", async () => {
  const walk = template("walk", null, [task("Take a walk", null, { route: null, path: null, archive: null })]);
  const project = '---\ntype: "[[project]]"\n---\n';
  for (const [open, into] of [
    ["garden.md", "garden.md"], ["sub/garden.md", null], ["My Garden.md", null], ["Garden.md", null],
  ]) {
    assert.equal((await planOf({ [open]: project }, { templates: [walk], open })).into, into, open);
  }
});

test("a bob that does not say which tasks start an agent marks them all", async () => {
  const old = { ...DAY };
  delete old.agent;
  const plan = await planOf({}, { templates: [template("day", "d", [old], { agents: true })] });
  assert.equal(plan.agents, 1);
});

test("links to tasks outside the template name their place", async () => {
  const waits = [{ label: "depends on", title: null, route: "health", block_id: "gym" }];
  const plan = await planOf({}, { templates: [template("run", "r", [task("Run", null, { waits_for: waits })])] });
  assert.deepEqual(plan.tasks[0].waits, ["depends on health:gym"]);
});
