// Ctrl+] note/req toggle (bob-cli-on.10.1.4): the cycler's Ctrl+] routes req
// lines and plain list items inside a #task block through the RW twin's
// taskReqToggle; everything else keeps today's checkbox-marker toggle.
const assert = require("node:assert/strict");
const test = require("node:test");
const {
  TaskStatusCyclerPlugin,
  createInMemoryObsidianApp,
  createTextEditor,
  attachActiveMarkdownView,
  MarkdownView,
  notices,
  helpers,
} = require("./task-status-cycler-harness.cjs");

const { helpers: ledger } = require("./ledger-tools-harness.cjs");

const { cyclerReqToggleFirstReqNotice, cyclerReqToggleKind, taskReqToggle } = helpers;
const reqInstants = ledger.createReqInstantsApi();

function makePlugin(path = "Daily.md", { withLedger = false } = {}) {
  notices.length = 0;
  const { app } = createInMemoryObsidianApp({ [path]: "" });
  const plugin = new TaskStatusCyclerPlugin();
  plugin.app = {
    ...app,
    ...(withLedger
      ? { plugins: { plugins: { "bob-ledger-tools": { api: { version: 3, reqInstants } } } } }
      : {}),
    workspace: {
      getActiveFile: () => ({ path }),
      getActiveViewOfType: () => null,
    },
    commands: { commands: {}, executeCommandById: () => false },
  };
  return plugin;
}

function viewFor(plugin, editor, path = "Daily.md") {
  const harness = { app: plugin.app };
  const attached = attachActiveMarkdownView(plugin, harness, editor, path);
  const view = Object.assign(new MarkdownView(), { editor, file: attached.file });
  plugin.app.workspace.getActiveViewOfType = () => view;
  return view;
}

function countingEditor(text, cursor) {
  const editor = createTextEditor(text, cursor);
  let calls = 0;
  const original = editor.replaceRange;
  editor.replaceRange = (...args) => {
    calls += 1;
    return original(...args);
  };
  editor.replaceRangeCalls = () => calls;
  return editor;
}

function press(text, cursor, options) {
  const plugin = makePlugin("Daily.md", options);
  const editor = countingEditor(text, cursor);
  const view = viewFor(plugin, editor);
  notices.length = 0;
  const handled = plugin.handleToggleCheckboxMarkerCommand(false, editor, view);
  return { plugin, editor, view, handled };
}

test("first note becoming a req scoops loose notes into NOTES with the notice", () => {
  const text = ["- [ ] #task Ship", "\t- loose a", "\t- loose b", "\t- note to req"].join("\n");
  const { editor, handled } = press(text, { line: 3, ch: 8 });
  assert.equal(handled, true);
  assert.equal(
    editor.getValue(),
    "- [ ] #task Ship\n\t- [ ] note to req\n\t- **Notes**\n\t\t- loose a\n\t\t- loose b",
  );
  assert.equal(editor.replaceRangeCalls(), 1);
  // Same offset into the item body: the caret sat 5 into "note to req", so
  // it lands 5 into the req text, after "\t- [ ] ".
  assert.deepEqual(editor.getCursor(), { line: 1, ch: 7 + 5 });
  assert.deepEqual(notices, ["◇ First requirement · filed 2 notes under NOTES"]);
});

test("a drawer note lifts into the reqs zone and its emptied header goes", () => {
  const text = ["- [ ] #task Ship", "\t- **Notes**", "\t\t- in drawer"].join("\n");
  const { editor, handled } = press(text, { line: 2, ch: 4 });
  assert.equal(handled, true);
  assert.equal(editor.getValue(), "- [ ] #task Ship\n\t- [ ] in drawer");
  assert.equal(editor.replaceRangeCalls(), 1);
  // Same offset into the item body: the caret sat 0 into "in drawer", so it
  // lands 0 into the req text, after "\t- [ ] ".
  assert.deepEqual(editor.getCursor(), { line: 1, ch: 7 });
  assert.deepEqual(notices, ["◇ First requirement"]);
});

test("first-req notice counts one note and none", () => {
  assert.equal(cyclerReqToggleFirstReqNotice(1), "◇ First requirement · filed 1 note under NOTES");
  assert.equal(cyclerReqToggleFirstReqNotice(2), "◇ First requirement · filed 2 notes under NOTES");
  assert.equal(cyclerReqToggleFirstReqNotice(0), "◇ First requirement");
  const text = ["- [ ] #task Ship", "\t- only note"].join("\n");
  const { editor } = press(text, { line: 1, ch: 4 });
  assert.equal(editor.getValue(), "- [ ] #task Ship\n\t- [ ] only note");
  // NOTES is born only when a note lands in it.
  assert.ok(!editor.getValue().includes("**Notes**"));
  assert.deepEqual(notices, ["◇ First requirement"]);
});

