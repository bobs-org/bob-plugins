const test = require("node:test");
const assert = require("node:assert/strict");
const {
  Plugin,
  helpers,
  noticeMessages,
  resetNotices,
  lastNotice,
  localDate,
  createEditor,
  sourceForPomodoroLink,
  createTFile,
  createMarkdownView,
  createTaskModeHarness,
  installMockInboxRoute,
  LINKED_DAILY,
  UNLINKED_DAILY,
} = require("./block-id-prompt-harness.cjs");

test("Ctrl+Shift+Enter is registered as the link-task-to-pomodoro command", () => {
  const plugin = new Plugin();
  const commands = [];
  plugin.addCommand = (command) => commands.push(command);
  plugin.registerEditorExtension = () => {};
  plugin.register = () => {};

  plugin.onload();

  assert.ok(commands.find((entry) => entry.id === "rename-selected-block-id"));

  const command = commands.find((entry) => entry.id === "link-task-to-pomodoro");
  assert.ok(command);
  assert.equal(command.name, "Toggle task Pomodoro link");
  assert.deepEqual(command.hotkeys, [{ modifiers: ["Ctrl", "Shift"], key: "Enter" }]);
  assert.equal(typeof command.editorCallback, "function");

  let calledWith = null;
  plugin.openPomodoroTaskLink = (editor, view) => {
    calledWith = [editor, view];
  };
  const fakeEditor = {};
  const fakeView = {};
  command.editorCallback(fakeEditor, fakeView);
  assert.deepEqual(calledWith, [fakeEditor, fakeView]);
});

test("resolvePomodoroLinkTaskFromEditor requires a single cursor", () => {
  const plugin = new Plugin();
  const editor = createEditor("- [ ] #task Ship it");
  assert.deepEqual(plugin.resolvePomodoroLinkTaskFromEditor(editor), {
    error: "No active Markdown task selected",
  });

  editor.setCursor({ line: 0, ch: 5 });
  editor.listSelections = () => [
    { head: { line: 0, ch: 5 } },
    { head: { line: 0, ch: 6 } },
  ];
  assert.deepEqual(plugin.resolvePomodoroLinkTaskFromEditor(editor), {
    error: "No active Markdown task selected",
  });
});

test("resolvePomodoroLinkTaskFromEditor rejects a cursor inside a fenced code block", () => {
  const plugin = new Plugin();
  const editor = createEditor(["```", "- [ ] #task Fake", "```"].join("\n"));
  editor.setCursor({ line: 1, ch: 2 });
  assert.deepEqual(plugin.resolvePomodoroLinkTaskFromEditor(editor), {
    error: "Cannot link a task inside a code block",
  });
});

test("resolvePomodoroLinkTaskFromEditor rejects a non-task line and a closed task", () => {
  const plugin = new Plugin();
  const paragraph = createEditor("Just a paragraph.");
  paragraph.setCursor({ line: 0, ch: 0 });
  assert.deepEqual(plugin.resolvePomodoroLinkTaskFromEditor(paragraph), {
    error: "No open task under cursor",
  });

  const closed = createEditor("- [x] #task Already done");
  closed.setCursor({ line: 0, ch: 0 });
  assert.deepEqual(plugin.resolvePomodoroLinkTaskFromEditor(closed), {
    error: "No open task under cursor",
  });
});

test("resolvePomodoroLinkTaskFromEditor accepts a #hide project task directly under the cursor", () => {
  const plugin = new Plugin();
  const editor = createEditor("- [ ] #task #hide Secret errand");
  editor.setCursor({ line: 0, ch: 0 });
  const result = plugin.resolvePomodoroLinkTaskFromEditor(editor);
  assert.ok(result.task);
  assert.equal(result.task.displayText, "Secret errand");
});

test("blocked-link consumption reports dependency reasons before the project date", async () => {
  const plugin = new Plugin();
  const project = [
    "---",
    'type: "[[project]]"',
    "status: wip",
    "---",
    "- [?] #task #prj Launch [scheduled:: 2026-08-20] [dependsOn:: jobs__review] ^prj",
    "- [?] #task Resident #prj_is_blocked ^resident",
  ].join("\n");
  const jobsFile = createTFile("jobs.md");
  plugin.readTaskDependencyDocuments = async () => ({
    documents: [
      { path: "projects/launch.md", text: project },
      { path: "jobs.md", text: "- [ ] #task Review [id:: jobs__review] ^review" },
    ],
    fileByPath: new Map([["jobs.md", jobsFile]]),
    failures: [],
  });
  plugin.applyTargetTaskPlan = async () => true;
  plugin.now = () => localDate(2026, 8, 15);
  resetNotices();
  const editor = createEditor(project);
  const source = { editor, line: 5, sourcePath: "projects/launch.md" };
  assert.equal(
    await plugin.consumeBlockedTaskPomodoroLink(
      source,
      createTFile("projects/launch.md"),
    ),
    true,
  );
  assert.match(lastNotice(), /^Project blocked by dependency · /);
  assert.doesNotMatch(lastNotice(), /Task blocked · project reason/);
  assert.doesNotMatch(lastNotice(), /Project date blocked|blocked by date/);
});

test("Pomodoro link checks do not read other notes for a non-Blocked task", async () => {
  const plugin = new Plugin();
  const editor = createEditor("- [ ] #task Ready task ^ready");
  let scans = 0;
  plugin.readTaskDependencyDocuments = async () => {
    scans += 1;
    return { documents: [], fileByPath: new Map(), failures: [] };
  };
  const source = { editor, line: 0, sourcePath: "Tasks.md" };
  assert.equal(
    await plugin.consumeBlockedTaskPomodoroLink(source, createTFile("Tasks.md")),
    false,
  );
  assert.equal(scans, 0);

  const blockedEditor = createEditor("- [?] #task Blocked task ^blocked");
  const blockedSource = { editor: blockedEditor, line: 0, sourcePath: "Tasks.md" };
  await plugin.consumeBlockedTaskPomodoroLink(
    blockedSource,
    createTFile("Tasks.md"),
  );
  assert.equal(scans, 1);
});

test("resolvePomodoroLinkTaskFromEditor rejects a block ID duplicated elsewhere in the same note", () => {
  const plugin = new Plugin();
  const editor = createEditor(
    ["- [ ] #task Ship it ^dup", "- [ ] #task Also uses it ^dup"].join("\n"),
  );
  editor.setCursor({ line: 0, ch: 0 });
  assert.deepEqual(plugin.resolvePomodoroLinkTaskFromEditor(editor), {
    error: "Block ID 'dup' is duplicated in this note",
  });
});

test("task-mode toggle decides on link presence: linked In Progress prompts, unlinked links and stays In Progress", async () => {
  const linked = createTaskModeHarness({
    taskContent: "- [/] #task Ship it ^ship",
    dailyContent: LINKED_DAILY,
  });
  let openedSource = null;
  linked.plugin.openWorkSummaryPrompt = (source) => {
    openedSource = source;
  };

  await linked.plugin.openPomodoroTaskLink(linked.editor, linked.view);

  assert.ok(openedSource);
  assert.equal(openedSource.task.status, "/");
  assert.equal(openedSource.task.existingId, "ship");
  assert.equal(linked.editor.getValue(), "- [/] #task Ship it ^ship");
  assert.deepEqual(linked.writes, []);
  assert.equal(noticeMessages.length, 0);

  const unlinked = createTaskModeHarness({
    taskContent: "- [/] #task Ship it ^ship",
    dailyContent: UNLINKED_DAILY,
  });
  let prompted = false;
  unlinked.plugin.openWorkSummaryPrompt = () => {
    prompted = true;
  };

  await unlinked.plugin.openPomodoroTaskLink(unlinked.editor, unlinked.view);

  assert.equal(prompted, false);
  assert.equal(unlinked.editor.getValue(), "- [/] #task Ship it ^ship");
  assert.equal(unlinked.writes.length, 1);
  assert.ok(unlinked.writes[0].content.includes("[[Tasks#^ship]]"));
  assert.equal(lastNotice(), "Linked under Current · stays In Progress");
});

