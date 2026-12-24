// Task-link agent marks in Reading views, query rows, and ledger rows.
// The shared resolver and Live Preview extension are covered elsewhere;
// this suite pins DOM placement, skip-robot ordering, in-place repaint,
// detached reconcile, query rows with rings off, and click/toggle.
const assert = require("node:assert/strict");
const Module = require("node:module");
const test = require("node:test");

class TestPlugin {
  constructor(app) { this.app = app; }
}

function installStubs() {
  const originalLoad = Module._load;
  Module._load = function loadWithObsidianStub(request) {
    if (request === "obsidian") {
      return {
        Notice: class {},
        Platform: { isMacOS: false, isMobile: false },
        Plugin: TestPlugin,
        normalizePath: (value) => value,
        parseYaml: (value) => JSON.parse(value),
      };
    }
    if (request === "@codemirror/state") return { Prec: { highest: (value) => value } };
    if (request === "@codemirror/view") return {};
    return originalLoad.call(this, request, ...Array.prototype.slice.call(arguments, 1));
  };
  return originalLoad;
}

const MAIN_PATH = require.resolve("../plugins/bob-ledger-tools/main.js");
function loadPluginModule() {
  const originalLoad = installStubs();
  try {
    delete require.cache[MAIN_PATH];
    return require(MAIN_PATH);
  } finally {
    Module._load = originalLoad;
  }
}
const LedgerToolsPlugin = loadPluginModule();
const h = LedgerToolsPlugin.helpers;
const NOW = new Date("2026-12-21T18:00:00Z");
const BASE = {
  agent: "bob-cli-k3", run: "run-7", state: "running", evidence: 0,
  state_since: "2026-12-21T17:48:00Z", origin: "bind",
};

function nodeClassList(node) {
  const read = () => String(node.getAttribute("class") || "").split(/\s+/).filter(Boolean);
  const write = (names) => node.setAttribute("class", names.join(" "));
  return {
    add(...names) { const all = read(); for (const name of names) if (!all.includes(name)) all.push(name); write(all); },
    remove(...names) { write(read().filter((name) => !names.includes(name))); },
    contains(name) { return read().includes(name); },
  };
}

function matches(node, selector) {
  const tag = String(node.tagName || "").toLowerCase();
  const classes = String(node.getAttribute("class") || "").split(/\s+/).filter(Boolean);
  const parts = String(selector).split(",").map((part) => part.trim());
  if (parts.length > 1) return parts.some((part) => matches(node, part));
  if (selector === "a.internal-link") return tag === "a" && classes.includes("internal-link");
  if (selector === "a[data-bob-task-link-agent-src]") {
    return tag === "a" && node.getAttribute("data-bob-task-link-agent-src") !== null;
  }
  if (selector === "a[data-bob-task-link-src]") {
    return tag === "a" && node.getAttribute("data-bob-task-link-src") !== null;
  }
  if (selector === ".bob-task-link-agent") return classes.includes("bob-task-link-agent");
  if (selector === ".bob-task-link-mark") return classes.includes("bob-task-link-mark");
  if (selector === ".bob-off-clock-link-chip") return classes.includes("bob-off-clock-link-chip");
  if (selector === "li") return tag === "li";
  if (/^h[1-6]$/.test(selector)) return tag === selector;
  return false;
}

function makeDocument() {
  const doc = {
    nodeType: 9,
    childNodes: [],
    createElement(tag) { return makeElement(doc, tag); },
    createTextNode(value) { return makeText(doc, value); },
    querySelectorAll(selector) { return collect(this.body || this, selector); },
    querySelector(selector) { return (this.querySelectorAll(selector) || [])[0] || null; },
    addEventListener(type, handler, options) {
      this.listeners = this.listeners || [];
      this.listeners.push({ type, handler, options });
    },
  };
  doc.body = makeElement(doc, "body");
  doc.appendChild = (child) => append(doc, child);
  append(doc, doc.body);
  return doc;
}

function makeText(doc, value) {
  return {
    nodeType: 3,
    nodeValue: String(value),
    ownerDocument: doc,
    parentNode: null,
    nextSibling: null,
    previousSibling: null,
    get textContent() { return this.nodeValue; },
  };
}

function makeElement(doc, tag, attrs = {}) {
  const node = {
    nodeType: 1,
    tagName: String(tag).toUpperCase(),
    attrs: {},
    childNodes: [],
    listeners: [],
    ownerDocument: doc,
    parentNode: null,
    nextSibling: null,
    previousSibling: null,
    get children() { return this.childNodes.filter((child) => child.nodeType === 1); },
    get className() { return this.getAttribute("class") || ""; },
    get textContent() { return this.childNodes.map((child) => child.textContent || "").join(""); },
    set textContent(value) { this.childNodes = []; if (value) append(this, makeText(doc, value)); },
    getAttribute(name) { return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null; },
    setAttribute(name, value) { this.attrs[name] = String(value); },
    removeAttribute(name) { delete this.attrs[name]; },
    appendChild(child) { return append(this, child); },
    insertBefore(child, before) { return insert(this, child, before); },
    removeChild(child) { return remove(this, child); },
    querySelectorAll(selector) { return collect(this, selector); },
    querySelector(selector) { return (collect(this, selector) || [])[0] || null; },
    contains(other) { let current = other; while (current) { if (current === this) return true; current = current.parentNode; } return false; },
    addEventListener(type, handler) { this.listeners.push({ type, handler }); },
    dispatchEvent(event) {
      for (const { type, handler } of this.listeners) {
        if (type === event.type) handler(event);
      }
    },
  };
  node.classList = nodeClassList(node);
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
  return node;
}

