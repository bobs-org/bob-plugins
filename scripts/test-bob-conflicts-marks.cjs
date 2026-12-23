// The banner and the ghosts: what they say, where a ghost hangs, and which
// editors have them.
const assert = require("node:assert/strict");
const test = require("node:test");
const { EditorState } = require("@codemirror/state");
const { EditorView, showPanel } = require("@codemirror/view");
const { El, fields, fixture, helpers, page } = require("./bob-conflicts-harness.cjs");

const NOW = new Date("2026-12-22T15:00:00-05:00");
const NOTE = "# Shed\n\n## Ready\n\n- [ ] #task Paint the door ^paint-door\n\t- Red\n- [ ] #task Sweep ^sweep\n";
const revision = (text) => helpers.conflictsRevision(text, 16);

// Items of one note, each `{ fixture, ...changes }`.
function report(...items) {
  return helpers.conflictsReport({ items: items.map(({ like = "task", ...more }, at) => ({
    ...fixture(like).items[0], id: `c-${at + 1}`, path: "shed.md", note_revision: revision(NOTE), at: NOW.toISOString(), ...more,
  })) });
}
const marks = (...items) => helpers.conflictsNoteMarks(report(...items), "shed.md", NOW);
const looks = (...items) => marks(...items).ghosts.map(({ look }) => look);

test("the banner counts what is missing in this note, in words", () => {
  const says = (...items) => marks(...items).banner.text;
  const [task, edit, held, gone, file] = [{ cause: "merge" }, { like: "edit" }, { like: "queue" }, { like: "deletion" }, { like: "file" }];
  assert.equal(says(task, edit), "Sync set aside 1 task and 1 edit here");
  assert.equal(says(task, task, edit, held, gone), "Sync set aside 2 tasks and 3 edits here");
  assert.equal(says(task, edit, { kind: "hologram" }), "Sync set aside 1 task, 1 edit and 1 change here");
  assert.equal(says(file), "Sync set aside another version of this note");
  assert.equal(says(edit, file, file), "Sync set aside 1 edit and 2 other versions of this note");
  assert.equal(says({}, {}), "2 tasks went missing here", "sync did not take these");
  assert.equal(says({}, edit), "Sync set aside 1 task and 1 edit here");

  const { banner } = marks({ id: "c-7", at: "2026-12-21T09:32:00-05:00" }, { at: "2026-12-22T09:32:00-05:00" });
  assert.equal(banner.id, "c-7", "it opens the first one");
  assert.match(banner.when, /^\d\d:\d\d$/, "the newest time, without the day when it is today");
  assert.match(marks({ at: "2026-12-20T09:32:00-05:00" }).banner.when, /^Dec (20|21) \d\d:\d\d$/);
  assert.equal(helpers.conflictsNoteMarks(report({}), "other.md", NOW), null);
  assert.equal(helpers.conflictsNoteMarks(null, "shed.md", NOW), null);
  assert.equal(helpers.conflictsNoteMarks(report({}), undefined, NOW), null);
});

test("a ghost shows the lines that are not in the note, and three at most", () => {
  const text = ({ rows }) => rows.map(({ mark, pieces }) => mark + pieces.map((piece) => (piece.changed ? `[${piece.text}]` : piece.text)).join(""));
  const [lost, edit, gone, moved] = looks({}, { like: "edit" }, { like: "deletion" }, { like: "edit", change: "move", set_aside_where: "Later" });
  assert.deepEqual(text(lost), ["+- [ ] #task Oil the hinges ^oil-hinges", "+\t- Both doors"], "not the line below it");
  assert.match(lost.tag, /^lost \d\d:\d\d$/);
  assert.deepEqual(text(edit), ["+- [ ] #task Order [ten seed trays] [priority:: high] ^order-seed-trays"]);
  assert.match(edit.tag, /^Competing edit · set aside \d\d:\d\d$/);
  assert.deepEqual([gone.rows, gone.remark], [[], "The other side deleted this"]);
  assert.deepEqual([moved.rows, moved.remark], [[], "The other side moved this to Later"]);

  const row = (mark, at) => ({ mark, text: `row ${at}`, spans: [] });
  const [long, taken, bare] = looks(
    { rows: Array.from({ length: 9 }, (_, at) => row("+", at)), parent: "Tidy up", cause: "merge" },
    { like: "edit", rows: [row(" ", 0), row("-", 1)] }, { rows: [] },
  );
  assert.deepEqual([long.rows.length, long.more], [3, 6]);
  assert.match(long.tag, /^under Tidy up · set aside /);
  assert.deepEqual(text(taken), ["-row 1"], "an edit that only takes something out");
  assert.equal(bare.remark, "Oil the hinges");
  assert.equal(marks({ line: null }).ghosts.length, 0, "no place, no ghost");
});

