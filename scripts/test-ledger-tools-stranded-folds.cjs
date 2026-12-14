"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { H, Document, indexedReport } = require("./beats-harness.cjs");

const planFor = () => H.beatsPlanForNote({ albumReport: indexedReport() }, "post.md");

function planWithSecondMemoryAnchor() {
  const plan = planFor();
  const section = plan.sections.find((row) => row.value === "memory");
  const other = {
    stem: "other", path: "z/other.md", title: "Another anchor", status: "to_write",
    role: "anchor", section: "memory", host: null, order: 60, lead: "A useful lead.", cue: "",
    fingerprint: "sha256:other", nested: false, carries: [],
  };
  const nextSection = { ...section, beats: [...section.beats, other] };
  const sections = plan.sections.map((row) => row.value === "memory" ? nextSection : row);
  return { ...plan, sections, byStem: new Map([...plan.byStem, [other.stem, other]]) };
}

test("the Record Card derives Carries and Host chips from the album report", () => {
  const plan = planFor();
  const carries = H.recordCardBeatContextModel(plan, "hook");
  assert.equal(carries.kind, "carries");
  assert.deepEqual(carries.rows.map((row) => [row.stem, row.title]), [["opening", "A Friday-night deploy"]]);
  const host = H.recordCardBeatContextModel(plan, "opening");
  assert.equal(host.kind, "host");
  assert.equal(host.host.stem, "hook");

  const choices = H.recordCardHostChoices(plan, plan.byStem.get("opening"));
  assert.equal(choices[0].stem, "hook");
  assert.equal(choices[0].sameSection, true);
  assert.match(choices[0].leadText, /Most agent tools/);
  assert.ok(choices.some((row) => !row.sameSection), "other-section anchors follow same-section choices");
});

test("each fold choice creates one record_batch_v1 envelope with the original change", () => {
  const plan = planWithSecondMemoryAnchor();
  const affected = [
    { stem: "audits", title: "Every read is logged", path: "z/audits.md", fingerprint: "sha256:audits", section: "memory", lead: "First lead" },
    { stem: "decay", title: "Memories go stale", path: "z/decay.md", fingerprint: "sha256:decay", section: "memory", lead: "Second lead" },
  ];
  const envelope = H.recordStrandedFoldsEnvelope(
    { stem: "webs", expect: "sha256:webs", ops: [{ op: "field.set", field: "status", value: "cut" }] },
    affected,
    new Map([
      ["audits", { kind: "anchor" }],
      ["decay", { kind: "host", host: "other" }],
    ]),
    plan,
    "z",
  );
  assert.deepEqual(envelope, {
    schema_version: 1,
    expect_records: { webs: "sha256:webs", audits: "sha256:audits", decay: "sha256:decay" },
    ops: [
      { op: "field.set", field: "status", value: "cut", stem: "webs" },
      { op: "field.set", stem: "audits", field: "role", value: "anchor" },
      { op: "field.unset", stem: "audits", field: "host" },
      { op: "field.set", stem: "decay", field: "host", value: "[[z/other]]" },
    ],
  });
  assert.equal(H.recordStrandedFoldsEnvelope(
    { stem: "webs", expect: "sha256:webs", ops: [] }, affected,
    { audits: { kind: "host", host: "loops" }, decay: { kind: "anchor" } }, plan, "z",
  ), null, "cross-section hosts cannot be submitted");
});

test("canceling the shared sheet yields no envelope and gives callers nothing to write", () => {
  let returned = undefined;
  const modal = new H.RecordStrandedFoldsModal(null, { affected: [{}], resolve: (value) => { returned = value; } });
  modal.close = () => {};
  modal.recordCancel();
  assert.equal(returned, null);
});

test("the batch marker round-trips one CLI envelope and decodes a batch response", () => {
  const envelope = {
    schema_version: 1,
    expect_records: { a: "sha256:a", b: "sha256:b" },
    ops: [
      { op: "field.set", stem: "a", field: "role", value: "anchor" },
      { op: "field.unset", stem: "a", field: "host" },
      { op: "field.set", stem: "b", field: "host", value: "[[z/a]]" },
    ],
  };
  const marker = H.recordUpdateBatchExpect(envelope);
  assert.deepEqual(JSON.parse(H.recordUpdateEnvelopeText(marker, envelope.ops)), envelope);
  const report = {
    schema_version: 1, command: "update", ok: true, dry_run: false, changed: [],
    stem: null, path: null, fingerprint_before: null, fingerprint_after: null,
    consequence: "Updated three records", inverse_ops: [], properties: [], changes: [],
    error: null, records: [{ stem: "a", changed: ["role"] }],
    inverse: { schema_version: 1, expect_records: { a: "sha256:after" }, ops: [] },
  };
  assert.equal(H.recordDecodeUpdateReport(JSON.stringify(report)).ok, true);
});

test("an unbound record still paints without prose beat context or Managed order", () => {
  const model = { gate: { album: { fields: [{ key: "claim", label: "Claim", kind: "text" }] } }, rows: [], ghosts: [] };
  const card = H.recordCardBuildEl(model, {
    targets: H.recordCardTargets(model, { record: { properties: [] }, fields: [] }),
    status: { statusKind: "idle", writable: true },
  }, new Document());
  assert.equal(card.querySelector(".bob-record-card-beat-context"), null);
  assert.equal(card.querySelector(".bob-record-card-managed"), null);
});
