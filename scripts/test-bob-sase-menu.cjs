"use strict";
// The menu's own work: rows, the mounted window, documentation and placement.
// Real layout and theme colors belong to obsidian-sase-e2e.cjs.
const assert = require("node:assert/strict");
const { setTimeout: delay } = require("node:timers/promises");
const test = require("node:test");
const { EditorView } = require("@codemirror/view");
const { open, until, note } = require("./bob-sase-harness.cjs");
const { saseWindow, saseLabelParts, saseDocLines, saseKind } = require("../plugins/bob-sase/main.js").helpers;

test("the mounted window holds still, then follows the selection to either end", () => {
  assert.equal(saseWindow(3, 2), 0);
  assert.equal(saseWindow(100, 99), 0);
  assert.equal(saseWindow(150, 91), 0, "still far enough from the edge");
  assert.equal(saseWindow(150, 92), 42);
  assert.equal(saseWindow(150, 93, 42), 42);
  assert.equal(saseWindow(150, 149), 50, "wrapping to the end");
  assert.equal(saseWindow(150, 0, 50), 0, "and back");
  assert.equal(saseWindow(1700, 800, 757), 757);
  assert.equal(saseWindow(20, 4, 900), 0, "a narrowed list");
  let start = 0;
  for (let index = 0; index < 1700; index++) {
    start = saseWindow(1700, index, start);
    assert.ok(start >= 0 && start <= index && index < start + 100, "row " + index);
  }
});

test("a label keeps its sigil and splits where ink and typed letters begin and end", () => {
  assert.deepEqual(saseLabelParts("#paint", "pa"), [
    { text: "#", cls: "bob-sase-token bob-sase-macro" },
    { text: "pa", cls: "bob-sase-token bob-sase-macro bob-sase-typed" },
    { text: "int", cls: "bob-sase-token bob-sase-macro" },
  ]);
  assert.deepEqual(saseLabelParts("Opal", "op"), [{ text: "Op", cls: "bob-sase-typed" }, { text: "al", cls: "" }]);
  assert.deepEqual(saseLabelParts("@xlarge", "x").map(part => part.text), ["@", "x", "large"]);
  assert.deepEqual(saseLabelParts("opal", "zz"), [{ text: "opal", cls: "" }], "a match on filterText marks nothing");
  assert.deepEqual(saseLabelParts("%model:…", "").map(part => part.cls), ["bob-sase-token bob-sase-directive", ""]);
  assert.deepEqual(saseLabelParts("Replace with #plan").at(-1), { text: "#plan", cls: "bob-sase-token bob-sase-macro" });
  for (const label of ["#paint", "+demo", "🙂 opal", "%{a | b}", "#"]) {
    for (const query of ["", "p", "a", "🙂"]) {
      assert.equal(saseLabelParts(label, query).map(part => part.text).join(""), label);
    }
  }
});

test("kind tags prefer the server's word, then the LSP kind, and unknown kinds get none", () => {
  assert.equal(saseKind({ kind: 12, labelDetails: { description: "model" } }), "model");
  assert.equal(saseKind({ kind: 15 }), "snippet");
  for (const kind of [1, 99, undefined]) assert.equal(saseKind({ kind }), "");
});

test("documentation reserves its longest text, up to six lines", () => {
  const rows = (...docs) => docs.map(value => ({ item: { textEdit: {}, documentation: value && { kind: "markdown", value } } }));
  assert.equal(saseDocLines(rows(undefined, undefined)), 0);
  assert.equal(saseDocLines(rows(undefined, "One line.")), 1);
  assert.equal(saseDocLines(rows("One line.", "a\n\nb\nc")), 3, "blank lines take no room");
  assert.equal(saseDocLines(rows("x".repeat(150))), 3);
  assert.equal(saseDocLines(rows("a\nb\nc\nd\ne\nf\ng\nh")), 6);
  assert.equal(saseDocLines([{ item: { textEdit: {}, documentation: "Plain" } }]), 1);
  assert.equal(saseDocLines([{ item: {} }]), 6, "resolve may still bring some");
});

