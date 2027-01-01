// api.taskRecur.commitClose: one write, one undo, preimage guard, notices.
const assert = require("node:assert/strict");
const Module = require("node:module");
const test = require("node:test");
const { Cm6MappingEditor } = require("./cm6-mapping-editor.cjs");

class TestMarkdownView {}
class TestPlugin {
  constructor(app) { this.app = app; }
  addCommand(command) { (this.commands ||= []).push(command); }
  registerEditorExtension(extension) { (this.editorExtensions ||= []).push(extension); }
  registerEvent(ref) { (this.registeredEvents ||= []).push(ref); }
  registerMarkdownCodeBlockProcessor(language, handler) { (this.codeBlocks ||= {})[language] = handler; }
  registerMarkdownPostProcessor() {}
  registerInterval(handle) { (this.intervals ||= []).push(handle); return handle; }
}

const originalLoad = Module._load;
Module._load = function loadWithObsidianStubs(request, parent, isMain) {
  if (request === "obsidian") {
    class EmptyClass {}
    return { MarkdownRenderChild: EmptyClass, MarkdownView: TestMarkdownView, Notice: EmptyClass, Plugin: TestPlugin, Platform: { isDesktopApp: true }, normalizePath: (value) => value, parseYaml: () => ({}) };
  }
  if (request === "@codemirror/state") return { Prec: { highest: (value) => value } };
  if (request === "@codemirror/view") return { EditorView: class EditorView {}, keymap: { of: (value) => value } };
  if (request === "@codemirror/commands") return { undoDepth: (state) => state.undoGroups };
  return originalLoad.call(this, request, parent, isMain);
};
const LedgerToolsPlugin = require("../plugins/bob-ledger-tools/main.js");
const helpers = LedgerToolsPlugin.helpers;
Module._load = originalLoad;

const CLOCK = "2026-12-16T10:35";
const BARE = "- [ ] #task Brush teeth #gtd #pre [repeat:: every day] [due:: 2026-12-16]\n";
const PATH = "Areas/home.md";

class CommitEditor extends Cm6MappingEditor {
  constructor(content, cursor = { line: 0, ch: 0 }) {
    super(content, cursor);
    const editor = this;
    this.cm = {
      state: { get undoGroups() { return editor.undoGroups; } },
      dispatch(spec) {
        const changes = (spec.changes || []).map((change) => ({
          from: editor.positionOf(change.from),
          to: editor.positionOf(change.to),
          text: String(change.insert == null ? "" : change.insert),
        }));
        editor.transaction({ changes });
        if (spec.selection) editor.cursor = editor.positionOf(spec.selection.anchor);
      },
    };
  }
}

function makeVault(initial = {}) {
  const sources = new Map(Object.entries(initial));
  const files = new Map([...sources.keys()].map((path) => [path, { path }]));
  return {
    files,
    sources,
    getAbstractFileByPath: (path) => files.get(path) || null,
    cachedRead: async (file) => sources.get(file.path) || "",
    read: async (file) => sources.get(file.path) || "",
    process: async (file, update) => {
      const next = update(sources.get(file.path) || "");
      sources.set(file.path, next);
      return next;
    },
  };
}

function makeApi(vault) {
  const plugin = new LedgerToolsPlugin({ vault, workspace: {}, metadataCache: {} });
  plugin.app = { vault, workspace: {}, metadataCache: {} };
  return { plugin, api: helpers.createTaskRecurApi(plugin) };
}

test("commitClose writes spawn, closed_at, and a one-step CM6 undo", async () => {
  const editor = new CommitEditor(BARE, { line: 0, ch: 4 });
  const { plugin, api } = makeApi(makeVault({ [PATH]: BARE }));
  const result = await api.commitClose({ editor, file: { path: PATH }, line: 0, kind: "done", clock: CLOCK });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.match(editor.getValue(), /\[x\].*Brush teeth/);
  assert.match(editor.getValue(), /\[closed_at:: 2026-12-16T10:35\]/);
  assert.match(editor.getValue(), /\[due:: 2026-12-17\]/);
  assert.match(result.notice, /^Done · next tomorrow/);
  assert.equal(editor.undoGroups, 1);
  assert.equal(result.via, "cm.dispatch");
});

