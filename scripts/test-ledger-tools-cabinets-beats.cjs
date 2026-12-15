// Beats cabinet and album pill on the Prose Card: the plan model over a real
// bob report, paint keys, numbering, the caret's section, rows, guarded
// status gestures, and unbound notes staying as they were.
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const {
  H, POST, Document, rawReport, indexedReport, rawRows, makeBeatsPlugin, makeLiveBeats, applied, refused, reset,
} = require("./beats-harness.cjs");

const PATH = "post.md";
const planFor = (edit) => H.beatsPlanForNote({ albumReport: indexedReport(edit) }, PATH);

function mountBody(harness, doc = new Document()) {
  const container = doc.createElement("div");
  doc.body.appendChild(container);
  H.cabinetBeatsBuildBody(harness.plugin, { path: PATH, container, doc });
  return { doc, container };
}

const row = (container, stem) => container.querySelector(`[data-beat="${stem}"]`);
const key = (container, name) => container.querySelector(`[data-beats-key="${name}"]`);
const openSections = (container) => container.querySelectorAll("[data-beats-section]")
  .filter((node) => node.querySelector(".bob-beats-section-toggle")?.getAttribute("aria-expanded") === "true")
  .map((node) => node.getAttribute("data-beats-section"));
const deferred = () => {
  const result = {};
  result.promise = new Promise((resolve) => { result.resolve = resolve; });
  return result;
};
const settle = () => new Promise((resolve) => setImmediate(resolve));

// ---- Model -----------------------------------------------------------------

test("a bound note finds its plan, in bob's order, with bob's counts", () => {
  const plan = planFor();
  assert.equal(plan.note, PATH);
  assert.deepEqual(plan.album, { stem: "z", path: "z.md", title: "SASE Zettel" });
  assert.equal(H.beatsProgressText(plan), "3 of 11 placed");
  assert.deepEqual(plan.sections.map((section) => [section.name, section.depth, section.placed, section.active, section.finished]), [
    ["🪝 Intro", 0, 0, 2, false],
    ["1. What is it?", 0, 2, 2, true],
    ["2. The Parts", 0, 0, 0, false],
    ["2.1 Memory", 1, 1, 5, false],
    ["2.2 Axe", 1, 0, 1, false],
    ["🏁 Conclusion", 0, 0, 0, false],
  ]);
  assert.deepEqual(plan.sections[3].beats.map((beat) => `${beat.nested ? "> " : ""}${beat.stem}`),
    ["webs", "> audits", "> decay", "rename", "stray"], "folds follow their anchor; a stray fold comes last");
  assert.deepEqual(plan.unsectioned.map((beat) => beat.stem), ["homeless"]);
});

test("leads and cues read as plain text", () => {
  const beats = new Map(planFor().sections.flatMap((section) => section.beats).map((beat) => [beat.stem, beat]));
  assert.equal(beats.get("hook").lead, "Most agent tools throw away what the agent learned; sase keeps it.");
  assert.equal(H.beatsText("see [[z/webs|the webs]] and [a post](https://x.test) at **once**"), "see the webs and a post at once");
  assert.equal(H.beatsText(null), "");
});

test("no capability, a held binding, and no binding all give no plan", () => {
  assert.equal(planFor((_prose, _album, report) => {
    report.capabilities = report.capabilities.filter((name) => name !== "prose_albums_v1");
  }), null);
  assert.equal(planFor((_prose, album) => {
    album.prose = { note: PATH, note_title: "x", section_field: "section", state: "held" };
  }), null);
  assert.equal(planFor((_prose, album) => { delete album.prose; }), null);
  assert.equal(H.beatsPlanForNote({ albumReport: indexedReport() }, "plain.md"), null);
  assert.equal(H.beatsPlanForNote({}, PATH), null);
  assert.equal(H.beatsPlanForNote(null, PATH), null);
});

test("a malformed prose object fails open: no plan, and the report still indexes", () => {
  const broken = {
    "a string": (_prose, album) => { album.prose = "nope"; },
    "a list": (_prose, album) => { album.prose = []; },
    "no counts": (prose) => { delete prose.counts; },
    "text counts": (prose) => { prose.counts.placed = "5"; },
    "sections not a list": (prose) => { prose.sections = {}; },
    "a section without a heading": (prose) => { delete prose.sections[0].heading; },
    "a row without a title": (prose) => { delete prose.sections[0].anchors[0].title; },
    "folds missing": (prose) => { delete prose.sections[0].anchors[0].folds; },
    "a parked group missing": (prose) => { delete prose.parked.later; },
    "a numeric cue": (prose) => { prose.sections[0].anchors[0].folds[0].cue = 3; },
    "attention not a list": (prose) => { prose.attention = null; },
  };
  for (const [name, edit] of Object.entries(broken)) {
    const report = indexedReport(edit);
    assert.equal(report.albumsByStem.get("z").title, "SASE Zettel", `${name}: the album is still usable`);
    const plugin = { albumReport: report };
    assert.equal(H.beatsPlanForNote(plugin, PATH), null, `${name}: no plan`);
    assert.equal(H.cabinetBeatsApplies(plugin, { species: "prose", path: PATH }), null, `${name}: no cabinet`);
    assert.equal(H.cabinetBeatsPaintKey(plugin, PATH), "", `${name}: no paint key`);
  }
});

