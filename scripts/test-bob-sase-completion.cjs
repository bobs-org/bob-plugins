"use strict";
// Drives the real popup field and completion controller through CM6
// transactions against a fake server. Replies are held and released by hand.
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { setTimeout: delay } = require("node:timers/promises");
const test = require("node:test");
const { EditorState } = require("@codemirror/state");
const Plugin = require("../plugins/bob-sase/main.js");
const { loadPlugin, openEditor, fake, note } = require("./bob-sase-harness.cjs");
const contract = require("./fixtures/sase-completion-contract.json");
const {
  SaseDocuments, saseFences, saseOffset, saseRequestFor, saseKeyChoice, saseReplyApplies, saseToken,
  saseRows, saseQueries, saseNarrow, saseChoose, saseCompletionEdits, saseUri,
} = Plugin.helpers;

const recipe = (payload, indent = "\t") => ["- [ ] #task Sketch", indent + "~~~sase",
  ...payload.split("\n").map(line => indent + line), indent + "~~~"].join("\n");

async function until(condition, label = String(condition), timeout = 8000) {
  const end = Date.now() + timeout;
  while (!condition()) {
    if (Date.now() >= end) assert.fail("Expected: " + label);
    await delay(5);
  }
}

// A warm server with the given mode and an editor at the | in the payload.
async function open(t, payload, config = {}, { ready = true, ...options } = {}) {
  const { instance } = await loadPlugin(t, options);
  instance.cancelScans();
  clearTimeout(instance.warmTimer);
  let launches = 0;
  const env = { ...process.env, FAKE_SASE: JSON.stringify({ immediate: true, ...config }) };
  const runtime = {
    spawn() { launches++; return spawn(process.execPath, [fake, "lsp"], { env, stdio: ["pipe", "pipe", "inherit"] }); },
    preview: async () => null,
  };
  const resume = () => instance.resumeCompletions();
  const docs = new SaseDocuments(runtime, {
    onAnalysis() {}, onSync: resume, onReady: resume, onLost: resume, previewDelay: 30000,
  });
  docs.client.retryMs = 5;
  const view = openEditor(t, instance, recipe(payload));
  const connect = () => {
    instance.documents = docs;
    docs.update(note, instance.fences(view.state.doc));
  };
  const { client } = docs;
  // Hold a reply in this process, so releasing it after a key press never
  // races the accept deadline. A parked reply also outlives its cancellation.
  const parked = [];
  let parking = false;
  const canned = {};
  client.request = (method, ...rest) => {
    if (canned[method]) return canned[method]();
    const sent = Object.getPrototypeOf(client).request.call(client, method, ...rest);
    return parking && method === "textDocument/completion"
      ? sent.then(result => new Promise(resolve => parked.push(() => resolve(result)))) : sent;
  };
  const log = async method => {
    const all = await client.request("test/messages", {});
    return method ? all.filter(message => message.method === "textDocument/" + method) : all;
  };
  if (ready) {
    connect();
    await until(() => client.ready, "server ready");
  }
  return {
    instance, docs, client, view, connect, log, scopes: instance.app.keymap.scopes,
    get launches() { return launches; },
    canned,
    park() { parking = true; },
    parked: count => until(() => parked.length === count, "parked replies"),
    unpark() {
      parking = false;
      for (const send of parked.splice(0)) send();
    },
    contexts: async () => (await log("completion")).map(message => message.params.context),
    // Works before the server is ready too.
    release: (next = {}) => client.rpc.request("test/release", next),
    // One round trip: every reply sent before it has been handled.
    settle: () => client.request("test/messages", {}),
  };
}

test("every shared contract case passes through the production decisions", () => {
  for (const { request, shows, ...input } of contract.cases) {
    assert.deepEqual(saseRequestFor(input, contract.triggers), { request, shows }, JSON.stringify(input));
  }
  for (const { return: enter, tab, ...input } of contract.keys) {
    assert.deepEqual(saseKeyChoice(input), { return: enter, tab }, JSON.stringify(input));
  }
  for (const { apply, ...input } of contract.replies) {
    assert.equal(saseReplyApplies(input), apply, JSON.stringify(input));
  }
});

