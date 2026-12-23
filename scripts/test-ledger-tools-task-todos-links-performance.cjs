// Performance for TODO pills on task links (bob-cli-13p.5), on the budgets of
// test-ledger-tools-task-link-agent-marks-performance.cjs: a 1,000-line note
// with 2,000 links to 500 tasks. One read per target note, no scan per link.
const assert = require("node:assert/strict");
const test = require("node:test");
const { makeVaultPlugin, makeView, mountExtension } = require("./task-todos-harness.cjs");
const { dom } = require("./task-todos-dom.cjs");

const TASKS = 500;
const NOTES = 5;
const LINES = 1000;

// 500 tasks in five notes; every task has one TODO.
function targets() {
  const notes = {};
  for (let note = 0; note < NOTES; note += 1) {
    const lines = [];
    for (let i = note; i < TASKS; i += NOTES) {
      lines.push(`- [ ] #task Task ${i} ^t${i}`, `\t- TODO: item ${i}`);
    }
    notes[`area/n${note}.md`] = lines.join("\n");
  }
  return notes;
}

const link = (i) => `[[n${i % NOTES}#^t${i}]]`;
const source = Array.from({ length: LINES }, (_, i) =>
  `Line ${i} links ${link(i % TASKS)} and ${link((i * 7) % TASKS)}`).join("\n");

const cpuMs = () => { const used = process.cpuUsage(); return (used.user + used.system) / 1000; };
function bestOf(times, run) {
  let best = Infinity;
  for (let i = 0; i < times; i += 1) {
    const started = cpuMs();
    run(i);
    best = Math.min(best, cpuMs() - started);
  }
  return best;
}

async function ready() {
  const env = makeVaultPlugin({ ...targets(), "note.md": source });
  const counts = { dest: 0, scans: 0 };
  const { metadataCache } = env.vault.app;
  const dest = metadataCache.getFirstLinkpathDest;
  metadataCache.getFirstLinkpathDest = (...args) => { counts.dest += 1; return dest(...args); };
  const noteForDoc = env.plugin.taskTodoNoteForDoc;
  env.plugin.taskTodoNoteForDoc = function counted(...args) {
    counts.scans += 1;
    return noteForDoc.apply(this, args);
  };
  return { ...env, counts };
}

test("link pills hold the viewport, keystroke and full-note budgets", async () => {
  const { plugin, vault, counts } = await ready();
  const view = (text, from, to) => {
    const made = makeView(text, undefined, vault.files.get("note.md"));
    const { doc } = made.state;
    const range = { from: doc.line(from).from, to: doc.line(to).to };
    Object.defineProperty(made, "visibleRanges", { value: [range] });
    return made;
  };
  const size = (made) => plugin.buildTaskTodoLinkDecorations(made).size;

  assert.equal(size(view(source, 401, 461)), 0, "unknown shows nothing");
  await vault.settle();
  assert.equal(vault.reads.length, NOTES, "one read per target note");

  const coldMs = bestOf(3, (i) => assert.equal(size(view(`${source}${" ".repeat(i + 1)}`, 401, 461)), 122));
  assert.ok(coldMs < 100, `cold viewport build took ${coldMs.toFixed(1)}ms`);

  const scrolled = view(source, 401, 461);
  const warmMs = bestOf(5, (i) => {
    const { doc } = scrolled.state;
    const next = Object.create(scrolled, {
      visibleRanges: { value: [{ from: doc.line(501 + i).from, to: doc.line(561 + i).to }] },
    });
    assert.equal(size(next), 122);
  });
  assert.ok(warmMs < 25, `warm viewport build took ${warmMs.toFixed(1)}ms`);

  // Typing in the linking note, through CodeMirror's own update.
  const editor = mountExtension(plugin.extensions[1], view(source, 501, 561));
  const keystrokeMs = bestOf(5, () => {
    editor.dispatch({ changes: { from: editor.view.state.doc.line(530).to, insert: "x" } });
    assert.equal(editor.instance.decorations.size, 122);
  });
  assert.ok(keystrokeMs < 25, `keystroke rebuild took ${keystrokeMs.toFixed(1)}ms`);

  counts.dest = 0;
  counts.scans = 0;
  const fullMs = bestOf(1, () => assert.equal(size(view(source, 1, LINES)), LINES * 2));
  assert.ok(fullMs < 500, `full build took ${fullMs.toFixed(1)}ms`);
  assert.ok(counts.dest <= 600, `lookups are per target, got ${counts.dest}`);
  assert.equal(counts.scans, 0, "links are looked up, not scanned for");
  assert.equal(vault.reads.length, NOTES, "nothing is read twice");
});

test("a rendered note with 2,000 links is painted and swept within the budget", async () => {
  const { plugin, vault, counts } = await ready();
  const { doc, h } = dom();
  plugin.documents.push(doc);
  const run = plugin.processors.find(({ order }) => order === 57).run;
  const sections = [];
  for (let at = 0; at < LINES; at += 20) {
    const section = h("div", {});
    for (let i = at; i < at + 20; i += 1) {
      const anchors = [i % TASKS, (i * 7) % TASKS].map((task) => {
        const href = link(task).slice(2, -2);
        return h("a", { class: "internal-link", "data-href": href, href }, href);
      });
      section.appendChild(h("p", {}, `Line ${i} links `, anchors[0], " and ", anchors[1]));
    }
    doc.body.appendChild(section);
    sections.push(section);
  }
  const paint = () => {
    for (const section of sections) run(section, { sourcePath: "note.md", getSectionInfo: () => null });
  };
  paint();
  await vault.settle();
  assert.equal(vault.reads.length, NOTES);
  assert.equal(doc.querySelectorAll(".bob-todo-pill").length, LINES * 2);

  counts.dest = 0;
  counts.scans = 0;
  const sweepMs = bestOf(3, () => plugin.sweepTaskTodoLinksReading());
  assert.equal(doc.querySelectorAll(".bob-todo-pill").length, LINES * 2);
  assert.ok(sweepMs < 500, `sweeping 2,000 links took ${sweepMs.toFixed(1)}ms`);
  assert.ok(counts.dest <= 600 * 3, `lookups are per target, got ${counts.dest}`);
  assert.equal(counts.scans, 0);
  assert.equal(vault.reads.length, NOTES);
});

test("a chatty editor on a large target note scans it once per pause", async () => {
  const { plugin, vault, open, counts, api } = await ready();
  const target = open("area/n0.md");
  api.countFor("area/n0.md", { blockId: "t0" });
  await vault.settle();
  counts.scans = 0;
  const heard = [];
  api.onChange(({ paths }) => heard.push(...paths));
  for (let i = 0; i < 40; i += 1) target.edit("item 0", "x");
  await vault.settle();
  assert.ok(counts.scans <= 2, `40 keystrokes caused ${counts.scans} scans`);
  assert.deepEqual(vault.reads.filter((path) => path === "area/n0.md").length, 0, "the open editor answers");
  assert.equal(plugin.taskTodoFind("area/n0.md", { blockId: "t0" }).record.count, 1);
});
