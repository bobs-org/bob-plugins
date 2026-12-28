// `I`, `A`, and Mac Ctrl+A and Ctrl+E stop at the words on tasks, requirements
// and notes. The span finder is pure. The Vim handlers run against a
// fake adapter with the engine's own mapping and last-edit rules, and the
// keymap runs against real CodeMirror states.
const assert = require("node:assert/strict");
const test = require("node:test");
const { EditorSelection, EditorState } = require("@codemirror/state");
const { TaskStatusCyclerPlugin, helpers } = require("./task-status-cycler-harness.cjs");

const { cyclerTextEdge, cyclerTextKeymapBuild, cyclerTextLineQualifies, cyclerTextSpan } = helpers;

const BEAD_LINE = "- [/] #task Add more intuitive support for `I` and `A` in note bullets! [💡](https://keep.google.com/u/0/#NOTE/1a2b.81b \"Open in Google Keep\") [[agents/2026/bob-cli-17w|🤖 bob-cli-17w]] [created_at:: 2026-12-26T09:43] [created::2026-12-26] ^more-intuitive-i";

// `⟦` and `⟧` mark the edges the span must report.
function marked(text) {
  const start = text.indexOf("⟦");
  const end = text.indexOf("⟧") - 1;
  assert.ok(start >= 0 && end >= start, text);
  return { line: text.replace(/[⟦⟧]/g, ""), start, end };
}

