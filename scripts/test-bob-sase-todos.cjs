// Task TODO marks inside a recipe (bob-cli-13p.4): Bob SASE paints what
// bob-ledger-tools' real `api.taskTodos` reports, on the card and on the raw
// fence, and paints as before without it (docs/task-todo-marks.md).
const assert = require("node:assert/strict");
const test = require("node:test");
const { EditorSelection, EditorState } = require("@codemirror/state");
const { loadPlugin } = require("./bob-sase-harness.cjs");
const { makePlugin } = require("./task-todos-harness.cjs");

const NOTE = [
  "- [ ] #task Launch 🚀",
  "\t```sase",
  "\t#plan 🙂 TODO(é): déjà `x` vu",
  "\t  TODO: indented #plan",
  "\t```",
  "- [x] #task Closed",
  "\t- ```sase",
  "\t  TODO: late",
  "\t  ```",
].join("\n");

function withLedger(instance, api = makePlugin().taskTodosApi()) {
  instance.app.plugins = { plugins: { "bob-ledger-tools": { api: { taskTodos: api } } } };
  return instance;
}

// A card body: text and elements, in order.
class Row {
  constructor() { this.parts = []; this.dataset = {}; this.className = ""; }
  append(text) { this.parts.push(text); }
  setAttribute() {}
  createEl(_tag, { cls = "", text = "" } = {}) {
    const el = new Row();
    el.className = cls;
    if (text) el.parts.push(text);
    this.parts.push(el);
    return el;
  }
  createSpan(options) { return this.createEl("span", options); }
  createDiv(options) { return this.createEl("div", options); }
  get text() { return this.parts.map((part) => (typeof part === "string" ? part : part.text)).join(""); }
  marks() {
    return this.parts.flatMap((part) => (typeof part === "string" ? [] : [
      ...(/bob-todo/.test(part.className) ? [[part.text, part.className]] : []), ...part.marks(),
    ]));
  }
}

function card(instance, helpers, doc, fence, visible = fence.payloadLines.length) {
  const body = new Row();
  helpers.saseCardBody(body, fence, null, visible, helpers.saseTodos(instance, doc, fence));
  return body;
}

test("the card paints recipe markers inside its token spans and keeps every character", async (t) => {
  const { instance } = await loadPlugin(t, { enabled: false });
  const helpers = instance.constructor.helpers;
  withLedger(instance);
  for (const doc of [NOTE, NOTE.replace(/\n/g, "\r\n"), EditorState.create({ doc: NOTE }).doc]) {
    const [open, closed] = instance.fences(doc);
    const body = card(instance, helpers, doc, open);
    assert.deepEqual(body.parts.map((row) => row.text), open.payloadLines);
    assert.deepEqual(body.marks(), [
      ["TODO(é):", "bob-todo-mark"],
      ["déjà", "bob-todo-body"],
      ["vu", "bob-todo-body"],
      ["TODO:", "bob-todo-mark"],
      ["indented ", "bob-todo-body"],
      ["#plan", "bob-todo-body"],
    ]);
    assert.deepEqual(card(instance, helpers, doc, closed).marks(), [
      ["TODO:", "bob-todo-mark is-faded"], ["late", "bob-todo-body is-faded"],
    ]);
    assert.deepEqual(card(instance, helpers, doc, open, 1).marks().length, 3, "a folded card paints its one row");
  }
});

test("without the API, or on a failed scan, the card paints as before", async (t) => {
  const { instance } = await loadPlugin(t, { enabled: false });
  const helpers = instance.constructor.helpers;
  const [fence] = instance.fences(NOTE);
  assert.deepEqual(helpers.saseTodos(instance, NOTE, fence), []);
  for (const api of [
    { version: 2, scan: () => assert.fail("an unknown version is never called") },
    { version: 1, scan: () => null },
    { version: 1, scan: () => { throw new Error("broken"); } },
  ]) {
    withLedger(instance, api);
    assert.deepEqual(helpers.saseTodos(instance, NOTE, fence), []);
  }
  const quiet = { version: 1, scan: () => assert.fail("a recipe without the word needs no scan") };
  withLedger(instance, quiet);
  const other = "- [ ] #task T\n\t- TODO: outside\n\t```sase\n\t#plan\n\t```";
  assert.deepEqual(helpers.saseTodos(instance, other, instance.fences(other)[0]), []);
});

test("a changed marker makes a different card, and an equal one is reused", async (t) => {
  const { instance } = await loadPlugin(t, { enabled: false });
  const helpers = instance.constructor.helpers;
  const [fence] = instance.fences(NOTE);
  const data = (todos) => ({ fence, todos });
  assert.ok(helpers.saseSameCard({ fence }, data([])));
  withLedger(instance);
  const todos = helpers.saseTodos(instance, NOTE, fence);
  assert.ok(helpers.saseSameCard(data(todos), data(todos.map((mark) => ({ ...mark })))));
  assert.equal(helpers.saseSameCard(data([]), data(todos)), false);
  const closedNote = NOTE.replace("- [ ] #task Launch", "- [x] #task Launch");
  const faded = helpers.saseTodos(instance, closedNote, instance.fences(closedNote)[0]);
  assert.equal(helpers.saseSameCard(data(todos), data(faded)), false);
});

test("the raw fence is painted while editing, and a selection wins", async (t) => {
  const { instance, events, views } = await loadPlugin(t, { enabled: false, live: true });
  let state = EditorState.create({ doc: NOTE, extensions: instance.extension });
  const painted = () => {
    const out = [];
    state.field(instance.editor.todos).between(0, state.doc.length, (from, to, mark) => {
      out.push([state.sliceDoc(from, to), mark.spec.class]);
    });
    return out;
  };
  assert.deepEqual(painted(), [], "no API yet");

  // bob-ledger-tools loads later and announces its API.
  withLedger(instance);
  views.push({ editor: { cm: { dispatch: (spec) => { state = state.update(spec).state; } } } });
  events["bob-ledger-tools:task-todos-api"]();
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.deepEqual(painted().slice(0, 3), [
    ["TODO(é):", "bob-todo-mark"], ["déjà", "bob-todo-body"], ["vu", "bob-todo-body"],
  ]);
  assert.deepEqual(painted().at(-1), ["late", "bob-todo-body is-faded"]);

  const at = NOTE.indexOf("DO(é)");
  state = state.update({ selection: EditorSelection.range(at, NOTE.indexOf("déjà") + 2) }).state;
  assert.deepEqual(painted().slice(0, 4), [
    ["TO", "bob-todo-mark"], ["DO(é):", "bob-todo-mark is-selected"],
    ["dé", "bob-todo-body is-selected"], ["jà", "bob-todo-body"],
  ]);
  state = state.update({ selection: { anchor: 0 } }).state;
  assert.deepEqual(painted()[0], ["TODO(é):", "bob-todo-mark"]);
  state = state.update({ changes: { from: at - 2, insert: "x" } }).state;
  assert.equal(painted()[0][0], "TODO:", "an edit that glues the word unpaints it");
});
