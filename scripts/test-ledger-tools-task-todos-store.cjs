// The cross-note TODO count store and `api.taskTodos.countFor` / `onChange`
// (bob-cli-13p.5, docs/task-todo-marks.md "On links and query rows"): what
// answers for a note, one read per version, and no answer rather than a stale
// one.
const assert = require("node:assert/strict");
const test = require("node:test");
const { helpers, info, makeVaultPlugin } = require("./task-todos-harness.cjs");

const TARGET = [
  "- [ ] #task Pick a host ^pick",
  "\t- TODO: name it",
  "\t- TODO: price it",
  "- [ ] #task Nothing open ^none",
  "- [x] #task Closed ^shut",
  "\t- TODO: late",
  "- [ ] #task No ID",
  "\t- TODO: here",
].join("\n");

const pick = { blockId: "pick" };

function listen(api) {
  const heard = [];
  const stop = api.onChange(({ paths }) => heard.push(paths));
  return { heard, stop };
}

test("a note is unknown until its one read is in, then every task answers", async () => {
  const { api, vault } = makeVaultPlugin({ "t.md": TARGET });
  const { heard } = listen(api);
  assert.equal(api.countFor("t.md", pick), null);
  assert.equal(api.countFor("t.md", { blockId: "none" }), null);
  assert.deepEqual(vault.reads, [], "nothing is read while something renders");
  await vault.settle();
  assert.deepEqual(vault.reads, ["t.md"], "one read for both questions");
  assert.deepEqual(heard, [["t.md"]]);
  const count = (target) => api.countFor("t.md", target);
  assert.equal(count(pick), 2);
  assert.equal(count({ blockId: "none" }), 0, "a verified zero is not unknown");
  assert.equal(count({ blockId: "shut" }), 0);
  assert.equal(count({ blockId: "gone" }), null);
  assert.equal(count({ line: 7 }), 1);
  assert.equal(count({ line: 2 }), null, "not a task line");
  assert.equal(count({ blockId: "gone", line: 1 }), null, "a missing ID never falls back to the line");
  await vault.settle();
  assert.equal(vault.reads.length, 1, "answers come from the cache");
});

test("what cannot be a task's note has no count and no read", async () => {
  const { api, vault } = makeVaultPlugin({ "t.md": TARGET });
  for (const args of [["missing.md", pick], ["t.canvas", pick], ["", pick], [null, pick], ["t.md"], ["t.md", null]]) {
    assert.equal(api.countFor(...args), null);
  }
  await vault.settle();
  assert.deepEqual(vault.reads, ["t.md"]);
});

test("a duplicate block ID is ambiguous, wherever the second one sits", async () => {
  for (const second of ["- [ ] #task Other ^pick", "- a bullet ^pick", "A paragraph ^pick"]) {
    const { api, vault } = makeVaultPlugin({ "t.md": `${TARGET}\n\n${second}` });
    api.countFor("t.md", pick);
    await vault.settle();
    assert.equal(api.countFor("t.md", pick), null, second);
  }
  const { api, vault } = makeVaultPlugin({ "t.md": `${TARGET}\n\n\`\`\`\n- [ ] #task Sample ^pick\n\`\`\`` });
  api.countFor("t.md", pick);
  await vault.settle();
  assert.equal(api.countFor("t.md", pick), 2, "a code sample is not a second one");
});

test("the source text finds a row without an ID, wherever it moved, unless two rows share it", async () => {
  const { api, vault, open } = makeVaultPlugin({ "t.md": TARGET });
  const row = { line: 7, text: "- [ ] #task No ID" };
  const editor = open("t.md");
  assert.equal(api.countFor("t.md", row), 1);
  editor.edit("- [ ] #task Pick", "# Heading\n\n");
  assert.equal(api.countFor("t.md", row), 1, "the line number is old, the text is not");
  editor.edit("No ID", "Renamed, no ID", 5);
  assert.equal(api.countFor("t.md", row), null);
  editor.edit("- [ ] #task Pick", "- [ ] #task Twin\n- [ ] #task Twin\n\t- TODO: x\n");
  assert.equal(api.countFor("t.md", { line: 4, text: "- [ ] #task Twin" }), null);
  await vault.settle();
  assert.deepEqual(vault.reads, [], "an open note is never read");
});

test("CRLF notes count like LF notes", async () => {
  const { api, vault } = makeVaultPlugin({ "t.md": TARGET.replace(/\n/g, "\r\n") });
  api.countFor("t.md", pick);
  await vault.settle();
  assert.equal(api.countFor("t.md", pick), 2);
  assert.equal(api.countFor("t.md", { text: "- [ ] #task No ID" }), 1);
});

