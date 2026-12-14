const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");

class TestMarkdownView {}
class TestPlugin { constructor(app) { this.app = app; } }
class TestElement {
  constructor(tagName = "div") {
    this.tagName = tagName;
    this.children = [];
    this.listeners = new Map();
    this.parentElement = null;
    this.value = "";
    this.textContent = "";
    this.disabled = false;
    this.selectionStart = 0;
    this.selectionEnd = 0;
  }
  createEl(tagName, options = {}) {
    const child = new TestElement(tagName);
    child.parentElement = this;
    if (options.text !== undefined) child.textContent = String(options.text);
    if (options.value !== undefined) child.value = String(options.value);
    for (const [key, value] of Object.entries(options)) {
      if (!["text", "value"].includes(key)) child[key] = value;
    }
    this.children.push(child);
    return child;
  }
  createDiv(options = {}) { return this.createEl("div", options); }
  appendText(text) { this.textContent += String(text); }
  empty() { this.children = []; this.textContent = ""; }
  addEventListener(type, callback) {
    const callbacks = this.listeners.get(type) || [];
    callbacks.push(callback);
    this.listeners.set(type, callbacks);
  }
  dispatch(type, event = {}) {
    const payload = { ...event, target: this };
    for (const callback of this.listeners.get(type) || []) callback(payload);
  }
  focus() { TestElement.activeElement = this; }
  setSelectionRange(start, end) { this.selectionStart = start; this.selectionEnd = end; }
}
class TestModal {
  constructor(app) {
    this.app = app;
    this.contentEl = new TestElement("div");
    this.scope = { register: (...args) => { this.registeredKeys = this.registeredKeys || []; this.registeredKeys.push(args); } };
  }
  open() { this.onOpen(); return this; }
  close() { this.closed = true; this.onClose(); }
}
class TestPluginSettingTab { constructor(app, plugin) { this.app = app; this.plugin = plugin; } }
class TestSetting {}

const userEvent = Symbol("userEvent");
const userEventAnnotation = {
  of: (value) => ({ key: userEvent, value }),
  key: userEvent,
};
const originalLoad = Module._load;
Module._load = function loadWithArticleStubs(request, parent, isMain) {
  if (request === "obsidian") {
    return {
      MarkdownView: TestMarkdownView,
      Modal: TestModal,
      Notice: class TestNotice {},
      Plugin: TestPlugin,
      PluginSettingTab: TestPluginSettingTab,
      Setting: TestSetting,
    };
  }
  if (request === "@codemirror/state") {
    return { Transaction: { userEvent: userEventAnnotation } };
  }
  if (request === "@codemirror/view") {
    return { EditorView: { updateListener: { of: (callback) => ({ callback }) } } };
  }
  return originalLoad.call(this, request, parent, isMain);
};

const BobArticlesPlugin = require("../plugins/bob-articles/main.js");
Module._load = originalLoad;
const helpers = BobArticlesPlugin.helpers;

function findElement(root, predicate) {
  if (predicate(root)) return root;
  for (const child of root.children || []) {
    const found = findElement(child, predicate);
    if (found) return found;
  }
  return null;
}

function elementText(root) {
  return [root.textContent || "", ...(root.children || []).map(elementText)].join(" ");
}

function articlePlan(overrides = {}) {
  return {
    schema_version: 1,
    notes: [{
      path: "article.md",
      status: "changed",
      reason: null,
      sha256: "abc",
      edits: [{ line: 1, delete: 1, insert: ["# 1. Article"] }],
      changes: {},
      replaced: [],
      notice: "Article formatted · 1 section numbered",
      findings: [],
      outline: {},
      inbound: [],
      ...overrides,
    }],
    summary: { articles: 1, changed: 1, unchanged: 0, skipped: 0, errors: 0 },
  };
}

function outlineFixture({ editorText = "saved prose", cachedText = "saved prose", runPlan = null,
  frontmatter = { type: "[[prose]]" } } = {}) {
  const file = { path: "outline.md" };
  const view = { file, editor: { getValue: () => editorText } };
  const calls = [];
  let cachedReads = 0;
  const app = {
    metadataCache: { getFileCache: () => ({ frontmatter }) },
    vault: { cachedRead: async () => { cachedReads += 1; return cachedText; } },
    workspace: { getLeavesOfType: () => [{ view }] },
  };
  const plugin = new BobArticlesPlugin(app, {});
  plugin.articleSetupProseApi();
  plugin.articleRunPlan = async (...args) => {
    calls.push(args);
    return runPlan ? runPlan(args, calls.length) : { ok: true, plan: articlePlan({ status: "unchanged", edits: [] }).notes[0] };
  };
  return { plugin, file, view, calls, cachedReads: () => cachedReads };
}

test("api.prose v1 returns frozen copies, notifies subscribers, and forgets cached plans", () => {
  const plugin = new BobArticlesPlugin({}, {});
  plugin.articleSetupProseApi();
  const api = plugin.api.prose;
  assert.equal(api.version, 1);
  assert.equal(api.snapshot("article.md"), null);

  const notices = [];
  const unsubscribe = api.subscribe((path) => notices.push(path));
  let spawnCalls = 0;
  plugin.articleRunPlan = () => { spawnCalls += 1; };
  const outline = {
    numbering: false,
    words: 1234,
    sections: [{ line: 2, depth: 1, title: "Start", stub: true }],
    snapshots: {
      live: { changed: true, words_delta: -2 },
      versions: [{ id: "article_2026-12-13_2012--abc123", ordinal: 1, captured: "2026-12-13T20:12-0400", words: 1236, words_delta: null, text: "kept", readings: [] }],
    },
  };
  const findings = [{ code: "deep-section", severity: "info", line: 4, message: "Too deep" }];
  assert.equal(plugin.articleRememberPlan("article.md", {
    status: "changed", outline, findings, reason: null,
  }), true);
  const snapshot = api.snapshot("article.md");
  assert.equal(snapshot.status, "ready");
  assert.equal(snapshot.numbering, false);
  assert.deepEqual(snapshot.outline, outline);
  assert.deepEqual(snapshot.snapshots, outline.snapshots);
  assert.deepEqual(snapshot.findings, findings);
  assert.equal(Object.isFrozen(snapshot), true);
  assert.equal(Object.isFrozen(snapshot.outline.sections), true);
  assert.equal(Object.isFrozen(snapshot.snapshots), true);
  assert.equal(Object.isFrozen(snapshot.snapshots.versions[0]), true);
  assert.equal(Object.isFrozen(snapshot.findings[0]), true);
  outline.sections[0].title = "mutated";
  findings[0].message = "mutated";
  assert.equal(snapshot.outline.sections[0].title, "Start");
  assert.equal(snapshot.snapshots.versions[0].id, "article_2026-12-13_2012--abc123");
  assert.equal(snapshot.findings[0].message, "Too deep");
  assert.equal(api.snapshot("article.md"), snapshot);
  assert.deepEqual(notices, ["article.md"]);
  assert.equal(spawnCalls, 0);

  plugin.articleForgetPlan("article.md");
  assert.equal(api.snapshot("article.md"), null);
  assert.deepEqual(notices, ["article.md", "article.md"]);
  unsubscribe();
  plugin.articleRememberPlan("article.md", { status: "unchanged", outline: { words: 1, sections: [] }, findings: [] });
  assert.deepEqual(notices, ["article.md", "article.md"]);
});

test("api.prose exposes Bob's verified saved-text reader", async () => {
  const plugin = new BobArticlesPlugin({}, {});
  plugin.articleSetupProseApi();
  const calls = [];
  plugin.articlePrintSnapshot = async (...args) => {
    calls.push(args);
    return { ok: true, text: "# Exact\r\n\r\nSaved bytes.\r\n" };
  };
  const result = await plugin.api.prose.printSnapshot("post.md", "post_2026-12-13_2012--abc123");
  assert.deepEqual(calls, [["post.md", "post_2026-12-13_2012--abc123"]]);
  assert.deepEqual(result, { ok: true, text: "# Exact\r\n\r\nSaved bytes.\r\n" });
});

test("api.prose.diffSnapshot sends stdin for Changes since and versions for Changes in", async () => {
  const plugin = new BobArticlesPlugin({}, {});
  plugin.articleSetupProseApi();
  const calls = [];
  plugin.articleDiffSnapshot = async (...args) => {
    calls.push(args);
    return { ok: true, report: { command: "prose.diff" } };
  };
  const since = await plugin.api.prose.diffSnapshot("post.md", { from: "v2", stdin: "unsaved words" });
  const inside = await plugin.api.prose.diffSnapshot("post.md", { from: "v1", to: "v2" });
  assert.deepEqual(calls, [
    ["post.md", { from: "v2", stdin: "unsaved words" }],
    ["post.md", { from: "v1", to: "v2" }],
  ]);
  assert.equal(since.ok, true);
  assert.equal(inside.ok, true);
});

test("articleDecodeDiff accepts prose_diff_v1 reports and typed refusals", () => {
  const report = {
    schema_version: 1,
    command: "prose.diff",
    capabilities: ["prose_diff_v1"],
    sections: [{ state: "changed", title: "Memory", words: { inserted: 1, deleted: 1 }, runs: [] }],
    unchanged: ["Opening"],
  };
  assert.deepEqual(helpers.articleDecodeDiff(JSON.stringify(report), { exitCode: 0 }), { ok: true, report });
  const refused = helpers.articleDecodeDiff(JSON.stringify({
    schema_version: 1,
    command: "prose.diff",
    capabilities: ["prose_diff_v1"],
    error: { code: "text-unavailable", message: "v1 cannot be compared (text not kept)" },
  }), { exitCode: 2 });
  assert.equal(refused.ok, false);
  assert.equal(refused.code, "text-unavailable");
  assert.match(refused.message, /text not kept/);
});

