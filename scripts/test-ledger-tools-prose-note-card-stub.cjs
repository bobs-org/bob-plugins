// Prose Card local identity, title-page shell, numbering affordance, and gate.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const test = require("node:test");

function parseYaml(source) {
  const result = {};
  for (const line of String(source || "").split(/\r?\n/)) {
    const match = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(line);
    if (!match) continue;
    const [, key, raw] = match;
    const value = raw.trim();
    if (value === "true") result[key] = true;
    else if (value === "false") result[key] = false;
    else if (value === "null" || value === "~") result[key] = null;
    else if (value.startsWith("[") && value.endsWith("]")) {
      result[key] = value.slice(1, -1).split(",").map((part) => scalar(part.trim()));
    } else result[key] = scalar(value);
  }
  return result;
}

function scalar(value) {
  if ((value.startsWith("\"") && value.endsWith("\"")) || (value.startsWith("'") && value.endsWith("'"))) {
    return value.slice(1, -1);
  }
  return value;
}

const originalLoad = Module._load;
Module._load = function loadWithStubs(request, parent, isMain) {
  if (request === "obsidian") return {
    MarkdownView: class {}, Modal: class {}, Notice: class {}, Plugin: class {},
    Platform: { isDesktopApp: true }, normalizePath: (value) => value, parseYaml,
  };
  if (request === "@codemirror/state") return {};
  if (request === "@codemirror/view") return {};
  return originalLoad.call(this, request, parent, isMain);
};
const LedgerToolsPlugin = require("../plugins/bob-ledger-tools/main.js");
const { helpers: H } = LedgerToolsPlugin;
Module._load = originalLoad;

const fixtures = path.join(__dirname, "fixtures", "note-cards");

function fixtureFrontmatter(name) {
  const text = fs.readFileSync(path.join(fixtures, name), "utf8");
  const match = /^---\s*\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
  assert.ok(match, `${name} has frontmatter`);
  return parseYaml(match[1]);
}

function tree(node) {
  return [node, ...(node.children || []).flatMap(tree)];
}

class MiniClassList {
  constructor(node) { this.node = node; this.values = new Set(); }
  add(...names) { for (const name of names) this.values.add(name); this.sync(); }
  remove(...names) { for (const name of names) this.values.delete(name); this.sync(); }
  contains(name) { return this.values.has(name); }
  sync() { this.node.attributes.class = Array.from(this.values).join(" "); }
}

class MiniNode {
  constructor(tagName, ownerDocument, text = null) {
    this.tagName = String(tagName).toUpperCase();
    this.ownerDocument = ownerDocument;
    this.nodeValue = text;
    this.attributes = {};
    this.children = [];
    this.listeners = {};
    this.classList = new MiniClassList(this);
    this.parentNode = null;
    this._textContent = text === null ? "" : String(text);
  }
  get textContent() { return this.nodeValue === null ? this.children.map((child) => child.textContent).join("") : this._textContent; }
  set textContent(value) { this._textContent = String(value ?? ""); this.children = []; }
  setAttribute(name, value) {
    this.attributes[name] = String(value);
    if (name === "class") this.classList.values = new Set(String(value).split(/\s+/).filter(Boolean));
  }
  getAttribute(name) { return Object.prototype.hasOwnProperty.call(this.attributes, name) ? this.attributes[name] : null; }
  appendChild(node) { node.parentNode = this; this.children.push(node); return node; }
  removeChild(node) { this.children = this.children.filter((child) => child !== node); node.parentNode = null; return node; }
  addEventListener(name, handler) { (this.listeners[name] ||= []).push(handler); }
  dispatch(name, event = {}) { for (const handler of this.listeners[name] || []) handler({ preventDefault() {}, ...event }); }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  querySelectorAll(selector) {
    const className = selector.startsWith(".") ? selector.slice(1) : "";
    const attribute = /^\[([^=\]]+)(?:=['"]([^'"]+)['"])?\]$/.exec(selector);
    return tree(this).slice(1).filter((node) => {
      if (className) return node.classList.contains(className);
      if (attribute) {
        const value = node.getAttribute(attribute[1]);
        return attribute[2] === undefined ? value !== null : value === attribute[2];
      }
      return false;
    });
  }
}

function miniDocument() {
  return {
    createElement(tag) { return new MiniNode(tag, this); },
    createTextNode(text) { return new MiniNode("#text", this, text); },
  };
}

