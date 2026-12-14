"use strict";

// The Snapshot sheet against real `bob prose snapshot -f json` reports. See
// scripts/test-bob-prose-snapshot-service.cjs for where they came from.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { H, Document, makeBeatsPlugin, reset: resetSharedHarness } = require("./beats-harness.cjs");

const { reports } = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "prose-snapshots", "reports.json"), "utf8"));
const NOTE = "post.md";
const NOW = Date.parse("2026-12-14T12:31:30-05:00");
const V1 = reports["write-filed"].version.id;
const V2 = reports["write-markdown"].version.id;
const ok = (name) => ({ ok: true, json: reports[name] });
const settle = () => new Promise((resolve) => setImmediate(resolve));

function version(overrides = {}) {
  return {
    id: V1, ordinal: 1, captured: "2026-12-14T07:31:00-0500", words: 8, mode: "reading", text: "kept", readings: [], ...overrides,
  };
}

// A prose note with the service replaced by `service`. Held promises let a test
// look at the sheet before bob answers.
function harness({ versions = [], service = {}, statuses = {} } = {}) {
  H.cabinetSnapshotsResetForTests();
  resetSharedHarness();
  const { plugin } = makeBeatsPlugin();
  const calls = { previews: [], writes: [], refreshes: [], toasts: [], notices: [], opened: [], focused: 0 };
  plugin.proseNoteCardFrontmatter = () => ({ type: "[[prose]]", title: "Why I Built It" });
  plugin.proseNoteCardModelFor = (target) => target === NOTE ? { path: NOTE } : null;
  plugin.proseNoteCardSnapshot = () => versions.length
    ? { path: NOTE, status: "ready", snapshots: { live: { changed: false }, versions } } : null;
  plugin.getActiveMarkdownView = () => ({ file: { path: NOTE }, getMode: () => "source", editor: { focus: () => { calls.focused += 1; } } });
  plugin.proseSnapshotSheetDesktop = () => true;
  plugin.homeCardOpenPath = (...args) => { calls.opened.push(args); };
  plugin.proseSnapshotSheetNotice = (text) => { calls.notices.push(text); };
  plugin.proseSnapshotSheetShowToast = (target, toast) => { calls.toasts.push(toast); };
  const printing = new Set();
  const api = {
    snapshotPreview: (target, options) => new Promise((resolve) => { calls.previews.push({ target, options, resolve }); }),
    snapshotWrite: (target, options) => new Promise((resolve) => { calls.writes.push({ target, options, resolve }); }),
    snapshotPrinting: () => [...printing],
    snapshotRefresh: (target) => { calls.refreshes.push(target); },
    ...service,
  };
  plugin.app = {
    plugins: { plugins: { "bob-articles": { api: { prose: api } } } },
    vault: { getAbstractFileByPath: (target) => statuses[target] ? { path: target } : null },
    metadataCache: {
      getFileCache: (file) => statuses[file?.path] ? { frontmatter: statuses[file.path] } : null,
      getFirstLinkpathDest: (link) => ({ path: `${link}.md` }),
    },
  };
  return { plugin, calls, printing, api };
}

async function openSheet(setup = {}) {
  const h = harness(setup);
  const doc = new Document();
  const original = H.ProseSnapshotSheetModal.prototype.open;
  H.ProseSnapshotSheetModal.prototype.open = function open() {
    this.contentEl = doc.createElement("div");
    doc.body.appendChild(this.contentEl);
    this.onOpen();
  };
  H.ProseSnapshotSheetModal.prototype.close = function close() { if (this.snapshotOpen) this.onClose(); };
  try {
    const result = await h.plugin.openProseSnapshotSheet({ path: NOTE });
    return { ...h, doc, sheet: result.modal, result };
  } finally {
    H.ProseSnapshotSheetModal.prototype.open = original;
  }
}