test("task-mode toggle: linked Next unlinks and stays Next; unlinked Next links and stays Next", async () => {
  const linked = createTaskModeHarness({
    taskContent: "- [*] #task Ship it ^ship",
    dailyContent: LINKED_DAILY,
  });
  let prompted = false;
  linked.plugin.openWorkSummaryPrompt = () => {
    prompted = true;
  };

  await linked.plugin.openPomodoroTaskLink(linked.editor, linked.view);

  assert.equal(prompted, false);
  assert.equal(linked.editor.getValue(), "- [*] #task Ship it ^ship");
  assert.deepEqual(linked.writes, [{ path: "Daily.md", content: "## Pomodoros" }]);
  assert.equal(lastNotice(), "Unlinked · stays Next");

  const unlinked = createTaskModeHarness({
    taskContent: "- [*] #task Ship it ^ship",
    dailyContent: UNLINKED_DAILY,
  });

  await unlinked.plugin.openPomodoroTaskLink(unlinked.editor, unlinked.view);

  assert.equal(unlinked.editor.getValue(), "- [*] #task Ship it ^ship");
  assert.equal(unlinked.writes.length, 1);
  assert.ok(unlinked.writes[0].content.includes("[[Tasks#^ship]]"));
  assert.equal(lastNotice(), "Linked under Current · stays Next");
});

test("task-mode toggle: linked only under a completed Pomodoro links again", async () => {
  const historyOnly = [
    "## Pomodoros",
    "- [ ] Current (10:00-10:25)",
    "- [x] Done (09:00-09:25)",
    "  - [[Tasks#^ship]]",
  ].join("\n");
  const h = createTaskModeHarness({
    taskContent: "- [*] #task Ship it ^ship",
    dailyContent: historyOnly,
  });

  await h.plugin.openPomodoroTaskLink(h.editor, h.view);

  assert.equal(h.editor.getValue(), "- [*] #task Ship it ^ship");
  assert.equal(h.writes.length, 1);
  assert.ok(h.writes[0].content.includes("- [ ] Current (10:00-10:25)\n  - [[Tasks#^ship]]"));
  assert.ok(h.writes[0].content.includes("- [x] Done (09:00-09:25)\n  - [[Tasks#^ship]]"));
  assert.equal(lastNotice(), "Linked under Current · stays Next");
});

test("task-mode toggle: a task without a block ID is never linked and prompts for one", async () => {
  const h = createTaskModeHarness({
    taskContent: "- [*] #task Ship it",
    dailyContent: LINKED_DAILY,
  });
  let promptedWith = null;
  h.plugin.openBlockIdPrompt = (source) => {
    promptedWith = source;
  };
  let dailyRead = false;
  const originalRead = h.plugin.app.vault.read;
  h.plugin.app.vault.read = async (target) => {
    dailyRead = true;
    return originalRead(target);
  };

  await h.plugin.openPomodoroTaskLink(h.editor, h.view);

  assert.ok(promptedWith);
  assert.equal(promptedWith.task.status, "*");
  assert.equal(dailyRead, true);
  assert.ok(promptedWith.pomodoroTarget);
  assert.equal(h.plugin.pickerRequests.length, 1);
  assert.equal(h.editor.getValue(), "- [*] #task Ship it");
  assert.deepEqual(h.writes, []);
  assert.equal(noticeMessages.length, 0);
});

test("existing-ID Pomodoro link runtime: cross-note guarded write, canonical link, forced Next, and success notice", async () => {
  resetNotices();
  const editor = createEditor("- [?] #task Ship it [scheduled:: 2026-08-20] ^ship");
  const source = sourceForPomodoroLink(editor, "Tasks.md", 0);
  const dailyContent = ["## Pomodoros", "- [ ] Current (10:00-10:25)"].join("\n");
  const plugin = new Plugin();
  plugin.now = () => localDate(2026, 8, 15);
  plugin.resolveTodayDailyFile = () => ({ path: "Daily.md" });
  plugin.resolveTaskFile = (path) => (path === "Tasks.md" ? { path: "Tasks.md" } : null);
  let written = null;
  plugin.app = {
    vault: {
      read: async (file) => (file.path === "Daily.md" ? dailyContent : null),
      modify: async (file, content) => {
        written = { path: file.path, content };
      },
    },
    metadataCache: {
      fileToLinktext: (file) => file.path.replace(/\.md$/, ""),
    },
  };
  plugin.resolveReferenceDestination = () => null;
  plugin.suppressEditorScans = () => {};

  const result = await plugin.completePomodoroTaskLink(source, "ship");

  assert.equal(result, true);
  assert.equal(editor.getValue(), "- [*] #task Ship it ^ship");
  assert.ok(written);
  assert.equal(written.path, "Daily.md");
  assert.equal(
    written.content,
    ["## Pomodoros", "- [ ] Current (10:00-10:25)", "\t- [[Tasks#^ship]]"].join("\n"),
  );
  assert.equal(lastNotice(), "Linked · Next · removed future schedule");
});

test("forceNext consumes a dependency-blocked target, promotes its prerequisite, and creates no link", async () => {
  resetNotices();
  const taskContent = [
    "- [?] #task Apply for the role [dependsOn:: jobs__review] ^apply",
    "- [ ] #task Review the application [id:: jobs__review] ^review",
  ].join("\n");
  const h = createTaskModeHarness({
    taskContent,
    dailyContent: UNLINKED_DAILY,
  });
  const taskFile = { path: "Tasks.md" };
  h.plugin.resolveTaskFile = () => taskFile;
  h.plugin.app.vault.getMarkdownFiles = () => [taskFile];
  let dailyResolved = false;
  h.plugin.resolveTodayDailyFile = () => {
    dailyResolved = true;
    return { path: "Daily.md" };
  };
  const source = sourceForPomodoroLink(h.editor, "Tasks.md", 0);

  const result = await h.plugin.applyPomodoroTaskLink(source, "apply", false);

  assert.equal(result, false);
  assert.equal(dailyResolved, false);
  assert.equal(
    h.editor.getValue(),
    [
      "- [?] #task Apply for the role [dependsOn:: jobs__review] ^apply",
      "- [*] #task Review the application [id:: jobs__review] ^review",
    ].join("\n"),
  );
  assert.deepEqual(h.writes, []);
  assert.match(lastNotice(), /raised 1 prerequisite to Next/);
  assert.match(lastNotice(), /no Pomodoro link created/);
});

test("new-ID Pomodoro link runtime: cross-note guarded write, appended ID stays final, forced Next for a Ready task", async () => {
  resetNotices();
  const editor = createEditor("- [ ] #task Ship it [priority:: high]");
  const source = sourceForPomodoroLink(editor, "Tasks.md", 0);
  const dailyContent = ["## Pomodoros", "- [ ] Later ()"].join("\n");
  const plugin = new Plugin();
  plugin.now = () => localDate(2026, 8, 15);
  plugin.resolveTodayDailyFile = () => ({ path: "Daily.md" });
  plugin.resolveTaskFile = (path) => (path === "Tasks.md" ? { path: "Tasks.md" } : null);
  let written = null;
  plugin.app = {
    vault: {
      read: async (file) => (file.path === "Daily.md" ? dailyContent : null),
      modify: async (file, content) => {
        written = { path: file.path, content };
      },
    },
    metadataCache: {
      fileToLinktext: (file) => file.path.replace(/\.md$/, ""),
    },
  };
  plugin.resolveReferenceDestination = () => null;
  plugin.suppressEditorScans = () => {};

  const result = await plugin.submitPomodoroTaskLinkBlockId(source, "ship");

  assert.equal(result, true);
  assert.equal(editor.getValue(), "- [*] #task Ship it [priority:: high] ^ship");
  assert.ok(written);
  assert.equal(
    written.content,
    ["## Pomodoros", "- [ ] Later ()", "\t- [[Tasks#^ship]]"].join("\n"),
  );
  assert.equal(lastNotice(), "Linked · Next");
});

test("submitPomodoroTaskLinkBlockId rejects a newly duplicated ID discovered at submit time", async () => {
  resetNotices();
  const editor = createEditor(["- [ ] #task Ship it", "- [ ] #task Other ^dup"].join("\n"));
  const source = sourceForPomodoroLink(editor, "Tasks.md", 0);

  const plugin = new Plugin();
  const result = await plugin.submitPomodoroTaskLinkBlockId(source, "dup");

  assert.equal(result, false);
  assert.equal(lastNotice(), "Block ID 'dup' already exists in Tasks.md");
});

test("submitPomodoroTaskLinkBlockId aborts when the task text changed while the modal was open", async () => {
  resetNotices();
  const editor = createEditor("- [ ] #task Ship it");
  const source = sourceForPomodoroLink(editor, "Tasks.md", 0);
  editor.replaceRange(
    "- [ ] #task Ship it NOW",
    { line: 0, ch: 0 },
    { line: 0, ch: editor.getLine(0).length },
  );

  const plugin = new Plugin();
  const result = await plugin.submitPomodoroTaskLinkBlockId(source, "ship");

  assert.equal(result, false);
  assert.equal(lastNotice(), "Task link blocked: selected task changed in Tasks.md");
});

