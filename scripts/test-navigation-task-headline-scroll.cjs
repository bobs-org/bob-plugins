"use strict";

require("./hermetic-bob-env.cjs");
const assert = require("node:assert/strict");
const Module = require("node:module");
const { test, beforeEach, afterEach } = require("node:test");
const { ModalStub } = require("./modal-harness.cjs");

class MarkdownView {
  constructor(editor, file, mode = "source") {
    this.editor = editor;
    this.file = file;
    this.mode = mode;
    this.states = [];
  }
  getMode() { return this.mode; }
}
class EditorView {}
EditorView.decorations = { from: () => null };
EditorView.scrollMargins = "scroll-margins";
EditorView.scrollIntoView = (pos, options) => ({ pos, ...options });

const originalLoad = Module._load;
const timers = [];
const frames = [];
const realSetTimeout = global.setTimeout;
const realClearTimeout = global.clearTimeout;
global.window = {
  requestAnimationFrame: (callback) => frames.push(callback),
  cancelAnimationFrame: (handle) => { frames[handle - 1] = null; },
};
Module._load = function load(request, parent, isMain) {
  if (request === "obsidian") {
    return { MarkdownView, Modal: ModalStub, Notice: class {}, Plugin: class {}, parseYaml: () => ({}) };
  }
  if (request === "@codemirror/view") {
    return { EditorView, Decoration: { none: {}, line: () => ({}), widget: () => ({}) }, WidgetType: class {} };
  }
  if (request === "@codemirror/state") {
    return {
      StateEffect: { define: () => ({ of: (value) => ({ value, is: () => false }) }) },
      StateField: { define: (spec) => spec },
      Prec: { highest: (extension) => extension },
    };
  }
  return originalLoad.call(this, request, parent, isMain);
};
const Plugin = require("../plugins/bob-navigation-hotkeys/main.js");
Module._load = originalLoad;
const { helpers } = Plugin;

const LINE = 20;
const PANE = 400;

class Classes extends Set {
  remove(name) { this.delete(name); }
}

// A pane with 20 px lines, `above` px of cards over the text, and `below` px of
// blank space under it.
class Pane {
  constructor(text, { height = PANE, below = PANE / 2, line = 0, margin = 0 } = {}) {
    this.text = text;
    this.height = height;
    this.below = below;
    this.above = 0;
    this.margin = margin;
    this.top = 0;
    this.scrolls = [];
    this.listeners = new Map();
    this.observers = new Set();
    this.cursor = { line, ch: 0 };
    this.cursorCalls = [];
    this.editorScrolls = [];
    const pane = this;
    this.sizer = {
      classList: new Classes(),
      vars: {},
      style: {
        setProperty: (name, value) => { pane.sizer.vars[name] = value; },
        removeProperty: (name) => { delete pane.sizer.vars[name]; },
      },
    };
    const win = {
      performance: { now: () => 100 },
      ResizeObserver: class {
        constructor(callback) { this.callback = callback; }
        observe() { pane.observers.add(this); }
        disconnect() { pane.observers.delete(this); }
      },
    };
    this.scrollDOM = {
      ownerDocument: { defaultView: win },
      get clientHeight() { return pane.height; },
      get scrollHeight() { return pane.above + pane.lines.length * LINE + pane.space; },
      get scrollTop() { return pane.top; },
      getBoundingClientRect: () => ({ top: 50, bottom: 50 + pane.height }),
      addEventListener: (name, callback) => pane.listeners.set(name, callback),
      removeEventListener: (name) => pane.listeners.delete(name),
      querySelector: (selector) => (selector === ".cm-sizer" ? pane.sizer : null),
    };
    this.editor = {
      cm: {
        scrollDOM: this.scrollDOM,
        dom: this.scrollDOM,
        state: this.makeState(),
        dispatch: ({ effects }) => {
          pane.scrolls.push(effects.y);
          const row = effects.pos / 1000;
          const wanted = effects.y === "start"
            ? pane.rowTop(row) - 5 - pane.margin
            : pane.rowTop(row) - pane.height / 2;
          pane.top = Math.max(0, Math.min(wanted, pane.maxTop));
        },
        coordsAtPos: (pos) => ({ top: 50 + pane.rowTop(pos / 1000) - pane.top }),
      },
      getValue: () => pane.text,
      getLine: (index) => pane.lines[index],
      getCursor: () => ({ ...pane.cursor }),
      setCursor: (at, ch) => {
        pane.cursor = typeof at === "object" ? { ...at } : { line: at, ch };
        pane.cursorCalls.push(pane.cursor);
      },
      scrollIntoView: (range) => pane.editorScrolls.push(range),
    };
  }
  makeState() {
    // One thousand positions per line keeps line and offset easy to convert.
    return {
      doc: { line: (number) => ({ from: (number - 1) * 1000, to: (number - 1) * 1000 + 500 }) },
      facet: () => [() => ({ top: this.margin })],
    };
  }
  get lines() { return this.text.split("\n"); }
  get space() {
    return this.sizer.classList.has("bob-nav-headline-room")
      ? parseInt(this.sizer.vars["--bob-nav-headline-room"], 10)
      : this.below;
  }
  get maxTop() { return Math.max(0, this.scrollDOM.scrollHeight - this.height); }
  rowTop(row) { return this.above + row * LINE; }
  offset(row) { return this.rowTop(row) - this.top; }
  send(name, timeStamp = 200) { this.listeners.get(name)?.({ timeStamp }); }
  resize(height) {
    this.height = height;
    for (const observer of [...this.observers]) observer.callback();
  }
  edit(text) {
    this.text = text;
    this.editor.cm.state = this.makeState();
  }
}

