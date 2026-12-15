// Merged Outline on the Prose Card (bob-cli-y7 merged-outline): the gate, the
// live/report join and its row states, the fallback to today's layout, the
// retired Beats cabinet, the config alias, and beat rows under sections.
// scripts/fixtures/beats/album-report-align.json and outline-align.json were
// captured from bob 0.9.0 at bob-cli d68a131 (`prose_align_v1`): `bob albums
// list -f json` and `bob prose format --stdin post.md -f json` over the same
// scratch vault as album-report.json, with post-align.md as its post.md.
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { H, Document, rawRows, makeBeatsPlugin, indexedReport, applied, reset } = require("./beats-harness.cjs");

const PATH = "post.md";
const fixtures = path.join(__dirname, "fixtures", "beats");
const REPORT_TEXT = fs.readFileSync(path.join(fixtures, "album-report-align.json"), "utf8");
const OUTLINE_TEXT = fs.readFileSync(path.join(fixtures, "outline-align.json"), "utf8");
const POST = fs.readFileSync(path.join(fixtures, "post-align.md"), "utf8");

function alignReport(edit = null) {
  const report = JSON.parse(REPORT_TEXT);
  edit?.(report.albums[0].prose, report.albums[0], report);
  return H.albumIndexReport(report);
}

function snapshotOf(edit = null, extra = {}) {
  const outline = JSON.parse(OUTLINE_TEXT);
  edit?.(outline);
  return { path: PATH, generation: 1, status: "ready", outline, findings: [], refusal: null, numbering: true, ...extra };
}

// The Beats harness's plugin over the capable report and the aligned post.
function makeMerged({ edit = null, line = 0, update = null } = {}) {
  const harness = makeBeatsPlugin({ text: POST, line, update });
  harness.plugin.albumReport = alignReport(edit);
  harness.publish = (next) => {
    harness.plugin.albumReport = alignReport(next);
    for (const subscriber of harness.plugin.albumSubscribers) subscriber({ report: harness.plugin.albumReport });
  };
  return harness;
}

const modelOf = (plugin, snapshot = snapshotOf(), options = {}) => H.proseOutlineMergedModel(plugin, PATH, snapshot, options);
const shape = (model) => model.rows.map((row) => [row.kind, row.title]);
const settle = () => new Promise((resolve) => setImmediate(resolve));

function paint(harness, model, doc = new Document()) {
  const container = doc.createElement("div");
  doc.body.appendChild(container);
  H.proseOutlineMergedPaint(harness.plugin, PATH, container, model, { findings: [] });
  return { doc, container };
}

const entry = (container, key) => container.querySelector(`[data-outline-key="${key}"]`);
const control = (container, name) => container.querySelector(`[data-beats-key="${name}"]`);
const text = (node) => node?.textContent || "";

// ---- The gate ------------------------------------------------------------------

test("only a ready binding on a bob with prose_align_v1 merges", () => {
  const { plugin } = makeMerged();
  assert.equal(H.proseOutlineMergedActive(plugin, PATH), true);
  assert.ok(modelOf(plugin));
  const old = { albumReport: indexedReport() };
  assert.equal(H.proseOutlineMergedActive(old, PATH), false, "the older capture has no prose_align_v1");
  assert.equal(H.proseOutlineMergedModel(old, PATH, snapshotOf()), null);
  const unbound = makeMerged({ edit: (_prose, album) => { delete album.prose; } });
  assert.equal(modelOf(unbound.plugin), null);
  assert.equal(H.proseOutlineMergedModel(plugin, "plain.md", snapshotOf()), null);
  assert.equal(H.proseOutlineMergedModel({}, PATH, snapshotOf()), null);
});