test("finished text compares the live span, its suffix, defaults and additional edits", () => {
  const enter = input => saseKeyChoice({ pending: false, ...input }).return;
  assert.equal(enter({ span: "#paint", insert: "#paint ${1}$0" }), "host", "empty stops add no text");
  assert.equal(enter({ span: "#Paint", insert: "#paint" }), "accept", "case matters");
  assert.equal(enter({ span: "opals", insert: "opal" }), "accept", "a suffix would go away");
  assert.equal(enter({ span: "#paint", insert: "#paint:${1:hue}" }), "accept");
  assert.equal(enter({ span: "", insert: "", extra: true }), "accept", "a second edit moves a tag");
  assert.equal(enter({ span: "a$1", insert: "a$1", snippet: false }), "host", "plain text is literal");
});

const item = (label, from, to, extra = {}) => ({
  label, textEdit: { range: { start: { line: 0, character: from }, end: { line: 0, character: to } }, newText: label }, ...extra,
});

test("rows map UTF-16 ranges and suffixes, drop unsafe edits and keep server order", () => {
  const doc = EditorState.create({ doc: recipe("🙂 %m:opal\n#x") }).doc;
  const [fence] = saseFences(doc);
  const position = { line: 0, character: 8 };
  const pos = saseOffset(fence, position);
  const second = { start: { line: 1, character: 0 }, end: { line: 1, character: 2 } };
  const { rows, spans } = saseRows(fence, position, pos - 5, [
    item("opal", 6, 10, { sortText: "2" }), item("zinc", 6, 10, { sortText: "1" }), item("amber", 6, 10, { sortText: "1" }),
    item("early", 3, 7), item("late", 9, 10), item("outside", 6, 99), { label: 4 }, { textEdit: {} },
    { ...item("wrong line", 0, 2), textEdit: { range: second, newText: "x" } },
    item("bad second edit", 6, 10, { additionalTextEdits: [{ range: { ...second, end: { line: 9, character: 0 } }, newText: "" }] }),
    item("moves", 6, 10, { sortText: "9", additionalTextEdits: [{ range: second, newText: "y" }] }),
  ]);
  assert.deepEqual(rows.map(row => row.label), ["zinc", "amber", "opal", "moves"], "ties keep reply order");
  const range = spans[rows[0].span];
  assert.equal(doc.sliceString(range.from, range.to), "opal");
  assert.equal(new Set(rows.map(row => row.span)).size, 1);
  assert.deepEqual(saseQueries(doc, spans, pos)[rows[0].span], "op");
  const mapped = saseCompletionEdits(fence, position, rows[2].item);
  assert.deepEqual(mapped.changes, [{ from: range.from, to: range.to, insert: "opal" }]);
});

test("narrowing ignores one sigil and case, and selection prefers a choice, an exact match, then a survivor", () => {
  const names = ["#paint", "Print", "@xlarge", "opal"];
  const [fence] = saseFences(recipe("#"));
  const { rows } = saseRows(fence, { line: 0, character: 1 }, fence.payloadStarts[0], names.map(name => item(name, 0, 1)));
  const queries = query => [null, query];
  const shown = query => saseNarrow(rows, queries(query)).map(row => row.label);
  assert.deepEqual(shown("p"), ["#paint", "Print"]);
  assert.deepEqual(shown("x"), ["@xlarge"]);
  assert.deepEqual(shown("aint"), [], "prefix only");
  assert.deepEqual(saseNarrow(rows, [null, null]), [], "a caret before the range hides its rows");
  const [paint, xlarge, print, opal] = ["#paint", "@xlarge", "Print", "opal"].map(name => rows.find(row => row.label === name));
  const choose = (query, previous, chosen, from = rows) => saseChoose(from, queries(query), previous, chosen).selected;
  assert.equal(choose("print", paint, true), paint);
  assert.equal(choose("print", paint, false), print);
  assert.equal(choose("p", xlarge, false), xlarge);
  assert.equal(choose("p", paint, true, [print, opal]), print);
  const preselected = { ...opal, item: { ...opal.item, preselect: true } };
  assert.equal(choose("p", undefined, false, [paint, preselected]), preselected);
  assert.deepEqual(saseChoose([], queries("p"), paint, true), { selected: null, chosen: false });
});