test("unknown keys, statuses, and roles are accepted", () => {
  const plan = planFor((prose) => {
    prose.future = { anything: 1 };
    prose.sections[0].anchors[0].extra = true;
    prose.sections[0].anchors[0].status = "polishing";
    prose.sections[0].anchors[0].role = "aside";
  });
  assert.equal(plan.byStem.get("hook").status, "polishing");
  assert.equal(plan.byStem.get("hook").role, null);
});

// ---- Headings and the caret -------------------------------------------------

test("the caret's section follows the nearest heading", () => {
  const plan = planFor();
  const at = (text, needle) => H.beatsCaretSection(plan, text, text.split("\n").findIndex((line) => line === needle));
  assert.equal(at(POST, "It started small."), "intro");
  assert.equal(at(POST, "Some words."), "what");
  assert.equal(at(POST, "## 2. The Parts"), "parts");
  assert.equal(at(POST, "TODO"), "memory");
  assert.equal(at(POST, "## 2.2 Axe"), "memory", "a heading inside a code fence is not a heading");
  assert.equal(at(POST, "Axe words."), "axe");
});

test("an unsaved edit above a section does not lose it", () => {
  const plan = planFor();
  const moved = POST.replace("It started small.", "It started small.\n\nThen it grew.\n\nAnd grew.")
    .replace("## 1. What is it?", "## 3. What is it");
  const lines = moved.split("\n");
  assert.equal(H.beatsCaretSection(plan, moved, lines.indexOf("Some words.")), "what", "renumbered and moved");
  const section = plan.sections.find((item) => item.value === "what");
  assert.equal(H.beatsSectionLine(section, H.beatsBufferHeadings(lines), lines.length), lines.indexOf("## 3. What is it"));
});

test("an unlisted subheading belongs to its parent, an unlisted top heading to nothing", () => {
  const plan = planFor();
  const text = POST.replace("Axe words.", "Axe words.\n\n#### A detail\n\nDeep.\n\n## 9. Appendix\n\nOutside.");
  const at = (needle) => H.beatsCaretSection(plan, text, text.split("\n").indexOf(needle));
  assert.equal(at("Deep."), "axe");
  assert.equal(at("Outside."), null);
});

test("a title H1 keeps the opening, and bad positions give nothing", () => {
  const plan = planFor();
  const text = POST.replace("It started small.", "# Why I Built It\n\nIt started small.");
  assert.equal(H.beatsCaretSection(plan, text, text.split("\n").indexOf("It started small.")), "intro");
  assert.equal(H.beatsCaretSection(plan, text, -1), null);
  assert.equal(H.beatsCaretSection(plan, null, 3), null);
  assert.equal(H.beatsCaretSection(null, text, 3), null);
});

// ---- Heading words ------------------------------------------------------------

test("heading words match bob's shared fixture, case for case", () => {
  // Copied unchanged from bob-cli's tests/fixtures/prose/heading_words.json.
  const fixture = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "prose", "heading_words.json"), "utf8"));
  assert.equal(fixture.version, 1);
  assert.equal(fixture.source, "tests/fixtures/prose/heading_words.json");
  assert.ok(fixture.cases.length >= 30);
  const mismatches = fixture.cases
    .filter((item) => H.beatsHeadingWords(item.input) !== item.words)
    .map((item) => `${item.name}: ${JSON.stringify(item.input)} -> ${JSON.stringify(H.beatsHeadingWords(item.input))}`);
  assert.deepEqual(mismatches, []);
});

test("heading words follow bob where JavaScript's defaults would not", () => {
  // Each expected value is what bob's heading_words returns.
  assert.equal(H.beatsHeadingWords("ΟΔΟΣ ΣΑΣ"), "οδοσ σασ", "one character at a time: no final sigma");
  assert.equal(H.beatsHeadingWords("١. Foo"), "foo", "any decimal digit numbers a section");
  assert.equal(H.beatsHeadingWords("\ufeff1. Foo"), "1 foo", "a byte-order mark is not trimmed");
  assert.equal(H.beatsHeadingWords("\u00851. Foo"), "foo", "a next-line mark is trimmed");
  assert.equal(H.beatsHeadingWords("1.\u00a0Foo"), "1 foo", "only a space or a tab ends a section number");
  assert.equal(H.beatsHeadingWords(null), "");
  assert.equal(H.beatsHeadingWords(undefined), "");
  assert.deepEqual(H.beatsStripSectionNumber("3.2 Memory"), { token: "3.2", rest: "Memory" });
  assert.deepEqual(H.beatsStripSectionNumber("4."), { token: "4.", rest: "" });
  assert.deepEqual(H.beatsStripSectionNumber("2024 plans"), { token: null, rest: "2024 plans" });
});