test("a held binding on a capable bob says held, never zero beats", () => {
  const { plugin } = makeMerged({ edit: (_prose, album) => {
    album.prose = { note: PATH, note_title: "Why I Built It", section_field: "section", state: "held" };
  } });
  assert.equal(modelOf(plugin), null, "no merged rows for a held binding");
  const held = H.proseOutlineMergedHeld(plugin, PATH);
  assert.equal(held.text, "⚠ held");
  assert.match(held.title, /SASE Zettel/);
  assert.equal(H.proseOutlineMergedHeld(makeMerged().plugin, PATH), null, "a ready binding is not held");
  assert.equal(H.proseOutlineMergedHeld({ albumReport: indexedReport((_prose, album) => {
    album.prose = { note: PATH, note_title: "x", section_field: "section", state: "held" };
  }) }, PATH), null, "an older bob keeps today's layout exactly");
});

// ---- The join ------------------------------------------------------------------

test("rows follow the post: preamble first, every state in document order", () => {
  const model = modelOf(makeMerged().plugin);
  assert.equal(model.stale, false);
  assert.equal(model.updating, false);
  assert.deepEqual(shape(model), [
    ["preamble", "¶ Intro"],
    ["matched", "What is it?"],
    ["matched", "The Parts"],
    ["matched", "Memory"],
    ["matched", "Axe"],
    ["post-only", "A deeper look"],
    ["post-only", "Gates"],
    ["duplicate", "What is it?"],
    ["album-only", "🏁 Conclusion"],
    ["unsectioned", "No section"],
  ]);
  assert.equal(model.summary, "7 sections · 3 of 11 placed");
  assert.equal(model.pending, 1, "Align's pending count rides along for its chip");
});

test("each row carries bob's counts, the live words, and its Align default", () => {
  const rows = new Map(modelOf(makeMerged().plugin).rows.map((row) => [row.key, row]));
  assert.deepEqual(rows.get("s:intro").counts, { placed: 0, active: 2 });
  assert.equal(rows.get("s:intro").line, 8);
  assert.deepEqual(rows.get("s:what").counts, { placed: 2, active: 2 });
  assert.equal(rows.get("s:what").number, "1.");
  assert.deepEqual(rows.get("s:parts").rollup, { placed: 1, active: 6 }, "an umbrella rolls up its subsections");
  assert.equal(rows.get("s:memory").measure, "to write");
  assert.equal(rows.get("s:memory").rollup, null);
  assert.deepEqual(rows.get("h:32").align, { action: "add", item: "h32" });
  assert.equal(rows.get("h:32").summary, "Where agents wait.");
  assert.deepEqual(rows.get("h:28").align, { action: "skip", item: "h28" });
  assert.equal(rows.get("d:38").section, null, "a duplicate heading never gets the section's beats");
  assert.equal(rows.get("s:close").skeleton, "## Conclusion");
  assert.equal(rows.get("s:close").line, null, "the end of the note");
  assert.equal(rows.get("unsectioned").counts.active, 1);
});

test("an album-only section sits before the heading it would precede", () => {
  const { plugin } = makeMerged({ edit: (prose) => {
    const axe = prose.sections.find((section) => section.value === "axe");
    const memory = prose.sections.find((section) => section.value === "memory");
    memory.heading = { state: "missing", text: null, line: null, insert_line: axe.heading.line };
  } });
  const model = modelOf(plugin, snapshotOf((outline) => {
    outline.sections = outline.sections.filter((section) => section.title !== "Memory");
  }));
  const keys = model.rows.map((row) => row.key);
  assert.ok(keys.indexOf("s:memory") === keys.indexOf("s:axe") - 1);
  const memory = model.rows.find((row) => row.key === "s:memory");
  assert.equal(memory.kind, "album-only");
  assert.equal(memory.skeleton, "### Memory", "its matched sibling's level");
  assert.equal(memory.line, 24, "it jumps to the heading it goes before");
});