test("articleDiffSnapshot refuses a missing version and stdin combined with to", async () => {
  const plugin = new BobArticlesPlugin({}, {});
  plugin.settings = {};
  const missing = await plugin.articleDiffSnapshot("post.md", {});
  assert.equal(missing.ok, false);
  assert.equal(missing.code, "invalid-diff");
  const combined = await plugin.articleDiffSnapshot("post.md", { from: "v1", to: "v2", stdin: "live" });
  assert.equal(combined.ok, false);
  assert.equal(combined.code, "invalid-diff");
});

test("bob prose diff JSON decoding receives stdin and preserves the report", async () => {
  const report = {
    schema_version: 1,
    command: "prose.diff",
    capabilities: ["prose_diff_v1"],
    sections: [],
    unchanged: ["Body"],
  };
  const argsSeen = [];
  const stdinChunks = [];
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.stdin = {
    on() {},
    end(chunk) {
      stdinChunks.push(String(chunk));
      setImmediate(() => {
        child.stdout.emit("data", Buffer.from(JSON.stringify(report), "utf8"));
        child.emit("close", 0);
      });
    },
  };
  child.kill = () => {};
  const result = await helpers.articleSpawnBob(
    "bob",
    ["prose", "diff", "post.md", "v2", "-f", "json", "-s"],
    "unsaved 🧠\n",
    "/vault",
    {
      childProcess: { spawn(binary, args, options) { argsSeen.push([binary, args, options.env.BOB_DIR]); return child; } },
      decoder: helpers.articleDecodeDiff,
    },
  );
  assert.equal(result.ok, true);
  assert.equal(result.report.command, "prose.diff");
  assert.deepEqual(stdinChunks, ["unsaved 🧠\n"]);
  assert.deepEqual(argsSeen, [["bob", ["prose", "diff", "post.md", "v2", "-f", "json", "-s"], "/vault"]]);
});

test("Bob process decoding receives the exit status and preserves printed Markdown", async () => {
  const markdown = "# Exact\r\n\r\nSaved bytes: 🧠\r\n";
  const argsSeen = [];
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.stdin = { on() {}, end() { setImmediate(() => {
    child.stdout.emit("data", Buffer.from(markdown, "utf8"));
    child.emit("close", 0);
  }); } };
  child.kill = () => {};
  const result = await helpers.articleSpawnBob("bob", ["prose", "snapshots", "post.md", "--print", "v1"], "", "/vault", {
    childProcess: { spawn(binary, args, options) { argsSeen.push([binary, args, options.env.BOB_DIR]); return child; } },
    decoder: (stdout, outcome) => outcome.exitCode === 0
      ? { ok: true, text: stdout }
      : { ok: false, code: "snapshot-read-failed", message: outcome.stderr },
  });
  assert.equal(result.text, markdown);
  assert.deepEqual(argsSeen, [["bob", ["prose", "snapshots", "post.md", "--print", "v1"], "/vault"]]);
});

test("outline plans use the longer timeout and retry a transient failure before remembering ready", async () => {
  const fixture = outlineFixture({ runPlan: (_args, call) => call === 1
    ? ({ ok: false, code: "timeout", message: "timed out" })
    : ({ ok: true, plan: articlePlan({ status: "unchanged", edits: [] }).notes[0] }) });
  const delays = [];
  fixture.plugin.articleWaitOutlineRetry = async (_path, delay) => { delays.push(delay); return true; };
  await fixture.plugin.articleRefreshOutlineFromBuffer(fixture.file.path, fixture.view);
  assert.deepEqual(delays, [1000]);
  assert.equal(fixture.calls.length, 2);
  assert.deepEqual(fixture.calls.map((call) => call[3]), [
    { timeout: helpers.ARTICLE_BOB_OUTLINE_TIMEOUT_MS },
    { timeout: helpers.ARTICLE_BOB_OUTLINE_TIMEOUT_MS },
  ]);
  assert.equal(helpers.ARTICLE_BOB_OUTLINE_TIMEOUT_MS, 5000);
  assert.equal(helpers.ARTICLE_BOB_TIMEOUT_MS, 1500);
  assert.equal(fixture.plugin.api.prose.snapshot(fixture.file.path).status, "ready");
});

test("three transient outline failures settle as one frozen failed snapshot under show", async () => {
  const fixture = outlineFixture({ runPlan: () => ({ ok: false, code: "bad-json", message: "bob returned invalid JSON." }) });
  const delays = [];
  const notices = [];
  fixture.plugin.api.prose.subscribe((path) => notices.push(path));
  fixture.plugin.articleWaitOutlineRetry = async (_path, delay) => { delays.push(delay); return true; };
  await fixture.plugin.articleRefreshOutlineFromBuffer(fixture.file.path, fixture.view);
  const snapshot = fixture.plugin.api.prose.snapshot(fixture.file.path);
  assert.deepEqual(delays, [1000, 3000]);
  assert.equal(fixture.calls.length, 3);
  assert.equal(snapshot.status, "failed");
  assert.equal(snapshot.outline, null);
  assert.deepEqual(snapshot.findings, []);
  assert.deepEqual(snapshot.refusal, { code: "bad-json", message: "bob returned invalid JSON." });
  assert.equal(Object.isFrozen(snapshot), true);
  assert.equal(Object.isFrozen(snapshot.refusal), true);
  assert.deepEqual(notices, [fixture.file.path]);
});

test("a superseded outline request stops before another retry", async () => {
  const fixture = outlineFixture({ runPlan: () => ({ ok: false, code: "timeout", message: "timed out" }) });
  fixture.plugin.articleWaitOutlineRetry = async () => {
    fixture.plugin.articleBeginProseRequest(fixture.file.path);
    return false;
  };
  await fixture.plugin.articleRefreshOutlineFromBuffer(fixture.file.path, fixture.view);
  assert.equal(fixture.calls.length, 1);
  assert.equal(fixture.plugin.api.prose.snapshot(fixture.file.path), null);
});

test("outline planning reads saved file text for an empty editor and retries not-article from cache", async () => {
  const empty = outlineFixture({ editorText: "", cachedText: "saved prose" });
  await empty.plugin.articleRefreshOutlineFromBuffer(empty.file.path, empty.view);
  assert.equal(empty.calls[0][2], "saved prose");
  assert.equal(empty.cachedReads(), 1);

  const staleBuffer = outlineFixture({ editorText: "old tab buffer", cachedText: "saved prose", runPlan: (_args, call) => call === 1
    ? ({ ok: true, plan: { status: "skipped", reason: { code: "not-article", message: "not article" } } })
    : ({ ok: true, plan: articlePlan({ status: "unchanged", edits: [] }).notes[0] }) });
  await staleBuffer.plugin.articleRefreshOutlineFromBuffer(staleBuffer.file.path, staleBuffer.view);
  assert.deepEqual(staleBuffer.calls.map((call) => call[2]), ["old tab buffer", "saved prose"]);
  assert.equal(staleBuffer.plugin.api.prose.snapshot(staleBuffer.file.path).status, "ready");
});

test("section_numbers on a track page does not request a Prose outline or look", async () => {
  const fixture = outlineFixture({
    frontmatter: { type: "[[track]]", section_numbers: true },
  });
  await fixture.plugin.articleEnsureOutline({ file: fixture.file, view: fixture.view });
  assert.equal(fixture.calls.length, 0);
  assert.equal(fixture.plugin.articleOutlines?.has(fixture.file.path) || false, false);
  assert.equal(fixture.plugin.api.prose.snapshot(fixture.file.path), null);
});

test("a note whose type arrives after it opens asks for one plan", () => {
  let frontmatter = null;
  const file = { path: "blog.md" };
  const view = { file, editor: { getValue: () => "" } };
  const plugin = new BobArticlesPlugin({ metadataCache: { getFileCache: () => ({ frontmatter }) }, workspace: {} }, {});
  plugin.settings = {};
  plugin.articleActiveMarkdownView = () => view;
  plugin.articleRefreshStatusBar = () => {};
  const asked = [];
  plugin.articleRefreshOutlineFromBuffer = async (path) => { asked.push(path); };

  plugin.articleHandleActiveChange(true);
  plugin.articleHandleMetadataChange(file);
  assert.deepEqual(asked, [], "Obsidian has not read the type yet");

  frontmatter = { type: "[[prose]]" };
  plugin.articleHandleMetadataChange({ path: "other.md" });
  assert.deepEqual(asked, [], "another note's metadata says nothing about this one");
  plugin.articleHandleMetadataChange(file);
  plugin.articleHandleMetadataChange(file);
  assert.deepEqual(asked, ["blog.md"], "later saves do not ask again");
});

test("outline retries re-read edits and never retry permanent failures", async () => {
  const fixture = outlineFixture({ runPlan: (_args, call) => call === 1
    ? { ok: false, code: "stdin-error" }
    : { ok: true, plan: articlePlan().notes[0] } });
  fixture.plugin.articleWaitOutlineRetry = async () => {
    fixture.view.editor.getValue = () => "new unsaved prose";
    return true;
  };
  await fixture.plugin.articleRefreshOutlineFromBuffer(fixture.file.path, fixture.view);
  assert.deepEqual(fixture.calls.map((call) => call[2]), ["saved prose", "new unsaved prose"]);

  for (const code of ["bob-not-found", "schema-mismatch", "bad-shape", "output-too-large"]) {
    const permanent = outlineFixture({ runPlan: () => ({ ok: false, code, message: code }) });
    permanent.plugin.articleWaitOutlineRetry = () => assert.fail("permanent failures must not retry");
    await permanent.plugin.articleRefreshOutlineFromBuffer(permanent.file.path, permanent.view);
    assert.equal(permanent.calls.length, 1);
    assert.equal(permanent.plugin.api.prose.snapshot(permanent.file.path).refusal.code, code);
  }
});