const SPANS = [
  ["the bead's own line", BEAD_LINE.replace("Add more", "⟦Add more").replace("bullets!", "bullets!⟧")],
  // One case per row of the "whose text" table.
  ["task: indent, marker and checkbox", "\t- [ ] #task ⟦Fix it⟧ ^a"],
  ["note: indent and marker", "\t\t* ⟦a note⟧ [created::2026-12-26]"],
  ["task: tags at both edges", "- [ ] #task #gtd #pre ⟦Fix it⟧ #agent #off ^a"],
  ["note: only #hide", "- #hide ⟦#gtd words #off⟧ #hide ^a"],
  ["task: event clock", "- [ ] #task **0900-0930** ⟦Stand-up⟧ [created::2026-12-26]"],
  ["note: a clock is words", "- ⟦**0900-0930** Stand-up⟧ ^a"],
  ["task: note stamp", "- [ ] #task *2026-12-26 10:00* — ⟦Fix it⟧ ^a"],
  ["note: note stamp", "- *2026-12-26 10:00* — ⟦a note⟧ [created::2026-12-26]"],
  ["note: signed stamp", "- *2026-12-26 10:00 · 🤖 bob-cli-17w* — ⟦a note⟧ [created::2026-12-26]"],
  ["task: both property shapes", "- [ ] #task [type:: DEV] ⟦Fix it⟧ (p:: 1) [created::2026-12-26]"],
  ["note: both property shapes", "- (k:: v) ⟦a note⟧ [t:: 5m] (p:: 1)"],
  ["task: icon links", "- [ ] #task ⟦Fix it⟧ [📅](https://c.test/a(b)c) [[gmail/2026/x|🔖]] [created::2026-12-26]"],
  ["note: icon link", "- ⟦a note⟧ [💡](https://keep.test/#x)"],
  ["task: agent link", "- [ ] #task ⟦Fix it⟧ [[agents/2026/a|🤖 a]] ^a"],
  ["note: an agent link is words", "- ⟦see [[agents/2026/a|🤖 a]]⟧ ^a"],
  ["task: block id", "- [ ] #task ⟦Fix it⟧ ^a-1"],
  ["requirement: birth minute", "\t- [ ] ⟦Implement a recurring task that … versions of t⟧ [created_at:: 2026-12-27T21:10]"],
  ["requirement: birth minute and block id", "\t- [ ] ⟦Keep the date⟧ [created_at:: 2026-12-27T21:10] ^a-req"],
  ["requirement: keep tags except #hide", "\t- [ ] #hide ⟦#gtd words #off⟧ #hide"],
  ["requirement: carried link", "\t- [>] ⟦[[#^carried|Carry this]]⟧ [created_at:: 2026-12-27T21:10]"],
  ["requirement: signed stamp and icon link", "\t- [ ] *2026-12-27 21:10 · 🤖 bob-cli-193* — ⟦Fix it⟧ [💡](https://keep.test/#x)"],
  // Words and their Markdown stay.
  ["links with words", "- [ ] #task ⟦[Docs](https://d.test) and [[note|the note]]⟧ ^a"],
  ["bold and inline code", "- [ ] #task ⟦**Fix** `[x:: y]`⟧ [created::2026-12-26]"],
  ["leading inline code", "- [ ] #task ⟦`[x:: y]` works⟧ [created::2026-12-26]"],
  ["a property mid-sentence", "- [ ] #task ⟦Set [x:: y] first⟧ [created::2026-12-26]"],
  ["a property value with a wikilink", "- [ ] #task ⟦Fix it⟧ [root:: [[sase]]] ^a"],
  ["an issue number is not a tag", "- [ ] #task ⟦Read page #4⟧ ^a"],
  ["a trailing tag on a task", "- [ ] #task ⟦ask⟧ #work"],
  ["a trailing tag on a note", "- ⟦ask #work⟧"],
  ["a malformed stamp", "- ⟦*2026-13-26 10:00* — a note⟧ ^a"],
  ["an invalid clock", "- [ ] #task ⟦**2500-2630** Stand-up⟧ ^a"],
  ["a second clock in a title", "- [ ] #task **0900-0930** ⟦**1000-1030** moved⟧ ^a"],
  // Leading fields, tags and stamps in any order.
  ["mixed leading fields and tags", "- [ ] #task [type:: DEV] #off ⟦Fix it⟧ [created::2026-12-26]"],
  ["a stamp after a leading field", "- [type:: DEV] *2026-12-26 10:00* — ⟦a note⟧ ^a"],
  // No words yet: the caret goes where `O` leaves it.
  ["an empty task with one stamp", "- [ ] #task ⟦⟧ [created::2026-12-26]"],
  ["an empty task with two stamps", "- [ ] #task ⟦⟧ [created_at:: 2026-12-26T09:43] [created::2026-12-26]"],
  ["an empty task with one space", "- [ ] #task ⟦⟧[created::2026-12-26]"],
  ["an empty task", "- [ ] #task ⟦⟧"],
  ["a stamped note with no words", "- *2026-12-26 10:00* — ⟦⟧"],
  ["a stamped note with only a property", "- *2026-12-26 10:00* — ⟦⟧[created::2026-12-26]"],
  // Other list shapes.
  ["a quoted task", "> - [ ] #task ⟦Fix it⟧ ^a"],
  ["a twice-quoted note", "> > - ⟦a note⟧ ^a"],
  ["a numbered item", "12. ⟦a note⟧ ^a"],
  ["a numbered task", "1) [ ] #task ⟦Fix it⟧ ^a"],
  ["a bare marker", "- ⟦⟧"],
  ["a marker with no space", "-⟦⟧"],
  ["a link that looks like a checkbox", "- ⟦[x](https://x.test)⟧ ^a"],
  ["trailing blanks with nothing skipped", "- [ ] #task ⟦Fix it  ⟧"],
];

test("each list line reports the exact edges of its words", () => {
  for (const [name, text] of SPANS) {
    const { line, start, end } = marked(text);
    assert.deepEqual(cyclerTextSpan(line), { start, end }, `${name}: ${line}`);
  }
});

test("lines that are not list items have no span", () => {
  for (const line of ["", "prose", "  a wrapped line [created::2026-12-26]", "## Notes", "> quote", "-no space", "| a | b |"]) {
    assert.equal(cyclerTextSpan(line), null, line);
  }
});

