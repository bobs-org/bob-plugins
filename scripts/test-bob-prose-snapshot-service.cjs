"use strict";

// Bob Prose's snapshot service against real `bob prose snapshot -f json`
// reports. scripts/fixtures/prose-snapshots/reports.json was captured from bob
// 0.9.0 (`prose_snapshot_write_v1`) over a scratch vault.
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
try {
  ArticlesPlugin = require("../plugins/bob-articles/main.js");
} finally {
  Module._load = originalLoad;
}
const { helpers: H } = ArticlesPlugin;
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

// The note as the editor holds it, and as the disk holds it.
function makePlugin({ text = "Hello.\n", disk = null, onSave = null } = {}) {
  const state = { text, disk: disk === null ? text : disk, saves: 0, refreshes: [], notified: [] };
  const plugin = Object.create(ArticlesPlugin.prototype);
  plugin.settings = { bobPath: "/opt/bob" };
  plugin.app = { vault: { adapter: {
    getBasePath: () => "/vault",
    readBinary: async () => Uint8Array.from(Buffer.from(state.disk, "utf8")).buffer,
  } } };
  const view = {
    file: { path: NOTE },
    editor: { getValue: () => state.text },
    save: async () => { state.saves += 1; if (onSave) onSave(state); else state.disk = state.text; },
  };
  plugin.articleViewForPath = (target) => target === NOTE ? view : null;
  plugin.articleRefreshOutlineFromBuffer = async (target) => { state.refreshes.push(target); };
  plugin.articleSetupProseApi();
  plugin.api.prose.subscribe((target) => state.notified.push(target));
  return { plugin, state, api: plugin.api.prose };
}

test("snapshot labels accept one line and refuse breaks or long text", () => {
  assert.equal(H.proseSnapshotCleanLabel("  Before the rewrite  "), "Before the rewrite");
  assert.equal(H.proseSnapshotCleanLabel(null), "");
  assert.equal(H.proseSnapshotCleanLabel("a\nb"), null);
  assert.equal(H.proseSnapshotLabelValid("").ok, true);
  assert.equal(H.proseSnapshotLabelValid("x".repeat(141)).ok, false);
});

test("preview and write args carry label, parent, markdown-only, expect, retry", () => {
  assert.deepEqual(H.proseSnapshotPreviewArgs("post.md", {}), ["prose", "snapshot", "post.md", "-f", "json"]);
  assert.deepEqual(
    H.proseSnapshotWriteArgs("post.md", { label: "v4", markdownOnly: true, parent: "p.md", expect: "abc", snapshotId: "id1", again: true }),
    ["prose", "snapshot", "post.md", "-w", "-l", "v4", "-m", "-P", "p.md", "-e", "abc", "-s", "id1", "-a", "-f", "json"],
  );
});

test("bob's refusals fail with its own code and sentence, and a kept version never does", () => {
  const decode = (name, exitCode) => H.proseSnapshotDecodeCliJson(JSON.stringify(reports[name]), { exitCode });
  const refused = decode("refused-expect", 2);
  assert.equal(refused.ok, false);
  assert.equal(refused.code, "stale-text");
  assert.equal(refused.message, reports["refused-expect"].error.message);
  assert.equal(decode("write-failed", 1).ok, true, "exit 1 means the text was kept");
  assert.equal(decode("preview-changed", 0).ok, true);
  const old = H.proseSnapshotDecodeCliJson("", { exitCode: 2, stderr: `${JSON.stringify(KEPT)}\nerror: unrecognized subcommand 'snapshot'\n` });
  assert.equal(old.code, "bad-json");
  assert.match(old.message, /unrecognized subcommand/);
});

test("a write saves the buffer and passes the disk bytes' hash", async () => {
  const { plugin, state, api } = makePlugin({ text: "New words.\n", disk: "Old words.\n" });
  const bob = fakeBob();
  const kept = [];
  const write = api.snapshotWrite(NOTE, { label: " cut ", onKept: (event) => kept.push(event.ordinal), childProcess: bob });
  await settle();
  assert.equal(state.saves, 1);
  assert.equal(api.snapshotBusy(NOTE), true);
  const { args, binary } = bob.runs[0];
  assert.equal(binary, "/opt/bob");
  assert.equal(args[args.indexOf("-e") + 1], H.proseSnapshotSha256Hex("New words.\n"));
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
  assert.equal(plugin.articleSnapshotQueues.size, 0);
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
  assert.equal(H.proseSnapshotSameText(bytes("﻿a\r\nb\r\n"), "a\nb\n"), true);
  assert.equal(H.proseSnapshotSameText(bytes("a\nb"), "a\nb\n"), false);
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
