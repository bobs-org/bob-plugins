// REVIEW rows: which rows get `data-bob-review` in Live Preview, Reading view,
// and Tasks lists, and when the tag comes and goes. The editor half runs on real
// CodeMirror state; `obsidian-review-rows-e2e.cjs` checks the look itself.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const test = require("node:test");
const cmState = require("@codemirror/state");
const cmView = require("@codemirror/view");

const editorInfoField = cmState.StateField.define({ create: () => ({ file: { path: "work.md" } }), update: (value) => value });
const setLive = cmState.StateEffect.define();
const editorLivePreviewField = cmState.StateField.define({
  create: () => true,
  update: (value, transaction) => transaction.effects.reduce((live, effect) => (effect.is(setLive) ? effect.value : live), value),
});
const originalLoad = Module._load;
Module._load = function loadWithStubs(request, parent, isMain) {
  if (request === "obsidian") {
    return { Plugin: class {}, MarkdownRenderChild: class {}, normalizePath: (value) => value, editorInfoField, editorLivePreviewField };
  }
  if (request === "@codemirror/language") {
    // Lines between fences are code.
    return { syntaxTree: (state) => ({ resolveInner: (at) => {
      const before = state.doc.sliceString(0, at).split("\n").filter((line) => line.startsWith("```")).length;
      return { name: before % 2 ? "hmd-codeblock" : "Document", parent: null };
    } }) };
  }
  return originalLoad.call(this, request, parent, isMain);
};
const LedgerToolsPlugin = require("../plugins/bob-ledger-tools/main.js");
Module._load = originalLoad;

const link = (name) => `[[agents/2026/${name}|🤖 ${name}]]`;
const LINES = [
  `- [/] #task Back ${link("done")}`,
  `- [/] #task Moving ${link("busy")}`,
  `\t- [/] #task Child ${link("done")}`,
  `\t- a note about ${link("done")}`,
  `- [*] #task Next ${link("done")}`,
  "```",
  `- [/] #task In code ${link("done")}`,
  "```",
  `- [/] Not a task ${link("done")}`,
  `- [/] #task Asked ${link("asking")}`,
];

function makePlugin(states = { done: "review", busy: "running", asking: "needs_you" }) {
  const plugin = Object.create(LedgerToolsPlugin.prototype);
  const registered = { extensions: [], processors: [], cleanups: [] };
  const views = [];
  Object.assign(plugin, {
    registered, views, states,
    agentWalkConfig: { ok: true, folder: "agents", machines: null },
    agentWalkFactsByPath: new Map(),
    agentWalkGeneration: 0,
    frames: [],
    registerEditorExtension: (extension) => registered.extensions.push(extension),
    registerMarkdownPostProcessor: (run) => registered.processors.push(run),
    register: (cleanup) => registered.cleanups.push(cleanup),
    taskThemeRequestFrame(run) { this.frames.push(run); },
    tasks: LINES.filter((line) => line.includes("#task")).map((line) => ({
      originalMarkdown: line.trim(), path: "work.md", status: { symbol: line.match(/\[(.)\]/)[1] },
    })),
    app: {
      vault: { getAbstractFileByPath: (file) => (states[path.basename(file, ".md")] ? { path: file } : null) },
      metadataCache: { getFileCache: (file) => {
        const state = states[path.basename(file.path, ".md")];
        return state === "unindexed" ? null : { frontmatter: { agent: "a", run: "r", state, evidence: 1 } };
      } },
      workspace: { getLeavesOfType: () => views.map((cm) => ({ view: { editor: { cm } } })) },
      plugins: { plugins: { "obsidian-tasks-plugin": { getTasks: () => plugin.tasks, getState: () => "Warm" } } },
    },
  });
  plugin.setupReviewRows();
  // What an agent note's change does before the lane refreshes.
  plugin.change = (next) => {
    Object.assign(states, next);
    plugin.agentWalkGeneration += 1;
    plugin.refreshReviewRows();
  };
  return plugin;
}

// --- Live Preview ---

