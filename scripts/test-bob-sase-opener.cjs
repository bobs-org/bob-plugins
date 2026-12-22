"use strict";
// Enter on a new recipe opener. The edits replay what real Obsidian sends for
// each key, including the closer it pairs with a third backtick.
const assert = require("node:assert/strict");
const test = require("node:test");
const { loadPlugin, openEditor, open, until } = require("./bob-sase-harness.cjs");

const task = "- [ ] #task Sketch\n";
// An open recipe elsewhere in the note, so the server is already running.
const other = "- [ ] #task Other\n\t~~~sase\n\t#x\n\t~~~\n";

async function editor(t, doc, options) {
  const { instance } = await loadPlugin(t, options);
  instance.cancelScans();
  return Object.assign(openEditor(t, instance, doc), { instance });
}

// One key at a time, the way Obsidian 1.15 pairs backticks.
function keys(view, text, pairing = true) {
  for (const key of text) {
    const { head } = view.state.selection.main;
    const line = view.state.doc.lineAt(head);
    const before = view.state.sliceDoc(line.from, head);
    const lead = /^([ \t]*)((?:- )?)``$/.exec(before);
    const insert = !pairing || key !== "`" ? key
      : lead ? "`\n" + lead[1] + (lead[2] && "  ") + "```" : /`/.test(before) ? "`" : "``";
    if (pairing && key === "`" && view.state.sliceDoc(head, head + 1) === "`") view.move(1);
    else view.dispatch({ changes: { from: head, insert }, selection: { anchor: head + 1 }, userEvent: "input.type" });
  }
}

const show = ({ state }) => state.sliceDoc(0, state.selection.main.head) + "|" + state.sliceDoc(state.selection.main.head);

// Enter was left to the editor, with nothing changed.
function host(view, label) {
  const before = show(view);
  const edits = view.edits.length;
  assert.equal(view.press("Enter"), false, label);
  assert.equal(show(view), before, label);
  assert.equal(view.edits.length, edits, label);
}

function starts(view, expected, label) {
  const edits = view.edits.length;
  assert.equal(view.press("Enter"), true, label);
  assert.equal(show(view), expected, label);
  assert.equal(view.edits.length, edits + 1, "one transaction");
  assert.equal(view.payload, "", label);
}

test("Enter opens an empty recipe for bare, bullet, spaced, long, tilde and machine openers", async t => {
  for (const [line, opener, prefix] of [
    ["\t", "~~~sase", "\t"], ["\t", "~~~~~sase", "\t"], ["    ", "~~~ SASE ", "    "], ["  ", "~~~sase", "  "],
    ["\t", "~~~sase @work", "\t"], ["\t- ", "~~~sase @work", "      "], ["  * ", "~~~sase", "    "],
  ]) {
    const view = await editor(t, task + line + "|");
    keys(view, opener);
    const run = /^~+/.exec(opener)[0];
    starts(view, task + line + opener + "\n" + prefix + "|\n" + prefix + run, JSON.stringify(line + opener));
    assert.equal(view.edits.at(-1).isUserEvent("input.type"), false, "completion ignores it");
  }
});

test("with pairing off, backticks get their closer and following notes keep every byte", async t => {
  const below = "\n\t- note  \n\t\t- deeper\n\n\tprose\n- [ ] #task Next\n\t~~~sase\n\t#x\n\t~~~\n";
  for (const run of ["```", "`````"]) {
    const view = await editor(t, task + "\t|" + below);
    keys(view, run + "sase", false);
    assert.equal(view.press("Enter"), true);
    assert.equal(show(view), task + "\t" + run + "sase\n\t|\n\t" + run + below);
    assert.deepEqual(view.instance.fences(view.state.doc).map(fence => fence.text), ["", "#x"]);
  }
});

