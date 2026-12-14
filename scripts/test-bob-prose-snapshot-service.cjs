"use strict";

const assert = require("node:assert/strict");
const Module = require("node:module");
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

test("snapshot labels accept one line and refuse breaks or long text", () => {
  assert.equal(H.proseSnapshotCleanLabel("  Before the rewrite  "), "Before the rewrite");
  assert.equal(H.proseSnapshotCleanLabel(""), "");
  assert.equal(H.proseSnapshotCleanLabel(null), "");
  assert.equal(H.proseSnapshotCleanLabel("a\nb"), null);
  assert.equal(H.proseSnapshotLabelValid("ok").label, "ok");
  assert.equal(H.proseSnapshotLabelValid("").ok, true);
  assert.equal(H.proseSnapshotLabelValid("x".repeat(141)).ok, false);
});

test("preview and write args carry label, parent, markdown-only, expect, retry", () => {
  assert.deepEqual(H.proseSnapshotPreviewArgs("post.md", {}), ["prose", "snapshot", "post.md", "-f", "json"]);
  assert.deepEqual(
    H.proseSnapshotPreviewArgs("post.md", { label: "v4", markdownOnly: true, parent: "proj.md" }),
    ["prose", "snapshot", "post.md", "-l", "v4", "-m", "-P", "proj.md", "-f", "json"],
  );
  assert.deepEqual(
    H.proseSnapshotWriteArgs("post.md", { label: "v4", markdownOnly: true, parent: "p.md", expect: "abc", snapshotId: "id1", again: true }),
    ["prose", "snapshot", "post.md", "-w", "-l", "v4", "-m", "-P", "p.md", "-e", "abc", "-s", "id1", "-a", "-f", "json"],
  );
});

test("kept events stream from stderr and decode tolerates bad JSON", () => {
  const stderr = 'noise\n{"event":"version_kept","ordinal":4}\n{"event":"other"}\n';
  assert.equal(H.proseSnapshotKeptFromStderr(stderr).ordinal, 4);
  assert.equal(H.proseSnapshotKeptFromStderr("nothing"), null);
  const bad = H.proseSnapshotDecodeCliJson("not json", { exitCode: 1, stderr: "hint: bad\n" });
  assert.equal(bad.ok, false);
  const good = H.proseSnapshotDecodeCliJson('{"schema_version":1}', { exitCode: 0, stderr: "" });
  assert.equal(good.ok, true);
});

test("toasts name the kept version and separate reading failures", () => {
  assert.equal(H.proseSnapshotToastForWrite({ ok: true, json: { version: { ordinal: 4 }, reading: { state: "filed" } } }).text, "v4 ready to read");
  assert.equal(H.proseSnapshotToastForWrite({ ok: true, json: { version: { ordinal: 4 }, reading: { state: "queued" } } }).kind, "waiting");
  assert.equal(H.proseSnapshotToastForWrite({ ok: false, json: { version: { ordinal: 4 } } }).kind, "kept-failed");
});

test("sha helper hashes exact bytes", () => {
  assert.equal(H.proseSnapshotSha256Hex("abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
});