// The line each ghost hangs on in `text`, or null.
function hangs(text, ...items) {
  const { doc } = EditorState.create({ doc: text });
  const { ghosts } = marks(...items);
  const places = helpers.conflictsPlaces(ghosts, doc);
  return ghosts.map(({ id }) => {
    const place = places.get(id);
    return place ? [place.under ? "under" : "above", doc.lineAt(place.from).text] : null;
  });
}

test("a line number is trusted only in the text that bob saw", () => {
  assert.equal(revision(""), "e3b0c44298fc1c14", "the start of the SHA-256, as bob prints it");
  assert.deepEqual(hangs(NOTE, { line: 7 }, { line: 7, note_revision: "0123456789abcdef" }, { line: 7, note_revision: null }),
    [["above", "- [ ] #task Sweep ^sweep"], null, null]);
  assert.deepEqual(hangs(`${NOTE} `, { line: 7 }), [null], "one byte more");
  assert.deepEqual(hangs(NOTE, { line: 8 }, { line: 9 }, { line: 40 }), [["above", ""], ["under", ""], null]);
  const open = "- a\n- b";
  assert.deepEqual(hangs(open, { line: 3, note_revision: revision(open) }), [["under", "- b"]], "below a last line without a line break");
});

test("what belongs in the properties hangs right below them", () => {
  const spot = (text, line) => hangs(text, { line, note_revision: revision(text) })[0]?.join(" ");
  const note = "---\nstatus: new\nrating: 5\n---\n# Shed\n---\n";
  assert.equal(spot(note, 2), "above # Shed");
  assert.equal(spot(note, 4), "above # Shed");
  assert.equal(spot(note, 5), "above # Shed");
  assert.equal(spot(note, 6), "above ---");
  assert.equal(spot("---\nstatus: new\n---", 2), "under ---");
  assert.equal(spot("---\nnot closed\n", 2), "above not closed");
});

// An editor's state in a tab that shows `path`, and the marks manager.
function setup(items, { doc = NOTE, path = "shed.md", type = "markdown", isCell = false } = {}) {
  const opened = [];
  const world = { report: report(...items), reads: 0 };
  const marksOf = new helpers.ConflictMarks({
    app: { workspace: { iterateAllLeaves: (work) => world.leaves.forEach(work) } },
    marksFor: (at) => { world.reads += 1; return helpers.conflictsNoteMarks(world.report, at, NOW); },
    open: (id) => opened.push(id),
  });
  const tab = (note) => {
    const cm = { dom: { ownerDocument: page }, dispatch(spec) { cm.sent += 1; cm.state = cm.state.update(spec).state; }, sent: 0 };
    const contentEl = new El("div");
    const reading = contentEl.appendChild(new El("div"));
    reading.className = "markdown-reading-view";
    reading.appendChild(new El("div")).className = "markdown-preview-view";
    const view = { file: { path: note }, getViewType: () => type, editor: { cm }, contentEl, reading };
    cm.state = EditorState.create({ doc, extensions: [
      fields.editorInfoField.init(() => view), fields.editorEditorField.init(() => (isCell ? {} : cm)), marksOf.field,
    ] });
    return { view, cm, reading };
  };
  world.leaves = [tab(path)];
  const [{ cm, reading }] = world.leaves;
  const value = () => cm.state.field(marksOf.field);
  const lines = () => Array.from(value().places.values(), ({ from }) => cm.state.doc.lineAt(from).text);
  const edit = (from, to, insert = "") => cm.dispatch({ changes: { from, to, insert } });
  const at = (text) => cm.state.doc.toString().indexOf(text);
  return { world, marksOf, tab, cm, reading, value, lines, edit, at, opened };
}
const SWEEP = "- [ ] #task Sweep ^sweep";

