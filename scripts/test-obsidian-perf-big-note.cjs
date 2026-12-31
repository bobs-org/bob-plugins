"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const perf = require("./obsidian-perf.cjs");
const big = require("./obsidian-perf-big-note.cjs");

const NOTE = `---
type: "[[area]]"
---

See [[#^low]] and [[#^live]].

## Tasks

- [ ] #task Live ^live
\t- needs [[#^low]]

### Blocked

- [?] #task Low [priority:: low] [scheduled:: 2027-01-01] ^low
\t- a note about [[#^live]]

\t  after a blank line
- [?] #task High [priority::high]
- [?] #task Reading #ref [priority:: high]
- [?] #task Weekly [repeat:: every week] [priority:: high]
- [?] #task Dated [scheduled:: 2027-01-01]

## After
`;

function vaultWith(t, files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "perf-big-note-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(root, name), text);
  return { root, read: (name) => fs.readFileSync(path.join(root, name), "utf8") };
}

test("--big-note takes a note in the vault and runs alone", () => {
  assert.equal(perf.parseArgs(["-v", "/vault"]).bigNote, null);
  assert.equal(perf.parseArgs(["-v", "/vault", "-B", "area.md", "-r", "5"]).bigNote, "area.md");
  assert.equal(perf.parseArgs(["-v", "/vault", "--big-note", "a/area.md", "-s", "all-enabled"]).bigNote, "a/area.md");
  for (const bad of ["area", "/vault/area.md", "../area.md"]) {
    assert.throws(() => perf.parseArgs(["-v", "/vault", "-B", bad]), /inside the vault/u);
  }
  for (const other of [["-g"], ["-l"], ["-n", "3"], ["-s", "third-party-only"]]) {
    assert.throws(() => perf.parseArgs(["-v", "/vault", "-B", "area.md", ...other]), /runs alone/u);
  }
  assert.match(perf.HELP_TEXT, /-B, --big-note NOTE/u);
});

test("only a Blocked task with one priority and no tie to its note is parked", () => {
  assert.equal(big.parkedPriority("- [?] #task Later [priority:: medium] ^later"), "P2");
  assert.equal(big.parkedPriority("- [?] #task Later [priority::lowest]"), "P4");
  for (const line of [
    "- [ ] #task Ready [priority:: high]",
    "\t- [?] #task Nested [priority:: high]",
    "- [?] #task No priority",
    "- [?] #task Two [priority:: high] [priority:: low]",
    "- [?] #task Odd [priority:: highest]",
    "- [?] #task Mine #agent [priority:: high]",
    "- [?] #task Read #ref [priority:: high]",
    "- [?] #task Again [repeat:: every week] [priority:: high]",
    "- [?] #task The project [priority:: high] ^prj",
  ]) assert.equal(big.parkedPriority(line), null, line);
});