function detach(node) {
  if (node.parentNode) remove(node.parentNode, node);
}
function append(parent, child) { return insert(parent, child, null); }
function insert(parent, child, before) {
  detach(child);
  const index = before ? parent.childNodes.indexOf(before) : -1;
  const at = index < 0 ? parent.childNodes.length : index;
  const previous = parent.childNodes[at - 1] || null;
  const next = parent.childNodes[at] || null;
  child.parentNode = parent;
  child.previousSibling = previous;
  child.nextSibling = next;
  if (previous) previous.nextSibling = child;
  if (next) next.previousSibling = child;
  parent.childNodes.splice(at, 0, child);
  return child;
}
function remove(parent, child) {
  const index = parent.childNodes.indexOf(child);
  if (index < 0) return child;
  const previous = parent.childNodes[index - 1] || null;
  const next = parent.childNodes[index + 1] || null;
  if (previous) previous.nextSibling = next;
  if (next) next.previousSibling = previous;
  parent.childNodes.splice(index, 1);
  child.parentNode = null;
  child.previousSibling = null;
  child.nextSibling = null;
  return child;
}
function collect(root, selector) {
  const found = [];
  const walk = (node) => {
    if (!node) return;
    for (const child of node.childNodes || []) {
      if (child.nodeType === 1 && matches(child, selector)) found.push(child);
      walk(child);
    }
  };
  walk(root);
  return found;
}
function el(doc, tag, attrs, ...children) {
  const node = makeElement(doc, tag, attrs);
  for (const child of children) node.appendChild(typeof child === "string" ? makeText(doc, child) : child);
  return node;
}
function link(doc, href, label = "target") {
  return el(doc, "a", { class: "internal-link", "data-href": href }, label);
}
function placementOf(anchor) {
  const parent = anchor.parentNode;
  const tag = String(parent && parent.tagName || "");
  if (["DEL", "S", "STRIKE"].includes(tag) && parent.childNodes.length === 1 && parent.childNodes[0] === anchor) {
    return parent;
  }
  return anchor;
}
function hostAfter(anchor) {
  const next = placementOf(anchor).nextSibling;
  return next && next.classList && next.classList.contains("bob-task-link-agent") ? next : null;
}
function ringBefore(anchor) {
  const prev = placementOf(anchor).previousSibling;
  return prev && prev.classList && prev.classList.contains("bob-task-link-mark") ? prev : null;
}
function orderOf(parent) {
  return (parent.childNodes || []).map((node) => {
    if (node.nodeType === 3) return "text";
    const cls = String(node.getAttribute && node.getAttribute("class") || "");
    if (cls.includes("internal-link") || String(node.tagName) === "A") return "link";
    if (cls.includes("bob-task-link-agent")) return "robot";
    if (cls.includes("bob-off-clock-link-chip")) return "offclock";
    if (cls.includes("bob-unblocked-glyph")) return "unblocked";
    if (cls.includes("bob-frees-mark")) return "frees";
    if (cls.includes("bob-keep-moving-mark")) return "keep";
    if (["DEL", "S", "STRIKE"].includes(String(node.tagName))) return "strike";
    return "other";
  }).filter((name) => name !== "text" || true);
}

function makePlugin(doc, options = {}) {
  const opened = [];
  const cards = [];
  const plugin = Object.create(LedgerToolsPlugin.prototype);
  plugin.app = {
    metadataCache: {
      getFirstLinkpathDest(path) {
        return path ? { path: path.endsWith(".md") ? path : path + ".md", extension: "md" } : null;
      },
    },
    workspace: {
      on() { return {}; },
      getLeavesOfType() { return []; },
      openLinkText(...args) { opened.push(args); },
    },
  };
  plugin.agentChipsEnabled = options.agentChipsEnabled !== false;
  plugin.taskLinkMarksEnabled = options.taskLinkMarksEnabled !== false;
  plugin.taskLinkAgentMarksNow = () => NOW;
  plugin.agentChipsNow = () => NOW;
  plugin.taskLinkAgentTargetResolve = options.resolve || ((input) => ({
    key: "bob.md\u0000fix",
    state: "in-progress",
    targetPath: "bob.md",
    lineText: "- [/] #task Fix the parser [[agents/2026/bob-cli-k3|🤖 bob-cli-k3]] ^fix",
    agents: [{ pathPart: "agents/2026/bob-cli-k3", stem: "bob-cli-k3" }],
  }));
  plugin.agentNoteFacts = options.facts || (() => h.agentNoteFactsFromFrontmatter({ ...BASE }));
  plugin.openAgentCard = (req) => { cards.push(req); return req; };
  plugin.taskLinkMarkReadingDocuments = () => [doc];
  plugin.registeredPostProcessors = [];
  plugin.registeredDomEvents = [];
  plugin.pendingReadingFrames = [];
  plugin.taskLinkAgentMarkReadingFrame = (callback) => plugin.pendingReadingFrames.push(callback);
  plugin.taskLinkMarkReadingFrame = (callback) => plugin.pendingReadingFrames.push(callback);
  plugin.registerMarkdownPostProcessor = (handler, order) => plugin.registeredPostProcessors.push({ handler, order });
  plugin.registerDomEvent = (node, type, handler) => plugin.registeredDomEvents.push({ node, type, handler });
  plugin.registerEvent = () => {};
  plugin.register = () => {};
  if (options.withRings) plugin.setupTaskLinkMarksReading();
  plugin.setupTaskLinkAgentMarksReading();
  return { plugin, opened, cards };
}

