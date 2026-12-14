// Beats sheet: opening, keys, optimistic queue, Place-all, undo, and close
// while a write is still in flight. Writes are mocked; the queue still runs
// the Record Card session and record_batch_v1 envelopes.
"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  H, Document, indexedReport, makeBeatsPlugin, applied, refused, reset,
} = require("./beats-harness.cjs");

const PATH = "post.md";
const settle = () => new Promise((resolve) => setImmediate(resolve));
const deferred = () => {
  const result = {};
  result.promise = new Promise((resolve) => { result.resolve = resolve; });
  return result;
};

async function drain(plugin, plan) {
  const started = Date.now();
  for (let i = 0; i < 50; i++) {
    const state = H.beatsSheetQueue(plugin, plan);
    if (!state.pumping && !state.queue.length && !state.busy) return { state, ms: Date.now() - started };
    await settle();
  }
  throw new Error("beats sheet queue did not drain");
}

function openSheet(harness, options = {}) {
  const doc = options.doc || new Document();
  harness.plugin.app.document = doc;
  harness.plugin.beatsSheetActive = true;
  const result = harness.plugin.openBeatsSheet({ path: options.path || PATH, ...options });
  return { doc, modal: result.modal, result, plan: result.plan };
}

function row(host, stem) {
  return host.querySelector(`[data-beat="${stem}"]`);
}

function keyEvent(key, extra = {}) {
  return {
    key, type: "keydown", defaultPrevented: false, ctrlKey: false, altKey: false, metaKey: false, shiftKey: false,
    preventDefault() { this.defaultPrevented = true; },
    stopPropagation() {},
    ...extra,
  };
}

test("the sheet opens on the bound post, a record, or the album note", () => {
  reset();
  const fromNote = H.beatsSheetResolve({ albumReport: indexedReport() }, { path: PATH });
  assert.equal(fromNote.kind, "note");
  assert.equal(fromNote.plan.album.stem, "z");
  const fromAlbum = H.beatsSheetResolve({ albumReport: indexedReport() }, { path: "z.md" });
  assert.equal(fromAlbum.kind, "album");
  const fromRecord = H.beatsSheetResolve({ albumReport: indexedReport() }, { path: "z/hook.md" });
  assert.equal(fromRecord.kind, "record");
  assert.equal(fromRecord.stem, "hook");
  assert.equal(H.beatsSheetResolve({ albumReport: indexedReport() }, { path: "plain.md" }), null);
});

test("opening a bound post lands on the caret's section; an album lands on the first to-write beat", () => {
  reset();
  const harness = makeBeatsPlugin({ line: 0 });
  const fromNote = H.beatsSheetResolve(harness.plugin, { path: PATH });
  const opening = H.beatsSheetOpening(fromNote.plan, { section: fromNote.section });
  assert.ok(opening.focused);
  assert.ok(opening.expanded.has("intro") || opening.expanded.size > 0);
  const fromAlbum = H.beatsSheetOpening(fromNote.plan, {});
  assert.equal(fromAlbum.focused, "hook", "first to-write beat in bob's order");
});

test("Open beats registers and refuses an unbound note", () => {
  reset();
  const harness = makeBeatsPlugin();
  harness.plugin.setupBeatsSheet();
  assert.equal(harness.calls.commands[0].id, "open-beats");
  const miss = harness.plugin.openBeatsSheet({ path: "plain.md" });
  assert.deepEqual(miss, { ok: false, reason: "unbound" });
});

test("the sheet is desktop only", () => {
  reset();
  const harness = makeBeatsPlugin();
  harness.plugin.recordSheetDesktop = () => false;
  const result = harness.plugin.openBeatsSheet({ path: PATH });
  assert.deepEqual(result, { ok: false, reason: "mobile" });
});

