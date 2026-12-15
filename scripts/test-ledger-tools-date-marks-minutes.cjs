// Tests for bob-ledger-tools date-mark minutes (bob-cli-y6.8.1.1,
// minute-live-preview): the minute model (label, tooltip, lead line,
// `data-time`, `data-lead`), the companion locator, the `api.dateMarks`
// `time` option, and Live Preview folding with adjacent and pair-linked
// reveal plus the repair-flag line attribute. The bob-cli
// `docs/date-marks.md` §Minutes contract is authoritative; DT/DN/RA vectors
// below are its conformance vectors verbatim (today is 2026-10-07, a
// Wednesday).
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const test = require("node:test");
const { RangeSet, Text } = require("@codemirror/state");
const { Decoration: RealDecoration } = require("@codemirror/view");

const editorInfoField = { _dateMarkField: "info" };
const editorLivePreviewField = { _dateMarkField: "live" };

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

// `range` mirrors CodeMirror so the incremental `additions` path is visible.
function stubRange(from, to = from) {
  return { from, to, value: this };
}

const StubDecoration = {
  none: { _decorationNone: true },
  replace: (spec) => ({ _decorationReplace: true, spec, ...spec, range: stubRange }),
  line: (spec) => ({ _decorationLine: true, spec, ...spec, range: stubRange }),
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

function stubSyntaxTree(state) {
  if (state && state._treeTag === "inline") {
    return {
      resolveInner: () => ({ name: "inline-code", parent: { name: "Document", parent: null } }),
    };
  }
  return { resolveInner: () => null };
}

class TestPlugin {
  constructor(app) {
    this.app = app;
  }
  addCommand() {}
  registerEditorExtension() {}
  registerMarkdownPostProcessor() {}
  registerEvent() {}
  registerMarkdownCodeBlockProcessor() {}
  registerInterval(handle) {
    return handle;
  }
}

function loadPluginModule() {
  const originalLoad = Module._load;
  Module._load = function loadWithMinuteStubs(request) {
    if (request === "obsidian") {
      return {
        MarkdownView: class {},
        Notice: class {},
        Platform: { isDesktopApp: true },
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
        ViewPlugin: { fromClass: (cls, options) => ({ cls, options }) },
        Decoration: StubDecoration,
        WidgetType: StubWidgetType,
      };
    }
    if (request === "@codemirror/language") {
      return { syntaxTree: stubSyntaxTree };
    }
    return originalLoad.call(this, request, ...Array.prototype.slice.call(arguments, 1));
  };
  const mainPath = require.resolve("../plugins/bob-ledger-tools/main.js");
  try {
    delete require.cache[mainPath];
    return require(mainPath);
  } finally {
    Module._load = originalLoad;
  }
}

const LedgerToolsPlugin = loadPluginModule();
const { helpers } = LedgerToolsPlugin;
const {
  dateMarkModel,
  buildDateMarkElement,
  dateMarkLeadText,
  dateMarkStrictTime,
  dateMarkInstantSources,
  dateMarkInstantResolverCalls,
  dateFamilyMarkSources,
  mapAndReplaceEditorDecorations,
} = helpers;

const TODAY = "2026-10-07";

// Conformance vectors (docs/date-marks.md §Conformance vectors).
const DT1 = "- [ ] #task Buy milk [created_at:: 2026-10-07T19:15] [created:: 2026-10-07]";
const DT2 = "- [ ] #task Call mom [created_at:: 2026-10-06T09:12] [created::2026-10-06] ^call";
const DT3 =
  "- [x] #task Call the dentist [closed_at:: 2026-10-07T19:42] [created_at:: 2026-10-07T19:15] [created::2026-10-07] [completion:: 2026-10-07]";
const DT4 = "- [-] #task Old idea [closed_at:: 2026-10-07T08:03] [created::2026-09-29] [cancelled:: 2026-10-07]";
const DT5 = "- [ ] #task Night shift [created_at:: 2026-10-07T00:00] [created::2026-10-07]";
const DT6 = "- [ ] #task Call [created_at:: 2026-10-07T09:30] [fresh:: 2026-10-07] [created::2026-10-07]";
const DT7 =
  "- [x] #task Report [closed_at:: 2026-10-07T10:05] [created_at:: 2026-10-05T08:00] [created::2026-10-05] [completion:: 2026-10-07]";
// DT8: the caret in the companion's leading space run.
const DT8 = "- [ ] #task Buy milk   [created_at:: 2026-10-07T19:15] [created:: 2026-10-07]";
const DN10 = "- [ ] #task A [created_at:: 2026-10-06T19:15] [created::2026-10-07]";
const DN11 = "- [ ] #task A [created_at:: 2026-10-07T09:00] [created_at:: 2026-10-07T09:30] [created::2026-10-07]";
const DN12 = "- [ ] #task A [closed_at:: 2026-10-07T10:00] [created::2026-10-01]";
const DN13 = "- [ ] #task Water [created_at:: 2026-10-07T09:00] [repeat:: every day] [created::2026-10-07]";
const DN14 = [
  "- [ ] #task A [created_at:: 2026-10-07 19:15] [created::2026-10-07]",
  "- [ ] #task A [created_at:: 2026-10-07T19:15:05] [created::2026-10-07]",
  "- [ ] #task A [created_at:: 2026-10-07T7:15] [created::2026-10-07]",
];
const DN15 = "- [ ] #task A [created::2026-10-07] [created_at:: 2026-10-07T19:15]";

function fieldSpan(line, text) {
  const start = line.indexOf(text);
  assert.ok(start !== -1, "missing " + text + " in " + line);
  return { start, end: start + text.length };
}

function fakeElementDoc() {
  const el = (tag) => ({
    tagName: tag,
    attrs: {},
    children: [],
    setAttribute(name, value) {
      this.attrs[name] = String(value);
    },
    appendChild(child) {
      this.children.push(child);
      return child;
    },
    addEventListener() {},
  });
  return {
    createElement: (tag) => el(tag),
    createTextNode: (value) => ({ text: String(value) }),
  };
}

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

function makeView({ lines, selection = [], treeTag = null }) {
  const doc = makeDoc(lines);
  return {
    visibleRanges: [{ from: 0, to: doc.length }],
    state: {
      doc,
      _treeTag: treeTag,
      selection: { ranges: selection },
      field: (field) => {
        if (field === editorLivePreviewField) {
          return true;
        }
        if (field === editorInfoField) {
          return { file: { path: "a.md" } };
        }
        return null;
      },
    },
    posAtDOM: () => 0,
    dispatch() {},
    focus() {},
  };
}

function pluginWithToday(today = TODAY) {
  const app = {
    vault: { getAbstractFileByPath: () => null, cachedRead: () => Promise.resolve(null) },
    workspace: {
      on: () => ({}),
      offref: () => {},
      onLayoutReady: () => {},
      getActiveFile: () => null,
      getLeavesOfType: () => [],
      trigger: () => {},
    },
    metadataCache: { on: () => ({}), getCache: () => ({}), getFirstLinkpathDest: () => null },
    commands: {},
    plugins: { plugins: {} },
  };
  const plugin = new LedgerToolsPlugin(app, {});
  plugin.dateMarksEnabled = true;
  plugin.dateMarksToday = () => today;
  return plugin;
}

const caret = (at) => [{ from: at, to: at }];

// Build one line and describe its decorations: the line attribute (or
// null) plus each range as `{ from, to, kind, label, tooltip, time, lead }`.
function build(line, { selection = [], treeTag = null, today = TODAY, additions } = {}) {
  const plugin = pluginWithToday(today);
  const options = additions ? { additions } : undefined;
  const result = plugin.buildDateMarkDecorations(makeView({ lines: [line], selection, treeTag }), options);
  const adds = result.adds || [];
  let instants = null;
  const ranges = [];
  for (const add of adds) {
    if (add.value._decorationLine) {
      assert.equal(add.from, 0, "the line attribute sits at line.from");
      assert.equal(add.to, 0);
      instants = add.value.attributes["data-bob-date-instants"];
      continue;
    }
    const widget = add.value.widget || null;
    ranges.push({
      from: add.from,
      to: add.to,
      kind: widget ? widget.model.field : "hidden",
      label: widget ? widget.model.label : null,
      tooltip: widget ? widget.model.tooltip : null,
      time: widget && widget.model.time !== undefined ? widget.model.time : null,
      lead: widget && widget.model.lead !== undefined ? widget.model.lead : null,
      fold: widget ? widget.foldLength : null,
    });
  }
  const lineIndex = adds.findIndex((add) => add.value._decorationLine);
  if (lineIndex !== -1) {
    assert.equal(lineIndex, 0, "the line attribute is added first");
  }
  for (let index = 1; index < adds.length; index += 1) {
    assert.ok(adds[index - 1].from <= adds[index].from, "ranges are added in order");
  }
  return { instants, ranges, adds };
}

// --- Lead time -------------------------------------------------------------

test("dateMarkLeadText follows the lead grammar (DT3, DT7, edges)", () => {
  assert.equal(dateMarkLeadText("2026-10-07T19:15", "2026-10-07T19:42"), "27m");
  assert.equal(dateMarkLeadText("2026-10-05T08:00", "2026-10-07T10:05"), "2d 2h");
  const base = "2026-10-07T00:00";
  const cases = [
    ["2026-10-07T00:00", "0m"],
    ["2026-10-07T00:59", "59m"],
    ["2026-10-07T01:00", "1h"],
    ["2026-10-07T01:01", "1h 1m"],
    ["2026-10-07T23:59", "23h 59m"],
    ["2026-10-08T00:00", "1d"],
    ["2026-10-08T00:59", "1d"],
    ["2026-10-08T01:30", "1d 1h"],
    ["2026-11-06T05:00", "30d 5h"],
  ];
  for (const [closed, expected] of cases) {
    assert.equal(dateMarkLeadText(base, closed), expected, closed);
  }
  // Close before create, a missing minute, or a malformed one: no lead.
  assert.equal(dateMarkLeadText("2026-10-07T19:42", "2026-10-07T19:15"), null);
  assert.equal(dateMarkLeadText(null, "2026-10-07T19:15"), null);
  assert.equal(dateMarkLeadText("2026-10-07T19:15", undefined), null);
  assert.equal(dateMarkLeadText("2026-10-07 19:15", "2026-10-07T19:42"), null);
  assert.equal(dateMarkLeadText("2026-10-07T7:15", "2026-10-07T19:42"), null);
  // Naive wall clock: a DST change never shifts the difference.
  assert.equal(dateMarkLeadText("2026-03-08T01:30", "2026-03-08T03:30"), "2h");
  assert.equal(dateMarkLeadText("2026-11-01T00:30", "2026-11-01T02:30"), "2h");
});

// --- Model -----------------------------------------------------------------

test("DT1/DT5 minute labels on the day of creation", () => {
  const dt1 = dateMarkModel("created", "2026-10-07", TODAY, { time: "19:15" });
  assert.equal(dt1.label, "19:15");
  assert.equal(dt1.when, "today");
  assert.equal(dt1.tooltip, "Created Wed, Oct 7 at 19:15 · today");
  assert.equal(dt1.time, "19:15");
  assert.equal(dt1.lead, null);
  const dt5 = dateMarkModel("created", "2026-10-07", TODAY, { time: "00:00" });
  assert.equal(dt5.label, "00:00");
  assert.equal(dt5.tooltip, "Created Wed, Oct 7 at 00:00 · today");
});

test("DT2/DT7 older days keep the label grammar and put the minute in the tooltip", () => {
  const dt2 = dateMarkModel("created", "2026-10-06", TODAY, { time: "09:12" });
  assert.equal(dt2.label, "yesterday");
  assert.equal(dt2.tooltip, "Created Tue, Oct 6 at 09:12 · yesterday");
  assert.equal(dt2.time, "09:12");
  const created = dateMarkModel("created", "2026-10-05", TODAY, { time: "08:00" });
  assert.equal(created.label, "Oct 5");
  assert.equal(created.tooltip, "Created Mon, Oct 5 at 08:00 · 2 days ago");
  const done = dateMarkModel("completion", "2026-10-07", TODAY, { time: "10:05", lead: "2d 2h" });
  assert.equal(done.label, "10:05");
  assert.equal(done.tooltip, "Done Wed, Oct 7 at 10:05 · today\n2d 2h after it was created");
  assert.equal(done.lead, "2d 2h");
});

test("DT3/DT4 close marks: lead line only with a created minute", () => {
  const dt3 = dateMarkModel("completion", "2026-10-07", TODAY, { time: "19:42", lead: "27m" });
  assert.equal(dt3.label, "19:42");
  assert.equal(dt3.tooltip, "Done Wed, Oct 7 at 19:42 · today\n27m after it was created");
  const dt4 = dateMarkModel("cancelled", "2026-10-07", TODAY, { time: "08:03" });
  assert.equal(dt4.label, "08:03");
  assert.equal(dt4.tooltip, "Cancelled Wed, Oct 7 at 08:03 · today");
  assert.equal(dt4.lead, null);
});

test("without options the model is byte-identical, key included", () => {
  for (const field of ["created", "scheduled", "completion", "cancelled"]) {
    for (const date of ["2026-10-07", "2026-10-06", "2026-10-09", "2025-12-30"]) {
      const plain = dateMarkModel(field, date, TODAY);
      assert.equal(plain.time, null);
      assert.equal(plain.lead, null);
      assert.equal(
        plain.key,
        JSON.stringify([field, date, plain.label, plain.when, plain.tooltip]),
      );
      for (const ignored of [undefined, null, {}, { time: "7:15" }, { time: "24:00" }, { time: "19:15:00" }, { lead: "27m" }]) {
        const same = dateMarkModel(field, date, TODAY, ignored);
        assert.equal(same.label, plain.label);
        assert.equal(same.tooltip, plain.tooltip);
        assert.equal(same.key, plain.key);
        assert.equal(same.time, null);
      }
    }
  }
});

test("a time applies only to created, completion, and cancelled; a lead only to a timed close", () => {
  const scheduled = dateMarkModel("scheduled", "2026-10-07", TODAY, { time: "19:15" });
  assert.equal(scheduled.label, "today");
  assert.equal(scheduled.time, null);
  const created = dateMarkModel("created", "2026-10-07", TODAY, { time: "19:15", lead: "27m" });
  assert.equal(created.lead, null);
  assert.equal(created.tooltip.indexOf("after it was created"), -1);
  for (const bad of ["27 m", "1d::", "27m\nx", "", 27]) {
    const done = dateMarkModel("completion", "2026-10-07", TODAY, { time: "19:42", lead: bad });
    assert.equal(done.lead, null, String(bad));
    assert.equal(done.tooltip, "Done Wed, Oct 7 at 19:42 · today");
  }
  assert.equal(dateMarkStrictTime("19:15"), "19:15");
  assert.equal(dateMarkStrictTime("23:59"), "23:59");
  for (const bad of ["7:15", "24:00", "19:60", "19:15:00", " 19:15", "1915", null]) {
    assert.equal(dateMarkStrictTime(bad), null, String(bad));
  }
});

test("time and lead feed the widget key and never put :: in a tooltip", () => {
  const plain = dateMarkModel("completion", "2026-10-07", TODAY);
  const timed = dateMarkModel("completion", "2026-10-07", TODAY, { time: "19:42" });
  const led = dateMarkModel("completion", "2026-10-07", TODAY, { time: "19:42", lead: "27m" });
  assert.notEqual(plain.key, timed.key);
  assert.notEqual(timed.key, led.key);
  for (const model of [timed, led]) {
    assert.equal(model.tooltip.indexOf("::"), -1);
    assert.equal(model.key.indexOf("::"), -1);
  }
});

test("buildDateMarkElement adds data-time and data-lead only for minute models", () => {
  const doc = fakeElementDoc();
  const plain = buildDateMarkElement(doc, dateMarkModel("created", "2026-10-07", TODAY), {});
  assert.equal(plain.attrs["data-time"], undefined);
  assert.equal(plain.attrs["data-lead"], undefined);
  assert.deepEqual(Object.keys(plain.attrs), [
    "class",
    "data-field",
    "data-date",
    "data-when",
    "data-fold-space",
    "role",
    "aria-label",
    "data-tooltip-position",
  ]);
  const created = buildDateMarkElement(
    doc,
    dateMarkModel("created", "2026-10-07", TODAY, { time: "19:15" }),
    { foldSpace: true },
  );
  assert.equal(created.attrs["data-time"], "19:15");
  assert.equal(created.attrs["data-lead"], undefined);
  assert.equal(created.attrs["aria-label"], "Created Wed, Oct 7 at 19:15 · today");
  assert.equal(created.children[1].children[0].text, "19:15");
  const done = buildDateMarkElement(
    doc,
    dateMarkModel("completion", "2026-10-07", TODAY, { time: "19:42", lead: "27m" }),
    {},
  );
  assert.equal(done.attrs["data-time"], "19:42");
  assert.equal(done.attrs["data-lead"], "27m");
  assert.equal(done.attrs["aria-label"], "Done Wed, Oct 7 at 19:42 · today\n27m after it was created");
  for (const value of Object.values(done.attrs)) {
    assert.equal(value.indexOf("::"), -1);
  }
  // A forged model cannot smuggle a bad time or lead into attributes.
  const forged = buildDateMarkElement(
    doc,
    { ...dateMarkModel("created", "2026-10-07", TODAY), time: "7:15", lead: "x::y" },
    {},
  );
  assert.equal(forged.attrs["data-time"], undefined);
  assert.equal(forged.attrs["data-lead"], undefined);
});

// --- Companion locator -----------------------------------------------------

test("dateMarkInstantSources locates each valid companion's exact span", () => {
  const dt1 = dateMarkInstantSources(DT1);
  assert.equal(dt1.length, 1);
  assert.deepEqual({ ...dt1[0] }, {
    key: "created_at",
    partner: "created",
    minute: "2026-10-07T19:15",
    time: "19:15",
    ...(() => {
      const span = fieldSpan(DT1, "[created_at:: 2026-10-07T19:15]");
      return { fieldStart: span.start, fieldEnd: span.end };
    })(),
  });
  const dt3 = dateMarkInstantSources(DT3);
  assert.deepEqual(dt3.map((entry) => [entry.key, entry.partner, entry.time]), [
    ["closed_at", "completion", "19:42"],
    ["created_at", "created", "19:15"],
  ]);
  assert.equal(DT3.slice(dt3[0].fieldStart, dt3[0].fieldEnd), "[closed_at:: 2026-10-07T19:42]");
  const dt4 = dateMarkInstantSources(DT4);
  assert.deepEqual(dt4.map((entry) => [entry.key, entry.partner]), [["closed_at", "cancelled"]]);
  // The paren form and padding spaces are part of the span.
  const paren = "- [ ] #task A (created_at::  2026-10-07T19:15 ) [created::2026-10-07]";
  const located = dateMarkInstantSources(paren);
  assert.equal(located.length, 1);
  assert.equal(paren.slice(located[0].fieldStart, located[0].fieldEnd), "(created_at::  2026-10-07T19:15 )");
  // Inline code before the companion never shifts the span.
  const coded = "- [ ] #task A `x [y]` [created_at:: 2026-10-07T19:15] [created::2026-10-07]";
  const codeSpan = dateMarkInstantSources(coded);
  assert.equal(coded.slice(codeSpan[0].fieldStart, codeSpan[0].fieldEnd), "[created_at:: 2026-10-07T19:15]");
});

test("DN10-DN15 locate no companion", () => {
  for (const line of [DN10, DN11, DN12, DN13, ...DN14, DN15]) {
    assert.deepEqual(Array.from(dateMarkInstantSources(line)), [], line);
  }
});

test("a line without _at:: never calls taskInstants", () => {
  const before = dateMarkInstantResolverCalls();
  for (const line of [
    "- [ ] #task Buy milk [created:: 2026-10-07]",
    "- [x] #task Review skill [created:: 2026-08-29]  [completion:: 2026-09-03] ^review",
    "- [ ] #task Water [repeat:: every day] [created::2026-10-07]",
    "- [ ] plain [scheduled:: 2026-10-09]",
    "",
  ]) {
    assert.deepEqual(Array.from(dateMarkInstantSources(line)), []);
    build(line);
  }
  assert.equal(dateMarkInstantResolverCalls(), before);
  dateMarkInstantSources(DT1);
  assert.equal(dateMarkInstantResolverCalls(), before + 1);
  // A spaced key still passes the pre-check (the resolver then rejects it).
  dateMarkInstantSources("- [ ] #task A [created_at :: 2026-10-07T19:15] [created::2026-10-07]");
  assert.equal(dateMarkInstantResolverCalls(), before + 2);
});

// --- Live Preview ----------------------------------------------------------

test("DT1 adjacent: one decoration from the companion's space run through created", () => {
  const companion = fieldSpan(DT1, "[created_at:: 2026-10-07T19:15]");
  const partner = fieldSpan(DT1, "[created:: 2026-10-07]");
  const { instants, ranges } = build(DT1);
  assert.equal(instants, "created_at created");
  assert.equal(ranges.length, 1);
  assert.deepEqual(
    { from: ranges[0].from, to: ranges[0].to, fold: ranges[0].fold },
    { from: companion.start - 1, to: partner.end, fold: 1 },
  );
  assert.equal(ranges[0].kind, "created");
  assert.equal(ranges[0].label, "19:15");
  assert.equal(ranges[0].time, "19:15");
  assert.equal(ranges[0].tooltip, "Created Wed, Oct 7 at 19:15 · today");
});

test("DT1 pair reveal: a caret in the companion, the partner, or the gap reveals both", () => {
  const companion = fieldSpan(DT1, "[created_at:: 2026-10-07T19:15]");
  const partner = fieldSpan(DT1, "[created:: 2026-10-07]");
  for (const at of [
    companion.start,
    companion.start + 5,
    companion.end,
    companion.end + 1,
    partner.start,
    partner.start + 4,
    partner.end,
  ]) {
    const { instants, ranges } = build(DT1, { selection: caret(at) });
    assert.deepEqual(ranges, [], "caret " + at);
    assert.equal(instants, "created_at created", "the repair exclusion stays while revealed");
  }
  // A selection that only touches the span reveals it too.
  const across = build(DT1, { selection: [{ from: 2, to: companion.start }] });
  assert.deepEqual(across.ranges, []);
  // A caret elsewhere on the line keeps the pair folded.
  const away = build(DT1, { selection: caret(3) });
  assert.equal(away.ranges.length, 1);
});

test("DT8 caret in the companion's leading run keeps the mark and folds no spaces", () => {
  const companion = fieldSpan(DT8, "[created_at:: 2026-10-07T19:15]");
  const partner = fieldSpan(DT8, "[created:: 2026-10-07]");
  // The vector's offsets: `[23, 77)` at fold 0, `[20, 77)` at fold 3.
  assert.deepEqual([companion.start, partner.end], [23, 77]);
  const rest = build(DT8);
  assert.deepEqual(
    rest.ranges.map((range) => [range.from, range.to, range.fold]),
    [[companion.start - 3, partner.end, 3]],
  );
  for (const at of [companion.start - 2, companion.start - 1]) {
    const inRun = build(DT8, { selection: caret(at) });
    assert.deepEqual(
      inRun.ranges.map((range) => [range.from, range.to, range.fold, range.label]),
      [[companion.start, partner.end, 0, "19:15"]],
    );
  }
  // The run's first space is outside the fold: nothing changes.
  const atRunStart = build(DT8, { selection: caret(companion.start - 3) });
  assert.equal(atRunStart.ranges[0].fold, 3);
});

test("DT2 an older day keeps its label and carries the minute", () => {
  const companion = fieldSpan(DT2, "[created_at:: 2026-10-06T09:12]");
  const partner = fieldSpan(DT2, "[created::2026-10-06]");
  const { instants, ranges } = build(DT2);
  assert.equal(instants, "created_at created");
  assert.deepEqual(
    ranges.map((range) => [range.from, range.to, range.label, range.tooltip]),
    [[companion.start - 1, partner.end, "yesterday", "Created Tue, Oct 6 at 09:12 · yesterday"]],
  );
});

test("DT3 created folds adjacent; closed_at hides separately and pair-links with completion", () => {
  const closedAt = fieldSpan(DT3, "[closed_at:: 2026-10-07T19:42]");
  const createdAt = fieldSpan(DT3, "[created_at:: 2026-10-07T19:15]");
  const created = fieldSpan(DT3, "[created::2026-10-07]");
  const completion = fieldSpan(DT3, "[completion:: 2026-10-07]");
  const { instants, ranges } = build(DT3);
  assert.equal(instants, "closed_at completion created_at created");
  assert.deepEqual(
    ranges.map((range) => [range.from, range.to, range.kind, range.label]),
    [
      [closedAt.start - 1, closedAt.end, "hidden", null],
      [createdAt.start - 1, created.end, "created", "19:15"],
      [completion.start - 1, completion.end, "completion", "19:42"],
    ],
  );
  assert.equal(ranges[2].tooltip, "Done Wed, Oct 7 at 19:42 · today\n27m after it was created");
  assert.equal(ranges[2].lead, "27m");
  // A caret in either close piece reveals both; created stays folded.
  for (const at of [closedAt.start, closedAt.end - 3, completion.start, completion.end]) {
    const revealed = build(DT3, { selection: caret(at) });
    assert.deepEqual(
      revealed.ranges.map((range) => [range.from, range.to, range.kind]),
      [[createdAt.start - 1, created.end, "created"]],
      "caret " + at,
    );
  }
  // A caret in the created pair leaves the close pair folded.
  const createdCaret = build(DT3, { selection: caret(createdAt.start + 2) });
  assert.deepEqual(
    createdCaret.ranges.map((range) => range.kind),
    ["hidden", "completion"],
  );
});

test("DT4 cancelled carries the minute with no lead; created keeps its plain day", () => {
  const closedAt = fieldSpan(DT4, "[closed_at:: 2026-10-07T08:03]");
  const { instants, ranges } = build(DT4);
  assert.equal(instants, "closed_at cancelled");
  assert.deepEqual(
    ranges.map((range) => [range.kind, range.label, range.time]),
    [
      ["hidden", null, null],
      ["created", "Sep 29", null],
      ["cancelled", "08:03", "08:03"],
    ],
  );
  assert.deepEqual([ranges[0].from, ranges[0].to], [closedAt.start - 1, closedAt.end]);
  assert.equal(ranges[2].tooltip, "Cancelled Wed, Oct 7 at 08:03 · today");
  assert.equal(ranges[1].tooltip, "Created Tue, Sep 29 · 8 days ago");
});

test("DT5 midnight is a real minute", () => {
  const { ranges } = build(DT5);
  assert.equal(ranges.length, 1);
  assert.equal(ranges[0].label, "00:00");
  assert.equal(ranges[0].tooltip, "Created Wed, Oct 7 at 00:00 · today");
});

test("DT6 stale-host order: created_at folds separately and pair-links with created", () => {
  const createdAt = fieldSpan(DT6, "[created_at:: 2026-10-07T09:30]");
  const created = fieldSpan(DT6, "[created::2026-10-07]");
  const fresh = fieldSpan(DT6, "[fresh:: 2026-10-07]");
  const { instants, ranges } = build(DT6);
  assert.equal(instants, "created_at created");
  assert.deepEqual(
    ranges.map((range) => [range.from, range.to, range.kind, range.label]),
    [
      [createdAt.start - 1, createdAt.end, "hidden", null],
      [created.start - 1, created.end, "created", "09:30"],
    ],
  );
  // The fresh field is never inside a date-mark range.
  for (const range of ranges) {
    assert.ok(range.to <= fresh.start - 1 || range.from >= fresh.end);
  }
  for (const at of [createdAt.start, createdAt.end, created.start, created.end]) {
    assert.deepEqual(build(DT6, { selection: caret(at) }).ranges, [], "caret " + at);
  }
  // The caret on the fresh field reveals neither piece.
  assert.equal(build(DT6, { selection: caret(fresh.start + 2) }).ranges.length, 2);
  // The companion's own leading run unfolds only the companion piece.
  const twoSpaces = DT6.replace(" [created_at::", "  [created_at::");
  const moved = fieldSpan(twoSpaces, "[created_at:: 2026-10-07T09:30]");
  const inRun = build(twoSpaces, { selection: caret(moved.start - 1) });
  assert.deepEqual(
    inRun.ranges.map((range) => [range.from, range.kind]),
    [
      [moved.start, "hidden"],
      [fieldSpan(twoSpaces, "[created::2026-10-07]").start - 1, "created"],
    ],
  );
});

test("DT7 close lead spans days; created shows its day with the minute in the tooltip", () => {
  const { instants, ranges } = build(DT7);
  assert.equal(instants, "closed_at completion created_at created");
  assert.deepEqual(
    ranges.map((range) => [range.kind, range.label]),
    [
      ["hidden", null],
      ["created", "Oct 5"],
      ["completion", "10:05"],
    ],
  );
  assert.equal(ranges[1].tooltip, "Created Mon, Oct 5 at 08:00 · 2 days ago");
  assert.equal(ranges[2].tooltip, "Done Wed, Oct 7 at 10:05 · today\n2d 2h after it was created");
});

test("DN10-DN15: no companion decoration, plain partner day, no line attribute", () => {
  const expectations = [
    [DN10, [["created", "today"]]],
    [DN11, [["created", "today"]]],
    [DN12, [["created", "Oct 1"]]],
    [DN13, [["repeat", null], ["created", "today"]]],
    ...DN14.map((line) => [line, [["created", "today"]]]),
    [DN15, [["created", "today"]]],
  ];
  for (const [line, expected] of expectations) {
    const { instants, ranges } = build(line);
    assert.equal(instants, null, line);
    assert.deepEqual(
      ranges.map((range) => [range.kind, range.kind === "repeat" ? null : range.label]),
      expected,
      line,
    );
    for (const range of ranges) {
      assert.equal(range.time, null, line);
      // No range covers any companion field.
      const companionStart = line.indexOf("_at::") === -1 ? -1 : line.lastIndexOf("[", line.indexOf("_at::"));
      assert.ok(companionStart === -1 || range.to <= companionStart || range.from > companionStart, line);
    }
  }
});

test("the line attribute names only valid keys when one companion is invalid", () => {
  // closed_at on an open line is invalid; created_at stays valid.
  const line = "- [ ] #task A [closed_at:: 2026-10-07T10:00] [created_at:: 2026-10-07T09:00] [created::2026-10-07]";
  const { instants, ranges } = build(line);
  assert.equal(instants, "created_at created");
  assert.deepEqual(ranges.map((range) => [range.kind, range.label]), [["created", "09:00"]]);
  assert.ok(ranges[0].from >= line.indexOf("[closed_at::") + "[closed_at:: 2026-10-07T10:00]".length);
});

test("a partner without a mark source or in code leaves the companion undecorated", () => {
  // The date-mark gate counts the code occurrence; the resolver masks it.
  const gated = "- [ ] #task A `[created:: 2026-10-01]` [created_at:: 2026-10-07T09:00] [created::2026-10-07]";
  assert.equal(dateMarkInstantSources(gated).length, 1);
  assert.deepEqual(
    Array.from(dateFamilyMarkSources(gated)).filter((source) => source.field === "created"),
    [],
  );
  const plain = build(gated);
  assert.equal(plain.instants, null);
  assert.deepEqual(plain.ranges, []);
  const coded = build(DT1, { treeTag: "inline" });
  assert.equal(coded.instants, null);
  assert.deepEqual(coded.ranges, []);
});

test("a partner before its companion folds as a separated pair", () => {
  const line = "- [ ] #task [created:: 2026-10-07] Buy [created_at:: 2026-10-07T09:00] [scheduled:: 2026-10-09]";
  assert.equal(dateMarkInstantSources(line).length, 1);
  const created = fieldSpan(line, "[created:: 2026-10-07]");
  const createdAt = fieldSpan(line, "[created_at:: 2026-10-07T09:00]");
  const { instants, ranges } = build(line);
  assert.equal(instants, "created_at created");
  assert.deepEqual(
    ranges.map((range) => [range.from, range.to, range.kind, range.label]),
    [
      [created.start - 1, created.end, "created", "09:00"],
      [createdAt.start - 1, createdAt.end, "hidden", null],
      [fieldSpan(line, "[scheduled:: 2026-10-09]").start - 1, line.length, "scheduled", "Fri"],
    ],
  );
  assert.deepEqual(build(line, { selection: caret(createdAt.start) }).ranges.map((range) => range.kind), ["scheduled"]);
});

test("every planned range reaches the incremental additions", () => {
  const additions = [];
  const { adds } = build(DT3, { additions });
  assert.equal(additions.length, adds.length);
  assert.deepEqual(
    additions.map((range) => [range.from, range.to]),
    adds.map((add) => [add.from, add.to]),
  );
});

test("the line attribute is replaced on dirty lines by the incremental mapper", () => {
  const doc = Text.of(["- [ ] a", DT1, "- [ ] c"]);
  const line2 = doc.line(2);
  const attr = (value) => RealDecoration.line({ attributes: { "data-bob-date-instants": value } });
  const hidden = RealDecoration.replace({});
  const previous = RangeSet.of(
    [attr("created_at created").range(line2.from), hidden.range(line2.from + 5, line2.from + 8)],
    true,
  );
  const next = mapAndReplaceEditorDecorations(
    previous,
    null,
    [{ fromLine: 2, toLine: 2, from: line2.from, to: line2.to }],
    [attr("closed_at completion").range(line2.from)],
  );
  const seen = [];
  next.between(0, doc.length, (from, to, value) => {
    seen.push([from, to, value.spec.attributes ? value.spec.attributes["data-bob-date-instants"] : "replace"]);
  });
  assert.deepEqual(seen, [[line2.from, line2.from, "closed_at completion"]]);
});

test("legacy lines render exactly as before", () => {
  const lines = [
    "- [ ] #task Buy milk [created:: 2026-10-07]",
    "- [x] #task Review skill [created:: 2026-08-29]  [completion:: 2026-09-03] ^review",
    "- [?] #task Brush teeth [repeat:: every day] [created:: 2026-10-07] [scheduled:: 2026-10-08]",
  ];
  for (const line of lines) {
    const { instants, ranges } = build(line);
    assert.equal(instants, null);
    const expected = Array.from(dateFamilyMarkSources(line)).map((source) => [
      source.fieldStart - source.foldLength,
      source.fieldEnd,
    ]);
    assert.deepEqual(ranges.map((range) => [range.from, range.to]), expected, line);
    for (const range of ranges) {
      assert.equal(range.time, null);
    }
  }
});

// --- api.dateMarks ---------------------------------------------------------

test("RA2 api.dateMarks passes the time option through model and render", () => {
  const plugin = pluginWithToday();
  const api = plugin.dateMarksApi();
  assert.deepEqual(Array.from(api.fields), ["created", "scheduled", "completion", "cancelled"]);
  assert.equal(api.version, 1);
  const doc = fakeElementDoc();
  const host = { ...doc.createElement("div"), ownerDocument: doc };
  const el = api.render(host, "created", "2026-10-07", { time: "19:15" });
  assert.ok(el);
  assert.equal(el.attrs["data-time"], "19:15");
  assert.equal(el.attrs["aria-label"], "Created Wed, Oct 7 at 19:15 · today");
  assert.equal(el.children[1].children[0].text, "19:15");
  const plain = api.render(host, "created", "2026-10-07", { time: "7:15" });
  assert.equal(plain.attrs["data-time"], undefined);
  assert.equal(plain.children[1].children[0].text, "today");
  const model = api.model("created", "2026-10-07", { time: "19:15" });
  assert.equal(model.label, "19:15");
  assert.equal(model.time, "19:15");
  // Only `time` passes through: a lead is never accepted from the api.
  assert.equal(api.model("completion", "2026-10-07", { time: "19:42", lead: "27m" }).lead, null);
  assert.equal(api.model("created", "2026-10-07").label, "today");
  assert.equal(api.model("scheduled", "2026-10-07", { time: "19:15" }).label, "today");
});

// --- styles.css ------------------------------------------------------------

test("styles.css repair flag covers companions and skips folding pairs", () => {
  const css = fs.readFileSync(
    path.join(__dirname, "..", "plugins", "bob-ledger-tools", "styles.css"),
    "utf8",
  );
  const rule = css
    .split("\n")
    .find(
      (line) =>
        line.startsWith("body.bob-date-marks .markdown-source-view.is-live-preview .dataview.inline-field:has(") &&
        line.includes('[data-dv-norm-key="created_at"]'),
    );
  assert.ok(rule, "the Live Preview repair flag names created_at");
  assert.ok(rule.includes('[data-dv-norm-key="closed_at"]'));
  for (const key of ["created", "scheduled", "completion", "cancelled", "repeat"]) {
    assert.ok(rule.includes('[data-dv-norm-key="' + key + '"]'), key);
  }
  // Each pairable key is skipped only inside a line that names it.
  assert.ok(rule.includes(":not(:where("));
  for (const key of ["created_at", "created", "closed_at", "completion", "cancelled"]) {
    assert.ok(
      rule.includes(
        '.cm-line[data-bob-date-instants~="' + key + '"] .dataview.inline-field:has(> [data-dv-key="' + key + '"])',
      ),
      key,
    );
  }
  for (const key of ["scheduled", "repeat"]) {
    assert.equal(rule.indexOf('data-bob-date-instants~="' + key + '"'), -1, key);
  }
});
