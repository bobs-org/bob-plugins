// Unit tests for bob-cli-10y.3 (plugin-basket-card-chips):
// |⚑ tokenization, flag_tasks[] & navigation.flagged decode, session mark
// basket & ordinals, non-netted subtotals & smart titles, Alt+M / Alt+Shift+M
// marking, cursor-persistent amber gutter rail, floating staging pill,
// BankFlagCardModal + close-key parity + guarded [Undo], live & reading flag
// chips (including mobile metadataCache fallback), and task-link-marks |⚑ exclusion.
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const test = require("node:test");

const editorInfoField = { _bankFlagField: "info" };
const editorLivePreviewField = { _bankFlagField: "live" };

class StubWidgetType {}
class StubRangeSetBuilder {
  constructor() { this.adds = []; }
  add(from, to, value) { this.adds.push({ from, to, value }); }
  finish() { return { _decorations: true, adds: this.adds.slice() }; }
}
const StubDecoration = {
  none: { _decorationNone: true },
  replace: (spec) => ({ replace: true, ...spec }),
  line: (spec) => ({ line: true, ...spec }),
  widget: (spec) => ({ widget: true, ...spec }),
};
const StubStateEffect = {
  define: () => {
    const type = {};
    type.of = (value) => ({ value, is: (other) => other === type });
    return type;
  },
};
const StubViewPlugin = { fromClass: (cls, options) => ({ cls, options }) };
const stubSyntaxTree = () => ({ resolveInner: () => null });

class StubTextNode {
  constructor(value, doc) {
    this.nodeType = 3;
    this.nodeValue = String(value);
    this.ownerDocument = doc;
    this.parentNode = null;
  }
  get textContent() { return this.nodeValue; }
}

class StubElement {
  constructor(tag, doc) {
    this.nodeType = 1;
    this.tagName = String(tag || "div").toUpperCase();
    this.nodeName = this.tagName;
    this.ownerDocument = doc;
    this.childNodes = [];
    this.parentNode = null;
    this.className = "";
    this.attrs = {};
    this.listeners = new Map();
    this.disabled = false;
    this.value = "";
    this.focused = false;
    this.selectedAll = false;
    this.classList = {
      contains: (name) => this.className.split(/\s+/).includes(name),
      add: (name) => {
        if (!this.classList.contains(name)) this.className = `${this.className} ${name}`.trim();
      },
      remove: (name) => {
        this.className = this.className.split(/\s+/).filter((p) => p && p !== name).join(" ");
      },
    };
  }
  addClass(name) { this.classList.add(name); }
  setAttribute(name, value) {
    this.attrs[name] = String(value);
    if (name === "class") this.className = String(value);
  }
  getAttribute(name) { return name === "class" ? this.className : (this.attrs[name] ?? null); }
  removeAttribute(name) { delete this.attrs[name]; }
  appendChild(node) {
    if (node.parentNode && node.parentNode.removeChild) node.parentNode.removeChild(node);
    node.parentNode = this;
    this.childNodes.push(node);
    return node;
  }
  insertBefore(node, ref) {
    if (node.parentNode && node.parentNode.removeChild) node.parentNode.removeChild(node);
    node.parentNode = this;
    const idx = this.childNodes.indexOf(ref);
    if (idx < 0) this.childNodes.push(node);
    else this.childNodes.splice(idx, 0, node);
    return node;
  }
  removeChild(node) {
    const idx = this.childNodes.indexOf(node);
    if (idx >= 0) this.childNodes.splice(idx, 1);
    node.parentNode = null;
    return node;
  }
  empty() { this.childNodes = []; }
  replaceChildren(...nodes) {
    this.childNodes = [];
    for (const node of nodes) this.appendChild(node);
  }
  get firstChild() { return this.childNodes[0] || null; }
  get nextSibling() {
    if (!this.parentNode) return null;
    const idx = this.parentNode.childNodes.indexOf(this);
    return idx >= 0 ? (this.parentNode.childNodes[idx + 1] || null) : null;
  }
  get previousSibling() {
    if (!this.parentNode) return null;
    const idx = this.parentNode.childNodes.indexOf(this);
    return idx > 0 ? (this.parentNode.childNodes[idx - 1] || null) : null;
  }
  get textContent() { return this.childNodes.map((n) => n.textContent || "").join(""); }
  set textContent(value) {
    this.childNodes = [];
    if (value !== null && value !== undefined && value !== "") {
      this.appendChild(this.ownerDocument.createTextNode(String(value)));
    }
  }
  addEventListener(type, fn) {
    const list = this.listeners.get(type) || [];
    list.push(fn);
    this.listeners.set(type, list);
  }
  removeEventListener(type, fn) {
    this.listeners.set(type, (this.listeners.get(type) || []).filter((f) => f !== fn));
  }
  dispatchEvent(event) {
    if (!event.target) event.target = this;
    for (const fn of (this.listeners.get(event.type) || []).slice()) fn(event);
  }
  click() {
    this.dispatchEvent({
      type: "click",
      target: this,
      preventDefault() {},
      stopPropagation() {},
    });
  }
  focus() { this.focused = true; if (this.ownerDocument) this.ownerDocument.activeElement = this; }
  select() { this.selectedAll = true; }
  contains(node) {
    let cur = node;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentNode;
    }
    return false;
  }
  closest(selector) {
    const parts = selector.split(",").map((s) => s.trim()).filter(Boolean);
    let cur = this;
    while (cur) {
      if (cur.nodeType === 1 && parts.some((part) => {
        if (part.startsWith(".")) return cur.classList.contains(part.slice(1));
        if (part.startsWith("[") && part.endsWith("]")) return cur.getAttribute(part.slice(1, -1)) !== null;
        return cur.tagName.toLowerCase() === part.toLowerCase();
      })) return cur;
      cur = cur.parentNode;
    }
    return null;
  }
  querySelectorAll(selector) {
    const wanted = selector.split(",").map((p) => p.trim()).filter(Boolean);
    const out = [];
    const stack = [...this.childNodes];
    while (stack.length) {
      const node = stack.shift();
      if (node.nodeType !== 1) continue;
      if (wanted.some((part) => {
        const attrMatch = part.match(/\[([^\]=]+)(?:="([^"]*)")?\]/g) || [];
        let base = part.replace(/\[[^\]]+\]/g, "");
        const classes = base.match(/\.[A-Za-z0-9_-]+/g) || [];
        const tagPart = base.replace(/\.[A-Za-z0-9_-]+/g, "").trim().toLowerCase();
        if (tagPart && tagPart !== "*" && node.tagName.toLowerCase() !== tagPart) return false;
        if (!classes.every((c) => node.classList.contains(c.slice(1)))) return false;
        for (const attr of attrMatch) {
          const m = attr.match(/^\[([^\]=]+)(?:="([^"]*)")?\]$/);
          if (!m) return false;
          const val = node.getAttribute(m[1]);
          if (val === null) return false;
          if (m[2] !== undefined && val !== m[2]) return false;
        }
        return true;
      })) out.push(node);
      stack.push(...(node.childNodes || []));
    }
    return out;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
}

class StubDocument {
  constructor() {
    this.body = new StubElement("body", this);
    this.activeElement = null;
    this.listeners = new Map();
  }
  createElement(tag) { return new StubElement(tag, this); }
  createTextNode(value) { return new StubTextNode(value, this); }
  createTreeWalker(root) {
    const nodes = [];
    const visit = (node) => {
      for (const child of node.childNodes || []) {
        if (child.nodeType === 3) nodes.push(child);
        else visit(child);
      }
    };
    visit(root);
    let idx = 0;
    return { nextNode: () => nodes[idx++] || null };
  }
  addEventListener(type, fn) {
    const list = this.listeners.get(type) || [];
    list.push(fn);
    this.listeners.set(type, list);
  }
  removeEventListener(type, fn) {
    this.listeners.set(type, (this.listeners.get(type) || []).filter((f) => f !== fn));
  }
  dispatchKey(event) {
    for (const fn of (this.listeners.get("keydown") || []).slice()) fn(event);
  }
}

class StubModal {
  constructor(app) {
    this.app = app;
    const doc = (app && app.document) || new StubDocument();
    this.modalEl = doc.createElement("div");
    this.contentEl = doc.createElement("div");
    this.modalEl.appendChild(this.contentEl);
    this.scope = {
      handlers: [],
      register: (mods, key, fn) => {
        const entry = { mods, key, fn };
        this.scope.handlers.push(entry);
        return entry;
      },
      unregister: (entry) => {
        this.scope.handlers = this.scope.handlers.filter((item) => item !== entry);
      },
    };
  }
  open() { this.onOpen?.(); }
  close() { this.onClose?.(); }
}

class StubPlugin {
  constructor(app) { this.app = app; }
  addCommand(cmd) { (this.commands ||= []).push(cmd); }
  registerEditorExtension(ext) { (this.extensions ||= []).push(ext); }
  registerMarkdownPostProcessor(handler, order) { (this.postProcessors ||= []).push({ handler, order }); }
  registerEvent(ref) { (this.events ||= []).push(ref); }
  register(fn) { (this.cleanups ||= []).push(fn); }
  registerInterval(h) { return h; }
}

