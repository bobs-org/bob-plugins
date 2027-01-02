"use strict";
const assert = require("node:assert/strict");
const { once } = require("node:events");
const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { setTimeout: delay } = require("node:timers/promises");
const test = require("node:test");
const { EditorState } = require("@codemirror/state");
const Plugin = require("../plugins/bob-sase/main.js");
const {
  resolveSase, saseRuntime, saseFences, saseOffset, sasePosition, saseUri, saseProject,
  SaseFrames, SaseClient, SaseDocuments, saseDecodeTokens, saseDiagnosticSpans,
  saseCardBadges, taskSaseMachineTitle, taskSaseOwnerArmed, taskSaseMachinesNormalize,
  taskSaseMachinePillFor, taskSaseMachinesRead, taskSaseMachinePill,
} = Plugin.helpers;

const { loadPlugin, openEditor, setMachines, FakeElement, fake, note } = require("./bob-sase-harness.cjs");
const contract = require("./fixtures/sase-completion-contract.json");
const recipe = (payload = "#plan") =>
  ["- [ ] #task Fix me", "\t~~~sase", "\t" + payload, "\t~~~"].join("\n");
const uri = "sase-block://A%20%231%2F%C3%A9.md#2?bob_block=1";
function fixture() {
  fs.accessSync(fake, fs.constants.X_OK);
  return saseRuntime({ enabled: true, sasePath: fake }, __dirname);
}
const messages = client => client.request("test/messages", {});
async function until(condition, timeout = 4000) {
  const end = Date.now() + timeout;
  while (!condition()) {
    if (Date.now() >= end) assert.fail("Expected condition was not met: " + condition);
    await delay(10);
  }
}

test("UTF-16 positions round-trip over CM6 and raw CRLF, tabs, spaces, astral and blank lines", () => {
  const text = [
    "🙂", "- [x] #task A", "    ~~~~sase", "\t🙂é", "      #plan", "", "    ~~~~~",
    "- [ ] #task B", "\t- ~~~ SASE", "\t  +p", "\t  ~~~",
  ].join("\r\n");
  const doc = EditorState.create({ doc: text }).doc;
  for (const source of [text, doc]) {
    const [a, b] = saseFences(source);
    assert.equal(a.text, "🙂é\n  #plan\n");
    assert.equal(a.contentPrefix, "    ");
    assert.equal(b.text, "+p");
    assert.equal(b.contentPrefix, "      ");
    assert.equal(saseOffset(a, { line: 0, character: 2 }), source.toString().indexOf("é"));
    assert.equal(saseOffset(b, { line: 0, character: 0 }), source.toString().indexOf("+p"));
    assert.equal(sasePosition(a, a.payloadStarts[0] - 1), null);
    assert.equal(sasePosition(a, a.payloadStarts[0] + 5), null);
    assert.equal(saseOffset(a, { line: 0, character: 5 }), null);
    assert.equal(saseOffset(a, { line: 3, character: 0 }), null);
    assert.equal(sasePosition(a, a.to), null);
    for (const fence of [a, b]) {
      fence.payloadLines.forEach((line, i) => {
        for (let character = 0; character <= line.length; character++) {
          const p = { line: i, character };
          const offset = saseOffset(fence, p);
          assert.deepEqual(sasePosition(fence, offset), p);
          if (source === doc) assert.equal(offset, doc.line(fence.openIndex + 2 + i).from + fence.payloadOffsets[i] + character);
        }
      });
    }
  }
  assert.deepEqual(saseFences("~~~sase\n#plan\n~~~"), []);
  assert.deepEqual(saseFences(recipe().replace("\t~~~sase", "\t- note\n\t\t~~~sase")), []);
  assert.deepEqual(saseFences(recipe().slice(0, -3)), []);
  assert.equal(saseFences(recipe().replace("\t#plan\n", ""))[0].text, "");
});

test("executable lookup prefers override, user bin, Homebrew then PATH and skips missing entries", () => {
  const present = new Set(["/custom", "/user/.local/bin/sase", "/opt/homebrew/bin/sase", "/usr/local/bin/sase", "/path/sase"]);
  const files = {
    constants: { X_OK: 1 }, accessSync(file, mode) { assert.equal(mode, 1); if (!present.has(file)) throw Error(); },
    statSync: () => ({ isFile: () => true }),
  };
  for (const file of [...present]) {
    assert.equal(resolveSase("/custom", files, path.posix, "/user", ":.:/path"), file);
    present.delete(file);
  }
  assert.equal(resolveSase("", files, path.posix, "/user", ""), null);
  assert.equal(saseProject({ route: { project: "gh_private_repo" } }), null);
  assert.equal(saseProject({ route: { project: "gh:o/p" } }), null);
  assert.equal(saseUri(note, 1, "é &p"), "sase-block://A%20%231%2F%C3%A9.md#2?project=%C3%A9%20%26p&bob_block=1");
});

test("stdio accepts byte splits inside emoji and multiple frames, rejects malformed lengths", () => {
  const body = JSON.stringify({ message: "😄" });
  const frame = Buffer.from("Content-Length: " + Buffer.byteLength(body) + "\r\nContent-Type: application/json\r\n\r\n" + body);
  const decoder = new SaseFrames();
  const seen = [];
  for (const byte of frame) decoder.push(Buffer.from([byte]), message => seen.push(message));
  decoder.push(Buffer.concat([frame, frame]), message => seen.push(message));
  assert.deepEqual(seen, Array(3).fill({ message: "😄" }));
  assert.throws(() => decoder.push(Buffer.from("Content-Length: -1\r\n\r\n"), () => {}), /length/);
});

test("fake server negotiates, publishes, cancels superseded and timed-out requests, exits cleanly", async t => {
  const events = [];
  const client = new SaseClient(fixture(), { onNotification: (...args) => events.push(args) });
  t.after(() => client.shutdown());
  client.sync(uri, "🙂");
  client.sync(uri, "🙂#plan");
  await until(() => events.length);
  assert.equal(events[0][0], "textDocument/publishDiagnostics");
  assert.deepEqual(client.triggerCharacters, contract.triggers);
  assert.deepEqual(client.legend.tokenTypes.slice(0, 3), ["function", "macro", "saseProjectTag"]);
  assert.equal(client.projectTagPalette.length, 18);
  const obsolete = assert.rejects(client.request("test/hang", {}, { key: "hover" }), /superseded/);
  assert.deepEqual(await client.request("test/echo", ["🙂"], { key: "hover" }), ["🙂"]);
  await obsolete;
  await assert.rejects(client.request("test/hang", {}, { timeout: 25 }), /timed out/);
  const log = await messages(client);
  assert.equal(log[0].params.capabilities.textDocument.completion.completionItem.snippetSupport, true);
  assert.equal(log[1].method, "initialized");
  assert.deepEqual(log[2].params.textDocument, { uri, version: 2, languageId: "sase", text: "🙂#plan" });
  assert.deepEqual(log.filter(m => m.method === "$/cancelRequest").map(m => m.params.id),
    log.filter(m => m.method === "test/hang").map(m => m.id));
  const exited = once(client.rpc.child, "close");
  await client.shutdown();
  assert.deepEqual(await exited, [0, null]);
});

