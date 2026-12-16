"use strict";

// The note version sheet, its sheet reads, inert kept-text rendering, and the
// Ref Card "Printed from" strip. scripts/fixtures/snapshots/version-sheet.json
// was captured from bob-cli's `snapshot_diff_v1` build (`bob snapshots list`,
// `diff -f json`, and `show`) over a scratch vault: an album eat.md (records
// r1-r7, track pages), a project work/ship.md, and a note notes/host.md, each
// kept twice (r1 edited and r7 added in v2; a task closed and one replaced;
// the note's words and status edited), and r7 edited live after v2.
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { H, Document, makeBeatsPlugin, reset: resetSharedHarness } = require("./beats-harness.cjs");

const fixture = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "snapshots", "version-sheet.json"), "utf8"));
const LIST = H.snapshotServiceDecodeList(JSON.stringify(fixture.list)).report;
const ids = (subject) => LIST.bySubject.get(subject).versions.map((version) => version.id);
const [EAT1, EAT2] = ids("eat.md");
const [SHIP1, SHIP2] = ids("work/ship.md");
const [HOST1, HOST2] = ids("notes/host.md");
const TRACK = "eat/tracks/section/what";
const settle = async (rounds = 4) => {
  for (let index = 0; index < rounds; index += 1) await new Promise((resolve) => setImmediate(resolve));
};

function reset() {
  H.cabinetSnapshotsResetForTests();
  resetSharedHarness();
}

// bob's answers for the sheet, keyed the way the sheet asks.
const DIFFS = new Map([
  [JSON.stringify(["eat.md", EAT1, EAT1, false]), fixture.diffs["contents-album"]],
  [JSON.stringify([`${TRACK}.md`, EAT2, EAT2, false]), fixture.diffs["contents-track"]],
  [JSON.stringify(["eat.md", EAT1, EAT2, false]), fixture.diffs["in-album"]],
  [JSON.stringify(["eat.md", EAT2, "", false]), fixture.diffs["since-album"]],
  [JSON.stringify(["eat/r1.md", EAT1, EAT2, false]), fixture.diffs["in-record"]],
  [JSON.stringify(["work/ship.md", SHIP1, SHIP2, false]), fixture.diffs["in-project"]],
  [JSON.stringify(["notes/host.md", HOST1, HOST2, false]), fixture.diffs["in-note"]],
  [JSON.stringify(["notes/host.md", HOST1, "", true]), fixture.diffs["since-note-stdin"]],
]);
const SHOWS = new Map([
  [JSON.stringify(["eat.md", EAT1, "eat/r1.md"]), fixture.shows["show-r1"]],
  [JSON.stringify(["eat/r1.md", EAT1, ""]), fixture.shows["show-record"]],
  [JSON.stringify(["work/ship.md", SHIP1, ""]), fixture.shows["show-project"]],
]);

const HOST_KEPT = "---\nstatus: draft\n---\n# Host\n\nOne two three.\n\n- [ ] a task\n- [x] a done task\n\n```dataview\nLIST FROM \"notes\"\n```\n\nNow `= this.file.name` and `$= dv.current()`.\n\n![[part]]\n\nSee [[ship|the ship]] and [[old name]] and [the site](https://example.com).\n";

function makePlugin({ report = LIST, buffers = {}, frontmatter = {} } = {}) {
  const { plugin, calls } = makeBeatsPlugin();
  const reads = { shows: [], diffs: [], opened: [] };
  plugin.snapshotServiceActive = true;
  plugin.snapshotServiceReport = report;
  plugin.proseNoteCardSnapshot = () => null;
  plugin.homeCardOpenPath = (target) => { reads.opened.push(target); return true; };
  plugin.snapshotServiceShow = async (note, id, options = {}) => {
    reads.shows.push([note, id, options.file || ""]);
    if (note === "notes/host.md" && id === HOST1) return { ok: true, text: HOST_KEPT };
    const text = SHOWS.get(JSON.stringify([note, id, options.file || ""]));
    return typeof text === "string" ? { ok: true, text } : { ok: false, code: "refused", message: `no kept ${note}` };
  };
  plugin.snapshotServiceDiff = async (note, options = {}) => {
    reads.diffs.push([note, options.from || "", options.to || "", typeof options.stdin === "string" ? options.stdin : null]);
    const report = DIFFS.get(JSON.stringify([note, options.from || "", options.to || "", typeof options.stdin === "string"]));
    return report ? { ok: true, report } : { ok: false, code: "refused", message: `no comparison for ${note}` };
  };
  const leaves = Object.entries(buffers).map(([file, text]) => ({ view: { file: { path: file }, editor: { getValue: () => text } } }));
  plugin.app.workspace.getLeavesOfType = (type) => (type === "markdown" ? leaves : []);
  plugin.app.vault.getAbstractFileByPath = (file) => (frontmatter[file] ? { path: file } : null);
  plugin.app.metadataCache.getFileCache = (file) => (frontmatter[file?.path] ? { frontmatter: frontmatter[file.path] } : null);
  return { plugin, calls, reads };
}

