"use strict";

const assert = require("node:assert/strict");
const Module = require("node:module");
const test = require("node:test");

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
const LedgerToolsPlugin = require("../plugins/bob-ledger-tools/main.js");
const { helpers: H } = LedgerToolsPlugin;
Module._load = originalLoad;

class TextNode {
  constructor(text, ownerDocument) { this.nodeType = 3; this.nodeValue = String(text); this.ownerDocument = ownerDocument; this.parentNode = null; }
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
    this.scrolled = false;
    this.classList = {
      add: (...values) => { const names = new Set(this.className.split(/\s+/).filter(Boolean)); values.forEach((value) => names.add(value)); this.className = [...names].join(" "); },
      remove: (...values) => { const names = new Set(values); this.className = this.className.split(/\s+/).filter((value) => value && !names.has(value)).join(" "); },
      contains: (value) => this.className.split(/\s+/).includes(value),
    };
  }
  get className() { return this.getAttribute("class") || ""; }
  set className(value) { this.setAttribute("class", value); }
  get childNodes() { return this.children; }
  get firstChild() { return this.children[0] || null; }
  get textContent() { return this.children.map((child) => child.textContent || "").join(""); }
  set textContent(value) { while (this.firstChild) this.removeChild(this.firstChild); this.appendChild(this.ownerDocument.createTextNode(value)); }
  appendChild(child) { child.parentNode?.removeChild?.(child); child.parentNode = this; this.children.push(child); return child; }
  removeChild(child) { const index = this.children.indexOf(child); if (index >= 0) this.children.splice(index, 1); child.parentNode = null; return child; }
  insertBefore(child, before) { child.parentNode?.removeChild?.(child); const index = this.children.indexOf(before); child.parentNode = this; this.children.splice(index < 0 ? this.children.length : index, 0, child); return child; }
  remove() { this.parentNode?.removeChild?.(this); this.isConnected = false; }
  setAttribute(name, value) { this.attributes.set(String(name), String(value)); }
  getAttribute(name) { return this.attributes.has(String(name)) ? this.attributes.get(String(name)) : null; }
  removeAttribute(name) { this.attributes.delete(String(name)); }
  addEventListener(name, callback) { const list = this.listeners.get(name) || []; list.push(callback); this.listeners.set(name, list); }
  getBoundingClientRect() { return { width: 120, height: 24 }; }
  scrollIntoView() { this.scrolled = true; }
  contains(node) { return node === this || this.children.some((child) => child === node || child.contains?.(node)); }
  matches(selector) {
    const parts = String(selector).trim().split(/\s+/);
    if (!fakeMatchesToken(this, parts[parts.length - 1])) return false;
    let node = this.parentNode;
    for (let index = parts.length - 2; index >= 0; index -= 1) {
      let found = false;
      while (node) {
        if (fakeMatchesToken(node, parts[index])) { found = true; node = node.parentNode; break; }
        node = node.parentNode;
      }
      if (!found) return false;
    }
    return true;
  }
  closest(selector) { let node = this; while (node) { if (node.matches?.(selector)) return node; node = node.parentNode; } return null; }
  querySelectorAll(selector) {
    const result = [];
    const visit = (node) => { for (const child of node.children || []) { if (child.matches?.(selector)) result.push(child); visit(child); } };
    visit(this);
    return result;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
}

function fakeMatchesToken(node, token) {
  if (!node || node.nodeType !== 1) return false;
  const tag = /^([a-z][a-z0-9-]*)/i.exec(token)?.[1];
  if (tag && String(node.tagName || "").toUpperCase() !== tag.toUpperCase()) return false;
  for (const name of token.match(/\.[\w-]+/g) || []) {
    if (typeof node.classList?.contains === "function") { if (!node.classList.contains(name.slice(1))) return false; }
    else if (!String(node.getAttribute?.("class") || "").split(/\s+/).includes(name.slice(1))) return false;
  }
  for (const match of token.matchAll(/\[([\w-]+)(?:=['"]([^'"]*)['"])?\]/g)) {
    let actual = null;
    try { actual = node.getAttribute?.(match[1]); } catch (_) { actual = null; }
    if (actual === null || actual === undefined) return false;
    if (match[2] !== undefined && String(actual) !== match[2]) return false;
  }
  return true;
}

class Document {
  constructor() { this.activeElement = null; this.roots = []; }
  createElement(tag) { return new Element(tag, this); }
  createTextNode(text) { return new TextNode(text, this); }
}

const ALBUM_SOURCE = [
  "---",
  "type: album",
  "---",
  "",
  "# Eat",
  "",
  "## Records",
  "> [!records] 3 restaurants · 🍕 2 italian",
  ">",
  "> - **Italian** · 2",
  ">   - [[Pizza-A]]",
  ">   - [[Pizza-B]]",
  "> - **French** · 1",
  ">   - [[Bistro-C]]",
  "",
].join("\n");