function agentProcessor(plugin) {
  return plugin.registeredPostProcessors.find((entry) => entry.order === 56).handler;
}
function ringProcessor(plugin) {
  return plugin.registeredPostProcessors.find((entry) => entry.order === 55).handler;
}

test("Reading post-processor stamps source paths and inserts the robot after the link", () => {
  const doc = makeDocument();
  const { plugin } = makePlugin(doc);
  const anchor = link(doc, "bob.md#^fix");
  const ordinary = link(doc, "other-note");
  const root = el(doc, "div", {}, anchor, ordinary);
  agentProcessor(plugin)(root, { sourcePath: "notes/source.md" });
  assert.equal(plugin.registeredPostProcessors[0].order, 56);
  assert.equal(anchor.getAttribute("data-bob-task-link-agent-src"), "notes/source.md");
  const host = hostAfter(anchor);
  assert.ok(host);
  assert.equal(host.getAttribute("data-bob-agent-pip"), "dot");
  assert.equal(host.getAttribute("role"), "button");
  assert.equal(host.getAttribute("title"), null);
  assert.match(host.getAttribute("aria-label"), /bob-cli-k3/);
  assert.equal(ordinary.getAttribute("data-bob-task-link-agent-src"), null);
  assert.equal(hostAfter(ordinary), null);
});

test("struck links place the robot after the del wrapper", () => {
  const doc = makeDocument();
  const { plugin } = makePlugin(doc);
  const anchor = link(doc, "bob.md#^fix");
  const struck = el(doc, "del", {}, anchor);
  const root = el(doc, "div", {}, struck);
  agentProcessor(plugin)(root, { sourcePath: "notes/source.md" });
  assert.equal(hostAfter(anchor), struck.nextSibling);
  assert.equal(struck.nextSibling.getAttribute("class"), "bob-task-link-agent");
});

test("embeds render, while embed headers, metadata, plugin chips, and managed edge rows stay raw", () => {
  const doc = makeDocument();
  const { plugin } = makePlugin(doc);
  const source = "notes/source.md";
  const headerLink = link(doc, "bob.md#^header");
  const header = el(doc, "div", { class: "markdown-embed-link" }, headerLink);
  const embedLink = link(doc, "bob.md#^embed");
  const embed = el(doc, "div", { class: "markdown-embed-content" }, embedLink);
  const propertyLink = link(doc, "bob.md#^property");
  const properties = el(doc, "div", { class: "metadata-container" }, propertyLink);
  const chipLink = link(doc, "bob.md#^chip");
  const chipRow = el(doc, "li", { class: "bob-dep-row" }, chipLink);
  const edgeLink = link(doc, "bob.md#^edge");
  const edgeRow = el(doc, "li", {}, "- DEPENDS ON: ", edgeLink);
  const root = el(doc, "div", {}, header, embed, properties, chipRow, edgeRow);
  agentProcessor(plugin)(root, { sourcePath: source });
  assert.equal(hostAfter(headerLink), null);
  assert.ok(hostAfter(embedLink));
  assert.equal(hostAfter(propertyLink), null);
  assert.equal(hostAfter(chipLink), null);
  assert.equal(hostAfter(edgeLink), null);
});

test("Pomodoro ledger rows get the robot and never a ring; mixed rows stay eligible", () => {
  const doc = makeDocument();
  const { plugin } = makePlugin(doc, { withRings: true });
  plugin.taskLinkMarkResolve = (input) => ({
    key: "bob.md\u0000" + input.blockId,
    state: "ready",
    title: "A task title",
    targetPath: "bob.md",
  });
  const heading = el(doc, "h2", {}, "Pomodoros");
  const entries = el(doc, "ul", {});
  const openEntry = el(doc, "li", { "data-task": " " });
  const openChildren = el(doc, "ul", {});
  const openLink = link(doc, "bob.md#^open");
  const dedicatedOpen = el(doc, "li", {}, openLink);
  openChildren.appendChild(dedicatedOpen);
  openEntry.appendChild(openChildren);
  entries.appendChild(openEntry);

  const closedEntry = el(doc, "li", { "data-task": "x" });
  const closedChildren = el(doc, "ul", {});
  const closedLink = link(doc, "bob.md#^closed");
  const closedStruck = el(doc, "li", {}, el(doc, "del", {}, closedLink));
  closedChildren.appendChild(closedStruck);
  closedEntry.appendChild(closedChildren);
  entries.appendChild(closedEntry);

  const mixedEntry = el(doc, "li", { "data-task": " " });
  const mixedChildren = el(doc, "ul", {});
  const mixedLink = link(doc, "bob.md#^mixed");
  mixedChildren.appendChild(el(doc, "li", {}, "See also ", mixedLink));
  mixedEntry.appendChild(mixedChildren);
  entries.appendChild(mixedEntry);

  doc.body.appendChild(heading);
  doc.body.appendChild(entries);
  const root = doc.body;
  ringProcessor(plugin)(root, { sourcePath: "2026/20261221.md" });
  agentProcessor(plugin)(root, { sourcePath: "2026/20261221.md" });
  assert.equal(ringBefore(openLink), null);
  assert.ok(hostAfter(openLink));
  assert.equal(ringBefore(closedLink), null);
  assert.ok(hostAfter(closedLink));
  assert.ok(ringBefore(mixedLink));
  assert.ok(hostAfter(mixedLink));
  agentProcessor(plugin)(root, { sourcePath: "2026/20261221.md" });
  assert.equal(collect(dedicatedOpen, ".bob-task-link-agent").length, 1);
  assert.equal(collect(closedStruck, ".bob-task-link-agent").length, 1);
});

