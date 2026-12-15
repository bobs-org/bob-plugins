// Requirement birth minutes on o / O scaffolds and the `- [` assist
// (bob-cli-z1.6): a req written onto an existing task after its creation
// session gets one trailing `[created_at:: M]` at the flush minute through
// bob-ledger-tools' `reqInstants.gate`; reqs written in the `O → ⌃[ → o`
// creation session, children of a new req, reqs in the owner's birth
// minute, and every req without bob-ledger-tools stay plain.
const assert = require("node:assert/strict");
const Module = require("node:module");
const test = require("node:test");
const { Annotation, EditorState, Transaction } = require("@codemirror/state");
const {
  TaskStatusCyclerPlugin,
  createInMemoryObsidianApp,
  createTextEditor,
  helpers,
} = require("./task-status-cycler-harness.cjs");
const { helpers: ledger } = require("./ledger-tools-harness.cjs");

const {
  planOpenLineReqStamp,
  openLineCaptureNoteStampSurroundings,
  openLineReqStampRoots,
  openLineScaffoldMiddle,
  openLineLineChange,
  openLineChangeCursorCh,
  openLineReqSessionRange,
  cyclerReqTypingRehomePlan,
  reqInstantsApiOf,
  taskInstantMinute,
  OPEN_LINE_REQ_SESSION_IDLE_MS,
} = helpers;

const D = "2026-12-15";
const reqApi = ledger.createReqInstantsApi();
const taskApi = ledger.createTaskInstantsApi();
const field = (minute) => `[created_at:: ${minute}]`;
const OWNER = `- [ ] #task Owner task ${field(`${D}T12:12`)} [created::${D}] ^owner`;

// --- Pure planner ----------------------------------------------------------

function middleScaffold(contents, start, end) {
  const lines = contents.split("\n");
  return {
    kind: "req",
    surroundings: { prefix: lines.slice(0, start), suffix: lines.slice(end), indent: "\t" },
  };
}

function plan(contents, scaffold, minute, extra = {}) {
  return planOpenLineReqStamp(contents, scaffold, minute, { gate: reqApi.gate, ...extra });
}

test("the idle cap is one named two-minute constant", () => {
  assert.equal(OPEN_LINE_REQ_SESSION_IDLE_MS, 2 * 60 * 1000);
});

test("a new req root stamps before its anchor; its same-session children stay plain", () => {
  const contents = [
    OWNER,
    "\t- [ ] Born with the task",
    "\t- [ ] Added later ^anchored",
    "\t\t- [ ] Written with its parent",
    "\t\t\t- a note under it",
  ].join("\n");
  const planned = plan(contents, middleScaffold(contents, 2, 5), `${D}T12:24`, {
    cursor: { line: 2, ch: 9 },
  });
  assert.equal(planned.updated, [
    OWNER,
    "\t- [ ] Born with the task",
    `\t- [ ] Added later ${field(`${D}T12:24`)} ^anchored`,
    "\t\t- [ ] Written with its parent",
    "\t\t\t- a note under it",
  ].join("\n"));
  assert.deepEqual(planned.changes, [
    { line: 2, from: "\t- [ ] Added later ".length, to: "\t- [ ] Added later ".length, insert: `${field(`${D}T12:24`)} ` },
  ]);
  assert.equal(planned.cursorLine, 2);
  assert.equal(planned.cursorCh, 9);
});

test("the gate keeps the birth minute, recurring owners, and creation sessions plain", () => {
  const contents = `${OWNER}\n\t- [ ] Same minute`;
  const scaffold = middleScaffold(contents, 1, 2);
  assert.equal(plan(contents, scaffold, `${D}T12:12`), null, "exact owner minute");
  assert.equal(plan(contents, scaffold, `${D}T12:24`, { inCreationSession: true }), null);
  assert.equal(planOpenLineReqStamp(contents, scaffold, `${D}T12:24`, {}), null, "no resolver, no stamp");
  const sameClockOtherDay = plan(contents, scaffold, "2026-12-16T12:12");
  assert.match(sameClockOtherDay.updated, /Same minute \[created_at:: 2026-12-16T12:12\]$/);

  const repeatField = `- [ ] #task Water plants [repeat:: every day] [created::${D}]\n\t- [ ] Fill the can`;
  assert.equal(plan(repeatField, middleScaffold(repeatField, 1, 2), `${D}T12:24`), null);

  const unknown = `- [ ] #task No birth minute [created::${D}]\n\t- [ ] Added`;
  assert.match(
    plan(unknown, middleScaffold(unknown, 1, 2), `${D}T12:24`).updated,
    /Added \[created_at:: 2026-12-15T12:24\]$/,
    "an unknown owner minute stamps",
  );
});