test("a bare # prefetches silently, then a letter shows cached rows while fresh ones load", async t => {
  const s = await open(t, "|");
  s.view.type("#");
  await s.settle();
  assert.equal(s.view.open, false);
  assert.equal(s.view.list.all.length, 3, "cached");
  assert.equal(s.scopes.length, 0);
  assert.equal(s.view.press("Tab"), false, "Bob Snippets can use Tab");
  await s.release({ hold: true });
  s.view.type("p");
  assert.deepEqual(s.view.labels, ["#paint", "#patch", "#print"], "before the reply");
  const { menu } = s.view.shown;
  s.view.type("a");
  assert.deepEqual(s.view.labels, ["#paint", "#patch"]);
  await s.release();
  await until(() => !s.view.controller.job);
  assert.equal(s.view.shown.menu, menu, "one DOM through edits and replies");
  assert.equal(s.view.opened, 1);
  assert.equal(s.scopes.length, 1, "one scope");
  s.view.backspace();
  s.view.backspace();
  assert.equal(s.view.payload, "#");
  assert.equal(s.view.open, false, "backspace to # hides the menu");
  assert.equal(s.scopes.length, 0);
  assert.deepEqual((await s.contexts()).map(c => [c.triggerKind, c.triggerCharacter]), Array(5).fill([2, "#"]));
});

test("a letter opens the menu when the # prefetch is late, empty or was never asked for", async t => {
  const late = await open(t, "|", { hold: true });
  late.view.type("#p");
  assert.equal(late.view.open, false);
  await late.release();
  await until(() => late.view.open);
  const sent = await late.log();
  const [first, second] = sent.filter(m => m.method === "textDocument/completion").map(m => m.id);
  const cancelled = sent.filter(m => m.method === "$/cancelRequest").map(m => m.params.id);
  assert.ok(cancelled.includes(first) && !cancelled.includes(second), "one request in flight");

  const empty = await open(t, "|", { limit: 0 });
  empty.view.type("#");
  await empty.settle();
  assert.equal(empty.view.list, null);
  await empty.release({ limit: 9 });
  empty.view.type("p");
  await until(() => empty.view.open);

  const cold = await open(t, "+demo %m:@xlarge #|");
  cold.view.type("p");
  await until(() => cold.view.open);
  assert.deepEqual(cold.view.labels, ["#paint", "#patch", "#print"]);
});

test("requests carry the last trigger, values match without their prefix and Ctrl+Space is explicit", async t => {
  const s = await open(t, "🙂 |");
  for (const [text, labels] of [["%", ["%effort", "%model"]], ["m", ["%model"]], [":", ["opal", "onyx", "@xlarge"]], ["o", ["opal", "onyx"]]]) {
    s.view.type(text);
    await until(() => !s.view.controller.job && s.view.open, text);
    assert.deepEqual(s.view.labels, labels);
  }
  s.view.type(" ");
  assert.equal(s.view.open, false, "whitespace closes");
  assert.equal(s.view.controller.job, null);
  assert.deepEqual((await s.contexts()).map(c => c.triggerCharacter), ["%", "%", ":", ":"]);
  assert.ok(s.view.press(" ", true));
  await until(() => s.view.open);
  assert.deepEqual(s.view.labels, ["palette.md", "sketch.md"]);
  assert.deepEqual((await s.contexts()).at(-1), { triggerKind: 1 });
  s.view.type("#");
  assert.equal(s.view.open, false, "rows for an empty line do not carry into a token");
  await s.settle();
  assert.ok(s.view.press(" ", true));
  await until(() => s.view.open, "Ctrl+Space at a bare #");
  assert.equal(s.view.labels.length, 3);
});

test("paste, undo, composition, moves, programmatic edits and echoes never start completion", async t => {
  const s = await open(t, "|");
  const insert = (text, userEvent) => {
    const { head } = s.view.state.selection.main;
    s.view.dispatch({ changes: { from: head, insert: text }, selection: { anchor: head + text.length }, userEvent });
  };
  for (const event of ["input.paste", "undo", "redo", "input.type.compose", "input.complete", "input.drop", undefined]) insert("#p", event);
  s.view.move(-1);
  s.view.move(1);
  s.view.backspace();
  s.view.composing = true;
  s.view.type("a");
  s.view.composing = false;
  s.view.hasFocus = false;
  s.view.type("b");
  s.view.hasFocus = true;
  assert.deepEqual(await s.contexts(), []);
  s.view.type(" #p");
  s.view.dispatch({ selection: s.view.state.selection });
  await until(() => s.view.open, "an echo keeps the request");
  s.view.dispatch({ selection: s.view.state.selection });
  assert.ok(s.view.open, "an echo keeps the rows");
  s.view.move(-1);
  assert.equal(s.view.open, false);
  assert.equal(s.view.controller.session, null);
});

