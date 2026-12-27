// The requirement diamond on links (bob-cli-18w.1.10), over CodeMirror's real
// state and a vault whose reads finish when the test says so. The TQ rows are
// the vectors of "Links to requirements" in bob-cli's
// `docs/task-link-marks.md`.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { helpers, makeVaultPlugin, makeView, mountExtension } = require("./task-todos-harness.cjs");
const { dom } = require("./task-todos-dom.cjs");

const SOURCE = "note.md";
const REQ_STATES = ["pending", "met", "moot", "excluded", "dropped", "carried"];

// What Obsidian indexes: one block per ID ignoring case, the last one winning.
function cacheOf(text) {
  const cache = { blocks: {}, listItems: [], tags: [] };
  text.split("\n").forEach((line, index) => {
    const position = { start: { line: index } };
    const item = /^\s*[-*+]\s+(?:\[(.)\])?/.exec(line);
    if (item) cache.listItems.push({ position, ...(item[1] ? { task: item[1] } : {}) });
    const id = /\s\^([A-Za-z0-9-]+)\s*$/.exec(line);
    if (id) cache.blocks[id[1].toLowerCase()] = { id: id[1], position };
    if (/(^|\s)#task(?![\w/-])/.test(line.replace(/`[^`]*`/g, ""))) cache.tags.push({ tag: "#task", position });
  });
  return cache;
}

function makeEnv(notes) {
  const env = makeVaultPlugin(notes);
  const { plugin, vault } = env;
  vault.app.metadataCache.getCache = (file) => (vault.texts.has(file) ? cacheOf(vault.texts.get(file)) : null);
  plugin.taskLinkMarksTimers = vault.timers;
  plugin.taskLinkMarksClock = () => vault.now;
  plugin.setupTaskLinkMarks();
  const marksExtension = plugin.extensions.at(-1);
  // An open editor. The TODO links extension is what tells the store about it.
  const open = (file, text = vault.texts.get(file)) => {
    const view = makeView(text, undefined, vault.files.get(file));
    const tracked = mountExtension(plugin.extensions[1], view);
    const marks = mountExtension(marksExtension, view);
    view.dispatch = (spec) => {
      const { state } = view;
      tracked.dispatch(spec);
      const next = view.state;
      view.state = state;
      const transaction = state.update(spec);
      view.state = next;
      marks.instance.update({
        view, startState: state, state: next, transactions: [transaction], changes: transaction.changes,
        docChanged: transaction.docChanged, selectionSet: false, viewportChanged: false,
      });
    };
    return {
      view,
      edit: (needle, insert) => {
        const from = view.state.doc.toString().indexOf(needle);
        assert.ok(from >= 0, needle);
        view.dispatch({ changes: { from, to: from + needle.length, insert } });
      },
      marks: () => {
        const out = [];
        marks.instance.decorations.between(0, view.state.doc.length, (from, _to, value) => {
          out.push({ at: from, ...value.spec.widget });
        });
        return out;
      },
    };
  };
  return { ...env, open };
}

const states = (editor) => editor.marks().map(({ state }) => state);

// The state on a link to `^r`, from another note and from its own.
async function stateOf(lines) {
  const text = lines.join("\n");
  const across = makeEnv({ "t.md": text, [SOURCE]: "See [[t#^r]]." });
  const editor = across.open(SOURCE);
  await across.vault.settle();
  const same = makeEnv({ "t.md": `See [[#^r]].\n\n${text}` });
  const [cross, own] = [editor, same.open("t.md")].map((shown) => {
    const found = states(shown);
    assert.ok(found.length <= 1);
    return found[0] || null;
  });
  assert.equal(cross, own, `both surfaces agree on:\n${text}`);
  return cross;
}

const TASK = "- [ ] #task Ship import ^ship";

test("TQ1-TQ8 vectors verbatim: the states of a requirement", async () => {
  for (const [name, lines, expected] of [
    ["TQ1", [TASK, "\t- [ ] Accept an empty file ^r"], "pending"],
    ["TQ2", [TASK, "\t- [-] Accept an empty file ^r"], "dropped"],
    ["TQ3", [TASK, "\t- [>] [[#^empty|Accept an empty file]] ^r"], "carried"],
    ["TQ4 done owner", ["- [x] #task Ship import ^ship", "\t- [ ] Accept an empty file ^r"], "met"],
    ["TQ4 by hand", [TASK, "\t- [x] Accept an empty file ^r"], "met"],
    ["TQ4 by hand", [TASK, "\t- [X] Accept an empty file ^r"], "met"],
    ["TQ5", ["- [-] #task Ship import ^ship", "\t- [ ] Accept an empty file ^r"], "moot"],
    ["TQ6 dropped", [TASK, "\t- [-] Files", "\t\t- [ ] Accept an empty file ^r"], "excluded"],
    ["TQ6 carried", [TASK, "\t- [>] [[#^files|Files]]", "\t\t- [ ] Accept an empty file ^r"], "excluded"],
    ["TQ7", [TASK, "\t- [ ] Files", "\t\t- [ ] Accept an empty file ^r"], "pending"],
    ["TQ8", [TASK, "\t- [?] Accept an empty file ^r"], "pending"],
  ]) {
    assert.equal(await stateOf(lines), expected, name);
  }
});

test("TQ9-TQ12 vectors verbatim: what is not a requirement", async () => {
  for (const [name, lines, expected] of [
    ["TQ9 note", [TASK, "\t- Example from support ^r"], null],
    ["TQ9 requirement's note", [TASK, "\t- [ ] Files", "\t\t- Example ^r"], null],
    ["TQ9 under a note", [TASK, "\t- Notes", "\t\t- [ ] Call back ^r"], null],
    ["TQ9 in a drawer", [TASK, "\t- **Notes**", "\t\t- [ ] Call back ^r"], null],
    ["TQ9 in a log", [TASK, "\t- 🛠️ **WORK LOG**", "\t\t- [ ] Call back ^r"], null],
    ["TQ10 no task", ["- [ ] Pack charger ^r"], null],
    ["TQ10 fence", [TASK, "\t```", "\t- [ ] Accept an empty file ^r", "\t```"], null],
    ["TQ10 comment", [TASK, "%%", "\t- [ ] Accept an empty file ^r", "%%"], null],
    ["TQ11 twice", [TASK, "\t- [ ] One ^r", "\t- [ ] Two ^r"], null],
    ["TQ11 another case", [TASK, "\t- [ ] One ^R", "\t- [ ] Two ^r"], null],
    ["TQ11 a note", [TASK, "\t- [ ] One ^r", "", "Some text ^R"], null],
    ["TQ12", [TASK, "\t- [ ] #task Accept an empty file ^r"], "ready"],
  ]) {
    assert.equal(await stateOf(lines), expected, name);
  }
});

const TARGET = [
  TASK,
  "\t- [ ] Accept an empty file [created_at:: 2026-12-15T12:24] ^empty-input",
  "\t\t- Example from support ^sample",
].join("\n");

test("the ring's rules decide which links wear a diamond (TQ13)", async () => {
  const { vault, open } = makeEnv({
    "t.md": TARGET,
    [SOURCE]: [
      "See [[t#^empty-input]], ~~[[t#^empty-input|it]]~~ and [it](t.md#^empty-input).",
      "- [ ] #task Do [[t#^empty-input]] first",
      "Not [[t#^sample]], [[t#^gone]], [[t#Heading]] or [[nowhere#^empty-input]].",
      "![[t#^empty-input]] `[[t#^empty-input]]` %%[[t#^empty-input]]%%",
      "\t- ⛓️ **DEPENDS ON:** [[t#^empty-input]]",
      "\t- 🪢 **LINKS:** [[t#^empty-input]]",
      "```",
      "[[t#^empty-input]]",
      "```",
    ].join("\n"),
    "2026/20261227.md": ["## Pomodoros", "- [ ] (0900-0930)", "\t- [[t#^empty-input]]", "\t\t- see [[t#^empty-input]]"].join("\n"),
  });
  const editor = open(SOURCE);
  const daily = open("2026/20261227.md");
  await vault.settle();
  const text = editor.view.state.doc.toString();
  assert.deepEqual(editor.marks().map(({ at }) => text.slice(at, at + 5)), ["[[t#^", "~~[[t", "[it](", "[[t#^"]);
  assert.deepEqual(new Set(states(editor)), new Set(["pending"]));
  assert.deepEqual(states(daily), ["pending"], "only the prose link, never the Pomodoro row");
  assert.equal(editor.view.state.doc.toString(), text);
});

test("no robot and no TODO pill follow a link to a requirement (TQ14)", async () => {
  const { plugin, vault, open } = makeEnv({
    "t.md": [TASK, "\t- [ ] Ask [[agents/fix-it|🤖 fix-it]] TODO: soon ^r"].join("\n"),
    [SOURCE]: "[[t#^r]]",
  });
  const editor = open(SOURCE);
  await vault.settle();
  assert.deepEqual(states(editor), ["pending"]);
  const query = { linkpath: "t", blockId: "r", sourcePath: SOURCE };
  assert.equal(plugin.taskLinkAgentTargetResolve(query), null);
  assert.equal(plugin.taskTodoLinkPill(query, SOURCE, new Map()), null);
});

test("the tooltip names the requirement, its state and its note (TT8)", async () => {
  const { vault, open } = makeEnv({ "t.md": TARGET, [SOURCE]: "[[t#^empty-input]]" });
  const editor = open(SOURCE);
  await vault.settle();
  assert.equal(editor.marks()[0].tooltip, "Accept an empty file\nRequirement · Pending · t");
  const own = open("t.md", `[[#^empty-input]]\n${TARGET}`);
  assert.equal(own.marks()[0].tooltip, "Accept an empty file\nRequirement · Pending · this note");
  assert.equal(
    helpers.taskLinkMarkTooltip({ title: "- [>] [[#^x|Docs cover every flag]] ^s", state: "carried", targetPath: "t.md", sourcePath: SOURCE }),
    "Docs cover every flag\nRequirement · Carried · t",
  );
});

test("the host takes the six requirement states and nothing unknown", () => {
  const { doc } = dom();
  for (const state of REQ_STATES) {
    const host = helpers.buildTaskLinkMarkElement(doc, { state });
    assert.equal(host.getAttribute("class"), "bob-task-link-mark");
    assert.equal(host.getAttribute("data-state"), state);
    assert.equal(host.getAttribute("aria-label"), helpers.taskLinkReqStateLabel(state));
  }
  assert.equal(helpers.buildTaskLinkMarkElement(doc, { state: "flagged" }), null);
  assert.equal(helpers.taskLinkReqStateLabel("toString"), "");
});

test("a requirement and its task swap marks as the row is promoted and brought back (TQ15)", async () => {
  const { vault, open } = makeEnv({ "t.md": TARGET, [SOURCE]: "[[t#^empty-input]]" });
  const editor = open(SOURCE);
  assert.deepEqual(states(editor), [], "an unread note shows nothing");
  await vault.settle();
  assert.deepEqual(states(editor), ["pending"]);
  assert.equal(editor.marks()[0].swap, false, "a first paint never animates");
  const promoted = [
    TASK,
    "\t- [>] [[#^empty-input|Accept an empty file]]",
    "- [ ] #task Accept an empty file ^empty-input",
    "\t- Example from support ^sample",
  ].join("\n");
  vault.save("t.md", promoted);
  await vault.settle(200);
  assert.deepEqual(states(editor), ["ready"]);
  assert.equal(editor.marks()[0].swap, true);
  vault.save("t.md", TARGET);
  await vault.settle();
  assert.deepEqual(states(editor), ["pending"]);
});

test("an unsaved edit shows at once in its own note and soon in others (TQ16)", async () => {
  const { vault, open } = makeEnv({ "t.md": `[[#^empty-input]]\n${TARGET}`, [SOURCE]: "[[t#^empty-input]]" });
  const target = open("t.md");
  const editor = open(SOURCE);
  assert.deepEqual([states(target), states(editor)], [["pending"], ["pending"]]);
  target.edit("- [ ] #task Ship", "- [x] #task Ship");
  assert.deepEqual(states(target), ["met"], "on the same frame");
  await vault.settle();
  assert.deepEqual(states(editor), ["met"], "closing the owner is all it takes");
  target.edit("\t- [ ] Accept", "\t- [-] Accept");
  await vault.settle();
  assert.deepEqual([states(target), states(editor)], [["dropped"], ["dropped"]]);
  target.edit(" ^empty-input\n\t\t", "\n\t\t");
  await vault.settle();
  assert.deepEqual([states(target), states(editor)], [[], []], "without its name it cannot be a target");
  assert.deepEqual(vault.reads, [], "the open editor answers");
});

test("Reading view paints, updates and removes the diamond", async () => {
  const { plugin, vault } = makeEnv({ "t.md": TARGET, [SOURCE]: "" });
  const { doc, h } = dom();
  plugin.documents.push(doc);
  const anchor = (href) => h("a", { class: "internal-link", "data-href": href, href }, href);
  const [req, note, task] = ["t#^empty-input", "t#^sample", "t#^ship"].map(anchor);
  doc.body.appendChild(h("p", {}, "See ", req, " and ", note, " in ", task));
  const run = plugin.processors.find(({ order }) => order === 55).run;
  run(doc.body, { sourcePath: SOURCE });
  const marks = () => doc.querySelectorAll(".bob-task-link-mark");
  assert.deepEqual(marks().map((mark) => mark.getAttribute("data-state")), ["ready"], "the note is not read yet");
  await vault.settle();
  assert.deepEqual(marks().map((mark) => mark.getAttribute("data-state")), ["pending", "ready"]);
  assert.equal(req.previousSibling, marks()[0]);
  assert.equal(note.previousSibling.nodeType, 3, "a link to a note stays plain");
  assert.equal(marks()[0].getAttribute("aria-label"), "Accept an empty file\nRequirement · Pending · t");
  vault.save("t.md", TARGET.replace("- [ ] Accept", "- [-] Accept"));
  await vault.settle();
  assert.equal(marks()[0].getAttribute("data-state"), "dropped");
  vault.save("t.md", TARGET.replace(" ^empty-input", ""));
  await vault.settle();
  assert.deepEqual(marks().map((mark) => mark.getAttribute("data-state")), ["ready"]);
});

test("TG7-TG10 vectors: the diamonds are the requirement rows' own glyphs", () => {
  const css = fs.readFileSync(path.join(__dirname, "..", "plugins/bob-ledger-tools", "styles.css"), "utf8");
  const rule = (state) => css.slice(css.indexOf(`.bob-task-link-mark[data-state="${state}"] {`)).split("}")[0];
  assert.match(css, /--bob-task-link-ink: var\(--bob-task-link-req-color, var\(--bob-task-tag-color/);
  assert.match(css, /--bob-task-link-glyph: var\(--bob-req-glyph-pending\)/);
  for (const state of ["met", "dropped", "carried"]) {
    assert.match(rule(state), new RegExp(`--bob-task-link-glyph: var\\(--bob-req-glyph-${state}\\)`));
  }
});

// --- Cost ---------------------------------------------------------------------

const cpuMs = () => { const used = process.cpuUsage(); return (used.user + used.system) / 1000; };

test("a note with 2,000 links reads each target once and scans it once", async () => {
  const notes = { [SOURCE]: "" };
  for (let note = 0; note < 5; note += 1) {
    notes[`n${note}.md`] = Array.from({ length: 100 }, (_, i) =>
      `- [ ] #task Task ${i} ^t${i}\n\t- [ ] Step ${i} ^r${i}`).join("\n");
  }
  notes[SOURCE] = Array.from({ length: 1000 }, (_, i) =>
    `Line ${i} links [[n${i % 5}#^t${i % 100}]] and [[n${i % 5}#^r${i % 100}]]`).join("\n");
  const { plugin, vault, open } = makeEnv(notes);
  let forests = 0;
  const rowsForDoc = plugin.taskReqRowsForDoc;
  plugin.taskReqRowsForDoc = function counted(doc) { forests += 1; return rowsForDoc.call(this, doc); };
  let builds = 0;
  const build = plugin.buildTaskLinkMarkDecorations;
  plugin.buildTaskLinkMarkDecorations = function counted(...args) { builds += 1; return build.apply(this, args); };

  const editor = open(SOURCE);
  assert.equal(editor.marks().length, 1000, "rings do not wait for the reads");
  await vault.settle();
  assert.equal(editor.marks().length, 2000);
  assert.deepEqual([...vault.reads].sort(), ["n0.md", "n1.md", "n2.md", "n3.md", "n4.md"]);
  assert.equal(builds, 2, "the first paint and one repaint for all five notes");
  assert.equal(forests, 0, "the linking note names no requirement");

  let best = Infinity;
  for (let sample = 0; sample < 3; sample += 1) {
    const started = cpuMs();
    assert.equal(build.call(plugin, editor.view, "refresh").size, 2000);
    best = Math.min(best, cpuMs() - started);
  }
  assert.ok(best < 500, `a full build took ${best.toFixed(1)}ms`);
});

test("only a checkbox without #task makes the store follow a note", async () => {
  const { plugin, vault, open } = makeEnv({
    "tasks.md": TASK,
    "prose.md": "Some text ^block\n\n- a bullet ^bullet",
    "reqs.md": TARGET,
    [SOURCE]: "[[tasks#^ship]] [[prose#^block]] [[prose#^bullet]] [[reqs#^sample]] [[reqs#^empty-input]]",
  });
  plugin.taskTodoMarksEnabled = false;
  const editor = open(SOURCE);
  await vault.settle();
  assert.deepEqual(states(editor), ["ready", "pending"]);
  assert.deepEqual(vault.reads, ["reqs.md"], "with TODO pills off nothing else is read");
});

test("a note without a named requirement is never scanned for one", () => {
  const model = (text) => helpers.taskLinkMarkLiveDocModel(text, "t.md");
  const never = () => assert.fail("scanned");
  for (const text of ["", TASK, `${TASK}\n\t- [ ] Unnamed`, `${TASK}\n\t- Note ^n`, "- [ ] #task A ^r\n- [ ] #task B ^r"]) {
    assert.equal(helpers.taskLinkReqIndex(model(text), never).size, 0);
  }
  let scans = 0;
  const named = model(TARGET);
  const rows = () => { scans += 1; return helpers.taskReqForest(TARGET); };
  const index = helpers.taskLinkReqIndex(named, rows);
  assert.equal(helpers.taskLinkReqIndex(named, rows), index);
  assert.equal(scans, 1);
  assert.deepEqual([...index.keys()], ["empty-input"]);
  const other = helpers.taskLinkReqIndex(model(TARGET.replace("empty file", "empty note")), () =>
    helpers.taskReqForest(TARGET.replace("empty file", "empty note")));
  assert.notEqual(helpers.taskLinkReqSignature(index), helpers.taskLinkReqSignature(other), "a new title repaints the tooltip");
});
