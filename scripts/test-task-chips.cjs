// Task chips use the real store, template planner, source checks, mounts
// and key dispatcher over an in-memory Obsidian index and a manual clock.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { DAY, WEEK, helpers: h, listOf, makeFixture, settle, task, template } = require("./task-templates-harness.cjs");
const { FakeDocument, FakeNotice, editorInfoField } = require("./copy-chips-test-helpers.cjs");

const SOURCE = "chores.md";
const HOME = "gtd_daily.md";
const ROW = "- [ ] #task Review `add: week` ^review";
const day = "- [ ] #task Day ^day-2026-12-27";
const week = "- [x] #task Week ^Week-2026-W52";
const input = (text, ch = 1, path = SOURCE) => ({
  file: { path }, editor: { getValue: () => text, getCursor: () => ({ line: 0, ch }) },
});
const target = (f, text = ROW) => h.commandChipTargetAt(f.plugin, input(text));
const run = (f, text = ROW) => h.commandChipRunAtCursor(f.plugin, input(text));
const activate = (el, gesture) => h.commandChipMountActivate(h.commandChipMountOf(el), gesture);
const face = (el) => el.querySelector(".bob-run-chip-face").textContent;
const tip = (el) => el.querySelector(".bob-run-chip-tip").textContent;

async function start({ notes, list } = {}) {
  FakeNotice.messages.length = 0;
  const f = makeFixture({ notes: { [SOURCE]: ROW, [HOME]: "", ...notes }, active: "other.md", list });
  f.plugin = { app: f.app, templateStore: f.store, registerEvent() {}, register() {} };
  h.commandChipRuntimeSetup(f.plugin);
  await f.store.start();
  return f;
}

function reading(f, { text = ROW, path = SOURCE, ancestors = [], section = true } = {}) {
  const doc = new FakeDocument();
  let parent = doc.createElement("div");
  for (const [tag, classes] of ancestors) {
    const node = doc.createElement(tag);
    node.setAttribute("class", classes);
    parent.appendChild(node);
    parent = node;
  }
  const root = doc.createElement("div");
  parent.appendChild(root);
  for (const chip of h.chipScanLine(text)) {
    const code = doc.createElement("code");
    code.textContent = chip.raw.slice(1, -1);
    root.appendChild(code);
  }
  h.copyChipReadingRender(f.plugin, root, {
    sourcePath: path, addChild() {},
    getSectionInfo: () => section ? { text, lineStart: 0, lineEnd: 0 } : null,
  });
  return root.querySelector(".bob-add-chip");
}

test("add accepts only one template ID, with shared code span, escape and table rules", () => {
  const table = "| `add[Read\\] A\\|B]: week-2` |";
  const [hit] = h.chipScanLine(table, { table: true });
  assert.deepEqual([hit.kind, hit.label, hit.text, table.slice(hit.from, hit.to)], ["add", "Read] A|B", "week-2", hit.raw]);
  assert.equal(h.chipScanLine("`add:week`")[0].label, null);
  for (const invalid of [
    "Add: week", "add:", "add : week", "add:  week", "add: week ", "add: week review", "add: week\nx",
    "add: ab_c", "add: Week", "add: bob task reconcile", "add: week --into mail", "add[bad: week",
  ]) assert.equal(h.chipScanLine("`" + invalid + "`").length, 0, invalid);
  for (const hidden of ["[`add: week`](url)", "[[note|`add: week`]]", "%% `add: week` %%", "$`add: week`$"]) {
    assert.equal(h.chipScanLine(hidden).length, 0, hidden);
  }
  const at = (lines, line) => h.commandChipAt({ lines, line, ch: 0 });
  assert.equal(at(["```bob-add", ROW, "```"], 1).state, "none");
  assert.equal(at(["%%", ROW, "%%"], 1).state, "none");
  assert.equal(at(["---", ROW, "---"], 1).state, "none");
  assert.equal(h.copyChipAt({ lines: [ROW], line: 0, ch: 1 }).state, "none");
});

test("one action rule counts commands and tasks together, respects links and never takes gy", () => {
  const line = "Run `run: bob plan` or `add: week` and `copy: hi`";
  const at = (lines, ch) => h.commandChipAt({ lines, line: 0, ch, scope: { kind: "task", lines: lines.map((_, i) => i) } });
  assert.equal(at([line], 0).message, "2 action chips on this line · move onto one");
  assert.equal(at([line], line.indexOf("week")).chip.kind, "add");
  assert.equal(at([line], line.indexOf("plan")).chip.kind, "run");
  assert.equal(h.copyChipAt({ lines: [line], line: 0, ch: 1 }).chip.text, "hi");
  const link = ROW + " [[home]]";
  assert.equal(at([link], 0).via, "line");
  assert.equal(at([link], link.indexOf("home")).state, "none");
  assert.equal(at(["- [ ] #task [[home]]", ROW], 0).state, "none");
  assert.equal(at(["- [ ] #task Review", ROW], 0).chip.kind, "add");
  const two = at(["- [ ] #task Review", ROW, "```bob-run", "bob plan", "```"], 0);
  assert.deepEqual([two.state, two.via, two.count], ["ambiguous", "task", 2]);
});