function setup(pane, mode) {
  const view = new MarkdownView(pane.editor, { path: "note.md" }, mode);
  const leaves = [{ view }];
  const plugin = new Plugin();
  const events = [];
  plugin.registerEvent = () => {};
  plugin.app = {
    workspace: {
      iterateAllLeaves: (callback) => leaves.forEach(callback),
      on: (name, callback) => events.push([name, callback]),
    },
  };
  return { plugin, view, leaves, events };
}

function runFrame() {
  for (const callback of frames.splice(0)) if (callback) callback();
}
function runTimers() {
  for (const timer of timers.splice(0).sort((a, b) => a.delay - b.delay)) {
    if (!timer.cleared) timer.callback();
  }
}

beforeEach(() => {
  frames.length = 0;
  timers.length = 0;
  global.setTimeout = (callback, delay) => {
    const timer = { callback, delay, cleared: false };
    timers.push(timer);
    return timer;
  };
  global.clearTimeout = (timer) => { if (timer) timer.cleared = true; };
});
afterEach(() => {
  global.setTimeout = realSetTimeout;
  global.clearTimeout = realClearTimeout;
  delete MarkdownView.prototype.setEphemeralState;
});

const LONG = Array.from({ length: 100 }, (_, index) => `- [ ] #task Row ${index}`);
const note = (changes = {}) => {
  const lines = [...LONG];
  for (const [line, text] of Object.entries(changes)) lines[line] = text;
  return lines.join("\n");
};

test("fit says whether the headline is aligned and whether the note needs room", () => {
  const at = (extra) => helpers.measureTaskHeadlineFit({
    lineTop: 55, viewTop: 50, marginTop: 0, scrollTop: 300, maxScrollTop: 900, ...extra,
  });
  assert.deepEqual(at(), { aligned: true, needsRoom: false });
  assert.deepEqual(at({ lineTop: 56 }), { aligned: true, needsRoom: false });
  assert.deepEqual(at({ lineTop: 57 }), { aligned: false, needsRoom: false });
  assert.deepEqual(at({ lineTop: 20 }), { aligned: false, needsRoom: false });
  assert.deepEqual(at({ lineTop: 95, marginTop: 40 }), { aligned: true, needsRoom: false });
  assert.deepEqual(at({ lineTop: 800 }), { aligned: false, needsRoom: true });
  // The top of the note cannot scroll any higher.
  assert.deepEqual(at({ lineTop: 51, scrollTop: 0 }), { aligned: true, needsRoom: false });
  assert.deepEqual(at({ lineTop: NaN }), { aligned: false, needsRoom: false });
});

