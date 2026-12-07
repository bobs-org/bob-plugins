"use strict";

// Card-refresh (bob-cli-s9.19.4 / s9.19.7.4): relevance filters, dropped
// unfiltered resolved listeners, burst-lane coalescing, and unload cleanup
// for the shared property-card host, Track Card, Root Card, and cabinets.
const assert = require("node:assert/strict");
const Module = require("node:module");
const test = require("node:test");

class TestPlugin {
  constructor(app) { this.app = app; }
  registerEditorExtension(extension) { (this.extensions ||= []).push(extension); }
  registerMarkdownPostProcessor(handler, order) { (this.postProcessors ||= []).push({ handler, order }); }
  registerEvent(ref) { (this.events ||= []).push(ref); return ref; }
}

const editorInfoField = { info: true };
const editorLivePreviewField = { live: true };
const StateEffect = { define: () => ({ of(value) { return { effect: this, value }; }, is(other) { return this === other; } }) };
class WidgetType {}
class RangeSetBuilder { constructor() { this.rows = []; } add(from, to, deco) { this.rows.push({ from, to, deco }); } finish() { return this.rows; } }
const Decoration = { none: [], widget: (options) => ({ ...options }) };
const originalLoad = Module._load;
Module._load = function loadWithStubs(request, parent, isMain) {
  if (request === "obsidian") return {
    MarkdownRenderChild: class { constructor(el) { this.containerEl = el; } },
    Notice: class {}, Plugin: TestPlugin, Platform: { isDesktopApp: true },
    normalizePath: (value) => value, editorInfoField, editorLivePreviewField,
  };
  if (request === "@codemirror/state") return { Prec: { highest: (value) => value }, StateEffect, RangeSetBuilder };
  if (request === "@codemirror/view") return {
    Decoration, WidgetType, ViewPlugin: { fromClass: (cls, options) => ({ cls, options }) },
    EditorView: { editorAttributes: { of: (attributes) => attributes } },
  };
  return originalLoad.call(this, request, parent, isMain);
};
const LedgerToolsPlugin = require("../plugins/bob-ledger-tools/main.js");
const { helpers: H } = LedgerToolsPlugin;
Module._load = originalLoad;

class FakeTimers {
  constructor() { this.time = 0; this.next = 1; this.rows = new Map(); }
  setTimeout = (callback, delay = 0) => {
    const id = this.next++;
    this.rows.set(id, { id, callback, at: this.time + Math.max(0, Number(delay) || 0) });
    return id;
  };
  clearTimeout = (id) => { this.rows.delete(id); };
  advance(ms) {
    const end = this.time + ms;
    while (true) {
      const next = Array.from(this.rows.values()).filter((row) => row.at <= end).sort((a, b) => a.at - b.at || a.id - b.id)[0];
      if (!next) break;
      this.time = next.at;
      this.rows.delete(next.id);
      next.callback();
    }
    this.time = end;
  }
}

class Events {
  constructor() { this.listeners = new Map(); }
  on(name, callback) {
    const rows = this.listeners.get(name) || [];
    rows.push(callback);
    this.listeners.set(name, rows);
    return { name, callback };
  }
  off(name, callback) {
    const rows = (this.listeners.get(name) || []).filter((item) => item !== callback);
    this.listeners.set(name, rows);
  }
  emit(name, ...args) { for (const callback of this.listeners.get(name) || []) callback(...args); }
  names() { return [...this.listeners.keys()]; }
}

function markdownLeaf(path) {
  return { view: { file: { path }, getMode: () => "source" } };
}

function pluginWithEvents({ leaves = [], files = {}, albumTimers = null } = {}) {
  const vault = new Events();
  const metadata = new Events();
  const workspace = {
    getLeavesOfType: (type) => (type === "markdown" ? leaves.slice() : []),
    activeLeaf: leaves[0] || null,
    iterateAllLeaves: (fn) => { for (const leaf of leaves) fn(leaf); },
    on: () => ({}),
  };
  const plugin = Object.create(LedgerToolsPlugin.prototype);
  plugin.app = {
    workspace,
    vault: {
      on: vault.on.bind(vault),
      getAbstractFileByPath: (path) => (files[path] ? { path } : null),
    },
    metadataCache: {
      on: metadata.on.bind(metadata),
      getFileCache: (file) => files[file?.path] || files[file] || null,
    },
  };
  plugin.registerEvent = (ref) => { (plugin.events ||= []).push(ref); return ref; };
  plugin.register = (fn) => { (plugin.registers ||= []).push(fn); };
  if (albumTimers) {
    plugin.albumSetTimeout = albumTimers.setTimeout;
    plugin.albumClearTimeout = albumTimers.clearTimeout;
  }
  plugin._vault = vault;
  plugin._metadata = metadata;
  plugin._workspace = workspace;
  return plugin;
}