function openSheet(plugin, data, versionId, view = "") {
  const doc = new Document();
  const modal = new H.NoteSnapshotVersionModal(plugin.app, { plugin, data, versionId, view });
  modal.contentEl = doc.createElement("div");
  modal.modalEl = doc.createElement("div");
  modal.open = () => modal.onOpen();
  modal.close = () => {
    modal.closed = true;
    modal.onClose();
  };
  plugin.proseSnapshotVersionModal = modal;
  modal.open();
  return { modal, doc };
}

function key(modal, name, extra = {}) {
  return modal.snapshotHandleKeydown({
    key: name, target: modal.contentEl, preventDefault() {}, stopPropagation() {}, ...extra,
  });
}

const texts = (root, selector) => root.querySelectorAll(selector).map((node) => node.textContent);

// ---- Sheet reads: `bob snapshots show` and `bob snapshots diff -f json` ----

function fakeSpawn(answers) {
  const runs = [];
  return {
    runs,
    spawn(binary, args) {
      const child = new EventEmitter();
      child.stdout = new EventEmitter();
      child.stderr = new EventEmitter();
      const run = { binary, args, input: null };
      child.stdin = { end(input) { run.input = input; } };
      child.kill = () => {};
      runs.push(run);
      const [stdout, code, stderr] = answers.shift();
      setImmediate(() => {
        if (stderr) child.stderr.emit("data", Buffer.from(stderr));
        child.stdout.emit("data", Buffer.from(stdout));
        child.emit("close", code);
      });
      return child;
    },
  };
}

function readsPlugin(capabilities = ["snapshots_v1", "snapshot_write_v1", "snapshot_diff_v1"]) {
  const { plugin } = makeBeatsPlugin();
  plugin.snapshotServiceActive = true;
  plugin.snapshotServiceReport = { ...LIST, capabilities };
  plugin.apiStatsBobPath = () => ({ path: "/opt/bob", source: "config" });
  plugin.app.vault.adapter = { getBasePath: () => "/vault" };
  return plugin;
}

test("sheet reads build bob's show and diff arguments", () => {
  assert.deepEqual(H.snapshotServiceShowArgs("eat.md", EAT1), ["snapshots", "show", "eat.md", EAT1]);
  assert.deepEqual(H.snapshotServiceShowArgs("eat.md", EAT1, { file: "eat/r1.md" }), ["snapshots", "show", "eat.md", EAT1, "-F", "eat/r1.md"]);
  assert.deepEqual(H.snapshotServiceDiffArgs("eat.md", { from: EAT1, to: EAT2 }), ["snapshots", "diff", "eat.md", EAT1, EAT2, "-f", "json"]);
  assert.deepEqual(H.snapshotServiceDiffArgs("notes/host.md", { from: HOST1, stdin: "x" }), ["snapshots", "diff", "notes/host.md", HOST1, "-s", "-f", "json"]);
  assert.deepEqual(H.snapshotServiceDiffArgs("eat.md", { from: EAT2 }), ["snapshots", "diff", "eat.md", EAT2, "-f", "json"]);
});

