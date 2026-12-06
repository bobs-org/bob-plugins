require("./hermetic-bob-env.cjs");
const assert = require("node:assert/strict");
const test = require("node:test");
const {
  TaskStatusCyclerPlugin,
  MarkdownView,
  helpers,
  createTextEditor,
  createCompleteAtCursorPlugin,
} = require("./task-status-cycler-harness.cjs");

function todayDailyPathGuess() {
  const now = new Date();
  const pad = (value) => String(value).padStart(2, "0");
  return `${now.getFullYear()}/${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}.md`;
}

const CLOSED_LINE = "- [x] 🍅 09:00–09:25 MEET standup";

function closeEditor() {
  return createTextEditor(
    ["## Pomodoros", "- [ ] 🍅 10:00–10:25 BUILD stuff", CLOSED_LINE].join("\n"),
    { line: 2, ch: 0 },
  );
}

function closePlugin(editor, { path = todayDailyPathGuess(), gapNotes = null, view = null } = {}) {
  const plugin = createCompleteAtCursorPlugin(editor, { path });
  plugin.app.plugins = {
    plugins: gapNotes ? { "bob-ledger-tools": { api: { gapNotes } } } : {},
  };
  plugin.app.workspace.getActiveViewOfType = () => view;
  return plugin;
}

function closingEntry() {
  return { line: 2, lineText: CLOSED_LINE, name: "MEET" };
}

test("gapNoteCloseLedgerApi accepts only the v2 offer API", () => {
  assert.equal(helpers.gapNoteCloseLedgerApi(null), null);
  assert.equal(helpers.gapNoteCloseLedgerApi({}), null);
  const v1 = { plugins: { plugins: { "bob-ledger-tools": { api: { gapNotes: { version: 1 } } } } } };
  assert.equal(helpers.gapNoteCloseLedgerApi(v1), null);
  const noOffer = {
    plugins: { plugins: { "bob-ledger-tools": { api: { gapNotes: { version: 2, open: async () => ({}) } } } } },
  };
  assert.equal(helpers.gapNoteCloseLedgerApi(noOffer), null);
  const good = {
    plugins: {
      plugins: {
        "bob-ledger-tools": {
          api: { gapNotes: { version: 2, offerForLine: async () => ({}), open: async () => ({}) } },
        },
      },
    },
  };
  assert.ok(helpers.gapNoteCloseLedgerApi(good));
});

test("close prompt stays silent outside today's note", async () => {
  const editor = closeEditor();
  const calls = [];
  const plugin = closePlugin(editor, {
    path: "2020/20200101.md",
    gapNotes: {
      version: 2,
      offerForLine: async (line) => { calls.push(line); return { ok: true, offer: null }; },
      open: async () => { throw new Error("must not open"); },
    },
  });
  const result = await plugin.maybePromptGapNoteAfterPomodoroClose({
    editor,
    sourcePath: "2020/20200101.md",
    markdownView: null,
    closingEntry: closingEntry(),
  });
  assert.deepEqual(result, { prompted: false, reason: "not-today" });
  assert.equal(calls.length, 0);
});

test("close prompt stays silent without the ledger API", async () => {
  const editor = closeEditor();
  const plugin = closePlugin(editor, { gapNotes: null });
  const result = await plugin.maybePromptGapNoteAfterPomodoroClose({
    editor,
    sourcePath: todayDailyPathGuess(),
    markdownView: null,
    closingEntry: closingEntry(),
  });
  assert.deepEqual(result, { prompted: false, reason: "unavailable" });
});

test("close prompt saves, fetches the relocated line, and opens the card", async () => {
  const editor = closeEditor();
  const saved = [];
  const fetched = [];
  const opened = [];
  const offer = { key: "2026-12-01@0925", date: "2026-12-01", pin: "0925", minutes: 35 };
  const plugin = closePlugin(editor, {
    gapNotes: {
      version: 2,
      offerForLine: async (line) => { fetched.push(line); return { ok: true, offer, thresholdMinutes: 15 }; },
      open: async (args) => { opened.push(args); return { ok: true }; },
    },
    view: { file: { path: todayDailyPathGuess() }, save: async () => { saved.push(true); } },
  });
  const result = await plugin.maybePromptGapNoteAfterPomodoroClose({
    editor,
    sourcePath: todayDailyPathGuess(),
    markdownView: null,
    closingEntry: closingEntry(),
  });
  assert.deepEqual(result, { prompted: true });
  assert.equal(saved.length, 1);
  assert.deepEqual(fetched, [3]);
  assert.deepEqual(opened, [{ offer }]);
});

test("close prompt asks nothing when bob offers nothing", async () => {
  const editor = closeEditor();
  let opened = 0;
  const plugin = closePlugin(editor, {
    gapNotes: {
      version: 2,
      offerForLine: async () => ({ ok: true, offer: null, thresholdMinutes: 15 }),
      open: async () => { opened += 1; return { ok: true }; },
    },
    view: null,
  });
  const result = await plugin.maybePromptGapNoteAfterPomodoroClose({
    editor,
    sourcePath: todayDailyPathGuess(),
    markdownView: null,
    closingEntry: closingEntry(),
  });
  assert.deepEqual(result, { prompted: false, reason: "no-offer" });
  assert.equal(opened, 0);
});