test("same-note Pomodoro link runtime: task and ledger edits merge into one transaction", async () => {
  resetNotices();
  const editor = createEditor(
    [
      "- [?] #task Ship it [scheduled:: 2026-08-20] ^ship",
      "  - 🗓️ **SCHEDULE LOG**",
      "## Pomodoros",
      "- [ ] Current (10:00-10:25)",
    ].join("\n"),
  );
  const source = sourceForPomodoroLink(editor, "Daily.md", 0);
  const plugin = new Plugin();
  plugin.now = () => localDate(2026, 8, 15);
  plugin.resolveTodayDailyFile = () => ({ path: "Daily.md" });
  plugin.resolveTaskFile = (path) => (path === "Daily.md" ? { path: "Daily.md" } : null);
  plugin.resolveReferenceDestination = (reference) =>
    reference.targetText === "" ? { path: "Daily.md" } : null;
  plugin.suppressEditorScans = () => {};

  const result = await plugin.completePomodoroTaskLink(source, "ship");

  assert.equal(result, true);
  assert.equal(
    editor.getValue(),
    [
      "- [*] #task Ship it ^ship",
      "  - 🗓️ **SCHEDULE LOG**",
      "  \t- _2026-08-15 00:00 · 2026-08-20 → 2026-08-15_ — 🍅 pulled into today's Pomodoro",
      "## Pomodoros",
      "- [ ] Current (10:00-10:25)",
      "\t- [[#^ship]]",
    ].join("\n"),
  );
  assert.equal(
    lastNotice(),
    "Linked · Next · removed future schedule · logged schedule change",
  );
});

test("linking an already-linked Ready task raises it to Next without duplicating the link", async () => {
  resetNotices();
  const editor = createEditor("- [ ] #task Ship it ^ship");
  const source = sourceForPomodoroLink(editor, "Tasks.md", 0);
  const dailyContent = ["## Pomodoros", "- [ ] Current (10:00-10:25)", "  - [[Tasks#^ship]]"].join(
    "\n",
  );
  const plugin = new Plugin();
  plugin.now = () => localDate(2026, 8, 15);
  plugin.resolveTodayDailyFile = () => ({ path: "Daily.md" });
  plugin.resolveTaskFile = (path) => (path === "Tasks.md" ? { path: "Tasks.md" } : null);
  let modifyCalled = false;
  plugin.app = {
    vault: {
      read: async (file) => (file.path === "Daily.md" ? dailyContent : null),
      modify: async () => {
        modifyCalled = true;
      },
    },
    metadataCache: {
      fileToLinktext: (file) => file.path.replace(/\.md$/, ""),
    },
  };
  plugin.resolveReferenceDestination = (reference) =>
    reference.targetText === "Tasks" ? { path: "Tasks.md" } : null;
  plugin.suppressEditorScans = () => {};

  const result = await plugin.completePomodoroTaskLink(source, "ship");

  assert.equal(result, true);
  assert.equal(modifyCalled, false);
  assert.equal(editor.getValue(), "- [*] #task Ship it ^ship");
  assert.equal(lastNotice(), "Linked · Next");
});

test("Next task without a block ID preflights the picker before prompting", async () => {
  resetNotices();
  const editor = createEditor("- [*] #task Ship it [scheduled:: 2026-08-20]");
  editor.setCursor({ line: 0, ch: 4 });
  const file = createTFile("Tasks.md");
  const view = createMarkdownView(file);
  const plugin = new Plugin();
  let promptedWith = null;
  let dailyResolved = false;
  plugin.app = {
    workspace: {
      getActiveViewOfType: () => view,
      getActiveFile: () => file,
    },
    vault: {
      read: async () => ["## Pomodoros", "- [ ] Current (10:00-10:25)"].join("\n"),
      modify: async () => {},
    },
  };
  plugin.openBlockIdPrompt = (source) => {
    promptedWith = source;
  };
  plugin.resolveTodayDailyFile = () => {
    dailyResolved = true;
    return { path: "Daily.md" };
  };
  plugin.resolveTaskFile = (path) => (path === "Tasks.md" ? { path: "Tasks.md" } : null);
  plugin.resolveReferenceDestination = () => null;
  plugin.promptPomodoroLinkTarget = async (request) => {
    return helpers.defaultPomodoroLinkChoice(request.model);
  };
  plugin.suppressEditorScans = () => {};
  plugin.now = () => localDate(2026, 8, 15);

  await plugin.openPomodoroTaskLink(editor, view);

  assert.ok(promptedWith);
  assert.equal(dailyResolved, true);
  assert.ok(promptedWith.pomodoroTarget);
  assert.notEqual(plugin.promptOpen, true);
  assert.equal(editor.getValue(), "- [*] #task Ship it [scheduled:: 2026-08-20]");
  assert.deepEqual(editor.cursor, { line: 0, ch: 4 });
  assert.equal(noticeMessages.length, 0);
});

test("Pomodoro link stops before any mutation when today's daily note is missing", async () => {
  resetNotices();
  const editor = createEditor("- [ ] #task Ship it ^ship");
  const before = editor.getValue();
  const source = sourceForPomodoroLink(editor, "Tasks.md", 0);
  const plugin = new Plugin();
  plugin.resolveTodayDailyFile = () => null;

  const result = await plugin.completePomodoroTaskLink(source, "ship");

  assert.equal(result, false);
  assert.equal(editor.getValue(), before);
  assert.equal(lastNotice(), "Task link blocked: today's daily note could not be found");
});

test("Pomodoro link stops before any task mutation when the daily note has no Pomodoros section", async () => {
  resetNotices();
  const editor = createEditor("- [ ] #task Ship it ^ship");
  const before = editor.getValue();
  const source = sourceForPomodoroLink(editor, "Tasks.md", 0);
  const plugin = new Plugin();
  plugin.resolveTodayDailyFile = () => ({ path: "Daily.md" });
  plugin.resolveTaskFile = (path) => (path === "Tasks.md" ? { path: "Tasks.md" } : null);
  let modifyCalled = false;
  plugin.app = {
    vault: {
      read: async () => "# Notes\nNothing here",
      modify: async () => {
        modifyCalled = true;
      },
    },
  };

  const result = await plugin.completePomodoroTaskLink(source, "ship");

  assert.equal(result, false);
  assert.equal(modifyCalled, false);
  assert.equal(editor.getValue(), before);
  assert.equal(lastNotice(), "Task link blocked: Daily.md has no Pomodoros section");
});

test("Pomodoro link stops before any task mutation when the daily note has multiple open timed Pomodoros", async () => {
  resetNotices();
  const editor = createEditor("- [ ] #task Ship it ^ship");
  const before = editor.getValue();
  const source = sourceForPomodoroLink(editor, "Tasks.md", 0);
  const plugin = new Plugin();
  plugin.resolveTodayDailyFile = () => ({ path: "Daily.md" });
  plugin.resolveTaskFile = (path) => (path === "Tasks.md" ? { path: "Tasks.md" } : null);
  let modifyCalled = false;
  plugin.app = {
    vault: {
      read: async () =>
        ["## Pomodoros", "- [ ] A (10:00-10:25)", "- [ ] B (11:00-11:25)"].join("\n"),
      modify: async () => {
        modifyCalled = true;
      },
    },
  };

  const result = await plugin.completePomodoroTaskLink(source, "ship");

  assert.equal(result, false);
  assert.equal(modifyCalled, false);
  assert.equal(editor.getValue(), before);
  assert.equal(
    lastNotice(),
    "Task link blocked: Daily.md has multiple open timed Pomodoros",
  );
});

test("Pomodoro link aborts without any write when the task line changed since it was selected", async () => {
  resetNotices();
  const editor = createEditor("- [ ] #task Ship it ^ship");
  const source = sourceForPomodoroLink(editor, "Tasks.md", 0);
  editor.replaceRange(
    "- [ ] #task Ship it NOW ^ship",
    { line: 0, ch: 0 },
    { line: 0, ch: editor.getLine(0).length },
  );
  const plugin = new Plugin();
  let dailyResolved = false;
  plugin.resolveTodayDailyFile = () => {
    dailyResolved = true;
    return { path: "Daily.md" };
  };

  const result = await plugin.completePomodoroTaskLink(source, "ship");

  assert.equal(result, false);
  assert.equal(dailyResolved, false);
  assert.equal(lastNotice(), "Task link blocked: selected task changed in Tasks.md");
});

