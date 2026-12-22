// Mail link marks: ML vectors from bob-cli `docs/mail-link-marks.md`.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const test = require("node:test");

const editorInfoField = { _mailField: "info" };
const editorLivePreviewField = { _mailField: "live" };

// Which document positions the stub syntax tree places in code.
let inCode = () => false;

class StubWidgetType {}
class StubRangeSetBuilder {
  constructor() { this.adds = []; }
  add(from, to, value) { this.adds.push({ from, to, value }); }
  finish() { return { adds: this.adds.slice() }; }
}
const StubDecoration = {
  none: { none: true },
  widget: (spec) => ({ ...spec, widgetDecoration: true }),
};
const StubStateEffect = {
  define() {
    const type = {};
    type.of = (value) => ({ value, is: (other) => other === type });
    return type;
  },
};
const StubViewPlugin = { fromClass: (cls, options) => ({ cls, options }) };
class FakePlugin {
  constructor(app) { this.app = app; }
  addCommand(command) { (this.commands ||= []).push(command); }
  registerEditorExtension(extension) { (this.editorExtensions ||= []).push(extension); }
  registerMarkdownPostProcessor(handler, sortOrder) { (this.postProcessors ||= []).push({ handler, sortOrder }); }
  registerEvent(event) { (this.registeredEvents ||= []).push(event); }
  register(callback) { (this.cleanups ||= []).push(callback); }
  applyMarkGateClass() {}
  registerMarkGatePopoutSync() {}
}
class TestNotice {
  constructor(message) { TestNotice.messages.push(String(message)); }
}
TestNotice.messages = [];

const originalLoad = Module._load;
Module._load = function loadMailLinkStubs(request, parent, isMain) {
  if (request === "obsidian") {
    return {
      MarkdownRenderChild: class {},
      Notice: TestNotice,
      Plugin: FakePlugin,
      normalizePath: (value) => value,
      parseYaml: () => ({}),
      editorInfoField,
      editorLivePreviewField,
    };
  }
  if (request === "@codemirror/state") {
    return {
      Prec: { highest: (value) => value },
      StateEffect: StubStateEffect,
      RangeSetBuilder: StubRangeSetBuilder,
    };
  }
  if (request === "@codemirror/view") {
    return {
      EditorView: { updateListener: { of: (listener) => ({ listener }) } },
      keymap: { of: (value) => value },
      ViewPlugin: StubViewPlugin,
      Decoration: StubDecoration,
      WidgetType: StubWidgetType,
    };
  }
  if (request === "@codemirror/language") {
    return { syntaxTree: () => ({ resolveInner: (at) => (inCode(at) ? { name: "codetext" } : null) }) };
  }
  return originalLoad.call(this, request, parent, isMain);
};

const LedgerToolsPlugin = require("../plugins/bob-ledger-tools/main.js");
Module._load = originalLoad;

const h = LedgerToolsPlugin.helpers;
const TODAY = "2026-11-07";
const NOW = new Date(2026, 10, 7, 16, 0, 0);
const LINK = "[[mail/2026/261107_lease_renewal|✉️ Lease renewal · Ada]]";
const ADA = Object.freeze({ who: "Ada", turn: "yours", turnSince: "2026-11-07T14:00:00" });

function fakeEl(tag) {
  const attrs = {};
  return {
    tagName: String(tag).toUpperCase(),
    textContent: "",
    setAttribute(name, value) { attrs[name] = String(value); },
    getAttribute(name) {
      return Object.prototype.hasOwnProperty.call(attrs, name) ? attrs[name] : null;
    },
  };
}
function fakeDoc() {
  return { createElement: (tag) => fakeEl(tag) };
}
function docFromText(text) {
  const lines = text.split("\n");
  const starts = [];
  let offset = 0;
  for (const line of lines) {
    starts.push(offset);
    offset += line.length + 1;
  }
  return {
    length: text.length,
    lineAt(pos) {
      let index = 0;
      while (index + 1 < starts.length && starts[index + 1] <= pos) index += 1;
      const from = starts[index];
      const lineText = lines[index];
      return { from, to: from + lineText.length, number: index + 1, text: lineText };
    },
    toString() { return text; },
  };
}
function makeView(text, live = true) {
  const doc = docFromText(text);
  return {
    visibleRanges: [{ from: 0, to: text.length }],
    state: {
      doc,
      field(field) {
        if (field === editorLivePreviewField) return live;
        if (field === editorInfoField) return { file: { path: "Projects/Example.md" } };
        return null;
      },
    },
  };
}
function pluginWithMail(facts) {
  const plugin = Object.create(LedgerToolsPlugin.prototype);
  plugin.mailLinkMarksEnabled = true;
  plugin.dateMarksToday = () => TODAY;
  plugin.mailNoteFacts = () => facts;
  plugin.gmailTaskResolveMail = (target) => ({
    path: `${target}.md`,
    frontmatter: { type: "[[mail]]", ...facts },
  });
  plugin.app = {};
  return plugin;
}