test("the prose kit seeds agree with the family and keep the file stem verbatim", () => {
  assert.equal(H.PROSE_NOTE_CARD_KIND, "prose");
  assert.equal(H.propertyCardSpecies(H.PROSE_NOTE_CARD_KIND).tile, "folio");
  assert.equal(Object.hasOwn(H.propertyCardSpecies(H.PROSE_NOTE_CARD_KIND), "foldDefault"), false);
  assert.equal(H.PROSE_NOTE_CARD_HOST_KIND, "prose");
  assert.equal(H.PROSE_NOTE_CARD_MOUNT_ATTR, "data-prose-source");
  assert.equal(H.PROSE_NOTE_CARD_SURFACE_CLASS, "bob-prose-note-card");
  assert.equal(H.PROSE_NOTE_CARD_FOOT_KIND, "prose");
  assert.equal(H.PROSE_NOTE_CARD_OUTLINE_SLOT, "prose-outline");
  assert.equal(H.proseNoteCardStem("Notes/Why I built SASE.md"), "Why I built SASE");
  assert.equal(H.proseNoteCardStem("blog/sase_blog_contents.md"), "sase_blog_contents");
  assert.equal(H.proseNoteCardStem(""), "");
});

test("= uses the Prose contract when confirmed and opens the safe list on older bob", () => {
  assert.equal(H.proseNoteCardEditorRoute(["props_v1", "props_prose_contract_v1"]), "settings");
  assert.equal(H.proseNoteCardEditorRoute(["props_v1", "props_contract_v1"]), "list");
  const opened = [];
  const plugin = {
    propertyCapabilityState: () => ({ proseContract: "confirmed" }),
    openPropertyEditor: (options) => { opened.push(options); },
  };
  assert.equal(H.proseNoteCardEditorCapabilityConfirmed(plugin), true);
  assert.equal(H.proseNoteCardEditorOpen(plugin, "notes/no-title.md"), true);
  assert.deepEqual(opened[0], { filePath: "notes/no-title.md", noteKind: "prose", focusSettings: true });

  plugin.propertyCapabilityState = () => ({ proseContract: "absent" });
  assert.equal(H.proseNoteCardEditorOpen(plugin, "notes/no-title.md"), true);
  assert.deepEqual(opened[1], { filePath: "notes/no-title.md" }, "older bob opens the list without title focus-or-add");
  assert.equal(H.proseNoteCardEditorOpen(plugin, ""), false);
});

test("the local model handles fixtures, both prose spellings, titles, and numbering", () => {
  const legacy = H.proseNoteCardModel({
    path: "scripts/fixtures/note-cards/prose-article-legacy.md",
    frontmatter: fixtureFrontmatter("prose-article-legacy.md"),
  });
  assert.equal(legacy.kind, "prose");
  assert.equal(legacy.title.text, "prose-article-legacy");
  assert.equal(legacy.title.source, "stem");
  assert.equal(legacy.title.fromStem, true);
  assert.equal(legacy.numbering.state, "numbered");
  assert.equal(legacy.created, "2026-10-15");

  const titled = H.proseNoteCardModel({
    path: "scripts/fixtures/note-cards/prose-with-title.md",
    frontmatter: fixtureFrontmatter("prose-with-title.md"),
    resolveParent: () => ({ path: "area/sase.md", stem: "sase", title: "SASE", kind: "area", hue: "blue" }),
  });
  assert.deepEqual(titled.title, { text: "Why I built SASE", source: "title", fromStem: false, initial: "W" });
  assert.equal(titled.dek, "A short account of the ideas behind the tool.");
  assert.equal(titled.numbering.state, "numbered");
  assert.equal(titled.crumbs[0].text, "SASE");
  assert.equal(titled.crumbs[0].pip, "blue");
  assert.equal(titled.hue, "blue");

  const alias = H.proseNoteCardModel({ path: "notes/no-title.md", frontmatter: { type: "[[prose]]", aliases: ["First alias", "Second alias"] } });
  assert.equal(alias.title.text, "First alias");
  assert.equal(alias.title.source, "alias");
  assert.equal(alias.title.fromStem, false);

  const unnumbered = H.proseNoteCardModel({
    path: "scripts/fixtures/note-cards/prose-unnumbered.md",
    frontmatter: fixtureFrontmatter("prose-unnumbered.md"),
  });
  assert.equal(unnumbered.numbering.state, "unnumbered");
  assert.equal(unnumbered.numbering.numbered, false);

  const invalid = H.proseNoteCardModel({
    path: "scripts/fixtures/note-cards/prose-invalid-numbering.md",
    frontmatter: fixtureFrontmatter("prose-invalid-numbering.md"),
  });
  assert.equal(invalid.numbering.state, "invalid");
  assert.equal(invalid.numbering.numbered, null);

  const dual = H.proseNoteCardModel({
    path: "scripts/fixtures/note-cards/prose-dual-spelling.md",
    frontmatter: fixtureFrontmatter("prose-dual-spelling.md"),
  });
  assert.equal(dual?.kind, "prose");
  assert.equal(H.proseNoteCardModel({
    path: "scripts/fixtures/note-cards/prose-mixed-type.md",
    frontmatter: fixtureFrontmatter("prose-mixed-type.md"),
  }), null);
});

