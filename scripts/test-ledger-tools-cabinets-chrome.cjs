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
    this.classList = {
      add: (...values) => { const names = new Set(this.className.split(/\s+/).filter(Boolean)); values.forEach((value) => names.add(value)); this.className = [...names].join(" "); },
      remove: (...values) => { const names = new Set(values); this.className = this.className.split(/\s+/).filter((value) => value && !names.has(value)).join(" "); },
      contains: (value) => this.className.split(/\s+/).includes(value),
    };
  }
  get className() { return this.getAttribute("class") || ""; }
  set className(value) { this.setAttribute("class", value); }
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
  dispatchEvent(event) {
    const type = event?.type || "click";
    if (!event.target) event.target = this;
    event.currentTarget = this;
    const list = this.listeners.get(type) || [];
    for (const callback of list) {
      if (event._stopped) break;
      callback(event);
    }
    if (!event._stopped && event.bubbles !== false && this.parentNode?.dispatchEvent) {
      this.parentNode.dispatchEvent(event);
    }
    return !event.defaultPrevented;
  }
  click() {
    if (this.tagName === "BUTTON" && this.disabled) return;
    this.dispatchEvent({
      type: "click",
      target: this,
      bubbles: true,
      cancelable: true,
      defaultPrevented: false,
      _stopped: false,
      preventDefault() { this.defaultPrevented = true; },
      stopPropagation() { this._stopped = true; },
    });
  }
  getBoundingClientRect() { return { width: 120, height: 24 }; }
  contains(node) { return node === this || this.children.some((child) => child === node || child.contains?.(node)); }
  focus() { this.ownerDocument.activeElement = this; }
  matches(selector) {
    const tag = /^([a-z][a-z0-9-]*)/i.exec(selector)?.[1];
    if (tag && this.tagName !== tag.toUpperCase()) return false;
    for (const name of selector.match(/\.[\w-]+/g) || []) if (!this.classList.contains(name.slice(1))) return false;
    for (const match of selector.matchAll(/\[([\w-]+)(?:=['"]([^'"]*)['"])?\]/g)) {
      const [, name, expected] = match;
      const actual = this.getAttribute(name);
      if (actual === null || (expected !== undefined && actual !== expected)) return false;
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

class Document {
  constructor() { this.activeElement = null; this.roots = []; this._selection = { isCollapsed: true, anchorNode: null }; }
  createElement(tag) { return new Element(tag, this); }
  createTextNode(text) { return new TextNode(text, this); }
  getSelection() { return this._selection; }
  getElementById(id) {
    for (const root of this.roots) {
      if (root.getAttribute?.("id") === id) return root;
      const found = root.querySelector?.("[id]");
      if (found?.getAttribute?.("id") === id) return found;
      const matches = root.querySelectorAll?.("[id]") || [];
      const exact = matches.find((node) => node.getAttribute("id") === id);
      if (exact) return exact;
    }
    return null;
  }
}

function makeCard(doc, path, withSchema = true) {
  const card = doc.createElement("section");
  card.className = "bob-property-card";
  card.setAttribute("data-card-kind", "area");
  doc.roots = [card];
  if (withSchema) {
    const fold = H.propertyCardBuildFoldRow(doc, {
      kind: "album", path, noun: "Schema", summary: "3 fields", open: false,
      keyLive: true,
      attention: { icon: "⚠", word: "Review", count: 2 },
    });
    card.appendChild(fold.element);
    const body = doc.createElement("div");
    body.setAttribute("id", fold.bodyId);
    body.setAttribute("hidden", "");
    body.textContent = "Schema fields";
    card.appendChild(body);
  }
  const foot = H.propertyCardFootBuildEl(doc, {
    path,
    disclosureId: `foot-${Math.random().toString(16).slice(2)}`,
    open: false,
    keyLive: true,
    inventory: { count: 5, rows: [], groups: [], issues: [] },
    stamp: { state: "valid", text: "Created 2026-11-27", tooltip: "Created stamp" },
    handlers: { onToggle: (_path, next) => next },
  });
  assert.ok(foot?.element);
  return { card, foot };
}

test("delegated folds and Properties always build cabinet markup", () => {
  H.propertyCardCabinetStateResetForTests();
  H.propertyCardCabinetProvidersResetForTests();
  const doc = new Document();
  const fold = H.propertyCardBuildFoldRow(doc, { kind: "album", path: "Areas/work.md", noun: "Schema", open: true });
  const foot = H.propertyCardFootBuildEl(doc, { path: "Areas/work.md", inventory: { count: 2 }, open: false });
  assert.equal(fold.element.classList.contains("bob-cabinet-head"), true);
  assert.equal(fold.control.getAttribute("data-card-fold"), "album");
  assert.equal(H.propertyCardCabinetKindForFold("album"), "schema");
  assert.equal(fold.control.getAttribute("data-card-fold-role"), "cabinet");
  assert.equal(foot.element.classList.contains("bob-cabinet-panel"), true);
  assert.equal(foot.element.getAttribute("data-cabinet-kind"), "properties");
  assert.ok(foot.element.querySelector(".bob-cabinet-keycap"));
  assert.equal(foot.disclosure.getAttribute("aria-controls"), foot.drawer.getAttribute("id"));
  // A fold kind with no cabinet kind keeps the shared fold row.
  const plain = H.propertyCardBuildFoldRow(doc, { kind: "unmapped-kind", path: "Areas/work.md", noun: "Details" });
  assert.equal(plain.element.classList.contains("bob-cabinet-head"), false);
});

test("the foot assembles one ordered stack with accessible lazy, reusable provider bodies", async () => {
  H.propertyCardCabinetStateResetForTests();
  H.propertyCardCabinetProvidersResetForTests();
  const path = "Areas/work.md";
  const view = { file: { path }, dom: null };
  let writes = 0;
  const plugin = { app: { vault: { modify: () => { writes += 1; } } } };
  let builds = 0;
  let applies = 0;
  const unregister = H.propertyCardRegisterCabinetProvider(plugin, "areas", {
    applies(context) {
      applies += 1;
      assert.equal(context.path, path);
      assert.equal(context.species, "area");
      assert.match(context.source, /type: area/);
      assert.equal(context.frontmatter.type, "area");
      return { summary: "3 direct · 1 nested", meta: "4 areas" };
    },
    paintKey: () => "catalog-v1",
    buildBody({ doc, container }) {
      builds += 1;
      const content = doc.createElement("p");
      content.textContent = "Area catalog content";
      container.appendChild(content);
    },
  });

  const assemble = (doc) => {
    const { card, foot } = makeCard(doc, path);
    view.dom = card;
    const stack = H.propertyCardCabinetsAssemble(card, path, foot.element, {
      plugin, view, component: plugin, keyLive: true,
      source: "---\ntype: area\n---\n", frontmatter: { type: "area" },
      repaint: () => true,
    });
    assert.ok(stack);
    return { card, stack };
  };

  const doc = new Document();
  const first = assemble(doc);
  let panels = first.stack.querySelectorAll("[data-cabinet-kind]");
  assert.deepEqual(panels.map((panel) => panel.getAttribute("data-cabinet-kind")), ["areas", "schema", "properties"]);
  const schemaButton = panels[1].querySelector("[data-card-fold-role='cabinet'][data-card-fold]");
  assert.equal(schemaButton.getAttribute("data-card-fold"), "album");
  assert.equal(schemaButton.getAttribute("aria-controls"), panels[1].querySelector(".bob-cabinet-drawer").getAttribute("id"));
  assert.equal(panels[0].querySelector(".bob-cabinet-keycap").textContent, "-2");
  assert.equal(panels[1].querySelector(".bob-cabinet-keycap").textContent, "-1");
  assert.equal(panels[1].querySelector(".bob-cabinet-drawer-inner").getAttribute("inert"), "");
  const propertyButton = panels[2].querySelector(".bob-cabinet-toggle");
  assert.equal(propertyButton.getAttribute("aria-expanded"), "false");
  assert.equal(propertyButton.getAttribute("aria-keyshortcuts"), "-0");
  assert.equal(panels[2].querySelector(".bob-cabinet-meta").textContent, "Created 2026-11-27");
  assert.equal(panels[2].querySelector(".bob-cabinet-keycap").textContent, "-0");
  assert.equal(builds, 0, "a closed content cabinet has no body work");
  assert.equal(applies, 1);
  assert.equal(H.propertyCardCabinetPaintPick(first.stack, H.propertyCardCabinetNumbering(["areas", "schema"])), true);

  const rows = H.propertyCardCabinetsInView(view);
  assert.deepEqual(rows.extras.map(({ kind, number }) => [kind, number]), [["areas", 2], ["schema", 1]]);
  assert.equal(rows.properties.open, false);
  assert.equal(panels[0].querySelector(".bob-cabinet-keycap").textContent, "2");
  assert.equal(panels[1].querySelector(".bob-cabinet-keycap").textContent, "1");
  assert.equal(panels[2].querySelector(".bob-cabinet-keycap").textContent, "0");
  H.propertyCardCabinetPaintPick(first.stack, null);
  assert.equal(panels[2].querySelector(".bob-cabinet-keycap").textContent, "-0");
  assert.equal(panels[0].querySelector(".bob-cabinet-keycap").textContent, "-2");

  H.propertyCardCabinetSetOpen(path, "areas", true);
  const second = assemble(doc);
  panels = second.stack.querySelectorAll("[data-cabinet-kind]");
  assert.deepEqual(panels.map((panel) => panel.getAttribute("data-cabinet-kind")), ["areas", "schema", "properties"]);
  const originalBody = second.stack.querySelector(".bob-cabinet-provider-content");
  assert.ok(originalBody, "opening lazily builds the provider body");
  assert.equal(builds, 1);
  await Promise.resolve();

  const third = assemble(doc);
  assert.equal(third.stack.querySelector(".bob-cabinet-provider-content"), originalBody, "same paint key reuses the body node");
  assert.equal(builds, 1);
  assert.equal(originalBody.parentNode, third.stack.querySelector(".bob-cabinet-drawer-inner"));

  // Another mount of the same catalog took the cached painted nodes (240wj
  // re-attaches a detached body wherever it renders next). The reused body
  // came back empty, so the next mount rebuilds instead of showing a blank.
  while (originalBody.firstChild) originalBody.removeChild(originalBody.firstChild);
  const fourth = assemble(doc);
  const rebuilt = fourth.stack.querySelector(".bob-cabinet-provider-content");
  assert.equal(builds, 2, "an emptied built body rebuilds");
  assert.match(rebuilt.textContent, /Area catalog content/);
  await Promise.resolve();
  const fifth = assemble(doc);
  assert.equal(builds, 2, "a populated body is still reused");
  assert.equal(fifth.stack.querySelector(".bob-cabinet-provider-content"), rebuilt);
  assert.equal(writes, 0);
  unregister();
  H.propertyCardCabinetStateResetForTests();
});

test("the record Links ladder snapshot and -1 keycap come from the assembled card", () => {
  const path = "Eat/a.md";
  for (const withLinks of [true, false]) {
    H.propertyCardCabinetStateResetForTests();
    H.propertyCardCabinetProvidersResetForTests();
    const doc = new Document();
    const { card, foot } = makeCard(doc, path, false);
    card.setAttribute("data-card-kind", "record");
    const view = { file: { path }, dom: card };
    const plugin = {};
    let release = () => {};
    if (withLinks) {
      release = H.propertyCardRegisterCabinetProvider(plugin, "links", {
        applies: ({ species }) => species === "record" ? { summary: "2 linked notes" } : null,
        paintKey: () => "links-v1",
        buildBody({ container }) { container.textContent = "Link rows"; },
      });
      H.propertyCardCabinetSetOpen(path, "links", true);
    }
    const stack = H.propertyCardCabinetsAssemble(card, path, foot.element, {
      plugin, view, component: plugin, keyLive: true,
      source: "type: record\n", frontmatter: { type: "record" },
      repaint: () => true,
    });
    assert.ok(stack, "the record card assembled its cabinet stack");
    const snapshot = H.propertyCardCabinetLadderSnapshot(view);
    const linksPanel = stack.querySelectorAll("[data-cabinet-kind]")
      .find((panel) => panel.getAttribute("data-cabinet-kind") === "links");
    if (withLinks) {
      assert.deepEqual(snapshot.rungs.map(({ kind, number }) => [kind, number]), [["links", 1]]);
      assert.equal(linksPanel.querySelector(".bob-cabinet-keycap").textContent, "-1",
        "the rendered Links rung carries its -1 keycap");
      const plan = H.propertyCardCabinetLadderPlan(snapshot, null);
      assert.equal(plan.action, "close");
      assert.equal(plan.kind, "links");
      assert.match(H.propertyCardCabinetPickFooterText(snapshot, plan), /\[-\] close Links/);
      assert.match(H.propertyCardCabinetPickFooterText(snapshot, plan), /1 Links/);
      assert.match(H.propertyCardCabinetPickAnnounceText(snapshot, plan), /Minus closes Links\./);
      assert.match(H.propertyCardCabinetPickAnnounceText(snapshot, plan), /1 Links, open\./);
    } else {
      assert.deepEqual(snapshot.rungs, [], "a record without Links has no cabinet rung");
      assert.equal(linksPanel, undefined);
      assert.ok(!stack.querySelectorAll(".bob-cabinet-keycap").some((keycap) => keycap.textContent === "-1"),
        "the -1 keycap is absent without the Links cabinet");
    }
    release();
  }
  H.propertyCardCabinetStateResetForTests();
  H.propertyCardCabinetProvidersResetForTests();
});

test("an assembled stack stamps data-cabinet-role on content, config, and Properties", async () => {
  H.propertyCardCabinetStateResetForTests();
  H.propertyCardCabinetProvidersResetForTests();
  const path = "Areas/work.md";
  const plugin = {};
  const unregister = H.propertyCardRegisterCabinetProvider(plugin, "areas", {
    applies: () => ({ summary: "1 area" }),
    paintKey: () => "areas-v1",
    buildBody({ container }) { container.textContent = "Areas"; },
  });
  try {
    const doc = new Document();
    const { card, foot } = makeCard(doc, path);
    const stack = H.propertyCardCabinetsAssemble(card, path, foot.element, {
      plugin, view: { dom: card }, source: "---\ntype: area\n---\n", frontmatter: { type: "area" },
    });
    const roles = Object.fromEntries(stack.querySelectorAll("[data-cabinet-kind]").map((panel) => [
      panel.getAttribute("data-cabinet-kind"), panel.getAttribute("data-cabinet-role"),
    ]));
    assert.deepEqual(roles, { areas: "content", schema: "config", properties: "properties" });
  } finally {
    unregister();
    H.propertyCardCabinetStateResetForTests();
  }
});

test("a click on the front trail toggles once; toggle, action, keycap, and disabled stay correct", async () => {
  H.propertyCardCabinetStateResetForTests();
  H.propertyCardCabinetProvidersResetForTests();
  const plugin = {};
  let toggles = 0;
  let actions = 0;
  const unregister = H.propertyCardRegisterCabinetProvider(plugin, "notebooks", {
    applies: () => ({
      summary: "3 notebooks",
      actions: [{ label: "Sync", onClick: () => { actions += 1; } }],
    }),
    paintKey: () => "notebooks-v1",
    buildBody({ container }) { container.textContent = "Notebook rows"; },
  });
  try {
    const doc = new Document();
    const { card, foot } = makeCard(doc, "eat.md", false);
    const stack = H.propertyCardCabinetsAssemble(card, "eat.md", foot.element, { plugin, view: { dom: card } });
    const panel = stack.querySelector('[data-cabinet-kind="notebooks"]');
    const control = panel.querySelector(".bob-cabinet-toggle");
    const head = panel.querySelector(".bob-cabinet-head");
    const meta = head.querySelector(".bob-cabinet-meta") || (() => {
      const node = doc.createElement("span");
      node.className = "bob-cabinet-meta";
      node.textContent = "stamp";
      head.querySelector(".bob-cabinet-trail").insertBefore(node, head.querySelector(".bob-cabinet-trail").firstChild);
      return node;
    })();
    const keycap = head.querySelector(".bob-cabinet-keycap");
    const action = head.querySelector(".bob-cabinet-action");
    const originalToggle = control.click.bind(control);
    control.click = function clickAndCount() {
      toggles += 1;
      originalToggle();
    };

    assert.equal(control.getAttribute("aria-expanded"), "false");
    meta.click();
    assert.equal(toggles, 1, "a non-interactive trail child toggles exactly once");
    assert.equal(control.getAttribute("aria-expanded"), "true");

    toggles = 0;
    control.click();
    assert.equal(toggles, 1, "clicking the toggle itself does not double-toggle from bubbling");
    assert.equal(control.getAttribute("aria-expanded"), "false");

    toggles = 0;
    action.click();
    assert.equal(actions, 1, "an action button runs its action");
    assert.equal(toggles, 0, "an action button does not toggle the cabinet");
    assert.equal(control.getAttribute("aria-expanded"), "false");

    toggles = 0;
    keycap.click();
    assert.equal(toggles, 1, "a click on the keycap toggles");
    assert.equal(control.getAttribute("aria-expanded"), "true");

    toggles = 0;
    control.disabled = true;
    meta.click();
    assert.equal(toggles, 0, "a disabled toggle never toggles from the front");
    assert.equal(control.getAttribute("aria-expanded"), "true");
  } finally {
    unregister();
    H.propertyCardCabinetStateResetForTests();
  }
});

test("Properties collapse returns focus to the disclosure when focus is in its drawer", () => {
  H.propertyCardCabinetStateResetForTests();
  const doc = new Document();
  const foot = H.propertyCardFootBuildEl(doc, {
    path: "Areas/work.md", disclosureId: "focus-foot", open: true,
    inventory: { count: 1, rows: [], groups: [], issues: [] },
    handlers: { onToggle: (_path, next) => next },
  });
  const inner = foot.drawer.querySelector(".bob-cabinet-drawer-inner");
  const focused = doc.createElement("button");
  inner.appendChild(focused);
  doc.activeElement = focused;
  assert.equal(H.propertyCardCabinetFocusHeadOnClose(foot.disclosure, foot.drawer), true);
  assert.equal(doc.activeElement, foot.disclosure);
});

test("record sheet assembles its Properties foot into the shared cabinet stack", () => {
  H.propertyCardCabinetStateResetForTests();
  const doc = new Document();
  const sheet = doc.createElement("section");
  sheet.className = "bob-record-sheet bob-property-card";
  sheet.setAttribute("data-card-kind", "record");
  sheet.setAttribute("data-record-source", "eat/place-001.md");
  doc.roots = [sheet];
  const plugin = Object.create(LedgerToolsPlugin.prototype);
  plugin.recordSheetFrontmatter = () => ({ type: "record", status: "to_try" });
  plugin.scheduleRecordSheetRefresh = () => true;
  const built = plugin.recordSheetAppendFoot(sheet, {
    identity: { path: "eat/place-001.md" },
    path: "eat/place-001.md",
  }, { sourcePath: "eat/place-001.md", keyLive: true }, doc, {
    inventory: { count: 2, rows: [], groups: [], issues: [] },
    stamp: { state: "valid", text: "Created today", tooltip: "Created stamp" },
  });
  assert.ok(built?.stack);
  const panels = built.stack.querySelectorAll("[data-cabinet-kind]");
  assert.deepEqual(panels.map((panel) => panel.getAttribute("data-cabinet-kind")), ["properties"]);
  assert.equal(built.stack.getAttribute("data-cabinet-source"), "eat/place-001.md");
  H.propertyCardCabinetStateResetForTests();
});

test("album Schema is closed when healthy and still resurfaces on problems", () => {
  const plugin = Object.create(LedgerToolsPlugin.prototype);
  plugin.albumHeaderExpanded = new Map();
  const healthy = { schemaInvalid: false, issues: [], fields: [{ key: "status" }], noun: "restaurant", records: 3 };
  const broken = { schemaInvalid: true, issues: [{ severity: "error", message: "bad schema" }] };
  assert.equal(plugin.albumHeaderIsExpanded("eat.md", healthy), false);
  assert.equal(plugin.albumHeaderIsExpanded("eat.md", broken), false,
    "problems never open a cabinet");
  const attention = H.albumHeaderFoldAttention(broken);
  assert.equal(attention.icon, "✗");
  assert.equal(attention.word, "1 problem");
  assert.equal(H.albumHeaderSummaryText(broken), "bad schema");
  const doc = new Document();
  const fold = H.propertyCardBuildFoldRow(doc, {
    kind: "album", path: "eat.md", noun: "Schema",
    summary: H.albumHeaderSummaryText(broken),
    open: false,
    attention,
  });
  assert.equal(fold.control.getAttribute("aria-expanded"), "false");
  assert.match(fold.element.textContent, /1 problem/);
  assert.match(fold.element.textContent, /bad schema/);
});

test("a stale provider control catches up when another surface already changed the shared choice", async () => {
  H.propertyCardCabinetStateResetForTests();
  H.propertyCardCabinetProvidersResetForTests();
  const plugin = {};
  const notePath = "eat.md";
  let builds = 0;
  let opens = 0;
  let closes = 0;
  const unregister = H.propertyCardRegisterCabinetProvider(plugin, "notebooks", {
    applies: () => ({ summary: "106 notebooks", count: 106 }),
    paintKey: () => "notebooks-v1",
    buildBody({ container }) { builds += 1; container.textContent = "Notebook rows"; },
    onOpen: () => { opens += 1; },
    onClose: () => { closes += 1; },
  });
  try {
    H.propertyCardCabinetSetOpen(notePath, "notebooks", false);
    const doc = new Document();
    const { card, foot } = makeCard(doc, notePath, false);
    const stack = H.propertyCardCabinetsAssemble(card, notePath, foot.element, { plugin, view: { dom: card } });
    const panel = stack.querySelector('[data-cabinet-kind="notebooks"]');
    const control = panel.querySelector(".bob-cabinet-toggle");
    const click = () => control.listeners.get("click").forEach((callback) => callback({ preventDefault() {} }));
    assert.equal(control.getAttribute("aria-expanded"), "false");

    // Reading view opened Records while this Live Preview surface was hidden.
    H.propertyCardCabinetSetOpen(notePath, "notebooks", true);
    click();
    await Promise.resolve();
    assert.equal(control.getAttribute("aria-expanded"), "true");
    assert.equal(panel.querySelector(".bob-cabinet-drawer").getAttribute("data-open"), "true");
    assert.equal(panel.querySelector(".bob-cabinet-provider-content").textContent, "Notebook rows");
    assert.equal(builds, 1);
    assert.equal(opens, 1);

    H.propertyCardCabinetSetOpen(notePath, "notebooks", false);
    click();
    assert.equal(control.getAttribute("aria-expanded"), "false");
    assert.equal(panel.querySelector(".bob-cabinet-drawer").getAttribute("data-open"), "false");
    assert.equal(closes, 1);
    click();
    assert.equal(control.getAttribute("aria-expanded"), "true");
    assert.equal(builds, 1, "reopening preserves the painted body");
    assert.equal(opens, 2);
  } finally {
    unregister();
    H.propertyCardCabinetStateResetForTests();
  }
});

test("paint pick object form paints a target tag and clears it on disarm", async () => {
  H.propertyCardCabinetStateResetForTests();
  H.propertyCardCabinetProvidersResetForTests();
  const plugin = {};
  const unregister = H.propertyCardRegisterCabinetProvider(plugin, "areas", {
    applies: () => ({ summary: "3 areas" }),
    paintKey: () => "areas-v1",
    buildBody({ container }) { container.textContent = "Areas"; },
  });
  try {
    const doc = new Document();
    const { card, foot } = makeCard(doc, "Areas/work.md");
    const stack = H.propertyCardCabinetsAssemble(card, "Areas/work.md", foot.element, {
      plugin, view: { dom: card }, source: "---\ntype: area\n---\n", frontmatter: { type: "area" },
    });
    const numbering = H.propertyCardCabinetNumbering(["areas", "schema"]);
    assert.equal(H.propertyCardCabinetPaintPick(stack, {
      numbering,
      propertiesKey: "0",
      target: { kind: "schema", verb: "open" },
    }), true);
    const schema = stack.querySelector('[data-cabinet-kind="schema"]');
    const properties = stack.querySelector('[data-cabinet-kind="properties"]');
    assert.equal(schema.getAttribute("data-cabinet-next"), "open");
    assert.equal(properties.querySelector("[data-cabinet-keycap]").textContent, "0");
    const tag = schema.querySelector(".bob-cabinet-next");
    assert.ok(tag);
    assert.equal(tag.querySelector(".bob-cabinet-next-key").textContent, "-");
    assert.equal(tag.querySelector(".bob-cabinet-next-verb").textContent, "open");
    H.propertyCardCabinetPaintPick(stack, null);
    assert.equal(schema.getAttribute("data-cabinet-next"), null);
    assert.equal(schema.querySelector(".bob-cabinet-next"), null);
    assert.equal(stack.getAttribute("data-cabinet-pick"), null);
  } finally {
    unregister();
    H.propertyCardCabinetStateResetForTests();
  }
});

test("fold paint next and rest-key numbered option leave no stray attributes", () => {
  H.propertyCardCabinetStateResetForTests();
  const doc = new Document();
  const fold = H.propertyCardBuildFoldRow(doc, {
    kind: "unmapped-kind", path: "eat/place.md", noun: "Details", open: false, keyLive: true,
  });
  const control = fold.control || fold.element;
  assert.equal(H.propertyCardFoldPaintNext(control, "close"), true);
  assert.equal(control.getAttribute("data-cabinet-next"), "close");
  assert.equal(control.querySelector(".bob-cabinet-next-verb").textContent, "close");
  assert.equal(H.propertyCardFoldPaintNext(control, null), true);
  assert.equal(control.getAttribute("data-cabinet-next"), null);
  assert.equal(control.querySelector(".bob-cabinet-next"), null);

  const plugin = {};
  const unregister = H.propertyCardRegisterCabinetProvider(plugin, "notebooks", {
    applies: () => ({ summary: "1 notebook" }),
    paintKey: () => "notebooks-v1",
    buildBody({ container }) { container.textContent = "Notebooks"; },
  });
  try {
    const { card, foot } = makeCard(doc, "eat.md", false);
    const stack = H.propertyCardCabinetsAssemble(card, "eat.md", foot.element, { plugin, view: { dom: card } });
    const numbering = H.propertyCardCabinetNumbering(["notebooks"]);
    const notebooksKey = stack.querySelector('[data-cabinet-kind="notebooks"]').querySelector("[data-cabinet-keycap]");
    const propertiesKey = stack.querySelector('[data-cabinet-kind="properties"]').querySelector("[data-cabinet-keycap]");
    assert.equal(notebooksKey.getAttribute("data-cabinet-rest-key"), "-1");
    H.propertyCardCabinetPaintRestKeys(stack, numbering, true, { numbered: true });
    assert.equal(notebooksKey.getAttribute("data-cabinet-rest-key"), "-1");
    assert.equal(propertiesKey.getAttribute("data-cabinet-rest-key"), "-0");
    H.propertyCardCabinetPaintRestKeys(stack, numbering, true);
    assert.equal(notebooksKey.getAttribute("data-cabinet-rest-key"), "-1");
    assert.equal(propertiesKey.getAttribute("data-cabinet-rest-key"), "-0");
  } finally {
    unregister();
    H.propertyCardCabinetStateResetForTests();
  }
});