test("j/k, Tab, p, l, x, /, and ? paint from the shared rows", () => {
  reset();
  const harness = makeBeatsPlugin();
  const { modal } = openSheet(harness);
  assert.equal(modal.focused, "hook");
  assert.equal(row(modal.contentEl, "hook").getAttribute("data-focused"), "true");
  modal.beatsOnKeyDown(keyEvent("j"));
  assert.equal(modal.focused, "opening");
  modal.beatsOnKeyDown(keyEvent("k"));
  assert.equal(modal.focused, "hook");
  modal.beatsOnKeyDown(keyEvent("Tab"));
  assert.notEqual(modal.focused, "hook");
  modal.beatsOnKeyDown(keyEvent("?"));
  assert.equal(modal.layer, "help");
  assert.match(modal.contentEl.textContent, /Place it, or take it back/);
  modal.beatsOnKeyDown(keyEvent("?"));
  assert.equal(modal.layer, null);
  modal.beatsOnKeyDown(keyEvent("/"));
  assert.equal(modal.layer, "filter");
});

test("Ctrl+P moves up; Shift+P asks to place the beat and its to-write folds", () => {
  reset();
  const harness = makeBeatsPlugin();
  const { modal } = openSheet(harness);
  modal.beatsOnKeyDown(keyEvent("j"));
  modal.beatsOnKeyDown(keyEvent("p", { ctrlKey: true, key: "p" }));
  assert.equal(modal.focused, "hook");
  modal.beatsOnKeyDown(keyEvent("P"));
  assert.equal(modal.layer, "confirm");
  assert.match(modal.confirm.prompt, /1 to-write fold/);
  modal.beatsOnKeyDown(keyEvent("Escape"));
  assert.equal(modal.layer, null);
});

test("p places the focused beat in the next frame, then one envelope runs", async () => {
  reset();
  const harness = makeBeatsPlugin();
  const { modal, plan } = openSheet(harness);
  const before = plan.byStem.get("hook").fingerprint;
  const t0 = Date.now();
  modal.beatsOnKeyDown(keyEvent("p"));
  assert.equal(row(modal.contentEl, "hook").getAttribute("data-status"), "placed");
  assert.equal(row(modal.contentEl, "hook").getAttribute("data-pending"), "true");
  const { ms } = await drain(harness.plugin, plan);
  assert.equal(harness.calls.updates.length, 1);
  assert.deepEqual(harness.calls.updates[0].ops, [{ op: "field.set", field: "status", value: "placed" }]);
  assert.equal(harness.calls.updates[0].expect, before);
  assert.ok(ms >= 0);
  globalThis.__beatsSheetWriteMs = [...(globalThis.__beatsSheetWriteMs || []), Date.now() - t0];
});

test("rapid mixed gestures settle in order with fingerprints from the previous response", async () => {
  reset();
  const harness = makeBeatsPlugin();
  const { modal, plan } = openSheet(harness);
  modal.beatsOnKeyDown(keyEvent("p"));
  modal.beatsOnKeyDown(keyEvent("l"));
  modal.beatsOnKeyDown(keyEvent("x"));
  assert.equal(row(modal.contentEl, "hook").getAttribute("data-status"), "cut");
  await drain(harness.plugin, plan);
  assert.equal(harness.calls.updates.length, 3);
  assert.deepEqual(harness.calls.updates.map((call) => call.ops[0].value), ["placed", "later", "cut"]);
  assert.equal(harness.calls.updates[1].expect, "sha256:after-hook");
  assert.equal(harness.calls.updates[2].expect, "sha256:after-hook");
});

test("a stale record recovers: the row goes back and the plan refreshes", async () => {
  reset();
  const harness = makeBeatsPlugin({
    update: async (call) => refused(call, {
      code: "stale_record", field: null, hint: "re-read it",
      message: "record z/hook.md changed on disk after the envelope was read; nothing was written",
    }),
  });
  const { modal, plan } = openSheet(harness);
  modal.beatsOnKeyDown(keyEvent("p"));
  await drain(harness.plugin, plan);
  assert.equal(row(modal.contentEl, "hook").getAttribute("data-status"), "to_write");
  assert.match(row(modal.contentEl, "hook").querySelector(".bob-beats-refusal").textContent, /nothing was written/);
  assert.deepEqual(harness.calls.invalidated, ["beats-stale"]);
});