test("the split moves whole tasks to a second note and keeps their links", (t) => {
  const { root, read } = vaultWith(t, { "area.md": NOTE, "other.md": "[[area#^low|x]] [[area#^live]] [[area]]\n" });
  assert.equal(big.splitParkedTasks(root, "area.md"), 2);
  const [main, second] = [read("area.md"), read("area_profiler_parked.md")];
  assert.match(main, /See \[\[area_profiler_parked#\^low\]\] and \[\[#\^live\]\]/u);
  assert.match(main, /### Blocked\n\n- \[\?\] #task Reading #ref/u);
  assert.match(second, /^---\nparent: "\[\[area\]\]"\ntype: "\[\[idea_note\]\]"\n---\n/u);
  assert.ok(second.includes("### P1\n\n- [?] #task High [priority::high]\n\n### P3\n\n- [?] #task Low"), second);
  assert.ok(second.endsWith("\t- a note about [[area#^live]]\n\n\t  after a blank line\n"));
  assert.equal(read("other.md"), "[[area_profiler_parked#^low|x]] [[area#^live]] [[area]]\n");
  assert.throws(() => big.splitParkedTasks(root, "area.md"), /already exists/u);
});

test("both variants get the same probe rows ahead of the first task", (t) => {
  const { root, read } = vaultWith(t, { "whole.md": NOTE, "split.md": NOTE });
  const whole = big.prepareBigNote(root, "whole.md", "whole", 2);
  const split = big.prepareBigNote(root, "split.md", "split", 2);
  assert.deepEqual([whole.parkedTasks, whole.movedTasks], [2, 0]);
  assert.deepEqual([split.parkedTasks, split.movedTasks], [0, 2]);
  assert.equal(whole.lines, NOTE.split("\n").length, "sizes are the note's own, without the rows");
  assert.ok(split.bytes < whole.bytes);
  const rows = `## Tasks\n\n${big.TYPING_ROW}\n${big.rollRow(0)}\n${big.rollRow(1)}\n- [ ] #task Live ^live\n`;
  assert.ok(read("whole.md").includes(rows));
  assert.ok(read("split.md").includes(rows));
  assert.equal(JSON.stringify([whole, split]).includes(".md"), false);
  assert.ok(big.addProbeRows("## Tasks\n\n### Blocked\n", 1).endsWith(`${big.rollRow(0)}\n\n### Blocked\n`));
  assert.throws(() => big.addProbeRows("# Note\n", 1), /## Tasks/u);
});

// Runs the probe the way Obsidian does: from its source text, with only the
// page's globals.
function probePage() {
  const page = { at: 1000, frames: [], posted: [], keydown: null, tasks: null, on: {} };
  const doc = (text) => ({ text, eq(other) { return other === this; } });
  class EditorView {
    constructor() { this.state = { doc: doc("a") }; }
    update(ms) { page.at += ms; return "updated"; }
  }
  const cm = Object.create(new EditorView());
  let rows = [`- [ ] ${big.BIG_NOTE_MARKER} roll 00`, `${big.TYPING_ROW}typed`];
  const editor = {
    cm, getValue: () => rows.join("\n"), getLine: (line) => rows[line],
    setCursor: (at) => { page.cursor = at; }, scrollIntoView() {}, focus() {},
    replaceRange: (text, from) => { rows[from.line] = text; },
  };
  const window = {
    app: {
      vault: { on: (_name, handler) => { page.on.modify = handler; } },
      metadataCache: { on: (_name, handler) => { page.on.changed = handler; } },
      workspace: { activeEditor: { editor } },
    },
    addEventListener: (_type, handler) => { page.keydown = handler; },
  };
  vm.runInNewContext(`(${big.installBigNoteProbe.toString()})("secret.md")`, {
    window, performance: { now: () => page.at }, requestAnimationFrame: (callback) => page.frames.push(callback),
    MessageChannel: class { constructor() { this.port1 = {}; this.port2 = { postMessage: () => page.posted.push(this.port1) }; } },
    PerformanceObserver: class { constructor(callback) { page.tasks = callback; } observe() {} },
  });
  return Object.assign(page, {
    cm, EditorView, api: window.__bobBigNote, rows: () => rows,
    edit() { cm.state = { doc: doc("b") }; },
    frame(at) { page.at = at; page.frames.splice(0).forEach((callback) => callback()); },
    drawn(at) { page.at = at; page.posted.splice(0).forEach((port) => port.onmessage()); },
  });
}

test("the page probe times one key to the screen, the disk, and the index", () => {
  const page = probePage();
  page.api.arm("KeyP");
  page.on.changed({ path: "secret.md" });
  page.keydown({ code: "AltLeft", timeStamp: 990 });
  page.keydown({ code: "KeyP", timeStamp: 1000 });
  assert.equal(page.cm.update(7), "updated", "an editor still updates");
  new page.EditorView().update(50);
  page.frame(1060);
  assert.equal(page.api.reached("painted"), false, "a frame without the edit does not count");
  page.edit();
  page.frame(1080);
  assert.equal(page.api.reached("painted"), false, "drawn, but not on screen yet");
  page.drawn(1090);
  page.frame(1100);
  page.at = 1200;
  page.on.modify({ path: "other.md" });
  assert.equal(page.api.reached("write"), false);
  page.on.modify({ path: "secret.md" });
  page.at = 1300;
  page.on.changed({ path: "secret.md" });
  page.tasks({ getEntries: () => [{ startTime: 1010, duration: 60 }, { startTime: 10, duration: 70 }] });
  assert.deepEqual({ ...page.api.take() }, { paintedMs: 90, writeMs: 200, indexedMs: 300, updateMs: 7, longTaskMs: 60 });
  page.api.arm("KeyS");
  assert.equal(page.api.take().writeMs, null, "a key that never came is not timed");
});

test("the page probe finds, reads, and restores its own rows", () => {
  const page = probePage();
  assert.equal(page.api.placeAfter("typing:"), true);
  assert.deepEqual({ ...page.cursor }, { line: 1, ch: big.TYPING_ROW.indexOf(":") + 1 });
  assert.equal(page.api.placeAfter("nothing"), false);
  assert.equal(page.api.mark("roll 00"), " ");
  page.api.restore(big.TYPING_ROW);
  assert.equal(page.rows()[1], big.TYPING_ROW);
});

test("the table puts the whole and the split note side by side", () => {
  const key = (paintedMs) => ({ paintedMs, updateMs: 3.14, writeMs: null, indexedMs: null, longTaskMs: 0 });
  const sample = { paintedMs: 40, writeMs: 50, indexedMs: 90, updateMs: 9, longTaskMs: 100 };
  const samples = { typing: [{ keys: [key(20), key(30)], afterMs: 5 }, { keys: [key(10), key(40)], afterMs: 0 }], save: [sample], roll: [sample] };
  const summary = big.bigNoteSummary(samples);
  assert.deepEqual(summary.typeKeyToPaint, { median: 20, p95: 40 });
  assert.deepEqual(summary.typeEditorUpdate, { median: 3.1, p95: 3.1 });
  const scenario = (variant) => ({ startup: { obsidianVersion: "1.16.2" }, bigNote: { size: { variant, lines: 9, bytes: 2048, parkedTasks: 2, movedTasks: 0 }, summary } });
  const markdown = big.bigNoteMarkdown({
    provenance: { host: "athena", pluginSourceSha: "abc", pluginSourceDirty: false }, input: { markdownFiles: 9 },
    configuration: { measurementRuns: 2, warmups: 1 }, scenarios: [scenario("whole"), scenario("split")],
  });
  assert.match(markdown, /\| Median \/ p95, ms \| whole \| split \|/u);
  assert.match(markdown, /\| Note \| 9 lines, 2 KB, 2 parked \|/u);
  assert.match(markdown, /\| Typing: key to screen \| 20 \/ 40 \| 20 \/ 40 \|/u);
});