test("from every column a second press reaches the real edge and a third stays", () => {
  for (const [name, text] of SPANS) {
    const { line } = marked(text);
    const span = cyclerTextSpan(line);
    assert.ok(0 <= span.start && span.start <= span.end && span.end <= line.length, name);
    for (const [edge, words, real] of [["start", span.start, 0], ["end", span.end, line.length]]) {
      for (let ch = 0; ch <= line.length; ch += 1) {
        const first = cyclerTextEdge(span, edge, ch, line.length);
        assert.equal(first, ch === words || ch === real ? real : words, `${name} ${edge} ${ch}`);
        const second = cyclerTextEdge(span, edge, first, line.length);
        assert.equal(second, real, `${name} ${edge} ${ch}`);
        assert.equal(cyclerTextEdge(span, edge, second, line.length), real, `${name} ${edge} ${ch}`);
      }
    }
  }
});

// Every kind of row in one note. `yes` rows use the words' edges.
const ROWS = [
  ["---", "no"],
  ["- yaml [created::2026-12-26]", "no"],
  ["---", "no"],
  ["- [ ] #task Fix it [created::2026-12-26] ^a", "yes"],
  ["\t- ❌ **CANCEL LOG**", "no"],
  ["\t\t- *2026-12-26 10:00* — stopped [k:: v]", "no"],
  ["\t- 🅰️ **ANSWER:** Yes [k:: v]", "no"],
  ["\t\t- a note under the answer [k:: v]", "yes"],
  ["\t- ⛓️ **DEPENDS ON:** [[b#^b]] [k:: v]", "no"],
  ["\t- [ ] a requirement [created_at:: 2026-12-26T09:43]", "yes"],
  ["\t\t- [ ] a nested requirement ^nested", "yes"],
  ["\t\t- a note under the requirement [k:: v]", "yes"],
  ["\t\t\t- [ ] a checklist under that note [k:: v]", "no"],
  ["\t- [-] a dropped requirement ^dropped", "yes"],
  ["\t- [>] [[#^carried|Carry this]] [created_at:: 2026-12-27T21:10]", "yes"],
  ["\t- [x] a hand-ticked requirement ^ticked", "yes"],
  ["\t- a loose note [k:: v]", "yes"],
  ["\t\t- [ ] a checklist under a loose note [k:: v]", "no"],
  ["\t\t- a note under a note [k:: v]", "yes"],
  ["\t- how the #task tag works [k:: v]", "yes"],
  ["\t- ⚠️ AGENT: refused · fix it [k:: v]", "no"],
  ["\t- [[mail/2026/thread]]", "no"],
  ["\t- [ ] #task A subtask ^sub", "yes"],
  ["\t- **Notes**", "no"],
  ["\t\t- [ ] a checklist in the Notes drawer [k:: v]", "no"],
  ["\t\t- a note in a drawer [k:: v]", "yes"],
  ["\t- 🛠️ **WORK LOG:**", "no"],
  ["\t\t- *2026-12-26 10:00* — worked [k:: v]", "no"],
  ["\t\t\t- under a log entry [k:: v]", "no"],
  ["- [ ] a checkbox [k:: v]", "no"],
  ["- - -", "no"],
  ["* * *", "no"],
  ["- **Bold** and [k:: v]", "yes"],
  ["- **Notes**", "yes"],
  ["", "no"],
  ["```", "no"],
  ["- [ ] #task In a fence ^f", "no"],
  ["\t- [ ] a checkbox under a fenced task [k:: v]", "no"],
  ["> - quoted in a fence [k:: v]", "no"],
  ["```", "no"],
  ["", "no"],
  ["> - [ ] #task A quoted task [k:: v]", "yes"],
  [">\t- [ ] a checkbox under a quoted task [k:: v]", "no"],
  [">\t- 🛠️ **WORK LOG:**", "no"],
  [">\t\t- *2026-12-26 10:00* — worked [k:: v]", "no"],
  ["> - a quoted note [k:: v]", "yes"],
  ["> - [ ] a quoted checkbox [k:: v]", "no"],
  ["> ```", "no"],
  ["> - in a quoted fence [k:: v]", "no"],
  ["> > - deeper in the same fence [k:: v]", "no"],
  ["> ```", "no"],
  ["> > - a deeper quote [k:: v]", "yes"],
  ["> > ~~~", "no"],
  ["> > - in the deeper fence [k:: v]", "no"],
  ["> > ~~~", "no"],
  ["", "no"],
  ["- the last note [k:: v]", "yes"],
];

