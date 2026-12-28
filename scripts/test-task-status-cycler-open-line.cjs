// o / O open-line planner (bob-cli-q4.2): siblings after the whole subtree,
// intake-end inside status groups, ^prj intake, managed-line note redirect,
// empty-scaffold prune, and Ctrl+Shift+] managed refusal.
const assert = require("node:assert/strict");
const Module = require("node:module");
const test = require("node:test");
const { Annotation, EditorState, Transaction } = require("@codemirror/state");
const {
  TaskStatusCyclerPlugin,
  createInMemoryObsidianApp,
  createTextEditor,
  attachActiveMarkdownView,
  MarkdownView,
  notices,
  helpers,
} = require("./task-status-cycler-harness.cjs");

const {
  planOpenLine,
  planOpenNoteKey,
  planOpenTaskNote,
  planOpenLineNoteStamp,
  openLineCaptureNoteStampSurroundings,
  applyOpenLinePlanToLines,
  pruneOpenLineScaffold,
  openLineTextHunk,
  openLineHunkReplacement,
  openLinePrunedCursor,
  openLineClassify,
  openLineManagedRefuse,
  formatOpenLineTaskLine,
  stampNoteText,
  stripNoteStamp,
  rewriteTaskCheckboxMarker,
  getObsidianTaskToggleCursorCh,
  getPromoteLineToObsidianTaskRewrite,
  promoteLineToObsidianTask,
  drawerTypingEligible,
  drawerTypingExpansion,
  OPEN_LINE_MANAGED_NOTICE,
  OPEN_LINE_PRJ_NO_TASKS_NOTICE,
} = helpers;

const TODAY = "2026-11-25";
const NEW_TASK = formatOpenLineTaskLine("", TODAY);
const TASK_CARET = "- [ ] #task ".length;

function linesOf(text) {
  return String(text).split(/\r?\n/);
}

function lineIndex(text, needle) {
  const index = linesOf(text).findIndex((line) => line.includes(needle));
  assert.ok(index >= 0, `missing ${JSON.stringify(needle)}`);
  return index;
}

function apply(text, plan) {
  if (plan && plan.kind === "replace") return plan.updated;
  const ending = text.includes("\r\n") ? "\r\n" : "\n";
  return applyOpenLinePlanToLines(linesOf(text), plan).join(ending);
}

function screencastBlock(unit) {
  const t = unit;
  const t2 = unit + unit;
  const t3 = unit + unit + unit;
  return [
    "- [ ] #task Snoozed tasks ^snoozed-tasks",
    `${t}- 🧱 **BLOCKS:** [[#^blk|Blk]]`,
    `${t}- 🪢 **LINKED FROM:** [[#^src|Src]]`,
    `${t}- **Notes**`,
    `${t2}- first note`,
    `${t2}- second note`,
    `${t}- **The Goal**`,
    `${t2}- nested goal`,
    `${t3}- deeper goal`,
    `${t}- 🛠️ **WORK LOG**`,
    `${t2}- *2026-01-03 09:00* — 25m`,
    `${t}- 🥀 **ROTTEN LOG**`,
    `${t2}- *2026-01-04* — kept`,
  ].join("\n");
}

function fireOpenNoteKey(plugin, editor, view) {
  plugin.handledChildBulletEvents = new WeakSet();
  plugin.flushPendingTaskSettleBeforeCommand = () => {};
  plugin.getFocusedMarkdownEditorView = () => view;
  plugin.resolveNormalModeVimCm = () => editor;
  const event = {
    ctrlKey: true,
    shiftKey: true,
    altKey: false,
    metaKey: false,
    code: "KeyO",
    key: "O",
    preventDefault() {},
    stopPropagation() {},
    stopImmediatePropagation() {},
  };
  return plugin.handleChildBulletPhysicalKeydown(event);
}

function fullBlock(unit) {
  const t = unit;
  const t2 = unit + unit;
  const t3 = unit + unit + unit;
  return [
    "- [ ] #task Ship",
    `${t}- ❌ **CANCEL LOG**`,
    `${t2}- *2026-01-01* — first reason`,
    `${t}- ⛓️ **DEPENDS ON:** [[#^dep|Dep]]`,
    `${t}- 🧱 **BLOCKS:** [[#^blk|Blk]]`,
    `${t}- 🪢 **LINKS:** [[#^rel|Rel]]`,
    `${t}- [ ] top req`,
    `${t2}- [ ] nested req`,
    `${t}- [ ] #task Nested`,
    `${t2}- [ ] nested-req`,
    `${t}- a loose note`,
    `${t2}- deeper note`,
    `${t}- NOTES`,
    `${t2}- filed note`,
    `${t3}- deeper filed`,
    `${t}- 🗓️ **SCHEDULE LOG**`,
    `${t2}- *2026-01-02* — nudged`,
    `${t}- 🛠️ **WORK LOG**`,
    `${t2}- *2026-01-03 09:00* — 25m`,
  ].join("\n");
}

function groupedNote() {
  return [
    "## Tasks",
    "",
    "- [ ] #task Intake",
    "\t- [ ] intake req",
    "",
    "### Next & In Progress",
    "",
    "- [ ] #task Grouped",
    "\t- [ ] grouped req",
    "",
    "### Blocked",
    "",
    "- [ ] #task Blocked one",
    "",
    "### Done & Canceled",
    "",
    "- [x] #task Done one",
  ].join("\n");
}

function prjNote(withTasks) {
  const head = ["- [ ] #task Project ^prj", "", "# Project", ""];
  if (!withTasks) return head.concat(["Some prose."]).join("\n");
  return head.concat([
    "## Tasks",
    "",
    "- [ ] #task Resident",
    "\t- [ ] req",
    "",
    "### Next & In Progress",
    "",
    "- [ ] #task Next resident",
  ]).join("\n");
}

function assertInsert(plan, expected) {
  assert.equal(plan.kind, "insert", JSON.stringify(plan));
  if (expected.insertBeforeLine !== undefined) {
    assert.equal(plan.insertBeforeLine, expected.insertBeforeLine);
  }
  if (expected.lines) assert.deepEqual(plan.lines, expected.lines);
  if (expected.cursorCh !== undefined) assert.equal(plan.cursorCh, expected.cursorCh);
  if (expected.cursorLine !== undefined) assert.equal(plan.cursorLine, expected.cursorLine);
  if (expected.recordJump !== undefined) assert.equal(plan.recordJump, expected.recordJump);
  if (expected.originLine !== undefined) assert.equal(plan.originLine, expected.originLine);
  if (expected.scaffoldKind) assert.equal(plan.scaffold.kind, expected.scaffoldKind);
  if (expected.createdDrawer !== undefined) assert.equal(plan.createdDrawer, expected.createdDrawer);
}

function openLinePlugin(calls = []) {
  const plugin = new TaskStatusCyclerPlugin();
  plugin.scheduleCenterEditorLineInView = (...args) => calls.push(["center", ...args]);
  plugin.enterVimInsertMode = (cm) => calls.push(["insert", cm]);
  return plugin;
}

function makePlugin(path = "Daily.md", calls) {
  notices.length = 0;
  const { app } = createInMemoryObsidianApp({ [path]: "" });
  const plugin = openLinePlugin(calls);
  plugin.app = {
    ...app,
    workspace: {
      getActiveFile: () => ({ path }),
      getActiveViewOfType: () => ({ file: { path } }),
    },
    plugins: { plugins: {} },
    commands: { commands: {}, executeCommandById: () => false },
  };
  return plugin;
}

function wrapEditor(text, cursor) {
  const editor = createTextEditor(text, cursor);
  const listeners = {};
  const setCursor = editor.setCursor.bind(editor);
  editor.setCursor = (line, ch) => {
    setCursor(typeof line === "object" ? line : { line, ch });
  };
  editor.on = (name, fn) => {
    (listeners[name] || (listeners[name] = [])).push(fn);
  };
  editor.off = (name, fn) => {
    listeners[name] = (listeners[name] || []).filter((item) => item !== fn);
  };
  editor.emit = (name, args) => {
    for (const fn of listeners[name] || []) fn(args);
  };
  return editor;
}

function registeredOpenNoteCommands(calls) {
  const commands = new Map();
  const plugin = openLinePlugin(calls);
  plugin.addCommand = (spec) => commands.set(spec.id, spec);
  plugin.registerEvent = () => {};
  plugin.registerChildBulletInputListeners = () => {};
  plugin.registerCyclerReqTyping = () => {};
  plugin.registerCyclerDrawerTyping = () => {};
  plugin.registerOpenLineScaffoldPrune = () => {};
  plugin.registerPomodoroBulletToggleInputListeners = () => {};
  plugin.registerCountedTaskCycleInputListeners = () => {};
  plugin.registerCyclerMailCloseClickGuard = () => {};
  plugin.app = {
    workspace: {
      on: () => ({}),
      onLayoutReady: () => {},
      offref: () => {},
      getActiveViewOfType: () => null,
    },
    vault: { on: () => ({}) },
  };
  plugin.onload();
  return commands;
}

function runRegisteredNoteCommand(commandId, text, cursor = { line: 0, ch: 8 }) {
  const command = registeredOpenNoteCommands().get(commandId);
  assert.ok(command, `missing registered command ${commandId}`);
  const editor = wrapEditor(text, cursor);
  const view = Object.assign(new MarkdownView(), {
    editor,
    file: { path: "bob.md" },
  });
  assert.equal(command.editorCheckCallback(false, editor, view), true);
  return { text: editor.getValue(), cursor: editor.getCursor() };
}

function documentNewline(text) {
  return String(text).includes("\r\n") ? "\r\n" : "\n";
}

function positionOffset(text, position) {
  const newline = documentNewline(text);
  const lines = String(text).split(newline);
  return lines
    .slice(0, position.line)
    .reduce((sum, line) => sum + line.length + newline.length, 0) + position.ch;
}

function offsetToPosition(text, offset) {
  const newline = documentNewline(text);
  const lines = String(text).split(newline);
  let remain = Math.max(0, offset);
  for (let index = 0; index < lines.length; index += 1) {
    const lineLen = lines[index].length;
    const breakLen = index < lines.length - 1 ? newline.length : 0;
    if (remain <= lineLen) return { line: index, ch: remain };
    remain -= lineLen + breakLen;
  }
  const last = Math.max(lines.length - 1, 0);
  return { line: last, ch: (lines[last] || "").length };
}

function mapChangeDescPos(pos, from, to, insertLen) {
  if (pos < from) return pos;
  if (from === to) return pos === from ? from : pos + insertLen;
  if (pos < to) return from;
  return pos + insertLen - (to - from);
}

function applyReplacementToText(text, replacement) {
  if (!replacement) return text;
  const start = positionOffset(text, replacement.from);
  const end = positionOffset(text, replacement.to);
  return `${text.slice(0, start)}${replacement.text}${text.slice(end)}`;
}

function wrapMappingEditor(text, cursor) {
  const editor = wrapEditor(text, cursor);
  const originalReplace = editor.replaceRange.bind(editor);
  editor.replaceRange = (replacement, from, to = from) => {
    const insert = String(replacement == null ? "" : replacement);
    const current = editor.getValue();
    const fromOff = positionOffset(current, from);
    const toOff = positionOffset(current, to);
    const mapped = mapChangeDescPos(
      positionOffset(current, editor.getCursor()),
      fromOff,
      toOff,
      insert.length,
    );
    originalReplace(insert, from, to);
    const next = offsetToPosition(editor.getValue(), mapped);
    editor.setCursor(next.line, next.ch);
  };
  return editor;
}

function spyReplaceRange(editor) {
  const calls = [];
  const original = editor.replaceRange.bind(editor);
  editor.replaceRange = (...args) => {
    calls.push({
      text: args[0],
      from: args[1],
      to: args[2] === undefined ? args[1] : args[2],
    });
    return original(...args);
  };
  return calls;
}

function padBelowFrontmatter(body) {
  return [
    "---",
    "type: map",
    "id: bob",
    "cssclasses:",
    "  - bob-home",
    "aliases: []",
    "tags: []",
    "created: 2026-01-01",
    "updated: 2026-11-29",
    "---",
    "",
    "## Tasks",
    "",
    "- [ ] #task Earlier task ^earlier",
    "",
    body,
  ].join("\n");
}