test("a later child under a stamped req reads that req's own minute", () => {
  const stamped = `\t- [ ] Scope grew ${field(`${D}T12:24`)}`;
  const contents = `${OWNER}\n${stamped}\n\t\t- [ ] Later child`;
  const scaffold = middleScaffold(contents, 2, 3);
  assert.equal(plan(contents, scaffold, `${D}T12:24`), null, "same minute as its parent");
  assert.match(
    plan(contents, scaffold, `${D}T12:40`).updated,
    /Later child \[created_at:: 2026-12-15T12:40\]$/,
  );
});

test("empty reqs, notes, existing fields, and drifted surroundings are never stamped", () => {
  const contents = [
    OWNER,
    "\t- [ ] ",
    "\t- just a note",
    `\t- [ ] Already ${field(`${D}T11:00`)}`,
    "\t- [ ] Invalid [created_at:: soon]",
  ].join("\n");
  const scaffold = middleScaffold(contents, 1, 5);
  assert.deepEqual(
    openLineReqStampRoots(contents, openLineScaffoldMiddle(contents.split("\n"), scaffold.surroundings))
      .map((row) => row.lineIndex),
    [3, 4],
  );
  assert.equal(plan(contents, scaffold, `${D}T12:24`), null);
  const drifted = contents.replace("Owner task", "Owner chore");
  assert.equal(plan(drifted, scaffold, `${D}T12:24`), null);
});

test("line edits and cursor mapping stay line-local", () => {
  assert.deepEqual(openLineLineChange("- [ ] a ^x", "- [ ] a [f] ^x", 4), {
    line: 4,
    from: 8,
    to: 8,
    insert: "[f] ",
  });
  assert.equal(openLineLineChange("same", "same", 0), null);
  const change = { line: 0, from: 8, to: 8, insert: "[f] " };
  assert.equal(openLineChangeCursorCh(change, 3), 3);
  assert.equal(openLineChangeCursorCh(change, 8), 8);
  assert.equal(openLineChangeCursorCh(change, 10), 14);
});

test("the session range follows the owner text to its block end", () => {
  const contents = ["- [ ] #task Other", OWNER, "\t- [ ] req", "\t\t- note", "- [ ] #task Next"].join("\n");
  assert.deepEqual(openLineReqSessionRange(contents, OWNER, 0), { ownerLine: 1, lastLine: 3 });
  assert.equal(openLineReqSessionRange(contents, "- [ ] #task Gone", 0), null);
});

test("reqInstantsApiOf needs a v1 namespace with resolve and gate", () => {
  const appWith = (reqInstants) => ({
    plugins: { plugins: { "bob-ledger-tools": { api: { version: 3, reqInstants } } } },
  });
  assert.equal(reqInstantsApiOf(appWith(reqApi)), reqApi);
  assert.equal(reqInstantsApiOf(appWith({ version: 1, resolve() {} })), null);
  assert.equal(reqInstantsApiOf(appWith({ ...reqApi, version: 0 })), null);
  assert.equal(reqInstantsApiOf({ plugins: { plugins: {} } }), null);
  assert.equal(reqInstantsApiOf(null), null);
});

// --- Plugin harness --------------------------------------------------------

function at(hhmmss) {
  return new Date(`${D}T${hhmmss}`).getTime();
}

function makePlugin({ withLedger = true } = {}) {
  const { app } = createInMemoryObsidianApp({ "Daily.md": "" });
  const plugin = new TaskStatusCyclerPlugin();
  plugin.enterVimInsertMode = () => {};
  const base = {
    ...app,
    workspace: {
      getActiveFile: () => ({ path: "Daily.md" }),
      getActiveViewOfType: () => ({ file: { path: "Daily.md" } }),
    },
    commands: { commands: {}, executeCommandById: () => false },
  };
  const api = { version: 3, taskInstants: taskApi, reqInstants: reqApi };
  plugin.app = {
    ...base,
    plugins: { plugins: withLedger ? { "bob-ledger-tools": { api } } : {} },
  };
  plugin.getCreatedDateString = () => D;
  plugin.clock = at("12:24:00");
  plugin.getReqSessionNow = () => plugin.clock;
  plugin.getWitnessClock = () => ({ date: D, minute: taskInstantMinute(new Date(plugin.clock)) });
  plugin.getTaskLogStamp = () => plugin.getWitnessClock().minute.replace("T", " ");
  return plugin;
}