test("close prompt reports a line it cannot relocate", async () => {
  const editor = closeEditor();
  let fetched = 0;
  const plugin = closePlugin(editor, {
    gapNotes: {
      version: 2,
      offerForLine: async () => { fetched += 1; return { ok: true, offer: null }; },
      open: async () => ({ ok: true }),
    },
    view: null,
  });
  const result = await plugin.maybePromptGapNoteAfterPomodoroClose({
    editor,
    sourcePath: todayDailyPathGuess(),
    markdownView: null,
    closingEntry: { line: 99, lineText: "- [x] 🍅 07:00–07:25 MISSING entry", name: "MISSING" },
  });
  assert.deepEqual(result, { prompted: false, reason: "line-unknown" });
  assert.equal(fetched, 0);
});

function gapRowEditor() {
  return createTextEditor(["## Gaps", "- **0835**", "- **0900** lunch with Sam"].join("\n"), { line: 1, ch: 2 });
}

function gapRowPlugin(editor, gapNotes) {
  const plugin = new TaskStatusCyclerPlugin();
  const view = Object.assign(new MarkdownView(), { editor, file: { path: "2026/20261201.md" } });
  plugin.app = {
    plugins: { plugins: gapNotes ? { "bob-ledger-tools": { api: { gapNotes } } } : {} },
    workspace: {
      getActiveFile: () => view.file,
      getActiveViewOfType: () => view,
    },
  };
  return { plugin, view };
}

function claimV3(overrides = {}) {
  return {
    version: 3,
    claimGapRow: async () => true,
    ...overrides,
  };
}

test("gapNotesClaimApi accepts only the v3 claim API", () => {
  const editor = gapRowEditor();
  assert.equal(gapRowPlugin(editor, null).plugin.gapNotesClaimApi(), null);
  assert.equal(gapRowPlugin(editor, { version: 2, claimGapRow: async () => true }).plugin.gapNotesClaimApi(), null);
  assert.equal(gapRowPlugin(editor, { version: 3 }).plugin.gapNotesClaimApi(), null);
  assert.ok(gapRowPlugin(editor, claimV3()).plugin.gapNotesClaimApi());
});

test("cyclerGapRowLikelyAtCursor gates daily notes and bold rows", () => {
  const { plugin, view } = gapRowPlugin(gapRowEditor(), claimV3());
  assert.equal(plugin.cyclerGapRowLikelyAtCursor(view.editor, view), true);
  const heading = createTextEditor(["## Gaps", "- **0835**"].join("\n"), { line: 0, ch: 0 });
  assert.equal(plugin.cyclerGapRowLikelyAtCursor(heading, view), false);
  const task = createTextEditor(["- [ ] task"].join("\n"), { line: 0, ch: 0 });
  assert.equal(plugin.cyclerGapRowLikelyAtCursor(task, view), false);
  const other = Object.assign(new MarkdownView(), { editor: view.editor, file: { path: "projects/notes.md" } });
  assert.equal(plugin.cyclerGapRowLikelyAtCursor(view.editor, other), false);
  assert.equal(plugin.cyclerGapRowLikelyAtCursor(null, view), false);
});

test("Ctrl+Enter checking reports a claimable gap row", () => {
  const editor = gapRowEditor();
  const { plugin, view } = gapRowPlugin(editor, claimV3());
  assert.equal(plugin.handleToggleOpenDoneCommand(true, editor, view), true);
});

test("Ctrl+Enter on a gap row claims the key and skips the task toggle", async () => {
  const editor = gapRowEditor();
  const calls = [];
  const { plugin, view } = gapRowPlugin(editor, claimV3({
    claimGapRow: async (claimedEditor, claimedView) => {
      calls.push([claimedEditor, claimedView]);
      return true;
    },
  }));
  assert.equal(plugin.handleToggleOpenDoneCommand(false, editor, view), true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], editor);
  assert.equal(calls[0][1], view);
});

test("Ctrl+Enter falls back to the ordinary toggle when the claim declines", async () => {
  const editor = gapRowEditor();
  const { plugin, view } = gapRowPlugin(editor, claimV3({ claimGapRow: async () => false }));
  const resumed = [];
  const original = plugin.handleToggleOpenDoneAfterBank;
  plugin.handleToggleOpenDoneAfterBank = function afterBank(...args) {
    resumed.push(args[0]);
    return original.apply(this, args);
  };
  assert.equal(plugin.handleToggleOpenDoneCommand(false, editor, view), true);
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual(resumed, [false]);
  plugin.handleToggleOpenDoneAfterBank = original;
});

test("Ctrl+Enter on a gap row keeps today's behavior without the v3 API", () => {
  const editor = gapRowEditor();
  const { plugin, view } = gapRowPlugin(editor, { version: 2, offerForLine: async () => ({}), open: async () => ({}) });
  assert.equal(plugin.handleToggleOpenDoneCommand(true, editor, view), false);
  assert.equal(plugin.handleToggleOpenDoneCommand(false, editor, view), false);
  assert.equal(editor.getValue(), ["## Gaps", "- **0835**", "- **0900** lunch with Sam"].join("\n"));
});

test("Vim Ctrl+Enter on a gap row claims the key for the card", async () => {
  const editor = gapRowEditor();
  const calls = [];
  const { plugin } = gapRowPlugin(editor, claimV3({
    claimGapRow: async () => {
      calls.push(true);
      return true;
    },
  }));
  plugin.handleVimTaskToggleOpenDone();
  assert.equal(calls.length, 1);
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(calls.length, 1);
});