test("a later note becoming a req moves to the end of the reqs zone silently", () => {
  const text = ["- [ ] #task Ship", "\t- [ ] existing req", "\t- note to req", "\t- other note"].join("\n");
  const { editor } = press(text, { line: 2, ch: 5 });
  assert.equal(
    editor.getValue(),
    "- [ ] #task Ship\n\t- [ ] existing req\n\t- [ ] note to req\n\t- other note",
  );
  assert.equal(editor.getCursor().line, 2);
  assert.deepEqual(notices, []);
});

test("a nested note becomes a req in place", () => {
  const text = ["- [ ] #task Ship", "\t- [ ] req one", "\t\t- nested note"].join("\n");
  const { editor } = press(text, { line: 2, ch: 6 });
  assert.equal(editor.getValue(), "- [ ] #task Ship\n\t- [ ] req one\n\t\t- [ ] nested note");
  assert.equal(editor.replaceRangeCalls(), 1);
  assert.deepEqual(editor.getCursor(), { line: 2, ch: 6 + 4 });
  assert.deepEqual(notices, []);
});

test("a depth-1 req becomes a note filed into NOTES; a nested req in place", () => {
  const text = ["- [ ] #task Ship", "\t- [ ] req one", "\t- [ ] req two"].join("\n");
  const { editor } = press(text, { line: 1, ch: 8 });
  assert.equal(editor.getValue(), "- [ ] #task Ship\n\t- [ ] req two\n\t- **Notes**\n\t\t- req one");
  assert.equal(editor.replaceRangeCalls(), 1);
  assert.equal(editor.getCursor().line, 3);
  assert.deepEqual(notices, []);

  const nested = ["- [ ] #task Ship", "\t- [ ] req one", "\t\t- [ ] nested"].join("\n");
  const second = press(nested, { line: 2, ch: 10 });
  assert.equal(second.editor.getValue(), "- [ ] #task Ship\n\t- [ ] req one\n\t\t- nested");
  assert.deepEqual(second.editor.getCursor(), { line: 2, ch: 10 - 4 });
});

test("every writer refusal shows its message and writes nothing", () => {
  const cases = [
    {
      name: "note under another note",
      text: ["- [ ] #task Ship", "\t- note", "\t\t- deeper"].join("\n"),
      cursor: { line: 2, ch: 4 },
      message: "A requirement needs a task or requirement directly above it",
    },
    {
      name: "the drawer title itself",
      text: ["- [ ] #task Ship", "\t- **Notes**", "\t\t- in drawer"].join("\n"),
      cursor: { line: 1, ch: 4 },
      message: "Only a note can become a requirement",
    },
    {
      name: "dropped req",
      text: ["- [ ] #task Ship", "\t- [-] old req"].join("\n"),
      cursor: { line: 1, ch: 6 },
      message: "Dropped — restore it first",
    },
    {
      name: "carried stub",
      text: ["- [ ] #task Ship", "\t- [>] Carried [[#^abc|Alias]]"].join("\n"),
      cursor: { line: 1, ch: 6 },
      message: "Carried — open the linked task",
    },
    {
      name: "req with nested reqs",
      text: ["- [ ] #task Ship", "\t- [ ] req one", "\t\t- [ ] nested"].join("\n"),
      cursor: { line: 1, ch: 6 },
      message: "“req one” has 1 nested requirement — carry it or toggle them first",
    },
  ];
  for (const entry of cases) {
    const { editor, handled } = press(entry.text, entry.cursor);
    assert.equal(handled, true, entry.name);
    assert.equal(editor.getValue(), entry.text, entry.name);
    assert.equal(editor.replaceRangeCalls(), 0, entry.name);
    assert.deepEqual(notices, [entry.message], entry.name);
  }
});

test("a note past the depth bound refuses", () => {
  const lines = ["- [ ] #task Ship"];
  for (let depth = 1; depth <= 16; depth += 1) {
    lines.push(`${"\t".repeat(depth)}- [ ] level ${depth}`);
  }
  lines.push(`${"\t".repeat(17)}- too deep note`);
  const text = lines.join("\n");
  const { editor } = press(text, { line: 17, ch: 20 });
  assert.equal(editor.getValue(), text);
  assert.equal(notices.length, 1);
  assert.match(notices[0], /Requirements nest at most 16 deep/);
});

