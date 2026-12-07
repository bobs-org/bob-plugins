// Tests for the bob-ledger-tools `## Gaps` section paint
// (`obsidian_section`). The model is pure: join geometry arrives from
// bob's `day_span` block, the parser twin owns the rows, and ghost rows
// are decoration that never write. Contract: bob-cli `docs/gap-notes.md`.
require("./hermetic-bob-env.cjs");
const assert = require("node:assert/strict");
const Module = require("node:module");
const test = require("node:test");
const { ChangeSet, EditorSelection, Text } = require("@codemirror/state");
const { ModalStub } = require("./modal-harness.cjs");

class TestModal extends ModalStub {}
class TestNotice {
  constructor(message) {
    TestNotice.messages.push(String(message));
  }
}
TestNotice.messages = [];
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
const testStateField = {
  define: (config) => ({ kind: "state-field", config }),
};
const testDecoration = (kind, spec = {}) => ({ kind, ...spec });
const testDecorationApi = {
  none: { kind: "none" },
  line: (spec) => testDecoration("line", spec),
  replace: (spec) => testDecoration("replace", spec),
  widget: (spec) => testDecoration("widget", spec),
};
const testViewPlugin = {
  fromClass: (cls, options) => ({ cls, options }),
};
const originalLoad = Module._load;
Module._load = function loadGapSectionObsidian(request, parent, isMain) {
  if (request === "obsidian") {
    return {
      MarkdownView: class TestMarkdownView {},
      MarkdownRenderer: { render: () => Promise.resolve() },
      Modal: TestModal,
      Notice: TestNotice,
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
      StateField: testStateField,
    };
  }
  if (request === "@codemirror/view") {
    return {
      EditorView: {
        updateListener: { of: (listener) => ({ listener }) },
        decorations: { from: (field, get) => ({ kind: "decorations-from", field, get }) },
      },
      keymap: { of: (value) => value },
      ViewPlugin: testViewPlugin,
      Decoration: testDecorationApi,
      WidgetType: class TestWidgetType {},
    };
  }
  return originalLoad.call(this, request, parent, isMain);
};
const LedgerToolsPlugin = require("../plugins/bob-ledger-tools/main.js");
const { helpers } = require("./ledger-tools-harness.cjs");

function fakeEl(tag) {
  const attrs = {};
  const el = {
    tag,
    attrs,
    children: [],
    textContent: "",
    handlers: {},
    setAttribute: (key, value) => {
      attrs[key] = String(value);
    },
    getAttribute: (key) =>
      Object.prototype.hasOwnProperty.call(attrs, key)
        ? attrs[key]
        : null,
    removeAttribute: (key) => {
      delete attrs[key];
    },
    appendChild: (child) => {
      el.children.push(child);
      return child;
    },
    addEventListener: (name, handler) => {
      el.handlers[name] = handler;
    },
    classList: {
      add: () => {},
      remove: () => {},
      contains: () => false,
    },
  };
  return el;
}

function fakeDoc() {
  return {
    createElement: (tag) => fakeEl(tag),
  };
}

function sampleSegments() {
  return [
    {
      kind: "session",
      start: "10:00",
      end: "10:45",
      minutes: 45,
      notes: [],
    },
    {
      kind: "gap",
      start: "10:45",
      end: "13:15",
      minutes: 150,
      notes: [
        {
          at: "11:15",
          text: "lunch + school pickup",
          line: 12,
          start: "10:45",
          end: "13:15",
          minutes: 150,
        },
      ],
    },
    {
      kind: "gap",
      start: "14:15",
      end: "14:50",
      minutes: 35,
      notes: [],
    },
    {
      kind: "gap",
      start: "15:00",
      end: "15:10",
      minutes: 10,
      notes: [],
    },
  ];
}

function sampleBlock() {
  return {
    gap_notes: {
      noted: 1,
      noteworthy: 3,
      noted_minutes: 150,
      empty_count: 1,
      threshold_minutes: 15,
      empty: [
        { at: "1415", line: 22, start: "14:15", end: "14:50", minutes: 35 },
      ],
      stale_empty: [
        { at: "0905", line: 11, reason: "noted" },
      ],
      covered: [
        {
          at: "09:00",
          text: "standup coffee",
          line: 10,
          session: {
            name: "MEET",
            start: "08:30",
            end: "09:30",
            line: 4,
          },
        },
      ],
      outside: [
        {
          at: "07:00",
          text: "early pages",
          line: 8,
          reason: "before_span",
        },
      ],
      display: {
        summary: "\u25CB 1 of 3 noted \u00B7 2h 30m of 3h 35m",
      },
    },
  };
}