test("an unsaved edit to a child answers at once, and listeners hear one change", async () => {
  const { api, vault, open } = makeVaultPlugin({ "t.md": TARGET });
  api.countFor("t.md", pick);
  await vault.settle();
  const editor = open("t.md");
  const { heard, stop } = listen(api);
  editor.edit("\t- TODO: price", "\t- TODO: more\n");
  assert.equal(api.countFor("t.md", pick), 3, "before any save");
  editor.edit("\t- TODO: price", "\t- TODO: again\n");
  await vault.settle();
  assert.deepEqual(heard, [["t.md"]]);
  editor.edit("Pick a host", "Pick the host", 11);
  await vault.settle();
  assert.equal(heard.length, 1, "an edit that changes no count is quiet");
  // Obsidian's index is behind the editor: its text must not win.
  vault.fire("cache:changed", vault.files.get("t.md"), TARGET);
  await vault.settle();
  assert.equal(api.countFor("t.md", pick), 4);
  // The last TODO going away is a change too.
  for (const word of ["name", "more", "again", "price"]) editor.edit(`TODO: ${word}`, "done", 5);
  assert.equal(api.countFor("t.md", pick), 0);
  await vault.settle();
  assert.equal(heard.length, 2);
  stop();
  editor.edit("done name", "TODO: ");
  await vault.settle();
  assert.equal(heard.length, 2, "an unsubscribed listener is not called");
  assert.deepEqual(vault.reads, ["t.md"]);
});

test("closing the editor asks the file again", async () => {
  const { api, vault, open } = makeVaultPlugin({ "t.md": TARGET });
  const editor = open("t.md");
  editor.edit("\t- TODO: price", "\t- TODO: more\n");
  assert.equal(api.countFor("t.md", pick), 3);
  vault.write("t.md", TARGET.replace("TODO: name it", "named"));
  editor.close();
  assert.equal(api.countFor("t.md", pick), null, "the editor's text is gone with it");
  await vault.settle();
  assert.equal(api.countFor("t.md", pick), 1);
  assert.deepEqual(vault.reads, ["t.md"]);
});

test("the last edited of two editors answers, and the other when it closes", async () => {
  const { api, vault, open } = makeVaultPlugin({ "t.md": TARGET });
  const left = open("t.md");
  const right = open("t.md");
  left.edit("\t- TODO: price", "\t- TODO: more\n");
  assert.equal(api.countFor("t.md", pick), 3);
  left.close();
  assert.equal(api.countFor("t.md", pick), 2);
  right.close();
  await vault.settle();
  assert.equal(api.countFor("t.md", pick), 2);
});

test("an editor only answers for the note its text belongs to", async () => {
  const { api, vault, plugin, open } = makeVaultPlugin({ "t.md": TARGET, "u.md": "- [ ] #task U ^pick" });
  // A pane that opens another file names it before its text arrives.
  const editor = open("t.md");
  editor.view.state.field(info).file = vault.files.get("u.md");
  assert.equal(api.countFor("u.md", pick), null);
  assert.equal(api.countFor("t.md", pick), null);
  await vault.settle();
  assert.equal(api.countFor("u.md", pick), 0);
  assert.equal(api.countFor("t.md", pick), 2);
  editor.close();
  await vault.settle();

  // A table cell's editor names the note and holds one cell.
  const cell = open("t.md", "a cell");
  cell.view.dom = { parentElement: { closest: (selector) => selector === ".cm-editor" } };
  assert.equal(plugin.taskTodoLiveDoc("t.md"), null);
  api.countFor("t.md", pick);
  await vault.settle();
  assert.equal(api.countFor("t.md", pick), 2);
});

test("a pane in Reading view answers only while its editor holds the shown text", async () => {
  const { plugin, open } = makeVaultPlugin({ "t.md": TARGET });
  let shown = TARGET;
  let mode = "source";
  open("t.md", TARGET, { getMode: () => mode, getViewData: () => shown });
  assert.ok(plugin.taskTodoLiveDoc("t.md"));
  mode = "preview";
  assert.ok(plugin.taskTodoLiveDoc("t.md"), "switched over, not yet saved");
  shown = `${TARGET}\nchanged on disk`;
  assert.equal(plugin.taskTodoLiveDoc("t.md"), null);
});

test("a read that ends after a newer edit, save or move is dropped", async () => {
  const { api, vault } = makeVaultPlugin({ "t.md": TARGET });
  api.countFor("t.md", pick);
  vault.tick();
  assert.equal(vault.pending.length, 1);
  // The save reaches the index first; the old read comes home later.
  const newer = TARGET.replace("TODO: name it", "named");
  vault.save("t.md", newer);
  assert.equal(api.countFor("t.md", pick), 1, "the index's text answers");
  await vault.settle();
  assert.equal(api.countFor("t.md", pick), 1);
  assert.deepEqual(vault.reads, ["t.md"]);

  // A save the index has not reported yet: the read is late, so read again.
  vault.write("t.md", TARGET);
  assert.equal(api.countFor("t.md", pick), null, "the cached count is for an older version");
  vault.tick();
  vault.write("t.md", newer);
  await vault.settle();
  assert.equal(api.countFor("t.md", pick), 1);
  assert.equal(vault.reads.length, 3);
});

