"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const perf = require("./obsidian-perf.cjs");
const landings = require("./obsidian-perf-landings.cjs");

const DAY = "2026-12-26";
const note = (type, body = "", extra = "") => `---\nparent: "[[area]]"\ntype: "[[${type}]]"\n${extra}---\n\n# Note\n\n${body}\n`;

function vaultWith(t, files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "perf-landings-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), text);
  }
  return root;
}

test("--landings runs alone in the all-enabled scenario", () => {
  assert.equal(perf.parseArgs(["-v", "/vault"]).landings, 0);
  assert.equal(perf.parseArgs(["-v", "/vault", "-n", "10"]).landings, 10);
  assert.equal(perf.parseArgs(["-v", "/vault", "--landings", "3", "-s", "all-enabled"]).landings, 3);
  assert.throws(() => perf.parseArgs(["-v", "/vault", "-n", "0"]), /positive integer/u);
  assert.throws(() => perf.parseArgs(["-v", "/vault", "-n", String(landings.MAX_LANDINGS + 1)]), /or fewer/u);
  for (const other of [["-g"], ["-l"], ["-s", "third-party-only"]]) {
    assert.throws(() => perf.parseArgs(["-v", "/vault", "-n", "3", ...other]), /runs alone/u);
  }
  assert.match(perf.HELP_TEXT, /-n, --landings N/u);
});

test("landing rows go to notes where the walk has nothing else to do", () => {
  const due = "- [ ] #task Call [scheduled:: 2026-12-26]";
  assert.equal(landings.landingNoteIsEligible(note("area"), DAY), true);
  assert.equal(landings.landingNoteIsEligible(note("project", "", "status: wip\n"), DAY), true);
  assert.equal(landings.landingNoteIsEligible(note("project", "", "status: done\n"), DAY), false);
  assert.equal(landings.landingNoteIsEligible(note("ref"), DAY), false);
  assert.equal(landings.landingNoteIsEligible("type: [[area]]\n", DAY), false);
  assert.equal(landings.landingNoteIsEligible(note("area", due), DAY), false);
  assert.equal(landings.landingNoteIsEligible(note("area", due.replace("[ ]", "[x]")), DAY), true);
  assert.equal(landings.landingNoteIsEligible(note("area", due.replace("2026-12-26", "2026-12-27")), DAY), true);
});

test("a private copy gets one row to start from, one per answer, and one to land on", (t) => {
  const names = Array.from({ length: 12 }, (_unused, index) => `area-${String(index).padStart(2, "0")}.md`);
  const vault = vaultWith(t, {
    ...Object.fromEntries(names.map((name) => [name, note("area")])),
    "_conflicts/area-00.copy.md": note("area"),
    "mac_inbox.md": note("area"),
    "from-phone.md": note("area").replace("[[area]]", "[[inbox]]"),
    "done.md": note("project", "", "status: done\n"),
  });
  const { rows, hidden } = landings.addLandingRows(vault, 3, DAY);
  assert.equal(rows.length, 5);
  assert.equal(hidden.length, landings.HIDDEN_TABS);
  assert.equal(new Set([...rows, ...hidden]).size, 9, "no note is used twice");
  assert.ok([...rows, ...hidden].every((name) => names.includes(name)));
  const read = (name) => fs.readFileSync(path.join(vault, name), "utf8");
  rows.forEach((name, index) => assert.ok(read(name).endsWith(`\n${landings.landingRow(index)}\n`)));
  hidden.forEach((name) => assert.equal(read(name).includes(landings.LANDING_MARKER), false));
  const dates = rows.map((_name, index) => /\[scheduled:: ([\d-]+)\]/u.exec(landings.landingRow(index))[1]);
  assert.deepEqual(dates, dates.slice().sort());
  assert.equal(new Set(dates).size, dates.length, "each row is due on its own day");
  assert.throws(() => landings.addLandingRows(vault, 7, DAY), /needs 13 area or active project notes .* has 7/u);
});

// Runs the probe the way Obsidian does: from its source text, with only the
// page's globals.
function probePage() {
  const page = { at: 1000, frames: [], observers: [], keydown: null, modify: null };
  class EditorView {
    constructor(leaf) { this.dom = { closest: () => leaf }; this.updates = 0; }
    update() { this.updates += 1; return "updated"; }
  }
  const shownLeaf = { style: { display: "" } };
  const editor = Object.create(new EditorView(shownLeaf));
  const content = { textContent: "old row" };
  const walkLeaf = { view: { file: { path: "secret-a.md" }, getMode: () => "source", contentEl: { querySelector: () => content } } };
  const readingLeaf = { view: { getMode: () => "preview", contentEl: { reading: true } } };
  class ChildProcess { spawn(options) { return options.file; } }
  const window = {
    app: {
      vault: { on: (_name, handler) => { page.modify = handler; } },
      workspace: {
        activeEditor: { editor: { cm: editor } }, activeLeaf: walkLeaf,
        getActiveFile: () => walkLeaf.view.file, getLeavesOfType: () => [walkLeaf, readingLeaf],
      },
    },
    require: () => ({ ChildProcess }),
    addEventListener: (_type, handler) => { page.keydown = handler; },
  };
  const observer = (kind) => class {
    constructor(callback) { this.callback = callback; }
    observe(target) { page.observers.push({ kind, target, callback: this.callback }); }
  };
  const body = {};
  vm.runInNewContext(`(${landings.installLandingProbe.toString()})(${JSON.stringify(landings.LANDING_MARKER)})`, {
    window, performance: { now: () => page.at }, requestAnimationFrame: (callback) => page.frames.push(callback),
    document: { body, querySelectorAll: () => [], querySelector: () => null },
    MutationObserver: observer("dom"), PerformanceObserver: observer("tasks"),
  });
  Object.assign(page, {
    ChildProcess, EditorView, editor, content, walkLeaf, shownLeaf, api: window.__bobLandings,
    frame(at) { page.at = at; page.frames.splice(0).forEach((callback) => callback()); },
    observed: (match) => page.observers.find(match).callback,
    body,
  });
  return page;
}