test("track managed parent path is the album or parent track from the path grammar", () => {
  assert.equal(H.trackCardManagedParentPath("eat/tracks/status/liked.md"), "eat.md");
  assert.equal(H.trackCardManagedParentPath("eat/tracks/status/parent/child.md"), "eat/tracks/status/parent.md");
  assert.equal(H.trackCardManagedParentPath("notes/daily.md"), "");
});

test("Track Card ignores unrelated writes, refreshes relevant open tracks, and still invalidates a closed cache", () => {
  const track = "eat/tracks/status/liked.md";
  const album = "eat.md";
  const files = {
    [track]: { frontmatter: { type: "[[track]]", parent: "[[eat]]" } },
    [album]: { frontmatter: { type: "[[album]]" } },
    "notes/unrelated.md": { frontmatter: { type: "[[note]]" } },
  };
  const plugin = pluginWithEvents({ leaves: [markdownLeaf(track)], files });
  plugin.trackCardSourceCache = new Map([[track, "cached source"]]);
  plugin.trackCardSourceFlights = new Map();
  let albumSubscriber = null;
  plugin.apiAlbumSubscribe = (fn) => {
    albumSubscriber = fn;
    try {
      fn(typeof plugin.albumReportState === "function" ? plugin.albumReportState() : { report: null });
    } catch (_) {}
    return () => {};
  };
  let refreshes = 0;
  plugin.scheduleTrackCardRefresh = () => { refreshes += 1; };
  plugin.trackCardOnSetup();
  assert.equal(typeof albumSubscriber, "function", "the album subscriber is captured");
  assert.equal((plugin.registers || []).length, 1, "unload releases the album subscription through register");
  refreshes = 0;

  assert.equal(plugin._metadata.names().includes("resolved"), false, "unfiltered resolved is gone");
  plugin._metadata.emit("changed", { path: "notes/unrelated.md" });
  plugin._vault.emit("modify", { path: "notes/unrelated.md" });
  assert.equal(refreshes, 0, "an unrelated write schedules no editor refresh");
  assert.equal(plugin.trackCardSourceCache.get(track), "cached source");

  plugin._metadata.emit("changed", { path: track });
  assert.equal(refreshes, 1, "a relevant track write refreshes while a track is open");
  assert.equal(plugin.trackCardSourceCache.has(track), false, "the cacheable source is invalidated");

  plugin.trackCardSourceCache.set(track, "cached again");
  plugin._workspace.getLeavesOfType = () => [];
  plugin._workspace.activeLeaf = null;
  plugin._workspace.iterateAllLeaves = () => {};
  const before = refreshes;
  plugin._vault.emit("modify", { path: track });
  assert.equal(plugin.trackCardSourceCache.has(track), false, "closed tracks still drop cached source");
  assert.equal(refreshes, before, "no track leaf means no refresh");

  plugin.trackCardSourceCache.set(track, "album-linked");
  plugin._workspace.getLeavesOfType = () => [markdownLeaf(track)];
  plugin._workspace.activeLeaf = markdownLeaf(track);
  plugin._workspace.iterateAllLeaves = (fn) => fn(markdownLeaf(track));
  plugin._metadata.emit("changed", { path: album });
  assert.equal(refreshes, before + 1, "the album note of an open track is relevant");

  plugin.trackCardOnDisposeStart();
  plugin.trackCardOnDisposeEnd();
  plugin._metadata.emit("changed", { path: track });
  plugin._vault.emit("create", { path: track });
  assert.equal(refreshes, before + 1, "unload leaves the listeners bound only through registerEvent; flags are cleared");
  assert.equal(plugin.trackCardMetaBound, false);
  assert.equal(plugin.trackCardVaultBound, false);
});