test("an outline result arriving after cancellation cannot retry or publish", async () => {
  for (const cancel of ["unload", "supersede", "forget", "close", "change-type"]) {
    for (const result of [{ ok: false, code: "timeout" }, { ok: true, plan: articlePlan().notes[0] }]) {
      let finish;
      let started;
      const began = new Promise((resolve) => { started = resolve; });
      const fixture = outlineFixture({ runPlan: () => {
        started();
        return new Promise((resolve) => { finish = resolve; });
      } });
      const { plugin, file, view } = fixture;
      const notices = [];
      plugin.api.prose.subscribe((path) => notices.push(path));
      plugin.articleWaitOutlineRetry = () => assert.fail(`retry after ${cancel}`);
      const refreshing = plugin.articleRefreshOutlineFromBuffer(file.path, view);
      await began;
      if (cancel === "unload") plugin.articleDisposeProseApi();
      if (cancel === "forget") plugin.articleForgetPlan(file.path);
      if (cancel === "close") plugin.app.workspace.getLeavesOfType = () => [];
      if (cancel === "change-type") plugin.app.metadataCache.getFileCache = () => ({ frontmatter: { type: "[[project]]" } });
      if (cancel === "supersede") {
        const generation = plugin.articleBeginProseRequest(file.path);
        plugin.articleRememberPlan(file.path, { status: "unchanged", outline: { words: 42 } }, { requestGeneration: generation });
      }
      const before = plugin.articleProseSnapshots.get(file.path);
      const noticeCount = notices.length;
      finish(result);
      await refreshing;
      assert.equal(plugin.articleProseSnapshots.get(file.path), before, cancel);
      assert.equal(notices.length, noticeCount, cancel);
      assert.equal(fixture.calls.length, 1, cancel);
    }
  }
});

test("cached-text recovery stays within the three-attempt outline budget", async () => {
  const fixture = outlineFixture({ runPlan: (_args, call) => call < 3
    ? { ok: false, code: "timeout" }
    : { ok: true, plan: { status: "skipped", reason: { code: "not-article" } } } });
  fixture.plugin.articleWaitOutlineRetry = async () => true;
  await fixture.plugin.articleRefreshOutlineFromBuffer(fixture.file.path, fixture.view);
  assert.equal(fixture.calls.length, 3);
});

test("a late failure cannot replace a newer ready or refused snapshot", () => {
  for (const status of ["unchanged", "skipped"]) {
    const { plugin, file } = outlineFixture();
    const requestGeneration = plugin.articleBeginProseRequest(file.path);
    plugin.articleRememberPlan(file.path, { status, outline: null });
    const before = plugin.api.prose.snapshot(file.path);
    assert.equal(plugin.articleRememberFailedPlan(file.path, { code: "timeout" }, {
      requestGeneration, startingSnapshotGeneration: null,
    }), false);
    assert.equal(plugin.api.prose.snapshot(file.path), before);
  }
});

test("stale-hint completion cannot re-arm work after unload or supersession", async () => {
  for (const cancel of ["unload", "supersede"]) {
    const { plugin, file, view } = outlineFixture();
    plugin.articleLookState = helpers.articleCreateLookState();
    helpers.articleNoteStaleHintEdit(plugin.articleLookState, file.path);
    plugin.articleRunOutlineWithRetries = async () => {
      helpers.articleNoteStaleHintEdit(plugin.articleLookState, file.path);
      if (cancel === "unload") plugin.articleDisposeProseApi();
      else plugin.articleBeginProseRequest(file.path);
      return { stopped: true };
    };
    plugin.articleArmStaleHintTimer = () => assert.fail(`stale timer after ${cancel}`);
    plugin.articleEnsureOutline = () => assert.fail(`outline fallback after ${cancel}`);
    await plugin.articleFireStaleHint(file.path, view);
    assert.equal(plugin.articleLookState.inFlight.size, 0);
  }
});

test("a changed buffer re-arms the superseding stale hint instead of leaving no outline", async () => {
  for (const observedEdit of [false, true]) {
    const { plugin, file, view } = outlineFixture();
    plugin.articleLookState = helpers.articleCreateLookState();
    helpers.articleNoteStaleHintEdit(plugin.articleLookState, file.path);
    plugin.articleRunOutlineWithRetries = async () => {
      view.editor.getValue = () => "changed while Bob ran";
      if (observedEdit) helpers.articleNoteStaleHintEdit(plugin.articleLookState, file.path);
      return { result: { ok: true, plan: articlePlan().notes[0] }, view, text: "saved prose" };
    };
    let rearmed = 0;
    let refreshed = 0;
    plugin.articleArmStaleHintTimer = () => { rearmed += 1; };
    plugin.articleEnsureOutline = () => { refreshed += 1; };
    await plugin.articleFireStaleHint(file.path, view);
    assert.equal(rearmed, 1);
    assert.equal(refreshed, observedEdit ? 0 : 1);
    assert.equal(plugin.api.prose.snapshot(file.path), null);
  }
});

test("unload clears a pending outline retry timer", async () => {
  const fixture = outlineFixture();
  const pending = fixture.plugin.articleWaitOutlineRetry(fixture.file.path, 30000);
  fixture.plugin.articleDisposeProseApi();
  assert.equal(await pending, false);
  assert.equal(fixture.plugin.articleOutlineRetryTimers.size, 0);
});

test("forgetting a note clears its pending outline retry timer", async () => {
  const { plugin, file } = outlineFixture();
  const pending = plugin.articleWaitOutlineRetry(file.path, 30000);
  plugin.articleForgetPlan(file.path);
  assert.equal(await pending, false);
  assert.equal(plugin.articleOutlineRetryTimers.size, 0);
});

test("Bob Prose announces API changes after load and after removing the API on unload", async () => {
  const events = [];
  let plugin;
  const workspace = {
    on: () => ({}),
    trigger: (name) => events.push({ name, available: Boolean(plugin.api?.prose) }),
    getLeavesOfType: () => [],
    getActiveViewOfType: () => null,
  };
  const app = {
    workspace,
    metadataCache: { on: () => ({}), getFileCache: () => null },
    commands: { commands: {} },
    vault: {},
  };
  plugin = new BobArticlesPlugin(app, {});
  Object.assign(plugin, {
    loadData: async () => null,
    addSettingTab() {},
    addCommand() {},
    registerEvent() {},
    registerEditorExtension() {},
  });
  await plugin.onload();
  assert.deepEqual(events, [{ name: "bob-articles:prose-api-changed", available: true }]);
  await plugin.onunload();
  assert.deepEqual(events, [
    { name: "bob-articles:prose-api-changed", available: true },
    { name: "bob-articles:prose-api-changed", available: false },
  ]);
});

test("api.prose reports Bob refusals and rejects a late older plan", () => {
  const plugin = new BobArticlesPlugin({}, {});
  plugin.articleSetupProseApi();
  const oldRequest = plugin.articleBeginProseRequest("article.md");
  const newRequest = plugin.articleBeginProseRequest("article.md");
  assert.equal(plugin.articleRememberPlan("article.md", {
    status: "changed", outline: { numbering: true, words: 870, sections: [] }, findings: [],
  }, { requestGeneration: newRequest }), true);
  assert.equal(plugin.articleRememberPlan("article.md", {
    status: "changed", outline: { numbering: true, words: 200, sections: [] }, findings: [],
  }, { requestGeneration: oldRequest }), false);
  assert.equal(plugin.api.prose.snapshot("article.md").outline.words, 870);

  const refusalRequest = plugin.articleBeginProseRequest("refused.md");
  plugin.articleRememberPlan("refused.md", {
    status: "skipped",
    reason: { code: "holds-tasks", message: "Bob's refusal text." },
    findings: [{ severity: "warning", line: 5, message: "Move the task." }],
  }, { requestGeneration: refusalRequest });
  const refusal = plugin.api.prose.snapshot("refused.md");
  assert.equal(refusal.status, "refused");
  assert.deepEqual(refusal.refusal, { code: "holds-tasks", message: "Bob's refusal text." });
  assert.equal(refusal.outline, null);
  assert.equal(refusal.findings.length, 1);
});

test("article detection accepts scalar and list frontmatter values", () => {
  assert.equal(helpers.articleHasArticleType({ type: "[[article]]" }), true);
  assert.equal(helpers.articleHasArticleType({ type: ["project", "article"] }), true);
  assert.equal(helpers.articleHasArticleType({ type: "[[project]]" }), false);
  assert.equal(helpers.articleHasArticleType({ type: "[[track]]", section_numbers: true }), false);
});

test("prose detection accepts the canonical and legacy spellings, scalar, list, or mixed", () => {
  assert.equal(helpers.articleHasArticleType({ type: "[[prose]]" }), true);
  assert.equal(helpers.articleHasArticleType({ type: " [[Prose]] " }), true);
  assert.equal(helpers.articleHasArticleType({ type: ["[[prose]]"] }), true);
  assert.equal(helpers.articleHasArticleType({ type: ["[[prose]]", "[[article]]"] }), true);
  assert.equal(helpers.articleHasArticleType({ type: "prosey" }), false);
  assert.equal(helpers.articleHasArticleType({}), false);
  assert.deepEqual([...helpers.ARTICLE_PROSE_TYPE_NAMES], ["prose", "article"]);
});

test("bob resolution prefers its setting, then known install paths, then PATH", () => {
  assert.deepEqual(helpers.articleResolveBobPath("~/bin/bob", { home: "/home/b" }), {
    path: "/home/b/bin/bob",
    source: "config",
  });
  assert.deepEqual(helpers.articleResolveBobPath("", {
    home: "/home/b",
    existsSync: (path) => path === "/home/b/.local/bin/bob",
  }), { path: "/home/b/.local/bin/bob", source: "candidate" });
  assert.deepEqual(helpers.articleResolveBobPath("", { home: "/home/b", existsSync: () => false }), {
    path: "bob",
    source: "path",
  });
});