test("gap section minutes mirror bob format_minutes", () => {
  assert.equal(helpers.gapSectionFormatMinutes(0), "0m");
  assert.equal(helpers.gapSectionFormatMinutes(35), "35m");
  assert.equal(helpers.gapSectionFormatMinutes(59), "59m");
  assert.equal(helpers.gapSectionFormatMinutes(60), "1h 00m");
  assert.equal(helpers.gapSectionFormatMinutes(120), "2h 00m");
  assert.equal(helpers.gapSectionFormatMinutes(150), "2h 30m");
  assert.equal(helpers.gapSectionFormatMinutes(295), "4h 55m");
  assert.equal(helpers.gapSectionFormatMinutes(-3), "0m");
  assert.equal(helpers.gapSectionFormatMinutes("nope"), "0m");
});

test("gap section pins normalize to quiet HH:MM and compact HHMM", () => {
  assert.equal(helpers.gapSectionColonPin("0845"), "08:45");
  assert.equal(helpers.gapSectionColonPin("8:45"), "08:45");
  assert.equal(helpers.gapSectionColonPin(845), "14:05");
  assert.equal(helpers.gapSectionColonPin("2530"), null);
  assert.equal(helpers.gapSectionColonPin("nope"), null);
  assert.equal(helpers.gapSectionCompactPin("14:15"), "1415");
  assert.equal(helpers.gapSectionCompactPin("0845"), "0845");
  assert.equal(helpers.gapSectionCompactPin("25:00"), null);
});

test("gap section decode keeps covered, outside, threshold, and summary", () => {
  const decoded = helpers.gapSectionDecodeNotes(sampleBlock());
  assert.equal(decoded.noted, 1);
  assert.equal(decoded.noteworthy, 3);
  assert.equal(decoded.emptyCount, 1);
  assert.deepEqual(decoded.empty, [
    { at: "1415", line: 22, start: "14:15", end: "14:50", minutes: 35 },
  ]);
  assert.deepEqual(decoded.staleEmpty, [
    { at: "0905", line: 11, reason: "noted" },
  ]);
  assert.equal(decoded.thresholdMinutes, 15);
  assert.equal(
    decoded.summary,
    "\u25CB 1 of 3 noted \u00B7 2h 30m of 3h 35m",
  );
  assert.equal(decoded.covered.length, 1);
  assert.equal(decoded.covered[0].sessionName, "MEET");
  assert.equal(decoded.outside.length, 1);
  assert.equal(decoded.outside[0].reason, "before_span");
  assert.equal(helpers.gapSectionDecodeNotes({}), null);
  assert.equal(helpers.gapSectionDecodeNotes(null), null);
});

test("gap section locate uses the canonical pin regardless of line or phrase", () => {
  const segments = sampleSegments();
  const decoded = helpers.gapSectionDecodeNotes(sampleBlock());
  const byPin = helpers.gapSectionLocateNote(
    { kind: "note", minutes: 675, hhmm: "1115", text: "lunch + school pickup", line: 12 },
    segments,
    decoded,
  );
  assert.equal(byPin.kind, "attached");
  assert.equal(byPin.note.start, "10:45");
  assert.equal(byPin.note.end, "13:15");
  const editedText = helpers.gapSectionLocateNote(
    { kind: "note", minutes: 675, hhmm: "1115", text: "edited phrase", line: 99 },
    segments,
    decoded,
  );
  assert.equal(editedText.kind, "attached");
  assert.equal(helpers.gapSectionLocateNote(
    { kind: "note", minutes: 720, hhmm: "1200", text: "lunch + school pickup", line: 12 },
    segments,
    decoded,
  ), null, "a matching line never substitutes for a different pin");
  const covered = helpers.gapSectionLocateNote(
    { kind: "note", minutes: 540, hhmm: "0900", text: "renamed", line: 99 },
    segments,
    decoded,
  );
  assert.equal(covered.kind, "covered");
  assert.equal(covered.entry.sessionName, "MEET");
  const outside = helpers.gapSectionLocateNote(
    { kind: "note", minutes: 420, hhmm: "0700", text: "renamed too", line: 99 },
    segments,
    decoded,
  );
  assert.equal(outside.kind, "outside");
  const missing = helpers.gapSectionLocateNote(
    { kind: "note", minutes: 855, hhmm: "1415", text: "unmatched", line: 14 },
    segments,
    decoded,
  );
  assert.equal(missing, null);
});

