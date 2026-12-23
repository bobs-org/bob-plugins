// A question keeps its type in every navigation gesture that names a
// Pomodoro or moves a task (bob-cli-13r.1.8; bob-cli `docs/questions.md`).
// The gestures run against the real ledger-tools type API.
const assert = require("node:assert/strict");
const test = require("node:test");
const { setConfig, QUESTIONS, themesWith } = require("./question-tasks-harness.cjs");
const {
  notices, helpers, NavigationHotkeysPlugin, TransactionEditor, createPomodoroMovePickerHarness,
} = require("./navigation-hotkeys-harness.cjs");

const NOTES = {
  "Tasks.md": { type: "[[area]]", task_type: "WRITE" },
  "asks.md": { type: "[[area]]", task_type: "QUESTION" },
  "Health.md": { type: "[[area]]", task_type: "BUILD" },
};
const QUESTION = "- [ ] #task Pair it [type:: QUESTION] ^one";
const ORDINARY = "- [ ] #task Ship it ^two";

// One day with a source entry linking the tasks of `Tasks.md`, the cursor on
// its first link, and every link selected.
function day({ name = "SOURCE", tasks = [QUESTION], entries = [], config } = {}) {
  const themes = themesWith(NOTES, config);
  const ids = tasks.map((line) => /\^(\w+)$/.exec(line)[1]);
  const content = [
    "## Pomodoros",
    `- [ ] () — ${name}`,
    ...ids.map((id) => `\t- [[Tasks#^${id}]]`),
    ...entries.flatMap((entry) => [`- [ ] () — ${entry}`, "\t- keep"]),
  ].join("\n");
  const file = { path: "Tasks.md", basename: "Tasks", extension: "md" };
  const notes = new Map([[file.path, tasks.join("\n")]]);
  const harness = createPomodoroMovePickerHarness({
    content,
    cursor: { line: 2, ch: 0 },
    app: {
      plugins: { plugins: { "bob-ledger-tools": { api: { themes } } } },
      workspace: { getLeavesOfType: () => [] },
      metadataCache: { getFirstLinkpathDest: (link) => link === "Tasks" ? file : null },
      vault: {
        getAbstractFileByPath: (path) => path === file.path ? file : null,
        cachedRead: async (target) => notes.get(target.path) ?? null,
        process: async (target, transform) => { notes.set(target.path, transform(notes.get(target.path))); },
      },
    },
  });
  harness.plugin.restoreTaskMoveSourceContext = () => {};
  const base = {
    sourceFile: harness.sourceFile,
    sourcePath: harness.sourceFile.path,
    sourceView: harness.view,
    editor: harness.editor,
    sourceContent: content,
    cursor: Object.freeze({ line: 2, ch: 0 }),
    scroll: null,
    countExplicit: false,
  };
  const session = (discovery) => Object.freeze({
    ...base, discovery, entries: discovery.context.entries, sourceEntry: discovery.context.entry,
  });
  const bullets = session(helpers.discoverMovablePomodoroBulletTargets(content, 2, ids.length - 1));
  const entry = session(helpers.discoverPomodoroEntryMoveTargets(content, 1));
  return {
    plugin: harness.plugin,
    themes,
    bullets,
    entry,
    tasks: () => notes.get("Tasks.md").split("\n"),
    names: () => harness.editor.getValue().split("\n").filter((line) => / — /.test(line)).map((line) => line.split(" — ")[1]),
    move: (row, options = {}) => harness.plugin.commitPomodoroBulletMoveSession(bullets, row, { typePreviewState: "ready", ...options }),
    existing: (wanted) => ({ kind: "existing", entry: bullets.entries.find((item) => item.name === wanted) }),
    rename: (to) => harness.plugin.commitPomodoroEntryMoveSession(entry, { kind: "rename", name: to }),
  };
}

