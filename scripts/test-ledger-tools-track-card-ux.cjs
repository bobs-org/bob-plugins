// Track Card UX command, edit guard, refresh, and Restore acceptance.
const assert = require("node:assert/strict");
const Module = require("node:module");
const test = require("node:test");

class FakeElement {
  constructor(tag = "div", options = {}) {
    this.tagName = tag;
    this.textContent = options.text || "";
    this.className = options.cls || "";
    this.children = [];
    this.listeners = new Map();
    this.attributes = new Map();
    this.disabled = false;
    this.parentNode = null;
  }
  createEl(tag, options = {}) {
    const child = new FakeElement(tag, options);
    this.appendChild(child);
    return child;
  }
  createDiv(options = {}) { return this.createEl("div", options); }
  appendChild(child) { child.parentNode = this; this.children.push(child); return child; }
  empty() { this.children = []; }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  addEventListener(name, callback) { this.listeners.set(name, callback); }
  click(event = {}) { return this.listeners.get("click")?.(event); }
  focus() {}
}

class FakeNotice {
  static instances = [];
  constructor(message, duration) {
    this.message = message;
    this.duration = duration;
    this.noticeEl = new FakeElement("div");
    this.hidden = false;
    FakeNotice.instances.push(this);
  }
  hide() { this.hidden = true; }
}

class FakeModal {
  constructor(app) {
    this.app = app;
    this.contentEl = new FakeElement("div");
    this.scope = {
      register: (...args) => ({ args }),
      unregister: () => {},
    };
  }
  open() { this.opened = true; this.onOpen?.(); }
  close() { this.opened = false; this.onClose?.(); }
}

class FakeMarkdownView {}
class FakePlugin {}
const originalLoad = Module._load;
Module._load = function loadWithStubs(request, parent, isMain) {
  if (request === "obsidian") return {
    MarkdownRenderChild: class {}, MarkdownRenderer: {}, MarkdownView: FakeMarkdownView,
    Modal: FakeModal, Notice: FakeNotice, Platform: { isDesktopApp: true },
    Plugin: FakePlugin, PluginSettingTab: class {}, Setting: class {},
    normalizePath: (value) => value, parseYaml: () => ({}),
  };
  if (request === "@codemirror/state") return {
    Prec: { highest: (value) => value },
    StateEffect: { define: () => ({}) }, StateField: { define: () => ({}) },
    RangeSetBuilder: class {}, Transaction: { addToHistory: Symbol("addToHistory") },
  };
  if (request === "@codemirror/view") return {
    EditorView: { updateListener: { of: (callback) => callback } },
    keymap: { of: (value) => value }, ViewPlugin: { fromClass: (value) => value },
    Decoration: {}, WidgetType: class {},
  };
  return originalLoad.call(this, request, parent, isMain);
};
const LedgerToolsPlugin = require("../plugins/bob-ledger-tools/main.js");
const H = LedgerToolsPlugin.helpers;
Module._load = originalLoad;

const TRACK_PATH = "eat/tracks/status/liked.md";

function cacheFixture() {
  return {
    headings: [
      { heading: "Liked", level: 2, position: { start: { line: 0 } } },
      { heading: "Introduction", level: 3, position: { start: { line: 4 } } },
      { heading: "Reason", level: 4, position: { start: { line: 8 } } },
      { heading: "Seed", level: 2, position: { start: { line: 14 } } },
    ],
    links: [
      { link: "records/zettel", position: { start: { line: 1, col: 0 } } },
      { link: "records/seed", position: { start: { line: 15, col: 0 } } },
    ],
  };
}

function pluginObject() {
  return Object.create(LedgerToolsPlugin.prototype);
}

function resetNotices() {
  FakeNotice.instances.length = 0;
}