test("the toggle refuses a stale preimage through the writer", () => {
  const text = ["- [ ] #task Ship", "\t- note"].join("\n");
  const result = taskReqToggle(text, { lineIndex: 1, preimage: "\t- other" });
  assert.equal(result.ok, false);
  assert.equal(result.code, "req_stale");
  assert.equal(result.message, "The line changed — try again");
});

test("legacy Ctrl+] behavior is unchanged outside task blocks", () => {
  const plainItem = press(["- plain", "- other"].join("\n"), { line: 0, ch: 4 });
  assert.equal(plainItem.handled, true);
  assert.equal(plainItem.editor.getValue(), "- [ ] plain\n- other");
  assert.deepEqual(notices, []);

  const taskLine = press(["- [ ] #task Ship", "\t- [ ] #task Sub"].join("\n"), { line: 1, ch: 10 });
  assert.equal(taskLine.handled, true);
  assert.equal(taskLine.editor.getValue(), "- [ ] #task Ship\n\t- #task Sub");

  // A pasted checklist under a note is no req: the legacy toggle owns it.
  const pasted = press(["- [ ] #task Ship", "\t- note", "\t\t- [ ] pasted"].join("\n"), { line: 2, ch: 8 });
  assert.equal(pasted.handled, true);
  assert.equal(pasted.editor.getValue(), "- [ ] #task Ship\n\t- note\n\t\t- pasted");

  // A plain line with no list marker is not handled at all.
  const prose = press("just prose\n- [ ] #task Ship", { line: 0, ch: 2 });
  assert.equal(prose.handled, false);
  assert.equal(prose.editor.getValue(), "just prose\n- [ ] #task Ship");
});

test("fenced, frontmatter, and quoted lookalikes keep the legacy toggle", () => {
  const fenced = ["- [ ] #task Ship", "  - ```", "    - in fence", "    ```"].join("\n");
  assert.equal(cyclerReqToggleKind(fenced, 2), null);
  const frontmatter = ["---", "- note", "---", "- [ ] #task Ship", "\t- x"].join("\n");
  assert.equal(cyclerReqToggleKind(frontmatter, 1), null);
  const quoted = ["- [ ] #task Ship", "\t> - quoted"].join("\n");
  assert.equal(cyclerReqToggleKind(quoted, 1), null);
  assert.equal(cyclerReqToggleKind(["- [ ] #task Ship", "\t- note"].join("\n"), 1), "note");
  assert.equal(cyclerReqToggleKind(["- [ ] #task Ship", "\t- [ ] req"].join("\n"), 1), "req");
});

test("checking mode reports the route without writing", () => {
  const text = ["- [ ] #task Ship", "\t- note"].join("\n");
  const plugin = makePlugin();
  const editor = countingEditor(text, { line: 1, ch: 4 });
  const view = viewFor(plugin, editor);
  notices.length = 0;
  assert.equal(plugin.handleToggleCheckboxMarkerCommand(true, editor, view), true);
  assert.equal(editor.getValue(), text);
  assert.equal(editor.replaceRangeCalls(), 0);
  assert.deepEqual(notices, []);
});

test("Vim Ctrl+] routes through the same toggle", () => {
  const text = ["- [ ] #task Ship", "\t- loose", "\t- note to req"].join("\n");
  const plugin = makePlugin();
  const editor = countingEditor(text, { line: 2, ch: 4 });
  viewFor(plugin, editor);
  notices.length = 0;
  plugin.handleVimToggleCheckboxMarker();
  assert.equal(editor.getValue(), "- [ ] #task Ship\n\t- [ ] note to req\n\t- **Notes**\n\t\t- loose");
  assert.equal(editor.replaceRangeCalls(), 1);
  assert.deepEqual(notices, ["◇ First requirement · filed 1 note under NOTES"]);

  // A req toggles back through the Vim path too (depth 1 files into NOTES).
  const second = countingEditor(editor.getValue(), { line: 1, ch: 6 });
  viewFor(plugin, second);
  notices.length = 0;
  plugin.handleVimToggleCheckboxMarker();
  assert.match(second.getValue(), /\*\*Notes\*\*\n\t\t- loose\n\t\t- note to req/);
  assert.deepEqual(notices, []);
});