function wrapEditor(text, cursor) {
  const editor = createTextEditor(text, cursor);
  const listeners = {};
  const setCursor = editor.setCursor.bind(editor);
  editor.setCursor = (line, ch) => setCursor(typeof line === "object" ? line : { line, ch });
  editor.on = (name, fn) => (listeners[name] || (listeners[name] = [])).push(fn);
  editor.off = (name, fn) => {
    listeners[name] = (listeners[name] || []).filter((item) => item !== fn);
  };
  editor.emit = (name, args) => (listeners[name] || []).slice().forEach((fn) => fn(args));
  editor.listenerCount = (name) => (listeners[name] || []).length;
  return editor;
}

// Type `text` at the cursor, as insert mode would.
function type(editor, text) {
  const cursor = editor.getCursor();
  editor.replaceRange(text, cursor);
  editor.setCursor(cursor.line, cursor.ch + text.length);
}

function leaveInsert(editor) {
  editor.emit("vim-mode-change", { mode: "normal" });
}

function lineOf(editor, needle) {
  const index = editor.getValue().split("\n").findIndex((line) => line.includes(needle));
  assert.ok(index >= 0, `missing ${JSON.stringify(needle)}`);
  return index;
}

// `o` (or `O`) on the line holding `needle`, type `text`, leave insert.
function openAndType(plugin, editor, needle, text, direction = "below") {
  editor.setCursor(lineOf(editor, needle), 2);
  plugin.applyVimOpenLine(editor, direction);
  assert.ok(plugin.openLineScaffold, "o / O armed a scaffold");
  type(editor, text);
  leaveInsert(editor);
}

// --- The video -------------------------------------------------------------

test("video: a req added at 12:24 stamps + 12:24; born reqs and the note keep their bytes", () => {
  const plugin = makePlugin();
  plugin.clock = at("12:24:05");
  const editor = wrapEditor([
    OWNER,
    "\t- [ ] Born with the task",
    "\t- [ ] Also born with the task",
    "\t- **Notes**",
    "\t\t- *2026-12-15 12:14* — first note",
  ].join("\n"), { line: 0, ch: 0 });

  openAndType(plugin, editor, "Also born", "foobar");
  openAndType(plugin, editor, "first note", "foobar");

  assert.equal(editor.getValue(), [
    OWNER,
    "\t- [ ] Born with the task",
    "\t- [ ] Also born with the task",
    `\t- [ ] foobar ${field(`${D}T12:24`)}`,
    "\t- **Notes**",
    "\t\t- *2026-12-15 12:14* — first note",
    "\t\t- *2026-12-15 12:24* — foobar",
  ].join("\n"));
  const reqLine = editor.getLine(3);
  assert.deepEqual(reqApi.resolve(reqLine), { minute: `${D}T12:24`, issue: null });
  const model = ledger.dateMarkReqModel(`${D}T12:24`, OWNER, D);
  assert.equal(model.label, "12:24");
  assert.equal(model.tooltip, "Added Tue, Dec 15 at 12:24 · today\n12m after the task");
});

test("without bob-ledger-tools no req is stamped and notes still are", () => {
  const plugin = makePlugin({ withLedger: false });
  const editor = wrapEditor(`${OWNER}\n\t- [ ] Born\n\t- note`, { line: 0, ch: 0 });
  openAndType(plugin, editor, "Born", "Added later");
  openAndType(plugin, editor, "note", "second");
  assert.equal(
    editor.getValue(),
    `${OWNER}\n\t- [ ] Born\n\t- [ ] Added later\n\t- note\n\t- *2026-12-15 12:24* — second`,
  );
});