test("Tasks-styled parent checkbox retry keeps nested ledger robots", () => {
  const doc = makeDocument();
  const { plugin } = makePlugin(doc);
  const heading = el(doc, "h2", {}, "Pomodoros");
  const entries = el(doc, "ul", {});
  const openEntry = el(doc, "li", {
    class: "plugin-tasks-list-item task-list-item",
    "data-task": " ",
  });
  const openChildren = el(doc, "ul", {});
  const openLink = link(doc, "bob.md#^fix");
  const dedicatedOpen = el(doc, "li", {}, "🍅 ", openLink);
  openChildren.appendChild(dedicatedOpen);
  openEntry.appendChild(openChildren);
  entries.appendChild(openEntry);
  doc.body.appendChild(heading);
  doc.body.appendChild(entries);
  const ctx = { sourcePath: "2026/20261221.md" };
  agentProcessor(plugin)(dedicatedOpen, ctx);
  assert.ok(hostAfter(openLink), "child-row pass paints the nested robot");
  agentProcessor(plugin)(openEntry, ctx);
  agentProcessor(plugin)(openEntry, ctx);
  assert.ok(hostAfter(openLink), "parent Tasks retry must not strip nested robots");
  assert.equal(collect(dedicatedOpen, ".bob-task-link-agent").length, 1);
  const parentOnly = link(doc, "bob.md#^other");
  const parentOnlyRow = el(doc, "li", {}, "🍅 ", parentOnly);
  openChildren.appendChild(parentOnlyRow);
  agentProcessor(plugin)(openEntry, ctx);
  assert.ok(hostAfter(parentOnly), "parent pass paints nested ledger rows");
  plugin.sweepTaskLinkAgentMarksReading();
  plugin.sweepTaskLinkAgentMarksReading();
  assert.ok(hostAfter(openLink));
  assert.ok(hostAfter(parentOnly));
});

test("Reading preview title-ownership chrome keeps nested ledger robots", () => {
  const doc = makeDocument();
  const { plugin } = makePlugin(doc, { withRings: true });
  const heading = el(doc, "h2", {}, "Pomodoros");
  const entries = el(doc, "ul", {});
  const openEntry = el(doc, "li", {
    class: "plugin-tasks-list-item task-list-item",
    "data-task": " ",
  });
  const openChildren = el(doc, "ul", {});
  const openLink = link(doc, "bob.md#^fix");
  const bullet = el(doc, "span", { class: "list-bullet" });
  const dedicatedOpen = el(doc, "li", {}, bullet, "🍅 ", openLink);
  openChildren.appendChild(dedicatedOpen);
  openEntry.appendChild(openChildren);
  entries.appendChild(openEntry);
  const preview = el(doc, "div", {
    class: "markdown-preview-view markdown-rendered bob-property-card-owns-title",
  }, heading, entries);
  doc.body.appendChild(preview);
  const ctx = { sourcePath: "2026/20261221.md" };
  assert.equal(plugin.taskLinkMarkReadingIsLedgerRow(openLink, ctx.sourcePath), true);
  assert.equal(plugin.taskLinkAgentMarkReadingContainerExcluded(openLink), false);
  ringProcessor(plugin)(preview, ctx);
  agentProcessor(plugin)(dedicatedOpen, ctx);
  assert.ok(hostAfter(openLink), "child-row pass paints under preview chrome");
  agentProcessor(plugin)(openEntry, ctx);
  agentProcessor(plugin)(preview, ctx);
  plugin.sweepTaskLinkAgentMarksReading();
  plugin.sweepTaskLinkAgentMarksReading();
  assert.ok(hostAfter(openLink), "preview title-ownership must not strip ledger robots");
  assert.equal(collect(dedicatedOpen, ".bob-task-link-agent").length, 1);
  assert.equal(ringBefore(openLink), null);
});

test("TA7: off-clock chip skips the robot in both insertion orders", () => {
  const doc = makeDocument();
  const { plugin } = makePlugin(doc);
  const heading = el(doc, "h2", {}, "Pomodoros");
  const entries = el(doc, "ul", {});
  const openEntry = el(doc, "li", { "data-task": " " });
  const openChildren = el(doc, "ul", {});
  const first = link(doc, "bob.md#^fix");
  const second = link(doc, "bob.md#^other");
  const rowA = el(doc, "li", {}, first);
  const rowB = el(doc, "li", {}, second);
  openChildren.appendChild(rowA);
  openChildren.appendChild(rowB);
  openEntry.appendChild(openChildren);
  entries.appendChild(openEntry);
  doc.body.appendChild(heading);
  doc.body.appendChild(entries);

  const chipA = el(doc, "span", { class: "bob-off-clock-link-chip" }, "off");
  rowA.appendChild(chipA);
  agentProcessor(plugin)(rowA, { sourcePath: "2026/20261221.md" });
  assert.deepEqual(orderOf(rowA).filter((name) => name !== "text"), ["link", "robot", "offclock"]);

  agentProcessor(plugin)(rowB, { sourcePath: "2026/20261221.md" });
  const after = plugin.offClockLinkChipReadingInsertAfter(second);
  const chipB = el(doc, "span", { class: "bob-off-clock-link-chip" }, "off");
  after.parentNode.insertBefore(chipB, after.nextSibling || null);
  assert.deepEqual(orderOf(rowB).filter((name) => name !== "text"), ["link", "robot", "offclock"]);
});