test("one resident server, full changes, cached routes, moved and removed fences, stale previews", async t => {
  const requests = [];
  const runtime = fixture();
  runtime.preview = (path, line, signal) => new Promise(resolve => requests.push({ path, line, signal, resolve }));
  const docs = new SaseDocuments(runtime, { previewDelay: 1 });
  const { client } = docs;
  t.after(() => docs.shutdown());
  docs.update(note, []);
  assert.equal(client.rpc, undefined);
  docs.update(note, saseFences(recipe()));
  await until(() => client.ready && requests.length === 1);
  const peer = client.rpc;
  docs.update(note, saseFences(recipe("🙂#research")));
  await until(() => requests.length === 2);
  assert.equal(requests[0].signal.aborted, true);
  requests[0].resolve({ route: { project: "stale" } });
  requests[1].resolve({ route: { project: "bob" } });
  await until(() => docs.effectiveProject(note, 2) === "bob");
  assert.equal(docs.effectiveProject(note, 0), "bob");
  assert.equal(docs.effectiveProject(note, 4), null);
  docs.update(note, saseFences(recipe("🙂#research")));
  assert.equal(requests.length, 2);
  docs.update(note, saseFences(recipe("🙂#research")), true);
  await until(() => requests.length === 3);
  requests[2].resolve({ route: { project: "new" } });
  await until(() => docs.effectiveProject(note, 0) === "new");
  docs.update(note, saseFences("\n" + recipe() + "\n" + recipe()));
  await until(() => requests.length === 5);
  docs.update(note, []);
  assert.equal(requests[4].signal.aborted, true);
  assert.equal(client.rpc, peer);
  const log = (await messages(client)).slice(2);
  const bob = saseUri(note, 1, "bob");
  const updated = saseUri(note, 1, "new");
  const moved = saseUri(note, 2);
  const other = saseUri(note, 6);
  assert.deepEqual(log.map(m => [m.method.slice(13), m.params.textDocument.uri]), [
    ["didOpen", uri], ["didChange", uri], ["didClose", uri], ["didOpen", bob],
    ["didClose", bob], ["didOpen", updated], ["didClose", updated],
    ["didOpen", moved], ["didOpen", other], ["didClose", moved], ["didClose", other],
  ]);
  assert.deepEqual(log[1].params.contentChanges, [{ text: "🙂#research" }]);
  assert.equal(log[1].params.textDocument.version, 2);
  assert.equal(log[3].params.textDocument.text, "🙂#research");
});

test("retry replays the latest payload and repeated crashes give up once", async t => {
  let notices = 0;
  let launches = 0;
  const runtime = { spawn() {
    launches++;
    return spawn(process.execPath, [fake, "lsp", ...(launches > 2 ? ["--crash"] : [])]);
  } };
  const client = new SaseClient(runtime, { retryMs: 5, giveUp() { notices++; } });
  t.after(() => client.shutdown());
  client.sync(uri, "A");
  await until(() => client.ready);
  await assert.rejects(client.request("test/crash", {}));
  client.sync(uri, "B");
  await until(() => launches === 2 && client.ready);
  assert.equal((await messages(client))[2].params.textDocument.text, "B");
  await assert.rejects(client.request("test/crash", {}));
  await until(() => notices);
  client.sync(uri, "C");
  client.sync("other", "D");
  assert.equal(launches, 5);
  assert.equal(notices, 1);
});

test("open Markdown views share one document, debounce edits, close the last pane, and honor the toggle", async t => {
  const { instance, events, views, loads } = await loadPlugin(t);
  const file = { path: note };
  const editor = { cm: { state: EditorState.create({ doc: "~~~sase\n#plan\n~~~" }) } };
  views.push({ file, editor });
  await delay(15);
  assert.deepEqual(loads, []);
  editor.cm.state = EditorState.create({ doc: recipe() });
  views.push({ file, getMode: () => "preview", getViewData: () => recipe() });
  events["layout-change"]();
  const api = instance.api;
  assert.equal(api.version, 1);
  assert.equal(api.isCompletionOpen(editor.cm), false);
  assert.equal(api.fenceAt(editor.cm, 0), null);
  assert.equal(api.fenceAt(editor.cm, recipe().indexOf("~~~")), null);
  assert.equal(api.fenceAt(editor.cm, recipe().indexOf("#plan")).ownerIndex, 0);
  await until(() => api.effectiveProject(note, 2) === "demo-1");
  const client = instance.documents.client;
  assert.equal(client.documents.size, 1);
  const projected = saseUri(note, 1, "demo-1");
  assert.ok(client.documents.has(projected));
  for (const text of ["a", "ab", "abc"]) {
    editor.cm.state = EditorState.create({ doc: recipe(text) });
    events["editor-change"](editor, { file });
  }
  await until(() => client.documents.get(projected)?.text === "abc");
  assert.equal((await messages(client)).filter(m => m.method.endsWith("/didChange")).length, 1);
  views.pop();
  events["layout-change"]();
  await delay(15);
  assert.equal(client.documents.size, 1);
  views.pop();
  events["layout-change"]();
  await until(() => client.documents.size === 0);
  assert.equal((await messages(client)).at(-1).method, "textDocument/didClose");
  await instance.configure({ enabled: false });
  views.push({ file, editor });
  events["layout-change"]();
  await delay(15);
  assert.equal(instance.documents, undefined);
  assert.equal(client.stopped, true);
});

test("EditorSuggest closes only in direct task recipe payloads and returns on unload", async t => {
  const file = { path: note };
  const editor = { cm: {} };
  const calls = [];
  const manager = {
    close() { calls.push("close"); },
    trigger(...args) {
      assert.equal(this, manager);
      assert.deepEqual(args, [editor, file, true]);
      calls.push("suggest");
      return "original";
    },
  };
  const original = manager.trigger;
  const { instance } = await loadPlugin(t, { editorSuggest: manager });
  function at(doc, anchor) {
    editor.cm.state = EditorState.create({ doc, selection: { anchor } });
    return manager.trigger(editor, file, true);
  }
  assert.equal(at(recipe(), recipe().indexOf("#plan") + 1), undefined);
  assert.deepEqual(calls, ["close"]);
  for (const [doc, anchor] of [
    ["Prose #ta", 9],
    [recipe(), recipe().indexOf("~~~") + 1],
    [recipe(), recipe().lastIndexOf("~~~") + 1],
    [recipe(), recipe().indexOf("\t#plan")],
  ]) assert.equal(at(doc, anchor), "original");
  for (const doc of [
    "- [ ] #task A\n\t- Note\n\t\t~~~sase\n\t\t#plan\n\t\t~~~",
    "~~~sase\n#plan\n~~~",
    recipe().replace("sase", "js"),
  ]) assert.equal(at(doc, doc.indexOf("#plan") + 1), "original");
  assert.deepEqual(calls.slice(1), Array(7).fill("suggest"));
  instance.onunload();
  assert.equal(manager.trigger, original);
});

test("recipe suggestion guard works offline, on mobile and with the server disabled", async t => {
  for (const options of [{ mobile: true }, { missing: true }, { enabled: false }]) {
    let closed = false;
    const editorSuggest = { trigger() { assert.fail("unexpected suggest"); }, close() { closed = true; } };
    const { instance } = await loadPlugin(t, { editorSuggest, ...options });
    if (options.enabled === false) await instance.configure({ enabled: false });
    const state = EditorState.create({ doc: recipe(), selection: { anchor: recipe().indexOf("#plan") } });
    editorSuggest.trigger({ cm: { state } });
    assert.ok(closed);
  }
});