test("a heading keeps its section through markup, a wikilink, emoji, and a block id", () => {
  const plan = planFor();
  const text = POST.replace("## 1. What is it?", "## 3. *What* is [[it]]? ^what")
    .replace("### 2.1 Memory", "### 2.1 🧠 `Memory`");
  const lines = text.split("\n");
  const headings = H.beatsBufferHeadings(lines);
  const line = (value) => H.beatsSectionLine(plan.sections.find((item) => item.value === value), headings, lines.length);
  assert.equal(line("what"), lines.indexOf("## 3. *What* is [[it]]? ^what"));
  assert.equal(line("memory"), lines.indexOf("### 2.1 🧠 `Memory`"));
  assert.equal(H.beatsCaretSection(plan, text, lines.indexOf("Some words.")), "what");
  assert.equal(H.beatsCaretSection(plan, text, lines.indexOf("TODO")), "memory");
});

// ---- Cabinet contract --------------------------------------------------------

test("beats is a content cabinet between Prose and Chapters, closed by default", () => {
  const kind = H.PROPERTY_CARD_CABINET_KINDS.beats;
  assert.equal(H.CABINET_BEATS_KIND, "beats");
  assert.equal(kind.noun, "Beats");
  assert.equal(kind.role, "content");
  assert.ok(kind.rank > H.PROPERTY_CARD_CABINET_KINDS.prose.rank);
  assert.ok(kind.rank < H.PROPERTY_CARD_CABINET_KINDS.chapters.rank);
  assert.equal(H.propertyCardCabinetDefaultOpen("beats", { species: "prose" }), false);
});

test("numbering is the same with and without the Prose cabinet below it", () => {
  const numbers = (kinds) => Object.fromEntries(H.propertyCardCabinetNumbering(kinds).map((item) => [item.kind, item.number]));
  assert.deepEqual(numbers(["outline", "beats"]), { beats: 2, outline: 1 });
  assert.deepEqual(numbers(["outline", "prose", "beats"]), { prose: 3, beats: 2, outline: 1 });
  assert.deepEqual(numbers(["outline", "prose"]), { prose: 2, outline: 1 }, "an unbound note keeps its numbers");
});

test("cabinets.prose.beats in Bob's config opens it", () => {
  H.resetPropertyCardCabinetDefaultsCache();
  const options = {
    Platform: { isDesktopApp: true },
    configPath: "/tmp/beats-defaults/config.yml",
    parseYaml: () => ({ cabinets: { prose: { beats: "open" } } }),
    fsModule: { statSync: () => ({ mtimeMs: 1, size: 1 }), readFileSync: () => "x", existsSync: () => true },
  };
  assert.equal(H.propertyCardCabinetConfiguredOpen("prose", "beats", options), true);
  assert.equal(H.propertyCardCabinetConfiguredOpen("album", "beats", options), false);
  assert.deepEqual(H.loadPropertyCardCabinetDefaults(options).warnings || [], []);
  H.resetPropertyCardCabinetDefaultsCache();
});

test("applies paints the header, and only on the bound prose card", () => {
  const { plugin } = makeBeatsPlugin();
  const header = H.cabinetBeatsApplies(plugin, { species: "prose", path: PATH });
  assert.equal(header.summary, "3 of 11 placed");
  assert.equal(header.count, 11);
  assert.equal(header.attention.word, "to fix");
  assert.equal(header.attention.count, 2);
  assert.deepEqual(header.actions.map((action) => action.label), ["Open sheet"]);
  assert.equal(H.cabinetBeatsApplies(plugin, { species: "prose", path: "plain.md" }), null);
  assert.equal(H.cabinetBeatsApplies(plugin, { species: "area", path: PATH }), null);
  const quiet = makeBeatsPlugin({ edit: (prose) => { prose.attention = []; } });
  assert.equal(H.cabinetBeatsApplies(quiet.plugin, { species: "prose", path: PATH }).attention, null);
});

test("the header offers Open sheet only once a Beats sheet exists", () => {
  const { plugin } = makeBeatsPlugin();
  const opened = [];
  plugin.openBeatsSheet = (target) => opened.push(target);
  const { actions } = H.cabinetBeatsApplies(plugin, { species: "prose", path: PATH });
  assert.deepEqual(actions.map((action) => action.label), ["Open sheet"]);
  actions[0].onClick();
  assert.deepEqual(opened, [{ path: PATH }]);
});

