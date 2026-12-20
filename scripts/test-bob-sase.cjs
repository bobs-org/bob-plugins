"use strict";
const assert = require("node:assert/strict");
const { once } = require("node:events");
const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { setTimeout: delay } = require("node:timers/promises");
const test = require("node:test");
const { EditorState, StateField } = require("@codemirror/state");
const Plugin = require("../plugins/bob-sase/main.js");
const {
  resolveSase, saseRuntime, saseFences, saseOffset, sasePosition, saseUri, saseProject,
  SaseFrames, SaseClient, SaseDocuments, saseDecodeTokens, saseDiagnosticSpans,
} = Plugin.helpers;

const fake = path.join(__dirname, "fake-sase.cjs");
const note = "A #1/é.md";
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
  assert.deepEqual(client.triggerCharacters, ["#", "%"]);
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

async function loadPlugin(t, { mobile = false, missing = false } = {}) {
  const editorInfoField = StateField.define({ create: () => ({ file: { path: note } }), update: v => v });
  const loads = [];
  const events = {};
  const views = [];
  const on = (event, callback) => { events[event] = callback; };
  const compiled = fs.readFileSync(require.resolve("../plugins/bob-sase/main.js"), "utf8");
  const pluginModule = { exports: {} };
  const load = name => {
    if (name === "obsidian") return { Platform: { isMobile: mobile }, editorInfoField };
    if (name.startsWith("@codemirror/")) return require(name);
    loads.push(name);
    if (missing) throw Error("Unavailable");
    return require(name);
  };
  new Function("require", "module", compiled)(load, pluginModule);
  const instance = new pluginModule.exports();
  Object.assign(instance, {
    app: {
      workspace: { on, onLayoutReady(fn) { fn(); }, getLeavesOfType() { return views.map(view => ({ view })); } },
      vault: { on, adapter: { getBasePath: () => __dirname } },
    },
    registerEditorExtension(extension) { this.extension = [editorInfoField, extension]; },
    addCommand(command) { this.command = command; },
    registerEvent() {}, addSettingTab() {}, saveData() {},
    async loadData() { return { sasePath: fake }; },
  });
  await instance.onload();
  t.after(() => instance.onunload());
  return { instance, events, views, loads };
}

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
  assert.deepEqual(loads, []);
});

test("real sase lsp initializes and returns semantic tokens for a synthetic task", async t => {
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
    assert.equal(instance.command.editorCheckCallback(true, { cm: { state: moved } }), false);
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