class StubNotice {
  constructor(message, duration) {
    this.message = String(message);
    this.duration = duration;
    this.hidden = false;
    const doc = new StubDocument();
    this.noticeEl = doc.createElement("div");
    this.noticeEl.createEl = (tag, opts = {}) => {
      const el = doc.createElement(tag);
      if (opts.cls) el.className = opts.cls;
      if (opts.text) el.textContent = opts.text;
      this.noticeEl.appendChild(el);
      return el;
    };
    StubNotice.instances.push(this);
  }
  hide() { this.hidden = true; }
}
StubNotice.instances = [];

class StubMarkdownView {}

let mockPlatform = { isDesktopApp: true, isMobile: false, isMacOS: true };
const entryPath = require.resolve("../plugins/bob-ledger-tools/main.js");
function loadPlugin() {
  const originalLoad = Module._load;
  Module._load = function (request, ...args) {
    if (request === "obsidian") {
      return {
        Modal: StubModal,
        Notice: StubNotice,
        Plugin: StubPlugin,
        MarkdownView: StubMarkdownView,
        Platform: mockPlatform,
        normalizePath: (v) => v,
        parseYaml: (t) => JSON.parse(t),
        editorInfoField,
        editorLivePreviewField,
      };
    }
    if (request === "@codemirror/state") {
      return { Prec: { highest: (v) => v }, StateEffect: StubStateEffect, RangeSetBuilder: StubRangeSetBuilder };
    }
    if (request === "@codemirror/view") {
      return {
        ViewPlugin: StubViewPlugin,
        Decoration: StubDecoration,
        WidgetType: StubWidgetType,
        EditorView: { updateListener: { of: (fn) => fn } },
        keymap: { of: (v) => v },
      };
    }
    if (request === "@codemirror/language") return { syntaxTree: stubSyntaxTree };
    return originalLoad.call(this, request, ...args);
  };
  try {
    delete require.cache[entryPath];
    return require(entryPath);
  } finally {
    Module._load = originalLoad;
  }
}

const LedgerToolsPlugin = loadPlugin();
const H = LedgerToolsPlugin.helpers;

function makeDoc(text) {
  const lines = text.replace(/^\uFEFF/, "").split(/\n/);
  let pos = 0;
  const table = lines.map((line, idx) => {
    const from = pos;
    const to = from + line.length;
    pos = to + 1;
    return { from, to, text: line, number: idx + 1 };
  });
  return {
    lines: table.length,
    length: pos > 0 ? pos - 1 : 0,
    line(n) { return table[n - 1]; },
    lineAt(offset) {
      for (const line of table) {
        if (offset >= line.from && offset <= line.to) return line;
      }
      return table[table.length - 1];
    },
    sliceString() { return text; },
    toString() { return text; },
  };
}

function makeCmView(pathName, text, options = {}) {
  const doc = makeDoc(text);
  return {
    state: {
      doc,
      selection: { ranges: options.selection || [{ from: 0, to: 0 }] },
      field(field) {
        if (field === editorLivePreviewField) return options.sourceMode ? false : true;
        if (field === editorInfoField) return { file: { path: pathName } };
        return null;
      },
      _tree: options.tree || { resolveInner: () => null },
    },
    visibleRanges: [{ from: 0, to: doc.length }],
    dispatched: [],
    dispatch(tr) { this.dispatched.push(tr); },
  };
}

function sha256(text) {
  return crypto.createHash("sha256").update(Buffer.from(text, "utf8")).digest("hex");
}

function makeEditor(initialText, cursor = { line: 0, ch: 0 }, selections = null) {
  let text = initialText;
  let cur = cursor;
  let sels = selections;
  const cmStub = {
    state: {
      vim: {
        insertMode: false,
        visualMode: false,
        visualLine: false,
        visualBlock: false,
        replaceMode: false,
        inputState: { prefixRepeat: [], motionRepeat: [], keyBuffer: [] },
      },
    },
    getCursor() { return cur; },
  };
  return {
    cm: { cm: cmStub },
    cmStub,
    getValue() { return text; },
    setValue(next) { text = next; },
    getLine(idx) { return text.split("\n")[idx] ?? ""; },
    getCursor(which) {
      if (which === "head" && sels && sels[0]) return sels[0].head;
      return cur;
    },
    setCursor(next) {
      cur = next;
      sels = [{ anchor: next, head: next }];
    },
    listSelections() { return sels || [{ anchor: cur, head: cur }]; },
    setSelections(next) { sels = next; },
  };
}