test("an untouched req scaffold still prunes; an abandoned creation req keeps the session", () => {
  const plugin = makePlugin();
  const text = `${OWNER}\n\t- [ ] Born`;
  const editor = wrapEditor(text, { line: 1, ch: 2 });
  plugin.applyVimOpenLine(editor, "below");
  leaveInsert(editor);
  assert.equal(editor.getValue(), text);

  const created = wrapEditor("- [ ] #task Existing", { line: 0, ch: 0 });
  createWithO(plugin, created, "Ship it");
  plugin.clock = at("12:13:05");
  created.setCursor(0, 2);
  plugin.applyVimOpenLine(created, "below");
  assert.equal(plugin.openLineScaffold.scaffold.creationReq, true);
  leaveInsert(created);
  assert.equal(created.lineCount(), 2);
  assert.ok(plugin.reqCreationSession, "an abandoned creation req keeps the session");
  plugin.clock = at("12:13:40");
  openAndType(plugin, created, "Ship it", "Scope");
  assert.equal(created.getLine(1), "\t- [ ] Scope");
});

// --- The O → ⌃[ → o creation session ---------------------------------------

function createWithO(plugin, editor, title) {
  plugin.clock = at("12:12:50");
  editor.setCursor(0, 0);
  plugin.applyVimOpenLine(editor, "above");
  assert.equal(plugin.openLineScaffold.scaffold.kind, "task");
  type(editor, title);
  plugin.clock = at("12:12:58");
  leaveInsert(editor);
  assert.ok(plugin.reqCreationSession, "the O task opened a creation session");
}

test("O at 12:12:50 → ⌃[ → two o reqs by 12:13 stay plain; a third at 12:20 stamps", () => {
  const plugin = makePlugin();
  const editor = wrapEditor("- [ ] #task Existing", { line: 0, ch: 0 });
  createWithO(plugin, editor, "Plan the trip");
  const task = `- [ ] #task Plan the trip ${field(`${D}T12:12`)} [created::${D}]`;
  assert.equal(editor.getLine(0), task);

  plugin.clock = at("12:13:00");
  openAndType(plugin, editor, "Plan the trip", "Book flights");
  plugin.clock = at("12:13:20");
  openAndType(plugin, editor, "Book flights", "Book hotel");
  plugin.clock = at("12:20:00");
  openAndType(plugin, editor, "Book hotel", "Rent a car");

  assert.equal(editor.getValue(), [
    task,
    "\t- [ ] Book flights",
    "\t- [ ] Book hotel",
    `\t- [ ] Rent a car ${field(`${D}T12:20`)}`,
    "- [ ] #task Existing",
  ].join("\n"));
  assert.equal(plugin.reqCreationSession, null, "the idle cap ended the session");
});

test("typing keeps the session alive: idle is measured from the last creation flush", () => {
  const plugin = makePlugin();
  const editor = wrapEditor("- [ ] #task Existing", { line: 0, ch: 0 });
  createWithO(plugin, editor, "Slow scoping");
  for (const [clock, req] of [["12:14:30", "one"], ["12:16:20", "two"], ["12:18:10", "three"]]) {
    plugin.clock = at(clock);
    openAndType(plugin, editor, req === "one" ? "Slow scoping" : "\t- [ ]", req);
  }
  assert.doesNotMatch(editor.getValue(), /\[created_at:: 2026-12-15T12:1[4-8]\]/);
});

for (const [label, end] of [
  ["blur", (plugin, editor) => editor.emit("blur")],
  ["leaving the task block", (plugin, editor) => {
    editor.setCursor(1, 0);
    editor.emit("cursorActivity");
  }],
  ["another cycler command", (plugin) => plugin.flushPendingTaskSettleBeforeCommand(undefined)],
  ["a leaf switch", (plugin) => plugin.endReqCreationSession("leaf")],
]) {
  test(`${label} ends the creation session, so the next req stamps`, () => {
    const plugin = makePlugin();
    const editor = wrapEditor("- [ ] #task Existing", { line: 0, ch: 0 });
    createWithO(plugin, editor, "Ship it");
    end(plugin, editor);
    assert.equal(plugin.reqCreationSession, null);
    assert.equal(editor.listenerCount("blur"), 0);
    assert.equal(editor.listenerCount("cursorActivity"), 0);
    plugin.clock = at("12:13:05");
    openAndType(plugin, editor, "Ship it", "Scope");
    assert.match(editor.getLine(1), /^\t- \[ \] Scope \[created_at:: 2026-12-15T12:13\]$/);
  });
}