test("open and closed tasks land at the top at once and keep the column", () => {
  for (const [line, text] of [[0, "- [ ] #task First"], [40, "- [ ] #task Open"], [40, "- [x] #task Closed"], [40, "  - [ ] #task Nested"]]) {
    const pane = new Pane(note({ [line]: text }));
    const { plugin } = setup(pane);
    assert.equal(helpers.landEditorOnLine(plugin, pane.editor, { line, ch: 4 }), true);
    assert.deepEqual(pane.cursorCalls, [{ line, ch: 4 }]);
    assert.deepEqual(pane.scrolls, ["start"], "one scroll, before any frame");
    assert.equal(pane.editorScrolls.length, 0, "never centered first");
    assert.equal(pane.offset(line), line === 0 ? 0 : 5);
    runFrame();
    runTimers();
    assert.deepEqual(pane.scrolls, ["start"], "an aligned headline is left alone");
    assert.equal(pane.listeners.size, 0);
  }
});

test("a floating header's scroll margin stays above the headline", () => {
  const pane = new Pane(note(), { margin: 40 });
  const { plugin } = setup(pane);
  helpers.landEditorOnLine(plugin, pane.editor, { line: 40 });
  runFrame();
  assert.deepEqual(pane.scrolls, ["start"]);
  assert.equal(pane.offset(40), 45);
});

test("other lines keep the centered landing", () => {
  const cases = {
    pomodoro: { 40: "- [ ] (**0900-0930**) — ALPHA" },
    requirement: { 40: "  - [ ] Requirement" },
    bank: { 40: "- [ ] 2026-12-01 $5.00 Shop ^bank-0123abcd" },
    heading: { 40: "## Tasks" },
    fence: { 39: "```", 41: "```" },
  };
  for (const [name, changes] of Object.entries(cases)) {
    const pane = new Pane(note(changes));
    const { plugin } = setup(pane);
    assert.equal(helpers.landEditorOnLine(plugin, pane.editor, { line: 40, ch: 0 }), true, name);
    assert.deepEqual(pane.scrolls, [], name);
    runFrame();
    runTimers();
    assert.deepEqual(pane.scrolls, ["center"], name);
  }
  const yaml = new Pane(["---", "- [ ] #task Not a task", "---", ...LONG].join("\n"));
  const { plugin } = setup(yaml);
  helpers.landEditorOnLine(plugin, yaml.editor, { line: 1 });
  runFrame();
  assert.deepEqual(yaml.scrolls, ["center"]);
});

test("a landing fails when the cursor cannot be set", () => {
  const pane = new Pane(note());
  const { plugin } = setup(pane);
  delete pane.editor.setCursor;
  assert.equal(helpers.landEditorOnLine(plugin, pane.editor, { line: 40 }), false);
  assert.deepEqual(pane.scrolls, []);
});

test("without CodeMirror the editor's own scroll is used", () => {
  const pane = new Pane(note());
  const { plugin } = setup(pane);
  pane.editor.cm = null;
  assert.equal(helpers.landEditorOnLine(plugin, pane.editor, { line: 40 }), true);
  assert.equal(pane.editorScrolls.length, 1);
});

test("re-checks scroll again only when a card moved the headline", () => {
  const pane = new Pane(note());
  const { plugin } = setup(pane);
  helpers.landEditorOnLine(plugin, pane.editor, { line: 40 });
  runFrame();
  assert.equal(pane.scrolls.length, 1);
  pane.above = 72;
  runTimers();
  assert.equal(pane.scrolls.length, 2);
  assert.equal(pane.offset(40), 5);
  assert.equal(plugin.taskHeadlineHolds.size, 0);
});