test("commitClose accepts every open Tasks mark, including Next and In Progress", async () => {
  const { api } = makeApi(makeVault());
  for (const mark of ["/", "*", "?"]) {
    const source = BARE.replace("- [ ]", `- [${mark}]`);
    const editor = new CommitEditor(source, { line: 0, ch: 4 });
    const result = await api.commitClose({ editor, file: { path: PATH }, line: 0, kind: "done", clock: CLOCK });
    assert.equal(result.ok, true, `${mark}: ${JSON.stringify(result)}`);
    assert.match(editor.getValue(), /^- \[[ ?]\] #task Brush teeth.*\[due:: 2026-12-17\]/m, mark);
    assert.match(editor.getValue(), /^- \[x\] #task Brush teeth.*\[closed_at:: 2026-12-16T10:35\]/m, mark);
  }
});

test("commitClose swallows a repeat of the same block preimage", async () => {
  const editor = new CommitEditor(BARE, { line: 0, ch: 4 });
  const { api } = makeApi(makeVault({ [PATH]: BARE }));
  const first = await api.commitClose({ editor, file: { path: PATH }, line: 0, kind: "done", clock: CLOCK });
  assert.equal(first.ok, true);
  editor.content = BARE;
  const second = await api.commitClose({ editor, file: { path: PATH }, line: 0, kind: "done", clock: CLOCK });
  assert.equal(second.ok, true);
  assert.equal(second.swallowed, true);
  assert.equal(editor.undoGroups, 1);
});

test("commitClose maps planner refusals onto the contract codes", async () => {
  const { api } = makeApi(makeVault());
  const undated = await api.commitClose({
    editor: new CommitEditor("- [ ] #task Water [repeat:: every day]\n"),
    file: { path: PATH },
    line: 0,
    kind: "done",
    clock: CLOCK,
  });
  assert.equal(undated.ok, false);
  assert.equal(undated.code, "recurring_undated");
  assert.match(undated.message, /every day/);
  assert.match(undated.message, /Task Card r \(Space r\)/);
  const badRule = await api.commitClose({
    editor: new CommitEditor("- [ ] #task Water [repeat:: every foo] [due:: 2026-12-16]\n"),
    file: { path: PATH },
    line: 0,
    kind: "done",
    clock: CLOCK,
  });
  assert.equal(badRule.ok, false);
  assert.equal(badRule.code, "recurring_rule_unsupported");
  assert.match(badRule.message, /every foo/);
  assert.match(badRule.message, /fix the rule with Task Card r \(Space r\)/);
  const closed = await api.commitClose({
    editor: new CommitEditor("- [x] #task Water [repeat:: every day] [due:: 2026-12-16]\n"),
    file: { path: PATH },
    line: 0,
    kind: "done",
    clock: CLOCK,
  });
  assert.equal(closed.ok, false);
  assert.equal(closed.code, "recurring_not_open");
});

test("commitClose refuses vault.process when the live note drifted", async () => {
  const vault = makeVault({ [PATH]: BARE });
  const { api } = makeApi(vault);
  const originalProcess = vault.process.bind(vault);
  vault.process = async (file, update) => {
    vault.sources.set(PATH, BARE.replace("Brush teeth", "Floss"));
    return originalProcess(file, update);
  };
  const result = await api.commitClose({
    file: vault.files.get(PATH),
    line: 0,
    kind: "done",
    clock: CLOCK,
  });
  assert.equal(result.ok, false);
  assert.equal(result.code, "recurring_block_changed");
  assert.equal(vault.sources.get(PATH).includes("Floss"), true);
});

test("commitClose writes another note through vault.process", async () => {
  const vault = makeVault({ [PATH]: BARE });
  const { api } = makeApi(vault);
  const result = await api.commitClose({
    file: vault.files.get(PATH),
    line: 0,
    kind: "done",
    clock: CLOCK,
  });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.via, "vault.process");
  assert.match(vault.sources.get(PATH), /\[x\].*Brush teeth/);
  assert.match(vault.sources.get(PATH), /\[due:: 2026-12-17\]/);
});

test("close notices name the next date, recipe, and still-due suffix", () => {
  assert.equal(
    helpers.taskRecurFormatCloseNotice({ next_dates: { due: "2026-12-17" }, still_due: false }, "done", { day: "2026-12-16" }),
    "Done · next tomorrow",
  );
  assert.match(
    helpers.taskRecurFormatCloseNotice(
      { next_dates: { due: "2027-01-01" }, moved_requirements: 2, moved_drawers: ["Template"], kept_notes: 1, still_due: false },
      "done",
      { day: "2026-12-01" },
    ),
    /^Done · next Fri, Jan 1, 2027 — 2 steps and Template came along · ↩ Dec 1 kept 1 note$/,
  );
  assert.match(
    helpers.taskRecurFormatCloseNotice({ next_dates: { due: "2026-12-14" }, still_due: true }, "done", { day: "2026-12-16" }),
    /still due/,
  );
  assert.match(helpers.taskRecurFormatCloseNotice({ skipped: true, next_dates: { due: "2026-12-17" } }, "skip", { day: "2026-12-16" }), /^Skipped Dec 16 · next tomorrow/);
  assert.match(helpers.taskRecurFormatCloseNotice({ stopped: true }, "stop", { day: "2026-12-16" }), /^Stopped repeating · Dec 16 was the last$/);
});

test("a closed occurrence keeps its answer above the new back link", async () => {
  const answer = "\t- 🅰️ **ANSWER:** *2026-12-15 10:02* — Yes\n\t\t- with a detail\n";
  const source = `- [ ] #task Brush teeth [repeat:: every day] [due:: 2026-12-16] ^teeth\n${answer}\t- a note\n`;
  const editor = new CommitEditor(source, { line: 0, ch: 4 });
  const { api } = makeApi(makeVault({ [PATH]: source }));
  const closed = await api.commitClose({ editor, file: { path: PATH }, line: 0, kind: "done", clock: CLOCK });
  assert.equal(closed.ok, true, JSON.stringify(closed));
  assert.equal(editor.getValue(), [
    "- [?] #task Brush teeth [repeat:: every day] [due:: 2026-12-17] [created:: 2026-12-16] ^teeth-20261217",
    "\t- 🪢 **LINKS:** recurred from [[#^teeth]]",
    "- [x] #task Brush teeth [closed_at:: 2026-12-16T10:35] [repeat:: every day] [due:: 2026-12-16] [completion:: 2026-12-16] ^teeth",
    `${answer}\t- 🪢 **LINKED FROM:** [[#^teeth-20261217]] (recurred from)`,
    "\t- a note",
    "",
  ].join("\n"), "the next occurrence starts without the old answer");
});

test("commitReopenReversal reverses a pristine spawn in one write", async () => {
  const source = "- [ ] #task Brush teeth [repeat:: every day] [due:: 2026-12-16] ^teeth\n";
  const editor = new CommitEditor(source, { line: 0, ch: 4 });
  const { api } = makeApi(makeVault({ [PATH]: source }));
  const closed = await api.commitClose({ editor, file: { path: PATH }, line: 0, kind: "done", clock: CLOCK });
  assert.equal(closed.ok, true, JSON.stringify(closed));
  const reversed = await api.commitReopenReversal({ editor, file: { path: PATH }, line: closed.closedLine, clock: "2026-12-16T10:40" });
  assert.equal(reversed.ok, true, JSON.stringify(reversed));
  assert.equal(reversed.state, "pristine");
  assert.match(editor.getValue(), /^- \[ \] #task Brush teeth/m);
  assert.doesNotMatch(editor.getValue(), /\[completion::/);
  assert.doesNotMatch(editor.getValue(), /recurred from/);
});

test("a reopen that was shown to the user writes only that note", async () => {
  const source = "- [ ] #task Brush teeth [repeat:: every day] [due:: 2026-12-16] ^teeth\n";
  const editor = new CommitEditor(source, { line: 0, ch: 4 });
  const { api } = makeApi(makeVault({ [PATH]: source }));
  const { closedLine: line } = await api.commitClose({ editor, file: { path: PATH }, line: 0, kind: "done", clock: CLOCK });
  const shown = editor.getValue();
  const reopen = (expected) => api.commitReopenReversal({ editor, file: { path: PATH }, line, clock: "2026-12-16T10:40", expected });
  const refused = await reopen(shown.replace("teeth", "tooth"));
  assert.deepEqual([refused.ok, refused.code, editor.getValue()], [false, "recurring_block_changed", shown]);
  assert.equal((await reopen(shown)).state, "pristine", "a refusal is not remembered");
});

test("an edited spawn reopens N only and names the leftover occurrence", async () => {
  const source = "- [ ] #task Brush teeth [repeat:: every day] [due:: 2026-12-16] ^teeth\n";
  const editor = new CommitEditor(source, { line: 0, ch: 4 });
  const { api } = makeApi(makeVault({ [PATH]: source }));
  const closed = await api.commitClose({ editor, file: { path: PATH }, line: 0, kind: "done", clock: CLOCK });
  assert.equal(closed.ok, true, JSON.stringify(closed));
  editor.content = editor.getValue().replace(
    "Brush teeth [repeat:: every day] [due:: 2026-12-17]",
    "Brush teeth harder [repeat:: every day] [due:: 2026-12-17]",
  );
  const reversed = await api.commitReopenReversal({ editor, file: { path: PATH }, line: closed.closedLine, clock: "2026-12-16T10:40" });
  assert.equal(reversed.ok, true, JSON.stringify(reversed));
  assert.equal(reversed.state, "spawn_edited");
  assert.equal(reversed.code, "recurring_spawn_edited");
  assert.match(reversed.notice, /next occurrence left alone/);
  assert.match(editor.getValue(), /Brush teeth harder/);
});

test("a recurrence takes an ID that the other note of an idea note pair does not use", async () => {
  const line = BARE.replace("\n", " ^teeth\n");
  const caches = {
    [PATH]: { frontmatter: { type: "[[area]]", idea_note: "[[home_ideas]]" }, blocks: { teeth: {} } },
    "Areas/home_ideas.md": { frontmatter: { type: "[[idea_note]]", parent: "[[home]]" }, blocks: {} },
  };
  const nextId = async () => {
    const vault = makeVault({ [PATH]: line, "Areas/home_ideas.md": "" });
    vault.getMarkdownFiles = () => [...vault.files.values()];
    helpers.setIdeaNoteApp({ vault, metadataCache: { getFileCache: (file) => caches[file.path] } });
    const { api } = makeApi(vault);
    const result = await api.commitClose({ file: { path: PATH }, line: 0, kind: "done", clock: CLOCK });
    assert.equal(result.ok, true, JSON.stringify(result));
    return /- \[[^x]\].*\^([a-z0-9-]+)/.exec(vault.sources.get(PATH))[1];
  };
  try {
    const free = await nextId();
    caches["Areas/home_ideas.md"].blocks[free] = {};
    assert.notEqual(await nextId(), free);
  } finally {
    helpers.setIdeaNoteApp(null);
  }
});