test("Track Card album subscriber gates on open leaf and visible album key", () => {
  const track = "eat/tracks/status/liked.md";
  const files = {
    [track]: { frontmatter: { type: "[[track]]", parent: "[[eat]]" } },
    "eat.md": { frontmatter: { type: "[[album]]" } },
  };
  const plugin = pluginWithEvents({ leaves: [], files });
  plugin.trackCardSourceCache = new Map();
  plugin.trackCardSourceFlights = new Map();
  plugin.trackCardSyncEpisodes = new Map();
  let subscriber = null;
  let released = false;
  plugin.apiAlbumSubscribe = (fn) => {
    subscriber = fn;
    try {
      fn(typeof plugin.albumReportState === "function" ? plugin.albumReportState() : { report: null });
    } catch (_) {}
    return () => { released = true; };
  };
  let refreshes = 0;
  plugin.scheduleTrackCardRefresh = () => { refreshes += 1; };
  let clears = 0;
  const originalClear = plugin.trackCardClearSyncedEpisodes?.bind(plugin);
  plugin.trackCardClearSyncedEpisodes = (state) => {
    clears += 1;
    try { return originalClear?.(state); } catch (_) {}
  };
  plugin.trackCardOnSetup();
  assert.equal(typeof subscriber, "function", "the album subscriber is captured");
  assert.equal((plugin.registers || []).length, 1, "unload releases the subscription through register");
  assert.equal(refreshes, 0, "no track leaf means setup notification schedules no refresh");
  const clearsAfterSetup = clears;
  assert.ok(clearsAfterSetup >= 1, "setup notification still clears synced episodes");

  const idleState = { report: null, error: null, stale: false };
  subscriber(idleState);
  subscriber({ ...idleState });
  subscriber({ ...idleState, stale: true });
  assert.equal(refreshes, 0, "several notifications with no track leaf schedule 0 refreshes");
  assert.equal(clears, clearsAfterSetup + 3, "clear runs for each notification with no leaf");

  const openTrack = () => {
    plugin._workspace.getLeavesOfType = () => [markdownLeaf(track)];
    plugin._workspace.activeLeaf = markdownLeaf(track);
    plugin._workspace.iterateAllLeaves = (fn) => fn(markdownLeaf(track));
  };
  const closeTracks = () => {
    plugin._workspace.getLeavesOfType = () => [];
    plugin._workspace.activeLeaf = null;
    plugin._workspace.iterateAllLeaves = () => {};
  };
  openTrack();
  plugin.albumReport = null;
  plugin.albumSyncFlight = null;
  plugin.albumSyncBusy = false;
  plugin.albumSyncTrailing = false;
  plugin.albumSyncDebounceTimer = null;
  plugin.albumSyncError = null;
  subscriber({ report: null, error: null, stale: false });
  assert.equal(refreshes, 1, "first notification after a track page opens refreshes");

  const beforeInvalidation = refreshes;
  subscriber({ report: null, error: null, stale: true });
  subscriber({ report: null, error: null, stale: false });
  assert.equal(refreshes, beforeInvalidation, "pure invalidation with the same report schedules 0");

  const reportA = { id: "A" };
  plugin.albumReport = reportA;
  subscriber({ report: reportA, error: null, stale: false });
  assert.equal(refreshes, beforeInvalidation + 1, "a changed report object schedules exactly 1");
  subscriber({ report: reportA, error: null, stale: true });
  assert.equal(refreshes, beforeInvalidation + 1, "same report with stale flag schedules 0");

  plugin.albumSyncFlight = { generation: 1 };
  subscriber({ report: reportA, error: null, stale: false });
  assert.equal(refreshes, beforeInvalidation + 2, "idle to running sync schedules 1");
  plugin.albumSyncFlight = null;
  subscriber({ report: reportA, error: null, stale: false });
  assert.equal(refreshes, beforeInvalidation + 3, "running to idle sync schedules 1");

  const failure = { code: "timeout", message: "list timed out" };
  subscriber({ report: reportA, error: failure, stale: true });
  assert.equal(refreshes, beforeInvalidation + 4, "a new identical error schedules 1");
  subscriber({ report: reportA, error: { ...failure }, stale: true });
  assert.equal(refreshes, beforeInvalidation + 4, "a repeated identical error schedules 0");
  subscriber({ report: reportA, error: { code: "timeout", message: "different message" }, stale: true });
  assert.equal(refreshes, beforeInvalidation + 5, "a different error message schedules 1");

  plugin.albumSyncError = null;
  plugin.albumSyncFlight = null;
  plugin.albumReport = reportA;
  closeTracks();
  subscriber({ report: reportA, error: { code: "timeout", message: "different message" }, stale: true });
  assert.equal(refreshes, beforeInvalidation + 5, "closed leaves schedule 0 while clearing the key");
  openTrack();
  subscriber({ report: reportA, error: { code: "timeout", message: "different message" }, stale: true });
  assert.equal(refreshes, beforeInvalidation + 6, "next notification after close and reopen refreshes");

  assert.equal(released, false, "release not yet called");
  plugin.trackCardOnDisposeStart();
  plugin.trackCardOnDisposeEnd();
  assert.equal(plugin.trackCardMetaBound, false);
  assert.equal(plugin.trackCardVaultBound, false);
});

