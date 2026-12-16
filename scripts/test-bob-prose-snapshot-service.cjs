"use strict";

// Bob Prose's snapshot API against real `bob prose snapshot -f json` reports.
// The work runs in Bob Ledger Tools' shared SnapshotService, so each test
// wires a real Bob Prose plugin to a real Ledger Tools service.
// scripts/fixtures/prose-snapshots/reports.json was captured from bob 0.9.0
// (`prose_snapshot_write_v1`) over a scratch vault.
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");

const originalLoad = Module._load;
Module._load = function loadWithStubs(request, parent, isMain) {
  if (request === "obsidian") return {
    MarkdownView: class {}, Modal: class {}, Notice: class {}, Plugin: class {},
    PluginSettingTab: class {}, Setting: class {},
    Platform: { isDesktopApp: true }, normalizePath: (v) => v, parseYaml: () => ({}),
  };
  if (request === "@codemirror/state") return {};
  if (request === "@codemirror/view") return {};
  return originalLoad.call(this, request, parent, isMain);
};
let ArticlesPlugin;
let LedgerToolsPlugin;
try {
  ArticlesPlugin = require("../plugins/bob-articles/main.js");
  LedgerToolsPlugin = require("../plugins/bob-ledger-tools/main.js");
} finally {
  Module._load = originalLoad;
}
const { helpers: H } = ArticlesPlugin;
const { helpers: L } = LedgerToolsPlugin;
const { reports, plan } = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "prose-snapshots", "reports.json"), "utf8"));

const NOTE = "post.md";
const KEPT = { event: "version_kept", id: "2026-12-14_0731--8350499d3f57", ordinal: 1 };
const settle = () => new Promise((resolve) => setImmediate(resolve));

// A spawn double. Each run is held until the test finishes it.
function fakeBob() {
  const runs = [];
  return {
    runs,
    spawn(binary, args) {
      const child = new EventEmitter();
      child.stdout = new EventEmitter();
      child.stderr = new EventEmitter();
      child.stdin = { end() {} };
      child.kill = () => {};
      runs.push({
        binary, args,
        kept: () => child.stderr.emit("data", Buffer.from(`${JSON.stringify(KEPT)}\n`)),
        finish: (report, code = 0) => {
          child.stdout.emit("data", Buffer.from(typeof report === "string" ? report : JSON.stringify(report)));
          child.emit("close", code);
        },
      });
      return child;
    },
  };
}

// Ledger Tools' service on the same vault. Its background list never runs:
// the timers are held and no list is ever spawned here.
function makeService(app) {
  const ledger = Object.create(LedgerToolsPlugin.prototype);
  ledger.app = app;
  ledger.snapshotServiceTimers = { setTimeout: () => 1, clearTimeout: () => {} };
  ledger.snapshotServiceExecFile = () => { throw new Error("no list in prose tests"); };
  ledger.setupSnapshotService();
  return ledger;
}

// The note as the editor holds it, and as the disk holds it.
function makePlugin({ text = "Hello.\n", disk = null, onSave = null } = {}) {
  const state = { text, disk: disk === null ? text : disk, saves: 0, refreshes: [], notified: [] };
  const plugin = Object.create(ArticlesPlugin.prototype);
  plugin.settings = { bobPath: "/opt/bob" };
  plugin.app = { vault: { adapter: {
    getBasePath: () => "/vault",
    readBinary: async () => Uint8Array.from(Buffer.from(state.disk, "utf8")).buffer,
  } } };
  const ledger = makeService(plugin.app);
  plugin.app.plugins = { plugins: { "bob-ledger-tools": { api: { snapshots: ledger.snapshotServiceApi() } } } };
  const view = {
    file: { path: NOTE },
    editor: { getValue: () => state.text },
    save: async () => { state.saves += 1; if (onSave) onSave(state); else state.disk = state.text; },
  };
  plugin.articleViewForPath = (target) => target === NOTE ? view : null;
  plugin.articleRefreshOutlineFromBuffer = async (target) => { state.refreshes.push(target); };
  plugin.articleSetupProseApi();
  plugin.api.prose.subscribe((target) => state.notified.push(target));
  return { plugin, ledger, state, api: plugin.api.prose };
}