test("missing or incomplete EditorSuggest leaves the workspace alone", async t => {
  for (const editorSuggest of [undefined, {}, { trigger() {} }, { close() {} }]) {
    const original = editorSuggest?.trigger;
    const { instance } = await loadPlugin(t, { editorSuggest });
    assert.equal(instance.app.workspace.editorSuggest, editorSuggest);
    assert.equal(editorSuggest?.trigger, original);
  }
});

test("mobile and unavailable Node modules leave the synchronous payload API usable", async t => {
  for (const mobile of [true, false]) {
    const { instance, views, loads } = await loadPlugin(t, { mobile, missing: true });
    const cm = { state: EditorState.create({ doc: recipe() }) };
    views.push({ file: { path: note }, editor: { cm } });
    await delay(20);
    assert.ok(instance.api.fenceAt(cm, recipe().indexOf("#plan")));
    assert.equal(instance.api.effectiveProject(note, 0), null);
    assert.ok(!instance.documents);
    assert.ok(!loads.includes("child_process"));
    if (mobile) assert.deepEqual(loads, []);
  }
});

test("pending scans cannot leak another pane's text or start after disabling the client", async t => {
  const { instance, events, views, loads } = await loadPlugin(t);
  const file = { path: note };
  const editor = { cm: { state: EditorState.create({ doc: recipe("other pane") }) } };
  views.push({ file, editor });
  events["editor-change"](editor, { file });
  views[0].editor = { getValue: () => "ordinary note" };
  await delay(120);
  assert.deepEqual(loads, []);
  views[0].editor = editor;
  events["editor-change"](editor, { file });
  await instance.configure({ enabled: false });
  await delay(120);
  assert.equal(instance.documents, undefined);
  assert.ok(!loads.includes("child_process"), "only the machine list is read");
});

test("real sase lsp returns tokens, resolves a macro and collapses its optional spacer", async t => {
  if (process.env.BOB_SASE_INTEGRATION !== "1") return t.skip("Set BOB_SASE_INTEGRATION=1 to exercise sase lsp");
  const runtime = saseRuntime({ enabled: true }, __dirname);
  if (!runtime) return t.skip("sase executable not found on this host");
  const client = new SaseClient(runtime, { onAnalysis() {} });
  t.after(() => client.shutdown());
  const realUri = saseUri(note, 1, "demo");
  client.sync(realUri, "#plan");
  await until(() => client.ready || client.failures || client.stopped, 22000);
  assert.ok(client.ready, "sase lsp did not initialize");
  assert.ok(client.triggerCharacters.includes("#"));
  assert.ok(client.legend.tokenTypes.length);
  assert.equal(client.projectTagPalette.length, 18);
  const document = client.documents.get(realUri);
  await until(() => document.tokens && document.diagnostics, 10000);
  assert.ok(document.tokens.some(token => token.style === "macro" && token.from === 1 && token.to === 5));

  const textDocument = { uri };
  client.sync(uri, "#");
  const result = await client.request("textDocument/completion", {
    textDocument, position: { line: 0, character: 1 }, context: { triggerKind: 2, triggerCharacter: "#" },
  });
  const item = (result.items || result).find(row => row.command?.command === "sase.macroLsp.acceptCompletion");
  if (!item) return t.diagnostic("This host has no optional-argument macro to exercise spacer collapse");
  assert.ok(client.resolveCompletion && client.formatOnParen);
  const resolved = await client.request("completionItem/resolve", item);
  const text = resolved.textEdit.newText;
  assert.ok(text.endsWith(" "));
  client.sync(uri, text);
  const { command, arguments: args } = resolved.command;
  await client.request("workspace/executeCommand", { command, arguments: args });
  client.sync(uri, text + "()");
  const edits = await client.request("textDocument/onTypeFormatting", {
    textDocument, position: { line: 0, character: text.length + 1 },
    ch: "(", options: { tabSize: 4, insertSpaces: false },
  });
  const doc = recipe(text + "()");
  const mapped = Plugin.helpers.saseEdits(saseFences(doc)[0], edits);
  const state = EditorState.create({ doc }).update({ changes: mapped.changes }).state;
  assert.equal(state.doc.toString(), recipe(text.trimEnd() + "()"));
});

// The acceptance matrix, typed into the real controller against the real
// server. Set BOB_SASE_FIXED_SERVER=1 once `sase lsp` ends a directive at its
// value and keeps prose quiet. Until then those rows only report.
test("real sase lsp passes the completion matrix through the editor's own decisions", async t => {
  if (process.env.BOB_SASE_INTEGRATION !== "1") return t.skip("Set BOB_SASE_INTEGRATION=1 to exercise sase lsp");
  const runtime = saseRuntime({ enabled: true }, __dirname);
  if (!runtime) return t.skip("sase executable not found on this host");
  const fixed = process.env.BOB_SASE_FIXED_SERVER === "1";
  const { instance } = await loadPlugin(t);
  instance.cancelScans();
  clearTimeout(instance.warmTimer);
  const resume = () => instance.resumeCompletions();
  const docs = instance.documents = new SaseDocuments({ ...runtime, preview: async () => null },
    { onAnalysis() {}, onSync: resume, onReady: resume, onLost: resume, previewDelay: 30000 });
  const { client } = docs;
  const contexts = [];
  const times = [];
  const { request } = client;
  client.request = async (method, params, options) => {
    if (method !== "textDocument/completion") return request.call(client, method, params, options);
    contexts.push(params.context);
    const start = performance.now();
    const result = await request.call(client, method, params, options);
    times.push(performance.now() - start);
    return result;
  };
  const enter = (before, after = "") => {
    contexts.length = 0;
    const view = openEditor(t, instance, recipe(before + "|" + after));
    docs.update(note, saseFences(view.state.doc));
    return view;
  };
  const answered = view => until(() => !view.controller.job, 12000);
  const names = view => view.list?.rows.map(row => row.label) ?? [];

  const first = enter("");
  await until(() => client.ready || client.failures || client.stopped, 22000);
  assert.ok(client.ready, "sase lsp did not initialize");
  assert.deepEqual([...client.triggerCharacters].sort(), [...contract.triggers].sort());
  first.type("#p");
  await answered(first);
  const macros = names(first);
  t.diagnostic(macros.length + " macros match #p on this host");
  if (macros.length) assert.ok(first.open);

  const after = enter("%m:@xlarge ");
  after.type("#");
  await answered(after);
  assert.equal(after.open, false, "a bare # stays silent");
  after.type("p");
  await answered(after);
  if (fixed) {
    assert.ok(macros.length, "the baseline needs a macro that starts with p");
    assert.deepEqual(names(after), macros);
  } else t.diagnostic("after %m:@xlarge, " + names(after).length + " of " + macros.length + " macros");

  const values = enter("");
  values.type("%");
  await answered(values);
  assert.ok(values.open && names(values).length, "directives");
  values.type("m:");
  await answered(values);
  const models = names(values);
  assert.ok(values.open && models.length, "models");
  assert.deepEqual(contexts.at(-1), { triggerKind: 2, triggerCharacter: ":" });
  values.type(models.find(name => /^[a-z]/.test(name))[0]);
  assert.ok(values.open, "held rows match without %m:");
  await answered(values);
  assert.ok(values.open && names(values).length, "fresh rows match without %m:");
  const count = contexts.length;
  values.type(" ");
  assert.equal(values.open, false);
  assert.equal(contexts.length, count, "whitespace sends nothing");

  for (const prose of ["note:", "a,", "fix (a", "50%"]) {
    const view = enter("");
    view.type(prose);
    await answered(view);
    if (fixed) assert.deepEqual(names(view), [], prose);
    else t.diagnostic(JSON.stringify(prose) + " returns " + names(view).length + " automatic rows");
  }
  const blank = enter("");
  assert.ok(blank.press(" ", true));
  await answered(blank);
  assert.deepEqual(contexts, [{ triggerKind: 1 }]);
  t.diagnostic("Ctrl+Space on an empty line returns " + names(blank).length + " rows");
  times.sort((a, b) => a - b);
  t.diagnostic(times.length + " completions, median " + times[times.length >> 1].toFixed(1) +
    " ms, slowest " + times.at(-1).toFixed(1) + " ms");
});