test("show and diff decode bob's real answers and refusals", () => {
  assert.deepEqual(H.snapshotServiceDecodeShow(fixture.shows["show-r1"], { exitCode: 0 }), { ok: true, text: fixture.shows["show-r1"] });
  assert.deepEqual(H.snapshotServiceDecodeShow("", { exitCode: 2, stderr: fixture.errors["show-missing"] }), {
    ok: false, code: "refused", message: "\"v9\" is not a kept version of eat.md; run `bob snapshots list eat`",
  });
  const decoded = H.snapshotServiceDecodeDiff(JSON.stringify(fixture.diffs["in-album"]), { exitCode: 0 });
  assert.equal(decoded.ok, true);
  assert.equal(decoded.report.engine, "records");
  const refused = H.snapshotServiceDecodeDiff(JSON.stringify(fixture.diffs["refused-stdin"]), { exitCode: 2 });
  assert.equal(refused.ok, false);
  assert.equal(refused.code, "stdin-unsupported");
  assert.equal(H.snapshotServiceDecodeDiff("not json", { stderr: "bob snapshots diff: boom" }).message, "boom");
  assert.equal(H.snapshotServiceDecodeDiff(JSON.stringify({ ...fixture.diffs["in-album"], engine: "pixels" })).code, "bad-shape");
  assert.equal(H.snapshotServiceDecodeDiff(JSON.stringify({ ...fixture.diffs["in-album"], capabilities: ["snapshots_v1"] })).code, "capability-missing");
});

test("show and diff spawn bob once each, pass a buffer on stdin, and gate on snapshot_diff_v1", async () => {
  reset();
  const plugin = readsPlugin();
  const bob = fakeSpawn([
    [fixture.shows["show-r1"], 0, ""],
    [JSON.stringify(fixture.diffs["since-note-stdin"]), 0, ""],
  ]);
  const shown = await plugin.snapshotServiceShow("eat", EAT1, { file: "eat/r1.md", childProcess: bob });
  assert.deepEqual(shown, { ok: true, text: fixture.shows["show-r1"] });
  assert.deepEqual(bob.runs[0].args, ["snapshots", "show", "eat.md", EAT1, "-F", "eat/r1.md"]);
  assert.equal(bob.runs[0].binary, "/opt/bob");
  const compared = await plugin.snapshotServiceDiff("notes/host.md", { from: HOST1, stdin: "# live\n", childProcess: bob });
  assert.equal(compared.ok, true);
  assert.equal(compared.report.engine, "words");
  assert.deepEqual(bob.runs[1].args, ["snapshots", "diff", "notes/host.md", HOST1, "-s", "-f", "json"]);
  assert.equal(bob.runs[1].input, "# live\n");

  const older = readsPlugin(["snapshots_v1", "snapshot_write_v1"]);
  const idle = fakeSpawn([]);
  assert.equal(older.snapshotServiceCanCompare(), false);
  assert.equal((await older.snapshotServiceDiff("eat.md", { from: EAT1, childProcess: idle })).code, "unsupported");
  assert.equal((await plugin.snapshotServiceDiff("eat.md", { to: EAT2, stdin: "x", childProcess: idle })).code, "bad-request");
  assert.equal(idle.runs.length, 0, "neither refusal started bob");
  const api = plugin.snapshotServiceApi();
  assert.equal(typeof api.show, "function");
  assert.equal(typeof api.diff, "function");
  assert.equal(api.canCompare(), true);
});

// ---- Inert kept text ----

test("kept text renders inert: no query runs, no task toggles, no live embed, links stay as written", () => {
  const doc = new Document();
  const page = H.snapshotInertRender(doc, HOST_KEPT);
  assert.equal(page.getAttribute("data-inert"), "page");
  assert.equal(page.querySelectorAll("input").length, 0, "no checkbox to toggle");
  assert.equal(page.querySelectorAll("a").length, 0, "no link navigates or resolves");
  assert.deepEqual(texts(page, ".bob-snapshot-inert-task"), ["☐", "☑"]);
  assert.deepEqual(page.querySelectorAll(".bob-snapshot-inert-task").map((node) => node.getAttribute("aria-label")), ["open task", "done task"]);
  const query = page.querySelector(".bob-snapshot-inert-fence");
  assert.ok(query.classList.contains("is-query"));
  assert.equal(query.querySelector("p").textContent, "dataview query · not run in a kept version");
  assert.equal(query.querySelector("code").textContent, "LIST FROM \"notes\"");
  assert.deepEqual(texts(page, ".bob-snapshot-inert-code"), ["= this.file.name", "$= dv.current()"], "inline queries stay code");
  const embed = page.querySelector("[data-inert=\"embed\"]");
  assert.equal(embed.tagName, "SPAN");
  assert.equal(embed.textContent, "⧉ part");
  const links = page.querySelectorAll("[data-inert=\"link\"]");
  assert.deepEqual(links.map((node) => [node.tagName, node.textContent, node.getAttribute("title")]), [
    ["SPAN", "the ship", "[[ship|the ship]]"],
    ["SPAN", "old name", "[[old name]]"],
    ["SPAN", "the site", "https://example.com"],
  ]);
  assert.equal(page.querySelector("details.bob-snapshot-inert-properties").querySelector("pre").textContent, "status: draft");
  assert.equal(page.querySelector("h1").textContent, "Host");
});

