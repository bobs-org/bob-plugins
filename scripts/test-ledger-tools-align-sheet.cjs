// Align sheet (bob-cli-y7 align-sheet): decoding `bob prose align`, the
// sheet's chosen actions and the argv they become, opening from a post or its
// album, the keys, Enter's guarded write, Undo through `bob albums update`,
// refusal recovery, the reorder confirm line, and the two Align chips.
//
// scripts/fixtures/beats/prose-align-*.json were captured from a debug bob
// built at bob-cli 72aec4e (`prose_align_v1`) over the vault that bob-cli's
// tests/cli/prose_align.rs builds: post-align-cli.md as post.md and
// album-align-cli.md as z.md. `preview` is `bob prose align post -f json`;
// `override` adds `-a h12=skip -a h20=map:c:future`; `stale` is `-w -e
// sha256:0000`; `applied` is `-w -e <preview token>`; `after` is the preview
// once that write landed. Replaying `applied`'s inverse_ops through `bob
// albums update` restored z.md byte for byte, and post.md's SHA-256 never
// changed.
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { H, Document, makeBeatsPlugin, makeLiveBeats, reset } = require("./beats-harness.cjs");

const PATH = "post.md";
const fixtures = path.join(__dirname, "fixtures", "beats");
const fixture = (name) => fs.readFileSync(path.join(fixtures, `prose-align-${name}.json`), "utf8");
const raw = (name) => JSON.parse(fixture(name));
const decoded = (name, edit = null) => {
  const body = raw(name);
  edit?.(body);
  return H.alignSheetDecodeReport(JSON.stringify(body), "", 0);
};
const settle = () => new Promise((resolve) => setImmediate(resolve));

async function idle(modal) {
  for (let i = 0; i < 200; i++) {
    if (!modal.previewFlight && !modal.busyWrite) return;
    await settle();
  }
  throw new Error("align sheet did not settle");
}

// The bound album and its post, with a bob that can align.
const capable = (prose, album, report) => {
  report.capabilities.push("prose_align_v1");
  prose.align = { pending: 4, order_drift: false };
  prose.unmatched_headings = [];
};

// A plugin whose bob answers `prose align` from `answer(args, calls)`.
function makeAlign({ answer = null, live = false, edit = capable } = {}) {
  const harness = live ? makeLiveBeats({ edit }) : makeBeatsPlugin({ edit });
  const { plugin, calls } = harness;
  calls.align = [];
  calls.notices = [];
  plugin.app.document = new Document();
  plugin.recordSheetDesktop = () => true;
  plugin.alignSheetNotice = (message) => { calls.notices.push(message); };
  plugin.alignSheetSpawn = async (args) => {
    calls.align.push(args);
    if (answer) return answer(args, calls);
    return decoded(args.includes("-w") ? "applied" : "preview");
  };
  plugin.alignSheetActive = true;
  plugin.alignSheetUndoByStem = new Map();
  return harness;
}

async function openSheet(harness, options = {}) {
  const result = await harness.plugin.openAlignSheet({ path: PATH, ...options });
  return { result, modal: result.modal };
}

function keyEvent(key, extra = {}) {
  return {
    key, type: "keydown", defaultPrevented: false, ctrlKey: false, altKey: false, metaKey: false, shiftKey: false,
    preventDefault() { this.defaultPrevented = true; },
    stopPropagation() {},
    ...extra,
  };
}

const press = (modal, ...keys) => { for (const key of keys) modal.alignOnKeyDown(typeof key === "string" ? keyEvent(key) : key); };
const row = (modal, id) => modal.contentEl.querySelector(`[data-align-item="${id}"]`);
const action = (modal, id) => row(modal, id)?.getAttribute("data-align-action");
const control = (modal, key) => modal.contentEl.querySelector(`[data-align-key='${key}']`);
const textOf = (node) => node?.textContent || "";
const pairs = (args, flag) => args.flatMap((value, index) => (args[index - 1] === flag ? [value] : []));

// ---- Decoding and choices ----------------------------------------------------------

test("a preview decodes into items, a token, and the pending count", () => {
  const outcome = decoded("preview");
  assert.equal(outcome.ok, true);
  const plan = outcome.report;
  assert.equal(plan.state, "plan");
  assert.match(plan.expect, /^sha256:/);
  assert.equal(plan.pending, 4);
  assert.deepEqual(plan.items.map((item) => item.id), ["h12", "h20", "p:future", "x:close"]);
  const why = plan.items[0];
  assert.deepEqual(why.heading, { line: 12, text: "2. Why now?", level: 2 });
  assert.equal(why.key, "why_now");
  assert.equal(why.description, "The timing.");
  assert.equal(plan.album.path, "z.md");
  assert.equal(plan.note.path, "post.md");
});

