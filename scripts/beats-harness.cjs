// Shared setup for Beats tests: the plugin's helpers, a small DOM, and a real
// `bob albums list -f json` report. scripts/fixtures/beats/album-report.json
// was captured from bob 0.9.0 (`prose_albums_v1`) over a scratch vault whose
// bound note is post.md.
"use strict";

const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");

const originalLoad = Module._load;
Module._load = function loadWithStubs(request, parent, isMain) {
  if (request === "obsidian") return {
    MarkdownView: class {}, Modal: class {}, Notice: class {}, Plugin: class {},
    Platform: { isDesktopApp: true }, normalizePath: (value) => value, parseYaml: () => ({}),
  };
  if (request === "@codemirror/state") return {};
  if (request === "@codemirror/view") return {};
  return originalLoad.call(this, request, parent, isMain);
};
let LedgerToolsPlugin;
try {
  LedgerToolsPlugin = require("../plugins/bob-ledger-tools/main.js");
} finally {
  Module._load = originalLoad;
}
const { helpers: H } = LedgerToolsPlugin;
const { FakeBob } = require("./beats-fake-bob.cjs");

const fixtures = path.join(__dirname, "fixtures", "beats");
const REPORT_TEXT = fs.readFileSync(path.join(fixtures, "album-report.json"), "utf8");
const POST = fs.readFileSync(path.join(fixtures, "post.md"), "utf8");

class TextNode {
  constructor(text, ownerDocument) {
    this.nodeType = 3;
    this.nodeValue = String(text);
    this.ownerDocument = ownerDocument;
    this.parentNode = null;
  }
  get textContent() { return this.nodeValue; }
  set textContent(value) { this.nodeValue = String(value); }
}

class Element {
  constructor(tagName, ownerDocument) {
    this.nodeType = 1;
    this.tagName = String(tagName).toUpperCase();
    this.ownerDocument = ownerDocument;
    this.parentNode = null;
    this.children = [];
    this.attributes = new Map();
    this.listeners = new Map();
    this.isConnected = true;
    this.disabled = false;
    this.scrolls = 0;
    const names = () => this.className.split(/\s+/).filter(Boolean);
    this.classList = {
      add: (...values) => { this.className = [...new Set([...names(), ...values])].join(" "); },
      remove: (...values) => { this.className = names().filter((value) => !values.includes(value)).join(" "); },
      contains: (value) => names().includes(value),
    };
  }
  get className() { return this.getAttribute("class") || ""; }
  set className(value) { this.setAttribute("class", value); }
  get firstChild() { return this.children[0] || null; }
  get childNodes() { return this.children; }
  get textContent() { return this.children.map((child) => child.textContent || "").join(""); }
  set textContent(value) {
    while (this.firstChild) this.removeChild(this.firstChild);
    this.appendChild(this.ownerDocument.createTextNode(value));
  }
  appendChild(child) {
    child.parentNode?.removeChild?.(child);
    child.parentNode = this;
    this.children.push(child);
    return child;
  }
  removeChild(child) {
    const index = this.children.indexOf(child);
    if (index >= 0) this.children.splice(index, 1);
    child.parentNode = null;
    // A real browser drops focus to the body when its element is removed.
    if (child === this.ownerDocument.activeElement || child.contains?.(this.ownerDocument.activeElement)) {
      this.ownerDocument.activeElement = this.ownerDocument.body;
    }
    return child;
  }
  insertBefore(child, before) {
    child.parentNode?.removeChild?.(child);
    const index = this.children.indexOf(before);
    child.parentNode = this;
    this.children.splice(index < 0 ? this.children.length : index, 0, child);
    return child;
  }
  remove() { this.parentNode?.removeChild?.(this); this.isConnected = false; }
  setAttribute(name, value) { this.attributes.set(String(name), String(value)); }
  getAttribute(name) { return this.attributes.has(String(name)) ? this.attributes.get(String(name)) : null; }
  hasAttribute(name) { return this.attributes.has(String(name)); }
  removeAttribute(name) { this.attributes.delete(String(name)); }
  addEventListener(name, callback) { this.listeners.set(name, [...(this.listeners.get(name) || []), callback]); }
  removeEventListener(name, callback) {
    this.listeners.set(name, (this.listeners.get(name) || []).filter((item) => item !== callback));
  }
  dispatchEvent(event) {
    if (!event.target) event.target = this;
    event.currentTarget = this;
    for (const callback of this.listeners.get(event.type) || []) callback(event);
    if (!event._stopped && event.bubbles !== false) this.parentNode?.dispatchEvent?.(event);
    return !event.defaultPrevented;
  }
  click(extra = {}) {
    if (this.tagName === "BUTTON" && this.disabled) return;
    this.dispatchEvent({
      type: "click", target: this, defaultPrevented: false, _stopped: false, ...extra,
      preventDefault() { this.defaultPrevented = true; },
      stopPropagation() { this._stopped = true; },
    });
  }
  getBoundingClientRect() { return { width: 120, height: 24 }; }
  contains(node) { return node === this || this.children.some((child) => child === node || child.contains?.(node)); }
  focus() { this.ownerDocument.activeElement = this; }
  scrollIntoView() { this.scrolls += 1; }
  matches(selector) {
    return String(selector).split(",").some((part) => {
      const one = part.trim();
      if (!one || /[\s>:]/.test(one.replace(/\[[^\]]*\]/g, ""))) return false;
      const tag = /^([a-z][a-z0-9-]*)/i.exec(one)?.[1];
      if (tag && this.tagName !== tag.toUpperCase()) return false;
      for (const name of one.replace(/\[[^\]]*\]/g, "").match(/\.[\w-]+/g) || []) {
        if (!this.classList.contains(name.slice(1))) return false;
      }
      for (const [, name, expected] of one.matchAll(/\[([\w-]+)(?:=['"]([^'"]*)['"])?\]/g)) {
        const actual = this.getAttribute(name);
        if (actual === null || (expected !== undefined && actual !== expected)) return false;
      }
      return true;
    });
  }
  closest(selector) {
    for (let node = this; node; node = node.parentNode) if (node.matches?.(selector)) return node;
    return null;
  }
  querySelectorAll(selector) {
    const found = [];
    const visit = (node) => {
      for (const child of node.children || []) {
        if (child.matches?.(selector)) found.push(child);
        visit(child);
      }
    };
    visit(this);
    return found;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
}