for (const unit of ["\t", "  "]) {
  const label = unit === "\t" ? "tab" : "two-space";
  test(`headline o/O with every child zone (${label} indent)`, () => {
    const text = fullBlock(unit);
    const origin = 0;
    const reqLine = `${unit}- [ ] `;
    const below = planOpenLine(text, origin, "below", TODAY);
    assertInsert(below, {
      insertBeforeLine: lineIndex(text, "#task Nested"),
      lines: [reqLine],
      cursorCh: reqLine.length,
      recordJump: false,
      scaffoldKind: "req",
    });
    const applied = apply(text, below);
    assert.equal(linesOf(applied)[below.insertBeforeLine], reqLine);
    assert.ok(applied.includes(`${unit}- 🪢 **LINKS:**`));
    assert.ok(applied.indexOf(reqLine) > applied.indexOf("**LINKS:**"));

    const above = planOpenLine(text, origin, "above", TODAY);
    assertInsert(above, {
      insertBeforeLine: 0,
      lines: [NEW_TASK],
      cursorCh: TASK_CARET,
      recordJump: false,
    });
    assert.equal(linesOf(apply(text, above))[1], "- [ ] #task Ship");
  });
}

test("req leaf and req with a subtree open siblings, never copying marks", () => {
  const text = [
    "- [ ] #task Ship",
    "\t- [-] dropped",
    "\t- [>] carried [[#^abc|A]]",
    "\t\t- child of carried",
    "\t- [x] met",
  ].join("\n");
  const leaf = planOpenLine(text, lineIndex(text, "dropped"), "below", TODAY);
  assertInsert(leaf, {
    insertBeforeLine: lineIndex(text, "dropped") + 1,
    lines: ["\t- [ ] "],
    cursorCh: "\t- [ ] ".length,
    scaffoldKind: "req",
  });
  const subtree = planOpenLine(text, lineIndex(text, "carried"), "below", TODAY);
  assertInsert(subtree, {
    insertBeforeLine: lineIndex(text, "child of carried") + 1,
    lines: ["\t- [ ] "],
  });
  const above = planOpenLine(text, lineIndex(text, "met"), "above", TODAY);
  assertInsert(above, {
    insertBeforeLine: lineIndex(text, "met"),
    lines: ["\t- [ ] "],
  });
  assert.ok(!leaf.lines[0].includes("[-]"));
  assert.ok(!subtree.lines[0].includes("[>]"));
});

test("nested task, drawer header, and drawer child open siblings after the subtree", () => {
  const text = fullBlock("\t");
  const nested = planOpenLine(text, lineIndex(text, "#task Nested"), "below", TODAY);
  assertInsert(nested, {
    insertBeforeLine: lineIndex(text, "nested-req") + 1,
    lines: ["\t\t- [ ] "],
    cursorCh: "\t\t- [ ] ".length,
    scaffoldKind: "req",
  });
  const nestedAbove = planOpenLine(text, lineIndex(text, "#task Nested"), "above", TODAY);
  assertInsert(nestedAbove, {
    insertBeforeLine: lineIndex(text, "#task Nested"),
    lines: [formatOpenLineTaskLine("\t", TODAY)],
  });

  const drawer = planOpenLine(text, lineIndex(text, "- NOTES"), "below", TODAY);
  assertInsert(drawer, {
    insertBeforeLine: lineIndex(text, "deeper filed") + 1,
    lines: ["\t- "],
    cursorCh: "\t- ".length,
    scaffoldKind: "note",
  });
  const filed = planOpenLine(text, lineIndex(text, "filed note"), "below", TODAY);
  assertInsert(filed, {
    insertBeforeLine: lineIndex(text, "deeper filed") + 1,
    lines: ["\t\t- "],
  });
});

test("o opens a drawer sibling that accepts the drawer star expansion", () => {
  const text = [
    "- [ ] #task Ship",
    "\t- **API Design**",
    "\t\t- Keep the bold subtree",
    "\t- FUTURE WORK",
    "\t\t- Keep the legacy subtree",
  ].join("\n");
  const header = lineIndex(text, "API Design");
  const plan = planOpenLine(text, header, "below", TODAY);
  const opened = apply(text, plan);
  const lines = linesOf(opened);
  assert.equal(lines[plan.cursorLine], "\t- ");
  assert.equal(drawerTypingEligible(opened, plan.cursorLine), true);
  const before = lines[plan.cursorLine].slice(0, plan.cursorCh);
  const after = lines[plan.cursorLine].slice(plan.cursorCh);
  assert.deepEqual(drawerTypingExpansion(before, after), { secondInsert: "***" });
  lines[plan.cursorLine] = before + "*" + "***" + after;
  const typed = lines.join("\n");
  assert.ok(typed.includes("\t- ****"), "the newly opened sibling accepts the native star expansion");
  assert.ok(typed.includes("\t- **API Design**\n\t\t- Keep the bold subtree"));
  assert.ok(typed.includes("\t- FUTURE WORK\n\t\t- Keep the legacy subtree"));
});

test("Ctrl+Shift+O uses the zero-req task's existing Notes drawer", () => {
  const text = [
    "- [ ] #task Ship",
    "\t- **Notes**",
    "\t\t- existing note",
    "\t- 🛠️ **WORK LOG**",
  ].join("\n");
  const taskLine = lineIndex(text, "#task Ship");
  const plan = planOpenTaskNote(text, taskLine);
  assertInsert(plan, {
    insertBeforeLine: lineIndex(text, "WORK LOG"),
    lines: ["\t\t- "],
    scaffoldKind: "note",
  });
  assert.equal(plan.createdDrawer, false);
  assert.match(apply(text, plan), /\t- \*\*Notes\*\*\n\t\t- existing note\n\t\t- \n\t- 🛠️/);
});

test("Ctrl+Shift+O creates a req owner's Notes drawer with its first note", () => {
  const text = "- [ ] #task Ship\n\t- [ ] req\n\t- 🛠️ **WORK LOG**";
  const plan = planOpenTaskNote(text, 0);
  assert.equal(plan.createdDrawer, true);
  assert.deepEqual(plan.lines, ["\t- **Notes**", "\t\t- "]);
  const opened = apply(text, plan);
  assert.match(opened, /\t- \*\*Notes\*\*\n\t\t- \n\t- 🛠️/);
  assert.equal(pruneOpenLineScaffold(opened, plan.scaffold), text);
});