test("ML1–ML6, ML9: reply badge model vectors pass verbatim", () => {
  const line = `- [ ] #task ${LINK}`;
  const ml1 = h.mailReplyBadgeModel(line, ADA, TODAY, NOW);
  assert.equal(ml1 && ml1.text, "↩ Ada · 2h", "ML1");
  assert.equal(
    h.mailReplyBadgeModel(`${line} [fresh:: 2026-11-05]`, ADA, TODAY, NOW).text,
    "↩ Ada · 2h",
    "ML2",
  );
  assert.equal(
    h.mailReplyBadgeModel(
      `${line} [fresh:: 2026-11-07] [unblocked:: 2026-11-07]`,
      ADA,
      TODAY,
      NOW,
    ).text,
    "↩ Ada · 2h",
    "ML3",
  );
  assert.equal(
    h.mailReplyBadgeModel(`${line} [fresh:: 2026-11-07]`, ADA, TODAY, NOW),
    null,
    "ML4",
  );
  assert.equal(
    h.mailReplyBadgeModel(
      `${line} [fresh:: 2026-11-07]`,
      { ...ADA, turnSince: "2026-11-06T18:00:00" },
      TODAY,
      NOW,
    ),
    null,
    "ML5",
  );
  assert.equal(
    h.mailReplyBadgeModel(line, { ...ADA, turn: "theirs" }, TODAY, NOW),
    null,
    "ML6",
  );
  assert.equal(
    h.mailReplyBadgeModel(line, { ...ADA, who: "" }, TODAY, NOW).text,
    "↩ 2h",
    "ML9",
  );
});

test("ML7 and ML10: no mail link and inline-code wikilinks produce no tokens", () => {
  assert.deepEqual(h.mailLinkMarkTokens("- [ ] #task No mail link"), []);
  assert.equal(
    h.mailReplyBadgeModel("- [ ] #task No mail link", { who: "", turn: "", turnSince: "" }, TODAY, NOW),
    null,
    "ML7",
  );
  assert.deepEqual(h.mailLinkMarkTokens("- [ ] #task `[[mail/x]]`"), []);
  assert.equal(h.mailLinkMarkTokens(`- [ ] #task !${LINK}`).length, 0);
  const withMd = h.mailLinkMarkTokens("- [ ] #task [[mail/2026/note.md]]");
  assert.equal(withMd.length, 1);
  assert.equal(withMd[0].pathPart, "mail/2026/note");
});

test("mailNoteFactsFromFrontmatter accepts type:[[mail]] or gmail_thread_id", () => {
  assert.deepEqual(
    h.mailNoteFactsFromFrontmatter({ type: "[[mail]]", who: "Ada", turn: "yours", turn_since: "2026-11-07T14:00:00" }),
    { who: "Ada", turn: "yours", turnSince: "2026-11-07T14:00:00" },
  );
  assert.equal(h.mailNoteFactsFromFrontmatter({ type: "note", who: "Ada" }), null);
  assert.equal(
    h.mailNoteFactsFromFrontmatter({ gmail_thread_id: "abc", who: "Bea", turn: "theirs", turnSince: "2026-11-01" }).who,
    "Bea",
  );
});

test("reply badge host is listener-free with no title", () => {
  const host = h.buildMailReplyBadgeElement(fakeDoc(), { text: "↩ Ada · 2h", tooltip: "Ada replied · 2h" });
  assert.equal(host.getAttribute("class"), "bob-mail-reply-badge");
  assert.equal(host.getAttribute("role"), "img");
  assert.equal(host.getAttribute("aria-label"), "Ada replied · 2h");
  assert.equal(host.getAttribute("data-tooltip-position"), "top");
  assert.equal(host.getAttribute("title"), null);
  assert.equal(host.textContent, "↩ Ada · 2h");
  assert.equal(h.MAIL_REPLY_BADGE_SIDE, 1);
});

test("ML1 Live Preview widget sits after the closing ]]", () => {
  const line = `- [ ] #task ${LINK}`;
  const plugin = pluginWithMail(ADA);
  const decorations = plugin.buildMailLinkMarkDecorations(makeView(line));
  assert.equal(decorations.adds.length, 1);
  assert.equal(decorations.adds[0].from, line.indexOf("]]") + 2);
  assert.equal(decorations.adds[0].to, line.indexOf("]]") + 2);
  assert.equal(decorations.adds[0].value.side, 1);
  assert.equal(decorations.adds[0].value.widgetDecoration, true);
});

test("ML8: toggle off yields no decorations", () => {
  const plugin = pluginWithMail(ADA);
  plugin.mailLinkMarksEnabled = false;
  const decorations = plugin.buildMailLinkMarkDecorations(makeView(`- [ ] #task ${LINK}`));
  assert.equal(decorations, StubDecoration.none);
});

test("toggle-mail-link-marks flips the gate and Notice", () => {
  const plugin = Object.create(LedgerToolsPlugin.prototype);
  plugin.mailLinkMarksEnabled = true;
  plugin.applyMarkGateClass = (name, on) => { plugin.gate = [name, on]; };
  plugin.refreshMailLinkMarksEditors = () => { plugin.refreshed = true; };
  plugin.refreshMailLinkMarksReadingViews = () => {};
  TestNotice.messages = [];
  assert.equal(plugin.toggleMailLinkMarks(), false);
  assert.deepEqual(plugin.gate, ["bob-mail-link-marks", false]);
  assert.equal(plugin.refreshed, true);
  assert.deepEqual(TestNotice.messages, ["Mail reply badges off"]);
  assert.equal(plugin.toggleMailLinkMarks(), true);
  assert.deepEqual(TestNotice.messages[1], "Mail reply badges on");
});

