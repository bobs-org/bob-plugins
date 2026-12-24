// Ctrl+O returns to the task an answer just settled: the real Block ID Prompt,
// Navigation Hotkeys, Task Status Cycler, and Ledger Tools taskSettle together.
const assert = require("node:assert/strict");
const test = require("node:test");
const { makePlugin, laneEntry, land, flushAll, DATE } = require("./navigation-review-gestures-harness.cjs");
const { LedgerToolsPlugin } = require("./ledger-tools-harness.cjs");
const { TaskStatusCyclerPlugin, installTasksCloseCommand } = require("./task-status-cycler-harness.cjs");
const { Plugin: BlockIdPromptPlugin, helpers: linkHelpers, createTFile, createMarkdownView } =
  require("./block-id-prompt-harness.cjs");

const AREA = "Areas/review.md";
const OTHER = "Areas/other.md";
const INBOX = "mac_inbox.md";
const DAILY = "2026/20261008.md";
const AREA_HEAD = ["---", 'type: "[[area]]"', "---", "## Tasks", ""];
const INBOX_HEAD = ["---", 'type: "[[area]]"', "parent: [[inbox]]", "---", "## Tasks", ""];

function lineWith(text, needle) {
  const matches = text.split("\n").flatMap((line, index) => (line.includes(needle) ? [index] : []));
  assert.equal(matches.length, 1, `exactly one line has ${needle} in:\n${text}`);
  return matches[0];
}