test("reading chip repaints in place from the note and archive, then opens the last task", async () => {
  const f = await start();
  const el = reading(f);
  assert.equal(el.tagName, "BUTTON");
  assert.equal(face(el), "Week · 2");
  assert.ok(el.classList.contains("is-ready"));
  assert.match(tip(el), /starts agents.*＋ Summarize.*missing.*＋ Draft.*starts after Summarize/);
  assert.equal(target(f).paint.action, "Add 2 · starts agents");
  f.write(HOME, day);
  assert.equal(face(el), "Week · 1 of 2");
  assert.ok(el.classList.contains("is-partial"));
  assert.match(tip(el), /✓ Summarize.*open/);
  assert.equal(target(f).paint.action, "Add 1 · starts an agent");
  f.write("done/gtd_daily.md", week);
  assert.equal(face(el), "Week");
  assert.ok(el.classList.contains("is-existing"));
  assert.equal(target(f).paint.action, "Open");
  assert.equal((await activate(el)).action, "open");
  assert.deepEqual(f.opened, [["done/gtd_daily#^Week-2026-W52", "", false]]);
  assert.equal(f.runs.length, 0);
  f.write(HOME, "not a task ^day-2026-12-27");
  assert.ok(el.classList.contains("is-unavailable"));
  assert.match((await activate(el)).reason, /not a task/);
  assert.equal(f.reads.length, 1);
  h.commandChipReadingUnmount(el);
  assert.equal(f.store.listeners.size, 0);
});

test("blocked chore can add, busy gestures do nothing, and a second press opens without writing", async () => {
  const f = await start();
  const text = ROW.replace("[ ]", "[?]");
  const el = reading(f, { text });
  let release;
  f.onRun = () => new Promise((resolve) => { release = resolve; });
  const first = run(f, text);
  await settle();
  assert.equal(target(f, text).kind, "add");
  assert.ok(el.classList.contains("is-adding"));
  assert.equal(el.getAttribute("aria-busy"), "true");
  assert.equal((await activate(el)).action, "duplicate");
  assert.equal((await run(f, text)).outcome, "duplicate");
  assert.deepEqual(f.runs, [["templates", "add", "week", "--into", SOURCE]]);
  f.write(HOME, day + "\n" + week);
  release();
  assert.equal((await first).outcome, "add");
  assert.ok(el.classList.contains("is-existing"));
  assert.equal((await run(f, text)).outcome, "open");
  assert.equal(f.opened[0][0], "gtd_daily#^Week-2026-W52");
  assert.equal(f.runs.length, 1);
});

test("last week's finished or canceled chore never adds, including an indented chip", async () => {
  const f = await start();
  for (const status of ["x", "X", "-"]) {
    const text = ROW.replace("[ ]", "[" + status + "]");
    const el = reading(f, { text });
    assert.equal(face(el), "Week");
    assert.ok(el.classList.contains("is-closed"));
    assert.match((await activate(el)).reason, /Ctrl\+T/);
    assert.match((await run(f, text)).reason, /Ctrl\+T/);
    const lines = [text, "  - Details", "    - `add: week`"];
    assert.equal(h.addChipClosedAt(2, (i) => lines[i]), true);
  }
  assert.equal(f.runs.length, 0);
});

test("unknown templates, bad drafts, an old bob, mobile and forbidden sources fail closed", async () => {
  const f = await start();
  for (const root of ["mail", "Ref", "ref_history", ".bob", "_conflicts"]) {
    const path = root + "/note.md";
    f.write(path, ROW);
    const el = reading(f, { path });
    assert.equal((await activate(el)).action, "refused");
    assert.equal((await h.commandChipRunAtCursor(f.plugin, input(ROW, 0, path))).handled, true);
  }
  assert.match((await run(f, ROW.replace("week", "gone"))).reason, /No template/);
  f.app.isMobile = true;
  assert.match((await activate(reading(f))).reason, /desktop/);
  f.app.isMobile = false;
  f.setList(listOf([template("week", "w", [], { problems: [{ message: "Bad link" }] })]));
  await f.store.refresh();
  assert.match((await run(f)).reason, /Bad link/);
  f.reply = { ok: false, code: "unknown" };
  await f.store.refresh();
  assert.match((await run(f)).reason, /too old.*Update/);
  assert.equal(f.runs.length + f.opened.length, 0);
});