test("gap section row paint covers noted, covered, outside, and diagnostics", () => {
  const segments = sampleSegments();
  const decoded = helpers.gapSectionDecodeNotes(sampleBlock());
  const noted = helpers.gapSectionRowPaint(
    { kind: "note", minutes: 675, hhmm: "1115", text: "lunch + school pickup", line: 12 },
    helpers.gapSectionLocateNote(
      { kind: "note", minutes: 675, hhmm: "1115", text: "lunch + school pickup", line: 12 },
      segments,
      decoded,
    ),
  );
  assert.equal(noted.tone, "noted");
  assert.equal(noted.pill, "10:45\u201313:15 \u00B7 2h 30m");
  assert.equal(noted.pin, "11:15");
  const covered = helpers.gapSectionRowPaint(
    { kind: "note", minutes: 540, hhmm: "0900", text: "standup coffee", line: 10 },
    { kind: "covered", entry: decoded.covered[0] },
  );
  assert.equal(covered.tone, "covered");
  assert.equal(covered.label, "covered by MEET");
  const outside = helpers.gapSectionRowPaint(
    { kind: "note", minutes: 420, hhmm: "0700", text: "early pages", line: 8 },
    { kind: "outside", entry: decoded.outside[0] },
  );
  assert.equal(outside.tone, "outside");
  assert.equal(outside.label, "before the first session");
  assert.equal(
    helpers.gapSectionOutsideLabel("after_span"),
    "after the last session",
  );
  assert.equal(helpers.gapSectionOutsideLabel("future"), "in the future");
  assert.equal(helpers.gapSectionOutsideLabel("no_span"), "no span that day");
  const plain = helpers.gapSectionRowPaint(
    { kind: "note", minutes: 675, hhmm: "1115", text: "lunch", line: 12 },
    null,
  );
  assert.equal(plain.tone, "plain");
  assert.equal(plain.pin, "11:15");
  assert.equal(
    helpers.gapSectionRowPaint({ kind: "malformed", line: 20 }, null).label,
    "needs **HHMM** text",
  );
  assert.equal(
    helpers.gapSectionRowPaint(
      { kind: "malformed", line: 20, malformedReason: "indented" },
      null,
    ).label,
    "indented \u2014 column 0 only",
  );
  assert.equal(
    helpers.gapSectionRowPaint(
      { kind: "note", line: 20, minutes: 600, hhmm: "1000", text: "x", tooLong: true },
      null,
    ).tone,
    "muted",
  );
  assert.equal(
    helpers.gapSectionRowPaint(
      {
        kind: "note",
        line: 21,
        minutes: 600,
        hhmm: "1000",
        text: "x",
        duplicatePin: true,
      },
      null,
    ).label,
    "duplicate pin \u2014 first owns the slice",
  );
  const needsNoteRow = { kind: "empty", line: 22, minutes: 855, hhmm: "1415" };
  const needsNote = helpers.gapSectionRowPaint(
    needsNoteRow,
    helpers.gapSectionLocateEmpty(needsNoteRow, decoded),
  );
  assert.equal(needsNote.tone, "needs-note");
  assert.equal(needsNote.pill, "needs a note · 14:15–14:50 · 35m");
  assert.equal(needsNote.pin, "14:15");
  const staleRow = { kind: "empty", line: 11, minutes: 545, hhmm: "0905" };
  const stale = helpers.gapSectionRowPaint(
    staleRow,
    helpers.gapSectionLocateEmpty(staleRow, decoded),
  );
  assert.equal(stale.tone, "stale");
  assert.equal(stale.label, "noted · bob gaps sync");
});

test("gap section ghosts list only unnoted gaps at or above the threshold", () => {
  const ghosts = helpers.gapSectionGhosts(sampleSegments(), 15);
  assert.equal(ghosts.length, 1);
  assert.equal(ghosts[0].pin, "1415");
  assert.equal(ghosts[0].label, "\uFF0B 14:15\u201314:50 \u00B7 35m");
  assert.deepEqual(helpers.gapSectionGhosts(sampleSegments(), 60), []);
  assert.deepEqual(helpers.gapSectionGhosts(sampleSegments(), null), []);
  assert.deepEqual(helpers.gapSectionGhosts([], 15), []);
  const live = helpers.gapSectionGhosts([], 15, { kind: "open_gap", since: "16:00", minutes: 20 });
  assert.deepEqual(live.map((row) => [row.kind, row.pin, row.label]), [
    ["open", "1600", "open · 16:00–now · 20m"],
  ]);
});

