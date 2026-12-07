// Memoized `## Gaps` classification (`278ea`): a parse carried across an
// edit must equal a fresh parse of the edited note, the Live Preview
// painter and ghost StateField must render identical output with and
// without the memo, and the day ribbon rebuilds only for a new cached
// stats entry. The parser twin's line split must stay identical to the
// original per-line carriage-return scan.
require("./hermetic-bob-env.cjs");
const assert = require("node:assert/strict");
const Module = require("node:module");
const test = require("node:test");
const { ChangeSet, EditorSelection, Text } = require("@codemirror/state");

class TestPlugin {
  constructor(app) {
    this.app = app;
  }
}
class TestRangeSetBuilder {
  constructor() { this.adds = []; }
  add(from, to, value) { this.adds.push({ from, to, value }); }
  finish() { return this; }
}
const testEditorInfoField = { name: "test-editor-info" };
const testLivePreviewField = { name: "test-live-preview" };
const testDecoration = (kind, spec = {}) => ({ kind, ...spec });
const originalLoad = Module._load;
Module._load = function loadGapSectionMemoObsidian(request, parent, isMain) {
  if (request === "obsidian") {
    return {
      MarkdownView: class {},
      MarkdownRenderer: { render: () => Promise.resolve() },
      Modal: class {},
      Notice: class {},
      Platform: { isDesktopApp: true },
      Plugin: TestPlugin,
      normalizePath: (value) => value,
      parseYaml: (text) => JSON.parse(text),
      editorInfoField: testEditorInfoField,
      editorLivePreviewField: testLivePreviewField,
    };
  }
  if (request === "@codemirror/state") {
    return {
      Prec: { highest: (value) => value },
      RangeSetBuilder: TestRangeSetBuilder,
      StateField: { define: (config) => ({ kind: "state-field", config }) },
    };
  }
  if (request === "@codemirror/view") {
    return {
      EditorView: {
        updateListener: { of: (listener) => ({ listener }) },
        decorations: { from: (field, get) => ({ kind: "decorations-from", field, get }) },
      },
      keymap: { of: (value) => value },
      ViewPlugin: { fromClass: (cls, options) => ({ cls, options }) },
      Decoration: {
        none: { kind: "none" },
        line: (spec) => testDecoration("line", spec),
        replace: (spec) => testDecoration("replace", spec),
        widget: (spec) => testDecoration("widget", spec),
      },
      WidgetType: class TestWidgetType {},
    };
  }
  return originalLoad.call(this, request, parent, isMain);
};
const LedgerToolsPlugin = require("../plugins/bob-ledger-tools/main.js");
Module._load = originalLoad;
const { helpers } = LedgerToolsPlugin;

const DAY = "2026-11-30";
const PATH = "2026/20261130.md";

// Frontmatter, a fenced fake heading, timed ledger rows, the section with
// a covered note, a noted gap with a child, a needs-note bullet, and a
// terminating H2 with prose below.
const BASE_LINES = [
  "---",
  "tags: daily",
  "---",
  "# 2026-11-30",
  "",
  "## Pomodoros",
  "- [x] (**0600-0625** [t:: 25m]) — FOCUS",
  "- [x] (**0700-0725** [t:: 25m]) — FOCUS",
  "- [x] (**0730-0755** [t:: 25m]) — WRITING",
  "- [x] (**0830-0855** [t:: 25m]) — DECKS",
  "- [x] (**0930-0955** [t:: 25m]) — ADMIN",
  "```",
  "## Gaps",
  "```",
  "",
  "## Gaps",
  "- **0710** standup notes",
  "- **0755** coffee and email",
  "\t- inbox zero attempt",
  "- **0855**",
  "",
  "## Tasks",
  "- [ ] #task Write the report ^t1",
  "Prose after the section.",
];