const settle = async (picker, state) => {
  for (let tries = 0; tries < 50 && picker[state] === "loading"; tries += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.equal(picker[state], "ready");
};
const consequence = async (h, row, typeMode) => {
  const picker = new helpers.PomodoroBulletMovePickerModal(h.plugin.app, h.plugin, h.bullets);
  picker.open();
  await settle(picker, "moveTypePreviewState");
  const text = helpers.pomodoroBulletMovePickerConsequence(picker, row, typeMode);
  picker.close();
  return text;
};
const renameConsequence = async (h, name) => {
  const preview = await helpers.resolvePomodoroBulletMoveTypePreview(h.plugin, h.entry);
  return helpers.pomodoroEntryRenameTypeConsequence(
    { renameTypePreviewState: "ready", renameTypePreview: preview },
    { kind: "rename", name },
  );
};

test("moving a question to a new Pomodoro grows the new name", async () => {
  const h = day();
  const row = { kind: "new", name: "BUILD" };
  assert.equal(await consequence(h, row), "→ BUILD + QUESTION · new Pomodoro · ^one stays QUESTION");
  assert.equal(await h.move(row), true);
  assert.deepEqual(h.tasks(), [QUESTION]);
  assert.deepEqual(h.names(), ["BUILD + QUESTION"]);
  assert.match(notices.at(-1), /BUILD \+ QUESTION · \^one stays QUESTION$/);
});

test("Alt+Enter onto an existing Pomodoro still only grows the name", async () => {
  for (const typeMode of ["merge", "retype"]) {
    const h = day({ entries: ["BUILD"] });
    const row = h.existing("BUILD");
    assert.equal(await consequence(h, row), "→ BUILD + QUESTION · keeps QUESTION", "no retype is offered");
    assert.equal(await h.move(row, { typeMode, tabPick: "build" }), true);
    assert.deepEqual(h.tasks(), [QUESTION], typeMode);
    assert.ok(h.names().includes("BUILD + QUESTION"), typeMode);
  }
});

test("an ordinary task beside a question takes the typed name, never the question's type", async () => {
  const h = day({ tasks: [QUESTION, ORDINARY] });
  const row = { kind: "new", name: "BUILD" };
  assert.equal(
    await consequence(h, row),
    "→ BUILD + QUESTION · new Pomodoro · ^one stays QUESTION · retypes 1 task type",
  );
  assert.equal(await h.move(row), true);
  assert.deepEqual(h.tasks(), [QUESTION, "- [ ] #task Ship it [type:: BUILD] ^two"]);
  assert.deepEqual(h.names(), ["BUILD + QUESTION"]);
  assert.match(notices.at(-1), /1 task now BUILD · \^one stays QUESTION$/);
});

test("splitting a question off keeps its type", async () => {
  const h = day({ name: "BUILD + QUESTION", tasks: [QUESTION, ORDINARY] });
  const one = Object.freeze({
    ...h.bullets,
    discovery: helpers.discoverMovablePomodoroBulletTargets(h.bullets.sourceContent, 2, 0),
  });
  assert.equal(await h.plugin.commitPomodoroBulletSplitSession(one, { kind: "split", name: "BUILD" }, { typePreviewState: "ready" }), true);
  assert.equal(h.tasks()[0], QUESTION);
  assert.ok(h.names().includes("BUILD + QUESTION"));
});

test("a question stays itself under MEET", async () => {
  const h = day({ entries: ["MEET"] });
  const row = h.existing("MEET");
  assert.equal(await consequence(h, row), "→ MEET · ^one stays QUESTION under MEET");
  assert.equal(await h.move(row), true);
  assert.deepEqual(h.tasks(), [QUESTION]);
  assert.ok(h.names().includes("MEET"));
  assert.match(notices.at(-1), /\^one stays QUESTION under MEET$/);
});

test("renaming a Pomodoro keeps its questions and grows the name", async () => {
  const h = day({ tasks: [QUESTION, ORDINARY] });
  assert.equal(
    await renameConsequence(h, "BUILD"),
    "→ BUILD + QUESTION · ^one stays QUESTION · 1 task becomes BUILD",
  );
  assert.equal(await h.rename("build"), true);
  assert.deepEqual(h.tasks(), [QUESTION, "- [ ] #task Ship it [type:: BUILD] ^two"]);
  assert.deepEqual(h.names(), ["BUILD + QUESTION"]);
  assert.equal(notices.at(-1), "Renamed Pomodoro #1 to BUILD + QUESTION · 1 task now BUILD · ^one stays QUESTION");
});

test("two questions add their type once", async () => {
  const h = day({ tasks: [QUESTION, "- [ ] #task Why? [type:: QUESTION] ^two"] });
  assert.equal(await renameConsequence(h, "BUILD"), "→ BUILD + QUESTION · 2 questions stay QUESTION");
  assert.equal(await h.rename("BUILD"), true);
  assert.deepEqual(h.names(), ["BUILD + QUESTION"]);
});

test("a rename that only a question undoes writes nothing and says why", async () => {
  const h = day({ name: "BUILD + QUESTION" });
  assert.equal(await h.rename("BUILD"), false);
  assert.deepEqual(h.names(), ["BUILD + QUESTION"]);
  assert.deepEqual(h.tasks(), [QUESTION]);
  assert.equal(notices.at(-1), "^one stays QUESTION, so Pomodoro #1 is still named BUILD + QUESTION");
});

test("renaming to MEET leaves the question alone", async () => {
  const h = day({ tasks: [QUESTION, ORDINARY] });
  assert.equal(await renameConsequence(h, "MEET"), "^one stays QUESTION under MEET · 1 task becomes MEET");
  assert.equal(await h.rename("MEET"), true);
  assert.deepEqual(h.tasks(), [QUESTION, "- [ ] #task Ship it [type:: MEET] ^two"]);
  assert.deepEqual(h.names(), ["MEET"]);
});

test("without a questions block every gesture retypes as before", async () => {
  for (const act of [
    (h) => h.move({ kind: "new", name: "BUILD" }),
    (h) => h.move(h.existing("BUILD"), { typeMode: "retype" }),
    (h) => h.rename("BUILD"),
  ]) {
    const h = day({ entries: ["BUILD"], config: {} });
    assert.equal(await act(h), true);
    assert.deepEqual(h.tasks(), ["- [ ] #task Pair it [type:: BUILD] ^one"]);
    assert.ok(!h.names().some((name) => /\+/.test(name)), h.names().join());
  }
});

// Move `lines` of asks.md, whose tasks default to QUESTION, to Health.md.
async function moveNote(lines, { config = { questions: QUESTIONS }, to = "Health.md" } = {}) {
  const themes = themesWith(NOTES, config);
  const source = lines.join("\n");
  const store = new Map([
    ["asks.md", source],
    ["Health.md", ["---", 'type: "[[area]]"', "---", "", "## Tasks", ""].join("\n")],
  ]);
  const fileFor = (path) => ({ path, basename: path.replace(/\.md$/, ""), extension: "md" });
  const plugin = new NavigationHotkeysPlugin();
  plugin.app = {
    plugins: { plugins: { "bob-ledger-tools": { api: { themes } } } },
    metadataCache: {
      getFileCache: (file) => ({ frontmatter: NOTES[file.path] || null }),
      getFirstLinkpathDest: () => null,
    },
    workspace: { getLeavesOfType: () => [] },
    vault: {
      getMarkdownFiles: () => [...store.keys()].map(fileFor),
      cachedRead: async (file) => store.get(file.path),
      process: async (file, run) => { store.set(file.path, run(store.get(file.path))); },
    },
  };
  const editor = new TransactionEditor(source, { line: 0, ch: 0 });
  plugin.getActiveMarkdownView = () => ({ editor, file: fileFor("asks.md") });
  const { targets } = helpers.discoverMovableObsidianTaskTargets(source, 0, 0);
  const result = await plugin.planAndWriteTaskMoveFiles({
    sourcePath: "asks.md", destinationPath: to, sourceContent: source, targets, editor, cursor: { line: 0, ch: 0 },
  });
  assert.equal(result.ok, true, result.reason);
  // The move also gives each task its dependency ID; that is not the point here.
  return store.get(to).split("\n")
    .filter((line) => /Pair it|Nested/.test(line))
    .map((line) => line.replace(/ \[id:: [^\]]*\]/, ""));
}

test("a routed question takes its note's type with it", async () => {
  assert.deepEqual(
    await moveNote(["- [ ] #task Pair it ^one", "\t- [ ] #task Nested ^two", "- [ ] #task Stays ^three"]),
    ["- [ ] #task Pair it [type:: QUESTION] ^one", "\t- [ ] #task Nested [type:: QUESTION] ^two"],
  );
  assert.deepEqual(await moveNote([QUESTION]), [QUESTION], "a written type needs no help");
  assert.deepEqual(await moveNote(["- [ ] #task Pair it [type:: FIX] ^one"]), ["- [ ] #task Pair it [type:: FIX] ^one"]);
});

test("without a questions block a routed task takes the destination's type", async () => {
  assert.deepEqual(await moveNote(["- [ ] #task Pair it ^one"], { config: {} }), ["- [ ] #task Pair it ^one"]);
  setConfig(null);
});