test("plan decoder accepts v1 and rejects a foreign schema version", () => {
  assert.equal(helpers.articleDecodePlan(JSON.stringify(articlePlan())).ok, true);
  assert.equal(helpers.articleDecodePlan(JSON.stringify({ schema_version: 2, notes: [] })).code, "schema-mismatch");
  assert.equal(helpers.articleDecodePlan("not json").code, "bad-json");
  assert.equal(helpers.articleDecodePlan(JSON.stringify({ schema_version: 1, notes: [] })).code, "bad-shape");
});

test("plan argv calls the canonical bob prose path", () => {
  assert.deepEqual(helpers.articlePlanArgs("format", "a.md"), ["prose", "format", "--stdin", "a.md", "-f", "json"]);
  assert.deepEqual(helpers.articlePlanArgs("adopt", "a.md"), ["prose", "adopt", "--stdin", "a.md", "-f", "json"]);
  assert.deepEqual(
    helpers.articlePlanArgs("format", "a.md", { sectionNumbers: "off" }),
    ["prose", "format", "--stdin", "a.md", "--section-numbers", "off", "-f", "json"],
  );
  assert.deepEqual(
    helpers.articlePlanArgs("format", "a.md", { sectionNumbers: "on" }),
    ["prose", "format", "--stdin", "a.md", "--section-numbers", "on", "-f", "json"],
  );
  assert.deepEqual(helpers.articlePlanArgs("format", "a.md", { sectionNumbers: "maybe" }),
    ["prose", "format", "--stdin", "a.md", "-f", "json"]);
  assert.deepEqual(helpers.articlePlanArgs("adopt", "a.md", { summary: "-a leading dash" }),
    ["prose", "adopt", "--stdin", "a.md", "--summary=-a leading dash", "-f", "json"]);
});

function proseConversion(overrides = {}) {
  return {
    schema_version: 1,
    contract: "prose-conversion",
    command: "extract",
    status: "preview",
    fingerprint: "sha256:before",
    summary: null,
    note: "host.md",
    section: { line: 4, end_line: 6, level: 2, title: "Intro" },
    target: { path: "host_intro.md", stem: "host_intro" },
    changes: [{ path: "host.md", action: "update", diff: "--- host.md\n" }],
    links: [],
    counts: { notes: 2, links: 0, layout: 1, replaced: 0 },
    findings: [],
    refusal: null,
    focus: { path: "host_intro.md", line: 11 },
    notice: "Extracted Intro into host_intro",
    commit: null,
    sync: { pre: "skipped", post: "skipped" },
    warnings: [],
    ...overrides,
  };
}

test("ProseConversion decoder validates its independent contract and response shape", () => {
  assert.equal(helpers.articleDecodeProseConversion(JSON.stringify(proseConversion())).ok, true);
  const oldPlan = proseConversion();
  delete oldPlan.summary;
  assert.equal(helpers.articleDecodeProseConversion(JSON.stringify(oldPlan)).ok, true);
  assert.equal(helpers.articleDecodeProseConversion(JSON.stringify(proseConversion({ schema_version: 2 }))).code, "schema-mismatch");
  assert.equal(helpers.articleDecodeProseConversion(JSON.stringify(proseConversion({ contract: "article-plan" }))).code, "contract-mismatch");
  assert.equal(helpers.articleDecodeProseConversion(JSON.stringify(proseConversion({ status: "unknown" }))).code, "bad-shape");
  assert.equal(helpers.articleDecodeProseConversion("not json").code, "bad-json");
});

test("prose conversion argv sends selectors, editable names, and expected fingerprints", () => {
  assert.deepEqual(helpers.articleProseConversionArgs("extract", "host.md", { line: 7 }),
    ["prose", "extract", "host.md", "-l", "7", "-f", "json"]);
  assert.deepEqual(helpers.articleProseConversionArgs("extract", "host.md", {
    line: 7, name: "new-name", write: true, expect: "sha256:before",
  }), ["prose", "extract", "host.md", "-l", "7", "-w", "-e", "sha256:before", "-n", "new-name", "-f", "json"]);
  assert.deepEqual(helpers.articleProseConversionArgs("extract", "host.md", {
    line: 7, name: "new-name", summary: "-first words",
  }), ["prose", "extract", "host.md", "-l", "7", "--summary=-first words", "-n", "new-name", "-f", "json"]);
  assert.deepEqual(helpers.articleProseConversionArgs("inline", "child.md", {
    write: true, expect: "sha256:before",
  }), ["prose", "inline", "child.md", "-w", "-e", "sha256:before", "-f", "json"]);
});

test("extract modal prefills the section summary and blocks blank confirmation", async () => {
  let previews = 0;
  const plugin = {
    articleRunProseConversion: async () => { previews += 1; return { ok: true, plan: proseConversion() }; },
    articleReportProseConversionFailure() {},
    articleConfirmProseConversion: async () => { throw new Error("blank summary must not confirm"); },
  };
  const modal = new helpers.BobProseConversionModal({}, plugin, null, {
    command: "extract",
    notePath: "host.md",
    line: 4,
    stem: "host_intro",
    plan: proseConversion({ summary: { text: "A short section dek", source: "section", line: 5 } }),
  }).open();
  assert.equal(modal.summaryInput.value, "A short section dek");
  assert.equal(findElement(modal.contentEl, (el) => el.cls === "bob-prose-conversion-caption").textContent,
    "From the section's summary");
  assert.equal(modal.confirmButton.disabled, false);

  modal.summaryInput.value = "  ";
  modal.summaryInput.dispatch("input");
  await modal.confirm();
  assert.equal(modal.confirmButton.disabled, true);
  assert.match(elementText(modal.statusEl), /Add a one-line summary to extract/);
  assert.equal(previews, 0);
  modal.close();
});

test("extract preview keeps both inputs, focus, caret, and typed summary across re-preview", async () => {
  const calls = [];
  const plugin = {
    articleRunProseConversion: async (_command, _path, options) => {
      calls.push(options);
      return { ok: true, plan: proseConversion({ summary: { text: options.summary, source: "option", line: null } }) };
    },
    articleReportProseConversionFailure() {},
    articleConfirmProseConversion: async (context) => {
      assert.equal(context.summary, "-updated summary");
      return true;
    },
  };
  const modal = new helpers.BobProseConversionModal({}, plugin, null, {
    command: "extract",
    notePath: "host.md",
    line: 4,
    stem: "host_intro",
    plan: proseConversion({ summary: { text: "A short section dek", source: "section", line: 5 } }),
  }).open();
  const summaryInput = modal.summaryInput;
  const stemInput = modal.stemInput;
  summaryInput.value = "-updated summary";
  summaryInput.setSelectionRange(3, 3);
  summaryInput.focus();
  summaryInput.dispatch("input");
  await new Promise((resolve) => setTimeout(resolve, 400));

  assert.equal(modal.summaryInput, summaryInput);
  assert.equal(modal.stemInput, stemInput);
  assert.equal(summaryInput.value, "-updated summary");
  assert.equal(summaryInput.selectionStart, 3);
  assert.equal(summaryInput.selectionEnd, 3);
  assert.equal(TestElement.activeElement, summaryInput);
  assert.equal(calls[0].summary, "-updated summary");
  const q = modal.registeredKeys.find((entry) => entry[1] === "q")[2];
  assert.equal(q({ target: summaryInput }), false);
  assert.equal(modal.closed, undefined);

  await modal.confirm();
  assert.equal(modal.closed, true);
});

test("extract confirm passes the current typed summary to bob", async () => {
  const calls = [];
  const plugin = new BobArticlesPlugin({ workspace: { getLeavesOfType: () => [] } }, {});
  plugin.articleRunProseConversion = async (_command, _path, options) => {
    calls.push(options);
    return { ok: true, plan: proseConversion({ status: "written", focus: null }) };
  };
  const context = {
    command: "extract", notePath: "host.md", line: 4, stem: "host_intro",
    summary: "Typed just before Enter", summarySupported: true, plan: proseConversion(),
  };
  assert.equal(await plugin.articleConfirmProseConversion(context, null), true);
  assert.equal(calls[0].summary, "Typed just before Enter");
  assert.equal(calls[0].expect, "sha256:before");
});

test("older extract preview has no summary field and prompts for the bob update once", () => {
  const notices = [];
  const contexts = [];
  const plugin = new BobArticlesPlugin({}, {});
  plugin.articleShowNotice = (message) => notices.push(message);
  plugin.articleShowProseConversion = (_view, context) => contexts.push(context);
  const oldPlan = proseConversion();
  delete oldPlan.summary;
  for (let i = 0; i < 2; i += 1) {
    plugin.articlePresentProseConversion({}, { command: "extract", notePath: "host.md" }, { ok: true, plan: oldPlan });
  }
  assert.deepEqual(notices, ["Update bob to add prose summaries"]);
  assert.equal(contexts[0].summarySupported, false);
  const modal = new helpers.BobProseConversionModal({}, plugin, null, contexts[0]).open();
  assert.equal(modal.summaryInput, null);
  assert.equal(modal.confirmButton.disabled, false);
  modal.close();
});

test("older adopt outline shows the summary update notice once and opens without a field", async () => {
  const notices = [];
  const plugin = new BobArticlesPlugin({}, {});
  plugin.articleShowNotice = (message) => notices.push(message);
  plugin.articleRunPlan = async () => ({
    ok: true,
    plan: { status: "changed", edits: [], inbound: [], findings: [], replaced: [], outline: {} },
  });
  const view = { file: { path: "plain.md" }, editor: { getValue: () => "plain text" } };
  await plugin.articleAdoptActive(view);
  await plugin.articleAdoptActive(view);
  assert.deepEqual(notices, ["Update bob to add prose summaries"]);
});

