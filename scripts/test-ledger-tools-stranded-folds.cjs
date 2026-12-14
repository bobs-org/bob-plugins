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

const AFFECTED = [
  { stem: "audits", title: "Every read is logged", path: "z/audits.md", fingerprint: "sha256:audits", section: "memory", lead: "First lead" },
  { stem: "decay", title: "Memories go stale", path: "z/decay.md", fingerprint: "sha256:decay", section: "memory", lead: "Second lead" },
];
const set = (field, value) => ({ op: "field.set", field, value });
const primary = (...ops) => ({ stem: "webs", title: "Memory webs", expect: "sha256:webs", ops });

// An open sheet on a small DOM, and what it answered.
function openStranded(ops, { affected = AFFECTED, plan = planWithSecondMemoryAnchor() } = {}) {
  const doc = new Document();
  const answers = [];
  const modal = new H.RecordStrandedFoldsModal({ document: doc }, {
    primary: ops, affected, plan, albumStem: "z", resolve: (value) => { answers.push(value); },
  });
  modal.contentEl = doc.createElement("div");
  doc.body.appendChild(modal.contentEl);
  modal.close = () => modal.onClose();
  modal.onOpen();
  const find = (selector) => modal.contentEl.querySelector(selector);
  return {
    modal, doc, answers, find,
    choose(stem, value) {
      const select = find(`[data-stranded-select="${stem}"]`);
      select.value = value;
      select.dispatchEvent({ type: "change" });
    },
    options: (stem) => find(`[data-stranded-select="${stem}"]`).children
      .map((option) => [option.getAttribute("value"), option.textContent]),
  };
}

test("one button gives every fold the anchor's own change, in one guarded envelope", () => {
  const folds = (op) => AFFECTED.map((row) => ({ ...op, stem: row.stem }));
  const cases = [
    ["cut", [set("status", "cut")], "✂️ Cut these 2 too", folds(set("status", "cut"))],
    ["later", [set("status", "later")], "⏭️ Keep these 2 for later too", folds(set("status", "later"))],
    ["section", [set("section", "axe")], "→ Move these 2 to 2.2 Axe too", folds(set("section", "axe"))],
    ["no section", [{ op: "field.unset", field: "section" }], "→ Move these 2 out of the section too",
      folds({ op: "field.unset", field: "section" })],
    ["host", [set("role", "fold"), set("host", "[[z/other]]")], "📎 Put these 2 under “Another anchor” too",
      folds(set("host", "[[z/other]]"))],
  ];
  for (const [name, ops, label, same] of cases) {
    const sheet = openStranded(primary(...ops));
    const button = sheet.find("[data-stranded-same]");
    assert.equal(button.textContent, label, name);
    assert.equal(sheet.doc.activeElement, button, `${name}: Enter answers with the button`);
    button.click();
    assert.equal(sheet.answers.length, 1);
    assert.deepEqual(sheet.answers[0].expect_records, { webs: "sha256:webs", audits: "sha256:audits", decay: "sha256:decay" }, name);
    assert.deepEqual(sheet.answers[0].ops.map((op) => JSON.stringify(op, Object.keys(op).sort())),
      [...ops.map((op) => ({ ...op, stem: "webs" })), ...same].map((op) => JSON.stringify(op, Object.keys(op).sort())), name);
    assert.equal(H.recordStrandedDone(sheet.answers[0], "webs", sheet.modal.options.plan), " · its 2 folds too", name);
  }
});

test("one fold is this fold, and the title counts what the anchor carries", () => {
  const one = openStranded(primary(set("status", "later")), { affected: AFFECTED.slice(0, 1) });
  assert.equal(one.find(".bob-stranded-folds-title").textContent, "“Memory webs” carries 1 fold");
  assert.equal(one.find("[data-stranded-same]").textContent, "⏭️ Keep this fold for later too");
  const two = openStranded(primary(set("status", "later")));
  assert.equal(two.find(".bob-stranded-folds-title").textContent, "“Memory webs” carries 2 folds");
});

test("each fold has the same choice, nothing is chosen for you, and Apply together waits for every answer", () => {
  const sheet = openStranded(primary(set("status", "cut")));
  assert.deepEqual(sheet.options("audits"), [
    ["", "Choose what happens to this fold…"], ["same", "Cut it too"],
    ["host:rename", "Put it under ⚓ Why not just call it notes?"].map((text, at) => (at ? sheet.options("audits")[2][1] : text)),
    ["host:other", "Put it under ⚓ Another anchor"], ["anchor", "Make it an anchor"],
  ]);
  const apply = sheet.find("[data-stranded-apply]");
  assert.equal(apply.disabled, true);
  apply.click();
  sheet.choose("audits", "same");
  assert.equal(apply.disabled, true);
  sheet.choose("decay", "anchor");
  assert.equal(apply.disabled, false);
  sheet.choose("decay", "");
  assert.equal(apply.disabled, true, "an answer can be taken back");
  sheet.choose("decay", "host:other");
  assert.deepEqual(sheet.answers, []);
  apply.click();
  assert.deepEqual(sheet.answers[0].ops, [
    { op: "field.set", field: "status", value: "cut", stem: "webs" },
    { op: "field.set", stem: "audits", field: "status", value: "cut" },
    { op: "field.set", stem: "decay", field: "host", value: "[[z/other]]" },
  ]);
  assert.equal(H.recordStrandedDone(sheet.answers[0], "webs", sheet.modal.options.plan), " · 1 of its 2 folds too");
});

test("the anchor's new host is offered once, as the same choice", () => {
  const sheet = openStranded(primary(set("role", "fold"), set("host", "[[z/other]]")));
  const values = sheet.options("audits").map(([value]) => value);
  assert.deepEqual(values, ["", "same", "host:rename", "anchor"]);
  assert.equal(sheet.options("audits")[1][1], "Put it under “Another anchor” too");
});

test("a change with no shared reading offers no button, and Cancel or closing writes nothing", () => {
  const sheet = openStranded(primary({ op: "field.unset", field: "role" }));
  assert.equal(sheet.find("[data-stranded-same]"), null);
  assert.equal(sheet.options("audits").some(([value]) => value === "same"), false);
  sheet.find("[data-stranded-cancel]").click();
  assert.deepEqual(sheet.answers, [null]);
  const closed = openStranded(primary(set("status", "cut")));
  closed.modal.close();
  assert.deepEqual(closed.answers, [null]);
});

test("a fold bob cannot fingerprint keeps the sheet open with a reason", () => {
  const sheet = openStranded(primary(set("status", "cut")), { affected: [{ ...AFFECTED[0], fingerprint: null }] });
  sheet.find("[data-stranded-same]").click();
  assert.deepEqual(sheet.answers, []);
  assert.match(sheet.find("[data-stranded-problem]").textContent, /These beats have changed/);
});

test("when no fold shares the change, the notice says they stay", () => {
  const sheet = openStranded(primary(set("status", "cut")));
  sheet.choose("audits", "anchor");
  sheet.choose("decay", "host:other");
  sheet.find("[data-stranded-apply]").click();
  assert.equal(H.recordStrandedDone(sheet.answers[0], "webs", sheet.modal.options.plan), " · its 2 folds stay");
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
