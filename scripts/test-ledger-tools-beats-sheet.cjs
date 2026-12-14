// Beats sheet: opening, keys, the gesture queue, adoption of the plan bob
// returns, undo, and closing while a write is still in flight. A fake bob
// keeps the records, refuses stale fingerprints, and answers with the new
// plan; the album and record services in between are the real ones.
"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  H, Document, Element, indexedReport, rawRows, makeLiveBeats: live, reset,
} = require("./beats-harness.cjs");

const PATH = "post.md";
const settle = () => new Promise((resolve) => setImmediate(resolve));
const deferred = () => {
  const result = {};
  result.promise = new Promise((resolve) => { result.resolve = resolve; });
  return result;
};

async function drain(harness, plan) {
  const state = H.beatsSheetQueue(harness.plugin, plan);
  for (let i = 0; i < 200; i++) {
    if (!state.pumping && !state.pending.length) return state;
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

function row(modal, stem) {
  return modal.contentEl.querySelector(`[data-beat="${stem}"]`);
}

const status = (modal, stem) => row(modal, stem)?.getAttribute("data-status");
const input = (modal, name) => modal.contentEl.querySelector(`[data-beats-input='${name}']`);
const control = (modal, key) => modal.contentEl.querySelector(`[data-beats-key='${key}']`);
const notice = (modal) => modal.contentEl.querySelector(".bob-beats-notice-text")?.textContent || "";
const refusal = (modal) => modal.contentEl.querySelector(".bob-beats-refusal")?.textContent || "";

// The painted rows of one section, in order.
function painted(modal, value) {
  const section = modal.contentEl.querySelector(`[data-beats-section="${value}"]`);
  return (section?.querySelectorAll("[data-beat]") || []).map((node) => node.getAttribute("data-beat"));
}

// The beats of one section as the cached report has them.
function reported(harness, value) {
  const plan = H.beatsPlanForNote(harness.plugin, PATH);
  return plan.sections.find((section) => section.value === value).beats.map((beat) => beat.stem);
}

function keyEvent(key, extra = {}) {
  return {
    key, type: "keydown", defaultPrevented: false, ctrlKey: false, altKey: false, metaKey: false, shiftKey: false,
    preventDefault() { this.defaultPrevented = true; },
    stopPropagation() {},
    ...extra,
  };
}

const press = (modal, ...keys) => { for (const key of keys) modal.beatsOnKeyDown(keyEvent(key)); };

function type(modal, name, text) {
  const field = input(modal, name);
  field.value = text;
  modal.beatsOnInput({ target: field });
  return field;
}

// Three anchors in What is it?, so a beat has somewhere to go.
const threeAnchors = (prose) => {
  const what = prose.sections.find((section) => section.value === "what");
  const copy = (stem, title, order, state) => ({
    ...what.anchors[0], stem, path: `z/${stem}.md`, title, order, status: state, fingerprint: `sha256:${stem}`, folds: [],
  });
  what.anchors.push(copy("second", "Second answer", 20, "to_write"), copy("third", "Third answer", 30, "to_write"),
    copy("fourth", "Fourth answer", 40, "to_write"));
  what.active += 3;
  prose.counts.active += 3;
  prose.parked.cut.push({ ...prose.parked.cut[0], stem: "gone", path: "z/gone.md", title: "Cut anchor", role: "anchor",
    section: "what", order: 25, fingerprint: "sha256:gone" });
  prose.parked.cut.sort((left, right) => (left.section === "what" ? -1 : 1));
};

// A seed that belongs to Memory, and one for a section with no anchor.
const placedSeeds = (prose) => {
  prose.parked.seed.find((beat) => beat.stem === "idea").section = "memory";
  prose.parked.seed.find((beat) => beat.stem === "idea2").section = "parts";
  prose.parked.seed.reverse();
};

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
  const harness = live({ line: 0 });
  const fromNote = H.beatsSheetResolve(harness.plugin, { path: PATH });
  const opening = H.beatsSheetOpening(fromNote.plan, { section: fromNote.section });
  assert.ok(opening.focused);
  assert.ok(opening.expanded.has("intro") || opening.expanded.size > 0);
  const fromAlbum = H.beatsSheetOpening(fromNote.plan, {});
  assert.equal(fromAlbum.focused, "hook", "first to-write beat in bob's order");
});

test("Open beats registers and refuses an unbound note", () => {
  reset();
  const harness = live();
  harness.plugin.setupBeatsSheet();
  assert.equal(harness.calls.commands[0].id, "open-beats");
  const miss = harness.plugin.openBeatsSheet({ path: "plain.md" });
  assert.deepEqual(miss, { ok: false, reason: "unbound" });
});

test("the sheet is desktop only", () => {
  reset();
  const harness = live();
  harness.plugin.recordSheetDesktop = () => false;
  const result = harness.plugin.openBeatsSheet({ path: PATH });
  assert.deepEqual(result, { ok: false, reason: "mobile" });
});

test("j/k, Tab, /, and ? walk the shared rows", () => {
  reset();
  const { modal } = openSheet(live());
  assert.equal(modal.focused, "hook");
  assert.equal(row(modal, "hook").getAttribute("data-focused"), "true");
  press(modal, "j");
  assert.equal(modal.focused, "opening");
  press(modal, "k");
  assert.equal(modal.focused, "hook");
  modal.beatsOnKeyDown(keyEvent("j"));
  modal.beatsOnKeyDown(keyEvent("p", { ctrlKey: true }));
  assert.equal(modal.focused, "hook", "Ctrl+P moves up");
  press(modal, "Tab");
  assert.notEqual(modal.focused, "hook");
  press(modal, "?");
  assert.equal(modal.layer, "help");
  assert.match(modal.contentEl.textContent, /J \/ KMove this beat down or up among its siblings/);
  press(modal, "?");
  assert.equal(modal.layer, null);
  press(modal, "/");
  assert.equal(modal.layer, "filter");
});