test("record navigation selects the enclosing H2 link and maps deeper headings up one level", () => {
  const cache = cacheFixture();
  assert.deepEqual(H.trackCardOpenRecordTarget(cache.headings, cache.links, 2), {
    linkText: "records/zettel#Liked", label: "Liked", heading: "Liked", sourceLevel: 1,
  });
  assert.deepEqual(H.trackCardOpenRecordTarget(cache.headings, cache.links, 6), {
    linkText: "records/zettel#Introduction", label: "Liked", heading: "Introduction", sourceLevel: 2,
  });
  assert.deepEqual(H.trackCardOpenRecordTarget(cache.headings, cache.links, 9), {
    linkText: "records/zettel#Reason", label: "Liked", heading: "Reason", sourceLevel: 3,
  });
  assert.equal(H.trackCardOpenRecordTarget(cache.headings, cache.links, 16).label, "Seed");
});

test("the open-record command uses the current pane and Mod opens a new tab", async () => {
  const plugin = pluginObject();
  const file = { path: TRACK_PATH };
  const view = new FakeMarkdownView();
  view.file = file;
  const opened = [];
  plugin.app = {
    metadataCache: { getFileCache: () => cacheFixture() },
    workspace: { openLinkText: async (...args) => { opened.push(args); } },
  };
  plugin.trackCardEligible = () => true;
  plugin.trackCardFrontmatter = () => ({ type: "[[track]]" });
  const editor = { getCursor: () => ({ line: 2, ch: 0 }) };
  view.editor = { cm: {
    state: {
      selection: { main: { head: 90 } },
      doc: { length: 200, lineAt: () => ({ number: 10 }) },
    },
  } };
  assert.equal(await plugin.trackCardOpenRecordAtCursor(editor, view), true);
  assert.deepEqual(opened, [["records/zettel#Reason", TRACK_PATH, false]]);
  await plugin.trackCardOpenTarget({ linkText: "records/zettel#Reason" }, TRACK_PATH, { metaKey: true });
  assert.deepEqual(opened[1], ["records/zettel#Reason", TRACK_PATH, "tab"]);
});

test("machine and composition updates are excluded from the edit notice", () => {
  assert.equal(H.trackCardEditUpdateEligible({ docChanged: true }, null), false);
  assert.equal(H.trackCardEditUpdateEligible({ docChanged: true }, "track", true), false);
  assert.equal(H.trackCardEditUpdateEligible({
    docChanged: true, transactions: [{ annotation: (type) => type === Symbol.for("unused") ? false : true }],
  }, "track"), true);
  assert.equal(H.trackCardEditUpdateEligible({
    docChanged: true, transactions: [{ addToHistory: false }],
  }, "track"), false);
  assert.equal(H.trackCardEditUpdateEligible({
    docChanged: true, transactions: [{ annotation: () => false }],
  }, "track"), false);
  assert.equal(H.trackCardEditUpdateEligible({
    docChanged: true, view: { composing: true },
  }, "track"), false);
});

test("non-track editor changes leave after the cached species check", () => {
  const plugin = pluginObject();
  const view = {};
  plugin.trackCardEditorSpecies = new WeakMap([[view, null]]);
  plugin.trackCardModalOpen = () => { throw new Error("modal lookup on a non-track editor"); };
  const update = { docChanged: true, view };
  assert.equal(plugin.trackCardHandleEditorUpdate(update), false);
});