test("a new editor has its marks at once, and only a tab's own editor", () => {
  const { cm, value, lines, opened } = setup([{ line: 7 }, { like: "edit", line: 5 }]);
  assert.deepEqual(lines(), [SWEEP, "- [ ] #task Paint the door ^paint-door"]);
  const [set] = cm.state.facet(EditorView.decorations);
  const drawn = [];
  set.between(0, cm.state.doc.length, (from, to, { spec }) => { drawn.push([from === to, spec.block, spec.side < 0, spec.widget]); });
  assert.deepEqual(drawn.map((one) => one.slice(0, 3)), [[true, true, true], [true, true, true]]);
  const ghost = drawn[1][3].toDOM(cm);
  assert.match(ghost.textContent, /Oil the hinges/);
  ghost.click();
  const { top, dom } = cm.state.facet(showPanel).find(Boolean)(cm);
  assert.deepEqual([top, /Sync set aside 1 task and 1 edit here/.test(dom.textContent)], [true, true]);
  dom.click();
  assert.deepEqual(opened, ["c-1", "c-1"]);
  assert.equal(drawn[1][3].ignoreEvent(), true);

  for (const other of [{ path: "other.md" }, { type: "canvas" }, { isCell: true }]) {
    const none = setup([{ line: 7 }], other);
    assert.deepEqual([none.value().marks, none.cm.state.facet(showPanel).filter(Boolean)], [null, []], JSON.stringify(other));
  }
});

test("a ghost moves along with its line", () => {
  const { edit, at, lines, value } = setup([{ line: 7 }]);
  const moves = {
    "a line far above": () => edit(0, 0, "New\n"), "a line right above": () => edit(at(SWEEP), at(SWEEP), "- [ ] More\n"),
    "a break at its start": () => edit(at(SWEEP), at(SWEEP), "\n"), "the line above is taken out": () => edit(at("\t- Red"), at(SWEEP)),
    "typing below": () => edit(at(SWEEP) + SWEEP.length, at(SWEEP) + SWEEP.length, "\nmore"),
  };
  for (const [name, move] of Object.entries(moves)) {
    move();
    assert.deepEqual(lines(), [SWEEP], name);
  }
  edit(at(SWEEP) + 3, at(SWEEP) + 4, "x");
  assert.deepEqual(lines(), ["- [x] #task Sweep ^sweep"]);
  edit(at("- [x] #task Sweep"), at("- [x] #task Sweep") + SWEEP.length, "- [ ] #task Swept");
  assert.deepEqual(lines(), ["- [ ] #task Swept"], "the whole line is written again");
  assert.match(value().marks.banner.text, /went missing/);
});

test("a ghost without its line hides, and the banner stays", () => {
  const cases = {
    "the line is deleted": (one) => one.edit(one.at(SWEEP), one.at(SWEEP) + SWEEP.length + 1),
    "it is part of more that goes": (one) => one.edit(one.at("- [ ] #task Paint"), one.cm.state.doc.length),
    "it is joined with the line above": (one) => one.edit(one.at(SWEEP) - 1, one.at(SWEEP)),
    "everything is replaced": (one) => one.edit(0, one.cm.state.doc.length, NOTE.replace("Shed", "Barn")),
  };
  for (const [name, change] of Object.entries(cases)) {
    const one = setup([{ line: 7 }]);
    change(one);
    assert.deepEqual([one.lines(), Boolean(one.value().panel)], [[], true], name);
  }
  const empty = setup([{ line: 4 }]);
  empty.edit(empty.at("## Ready"), empty.at("## Ready") + 9);
  assert.equal(empty.value().places.size, 1, "an empty line outlives the line above it");
  empty.edit(8, 9);
  assert.equal(empty.value().places.size, 0);
});