test("the folio uses a letter or digit, and falls back to the pilcrow for punctuation", () => {
  assert.equal(H.proseNoteCardInitial("7 habits"), "7");
  assert.equal(H.proseNoteCardInitial("✨ A bright idea"), "");
  assert.equal(H.proseNoteCardInitial("! Important"), "");
});

test("the title page is safe text with a reserved measure row, folded outline, and command-gated chip", () => {
  const doc = miniDocument();
  const model = H.proseNoteCardModel({
    path: "notes/emoji.md",
    frontmatter: { type: "[[prose]]", title: "✨ Launch <script>" , summary: "An <em>unsafe</em> dek." },
  });
  let toggles = 0;
  const card = H.proseNoteCardBuildEl(doc, model, {
    expanded: false,
    numberingCommandAvailable: true,
    onToggleNumbering: () => { toggles += 1; },
  });
  const nodes = tree(card);
  const heading = nodes.find((node) => node.classList?.contains("bob-property-card-title"));
  const tile = nodes.find((node) => node.getAttribute?.("data-tile-form") === "folio");
  const measure = nodes.find((node) => node.getAttribute?.("data-prose-measures") === "true");
  const outline = nodes.find((node) => node.getAttribute?.("data-prose-outline") === "true");
  const fold = nodes.find((node) => node.getAttribute?.("data-card-fold") === "prose");
  const numbering = nodes.find((node) => node.classList?.contains("bob-prose-note-card-numbering"));
  assert.equal(card.getAttribute("data-card-kind"), "prose");
  assert.equal(card.getAttribute("aria-label"), "Prose: ✨ Launch <script>");
  assert.equal(heading.textContent, "✨ Launch <script>");
  assert.equal(heading.getAttribute("title"), null);
  assert.equal(tile.querySelector?.(".bob-property-card-tile-value"), null);
  assert.equal(measure.textContent, "");
  assert.equal(outline.getAttribute("hidden"), "");
  assert.equal(fold.getAttribute("aria-controls"), outline.getAttribute("id"));
  assert.equal(numbering.tagName, "BUTTON");
  numbering.dispatch("click");
  assert.equal(toggles, 1);
  const dek = nodes.find((node) => node.classList?.contains("bob-prose-note-card-dek"));
  assert.equal(dek.textContent, "An <em>unsafe</em> dek.");

  const inert = H.proseNoteCardBuildEl(doc, model, { numberingCommandAvailable: false });
  const inertChip = tree(inert).find((node) => node.classList?.contains("bob-prose-note-card-numbering"));
  assert.equal(inertChip.tagName, "SPAN");
  assert.match(inertChip.getAttribute("title"), /command unavailable/);

  const stemModel = H.proseNoteCardModel({ path: "notes/Stem.md", frontmatter: { type: "[[prose]]" } });
  const stemCard = H.proseNoteCardBuildEl(doc, stemModel);
  const stemHeading = tree(stemCard).find((node) => node.classList?.contains("bob-property-card-title"));
  assert.equal(stemHeading.getAttribute("title"), "Title from the file name — press = to set one");
});

test("the mounted tree rail is the prose card's floor", () => {
  const doc = miniDocument();
  const model = H.proseNoteCardModel({
    path: "notes/Launch.md",
    frontmatter: { type: "[[prose]]", title: "Launch" },
  });
  const card = H.proseNoteCardBuildEl(doc, model);
  const plugin = Object.create(LedgerToolsPlugin.prototype);
  plugin.app = { workspace: {}, commands: {} };
  plugin.dependencyNavApi = () => null;
  plugin.treeWalkRailMounted = new Map();
  plugin.treeWalkRailSubscribed = false;
  const provider = Object.freeze({
    ok: true, route: "tree", kind: "prose", lane: null,
    step: Object.freeze({
      prev: Object.freeze({ path: "a.md", target: "a", groupLabel: "root", landingLabel: "a", shortLabel: "a", state: "exists", ghostReason: null, wraps: false, source: "tree" }),
      next: Object.freeze({ path: "c.md", target: "c", groupLabel: "root", landingLabel: "c", shortLabel: "c", state: "exists", ghostReason: null, wraps: false, source: "tree" }),
      parent: null,
    }),
    stepNone: null,
    group: Object.freeze({ noun: "parent", memberNoun: "prose", label: "root", shortLabel: "root", parentPath: null, position: 2, size: 3, index: 1, count: 2, members: [], atStart: false, atEnd: false, enteringNext: null, enteringPrev: null }),
    prevGroup: Object.freeze({ path: "p.md", target: "p", groupLabel: "pig", landingLabel: "p", shortLabel: "p", state: "exists", ghostReason: null, wraps: false, source: "tree" }),
    nextGroup: Object.freeze({ path: "n.md", target: "n", groupLabel: "goo", landingLabel: "n", shortLabel: "n", state: "exists", ghostReason: null, wraps: false, source: "tree" }),
    none: null,
  });
  plugin.treeWalkRailModelFor = () => H.treeWalkRailModel({
    answer: Object.freeze({ ok: true, prev: provider.step.prev, next: provider.step.next, prevGroup: provider.prevGroup, nextGroup: provider.nextGroup, group: provider.group, groupConflicts: [] }),
    provider,
  });
  plugin.treeWalkRailMountOnCard(card, model.path, () => "");
  const rail = card.children.at(-1);
  assert.equal(rail.getAttribute("data-card-floor"), "link-walk");
  assert.ok((rail.getAttribute("class") || "").includes("bob-property-card-rail"));
});

