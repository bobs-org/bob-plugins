"use strict";

// The species-aware Snapshot sheet against real `bob snapshots keep -f json`
// reports. scripts/fixtures/snapshots/reports.json was captured from bob-cli's
// snapshot_write_v1 build; see scripts/test-ledger-tools-snapshot-service.cjs.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { H, Document, makeBeatsPlugin, reset: resetSharedHarness } = require("./beats-harness.cjs");

const { reports } = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "snapshots", "reports.json"), "utf8"));
const NOW = Date.parse("2026-12-15T12:04:00-05:00");
const NOTE = "notes/host.md";
const TRACK = "eat/tracks/section/what.md";
const V1 = reports["keep-note"].version.id;
const ALBUM_V1 = reports["keep-album"].version.id;
const settle = () => new Promise((resolve) => setImmediate(resolve));
const clone = (value) => JSON.parse(JSON.stringify(value));
// The SnapshotService's typed result for a captured report.
const typed = (name, { preview = true, edit = null } = {}) => {
  const json = clone(reports[name]);
  if (edit) edit(json);
  return json.version
    ? H.snapshotServiceKeepResult({ ok: true, json }, { preview })
    : H.snapshotServiceKeepResult({ ok: false, code: json.error.code, message: json.error.message, json, refused: true });
};
const albumSubject = () => H.snapshotServiceDecodeSubject(reports.list.subjects[0]);

const FRONTMATTER = {
  [NOTE]: { title: "Host" },
  [TRACK]: { type: "[[track]]", title: "What" },
  "eat.md": { title: "Eat" },
  "2026/20261215.md": {},
  "mail/thread.md": { type: "[[mail]]" },
  "ref/notes/old.md": { type: "[[ref]]" },
  "notes/inbox.md": { gmail_thread_id: "18c2" },
  "notes/plan.md": { type: "[[project]]", parent: "[[area]]" },
};

// An ordinary note, a track page, and the refused kinds, with the
// SnapshotService replaced by held promises a test resolves.
function harness({ available = true, subject = null, active = NOTE } = {}) {
  H.cabinetSnapshotsResetForTests();
  resetSharedHarness();
  const { plugin } = makeBeatsPlugin();
  const calls = { previews: [], keeps: [], asks: [], notices: [], toasts: [], focused: 0, ensures: 0 };
  plugin.proseNoteCardFrontmatter = () => null;
  plugin.proseNoteCardModelFor = () => null;
  plugin.proseNoteCardSnapshot = () => null;
  plugin.getActiveMarkdownView = () => ({ file: { path: active }, getMode: () => "source", editor: { focus: () => { calls.focused += 1; } } });
  plugin.proseSnapshotSheetDesktop = () => true;
  plugin.proseSnapshotSheetNotice = (text) => { calls.notices.push(text); };
  plugin.proseSnapshotSheetShowToast = (target, toast) => { calls.toasts.push({ target, toast }); };
  plugin.snapshotServiceAvailable = () => (typeof available === "function" ? available() : available);
  plugin.snapshotServiceEnsure = async () => { calls.ensures += 1; };
  plugin.snapshotServiceSubject = (target) => (subject && (target === TRACK || target === "eat.md") ? subject : null);
  plugin.snapshotServiceAlbumFor = (target) => (target === TRACK || target === "eat.md" ? "eat.md" : "");
  plugin.snapshotServicePrinting = () => [];
  plugin.snapshotServicePreview = (target, options) => new Promise((resolve) => { calls.previews.push({ target, options, resolve }); });
  plugin.snapshotServiceKeep = (target, options) => new Promise((resolve) => { calls.keeps.push({ target, options, resolve }); });
  plugin.noteSnapshotSheetAskBob = (target) => new Promise((resolve) => { calls.asks.push({ target, resolve }); });
  const files = Object.fromEntries(Object.keys(FRONTMATTER).map((key) => [key, { path: key }]));
  plugin.app = {
    plugins: { plugins: {} },
    vault: { getAbstractFileByPath: (target) => files[target] || null },
    metadataCache: {
      getFileCache: (file) => (file && FRONTMATTER[file.path] ? { frontmatter: FRONTMATTER[file.path] } : null),
      getFirstLinkpathDest: (link) => ({ path: `${link}.md` }),
    },
  };
  return { plugin, calls };
}