test("Root Card drops resolved and modify, and ignores unrelated writes", () => {
  const plugin = pluginWithEvents({
    leaves: [markdownLeaf("root.md")],
    files: {
      "root.md": { frontmatter: {} },
      "2026.md": { frontmatter: {} },
      "all_time.md": { frontmatter: {} },
      "inbox.md": { frontmatter: { parent: "[[root]]" } },
      "notes/unrelated.md": { frontmatter: { parent: "[[dev]]" } },
      "nested/child.md": { frontmatter: { parent: "[[root]]" } },
    },
  });
  plugin.apiAreasSubscribe = () => () => {};
  plugin.rootCardFootBind = () => {};
  plugin.subscribeMinuteTick = () => {};
  let refreshes = 0;
  plugin.scheduleRootCardRefresh = () => { refreshes += 1; };
  plugin.rootCardOnSetup();
  assert.equal(plugin._metadata.names().includes("resolved"), false);
  assert.equal(plugin._vault.names().includes("modify"), false);
  assert.equal(plugin._vault.names().includes("rename"), true);

  plugin._metadata.emit("changed", { path: "notes/unrelated.md" });
  plugin._vault.emit("create", { path: "notes/unrelated.md" });
  assert.equal(refreshes, 0, "an unrelated write schedules no editor refresh");

  plugin._metadata.emit("changed", { path: "root.md" });
  plugin._metadata.emit("changed", { path: "2026.md" });
  plugin._metadata.emit("changed", { path: "all_time.md" });
  assert.equal(refreshes, 3, "the existing changed filter still refreshes");

  plugin._vault.emit("create", { path: "inbox.md" });
  plugin._vault.emit("delete", { path: "nested/child.md" });
  plugin._vault.emit("rename", { path: "inbox.md" }, "old-inbox.md");
  assert.equal(refreshes, 6, "create/delete/rename of root membership still refresh");

  plugin.rootCardOnDisposeStart();
  plugin.rootCardOnDisposeEnd();
  assert.equal(plugin.rootCardMetaBound, false);
  assert.equal(plugin.rootCardVaultBound, false);
});

test("shared host keeps idle timing and coalesces refreshes during a burst", () => {
  const timers = new FakeTimers();
  const plugin = Object.create(LedgerToolsPlugin.prototype);
  plugin.app = { workspace: { getLeavesOfType: () => [], on: () => ({}) }, metadataCache: {}, vault: {} };
  plugin.albumSetTimeout = timers.setTimeout;
  plugin.albumClearTimeout = timers.clearTimeout;
  plugin.registerEditorExtension = () => {};
  plugin.registerMarkdownPostProcessor = () => {};
  plugin.registerEvent = () => {};
  const painted = [];
  const host = H.createPropertyCardHost({
    plugin,
    kind: "probe",
    readingPriority: 41,
    fields: {
      active: "probeActive",
      reading: "probeReading",
      readingPending: "probePending",
      readingTimers: "probeTimers",
      editors: "probeEditors",
      editorScopes: "probeScopes",
      refreshTimer: "probeRefreshTimer",
    },
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout,
    acceptReading: () => true,
    paintReading: (el, path) => painted.push(path),
    livePath: () => null,
    buildDecorations: () => [],
  });
  host.setup();
  let refreshes = 0;
  const original = host.refresh.bind(host);
  host.refresh = () => { refreshes += 1; original(); };

  host.scheduleRefresh();
  host.scheduleRefresh();
  assert.equal(refreshes, 0);
  assert.equal(plugin.probeRefreshTimer != null, true, "idle refresh uses today's debounce");
  timers.advance(H.PROPERTY_CARD_HOST_REFRESH_MS);
  assert.equal(refreshes, 1, "idle coalesces to one refresh");

  plugin.setupBurstRefreshCoordinator({
    now: () => timers.time,
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout,
  });
  plugin.burstRefreshCoordinator.observe("one.md");
  timers.advance(10);
  plugin.burstRefreshCoordinator.observe("two.md");
  assert.equal(plugin.burstRefreshCoordinator.isActive(), true);
  host.scheduleRefresh();
  host.scheduleRefresh();
  host.scheduleRefresh();
  assert.equal(refreshes, 1, "burst queues instead of running");
  assert.equal(plugin.burstRefreshCoordinator.hasQueued(H.propertyCardHostLaneKey("probe")), true);
  timers.advance(150);
  assert.equal(refreshes, 2, "quiet release runs the coalesced host lane once");

  host.dispose();
  assert.equal(plugin.probeRefreshTimer == null, true);
  assert.equal(plugin.burstRefreshCoordinator.hasQueued(H.propertyCardHostLaneKey("probe")), false);
  plugin.teardownBurstRefreshCoordinator();
  assert.equal(plugin.probeActive, false);
});

