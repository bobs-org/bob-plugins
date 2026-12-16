"use strict";

// The shared SnapshotService against real `bob snapshots` reports.
// scripts/fixtures/snapshots/reports.json was captured from bob-cli's
// `snapshot_write_v1` build (`bob snapshots list` and `bob snapshots keep`)
// over a scratch vault that is its own Git root, with BOB_NOW fixed: a note
// with an embed (`notes/host.md`), an album `eat.md` with three records and a
// `what` track page, one reading copy of the track, and one old reading copy
// of the note whose text was never kept.
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");

const platform = { isDesktopApp: true };
const originalLoad = Module._load;
Module._load = function loadWithStubs(request, parent, isMain) {
  if (request === "obsidian") return {
    MarkdownView: class {}, Modal: class {}, Notice: class {}, Plugin: class {},
    PluginSettingTab: class {}, Setting: class {},
    Platform: platform, normalizePath: (v) => v, parseYaml: () => ({}),
  };
  if (request === "@codemirror/state") return {};
  if (request === "@codemirror/view") return {};
  return originalLoad.call(this, request, parent, isMain);
};
let LedgerToolsPlugin;
try {
  LedgerToolsPlugin = require("../plugins/bob-ledger-tools/main.js");
} finally {
  Module._load = originalLoad;
}
const { helpers: L } = LedgerToolsPlugin;
const fixture = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "snapshots", "reports.json"), "utf8"));
const { reports } = fixture;
const LIST = JSON.stringify(reports.list);
const KEPT_NOTE = JSON.parse(fixture.stderr["keep-note"].trim());
const KEPT_ALBUM = JSON.parse(fixture.stderr["keep-album"].trim());
const settle = async (rounds = 3) => {
  for (let index = 0; index < rounds; index += 1) await new Promise((resolve) => setImmediate(resolve));
};

// `bob snapshots keep` double. Each run is held until the test finishes it.
function fakeBob() {
  const runs = [];
  return {
    runs,
    spawn(binary, args) {
      const child = new EventEmitter();
      child.stdout = new EventEmitter();
      child.stderr = new EventEmitter();
      child.stdin = { end() {} };
      child.kill = () => {};
      runs.push({
        binary, args,
        kept: (event) => child.stderr.emit("data", Buffer.from(`${JSON.stringify(event)}\n`)),
        finish: (report, code = 0) => {
          child.stdout.emit("data", Buffer.from(typeof report === "string" ? report : JSON.stringify(report)));
          child.emit("close", code);
        },
      });
      return child;
    },
  };
}

// `bob snapshots list` double for bobSpawnJson's execFile.
function fakeList() {
  const calls = [];
  const execFile = (binary, args, options, callback) => {
    calls.push({ binary, args, options, callback });
    return { stdin: null };
  };
  const answer = (index, stdout, { code = 0, stderr = "" } = {}) => {
    const error = code ? Object.assign(new Error("exit"), { code }) : null;
    calls[index].callback(error, stdout, stderr);
  };
  return { calls, execFile, answer };
}

function fakeTimers() {
  const timers = new Map();
  let next = 1;
  return {
    timers,
    setTimeout(callback, delay) { const id = next++; timers.set(id, { callback, delay }); return id; },
    clearTimeout(id) { timers.delete(id); },
    fire() {
      const pending = [...timers.entries()];
      timers.clear();
      for (const [, timer] of pending) timer.callback();
      return pending.map(([, timer]) => timer.delay);
    },
  };
}

