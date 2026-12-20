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
  SaseFrames, SaseClient, SaseDocuments,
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
  assert.deepEqual(client.legend.tokenTypes, ["macro"]);
  assert.deepEqual(client.projectTagPalette, ["violet"]);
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
  const loads = [];
  const events = {};
  const views = [];
  const on = (event, callback) => { events[event] = callback; };
  const compiled = fs.readFileSync(require.resolve("../plugins/bob-sase/main.js"), "utf8");
  const pluginModule = { exports: {} };
  const load = name => {
    if (name === "obsidian") return { Platform: { isMobile: mobile } };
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
  const client = new SaseClient(runtime);
  t.after(() => client.shutdown());
  const realUri = saseUri(note, 1, "demo");
  client.sync(realUri, "#plan");
  await until(() => client.ready || client.failures || client.stopped, 22000);
  assert.ok(client.ready, "sase lsp did not initialize");
  assert.ok(client.triggerCharacters.includes("#"));
  assert.ok(client.legend.tokenTypes.length);
  assert.ok(client.projectTagPalette);
  const tokens = await client.request("textDocument/semanticTokens/full", { textDocument: { uri: realUri } });
  assert.ok(tokens.data.length >= 5);
});