test("styles.css contract: muted badge, no pill, toggle hide", () => {
  const css = fs.readFileSync(
    path.join(__dirname, "..", "plugins", "bob-ledger-tools", "styles.css"),
    "utf8",
  );
  assert.ok(css.indexOf("body.bob-mail-link-marks .bob-mail-reply-badge") !== -1);
  assert.ok(css.indexOf("body:not(.bob-mail-link-marks) .bob-mail-reply-badge") !== -1);
  const block = css.slice(css.indexOf("body.bob-mail-link-marks .bob-mail-reply-badge"));
  const rules = block.slice(0, block.indexOf("}") + 1);
  assert.ok(rules.indexOf("font-size: 0.8em") !== -1);
  assert.ok(rules.indexOf("margin-inline-start: 0.35em") !== -1);
  assert.ok(rules.indexOf("user-select: none") !== -1);
  assert.ok(rules.indexOf("cursor: default") !== -1);
  assert.ok(rules.indexOf("background: none") !== -1);
  assert.ok(css.indexOf("color-mix(in srgb, var(--text-muted) 70%, var(--text-normal))") !== -1);
});

// --- Wires: badge placement for row links and child bullets ----------------

// A vault of mail notes keyed by link target, resolved the way
// `metadataCache` resolves a linkpath.
function mailVault(notes) {
  const files = Object.keys(notes).map((path) => ({ path }));
  return {
    vault: { getMarkdownFiles: () => files },
    metadataCache: {
      getFirstLinkpathDest(target) {
        const wanted = String(target).replace(/\.md$/, "");
        return files.find((file) => {
          const bare = file.path.replace(/\.md$/, "");
          return bare === wanted || bare.endsWith("/" + wanted);
        }) || null;
      },
      getFileCache: (file) => ({ frontmatter: notes[file.path] }),
    },
  };
}
const mailNote = (who, turn, turnSince) => ({ type: "[[mail]]", who, turn, turn_since: turnSince });
const WIRE_NOTES = Object.freeze({
  "mail/2026/261107_lease.md": mailNote("Ada", "yours", "2026-11-07T14:00:00"),
  "mail/2026/261108_oak.md": mailNote("Bo", "yours", "2026-11-05T16:00:00"),
  "mail/2026/261101_quiet.md": mailNote("Cy", "theirs", "2026-11-07T15:00:00"),
  "job.md": { type: "[[project]]" },
});
function pluginWithNotes(notes = WIRE_NOTES) {
  const plugin = Object.create(LedgerToolsPlugin.prototype);
  plugin.mailLinkMarksEnabled = true;
  plugin.dateMarksToday = () => TODAY;
  plugin.mailLinkMarksReadingViews = new Map();
  plugin.app = mailVault(notes);
  return plugin;
}

// A tiny DOM: enough tree for the Reading view sweep to move hosts around.
class Dom {
  constructor(tag, doc) {
    this.tagName = String(tag).toUpperCase();
    this.nodeType = 1;
    this.ownerDocument = doc;
    this.childNodes = [];
    this.parentNode = null;
    this.attrs = new Map();
    this.text = "";
  }
  get children() { return this.childNodes; }
  get className() { return this.attrs.get("class") || ""; }
  get classList() {
    const has = (name) => this.className.split(/\s+/).includes(name);
    return { contains: has };
  }
  setAttribute(name, value) { this.attrs.set(name, String(value)); }
  getAttribute(name) { return this.attrs.has(name) ? this.attrs.get(name) : null; }
  hasAttribute(name) { return this.attrs.has(name); }
  removeAttribute(name) { this.attrs.delete(name); }
  get textContent() { return this.text + this.childNodes.map((child) => child.textContent).join(""); }
  set textContent(value) { this.childNodes = []; this.text = String(value); }
  get nextSibling() {
    const siblings = this.parentNode ? this.parentNode.childNodes : [];
    return siblings[siblings.indexOf(this) + 1] || null;
  }
  get previousSibling() {
    const siblings = this.parentNode ? this.parentNode.childNodes : [];
    return siblings[siblings.indexOf(this) - 1] || null;
  }
  insertBefore(node, ref) {
    if (node.parentNode) node.parentNode.removeChild(node);
    const at = ref ? this.childNodes.indexOf(ref) : this.childNodes.length;
    this.childNodes.splice(at, 0, node);
    node.parentNode = this;
    return node;
  }
  appendChild(node) { return this.insertBefore(node, null); }
  removeChild(node) {
    this.childNodes = this.childNodes.filter((child) => child !== node);
    node.parentNode = null;
    return node;
  }
  matches(selector) {
    const [tag, ...classes] = selector.split(".");
    return (!tag || this.tagName === tag.toUpperCase()) &&
      classes.every((name) => this.classList.contains(name));
  }
  querySelectorAll(selector) {
    const found = [];
    for (const child of this.childNodes) {
      if (child.matches(selector)) found.push(child);
      found.push(...child.querySelectorAll(selector));
    }
    return found;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
}
const domDoc = { createElement: (tag) => new Dom(tag, domDoc) };
function dom(tag, attrs = {}, ...children) {
  const el = domDoc.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) el.setAttribute(name, value);
  for (const child of children) {
    if (typeof child === "string") {
      const text = domDoc.createElement("span");
      text.textContent = child;
      el.appendChild(text);
    } else el.appendChild(child);
  }
  return el;
}
const link = (target) => dom("a", { class: "internal-link", "data-href": target }, target);
const taskItem = (line, status, ...children) =>
  dom("li", { class: "task-list-item", "data-line": line, "data-task": status }, ...children);
