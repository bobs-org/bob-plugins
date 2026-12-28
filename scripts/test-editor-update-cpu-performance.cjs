// Synthetic editor-update CPU gate (phase budgets).
//
// Executes production registered editor extensions from bob-ledger-tools and
// bob-chips on a deterministic synthetic daily note plus a bank month note,
// dispatching updates over persistent CodeMirror Text documents and real
// ChangeSets. Typing and cursor-plus-viewport retain the historical CPU gates;
// pure selection and viewport-only transitions are reported separately.
//
// Coverage: the historical workload keeps its original registered ViewPlugins
// and timings. A separate expanded workload covers the migrated task, link,
// daily-context, structure, bank, Gaps-section, and chip renderer families
// together. Per-provider identities and decoration counts are reported so the
// historical subset is never mistaken for the whole renderer. A coverage
// guard runs each plugin's production onload and fails when a registered
// editor extension is neither a timed hotspot nor a commented exemption.
"use strict";

const assert = require("node:assert/strict");
const Module = require("node:module");
const os = require("node:os");
const test = require("node:test");
const { performance } = require("node:perf_hooks");
const { ChangeSet, Text } = require("@codemirror/state");
const { Decoration: RealDecoration, WidgetType: RealWidgetType } = require("@codemirror/view");
const {
  cpuBudgetDiagnostic,
  cpuClockSource,
  isWithinCpuBudget,
  sampleCpuWork,
} = require("./cpu-work-perf-support.cjs");

const RealDate = Date;
const FROZEN_NOW = new RealDate(2026, 10, 30, 10, 0, 0);
class FrozenDate extends RealDate {
  constructor(...args) {
    super(...(args.length ? args : [FROZEN_NOW.getTime()]));
  }
  static now() { return FROZEN_NOW.getTime(); }
}
global.Date = FrozenDate;
test.after(() => { global.Date = RealDate; });

// ---------------------------------------------------------------------------
// Module stubs (modeled on the existing editor-test harnesses).
// ---------------------------------------------------------------------------

class FakePluginBase {
  constructor(app) {
    this.app = app;
    this.commands = [];
    this.extensions = [];
  }
  addCommand(command) {
    this.commands.push(command);
    return command;
  }
  registerEditorExtension(extension) {
    this.extensions.push(extension);
  }
  registerEvent(ref) {
    return ref;
  }
  registerMarkdownPostProcessor() {}
  register() {}
  registerInterval(handle) {
    return handle;
  }
  registerDomEvent() {}
  addStatusBarItem() {
    const item = {
      style: {},
      classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
      addClass() {},
      removeClass() {},
      toggleClass() {},
      setText() {},
      setAttr() {},
      setAttribute() {},
      addEventListener() {},
      removeEventListener() {},
      empty() {},
      remove() {},
      createSpan: () => item,
      createEl: () => item,
      createDiv: () => item,
    };
    return item;
  }
}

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

class StubRangeSetBuilder {
  constructor() {
    this.adds = [];
  }
  add(from, to, value) {
    this.adds.push({ from, to, value });
  }
  finish() {
    return new StubDecorationSet(this.adds.slice());
  }
}

class StubDecorationSet {
  constructor(adds = []) {
    this.adds = adds.slice().sort((a, b) => a.from - b.from || a.to - b.to);
  }

  map(changes) {
    if (!changes || typeof changes.mapPos !== "function") return this;
    return new StubDecorationSet(this.adds.map((range) => ({
      ...range,
      from: changes.mapPos(range.from, -1),
      to: changes.mapPos(range.to, 1),
    })));
  }

  update({ filterFrom = 0, filterTo = Number.MAX_SAFE_INTEGER, filter, add = [] } = {}) {
    const keep = this.adds.filter((range) => {
      const examined = range.from <= filterTo && range.to >= filterFrom;
      return !examined || typeof filter !== "function" || filter(range.from, range.to, range.value);
    });
    return new StubDecorationSet([...keep, ...add]);
  }

  between(from, to, callback) {
    for (const range of this.adds) {
      if (range.from <= to && range.to >= from) callback(range.from, range.to, range.value);
    }
  }
}

function stubDecoration(kind, spec) {
  return {
    [`_decoration${kind}`]: true,
    ...(kind === "Replace" ? { replace: true } : null),
    ...(kind === "Line" ? { line: true } : null),
    ...spec,
    range(from, to) { return { from, to, value: this }; },
  };
}

const StubDecoration = {
  none: { _decorationNone: true },
  set: (ranges) => new StubDecorationSet(ranges),
  line: (spec) => stubDecoration("Line", spec),
  mark: (spec) => stubDecoration("Mark", spec),
  replace: (spec) => stubDecoration("Replace", spec),
  widget: (spec) => stubDecoration("Widget", spec),
};

const StubViewPlugin = {
  fromClass(cls, options) {
    return { _syntheticViewPlugin: true, cls, options };
  },
};

const StubStateField = {
  define(spec) {
    return { _syntheticStateField: true, spec };
  },
};

const editorInfoField = { _syntheticField: "info" };
const editorLivePreviewField = { _syntheticField: "live" };

const originalLoad = Module._load;
Module._load = function loadSyntheticEditorStubs(request, parent, isMain) {
  if (request === "obsidian") {
    return {
      Plugin: FakePluginBase,
      Notice: class {},
      MarkdownView: class {},
      MarkdownRenderChild: class {},
      Modal: class {},
      Platform: { isDesktopApp: true },
      normalizePath: (value) => value,
      parseYaml: () => ({}),
      editorInfoField,
      editorLivePreviewField,
    };
  }
  if (request === "@codemirror/state") {
    return {
      Prec: { highest: (value) => value, lowest: (value) => value },
      StateEffect: StubStateEffect,
      StateField: StubStateField,
      RangeSetBuilder: StubRangeSetBuilder,
    };
  }
  if (request === "@codemirror/view") {
    return {
      EditorView: {
        updateListener: { of: (listener) => ({ _syntheticUpdateListener: true, listener }) },
        domEventHandlers: (handlers) => ({ _syntheticDomEvents: true, handlers }),
        decorations: { from: (field, get) => ({ _syntheticDecorationsFrom: true, field, get }) },
      },
      keymap: { of: (value) => ({ _syntheticKeymap: true, value }) },
      ViewPlugin: StubViewPlugin,
      Decoration: StubDecoration,
      WidgetType: class {},
    };
  }
  if (request === "@codemirror/language") {
    return {
      syntaxTree: (state) => ({
        resolveInner(position) {
          const spans = Array.isArray(state && state._codeSpans) ? state._codeSpans : [];
          if (spans.some((span) => position >= span.from && position <= span.to)) {
            return { name: "inline-code", parent: { name: "Document", parent: null } };
          }
          return null;
        },
      }),
    };
  }
  return originalLoad.call(this, request, parent, isMain);
};

const LedgerToolsPlugin = require("../plugins/bob-ledger-tools/main.js");
const ChipsPlugin = require("../plugins/bob-chips/main.js");
Module._load = originalLoad;

// ---------------------------------------------------------------------------
// Deterministic synthetic fixtures.
// ---------------------------------------------------------------------------

const DAILY_LINES = 2000;
const VISIBLE_FROM_LINE = 0;
const VISIBLE_TO_LINE = 199;
const CURSOR_FAR_FROM_LINE = 1800;
const CURSOR_FAR_TO_LINE = 1999;
const BATCH_OPS = 20;

function buildDailyLines() {
  const lines = ["# 2026-11-30", ""];
  lines.push(
    "## Events",
    "- [ ] #task **0945-1015** Standup [root:: bob] [type:: MEET] ^event-standup",
  );
  for (let i = 0; i < 40; i += 1) {
    lines.push(
      `- [ ] #task **0945-1015** Event ${i} [root:: bob] [type:: MEET] ^ev-${i}`,
    );
  }
  lines.push("", "## Pomodoros", "- [ ] () — MEET", "\t- [[#^event-standup]]", "- [ ] () — FOCUS", "\t- [[#^type-row]]");
  const themes = ["FOCUS", "WRITING", "DECKS", "ADMIN"];
  for (let i = 0; i < 60; i += 1) {
    lines.push(
      `- [ ] (25m) \u2014 ${themes[i % themes.length]} +${themes[i % themes.length]} on [[Project ${i % 12}]] ^pom-${i}`,
    );
  }
  lines.push(
    "",
    "## Tasks",
    "",
    "- [ ] #task Requirement owner [type:: BUILD] ^req-owner",
    "\t- [ ] Requirement child",
    "\t- [-] Dropped requirement",
    "\t\t- [ ] Excluded nested requirement",
    "\t- [>] Carried requirement",
    "\t- **Notes**",
    "\t\t- Drawer note",
    "\t\t- [ ] checkbox inside drawer",
    "\t- ⛓️ **DEPENDS ON:** [[#^type-row]]",
    "\t- [[mail/2026/261107_lease_renewal|✉️ Anatomy wire]]",
    "\t- 🗓️ **SCHEDULE LOG**",
    "\t\t- *2026-11-30 10:00* — logged",
    "- [ ] #task Typed task [type:: BUILD] ^type-row",
  );
  lines.push("- [ ] #task Reply [[mail/2026/261107_lease_renewal|✉️ Lease renewal · Ada]] ^mail-thread");
  let chips = 0;
  while (lines.length < DAILY_LINES - 60) {
    const n = lines.length;
    const kind = n % 20;
    if ((kind === 0 || kind === 1) && chips < 200) {
      lines.push(`- [ ] #task Task ${n} with \`copy: payload-${n}\` and notes ^task-${n}`);
      chips += 1;
    } else if (kind === 2) {
      lines.push(`- [ ] #task Task ${n} [type:: BUILD] [scheduled:: 2026-11-30] [dependsOn:: ^task-${n - 1}] ^task-${n}`);
    } else if (kind === 3) {
      lines.push(`- [?] #task Waiting ${n} [scheduled:: 2026-12-01] ^task-${n}`);
    } else if (kind === 4) {
      lines.push(`- [ ] #task Read [[Note ${n % 50}]] and summarize **point ${n}** ^task-${n}`);
    } else {
      lines.push(`Prose line ${n} with [[Link ${n % 25}]] and enough words to resemble a real note body.`);
    }
  }
  while (lines.length < DAILY_LINES) {
    lines.push(`Prose filler ${lines.length} with [[Link]] and plain words.`);
  }
  return { lines: lines.slice(0, DAILY_LINES), chips };
}

function buildBankLines() {
  const lines = ["---", "bank: checking", "---", "", "# 2026-11", "", "## 2026-11-01"];
  for (let i = 0; i < 120; i += 1) {
    lines.push(`- [ ] $${(61.2 + i).toFixed(2)} ShopRite [cat:: groceries] ^b-${i}`);
  }
  return lines;
}

// Timed Pomodoro ledger rows and a `## Gaps` section for the expanded daily
// fixture. The seeded stats report is the day Bob computes from these rows:
// a covered pin, a noted gap with a child bullet, a needs-note bullet, and an
// unnoted gap that renders a ghost row.
const GAP_FIXTURE_DAY = "2026-11-30";
const GAP_TIMED_LEDGER_ROWS = [
  "- [x] (**0600-0625** [t:: 25m]) \u2014 FOCUS",
  "- [x] (**0700-0725** [t:: 25m]) \u2014 FOCUS",
  "- [x] (**0730-0755** [t:: 25m]) \u2014 WRITING",
  "- [x] (**0830-0855** [t:: 25m]) \u2014 DECKS",
  "- [x] (**0930-0955** [t:: 25m]) \u2014 ADMIN",
];
const GAP_SECTION_LINES = [
  "## Gaps",
  "- **0710** standup notes",
  "- **0755** coffee and email",
  "\t- inbox zero attempt",
  "- **0855**",
  "",
];

function gapFixtureReport() {
  const session = (start, end, name) => ({ kind: "session", start, end, minutes: 25, name });
  return {
    day_spans: [{
      version: 1,
      date: GAP_FIXTURE_DAY,
      state: "closed",
      quality: "ok",
      as_of: `${GAP_FIXTURE_DAY}T09:55:00`,
      span: { start: "06:00", end: "09:55", minutes: 235 },
      display: { span: "3h 55m", tracked: "2h 5m", gaps: "1h 50m", coverage: "53%", summary: "53% tracked" },
      segments: [
        session("06:00", "06:25", "FOCUS"),
        { kind: "gap", start: "06:25", end: "07:00", minutes: 35 },
        session("07:00", "07:25", "FOCUS"),
        { kind: "gap", start: "07:25", end: "07:30", minutes: 5 },
        session("07:30", "07:55", "WRITING"),
        {
          kind: "gap",
          start: "07:55",
          end: "08:30",
          minutes: 35,
          notes: [{ at: "07:55", text: "coffee and email", line: null, start: "07:55", end: "08:30", minutes: 35 }],
        },
        session("08:30", "08:55", "DECKS"),
        { kind: "gap", start: "08:55", end: "09:30", minutes: 35 },
        session("09:30", "09:55", "ADMIN"),
      ],
      gap_notes: {
        noted: 1,
        noteworthy: 3,
        noted_minutes: 35,
        threshold_minutes: 15,
        empty_count: 1,
        empty: [{ at: "0855", line: null, start: "08:55", end: "09:30", minutes: 35 }],
        covered: [{
          at: "07:10",
          text: "standup notes",
          line: null,
          session: { name: "FOCUS", start: "07:00", end: "07:25", line: null },
        }],
        display: { summary: "\u25CB 1 of 3 noted \u00B7 35m of 1h 45m" },
      },
    }],
  };
}

// Seed the Day Strip stats cache the way a finished fetch does, under the
// request key the Gaps painter resolves for the fixture day.
function seedGapFixtureStats(ledger) {
  const report = gapFixtureReport();
  const first = ledger.gapSectionStatsRequestForDay(GAP_FIXTURE_DAY);
  assert.ok(first && first.key, "the Gaps painter resolves a stats request for the fixture day");
  ledger.statsCacheSet(first.key, report);
  const settled = ledger.gapSectionStatsRequestForDay(GAP_FIXTURE_DAY);
  if (settled.key && settled.key !== first.key) ledger.statsCacheSet(settled.key, report);
}

function expandedDailyLines() {
  const { lines } = buildDailyLines();
  const dailyLines = lines.slice();
  const pomodoros = dailyLines.indexOf("## Pomodoros");
  assert.notEqual(pomodoros, -1, "daily fixture has its Pomodoros section");
  dailyLines.splice(pomodoros + 1, 0, ...GAP_TIMED_LEDGER_ROWS);
  const tasksSection = dailyLines.indexOf("## Tasks");
  assert.notEqual(tasksSection, -1, "daily fixture has its normal task section");
  dailyLines.splice(tasksSection, 0,
    "- [ ] () \u2014 WRITE",
    "\t- [[#^woken-target]]",
    "",
    ...GAP_SECTION_LINES,
  );
  dailyLines.push(
    "",
    "- [ ] #task Woken link owner [[#^woken-target]] ^woken-owner",
    "- [*] #task Woken target [type:: BUILD] [root:: bob] ^woken-target",
    "",
    "## Snoozed",
    "- ~~**0930** [[#^woken-target]]~~ \u00B7 woke 09:32",
  );
  return dailyLines;
}