function openEditor(plugin, lines = LINES) {
  const view = {
    state: cmState.EditorState.create({ doc: lines.join("\n"), extensions: [editorInfoField, editorLivePreviewField] }),
    dispatched: 0,
    plugin: (extension) => (extension === plugin.reviewRowsPainter ? view.painter : null),
    get visibleRanges() { return [{ from: 0, to: view.state.doc.length }]; },
    dispatch(spec) {
      view.dispatched += 1;
      const transaction = view.state.update(spec);
      const startState = view.state;
      view.state = transaction.state;
      view.painter.update({
        view, state: view.state, startState, changes: transaction.changes, transactions: [transaction],
        docChanged: transaction.docChanged, selectionSet: Boolean(transaction.selection), viewportChanged: false,
      });
    },
    tagged() {
      const found = [];
      view.painter.decorations.between(0, view.state.doc.length, (from, to, value) => {
        assert.deepEqual([from, value.spec.attributes], [to, { "data-bob-review": "true" }]);
        found.push(view.state.doc.lineAt(from).number - 1);
      });
      return found;
    },
  };
  view.painter = plugin.reviewRowsPainter.create(view);
  plugin.views.push(view);
  return view;
}

test("Live Preview tags the `[/]` lines whose own agent waits", () => {
  const view = openEditor(makePlugin());
  assert.deepEqual(view.tagged(), [0, 2, 9]);
  view.dispatch({ effects: setLive.of(false) });
  assert.deepEqual(view.tagged(), [], "Source mode keeps its plain look");
  view.dispatch({ effects: setLive.of(true) });
  assert.deepEqual(view.tagged(), [0, 2, 9]);
});

test("an edit shows before it is saved, and moves the other rows along", () => {
  const view = openEditor(makePlugin());
  view.dispatch({ changes: { from: 3, to: 4, insert: "x" } });
  assert.deepEqual(view.tagged(), [2, 9]);
  view.dispatch({ changes: { from: 3, to: 4, insert: "/" } });
  assert.deepEqual(view.tagged(), [0, 2, 9]);
  view.dispatch({ changes: { from: 0, insert: "A new first line\n" } });
  assert.deepEqual(view.tagged(), [1, 3, 10]);
});

test("typing or removing a code fence changes the rows below it", () => {
  const view = openEditor(makePlugin());
  view.dispatch({ changes: { from: 0, insert: "```\n" } });
  // The new fence pairs with the next one, which frees the row that was code.
  assert.deepEqual(view.tagged(), [7]);
  view.dispatch({ changes: { from: 0, to: 4 } });
  assert.deepEqual(view.tagged(), [0, 2, 9]);
});

test("a return repaints an editor once, and an unrelated save not at all", () => {
  const plugin = makePlugin();
  const view = openEditor(plugin);
  plugin.change({});
  assert.equal(view.dispatched, 0);
  plugin.change({ busy: "failed" });
  assert.deepEqual([view.tagged(), view.dispatched], [[0, 1, 2, 9], 1]);
  plugin.change({ busy: "running" });
  assert.deepEqual([view.tagged(), view.dispatched], [[0, 2, 9], 2]);
});

test("a note that is still being indexed leaves its row alone until it is", () => {
  const plugin = makePlugin({ done: "unindexed", busy: "running", asking: "needs_you" });
  const view = openEditor(plugin);
  assert.deepEqual(view.tagged(), [9]);
  plugin.change({ done: "review" });
  assert.deepEqual(view.tagged(), [0, 2, 9]);
});

test("a config Bob refuses means no REVIEW rows", () => {
  const plugin = makePlugin();
  const view = openEditor(plugin);
  plugin.agentWalkConfig = { ok: false, message: "bad" };
  plugin.refreshReviewRows();
  assert.deepEqual(view.tagged(), []);
});

// --- Reading view and Tasks lists ---

// Just enough DOM for lists of links.
class El {
  constructor(tag, attributes = {}, children = []) {
    this.tag = tag;
    this.attributes = { ...attributes };
    this.children = children;
    for (const child of children) child.parent = this;
    this.classList = { contains: (name) => String(this.attributes.class || "").split(" ").includes(name) };
  }
  getAttribute(name) { return this.attributes[name] ?? null; }
  setAttribute(name, value) { this.attributes[name] = value; }
  removeAttribute(name) { delete this.attributes[name]; }
  closest(tag) { return this.tag === tag ? this : this.parent ? this.parent.closest(tag) : null; }
  querySelectorAll(selector) {
    assert.equal(selector, "a.internal-link");
    return this.children.flatMap((child) => [...(child.tag === "a" ? [child] : []), ...child.querySelectorAll(selector)]);
  }
}
const anchor = (name) => new El("a", { "data-href": `agents/2026/${name}` });
const item = (status, children) => new El("li", status === null ? {} : { "data-task": status }, children);
const list = (...items) => new El("ul", {}, items);
const isTagged = (...rows) => rows.map((row) => row.getAttribute("data-bob-review") === "true");
const render = (plugin, el, sourcePath = "work.md") => plugin.registered.processors[0](el, { sourcePath });