test("Tab and Return accept a fresh row at once, in one edit, by row and not by index", async t => {
  for (const key of ["Tab", "Enter"]) {
    const s = await open(t, "|");
    s.view.type("#p");
    await until(() => s.view.open);
    assert.ok(s.view.press("n", true));
    assert.ok(s.view.press("ArrowDown"));
    assert.equal(s.view.selected, "#print");
    const edits = s.view.edits.length;
    assert.ok(s.view.press(key));
    assert.equal(s.view.payload, "#print:name");
    assert.equal(s.view.edits.length, edits + 1);
    assert.equal(s.view.open, false);
    const { from, to } = s.view.state.selection.main;
    assert.equal(s.view.state.sliceDoc(from, to), "name");
    const all = await s.log();
    assert.ok(!all.some(message => message.method === "workspace/executeCommand"));
    assert.equal(all.filter(message => message.method === "completionItem/resolve").length, 0, "the edit was complete");
    s.view.type("x");
    assert.ok(s.view.press("Tab"), "Tab moves to the last stop once no rows show");
  }
});

test("a row's command runs after its edit reaches the server, and not when the editor rejects the edit", async t => {
  const s = await open(t, "|");
  s.view.type("#pai");
  await until(() => s.view.open && !s.view.controller.job);
  const { dispatch } = s.view;
  s.view.dispatch = spec => dispatch(spec.userEvent === "input.complete" ? { effects: spec.effects } : spec);
  assert.ok(s.view.press("Tab"));
  assert.equal(s.view.payload, "#pai");
  s.view.dispatch = dispatch;
  assert.equal((await s.log()).filter(m => m.method === "workspace/executeCommand").length, 0);
  s.view.type("n");
  await until(() => s.view.open && !s.view.controller.job);
  assert.ok(s.view.press("Tab"));
  assert.equal(s.view.payload, "#paint ");
  const sent = (await s.log()).filter(m => /didChange|executeCommand/.test(m.method)).slice(-2);
  assert.equal(sent[0].params.contentChanges[0].text, "#paint ");
  assert.equal(sent[1].method, "workspace/executeCommand");
});

test("Tab during a refresh waits for that row in the current reply", async t => {
  const s = await open(t, "|");
  s.view.type("#p");
  await until(() => s.view.open);
  s.park();
  s.view.press("n", true);
  s.view.type("a");
  assert.equal(s.view.selected, "#patch", "an explicit selection survives");
  await s.parked(1);
  assert.ok(s.view.press("Tab"));
  assert.ok(s.view.press("Tab"), "one action, both keys consumed");
  assert.equal(s.view.payload, "#pa", "held rows never supply an edit");
  s.unpark();
  await until(() => s.view.payload === "#patch()");
  assert.equal(s.view.edits.length, 4);
});

test("a click waits like Tab, and applies the row under the pointer", async t => {
  const s = await open(t, "|");
  s.view.type("#p");
  await until(() => s.view.open);
  s.park();
  s.view.type("a");
  await s.parked(1);
  const [, patch] = s.view.shown.menu.dom.children;
  assert.equal(patch.children[0].textContent, "#patch");
  patch.dispatchEvent(Object.assign(new Event("mousedown", { cancelable: true }), { button: 0 }));
  assert.equal(s.view.payload, "#pa");
  s.unpark();
  await until(() => s.view.payload === "#patch()");
});

test("a superseded reply that still arrives changes nothing and settles no accept", async t => {
  const s = await open(t, "|");
  s.view.type("#p");
  await until(() => s.view.open);
  s.park();
  s.view.type("a");
  await s.parked(1);
  s.view.type("i");
  await s.parked(2);
  const { list } = s.view;
  assert.ok(s.view.press("Tab"));
  s.view.press("Escape");
  s.unpark();
  await s.settle();
  assert.deepEqual(list.rows.map(row => row.label), ["#paint"]);
  assert.equal(s.view.open, false);
  assert.equal(s.view.payload, "#pai");
});