test("the chip uses its source, including a verified query or embed, never the active leaf", async () => {
  const loose = task("Water", "plants", { path: null, route: null, archive: null });
  const f = await start({ list: listOf([template("week", "w", [loose])]) });
  f.app.vault.cachedRead = async () => ROW;
  for (const ancestors of [
    [["div", "internal-embed"]], [["div", "hover-popover"]],
    [["li", "plugin-tasks-list-item"], ["span", "task-description"]],
    [["li", "dataview task-list-item"]],
  ]) {
    const el = reading(f, { ancestors, section: false });
    assert.ok(el.classList.contains("is-ready"));
    assert.equal((await activate(el)).action, "add");
    assert.deepEqual(f.runs.at(-1), ["templates", "add", "week", "--into", SOURCE]);
    h.commandChipReadingUnmount(el);
  }
  for (const ancestors of [[["div", "dataview-container"]], [["li", "plugin-tasks-list-item"]]]) {
    const el = reading(f, { ancestors, section: false });
    assert.match((await activate(el)).reason, /unknown/);
    assert.equal((await activate(el, { shift: true })).action, "refused");
  }
  f.write(SOURCE, "- [x] #task Water ^plants");
  assert.equal((await run(f)).outcome, "open");
  assert.equal(f.opened[0][0], "chores#^plants");
  assert.equal(f.runs.length, 4);
});

test("verified spans still need fresh evidence, even when another equal span survives", async () => {
  const f = await start();
  const el = reading(f);
  f.app.vault.cachedRead = async () => "Changed " + ROW + "\n" + ROW;
  assert.equal((await activate(el)).action, "stale");
  f.app.vault.cachedRead = async () => ROW.replace("[ ]", "[x]");
  assert.match((await activate(el)).reason, /Ctrl\+T/);
  f.app.vault.cachedRead = async () => "`run: week`";
  assert.equal((await activate(reading(f, { section: false }))).action, "stale");
  const chip = target(f).chip;
  const ctx = { plugin: f.plugin, sourcePath: SOURCE, origin: "live", range: { from: 0, to: 3, raw: "old" },
    view: { state: { sliceDoc: () => "new" } } };
  assert.equal((await h.addChipActivate(chip, ctx)).action, "stale");
  assert.equal(f.runs.length, 0);
});

test("a day rollover refreshes even a checkmark before choosing Add or Open", async () => {
  const f = await start({ notes: { [HOME]: day + "\n" + week } });
  assert.equal(target(f).paint.face, "existing");
  f.setList(listOf([template("week", "w", [task("Tomorrow", "tomorrow")])], { today: "2026-12-29" }));
  f.clock.advance(15 * 60 * 60 * 1000);
  assert.equal((await run(f)).outcome, "add");
  assert.equal(f.reads.length, 2);
  assert.equal(f.opened.length, 0);
  assert.equal(f.runs.length, 1);
});

test("Shift opens the matching template, Alt edits that occurrence without turning it into a copy chip", async () => {
  const f = await start({ list: listOf([template("day", "d", [DAY]), template("week", "w", [DAY, WEEK])]) });
  const el = reading(f);
  assert.equal((await activate(el, { shift: true })).action, "preview");
  assert.equal(f.plugin.templateCard.selectedId, "week");
  assert.equal(f.plugin.templateCard.note, SOURCE);
  f.plugin.templateCard.close();
  const resolved = h.copyChipAuthorResolve({ source: ROW, selections: [{ from: ROW.indexOf("week"), to: ROW.indexOf("week") }] });
  assert.equal(resolved.snapshot.kind, "add");
  assert.match(h.copyChipAuthorPlan(resolved.snapshot, { text: "day", label: "Read" }).markdown, /^`add\[Read\]: day`$/);
  assert.equal(h.copyChipAuthorPlan(resolved.snapshot, { text: "day\nrun: x" }).ok, false);
  assert.equal(f.runs.length, 0);
});

test("fifty live chips paint and unmount without any process or leaked listener", async () => {
  const f = await start();
  const doc = new FakeDocument();
  const view = {
    dom: doc.createElement("div"),
    state: {
      field: (key) => key === editorInfoField ? { file: { path: SOURCE } } : null,
      doc: { lines: 50, line: () => ({ text: ROW }) },
    },
  };
  const Widget = h.commandChipEnsureLiveWidget();
  for (let i = 0; i < 50; i++) {
    const item = h.chipLiveChipsForLine(ROW, i * (ROW.length + 1))[0];
    const widget = new Widget({ ...item, line: i, plugin: f.plugin });
    const host = widget.toDOM(view);
    assert.equal(face(host), "Week · 2");
    widget.destroy(host);
  }
  assert.equal(f.store.listeners.size, 0);
  assert.equal(f.runs.length, 0);
  assert.equal(f.reads.length, 1);
});