function dayReport() {
  return {
    day_spans: [{
      version: 1,
      date: DAY,
      state: "closed",
      quality: "ok",
      as_of: DAY + "T09:55:00",
      span: { start: "06:00", end: "09:55", minutes: 235 },
      display: { span: "3h 55m", tracked: "2h 5m", gaps: "1h 50m", coverage: "53%", summary: "53% tracked" },
      segments: [
        { kind: "session", start: "06:00", end: "06:25", minutes: 25, name: "FOCUS" },
        { kind: "gap", start: "06:25", end: "07:00", minutes: 35 },
        { kind: "session", start: "07:00", end: "07:25", minutes: 25, name: "FOCUS" },
        { kind: "gap", start: "07:25", end: "07:30", minutes: 5 },
        { kind: "session", start: "07:30", end: "07:55", minutes: 25, name: "WRITING" },
        {
          kind: "gap",
          start: "07:55",
          end: "08:30",
          minutes: 35,
          notes: [{ at: "07:55", text: "coffee and email", line: 18, start: "07:55", end: "08:30", minutes: 35 }],
        },
        { kind: "session", start: "08:30", end: "08:55", minutes: 25, name: "DECKS" },
        { kind: "gap", start: "08:55", end: "09:30", minutes: 35 },
        { kind: "session", start: "09:30", end: "09:55", minutes: 25, name: "ADMIN" },
      ],
      gap_notes: {
        noted: 1,
        noteworthy: 3,
        noted_minutes: 35,
        threshold_minutes: 15,
        empty_count: 1,
        empty: [{ at: "0855", line: 20, start: "08:55", end: "09:30", minutes: 35 }],
        covered: [{
          at: "07:10",
          text: "standup notes",
          line: 17,
          session: { name: "FOCUS", start: "07:00", end: "07:25", line: 8 },
        }],
        display: { summary: "○ 1 of 3 noted · 35m of 1h 45m" },
      },
    }],
  };
}

function lineFrom(doc, number) {
  return doc.line(number).from;
}

// Apply one ChangeSet spec and return the memoized and fresh parses.
function step(doc, spec) {
  const changes = ChangeSet.of(spec, doc.length);
  const next = changes.apply(doc);
  const memo = helpers.gapSectionParseForDoc(next, { startDoc: doc, changes });
  const fresh = helpers.gapSectionParseText(next.toString());
  return { next, changes, memo, fresh };
}

test("gap notes line records match the per-line carriage-return scan", () => {
  const reference = (source) => {
    const text = String(source);
    const records = [];
    let cursor = 0;
    while (cursor < text.length) {
      let end = text.indexOf("\n", cursor);
      const cr = text.indexOf("\r", cursor);
      if (end < 0 || (cr >= 0 && cr < end)) end = cr;
      if (end < 0) {
        records.push({ text: text.slice(cursor), start: cursor, end: text.length, nextStart: text.length, eol: "" });
        break;
      }
      let eol = text[end];
      let nextStart = end + 1;
      if (eol === "\r" && text[nextStart] === "\n") {
        eol = "\r\n";
        nextStart += 1;
      }
      records.push({ text: text.slice(cursor, end), start: cursor, end, nextStart, eol });
      cursor = nextStart;
    }
    return records;
  };
  const samples = [
    "## Gaps\n- **0930** a\r\n- **1000** b\rbody\r\n\r\n## Next",
    "## Gaps\r\r\n\n- **0930**\r",
    "## Gaps\n" + "- **0930** plain\n".repeat(50),
    "## Gaps",
    "## Gaps\n",
    "## Gaps\r",
  ];
  for (const sample of samples) {
    const sections = helpers.gapNotesParseAllSections(sample);
    assert.ok(sections.length > 0, JSON.stringify(sample));
    assert.deepEqual(sections[0].lines, reference(sample), JSON.stringify(sample));
  }
});

test("a carried Gaps parse equals a fresh parse after every scripted edit", () => {
  let doc = Text.of(BASE_LINES);
  const initial = helpers.gapSectionParseForDoc(doc, null);
  assert.deepEqual(initial, helpers.gapSectionParseText(doc.toString()));
  assert.equal(initial.rows.length, 3, "the fenced heading is not a section; children ride their row");
  assert.equal(initial.headerNumber, 16);
  const endOf = (number) => doc.line(number).to;
  const cases = [
    ["type in a ledger row above", () => [{ from: endOf(8), insert: "x" }], true],
    ["type in prose below the terminator", () => [{ from: endOf(24), insert: "y" }], true],
    ["paste lines below the section", () => [{ from: endOf(24), insert: "\nmore\nprose" }], true],
    ["edit above and below at once", () => [{ from: endOf(7), insert: "a" }, { from: endOf(23), insert: "b" }], true],
    ["insert a line above (rows shift)", () => [{ from: endOf(8), insert: "\n- [x] (**1000-1025**) — FOCUS" }], false],
    ["edit a row inside the section", () => [{ from: endOf(18), insert: " too" }], false],
    ["edit the blank line inside the section", () => [{ from: lineFrom(doc, 21), insert: "- **1015** late" }], false],
    ["rename the terminating heading", () => [{ from: lineFrom(doc, 22) + 3, to: lineFrom(doc, 22) + 4, insert: "M" }], false],
    ["close the fake fence early", () => [{ from: lineFrom(doc, 12), to: endOf(12), insert: "prose" }], false],
    ["open a fence below", () => [{ from: endOf(24), insert: "\n```" }], false],
    ["add a duplicate section below", () => [{ from: endOf(24), insert: "\n## Gaps\n- **1100** later" }], false],
    ["break the frontmatter", () => [{ from: 0, to: 3, insert: "--" }], false],
  ];
  for (const [name, spec, carries] of cases) {
    const before = helpers.gapSectionMemoCountersSnapshot();
    const result = step(doc, spec());
    const after = helpers.gapSectionMemoCountersSnapshot();
    assert.deepEqual(result.memo, result.fresh, name);
    assert.equal(after.carried - before.carried, carries ? 1 : 0, name + " carry");
    if (carries) assert.equal(result.memo, helpers.gapSectionParseForDoc(doc, null), name + " reuses the prior object");
    // Restart from the base note so each case edits a known layout.
    doc = Text.of(BASE_LINES);
    helpers.gapSectionParseForDoc(doc, null);
  }
});

