// The day and period card tests' world: Obsidian and CodeMirror stubs, a small
// DOM, a fake vault, and Live Preview and Reading panes that mount real cards.
// Shared by the title-block and snooze-pill tests.
const Module = require("node:module");

class TestPlugin {
  constructor(app) { this.app = app; }
  registerEditorExtension(extension) { (this.extensions ||= []).push(extension); }
  registerMarkdownPostProcessor(handler, order) { (this.postProcessors ||= []).push({ handler, order }); }
  registerEvent(ref) { (this.events ||= []).push(ref); return ref; }
  addCommand(command) { return command; }
}

const editorInfoField = { info: true };
const editorLivePreviewField = { live: true };
const StateEffect = { define: () => { const type = { of(value) { return { type, value, is: (other) => other === type }; } }; return type; } };
const StateField = { define: (spec) => ({ stateField: true, spec }) };
class WidgetType {}
class RangeSetBuilder { constructor() { this.ranges = []; } add(from, to, value) { this.ranges.push({ from, to, value }); } finish() { return { ranges: this.ranges }; } }
const Decoration = {
  none: { ranges: [] },
  widget: (spec) => ({ spec }),
  replace: (spec) => ({ spec, range(from, to) { return { from, to, value: this }; } }),
  set: (ranges) => ({ ranges }),
};
const EditorView = {
  decorations: { from: (field, get) => ({ facet: "decorations", field, get }) },
  editorAttributes: { of: (value) => value, from: (field, get) => ({ facet: "editorAttributes", field, get }) },
  updateListener: { of: (listener) => ({ listener }) },
};
// Obsidian's Keymap.isModEvent: Mod opens a tab, Mod+Alt a split.
const Keymap = {
  isModEvent: (event) => {
    const mod = Boolean(event?.ctrlKey || event?.metaKey);
    if (mod && event?.altKey) return "split";
    return mod ? "tab" : false;
  },
};
const originalLoad = Module._load;
Module._load = function loadWithStubs(request, parent, isMain) {
  if (request === "obsidian") return {
    MarkdownRenderChild: class { constructor(el) { this.containerEl = el; } load() {} unload() { this.unloaded = true; } },
    Notice: class {}, Plugin: TestPlugin, Platform: { isDesktopApp: true }, Keymap,
    parseYaml: (text) => JSON.parse(text), normalizePath: (value) => value,
    editorInfoField, editorLivePreviewField,
  };
  if (request === "@codemirror/state") return { Prec: { highest: (value) => value }, StateEffect, StateField, RangeSetBuilder };
  if (request === "@codemirror/view") return {
    Decoration, WidgetType, EditorView, ViewPlugin: { fromClass: (cls, options) => ({ cls, options }) },
  };
  return originalLoad.call(this, request, parent, isMain);
};
const LedgerToolsPlugin = require("../plugins/bob-ledger-tools/main.js");
const { helpers: H } = LedgerToolsPlugin;
Module._load = originalLoad;

const TODAY = "2026-11-20";
const DAY = "2026/20261120.md";
const WEEK = "2026/2026-W47.md";
const QUARTER = "2026/2026-Q4.md";
const YEAR = "2026.md";
const SLOT = "bob-property-card-title-slot";
const OWNS = "bob-property-card-owns-title";
const OWNED_ROW = "bob-property-card-owned-property";

// ---- Fake DOM -------------------------------------------------------------

class FakeText {
  constructor(text, doc) { this.nodeType = 3; this.nodeValue = String(text); this.ownerDocument = doc; this.parentNode = null; }
  get textContent() { return this.nodeValue; }
  set textContent(value) { this.nodeValue = String(value); }
  contains(node) { return node === this; }
}