test("the paint key moves with the plan and with nothing else", () => {
  const keyOf = (edit) => H.cabinetBeatsPaintKey({ albumReport: indexedReport(edit) }, PATH);
  const base = keyOf();
  assert.ok(base);
  assert.equal(keyOf(), base, "the same report gives the same key");
  assert.equal(keyOf((_prose, album) => { album.records = 99; album.last_record = "2026-12-01"; }), base);
  assert.notEqual(keyOf((prose) => { prose.sections[0].anchors[0].fingerprint = "sha256:x"; }), base);
  assert.notEqual(keyOf((prose) => { prose.attention = []; }), base);
  assert.notEqual(keyOf((_prose, album) => { album.title = "Another"; }), base);
  assert.equal(H.cabinetBeatsPaintKey({ albumReport: indexedReport() }, "plain.md"), "");
});

// ---- Rows --------------------------------------------------------------------

test("opening shows the caret's section and no other", () => {
  reset();
  const harness = makeBeatsPlugin();
  harness.setLine(POST.split("\n").indexOf("TODO"));
  const { container } = mountBody(harness);
  assert.deepEqual(openSections(container), ["memory"]);
  assert.deepEqual(container.querySelectorAll(".bob-beats-section").map((node) => node.querySelector(".bob-beats-section-name").textContent),
    ["🪝 Intro", "1. What is it?", "2. The Parts", "2.1 Memory", "2.2 Axe", "🏁 Conclusion", "No section"]);
  assert.deepEqual(container.querySelectorAll(".bob-beats-section-count").map((node) => node.textContent),
    ["0/2", "2/2", "1/5", "0/1", "1"]);
});

test("an anchor shows its claim, a fold its cue, a placed row one quiet line", () => {
  reset();
  const harness = makeBeatsPlugin({ line: POST.split("\n").indexOf("TODO") });
  const { container } = mountBody(harness);
  const webs = row(container, "webs");
  assert.equal(webs.querySelector(".bob-beat-title").textContent, "Memory webs beat one big file");
  assert.match(webs.querySelector(".bob-beat-lead").textContent, /^A roster that names every note/);
  const decay = row(container, "decay");
  assert.equal(decay.querySelector(".bob-beat-line").textContent, "Memories go stale — the correction story");
  assert.equal(decay.querySelector(".bob-beat-lead"), null);
  assert.equal(decay.getAttribute("data-nested"), "true");
  const audits = row(container, "audits");
  assert.equal(audits.getAttribute("data-settled"), "true");
  assert.equal(audits.querySelector(".bob-beat-state").textContent, "✓ placed");
  assert.deepEqual(webs.querySelectorAll("button").map((button) => button.textContent), ["📌", "⏭️", "✂️", "↗"]);
  assert.deepEqual(audits.querySelectorAll("button").map((button) => button.textContent), ["✍️", "⏭️", "✂️", "↗"]);
  for (const button of container.querySelectorAll("button")) {
    assert.ok(button.getAttribute("aria-label") || button.textContent, "every control has a name");
  }
});

test("a finished section folds to its tick and opens again on request", () => {
  reset();
  const { container } = mountBody(makeBeatsPlugin());
  const toggle = () => key(container, "section:what:toggle");
  assert.equal(toggle().textContent, "✓");
  toggle().click();
  assert.equal(toggle().getAttribute("aria-expanded"), "true");
  assert.equal(toggle().textContent, "▸");
  assert.ok(row(container, "demo"));
  toggle().click();
  assert.equal(row(container, "demo"), null);
});

test("the problems strip names each fix, and Parked is the last line", () => {
  reset();
  const { container } = mountBody(makeBeatsPlugin());
  const strip = container.querySelector(".bob-beats-attention");
  assert.equal(strip.querySelector(".bob-beats-attention-label").textContent, "⚠ Needs a fix");
  const problems = strip.querySelectorAll(".bob-beats-attention-row");
  assert.equal(problems.length, 2);
  assert.match(problems[0].textContent, /“Waits for a home”.* — Put both in one section/);
  assert.equal(problems[0].querySelector("a").getAttribute("data-href"), "z/stray.md");
  assert.equal(container.querySelector(".bob-beats-parked").textContent, "Parked · 🌱 2 seeds · ⏭️ 1 later · ✂️ 1 cut");
  assert.equal(container.querySelector(".bob-beats").children.at(-1).className, "bob-beats-parked");
});

test("a long problems list shows three, then the rest on request", () => {
  reset();
  const { container } = mountBody(makeBeatsPlugin({
    edit: (prose) => { prose.attention = Array.from({ length: 5 }, () => ({ ...prose.attention[0] })); },
  }));
  assert.equal(container.querySelectorAll(".bob-beats-attention-row").length, 3);
  assert.equal(key(container, "attention:more").textContent, "Show 2 more");
  key(container, "attention:more").click();
  assert.equal(container.querySelectorAll(".bob-beats-attention-row").length, 5);
});