function press(sheet, key, { target = sheet.snapshotEls.label, ...extra } = {}) {
  const event = {
    type: "keydown", key, target, defaultPrevented: false, _stopped: false, ...extra,
    preventDefault() { this.defaultPrevented = true; },
    stopPropagation() { this._stopped = true; },
  };
  target.dispatchEvent(event);
  return event;
}

const facts = (sheet) => [sheet.snapshotEls.versionKey, sheet.snapshotEls.version, sheet.snapshotEls.thirdKey, sheet.snapshotEls.third || sheet.snapshotEls.thirdName]
  .map((node) => node.textContent);

test("the model names the next version, the real difference, and the task's home", () => {
  const first = H.proseSnapshotSheetModel(ok("preview-first"), { now: NOW });
  assert.deepEqual([first.kind, first.version.key, first.version.text], ["changed", "v1", "8 words"]);
  const changed = H.proseSnapshotSheetModel(ok("preview-changed"), { now: NOW });
  assert.deepEqual(changed.version, { key: "v2", text: "12 words · 4 more than v1, 5h ago" });
  assert.equal(changed.third.name, "blog");
  assert.equal(changed.third.changeable, true);
  assert.equal(changed.primary.label, "Snapshot + reading task");
  assert.equal(changed.secondary.disabled, false);
  const previous = { ordinal: 3, captured: "2026-12-14T07:31:00-0500" };
  assert.equal(H.proseSnapshotSheetDeltaText(-1, previous, NOW), "1 fewer than v3, 5h ago");
  assert.equal(H.proseSnapshotSheetDeltaText(0, previous, NOW), "edited since v3, 5h ago");
  assert.equal(H.proseSnapshotSheetDeltaText(null, previous, NOW), "after v3, 5h ago");
});

test("unchanged text offers the kept version, by name, and nothing to keep", () => {
  const without = H.proseSnapshotSheetModel(ok("preview-unchanged-no-copy"), { now: NOW });
  assert.equal(without.kind, "unchanged");
  assert.equal(without.version.text, "Unchanged since v1, 5h ago.");
  assert.equal(without.primary.label, "Create reading task for v1");
  assert.deepEqual([without.versionId, without.again], [V1, false]);
  assert.deepEqual([without.secondary.disabled, without.secondary.dek], [true, "Nothing new to keep"]);
  const copied = H.proseSnapshotSheetModel(ok("preview-unchanged-copy"), { now: NOW, copyLabel: "○ to read" });
  assert.equal(copied.primary.label, "Print v1 again");
  assert.equal(copied.again, true);
  assert.deepEqual([copied.third.key, copied.third.name], ["Copy", "already made · ○ to read"]);
});

test("a task bob can't place stops printing but not keeping", () => {
  const model = H.proseSnapshotSheetModel(ok("preview-bad-parent"), { now: NOW });
  assert.equal(model.primary.disabled, true);
  assert.equal(model.third.changeable, true);
  assert.equal(model.message, "no area or project named 'nope'");
  const refused = H.proseSnapshotSheetModel({ ok: false, code: "not-saved", message: "Nothing was kept." });
  assert.deepEqual([refused.kind, refused.message], ["refused", "Nothing was kept."]);
});

test("toasts follow bob's answer, with Open or Retry where there's something to do", () => {
  const toast = (name, options) => H.proseSnapshotSheetToast(ok(name), options);
  const filed = toast("write-filed", { keptShown: true });
  assert.deepEqual([filed.text, filed.action, filed.ref], ["v1 ready to read", "open", "ref/notes/post_261214.md"]);
  const failed = toast("write-failed", { keptShown: true });
  assert.deepEqual([failed.text, failed.action, failed.versionId], ["v1 kept · reading copy failed", "retry", V1]);
  assert.match(failed.detail, /xelatex/);
  assert.equal(toast("write-markdown", { markdownOnly: true, keptShown: true }), null, "`v2 kept` already said it");
  assert.equal(toast("write-markdown", { markdownOnly: true }).text, "v2 kept");
  assert.equal(toast("write-unchanged", { markdownOnly: true }).text, "Unchanged since v2. Nothing new to keep.");
  const queued = { ok: true, json: { ...reports["write-filed"], reading: { state: "queued" } } };
  assert.equal(H.proseSnapshotSheetToast(queued).text, "v1 kept · waiting to file");
  const lost = H.proseSnapshotSheetToast({ ok: false, message: "bob timed out", kept: { id: V1, ordinal: 1 } });
  assert.deepEqual([lost.text, lost.action], ["v1 kept · reading copy failed", "retry"]);
  assert.equal(H.proseSnapshotSheetToast({ ok: false, message: "No." }).kind, "refused");
});