test("the caret's section says you're here, and only when the sheet opened from the post", () => {
  reset();
  const harness = live({ line: 17 });
  const { modal } = openSheet(harness);
  const marks = modal.contentEl.querySelectorAll(".bob-beats-section-here");
  assert.equal(marks.length, 1);
  assert.equal(marks[0].textContent, "you're here");
  assert.equal(marks[0].closest("[data-beats-section]").getAttribute("data-beats-section"), "memory");
  modal.close();
  const fromRecord = openSheet(harness, { path: "z/hook.md" }).modal;
  assert.equal(fromRecord.contentEl.querySelectorAll(".bob-beats-section-here").length, 0);
});

test("p shows the beat placed in the next frame, then sends one envelope", async () => {
  reset();
  const harness = live();
  const { modal, plan } = openSheet(harness);
  const before = plan.byStem.get("hook").fingerprint;
  press(modal, "p");
  assert.equal(status(modal, "hook"), "placed");
  assert.equal(row(modal, "hook").getAttribute("data-pending"), "true");
  await drain(harness, plan);
  assert.equal(harness.bob.calls.length, 1);
  assert.deepEqual(harness.bob.calls[0].ops, [{ op: "field.set", field: "status", value: "placed" }]);
  assert.equal(harness.bob.calls[0].expect, before);
  assert.equal(status(modal, "hook"), "placed");
  assert.equal(row(modal, "hook").getAttribute("data-pending"), null);
  assert.match(notice(modal), /Placed “Why another tool”/);
});

test("the plan bob returns is the cached report at once, before any list runs", async () => {
  reset();
  const harness = live();
  const { modal, plan } = openSheet(harness);
  const seen = [];
  harness.plugin.apiAlbumSubscribe((state) => {
    seen.push(H.beatsPlanForNote({ albumReport: state.report }, PATH).byStem.get("hook").status);
  });
  const object = harness.plugin.albumReport;
  press(modal, "p");
  await drain(harness, plan);
  assert.equal(harness.calls.reports, 0, "no list was needed");
  assert.deepEqual(seen, ["to_write", "placed"], "subscribers hear once, with the new plan");
  assert.notEqual(harness.plugin.albumReport, object);
  assert.deepEqual(harness.plugin.albumReport.albumsByPath.get("z.md").prose, harness.bob.prose());
  assert.equal(harness.plugin.albumReportState().stale, true, "the usual refresh still has to run");
});

test("place, undo, place with a report arriving during the second write: no refusal and no flicker", async () => {
  reset();
  const gate = deferred();
  const harness = live({ before: (number) => (number === 2 ? gate.promise : null) });
  const { modal, plan } = openSheet(harness);
  const shown = [];
  const paint = modal.paintBeatsSheet.bind(modal);
  modal.paintBeatsSheet = () => { const done = paint(); shown.push(status(modal, "hook")); return done; };
  press(modal, "p", "u", "p");
  assert.equal(status(modal, "hook"), "placed");
  for (let i = 0; i < 20; i++) await settle();
  assert.equal(harness.bob.calls.length, 1, "the undo is waiting");
  await harness.plugin.apiAlbumReport({ force: true, wait: true });
  assert.equal(status(modal, "hook"), "placed", "a report that carries gesture 1 leaves gestures 2 and 3 alone");
  gate.resolve();
  await drain(harness, plan);
  assert.deepEqual(harness.bob.calls.map((call) => call.ops[0].value), ["placed", "to_write", "placed"]);
  assert.deepEqual(harness.bob.calls.map((call) => call.refused), [undefined, undefined, undefined]);
  assert.equal(refusal(modal), "");
  // The undo is seen once on the way in, as `u` is pressed, and never again.
  assert.deepEqual(shown.filter((value, index) => value !== shown[index - 1]), ["placed", "to_write", "placed"]);
});

test("a list that started before a write and ends after it does not bring the old plan back", async () => {
  reset();
  const gate = deferred();
  const harness = live({ list: (number) => (number === 1 ? gate.promise : null) });
  const { modal, plan } = openSheet(harness);
  const first = harness.plugin.apiAlbumReport({ force: true, wait: true });
  await settle();
  press(modal, "p");
  await drain(harness, plan);
  gate.resolve();
  await first;
  for (let i = 0; i < 20; i++) await settle();
  assert.equal(H.beatsPlanForNote(harness.plugin, PATH).byStem.get("hook").status, "placed");
  assert.equal(status(modal, "hook"), "placed");
  // The next list started after the write, so it is the truth again.
  harness.bob.edit("hook", { status: "cut" });
  harness.bob.edit("opening", { status: "cut" });
  await harness.plugin.apiAlbumReport({ force: true, wait: true });
  assert.equal(H.beatsPlanForNote(harness.plugin, PATH).byStem.get("hook").status, "cut");
});

test("a missing or malformed plan in the answer changes nothing", () => {
  reset();
  const { plugin, bob } = live();
  const object = plugin.albumReport;
  assert.equal(plugin.apiAlbumAdoptProse("z", null), false);
  assert.equal(plugin.apiAlbumAdoptProse("z", { ...bob.prose(), sections: "nope" }), false);
  assert.equal(plugin.apiAlbumAdoptProse("missing", bob.prose()), false);
  assert.equal(plugin.apiAlbumAdoptProse("z", plugin.albumReport.albumsByStem.get("z").prose), false, "the same plan is not news");
  assert.equal(plugin.albumReport, object);
  assert.equal(plugin.albumReportStale, false);
});