test("two sections claiming one heading paint their beats once, flagged", () => {
  const { plugin } = makeMerged({ edit: (prose) => {
    const axe = prose.sections.find((section) => section.value === "axe");
    axe.heading = { state: "matched", text: "2.1 Memory", line: 16, level: 3 };
  } });
  const model = modelOf(plugin, snapshotOf((outline) => {
    outline.sections = outline.sections.filter((section) => section.title !== "Axe");
  }));
  const kinds = model.rows.map((row) => `${row.kind}:${row.key}`);
  assert.ok(kinds.includes("matched:s:memory"));
  assert.ok(kinds.includes("ambiguous:s:axe"));
  assert.equal(kinds.indexOf("ambiguous:s:axe"), kinds.indexOf("matched:s:memory") + 1);
  const stems = model.rows.flatMap((row) => row.section?.beats || []).map((beat) => beat.stem);
  assert.equal(new Set(stems).size, stems.length, "no beat is painted twice");
});

test("an unsaved rename keeps the last rows bob agreed with, marked updating", () => {
  reset();
  H.proseOutlineMergedResetForTests();
  const { plugin } = makeMerged();
  const agreed = modelOf(plugin);
  assert.equal(agreed.stale, false);
  const renamed = modelOf(plugin, snapshotOf((outline) => {
    outline.sections.find((section) => section.title === "Memory").title = "Memory webs";
  }));
  assert.equal(renamed.stale, true);
  assert.equal(renamed.updating, true);
  assert.deepEqual(shape(renamed), shape(agreed), "the last usable rows stay painted");
  assert.notEqual(renamed.signature, agreed.signature);
});

test("with nothing agreed yet, a mismatch paints the saved file's own headings", () => {
  H.proseOutlineMergedResetForTests();
  const { plugin } = makeMerged();
  const model = modelOf(plugin, snapshotOf((outline) => {
    outline.sections.push({ ...outline.sections[0], title: "Brand new", line: 45 });
  }));
  assert.equal(model.stale, true);
  assert.deepEqual(shape(model).map(([kind]) => kind),
    ["preamble", "matched", "matched", "matched", "matched", "post-only", "post-only", "album-only", "unsectioned"]);
  assert.ok(model.rows.every((row) => !row.measure || row.kind === "preamble"), "no live words to show");
});

test("before Bob Prose answers, the report alone paints, marked updating", () => {
  const { plugin } = makeMerged();
  const cold = modelOf(plugin, null, { pending: true });
  assert.equal(cold.live, false);
  assert.equal(cold.updating, true);
  assert.equal(cold.rows.find((row) => row.key === "s:memory").counts.active, 5);
  assert.equal(cold.rows.find((row) => row.key === "s:what").number, "1.");
  const absent = modelOf(plugin, null, { pending: false });
  assert.equal(absent.updating, false, "no Bob Prose is not a pending update");
  const refused = modelOf(plugin, { ...snapshotOf(), status: "refused" });
  assert.equal(refused.live, false);
});

test("a heading's words pair it, whatever its number, markup, or emoji", () => {
  const { plugin } = makeMerged();
  const model = modelOf(plugin, snapshotOf((outline) => {
    const memory = outline.sections.find((section) => section.title === "Memory");
    memory.title = "🧠 *Memory*";
    memory.number = "7.9";
  }));
  assert.equal(model.stale, false);
  assert.equal(model.rows.find((row) => row.key === "s:memory").kind, "matched");
});

// ---- Painting ------------------------------------------------------------------

test("every row state has words, not only a color", () => {
  reset();
  const harness = makeMerged();
  const { container } = paint(harness, modelOf(harness.plugin));
  const badge = (key) => text(entry(container, key).querySelector(".bob-outline-entry-badge"));
  assert.equal(badge("h:32"), "not in album");
  assert.equal(badge("s:close"), "no heading yet");
  assert.equal(badge("d:38"), "⚠ needs matching");
  assert.equal(text(entry(container, "s:close").querySelector(".bob-outline-entry-gutter")), "◌");
  assert.equal(text(entry(container, "h:32").querySelector(".bob-outline-entry-beats")), "—");
  assert.equal(text(entry(container, "s:parts").querySelector(".bob-outline-entry-beats")), "(1/6)");
  assert.equal(entry(container, "s:parts").getAttribute("data-umbrella"), "true");
  assert.equal(text(control(container, "outline:s:memory:toggle")), "1/5 ▸");
  assert.equal(text(control(container, "outline:s:what:toggle")), "2/2 ✓", "a finished section shows its tick");
  assert.equal(text(entry(container, "preamble") || entry(container, "s:intro")).includes("¶ Intro"), true);
  assert.equal(container.querySelectorAll(".bob-beat").length, 0, "opening shows a compact outline, no beats");
  assert.equal(container.querySelectorAll(".bob-outline-entry").length, 10);
});