test("numbering accepts only literal booleans and defaults an absent property to numbered", () => {
  assert.equal(H.proseNoteCardNumbering({}).state, "numbered");
  assert.equal(H.proseNoteCardNumbering({ section_numbers: true }).state, "numbered");
  assert.equal(H.proseNoteCardNumbering({ section_numbers: false }).state, "unnumbered");
  assert.equal(H.proseNoteCardNumbering({ section_numbers: "false" }).state, "invalid");
  assert.equal(H.proseNoteCardNumbering({ section_numbers: null }).state, "invalid");
});

test("the readout filters Bob's leaf stubs, rounds only displayed words, and keeps numbering off", () => {
  const doc = miniDocument();
  const model = H.proseNoteCardModel({ path: "notes/Measures.md", frontmatter: { type: "[[prose]]", title: "Measures" } });
  const card = H.proseNoteCardBuildEl(doc, model, { expanded: true });
  const calls = [];
  const snapshot = {
    path: model.path,
    generation: 1,
    status: "ready",
    numbering: false,
    outline: {
      numbering: false,
      words: 309,
      sections: [
        { number: null, depth: 1, title: "Overview", words: 10, stub: true, line: 2 },
        { number: null, depth: 2, title: "Draft", words: 0, stub: true, line: 3 },
        { number: null, depth: 2, title: "Written", words: 42, stub: false, line: 6 },
      ],
    },
    findings: [{ severity: "warning", line: 8, message: "pseudo-footnote: <script>" }],
    refusal: null,
  };
  assert.equal(H.proseNoteCardPaintSnapshot(card, snapshot, {
    available: true,
    expanded: true,
    onToggleOutline: () => calls.push("expand"),
    onJumpSection: (_section, index) => calls.push(index),
    onJumpFinding: (line) => calls.push(line),
  }), true);
  const nodes = tree(card);
  const measures = nodes.find((node) => node.getAttribute("data-prose-measures") === "true");
  assert.deepEqual(nodes.filter((node) => node.classList?.contains("bob-prose-note-card-measure")).map((node) => node.textContent), [
    "≈ 310 words", "1 min read", "3 sections", "1 to write",
  ]);
  assert.match(measures.textContent, /≈ 310 words/);
  assert.equal(nodes.filter((node) => node.classList?.contains("bob-prose-note-card-outline-number")).length, 0);
  const outlineRows = nodes.filter((node) => node.classList?.contains("bob-prose-note-card-outline-row"));
  assert.equal(outlineRows.length, 3);
  assert.equal(outlineRows[0].querySelector(".bob-prose-note-card-outline-title").textContent, "Overview");
  assert.equal(outlineRows[0].querySelector(".bob-prose-note-card-outline-measure").textContent, "≈ 10 words");
  assert.equal(outlineRows[1].querySelector(".bob-prose-note-card-outline-measure").textContent, "to write");
  const finding = nodes.find((node) => node.classList?.contains("bob-prose-note-card-finding"));
  assert.equal(finding.textContent, "warning · line 8 · pseudo-footnote: <script>");
  outlineRows[2].dispatch("click");
  finding.dispatch("click");
  nodes.find((node) => node.classList?.contains("bob-prose-note-card-unwritten")).dispatch("click");
  assert.deepEqual(calls, [2, 8, "expand"]);
});

test("missing or old APIs omit the row, a live API reserves it, and refusals show Bob's message", () => {
  const doc = miniDocument();
  const model = H.proseNoteCardModel({ path: "notes/Quiet.md", frontmatter: { type: "[[prose]]", title: "Quiet" } });
  const card = H.proseNoteCardBuildEl(doc, model);
  H.proseNoteCardPaintSnapshot(card, null, { pending: false });
  const row = tree(card).find((node) => node.getAttribute("data-prose-measure-row") === "true");
  assert.equal(row.getAttribute("data-state"), "none");
  H.proseNoteCardPaintSnapshot(card, null, { pending: true });
  assert.equal(row.getAttribute("data-state"), "waiting");
  H.proseNoteCardPaintSnapshot(card, {
    status: "refused", numbering: null, outline: null, findings: [],
    refusal: { code: "holds-tasks", message: "Bob refuses this note because it holds a task." },
  }, { pending: false });
  assert.equal(row.getAttribute("data-state"), "ready");
  const measures = tree(card).find((node) => node.getAttribute("data-prose-measures") === "true");
  assert.equal(measures.textContent, "Bob refuses this note because it holds a task.");
  assert.doesNotMatch(measures.textContent, /0 words|0 sections|0 to write/);
});