function sourceSha() {
  try {
    return require("node:child_process")
      .execSync("git rev-parse HEAD", {
        encoding: "utf8",
        cwd: require("node:path").resolve(__dirname, ".."),
        stdio: ["ignore", "pipe", "ignore"],
      })
      .trim();
  } catch (error) {
    // Scratch copies for cross-host calibration carry no .git directory.
    return process.env.EDITOR_GATE_SOURCE_SHA || "unknown";
  }
}

function makeDoc(lines) {
  return Text.of(lines);
}

function lineOffset(lines, lineIndex) {
  let offset = 0;
  for (let i = 0; i < lineIndex; i += 1) offset += lines[i].length + 1;
  return offset;
}

// Obsidian keeps one editor-info value per open file, so a transaction that
// does not switch files compares equal on that field.
const editorInfoByPath = new Map();
function editorInfoFor(path) {
  if (!editorInfoByPath.has(path)) editorInfoByPath.set(path, { file: { path } });
  return editorInfoByPath.get(path);
}

function stateFor(doc, { live = true, path = "2026/20261130.md", cursor = 0, selectionRanges = null, codeSpans = [] } = {}) {
  const range = { from: cursor, to: cursor, head: cursor, anchor: cursor };
  const ranges = Array.isArray(selectionRanges) ? selectionRanges : [range];
  return {
    doc,
    _codeSpans: codeSpans,
    field(field) {
      if (field === editorLivePreviewField) return live;
      if (field === editorInfoField) return editorInfoFor(path);
      throw new Error("Unknown state field");
    },
    selection: { ranges, main: ranges[0] || range },
  };
}

function makeView(lines, { fromLine = VISIBLE_FROM_LINE, toLine = VISIBLE_TO_LINE, path = "2026/20261130.md" } = {}) {
  const doc = makeDoc(lines);
  const from = lineOffset(lines, fromLine);
  const lastLine = lines[toLine] || "";
  const to = lineOffset(lines, toLine) + lastLine.length;
  return {
    state: stateFor(doc, { path }),
    _lines: lines.slice(),
    _typingLine: Math.min(Math.max(4, fromLine + 20), lines.length - 1),
    _typingToggle: false,
    _typingAt: null,
    _cursorFar: false,
    _cursorStep: 0,
    visibleRanges: [{ from, to }],
    dom: { addEventListener() {}, removeEventListener() {} },
    dispatch() {},
  };
}

test("shared document facts normalize disjoint ranges and scan each source line once", () => {
  const { helpers } = LedgerToolsPlugin;
  const lines = [
    "one [[first]]",
    "two - [ ] #task [priority:: high]",
    "three prose",
    "four [type:: BUILD] [[last]]",
    "five EOF",
  ];
  const doc = makeDoc(lines);
  const line2 = doc.line(2);
  const line3 = doc.line(3);
  const line4 = doc.line(4);
  const viewA = {
    state: stateFor(doc, { path: "a.md" }),
    visibleRanges: [
      { from: 0, to: line2.to },
      { from: 0, to: line2.to },
      { from: line4.from, to: doc.length },
    ],
  };
  const viewB = {
    state: stateFor(doc, { path: "b.md" }),
    visibleRanges: [{ from: line2.from, to: line3.to }],
  };
  const update = {};
  helpers.editorFactsTestCountersReset();
  const spans = helpers.editorVisibleLineSpans(doc, viewA.visibleRanges);
  assert.deepEqual(spans.map(({ fromLine, toLine }) => [fromLine, toLine]), [[1, 2], [4, 5]]);
  const factsA = helpers.editorVisibleLineFacts(viewA, update);
  const factsASecondProvider = helpers.editorVisibleLineFacts(viewA, update);
  const factsB = helpers.editorVisibleLineFacts(viewB, update);
  assert.deepEqual(factsA.lineNumbers, [1, 2, 4, 5]);
  assert.deepEqual(factsB.lineNumbers, [2, 3]);
  assert.equal(factsA.getLine(2), factsASecondProvider.getLine(2), "providers on one view/update share common line scans");
  assert.equal(factsA.getLine(2), factsB.getLine(2), "two views share immutable source facts");
  assert.equal(factsA.getLine(2).taskCheckboxes.length, 1);
  assert.equal(factsA.getLine(2).inlineFieldMarkers.length, 1);
  assert.equal(factsA.getLine(4).wikiLinks.length, 1);
  assert.deepEqual(helpers.editorFactsTestCountersSnapshot(), {
    fullTextMaterializations: 0,
    commonLineScans: 5,
    providerEvaluations: 3,
    unaffectedDecorationReuses: 0,
  });
  const sharedLines = helpers.editorDocumentFacts(doc).lines();
  assert.deepEqual(sharedLines, lines);
  assert.equal(helpers.editorDocumentFacts(doc).lines(), sharedLines, "document line text is materialized once");
  const structureDoc = makeDoc([
    "- [ ] #task Owner ^owner",
    "  plain indented row",
    "    - [ ] child",
    "  - [ ] sibling ^sibling",
    "      - grandchild",
  ]);
  const structure = helpers.editorDocumentFacts(structureDoc);
  assert.equal(structure.listItemParent(3).number, 1);
  assert.equal(structure.listItemParent(5).number, 4);
  assert.equal(structure.previousIndentedLine(3).number, 2);

  const oldState = stateFor(doc, {
    selectionRanges: [
      { from: doc.line(1).from + 1, to: line2.to },
      { from: line4.from, to: line4.from },
    ],
  });
  const newState = stateFor(doc, {
    selectionRanges: [{ from: doc.line(5).from, to: doc.length }],
  });
  const selectionUpdate = {
    docChanged: false,
    changes: ChangeSet.of([], doc.length),
    startState: oldState,
    state: newState,
  };
  assert.deepEqual(helpers.editorSelectionDirtyLineNumbers(selectionUpdate), [1, 2, 4, 5]);
  assert.equal(helpers.editorDocumentFacts(doc).text(), doc.toString());
  assert.equal(helpers.editorDocumentFacts(doc).text(), doc.toString());
  assert.equal(helpers.editorFactsTestCountersSnapshot().fullTextMaterializations, 1);
});

test("CodeMirror ChangeSets map and replace real decoration ranges", () => {
  const { helpers } = LedgerToolsPlugin;
  class TestWidget extends RealWidgetType {}
  const oldDoc = Text.of([
    "first [priority:: high]",
    "second [priority:: low]",
    "tail",
  ]);
  const first = RealDecoration.replace({ widget: new TestWidget() });
  const second = RealDecoration.replace({ widget: new TestWidget() });
  const oldLine1 = oldDoc.line(1);
  const oldLine2 = oldDoc.line(2);
  const oldSet = RealDecoration.set([
    first.range(oldLine1.from + 6, oldLine1.to),
    second.range(oldLine2.from + 7, oldLine2.to),
  ], true);
  const batched = ChangeSet.of([
    { from: 0, to: 0, insert: "header\n" },
    { from: oldDoc.line(3).from, to: oldDoc.line(3).from + 1, insert: "T" },
  ], oldDoc.length);
  const newDoc = batched.apply(oldDoc);
  const mapped = helpers.mapAndReplaceEditorDecorations(oldSet, batched, [], []);
  const mappedRows = [];
  mapped.between(0, newDoc.length, (from, to, value) => {
    mappedRows.push({ line: newDoc.lineAt(from).number, from, to, value });
  });
  assert.deepEqual(mappedRows.map((entry) => entry.line), [2, 3]);
  assert.equal(mappedRows[0].value, first);
  assert.equal(mappedRows[1].value, second);

  const replacementLine = newDoc.line(2);
  const replacement = RealDecoration.replace({ widget: new TestWidget() });
  const replacementSpans = helpers.editorLineSpansForNumbers(newDoc, [2]);
  const replaced = helpers.mapAndReplaceEditorDecorations(mapped, null, replacementSpans, [
    replacement.range(replacementLine.from + 6, replacementLine.to),
  ]);
  const result = [];
  replaced.between(0, newDoc.length, (from, to, value) => {
    result.push({ line: newDoc.lineAt(from).number, value });
  });
  assert.deepEqual(result.map((entry) => entry.line), [2, 3]);
  assert.equal(result[0].value, replacement);
  assert.equal(result[1].value, second, "replacement keeps the unaffected decoration object");

  const additionsSet = RealDecoration.set([
    RealDecoration.replace({ widget: new TestWidget() }).range(replacementLine.from + 6, replacementLine.to),
  ], true);
  const merged = helpers.editorMapAndReplaceDecorationSet(mapped, null, replacementSpans, additionsSet, newDoc.length);
  assert.ok(Array.isArray(merged.adds), "the editor decoration merge helper produces a sorted CodeMirror range set");
  assert.equal(merged.adds.length, 2);
  assert.equal(merged.adds[1].value, second, "selection-like replacement preserves the unaffected decoration object");

  const undone = batched.invert(oldDoc);
  const restoredDoc = undone.apply(newDoc);
  assert.equal(restoredDoc.toString(), oldDoc.toString());
  const restored = helpers.mapAndReplaceEditorDecorations(mapped, undone, [], []);
  const restoredLines = [];
  restored.between(0, restoredDoc.length, (from) => restoredLines.push(restoredDoc.lineAt(from).number));
  assert.deepEqual(restoredLines, [1, 2], "undo maps decorations back through real ChangeSet semantics");
});

test("dependency and relation chip providers share line facts and replace only selected rows", () => {
  const lines = [
    "- [ ] #task Owner ^owner",
    "  - ⛓️ **DEPENDS ON:** [[#^target]]",
    "  - 🧱 **BLOCKS:** [[#^target]]",
    "  - 🪢 **LINKS:** [[#^target]]",
    "- [ ] #task Other ^other",
    "  - ⛓️ **DEPENDS ON:** [[#^target]]",
  ];
  const doc = makeDoc(lines);
  const ledger = new LedgerToolsPlugin(fakeApp());
  ledger.dependencyChipsEnabled = true;
  ledger.dependencyChipModelForLine = ({ text }) => ({ chips: [{ text }], label: text });
  ledger.dependencyTasksIndex = () => new Map([[
    "2026/20261130.md\u0000owner",
    { path: "2026/20261130.md", blockId: "owner", title: "Owner", frozen: false },
  ]]);
  ledger.blocksChipModelForLine = ({ text }) => ({ chips: [{ text }], frozen: false });
  ledger.relationChipModelForLine = ({ text }) => ({ chips: [{ text }], direction: "outgoing" });
  const factories = [
    ["dependency", "createDependencyChipExtension"],
    ["blocks", "createBlocksChipExtension"],
    ["relation", "createRelationChipExtension"],
  ];
  const plugins = factories.map(([label, factory]) => {
    const extension = ledger[factory]();
    assert.ok(extension && extension._syntheticViewPlugin, `${factory} is a production ViewPlugin`);
    return { label, extension };
  });
  const makeLineView = (state) => ({
    state,
    visibleRanges: [{ from: 0, to: doc.length }],
    dom: { addEventListener() {}, removeEventListener() {} },
    dispatch() {},
  });
  const viewA = makeLineView(stateFor(doc, { path: "2026/20261130.md" }));
  const viewB = makeLineView(stateFor(doc, { path: "2026/20261130.md" }));
  const helpers = LedgerToolsPlugin.helpers;
  helpers.editorFactsTestCountersReset();
  const instancesA = plugins.map(({ extension }) => new extension.cls(viewA));
  const instancesB = plugins.map(({ extension }) => new extension.cls(viewB));
  const initialSizes = instancesA.map((instance) => decorationSize(instance.decorations));
  assert.deepEqual(initialSizes, [2, 1, 1], `fixture must retain visible dependency/block/relation output: ${initialSizes}`);
  const independentB = instancesB.map((instance) => instance.decorations);
  const scanned = helpers.editorFactsTestCountersSnapshot();
  assert.equal(scanned.commonLineScans, lines.length, "all three providers share one source scan across two views");
  assert.equal(scanned.fullTextMaterializations, 0, "visible chip scans do not stringify the document");

  const oldState = viewA.state;
  const nextState = stateFor(doc, {
    path: "2026/20261130.md",
    selectionRanges: [
      { from: doc.line(2).from + 8, to: doc.line(2).from + 15 },
      { from: doc.line(3).from + 8, to: doc.line(3).from + 15 },
    ],
  });
  viewA.state = nextState;
  const selectionUpdate = {
    docChanged: false,
    viewportChanged: false,
    selectionSet: true,
    view: viewA,
    state: nextState,
    startState: oldState,
    changes: ChangeSet.of([], doc.length),
    transactions: [],
  };
  instancesA.forEach((instance) => instance.update(selectionUpdate));
  assert.deepEqual(instancesA.map((instance) => decorationSize(instance.decorations)), [1, 0, 1]);
  assert.ok(helpers.editorFactsTestCountersSnapshot().unaffectedDecorationReuses > 0, "selection refresh retains decorations on unaffected lines");
  assert.deepEqual(instancesB.map((instance) => instance.decorations), independentB, "a second view keeps its own decorations and selection state");
});

// ---------------------------------------------------------------------------
// Production extension workload.
// ---------------------------------------------------------------------------

const HISTORICAL_HOTSPOTS = [
  "createBlockMarkExtension",
  "createTaskReqMarkExtension",
  "createTaskDrawerMarkExtension",
  "createTaskAnatomyMarkExtension",
  "createBankMarkExtension",
  "createLedgerTypeMarkExtension",
  "createMailLinkMarksExtension",
  "createGmailOpenHintExtension",
  "createPomodoroThemeChipExtension",
  "createCalendarEventExtension",
  "createEventLinkTimesExtension",
];
const LEGACY_TIMED_EXCLUSIONS = new Set([
  "createTaskDrawerMarkExtension",
  "createTaskAnatomyMarkExtension",
]);
const LEGACY_TIMED_HOTSPOTS = HISTORICAL_HOTSPOTS.filter((name) => !LEGACY_TIMED_EXCLUSIONS.has(name));