test("the count opens a section's beats with the cabinet's own rows", () => {
  reset();
  const harness = makeMerged();
  const { container } = paint(harness, modelOf(harness.plugin));
  const toggle = control(container, "outline:s:memory:toggle");
  assert.equal(toggle.getAttribute("aria-expanded"), "false");
  toggle.click();
  const open = control(container, "outline:s:memory:toggle");
  assert.equal(open.getAttribute("aria-expanded"), "true");
  assert.equal(text(open), "1/5 ▾");
  assert.deepEqual(entry(container, "s:memory").querySelectorAll(".bob-beat").map((row) => row.getAttribute("data-beat")),
    ["webs", "audits", "decay", "rename", "stray"]);
  assert.ok(control(container, "beat:webs:placed"), "each row keeps its actions");
  control(container, "outline:s:memory:toggle").click();
  assert.equal(entry(container, "s:memory").querySelectorAll(".bob-beat").length, 0);
});

test("placing a beat under a section is the same guarded write, with Undo", async () => {
  reset();
  const harness = makeMerged();
  const { container } = paint(harness, modelOf(harness.plugin));
  control(container, "outline:s:memory:toggle").click();
  const before = H.beatsPlanForNote(harness.plugin, PATH).byStem.get("webs").fingerprint;
  control(container, "beat:webs:placed").click();
  assert.equal(container.querySelector('[data-beat="webs"]').getAttribute("data-status"), "placed");
  await settle();
  await settle();
  assert.equal(harness.calls.updates.length, 1);
  const [call] = harness.calls.updates;
  assert.deepEqual([call.type, call.stem, call.expect], ["z", "webs", before]);
  assert.deepEqual(call.ops, [{ op: "field.set", field: "status", value: "placed" }]);
  assert.ok(harness.calls.updates.every((item) => item.stem !== "post" && !JSON.stringify(item).includes("post.md")),
    "the post is never written");
  assert.equal(text(container.querySelector(".bob-beats-notice-text")), "📌 Placed “Memory webs beat one big file”");
  assert.equal(text(control(container, "notice:undo")), "Undo");
});

test("the caret's row carries the accent and says so", () => {
  reset();
  const harness = makeMerged({ line: POST.split("\n").indexOf("Gate words.") });
  const { container } = paint(harness, modelOf(harness.plugin));
  const here = container.querySelectorAll("[data-here]");
  assert.deepEqual(here.map((node) => node.getAttribute("data-outline-key")), ["h:32"]);
  assert.equal(text(here[0].querySelector(".bob-outline-entry-here")), "you're here");
  const opening = makeMerged({ line: POST.split("\n").indexOf("It started small.") });
  const painted = paint(opening, modelOf(opening.plugin));
  assert.equal(painted.container.querySelector("[data-here]").getAttribute("data-outline-key"), "s:intro");
});