test("an old bob that returns no plan still works through the refresh", async () => {
  reset();
  const harness = live({ prose: false });
  const { modal, plan } = openSheet(harness);
  modal.beatsFocus("opening");
  press(modal, "p", "l", "x");
  assert.equal(status(modal, "opening"), "cut");
  await drain(harness, plan);
  assert.deepEqual(harness.bob.calls.map((call) => [call.ops[0].value, call.refused]),
    [["placed", undefined], ["later", undefined], ["cut", undefined]]);
  assert.ok(harness.calls.reports >= 3, "each write waits for a list");
  assert.equal(status(modal, "opening"), "cut");
  press(modal, "u");
  await drain(harness, plan);
  assert.equal(H.beatsPlanForNote(harness.plugin, PATH).byStem.get("opening").status, "later");
});

test("JJJ sends three moves and lands three places down, K goes up, and a cut sibling is never a neighbour", async () => {
  reset();
  const harness = live({ edit: threeAnchors });
  const { modal, plan } = openSheet(harness);
  modal.beatsFocus("onepara");
  const before = plan.byStem.get("onepara").fingerprint;
  press(modal, "J", "J", "J");
  assert.deepEqual(painted(modal, "what"), ["second", "third", "fourth", "onepara", "demo"], "all three show at once");
  await drain(harness, plan);
  assert.deepEqual(harness.bob.calls.map((call) => call.ops), [
    [{ op: "order.move", stem: "onepara", after: "second" }],
    [{ op: "order.move", stem: "onepara", after: "third" }],
    [{ op: "order.move", stem: "onepara", after: "fourth" }],
  ]);
  assert.deepEqual(harness.bob.calls.map((call) => Object.keys(call.expect_records)), [["onepara"], ["onepara"], ["onepara"]],
    "only the moved beat's fingerprint goes along");
  assert.equal(harness.bob.calls[0].expect_records.onepara, before);
  assert.deepEqual(reported(harness, "what"), ["second", "third", "fourth", "onepara", "demo"]);
  assert.deepEqual(painted(modal, "what"), ["second", "third", "fourth", "onepara", "demo"]);

  press(modal, "K");
  await drain(harness, plan);
  assert.deepEqual(harness.bob.calls[3].ops, [{ op: "order.move", stem: "onepara", before: "fourth" }]);
  press(modal, "J", "J");
  assert.match(notice(modal), /already last among its siblings/, "the end of the line says so");
  await drain(harness, plan);
  assert.equal(harness.bob.calls.length, 5, "a move past the end is not sent");

  modal.beatsFocus("gone");
  press(modal, "K");
  assert.match(notice(modal), /“Cut anchor” is parked/);
  assert.equal(harness.bob.calls.length, 5);
});

test("the notice and its Undo stay outside the scrolling list", async () => {
  reset();
  const harness = live();
  const { modal, plan } = openSheet(harness);
  assert.equal(Boolean(modal.contentEl.querySelector(".bob-beats-sheet-messages")), false, "no empty line");
  press(modal, "p");
  await drain(harness, plan);
  const list = modal.contentEl.querySelector(".bob-beats-sheet-body");
  assert.equal(list.querySelectorAll(".bob-beats-notice").length, 0);
  const undo = modal.contentEl.querySelector(".bob-beats-sheet-messages").querySelector("[data-beats-key='notice:undo']");
  undo.click();
  await drain(harness, plan);
  assert.equal(status(modal, "hook"), "to_write");
});

test("undo covers a reorder: the old order is back, with bob's own inverse", async () => {
  reset();
  const harness = live({ edit: threeAnchors });
  const { modal, plan } = openSheet(harness);
  modal.beatsFocus("third");
  const prose = harness.bob.prose();
  press(modal, "K", "K", "u");
  assert.deepEqual(painted(modal, "what"), ["onepara", "demo", "third", "second", "fourth"]);
  await drain(harness, plan);
  assert.deepEqual(reported(harness, "what"), ["onepara", "demo", "third", "second", "fourth"], "one level: the last K only");
  press(modal, "u");
  assert.equal(notice(modal), "Nothing to undo");
  press(modal, "J");
  await drain(harness, plan);
  assert.deepEqual(reported(harness, "what"), prose.sections[1].anchors
    .flatMap((anchor) => [anchor, ...anchor.folds]).map((beat) => beat.stem));
});

test("P confirms a beat and its folds, then u takes both back", async () => {
  reset();
  const harness = live();
  const { modal, plan } = openSheet(harness);
  press(modal, "P");
  assert.equal(modal.layer, "confirm");
  assert.equal(modal.confirm.prompt, "Place ⚓ Why another tool and 1 to-write fold?");
  press(modal, "Escape");
  assert.equal(modal.layer, null);
  assert.equal(harness.bob.calls.length, 0);
  press(modal, "P", "Enter");
  assert.deepEqual([status(modal, "hook"), status(modal, "opening")], ["placed", "placed"]);
  await drain(harness, plan);
  assert.deepEqual(Object.keys(harness.bob.calls[0].expect_records), ["hook", "opening"]);
  press(modal, "u");
  assert.deepEqual([status(modal, "hook"), status(modal, "opening")], ["to_write", "to_write"]);
  await drain(harness, plan);
  assert.equal(harness.bob.calls.length, 2);
  assert.deepEqual([status(modal, "hook"), status(modal, "opening")], ["to_write", "to_write"]);
  assert.match(notice(modal), /Put “Why another tool” and 1 other beat back/);
  press(modal, "P", "Enter");
  await drain(harness, plan);
  press(modal, "P");
  assert.equal(notice(modal), "Nothing left to place in “Why another tool”");
});