function marks(state, plugin) {
  const result = [];
  const { decorations } = state.field(plugin.editor.highlights);
  decorations.between(0, state.doc.length, (from, to, mark) => {
    result.push({ from, to, text: state.sliceDoc(from, to), ...mark.spec });
  });
  return result.sort((a, b) => a.from - b.from);
}

test("relative tokens use the negotiated legend, modifier bits and all 18 server accents", () => {
  const tokenTypes = ["macro", "operator", "saseProjectTag", "function", "namespace",
    "string", "number", "parameter", "keyword", "type", "future", "jinjaVariable", "jinjaDelimiter"];
  const tokenModifiers = ["documentation", "disabled", "unknown", "sigil", "deprecated",
    ...Array.from({ length: 18 }, (_, i) => "accent" + (17 - i)), "alternation", "separator"];
  const legend = { tokenTypes, tokenModifiers };
  const colors = Array.from({ length: 18 }, (_, i) => "#abcdef".slice(0, 5) + String(i).padStart(2, "0"));
  const data = colors.flatMap((_, i) => [i ? 1 : 0, 2, 4, 2, 1 << (22 - i)]);
  const accents = saseDecodeTokens(data, legend, colors);
  assert.deepEqual(accents.map(token => token.accent), colors);
  assert.deepEqual(accents.map(token => [token.line, token.from, token.to]), colors.map((_, i) => [i, 2, 6]));
  const decoded = saseDecodeTokens(tokenTypes.flatMap((_, type) =>
    [0, 1, 1, type, type === 1 ? (1 << 23) | (1 << 24) : 0]), legend);
  assert.deepEqual(decoded.map(token => token.style), [
    "directive", "operator bob-sase-alternation bob-sase-separator", "project", "macro",
    "artifact", "string", "number", "parameter", "keyword", "type", "variable", "delimiter",
  ]);
  assert.equal(decoded.at(-1).from, 13, "unknown tokens still advance the delta cursor");
  assert.equal(saseDecodeTokens([0], legend), null);
  assert.equal(saseDecodeTokens([0, -1, 1, 1, 0], legend), null);
  assert.equal(saseDecodeTokens([0, 0, 1, 2, 32], legend, colors.map(() => "red;display:none"))[0].accent, undefined);
});

test("diagnostics split multiline ranges, preserve UTF-16 points and reject out-of-bounds rows", () => {
  const text = recipe("a🙂\n\t  #plan\n\tb");
  const [fence] = saseFences(text);
  const issue = (a, b, c, d, severity = 1) => ({
    severity, range: { start: { line: a, character: b }, end: { line: c, character: d } },
  });
  const spans = saseDiagnosticSpans(fence, [
    issue(0, 1, 2, 1), issue(0, 3, 0, 3, 2), issue(0, 0, 3, 1), issue(0, 0, 0, 1, 3),
    issue(0, 0, 1, 100), issue(2, 1, 0, 0), null,
  ]);
  assert.deepEqual(spans.map(span => text.slice(span.from, span.to)), ["🙂", "  #plan", "b", "🙂"]);
});

test("mobile, unavailable host and startup marks are lexical and confined to eligible payloads", async t => {
  const text = [
    "#plan +outside", "~~~sase", "#other", "~~~", recipe("+demo #plan %m:x {{ bob.bead_id }}"),
    "- [ ] #task B", "\t- note", "\t\t~~~sase", "\t\t#nested", "\t\t~~~",
  ].join("\n");
  for (const options of [{ mobile: true }, { missing: true }, {}]) {
    const { instance } = await loadPlugin(t, options);
    const state = EditorState.create({ doc: text, extensions: instance.extension });
    assert.deepEqual(marks(state, instance).map(m => m.text), ["+demo", "#plan", "%m", "{{", "bob.bead_id", "}}"]);
    const moved = state.update({ selection: { anchor: 2 } }).state;
    assert.equal(moved.field(instance.editor.highlights), state.field(instance.editor.highlights));
    for (const command of Object.values(instance.commands)) {
      assert.equal(command.editorCheckCallback(true, { cm: { state: moved } }), false);
    }
  }
});

test("semantic marks map through edits until replaced, reset on fence removal and never cover indentation", async t => {
  const { instance } = await loadPlugin(t);
  const text = recipe("+demo #plan %m:1\n\t🙂 {{ bob }} #bad #warn");
  const [fence] = saseFences(text);
  instance.cancelScans(); // This fixture drives the document lifecycle directly.
  const docs = instance.documents = new SaseDocuments(fixture(), { onAnalysis() {}, previewDelay: 30000 });
  docs.update(note, [fence]);
  const document = docs.client.documents.get(uri);
  await until(() => document.tokens && document.diagnostics);
  document.tokens.push({ line: 10, from: 0, to: 1, style: "macro" }, { line: 0, from: 0, to: 999, style: "keyword" });
  const state = EditorState.create({ doc: text, extensions: instance.extension });
  const initial = marks(state, instance);
  assert.deepEqual(initial.filter(m => m.semantic).map(m => m.text), ["+", "demo", "plan", "m", "bad", "warn"]);
  assert.deepEqual(initial.filter(m => m.diagnostic).map(m => m.text), ["#bad", "#warn"]);
  assert.equal(initial[0].attributes.style, "--bob-sase-accent: #B9589C");
  assert.ok(initial.some(m => m.text === "bob" && m.class.includes("variable")));
  const offset = text.indexOf("plan") + 2;
  const next = state.update({ changes: { from: offset, insert: "\n\t" } }).state;
  assert.deepEqual(marks(next, instance).filter(m => m.semantic).map(m => m.text),
    ["+", "demo", "pl", "an", "m", "bad", "warn"]);
  assert.equal(marks(next, instance).some(m => m.diagnostic), false);
  docs.update(note, instance.fences(next.doc));
  await until(() => document.version === 2 && document.tokens && document.diagnostics);
  docs.client.publish({ uri, version: 1, diagnostics: [] });
  assert.equal(document.diagnostics.length, 2);
  const fresh = next.update({ effects: instance.editor.refresh.of(null) }).state;
  assert.deepEqual(marks(fresh, instance).filter(m => m.semantic).map(m => m.text),
    ["+", "demo", "pl", "m", "bad", "warn"]);
  const removed = fresh.update({ changes: { from: 0, to: text.indexOf("~~~sase"), insert: "" } }).state;
  assert.deepEqual(marks(removed, instance), []);
});