test("rows show signature, kind and position, and the editor names the selected one", async t => {
  const s = await open(t, "|");
  s.view.type("#p");
  await until(() => s.view.open);
  const parts = name => s.view.shown.menu.dom.find("bob-sase-" + name).map(el => el.textContent);
  assert.deepEqual(parts("label"), ["#paint", "#patch", "#print"]);
  assert.deepEqual(parts("detail"), ["", "(target: word)", "(name: word)"]);
  assert.deepEqual(parts("kind"), ["snippet", "snippet", "snippet"]);
  assert.deepEqual(parts("typed"), ["p", "p", "p"]);
  s.view.type("a");
  assert.deepEqual(parts("typed"), ["pa", "pa"], "before the next reply");
  const attributes = () => Object.assign({}, ...s.view.state.facet(EditorView.contentAttributes)
    .map(value => typeof value === "function" ? value(s.view) : value));
  const [box] = s.view.shown.menu.dom.children;
  assert.equal(box.attributes.role, "listbox");
  assert.equal(attributes()["aria-controls"], box.id);
  for (const [index, count] of [[0, "1 / 2"], [1, "2 / 2"], [0, "1 / 2"]]) {
    const row = s.view.options[index];
    assert.equal(s.view.count, count);
    assert.equal(row.attributes["aria-selected"], "true");
    assert.equal(row.attributes["aria-posinset"], String(index + 1));
    assert.equal(row.attributes["aria-setsize"], "2");
    assert.equal(attributes()["aria-activedescendant"], row.id);
    s.view.press("ArrowDown");
  }
  s.view.press("Escape");
  assert.equal(attributes()["aria-activedescendant"], undefined);
});

test("100 rows mount at a time, and keys, clicks and the count cross that boundary", async t => {
  const s = await open(t, "|", { many: 150 });
  s.view.type("#t");
  await until(() => s.view.open);
  const label = index => "#tint" + String(index).padStart(4, "0");
  const visible = () => {
    const [box] = s.view.shown.menu.dom.children;
    const row = s.view.options.find(el => el.attributes["aria-selected"]);
    return row.offsetTop >= box.scrollTop && row.offsetTop + row.offsetHeight <= box.scrollTop + box.clientHeight;
  };
  assert.equal(s.view.options.length, 100);
  assert.equal(s.view.count, "1 / 150");
  s.view.press("ArrowUp");
  assert.equal(s.view.selected, label(149));
  assert.equal(s.view.count, "150 / 150");
  assert.ok(visible());
  s.view.press("n", true);
  assert.equal(s.view.selected, label(0));
  for (let index = 1; index <= 112; index++) {
    s.view.press("ArrowDown");
    assert.equal(s.view.selected, label(index));
    assert.equal(s.view.count, index + 1 + " / 150");
    assert.equal(s.view.options.length, 100);
    assert.ok(visible(), "row " + index);
  }
  const row = s.view.options.find(el => el.children[0].textContent === label(110));
  assert.equal(row.attributes["aria-posinset"], "111");
  row.dispatchEvent(Object.assign(new Event("mousedown", { cancelable: true }), { button: 0 }));
  assert.equal(s.view.payload, label(110) + " ");
});

test("documentation follows the selection, and a late render lands nowhere", async t => {
  const s = await open(t, "|");
  s.view.type("#p");
  await until(() => s.view.open && !s.view.controller.job);
  const text = "Pick a palette for this sketch.";
  await until(() => s.view.docs.textContent === text);
  assert.equal(s.view.docs.attributes.style, "--bob-sase-doc-lines: 6", "room for the longest row");
  const [paint] = s.renders;
  assert.equal(paint.path, note);
  assert.ok(paint.component.loaded);
  s.view.type("a");
  await until(() => !s.view.controller.job);
  assert.equal(s.renders.length, 1, "a fresh reply with the same row draws nothing again");
  s.view.press("ArrowDown");
  assert.equal(paint.component.loaded, false);
  assert.equal(s.view.docs.textContent, "", "this row has none");
  assert.equal(s.view.docs.attributes.style, "--bob-sase-doc-lines: 6");
  s.view.press("ArrowUp");
  s.view.press("ArrowDown");
  await delay(0);
  assert.equal(s.renders.length, 2);
  assert.equal(s.view.docs.textContent, "", "the late render left with its row");
  s.view.press("ArrowUp");
  s.view.press("Escape");
  assert.ok(s.renders.every(({ component }) => !component.loaded), "closing releases the renderer");
});