test("one notice appears per edit burst with Open and Undo actions", () => {
  resetNotices();
  const plugin = pluginObject();
  const cm = { dom: {}, state: { selection: { main: { head: 40 } } } };
  const view = new FakeMarkdownView();
  view.file = { path: TRACK_PATH };
  view.editor = { cm };
  const commands = [];
  plugin.app = {
    workspace: { getActiveViewOfType: () => view },
    commands: { executeCommandById: (id) => commands.push(id) },
  };
  plugin.trackCardUxActive = true;
  plugin.trackCardEditorSpecies = new WeakMap([[cm, "track"]]);
  plugin.trackCardEditBursts = new Map();
  plugin.trackCardOpenTargetFor = () => ({ linkText: "records/zettel#Liked", label: "Liked" });
  const opened = [];
  plugin.trackCardOpenTarget = (...args) => { opened.push(args); return Promise.resolve(true); };
  const timers = new Map();
  let nextTimer = 1;
  plugin.albumSetTimeout = (callback) => { const id = nextTimer++; timers.set(id, callback); return id; };
  plugin.albumClearTimeout = (id) => timers.delete(id);

  const update = { docChanged: true, view: cm, state: { selection: { main: { head: 40 } } } };
  plugin.trackCardModelFor = () => ({ label: "💚 Liked", plural: "restaurants", singular: "restaurant" });
  assert.equal(plugin.trackCardHandleEditorUpdate(update), true);
  assert.equal(plugin.trackCardHandleEditorUpdate(update), false);
  assert.equal(FakeNotice.instances.length, 1);
  const notice = FakeNotice.instances[0];
  assert.match(notice.message, /Tracks are generated — this edit stops bob from refreshing 💚 Liked\. Edit the restaurant instead\./);
  assert.deepEqual(notice.noticeEl.children.map((button) => button.textContent), ["Open Liked", "Undo"]);
  notice.noticeEl.children[0].click();
  notice.noticeEl.children[1].click();
  assert.equal(opened.length, 1);
  assert.deepEqual(commands, ["editor:undo"]);

  const [timerId, expire] = [...timers.entries()][0];
  timers.delete(timerId);
  expire();
  assert.equal(plugin.trackCardHandleEditorUpdate(update), true);
  assert.equal(FakeNotice.instances.length, 2);
});

test("opening a stale track awaits one fresh report and deduplicates sync by generation", async () => {
  const plugin = pluginObject();
  let state = {
    report: { capabilities: ["album_tracks_v1"] }, stale: true, reportGeneration: 4,
  };
  let reportCalls = 0;
  let syncCalls = 0;
  let finishReport;
  plugin.trackCardUxActive = true;
  plugin.trackCardOpenFlights = new Map();
  plugin.trackCardSyncEpisodes = new Map();
  plugin.trackCardEligible = () => true;
  plugin.trackCardFrontmatter = () => ({ type: "[[track]]" });
  plugin.albumReportState = () => state;
  plugin.apiAlbumReport = () => {
    reportCalls += 1;
    return new Promise((resolve) => { finishReport = resolve; });
  };
  plugin.trackCardModelFor = () => ({ state: "stale" });
  plugin.albumScheduleSync = () => { syncCalls += 1; };

  const first = plugin.trackCardHandleFileOpen({ path: TRACK_PATH });
  const second = plugin.trackCardHandleFileOpen({ path: TRACK_PATH });
  assert.equal(first, second);
  await Promise.resolve();
  assert.equal(reportCalls, 1);
  state = { report: state.report, stale: false, reportGeneration: 5 };
  finishReport(state);
  await first;
  assert.equal(syncCalls, 1);

  await plugin.trackCardHandleFileOpen({ path: TRACK_PATH });
  assert.equal(syncCalls, 1);
});

test("missing-track opens share the path/report-generation sync episode", async () => {
  const plugin = pluginObject();
  let state = {
    report: { capabilities: ["album_tracks_v1"] }, stale: false, reportGeneration: 2,
  };
  let syncCalls = 0;
  plugin.trackCardUxActive = true;
  plugin.trackCardOpenFlights = new Map();
  plugin.trackCardSyncEpisodes = new Map();
  plugin.trackCardEligible = () => true;
  plugin.trackCardFrontmatter = () => ({ type: "[[track]]" });
  plugin.albumReportState = () => state;
  plugin.trackCardModelFor = () => ({ state: "missing" });
  plugin.albumScheduleSync = () => {};
  plugin.apiAlbumSync = async () => { syncCalls += 1; return { ok: true }; };

  const first = plugin.trackCardSyncMissingPath(TRACK_PATH);
  const second = plugin.trackCardSyncMissingPath(TRACK_PATH);
  assert.equal(first, second);
  assert.equal((await first).handled, true);
  await plugin.trackCardSyncMissingPath(TRACK_PATH);
  assert.equal(syncCalls, 1);

  state = { ...state, report: { capabilities: ["album_tracks_v1"] }, reportGeneration: 3 };
  await plugin.trackCardSyncMissingPath(TRACK_PATH);
  assert.equal(syncCalls, 2);
});