test("a P that changes one record writes without asking", async () => {
  reset();
  const harness = live();
  const { modal, plan } = openSheet(harness);
  modal.beatsFocus("loops");
  press(modal, "P");
  assert.equal(modal.layer, null);
  await drain(harness, plan);
  assert.deepEqual(harness.bob.calls[0].ops, [{ op: "field.set", field: "status", value: "placed" }]);
});

test("a stale record puts the row back, and what was queued behind it still lands", async () => {
  reset();
  const harness = live();
  const { modal, plan } = openSheet(harness);
  harness.bob.edit("hook", { cue: "edited on the Mac" });
  press(modal, "p");
  modal.beatsFocus("loops");
  press(modal, "p");
  await drain(harness, plan);
  assert.deepEqual(harness.bob.calls.map((call) => [call.stem, call.refused]), [["hook", "stale_record"], ["loops", undefined]]);
  assert.equal(status(modal, "hook"), "to_write");
  assert.equal(status(modal, "loops"), "placed");
  modal.beatsFocus("hook");
  assert.match(row(modal, "hook").querySelector(".bob-beats-refusal").textContent, /nothing was written — try again once this list refreshes/);
  press(modal, "p");
  await drain(harness, plan);
  assert.equal(harness.bob.calls[2].refused, undefined, "the refreshed plan has the new fingerprint");
  assert.equal(refusal(modal), "", "the next gesture clears the refusal");
});

test("a gesture that no longer applies when its turn comes is skipped, and the notice says so", async () => {
  reset();
  const gate = deferred();
  const harness = live({ before: (number) => (number === 1 ? gate.promise : null) });
  const { modal, plan } = openSheet(harness);
  press(modal, "p");
  modal.beatsFocus("rename");
  press(modal, "K");
  assert.deepEqual(painted(modal, "memory").slice(0, 2), ["rename", "webs"]);
  harness.bob.edit("webs", { status: "cut" });
  harness.bob.edit("audits", { status: "cut" });
  harness.bob.edit("decay", { status: "cut" });
  gate.resolve();
  await drain(harness, plan);
  assert.equal(harness.bob.calls.length, 1);
  assert.match(notice(modal), /is already first among its siblings/);
});

test("closing mid-write still finishes the queue", async () => {
  reset();
  const gate = deferred();
  const harness = live({ before: () => gate.promise });
  const { modal, plan } = openSheet(harness);
  press(modal, "p", "p");
  modal.close();
  assert.equal(modal.closed, true);
  assert.equal(harness.bob.calls.length, 0);
  gate.resolve();
  await drain(harness, plan);
  assert.deepEqual(harness.bob.calls.map((call) => call.ops[0].value), ["placed", "to_write"]);
});

test("a beat that moves stays in view, and a repaint keeps the list's scroll", async () => {
  reset();
  const harness = live();
  const { modal, plan } = openSheet(harness);
  const scrolled = [];
  const scroll = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = function note() { scrolled.push(this.getAttribute("data-beat")); };
  try {
    modal.beatsFocus("opening");
    press(modal, "x");
    assert.ok(painted(modal, "\u0000parked:cut").includes("opening"), "Cut opened by itself");
    assert.equal(row(modal, "opening").getAttribute("data-focused"), "true");
    assert.deepEqual([...new Set(scrolled.splice(0))], ["opening"]);
    modal.contentEl.querySelector(".bob-beats-sheet-body").scrollTop = 240;
    await drain(harness, plan);
    assert.equal(modal.contentEl.querySelector(".bob-beats-sheet-body").scrollTop, 240);
    press(modal, "x");
    assert.deepEqual(painted(modal, "intro"), ["hook", "opening"]);
    await drain(harness, plan);
    assert.deepEqual(reported(harness, "intro"), ["hook", "opening"]);
    modal.beatsFocus("webs");
    scrolled.length = 0;
    press(modal, "J");
    assert.deepEqual([...new Set(scrolled)], ["webs"], "a move in its own section too");
    await drain(harness, plan);
  } finally {
    Element.prototype.scrollIntoView = scroll;
  }
});

test("h puts a fold under another anchor, without asking", async () => {
  reset();
  const harness = live();
  const { modal, plan } = openSheet(harness);
  modal.beatsFocus("decay");
  press(modal, "h");
  assert.equal(modal.layer, "host");
  assert.deepEqual(modal.arrangement.choices.map((choice) => choice.stem), ["webs", "rename"]);
  assert.equal(modal.arrangement.selected, 0, "its own host is where the picker starts");
  press(modal, "ArrowDown", "Enter");
  assert.equal(modal.layer, null);
  assert.deepEqual(painted(modal, "memory"), ["webs", "audits", "rename", "decay", "stray"]);
  await drain(harness, plan);
  assert.deepEqual(harness.bob.calls[0].ops, [{ op: "field.set", stem: "decay", field: "host", value: "[[z/rename]]" }]);
  assert.deepEqual(Object.keys(harness.bob.calls[0].expect_records), ["decay"]);
  assert.deepEqual(reported(harness, "memory"), ["webs", "audits", "rename", "decay", "stray"]);
});