test("hover uses virtual coordinates, shows diagnostics without docs and rejects replies after an edit", async t => {
  const { instance } = await loadPlugin(t);
  const text = recipe("🙂 #plan #bad");
  instance.cancelScans(); // This fixture drives the document lifecycle directly.
  const docs = instance.documents = new SaseDocuments(fixture(), { onAnalysis() {}, previewDelay: 30000 });
  docs.update(note, saseFences(text));
  const document = docs.client.documents.get(uri);
  await until(() => document.tokens && document.diagnostics);
  const state = EditorState.create({ doc: text, extensions: instance.extension });
  const cm = { state };
  const hover = instance.constructor.helpers.saseHover;
  const card = await hover(instance, cm, text.indexOf("plan"));
  assert.equal(text.slice(card.pos, card.end), "#plan");
  const { show, refresh, card: field } = instance.editor;
  const shown = state.update({ effects: show.of(card) }).state;
  assert.equal(shown.update({ effects: refresh.of(null) }).state.field(field), card);
  assert.equal(shown.update({ selection: { anchor: 1 } }).state.field(field), null);
  assert.equal((await messages(docs.client)).at(-1).params.position.character, 4);
  assert.ok(await hover(instance, cm, text.indexOf("bad")));
  assert.equal(await hover(instance, cm, 0), null);
  const pending = hover(instance, cm, text.indexOf("plan"));
  cm.state = state.update({ changes: { from: 0, insert: "\n" } }).state;
  assert.equal(await pending, null);
  docs.update(note, []);
  assert.equal(shown.update({ effects: refresh.of(null) }).state.field(field), null);
});

test("late token replies cannot replace a newer version or a reopened document at the same URI", async () => {
  const replies = [];
  const client = new SaseClient(null, { onAnalysis() {} });
  client.ready = true;
  client.legend = { tokenTypes: ["function"] };
  client.rpc = {
    notify() {}, cancel() {},
    request: () => new Promise(resolve => replies.push(length => resolve({ data: [0, 1, length, 0, 0] }))),
  };
  client.sync(uri, "#one");
  client.sync(uri, "#two2");
  replies[1](4);
  replies[0](3);
  await Promise.resolve();
  assert.equal(client.documents.get(uri).tokens[0].to, 5);
  client.close(uri);
  client.sync(uri, "#stale");
  const old = client.documents.get(uri);
  client.close(uri);
  client.sync(uri, "#new");
  replies[2](5);
  await Promise.resolve();
  assert.equal(old.tokens, undefined);
  assert.equal(client.documents.get(uri).tokens, undefined);
  replies[3](3);
  await Promise.resolve();
  assert.equal(client.documents.get(uri).tokens[0].to, 4);
});

test("snippet defaults, escaped punctuation, numeric order and the final stop use indented UTF-16 offsets", () => {
  const { saseSnippet } = Plugin.helpers;
  const snippet = saseSnippet("🙂 $2\r\n${1:a\\}b} \\$3 \\x $0!", "\t");
  assert.equal(snippet.text, "🙂 \n\ta}b $3 \\x !");
  assert.deepEqual(snippet.stops, [
    { number: 1, from: 5, to: 8 }, { number: 2, from: 3, to: 3 },
    { number: 0, from: 15, to: 15 },
  ]);
  assert.deepEqual(saseSnippet("$1\n${2:🙂}", "    "), {
    text: "\n    🙂",
    stops: [{ number: 1, from: 0, to: 0 }, { number: 2, from: 5, to: 7 }, { number: 0, from: 7, to: 7 }],
  });
  assert.equal(saseSnippet("foo $1\n$0", "  ", false).text, "foo $1\n  $0");
});

test("completion and fix edits stay in one payload, restore indent, and reject stale or overlapping ranges", () => {
  const { saseCompletionEdits, saseQuickFixes, saseEdits, saseIssuesAt } = Plugin.helpers;
  const source = recipe("🙂 x\n\t#pl").replaceAll("\t", "    ");
  const [fence] = saseFences(source);
  const pos = (line, character) => ({ line, character });
  const edit = (start, end, newText) => ({ range: { start, end }, newText });
  const first = edit(pos(0, 3), pos(0, 4), "long");
  const second = edit(pos(1, 0), pos(1, 3), "#plan\n${1:🙂}$0");
  const mapped = saseCompletionEdits(fence, pos(1, 3), {
    insertTextFormat: 2, textEdit: second, additionalTextEdits: [first],
  });
  const state = EditorState.create({ doc: source }).update({ changes: mapped.changes, selection: mapped.stops[0] }).state;
  assert.equal(state.doc.toString(), source.replace("🙂 x", "🙂 long").replace("#pl", "#plan\n    🙂"));
  assert.equal(state.sliceDoc(mapped.stops[0].anchor, mapped.stops[0].head), "🙂");
  assert.equal(mapped.stops[1].anchor, state.doc.line(5).to);
  assert.equal(saseEdits(fence, [first, first]), null);
  assert.equal(saseEdits(fence, [first, edit(pos(0, 0), pos(2, 0), "oops")]), null);
  assert.equal(saseEdits(fence, [edit(pos(1, 0), pos(0, 0), "")]), null);
  assert.equal(saseCompletionEdits(fence, pos(1, 3), { label: "x", insertText: "literal$1" }).changes[0].insert, "literal$1");
  const doc = { uri, version: 2 };
  const action = { title: "Fix both", kind: "quickfix", edit: { changes: { [uri]: [first, second] } } };
  const documentEdit = version => ({ ...action, edit: { documentChanges: [
    { textDocument: { uri, version }, edits: [second] },
  ] } });
  const fixes = saseQuickFixes(fence, doc, [
    { ...action, kind: "source" }, { ...action, disabled: { reason: "no" } },
    { ...action, edit: { changes: { [uri]: [first], other: [second] } } },
    documentEdit(1), action, documentEdit(2), documentEdit(null),
  ]);
  assert.deepEqual(fixes.map(f => f.mapped.changes.length), [2, 1, 1]);
  assert.equal(fixes[0].mapped.changes[1].insert, "#plan\n    ${1:🙂}$0");
  assert.deepEqual(saseIssuesAt(fence, [first, second], source.indexOf("#pl")), [second]);
  const point = edit(pos(1, 3), pos(1, 3), "");
  assert.deepEqual(saseIssuesAt(fence, [second, point], source.indexOf("#pl") + 3), [point]);
});