async function openSheet(setup = {}, options = {}) {
  const h = harness(setup);
  const doc = new Document();
  const proto = H.ProseSnapshotSheetModal.prototype;
  const original = proto.open;
  proto.open = function open() {
    this.contentEl = doc.createElement("div");
    doc.body.appendChild(this.contentEl);
    this.onOpen();
  };
  proto.close = function close() { if (this.snapshotOpen) this.onClose(); };
  try {
    const result = await h.plugin.openProseSnapshotSheet({ path: setup.active || NOTE, ...options });
    return { ...h, doc, sheet: result.modal, result };
  } finally {
    proto.open = original;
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

const rows = (sheet) => {
  const e = sheet.snapshotEls;
  const shown = (key, value) => (key.hidden ? null : [key.textContent, value.textContent]);
  return {
    keeps: shown(e.keepsKey, e.keeps),
    version: [e.versionKey.textContent, e.version.textContent],
    prints: shown(e.printsKey, e.prints),
    third: [e.thirdKey.textContent, `${e.thirdLead.textContent} ${e.thirdName.textContent}`.trim()],
    options: e.options.hidden ? [] : e.options.querySelectorAll("[data-snapshot-option]").map((input) => `${input.getAttribute("data-snapshot-option")}=${input.checked}`),
  };
};

test("the model names what is kept, the next version, and where the task goes", () => {
  const model = H.noteSnapshotSheetModel(typed("preview-first"), { species: "note", now: NOW, embeds: 2 });
  assert.equal(model.kind, "changed");
  assert.deepEqual(model.keeps, { key: "Keeps", text: "this note and 2 embedded notes" });
  assert.deepEqual(model.version, { key: "v1", text: "10 words" });
  assert.equal(model.prints, null, "a single note prints itself");
  assert.deepEqual([model.third.key, model.third.lead, model.third.name, model.third.changeable], ["Task", "goes to", "Area", true]);
  assert.deepEqual(model.notes, [reports["preview-first"].disclosure], "the first keep says what it keeps");
  assert.deepEqual([model.primary.label, model.secondary.label, model.secondary.disabled], ["Snapshot + reading task", "Markdown only", false]);
  assert.deepEqual(model.options, [], "no flag means anything for a plain note");
  const project = H.noteSnapshotSheetModel(typed("preview-first", {
    edit: (json) => { json.kind = "project"; json.version.measure = { unit: "open_tasks", value: 12, delta: -4 }; json.version.previous = { ordinal: 6, captured: "2026-12-15T09:04:00-0500" }; },
  }), { species: "note", now: NOW });
  assert.equal(project.species, "project", "bob's kind wins over the card's guess");
  assert.deepEqual(project.version, { key: "v1", text: "12 open tasks · 4 fewer than v6, 3h ago" });
  assert.deepEqual(project.options.map((row) => [row.key, row.label, row.checked]), [["closed", "Include closed tasks", false]]);
});

test("a track page keeps the whole album and prints only itself", () => {
  const model = H.noteSnapshotSheetModel(typed("preview-album"), {
    species: "track", targetName: "What", subject: albumSubject(), now: NOW,
  });
  assert.equal(model.species, "track");
  assert.deepEqual(model.keeps.text, "the whole album · 3 records");
  assert.deepEqual(model.version, { key: "v2", text: "1 edited since v1, 3h ago" });
  assert.deepEqual(model.prints, { key: "Prints", text: "What · unchanged since v1" }, "a sibling edit leaves the track unchanged");
  assert.equal(model.primary.dek, "Keeps the album, prints What, and adds a task to read it.");
  assert.equal(model.secondary.dek, "Keeps the album. No PDF, no task.");
  assert.deepEqual(model.options.map((row) => [row.key, row.label]), [["showHidden", "Show #hide notes"]]);
  const fromAlbum = H.noteSnapshotSheetModel(typed("preview-album", { edit: (json) => { json.note = "eat.md"; json.target = "eat"; json.reading.target = "eat"; } }), {
    species: "album", subject: albumSubject(), now: NOW,
  });
  assert.equal(fromAlbum.species, "album");
  assert.equal(fromAlbum.prints, null);
  assert.equal(fromAlbum.primary.dek, "Keeps the album, prints it, and adds a task to read it.");
});

test("a printed target names its copy: keep the album, or print it again", () => {
  const exists = (json) => {
    json.reading.state = "exists";
    json.reading.ref = "ref/notes/eat_what.md";
    json.reading.printed_from = ALBUM_V1;
    json.reading.task = null;
  };
  const changed = H.noteSnapshotSheetModel(typed("preview-album", { edit: exists }), {
    species: "track", targetName: "What", subject: albumSubject(), copyLabel: "✓ 3 notes", now: NOW,
  });
  assert.equal(changed.primary.label, "Keep v2 · What is already printed from v1");
  assert.equal(changed.again, false, "Enter never prints a second copy by itself");
  assert.deepEqual([changed.third.key, changed.third.name], ["Copy", "already made from v1 · ✓ 3 notes"]);
  assert.equal(changed.prints.text, "What · already printed from v1");
  const unchanged = H.noteSnapshotSheetModel(typed("preview-unchanged", {
    edit: (json) => { json.reading.state = "exists"; json.reading.ref = "ref/notes/host.md"; },
  }), { species: "note", now: NOW, copyLabel: "○ to read" });
  assert.equal(unchanged.kind, "unchanged");
  assert.deepEqual([unchanged.primary.label, unchanged.again, unchanged.versionId], ["Print v1 again", true, V1]);
  assert.deepEqual([unchanged.secondary.disabled, unchanged.secondary.dek], [true, "Nothing new to keep"]);
  const unprinted = H.noteSnapshotSheetModel(typed("preview-unchanged"), { species: "note", now: NOW });
  assert.deepEqual([unprinted.version.text, unprinted.primary.label, unprinted.again], ["Unchanged since v1, 3h ago.", "Create reading task for v1", false]);
  const page = H.noteSnapshotSheetModel(typed("preview-album", {
    edit: (json) => { json.version.unchanged = true; json.version.id = ALBUM_V1; json.version.ordinal = 1; json.version.captured = "2026-12-15T09:04:00-0500"; },
  }), { species: "track", targetName: "What", subject: albumSubject(), now: NOW });
  assert.equal(page.primary.label, "Create reading task for v1 · What");
});

test("refusals: the kinds bob never keeps close the sheet; the rest stay in it", () => {
  const ref = H.noteSnapshotSheetModel(typed("refused-ref"), { species: "note" });
  assert.deepEqual([ref.kind, ref.closing, ref.code], ["refused", true, "not-eligible"]);
  assert.match(ref.message, /^ref\/notes\/old\.md is a reference note\. Reference notes are already reading copies/);
  const stale = H.noteSnapshotSheetModel(typed("refused-expect"), { species: "note" });
  assert.deepEqual([stale.kind, stale.closing], ["refused", false]);
  assert.match(stale.message, /isn't the expected text/);
});

test("species come from the cards' own predicates, and mail by its frontmatter", () => {
  const { plugin } = harness();
  assert.equal(H.noteSnapshotSheetSpecies(plugin, NOTE), "note");
  assert.equal(H.noteSnapshotSheetSpecies(plugin, TRACK), "track");
  assert.equal(H.noteSnapshotSheetSpecies(plugin, "2026/20261215.md"), "day");
  assert.equal(H.noteSnapshotSheetSpecies(plugin, "mail/thread.md"), "mail");
  assert.equal(H.noteSnapshotSheetSpecies(plugin, "notes/inbox.md"), "mail");
  assert.equal(H.noteSnapshotSheetSpecies(plugin, "root.md"), "root");
  for (const kind of ["bank", "root", "day", "week", "quarter", "year", "ref", "mail"]) {
    assert.ok(H.NOTE_SNAPSHOT_SHEET_REFUSED_SPECIES.includes(kind), kind);
  }
});

test("the command is Snapshot this note, on any note while bob can keep it", () => {
  const { plugin } = harness();
  const commands = [];
  plugin.addCommand = (command) => commands.push(command);
  plugin.setupSnapshotSheet();
  assert.deepEqual(commands.map((command) => [command.id, command.name]), [["open-prose-snapshot", "Snapshot this note"]]);
  assert.equal(commands[0].checkCallback(true), true);
  let available = null;
  plugin.snapshotServiceAvailable = () => available;
  assert.equal(commands[0].checkCallback(true), true, "until bob answers, the command waits to ask it");
  available = false;
  assert.equal(commands[0].checkCallback(true), false, "an older bob: prose notes only, as before");
  plugin.proseNoteCardModelFor = () => ({ path: NOTE });
  assert.equal(commands[0].checkCallback(true), true);
});

test("the sheet opens at once on a cardless note, then fills in the species rows", async () => {
  const { sheet, calls, doc } = await openSheet();
  assert.equal(sheet.snapshotEngine, "notes");
  assert.equal(sheet.snapshotEls.shell.getAttribute("data-state"), "loading");
  assert.equal(doc.activeElement, sheet.snapshotEls.label);
  assert.match(sheet.contentEl.textContent, /📸 Snapshot · Host/);
  assert.equal(sheet.snapshotEls.kicker.textContent, "Note");
  assert.deepEqual(calls.previews.map((call) => [call.target, call.options.closed, call.options.showHidden]), [[NOTE, false, false]]);
  calls.previews[0].resolve(typed("preview-first"));
  await settle();
  assert.deepEqual(rows(sheet), {
    keeps: ["Keeps", "this note"],
    version: ["v1", "10 words"],
    prints: null,
    third: ["Task", "goes to Area"],
    options: [],
  });
  assert.equal(sheet.snapshotEls.notes.textContent, reports["preview-first"].disclosure);
  const order = sheet.snapshotEls.shell.querySelector(".bob-prose-snapshot-create-facts").children.map((node) => node.textContent);
  assert.deepEqual(order.filter((text) => ["Keeps", "v1", "Task", "Label", "Options"].includes(text)), ["Keeps", "v1", "Task", "Label", "Options"]);
});

test("Enter keeps through the service; the sheet closes once the version is kept", async () => {
  const { sheet, calls } = await openSheet();
  calls.previews[0].resolve(typed("preview-first"));
  await settle();
  sheet.snapshotEls.label.value = "first cut";
  press(sheet, "Enter");
  press(sheet, "Enter");
  await settle();
  assert.equal(calls.keeps.length, 1, "a double Enter is one request");
  const { options, resolve } = calls.keeps[0];
  assert.deepEqual([options.label, options.markdownOnly, options.snapshotId, options.again, options.closed, options.showHidden],
    ["first cut", false, "", false, false, false]);
  options.onKept({ event: "version_kept", id: V1, ordinal: 1, subject: NOTE, target: "notes/host" });
  await settle();
  assert.equal(sheet.snapshotOpen, false);
  assert.equal(calls.focused, 1, "focus goes back to the note");
  assert.deepEqual(calls.notices, ["v1 kept"]);
  resolve(H.snapshotServiceKeepResult({ ok: true, json: { ...clone(reports["keep-note"]), reading: { state: "filed", ref: "ref/notes/host.md" } } }));
  await settle();
  assert.equal(calls.toasts[0].toast.text, "v1 ready to read");
});

test("a failed print offers Retry, which reprints the kept version with the same options", async () => {
  const { plugin, sheet, calls } = await openSheet({}, { closed: true });
  calls.previews[0].resolve(typed("preview-first"));
  await settle();
  assert.deepEqual(rows(sheet).options, ["closed=true"], "the closed-tasks command presets -C");
  press(sheet, "Enter");
  await settle();
  assert.equal(calls.keeps[0].options.closed, true);
  calls.keeps[0].options.onKept({ id: V1, ordinal: 1 });
  calls.keeps[0].resolve(H.snapshotServiceKeepResult({
    ok: true, exitCode: 1,
    json: { ...clone(reports["keep-note"]), reading: { state: "failed", error: { code: "render-failed", message: "xelatex failed" } } },
  }));
  await settle();
  const { toast } = calls.toasts[0];
  assert.deepEqual([toast.text, toast.action, toast.versionId, toast.print], ["v1 kept · reading copy failed", "retry", V1, { closed: true, showHidden: false }]);
  void plugin.proseSnapshotSheetPrint(NOTE, toast.versionId, "", toast.print);
  await settle();
  assert.deepEqual([calls.keeps[1].options.snapshotId, calls.keeps[1].options.closed], [V1, true]);
  assert.equal(calls.notices.at(-1), "Printing the kept text…");
});

test("Shift+Enter keeps Markdown only, and an option asks bob again", async () => {
  const subject = albumSubject();
  const { sheet, calls } = await openSheet({ active: TRACK, subject });
  assert.equal(sheet.snapshotEls.shell.getAttribute("data-species"), "track");
  assert.equal(sheet.snapshotEls.kicker.querySelector(".bob-property-card-identity-word").textContent, "Track");
  assert.equal(sheet.snapshotEls.kicker.querySelector(".bob-snapshot-sheet-crumb").textContent, "Eat", "the album the page belongs to");
  calls.previews[0].resolve(typed("preview-album"));
  await settle();
  const painted = rows(sheet);
  assert.match(painted.version[1], /^1 edited since v1, /);
  assert.deepEqual({ ...painted, version: painted.version[0] }, {
    keeps: ["Keeps", "the whole album · 3 records"],
    version: "v2",
    prints: ["Prints", "What · unchanged since v1"],
    third: ["Task", "goes to Area"],
    options: ["showHidden=false"],
  });
  const box = sheet.snapshotEls.options.querySelector("[data-snapshot-option]");
  box.checked = true;
  box.dispatchEvent({ type: "change" });
  assert.equal(sheet.snapshotEls.shell.getAttribute("data-state"), "loading", "options change what prints");
  assert.equal(calls.previews[1].options.showHidden, true);
  calls.previews[1].resolve(typed("preview-album"));
  await settle();
  press(sheet, "Enter", { shiftKey: true });
  await settle();
  assert.deepEqual([calls.keeps[0].target, calls.keeps[0].options.markdownOnly, calls.keeps[0].options.showHidden], [TRACK, true, true]);
});

test("an unread copy of this page gets one quiet line", async () => {
  const raw = clone(reports.list.subjects[0]);
  raw.versions[0].readings[0].status = "ready";
  const { sheet, calls } = await openSheet({ active: TRACK, subject: H.snapshotServiceDecodeSubject(raw) });
  calls.previews[0].resolve(typed("preview-album"));
  await settle();
  assert.equal(sheet.snapshotEls.notes.textContent, "v1's What copy is still unread.");
  assert.equal(H.noteSnapshotSheetUnreadLine(albumSubject(), "eat/tracks/section/what"), "", "a read copy says nothing");
  raw.versions[0].readings[0].status = "abandoned";
  assert.equal(H.noteSnapshotSheetUnreadLine(H.snapshotServiceDecodeSubject(raw), "eat/tracks/section/what"), "", "nor does an abandoned one");
});

test("a refused kind shows bob's one sentence and never opens the sheet", async () => {
  const { plugin, calls } = harness({ active: "2026/20261215.md" });
  const opened = plugin.openProseSnapshotSheet({ path: "2026/20261215.md" });
  await settle();
  assert.ok(!plugin.proseSnapshotSheetModal);
  assert.equal(calls.previews.length, 0, "nothing is saved for a refused kind");
  const sentence = "2026/20261215.md is a daily note. Daily and period notes are already dated records; vault Git keeps their history.";
  calls.asks[0].resolve(H.snapshotServiceKeepResult({ ok: false, code: "not-eligible", message: sentence, refused: true }));
  const result = await opened;
  assert.deepEqual([result.ok, result.reason], [false, "not-eligible"]);
  assert.deepEqual(calls.notices, [sentence]);
  assert.ok(!plugin.proseSnapshotSheetModal);
});

test("when bob refuses a note the plugin thought it could keep, the sheet gives way to bob's sentence", async () => {
  const { sheet, calls } = await openSheet();
  calls.previews[0].resolve(typed("refused-ref"));
  await settle();
  assert.equal(sheet.snapshotOpen, false);
  assert.equal(calls.focused, 1);
  assert.match(calls.notices[0], /is a reference note/);
  const fallbacks = [];
  const quiet = await openSheet({}, { onRefused: (refusal) => fallbacks.push(`${refusal.path}:${refusal.code}`) });
  quiet.calls.previews[0].resolve(typed("refused-ref"));
  await settle();
  assert.deepEqual([fallbacks, quiet.calls.notices], [[`${NOTE}:not-eligible`], []], "the caller's fallback replaces the notice");
  const stale = await openSheet();
  stale.calls.previews[0].resolve(typed("refused-expect"));
  await settle();
  assert.equal(stale.sheet.snapshotOpen, true, "a refusal that can pass stays in the sheet");
  assert.match(stale.sheet.snapshotEls.status.textContent, /isn't the expected text/);
});

test("quiet callers get an answer instead of a notice", async () => {
  const refused = harness({ active: "mail/thread.md" });
  const answer = await refused.plugin.openProseSnapshotSheet({ path: "mail/thread.md", quiet: true });
  assert.deepEqual([answer.ok, answer.reason], [false, "not-eligible"]);
  assert.deepEqual([refused.calls.asks.length, refused.calls.notices.length], [0, 0]);
  const old = harness({ available: false });
  const older = await old.plugin.openProseSnapshotSheet({ path: NOTE, quiet: true });
  assert.deepEqual([older.ok, older.reason, old.calls.notices.length], [false, "not-prose", 0]);
  const loud = await old.plugin.openProseSnapshotSheet({ path: NOTE });
  assert.equal(loud.ok, false);
  assert.deepEqual(old.calls.notices, ["Open a prose note to take a snapshot."], "an older bob behaves as today");
});

test("before bob has answered once, opening asks it first", async () => {
  let available = null;
  const { plugin, calls } = harness({ available: () => available });
  plugin.snapshotServiceEnsure = async () => { calls.ensures += 1; available = true; };
  const doc = new Document();
  const proto = H.ProseSnapshotSheetModal.prototype;
  const original = proto.open;
  proto.open = function open() { this.contentEl = doc.createElement("div"); this.onOpen(); };
  try {
    const result = await plugin.openProseSnapshotSheet({ path: NOTE });
    assert.deepEqual([result.ok, calls.ensures], [true, 1]);
  } finally {
    proto.open = original;
  }
});

test("the species badge takes the card's accent hue", () => {
  const set = [];
  const node = { setAttribute: (name, value) => set.push([name, value]), style: { setProperty: (name, value) => set.push([name, value]) } };
  assert.equal(H.noteSnapshotSheetApplyHue(node, "violet"), true);
  assert.deepEqual(set, [["data-root-hue", "violet"], ["--bob-property-card-accent", "var(--bob-area-violet, var(--interactive-accent))"]]);
  assert.equal(H.noteSnapshotSheetApplyHue(node, "url(x)"), false);
});