// Obsidian hands back the whole note's text; `lineStart` and `lineEnd`
// locate the rendered section inside it.
function readingRecord(root, note, lineStart, lineEnd) {
  const text = note.join("\n");
  return {
    el: root,
    sourcePath: "Projects/Example.md",
    ctx: { getSectionInfo: () => ({ text, lineStart, lineEnd }) },
  };
}
const badgesIn = (el) => el.querySelectorAll(".bob-mail-reply-badge").map((host) => host.textContent);

test("Reading view maps each row inside the whole note, not from its first line", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const note = [
    "# Project",
    "",
    "- [ ] #task Quiet row",
    "- [ ] #task Reply [[mail/2026/261107_lease]]",
  ];
  const quiet = taskItem(0, "", "Quiet row");
  const lease = link("mail/2026/261107_lease");
  const reply = taskItem(1, "", "Reply ", lease);
  const root = dom("div", {}, dom("ul", {}, quiet, reply));
  const plugin = pluginWithNotes();
  assert.equal(plugin.sweepMailLinkMarksReadingView(readingRecord(root, note, 2, 3)), true);
  assert.deepEqual(badgesIn(quiet), []);
  assert.deepEqual(badgesIn(reply), ["\u21a9 Ada \u00b7 2h"]);
  assert.equal(lease.nextSibling && lease.nextSibling.className, "bob-mail-reply-badge");
});

test("Reading view: a child wire marks the end of its own row, above the nested list", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const note = ["- [ ] #task Reply to Ada", "  - [[mail/2026/261107_lease]]"];
  const nested = dom("ul", {}, dom("li", {}, link("mail/2026/261107_lease")));
  const row = taskItem(0, "", "Reply to Ada", nested);
  const root = dom("div", {}, dom("ul", {}, row));
  const plugin = pluginWithNotes();
  const record = readingRecord(root, note, 0, 1);
  plugin.sweepMailLinkMarksReadingView(record);
  assert.deepEqual(badgesIn(root), ["\u21a9 Ada \u00b7 2h"]);
  const host = nested.previousSibling;
  assert.equal(host.className, "bob-mail-reply-badge");
  // A repeat sweep reuses the host; another mark after it stays put.
  const other = dom("span", { class: "bob-agent-chip" });
  row.insertBefore(other, nested);
  plugin.sweepMailLinkMarksReadingView(record);
  assert.equal(other.previousSibling, host);
  assert.deepEqual(badgesIn(root).length, 1);
});

test("Reading view: a loose row keeps the badge inside its last paragraph", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const note = ["- [ ] #task Reply to Ada", "", "  - [[mail/2026/261107_lease]]"];
  const paragraph = dom("p", {}, "Reply to Ada");
  const row = taskItem(0, "", paragraph, dom("ul", {}, dom("li", {}, link("mail/2026/261107_lease"))));
  const plugin = pluginWithNotes();
  plugin.sweepMailLinkMarksReadingView(readingRecord(dom("div", {}, row), note, 0, 2));
  assert.deepEqual(badgesIn(paragraph), ["\u21a9 Ada \u00b7 2h"]);
});

test("Reading view: the badge follows the firing link, and leaves when it stops firing", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const note = ["- [ ] #task [[mail/2026/261101_quiet]] and [[mail/2026/261107_lease]]"];
  const quiet = link("mail/2026/261101_quiet");
  const lease = link("mail/2026/261107_lease");
  const row = taskItem(0, "", quiet, lease);
  const root = dom("div", {}, dom("ul", {}, row));
  const plugin = pluginWithNotes();
  const record = readingRecord(root, note, 0, 0);
  plugin.sweepMailLinkMarksReadingView(record);
  assert.deepEqual(badgesIn(root), ["\u21a9 Ada \u00b7 2h"]);
  assert.equal(lease.nextSibling.className, "bob-mail-reply-badge");
  note[0] += " [fresh:: 2026-11-07]";
  plugin.sweepMailLinkMarksReadingView(readingRecord(root, note, 0, 0));
  assert.deepEqual(badgesIn(root), []);
});

// The badge offset and text on each row of a Live Preview note.
function livePreviewBadges(note, notes) {
  const adds = pluginWithNotes(notes).buildMailLinkMarkDecorations(makeView(note.join("\n"))).adds || [];
  return adds.map(({ from, value }) => [from, value.widget.model.text]);
}