// A vault with editors. `files` is the disk; `editors` the open buffers.
function makeService({ files = {}, editors = {}, frontmatter = {}, saveFails = [], layoutReady = true } = {}) {
  const disk = { ...files };
  const saves = [];
  const leaves = Object.entries(editors).map(([file, text]) => {
    const view = {
      file: { path: file },
      editor: { getValue: () => view.text },
      text,
      save: async () => {
        saves.push(file);
        if (!saveFails.includes(file)) disk[file] = view.text;
      },
    };
    return { view };
  });
  const handlers = new Map();
  const events = [];
  const app = {
    vault: {
      adapter: {
        getBasePath: () => "/vault",
        readBinary: async (file) => {
          if (!(file in disk)) throw new Error(`missing ${file}`);
          return Uint8Array.from(Buffer.from(disk[file], "utf8")).buffer;
        },
      },
      getAbstractFileByPath: (file) => (file in disk || file in frontmatter ? { path: file } : null),
      on: (event, handler) => { handlers.set(event, handler); return { event }; },
    },
    metadataCache: { getFileCache: (file) => (frontmatter[file?.path] ? { frontmatter: frontmatter[file.path] } : null) },
    workspace: {
      getLeavesOfType: (type) => (type === "markdown" ? leaves : []),
      getActiveViewOfType: () => null,
      onLayoutReady: (callback) => { if (layoutReady) callback(); },
    },
  };
  const plugin = Object.create(LedgerToolsPlugin.prototype);
  plugin.app = app;
  plugin.registerEvent = (ref) => { events.push(ref); };
  plugin.apiStatsBobPath = () => ({ path: "/opt/bob", source: "config" });
  plugin.statsVaultBasePath = () => "/vault";
  const timers = fakeTimers();
  plugin.snapshotServiceTimers = timers;
  const list = fakeList();
  plugin.snapshotServiceExecFile = list.execFile;
  let now = Date.parse("2026-12-15T09:10:00-05:00");
  plugin.snapshotServiceClock = () => now;
  plugin.setupSnapshotService();
  const api = plugin.snapshotServiceApi();
  return {
    plugin, api, app, disk, saves, timers, list, handlers, events, leaves,
    advance: (ms) => { now += ms; },
    emit: (event, file, oldPath) => handlers.get(event)?.({ path: file }, oldPath),
  };
}

// A service whose first list has landed.
async function readyService(options = {}) {
  const h = makeService(options);
  h.timers.fire();
  await settle();
  h.list.answer(0, options.list || LIST);
  await settle();
  return h;
}

test("bob's list decodes into subjects with their versions, readings, and live drift", () => {
  const decoded = L.snapshotServiceDecodeList(LIST, "", 0);
  assert.equal(decoded.ok, true);
  const report = decoded.report;
  assert.deepEqual([...report.capabilities], ["snapshots_v1", "snapshot_write_v1", "snapshot_diff_v1"]);
  assert.deepEqual(report.subjects.map((subject) => [subject.subject, subject.kind, subject.versions.length]), [
    ["eat.md", "album", 1],
    ["notes/host.md", "note", 2],
  ]);
  const host = report.bySubject.get("notes/host.md");
  assert.deepEqual(host.versions.map((version) => [version.ordinal, version.text]), [[1, "not_kept"], [2, "kept"]]);
  assert.equal(host.latest.label, "first cut");
  assert.deepEqual(host.latest.measure, { unit: "words", value: 10, delta: null });
  assert.equal(host.versions[0].reference, "ref/notes/host_old.md");
  const eat = report.bySubject.get("eat.md");
  assert.deepEqual(eat.live.members, { added: 0, edited: 1, removed: 0, moved: 0 });
  assert.deepEqual(eat.live.targets["eat/tracks/section/what"], { changed: false, unchangedSince: KEPT_ALBUM.id, members: null, measure: null });
  assert.ok(Object.isFrozen(eat) && Object.isFrozen(eat.versions[0]));
  assert.equal(L.snapshotServiceDecodeList(JSON.stringify(reports["list-empty"])).report.subjects.length, 0);
});

test("a track page or record finds its album's history; a reference finds its version", () => {
  const { report } = L.snapshotServiceDecodeList(LIST);
  assert.equal(L.snapshotServiceSubjectFor(report, "eat/tracks/section/what.md").subject, "eat.md");
  assert.equal(L.snapshotServiceSubjectFor(report, "eat/three").subject, "eat.md");
  assert.equal(L.snapshotServiceSubjectFor(report, "eat").subject, "eat.md");
  assert.equal(L.snapshotServiceSubjectFor(report, "notes/host.md").subject, "notes/host.md");
  assert.equal(L.snapshotServiceSubjectFor(report, "notes/part.md"), null, "an embed is not a subject");
  assert.equal(L.snapshotServiceSubjectFor(report, "eaten.md"), null);
  const reading = L.snapshotServiceReadingFor(report, "ref/notes/eat_what.md");
  assert.deepEqual([reading.subject.subject, reading.version.id, reading.reading.target], ["eat.md", KEPT_ALBUM.id, "eat/tracks/section/what"]);
  assert.equal(L.snapshotServiceReadingFor(report, "ref/notes/other.md"), null);
});