function author(f, source = "") {
  const snapshot = h.copyChipAuthorResolve({ source, selections: [{ from: 0, to: 0 }] }).snapshot;
  const saves = [];
  const modal = new h.CopyChipAuthorModal(f.app, {
    plugin: f.plugin, snapshot, identity: { path: SOURCE },
    onSave: (draft) => { saves.push(draft.markdown); return true; },
  });
  modal.open();
  const field = modal.templateField;
  const type = (value) => { field.input.value = value; field.input.dispatch("input"); };
  const key = (key, extra) => modal.copyChipOnKey({
    key, target: field.input, preventDefault() {}, stopPropagation() {}, ...extra,
  });
  return { modal, field, saves, key, type };
}

test("make an Add chip with a name search and the keyboard, using only the cache and source note", async () => {
  const f = await start({ notes: { [HOME]: day }, list: listOf([
    template("read", "r", [task("Read", null)]), template("weekly", "w", [DAY, WEEK], { name: "Plan review" }),
  ]) });
  const before = f.store.listeners.size;
  const { modal, field, key, type, saves } = author(f);
  key("ArrowLeft", { target: modal.kindButtons.copy });
  assert.equal(modal.copyChipKind, "add");
  assert.equal(modal.copyChipSave(), false);
  assert.deepEqual(modal.copyChipFocusables(), [modal.kindButtons.add, modal.labelEl, field.input]);
  type("review");
  assert.equal(field.list.children.length, 1);
  key("Enter");
  assert.deepEqual(saves, []);
  assert.match(modal.statusEl.textContent, /Choose a match/);
  assert.equal(field.input.getAttribute("aria-invalid"), "false");
  assert.equal(key("ArrowDown", { isComposing: true }), true);
  assert.equal(field.input.value, "review");
  key("ArrowDown");
  assert.equal(field.input.value, "weekly");
  assert.equal(modal.statusEl.textContent, "");
  assert.equal(field.input.getAttribute("aria-activedescendant"), field.list.children[1].getAttribute("id"));
  assert.match(field.preview.textContent, /✓Summarize.*＋Draft.*gtd_daily.*starts after/);
  assert.equal(face(modal.previewChip), "Plan review · 1 of 2");
  f.write(HOME, day + "\n" + week);
  assert.equal(field.preview.querySelectorAll(".is-added").length, 0);
  assert.ok(modal.previewChip.classList.contains("is-existing"));
  key("Enter");
  assert.deepEqual(saves, ["`add: weekly`"]);
  assert.equal(f.store.listeners.size, before);
  assert.equal(f.reads.length, 1);
  assert.deepEqual(f.runs, []);
});

test("change a copy chip to Add, retaining the label and keeping its multiline text out of the ID", async () => {
  const f = await start({ list: listOf([template("plants", null, [task("Water", null, { path: null, route: null })])]) });
  const { modal, field, saves } = author(f, "```bob-copy Water\nfirst\nsecond\n```");
  modal.kindButtons.add.dispatch("click");
  assert.equal(field.input.value, "");
  field.list.children[0].dispatch("click");
  assert.match(field.preview.textContent, /Waterchoresnew every time/);
  modal.kindButtons.copy.dispatch("click");
  assert.equal(modal.textEl.value, "first\nsecond");
  modal.kindButtons.add.dispatch("click");
  assert.equal(modal.copyChipSave(), true);
  assert.deepEqual(saves, ["`add[Water]: plants`"]);
});

test("edit an Add ID, block unknown or removed IDs even on repeat Save, and allow conversion to Copy", async () => {
  const f = await start();
  const { modal, field, key, type, saves } = author(f, "`add[Review]: week`");
  assert.equal(field.input.value, "week");
  type("typo");
  assert.match(modal.statusEl.textContent, /No template named/);
  assert.equal(field.input.getAttribute("aria-invalid"), "true");
  key("Enter");
  key("y", { ctrlKey: true, shiftKey: true });
  assert.deepEqual(saves, []);
  type("week");
  assert.equal(modal.copyChipLastDraft.valid, true);
  f.setList(listOf([]));
  await f.store.refresh();
  assert.equal(modal.copyChipLastDraft.valid, false);
  assert.equal(field.list.children.length, 0);
  assert.equal(modal.copyChipSave(), false);
  modal.kindButtons.copy.dispatch("click");
  assert.equal(modal.copyChipSave(), true);
  assert.deepEqual(saves, ["`copy[Review]: week`"]);
});