test("inert inline text keeps emphasis, nesting, and snake_case words", () => {
  const doc = new Document();
  const line = H.snapshotInertAppendInline(doc, doc.createElement("p"), "a **bold _and italic_** word, ~~gone~~, ==lit==, and snake_case_name");
  assert.equal(line.textContent, "a bold and italic word, gone, lit, and snake_case_name");
  assert.equal(line.querySelector("strong").querySelector("em").textContent, "and italic");
  assert.equal(line.querySelector("del").textContent, "gone");
  assert.equal(line.querySelector("mark").textContent, "lit");
  assert.equal(line.querySelectorAll("em").length, 1, "snake_case is not italic");
});

// ---- The version sheet ----

test("an album opens Contents-first: grouped titles, bodies fetched once when opened", async () => {
  reset();
  const { plugin, reads } = makePlugin();
  const data = H.cabinetSnapshotsSubjectData(plugin, "eat.md", "album");
  const { modal } = openSheet(plugin, data, EAT1);
  assert.equal(modal.snapshotView, "contents");
  assert.deepEqual(modal.snapshotAvailableViews(), ["contents", "since", "in"]);
  await settle();
  assert.deepEqual(reads.diffs, [["eat.md", EAT1, EAT1, null]], "Contents is the version compared with itself");
  const body = modal.snapshotBodyEl;
  assert.equal(body.getAttribute("aria-label"), "Contents, version 1");
  assert.equal(body.querySelector(".bob-snapshot-records-summary").textContent, "6 records");
  assert.deepEqual(texts(body, ".bob-snapshot-contents-group"), ["🧱 What", "📜 Macros", "🧩 Inner", "✨ Extra", "📦 Box"]);
  assert.deepEqual(texts(body, ".bob-snapshot-record-title"), [
    "Nested Album", "What Extra", "What Full", "What Row", "Macros Card", "Inner Card", "Box Card",
  ]);
  assert.equal(reads.shows.length, 0, "no body is fetched until a row opens");
  const full = body.querySelector("[data-record-path=\"eat/r1.md\"]");
  const toggle = full.querySelector(".bob-snapshot-record-toggle");
  assert.equal(toggle.getAttribute("aria-expanded"), "false");
  toggle.click();
  await settle();
  assert.equal(toggle.getAttribute("aria-expanded"), "true");
  assert.deepEqual(reads.shows, [["eat.md", EAT1, "eat/r1.md"]]);
  assert.match(full.querySelector("[data-inert=\"page\"]").textContent, /Every loop ends here\./);
  toggle.click();
  toggle.click();
  await settle();
  assert.equal(reads.shows.length, 1, "an opened body is kept");
  modal.close();
});