test("the expanded outline explains every empty, refused, failed, and sectionless state", () => {
  const doc = miniDocument();
  const model = H.proseNoteCardModel({ path: "notes/States.md", frontmatter: { type: "[[prose]]", title: "States" } });
  const card = H.proseNoteCardBuildEl(doc, model, { expanded: true });
  const status = () => tree(card).find((node) => node.classList?.contains("bob-prose-note-card-outline-empty"));
  const measure = () => tree(card).find((node) => node.classList?.contains("bob-prose-note-card-refusal"));

  H.proseNoteCardPaintSnapshot(card, null, { expanded: true, proseApiAvailable: false });
  assert.equal(status().tagName, "P");
  assert.equal(status().getAttribute("role"), "status");
  assert.equal(status().textContent, "Outline needs Bob Prose.");

  H.proseNoteCardPaintSnapshot(card, null, { expanded: true, proseApiAvailable: true, pending: true });
  assert.equal(status().textContent, "Reading the outline…");

  H.proseNoteCardPaintSnapshot(card, null, { expanded: true, proseApiAvailable: true, pending: false });
  assert.equal(status().textContent, "No outline yet — Bob Prose hasn't read this note.");

  H.proseNoteCardPaintSnapshot(card, {
    status: "refused", outline: null, findings: [],
    refusal: { code: "holds-tasks", message: "Bob declined because this note has a task." },
  }, { expanded: true });
  assert.equal(status().textContent, "No outline — Bob declined this note.");
  assert.equal(measure().textContent, "Bob declined because this note has a task.");

  H.proseNoteCardPaintSnapshot(card, {
    status: "failed", outline: null, findings: [],
    refusal: { code: "timeout", message: "Timed out after retries." },
  }, { expanded: true });
  assert.equal(status().textContent, "Bob Prose couldn't read this note.");
  assert.equal(measure().textContent, "Timed out after retries.");

  H.proseNoteCardPaintSnapshot(card, {
    status: "ready", numbering: false, outline: { sections: [] }, findings: [],
  }, { expanded: true });
  assert.equal(status().textContent, "No sections yet.");

  const host = Object.create(H.BobLedgerToolsProseNoteCardMixin.prototype);
  host.proseNoteCardAppendFoot = () => {};
  const mounted = host.proseNoteCardBuildMounted(model, {
    snapshot: null, snapshotPending: false, proseApiAvailable: false, expanded: true,
  }, doc, null);
  const mountedStatus = tree(mounted).find((node) => node.classList?.contains("bob-prose-note-card-outline-empty"));
  assert.equal(mountedStatus.textContent, "Outline needs Bob Prose.");
});

test("snapshot-pending participates in paint signatures and provider reloads use the workspace event", () => {
  const mixin = H.BobLedgerToolsProseNoteCardMixin.prototype;
  const model = { path: "notes/Events.md" };
  const base = { expanded: true, proseApiAvailable: true, snapshotPending: false };
  const before = mixin.proseNoteCardSignature.call({}, model, null, base);
  const after = mixin.proseNoteCardSignature.call({}, model, null, { ...base, snapshotPending: true });
  assert.notEqual(before, after);

  const workspaceEvents = [];
  const pluginEvents = [];
  let subscriptions = 0;
  let refreshes = 0;
  const plugin = Object.create(mixin);
  Object.assign(plugin, {
    app: {
      workspace: { on(name, callback) { workspaceEvents.push({ name, callback }); return { name }; } },
      plugins: { on(name) { pluginEvents.push(name); return { name }; } },
    },
    registerEvent() {},
    proseNoteCardEnsureApiSubscription() { subscriptions += 1; },
    scheduleProseNoteCardRefresh() { refreshes += 1; },
  });
  plugin.proseNoteCardBindProviderEvents();
  assert.deepEqual(workspaceEvents.map((event) => event.name), ["bob-articles:prose-api-changed"]);
  assert.deepEqual(pluginEvents, []);
  workspaceEvents[0].callback();
  assert.equal(subscriptions, 1);
  assert.equal(refreshes, 1);
});