test("Ctrl+Shift+O routes every ^prj note to a column-zero ## Notes section", () => {
  const existing = [
    "---",
    "type: \"[[project]]\"",
    "---",
    "- [ ] #task #prj Project ^prj",
    "",
    "## Tasks",
    "- [ ] #task Row",
    "",
    "## Notes",
    "",
    "- existing",
  ].join("\n");
  const existingPlan = planOpenTaskNote(existing, lineIndex(existing, "^prj"));
  assert.deepEqual(existingPlan.lines, ["- "]);
  assert.match(apply(existing, existingPlan), /## Notes\n\n- existing\n- $/);

  const missing = [
    "---",
    "type: \"[[project]]\"",
    "---",
    "- [ ] #task #prj Project ^prj",
    "",
    "## Tasks",
    "- [ ] #task Row",
  ].join("\n");
  const missingPlan = planOpenTaskNote(missing, lineIndex(missing, "^prj"));
  assert.equal(missingPlan.createdDrawer, true);
  const opened = apply(missing, missingPlan);
  assert.match(opened, /\n\n## Notes\n- \n$/);
  assert.equal(pruneOpenLineScaffold(opened, missingPlan.scaffold), missing);
});

test("Ctrl+Shift+O command opens at the task home and still opens outside tasks", () => {
  const plugin = makePlugin("Daily.md");
  const text = "- [ ] #task Ship\n\t- [ ] req";
  const editor = wrapEditor(text, { line: 0, ch: 8 });
  const view = Object.assign(new MarkdownView(), {
    editor,
    file: { path: "Daily.md" },
  });
  assert.equal(plugin.handleOpenTaskNoteCommand(true, editor, view), true);
  assert.equal(plugin.handleOpenTaskNoteCommand(false, editor, view), true);
  assert.match(editor.getValue(), /\t- \*\*Notes\*\*\n\t\t- $/);
  assert.equal(plugin.flushOpenLineScaffold("blur"), true);
  assert.equal(editor.getValue(), text);

  const outside = wrapEditor("plain prose", { line: 0, ch: 2 });
  const outsideView = Object.assign(new MarkdownView(), {
    editor: outside,
    file: { path: "Daily.md" },
  });
  assert.equal(plugin.handleOpenTaskNoteCommand(true, outside, outsideView), true);
  assert.equal(plugin.handleOpenTaskNoteCommand(false, outside, outsideView), true);
  assert.equal(outside.getValue(), "plain prose\n\t- ");
  assert.equal(plugin.flushOpenLineScaffold("blur"), true);
  assert.equal(outside.getValue(), "plain prose");
});

test("registered legacy and note commands run the same planner once", () => {
  const bugShape = [
    "- [/] #task Fix bank note completion! ^fix-bank-note-cmpl",
    "\t- 🪢 **LINKED FROM:** [[#^b]] (verified by)",
    "\t- ![[img/x.png|400]]",
    "\t- 🛠️ **WORK LOG**",
    "\t\t- *2026-11-29 09:00* — 25m",
  ].join("\n");
  const reqOwner = [
    "- [ ] #task Ship",
    "\t- [ ] required",
    "\t- 🛠️ **WORK LOG**",
  ].join("\n");
  const plainBullet = "- plain bullet\n- sibling";
  const cases = [bugShape, reqOwner, plainBullet];

  for (const text of cases) {
    const legacy = runRegisteredNoteCommand("open-child-bullet-line-below", text);
    const current = runRegisteredNoteCommand("open-task-note", text);
    assert.deepEqual(legacy, current, text);
    assert.equal(legacy.text.split("\n").filter((line) => line.trim() === "-").length, 1);
  }

  const bug = runRegisteredNoteCommand("open-child-bullet-line-below", bugShape);
  assert.match(bug.text, /!\[\[img\/x\.png\|400\]\]\n\t- \n\t- 🛠️ \*\*WORK LOG\*\*/);
  assert.deepEqual(bug.cursor, { line: 3, ch: 3 });
  const req = runRegisteredNoteCommand("open-child-bullet-line-below", reqOwner);
  assert.match(req.text, /\t- \[ \] required\n\t- \*\*Notes\*\*\n\t\t- \n\t- 🛠️/);
  const outside = runRegisteredNoteCommand("open-child-bullet-line-below", plainBullet);
  assert.match(outside.text, /^- plain bullet\n\t- \n- sibling$/);
});

test("Ctrl+Shift+O centers the new note once before insert through keydown and both commands", () => {
  for (const [text, line, ch] of [
    [screencastBlock("\t"), 6, 4],
    ["- [ ] #task Ship\n\t- [ ] req", 3, 4],
    [prjNote(false), 7, 2],
    ["plain prose", 1, 3],
  ]) {
    for (const path of ["keydown", "open-child-bullet-line-below", "open-task-note"]) {
      const calls = [];
      const cm = wrapEditor(text, { line: 0, ch: 8 });
      cm.state = { vim: { insertMode: false } };
      const editor = { cm: { cm } };
      const view = Object.assign(new MarkdownView(), { editor, file: { path: "bob.md" } });
      if (path === "keydown") {
        assert.equal(fireOpenNoteKey(makePlugin("bob.md", calls), cm, view), true);
      } else {
        const command = registeredOpenNoteCommands(calls).get(path);
        assert.equal(command.editorCheckCallback(true, editor, view), true);
        assert.deepEqual(calls, []);
        assert.equal(command.editorCheckCallback(false, editor, view), true);
      }
      assert.deepEqual(cm.getCursor(), { line, ch }, path);
      assert.deepEqual(calls, [["center", cm, line, ch], ["insert", cm]], path);
    }
  }
});

test("registered note commands center without re-entering Vim insert mode", () => {
  for (const commandId of ["open-child-bullet-line-below", "open-task-note"]) {
    const calls = [];
    const command = registeredOpenNoteCommands(calls).get(commandId);
    const cm = wrapEditor("- [ ] #task Ship", { line: 0, ch: 8 });
    cm.state = { vim: { insertMode: true } };
    const editor = { cm: { cm } };
    const view = Object.assign(new MarkdownView(), { editor, file: { path: "bob.md" } });
    assert.equal(command.editorCheckCallback(true, editor, view), true);
    assert.deepEqual(calls, []);
    assert.equal(command.editorCheckCallback(false, editor, view), true);
    assert.deepEqual(calls, [["center", cm, 1, 3]], commandId);
  }
});

test("Vim o and O leave scrolling to the editor", () => {
  for (const direction of ["below", "above"]) {
    const calls = [];
    const cm = wrapEditor("- [ ] #task Ship\n\t- a note", { line: 1, ch: 4 });
    makePlugin("bob.md", calls).applyVimOpenLine(cm, direction);
    assert.deepEqual(calls, [["insert", cm]], direction);
  }
});

test("each managed line redirects to the owner's note slot", () => {
  const text = fullBlock("\t");
  const needles = [
    "CANCEL LOG",
    "first reason",
    "DEPENDS ON",
    "BLOCKS",
    "LINKS",
    "SCHEDULE LOG",
    "nudged",
    "WORK LOG",
    "25m",
  ];
  for (const needle of needles) {
    const origin = lineIndex(text, needle);
    assert.equal(openLineClassify(text, origin).kind, "managed", needle);
    const below = planOpenLine(text, origin, "below", TODAY);
    const above = planOpenLine(text, origin, "above", TODAY);
    assert.equal(below.kind, "insert", needle);
    assert.equal(below.scaffold.kind, "note", needle);
    assert.deepEqual(below.lines, above.lines, needle);
    assert.equal(below.insertBeforeLine, above.insertBeforeLine, needle);
    const applied = apply(text, below);
    assert.ok(
      applied.includes("- NOTES") || below.lines.some((line) => line.trim() === "-"),
      needle,
    );
    assert.equal(openLineClassify(applied, below.cursorLine).kind, "note", needle);
  }
});

test("the answer line is managed, and its details are the author's", () => {
  const text = [
    "- [ ] #task Which engine?",
    "\t- 🅰️ **ANSWER:** *2026-12-21 10:02* — Yes",
    "\t\t- because it is simpler",
    "\t- [ ] A requirement",
  ].join("\n");
  assert.equal(openLineClassify(text, 1).kind, "managed");
  assert.deepEqual(openLineManagedRefuse(text, 1), { mode: "refuse", message: OPEN_LINE_MANAGED_NOTICE });
  assert.notEqual(openLineClassify(text, 2).kind, "managed");
  for (const direction of ["below", "above"]) {
    const plan = planOpenLine(text, 1, direction, TODAY);
    const lines = apply(text, plan).split("\n");
    assert.equal(plan.scaffold.kind, "note", direction);
    assert.deepEqual(lines.slice(0, 3), text.split("\n").slice(0, 3), `${direction}: nothing opens inside the answer`);
  }
});

test("Bob's warning is managed, and the note beside it is not", () => {
  for (const marker of ["⚠️ AGENT:", "⚠️ **GMAIL ROUTE:**", "⚠️ **KEEP ROUTE:**"]) {
    const text = [
      "- [ ] #task Mirror the links #agent",
      `\t- ${marker} blocked · unblock it`,
      "\t- a loose note",
      `\t\t- ${marker} blocked · unblock it`,
    ].join("\n");
    assert.equal(openLineClassify(text, 1).kind, "managed", marker);
    assert.deepEqual(openLineManagedRefuse(text, 1), { mode: "refuse", message: OPEN_LINE_MANAGED_NOTICE });
    assert.equal(openLineClassify(text, 2).kind, "note", marker);
    assert.equal(openLineClassify(text, 3).kind, "note", `${marker} below a note`);
    for (const direction of ["below", "above"]) {
      const plan = planOpenLine(text, 1, direction, TODAY);
      const lines = apply(text, plan).split("\n");
      assert.equal(plan.scaffold.kind, "note", direction);
      assert.deepEqual(lines.slice(0, 4), text.split("\n"), `${direction}: the warning keeps its slot`);
    }
  }
});

test("creating a notes drawer before a work-log origin shifts origin by two", () => {
  const text = [
    "- [ ] #task Ship",
    "\t- [ ] req",
    "\t- 🛠️ **WORK LOG**",
    "\t\t- *2026-11-01 09:00* — 25m",
  ].join("\n");
  const origin = lineIndex(text, "WORK LOG");
  const plan = planOpenLine(text, origin, "below", TODAY);
  assert.equal(plan.createdDrawer, true);
  assert.equal(plan.lines.length, 2);
  assert.equal(plan.originLine, origin + 2);
  const applied = apply(text, plan);
  assert.match(applied, /\t- \*\*Notes\*\*\n\t\t- \n\t- 🛠️/);
});

test("grouped headlines: o opens a req in the block; O opens at ## Tasks intake", () => {
  const text = groupedNote();
  const grouped = lineIndex(text, "#task Grouped");
  const blocked = lineIndex(text, "#task Blocked one");
  const intakeHeading = lineIndex(text, "### Next & In Progress");
  const below = planOpenLine(text, grouped, "below", TODAY);
  const above = planOpenLine(text, grouped, "above", TODAY);
  assertInsert(below, {
    insertBeforeLine: lineIndex(text, "grouped req") + 1,
    lines: ["\t- [ ] "],
    cursorCh: "\t- [ ] ".length,
    recordJump: false,
    scaffoldKind: "req",
  });
  assertInsert(above, {
    insertBeforeLine: intakeHeading,
    lines: [NEW_TASK],
    cursorCh: TASK_CARET,
    recordJump: true,
    originLine: grouped + 1,
  });
  const blockedPlan = planOpenLine(text, blocked, "below", TODAY);
  assertInsert(blockedPlan, {
    insertBeforeLine: blocked + 1,
    lines: ["\t- [ ] "],
    recordJump: false,
    scaffoldKind: "req",
  });

  const intake = planOpenLine(text, lineIndex(text, "#task Intake"), "below", TODAY);
  assertInsert(intake, {
    insertBeforeLine: lineIndex(text, "intake req") + 1,
    lines: ["\t- [ ] "],
    recordJump: false,
    scaffoldKind: "req",
  });
});

test("each lane section is a group: o opens a req in the block; O opens at the intake", () => {
  const text = [
    "## Tasks",
    "",
    "- [ ] #task Intake",
    "",
    "### Review",
    "- [/] #task Returned",
    "",
    "### In Progress",
    "- [/] #task Doing",
    "",
    "### Next",
    "- [*] #task Chosen",
    "",
    "### Blocked",
    "- [?] #task Waiting",
  ].join("\n");
  for (const name of ["Returned", "Doing", "Chosen", "Waiting"]) {
    const line = lineIndex(text, `#task ${name}`);
    assert.equal(openLineClassify(text, line).kind, "grouped-task", name);
    assertInsert(planOpenLine(text, line, "below", TODAY), {
      insertBeforeLine: line + 1,
      lines: ["\t- [ ] "],
      recordJump: false,
      scaffoldKind: "req",
    });
    assertInsert(planOpenLine(text, line, "above", TODAY), {
      insertBeforeLine: lineIndex(text, "### Review"),
      lines: [NEW_TASK],
      recordJump: true,
      originLine: line + 1,
    });
  }
});

test("a lane title is a group only below a Tasks heading", () => {
  const kindIn = (...headings) =>
    openLineClassify([...headings, "- [/] #task Row"].join("\n"), headings.length).kind;
  for (const title of ["Review", "In Progress", "Next"]) {
    assert.equal(kindIn("## Tasks", `### ${title}`), "grouped-task", title);
    assert.equal(kindIn("## tasks", `### ${title}`), "grouped-task", title);
    assert.equal(kindIn("## Tasks", "### Topic", `#### ${title}`), "grouped-task", title);
    // The author's own headings with the same words.
    assert.equal(kindIn(`### ${title}`), "root-task", title);
    assert.equal(kindIn(`## ${title}`), "root-task", title);
    assert.equal(kindIn("## Plan", `### ${title}`), "root-task", title);
    assert.equal(kindIn("## Tasks", "## Plan", `### ${title}`), "root-task", title);
    assert.equal(kindIn("```", "## Tasks", "```", `### ${title}`), "root-task", title);
  }
  // The old titles are Bob's own words, so they stay groups anywhere.
  assert.equal(kindIn("## Plan", "### Next & In Progress"), "grouped-task");

  const authored = ["## Plan", "### Review", "- [ ] #task Read it"].join("\n");
  assertInsert(planOpenLine(authored, 2, "above", TODAY), {
    insertBeforeLine: 2,
    lines: [NEW_TASK],
    recordJump: false,
  });
});

test("grouped headline without ## Tasks: o opens a req; O still opens above the group", () => {
  const text = [
    "# Area",
    "### Next & In Progress",
    "- [ ] #task Grouped",
  ].join("\n");
  const below = planOpenLine(text, 2, "below", TODAY);
  assertInsert(below, {
    insertBeforeLine: 3,
    lines: ["\t- [ ] "],
    recordJump: false,
    scaffoldKind: "req",
  });
  const above = planOpenLine(text, 2, "above", TODAY);
  assertInsert(above, {
    insertBeforeLine: 1,
    lines: [NEW_TASK],
    recordJump: true,
  });
});

test("^prj opens at ## Tasks intake with a jump, and refuses without ## Tasks", () => {
  const withTasks = prjNote(true);
  const plan = planOpenLine(withTasks, 0, "below", TODAY);
  assertInsert(plan, {
    insertBeforeLine: lineIndex(withTasks, "### Next & In Progress"),
    lines: [NEW_TASK],
    recordJump: true,
    originLine: 0,
  });
  const sameAbove = planOpenLine(withTasks, 0, "above", TODAY);
  assert.equal(sameAbove.insertBeforeLine, plan.insertBeforeLine);
  assert.equal(linesOf(apply(withTasks, plan))[0], "- [ ] #task Project ^prj");

  const refused = planOpenLine(prjNote(false), 0, "below", TODAY);
  assert.equal(refused.kind, "refuse");
  assert.equal(refused.notice, OPEN_LINE_PRJ_NO_TASKS_NOTICE);
});

test("Pomodoro, Task Link, and bank rows keep today's prefix after the subtree", () => {
  const pomo = [
    "## Pomodoros",
    "- [ ] (0900-0930) — CODE",
    "\t- [[#^abc|Ship]]",
    "\t\t- extra",
  ].join("\n");
  const pomoPlan = planOpenLine(pomo, 1, "below", TODAY);
  assertInsert(pomoPlan, {
    insertBeforeLine: 4,
    lines: ["- [ ] "],
  });
  const linkPlan = planOpenLine(pomo, 2, "below", TODAY);
  assertInsert(linkPlan, {
    insertBeforeLine: 4,
    lines: ["\t- "],
  });
  const abovePomo = planOpenLine(pomo, 1, "above", TODAY);
  assertInsert(abovePomo, {
    insertBeforeLine: 1,
    lines: ["- [ ] "],
  });

  const bank = "- [ ] $61.20 ShopRite ^bank-aaa111";
  const bankPlan = planOpenLine(bank, 0, "below", TODAY);
  assertInsert(bankPlan, {
    insertBeforeLine: 1,
    lines: ["- [ ] "],
  });
});

test("prose, headings, frontmatter, fences, and blanks keep legacy bytes", () => {
  const text = [
    "---",
    "type: area",
    "---",
    "",
    "# Title",
    "A sentence.",
    "```",
    "- [ ] fenced",
    "```",
  ].join("\n");
  const cases = [
    [1, "type: area"],
    [3, ""],
    [4, "# Title"],
    [5, "A sentence."],
    [7, "- [ ] fenced"],
  ];
  for (const [index, line] of cases) {
    const below = planOpenLine(text, index, "below", TODAY);
    const above = planOpenLine(text, index, "above", TODAY);
    assert.equal(below.kind, "insert", line);
    assert.equal(below.insertBeforeLine, index + 1, line);
    assert.equal(above.insertBeforeLine, index, line);
    assert.equal(below.scaffold.kind, "legacy", line);
  }
});

test("CRLF notes keep CRLF through insert and prune", () => {
  const text = "- [ ] #task Ship\r\n\t- [ ] req\r\n\t- a note";
  const plan = planOpenLine(text, 0, "below", TODAY);
  const applied = apply(text, plan);
  assert.ok(applied.includes("\r\n"));
  assert.ok(!applied.replace(/\r\n/g, "").includes("\n") || applied.includes("\r\n"));
  assert.equal(applied.split("\r\n")[2], "\t- [ ] ");
  const pruned = pruneOpenLineScaffold(applied, plan.scaffold);
  assert.equal(pruned, text);
});

test("empty scaffold prune removes the line and a created empty drawer", () => {
  const text = [
    "- [ ] #task Ship",
    "\t- [ ] req",
    "\t- 🧱 **BLOCKS:** [[#^blk|Blk]]",
  ].join("\n");
  const plan = planOpenLine(text, lineIndex(text, "BLOCKS"), "below", TODAY);
  assert.equal(plan.createdDrawer, true);
  const applied = apply(text, plan);
  const pruned = pruneOpenLineScaffold(applied, plan.scaffold);
  assert.equal(pruned, text);

  const typed = applied.replace(plan.scaffold.emptyText, `${plan.scaffold.emptyText}kept`);
  assert.equal(pruneOpenLineScaffold(typed, plan.scaffold), null);
});

test("Ctrl+Shift+] refuses managed lines and still refuses reqs and bank rows first", () => {
  const plugin = makePlugin();
  const managed = [
    "- [ ] #task Ship",
    "\t- 🧱 **BLOCKS:** [[#^blk|Blk]]",
    "\t- ⛓️ **DEPENDS ON:** [[#^dep|Dep]]",
    "\t- 🛠️ **WORK LOG**",
  ].join("\n");
  for (const needle of ["BLOCKS", "DEPENDS ON", "WORK LOG"]) {
    const editor = createTextEditor(managed, { line: lineIndex(managed, needle), ch: 4 });
    const plan = plugin.getActiveObsidianTaskToggle(editor);
    assert.deepEqual(plan, { mode: "refuse", message: OPEN_LINE_MANAGED_NOTICE }, needle);
  }
  assert.deepEqual(openLineManagedRefuse(managed, lineIndex(managed, "BLOCKS")), {
    mode: "refuse",
    message: OPEN_LINE_MANAGED_NOTICE,
  });

  const req = "- [ ] #task Ship\n\t- [ ] a req";
  plugin.app.workspace.getActiveFile = () => ({ path: "Daily.md" });
  const reqEditor = createTextEditor(req, { line: 1, ch: 4 });
  attachActiveMarkdownView(plugin, { app: plugin.app }, reqEditor, "Daily.md");
  const reqPlan = plugin.getActiveObsidianTaskToggle(reqEditor);
  assert.equal(reqPlan && reqPlan.mode, "refuse");
  assert.notEqual(reqPlan.message, OPEN_LINE_MANAGED_NOTICE);
});

test("Vim o/O apply as one replaceRange and undo restores the original", () => {
  const plugin = makePlugin();
  plugin.getCreatedDateString = () => TODAY;
  const text = "- [ ] #task Ship\n\t- [ ] req\n\t- a note";
  const editor = wrapEditor(text, { line: 0, ch: 8 });
  const original = editor.getValue();
  plugin.applyVimOpenLine(editor, "below");
  assert.equal(editor.getValue(), "- [ ] #task Ship\n\t- [ ] req\n\t- [ ] \n\t- a note");
  assert.deepEqual(editor.getCursor(), { line: 2, ch: "\t- [ ] ".length });
  editor.replaceRange(original, { line: 0, ch: 0 }, {
    line: editor.lastLine(),
    ch: editor.getLine(editor.lastLine()).length,
  });
  assert.equal(editor.getValue(), original);
});

test("empty-scaffold prune on insert-leave, blur, and editor reuse", () => {
  const plugin = makePlugin("Daily.md");
  plugin.getCreatedDateString = () => TODAY;
  const text = "- [ ] #task Ship";
  const opened = `${text}\n\t- [ ] `;
  const editor = wrapEditor(text, { line: 0, ch: 8 });
  plugin.applyVimOpenLine(editor, "below");
  assert.equal(editor.getValue(), opened);
  editor.emit("vim-mode-change", { mode: "normal" });
  assert.equal(editor.getValue(), text);
  editor.setCursor(0, 8);

  plugin.applyVimOpenLine(editor, "below");
  editor.emit("blur");
  assert.equal(editor.getValue(), text);
  editor.setCursor(0, 8);

  plugin.applyVimOpenLine(editor, "below");
  plugin.app.workspace.getActiveViewOfType = () => ({ file: { path: "Other.md" } });
  // Safety is the stored cm/path, not the currently active file: a split
  // pane still prunes the original editor.
  assert.equal(plugin.flushOpenLineScaffold("leaf"), true);
  assert.equal(editor.getValue(), text);
  editor.setCursor(0, 8);

  plugin.app.workspace.getActiveViewOfType = () => ({ file: { path: "Daily.md" } });
  plugin.applyVimOpenLine(editor, "below");
  const reusedView = { editor, file: { path: "Other.md" }, getViewType: () => "markdown" };
  plugin.app.workspace.iterateAllLeaves = (visit) => visit({ view: reusedView });
  plugin.app.workspace.getLeavesOfType = (type) =>
    type === "markdown" ? [{ view: reusedView }] : [];
  assert.equal(plugin.flushOpenLineScaffold("leaf"), false);
  assert.equal(editor.getValue(), opened);
});

test("grouped O records a <C-o> jump through the nav API; grouped o does not", () => {
  const plugin = makePlugin("Daily.md");
  const jumps = [];
  plugin.app.plugins = {
    plugins: {
      "bob-navigation-hotkeys": {
        api: { recordJump: (from, to) => jumps.push({ from, to }) },
      },
    },
  };
  plugin.app.workspace.getActiveViewOfType = () => ({ file: { path: "Daily.md" } });
  const text = groupedNote();
  const origin = lineIndex(text, "#task Grouped");
  const editor = wrapEditor(text, { line: origin, ch: 8 });
  plugin.applyVimOpenLine(editor, "below");
  assert.equal(jumps.length, 0);
  assert.match(editor.getValue(), /\t- \[ \] grouped req\n\t- \[ \] /);

  const aboveEditor = wrapEditor(text, { line: origin, ch: 8 });
  plugin.applyVimOpenLine(aboveEditor, "above");
  assert.equal(jumps.length, 1);
  assert.equal(jumps[0].from.path, "Daily.md");
  assert.equal(jumps[0].from.line, origin + 1);
  assert.equal(jumps[0].to.line, lineIndex(text, "### Next & In Progress"));
});

test("folded-block insert still uses the whole document subtree", () => {
  const text = fullBlock("\t");
  const plan = planOpenLine(text, 0, "below", TODAY);
  assert.equal(plan.insertBeforeLine, lineIndex(text, "#task Nested"));
  assert.equal(openLineClassify(text, 0).kind, "root-task");
  assert.equal(plan.scaffold.kind, "req");
});

test("screencast Ctrl+Shift+O files inside Notes through both key paths", () => {
  const text = screencastBlock("\t");
  const goal = lineIndex(text, "**The Goal**");
  const plan = planOpenNoteKey(text, 0);
  assertInsert(plan, {
    insertBeforeLine: goal,
    lines: ["\t\t- "],
    scaffoldKind: "note",
  });
  const applied = apply(text, plan);
  assert.match(applied, /\t- \*\*Notes\*\*\n\t\t- first note\n\t\t- second note\n\t\t- \n\t- \*\*The Goal\*\*/);
  assert.equal(pruneOpenLineScaffold(applied, plan.scaffold), text);

  const plugin = makePlugin("bob.md");
  const editor = wrapEditor(text, { line: 0, ch: 8 });
  const view = Object.assign(new MarkdownView(), { editor, file: { path: "bob.md" } });
  assert.equal(fireOpenNoteKey(plugin, editor, view), true);
  assert.match(editor.getValue(), /\t- \*\*Notes\*\*\n\t\t- first note\n\t\t- second note\n\t\t- \n\t- \*\*The Goal\*\*/);
  editor.emit("vim-mode-change", { mode: "normal" });
  assert.equal(editor.getValue(), text);

  const commandEditor = wrapEditor(text, { line: 0, ch: 8 });
  const commandView = Object.assign(new MarkdownView(), {
    editor: commandEditor,
    file: { path: "bob.md" },
  });
  assert.equal(plugin.handleOpenTaskNoteCommand(false, commandEditor, commandView), true);
  assert.match(commandEditor.getValue(), /\t\t- second note\n\t\t- \n\t- \*\*The Goal\*\*/);
});

test("note-home matrix covers drawers, spelling, logs, ^prj, CRLF, and two-space", () => {
  const zeroNotes = [
    "- [ ] #task Ship",
    "\t- **Notes**",
    "\t\t- existing",
    "\t- 🛠️ **WORK LOG**",
  ].join("\n");
  assertInsert(planOpenNoteKey(zeroNotes, 0), {
    insertBeforeLine: lineIndex(zeroNotes, "WORK LOG"),
    lines: ["\t\t- "],
  });

  const caps = [
    "- [ ] #task Ship",
    "\t- **NOTES**",
    "\t\t- existing",
  ].join("\n");
  const capsPlan = planOpenNoteKey(caps, 0);
  assert.deepEqual(capsPlan.lines, ["\t\t- "]);
  assert.match(apply(caps, capsPlan), /\t- \*\*NOTES\*\*\n\t\t- existing\n\t\t- $/);

  const otherDrawers = [
    "- [ ] #task Ship",
    "\t- 🧱 **BLOCKS:** [[#^blk|Blk]]",
    "\t- a loose note",
    "\t\t- its nested child",
    "\t- **The Goal**",
    "\t\t- a goal",
    "\t- 🛠️ **WORK LOG**",
  ].join("\n");
  const headlineNote = planOpenNoteKey(otherDrawers, 0);
  assertInsert(headlineNote, {
    insertBeforeLine: lineIndex(otherDrawers, "The Goal"),
    lines: ["\t- "],
  });
  const managedLine = lineIndex(otherDrawers, "BLOCKS");
  assertInsert(planOpenNoteKey(otherDrawers, managedLine), {
    insertBeforeLine: lineIndex(otherDrawers, "The Goal"),
    lines: ["\t- "],
  });
  const logLine = lineIndex(otherDrawers, "WORK LOG");
  for (const direction of ["below", "above"]) {
    const logNote = planOpenLine(otherDrawers, logLine, direction, TODAY);
    assert.equal(logNote.originLine, logLine + 1, direction);
    assertInsert(logNote, {
      insertBeforeLine: lineIndex(otherDrawers, "The Goal"),
      lines: ["\t- "],
      scaffoldKind: "note",
    });
  }

  const bare = "- [ ] #task Ship";
  assertInsert(planOpenNoteKey(bare, 0), {
    insertBeforeLine: 1,
    lines: ["\t- "],
  });

  const drawerLog = [
    "- [ ] #task Ship",
    "\t- **Notes**",
    "\t\t- existing",
    "\t\t- 🛠️ **WORK LOG**",
    "\t\t\t- *2026-01-01 09:00* — 25m",
  ].join("\n");
  assertInsert(planOpenNoteKey(drawerLog, 0), {
    insertBeforeLine: lineIndex(drawerLog, "WORK LOG"),
    lines: ["\t\t- "],
  });

  const reqOwner = "- [ ] #task Ship\n\t- [ ] req";
  const created = planOpenNoteKey(reqOwner, 0);
  assert.equal(created.createdDrawer, true);
  assert.equal(pruneOpenLineScaffold(apply(reqOwner, created), created.scaffold), reqOwner);

  const withNotes = "- [ ] #task Ship\n\t- [ ] req\n\t- **Notes**\n\t\t- filed";
  assertInsert(planOpenNoteKey(withNotes, 0), {
    insertBeforeLine: 4,
    lines: ["\t\t- "],
  });

  const prjMissing = "- [ ] #task Project ^prj\n\n# Project\n";
  const prjPlan = planOpenNoteKey(prjMissing, 0);
  assert.equal(prjPlan.createdDrawer, true);
  assert.match(apply(prjMissing, prjPlan), /## Notes\n- /);

  const crlf = "- [ ] #task Ship\r\n\t- **Notes**\r\n\t\t- existing";
  const crlfPlan = planOpenNoteKey(crlf, 0);
  const crlfApplied = apply(crlf, crlfPlan);
  assert.ok(crlfApplied.includes("\r\n"));
  assert.equal(pruneOpenLineScaffold(crlfApplied, crlfPlan.scaffold), crlf);

  const twoSpace = screencastBlock("  ");
  const twoPlan = planOpenNoteKey(twoSpace, 0);
  assertInsert(twoPlan, {
    insertBeforeLine: lineIndex(twoSpace, "**The Goal**"),
    lines: ["    - "],
  });
});

test("managed LINKED FROM and Sub-projects redirect into an existing Notes drawer", () => {
  const text = [
    "- [ ] #task Ship",
    "\t- 🪢 **LINKED FROM:** [[#^src|Src]]",
    "\t- 🧩 **Sub-projects:** [[#^child|Child]]",
    "\t- **Notes**",
    "\t\t- existing",
  ].join("\n");
  for (const needle of ["LINKED FROM", "Sub-projects"]) {
    const origin = lineIndex(text, needle);
    assert.equal(openLineClassify(text, origin).kind, "managed", needle);
    const plan = planOpenNoteKey(text, origin);
    assertInsert(plan, {
      insertBeforeLine: 5,
      lines: ["\t\t- "],
      scaffoldKind: "note",
    });
  }
});

test("other_lines child: req, drawer header, and note open a nested child", () => {
  const reqLeaf = "- [ ] #task Ship\n\t- [ ] a req";
  assertInsert(planOpenNoteKey(reqLeaf, 1), {
    insertBeforeLine: 2,
    lines: ["\t\t- "],
    scaffoldKind: "note",
  });

  const reqTree = "- [ ] #task Ship\n\t- [ ] a req\n\t\t- child of req";
  assertInsert(planOpenNoteKey(reqTree, 1), {
    insertBeforeLine: 3,
    lines: ["\t\t- "],
  });

  const drawer = [
    "- [ ] #task Ship",
    "\t- **The Goal**",
    "\t\t- goal note",
    "\t\t- 🛠️ **WORK LOG**",
    "\t\t\t- *2026-01-01 09:00* — 25m",
  ].join("\n");
  assertInsert(planOpenNoteKey(drawer, 1), {
    insertBeforeLine: lineIndex(drawer, "WORK LOG"),
    lines: ["\t\t- "],
  });

  const noteLeaf = "- [ ] #task Ship\n\t- a note";
  assertInsert(planOpenNoteKey(noteLeaf, 1), {
    insertBeforeLine: 2,
    lines: ["\t\t- "],
  });

  const noteTree = "- [ ] #task Ship\n\t- a note\n\t\t- child";
  assertInsert(planOpenNoteKey(noteTree, 1), {
    insertBeforeLine: 3,
    lines: ["\t\t- "],
  });
});

test("outside task blocks both paths insert today's child bullet and prune it", () => {
  const pomo = [
    "## Pomodoros",
    "- [ ] (0900-0930) — CODE",
    "\t- [[#^abc|Ship]]",
  ].join("\n");
  const pomoPlan = planOpenNoteKey(pomo, 1);
  assertInsert(pomoPlan, {
    insertBeforeLine: 2,
    lines: ["\t- "],
  });
  const plain = "- a bullet";
  assertInsert(planOpenNoteKey(plain, 0), {
    insertBeforeLine: 1,
    lines: ["\t- "],
  });

  const plugin = makePlugin("Daily.md");
  const editor = wrapEditor(pomo, { line: 1, ch: 4 });
  const view = Object.assign(new MarkdownView(), { editor, file: { path: "Daily.md" } });
  assert.equal(fireOpenNoteKey(plugin, editor, view), true);
  assert.equal(editor.getValue(), "## Pomodoros\n- [ ] (0900-0930) — CODE\n\t- \n\t- [[#^abc|Ship]]");
  editor.emit("vim-mode-change", { mode: "normal" });
  assert.equal(editor.getValue(), pomo);

  const commandEditor = wrapEditor(plain, { line: 0, ch: 2 });
  const commandView = Object.assign(new MarkdownView(), {
    editor: commandEditor,
    file: { path: "Daily.md" },
  });
  assert.equal(plugin.handleOpenTaskNoteCommand(false, commandEditor, commandView), true);
  assert.equal(commandEditor.getValue(), "- a bullet\n\t- ");
  assert.equal(plugin.flushOpenLineScaffold("blur"), true);
  assert.equal(commandEditor.getValue(), plain);
});

test("o on a zero-req headline with links inserts after LINKED FROM", () => {
  const text = [
    "- [ ] #task Ship",
    "\t- 🧱 **BLOCKS:** [[#^blk|Blk]]",
    "\t- 🪢 **LINKED FROM:** [[#^src|Src]]",
    "\t- a leftover note",
  ].join("\n");
  const plan = planOpenLine(text, 0, "below", TODAY);
  assert.equal(plan.kind, "replace");
  assert.equal(plan.scaffold.kind, "req");
  assert.match(plan.updated, /\t- \[ \] \n\t- \*\*Notes\*\*\n\t\t- a leftover note/);
  assert.equal(plan.cursorLine, 3);
  assert.equal(pruneOpenLineScaffold(plan.updated, plan.scaffold), text);
  const kept = plan.updated.replace(plan.scaffold.emptyText, `${plan.scaffold.emptyText}done`);
  assert.equal(pruneOpenLineScaffold(kept, plan.scaffold), null);
});

test("o on a req owner appends after the last req subtree", () => {
  const text = [
    "- [ ] #task Ship",
    "\t- [ ] top req",
    "\t\t- [ ] nested req",
    "\t- **Notes**",
    "\t\t- filed",
  ].join("\n");
  const plan = planOpenLine(text, 0, "below", TODAY);
  assertInsert(plan, {
    insertBeforeLine: lineIndex(text, "nested req") + 1,
    lines: ["\t- [ ] "],
    scaffoldKind: "req",
    recordJump: false,
  });
});

test("first-req scoop apply is one CodeMirror transaction", () => {
  const plugin = makePlugin("Daily.md");
  const text = [
    "- [ ] #task Ship",
    "\t- 🪢 **LINKED FROM:** [[#^src|Src]]",
    "\t- loose a",
    "\t- loose b",
  ].join("\n");
  const editor = wrapEditor(text, { line: 0, ch: 8 });
  let replacements = 0;
  const original = editor.replaceRange.bind(editor);
  editor.replaceRange = (...args) => {
    replacements += 1;
    return original(...args);
  };
  plugin.applyVimOpenLine(editor, "below");
  assert.equal(replacements, 1);
  assert.match(editor.getValue(), /\t- \[ \] \n\t- \*\*Notes\*\*\n\t\t- loose a\n\t\t- loose b/);
  assert.equal(notices.at(-1), "◇ First requirement · filed 2 notes under NOTES");
  editor.emit("vim-mode-change", { mode: "normal" });
  assert.equal(editor.getValue(), text);
});

test("O on headlines is unchanged, and O on a req opens a req above", () => {
  const root = "- [ ] #task Ship\n\t- [ ] req";
  assertInsert(planOpenLine(root, 0, "above", TODAY), {
    insertBeforeLine: 0,
    lines: [NEW_TASK],
  });
  const nested = fullBlock("\t");
  assertInsert(planOpenLine(nested, lineIndex(nested, "#task Nested"), "above", TODAY), {
    insertBeforeLine: lineIndex(nested, "#task Nested"),
    lines: [formatOpenLineTaskLine("\t", TODAY)],
  });
  const grouped = groupedNote();
  assertInsert(planOpenLine(grouped, lineIndex(grouped, "#task Grouped"), "above", TODAY), {
    insertBeforeLine: lineIndex(grouped, "### Next & In Progress"),
    lines: [NEW_TASK],
    recordJump: true,
  });
  const prj = prjNote(true);
  assertInsert(planOpenLine(prj, 0, "above", TODAY), {
    insertBeforeLine: lineIndex(prj, "### Next & In Progress"),
    lines: [NEW_TASK],
    recordJump: true,
  });
  const req = "- [ ] #task Ship\n\t- [ ] a req";
  assertInsert(planOpenLine(req, 1, "above", TODAY), {
    insertBeforeLine: 1,
    lines: ["\t- [ ] "],
    scaffoldKind: "req",
  });
});

test("mapping wrapper sends a whole-document replace to {0, 0}", () => {
  const text = padBelowFrontmatter("- [ ] #task Ship");
  const headline = lineIndex(text, "#task Ship");
  const editor = wrapMappingEditor(text, { line: headline, ch: 8 });
  editor.replaceRange("x", { line: 0, ch: 0 }, {
    line: editor.lastLine(),
    ch: editor.getLine(editor.lastLine()).length,
  });
  assert.deepEqual(editor.getCursor(), { line: 0, ch: 0 });
});

test("screencast scoop o then Esc restores origin cursor with a minimal range", () => {
  const plugin = makePlugin("bob.md");
  const body = [
    "- [/] #task Fix bank note completion! ^fix-bank-note-cmpl",
    "\t- 🪢 **LINKED FROM:** [[#^src|Src]]",
    "\t- ![[img/shot.png|400]]",
    "\t- 🛠️ **WORK LOG**",
    "\t\t- *2026-01-03 09:00* — 25m",
  ].join("\n");
  const text = padBelowFrontmatter(body);
  const headline = lineIndex(text, "^fix-bank-note-cmpl");
  const editor = wrapMappingEditor(text, { line: headline, ch: 8 });
  const applyCalls = spyReplaceRange(editor);
  plugin.applyVimOpenLine(editor, "below");
  assert.equal(applyCalls.length, 1);
  assert.ok(applyCalls[0].from.line > headline);
  assert.ok(applyCalls[0].to.line < editor.lastLine());
  assert.match(editor.getValue(), /\t- \[ \] \n\t- \*\*Notes\*\*\n\t\t- !\[\[img\/shot\.png\|400\]\]/);
  assert.equal(notices.at(-1), "◇ First requirement · filed 1 note under NOTES");
  const reqLine = lineIndex(editor.getValue(), "\t- [ ] ");
  assert.deepEqual(editor.getCursor(), { line: reqLine, ch: "\t- [ ] ".length });

  applyCalls.length = 0;
  editor.emit("vim-mode-change", { mode: "normal" });
  assert.equal(editor.getValue(), text);
  assert.equal(applyCalls.length, 1);
  assert.ok(applyCalls[0].from.line > headline);
  assert.ok(applyCalls[0].to.line < linesOf(text).length - 1 || applyCalls[0].from.line > 0);
  assert.deepEqual(editor.getCursor(), { line: headline, ch: 8 });
});

test("insert-path prune keeps a minimal range and returns the pressed cursor", () => {
  const plugin = makePlugin("Daily.md");
  plugin.getCreatedDateString = () => TODAY;
  const withReqs = padBelowFrontmatter("- [ ] #task Ship\n\t- [ ] existing req\nTrailing");
  const reqOrigin = lineIndex(withReqs, "#task Ship");
  const reqEditor = wrapMappingEditor(withReqs, { line: reqOrigin, ch: 8 });
  plugin.applyVimOpenLine(reqEditor, "below");
  const reqCalls = spyReplaceRange(reqEditor);
  reqEditor.emit("vim-mode-change", { mode: "normal" });
  assert.equal(reqEditor.getValue(), withReqs);
  assert.equal(reqCalls.length, 1);
  assert.ok(reqCalls[0].to.line - reqCalls[0].from.line <= 1);
  assert.ok(reqCalls[0].from.line > 0);
  assert.deepEqual(reqEditor.getCursor(), { line: reqOrigin, ch: 8 });

  const root = padBelowFrontmatter("- [ ] #task Ship\nTrailing");
  const rootOrigin = lineIndex(root, "#task Ship");
  const rootEditor = wrapMappingEditor(root, { line: rootOrigin, ch: 8 });
  plugin.applyVimOpenLine(rootEditor, "above");
  const rootCalls = spyReplaceRange(rootEditor);
  rootEditor.emit("vim-mode-change", { mode: "normal" });
  assert.equal(rootEditor.getValue(), root);
  assert.equal(rootCalls.length, 1);
  assert.ok(rootCalls[0].to.line - rootCalls[0].from.line <= 1);
  assert.ok(rootCalls[0].from.line > 0);
  assert.deepEqual(rootEditor.getCursor(), { line: rootOrigin, ch: 8 });
});

test("cursor moved off the empty scaffold keeps its mapped line", () => {
  const plugin = makePlugin("Daily.md");
  const text = padBelowFrontmatter("- [ ] #task Ship\n\t- [ ] existing req\n\nTrailing prose");
  const headline = lineIndex(text, "#task Ship");
  const belowEditor = wrapMappingEditor(text, { line: headline, ch: 8 });
  plugin.applyVimOpenLine(belowEditor, "below");
  const opened = belowEditor.getValue();
  const trailing = lineIndex(opened, "Trailing prose");
  belowEditor.setCursor(trailing, 3);
  belowEditor.emit("blur");
  assert.equal(belowEditor.getValue(), text);
  const trailingAfter = lineIndex(text, "Trailing prose");
  assert.deepEqual(belowEditor.getCursor(), { line: trailingAfter, ch: 3 });
  assert.equal(trailingAfter, trailing + (linesOf(text).length - linesOf(opened).length));

  const aboveEditor = wrapMappingEditor(text, { line: headline, ch: 8 });
  plugin.applyVimOpenLine(aboveEditor, "below");
  aboveEditor.setCursor(2, 1);
  aboveEditor.emit("blur");
  assert.equal(aboveEditor.getValue(), text);
  assert.deepEqual(aboveEditor.getCursor(), { line: 2, ch: 1 });
});

test("Ctrl+Shift+O created-drawer prune returns the pressed cursor", () => {
  const plugin = makePlugin("Daily.md");
  const text = padBelowFrontmatter("- [ ] #task Ship\n\t- [ ] req");
  const origin = lineIndex(text, "#task Ship");
  const editor = wrapMappingEditor(text, { line: origin, ch: 8 });
  const view = Object.assign(new MarkdownView(), { editor, file: { path: "Daily.md" } });
  assert.equal(plugin.applyOpenNoteKey(editor, view.editor || editor), true);
  assert.match(editor.getValue(), /\t- \*\*Notes\*\*\n\t\t- /);
  editor.emit("vim-mode-change", { mode: "normal" });
  assert.equal(editor.getValue(), text);
  assert.deepEqual(editor.getCursor(), { line: origin, ch: 8 });
});

test("openLineHunkReplacement round-trips a single contiguous hunk", () => {
  const cases = [
    { before: "a\nb\nc\nd", after: "a\nX\nY\nd", name: "middle replace" },
    { before: "a\nc\nd", after: "a\nb\nc\nd", name: "pure insert" },
    { before: "a\nb\nc\nd", after: "a\nc\nd", name: "pure delete" },
    { before: "a\nb", after: "a\nb\nc", name: "end without final newline" },
    { before: "a\nb\n", after: "a\nb\nc\n", name: "end with final newline" },
    { before: "# Project\n", after: "# Project\n\n## Notes\n- ", name: "prj notes append" },
    { before: "a\r\nb\r\nc", after: "a\r\nX\r\nc", name: "CRLF" },
  ];
  for (const { before, after, name } of cases) {
    const hunk = openLineHunkReplacement(before, after);
    assert.ok(hunk, name);
    assert.equal(applyReplacementToText(before, hunk), after, name);
    const textHunk = openLineTextHunk(before, after);
    assert.ok(textHunk, name);
    assert.ok(Number.isInteger(textHunk.fromLine));
    assert.ok(textHunk.fromLine <= textHunk.oldEndLine);
  }
  assert.equal(openLineHunkReplacement("same", "same"), null);
  assert.equal(openLineTextHunk("same", "same"), null);
});

test("openLinePrunedCursor maps above, inside, below, and clamps", () => {
  const before = "keep\nscaffold\nbelow";
  const after = "keep\nbelow";
  const origin = { line: 0, ch: 2 };
  assert.deepEqual(
    openLinePrunedCursor(before, after, { line: 0, ch: 3 }, origin),
    { line: 0, ch: 3 },
  );
  assert.deepEqual(
    openLinePrunedCursor(before, after, { line: 1, ch: 4 }, origin),
    origin,
  );
  assert.deepEqual(
    openLinePrunedCursor(before, after, { line: 1, ch: 4 }, null),
    { line: 1, ch: 0 },
  );
  assert.deepEqual(
    openLinePrunedCursor(before, after, { line: 2, ch: 3 }, origin),
    { line: 1, ch: 3 },
  );
  assert.deepEqual(
    openLinePrunedCursor(before, after, { line: 1, ch: 0 }, { line: 99, ch: 40 }),
    { line: 1, ch: 5 },
  );
});

const NOTE_STAMP = "2026-12-13 15:02";
const NOTE_STAMP_LEAD = `*${NOTE_STAMP}* — `;

function fillPendingNote(editor, plugin, body) {
  const pending = plugin.openLineScaffold;
  assert.ok(pending && pending.scaffold, "open-line scaffold is armed");
  const empty = pending.scaffold.emptyText;
  const line = pending.scaffold.lineIndex;
  const filled = `${empty}${body}`;
  editor.replaceRange(filled, { line, ch: 0 }, { line, ch: String(empty).length });
  editor.setCursor(line, filled.length);
  return pending;
}

test("planOpenLineNoteStamp writes an unsigned lead on a finished note", () => {
  const contents = "- [ ] #task Ship\n\t- Ping Alice";
  const scaffold = {
    kind: "note",
    lineIndex: 1,
    emptyText: "\t- ",
    surroundings: openLineCaptureNoteStampSurroundings(contents, 1),
  };
  const planned = planOpenLineNoteStamp(contents, scaffold, NOTE_STAMP, {
    cursor: { line: 1, ch: 4 },
  });
  assert.equal(planned.updated, `- [ ] #task Ship\n\t- ${NOTE_STAMP_LEAD}Ping Alice`);
  assert.deepEqual(planned.changes, [{ line: 1, from: 3, to: 3, insert: NOTE_STAMP_LEAD }]);
  assert.equal(planned.cursorLine, 1);
  assert.equal(planned.cursorCh, 4 + NOTE_STAMP_LEAD.length);
  assert.equal(
    planOpenLineNoteStamp(contents, { ...scaffold, creationNote: true }, NOTE_STAMP, {
      cursor: { line: 1, ch: 4 },
    }),
    null,
  );
});

test("Ctrl+Shift+O and o stamp a finished note; empty prune is unchanged", () => {
  const plugin = makePlugin("Daily.md");
  plugin.getTaskLogStamp = () => NOTE_STAMP;
  plugin.getCreatedDateString = () => TODAY;
  const text = "- [ ] #task Ship\n\t- [ ] req";
  const editor = wrapEditor(text, { line: 0, ch: 8 });
  const view = Object.assign(new MarkdownView(), { editor, file: { path: "Daily.md" } });
  assert.equal(plugin.handleOpenTaskNoteCommand(false, editor, view), true);
  fillPendingNote(editor, plugin, "Ping Alice");
  assert.equal(plugin.flushOpenLineScaffold("insert-leave"), true);
  assert.equal(
    editor.getValue(),
    `- [ ] #task Ship\n\t- [ ] req\n\t- **Notes**\n\t\t- ${NOTE_STAMP_LEAD}Ping Alice`,
  );

  const sibling = wrapEditor("- [ ] #task Ship\n\t- first", { line: 1, ch: 4 });
  plugin.applyVimOpenLine(sibling, "below");
  fillPendingNote(sibling, plugin, "second");
  sibling.emit("vim-mode-change", { mode: "normal" });
  assert.equal(
    sibling.getValue(),
    `- [ ] #task Ship\n\t- first\n\t- ${NOTE_STAMP_LEAD}second`,
  );

  const empty = wrapEditor(text, { line: 0, ch: 8 });
  const emptyView = Object.assign(new MarkdownView(), { editor: empty, file: { path: "Daily.md" } });
  assert.equal(plugin.handleOpenTaskNoteCommand(false, empty, emptyView), true);
  empty.emit("vim-mode-change", { mode: "normal" });
  assert.equal(empty.getValue(), text);
});

test("sibling Enter rows stamp when surroundings match and skip when they change", () => {
  const plugin = makePlugin("Daily.md");
  plugin.getTaskLogStamp = () => NOTE_STAMP;
  const text = "- [ ] #task Ship\n\t- [ ] req";
  const editor = wrapEditor(text, { line: 0, ch: 8 });
  const view = Object.assign(new MarkdownView(), { editor, file: { path: "Daily.md" } });
  assert.equal(plugin.handleOpenTaskNoteCommand(false, editor, view), true);
  const pending = fillPendingNote(editor, plugin, "Ping");
  const line = pending.scaffold.lineIndex;
  editor.replaceRange(`\n${pending.scaffold.emptyText}Pong`, {
    line,
    ch: editor.getLine(line).length,
  });
  assert.equal(plugin.flushOpenLineScaffold("blur"), true);
  assert.match(editor.getValue(), new RegExp(`\\t\\t- \\*${NOTE_STAMP}\\* — Ping`));
  assert.match(editor.getValue(), new RegExp(`\\t\\t- \\*${NOTE_STAMP}\\* — Pong`));

  const drifted = wrapEditor(text, { line: 0, ch: 8 });
  const driftedView = Object.assign(new MarkdownView(), {
    editor: drifted,
    file: { path: "Daily.md" },
  });
  assert.equal(plugin.handleOpenTaskNoteCommand(false, drifted, driftedView), true);
  fillPendingNote(drifted, plugin, "Ping");
  drifted.replaceRange("x", { line: 0, ch: 2 });
  assert.equal(plugin.flushOpenLineScaffold("blur"), false);
  assert.match(drifted.getValue(), /\t\t- Ping$/m);
  assert.equal(drifted.getValue().includes(NOTE_STAMP_LEAD), false);
});

test("creation notes, nested notes, Gmail, and canonical leads stay unstamped", () => {
  const plugin = makePlugin("Daily.md");
  plugin.getTaskLogStamp = () => NOTE_STAMP;
  plugin.getCreatedDateString = () => TODAY;
  const text = "- [ ] #task Ship";
  const created = wrapEditor(text, { line: 0, ch: 8 });
  const createdView = Object.assign(new MarkdownView(), {
    editor: created,
    file: { path: "Daily.md" },
  });
  plugin.applyVimOpenLine(created, "above");
  assert.ok(plugin.openLineScaffold && plugin.openLineScaffold.scaffold.kind === "task");
  assert.equal(plugin.handleOpenTaskNoteCommand(false, created, createdView), true);
  assert.equal(plugin.openLineScaffold.scaffold.creationNote, true);
  fillPendingNote(created, plugin, "hello");
  assert.equal(plugin.flushOpenLineScaffold("blur"), false);
  assert.match(created.getValue(), /\t- hello/);
  assert.equal(created.getValue().includes(NOTE_STAMP_LEAD), false);

  const nested = wrapEditor("- [ ] #task Ship\n\t- [ ] req", { line: 0, ch: 8 });
  const nestedView = Object.assign(new MarkdownView(), {
    editor: nested,
    file: { path: "Daily.md" },
  });
  assert.equal(plugin.handleOpenTaskNoteCommand(false, nested, nestedView), true);
  fillPendingNote(nested, plugin, "parent");
  assert.equal(plugin.handleOpenTaskNoteCommand(false, nested, nestedView), true);
  fillPendingNote(nested, plugin, "child");
  nested.emit("vim-mode-change", { mode: "normal" });
  assert.match(nested.getValue(), new RegExp(`\\t\\t- \\*${NOTE_STAMP}\\* — parent`));
  assert.match(nested.getValue(), /\t\t\t- child/);
  assert.equal(nested.getValue().includes(`${NOTE_STAMP_LEAD}child`), false);

  const gmail = wrapEditor("- [ ] #task Ship\n\t- [ ] req", { line: 0, ch: 8 });
  const gmailView = Object.assign(new MarkdownView(), {
    editor: gmail,
    file: { path: "Daily.md" },
  });
  assert.equal(plugin.handleOpenTaskNoteCommand(false, gmail, gmailView), true);
  fillPendingNote(gmail, plugin, "https://mail.google.com/mail/u/0/#inbox/abc");
  assert.equal(plugin.flushOpenLineScaffold("blur"), false);
  assert.match(gmail.getValue(), /mail\.google\.com/);

  const wire = wrapEditor(text, { line: 0, ch: 8 });
  const wireView = Object.assign(new MarkdownView(), {
    editor: wire,
    file: { path: "Daily.md" },
  });
  assert.equal(plugin.handleOpenTaskNoteCommand(false, wire, wireView), true);
  fillPendingNote(wire, plugin, "[[mail/msg]]");
  assert.equal(plugin.flushOpenLineScaffold("blur"), false);
  assert.match(wire.getValue(), /\[\[mail\/msg\]\]/);

  const canonical = wrapEditor(text, { line: 0, ch: 8 });
  const canonicalView = Object.assign(new MarkdownView(), {
    editor: canonical,
    file: { path: "Daily.md" },
  });
  assert.equal(plugin.handleOpenTaskNoteCommand(false, canonical, canonicalView), true);
  fillPendingNote(canonical, plugin, "*2026-12-01 18:30* — Dinner");
  assert.equal(plugin.flushOpenLineScaffold("blur"), false);
  assert.match(canonical.getValue(), /\*2026-12-01 18:30\* — Dinner/);
});

test("note stamp is its own undo origin, keeps CRLF, and leaves the cursor on the body", () => {
  const plugin = makePlugin("Daily.md");
  plugin.getTaskLogStamp = () => NOTE_STAMP;
  const text = "- [ ] #task Ship\r\n\t- first";
  const editor = wrapEditor(text, { line: 1, ch: 4 });
  const origins = [];
  const original = editor.replaceRange.bind(editor);
  editor.replaceRange = (...args) => {
    origins.push(args[3]);
    return original(...args);
  };
  plugin.applyVimOpenLine(editor, "below");
  fillPendingNote(editor, plugin, "Ping");
  const beforeFlush = editor.getCursor();
  assert.equal(plugin.flushOpenLineScaffold("blur"), true);
  assert.ok(editor.getValue().includes("\r\n"));
  assert.match(editor.getValue(), new RegExp(`\\t- \\*${NOTE_STAMP}\\* — Ping`));
  assert.equal(editor.getCursor().line, beforeFlush.line);
  assert.equal(editor.getCursor().ch, beforeFlush.ch + NOTE_STAMP_LEAD.length);
  assert.ok(origins.includes("bob.noteStamp"));
});

test("empty-bullet req or drawer stays unstamped; a finished ^prj note is stamped", () => {
  const plugin = makePlugin("Daily.md");
  plugin.getTaskLogStamp = () => NOTE_STAMP;
  const text = "- [ ] #task Ship\n\t- first";

  const req = wrapEditor(text, { line: 1, ch: 4 });
  plugin.applyVimOpenLine(req, "below");
  fillPendingNote(req, plugin, "[ ] extra");
  assert.equal(plugin.flushOpenLineScaffold("blur"), false);
  assert.match(req.getValue(), /\t- \[ \] extra/);
  assert.equal(req.getValue().includes(NOTE_STAMP_LEAD), false);

  const drawer = wrapEditor(text, { line: 1, ch: 4 });
  plugin.applyVimOpenLine(drawer, "below");
  fillPendingNote(drawer, plugin, "**Notes**");
  assert.equal(plugin.flushOpenLineScaffold("blur"), false);
  assert.match(drawer.getValue(), /\t- \*\*Notes\*\*/);
  assert.equal(drawer.getValue().includes(NOTE_STAMP_LEAD), false);

  const prj = [
    "---",
    "type: \"[[project]]\"",
    "---",
    "- [ ] #task #prj Project ^prj",
    "",
    "## Tasks",
    "- [ ] #task Row",
    "",
    "## Notes",
    "",
    "- existing",
  ].join("\n");
  const prjEditor = wrapEditor(prj, { line: 3, ch: 8 });
  const prjView = Object.assign(new MarkdownView(), {
    editor: prjEditor,
    file: { path: "Daily.md" },
  });
  assert.equal(plugin.handleOpenTaskNoteCommand(false, prjEditor, prjView), true);
  fillPendingNote(prjEditor, plugin, "Ping Alice");
  assert.equal(plugin.flushOpenLineScaffold("blur"), true);
  assert.ok(prjEditor.getValue().includes(`- ${NOTE_STAMP_LEAD}Ping Alice`));
});

test("Ctrl+] keeps a stamp and Ctrl+Shift+] strips it on promote", () => {
  const stamped = `\t- ${NOTE_STAMP_LEAD}Ping Alice`;
  assert.equal(
    rewriteTaskCheckboxMarker(stamped),
    `\t- [ ] ${NOTE_STAMP_LEAD}Ping Alice`,
  );
  const rewrite = getPromoteLineToObsidianTaskRewrite(stamped, TODAY);
  assert.equal(rewrite.lineText, `\t- [ ] #task Ping Alice [created::${TODAY}]`);
  assert.equal(rewrite.edits.some((edit) => String(edit.text || "").includes("Ping Alice")), false);
  assert.equal(String(rewrite.edits.map((edit) => edit.text).join("")).includes(NOTE_STAMP_LEAD), false);
  assert.equal(
    promoteLineToObsidianTask(`- ${NOTE_STAMP_LEAD}Ping Alice`, TODAY),
    `- [ ] #task Ping Alice [created::${TODAY}]`,
  );
  assert.equal(
    stampNoteText("Ping Alice", NOTE_STAMP, null),
    `${NOTE_STAMP_LEAD}Ping Alice`,
  );
  assert.equal(stripNoteStamp(`${NOTE_STAMP_LEAD}Ping Alice`), "Ping Alice");
});

test("promoting a stamped note keeps the cursor on its character", () => {
  for (const marker of ["- ", "\t- [ ] ", "- [ ]   "]) {
    for (const lead of [NOTE_STAMP_LEAD, "*2026-12-13 15:02 · 🤖 x.y.z* — "]) {
      for (const suffix of ["", " ^ping"]) {
        const before = `${marker}${lead}`;
        const line = `${before}Ping Alice${suffix}`;
        const rewrite = getPromoteLineToObsidianTaskRewrite(line, TODAY);
        const next = rewrite.lineText;
        assert.ok(next.endsWith(`- [ ] #task Ping Alice [created::${TODAY}]${suffix}`), next);
        const title = next.indexOf("Ping Alice");
        const landed = (ch) => getObsidianTaskToggleCursorCh(ch, rewrite);
        for (let offset = 0; offset < "Ping Alice".length; offset += 1) {
          assert.equal(landed(before.length + offset), title + offset, `${line} word ${offset}`);
        }
        for (let ch = marker.length; ch < before.length; ch += 1) {
          assert.equal(landed(ch), title, `${line} stamp ${ch}`);
        }
        if (suffix) assert.equal(next.slice(landed(line.indexOf("^ping"))), "^ping");
      }
    }
  }
});

const FINAL_NEWLINE_BODIES = [
  ["task only", ["- [ ] #task Ship"], 0],
  ["task with a note", ["- [ ] #task Ship", "\t- first"], 1],
  ["task with a req", ["- [ ] #task Ship", "\t- [ ] req"], 0],
  ["text after the block", ["- [ ] #task Ship", "\t- first", "", "## Later", "", "Prose."], 1],
  [
    "project note",
    ["- [ ] #task Project ^prj", "", "## Tasks", "", "- [ ] #task Row", "", "## Notes", "", "- old"],
    0,
  ],
  ["project note without a Notes section", ["- [ ] #task Project ^prj", "", "## Tasks"], 0],
];

function eachFinalNewlineCase(run) {
  for (const ending of ["\n", "\r\n"]) {
    for (const tail of ["", ending, `${ending}${ending}`]) {
      for (const [name, lines, line] of FINAL_NEWLINE_BODIES) {
        run(`${lines.join(ending)}${tail}`, line, `${name} ${JSON.stringify(ending + tail)}`);
      }
    }
  }
}

function openNoteIn(plugin, editor) {
  const view = Object.assign(new MarkdownView(), { editor, file: { path: "Daily.md" } });
  assert.equal(plugin.handleOpenTaskNoteCommand(false, editor, view), true);
}

test("an abandoned scaffold gives back the original bytes, final newline included", () => {
  const plugin = makePlugin("Daily.md");
  const gestures = {
    o: (editor) => plugin.applyVimOpenLine(editor, "below"),
    O: (editor) => plugin.applyVimOpenLine(editor, "above"),
    "Ctrl+Shift+O": (editor) => openNoteIn(plugin, editor),
  };
  eachFinalNewlineCase((text, line, label) => {
    for (const [key, gesture] of Object.entries(gestures)) {
      const editor = wrapEditor(text, { line, ch: 2 });
      gesture(editor);
      assert.notEqual(editor.getValue(), text, `${key}: ${label}`);
      assert.equal(plugin.flushOpenLineScaffold("insert-leave"), true, `${key}: ${label}`);
      assert.equal(editor.getValue(), text, `${key}: ${label}`);
    }
  });
});

test("stamping a note changes only its lead, final newline included", () => {
  const plugin = makePlugin("Daily.md");
  plugin.getTaskLogStamp = () => NOTE_STAMP;
  eachFinalNewlineCase((text, line, label) => {
    const editor = wrapEditor(text, { line, ch: 2 });
    if (editor.getLine(line).startsWith("\t- ")) plugin.applyVimOpenLine(editor, "below");
    else openNoteIn(plugin, editor);
    fillPendingNote(editor, plugin, "Ping");
    const typed = editor.getValue();
    assert.equal(plugin.flushOpenLineScaffold("insert-leave"), true, label);
    assert.equal(editor.getValue(), typed.replace("- Ping", `- ${NOTE_STAMP_LEAD}Ping`), label);
  });
});

// A Vim adapter over a real CodeMirror 6 state, as Obsidian hands it out.
function wrapCm6Editor(text, cursor) {
  const toOffset = (doc, position) => doc.line(position.line + 1).from + position.ch;
  const view = {
    state: EditorState.create({ doc: text }),
    specs: [],
    dispatch(spec) {
      const transaction = view.state.update(spec);
      view.specs.push(transaction);
      view.state = transaction.state;
    },
  };
  const at = (value, ch) => (typeof value === "object" ? value : { line: value, ch });
  const adapter = {
    cm6: view,
    on() {},
    off() {},
    getValue: () => view.state.doc.toString(),
    lineCount: () => view.state.doc.lines,
    getLine: (line) => view.state.doc.line(line + 1).text,
    getCursor: () => {
      const line = view.state.doc.lineAt(view.state.selection.main.head);
      return { line: line.number - 1, ch: view.state.selection.main.head - line.from };
    },
    setCursor(line, ch) {
      view.dispatch({ selection: { anchor: toOffset(view.state.doc, at(line, ch)) } });
    },
    replaceRange(insert, from, to = from) {
      view.dispatch({
        changes: {
          from: toOffset(view.state.doc, from),
          to: toOffset(view.state.doc, to),
          insert,
        },
        userEvent: "input.type.compose",
      });
    },
  };
  adapter.setCursor(cursor);
  return adapter;
}

function withIsolateHistory(run) {
  const isolateHistory = Annotation.define();
  const originalLoad = Module._load;
  Module._load = function load(request, ...rest) {
    if (request === "@codemirror/commands") return { isolateHistory };
    return originalLoad.call(this, request, ...rest);
  };
  try {
    return run(isolateHistory);
  } finally {
    Module._load = originalLoad;
  }
}

function changedRanges(transaction) {
  const ranges = [];
  transaction.changes.iterChanges((from, to, _newFrom, _newTo, insert) => {
    ranges.push({
      removed: transaction.startState.doc.sliceString(from, to),
      inserted: insert.toString(),
    });
  });
  return ranges;
}

test("the stamp is one isolated transaction over the note leads", () => {
  withIsolateHistory((isolateHistory) => {
    const plugin = makePlugin("Daily.md");
    plugin.getTaskLogStamp = () => NOTE_STAMP;
    const cm = wrapCm6Editor("- [ ] #task Ship\n\t- [ ] req\n\nTail\n", { line: 0, ch: 8 });
    openNoteIn(plugin, cm);
    const { scaffold } = fillPendingNote(cm, plugin, "2026-12-01: Talked to Bob");
    const line = scaffold.lineIndex;
    cm.replaceRange(`\n${scaffold.emptyText}Ping Alice`, { line, ch: cm.getLine(line).length });
    cm.setCursor(line + 1, scaffold.emptyText.length + 5);
    const typed = cm.getValue();
    const before = cm.cm6.specs.length;
    assert.equal(plugin.flushOpenLineScaffold("insert-leave"), true);

    assert.equal(cm.cm6.specs.length, before + 1);
    const stamp = cm.cm6.specs[before];
    assert.equal(stamp.annotation(Transaction.userEvent), "bob.noteStamp");
    assert.equal(stamp.annotation(isolateHistory), "full");
    assert.deepEqual(changedRanges(stamp), [
      { removed: "2026-12-01: ", inserted: "*2026-12-01 00:00* — " },
      { removed: "", inserted: NOTE_STAMP_LEAD },
    ]);
    assert.equal(
      cm.getValue(),
      typed
        .replace("2026-12-01: Talked", "*2026-12-01 00:00* — Talked")
        .replace("Ping Alice", `${NOTE_STAMP_LEAD}Ping Alice`),
    );
    const cursor = cm.getCursor();
    assert.equal(cm.getLine(cursor.line).slice(cursor.ch), "Alice");
  });
});

test("the editor's own CM6 view stands in when the adapter exposes none", () => {
  withIsolateHistory(() => {
    const plugin = makePlugin("Daily.md");
    plugin.getTaskLogStamp = () => NOTE_STAMP;
    const cm = wrapCm6Editor("- [ ] #task Ship\n", { line: 0, ch: 8 });
    const view = cm.cm6;
    delete cm.cm6;
    openNoteIn(plugin, cm);
    fillPendingNote(cm, plugin, "Ping");
    plugin.openLineScaffold.editor = { cm: view };
    assert.equal(plugin.flushOpenLineScaffold("leaf"), true);
    assert.equal(view.specs.at(-1).annotation(Transaction.userEvent), "bob.noteStamp");
    assert.equal(cm.getValue(), `- [ ] #task Ship\n\t- ${NOTE_STAMP_LEAD}Ping\n`);
  });
});

function projectSectionNote(section, marker = "- ", owner = "- [ ] #task Project ^prj") {
  return [
    "---",
    "## not a heading",
    "---",
    owner,
    "",
    "## Tasks",
    "",
    "- plain row",
    "",
    section,
    "",
    "```",
    "## Tasks",
    "```",
    `${marker}existing`,
    "\t- nested",
    "",
  ].join("\n");
}

test("o and O beside a ^prj section bullet stamp the new note", () => {
  const plugin = makePlugin("Daily.md");
  plugin.getTaskLogStamp = () => NOTE_STAMP;
  const run = (text, needle, direction) => {
    const editor = wrapEditor(text, { line: lineIndex(text, needle), ch: 2 });
    plugin.applyVimOpenLine(editor, direction);
    const { scaffold } = fillPendingNote(editor, plugin, "Ping");
    const wrote = plugin.flushOpenLineScaffold("insert-leave");
    return { kind: scaffold.kind, emptyText: scaffold.emptyText, wrote, text: editor.getValue() };
  };
  for (const section of ["## Notes", "## NOTES", "## Open Questions", "## Notes\n\n### Later"]) {
    for (const marker of ["- ", "* "]) {
      for (const owner of ["- [ ] #task Project ^prj", "- [x] #task Project ^prj"]) {
        const text = projectSectionNote(section, marker, owner);
        const below = run(text, "existing", "below");
        assert.deepEqual([below.kind, below.emptyText, below.wrote], ["note", "- ", true]);
        assert.equal(below.text, text.replace("- nested\n", `- nested\n- ${NOTE_STAMP_LEAD}Ping\n`));
        const above = run(text, "existing", "above");
        assert.equal(above.text, text.replace(
          `${marker}existing`,
          `- ${NOTE_STAMP_LEAD}Ping\n${marker}existing`,
        ));
      }
    }
  }
  const plain = [
    ["structural section", projectSectionNote("## Events"), "existing"],
    ["Tasks section", projectSectionNote("## Notes"), "plain row"],
    ["nested bullet", projectSectionNote("## Notes"), "nested"],
    ["checklist item", projectSectionNote("## Notes", "- [ ] "), "existing"],
    ["no ^prj task", projectSectionNote("## Notes", "- ", "- [ ] #task Other ^other"), "existing"],
    ["top-level heading", projectSectionNote("# Notes"), "existing"],
  ];
  for (const [label, text, needle] of plain) {
    const result = run(text, needle, "below");
    assert.equal(result.kind, "legacy", label);
    assert.equal(result.wrote, false, label);
    assert.equal(result.text.includes(NOTE_STAMP_LEAD), false, label);
  }
});

test("a section note moved out of place stays plain, and an empty one is pruned", () => {
  const plugin = makePlugin("Daily.md");
  plugin.getTaskLogStamp = () => NOTE_STAMP;
  const text = projectSectionNote("## Notes");
  const open = () => {
    const editor = wrapEditor(text, { line: lineIndex(text, "existing"), ch: 2 });
    plugin.applyVimOpenLine(editor, "below");
    return editor;
  };
  const indented = open();
  const { scaffold } = fillPendingNote(indented, plugin, "Ping");
  indented.replaceRange("\t", { line: scaffold.lineIndex, ch: 0 });
  assert.equal(plugin.flushOpenLineScaffold("blur"), false);
  assert.match(indented.getValue(), /^\t- Ping$/m);

  const checklist = open();
  fillPendingNote(checklist, plugin, "[ ] Ping");
  assert.equal(plugin.flushOpenLineScaffold("blur"), false);
  assert.match(checklist.getValue(), /^- \[ \] Ping$/m);

  const abandoned = open();
  assert.equal(plugin.flushOpenLineScaffold("insert-leave"), true);
  assert.equal(abandoned.getValue(), text);
});

// Birth-minute gate (bob-cli-y6): a note opened on an existing task in the
// minute its `created_at` records keeps no lead. The owner's birth comes
// from bob-ledger-tools' `taskInstants`, wired here as Obsidian wires it.
const { helpers: ledgerHelpers } = require("./ledger-tools-harness.cjs");
const BIRTH = "[created_at:: 2026-12-13T15:02] [created::2026-12-13]";

function gatedPlugin(withInstants = true) {
  const plugin = makePlugin("Daily.md");
  plugin.getTaskLogStamp = () => NOTE_STAMP;
  plugin.getTaskInstantsApi = () =>
    withInstants ? { resolve: (line) => ledgerHelpers.taskInstants(line) } : null;
  return plugin;
}

function openTaskNote(plugin, text, body) {
  const editor = wrapEditor(text, { line: 0, ch: 8 });
  const view = Object.assign(new MarkdownView(), { editor, file: { path: "Daily.md" } });
  assert.equal(plugin.handleOpenTaskNoteCommand(false, editor, view), true);
  fillPendingNote(editor, plugin, body);
  return editor;
}

test("planOpenLineNoteStamp skips the lead only in the owner's birth minute", () => {
  const resolveInstants = (line) => ledgerHelpers.taskInstants(line);
  const plan = (task, stamp, options = { resolveInstants }) => {
    const contents = `${task}\n\t- Ping Alice`;
    const scaffold = {
      kind: "note",
      lineIndex: 1,
      emptyText: "\t- ",
      surroundings: openLineCaptureNoteStampSurroundings(contents, 1),
    };
    return planOpenLineNoteStamp(contents, scaffold, stamp, { cursor: { line: 1, ch: 4 }, ...options });
  };
  const born = `- [ ] #task Ship ${BIRTH} ^ship`;
  assert.equal(plan(born, NOTE_STAMP), null);
  assert.equal(
    plan(born, "2026-12-13 15:03").updated,
    `${born}\n\t- *2026-12-13 15:03* — Ping Alice`,
  );
  assert.equal(
    plan(born, "2026-12-14 15:02").updated,
    `${born}\n\t- *2026-12-14 15:02* — Ping Alice`,
  );
  const legacy = "- [ ] #task Ship [created::2026-12-13] ^ship";
  assert.equal(plan(legacy, NOTE_STAMP).updated, `${legacy}\n\t- ${NOTE_STAMP_LEAD}Ping Alice`);
  assert.equal(plan(born, NOTE_STAMP, {}).updated, `${born}\n\t- ${NOTE_STAMP_LEAD}Ping Alice`);
});

test("Ctrl+Shift+O in the birth minute leaves the note plain, under a req too", () => {
  const plugin = gatedPlugin();
  const task = `- [ ] #task Ship ${BIRTH} ^ship`;
  const note = openTaskNote(plugin, task, "Ping Alice");
  assert.equal(plugin.flushOpenLineScaffold("insert-leave"), false);
  assert.equal(note.getValue(), `${task}\n\t- Ping Alice`);

  const withReq = `${task}\n\t- [ ] req`;
  const underReq = wrapEditor(withReq, { line: 1, ch: 8 });
  const reqView = Object.assign(new MarkdownView(), { editor: underReq, file: { path: "Daily.md" } });
  assert.equal(plugin.handleOpenTaskNoteCommand(false, underReq, reqView), true);
  fillPendingNote(underReq, plugin, "Ping Alice");
  underReq.emit("vim-mode-change", { mode: "normal" });
  assert.equal(underReq.getValue(), `${withReq}\n\t\t- Ping Alice`);

  const backdated = openTaskNote(plugin, task, "2026-12-01: Talked to Bob");
  assert.equal(plugin.flushOpenLineScaffold("insert-leave"), true);
  assert.equal(backdated.getValue(), `${task}\n\t- *2026-12-01 00:00* — Talked to Bob`);

  const later = gatedPlugin();
  later.getTaskLogStamp = () => "2026-12-13 15:03";
  const stamped = openTaskNote(later, task, "Ping Alice");
  assert.equal(later.flushOpenLineScaffold("insert-leave"), true);
  assert.equal(stamped.getValue(), `${task}\n\t- *2026-12-13 15:03* — Ping Alice`);

  // Without the ledger-tools resolver the birth is unknown, so it stamps.
  const unwiredPlugin = gatedPlugin(false);
  const unwired = openTaskNote(unwiredPlugin, task, "Ping Alice");
  assert.equal(unwiredPlugin.flushOpenLineScaffold("insert-leave"), true);
  assert.equal(unwired.getValue(), `${task}\n\t- ${NOTE_STAMP_LEAD}Ping Alice`);
});

test("a ^prj section note in the ^prj line's birth minute stays plain", () => {
  const plugin = gatedPlugin();
  const text = projectSectionNote("## Notes", "- ", `- [ ] #task Project ${BIRTH} ^prj`);
  const editor = wrapEditor(text, { line: lineIndex(text, "existing"), ch: 2 });
  plugin.applyVimOpenLine(editor, "below");
  fillPendingNote(editor, plugin, "Ping");
  assert.equal(plugin.flushOpenLineScaffold("insert-leave"), false);
  assert.equal(editor.getValue(), text.replace("- nested\n", "- nested\n- Ping\n"));
});