test("CRLF notes keep the toggle byte-safe through the writer", () => {
  const text = "- [ ] #task Ship\r\n\t- note\r\n";
  const result = taskReqToggle(text, { lineIndex: 1, preimage: "\t- note\r" });
  // The editor hands lines without endings; the writer refuses a stale CRLF
  // preimage instead of writing elsewhere.
  assert.equal(result.ok, false);
  const exact = taskReqToggle(text, { lineIndex: 1, preimage: "\t- note" });
  assert.equal(exact.ok, true);
  assert.equal(exact.updated, "- [ ] #task Ship\r\n\t- [ ] note\r\n");
});

// --- Birth-minute translation (bob-cli-z1.7) ------------------------------

const OWNER = "- [ ] #task Owner [created_at:: 2026-12-15T12:12] [created::2026-12-15] ^owner";

test("with bob-ledger-tools, a timed note lead becomes the req's birth minute, or goes in the birth minute", () => {
  const stamped = press([OWNER, "\t- [ ] Born", "\t- *2026-12-15 12:24* — foobar"].join("\n"), { line: 2, ch: 30 }, {
    withLedger: true,
  });
  assert.equal(stamped.handled, true);
  assert.equal(stamped.editor.getValue(), [OWNER, "\t- [ ] Born", "\t- [ ] foobar [created_at:: 2026-12-15T12:24]"].join("\n"));
  const plain = press([OWNER, "\t- [ ] Born", "\t- *2026-12-15 12:12* — at birth"].join("\n"), { line: 2, ch: 30 }, {
    withLedger: true,
  });
  assert.equal(plain.editor.getValue(), [OWNER, "\t- [ ] Born", "\t- [ ] at birth"].join("\n"));
  assert.equal(plain.editor.replaceRangeCalls(), 1);
});

test("without bob-ledger-tools a note lead stays on the new req; req to note still translates", () => {
  const kept = press([OWNER, "\t- [ ] Born", "\t- *2026-12-15 12:24* — foobar"].join("\n"), { line: 2, ch: 30 });
  assert.equal(kept.editor.getValue(), [OWNER, "\t- [ ] Born", "\t- [ ] *2026-12-15 12:24* — foobar"].join("\n"));
  const text = [OWNER, "\t- [ ] Born", "\t\t- [ ] nested [created_at:: 2026-12-15T12:30] ^n"].join("\n");
  const back = press(text, { line: 2, ch: 10 });
  assert.equal(back.editor.getValue(), [OWNER, "\t- [ ] Born", "\t\t- *2026-12-15 12:30* — nested ^n"].join("\n"));
});

test("the twin translates both ways and round-trips byte for byte", () => {
  const options = { reqContext: reqInstants.context };
  const note = [OWNER, "\t- [ ] Born", "\t\t- *2026-12-15 12:30* — nested ^n"].join("\n");
  const toReq = taskReqToggle(note, { lineIndex: 2, preimage: "\t\t- *2026-12-15 12:30* — nested ^n" }, options);
  assert.equal(toReq.ok, true);
  assert.equal(toReq.updated, [OWNER, "\t- [ ] Born", "\t\t- [ ] nested [created_at:: 2026-12-15T12:30] ^n"].join("\n"));
  const preimage = toReq.updated.split("\n")[2];
  const toNote = taskReqToggle(toReq.updated, { lineIndex: 2, preimage }, options);
  assert.equal(toNote.ok, true);
  assert.equal(toNote.updated, note);
  // A reqContext that throws or answers null keeps the lead, never a field.
  for (const reqContext of [() => null, () => { throw new Error("boom"); }]) {
    const result = taskReqToggle(note, { lineIndex: 2, preimage: "\t\t- *2026-12-15 12:30* — nested ^n" }, { reqContext });
    assert.equal(result.updated, [OWNER, "\t- [ ] Born", "\t\t- [ ] *2026-12-15 12:30* — nested ^n"].join("\n"));
  }
});

test("a nested-req refusal names the req by its semantic text", () => {
  const text = [OWNER, "\t- [ ] Parent later [created_at:: 2026-12-15T12:24]", "\t\t- [ ] child"].join("\n");
  const result = taskReqToggle(text, { lineIndex: 1, preimage: text.split("\n")[1] });
  assert.equal(result.ok, false);
  assert.equal(result.code, "req_has_nested");
  assert.equal(result.message, "“Parent later” has 1 nested requirement — carry it or toggle them first");
});