test("Pomodoro link reports the exact partial result when the daily note write fails after the task write succeeds", async () => {
  resetNotices();
  const editor = createEditor("- [?] #task Ship it [scheduled:: 2026-08-20] ^ship");
  const source = sourceForPomodoroLink(editor, "Tasks.md", 0);
  const plannedDaily = ["## Pomodoros", "- [ ] Current (10:00-10:25)"].join("\n");
  const staleDaily = plannedDaily.replace("Current", "Current NOW");
  const plugin = new Plugin();
  plugin.now = () => localDate(2026, 8, 15);
  plugin.resolveTodayDailyFile = () => ({ path: "Daily.md" });
  plugin.resolveTaskFile = (path) => (path === "Tasks.md" ? { path: "Tasks.md" } : null);
  let readCount = 0;
  plugin.app = {
    vault: {
      read: async (file) => {
        if (file.path !== "Daily.md") {
          return null;
        }
        readCount += 1;
        return readCount === 1 ? plannedDaily : staleDaily;
      },
      modify: async () => {
        throw new Error("should not be called");
      },
    },
    metadataCache: {
      fileToLinktext: (file) => file.path.replace(/\.md$/, ""),
    },
  };
  plugin.resolveReferenceDestination = () => null;
  plugin.suppressEditorScans = () => {};

  const result = await plugin.completePomodoroTaskLink(source, "ship");

  assert.equal(result, false);
  assert.equal(editor.getValue(), "- [*] #task Ship it ^ship");
  assert.equal(lastNotice(), "Task unscheduled, set Next, but Daily.md could not be updated");
});

test("canceling the Pomodoro block-ID modal leaves the note untouched", () => {
  resetNotices();
  const editor = createEditor("- [ ] #task Ship it");
  const source = {
    kind: "link-task-pomodoro",
    editor,
    sourcePath: "Tasks.md",
    line: 0,
    task: { line: 0, rawLine: "- [ ] #task Ship it" },
  };
  const plugin = new Plugin();
  const before = editor.getValue();

  plugin.cancelBlockIdPrompt(source);

  assert.equal(editor.getValue(), before);
});

// --- Review-walk auto-advance (bip-link-today, block-id-prompt 1.22.0) ---

function installMockReviewWalk(plugin, calls, { busy = false } = {}) {
  const origin = busy ? { busy: true } : { seq: 7 };
  const api = {
    version: 3,
    reviewWalk: {
      version: 1,
      capture(editor) {
        calls.push(["capture", editor]);
        return origin;
      },
      continue(passedOrigin, outcome) {
        calls.push(["continue", passedOrigin, outcome]);
        return Promise.resolve(
          Object.freeze({ ok: true, advanced: true, stopped: false }),
        );
      },
    },
  };
  plugin.app = plugin.app || {};
  plugin.app.plugins = { plugins: { "bob-navigation-hotkeys": { api } } };
  return { api, origin };
}

function reviewContinueCalls(calls) {
  return calls.filter((entry) => entry[0] === "continue");
}

test("review-walk: existing-ID link hands its Linked notice to continue with no separate notice", async () => {
  const h = createTaskModeHarness({
    taskContent: "- [*] #task Ship it ^ship",
    dailyContent: UNLINKED_DAILY,
  });
  const calls = [];
  const { origin } = installMockReviewWalk(h.plugin, calls);

  await h.plugin.openPomodoroTaskLink(h.editor, h.view);

  assert.ok(h.writes[0].content.includes("[[Tasks#^ship]]"));
  assert.equal(calls[0][0], "capture");
  assert.equal(calls[0][1], h.editor);
  assert.deepEqual(reviewContinueCalls(calls), [
    ["continue", origin, { kind: "link-today", notice: "Linked under Current · stays Next" }],
  ]);
  assert.deepEqual(noticeMessages, []);
});

test("review-walk: prompted-ID link continues after submit", async () => {
  const h = createTaskModeHarness({
    taskContent: "- [*] #task Ship it",
    dailyContent: UNLINKED_DAILY,
  });
  const calls = [];
  installMockReviewWalk(h.plugin, calls);
  let promptedWith = null;
  h.plugin.openBlockIdPrompt = (source) => {
    promptedWith = source;
    h.plugin.promptOpen = true;
  };

  await h.plugin.openPomodoroTaskLink(h.editor, h.view);

  assert.ok(promptedWith);
  assert.ok(promptedWith.reviewOrigin);
  assert.deepEqual(reviewContinueCalls(calls), []);
  assert.deepEqual(noticeMessages, []);

  const origin = promptedWith.reviewOrigin;
  h.plugin.promptOpen = false;
  const result = await h.plugin.submitPomodoroTaskLinkBlockId(promptedWith, "ship");

  assert.equal(result, true);
  assert.equal(h.editor.getValue(), "- [*] #task Ship it ^ship");
  assert.deepEqual(reviewContinueCalls(calls), [
    ["continue", origin, { kind: "link-today", notice: "Linked under Current · stays Next" }],
  ]);
  assert.deepEqual(noticeMessages, []);
});

test("review-walk: prompt cancel settles with null", () => {
  resetNotices();
  const plugin = new Plugin();
  const calls = [];
  const { origin } = installMockReviewWalk(plugin, calls);
  const source = { kind: "link-task-pomodoro", reviewOrigin: origin };

  plugin.cancelBlockIdPrompt(source);

  assert.equal(source.reviewOrigin, null);
  assert.deepEqual(calls, [["continue", origin, null]]);
  assert.deepEqual(noticeMessages, []);
});

test("review-walk: BUSY swallows the key with no write", async () => {
  const h = createTaskModeHarness({
    taskContent: "- [*] #task Ship it ^ship",
    dailyContent: UNLINKED_DAILY,
  });
  const calls = [];
  installMockReviewWalk(h.plugin, calls, { busy: true });

  await h.plugin.openPomodoroTaskLink(h.editor, h.view);

  assert.equal(h.editor.getValue(), "- [*] #task Ship it ^ship");
  assert.deepEqual(h.writes, []);
  assert.deepEqual(noticeMessages, []);
  assert.deepEqual(reviewContinueCalls(calls), []);
});

test("review-walk: failed link keeps its notice and settles with null", async () => {
  const h = createTaskModeHarness({
    taskContent: ["- [*] #task Ship it ^ship", "- [*] #task Also uses it ^ship"].join(
      "\n",
    ),
    dailyContent: UNLINKED_DAILY,
  });
  const calls = [];
  const { origin } = installMockReviewWalk(h.plugin, calls);

  await h.plugin.openPomodoroTaskLink(h.editor, h.view);

  assert.equal(lastNotice(), "Block ID 'ship' is duplicated in this note");
  assert.deepEqual(reviewContinueCalls(calls), [["continue", origin, null]]);
  assert.deepEqual(h.writes, []);
});

test("review-walk: partial link keeps its notice and never continues with an outcome", async () => {
  const plannedDaily = ["## Pomodoros", "- [ ] Current (10:00-10:25)"].join("\n");
  const staleDaily = plannedDaily.replace("Current", "Current NOW");
  const h = createTaskModeHarness({
    taskContent: "- [?] #task Ship it [scheduled:: 2026-08-20] ^ship",
    dailyContent: plannedDaily,
  });
  const calls = [];
  const { origin } = installMockReviewWalk(h.plugin, calls);
  let readCount = 0;
  h.plugin.app.vault.read = async () => {
    readCount += 1;
    return readCount <= 3 ? plannedDaily : staleDaily;
  };
  h.plugin.app.vault.modify = async () => {
    throw new Error("should not be called");
  };

  await h.plugin.openPomodoroTaskLink(h.editor, h.view);

  assert.equal(
    lastNotice(),
    "Task unscheduled, set Next, but Daily.md could not be updated",
  );
  assert.deepEqual(reviewContinueCalls(calls), [["continue", origin, null]]);
});

// --- Inbox routing gate (link-toggle-gate, block-id-prompt 1.23.0) ---

function installLinkRouteHarness({ taskContent, dailyContent, routeOptions }) {
  const h = createTaskModeHarness({ taskContent, dailyContent });
  const routeCalls = [];
  installMockInboxRoute(h.plugin, routeCalls, {
    inboxPaths: ["Tasks.md"],
    ...routeOptions,
  });
  return { h, routeCalls };
}

function routePromptCalls(routeCalls) {
  return routeCalls.filter((entry) => entry[0] === "prompt");
}

function routeCommitCalls(routeCalls) {
  return routeCalls.filter((entry) => entry[0] === "commit");
}

