// Splits, requirement carries and project promotions that turn text already
// tagged #agent into a task, over the real Ledger Tools detector
// (bob-cli-13p.7): what they ask, what a no leaves alone, and what a note that
// changed under the card does.
"use strict";
const assert = require("node:assert/strict");
const test = require("node:test");
const { helpers: ledger } = require("./task-todos-harness.cjs");
const {
  helpers, NavigationHotkeysPlugin, TransactionEditor, notices, parseFrontmatterFromContent,
} = require("./navigation-hotkeys-harness.cjs");

// Every TODO card that opens is answered by `answer(copy)`: true or false,
// after whatever else it does to the note meanwhile.
const cards = [];
let answer = () => false;
helpers.AgentTodoCardModal.prototype.open = function open() {
  cards.push(this.review.copy.title);
  const reply = answer(this.review.copy);
  queueMicrotask(() => {
    const settle = this.onSettle;
    this.onSettle = null;
    settle(reply);
  });
};

const OWNER = "- [ ] #task Move the site [created:: 2026-10-20] ^move";

// A vault of notes, with the first one open in an editor at `line`.
function setup(notes, { line = 1, reply = false } = {}) {
  cards.length = 0;
  notices.length = 0;
  const [path] = Object.keys(notes);
  const files = new Map(Object.entries(notes).map(([at, content]) => [at, {
    path: at, basename: at.replace(/\.md$/, ""), extension: "md", content,
  }]));
  const editor = new TransactionEditor(notes[path], { line, ch: 4 });
  const view = { file: files.get(path), editor, save: async () => { view.file.content = editor.getValue(); } };
  const plugin = new NavigationHotkeysPlugin();
  const write = (at, content) => {
    files.set(at, { path: at, basename: at.replace(/\.md$/, ""), extension: "md", content });
    return files.get(at);
  };
  plugin.app = {
    vault: {
      getAbstractFileByPath: (at) => files.get(at) || null,
      getMarkdownFiles: () => [...files.values()],
      getRoot: () => "",
      read: async (file) => file.content,
      cachedRead: async (file) => file.content,
      process: async (file, change) => { file.content = change(file.content); return file.content; },
      create: async (at, content) => write(at, content),
      delete: async (file) => files.delete(file.path),
    },
    workspace: { getLeavesOfType: () => [], getActiveViewOfType: () => view },
    fileManager: { processFrontMatter: async (_file, change) => change({}) },
    metadataCache: {
      getBacklinksForFile: () => ({ data: {} }),
      getFirstLinkpathDest: () => null,
      getFileCache: (file) => ({ frontmatter: file === view.file
        ? { type: "[[area]]" }
        : parseFrontmatterFromContent(file.content) }),
    },
    plugins: { plugins: {
      "bob-ledger-tools": { api: { taskTodos: { version: 1, scan: ledger.taskTodosScan } } },
      "templater-obsidian": { templater: {
        create_new_note_from_template: async (_template, _folder, name) => write(`${name}.md`, PROJECT_TEMPLATE),
      } },
    } },
  };
  plugin.api = { taskSplit: helpers.createTaskSplitApi(plugin) };
  plugin.getOpenMarkdownEditorForPath = (at) => (at === path ? editor : null);
  plugin.getActiveMarkdownView = () => view;
  plugin.isMarkdownFile = (file) => Boolean(file && /\.md$/.test(file.path));
  plugin.openMarkdownFileWithLeafReuse = async () => true;
  plugin.focusTaskMoveDestination = async () => true;
  answer = typeof reply === "function" ? (copy) => reply(copy, { editor, files }) : () => reply;
  return {
    plugin, editor, view, files,
    text: (at = path) => (at === path ? editor.getValue() : files.get(at)?.content),
    line: (needle, at = path) => (at === path ? editor.getValue() : files.get(at).content)
      .split("\n").find((entry) => entry.includes(needle)),
    split: (selection) => plugin.splitBulletsIntoTasks(editor, view, selection),
  };
}
const PROJECT_TEMPLATE = [
  "- [ ] #task #prj (REPLACE WITH PROJECT COMPLETION CRITERIA) #hide ^prj",
  "", "## Tasks", "", "- [ ] #task (REPLACE WITH TASK DESCRIPTION)",
].join("\n");