test("a paired closer that fits stays for the host, and one that no longer fits is replaced", async t => {
  const three = await editor(t, task + "\t|\n\t- note");
  keys(three, "```sase @work");
  assert.equal(show(three), task + "\t```sase @work|\n\t```\n\t- note");
  host(three, "Obsidian's own skeleton is usable");

  for (const [line, prefix] of [["\t", "\t"], ["\t- ", "      "]]) {
    const four = await editor(t, task + line + "|\n\t- note");
    keys(four, "````sase");
    assert.match(show(four), /````sase\|\n\t(?: {2})?```\n\t- note$/, "the pair is one short");
    starts(four, task + line + "````sase\n" + prefix + "|\n" + prefix + "````\n\t- note");
  }

  // The same characters without the edit that made them.
  const found = await editor(t, task + "\t````sase|\n\t```\n\t- note");
  host(found, "a suffix is not proof");
  const above = await editor(t, task + "\t|\n\t```\n\t- note");
  keys(above, "````sase", false);
  starts(above, task + "\t````sase\n\t|\n\t````\n\t```\n\t- note", "the user's own line stays");
});

test("a pair on the same line is consumed only while untouched", async t => {
  const pair = (view, run) => {
    const { head } = view.state.selection.main;
    view.dispatch({ changes: { from: head, insert: run + run }, selection: { anchor: head + run.length }, userEvent: "input.type" });
  };
  const clean = await editor(t, task + "\t|");
  pair(clean, "```");
  clean.type("sase");
  assert.equal(show(clean), task + "\t```sase|```");
  starts(clean, task + "\t```sase\n\t|\n\t```");

  const touched = await editor(t, task + "\t|");
  pair(touched, "```");
  touched.type("sase");
  const { head } = touched.state.selection.main;
  touched.dispatch({ changes: { from: head + 1, to: head + 2 } });
  touched.dispatch({ changes: { from: head + 1, insert: "`" } });
  host(touched, "edited and restored text is no longer the pair");
});

test("text the user wrote after or below the opener is never taken for a pair", async t => {
  const trailing = await editor(t, task + "\t| later");
  keys(trailing, "~~~sase");
  host(trailing, "caret before trailing text");
  const quoted = await editor(t, task + "\t|```");
  keys(quoted, "```sase", false);
  host(quoted, "a suffix that was there first");

  host(await editor(t, task + "\t~~~sase|\n\t%m:opal #paint\n"), "an unfinished body");
  const revisited = await editor(t, task + "\t|\n\tbody");
  keys(revisited, "~~~sase");
  revisited.move(3);
  revisited.move(-3);
  host(revisited, "leaving the line ends the proof");
  const elsewhere = await editor(t, task + "\t|\n\tbody");
  keys(elsewhere, "~~~sase");
  elsewhere.dispatch({ changes: { from: elsewhere.state.doc.length, insert: " more" } });
  host(elsewhere, "an edit below, from another pane");

  // Another opener, reached from a new one, is not new itself.
  const unfinished = "\n- [ ] #task Next\n\t~~~sase";
  const jumped = await editor(t, task + "\t|" + unfinished + "\n\tbody");
  keys(jumped, "~~~sase");
  jumped.move(unfinished.length);
  host(jumped, "an unfinished recipe under another task");
  const finished = await editor(t, task + "\t~~~sas|\n\tbody");
  keys(finished, "e");
  host(finished, "typing on a fence that was already there");
  const spaced = await editor(t, task + "\t~~~sase|  ");
  host(spaced, "spaces after the caret");

  const old = await editor(t, task + "\t~~~sase|\n\n- [ ] #task Next");
  starts(old, task + "\t~~~sase\n\t|\n\t~~~\n\n- [ ] #task Next", "an older opener with nothing below it");
});

test("edits above, moves along the line and backspaces keep the opener new", async t => {
  const view = await editor(t, "Prose\n" + task + "\t|\n\t- note");
  keys(view, "````sas@");
  view.backspace();
  view.type("e");
  view.move(-4);
  view.move(4);
  view.dispatch({ changes: { from: 0, insert: "More\n" } });
  view.dispatch({ changes: { from: 0, to: 1, insert: "M" } });
  starts(view, "More\nProse\n" + task + "\t````sase\n\t|\n\t````\n\t- note");
});

test("closed, duplicate, invalid, nested, ambiguous and ordinary fences stay with the host", async t => {
  const closed = "\n\t#x\n\t~~~";
  for (const [label, doc, text] of [
    ["existing closer", task + "\t|" + closed, "~~~sase"],
    ["empty existing block", task + "\t|\n\t~~~", "~~~sase"],
    ["second recipe below a closed one", task + "\t~~~sase" + closed + "\n\t|", "~~~sase"],
    ["masks another recipe below", task + "\t|\n\t~~~sase" + closed, "~~~~sase"],
    ["masks another with the other run", task + "\t|\n\t~~~sase" + closed, "```sase"],
    ["unknown word", task + "\t|", "~~~sase now"], ["bad machine", task + "\t|", "~~~sase @1st"],
    ["two machines", task + "\t|", "~~~sase @a @b"], ["another language", task + "\t|", "~~~bash"],
    ["no language", task + "\t|", "~~~"], ["prefix", task + "\t|", "~~~sasex"],
    ["under a note", task + "\t- note\n\t\t|", "~~~sase"],
    ["inside a recipe", task + "\t~~~~sase\n\t|\n\t~~~~", "~~~sase"],
    ["inside a code block", task + "\t~~~~md\n\t|\n\t~~~~", "```sase"],
    ["too shallow", task + " |", "~~~sase"], ["too deep", task + "\t\t|", "~~~sase"],
    ["no owner", "|", "~~~sase"], ["a list row without #task", "- plain\n\t|", "~~~sase"],
    ["frontmatter", "---\n- [ ] #task Sketch\n\t|\n---\n", "~~~sase"],
  ]) {
    const view = await editor(t, doc);
    keys(view, text, false);
    host(view, label);
  }
});

test("only plain Enter in a focused, editable view with one caret counts", async t => {
  const view = await editor(t, task + "\t|");
  keys(view, "~~~sase");
  const refused = (label, change) => {
    const undo = change();
    host(view, label);
    undo();
  };
  for (const extra of [{ shiftKey: true }, { altKey: true }, { metaKey: true }, { isComposing: true }]) {
    assert.equal(view.press("Enter", false, extra), false, JSON.stringify(extra));
  }
  assert.equal(view.press("Enter", true), false);
  assert.equal(view.press("Tab"), false);
  const { app } = view.instance;
  const set = (object, key, value) => () => {
    const last = object[key];
    object[key] = value;
    return () => { object[key] = last; };
  };
  refused("composition", set(view, "composing", true));
  refused("no focus", set(view, "hasFocus", false));
  refused("a suggestion menu", set(app.workspace, "editorSuggest", { currentSuggest: { isOpen: true } }));
  const snippets = active => ({ plugins: { "bob-snippets": { api: { snippets: { isSessionActive: v => active && v === view } } } } });
  refused("a Bob Snippets field", set(app, "plugins", snippets(true)));
  refused("a completion field", set(view.controller, "stops", [{ anchor: 0, head: 0 }]));
  const { head } = view.state.selection.main;
  view.dispatch({ selection: { anchor: head - 1, head } });
  host(view, "a selection");
  view.dispatch({ selection: { anchor: head } });
  view.move(-1);
  host(view, "not at the line end");
  view.move(1);

  Object.assign(app, { plugins: snippets(false) });
  app.workspace.editorSuggest = { currentSuggest: { isOpen: false } };
  starts(view, task + "\t~~~sase\n\t|\n\t~~~");
});

test("Vim must confirm plain insert mode, and Vim off allows typing", async t => {
  const view = await editor(t, task + "\t|");
  keys(view, "~~~sase");
  const vim = (state, overwrite = false) => { view.cm = { state: { overwrite, vim: state } }; };
  // Field values read from Obsidian 1.15 in each mode.
  for (const [label, state, overwrite] of [
    ["normal", { insertMode: false, visualMode: false, mode: "normal" }],
    ["before any mode change", { insertMode: false, visualMode: false }],
    ["visual", { insertMode: false, visualMode: true, mode: "visual" }],
    ["replace", { insertMode: true, visualMode: false, mode: "replace" }, true],
    ["overwrite alone", { insertMode: true, visualMode: false }, true],
    ["unknown", {}],
  ]) {
    vim(state, overwrite);
    host(view, label);
  }
  view.cm = undefined;
  view.instance.app.vault.getConfig = key => key === "vimMode";
  host(view, "Vim is on but its adapter is not there");
  vim({ insertMode: true, visualMode: false, mode: "insert" });
  starts(view, task + "\t~~~sase\n\t|\n\t~~~");

  const off = await editor(t, task + "\t|");
  off.instance.app.vault.getConfig = () => false;
  keys(off, "~~~sase");
  starts(off, task + "\t~~~sase\n\t|\n\t~~~");
});

test("the first key in a new recipe completes before any scan, warm or cold", async t => {
  for (const [text, first] of [["%", "%effort"], ["#p", "#paint"]]) {
    const warm = await open(t, "", {}, { doc: other + task + "\t|\n\t- note" });
    keys(warm.view, "````sase @work");
    assert.ok(warm.view.press("Enter"));
    assert.equal(warm.view.open, false);
    warm.view.type(text);
    await until(() => warm.view.open, text + " opens the menu");
    assert.equal(warm.view.labels[0], first);
    assert.equal(warm.instance.pending.size, 0, "no scan ran");
    assert.ok(warm.view.press("Tab"));
    assert.ok(warm.view.state.doc.toString().includes("\t" + first), "and Tab edits the new recipe");
  }

  const cold = await open(t, "", {}, { ready: false, doc: task + "\t|" });
  keys(cold.view, "~~~sase");
  assert.ok(cold.view.press("Enter"));
  cold.view.type("#p");
  cold.connect();
  await until(() => cold.view.open, "rows once the server is ready");
  assert.equal(cold.view.labels[0], "#paint");
});

test("Enter still accepts a row and starts a plain line inside the new recipe", async t => {
  const s = await open(t, "", {}, { doc: other + task + "\t|" });
  keys(s.view, "~~~sase");
  assert.ok(s.view.press("Enter"));
  s.view.type("#pa");
  await until(() => s.view.open && !s.view.controller.job);
  assert.ok(s.view.press("Enter"));
  assert.equal(show(s.view), other + task + "\t~~~sase\n\t#paint |\n\t~~~");
  host(s.view, "the next Enter is the editor's");
});