function fakeAlbum() {
  return {
    path: "eat.md",
    stem: "eat",
    noun: "restaurant",
    plural: "restaurants",
    group_field: "status",
    fields: [{ key: "status", label: "Status" }],
    tracks: { selection: "on", state: "current", total: 1, fields: [{ key: "status", label: "Status" }], items: [{ field: "status", value: "loved", label: "Loved", path: "eat/tracks/status/loved.md", count: 1 }], counts: {} },
    groups: [
      { label: "Italian", value: "italian", count: 2 },
      { label: "French", value: "french", count: 1 },
    ],
  };
}

function fakePlugin(reportAlbum) {
  const plugin = Object.create(LedgerToolsPlugin.prototype);
  plugin.albumReport = reportAlbum === undefined ? {
    albumsByPath: new Map([["eat.md", fakeAlbum()]]),
    albumsByStem: new Map([["eat", fakeAlbum()]]),
    catalogsByHostPath: new Map(),
  } : reportAlbum;
  plugin.albumReportState = () => ({ report: plugin.albumReport, stale: false, reportGeneration: 1 });
  plugin.albumRecordsFoldByView = new WeakMap();
  plugin.subscriptionSurfacesReport = null;
  return plugin;
}

function resetCabinets() {
  H.propertyCardCabinetProvidersResetForTests();
  H.propertyCardCabinetStateResetForTests();
}

function registerOutline(plugin) {
  const release = H.cabinetOutlineRegisterProvider(plugin);
  assert.equal(typeof release, "function");
  return release;
}

test("Outline track provider rejects albums and registers and tears down idempotently", () => {
  resetCabinets();
  const plugin = fakePlugin();
  const context = { path: "eat.md", species: "album", source: ALBUM_SOURCE, frontmatter: {} };
  assert.equal(H.cabinetOutlineAppliesFor(plugin, context), null,
    "a valid stored records region and cached album report do not enable the cabinet");
  const release = registerOutline(plugin);
  assert.equal(registerOutline(plugin), release);
  assert.ok(H.propertyCardCabinetProviderFor("outline"));
  assert.equal(H.propertyCardCabinetProviderApplies("outline", context), null);
  assert.equal(release(), true);
  assert.equal(release(), false);
  assert.equal(plugin.trackOutlineUnregister, null);
  assert.equal(H.propertyCardCabinetProviderFor("outline"), null);
  H.cabinetOutlineTeardownPlugin(plugin);
  H.cabinetOutlineTeardownPlugin(plugin);
  resetCabinets();
});

test("assembled album cards mount only Schema 1 and Properties 0, and -- opens Schema", async () => {
  resetCabinets();
  const plugin = fakePlugin();
  registerOutline(plugin);
  H.cabinetTracksRegisterProvider(plugin);
  const path = "eat.md";
  const doc = new Document();
  const card = doc.createElement("section");
  card.setAttribute("class", "bob-property-card");
  card.setAttribute("data-card-kind", "album");
  const fold = H.propertyCardBuildFoldRow(doc, {
    kind: "album", path, noun: "Schema", summary: "6 fields", open: false, keyLive: true,
  });
  card.appendChild(fold.element);
  const body = doc.createElement("div");
  body.setAttribute("id", fold.bodyId);
  body.setAttribute("hidden", "");
  body.textContent = "Schema fields";
  card.appendChild(body);
  const schemaControl = fold.element.querySelector(".bob-property-card-fold");
  const unregisterAlbumFold = H.propertyCardRegisterFoldKind(plugin, "album", {
    toggle: () => {
      const open = schemaControl.getAttribute("aria-expanded") !== "true";
      schemaControl.setAttribute("aria-expanded", open ? "true" : "false");
      if (open) body.removeAttribute("hidden");
      else body.setAttribute("hidden", "");
      return true;
    },
  });
  const foot = H.propertyCardFootBuildEl(doc, {
    path,
    disclosureId: "records-foot",
    open: false,
    keyLive: true,
    inventory: { count: 9 },
    handlers: { onToggle: (_nextPath, next) => next },
  });
  card.appendChild(foot.element);
  try {
    const view = { file: { path }, dom: card };
    const stack = H.propertyCardCabinetsAssemble(card, path, foot.element, {
      plugin, view, component: plugin, keyLive: true, source: ALBUM_SOURCE, frontmatter: {},
      repaint: () => true,
    });
    assert.ok(stack);
    await Promise.resolve();
    const panels = stack.querySelectorAll("[data-cabinet-kind]");
    assert.deepEqual(
      panels.map((panel) => panel.getAttribute("data-cabinet-kind")),
      ["schema", "properties"],
    );
    const rows = H.propertyCardCabinetsInView(view);
    assert.deepEqual(rows.extras.map(({ kind, number }) => [kind, number]), [["schema", 1]]);
    assert.equal(rows.properties.open, false);
    assert.equal(panels[0].querySelector(".bob-cabinet-keycap").getAttribute("data-cabinet-rest-key"), "-1");
    assert.equal(foot.element.querySelector(".bob-cabinet-keycap").getAttribute("data-cabinet-rest-key"), "-0");
    assert.equal(H.propertyCardCabinetStep(view), true);
    assert.equal(H.propertyCardCabinetsInView(view).extras[0].open, true);
    assert.equal(H.propertyCardCabinetsInView(view).properties.open, false);
  } finally {
    unregisterAlbumFold();
    resetCabinets();
  }
});