test("the sheet opens before bob answers, then fills in place", async () => {
  const { sheet, calls, doc } = await openSheet();
  assert.equal(calls.previews.length, 1);
  assert.equal(sheet.snapshotEls.shell.getAttribute("data-state"), "loading");
  assert.equal(doc.activeElement, sheet.snapshotEls.label);
  assert.match(sheet.contentEl.textContent, /📸 Snapshot · Why I Built It/);
  const { shell } = sheet.snapshotEls;
  calls.previews[0].resolve(ok("preview-changed"));
  await settle();
  assert.equal(sheet.contentEl.firstChild, shell, "the same layout, not a new one");
  assert.deepEqual(facts(sheet), ["v2", sheet.snapshotEls.version.textContent, "Task", "blog"]);
  assert.match(sheet.snapshotEls.version.textContent, /^12 words · 4 more than v1/);
});

test("Enter in the label keeps and prints; the sheet closes when the text is kept", async () => {
  const { sheet, calls } = await openSheet();
  calls.previews[0].resolve(ok("preview-changed"));
  await settle();
  sheet.snapshotEls.label.value = "before the rewrite";
  press(sheet, "Enter");
  press(sheet, "Enter");
  await settle();
  assert.equal(calls.writes.length, 1, "a double Enter is one request");
  const { options, resolve } = calls.writes[0];
  assert.deepEqual([options.label, options.markdownOnly, options.snapshotId, options.again], ["before the rewrite", false, "", false]);
  assert.equal(sheet.snapshotOpen, true);
  options.onKept({ id: V2, ordinal: 2 });
  await settle();
  assert.equal(sheet.snapshotOpen, false);
  assert.equal(calls.focused, 1, "focus goes back to the note");
  assert.deepEqual(calls.notices, ["v2 kept"]);
  assert.deepEqual(calls.toasts, []);
  resolve(ok("write-filed"));
  await settle();
  assert.equal(calls.toasts[0].text, "v1 ready to read");
});

test("Shift+Enter means Markdown only everywhere; a focused button keeps its own Enter", async () => {
  const { sheet, calls } = await openSheet();
  calls.previews[0].resolve(ok("preview-changed"));
  await settle();
  press(sheet, "Enter", { isComposing: true });
  press(sheet, "Enter", { repeat: true });
  const own = press(sheet, "Enter", { target: sheet.snapshotEls.secondary.button });
  assert.equal(own.defaultPrevented, false, "the browser clicks the focused button");
  assert.equal(calls.writes.length, 0);
  press(sheet, "Enter", { target: sheet.snapshotEls.primary.button, shiftKey: true });
  await settle();
  assert.equal(calls.writes[0].options.markdownOnly, true);
});

test("a refusal keeps the sheet, the label, and the reason", async () => {
  const { sheet, calls } = await openSheet();
  calls.previews[0].resolve(ok("preview-changed"));
  await settle();
  sheet.snapshotEls.label.value = "mine";
  press(sheet, "Enter");
  await settle();
  calls.writes[0].resolve({ ok: false, code: "stale-text", message: "The note changed. Nothing was kept." });
  await settle();
  assert.equal(sheet.snapshotOpen, true);
  assert.equal(sheet.snapshotEls.label.value, "mine");
  assert.equal(sheet.snapshotEls.status.textContent, "The note changed. Nothing was kept.");
  assert.deepEqual([calls.notices, calls.toasts], [[], []]);
  press(sheet, "Enter");
  await settle();
  assert.equal(calls.writes.length, 2, "it can be tried again");
  sheet.close();
  calls.writes[1].resolve({ ok: false, message: "Still no." });
  await settle();
  assert.equal(calls.toasts[0].text, "Still no.", "a closed sheet can't show it");
});

