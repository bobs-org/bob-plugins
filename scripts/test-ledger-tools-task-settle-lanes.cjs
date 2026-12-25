// Which section a settle files a started task under: the `split_lane_sections`
// switch, the agent answers behind Review, and what a delayed settle sees when
// it fires. The bytes themselves are pinned by the settle vectors.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const test = require("node:test");
const { Cm6MappingEditor } = require("./cm6-mapping-editor.cjs");
const { LedgerToolsPlugin, TestMarkdownView, agentNote, link, makeVault } = require("./agent-walk-live-harness.cjs");
const { helpers } = LedgerToolsPlugin;

const AREA = "Areas/home.md";
const SPLIT = { plan: { split_lane_sections: true } };
const JOINED = { plan: { split_lane_sections: false } };
const note = (...lines) => ["---", "type: [[area]]", "---", "## Tasks", "", ...lines, ""].join("\n");
const mixed = note(
  "- [ ] #task Idea ^idea",
  `- [/] #task Returned ${link("back")} ^returned`,
  "- [/] #task Doing ^doing",
  "- [*] #task Chosen ^chosen",
);
const returned = { "agents/2026/back.md": agentNote("back", "review") };

const settle = (vault, contents, path = AREA) =>
  vault.plugin.api.taskSettle.settleNote({ path, contents });