test("a malformed subject is dropped alone; a wrong schema, an error, or an older bob is not a report", () => {
  const body = JSON.parse(LIST);
  body.subjects.push({ subject: "../escape.md", kind: "note", versions: [], live: null });
  body.subjects.push({ subject: "dup.md", kind: "note", versions: [body.subjects[1].versions[1], body.subjects[1].versions[1]], live: null });
  const decoded = L.snapshotServiceDecodeList(JSON.stringify(body));
  assert.equal(decoded.report.subjects.length, 2);
  assert.equal(decoded.report.dropped, 2);
  assert.equal(L.snapshotServiceDecodeList(JSON.stringify({ ...body, schema_version: 2 })).code, "schema-mismatch");
  const failed = L.snapshotServiceDecodeList(JSON.stringify({ ...body, subjects: [], error: { code: "history-unreadable", message: "no" } }));
  assert.deepEqual([failed.ok, failed.code], [false, "history-unreadable"]);
  const old = L.snapshotServiceDecodeList("", "error: unrecognized subcommand 'snapshots'\n\nUsage: bob <COMMAND>\n", 2);
  assert.deepEqual([old.ok, old.code], [false, "unsupported"]);
  assert.equal(L.snapshotServiceDecodeList("{", "").code, "bad-json");
  assert.equal(L.snapshotServiceSupported(["snapshots_v1"]), false, "both capabilities gate");
});

test("keep args mirror bob snapshots keep; Markdown only drops every print flag", () => {
  assert.deepEqual(L.snapshotServiceKeepArgs("notes/host.md", {}), ["snapshots", "keep", "notes/host.md", "-f", "json"]);
  assert.deepEqual(
    L.snapshotServiceKeepArgs("eat/tracks/section/what.md", { write: true, label: "cut", parent: "Area.md", again: true, closed: true, showHidden: true }),
    ["snapshots", "keep", "eat/tracks/section/what.md", "-w", "-l", "cut", "-P", "Area.md", "-a", "-C", "-U", "-f", "json"],
  );
  assert.deepEqual(
    L.snapshotServiceKeepArgs("notes/host.md", { write: true, markdownOnly: true, parent: "Area.md", again: true, closed: true, expect: "abc" }),
    ["snapshots", "keep", "notes/host.md", "-w", "-m", "-e", "abc", "-f", "json"],
  );
  assert.deepEqual(
    L.snapshotServiceKeepArgs("notes/host.md", { write: true, snapshotId: "v2", label: "ignored", expect: "ignored" }),
    ["snapshots", "keep", "notes/host.md", "-w", "-s", "v2", "-f", "json"],
  );
});

test("keep results are typed from bob's own answer", () => {
  const typed = (name, extra = {}) => L.snapshotServiceKeepResult({
    ...L.snapshotServiceDecodeCliJson(JSON.stringify(reports[name]), { exitCode: fixture.exit[name] }), ...extra,
  }, { preview: name.startsWith("preview") });
  const kept = typed("keep-note");
  assert.deepEqual([kept.ok, kept.state, kept.kind, kept.subject, kept.readingState, kept.sync], [true, "kept", "note", "notes/host.md", "skipped", "committed"]);
  assert.match(kept.disclosure, /^Keeps the exact text/);
  assert.equal(typed("keep-note-unchanged").state, "unchanged");
  const album = typed("preview-album");
  assert.deepEqual([album.state, album.subject, album.target, album.version.digest_scheme], ["previewed", "eat.md", "eat/tracks/section/what", "bob-album-edition-v1"]);
  const refused = typed("refused-ref");
  assert.deepEqual([refused.ok, refused.state, refused.code, refused.kind], [false, "refused", "not-eligible", "reference"]);
  assert.match(refused.message, /Reference notes are already reading copies/);
  const lost = L.snapshotServiceKeepResult({ ok: false, code: "bad-json", message: "boom", kept: KEPT_NOTE });
  assert.deepEqual([lost.ok, lost.state, lost.subject], [false, "kept", "notes/host.md"], "a lost answer after the keep still names it");
});