test("outline jumps trust a matching Bob heading and otherwise pair metadata headings by order", () => {
  const source = "---\ntype: [[prose]]\n---\n# Title\n## 1.1 Draft\n## Another\n";
  assert.equal(H.proseNoteCardSectionLine({ line: 5, title: "Draft" }, 0, source, []), 4);
  assert.equal(H.proseNoteCardSectionLine({ line: 5, title: "Different" }, 1, source, [
    { heading: "Title", position: { start: { line: 3 } } },
    { heading: "Another", position: { start: { line: 5 } } },
  ]), 5);
  assert.equal(H.proseNoteCardSectionLine({ line: 6, title: "Missing" }, 9, source, []), null);
});

test("the prose = registration is live immediately and opens the editor list", async () => {
  let registrations = [];
  let unregistered = [];
  let opens = [];
  const plugin = Object.create(H.BobLedgerToolsProseNoteCardMixin.prototype);
  Object.assign(plugin, {
    app: { commands: {} },
    registerPropertyCard: (entry) => { registrations.push(entry); return true; },
    unregisterPropertyCard: (kind) => { unregistered.push(kind); return true; },
    openPropertyEditor: (request) => { opens.push(request); },
    proseNoteCardFootBind() {},
    proseNoteCardFootUnbind() {},
  });
  plugin.proseNoteCardOnSetup();
  const entry = registrations[0];
  assert.equal(entry.kind, "prose");
  assert.equal(entry.match({ path: "notes.md", frontmatter: { type: "[[prose]]" } }), true);
  assert.equal(entry.match({ path: "notes.md", frontmatter: { type: ["[[prose]]", "[[area]]"] } }), false);
  entry.open({ path: "notes.md" });
  assert.deepEqual(opens, [{ filePath: "notes.md" }], "unknown capability never starts title focus-or-add");
  plugin.proseNoteCardOnDisposeStart();
  assert.deepEqual(unregistered, ["prose"]);
});

test("the Prose Card subscribes once to api.prose v1 and only reads snapshots", () => {
  let currentApi = null;
  let subscriptions = 0;
  let unsubscribes = 0;
  let reads = 0;
  let refreshes = 0;
  let listener = null;
  const api = {
    version: 1,
    snapshot(path) { reads += 1; return { path, status: "ready" }; },
    subscribe(fn) { subscriptions += 1; listener = fn; return () => { unsubscribes += 1; }; },
  };
  const plugin = Object.create(H.BobLedgerToolsProseNoteCardMixin.prototype);
  Object.assign(plugin, {
    app: { plugins: { getPlugin: () => currentApi ? { api: { prose: currentApi } } : null } },
    scheduleProseNoteCardRefresh() { refreshes += 1; },
    proseNoteCardActive: true,
  });
  assert.equal(plugin.proseNoteCardSnapshot("notes.md"), null);
  currentApi = { ...api, version: 2 };
  assert.equal(plugin.proseNoteCardSnapshot("notes.md"), null);
  currentApi = api;
  assert.equal(plugin.proseNoteCardSnapshot("notes.md").path, "notes.md");
  assert.equal(plugin.proseNoteCardSnapshot("notes.md").path, "notes.md");
  assert.equal(subscriptions, 1);
  assert.equal(reads, 2);
  listener("notes.md");
  assert.equal(refreshes, 1);
  plugin.proseNoteCardUnbindApiSubscription();
  assert.equal(unsubscribes, 1);
});

test("a missing summary shows the shared ghost and routes to the summary field", () => {
  const doc = miniDocument();
  const missing = H.proseNoteCardModel({
    path: "scripts/fixtures/note-cards/prose-no-summary.md",
    frontmatter: fixtureFrontmatter("prose-no-summary.md"),
  });
  assert.equal(missing.summary, "");
  assert.equal(missing.summaryMissing, true);
  assert.equal(missing.dek, "");

  const present = H.proseNoteCardModel({
    path: "scripts/fixtures/note-cards/prose-with-title.md",
    frontmatter: fixtureFrontmatter("prose-with-title.md"),
  });
  assert.equal(present.summaryMissing, false);
  assert.match(present.summary, /short account/);

  let added = 0;
  const ghostCard = H.proseNoteCardBuildEl(doc, missing, {
    onAddSummary: () => { added += 1; },
  });
  const ghost = tree(ghostCard).find((node) => node.classList?.contains("bob-prose-note-card-add-summary"));
  assert.ok(ghost, "missing summary paints a ghost");
  assert.equal(ghost.tagName, "BUTTON");
  assert.equal(ghost.textContent, "＋ Add summary");
  assert.equal(ghost.getAttribute("aria-label"), "Add summary");
  // The ghost shares the Notebook Card ghost look instead of copying its CSS.
  assert.ok(ghost.classList.contains("bob-notebook-card-add-summary"));
  ghost.dispatch("click");
  assert.equal(added, 1);

  const fullCard = H.proseNoteCardBuildEl(doc, present, { onAddSummary: () => { added += 1; } });
  const noGhost = tree(fullCard).find((node) => node.classList?.contains("bob-prose-note-card-add-summary"));
  assert.equal(noGhost, undefined, "a set summary paints no ghost");
  const dek = tree(fullCard).find((node) => node.classList?.contains("bob-prose-note-card-dek"));
  assert.match(dek.textContent, /short account/);
  assert.equal(added, 1);
});