test("Reading view tags the item that owns the link, never its parent or a note", () => {
  const plugin = makePlugin();
  const child = item("/", [anchor("done")]);
  const note = item(null, [anchor("done")]);
  const parent = item("/", [anchor("busy"), list(child, note)]);
  const busyChild = item("/", [anchor("busy")]);
  const waiting = item("/", [anchor("asking"), list(busyChild)]);
  const next = item("*", [anchor("done")]);
  const section = new El("div", {}, [list(parent, waiting, next)]);
  render(plugin, section);
  assert.deepEqual(isTagged(parent, child, note, waiting, busyChild, next), [false, true, false, true, false, false]);
  plugin.change({ busy: "review", asking: "running" });
  assert.deepEqual(isTagged(parent, child, note, waiting, busyChild, next), [true, true, false, false, true, false]);
});

test("a rendered row needs a waiting task in its own note", () => {
  const plugin = makePlugin();
  const row = item("/", [anchor("done")]);
  render(plugin, new El("div", {}, [list(row)]), "other.md");
  assert.deepEqual(isTagged(row), [false]);
});

test("a rendered row catches up when its agent note finishes indexing without an event", () => {
  const plugin = makePlugin({ done: "unindexed", busy: "running", asking: "needs_you" });
  const row = item("/", [anchor("done")]);
  render(plugin, new El("div", {}, [list(row)]));
  assert.deepEqual(isTagged(row), [false]);
  plugin.states.done = "review";
  plugin.refreshReviewRows();
  assert.deepEqual(isTagged(row), [true]);
});

test("a Tasks list row waits until Tasks sets its status", () => {
  const plugin = makePlugin();
  // Tasks renders each description by itself, inside a row it is still building.
  const rows = ["/", "*"].map((status) => {
    const text = new El("span", {}, [anchor("done")]);
    const row = new El("li", { class: "task-list-item plugin-tasks-list-item" }, [text]);
    render(plugin, text);
    return { row, status };
  });
  assert.deepEqual(isTagged(...rows.map(({ row }) => row)), [false, false]);
  for (const { row, status } of rows) row.setAttribute("data-task", status);
  for (const run of plugin.frames.splice(0)) run();
  assert.deepEqual(isTagged(...rows.map(({ row }) => row)), [true, false]);
  assert.equal(plugin.frames.length, 0, "a finished row asks for no more frames");
});

test("unloading removes the rendered tags and stops pending work", () => {
  const plugin = makePlugin();
  const row = item("/", [anchor("done")]);
  const late = new El("li", { class: "plugin-tasks-list-item" }, [anchor("done")]);
  render(plugin, new El("div", {}, [list(row)]));
  render(plugin, late);
  assert.deepEqual(isTagged(row), [true]);
  for (const cleanup of plugin.registered.cleanups) cleanup();
  assert.deepEqual(isTagged(row), [false]);
  late.setAttribute("data-task", "/");
  for (const run of plugin.frames.splice(0)) run();
  plugin.change({});
  render(plugin, new El("div", {}, [list(row)]));
  assert.deepEqual(isTagged(row, late), [false, false]);
});

// --- Styles ---

test("the styles outrank the vault's snippet without !important, and stay on their own row", () => {
  const css = fs.readFileSync(path.join(__dirname, "../plugins/bob-ledger-tools/styles.css"), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "");
  const rules = [...css.matchAll(/([^{}]*\[data-bob-review\][^{}]*)\{([^{}]*)\}/g)];
  assert.ok(rules.length >= 3);
  for (const [, selectors, body] of rules) {
    assert.doesNotMatch(body, /!important/);
    for (const selector of selectors.split(",\n").map((value) => value.trim())) {
      // One attribute more than the snippet's `[data-task="/"]` selectors.
      assert.match(selector, /\[data-task="\/"\]\[data-bob-review\]/);
      if (selector.startsWith("li")) {
        assert.match(selector, /\[data-bob-review\](?: > (?::is\(ul, ol\)|(?:p > )?\.task-list-item-checkbox(?::checked::after)?))?$/);
      }
    }
  }
});