test("Restore confirms, trashes the edited track, syncs, then reopens it", async () => {
  resetNotices();
  const plugin = pluginObject();
  const file = { path: TRACK_PATH };
  const files = new Map([[TRACK_PATH, file]]);
  const listeners = new Map();
  let trashed = null;
  const vault = {
    getAbstractFileByPath: (path) => files.get(path) || null,
    trash: async (item, systemTrash) => {
      trashed = { item, systemTrash };
      files.delete(item.path);
    },
    on: (name, callback) => {
      const ref = { name, callback };
      if (!listeners.has(name)) listeners.set(name, new Set());
      listeners.get(name).add(ref);
      return ref;
    },
    offref: (ref) => listeners.get(ref.name)?.delete(ref),
  };
  const opened = [];
  const workspace = {
    openLinkText: async (...args) => { opened.push(args); },
  };
  const report = { capabilities: ["album_tracks_v1"] };
  plugin.app = { vault, workspace };
  plugin.trackCardUxActive = true;
  plugin.trackCardEligible = () => true;
  plugin.trackCardFrontmatter = () => ({ type: "[[track]]" });
  plugin.albumReportState = () => ({ report, stale: false, reportGeneration: 9 });
  plugin.apiAlbumReport = async () => ({ report, stale: false, reportGeneration: 10 });
  plugin.trackCardModelFor = () => ({ state: "edited" });
  plugin.albumSetTimeout = (callback, delay) => setTimeout(callback, delay);
  plugin.albumClearTimeout = (timer) => clearTimeout(timer);
  plugin.albumScheduleSync = () => {
    const generated = { path: TRACK_PATH };
    files.set(TRACK_PATH, generated);
    for (const ref of listeners.get("create") || []) ref.callback(generated);
  };

  assert.equal(plugin.trackCardConfirmRestore(TRACK_PATH), true);
  const modal = plugin.trackCardRestoreModal;
  assert.ok(modal instanceof FakeModal);
  assert.ok(modal.bobCardCloseKeyRef, "the confirmation follows the Esc/q/Ctrl+[ close rule");
  const restore = modal.contentEl.children[2].children.find((button) => button.textContent === "Restore and regenerate");
  assert.ok(restore);
  await restore.click();
  assert.deepEqual(trashed, { item: file, systemTrash: true });
  assert.deepEqual(opened, [[TRACK_PATH.slice(0, -3), TRACK_PATH, false]]);
  assert.equal(modal.opened, false);
});

test("open-record never opens a section link as a record", () => {
  const headings = [
    { heading: "Breadth and Depth", level: 2, position: { start: { line: 0 } } },
    { heading: "Prompt language (macros)", level: 2, position: { start: { line: 4 } } },
    { heading: "Agent Control Flow", level: 3, position: { start: { line: 8 } } },
  ];
  const links = [
    { link: "sase_blog_zettel/breadth_and_depth", position: { start: { line: 1, col: 0 } } },
    { link: "sase_blog_zettel/tracks/section/what/macros", position: { start: { line: 5, col: 0 } } },
    { link: "sase_blog_zettel/agent_control_flow", position: { start: { line: 9, col: 0 } } },
  ];
  const onRecord = H.trackCardOpenRecordTarget(headings, links, 10);
  assert.equal(onRecord.linkText, "sase_blog_zettel/agent_control_flow#Agent Control Flow");
  const onSection = H.trackCardOpenRecordTarget(headings, links, 5);
  assert.ok(!String(onSection?.linkText || "").includes("/tracks/"), "a section cursor never resolves to a track link");
});