test("the page probe times one answer from its key and counts the work around it", () => {
  const page = probePage();
  const spawn = (file) => new page.ChildProcess().spawn({ file });
  assert.equal(spawn("/home/me/.cargo/bin/bob"), "/home/me/.cargo/bin/bob", "a process still starts");
  assert.equal(page.api.shown(), false);
  page.keydown({ code: "KeyP", altKey: true, timeStamp: 900 });
  assert.equal(page.api.reached(), "nothing", "a key nobody armed for is not timed");

  page.api.arm();
  // Obsidian answers the key, notice included, before the page hears of it.
  page.at = 1050;
  const notice = { classList: { contains: (name) => name === "notice-container" }, querySelector: () => ({}) };
  page.observed((item) => item.target === page.body)([{ addedNodes: [notice] }]);
  page.keydown({ code: "KeyS", altKey: true, timeStamp: 1 });
  page.keydown({ code: "KeyP", altKey: true, timeStamp: 1000 });
  spawn("/home/me/.cargo/bin/bob");
  spawn("/usr/bin/git");
  assert.equal(page.editor.update(), "updated", "an editor still updates");
  new page.EditorView({ style: { display: "none" } }).update();
  new page.EditorView({ style: { display: "none" } }).update();
  page.observed((item) => item.target.reading)([]);
  page.observed((item) => item.kind === "tasks")({ getEntries: () => [{ startTime: 1010, duration: 60 }, { startTime: 10, duration: 70 }] });
  page.at = 1100;
  page.modify({ path: "secret-b.md" });
  page.modify({ path: "secret-a.md" });
  page.at = 1300;
  page.observed((item) => item.target === notice)([{ addedNodes: [{ classList: { contains: () => true } }] }]);

  page.frame(1350);
  assert.equal(page.api.reached(), "key,write,notice");
  page.walkLeaf.view.file = { path: "secret-b.md" };
  page.frame(1400);
  page.content.textContent = `- [ ] ${landings.LANDING_MARKER} 02`;
  page.frame(1416);
  assert.equal(page.api.shown(), false, "drawn, but not on screen before the next frame");
  page.frame(1432);
  assert.equal(page.api.shown(), true);

  const sample = JSON.parse(JSON.stringify(page.api.take()));
  assert.deepEqual(sample, {
    writeMs: 100, noticeMs: 50, openedMs: 400, shownMs: 432,
    bobProcesses: 1, shownEditorUpdates: 1, hiddenEditorUpdates: 2, readingViewRepaints: 1, longTaskMs: 60,
  });
  assert.equal(page.api.shown(), false, "the next answer starts clean");
});

test("the summary and its table report the median and the worst landing", () => {
  const sample = (shownMs, extra = {}) => ({ writeMs: 100, noticeMs: 200, openedMs: shownMs - 20, shownMs, bobProcesses: 4, shownEditorUpdates: 9, hiddenEditorUpdates: 0, readingViewRepaints: 1, longTaskMs: 50, ...extra });
  const samples = [sample(900), sample(400), sample(500), sample(700, { noticeMs: null })];
  const summary = landings.landingSummary(samples);
  assert.deepEqual(summary.keyToShownMs, { median: 600, worst: 900 });
  assert.deepEqual(summary.noticeToShownMs, { median: 300, worst: 700 }, "a landing with no notice is left out");
  assert.deepEqual(summary.bobProcesses, { median: 4, worst: 4 });
  const markdown = landings.landingsMarkdown({
    provenance: { host: "athena", pluginSourceSha: "abc", pluginSourceDirty: true }, input: { markdownFiles: 9 },
    scenarios: [{ startup: { obsidianVersion: "1.16.2" }, landings: { samples, openTabs: 5, drivenMs: 41_000, summary } }],
  });
  assert.match(markdown, /plugins abc with local changes/u);
  assert.match(markdown, /4 landings with 5 open tabs in 9 notes; driven in 41 s/u);
  assert.match(markdown, /\| Notice to next note \(ms\) \| 300 \| 700 \|/u);
});