test("a tagged bullet asks before it becomes a task, and a no changes nothing", async () => {
  const source = [OWNER, "  - Pick a host #agent", "    - TODO: compare prices", ""].join("\n");
  const note = setup({ "work.md": source });
  assert.equal(await note.split(), false);
  assert.deepEqual(cards, ["Split into an #agent task with 1 TODO?"]);
  assert.equal(note.text(), source);
  assert.deepEqual(notices, []);

  const yes = setup({ "work.md": source }, { reply: true });
  assert.equal(await yes.split(), true);
  assert.equal(cards.length, 1);
  assert.match(yes.line("#task Pick a host"), /^- \[ \] #task Pick a host #agent /);
  assert.match(yes.text(), /TODO: compare prices/);
});

test("splits without a live tag or a TODO ask nothing", async () => {
  for (const block of [
    ["  - Pick a host #agent", "    - Compare prices"],
    ["  - Pick a host", "    - TODO: compare prices"],
    ["  - Pick a host `#agent`", "    - TODO: compare prices"],
    // A nested task keeps its own TODOs.
    ["  - Pick a host #agent", "    - [ ] #task Ask around ^ask", "      - TODO: who?"],
  ]) {
    const note = setup({ "work.md": [OWNER, ...block, ""].join("\n") });
    assert.equal(await note.split(), true, block.join("\n"));
    assert.deepEqual(cards, []);
    assert.ok(note.line("#task Pick a host"));
  }
});

test("a subtask that was armed already moves with a split in silence", async () => {
  const note = setup({ "work.md": [
    OWNER, "  - Hosting", "    - [ ] #task Pick a host #agent ^pick", "      - TODO: compare prices", "",
  ].join("\n") });
  assert.equal(await note.split(), true);
  assert.deepEqual(cards, []);
  assert.match(note.line("Pick a host"), /#task Pick a host #agent \^pick$/);
});

test("a note that changes under the card is left alone", async () => {
  const source = [OWNER, "  - Pick a host #agent", "    - TODO: compare prices", ""].join("\n");
  const note = setup({ "work.md": source }, { reply: (_copy, { editor }) => {
    editor.replaceRange(" and TODO: ask", { line: 2, ch: 26 }, { line: 2, ch: 26 });
    return true;
  } });
  const changed = source.replace("prices", "prices and TODO: ask");
  assert.equal(await note.split(), false);
  assert.equal(note.text(), changed);
  assert.deepEqual(notices, ["The note changed while the card was open; nothing was split"]);
});

test("the writers refuse a plan that nobody approved", async () => {
  const note = setup({ "work.md": [OWNER, "  - Pick a host #agent TODO", ""].join("\n") });
  note.plugin.confirmTaskSplitTodos = async () => ({ confirmed: true, approval: null });
  const before = note.text();
  assert.equal(await note.split(), false);
  assert.equal(note.text(), before);
  assert.deepEqual(notices, ["The task's TODOs changed; nothing was split"]);
});

test("a split into another note asks before either note changes", async () => {
  const daily = [
    "- [ ] #task Deploy [created:: 2026-11-03] [root:: launch] ^deploy",
    "  - Pick a host #agent", "    - TODO: compare prices", "",
  ].join("\n");
  const launch = ["# Launch", "", "## Tasks", "- [ ] #task Existing ^existing", ""].join("\n");
  const path = "2026/20261103.md";
  for (const reply of [false, true]) {
    const note = setup({ [path]: daily, "launch.md": launch }, { reply });
    await note.split();
    assert.deepEqual(cards, ["Split into an #agent task with 1 TODO?"]);
    const made = [...note.files.keys()].map((at) => note.text(at)).join("\n").includes("#task Pick a host #agent");
    assert.equal(made, reply);
    if (!reply) assert.deepEqual([note.text(), note.text("launch.md")], [daily, launch]);
  }
});

const REQS = [
  OWNER,
  "  - [ ] Pick a host #agent",
  "    - TODO: compare prices",
  "  - [ ] Write the runbook",
  "  - [ ] Name it #agent TODO(bryan): ask around",
  "",
].join("\n");

test("carrying a requirement asks with its own word", async () => {
  const note = setup({ "work.md": REQS });
  const carry = { notePath: "work.md", line: 2 };
  const kept = await note.plugin.api.taskSplit.carryReq(carry);
  assert.deepEqual([kept.ok, kept.code], [false, "split_todos_kept"]);
  assert.deepEqual(cards, ["Carry into an #agent task with 1 TODO?"]);
  assert.equal(note.text(), REQS);
  // The shortcut's own no is quiet: the card was the answer.
  assert.equal(await note.split(), false);
  assert.deepEqual(notices, []);
  assert.equal(note.text(), REQS);

  answer = () => true;
  const carried = await note.plugin.api.taskSplit.carryReq(carry);
  assert.equal(carried.ok, true, carried.message);
  assert.match(note.line("#task Pick a host"), /#agent/);
  assert.equal(cards.length, 3);
  // A requirement without both the tag and a TODO never asks.
  const plain = note.text().split("\n").findIndex((line) => line.includes("[ ] Write the runbook"));
  assert.equal((await note.plugin.api.taskSplit.carryReq({ notePath: "work.md", line: plain + 1 })).ok, true);
  assert.equal(cards.length, 3);
});

test("a carry plans again after the card, from the note as it is", async () => {
  // Another line changed: the carry still lands on it.
  const other = setup({ "work.md": REQS }, { reply: (_copy, { editor }) => {
    editor.replaceRange("Copy", { line: 3, ch: 8 }, { line: 3, ch: 13 });
    return true;
  } });
  assert.equal((await other.plugin.api.taskSplit.carryReq({ notePath: "work.md", line: 2 })).ok, true);
  assert.match(other.text(), /Copy the runbook/);
  // A second TODO arrived: the approval does not cover it.
  const more = setup({ "work.md": REQS }, { reply: (_copy, { editor }) => {
    editor.replaceRange(" TODO: ask", { line: 2, ch: 26 }, { line: 2, ch: 26 });
    return true;
  } });
  const refused = await more.plugin.api.taskSplit.carryReq({ notePath: "work.md", line: 2 });
  assert.deepEqual([refused.ok, refused.code], [false, "split_todos_changed"]);
  assert.doesNotMatch(more.text(), /#task Pick a host/);
  assert.equal(cards.length, 1);
});

// The close card's own use: bottom to top, each row found again in the text
// that the carries before it leave.
const rowRequest = (needle) => (notes) => {
  const at = notes["work.md"].split("\n").findIndex((line) => line.includes(`[ ] ${needle}`));
  return at < 0 ? null : { notePath: "work.md", line: at + 1 };
};

test("several carries share one question and keep an approval each", async () => {
  const note = setup({ "work.md": REQS }, { reply: true });
  const { taskSplit } = note.plugin.api;
  assert.equal(taskSplit.version, 2);
  const rows = ["Name it", "Write the runbook", "Pick a host", "Not here"];
  const { confirmed, asked, approvals } = await taskSplit.confirmCarries({
    notes: { "work.md": REQS }, carries: rows.map(rowRequest),
  });
  assert.deepEqual([confirmed, asked], [true, true]);
  assert.deepEqual(cards, ["Carry into 2 #agent tasks with 2 TODOs?"]);
  assert.deepEqual(approvals.map(Boolean), [true, false, true, false]);
  assert.equal(note.text(), REQS, "asking writes nothing");

  const carry = (index) => taskSplit.carryReq({
    ...rowRequest(rows[index])({ "work.md": note.text() }), approval: approvals[index],
  });
  assert.equal((await carry(0)).ok, true);
  assert.equal((await carry(1)).ok, true);
  // One row's TODO changed since: only that carry is refused.
  const line = note.text().split("\n").findIndex((entry) => entry.includes("compare prices"));
  note.editor.replaceRange("TODO: buy", { line, ch: 6 }, { line, ch: 26 });
  assert.equal((await carry(2)).code, "split_todos_changed");
  assert.equal(cards.length, 1, "an approval never asks again");
  assert.match(note.text(), /#task Name it #agent/);
  assert.doesNotMatch(note.text(), /#task Pick a host/);
});

test("a no to several carries approves none of them", async () => {
  const note = setup({ "work.md": REQS });
  const { taskSplit } = note.plugin.api;
  assert.deepEqual(await taskSplit.confirmCarries({
    notes: { "work.md": REQS }, carries: [rowRequest("Name it"), rowRequest("Pick a host")],
  }), { confirmed: false, asked: true, approvals: [] });
  // A carry that names no approval of its own is refused, not asked about.
  const refused = await taskSplit.carryReq({ notePath: "work.md", line: 2, approval: null });
  assert.equal(refused.code, "split_todos_changed");
  assert.equal(note.text(), REQS);
  assert.equal(cards.length, 1);
});

const PROJECT = [
  "- [ ] #task Move the site [created:: 2026-10-20] ^site",
  "  - [ ] Pick a host #agent",
  "    - TODO: compare prices",
  "  - [ ] Write the runbook",
  "  - [ ] #task Ask around #agent [created:: 2026-10-20] ^ask",
  "    - TODO: who?",
].join("\n");

test("promoting a task to a project asks about its tagged requirements", async () => {
  const notes = { "Work.md": PROJECT, "_templates/new_project.md": PROJECT_TEMPLATE };
  const kept = setup(notes, { line: 0 });
  assert.equal(await kept.plugin.createProjectNoteFromTask(kept.editor, kept.view), false);
  // The subtask that was armed already only moves, so it is not counted.
  assert.deepEqual(cards, ["Promote to an #agent task with 1 TODO?"]);
  assert.equal(kept.text(), PROJECT);
  assert.deepEqual([...kept.files.keys()], Object.keys(notes));
  assert.deepEqual(notices, []);

  const yes = setup(notes, { line: 0, reply: true });
  await yes.plugin.createProjectNoteFromTask(yes.editor, yes.view);
  assert.match(yes.text("Work_site.md") || "", /#task Pick a host #agent/, notices.join("\n"));

  const changed = setup(notes, { line: 0, reply: (_copy, { editor }) => {
    editor.replaceRange("!", { line: 3, ch: 27 }, { line: 3, ch: 27 });
    return true;
  } });
  assert.equal(await changed.plugin.createProjectNoteFromTask(changed.editor, changed.view), false);
  assert.deepEqual([...changed.files.keys()], Object.keys(notes));
  assert.deepEqual(notices, ["The note changed while the card was open; nothing was promoted"]);
});