test("completion keys leave inactive editors, modified keys and composition alone", () => {
  const { saseCompletionKey: key } = Plugin.helpers;
  for (const [name, ctrlKey, action] of [
    ["Tab", false, "accept"], ["Enter", false, "accept"], ["n", true, "next"], ["p", true, "previous"],
    ["ArrowDown", false, "next"], ["ArrowUp", false, "previous"], ["Escape", false, "dismiss"], ["[", true, "dismiss"],
  ]) {
    const event = { key: name, ctrlKey };
    assert.equal(key(event, true), action);
    assert.equal(key(event, false), null);
    for (const modifier of ["shiftKey", "altKey", "metaKey", "isComposing"]) {
      assert.equal(key({ ...event, [modifier]: true }, true), null);
    }
  }
  assert.equal(key({ key: "Tab" }, false, true), "advance");
  assert.equal(key({ key: " ", ctrlKey: true }, false), "complete");
  assert.equal(key({ key: "n" }, true), null);
});

test("completion rejects markers, late resolution after moving the cursor and replies for replaced documents", async t => {
  const { instance } = await loadPlugin(t);
  instance.cancelScans();
  const docs = instance.documents = new SaseDocuments(fixture(), { previewDelay: 30000 });
  const view = openEditor(t, instance, recipe("🙂 #"), 0);
  const source = view.state.doc.toString();
  docs.update(note, saseFences(source));
  await until(() => docs.client.ready);
  assert.equal(view.press(" ", true), false, "outside the payload");
  const anchor = source.indexOf("🙂 #") + 4;
  view.dispatch({ selection: { anchor } });
  assert.ok(view.press(" ", true));
  await until(() => view.open);
  assert.equal((await messages(docs.client)).at(-1).params.position.character, 4);
  assert.ok(view.press("Tab"), "resolving");
  view.move(-1);
  await messages(docs.client);
  assert.equal(view.state.doc.toString(), source);
  assert.equal(view.open, false);
  view.move(1);
  assert.ok(view.press(" ", true));
  docs.update(note, []);
  docs.update(note, saseFences(source));
  await messages(docs.client);
  assert.equal(view.open, false);
  assert.ok(view.press(" ", true));
  assert.equal(view.press("Escape"), false, "Vim keeps Escape while nothing shows");
  await messages(docs.client);
  assert.equal(view.open, false);
});

test("cards show one through six lines and fold longer recipes including empty rows", () => {
  const { saseCardFold } = Plugin.helpers;
  for (const count of [1, 2, 6, 7, 80]) {
    const [fence] = saseFences(recipe("#plan" + "\n\t".repeat(count - 1)));
    assert.deepEqual(saseCardFold(fence, false), { count, foldable: count > 6, visible: count > 6 ? 1 : count });
    assert.equal(saseCardFold(fence, true).visible, count);
  }
});

test("the card header draws the same SASE mark as the task anatomy row", () => {
  const read = (...parts) => fs.readFileSync(path.join(__dirname, "..", "plugins", ...parts), "utf8");
  const card = [...read("bob-sase", "main.js").matchAll(/createSvg\("path", (.*)\);/g)];
  const anatomy = read("bob-ledger-tools", "styles.css").match(/--bob-anatomy-glyph-sase-block: url\(.*%3Cpath d='([^']+)'\/%3E/);
  assert.ok(anatomy, "Ledger Tools declares the mark");
  assert.deepEqual(card.map(match => match[1]), [`{ attr: { d: "${anatomy[1]}" } }`]);
});

test("card badges distinguish a note route, a block override, and a lexical-only leading project", () => {
  const { saseCardBadges } = Plugin.helpers;
  const [fence] = saseFences(recipe("  +demo-work #plan"));
  const preview = {
    ok: true, route: { project: "demo", via: "sase_block" }, visibility: "public",
    sase_block: { digest: "fixture", present: true, requires_cmdsub_gate: true },
  };
  const badges = saseCardBadges(fence, preview, [{ severity: 2 }, { severity: 1 }]);
  assert.deepEqual(badges, { project: "+demo ↗", override: true, machine: null, public: true, gate: true, issue: "error" });
  for (const via of ["stem", "sase_project", "override"]) {
    const inherited = { ...preview, route: { project: "base", via }, visibility: "private" };
    assert.deepEqual(saseCardBadges(fence, inherited, [{ severity: 2 }]), {
      project: "↳ base", override: false, machine: null, public: false, gate: true, issue: "warning",
    });
  }
  for (const offline of [null, { ...preview, ok: false }, { ...preview, sase_block: { present: false } }]) {
    assert.deepEqual(saseCardBadges(fence, offline), {
      project: "+demo-work ↗", override: true, machine: null, public: false, gate: false, issue: null,
    });
  }
  for (const text of ["#plan +later", "+gh_hidden", "+gh:a/b", "explain +project", "#plan"]) {
    assert.equal(saseCardBadges(saseFences(recipe(text))[0], null).project, null);
  }
});

test("card machine pills name the fence machine, ghost the default, and warn on unknown names", () => {
  const parsed = {
    agents: {
      writer: "athena",
      machines: [
        { name: "athena", label: "home server", color: "blue" },
        { name: "apollo", label: "rendezvous server", color: "orange", key: "p" },
      ],
    },
  };
  const armed = "- [ ] #task Fix me #agent ^fix";
  const idle = "- [ ] #task Fix me ^fix";
  assert.deepEqual(taskSaseMachinePill("apollo", armed, { parsed }),
    { kind: "named", name: "apollo", color: "orange" });
  assert.deepEqual(taskSaseMachinePill("apollo", idle, { parsed }),
    { kind: "named", name: "apollo", color: "orange" });
  assert.deepEqual(taskSaseMachinePill(null, armed, { parsed }),
    { kind: "default", name: "athena", color: "blue" });
  assert.equal(taskSaseMachinePill(null, idle, { parsed }), null);
  assert.deepEqual(taskSaseMachinePill("zeus", armed, { parsed }),
    { kind: "unknown", name: "zeus", color: null });
  assert.equal(taskSaseMachinePill("apollo", armed, { parsed: {} }), null);
  assert.equal(taskSaseMachinePill(null, armed, { parsed: {} }), null);
  assert.ok(taskSaseOwnerArmed(armed));
  for (const live of ["\t- [?] #task Nested #agent, then", "- [/] #task Fix me #Agent", "- [ ] #task `#plan` then #agent"]) {
    assert.equal(taskSaseOwnerArmed(live), true, live);
  }
  for (const other of [
    idle, "- [x] #task Done #agent", "- [-] #task Cancelled #agent", "- Not a task #agent",
    "- [ ] #task Fix me (#agent_plan)", "- [ ] #task Fix me #agents", "- [ ] #task Fix me x#agent",
    "- [ ] #task Write `#agent` tags", "- [ ] #task Read [the #agent docs](https://example.com)", null,
  ]) assert.equal(taskSaseOwnerArmed(other), false, String(other));
  // An email's subject is a link label, so a stranger can write it.
  for (const line of [
    "- [ ] #task Read [[mail/a|Ask #agent to pay]]",
    "- [ ] #task Read ![[mail/a|#agent_plan]] and [[b| (#agent) ]]",
    "- [ ] #task Read [[mail/a|Fix `x` then #agent go]]",
    "- [ ] #task Read [[mail/a|`[[` then #agent go]]",
    "- [ ] #task Say ` #agent ` in code",
    "- [ ] #task Glued [[mail/a]]#agent",
  ]) {
    assert.equal(taskSaseOwnerArmed(line), false, line);
    assert.equal(taskSaseOwnerArmed(`${line} #agent ^id`), true, line);
  }
  assert.ok(taskSaseOwnerArmed("- [ ] #task Never closed [[mail/a #agent"));
  assert.ok(taskSaseOwnerArmed("- [ ] #task Code `[[` #agent `]]`"));
  assert.deepEqual(taskSaseMachinesNormalize({ machines: [{ name: "Apollo", label: "x", color: "blue" }] }).invalid, true);
  assert.deepEqual(taskSaseMachinesNormalize({ machines: [{ name: "solo", label: "x", color: "teal" }] }).invalid, true);
  assert.deepEqual(taskSaseMachinesNormalize({ machines: "apollo" }).invalid, true);
  const pill = taskSaseMachinePill("Apollo", armed, { parsed });
  assert.deepEqual(pill, { kind: "named", name: "apollo", color: "orange" });
  const [fence] = saseFences("- [ ] #task Fix me #agent\n\t```sase @apollo\n\t#plan\n\t```");
  assert.equal(fence.machine, "apollo");
  const badges = saseCardBadges(fence, null, null, pill);
  assert.deepEqual(badges.machine, pill);
  assert.equal(taskSaseMachineTitle(pill), "Runs on apollo");
  assert.equal(taskSaseMachineTitle({ kind: "default", name: "athena" }), "Runs on athena (default machine)");
  assert.match(taskSaseMachineTitle({ kind: "unknown", name: "zeus" }), /Unknown machine/);
  assert.equal(taskSaseMachinePillFor("apollo", true, null), null);
  assert.equal(taskSaseMachinesRead({ fsModule: null }), null);
});

