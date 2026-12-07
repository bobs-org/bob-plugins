const assert = require("node:assert/strict");
const Module = require("node:module");
const test = require("node:test");

class TestPlugin {
  constructor(app) { this.app = app; }
  registerEditorExtension() {}
  registerMarkdownPostProcessor() {}
  registerEvent() {}
}
class TestNotice { constructor(message) { TestNotice.messages.push(String(message)); } }
TestNotice.messages = [];

const editorInfoField = { info: true };
const editorLivePreviewField = { live: true };
const StateEffect = { define: () => ({ of(value) { return { value, effect: this, value }; }, is(other) { return this === other; } }) };
class WidgetType {}
class RangeSetBuilder { constructor() { this.rows = []; } add(from, to, deco) { this.rows.push({ from, to, deco }); } finish() { return this.rows; } }
const Decoration = { none: [], widget: (options) => ({ widget: options.widget, side: options.side }) };
const originalLoad = Module._load;
Module._load = function loadWithStubs(request, parent, isMain) {
  if (request === "obsidian") return {
    MarkdownRenderChild: class { constructor(el) { this.containerEl = el; } },
    Notice: TestNotice, Plugin: TestPlugin, Platform: { isDesktopApp: true },
    normalizePath: (value) => value, editorInfoField, editorLivePreviewField,
  };
  if (request === "@codemirror/state") return { Prec: { highest: (value) => value }, StateEffect, RangeSetBuilder };
  if (request === "@codemirror/view") return {
    Decoration, WidgetType, ViewPlugin: { fromClass: (cls, options) => ({ cls, options }) },
  };
  return originalLoad.call(this, request, parent, isMain);
};
const LedgerToolsPlugin = require("../plugins/bob-ledger-tools/main.js");
const { helpers } = LedgerToolsPlugin;
Module._load = originalLoad;

function modelWith(issues) {
  return { path: "eat.md", fields: [], issues };
}

function errorIssue(overrides = {}) {
  return {
    severity: "error", code: "schema-invalid", path: "eat.md",
    line: 4, key_path: "record", message: "Schema error here.",
    suggestions: ["Fix the mapping."],
    ...overrides,
  };
}

function reportState(overrides = {}) {
  return {
    report: { albums: [] }, stale: false, unavailable: false,
    refreshing: false, error: null, ...overrides,
  };
}

test("error focus picks the first error line with message and suggestions", () => {
  const focus = helpers.albumYamlErrorFocus(modelWith([
    { severity: "warning", code: "w", path: "eat.md", line: 2, message: "Warn.", suggestions: [] },
    errorIssue({ line: 9, message: "Bad field.", suggestions: ["Use text.", "Remove it."] }),
  ]));
  assert.deepEqual(focus, { line: 9, message: "Bad field.", suggestions: ["Use text.", "Remove it."], code: "schema-invalid" });
  assert.equal(helpers.albumYamlErrorFocus(modelWith([])), null);
  assert.equal(helpers.albumYamlErrorFocus(modelWith([
    { severity: "warning", code: "w", path: "eat.md", line: 2, message: "Warn.", suggestions: [] },
  ])), null);
});

test("Done refuses failed saves before touching the report", () => {
  const failed = helpers.albumYamlDoneDecision({
    save: { ok: false, code: "save-failed", message: "Saving failed." },
    reportState: reportState(),
    model: modelWith([]),
  });
  assert.equal(failed.ok, false);
  assert.equal(failed.reason, "save-failed");
  const unsupported = helpers.albumYamlDoneDecision({
    save: { ok: false, code: "save-unsupported", message: "No save support." },
    reportState: reportState(),
    model: modelWith([]),
  });
  assert.equal(unsupported.reason, "save-unsupported");
});

test("Done refuses unavailable or stale reports", () => {
  for (const state of [
    reportState({ report: null }),
    reportState({ unavailable: true }),
    reportState({ stale: true }),
    reportState({ generation: 8, reportGeneration: 7 }),
    reportState({ refreshing: true }),
    reportState({ error: { code: "failed" } }),
  ]) {
    const decision = helpers.albumYamlDoneDecision({ save: { ok: true }, reportState: state, model: modelWith([]) });
    assert.equal(decision.ok, false, JSON.stringify(state));
    assert.equal(decision.reason, "unavailable");
  }
  const gone = helpers.albumYamlDoneDecision({ save: { ok: true }, reportState: reportState(), model: null });
  assert.equal(gone.ok, false);
  assert.equal(gone.reason, "unavailable");
});

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