function documentOf(rows) {
  return EditorState.create({ doc: rows.map(([line]) => line).join("\n") }).doc;
}

test("only task headlines, requirements and note bullets qualify", () => {
  const doc = documentOf(ROWS);
  ROWS.forEach(([line, want], row) => {
    assert.equal(cyclerTextLineQualifies(doc, row) && cyclerTextSpan(line) !== null, want === "yes", `${row}: ${line}`);
  });
  assert.equal(cyclerTextLineQualifies(doc, ROWS.length), false);
});

test("a task in frontmatter's shape further down is not frontmatter", () => {
  const doc = documentOf([["> ---"], ["> - a note [k:: v]"], ["> ---"]]);
  assert.equal(cyclerTextLineQualifies(doc, 1), true);
});

// --- Fake Vim ----------------------------------------------------------------

// The parts of the CodeMirror Vim engine the keys rely on, with its real
// rules: the newest mapping wins, a context matches loosely but unmaps
// strictly, and every edit action records itself and its input state first.
class FakeVim {
  constructor() {
    this.actions = {
      enterInsertMode: (cm, args, vim) => {
        if (cm.getOption("readOnly")) return;
        const { line, ch } = cm.getCursor();
        const text = cm.getLine(line);
        const at = { eol: text.length, firstNonBlank: text.search(/\S/) === -1 ? text.length : text.search(/\S/) };
        cm.setCursor(line, at[args.insertAt] ?? ch);
        vim.insertMode = true;
        vim.insertModeRepeat = args.repeat || 1;
      },
    };
    this.stock = [["i", "inplace"], ["I", "firstNonBlank"], ["A", "eol"]].map(([keys, insertAt]) => ({
      keys, type: "action", action: "enterInsertMode", actionArgs: { insertAt }, context: "normal", isEdit: true,
    }));
    this.keymap = [...this.stock];
    this.unmapped = [];
  }

  defineAction(name, fn) {
    this.actions[name] = fn;
  }

  mapCommand(keys, type, name, actionArgs, extra) {
    this.keymap.unshift({ keys, type, action: name, actionArgs, ...extra });
  }

  unmap(keys, context) {
    this.unmapped.push(keys);
    const at = this.keymap.findIndex((item) => item.keys === keys && item.context === context);
    if (at >= 0) this.keymap.splice(at, 1);
    return at >= 0;
  }

  mapclear() {
    this.keymap = [...this.stock];
  }

  find(key, mode = "normal") {
    return this.keymap.find((item) => item.keys === key && (!item.context || item.context == mode)); // eslint-disable-line eqeqeq
  }

  handleKey(cm, key, _origin, repeat) {
    const command = this.find(key);
    if (!command) return false;
    const vim = cm.state.vim;
    if (command.isEdit) {
      vim.lastEditInputState = { repeat: repeat || null, key };
      vim.lastEditActionCommand = command;
    }
    this.actions[command.action](cm, { ...command.actionArgs, repeat: repeat || 1 }, vim);
    return true;
  }
}