test("reading the cache never starts bob; the first list waits for layout", async () => {
  const h = makeService({ layoutReady: false });
  for (let index = 0; index < 50; index += 1) {
    h.api.subject("eat/tracks/section/what.md");
    h.api.reading("ref/notes/eat_what.md");
    h.api.state();
    h.api.printing("notes/host.md");
    h.api.busy("notes/host.md");
  }
  const unsubscribe = h.api.subscribe(() => {});
  h.emit("modify", "ref/notes/eat_what.md");
  assert.equal(h.list.calls.length, 0);
  assert.equal(h.timers.timers.size, 0, "nothing is scheduled before layout");
  assert.equal(h.api.available(), null, "unknown until bob answers");
  unsubscribe();
  h.plugin.snapshotServiceMarkLayoutReady();
  assert.deepEqual(h.timers.fire(), [L.SNAPSHOT_SERVICE_START_DELAY_MS]);
  await settle();
  assert.equal(h.list.calls.length, 1);
  assert.deepEqual(h.list.calls[0].args, ["snapshots", "list", "-f", "json"]);
  assert.equal(h.list.calls[0].binary, "/opt/bob");
  assert.equal(h.list.calls[0].options.env.BOB_DIR, "/vault");
  h.list.answer(0, LIST);
  await settle();
  assert.equal(h.api.available(), true);
  assert.equal(h.api.subject("eat/tracks/section/what.md").subject, "eat.md");
});

test("stale data stays while a refresh runs, and identical output keeps the same report", async () => {
  const h = await readyService();
  const seen = [];
  h.api.subscribe((state, reason) => seen.push([state.revision, reason]));
  const first = h.api.state();
  h.app.workspace.onLayoutReady = () => {};
  h.plugin.snapshotServiceInvalidate("window-focus");
  assert.equal(h.api.state().stale, true);
  assert.equal(h.api.subject("notes/host.md").subject, "notes/host.md", "stale data still answers");
  h.timers.fire();
  await settle();
  assert.equal(h.api.state().refreshing, true);
  h.list.answer(1, LIST);
  await settle();
  const second = h.api.state();
  assert.equal(second.report, first.report, "byte-identical output keeps identity");
  assert.equal(second.stale, false);
  assert.deepEqual(seen, [], "nothing to repaint");
  h.plugin.snapshotServiceInvalidate("window-focus");
  h.timers.fire();
  await settle();
  h.list.answer(2, JSON.stringify(reports["list-empty"]));
  await settle();
  assert.deepEqual(seen, [[second.revision + 1, "report"]]);
  assert.equal(h.api.subject("notes/host.md"), null);
});

test("a failed refresh keeps the last report and names the error", async () => {
  const h = await readyService();
  h.plugin.snapshotServiceInvalidate("keep");
  h.timers.fire();
  await settle();
  h.list.answer(1, "", { code: 2, stderr: "error: history unreadable\n" });
  await settle();
  const state = h.api.state();
  assert.equal(state.error.code, "bad-json");
  assert.equal(state.stale, true);
  assert.equal(h.api.subject("eat.md").kind, "album");
});

test("an older bob is unsupported: nothing appears, and bob is asked again only after a while", async () => {
  const h = makeService();
  h.timers.fire();
  await settle();
  h.list.answer(0, "", { code: 2, stderr: "error: unrecognized subcommand 'snapshots'\n" });
  await settle();
  assert.equal(h.api.available(), false);
  assert.equal(h.api.state().unsupported, true);
  assert.equal(h.api.subject("notes/host.md"), null);
  h.plugin.snapshotServiceInvalidate("window-focus");
  h.timers.fire();
  await settle();
  assert.equal(h.list.calls.length, 1, "focus doesn't ask an old bob again");
  const bob = fakeBob();
  const refused = await h.api.keep("notes/host.md", { childProcess: bob });
  assert.deepEqual([refused.ok, refused.state, refused.code], [false, "refused", "unsupported"]);
  assert.equal(bob.runs.length, 0);
  assert.equal(h.saves.length, 0);
  h.advance(L.SNAPSHOT_SERVICE_UNSUPPORTED_RETRY_MS + 1);
  h.plugin.snapshotServiceInvalidate("window-focus");
  h.timers.fire();
  await settle();
  assert.equal(h.list.calls.length, 2, "an upgraded bob is noticed");
  h.list.answer(1, LIST);
  await settle();
  assert.equal(h.api.available(), true);
});