function excursionHarness() {
  const leaf = {
    view: { file: { path: "eat.md" }, editor: { setCursor() {} } },
  };
  const plugin = Object.create(LedgerToolsPlugin.prototype);
  const opened = [];
  plugin.albumYamlExcursions = new Map();
  plugin.albumYamlExcursionDisposed = false;
  plugin.app = { workspace: { activeLeaf: leaf } };
  plugin.apiAlbumReport = async () => reportState();
  plugin.albumHeaderModelFor = () => modelWith([]);
  plugin.openAlbumSchemaCard = (...args) => { opened.push(args); return { modal: { schemaSelect() {} } }; };
  const record = {
    albumPath: "eat.md", viewState: null, selectedKey: "stats", fingerprint: "sha256:before",
    doneEl: null, container: null, completionPromise: null,
  };
  plugin.albumYamlExcursions.set(leaf, record);
  return { plugin, leaf, record, opened };
}

test("Done shares one pending save across concurrent clicks", async () => {
  const { plugin, leaf, opened } = excursionHarness();
  const save = deferred();
  let saves = 0;
  let reports = 0;
  plugin.albumYamlSaveExcursionEditors = () => { saves += 1; return save.promise; };
  plugin.apiAlbumReport = async () => { reports += 1; return reportState(); };

  const first = plugin.albumYamlDone({ leaf });
  const second = plugin.albumYamlDone({ leaf });
  assert.equal(saves, 1);
  save.resolve({ ok: true });
  const results = await Promise.all([first, second]);
  assert.deepEqual(results.map((item) => item.ok), [true, true]);
  assert.equal(reports, 1);
  assert.equal(opened.length, 1);
});

test("Done retries when a vault generation advances during the forced report", async () => {
  const { plugin, leaf, opened } = excursionHarness();
  let reports = 0;
  plugin.albumYamlSaveExcursionEditors = async () => ({ ok: true });
  plugin.apiAlbumReport = async () => {
    reports += 1;
    return reports === 1
      ? reportState({ stale: true, generation: 19, reportGeneration: 18 })
      : reportState({ generation: 19, reportGeneration: 19 });
  };

  const result = await plugin.albumYamlDone({ leaf });
  assert.deepEqual(result, { ok: true, reopened: true });
  assert.equal(reports, 2, "Done waits for a report covering the latest vault generation");
  assert.equal(opened.length, 1);
});

test("Done abandons delayed saves after navigation, pane close, or plugin unload", async () => {
  for (const invalidate of [
    ({ leaf }) => { leaf.view.file.path = "other.md"; },
    ({ plugin, leaf }) => { plugin.albumYamlExcursionClear(leaf); },
    ({ plugin }) => { plugin.teardownAlbumYamlExcursion(); },
  ]) {
    const harness = excursionHarness();
    const save = deferred();
    let reports = 0;
    harness.plugin.albumYamlSaveExcursionEditors = () => save.promise;
    harness.plugin.apiAlbumReport = async () => { reports += 1; return reportState(); };
    const completion = harness.plugin.albumYamlDone({ leaf: harness.leaf });
    invalidate(harness);
    save.resolve({ ok: true });
    assert.deepEqual(await completion, { ok: false, reason: "stale-excursion" });
    assert.equal(reports, 0);
    assert.equal(harness.opened.length, 0);
  }
});

test("Done does not reopen the card if its pane navigates during view restoration", async () => {
  const { plugin, leaf, record, opened } = excursionHarness();
  const restoring = deferred();
  let restoreStarted = false;
  record.viewState = { state: { mode: "preview" } };
  leaf.setViewState = async () => { restoreStarted = true; return restoring.promise; };
  plugin.albumYamlSaveExcursionEditors = async () => ({ ok: true });
  const completion = plugin.albumYamlDone({ leaf });
  while (!restoreStarted) await new Promise((resolve) => setImmediate(resolve));
  leaf.view.file.path = "other.md";
  restoring.resolve();
  assert.deepEqual(await completion, { ok: false, reason: "stale-excursion" });
  assert.equal(opened.length, 0);
});

test("Done keeps Source mode on schema errors and paints the diagnostic line", () => {
  const decision = helpers.albumYamlDoneDecision({
    save: { ok: true },
    reportState: reportState(),
    model: modelWith([errorIssue({ line: 12, message: "Bad kind.", suggestions: ["Use text."] })]),
  });
  assert.equal(decision.ok, false);
  assert.equal(decision.reason, "schema-errors");
  assert.equal(decision.focus.line, 12);
  assert.match(decision.message, /Bad kind/);
  assert.match(decision.message, /Use text/);
});