test("adopt modal previews the required summary and preserves it through confirmation", async () => {
  const calls = [];
  const committed = [];
  const base = {
    status: "changed", edits: [], inbound: [], findings: [], replaced: [],
    notice: "Adopted as a prose note", outline: { summary: null },
  };
  const plugin = {
    articleRunPlan: async (...args) => {
      calls.push(args);
      return { ok: true, plan: { ...base, outline: { summary: "Typed adoption summary" } } };
    },
    articleReportRunFailure() {},
    articleCommitAdoption: async (...args) => { committed.push(args); return true; },
  };
  const view = { file: { path: "plain.md" } };
  const modal = new helpers.BobArticleAdoptModal({}, plugin, view, "plain text", "plain text", [], base, 1, true).open();
  const summaryInput = modal.summaryInput;
  assert.ok(summaryInput);
  assert.equal(modal.convertButton.disabled, true);
  summaryInput.value = "Typed adoption summary";
  summaryInput.focus();
  summaryInput.dispatch("input");
  await new Promise((resolve) => setTimeout(resolve, 400));
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], ["adopt", "plain.md", "plain text", { summary: "Typed adoption summary" }]);
  assert.equal(modal.summaryInput, summaryInput);
  assert.equal(TestElement.activeElement, summaryInput);
  assert.equal(modal.convertButton.disabled, false);
  await modal.confirm();
  assert.equal(committed[0][4].outline.summary, "Typed adoption summary");
  assert.equal(modal.closed, true);
});

function proseGestureFixture(frontmatter, results) {
  const notices = [];
  const shown = [];
  const calls = [];
  let saves = 0;
  const file = { path: "host.md" };
  const view = {
    file,
    editor: { getCursor: () => ({ line: 3, ch: 0 }) },
    save: async () => { saves += 1; },
  };
  const app = { metadataCache: { getFileCache: () => ({ frontmatter }) }, workspace: {}, vault: {} };
  const plugin = new BobArticlesPlugin(app, {});
  plugin.articleShowNotice = (message) => notices.push(message);
  plugin.articleShowProseConversion = (_view, context) => shown.push(context);
  plugin.articleRunProseConversion = async (command, path, options) => {
    calls.push({ command, path, options });
    return results.shift();
  };
  return { plugin, view, notices, shown, calls, saves: () => saves };
}

test("prose extract gesture previews on supported host note types after saving", async () => {
  for (const frontmatter of [{ type: "[[area]]" }, { type: ["[[project]]"] }, { type: "[[prose]]" }]) {
    const fixture = proseGestureFixture(frontmatter, [{ ok: true, plan: proseConversion() }]);
    assert.equal(await fixture.plugin.articleToggleProseSection(fixture.view), true);
    assert.equal(fixture.saves(), 1);
    assert.deepEqual(fixture.calls, [{ command: "extract", path: "host.md", options: { line: 4 } }]);
    assert.equal(fixture.shown[0].command, "extract");
    assert.equal(fixture.shown[0].stem, "host_intro");
  }
  const unsupported = proseGestureFixture({ type: "[[ref]]" }, []);
  assert.equal(await unsupported.plugin.articleToggleProseSection(unsupported.view), false);
  assert.equal(unsupported.calls.length, 0);
});

test("toggle gesture follows bob's next note to the inline preview", async () => {
  const refusal = proseConversion({
    status: "refused",
    fingerprint: null,
    refusal: { code: "stub-section", message: "This is a prose link stub." },
    next: { command: "inline", note: "host_intro.md" },
  });
  const inline = proseConversion({
    command: "inline", note: "host_intro.md", target: { path: "host.md", stem: "host" },
    focus: { path: "host.md", line: 4 },
  });
  const fixture = proseGestureFixture({ type: "[[project]]" }, [
    { ok: true, plan: refusal }, { ok: true, plan: inline },
  ]);
  assert.equal(await fixture.plugin.articleToggleProseSection(fixture.view), true);
  assert.deepEqual(fixture.calls.map((call) => [call.command, call.path]), [
    ["extract", "host.md"], ["inline", "host_intro.md"],
  ]);
  assert.equal(fixture.shown[0].command, "inline");
  assert.equal(fixture.shown[0].notePath, "host_intro.md");
});

test("toggle gesture shows bob's refusal and hint when there is no next command", async () => {
  const refusal = proseConversion({
    status: "refused", fingerprint: null,
    refusal: { code: "intro-prose", message: "Text above the first heading blocks extraction.", hint: "Start at a heading." },
  });
  const fixture = proseGestureFixture({ type: "[[area]]" }, [{ ok: true, plan: refusal }]);
  assert.equal(await fixture.plugin.articleToggleProseSection(fixture.view), false);
  assert.deepEqual(fixture.notices, ["Text above the first heading blocks extraction.\nStart at a heading."]);
  assert.equal(fixture.calls.length, 1);
});

test("conversion spawn is blocked on mobile and an old bob notice appears once", async () => {
  const notices = [];
  const plugin = new BobArticlesPlugin({}, {});
  plugin.articleIsDesktopApp = () => false;
  plugin.articleShowNotice = (message) => notices.push(message);
  const blocked = await plugin.articleRunProseConversion("extract", "host.md", { line: 3 });
  assert.equal(blocked.code, "desktop-only");
  plugin.articleReportProseConversionFailure({ code: "bad-json", detail: "error: unrecognized subcommand 'extract'" });
  plugin.articleReportProseConversionFailure({ code: "bad-json", detail: "error: unrecognized subcommand 'inline'" });
  assert.deepEqual(notices, ["Update bob to extract prose sections"]);
});

test("dirty open notes block conversion with the affected-note save message", async () => {
  const notices = [];
  const dirtyView = { file: { path: "host.md" }, editor: { getValue: () => "unsaved" } };
  const plugin = new BobArticlesPlugin({
    workspace: { getLeavesOfType: () => [{ view: dirtyView }] },
    vault: { read: async () => "saved" },
  }, {});
  plugin.articleShowNotice = (message) => notices.push(message);
  const result = await plugin.articleCheckProseEditors({ command: "extract", changes: [{ path: "host.md" }] });
  assert.equal(result, false);
  assert.match(notices[0], /Save or close affected open notes before extracting/);
});

test("plan-changed refreshes the preview instead of applying it", async () => {
  const notices = [];
  const preview = proseConversion();
  const refreshed = proseConversion({ fingerprint: "sha256:after", notice: "Updated preview" });
  const calls = [];
  const plugin = new BobArticlesPlugin({ workspace: { getLeavesOfType: () => [] } }, {});
  plugin.articleShowNotice = (message) => notices.push(message);
  plugin.articleRunProseConversion = async (_command, _path, options) => {
    calls.push(options);
    return options.write
      ? { ok: true, plan: proseConversion({ status: "refused", fingerprint: null, refusal: { code: "plan-changed", message: "Plan changed." } }) }
      : { ok: true, plan: refreshed };
  };
  let updated;
  const context = { command: "extract", notePath: "host.md", line: 4, stem: "host_intro", plan: preview };
  assert.equal(await plugin.articleConfirmProseConversion(context, { updatePlan: (plan, message) => { updated = { plan, message }; } }), false);
  assert.equal(updated.plan.fingerprint, "sha256:after");
  assert.match(updated.message, /vault changed since this preview/i);
  assert.deepEqual(calls, [
    { line: 4, name: "host_intro", write: true, expect: "sha256:before" },
    { line: 4, name: "host_intro" },
  ]);
  assert.match(notices[0], /vault changed since the preview/i);
});

test("successful extract opens bob's focus and applies the 1-based line", async () => {
  const events = [];
  const focused = { file: { path: "host_intro.md" }, editor: { setCursor: (pos) => events.push(["cursor", pos]) } };
  const plugin = new BobArticlesPlugin({
    workspace: {
      getLeavesOfType: () => [],
      getLeaf: () => ({ openFile: async (file) => { events.push(["open", file.path]); } }),
    },
    vault: { getAbstractFileByPath: (path) => ({ path }) },
  }, {});
  plugin.articleActiveMarkdownView = () => focused;
  plugin.articleRunProseConversion = async (_command, _path, options) => {
    events.push(["write", options]);
    return { ok: true, plan: proseConversion({ status: "written", commit: { sha: "abc" } }) };
  };
  const context = { command: "extract", notePath: "host.md", line: 4, stem: "host_intro", plan: proseConversion() };
  assert.equal(await plugin.articleConfirmProseConversion(context, null), true);
  assert.deepEqual(events.map((entry) => entry[0]), ["write", "open", "cursor"]);
  assert.deepEqual(events[2][1], { line: 10, ch: 0 });
});

test("inline moves to the parent before writing away the source note", async () => {
  const events = [];
  const sourceView = { file: { path: "host_intro.md" }, editor: { getValue: () => "saved source" } };
  const parentView = { file: { path: "host.md" }, editor: { setCursor: (pos) => events.push(["cursor", pos]) } };
  const plugin = new BobArticlesPlugin({
    workspace: {
      getLeavesOfType: () => [{ view: sourceView }],
      getLeaf: () => ({ openFile: async (file) => { events.push(["open", file.path]); } }),
    },
    vault: {
      read: async () => "saved source",
      getAbstractFileByPath: (path) => ({ path }),
    },
  }, {});
  plugin.articleActiveMarkdownView = () => parentView;
  plugin.articleRunProseConversion = async (_command, _path, options) => {
    events.push(["write", options]);
    return { ok: true, plan: proseConversion({
      command: "inline", note: "host_intro.md", status: "written",
      target: { path: "host.md", stem: "host" }, focus: { path: "host.md", line: 4 },
    }) };
  };
  const inlinePlan = proseConversion({
    command: "inline", note: "host_intro.md", target: { path: "host.md", stem: "host" },
    changes: [{ path: "host.md", action: "update" }, { path: "host_intro.md", action: "trash" }],
    focus: { path: "host.md", line: 4 },
  });
  const context = { command: "inline", notePath: "host_intro.md", plan: inlinePlan };
  assert.equal(await plugin.articleConfirmProseConversion(context, null), true);
  assert.deepEqual(events.map((entry) => entry[0]), ["open", "cursor", "write", "open", "cursor"]);
  assert.equal(events[0][1], "host.md");
});