test("a new list moves a ghost only when it is about this very text", () => {
  const one = setup([{ line: 7 }]);
  one.edit(0, 0, "Typed\n");
  one.world.report = report({ line: 5, title: "x" }, { line: 5 });
  assert.equal(one.marksOf.paint(), true, "the second one waits");
  assert.deepEqual(one.lines(), [SWEEP], "an old line number is not used, and the known place is kept");
  one.world.report = report({ line: 8, note_revision: revision(`Typed\n${NOTE}`) }, { line: 5, note_revision: revision(`Typed\n${NOTE}`) });
  assert.equal(one.marksOf.paint(), false);
  assert.deepEqual(one.lines(), [SWEEP, ""]);

  const { sent } = one.cm;
  const { panel } = one.value();
  one.marksOf.paint();
  assert.equal(one.cm.sent, sent, "the same list sends nothing");
  one.world.report = report({ line: 9, note_revision: one.world.report.items[0].noteRevision }, { line: 6 });
  one.marksOf.paint();
  assert.equal(one.value().panel, panel, "the same words keep the same panel");
  one.world.report = helpers.conflictsReport({});
  one.marksOf.paint();
  assert.deepEqual([one.value().marks, one.cm.state.facet(showPanel).filter(Boolean)], [null, []]);
});

test("every tab is painted, and one that fails leaves the rest alone", () => {
  const one = setup([{ line: 7 }]);
  const [{ view, reading }] = one.world.leaves;
  const second = one.tab("shed.md");
  const other = one.tab("other.md");
  const broken = { view: { getViewType: () => "markdown", get file() { throw new Error("half open"); } } };
  one.world.leaves = [{ view: { getViewType: () => "canvas" } }, {}, broken, { view }, second, other];
  one.marksOf.paint();
  const banners = (box) => box.querySelectorAll(".bob-conflicts-banner").map((el) => el.textContent);
  assert.match(banners(reading)[0], /1 task went missing here · \d\d:\d\d/);
  assert.equal(reading.children[0], reading.querySelector(".bob-conflicts-banner"), "over the text, not in it");
  assert.equal(banners(second.reading).length, 1);
  assert.deepEqual([banners(other.reading), other.reading.className], [[], "markdown-reading-view"]);
  const kept = reading.children[0];
  one.marksOf.paint();
  assert.equal(reading.children[0], kept);
  kept.click();
  assert.deepEqual(one.opened, ["c-1"]);

  view.file = { path: "other.md" };
  one.marksOf.paint();
  assert.deepEqual([banners(reading), one.value().marks], [[], null], "the tab shows another note now");
  one.marksOf.release();
  assert.deepEqual([banners(second.reading), second.reading.className], [[], "markdown-reading-view"]);
});

test("a mark that cannot be made never breaks the editor", () => {
  const one = setup([{ line: 7 }]);
  one.world.leaves[0].view.getViewType = () => { throw new Error("odd tab"); };
  const { state } = one.tab("shed.md").cm;
  assert.equal(state.doc.toString(), NOTE);
  const { cm } = setup([{ line: 7 }]);
  cm.state.field(new helpers.ConflictMarks({ app: {}, marksFor() {}, open() {} }).field, false);
  cm.dispatch({ changes: { from: 0, insert: "x" }, selection: { anchor: 1 } });
  assert.equal(cm.state.doc.line(1).text, "x# Shed");
});