const EXPANDED_HOTSPOTS = [
  "createFreshnessMarkExtension",
  "createTaskTagMarkExtension",
  "createPriorityMarkExtension",
  "createDateMarkExtension",
  "createTaskThemeMarkExtension",
  "createRootMarkExtension",
  "createProgressMarkExtension",
  "createUnblockedGlyphExtension",
  "createTodayMarkExtension",
  "createSnoozeMarkExtension",
  "createSnoozeRowPaintExtension",
  "createSnoozeWokenPillExtension",
  "createTaskLinkMarkExtension",
  "createTaskLinkAgentMarkExtension",
  "createOffClockLinkChipsExtension",
  "createFreesMarksExtension",
  "createKeepMovingMarksExtension",
  "createDependencyChipExtension",
  "createBlocksChipExtension",
  "createRelationChipExtension",
  "createNoReplyPillExtension",
  "createAgentChipsExtension",
  // Reads each visible line for the REVIEW lane's answer, which it remembers.
  "createReviewRowsExtension",
  // Ends at one text check per document version in a note without a TODO; the
  // fast-path test below pins that.
  "createTaskTodoMarkExtension",
  // The same for a note without an answer; pinned by the same test.
  "createAnsweredPillExtension",
  // Checks visible rows for a block link and reads the ring's document model
  // only when there is one. It also tells the count store about every edit.
  "createTaskTodoLinkExtension",
  // Rebuilds on a document change only, and stops at once while no relation
  // label holds an agent.
  "createAgentWaitMarksExtension",
  "createPomodoroHomeChipExtension",
  // Registered by setupBlockMarks in both workloads (timed before it was named).
  "createBlockMarkFoldExtension",
  // The Gaps painter registers its ghost-row StateField beside the row-paint
  // ViewPlugin; both run on every daily-note transaction and are timed.
  "createGapSectionPaintExtension",
  // Heading, catalog, and header renderers rebuild on every document and
  // viewport change in any note, returning early unless the note is theirs.
  "createNoteReadyHeadingExtension",
  "createNotebookCatalogExtension",
  "createAlbumCatalogExtension",
  "createProjectsCatalogExtension",
  "createAreasCatalogExtension",
  "createAlbumRecordsExtension",
  "createNotebookHeaderExtension",
  "createSubscriptionHeaderExtension",
];

// Card hosts registered by their setup methods rather than a factory. The
// shared property-card host rebuilds them on every document and viewport
// change in any note; each adapter returns early unless the note is its kind.
const EXPANDED_HOST_HOTSPOTS = [
  "setupBankSetup:ViewPlugin",
  "setupAlbumHeader:ViewPlugin",
  "setupHomeCard:ViewPlugin",
  "setupProseNoteCard:ViewPlugin",
  "setupRecordSheet:ViewPlugin",
  "setupIntentionCard:ViewPlugin",
  "setupNotebookCard:ViewPlugin",
  "setupRootCard:ViewPlugin",
  "setupRefNoteCard:ViewPlugin",
  "setupTrackCard:ViewPlugin",
  "setupCabinetHostCatalogs:StateField",
];

// Expanded ceilings use max run-best × 1.25, rounded up to 0.5 ms, over twelve
// accepted unchanged-tree runs under one-minute load 5: six on athena (Node
// 22.14.0) and six on apollo (three each on Node 22.14.0 and 24.15.0), recorded
// in docs/develop/editor-performance.md. Apollo on Node 22.14.0 sets every
// maximum, so athena runs with roughly 2× headroom.
const EXPANDED_BUDGETS_MS = Object.freeze({
  typing: 73,
  cursorAndScroll: 54,
  selection: 3.5,
  viewport: 55,
});

const ALL_HOTSPOTS = [...HISTORICAL_HOTSPOTS, ...EXPANDED_HOTSPOTS];
const HOTSPOT_LABELS = new Set([...ALL_HOTSPOTS, ...EXPANDED_HOST_HOTSPOTS].map((name) => `ledger:${name}`));

// bob-chips ViewPlugin classes; the workload times every one it registers.
const CHIPS_HOTSPOTS = ["PainterClass", "PluginClass"];

// Production editor extensions the CPU gate deliberately does not time,
// keyed `plugin:createXExtension` for factory output (or anything registered
// in the same call), otherwise `plugin:<registering setup method or onload>:
// <kind>`; bob-chips ViewPlugins are keyed by class. Values are production
// registration counts, so adding or removing a registration under an exempt
// identity fails the coverage guard as well. None of these builds editor
// decorations on a document, viewport, or selection update.
const UNMEASURED_EDITOR_EXTENSIONS = Object.freeze({
  // Update listeners: task-settle intent (selection only), daily-location
  // capture, freshness-footer context, relation-overlay refresh scheduling,
  // and the property-card title-slot rescue. The title-slot listener is
  // still invoked by both timed workloads through its production helper.
  "ledger:onload:updateListener": 5,
  // Task-settle blur handler: runs on editor blur, not per update.
  "ledger:onload:domEvents": 1,
  // Tab snippet expansion and the bank Enter keymap run only on their keys.
  "ledger:onload:keymap": 1,
  "ledger:setupBankActions:keymap": 1,
  // Track Card edit-burst sync: a cached per-view species check returns at
  // once for every editor that is not showing a track page.
  "ledger:setupTrackCardUx:updateListener": 1,
  // Copy-chip source flash: maps an effect-armed mark through edits and
  // builds nothing until a chip click arms it.
  "chips:StateField": 1,
});

// Instance-shaped adapter so timed StateFields run through the same dispatch
// loops as ViewPlugins: create on construction, update once per transaction.
function stateFieldUnderTest(spec) {
  return class StateFieldUnderTest {
    constructor(view) {
      this.decorations = spec.create(view.state);
    }

    update(update) {
      for (const transaction of update.transactions || []) {
        this.decorations = spec.update(this.decorations, transaction);
      }
    }
  };
}

function fakeApp() {
  return {
    vault: {
      getMarkdownFiles: () => [],
      getAbstractFileByPath: () => null,
      cachedRead: async () => null,
      on: () => ({}),
    },
    metadataCache: {
      getFileCache: () => ({ frontmatter: {
        type: "[[mail]]",
        gmail_url: "https://mail.google.com/mail/u/0/#all/thread",
        gmail_thread_id: "thread-ada",
        who: "Ada",
        turn: "yours",
        turnSince: "2026-11-30T09:00:00",
      } }),
      getFirstLinkpathDest: () => ({ path: "mail/2026/261107_lease_renewal.md" }),
      on: () => ({}),
    },
    workspace: { on: () => ({}), onLayoutReady: () => {}, getLeavesOfType: () => [], trigger: () => {} },
    plugins: { plugins: {
      "obsidian-tasks-plugin": { getTasks: () => [] },
      "bob-mail": { mailGmailOpenKeymap: 1 },
    } },
  };
}

function extensionKind(extension) {
  if (extension._syntheticViewPlugin) return "ViewPlugin";
  if (extension._syntheticStateField) return "StateField";
  if (extension._syntheticUpdateListener) return "updateListener";
  if (extension._syntheticKeymap) return "keymap";
  if (extension._syntheticDomEvents) return "domEvents";
  return "other";
}

// Run production setup with every create*Extension factory and setup* entry
// point wrapped, so each registerEditorExtension call carries an identity:
// the factory that built the extension (or a factory registered in the same
// call), otherwise the innermost setup method (or `onload`) plus its kind.
// The wrappers only label specs; registration itself is unchanged.
function captureEditorRegistrations(plugin, pluginId, run) {
  const factoryLabels = new WeakMap();
  const names = new Set();
  for (let proto = Object.getPrototypeOf(plugin); proto && proto !== Object.prototype; proto = Object.getPrototypeOf(proto)) {
    for (const name of Object.getOwnPropertyNames(proto)) names.add(name);
  }
  const scopes = [];
  for (const name of names) {
    const original = plugin[name];
    if (typeof original !== "function") continue;
    if (/^create\w*Extension$/.test(name)) {
      plugin[name] = function productionFactoryLabel(...args) {
        const extension = original.apply(this, args);
        if (extension && typeof extension === "object") factoryLabels.set(extension, name);
        return extension;
      };
    } else if (/^setup\w*$/.test(name)) {
      plugin[name] = function productionSetupScope(...args) {
        scopes.push(name);
        try {
          return original.apply(this, args);
        } finally {
          scopes.pop();
        }
      };
    }
  }
  const calls = [];
  const register = plugin.registerEditorExtension;
  plugin.registerEditorExtension = function captureEditorRegistration(extension) {
    calls.push({ extension, scope: scopes[scopes.length - 1] || "onload" });
    return register.call(this, extension);
  };
  run();
  const registered = [];
  const flatten = (extension, factory, scope) => {
    if (Array.isArray(extension)) {
      // The Gaps ghost-row StateField rides beside its ViewPlugin's output.
      const family = extension.map((entry) => factoryLabels.get(entry)).find(Boolean);
      for (const entry of extension) flatten(entry, factoryLabels.get(entry) || family || factory, scope);
      return;
    }
    if (!extension || typeof extension !== "object") return;
    const label = factory ? `${pluginId}:${factory}` : `${pluginId}:${scope}:${extensionKind(extension)}`;
    registered.push({ label, extension });
  };
  for (const { extension, scope } of calls) flatten(extension, factoryLabels.get(extension), scope);
  return registered;
}

function buildWorkload(dailyLines, bankLines, { includeExpanded = false } = {}) {
  const ledger = new LedgerToolsPlugin(fakeApp());
  ledger.blockMarksEnabled = true;
  ledger.blockMarkEditorViews = new Set();
  ledger.blockMarkTooltipBindings = new Map();
  ledger.blockMarkResumeDocuments = new WeakSet();
  ledger.blockMarkResumeWindows = new WeakSet();
  ledger.registerDomEvent = () => {};
  if (includeExpanded) {
    ledger.snoozeMarksEnabled = true;
    ledger.taskLinkMarksEnabled = true;
    ledger.freesMarksEnabled = true;
    ledger.dependencyChipsEnabled = true;
  }

  // The legacy workload calls the production entry points of its historical
  // hotspots; the expanded workload runs the production onload, so it times
  // every editor extension production registers except the exemptions.
  const registered = captureEditorRegistrations(ledger, "ledger", includeExpanded
    ? () => ledger.onload()
    : () => {
      ledger.setupTaskReqMarks();
      ledger.setupTaskDrawerMarks();
      ledger.setupTaskAnatomyMarks();
      ledger.setupLedgerTypeMarks();
      ledger.setupBlockMarks();
      ledger.setupMailLinkMarks();
      ledger.setupGmailOpenHint();
      ledger.setupBankMarks();
      ledger.setupPomodoroThemeChips();
      ledger.setupGcalEvents();
    });
  ledger.taskTagMarksEnabled = true;
  ledger.taskReqMarksEnabled = true;
  ledger.taskDrawerMarksActive = true;
  ledger.taskDrawerMarksEnabled = true;
  ledger.taskAnatomyMarksActive = true;
  ledger.taskAnatomyMarksEnabled = true;
  ledger.bankMarksSessionEnabled = true;
  ledger.bankMarksConfigLastEnabled = true;
  ledger.pomodoroThemeColorsEnabled = true;
  ledger.eventLinkTimesEnabled = true;
  ledger.calendarEventPaintingEnabled = true;
  ledger.pomodoroThemeTodayPath = () => "2026/20261130.md";
  ledger.taskTypeSources = () => ({ vocab: ["BUILD", "FIX", "FOCUS"], exempt: ["PLAN"], inventory: [] });
  if (includeExpanded) {
    ledger.snoozeMarksEnabled = true;
    ledger.taskLinkMarksEnabled = true;
    ledger.freesMarksEnabled = true;
    ledger.dependencyChipsEnabled = true;
    seedGapFixtureStats(ledger);
  }

  // Exact production registration expression from lifecycle setupEditorExtensions().
  const titleSlotExtension = LedgerToolsPlugin.helpers.propertyCardTitleSlotEditorExtension();
  ledger.registerEditorExtension(titleSlotExtension);
  registered.push({ label: "ledger:updateListener:titleSlot", extension: titleSlotExtension });
  assert.ok(titleSlotExtension._syntheticUpdateListener, "title-slot extension must be an updateListener");
  const updateListeners = [{ label: "ledger:updateListener:titleSlot", listener: titleSlotExtension.listener }];

  const viewPlugins = registered
    .filter(({ label, extension }) => extension && (
      (extension._syntheticViewPlugin && typeof extension.cls === "function")
      || (extension._syntheticStateField && HOTSPOT_LABELS.has(label))
    ))
    .map(({ label, extension }) => ({
      label,
      cls: extension._syntheticStateField ? stateFieldUnderTest(extension.spec) : extension.cls,
    }));
  // Keep the original timed composition available as the legacy comparison.
  // It is finalized only after bob-chips settles, as it was before the editor
  // hot-path phases. The expanded acceptance test measures every provider,
  // including drawer and anatomy.
  const timedViewPlugins = [];

  // bob-chips Live Preview via its production onload registration path.
  const chips = new ChipsPlugin(fakeApp());
  chips.copyChipEditorViews = new Set();
  const chipsReady = chips.onload();
  let chipsSettled = false;
  const settleChips = () =>
    Promise.resolve(chipsReady).then(() => {
      if (chipsSettled) return;
      assert.ok(
        Array.isArray(chips.extensions) && chips.extensions.length > 0,
        "bob-chips must register editor extensions",
      );
      const chipsViews = chips.extensions.filter((entry) => entry && entry._syntheticViewPlugin);
      assert.ok(chipsViews.length > 0, "bob-chips must register its Live Preview ViewPlugin");
      chipsViews.forEach((extension, index) => {
        const clsName = (extension.cls && extension.cls.name) || `view${index}`;
        // onload registers command-hint painting before the Live Preview view.
        const label = index === chipsViews.length - 1 ? "chips:livePreview" : `chips:${clsName}`;
        viewPlugins.push({ label, cls: extension.cls });
        registered.push({ label, extension });
      });
      timedViewPlugins.push(...viewPlugins.filter((entry) => (
        entry.label !== "ledger:createTaskDrawerMarkExtension"
        && entry.label !== "ledger:createTaskAnatomyMarkExtension"
      )));
      chipsSettled = true;
    });

  return { ledger, chips, registered, viewPlugins, timedViewPlugins, updateListeners, settleChips };
}