test("o keeps the session through its own command flush; moving within the block keeps it too", () => {
  const plugin = makePlugin();
  const editor = wrapEditor("- [ ] #task Existing", { line: 0, ch: 0 });
  createWithO(plugin, editor, "Ship it");
  plugin.flushPendingTaskSettleBeforeCommand(undefined, false, { keepReqSession: true });
  editor.setCursor(0, 4);
  editor.emit("cursorActivity");
  assert.ok(plugin.reqCreationSession);
  plugin.clock = at("12:13:05");
  openAndType(plugin, editor, "Ship it", "Scope");
  assert.equal(editor.getLine(1), "\t- [ ] Scope");
});

test("a req on another task, or a note gesture, ends the session", () => {
  const plugin = makePlugin();
  const editor = wrapEditor(`- [ ] #task Existing ${field(`${D}T09:00`)} [created::${D}]`, { line: 0, ch: 0 });
  createWithO(plugin, editor, "New one");
  plugin.clock = at("12:13:05");
  openAndType(plugin, editor, "#task Existing", "Other scope");
  assert.equal(plugin.reqCreationSession, null);
  assert.match(editor.getValue(), /\t- \[ \] Other scope \[created_at:: 2026-12-15T12:13\]/);

  const second = wrapEditor("- [ ] #task Existing\n\t- a note", { line: 0, ch: 0 });
  createWithO(plugin, second, "Fresh");
  second.setCursor(lineOf(second, "a note"), 3);
  plugin.applyVimOpenLine(second, "below");
  assert.equal(plugin.openLineScaffold.scaffold.kind, "note");
  assert.equal(plugin.reqCreationSession, null);
});

// --- The `- [` assist --------------------------------------------------------

function assistView(editor) {
  return { state: { doc: { toString: () => editor.getValue() } }, cm: editor };
}

test("`- [` with no scaffold arms one: the typed req stamps, an empty one is never pruned", () => {
  const plugin = makePlugin();
  const editor = wrapEditor(`${OWNER}\n\t- [ ] Born\n\t- [ ] `, { line: 2, ch: 7 });
  assert.equal(plugin.handleReqTypingExpanded(assistView(editor), { lineIndex: 2, rehomed: false }), true);
  assert.equal(plugin.openLineScaffold.scaffold.kind, "req");
  type(editor, "Typed later");
  leaveInsert(editor);
  assert.equal(editor.getLine(2), `\t- [ ] Typed later ${field(`${D}T12:24`)}`);

  const empty = wrapEditor(`${OWNER}\n\t- [ ] Born\n\t- [ ] `, { line: 2, ch: 7 });
  assert.equal(plugin.handleReqTypingExpanded(assistView(empty), { lineIndex: 2, rehomed: false }), true);
  leaveInsert(empty);
  assert.equal(empty.getValue(), `${OWNER}\n\t- [ ] Born\n\t- [ ] `);
});

test("`- [` upgrades an o note scaffold: a nested req under a req stamps", () => {
  const plugin = makePlugin();
  const editor = wrapEditor(`${OWNER}\n\t- [ ] Born\n\t\t- child note`, { line: 2, ch: 3 });
  plugin.applyVimOpenLine(editor, "below");
  assert.equal(plugin.openLineScaffold.scaffold.kind, "note");
  type(editor, "[ ] ");
  assert.equal(plugin.handleReqTypingExpanded(assistView(editor), { lineIndex: 3, rehomed: false }), true);
  assert.equal(plugin.openLineScaffold.scaffold.reqs, true);
  type(editor, "Nested");
  leaveInsert(editor);
  assert.equal(editor.getLine(3), `\t\t- [ ] Nested ${field(`${D}T12:24`)}`);
  assert.equal(editor.getLine(2), "\t\t- child note");
});