test("a deferred row fetches its documentation without touching the text or an accept", async t => {
  const s = await open(t, "|", { immediate: false });
  const asked = [];
  const { request } = s.client;
  s.client.request = (method, params, options) => {
    if (method !== "completionItem/resolve") return request.call(s.client, method, params, options);
    return new Promise(resolve => asked.push({ label: params.label, key: options.key, reply: resolve }));
  };
  s.view.type("#");
  await s.settle();
  assert.ok(s.view.press(" ", true));
  await until(() => s.view.open && asked.length === 1);
  assert.equal(asked[0].label, "#plan");
  s.view.press("ArrowDown");
  await until(() => asked.length === 2);
  asked[0].reply({ documentation: "Too late." });
  await delay(5);
  assert.equal(s.view.docs.textContent, "");
  const edits = s.view.edits.length;
  asked[1].reply({ documentation: "Make a task.", textEdit: { newText: "wrong" } });
  await until(() => s.view.docs.textContent === "Make a task.");
  assert.equal(s.view.edits.length, edits, "documentation never edits");
  s.view.press("ArrowUp");
  assert.equal(s.view.docs.textContent, "Too late.", "kept for the row it belongs to");
  s.view.press("ArrowDown");
  await delay(80);
  assert.equal(asked.length, 2, "one request per row");
  assert.ok(s.view.press("Tab"));
  await until(() => asked.length === 3);
  assert.notEqual(asked[2].key, asked[1].key, "an accept has its own cancellation");
});

test("a row chosen before a new binding or a restart stays chosen", async t => {
  for (const act of ["bind", "restart"]) {
    const s = await open(t, "|");
    s.view.type("#p");
    await until(() => s.view.open);
    s.view.press("n", true);
    assert.equal(s.view.selected, "#patch");
    const { reply } = s.view.list;
    if (act === "restart") s.client.rpc.child.kill();
    else {
      const entry = s.docs.notes.get(note).values().next().value;
      entry.project = "demo";
      s.docs.route(entry);
    }
    await until(() => s.view.open && s.view.list.reply !== reply, act);
    assert.equal(s.view.selected, "#patch", act);
    s.view.press("Tab");
    assert.equal(s.view.payload, "#patch()", act);
  }
});

test("the menu clears every row a token wraps over, and caps its height to the roomier side", async t => {
  const s = await open(t, "ab |");
  s.view.type("#p");
  await until(() => s.view.open);
  const { menu } = s.view.shown;
  const { from } = s.view.list;
  const { head } = s.view.state.selection.main;
  const rect = (left, top) => ({ left, right: left, top, bottom: top + 20 });
  s.view.coordsAtPos = pos => pos === from ? rect(300, 500) : pos === head ? rect(40, 540) : null;
  assert.deepEqual(menu.getCoords(from), { left: 300, right: 300, top: 500, bottom: 560 });
  assert.equal(menu.dom.style.maxHeight, "500px", "above has more room in an 800 px window");
  assert.equal(menu.resize, false);
  s.view.coordsAtPos = pos => pos === from ? rect(300, 100) : rect(340, 100);
  assert.deepEqual(menu.getCoords(from), rect(300, 100));
  assert.equal(menu.dom.style.maxHeight, "680px");
  s.view.coordsAtPos = () => null;
  assert.equal(menu.getCoords(from), null);
});