function fakeCm(text, { line = 0, ch = 0, readOnly = false } = {}) {
  const state = EditorState.create({ doc: text });
  const cm = {
    state: { vim: { insertMode: false } },
    cm6: { state, dispatch: () => assert.fail("the Vim keys never dispatch") },
    cursor: { line, ch },
    cursors: [],
    getOption: (name) => (name === "readOnly" ? readOnly : undefined),
    getCursor: () => ({ ...cm.cursor }),
    getLine: (index) => state.doc.line(index + 1).text,
    setCursor: (nextLine, nextCh) => {
      cm.cursor = { line: nextLine, ch: nextCh };
      cm.cursors.push(cm.cursor);
    },
  };
  return cm;
}

function vimPlugin(t, vim) {
  const previous = global.window;
  global.window = { CodeMirrorAdapter: { Vim: vim } };
  t.after(() => { global.window = previous; });
  const plugin = new TaskStatusCyclerPlugin();
  plugin.flushPendingTaskSettleBeforeCommand = () => assert.fail("I and A never settle");
  return plugin;
}

const TASK = "- [ ] #task Fix it [created::2026-12-26] ^a";

test("I and A start Insert mode at the words and stay the last edit", (t) => {
  const vim = new FakeVim();
  const plugin = vimPlugin(t, vim);
  assert.equal(plugin.registerTaskTextVimMappings(vim), true);
  for (const [key, ch] of [["I", 12], ["A", 18]]) {
    const cm = fakeCm(TASK, { ch: 30 });
    vim.handleKey(cm, key, "user", 3);
    const state = cm.state.vim;
    assert.deepEqual(cm.cursor, { line: 0, ch });
    assert.equal(state.insertMode, true);
    assert.equal(state.lastEditActionCommand, vim.find(key), "`.` repeats this key, not `i`");
    assert.deepEqual(state.lastEditInputState, { repeat: 3, key });
    assert.equal(state.insertModeRepeat, 3);
  }
});

test("I and A land on the words or the stock column of every kind of row", (t) => {
  const vim = new FakeVim();
  const plugin = vimPlugin(t, vim);
  plugin.registerTaskTextVimMappings(vim);
  const check = (rows) => {
    const text = rows.map(([line]) => line).join("\n");
    rows.forEach(([line, want], row) => {
      const span = want === "yes" ? cyclerTextSpan(line) : null;
      const firstWord = line.search(/\S/);
      const stock = { I: firstWord === -1 ? line.length : firstWord, A: line.length };
      for (const [key, edge] of [["I", "start"], ["A", "end"]]) {
        const cm = fakeCm(text, { line: row });
        vim.handleKey(cm, key, "user");
        assert.deepEqual(cm.cursor, { line: row, ch: span ? span[edge] : stock[key] }, `${key} ${row}: ${line}`);
      }
    });
  };
  check(ROWS);
  // An unclosed fence above everything turns every row into code.
  const at = 3;
  check([...ROWS.slice(0, at), ["~~~~", "no"], ...ROWS.slice(at).map(([line]) => [line, "no"])]);
});

test("I and A use the stock column on blank lines and when the lookup fails", (t) => {
  const vim = new FakeVim();
  const plugin = vimPlugin(t, vim);
  plugin.registerTaskTextVimMappings(vim);
  for (const [text, i, a] of [["", 0, 0], ["   ", 3, 3], ["  prose", 2, 7]]) {
    for (const [key, ch] of [["I", i], ["A", a]]) {
      const cm = fakeCm(text);
      vim.handleKey(cm, key, "user");
      assert.deepEqual(cm.cursor, { line: 0, ch }, `${key} on ${JSON.stringify(text)}`);
      assert.equal(cm.state.vim.insertMode, true);
    }
  }
  for (const broken of [null, { state: { doc: { toString() { throw new Error("no text"); } } }, dispatch() {} }]) {
    const cm = fakeCm(TASK);
    cm.cm6 = broken;
    vim.handleKey(cm, "A", "user");
    assert.equal(cm.cursor.ch, TASK.length);
    assert.equal(cm.state.vim.insertMode, true);
  }
});