test("in-place repaint keeps the host and switches pip (TL1, TL6)", () => {
  const doc = makeDocument();
  let state = "running";
  const { plugin } = makePlugin(doc, {
    facts: () => h.agentNoteFactsFromFrontmatter({ ...BASE, state }),
  });
  const anchor = link(doc, "bob.md#^fix");
  const root = el(doc, "div", {}, anchor);
  doc.body.appendChild(root);
  agentProcessor(plugin)(root, { sourcePath: "notes/source.md" });
  const original = hostAfter(anchor);
  assert.equal(original.getAttribute("data-bob-agent-pip"), "dot");
  state = "needs_you";
  plugin.sweepTaskLinkAgentMarksReading();
  assert.equal(hostAfter(anchor), original);
  assert.equal(original.getAttribute("data-bob-agent-pip"), "ask");
  assert.equal(original.getAttribute("class"), "bob-task-link-agent");
  assert.match(original.getAttribute("aria-label"), /Needs you/);
});

test("a reused Reading host goes from a request to a run and back, and only a run opens", () => {
  const doc = makeDocument();
  let state = null;
  let request = h.agentRequestsForText("- [ ] #task Fix #agent\n\t```sase @apollo\n\t```").requests.get(0);
  const { plugin, cards, opened } = makePlugin(doc, {
    facts: () => h.agentFactsWithMachine(
      h.agentNoteFactsFromFrontmatter({ ...BASE, state: state || "accepted", host: "athena" }), plugin.agentMachines(),
    ),
  });
  plugin.agentMachines = () => ({
    machines: [{ name: "athena", color: "blue" }, { name: "apollo", color: "orange" }], defaultName: "athena", invalid: false,
  });
  plugin.taskLinkAgentMarkRequest = () => request;
  const anchor = link(doc, "bob.md#^fix");
  const root = el(doc, "div", {}, anchor);
  doc.body.appendChild(root);
  agentProcessor(plugin)(root, { sourcePath: "notes/source.md" });
  const host = hostAfter(anchor);
  const press = (event) => host.dispatchEvent({ preventDefault() {}, stopPropagation() {}, ...event });
  const pressAll = () => {
    press({ type: "click", button: 0 });
    press({ type: "click", button: 0, ctrlKey: true });
    press({ type: "keydown", key: "Enter" });
    return [cards.splice(0).length, opened.splice(0).length];
  };
  const expect = (role, tabindex, pip, machine, presses) => {
    plugin.sweepTaskLinkAgentMarksReading();
    assert.equal(hostAfter(anchor), host, "the same host");
    assert.deepEqual([host.getAttribute("role"), host.getAttribute("tabindex"), host.getAttribute("data-bob-agent-pip"),
      ...host.childNodes.map((tag) => tag.getAttribute("data-bob-agent-machine"))], [role, tabindex, pip, machine]);
    assert.deepEqual(pressAll(), presses);
  };
  expect("img", null, null, "apollo", [0, 0]);
  state = "queued";
  expect("button", "0", "ring", "athena", [2, 1]);
  state = "running";
  expect("button", "0", "dot", "athena", [2, 1]);
  state = "accepted";
  expect("img", null, null, "apollo", [0, 0]);
  request = null;
  plugin.sweepTaskLinkAgentMarksReading();
  assert.equal(hostAfter(anchor), null, "nothing is left to name");
});

test("detached Reading sections update quietly", () => {
  const doc = makeDocument();
  let state = "running";
  const { plugin } = makePlugin(doc, {
    facts: () => h.agentNoteFactsFromFrontmatter({ ...BASE, state }),
  });
  const onPage = link(doc, "bob.md#^fix");
  const offPage = link(doc, "bob.md#^fix");
  let offPageConnected = true;
  Object.defineProperty(onPage, "isConnected", { get: () => true });
  Object.defineProperty(offPage, "isConnected", { get: () => offPageConnected });
  const visibleRoot = el(doc, "div", {}, onPage);
  const hiddenRoot = el(doc, "div", {}, offPage);
  doc.body.appendChild(visibleRoot);
  doc.body.appendChild(hiddenRoot);
  agentProcessor(plugin)(visibleRoot, { sourcePath: "notes/source.md" });
  agentProcessor(plugin)(hiddenRoot, { sourcePath: "notes/source.md" });
  assert.equal(hostAfter(onPage).getAttribute("data-bob-agent-pip"), "dot");
  assert.equal(hostAfter(offPage).getAttribute("data-bob-agent-pip"), "dot");

  doc.body.removeChild(hiddenRoot);
  offPageConnected = false;
  state = "needs_you";
  plugin.sweepTaskLinkAgentMarksReading();
  assert.equal(hostAfter(onPage).getAttribute("data-bob-agent-pip"), "ask");
  assert.equal(hostAfter(offPage).getAttribute("data-bob-agent-pip"), "ask");
});