test("gap section builders stay listener-free except the ghost row", () => {
  const doc = fakeDoc();
  const pill = helpers.buildGapSectionPillElement(doc, {
    tone: "noted",
    text: "10:45\u201313:15 \u00B7 2h 30m",
  });
  assert.equal(pill.attrs.class, "bob-gap-pill bob-gap-pill--noted");
  assert.equal(
    pill.attrs["data-bob-gap-pill"],
    "10:45\u201313:15 \u00B7 2h 30m",
  );
  assert.equal(pill.textContent, "");
  assert.equal(helpers.buildGapSectionPillElement(doc, { tone: "nope", text: "x" }), null);
  const chip = helpers.buildGapSectionHeadingChipElement(
    doc,
    "\u25CB 1 of 3 noted",
  );
  assert.equal(chip.attrs.class, "bob-gap-heading-chip");
  assert.equal(
    chip.attrs["data-bob-gap-heading-summary"],
    "\u25CB 1 of 3 noted",
  );
  const pin = helpers.buildGapSectionPinElement(doc, "11:15");
  assert.equal(pin.textContent, "11:15");
  assert.equal(helpers.buildGapSectionPinElement(doc, "1115"), null);
  let opened = null;
  const ghost = helpers.buildGapSectionGhostElement(
    doc,
    { pin: "1415", start: "14:15", end: "14:50", minutes: 35, label: "\uFF0B 14:15\u201314:50 \u00B7 35m" },
    ({ pin: pinArg }) => {
      opened = pinArg;
    },
  );
  assert.equal(ghost.attrs["data-bob-gap-ghost-pin"], "1415");
  assert.equal(typeof ghost.handlers.click, "function");
  ghost.handlers.click({ preventDefault: () => {}, stopPropagation: () => {} });
  assert.equal(opened, "1415");
  opened = null;
  ghost.handlers.keydown({ key: "Enter", preventDefault: () => {} });
  assert.equal(opened, "1415");
  const inert = helpers.buildGapSectionGhostElement(
    doc,
    { pin: "1415", start: "14:15", end: "14:50", minutes: 35, label: "\uFF0B 14:15\u201314:50 \u00B7 35m" },
    null,
  );
  assert.equal(inert.attrs.class, "bob-gap-ghost");
  const open = helpers.buildGapSectionGhostElement(
    doc,
    { kind: "open", pin: "1600", start: "16:00", end: "now", minutes: 20, label: "open · 16:00–now · 20m" },
    () => assert.fail("live open rows are informational, not card actions"),
  );
  assert.equal(open.attrs.class, "bob-gap-open");
  assert.equal(open.attrs.role, undefined);
  assert.equal(open.attrs.tabindex, undefined);
});

function noteRow(line, pin, text = "note") {
  return {
    kind: "note",
    line,
    minutes: Number(pin.slice(0, 2)) * 60 + Number(pin.slice(2)),
    hhmm: pin,
    text,
  };
}

function gapSegment(start, end, minutes, notes = []) {
  return { kind: "gap", start, end, minutes, notes };
}

function attachedNote(at, start, end, minutes, text = "note") {
  return { at, start, end, minutes, text };
}

const gapSummary = { thresholdMinutes: 15, summary: "◦ 2 of 4 noted", covered: [], outside: [] };

test("empty gap bullets show Bob's needs-note extent and suppress settled ghosts", () => {
  const row = { kind: "empty", line: 3, minutes: 610, hhmm: "1010", text: null };
  const model = helpers.gapSectionPaintModel({
    rows: [row],
    decoded: {
      ...gapSummary,
      emptyCount: 1,
      empty: [{ at: "1010", line: 3, start: "10:00", end: "10:30", minutes: 30 }],
      staleEmpty: [],
      summary: "◦ 2 of 4 noted · 1 needs note",
    },
    ribbon: {
      isToday: false,
      segments: [gapSegment("10:00", "10:30", 30)],
      live: null,
    },
  });
  assert.equal(model.paints.get(3).tone, "needs-note");
  assert.equal(model.paints.get(3).pill, "needs a note · 10:00–10:30 · 30m");
  assert.deepEqual(model.ghosts, [], "an existing empty bullet replaces its ghost");
  assert.equal(model.summary, "◦ 2 of 4 noted · 1 needs note");
});

test("today's live tail is shown as an unflagged informational open row", () => {
  const model = helpers.gapSectionPaintModel({
    rows: [],
    decoded: { ...gapSummary, empty: [], staleEmpty: [] },
    ribbon: {
      isToday: true,
      segments: [],
      live: { kind: "open_gap", since: "16:00", minutes: 20, notes: [] },
    },
  });
  assert.deepEqual(model.ghosts.map((row) => row.label), ["open · 16:00–now · 20m"]);
  assert.equal(model.ghosts[0].kind, "open");
});

test("gap section model pins the screenshot rows by clock, not shifted source line", () => {
  const segments = [
    gapSegment("06:25", "06:55", 30, [attachedNote("06:25", "06:25", "06:55", 30)]),
    gapSegment("06:55", "07:25", 30, [attachedNote("06:55", "06:55", "07:25", 30)]),
    gapSegment("07:25", "08:45", 80, [attachedNote("07:25", "07:25", "08:45", 80)]),
    gapSegment("08:45", "09:05", 20, [attachedNote("08:45", "08:45", "09:05", 20)]),
  ];
  const rows = [
    noteRow(77, "0625"), noteRow(78, "0655"), noteRow(79, "0725"),
    noteRow(80, "0845"), noteRow(81, "0935"), noteRow(82, "1010"),
  ];
  const model = helpers.gapSectionPaintModel({
    rows,
    decoded: gapSummary,
    nowMinute: "09:35",
    ribbon: {
      isToday: true,
      daySpan: { asOf: "2026-12-05T09:35:00" },
      segments,
      live: { kind: "open_gap", since: "09:05", minutes: 30, notes: [] },
    },
  });
  assert.equal(model.paints.get(77).pill, "06:25–06:55 · 30m");
  assert.equal(model.paints.get(78).pill, "06:55–07:25 · 30m");
  assert.equal(model.paints.get(79).pill, "07:25–08:45 · 1h 20m");
  assert.equal(model.paints.get(80).pill, "08:45–09:05 · 20m");
  assert.equal(model.paints.get(77).pill.includes("08:45"), false);
  assert.equal(model.paints.get(81).tone, "plain");
  assert.equal(model.paints.get(81).pin, "09:35");
  assert.equal(model.paints.get(82).tone, "plain");
  assert.equal(model.paints.get(82).pin, "10:10");
  assert.equal(model.summary, "", "the join is stale for the live tail");
});

