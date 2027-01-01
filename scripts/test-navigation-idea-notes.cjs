// A project and its idea note are one project, and their block IDs are one set
// (bob-cli docs/idea-notes.md). The gestures that write both notes are in
// test-navigation-project-subtree-gestures.cjs.
const test = require("node:test");
const assert = require("node:assert/strict");
const { helpers: h, compatibleTasksSettings } = require("./navigation-hotkeys-harness.cjs");

const note = (properties, ...body) => ["---", ...properties, "---", ...body].join("\n");
const project = (...body) => note(['type: "[[project]]"', "status: wip", 'idea_note: "[[ship_ideas]]"'], ...body);
const ideas = (...body) => note(['parent: "[[ship]]"', 'type: "[[idea_note]]"'], ...body);

function withApp(caches, run) {
  const files = Object.keys(caches).map((path) => ({ path }));
  const app = {
    vault: {
      getAbstractFileByPath: (path) => files.find((file) => file.path === path) || null,
      getMarkdownFiles: () => files,
    },
    metadataCache: { getFileCache: (file) => caches[file.path] },
  };
  h.setIdeaNoteApp(app);
  try {
    return run(app);
  } finally {
    h.setIdeaNoteApp(null);
  }
}

const PAIR = {
  "ship.md": { frontmatter: { type: "[[project]]", idea_note: "[[ship_ideas]]" }, blocks: { prj: {}, "wash-car": {} } },
  "ship_ideas.md": { frontmatter: { type: "[[idea_note]]", parent: "[[ship]]" }, blocks: { parked: {} } },
  "sub.md": { frontmatter: { type: "[[project]]", parent: "[[ship]]" } },
};

test("an idea note is found under its owner and is no sub-project", () => {
  withApp(PAIR, (app) => {
    const map = h.buildProjectChildrenMap(app.vault.getMarkdownFiles(), (file) => PAIR[file.path].frontmatter);
    assert.deepEqual([...map.get("ship.md")], ["ship_ideas.md", "sub.md"]);
    assert.deepEqual([...map.ideaNotes], ["ship_ideas.md"]);
    assert.deepEqual([...h.projectIdeaNotes("ship.md", new Map(), map)], ["ship_ideas.md"]);
    assert.equal(h.countOpenProjectChildren(app, "ship.md"), 1);
  });
});

test("the recovery index holds parked tasks while their project is blocked", () => {
  const today = new Date(2026, 9, 12, 12);
  const index = (prj, parent = '"[[ship]]"') => h.buildScheduledRecoveryIndex(
    [
      { path: "ship.md", content: project(prj, "  - ⛓️ **DEPENDS ON:** [[job#^x]] · [[ship_ideas#^own]]") },
      { path: "ship_ideas.md", content: note([`parent: ${parent}`, 'type: "[[idea_note]]"'], "- [?] #task Parked #p2 ^parked", "- [ ] #task Own ^own") },
      { path: "job.md", content: "- [x] #task X ^x" },
    ],
    h.parseTasksStatusRegistry(compatibleTasksSettings()),
    today,
  );
  const state = (...args) => h.getScheduledRecoveryMetadata(index(...args), "ship_ideas.md", 4).state;
  assert.equal(state("- [?] #task #prj Ship [scheduled:: 2099-01-01] ^prj"), "blocked");
  assert.equal(state("- [?] #task #prj Ship ^prj"), "ready", "its own parked task is no reason");
  assert.equal(state("- [?] #task #prj Ship [scheduled:: 2099-01-01] ^prj", '"[[elsewhere]]"'), "ready");
});

test("the Depends on stage refuses a parked task of the same project", () => {
  const view = h.planDependencyStageView({
    current: [],
    candidates: ["ship_ideas.md", "sub_ideas.md", "job.md"].map((path) => ({ path, blockId: path.slice(0, -3), line: 4, status: "*", displayText: path, text: path })),
    query: "",
    dependent: {
      path: "ship.md", line: 4, key: "ship.md\x00prj", isProjectPrj: true,
      projectIdeaNotes: ["ship_ideas.md"],
      projectDescendantPaths: ["ship_ideas.md", "sub.md", "sub_ideas.md"],
    },
    edges: new Map(),
    linkedKeys: new Set(),
  });
  assert.deepEqual(
    Object.fromEntries(view.map((row) => [row.blockId, row.disabledReason || null])),
    { ship_ideas: "inside this project", sub_ideas: "inside a sub-project of this project", job: null },
  );
});

test("parked tasks take part in cycle checks as residents", () => {
  const files = new Map([
    ["ship.md", project("- [ ] #task #prj Ship ^prj", "- [ ] #task Live ^live")],
    ["ship_ideas.md", ideas("- [?] #task Parked ^parked", "- [x] #task Old ^old")],
  ]);
  const keys = h.projectDependentResidentKeys(files.get("ship.md"), "ship.md", 5, files);
  assert.deepEqual([...keys], [["ship.md", "live"], ["ship_ideas.md", "parked"]].map((key) => h.dependencyStageRowKey(...key)));
  assert.equal(h.projectDependentResidentKeys(files.get("ship.md"), "ship.md", 5).length, 1);
});

test("a typed block ID that the other note uses is refused by name", () => {
  withApp(PAIR, () => {
    const check = (id, path) => h.validateBlockIdCandidate(id, "- [ ] #task New", { path });
    assert.deepEqual({ ...check("Wash-Car", "ship_ideas.md") }, {
      id: "Wash-Car", valid: false, state: "duplicate", message: "Already exists in ship",
    });
    assert.equal(check("parked", "ship.md").message, "Already exists in ship_ideas");
    assert.equal(check("free", "ship.md").valid, true);
    assert.equal(check("parked", "other.md").valid, true);
    assert.equal(check("parked").valid, true);
  });
});

test("a moved task may not take an ID of the other note, unless it comes from there", () => {
  const move = (sourcePath) => h.planTaskMoveAcrossFiles({
    sourcePath,
    sourceContent: "- [ ] #task Wash ^parked",
    destinationPath: "ship.md",
    destinationContent: project("", "## Tasks", "- [ ] #task #prj Ship ^prj"),
    targets: [{ line: 0, rawLine: "- [ ] #task Wash ^parked" }],
  });
  withApp(PAIR, () => {
    assert.equal(move("other.md").error, "ship_ideas already contains block ID: parked");
    assert.equal(move("ship_ideas.md").error, null);
  });
});
