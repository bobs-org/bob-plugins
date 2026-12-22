// Ctrl+Enter retires a closed task's links in today's ledger
// (plan:202612/ctrl_enter_ledger_links.md).
const assert = require("node:assert/strict");
const test = require("node:test");
const {
  TaskStatusCyclerPlugin, helpers, MarkdownView, createInMemoryObsidianApp,
  createTextEditor, registerTaskToggleVimAction, installTasksCloseCommand,
  flushAsyncActions,
} = require("./task-status-cycler-harness.cjs");
const vectors = require("../plugins/task-status-cycler/scripts/fixtures/ledger_retire/vectors.json");

const NOW = new Date(2026, 11, 21, 18, 47);
const DAILY = "2026/20261221.md";
const HEAD = "# Monday\n\n## Pomodoros\n\n";
const READ = "- [ ] (**1810-1835** [t:: 25m]) — READ\n  - [[dev#^read]]\n";
const FIX = "- [ ] () — FIX\n";
const LINK = "  - [[sase#^fix]]\n";
const STRUCK = "  - ~~[[sase#^fix]]~~\n";
const NEXT = "  - [[sase#^next]]\n";
const LEDGER = HEAD + READ + FIX + LINK + NEXT;
const RETIRED = HEAD + READ + STRUCK + FIX + NEXT;
const TASK = "- [ ] #task Fix the false positive ^fix\n";
const SASE = TASK + "- [ ] #task Another fix ^next\n";
const IDENTITY = { path: "sase.md", blockId: "fix" };

function buffer(text, needle = "", occurrence = 0) {
  let offset = text.indexOf(needle);
  for (let n = 0; n < occurrence; n += 1) offset = text.indexOf(needle, offset + 1);
  assert.ok(offset >= 0, "cursor text: " + needle);
  const before = text.slice(0, offset).split("\n");
  const editor = createTextEditor(text, { line: before.length - 1, ch: before.at(-1).length + 6 });
  editor.setValue = (value) => editor.replaceRange(value, { line: 0, ch: 0 },
    { line: editor.lastLine(), ch: editor.getLine(editor.lastLine()).length });
  return editor;
}

// `active` holds the cursor on `cursor`; `panes` are other open notes.
function fixture(t, {
  day = LEDGER, sase = SASE, extra = {}, active = "sase.md", cursor = "- [ ] #task Fix",
  occurrence = 0, panes = [], now = NOW,
} = {}) {
  t.mock.timers.enable({ apis: ["Date"], now });
  t.after(() => t.mock.timers.reset());
  const notes = {
    [DAILY]: day, "sase.md": sase, "dev.md": "- [ ] #task Read it ^read\n",
    "job.md": "- [ ] #task Other ^other\n", ...extra,
  };
  const harness = createInMemoryObsidianApp(notes);
  const plugin = new TaskStatusCyclerPlugin();
  plugin.app = harness.app;
  const views = [active, ...panes].map((path, index) => {
    const file = harness.app.vault.getAbstractFileByPath(path);
    const editor = index === 0 ? buffer(notes[path], cursor, occurrence) : buffer(notes[path]);
    const view = Object.assign(new MarkdownView(), { editor, file });
    view.save = async () => harness.app.vault.modify(file, editor.getValue());
    return view;
  });
  const [view] = views;
  const { editor } = view;
  plugin.app.workspace = {
    getActiveViewOfType: () => view,
    getActiveFile: () => view.file,
    getLeavesOfType: () => views.map((item) => ({ view: item })),
  };
  installTasksCloseCommand(plugin, editor);
  const action = registerTaskToggleVimAction(plugin);
  const { api } = plugin.app.plugins.plugins["bob-ledger-tools"];
  const text = (path) => {
    const open = views.find((item) => item.file.path === path);
    return open ? open.editor.getValue() : harness.getSource(path);
  };
  // Edit a note the way another pane or program would.
  const write = (path, value) => {
    const open = views.filter((item) => item.file.path === path);
    for (const item of open) item.editor.setValue(value);
    if (open.length === 0) harness.app.vault.modify({ path }, value);
  };
  // Like Obsidian, a write behind an open pane reaches it a moment later.
  const process = harness.app.vault.process;
  harness.app.vault.process = async (file, transform) => {
    await process(file, transform);
    const open = views.filter((item) => item.file.path === file.path);
    if (open.length) setTimeout(() => open.forEach((item) => item.editor.setValue(harness.getSource(file.path))), 5);
  };
  async function press(command = false) {
    let pending = null;
    const names = ["runCtrlEnterTaskRowGesture", "handleActiveTaskBlockLinkOpenDone"];
    for (const name of names) {
      plugin[name] = (...args) => {
        pending = TaskStatusCyclerPlugin.prototype[name].apply(plugin, args);
        return pending;
      };
    }
    try {
      if (command) assert.equal(plugin.handleToggleOpenDoneCommand(false, editor, view), true);
      else action({});
      assert.ok(pending, "expected a Ctrl+Enter task gesture");
      await pending;
      await flushAsyncActions();
    } finally {
      for (const name of names) delete plugin[name];
    }
  }
  return {
    plugin, editor, view, views, api, press, text, write, saved: harness.getSource,
    vault: harness.app.vault, line: () => editor.getLine(editor.getCursor().line),
  };
}