test("ML11–ML17: which wire carries the badge, and where", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const child = "- [ ] #task Reply to Ada";
  assert.deepEqual(
    livePreviewBadges([child, "  - [[mail/2026/261107_lease]]"]),
    [[child.length, "\u21a9 Ada \u00b7 2h"]],
    "ML11 child bullet wire: end of the task row",
  );
  const second = "- [ ] #task [[mail/2026/261101_quiet]] then [[mail/2026/261107_lease]] today";
  assert.deepEqual(
    livePreviewBadges([second]),
    [[second.lastIndexOf("]]") + 2, "\u21a9 Ada \u00b7 2h"]],
    "ML12 second wire on the row: after that link",
  );
  const both = "- [ ] #task [[mail/2026/261108_oak]] [[mail/2026/261107_lease]]";
  assert.deepEqual(
    livePreviewBadges([both, "  - [[mail/2026/261107_lease]]"]),
    [[both.indexOf("]]") + 2, "\u21a9 Bo \u00b7 2d"]],
    "ML13 several firing wires: one badge, first wire wins",
  );
  const quietRow = "- [ ] #task [[mail/2026/261101_quiet]]";
  assert.deepEqual(
    livePreviewBadges([quietRow, "  - [[mail/2026/261107_lease]]"]),
    [[quietRow.length, "\u21a9 Ada \u00b7 2h"]],
    "ML14 the row's own thread is quiet, a child's is not",
  );
  for (const [name, note] of Object.entries({
    "ML15 checkbox child": [child, "  - [ ] [[mail/2026/261107_lease]]"],
    "ML15 nested bullet": [child, "  - notes", "    - [[mail/2026/261107_lease]]"],
    "ML15 prose mention": [child, "  - see [[mail/2026/261107_lease]]"],
    "ML15 struck child": [child, "  - ~~[[mail/2026/261107_lease]]~~"],
    "ML15 embed": [child, "  - ![[mail/2026/261107_lease]]"],
    "ML16 struck row link": ["- [ ] #task ~~[[mail/2026/261107_lease]]~~"],
    "ML16 fenced child": [child, "  ```", "  - [[mail/2026/261107_lease]]", "  ```"],
    "ML16 not a #task row": ["- [ ] #tasks [[mail/2026/261107_lease]]"],
  })) {
    assert.deepEqual(livePreviewBadges(note), [], name);
  }
  assert.deepEqual(
    livePreviewBadges(["- [ ] #task Reply [[lease]]"], {
      "mail/a/lease.md": mailNote("Ada", "yours", "2026-11-07T14:00:00"),
      "mail/b/lease.md": mailNote("Bo", "yours", "2026-11-07T14:00:00"),
    }),
    [],
    "ML17 a bare name that fits two notes",
  );
});

test("a row the syntax tree places in code shows no badge for either kind of wire", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const child = ["- [ ] #task Reply to Ada", "  - [[mail/2026/261107_lease]]"];
  const twice = ["- [ ] #task [[mail/2026/261108_oak]] [[mail/2026/261107_lease]]"];
  try {
    inCode = () => true;
    assert.deepEqual(livePreviewBadges(child), []);
    assert.deepEqual(livePreviewBadges(twice), []);
    // Only the first link is in code: the second one carries the badge.
    inCode = (at) => at < twice[0].indexOf("]]") + 2;
    assert.deepEqual(livePreviewBadges(twice), [[twice[0].length, "\u21a9 Ada \u00b7 2h"]]);
  } finally {
    inCode = () => false;
  }
});

test("the no-reply pill's lookup still reads the row's own first mail link", () => {
  const plugin = pluginWithNotes();
  const row = "- [ ] #task [[job]] [[mail/2026/261101_quiet]] [[mail/2026/261107_lease]]";
  assert.equal(plugin.mailNoteFacts(row, "Projects/Example.md").who, "Cy");
});

test("Live Preview keeps the reply badge and the archive chip on one closed row", () => {
  const line = "- [x] #task [[mail/2026/261113_lease|Lease]] done";
  const plugin = pluginWithNotes();
  const metadataCache = archiveMetadataCache();
  const base = metadataCache.getFileCache({}).frontmatter;
  metadataCache.getFileCache = () => ({
    frontmatter: { ...base, who: "Ada", turn: "yours", turn_since: "2026-11-07T14:00:00" },
  });
  plugin.app = { metadataCache };
  plugin.mailArchiveReceiptSnapshotStale = false;
  plugin.mailArchiveReceiptCache = archiveCache();
  const adds = plugin.buildMailLinkMarkDecorations(makeView(line)).adds;
  assert.deepEqual(adds.map(({ from }) => from), [line.indexOf("]]") + 2, line.length]);
});

const ARCHIVED_AT = "2026-11-13T08:15:00-05:00";
const ARCHIVE_NOTE_PATH = "mail/2026/261113_lease.md";
const ARCHIVE_IDENTITY = {
  account: "bryan@example.com",
  threadId: "AABBCCDD",
  archivedAt: ARCHIVED_AT,
};
const ARCHIVE_RECEIPT = {
  archive_event_id: "archive-event-1",
  archived_at: ARCHIVED_AT,
  message_count: 1,
  label: { name: "bob/closed", id: "Label_42" },
};