test("a waiting accept ends on edits, undo, moves, a new selection, Escape, blur, rebind and restart", async t => {
  const act = {
    edit: s => s.view.type("i"),
    undo: s => {
      s.view.type("i");
      s.view.dispatch({ changes: { from: s.view.state.selection.main.head - 1, to: s.view.state.selection.main.head }, userEvent: "undo" });
    },
    move: s => s.view.move(-1),
    choice: s => s.view.press("n", true),
    escape: s => assert.ok(s.view.press("Escape")),
    blur: s => s.view.focus(false),
    rebind: s => {
      const entry = s.docs.notes.get(note).values().next().value;
      entry.project = "demo";
      s.docs.route(entry);
    },
    restart: async s => {
      s.client.rpc.child.kill();
      await until(() => s.launches === 2 && s.client.ready, "restarted");
    },
  };
  await Promise.all(Object.entries(act).map(async ([name, run]) => {
    const s = await open(t, "|");
    s.view.type("#p");
    await until(() => s.view.open);
    await s.release({ hold: true });
    s.view.type("a");
    assert.ok(s.view.press("Tab"), name);
    await run(s);
    await until(() => !s.view.controller.accepting, name);
    await s.release({ hold: false });
    await s.settle();
    const expected = name === "edit" ? "#pai" : "#pa";
    assert.equal(s.view.payload, expected, name + " applies nothing");
  }));
});

test("an accept gives up on a missing or ambiguous row, a failure and a slow reply", async t => {
  const start = async config => {
    const s = await open(t, "|");
    s.view.type("#p");
    await until(() => s.view.open);
    await s.release({ hold: true, ...config });
    s.view.type("a");
    assert.ok(s.view.press("Tab"));
    return s;
  };
  const [missing, failed, slow] = await Promise.all([start({ limit: 0 }), start(), start()]);
  await missing.release();
  await until(() => !missing.view.open);
  assert.equal(missing.view.controller.accepting, null);
  failed.client.rpc.cancel(failed.view.controller);
  await until(() => !failed.view.open, "a failed request releases the keys");
  assert.equal(failed.view.controller.accepting, null);
  await until(() => !slow.view.controller.accepting, "250 ms deadline");
  assert.ok(slow.view.open, "rows stay for another try");
  await slow.release();
  await slow.settle();
  for (const s of [missing, failed, slow]) assert.equal(s.view.payload, "#pa");

  const twice = await open(t, "|");
  twice.view.type("#p");
  await until(() => twice.view.open);
  await twice.release({ hold: true });
  twice.view.type("a");
  twice.view.press("Tab");
  const { job } = twice.view.controller;
  const { all } = twice.view.list;
  twice.view.controller.job = null;
  twice.view.controller.receive(job, all.slice(0, 1).concat(all.slice(0, 1)).map(row => ({
    ...row.item, textEdit: { ...row.item.textEdit, range: { start: { line: 0, character: 0 }, end: { line: 0, character: 3 } } },
  })));
  assert.equal(twice.view.controller.accepting, null);
  assert.equal(twice.view.payload, "#pa");
});

test("Return passes through on finished text, even during a refresh, while Tab still accepts", async t => {
  const s = await open(t, "|");
  s.view.type("%m:opa");
  await until(() => s.view.open && !s.view.controller.job);
  await s.release({ hold: true });
  s.view.type("l");
  assert.ok(s.view.open);
  assert.ok(s.view.controller.job);
  assert.equal(s.view.press("Enter"), false);
  assert.equal(s.view.open, false);
  await s.release({ hold: false });
  await s.settle();
  assert.equal(s.view.open, false, "the late reply stays away");
  assert.equal(s.view.payload, "%m:opal");

  const tab = await open(t, "|");
  tab.view.type("#paint");
  await until(() => tab.view.open && !tab.view.controller.job);
  assert.ok(tab.view.press("Tab"));
  assert.equal(tab.view.payload, "#paint ");

  const suffix = await open(t, "🙂 %m:op|aque");
  suffix.view.type("a");
  await until(() => suffix.view.open);
  assert.ok(suffix.view.press("Enter"), "the suffix would change");
  assert.equal(suffix.view.payload, "🙂 %m:opal");
});