test("I and A leave a read-only editor alone", (t) => {
  const vim = new FakeVim();
  const plugin = vimPlugin(t, vim);
  plugin.registerTaskTextVimMappings(vim);
  for (const key of ["I", "A"]) {
    const cm = fakeCm(TASK, { ch: 5, readOnly: true });
    vim.handleKey(cm, key, "user");
    assert.deepEqual(cm.cursors, []);
    assert.equal(cm.state.vim.insertMode, false);
  }
});

test("Visual I and A never reach the Normal mode mappings", (t) => {
  const vim = new FakeVim();
  const plugin = vimPlugin(t, vim);
  plugin.registerTaskTextVimMappings(vim);
  assert.equal(vim.find("I", "visual"), undefined);
  assert.equal(vim.find("A", "visual"), undefined);
});

test("an engine that cannot unmap or start Insert mode keeps its stock keys", (t) => {
  for (const missing of ["handleKey", "unmap", "mapCommand", "defineAction"]) {
    const vim = new FakeVim();
    const plugin = vimPlugin(t, vim);
    vim[missing] = undefined;
    assert.equal(plugin.registerTaskTextVimMappings(vim), false, missing);
    assert.deepEqual(vim.keymap, vim.stock, missing);
  }
});

test("a partial registration removes the key it mapped", (t) => {
  const vim = new FakeVim();
  const plugin = vimPlugin(t, vim);
  const mapCommand = vim.mapCommand.bind(vim);
  vim.mapCommand = (keys, ...rest) => {
    if (keys === "A") throw new Error("refused");
    mapCommand(keys, ...rest);
  };
  assert.equal(plugin.registerTaskTextVimMappings(vim), false);
  assert.deepEqual(vim.keymap, vim.stock);
  assert.deepEqual(vim.unmapped, ["I"]);
  plugin.releaseTaskTextVimMappings();
  assert.deepEqual(vim.unmapped, ["I"], "unload has nothing left to remove");
});

test("unload removes only this plugin's mappings, once, from its own adapter", (t) => {
  const vim = new FakeVim();
  const plugin = vimPlugin(t, vim);
  plugin.registerTaskTextVimMappings(vim);
  plugin.registerTaskTextVimMappings(vim);
  assert.equal(vim.keymap.length, vim.stock.length + 2, "a second call maps nothing");
  vim.mapCommand("I", "action", "mine", {}, { context: "normal" });
  global.window.CodeMirrorAdapter.Vim = new FakeVim();
  plugin.releaseTaskTextVimMappings();
  assert.equal(vim.find("I").action, "mine");
  assert.deepEqual(vim.keymap.slice(1), vim.stock);
  plugin.releaseTaskTextVimMappings();
  assert.deepEqual(vim.unmapped, ["I", "A"]);
});

test("unload after a map reset keeps the stock keys", (t) => {
  const vim = new FakeVim();
  const plugin = vimPlugin(t, vim);
  plugin.registerTaskTextVimMappings(vim);
  vim.mapclear();
  plugin.releaseTaskTextVimMappings();
  assert.deepEqual(vim.keymap, vim.stock);
});

// --- Keymap ------------------------------------------------------------------

function textKeymap() {
  const extension = cyclerTextKeymapBuild({
    keymap: { of: (bindings) => ({ kind: "keymap", bindings }) },
    Prec: { high: (inner) => ({ kind: "prec-high", inner }) },
    EditorSelection,
  });
  assert.equal(extension.kind, "prec-high");
  return Object.fromEntries(extension.inner.bindings.map((binding) => {
    assert.equal(binding.key, undefined, "Linux and Windows get no binding");
    assert.equal(binding.shift, undefined, "the Shift variants stay stock");
    return [binding.mac, binding.run];
  }));
}