test("each stop condition ends the re-checks", () => {
  const stops = {
    key: ({ pane }) => pane.send("keydown"),
    wheel: ({ pane }) => pane.send("wheel"),
    touch: ({ pane }) => pane.send("touchstart"),
    click: ({ pane }) => pane.send("mousedown"),
    cursor: ({ pane }) => { pane.cursor = { line: 41, ch: 0 }; },
    edit: ({ pane }) => pane.edit(`${pane.text}\nmore`),
    file: ({ view }) => { view.file = { path: "other.md" }; },
    closed: ({ leaves }) => { leaves.length = 0; },
    unload: ({ plugin }) => plugin.restoreLinkLandingScrollHook(),
  };
  for (const [name, stop] of Object.entries(stops)) {
    const pane = new Pane(note());
    const context = { pane, ...setup(pane) };
    helpers.landEditorOnLine(context.plugin, pane.editor, { line: 40 });
    stop(context);
    pane.above = 72;
    const before = pane.top;
    runFrame();
    runTimers();
    assert.equal(pane.top, before, name);
    assert.deepEqual(pane.scrolls, ["start"], name);
    assert.equal(context.plugin.taskHeadlineHolds.size, 0, name);
    assert.equal(pane.listeners.size, 0, name);
  }
});

test("the key that made the jump does not end it", () => {
  const pane = new Pane(note());
  const { plugin } = setup(pane);
  helpers.landEditorOnLine(plugin, pane.editor, { line: 40 });
  pane.send("keydown", 90);
  pane.above = 72;
  runFrame();
  assert.equal(pane.offset(40), 5);
});

test("the last of two jumps before a frame wins, in either order", () => {
  const pomodoro = { 60: "- [ ] (**0900-0930**) — ALPHA" };
  let pane = new Pane(note(pomodoro));
  let { plugin } = setup(pane);
  helpers.landEditorOnLine(plugin, pane.editor, { line: 60 });
  helpers.landEditorOnLine(plugin, pane.editor, { line: 40 });
  runFrame();
  runTimers();
  assert.deepEqual(pane.scrolls, ["start"]);
  assert.equal(pane.offset(40), 5);

  pane = new Pane(note(pomodoro));
  ({ plugin } = setup(pane));
  helpers.landEditorOnLine(plugin, pane.editor, { line: 40 });
  helpers.landEditorOnLine(plugin, pane.editor, { line: 60 });
  runFrame();
  runTimers();
  assert.deepEqual(pane.scrolls, ["start", "center"]);
  assert.equal(pane.offset(60), PANE / 2);
});

test("a task jump leaves another editor's queued center alone", () => {
  const first = new Pane(note({ 60: "## Heading" }));
  const second = new Pane(note());
  const { plugin, leaves } = setup(first);
  leaves.push({ view: new MarkdownView(second.editor, { path: "second.md" }) });
  helpers.landEditorOnLine(plugin, first.editor, { line: 60 });
  helpers.landEditorOnLine(plugin, second.editor, { line: 40 });
  runFrame();
  assert.deepEqual(first.scrolls, ["center"]);
  assert.deepEqual(second.scrolls, ["start"]);
});

test("room is added only when a landing needs it", () => {
  const pane = new Pane(note());
  const { plugin, view, events } = setup(pane);
  MarkdownView.prototype.setEphemeralState = () => {};
  plugin.installLinkLandingScrollHook();
  const roomy = () => pane.sizer.classList.has("bob-nav-headline-room");

  helpers.landEditorOnLine(plugin, pane.editor, { line: 40 });
  runFrame();
  runTimers();
  assert.equal(roomy(), false);

  helpers.landEditorOnLine(plugin, pane.editor, { line: 99 });
  assert.equal(roomy(), true);
  assert.equal(pane.offset(99), 5);
  assert.equal(pane.sizer.vars["--bob-nav-headline-room"], "400px");
  assert.equal(pane.sizer.vars["--editor-bottom-space"], undefined);

  pane.resize(600);
  assert.equal(pane.sizer.vars["--bob-nav-headline-room"], "600px");
  pane.resize(0);
  assert.equal(pane.sizer.vars["--bob-nav-headline-room"], "600px", "a hidden tab keeps its room");
  pane.resize(400);

  events.forEach(([, callback]) => callback());
  assert.equal(roomy(), true, "same note");
  view.file = { path: "other.md" };
  events.find(([name]) => name === "file-open")[1]();
  assert.equal(roomy(), false);
  assert.deepEqual(pane.sizer.vars, {});
});

