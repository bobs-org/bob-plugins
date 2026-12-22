"use strict";
const assert = require("node:assert/strict");
const test = require("node:test");
const { EditorState } = require("@codemirror/state");
const { Decoration } = require("@codemirror/view");
const { sampleCpuWork, isWithinCpuBudget } = require("./cpu-work-perf-support.cjs");
const { loadPlugin, openEditor, note } = require("./bob-sase-harness.cjs");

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

test("Bob SASE narrows and repaints a held 1,700-row list inside the editor CPU budget", async t => {
  const { instance: plugin } = await loadPlugin(t, { live: true });
  plugin.cancelScans();
  const lines = Array.from({ length: 2020 }, (_, i) => "- [ ] #task Work item " + i);
  lines.splice(1000, 3, "\t~~~sase", "\t+demo %m:opal #a|", "\t~~~");
  const view = openEditor(t, plugin, lines.join("\n"));
  const [fence] = plugin.fences(view.state.doc);
  // Every row matches every edit below, so nothing gets cheaper as it narrows.
  const start = { line: 0, character: "+demo %m:opal ".length };
  const items = Array.from({ length: 1700 }, (_, i) => {
    const label = "#" + "a".repeat(24) + String(i).padStart(4, "0");
    return { label, detail: "macro", insertTextFormat: 2, textEdit: { range: { start, end: { line: 0, character: start.character + 2 } }, newText: label + " " } };
  });
  const document = { uri: "fixture", text: fence.text, version: 1 };
  let reply = Promise.resolve({ items });
  plugin.documents = {
    previewFor: () => null, notes: new Map([[note, new Map([[fence.openIndex, { fence, uri: "fixture" }]])]]),
    client: {
      ready: true, rpc: { cancel() {} }, triggerCharacters: ["#"], documents: new Map([["fixture", document]]),
      request: () => reply,
    },
    update(_path, [next]) {
      document.text = next.text;
      document.version++;
    },
    shutdown() {},
  };
  assert.ok(view.press(" ", true));
  await new Promise(setImmediate);
  assert.equal(view.list.rows.length, 1700);
  assert.equal(view.labels.length, 100, "the rest stay out of the DOM");
  reply = new Promise(() => {}); // Rows stay held while each refresh runs.

  const type = () => {
    const { head } = view.state.selection.main;
    view.dispatch({ changes: { from: head, insert: "a" }, selection: { anchor: head + 1 }, userEvent: "input.type" });
  };
  const measure = () => sampleCpuWork(() => {
    for (let i = view.payload.length; i > fence.text.length; i--) view.backspace();
    return () => { for (let i = 0; i < 20; i++) type(); };
  }).cpuSamples.map(ms => ms / 20);
  const { menu } = view.shown;
  const all = measure();
  t.diagnostic("1,700 held rows with menu elements, ms/edit " + all.map(ms => ms.toFixed(3)).join(", "));
  assert.equal(view.list.rows.length, 1700);
  assert.equal(view.shown.menu, menu);
  // The fake elements cost little. Time the repaint alone to show its share.
  const { update } = menu;
  menu.update = () => {};
  const state = measure();
  menu.update = update;
  t.diagnostic("1,700 held rows without the menu, ms/edit " + state.map(ms => ms.toFixed(3)).join(", "));
  assert.ok(isWithinCpuBudget(all, 12.5));
});