test("the prose summary ghost keeps its field route while = opens the safe editor list", () => {
  const opens = [];
  const plugin = Object.create(H.BobLedgerToolsProseNoteCardMixin.prototype);
  Object.assign(plugin, {
    app: { commands: {} },
    openPropertyEditor: (request) => { opens.push(request); return true; },
  });
  assert.equal(plugin.proseNoteCardOpenSummary("notes/Launch.md"), true);
  assert.deepEqual(opens, [{ filePath: "notes/Launch.md", key: "summary" }]);
  assert.equal(H.proseNoteCardEditorOpen(plugin, "notes/Launch.md"), true);
  assert.deepEqual(opens[1], { filePath: "notes/Launch.md" });
  assert.equal(plugin.proseNoteCardOpenSummary(""), false);
});

test("outline rows show section summaries as a second muted line with a tooltip", () => {
  const doc = miniDocument();
  const model = H.proseNoteCardModel({ path: "notes/Measures.md", frontmatter: { type: "[[prose]]", title: "Measures" } });
  const card = H.proseNoteCardBuildEl(doc, model, { expanded: true });
  const snapshot = {
    path: model.path,
    generation: 1,
    status: "ready",
    numbering: false,
    outline: {
      numbering: false,
      words: 120,
      sections: [
        { number: null, depth: 1, title: "With dek", words: 40, stub: false, line: 2, summary: { line: 3, text: "One line on what this says" } },
        { number: null, depth: 1, title: "Plain", words: 30, stub: false, line: 6, summary: null },
        { number: null, depth: 1, title: "Draft", words: 0, stub: true, line: 9, summary: { line: 10, text: "Just the plan" } },
      ],
    },
    findings: [],
    refusal: null,
  };
  assert.equal(H.proseNoteCardPaintSnapshot(card, snapshot, { expanded: true }), true);
  const nodes = tree(card);
  const rows = nodes.filter((node) => node.classList?.contains("bob-prose-note-card-outline-row"));
  assert.equal(rows.length, 3);
  const firstDek = rows[0].querySelector(".bob-prose-note-card-outline-summary");
  assert.ok(firstDek, "a section summary paints a second line");
  assert.equal(firstDek.textContent, "One line on what this says");
  assert.equal(firstDek.getAttribute("title"), "One line on what this says");
  assert.equal(rows[1].querySelector(".bob-prose-note-card-outline-summary"), null, "rows without one keep today's shape");
  const draftDek = rows[2].querySelector(".bob-prose-note-card-outline-summary");
  assert.equal(draftDek.textContent, "Just the plan");
  assert.equal(rows[2].querySelector(".bob-prose-note-card-outline-measure").textContent, "to write", "a summary-only section still shows to write");

  // Older bob without the summary key keeps today's single-line rows.
  const legacyCard = H.proseNoteCardBuildEl(doc, model, { expanded: true });
  const legacy = {
    path: model.path,
    generation: 2,
    status: "ready",
    numbering: false,
    outline: {
      numbering: false,
      words: 80,
      sections: [{ number: null, depth: 1, title: "Old", words: 20, stub: false, line: 2 }],
    },
    findings: [],
    refusal: null,
  };
  assert.equal(H.proseNoteCardPaintSnapshot(legacyCard, legacy, { expanded: true }), true);
  assert.equal(tree(legacyCard).filter((node) => node.classList?.contains("bob-prose-note-card-outline-summary")).length, 0);
  assert.equal(H.proseNoteCardSectionSummary({ summary: { line: 3, text: "  spaced  " } }), "spaced");
  assert.equal(H.proseNoteCardSectionSummary({}), "");
});

function assertJumpAnchor(node, label) {
  assert.equal(node.tagName, "A", label);
  assert.equal(node.getAttribute("role"), "link", `${label} role`);
  assert.equal(node.getAttribute("tabindex"), "0", `${label} tabindex`);
  assert.equal(node.getAttribute("href"), null, `${label} has no href`);
  assert.equal(node.getAttribute("data-href"), null, `${label} has no data-href`);
  assert.equal(node.classList.contains("internal-link"), false, `${label} is not an internal-link`);
  assert.equal(node.getAttribute("type"), null, `${label} has no button type`);
}