test("a kept version prints from its id, and only `again` prints twice", async () => {
  const { sheet, calls, doc } = await openSheet();
  calls.previews[0].resolve(ok("preview-unchanged-copy"));
  await settle();
  assert.equal(sheet.snapshotEls.label.disabled, true);
  assert.equal(doc.activeElement, sheet.snapshotEls.primary.button, "focus moves off the locked label");
  assert.equal(sheet.snapshotEls.secondary.button.disabled, true);
  press(sheet, "Enter", { target: sheet.snapshotEls.primary.button, shiftKey: true });
  assert.equal(calls.writes.length, 0);
  sheet.snapshotEls.primary.button.click();
  await settle();
  assert.deepEqual([calls.writes[0].options.snapshotId, calls.writes[0].options.again], [V1, true]);
  assert.equal(sheet.snapshotOpen, false);
  assert.deepEqual(calls.notices, ["Printing v1…"]);
});

test("Enter before bob answers is safe: it never asks for a second copy", async () => {
  const { sheet, calls } = await openSheet();
  press(sheet, "Enter");
  await settle();
  assert.equal(calls.writes[0].options.again, false);
  assert.equal(calls.writes[0].options.snapshotId, "");
  calls.previews[0].resolve(ok("preview-unchanged-copy"));
  await settle();
  assert.equal(sheet.snapshotEls.shell.getAttribute("data-state"), "keeping");
});

test("change picks a home for this snapshot only, and asks bob again", async () => {
  const { plugin, sheet, calls } = await openSheet();
  calls.previews[0].resolve(ok("preview-changed"));
  await settle();
  let picked = null;
  plugin.proseSnapshotSheetPickParent = (target, current, onChoose) => { picked = { target, current, onChoose }; return true; };
  sheet.snapshotEls.change.click();
  assert.deepEqual([picked.target, picked.current], [NOTE, "blog.md"]);
  picked.onChoose("draft");
  assert.equal(calls.previews[1].options.parent, "draft");
  calls.previews[1].resolve({ ok: true, json: { ...reports["preview-changed"], reading: reports["preview-parent"].reading } });
  await settle();
  assert.equal(sheet.snapshotEls.thirdName.textContent, "draft");
  press(sheet, "Enter");
  await settle();
  assert.equal(calls.writes[0].options.parent, "draft");
});

test("the existing home picker can choose without moving anything", async () => {
  const { plugin } = harness();
  const chosen = [];
  let modal = null;
  const proto = H.RefReparentPickerModal.prototype;
  const open = proto.open;
  proto.open = function pickerOpen() { modal = this; this.pickerOpen = true; };
  plugin.apiRefReparent = () => { throw new Error("a choice never previews or moves"); };
  try {
    assert.equal(plugin.proseSnapshotSheetPickParent(NOTE, "blog.md", (route) => chosen.push(route)), true);
  } finally {
    proto.open = open;
  }
  modal.close = function close() { this.pickerOpen = false; };
  const { session } = modal;
  assert.equal(session.currentParent, "blog");
  session.ranked = { rows: [{ route: "blog", disabled: true }, { route: "draft", disabled: false }], current: null, total: 1 };
  session.selectedIndex = 1;
  assert.equal(await modal.commitSelection(), true);
  assert.deepEqual(chosen, ["draft"]);
  assert.equal(session.previewTimer, null);
});

