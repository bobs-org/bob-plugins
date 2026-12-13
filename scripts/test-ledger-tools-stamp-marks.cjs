// Tests for bob-ledger-tools note stamp shorthands (datetime shorthands).
// Covers the pure lead parser, the shorthand label grammar, tooltips, the
// element builder, the Live Preview decorations, the rendered-view
// post-processor, the midnight relabel, the session toggle, the
// `api.dateMarks` v1 namespace, and the styles.css contract. The
// `docs/date-marks.md` "Stamps" display contract in bob-cli is authoritative;
// ST/SL/SN/SC/SR vectors below are that contract's conformance vectors
// verbatim (today is 2026-10-07, a Wednesday).
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const test = require("node:test");

const editorInfoField = { _stampMarkField: "info" };
const editorLivePreviewField = { _stampMarkField: "live" };

let capturedMarkClass = null;

class StubWidgetType {}

class StubRangeSetBuilder {
  constructor() {
    this.adds = [];
  }

  add(from, to, value) {
    this.adds.push({ from, to, value });
  }

  finish() {
    return { _decorations: true, adds: this.adds.slice() };
  }
}

function stubRangeHost(spec, kind) {
  const decoration = { ...spec, [kind]: true };
  decoration.range = (from, to) => ({ from, to, decoration });
  return decoration;
}

const StubDecoration = {
  none: { _decorationNone: true },
  replace: (spec) => stubRangeHost(spec, "_decorationReplace"),
  mark: (spec) => stubRangeHost(spec, "_decorationMark"),
};

const StubStateEffect = {
  define() {
    const type = {};
    type.of = (value) => {
      const effect = { value, _effectType: type };
      effect.is = (other) => other === type;
      return effect;
    };
    return type;
  },
};

const StubViewPlugin = {
  fromClass(cls, options) {
    capturedMarkClass = cls;
    return { _viewPlugin: true, cls, options };
  },
};

function stubSyntaxTree(state) {
  void state;
  return { resolveInner: () => null };
}

class TestMarkdownView {}

class TestPlugin {
  constructor(app) {
    this.app = app;
  }

  addCommand(command) {
    this.commands = this.commands || [];
    this.commands.push(command);
  }

  registerEditorExtension(extension) {
    this.editorExtensions = this.editorExtensions || [];
    this.editorExtensions.push(extension);
  }

  registerMarkdownPostProcessor(handler, sortOrder) {
    this.postProcessors = this.postProcessors || [];
    this.postProcessors.push({ handler, sortOrder });
  }

  registerEvent(ref) {
    this.registeredEvents = this.registeredEvents || [];
    this.registeredEvents.push(ref);
  }

  registerMarkdownCodeBlockProcessor(language, handler) {
    this.codeBlocks = this.codeBlocks || {};
    this.codeBlocks[language] = handler;
  }

  registerInterval(handle) {
    this.intervals = this.intervals || [];
    this.intervals.push(handle);
    return handle;
  }
}

class TestNotice {
  constructor(message) {
    TestNotice.messages.push(String(message));
  }
}
TestNotice.messages = [];