test("expanded editor workload registers and paints migrated renderer families", async () => {
  const dailyLines = expandedDailyLines();
  const bankLines = buildBankLines();
  const workload = buildWorkload(dailyLines, bankLines, { includeExpanded: true });
  await workload.settleChips();

  const helpers = LedgerToolsPlugin.helpers;
  helpers.editorFactsTestCountersReset();
  const view = makeView(dailyLines);
  const instances = instantiateAll(workload.viewPlugins, view);
  const update = {
    docChanged: true,
    viewportChanged: false,
    selectionSet: false,
    view,
    state: view.state,
    startState: view.state,
    transactions: [],
  };
  for (const entry of instances) {
    entry.instance.update(update);
    entry.updateCalls += 1;
  }
  for (const { listener } of workload.updateListeners) listener(update);
  const initialCounters = helpers.editorFactsTestCountersSnapshot();
  assert.ok(initialCounters.commonLineScans <= dailyLines.length,
    `expanded providers reuse a bounded visible-line scan (${JSON.stringify(initialCounters)})`);

  const coverage = instances.map((entry) => ({
    label: entry.label,
    decorations: decorationSize(entry.instance.decorations),
    updates: entry.updateCalls,
  }));
  const byFactory = (name) => coverage
    .filter((entry) => entry.label === `ledger:${name}`)
    .reduce((sum, entry) => sum + entry.decorations, 0);
  const missing = EXPANDED_HOTSPOTS.filter((name) => (
    !coverage.some((entry) => entry.label === `ledger:${name}` && entry.updates > 0)
  ));
  assert.deepEqual(missing, [], `expanded production setup must register and update every migrated provider: ${JSON.stringify(coverage)}`);
  assert.ok(byFactory("createTaskTagMarkExtension") > 0, "task-mark output is present");
  assert.ok(byFactory("createTaskThemeMarkExtension") > 0, "task-theme output is present");
  assert.ok(byFactory("createSnoozeWokenPillExtension") > 0, "wake-history output is present");
  assert.ok(byFactory("createDependencyChipExtension") > 0, "dependency output is present");
  assert.ok(byFactory("createPomodoroHomeChipExtension") > 0, "Pomodoro-home output is present");
  const paintedLabels = new Set(coverage.filter((entry) => entry.decorations > 0).map((entry) => entry.label));
  const paintedFamilies = [
    ["daily-context", ["ledger:createCalendarEventExtension", "ledger:createEventLinkTimesExtension", "ledger:createPomodoroHomeChipExtension"]],
    ["task-structure", ["ledger:createTaskReqMarkExtension", "ledger:createTaskDrawerMarkExtension", "ledger:createTaskAnatomyMarkExtension"]],
    ["task-marks", ["ledger:createTaskTagMarkExtension", "ledger:createDateMarkExtension", "ledger:createRootMarkExtension", "ledger:createTaskThemeMarkExtension", "ledger:createSnoozeWokenPillExtension"]],
    ["link-marks", ["ledger:createDependencyChipExtension"]],
    ["bob-chips", ["chips:livePreview"]],
  ];
  for (const [family, providers] of paintedFamilies) {
    assert.ok(
      providers.some((provider) => paintedLabels.has(provider)),
      `${family} has identified production output (${JSON.stringify(coverage)})`,
    );
  }
  const totalDecorations = coverage.reduce((sum, entry) => sum + entry.decorations, 0);
  assert.ok(totalDecorations > 0, "expanded workload produces editor output");
  assert.deepEqual(
    coverage.filter((entry) => entry.label.startsWith("ledger:") && !HOTSPOT_LABELS.has(entry.label)).map((entry) => entry.label),
    [],
    "every timed ledger-tools provider is a named hotspot",
  );

  // The Gaps painter and its ghost StateField paint the seeded day, and the
  // painter views are tracked in the Set its freshness readers walk.
  const gapEntries = instances.filter((entry) => entry.label === "ledger:createGapSectionPaintExtension");
  assert.equal(gapEntries.length, 2, "Gaps row paint and ghost rows are both timed");
  const gapAdds = gapEntries.flatMap((entry) => entry.instance.decorations.adds || []);
  for (const tone of ["noted", "covered", "needs-note"]) {
    assert.ok(gapAdds.some((range) => String(range.value.class || "").includes(`bob-gap-row--${tone}`)), `Gaps ${tone} row paint`);
  }
  assert.ok(gapAdds.some((range) => range.value.block === true), "Gaps ghost row for the unnoted gap");
  assert.ok(workload.ledger.gapSectionPaintViews instanceof Set, "Gaps painter views are tracked in a Set");
  assert.ok(
    gapEntries.some((entry) => workload.ledger.gapSectionPaintViews.has(entry.instance)),
    "the Gaps painter registers its view with the freshness tracker",
  );
  console.log(`[expanded-coverage] ${JSON.stringify({
    registeredAndUpdated: EXPANDED_HOTSPOTS,
    paintedProviders: coverage.filter((entry) => entry.decorations > 0).map(({ label, decorations }) => ({ label, decorations })),
    initialCounters,
  })}`);

  const fullTextBeforeMovement = initialCounters.fullTextMaterializations;
  const scansBeforeMovement = initialCounters.commonLineScans;
  const selectionIndependentFactories = new Set([
    "createBlockMarkExtension",
    "createEventLinkTimesExtension",
    "createProgressMarkExtension",
    "createUnblockedGlyphExtension",
    "createTodayMarkExtension",
    "createSnoozeMarkExtension",
    "createSnoozeRowPaintExtension",
    "createSnoozeWokenPillExtension",
    "createTaskLinkMarkExtension",
    "createTaskLinkAgentMarkExtension",
    "createAgentWaitMarksExtension",
    "createOffClockLinkChipsExtension",
    "createFreesMarksExtension",
    "createKeepMovingMarksExtension",
    "createPomodoroHomeChipExtension",
  ]);
  const retainedOnSelection = new Map(instances
    .filter((entry) => [...selectionIndependentFactories].some((name) => entry.label === `ledger:${name}`))
    .map((entry) => [entry.label, entry.instance.decorations]));
  dispatchSelection(instances, workload.updateListeners, view);
  const selectionCounters = helpers.editorFactsTestCountersSnapshot();
  assert.equal(selectionCounters.fullTextMaterializations, fullTextBeforeMovement, "pure selection does not materialize unchanged source");
  assert.equal(selectionCounters.commonLineScans, scansBeforeMovement, "pure selection reuses common line facts");
  for (const entry of instances) {
    if (retainedOnSelection.has(entry.label)) {
      assert.equal(entry.instance.decorations, retainedOnSelection.get(entry.label), `${entry.label} does not rebuild on pure selection`);
    }
  }

  view._cursorFar = false;
  dispatchViewport(instances, workload.updateListeners, view);
  const viewportCounters = helpers.editorFactsTestCountersSnapshot();
  assert.equal(viewportCounters.fullTextMaterializations, fullTextBeforeMovement, "viewport movement does not materialize unchanged source");
  assert.ok(viewportCounters.commonLineScans <= dailyLines.length,
    `viewport movement scans each source line at most once (${JSON.stringify(viewportCounters)})`);
  assert.ok(viewportCounters.unaffectedDecorationReuses > 0, "incremental updates retain unaffected decoration objects");
  console.log(`[expanded-update-counters] ${JSON.stringify({ selection: selectionCounters, viewport: viewportCounters })}`);

  const gapPlugins = workload.viewPlugins.filter((entry) => entry.label === "ledger:createGapSectionPaintExtension");
  helpers.gapSectionMemoCountersReset();
  const memoView = makeView(dailyLines);
  const memoInstances = instantiateAll(gapPlugins, memoView);
  const afterConstruct = helpers.gapSectionMemoCountersSnapshot();
  dispatchTyping(memoInstances, [], memoView);
  dispatchTyping(memoInstances, [], memoView);
  dispatchViewport(memoInstances, [], memoView);
  dispatchViewport(memoInstances, [], memoView);
  const afterMovement = helpers.gapSectionMemoCountersSnapshot();
  assert.equal(afterMovement.parses, afterConstruct.parses, "edits outside the Gaps section and viewport moves never reparse it");
  assert.ok(afterMovement.carried - afterConstruct.carried >= 2, "each edit outside the section carries the parse");
  assert.equal(afterMovement.ribbonBuilds, afterConstruct.ribbonBuilds, "the cached stats entry builds its ribbon once");

  const summarize = (samples) => {
    const sorted = samples.cpuSamples.map((sample) => sample / BATCH_OPS).sort((a, b) => a - b);
    return {
      min: sorted[0],
      best: sorted[0],
      median: sorted[Math.floor(sorted.length / 2)],
      p95: sorted[Math.min(sorted.length - 1, Math.ceil(0.95 * sorted.length) - 1)],
    };
  };
  const expandedViews = (lines, path = "2026/20261130.md", toLine = 199) => {
    const expandedView = makeView(lines, { toLine, path });
    return { view: expandedView, instances: instantiateAll(workload.viewPlugins, expandedView) };
  };

  const firstUseMsFor = (dispatch) => {
    const start = process.hrtime.bigint();
    const set = expandedViews(dailyLines);
    dispatch(set.instances, workload.updateListeners, set.view);
    return Number(process.hrtime.bigint() - start) / 1e6;
  };
  const firstUse = {
    typing: firstUseMsFor(dispatchTyping),
    selection: firstUseMsFor(dispatchSelection),
    viewport: firstUseMsFor(dispatchViewport),
    cursorAndScroll: firstUseMsFor(dispatchCursor),
  };

  const typingSets = [
    expandedViews(dailyLines),
    expandedViews(dailyLines),
    expandedViews(bankLines, "bank/2026-11.md", bankLines.length - 1),
  ];
  const typing = summarize(sampleCpuWork(() => () => {
    for (let index = 0; index < BATCH_OPS; index += 1) {
      const set = typingSets[index % typingSets.length];
      dispatchTyping(set.instances, workload.updateListeners, set.view);
    }
  }, { warmups: 3, samples: 7 }));

  const cursorSet = expandedViews(dailyLines);
  const cursor = summarize(sampleCpuWork(() => () => {
    for (let index = 0; index < BATCH_OPS; index += 1) {
      dispatchCursor(cursorSet.instances, workload.updateListeners, cursorSet.view);
    }
  }, { warmups: 3, samples: 7 }));

  const selectionSet = expandedViews(dailyLines);
  const selection = summarize(sampleCpuWork(() => () => {
    for (let index = 0; index < BATCH_OPS; index += 1) {
      dispatchSelection(selectionSet.instances, workload.updateListeners, selectionSet.view);
    }
  }, { warmups: 3, samples: 7 }));

  const viewportSet = expandedViews(dailyLines);
  const viewport = summarize(sampleCpuWork(() => () => {
    for (let index = 0; index < BATCH_OPS; index += 1) {
      dispatchViewport(viewportSet.instances, workload.updateListeners, viewportSet.view);
    }
  }, { warmups: 3, samples: 7 }));
  const format = (summary) => `${summary.min.toFixed(2)}/${summary.best.toFixed(2)}/${summary.median.toFixed(2)}/${summary.p95.toFixed(2)}`;
  const expandedResults = [
    ["typing", typing],
    ["cursor+scroll", cursor],
    ["selection", selection],
    ["viewport", viewport],
  ];
  // Log before asserting so a run over a ceiling still reports its samples.
  const sha = sourceSha();
  console.log(`[expanded-budgets] min/best/median/p95 ms per op; typing ${format(typing)}; cursor+scroll ${format(cursor)}; selection ${format(selection)}; viewport ${format(viewport)}; ceilings ms/op ${JSON.stringify(EXPANDED_BUDGETS_MS)}; first-use ms ${JSON.stringify(Object.fromEntries(Object.entries(firstUse).map(([name, value]) => [name, Number(value.toFixed(2))])))}; fixture ${dailyLines.length} daily + ${bankLines.length} bank lines; clock ${cpuClockSource()}; load ${os.loadavg().map((value) => value.toFixed(1)).join("/")} on ${os.cpus().length} CPUs; node ${process.version} host ${os.hostname()} sha ${sha}`);
  for (const [name, summary] of expandedResults) {
    const budgetName = name === "cursor+scroll" ? "cursorAndScroll" : name;
    assert.ok(
      summary.best <= EXPANDED_BUDGETS_MS[budgetName],
      `${name} expanded best ${summary.best.toFixed(2)} ms/op exceeds ${EXPANDED_BUDGETS_MS[budgetName]} ms/op`,
    );
  }

  // Gaps-section painter alone (row-paint ViewPlugin plus ghost StateField):
  // typing outside the section (memo carry), typing inside it (reparse),
  // cursor plus scroll, and viewport-only movement. Diagnostic, not budgeted.
  const gapSectionLine = dailyLines.indexOf("- **0755** coffee and email");
  assert.ok(gapSectionLine > VISIBLE_FROM_LINE && gapSectionLine < VISIBLE_TO_LINE, "the Gaps section is in the home viewport");
  const gapViews = (typingLine = null) => {
    const gapView = makeView(dailyLines);
    if (typingLine !== null) gapView._typingLine = typingLine;
    return { view: gapView, instances: instantiateAll(gapPlugins, gapView) };
  };
  const gapSample = (sets, dispatch) => summarize(sampleCpuWork(() => () => {
    for (let index = 0; index < BATCH_OPS; index += 1) {
      const set = sets[index % sets.length];
      dispatch(set.instances, [], set.view);
    }
  }, { warmups: 3, samples: 7 }));
  helpers.gapSectionMemoCountersReset();
  const gapSection = {
    typingOutside: gapSample([gapViews(), gapViews()], dispatchTyping),
    typingInside: gapSample([gapViews(gapSectionLine), gapViews(gapSectionLine)], dispatchTyping),
    cursorAndScroll: gapSample([gapViews()], dispatchCursor),
    viewport: gapSample([gapViews()], dispatchViewport),
  };
  const gapFormat = (summary) => `${summary.min.toFixed(3)}/${summary.median.toFixed(3)}/${summary.p95.toFixed(3)}`;
  console.log(`[gap-section] min/median/p95 ms per op; typing outside ${gapFormat(gapSection.typingOutside)}; typing inside ${gapFormat(gapSection.typingInside)}; cursor+scroll ${gapFormat(gapSection.cursorAndScroll)}; viewport ${gapFormat(gapSection.viewport)}; memo ${JSON.stringify(helpers.gapSectionMemoCountersSnapshot())}; host ${os.hostname()} sha ${sha}`);
});

// Every editor extension each plugin's production onload registers, by the
// identities the hotspot and exemption lists use.
async function productionEditorIdentities() {
  const ledger = new LedgerToolsPlugin(fakeApp());
  ledger.registerDomEvent = () => {};
  const ledgerIdentities = captureEditorRegistrations(ledger, "ledger", () => ledger.onload())
    .map((entry) => entry.label);
  const chips = new ChipsPlugin(fakeApp());
  chips.copyChipEditorViews = new Set();
  await chips.onload();
  const chipsIdentities = [];
  const flattenChips = (extension) => {
    if (Array.isArray(extension)) {
      extension.forEach(flattenChips);
      return;
    }
    if (!extension || typeof extension !== "object") return;
    const kind = extensionKind(extension);
    chipsIdentities.push(kind === "ViewPlugin" && extension.cls && extension.cls.name
      ? `chips:${extension.cls.name}`
      : `chips:${kind}`);
  };
  (chips.extensions || []).forEach(flattenChips);
  return [...ledgerIdentities, ...chipsIdentities];
}