test("refresh triggers: references under ref/, files of a subject with history, and focus", async () => {
  const h = await readyService({
    frontmatter: {
      "ref/notes/article.md": { type: "[[ref]]", status: "wip" },
      "ref/notes/new_copy.md": { type: "[[ref]]", source_note: "[[notes/host]]" },
    },
  });
  const delays = () => [...h.timers.timers.values()].map((timer) => timer.delay);
  const generation = () => h.api.state().generation;
  let before = generation();
  assert.equal(h.emit("modify", "ref/notes/article.md"), false, "an unrelated reference edit reads nothing");
  assert.equal(h.emit("modify", "notes/elsewhere.md"), false, "a note without history reads nothing");
  assert.equal(h.emit("modify", "notes/part.md"), false);
  assert.equal(generation(), before);
  assert.equal(h.emit("create", "ref/notes/brand_new.md"), true);
  assert.deepEqual(delays(), [L.SNAPSHOT_SERVICE_REFRESH_DELAY_MS]);
  assert.equal(h.emit("modify", "ref/notes/new_copy.md"), true, "a reading copy's frontmatter moved");
  assert.equal(h.emit("modify", "ref/notes/eat_what.md"), true, "a known reading's status moved");
  assert.equal(h.emit("modify", "eat/three.md"), true, "an album record");
  assert.deepEqual(delays(), [L.SNAPSHOT_SERVICE_SOURCE_DELAY_MS], "source edits are debounced");
  assert.equal(h.emit("rename", "notes/renamed.md", "notes/host.md"), true);
  assert.ok(generation() > before);
  before = generation();
  h.plugin.snapshotServiceInvalidate("window-focus");
  assert.equal(generation(), before + 1);
  h.timers.fire();
  await settle();
  assert.equal(h.list.calls.length, 2, "many triggers, one list");
});

test("a single-note keep saves first, passes -e, announces the version, and rereads history", async () => {
  const h = await readyService({ files: { "notes/host.md": "Old.\n" }, editors: { "notes/host.md": "New words.\n" } });
  const bob = fakeBob();
  const kept = [];
  const seen = [];
  h.api.subscribe((state, reason) => seen.push(reason));
  const keep = h.api.keep("notes/host.md", { label: " cut ", onKept: (event) => kept.push(event.ordinal), childProcess: bob });
  await settle();
  assert.deepEqual(h.saves, ["notes/host.md"]);
  assert.equal(h.api.busy("notes/host.md"), true);
  const { args, binary } = bob.runs[0];
  assert.equal(binary, "/opt/bob");
  assert.deepEqual(args.slice(0, 4), ["snapshots", "keep", "notes/host.md", "-w"]);
  assert.equal(args[args.indexOf("-e") + 1], L.snapshotServiceSha256Hex("New words.\n"));
  assert.equal(args[args.indexOf("-l") + 1], "cut");
  bob.runs[0].kept(KEPT_NOTE);
  assert.deepEqual(kept, [1], "the early line arrives before bob finishes");
  assert.deepEqual(h.api.printing("notes/host.md"), [KEPT_NOTE.id]);
  assert.ok(seen.includes("printing"));
  await settle();
  assert.equal(h.list.calls.length, 2, "the list rereads as soon as the text is kept");
  bob.runs[0].finish(reports["keep-note"]);
  const result = await keep;
  assert.deepEqual([result.ok, result.state, result.subject], [true, "kept", "notes/host.md"]);
  await settle();
  assert.deepEqual(h.api.printing("notes/host.md"), [KEPT_NOTE.id], "printing until bob's history says otherwise");
  h.list.answer(1, LIST);
  await settle();
  h.list.answer(2, LIST);
  await settle();
  assert.deepEqual(h.api.printing("notes/host.md"), []);
  assert.equal(h.api.busy("notes/host.md"), false);
  assert.equal(h.plugin.snapshotServiceQueues.size, 0);
});

test("an album-family keep saves every dirty album editor first and passes no -e", async () => {
  const h = await readyService({
    files: { "eat.md": "Album.\n", "eat/one.md": "One.\n", "eat/three.md": "Three.\n", "eat/tracks/section/what.md": "Track.\n", "notes/host.md": "Host.\n" },
    editors: { "eat/one.md": "One.\n", "eat/three.md": "Three, edited.\n", "notes/host.md": "Host, edited.\n", "eat/tracks/section/what.md": "Track.\n" },
  });
  const bob = fakeBob();
  const keep = h.api.keep("eat/tracks/section/what.md", { markdownOnly: true, childProcess: bob });
  await settle(6);
  assert.deepEqual(h.saves, ["eat/three.md"], "only the dirty editor under the album, never another note");
  assert.equal(h.disk["eat/three.md"], "Three, edited.\n");
  assert.ok(!bob.runs[0].args.includes("-e"));
  assert.ok(bob.runs[0].args.includes("-m"));
  assert.equal(h.api.busy("eat.md"), true, "the album's queue");
  assert.equal(h.api.busy("eat/one.md"), true);
  bob.runs[0].kept(KEPT_ALBUM);
  assert.deepEqual(h.api.printing("eat/tracks/section/what.md"), [], "Markdown only never prints");
  bob.runs[0].finish(reports["keep-album"]);
  const result = await keep;
  assert.deepEqual([result.state, result.subject, result.kind], ["kept", "eat.md", "album"]);
});