test("an album's Changes since and Changes in are record-level, with edited records expanding", async () => {
  reset();
  const { plugin, reads } = makePlugin();
  const data = H.cabinetSnapshotsSubjectData(plugin, "eat.md", "album");
  const { modal } = openSheet(plugin, data, EAT2, "since");
  await settle();
  assert.deepEqual(reads.diffs, [["eat.md", EAT2, "", null]], "an album compares with its saved files, no stdin");
  const body = modal.snapshotBodyEl;
  assert.equal(body.querySelector(".bob-snapshot-records-summary").textContent, "7 records · ✎ 1 edited · = 6 unchanged");
  const edited = body.querySelector("[data-record-state=\"edited\"]");
  assert.equal(edited.getAttribute("data-record-path"), "eat/r7.md");
  assert.equal(edited.querySelector(".bob-snapshot-record-mark").getAttribute("aria-label"), "edited");
  assert.equal(edited.querySelector(".bob-snapshot-record-toggle").getAttribute("aria-expanded"), "false");
  assert.ok(edited.querySelector(".bob-snapshot-record-body").hasAttribute("hidden"));
  edited.querySelector(".bob-snapshot-record-toggle").click();
  assert.equal(edited.querySelector(".bob-snapshot-record-body").hasAttribute("hidden"), false);
  assert.equal(edited.querySelector("ins").textContent.trim(), "useful");
  assert.equal(body.querySelectorAll("[data-record-state=\"unchanged\"]").length, 0, "unchanged records fold into the count");

  key(modal, "Tab");
  assert.equal(modal.snapshotView, "in");
  await settle();
  assert.deepEqual(reads.diffs.slice(-1), [["eat.md", EAT1, EAT2, null]]);
  assert.equal(body.querySelector(".bob-snapshot-records-summary").textContent, "7 records · ＋ 1 added · ✎ 1 edited · = 5 unchanged");
  assert.deepEqual(body.querySelectorAll(".bob-snapshot-record").map((row) => row.getAttribute("data-record-state")), ["added", "edited"]);
  key(modal, "Tab");
  assert.equal(modal.snapshotView, "contents");
  key(modal, "[");
  assert.equal(modal.snapshotCurrentVersion().id, EAT1);
  key(modal, "Tab");
  key(modal, "Tab");
  assert.equal(modal.snapshotView, "in");
  await settle();
  assert.equal(modal.snapshotStatusEl.textContent, "This is the first version.");
  key(modal, "q");
  assert.equal(modal.closed, true);
});

test("a track sheet lists only its records; a record sheet opens on its text and auto-expands its diff", async () => {
  reset();
  const frontmatter = { [`${TRACK}.md`]: { type: "[[track]]", title: "What" }, "eat/r1.md": { type: "[[record]]", title: "What Full" } };
  const { plugin, reads } = makePlugin({ frontmatter });
  const album = LIST.bySubject.get("eat.md");
  const trackData = { source: "service", path: `${TRACK}.md`, subject: album, kind: "album", target: TRACK, versions: album.versions, live: album.live };
  const track = openSheet(plugin, trackData, EAT2);
  assert.equal(track.modal.snapshotPath, `${TRACK}.md`, "bob scopes every command to the track page");
  assert.equal(track.modal.snapshotView, "contents");
  assert.equal(track.modal.contentEl.querySelector(".bob-note-snapshot-sheet-kicker").textContent, "Album · What · album history");
  await settle();
  assert.deepEqual(reads.diffs, [[`${TRACK}.md`, EAT2, EAT2, null]]);
  assert.equal(track.modal.snapshotBodyEl.querySelector(".bob-snapshot-records-summary").textContent, "What · 6 records");
  assert.equal(track.modal.snapshotBodyEl.querySelector("[data-record-path=\"eat/r5.md\"]"), null, "Box is not in What");
  track.modal.close();

  const recordData = { ...trackData, path: "eat/r1.md", target: "eat/r1" };
  const record = openSheet(plugin, recordData, EAT1);
  assert.equal(record.modal.snapshotView, "full", "a record opens on its own text");
  assert.deepEqual(record.modal.snapshotAvailableViews(), ["full", "since", "in"]);
  await settle();
  assert.deepEqual(reads.shows.slice(-1), [["eat/r1.md", EAT1, ""]]);
  assert.match(record.modal.snapshotBodyEl.textContent, /Every loop ends here\./);
  record.modal.snapshotStep(1);
  key(record.modal, "Tab");
  key(record.modal, "Tab");
  assert.equal(record.modal.snapshotView, "in");
  await settle();
  const edited = record.modal.snapshotBodyEl.querySelector("[data-record-state=\"edited\"]");
  assert.equal(edited.querySelector(".bob-snapshot-record-toggle").getAttribute("aria-expanded"), "true", "a record's one diff is open");
  record.modal.close();
});