test("gap-scope stale guard mutes only the affected gap and its ghost", () => {
  const segments = [
    gapSegment("10:00", "10:30", 30),
    gapSegment("11:00", "12:00", 60, [attachedNote("11:00", "11:00", "12:00", 60)]),
  ];
  const model = helpers.gapSectionPaintModel({
    rows: [noteRow(2, "1010", "unconfirmed"), noteRow(3, "1100", "confirmed")],
    decoded: { ...gapSummary, thresholdMinutes: 15 },
    ribbon: { isToday: false, segments, live: null },
  });
  assert.equal(model.paints.get(2).tone, "plain");
  assert.equal(model.paints.get(3).pill, "11:00–12:00 · 1h 00m");
  assert.deepEqual(model.ghosts, []);
  assert.equal(model.summary, "");
  assert.deepEqual(Array.from(model.staleGaps), ["gap:10:00:10:30"]);
});

test("a removed bob pin marks its old gap stale while a text edit does not", () => {
  const firstGap = gapSegment("10:00", "10:30", 30, [
    attachedNote("10:05", "10:00", "10:15", 15),
    attachedNote("10:20", "10:15", "10:30", 15),
  ]);
  const otherGap = gapSegment("11:00", "11:30", 30, [
    attachedNote("11:00", "11:00", "11:30", 30),
  ]);
  const removed = helpers.gapSectionPaintModel({
    rows: [noteRow(2, "1020"), noteRow(3, "1100")],
    decoded: gapSummary,
    ribbon: { isToday: false, segments: [firstGap, otherGap], live: null },
  });
  assert.equal(removed.paints.get(2).tone, "plain");
  assert.equal(removed.paints.get(3).tone, "noted");
  const edited = helpers.gapSectionPaintModel({
    rows: [noteRow(2, "1020", "changed phrase")],
    decoded: gapSummary,
    ribbon: {
      isToday: false,
      segments: [gapSegment("10:00", "10:30", 30, [attachedNote("10:20", "10:00", "10:30", 30, "old phrase")])],
      live: null,
    },
  });
  assert.equal(edited.paints.get(2).tone, "noted");
  assert.equal(edited.summary, gapSummary.summary);
});

test("a pin outside every gap suppresses summary without stale-muting other gaps", () => {
  const decoded = {
    ...gapSummary,
    outside: [{ at: "07:00", text: "early", reason: "before_span" }],
  };
  const model = helpers.gapSectionPaintModel({
    rows: [noteRow(2, "0705", "edited outside pin"), noteRow(3, "1005")],
    decoded,
    ribbon: {
      isToday: false,
      segments: [gapSegment("10:00", "10:30", 30, [attachedNote("10:05", "10:00", "10:30", 30)])],
      live: null,
    },
  });
  assert.equal(model.paints.get(2).tone, "plain");
  assert.equal(model.paints.get(3).tone, "noted");
  assert.equal(model.staleGaps.size, 0);
  assert.equal(model.summary, "");
});

test("live-tail note pills advance from bob's as-of minute and stay absent on past days", () => {
  const liveNote = attachedNote("10:10", "10:10", "10:39", 29);
  const live = {
    kind: "open_gap",
    since: "10:10",
    minutes: 29,
    notes: [liveNote],
  };
  const ribbon = {
    isToday: true,
    daySpan: { asOf: "2026-12-05T10:39:00" },
    segments: [],
    live,
  };
  const row = noteRow(2, "1010");
  const atAsOf = helpers.gapSectionPaintModel({ rows: [row], decoded: gapSummary, ribbon, nowMinute: "10:39" });
  const later = helpers.gapSectionPaintModel({ rows: [row], decoded: gapSummary, ribbon, nowMinute: "10:42" });
  assert.equal(atAsOf.paints.get(2).pill, "10:10–now · 29m");
  assert.equal(later.paints.get(2).pill, "10:10–now · 32m");
  assert.equal(atAsOf.liveEdgePill, true);
  const earlierRibbon = {
    ...ribbon,
    live: {
      ...live,
      minutes: 29,
      notes: [
        attachedNote("10:10", "10:10", "10:25", 15),
        attachedNote("10:25", "10:25", "10:39", 14),
      ],
    },
  };
  const earlier = helpers.gapSectionPaintModel({
    rows: [row, noteRow(3, "1025")],
    decoded: gapSummary,
    ribbon: earlierRibbon,
    nowMinute: "10:39",
  });
  assert.equal(earlier.paints.get(2).pill, "10:10–10:25 · 15m");
  assert.equal(earlier.paints.get(3).pill, "10:25–now · 14m");
  const past = helpers.gapSectionPaintModel({
    rows: [row],
    decoded: gapSummary,
    ribbon: { ...ribbon, isToday: false },
    nowMinute: "10:42",
  });
  assert.equal(past.paints.get(2).tone, "plain");
  assert.equal(past.liveEdgePill, false);
});