test("the recording shape converts the last req in place, and a second press restores it", () => {
  const before = [
    "- [ ] #task Add a record ^add",
    "\t- 🪢 **LINKED FROM:** [[#^src|Source]]",
    "\t- [ ] Explain the difference",
    "\t\t- A supporting detail",
  ].join("\n");
  const after = [
    "- [ ] #task Add a record ^add",
    "\t- 🪢 **LINKED FROM:** [[#^src|Source]]",
    "\t- Explain the difference",
    "\t\t- A supporting detail",
  ].join("\n");
  const first = press(before, { line: 2, ch: 10 });
  assert.equal(first.handled, true);
  assert.equal(first.editor.getValue(), after);
  assert.equal(first.editor.replaceRangeCalls(), 1);
  assert.deepEqual(first.editor.getCursor(), { line: 2, ch: 6 });
  assert.deepEqual(notices, []);

  const second = press(after, { line: 2, ch: 6 });
  assert.equal(second.handled, true);
  assert.equal(second.editor.getValue(), before);
  assert.equal(second.editor.replaceRangeCalls(), 1);
  assert.deepEqual(notices, ["◇ First requirement"]);

  const vimPlugin = makePlugin();
  const vimEditor = countingEditor(before, { line: 2, ch: 10 });
  viewFor(vimPlugin, vimEditor);
  notices.length = 0;
  vimPlugin.handleVimToggleCheckboxMarker();
  assert.equal(vimEditor.getValue(), after);
  assert.equal(vimEditor.replaceRangeCalls(), 1);
  assert.deepEqual(notices, []);
});

test("a last req that would become a drawer refuses with a notice and no replacements", () => {
  const text = ["- [ ] #task Ship", "\t- [ ] **Important**"].join("\n");
  const { editor, handled } = press(text, { line: 1, ch: 8 });
  assert.equal(handled, true);
  assert.equal(editor.getValue(), text);
  assert.equal(editor.replaceRangeCalls(), 0);
  assert.equal(notices.length, 1);
  assert.match(notices[0], /would be a drawer as a note/);
});

test("lifting the last Notes bullet before a heading keeps Notes intact under the task", () => {
  const before = [
    "- [ ] #task Choice-Field Rules ^choice-field-rules",
    "\t- [ ] first req",
    "\t- **Notes**",
    "\t\t- keep me",
    "\t\t- lift me",
    "",
    "### Next & In Progress",
    "- [ ] #task Next task ^next",
  ].join("\n");
  const after = [
    "- [ ] #task Choice-Field Rules ^choice-field-rules",
    "\t- [ ] first req",
    "\t- [ ] lift me",
    "\t- **Notes**",
    "\t\t- keep me",
    "",
    "### Next & In Progress",
    "- [ ] #task Next task ^next",
  ].join("\n");

  const first = press(before, { line: 4, ch: 4 });
  assert.equal(first.handled, true);
  assert.equal(first.editor.getValue(), after);
  assert.equal(first.editor.replaceRangeCalls(), 1);
  assert.deepEqual(first.editor.getCursor(), { line: 2, ch: 7 });
  assert.deepEqual(notices, []);

  const vimPlugin = makePlugin();
  const vimEditor = countingEditor(before, { line: 4, ch: 4 });
  viewFor(vimPlugin, vimEditor);
  notices.length = 0;
  vimPlugin.handleVimToggleCheckboxMarker();
  assert.equal(vimEditor.getValue(), after);
  assert.equal(vimEditor.replaceRangeCalls(), 1);
  assert.deepEqual(vimEditor.getCursor(), { line: 2, ch: 7 });
  assert.deepEqual(notices, []);

  const soleBefore = [
    "- [ ] #task Choice-Field Rules ^choice-field-rules",
    "\t- **Notes**",
    "\t\t- only entry",
    "",
    "### Next & In Progress",
    "- [ ] #task Next task ^next",
  ].join("\n");
  const soleAfter = [
    "- [ ] #task Choice-Field Rules ^choice-field-rules",
    "\t- [ ] only entry",
    "",
    "### Next & In Progress",
    "- [ ] #task Next task ^next",
  ].join("\n");
  const sole = press(soleBefore, { line: 2, ch: 4 });
  assert.equal(sole.handled, true);
  assert.equal(sole.editor.getValue(), soleAfter);
  assert.equal(sole.editor.replaceRangeCalls(), 1);
  assert.deepEqual(sole.editor.getCursor(), { line: 1, ch: 7 });
  assert.deepEqual(notices, ["◇ First requirement"]);
});