test("a landing in a reused tab keeps its own room, and unload clears it", () => {
  const pane = new Pane(note());
  const { plugin, view } = setup(pane);
  helpers.landEditorOnLine(plugin, pane.editor, { line: 99 });
  view.file = { path: "other.md" };
  helpers.landEditorOnLine(plugin, pane.editor, { line: 98 });
  helpers.pruneTaskHeadlines(plugin);
  assert.equal(pane.sizer.classList.has("bob-nav-headline-room"), true);
  assert.equal(pane.offset(98), 5);
  plugin.restoreLinkLandingScrollHook();
  assert.equal(pane.sizer.classList.has("bob-nav-headline-room"), false);
  assert.equal(pane.observers.size, 0);
});

test("a hidden tab aligns when it first shows", () => {
  const pane = new Pane(note(), { height: 0 });
  const { plugin } = setup(pane);
  helpers.landEditorOnLine(plugin, pane.editor, { line: 99 });
  runFrame();
  runTimers();
  assert.deepEqual(pane.scrolls, []);
  // Bob adds a line above while the tab is hidden; the cursor moves with it.
  pane.edit(`intro\n${pane.text}`);
  pane.cursor = { line: 100, ch: 0 };
  pane.resize(400);
  assert.equal(pane.offset(100), 5);
  runFrame();
  runTimers();
  assert.equal(plugin.taskHeadlineHolds.size, 0);
});

test("a hidden tab whose target is gone, or that is in Reading view, stays put", () => {
  const gone = new Pane(note(), { height: 0 });
  let { plugin } = setup(gone);
  helpers.landEditorOnLine(plugin, gone.editor, { line: 40 });
  gone.edit(note({ 40: "- [ ] #task Something else" }));
  gone.resize(400);
  assert.deepEqual(gone.scrolls, []);
  assert.equal(plugin.taskHeadlineHolds.size, 0);

  const reading = new Pane(note(), { height: 0 });
  ({ plugin } = setup(reading, "preview"));
  helpers.landEditorOnLine(plugin, reading.editor, { line: 40 });
  reading.resize(400);
  assert.deepEqual(reading.scrolls, []);
});

test("a landing that is hidden before it settles waits for the tab", () => {
  const pane = new Pane(note());
  const { plugin } = setup(pane);
  helpers.landEditorOnLine(plugin, pane.editor, { line: 40 });
  pane.height = 0;
  runFrame();
  assert.equal(plugin.taskHeadlineHolds.size, 1);
  pane.above = 72;
  pane.resize(400);
  assert.equal(pane.offset(40), 5);
});

function installOriginal(body = () => "result") {
  MarkdownView.prototype.setEphemeralState = function setEphemeralState(state, ...rest) {
    this.states.push([state, ...rest]);
    return body.call(this, state);
  };
  return MarkdownView.prototype.setEphemeralState;
}

test("a followed link lifts the task, reading the line Obsidian fills in", () => {
  // Obsidian resolves `#^block` to a line inside its own method.
  installOriginal((state) => { state.line = 40; return "result"; });
  const pane = new Pane(note(), { line: 40 });
  const { plugin, view } = setup(pane);
  plugin.installLinkLandingScrollHook();
  const state = { subpath: "#^x" };
  assert.equal(view.setEphemeralState(state, "extra"), "result");
  assert.deepEqual(view.states, [[state, "extra"]]);
  assert.deepEqual(pane.scrolls, ["start"]);
  assert.equal(pane.offset(40), 5);
});