test("undo after P restores every record the batch placed", async () => {
  reset();
  const harness = makeBeatsPlugin();
  const { modal, plan } = openSheet(harness);
  modal.beatsOnKeyDown(keyEvent("P"));
  modal.beatsOnKeyDown(keyEvent("Enter"));
  await drain(harness.plugin, plan);
  const place = harness.calls.updates.find((call) => call.expect_records);
  assert.ok(place, "P sends one record_batch_v1 envelope");
  assert.deepEqual(Object.keys(place.expect_records).sort(), ["hook", "opening"]);
  assert.equal(row(modal.contentEl, "hook").getAttribute("data-status"), "placed");
  assert.equal(row(modal.contentEl, "opening").getAttribute("data-status"), "placed");
  modal.beatsOnKeyDown(keyEvent("u"));
  assert.equal(row(modal.contentEl, "hook").getAttribute("data-status"), "to_write");
  assert.equal(row(modal.contentEl, "opening").getAttribute("data-status"), "to_write");
  await drain(harness.plugin, plan);
  const undo = harness.calls.updates[harness.calls.updates.length - 1];
  assert.ok(undo.expect_records);
  assert.deepEqual(Object.keys(undo.expect_records).sort(), ["hook", "opening"]);
  assert.ok(undo.ops.every((op) => op.value === "to_write"));
});

test("a gesture made before the list refreshes takes its fingerprint from the previous write", async () => {
  reset();
  const harness = makeBeatsPlugin();
  const { modal, plan } = openSheet(harness);
  const before = plan.byStem.get("hook").fingerprint;
  modal.beatsOnKeyDown(keyEvent("p"));
  await drain(harness.plugin, plan);
  assert.equal(plan.byStem.get("hook").fingerprint, before, "the report still shows the old record");
  modal.beatsOnKeyDown(keyEvent("u"));
  await drain(harness.plugin, plan);
  modal.beatsOnKeyDown(keyEvent("l"));
  await drain(harness.plugin, plan);
  assert.deepEqual(harness.calls.updates.map((call) => call.expect),
    [before, "sha256:after-hook", "sha256:after-hook"]);
  assert.equal(row(modal.contentEl, "hook").querySelector(".bob-beats-refusal"), null);
});

test("undo after P takes every fingerprint from the batch response", async () => {
  reset();
  const harness = makeBeatsPlugin();
  const { modal, plan } = openSheet(harness);
  modal.beatsOnKeyDown(keyEvent("P"));
  modal.beatsOnKeyDown(keyEvent("Enter"));
  await drain(harness.plugin, plan);
  modal.beatsOnKeyDown(keyEvent("u"));
  await drain(harness.plugin, plan);
  const undo = harness.calls.updates[harness.calls.updates.length - 1];
  assert.deepEqual(undo.expect_records, { hook: "sha256:after-hook", opening: "sha256:after-opening" });
});

test("closing mid-write still finishes the envelope", async () => {
  reset();
  const gate = deferred();
  const harness = makeBeatsPlugin({ update: async (call) => { await gate.promise; return applied(call); } });
  const { modal, plan } = openSheet(harness);
  modal.beatsOnKeyDown(keyEvent("p"));
  assert.equal(row(modal.contentEl, "hook").getAttribute("data-status"), "placed");
  modal.close();
  assert.equal(modal.closed, true);
  assert.equal(harness.calls.updates.length, 0, "the write is still waiting");
  gate.resolve();
  await drain(harness.plugin, plan);
  assert.equal(harness.calls.updates.length, 1);
  assert.deepEqual(harness.calls.updates[0].ops[0], { op: "field.set", field: "status", value: "placed" });
});