// The section a task sits in: its nearest heading.
function sectionOf(contents, id) {
  const lines = contents.split("\n");
  const at = lines.findIndex((line) => line.endsWith(`^${id}`));
  assert.ok(at >= 0, `^${id} is in the note`);
  const heading = lines.slice(0, at).reverse().find((line) => line.startsWith("#"));
  return heading.replace(/^#+ /, "");
}
const sectionsOf = (contents, ids = ["idea", "returned", "doing", "chosen"]) =>
  Object.fromEntries(ids.map((id) => [id, sectionOf(contents, id)]));

const SPLIT_SECTIONS = { idea: "Tasks", returned: "Review", doing: "In Progress", chosen: "Next" };
const JOINED_SECTIONS = {
  idea: "Tasks",
  returned: "Next & In Progress",
  doing: "Next & In Progress",
  chosen: "Next & In Progress",
};

// The ticker runs on an interval the mock clock does not drive.
function passMinute(t, vault) {
  t.mock.timers.tick(60_000);
  vault.plugin.minuteTickerTick(new Date());
}

function openEditor(vault, contents, cursor) {
  const editor = new Cm6MappingEditor(contents, cursor);
  const view = new TestMarkdownView();
  view.editor = editor;
  view.file = { path: AREA };
  view.getViewType = () => "markdown";
  vault.app.workspace.iterateAllLeaves = (visit) => visit({ view });
  return editor;
}

const identityAt = (editor, id) => {
  const line = editor.getValue().split("\n").findIndex((text) => text.endsWith(`^${id}`));
  return { blockId: id, line, text: editor.getLine(line) };
};

test("the switch splits, joins, or keeps each note's sections", (t) => {
  const vault = makeVault(t, { notes: returned, config: SPLIT });
  const split = settle(vault, mixed).contents;
  assert.deepEqual(sectionsOf(split), SPLIT_SECTIONS);
  assert.equal(settle(vault, split).changed, false, "settling again changes nothing");

  vault.setConfig(JOINED);
  assert.deepEqual(sectionsOf(settle(vault, split).contents), SPLIT_SECTIONS, "read once a minute, not per settle");
  passMinute(t, vault);
  const joined = settle(vault, split).contents;
  assert.deepEqual(sectionsOf(joined), JOINED_SECTIONS);

  for (const config of [{}, { plan: { max_review: 13 } }, { plan: { split_lane_sections: null } }]) {
    vault.setConfig(config);
    vault.plugin.taskSettleRefreshConfig();
    assert.equal(settle(vault, split).changed, false, "a split note stays split");
    assert.equal(settle(vault, joined).changed, false, "a joined note stays joined");
    assert.deepEqual(sectionsOf(settle(vault, mixed).contents), JOINED_SECTIONS, "a new note gets the old layout");
  }
});

test("an invalid switch warns once, keeps the sections, and leaves other plan settings alone", (t) => {
  const warnings = [];
  t.mock.method(console, "warn", (text) => { warnings.push(String(text)); });
  const vault = makeVault(t, { notes: returned, config: SPLIT });
  const split = settle(vault, mixed).contents;
  vault.setConfig({ plan: { split_lane_sections: "yes", max_review: 13 } });
  for (let minute = 0; minute < 3; minute += 1) passMinute(t, vault);
  assert.equal(settle(vault, split).changed, false);
  assert.deepEqual(sectionsOf(settle(vault, mixed).contents), JOINED_SECTIONS);
  const about = warnings.filter((text) => text.includes("split_lane_sections"));
  assert.equal(about.length, 1);
  assert.match(about[0], /must be true or false/);
  assert.equal(vault.plugin.api.caps().maxReview, 13);
});

test("a config Bob cannot read never converts a note or moves a task out of Review", (t) => {
  const vault = makeVault(t, { notes: returned, config: SPLIT });
  const split = settle(vault, mixed).contents;
  // Its agent is done, so a readable config would move the task.
  vault.write("agents/2026/back.md", agentNote("back", "accepted"));
  assert.equal(sectionOf(settle(vault, split).contents, "returned"), "In Progress");

  const unreadable = {
    "invalid YAML": () => vault.setConfig("{ not yaml"),
    "a read that fails": () => {
      vault.setConfig(JOINED);
      t.mock.method(fs, "readFileSync", () => { throw Object.assign(new Error("denied"), { code: "EACCES" }); });
    },
    "a file changing underneath": () => {
      vault.setConfig(JOINED);
      const read = fs.readFileSync;
      t.mock.method(fs, "readFileSync", (path, ...rest) => {
        const text = read(path, ...rest);
        fs.appendFileSync(path, " ");
        return text;
      });
    },
  };
  for (const [name, breakConfig] of Object.entries(unreadable)) {
    breakConfig();
    vault.plugin.taskSettleRefreshConfig();
    if (fs.readFileSync.mock) fs.readFileSync.mock.restore();
    assert.equal(vault.plugin.taskSettleLayout, null, name);
    assert.equal(settle(vault, split).changed, false, name);
    assert.deepEqual(sectionsOf(settle(vault, mixed).contents), JOINED_SECTIONS, name);
  }
  vault.setConfig(SPLIT);
  vault.plugin.taskSettleRefreshConfig();
  assert.equal(sectionOf(settle(vault, split).contents, "returned"), "In Progress", "and it recovers");
});

test("Review takes a known waiting agent, and only a known answer moves a task out", (t) => {
  const agents = {
    "agents/2026/asks.md": agentNote("asks", "needs_you"),
    "agents/2026/failed.md": agentNote("failed", "failed"),
    "agents/2026/back.md": agentNote("back", "review"),
    "agents/2026/runs.md": agentNote("runs", "running"),
    "agents/2026/newer.md": agentNote("newer", "review", "next: [later]\n"),
    "agents/2026/redone.md": agentNote("redone", "review", "change_request: Try again\n"),
    "agents/2026/damaged.md": "---\nagent: damaged\nstate: review\n---\n",
    "agents/2026/plain.md": "No frontmatter.\n",
    "agents/2026/future.md": agentNote("future", "a_state_from_later"),
    "agents/2026/loading.md": agentNote("loading", "review"),
  };
  const vault = makeVault(t, { notes: agents, config: SPLIT });
  // The lane keeps showing its last readable facts while the note reindexes.
  assert.equal(vault.plugin.reviewLaneRow({ originalMarkdown: `- [/] #task A ${link("loading")}`, path: AREA }).group, "review");
  vault.caches.delete("agents/2026/loading.md");

  // Each row: the links on the line, then where it goes from the intake and
  // from Review.
  const cases = [
    ["", "In Progress", "In Progress"],
    [link("asks"), "Review", "Review"],
    [link("failed"), "Review", "Review"],
    [link("back"), "Review", "Review"],
    [link("runs"), "In Progress", "In Progress"],
    [link("newer"), "In Progress", "In Progress"],
    [link("redone"), "In Progress", "In Progress"],
    ["[[Areas/other]]", "In Progress", "In Progress"],
    // Bob cannot tell, so the task stays where it is.
    [link("missing"), "In Progress", "Review"],
    [link("damaged"), "In Progress", "Review"],
    [link("plain"), "In Progress", "Review"],
    [link("future"), "In Progress", "Review"],
    [link("loading"), "In Progress", "Review"],
    [`${link("runs")} ${link("missing")}`, "In Progress", "Review"],
    // A known waiting agent wins over one that cannot be read.
    [`${link("back")} ${link("loading")}`, "Review", "Review"],
    [`${link("missing")} ${link("asks")}`, "Review", "Review"],
  ];
  for (const [links, fromIntake, fromReview] of cases) {
    const task = `- [/] #task Row ${links} ^row`;
    assert.equal(sectionOf(settle(vault, note(task)).contents, "row"), fromIntake, `intake: ${links}`);
    const reviewed = settle(vault, note(`- [/] #task Row ${link("back")} ^row`)).contents
      .replace(link("back"), links);
    assert.equal(sectionOf(settle(vault, reviewed).contents, "row"), fromReview, `review: ${links}`);
  }

  // `loading` still reads as waiting in the live lane; only a settle waits.
  const row = { originalMarkdown: `- [/] #task B ${link("loading")}`, path: AREA };
  assert.equal(vault.plugin.reviewLaneRow(row).group, "review");
  assert.equal(vault.plugin.reviewLanePlacement(row.originalMarkdown, AREA), "unknown");
});

test("an agents config Bob refuses leaves Review alone and does not stop the switch", (t) => {
  const vault = makeVault(t, { notes: returned, config: SPLIT });
  const split = settle(vault, mixed).contents;
  vault.setConfig({ ...SPLIT, agents: { folder: "../elsewhere" } });
  vault.plugin.taskSettleRefreshConfig();
  assert.equal(settle(vault, split).changed, false);
  assert.deepEqual(
    sectionsOf(settle(vault, mixed).contents),
    { ...SPLIT_SECTIONS, returned: "In Progress" },
  );
});

test("agents are looked up in the configured folder", (t) => {
  const vault = makeVault(t, {
    notes: { "runs/bots/2026/back.md": agentNote("back", "review") },
    config: { ...SPLIT, agents: { folder: "runs/bots" } },
  });
  const contents = note(
    `- [/] #task Here ${link("back", "runs/bots/2026")} ^here`,
    `- [/] #task Old folder ${link("back")} ^old`,
  );
  assert.deepEqual(sectionsOf(settle(vault, contents).contents, ["here", "old"]), {
    here: "Review",
    old: "In Progress",
  });
});

test("no taskSettle call touches the disk", (t) => {
  const vault = makeVault(t, { notes: returned, config: SPLIT });
  const editor = openEditor(vault, mixed, { line: 7, ch: 0 });
  const api = vault.plugin.api.taskSettle;
  const touched = [];
  for (const name of ["statSync", "lstatSync", "readFileSync", "existsSync", "openSync", "readdirSync"]) {
    const real = fs[name];
    t.mock.method(fs, name, (...args) => { touched.push(`${name} ${args[0]}`); return real(...args); });
  }
  assert.equal(api.settleNote({ path: AREA, contents: mixed }).changed, true);
  assert.equal(api.applyToEditor(editor, AREA, { identity: identityAt(editor, "doing") }).applied, true);
  editor.content = mixed;
  api.schedulePending({ editor, path: AREA, identity: identityAt(editor, "doing") });
  assert.equal(api.flushPending()[0].result.applied, true);
  assert.deepEqual(touched, []);
});

test("a staged gesture is filed by the line it writes, not the one it replaces", (t) => {
  const vault = makeVault(t, { notes: returned, config: SPLIT });
  const editor = openEditor(vault, note("- [ ] #task Row ^row"), { line: 5, ch: 2 });
  const before = editor.getValue();
  const result = vault.plugin.api.taskSettle.applyToEditor(editor, AREA, {
    expected: before,
    contents: before.replace("- [ ] #task Row", `- [/] #task Row ${link("back")}`),
    identity: { blockId: "row", line: 5 },
  });
  assert.equal(result.applied, true);
  assert.equal(sectionOf(editor.getValue(), "row"), "Review");
  assert.equal(editor.undoGroups, 1);
});

// One delayed settle of `^returned`, with `meanwhile` run before it fires.
function delayed(t, vault, contents, meanwhile) {
  const editor = openEditor(vault, contents, { line: 6, ch: 0 });
  vault.plugin.api.taskSettle.schedulePending({ editor, path: AREA, identity: identityAt(editor, "returned") });
  t.mock.timers.tick(300);
  meanwhile(editor);
  editor.transactions.length = 0;
  t.mock.timers.tick(200);
  return editor;
}

function assertMinimalEdit(editor, before) {
  assert.equal(editor.transactions.length, 1);
  const { changes } = editor.transactions[0];
  assert.equal(helpers.taskSettleIsWholeDocumentReplacement(changes, before.split("\n")), false);
  // Lines the settle did not move are not in the edit.
  const touches = (line) => changes.some((change) => change.from.line <= line && (change.to || change.from).line > line);
  before.split("\n").forEach((text, line) => {
    if (/^(---|type:|## Tasks|- \[ \] )/.test(text)) assert.equal(touches(line), false, text);
  });
}

test("a delayed settle uses what the agent says when it fires", (t) => {
  const vault = makeVault(t, {
    notes: { "agents/2026/back.md": agentNote("back", "running") },
    config: SPLIT,
  });
  const came = delayed(t, vault, mixed, () => {
    vault.write("agents/2026/back.md", agentNote("back", "review"));
  });
  assert.deepEqual(sectionsOf(came.getValue()), SPLIT_SECTIONS);
  assertMinimalEdit(came, mixed);

  const settled = came.getValue();
  const left = delayed(t, vault, settled, () => {
    vault.write("agents/2026/back.md", agentNote("back", "running"));
  });
  assert.equal(sectionOf(left.getValue(), "returned"), "In Progress");
  assertMinimalEdit(left, settled);

  // Gone from the index again, so nothing says it stopped waiting.
  vault.write("agents/2026/back.md", agentNote("back", "review"));
  const unsure = delayed(t, vault, settled, () => { vault.caches.delete("agents/2026/back.md"); });
  assert.equal(unsure.getValue(), settled);
  assert.equal(unsure.transactions.length, 0);
});

test("a delayed settle uses the switch and the text as they are when it fires", (t) => {
  const vault = makeVault(t, { notes: returned, config: {} });
  const editor = delayed(t, vault, mixed, (open) => {
    vault.setConfig(SPLIT);
    const line = open.getValue().split("\n").findIndex((text) => text.endsWith("^doing"));
    open.transaction({ changes: [{ from: { line, ch: 12 }, to: { line, ch: 12 }, text: "Still " }] });
  });
  assert.deepEqual(sectionsOf(editor.getValue()), SPLIT_SECTIONS);
  assert.match(editor.getValue(), /^- \[\/\] #task Still Doing \^doing$/m);

  vault.setConfig(JOINED);
  const split = editor.getValue();
  const back = delayed(t, vault, split, () => {});
  assert.deepEqual(sectionsOf(back.getValue()), JOINED_SECTIONS);
  assertMinimalEdit(back, split);
});

test("a settle before the plugin has read its config keeps every section", () => {
  const plugin = new LedgerToolsPlugin({ vault: {}, metadataCache: {}, workspace: {} }, {});
  assert.equal(plugin.taskSettleGrouping(AREA).layout, "keep");
  assert.equal(plugin.taskSettleGrouping(AREA).agents("- [/] #task A"), "unknown");
});