test("h makes an anchor a fold and brings its folds, after naming them", async () => {
  reset();
  const harness = live();
  const { modal, plan } = openSheet(harness);
  modal.beatsFocus("webs");
  press(modal, "h");
  assert.deepEqual(modal.arrangement.choices.map((choice) => choice.stem), ["rename"]);
  press(modal, "Enter");
  assert.equal(modal.layer, "confirm");
  assert.match(modal.confirm.prompt, /^Make ⚓ “.+” a fold under ⚓ “.+”\?$/);
  assert.deepEqual(modal.confirm.rows, ["📎 Every read is logged", "📎 Memories go stale"]);
  assert.equal(harness.bob.calls.length, 0);
  press(modal, "Enter");
  await drain(harness, plan);
  assert.deepEqual(harness.bob.calls[0].ops, [
    { op: "field.set", stem: "webs", field: "role", value: "fold" },
    { op: "field.set", stem: "webs", field: "host", value: "[[z/rename]]" },
    { op: "field.set", stem: "audits", field: "host", value: "[[z/rename]]" },
    { op: "field.set", stem: "decay", field: "host", value: "[[z/rename]]" },
  ]);
  assert.equal(harness.bob.calls[0].refused, undefined);
  press(modal, "u");
  await drain(harness, plan);
  assert.deepEqual(reported(harness, "memory"), ["webs", "audits", "decay", "rename", "stray"]);
});

test("h makes an anchor without folds a fold straight away", async () => {
  reset();
  const harness = live();
  const { modal, plan } = openSheet(harness);
  modal.beatsFocus("rename");
  press(modal, "h", "Enter");
  assert.equal(modal.layer, null);
  await drain(harness, plan);
  assert.deepEqual(harness.bob.calls[0].ops, [
    { op: "field.set", stem: "rename", field: "role", value: "fold" },
    { op: "field.set", stem: "rename", field: "host", value: "[[z/webs]]" },
  ]);
});

test("No host is offered only where the section has no other anchor, for h and for m", async () => {
  reset();
  const harness = live();
  const { modal, plan } = openSheet(harness);
  const choices = () => modal.arrangement.choices.map((choice) => choice.stem);
  // Why another tool is the Intro's only anchor, and it carries a fold.
  press(modal, "h");
  assert.deepEqual(choices(), [""]);
  assert.match(modal.contentEl.textContent, /has no other anchor, so it can be a fold without a host\. Its 1 fold comes along\./);
  press(modal, "Enter");
  assert.equal(modal.confirm.prompt, "Make ⚓ “Why another tool” a fold with no host?");
  press(modal, "Escape");

  modal.beatsFocus("opening");
  press(modal, "m");
  modal.beatsArrangeChoice("section", "axe");
  assert.deepEqual(choices(), ["loops"], "Axe has an anchor, so the fold needs it");
  press(modal, "Escape");
  press(modal, "m");
  modal.beatsArrangeChoice("section", "parts");
  assert.deepEqual(choices(), [""]);
  press(modal, "Enter");
  assert.equal(modal.layer, null, "one record, so no confirm");
  await drain(harness, plan);
  assert.deepEqual(harness.bob.calls[0].ops, [
    { op: "field.set", stem: "opening", field: "section", value: "parts" },
    { op: "field.unset", stem: "opening", field: "host" },
  ]);
  assert.equal(harness.bob.calls[0].refused, undefined);
  assert.deepEqual(reported(harness, "parts"), ["opening"]);
  assert.equal(modal.focused, "opening");
  assert.deepEqual(painted(modal, "parts"), ["opening"], "its new section is open");
});

test("m takes an anchor and its folds along, after naming them", async () => {
  reset();
  const harness = live();
  const { modal, plan } = openSheet(harness);
  modal.beatsFocus("webs");
  press(modal, "m");
  modal.beatsArrangeChoice("section", "what");
  assert.match(modal.confirm.prompt, /and its 2 folds to/);
  assert.equal(modal.confirm.rows.length, 2);
  press(modal, "Enter");
  await drain(harness, plan);
  assert.deepEqual(harness.bob.calls[0].ops.map((op) => [op.stem, op.field, op.value]),
    [["webs", "section", "what"], ["audits", "section", "what"], ["decay", "section", "what"]]);
  assert.deepEqual(reported(harness, "what"), ["onepara", "demo", "webs", "audits", "decay"]);
});

test("triaging a seed opens its cue; typed letters stay text, and Enter saves", async () => {
  reset();
  const harness = live({ edit: placedSeeds });
  const { modal, plan } = openSheet(harness);
  modal.beatsFocus("idea");
  press(modal, "h", "Enter");
  assert.equal(modal.layer, "cue", "the cue comes next");
  assert.ok(painted(modal, "memory").includes("idea"), "the seed left Parked, and Memory is open");
  const field = type(modal, "cue", "q");
  for (const key of ["q", "p", "J", "x", "u", "?"]) {
    const event = keyEvent(key, { target: field });
    modal.beatsOnKeyDown(event);
    assert.equal(event.defaultPrevented, false, `${key} is typed`);
  }
  assert.equal(modal.layer, "cue");
  type(modal, "cue", "quality Jokes about p values");
  await drain(harness, plan);
  assert.equal(input(modal, "cue").value, "quality Jokes about p values", "the triage settling keeps the text");
  assert.equal(modal.contentEl.ownerDocument.activeElement, input(modal, "cue"));
  press(modal, "Enter");
  assert.equal(modal.layer, null);
  await drain(harness, plan);
  assert.deepEqual(harness.bob.calls.map((call) => call.ops), [
    [
      { op: "field.set", stem: "idea", field: "role", value: "fold" },
      { op: "field.set", stem: "idea", field: "host", value: "[[z/webs]]" },
      { op: "field.set", stem: "idea", field: "status", value: "to_write" },
    ],
    [{ op: "field.set", stem: "idea", field: "placement", value: "quality Jokes about p values" }],
  ]);
  assert.match(row(modal, "idea").textContent, /quality Jokes about p values/);
});