function fakeView(text, heads, { main = 0, vim = { insertMode: true }, overwrite = false, composing = false } = {}) {
  const ranges = [].concat(heads).map((head) => (Array.isArray(head) ? EditorSelection.range(...head) : EditorSelection.cursor(head)));
  const view = {
    composing,
    cm: vim === null ? undefined : { state: { vim, overwrite } },
    state: EditorState.create({
      doc: text,
      selection: EditorSelection.create(ranges, main),
      extensions: EditorState.allowMultipleSelections.of(true),
    }),
    transactions: [],
    dispatch(spec) {
      view.transactions.push(spec);
      view.state = view.state.update(spec).state;
    },
  };
  return view;
}

const heads = (view) => view.state.selection.ranges.map((range) => range.head);

test("Ctrl+A and Ctrl+E go to the words, then to the real edge, in Insert mode", () => {
  const run = textKeymap();
  const view = fakeView(`prose\n${TASK}`, 6 + 15);
  for (const [key, ch] of [["Ctrl-a", 12], ["Ctrl-a", 0], ["Ctrl-a", 0], ["Ctrl-e", 18], ["Ctrl-e", TASK.length], ["Ctrl-e", TASK.length]]) {
    assert.equal(run[key](view), true, "the key is consumed even at the real edge");
    assert.deepEqual(heads(view), [6 + ch], key);
  }
  assert.equal(view.transactions.length, 6, "one transaction per press");
  for (const spec of view.transactions) {
    assert.deepEqual(Object.keys(spec).sort(), ["scrollIntoView", "selection", "userEvent"], "never an edit");
    assert.equal(spec.scrollIntoView, true);
    assert.equal(spec.userEvent, "select");
  }
});

test("each cursor follows its own line and the main cursor stays main", () => {
  const run = textKeymap();
  const text = `prose here\n${TASK}\n- [ ] a checkbox [k:: v]`;
  const box = 11 + TASK.length + 1;
  const view = fakeView(text, [3, [11 + 20, 11 + 14], box + 8], { main: 1 });
  assert.equal(run["Ctrl-e"](view), true);
  assert.deepEqual(heads(view), [10, 11 + 18, text.length]);
  assert.equal(view.state.selection.mainIndex, 1);
  assert.equal(view.transactions.length, 1);
  assert.equal(run["Ctrl-a"](view), true);
  assert.deepEqual(heads(view), [0, 11 + 12, box]);
});

test("Ctrl+A and Ctrl+E fall through everywhere else", () => {
  const run = textKeymap();
  const cases = [
    ["prose", "plain prose", {}],
    ["another checkbox", "- [ ] a checkbox [k:: v]", {}],
    ["Normal mode", TASK, { vim: { insertMode: false } }],
    ["Visual mode", TASK, { vim: { insertMode: false, visualMode: true } }],
    ["Replace mode", TASK, { overwrite: true }],
    ["composition", TASK, { composing: true }],
    ["an editor without Vim state", TASK, { vim: undefined }],
    ["Vim off", TASK, { vim: null }],
  ];
  for (const [name, text, options] of cases) {
    const view = fakeView(text, 3, options);
    if (name === "an editor without Vim state") view.cm = { state: {} };
    assert.equal(run["Ctrl-a"](view), false, name);
    assert.equal(run["Ctrl-e"](view), false, name);
    assert.deepEqual(view.transactions, [], name);
  }
  const plain = fakeView("- [ ] #task Fix it", 14);
  assert.equal(run["Ctrl-e"](plain), false, "nothing is skipped at the end");
  assert.equal(run["Ctrl-a"](plain), true);
});

test("the keymap needs every CodeMirror piece", () => {
  const whole = { keymap: { of: () => ({}) }, Prec: { high: (x) => x }, EditorSelection };
  assert.ok(cyclerTextKeymapBuild(whole));
  for (const name of Object.keys(whole)) assert.equal(cyclerTextKeymapBuild({ ...whole, [name]: null }), null, name);
});
