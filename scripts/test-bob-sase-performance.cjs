"use strict";
const assert = require("node:assert/strict");
const test = require("node:test");
const { EditorState } = require("@codemirror/state");
const { Decoration } = require("@codemirror/view");
const { sampleCpuWork, isWithinCpuBudget } = require("./cpu-work-perf-support.cjs");
const { loadPlugin, note } = require("./bob-sase-harness.cjs");

for (const recipe of [false, true]) {
  const label = recipe ? "inside a SASE block" : "without a fence";
  test("Bob SASE typing " + label + " fits the editor CPU budget", async t => {
    const editorSuggest = { trigger() { return "prose"; }, close() {} };
    const { instance: plugin } = await loadPlugin(t, { live: true, editorSuggest });
    plugin.cancelScans();
    const lines = Array.from({ length: 2020 }, (_, i) => "- [ ] #task Work item " + i);
    if (recipe) lines.splice(1000, 3, "\t~~~sase", "\t+demo #plan %m:x {{ bob }}", "\t~~~");
    const initial = EditorState.create({ doc: lines.join("\n"), extensions: plugin.extension });
    const field = plugin.editor.highlights;
    const position = initial.doc.line(1002).to;
    if (recipe) {
      // Give the production field a last good response, then type faster
      // than the server debounce. No subprocess is needed for the CPU gate.
      const [fence] = initial.field(field).fences;
      plugin.documents = {
        previewFor: () => null,
        notes: new Map([[note, new Map([[fence.openIndex, { fence, uri: "fixture" }]])]]),
        client: { ready: true, triggerCharacters: ["#"], documents: new Map([["fixture", { text: fence.text, tokens: [
          { line: 0, from: 0, to: 5, style: "project" },
          { line: 0, from: 7, to: 11, style: "macro" },
        ] }]]) },
        shutdown() {},
      };
    }
    const start = initial.update({ effects: plugin.editor.refresh.of(null) }).state;
    const view = { dom: new EventTarget(), state: start, hasFocus: true };
    const editor = { cm: view };
    const controller = plugin.editor.assist.create(view);
    t.after(() => controller.destroy());
    let state;
    const { cpuSamples } = sampleCpuWork(() => {
      state = start;
      return () => {
        for (let i = 0; i < 20; i++) {
          const tr = state.update({
            changes: { from: position, insert: "a" },
            selection: { anchor: position + 1 }, userEvent: "input.type",
          });
          state = view.state = tr.state;
          editorSuggest.trigger(editor);
          controller.update({
            state, transactions: [tr], changes: tr.changes, docChanged: true, selectionSet: true,
          });
        }
      };
    });
    const times = cpuSamples.map(ms => ms / 20);
    t.diagnostic(label + ", ms/edit " + times.map(ms => ms.toFixed(3)).join(", "));
    assert.ok(isWithinCpuBudget(times, 12.5));
    assert.equal(editorSuggest.trigger(editor), recipe ? undefined : "prose");
    const value = state.field(field);
    if (recipe) {
      assert.equal(value.decorations.size, 5);
      assert.ok(value.decorations.iter().value.spec.semantic);
    } else {
      assert.equal(value.decorations, Decoration.none);
    }
    const moved = state.update({ selection: { anchor: 1 } }).state;
    assert.equal(moved.field(field), value);
    const cards = moved.field(plugin.editor.recipes);
    assert.equal(cards.size, recipe ? 1 : 0);
    assert.equal(moved.update({ selection: { anchor: 2 } }).state.field(plugin.editor.recipes), cards);
  });
}