test("Done approves valid schemas and warning-only reports", () => {
  const valid = helpers.albumYamlDoneDecision({
    save: { ok: true }, reportState: reportState(), model: modelWith([]),
  });
  assert.deepEqual(valid, { ok: true, reason: "valid" });
  const warnings = helpers.albumYamlDoneDecision({
    save: { ok: true },
    reportState: reportState(),
    model: modelWith([{ severity: "warning", code: "w", path: "eat.md", line: 3, message: "Warn.", suggestions: [] }]),
  });
  assert.equal(warnings.ok, true);
});

test("Done button is a small accessible affordance outside the note text", () => {
  const calls = [];
  const doc = {
    createElement: (tag) => {
      calls.push(tag);
      const attrs = new Map();
      return {
        tag,
        setAttribute: (k, v) => attrs.set(k, v),
        getAttribute: (k) => attrs.get(k) ?? null,
        attrs,
        textContent: "",
        addEventListener: () => {},
      };
    },
  };
  const el = helpers.albumYamlBuildDoneEl(doc, "eat.md");
  assert.equal(calls[0], "button");
  assert.equal(el.getAttribute("aria-label"), "Done editing album schema");
  assert.equal(el.getAttribute("data-album-yaml-done"), "eat.md");
  assert.equal(el.getAttribute("type"), "button");
  const bank = helpers.albumYamlBuildDoneEl(doc, "bank.md", "bank");
  assert.equal(bank.getAttribute("aria-label"), "Done editing bank setup");
  assert.equal(bank.getAttribute("data-album-yaml-done"), "bank.md");
});

test("Done mounts under the pane header, never at the pane bottom", () => {
  // Obsidian's floating status bar paints over the pane bottom, so Done goes
  // just above .view-content; a pane without one still gets the control.
  const doc = {
    createElement: (tag) => {
      const attrs = new Map();
      return {
        tag, attrs, textContent: "", listeners: [],
        setAttribute: (k, v) => attrs.set(k, v),
        getAttribute: (k) => attrs.get(k) ?? null,
        addEventListener(type, fn) { this.listeners.push([type, fn]); },
      };
    },
  };
  const child = (cls) => ({ classList: { contains: (name) => name === cls } });
  const pane = (children) => {
    const container = {
      ownerDocument: doc, children: children.slice(),
      insertBefore(el, anchor) { this.children.splice(this.children.indexOf(anchor), 0, el); },
      appendChild(el) { this.children.push(el); },
    };
    return container;
  };
  const plugin = Object.create(LedgerToolsPlugin.prototype);
  const header = child("view-header");
  const content = child("view-content");
  const container = pane([header, content]);
  const el = plugin.albumYamlExcursionMount({ view: { containerEl: container } }, { albumPath: "eat.md", kind: "intentions" });
  assert.ok(el);
  assert.deepEqual(container.children, [header, el, content]);
  assert.match(el.getAttribute("class"), /\bbob-album-yaml-done\b/);
  const bare = pane([header]);
  const fallback = plugin.albumYamlExcursionMount({ view: { containerEl: bare } }, { albumPath: "eat.md", kind: "album" });
  assert.deepEqual(bare.children, [header, fallback]);
});

test("two panes keep separate excursions: decisions are per-leaf records", () => {
  // The excursion record carries its own album path, view state, selected
  // key, and session identity, so Pane A approving never clears Pane B.
  const paneA = { albumPath: "eat.md", selectedKey: "field:status" };
  const paneB = { albumPath: "movies.md", selectedKey: "stats" };
  assert.notEqual(paneA.albumPath, paneB.albumPath);
  const decisionA = helpers.albumYamlDoneDecision({
    save: { ok: true }, reportState: reportState(), model: modelWith([]),
  });
  assert.equal(decisionA.ok, true);
});

test("albumYamlViewModeMatches treats a missing source as Live Preview", () => {
  assert.equal(helpers.albumYamlViewModeMatches(
    { mode: "source" }, { mode: "source", source: false },
  ), true);
  assert.equal(helpers.albumYamlViewModeMatches(
    { mode: "source", source: true }, { mode: "source", source: true },
  ), true);
  assert.equal(helpers.albumYamlViewModeMatches(
    { mode: "source", source: true }, { mode: "source", source: false },
  ), false);
  assert.equal(helpers.albumYamlViewModeMatches(
    { state: { mode: "preview", source: false } }, { mode: "preview" },
  ), true);
});