function archiveCache(receipts = [ARCHIVE_RECEIPT]) {
  const cache = h.mailArchiveReceiptCacheCreate();
  cache.status = "ready";
  cache.byNote.set(ARCHIVE_NOTE_PATH, {
    account: ARCHIVE_IDENTITY.account,
    threadId: ARCHIVE_IDENTITY.threadId,
    receipts,
  });
  return cache;
}

function archiveMetadataCache() {
  return {
    getFirstLinkpathDest(pathPart) {
      return pathPart.startsWith("mail/2026/") ? { path: ARCHIVE_NOTE_PATH } : null;
    },
    getFileCache(file) {
      return {
        frontmatter: {
          type: "[[mail]]",
          gmail_account: ARCHIVE_IDENTITY.account,
          gmail_thread_id: ARCHIVE_IDENTITY.threadId,
          gmail_archived: ARCHIVE_IDENTITY.archivedAt,
        },
      };
    },
  };
}

test("AR1–AR7, AR10–AR11: archive chip is closed-task and identity gated", () => {
  const line = `- [x] #task ${LINK}`;
  const frontmatter = {
    type: "[[mail]]",
    gmail_account: ARCHIVE_IDENTITY.account,
    gmail_thread_id: ARCHIVE_IDENTITY.threadId,
    gmail_archived: ARCHIVED_AT,
  };
  const state = { kind: "receipts", status: "ready", receipts: [ARCHIVE_RECEIPT] };
  const model = h.mailArchiveReceiptChipModel(line, frontmatter, state, "2026-11-07");
  assert.equal(model.text, "⤓ archived Fri, Nov 13");
  assert.match(model.tooltip, /1 saved message under bob\/closed/);
  assert.match(model.tooltip, /Move it back to Inbox/);
  for (const status of ["X", "-"]) {
    assert.ok(h.mailArchiveReceiptChipModel(`- [${status}] #task ${LINK}`, frontmatter, state, "2026-11-07"));
  }
  for (const lineWithoutChip of [
    `- [ ] #task ${LINK}`,
    `- [?] #task ${LINK}`,
    `- [x] Task without the required tag ${LINK}`,
  ]) {
    assert.equal(h.mailArchiveReceiptChipModel(lineWithoutChip, frontmatter, state, "2026-11-07"), null);
  }
  assert.equal(h.mailArchiveReceiptChipModel(line, { ...frontmatter, gmail_archived: "2026-11-12T08:15:00-05:00" }, state, "2026-11-07"), null);
  assert.equal(h.mailArchiveReceiptChipModel(line, frontmatter, { kind: "none", status: "ready", receipts: [] }, "2026-11-07"), null);
  assert.equal(h.mailArchiveReceiptChipModel(line, frontmatter, { kind: "unavailable", status: "unavailable" }, "2026-11-07"), null);
});

test("AR12–AR15: tooltip preserves receipt counts and treats labels as text", () => {
  const second = {
    archive_event_id: "archive-event-2",
    archived_at: "2026-11-14T08:15:00-05:00",
    message_count: 3,
    label: { name: "<script>bob/closed</script>", id: "Label_43" },
  };
  const model = h.mailArchiveReceiptChipModel(
    `- [x] #task ${LINK}`,
    { type: "[[mail]]", gmail_account: ARCHIVE_IDENTITY.account, gmail_thread_id: ARCHIVE_IDENTITY.threadId, gmail_archived: second.archived_at },
    { kind: "receipts", status: "ready", receipts: [ARCHIVE_RECEIPT, second] },
    "2026-11-07",
  );
  assert.equal(model.text, "⤓ archived Sat, Nov 14");
  assert.match(model.tooltip, /1 saved message under bob\/closed/);
  assert.match(model.tooltip, /3 saved messages under <script>bob\/closed<\/script>/);
  assert.doesNotMatch(model.tooltip, /4 saved messages/);
  const host = h.buildMailArchiveChipElement(fakeDoc(), model);
  assert.equal(host.textContent, "⤓ archived Sat, Nov 14");
  assert.equal(host.getAttribute("aria-label"), model.tooltip);
  assert.equal(host.getAttribute("title"), null);
});

test("archive list cache validates identity, coalesces reads, and invalidates", async () => {
  const document = {
    schema_version: 1,
    ok: true,
    threads: [{
      account: ARCHIVE_IDENTITY.account,
      thread_id: ARCHIVE_IDENTITY.threadId,
      path: ARCHIVE_NOTE_PATH,
      archive_receipts: [ARCHIVE_RECEIPT],
    }],
  };
  const decoded = h.mailArchiveReceiptDecodeList(document);
  assert.equal(decoded.ok, true);
  const cache = h.mailArchiveReceiptCacheCreate();
  let runs = 0;
  const runList = async () => {
    runs += 1;
    return { ok: true, document };
  };
  await Promise.all([
    h.mailArchiveReceiptCacheRefresh(cache, runList),
    h.mailArchiveReceiptCacheRefresh(cache, runList),
  ]);
  assert.equal(runs, 1);
  assert.equal(h.mailArchiveReceiptCacheStateForNote(cache, ARCHIVE_NOTE_PATH, ARCHIVE_IDENTITY.account, ARCHIVE_IDENTITY.threadId).kind, "receipts");
  assert.equal(h.mailArchiveReceiptCacheStateForNote(cache, ARCHIVE_NOTE_PATH, "wrong@example.com", ARCHIVE_IDENTITY.threadId).status, "identity-mismatch");
  h.mailArchiveReceiptCacheInvalidate(cache);
  assert.equal(h.mailArchiveReceiptCacheStateForNote(cache, ARCHIVE_NOTE_PATH, ARCHIVE_IDENTITY.account, ARCHIVE_IDENTITY.threadId).status, "unloaded");
  assert.equal(h.mailArchiveReceiptDecodeList({ schema_version: 1, ok: false, threads: [] }).ok, false);
  assert.equal(h.mailArchiveReceiptDecodeListOutput("{").ok, false);
});