test("toggle state turns numbering on only from an explicit false", () => {
  assert.equal(helpers.articleSectionNumbersToggleState({ type: "[[prose]]", section_numbers: false }), "on");
  assert.equal(helpers.articleSectionNumbersToggleState({ type: "[[prose]]", section_numbers: "false" }), "on");
  assert.equal(helpers.articleSectionNumbersToggleState({ type: "[[prose]]", section_numbers: true }), "off");
  assert.equal(helpers.articleSectionNumbersToggleState({ type: "[[prose]]", section_numbers: "sometimes" }), "off");
  assert.equal(helpers.articleSectionNumbersToggleState({ type: "[[prose]]" }), "off");
  assert.equal(helpers.articleSectionNumbersToggleState({ type: "[[track]]", section_numbers: true }), null);
  assert.equal(helpers.articleSectionNumbersToggleState(null), null);
});

function toggleFixture(frontmatter, runPlan) {
  let value = "---\ntype: \"[[prose]]\"\n---\n## 1. Draft\n";
  const dispatched = [];
  const notices = [];
  const calls = [];
  let saves = 0;
  const file = { path: "blog.md" };
  const editor = {
    getValue: () => value,
    cm: {
      dispatch(spec) {
        dispatched.push(spec);
        value = helpers.articleApplyChangesToText(value, spec.changes);
      },
    },
  };
  const app = {
    metadataCache: { getFileCache: () => ({ frontmatter }) },
    vault: {},
    workspace: {},
  };
  const plugin = new BobArticlesPlugin(app, {});
  plugin.settings = { formatOnSave: true };
  plugin.articleUndoBlocked = new Set();
  plugin.articleFormatHistory = new Map();
  plugin.articleRunPlan = async (...args) => {
    calls.push(args);
    return runPlan(args);
  };
  plugin.articleApplyInbound = async () => {};
  plugin.articleShowNotice = (message) => notices.push(message);
  const view = { file, editor, save: async () => { saves += 1; } };
  return { plugin, view, calls, dispatched, notices, saves: () => saves, value: () => value };
}

test("Toggle section numbers turns numbering off and applies bob's plan as one transaction", async () => {
  const fixture = toggleFixture({ type: "[[prose]]" }, () => ({
    ok: true,
    plan: articlePlan({
      notice: "Prose note formatted · section numbers off",
      edits: [
        { line: 2, delete: 1, insert: ["type: \"[[prose]]\"", "section_numbers: false"] },
        { line: 4, delete: 1, insert: ["## Draft"] },
      ],
    }).notes[0],
  }));
  assert.equal(await fixture.plugin.articleToggleSectionNumbers(fixture.view), true);
  assert.deepEqual(fixture.calls.map((call) => [call[0], call[1], call[3]]), [
    ["format", "blog.md", { sectionNumbers: "off" }],
  ]);
  assert.equal(fixture.dispatched.length, 1);
  assert.equal(fixture.value(), "---\ntype: \"[[prose]]\"\nsection_numbers: false\n---\n## Draft\n");
  assert.deepEqual(fixture.notices, ["Prose note formatted · section numbers off"]);
  assert.equal(fixture.saves(), 1);
});

test("Toggle section numbers turns numbering on from section_numbers false, even after an undo", async () => {
  const fixture = toggleFixture({ type: ["[[article]]"], section_numbers: false }, () => ({
    ok: true,
    plan: articlePlan({ status: "unchanged", edits: [] }).notes[0],
  }));
  fixture.plugin.articleUndoBlocked.add("blog.md");
  await fixture.plugin.articleToggleSectionNumbers(fixture.view);
  assert.deepEqual(fixture.calls.map((call) => call[3]), [{ sectionNumbers: "on" }]);
  assert.equal(fixture.dispatched.length, 0);
});

test("Toggle section numbers shows bob's error and changes nothing when bob rejects the flag", async () => {
  const fixture = toggleFixture({ type: "[[prose]]" }, () => ({
    ok: false,
    code: "bad-json",
    message: "bob returned invalid JSON.",
    detail: "error: unexpected argument '--section-numbers' found",
  }));
  const before = fixture.value();
  await fixture.plugin.articleToggleSectionNumbers(fixture.view);
  assert.equal(fixture.dispatched.length, 0);
  assert.equal(fixture.value(), before);
  assert.deepEqual(fixture.notices, ["error: unexpected argument '--section-numbers' found"]);
  assert.notEqual(fixture.plugin.articleBobErrorNoticed, true);
});

test("Toggle section numbers is offered only on prose notes", async () => {
  const fixture = toggleFixture({ type: "[[project]]" }, () => {
    throw new Error("bob must not run");
  });
  assert.equal(await fixture.plugin.articleToggleSectionNumbers(fixture.view), false);
  assert.equal(fixture.calls.length, 0);
});

test("bob stdin spawn passes the prose contract and vault environment", async () => {
  const child = new EventEmitter();
  child.stdin = { end: (value) => { child.input = value; } };
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  const seen = {};
  const promise = helpers.articleSpawnBob(
    "/home/b/.local/bin/bob",
    helpers.articlePlanArgs("format", "folder/article.md"),
    "article buffer",
    "/vault",
    {
      timeout: 100,
      childProcess: {
        spawn(binary, args, options) {
          seen.binary = binary;
          seen.args = args;
          seen.options = options;
          queueMicrotask(() => {
            child.stdout.emit("data", JSON.stringify(articlePlan()));
            child.emit("close", 0);
          });
          return child;
        },
      },
    },
  );
  const result = await promise;
  assert.equal(result.ok, true);
  assert.equal(child.input, "article buffer");
  assert.equal(seen.binary, "/home/b/.local/bin/bob");
  assert.deepEqual(seen.args, ["prose", "format", "--stdin", "folder/article.md", "-f", "json"]);
  assert.equal(seen.options.env.BOB_DIR, "/vault");
  assert.equal(seen.options.env.NO_COLOR, "1");
  assert.deepEqual(seen.options.stdio, ["pipe", "pipe", "pipe"]);
});

test("bob plan stdout decodes UTF-8 split across chunks", async () => {
  const child = new EventEmitter();
  child.stdin = new EventEmitter();
  child.stdin.end = () => {};
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  const payload = Buffer.from(JSON.stringify(articlePlan({ notice: "Café 🍎" })), "utf8");
  const split = payload.indexOf(Buffer.from("é")) + 1;
  const resultPromise = helpers.articleSpawnBob("bob", [], "", "/vault", {
    timeout: 100,
    childProcess: {
      spawn() {
        queueMicrotask(() => {
          child.stdout.emit("data", payload.subarray(0, split));
          child.stdout.emit("data", payload.subarray(split));
          child.emit("close", 0);
        });
        return child;
      },
    },
  });
  const result = await resultPromise;
  assert.equal(result.ok, true);
  assert.equal(result.plan.notice, "Café 🍎");
});

test("early bob exit on stdin reports EPIPE as a run failure", async () => {
  const child = new EventEmitter();
  child.stdin = new EventEmitter();
  child.stdin.end = () => queueMicrotask(() => child.stdin.emit("error", new Error("EPIPE")));
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  const result = await helpers.articleSpawnBob("bob", [], "buffer", "/vault", {
    timeout: 100,
    childProcess: { spawn: () => child },
  });
  assert.equal(result.ok, false);
  assert.equal(result.code, "stdin-error");
  assert.match(result.message, /EPIPE/);
});

test("line hunks become minimal cursor-preserving changes", () => {
  const source = "# 1. Start\n\n## Draft\nBody\n";
  const edits = [{ line: 3, delete: 1, insert: ["## 1.1 Draft"] }];
  const formatted = helpers.articleApplyEditsToText(source, edits);
  const changes = helpers.articleBuildChanges(source, edits);
  assert.equal(formatted, "# 1. Start\n\n## 1.1 Draft\nBody\n");
  assert.deepEqual(changes, [{ from: 15, to: 15, insert: "1.1 " }]);
  assert.equal(helpers.articleApplyChangesToText(source, changes), formatted);
  const cursor = source.indexOf("Body");
  const change = changes[0];
  const mappedCursor = cursor >= change.to
    ? cursor + change.insert.length - (change.to - change.from)
    : cursor;
  assert.equal(formatted.slice(mappedCursor, mappedCursor + 4), "Body");
});