test("detached-anchor tracking is weak and bounded", () => {
  const doc = makeDocument();
  const { plugin } = makePlugin(doc);
  for (let index = 0; index < 2400; index += 1) {
    plugin.taskLinkAgentMarkReadingTrack({ index });
  }
  assert.ok(plugin.taskLinkAgentMarkReadingTracked.length <= 2250, `tracked ${plugin.taskLinkAgentMarkReadingTracked.length}`);
  assert.ok(plugin.taskLinkAgentMarkReadingTracked.length >= 2000);
  const same = link(doc, "bob.md#^once");
  const before = plugin.taskLinkAgentMarkReadingTracked.length;
  plugin.taskLinkAgentMarkReadingTrack(same);
  plugin.taskLinkAgentMarkReadingTrack(same);
  assert.equal(plugin.taskLinkAgentMarkReadingTracked.length, before + 1);
});

test("query-row retry sees links added after the Markdown post-processor, with rings off", () => {
  const doc = makeDocument();
  const { plugin } = makePlugin(doc, { withRings: true, taskLinkMarksEnabled: false });
  plugin.taskLinkMarkResolve = () => null;
  const row = el(doc, "li", {
    class: "plugin-tasks-list-item",
    "data-task": "*",
    "data-task-path": "tasks/own.md",
  });
  agentProcessor(plugin)(row, { sourcePath: "dash.md" });
  ringProcessor(plugin)(row, { sourcePath: "dash.md" });
  assert.ok(plugin.pendingReadingFrames.length >= 1);
  const anchor = link(doc, "bob.md#^late");
  row.appendChild(anchor);
  while (plugin.pendingReadingFrames.length) plugin.pendingReadingFrames.shift()();
  assert.equal(anchor.getAttribute("data-bob-task-link-agent-src"), "tasks/own.md");
  assert.ok(hostAfter(anchor));
  assert.equal(ringBefore(anchor), null);
});

test("a Tasks query row resolves against its own task path; unknown query paths stay neutral", () => {
  const doc = makeDocument();
  const calls = [];
  const { plugin } = makePlugin(doc, {
    resolve: (input) => {
      calls.push(input);
      return {
        key: "bob.md\u0000fix",
        state: "in-progress",
        targetPath: "bob.md",
        lineText: "",
        agents: [{ pathPart: "agents/2026/bob-cli-k3", stem: "bob-cli-k3" }],
      };
    },
  });
  const queryLink = link(doc, "bob.md#^query");
  const queryRow = el(doc, "li", {
    class: "plugin-tasks-list-item",
    "data-task": "*",
    "data-task-path": "tasks/own.md",
  }, queryLink);
  const noPathLink = link(doc, "bob.md#^unknown");
  const unknownRow = el(doc, "li", { class: "plugin-tasks-list-item", "data-task": "*" }, noPathLink);
  const root = el(doc, "div", {}, queryRow, unknownRow);
  agentProcessor(plugin)(root, { sourcePath: "dash.md" });
  assert.equal(queryLink.getAttribute("data-bob-task-link-agent-src"), "tasks/own.md");
  assert.ok(hostAfter(queryLink));
  assert.equal(noPathLink.getAttribute("data-bob-task-link-agent-src"), null);
  assert.equal(hostAfter(noPathLink), null);
  assert.equal(calls[0].sourcePath, "tasks/own.md");
  assert.equal(calls.some((call) => call.sourcePath === "dash.md"), false);
});

test("sweep stamps Tasks query rows that appear after the Markdown post-processor", () => {
  const doc = makeDocument();
  const { plugin } = makePlugin(doc);
  const root = el(doc, "div", {});
  doc.body.appendChild(root);
  agentProcessor(plugin)(root, { sourcePath: "queries.md" });
  const anchor = link(doc, "areas/work#^ready-1");
  const row = el(
    doc,
    "li",
    { class: "plugin-tasks-list-item", "data-task": "*", "data-task-path": "areas/work.md" },
    anchor,
  );
  root.appendChild(row);
  assert.equal(hostAfter(anchor), null);
  plugin.sweepTaskLinkAgentMarksReading();
  assert.equal(anchor.getAttribute("data-bob-task-link-agent-src"), "areas/work.md");
  assert.ok(hostAfter(anchor));
});

test("a recreated query mark activates once after innerHTML replacement", () => {
  const doc = makeDocument();
  const { plugin, cards } = makePlugin(doc);
  const anchor = link(doc, "bob.md#^fix");
  const row = el(doc, "li", {
    class: "plugin-tasks-list-item",
    "data-task": "*",
    "data-task-path": "bob.md",
  }, anchor);
  doc.body.appendChild(row);
  agentProcessor(plugin)(row, { sourcePath: "dash.md" });
  const oldHost = hostAfter(anchor);
  assert.ok(oldHost);
  const attrs = { ...oldHost.attrs };
  row.removeChild(oldHost);
  const clone = el(doc, "span", attrs);
  row.insertBefore(clone, anchor.nextSibling);
  plugin.sweepTaskLinkAgentMarksReading();
  const host = hostAfter(anchor);
  assert.ok(host);
  host.dispatchEvent({
    type: "click",
    button: 0,
    preventDefault() {},
    stopPropagation() {},
  });
  assert.equal(cards.length, 1);
  assert.equal(cards[0].stem, "bob-cli-k3");
  assert.equal(cards[0].sourcePath, "bob.md");
});