function createSnoozedLinkNowHarness(options = {}) {
  resetNotices();
  let taskContent = options.taskContent || "- [ ] #task Ship it ^ship";
  let dailyContent = options.dailyContent || [
    "## Pomodoros",
    "- [ ] Current (10:00-10:25)",
    "",
    "## Snoozed",
    "- **1530** [[Tasks#^ship]]",
    "  - keep this note",
  ].join("\n");
  const taskPath = options.taskPath || "Tasks.md";
  const sameNote = options.sameNote === true;
  const dailyPath = sameNote ? taskPath : "Daily.md";
  const dailyFile = createTFile(dailyPath);
  const taskFile = createTFile(taskPath);
  if (sameNote) taskContent = dailyContent;
  const activeOnTask = options.activeOnTask === true;
  const activeFile = activeOnTask ? taskFile : dailyFile;
  const editor = createEditor(activeOnTask ? taskContent : dailyContent);
  const selectionLine = editor.getValue().split("\n").findIndex((line) => activeOnTask
    ? line.startsWith("- [") && line.includes("^ship")
    : line.includes("[[") && line.includes("^ship"));
  editor.setCursor({ line: Math.max(0, selectionLine), ch: activeOnTask ? 5 : 5 });
  const view = createMarkdownView(activeFile);
  const writes = [];
  const pickerRequests = [];
  const otherTaskFile = options.ambiguousBasename ? createTFile("Other/Tasks.md") : null;
  const plugin = new Plugin();
  plugin.app = {
    workspace: {
      getActiveViewOfType: () => view,
      getActiveFile: () => activeFile,
    },
    vault: {
      getAbstractFileByPath: (path) => ({ [dailyPath]: dailyFile, [taskPath]: taskFile, ...(otherTaskFile ? { [otherTaskFile.path]: otherTaskFile } : {}) }[path] || null),
      getMarkdownFiles: () => [dailyFile, taskFile, ...(otherTaskFile ? [otherTaskFile] : [])],
      read: async (file) => file.path === taskPath ? taskContent : dailyContent,
      modify: async (file, content) => {
        writes.push({ path: file.path, content });
        if (file.path === taskPath) taskContent = content;
        if (file.path === dailyPath) dailyContent = content;
      },
    },
    metadataCache: {
      fileToLinktext: (file) => file.path.replace(/\.md$/i, ""),
    },
  };
  plugin.resolveTodayDailyFile = () => dailyFile;
  plugin.resolveTaskFile = (path) => path === taskPath || path === dailyPath ? taskFile : null;
  plugin.resolveReferenceDestination = (reference) =>
    reference && (reference.targetText === "Tasks" || (sameNote && reference.targetText === "")) ? taskFile : null;
  plugin.promptPomodoroLinkTarget = async (request) => {
    pickerRequests.push(request);
    return Object.hasOwn(options, "pomodoroChoice")
      ? options.pomodoroChoice
      : helpers.defaultPomodoroLinkChoice(request.model);
  };
  plugin.suppressEditorScans = () => {};
  plugin.now = () => localDate(2026, 8, 15);
  const routeCalls = [];
  installMockInboxRoute(plugin, routeCalls, {
    inboxPaths: ["Daily.md"],
    prompt: async (request) => {
      if (typeof options.beforeRouteResult === "function") {
        options.beforeRouteResult({ editor, setTaskContent: (value) => { taskContent = value; }, request });
      }
      return options.routeOutcome || { kind: "stay" };
    },
  });
  return { plugin, editor, view, dailyFile, taskFile, writes, pickerRequests, routeCalls, getTaskContent: () => taskContent, getDailyContent: () => dailyContent };
}