test("after a triage an empty cue or Esc skips it", async () => {
  for (const skip of ["Enter", "Escape"]) {
    reset();
    const harness = live({ edit: placedSeeds });
    const { modal, plan } = openSheet(harness);
    modal.beatsFocus("idea2");
    press(modal, "h");
    assert.deepEqual(modal.arrangement.choices.map((choice) => choice.title), ["No host"]);
    press(modal, "Enter");
    assert.equal(modal.layer, "cue");
    press(modal, skip);
    assert.equal(modal.layer, null);
    assert.equal(modal.closed, false);
    await drain(harness, plan);
    assert.equal(harness.bob.calls.length, 1);
    assert.deepEqual(harness.bob.calls[0].ops, [
      { op: "field.set", stem: "idea2", field: "role", value: "fold" },
      { op: "field.set", stem: "idea2", field: "status", value: "to_write" },
    ]);
  }
});

test("a makes a fold or a seed an anchor; only a seed is asked for its cue", async () => {
  reset();
  const harness = live({ edit: placedSeeds });
  const { modal, plan } = openSheet(harness);
  modal.beatsFocus("opening");
  press(modal, "a");
  assert.equal(modal.layer, null);
  modal.beatsFocus("idea");
  press(modal, "a");
  assert.equal(modal.layer, "cue");
  press(modal, "Escape", "a");
  assert.match(notice(modal), /is already an anchor/);
  await drain(harness, plan);
  assert.deepEqual(harness.bob.calls.map((call) => call.ops.map((op) => `${op.op} ${op.field} ${op.value ?? ""}`.trim())), [
    ["field.set role anchor", "field.unset host"],
    ["field.set role anchor", "field.set status to_write"],
  ]);
});

test("c edits the stored cue, markup and all, and an unchanged one writes nothing", async () => {
  reset();
  const harness = live({ edit: (prose) => { prose.sections[0].anchors[0].folds[0].cue = "open on the *failed* deploy"; } });
  const { modal, plan } = openSheet(harness);
  modal.beatsFocus("opening");
  press(modal, "c");
  assert.equal(input(modal, "cue").value, "open on the *failed* deploy");
  press(modal, "Enter");
  await drain(harness, plan);
  assert.equal(harness.bob.calls.length, 0);
  press(modal, "c");
  type(modal, "cue", "");
  press(modal, "Enter");
  await drain(harness, plan);
  assert.deepEqual(harness.bob.calls[0].ops, [{ op: "field.unset", stem: "opening", field: "placement" }]);
});

test("a repaint keeps the caret in the cue box, and waits for an IME composition", () => {
  reset();
  const harness = live();
  const { modal } = openSheet(harness);
  modal.beatsFocus("opening");
  press(modal, "c");
  const field = type(modal, "cue", "open here");
  Object.assign(field, { selectionStart: 4, selectionEnd: 4 });
  Element.prototype.setSelectionRange = function range(start, end) { this.selectionStart = start; this.selectionEnd = end; };
  modal.paintBeatsSheet();
  assert.notEqual(input(modal, "cue"), field);
  assert.deepEqual([input(modal, "cue").value, input(modal, "cue").selectionStart], ["open here", 4]);
  const before = input(modal, "cue");
  modal.composing = true;
  modal.paintBeatsSheet();
  assert.equal(input(modal, "cue"), before);
  modal.contentEl.dispatchEvent({ type: "compositionend" });
  assert.notEqual(input(modal, "cue"), before);
  delete Element.prototype.setSelectionRange;
});

test("Enter in the filter goes back to the rows with it still on; Esc clears it, then closes", async () => {
  reset();
  const harness = live();
  const { modal, plan } = openSheet(harness);
  press(modal, "/");
  const field = type(modal, "filter", "stale");
  assert.equal(modal.focused, "decay");
  modal.beatsOnKeyDown(keyEvent("q", { target: input(modal, "filter") }));
  assert.equal(modal.closed, false, "q types in the filter");
  modal.beatsOnKeyDown(keyEvent("Enter", { target: input(modal, "filter") }));
  assert.equal(modal.layer, null);
  assert.equal(modal.closed, false);
  assert.equal(modal.filter, "stale");
  assert.equal(modal.contentEl.querySelectorAll("[data-beat]").length, 1);
  press(modal, "p");
  await drain(harness, plan);
  assert.equal(harness.bob.calls[0].stem, "decay");
  press(modal, "Escape");
  assert.equal(modal.filter, "");
  assert.equal(modal.closed, false);
  press(modal, "Escape");
  assert.equal(modal.closed, true);
  void field;
});

test("Esc restores the caret; Enter jumps then closes without restoring", () => {
  reset();
  const harness = live({ line: 3 });
  const { modal } = openSheet(harness);
  assert.equal(modal.beatsSnapshot.line, 3);
  press(modal, "Escape");
  assert.equal(harness.calls.cursor, 3);
  reset();
  const again = live({ line: 3 });
  const second = openSheet(again);
  press(second.modal, "Enter");
  assert.equal(second.modal.closed, true);
  assert.notEqual(again.calls.cursor, 3);
});