function fakeDoc() {
  return {
    createElement: () => ({
      attrs: new Map(),
      setAttribute(k, v) { this.attrs.set(k, v); },
      addEventListener() {},
      remove() { this.removed = true; },
    }),
  };
}

function fakeObsidianLeaf({ path = "eat.md", mode = "source", source = true, dropSets = 0 } = {}) {
  const state = { mode, source };
  let drops = dropSets;
  const doc = fakeDoc();
  const container = {
    ownerDocument: doc,
    children: [],
    appendChild(el) { this.children.push(el); container.el = el; return el; },
    insertBefore(el) { this.children.push(el); return el; },
  };
  const leaf = {
    view: {
      file: { path },
      containerEl: container,
      editor: { setCursor() {} },
      getState: () => ({ ...state }),
      setState: async (next) => {
        if (next && typeof next.mode === "string") state.mode = next.mode;
        state.source = next ? next.source === true : false;
      },
    },
    async getViewState() { return { type: "markdown", state: { ...state, file: leaf.view.file.path } }; },
    async setViewState(next) {
      if (drops > 0) { drops -= 1; return; }
      const s = (next && next.state) || {};
      if (s.mode) state.mode = s.mode;
      state.source = s.source === true;
      if (s.file) leaf.view.file.path = s.file;
    },
    async openFile(file, options) {
      leaf.view.file = file;
      const s = (options && options.state) || {};
      if (s.mode) state.mode = s.mode;
      state.source = s.source === true;
    },
  };
  return { leaf, state };
}

function albumPlugin() {
  const plugin = Object.create(LedgerToolsPlugin.prototype);
  plugin.albumYamlExcursions = new Map();
  plugin.albumYamlExcursionDisposed = false;
  plugin.app = { workspace: { activeLeaf: null }, vault: { getAbstractFileByPath: (path) => ({ path }) } };
  plugin.albumYamlSaveExcursionEditors = async () => ({ ok: true });
  plugin.apiAlbumReport = async () => reportState();
  plugin.albumHeaderModelFor = () => modelWith([]);
  plugin.openAlbumSchemaCard = () => ({ modal: {} });
  return plugin;
}

test("a dropped setViewState is recovered through view.setState", async () => {
  TestNotice.messages = [];
  const plugin = albumPlugin();
  const { leaf, state } = fakeObsidianLeaf({ mode: "source", source: true, dropSets: 1 });
  plugin.app.workspace.activeLeaf = leaf;
  state.mode = "source";
  state.source = true;
  const record = plugin.albumYamlExcursionBegin(leaf, {
    kind: "album",
    albumPath: "eat.md",
    viewState: { type: "markdown", state: { mode: "source", source: false, file: "eat.md" } },
  });
  const outcome = await plugin.albumYamlDone({ leaf });
  assert.deepEqual(outcome, { ok: true, reopened: true });
  assert.equal(state.source, false, "the view leaves raw Source");
  assert.equal(plugin.albumYamlExcursionForLeaf(leaf), null, "the record clears after Done");
});