function makeAppAndFiles(initialFiles = {}, options = {}) {
  const doc = options.doc || new StubDocument();
  const files = new Map();
  for (const [p, content] of Object.entries(initialFiles)) {
    files.set(p, { path: p, basename: p.split("/").pop().replace(/\.md$/i, ""), extension: "md", content });
  }
  const caches = new Map(Object.entries(options.caches || {}));
  const jumps = [];
  const defaultPlugins = options.plugins || {
    "bob-navigation-hotkeys": {
      api: {
        recordJump(from, to) {
          jumps.push({ from, to });
          return true;
        },
      },
    },
  };
  const workspaceHandlers = {};
  const leaves = [];
  const openLinks = [];

  const app = {
    document: doc,
    vault: {
      getAbstractFileByPath: (p) => files.get(p) || null,
      getMarkdownFiles: () => Array.from(files.values()),
      read: async (f) => files.get(f.path).content,
      cachedRead: async (f) => files.get(f.path).content,
      modify: async (f, next) => {
        files.get(f.path).content = next;
      },
      adapter: {
        readBinary: async (p) => Buffer.from(files.get(p).content, "utf8"),
        write: async (p, next) => { files.get(p).content = next; },
      },
      on: (name, fn) => ({ name, fn }),
    },
    metadataCache: {
      getFirstLinkpathDest: (target, _source) => {
        const clean = String(target || "").replace(/\.md$/i, "").replace(/^\.\//, "");
        return files.get(`${clean}.md`) || files.get(target) || null;
      },
      getFileCache: (file) => (file ? (caches.get(file.path) || null) : null),
      getCache: (p) => caches.get(p) || null,
      on: (name, fn) => ({ name, fn }),
    },
    workspace: {
      on: (name, fn) => { (workspaceHandlers[name] ||= []).push(fn); return { name, fn }; },
      getLeavesOfType: () => leaves,
      getActiveViewOfType: () => (options.activeView || null),
      activeLeaf: options.activeView ? { view: options.activeView } : null,
      openLinkText: async (linktext, sourcePath, newLeaf) => {
        openLinks.push({ linktext, sourcePath, newLeaf });
      },
      getLeaf: () => ({ openFile: async () => {} }),
    },
    plugins: { plugins: defaultPlugins },
  };
  return { app, doc, files, leaves, openLinks, caches, workspaceHandlers, jumps };
}

function keyEvent(key, code, opts = {}) {
  return {
    type: "keydown",
    key,
    code,
    altKey: opts.altKey === true,
    ctrlKey: opts.ctrlKey === true,
    metaKey: opts.metaKey === true,
    shiftKey: opts.shiftKey === true,
    repeat: opts.repeat === true,
    isComposing: false,
    keyCode: opts.keyCode || 0,
    target: opts.target || null,
    defaultPrevented: false,
    preventDefault() { this.defaultPrevented = true; },
    stopPropagation() { this.stopped = true; },
    stopImmediatePropagation() { this.stoppedImmediate = true; },
  };
}

// ---------------------------------------------------------------------------
// 1. |⚑ Tokenization, noteEditable, and subscription offset
// ---------------------------------------------------------------------------
test("bankParseRowTail parses |⚑ links into flagLinks while keeping noteEditable true", () => {
  const line = "- [ ] $4.79 Amazon Reta [cat:: shopping] [[kelly#^flag-a8c31f20|⚑]] — posted charge ^bank-a1b2c3d4";
  const token = H.bankTokenizeLine(line);
  assert.ok(token);
  assert.equal(token.flagLinks.length, 1);
  assert.equal(token.flagLinks[0].target, "kelly");
  assert.equal(token.flagLinks[0].blockId, "flag-a8c31f20");
  assert.equal(token.flagLinks[0].span.text, "[[kelly#^flag-a8c31f20|⚑]]");
  assert.equal(token.links.length, 1);
  assert.equal(token.bareFlagSpan, null);
  assert.equal(token.bareFlagged, false);
  assert.equal(token.note, "posted charge");
  assert.equal(token.noteEditable, true);
  assert.equal(token.bankId, "a1b2c3d4");

  const multi = H.bankTokenizeLine("- [x] $9.99 Dupe [[cash#^flag-11111111|⚑]] [[kelly#^flag-22222222|⚑]] ^bank-deadbeef");
  assert.equal(multi.flagLinks.length, 2);
  assert.equal(multi.bareFlagSpan, null);

  const bare = H.bankTokenizeLine("- [ ] $5.00 Thing ⚑ — look ^bank-12345678");
  assert.equal(bare.flagLinks.length, 0);
  assert.equal(bare.bareFlagged, true);
  assert.equal(bare.bareFlagSpan.text, "⚑");
  assert.equal(bare.flagSpan.text, "⚑");
  assert.equal(bare.note, "look");

  const nonFlag = H.bankTokenizeLine("- [ ] $5.00 Thing [[kelly#^other|see]] [[kelly|⚑]] ^bank-12345678");
  assert.equal(nonFlag.flagLinks.length, 0);

  // Subscription ghost chip inserts before |⚑ link.
  const subOffset = H.bankSubscriptionInsertOffset(token, line.length);
  assert.equal(subOffset, token.flagLinks[0].span.start);
});

// ---------------------------------------------------------------------------
// 2. Decode flag_tasks[], navigation.flagged, and list -F
// ---------------------------------------------------------------------------
test("bankDecodeReport and bankDecodeList handle flag_tasks[], navigation.flagged, and -F", () => {
  const reportPayload = {
    ok: true,
    schema_version: 1,
    today: "2026-12-19",
    categories: [],
    accounts: [],
    issues: { errors: 0, warnings: 0 },
    period: { kind: "month", key: "2026-12", start: "2026-12-01", end: "2026-12-31", label: "December 2026", so_far: true, note: null },
    totals: {
      out_cents: 479, in_cents: 0, net_cents: -479, refund_cents: 0,
      transfer_out_cents: 0, transfer_in_cents: 0, cash_out_cents: 0,
      cash_traced_cents: 0, unclassified_out_cents: 0, unclassified_in_cents: 0,
    },
    breakdown: [],
    days: [{
      date: "2026-12-16",
      heading: "## Wed Dec 16",
      path: "bank/2026-12.md",
      line: 7,
      out_cents: 479,
      in_cents: 0,
      waiting: 1,
      flagged: 1,
      rows: [{
        path: "bank/2026-12.md",
        line: 8,
        date: "2026-12-16",
        account: "checking",
        cents: -479,
        payee: "Amazon Reta",
        category: "shopping",
        links: ["[[kelly#^flag-a8c31f20|⚑]]"],
        note: null,
        flagged: true,
        flag_tasks: [{ target: "kelly", path: "kelly.md", id: "flag-a8c31f20", status: "open", title: "Verify charge" }],
        acknowledged: false,
        id: "a1b2c3d4",
        origin: "imported",
      }],
    }],
    waiting: { period: 1, all: 1, oldest: "2026-12-16" },
    coverage: { tracked_since: null, imported_through: null, start: null, through: "2026-12-31", complete: true },
    navigation: {
      waiting: { path: "bank/2026-12.md", line: 8, date: "2026-12-16" },
      first: { path: "bank/2026-12.md", line: 7, date: "2026-12-16" },
      flagged: { path: "bank/2026-12.md", line: 8, date: "2026-12-16" },
      months: ["bank/2026-12.md"],
    },
    flagged: 1,
  };
  const decoded = H.bankDecodeReport(JSON.stringify(reportPayload), "");
  assert.equal(decoded.ok, true);
  assert.deepEqual(decoded.report.navigation.flagged, { path: "bank/2026-12.md", line: 8, date: "2026-12-16" });
  assert.equal(decoded.report.days[0].rows[0].flag_tasks.length, 1);
  assert.equal(decoded.report.days[0].rows[0].flag_tasks[0].status, "open");

  assert.deepEqual(H.bankBuildArgs({ command: "list", flagged: true }), ["bank", "list", "-F", "-f", "json"]);
  const listDecoded = H.bankDecodeList(JSON.stringify({
    ok: true,
    schema_version: 1,
    today: "2026-12-19",
    filter: "flagged",
    month: null,
    categories: [],
    accounts: [],
    days: [{ path: "bank/2026-12.md", line: 7, date: "2026-12-16", heading: "## Wed Dec 16", rows: [] }],
    counts: { rows: 0, waiting: 0, flagged: 0 },
  }), "");
  assert.equal(listDecoded.ok, true);
  assert.equal(listDecoded.report.filter, "flagged");
});

// ---------------------------------------------------------------------------
// 3. Session basket persistence, ordinals, non-netted subtotals & smart title
// ---------------------------------------------------------------------------
test("BankFlagBasket preserves ordinals, handles case-insensitive IDs, typed rows, and live edits", () => {
  const basket = new H.BankFlagBasket();
  const r1 = H.bankTokenizeLine("- [ ] $20.00 Amazon Reta ^bank-A1B2C3D4");
  const r2 = H.bankTokenizeLine("- [x] +$5.00 Refund Co");
  const r3 = H.bankTokenizeLine("- [ ] $3.50 Coffee Shop ^bank-99887766");

  basket.toggle(H.bankFlagEntryFromToken(r1, { path: "bank/2026-11.md", line: 8, date: "2026-11-16", lineText: "- [ ] $20.00 Amazon Reta ^bank-A1B2C3D4" }));
  basket.toggle(H.bankFlagEntryFromToken(r2, { path: "bank/2026-12.md", line: 9, date: "2026-12-17", lineText: "- [x] +$5.00 Refund Co" }));
  basket.toggle(H.bankFlagEntryFromToken(r3, { path: "bank/2026-12.md", line: 10, date: "2026-12-18", lineText: "- [ ] $3.50 Coffee Shop ^bank-99887766" }));

  const listed = basket.list();
  assert.equal(listed.length, 3);
  assert.deepEqual(listed.map((i) => [i.ordinal, i.total]), [[1, 3], [2, 3], [3, 3]]);

  // Case-insensitive lookup by lowercase bankId finds r1.
  assert.equal(basket.entryForRow({ bankId: "a1b2c3d4" }).ordinal, 1);

  // Live edit in bank/2026-11.md updates category and note on r1 while keeping ordinal 1/3.
  const editedSource = "---\nmonth: 2026-11\n---\n\n## Mon Nov 16\n- [x] $20.00 Amazon Reta [cat:: shopping] — order 123 ^bank-a1b2c3d4\n";
  assert.equal(basket.syncFromSource("bank/2026-11.md", editedSource), true);
  assert.equal(basket.get("id:a1b2c3d4").category, "shopping");
  assert.equal(basket.get("id:a1b2c3d4").note, "order 123");
  assert.equal(basket.get("id:a1b2c3d4").line, 6);

  // Removing row 2 renumbers row 3 to 2/2.
  basket.removeByKey(H.bankFlagRowKey({ path: "bank/2026-12.md", lineText: "- [x] +$5.00 Refund Co" }));
  assert.equal(basket.entryForRow({ bankId: "99887766" }).ordinal, 2);
  assert.equal(basket.entryForRow({ bankId: "99887766" }).total, 2);
});

test("non-netted subtotals and smart titles match bob bank flag", () => {
  const rows = [
    { path: "bank/2026-12.md", line: 9, date: "2026-12-17", cents: 500, payee: "Refund Co" },
    { path: "bank/2026-12.md", line: 8, date: "2026-12-16", cents: -2000, payee: "Amazon #1" },
  ];
  assert.equal(H.bankFlagFormatTotals(rows), "$20.00 out · +$5.00 in");
  assert.equal(
    H.bankFlagSmartTitle(rows, "double charge"),
    "Amazon ＃1 + Refund Co · Dec 16–Dec 17 · 2 bank rows · $20.00 out, +$5.00 in · double charge",
  );
  assert.equal(
    H.bankFlagSmartTitle([rows[1]]),
    "Amazon ＃1 · Dec 16 · $20.00",
  );
});

// ---------------------------------------------------------------------------
// 4. Alt+M / Alt+Shift+M marking (single, Visual, N<Alt+M>) and staging pill
// ---------------------------------------------------------------------------
test("Alt+M marks cursor row, Visual selection, and Vim counted range; Alt+Shift+M clears; Esc never clears", () => {
  const monthText = [
    "---",
    "month: 2026-12",
    "---",
    "",
    "## Wed Dec 16",
    "- [ ] $4.79 Row One ^bank-11111111",
    "- [ ] $8.00 Row Two ^bank-22222222",
    "- [ ] $9.00 Row Three ^bank-33333333",
  ].join("\n");
  const editor = makeEditor(monthText, { line: 5, ch: 2 });
  const doc = new StubDocument();
  const container = doc.createElement("div");
  const viewContent = doc.createElement("div");
  viewContent.addClass("view-content");
  const cmEditorEl = doc.createElement("div");
  cmEditorEl.addClass("cm-editor");
  viewContent.appendChild(cmEditorEl);
  container.appendChild(viewContent);

  const view = { file: { path: "bank/2026-12.md" }, editor, containerEl: container };
  const { app, leaves } = makeAppAndFiles({ "bank/2026-12.md": monthText }, { doc, activeView: view });
  leaves.push({ view });

  const plugin = new LedgerToolsPlugin(app, {});
  plugin.applyMarkGateClass = () => {};
  plugin.registerMarkGatePopoutSync = () => {};
  plugin.setupBankMarks();
  plugin.setupBankFlagging();

  // macOS Option+M sends event.key = "µ" with event.code = "KeyM" and altKey = true.
  const optM = keyEvent("µ", "KeyM", { altKey: true, target: cmEditorEl });
  doc.dispatchKey(optM);
  assert.equal(optM.defaultPrevented, true);
  assert.equal(plugin.bankFlagBasket.count(), 1);
  assert.ok(container.querySelector(".bob-bank-staging-bar"));
  assert.match(container.querySelector(".bob-bank-staging-summary").textContent, /1 marked/);

  // Bare Escape in editor never clears marks.
  const esc = keyEvent("Escape", "Escape", { target: cmEditorEl });
  doc.dispatchKey(esc);
  assert.equal(plugin.bankFlagBasket.count(), 1);

  // Vim counted 2<Alt+M> starting at line 6 (0-based) marks rows 2 and 3.
  editor.setCursor({ line: 6, ch: 0 });
  editor.cmStub.state.vim.inputState.prefixRepeat = ["2"];
  const countedM = keyEvent("µ", "KeyM", { altKey: true, target: cmEditorEl });
  doc.dispatchKey(countedM);
  assert.equal(plugin.bankFlagBasket.count(), 3);
  assert.equal(editor.cmStub.state.vim.inputState.prefixRepeat.length, 0);

  // Expand preview in staging pill and click remove on item 2.
  container.querySelector(".bob-bank-staging-summary").click();
  const previewRows = container.querySelectorAll(".bob-bank-staging-preview-row");
  assert.equal(previewRows.length, 3);
  previewRows[1].querySelector(".bob-bank-staging-preview-rm").click();
  assert.equal(plugin.bankFlagBasket.count(), 2);

  // Alt+Shift+M clears marks and removes staging bar.
  const clearM = keyEvent("Â", "KeyM", { altKey: true, shiftKey: true, target: cmEditorEl });
  doc.dispatchKey(clearM);
  assert.equal(plugin.bankFlagBasket.count(), 0);
  assert.equal(container.querySelector(".bob-bank-staging-bar"), null);

  // Visual linewise selection across rows 1..2 marks both rows.
  editor.cmStub.state.vim.visualMode = true;
  editor.setSelections([{ anchor: { line: 5, ch: 0 }, head: { line: 7, ch: 0 } }]);
  const visM = keyEvent("m", "KeyM", { altKey: true, target: cmEditorEl });
  doc.dispatchKey(visM);
  assert.equal(plugin.bankFlagBasket.count(), 2);
  plugin.teardownBankFlagging();
});

function monthFlagFixture(options = {}) {
  const monthText = options.text || [
    "---",
    "month: 2026-12",
    "---",
    "",
    "## Wed Dec 16",
    "- [ ] $4.79 Row One ^bank-11111111",
    "- [ ] $8.00 Row Two ^bank-22222222",
  ].join("\n");
  const path = options.path || "bank/2026-12.md";
  const editor = makeEditor(monthText, options.cursor || { line: 5, ch: 2 });
  if (options.vim === false) {
    editor.cmStub.state.vim = null;
  } else if (options.vim) {
    Object.assign(editor.cmStub.state.vim, options.vim);
  }
  const doc = new StubDocument();
  const container = doc.createElement("div");
  const viewContent = doc.createElement("div");
  viewContent.addClass("view-content");
  const cmEditorEl = doc.createElement("div");
  cmEditorEl.addClass("cm-editor");
  viewContent.appendChild(cmEditorEl);
  container.appendChild(viewContent);
  const view = { file: { path }, editor, containerEl: container };
  const files = { [path]: monthText };
  if (options.extraFiles) Object.assign(files, options.extraFiles);
  const { app, leaves } = makeAppAndFiles(files, { doc, activeView: view });
  leaves.push({ view });
  const plugin = new LedgerToolsPlugin(app, {});
  plugin.applyMarkGateClass = () => {};
  plugin.registerMarkGatePopoutSync = () => {};
  plugin.setupBankMarks();
  plugin.setupBankFlagging();
  let opened = 0;
  plugin.bankFlagOpenModal = () => {
    opened += 1;
    return true;
  };
  return {
    plugin,
    editor,
    doc,
    view,
    cmEditorEl,
    opened: () => opened,
    reset() { opened = 0; },
  };
}

test("non-Normal bank-note Alt+F opens the Flag Card; Normal, modal, and defaultPrevented skip", () => {
  const normal = monthFlagFixture();
  const skip = keyEvent("ƒ", "KeyF", { altKey: true, target: normal.cmEditorEl });
  normal.doc.dispatchKey(skip);
  assert.equal(normal.opened(), 0);
  assert.equal(skip.defaultPrevented, false);
  normal.plugin.teardownBankFlagging();

  const insert = monthFlagFixture({ vim: { insertMode: true } });
  const optF = keyEvent("ƒ", "KeyF", { altKey: true, target: insert.cmEditorEl });
  insert.doc.dispatchKey(optF);
  assert.equal(insert.opened(), 1);
  assert.equal(optF.defaultPrevented, true);
  insert.reset();
  const ctrlAlt = keyEvent("ƒ", "KeyF", { altKey: true, ctrlKey: true, target: insert.cmEditorEl });
  insert.doc.dispatchKey(ctrlAlt);
  assert.equal(insert.opened(), 0);
  const shiftF = keyEvent("ƒ", "KeyF", { altKey: true, shiftKey: true, target: insert.cmEditorEl });
  insert.doc.dispatchKey(shiftF);
  assert.equal(insert.opened(), 0);
  insert.plugin.teardownBankFlagging();

  const visual = monthFlagFixture({ vim: { visualMode: true } });
  const visF = keyEvent("f", "KeyF", { altKey: true, target: visual.cmEditorEl });
  visual.doc.dispatchKey(visF);
  assert.equal(visual.opened(), 1);
  visual.plugin.teardownBankFlagging();

  const noVim = monthFlagFixture({ vim: false });
  const plainF = keyEvent("ƒ", "KeyF", { altKey: true, target: noVim.cmEditorEl });
  noVim.doc.dispatchKey(plainF);
  assert.equal(noVim.opened(), 1);
  noVim.plugin.teardownBankFlagging();

  const prevented = monthFlagFixture({ vim: { insertMode: true } });
  const already = keyEvent("ƒ", "KeyF", { altKey: true, target: prevented.cmEditorEl });
  already.defaultPrevented = true;
  prevented.doc.dispatchKey(already);
  assert.equal(prevented.opened(), 0);
  prevented.plugin.teardownBankFlagging();

  const modal = monthFlagFixture({ vim: { insertMode: true } });
  const modalEl = modal.doc.createElement("div");
  modalEl.addClass("modal");
  const fromCard = keyEvent("ƒ", "KeyF", { altKey: true, target: modalEl });
  modal.doc.dispatchKey(fromCard);
  assert.equal(modal.opened(), 0);
  modal.plugin.teardownBankFlagging();
});

test("Insert-mode bank.md Alt+F opens the Flag Card when marks are staged", () => {
  const hub = monthFlagFixture({
    path: "bank.md",
    text: "# Bank\n",
    cursor: { line: 0, ch: 0 },
    vim: { insertMode: true },
  });
  const empty = keyEvent("ƒ", "KeyF", { altKey: true, target: hub.cmEditorEl });
  hub.doc.dispatchKey(empty);
  assert.equal(hub.opened(), 0);

  const token = H.bankTokenizeLine("- [ ] $4.79 Row One ^bank-11111111");
  hub.plugin.bankFlagBasket.toggle(H.bankFlagEntryFromToken(token, {
    path: "bank/2026-12.md",
    line: 6,
    date: "2026-12-16",
    lineText: "- [ ] $4.79 Row One ^bank-11111111",
  }));
  assert.equal(hub.plugin.bankFlagBasket.count(), 1);
  const staged = keyEvent("ƒ", "KeyF", { altKey: true, target: hub.cmEditorEl });
  hub.doc.dispatchKey(staged);
  assert.equal(hub.opened(), 1);
  assert.equal(staged.defaultPrevented, true);
  hub.plugin.teardownBankFlagging();

  const hubNormal = monthFlagFixture({
    path: "bank.md",
    text: "# Bank\n",
    cursor: { line: 0, ch: 0 },
  });
  const token2 = H.bankTokenizeLine("- [ ] $4.79 Row One ^bank-11111111");
  hubNormal.plugin.bankFlagBasket.toggle(H.bankFlagEntryFromToken(token2, {
    path: "bank/2026-12.md",
    line: 6,
    date: "2026-12-16",
    lineText: "- [ ] $4.79 Row One ^bank-11111111",
  }));
  const skip = keyEvent("ƒ", "KeyF", { altKey: true, target: hubNormal.cmEditorEl });
  hubNormal.doc.dispatchKey(skip);
  assert.equal(hubNormal.opened(), 0);
  hubNormal.plugin.teardownBankFlagging();
});

// ---------------------------------------------------------------------------
// 5. Cursor-persistent amber gutter rail, ordinal pill, and live/reading chips
// ---------------------------------------------------------------------------
test("Live Preview emits cursor-persistent amber rail and state-aware BankFlagChipWidget; Reading view wraps cleanly", () => {
  const noteText = [
    "---",
    "month: 2026-12",
    "---",
    "",
    "## Wed Dec 16",
    "- [x] $4.79 Amazon Reta [[kelly#^flag-11111111|⚑]] ^bank-aaaa1111",
    "- [ ] $8.00 Coffee [[cash#^flag-22222222|⚑]] ^bank-bbbb2222",
    "- [ ] $9.00 Cafe [[cash#^flag-33333333|⚑]] ^bank-cccc3333",
    "- [ ] $11.00 Mystery [[cash#^flag-missing|⚑]] ^bank-dddd4444",
    "- [ ] $6.00 Manual ⚑ ^bank-eeee5555",
  ].join("\n");

  const { app, doc } = makeAppAndFiles({
    "bank/2026-12.md": noteText,
    "kelly.md": "- [ ] #task Long investigative task title over eighteen chars ^flag-11111111\n",
    "cash.md": "- [x] #task Done task ^flag-22222222\n- [-] #task Cancelled task ^flag-33333333\n",
  }, {
    doc: new StubDocument(),
    caches: {
      "kelly.md": {
        blocks: { "flag-11111111": { id: "flag-11111111", position: { start: { line: 0 } } } },
        listItems: [{ task: " ", position: { start: { line: 0 } } }],
      },
      "cash.md": {
        blocks: {
          "flag-22222222": { id: "flag-22222222", position: { start: { line: 0 } } },
          "flag-33333333": { id: "flag-33333333", position: { start: { line: 1 } } },
        },
        listItems: [
          { task: "x", position: { start: { line: 0 } } },
          { task: "-", position: { start: { line: 1 } } },
        ],
      },
    },
  });

  const plugin = new LedgerToolsPlugin(app, {});
  plugin.applyMarkGateClass = () => {};
  plugin.registerMarkGatePopoutSync = () => {};
  plugin.setupBankMarks();
  plugin.setupBankFlagging();

  // Attach JSON report with full titles for the open/done/cancelled rows.
  plugin.bankMarkReports = new Map([["2026-12", {
    days: [{
      date: "2026-12-16",
      path: "bank/2026-12.md",
      rows: [
        {
          path: "bank/2026-12.md", line: 6, date: "2026-12-16", payee: "Amazon Reta", cents: -479, id: "aaaa1111",
          flag_tasks: [{ target: "kelly", path: "kelly.md", id: "flag-11111111", status: "open", title: "Long investigative task title over eighteen chars" }],
        },
        {
          path: "bank/2026-12.md", line: 7, date: "2026-12-16", payee: "Coffee", cents: -800, id: "bbbb2222",
          flag_tasks: [{ target: "cash", path: "cash.md", id: "flag-22222222", status: "done", title: "Done task" }],
        },
        {
          path: "bank/2026-12.md", line: 8, date: "2026-12-16", payee: "Cafe", cents: -900, id: "cccc3333",
          flag_tasks: [{ target: "cash", path: "cash.md", id: "flag-33333333", status: "cancelled", title: "Cancelled task" }],
        },
        {
          path: "bank/2026-12.md", line: 9, date: "2026-12-16", payee: "Mystery", cents: -1100, id: "dddd4444",
          flag_tasks: [{ target: "cash", path: "cash.md", id: "flag-missing", status: "missing", title: "" }],
        },
      ],
    }],
  }]]);

  // Stage row 1 (acked) and place cursor directly on row 1!
  const row1 = H.bankTokenizeSource("bank/2026-12.md", noteText).rows[0];
  const row2 = H.bankTokenizeSource("bank/2026-12.md", noteText).rows[1];
  plugin.bankFlagBasket.toggle(H.bankFlagEntryFromToken(row1, { path: "bank/2026-12.md" }));
  plugin.bankFlagBasket.toggle(H.bankFlagEntryFromToken(row2, { path: "bank/2026-12.md" }));

  const row1Pos = makeDoc(noteText).line(row1.line);
  const decos = plugin.buildBankMarkDecorations(makeCmView("bank/2026-12.md", noteText, {
    selection: [{ from: row1Pos.from + 4, to: row1Pos.from + 4 }],
  }));

  // Cursor line (row 1) MUST still carry bob-bank-mark-staged Decoration.line!
  const row1LineDeco = decos.adds.find((a) => a.from === row1Pos.from && a.value && a.value.line);
  assert.ok(row1LineDeco, "cursor line keeps staged gutter rail");
  assert.match(row1LineDeco.value.class, /bob-bank-mark-staged/);

  // Off-cursor row 2 carries inline ordinal pill "⚑ 2/2".
  const row2Line = makeDoc(noteText).line(row2.line);
  const stagedPill = decos.adds.find((a) => a.from === row2Line.to && a.value && a.value.widget instanceof H.BankStagedPillWidget);
  assert.ok(stagedPill);
  assert.equal(stagedPill.value.widget.label, "⚑ 2/2");

  // Flag chips render for done (⚑ ✓), cancelled (⚑ ✕), missing (⚑ missing?), and bare ⚑ tooltip.
  const widgets = decos.adds.map((a) => a.value && a.value.widget).filter(Boolean);
  const flagChips = widgets.filter((w) => w instanceof H.BankFlagChipWidget);
  assert.deepEqual(flagChips.map((w) => w.model.label), ["⚑ ✓", "⚑ ✕", "⚑ missing?"]);
  const bareFlagWidget = widgets.find((w) => w.kind === "flag");
  assert.equal(bareFlagWidget.tooltip, "Manual flag — press Alt+F to create a follow-up task");

  // Mobile fallback renders open chip from metadataCache without JSON report.
  plugin.bankMarkReports = new Map();
  plugin.bankMarkReport = null;
  const offCursor = plugin.buildBankMarkDecorations(makeCmView("bank/2026-12.md", noteText, {
    selection: [{ from: 0, to: 0 }],
  }));
  const mobileChips = offCursor.adds
    .map((a) => a.value && a.value.widget)
    .filter((w) => w instanceof H.BankFlagChipWidget);
  assert.equal(mobileChips[0].model.status, "open");
  assert.equal(mobileChips[0].model.tone, "amber");
  assert.equal(mobileChips[1].model.label, "⚑ ✓");
  assert.equal(mobileChips[2].model.label, "⚑ ✕");
  assert.equal(mobileChips[3].model.label, "⚑ missing?");

  // Reading view wraps a.internal-link and restores cleanly.
  const root = doc.createElement("div");
  const li = doc.createElement("li");
  li.appendChild(doc.createTextNode("$4.79 Amazon Reta "));
  const anchor = doc.createElement("a");
  anchor.setAttribute("class", "internal-link");
  anchor.setAttribute("data-href", "kelly#^flag-11111111");
  anchor.appendChild(doc.createTextNode("⚑"));
  li.appendChild(anchor);
  root.appendChild(li);
  plugin.bankMarkReadingSource = () => noteText;
  plugin.renderBankMarksIn(root, {
    sourcePath: "bank/2026-12.md",
    getSectionInfo: () => ({ lineStart: 5 }),
  });
  assert.ok(li.classList.contains("bob-bank-mark-staged"));
  const renderedBtn = li.querySelector(".bob-bank-mark-flag-chip");
  assert.ok(renderedBtn);
  assert.equal(renderedBtn.getAttribute("data-flag-status"), "open");
  H.bankRestoreMarkHosts(root);
  assert.equal(li.querySelector(".bob-bank-mark-flag-chip"), null);
  assert.equal(li.querySelectorAll("a.internal-link").length, 1);
  assert.equal(li.classList.contains("bob-bank-mark-staged"), false);
});

// ---------------------------------------------------------------------------
// 6. task-link-marks skips |⚑ on bank/YYYY-MM.md rows while bankMarksEnabled()
// ---------------------------------------------------------------------------
test("task-link-marks skips |⚑ on bank rows while bankMarksEnabled() is true and falls back when toggled off", () => {
  const bankNote = [
    "---",
    "month: 2026-12",
    "---",
    "",
    "## Wed Dec 16",
    "- [ ] $4.79 Amazon Reta [[kelly#^flag-11111111|⚑]] [[kelly#^plain-99999999|ref]] ^bank-aaaa1111",
    "- Non-row bullet [[kelly#^flag-11111111|⚑]]",
  ].join("\n");
  const { app, doc } = makeAppAndFiles({
    "bank/2026-12.md": bankNote,
    "kelly.md": "- [ ] #task Investigate ^flag-11111111\n- [ ] #task Ref task ^plain-99999999\n",
  }, {
    doc: new StubDocument(),
    caches: {
      "kelly.md": {
        blocks: {
          "flag-11111111": { id: "flag-11111111", position: { start: { line: 0 } } },
          "plain-99999999": { id: "plain-99999999", position: { start: { line: 1 } } },
        },
        listItems: [
          { task: " ", position: { start: { line: 0 } } },
          { task: " ", position: { start: { line: 1 } } },
        ],
        tags: [
          { tag: "#task", position: { start: { line: 0 } } },
          { tag: "#task", position: { start: { line: 1 } } },
        ],
      },
    },
  });

  const plugin = new LedgerToolsPlugin(app, {});
  plugin.applyMarkGateClass = () => {};
  plugin.registerMarkGatePopoutSync = () => {};
  plugin.setupBankMarks();
  plugin.setupTaskLinkMarks();

  // Live Preview: bank row skips |⚑ while keeping non-flag link; non-row bullet keeps |⚑ ring.
  const lpOn = plugin.buildTaskLinkMarkDecorations(makeCmView("bank/2026-12.md", bankNote), "init");
  const linktextsOn = lpOn.adds.map((a) => a.value.widget.linktext);
  assert.deepEqual(linktextsOn, ["kelly#^plain-99999999", "kelly#^flag-11111111"]);

  // Toggle bank marks off -> Live Preview falls back to ◯ for |⚑ on bank row too!
  plugin.toggleBankMarks();
  assert.equal(plugin.bankMarksEnabled(), false);
  const lpOff = plugin.buildTaskLinkMarkDecorations(makeCmView("bank/2026-12.md", bankNote), "refresh");
  const linktextsOff = lpOff.adds.map((a) => a.value.widget.linktext);
  assert.deepEqual(linktextsOff, ["kelly#^flag-11111111", "kelly#^plain-99999999", "kelly#^flag-11111111"]);

  // Reading view: skips |⚑ on bank row when bankMarksEnabled() is true, adds ◯ when false.
  plugin.toggleBankMarks();
  assert.equal(plugin.bankMarksEnabled(), true);
  const article = doc.createElement("div");
  const rowLi = doc.createElement("li");
  rowLi.appendChild(doc.createTextNode("$4.79 Amazon Reta "));
  const flagAnchor = doc.createElement("a");
  flagAnchor.setAttribute("class", "internal-link");
  flagAnchor.setAttribute("data-href", "kelly#^flag-11111111");
  flagAnchor.appendChild(doc.createTextNode("⚑"));
  rowLi.appendChild(flagAnchor);
  article.appendChild(rowLi);

  plugin.renderTaskLinkMarksIn(article, { sourcePath: "bank/2026-12.md" });
  assert.equal(article.querySelectorAll(".bob-task-link-mark").length, 0);

  plugin.toggleBankMarks();
  assert.equal(plugin.bankMarksEnabled(), false);
  plugin.renderTaskLinkMarksIn(article, { sourcePath: "bank/2026-12.md" });
  assert.equal(article.querySelectorAll(".bob-task-link-mark").length, 1);
});

// ---------------------------------------------------------------------------
// 7. BankFlagCardModal interactions, close-key parity, and guarded [Undo]
// ---------------------------------------------------------------------------
test("BankFlagCardModal handles row removal, overlap warnings, mode/destination switching, close keys, and draft preservation", async () => {
  const doc = new StubDocument();
  const { app, openLinks } = makeAppAndFiles({
    "bank.md": "---\nparent: \"[[cash]]\"\n---\n",
    "cash.md": "---\ntype: [[area]]\n---\n## Tasks\n",
    "kelly.md": "---\ntype: [[area]]\n---\n## Tasks\n",
  }, { doc });

  const submissions = [];
  const row1 = {
    path: "bank/2026-12.md", line: 6, date: "2026-12-16", cents: -1000, payee: "Acme",
    bankId: "11111111", lineText: "- [ ] $10.00 Acme ^bank-11111111",
    flagTasks: [{ target: "kelly", path: "kelly.md", id: "flag-99999999", status: "open", title: "Existing probe" }],
  };
  const row2 = {
    path: "bank/2026-12.md", line: 7, date: "2026-12-17", cents: 250, payee: "Refund",
    bankId: "22222222", lineText: "- [x] +$2.50 Refund ^bank-22222222",
    flagTasks: [],
  };
  const plugin = {
    bankFlagSavedDraft: null,
    bankFlagSaveDraft(d) { this.bankFlagSavedDraft = d; },
    bankFlagModalClosed() {},
  };

  const modal = new H.BankFlagCardModal(app, {
    plugin,
    rows: [row1, row2],
    fromBasket: false,
    defaultHome: "cash",
    hasKelly: true,
    recentHomes: ["projects/taxes"],
    existingTasks: [{
      key: "kelly.md#flag-99999999", path: "kelly.md", route: "kelly",
      id: "flag-99999999", targetSpec: "kelly#^flag-99999999",
      title: "Existing probe", rowCount: 1, alreadyLinkedToSelected: true,
    }, {
      key: "cash.md#flag-88888888", path: "cash.md", route: "cash",
      id: "flag-88888888", targetSpec: "cash#^flag-88888888",
      title: "Other inquiry", rowCount: 2, alreadyLinkedToSelected: false,
    }],
    areas: [{ path: "cash.md", stem: "cash", title: "Cash" }, { path: "kelly.md", stem: "kelly", title: "Kelly" }],
    projects: [{ path: "projects/taxes.md", stem: "taxes", title: "Taxes", state: "open" }],
    onSubmit: async (payload) => { submissions.push(payload); return { ok: true }; },
    onOpenTask: async (task) => { await app.workspace.openLinkText(`${task.path}#${task.id}`, "", false); },
  });
  modal.open();

  assert.equal(modal.selectedHome, "cash");
  assert.equal(modal.mode, "new");
  assert.match(modal.contentEl.querySelector(".bob-bank-flag-subtotals").textContent, /\$10\.00 out · \+\$2\.50 in/);
  assert.ok(modal.contentEl.querySelector(".bob-bank-flag-overlap-warning"));

  // Removing row 1 updates header and unedited title live.
  modal.contentEl.querySelector('[data-flag-remove="id:11111111"]').click();
  assert.equal(modal.rows.length, 1);
  assert.equal(modal.titleValue, "Refund · Dec 17 · +$2.50");

  // Removing the last row disables submit without falling back to cursor row.
  modal.contentEl.querySelector('[data-flag-remove="id:22222222"]').click();
  assert.equal(modal.rows.length, 0);
  assert.equal(modal.canSubmit(), false);
  assert.equal(modal.contentEl.querySelector('[data-flag-submit="stay"]').disabled, true);

  // Open a fresh modal to test Other... picker + Ctrl+Tab + q close parity + draft preservation.
  const modal2 = new H.BankFlagCardModal(app, {
    plugin,
    rows: [row2],
    defaultHome: "cash",
    hasKelly: true,
    existingTasks: [{
      key: "cash.md#flag-88888888", path: "cash.md", route: "cash",
      id: "flag-88888888", targetSpec: "cash#^flag-88888888",
      title: "Other inquiry", rowCount: 2, alreadyLinkedToSelected: false,
    }],
    areas: [{ path: "cash.md", stem: "cash", title: "Cash" }],
    projects: [{ path: "projects/taxes.md", stem: "taxes", title: "Taxes", state: "open" }],
    onSubmit: async (payload) => { submissions.push(payload); return { ok: true }; },
  });
  modal2.open();
  modal2.titleInputEl.value = "Custom edited title";
  modal2.titleInputEl.dispatchEvent({ type: "input" });

  // Open Other... area/project picker and back out with Ctrl+[.
  modal2.contentEl.querySelector('[data-flag-home-other="true"]').click();
  assert.equal(modal2.homePickerOpen, true);
  // Typing q inside picker filter input must NOT close modal.
  const qInFilter = keyEvent("q", "KeyQ", { target: modal2.homePickerInputEl });
  modal2.handleKeyDown(qInFilter);
  assert.equal(modal2.closed, false);

  // Ctrl+[ backs out from picker to main card without closing modal.
  const ctrlBracket = keyEvent("[", "BracketLeft", { ctrlKey: true, target: modal2.homePickerInputEl });
  modal2.scope.handlers.forEach((hnd) => hnd.fn(ctrlBracket));
  assert.equal(modal2.homePickerOpen, false);
  assert.equal(modal2.closed, false);

  // q outside text inputs closes modal and saves draft title.
  const qOutside = keyEvent("q", "KeyQ", { target: modal2.contentEl });
  modal2.scope.handlers.forEach((hnd) => hnd.fn(qOutside));
  assert.equal(modal2.closed, true);
  assert.equal(plugin.bankFlagSavedDraft.title, "Custom edited title");
  assert.equal(plugin.bankFlagSavedDraft.titleEdited, true);

  // Reopen with draft -> preserves edited title while resetting default mode & cash home; Ctrl+Tab switches to append; Shift+Enter submits with jump.
  const modal3 = new H.BankFlagCardModal(app, {
    plugin,
    rows: [row2],
    defaultHome: "cash",
    hasKelly: true,
    draft: plugin.bankFlagSavedDraft,
    existingTasks: [{
      key: "cash.md#flag-88888888", path: "cash.md", route: "cash",
      id: "flag-88888888", targetSpec: "cash#^flag-88888888",
      title: "Other inquiry", rowCount: 2, alreadyLinkedToSelected: false,
    }],
    onSubmit: async (payload) => { submissions.push(payload); return { ok: true }; },
  });
  modal3.open();
  assert.equal(modal3.titleValue, "Custom edited title");
  modal3.handleKeyDown(keyEvent("Tab", "Tab", { ctrlKey: true, target: modal3.contentEl }));
  assert.equal(modal3.mode, "append");
  await modal3.submit(true);
  assert.equal(submissions.length, 1);
  assert.equal(submissions[0].mode, "append");
  assert.equal(submissions[0].append, "cash#^flag-88888888");
  assert.equal(submissions[0].jumpToTask, true);
  void openLinks;
});

test("bankFlagCommit flushes views, refuses divergent panes & mobile, runs guarded [Undo] checking after_sha256", async () => {
  StubNotice.instances = [];
  const beforeCash = "---\ntype: [[area]]\n---\n## Tasks\n";
  const beforeMonth = "---\nmonth: 2026-12\n---\n\n## Wed Dec 16\n- [ ] $4.79 Acme ^bank-11111111\n";
  const afterCash = "---\ntype: [[area]]\n---\n## Tasks\n\n- [ ] #task Acme · Dec 16 · $4.79 ^flag-aaaabbbb\n";
  const afterMonth = "---\nmonth: 2026-12\n---\n\n## Wed Dec 16\n- [ ] $4.79 Acme [[cash#^flag-aaaabbbb|⚑]] ^bank-11111111\n";

  const { app, files, leaves, jumps } = makeAppAndFiles({
    "bank.md": "---\nparent: \"[[cash]]\"\n---\n",
    "cash.md": beforeCash,
    "bank/2026-12.md": beforeMonth,
  });
  let savedMonth = false;
  const editorMonth = makeEditor(beforeMonth, { line: 5, ch: 0 });
  leaves.push({
    view: {
      file: { path: "bank/2026-12.md" },
      editor: editorMonth,
      save: async () => { savedMonth = true; },
    },
  });

  const plugin = new LedgerToolsPlugin(app, {});
  plugin.applyMarkGateClass = () => {};
  plugin.registerMarkGatePopoutSync = () => {};
  plugin.setupBankData();
  plugin.setupBankActions();
  plugin.setupBankMarks();
  plugin.setupBankFlagging();

  // Divergent editor buffer refuses before spawning bob.
  editorMonth.setValue(beforeMonth + "\nunsaved edit\n");
  const divergent = await plugin.bankFlagCommit({
    mode: "new",
    route: "cash",
    rows: [{ path: "bank/2026-12.md", line: 6, date: "2026-12-16", cents: -479, payee: "Acme", bankId: "11111111", lineText: "- [ ] $4.79 Acme ^bank-11111111" }],
  });
  assert.equal(divergent.ok, false);
  assert.match(divergent.message, /unsaved or divergent/i);
  assert.equal(savedMonth, true);

  // Restore matching buffer and test mobile refusal.
  editorMonth.setValue(beforeMonth);
  mockPlatform.isMobile = true;
  const mobileRes = await plugin.bankFlagCommit({
    mode: "new",
    route: "cash",
    rows: [{ path: "bank/2026-12.md", line: 6, date: "2026-12-16", cents: -479, payee: "Acme", bankId: "11111111", lineText: "- [ ] $4.79 Acme ^bank-11111111" }],
  });
  assert.equal(mobileRes.ok, false);
  assert.equal(mobileRes.code, "mobile-unsupported");
  mockPlatform.isMobile = false;

  // Successful desktop commit via mocked execFile.
  let seenStdin = "";
  const mockExecFile = (_bin, args, _opts, cb) => {
    assert.deepEqual(args, ["bank", "flag", "-i", "-", "-f", "json"]);
    files.get("cash.md").content = afterCash;
    files.get("bank/2026-12.md").content = afterMonth;
    editorMonth.setValue(afterMonth);
    const stdout = JSON.stringify({
      ok: true,
      schema_version: 1,
      dry_run: false,
      changed: true,
      task: { path: "cash.md", line: 6, id: "flag-aaaabbbb", title: "Acme · Dec 16 · $4.79", target: "cash#^flag-aaaabbbb", created: true, appended: false, created_at: "2026-12-19T01:40" },
      rows: [{ path: "bank/2026-12.md", line: 6, bank_id: "11111111", date: "2026-12-16" }],
      changes: [{ path: "cash.md" }, { path: "bank/2026-12.md" }],
      write_images: [
        { path: "cash.md", before_sha256: sha256(beforeCash), after_sha256: sha256(afterCash) },
        { path: "bank/2026-12.md", before_sha256: sha256(beforeMonth), after_sha256: sha256(afterMonth) },
      ],
    });
    const stdinObj = {
      on: () => {},
      write: (chunk) => { seenStdin += String(chunk); },
      end: () => { setImmediate(() => cb(null, stdout, "")); },
    };
    return { stdin: stdinObj };
  };

  const rowToken = H.bankTokenizeSource("bank/2026-12.md", beforeMonth).rows[0];
  plugin.bankFlagBasket.toggle(H.bankFlagEntryFromToken(rowToken, { path: "bank/2026-12.md" }));

  const committed = await plugin.bankFlagCommit({
    mode: "new",
    route: "cash",
    fromBasket: true,
    rows: plugin.bankFlagBasket.list(),
    originLocation: { path: "bank/2026-12.md", line: 5, ch: 2 },
  }, { spawnOptions: { execFile: mockExecFile, resolved: { path: "bob", source: "test" } } });

  assert.equal(committed.ok, true);
  assert.equal(plugin.bankFlagBasket.count(), 0);
  assert.equal(jumps.length, 0); // Enter stays without pushing <C-o> jump.
  const commitNotice = StubNotice.instances[StubNotice.instances.length - 1];
  const parsedReq = JSON.parse(seenStdin);
  assert.equal(parsedReq.schema_version, 1);
  assert.equal(parsedReq.expect, `sha256:${sha256(beforeCash)}`);

  // Guarded Undo refuses if cash.md postimage was modified after flagging!
  files.get("cash.md").content = afterCash + "extra edit\n";
  const refusedUndo = await plugin.bankFlagExecuteUndo(committed.undoPlan);
  assert.equal(refusedUndo, false);
  assert.equal(files.get("bank/2026-12.md").content, afterMonth);

  // Restore postimage and run guarded Undo -> restores exact preimages!
  files.get("cash.md").content = afterCash;
  assert.match(commitNotice.message, /Flagged 1 row/);
  const undoBtn = commitNotice.noticeEl.querySelectorAll("button").find((b) => b.textContent === "Undo");
  assert.ok(undoBtn);
  const okUndo = await plugin.bankFlagExecuteUndo(committed.undoPlan, commitNotice);
  assert.equal(okUndo, true);
  assert.equal(files.get("cash.md").content, beforeCash);
  assert.equal(files.get("bank/2026-12.md").content, beforeMonth);
  assert.equal(commitNotice.hidden, true);
});

test("BankFlagCardModal wires nav.api.proseField (attach/handleKeydown/backOut/detach) and Shift+Enter records <C-o> jump", async () => {
  const doc = new StubDocument();
  const events = [];
  let linkOpen = true;
  const proseApi = {
    attach(opts) {
      events.push({ type: "attach", sourcePath: opts.sourcePath(), mode: opts.mode, links: opts.links });
      return {
        isLinkOpen: () => linkOpen,
        handleKeydown: (ev) => {
          events.push({ type: "keydown", key: ev.key });
          if (linkOpen && ev.key === "Enter") {
            opts.inputEl.value = "see [[cash]]";
            linkOpen = false;
            return true;
          }
          return false;
        },
        backOut: () => {
          events.push({ type: "backOut", wasOpen: linkOpen });
          if (linkOpen) {
            linkOpen = false;
            return true;
          }
          return false;
        },
        rebind: () => { events.push({ type: "rebind" }); },
        detach: () => { events.push({ type: "detach" }); },
      };
    },
  };
  const { app, files, jumps } = makeAppAndFiles({
    "bank/2026-12.md": "---\nmonth: 2026-12\n---\n\n## Wed Dec 16\n- [ ] $4.79 Acme ^bank-11111111\n",
    "cash.md": "---\ntype: [[area]]\n---\n## Tasks\n",
    "kelly.md": "---\ntype: [[area]]\n---\n## Tasks\n",
  }, {
    doc,
    plugins: {
      "bob-navigation-hotkeys": {
        api: {
          proseField: proseApi,
          recordJump: (from, to) => { jumps.push({ from, to }); return true; },
        },
      },
    },
  });

  const modal = new H.BankFlagCardModal(app, {
    plugin: { bankFlagSaveDraft() {}, bankFlagModalClosed() {} },
    rows: [{ path: "bank/2026-12.md", line: 6, date: "2026-12-16", cents: -479, payee: "Acme", bankId: "11111111", lineText: "- [ ] $4.79 Acme ^bank-11111111" }],
    defaultHome: "cash",
    hasKelly: true,
    onSubmit: async () => ({ ok: true }),
  });
  modal.open();
  assert.equal(events.some((e) => e.type === "attach" && e.sourcePath === "cash.md" && e.mode === "inline" && e.links === true), true);

  // Esc/Ctrl+[ while prose link popup is open closes popup via backOut without closing modal.
  const ctrlBracket = keyEvent("[", "BracketLeft", { ctrlKey: true, target: modal.noteInputEl });
  modal.scope.handlers.forEach((hnd) => hnd.fn(ctrlBracket));
  assert.equal(modal.closed, false);
  assert.equal(events.some((e) => e.type === "backOut" && e.wasOpen === true), true);

  // Enter while prose link popup is open completes [[ link and swallows Enter without submitting modal.
  linkOpen = true;
  const enterEv = keyEvent("Enter", "Enter", { target: modal.noteInputEl });
  modal.handleKeyDown(enterEv);
  assert.equal(enterEv.defaultPrevented, true);
  assert.equal(modal.closed, false);
  assert.equal(modal.noteValue, "see [[cash]]");

  modal.close();
  assert.equal(events.some((e) => e.type === "detach"), true);

  // Tasks-cache rows using blockLink (" ^flag-...") are discovered by bankFlagCollectExistingTasks.
  const collectedMemo = H.bankFlagCollectExistingTasks({
    memoTasks: [{
      path: "cash.md",
      blockLink: " ^flag-77777777",
      status: { symbol: " " },
      originalMarkdown: "- [ ] #task Follow up receipt ^flag-77777777",
    }],
  });
  assert.equal(collectedMemo.some((item) => item.targetSpec === "cash#^flag-77777777"), true);

  // Shift+Enter commit jumps to created task and pushes <C-o> jump from originLocation -> task line.
  const plugin = new LedgerToolsPlugin(app, {});
  plugin.applyMarkGateClass = () => {};
  plugin.registerMarkGatePopoutSync = () => {};
  plugin.setupBankData();
  plugin.setupBankActions();
  plugin.setupBankMarks();
  plugin.setupBankFlagging();
  let openedUrl = null;
  plugin.bankOpenMonthPathAtLine = async (targetPath, line) => { openedUrl = { targetPath, line }; return true; };

  const mockExecFile = (_bin, _args, _opts, cb) => {
    const stdout = JSON.stringify({
      ok: true,
      schema_version: 1,
      dry_run: false,
      changed: true,
      task: { path: "cash.md", line: 9, id: "flag-cccccccc", title: "Acme · Dec 16 · $4.79", target: "cash#^flag-cccccccc", created: true, appended: false, created_at: "2026-12-19T01:40" },
      rows: [{ path: "bank/2026-12.md", line: 6, bank_id: "11111111", date: "2026-12-16" }],
      changes: [{ path: "cash.md" }, { path: "bank/2026-12.md" }],
      write_images: [],
    });
    return { stdin: { on: () => {}, write: () => {}, end: () => setImmediate(() => cb(null, stdout, "")) } };
  };
  await plugin.bankFlagCommit({
    mode: "new",
    route: "cash",
    jumpToTask: true,
    originLocation: { path: "bank/2026-12.md", line: 5, ch: 2 },
    rows: [{ path: "bank/2026-12.md", line: 6, date: "2026-12-16", cents: -479, payee: "Acme", bankId: "11111111", lineText: "- [ ] $4.79 Acme ^bank-11111111" }],
  }, { spawnOptions: { execFile: mockExecFile, resolved: { path: "bob", source: "test" } } });

  assert.deepEqual(openedUrl, { targetPath: "cash.md", line: 9 });
  assert.deepEqual(jumps, [{
    from: { path: "bank/2026-12.md", line: 5, ch: 2 },
    to: { path: "cash.md", line: 8, ch: 0 },
  }]);
  plugin.teardownBankFlagging();
  void files;
});

test("updateFreshnessStatusBar runs on editor Alt+M, preview remove, Alt+Shift+M, BankFlagCardModal.removeRow, and bankFlagCommit", async () => {
  const monthText = [
    "---",
    "month: 2026-12",
    "---",
    "",
    "## Wed Dec 16",
    "- [ ] $4.79 Row One ^bank-11111111",
    "- [ ] $8.00 Row Two ^bank-22222222",
  ].join("\n");
  const editor = makeEditor(monthText, { line: 5, ch: 2 });
  const doc = new StubDocument();
  const container = doc.createElement("div");
  const viewContent = doc.createElement("div");
  viewContent.addClass("view-content");
  const cmEditorEl = doc.createElement("div");
  cmEditorEl.addClass("cm-editor");
  viewContent.appendChild(cmEditorEl);
  container.appendChild(viewContent);

  const view = { file: { path: "bank/2026-12.md" }, editor, containerEl: container };
  const { app, leaves } = makeAppAndFiles({
    "bank/2026-12.md": monthText,
    "cash.md": "---\ntype: [[area]]\n---\n## Tasks\n",
  }, { doc, activeView: view });
  leaves.push({ view });

  const plugin = new LedgerToolsPlugin(app, {});
  plugin.applyMarkGateClass = () => {};
  plugin.registerMarkGatePopoutSync = () => {};
  plugin.setupBankMarks();
  plugin.setupBankFlagging();

  let statusBarCalls = 0;
  plugin.updateFreshnessStatusBar = () => { statusBarCalls += 1; };

  // 1. Editor Alt+M on row 1.
  doc.dispatchKey(keyEvent("µ", "KeyM", { altKey: true, target: cmEditorEl }));
  assert.equal(statusBarCalls, 1);

  // 2. Editor Alt+M on row 2.
  editor.setCursor({ line: 6, ch: 0 });
  doc.dispatchKey(keyEvent("µ", "KeyM", { altKey: true, target: cmEditorEl }));
  assert.equal(statusBarCalls, 2);

  // 3. Staging bar preview × removes row 1.
  container.querySelector(".bob-bank-staging-summary").click();
  const afterToggleExpand = statusBarCalls;
  container.querySelectorAll(".bob-bank-staging-preview-rm")[0].click();
  assert.equal(statusBarCalls, afterToggleExpand + 1);
  assert.equal(plugin.bankFlagBasket.count(), 1);

  // 4. Editor Alt+Shift+M clears basket.
  doc.dispatchKey(keyEvent("Â", "KeyM", { altKey: true, shiftKey: true, target: cmEditorEl }));
  assert.equal(statusBarCalls, afterToggleExpand + 2);
  assert.equal(plugin.bankFlagBasket.count(), 0);

  // 5. BankFlagCardModal.removeRow updates footer when removing from basket.
  editor.setCursor({ line: 5, ch: 2 });
  doc.dispatchKey(keyEvent("µ", "KeyM", { altKey: true, target: cmEditorEl }));
  const beforeModalRemove = statusBarCalls;
  const modal = new H.BankFlagCardModal(app, {
    plugin,
    rows: plugin.bankFlagBasket.list(),
    fromBasket: true,
    defaultHome: "cash",
  });
  modal.open();
  modal.removeRow("id:11111111");
  assert.equal(statusBarCalls, beforeModalRemove + 1);
  assert.equal(plugin.bankFlagBasket.count(), 0);
  modal.close();

  // 6. bankFlagCommit clears remaining staged rows and refreshes status bar.
  doc.dispatchKey(keyEvent("µ", "KeyM", { altKey: true, target: cmEditorEl }));
  const beforeCommit = statusBarCalls;
  const mockExecFile = (_bin, _args, _opts, cb) => {
    const stdout = JSON.stringify({
      ok: true,
      schema_version: 1,
      dry_run: false,
      changed: true,
      task: { path: "cash.md", line: 5, id: "flag-dddd1111", title: "Row One", target: "cash#^flag-dddd1111", created: true, appended: false, created_at: "2026-12-19T01:40" },
      rows: [{ path: "bank/2026-12.md", line: 6, bank_id: "11111111", date: "2026-12-16" }],
      changes: [{ path: "cash.md" }, { path: "bank/2026-12.md" }],
      write_images: [],
    });
    return { stdin: { on: () => {}, write: () => {}, end: () => setImmediate(() => cb(null, stdout, "")) } };
  };
  await plugin.bankFlagCommit({
    mode: "new",
    route: "cash",
    fromBasket: true,
    rows: plugin.bankFlagBasket.list(),
  }, { spawnOptions: { execFile: mockExecFile, resolved: { path: "bob", source: "test" } } });
  assert.equal(statusBarCalls, beforeCommit + 1);
  assert.equal(plugin.bankFlagBasket.count(), 0);

  plugin.teardownBankFlagging();
});