test("Toggle agent chips sweep removes and restores Reading marks; ring toggle does not", () => {
  const doc = makeDocument();
  const { plugin } = makePlugin(doc, { withRings: true });
  plugin.taskLinkMarkResolve = (input) => ({
    key: "bob.md\u0000" + input.blockId,
    state: "ready",
    title: "A task title",
    targetPath: "bob.md",
  });
  const anchor = link(doc, "bob.md#^fix");
  const root = el(doc, "div", {}, anchor);
  doc.body.appendChild(root);
  ringProcessor(plugin)(root, { sourcePath: "notes/source.md" });
  agentProcessor(plugin)(root, { sourcePath: "notes/source.md" });
  assert.ok(hostAfter(anchor));
  plugin.agentChipsEnabled = false;
  plugin.sweepTaskLinkAgentMarksReading();
  assert.equal(hostAfter(anchor), null);
  plugin.agentChipsEnabled = true;
  plugin.sweepTaskLinkAgentMarksReading();
  assert.ok(hostAfter(anchor));
  plugin.taskLinkMarksEnabled = false;
  plugin.sweepTaskLinkMarksReading();
  plugin.sweepTaskLinkAgentMarksReading();
  assert.ok(hostAfter(anchor));
});

test("plain click opens the Agent Card; Mod+click opens the agent note", () => {
  const doc = makeDocument();
  const { plugin, opened, cards } = makePlugin(doc);
  const anchor = link(doc, "bob.md#^fix");
  const root = el(doc, "div", {}, anchor);
  doc.body.appendChild(root);
  agentProcessor(plugin)(root, { sourcePath: "notes/source.md" });
  const host = hostAfter(anchor);
  host.dispatchEvent({
    type: "click",
    button: 0,
    preventDefault() {},
    stopPropagation() {},
  });
  assert.equal(cards.length, 1);
  assert.deepEqual(cards[0], {
    pathPart: "agents/2026/bob-cli-k3",
    stem: "bob-cli-k3",
    sourcePath: "bob.md",
    lineText: "- [/] #task Fix the parser [[agents/2026/bob-cli-k3|🤖 bob-cli-k3]] ^fix",
  });
  host.dispatchEvent({
    type: "click",
    button: 0,
    ctrlKey: true,
    preventDefault() {},
    stopPropagation() {},
  });
  assert.deepEqual(opened, [["agents/2026/bob-cli-k3", "bob.md", "tab"]]);
  host.dispatchEvent({
    type: "keydown",
    key: "Enter",
    preventDefault() {},
    stopPropagation() {},
  });
  assert.equal(cards.length, 2);
});

test("click still opens the Agent Card when a later host sits between the link and the robot", () => {
  const doc = makeDocument();
  const { plugin, cards } = makePlugin(doc);
  const anchor = link(doc, "bob.md#^fix");
  const root = el(doc, "div", {}, anchor);
  doc.body.appendChild(root);
  agentProcessor(plugin)(root, { sourcePath: "notes/source.md" });
  const host = hostAfter(anchor);
  const wedge = el(doc, "span", { class: "bob-unblocked-glyph" }, "✓");
  root.insertBefore(wedge, host);
  assert.equal(anchor.nextSibling, wedge);
  assert.equal(wedge.nextSibling, host);
  host.dispatchEvent({
    type: "click",
    button: 0,
    preventDefault() {},
    stopPropagation() {},
  });
  assert.equal(cards.length, 1);
  assert.equal(cards[0].stem, "bob-cli-k3");
});

test("no model means no host, including settled agents", () => {
  const doc = makeDocument();
  const { plugin } = makePlugin(doc, {
    facts: () => h.agentNoteFactsFromFrontmatter({ ...BASE, state: "accepted" }),
  });
  const anchor = link(doc, "bob.md#^fix");
  const root = el(doc, "div", {}, anchor);
  agentProcessor(plugin)(root, { sourcePath: "notes/source.md" });
  assert.equal(hostAfter(anchor), null);
});

test("Reading sweep leaves Live Preview widgets under .cm-editor", () => {
  const doc = makeDocument();
  const { plugin } = makePlugin(doc);
  const model = h.taskLinkAgentMarkModel({
    agents: [{ token: { pathPart: "agents/2026/bob-cli-k3", stem: "bob-cli-k3" }, facts: h.agentNoteFactsFromFrontmatter({ ...BASE }) }],
    now: NOW, clickPolicy: "every_run",
  });
  const editor = el(doc, "div", { class: "cm-editor" });
  const lpHost = h.buildTaskLinkAgentMarkElement(doc, model);
  editor.appendChild(lpHost);
  doc.body.appendChild(editor);
  const anchor = link(doc, "bob.md#^fix");
  const reading = el(doc, "div", {}, anchor);
  doc.body.appendChild(reading);
  agentProcessor(plugin)(reading, { sourcePath: "notes/source.md" });
  assert.ok(hostAfter(anchor));
  assert.equal(collect(editor, ".bob-task-link-agent").length, 1);
  plugin.sweepTaskLinkAgentMarksReading();
  plugin.sweepTaskLinkAgentMarksReading();
  assert.equal(collect(editor, ".bob-task-link-agent").length, 1);
  assert.equal(hostAfter(anchor) !== null, true);
});