test("a carried Gaps parse equals a fresh parse across random edit chains", () => {
  let seed = 0x5eed;
  const random = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const inserts = ["x", " ", "\n", "#", "```", "---", "\n## Gaps\n- **1000** n", "- **0915** ok", "\t- child", "~~~"];
  let doc = Text.of(BASE_LINES);
  helpers.gapSectionParseForDoc(doc, null);
  const before = helpers.gapSectionMemoCountersSnapshot();
  for (let index = 0; index < 400; index += 1) {
    if (index % 40 === 0) {
      doc = Text.of(BASE_LINES);
      helpers.gapSectionParseForDoc(doc, null);
    }
    const from = Math.floor(random() * (doc.length + 1));
    const remove = random() < 0.3 ? Math.min(doc.length - from, Math.floor(random() * 6)) : 0;
    const insert = random() < 0.85 ? "x" : inserts[Math.floor(random() * inserts.length)];
    const result = step(doc, [{ from, to: from + remove, insert }]);
    assert.deepEqual(result.memo, result.fresh, `edit ${index} at ${from} (-${remove} +${JSON.stringify(insert)})`);
    doc = result.next;
  }
  const after = helpers.gapSectionMemoCountersSnapshot();
  assert.ok(after.carried - before.carried > 50, "most single-character edits outside the section carry");
  assert.ok(after.parses - before.parses > 20, "section and structural edits reparse");
});

function memoPlugin(entryRef) {
  const plugin = new LedgerToolsPlugin({});
  plugin.gapSectionPaintViews = new Set();
  plugin.gapSectionPaintAvailable = () => true;
  plugin.gapSectionAfterLivePreviewBuild = () => {};
  plugin.gapSectionForgetLiveTailStale = () => {};
  plugin.gapSectionSyncLiveMinuteTicker = () => {};
  plugin.dayStripLocalNow = () => DAY;
  plugin.gapSectionNowMinute = () => 600;
  plugin.gapSectionDayReport = () => entryRef.current;
  return plugin;
}

function stateFor(doc, head = 0) {
  return {
    doc,
    selection: EditorSelection.single(head),
    field(field) {
      if (field === testLivePreviewField) return true;
      if (field === testEditorInfoField) return infoFor(PATH);
      throw new Error("unknown field");
    },
  };
}
const infos = new Map();
function infoFor(path) {
  if (!infos.has(path)) infos.set(path, { file: { path } });
  return infos.get(path);
}

function serialize(decorations) {
  if (!decorations || !Array.isArray(decorations.adds)) return decorations && decorations.kind;
  return decorations.adds.map(({ from, to, value }) => [
    from,
    to,
    value.kind,
    value.class || "",
    value.widget && value.widget.key ? value.widget.key : "",
    value.side || 0,
    value.block === true,
  ]);
}