test("Esc restores the caret; Enter jumps then closes without restoring", () => {
  reset();
  const harness = makeBeatsPlugin({ line: 3 });
  const { modal } = openSheet(harness);
  assert.equal(modal.beatsSnapshot.line, 3);
  modal.beatsOnKeyDown(keyEvent("Escape"));
  assert.equal(harness.calls.cursor, 3);
  reset();
  const again = makeBeatsPlugin({ line: 3 });
  const second = openSheet(again);
  second.modal.beatsOnKeyDown(keyEvent("Enter"));
  assert.equal(second.modal.closed, true);
  assert.notEqual(again.calls.cursor, 3);
});

test("the sheet focuses the post itself after it moves the caret, so Obsidian's restore can't undo it", () => {
  const closing = (key, active = PATH) => {
    reset();
    const harness = makeBeatsPlugin({ line: 3 });
    const order = [];
    const setCursor = harness.editor.setCursor;
    harness.editor.setCursor = (position) => { order.push("caret"); setCursor(position); };
    harness.editor.focus = () => { order.push("focus"); };
    const { modal } = openSheet(harness);
    modal.shouldRestoreSelection = true;
    if (active !== PATH) {
      harness.plugin.app.workspace.activeLeaf = { view: { file: { path: active }, editor: harness.editor } };
    }
    modal.beatsOnKeyDown(keyEvent(key));
    assert.equal(modal.closed, true);
    return { order, obsidian: modal.shouldRestoreSelection };
  };
  assert.deepEqual(closing("Escape"), { order: ["caret", "focus"], obsidian: false });
  assert.deepEqual(closing("Enter"), { order: ["caret", "focus"], obsidian: false });
  assert.deepEqual(closing("Escape", "z/hook.md"), { order: ["caret"], obsidian: true },
    "another active note keeps Obsidian's own restore");
});

test("every focused-row action has a visible control, and parked beats are sections", () => {
  reset();
  const harness = makeBeatsPlugin();
  const { modal } = openSheet(harness);
  const focused = row(modal.contentEl, modal.focused);
  assert.equal(focused.getAttribute("data-focused"), "true");
  assert.ok(focused.querySelector("[data-beats-key='beat:hook:placed']"));
  assert.ok(focused.querySelector("[data-beats-key='beat:hook:later']"));
  assert.ok(focused.querySelector("[data-beats-key='beat:hook:cut']"));
  assert.ok(modal.contentEl.querySelector("[data-beats-key='footer:place']"));
  const parked = H.beatsParkedSheetSections(modal.beatsPlan);
  assert.ok(parked.length > 0);
  assert.ok(parked.every((section) => section.parked === true));
});

test("the bound post is never in the write's own paths", async () => {
  reset();
  const harness = makeBeatsPlugin();
  const seen = [];
  const apply = harness.plugin.apiRecordUpdateApply;
  harness.plugin.apiRecordUpdateApply = (type, stem, envelope, options) => {
    seen.push(options.ownPaths);
    return apply(type, stem, envelope);
  };
  const { modal, plan } = openSheet(harness);
  modal.beatsOnKeyDown(keyEvent("p"));
  await drain(harness.plugin, plan);
  assert.ok(seen.length);
  for (const paths of seen) {
    assert.equal(paths.includes(PATH), false);
  }
});

test("J and K reorder only fingerprinted siblings with order.move", async () => {
  reset();
  const harness = makeBeatsPlugin();
  const { modal, plan } = openSheet(harness);
  modal.beatsFocus("rename");
  modal.beatsOnKeyDown(keyEvent("J"));
  await drain(harness.plugin, plan);
  assert.equal(harness.calls.batches.length, 1);
  assert.deepEqual(harness.calls.batches[0].ops, [
    { op: "order.move", stem: "rename", before: "webs" },
  ]);
  assert.deepEqual(Object.keys(harness.calls.batches[0].expect_records).sort(), ["rename", "webs"]);
  assert.ok(H.beatsSheetOrderGesture(plan, plan.byStem.get("webs"), -1) === null,
    "the first sibling cannot move earlier");
});