test("Live Preview rebuilds at the caret boundary and on document edits", () => {
  const plugin = new LedgerToolsPlugin({});
  plugin.gapSectionPaintViews = new Set();
  plugin.gapSectionPaintAvailable = () => true;
  plugin.gapSectionAfterLivePreviewBuild = () => {};
  plugin.gapSectionClassifyDoc = (_path, doc) => {
    const lines = doc.toString().split("\n");
    const rowIndex = lines.findIndex((line) => line.includes("**0935**"));
    return rowIndex < 0 ? null : {
      rows: [noteRow(rowIndex + 1, "0935")],
      ribbon: null,
      decoded: null,
      noteDate: "2026-12-05",
      requestKey: null,
      fetchedAt: null,
      headerNumber: 1,
    };
  };
  const extension = plugin.createGapSectionPaintExtension();
  assert.ok(extension && extension.cls);
  let registeredExtension = null;
  plugin.registerEditorExtension = (value) => { registeredExtension = value; };
  plugin.register = () => {};
  plugin.setupGapSectionFreshness = () => {};
  plugin.setupGapSectionPaint();
  assert.ok(Array.isArray(registeredExtension), "ghost StateField and inline paint extension are registered together");
  assert.equal(registeredExtension[0].kind, "state-field");
  assert.equal(registeredExtension[1].cls.name, extension.cls.name);
  const decorationsProvider = registeredExtension[0].config.provide(registeredExtension[0]);
  assert.equal(decorationsProvider.kind, "decorations-from", "block-capable decorations are provided by the StateField");
  const doc = Text.of(["## Gaps", "- **0935** chill", "body"]);
  const stateFor = (stateDoc, head) => ({
    doc: stateDoc,
    selection: EditorSelection.single(head),
    field(field) {
      if (field === testLivePreviewField) return true;
      if (field === testEditorInfoField) return { file: { path: "2026/20261205.md" } };
      throw new Error("unknown field");
    },
  });
  const initial = stateFor(doc, doc.line(2).from);
  const view = { state: initial, visibleRanges: [{ from: 0, to: doc.length }], dom: {} };
  const instance = new extension.cls(view);
  const hasPinWidget = () => instance.decorations.adds.some((range) => range.value.kind === "replace");
  assert.equal(hasPinWidget(), false, "the source pin stays visible under the caret");

  const onHeading = stateFor(doc, doc.line(1).from);
  view.state = onHeading;
  instance.update({ view, startState: initial, state: onHeading, selectionSet: true, docChanged: false, viewportChanged: false });
  assert.equal(hasPinWidget(), true, "moving away from the row reveals the quiet pin");

  const ontoRow = stateFor(doc, doc.line(2).from);
  view.state = ontoRow;
  instance.update({ view, startState: onHeading, state: ontoRow, selectionSet: true, docChanged: false, viewportChanged: false });
  assert.equal(hasPinWidget(), false, "moving onto the row restores its raw source pin");

  const elsewhere = stateFor(doc, doc.line(3).from);
  const beforeElsewhere = instance.decorations;
  view.state = elsewhere;
  instance.update({ view, startState: onHeading, state: elsewhere, selectionSet: true, docChanged: false, viewportChanged: false });
  assert.equal(instance.decorations, beforeElsewhere, "a selection outside the row reuses the decoration set");

  const inserted = Text.of(["Intro", "## Gaps", "- **0935** chill", "body"]);
  const insertedState = stateFor(inserted, inserted.line(1).from);
  view.state = insertedState;
  instance.update({
    view,
    startState: elsewhere,
    state: insertedState,
    selectionSet: false,
    docChanged: true,
    viewportChanged: false,
    changes: ChangeSet.of([{ from: 0, insert: "Intro\n" }], doc.length),
  });
  assert.equal(hasPinWidget(), true, "document edits rebuild the shifted section in full");
  instance.destroy();
  assert.equal(plugin.gapSectionPaintViews.size, 0);
});

function freshnessHarness(records) {
  const plugin = Object.create(helpers.BobLedgerToolsGapSectionFreshnessMixin.prototype);
  plugin.gapSectionTrackedRecords = () => records;
  plugin.gapSectionRecordIsShown = () => true;
  plugin.dayStripCanSpawn = () => true;
  plugin.dayStripLocalNow = () => "2026-12-05";
  plugin.gapSectionStatsRequestForDay = () => ({ key: "stats-key", options: {} });
  plugin.statsChangeGenValue = () => 1;
  plugin.gapSectionClearAgeRecheck = () => {};
  plugin.calls = [];
  plugin.apiStatsFetch = (options) => {
    plugin.calls.push(options);
    return Promise.resolve({ report: {} });
  };
  return plugin;
}

