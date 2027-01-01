// The block ID prompt and the Pomodoro link check treat a project and its idea
// note as one project (bob-cli docs/idea-notes.md).
const test = require("node:test");
const assert = require("node:assert/strict");
const { helpers: h } = require("./block-id-prompt-harness.cjs");

const TODAY = new Date(2026, 9, 12);
const note = (properties, ...body) => ["---", ...properties, "---", ...body].join("\n");
const ideas = (...body) => note(['parent: "[[ship]]"', 'type: "[[idea_note]]"'], ...body);
const project = (prj) => note(['type: "[[project]]"', "status: wip"], prj);

function check(notes, path, line = 4) {
  const documents = Object.entries(notes).map(([notePath, text]) => ({ path: notePath, text }));
  return h.planTaskLinkBlockConsumption(documents, path, line, TODAY);
}

test("a link to a parked task of a waiting project is not planned work, and raises what the project waits for", () => {
  const plan = check({
    "ship.md": project("- [?] #task #prj Ship [dependsOn:: job__x] ^prj"),
    "ship_ideas.md": ideas("- [?] #task Parked #p2 #prj_is_blocked ^parked"),
    "job.md": "- [ ] #task X [id:: job__x] ^x",
  }, "ship_ideas.md");
  assert.equal(plan.blocked, true);
  assert.equal(plan.updatesByPath.get("job.md").text, "- [*] #task X [id:: job__x] ^x");
});

test("a project date holds its parked tasks", () => {
  const plan = check({
    "ship.md": project("- [?] #task #prj Ship [scheduled:: 2026-12-01] ^prj"),
    "ship_ideas.md": ideas("- [?] #task Parked #p2 #prj_is_blocked ^parked"),
  }, "ship_ideas.md");
  assert.equal(plan.blocked, true);
  assert.equal(plan.projectSchedule, "2026-12-01");
  assert.equal(plan.dependencyBlocked, false);
});

test("a ^prj that lists its own parked task does not wait for it", () => {
  const notes = {
    "ship.md": project("- [ ] #task #prj Ship [dependsOn:: ship_ideas__parked] ^prj"),
    "ship_ideas.md": ideas("- [?] #task Parked #p2 [id:: ship_ideas__parked] ^parked"),
  };
  assert.equal(check(notes, "ship.md").blocked, false);
  const stranger = notes["ship_ideas.md"].replace("[[ship]]", "[[elsewhere]]");
  assert.equal(check({ ...notes, "ship_ideas.md": stranger }, "ship.md").blocked, true);
});

test("a suggested block ID is free in both notes", () => {
  const files = ["ship.md", "ship_ideas.md"].map((path) => ({ path }));
  const caches = {
    "ship.md": { frontmatter: { type: "[[project]]", idea_note: "[[ship_ideas]]" }, blocks: {} },
    "ship_ideas.md": { frontmatter: { type: "[[idea_note]]", parent: "[[ship]]" }, blocks: { "wash-car": {} } },
  };
  h.setIdeaNoteApp({
    vault: { getAbstractFileByPath: (path) => files.find((file) => file.path === path) || null, getMarkdownFiles: () => files },
    metadataCache: { getFileCache: (file) => caches[file.path] },
  });
  try {
    const line = "- [ ] #task Wash car";
    const free = h.suggestPromptBlockId(line, line, { notePath: "other.md" });
    caches["ship_ideas.md"].blocks = { [free]: {} };
    assert.notEqual(h.suggestPromptBlockId(line, line, { notePath: "ship.md" }), free);
    assert.equal(h.ideaNoteIdClash("ship.md", free.toUpperCase()), "ship_ideas.md");
  } finally {
    h.setIdeaNoteApp(null);
  }
});

test("the task link picker puts both notes under This note, and names the idea note after its owner", () => {
  const caches = {
    "ship.md": { frontmatter: { type: "[[project]]", idea_note: "[[ship_ideas]]" } },
    "ship_ideas.md": { frontmatter: { type: "[[idea_note]]", parent: "[[ship]]" } },
  };
  const files = Object.keys(caches).map((path) => ({ path }));
  const index = new h.TaskWikilinkIndex();
  index.ingestNote("aaa.md", "- [*] #task Wash early ^early", null);
  index.ingestNote("ship_ideas.md", "- [?] #task Wash parked ^parked", null);
  index.ingestNote("ship.md", "\n\n- [ ] #task Wash live ^live", null);
  const plan = (ownerPath, query = "") => h.buildTaskWikilinkPickerPlan({
    rows: index.rowsForPicker({ ownerPath }), query, ownerPath, source: { sourcePath: ownerPath },
  }).items;
  const rows = (items) => items.filter((item) => item.kind === "row")
    .map((item) => [item.group, item.locator.filename, item.row.blockId]);
  h.setIdeaNoteApp({
    vault: { getAbstractFileByPath: (path) => files.find((file) => file.path === path) || null, getMarkdownFiles: () => files },
    metadataCache: { getFileCache: (file) => caches[file.path] },
  });
  try {
    for (const query of ["", "wash"]) {
      assert.deepEqual(rows(plan("ship.md", query)), [
        ["in_this_note", "ship", "live"], ["in_this_note", "ship › ideas", "parked"], ["next", "aaa", "early"],
      ]);
      assert.deepEqual(rows(plan("ship_ideas.md", query)), [
        ["in_this_note", "ship › ideas", "parked"], ["in_this_note", "ship", "live"], ["next", "aaa", "early"],
      ]);
    }
    const elsewhere = plan("other.md");
    assert.deepEqual(elsewhere.filter((item) => item.kind === "note").map((item) => item.locator), ["ship", "ship › ideas"]);
    assert.equal(elsewhere.find((item) => item.row && item.row.blockId === "parked").replacement, "[[ship_ideas#^parked]]");
  } finally {
    h.setIdeaNoteApp(null);
  }
});