test("a section name jumps to its heading in the live buffer", () => {
  reset();
  const harness = makeBeatsPlugin();
  const { container } = mountBody(harness);
  const moved = POST.replace("Some words.", "Some words.\n\nMore words.");
  harness.setText(moved);
  key(container, "section:memory:name").click();
  assert.equal(harness.calls.cursor, moved.split("\n").indexOf("### 2.1 Memory"));
  assert.deepEqual(openSections(container), ["intro"], "jumping does not open or close a section");
  assert.equal(key(container, "section:close:name"), null, "a section with no heading has nothing to jump to");
});

test("titles and Open go to the record", () => {
  reset();
  const harness = makeBeatsPlugin();
  const { container } = mountBody(harness);
  row(container, "hook").querySelector(".bob-beat-title").click();
  key(container, "beat:hook:open").click();
  assert.deepEqual(harness.calls.opened, ["z/hook.md", "z/hook.md"]);
});

test("hostile text stays text", () => {
  reset();
  const { container } = mountBody(makeBeatsPlugin({
    edit: (prose) => { prose.sections[0].anchors[0].title = "<img src=x onerror=alert(1)>"; },
  }));
  assert.equal(container.querySelector("img"), null);
  assert.equal(row(container, "hook").querySelector(".bob-beat-title").textContent, "<img src=x onerror=alert(1)>");
});

// ---- Gestures ------------------------------------------------------------------

test("placing a beat is one guarded single-record write, shown at once", async () => {
  reset();
  const gate = deferred();
  const harness = makeBeatsPlugin({ update: async (call) => { await gate.promise; return applied(call); } });
  const { container } = mountBody(harness);
  const before = H.beatsPlanForNote(harness.plugin, PATH).byStem.get("hook").fingerprint;
  key(container, "beat:hook:placed").click();
  assert.equal(row(container, "hook").getAttribute("data-status"), "placed", "the row changes before bob answers");
  assert.equal(row(container, "hook").getAttribute("data-pending"), "true");
  assert.equal(key(container, "beat:opening:placed").getAttribute("aria-disabled"), "true", "one write at a time");
  key(container, "beat:opening:placed").click();
  await settle();
  gate.resolve();
  await settle();
  await settle();
  assert.equal(harness.calls.updates.length, 1);
  const [call] = harness.calls.updates;
  assert.deepEqual([call.type, call.stem, call.expect], ["z", "hook", before]);
  assert.deepEqual(call.ops, [{ op: "field.set", field: "status", value: "placed" }]);
  assert.equal(container.querySelector(".bob-beats-notice-text").textContent, "📌 Placed “Why another tool”");
  assert.equal(row(container, "hook").getAttribute("data-status"), "placed", "it stays until the report catches up");
  harness.publish((prose) => {
    const beat = rawRows(prose).find((item) => item.stem === "hook");
    beat.status = "placed";
    beat.fingerprint = "sha256:after-hook";
  });
  mountBody(harness);
  assert.equal(H.cabinetBeatsState(PATH).overlay.size, 0);
});

test("later and cut send their own status", async () => {
  for (const status of ["later", "cut"]) {
    reset();
    const harness = makeBeatsPlugin();
    const { container } = mountBody(harness);
    key(container, `beat:hook:${status}`).click();
    await settle();
    await settle();
    assert.equal(harness.calls.updates[0].ops[0].value, status);
    assert.equal(row(container, "hook").getAttribute("data-status"), status);
  }
});

test("cutting an anchor with its folds says what happened to them, and Undo brings them all back", async () => {
  reset();
  const harness = makeLiveBeats({ line: 17 });
  const done = async () => { for (let i = 0; i < 40; i++) await settle(); };
  let same = true;
  harness.plugin.openStrandedFoldsSheet = async ({ primary, affected, plan, albumStem }) => H.recordStrandedFoldsEnvelope(
    primary, affected, new Map(affected.map((fold, at) => [fold.stem, { kind: same || at ? "same" : "anchor" }])), plan, albumStem);
  const { container } = mountBody(harness);
  const shown = () => [...H.beatsPlanForNote(harness.plugin, PATH).byStem.values()]
    .filter((beat) => ["webs", "audits", "decay"].includes(beat.stem)).map((beat) => `${beat.stem} ${beat.status}`).sort();
  const before = shown();
  key(container, "beat:webs:cut").click();
  await done();
  const notice = () => container.querySelector(".bob-beats-notice-text").textContent;
  assert.match(notice(), /^✂️ Cut “.+” · its 2 folds too$/);
  assert.deepEqual(shown(), ["audits cut", "decay cut", "webs cut"]);
  key(container, "notice:undo").click();
  await done();
  assert.equal(notice(), "Undid the beat and fold changes");
  assert.equal(Boolean(key(container, "notice:undo")), false, "one level, as for one beat");
  assert.deepEqual(shown(), before);
  assert.equal(row(container, "webs").getAttribute("data-status"), "to_write", "nothing from the cut is left on the row");

  same = false;
  key(container, "beat:webs:later").click();
  await done();
  assert.match(notice(), / · 1 of its 2 folds too$/);
});