test("a project opens on its frozen outline and compares as bob's labelled text diff", async () => {
  reset();
  const { plugin, reads } = makePlugin();
  const data = H.cabinetSnapshotsSubjectData(plugin, "work/ship.md", "project");
  const { modal } = openSheet(plugin, data, SHIP1);
  assert.equal(modal.snapshotView, "outline");
  assert.deepEqual(modal.snapshotViewSpecs().map(([name, label]) => [name, label]), [
    ["outline", "Outline"], ["since", "Changes since"], ["in", "Changes in"],
  ]);
  await settle();
  assert.deepEqual(reads.shows, [["work/ship.md", SHIP1, ""]]);
  const outline = modal.snapshotBodyEl.querySelector("[data-inert=\"page\"]");
  assert.deepEqual(texts(outline, ".bob-snapshot-inert-task"), ["☐", "☐", "☑"]);
  assert.equal(outline.querySelectorAll("input").length, 0);
  key(modal, "]");
  key(modal, "Tab");
  key(modal, "Tab");
  await settle();
  assert.deepEqual(reads.diffs, [["work/ship.md", SHIP1, SHIP2, null]]);
  const diff = modal.snapshotBodyEl.querySelector(".bob-snapshot-text-diff");
  assert.equal(diff.querySelector(".bob-snapshot-diff-label").querySelector("strong").textContent, "Text diff · archived tasks appear as removed");
  assert.deepEqual(texts(diff, "del.bob-snapshot-text-line"), ["− - [ ] write the post", "− - [x] draft the outline"]);
  assert.deepEqual(texts(diff, "ins.bob-snapshot-text-line"), ["+ - [x] write the post", "+ - [ ] announce it"]);
  modal.close();
});

test("an ordinary note compares its unsaved buffer, and its full text renders inert", async () => {
  reset();
  const live = "---\nstatus: ready\n---\n# Host\n\nOne two four, and five.\n";
  const { plugin, reads } = makePlugin({ buffers: { "notes/host.md": live } });
  const data = H.cabinetSnapshotsSubjectData(plugin, "notes/host.md", "") || {
    source: "service", path: "notes/host.md", subject: LIST.bySubject.get("notes/host.md"), kind: "note", target: "",
    versions: LIST.bySubject.get("notes/host.md").versions, live: LIST.bySubject.get("notes/host.md").live,
  };
  const { modal } = openSheet(plugin, data, HOST1);
  assert.equal(modal.snapshotView, "full");
  await settle();
  const page = modal.snapshotBodyEl.querySelector("[data-inert=\"page\"]");
  assert.ok(page, "kept text never goes through Obsidian's renderer");
  assert.equal(modal.snapshotBodyEl.querySelector(".bob-prose-snapshot-source"), null);
  key(modal, "Tab");
  await settle();
  assert.deepEqual(reads.diffs, [["notes/host.md", HOST1, "", live]], "the editor's text goes on stdin");
  assert.deepEqual(texts(modal.snapshotBodyEl, ".bob-prose-snapshot-diff-title"), ["## Properties", "## Host"]);
  key(modal, "Tab");
  key(modal, "Tab");
  key(modal, "Tab");
  await settle();
  assert.equal(reads.diffs.length, 1, "an unchanged buffer reuses its comparison");
  modal.close();
});

test("without snapshot_diff_v1 a sheet shows only its text; a not-kept row opens its reading copy", async () => {
  reset();
  const { plugin } = makePlugin({ report: { ...LIST, capabilities: ["snapshots_v1", "snapshot_write_v1"] } });
  const album = LIST.bySubject.get("eat.md");
  const data = { source: "service", path: "eat.md", subject: album, kind: "album", target: "", versions: album.versions, live: album.live };
  const { modal } = openSheet(plugin, data, EAT1);
  assert.deepEqual(modal.snapshotAvailableViews(), ["full"]);
  assert.equal(modal.snapshotView, "full");
  modal.close();
  assert.equal(H.snapshotVersionOpen(plugin, data, { id: "ref:x", ordinal: 1, text: "not_kept" }), false);
});

test("a kept cabinet row opens the version sheet on its own page", () => {
  reset();
  const { plugin, reads } = makePlugin();
  const doc = new Document();
  const container = doc.createElement("div");
  H.cabinetSnapshotsBuildBody(plugin, { path: "work/ship.md", species: "project", container });
  const row = container.querySelector(`[data-snapshot-id="${SHIP2}"]`);
  assert.match(row.getAttribute("aria-label"), /^Open v2 /);
  row.click();
  const modal = plugin.proseSnapshotVersionModal;
  assert.ok(modal instanceof H.NoteSnapshotVersionModal);
  assert.equal(modal.snapshotCurrentVersion().id, SHIP2);
  assert.deepEqual(reads.opened, []);
});