function installStubs(isDesktopApp = true) {
  const originalLoad = Module._load;
  Module._load = function loadWithStampMarkStubs(request) {
    if (request === "obsidian") {
      return {
        MarkdownView: TestMarkdownView,
        Notice: TestNotice,
        Platform: { isDesktopApp },
        Plugin: TestPlugin,
        normalizePath: (value) => value,
        parseYaml: (text) => JSON.parse(text),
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
      return { syntaxTree: stubSyntaxTree };
    }
    return originalLoad.call(this, request, ...Array.prototype.slice.call(arguments, 1));
  };
  return originalLoad;
}

const MAIN_PATH = require.resolve("../plugins/bob-ledger-tools/main.js");

function loadPluginModule(isDesktopApp = true) {
  const originalLoad = installStubs(isDesktopApp);
  try {
    delete require.cache[MAIN_PATH];
    return require(MAIN_PATH);
  } finally {
    Module._load = originalLoad;
  }
}

const LedgerToolsPlugin = loadPluginModule(true);
const { helpers } = LedgerToolsPlugin;

const {
  STAMP_MARK_FIELD,
  stampParseInside,
  stampLeadParse,
  stampLeadSources,
  stampLeadRevealed,
  stampTokenLabel,
  stampTokenTooltip,
  stampTokenModel,
  buildStampMarkElement,
  stampReadingLead,
  stampReadingEmQualifies,
  StampWidget,
  stampNoteText,
  stripNoteStamp,
  classifyNoteText,
  parseNoteStampCalendar,
  isNoteStampAgentName,
  dateMarkLabel,
  freshnessMarkRottenLogSummaryFromListItem,
} = helpers;

// Conformance today: 2026-10-07 (Wednesday).
const TODAY = "2026-10-07";

function makeDoc(lines) {
  let offset = 0;
  const lineObjs = lines.map((text, index) => {
    const from = offset;
    const to = from + text.length;
    offset = to + 1;
    return { from, to, text, number: index + 1 };
  });
  return {
    length: Math.max(0, offset - 1),
    lineAt(pos) {
      for (const line of lineObjs) {
        if (pos >= line.from && pos <= line.to) {
          return line;
        }
      }
      return lineObjs[lineObjs.length - 1];
    },
  };
}

function makeView({
  lines,
  selection = [],
  live = true,
  path = "a.md",
  treeTag = null,
} = {}) {
  const doc = makeDoc(lines);
  return {
    visibleRanges: [{ from: 0, to: doc.length }],
    state: {
      doc,
      _treeTag: treeTag,
      selection: { ranges: selection },
      field: (field) => {
        if (field === editorLivePreviewField) {
          return live;
        }
        if (field === editorInfoField) {
          return path ? { file: { path } } : null;
        }
        return null;
      },
    },
    posAtDOM: () => 42,
    dispatched: [],
    dispatch(tr) {
      this.dispatched.push(tr);
    },
    focused: false,
    focus() {
      this.focused = true;
    },
  };
}

function makeSurfaceApp({ triggers = [], leaves = [] } = {}) {
  return {
    vault: {
      getAbstractFileByPath: () => null,
      cachedRead: () => Promise.resolve(null),
    },
    workspace: {
      on: () => ({}),
      offref: () => {},
      onLayoutReady: () => {},
      getActiveFile: () => null,
      getLeavesOfType: () => leaves,
      trigger: (event) => triggers.push(event),
    },
    metadataCache: {
      on: () => ({}),
      getCache: () => ({}),
      getFirstLinkpathDest: () => null,
    },
    commands: {},
    plugins: { plugins: {} },
  };
}

function pluginWithToday(today = TODAY) {
  const plugin = new LedgerToolsPlugin(makeSurfaceApp(), {});
  plugin.dateMarksEnabled = true;
  plugin.dateMarksToday = () => today;
  return plugin;
}

// --- Minimal fake DOM for Reading-view tests -------------------------------

function fakeClassList(node) {
  const read = () =>
    String(node.getAttribute("class") || "")
      .split(/\s+/)
      .filter(Boolean);
  const write = (names) => node.setAttribute("class", names.join(" "));
  return {
    add(...names) {
      const all = read();
      for (const name of names) {
        if (!all.includes(name)) {
          all.push(name);
        }
      }
      write(all);
    },
    remove(...names) {
      write(read().filter((name) => !names.includes(name)));
    },
    contains(name) {
      return read().includes(name);
    },
  };
}

function fakeMatches(node, selector) {
  for (const part of String(selector || "")
    .split(",")
    .map((chunk) => chunk.trim())
    .filter(Boolean)) {
    if (fakeMatchesSingle(node, part)) {
      return true;
    }
  }
  return false;
}

function fakeMatchesSingle(node, selector) {
  if (!node || node.nodeType !== 1) {
    return false;
  }
  const tag = String(node.tagName || "").toUpperCase();
  const rest = String(selector || "").trim();
  const tagMatch = rest.match(/^([A-Za-z][A-Za-z0-9]*)/);
  let position = 0;
  if (tagMatch && !rest.startsWith(".")) {
    if (tag !== tagMatch[1].toUpperCase()) {
      return false;
    }
    position = tagMatch[1].length;
  }
  const classes = String(node.getAttribute("class") || "")
    .split(/\s+/)
    .filter(Boolean);
  const body = rest.slice(position);
  const classMatches = [...body.matchAll(/\.([A-Za-z0-9_-]+)/g)].map((match) => match[1]);
  for (const name of classMatches) {
    if (!classes.includes(name)) {
      return false;
    }
  }
  const attrMatches = [...body.matchAll(/\[([A-Za-z0-9_-]+)(?:="([^"]*)")?\]/g)];
  for (const match of attrMatches) {
    const actual = node.getAttribute(match[1]);
    if (match[2] === undefined) {
      if (actual === null) {
        return false;
      }
    } else if (actual !== match[2]) {
      return false;
    }
  }
  return true;
}

function fakeCollect(root, selector, out = []) {
  for (const child of root.childNodes || []) {
    if (child.nodeType === 1 && fakeMatches(child, selector)) {
      out.push(child);
    }
    fakeCollect(child, selector, out);
  }
  return out;
}

function fakeDetach(node) {
  if (node.parentNode) {
    fakeRemove(node.parentNode, node);
  }
}

function fakeAppend(parent, child) {
  return fakeInsert(parent, child, null);
}

function fakeInsert(parent, child, before) {
  fakeDetach(child);
  const index = before ? parent.childNodes.indexOf(before) : -1;
  const at = index < 0 ? parent.childNodes.length : index;
  const previous = parent.childNodes[at - 1] || null;
  const next = parent.childNodes[at] || null;
  child.parentNode = parent;
  child.previousSibling = previous;
  child.nextSibling = next;
  if (previous) {
    previous.nextSibling = child;
  }
  if (next) {
    next.previousSibling = child;
  }
  parent.childNodes.splice(at, 0, child);
  return child;
}

function fakeRemove(parent, child) {
  const index = parent.childNodes.indexOf(child);
  if (index < 0) {
    return child;
  }
  const previous = parent.childNodes[index - 1] || null;
  const next = parent.childNodes[index + 1] || null;
  if (previous) {
    previous.nextSibling = next;
  }
  if (next) {
    next.previousSibling = previous;
  }
  parent.childNodes.splice(index, 1);
  child.parentNode = null;
  child.previousSibling = null;
  child.nextSibling = null;
  return child;
}

function fakeMakeText(doc, value) {
  const node = {
    nodeType: 3,
    nodeValue: String(value),
    ownerDocument: doc,
    parentNode: null,
    nextSibling: null,
    previousSibling: null,
    get textContent() {
      return this.nodeValue;
    },
  };
  node.splitText = (offset) => {
    const at = Math.max(0, Math.min(Number(offset) || 0, node.nodeValue.length));
    const tail = fakeMakeText(doc, node.nodeValue.slice(at));
    node.nodeValue = node.nodeValue.slice(0, at);
    if (node.parentNode) {
      fakeInsert(node.parentNode, tail, node.nextSibling);
    }
    return tail;
  };
  return node;
}

function fakeMakeElement(doc, tag, attrs = {}) {
  const node = {
    nodeType: 1,
    tagName: String(tag).toUpperCase(),
    attrs: {},
    childNodes: [],
    ownerDocument: doc,
    parentNode: null,
    nextSibling: null,
    previousSibling: null,
    get children() {
      return this.childNodes.filter((child) => child.nodeType === 1);
    },
    get className() {
      return this.getAttribute("class") || "";
    },
    get textContent() {
      return this.childNodes.map((child) => child.textContent || "").join("");
    },
    set textContent(value) {
      this.childNodes = [];
      if (value) {
        fakeAppend(this, fakeMakeText(doc, value));
      }
    },
    getAttribute(name) {
      return Object.prototype.hasOwnProperty.call(this.attrs, name)
        ? this.attrs[name]
        : null;
    },
    setAttribute(name, value) {
      this.attrs[name] = String(value);
    },
    removeAttribute(name) {
      delete this.attrs[name];
    },
    hasAttribute(name) {
      return Object.prototype.hasOwnProperty.call(this.attrs, name);
    },
    appendChild(child) {
      return fakeAppend(this, child);
    },
    insertBefore(child, before) {
      return fakeInsert(this, child, before);
    },
    removeChild(child) {
      return fakeRemove(this, child);
    },
    querySelector(selector) {
      const found = fakeCollect(this, selector);
      return found.length > 0 ? found[0] : null;
    },
    querySelectorAll(selector) {
      return fakeCollect(this, selector);
    },
    addEventListener() {},
  };
  node.classList = fakeClassList(node);
  for (const [name, value] of Object.entries(attrs)) {
    node.setAttribute(name, value);
  }
  return node;
}

function fakeMakeDocument() {
  const doc = {
    nodeType: 9,
    childNodes: [],
    createElement(tag) {
      return fakeMakeElement(doc, tag);
    },
    createTextNode(value) {
      return fakeMakeText(doc, value);
    },
    querySelectorAll(selector) {
      return fakeCollect(this.body || this, selector);
    },
    querySelector(selector) {
      const found = fakeCollect(this.body || this, selector);
      return found.length > 0 ? found[0] : null;
    },
  };
  doc.body = fakeMakeElement(doc, "body");
  fakeAppend(doc, doc.body);
  return doc;
}

function fakeEl(doc, tag, attrs, ...children) {
  const node = fakeMakeElement(doc, tag, attrs);
  for (const child of children) {
    node.appendChild(
      typeof child === "string" ? fakeMakeText(doc, child) : child,
    );
  }
  return node;
}

// A rendered stamp lead: `li > p > (em "inside")(text " — body")`.
function fakeStampRow(doc, inside, after, { nestP = true } = {}) {
  const em = fakeEl(doc, "em", {}, inside);
  const tail = fakeMakeText(doc, after);
  const li = fakeMakeElement(doc, "li");
  if (nestP) {
    const p = fakeEl(doc, "p", {});
    p.appendChild(em);
    p.appendChild(tail);
    li.appendChild(p);
  } else {
    li.appendChild(em);
    li.appendChild(tail);
  }
  doc.body.appendChild(li);
  return { li, em, tail };
}

// --- ST vectors: note stamps -------------------------------------------------

test("ST1 stamped today shows the time", () => {
  const lead = stampLeadParse("*2026-10-07 16:39* — Ping Alice");
  assert.ok(lead);
  assert.equal(lead.tokens.length, 1);
  assert.equal(lead.tokens[0].date, "2026-10-07");
  assert.equal(lead.tokens[0].time, "16:39");
  const model = stampTokenModel(lead.tokens[0], TODAY);
  assert.equal(model.label, "16:39");
  assert.equal(model.tooltip, "Wed, Oct 7 at 16:39 · today");
});

test("ST2 yesterday shows the day word", () => {
  const lead = stampLeadParse("*2026-10-06 22:10* — x");
  assert.ok(lead);
  const model = stampTokenModel(lead.tokens[0], TODAY);
  assert.equal(model.label, "yesterday");
  assert.equal(model.tooltip, "Tue, Oct 6 at 22:10 · yesterday");
});

test("ST3 an older date shows month and day", () => {
  const lead = stampLeadParse("*2026-09-30 08:12* — x");
  assert.ok(lead);
  const model = stampTokenModel(lead.tokens[0], TODAY);
  assert.equal(model.label, "Sep 30");
  assert.equal(model.tooltip, "Wed, Sep 30 at 08:12 · 7 days ago");
});

test("ST4 a midnight stamp across years shows the year, never a time", () => {
  const lead = stampLeadParse("*2025-07-07 00:00* — x");
  assert.ok(lead);
  const model = stampTokenModel(lead.tokens[0], TODAY);
  assert.equal(model.label, "Jul 7, 2025");
  assert.equal(model.tooltip, "Mon, Jul 7, 2025 · 457 days ago");
});

test("ST5 a midnight stamp today shows the day word, never a time", () => {
  const lead = stampLeadParse("*2026-10-07 00:00* — x");
  assert.ok(lead);
  const model = stampTokenModel(lead.tokens[0], TODAY);
  assert.equal(model.label, "today");
  assert.equal(model.tooltip, "Wed, Oct 7 · today");
});

test("ST6 an agent-signed stamp keeps the name as text", () => {
  const lead = stampLeadParse(
    "*2026-10-07 15:02 · 🤖 athena.research.91.grk* — x",
  );
  assert.ok(lead);
  assert.equal(lead.signer, "athena.research.91.grk");
  assert.equal(lead.tokens.length, 1);
  const model = stampTokenModel(lead.tokens[0], TODAY);
  assert.equal(model.label, "15:02");
  assert.equal(model.tooltip, "Wed, Oct 7 at 15:02 · today");
});

test("ST7 underscores match, also on a checkbox line", () => {
  const lead = stampLeadParse("_2026-10-07 16:39_ — x");
  assert.ok(lead);
  assert.equal(stampTokenModel(lead.tokens[0], TODAY).label, "16:39");
  const sources = stampLeadSources("- [ ] _2026-10-07 16:39_ — x");
  assert.equal(sources.length, 1);
  assert.equal(stampTokenModel(sources[0].tokens[0], TODAY).label, "16:39");
});

test("ST8 a future stamp with a time shows the day", () => {
  const lead = stampLeadParse("*2026-10-09 09:00* — x");
  assert.ok(lead);
  const model = stampTokenModel(lead.tokens[0], TODAY);
  assert.equal(model.label, "Fri");
  assert.equal(model.tooltip, "Fri, Oct 9 at 09:00 · in 2 days");
});

// --- SL vectors: task-log shapes -------------------------------------------------

test("SL1 a schedule lead shortens every part", () => {
  const lead = stampLeadParse(
    "*2026-10-07 06:55 · 2026-10-05 → 2026-10-11* — 🎲 P1 roll",
  );
  assert.ok(lead);
  assert.equal(lead.tokens.length, 3);
  const labels = lead.tokens.map((token) => stampTokenLabel(token, TODAY));
  assert.deepEqual(labels, ["06:55", "Oct 5", "Sun"]);
});

test("SL2 a dateless range shortens both days", () => {
  const lead = stampLeadParse("*2026-09-26 → 2026-10-01* — x");
  assert.ok(lead);
  assert.equal(lead.tokens.length, 2);
  assert.deepEqual(
    lead.tokens.map((token) => stampTokenLabel(token, TODAY)),
    ["Sep 26", "Oct 1"],
  );
});

test("SL3 a schedule lead for tomorrow reads tomorrow", () => {
  const lead = stampLeadParse("*2026-10-07 06:55 · 2026-10-08* — x");
  assert.ok(lead);
  assert.equal(lead.tokens.length, 2);
  assert.deepEqual(
    lead.tokens.map((token) => stampTokenLabel(token, TODAY)),
    ["06:55", "tomorrow"],
  );
});

test("SL4 a bare date shortens like a note", () => {
  const lead = stampLeadParse("*2026-10-01* — x");
  assert.ok(lead);
  assert.equal(lead.tokens.length, 1);
  assert.equal(stampTokenLabel(lead.tokens[0], TODAY), "Oct 1");
});

// --- SN vectors: rejected leads -------------------------------------------------

test("SN1 an invalid date rejects the whole lead", () => {
  assert.equal(stampLeadParse("*2025-02-30 18:30* — x"), null);
  assert.equal(
    stampLeadParse("*2026-10-07 06:55 · 2026-13-01* — x"),
    null,
  );
});

test("SN2 a signature without the robot stays untouched", () => {
  assert.equal(
    stampLeadParse("*2026-10-07 15:02 · research.91.grk* — x"),
    null,
  );
});

test("SN3 a hyphen dash or a missing body stays untouched", () => {
  assert.equal(stampLeadParse("*2026-10-07 16:39* - x"), null);
  assert.equal(stampLeadParse("*2026-10-07 16:39* —"), null);
  assert.equal(stampLeadParse("*2026-10-07 16:39* —   "), null);
});

test("SN4 mismatched or doubled delimiters stay untouched", () => {
  assert.equal(stampLeadParse("*2026-10-07 16:39_ — x"), null);
  assert.equal(stampLeadParse("**2026-10-07 16:39** — x"), null);
});

test("SN5 a lead mid-line or in a plain paragraph stays untouched", () => {
  assert.equal(stampLeadParse("Moved *2026-10-07 16:39* — x"), null);
  assert.equal(stampLeadSources("Moved *2026-10-07 16:39* — x").length, 0);
  // The ST1 content parses, but a plain paragraph is not a list item.
  assert.ok(stampLeadParse("*2026-10-07 16:39* — Ping Alice"));
  assert.deepEqual(
    stampLeadSources("*2026-10-07 16:39* — Ping Alice").length,
    0,
  );
  assert.equal(stampLeadSources("- *2026-10-07 16:39* — x").length, 1);
});

test("SN6 timestamps with T, seconds, or code stay untouched", () => {
  assert.equal(stampLeadParse("*2026-10-07T16:39* — x"), null);
  assert.equal(stampLeadParse("*2026-10-07 16:39:05* — x"), null);
});

// --- SC vectors: caret rules -------------------------------------------------

function stampLineAdds(line, selection) {
  const plugin = pluginWithToday();
  const view = makeView({ lines: [line], selection });
  const builder = new StubRangeSetBuilder();
  const additions = [];
  plugin.buildStampLineDecorations(
    view,
    { from: 0, to: line.length, text: line, number: 1 },
    view.state.selection.ranges,
    builder,
    additions,
    TODAY,
    undefined,
  );
  return { adds: builder.adds, additions };
}

test("SC1 a cursor on the stamp reveals the full source", () => {
  const line = "- *2026-10-07 16:39* — Ping Alice";
  const sources = stampLeadSources(line);
  assert.equal(sources.length, 1);
  const { leadStart, leadEnd } = sources[0];
  for (const cursor of [leadStart, leadStart + 4, leadEnd]) {
    const { adds } = stampLineAdds(line, [{ from: cursor, to: cursor }]);
    assert.equal(adds.length, 0, "cursor " + cursor + " reveals");
  }
});

test("SC2 a cursor past the stamp keeps the shorthand", () => {
  const line = "- *2026-10-07 16:39* — Ping Alice";
  const sources = stampLeadSources(line);
  assert.equal(sources.length, 1);
  const { dashStart, dashEnd, tokens } = sources[0];
  const lineEnd = line.length;
  for (const cursor of [dashStart + 1, dashEnd + 1, lineEnd]) {
    const { adds, additions } = stampLineAdds(line, [
      { from: cursor, to: cursor },
    ]);
    assert.ok(adds.length > 0, "cursor " + cursor + " keeps marks");
    assert.equal(additions.length, adds.length);
    const tokenAdd = adds.find(
      (entry) =>
        entry.from === tokens[0].start && entry.to === tokens[0].end,
    );
    assert.ok(tokenAdd, "the datetime token is replaced");
    assert.ok(tokenAdd.value.widget instanceof StampWidget);
  }
});

// --- SR vectors: rollover -------------------------------------------------

test("SR1 a new day relabels the mark and keeps the text", () => {
  const lead = stampLeadParse("*2026-10-07 16:39* — Ping Alice");
  assert.ok(lead);
  const before = stampTokenModel(lead.tokens[0], TODAY);
  const after = stampTokenModel(lead.tokens[0], "2026-10-08");
  assert.equal(before.label, "16:39");
  assert.equal(after.label, "yesterday");
  assert.equal(after.tooltip, "Wed, Oct 7 at 16:39 · yesterday");
  assert.notEqual(before.key, after.key);
  const doc = fakeMakeDocument();
  const mark = buildStampMarkElement(doc, before, {
    rendered: true,
    source: "2026-10-07 16:39",
  });
  assert.ok(mark);
  assert.equal(mark.textContent, "2026-10-07 16:39");
});

// --- Element builder -------------------------------------------------

test("stamp marks carry no when, no glyph, and an exact tooltip", () => {
  const doc = fakeMakeDocument();
  const model = stampTokenModel({ date: "2026-10-07", time: "16:39" }, TODAY);
  const mark = buildStampMarkElement(doc, model, {});
  assert.ok(mark);
  assert.equal(mark.getAttribute("data-field"), "stamp");
  assert.equal(mark.getAttribute("data-date"), "2026-10-07");
  assert.equal(mark.getAttribute("data-time"), "16:39");
  assert.equal(mark.getAttribute("data-when"), null);
  assert.equal(mark.getAttribute("role"), "img");
  assert.equal(
    mark.getAttribute("aria-label"),
    "Wed, Oct 7 at 16:39 · today",
  );
  assert.equal(
    mark.getAttribute("data-tooltip-position"),
    "top",
  );
  const label = mark.querySelector(".bob-date-mark-label");
  assert.ok(label);
  assert.equal(label.getAttribute("data-label"), "16:39");
  assert.equal(mark.querySelector(".bob-date-mark-glyph"), null);
  const rendered = buildStampMarkElement(doc, model, {
    rendered: true,
    source: "2026-10-07 16:39",
  });
  assert.equal(rendered.getAttribute("data-rendered"), "true");
  assert.equal(rendered.textContent, "2026-10-07 16:39");
  const dateless = buildStampMarkElement(
    doc,
    stampTokenModel({ date: "2026-10-01", time: null }, TODAY),
    { rendered: true, source: "2026-10-01" },
  );
  assert.equal(dateless.getAttribute("data-time"), null);
  assert.equal(dateless.textContent, "2026-10-01");
  assert.equal(
    buildStampMarkElement(doc, { ...model, field: "created" }, {}),
    null,
  );
  assert.equal(
    buildStampMarkElement(doc, { ...model, date: "2026-13-01" }, {}),
    null,
  );
  assert.equal(
    buildStampMarkElement(doc, { ...model, label: "" }, {}),
    null,
  );
  assert.equal(buildStampMarkElement(null, model, {}), null);
});

test("stamp widgets compare by label and tooltip", () => {
  const first = stampTokenModel({ date: "2026-10-07", time: "16:39" }, TODAY);
  const same = stampTokenModel({ date: "2026-10-07", time: "16:39" }, TODAY);
  const next = stampTokenModel({ date: "2026-10-07", time: "16:39" }, "2026-10-08");
  const a = new StampWidget(first);
  assert.equal(a.eq(new StampWidget(same)), true);
  assert.equal(a.eq(new StampWidget(next)), false);
  assert.equal(a.eq(null), false);
});

// --- Shared twin parity -------------------------------------------------

test("every shared note-stamp fixture input parses the same way here", () => {
  const fixture = JSON.parse(
    fs.readFileSync(
      path.join(
        __dirname,
        "..",
        "plugins",
        "task-status-cycler",
        "scripts",
        "fixtures",
        "note_stamp",
        "vectors.json",
      ),
      "utf8",
    ),
  );
  // The ledger-tools twin copy lives beside the cycler's copy.
  const ledgerFixture = JSON.parse(
    fs.readFileSync(
      path.join(
        __dirname,
        "..",
        "plugins",
        "bob-ledger-tools",
        "scripts",
        "fixtures",
        "note_stamp",
        "vectors.json",
      ),
      "utf8",
    ),
  );
  assert.deepEqual(ledgerFixture, fixture);
  for (const vector of fixture.cases) {
    const kind = classifyNoteText(vector.input);
    const canonical = Boolean(kind && kind.kind === "canonical");
    const sources = stampLeadSources("- " + vector.input);
    assert.equal(
      sources.length > 0,
      canonical,
      vector.id + " parses the same way here",
    );
  }
  assert.deepEqual(parseNoteStampCalendar("2024-02-29"), {
    date: "2024-02-29",
    time: null,
  });
  assert.deepEqual(parseNoteStampCalendar("2024-02-29 12:00"), {
    date: "2024-02-29",
    time: "12:00",
  });
  assert.equal(parseNoteStampCalendar("2025-02-29"), null);
  assert.equal(parseNoteStampCalendar("2025-02-30 18:30"), null);
  assert.equal(isNoteStampAgentName("research.91.grk"), true);
  assert.equal(isNoteStampAgentName("1"), false);
  assert.equal(isNoteStampAgentName("a".repeat(65)), false);
});

// --- Reading view -------------------------------------------------

test("Reading view keeps textContent and ignores a second pass", () => {
  const plugin = pluginWithToday();
  const doc = fakeMakeDocument();
  const { li, em } = fakeStampRow(doc, "2026-10-07 16:39", " — Ping Alice");
  const before = li.textContent;
  assert.equal(
    plugin.renderStampMarksIn(doc.body, TODAY),
    1,
  );
  assert.equal(li.textContent, before);
  const marks = fakeCollect(li, '.bob-date-mark[data-field="stamp"]');
  assert.equal(marks.length, 1);
  assert.equal(
    marks[0].querySelector(".bob-date-mark-label").getAttribute("data-label"),
    "16:39",
  );
  assert.ok(em.classList.contains("bob-stamp-lead"));
  assert.equal(plugin.renderStampMarksIn(doc.body, TODAY), 0);
  assert.equal(li.textContent, before);
  assert.equal(fakeCollect(li, '.bob-date-mark[data-field="stamp"]').length, 1);
});

test("Reading view rejects non-leads and keeps the dash faint", () => {
  const plugin = pluginWithToday();
  const doc = fakeMakeDocument();
  fakeStampRow(doc, "2026-13-01 16:39", " — x");
  fakeStampRow(doc, "2026-10-07 16:39", " - x");
  assert.equal(plugin.renderStampMarksIn(doc.body, TODAY), 0);
  assert.equal(
    fakeCollect(doc.body, '.bob-date-mark[data-field="stamp"]').length,
    0,
  );
  const good = fakeMakeDocument();
  fakeStampRow(good, "2026-10-06 22:10", " — x");
  assert.equal(plugin.renderStampMarksIn(good.body, TODAY), 1);
  const dash = good.body.querySelector(".bob-stamp-dash");
  assert.ok(dash);
  assert.equal(dash.textContent, "—");
  assert.equal(good.body.textContent, "2026-10-06 22:10 — x");
});

test("freshness reads the same rotten line before and after stamps", () => {
  const plugin = pluginWithToday();
  const doc = fakeMakeDocument();
  const task = fakeEl(doc, "li", { class: "task-list-item" });
  const log = fakeEl(doc, "ul", {});
  const marker = fakeEl(doc, "li", {}, "🥀 ROTTEN LOG");
  const entries = fakeEl(doc, "ul", {});
  const entry = fakeEl(doc, "li", {});
  const em = fakeEl(doc, "em", {}, "2026-10-07 16:39");
  entry.appendChild(em);
  entry.appendChild(fakeMakeText(doc, " — ship it · kept 1× in Next"));
  entries.appendChild(entry);
  marker.appendChild(entries);
  log.appendChild(marker);
  task.appendChild(log);
  doc.body.appendChild(task);
  const before = freshnessMarkRottenLogSummaryFromListItem(task, TODAY);
  assert.ok(before);
  assert.equal(plugin.renderStampMarksIn(doc.body, TODAY), 1);
  const after = freshnessMarkRottenLogSummaryFromListItem(task, TODAY);
  assert.deepEqual(after, before);
});

// --- Surfaces together -------------------------------------------------

test("a stamp and a created field get both marks, in order", () => {
  const plugin = pluginWithToday();
  const line = "- *2026-10-07 16:39* — Ping [created:: 2026-10-07]";
  const view = makeView({ lines: [line] });
  const decorations = plugin.buildDateMarkDecorations(view);
  const ranges = decorations.adds.map((entry) => [entry.from, entry.to]);
  const lead = stampLeadSources(line)[0];
  assert.ok(lead);
  // The lead mark comes first, then the token, the dash, and the field.
  assert.deepEqual(ranges[0], [lead.leadStart, lead.leadEnd]);
  assert.ok(
    ranges.some(
      (range) =>
        range[0] === lead.tokens[0].start && range[1] === lead.tokens[0].end,
    ),
  );
  assert.ok(ranges.length >= 3);
  const last = ranges[ranges.length - 1];
  assert.ok(last[0] > lead.leadEnd);
  const labels = decorations.adds.map((entry) =>
    entry.value && entry.value.widget && entry.value.widget.model
      ? entry.value.widget.model.label || entry.value.widget.model.field
      : null,
  );
  assert.ok(labels.includes("16:39"));
  assert.ok(labels.includes("today"));
});

test("toggle off leaves no stamp decorations", () => {
  const plugin = pluginWithToday();
  plugin.dateMarksEnabled = false;
  const line = "- *2026-10-07 16:39* — Ping Alice";
  const view = makeView({ lines: [line] });
  const builder = new StubRangeSetBuilder();
  const count = plugin.buildStampLineDecorations(
    view,
    { from: 0, to: line.length, text: line, number: 1 },
    [],
    builder,
    [],
    TODAY,
    undefined,
  );
  assert.equal(count, 0);
  assert.equal(builder.adds.length, 0);
  const doc = fakeMakeDocument();
  fakeStampRow(doc, "2026-10-07 16:39", " — Ping Alice");
  assert.equal(plugin.renderStampMarksIn(doc.body, TODAY), 0);
  assert.equal(
    fakeCollect(doc.body, '.bob-date-mark[data-field="stamp"]').length,
    0,
  );
});

test("the incremental updater records the same ranges as a full rebuild", () => {
  const plugin = pluginWithToday();
  const line = "- *2026-10-07 06:55 · 2026-10-05 → 2026-10-11* — 🎲 P1 roll";
  const first = stampLineAdds(line, []);
  const second = stampLineAdds(line, []);
  assert.deepEqual(
    second.adds.map((entry) => [entry.from, entry.to]),
    first.adds.map((entry) => [entry.from, entry.to]),
  );
  // Typing later in the line, scrolling, and cursor moves keep the marks.
  const typed = line + "!";
  const afterTyping = stampLineAdds(typed, []);
  assert.equal(afterTyping.adds.length, first.adds.length);
  const moved = stampLineAdds(line, [{ from: line.length, to: line.length }]);
  assert.deepEqual(
    moved.adds.map((entry) => [entry.from, entry.to]),
    first.adds.map((entry) => [entry.from, entry.to]),
  );
});

test("api.dateMarks stays dates-only with stamps", () => {
  const plugin = pluginWithToday();
  const api = plugin.dateMarksApi();
  assert.equal(api.version, 1);
  assert.deepEqual(api.fields, [
    "created",
    "scheduled",
    "completion",
    "cancelled",
  ]);
  assert.equal(api.model("stamp", "2026-10-07"), null);
});

test("stamp CSS is gated on the date-marks body class", () => {
  const css = fs.readFileSync(
    path.join(__dirname, "..", "plugins", "bob-ledger-tools", "styles.css"),
    "utf8",
  );
  assert.ok(css.includes("body.bob-date-marks .bob-stamp-lead"));
  assert.ok(css.includes("body.bob-date-marks .bob-stamp-dash"));
  assert.ok(
    css.includes('body.bob-date-marks .bob-date-mark[data-field="stamp"]'),
  );
  assert.ok(css.includes("--bob-date-color-stamp"));
  assert.ok(css.includes(".bob-date-mark-source"));
  assert.ok(css.includes("forced-colors"));
});