test("numbered open-record fragments and guard labels use strict generated heading titles", () => {
  const headings = [
    { heading: "1. Section", level: 2, position: { start: { line: 0 } } },
    { heading: "1.1 1\\. Record", level: 3, position: { start: { line: 4 } } },
    { heading: "2.0 Architecture", level: 3, position: { start: { line: 8 } } },
  ];
  const links = [
    { link: "album/tracks/section/root/child", displayText: "↓ Child", position: { start: { line: 2, col: 0 } } },
    { link: "records/one", displayText: "↗ Record", position: { start: { line: 6, col: 0 } } },
    { link: "sources/architecture", displayText: "Architecture", position: { start: { line: 10, col: 0 } } },
  ];
  const numbered = { section_numbers: true };
  assert.deepEqual(H.trackCardOpenRecordTarget(headings, links, 5, numbered), {
    linkText: "records/one#1. Record", label: "Section", heading: "1. Record", sourceLevel: 2,
  });
  assert.deepEqual(H.trackCardOpenRecordTarget(headings, links, 9, numbered), {
    linkText: "sources/architecture#2.0 Architecture", label: "Section",
    heading: "2.0 Architecture", sourceLevel: 2,
  }, "body headings keep their title even when their text looks like a number");
  const unnumbered = H.trackCardOpenRecordTarget(headings, links, 5);
  assert.equal(unnumbered.linkText, "records/one#1.1 1\\. Record");
  assert.equal(unnumbered.label, "1. Section");

  const plugin = pluginObject();
  const file = { path: TRACK_PATH };
  plugin.app = {
    vault: { getAbstractFileByPath: () => file },
    metadataCache: { getFileCache: () => ({ headings, links }) },
  };
  plugin.trackCardFrontmatter = () => numbered;
  assert.deepEqual(plugin.trackCardOpenTargetFor(TRACK_PATH, 5), {
    linkText: "records/one#1. Record", label: "Section", heading: "1. Record", sourceLevel: 2,
  }, "the target used by the Edit Guard is de-numbered too");
});

test("multi-part escaped titles de-number to their exact source title", () => {
  const headings = [
    { heading: "1.1 1\\.5 million users", level: 3, position: { start: { line: 4 } } },
  ];
  const links = [
    { link: "records/million", displayText: "↗ Record", position: { start: { line: 6, col: 0 } } },
  ];
  const numbered = { section_numbers: true };
  assert.deepEqual(H.trackCardOpenRecordTarget(headings, links, 5, numbered), {
    linkText: "records/million#1.5 million users", label: "1.5 million users", heading: "1.5 million users", sourceLevel: 2,
  });
});

test("the open-record command falls back to the first record outside any section", async () => {
  const plugin = pluginObject();
  const file = { path: TRACK_PATH };
  plugin.app = {
    metadataCache: { getFileCache: () => cacheFixture() },
    workspace: { openLinkText: async () => true },
  };
  plugin.trackCardEligible = () => true;
  plugin.trackCardFrontmatter = () => ({ type: "[[track]]" });
  plugin.trackCardOpenTarget = async () => true;
  const view = new FakeMarkdownView();
  view.file = file;
  const editor = { getCursor: () => ({ line: 100, ch: 0 }) };
  assert.equal(await plugin.trackCardOpenRecordAtCursor(editor, view, {}), true);
  assert.deepEqual(plugin.trackCardFirstRecordTarget(cacheFixture()), {
    linkText: "records/zettel#Liked", label: "Liked", heading: "Liked", sourceLevel: 1,
  });
});