test("a refusal decodes as a report bob refused, not a spawn failure", () => {
  const stale = decoded("stale");
  assert.equal(stale.ok, true);
  assert.equal(stale.report.ok, false);
  assert.equal(stale.report.error.code, "align_stale");
  assert.equal(H.alignSheetDecodeReport("not json").code, "bad-json");
  assert.equal(H.alignSheetDecodeReport(JSON.stringify({ command: "prose.align", schema_version: 2 })).code, "schema-mismatch");
});

test("the structure item always sorts last", () => {
  const plan = decoded("preview", (body) => {
    body.items.unshift({ id: "s:structure", kind: "structure", action: "skip", default: "skip", actions: ["skip", "reorder"], writes: false, summary: "keep the order" });
  }).report;
  assert.equal(plan.items.at(-1).id, "s:structure");
});

test("argv carries only changed rows, edited descriptions, and Enter's token", () => {
  const plan = decoded("preview").report;
  const choices = H.alignSheetChoices(plan);
  assert.deepEqual(H.alignSheetOverrides(plan, choices), { actions: [], describe: [] });
  H.alignSheetChoose(plan, choices, "h12", "skip");
  choices.described.set("h20", "Who gets in.");
  const overrides = H.alignSheetOverrides(plan, choices);
  assert.deepEqual(overrides, { actions: [["h12", "skip"]], describe: [["h20", "Who gets in."]] });
  assert.deepEqual(H.alignSheetArgs("post.md", { ...overrides, expect: plan.expect, write: true }), [
    "prose", "align", "post.md", "-f", "json", "-a", "h12=skip", "-d", "h20=Who gets in.", "-e", plan.expect, "-w",
  ]);
});

test("Space walks the plain actions; matching a choice is the picker's", () => {
  const plan = decoded("preview").report;
  const [h12, , pair, exception] = plan.items;
  assert.equal(H.alignSheetNextAction(h12, "add", 1), "skip");
  assert.equal(H.alignSheetNextAction(h12, "skip", 1), "add");
  assert.equal(H.alignSheetNextAction(h12, "map:c:future", 1), "add");
  assert.equal(H.alignSheetNextAction(pair, "relabel", 1), "map");
  assert.equal(H.alignSheetNextAction(pair, "relabel", -1), "split");
  assert.equal(H.alignSheetSkipAction(h12), "skip");
  assert.equal(H.alignSheetSkipAction(exception), "leave");
  assert.equal(H.alignSheetSkipAction(pair), null, "a rename pair always writes");
});

test("matching a heading to a choice frees the row that claimed it", () => {
  const plan = decoded("preview").report;
  const choices = H.alignSheetChoices(plan);
  const rows = H.alignSheetMatchChoices(plan, choices, "h20");
  assert.deepEqual(rows.map((choice) => choice.action), ["map:c:future", "relabel:c:future"]);
  assert.equal(rows[0].taken.id, "p:future", "the rename pair claims future by default");
  H.alignSheetChoose(plan, choices, "h20", "map:c:future");
  assert.equal(choices.chosen.get("h20"), "map:c:future");
  assert.equal(choices.chosen.get("p:future"), "split", "the pair keeps its choice and adds its heading");
  assert.equal(H.alignSheetPending(plan, choices), 4);
});

// ---- Opening -------------------------------------------------------------------------

test("Align outline registers, and refuses an unbound note or an old bob", async () => {
  reset();
  const harness = makeAlign();
  harness.plugin.setupAlignSheet();
  assert.equal(harness.calls.commands.at(-1).id, "align-outline");
  assert.equal(harness.calls.commands.at(-1).name, "Align outline");
  harness.plugin.alignSheetActive = true;
  assert.deepEqual(await harness.plugin.openAlignSheet({ path: "plain.md" }), { ok: false, reason: "unbound" });
  const old = makeAlign({ edit: null });
  assert.deepEqual(await old.plugin.openAlignSheet({ path: PATH }), { ok: false, reason: "capability" });
  assert.match(old.calls.notices[0], /newer bob/);
  assert.equal(old.calls.align.length, 0, "an old bob is never asked");
});