test("snapshot labels accept one line and refuse breaks or long text", () => {
  assert.equal(L.snapshotServiceCleanLabel("  Before the rewrite  "), "Before the rewrite");
  assert.equal(L.snapshotServiceCleanLabel(null), "");
  assert.equal(L.snapshotServiceCleanLabel("a\nb"), null);
  assert.equal(L.snapshotServiceLabelValid("").ok, true);
  assert.equal(L.snapshotServiceLabelValid("x".repeat(141)).ok, false);
});

test("preview and write args carry label, parent, markdown-only, expect, retry", () => {
  assert.deepEqual(L.snapshotServiceProsePreviewArgs("post.md", {}), ["prose", "snapshot", "post.md", "-f", "json"]);
  assert.deepEqual(
    L.snapshotServiceProseWriteArgs("post.md", { label: "v4", markdownOnly: true, parent: "p.md", expect: "abc", snapshotId: "id1", again: true }),
    ["prose", "snapshot", "post.md", "-w", "-l", "v4", "-m", "-P", "p.md", "-e", "abc", "-s", "id1", "-a", "-f", "json"],
  );
});

test("bob's refusals fail with its own code and sentence, and a kept version never does", () => {
  const decode = (name, exitCode) => L.snapshotServiceDecodeCliJson(JSON.stringify(reports[name]), { exitCode });
  const refused = decode("refused-expect", 2);
  assert.equal(refused.ok, false);
  assert.equal(refused.code, "stale-text");
  assert.equal(refused.message, reports["refused-expect"].error.message);
  assert.equal(decode("write-failed", 1).ok, true, "exit 1 means the text was kept");
  assert.equal(decode("preview-changed", 0).ok, true);
  const old = L.snapshotServiceDecodeCliJson("", { exitCode: 2, stderr: `${JSON.stringify(KEPT)}\nerror: unrecognized subcommand 'snapshot'\n` });
  assert.equal(old.code, "bad-json");
  assert.match(old.message, /unrecognized subcommand/);
});

test("a write saves the buffer and passes the disk bytes' hash", async () => {
  const { ledger, state, api } = makePlugin({ text: "New words.\n", disk: "Old words.\n" });
  const bob = fakeBob();
  const kept = [];
  const write = api.snapshotWrite(NOTE, { label: " cut ", onKept: (event) => kept.push(event.ordinal), childProcess: bob });
  await settle();
  assert.equal(state.saves, 1);
  assert.equal(api.snapshotBusy(NOTE), true);
  const { args, binary } = bob.runs[0];
  assert.equal(binary, "/opt/bob");
  assert.equal(args[args.indexOf("-e") + 1], L.snapshotServiceSha256Hex("New words.\n"));
  assert.equal(args[args.indexOf("-l") + 1], "cut");

  bob.runs[0].kept();
  assert.deepEqual(kept, [1], "the early line arrives before bob finishes");
  assert.deepEqual(api.snapshotPrinting(NOTE), [KEPT.id]);
  await settle();
  assert.deepEqual(state.refreshes, [NOTE], "the new version shows while it prints");

  bob.runs[0].finish(reports["write-filed"]);
  const result = await write;
  assert.equal(result.json.reading.state, "filed");
  await settle();
  assert.equal(api.snapshotBusy(NOTE), false);
  assert.deepEqual(api.snapshotPrinting(NOTE), []);
  assert.equal(state.refreshes.length, 2);
  assert.ok(state.notified.length >= 2, "cards repaint when printing starts and stops");
  assert.equal(ledger.snapshotServiceQueues.size, 0);
});

test("text that can't be saved is never kept, and bob never starts", async () => {
  const bob = fakeBob();
  const stuck = makePlugin({ text: "New words.\n", disk: "Old words.\n", onSave: () => {} });
  const refused = await stuck.api.snapshotWrite(NOTE, { childProcess: bob });
  assert.equal(refused.code, "not-saved");
  assert.match(refused.message, /Nothing was kept/);
  assert.equal(stuck.state.saves, 2, "one retry");
  const throwing = makePlugin({ onSave: () => { throw new Error("disk full"); } });
  assert.equal((await throwing.api.snapshotWrite(NOTE, { childProcess: bob })).code, "save-failed");
  assert.equal((await throwing.api.snapshotPreview(NOTE, { childProcess: bob })).code, "save-failed");
  assert.equal(bob.runs.length, 0);
});