test("closed task targets resolve same-line and direct link-only child mail notes only", () => {
  const plugin = Object.create(LedgerToolsPlugin.prototype);
  plugin.app = { metadataCache: archiveMetadataCache() };
  plugin.mailArchiveReceiptSnapshotStale = false;
  plugin.mailArchiveReceiptCache = archiveCache();
  const sameLine = [`- [x] #task ${LINK}`];
  assert.equal(plugin.mailArchiveReceiptTargetsForTask(sameLine, 0, "Projects/Example.md").length, 1);
  const child = ["- [x] #task Pay", "  - [[mail/2026/261113_lease]]"];
  assert.equal(plugin.mailArchiveReceiptTargetsForTask(child, 0, "Projects/Example.md").length, 1);
  const nested = ["- [x] #task Pay", "  - notes", "    - [[mail/2026/261113_lease]]"];
  assert.equal(plugin.mailArchiveReceiptTargetsForTask(nested, 0, "Projects/Example.md").length, 0);
  const open = ["- [ ] #task " + LINK];
  assert.equal(plugin.mailArchiveReceiptTargetsForTask(open, 0, "Projects/Example.md").length, 0);
});

test("AR Live Preview adds one display-only widget after a closed task line", () => {
  const line = "- [x] #task [[mail/2026/261113_lease|Lease]]";
  const plugin = Object.create(LedgerToolsPlugin.prototype);
  plugin.mailLinkMarksEnabled = true;
  plugin.dateMarksToday = () => "2026-11-07";
  plugin.mailNoteFacts = () => ({ who: "", turn: "", turnSince: "" });
  plugin.mailArchiveReceiptSnapshotStale = false;
  plugin.mailArchiveReceiptCache = archiveCache();
  plugin.app = { metadataCache: archiveMetadataCache() };
  const decorations = plugin.buildMailLinkMarkDecorations(makeView(line));
  assert.equal(decorations.adds.length, 1);
  assert.equal(decorations.adds[0].from, line.length);
  assert.ok(decorations.adds[0].value.widget instanceof h.MailArchiveChipWidget);
  assert.equal(decorations.adds[0].value.widget.models[0].text, "⤓ archived Fri, Nov 13");
});

test("AR Reading view paints each receipt chip under its closed task row", () => {
  const task = "- [x] #task Track lease";
  const source = `${task}\n  - [[mail/2026/261113_lease]]`;
  function node(tag) {
    const attrs = {};
    const el = {
      tagName: String(tag).toUpperCase(),
      children: [],
      parentNode: null,
      ownerDocument: null,
      textContent: "",
      setAttribute(name, value) { attrs[name] = String(value); },
      getAttribute(name) { return Object.prototype.hasOwnProperty.call(attrs, name) ? attrs[name] : null; },
      appendChild(child) { child.parentNode = this; child.ownerDocument = this.ownerDocument; this.children.push(child); return child; },
      removeChild(child) { this.children = this.children.filter((entry) => entry !== child); child.parentNode = null; return child; },
      querySelectorAll(selector) {
        const result = [];
        const matches = (candidate) => {
          const cls = String(attrsFor(candidate).class || "").split(/\s+/);
          if (selector.startsWith(".")) return cls.includes(selector.slice(1));
          if (selector === "li.task-list-item") return candidate.tagName === "LI" && cls.includes("task-list-item");
          if (selector === "a.internal-link") return candidate.tagName === "A" && cls.includes("internal-link");
          return false;
        };
        const walk = (parent) => {
          for (const child of parent.children || []) {
            if (matches(child)) result.push(child);
            walk(child);
          }
        };
        walk(this);
        return result;
      },
    };
    el._attrs = attrs;
    return el;
  }
  const attrsFor = (el) => el && el._attrs || {};
  const doc = { createElement: (tag) => node(tag) };
  const root = node("div");
  root.ownerDocument = doc;
  const li = node("li");
  li.ownerDocument = doc;
  li.setAttribute("class", "task-list-item");
  li.setAttribute("data-line", "0");
  li.setAttribute("data-task", "x");
  li.insertBefore = (child) => li.appendChild(child);
  root.appendChild(li);
  const plugin = Object.create(LedgerToolsPlugin.prototype);
  plugin.mailLinkMarksEnabled = true;
  plugin.dateMarksToday = () => "2026-11-07";
  plugin.mailLinkMarksReadingViews = new Map();
  plugin.mailArchiveReceiptSnapshotStale = false;
  plugin.mailArchiveReceiptCache = archiveCache();
  plugin.app = { metadataCache: archiveMetadataCache() };
  plugin.mailNoteFacts = () => ({ who: "", turn: "", turnSince: "" });
  const record = { el: root, sourcePath: "Projects/Example.md", ctx: { getSectionInfo: () => ({ text: source }) } };
  assert.equal(plugin.sweepMailLinkMarksReadingView(record), true);
  const group = li.querySelectorAll(".bob-mail-archive-chip-group")[0];
  assert.ok(group);
  assert.equal(group.querySelectorAll(".bob-mail-archive-chip")[0].textContent, "⤓ archived Fri, Nov 13");
});