test("insert, multi-line replace, and deletion hunks reproduce the formatted note", () => {
  const examples = [
    ["A\nB\nC\n", [{ line: 2, delete: 0, insert: ["X"] }]],
    ["A\nB\nC\n", [{ line: 2, delete: 2, insert: ["X", "Y", "Z"] }]],
    ["A\nB\nC", [{ line: 2, delete: 1, insert: [] }]],
    ["A\nB\nC", [{ line: 3, delete: 1, insert: [] }]],
    ["A\nB\nC\n", [{ line: 2, delete: 2, insert: [] }]],
    ["A\nB\nC\n", [{ line: 2, delete: 2, insert: ["X"] }]],
    ["A\nB\n", [{ line: 1, delete: 2, insert: [] }]],
    ["A\nB\nC\n\n\n", [{ line: 3, delete: 3, insert: [] }]],
    ["A\r\nB\r\nC\r\n", [{ line: 2, delete: 2, insert: [] }]],
    ["A\r\nB\r\n", [{ line: 1, delete: 2, insert: [] }]],
  ];
  for (const [source, edits] of examples) {
    const formatted = helpers.articleApplyEditsToText(source, edits);
    const changes = helpers.articleBuildChanges(source, edits);
    assert.equal(helpers.articleApplyChangesToText(source, changes), formatted, JSON.stringify(edits));
  }
  const crlf = "## Draft\r\nBody\r\n";
  const crlfEdits = [{ line: 1, delete: 1, insert: ["## 1. Draft"] }];
  assert.equal(
    helpers.articleApplyChangesToText(crlf, helpers.articleBuildChanges(crlf, crlfEdits)),
    helpers.articleApplyEditsToText(crlf, crlfEdits),
  );
  assert.equal(helpers.articleApplyEditsToText(crlf, crlfEdits), "## 1. Draft\r\nBody\r\n");

  let seed = 0x6d2b79f5;
  const random = (limit) => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed % limit;
  };
  for (let run = 0; run < 80; run += 1) {
    const count = 1 + random(7);
    const eol = random(2) ? "\n" : "\r\n";
    const lines = Array.from({ length: count }, (_, index) => `line-${run}-${index}`);
    const trailingNewline = random(2) === 1;
    const source = lines.join(eol) + (trailingNewline ? eol : "");
    const line = 1 + random(count + 1);
    const deleteCount = line <= count ? random(count - line + 2) : 0;
    const insertCount = random(4);
    const insert = Array.from({ length: insertCount }, (_, index) => `new-${run}-${index}`);
    const edits = [{ line, delete: deleteCount, insert }];
    assert.equal(
      helpers.articleApplyChangesToText(source, helpers.articleBuildChanges(source, edits)),
      helpers.articleApplyEditsToText(source, edits),
      `seeded edit ${run}: ${JSON.stringify(edits)} on ${JSON.stringify(source)}`,
    );
  }
});

test("notice shows bob's text and at most two warning findings", () => {
  const plan = {
    notice: "Article formatted",
    findings: [
      { severity: "warning", message: "first" },
      { severity: "warning", message: "second" },
      { severity: "warning", message: "third" },
      { severity: "info", message: "ignored" },
    ],
  };
  assert.equal(helpers.articleNoticeText(plan), "Article formatted\nfirst · second · +1 more");
});

test("inbound changes apply only when their target line still matches the preimage", async () => {
  const file = { path: "notes.md" };
  const content = new Map([[file.path, "[[article#Old]]\nkeep\n"]]);
  const app = {
    vault: {
      getAbstractFileByPath: (path) => path === file.path ? file : null,
      async process(target, transform) {
        content.set(target.path, transform(content.get(target.path)));
      },
    },
  };
  const plugin = new BobArticlesPlugin(app, {});
  await plugin.articleApplyInbound({ inbound: [
    { path: file.path, line: 1, before: "[[article#Old]]", after: "[[article#1. New]]" },
    { path: file.path, line: 2, before: "changed", after: "not applied" },
  ] });
  assert.equal(content.get(file.path), "[[article#1. New]]\nkeep\n");
});

test("undo guard blocks a reformat until a fresh input or delete event", () => {
  const view = { file: { path: "article.md" }, editor: {} };
  const plugin = new BobArticlesPlugin({ workspace: { getActiveViewOfType: () => view } }, {});
  plugin.articleUndoBlocked = new Set();
  plugin.articleFormatHistory = new Map([["article.md", { before: "before", after: "after" }]]);
  const update = (event, text) => ({
    transactions: [{ annotation: (key) => key === userEventAnnotation ? event : undefined }],
    state: { doc: { toString: () => text } },
  });
  plugin.articleObserveEditorUpdate(update("undo", "before"));
  assert.equal(plugin.articleUndoBlocked.has("article.md"), true);
  plugin.articleObserveEditorUpdate(update("input.type", "fresh"));
  assert.equal(plugin.articleUndoBlocked.has("article.md"), false);
});

test("leave formatting observes the undo guard before saving or reading", async () => {
  const file = { path: "article.md" };
  let saved = 0;
  let read = 0;
  const previousView = { save: async () => { saved += 1; } };
  const plugin = new BobArticlesPlugin({
    vault: {
      read: async () => { read += 1; return "text"; },
      process: async () => {},
    },
  }, {});
  plugin.settings = { formatOnLeave: true };
  plugin.articleUndoBlocked = new Set([file.path]);
  plugin.articleLeaveTimers = new Set();
  plugin.articleQueueLeave({ file, view: previousView });
  assert.equal(plugin.articleLeaveTimers.size, 0);
  await plugin.articleFormatSavedFile(file, previousView);
  assert.equal(saved, 0);
  assert.equal(read, 0);
});

test("Convert shows bob's refusal on every invocation", async () => {
  const notices = [];
  const file = { path: "plain.md" };
  const plugin = new BobArticlesPlugin({}, {});
  plugin.articleRunPlan = async () => ({
    ok: true,
    plan: {
      status: "skipped",
      reason: { code: "holds-anchor", message: "articles cannot be projects or refs" },
    },
  });
  plugin.articleShowNotice = (message) => notices.push(message);
  const view = { file, editor: { getValue: () => "text" } };
  await plugin.articleAdoptActive(view);
  await plugin.articleAdoptActive(view);
  assert.deepEqual(notices, [
    "articles cannot be projects or refs",
    "articles cannot be projects or refs",
  ]);
});

test("old bob's non-JSON article response gets one update notice per session", () => {
  const notices = [];
  const plugin = new BobArticlesPlugin({}, {});
  plugin.articleShowNotice = (message) => notices.push(message);
  plugin.articleReportRunFailure({ code: "bad-json" });
  plugin.articleReportRunFailure({ code: "bad-json" });
  assert.equal(notices.length, 1);
  assert.match(notices[0], /Update bob/);
});

test("format drops its response if the editor changed while bob was running", async () => {
  let value = "## Draft\n";
  let dispatches = 0;
  const file = { path: "article.md" };
  const editor = {
    getValue: () => value,
    cm: { dispatch() { dispatches += 1; } },
  };
  const app = {
    metadataCache: { getFileCache: () => ({ frontmatter: { type: "[[article]]" } }) },
    vault: {},
    workspace: {},
  };
  const plugin = new BobArticlesPlugin(app, {});
  plugin.settings = { formatOnSave: true };
  plugin.articleUndoBlocked = new Set();
  plugin.articleFormatHistory = new Map();
  plugin.articleRunPlan = async () => {
    value = "## Fresh edit\n";
    return { ok: true, plan: articlePlan({ edits: [{ line: 1, delete: 1, insert: ["## 1. Draft"] }] }).notes[0] };
  };
  plugin.articleApplyInbound = async () => {};
  const view = { file, editor };
  assert.equal(await plugin.articleFormatView(view), false);
  assert.equal(dispatches, 0);
  assert.equal(value, "## Fresh edit\n");
});

const LOOK_TEXT = "# 1. Start\n\n## 1.1 Draft\nBody\n";
const LOOK_OUTLINE = {
  numbering: true,
  sections: [
    { line: 1, end_line: 2, written: "1.", number: "1.", stale: false, title: "Start", output_line: 1 },
    { line: 3, end_line: 4, written: "1.1", number: "1.2", stale: true, title: "Draft", output_line: 3 },
  ],
};

test("decoration ranges mark written section numbers from the outline", () => {
  const ranges = helpers.articleSecnoDecorationRanges(LOOK_TEXT, LOOK_OUTLINE);
  assert.deepEqual(ranges.map((range) => ({
    from: range.from,
    to: range.to,
    token: range.token,
    stale: range.stale,
    titleAttr: range.titleAttr,
  })), [
    { from: 2, to: 4, token: "1.", stale: false, titleAttr: "" },
    { from: 15, to: 18, token: "1.1", stale: true, titleAttr: "Becomes 1.2 on save" },
  ]);
  const mapped = helpers.articleMapDecorationRanges(ranges, { mapPos: (pos) => pos + 3 });
  assert.equal(mapped[0].from, 5);
  assert.equal(mapped[0].to, 7);
  assert.deepEqual(helpers.articleSecnoDecorationRanges(LOOK_TEXT, { sections: [] }), []);
  assert.equal(
    helpers.articleSecnoDecorationRanges(LOOK_TEXT, LOOK_OUTLINE, { savesBlocked: true })[1].titleAttr,
    "",
  );
});

test("a new outline rerenders each open Reading view once for that generation", () => {
  let previewRenders = 0;
  let otherRenders = 0;
  const preview = {
    file: { path: "article.md" },
    getMode: () => "preview",
    previewMode: { rerender() { previewRenders += 1; } },
  };
  const source = {
    file: { path: "article.md" },
    getMode: () => "source",
    previewMode: { rerender() { otherRenders += 1; } },
  };
  const other = {
    file: { path: "other.md" },
    getMode: () => "preview",
    previewMode: { rerender() { otherRenders += 1; } },
  };
  const plugin = new BobArticlesPlugin({
    workspace: { getLeavesOfType: () => [{ view: preview }, { view: source }, { view: other }] },
  }, {});
  plugin.articleRefreshSecnoViews = () => {};
  plugin.articleRememberPlan("article.md", { outline: { sections: [] } });
  plugin.articleRefreshReadingViews("article.md");
  assert.equal(previewRenders, 1);
  assert.equal(otherRenders, 0);
  plugin.articleRememberPlan("article.md", { outline: { sections: [{ line: 1 }] } });
  assert.equal(previewRenders, 2);
});