test("a link cancels the center queued by an earlier Bob jump", () => {
  installOriginal();
  const pane = new Pane(note({ 60: "## Heading" }), { line: 40 });
  const { plugin, view } = setup(pane);
  plugin.installLinkLandingScrollHook();
  helpers.landEditorOnLine(plugin, pane.editor, { line: 60 });
  pane.cursor = { line: 40, ch: 0 };
  view.setEphemeralState({ line: 40 });
  runFrame();
  assert.deepEqual(pane.scrolls, ["start"]);
});

test("the hook leaves other states, lines, and views to Obsidian", () => {
  installOriginal();
  const pane = new Pane(note({ 60: "## Heading" }));
  const { plugin, view } = setup(pane);
  plugin.installLinkLandingScrollHook();
  view.setEphemeralState({ focus: true, scroll: 12, cursor: { from: { line: 40 }, to: { line: 40 } } });
  view.setEphemeralState({ line: 60 });
  view.setEphemeralState(undefined);
  view.mode = "preview";
  view.setEphemeralState({ line: 40 });
  assert.deepEqual(pane.scrolls, []);
  assert.equal(view.states.length, 4);
});

test("a scroll error keeps Obsidian's result, and Obsidian's error still throws", () => {
  installOriginal();
  const pane = new Pane(note());
  const { plugin, view } = setup(pane);
  plugin.installLinkLandingScrollHook();
  const warn = console.warn;
  const warnings = [];
  console.warn = (...args) => warnings.push(args);
  try {
    plugin.landLinkedTaskHeadline = () => { throw new Error("scroll"); };
    assert.equal(view.setEphemeralState({ line: 40 }), "result");
  } finally {
    console.warn = warn;
  }
  assert.equal(warnings.length, 1);
  plugin.restoreLinkLandingScrollHook();

  installOriginal(() => { throw new Error("obsidian"); });
  plugin.installLinkLandingScrollHook();
  assert.throws(() => view.setEphemeralState({ line: 40 }), /obsidian/);
});

test("unload restores the original, and a reload does not stack", () => {
  const original = installOriginal();
  const pane = new Pane(note(), { line: 40 });
  const { plugin, view } = setup(pane);
  for (let index = 0; index < 3; index += 1) {
    plugin.installLinkLandingScrollHook();
    assert.notEqual(MarkdownView.prototype.setEphemeralState, original);
    plugin.restoreLinkLandingScrollHook();
    assert.equal(MarkdownView.prototype.setEphemeralState, original);
  }

  // Another plugin wraps ours, then we unload and load again.
  plugin.installLinkLandingScrollHook();
  const ours = MarkdownView.prototype.setEphemeralState;
  const theirs = function setEphemeralState(...args) { return ours.apply(this, args); };
  MarkdownView.prototype.setEphemeralState = theirs;
  plugin.restoreLinkLandingScrollHook();
  assert.equal(MarkdownView.prototype.setEphemeralState, theirs);
  view.setEphemeralState({ line: 40 });
  assert.deepEqual(pane.scrolls, [], "the old wrapper does nothing");
  plugin.installLinkLandingScrollHook();
  view.setEphemeralState({ line: 40 });
  assert.deepEqual(pane.scrolls, ["start"], "one landing, not two");
});

test("an Obsidian without setEphemeralState is left alone", () => {
  const pane = new Pane(note());
  const { plugin } = setup(pane);
  const debug = console.debug;
  console.debug = () => {};
  try {
    plugin.installLinkLandingScrollHook();
  } finally {
    console.debug = debug;
  }
  assert.equal("setEphemeralState" in MarkdownView.prototype, false);
  plugin.restoreLinkLandingScrollHook();
});