test("the sheet focuses the post itself after it moves the caret, so Obsidian's restore can't undo it", () => {
  const closing = (key, active = PATH) => {
    reset();
    const harness = live({ line: 3 });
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

test("Enter from a record or the album opens the post at the beat's section", async () => {
  for (const [path, stem] of [["z/webs.md", "webs"], ["z.md", "loops"]]) {
    reset();
    const harness = live();
    const { plugin, view, calls } = harness;
    const other = { file: { path }, editor: harness.editor };
    plugin.app.workspace.activeLeaf = { view: other };
    plugin.app.workspace.getLeavesOfType = () => [];
    plugin.homeCardOpenPath = async (target, source) => {
      calls.opened.push([target, source]);
      plugin.app.workspace.activeLeaf = { view };
      return { ok: true };
    };
    view.editor.focus = () => { calls.focused = true; };
    const { modal } = openSheet(harness, { path });
    modal.beatsFocus(stem);
    calls.cursor = null;
    await modal.beatsJumpAndClose();
    assert.equal(modal.closed, true);
    assert.deepEqual(calls.opened, [["post.md", path]]);
    const plan = H.beatsPlanForNote(plugin, PATH);
    const section = plan.sections.find((item) => item.beats.some((beat) => beat.stem === stem));
    assert.equal(calls.cursor, section.heading.line - 1);
    assert.equal(calls.focused, true);
  }
});

test("Enter brings up the post when another pane already shows it", async () => {
  reset();
  const harness = live();
  const { plugin, view, calls } = harness;
  view.leaf = { view };
  plugin.app.workspace.activeLeaf = { view: { file: { path: "z/webs.md" } } };
  plugin.app.workspace.setActiveLeaf = (leaf) => { calls.revealed = leaf; plugin.app.workspace.activeLeaf = leaf; };
  const { modal } = openSheet(harness, { path: "z/webs.md" });
  assert.equal(modal.focused, "webs");
  await modal.beatsJumpAndClose();
  assert.equal(calls.revealed, view.leaf);
  assert.deepEqual(calls.opened, []);
  assert.equal(calls.cursor, 15);
});

test("a parked beat jumps to its own section when it has one", () => {
  reset();
  const harness = live();
  const { modal, plan } = openSheet(harness);
  modal.beatsFocus("dropped");
  press(modal, "Enter");
  assert.equal(harness.calls.cursor, plan.sections.find((section) => section.value === "memory").heading.line - 1);
  reset();
  const homeless = live({ line: 5 });
  const second = openSheet(homeless);
  second.modal.beatsFocus("idea");
  homeless.calls.cursor = null;
  press(second.modal, "Enter");
  assert.equal(second.modal.closed, true);
  assert.equal(homeless.calls.cursor, null);
});

// Parking an anchor with folds: bob refuses, and the shared sheet asks.
function strandedWorld(pick) {
  reset();
  const harness = live();
  harness.asked = [];
  harness.plugin.openStrandedFoldsSheet = async (options) => {
    harness.asked.push(options);
    const answers = pick(options);
    return answers && H.recordStrandedFoldsEnvelope(options.primary, options.affected, answers, options.plan, options.albumStem);
  };
  return harness;
}

test("cutting a whole beat is one answer, one write, and one undo", async () => {
  const harness = strandedWorld(({ affected }) => new Map(affected.map((fold) => [fold.stem, { kind: "same" }])));
  const { modal, plan } = openSheet(harness);
  modal.beatsFocus("webs");
  press(modal, "x");
  assert.equal(status(modal, "webs"), "cut");
  assert.deepEqual(painted(modal, "memory").slice(0, 3), ["webs", "audits", "decay"], "it holds its place until the answer");
  await drain(harness, plan);
  assert.deepEqual(harness.asked[0].affected.map((fold) => fold.stem), ["audits", "decay"]);
  assert.deepEqual(harness.bob.calls.map((call) => call.refused), ["prose_anchor_has_folds", undefined]);
  assert.deepEqual(harness.bob.calls[1].ops, ["webs", "audits", "decay"]
    .map((stem) => ({ op: "field.set", field: "status", value: "cut", stem })).map(({ stem, ...op }) => ({ ...op, stem })));
  assert.match(notice(modal), /^✂️ Cut “.+” · its 2 folds too$/);
  assert.equal(refusal(modal), "");
  const cut = painted(modal, "\u0000parked:cut");
  assert.ok(["webs", "audits", "decay"].every((stem) => cut.includes(stem)));
  press(modal, "u");
  assert.deepEqual(painted(modal, "memory").slice(0, 3), ["webs", "audits", "decay"]);
  await drain(harness, plan);
  assert.deepEqual(reported(harness, "memory"), ["webs", "audits", "decay", "rename", "stray"]);
  assert.equal(H.beatsPlanForNote(harness.plugin, PATH).byStem.get("audits").status, "placed", "each fold is as it was");
});

test("canceling the stranded sheet writes nothing and puts the anchor back", async () => {
  const harness = strandedWorld(() => null);
  const { modal, plan } = openSheet(harness);
  modal.beatsFocus("webs");
  press(modal, "l");
  await drain(harness, plan);
  assert.equal(harness.bob.calls.length, 1);
  assert.equal(status(modal, "webs"), "to_write");
  assert.equal(refusal(modal), "");
  assert.equal(notice(modal), "");
});

test("a key the stranded sheet took is not the Beats sheet's too", () => {
  reset();
  const harness = live();
  const { modal, doc } = openSheet(harness);
  const away = (extra) => modal.beatsDomKeyListener(keyEvent("Escape", { target: doc.body, ...extra }));
  assert.equal(typeof modal.beatsDomKeyListener, "function");
  harness.plugin.strandedFoldsModal = {};
  away();
  harness.plugin.strandedFoldsModal = null;
  away({ defaultPrevented: true });
  away({ target: { isConnected: false } });
  assert.equal(modal.closed, false);
  away();
  assert.equal(modal.closed, true, "a key with no other owner is");
});

test("every preview is the plan bob then returns", async () => {
  const shape = (plan) => [
    ...plan.sections, { value: "unsectioned", beats: plan.unsectioned }, ...Object.entries(plan.parked).map(([value, beats]) => ({ value, beats })),
  ].map((section) => [section.value, section.placed, section.active, section.finished,
    section.beats.map((beat) => [beat.stem, beat.status, beat.role, beat.host, beat.section, beat.nested, beat.cue, (beat.carries || []).map((fold) => fold.stem)])]);
  const gestures = [
    { kind: "status", stem: "opening", status: "placed" },
    { kind: "status", stem: "demo", status: "later" },
    { kind: "status", stem: "dropped", status: "to_write" },
    { kind: "status", stem: "nextpost", status: "to_write" },
    { kind: "place-all", stem: "decay" },
    { kind: "order", stem: "rename", delta: -1 },
    { kind: "order", stem: "decay", delta: -1 },
    { kind: "anchor", stem: "opening" },
    { kind: "anchor", stem: "idea" },
    { kind: "host", stem: "webs", host: "rename" },
    { kind: "host", stem: "hook", host: "" },
    { kind: "host", stem: "idea2", host: "webs" },
    { kind: "move", stem: "webs", section: "axe" },
    { kind: "move", stem: "demo", section: "memory", host: "rename" },
    { kind: "move", stem: "demo", section: "close", host: "" },
    { kind: "move", stem: "idea", section: "axe" },
    { kind: "cue", stem: "opening", cue: "a new cue" },
  ];
  for (const gesture of gestures) {
    reset();
    const harness = live({ edit: (prose) => {
      prose.parked.seed.find((beat) => beat.stem === "idea2").section = "memory";
      prose.parked.seed.reverse();
      prose.parked.cut[0].host = "webs";
    } });
    const plan = H.beatsPlanForNote(harness.plugin, PATH);
    const write = H.beatsSheetResolveGesture(plan, gesture);
    assert.equal(write.skip, undefined, `${gesture.kind} ${gesture.stem}: ${write.skip}`);
    const preview = H.beatsSheetProject(plan, write.patch);
    harness.plugin.beatsSheetActive = true;
    H.beatsSheetEnqueue(harness.plugin, plan, gesture);
    await drain(harness, plan);
    assert.equal(harness.bob.calls[0].refused, undefined, `${gesture.kind} ${gesture.stem}`);
    const actual = H.beatsPlanForNote(harness.plugin, PATH);
    assert.deepEqual(shape(preview), shape(actual), `${gesture.kind} ${gesture.stem}`);
    assert.deepEqual([preview.placed, preview.active], [actual.placed, actual.active]);
    assert.deepEqual(shape(H.beatsSheetProject(actual, write.patch)), shape(actual), "a preview over its own write changes nothing");
  }
});

test("every focused-row action has a visible control, and parked beats are sections", () => {
  reset();
  const { modal } = openSheet(live());
  for (const key of ["beat:hook:placed", "beat:hook:later", "beat:hook:cut", "footer:place"]) assert.ok(control(modal, key), key);
  const parked = H.beatsParkedSheetSections(modal.beatsPlan);
  assert.ok(parked.length > 0);
  assert.ok(parked.every((section) => section.parked === true));
});

test("a click during a write is queued like a key", async () => {
  reset();
  const gate = deferred();
  const harness = live({ before: (number) => (number === 1 ? gate.promise : null) });
  const { modal, plan } = openSheet(harness);
  control(modal, "beat:hook:placed").click();
  control(modal, "beat:opening:placed").click();
  control(modal, "footer:undo").click();
  assert.deepEqual([status(modal, "hook"), status(modal, "opening")], ["placed", "to_write"]);
  gate.resolve();
  await drain(harness, plan);
  assert.equal(harness.bob.calls.length, 3);
  assert.deepEqual([status(modal, "hook"), status(modal, "opening")], ["placed", "to_write"]);
});

test("no write names the bound post", async () => {
  reset();
  const harness = live({ edit: threeAnchors });
  const seen = [];
  const apply = harness.plugin.apiRecordUpdateApply;
  harness.plugin.apiRecordUpdateApply = function spy(kind, stem, envelope, options) {
    seen.push(options.ownPaths);
    return apply.call(this, kind, stem, envelope, options);
  };
  const { modal, plan } = openSheet(harness);
  press(modal, "p");
  modal.beatsFocus("third");
  press(modal, "K", "u");
  await drain(harness, plan);
  assert.equal(seen.length, 3);
  for (const paths of seen) assert.equal(paths.includes(PATH), false);
});

test("Arrange offers the same gestures to the pointer, and only those that apply", async () => {
  reset();
  const harness = live();
  const { modal, plan } = openSheet(harness);
  assert.equal(control(modal, "arrange:down"), null);
  modal.beatsFocus("webs");
  control(modal, "footer:arrange").click();
  assert.equal(modal.layer, "arrange");
  assert.deepEqual(["down", "up", "anchor", "host", "move", "cue"].map((key) => [control(modal, `arrange:${key}`).textContent, control(modal, `arrange:${key}`).disabled]), [
    ["J Down", false], ["K Up", true], ["a Anchor", true], ["h Host", false], ["m Move section", false], ["c Edit cue", false],
  ]);
  control(modal, "arrange:down").click();
  control(modal, "arrange:up").click();
  assert.equal(modal.layer, "arrange", "the menu stays for the next one");
  await drain(harness, plan);
  assert.deepEqual(harness.bob.calls.map((call) => call.ops[0].after || call.ops[0].before), ["rename", "rename"]);
  control(modal, "arrange:cue").click();
  press(modal, "Escape");
  assert.equal(modal.layer, "arrange", "Esc backs out one layer");
});