function onLink(options = {}) {
  return { active: DAILY, cursor: LINK.trimEnd(), ...options };
}

function agreement(f, answer) {
  const calls = [];
  f.api.themes = {
    version: 1,
    available: () => ({ available: true }),
    agreeLedgerEntries: async (request) => {
      calls.push(request);
      return { content: request.content, unrepaired: [], ...(await answer?.(request, calls.length)) };
    },
  };
  return calls;
}

function plan(day, closed = [IDENTITY], links = {}) {
  return helpers.planTodayTaskLinkRetirement(day, DAILY, closed,
    (target) => (target in links ? links[target] : target + ".md"));
}

// The plugin's own result where bob does more: it never moves a mention, never
// touches completed history, and never adds a final newline.
const PLUGIN_RESULTS = {
  "no-final-newline-moved-last-line": (expected) => expected.replace(/\n$/, ""),
  "prose-mention-moves-in-bob": (_expected, day) => day.replace("[[sase#^done]]", "~~[[sase#^done]]~~"),
  "prose-with-a-second-live-link-moves-in-bob": (_expected, day) => day.replace("[[sase#^done]]", "~~[[sase#^done]]~~"),
  "completed-history-is-struck-by-bob": (_expected, day) => day,
};

test("the planner matches bob on every shared ledger_retire case", () => {
  for (const item of vectors.cases) {
    const pluginResult = PLUGIN_RESULTS[item.name];
    assert.equal(Boolean(item.rust_only), Boolean(pluginResult), item.name);
    const result = helpers.planTodayTaskLinkRetirement(
      item.day, vectors.day_path,
      item.closed.map(({ path, block_id }) => ({ path, blockId: block_id })),
      (target) => item.links.find((link) => link.target === target)?.path || null,
    );
    const expected = pluginResult ? pluginResult(item.expected, item.day) : item.expected;
    assert.equal(result.text, expected, item.name);
    assert.equal(result.changed, expected !== item.day, item.name);
  }
});

test("the planner reports touched open entries and stays idempotent", () => {
  const moved = plan(LEDGER);
  assert.equal(moved.text, RETIRED);
  assert.deepEqual(moved.touchedEntryLines, [5, 8]);
  assert.deepEqual(moved.retired, ["sase.md#^fix"]);
  assert.equal(plan(moved.text).changed, false);
  // A completed destination is history, so only the placeholder is agreed.
  const done = plan(HEAD + READ.replace("[ ]", "[x]") + FIX + LINK + NEXT);
  assert.deepEqual(done.touchedEntryLines, [8]);
  assert.equal(plan("# No ledger\n\n" + LINK).changed, false);
  assert.equal(plan(LEDGER, [{ path: "other.md", blockId: "fix" }]).changed, false);
});

test("the planner strikes only the closed link and never merges neighbouring strikes", () => {
  const line = (text) => plan(HEAD + FIX + "  - " + text + "\n").text.split("\n")[5].slice(4);
  assert.equal(line("[[sase#^fix]] and [[sase#^next]]"), "~~[[sase#^fix]]~~ and [[sase#^next]]");
  assert.equal(line("~~[[sase#^old]]~~[[sase#^fix]]"), "~~[[sase#^old]]~~ ~~[[sase#^fix]]~~");
  assert.equal(line("see ![[sase#^fix|Fix]] #"), "see ~~[[sase#^fix|Fix]]~~ #");
  assert.equal(line("~~was [[sase#^fix]] once~~"), "~~was [[sase#^fix]] once~~");
  assert.equal(line("[[sase#^fix]] #"), "~~[[sase#^fix]]~~ #");
});