// Every Bob jump below ends on row 40 of a pane that shows `note.md`.
function caller(changes = {}, file = "note.md") {
  const pane = new Pane(note(changes));
  const context = setup(pane);
  context.view.file = { path: file };
  context.plugin.getActiveMarkdownView = () => context.view;
  context.plugin.app.vault = { getAbstractFileByPath: (path) => ({ path }) };
  context.plugin.openMarkdownFileWithLeafReuse = async () => true;
  context.plugin.showGuardedUndoNotice = () => {};
  context.plugin.vimJumpHistory = helpers.createVimJumpHistory();
  return { pane, ...context };
}
const assertTop = (pane, cursor = { line: 40, ch: 0 }) => {
  assert.deepEqual(pane.cursor, cursor);
  assert.deepEqual(pane.scrolls, ["start"]);
  assert.equal(pane.offset(40), 5);
};

test("a landing in an open note lifts a task and centers a Pomodoro", () => {
  for (const [changes, scroll] of [[{}, "start"], [{ 40: "- [ ] (**0900-0930**) — ALPHA" }, "center"]]) {
    const { pane, plugin } = caller(changes);
    const setCursor = pane.editor.setCursor;
    const suppressed = [];
    pane.editor.setCursor = (...args) => {
      suppressed.push(plugin.vimJumpSuppressNativeMirror);
      setCursor(...args);
    };
    const anchor = { line: 40, ch: 3, text: pane.lines[40], resolve: () => ({ ok: true, line: 40, ch: 3 }) };
    assert.equal(plugin.jumpToActiveTaskMoveDestination("note.md", anchor, { suppressNativeMirror: true }), true);
    runFrame();
    assert.deepEqual(suppressed, [true]);
    assert.notEqual(plugin.vimJumpSuppressNativeMirror, true);
    assert.deepEqual(pane.cursor, { line: 40, ch: 3 });
    assert.deepEqual(pane.scrolls, [scroll]);
  }
});

test("a walk step in the same note lifts the task", async () => {
  const { pane, plugin } = caller();
  const result = await plugin.moveToWalkEntry({ path: "note.md" }, {
    isCurrent: () => true,
    resolveLine: () => ({ ok: true, line: 40, ch: 0 }),
  });
  assert.equal(result.ok, true);
  assertTop(pane);
});

test("Ctrl+Shift+J lifts the next open task", () => {
  const { pane, plugin } = caller();
  plugin.register = () => {};
  pane.cursor = { line: 39, ch: 0 };
  assert.equal(plugin.jumpToOpenObsidianTask(pane.editor, 1, 1), true);
  assertTop(pane);
});

test("a split lifts the new task in the same note and in another", async () => {
  const same = caller();
  const before = same.pane.text;
  const after = note({ 40: "- [ ] #task New" });
  same.plugin.taskSplitTodosHold = () => true;
  same.plugin.applyNavSettledEditorWrite = () => {
    same.pane.edit(after);
    return { applied: true, contents: after };
  };
  const plan = { files: { "note.md": after }, cursor: { path: "note.md", line: 41 }, moves: [] };
  assert.equal(same.plugin.applyTaskSplitSameNote(
    same.pane.editor, { path: "note.md" }, before, { line: 10, ch: 2 }, plan, "2026-12-30",
  ), true);
  assertTop(same.pane);
  assert.equal(same.plugin.vimJumpHistory.entries.length, 2);

  const other = caller();
  other.plugin.persistTaskSplitPostimages = async () => ({ ok: true, written: [], anchor: { line: 41 } });
  assert.equal(await other.plugin.applyTaskSplitCrossNote(
    {}, { path: "daily.md" }, "", { line: 10, ch: 2 },
    { files: { "note.md": after, "daily.md": "" }, cursor: { path: "note.md", line: 41 }, moves: [] }, {}, "2026-12-30",
  ), true);
  assertTop(other.pane);
  assert.equal(other.plugin.vimJumpHistory.entries.length, 2);
});