test("a refusal puts the row back and shows bob's sentence under it", async () => {
  reset();
  const harness = makeBeatsPlugin({
    update: async (call) => refused(call, {
      code: "prose_anchor_has_folds", field: "status", hint: "park its folds too, or pick them another anchor",
      message: "“Why another tool” still has 1 active fold", affected: ["opening"],
    }),
  });
  const { container } = mountBody(harness);
  const result = await H.cabinetBeatsSetStatus(harness.plugin, PATH, H.beatsPlanForNote(harness.plugin, PATH).byStem.get("hook"), "cut");
  assert.equal(result.ok, false);
  assert.equal(result.code, "prose_anchor_has_folds");
  assert.deepEqual(result.affected, ["opening"], "the stranded-folds sheet gets bob's list");
  const hook = row(container, "hook");
  assert.equal(hook.getAttribute("data-status"), "to_write");
  assert.match(hook.querySelector(".bob-beats-refusal").textContent, /“Why another tool” still has 1 active fold/);
  assert.equal(hook.querySelector(".bob-beats-refusal").getAttribute("role"), "alert");
  assert.equal(key(container, "beat:hook:cut").getAttribute("aria-disabled"), null);
  assert.equal(container.querySelector(".bob-beats-notice"), null);
});

test("a record changed elsewhere refuses the write and asks for a fresh plan", async () => {
  reset();
  const harness = makeBeatsPlugin({
    update: async (call) => refused(call, {
      code: "stale_record", field: null, hint: "re-read it",
      message: "record z/hook.md changed on disk after the envelope was read; nothing was written",
    }),
  });
  const { container } = mountBody(harness);
  const result = await H.cabinetBeatsSetStatus(harness.plugin, PATH, H.beatsPlanForNote(harness.plugin, PATH).byStem.get("hook"), "placed");
  assert.equal(result.ok, false);
  assert.equal(row(container, "hook").getAttribute("data-status"), "to_write");
  assert.match(row(container, "hook").querySelector(".bob-beats-refusal").textContent,
    /nothing was written — try again once this list refreshes$/);
  assert.deepEqual(harness.calls.invalidated, ["beats-stale"]);
});

test("Undo sends bob's inverse with the new fingerprint, then offers nothing more", async () => {
  reset();
  const harness = makeBeatsPlugin();
  const { container } = mountBody(harness);
  key(container, "beat:hook:cut").click();
  await settle();
  await settle();
  key(container, "notice:undo").click();
  assert.equal(row(container, "hook").getAttribute("data-status"), "to_write");
  await settle();
  await settle();
  const undo = harness.calls.updates[1];
  assert.equal(undo.expect, "sha256:after-hook");
  assert.deepEqual(undo.ops, [{ op: "field.set", field: "status", value: "to_write" }]);
  assert.equal(container.querySelector(".bob-beats-notice-text").textContent, "Put “Why another tool” back");
  assert.equal(key(container, "notice:undo"), null);
});

test("a second change before the report refreshes expects the first one's result", async () => {
  reset();
  const harness = makeBeatsPlugin();
  const { container } = mountBody(harness);
  key(container, "beat:hook:placed").click();
  await settle();
  await settle();
  key(container, "beat:hook:later").click();
  await settle();
  await settle();
  assert.equal(harness.calls.updates[1].expect, "sha256:after-hook");
});

test("someone else's edit drops the shown status", async () => {
  reset();
  const harness = makeBeatsPlugin();
  mountBody(harness);
  await H.cabinetBeatsSetStatus(harness.plugin, PATH, H.beatsPlanForNote(harness.plugin, PATH).byStem.get("hook"), "placed");
  assert.equal(H.cabinetBeatsState(PATH).overlay.size, 1);
  harness.publish((prose) => {
    const beat = rawRows(prose).find((item) => item.stem === "hook");
    beat.status = "later";
    beat.fingerprint = "sha256:someone-else";
  });
  const { container } = mountBody(harness);
  assert.equal(row(container, "hook").getAttribute("data-status"), "later");
});

test("a beat bob cannot fingerprint offers no status change", () => {
  reset();
  const { container } = mountBody(makeBeatsPlugin({
    edit: (prose) => { prose.sections[0].anchors[0].fingerprint = null; },
  }));
  assert.equal(key(container, "beat:hook:placed").disabled, true);
  assert.equal(key(container, "beat:hook:open").disabled, false);
});