test("a post that agrees with its album opens no sheet", async () => {
  reset();
  const harness = makeAlign({ answer: () => decoded("after") });
  const { result } = await openSheet(harness);
  assert.equal(result.agreed, true);
  assert.equal(result.modal, undefined);
  assert.equal(harness.plugin.alignSheetModal ?? null, null);
  assert.deepEqual(harness.calls.notices, [H.ALIGN_SHEET_AGREE_NOTICE]);
});

test("opening saves the post first, then previews it", async () => {
  reset();
  const harness = makeAlign({
    answer: (args, calls) => {
      assert.equal(calls.saved, 1, "the post is saved before bob reads it");
      return decoded("preview");
    },
  });
  const { result, modal } = await openSheet(harness);
  assert.equal(result.ok, true);
  assert.deepEqual(harness.calls.align[0], ["prose", "align", "post.md", "-f", "json"]);
  assert.equal(action(modal, "h12"), "add");
  assert.equal(row(modal, "h12").getAttribute("data-focused"), "true");
  assert.match(textOf(modal.contentEl.querySelector(".bob-align-sheet-status")), /4 changes to write/);
});

test("the album note and its records open the same sheet", async () => {
  reset();
  const harness = makeAlign();
  const fromAlbum = await harness.plugin.openAlignSheet({ path: "z.md" });
  assert.equal(fromAlbum.kind, "album");
  assert.equal(harness.calls.align[0][2], "post.md", "bob is asked about the post");
});

// ---- Keys ----------------------------------------------------------------------------

test("j/k move, Space and x change a row, and every change previews again", async () => {
  reset();
  const harness = makeAlign({ answer: (args) => decoded(args.includes("-a") ? "preview" : "preview", (body) => {
    for (const [id, chosen] of pairs(args, "-a").map((pair) => pair.split("="))) {
      const item = body.items.find((entry) => entry.id === id);
      item.action = chosen;
      item.writes = chosen !== "skip" && chosen !== "leave";
    }
    body.pending = body.items.filter((item) => item.writes).length;
  }) });
  const { modal } = await openSheet(harness);
  press(modal, "j");
  assert.equal(modal.focused, "h20");
  press(modal, "k", "k");
  assert.equal(modal.focused, "x:close", "k wraps");
  press(modal, "x");
  assert.equal(action(modal, "x:close"), "leave");
  await idle(modal);
  assert.deepEqual(pairs(harness.calls.align.at(-1), "-a"), ["x:close=leave"]);
  press(modal, "j", " ");
  assert.equal(action(modal, "h12"), "skip");
  await idle(modal);
  assert.deepEqual(pairs(harness.calls.align.at(-1), "-a"), ["h12=skip", "x:close=leave"]);
  assert.match(textOf(modal.contentEl.querySelector(".bob-align-sheet-status")), /2 changes to write/);
  press(modal, keyEvent("Tab", { shiftKey: true }));
  assert.equal(action(modal, "h12"), "add");
});

test("d describes the section a heading adds", async () => {
  reset();
  const harness = makeAlign();
  const { modal } = await openSheet(harness);
  press(modal, "j", "d");
  assert.equal(modal.layer, "describe");
  const input = modal.contentEl.querySelector("[data-align-input='describe']");
  assert.equal(input.value, "");
  input.value = "  Who gets in.  ";
  press(modal, "Enter");
  assert.equal(modal.layer, null);
  await idle(modal);
  assert.deepEqual(pairs(harness.calls.align.at(-1), "-d"), ["h20=Who gets in."]);
  assert.match(textOf(row(modal, "h20")), /description: Who gets in\./);
});

test("m opens the match picker, and Enter picks", async () => {
  reset();
  const harness = makeAlign();
  const { modal } = await openSheet(harness);
  press(modal, "j", "m");
  assert.equal(modal.layer, "match");
  assert.equal(modal.picker.rows.length, 2);
  press(modal, "j", "Enter");
  assert.equal(modal.layer, null);
  assert.equal(modal.alignChoices.chosen.get("h20"), "relabel:c:future");
  assert.equal(modal.alignChoices.chosen.get("p:future"), "split");
  await idle(modal);
  assert.deepEqual(pairs(harness.calls.align.at(-1), "-a"), ["h20=relabel:c:future", "p:future=split"]);
});

test("Esc, q, and Ctrl+[ back out of a layer, then close", async () => {
  reset();
  for (const close of [keyEvent("Escape"), keyEvent("q"), keyEvent("[", { ctrlKey: true, code: "BracketLeft" })]) {
    const harness = makeAlign();
    const { modal } = await openSheet(harness);
    press(modal, "?");
    assert.equal(modal.layer, "help");
    press(modal, close);
    assert.equal(modal.layer, null);
    assert.equal(modal.closed, false);
    press(modal, { ...close });
    assert.equal(modal.closed, true);
    assert.equal(harness.plugin.alignSheetModal, null);
  }
});