test("the Track Card action opens the record under the cursor or the first record", async () => {
  const plugin = pluginObject();
  plugin.trackCardEligible = () => true;
  plugin.trackCardFrontmatter = () => ({ type: "[[track]]" });
  const opened = [];
  plugin.trackCardOpenTarget = async (target) => { opened.push(target.linkText); return true; };
  plugin.trackCardOpenTargetFor = () => null;
  plugin.app = {
    vault: { getAbstractFileByPath: () => ({ path: TRACK_PATH }) },
    metadataCache: { getFileCache: () => cacheFixture() },
  };
  assert.equal(await plugin.trackCardOpenRecordFromCard(TRACK_PATH, {}), true);
  assert.deepEqual(opened, ["records/zettel#Liked"]);
});

test("cold source reads deduplicate, preserve newer editor text, and drop stale completions", async () => {
  const plugin = Object.create(LedgerToolsPlugin.prototype);
  plugin.trackCardActive = true;
  plugin.trackCardSourceCache = new Map();
  plugin.trackCardSourceFlights = new Map();
  let releaseRead;
  let reads = 0;
  let refreshes = 0;
  plugin.app = { vault: {
    getAbstractFileByPath: (path) => ({ path }),
    read: () => { reads += 1; return new Promise((resolve) => { releaseRead = resolve; }); },
  } };
  plugin.scheduleTrackCardRefresh = () => { refreshes += 1; };
  const path = "eat/tracks/status/liked.md";
  const first = plugin.trackCardEnsureSource(path);
  const duplicate = plugin.trackCardEnsureSource(path);
  assert.equal(first, duplicate, "same-path Reading opens share one read flight");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(reads, 1);
  plugin.trackCardRememberSource(path, "newer editor source");
  releaseRead("older vault source");
  assert.equal(await first, "", "stale flight does not report accepted data");
  assert.equal(plugin.trackCardSourceCache.get(path), "newer editor source");
  assert.equal(refreshes, 0, "a stale read does not schedule a replacement paint");

  let releaseStale;
  plugin.app.vault.read = () => new Promise((resolve) => { releaseStale = resolve; });
  plugin.trackCardSourceCache.clear();
  const stale = plugin.trackCardEnsureSource(path);
  await new Promise((resolve) => setImmediate(resolve));
  plugin.trackCardInvalidateSource(path);
  releaseStale("deleted file bytes");
  assert.equal(await stale, "");
  assert.equal(plugin.trackCardSourceCache.has(path), false, "delete/rename invalidation fences an old read");

  plugin.app.vault.read = async () => { throw new Error("read denied"); };
  assert.equal(await plugin.trackCardEnsureSource(path), "");
  assert.equal(plugin.trackCardSourceCache.has(path), false, "failed reads never create false source evidence");
});

test("the card's source read goes through its own seam, not the view's vault.read caller", async () => {
  const plugin = Object.create(LedgerToolsPlugin.prototype);
  plugin.trackCardActive = true;
  plugin.trackCardSourceCache = new Map();
  plugin.trackCardSourceFlights = new Map();
  let refreshes = 0;
  plugin.scheduleTrackCardRefresh = () => { refreshes += 1; };
  plugin.app = { vault: {
    getAbstractFileByPath: (path) => ({ path }),
    read: async () => "vault bytes",
  } };
  const path = "eat/tracks/status/liked.md";
  assert.equal(await plugin.trackCardReadSource(path), "vault bytes", "the default seam reads the vault");
  const seen = [];
  let release;
  plugin.trackCardReadSource = (key) => { seen.push(key); return new Promise((resolve) => { release = resolve; }); };
  const flight = plugin.trackCardEnsureSource(path);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(seen, [path]);
  assert.equal(plugin.trackCardSourceCache.has(path), false, "a held card read keeps the source cold");
  release("held bytes");
  assert.equal(await flight, "held bytes");
  assert.equal(plugin.trackCardSourceCache.get(path), "held bytes");
  assert.equal(refreshes, 1, "releasing the held read refreshes the card once");
});