test("a fence that says a machine's old name wears the pill of the renamed machine", () => {
  const athena = { name: "athena", label: "home", color: "blue" };
  const hypnos = { name: "hypnos", label: "laptop", color: "green", hosts: ["mac", "Kellys-MacBook-Pro.local"] };
  const armed = "- [ ] #task Fix me #agent";
  const normalize = (...machines) => taskSaseMachinesNormalize({ writer: "athena", machines });
  const pill = (name, config = normalize(athena, hypnos)) => taskSaseMachinePillFor(name, true, config);
  assert.deepEqual(normalize(athena, hypnos).machines.map(({ hosts }) => hosts), [[], ["mac", "kellys-macbook-pro-local"]]);
  const named = { kind: "named", name: "hypnos", color: "green" };
  for (const name of ["hypnos", "mac", "Mac", "kellys-macbook-pro-local"]) assert.deepEqual(pill(name), named, name);
  assert.equal(taskSaseMachineTitle(pill("mac")), "Runs on hypnos");
  // Only the exact name counts, and a missing one is still the default.
  for (const name of ["macs", "ma", "mac.", "-mac", "kellys.macbook.pro.local"]) {
    assert.deepEqual(pill(name), { kind: "unknown", name, color: null }, name);
  }
  assert.deepEqual(pill(null), { kind: "default", name: "athena", color: "blue" });
  assert.deepEqual(taskSaseMachinePill("mac", armed, { parsed: { agents: { writer: "athena", machines: [athena, hypnos] } } }), named);

  // As in bob-cli, a bad `hosts` spoils the list. A repeat within a row does not.
  const invalid = { machines: [], defaultName: null, invalid: true };
  for (const hosts of ["mac", { mac: true }, [7], [null], [""], ["..."], ["mac", "athena"], ["mac", "Athena"]]) {
    const config = normalize(athena, { ...hypnos, hosts });
    assert.deepEqual(config, invalid, JSON.stringify(hosts));
    assert.equal(pill("mac", config).kind, "unknown");
  }
  assert.deepEqual(normalize({ ...athena, hosts: ["mac"] }, hypnos), invalid, "one host in two rows");
  assert.deepEqual(normalize({ ...athena, hosts: ["hypnos"] }, hypnos), invalid, "a later row's name");
  for (const hosts of [undefined, null, [], ["hypnos"], ["mac", "MAC"]]) {
    assert.equal(normalize(athena, { ...hypnos, hosts }).invalid, false, JSON.stringify(hosts));
  }
});

const MACHINES = {
  writer: "athena",
  machines: [{ name: "athena", label: "home", color: "blue" }, { name: "apollo", label: "server", color: "orange" }],
};
const openerOf = machine => "```sase" + (machine ? " @" + machine : "");
const armedRecipe = machine => ["- [ ] #task Fix me #agent", "\t" + openerOf(machine), "\t#plan", "\t```", ""].join("\n");
// The drawn pill as `[text, classes, color, tooltip]`, or null.
function pillOf(root) {
  const [pill] = root.find("bob-sase-machine");
  return pill ? [pill.textContent, pill.className, pill.attributes.style ?? null, pill.title] : null;
}

test("a rendered card draws its machine as @name", () => {
  const { saseCardData, saseRenderCard } = Plugin.helpers;
  const draw = (text, agents = MACHINES) => {
    const root = new FakeElement();
    const saseMachines = agents && taskSaseMachinesNormalize(agents);
    saseRenderCard(root, saseCardData({ saseMachines }, note, saseFences(text)[0]));
    return pillOf(root);
  };
  const blue = "--bob-sase-machine-color: var(--color-blue)";
  const orange = "--bob-sase-machine-color: var(--color-orange)";
  assert.deepEqual(draw(armedRecipe("apollo")), ["@apollo", "bob-sase-machine", orange, "Runs on apollo"]);
  assert.deepEqual(draw(armedRecipe()), ["@athena", "bob-sase-machine is-default", blue, "Runs on athena (default machine)"]);
  const unknown = draw(armedRecipe("zeus"));
  assert.deepEqual(unknown.slice(0, 3), ["@zeus", "bob-sase-machine is-unknown", null]);
  assert.match(unknown[3], /Unknown machine/);
  const auto = ["@auto", "bob-sase-machine is-auto", null, "Bob picks the machine when this agent can start"];
  assert.deepEqual(draw(armedRecipe("auto")), auto);
  assert.deepEqual(draw(armedRecipe("auto").replace(" #agent", "")), auto);
  assert.equal(draw(armedRecipe().replace(" #agent", "")), null, "an unarmed draft names no default");
  assert.equal(draw(armedRecipe("apollo"), null), null);
});

test("both views follow the machine list, with the language server on, off or missing", async t => {
  t.after(() => setMachines(null));
  const doc = armedRecipe("apollo");
  for (const options of [{}, { enabled: false }, { missing: ["child_process"] }]) {
    setMachines(MACHINES);
    const { instance, events, views } = await loadPlugin(t, { live: true, ...options });
    const cm = {
      state: EditorState.create({ doc, extensions: instance.extension }),
      dispatch(spec) { this.state = this.state.update(spec).state; },
    };
    const live = () => cm.state.field(instance.editor.recipes).iter().value.spec.widget.data.machine;
    const el = new FakeElement();
    const li = { matches: () => true, dataset: { line: "0" } };
    el.parentElement = li;
    el.ownerDocument.createElement = name => Object.assign(new FakeElement(name), { append() {} });
    el.replaceWith = () => {};
    instance.processor.fn("#plan\n", el, {
      sourcePath: note, addChild() {}, getSectionInfo: () => ({ text: doc, lineStart: 0, lineEnd: 4 }),
    });
    const reading = () => pillOf(el)?.slice(0, 3) ?? null;
    assert.deepEqual([live(), reading()], [null, null], "the first paint never reads the config");

    const file = { path: note };
    views.push({ file, editor: { cm } });
    const expect = async (machine, pill) => {
      events["layout-change"]();
      await until(() => JSON.stringify(live()) === JSON.stringify(machine));
      assert.deepEqual(reading(), pill);
    };
    const named = color => [{ kind: "named", name: "apollo", color },
      ["@apollo", "bob-sase-machine", "--bob-sase-machine-color: var(--color-" + color + ")"]];
    await expect(...named("orange"));
    setMachines({ ...MACHINES, machines: [MACHINES.machines[0], { ...MACHINES.machines[1], color: "yellow" }] });
    await expect(...named("yellow"));
    setMachines({ ...MACHINES, machines: "apollo" });
    await expect(null, null);
    setMachines(MACHINES);
    await expect(...named("orange"));
    setMachines(null);
    await expect(null, null);
    assert.equal(!!instance.documents, !options.missing && options.enabled !== false);
    instance.onunload();
  }
});