test("keyboard focus stays on the control across a write", async () => {
  reset();
  const harness = makeBeatsPlugin();
  const { doc, container } = mountBody(harness);
  key(container, "beat:hook:placed").focus();
  key(container, "beat:hook:placed").click();
  assert.equal(doc.activeElement.getAttribute("data-beats-key"), "beat:hook:placed", "while bob writes");
  await settle();
  await settle();
  assert.equal(doc.activeElement.getAttribute("data-beats-key"), "beat:hook:placed");
});

test("after a keyboard Undo, focus lands on the row it brought back", async () => {
  reset();
  const harness = makeBeatsPlugin();
  const { doc, container } = mountBody(harness);
  key(container, "beat:hook:cut").focus();
  key(container, "beat:hook:cut").click();
  await settle();
  await settle();
  key(container, "notice:undo").focus();
  key(container, "notice:undo").click();
  await settle();
  await settle();
  assert.equal(doc.activeElement.getAttribute("data-beats-key"), "beat:hook:placed");
});

test("the bound note is never written: gestures name only the record and its album", async () => {
  reset();
  const harness = makeBeatsPlugin();
  const seen = [];
  const apply = harness.plugin.apiRecordUpdateApply;
  harness.plugin.apiRecordUpdateApply = (type, stem, envelope, options) => {
    seen.push(options.ownPaths);
    return apply(type, stem, envelope);
  };
  const { container } = mountBody(harness);
  key(container, "beat:hook:placed").click();
  await settle();
  await settle();
  assert.deepEqual(seen, [["z/hook.md", "z.md"]]);
  assert.equal(harness.calls.saved, 0, "the open post is not saved either");
});

// ---- Pill and card ----------------------------------------------------------------

const proseModel = (path = PATH) => H.proseNoteCardModel({
  path, frontmatter: { type: "[[prose]]", title: "Why I Built It" },
});

test("the pill sits in the measures row, names its album, and hands over the card", () => {
  const doc = new Document();
  const opened = [];
  const card = H.proseNoteCardBuildEl(doc, proseModel(), {
    beats: H.beatsPillModel(planFor()), onOpenBeats: (target) => opened.push(target),
  });
  const pill = card.querySelector("[data-prose-beats]");
  assert.equal(pill.tagName, "BUTTON");
  assert.equal(pill.textContent, "📇 3/11 placed");
  assert.match(pill.getAttribute("title"), /SASE Zettel/);
  assert.equal(pill.parentNode.getAttribute("data-prose-measure-row"), "true");
  assert.equal(pill.parentNode.getAttribute("data-beats"), "true");
  pill.click();
  assert.deepEqual(opened, [card]);
  assert.equal(H.beatsPillModel(null), null);
  assert.equal(H.beatsPillModel(planFor((prose) => { prose.counts = { placed: 0, active: 0 }; })).text, "📇 No beats yet");
});

test("measures repaint beside the pill without removing it", () => {
  const card = H.proseNoteCardBuildEl(new Document(), proseModel(), { beats: H.beatsPillModel(planFor()) });
  H.proseNoteCardPaintSnapshot(card, null, { pending: false });
  assert.equal(card.querySelectorAll("[data-prose-beats]").length, 1);
  H.proseNoteCardPaintSnapshot(card, null, { pending: true });
  assert.equal(card.querySelectorAll("[data-prose-beats]").length, 1);
});

test("the pill opens the sheet when there is one, else its cabinet", () => {
  const { plugin } = makeBeatsPlugin();
  const doc = new Document();
  const card = doc.createElement("section");
  const panel = doc.createElement("section");
  panel.className = "bob-cabinet-panel bob-cabinet-panel-beats";
  const toggle = doc.createElement("button");
  toggle.className = "bob-cabinet-toggle";
  toggle.setAttribute("aria-expanded", "false");
  let clicks = 0;
  toggle.addEventListener("click", () => { clicks += 1; toggle.setAttribute("aria-expanded", "true"); });
  panel.appendChild(toggle);
  card.appendChild(panel);
  const sheets = [];
  plugin.openBeatsSheet = (target) => sheets.push(target);
  assert.equal(H.cabinetBeatsOpen(plugin, PATH, card), true);
  assert.deepEqual(sheets, [{ path: PATH }]);
  assert.equal(clicks, 0, "the pill prefers the sheet");
  plugin.openBeatsSheet = undefined;
  assert.equal(H.cabinetBeatsOpen(plugin, PATH, card), true);
  assert.equal(clicks, 1);
  assert.equal(panel.scrolls, 1);
  assert.equal(doc.activeElement, toggle);
  H.cabinetBeatsOpen(plugin, PATH, card);
  assert.equal(clicks, 1, "an open cabinet stays open");
  assert.equal(H.cabinetBeatsOpen(plugin, PATH, null), false);
});