test("connected Reading paints renew liveness; detached-only sweeps do not", () => {
  const connectedDoc = makeDocument();
  const { plugin: connectedPlugin } = makePlugin(connectedDoc);
  const onPage = link(connectedDoc, "bob.md#^fix");
  const visibleRoot = el(connectedDoc, "div", {}, onPage);
  connectedDoc.body.appendChild(visibleRoot);
  agentProcessor(connectedPlugin)(visibleRoot, { sourcePath: "notes/source.md" });
  assert.ok(connectedPlugin.taskLinkAgentMarksLiveAt > 0);

  const doc = makeDocument();
  const { plugin } = makePlugin(doc);
  const offPage = link(doc, "bob.md#^fix");
  let offPageConnected = true;
  Object.defineProperty(offPage, "isConnected", { get: () => offPageConnected });
  const hiddenRoot = el(doc, "div", {}, offPage);
  doc.body.appendChild(hiddenRoot);
  agentProcessor(plugin)(hiddenRoot, { sourcePath: "notes/source.md" });
  doc.body.removeChild(hiddenRoot);
  offPageConnected = false;
  plugin.taskLinkAgentMarksLiveAt = 7;
  plugin.sweepTaskLinkAgentMarksReading();
  assert.equal(plugin.taskLinkAgentMarksLiveAt, 7);
});

test("returning a detached Reading section schedules one restore", () => {
  const doc = makeDocument();
  const { plugin } = makePlugin(doc);
  let restores = 0;
  plugin.scheduleTaskLinkAgentMarksRestore = () => { restores += 1; };
  const offPage = link(doc, "bob.md#^fix");
  let connected = true;
  Object.defineProperty(offPage, "isConnected", { get: () => connected });
  const hiddenRoot = el(doc, "div", {}, offPage);
  doc.body.appendChild(hiddenRoot);
  agentProcessor(plugin)(hiddenRoot, { sourcePath: "notes/source.md" });
  doc.body.removeChild(hiddenRoot);
  connected = false;
  plugin.sweepTaskLinkAgentMarksReading();
  assert.ok((plugin.taskLinkAgentMarkReadingReturnDetached || []).length >= 1);
  connected = true;
  doc.body.appendChild(hiddenRoot);
  plugin.taskLinkAgentMarkReadingNoteReturn();
  assert.equal(restores, 1);
  plugin.taskLinkAgentMarkReadingPainting = true;
  plugin.taskLinkAgentMarkReadingNoteReturn();
  assert.equal(restores, 1);
});

test("Ctrl+Shift+click does not open a card in Reading view", () => {
  const doc = makeDocument();
  const { plugin, cards, opened } = makePlugin(doc);
  const anchor = link(doc, "bob.md#^fix");
  const root = el(doc, "div", {}, anchor);
  doc.body.appendChild(root);
  agentProcessor(plugin)(root, { sourcePath: "notes/source.md" });
  const host = hostAfter(anchor);
  host.dispatchEvent({
    type: "click",
    button: 0,
    ctrlKey: true,
    shiftKey: true,
    preventDefault() {},
    stopPropagation() {},
  });
  assert.equal(cards.length, 0);
  assert.equal(opened.length, 0);
  plugin.agentChipsEnabled = false;
  host.dispatchEvent({
    type: "click",
    button: 0,
    preventDefault() {},
    stopPropagation() {},
  });
  assert.equal(cards.length, 0);
});

test("mixed document: late query row, struck closed-entry, off-clock order", () => {
  const doc = makeDocument();
  const { plugin } = makePlugin(doc, { withRings: true, taskLinkMarksEnabled: false });
  plugin.taskLinkMarkResolve = () => null;
  const heading = el(doc, "h2", {}, "Pomodoros");
  const entries = el(doc, "ul", {});
  const closedEntry = el(doc, "li", { "data-task": "x" });
  const closedChildren = el(doc, "ul", {});
  const closedLink = link(doc, "bob.md#^fix");
  const closedRow = el(doc, "li", {}, el(doc, "del", {}, closedLink));
  closedChildren.appendChild(closedRow);
  closedEntry.appendChild(closedChildren);
  entries.appendChild(closedEntry);
  doc.body.appendChild(heading);
  doc.body.appendChild(entries);
  agentProcessor(plugin)(doc.body, { sourcePath: "2026/20261221.md" });
  assert.ok(hostAfter(closedLink));
  const chip = el(doc, "span", { class: "bob-off-clock-link-chip" }, "off");
  closedRow.appendChild(chip);
  plugin.sweepTaskLinkAgentMarksReading();
  assert.deepEqual(orderOf(closedRow).filter((name) => name !== "text" && name !== "strike"), ["robot", "offclock"]);
  const late = link(doc, "bob.md#^late");
  const row = el(doc, "li", {
    class: "plugin-tasks-list-item",
    "data-task": "*",
    "data-task-path": "bob.md",
  }, late);
  doc.body.appendChild(row);
  plugin.sweepTaskLinkAgentMarksReading();
  plugin.sweepTaskLinkAgentMarksReading();
  assert.ok(hostAfter(late));
  assert.ok(hostAfter(closedLink));
});