test("no rows means no keys: before the first reply, after an empty one and after narrowing to nothing", async t => {
  const s = await open(t, "|", { hold: true });
  const yields = label => {
    for (const [key, ctrl] of [["Enter"], ["Tab"], ["ArrowDown"], ["n", true], ["p", true]]) {
      assert.equal(s.view.press(key, ctrl), false, label + " " + key);
    }
  };
  s.view.type("#p");
  yields("pending");
  await s.release({ hold: false });
  await until(() => s.view.open);
  await s.release({ hold: true });
  s.view.type("z");
  yields("narrowed");
  await s.release();
  await until(() => !s.view.controller.job);
  yields("empty");
  assert.equal(s.view.list, null);
  s.view.backspace();
  await s.release();
  await until(() => s.view.open, "deleting back asks again");
});

test("Escape silences the token until the caret leaves it, it goes, or Ctrl+Space asks", async t => {
  for (const [key, ctrl] of [["Escape"], ["[", true]]) {
    const s = await open(t, "|");
    const reopen = async text => {
      s.view.type(text);
      await until(() => s.view.open, "reopens after " + JSON.stringify(text));
    };
    const quiet = async text => {
      s.view.type(text);
      await s.settle();
      assert.equal(s.view.open, false);
      assert.equal(s.view.controller.job, null);
    };
    await reopen("#p");
    assert.ok(s.view.press(key, ctrl));
    assert.equal(s.view.open, false);
    await quiet("a");
    s.view.move(-1);
    s.view.move(1);
    s.view.dispatch({ changes: { from: 0, insert: "\n" } });
    s.view.backspace();
    await quiet("a");
    await reopen(" #p");
    s.view.press(key, ctrl);
    s.view.backspace();
    s.view.backspace();
    await reopen("#p");
    s.view.press(key, ctrl);
    assert.ok(s.view.press(" ", true));
    await until(() => s.view.open);
    s.view.type("a");
    assert.ok(s.view.open, "Ctrl+Space lifts the silence");
  }
});

test("Escape with nothing on screen stays with the editor and cancels the request", async t => {
  const s = await open(t, "|", { hold: true });
  s.view.type("#p");
  assert.equal(s.view.press("Escape"), false);
  await s.release();
  await s.settle();
  assert.equal(s.view.open, false);
  s.view.type("a");
  await s.release();
  await until(() => s.view.open, "only a visible menu silences");
});

test("a relocated project tag applies both edits together", async t => {
  const s = await open(t, "🙂 #paint |");
  s.view.type("+d");
  await until(() => s.view.open);
  assert.deepEqual(s.view.labels, ["demo", "delta"]);
  assert.ok(s.view.press("Enter"));
  assert.equal(s.view.payload, "+demo 🙂 #paint ");
  assert.equal(s.view.state.selection.main.head, s.view.state.doc.line(3).to);
});

// Answer a resolve from this process with the server's own details.
async function resolved(s) {
  const details = await s.client.request("completionItem/resolve", s.view.list.selected.item);
  s.canned["completionItem/resolve"] = async () => details;
}

test("resolve-only rows wait for their edit, and a failed resolve leaves the text alone", async t => {
  const s = await open(t, "|", { immediate: false });
  s.view.type("#p");
  await until(() => s.view.open);
  await resolved(s);
  assert.ok(s.view.press("Tab"));
  await until(() => s.view.payload !== "#p");
  assert.equal(s.view.payload, "#plan(scope)\n🙂 !");
  assert.equal(s.view.edits.length, 3);

  const failed = await open(t, "|", { immediate: false });
  failed.canned["completionItem/resolve"] = async () => { throw Error("No details"); };
  failed.view.type("#p");
  await until(() => failed.view.open);
  assert.ok(failed.view.press("Tab"));
  await until(() => !failed.view.controller.accepting);
  assert.equal(failed.view.payload, "#p");
  // A complete edit survives a failed resolve.
  const { list } = failed.view;
  const row = { ...list.selected, item: { ...item("#plan", 0, 2), data: {} } };
  failed.view.controller.accept(row);
  await until(() => failed.view.payload === "#plan");

  const slow = await open(t, "|", { immediate: false });
  slow.view.type("#p");
  await until(() => slow.view.open);
  await slow.release({ hold: true });
  slow.view.press("Tab");
  await until(() => !slow.view.controller.accepting, "resolve shares the deadline");
  await slow.release();
  await slow.settle();
  assert.equal(slow.view.payload, "#p");
});