// --- Receipt refresh gating (mail-observer) ----------------------------------

test("receipt cache subscribes changed with a relevance filter, never resolved", () => {
  const plugin = Object.create(LedgerToolsPlugin.prototype);
  const events = {};
  plugin.app = {
    metadataCache: {
      on(name, fn) { (events[name] ||= []).push(fn); return fn; },
      getFileCache: () => ({}),
    },
    vault: { on() { return {}; } },
    workspace: { on() { return {}; } },
  };
  plugin.registerEvent = (event) => event;
  plugin.register = () => {};
  plugin.setupMailArchiveReceiptCache();
  clearTimeout(plugin.mailArchiveReceiptRefreshTimer);
  plugin.mailArchiveReceiptRefreshTimer = null;
  assert.deepEqual(Object.keys(events).sort(), ["changed"]);
  // An unrelated save schedules no whole-vault list run.
  events.changed[0]({ path: "notes/plain.md" });
  assert.equal(plugin.mailArchiveReceiptRefreshTimer, null);
  // A mail journal path schedules the coalesced refresh.
  events.changed[0]({ path: "mail/2026/note.md" });
  assert.notEqual(plugin.mailArchiveReceiptRefreshTimer, null);
  clearTimeout(plugin.mailArchiveReceiptRefreshTimer);
  plugin.mailArchiveReceiptRefreshTimer = null;
});

test("receipt refresh due honors staleness and the minute TTL", () => {
  assert.equal(h.MAIL_ARCHIVE_RECEIPT_REFRESH_TTL_MS, 60000);
  const plugin = Object.create(LedgerToolsPlugin.prototype);
  plugin.mailArchiveReceiptSnapshotStale = true;
  assert.equal(plugin.mailArchiveReceiptRefreshDue(), true);
  plugin.mailArchiveReceiptSnapshotStale = false;
  plugin.mailArchiveReceiptLastRefreshAt = 0;
  assert.equal(plugin.mailArchiveReceiptRefreshDue(), true);
  plugin.mailArchiveReceiptLastRefreshAt = Date.now();
  assert.equal(plugin.mailArchiveReceiptRefreshDue(), false);
  plugin.mailArchiveReceiptLastRefreshAt = Date.now() - 61000;
  assert.equal(plugin.mailArchiveReceiptRefreshDue(), true);
});

test("activation reuses a fresh snapshot instead of re-running the list", () => {
  const plugin = Object.create(LedgerToolsPlugin.prototype);
  plugin.app = {};
  plugin.mailArchiveReceiptSnapshotStale = false;
  plugin.mailArchiveReceiptLastRefreshAt = Date.now();
  plugin.mailArchiveReceiptCache = h.mailArchiveReceiptCacheCreate();
  plugin.mailArchiveScheduleReceiptRefresh("activation");
  assert.equal(plugin.mailArchiveReceiptRefreshTimer ?? null, null);
  assert.equal(plugin.mailArchiveReceiptSnapshotStale, false);
  plugin.mailArchiveReceiptSnapshotStale = true;
  plugin.mailArchiveScheduleReceiptRefresh("activation");
  assert.notEqual(plugin.mailArchiveReceiptRefreshTimer ?? null, null);
  clearTimeout(plugin.mailArchiveReceiptRefreshTimer);
  plugin.mailArchiveReceiptRefreshTimer = null;
});

test("scheduled mark refresh repaints badges and pills in one editor pass", async () => {
  const plugin = Object.create(LedgerToolsPlugin.prototype);
  const dispatched = [];
  const leaf = (id) => ({
    view: { editor: { cm: { dispatch(tr) { dispatched.push({ id, tr }); } } } },
  });
  plugin.app = {
    workspace: {
      getLeavesOfType: (type) => (type === "markdown" ? [leaf("a"), leaf("b")] : []),
    },
  };
  let blockScheduled = false;
  plugin.scheduleBlockMarksRefresh = () => { blockScheduled = true; };
  plugin.mailLinkMarksTimer = null;
  plugin.scheduleMailLinkMarksRefresh();
  await new Promise((resolve) => setTimeout(resolve, 250));
  assert.equal(blockScheduled, true, "the delayed block-marks pass is still scheduled");
  assert.equal(dispatched.length, 2, "one dispatch per leaf");
  for (const { tr } of dispatched) {
    assert.ok(Array.isArray(tr.effects), "both effects ride one transaction");
    assert.equal(tr.effects.length, 2);
    const update = { docChanged: false, viewportChanged: false, transactions: [tr] };
    assert.equal(plugin.mailLinkMarksShouldRebuild(update), true);
    assert.equal(plugin.noReplyPillsShouldRebuild(update), true);
  }
});