// `notes` maps path -> raw lines; every note starts as a settle fixpoint.
// `queue` lists `[tier, path, needle]` review rows in walk order.
function fixture({ notes, queue, activePath = AREA }) {
  const ledger = new LedgerToolsPlugin();
  ledger.app = { plugins: { plugins: {} }, vault: {}, workspace: {} };
  const settle = ledger.taskSettleApi();
  const settled = {};
  for (const [path, lines] of Object.entries(notes)) {
    settled[path] = settle.settleNote({ path, contents: lines.join("\n"), today: DATE }).contents;
  }
  const rows = queue.map(([tier, path, needle], index) => {
    const line = lineWith(settled[path], needle);
    return {
      ...laneEntry({ tier, path, line: line + 1, text: needle, rank: index + 1, tierRank: 1, tierTotal: 1 }),
      originalMarkdown: settled[path].split("\n")[line],
      blockId: (/ \^([\w-]+)$/.exec(settled[path].split("\n")[line]) || [])[1] || null,
    };
  });
  const f = makePlugin({ rows, activePath, notes: settled, areaPaths: Object.keys(notes) });
  const nav = f.plugin;
  const { app } = nav;
  const ledgerApi = app.plugins.plugins["bob-ledger-tools"].api;
  ledger.app = app;
  ledgerApi.taskSettle = settle;
  ledgerApi.freshness.version = 7;
  nav.navTaskSettleToday = () => DATE;
  f.contents.set(DAILY, "## Pomodoros\n- [ ] Current (10:00-10:25)\n");
  if (notes[INBOX]) f.contents.set("inbox.md", '---\ntype: "[[area]]"\n---\n');

  const files = new Map([...f.contents.keys()].map((path) => {
    const file = createTFile(path);
    file.basename = path.split("/").pop().replace(/\.md$/, "");
    return [path, file];
  }));
  const views = new Map([...f.editors].map(([path, editor]) => {
    editor.listSelections = () => [{ anchor: editor.getCursor(), head: editor.getCursor() }];
    const view = createMarkdownView(files.get(path));
    return [path, Object.assign(view, { editor, getViewType: () => "markdown" })];
  }));
  const activeView = () => views.get(f.activePath());
  const read = async (file) => f.editors.get(file.path)?.getValue() ?? f.contents.get(file.path);
  Object.assign(app.vault, {
    getAbstractFileByPath: (path) => files.get(path) || null,
    getMarkdownFiles: () => [...files.values()],
    read,
    cachedRead: read,
    modify: async (file, text) => { f.contents.set(file.path, text); },
  });
  const leaves = [...views.values()].map((view) => ({ view }));
  Object.assign(app.workspace, {
    getActiveFile: () => files.get(f.activePath()),
    getActiveViewOfType: activeView,
    getLeavesOfType: (type) => (type === "markdown" ? leaves : []),
    iterateAllLeaves: (visit) => leaves.forEach(visit),
  });
  const frontmatter = (path) => (path === INBOX
    ? { type: "[[area]]", parent: "[[inbox]]" }
    : path === DAILY ? {} : { type: "[[area]]" });
  Object.assign(app.metadataCache, {
    getFileCache: (file) => ({ frontmatter: frontmatter(file.path) }),
    getFirstLinkpathDest: (link) => {
      const want = String(link || "").replace(/\.md$/, "");
      return [...files.values()].find((file) => file.path === `${want}.md` || file.basename === want) || null;
    },
    fileToLinktext: (file) => file.path.replace(/\.md$/, ""),
  });
  nav.readLinkPickerNoteContent = async (path) => read({ path });

  const cycler = new TaskStatusCyclerPlugin();
  cycler.app = app;
  cycler.getCreatedDateString = () => DATE;
  cycler.getActiveMarkdownView = activeView;
  cycler.scheduleCenterEditorLineInView = () => {};
  const cyclerApi = {
    version: 6,
    completeTaskAtCursor(editor, options) {
      installTasksCloseCommand(cycler, editor);
      return cycler.completeTaskAtCursor(editor, options);
    },
  };
  app.plugins.plugins["task-status-cycler"] = { api: cyclerApi };
  app.plugins.plugins["bob-navigation-hotkeys"] = { api: nav.api };

  const linker = new BlockIdPromptPlugin();
  linker.app = app;
  linker.now = () => new Date(2026, 9, 8, 10, 5);
  linker.suppressEditorScans = () => {};
  linker.resolveTodayDailyFile = () => files.get(DAILY);
  linker.promptPomodoroLinkTarget = async ({ model }) => linkHelpers.defaultPomodoroLinkChoice(model);
  let prompted = null;
  linker.openBlockIdPrompt = (source) => { prompted = source; linker.promptOpen = true; };

  const editor = () => f.editors.get(f.activePath());
  return {
    ...f, nav, cycler, cyclerApi, linker, settle,
    editor,
    text: (path = f.activePath()) => f.editors.get(path)?.getValue() ?? f.contents.get(path),
    row: () => editor().getLine(editor().getCursor().line),
    put(needle, path = f.activePath()) {
      f.editors.get(path).setCursor(lineWith(f.editors.get(path).getValue(), needle), 0);
    },
    // Ctrl+Shift+Enter, answering the block-ID prompt with `newId` if it opens.
    async link(newId = null) {
      prompted = null;
      await linker.openPomodoroTaskLink(editor(), activeView());
      assert.equal(Boolean(prompted), Boolean(newId), "the block-ID prompt opens only without an ID");
      if (prompted) {
        linker.promptOpen = false;
        assert.equal(await linker.submitPomodoroTaskLinkBlockId(prompted, newId), true);
      }
      await flushAll(nav);
    },
    back: () => nav.traverseVimJumpHistory(-1, 1, editor()),
    forward: () => nav.traverseVimJumpHistory(1, 1, editor()),
  };
}

// The older jump Ctrl+O used to fall through to.
function seedOlderJump(f, needle = "^closed", path = AREA) {
  const line = lineWith(f.text(path), needle);
  assert.equal(f.nav.recordJump({ path, line, ch: 0 }, { path, line: 0, ch: 0 }), true);
  f.editors.get(path).setCursor(0, 0);
}