test("outline rows are in-note jump anchors and paint every section", () => {
  const doc = miniDocument();
  const model = H.proseNoteCardModel({ path: "notes/Long.md", frontmatter: { type: "[[prose]]", title: "Long" } });
  const card = H.proseNoteCardBuildEl(doc, model, { expanded: true });
  const jumps = [];
  const sections = Array.from({ length: 30 }, (_, index) => ({
    number: `${Math.floor(index / 6) + 1}.${(index % 6) + 1}`,
    depth: index % 6 === 0 ? 1 : 2,
    title: `Heading ${index + 1}`,
    words: index % 4 === 0 ? 0 : 12,
    stub: index % 4 === 0,
    line: index + 2,
  }));
  const snapshot = {
    path: model.path,
    generation: 1,
    status: "ready",
    numbering: true,
    outline: { numbering: true, words: 400, sections },
    findings: [],
    refusal: null,
  };
  assert.equal(H.proseNoteCardPaintSnapshot(card, snapshot, {
    expanded: true,
    onJumpSection: (_section, index) => jumps.push(index),
  }), true);
  const rows = tree(card).filter((node) => node.classList?.contains("bob-prose-note-card-outline-row"));
  assert.equal(rows.length, 30, "every section paints; none are dropped");
  for (const [index, row] of rows.entries()) assertJumpAnchor(row, `row ${index}`);

  rows[29].dispatch("click", { metaKey: true });
  assert.deepEqual(jumps, [29], "metaKey click still jumps in place, once");
  rows[4].dispatch("keydown", { key: "Enter" });
  rows[7].dispatch("keydown", { key: " " });
  rows[8].dispatch("keydown", { key: "Spacebar" });
  rows[9].dispatch("keydown", { key: "Tab" });
  rows[9].dispatch("keydown", { key: "a" });
  assert.deepEqual(jumps, [29, 4, 7, 8], "Enter and Space jump; other keys do not");
});

test("finding rows with a line are jump anchors; lineless findings stay divs", () => {
  const doc = miniDocument();
  const model = H.proseNoteCardModel({ path: "notes/Findings.md", frontmatter: { type: "[[prose]]", title: "Findings" } });
  const card = H.proseNoteCardBuildEl(doc, model, { expanded: true });
  const jumps = [];
  const snapshot = {
    path: model.path,
    generation: 1,
    status: "ready",
    numbering: false,
    outline: {
      numbering: false,
      words: 40,
      sections: [{ number: null, depth: 1, title: "Only", words: 40, stub: false, line: 2 }],
    },
    findings: [
      { severity: "warning", line: 8, message: "pseudo-footnote" },
      { severity: "error", message: "missing summary" },
    ],
    refusal: null,
  };
  assert.equal(H.proseNoteCardPaintSnapshot(card, snapshot, {
    expanded: true,
    onJumpFinding: (line) => jumps.push(line),
  }), true);
  const findings = tree(card).filter((node) => node.classList?.contains("bob-prose-note-card-finding"));
  assert.equal(findings.length, 2);
  assertJumpAnchor(findings[0], "lined finding");
  assert.equal(findings[0].getAttribute("aria-label"), "warning, line 8: pseudo-footnote");
  assert.equal(findings[1].tagName, "DIV", "a finding without a line stays a div");
  assert.equal(findings[1].getAttribute("role"), null);
  assert.equal(findings[1].getAttribute("tabindex"), null);
  findings[0].dispatch("click", { metaKey: true });
  findings[0].dispatch("keydown", { key: "Enter" });
  findings[0].dispatch("keydown", { key: " " });
  findings[0].dispatch("keydown", { key: "Escape" });
  findings[1].dispatch("click");
  findings[1].dispatch("keydown", { key: "Enter" });
  assert.deepEqual(jumps, [8, 8, 8], "only the lined finding jumps, including metaKey, Enter, and Space");
});

test("styles.css never nests a scroller on the prose outline", () => {
  const css = fs.readFileSync(path.join(__dirname, "../plugins/bob-ledger-tools/styles.css"), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "");
  const targets = [".bob-prose-note-card-outline", ".bob-prose-note-card-outline-rows", ".bob-prose-note-card-findings"];
  const token = (cls) => new RegExp(`${cls.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w-])`);
  const forbidden = /\b(?:max-block-size|max-height)\s*:|\boverflow\s*:\s*(?:auto|scroll)\b/;
  const hits = [];
  const rule = /([^{}]+)\{([^{}]*)\}/g;
  let match;
  while ((match = rule.exec(css))) {
    const selector = match[1].trim();
    const body = match[2];
    const aimed = selector.split(",").some((part) => targets.some((cls) => token(cls).test(part)));
    if (aimed && forbidden.test(body)) hits.push(`${selector} { ${body.trim()} }`);
  }
  assert.deepEqual(hits, [], "outline, rows, and findings declare no nested scroller");
});