test("problems sit on top, parked beats route to the sheet, findings stay last", () => {
  reset();
  const harness = makeMerged();
  const sheets = [];
  harness.plugin.openBeatsSheet = (target) => sheets.push(target);
  const doc = new Document();
  const container = doc.createElement("div");
  H.proseOutlineMergedPaint(harness.plugin, PATH, container, modelOf(harness.plugin), {
    findings: [{ severity: "info", message: "A finding", line: 3 }],
    onJumpFinding: () => {},
  });
  const root = container.querySelector(".bob-outline-merged");
  assert.equal(root.children[0].getAttribute("class"), "bob-beats-attention");
  const parked = control(container, "outline:parked");
  assert.match(text(parked), /^Parked · 🌱 2 seeds · ⏭️ 1 later · ✂️ 1 cut$/);
  parked.click();
  assert.deepEqual(sheets, [{ path: PATH }]);
  const last = container.children[container.children.length - 1];
  assert.equal(last.getAttribute("data-prose-findings"), "true");
});

test("a row jumps by heading words in the live buffer", () => {
  const lines = POST.split("\n");
  const rows = new Map(modelOf(makeMerged().plugin).rows.map((row) => [row.key, row]));
  assert.equal(H.proseOutlineMergedJumpLine(rows.get("s:what"), lines), lines.indexOf("## 1. What is it?"));
  assert.equal(H.proseOutlineMergedJumpLine(rows.get("d:38"), lines), lines.indexOf("## 3. What is it?"));
  assert.equal(H.proseOutlineMergedJumpLine(rows.get("s:intro"), lines), lines.indexOf("It started small."));
  assert.equal(H.proseOutlineMergedJumpLine(rows.get("s:close"), lines), lines.length - 1, "album-only at the end");
  const moved = ["", "", ...lines];
  assert.equal(H.proseOutlineMergedJumpLine(rows.get("s:axe"), moved), moved.indexOf("### 2.2 Axe"));
});

test("Copy heading copies the album-only section's skeleton", async () => {
  reset();
  const harness = makeMerged();
  const copied = [];
  const previous = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", {
    value: { clipboard: { writeText: async (value) => { copied.push(value); } } }, configurable: true,
  });
  try {
    const { container } = paint(harness, modelOf(harness.plugin));
    control(container, "outline:s:close:copy").click();
    await settle();
    assert.deepEqual(copied, ["## Conclusion"]);
    assert.equal(text(container.querySelector(".bob-beats-notice-text")), "Copied “## Conclusion”");
  } finally {
    if (previous) Object.defineProperty(globalThis, "navigator", previous);
    else delete globalThis.navigator;
  }
});

// ---- The card ------------------------------------------------------------------

const proseModel = () => H.proseNoteCardModel({ path: PATH, frontmatter: { type: "[[prose]]", title: "Why I Built It" } });

test("the closed header names sections, progress, the album, and problems", () => {
  const { plugin } = makeMerged();
  const merged = modelOf(plugin);
  const card = H.proseNoteCardBuildEl(new Document(), proseModel(), {
    merged, album: H.proseAlbumLinkModel(merged.plan), onOpenAlbum: () => {},
  });
  const head = card.querySelector(".bob-cabinet-head");
  assert.equal(text(head.querySelector(".bob-cabinet-summary")), "7 sections · 3 of 11 placed");
  assert.ok(head.querySelector(".bob-cabinet-trail").querySelector(".bob-cabinet-album-link"));
  assert.match(text(head), /to fix/);
  assert.equal(head.querySelector("[data-outline-stamp]"), null);
  const updating = H.proseNoteCardBuildEl(new Document(), proseModel(), { merged: { ...merged, updating: true } });
  assert.equal(updating.querySelector("[data-outline-stamp]").getAttribute("data-outline-stamp"), "updating");
  const held = H.proseNoteCardBuildEl(new Document(), proseModel(), { held: { text: "⚠ held", title: "why" } });
  assert.equal(text(held.querySelector("[data-outline-stamp]")), "⚠ held");
  assert.equal(held.querySelector(".bob-cabinet-summary"), null, "a held note keeps the plain outline");
});

test("without the capability the card is exactly today's", () => {
  const dump = (node) => (node.nodeType === 3 ? node.nodeValue
    : `<${node.tagName} ${[...node.attributes].map(([name, value]) => `${name}=${value.replace(/\d+/g, "#")}`).join(" ")}>${node.children.map(dump).join("")}`);
  const build = (options) => dump(H.proseNoteCardBuildEl(new Document(), proseModel(), options));
  assert.equal(build({ merged: null, held: null }), build({}));
});