// ---- The Ref Card "Printed from" strip ----

const ALBUM = "blog.md";
const CLOSE = "blog/tracks/section/close";
const V1 = "ref:ref/notes/blog_album_261208.md";
const V2 = "2026-12-14_2102--3b9e00000000";
const V3 = "2026-12-15_0940--8c1d00000000";
const day = (iso) => new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).format(new Date(iso));

function stripReport({ closeChanged = false } = {}) {
  return H.snapshotServiceDecodeList(JSON.stringify({
    schema_version: 1,
    command: "snapshots.list",
    capabilities: ["snapshots_v1", "snapshot_write_v1", "snapshot_diff_v1"],
    subjects: [
      {
        subject: ALBUM, kind: "album",
        versions: [
          { id: V1, ordinal: 1, captured: "2026-12-08T18:20:00-05:00", text: "not_kept", reference: "ref/notes/blog_album_261208.md",
            readings: [{ path: "ref/notes/blog_album_261208.md", target: "blog", options: [], status: "read" }] },
          { id: V2, ordinal: 2, captured: "2026-12-14T21:02:00-05:00", mode: "reading", text: "kept", store: "notes",
            readings: [{ path: "ref/notes/blog_close_261214.md", target: CLOSE, options: [], status: "read" }] },
          { id: V3, ordinal: 3, captured: "2026-12-15T09:40:00-05:00", mode: "markdown_only", text: "kept", store: "notes", readings: [] },
        ],
        live: {
          changed: true,
          targets: { blog: { changed: true }, [CLOSE]: closeChanged ? { changed: true } : { changed: false, unchanged_since: V2 } },
        },
      },
      {
        subject: "work/ship.md", kind: "project",
        versions: [
          { id: "2026-12-13_1000--aaaaaaaaaaaa", ordinal: 1, captured: "2026-12-13T10:00:00-05:00", mode: "reading", text: "kept", store: "notes",
            readings: [{ path: "ref/notes/ship_261213.md", target: "work/ship", options: [], status: "wip" }] },
          { id: "2026-12-15_0940--bbbbbbbbbbbb", ordinal: 2, captured: "2026-12-15T09:40:00-05:00", mode: "reading", text: "kept", store: "notes",
            readings: [{ path: "ref/notes/ship_261215.md", target: "work/ship", options: [], status: "" }] },
        ],
        live: { changed: true, targets: { "work/ship": { changed: true } } },
      },
    ],
  })).report;
}

test("the strip names the version a copy printed from and where its page stands now", () => {
  reset();
  const { plugin } = makePlugin({ report: stripReport() });
  const close = H.refNoteCardPrintedFromModel(plugin, "ref/notes/blog_close_261214.md");
  assert.equal(H.refNoteCardPrintedFromText(close), `PRINTED FROM v2 · ${day("2026-12-14T21:02:00-05:00")} · unchanged since`,
    "an album version kept for another record leaves Close unchanged");
  assert.equal(close.compare, true);
  const album = H.refNoteCardPrintedFromModel(plugin, "ref/notes/blog_album_261208.md");
  assert.equal(H.refNoteCardPrintedFromText(album), `PRINTED FROM v1 · ${day("2026-12-08T18:20:00-05:00")} · text not kept`);
  assert.equal(album.compare, false, "text never kept has nothing to compare");
  const ship = H.refNoteCardPrintedFromModel(plugin, "ref/notes/ship_261213.md");
  assert.equal(H.refNoteCardPrintedFromText(ship), `PRINTED FROM v1 · ${day("2026-12-13T10:00:00-05:00")} · 1 newer version`);
  const latest = H.refNoteCardPrintedFromModel(plugin, "ref/notes/ship_261215.md");
  assert.equal(H.refNoteCardPrintedFromText(latest), `PRINTED FROM v2 · ${day("2026-12-15T09:40:00-05:00")} · edited since`);
  plugin.snapshotServiceReport = stripReport({ closeChanged: true });
  assert.equal(H.refNoteCardPrintedFromModel(plugin, "ref/notes/blog_close_261214.md").details[1], "1 newer version");
  assert.equal(H.refNoteCardPrintedFromModel(plugin, "ref/notes/other.md"), null, "no history, no strip");
  plugin.snapshotServiceReport = { ...stripReport(), capabilities: ["snapshots_v1"] };
  assert.equal(H.refNoteCardPrintedFromModel(plugin, "ref/notes/blog_close_261214.md"), null, "an older bob shows nothing");
});