test("section at a given line uses the innermost outline range", () => {
  assert.equal(helpers.articleSectionAtLine(LOOK_OUTLINE, 1).title, "Start");
  assert.equal(helpers.articleSectionAtLine(LOOK_OUTLINE, 2).title, "Start");
  assert.equal(helpers.articleSectionAtLine(LOOK_OUTLINE, 3).title, "Draft");
  assert.equal(helpers.articleSectionAtLine(LOOK_OUTLINE, 4).title, "Draft");
  assert.equal(helpers.articleSectionAtLine(LOOK_OUTLINE, 0), null);
  const nested = {
    numbering: true,
    sections: [
      { line: 1, end_line: 10, number: "1.", title: "Outer" },
      { line: 4, end_line: 7, number: "1.1", title: "Inner" },
    ],
  };
  assert.equal(helpers.articleSectionAtLine(nested, 5).title, "Inner");
  assert.equal(helpers.articleSectionAtLine(nested, 9).title, "Outer");
  assert.deepEqual(helpers.articleStatusBarModel(LOOK_OUTLINE, 3), {
    text: "§ 1.2",
    title: "Draft",
  });
  assert.deepEqual(helpers.articleStatusBarModel(LOOK_OUTLINE, 1), {
    text: "§ 1",
    title: "Start",
  });
  assert.equal(helpers.articleStatusBarModel({ numbering: false, sections: LOOK_OUTLINE.sections }, 3), null);
  assert.equal(helpers.articleStatusBarModel({ numbering: true, sections: [{ line: 8, end_line: 12, number: "1.", title: "Later" }] }, 2), null);
});

test("stale-hint debounce and in-flight state machine", () => {
  const state = helpers.articleCreateLookState();
  const edit = helpers.articleNoteStaleHintEdit(state, "a.md");
  assert.equal(edit.action, "schedule");
  assert.equal(edit.delay, helpers.ARTICLE_STALE_HINT_MS);
  assert.equal(edit.version, 1);

  const composing = helpers.articleNoteStaleHintTimer(state, "a.md", {
    composing: true,
    desktop: true,
    enabled: true,
  });
  assert.equal(composing.action, "schedule");

  const spawn = helpers.articleNoteStaleHintTimer(state, "a.md", { desktop: true, enabled: true });
  assert.equal(spawn.action, "spawn");
  assert.equal(spawn.version, 1);
  assert.equal(helpers.articleNoteStaleHintTimer(state, "a.md", { desktop: true, enabled: true }).action, "wait");

  helpers.articleNoteStaleHintEdit(state, "a.md");
  const dropped = helpers.articleNoteStaleHintResult(state, "a.md", 1);
  assert.equal(dropped.accept, false);
  assert.equal(dropped.reschedule, true);

  const spawn2 = helpers.articleNoteStaleHintTimer(state, "a.md", { desktop: true, enabled: true });
  assert.equal(spawn2.action, "spawn");
  assert.equal(spawn2.version, 2);
  const accepted = helpers.articleNoteStaleHintResult(state, "a.md", 2);
  assert.equal(accepted.accept, true);
  assert.equal(accepted.reschedule, false);

  const mobile = helpers.articleCreateLookState();
  helpers.articleNoteStaleHintEdit(mobile, "a.md");
  assert.equal(helpers.articleNoteStaleHintTimer(mobile, "a.md", { desktop: false, enabled: true }).action, "idle");
  const disabled = helpers.articleCreateLookState();
  helpers.articleNoteStaleHintEdit(disabled, "a.md");
  assert.equal(helpers.articleNoteStaleHintTimer(disabled, "a.md", { desktop: true, enabled: false }).action, "idle");
});

test("reading-view wrapping puts the leading number token in span.bob-secno", () => {
  assert.deepEqual(
    helpers.articleWrappedHeadingChildren("1. The Abstractions", {
      written: "1.",
      number: "1.",
      stale: false,
    }),
    [
      { type: "span", className: "bob-secno", title: "", value: "1." },
      { type: "text", value: " The Abstractions" },
    ],
  );
  assert.deepEqual(
    helpers.articleWrappedHeadingChildren("1.2 Draft", {
      written: "1.2",
      number: "1.3",
      stale: true,
    }),
    [
      { type: "span", className: "bob-secno is-stale", title: "Becomes 1.3 on save", value: "1.2" },
      { type: "text", value: " Draft" },
    ],
  );
  assert.equal(
    helpers.articleHeadingWrapSpec("1.2 Draft", {
      written: "1.2", number: "1.3", stale: true,
    }, { savesBlocked: true }).title,
    "",
  );
  assert.equal(helpers.articleHeadingWrapSpec("No number", { written: "1." }), null);

  const textNode = { nodeType: 3, nodeName: "#text", nodeValue: "1. Title", parentNode: null };
  const heading = {
    childNodes: [textNode],
    querySelector(selector) {
      return selector === ".bob-secno"
        ? this.childNodes.find((node) => node.className && String(node.className).includes("bob-secno")) || null
        : null;
    },
    insertBefore(node, ref) {
      const index = this.childNodes.indexOf(ref);
      this.childNodes.splice(index, 0, node);
      node.parentNode = this;
    },
    removeChild(node) {
      this.childNodes.splice(this.childNodes.indexOf(node), 1);
    },
  };
  textNode.parentNode = heading;
  const documentRef = {
    createElement() {
      return {
        className: "",
        title: "",
        childNodes: [],
        setAttribute(name, value) { this[name] = value; },
        appendChild(node) { this.childNodes.push(node); this.textContent = node.nodeValue; },
      };
    },
    createTextNode(value) {
      return { nodeType: 3, nodeName: "#text", nodeValue: value };
    },
  };
  assert.equal(
    helpers.articleWrapHeadingElement(heading, { written: "1.", number: "1.1", stale: true }, documentRef),
    true,
  );
  assert.equal(heading.childNodes[0].className, "bob-secno is-stale");
  assert.equal(heading.childNodes[0].title, "Becomes 1.1 on save");
  assert.equal(heading.childNodes[1].nodeValue, " Title");
  assert.equal(helpers.articleWrapHeadingElement(heading, { written: "1.", stale: true }, documentRef), false);
});

test("applied plans remap outline lines onto the formatted buffer", () => {
  const remapped = helpers.articleOutlineForCurrentBuffer({
    numbering: true,
    sections: [{ line: 4, output_line: 6, written: "3.", number: "1.2", stale: true, title: "Draft" }],
  }, true);
  assert.deepEqual(remapped.sections[0], {
    line: 6,
    output_line: 6,
    written: "1.2",
    number: "1.2",
    stale: false,
    title: "Draft",
  });
});

test("article styles scope the reading look under .bob-article", () => {
  const css = fs.readFileSync(
    path.join(__dirname, "../plugins/bob-articles/styles.css"),
    "utf8",
  );
  assert.match(css, /\.bob-article\s*\{/);
  assert.match(css, /--file-line-width:\s*40rem/);
  assert.match(css, /--line-height-normal:\s*1\.65/);
  assert.match(css, /bob-article-serif/);
  assert.match(css, /ui-serif/);
  assert.match(css, /\.bob-secno/);
  assert.match(css, /tabular-nums/);
  assert.match(css, /is-stale/);
  assert.match(css, /@container/);
  assert.match(css, /@media print/);
  assert.doesNotMatch(css, /\.bob-article \.markdown-preview-view,\s*\.bob-article \.markdown-preview-sizer/);
  assert.match(css, /\.HyperMD-header-1\s*\{[^}]*padding-block-start/s);
  assert.doesNotMatch(css, /\.HyperMD-header-1\s*\{[^}]*margin-block/s);
});

test("section dek styling excludes metadata, folded, and body callouts", () => {
  const css = fs.readFileSync(path.join(__dirname, "../plugins/bob-articles/styles.css"), "utf8");
  assert.match(css, /\.callout\[data-callout="summary"\]/);
  assert.match(css, /data-callout-metadata\]:not\(\[data-callout-metadata=""\]\)/);
  assert.match(css, /data-callout-fold\]:not\(\[data-callout-fold=""\]\)/);
  assert.match(css, /:not\(\.is-collapsible\)/);
  assert.match(css, /:not\(:has\(> \.callout-content > \*\)\)/);
  assert.match(css, /font-style:\s*italic/);
  assert.match(css, /color:\s*var\(--text-muted\)/);
  assert.match(css, /text-wrap:\s*balance/);
  assert.match(css, /\.callout-icon\s*\{\s*display:\s*none/s);
});

test("look settings default to serif typeface and stale-number hints", () => {
  assert.deepEqual(helpers.articleDefaultSettings(), {
    formatOnSave: true,
    formatOnLeave: true,
    bobPath: "",
    articleTypeface: "serif",
    staleNumberHints: true,
  });
});

test("section item follows the active note only and skips unchanged paints", () => {
  const active = { file: { path: "prose.md" }, editor: { getCursor: () => ({ line: 0, ch: 0 }) } };
  const background = { file: { path: "sase_blog_contents.md" }, editor: { getCursor: () => ({ line: 5, ch: 0 }) } };
  const writes = [];
  const el = {
    setText: (text) => writes.push(["text", text]),
    setAttribute: () => {},
    removeAttribute: () => {},
    toggleClass: () => {},
    classList: { toggle: () => {} },
    title: "",
  };
  const plugin = new BobArticlesPlugin({ workspace: { getLeavesOfType: () => [] } }, {});
  plugin.articleActiveMarkdownView = () => active;
  plugin.articleFrontmatter = () => ({ type: "prose" });
  plugin.articleOutlines = new Map([["prose.md", { numbering: true, sections: [{ line: 1, end_line: 10, number: "1.", title: "Intro" }] }]]);
  plugin.articleStatusEl = el;
  plugin.articleStatusPaintKey = undefined;
  plugin.articleRefreshStatusBar(background);
  assert.equal(writes.length, 0, "a background prose update never touches the item");
  plugin.articleRefreshStatusBar(active);
  assert.equal(writes.length, 1, "active prose paints");
  plugin.articleRefreshStatusBar(active);
  assert.equal(writes.length, 1, "unchanged paints write nothing");
  plugin.articleActiveMarkdownView = () => background;
  plugin.articleFrontmatter = (file) => (file && file.path === "sase_blog_contents.md" ? null : ({ type: "prose" }));
  plugin.articleRefreshStatusBar(background);
  assert.equal(writes.length, 2, "switching notes clears the item");
});
