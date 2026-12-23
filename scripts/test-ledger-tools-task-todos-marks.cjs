// Task TODO marks (bob-cli-13p.4): Live Preview painting, the task-line pill,
// the toggle, `api.taskTodos`, and the stylesheet contract
// (docs/task-todo-marks.md).
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { EditorSelection } = require("@codemirror/state");
const {
  helpers, notices, unfoldEffect, setFolds, makePlugin, makeView, decorationsOf,
} = require("./task-todos-harness.cjs");

const STYLES = fs.readFileSync(
  path.join(__dirname, "..", "plugins", "bob-ledger-tools", "styles.css"),
  "utf8",
);

const NOTE = [
  "- [ ] #task Pick a 🚀 host [created:: 2026-12-21] ^pick",
  "\t```sase",
  "\t#plan TODO: name it",
  "\t```",
  "\t- [ ] TODO(é): see `x` déjà",
  "\t- [-] TODO: dropped",
  "- [x] #task Done",
  "\t- TODO: late",
].join("\n");

function build(text, selection) {
  const plugin = makePlugin();
  plugin.taskTodoMarksEnabled = true;
  const view = makeView(text, selection);
  return decorationsOf(plugin.buildTaskTodoDecorations(view), text);
}

test("marks paint the header and body from source spans, and leave the recipe to Bob SASE", () => {
  assert.deepEqual(build(NOTE), [
    {
      at: NOTE.indexOf(" [created"),
      pill: {
        text: "TODO 2",
        armed: false,
        tooltip: "2 TODOs\nTODO: name it\nTODO(é): see x déjà",
      },
    },
    { text: "TODO(é):", className: "bob-todo-mark" },
    { text: "see", className: "bob-todo-body" },
    { text: "déjà", className: "bob-todo-body" },
    { text: "TODO:", className: "bob-todo-mark is-faded" },
    { text: "late", className: "bob-todo-body is-faded" },
  ]);
});

test("a selection splits a marker and wins over its colors", () => {
  const from = NOTE.indexOf("DO(é)");
  const to = NOTE.indexOf("see") + 2;
  const painted = build(NOTE, { anchor: to, head: from }).filter((entry) => entry.text);
  assert.deepEqual(painted.slice(0, 5), [
    { text: "TO", className: "bob-todo-mark" },
    { text: "DO(é):", className: "bob-todo-mark is-selected" },
    { text: "se", className: "bob-todo-body is-selected" },
    { text: "e", className: "bob-todo-body" },
    { text: "déjà", className: "bob-todo-body" },
  ]);
  assert.deepEqual(build(NOTE, { anchor: from }), build(NOTE), "a caret splits nothing");
});

test("the pill sits where the title ends", () => {
  const at = (line) => {
    const end = helpers.taskTodoTitleEnd(line);
    return `${line.slice(0, end)}|${line.slice(end)}`;
  };
  for (const expected of [
    "- [ ] #task Plain title|",
    "- [ ] #task Title| #agent [created:: 2026-12-21] ^id",
    "- [ ] #task Title| [[agents/2026/bob-cli-k3|🤖 bob-cli-k3]] #agent ^id",
    "- [ ] #task Title| [theme:: [[bob|Bob]]] (a:: b(c)) %% note %% ^id",
    "- [ ] #task Fix issue #12|",
    "- [ ] #task Read [[note]] and `code`| ^id",
    "- [ ] #task Mid #tag word| #tag",
    "- [ ] #task TODO: pick|",
    "- [ ] #task| ^id",
    "- [ ] #task| #agent",
  ]) {
    assert.equal(at(expected.replace("|", "\u0000").replace("\u0000", "")), expected);
  }
});

test("the pill carries the word, the armed warning, and three excerpts", () => {
  const pillOf = (lines) => {
    const [record] = helpers.taskTodosScan(lines.join("\n"));
    return helpers.taskTodoPillModel(record);
  };
  assert.equal(pillOf(["- [ ] #task Quiet"]), null);
  assert.equal(pillOf(["- [x] #task Closed TODO: x"]), null);
  assert.deepEqual(pillOf(["- [ ] #task T #agent", "\t- TODO"]), {
    text: "⚠ TODO 1",
    armed: true,
    tooltip: "#agent task with 1 TODO\nTODO",
  });
  const many = pillOf(["- [ ] #task T", ...["a", "b::c", "d", "e", "f"].map((x) => `\t- TODO: ${x}`)]);
  assert.equal(many.text, "TODO 5");
  assert.equal(many.tooltip, "5 TODOs\nTODO: a\nTODO: b:c\nTODO: d\n+2 more");
});