test("host and section changes preview named records before one guarded batch", async () => {
  reset();
  const harness = makeBeatsPlugin();
  const { modal, plan } = openSheet(harness);
  modal.beatsFocus("webs");
  modal.beatsOnKeyDown(keyEvent("h"));
  assert.equal(modal.layer, "host");
  modal.beatsArrangeSelectHost("rename");
  assert.match(modal.confirm.prompt, /2 folds from/);
  assert.deepEqual(modal.confirm.rows, ["📎 Every read is logged", "📎 Memories go stale"]);
  assert.equal(harness.calls.batches.length, 0, "choosing a destination only previews");
  modal.beatsOnKeyDown(keyEvent("Enter"));
  await drain(harness.plugin, plan);
  assert.deepEqual(harness.calls.batches[0].ops, [
    { op: "field.set", stem: "audits", field: "host", value: "[[z/rename]]" },
    { op: "field.set", stem: "decay", field: "host", value: "[[z/rename]]" },
  ]);

  const move = H.beatsSheetMoveGesture(plan, plan.byStem.get("webs"), "what");
  assert.deepEqual(move.stems, ["webs", "audits", "decay"]);
  assert.ok(move.envelope.ops.every((op) => op.field === "section" && op.value === "what"));
});

test("a seed can be triaged as a fold and its cue edited through the sheet", async () => {
  reset();
  const harness = makeBeatsPlugin({
    edit(prose) {
      prose.parked.seed.find((beat) => beat.stem === "idea").section = "memory";
    },
  });
  const { modal, plan } = openSheet(harness);
  modal.beatsFocus("idea");
  modal.beatsOnKeyDown(keyEvent("h"));
  modal.beatsArrangeSelectHost("webs");
  assert.match(modal.confirm.prompt, /Triage “A half idea” as a fold under/);
  modal.beatsOnKeyDown(keyEvent("Enter"));
  await drain(harness.plugin, plan);
  assert.deepEqual(harness.calls.batches[0].ops, [
    { op: "field.set", stem: "idea", field: "role", value: "fold" },
    { op: "field.set", stem: "idea", field: "host", value: "[[z/webs]]" },
    { op: "field.set", stem: "idea", field: "status", value: "to_write" },
  ]);

  modal.beatsOnKeyDown(keyEvent("c"));
  const input = modal.contentEl.querySelector("[data-beats-input='cue']");
  input.value = "one sentence about the seed";
  modal.beatsOnInput({ target: input });
  modal.beatsArrangeAction("save-cue");
  await drain(harness.plugin, plan);
  assert.deepEqual(harness.calls.batches[1].ops, [
    { op: "field.set", stem: "idea", field: "placement", value: "one sentence about the seed" },
  ]);
});

test("Arrange exposes pointer equivalents without adding controls to cabinet rows", () => {
  reset();
  const harness = makeBeatsPlugin();
  const { modal } = openSheet(harness);
  assert.ok(!row(modal.contentEl, "hook").querySelector("[data-beats-key='arrange:earlier']"));
  modal.contentEl.querySelector("[data-beats-key='footer:arrange']").click();
  assert.equal(modal.layer, "arrange");
  assert.ok(modal.contentEl.querySelector("[data-beats-key='arrange:earlier']"));
  assert.ok(modal.contentEl.querySelector("[data-beats-key='arrange:host']"));
  assert.ok(modal.contentEl.querySelector("[data-beats-key='arrange:move']"));
  assert.ok(modal.contentEl.textContent.includes("Edit cue"));
});