test("an unread earlier copy gets one quiet line", async () => {
  const ref = "ref/notes/post_261214.md";
  const versions = [version({ readings: [{ path: ref }] }), version({ id: V2, ordinal: 2, mode: "markdown_only" })];
  const unread = await openSheet({ versions, statuses: { [ref]: { status: "ready" } } });
  assert.equal(unread.sheet.snapshotEls.notes.textContent, "v1's reading copy is still unread.");
  const read = await openSheet({ versions, statuses: { [ref]: { status: "read", highlights_count: 1 } } });
  assert.equal(read.sheet.snapshotEls.notes.textContent, "");
});

test("cabinet rows show what's happening now and offer only what helps", () => {
  const versions = [
    version({ id: "a", ordinal: 1, mode: "markdown_only" }), version({ id: "b", ordinal: 2 }),
    version({ id: "c", ordinal: 3, pending: "queued" }), version({ id: "d", ordinal: 4, pending: "elsewhere" }),
    version({ id: "e", ordinal: 5 }),
  ];
  const { plugin, calls, printing } = harness({ versions });
  printing.add("e");
  const before = H.cabinetSnapshotsPaintKey(plugin, NOTE);
  const container = new Document().createElement("div");
  assert.equal(H.cabinetSnapshotsRender(plugin, NOTE, container), true);
  const chips = Object.fromEntries(container.querySelectorAll("[data-snapshot-chip]").map((node) => [node.getAttribute("data-snapshot-chip"), node.textContent]));
  assert.deepEqual(chips, { a: "md only", b: "no reading copy", c: "waiting to file", d: "not here yet", e: "printing…" });
  const actions = container.querySelectorAll("[data-snapshot-action]");
  assert.deepEqual(actions.map((node) => node.getAttribute("data-snapshot-action")), ["b:retry", "a:create-reading"]);
  actions[0].click();
  assert.equal(calls.notices[0], "Printing v2…");
  assert.ok(container.querySelector(".bob-prose-snapshot-add"));
  printing.clear();
  assert.notEqual(H.cabinetSnapshotsPaintKey(plugin, NOTE), before, "the card repaints when printing ends");
});

test("a reading copy that lands later makes bob reread the history", () => {
  const { plugin, calls } = harness({
    versions: [version({ pending: "queued" })],
    statuses: { "ref/notes/new.md": { source_note: "[[post]]" }, "ref/notes/other.md": { source_note: "[[elsewhere/else]]" } },
  });
  plugin.proseNoteCardSnapshot = ((original) => (target) => target === NOTE ? original(target) : null)(plugin.proseNoteCardSnapshot);
  assert.equal(H.cabinetSnapshotsReferenceChanged(plugin, { path: "ref/notes/new.md" }), true);
  assert.equal(H.cabinetSnapshotsReferenceChanged(plugin, { path: "ref/notes/other.md" }), false);
  assert.deepEqual(calls.refreshes, [NOTE]);
});

test("without the capability nothing new appears", async () => {
  const { plugin, calls } = harness({ versions: [version()], service: { snapshotAvailable: () => false } });
  assert.equal(H.proseSnapshotSheetPropertyRow(plugin, NOTE), null);
  const container = new Document().createElement("div");
  H.cabinetSnapshotsRender(plugin, NOTE, container);
  assert.equal(container.querySelector(".bob-prose-snapshot-add"), null);
  assert.equal(container.querySelector("[data-snapshot-action]"), null);
  assert.equal((await plugin.openProseSnapshotSheet({ path: NOTE })).ok, false);
  assert.match(calls.notices[0], /current versions of bob/);
});

test("the = editor carries a Snapshot row on prose notes only", () => {
  const { plugin } = harness();
  const row = H.proseSnapshotSheetPropertyRow(plugin, NOTE);
  assert.equal(row.id, "prose-snapshot::open");
  assert.equal(row.row.key, "Snapshot");
  plugin.proseNoteCardFrontmatter = () => ({ type: "[[area]]" });
  plugin.proseNoteCardModelFor = () => null;
  assert.equal(H.proseSnapshotSheetPropertyRow(plugin, NOTE), null);
});