function assertAt(f, needle, path, message) {
  assert.equal(f.activePath(), path, message);
  assert.ok(f.row().includes(needle), `${message}: expected ${needle}, saw ${JSON.stringify(f.row())}\n${
    JSON.stringify(f.nav.vimJumpHistory)}\n${f.text()}`);
}

const area = (...tasks) => [...AREA_HEAD, ...tasks, ""];
const READY = "- [ ] #task Build the thing";
const SECOND = "- [ ] #task Second row ^second";
const LANE = "- [*] #task Next row [fresh:: 2026-10-01] ^lane";
const CLOSED = "- [x] #task Closed earlier ^closed";

test("a linked walk row is the first Ctrl+O when the next row slides into its line", async () => {
  const f = fixture({
    notes: { [AREA]: area(READY, SECOND, LANE, CLOSED) },
    queue: [["new", AREA, "Build the thing"], ["new", AREA, "^second"]],
  });
  seedOlderJump(f);
  await land(f);
  const line = f.editor().getCursor().line;
  await f.link("build");
  assertAt(f, "^second", AREA, "the walk advanced");
  assert.equal(f.editor().getCursor().line, line, "the next row took the answered row's line");
  assert.ok(lineWith(f.text(), "^build") > line, "the linked task moved down");
  assert.match(f.contents.get(DAILY), /\[\[Areas\/review#\^build\]\]/);
  assert.equal(await f.back(), true);
  assertAt(f, "^build", AREA, "Ctrl+O");
});

test("a linked walk row is the first Ctrl+O when the next row is on another line", async () => {
  const f = fixture({
    notes: { [AREA]: area(READY, SECOND, LANE, CLOSED) },
    queue: [["new", AREA, "Build the thing"], ["next", AREA, "^lane"]],
  });
  seedOlderJump(f);
  await land(f);
  await f.link("build");
  assertAt(f, "^lane", AREA, "the walk advanced");
  assert.equal(await f.back(), true);
  assertAt(f, "^build", AREA, "Ctrl+O");
});

test("a linked walk row is the first Ctrl+O when the next row is in another note", async () => {
  const f = fixture({
    notes: { [AREA]: area(READY, SECOND, LANE, CLOSED), [OTHER]: area("- [ ] #task Elsewhere ^elsewhere") },
    queue: [["new", AREA, "Build the thing"], ["new", OTHER, "^elsewhere"]],
  });
  seedOlderJump(f);
  await land(f);
  await f.link("build");
  assertAt(f, "^elsewhere", OTHER, "the walk advanced");
  assert.equal(await f.back(), true);
  assertAt(f, "^build", AREA, "Ctrl+O");
});

test("a link outside the walk is the first Ctrl+O", async () => {
  const f = fixture({ notes: { [AREA]: area(READY, SECOND, LANE, CLOSED) }, queue: [["new", AREA, "^second"]] });
  seedOlderJump(f);
  f.put("Build the thing");
  const line = f.editor().getCursor().line;
  await f.link("build");
  assert.equal(f.editor().getCursor().line, line, "the cursor stays on its physical line");
  assertAt(f, "^second", AREA, "the next row slid under the cursor");
  assert.equal(await f.back(), true);
  assertAt(f, "^build", AREA, "Ctrl+O");
});

for (const walking of [true, false]) {
  test(`an inbox task linked ${walking ? "in" : "outside"} the walk is the first Ctrl+O in its new note`, async () => {
    const f = fixture({
      notes: {
        [INBOX]: [...INBOX_HEAD, "- [ ] #task Inbox first ^first", READY, SECOND, ""],
        [AREA]: area(LANE, CLOSED),
      },
      queue: [["new", INBOX, "Build the thing"], ["next", AREA, "^lane"]],
      activePath: INBOX,
    });
    f.nav.promptInboxRoute = async () => ({ kind: "move", path: AREA, name: "review" });
    seedOlderJump(f, "^first", INBOX);
    if (walking) await land(f);
    else f.put("Build the thing");
    const inboxEditor = f.editor();
    const committed = [];
    const commit = f.nav.commitInboxRoute.bind(f.nav);
    f.nav.commitInboxRoute = async (request) => {
      const before = inboxEditor.getCursor();
      const result = await commit(request);
      committed.push({ before, after: inboxEditor.getCursor(), result });
      return result;
    };
    await f.link("build");
    assert.equal(committed.length, 1);
    assert.equal(committed[0].result.ok, true, committed[0].result.reason);
    assert.notDeepEqual(committed[0].after, committed[0].before, "the move shifted the inbox cursor again");
    assert.doesNotMatch(f.text(INBOX), /\^build/);
    assert.match(f.contents.get(DAILY), /\[\[(?:Areas\/)?review#\^build\]\]/, "the daily link follows the task");
    if (walking) assertAt(f, "^lane", AREA, "the walk advanced");
    else {
      assert.equal(f.activePath(), INBOX);
      assert.deepEqual(f.nav.vimJumpHistory.entries.at(-1), { path: INBOX, ...inboxEditor.getCursor() });
    }
    assert.equal(await f.back(), true);
    assertAt(f, "^build", AREA, "Ctrl+O");
  });
}

test("a Ctrl+Enter close is the first Ctrl+O when the next row is on another line", async () => {
  const f = fixture({
    notes: { [AREA]: area("- [ ] #task Finish me ^finish", SECOND, LANE, CLOSED) },
    queue: [["new", AREA, "^finish"], ["next", AREA, "^lane"]],
  });
  seedOlderJump(f);
  await land(f);
  const line = f.editor().getCursor().line;
  const origin = f.nav.api.reviewWalk.capture(f.editor());
  assert.ok(origin);
  assert.equal((await f.cyclerApi.completeTaskAtCursor(f.editor())).ok, true);
  assert.equal((await f.nav.api.reviewWalk.continue(origin, { kind: "complete" })).advanced, true);
  await flushAll(f.nav);
  assertAt(f, "^lane", AREA, "the walk advanced");
  assert.notEqual(f.editor().getCursor().line, line);
  assert.equal(await f.back(), true);
  assertAt(f, "^finish", AREA, "Ctrl+O");
  assert.match(f.row(), /^- \[x\]/);
});

test("a PRE close is the first Ctrl+O when the walk crosses to another line", async () => {
  const f = fixture({
    notes: { [AREA]: area("- [ ] #task #gtd #pre Start morning ^pre", SECOND,
      "- [/] #task Waiting [fresh:: 2026-10-01] ^pending", CLOSED) },
    queue: [["pre", AREA, "^pre"], ["pending", AREA, "^pending"]],
  });
  seedOlderJump(f);
  await land(f);
  const line = f.editor().getCursor().line;
  const close = await f.nav.api.claimReviewWalkCompletion(f.editor());
  assert.equal(close.ok, true, JSON.stringify(close));
  await flushAll(f.nav);
  assertAt(f, "^pending", AREA, "the walk crossed to PENDING");
  assert.notEqual(f.editor().getCursor().line, line);
  assert.notEqual(lineWith(f.text(), "^pre"), line, "the closed chore moved");
  assert.equal(await f.back(), true);
  assertAt(f, "^pre", AREA, "Ctrl+O");
  assert.equal(await f.back(), true);
  assert.equal(f.editor().getCursor().line, 0, "the second Ctrl+O reaches the row before the walk");
});

for (const [name, target] of [["the same line", "^second"], ["another line", "^lane"]]) {
  test(`after a ]s landing and a link onto ${name}, history holds no stale line`, async () => {
    const f = fixture({
      notes: { [AREA]: area(READY, SECOND, LANE, CLOSED) },
      queue: [["new", AREA, "Build the thing"], ["new", AREA, target]],
    });
    seedOlderJump(f);
    f.put("## Tasks");
    assert.equal(await f.nav.jumpToDueTask(1), true);
    await flushAll(f.nav);
    assertAt(f, "Build the thing", AREA, "]s landed");
    await f.link("build");
    assertAt(f, target, AREA, "the walk advanced");
    assert.equal(await f.back(), true);
    assertAt(f, "^build", AREA, "first Ctrl+O");
    assert.equal(await f.back(), true);
    assertAt(f, "## Tasks", AREA, "second Ctrl+O");
    assert.equal(await f.forward(), true);
    assertAt(f, "^build", AREA, "first Ctrl+I");
    assert.equal(await f.forward(), true);
    assertAt(f, target, AREA, "second Ctrl+I");
  });
}

test("an answer that stays put ignores the jump a status cycle recorded just before it", async () => {
  const f = fixture({
    notes: { [AREA]: area(SECOND, "- [*] #task Cycled ^cycled", LANE, CLOSED) },
    queue: [["next", AREA, "^lane"], ["new", AREA, "^second"]],
  });
  await land(f);
  assertAt(f, "^lane", AREA, "]s landed");
  // Cycle the row above. It leaves for another group, so the landed row slides
  // under the stay cursor: only the gesture sequence tells the jumps apart.
  f.put("^cycled");
  const editor = f.editor();
  const { line } = editor.getCursor();
  editor.replaceRange("- [x]", { line, ch: 0 }, { line, ch: 5 });
  assert.equal(f.cycler.schedulePendingTaskSettle({
    editor, path: AREA, identity: { blockId: "cycled", line, text: editor.getLine(line) },
  }).scheduled, true);
  f.settle.flushPending();
  assert.equal(editor.getCursor().line, line);
  assertAt(f, "^lane", AREA, "the landed row slid under the cursor");
  assert.equal(f.nav.vimJumpHistory.entries.at(-2).line, lineWith(f.text(), "^cycled"));
  await f.link();
  assertAt(f, "^second", AREA, "the walk advanced");
  assert.equal(await f.back(), true);
  assertAt(f, "^lane", AREA, "Ctrl+O");
});

test("a chore closed in place ignores a jump recorded before it", async () => {
  const f = fixture({
    notes: { [AREA]: area("- [ ] #task #gtd #pre Start morning ^pre", LANE, CLOSED) },
    queue: [["pre", AREA, "^pre"], ["next", AREA, "^lane"]],
  });
  await land(f);
  const { line } = f.editor().getCursor();
  // Ctrl+Alt+F starts no new gesture sequence, so only the reset before the
  // close keeps this earlier jump out. Without a provider the chore stays put.
  f.nav.recordJump({ path: AREA, line: lineWith(f.text(), "^closed"), ch: 0 }, { path: AREA, line, ch: 0 });
  delete f.nav.app.plugins.plugins["bob-ledger-tools"].api.taskSettle;
  assert.equal(await f.nav.refreshTaskFreshness(f.editor(), { advance: true }), true);
  await flushAll(f.nav);
  assertAt(f, "^lane", AREA, "the walk advanced");
  assert.equal(await f.back(), true);
  assertAt(f, "^pre", AREA, "Ctrl+O");
});

test("a cursor moved off the stay line before the landing is where Ctrl+O returns", async () => {
  const f = fixture({
    notes: { [AREA]: area("- [ ] #task Finish me ^finish", SECOND, LANE, CLOSED) },
    queue: [["new", AREA, "^finish"], ["next", AREA, "^lane"]],
  });
  await land(f);
  const origin = f.nav.api.reviewWalk.capture(f.editor());
  assert.equal((await f.cyclerApi.completeTaskAtCursor(f.editor())).ok, true);
  f.put("^closed");
  assert.equal((await f.nav.api.reviewWalk.continue(origin, { kind: "complete" })).advanced, true);
  await flushAll(f.nav);
  assertAt(f, "^lane", AREA, "the walk advanced");
  assert.equal(await f.back(), true);
  assertAt(f, "^closed", AREA, "Ctrl+O");
});
