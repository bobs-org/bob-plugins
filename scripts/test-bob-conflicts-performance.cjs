// What the banner and the ghosts cost an editor on a very long note: with
// nothing open, and with ten conflicts open in that note.
"use strict";
const assert = require("node:assert/strict");
const test = require("node:test");
const { EditorState } = require("@codemirror/state");
const { cpuBudgetDiagnostic, isWithinCpuBudget, sampleCpuWork } = require("./cpu-work-perf-support.cjs");
const { fields, fixture, helpers } = require("./bob-conflicts-harness.cjs");

const EDITS = 200;
const LINES = 20000;
const NOTE = Array.from({ length: LINES }, (_, at) => `- [ ] #task Work item ${at} with a few more words ^item-${at}`).join("\n");
const [task] = fixture("task").items;
const TEN = helpers.conflictsReport({ items: Array.from({ length: 10 }, (_, at) => ({
  ...task, id: `c-${at}`, path: "long.md", line: 1000 + at * 1900, note_revision: helpers.conflictsRevision(NOTE, 16),
})) });

function open(report) {
  const marks = new helpers.ConflictMarks({ app: {}, marksFor: (path) => helpers.conflictsNoteMarks(report, path, new Date()), open() {} });
  const cm = {};
  const tab = { file: { path: "long.md" }, getViewType: () => "markdown", editor: { cm } };
  const extensions = [fields.editorInfoField.init(() => tab), fields.editorEditorField.init(() => cm)];
  return { marks, make: (own = true) => EditorState.create({ doc: NOTE, extensions: own ? [...extensions, marks.field] : extensions }) };
}

// `EDITS` keystrokes at one place, then as many cursor moves.
function typing(state, from) {
  for (let at = 0; at < EDITS; at += 1) {
    state = state.update({ changes: { from: from + at, insert: "a" }, selection: { anchor: from + at + 1 }, userEvent: "input.type" }).state;
  }
  for (let at = 0; at < EDITS; at += 1) state = state.update({ selection: { anchor: from + at } }).state;
  return state;
}
const median = (samples) => [...samples].sort((a, b) => a - b)[Math.floor(samples.length / 2)];

for (const [name, report, count] of [["nothing open", helpers.conflictsReport({}), 0], ["ten conflicts open", TEN, 10]]) {
  test(`typing in a ${LINES}-line note with ${name} stays inside the budget`, (t) => {
    const { marks, make } = open(report);
    const start = make();
    assert.equal(start.field(marks.field).places.size, count);
    // At the top every ghost below has to move.
    const middle = start.doc.line(500).to;
    let end;
    const { cpuSamples, wallSamples } = sampleCpuWork(() => () => { end = typing(start, middle); });
    const base = sampleCpuWork(() => () => typing(make(false), middle)).cpuSamples;
    assert.equal(end.field(marks.field).places.size, count);
    t.diagnostic(`${name}: ${(median(cpuSamples) / EDITS).toFixed(4)} ms for a key and a move, ${(median(base) / EDITS).toFixed(4)} ms without the plugin`);
    // A frame has 16 ms, and every plugin wants some of it.
    const budget = (count ? 0.5 : 0.1) * EDITS;
    assert.ok(isWithinCpuBudget(cpuSamples, budget), cpuBudgetDiagnostic(name, cpuSamples, wallSamples, budget));
    if (!count) assert.equal(end.field(marks.field), start.field(marks.field), "nothing is made anew");
  });
}

test("opening a very long note places ten ghosts inside the budget", (t) => {
  const { marks, make } = open(TEN);
  const { cpuSamples, wallSamples } = sampleCpuWork(() => {
    const plain = make(false).doc;
    return () => { assert.equal(make().field(marks.field).places.size, 10); return plain; };
  });
  t.diagnostic(`first paint: ${median(cpuSamples).toFixed(2)} ms, the text and its revision included`);
  assert.ok(isWithinCpuBudget(cpuSamples, 60), cpuBudgetDiagnostic("first paint", cpuSamples, wallSamples, 60));
});