test("the snapshot painter hands an open merged Outline to the merged rows", () => {
  reset();
  const harness = makeMerged();
  const merged = modelOf(harness.plugin);
  const doc = new Document();
  const card = H.proseNoteCardBuildEl(doc, proseModel(), { merged, expanded: true });
  doc.body.appendChild(card);
  const calls = [];
  H.proseNoteCardPaintSnapshot(card, snapshotOf(), {
    expanded: true,
    paintMerged: (outline, findings) => { calls.push(findings); return H.proseOutlineMergedPaint(harness.plugin, PATH, outline, merged, { findings }); },
  });
  assert.equal(calls.length, 1);
  const outline = card.querySelector("[data-prose-outline]");
  assert.equal(outline.getAttribute("data-outline-merged"), "true");
  assert.equal(outline.querySelectorAll(".bob-outline-entry").length, 10);
  assert.ok(card.querySelector("[data-prose-measures]").textContent.includes("7 sections"), "measures still paint");
  H.proseNoteCardPaintSnapshot(card, null, { expanded: true, pending: true, paintMerged: () => true });
  assert.equal(outline.getAttribute("data-state"), "ready", "a pending snapshot still paints merged rows");
});

test("the host builds merged options, signs them, and paints through them", () => {
  reset();
  H.proseOutlineMergedResetForTests();
  const harness = makeMerged();
  const { plugin } = harness;
  const snapshot = snapshotOf();
  plugin.proseNoteCardEnsureApiSubscription = () => ({ version: 1 });
  plugin.proseNoteCardSnapshot = () => snapshot;
  plugin.proseNoteCardSetExpanded(PATH, true);
  const options = plugin.proseNoteCardOpenOptions(PATH, proseModel(), "reading");
  assert.equal(options.merged.summary, "7 sections · 3 of 11 placed");
  assert.equal(options.held, null);
  const sign = (merged) => plugin.proseNoteCardSignature(proseModel(), {}, { ...options, merged });
  assert.notEqual(sign(options.merged), sign({ ...options.merged, signature: "other" }));
  const card = plugin.proseNoteCardBuildMounted(proseModel(), options, new Document(), null);
  assert.equal(card.querySelectorAll(".bob-outline-entry").length, 10);
  plugin.albumReport = indexedReport();
  const before = plugin.proseNoteCardOpenOptions(PATH, proseModel(), "reading");
  assert.equal(before.merged, null, "an older bob keeps today's layout");
  assert.equal(before.held, null);
});

// ---- The cabinet stack and config ---------------------------------------------

test("a merged card retires the Beats cabinet and Outline keeps rung 1", () => {
  reset();
  const merged = makeMerged();
  assert.equal(H.cabinetBeatsApplies(merged.plugin, { species: "prose", path: PATH }), null);
  const today = makeBeatsPlugin();
  assert.ok(H.cabinetBeatsApplies(today.plugin, { species: "prose", path: PATH }), "an older bob keeps Beats");
  const numbers = (kinds) => Object.fromEntries(H.propertyCardCabinetNumbering(kinds).map((item) => [item.kind, item.number]));
  assert.deepEqual(numbers(["outline", "snapshots", "prose"]), { prose: 3, snapshots: 2, outline: 1 });
  assert.deepEqual(numbers(["outline", "prose"]), { prose: 2, outline: 1 });
  const plan = { path: PATH, properties: { open: false }, rungSource: "cabinets", rungs: [
    { kind: "outline", number: 1, noun: "Outline", open: false },
    { kind: "snapshots", number: 2, noun: "Snapshots", open: false },
  ] };
  assert.equal(H.propertyCardCabinetLadderPlan(plan, null).kind, "outline", "-- opens Outline first");
});

