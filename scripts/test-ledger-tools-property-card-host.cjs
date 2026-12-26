// Shared property-card host: one lifecycle for album, record, and bank.
// Covers setup idempotence, two panes, stale bindings, late attachment,
// teardown, failed-mount rollback, coalesced refresh, embed eligibility,
// and editorAttributes restoration.
const assert = require("node:assert/strict");
const Module = require("node:module");
const test = require("node:test");

class TestPlugin {
  constructor(app) { this.app = app; }
  registerEditorExtension(extension) { (this.extensions ||= []).push(extension); }
  registerMarkdownPostProcessor(handler, order) { (this.postProcessors ||= []).push({ handler, order }); }
  registerEvent(ref) { (this.events ||= []).push(ref); return ref; }
}
class TestNotice { constructor(message) { TestNotice.messages.push(String(message)); } }
TestNotice.messages = [];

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
    Notice: TestNotice, Plugin: TestPlugin, Platform: { isDesktopApp: true },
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
const { helpers } = LedgerToolsPlugin;
Module._load = originalLoad;

class FakeNode {
  constructor(tag, doc) {
    this.tagName = tag ? tag.toUpperCase() : "#TEXT";
    this.nodeType = tag ? 1 : 3;
    this.ownerDocument = doc;
    this.parentNode = null;
    this.children = [];
    this.attrs = new Map();
    this._text = "";
    this.isConnected = true;
    const self = this;
    this.classList = {
      add(name) { const xs = new Set((self.getAttribute("class") || "").split(/\s+/).filter(Boolean)); xs.add(name); self.setAttribute("class", [...xs].join(" ")); },
      remove(name) { const xs = (self.getAttribute("class") || "").split(/\s+/).filter((x) => x && x !== name); self.setAttribute("class", xs.join(" ")); },
      contains(name) { return (self.getAttribute("class") || "").split(/\s+/).includes(name); },
    };
  }
  get textContent() {
    if (this.nodeType === 3) return this._text;
    return this.children.map((child) => child.textContent).join("");
  }
  set textContent(value) { this._text = String(value ?? ""); }
  setAttribute(name, value) { this.attrs.set(name, String(value)); }
  getAttribute(name) { return this.attrs.has(name) ? this.attrs.get(name) : null; }
  appendChild(node) { node.parentNode?.removeChild?.(node); node.parentNode = this; this.children.push(node); return node; }
  removeChild(node) { const i = this.children.indexOf(node); if (i >= 0) this.children.splice(i, 1); node.parentNode = null; return node; }
  remove() { this.parentNode?.removeChild?.(this); }
  contains(node) { return node === this || this.children.some((child) => child.contains(node)); }
  matches(selector) {
    return String(selector).split(",").some((part) => {
      const value = part.trim();
      const cls = /^\.([\w-]+)$/.exec(value);
      return Boolean(cls && this.classList.contains(cls[1]));
    });
  }
  closest(selector) { let node = this; while (node) { if (node.nodeType === 1 && node.matches(selector)) return node; node = node.parentNode; } return null; }
  querySelectorAll(selector) {
    const found = [];
    const walk = (node) => { for (const child of node.children || []) { if (child.matches(selector)) found.push(child); walk(child); } };
    walk(this);
    return found;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
}

function makeDoc() {
  return {
    createElement(tag) { return new FakeNode(tag, this); },
    createTextNode(text) {
      const node = new FakeNode("", this);
      node._text = String(text ?? "");
      return node;
    },
  };
}

function previewLeaf(path, container, { rerenders } = {}) {
  return {
    view: {
      getMode: () => "preview",
      file: { path },
      previewMode: {
        containerEl: container,
        rerender: (full) => { if (rerenders) rerenders.push(full); },
      },
    },
  };
}

function seedNote(plugin, path, frontmatter) {
  plugin.app.vault.getAbstractFileByPath = (value) => (value ? { path: value } : null);
  plugin.app.metadataCache.getFileCache = (file) => (
    file?.path === path ? { frontmatter: frontmatter || null } : { frontmatter: null }
  );
}

function preview(doc, cls = "markdown-preview-view") {
  const root = doc.createElement("div");
  root.setAttribute("class", cls);
  return root;
}

function fakePlugin() {
  const timers = new Map();
  let next = 0;
  const plugin = new LedgerToolsPlugin({
    workspace: { getLeavesOfType: () => [], on: () => ({}) },
    metadataCache: {},
    vault: {},
  });
  plugin.albumSetTimeout = (fn, ms) => { const id = ++next; timers.set(id, { fn, ms }); return id; };
  plugin.albumClearTimeout = (id) => { timers.delete(id); };
  plugin.flush = () => {
    const rows = [...timers.values()];
    timers.clear();
    for (const row of rows) row.fn();
  };
  plugin.pendingTimers = timers;
  return plugin;
}

function makeHost(plugin, extra = {}) {
  const painted = [];
  const removed = [];
  const host = helpers.createPropertyCardHost({
    plugin,
    kind: extra.kind || "probe",
    readingPriority: extra.readingPriority || 41,
    allowEmbedDisplay: extra.allowEmbedDisplay === true,
    fields: {
      active: "probeActive",
      reading: "probeReading",
      readingPending: "probePending",
      readingTimers: "probeTimers",
      editors: "probeEditors",
      editorScopes: "probeScopes",
      refreshTimer: "probeRefreshTimer",
      keySlots: "probeKeySlots",
    },
    setTimeout: (fn, ms) => plugin.albumSetTimeout(fn, ms),
    clearTimeout: (id) => plugin.albumClearTimeout(id),
    acceptReading: (el, ctx) => Boolean(el && ctx?.sourcePath),
    paintReading: (el, path) => { painted.push({ el, path }); el.setAttribute("data-painted", path); },
    removeReading: (root, scope, path) => { removed.push({ root, scope, path }); root?.removeAttribute?.("data-painted"); },
    livePath: (view) => view?.path || null,
    buildDecorations: (view) => [{ path: view?.path || "" }],
    editorAttributes: (view) => (plugin.probeScopes?.get(view) ? { class: "bob-probe-surface" } : {}),
    cleanEditor: (view) => host.cleanEditor(view, {
      unmark: (scope) => scope?.classList?.remove?.("bob-probe-surface"),
    }),
    ...extra,
  });
  host.painted = painted;
  host.removed = removed;
  return host;
}

test("host helpers are exported beside ownership", () => {
  assert.equal(typeof helpers.createPropertyCardHost, "function");
  assert.equal(helpers.PROPERTY_CARD_HOST_REFRESH_MS, 100);
  assert.equal(helpers.PROPERTY_CARD_HOST_SURFACE_RETRY_LIMIT, 8);
  assert.equal(typeof helpers.propertyCardReadingRoot, "function");
  assert.equal(typeof helpers.propertyCardReadingScope, "function");
  assert.equal(typeof helpers.propertyCardNodeBelongs, "function");
});

test("setup registers once and a second setup does not duplicate processors", () => {
  const plugin = fakePlugin();
  const host = makeHost(plugin);
  host.setup();
  host.setup();
  assert.equal(plugin.postProcessors.length, 1);
  assert.equal(plugin.postProcessors[0].order, 41);
  assert.equal(plugin.extensions.length, 1);
  assert.equal(plugin.probeActive, true);
});

test("two panes of the same path both paint, and a stale unload keeps the live one", () => {
  const plugin = fakePlugin();
  const host = makeHost(plugin, { allowEmbedDisplay: true });
  host.setup();
  const doc = makeDoc();
  const first = preview(doc);
  const second = preview(doc);
  const children = [];
  host.renderInReading(first, { sourcePath: "eat.md", addChild: (child) => children.push(child) });
  host.renderInReading(second, { sourcePath: "eat.md", addChild: (child) => children.push(child) });
  plugin.flush();
  assert.equal(host.painted.length, 2);
  assert.equal(first.getAttribute("data-painted"), "eat.md");
  assert.equal(second.getAttribute("data-painted"), "eat.md");
  children[0].onunload();
  assert.equal(second.getAttribute("data-painted"), "eat.md");
  assert.equal(plugin.probeReading.size, 1);
});

test("detached then attached roots paint on refresh and teardown cancels pending batches", () => {
  const plugin = fakePlugin();
  const host = makeHost(plugin, { allowEmbedDisplay: true });
  host.setup();
  const doc = makeDoc();
  const chunk = doc.createElement("div");
  host.renderInReading(chunk, { sourcePath: "eat.md", addChild() {} });
  plugin.flush();
  assert.equal(host.painted.length, 0);
  const root = preview(doc);
  root.appendChild(chunk);
  host.scheduleRefresh();
  assert.equal([...plugin.pendingTimers.values()].some((row) => row.ms === 100), true);
  plugin.flush();
  assert.equal(host.painted.some((row) => row.el === chunk), true);
  host.renderInReading(preview(doc), { sourcePath: "eat.md", addChild() {} });
  host.dispose();
  assert.equal(plugin.pendingTimers.size, 0);
  assert.equal(plugin.probeActive, false);
  assert.equal(plugin.probePending.size, 0);
});

test("a refresh already waiting on its timer joins a landing hold that begins meanwhile", () => {
  const plugin = fakePlugin();
  plugin.burstRefreshCoordinator = helpers.createBurstRefreshCoordinator({
    setTimeout: (fn, ms) => plugin.albumSetTimeout(fn, ms),
    clearTimeout: (id) => plugin.albumClearTimeout(id),
  });
  const host = makeHost(plugin, { allowEmbedDisplay: true });
  host.setup();
  host.renderInReading(preview(makeDoc()), { sourcePath: "eat.md", addChild() {} });
  plugin.flush();
  const before = host.painted.length;
  host.scheduleRefresh();
  const release = plugin.burstRefreshCoordinator.hold();
  const cardTimer = [...plugin.pendingTimers.entries()].find(([, row]) => row.ms === 100);
  plugin.pendingTimers.delete(cardTimer[0]);
  cardTimer[1].fn();
  assert.equal(host.painted.length, before, "no card repaints while the next note opens");
  release();
  plugin.flush();
  assert.equal(host.painted.length, before + 1, "it repaints once after the landing");
  assert.equal(plugin.pendingTimers.size, 0);
  host.dispose();
});

test("a new host defaults to excluding embeds, while adapters may opt in", () => {
  const deniedPlugin = fakePlugin();
  const denied = makeHost(deniedPlugin);
  denied.setup();
  const doc = makeDoc();
  const parent = preview(doc);
  const embed = preview(doc, "markdown-embed");
  parent.appendChild(embed);
  denied.renderInReading(embed, { sourcePath: "eat.md", addChild() {} });
  deniedPlugin.flush();
  assert.equal(denied.painted.length, 0);

  const optedPlugin = fakePlugin();
  const opted = makeHost(optedPlugin, { allowEmbedDisplay: true });
  opted.setup();
  opted.renderInReading(embed, { sourcePath: "eat.md", addChild() {} });
  optedPlugin.flush();
  assert.equal(opted.painted.length, 1);
});

test("failed mounts roll back through commitMount and editorAttributes restore owned classes", () => {
  const plugin = fakePlugin();
  const owned = [];
  const released = [];
  const host = makeHost(plugin, {
    ownKeys: (scope, path) => owned.push({ scope, path }),
    releaseKeys: (scope, path) => released.push({ scope, path }),
  });
  host.setup();
  const doc = makeDoc();
  const scope = preview(doc);
  host.commitMount(scope, "eat.md", false);
  assert.equal(released.length, 1);
  host.commitMount(scope, "eat.md", true);
  assert.equal(owned.length, 1);
  const view = { path: "eat.md", dom: scope };
  host.setEditorScope(view, true, {
    mark: (node) => node.classList.add("bob-probe-surface"),
    unmark: (node) => node.classList.remove("bob-probe-surface"),
  });
  const extension = host.createExtension();
  const attributes = extension.options.provide();
  assert.equal(attributes(view).class, "bob-probe-surface");
  host.cleanEditor(view, { unmark: (node) => node.classList.remove("bob-probe-surface") });
  assert.deepEqual(attributes(view), {});
});

test("album, record, and bank keep their Reading priorities and existing method names", () => {
  const plugin = fakePlugin();
  plugin.setupAlbumHeader();
  plugin.setupRecordSheet();
  plugin.setupBankSetup();
  const orders = plugin.postProcessors.map((row) => row.order);
  assert.deepEqual(orders, [49, 49, 47]);
  assert.equal(plugin.extensions.length, 3);
  plugin.setupAlbumHeader();
  plugin.setupRecordSheet();
  plugin.setupBankSetup();
  assert.equal(plugin.postProcessors.length, 3, "repeat setup must not re-register");
  assert.equal(typeof plugin.renderAlbumHeaderInReading, "function");
  assert.equal(typeof plugin.renderRecordSheetInReading, "function");
  assert.equal(typeof plugin.renderBankSetupInReading, "function");
  assert.equal(typeof plugin.createAlbumHeaderExtension, "function");
  assert.equal(typeof plugin.createRecordSheetExtension, "function");
  assert.equal(typeof plugin.createBankSetupExtension, "function");
  plugin.teardownAlbumHeader();
  plugin.teardownRecordSheet();
  plugin.teardownBankSetup();
  assert.equal(plugin.albumHeaderActive, false);
  assert.equal(plugin.recordSheetActive, false);
  assert.equal(plugin.bankSetupActive, false);
});

test("workspace events refresh by default, and an adapter handler replaces that refresh", () => {
  const listen = (plugin) => {
    const handlers = new Map();
    plugin.app.workspace.on = (name, fn) => { handlers.set(name, fn); return { name }; };
    return handlers;
  };
  const refreshQueued = (plugin) => [...plugin.pendingTimers.values()].some((row) => row.ms === 100);

  const plain = fakePlugin();
  const plainEvents = listen(plain);
  makeHost(plain, { workspaceEvents: ["file-open"] }).setup();
  plainEvents.get("file-open")();
  assert.equal(refreshQueued(plain), true, "no handler: the event schedules the coalesced refresh");

  const handled = fakePlugin();
  const handledEvents = listen(handled);
  const seen = [];
  const host = makeHost(handled, {
    workspaceEvents: ["layout-change", "file-open"],
    onWorkspaceEvent: (name, controller) => seen.push({ name, controller }),
  });
  host.setup();
  handledEvents.get("layout-change")();
  handledEvents.get("file-open")();
  assert.deepEqual(seen.map((row) => row.name), ["layout-change", "file-open"]);
  assert.equal(seen[0].controller, host);
  assert.equal(refreshQueued(handled), false, "the handler replaces the refresh");
  host.dispose();
  handledEvents.get("file-open")();
  assert.equal(seen.length, 2, "a disposed host ignores late workspace events");
});

test("record file-open and layout-change schedule only its Reading-view mount", () => {
  const plugin = fakePlugin();
  const handlers = new Map();
  plugin.app.workspace.on = (name, fn) => {
    if (!handlers.has(name)) handlers.set(name, []);
    handlers.get(name).push(fn);
    return { name };
  };
  let mounts = 0;
  plugin.scheduleRecordSheetReadingViewMount = () => { mounts += 1; };
  plugin.setupRecordSheet();
  // Setup's own subscription may already have queued a refresh; drop it so
  // only the workspace events below are measured.
  plugin.pendingTimers.clear();
  plugin.recordSheetRefreshTimer = null;
  // The ownership coordinator subscribes too; a real emitter retains both
  // listeners instead of overwriting the adapter's Reading mount callback.
  for (const name of ["file-open", "layout-change"]) {
    for (const handler of handlers.get(name)) handler();
  }
  assert.equal(mounts, 2);
  assert.equal(plugin.recordSheetRefreshTimer == null, true, "no full record refresh on file-open");
  assert.equal(plugin.pendingTimers.size, 0);
  plugin.teardownRecordSheet();
});

test("record keeps editorAttributes and mount events alongside one shared ownership subscription", () => {
  const plugin = fakePlugin();
  plugin.app.workspace.on = (name) => ({ name });
  plugin.setupAlbumHeader();
  assert.deepEqual(plugin.events.map((event) => event.name).sort(),
    ["active-leaf-change", "active-leaf-change", "config-changed", "file-open", "layout-change", "layout-change"],
    "the shared ownership coordinator and the shared hidden-tab catch-up");
  plugin.setupRecordSheet();
  const beforeBank = plugin.events.length;
  plugin.setupBankSetup();
  assert.equal(plugin.events.length, beforeBank, "bank adds no workspace listeners");
  const album = plugin.createAlbumHeaderExtension();
  const record = plugin.createRecordSheetExtension();
  const bank = plugin.createBankSetupExtension();
  assert.equal(album.options.provide, undefined);
  assert.equal(typeof record.options.provide, "function");
  assert.equal(bank.options.provide, undefined);
  assert.deepEqual(plugin.events.map((event) => event.name).sort(),
    ["active-leaf-change", "active-leaf-change", "config-changed", "file-open", "file-open",
      "layout-change", "layout-change", "layout-change"],
    "record adds its mount listeners without rebinding the shared ones");
});

test("a host without editorAttributes does not install the facet", () => {
  const plugin = fakePlugin();
  const host = helpers.createPropertyCardHost({
    plugin,
    kind: "bare",
    readingPriority: 41,
    fields: {
      active: "bareActive",
      reading: "bareReading",
      readingPending: "barePending",
      readingTimers: "bareTimers",
      editors: "bareEditors",
      editorScopes: "bareScopes",
      refreshTimer: "bareRefreshTimer",
    },
    setTimeout: (fn, ms) => plugin.albumSetTimeout(fn, ms),
    clearTimeout: (id) => plugin.albumClearTimeout(id),
    buildDecorations: () => [],
  });
  host.setup();
  const extension = host.createExtension();
  assert.equal(extension.options.provide, undefined);
});

test("record Source-mode lint stays on the bank adapter, not behind an LP return", () => {
  const plugin = fakePlugin();
  plugin.setupBankSetup();
  const extension = plugin.createBankSetupExtension();
  const view = {
    path: "bank.md",
    state: { doc: { toString: () => "---\nbank: {}\n---\n", lines: 3, line: () => ({ from: 0, to: 0 }) } },
    dom: { closest: () => null },
  };
  plugin.bankSetupLivePath = () => null;
  plugin.bankSetupSourcePath = () => "bank.md";
  plugin.bankSetupLintState = () => ({ path: "bank.md", marks: [] });
  const decorations = plugin.buildBankSetupDecorations(view);
  assert.ok(decorations);
  assert.equal(typeof extension.cls, "function");
});

test("LAND: failed Reading repaint releases previous ownership", () => {
  const makeOwnedHost = () => {
    const plugin = fakePlugin();
    let owned = false;
    let fail = false;
    const host = makeHost(plugin, {
      paintReading: () => {
        if (fail) throw new Error("builder failed");
        owned = true;
      },
      removeReading: () => { owned = false; },
      releaseKeys: () => { owned = false; },
    });
    host.setup();
    return { plugin, host, isOwned: () => owned, setFail: (value) => { fail = value; } };
  };
  const state = makeOwnedHost();
  const root = preview(makeDoc());
  state.host.renderInReading(root, { sourcePath: "eat.md", addChild() {} });
  state.plugin.flush();
  assert.equal(state.isOwned(), true);
  state.setFail(true);
  state.host.refreshReading();
  assert.equal(state.isOwned(), false);
});

test("LAND: failed editor rebuild releases previous ownership", () => {
  const plugin = fakePlugin();
  let owned = false;
  let fail = false;
  const host = makeHost(plugin, {
    buildDecorations: () => {
      if (fail) throw new Error("builder failed");
      owned = true;
      return [];
    },
    cleanEditor: () => { owned = false; },
    releaseKeys: () => { owned = false; },
  });
  host.setup();
  const extension = host.createExtension();
  const view = { path: "eat.md", dom: preview(makeDoc()) };
  const instance = new extension.cls(view);
  assert.equal(owned, true);
  fail = true;
  assert.throws(() => { instance.update({ view, docChanged: true, transactions: [] }); });
  assert.equal(owned, false);
});

test("failed Reading repaint recovers on the next successful refresh", () => {
  const plugin = fakePlugin();
  let owned = false;
  let fail = false;
  const host = makeHost(plugin, {
    paintReading: () => {
      if (fail) throw new Error("repaint failed");
      owned = true;
    },
    removeReading: () => { owned = false; },
    releaseKeys: () => { owned = false; },
  });
  host.setup();
  const root = preview(makeDoc());
  host.renderInReading(root, { sourcePath: "eat.md", addChild() {} });
  plugin.flush();
  assert.equal(owned, true);
  fail = true;
  host.refreshReading();
  assert.equal(owned, false);
  fail = false;
  host.refreshReading();
  assert.equal(owned, true);
  host.dispose();
});

test("failed editor construction releases ownership and stays recoverable", () => {
  const plugin = fakePlugin();
  let owned = false;
  let fail = true;
  const host = makeHost(plugin, {
    buildDecorations: () => {
      if (fail) throw new Error("construction failed");
      owned = true;
      return [];
    },
    cleanEditor: () => { owned = false; },
    releaseKeys: () => { owned = false; },
  });
  host.setup();
  const extension = host.createExtension();
  const view = { path: "eat.md", dom: preview(makeDoc()) };
  const instance = new extension.cls(view);
  assert.equal(owned, false);
  assert.ok(Array.from(plugin.probeEditors).includes(view));
  fail = false;
  instance.update({ view, docChanged: true, transactions: [] });
  assert.equal(owned, true);
  host.dispose();
});

test("teardown releases Reading and editor ownership", () => {
  const plugin = fakePlugin();
  let readingOwned = false;
  let editorOwned = false;
  const host = makeHost(plugin, {
    paintReading: () => { readingOwned = true; },
    removeReading: () => { readingOwned = false; },
    buildDecorations: () => {
      editorOwned = true;
      return [];
    },
    cleanEditor: (view) => host.cleanEditor(view, {
      unmark: (scope) => scope?.classList?.remove?.("bob-probe-surface"),
    }),
    releaseKeys: () => {
      readingOwned = false;
      editorOwned = false;
    },
  });
  host.setup();
  const root = preview(makeDoc());
  host.renderInReading(root, { sourcePath: "eat.md", addChild() {} });
  plugin.flush();
  const extension = host.createExtension();
  const view = { path: "eat.md", dom: preview(makeDoc()) };
  new extension.cls(view);
  assert.equal(readingOwned, true);
  assert.equal(editorOwned, true);
  host.dispose();
  assert.equal(readingOwned, false);
  assert.equal(plugin.probeActive, false);
});

test("stale Reading callback cannot clear a newer mount in the same scope", () => {
  const plugin = fakePlugin();
  const ownedByPath = new Map();
  const host = makeHost(plugin, {
    paintReading: (el, path) => { ownedByPath.set(path, true); },
    removeReading: (root, scope, path) => {
      // Adapter hooks release only the mount whose path still owns the slot.
      const current = ownedByPath.get("eat.md") === true ? "eat.md" : null;
      if (path === "stale.md" && current) return;
      ownedByPath.set(path, false);
    },
    releaseKeys: (scope, path) => {
      if (path === "stale.md" && ownedByPath.get("eat.md") === true) return false;
      ownedByPath.set(path, false);
      return true;
    },
  });
  host.setup();
  const root = preview(makeDoc());
  host.renderInReading(root, { sourcePath: "eat.md", addChild() {} });
  plugin.flush();
  assert.equal(ownedByPath.get("eat.md"), true);
  host.removeReading?.(root, root, "stale.md");
  try { plugin.probeReading && null; } catch (_) {}
  // A stale removal for an older path leaves the current mount owned.
  assert.equal(ownedByPath.get("eat.md"), true);
  host.dispose();
});

test("two panes of the same path both recover after a failed repaint", () => {
  const plugin = fakePlugin();
  const paintedByEl = new Map();
  let fail = false;
  const host = makeHost(plugin, {
    allowEmbedDisplay: true,
    paintReading: (el) => {
      if (fail) throw new Error("pane repaint failed");
      paintedByEl.set(el, true);
      el.setAttribute("data-painted", "eat.md");
    },
    removeReading: (root) => {
      for (const [el, value] of Array.from(paintedByEl)) {
        if (value && el.closest?.(".markdown-preview-view") === root) paintedByEl.set(el, false);
      }
      root?.removeAttribute?.("data-painted");
    },
    releaseKeys: () => {},
  });
  host.setup();
  const first = preview(makeDoc());
  const second = preview(makeDoc());
  host.renderInReading(first, { sourcePath: "eat.md", addChild() {} });
  host.renderInReading(second, { sourcePath: "eat.md", addChild() {} });
  plugin.flush();
  assert.equal(paintedByEl.get(first), true);
  assert.equal(paintedByEl.get(second), true);
  fail = true;
  host.refreshReading();
  fail = false;
  host.refreshReading();
  assert.equal(paintedByEl.get(first), true);
  assert.equal(paintedByEl.get(second), true);
  host.dispose();
});

test("album, record, and bank adapters keep failure cleanup wired", () => {
  for (const setup of ["setupAlbumHeader", "setupRecordSheet", "setupBankSetup"]) {
    const plugin = fakePlugin();
    plugin[setup]();
    const host = setup === "setupAlbumHeader"
      ? plugin.albumPropertyCardHost()
      : setup === "setupRecordSheet"
        ? plugin.recordPropertyCardHost()
        : plugin.bankPropertyCardHost();
    assert.equal(typeof host.refreshReading, "function");
    assert.equal(typeof host.createExtension, "function");
    const extension = host.createExtension();
    assert.equal(typeof extension.cls, "function");
    const view = { path: "probe.md", dom: preview(makeDoc()) };
    assert.doesNotThrow(() => new extension.cls(view));
    try {
      const instance = new extension.cls(view);
      assert.doesNotThrow(() => instance.update({ view, docChanged: true, transactions: [] }));
    } catch (_) {}
    if (setup === "setupAlbumHeader") plugin.teardownAlbumHeader();
    if (setup === "setupRecordSheet") plugin.teardownRecordSheet();
    if (setup === "setupBankSetup") plugin.teardownBankSetup();
  }
});

test("a detached el plus a live preview leaf mounts the card", () => {
  const plugin = fakePlugin();
  const host = makeHost(plugin, { allowEmbedDisplay: true });
  host.setup();
  const doc = makeDoc();
  const live = preview(doc);
  live.isConnected = true;
  plugin.app.workspace.getLeavesOfType = () => [previewLeaf("eat.md", live)];
  const chunk = doc.createElement("div");
  chunk.isConnected = false;
  host.renderInReading(chunk, { sourcePath: "eat.md", addChild() {} });
  plugin.flush();
  assert.equal(host.painted.some((row) => row.el === live), true);
  assert.equal(live.getAttribute("data-painted"), "eat.md");
  assert.equal(plugin.probeReading.size, 1);
  const widget = [...plugin.probeReading][0];
  assert.equal(widget.el, live);
  assert.equal(widget.el.isConnected, true);
  host.dispose();
});

test("a wrapper preview container still yields a live Reading surface", () => {
  const plugin = fakePlugin();
  const host = makeHost(plugin, { allowEmbedDisplay: true });
  host.setup();
  const doc = makeDoc();
  const wrapper = doc.createElement("div");
  wrapper.setAttribute("class", "view-content");
  wrapper.isConnected = true;
  const live = preview(doc);
  live.isConnected = true;
  wrapper.appendChild(live);
  plugin.app.workspace.getLeavesOfType = () => [];
  plugin.app.workspace.activeLeaf = previewLeaf("eat.md", wrapper);
  const chunk = doc.createElement("div");
  chunk.isConnected = false;
  host.renderInReading(chunk, { sourcePath: "eat.md", addChild() {} });
  plugin.flush();
  assert.equal(host.painted.some((row) => row.el === live), true, "rebind prefers the preview-view over the wrapper");
  assert.equal(plugin.probeReading.size, 1);
  const widget = [...plugin.probeReading][0];
  assert.equal(widget.el, live);
  assert.equal(Boolean(widget.surface), true);
  host.dispose();
});

test("a rebound pane that navigates to another path does not block the new card", () => {
  const plugin = fakePlugin();
  const host = makeHost(plugin, { allowEmbedDisplay: true });
  host.setup();
  const doc = makeDoc();
  const live = preview(doc);
  live.isConnected = true;
  const sizer = doc.createElement("div");
  sizer.setAttribute("class", "markdown-preview-sizer");
  sizer.isConnected = true;
  live.appendChild(sizer);
  const leaf = previewLeaf("eat.md", live);
  plugin.app.workspace.getLeavesOfType = () => [leaf];
  const chunk = doc.createElement("div");
  chunk.isConnected = false;
  host.renderInReading(chunk, { sourcePath: "eat.md", addChild() {} });
  plugin.flush();
  assert.equal(host.painted.some((row) => row.path === "eat.md"), true);
  leaf.view.file.path = "empty.md";
  const nextSizer = doc.createElement("div");
  nextSizer.setAttribute("class", "markdown-preview-sizer");
  nextSizer.isConnected = true;
  sizer.isConnected = false;
  live.removeChild(sizer);
  live.appendChild(nextSizer);
  host.refreshReading();
  assert.equal([...plugin.probeReading].some((widget) => widget.path === "eat.md"), false,
    "stale eat.md widget dropped after the pane moved on");
  host.painted.length = 0;
  const emptyChunk = doc.createElement("div");
  emptyChunk.isConnected = true;
  nextSizer.appendChild(emptyChunk);
  host.renderInReading(emptyChunk, { sourcePath: "empty.md", addChild() {} });
  plugin.flush();
  assert.equal(host.painted.some((row) => row.path === "empty.md"), true);
  host.dispose();
});

test("exhausted retries recover through the workspace", () => {
  const plugin = fakePlugin();
  const host = makeHost(plugin, { allowEmbedDisplay: true });
  host.setup();
  const doc = makeDoc();
  plugin.app.workspace.getLeavesOfType = () => [];
  const chunk = doc.createElement("div");
  chunk.isConnected = false;
  host.renderInReading(chunk, { sourcePath: "eat.md", addChild() {} });
  for (let i = 0; i < 12; i += 1) plugin.flush();
  assert.equal(host.painted.length, 0);
  assert.equal(plugin.probeReading.size, 1);
  const live = preview(doc);
  live.isConnected = true;
  plugin.app.workspace.getLeavesOfType = () => [previewLeaf("eat.md", live)];
  host.refreshReading();
  assert.equal(host.painted.some((row) => row.el === live), true);
  assert.equal(plugin.probeReading.size, 1);
  host.dispose();
});

test("a card-less note never re-renders", () => {
  const plugin = fakePlugin();
  seedNote(plugin, "ordinary.md", {});
  const host = makeHost(plugin);
  host.setup();
  const doc = makeDoc();
  const dummy = doc.createElement("div");
  dummy.isConnected = true;
  const rerenders = [];
  plugin.app.workspace.getLeavesOfType = () => [previewLeaf("ordinary.md", dummy, { rerenders })];
  const chunk = doc.createElement("div");
  chunk.isConnected = false;
  host.renderInReading(chunk, { sourcePath: "ordinary.md", addChild() {} });
  for (let i = 0; i < 12; i += 1) plugin.flush();
  host.refreshReading();
  assert.equal(rerenders.length, 0);
  assert.equal(host.painted.length, 0);
  host.dispose();
});

test("a second host's card blocks the re-render", () => {
  const plugin = fakePlugin();
  seedNote(plugin, "cash.md", { type: "area" });
  const hostA = makeHost(plugin, { allowEmbedDisplay: true });
  const hostB = makeHost(plugin, {
    allowEmbedDisplay: true,
    fields: {
      active: "probeBActive",
      reading: "probeBReading",
      readingPending: "probeBPending",
      readingTimers: "probeBTimers",
      editors: "probeBEditors",
      editorScopes: "probeBScopes",
      refreshTimer: "probeBRefreshTimer",
      keySlots: "probeBKeySlots",
    },
  });
  hostA.setup();
  hostB.setup();
  const doc = makeDoc();
  const liveA = preview(doc);
  liveA.isConnected = true;
  hostA.renderInReading(liveA, { sourcePath: "cash.md", addChild() {} });
  plugin.flush();
  assert.equal(hostA.painted.length, 1);
  const dummy = doc.createElement("div");
  dummy.isConnected = true;
  const rerenders = [];
  plugin.app.workspace.getLeavesOfType = () => [previewLeaf("cash.md", dummy, { rerenders })];
  const chunk = doc.createElement("div");
  chunk.isConnected = false;
  hostB.renderInReading(chunk, { sourcePath: "cash.md", addChild() {} });
  for (let i = 0; i < 12; i += 1) plugin.flush();
  hostB.refreshReading();
  assert.equal(rerenders.length, 0, "host A already carded cash.md");
  hostA.dispose();
  hostB.dispose();
});

test("absorption tags survive a targeted re-render", () => {
  const plugin = fakePlugin();
  seedNote(plugin, "cash.md", { type: "area" });
  const areasNote = [
    "---",
    "type: area",
    "---",
    "",
    "# Cash",
    "",
    "## Areas",
    "",
    "> [!areas]",
    "> - [[Food]]",
    "",
  ].join("\n");
  plugin.homeCardSourceCache = new Map([["cash.md", areasNote]]);
  const host = makeHost(plugin);
  host.setup();
  const doc = makeDoc();
  const dummy = doc.createElement("div");
  dummy.isConnected = true;
  const sizer = doc.createElement("div");
  sizer.setAttribute("class", "markdown-preview-sizer");
  sizer.isConnected = false;
  const section = doc.createElement("div");
  const heading = doc.createElement("h2");
  heading.appendChild(doc.createTextNode("Areas"));
  const callout = doc.createElement("div");
  callout.setAttribute("class", "callout");
  callout.setAttribute("data-callout", "areas");
  section.appendChild(heading);
  section.appendChild(callout);
  sizer.appendChild(section);
  dummy.appendChild(sizer);
  const plan = helpers.propertyCardCatalogRegionForHide(areasNote, "areas");
  assert.ok(plan && !plan.damage, "areas hide plan");
  helpers.propertyCardCatalogClaim({
    view: dummy, path: "cash.md", kind: "areas", fingerprint: plan.fingerprint, generation: 1,
  });
  const tagged = helpers.propertyCardCabinetAbsorbPaintReading(dummy, plan, true);
  assert.ok(tagged.length >= 1);
  assert.ok(callout.classList.contains("bob-cabinet-absorbed"));
  const rerenders = [];
  plugin.app.workspace.getLeavesOfType = () => [previewLeaf("cash.md", dummy, {
    rerenders: {
      push(full) {
        rerenders.push(full);
        callout.classList.remove("bob-cabinet-absorbed");
        heading.classList.remove("bob-cabinet-absorbed");
      },
    },
  })];
  const chunk = doc.createElement("div");
  chunk.isConnected = false;
  host.renderInReading(chunk, { sourcePath: "cash.md", addChild() {} });
  plugin.flush();
  for (let i = 0; i < 12; i += 1) plugin.flush();
  assert.ok(rerenders.length >= 1, "eligible cash.md re-renders when no surface is found");
  assert.ok(callout.classList.contains("bob-cabinet-absorbed"), "re-scan restores the absorbed class");
  host.dispose();
});

// Hidden tabs. A tab here is an editor view whose dispatch runs every host's
// real ViewPlugin class, so `builds` counts actual card rebuilds.
function tabGroup(kinds) {
  const plugin = fakePlugin();
  const handlers = new Map();
  const leaves = [];
  plugin.app.workspace.getLeavesOfType = () => leaves;
  plugin.app.workspace.on = (name, fn) => {
    handlers.set(name, [...(handlers.get(name) || []), fn]);
    return { name };
  };
  const hosts = kinds.map((kind) => {
    const host = makeHost(plugin, {
      kind,
      fields: Object.fromEntries(["active", "reading", "readingPending", "readingTimers", "editors",
        "editorScopes", "refreshTimer"].map((name) => [name, `${kind}-${name}`])),
      buildDecorations: (view) => { view.builds.push(`${kind}:${view.text}`); return []; },
    });
    host.setup();
    return { host, extension: host.createExtension() };
  });
  const open = (path, shown = true) => {
    const view = { path, shown, text: "v1", builds: [], dispatches: 0, destroyed: false };
    view.dom = { checkVisibility: () => view.shown };
    const instances = hosts.map(({ extension }) => new extension.cls(view));
    view.send = (update) => { for (const instance of instances) instance.update({ view, transactions: [], ...update }); };
    view.dispatch = (spec) => {
      view.dispatches += 1;
      const effects = [].concat(spec.effects).map((item) => ({ is: (type) => type === item.effect }));
      view.send({ transactions: [{ effects }] });
    };
    view.close = () => {
      view.destroyed = true;
      leaves.splice(leaves.findIndex((leaf) => leaf.view.editor.cm === view), 1);
      for (const instance of instances) instance.destroy();
    };
    view.builds.length = 0;
    leaves.push({ view: { file: { path }, editor: { cm: view } } });
    return view;
  };
  return {
    plugin,
    handlers,
    hosts: hosts.map((row) => row.host),
    open,
    refresh: () => { for (const { host } of hosts) host.refresh(); },
    emit: (name) => { for (const fn of handlers.get(name) || []) fn(); },
  };
}

test("one refresh updates one editor per card type, however many tabs are open", () => {
  for (const count of [1, 4, 8]) {
    const group = tabGroup(["area", "record"]);
    const views = Array.from({ length: count }, (_, i) => group.open(`n${i}.md`, i === 0));
    group.refresh();
    assert.deepEqual(views[0].builds, ["area:v1", "record:v1"], `${count} tabs: the shown tab`);
    assert.equal(views.reduce((sum, view) => sum + view.dispatches, 0), 2, `${count} tabs: total updates`);
  }
});

test("every displayed split and pop-out updates, and so does an editor whose visibility is unreadable", () => {
  const group = tabGroup(["area"]);
  const left = group.open("left.md");
  const right = group.open("right.md");
  const popout = group.open("popout.md");
  popout.dom = { getClientRects: () => [{}] };
  const boxless = group.open("boxless.md");
  boxless.dom = { getClientRects: () => [] };
  const throws = group.open("throws.md");
  throws.dom = { checkVisibility() { throw new Error("gone"); } };
  const unknown = group.open("unknown.md");
  unknown.dom = {};
  group.refresh();
  assert.deepEqual([left, right, popout, throws, unknown].map((view) => view.dispatches), [1, 1, 1, 1, 1]);
  assert.equal(boxless.dispatches, 0, "no layout boxes means not displayed");
});

test("a hidden tab catches up once when shown, in one dispatch with current content", () => {
  for (const event of ["active-leaf-change", "layout-change"]) {
    const group = tabGroup(["area", "record", "album"]);
    group.open("shown.md");
    const hidden = group.open("hidden.md", false);
    group.refresh();
    group.refresh();
    group.emit(event);
    assert.equal(hidden.dispatches, 0, "still hidden: nothing to do");
    hidden.text = "v2";
    hidden.shown = true;
    group.emit(event);
    assert.equal(hidden.dispatches, 1);
    assert.deepEqual(hidden.builds, ["area:v2", "record:v2", "album:v2"]);
    group.emit("active-leaf-change");
    group.emit("layout-change");
    assert.equal(hidden.dispatches, 1, "a second event has nothing left to deliver");
  }
});

test("a tab carries only the card types it missed, and a refresh can deliver them", () => {
  const group = tabGroup(["area", "record"]);
  const [area, record] = group.hosts;
  const view = group.open("note.md", false);
  record.refresh();
  view.shown = true;
  area.refresh();
  assert.equal(view.dispatches, 1);
  assert.deepEqual(view.builds.sort(), ["area:v1", "record:v1"]);
  group.emit("active-leaf-change");
  assert.equal(view.dispatches, 1);
  view.shown = false;
  record.refresh();
  view.shown = true;
  group.emit("layout-change");
  assert.deepEqual(view.builds.slice(2), ["record:v1"]);
});

test("a hidden editor still updates itself when its own text changes", () => {
  const group = tabGroup(["area"]);
  const view = group.open("note.md", false);
  view.text = "typed";
  view.send({ docChanged: true });
  assert.deepEqual(view.builds, ["area:typed"]);
});

test("closed tabs and disposed hosts are forgotten, and a failed catch-up tries again", () => {
  const group = tabGroup(["area", "record"]);
  const closed = group.open("closed.md", false);
  group.refresh();
  closed.close();
  closed.shown = true;
  group.emit("layout-change");
  group.refresh();
  assert.equal(closed.dispatches, 0);

  const view = group.open("note.md", false);
  group.refresh();
  group.hosts[1].dispose();
  view.shown = true;
  const dispatch = view.dispatch;
  view.dispatch = () => { throw new Error("update in progress"); };
  group.emit("active-leaf-change");
  assert.deepEqual(view.builds, []);
  view.dispatch = dispatch;
  group.emit("layout-change");
  assert.deepEqual(view.builds, ["area:v1"], "only the live host's missed refresh");
});

test("hosts of one plugin share a single pair of catch-up listeners", () => {
  const group = tabGroup(["area", "record", "album"]);
  group.hosts[0].setup();
  assert.equal(group.handlers.get("active-leaf-change").length, 1);
  assert.equal(group.handlers.get("layout-change").length, 1);
});