function editorCoverageGaps(identities) {
  const timed = new Set([...HOTSPOT_LABELS, ...CHIPS_HOTSPOTS.map((name) => `chips:${name}`)]);
  const counts = new Map();
  for (const identity of identities) counts.set(identity, (counts.get(identity) || 0) + 1);
  const exempt = (identity) => Object.prototype.hasOwnProperty.call(UNMEASURED_EDITOR_EXTENSIONS, identity);
  return {
    unmeasured: [...counts.keys()].filter((identity) => !timed.has(identity) && !exempt(identity)).sort(),
    miscounted: Object.entries(UNMEASURED_EDITOR_EXTENSIONS)
      .filter(([identity, expected]) => (counts.get(identity) || 0) !== expected)
      .map(([identity, expected]) => `${identity}: expected ${expected}, saw ${counts.get(identity) || 0}`),
    unregistered: [...timed].filter((identity) => !counts.has(identity)).sort(),
  };
}

test("every production editor extension is timed or explicitly exempt", async () => {
  const identities = await productionEditorIdentities();
  const gaps = editorCoverageGaps(identities);
  assert.deepEqual(
    gaps.unmeasured,
    [],
    "add each new editor extension to a hotspot list (the expanded workload runs production onload) " +
      `or document it in UNMEASURED_EDITOR_EXTENSIONS: ${JSON.stringify(gaps.unmeasured)}`,
  );
  assert.deepEqual(gaps.miscounted, [], "exempt registration counts match production onload");
  assert.deepEqual(gaps.unregistered, [], "every hotspot is registered by production onload");

  // The guard itself: an unlisted renderer and an extra exempt-kind
  // registration both fail.
  const probe = editorCoverageGaps([...identities, "ledger:createFutureMarkExtension", "ledger:onload:updateListener"]);
  assert.deepEqual(probe.unmeasured, ["ledger:createFutureMarkExtension"]);
  assert.deepEqual(probe.miscounted, [
    `ledger:onload:updateListener: expected ${UNMEASURED_EDITOR_EXTENSIONS["ledger:onload:updateListener"]}, saw ${UNMEASURED_EDITOR_EXTENSIONS["ledger:onload:updateListener"] + 1}`,
  ]);
  console.log(`[editor-coverage] ${identities.length} production registrations; timed ${identities.filter((identity) => !Object.prototype.hasOwnProperty.call(UNMEASURED_EDITOR_EXTENSIONS, identity)).length}; exempt ${JSON.stringify(UNMEASURED_EDITOR_EXTENSIONS)}`);
});

test("calendar event scans carry unaffected rows across a same-line event edit", async () => {
  const lines = [
    "# 2026-11-30",
    "",
    "## Events",
    "- [ ] #task **0945-1015** Standup [root:: bob] [type:: MEET] ^event-standup",
    "- [ ] #task **1030-1100** Review [root:: bob] [type:: MEET] ^event-review",
    "",
    "## Tasks",
    "- [ ] #task Follow up [type:: BUILD] ^follow-up",
  ];
  const workload = buildWorkload(lines, buildBankLines());
  await workload.settleChips();
  const entry = workload.viewPlugins.find((item) => item.label === "ledger:createCalendarEventExtension");
  assert.ok(entry, "calendar event ViewPlugin is registered through production setup");
  const view = makeView(lines, { toLine: lines.length - 1 });
  const instance = new entry.cls(view);
  const previous = workload.ledger.calendarEventScanCache;
  const changedLineNumber = 4;
  const oldLine = view.state.doc.line(changedLineNumber + 1);
  const tokenStart = oldLine.text.indexOf("1030");
  const changes = ChangeSet.of([{
    from: oldLine.from + tokenStart,
    to: oldLine.from + tokenStart + 4,
    insert: "1040",
  }], view.state.doc.length);
  const startState = view.state;
  const doc = changes.apply(startState.doc);
  const state = stateFor(doc, {
    path: startState.field(editorInfoField).file.path,
    cursor: oldLine.from + tokenStart,
  });
  view.state = state;
  const update = {
    docChanged: true,
    viewportChanged: false,
    selectionSet: false,
    view,
    state,
    startState,
    changes,
    transactions: [{ startState, state, docChanged: true, selectionSet: false, effects: [], changes }],
  };
  instance.update(update);

  const current = workload.ledger.calendarEventScanCache;
  const helpers = LedgerToolsPlugin.helpers;
  const expected = helpers.gcalEventsScanMarkdown(doc.toString().split("\n"), {
    isToday: previous.isToday,
    nowMinutes: previous.nowMinutes,
  });
  const projectRows = (rows) => rows.map((row) => [
    row.line,
    row.kind,
    row.time,
    row.timeStart,
    row.timeEnd,
    row.tags,
    row.badges,
  ]);
  assert.deepEqual(projectRows(current.scanned.rows), projectRows(expected.rows), "carried scan matches a fresh full event scan");
  assert.equal(current.scanned.rows.find((row) => row.line === changedLineNumber).time, "1040-1100");
  assert.strictEqual(
    current.scanned.rows.find((row) => row.line === 5),
    previous.scanned.rows.find((row) => row.line === 5),
    "unmodified event rows retain their parsed scan objects",
  );
  assert.notStrictEqual(
    current.scanned.rows.find((row) => row.line === changedLineNumber),
    previous.scanned.rows.find((row) => row.line === changedLineNumber),
    "the changed event row is parsed again",
  );
  assert.equal(current.starts[5], doc.line(6).from, "lazy starts reflect the current document offsets");
});

test("priority marks reuse shared facts and update only changed visible lines", () => {
  const lines = [
    "# Facts",
    "- [ ] #task First [priority:: high] ^first",
    "plain note",
    "- [ ] #task Second [priority:: low] ^second",
    "tail",
  ];
  const doc = makeDoc(lines);
  const ledger = new LedgerToolsPlugin(fakeApp());
  ledger.priorityLadderSnapshot = () => ({ ladder: null });
  ledger.setupPriorityMarks();
  const extension = ledger.extensions.find((entry) => entry && entry._syntheticViewPlugin);
  assert.ok(extension, "priority marks register through setupPriorityMarks");

  const makeSmallView = (state, visibleRanges = [{ from: 0, to: state.doc.length }]) => ({
    state,
    visibleRanges,
    dom: { addEventListener() {}, removeEventListener() {} },
    dispatch() {},
  });
  const view = makeSmallView(stateFor(doc, { path: "one.md" }));
  const secondView = makeSmallView(stateFor(doc, { path: "two.md" }));
  const helpers = LedgerToolsPlugin.helpers;
  helpers.editorFactsTestCountersReset();
  const instance = new extension.cls(view);
  const isolated = new extension.cls(secondView);
  assert.equal(decorationSize(instance.decorations), 2);
  assert.equal(decorationSize(isolated.decorations), 2);
  const retainedWidget = instance.decorations.adds.find((range) => range.from >= doc.line(4).from).value;

  const firstSource = helpers.priorityMarkSource(lines[1]);
  const firstFrom = doc.line(2).from + firstSource.fieldStart;
  const selectedState = stateFor(doc, {
    path: "one.md",
    selectionRanges: [{ from: firstFrom, to: firstFrom }],
  });
  view.state = selectedState;
  const emptyChanges = ChangeSet.of([], doc.length);
  const selectFirst = {
    docChanged: false,
    viewportChanged: false,
    selectionSet: true,
    view,
    state: selectedState,
    startState: instance._lastState || stateFor(doc, { path: "one.md" }),
    changes: emptyChanges,
    transactions: [{ effects: [], changes: emptyChanges }],
  };
  instance.update(selectFirst);
  assert.equal(decorationSize(instance.decorations), 1);
  assert.equal(instance.decorations.adds[0].value, retainedWidget);
  assert.equal(decorationSize(isolated.decorations), 2, "another view keeps its independent selection and decoration set");
  const selectionCounters = helpers.editorFactsTestCountersSnapshot();
  assert.equal(selectionCounters.fullTextMaterializations, 0);
  assert.equal(selectionCounters.commonLineScans, lines.length, "selection movement reuses already-scanned document facts");

  const multipleState = stateFor(doc, {
    path: "one.md",
    selectionRanges: [
      { from: firstFrom, to: firstFrom },
      { from: doc.line(4).from + 3, to: doc.line(4).to },
    ],
  });
  view.state = multipleState;
  instance.update({
    docChanged: false,
    viewportChanged: false,
    selectionSet: true,
    view,
    state: multipleState,
    startState: selectedState,
    changes: emptyChanges,
    transactions: [{ effects: [], changes: emptyChanges }],
  });
  assert.equal(decorationSize(instance.decorations), 0, "every range and selection extent can reveal its own marker");

  const clearedState = stateFor(doc, { path: "one.md", selectionRanges: [] });
  view.state = clearedState;
  instance.update({
    docChanged: false,
    viewportChanged: false,
    selectionSet: true,
    view,
    state: clearedState,
    startState: multipleState,
    changes: emptyChanges,
    transactions: [{ effects: [], changes: emptyChanges }],
  });
  assert.equal(decorationSize(instance.decorations), 2, "leaving selection restores both marks");

  const beforeInsert = view.state;
  const insertLine = ChangeSet.of([{ from: doc.line(1).to, to: doc.line(1).to, insert: "\n" }], doc.length);
  const editedDoc = insertLine.apply(doc);
  const editedState = stateFor(editedDoc, { path: "one.md" });
  view.state = editedState;
  view.visibleRanges = [{ from: 0, to: editedDoc.length }];
  const editUpdate = {
    docChanged: true,
    viewportChanged: false,
    selectionSet: false,
    view,
    state: editedState,
    startState: beforeInsert,
    changes: insertLine,
    transactions: [{ effects: [], changes: insertLine }],
  };
  instance.update(editUpdate);
  const editedRows = [];
  instance.decorations.adds.forEach((range) => editedRows.push(editedDoc.lineAt(range.from).number));
  assert.deepEqual(editedRows, [3, 5], "newline insertion maps prior ranges and rebuilds changed visible lines");

  const syntaxSource = helpers.priorityMarkSource(editedDoc.line(3).text);
  const syntaxFrom = editedDoc.line(3).from + syntaxSource.fieldStart;
  const syntaxState = stateFor(editedDoc, {
    path: "one.md",
    codeSpans: [{ from: syntaxFrom, to: syntaxFrom + syntaxSource.fieldEnd - syntaxSource.fieldStart }],
  });
  view.state = syntaxState;
  instance.update({
    docChanged: false,
    viewportChanged: true,
    selectionSet: false,
    view,
    state: syntaxState,
    startState: editedState,
    changes: ChangeSet.of([], editedDoc.length),
    transactions: [],
  });
  const syntaxRows = [];
  instance.decorations.adds.forEach((range) => syntaxRows.push(editedDoc.lineAt(range.from).number));
  assert.deepEqual(syntaxRows, [5], "syntax-tree progress rechecks visible code exclusions without text edits");

  const pathState = stateFor(editedDoc, { path: "renamed.md" });
  view.state = pathState;
  instance.update({
    docChanged: false,
    viewportChanged: false,
    selectionSet: false,
    view,
    state: pathState,
    startState: syntaxState,
    changes: ChangeSet.of([], editedDoc.length),
    transactions: [],
  });
  assert.equal(decorationSize(instance.decorations), 2, "same-document path changes still refresh source-scoped provider state");

  const liveState = stateFor(editedDoc, { path: "renamed.md", live: false });
  view.state = liveState;
  instance.update({
    docChanged: false,
    viewportChanged: false,
    selectionSet: false,
    view,
    state: liveState,
    startState: pathState,
    changes: ChangeSet.of([], editedDoc.length),
    transactions: [],
  });
  assert.equal(decorationSize(instance.decorations), 0, "Live Preview to reading/source transitions retain their existing guard");

  const counters = helpers.editorFactsTestCountersSnapshot();
  assert.equal(counters.fullTextMaterializations, 0, "priority updates never stringify an unchanged document");
  assert.equal(counters.commonLineScans, lines.length + editedDoc.lines, "each document identity is scanned once across both views");
});