class FakeNode {
  constructor(tag, doc) {
    this.tagName = String(tag).toUpperCase();
    this.nodeType = 1;
    this.ownerDocument = doc;
    this.parentNode = null;
    this.childNodes = [];
    this.attrs = new Map();
    this.listeners = new Map();
    this.style = {};
    this.root = false;
    const self = this;
    this.classList = {
      add(...names) { const xs = new Set(self.className.split(/\s+/).filter(Boolean)); for (const name of names) xs.add(name); self.setAttribute("class", [...xs].join(" ")); },
      remove(...names) { self.setAttribute("class", self.className.split(/\s+/).filter((x) => x && !names.includes(x)).join(" ")); },
      contains(name) { return self.className.split(/\s+/).includes(name); },
    };
  }
  get className() { return this.getAttribute("class") || ""; }
  set className(value) { this.setAttribute("class", value); }
  get children() { return this.childNodes.filter((node) => node.nodeType === 1); }
  get firstChild() { return this.childNodes[0] || null; }
  get textContent() { return this.childNodes.map((node) => node.textContent).join(""); }
  set textContent(value) { this.childNodes = []; this.appendChild(new FakeText(value, this.ownerDocument)); }
  get isConnected() { let node = this; while (node) { if (node.root) return true; node = node.parentNode; } return false; }
  get nextElementSibling() { const xs = this.parentNode?.children || []; const i = xs.indexOf(this); return i >= 0 ? xs[i + 1] || null : null; }
  get parentElement() { return this.parentNode; }
  setAttribute(name, value) { this.attrs.set(name, String(value)); }
  getAttribute(name) { return this.attrs.has(name) ? this.attrs.get(name) : null; }
  removeAttribute(name) { this.attrs.delete(name); }
  hasAttribute(name) { return this.attrs.has(name); }
  appendChild(node) { return this.insertBefore(node, null); }
  insertBefore(node, anchor) {
    if (anchor && anchor.parentNode !== this) throw new Error("anchor is not a child");
    node.parentNode?.removeChild?.(node);
    const index = anchor ? this.childNodes.indexOf(anchor) : this.childNodes.length;
    this.childNodes.splice(index, 0, node);
    node.parentNode = this;
    this.ownerDocument.inserts += 1;
    return node;
  }
  removeChild(node) { const i = this.childNodes.indexOf(node); if (i >= 0) this.childNodes.splice(i, 1); node.parentNode = null; return node; }
  remove() { this.parentNode?.removeChild(this); }
  contains(node) { return node === this || this.childNodes.some((child) => child.contains(node)); }
  addEventListener(type, callback) { const list = this.listeners.get(type) || []; list.push(callback); this.listeners.set(type, list); }
  fire(type, extra = {}) {
    const event = { type, button: 0, target: this, defaultPrevented: false, stopped: false, ...extra };
    event.preventDefault = () => { event.defaultPrevented = true; };
    event.stopPropagation = () => { event.stopped = true; };
    let node = this;
    while (node && !event.stopped) {
      for (const listener of node.listeners?.get?.(type) || []) listener(event);
      node = node.parentNode;
    }
    return event;
  }
  getBoundingClientRect() { return { top: 0, bottom: 40, left: 0, right: 300, height: 40, width: 300 }; }
  matches(selector) {
    return String(selector).split(",").some((raw) => {
      const part = raw.trim();
      const tag = /^([a-z][a-z0-9-]*)/i.exec(part)?.[1];
      if (tag && this.tagName !== tag.toUpperCase()) return false;
      const cls = part.replace(/\[[^\]]*\]/g, "").match(/\.[\w-]+/g) || [];
      const attrs = [...part.matchAll(/\[([\w-]+)(?:="([^"]*)")?\]/g)];
      if (!tag && !cls.length && !attrs.length) return false;
      if (!cls.every((name) => this.classList.contains(name.slice(1)))) return false;
      return attrs.every(([, name, value]) => (value === undefined ? this.hasAttribute(name) : this.getAttribute(name) === value));
    });
  }
  closest(selector) { let node = this; while (node) { if (node.nodeType === 1 && node.matches(selector)) return node; node = node.parentNode; } return null; }
  querySelectorAll(selector) {
    const found = [];
    const walk = (node) => { for (const child of node.children) { if (child.matches(selector)) found.push(child); walk(child); } };
    walk(this);
    return found;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
}

function makeDoc({ textNodes = true } = {}) {
  const doc = { inserts: 0, mutation: [], activeElement: null };
  doc.createElement = (tag) => new FakeNode(tag, doc);
  if (textNodes) doc.createTextNode = (text) => new FakeText(text, doc);
  doc.defaultView = {
    MutationObserver: class {
      constructor(callback) { this.callback = callback; this.targets = []; doc.mutation.push(this); }
      observe(target, options) { this.targets.push({ target, options }); }
      disconnect() { this.targets = []; }
      fire() { if (this.targets.length) this.callback([], this); }
    },
    ResizeObserver: class { observe() {} disconnect() {} },
  };
  doc.body = doc.createElement("body");
  doc.body.root = true;
  return doc;
}

function el(doc, tag, cls, parent, ...kids) {
  const node = doc.createElement(tag);
  if (cls) node.setAttribute("class", cls);
  if (parent) parent.appendChild(node);
  for (const kid of kids) node.appendChild(typeof kid === "string" ? doc.createTextNode(kid) : kid);
  return node;
}

function anchorEl(doc, target, text) {
  const node = el(doc, "a", "internal-link", null, text);
  node.setAttribute("data-href", target);
  return node;
}

function fireObservers(doc) { for (const observer of doc.mutation) observer.fire(); }
const order = (parent) => parent.children.map((node) => node.className.split(/\s+/)[0]);
const flush = async (times = 4) => { for (let i = 0; i < times; i += 1) await new Promise((resolve) => setImmediate(resolve)); };

// ---- Fixtures ---------------------------------------------------------------

const DAY_NAV = "[[2026/20261119|prev]] · [[2026/2026-W47|W47]] · [[2026/20261121|next]]";
const WEEK_NAV = "[[2026/2026-W46|‹ W46]] · [[2026/2026-Q4|↑ 2026-Q4]] · [[2026/2026-W48|W48 ›]]";
const WEEK_KIDS = "[[2026/20261116|Mon Nov 16]] · [[2026/20261117|Tue 17]] · [[2026/20261118|Wed 18]] · [[2026/20261119|Thu 19]] · [[2026/20261120|Fri 20]] · [[2026/20261121|Sat 21]] · [[2026/20261122|Sun 22]]";
const QUARTER_NAV = "[[2026/2026-Q3|‹ Q3]] · [[2026|↑ 2026]] · [[2027/2027-Q1|2027-Q1 ›]]";
const QUARTER_KIDS = Array.from({ length: 14 }, (_, i) => `[[2026/2026-W${40 + i}|W${40 + i}]]`).join(" · ");
const YEAR_NAV = "[[2025|‹ 2025]] · [[all_time|↑ All time]] · [[2027|2027 ›]]";
const YEAR_KIDS = "[[2026/2026-Q1|Q1]] · [[2026/2026-Q2|Q2]] · [[2026/2026-Q3|Q3]] · [[2026/2026-Q4|Q4]]";

function note(fields, body) {
  return `---\n${JSON.stringify(fields)}\n---\n\n${body}`;
}

const BODIES = {
  [DAY]: `# 2026-11-20 Fri\n\n${DAY_NAV}\n\n- [x] #task [[gtd_daily]] ^gtd\n`,
  [WEEK]: `# 2026-W47 · Nov 16 – 22\n\n${WEEK_NAV}\n\n${WEEK_KIDS}\n\n\`\`\`bob-stats-strip\n\`\`\`\n`,
  [QUARTER]: `# 2026-Q4 · W40–W53 · Sep 28, 2026 – Jan 3, 2027\n\n${QUARTER_NAV}\n\n${QUARTER_KIDS}\n`,
  [YEAR]: `# 2026 · Dec 29, 2025 – Jan 3, 2027 · 53 weeks\n\n${YEAR_NAV}\n\n${YEAR_KIDS}\n`,
};

function fakeApp(doc) {
  const files = new Map();
  const caches = new Map();
  const disk = new Map();
  const opened = [];
  const commandsRun = [];
  const app = {
    document: doc,
    vault: {
      getAbstractFileByPath: (path) => files.get(path) || null,
      async read(file) { return disk.get(file.path); },
    },
    metadataCache: {
      getFileCache: (file) => caches.get(file.path) || null,
      getFirstLinkpathDest: (target) => files.get(`${String(target).replace(/\.md$/i, "")}.md`) || null,
      on: () => ({}),
    },
    workspace: {
      leaves: [],
      getLeavesOfType() { return this.leaves; },
      on: () => ({}),
      openLinkText(...args) { opened.push(args); return Promise.resolve(); },
      setActiveLeaf(leaf, options) { this.active = { leaf, options }; },
    },
    commands: {
      commands: {},
      executeCommandById(id) { commandsRun.push(id); return true; },
    },
  };
  const seed = (path, fields = {}, body = BODIES[path] || "Body.\n") => {
    files.set(path, { path, extension: "md" });
    caches.set(path, { frontmatter: JSON.parse(JSON.stringify(fields)) });
    disk.set(path, note(fields, body));
  };
  return { app, files, caches, disk, opened, commandsRun, seed };
}

function makePlugin(world) {
  const plugin = new LedgerToolsPlugin(world.app);
  const timers = new Map();
  let next = 0;
  plugin.albumSetTimeout = (fn, ms) => { const id = ++next; timers.set(id, { fn, ms }); return id; };
  plugin.albumClearTimeout = (id) => timers.delete(id);
  plugin.intentionCardToday = () => TODAY;
  plugin.setupIntentionCard();
  const run = () => { for (const [id, timer] of Array.from(timers.entries())) { timers.delete(id); timer.fn(); } };
  return { plugin, timers, run };
}

async function world(paths = [DAY], fields = {}) {
  const doc = makeDoc();
  const w = fakeApp(doc);
  for (const path of [DAY, WEEK, QUARTER, YEAR, "2026/20261119.md", "2026/20261121.md", "2026/2026-W46.md", "2026/2026-W48.md"]) {
    w.seed(path, fields[path] || {});
  }
  const { plugin, timers, run } = makePlugin(w);
  for (const path of paths) await plugin.intentionCardEnsureSource(path);
  return { doc, ...w, plugin, timers, run };
}

// Live Preview: leaf > .markdown-source-view.is-live-preview > .cm-editor >
// .cm-scroller > .cm-sizer > (inline title, Properties, content).
function livePane(doc, w, path, { mode = "live" } = {}) {
  const leafEl = el(doc, "div", "workspace-leaf-content", doc.body);
  const source = el(doc, "div", "markdown-source-view mod-cm6 is-live-preview", leafEl);
  const scope = el(doc, "div", "cm-editor", source);
  const scroller = el(doc, "div", "cm-scroller", scope);
  const sizer = el(doc, "div", "cm-sizer", scroller);
  const title = el(doc, "div", "inline-title", sizer, path);
  const properties = el(doc, "div", "metadata-container", sizer);
  for (const key of ["intentions", "aliases"]) {
    const row = el(doc, "div", "metadata-property", properties);
    row.setAttribute("data-property-key", key);
  }
  const content = el(doc, "div", "cm-contentContainer", sizer);
  const reading = el(doc, "div", "markdown-reading-view", leafEl);
  const preview = el(doc, "div", "markdown-preview-view markdown-rendered", reading);
  const previewSizer = el(doc, "div", "markdown-preview-sizer", preview);
  const header = el(doc, "div", "mod-header", previewSizer);
  el(doc, "div", "inline-title", header, path);
  const previewProps = el(doc, "div", "metadata-container", header);
  const previewRow = el(doc, "div", "metadata-property", previewProps);
  previewRow.setAttribute("data-property-key", "intentions");
  const field = H.propertyCardTitleOwnershipExtension();
  const fields = new Map([[field, H.propertyCardTitleFieldCreate()]]);
  const view = { dom: scope, scrollDOM: scroller, contentDOM: content, dispatched: [], measures: 0, path, live: true };
  const stateFor = () => ({
    doc: Object.assign(fakeCmDoc(w.disk.get(view.path) || ""), { toString: () => w.disk.get(view.path) || "" }),
    selection: { ranges: [{ from: 0, to: 0 }] },
    field(which) {
      if (which === editorLivePreviewField) return view.live;
      if (which === editorInfoField) return { file: { path: view.path } };
      return fields.has(which) ? fields.get(which) : undefined;
    },
  });
  view.state = stateFor();
  view.dispatch = (spec) => {
    view.dispatched.push(spec);
    const nextState = stateFor();
    fields.set(field, H.propertyCardTitleFieldReduce(fields.get(field), { effects: [].concat(spec.effects || []), docChanged: false, state: nextState, startState: view.state }));
    view.state = nextState;
  };
  view.requestMeasure = () => { view.measures += 1; };
  view.owner = () => fields.get(field).owner;
  const leaf = {
    mode,
    view: {
      containerEl: leafEl,
      file: { path },
      editor: { cm: view },
      previewMode: { containerEl: reading, renderer: { headers: 0, updateHeader() { this.headers += 1; } } },
      getMode: () => (leaf.mode === "reading" ? "preview" : "source"),
      getState: () => ({ source: leaf.mode === "source" }),
    },
  };
  w.app.workspace.leaves.push(leaf);
  return { leaf, leafEl, scope, sizer, title, properties, content, view, preview, previewSizer, header, previewProps };
}

function fakeCmDoc(text) {
  const lines = [];
  const separator = /\r\n|\r|\n/g;
  let cursor = 0;
  let match;
  while ((match = separator.exec(text))) {
    lines.push({ text: text.slice(cursor, match.index), from: cursor, to: match.index });
    cursor = match.index + match[0].length;
  }
  lines.push({ text: text.slice(cursor), from: cursor, to: text.length });
  return { lines: lines.length, length: text.length, line: (n) => ({ number: n, ...lines[n - 1] }) };
}

// Reading sections for the daily fixture: H1, nav paragraph, task list.
function readingSections(doc, pane) {
  const h1Section = el(doc, "div", "el-h1", pane.previewSizer);
  const h1 = el(doc, "h1", "", h1Section, "2026-11-20 Fri");
  const navSection = el(doc, "div", "el-p", pane.previewSizer);
  const nav = el(doc, "p", "", navSection,
    anchorEl(doc, "2026/20261119", "prev"), " · ", anchorEl(doc, "2026/2026-W47", "W47"), " · ", anchorEl(doc, "2026/20261121", "next"));
  const taskSection = el(doc, "div", "el-ul", pane.previewSizer);
  el(doc, "ul", "", taskSection, el(doc, "li", "", null, "gtd"));
  return { h1Section, h1, navSection, nav, taskSection };
}

function model(w, path) {
  return w.plugin.intentionCardModelFor(path, w.disk.get(path));
}

module.exports = {
  editorLivePreviewField, Keymap, TODAY, DAY, WEEK, QUARTER, YEAR, SLOT, OWNS, OWNED_ROW, makeDoc, el,
  fireObservers, order, flush, WEEK_NAV, note, BODIES, fakeApp, makePlugin, world, livePane, readingSections,
  model, H, LedgerToolsPlugin,
};