// Drives the registered ViewPlugin class the way CodeMirror does.
function mount(text, plugin = makePlugin()) {
  plugin.setupTaskTodoMarks();
  const [extension] = plugin.extensions;
  const view = makeView(text);
  // Prec.highest(ViewPlugin) → the plugin spec's constructor.
  const spec = extension.inner || extension;
  const instance = spec.create(view);
  return {
    plugin,
    view,
    instance,
    painted: () => decorationsOf(instance.decorations, view.state.doc.toString()),
    dispatch(change) {
      const transaction = view.state.update(change);
      const startState = view.state;
      view.state = transaction.state;
      instance.update({
        view,
        startState,
        state: view.state,
        transactions: [transaction],
        changes: transaction.changes,
        docChanged: transaction.docChanged,
        selectionSet: Boolean(transaction.selection),
        viewportChanged: false,
      });
    },
  };
}

test("edits, selection moves and refreshes keep the painted set equal to a fresh build", () => {
  const editor = mount("- [ ] #task T\n\t- a note\n\t- %%");
  assert.deepEqual(editor.painted(), [], "a note without a marker holds no decorations");
  const same = () => assert.deepEqual(
    editor.painted(),
    build(editor.view.state.doc.toString(), editor.view.state.selection),
  );
  const at = (needle) => editor.view.state.doc.toString().indexOf(needle);
  editor.dispatch({ changes: { from: at("a note"), insert: "TODO: " } });
  assert.equal(editor.painted()[0].pill.text, "TODO 1");
  same();
  editor.dispatch({ changes: { from: 0, insert: "# Heading\n\n" } });
  same();
  editor.dispatch({ selection: EditorSelection.range(at("TODO") + 1, at("a note")) });
  assert.ok(editor.painted().some((entry) => /is-selected/.test(entry.className)));
  same();
  editor.dispatch({ selection: EditorSelection.cursor(0) });
  same();
  editor.dispatch({ changes: { from: at("\t- %%"), insert: "\t- TODO: b\n" } });
  assert.equal(editor.painted()[0].pill.text, "TODO 2");
  same();
  // A comment opened above hides rows the edit never touched.
  editor.dispatch({ changes: { from: at("Heading"), insert: "%% " } });
  assert.deepEqual(editor.painted(), []);
  same();
});

test("a plain cursor move rebuilds nothing", () => {
  const editor = mount(NOTE);
  const before = editor.instance.decorations;
  editor.dispatch({ selection: EditorSelection.cursor(NOTE.indexOf("TODO(é)") + 2) });
  assert.equal(editor.instance.decorations, before);
});

test("the toggle hides every mark, persists, and leaves scans alone", async () => {
  const plugin = makePlugin();
  const editor = mount(NOTE, plugin);
  assert.ok(plugin.gates.has("bob-task-todo-marks"), "on by default");
  assert.ok(editor.painted().length > 0);
  await plugin.commands.get("toggle-task-todo-marks").callback();
  assert.equal(plugin.gates.has("bob-task-todo-marks"), false);
  assert.equal(plugin.stored.taskTodoMarks, false);
  assert.equal(notices.at(-1), "Task TODO marks off");
  editor.dispatch({});
  assert.deepEqual(editor.painted(), []);
  assert.equal(plugin.taskTodosApi().scan(NOTE)[0].count, 2);
  await plugin.commands.get("toggle-task-todo-marks").callback();
  assert.equal(plugin.stored.taskTodoMarks, true);
  editor.dispatch({});
  assert.ok(editor.painted().length > 0);

  const off = makePlugin({ stored: { taskTodoMarks: false } });
  off.setupTaskTodoMarks();
  await new Promise(setImmediate);
  assert.equal(off.taskTodoMarksEnabled, false, "the saved choice is restored");
  assert.equal(off.gates.has("bob-task-todo-marks"), false);
});

test("a saved setting that loads late never undoes a newer toggle", async () => {
  const plugin = makePlugin({ stored: { taskTodoMarks: false } });
  let release;
  plugin.loadLedgerToolsPluginData = () => new Promise((resolve) => { release = resolve; });
  plugin.setupTaskTodoMarks();
  await plugin.toggleTaskTodoMarks();
  await plugin.toggleTaskTodoMarks();
  release({ taskTodoMarks: false });
  await new Promise(setImmediate);
  assert.equal(plugin.taskTodoMarksEnabled, true);
});