// ---- Writing and Undo ---------------------------------------------------------------

test("Enter writes the previewed plan, and u replays its inverse_ops", async () => {
  reset();
  let written = false;
  const harness = makeAlign({
    live: true,
    answer: (args) => {
      if (args.includes("-w")) { written = true; return decoded("applied"); }
      return decoded(written ? "after" : "preview");
    },
  });
  const updates = [];
  harness.plugin.albumSpawnUpdate = async (stem, text) => {
    updates.push({ stem, ...JSON.parse(text) });
    return { ok: true, report: { ok: true, dry_run: false, changed: true, error: null } };
  };
  const { modal } = await openSheet(harness);
  const token = modal.alignPlan.expect;
  press(modal, "Enter");
  await idle(modal);
  const write = harness.calls.align.find((args) => args.includes("-w"));
  assert.deepEqual(write, ["prose", "align", "post.md", "-f", "json", "-e", token, "-w"]);
  assert.match(textOf(modal.contentEl.querySelector(".bob-align-sheet-notice")), /Wrote 4 changes to Zettel/);
  assert.equal(modal.alignPlan.items.length, 0, "the fresh preview agrees");
  assert.match(textOf(modal.contentEl.querySelector(".bob-align-sheet-empty")), /agree/);
  const applied = raw("applied").update;
  assert.deepEqual(harness.plugin.albumSchemaLastUndo("z").inverseOps, applied.inverse_ops, "the Schema Card can undo it too");
  assert.ok(harness.calls.reports >= 1, "the write refreshed the album report");
  press(modal, "u");
  await idle(modal);
  assert.equal(updates.length, 1);
  assert.equal(updates[0].stem, "z");
  assert.equal(updates[0].expect, applied.after_fingerprint);
  assert.deepEqual(updates[0].ops, applied.inverse_ops);
  assert.match(textOf(modal.contentEl.querySelector(".bob-align-sheet-notice")), /Undone/);
  assert.equal(modal.undo, null);
  assert.equal(control(modal, "footer:undo").disabled, true);
});

test("a stale write says so and leaves a fresh plan to apply", async () => {
  reset();
  let writes = 0;
  const harness = makeAlign({
    live: true,
    answer: (args) => {
      if (args.includes("-w")) { writes += 1; return decoded(writes === 1 ? "stale" : "applied"); }
      return decoded("preview", (body) => { body.expect = `sha256:fresh${writes}`; });
    },
  });
  const { modal } = await openSheet(harness);
  press(modal, "Enter");
  await idle(modal);
  const refusal = modal.contentEl.querySelector(".bob-align-sheet-refusal");
  assert.equal(refusal.getAttribute("data-align-refusal"), "align_stale");
  assert.match(textOf(refusal), /changed since this preview/);
  assert.equal(modal.alignPlan.expect, "sha256:fresh1");
  press(modal, "Enter");
  await idle(modal);
  const second = harness.calls.align.filter((args) => args.includes("-w"))[1];
  assert.equal(pairs(second, "-e")[0], "sha256:fresh1", "Enter applies the fresh plan's token");
});

test("a plan bob refuses to preview can't be applied until it changes", async () => {
  reset();
  const harness = makeAlign({ answer: (args) => decoded(args.includes("-a") ? "override" : "preview") });
  const { modal } = await openSheet(harness);
  press(modal, " ");
  await idle(modal);
  assert.equal(modal.refusal.code, "align_action_conflict");
  const before = harness.calls.align.length;
  press(modal, "Enter");
  await idle(modal);
  assert.equal(harness.calls.align.length, before, "no write");
});