test("a BOM and CRLF are the same text, anything else is not", () => {
  const bytes = (text) => Buffer.from(text, "utf8");
  assert.equal(L.snapshotServiceSameText(bytes("﻿a\r\nb\r\n"), "a\nb\n"), true);
  assert.equal(L.snapshotServiceSameText(bytes("a\nb"), "a\nb\n"), false);
});

test("one write at a time per note; previews don't wait for a render", async () => {
  const { api } = makePlugin();
  const bob = fakeBob();
  const first = api.snapshotWrite(NOTE, { childProcess: bob });
  const second = api.snapshotWrite(NOTE, { markdownOnly: true, childProcess: bob });
  await settle();
  assert.equal(bob.runs.length, 1, "the second write waits");
  const preview = api.snapshotPreview(NOTE, { childProcess: bob });
  await settle();
  assert.equal(bob.runs.length, 2);
  assert.ok(!bob.runs[1].args.includes("-w"));
  bob.runs[1].finish(reports["preview-changed"]);
  assert.equal((await preview).json.version.ordinal, 2);
  bob.runs[0].finish(reports["write-filed"]);
  await first;
  await settle();
  assert.ok(bob.runs[2].args.includes("-m"));
  bob.runs[2].finish(reports["write-markdown"]);
  await second;
  assert.deepEqual(api.snapshotPrinting(NOTE), [], "Markdown only never prints");
});

test("printing a kept version leaves the note alone", async () => {
  const { state, api } = makePlugin({ text: "Newer words.\n", disk: "Older.\n" });
  const bob = fakeBob();
  const write = api.snapshotWrite(NOTE, { snapshotId: KEPT.id, label: "ignored", childProcess: bob });
  await settle();
  assert.equal(state.saves, 0);
  const { args } = bob.runs[0];
  assert.equal(args[args.indexOf("-s") + 1], KEPT.id);
  for (const flag of ["-e", "-l", "-a"]) assert.ok(!args.includes(flag));
  assert.deepEqual(api.snapshotPrinting(NOTE), [KEPT.id]);
  bob.runs[0].finish(reports["write-failed"], 1);
  assert.equal((await write).json.reading.state, "failed");
});

test("a result lost after the text was kept still says so and rereads history", async () => {
  const { state, api } = makePlugin();
  const bob = fakeBob();
  const write = api.snapshotWrite(NOTE, { childProcess: bob });
  await settle();
  bob.runs[0].kept();
  bob.runs[0].finish("", 101);
  const result = await write;
  assert.equal(result.ok, false);
  assert.equal(result.kept.id, KEPT.id);
  await settle();
  assert.equal(state.refreshes.length, 2);
});

test("bob's capability list decides whether snapshots are offered", async () => {
  const { plugin, api } = makePlugin();
  assert.equal(api.snapshotAvailable(), null, "unknown until bob has described itself");
  const decoded = H.articleDecodePlan(JSON.stringify(plan));
  assert.ok(decoded.capabilities.includes("prose_snapshot_write_v1"));
  plugin.articleBobCapabilities = decoded.capabilities;
  assert.equal(api.snapshotAvailable(), true);
  plugin.articleBobCapabilities = [];
  assert.equal(api.snapshotAvailable(), false);
});

test("without Bob Ledger Tools the writers say so and run nothing", async () => {
  const { plugin, api } = makePlugin();
  plugin.app.plugins = { plugins: {} };
  const bob = fakeBob();
  assert.equal((await api.snapshotWrite(NOTE, { childProcess: bob })).code, "needs-ledger-tools");
  assert.equal((await api.snapshotPreview(NOTE, { childProcess: bob })).code, "needs-ledger-tools");
  assert.equal(api.snapshotBusy(NOTE), false);
  assert.deepEqual(api.snapshotPrinting(NOTE), []);
  assert.equal(bob.runs.length, 0);
});

test("a prose keep marks the shared list stale, and the service owns the queue", async () => {
  const { ledger, api } = makePlugin();
  const bob = fakeBob();
  const generation = ledger.snapshotServiceGeneration;
  const write = api.snapshotWrite(NOTE, { childProcess: bob });
  await settle();
  assert.equal(ledger.snapshotServiceBusy(NOTE), true, "Bob Prose's busy is the service's");
  bob.runs[0].kept();
  assert.ok(ledger.snapshotServiceGeneration > generation, "the list is stale once text is kept");
  bob.runs[0].finish(reports["write-filed"]);
  await write;
});