test("visible Gaps revalidation fetches a dirty key once with a hidden Day Strip", () => {
  const records = [
    { noteDate: "2026-12-05", rowsInViewport: true },
    { noteDate: "2026-12-05", rowsInViewport: true },
  ];
  const plugin = freshnessHarness(records);
  plugin.statsCacheGet = () => ({ report: {}, fetchedAt: Date.now() - 31_000, gen: 0 });
  plugin.gapSectionCheckAll();
  assert.equal(plugin.calls.length, 1);
  assert.deepEqual(plugin.calls[0], {});
});

test("Gaps revalidation skips clean, future, and spawn-disabled views", () => {
  const records = [
    { noteDate: "2026-12-05", rowsInViewport: true },
    { noteDate: "2026-12-06", rowsInViewport: true },
  ];
  const plugin = freshnessHarness(records);
  plugin.statsCacheGet = () => ({ report: {}, fetchedAt: Date.now(), gen: 1 });
  plugin.gapSectionCheckAll();
  assert.equal(plugin.calls.length, 0);
  plugin.statsCacheGet = () => null;
  plugin.dayStripCanSpawn = () => false;
  plugin.gapSectionCheckAll();
  assert.equal(plugin.calls.length, 0);
});

test("Gaps revalidation retries a young dirty entry once it reaches minimum age", () => {
  const record = { noteDate: "2026-12-05", rowsInViewport: true };
  const plugin = freshnessHarness([record]);
  const entry = { report: {}, fetchedAt: Date.now(), gen: 0 };
  plugin.statsCacheGet = () => entry;
  const originalSetTimeout = global.setTimeout;
  const originalClearTimeout = global.clearTimeout;
  const scheduled = [];
  global.setTimeout = (callback, delay) => {
    scheduled.push({ callback, delay });
    return scheduled.length;
  };
  global.clearTimeout = () => {};
  try {
    plugin.gapSectionCheckAll();
    assert.equal(plugin.calls.length, 0);
    assert.equal(scheduled.length, 1);
    assert.ok(scheduled[0].delay > 0);
    entry.fetchedAt = Date.now() - 31_000;
    scheduled[0].callback();
    assert.equal(plugin.calls.length, 1);
  } finally {
    global.setTimeout = originalSetTimeout;
    global.clearTimeout = originalClearTimeout;
  }
});

test("only matching stats cache updates repaint Gaps and live ticks follow live pills", () => {
  let listener = null;
  let repaints = 0;
  const record = { noteDate: "2026-12-05", rowsInViewport: true, liveEdgePill: false };
  const plugin = freshnessHarness([record]);
  plugin.statsOnCacheUpdate = (callback) => { listener = callback; return () => { listener = null; }; };
  plugin.gapSectionStatsRequestForDay = () => ({ key: "wanted-key", options: {} });
  plugin.scheduleGapSectionRefresh = () => { repaints += 1; };
  plugin.setupGapSectionFreshness();
  listener("other-key");
  listener("wanted-key");
  assert.equal(repaints, 1);

  const subscriptions = new Map();
  plugin.minuteTickerSubs = subscriptions;
  plugin.subscribeMinuteTick = (name, callback) => { subscriptions.set(name, callback); };
  plugin.unsubscribeMinuteTick = (name) => { subscriptions.delete(name); };
  record.liveEdgePill = true;
  plugin.gapSectionSyncLiveMinuteTicker();
  assert.equal(subscriptions.has("gap-section-live"), true);
  record.liveEdgePill = false;
  plugin.gapSectionSyncLiveMinuteTicker();
  assert.equal(subscriptions.has("gap-section-live"), false);
});

