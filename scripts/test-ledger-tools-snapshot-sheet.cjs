"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { H, Document, makeBeatsPlugin, reset: resetSharedHarness } = require("./beats-harness.cjs");

function reset() {
  H.cabinetSnapshotsResetForTests();
  resetSharedHarness();
}

const NOTE = "post.md";

function prosePlugin() {
  const harness = makeBeatsPlugin();
  const { plugin } = harness;
  plugin.proseNoteCardSnapshot = (path) => path === NOTE
    ? { path, status: "ready", snapshots: { live: { changed: false }, versions: [] } }
    : null;
  plugin.proseNoteCardFrontmatter = () => ({ type: "[[prose]]" });
  plugin.homeCardFrontmatter = () => ({ type: "[[prose]]" });
  plugin.proseNoteCardModelFor = () => ({ path: NOTE });
  plugin.proseSnapshotProviderApi = () => ({ snapshotPreview: async () => ({}), snapshotWrite: async () => ({}) });
  return harness;
}

function preview(overrides = {}) {
  return {
    ok: true,
    json: {
      schema_version: 1,
      command: "prose.snapshot",
      written: true,
      note: NOTE,
      version: { id: "2026-12-13_2012--abc", ordinal: 4, created: true, words: 1435, words_delta: -1, label: "" },
      reading: { state: "would_file", task: { note: "proj.md" } },
      ...overrides,
    },
  };
}

test("preview state names the next version and the task home", () => {
  reset();
  const model = H.proseSnapshotSheetPreviewState(preview());
  assert.equal(model.kind, "changed");
  assert.equal(model.nextLabel, "v4");
  assert.equal(model.primary, "Snapshot + reading task");
  assert.equal(model.secondary, "Markdown only");
});

test("unchanged text disables Markdown only and offers the existing version", () => {
  reset();
  const model = H.proseSnapshotSheetPreviewState(preview({ written: false, version: { ordinal: 3 } }));
  assert.equal(model.kind, "unchanged");
  assert.equal(model.markdownOnlyEnabled, false);
  assert.equal(model.markdownOnlyHint, "Nothing new to keep");
});

test("result toasts separate kept, ready, waiting, and failed reading", () => {
  reset();
  assert.equal(H.proseSnapshotSheetToastForResult({ ok: true, json: { version: { ordinal: 4 }, reading: { state: "filed" } } }).text, "v4 ready to read");
  assert.equal(H.proseSnapshotSheetToastForResult({ ok: true, json: { version: { ordinal: 4 }, reading: { state: "queued" } } }).kind, "waiting");
  assert.equal(H.proseSnapshotSheetToastForResult({ ok: true, json: { version: { ordinal: 4 }, reading: { state: "skipped" } } }).text, "v4 kept");
  assert.equal(H.proseSnapshotSheetToastForResult({ ok: false, json: { version: { ordinal: 4 } } }).kind, "kept-failed");
});

test("cabinet rows offer Retry and Create reading task, plus a Snapshot button", () => {
  reset();
  const { plugin } = prosePlugin();
  plugin.proseSnapshotProviderApi = () => ({ snapshotWrite: async () => ({ ok: true }) });
  plugin.proseSnapshotSheetRetry = async () => ({ ok: true });
  plugin.proseSnapshotSheetCreateReadingTask = async () => ({ ok: true });
  const mdOnly = {
    id: "v1", ordinal: 1, captured: "2026-12-13T20:12-0400", label: "", words: 100, words_delta: null,
    mode: "markdown_only", text: "kept", readings: [],
  };
  const noCopy = {
    id: "v2", ordinal: 2, captured: "2026-12-13T20:12-0400", label: "", words: 100, words_delta: 1,
    mode: "reading", text: "kept", readings: [],
  };
  const data = { live: { changed: false }, versions: [mdOnly, noCopy] };
  plugin.proseNoteCardSnapshot = () => ({ path: NOTE, status: "ready", snapshots: data });
  const doc = new Document();
  const container = doc.createElement("div");
  assert.equal(H.cabinetSnapshotsRender(plugin, NOTE, container), true);
  const actions = container.querySelectorAll("[data-snapshot-action]");
  assert.equal(actions.length, 2);
  const kinds = new Set(Array.from(actions).map((node) => node.getAttribute("data-snapshot-action").split(":")[1]));
  assert.deepEqual(kinds, new Set(["create-reading", "retry"]));
  assert.ok(container.querySelector(".bob-prose-snapshot-add"));
});

test("the = editor carries a Snapshot row on prose notes only", () => {
  reset();
  const { plugin } = prosePlugin();
  const row = H.proseSnapshotSheetPropertyRow(plugin, NOTE);
  assert.equal(row.id, "prose-snapshot::open");
  assert.equal(row.row.key, "Snapshot");
  plugin.proseNoteCardFrontmatter = () => ({ type: "[[area]]" });
  plugin.homeCardFrontmatter = () => ({ type: "[[area]]" });
  plugin.proseNoteCardModelFor = () => null;
  assert.equal(H.proseSnapshotSheetPropertyRow(plugin, NOTE), null);
});