test("task marks share visible-line facts and bound selection/edit work", () => {
  const lines = [
    "# Marks",
    "- [ ] #task Alpha [priority:: high] [created:: 2026-10-07]",
    "plain note",
    "- [ ] #task Beta [priority:: low] [created:: 2026-10-08]",
    "tail",
  ];
  const doc = makeDoc(lines);
  const ledger = new LedgerToolsPlugin(fakeApp());
  ledger.priorityLadderSnapshot = () => ({ ladder: null });
  const providers = [
    { setup: "setupPriorityMarks", build: "buildPriorityMarkDecorations", check: "priorityMarkShouldRebuild" },
    { setup: "setupDateMarks", build: "buildDateMarkDecorations", check: "dateMarkShouldRebuild" },
    { setup: "setupTaskTagMarks", build: "buildTaskTagMarkDecorations", check: "taskTagMarkShouldRebuild" },
    { setup: "setupTaskThemeMarks", build: "buildTaskThemeMarkDecorations", check: "taskThemeMarkShouldRebuild" },
    { setup: "setupTaskRootMarks", build: "buildRootMarkDecorations", check: "rootMarkShouldRebuild" },
    { setup: "setupFreshnessMarks", build: "buildFreshnessMarkDecorations", check: "freshnessMarkShouldRebuild" },
    { setup: "setupProgressMarks", build: "buildProgressMarkDecorations", check: "progressMarkShouldRebuild" },
    { setup: "setupUnblockedGlyph", build: "buildUnblockedGlyphDecorations", check: "unblockedGlyphShouldRebuild" },
    { setup: "setupTodayMarks", build: "buildTodayMarkDecorations", check: "todayMarkShouldRebuild" },
    { setup: "setupSnoozeMarks", build: "buildSnoozeMarkDecorations", check: "snoozeMarkShouldRebuild" },
    { setup: "setupSnoozeRowPaint", build: "buildSnoozeRowPaintDecorations", check: "snoozeRowPaintShouldRebuild" },
    { setup: "setupSnoozeWokenPills", build: "buildSnoozeWokenPillDecorations", check: "snoozeWokenPillRebuildReason" },
  ];
  const registered = [];
  for (const provider of providers) {
    const before = ledger.extensions.length;
    ledger[provider.setup]();
    const entries = ledger.extensions.slice(before).filter((entry) => entry && entry._syntheticViewPlugin);
    assert.ok(entries.length > 0, provider.setup + " registers an editor extension");
    registered.push({ ...provider, extension: entries[0] });
  }

  const makeSmallView = (state, visibleRanges = [{ from: 0, to: state.doc.length }]) => ({

    state,
    visibleRanges,
    dom: { addEventListener() {}, removeEventListener() {} },
    dispatch() {},
  });

  const view = makeSmallView(stateFor(doc, { path: "2026/20261130.md" }));
  const helpers = LedgerToolsPlugin.helpers;
  helpers.editorFactsTestCountersReset();
  const instances = registered.map(({ extension }) => new extension.cls(view));
  const addsKey = (decorations) => {
    if (!decorations || !Array.isArray(decorations.adds)) return [];
    return decorations.adds.map((range) => [range.from, range.to]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  };
  const fullKey = (provider) => addsKey(ledger[provider.build](view));
  const built = helpers.editorFactsTestCountersSnapshot();
  assert.ok(built.fullTextMaterializations <= 1, "initial visible builds share one text materialization, got " + built.fullTextMaterializations);
  assert.ok(built.commonLineScans <= lines.length, "one shared line scan serves every provider, got " + built.commonLineScans);

  // Pure cursor movement onto the Alpha line: gated providers must match
  // fresh full builds with no text materialization; ungated providers
  // must keep every decoration untouched.
  const markFrom = doc.line(2).from + 2;
  const selectedState = stateFor(doc, {
    path: "2026/20261130.md",
    selectionRanges: [{ from: markFrom, to: markFrom }],
  });
  const previousState = view.state;
  view.state = selectedState;
  const emptyChanges = ChangeSet.of([], doc.length);
  const selectionUpdate = {
    docChanged: false,
    viewportChanged: false,
    selectionSet: true,
    view,
    state: selectedState,
    startState: previousState,
    changes: emptyChanges,
    transactions: [{ effects: [], changes: emptyChanges }],
  };
  registered.forEach(({ build, check }, index) => {
    const instance = instances[index];
    const before = addsKey(instance.decorations);
    if (ledger[check](selectionUpdate)) {
      instance.update(selectionUpdate);
      assert.deepEqual(addsKey(instance.decorations), addsKey(ledger[build](view)), build + " incremental selection update matches a full rebuild");
    } else {
      assert.deepEqual(addsKey(instance.decorations), before, build + " skips selection-only updates");
    }
  });
  assert.equal(helpers.editorFactsTestCountersSnapshot().fullTextMaterializations, built.fullTextMaterializations, "cursor movement never stringifies the document");

  // Newline insertion above the viewport: mapped ranges plus changed
  // visible lines must equal fresh full builds, unaffected decoration
  // objects are retained, and the new document text materializes once.
  const priorityBeta = instances[0].decorations && Array.isArray(instances[0].decorations.adds)
    ? instances[0].decorations.adds.find((range) => range.from >= doc.line(4).from)
    : null;
  const insertAt = doc.line(1).to;
  const insertChange = ChangeSet.of([{ from: insertAt, to: insertAt, insert: "\n" }], doc.length);
  const editedDoc = insertChange.apply(doc);
  const editedState = stateFor(editedDoc, { path: "2026/20261130.md" });
  view.state = editedState;
  view.visibleRanges = [{ from: 0, to: editedDoc.length }];
  helpers.editorFactsTestCountersReset();
  const editUpdate = {
    docChanged: true,
    viewportChanged: false,
    selectionSet: false,
    view,
    state: editedState,
    startState: selectedState,
    changes: insertChange,
    transactions: [{ effects: [], changes: insertChange }],
  };
  registered.forEach(({ build, check }, index) => {
    if (ledger[check](editUpdate)) {
      instances[index].update(editUpdate);
      assert.deepEqual(addsKey(instances[index].decorations), addsKey(ledger[build](view)), build + " incremental edit update matches a full rebuild");
    }
  });
  if (priorityBeta) {
    const retained = instances[0].decorations.adds.find((range) => range.from === priorityBeta.from + 1);
    assert.ok(retained && retained.value === priorityBeta.value, "newline insertion maps retained decoration objects");
  }
  const editCounters = helpers.editorFactsTestCountersSnapshot();
  assert.ok(editCounters.fullTextMaterializations <= 1, "edited-document text materializes at most once across providers, got " + editCounters.fullTextMaterializations);
});

test("task-structure providers cache forests and update only dirty visible lines", () => {
  const helpers = LedgerToolsPlugin.helpers;
  const reqLines = [
    "- [ ] #task Owner [type:: BUILD] ^owner",
    "\t- [ ] Pending requirement",
    "\t- [-] Dropped requirement",
    "\t\t- [ ] Excluded nested requirement",
    "\t- [>] Carried requirement",
    "plain",
  ];
  const drawerLines = [
    "- [ ] #task Owner [type:: BUILD] ^owner",
    "\t- **Notes**",
    "\t\t- Drawer note",
    "\t\t- [ ] checkbox inside drawer",
    "tail",
  ];
  const anatomyLines = [
    "- [ ] #task Owner [type:: BUILD] ^owner",
    "\t- ⛓️ **DEPENDS ON:** [[#^other]]",
    "\t- [[mail/thread|✉️ Wire]]",
    "\t- ```",
    "\t  - 🗓️ **SCHEDULE LOG**",
    "\t  ```",
    "\t- 🗓️ **SCHEDULE LOG**",
    "\t\t- *2026-11-30 10:00* — logged",
    "\t```sase",
    "\t- 🗓️ **SCHEDULE LOG**",
    "\t```",
  ];
  const bankLines = [
    "---",
    "bank: checking",
    "---",
    "",
    "# 2026-11",
    "",
    "## 2026-11-01",
    "- [ ] $1.00 ShopRite [cat:: groceries] ^b-1",
    "## 2026-11-02",
    "- [ ] $2.00 ShopRite [cat:: groceries] ^b-2",
  ];

  const makeSmallView = (state, visibleRanges) => ({

    state,
    visibleRanges,
    dom: { addEventListener() {}, removeEventListener() {} },
    dispatch() {},
  });

  const emptyUpdate = (view, startState, extra = {}) => ({
    docChanged: false,
    viewportChanged: false,
    selectionSet: false,
    view,
    state: view.state,
    startState: startState || view.state,
    changes: ChangeSet.of([], view.state.doc.length),
    transactions: [],
    ...extra,
  });

  const reqLedger = new LedgerToolsPlugin(fakeApp());
  reqLedger.taskTagMarksEnabled = true;
  reqLedger.setupTaskReqMarks();
  const reqExt = reqLedger.extensions.find((entry) => entry && entry._syntheticViewPlugin);
  assert.ok(reqExt, "requirement marks register through setupTaskReqMarks");
  const reqDoc = makeDoc(reqLines);
  helpers.editorFactsTestCountersReset();
  const reqView = makeSmallView(stateFor(reqDoc, { path: "project.md" }), [{ from: 0, to: reqDoc.length }]);
  const reqPlugin = new reqExt.cls(reqView);
  const reqDecorations = decorationSize(reqPlugin.decorations);
  assert.equal(reqDecorations, 4, "pending, dropped, excluded, and carried requirements all paint");
  const pendingLine = reqDoc.line(2);
  const pendingRow = reqLedger.taskReqModelForDoc(reqDoc).byLine.get(1);
  const pendingFrom = pendingLine.from + pendingRow.markerFrom;
  const selectedState = stateFor(reqDoc, {
    path: "project.md",
    selectionRanges: [{ from: pendingFrom, to: pendingFrom }],
  });
  const retained = reqPlugin.decorations.adds.find((range) => range.from === reqDoc.line(5).from).value;
  reqView.state = selectedState;
  reqPlugin.update(emptyUpdate(reqView, stateFor(reqDoc, { path: "project.md" }), { selectionSet: true }));
  assert.equal(decorationSize(reqPlugin.decorations), 3, "caret on a requirement marker reveals that row");
  assert.equal(reqPlugin.decorations.adds.find((range) => range.from === reqDoc.line(5).from).value, retained);
  const afterSelect = helpers.editorFactsTestCountersSnapshot();
  assert.equal(afterSelect.fullTextMaterializations, 1, "requirement forest materializes the document once");

  const childOnly = makeSmallView(
    stateFor(reqDoc, { path: "project.md" }),
    [{ from: reqDoc.line(2).from, to: reqDoc.line(2).to }],
  );
  const childPlugin = new reqExt.cls(childOnly);
  assert.equal(decorationSize(childPlugin.decorations), 1, "visible requirement paints while its owner is offscreen");
  assert.equal(childPlugin.decorations.adds[0].value.attributes["data-bob-req-state"], "pending");
  const closeOwner = ChangeSet.of([{
    from: reqDoc.line(1).from,
    to: reqDoc.line(1).to,
    insert: "- [x] #task Owner [type:: BUILD] ^owner",
  }], reqDoc.length);
  const closedDoc = closeOwner.apply(reqDoc);
  const closedState = stateFor(closedDoc, { path: "project.md" });
  childOnly.state = closedState;
  childOnly.visibleRanges = [{ from: closedDoc.line(2).from, to: closedDoc.line(2).to }];
  childPlugin.update({
    docChanged: true,
    viewportChanged: false,
    selectionSet: false,
    view: childOnly,
    state: closedState,
    startState: stateFor(reqDoc, { path: "project.md" }),
    changes: closeOwner,
    transactions: [{ effects: [], changes: closeOwner }],
  });
  assert.equal(childPlugin.decorations.adds[0].value.attributes["data-bob-req-state"], "met", "offscreen owner close updates the visible descendant");

  const drawerLedger = new LedgerToolsPlugin(fakeApp());
  drawerLedger.setupTaskDrawerMarks();
  drawerLedger.taskDrawerMarksActive = true;
  drawerLedger.taskDrawerMarksEnabled = true;
  const drawerExt = drawerLedger.extensions.find((entry) => entry && entry._syntheticViewPlugin);
  assert.ok(drawerExt, "drawer marks register through setupTaskDrawerMarks");
  const drawerDoc = makeDoc(drawerLines);
  const drawerView = makeSmallView(stateFor(drawerDoc, { path: "project.md" }), [{ from: 0, to: drawerDoc.length }]);
  const drawerPlugin = new drawerExt.cls(drawerView);
  assert.equal(decorationSize(drawerPlugin.decorations), 1, "drawer header paints");
  const drawerAttrs = drawerPlugin.decorations.adds[0].value.attributes;
  assert.equal(drawerAttrs["data-bob-drawer-key"], "NOTES");
  assert.equal(drawerAttrs["data-bob-drawer-count"], "1", "checkbox content inside a drawer is not a drawer note");
  const reqOnDrawer = reqLedger.buildTaskReqDecorations(drawerView);
  assert.equal(decorationSize(reqOnDrawer), 0, "a checkbox inside a drawer is not a requirement");
  const drawerSelected = stateFor(drawerDoc, {
    path: "project.md",
    selectionRanges: [{ from: drawerDoc.line(2).from + 2, to: drawerDoc.line(2).from + 2 }],
  });
  assert.equal(
    drawerLedger.taskDrawerMarkShouldRebuild(emptyUpdate({ state: drawerSelected }, drawerView.state, { selectionSet: true })),
    false,
    "drawer decorations are selection-independent",
  );

  const anatomyLedger = new LedgerToolsPlugin(fakeApp());
  anatomyLedger.setupTaskAnatomyMarks();
  anatomyLedger.taskAnatomyMarksActive = true;
  anatomyLedger.taskAnatomyMarksEnabled = true;
  const anatomyExts = anatomyLedger.extensions.flatMap((entry) => Array.isArray(entry) ? entry : [entry])
    .filter((entry) => entry && entry._syntheticViewPlugin);
  const anatomyDoc = makeDoc(anatomyLines);
  helpers.editorFactsTestCountersReset();
  const anatomyView = makeSmallView(stateFor(anatomyDoc, { path: "project.md" }), [{ from: 0, to: anatomyDoc.length }]);
  const anatomyInstances = anatomyExts.map((entry) => new entry.cls(anatomyView));
  assert.ok(anatomyInstances.length >= 1, "anatomy marks register through setupTaskAnatomyMarks");
  const anatomyRoles = new Set();
  for (const instance of anatomyInstances) {
    for (const add of instance.decorations.adds || []) {
      const role = add.value && add.value.attributes && add.value.attributes["data-bob-anatomy-role"];
      if (role) anatomyRoles.add(role);
    }
  }
  assert.ok(anatomyRoles.has("link"));
  assert.ok(anatomyRoles.has("wire"));
  assert.ok(anatomyRoles.has("sase-block"));
  assert.ok(anatomyRoles.has("log-header"));
  assert.ok(anatomyRoles.has("log-entry"));
  const firstForest = helpers.taskAnatomyForestForDoc(anatomyDoc);
  assert.deepEqual(firstForest.filter((r) => r.role === "log-header").map((r) => r.line), [7]);
  const afterFirst = helpers.editorFactsTestCountersSnapshot().fullTextMaterializations;
  assert.ok(afterFirst >= 1, "anatomy forest materializes the document once");
  assert.equal(helpers.taskAnatomyForestForDoc(anatomyDoc), firstForest);
  assert.equal(
    helpers.editorFactsTestCountersSnapshot().fullTextMaterializations,
    afterFirst,
    "unchanged anatomy documents do not re-serialize",
  );
  const logLine = anatomyDoc.line(7);
  const selectedAnatomy = stateFor(anatomyDoc, {
    path: "project.md",
    selectionRanges: [{ from: logLine.from + 1, to: logLine.from + 1 }],
  });
  anatomyView.state = selectedAnatomy;
  const beforeSelection = helpers.editorFactsTestCountersSnapshot().fullTextMaterializations;
  for (const instance of anatomyInstances) {
    instance.update(emptyUpdate(anatomyView, stateFor(anatomyDoc, { path: "project.md" }), { selectionSet: true }));
  }
  const opener = anatomyDoc.line(9);
  const openerWidgets = () => anatomyInstances.flatMap((instance) => instance.decorations.adds || [])
    .filter((add) => add.from === opener.from + 1 && add.to === opener.to && add.value.widget);
  assert.equal(openerWidgets().length, 1, "one SASE widget leaves indentation intact");
  anatomyView.state = stateFor(anatomyDoc, {
    path: "project.md",
    selectionRanges: [{ from: opener.to, to: opener.to }],
  });
  for (const instance of anatomyInstances) {
    instance.update(emptyUpdate(anatomyView, selectedAnatomy, { selectionSet: true }));
  }
  assert.equal(openerWidgets().length, 0, "caret reveals the entire opener");
  assert.equal(
    helpers.editorFactsTestCountersSnapshot().fullTextMaterializations,
    beforeSelection,
    "anatomy selection updates reuse the cached forest",
  );

  const bankLedger = new LedgerToolsPlugin(fakeApp());
  bankLedger.setupBankMarks();
  bankLedger.bankMarksSessionEnabled = true;
  bankLedger.bankMarksConfigLastEnabled = true;
  const bankExt = bankLedger.extensions.find((entry) => entry && entry._syntheticViewPlugin);
  assert.ok(bankExt, "bank marks register through setupBankMarks");
  const bankDoc = makeDoc(bankLines);
  const headingLine = bankDoc.line(7);
  const rowTwo = bankDoc.line(10);
  const bankView = makeSmallView(
    stateFor(bankDoc, { path: "bank/2026-11.md" }),
    [{ from: rowTwo.from, to: rowTwo.to }],
  );
  helpers.editorFactsTestCountersReset();
  const bankPlugin = new bankExt.cls(bankView);
  assert.ok(decorationSize(bankPlugin.decorations) > 0, "visible bank row paints when its day heading is above the viewport");
  assert.ok(
    !bankPlugin.decorations.adds.some((range) => range.from >= headingLine.from && range.from <= headingLine.to),
    "offscreen bank day headings are not painted",
  );
  const tokens = helpers.bankTokensForDoc(bankDoc, "bank/2026-11.md");
  assert.equal(helpers.bankTokensForDoc(bankDoc, "bank/2026-11.md"), tokens, "bank tokens cache by document and path");
  assert.equal(tokens.rowsByLine.get(10).date, "2026-11-02");
  const rowTwoAmount = bankPlugin.decorations.adds.filter((range) => (
    range.from >= rowTwo.from && range.to <= rowTwo.to && range.value && range.value.replace
  ));
  assert.ok(rowTwoAmount.length > 0, "visible bank amount is replaced off the cursor");
  const entered = stateFor(bankDoc, {
    path: "bank/2026-11.md",
    selectionRanges: [{ from: rowTwo.from + 4, to: rowTwo.from + 4 }],
  });
  bankView.state = entered;
  bankPlugin.update(emptyUpdate(bankView, stateFor(bankDoc, { path: "bank/2026-11.md" }), { selectionSet: true }));
  assert.equal(
    bankPlugin.decorations.adds.filter((range) => (
      range.from >= rowTwo.from && range.to <= rowTwo.to && range.value && range.value.replace && range.value.widget && range.value.widget.model
    )).length,
    0,
    "entering a bank row reveals source amounts",
  );
  const left = stateFor(bankDoc, { path: "bank/2026-11.md" });
  bankView.state = left;
  bankPlugin.update(emptyUpdate(bankView, entered, { selectionSet: true }));
  assert.ok(
    bankPlugin.decorations.adds.some((range) => (
      range.from >= rowTwo.from && range.to <= rowTwo.to && range.value && range.value.replace && range.value.widget && range.value.widget.model
    )),
    "leaving a bank row restores amount marks",
  );
});

// Local ceiling for one family alone in a 2,000-line note without its marker:
// one substring check, beyond the text join every family shares.
const TEXT_CHECK_BUDGET_MS = 0.25;

// Pins that fast path for the first extension `setup` registers, whose marker
// is `marker`. Returns the pieces for measuring a note that has one.
function assertTextCheckFastPath(setup, marker) {
  const { lines } = buildDailyLines();
  const helpers = LedgerToolsPlugin.helpers;
  const ledger = new LedgerToolsPlugin(fakeApp());
  ledger[setup]();
  const [{ cls }] = ledger.extensions;
  const mountOn = (noteLines) => {
    const view = makeView(noteLines);
    return { view, instances: instantiateAll([{ label: setup, cls }], view) };
  };
  const plain = mountOn(lines);
  const [{ instance }] = plain.instances;
  assert.equal(decorationSize(instance.decorations), 0, "the fixture has no marker");

  let checks = 0;
  const includes = String.prototype.includes;
  String.prototype.includes = function counted(needle, ...rest) {
    if (needle === marker) checks += 1;
    return includes.call(this, needle, ...rest);
  };
  try {
    helpers.editorFactsTestCountersReset();
    for (let i = 0; i < 6; i += 1) dispatchTyping(plain.instances, [], plain.view);
    assert.equal(checks, 6, "one check per edited document");
    for (let i = 0; i < 4; i += 1) {
      dispatchCursor(plain.instances, [], plain.view);
      dispatchSelection(plain.instances, [], plain.view);
      dispatchViewport(plain.instances, [], plain.view);
    }
    assert.equal(checks, 6, "cursor and viewport updates check nothing");
    const counters = helpers.editorFactsTestCountersSnapshot();
    assert.equal(counters.fullTextMaterializations, 6, "one shared text join per document");
    assert.equal(counters.commonLineScans, 0, "no line is read");
  } finally {
    String.prototype.includes = includes;
  }

  const measure = ({ view, instances }) => {
    const { cpuSamples } = sampleCpuWork(() => () => {
      for (let i = 0; i < BATCH_OPS; i += 1) dispatchTyping(instances, [], view);
    }, { warmups: 3, samples: 7 });
    return cpuSamples.map((sample) => sample / BATCH_OPS);
  };
  const join = { instance: { update: ({ state }) => helpers.editorDocumentFacts(state.doc).text().includes("\0") } };
  const edit = Math.min(...measure({ view: makeView(lines), instances: [join] }));
  const idle = measure({ view: plain.view, instances: [join, ...plain.instances] })
    .map((sample) => Math.max(0, sample - edit));
  assert.ok(isWithinCpuBudget(idle, TEXT_CHECK_BUDGET_MS), `${setup}: ${idle.map((v) => v.toFixed(3)).join(", ")} ms/edit`);
  return { edit, idle, lines, measure, mountOn };
}

test("ANSWERED pills cost one text check per document version in a note without an answer", () => {
  const { edit, idle } = assertTextCheckFastPath("setupAnsweredPills", "**ANSWER:**");
  console.log(
    `[budgets] ANSWERED pills, ms/edit beyond the shared work: without an answer ${Math.min(...idle).toFixed(3)} ` +
      `(budget ${TEXT_CHECK_BUDGET_MS}); shared text join ${edit.toFixed(3)}`,
  );
});

test("task TODO marks cost one text check per document version in a note without a marker", () => {
  const helpers = LedgerToolsPlugin.helpers;
  const { edit, idle, lines, measure, mountOn } = assertTextCheckFastPath("setupTaskTodoMarks", "TODO");
  const marked = mountOn(["- [ ] #task Owner", "\t- TODO: one", ...lines]);
  const [{ instance: painted }] = marked.instances;
  assert.equal(decorationSize(painted.decorations), 3, "the header, its body, and the pill");
  // The anatomy marks already build the forest both families read.
  const forest = { instance: { update: ({ state }) => helpers.taskAnatomyForestForDoc(state.doc) } };
  const shared = Math.min(...measure({ view: makeView(marked.view._lines), instances: [forest] }));
  const busy = Math.min(...measure({ view: marked.view, instances: [forest, ...marked.instances] })) - shared;
  assert.equal(decorationSize(painted.decorations), 3, "edits elsewhere keep the marks");
  console.log(
    `[budgets] task TODO marks, ms/edit beyond the shared work: without a marker ${Math.min(...idle).toFixed(3)} ` +
      `(budget ${TEXT_CHECK_BUDGET_MS}); with one ${busy.toFixed(3)}; shared text join ${edit.toFixed(3)}, forest ${(shared - edit).toFixed(3)}`,
  );
});

test("task requirement incremental models match full rebuilds across safe, structural, and undo edits", () => {
  const helpers = LedgerToolsPlugin.helpers;
  const ledger = new LedgerToolsPlugin(fakeApp());
  let doc = makeDoc([
    "# Requirements",
    "- [ ] #task Offscreen owner [type:: BUILD] ^offscreen",
    "\t- [ ] Root requirement",
    "\t\t- [ ] Nested requirement",
    "\t- [-] Dropped requirement",
    "\t\t- [ ] Excluded nested requirement",
    "\t- [>] Carried requirement",
    "\t- **Notes**",
    "\t\t- [ ] checkbox inside drawer",
    "```",
    "- [ ] #task Fenced owner ^fenced",
    "\t- [ ] Fenced requirement",
    "```",
    "Plain outside note",
    "- [ ] #task Another owner ^another",
    "\t- [ ] Another requirement",
  ]);
  ledger.taskReqModelForDoc(doc);

  const apply = (changes, expectedCarry) => {
    const previous = doc;
    const next = changes.apply(previous);
    const carried = ledger.taskReqCarryModel({
      startState: { doc: previous },
      state: { doc: next },
      changes,
    });
    if (expectedCarry !== undefined) assert.equal(carried, expectedCarry);
    doc = next;
    assert.deepEqual(
      ledger.taskReqModelForDoc(doc).rows,
      helpers.taskReqForest(doc.toString()),
      `incremental requirement model matches a full rebuild after ${doc.toString()}`,
    );
    return carried;
  };
  const replace = (lineNumber, needle, replacement, expectedCarry = true) => {
    const line = doc.line(lineNumber);
    const at = line.text.indexOf(needle);
    assert.notEqual(at, -1, `line ${lineNumber} contains ${needle}`);
    return apply(ChangeSet.of([{
      from: line.from + at,
      to: line.from + at + needle.length,
      insert: replacement,
    }], doc.length), expectedCarry);
  };

  replace(2, "Offscreen", "Renamed");
  assert.equal(ledger.taskReqModelForDoc(doc).byLine.get(2).ownerName, "Renamed owner");
  replace(3, "Root", "Primary");
  replace(4, "Nested", "Inner");
  replace(14, "Plain", "Edited");
  replace(12, "Fenced", "Changed");

  const openFence = doc.line(10);
  let fenceChange = ChangeSet.of([{
    from: openFence.from,
    to: openFence.to,
    insert: "~~~",
  }], doc.length);
  const beforeFence = doc;
  assert.equal(apply(fenceChange, false), false, "fence changes can reveal or hide offscreen rows");
  const undoFence = fenceChange.invert(beforeFence);
  assert.equal(apply(undoFence, false), false, "undo of a fence edit also rebuilds structurally");

  const owner = doc.line(2);
  const ownerChange = ChangeSet.of([{
    from: owner.from + 3,
    to: owner.from + 4,
    insert: "x",
  }], doc.length);
  const beforeOwner = doc;
  assert.equal(apply(ownerChange, false), false, "owner status changes rebuild descendants, including offscreen ones");
  assert.equal(ledger.taskReqModelForDoc(doc).byLine.get(2).state, "met");
  const undoOwner = ownerChange.invert(beforeOwner);
  assert.equal(apply(undoOwner, false), false, "undo of an owner status change rebuilds the forest");

  const line = doc.line(14);
  const newlineChange = ChangeSet.of([{ from: line.to, to: line.to, insert: "\nextra" }], doc.length);
  const beforeNewline = doc;
  assert.equal(apply(newlineChange, false), false, "newline insertion changes line ownership");
  const undoNewline = newlineChange.invert(beforeNewline);
  assert.equal(apply(undoNewline, false), false, "newline deletion rebuilds line ownership");

  let seed = 0x5eed;
  const candidates = [3, 4, 5, 6, 16];
  for (let iteration = 0; iteration < 12; iteration += 1) {
    seed = (seed * 1_103_515_245 + 12_345) >>> 0;
    const lineNumber = candidates[seed % candidates.length];
    const current = doc.line(lineNumber);
    const word = current.text.includes("requirement") ? "requirement" : "Another";
    const at = current.text.indexOf(word) + (seed % word.length);
    const change = ChangeSet.of([{ from: current.from + at, to: current.from + at, insert: "x" }], doc.length);
    const before = doc;
    assert.equal(apply(change, true), true, "same-classification text edits reuse the model");
    assert.equal(apply(change.invert(before), true), true, "undo of same-classification text edits remains incremental");
  }
});

function decorationSize(decorations) {
  if (!decorations) return 0;
  if (Array.isArray(decorations.adds)) return decorations.adds.length;
  if (decorations._decorationNone) return 0;
  return 1;
}

function instantiateAll(viewPlugins, view) {
  return viewPlugins.map(({ label, cls }) => {
    const instance = new cls(view);
    // CodeMirror ViewPlugin classes may omit update(); it is then a no-op.
    if (typeof instance.update !== "function") instance.update = () => {};
    return { label, instance, updateCalls: 0 };
  });
}

function dispatchTyping(instances, updateListeners, view) {
  const startState = view.state;
  const line = view._lines[view._typingLine];
  const at = view._typingAt === null
    ? Math.min(line.length, Math.max(8, Math.floor(line.length / 2)))
    : view._typingAt;
  view._typingAt = at;
  const nextLine = view._typingToggle
    ? `${line.slice(0, at)}${line.slice(at + 1)}`
    : `${line.slice(0, at)}x${line.slice(at)}`;
  if (view._typingToggle) assert.equal(line[at], "x", "the prior insert must be removed from the document");
  const from = lineOffset(view._lines, view._typingLine) + at;
  const changes = ChangeSet.of([
    { from, to: view._typingToggle ? from + 1 : from, insert: view._typingToggle ? "" : "x" },
  ], startState.doc.length);
  view._typingToggle = !view._typingToggle;
  view._lines = view._lines.slice();
  view._lines[view._typingLine] = nextLine;
  const doc = changes.apply(startState.doc);
  const cursor = lineOffset(view._lines, view._typingLine) + at + (view._typingToggle ? 1 : 0);
  const state = stateFor(doc, { path: startState.field(editorInfoField).file.path, cursor });
  view.state = state;
  const transaction = { startState, state, docChanged: true, selectionSet: true, effects: [], changes };
  const update = { docChanged: true, viewportChanged: false, selectionSet: true, view, state, startState, changes, transactions: [transaction] };
  for (const entry of instances) {
    entry.instance.update(update);
    entry.updateCalls += 1;
  }
  for (const { listener } of updateListeners) listener(update);
}

function dispatchCursor(instances, updateListeners, view) {
  const startState = view.state;
  view._cursorFar = !view._cursorFar;
  view._cursorStep += 1;
  const longNote = view._lines.length > CURSOR_FAR_TO_LINE;
  const fromLine = longNote
    ? (view._cursorFar ? CURSOR_FAR_FROM_LINE : VISIBLE_FROM_LINE)
    : (view._cursorFar ? Math.floor(view._lines.length * 0.7) : 0);
  const toLine = longNote
    ? (view._cursorFar ? CURSOR_FAR_TO_LINE : VISIBLE_TO_LINE)
    : (view._cursorFar ? view._lines.length - 1 : Math.min(50, view._lines.length - 1));
  const cursor = lineOffset(view._lines, Math.min(toLine, fromLine + (view._cursorFar ? 5 : 25)));
  const state = stateFor(startState.doc, { path: startState.field(editorInfoField).file.path, cursor });
  view.state = state;
  view.visibleRanges = [{
    from: lineOffset(view._lines, fromLine),
    to: lineOffset(view._lines, toLine) + view._lines[toLine].length,
  }];
  const changes = ChangeSet.of([], startState.doc.length);
  const transaction = { startState, state, docChanged: false, selectionSet: true, effects: [], changes };
  const update = { docChanged: false, viewportChanged: true, selectionSet: true, view, state, startState, changes, transactions: [transaction] };
  for (const entry of instances) {
    entry.instance.update(update);
    entry.updateCalls += 1;
  }
  for (const { listener } of updateListeners) listener(update);
}

function dispatchSelection(instances, updateListeners, view) {
  const startState = view.state;
  view._cursorFar = !view._cursorFar;
  const lineNumber = view._cursorFar ? Math.min(40, view._lines.length - 1) : Math.min(4, view._lines.length - 1);
  const cursor = lineOffset(view._lines, lineNumber) + Math.min(3, view._lines[lineNumber].length);
  const state = stateFor(startState.doc, { path: startState.field(editorInfoField).file.path, cursor });
  view.state = state;
  const changes = ChangeSet.of([], startState.doc.length);
  const transaction = { startState, state, docChanged: false, selectionSet: true, effects: [], changes };
  const update = { docChanged: false, viewportChanged: false, selectionSet: true, view, state, startState, changes, transactions: [transaction] };
  for (const entry of instances) {
    entry.instance.update(update);
    entry.updateCalls += 1;
  }
  for (const { listener } of updateListeners) listener(update);
}

function dispatchViewport(instances, updateListeners, view) {
  const state = view.state;
  const fromLine = view._cursorFar ? VISIBLE_FROM_LINE : CURSOR_FAR_FROM_LINE;
  const toLine = view._cursorFar ? VISIBLE_TO_LINE : Math.min(CURSOR_FAR_TO_LINE, view._lines.length - 1);
  view._cursorFar = !view._cursorFar;
  view.visibleRanges = [{
    from: lineOffset(view._lines, fromLine),
    to: lineOffset(view._lines, toLine) + view._lines[toLine].length,
  }];
  const changes = ChangeSet.of([], state.doc.length);
  const update = { docChanged: false, viewportChanged: true, selectionSet: false, view, state, startState: state, changes, transactions: [] };
  for (const entry of instances) {
    entry.instance.update(update);
    entry.updateCalls += 1;
  }
  for (const { listener } of updateListeners) listener(update);
}

// Legacy ceilings: max run-best × 1.25, rounded UP to the next 0.5 ms, from
// six unchanged-tree athena runs (three each on Node 22.14.0 and 20.19.2).
// Run bests: typing max 9.97 -> 12.4625 -> 12.5 ms; cursor max 5.00 ->
// 6.25 -> 6.5 ms. See the cross-runtime samples and load windows in
// docs/develop/editor-performance.md. Both legacy ceilings stay below 14 ms.
// The workloads use production registration paths, persistent editor
// instances, actual document transitions, and home/far viewport crossings.
const TYPING_BUDGET_MS = 12.5;
const CURSOR_BUDGET_MS = 6.5;

test("synthetic editor updates fit CPU budgets (typing vs cursor)", async () => {
  const { lines: dailyLines, chips } = buildDailyLines();
  assert.equal(dailyLines.length, DAILY_LINES);
  assert.ok(chips >= 100, `fixture must carry chips for the Live Preview path (saw ${chips})`);
  const bankLines = buildBankLines();

  const workload = buildWorkload(dailyLines, bankLines);
  await workload.settleChips();
  assert.ok(workload.registered.length >= 13, `expected >=13 registered extensions, saw ${workload.registered.length}`);
  const timedLabels = workload.timedViewPlugins.map((entry) => entry.label);
  assert.ok(timedLabels.includes("chips:livePreview"), "legacy timing must include bob-chips Live Preview");
  for (const name of HISTORICAL_HOTSPOTS) {
    assert.ok(workload.registered.some((entry) => entry.label === `ledger:${name}`), `${name} must be registered`);
  }
  for (const name of LEGACY_TIMED_HOTSPOTS) {
    assert.ok(timedLabels.includes(`ledger:${name}`), `${name} must be in the legacy timed composition`);
  }
  assert.deepEqual(
    [...new Set(workload.viewPlugins.filter((entry) => !timedLabels.includes(entry.label)).map((entry) => entry.label))].sort(),
    ["ledger:createTaskAnatomyMarkExtension", "ledger:createTaskDrawerMarkExtension"].sort(),
    "legacy timing excludes only drawer and anatomy; expanded timing covers both",
  );

  const dailyView = makeView(dailyLines, { fromLine: VISIBLE_FROM_LINE, toLine: VISIBLE_TO_LINE });
  const bankView = makeView(bankLines, { fromLine: 0, toLine: bankLines.length - 1, path: "bank/2026-11.md" });

  // Correctness: each actual setup API registered its target extension, and
  // the fixture produces output from every required production renderer.
  const mailLine = dailyLines.findIndex((line) => line.includes("mail/2026/261107_lease_renewal"));
  const mailCursor = lineOffset(dailyLines, mailLine);
  dailyView.state = stateFor(dailyView.state.doc, { cursor: mailCursor });
  const probe = instantiateAll(workload.viewPlugins, dailyView);
  const bankPlugins = workload.viewPlugins.filter((entry) => entry.label === "ledger:createBankMarkExtension");
  assert.equal(bankPlugins.length, 1, "bank marks must be registered once via setupBankMarks");
  const bankProbe = new bankPlugins[0].cls(bankView);
  const probeUpdate = {
    docChanged: true,
    viewportChanged: false,
    selectionSet: false,
    view: dailyView,
    state: dailyView.state,
    startState: dailyView.state,
    transactions: [],
  };
  for (const entry of probe) {
    entry.instance.update(probeUpdate);
    entry.updateCalls += 1;
  }
  for (const { listener } of workload.updateListeners) listener(probeUpdate);
  bankProbe.update({ docChanged: true, view: bankView, state: bankView.state, startState: bankView.state, transactions: [] });
  for (const entry of probe) {
    assert.ok(entry.updateCalls >= 1, `${entry.label} must receive updates`);
  }
  const coverage = probe.map((entry) => ({ label: entry.label, decorations: decorationSize(entry.instance.decorations) }));
  coverage.push({ label: "ledger:createBankMarkExtension(bank-note)", decorations: decorationSize(bankProbe.decorations) });
  for (const name of HISTORICAL_HOTSPOTS) {
    if (name === "createBankMarkExtension") continue;
    const rendered = coverage.find((entry) => entry.label === `ledger:${name}`);
    assert.ok(rendered && rendered.decorations > 0, `${name} must render fixture output: ${JSON.stringify(coverage)}`);
  }
  assert.ok(coverage.find((entry) => entry.label.includes("chips:livePreview"))?.decorations > 0, "bob-chips must render fixture output");
  assert.ok(coverage.find((entry) => entry.label === "ledger:createBankMarkExtension(bank-note)")?.decorations > 0, "bank-note renderer must render fixture rows");
  const totalDecorations = coverage.reduce((sum, entry) => sum + entry.decorations, 0);
  assert.ok(totalDecorations > 0, `expected nonempty decoration output, saw ${JSON.stringify(coverage)}`);

  // First-use cost is captured separately (cold construction + first dispatch).
  const coldStart = process.hrtime.bigint();
  const coldView = makeView(dailyLines);
  const coldInstances = instantiateAll(workload.viewPlugins, coldView);
  dispatchTyping(coldInstances, workload.updateListeners, coldView);
  const firstUseMs = Number(process.hrtime.bigint() - coldStart) / 1e6;

  // Steady-state typing: insertion/deletion batches outside fixture setup.
  // Every batch fans out across daily + bank views so each sample has
  // identical composition (no cross-sample view alternation).
  const typingDaily = makeView(dailyLines);
  const typingBank = makeView(bankLines, { toLine: bankLines.length - 1, path: "bank/2026-11.md" });
  const typingDailySecond = makeView(dailyLines);
  const typingSets = [
    { view: typingDaily, instances: instantiateAll(workload.timedViewPlugins, typingDaily) },
    { view: typingDailySecond, instances: instantiateAll(workload.timedViewPlugins, typingDailySecond) },
    { view: typingBank, instances: instantiateAll(workload.timedViewPlugins, typingBank) },
  ];
  const typingRun = () => {
    for (let i = 0; i < BATCH_OPS; i += 1) {
      const set = typingSets[i % typingSets.length];
      dispatchTyping(set.instances, workload.updateListeners, set.view);
    }
  };
  const typing = sampleCpuWork(() => typingRun, { warmups: 3, samples: 7 });
  const typingPerOp = typing.cpuSamples.map((sample) => sample / BATCH_OPS);
  const typingBest = Math.min(...typingPerOp);
  const typingSorted = typingPerOp.slice().sort((a, b) => a - b);
  const typingMedian = typingSorted[Math.floor(typingSorted.length / 2)];
  const typingP95 = typingSorted[Math.min(typingSorted.length - 1, Math.ceil(0.95 * typingSorted.length) - 1)];

  // Steady-state cursor: pure selection movement, including a viewport jump.
  // Every batch covers both the home viewport and the far viewport so each
  // sample includes the boundary crossing.
  const cursorDaily = makeView(dailyLines);
  const cursorSets = [
    { view: cursorDaily, instances: instantiateAll(workload.timedViewPlugins, cursorDaily) },
  ];
  const cursorRun = () => {
    for (let i = 0; i < BATCH_OPS; i += 1) {
      const set = cursorSets[i % cursorSets.length];
      dispatchCursor(set.instances, workload.updateListeners, set.view);
    }
  };
  const cursor = sampleCpuWork(() => cursorRun, { warmups: 3, samples: 7 });
  const cursorPerOp = cursor.cpuSamples.map((sample) => sample / BATCH_OPS);
  const cursorBest = Math.min(...cursorPerOp);
  const cursorSorted = cursorPerOp.slice().sort((a, b) => a - b);
  const cursorMedian = cursorSorted[Math.floor(cursorSorted.length / 2)];
  const cursorP95 = cursorSorted[Math.min(cursorSorted.length - 1, Math.ceil(0.95 * cursorSorted.length) - 1)];

  // Keep the historical cursor-plus-scroll workload comparable while
  // measuring selection-only and viewport-only transitions independently.
  const selectionDaily = makeView(dailyLines);
  const selectionSets = [{ view: selectionDaily, instances: instantiateAll(workload.timedViewPlugins, selectionDaily) }];
  const selectionOnly = sampleCpuWork(() => () => {
    for (let i = 0; i < BATCH_OPS; i += 1) {
      const set = selectionSets[i % selectionSets.length];
      dispatchSelection(set.instances, workload.updateListeners, set.view);
    }
  }, { warmups: 3, samples: 7 });
  const selectionPerOp = selectionOnly.cpuSamples.map((sample) => sample / BATCH_OPS);
  const selectionSorted = selectionPerOp.slice().sort((a, b) => a - b);
  const selectionMedian = selectionSorted[Math.floor(selectionSorted.length / 2)];
  const selectionP95 = selectionSorted[Math.min(selectionSorted.length - 1, Math.ceil(0.95 * selectionSorted.length) - 1)];

  const viewportDaily = makeView(dailyLines);
  const viewportSets = [{ view: viewportDaily, instances: instantiateAll(workload.timedViewPlugins, viewportDaily) }];
  const viewportOnly = sampleCpuWork(() => () => {
    for (let i = 0; i < BATCH_OPS; i += 1) {
      const set = viewportSets[i % viewportSets.length];
      dispatchViewport(set.instances, workload.updateListeners, set.view);
    }
  }, { warmups: 3, samples: 7 });
  const viewportPerOp = viewportOnly.cpuSamples.map((sample) => sample / BATCH_OPS);
  const viewportSorted = viewportPerOp.slice().sort((a, b) => a - b);
  const viewportMedian = viewportSorted[Math.floor(viewportSorted.length / 2)];
  const viewportP95 = viewportSorted[Math.min(viewportSorted.length - 1, Math.ceil(0.95 * viewportSorted.length) - 1)];

  const sha = sourceSha();
  const detail =
    `synthetic editor updates: typing best ${typingBest.toFixed(2)} median ${typingMedian.toFixed(2)} p95 ${typingP95.toFixed(2)} ms/op ` +
    `(budget ${TYPING_BUDGET_MS} ms; batch ${BATCH_OPS} ops x${typing.cpuSamples.length}; per-op [${typingPerOp.map((v) => v.toFixed(2)).join(", ")}]); ` +
    `cursor best ${cursorBest.toFixed(2)} median ${cursorMedian.toFixed(2)} p95 ${cursorP95.toFixed(2)} ms/op ` +
    `(budget ${CURSOR_BUDGET_MS} ms; batch ${BATCH_OPS} ops x${cursorPerOp.length}; per-op [${cursorPerOp.map((v) => v.toFixed(2)).join(", ")}]); ` +
    `selection-only median/p95 ${selectionMedian.toFixed(2)}/${selectionP95.toFixed(2)} ms/op; ` +
    `viewport-only median/p95 ${viewportMedian.toFixed(2)}/${viewportP95.toFixed(2)} ms/op; ` +
    `first-use ${firstUseMs.toFixed(2)} ms total for all target extensions and one daily-note update; ` +
    `coverage ${JSON.stringify(coverage)}; fixture ${DAILY_LINES} daily lines (${chips} chips) + ${bankLines.length} bank lines; ` +
    `visible ${VISIBLE_FROM_LINE}-${VISIBLE_TO_LINE} then ${CURSOR_FAR_FROM_LINE}-${CURSOR_FAR_TO_LINE}; ` +
    `clock ${cpuClockSource()}; load ${os.loadavg().map((v) => v.toFixed(1)).join("/")} on ${os.cpus().length} cpus; ` +
    `node ${process.version} host ${os.hostname()} sha ${sha}`;

  assert.ok(
    isWithinCpuBudget(typingPerOp, TYPING_BUDGET_MS),
    `typing budget exceeded: ${cpuBudgetDiagnostic("typing", typingPerOp, typing.wallSamples.map((w) => w / BATCH_OPS), TYPING_BUDGET_MS)} | ${detail}`,
  );
  assert.ok(
    isWithinCpuBudget(cursorPerOp, CURSOR_BUDGET_MS),
    `cursor budget exceeded: ${cpuBudgetDiagnostic("cursor", cursorPerOp, cursor.wallSamples.map((w) => w / BATCH_OPS), CURSOR_BUDGET_MS)} | ${detail}`,
  );
  console.log(`[budgets] ${detail}`);
});

test("a deliberately expensive update breaches the gate", async () => {
  const { lines: dailyLines } = buildDailyLines();
  const workload = buildWorkload(dailyLines, buildBankLines());
  await workload.settleChips();
  const instances = instantiateAll(workload.viewPlugins, makeView(dailyLines));
  const view = makeView(dailyLines);
  const makeExpensiveRun = () => () => {
    const end = performance.now() + TYPING_BUDGET_MS + 25;
    while (performance.now() < end) {
      // Busy-loop: simulate a pathological decoration pass.
    }
    dispatchTyping(instances, workload.updateListeners, view);
  };
  const { cpuSamples } = sampleCpuWork(makeExpensiveRun, { warmups: 1, samples: 3 });
  const perOp = cpuSamples;
  assert.ok(
    !isWithinCpuBudget(perOp, TYPING_BUDGET_MS),
    `expensive workload should breach the typing budget ${TYPING_BUDGET_MS} ms (saw best ${Math.min(...perOp).toFixed(2)} ms)`,
  );
});