test("an unbound prose note's card is unchanged and paints without bob", () => {
  reset();
  const harness = makeBeatsPlugin();
  harness.plugin.cabinetBeatsReleases = null;
  harness.plugin.setupCabinetBeats();
  const spawned = harness.calls.reports;
  const build = (options) => {
    const card = H.proseNoteCardBuildEl(new Document(), proseModel("plain.md"), options);
    const dump = (node) => (node.nodeType === 3 ? node.nodeValue
      : `<${node.tagName} ${[...node.attributes].map(([name, value]) => `${name}=${value.replace(/\d+/g, "#")}`).join(" ")}>${node.children.map(dump).join("")}`);
    return dump(card);
  };
  const beats = H.beatsPillModel(H.beatsPlanForNote(harness.plugin, "plain.md"));
  assert.equal(beats, null);
  assert.equal(build({ beats, onOpenBeats: () => {} }), build({}));
  assert.equal(H.propertyCardCabinetProviderApplies("beats", { species: "prose", path: "plain.md" }), null);
  assert.equal(H.propertyCardCabinetDerivedDigest(harness.plugin, "plain.md"), JSON.stringify([["beats", ""]]));
  assert.equal(harness.calls.reports, spawned, "painting never asks bob for a report");
  assert.equal(harness.calls.updates.length, 0);
  harness.plugin.teardownCabinetBeats();
});

test("the bound card's signature moves with the plan; an unbound one does not", () => {
  const { plugin } = makeBeatsPlugin();
  const sign = (beats) => plugin.proseNoteCardSignature({ path: PATH }, {}, { beats });
  assert.equal(sign(null), sign(undefined));
  assert.notEqual(sign(H.beatsPillModel(planFor())), sign(null));
});

// ---- Lifecycle -----------------------------------------------------------------------

test("a new report repaints prose cards only when a plan changed", () => {
  reset();
  const harness = makeBeatsPlugin();
  let refreshes = 0;
  harness.plugin.scheduleProseNoteCardRefresh = () => { refreshes += 1; };
  harness.plugin.setupCabinetBeats();
  assert.equal(refreshes, 1, "the first bound report paints");
  harness.publish((_prose, album) => { album.records = 50; });
  assert.equal(refreshes, 1, "an unrelated change does not");
  harness.publish((prose) => { prose.counts.placed = 4; });
  assert.equal(refreshes, 2);
  harness.publish((_prose, album) => { delete album.prose; });
  assert.equal(refreshes, 3, "an unbound album takes its pill away");
  harness.publish((_prose, album) => { delete album.prose; });
  assert.equal(refreshes, 3);
  harness.plugin.teardownCabinetBeats();
  harness.publish();
  assert.equal(refreshes, 3, "nothing listens after unload");
});

test("setup registers once and teardown leaves nothing behind", () => {
  reset();
  const { plugin } = makeBeatsPlugin();
  assert.equal(plugin.setupCabinetBeats(), true);
  assert.equal(plugin.setupCabinetBeats(), false);
  assert.ok(H.propertyCardCabinetProviderFor("beats"));
  assert.equal(plugin.teardownCabinetBeats(), true);
  assert.equal(H.propertyCardCabinetProviderFor("beats"), null);
  assert.equal(plugin.albumSubscribers.size, 0);
});

test("reopening the cabinet follows the caret again", () => {
  reset();
  const harness = makeBeatsPlugin();
  harness.plugin.setupCabinetBeats();
  H.propertyCardCabinetSetOpen(PATH, "beats", true);
  const { container } = mountBody(harness);
  assert.deepEqual(openSections(container), ["intro"]);
  harness.setLine(POST.split("\n").indexOf("Axe words."));
  H.cabinetBeatsBuildBody(harness.plugin, { path: PATH, container });
  assert.deepEqual(openSections(container), ["intro"], "a repaint never moves what is open");
  H.propertyCardCabinetSetOpen(PATH, "beats", false);
  H.propertyCardCabinetSetOpen(PATH, "beats", true);
  assert.deepEqual(openSections(container), ["axe"]);
  harness.plugin.teardownCabinetBeats();
});

test("finishing a section folds it", () => {
  reset();
  const harness = makeBeatsPlugin();
  const { container } = mountBody(harness);
  assert.deepEqual(openSections(container), ["intro"]);
  harness.publish((prose) => { prose.sections[0].placed = 2; });
  H.cabinetBeatsBuildBody(harness.plugin, { path: PATH, container });
  assert.deepEqual(openSections(container), []);
  assert.equal(key(container, "section:intro:toggle").textContent, "✓");
});

test("the captured report is what the decoder expects", () => {
  assert.equal(rawReport().albums[0].prose.state, "ready");
  assert.equal(rawRows(rawReport().albums[0].prose).length, 15);
});