class Document {
  constructor() {
    this.created = 0;
    this.body = new Element("body", this);
    this.activeElement = this.body;
  }
  createElement(tag) { this.created += 1; return new Element(tag, this); }
  createTextNode(text) { return new TextNode(text, this); }
  getSelection() { return { isCollapsed: true, anchorNode: null }; }
  getElementById(id) { return this.body.querySelectorAll("[id]").find((node) => node.getAttribute("id") === id) || null; }
}

// A fresh raw report each time, changed by `edit(prose, album, report)`.
function rawReport(edit = null) {
  const report = JSON.parse(REPORT_TEXT);
  edit?.(report.albums[0].prose, report.albums[0], report);
  return report;
}

function indexedReport(edit = null) {
  return H.albumIndexReport(rawReport(edit));
}

// Every row of one raw plan, so a test can settle a write in the report.
function rawRows(prose) {
  return [
    ...prose.sections.flatMap((section) => [
      ...section.anchors.flatMap((anchor) => [anchor, ...anchor.folds]), ...section.loose,
    ]),
    ...prose.unsectioned, ...Object.values(prose.parked).flat(),
  ];
}

// A plugin with the album service live and bob replaced by `calls`.
// `calls.reports` counts list spawns. `calls.updates` holds each envelope.
function makeBeatsPlugin({ edit = null, text = POST, line = 0, update = null, doc = null } = {}) {
  const calls = { reports: 0, updates: [], batches: [], opened: [], cursor: null, saved: 0 };
  const plugin = Object.create(LedgerToolsPlugin.prototype);
  const editor = {
    getValue: () => text,
    getCursor: () => ({ line, ch: 0 }),
    setCursor: (position) => { calls.cursor = position.line; calls.caret = position; },
    getScrollInfo: () => ({ left: 0, top: line * 20 }),
    scrollTo: (left, top) => { calls.scroll = { left, top }; },
    scrollIntoView: () => {},
  };
  const view = { file: { path: "post.md" }, editor, save: async () => { calls.saved += 1; } };
  plugin.app = {
    workspace: {
      activeLeaf: { view },
      getLeavesOfType: () => [{ view }],
      openLinkText: (target) => { calls.opened.push(target); },
    },
    vault: { getAbstractFileByPath: () => null, on: () => ({}), offref: () => {} },
    metadataCache: { getFileCache: () => null, on: () => ({}), offref: () => {} },
    commands: {},
  };
  plugin.albumDataActive = true;
  plugin.albumSubscribers = new Set();
  plugin.albumReport = indexedReport(edit);
  plugin.apiAlbumReport = async () => { calls.reports += 1; return plugin.albumReportState(); };
  plugin.apiAlbumInvalidate = (reason) => { calls.invalidated = [...(calls.invalidated || []), reason]; };
  plugin.recordSheetPushOverlay = () => {};
  plugin.homeCardOpenPath = (target) => { calls.opened.push(target); };
  plugin.addCommand = (spec) => { calls.commands = [...(calls.commands || []), spec]; };
  plugin.app.document = doc;
  plugin.apiRecordUpdateApply = async (type, stem, envelope) => {
    const call = { type, stem, ...JSON.parse(envelope) };
    calls.updates.push(call);
    if (update) return update(call, calls.updates.length);
    return applied(call);
  };
  plugin.recordRunBatchEnvelope = async (envelope, options = {}) => {
    const call = { type: options.type || "z", stem: "", ...JSON.parse(JSON.stringify(envelope)) };
    calls.batches.push(call);
    calls.updates.push(call);
    if (update) return update(call, calls.batches.length);
    return applied(call);
  };
  return {
    plugin, calls, editor, view,
    setText(value) { text = value; },
    setLine(value) { line = value; },
    publish(next) {
      plugin.albumReport = indexedReport(next);
      for (const subscriber of plugin.albumSubscribers) subscriber({ report: plugin.albumReport });
    },
  };
}