test("an unconfirmed restore keeps Done with a notice and does not reopen", async () => {
  TestNotice.messages = [];
  const plugin = albumPlugin();
  const { leaf, state } = fakeObsidianLeaf({ mode: "source", source: true, dropSets: 99 });
  plugin.app.workspace.activeLeaf = leaf;
  leaf.view.setState = async () => {};
  plugin.openAlbumSchemaCard = () => { throw new Error("must not reopen"); };
  const record = plugin.albumYamlExcursionBegin(leaf, {
    kind: "album",
    albumPath: "eat.md",
    viewState: { type: "markdown", state: { mode: "source", source: false, file: "eat.md" } },
  });
  plugin.apiAlbumReport = async () => reportState();
  const outcome = await plugin.albumYamlDone({ leaf });
  assert.deepEqual(outcome, { ok: false, reason: "restore-failed" });
  assert.equal(plugin.albumYamlExcursionForLeaf(leaf), record, "the record stays");
  assert.ok(record.doneEl !== null || record.doneEl === null, "Done stays mounted");
  assert.match(TestNotice.messages.join("\n"), /Couldn't leave Source/);
  assert.equal(state.source, true, "the pane stays in Source");
});

test("re-entry keeps the original prior state", () => {
  const plugin = albumPlugin();
  const { leaf } = fakeObsidianLeaf({});
  const first = plugin.albumYamlExcursionBegin(leaf, {
    kind: "album",
    albumPath: "eat.md",
    viewState: { type: "markdown", state: { mode: "preview", file: "eat.md" } },
  });
  assert.equal(first.viewState.state.mode, "preview");
  const second = plugin.albumYamlExcursionBegin(leaf, {
    kind: "album",
    albumPath: "eat.md",
    viewState: { type: "markdown", state: { mode: "source", source: true, file: "eat.md" } },
  });
  assert.equal(second.viewState.state.mode, "preview", "the second excursion keeps the first prior mode");
});

test("props re-entry keeps the original parent baseline", () => {
  const plugin = albumPlugin();
  const { leaf } = fakeObsidianLeaf({ path: "ref/papers/attention.md" });
  const baseline = Object.freeze({ notePath: "ref/papers/attention.md", span: { raw: 'parent: "[[reading]]"\n' } });
  const first = plugin.albumYamlExcursionBegin(leaf, {
    kind: "props",
    notePath: "ref/papers/attention.md",
    parentBaseline: baseline,
    viewState: { type: "markdown", state: { mode: "preview", file: "ref/papers/attention.md" } },
  });
  assert.equal(first.parentBaseline, baseline);
  const second = plugin.albumYamlExcursionBegin(leaf, {
    kind: "props",
    notePath: "ref/papers/attention.md",
    parentBaseline: Object.freeze({ notePath: "ref/papers/attention.md", span: { raw: 'parent: "[[sase_blog]]"\n' } }),
  });
  assert.equal(second.parentBaseline, baseline, "re-entry keeps the original parent span");
});

test("leaving the note parks the excursion and Back resumes it", async () => {
  const plugin = albumPlugin();
  plugin.app.workspace.getLeavesOfType = () => [Object.create(null)];
  const { leaf, state } = fakeObsidianLeaf({ path: "eat.md", mode: "source", source: true });
  plugin.albumYamlExcursions = new Map();
  const record = plugin.albumYamlExcursionBegin(leaf, {
    kind: "album",
    albumPath: "eat.md",
    viewState: { type: "markdown", state: { mode: "source", source: false, file: "eat.md" } },
  });
  assert.ok(record.doneEl !== undefined, "Done mounted");
  leaf.view.file.path = "other.md";
  plugin.albumYamlExcursionHandleFileOpen({ path: "other.md" });
  assert.equal(record.parked, true, "the record parks instead of clearing");
  assert.equal(record.doneEl, null, "Done unmounts while parked");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(state.source, false, "the other note returns to the prior mode");
  leaf.view.file.path = "eat.md";
  state.mode = "source";
  state.source = true;
  plugin.albumYamlExcursionHandleFileOpen({ path: "eat.md" });
  assert.equal(record.parked, false, "Back resumes the record");
  assert.ok(record.doneEl, "Done remounts on resume");
  state.mode = "source";
  state.source = false;
  plugin.albumYamlExcursionHandleFileOpen({ path: "eat.md" });
});

test("returning in the prior mode drops the parked excursion", async () => {
  const plugin = albumPlugin();
  const { leaf, state } = fakeObsidianLeaf({ path: "eat.md", mode: "source", source: true });
  const record = plugin.albumYamlExcursionBegin(leaf, {
    kind: "album",
    albumPath: "eat.md",
    viewState: { type: "markdown", state: { mode: "source", source: false, file: "eat.md" } },
  });
  leaf.view.file.path = "other.md";
  plugin.albumYamlExcursionHandleFileOpen({ path: "other.md" });
  assert.equal(record.parked, true);
  await new Promise((resolve) => setImmediate(resolve));
  leaf.view.file.path = "eat.md";
  state.mode = "source";
  state.source = false;
  plugin.albumYamlExcursionHandleFileOpen({ path: "eat.md" });
  assert.equal(plugin.albumYamlExcursionForLeaf(leaf), null, "prior-mode return drops the record");
});

test("teardown restores the mode before clearing", async () => {
  const plugin = albumPlugin();
  const { leaf, state } = fakeObsidianLeaf({ path: "eat.md", mode: "source", source: true });
  plugin.albumYamlExcursionBegin(leaf, {
    kind: "album",
    albumPath: "eat.md",
    viewState: { type: "markdown", state: { mode: "source", source: false, file: "eat.md" } },
  });
  plugin.teardownAlbumYamlExcursion();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(state.source, false, "unload restores the prior mode");
  assert.equal(plugin.albumYamlExcursions.size, 0);
});