function readingNode(tagName, textContent = "") {
  const attrs = {};
  const children = [];
  const node = {
    tagName: String(tagName).toUpperCase(),
    textContent,
    children,
    attrs,
    parentNode: null,
    ownerDocument: null,
    isConnected: true,
    setAttribute(name, value) { attrs[name] = String(value); },
    getAttribute(name) { return Object.prototype.hasOwnProperty.call(attrs, name) ? attrs[name] : null; },
    removeAttribute(name) { delete attrs[name]; },
    appendChild(child) { child.parentNode = node; child.ownerDocument = node.ownerDocument; children.push(child); return child; },
    removeChild(child) { const index = children.indexOf(child); if (index >= 0) children.splice(index, 1); child.parentNode = null; return child; },
    closest() { return node; },
    classList: {
      add(name) { const current = String(attrs.class || "").split(/\s+/).filter(Boolean); if (!current.includes(name)) current.push(name); attrs.class = current.join(" "); },
      remove(name) { attrs.class = String(attrs.class || "").split(/\s+/).filter((part) => part && part !== name).join(" "); },
      contains(name) { return String(attrs.class || "").split(/\s+/).includes(name); },
    },
    querySelectorAll(selector) {
      const selectors = String(selector).split(",").map((part) => part.trim());
      const found = [];
      const hasClass = (candidate, name) => candidate.classList.contains(name);
      const matches = (candidate, spec) => {
        if (/^[a-z0-9]+$/i.test(spec)) return candidate.tagName === spec.toUpperCase();
        const tagClass = /^([a-z0-9]+)\.([\w-]+)$/i.exec(spec);
        if (tagClass) return candidate.tagName === tagClass[1].toUpperCase() && hasClass(candidate, tagClass[2]);
        if (spec.startsWith(".")) return hasClass(candidate, spec.slice(1));
        return false;
      };
      const walk = (parent) => {
        for (const child of parent.children) {
          if (selectors.some((spec) => matches(child, spec))) found.push(child);
          walk(child);
        }
      };
      walk(node);
      return found;
    },
    querySelector(selector) { return this.querySelectorAll(selector)[0] || null; },
  };
  node.ownerDocument = {
    createElement: (childTag) => readingNode(childTag),
  };
  return node;
}

test("Reading paint matches Live Preview for closed and live-tail pills", () => {
  const source = ["## Gaps", "- **1000** closed", "- **1010** open tail"].join("\n");
  const root = readingNode("div");
  const heading = root.appendChild(readingNode("h2", "Gaps"));
  const list = root.appendChild(readingNode("ul"));
  const closed = list.appendChild(readingNode("li"));
  closed.appendChild(readingNode("strong", "1000"));
  const tail = list.appendChild(readingNode("li"));
  tail.appendChild(readingNode("strong", "1010"));
  void heading;
  const plugin = new LedgerToolsPlugin({});
  plugin.gapSectionPaintReadingViews = new Map();
  plugin.gapSectionAfterReadingBuild = () => {};
  plugin.dayStripLocalNow = () => "2026-12-05";
  plugin.gapSectionNowMinute = () => 639;
  plugin.gapSectionDayReport = () => ({
    fetchedAt: Date.now(),
    report: {
      day_spans: [{
        version: 1,
        date: "2026-12-05",
        state: "open_gap",
        quality: "ok",
        as_of: "2026-12-05T10:39:00",
        span: { start: "10:00", end: "10:39", minutes: 39 },
        segments: [{
          kind: "gap",
          start: "10:00",
          end: "10:10",
          minutes: 10,
          notes: [attachedNote("10:00", "10:00", "10:10", 10)],
        }],
        live: {
          kind: "open_gap",
          since: "10:10",
          minutes: 29,
          notes: [attachedNote("10:10", "10:10", "10:39", 29)],
        },
        gap_notes: {
          threshold_minutes: 15,
          noted: 2,
          noteworthy: 3,
          noted_minutes: 39,
          covered: [],
          outside: [],
          display: { summary: "◦ 2 of 3 noted" },
        },
      }],
    },
  });
  const record = {
    el: root,
    sourcePath: "2026/20261205.md",
    ctx: { sourcePath: "2026/20261205.md", getSectionInfo: () => ({ text: source }) },
  };
  plugin.gapSectionPaintReadingViews.set(root, record);
  assert.equal(plugin.sweepGapSectionReadingView(record), true);
  assert.equal(closed.querySelector(".bob-gap-pill").getAttribute("data-bob-gap-pill"), "10:00–10:10 · 10m");
  assert.equal(tail.querySelector(".bob-gap-pill").getAttribute("data-bob-gap-pill"), "10:10–now · 29m");
  assert.equal(heading.querySelector(".bob-gap-heading-chip").getAttribute("data-bob-gap-heading-summary"), "◦ 2 of 3 noted");
});

test("Live Preview and Reading use the same shared model for closed and live pills", () => {
  const inputs = {
    rows: [noteRow(2, "1000"), noteRow(3, "1010")],
    decoded: gapSummary,
    ribbon: {
      isToday: true,
      daySpan: { asOf: "2026-12-05T10:39:00" },
      segments: [gapSegment("10:00", "10:10", 10, [attachedNote("10:00", "10:00", "10:10", 10)])],
      live: { kind: "open_gap", since: "10:10", minutes: 29, notes: [attachedNote("10:10", "10:10", "10:39", 29)] },
    },
    nowMinute: "10:39",
  };
  const livePreview = helpers.gapSectionPaintModel(inputs);
  const reading = helpers.gapSectionPaintModel(inputs);
  assert.deepEqual(Array.from(reading.paints), Array.from(livePreview.paints));
  assert.deepEqual(reading.ghosts, livePreview.ghosts);
  assert.equal(reading.paints.get(2).pill, "10:00–10:10 · 10m");
  assert.equal(reading.paints.get(3).pill, "10:10–now · 29m");
});