// The same plugin with its real album and record services, over a fake bob
// that keeps the records. `before` and `after` are awaited around each update,
// `list` after a list has read the vault and before it answers; each gets its
// 1-based number. Timers wait in `timers` until a test runs them.
function makeLiveBeats({ prose = true, before = null, after = null, list = null, ...options } = {}) {
  const harness = makeBeatsPlugin(options);
  const { plugin, calls } = harness;
  for (const name of ["apiAlbumReport", "apiAlbumInvalidate", "apiRecordUpdateApply", "recordRunBatchEnvelope"]) delete plugin[name];
  const bob = new FakeBob(rawReport(options.edit), { prose });
  const timers = [];
  Object.assign(plugin, {
    albumTimers: {
      setTimeout: (callback) => { timers.push(callback); return callback; },
      clearTimeout: (timer) => { const at = timers.indexOf(timer); if (at >= 0) timers.splice(at, 1); },
    },
    albumVaultGeneration: 0, albumReportGeneration: 0, albumReportStale: false, albumReportRaw: null,
    albumRevalidateTimer: null, albumListFlight: null, albumDataEpoch: 1,
    recordSpawnUpdate: async (type, stem, text) => {
      const number = (calls.spawns = (calls.spawns || 0) + 1);
      await before?.(number);
      const report = bob.update(type, stem, text);
      await after?.(number);
      return H.recordDecodeUpdateReport(JSON.stringify(report));
    },
    albumSpawnList: async () => {
      calls.reports += 1;
      const text = bob.list();
      await list?.(calls.reports);
      return H.albumDecodeListReport(text);
    },
  });
  return {
    ...harness, bob, timers,
    runTimers() { for (const callback of timers.splice(0)) callback(); },
  };
}

// What bob prints for one applied status change.
function applied(call, { was = "to_write", after = `sha256:after-${call.stem}` } = {}) {
  if (call.expect_records) {
    const stems = Object.keys(call.expect_records);
    const records = stems.map((stem) => ({
      stem,
      changed: ["status"],
      fingerprint_before: call.expect_records[stem],
      fingerprint_after: `sha256:after-${stem}`,
    }));
    return {
      ok: true,
      report: {
        schema_version: 1, ok: true, dry_run: false, changed: ["status"], error: null,
        fingerprint_before: null, fingerprint_after: null, inverse_ops: [],
        records,
        inverse: {
          schema_version: 1,
          expect_records: Object.fromEntries(records.map((row) => [row.stem, row.fingerprint_after])),
          ops: (call.ops || []).map((op) => ({ ...op, value: was })),
        },
      },
    };
  }
  return {
    ok: true,
    report: {
      schema_version: 1, ok: true, dry_run: false, changed: ["status"], error: null,
      fingerprint_before: call.expect, fingerprint_after: after,
      inverse_ops: [{ op: "field.set", field: "status", value: was }],
    },
  };
}

// What bob prints when it refuses one. Nothing was written.
function refused(call, error) {
  return {
    ok: true,
    report: {
      schema_version: 1, ok: false, dry_run: false, changed: [], error,
      fingerprint_before: call.expect, fingerprint_after: call.expect, inverse_ops: [],
    },
  };
}

function reset() {
  H.cabinetBeatsResetForTests();
  H.beatsSheetResetForTests?.();
  H.propertyCardCabinetStateResetForTests();
  H.propertyCardCabinetProvidersResetForTests();
}

module.exports = {
  LedgerToolsPlugin, H, POST, Document, Element, rawReport, indexedReport, rawRows, makeBeatsPlugin, makeLiveBeats, FakeBob, applied, refused, reset,
};