test("a requirement split lifts the new task in the same note and in another", async () => {
  for (const source of ["note.md", "daily.md"]) {
    const { pane, plugin } = caller();
    plugin.taskSplitCarryReq = async () => ({ ok: true, notice: "Split", restores: [], task: { path: "note.md", line: 41 } });
    assert.equal(await plugin.splitRequirementCarry(
      source === "note.md" ? pane.editor : {}, { path: source }, "- [ ] a", { line: 0, ch: 0 },
    ), true);
    assertTop(pane);
    assert.equal(plugin.vimJumpHistory.entries.length, 2);
  }
});

test("opening a linked task's picker lifts the task", async () => {
  const { pane, plugin } = caller();
  plugin.openBulletPropertyPicker = () => true;
  assert.equal(await plugin.openLinkedDependencyStage({ path: "note.md", line: 40 }), true);
  assertTop(pane);
});

test("a mention lifts its task but keeps the first occurrence's place", async () => {
  const open = async (line) => {
    const context = caller({ 41: "  - A child bullet with the mention" });
    context.plugin.app.workspace.activeLeaf = null;
    context.plugin.app.workspace.getLeaf = () => ({});
    context.plugin.app.workspace.openLinkText = async () => {
      // Obsidian lands on the task first.
      context.pane.cursor = { line: 40, ch: 0 };
      helpers.holdTaskHeadlineAtTop(context.plugin, context.pane.editor, 40);
    };
    context.plugin.findRelationEditOpenEditor = () => context.pane.editor;
    assert.equal(await context.plugin.openRelationMentionSource({
      path: "note.md", blockId: "x", mentionOccurrences: [{ line, ch: 7 }],
    }, "owner.md"), true);
    runFrame();
    return context.pane;
  };
  const onTask = await open(41);
  assert.deepEqual(onTask.cursor, { line: 40, ch: 7 });
  assert.equal(onTask.offset(40), 5);
  assert.equal(onTask.editorScrolls.length, 0);

  const onChild = await open(42);
  assert.deepEqual(onChild.cursor, { line: 41, ch: 7 });
  assert.deepEqual(onChild.scrolls, ["start"], "no re-check fights the child bullet");
  assert.equal(onChild.editorScrolls.length, 1);
});

test("an agent recipe that changed while opening lifts the task instead", async () => {
  const show = helpers.BulletPropertyPickerModal.prototype.showTaskCardAgentRecipe;
  const open = async (updated, blockId) => {
    const context = caller({ 40: "- [ ] #task Agent task ^agent" });
    context.plugin.ensureGoToTaskEditingLeaf = async () => {};
    const picker = {
      editor: {}, plugin: context.plugin, filePath: "daily.md",
      isLinkSession: () => true, taskCardAgentFile: (target) => target,
    };
    await show.call(picker, { target: { path: "note.md", blockId } }, {
      updated: updated || context.pane.text, cursor: { line: 42, ch: 2 },
    });
    return context.pane;
  };
  assertTop(await open("something older", "agent"));
  const recipe = await open(null, "agent");
  assert.deepEqual(recipe.cursor, { line: 42, ch: 2 });
  assert.deepEqual(recipe.scrolls, []);
  assert.equal(recipe.editorScrolls.length, 1);
});

test("a background note lifts its task when its tab first shows", async () => {
  for (const [changes, scrolls] of [[{}, []], [{ 40: "## Heading" }, ["center"]]]) {
    const { pane, plugin, view, leaves } = caller(changes);
    pane.height = 0;
    leaves[0].openFile = async () => {};
    view.file = { path: "note.md", extension: "md" };
    plugin.isMarkdownFile = () => true;
    plugin.findMarkdownLeafByPath = () => leaves[0];
    plugin.app.workspace.getLeavesOfType = () => leaves;
    assert.ok(await plugin.openBobOpenNotesEntry({}, { file: view.file, found: { line: 40 } }, 1));
    assert.deepEqual(pane.cursor, { line: 40, ch: 0 });
    assert.deepEqual(pane.scrolls, scrolls);
    pane.resize(400);
    assert.deepEqual(pane.scrolls, scrolls.length ? scrolls : ["start"]);
  }
});