test("api.taskTodos v1 returns frozen records, null on failure, and announces itself", () => {
  const plugin = makePlugin();
  plugin.setupTaskTodoMarks();
  const api = plugin.taskTodosApi();
  assert.equal(api.version, 1);
  assert.ok(Object.isFrozen(api));
  assert.equal(api.scan(null), null);
  assert.equal(api.scan(42), null);
  assert.deepEqual(api.scan("no tasks"), []);
  const records = api.scan(NOTE);
  assert.deepEqual(records.map(({ line, blockId, count, armed, closed }) => [line, blockId, count, armed, closed]), [
    [1, "pick", 2, false, false],
    [7, null, 0, false, true],
  ]);
  const [item] = records[0].items;
  assert.deepEqual(Object.keys(item), [
    "kind", "line", "header", "headerSpan", "bodySpan", "paintSpans", "body", "excerpt",
  ]);
  for (const value of [records, records[0], records[0].items, item, item.headerSpan, item.paintSpans, item.paintSpans[0]]) {
    assert.ok(Object.isFrozen(value), "a consumer cannot change the shared result");
  }
  assert.deepEqual(plugin.app.workspace.events, [], "nothing is painted yet at startup");
  plugin.app.workspace.layoutReady = true;
  plugin.announceTaskTodosApi();
  assert.deepEqual(plugin.app.workspace.events, [helpers.TASK_TODOS_API_EVENT]);
  for (const cleanup of plugin.cleanups) cleanup();
  assert.equal(plugin.app.workspace.events.length, 2, "and again when it goes away");
});

test("the pill's jump opens only the folds that hide the first marker", () => {
  const text = [
    "- [ ] #task T",
    "\t- first",
    "\t\t- sibling",
    "\t- parent",
    "\t\t- TODO: here",
  ].join("\n");
  const view = makeView(text);
  const target = text.indexOf("TODO");
  const parent = text.indexOf("parent") + 6;
  const outer = text.indexOf("#task T") + 7;
  const sibling = text.indexOf("first") + 5;
  view.posAtDOM = () => outer;
  setFolds([[sibling, text.indexOf("\n\t- parent")], [parent, text.length]]);
  assert.equal(helpers.taskTodoJumpInEditor(view, {}), true);
  const opened = () => view.dispatched.at(-1).effects.map((effect) => {
    assert.ok(effect.is(unfoldEffect));
    return [effect.value.from, effect.value.to];
  });
  assert.deepEqual(opened(), [[parent, text.length]]);
  setFolds([[outer, text.length]]);
  helpers.taskTodoJumpInEditor(view, {});
  assert.deepEqual(opened(), [[outer, text.length]]);
  assert.deepEqual(view.dispatched.at(-1).selection, { anchor: target });
  assert.equal(view.dispatched.at(-1).scrollIntoView, true);
  assert.ok(view.focused);
  setFolds([]);
});

test("the stylesheet adds no box to a marker and keeps an outline in forced colors", () => {
  const start = STYLES.indexOf("/* Task TODO marks");
  const block = STYLES.slice(start, STYLES.indexOf("/* Agent card (", start));
  const rule = (selector) => {
    const at = block.indexOf(`${selector} {`);
    assert.ok(at !== -1, `${selector} is styled`);
    return block.slice(at, block.indexOf("}", at));
  };
  const mark = rule("body.bob-task-todo-marks .bob-todo-mark");
  assert.match(mark, /var\(--bob-todo-bg, #ffd700\)/);
  assert.match(mark, /var\(--bob-todo-ink, #00005f\)/);
  for (const selector of [".bob-todo-mark", ".bob-todo-body"]) {
    assert.doesNotMatch(
      rule(`body.bob-task-todo-marks ${selector}`),
      /(?:padding|margin|border|display|font-size|font-weight|line-height|letter-spacing)\s*:/,
      `${selector} cannot reflow its line`,
    );
  }
  assert.match(rule("body:not(.bob-task-todo-marks) .bob-todo-pill"), /display: none/);
  assert.match(rule("body.bob-task-todo-marks .bob-todo-pill.is-armed"), /outline: 2px solid var\(--text-warning/);
  const forced = block.slice(block.indexOf("@media (forced-colors: active)"));
  assert.match(forced, /\.bob-todo-mark \{\s*outline: 1px solid CanvasText/);
  assert.match(forced, /\.bob-todo-pill\.is-armed \{\s*outline-width: 2px/);
});