test("an album nobody has kept yet is found from its type, and one keep at a time runs per album", async () => {
  const h = await readyService({
    list: JSON.stringify(reports["list-empty"]),
    files: { "eat.md": "Album.\n", "eat/one.md": "One.\n" },
    editors: { "eat/one.md": "One, edited.\n" },
    frontmatter: { "eat.md": { type: "[[album]]" } },
  });
  assert.equal(h.api.albumFor("eat/one.md"), "eat.md");
  assert.equal(h.api.albumFor("eat.md"), "eat.md");
  assert.equal(h.api.albumFor("notes/host.md"), "");
  const bob = fakeBob();
  const first = h.api.keep("eat.md", { childProcess: bob });
  const second = h.api.keep("eat/one.md", { childProcess: bob });
  await settle(6);
  assert.equal(bob.runs.length, 1, "the record's keep waits for the album's");
  assert.deepEqual(h.saves, ["eat/one.md"]);
  bob.runs[0].finish(reports["keep-album"]);
  await first;
  await settle(6);
  assert.equal(bob.runs.length, 2);
  bob.runs[1].finish(reports["keep-note-unchanged"]);
  assert.equal((await second).state, "unchanged");
});

test("text that can't be saved is never kept, and bob never starts", async () => {
  const h = await readyService({
    files: { "eat.md": "Album.\n", "eat/two.md": "Two.\n", "notes/host.md": "Old.\n" },
    editors: { "eat/two.md": "Two, edited.\n", "notes/host.md": "New.\n" },
    saveFails: ["eat/two.md", "notes/host.md"],
  });
  const bob = fakeBob();
  const album = await h.api.keep("eat/three.md", { childProcess: bob });
  assert.deepEqual([album.ok, album.state, album.code], [false, "refused", "not-saved"]);
  assert.match(album.message, /^eat\/two\.md isn't saved/);
  const note = await h.api.keep("notes/host.md", { childProcess: bob });
  assert.equal(note.code, "not-saved");
  assert.match(note.message, /Nothing was kept/);
  assert.equal((await h.api.preview("notes/host.md", { childProcess: bob })).code, "not-saved");
  assert.equal((await h.api.keep("notes/host.md", { label: "a\nb", childProcess: bob })).code, "bad-label");
  assert.equal(bob.runs.length, 0);
});

test("retry prints a kept version with -s and reads nothing; previews never wait", async () => {
  const h = await readyService({ files: { "notes/host.md": "Old.\n" }, editors: { "notes/host.md": "Newer.\n" } });
  const bob = fakeBob();
  const retry = h.api.retry("notes/host.md", KEPT_NOTE.id, { label: "ignored", childProcess: bob });
  await settle(6);
  assert.equal(h.saves.length, 0);
  const { args } = bob.runs[0];
  assert.equal(args[args.indexOf("-s") + 1], KEPT_NOTE.id);
  for (const flag of ["-e", "-l", "-m"]) assert.ok(!args.includes(flag), flag);
  assert.deepEqual(h.api.printing("notes/host.md"), [KEPT_NOTE.id]);
  const preview = h.api.preview("notes/host.md", { parent: "Area.md", childProcess: bob });
  await settle(6);
  assert.equal(bob.runs.length, 2, "the preview doesn't wait for the print");
  assert.ok(!bob.runs[1].args.includes("-w"));
  assert.ok(!bob.runs[1].args.includes("-e"));
  bob.runs[1].finish(reports["preview-unchanged"]);
  const previewed = await preview;
  assert.deepEqual([previewed.state, previewed.readingState], ["previewed", "would_file"]);
  bob.runs[0].finish({ ...reports["keep-note-unchanged"], reading: { ...reports["keep-note-unchanged"].reading, state: "failed", error: { code: "print-failed", message: "XeLaTeX failed" } } }, 1);
  const retried = await retry;
  assert.deepEqual([retried.ok, retried.exitCode, retried.readingState], [true, 1, "failed"]);
  assert.equal((await h.api.retry("notes/host.md", "", { childProcess: bob })).code, "snapshot-not-found");
});

test("a keep with no answer yet asks bob once for its capabilities first", async () => {
  const h = makeService({ files: { "notes/host.md": "Text.\n" }, layoutReady: false });
  const bob = fakeBob();
  const keep = h.api.keep("notes/host.md", { markdownOnly: true, childProcess: bob });
  await settle();
  assert.equal(h.list.calls.length, 1);
  assert.equal(bob.runs.length, 0);
  h.list.answer(0, LIST);
  await settle(6);
  assert.equal(bob.runs.length, 1);
  bob.runs[0].finish(reports["keep-note"]);
  assert.equal((await keep).state, "kept");
});

test("a bob that never answers is named, not called too old; an unloaded service refuses", async () => {
  const h = makeService({ files: { "notes/host.md": "Text.\n" }, layoutReady: false });
  const bob = fakeBob();
  const keep = h.api.keep("notes/host.md", { childProcess: bob });
  await settle();
  const missing = Object.assign(new Error("spawn bob ENOENT"), { code: "ENOENT" });
  h.list.calls[0].callback(missing, "", "");
  const result = await keep;
  assert.deepEqual([result.state, result.code], ["refused", "bob-not-found"]);
  assert.match(result.message, /bob was not found/);
  h.plugin.teardownSnapshotService();
  assert.equal((await h.api.keep("notes/host.md", { childProcess: bob })).code, "unloaded");
  assert.equal(bob.runs.length, 0);
});

test("a refusal from bob keeps nothing and says why", async () => {
  const h = await readyService({ files: { "ref/notes/old.md": "Ref.\n" } });
  const bob = fakeBob();
  const keep = h.api.keep("ref/notes/old.md", { childProcess: bob });
  await settle(6);
  bob.runs[0].finish(reports["refused-ref"], 2);
  const result = await keep;
  assert.deepEqual([result.ok, result.state, result.code, result.kind, result.exitCode], [false, "refused", "not-eligible", "reference", 2]);
});

test("mobile has no service: nothing is read or written", async () => {
  platform.isDesktopApp = false;
  try {
    const h = makeService({ files: { "notes/host.md": "Text.\n" } });
    assert.equal(h.timers.timers.size, 0);
    assert.equal(h.handlers.size, 0);
    assert.equal(h.api.available(), false);
    const bob = fakeBob();
    const result = await h.api.keep("notes/host.md", { childProcess: bob });
    assert.equal(result.code, "desktop-only");
    assert.equal(bob.runs.length + h.list.calls.length, 0);
  } finally {
    platform.isDesktopApp = true;
  }
});

test("teardown stops the cache and drops a late answer; the api never throws", async () => {
  const h = makeService({ layoutReady: false });
  const running = h.api.refresh("api");
  await settle();
  const queued = h.plugin.snapshotServiceInvalidate("keep") && h.plugin.snapshotServiceFetch();
  h.plugin.teardownSnapshotService();
  assert.equal((await queued).report, null, "a waiter is released at teardown");
  h.list.answer(0, LIST);
  const state = await running;
  assert.equal(state.report, null, "the late list is not adopted");
  assert.equal(h.list.calls.length, 1, "no queued read starts after teardown");
  assert.equal(h.api.available(), false);
  assert.equal(h.api.subject("eat.md"), null);
  assert.equal(typeof h.api.subscribe(() => {}), "function");
  assert.equal(Object.isFrozen(h.api) && Object.isFrozen(h.api.prose), true);
  assert.equal(h.api.version, 1);
  const broken = Object.create(LedgerToolsPlugin.prototype).snapshotServiceApi();
  assert.equal(broken.subject("x.md"), null);
  assert.deepEqual(broken.printing("x.md"), []);
});

test("Ledger Tools installs api.snapshots and the service's setup and teardown", () => {
  const source = (name) => fs.readFileSync(path.join(__dirname, "..", "plugins", "bob-ledger-tools", "src", name), "utf8");
  assert.match(source("170-plugin-lifecycle.js"), /snapshots: this\.snapshotServiceApi\(\)/);
  assert.match(source("170-plugin-lifecycle.js"), /this\.setupSnapshotService\(\)/);
  assert.match(source("170-plugin-lifecycle-teardown.js"), /this\.teardownSnapshotService\(\)/);
});