test("Ctrl+Shift+Enter on an active Snoozed row links it now and moves its note under the current Pomodoro", async () => {
  const h = createSnoozedLinkNowHarness();

  await h.plugin.openPomodoroTaskLink(h.editor, h.view);

  assert.equal(h.pickerRequests.length, 1);
  assert.equal(h.writes.length, 1);
  assert.deepEqual(h.writes[0], {
    path: "Tasks.md",
    content: "- [*] #task Ship it ^ship",
  });
  assert.match(h.editor.getValue(), /- \[ \] Current \(10:00-10:25\)\n\t- \[\[Tasks#\^ship\]\]\n\t  - keep this note/);
  assert.doesNotMatch(h.editor.getValue(), /\*\*1530\*\* \[\[Tasks#\^ship\]\]/);
  assert.equal(routePromptCalls(h.routeCalls).length, 1);
  assert.equal(lastNotice(), "Linked under Current · Next");
});

test("Ctrl+Shift+Enter on a task definition with only a Snoozed row links instead of unlinking", async () => {
  const h = createSnoozedLinkNowHarness({ activeOnTask: true });

  await h.plugin.openPomodoroTaskLink(h.editor, h.view);

  assert.match(h.editor.getValue(), /^- \[\*\] #task Ship it \^ship$/m);
  const daily = h.writes.find((write) => write.path === "Daily.md");
  assert.ok(daily);
  assert.match(daily.content, /\t- \[\[Tasks#\^ship\]\]\n\t  - keep this note/);
  assert.doesNotMatch(daily.content, /\*\*1530\*\*/);
  assert.equal(h.pickerRequests.length, 1);
  assert.equal(lastNotice(), "Linked under Current · Next");
});

test("same-note Snoozed definition link-now settles the composed edit once", async () => {
  const daily = [
    "- [ ] #task Ship it ^ship",
    "## Pomodoros",
    "- [ ] Current (10:00-10:25)",
    "",
    "## Snoozed",
    "- **1530** [[#^ship]]",
    "  - same-note note",
  ].join("\n");
  const h = createSnoozedLinkNowHarness({
    sameNote: true,
    activeOnTask: true,
    dailyContent: daily,
  });
  let settles = 0;
  h.plugin.app.plugins.plugins["bob-ledger-tools"] = {
    api: {
      taskSettle: {
        version: 1,
        applyToEditor(editor, _path, options) {
          settles += 1;
          const last = editor.getValue().split("\n").length - 1;
          editor.replaceRange(
            options.contents,
            { line: 0, ch: 0 },
            { line: last, ch: editor.getLine(last).length },
          );
          return { applied: true };
        },
      },
    },
  };

  await h.plugin.openPomodoroTaskLink(h.editor, h.view);

  assert.equal(settles, 1, "the task update, ledger link, and Snoozed cleanup share one settle transaction");
  assert.match(h.editor.getValue(), /^- \[\*\] #task Ship it \^ship$/m);
  assert.match(h.editor.getValue(), /\t- \[\[#\^ship\]\]\n\t  - same-note note/);
  assert.doesNotMatch(h.editor.getValue(), /\*\*1530\*\*/);
});

test("unlink removes both a live Pomodoro link and active Snoozed row without lowering the lane", async () => {
  const h = createSnoozedLinkNowHarness({
    activeOnTask: true,
    dailyContent: [
      "## Pomodoros",
      "- [ ] Current (10:00-10:25)",
      "  - [[Tasks#^ship]]",
      "",
      "## Snoozed",
      "- **1530** [[Tasks#^ship]]",
      "  - keep this note",
    ].join("\n"),
  });
  const taskBefore = h.editor.getValue();

  await h.plugin.openPomodoroTaskLink(h.editor, h.view);

  const daily = h.writes.find((write) => write.path === "Daily.md");
  assert.ok(daily);
  assert.doesNotMatch(daily.content, /\[\[Tasks#\^ship\]\]/);
  assert.doesNotMatch(daily.content, /\*\*1530\*\*/);
  assert.equal(h.editor.getValue(), taskBefore, "unlink leaves the task lane unchanged");
  assert.equal(h.pickerRequests.length, 0);
});

test("Snoozed link-now cancellation at either picker preserves task and daily bytes", async () => {
  const routeCancel = createSnoozedLinkNowHarness({ routeOutcome: { kind: "cancel" } });
  const routeDailyBefore = routeCancel.editor.getValue();
  const routeTaskBefore = routeCancel.getTaskContent();
  await routeCancel.plugin.openPomodoroTaskLink(routeCancel.editor, routeCancel.view);
  assert.equal(routeCancel.editor.getValue(), routeDailyBefore);
  assert.equal(routeCancel.getTaskContent(), routeTaskBefore);
  assert.deepEqual(routeCancel.writes, []);
  assert.equal(routeCancel.pickerRequests.length, 0);

  const pomodoroCancel = createSnoozedLinkNowHarness({ pomodoroChoice: null });
  const pomodoroDailyBefore = pomodoroCancel.editor.getValue();
  const pomodoroTaskBefore = pomodoroCancel.getTaskContent();
  await pomodoroCancel.plugin.openPomodoroTaskLink(pomodoroCancel.editor, pomodoroCancel.view);
  assert.equal(pomodoroCancel.editor.getValue(), pomodoroDailyBefore);
  assert.equal(pomodoroCancel.getTaskContent(), pomodoroTaskBefore);
  assert.deepEqual(pomodoroCancel.writes, []);
  assert.equal(pomodoroCancel.pickerRequests.length, 1);
});

test("ambiguous Snoozed basename refuses with a Notice and no writes", async () => {
  const h = createSnoozedLinkNowHarness({ ambiguousBasename: true });
  const dailyBefore = h.editor.getValue();
  const taskBefore = h.getTaskContent();

  await h.plugin.openPomodoroTaskLink(h.editor, h.view);

  assert.equal(h.editor.getValue(), dailyBefore);
  assert.equal(h.getTaskContent(), taskBefore);
  assert.deepEqual(h.writes, []);
  assert.equal(h.pickerRequests.length, 0);
  assert.match(lastNotice(), /Snoozed target is missing or ambiguous/);
});

test("Blocked Snoozed target consumes prerequisites and removes its row without a link", async () => {
  const h = createSnoozedLinkNowHarness({
    taskContent: "- [?] #task Ship it [dependsOn:: jobs__review] ^ship",
    dailyContent: [
      "## Pomodoros",
      "- [ ] Current (10:00-10:25)",
      "",
      "## Snoozed",
      "- **1530** [[Tasks#^ship]]",
      "  - keep this note",
    ].join("\n"),
  });
  const rootFile = createTFile("jobs.md");
  h.plugin.readTaskDependencyDocuments = async () => ({
    documents: [
      { path: "Daily.md", text: h.getDailyContent() },
      { path: "Tasks.md", text: h.getTaskContent() },
      { path: "jobs.md", text: "- [ ] #task Review [id:: jobs__review] ^review" },
    ],
    fileByPath: new Map([["Daily.md", h.dailyFile], ["Tasks.md", h.taskFile], ["jobs.md", rootFile]]),
    failures: [],
  });
  h.plugin.applyTargetTaskPlan = async (file, _source, plan) => {
    h.writes.push({ path: file.path, content: plan.content });
    return true;
  };

  await h.plugin.openPomodoroTaskLink(h.editor, h.view);

  const daily = h.writes.find((write) => write.path === "Daily.md");
  assert.ok(daily, "the blocked row is cleaned in the same consumption write");
  assert.doesNotMatch(daily.content, /\*\*1530\*\*/);
  assert.doesNotMatch(daily.content, /\[\[Tasks#\^ship\]\]/);
  const taskNote = h.writes.find((write) => write.path === "Tasks.md");
  assert.ok(taskNote, "the Snoozed child note remains attached to the blocked task");
  assert.match(taskNote.content, /\^ship\n  - keep this note/);
  assert.equal(h.pickerRequests.length, 0, "blocked consumption does not open the Pomodoro picker");
  assert.match(lastNotice(), /raised 1 prerequisite to Next/);
});

test("Snoozed link-now refuses stale rows and stale target snapshots after the route prompt", async () => {
  const staleRow = createSnoozedLinkNowHarness({
    beforeRouteResult: ({ editor }) => {
      const line = editor.getLine(4);
      editor.replaceRange(
        "- **1530** [[Tasks#^ship|changed]]",
        { line: 4, ch: 0 },
        { line: 4, ch: line.length },
      );
    },
  });
  await staleRow.plugin.openPomodoroTaskLink(staleRow.editor, staleRow.view);
  assert.deepEqual(staleRow.writes, []);
  assert.equal(staleRow.pickerRequests.length, 0);
  assert.match(lastNotice(), /Snoozed row or target changed/);

  const staleTarget = createSnoozedLinkNowHarness({
    beforeRouteResult: ({ setTaskContent }) => {
      setTaskContent("- [ ] #task Ship it NOW ^ship");
    },
  });
  await staleTarget.plugin.openPomodoroTaskLink(staleTarget.editor, staleTarget.view);
  assert.equal(staleTarget.pickerRequests.length, 1);
  assert.deepEqual(staleTarget.writes, []);
  assert.match(lastNotice(), /Tasks\.md changed before update/);
  assert.match(staleTarget.editor.getValue(), /\*\*1530\*\* \[\[Tasks#\^ship\]\]/);
});

test("inbox-route: getInboxRouteApi detects the v1 namespace and rejects partial shapes", () => {
  const missing = new Plugin();
  assert.equal(missing.getInboxRouteApi(), null);

  const v2 = new Plugin();
  v2.app = { plugins: { plugins: { "bob-navigation-hotkeys": { api: { version: 2 } } } } };
  assert.equal(v2.getInboxRouteApi(), null);

  const noNamespace = new Plugin();
  noNamespace.app = {
    plugins: { plugins: { "bob-navigation-hotkeys": { api: { version: 3 } } } },
  };
  assert.equal(noNamespace.getInboxRouteApi(), null);

  const partial = new Plugin();
  partial.app = {
    plugins: {
      plugins: {
        "bob-navigation-hotkeys": {
          api: { version: 3, inboxRoute: { version: 1, isInboxNote() {} } },
        },
      },
    },
  };
  assert.equal(partial.getInboxRouteApi(), null);

  const calls = [];
  const full = new Plugin();
  full.app = { plugins: { plugins: {} } };
  const route = installMockInboxRoute(full, calls, { inboxPaths: ["Tasks.md"] });
  assert.equal(full.getInboxRouteApi(), route);
});

test("inbox-route: non-inbox notes and task-link mode never prompt", async () => {
  const { h, routeCalls } = installLinkRouteHarness({
    taskContent: "- [*] #task Ship it ^ship",
    dailyContent: UNLINKED_DAILY,
    routeOptions: { inboxPaths: [] },
  });

  await h.plugin.openPomodoroTaskLink(h.editor, h.view);

  assert.equal(lastNotice(), "Linked under Current · stays Next");
  assert.deepEqual(routePromptCalls(routeCalls), []);
  assert.deepEqual(routeCommitCalls(routeCalls), []);

  const gateOnly = new Plugin();
  const gateCalls = [];
  installMockInboxRoute(gateOnly, gateCalls, { inboxPaths: ["Tasks.md"] });
  const stayed = await gateOnly.gatePomodoroToggleInboxRoute(
    { kind: "task-link-open", sourcePath: "Tasks.md" },
    "link to today",
    [],
  );
  assert.deepEqual(stayed, { kind: "stay" });
  assert.deepEqual(gateCalls, []);
});

test("inbox-route: cancel writes nothing and settles once", async () => {
  const h = createTaskModeHarness({
    taskContent: "- [*] #task Ship it ^ship",
    dailyContent: UNLINKED_DAILY,
  });
  const calls = [];
  const { origin } = installMockReviewWalk(h.plugin, calls);
  const routeCalls = [];
  installMockInboxRoute(h.plugin, routeCalls, {
    inboxPaths: ["Tasks.md"],
    promptOutcome: { kind: "cancel" },
  });

  await h.plugin.openPomodoroTaskLink(h.editor, h.view);

  assert.equal(h.editor.getValue(), "- [*] #task Ship it ^ship");
  assert.deepEqual(h.writes, []);
  assert.deepEqual(noticeMessages, []);
  assert.deepEqual(reviewContinueCalls(calls), [["continue", origin, null]]);
  assert.equal(routePromptCalls(routeCalls).length, 1);
  assert.deepEqual(routeCommitCalls(routeCalls), []);
});

test("inbox-route: stay matches today", async () => {
  const { h, routeCalls } = installLinkRouteHarness({
    taskContent: "- [*] #task Ship it ^ship",
    dailyContent: UNLINKED_DAILY,
    routeOptions: { promptOutcome: { kind: "stay" } },
  });

  await h.plugin.openPomodoroTaskLink(h.editor, h.view);

  assert.ok(h.writes[0].content.includes("[[Tasks#^ship]]"));
  assert.equal(lastNotice(), "Linked under Current · stays Next");
  assert.equal(routePromptCalls(routeCalls).length, 1);
  const [promptCall] = routePromptCalls(routeCalls);
  assert.equal(promptCall[1].path, "Tasks.md");
  assert.equal(promptCall[1].line, 0);
  assert.equal(promptCall[1].actionLabel, "link to today");
  assert.deepEqual(promptCall[1].reservedBlockIds, []);
  assert.deepEqual(routeCommitCalls(routeCalls), []);
});

test("inbox-route: move links, then moves, with one composed toast and a route continue", async () => {
  const h = createTaskModeHarness({
    taskContent: "- [*] #task Ship it ^ship",
    dailyContent: UNLINKED_DAILY,
  });
  const calls = [];
  const { origin } = installMockReviewWalk(h.plugin, calls);
  const routeCalls = [];
  const handledRefs = [{ path: "Tasks.md", line: 0, raw: "- [*] #task Ship it ^ship" }];
  installMockInboxRoute(h.plugin, routeCalls, {
    inboxPaths: ["Tasks.md"],
    promptOutcome: { kind: "move", path: "health.md", name: "health" },
    commitResult: {
      ok: true,
      name: "health",
      count: 1,
      notice: "",
      handledRefs,
      reason: null,
    },
  });

  await h.plugin.openPomodoroTaskLink(h.editor, h.view);

  assert.ok(h.writes[0].content.includes("[[Tasks#^ship]]"));
  assert.equal(routePromptCalls(routeCalls).length, 1);
  const [commitCall] = routeCommitCalls(routeCalls);
  assert.equal(commitCall[1].path, "Tasks.md");
  assert.equal(commitCall[1].line, 0);
  assert.equal(commitCall[1].destinationPath, "health.md");
  assert.deepEqual(commitCall[1].expected, [
    { line: 0, raw: "- [*] #task Ship it ^ship", blockId: "ship" },
  ]);
  assert.deepEqual(reviewContinueCalls(calls), [
    [
      "continue",
      origin,
      {
        kind: "route",
        notice: "Linked under Current · stays Next · moved to health",
        handledRefs,
      },
    ],
  ]);
  assert.deepEqual(noticeMessages, []);
});

test("inbox-route: a new block ID goes through the route, then the picker, then the ID prompt", async () => {
  const h = createTaskModeHarness({
    taskContent: "- [*] #task Ship it",
    dailyContent: UNLINKED_DAILY,
  });
  const calls = [];
  installMockReviewWalk(h.plugin, calls);
  const routeCalls = [];
  installMockInboxRoute(h.plugin, routeCalls, {
    inboxPaths: ["Tasks.md"],
    promptOutcome: { kind: "move", path: "health.md", name: "health" },
    commitResult: {
      ok: true,
      name: "health",
      count: 1,
      notice: "",
      handledRefs: [],
      reason: null,
    },
  });
  h.plugin.resolveTaskFile = (path) => {
    if (path === "Tasks.md") return { path: "Tasks.md" };
    if (path === "health.md") return { path: "health.md" };
    return null;
  };
  const originalRead = h.plugin.app.vault.read;
  h.plugin.app.vault.read = async (target) => {
    if (target.path === "health.md") return "- [ ] #task Other ^other";
    return originalRead(target);
  };
  let promptedWith = null;
  h.plugin.openBlockIdPrompt = (source) => {
    promptedWith = source;
    h.plugin.promptOpen = true;
  };

  await h.plugin.openPomodoroTaskLink(h.editor, h.view);
  assert.ok(promptedWith);
  assert.equal(routePromptCalls(routeCalls).length, 1);
  const [promptCall] = routePromptCalls(routeCalls);
  assert.deepEqual(promptCall[1].reservedBlockIds, []);
  assert.deepEqual(promptedWith.inboxRouteGate, {
    kind: "move",
    path: "health.md",
    name: "health",
  });

  const origin = promptedWith.reviewOrigin;
  h.plugin.promptOpen = false;
  const result = await h.plugin.submitPomodoroTaskLinkBlockId(promptedWith, "fresh");

  assert.equal(result, true);
  assert.equal(h.editor.getValue(), "- [*] #task Ship it ^fresh");
  assert.equal(routePromptCalls(routeCalls).length, 1);
  const [commitCall] = routeCommitCalls(routeCalls);
  assert.deepEqual(commitCall[1].expected, [
    { line: 0, raw: "- [*] #task Ship it", blockId: "fresh" },
  ]);
  assert.deepEqual(reviewContinueCalls(calls), [
    [
      "continue",
      origin,
      { kind: "route", notice: "Linked under Current · stays Next · moved to health", handledRefs: [] },
    ],
  ]);
  assert.deepEqual(noticeMessages, []);
});

test("inbox-route: a submitted ID that already exists in the destination keeps the prompt open", async () => {
  const h = createTaskModeHarness({
    taskContent: "- [*] #task Ship it",
    dailyContent: UNLINKED_DAILY,
    taskPath: "mac_inbox.md",
  });
  installMockReviewWalk(h.plugin, []);
  const routeCalls = [];
  installMockInboxRoute(h.plugin, routeCalls, {
    inboxPaths: ["mac_inbox.md"],
    promptOutcome: { kind: "move", path: "health.md", name: "health" },
  });
  h.plugin.resolveTaskFile = (path) => {
    if (path === "mac_inbox.md") return { path: "mac_inbox.md" };
    if (path === "health.md") return { path: "health.md" };
    return null;
  };
  const store = { "health.md": "- [ ] #task Other ^fresh" };
  h.plugin.app.vault.read = async (target) => {
    if (target.path === "Daily.md") return UNLINKED_DAILY;
    if (target.path in store) return store[target.path];
    return null;
  };
  let promptedWith = null;
  h.plugin.openBlockIdPrompt = (source) => {
    promptedWith = source;
    h.plugin.promptOpen = true;
  };
  await h.plugin.openPomodoroTaskLink(h.editor, h.view);
  assert.ok(promptedWith);
  h.plugin.promptOpen = false;
  const before = h.editor.getValue();
  resetNotices();
  const result = await h.plugin.submitPomodoroTaskLinkBlockId(promptedWith, "fresh");
  assert.equal(result, false);
  assert.equal(h.editor.getValue(), before);
  assert.deepEqual(h.writes, []);
  assert.equal(lastNotice(), "Block ID 'fresh' already exists in health.md");
  assert.deepEqual(routeCommitCalls(routeCalls), []);
});

test("inbox-route: a move failure gives the partial notice plus a link-today continue", async () => {
  const h = createTaskModeHarness({
    taskContent: "- [*] #task Ship it ^ship",
    dailyContent: UNLINKED_DAILY,
  });
  const calls = [];
  const { origin } = installMockReviewWalk(h.plugin, calls);
  const routeCalls = [];
  installMockInboxRoute(h.plugin, routeCalls, {
    inboxPaths: ["Tasks.md"],
    promptOutcome: { kind: "move", path: "health.md", name: "health" },
    commitResult: {
      ok: false,
      name: "",
      count: 0,
      notice: "Not moved: health is closed · still in Tasks",
      handledRefs: [],
      reason: "health is closed",
    },
  });

  await h.plugin.openPomodoroTaskLink(h.editor, h.view);

  assert.ok(h.writes[0].content.includes("[[Tasks#^ship]]"));
  assert.deepEqual(noticeMessages, [
    "Not moved: health is closed · still in Tasks",
  ]);
  assert.deepEqual(reviewContinueCalls(calls), [
    ["continue", origin, { kind: "link-today", notice: "Linked under Current · stays Next" }],
  ]);
});

test("review-walk: no nav or nav v2 keeps today's notices", async () => {
  const noNav = createTaskModeHarness({
    taskContent: "- [*] #task Ship it ^ship",
    dailyContent: UNLINKED_DAILY,
  });
  assert.equal(noNav.plugin.getReviewWalkApi(), null);
  await noNav.plugin.openPomodoroTaskLink(noNav.editor, noNav.view);
  assert.equal(lastNotice(), "Linked under Current · stays Next");

  const v2 = createTaskModeHarness({
    taskContent: "- [*] #task Ship it ^ship",
    dailyContent: UNLINKED_DAILY,
  });
  v2.plugin.app.plugins = {
    plugins: { "bob-navigation-hotkeys": { api: { version: 2 } } },
  };
  assert.equal(v2.plugin.getReviewWalkApi(), null);
  await v2.plugin.openPomodoroTaskLink(v2.editor, v2.view);
  assert.equal(lastNotice(), "Linked under Current · stays Next");

  const noContinue = createTaskModeHarness({
    taskContent: "- [*] #task Ship it ^ship",
    dailyContent: UNLINKED_DAILY,
  });
  noContinue.plugin.app.plugins = {
    plugins: {
      "bob-navigation-hotkeys": {
        api: { version: 3, reviewWalk: { version: 1, capture() {} } },
      },
    },
  };
  assert.equal(noContinue.plugin.getReviewWalkApi(), null);
  await noContinue.plugin.openPomodoroTaskLink(noContinue.editor, noContinue.view);
  assert.equal(lastNotice(), "Linked under Current · stays Next");
});

test("inbox-route: source drift during route prompt refuses without writes", async () => {
  const h = createTaskModeHarness({
    taskContent: "- [ ] #task Ship it ^ship",
    dailyContent: UNLINKED_DAILY,
    taskPath: "mac_inbox.md",
  });
  const calls = [];
  installMockReviewWalk(h.plugin, calls);
  const routeCalls = [];
  installMockInboxRoute(h.plugin, routeCalls, {
    inboxPaths: ["mac_inbox.md"],
    prompt: (request) => {
      h.editor.replaceRange("- [ ] #task Replacement ^other\n", { line: 0, ch: 0 }, { line: 0, ch: 0 });
      return { kind: "move", path: "health.md", name: "health" };
    },
    commitResult: { ok: true, name: "health", count: 1, notice: "", handledRefs: [], reason: null },
  });
  const source = sourceForPomodoroLink(h.editor, "mac_inbox.md", 0);
  const result = await h.plugin.applyPomodoroTaskLink(source, "ship", false);
  assert.equal(result, false);
  assert.ok(!String(h.editor.getValue() || "").includes("[*] #task Replacement"));
  assert.ok(String(h.editor.getValue() || "").includes("- [ ] #task Ship it ^ship"));
  assert.deepEqual(h.writes, []);
  assert.deepEqual(routeCalls.filter((e) => e[0] === "commit"), []);
});

test("inbox-route: route cancel up front writes nothing, opens no ID prompt, and settles null once", async () => {
  const h = createTaskModeHarness({
    taskContent: "- [*] #task Ship it",
    dailyContent: UNLINKED_DAILY,
    taskPath: "mac_inbox.md",
  });
  const calls = [];
  installMockReviewWalk(h.plugin, calls);
  const routeCalls = [];
  installMockInboxRoute(h.plugin, routeCalls, {
    inboxPaths: ["mac_inbox.md"],
    promptOutcome: { kind: "cancel" },
  });
  let promptedWith = null;
  h.plugin.openBlockIdPrompt = (source) => {
    promptedWith = source;
    h.plugin.promptOpen = true;
  };
  const pickerCalls = [];
  const originalPicker = h.plugin.promptPomodoroLinkTarget;
  h.plugin.promptPomodoroLinkTarget = async (request) => {
    pickerCalls.push(request);
    return originalPicker(request);
  };
  const before = h.editor.getValue();
  await h.plugin.openPomodoroTaskLink(h.editor, h.view);
  assert.equal(promptedWith, null);
  assert.deepEqual(pickerCalls, []);
  assert.equal(h.editor.getValue(), before);
  assert.deepEqual(h.writes, []);
  assert.equal(routePromptCalls(routeCalls).length, 1);
  assert.deepEqual(routeCommitCalls(routeCalls), []);
  const continues = calls.filter((e) => e[0] === "continue");
  assert.equal(continues.length, 1);
  assert.deepEqual(continues[0][2], null);
});

test("inbox-route: link no-op with move never commits", async () => {
  const h = createTaskModeHarness({
    taskContent: "- [*] #task Ship it ^ship",
    dailyContent: UNLINKED_DAILY,
    taskPath: "mac_inbox.md",
  });
  const routeCalls = [];
  installMockInboxRoute(h.plugin, routeCalls, {
    inboxPaths: ["mac_inbox.md"],
    promptOutcome: { kind: "move", path: "health.md", name: "health" },
    commitResult: { ok: true, name: "health", count: 1, notice: "", handledRefs: [], reason: null },
  });
  const source = sourceForPomodoroLink(h.editor, "mac_inbox.md", 0);
  const commit = await h.plugin.finishPomodoroLinkWithInboxRoute(
    source,
    { hasChanges: false },
    { hasChanges: false },
    { kind: "move", path: "health.md", name: "health" },
    "ship",
  );
  assert.equal(commit, true);
  assert.deepEqual(routeCalls.filter((e) => e[0] === "commit"), []);
});

// --- Ctrl+O jump for a routed link -------------------------------------------

const ROUTE_ANCHOR = Object.freeze({ path: "health.md", line: 12, blockId: "ship", text: "- [*] #task Ship it ^ship" });

// Walk, route, and jump mocks share one ordered `calls` log. `moved` settles
// the task away from the cursor; a Next task needs no task write at all.
function routedJumpHarness({ status = " ", commitResult, promptOutcome, moved = true }) {
  const h = createTaskModeHarness({ taskContent: `- [${status}] #task Ship it ^ship`, dailyContent: UNLINKED_DAILY });
  const calls = [];
  installMockReviewWalk(h.plugin, calls);
  installMockInboxRoute(h.plugin, calls, {
    inboxPaths: ["Tasks.md"],
    promptOutcome: promptOutcome || { kind: "move", path: "health.md", name: "health" },
    commit: () => {
      h.editor.setCursor({ line: 0, ch: 2 });
      return commitResult;
    },
  });
  const { plugins } = h.plugin.app.plugins;
  plugins["bob-navigation-hotkeys"].api.recordJump = (from, to) => { calls.push(["jump", from, to]); return true; };
  if (moved) {
    plugins["bob-ledger-tools"] = { api: { taskSettle: {
      version: 1,
      applyToEditor(editor, path, options) {
        const text = editor.getValue();
        editor.replaceRange(options.contents, { line: 0, ch: 0 }, { line: 0, ch: text.length });
        return { applied: true, jumpTarget: { path, line: 7, ch: 4 }, cursor: { line: 0, ch: 4 } };
      },
    } } };
  }
  const order = () => calls.map(([kind]) => kind).filter((kind) => ["jump", "commit", "continue"].includes(kind));
  return { ...h, calls, order, jumps: () => calls.filter(([kind]) => kind === "jump").map(([, from, to]) => ({ from, to })) };
}

const ROUTED = { ok: true, name: "health", count: 1, notice: "", handledRefs: [], reason: null };
const ROUTE_FAILED = { ok: false, name: "", count: 0, notice: "Not moved", handledRefs: [], reason: "closed" };
const INBOX_JUMP = { from: { path: "Tasks.md", line: 7, ch: 4 }, to: { path: "Tasks.md", line: 0, ch: 4 } };

test("inbox-route: a move records only the destination, from the post-move cursor, before the walk continues", async () => {
  for (const status of [" ", "*"]) {
    const h = routedJumpHarness({ status, commitResult: { ...ROUTED, destinationAnchor: ROUTE_ANCHOR } });
    await h.plugin.openPomodoroTaskLink(h.editor, h.view);
    assert.deepEqual(h.jumps(), [
      { from: { path: "health.md", line: 11, ch: 0 }, to: { path: "Tasks.md", line: 0, ch: 2 } },
    ], status === "*" ? "already Next: no task write" : "Ready: the inbox jump is discarded");
    assert.deepEqual(h.order(), ["commit", "jump", "continue"]);
  }
});

test("inbox-route: an older nav without destinationAnchor records no routed jump", async () => {
  const h = routedJumpHarness({ commitResult: ROUTED });
  await h.plugin.openPomodoroTaskLink(h.editor, h.view);
  assert.deepEqual(h.jumps(), []);
  assert.deepEqual(h.order(), ["commit", "continue"]);
});

test("inbox-route: a failed move records the settled inbox task exactly once", async () => {
  const h = routedJumpHarness({ commitResult: ROUTE_FAILED });
  await h.plugin.openPomodoroTaskLink(h.editor, h.view);
  assert.deepEqual(h.jumps(), [INBOX_JUMP]);
  assert.deepEqual(h.order(), ["commit", "jump", "continue"]);

  const unmoved = routedJumpHarness({ status: "*", commitResult: ROUTE_FAILED });
  await unmoved.plugin.openPomodoroTaskLink(unmoved.editor, unmoved.view);
  assert.deepEqual(unmoved.jumps(), [], "nothing moved, so there is nothing to record");
});

for (const gate of ["move", "stay"]) {
  test(`inbox-route: a failed daily write after a ${gate} choice records the settled task once and stops`, async () => {
    const h = routedJumpHarness({
      promptOutcome: gate === "stay" ? { kind: "stay" } : null,
      commitResult: { ...ROUTED, destinationAnchor: ROUTE_ANCHOR },
    });
    h.plugin.app.vault.modify = async () => { throw new Error("disk full"); };
    const logged = console.error;
    console.error = () => {};
    try {
      await h.plugin.openPomodoroTaskLink(h.editor, h.view);
    } finally {
      console.error = logged;
    }
    assert.match(h.editor.getValue(), /^- \[\*\]/, "the task write landed");
    assert.deepEqual(h.jumps(), [INBOX_JUMP]);
    assert.deepEqual(h.order(), ["jump", "continue"], "commit never runs");
    assert.equal(reviewContinueCalls(h.calls)[0][2], null, "the walk settles without advancing");
  });
}

test("inbox-route: cancel and no-op links record no jump", async () => {
  const cancelled = routedJumpHarness({ promptOutcome: { kind: "cancel" }, commitResult: ROUTED });
  await cancelled.plugin.openPomodoroTaskLink(cancelled.editor, cancelled.view);
  assert.deepEqual(cancelled.jumps(), []);

  const noop = routedJumpHarness({ commitResult: { ...ROUTED, destinationAnchor: ROUTE_ANCHOR } });
  const source = sourceForPomodoroLink(noop.editor, "Tasks.md", 0);
  const gate = { kind: "move", path: "health.md", name: "health" };
  assert.equal(await noop.plugin.finishPomodoroLinkWithInboxRoute(
    source, { hasChanges: false }, { hasChanges: false }, gate, "ship",
    helpers.createPomodoroLinkJump(noop.plugin, source, gate),
  ), true);
  assert.deepEqual(noop.order(), []);
});