test("`- [` rehoming a direct child moves the scaffold with the req", () => {
  const plugin = makePlugin();
  const text = [OWNER, "\t- [ ] Born", "\t- **Notes**", "\t\t- filed", "\t- loose"].join("\n");
  const editor = wrapEditor(text, { line: 4, ch: 3 });
  plugin.applyVimOpenLine(editor, "below");
  type(editor, "[");
  const lineIndex = editor.getCursor().line;
  const rehome = cyclerReqTypingRehomePlan(editor.getValue(), lineIndex, "\t- [", "");
  assert.ok(rehome, "the typed req rehomes");
  const last = editor.lineCount() - 1;
  editor.replaceRange(rehome.updated, { line: 0, ch: 0 }, { line: last, ch: editor.getLine(last).length });
  editor.setCursor(rehome.lineIndex, rehome.cursorCh);
  assert.equal(plugin.handleReqTypingExpanded(assistView(editor), {
    lineIndex: rehome.lineIndex,
    rehomed: true,
  }), true);
  type(editor, "Moved");
  leaveInsert(editor);
  assert.equal(editor.getLine(rehome.lineIndex), `\t- [ ] Moved ${field(`${D}T12:24`)}`);
});

test("`- [` under a pending O task, or without bob-ledger-tools, arms nothing", () => {
  const plugin = makePlugin();
  const editor = wrapEditor("- [ ] #task Existing", { line: 0, ch: 0 });
  plugin.applyVimOpenLine(editor, "above");
  const pending = plugin.openLineScaffold;
  assert.equal(plugin.handleReqTypingExpanded(assistView(editor), { lineIndex: 0, rehomed: false }), false);
  assert.equal(plugin.openLineScaffold, pending);

  const bare = makePlugin({ withLedger: false });
  const other = wrapEditor(`${OWNER}\n\t- [ ] `, { line: 1, ch: 7 });
  assert.equal(bare.handleReqTypingExpanded(assistView(other), { lineIndex: 1, rehomed: false }), false);
  assert.equal(bare.openLineScaffold || null, null);
});

test("`- [` inside the creation session stays plain", () => {
  const plugin = makePlugin();
  const editor = wrapEditor("- [ ] #task Existing", { line: 0, ch: 0 });
  createWithO(plugin, editor, "Ship it");
  plugin.clock = at("12:13:30");
  editor.replaceRange("\n\t- [ ] ", { line: 0, ch: editor.getLine(0).length });
  editor.setCursor(1, 7);
  assert.equal(plugin.handleReqTypingExpanded(assistView(editor), { lineIndex: 1, rehomed: false }), true);
  assert.equal(plugin.openLineScaffold.scaffold.creationReq, true);
  type(editor, "Scope");
  leaveInsert(editor);
  assert.equal(editor.getLine(1), "\t- [ ] Scope");
});

// --- One isolated undo step --------------------------------------------------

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
  const pos = (value, ch) => (typeof value === "object" ? value : { line: value, ch });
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
      view.dispatch({ selection: { anchor: toOffset(view.state.doc, pos(line, ch)) } });
    },
    replaceRange(insert, from, to = from) {
      view.dispatch({
        changes: { from: toOffset(view.state.doc, from), to: toOffset(view.state.doc, to), insert },
        userEvent: "input.type.compose",
      });
    },
  };
  adapter.setCursor(cursor);
  return adapter;
}

test("the req stamp is one isolated transaction; the cursor keeps its character", () => {
  const isolateHistory = Annotation.define();
  const originalLoad = Module._load;
  Module._load = function load(request, ...rest) {
    if (request === "@codemirror/commands") return { isolateHistory };
    return originalLoad.call(this, request, ...rest);
  };
  try {
    const plugin = makePlugin();
    const cm = wrapCm6Editor(`${OWNER}\n\t- [ ] Born\n`, { line: 1, ch: 2 });
    plugin.applyVimOpenLine(cm, "below");
    type(cm, "Later");
    cm.setCursor(2, "\t- [ ] Lat".length);
    const before = cm.cm6.specs.length;
    assert.equal(plugin.flushOpenLineScaffold("insert-leave"), true);
    assert.equal(cm.cm6.specs.length, before + 1);
    const stamp = cm.cm6.specs[before];
    assert.equal(stamp.annotation(Transaction.userEvent), "bob.reqStamp");
    assert.equal(stamp.annotation(isolateHistory), "full");
    assert.equal(cm.getValue(), `${OWNER}\n\t- [ ] Born\n\t- [ ] Later ${field(`${D}T12:24`)}\n`);
    assert.deepEqual(cm.getCursor(), { line: 2, ch: "\t- [ ] Lat".length });
  } finally {
    Module._load = originalLoad;
  }
});