test("a typed ( collapses the spacer without needing a completion, a pasted one does not", async t => {
  for (const event of ["input.type", "input.paste"]) {
    const s = await open(t, "|", { immediate: false });
    s.view.type("#t");
    await until(() => s.view.open);
    await resolved(s);
    s.view.press("Tab");
    await until(() => s.view.payload === "#taskdemo ");
    await s.settle();
    const { head } = s.view.state.selection.main;
    s.view.dispatch({ changes: { from: head, insert: "()" }, selection: { anchor: head + 1 }, userEvent: event });
    await s.settle();
    await s.settle();
    assert.equal(s.view.payload, event === "input.type" ? "#taskdemo()" : "#taskdemo ()");
    assert.equal((await s.log("onTypeFormatting")).length, event === "input.type" ? 1 : 0);
  }
});

test("quick fixes still accept on Enter and stay out of completion state", async t => {
  const s = await open(t, "|#bad");
  const pos = s.view.state.selection.main.head;
  await until(() => s.client.documents.values().next().value.diagnostics?.length);
  assert.ok(s.view.controller.fix(pos));
  await until(() => s.view.open);
  assert.deepEqual(s.view.labels, ["Replace with #plan"]);
  assert.equal(s.view.shown.menu.dom.attributes["aria-label"], "SASE quick fixes");
  assert.ok(s.view.press("Enter"));
  assert.equal(s.view.payload, "#plan");
  assert.equal(s.view.controller.silenced ?? null, null);
});

test("input typed before the server is ready completes once, after its latest text is sent", async t => {
  const s = await open(t, "|", { holdInit: true }, { ready: false });
  assert.equal(s.instance.documents, undefined);
  s.view.type("#");
  s.connect();
  s.view.type("p");
  assert.equal(s.view.open, false);
  assert.equal(s.view.press("Tab"), false);
  await until(() => s.view.message, "startup notice");
  assert.equal(s.view.message, "Starting SASE…");
  assert.equal(s.view.press("Tab"), false, "the message owns no keys");
  assert.equal(s.view.press("Enter"), false);
  assert.equal(s.scopes.length, 0);
  s.view.type("a");
  assert.equal(s.view.message, "Starting SASE…");
  await s.release();
  await until(() => s.view.open);
  assert.deepEqual(s.view.labels, ["#paint", "#patch"]);
  assert.equal(s.view.message, null);
  const all = await s.log();
  assert.equal(all.filter(m => m.method === "textDocument/completion").length, 1);
  const sent = all.findLast(m => /did(Open|Change)$/.test(m.method));
  assert.equal(sent.params.textDocument.text ?? sent.params.contentChanges[0].text, "#pa");
  assert.ok(all.indexOf(sent) < all.findIndex(m => m.method === "textDocument/completion"));
});

test("cold Ctrl+Space keeps its intent, while a move, whitespace, Escape and blur cancel startup input", async t => {
  const act = {
    explicit: null,
    move: s => s.view.move(-1),
    whitespace: s => s.view.type(" "),
    escape: s => assert.equal(s.view.press("Escape"), false),
    blur: s => s.view.focus(false),
  };
  await Promise.all(Object.entries(act).map(async ([name, run]) => {
    const s = await open(t, "|", { holdInit: true }, { ready: false });
    s.connect();
    if (name === "explicit") assert.ok(s.view.press(" ", true));
    else s.view.type("%");
    await until(() => s.view.message, name);
    run?.(s);
    await delay(0);
    if (run) assert.equal(s.view.message, null, name);
    await s.release();
    await until(() => s.client.ready, name);
    await s.settle();
    await s.settle();
    assert.equal(s.view.open, name === "explicit", name);
    assert.deepEqual(await s.contexts(), name === "explicit" ? [{ triggerKind: 1 }] : [], name);
  }));
});

test("prose stays quiet while the server starts, and a dead server clears the message", async t => {
  const s = await open(t, "|", { holdInit: true }, { ready: false });
  s.connect();
  s.view.type("note:");
  await delay(180);
  assert.equal(s.view.message, null);
  s.view.type(" %");
  await until(() => s.view.message);
  s.client.retryMs = 60000;
  s.client.rpc.child.kill();
  await until(() => !s.view.message);
});