test("a rename follows the file, and a delete forgets it", async () => {
  const { api, vault, open } = makeVaultPlugin({ "t.md": TARGET });
  const { heard } = listen(api);
  api.countFor("t.md", pick);
  await vault.settle();
  vault.rename("t.md", "new.md");
  assert.equal(api.countFor("t.md", pick), null);
  assert.equal(api.countFor("new.md", pick), null);
  await vault.settle();
  assert.equal(api.countFor("new.md", pick), 2);

  // An open, unsaved note keeps answering under its new name.
  const editor = open("new.md");
  editor.edit("\t- TODO: price", "\t- TODO: more\n");
  vault.rename("new.md", "dir/newer.md");
  assert.equal(api.countFor("dir/newer.md", pick), 3);
  editor.close();
  await vault.settle();

  heard.length = 0;
  vault.delete("dir/newer.md");
  await vault.settle();
  assert.equal(api.countFor("dir/newer.md", pick), null);
  assert.deepEqual(heard, [["dir/newer.md"]]);
});

test("a failed read or scan is unknown and is not tried again for that version", async () => {
  const { api, vault } = makeVaultPlugin({ "t.md": TARGET });
  api.countFor("t.md", pick);
  vault.tick();
  vault.pending.pop().reject(new Error("gone"));
  await vault.settle();
  assert.equal(api.countFor("t.md", pick), null);
  await vault.settle();
  assert.equal(vault.reads.length, 1);
  vault.write("t.md", TARGET);
  api.countFor("t.md", pick);
  await vault.settle();
  assert.equal(api.countFor("t.md", pick), 2);
});

test("views repaint only when something they draw changed", async () => {
  const { api, plugin, vault } = makeVaultPlugin({ "quiet.md": "- [ ] #task Q ^q", "t.md": TARGET });
  api.countFor("quiet.md", { blockId: "q" });
  await vault.settle();
  assert.equal(plugin.linkRefreshes, 0, "unknown and none look the same");
  api.countFor("t.md", pick);
  await vault.settle();
  assert.equal(plugin.linkRefreshes, 1);
  assert.equal(plugin.chipRefreshes, 1);
  vault.save("t.md", `${TARGET}\n- [ ] #task New ^new`);
  await vault.settle();
  assert.equal(plugin.linkRefreshes, 1);
  vault.save("t.md", TARGET.replace("name it", "name them"));
  await vault.settle();
  assert.equal(plugin.linkRefreshes, 2, "the tooltip quotes the TODO");
});

test("reads are shared out, and the cache forgets only notes nobody asks for", async () => {
  const total = helpers.TASK_TODO_STORE_NOTES + 5;
  const notes = {};
  for (let at = 0; at < total; at += 1) notes[`n${at}.md`] = `- [ ] #task N ^n\n\t- TODO: ${at}`;
  const { api, plugin, vault } = makeVaultPlugin(notes);
  const askAll = () => Object.keys(notes).map((path) => api.countFor(path, { blockId: "n" }));
  askAll();
  vault.tick();
  assert.equal(vault.pending.length, 8, "a few reads at a time");
  await vault.settle();
  assert.equal(vault.reads.length, total);
  assert.ok(askAll().every((count) => count === 1), "a page larger than the cache still settles");
  assert.equal(plugin.taskTodoEntries.size, total);
  await vault.settle(120_000);
  api.countFor("n0.md", { blockId: "n" });
  assert.equal(plugin.taskTodoEntries.size, helpers.TASK_TODO_STORE_NOTES);
  assert.equal(vault.reads.length, total);
});

test("one listener's failure does not silence the next, and unloading ends it all", async () => {
  const { api, plugin, vault } = makeVaultPlugin({ "t.md": TARGET });
  api.onChange(() => { throw new Error("theirs"); });
  const { heard } = listen(api);
  assert.equal(typeof api.onChange(null), "function");
  api.countFor("t.md", pick);
  vault.tick();
  for (const cleanup of plugin.cleanups) cleanup();
  await vault.settle();
  assert.deepEqual(heard, [], "a read that ends after the plugin changes nothing");
  assert.equal(api.countFor("t.md", pick), null);
  assert.equal(typeof api.onChange(() => {}), "function");

  const next = makeVaultPlugin({ "t.md": TARGET });
  next.api.onChange(() => { throw new Error("theirs"); });
  const after = listen(next.api);
  next.api.countFor("t.md", pick);
  await next.vault.settle();
  assert.deepEqual(after.heard, [["t.md"]]);
});