test("a reorder waits behind a confirm line that names the pages that move", async () => {
  reset();
  const structure = (body, args) => {
    const chosen = pairs(args, "-a").includes("s:structure=reorder") ? "reorder" : "skip";
    body.items.push({ id: "s:structure", kind: "structure", action: chosen, default: "skip", actions: ["skip", "reorder"], writes: chosen === "reorder", summary: "keep the album's order" });
    if (chosen === "reorder") {
      body.update.tracks = [{ field: "section", choices: [], moves: [{ key: "memory", from: "z/tracks/section/parts/memory.md", to: "z/tracks/section/memory.md" }], rewrites: [] }];
    }
  };
  const harness = makeAlign({ answer: (args) => decoded(args.includes("-w") ? "applied" : "preview", (body) => structure(body, args)) });
  const { modal } = await openSheet(harness);
  assert.equal(modal.alignPlan.items.at(-1).id, "s:structure");
  press(modal, "k", " ");
  await idle(modal);
  press(modal, "Enter");
  await idle(modal);
  assert.equal(modal.layer, "confirm");
  assert.match(textOf(modal.contentEl.querySelector(".bob-align-sheet-confirm")), /1 track page moves/);
  assert.match(textOf(modal.contentEl.querySelector(".bob-align-sheet-confirm")), /parts\/memory\.md → z\/tracks\/section\/memory\.md/);
  assert.equal(harness.calls.align.some((args) => args.includes("-w")), false);
  press(modal, "Enter");
  await idle(modal);
  const write = harness.calls.align.find((args) => args.includes("-w"));
  assert.ok(pairs(write, "-a").includes("s:structure=reorder"));
});

// ---- The chips -----------------------------------------------------------------------

test("the Outline header shows ⇄ Align N after the album link, only when N > 0", () => {
  reset();
  const doc = new Document();
  const calls = [];
  const chip = H.proseOutlineAlignChipEl(doc, { pending: 3, onAlign: () => calls.push("align") });
  assert.equal(textOf(chip), "⇄ Align 3");
  assert.equal(chip.getAttribute("type"), "button");
  let toggled = false;
  const head = doc.createElement("div");
  head.addEventListener("click", () => { toggled = true; });
  head.appendChild(chip);
  chip.click();
  assert.deepEqual(calls, ["align"]);
  assert.equal(toggled, false, "a click never toggles the cabinet head");
  assert.equal(H.proseOutlineAlignChipEl(doc, { pending: 0, onAlign() {} }), null);
  assert.equal(textOf(H.proseOutlineAlignChipEl(doc, { pending: 0, always: true, onAlign() {} })), "⇄ Align");
});

test("a merged Prose Card puts the chip in the Outline head's trail", () => {
  reset();
  const harness = makeAlign({ edit: (prose, album, report) => { capable(prose, album, report); prose.align.pending = 2; } });
  const doc = new Document();
  const options = harness.plugin.proseNoteCardOpenOptions(PATH, null, "editor");
  assert.equal(options.merged?.pending, 2);
  const card = H.proseNoteCardBuildEl(doc, { kind: "prose", path: PATH, title: { text: "Post" } }, options);
  const trail = card.querySelector(".bob-cabinet-trail");
  const kids = trail.children.map((node) => node.getAttribute("class") || "");
  const link = kids.findIndex((name) => name.includes("bob-cabinet-album-link"));
  const chip = kids.findIndex((name) => name.includes("bob-outline-align-chip"));
  assert.ok(link >= 0 && chip === link + 1, `album link, then the chip: ${kids.join(" | ")}`);
  assert.equal(textOf(trail.children[chip]), "⇄ Align 2");
});

test("the Album Card strip offers Align when bob can align", () => {
  reset();
  const doc = new Document();
  const calls = [];
  const prose = { ready: true, note: "post.md", title: "Why I Built It", placed: 1, active: 2, alignPending: 0 };
  const strip = H.proseAlbumStripEl(doc, prose, { openPath() {}, alignOutline: () => calls.push("align") });
  const chip = strip.querySelector("[data-align-chip]");
  assert.equal(textOf(chip), "⇄ Align");
  chip.click();
  assert.deepEqual(calls, ["align"]);
  const pending = H.proseAlbumStripEl(doc, { ...prose, alignPending: 4 }, { openPath() {}, alignOutline() {} });
  assert.equal(textOf(pending.querySelector("[data-align-chip]")), "⇄ Align 4");
  const old = H.proseAlbumStripEl(doc, { ...prose, alignPending: null }, { openPath() {}, alignOutline() {} });
  assert.equal(old.querySelector("[data-align-chip]"), null, "an older bob shows no Align");
});

test("the Album Card's prose model counts Align items only with prose_align_v1", () => {
  const entry = { path: "z.md", prose: { state: "ready", note: "post.md", note_title: "Post", counts: { placed: 0, active: 1 }, sections: [], align: { pending: 3 } } };
  assert.equal(H.schemaProseModel(entry, { capabilities: ["prose_albums_v1", "prose_align_v1"] }).alignPending, 3);
  assert.equal(H.schemaProseModel(entry, { capabilities: ["prose_albums_v1"] }).alignPending, null);
});