test("a restart or a new binding asks again once, but never reopens a dismissed menu", async t => {
  const s = await open(t, "|");
  s.view.type("#p");
  await until(() => s.view.open);
  const entry = s.docs.notes.get(note).values().next().value;
  entry.project = "demo";
  s.docs.route(entry);
  await until(() => s.view.list?.reply.document.uri.includes("project=demo"));
  assert.ok(s.view.open);
  assert.equal((await s.contexts()).length, 3, "#, #p and once more for the new binding");
  s.client.rpc.child.kill();
  await until(() => !s.view.open);
  await until(() => s.view.open, "rows after a restart");
  assert.equal((await s.contexts()).length, 1);
  s.view.press("Escape");
  entry.project = null;
  s.docs.route(entry);
  await s.settle();
  assert.equal(s.view.open, false);
  assert.equal((await s.contexts()).length, 1);
});

test("a rejected URI project reopens without it once per server and keeps the typed project", async t => {
  const s = await open(t, "+gone |", { projects: ["demo"] });
  let entry = s.docs.notes.get(note).values().next().value;
  const plain = saseUri(note, 1);
  const bind = project => {
    entry.project = project;
    s.docs.route(entry);
  };
  await s.release({ hold: true });
  s.view.type("#p");
  bind("unknown");
  await until(() => entry.uri === plain, "reopened");
  await s.release({ hold: false });
  await until(() => s.view.open, "the request ran again");
  assert.equal(s.view.payload, "+gone #p");
  const opens = (await s.log("didOpen")).length;
  bind("unknown");
  await s.settle();
  assert.equal((await s.log("didOpen")).length, opens, "a preview refresh cannot loop");
  assert.equal(s.docs.effectiveProject(note, 0), "unknown", "Bob's label stays");
  bind("demo");
  await s.settle();
  assert.equal(entry.uri, saseUri(note, 1, "demo"));
  bind("unknown");
  s.client.rpc.child.kill();
  await until(() => s.launches === 2 && s.docs.rejected.has("unknown"), "a new server gets asked again");
  await until(() => entry.uri === plain);
});

test("the server starts once after launch, shares its peer with a first recipe and respects every off switch", async t => {
  const idle = await loadPlugin(t);
  idle.instance.warm(10);
  await until(() => idle.instance.documents?.client.ready, "warm without a recipe");
  const { client } = idle.instance.documents;
  const { rpc } = client;
  idle.views.push({ file: { path: note }, editor: { cm: { state: EditorState.create({ doc: recipe("#paint") }) } } });
  idle.events["layout-change"]();
  await until(() => client.documents.size === 1);
  assert.equal(client.rpc, rpc);

  const recipeFirst = await loadPlugin(t);
  recipeFirst.views.push({ file: { path: note }, editor: { cm: { state: EditorState.create({ doc: recipe("#paint") }) } } });
  recipeFirst.events["layout-change"]();
  await until(() => recipeFirst.instance.documents);
  const { documents } = recipeFirst.instance;
  const first = documents.client.rpc;
  recipeFirst.instance.warm(0);
  await delay(20);
  assert.equal(recipeFirst.instance.documents, documents);
  assert.equal(documents.client.rpc, first);

  for (const options of [{ mobile: true }, { enabled: false }]) {
    const { instance, loads } = await loadPlugin(t, options);
    instance.warm(0);
    await delay(20);
    assert.equal(instance.documents, undefined);
    assert.deepEqual(loads, []);
  }
  const missing = await loadPlugin(t, { missing: true });
  missing.instance.warm(0);
  await delay(20);
  assert.equal(missing.instance.documents, undefined, "silent, and the first recipe looks again");
  for (const stop of [i => i.configure({ enabled: false }), i => i.configure({ sasePath: "" }), i => i.onunload()]) {
    const { instance } = await loadPlugin(t);
    instance.warm(15);
    await stop(instance);
    await delay(40);
    assert.equal(instance.documents, undefined);
  }
});

test("a host without sase shows no startup message once the first recipe is scanned", async t => {
  const { instance } = await loadPlugin(t, { missing: true });
  const view = openEditor(t, instance, recipe("|"));
  view.type("%");
  assert.ok(view.controller.session);
  instance.scan(note, { editor: { cm: view } });
  assert.equal(instance.documents, null);
  await until(() => !view.controller.session);
  view.type("m");
  assert.equal(view.controller.session, null);
  assert.equal(view.press(" ", true), false);
});

test("a token is the text since the last whitespace", () => {
  for (const [before, token] of [["", ""], ["a b", "b"], ["a ", ""], ["\t#p", "#p"], ["🙂%m:", "🙂%m:"]]) {
    assert.equal(saseToken(before), token);
  }
});