test("the painter and ghost field render identically with and without the memo", () => {
  const savedDocument = global.document;
  global.document = { createElement: () => ({ setAttribute() {}, appendChild() {}, addEventListener() {}, classList: { add() {} } }) };
  try {
    const entryRef = { current: { report: dayReport(), fetchedAt: Date.now(), key: "stats:test" } };
    const plugin = memoPlugin(entryRef);
    const extension = plugin.createGapSectionPaintExtension();
    let registered = null;
    plugin.registerEditorExtension = (value) => { registered = value; };
    plugin.register = () => {};
    plugin.setupGapSectionFreshness = () => {};
    plugin.setupGapSectionPaint();
    const ghost = registered[0].config;
    let doc = Text.of(BASE_LINES);
    let state = stateFor(doc);
    const view = { state, visibleRanges: [{ from: 0, to: doc.length }], dom: {} };
    helpers.gapSectionMemoCountersReset();
    const instance = new extension.cls(view);
    let ghostValue = ghost.create(state);
    const freshRender = (current) => {
      const copy = Text.of(current.toString().split("\n"));
      const freshView = { state: stateFor(copy, 0), visibleRanges: [{ from: 0, to: copy.length }], dom: {} };
      return {
        paint: serialize(new extension.cls(freshView).decorations),
        ghost: serialize(ghost.create(freshView.state)),
      };
    };
    const initial = freshRender(doc);
    assert.deepEqual(serialize(instance.decorations), initial.paint);
    assert.deepEqual(serialize(ghostValue), initial.ghost);
    assert.ok(initial.paint.some((entry) => entry[3].includes("bob-gap-row--noted")), "noted row paint");
    assert.ok(initial.paint.some((entry) => entry[3].includes("bob-gap-row--covered")), "covered row paint");
    assert.ok(initial.paint.some((entry) => entry[4].startsWith("gap-heading|")), "heading summary chip");
    assert.equal(initial.ghost.length, 1, "one unnoted gap renders a ghost row");
    const edits = [
      (d) => [{ from: d.line(8).to, insert: "x" }],
      (d) => [{ from: d.line(24).to, insert: " more" }],
      (d) => [{ from: d.line(18).to, insert: " still" }],
      (d) => [{ from: d.line(8).to, insert: "\n- [x] (**1000-1025**) — FOCUS" }],
      (d) => [{ from: d.line(21).from, to: d.line(21).to, insert: "- **0855** walked" }],
    ];
    for (const edit of edits) {
      const changes = ChangeSet.of(edit(doc), doc.length);
      const next = changes.apply(doc);
      const nextState = stateFor(next);
      const transaction = { startState: state, state: nextState, docChanged: true, changes, effects: [] };
      ghostValue = ghost.update(ghostValue, transaction);
      view.state = nextState;
      instance.update({
        view,
        startState: state,
        state: nextState,
        docChanged: true,
        viewportChanged: false,
        selectionSet: false,
        changes,
        transactions: [transaction],
      });
      doc = next;
      state = nextState;
      view.visibleRanges = [{ from: 0, to: doc.length }];
      const fresh = freshRender(doc);
      assert.deepEqual(serialize(instance.decorations), fresh.paint, "painter output after " + edit);
      assert.deepEqual(serialize(ghostValue), fresh.ghost, "ghost output after " + edit);
    }
    const counters = helpers.gapSectionMemoCountersSnapshot();
    assert.ok(counters.carried >= 2, "edits outside the section carry for the field and the painter");
    assert.ok(counters.docHits >= edits.length, "the painter reuses the ghost field's parse of each document");
    assert.equal(counters.ribbonBuilds, 1, "one cached stats entry builds one ribbon (fresh renders included)");

    // A refreshed stats entry rebuilds the ribbon once and repaints.
    const beforeRefresh = { paint: serialize(instance.decorations), ghost: serialize(ghostValue) };
    helpers.gapSectionMemoCountersReset();
    const report = dayReport();
    report.day_spans[0].segments[1].notes = [
      { at: "06:25", text: "school run", line: 16, start: "06:25", end: "07:00", minutes: 35 },
    ];
    entryRef.current = { report, fetchedAt: Date.now() + 1, key: "stats:test" };
    view.state = state;
    instance.update({ view, startState: state, state, docChanged: false, viewportChanged: true, selectionSet: false, transactions: [] });
    ghostValue = ghost.create(state);
    const refreshed = helpers.gapSectionMemoCountersSnapshot();
    assert.equal(refreshed.ribbonBuilds, 1, "a replaced entry rebuilds its ribbon exactly once");
    assert.equal(refreshed.parses, 0, "a stats refresh never reparses the note");
    const refreshedRender = freshRender(doc);
    assert.deepEqual(serialize(instance.decorations), refreshedRender.paint, "refreshed painter output matches a fresh render");
    assert.deepEqual(serialize(ghostValue), refreshedRender.ghost, "refreshed ghost output matches a fresh render");
    assert.notDeepEqual(refreshedRender.ghost, beforeRefresh.ghost, "the new stats entry changes the ghost rows");
  } finally {
    if (savedDocument === undefined) delete global.document;
    else global.document = savedDocument;
  }
});