test("Branches returns early when unmounted, de-dupes one frame, and shares the tree rebuild lane", () => {
  const frames = [];
  const previousRaf = global.requestAnimationFrame;
  const previousCancel = global.cancelAnimationFrame;
  global.requestAnimationFrame = (fn) => { frames.push(fn); return frames.length; };
  global.cancelAnimationFrame = (id) => { frames[id - 1] = null; };
  try {
    H.propertyCardCabinetProvidersResetForTests?.();
    H.propertyCardCabinetStateResetForTests?.();
    H.cabinetBranchesResetForTests();
    const timers = new FakeTimers();
    const plugin = pluginWithEvents({ files: { "root.md": { frontmatter: {} } }, albumTimers: timers });
    plugin.navGroupsTreeOnChange = () => () => {};
    plugin.navGroupsTreeOnBuilt = () => () => {};
    plugin.navGroupsTreeBumpGeneration = () => { plugin._bumps = (plugin._bumps || 0) + 1; };
    plugin.navGroupsTreeTablesFresh = () => true;
    plugin.navGroupsTreeScheduleWarm = () => { plugin._warms = (plugin._warms || 0) + 1; };
    plugin.setupBurstRefreshCoordinator({
      now: () => timers.time,
      setTimeout: timers.setTimeout,
      clearTimeout: timers.clearTimeout,
    });
    H.cabinetBranchesRegisterProvider(plugin);

    assert.equal(H.cabinetBranchesAnyMounted(plugin), false);
    plugin._metadata.emit("changed", { path: "notes/unrelated.md" });
    assert.equal(frames.filter(Boolean).length, 0, "unmounted Branches does not schedule a frame");

    const view = { id: "root-view" };
    const stack = {};
    const releaseMount = H.propertyCardCabinetRegisterMount(plugin, view, "root.md", stack, () => {});
    assert.equal(H.cabinetBranchesAnyMounted(plugin), true);
    plugin._metadata.emit("changed", { path: "root.md" });
    plugin._metadata.emit("changed", { path: "inbox.md" });
    assert.equal(frames.filter(Boolean).length, 1, "per-frame callback is de-duplicated");
    frames[0]();
    frames[0] = null;

    H.cabinetProseRegisterProvider(plugin);
    plugin.burstRefreshCoordinator.observe("one.md");
    timers.advance(10);
    plugin.burstRefreshCoordinator.observe("two.md");
    plugin._vault.emit("create", { path: "inbox.md" });
    plugin._vault.emit("create", { path: "another.md" });
    assert.equal(plugin.burstRefreshCoordinator.hasQueued(H.CABINET_TREE_REBUILD_LANE), true);
    const warmsBefore = plugin._warms || 0;
    timers.advance(150);
    assert.equal((plugin._warms || 0) > warmsBefore, true, "one coalesced tree rebuild after the burst");
    assert.equal(plugin.cabinetTreeRebuildTimer == null, true);

    releaseMount();
    H.cabinetBranchesTeardownPlugin(plugin);
    H.cabinetProseTeardownPlugin(plugin);
    assert.equal(plugin.cabinetTreeRebuildTimer == null, true);
    plugin._vault.emit("create", { path: "inbox.md" });
    assert.equal(plugin.cabinetTreeRebuildTimer == null, true, "unload leaves no rebuild timer");
    plugin.teardownBurstRefreshCoordinator();
  } finally {
    if (previousRaf) global.requestAnimationFrame = previousRaf;
    else delete global.requestAnimationFrame;
    if (previousCancel) global.cancelAnimationFrame = previousCancel;
    else delete global.cancelAnimationFrame;
  }
});