test("with no Outline rule of its own, a Beats rule opens the merged Outline", () => {
  const options = (cabinets) => ({
    Platform: { isDesktopApp: true },
    configPath: `/tmp/merged-defaults/${JSON.stringify(cabinets).length}.yml`,
    parseYaml: () => ({ cabinets }),
    fsModule: { statSync: () => ({ mtimeMs: 1, size: 1 }), readFileSync: () => "x", existsSync: () => true },
  });
  const plan = modelOf(makeMerged().plugin).plan;
  const opens = (cabinets) => {
    H.resetPropertyCardCabinetDefaultsCache();
    try { return H.proseOutlineMergedDefaultOpen(plan, options(cabinets)); }
    finally { H.resetPropertyCardCabinetDefaultsCache(); }
  };
  assert.equal(opens({ prose: { beats: "open" } }), true);
  assert.equal(opens({ all: { beats: "open" } }), true);
  assert.equal(opens({ prose: { beats: "open", outline: "closed" } }), false, "Outline's own rule wins");
  assert.equal(opens({ all: { outline: "closed" }, prose: { beats: "open" } }), false);
  assert.equal(opens({ prose: { beats: { open_up_to: 20 } } }), true, "11 beats is up to 20");
  assert.equal(opens({ prose: { beats: { open_up_to: 5 } } }), false);
  assert.equal(opens({ prose: { outline: "open" } }), true);
  assert.equal(opens({}), false);
  H.resetPropertyCardCabinetDefaultsCache();
  const quiet = options({ prose: { beats: "open" } });
  assert.deepEqual(H.loadPropertyCardCabinetDefaults(quiet).warnings || [], [], "the Beats key is still valid");
  assert.equal(H.propertyCardCabinetConfiguredOwnRule("prose", "outline", quiet), null);
  H.resetPropertyCardCabinetDefaultsCache();
});

test("opening or closing Outline folds every section back to one line", () => {
  reset();
  const harness = makeMerged();
  const model = modelOf(harness.plugin);
  const { container } = paint(harness, model);
  control(container, "outline:s:memory:toggle").click();
  assert.equal(H.cabinetBeatsState(PATH).outlineExpanded.has("memory"), true);
  harness.plugin.scheduleProseNoteCardRefresh = () => {};
  harness.plugin.proseNoteCardSetExpanded(PATH, false);
  harness.plugin.proseNoteCardSetExpanded(PATH, true);
  assert.equal(H.cabinetBeatsState(PATH).outlineExpanded.size, 0);
});

test("the pill falls back to opening the merged Outline", () => {
  const { plugin } = makeMerged();
  const opened = [];
  plugin.proseNoteCardSetExpanded = (target, open) => { opened.push([target, open]); return true; };
  plugin.openBeatsSheet = undefined;
  assert.equal(H.cabinetBeatsOpen(plugin, PATH, null), true);
  assert.deepEqual(opened, [[PATH, true]]);
});

test("a heading jump pairs by bob's words, so a number in the title stays", () => {
  assert.equal(H.proseNoteCardHeadingMatches("## 3 Things", "3 Things"), true);
  assert.equal(H.proseNoteCardHeadingMatches("### 2.1 🧠 *Memory*", "Memory"), true);
  assert.equal(H.proseNoteCardHeadingMatches("## 2. The Parts", "Parts"), false);
  assert.equal(H.proseNoteCardHeadingMatches("Plain text", "Plain text"), false);
});

test("the captured reports are what the merge expects", () => {
  const prose = JSON.parse(REPORT_TEXT).albums[0].prose;
  assert.equal(prose.state, "ready");
  assert.equal(rawRows(prose).length, 15);
  assert.ok(JSON.parse(REPORT_TEXT).capabilities.includes("prose_align_v1"));
  assert.deepEqual(prose.align, { order_drift: false, pending: 1 });
  assert.equal(JSON.parse(OUTLINE_TEXT).sections.length, 7);
});