test("a repaint for every editor survives joining an ordinary one", async t => {
  const { instance, views } = await loadPlugin(t, { enabled: false });
  let paints = 0;
  views.push({ file: { path: "elsewhere.md" }, editor: { cm: { dispatch() { paints++; } } } });
  await delay(5);
  instance.schedulePaint();
  await delay(5);
  assert.equal(paints, 0, "an ordinary paint skips notes without a server document");
  instance.schedulePaint();
  instance.schedulePaint(true);
  instance.schedulePaint();
  await delay(5);
  assert.equal(paints, 1);
});

test("a saved preview only paints the matching note, task and digest, even with an unchanged route", async t => {
  const digest = text => "sha256:" + require("node:crypto").createHash("sha256").update(text).digest("hex");
  const saved = "+demo 🙂\r\n#plan";
  const [fence] = saseFences(recipe("+demo 🙂\n\t#plan"));
  const [draft] = saseFences(recipe("+demo 🙂\n\t#plan "));
  const runtime = fixture();
  let preview = { route: { project: "demo" }, sase_block: { present: true, digest: digest(saved) } };
  runtime.preview = async () => preview;
  let paints = 0;
  const docs = new SaseDocuments(runtime, { previewDelay: 30000, onAnalysis() { paints++; } });
  t.after(() => docs.shutdown());
  docs.update(note, [fence]);
  const resolve = () => docs.resolve(docs.notes.get(note).get(fence.openIndex));
  await resolve();
  assert.equal(docs.previewFor(note, fence), preview);
  assert.equal(docs.previewFor("other.md", fence), null);
  assert.equal(docs.previewFor(note, { ...fence, ownerIndex: 5 }), null);
  assert.equal(docs.previewFor(note, draft), null);
  const before = paints;
  preview = { ...preview, visibility: "public" };
  await resolve();
  assert.ok(paints > before);
  assert.equal(docs.previewFor(note, fence).visibility, "public");
  docs.update(note, [draft]);
  assert.equal(docs.previewFor(note, draft), null);
  await resolve();
  assert.equal(docs.previewFor(note, draft), null, "saved digest is one space behind");
  preview = { ...preview, sase_block: { present: true, digest: digest(draft.text) } };
  await resolve();
  assert.equal(docs.previewFor(note, draft), preview);
});

test("Reading View resolves repeated recipes by list line in whole-note and section snapshots", () => {
  const { saseReadingIndex } = Plugin.helpers;
  const section = [recipe(), "- [ ] #task B", "\t- ~~~sase", "\t  #plan", "\t  ~~~",
    "- [ ] #task C", "\t- Nested", "\t\t~~~sase", "\t\t#plan", "\t\t~~~"].join("\n");
  for (const text of [section, "Heading\n\n" + section]) {
    const byLine = saseReadingIndex({ text, lineStart: 2, lineEnd: 14 });
    assert.deepEqual([...byLine.keys()], [2, 7]);
    assert.equal(byLine.get(2).openIndex, 3);
    assert.equal(byLine.get(7).ownerIndex, 6);
  }
});

test("Live Preview replaces only untouched task fences and reveals either marker and the payload", async t => {
  const doc = recipe() + "\n" + recipe() + "\n~~~sase\n#plan\n~~~";
  for (const live of [false, true]) {
    const { instance, loads } = await loadPlugin(t, { live, mobile: true });
    assert.equal(instance.processor.language, "sase");
    const initial = EditorState.create({ doc, extensions: instance.extension });
    const field = instance.editor.recipes;
    const [a, b] = instance.fences(initial.doc);
    assert.equal(instance.api.isRecipeOpener({ state: initial }, a.openIndex), true);
    assert.equal(instance.api.isRecipeOpener({ state: initial }, b.closeIndex + 1), false);
    assert.equal(initial.field(field).size, live ? 2 : 0);
    const prefix = initial.update({ selection: { anchor: a.from } }).state;
    if (live) assert.equal(prefix.field(field).iter().from, a.from + a.containerPrefix.length);
    for (const anchor of [a.from + a.containerPrefix.length, a.payloadStarts[0], a.to]) {
      const entered = initial.update({ selection: { anchor } }).state;
      assert.equal(entered.field(field).size, live ? 1 : 0);
      if (live) assert.equal(entered.field(field).iter().from, b.from);
      const left = entered.update({ selection: { anchor: a.to + 1 } }).state;
      assert.equal(left.field(field).size, live ? 2 : 0);
    }
    assert.equal(initial.update({ selection: { anchor: 0, head: b.to } }).state.field(field).size, 0);
    assert.deepEqual(loads, []);
  }
});

test("card clicks account for a preceding token, UTF-16 glyph width and the row's own indent", () => {
  const { saseCardOffset } = Plugin.helpers;
  const source = recipe("#plan\n    +demo 🙂text");
  const [fence] = saseFences(source);
  const node = { nodeType: 3, data: " 🙂text" };
  const row = {
    dataset: { saseRow: "1" }, contains: n => n === node,
    ownerDocument: {
      caretPositionFromPoint: () => ({ offsetNode: node, offset: 3 }),
      createRange: () => ({
        selectNodeContents() {}, setEnd() {},
        toString: () => "+demo 🙂",
        setStart(n, offset) { assert.equal(n, node); assert.equal(offset, 1); },
        getBoundingClientRect: () => ({ left: 10, right: 30, top: 10, bottom: 30 }),
      }),
    },
  };
  assert.equal(saseCardOffset(fence, row, 26, 15), source.indexOf("🙂"));
  assert.equal(saseCardOffset(fence, row, 31, 15), source.indexOf("text"));
  assert.equal(saseCardOffset(fence, null), source.indexOf("#plan"));
});

test("the live machine read uses Obsidian's YAML parser", () => {
  const Module = require("node:module");
  const load = Module._load;
  const agents = { writer: "athena", machines: [{ name: "athena", label: "home", color: "blue" }] };
  Module._load = function stub(request, ...rest) {
    return request === "obsidian" ? { parseYaml: () => ({ agents }) } : load.call(this, request, ...rest);
  };
  try {
    const config = taskSaseMachinesRead({ configPath: __filename });
    assert.equal(config && config.defaultName, "athena", "the recipe card pill has a config outside tests");
  } finally {
    Module._load = load;
  }
});