test("painting the strip starts no bob, and Changes since opens the version on its comparison", () => {
  reset();
  const { plugin, reads } = makePlugin({ report: stripReport() });
  let spawns = 0;
  plugin.snapshotServiceFetch = () => { spawns += 1; return Promise.resolve(null); };
  const model = plugin.refNoteCardPrintedFrom("ref/notes/blog_close_261214.md");
  const doc = new Document();
  let asked = 0;
  const strip = H.refNoteCardPrintedFromEl(doc, model, { onOpenPrintedFrom: () => { asked += 1; } });
  assert.equal(strip.textContent, `PRINTED FROM v2 · ${day("2026-12-14T21:02:00-05:00")} · unchanged since · Changes since`);
  assert.equal(strip.getAttribute("data-ref-printed-from"), V2);
  strip.querySelector(".bob-ref-card-printed-from-changes").click();
  assert.equal(asked, 1);
  const notKept = H.refNoteCardPrintedFromEl(doc, plugin.refNoteCardPrintedFrom("ref/notes/blog_album_261208.md"), {});
  assert.equal(notKept.querySelector("button"), null);
  assert.equal(spawns + reads.shows.length + reads.diffs.length, 0, "painting read only the cache");

  assert.equal(plugin.refNoteCardOpenPrintedFrom("ref/notes/blog_close_261214.md"), true);
  const modal = plugin.proseSnapshotVersionModal;
  assert.ok(modal instanceof H.NoteSnapshotVersionModal);
  assert.equal(modal.snapshotView, "since");
  assert.equal(modal.snapshotPath, `${CLOSE}.md`);
  assert.deepEqual(modal.snapshotData.versions.map((version) => version.id), [V2], "the Close sheet steps through Close's prints");
  assert.equal(plugin.refNoteCardOpenPrintedFrom("ref/notes/blog_album_261208.md"), false);
  assert.notEqual(H.refNoteCardPrintedFromDigest(model), H.refNoteCardPrintedFromDigest(plugin.refNoteCardPrintedFrom("ref/notes/ship_261213.md")));
  assert.equal(H.refNoteCardPrintedFromDigest(null), "");
});

test("a new list repaints Ref Cards, and unbinding stops it", () => {
  reset();
  const { plugin } = makePlugin({ report: stripReport() });
  plugin.snapshotServiceSubscribers = new Set();
  let refreshes = 0;
  plugin.scheduleRefNoteCardRefresh = () => { refreshes += 1; };
  assert.equal(plugin.refNoteCardPrintedFromBind(), true);
  assert.equal(plugin.refNoteCardPrintedFromBind(), false, "one subscription");
  plugin.snapshotServiceNotify("report");
  plugin.snapshotServiceNotify("printing");
  assert.equal(refreshes, 1, "only a new list can move a strip");
  plugin.refNoteCardPrintedFromUnbind();
  plugin.snapshotServiceNotify("report");
  assert.equal(refreshes, 1);
});

test("version sheet CSS marks line diffs, tasks, and links without relying on color", () => {
  const css = fs.readFileSync(path.join(__dirname, "..", "plugins", "bob-ledger-tools", "styles.css"), "utf8");
  const rule = (selector) => {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const match = css.match(new RegExp(`(?:^|\\n)${escaped} \\{[^}]*\\}`));
    assert.ok(match, `missing rule ${selector}`);
    return match[0];
  };
  assert.match(rule(".bob-snapshot-text-line.is-insert"), /font-weight:\s*700/);
  assert.match(rule(".bob-snapshot-text-line.is-delete"), /text-decoration:\s*line-through/);
  assert.match(rule(".bob-snapshot-inert-link"), /cursor:\s*text/);
  assert.match(rule(".bob-snapshot-inert-li"), /var\(--bob-snapshot-inert-depth/);
  assert.match(rule(".bob-snapshot-record-body[hidden]"), /display:\s*none/);
  assert.match(rule(".bob-ref-card-printed-from"), /flex:\s*1 0 100%/);
  assert.match(css, /@media \(forced-colors: active\)[^@]*bob-snapshot-text-line\.is-delete[^}]*line-through/);
});
