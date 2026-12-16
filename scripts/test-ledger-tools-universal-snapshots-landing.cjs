"use strict";

// Landing tale for bob-cli-z0: five epic-caused gaps.
// Covers the bob-plugins halves of the plan
// `202612/land_universal_note_snapshots.md`.
const assert = require("node:assert/strict");
const test = require("node:test");
const { H } = require("./beats-harness.cjs");

test("section: options render as a readable chip word", () => {
  assert.equal(H.cabinetSnapshotsOptionWord("section:Intro"), "§ Intro");
  assert.equal(H.cabinetSnapshotsOptionWord("section:Close"), "§ Close");
  assert.equal(H.cabinetSnapshotsOptionWord("closed"), "closed tasks");
  assert.equal(H.cabinetSnapshotsOptionWord("show_hidden"), "hidden notes");
  assert.equal(H.cabinetSnapshotsOptionWord("plain"), "plain");
  assert.equal(H.cabinetSnapshotsOptionWord("other"), "other");
});

test("track header names per-target counts, and filtered rows show the target measure", () => {
  const versions = [
    { id: "v1", ordinal: 1, captured: "2026-12-15T09:04:00-0500", store: "notes", text: "kept", measure: { unit: "records", value: 3, delta: null }, members: null, readings: [{ path: "ref/notes/eat_what.md", target: "eat/tracks/section/what", options: [], status: "read", measure: { unit: "records", value: 2, delta: null } }] },
  ];
  const subject = { subject: "eat.md", route: "eat", kind: "album", versions, live: null };
  const data = { path: "eat/tracks/section/what.md", subject, kind: "track", target: "eat/tracks/section/what", versions, live: { changed: true, measureDelta: null, members: null, targets: { "eat/tracks/section/what": { changed: true, unchangedSince: "", members: { added: 0, edited: 1, removed: 0, moved: 0 }, measure: { unit: "records", value: 2, delta: null } } } } };
  const summary = H.cabinetSnapshotsTargetSummary({ app: { vault: { getAbstractFileByPath: () => null }, metadataCache: { getFileCache: () => null } } }, data, Date.parse("2026-12-15T12:00:00-0500"));
  assert.match(summary, /Close|What/);
  assert.match(summary, /1 edited since v1/);
  const unchangedTargets = { "eat/tracks/section/what": { changed: false, unchangedSince: "v1", members: { added: 0, edited: 0, removed: 0, moved: 0 }, measure: { unit: "records", value: 2, delta: null } } };
  const unchanged = { ...data, live: { changed: false, measureDelta: null, members: null, targets: unchangedTargets } };
  const quiet = H.cabinetSnapshotsTargetSummary({ app: { vault: { getAbstractFileByPath: () => null }, metadataCache: { getFileCache: () => null } } }, unchanged, Date.now());
  assert.match(quiet, /unchanged since v1/);
  const rowMeasure = H.cabinetSnapshotsTargetRowMeasure(data, versions[0]);
  assert.deepEqual(rowMeasure, { unit: "records", value: 2, delta: null });
  const keyChanged = H.cabinetSnapshotsTargetLiveKey(data);
  const keyQuiet = H.cabinetSnapshotsTargetLiveKey(unchanged);
  assert.notDeepEqual(keyChanged, keyQuiet, "per-target counts join the paint key");
});

test("a track page is a track even with an empty metadata cache", () => {
  const track = H.noteSnapshotSheetSpeciesFromBob("album", "note", { note: "sase_blog_zettel/tracks/section/close.md", subject: "sase_blog_zettel.md" });
  assert.equal(track, "track");
  const record = H.noteSnapshotSheetSpeciesFromBob("album", "note", { note: "sase_blog_zettel/r1.md", subject: "sase_blog_zettel.md" });
  assert.equal(record, "record");
  const album = H.noteSnapshotSheetSpeciesFromBob("album", "note", { note: "sase_blog_zettel.md", subject: "sase_blog_zettel.md" });
  assert.equal(album, "album");
});

test("a stale unchanged cache yields to a fresh preview that prints", () => {
  const subject = {
    versions: [{ id: "v1", ordinal: 1, captured: "2026-12-15T09:04:00-0500" }],
    latest: { ordinal: 1 },
    live: { targets: { "eat/tracks/section/what": { changed: false, unchangedSince: "v1", members: null, measure: null } } },
  };
  const preview = {
    ok: true,
    json: {
      kind: "album",
      note: "eat/tracks/section/what.md",
      subject: "eat.md",
      version: { id: null, ordinal: 2, captured: null, unchanged: false, measure: { unit: "records", value: 3 } },
      reading: { state: "would_file", target: "eat/tracks/section/what", printed_from: null, task: null, error: null },
    },
  };
  const model = H.noteSnapshotSheetModel(preview, { species: "track", targetName: "What", subject, now: Date.parse("2026-12-15T12:00:00-0500") });
  assert.match(model.prints.text, /checking…/);
  assert.doesNotMatch(model.prints.text, /unchanged/);
});