test("a close on the task line moves today's link into the overdue session, open pane or not", async (t) => {
  for (const panes of [[], [DAILY]]) {
    for (const command of [false, true]) {
      const f = fixture(t, { panes });
      const calls = agreement(f, ({ content }) => ({ content: content.replace("— READ", "— READ+FIX") }));
      await f.press(command);
      assert.match(f.text("sase.md"), /^- \[x\] #task Fix/);
      assert.equal(f.text(DAILY), RETIRED.replace("— READ", "— READ+FIX"));
      assert.deepEqual(calls.map(({ path, entryLines }) => [path, entryLines]), [[DAILY, [5, 8]]]);
      // An open pane takes the edit in its buffer, never behind its back.
      if (panes.length) assert.equal(f.saved(DAILY), LEDGER);
      t.mock.timers.reset();
    }
  }
});

test("a close on the link moves its row, lands on a sibling and leaves other lines alone", async (t) => {
  const notes = "\n## Notes\n\n" + LINK;
  for (const [rows, landing] of [[LINK + NEXT, NEXT], [NEXT + LINK, NEXT], [LINK, "## Pomodoros\n"]]) {
    for (const command of [false, true]) {
      const f = fixture(t, onLink({ day: HEAD + READ + FIX + rows + notes }));
      await f.press(command);
      const left = rows.replace(LINK, "");
      assert.equal(f.text(DAILY), HEAD + READ + STRUCK + (left ? FIX + left : "") + notes);
      assert.equal(f.line() + "\n", landing);
      assert.match(f.text("sase.md"), /^- \[x\] #task Fix/);
      t.mock.timers.reset();
    }
  }
});

test("a selected link outside the plan still strikes on its own row after the ledger shifts", async (t) => {
  const f = fixture(t, onLink({
    day: HEAD + READ + FIX + LINK + "\n## Notes\n\n" + LINK, occurrence: 1,
  }));
  await f.press();
  assert.equal(f.text(DAILY), HEAD + READ + STRUCK + "\n## Notes\n\n" + STRUCK);
  assert.equal(f.line() + "\n", STRUCK);
});

test("every other card bypass retires too: a duplicate link, a phone and no ledger tools", async (t) => {
  for (const reason of ["duplicate", "phone", "no-tools"]) {
    for (const target of [{}, onLink()]) {
      const f = fixture(t, { ...target, day: LEDGER + (reason === "duplicate" ? "- [ ] () — LATER\n" + LINK : "") });
      if (reason === "phone") f.plugin.openTookCaptureBeforeClose = async () => ({ status: "bypass", reason: "mobile" });
      if (reason === "no-tools") f.plugin.app.plugins.plugins = {};
      await f.press();
      assert.match(f.text("sase.md"), /^- \[x\] #task Fix/, reason);
      assert.equal(f.text(DAILY), reason === "duplicate" ? HEAD + READ + STRUCK + STRUCK + FIX + NEXT : RETIRED, reason);
      t.mock.timers.reset();
    }
  }
});

test("a recurring close retires the closed occurrence and a same-day reopen restores it", async (t) => {
  const recurring = SASE.replace(" ^fix", " [repeat:: every day] ^fix");
  for (const target of [{}, onLink()]) {
    const f = fixture(t, { ...target, sase: recurring });
    f.api.taskRecur = {
      version: 1,
      commitClose: async () => { f.write("sase.md", recurring.replace("[ ]", "[x]")); return { ok: true }; },
      commitReopenReversal: async () => { f.write("sase.md", recurring); return { ok: true }; },
    };
    await f.press();
    assert.equal(f.text(DAILY), RETIRED);
    if (target.active) f.editor.setCursor(6, 10);
    await f.press();
    assert.equal(f.text("sase.md"), recurring);
    assert.equal(f.text(DAILY), LEDGER);
    t.mock.timers.reset();
  }
});

function acceptedTook(f, order) {
  f.plugin.openTookCaptureBeforeClose = async (input) => ({
    status: "accepted", answer: "1", window: "1840-1845", identity: input.identity,
    day: "2026-12-21", dayPath: DAILY, taskPath: "sase.md",
    bulletLine: f.text(DAILY).split("\n").findIndex((line) => line.includes("sase#^fix")),
  });
  f.plugin.settleTookCaptureAfterClose = async () => {
    order.push(f.text(DAILY));
    return { status: "consumed" };
  };
}

test("an accepted Took link stays for Took while a separately linked closed child retires", async (t) => {
  const child = "  - [[job#^other]]\n";
  const day = HEAD + READ.replace("[ ]", "[x]") + FIX + LINK.replace("[[", "![[") + "    - Keep this note\n" +
    "- [ ] () — JOB\n" + child + NEXT;
  const expected = HEAD + READ.replace("[ ]", "[x]") + "  - 🍅 ~~[[job#^other]]~~\n" + FIX +
    LINK.replace("[[", "![[") + "    - Keep this note\n- [ ] () — JOB\n" + NEXT;
  const f = fixture(t, onLink({
    day, cursor: "  - ![[sase#^fix]]", sase: TASK + "  - ![[job#^other]]\n- [ ] #task Another fix ^next\n",
  }));
  const settled = [];
  acceptedTook(f, settled);
  await f.press();
  assert.match(f.text("job.md"), /^- \[x\]/);
  assert.match(f.text("sase.md"), /^- \[x\]/);
  assert.deepEqual(settled, [expected]);
  assert.equal(f.text(DAILY), expected);
});

test("a refused root keeps its link while its closed child retires", async (t) => {
  const f = fixture(t, onLink({
    day: HEAD + READ + FIX + LINK.replace("[[", "![[") + "- [ ] () — JOB\n  - [[job#^other]]\n" + NEXT,
    cursor: "  - ![[sase#^fix]]", sase: TASK + "  - ![[job#^other]]\n- [ ] #task Another fix ^next\n",
  }));
  const settled = [];
  acceptedTook(f, settled);
  const write = f.plugin.replaceResolvedTranscludedTaskLine;
  f.plugin.replaceResolvedTranscludedTaskLine = async function (target, ...rest) {
    return target.blockId === "fix" ? false : write.call(this, target, ...rest);
  };
  await f.press();
  assert.match(f.text("sase.md"), /^- \[ \]/);
  assert.match(f.text("job.md"), /^- \[x\]/);
  assert.deepEqual(settled, []);
  assert.equal(f.text(DAILY), HEAD + READ + "  - ~~[[job#^other]]~~\n" + FIX +
    LINK.replace("[[", "![[") + "- [ ] () — JOB\n" + NEXT);
});

test("a picked successor keeps the placeholder, and jumps and walks see the finished ledger", async (t) => {
  const day = HEAD + READ + FIX + LINK;
  for (const target of [{}, onLink()]) {
    for (const walking of [false, true]) {
      const f = fixture(t, { ...target, day });
      const seen = [];
      const pick = { path: "sase.md", blockId: "next" };
      f.plugin.planAndApplySuccessorsNow = async () => {
        f.write(DAILY, day + NEXT);
        return { unblocked: [], jump: pick };
      };
      f.plugin.landSuccessorJump = async () => { seen.push(["jump", f.text(DAILY)]); return pick; };
      if (walking) {
        f.plugin.app.plugins.plugins["bob-navigation-hotkeys"] = { api: {
          version: 3, claimReviewWalkCompletion: () => null,
          reviewWalk: {
            version: 1, capture: () => ({ seq: 1 }),
            continue: async () => { seen.push(["walk", f.text(DAILY)]); return { ok: true }; },
          },
        } };
      }
      await f.press();
      assert.equal(f.text(DAILY), RETIRED);
      assert.ok(seen.some(([kind]) => kind === (walking ? "walk" : "jump")));
      for (const [kind, text] of seen) assert.equal(text, RETIRED, kind);
      t.mock.timers.reset();
    }
  }
});

test("reopening the same day puts the ledger back from either gesture", async (t) => {
  for (const target of [{}, onLink()]) {
    const notes = "\n## Notes\n\n";
    const f = fixture(t, { ...target, day: LEDGER + notes, panes: target.active ? ["sase.md"] : [DAILY] });
    agreement(f, ({ content }) => ({ content: content.replace("— READ", "— READ+FIX") }));
    await f.press();
    assert.equal(f.text(DAILY), RETIRED.replace("— READ", "— READ+FIX") + notes);
    // Text outside the ledger does not get in the way, and stays.
    f.write(DAILY, f.text(DAILY) + "Later thought\n");
    if (target.active) f.editor.setCursor(6, 10);
    await f.press();
    assert.match(f.text("sase.md"), /^- \[ \] #task Fix/);
    assert.equal(f.text(DAILY), LEDGER + notes + "Later thought\n");
    if (target.active) assert.equal(f.line() + "\n", LINK);
    assert.equal(f.plugin.todayLinksReceipts.size, 0);
    t.mock.timers.reset();
  }
});

test("a task kept in today's own note closes and reopens with its plan", async (t) => {
  const local = "\n## Tasks\n\n- [ ] #task Fix it here ^fix\n";
  const day = LEDGER.replace("sase#^fix", "#^fix") + local;
  const f = fixture(t, { day, active: DAILY, cursor: "- [ ] #task Fix it here" });
  await f.press();
  assert.equal(f.text(DAILY), RETIRED.replace("sase#^fix", "#^fix") + local.replace("[ ]", "[x]"));
  assert.equal(f.line(), "- [x] #task Fix it here ^fix");
  await f.press();
  assert.equal(f.text(DAILY), day);
  assert.equal(f.line(), "- [ ] #task Fix it here ^fix");
});

test("an edited ledger gets only the usual unstrike, and its receipt is spent", async (t) => {
  const f = fixture(t, onLink());
  await f.press();
  const edited = f.text(DAILY).replace("— READ", "— READING");
  f.write(DAILY, edited);
  f.editor.setCursor(6, 10);
  await f.press();
  assert.equal(f.text(DAILY), edited.replace(STRUCK, LINK));
  assert.equal(f.plugin.todayLinksReceipts.size, 0);
});

test("a receipt never outlives its day, a second close or a reopen by another key", async (t) => {
  const identity = [IDENTITY];
  for (const [reason, spend] of [
    ["another close", (f) => f.plugin.finalizeClosedTasks(identity, {})],
    ["another reopen", (f) => f.plugin.restoreReopenedTaskReferences(identity, {})],
    ["another day", () => t.mock.timers.setTime(new Date(2026, 11, 22, 9).getTime())],
  ]) {
    const f = fixture(t);
    await f.press();
    assert.equal(f.plugin.todayLinksReceipts.size, 1);
    await spend(f);
    await f.press();
    assert.match(f.text("sase.md"), /^- \[ \] #task Fix/);
    // The usual reopen still strips the strike where the link stands.
    assert.equal(f.text(DAILY), RETIRED.replace(STRUCK, LINK), reason);
    assert.equal(f.plugin.todayLinksReceipts.size, 0, reason);
    t.mock.timers.reset();
  }
});

test("an edit during name agreement survives one retry; a second one wins", async (t) => {
  const errors = t.mock.method(console, "error", () => {});
  const added = "  - [[job#^other]]\n";
  for (const panes of [[], [DAILY]]) {
    for (const rounds of [1, 2]) {
      const f = fixture(t, { panes });
      const calls = agreement(f, (_request, count) => {
        if (count <= rounds) f.write(DAILY, LEDGER + added.repeat(count));
      });
      await f.press();
      assert.equal(calls.length, 2);
      assert.equal(f.text(DAILY), rounds === 1 ? RETIRED + added : LEDGER + added + added);
      t.mock.timers.reset();
    }
  }
  assert.equal(errors.mock.callCount(), 2);
});

test("a write racing vault.process retries once; divergent panes are never overwritten", async (t) => {
  const f = fixture(t);
  const process = f.vault.process;
  let raced = false;
  f.vault.process = async (file, transform) => {
    if (file.path === DAILY && !raced) {
      raced = true;
      await f.vault.modify(file, LEDGER + "  - [[job#^other]]\n");
    }
    return process(file, transform);
  };
  await f.press();
  assert.equal(raced, true);
  assert.equal(f.text(DAILY), RETIRED + "  - [[job#^other]]\n");
  t.mock.timers.reset();

  const split = fixture(t, { panes: [DAILY, DAILY] });
  split.views[2].editor.setValue(LEDGER + "unsaved\n");
  await split.press();
  assert.match(split.text("sase.md"), /^- \[x\]/);
  assert.equal(split.views[1].editor.getValue(), LEDGER);
  assert.equal(split.views[2].editor.getValue(), LEDGER + "unsaved\n");
  assert.equal(split.saved(DAILY), LEDGER);
});

test("a pane that opens before the vault write takes the edit itself", async (t) => {
  const f = fixture(t);
  const process = f.vault.process;
  const editor = buffer(LEDGER);
  f.vault.process = async (file, transform) => {
    if (file.path === DAILY && f.views.length === 1) f.views.push({ file, editor });
    return process(file, transform);
  };
  await f.press();
  assert.equal(editor.getValue(), RETIRED);
  assert.equal(f.saved(DAILY), LEDGER);
});

test("a reading view is written through the file, never its hidden editor", async (t) => {
  const f = fixture(t, { panes: [DAILY] });
  Object.assign(f.views[1], { editor: buffer("an older copy\n"), getMode: () => "preview" });
  f.vault.process = async (file, transform) => f.vault.modify(file, transform(f.saved(file.path)));
  await f.press();
  assert.equal(f.saved(DAILY), RETIRED);
  assert.equal(f.views[1].editor.getValue(), "an older copy\n");
});

test("a task reopened during name agreement keeps its live link, selected or not", async (t) => {
  for (const target of [{}, onLink()]) {
    const f = fixture(t, target);
    agreement(f, () => f.write("sase.md", SASE));
    await f.press();
    assert.equal(f.text("sase.md"), SASE);
    assert.equal(f.text(DAILY), LEDGER);
    t.mock.timers.reset();
  }
});

test("an ambiguous or missing task and a day that turned over leave the ledger alone", async (t) => {
  for (const sase of [SASE + "\n- [x] #task A copy ^fix\n", SASE]) {
    const f = fixture(t, { sase });
    if (sase === SASE) {
      const plan = f.plugin.planAndApplySuccessorsNow;
      f.plugin.planAndApplySuccessorsNow = function (...args) {
        t.mock.timers.setTime(new Date(2026, 11, 22, 0, 1).getTime());
        return plan.apply(this, args);
      };
    }
    await f.press();
    assert.match(f.text("sase.md"), /^- \[x\]/);
    assert.equal(f.text(DAILY), LEDGER);
    t.mock.timers.reset();
  }
});

test("Alt+] into Done leaves a planned link in place", async (t) => {
  const f = fixture(t, { sase: SASE.replace("[ ]", "[*]"), cursor: "- [*] #task Fix" });
  assert.equal(f.plugin.handleCycleCommand(false, f.editor, f.view, 1), true);
  await flushAsyncActions();
  await f.plugin.referenceMutationQueue;
  await flushAsyncActions();
  assert.match(f.text("sase.md"), /^- \[x\]/);
  assert.equal(f.text(DAILY), LEDGER);
});

test("closing from a managed link or a Snoozed row retires only the separate planned link", async (t) => {
  const managed = "- [ ] #task Parent\n  - ⛓️ **DEPENDS ON:** [[sase#^fix]]\n";
  const parent = fixture(t, { active: "note.md", cursor: "  - ⛓️", extra: { "note.md": managed } });
  parent.editor.setCursor(1, 25);
  await parent.press();
  assert.match(parent.text("sase.md"), /^- \[x\]/);
  assert.equal(parent.text("note.md"), managed);
  assert.equal(parent.text(DAILY), RETIRED);
  t.mock.timers.reset();

  const snoozed = "## Snoozed\n- **1930** [[sase#^fix]]\n- **2000** [[job#^other]]\n\n";
  const row = fixture(t, { active: DAILY, cursor: "- **1930** [[sase", day: snoozed + LEDGER });
  row.editor.setCursor(1, 16);
  await row.press();
  assert.match(row.text("sase.md"), /^- \[x\]/);
  assert.equal(row.text(DAILY), snoozed.replace("- **1930** [[sase#^fix]]\n", "") + RETIRED);
});

test("the ledger edit joins an undo step only when the gesture made the edit before it", async (t) => {
  const local = "\n## Tasks\n\n- [ ] #task Fix it here ^fix\n";
  const day = LEDGER.replace("sase#^fix", "#^fix") + local;
  for (const [options, event] of [
    [{ day, active: DAILY, cursor: "- [ ] #task Fix it here" }, "input.type.compose"],
    [onLink(), "bob.todayLinks"],
  ]) {
    const f = fixture(t, options);
    const events = [];
    f.editor.cm = {
      get state() { return { doc: { length: f.editor.getValue().length } }; },
      dispatch({ changes, selection, userEvent }) {
        const text = f.editor.getValue();
        events.push(userEvent);
        f.editor.setValue(text.slice(0, changes.from) + changes.insert + text.slice(changes.to));
        const before = f.editor.getValue().slice(0, selection.anchor).split("\n");
        f.editor.setCursor(before.length - 1, before.at(-1).length);
      },
    };
    await f.press();
    assert.ok(f.text(DAILY).startsWith(HEAD + READ + "  - ~~[["));
    assert.deepEqual(events, [event]);
    assert.equal(f.line() + "\n", event === "bob.todayLinks" ? NEXT : "- [x] #task Fix it here ^fix\n");
    t.mock.timers.reset();
  }
});
