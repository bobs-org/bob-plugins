const test = require("node:test");
const assert = require("node:assert/strict");
const {
  TaskStatusCyclerPlugin,
  helpers,
  MarkdownView,
  notices,
  createInMemoryObsidianApp,
  createTextEditor,
  attachActiveMarkdownView,
  registerTaskToggleVimAction,
  flushAsyncActions,
  installTasksCloseCommand,
} = require("./task-status-cycler-harness.cjs");

test("direct open/done transitions include incomplete statuses without broadening excluded statuses", () => {
  const cases = [
    { symbol: " ", eligible: true, reopenable: false, next: "x" },
    { symbol: "*", eligible: true, reopenable: false, next: "x" },
    { symbol: "x", eligible: true, reopenable: true, next: " " },
    { symbol: "/", eligible: true, reopenable: false, next: "x" },
    { symbol: "-", eligible: false, reopenable: false, next: null },
    { symbol: "?", eligible: false, reopenable: false, next: null },
  ];

  for (const { symbol, eligible, reopenable, next } of cases) {
    const taskStatus = helpers.getTaskStatusForLine(`- [${symbol}] #task Example`);
    assert.equal(
      helpers.isOpenDoneTaskStatus(taskStatus),
      eligible,
      `eligibility for [${symbol}]`,
    );
    assert.equal(
      helpers.getNextOpenDoneSymbol(taskStatus),
      next,
      `transition for [${symbol}]`,
    );
    assert.equal(
      helpers.isTranscludedReopenableStatus(taskStatus),
      reopenable,
      `reopen policy for [${symbol}]`,
    );
  }
  assert.equal(helpers.isTranscludedReopenableStatus(null), false);
});

test("Ctrl+Enter root-close helpers include Blocked without widening shared open/done predicates", () => {
  const blocked = helpers.getTaskStatusForLine("- [?] #task Example");
  const ready = helpers.getTaskStatusForLine("- [ ] #task Example");
  const done = helpers.getTaskStatusForLine("- [x] #task Example");
  const cancelled = helpers.getTaskStatusForLine("- [-] #task Example");
  assert.equal(helpers.isCtrlEnterRootCloseStatus(blocked), true);
  assert.equal(helpers.isCtrlEnterRootClosingStatus(blocked), true);
  assert.equal(helpers.getNextCtrlEnterRootCloseSymbol(blocked), "x");
  assert.equal(helpers.isCtrlEnterRootCloseStatus(ready), true);
  assert.equal(helpers.isCtrlEnterRootClosingStatus(ready), true);
  assert.equal(helpers.getNextCtrlEnterRootCloseSymbol(ready), "x");
  assert.equal(helpers.isCtrlEnterRootCloseStatus(done), true);
  assert.equal(helpers.isCtrlEnterRootClosingStatus(done), false);
  assert.equal(helpers.getNextCtrlEnterRootCloseSymbol(done), " ");
  assert.equal(helpers.isCtrlEnterRootCloseStatus(cancelled), false);
  assert.equal(helpers.isCtrlEnterRootClosingStatus(cancelled), false);
  assert.equal(helpers.getNextCtrlEnterRootCloseSymbol(cancelled), null);
  assert.equal(helpers.isOpenDoneTaskStatus(blocked), false);
  assert.equal(helpers.getNextOpenDoneSymbol(blocked), null);
  assert.equal(helpers.isTranscludedCompletionClosableStatus(blocked), false);
});

test("Ctrl+Enter block-link selection recognizes live and retired forms", () => {
  const cases = [
    { line: "- ![[Tasks#^embed|Embedded]]", embedded: true },
    { line: "- [[Tasks#^plain|Plain]]", embedded: false },
    { line: "- 🍅 [[Tasks#^marked|Marked]]", embedded: false },
    { line: "- ~~[[Tasks#^retired|Retired]]~~", embedded: false },
  ];
  for (const { line, embedded } of cases) {
    const target = helpers.getTaskBlockLinkTargetFromLine(
      line,
      "Daily.md",
      3,
      0,
    );
    assert.ok(target, line);
    assert.equal(target.embedded, embedded, line);
    assert.equal(target.sourcePath, "Daily.md");
  }

  const mixed = "- [[A#^first]] and 🍅 ~~[[B#^second|Second]]~~";
  assert.equal(
    helpers.getTaskBlockLinkTargetFromLine(mixed, "Daily.md", 0, 0),
    null,
  );
  assert.equal(
    helpers.getTaskBlockLinkTargetFromLine(
      mixed,
      "Daily.md",
      0,
      mixed.indexOf("🍅"),
    ).blockId,
    "second",
  );
  assert.equal(
    helpers.getTaskBlockLinkTargetFromLine("- [[A#Heading]]", "Daily.md", 0),
    null,
  );
  assert.equal(
    helpers.getTaskBlockLinkTargetFromLine("- [[A#^bad id]]", "Daily.md", 0),
    null,
  );
  assert.deepEqual(
    helpers.collectTaskBlockLinkTargetsInLineRange(
      ["- [[A#^first]]", "- [[B#^second]]"],
      "Daily.md",
      1,
      0,
    ),
    [],
  );

  const fencedEditor = createTextEditor(
    "```md\n- [[Tasks#^example]]\n```",
    { line: 1, ch: 7 },
  );
  const plugin = new TaskStatusCyclerPlugin();
  assert.equal(
    plugin.getActiveLineTaskBlockLinkTarget(fencedEditor, "Daily.md"),
    null,
  );
});

test("Pomodoro child ownership is status-neutral and bounded by contiguous list structure", () => {
  const lines = [
    "## Pomodoros",
    "- [x] Historical",
    "\t- direct child",
    "\t\t- nested child",
    "- [ ] Open",
    "  - open child",
    "  prose boundary",
    "    - orphan after prose",
    "- [/] In progress",
    "\t- progress child",
    "",
    "\t- orphan after blank",
    "- [-] Canceled",
    "\t- canceled child",
    "## Tasks",
    "\t- outside the section",
  ];

  for (const [activeLine, pomodoroLine, symbol] of [
    [2, 1, "x"],
    [3, 1, "x"],
    [5, 4, " "],
    [9, 8, "/"],
    [13, 12, "-"],
  ]) {
    const context = helpers.getOwningPomodoroContextForLine(lines, activeLine);
    assert.ok(context, `expected line ${activeLine} to resolve`);
    assert.equal(context.pomodoroLine, pomodoroLine);
    assert.equal(context.taskStatus.symbol, symbol);
    assert.equal(context.activeLine, activeLine);
  }

  for (const activeLine of [0, 1, 4, 6, 7, 8, 10, 11, 12, 14, 15]) {
    assert.equal(
      helpers.getOwningPomodoroContextForLine(lines, activeLine),
      null,
      `line ${activeLine} must not resolve across a structural boundary`,
    );
  }

  const qualifiesForParentCompletion = (activeLine) => {
    const context = helpers.getOwningPomodoroContextForLine(lines, activeLine);
    return !!context && context.taskStatus.symbol === " ";
  };
  assert.equal(qualifiesForParentCompletion(5), true);
  for (const activeLine of [2, 3, 9, 13]) {
    assert.equal(qualifiesForParentCompletion(activeLine), false);
  }
});

test("daily-note paths follow the canonical YYYY/YYYYMMDD.md layout", () => {
  assert.equal(
    helpers.getDailyNoteDateFromPath("2026/20260727.md"),
    "2026-07-27",
  );
  assert.equal(helpers.isDailyNotePath("2026/20260727.md"), true);
  assert.equal(helpers.isDailyNotePath("2024/20240229.md"), true);

  for (const path of [
    "2026/20260727_poms.md",
    "2026/20260727_done.md",
    "2025/20260727.md",
    "20260727.md",
    "2026/07/20260727.md",
    "2026/20261332.md",
    "2026/20260231.md",
    "2023/20230229.md",
    "projects/foo.md",
  ]) {
    assert.equal(
      helpers.getDailyNoteDateFromPath(path),
      null,
      `${path} must not be a daily note`,
    );
    assert.equal(helpers.isDailyNotePath(path), false);
  }
});

test("parsePomodoroEntryLineParts reads placeholder and range names conservatively", () => {
  const cases = [
    [
      "- [ ] ()",
      { placeholder: true, rangeText: "()", name: null, trailingText: "" },
    ],
    [
      "- [ ] ( )",
      { placeholder: true, rangeText: "( )", name: null, trailingText: "" },
    ],
    [
      "- [x] (**1540-1615** [t:: 35m])  — PAGER",
      {
        placeholder: false,
        rangeText: "(**1540-1615** [t:: 35m])",
        name: "PAGER",
        trailingText: "",
      },
    ],
    [
      "- [ ] (**09:20-09:50**) — DEEP WORK",
      {
        placeholder: false,
        rangeText: "(**09:20-09:50**)",
        name: "DEEP WORK",
        trailingText: "",
      },
    ],
    [
      "- [ ] () — deep work",
      {
        placeholder: true,
        rangeText: "()",
        name: "deep work",
        trailingText: "",
      },
    ],
    [
      "- [ ] () —",
      { placeholder: true, rangeText: "()", name: null, trailingText: "" },
    ],
    [
      "- [ ] () note — X",
      {
        placeholder: true,
        rangeText: "()",
        name: null,
        trailingText: " note — X",
      },
    ],
    [
      "- [x] (**0920-0950** [t:: 30m — ish])",
      {
        placeholder: false,
        rangeText: "(**0920-0950** [t:: 30m — ish])",
        name: null,
        trailingText: "",
      },
    ],
  ];

  for (const [lineText, expected] of cases) {
    assert.deepEqual(helpers.parsePomodoroEntryLineParts(lineText), expected);
  }

  assert.equal(helpers.parsePomodoroEntryLineParts("- [ ] Focus — X"), null);
  assert.equal(helpers.parsePomodoroEntryLineParts("plain text () — X"), null);
});

test("formatPomodoroPlaceholderLine keeps unnamed placeholders canonical", () => {
  for (const name of [null, "", "   \t "]) {
    assert.equal(helpers.formatPomodoroPlaceholderLine(name), "- [ ] ()");
  }

  assert.equal(
    helpers.formatPomodoroPlaceholderLine("RELEASE"),
    "- [ ] () — RELEASE",
  );
  assert.equal(
    helpers.formatPomodoroPlaceholderLine("   release prep   "),
    "- [ ] () — release prep",
  );
});

test("Pomodoro bullet toggle accepts empty indented list items", () => {
  for (const sourceLineText of [
    "\t- ",
    "  - ",
    "\t\t- ",
    "\t* ",
    "\t-   ",
    "\t-",
  ]) {
    const lines = [
      "## Pomodoros",
      "- [x] Earlier Pomodoro",
      sourceLineText,
      "## Notes",
    ];
    assert.deepEqual(
      helpers.getPomodoroBulletToggle(lines, 2),
      {
        line: 2,
        direction: "to-pomodoro",
        sourceLineText,
        lineText: "- [ ] ()",
        cursorCh: 7,
      },
      JSON.stringify(sourceLineText),
    );
  }
});

test("Pomodoro bullet toggle rejects non-empty or out-of-section bullets", () => {
  for (const sourceLineText of [
    "\t- [[sase#^read-sase-beads]]",
    "\t- [ ] ",
    "- ",
  ]) {
    assert.equal(
      helpers.getPomodoroBulletToggle(
        ["## Pomodoros", sourceLineText, "## Notes"],
        1,
      ),
      null,
      JSON.stringify(sourceLineText),
    );
  }

  assert.equal(
    helpers.getPomodoroBulletToggle(
      ["## Pomodoros", "- [x] Focus", "## Notes", "\t- "],
      3,
    ),
    null,
  );
});

test("Pomodoro bullet toggle reverses only empty open childless placeholders", () => {
  for (const sourceLineText of ["- [ ] ()", "- [ ] ( )"]) {
    assert.deepEqual(
      helpers.getPomodoroBulletToggle(
        ["## Pomodoros", sourceLineText, "## Notes"],
        1,
      ),
      {
        line: 1,
        direction: "to-bullet",
        sourceLineText,
        lineText: "\t- ",
        cursorCh: 3,
      },
      sourceLineText,
    );
  }

  for (const sourceLineText of [
    "- [ ] (**0630-0645** [t:: 15m])",
    "- [x] ()",
    "- [/] ()",
    "- [-] ()",
    "- [ ] () ^blockid",
    "- [ ] () 🍅 [[x#^y]]",
  ]) {
    assert.equal(
      helpers.getPomodoroBulletToggle(
        ["## Pomodoros", sourceLineText, "## Notes"],
        1,
      ),
      null,
      sourceLineText,
    );
  }

  assert.equal(
    helpers.getPomodoroBulletToggle(
      ["## Pomodoros", "- [ ] ()", "\t- child", "## Notes"],
      1,
    ),
    null,
  );
  assert.equal(
    helpers.getPomodoroBulletToggle(
      ["## Pomodoros", "## Notes", "- [ ] ()"],
      2,
    ),
    null,
  );
});

test("Pomodoro bullet toggle reverses named empty open childless placeholders", () => {
  assert.deepEqual(
    helpers.getPomodoroBulletToggle(
      ["## Pomodoros", "- [ ] () — RELEASE", "## Notes"],
      1,
    ),
    {
      line: 1,
      direction: "to-bullet",
      sourceLineText: "- [ ] () — RELEASE",
      lineText: "\t- ",
      cursorCh: 3,
    },
  );
});

test("Pomodoro bullet toggle round trips and normalizes child indentation", () => {
  for (const [sourceLineText, normalizedLineText] of [
    ["\t- ", "\t- "],
    ["  - ", "\t- "],
  ]) {
    const lines = ["## Pomodoros", sourceLineText, "## Notes"];
    const forward = helpers.getPomodoroBulletToggle(lines, 1);
    assert.ok(forward);
    lines[1] = forward.lineText;

    const reverse = helpers.getPomodoroBulletToggle(lines, 1);
    assert.ok(reverse);
    assert.equal(reverse.lineText, normalizedLineText);
  }
});

test("Pomodoro bullet toggle changes only the eligible line in a realistic daily shape", () => {
  const lines = [
    "## Pomodoros",
    "- [x] (**0630-0645** [t:: 15m])",
    "\t- ~~[[Tasks#^done|Done]]~~",
    "- [ ] ()",
    "\t- [[Tasks#^open|Open]]",
    "- [ ] ()",
    "\t- ",
    "## Notes",
  ];
  const original = [...lines];

  assert.equal(helpers.getPomodoroBulletToggle(lines, 1), null);
  assert.equal(helpers.getPomodoroBulletToggle(lines, 3), null);
  assert.equal(helpers.getPomodoroBulletToggle(lines, 5), null);

  const toggle = helpers.getPomodoroBulletToggle(lines, 6);
  assert.ok(toggle);
  lines[toggle.line] = toggle.lineText;
  assert.equal(lines[6], "- [ ] ()");
  for (let line = 0; line < lines.length; line += 1) {
    if (line !== 6) {
      assert.equal(lines[line], original[line], `line ${line}`);
    }
  }
});

test("Pomodoro toggle key gate does not shadow bare Option bracket cycling", () => {
  const ctrlAltRight = {
    code: "BracketRight",
    ctrlKey: true,
    altKey: true,
    shiftKey: false,
    metaKey: false,
  };
  assert.equal(helpers.getPomodoroBulletToggleKeydown(ctrlAltRight), true);
  for (const event of [
    { ...ctrlAltRight, ctrlKey: false },
    { ...ctrlAltRight, altKey: false },
    { ...ctrlAltRight, shiftKey: true },
    { ...ctrlAltRight, metaKey: true },
    { ...ctrlAltRight, code: "BracketLeft" },
  ]) {
    assert.equal(helpers.getPomodoroBulletToggleKeydown(event), false);
  }

  assert.equal(
    helpers.getOptionBracketTaskCycleDirection({
      ...ctrlAltRight,
      ctrlKey: false,
    }),
    1,
  );
  assert.equal(
    helpers.getOptionBracketTaskCycleDirection({
      ...ctrlAltRight,
      ctrlKey: false,
      code: "BracketLeft",
    }),
    -1,
  );
  assert.equal(helpers.getOptionBracketTaskCycleDirection(ctrlAltRight), null);
});

test("Pomodoro toggle command is daily-only and places the cursor for both directions", () => {
  const source = ["## Pomodoros", "- [x] Earlier", "\t- "].join("\n");
  const editor = createTextEditor(source, { line: 2, ch: 0 });
  const dailyView = Object.assign(new MarkdownView(), {
    editor,
    file: { path: "2026/20260727.md" },
  });
  const plugin = new TaskStatusCyclerPlugin();
  plugin.app = {
    workspace: { getActiveFile: () => dailyView.file },
  };

  assert.equal(
    plugin.handlePomodoroBulletToggleCommand(true, editor, dailyView),
    true,
  );
  assert.equal(
    plugin.handlePomodoroBulletToggleCommand(false, editor, dailyView),
    true,
  );
  assert.equal(editor.getLine(2), "- [ ] ()");
  assert.deepEqual(editor.getCursor(), { line: 2, ch: 7 });

  assert.equal(
    plugin.handlePomodoroBulletToggleCommand(false, editor, dailyView),
    true,
  );
  assert.equal(editor.getLine(2), "\t- ");
  assert.deepEqual(editor.getCursor(), { line: 2, ch: 3 });

  const nonDailyEditor = createTextEditor(source, { line: 2, ch: 0 });
  const nonDailyView = Object.assign(new MarkdownView(), {
    editor: nonDailyEditor,
    file: { path: "projects/notes.md" },
  });
  assert.equal(
    plugin.handlePomodoroBulletToggleCommand(
      false,
      nonDailyEditor,
      nonDailyView,
    ),
    false,
  );
  assert.equal(nonDailyEditor.getValue(), source);
});

test("Pomodoro Vim fallback consumes eligible keydowns once and lets others fall through", () => {
  const source = ["## Pomodoros", "- [x] Earlier", "\t- "].join("\n");
  const editor = createTextEditor(source, { line: 2, ch: 0 });
  const view = Object.assign(new MarkdownView(), {
    editor,
    file: { path: "2026/20260727.md" },
  });
  const plugin = new TaskStatusCyclerPlugin();
  plugin.app = {
    workspace: { getActiveFile: () => view.file },
  };
  plugin.handledPomodoroBulletToggleEvents = new WeakSet();
  plugin.getFocusedMarkdownEditorView = () => view;
  plugin.resolveNormalModeVimCm = () => ({});

  const calls = { prevent: 0, stop: 0, immediate: 0 };
  const event = {
    preventDefault: () => { calls.prevent += 1; },
    stopPropagation: () => { calls.stop += 1; },
    stopImmediatePropagation: () => { calls.immediate += 1; },
  };
  assert.equal(plugin.dispatchPomodoroBulletToggleEvent(event), true);
  assert.equal(editor.getLine(2), "- [ ] ()");
  assert.deepEqual(calls, { prevent: 1, stop: 1, immediate: 1 });
  assert.equal(plugin.dispatchPomodoroBulletToggleEvent(event), false);
  assert.deepEqual(calls, { prevent: 1, stop: 1, immediate: 1 });

  editor.setCursor({ line: 1, ch: 0 });
  const ineligibleEvent = {
    preventDefault: () => { calls.prevent += 1; },
    stopPropagation: () => { calls.stop += 1; },
  };
  assert.equal(
    plugin.dispatchPomodoroBulletToggleEvent(ineligibleEvent),
    false,
  );
  assert.deepEqual(calls, { prevent: 1, stop: 1, immediate: 1 });
});

test("Vim Ctrl+Enter dispatches task transitions and restores a reopened identity", async () => {
  const originalWindow = global.window;
  const actions = new Map();
  const mappings = [];
  const vim = {
    defineAction(name, handler) {
      actions.set(name, handler);
    },
    mapCommand(key, type, name, args, options) {
      mappings.push({ key, type, name, args, options });
    },
  };
  global.window = { CodeMirrorAdapter: { Vim: vim } };

  try {
    let lineText = "- [/] #task Complete the regression fix";
    const editor = {
      getCursor: () => ({ line: 0, ch: 6 }),
      getLine: () => lineText,
      replaceRange: () => assert.fail("Tasks command should handle the write"),
    };
    const view = Object.assign(new MarkdownView(), {
      editor,
      file: { path: "Tasks.md" },
    });
    const doneCommand = "obsidian-tasks-plugin:set-status-symbol-to-x";
    const todoCommand = "obsidian-tasks-plugin:set-status-symbol-to-space";
    const executedCommands = [];
    let restored = null;
    const plugin = new TaskStatusCyclerPlugin();
    plugin.restoreReopenedTaskReferences = async (identities) => {
      restored = identities;
      return { restored: identities.length, failures: [] };
    };
    plugin.app = {
      workspace: {
        getActiveViewOfType: (ViewType) => {
          assert.equal(ViewType, MarkdownView);
          return view;
        },
        getActiveFile: () => view.file,
      },
      commands: {
        commands: { [doneCommand]: {}, [todoCommand]: {} },
        executeCommandById: (commandId) => {
          executedCommands.push(commandId);
          return true;
        },
      },
    };

    assert.equal(plugin.registerVimMappings(), true);
    for (const key of ["<C-CR>", "<C-Enter>"]) {
      assert.ok(
        mappings.some(
          (mapping) =>
            mapping.key === key &&
            mapping.type === "action" &&
            mapping.name === "taskStatusCyclerToggleTaskOpenDone" &&
            mapping.options.context === "normal",
        ),
        `${key} should map to the direct open/done action in normal mode`,
      );
    }

    actions.get("taskStatusCyclerToggleTaskOpenDone")({});
    await flushAsyncActions();
    lineText = "- [*] #task Preserve the existing Next behavior";
    actions.get("taskStatusCyclerToggleTaskOpenDone")({});
    await flushAsyncActions();
    lineText = "- [x] #task Reopen through the Tasks command ^reopen";
    actions.get("taskStatusCyclerToggleTaskOpenDone")({});
    await flushAsyncActions();
    assert.deepEqual(executedCommands, [
      doneCommand,
      doneCommand,
      todoCommand,
    ]);
    assert.deepEqual(restored, [{ path: "Tasks.md", blockId: "reopen" }]);
  } finally {
    if (originalWindow === undefined) {
      delete global.window;
    } else {
      global.window = originalWindow;
    }
  }
});

test("Ctrl+Enter on a task line wrapping an embedded transclusion closes the source task and recovers its dependents", async () => {
  const blockers = "- [ ] #task ![[Source#^target]] [created:: 2026-08-07]";
  const daily = "## Pomodoros\n- [ ] Focus\n\t- ![[Source#^target]]";
  const harness = createInMemoryObsidianApp({
    "Blockers.md": blockers,
    "Source.md": "- [/] #task Source task [id:: target] ^target",
    "Daily.md": daily,
    "Dependent.md": "- [?] #task Dependent [dependsOn:: target] ^dependent",
  });
  harness.app.commands = { commands: {}, executeCommandById: () => false };
  const editor = createTextEditor(blockers, { line: 0, ch: 4 });
  const plugin = new TaskStatusCyclerPlugin();
  plugin.getCompletionDateString = () => "2026-08-07";
  attachActiveMarkdownView(plugin, harness, editor, "Blockers.md");
  const action = registerTaskToggleVimAction(plugin);

  action({});
  await flushAsyncActions();
  await plugin.referenceMutationQueue;

  assert.match(editor.getValue(), /^- \[x\] #task !\[\[Source#\^target\]\] \[created:: 2026-08-07\]/);
  assert.match(
    harness.getSource("Source.md"),
    /^- \[x\] #task Source task \[id:: target\]\s+\[completion:: 2026-08-07\]\s+\^target/,
  );
  assert.match(harness.getSource("Daily.md"), /\t- ~~\[\[Source#\^target\]\]~~/);
  assert.match(harness.getSource("Dependent.md"), /^- \[ \] #task Dependent/m);
});

test("Ctrl+Enter reopen restores both the local line and the transcluded source, un-retiring references", async () => {
  const blockers =
    "- [x] #task ![[Source#^target]] [created:: 2026-08-07]  [completion:: 2026-08-07]";
  const daily = "## Pomodoros\n- [ ] Focus\n\t- ~~[[Source#^target]]~~";
  const harness = createInMemoryObsidianApp({
    "Blockers.md": blockers,
    "Source.md":
      "- [x] #task Source task [id:: target]  [completion:: 2026-08-07] ^target",
    "Daily.md": daily,
  });
  harness.app.commands = { commands: {}, executeCommandById: () => false };
  const editor = createTextEditor(blockers, { line: 0, ch: 4 });
  const plugin = new TaskStatusCyclerPlugin();
  attachActiveMarkdownView(plugin, harness, editor, "Blockers.md");
  const action = registerTaskToggleVimAction(plugin);

  action({});
  await flushAsyncActions();
  await plugin.referenceMutationQueue;

  assert.match(editor.getValue(), /^- \[ \] #task !\[\[Source#\^target\]\] \[created:: 2026-08-07\]/);
  assert.doesNotMatch(editor.getValue(), /completion::/);
  assert.match(harness.getSource("Source.md"), /^- \[ \] #task Source task \[id:: target\] \^target/);
  // Pomodoro-descendant restoration deliberately un-strikes to a plain link
  // rather than re-embedding it, matching the existing carry-forward convention.
  assert.match(harness.getSource("Daily.md"), /\t- \[\[Source#\^target\]\]/);
});

test("Ctrl+Enter reopening the local line over an already-open target does not accidentally close it", async () => {
  const blockers =
    "- [x] #task ![[Source#^target]] [created:: 2026-08-07]  [completion:: 2026-08-07]";
  const harness = createInMemoryObsidianApp({
    "Blockers.md": blockers,
    "Source.md": "- [ ] #task Source task [id:: target] ^target",
  });
  harness.app.commands = { commands: {}, executeCommandById: () => false };
  const editor = createTextEditor(blockers, { line: 0, ch: 4 });
  const plugin = new TaskStatusCyclerPlugin();
  attachActiveMarkdownView(plugin, harness, editor, "Blockers.md");
  const action = registerTaskToggleVimAction(plugin);
  const sourceBefore = harness.getSource("Source.md");

  action({});
  await flushAsyncActions();
  await plugin.referenceMutationQueue;

  assert.match(editor.getValue(), /^- \[ \] #task !\[\[Source#\^target\]\]/);
  assert.equal(harness.getSource("Source.md"), sourceBefore);
});

test("Ctrl+Enter closing the local line over an already-closed target does not write it a second time", async () => {
  const blockers = "- [ ] #task ![[Source#^target]] [created:: 2026-08-07]";
  const harness = createInMemoryObsidianApp({
    "Blockers.md": blockers,
    "Source.md":
      "- [x] #task Source task [id:: target]  [completion:: 2026-08-07] ^target",
  });
  harness.app.commands = { commands: {}, executeCommandById: () => false };
  const editor = createTextEditor(blockers, { line: 0, ch: 4 });
  const plugin = new TaskStatusCyclerPlugin();
  attachActiveMarkdownView(plugin, harness, editor, "Blockers.md");
  const action = registerTaskToggleVimAction(plugin);
  const sourceBefore = harness.getSource("Source.md");
  let finalizeCalls = 0;
  plugin.finalizeClosedTasks = async () => {
    finalizeCalls += 1;
    return { reopened: 0, retired: 0, recoveryFailures: [], retirementFailures: [] };
  };

  action({});
  await flushAsyncActions();
  await plugin.referenceMutationQueue;

  assert.match(editor.getValue(), /^- \[x\] #task !\[\[Source#\^target\]\]/);
  assert.equal(harness.getSource("Source.md"), sourceBefore);
  assert.equal(finalizeCalls, 0);
});

test("Ctrl+Enter hands off a claimed walk landing before Pomodoro handling", async () => {
  const source = "## Pomodoros\n- [ ] Focus\n\t- [ ] #task #gtd #pre Check weather";
  const harness = createInMemoryObsidianApp({ "Daily.md": source });
  const editor = createTextEditor(source, { line: 2, ch: 4 });
  const plugin = new TaskStatusCyclerPlugin();
  attachActiveMarkdownView(plugin, harness, editor, "Daily.md");
  let calls = 0;
  let receivedEditor = null;
  plugin.app.plugins = {
    plugins: {
      "bob-navigation-hotkeys": {
        api: {
          version: 2,
          claimReviewWalkCompletion(candidate) {
            calls += 1;
            receivedEditor = candidate;
            return Promise.resolve({ ok: true });
          },
        },
      },
    },
  };
  const tasks = installTasksCloseCommand(plugin, editor);
  const action = registerTaskToggleVimAction(plugin);

  action({});
  await flushAsyncActions();

  assert.equal(calls, 1);
  assert.equal(receivedEditor, editor);
  assert.equal(editor.getValue(), source);
  assert.deepEqual(tasks.executed, []);
});

test("Ctrl+Enter falls through unchanged when nav declines, is old, missing, or throws", async () => {
  const cases = [
    { name: "no plugin", api: null },
    { name: "api v1", api: { version: 1, claimReviewWalkCompletion: () => Promise.resolve() } },
    { name: "missing version", api: { claimReviewWalkCompletion: () => Promise.resolve() } },
    { name: "no member", api: { version: 2 } },
    { name: "non-promise decline", api: { version: 2, claimReviewWalkCompletion: () => null } },
    { name: "throw", api: { version: 2, claimReviewWalkCompletion() { throw new Error("no claim"); } } },
  ];

  let baseline = null;
  for (const item of cases) {
    const source = "- [ ] #task Example";
    const harness = createInMemoryObsidianApp({ "Daily.md": source });
    const editor = createTextEditor(source, { line: 0, ch: 4 });
    const plugin = new TaskStatusCyclerPlugin();
    attachActiveMarkdownView(plugin, harness, editor, "Daily.md");
    plugin.app.plugins = {
      plugins: item.api
        ? { "bob-navigation-hotkeys": { api: item.api } }
        : {},
    };
    const tasks = installTasksCloseCommand(plugin, editor);
    const action = registerTaskToggleVimAction(plugin);

    action({});
    await flushAsyncActions();

    const result = { text: editor.getValue(), commands: tasks.executed };
    if (baseline === null) baseline = result;
    assert.deepEqual(result, baseline, item.name);
    assert.match(result.text, /^- \[x\] #task Example/);
    assert.deepEqual(result.commands, [tasks.doneCommand]);
  }
});

test("Ctrl+Enter consumes a rejected nav claim without an unhandled rejection", async () => {
  const source = "- [ ] #task Example";
  const harness = createInMemoryObsidianApp({ "Daily.md": source });
  const editor = createTextEditor(source, { line: 0, ch: 4 });
  const plugin = new TaskStatusCyclerPlugin();
  attachActiveMarkdownView(plugin, harness, editor, "Daily.md");
  plugin.app.plugins = {
    plugins: {
      "bob-navigation-hotkeys": {
        api: {
          version: 2,
          claimReviewWalkCompletion: () => Promise.reject(new Error("claim failed")),
        },
      },
    },
  };
  const tasks = installTasksCloseCommand(plugin, editor);
  const action = registerTaskToggleVimAction(plugin);

  action({});
  await flushAsyncActions();

  assert.equal(editor.getValue(), source);
  assert.deepEqual(tasks.executed, []);
});

test("Ctrl+Enter on an unresolvable embedded transclusion still closes the local line without error", async () => {
  const blockers = "- [ ] #task ![[Missing#^nope]] [created:: 2026-08-07]";
  const harness = createInMemoryObsidianApp({ "Blockers.md": blockers });
  harness.app.commands = { commands: {}, executeCommandById: () => false };
  const editor = createTextEditor(blockers, { line: 0, ch: 4 });
  const plugin = new TaskStatusCyclerPlugin();
  attachActiveMarkdownView(plugin, harness, editor, "Blockers.md");
  const action = registerTaskToggleVimAction(plugin);

  action({});
  await flushAsyncActions();
  await plugin.referenceMutationQueue;

  assert.match(editor.getValue(), /^- \[x\] #task !\[\[Missing#\^nope\]\]/);
});

test("Ctrl+Enter on a task line with two embeds and the cursor outside both toggles only the local line", async () => {
  const blockers = "- [ ] #task ![[A#^a]] and ![[B#^b]] [created:: 2026-08-07]";
  const harness = createInMemoryObsidianApp({
    "Blockers.md": blockers,
    "A.md": "- [ ] #task A ^a",
    "B.md": "- [ ] #task B ^b",
  });
  harness.app.commands = { commands: {}, executeCommandById: () => false };
  const editor = createTextEditor(blockers, { line: 0, ch: 0 });
  const plugin = new TaskStatusCyclerPlugin();
  attachActiveMarkdownView(plugin, harness, editor, "Blockers.md");
  const action = registerTaskToggleVimAction(plugin);
  const aBefore = harness.getSource("A.md");
  const bBefore = harness.getSource("B.md");

  action({});
  await flushAsyncActions();
  await plugin.referenceMutationQueue;

  assert.match(editor.getValue(), /^- \[x\] #task !\[\[A#\^a\]\] and !\[\[B#\^b\]\]/);
  assert.equal(harness.getSource("A.md"), aBefore);
  assert.equal(harness.getSource("B.md"), bBefore);
});

test("Ctrl+Enter on a task line inside a fenced code block does not propagate to its embedded transclusion", async () => {
  const blockers = [
    "```md",
    "- [ ] #task ![[Source#^target]] [created:: 2026-08-07]",
    "```",
  ].join("\n");
  const harness = createInMemoryObsidianApp({
    "Blockers.md": blockers,
    "Source.md": "- [ ] #task Source task [id:: target] ^target",
  });
  harness.app.commands = { commands: {}, executeCommandById: () => false };
  const editor = createTextEditor(blockers, { line: 1, ch: 4 });
  const plugin = new TaskStatusCyclerPlugin();
  attachActiveMarkdownView(plugin, harness, editor, "Blockers.md");
  const action = registerTaskToggleVimAction(plugin);
  const sourceBefore = harness.getSource("Source.md");

  action({});
  await flushAsyncActions();
  await plugin.referenceMutationQueue;

  assert.equal(harness.getSource("Source.md"), sourceBefore);
});

function installReviewWalkV3(plugin, { origin = { seq: 7 }, onContinue, reviewWalkVersion = 1 } = {}) {
  const calls = { capture: 0, continued: [] };
  let captureEditor = null;
  plugin.app.plugins = {
    plugins: {
      "bob-navigation-hotkeys": {
        api: {
          version: 3,
          claimReviewWalkCompletion: () => null,
          reviewWalk: {
            version: reviewWalkVersion,
            capture(candidate) {
              calls.capture += 1;
              captureEditor = candidate;
              return origin;
            },
            continue(captured, outcome) {
              calls.continued.push({ origin: captured, outcome });
              if (onContinue) {
                return onContinue(captured, outcome);
              }
              return Promise.resolve({ ok: true, advanced: false });
            },
          },
        },
      },
    },
  };
  return {
    calls,
    captureEditor: () => captureEditor,
  };
}

async function settleWalkChains(plugin) {
  await flushAsyncActions();
  await plugin.referenceMutationQueue;
  await new Promise((resolve) => setTimeout(resolve, 10));
  await flushAsyncActions();
}

test("getReviewWalkApi only accepts nav api v3 with a well-formed reviewWalk and never throws", () => {
  const plugin = new TaskStatusCyclerPlugin();
  const reviewWalk = {
    version: 1,
    capture: () => null,
    continue: () => Promise.resolve({ ok: false }),
  };
  const valid = { version: 3, reviewWalk };

  const cases = [
    { name: "no app", app: null, expected: null },
    { name: "no plugins", app: {}, expected: null },
    { name: "no nav plugin", app: { plugins: { plugins: {} } }, expected: null },
    {
      name: "null api",
      app: { plugins: { plugins: { "bob-navigation-hotkeys": {} } } },
      expected: null,
    },
    {
      name: "api v2",
      app: {
        plugins: {
          plugins: { "bob-navigation-hotkeys": { api: { version: 2, reviewWalk } } },
        },
      },
      expected: null,
    },
    {
      name: "missing version",
      app: {
        plugins: {
          plugins: { "bob-navigation-hotkeys": { api: { reviewWalk } } },
        },
      },
      expected: null,
    },
    {
      name: "missing reviewWalk",
      app: {
        plugins: {
          plugins: { "bob-navigation-hotkeys": { api: { version: 3 } } },
        },
      },
      expected: null,
    },
    {
      name: "reviewWalk version 0",
      app: {
        plugins: {
          plugins: {
            "bob-navigation-hotkeys": {
              api: { version: 3, reviewWalk: { ...reviewWalk, version: 0 } },
            },
          },
        },
      },
      expected: null,
    },
    {
      name: "missing capture",
      app: {
        plugins: {
          plugins: {
            "bob-navigation-hotkeys": {
              api: {
                version: 3,
                reviewWalk: { version: 1, continue: reviewWalk.continue },
              },
            },
          },
        },
      },
      expected: null,
    },
    {
      name: "missing continue",
      app: {
        plugins: {
          plugins: {
            "bob-navigation-hotkeys": {
              api: {
                version: 3,
                reviewWalk: { version: 1, capture: reviewWalk.capture },
              },
            },
          },
        },
      },
      expected: null,
    },
  ];

  for (const item of cases) {
    plugin.app = item.app;
    assert.equal(plugin.getReviewWalkApi(), item.expected, item.name);
  }

  plugin.app = {
    plugins: { plugins: { "bob-navigation-hotkeys": { api: valid } } },
  };
  assert.equal(plugin.getReviewWalkApi(), valid.reviewWalk);

  plugin.app = {
    plugins: {
      plugins: {
        "bob-navigation-hotkeys": {
          get api() {
            throw new Error("unavailable");
          },
        },
      },
    },
  };
  assert.equal(plugin.getReviewWalkApi(), null);
});

test("Ctrl+Enter close continues the walk with complete after finalize ran", async () => {
  const source = "- [ ] #task Ship the walk ^ship";
  const harness = createInMemoryObsidianApp({ "Daily.md": source });
  const editor = createTextEditor(source, { line: 0, ch: 4 });
  const plugin = new TaskStatusCyclerPlugin();
  attachActiveMarkdownView(plugin, harness, editor, "Daily.md");
  const tasks = installTasksCloseCommand(plugin, editor);
  const origin = { seq: 7 };
  const order = [];
  const walk = installReviewWalkV3(plugin, {
    origin,
    onContinue(captured, outcome) {
      assert.equal(captured, origin);
      assert.deepEqual(outcome, { kind: "complete" });
      assert.deepEqual(order, ["finalize"]);
      order.push("continue");
      return Promise.resolve({ ok: true, advanced: true });
    },
  });
  const realFinalize = plugin.finalizeClosedTasks.bind(plugin);
  plugin.finalizeClosedTasks = async (...args) => {
    order.push("finalize");
    return realFinalize(...args);
  };
  const action = registerTaskToggleVimAction(plugin);

  action({});
  await settleWalkChains(plugin);

  assert.match(editor.getValue(), /^- \[x\] #task Ship the walk \^ship/);
  assert.deepEqual(tasks.executed, [tasks.doneCommand]);
  assert.equal(walk.captureEditor(), editor);
  assert.deepEqual(order, ["finalize", "continue"]);
  assert.equal(walk.calls.continued.length, 1);
});

test("Ctrl+Enter walk returns a pinned successor as follow after finalize", async () => {
  const source = "- [ ] #task Ship the walk ^ship";
  const harness = createInMemoryObsidianApp({ "Daily.md": source });
  const editor = createTextEditor(source, { line: 0, ch: 4 });
  const plugin = new TaskStatusCyclerPlugin();
  attachActiveMarkdownView(plugin, harness, editor, "Daily.md");
  installTasksCloseCommand(plugin, editor);
  const target = { key: "Tasks.md#^next", path: "Tasks.md", blockId: "next", label: "Next task" };
  const origin = { seq: 8 };
  const walk = installReviewWalkV3(plugin, {
    origin,
    reviewWalkVersion: 2,
    onContinue(captured, outcome) {
      assert.equal(captured, origin);
      assert.deepEqual(outcome, {
        kind: "complete",
        notice: "Recovery notice",
        follow: target,
      });
      return Promise.resolve({ ok: true, advanced: false, parked: true, landed: true });
    },
  });
  plugin.finalizeClosedTasks = async (_identities, context) => {
    assert.equal(context.successorJumpTarget, "return");
    context.successorJumpBox.jump = target;
    return { successorNotice: "Recovery notice" };
  };
  const action = registerTaskToggleVimAction(plugin);

  action({});
  await settleWalkChains(plugin);

  assert.match(editor.getValue(), /^- \[x\] #task Ship the walk \^ship/);
  assert.equal(walk.calls.continued.length, 1);
});

test("Ctrl+Enter close continues only after transclusion propagation landed", async () => {
  const blockers = "- [ ] #task ![[Source#^target]] [created:: 2026-08-07]";
  const harness = createInMemoryObsidianApp({
    "Blockers.md": blockers,
    "Source.md": "- [ ] #task Source task [id:: target] ^target",
  });
  harness.app.commands = { commands: {}, executeCommandById: () => false };
  const editor = createTextEditor(blockers, { line: 0, ch: 4 });
  const plugin = new TaskStatusCyclerPlugin();
  attachActiveMarkdownView(plugin, harness, editor, "Blockers.md");
  const origin = { seq: 3 };
  const seen = [];
  const walk = installReviewWalkV3(plugin, {
    origin,
    onContinue(captured, outcome) {
      seen.push({
        source: harness.getSource("Source.md"),
        outcome,
      });
      assert.equal(captured, origin);
      return Promise.resolve({ ok: true, advanced: true });
    },
  });
  const realFinalize = plugin.finalizeClosedTasks.bind(plugin);
  plugin.finalizeClosedTasks = async (...args) => {
    seen.push({ finalized: true });
    return realFinalize(...args);
  };
  const action = registerTaskToggleVimAction(plugin);

  action({});
  await settleWalkChains(plugin);

  assert.match(editor.getValue(), /^- \[x\] #task !\[\[Source#\^target\]\]/);
  assert.match(
    harness.getSource("Source.md"),
    /^- \[x\] #task Source task \[id:: target\]/,
  );
  const continued = seen.filter((entry) => entry.outcome);
  const finalized = seen.filter((entry) => entry.finalized);
  assert.equal(continued.length, 1);
  assert.equal(finalized.length, 1);
  assert.ok(seen.indexOf(finalized[0]) < seen.indexOf(continued[0]));
  assert.deepEqual(continued[0].outcome, { kind: "complete" });
  assert.match(continued[0].source, /^- \[x\] #task Source task \[id:: target\]/);
  assert.equal(walk.calls.capture, 1);
  assert.equal(walk.calls.continued.length, 1);
});

test("Ctrl+Enter reopen settles the walk with null", async () => {
  const source = "- [x] #task Reopen me ^rlink";
  const harness = createInMemoryObsidianApp({ "Daily.md": source });
  harness.app.commands = { commands: {}, executeCommandById: () => false };
  const editor = createTextEditor(source, { line: 0, ch: 4 });
  const plugin = new TaskStatusCyclerPlugin();
  attachActiveMarkdownView(plugin, harness, editor, "Daily.md");
  const origin = { seq: 11 };
  const walk = installReviewWalkV3(plugin, { origin });
  const action = registerTaskToggleVimAction(plugin);

  action({});
  await settleWalkChains(plugin);

  assert.match(editor.getValue(), /^- \[ \] #task Reopen me/);
  assert.equal(walk.calls.continued.length, 1);
  assert.equal(walk.calls.continued[0].origin, origin);
  assert.equal(walk.calls.continued[0].outcome, null);
});

test("Ctrl+Enter swallows the key with no write while the walk is busy", async () => {
  const source = "- [ ] #task Stay put";
  const harness = createInMemoryObsidianApp({ "Daily.md": source });
  const editor = createTextEditor(source, { line: 0, ch: 4 });
  const plugin = new TaskStatusCyclerPlugin();
  attachActiveMarkdownView(plugin, harness, editor, "Daily.md");
  const tasks = installTasksCloseCommand(plugin, editor);
  const walk = installReviewWalkV3(plugin, { origin: { busy: true } });
  const action = registerTaskToggleVimAction(plugin);

  action({});
  await settleWalkChains(plugin);

  assert.equal(editor.getValue(), source);
  assert.deepEqual(tasks.executed, []);
  assert.equal(walk.calls.continued.length, 0);
});

test("Ctrl+Enter with a null capture behaves exactly like today", async () => {
  const source = "- [ ] #task Plain close";
  const harness = createInMemoryObsidianApp({ "Daily.md": source });
  const editor = createTextEditor(source, { line: 0, ch: 4 });
  const plugin = new TaskStatusCyclerPlugin();
  attachActiveMarkdownView(plugin, harness, editor, "Daily.md");
  const tasks = installTasksCloseCommand(plugin, editor);
  const walk = installReviewWalkV3(plugin, { origin: null });
  const action = registerTaskToggleVimAction(plugin);

  action({});
  await settleWalkChains(plugin);

  assert.match(editor.getValue(), /^- \[x\] #task Plain close/);
  assert.deepEqual(tasks.executed, [tasks.doneCommand]);
  assert.equal(walk.calls.capture, 1);
  assert.equal(walk.calls.continued.length, 0);
});

test("Ctrl+Enter with nav v2 or no nav keeps today's behavior", async () => {
  const setups = [
    { name: "no nav plugin", plugins: {} },
    {
      name: "nav v2",
      plugins: {
        "bob-navigation-hotkeys": {
          api: { version: 2, claimReviewWalkCompletion: () => null },
        },
      },
    },
  ];

  for (const setup of setups) {
    const source = "- [ ] #task Legacy close";
    const harness = createInMemoryObsidianApp({ "Daily.md": source });
    const editor = createTextEditor(source, { line: 0, ch: 4 });
    const plugin = new TaskStatusCyclerPlugin();
    attachActiveMarkdownView(plugin, harness, editor, "Daily.md");
    const tasks = installTasksCloseCommand(plugin, editor);
    plugin.app.plugins = { plugins: setup.plugins };
    assert.equal(plugin.getReviewWalkApi(), null, setup.name);
    const action = registerTaskToggleVimAction(plugin);

    action({});
    await settleWalkChains(plugin);

    assert.match(editor.getValue(), /^- \[x\] #task Legacy close/, setup.name);
    assert.deepEqual(tasks.executed, [tasks.doneCommand], setup.name);
  }
});

test("Ctrl+Enter lets the checklist claim win before capturing", async () => {
  const source = "## Pomodoros\n- [ ] Focus\n\t- [ ] #task #gtd #pre Check weather";
  const harness = createInMemoryObsidianApp({ "Daily.md": source });
  const editor = createTextEditor(source, { line: 2, ch: 4 });
  const plugin = new TaskStatusCyclerPlugin();
  attachActiveMarkdownView(plugin, harness, editor, "Daily.md");
  const tasks = installTasksCloseCommand(plugin, editor);
  let claimCalls = 0;
  let captureCalls = 0;
  plugin.app.plugins = {
    plugins: {
      "bob-navigation-hotkeys": {
        api: {
          version: 3,
          claimReviewWalkCompletion: () => {
            claimCalls += 1;
            return Promise.resolve({ ok: true });
          },
          reviewWalk: {
            version: 1,
            capture: () => {
              captureCalls += 1;
              return { seq: 1 };
            },
            continue: () => {
              assert.fail("claimed keys must never continue the walk");
              return Promise.resolve({ ok: false });
            },
          },
        },
      },
    },
  };
  const action = registerTaskToggleVimAction(plugin);

  action({});
  await flushAsyncActions();

  assert.equal(claimCalls, 1);
  assert.equal(captureCalls, 0);
  assert.equal(editor.getValue(), source);
  assert.deepEqual(tasks.executed, []);
});

test("Ctrl+Enter settles the walk with null when the toggle rejects", async () => {
  const source = "- [ ] #task Broken toggle";
  const harness = createInMemoryObsidianApp({ "Daily.md": source });
  const editor = createTextEditor(source, { line: 0, ch: 4 });
  const plugin = new TaskStatusCyclerPlugin();
  attachActiveMarkdownView(plugin, harness, editor, "Daily.md");
  const origin = { seq: 5 };
  const walk = installReviewWalkV3(plugin, { origin });
  plugin.toggleActiveCheckboxOpenDoneAndPropagate = async () => {
    throw new Error("toggle failed");
  };
  const action = registerTaskToggleVimAction(plugin);

  action({});
  await settleWalkChains(plugin);

  assert.equal(editor.getValue(), source);
  assert.equal(walk.calls.continued.length, 1);
  assert.equal(walk.calls.continued[0].origin, origin);
  assert.equal(walk.calls.continued[0].outcome, null);
});

test("Ctrl+Enter with a transcluded task line still uses the Tasks-plugin command for the local write", async () => {
  const originalWindow = global.window;
  const actions = new Map();
  const vim = {
    defineAction(name, handler) {
      actions.set(name, handler);
    },
    mapCommand() {},
  };
  global.window = { CodeMirrorAdapter: { Vim: vim } };

  try {
    const lineText = "- [ ] #task ![[Source#^target]] [created:: 2026-08-07]";
    const editor = {
      getCursor: () => ({ line: 0, ch: 6 }),
      getLine: () => lineText,
      replaceRange: () => assert.fail("Tasks command should handle the write"),
    };
    const view = Object.assign(new MarkdownView(), {
      editor,
      file: { path: "Blockers.md" },
    });
    const doneCommand = "obsidian-tasks-plugin:set-status-symbol-to-x";
    const executedCommands = [];
    const plugin = new TaskStatusCyclerPlugin();
    const harness = createInMemoryObsidianApp({
      "Blockers.md": lineText,
      "Source.md": "- [ ] #task Source task [id:: target] ^target",
    });
    plugin.app = {
      ...harness.app,
      workspace: {
        getActiveViewOfType: (ViewType) => {
          assert.equal(ViewType, MarkdownView);
          return view;
        },
        getActiveFile: () => view.file,
      },
      commands: {
        commands: { [doneCommand]: {} },
        executeCommandById: (commandId) => {
          executedCommands.push(commandId);
          return true;
        },
      },
    };

    assert.equal(plugin.registerVimMappings(), true);
    actions.get("taskStatusCyclerToggleTaskOpenDone")({});
    await flushAsyncActions();
    await plugin.referenceMutationQueue;

    assert.deepEqual(executedCommands, [doneCommand]);
    assert.match(
      harness.getSource("Source.md"),
      /^- \[x\] #task Source task \[id:: target\]\s+\[completion::/,
    );
  } finally {
    if (originalWindow === undefined) {
      delete global.window;
    } else {
      global.window = originalWindow;
    }
  }
});

test("Ctrl+Enter on an active Snoozed row completes its target and keeps struck history", async () => {
  const dailyPath = helpers.todayDailyPath({ plugins: { plugins: {} } });
  const daily = [
    "## Snoozed",
    "- **1530** [[Tasks#^ship]]",
    "  - keep this note",
    "- ~~**1400** [[Tasks#^ship]]~~ · woke 14:02",
    "",
    "## Pomodoros",
    "- [ ] Current (10:00-10:25)",
  ].join("\n");
  const harness = createInMemoryObsidianApp({
    [dailyPath]: daily,
    "Tasks.md": "- [ ] #task Ship it ^ship",
  });
  const editor = createTextEditor(daily, { line: 1, ch: 18 });
  const plugin = new TaskStatusCyclerPlugin();
  plugin.getCompletionDateString = () => "2026-11-26";
  attachActiveMarkdownView(plugin, harness, editor, dailyPath);
  const action = registerTaskToggleVimAction(plugin);

  action({});
  await flushAsyncActions();
  await plugin.referenceMutationQueue;

  assert.match(harness.getSource("Tasks.md"), /^- \[x\] #task Ship it .*\^ship$/);
  assert.doesNotMatch(editor.getValue(), /- \*\*1530\*\* \[\[Tasks#\^ship\]\]/);
  assert.doesNotMatch(editor.getValue(), /keep this note/);
  assert.match(editor.getValue(), /~~\*\*1400\*\* \[\[Tasks#\^ship\]\]~~ · woke 14:02/);
  assert.match(editor.getValue(), /- \[ \] Current \(10:00-10:25\)/);
});

test("Ctrl+Enter on a task definition removes its active Snoozed row", async () => {
  const dailyPath = helpers.todayDailyPath({ plugins: { plugins: {} } });
  const daily = [
    "## Snoozed",
    "- **1530** [[Tasks#^ship]]",
    "  - keep this note",
    "- ~~**1400** [[Tasks#^ship]]~~ · woke 14:02",
  ].join("\n");
  const task = "- [ ] #task Ship it ^ship";
  const harness = createInMemoryObsidianApp({ [dailyPath]: daily, "Tasks.md": task });
  const editor = createTextEditor(task, { line: 0, ch: 5 });
  const plugin = new TaskStatusCyclerPlugin();
  plugin.getCompletionDateString = () => "2026-11-26";
  attachActiveMarkdownView(plugin, harness, editor, "Tasks.md");
  installTasksCloseCommand(plugin, editor);
  const action = registerTaskToggleVimAction(plugin);

  action({});
  await flushAsyncActions();
  await plugin.referenceMutationQueue;

  assert.match(editor.getValue(), /^- \[x\] #task Ship it .*\^ship$/);
  assert.doesNotMatch(harness.getSource(dailyPath), /- \*\*1530\*\* \[\[Tasks#\^ship\]\]/);
  assert.doesNotMatch(harness.getSource(dailyPath), /keep this note/);
  assert.match(harness.getSource(dailyPath), /~~\*\*1400\*\* \[\[Tasks#\^ship\]\]~~ · woke 14:02/);
});

test("Ctrl+Enter on a Blocked root closes it and writes a completion date", async () => {
  const source = "- [?] #task Brush teeth ^chore";
  const harness = createInMemoryObsidianApp({ "Tasks.md": source });
  harness.app.commands = { commands: {}, executeCommandById: () => false };
  const editor = createTextEditor(source, { line: 0, ch: 4 });
  const plugin = new TaskStatusCyclerPlugin();
  plugin.getCompletionDateString = () => "2026-08-07";
  attachActiveMarkdownView(plugin, harness, editor, "Tasks.md");
  const action = registerTaskToggleVimAction(plugin);

  action({});
  await flushAsyncActions();
  await plugin.referenceMutationQueue;

  assert.equal(
    editor.getLine(0),
    "- [x] #task Brush teeth  [completion:: 2026-08-07] ^chore",
  );
});

test("toggleActiveCheckboxOpenDone still refuses Blocked without blockedRoot", () => {
  const source = "- [?] #task Brush teeth ^chore";
  const editor = createTextEditor(source, { line: 0, ch: 4 });
  const plugin = new TaskStatusCyclerPlugin();
  plugin.app = { commands: { commands: {}, executeCommandById: () => false } };
  assert.equal(plugin.toggleActiveCheckboxOpenDone(editor, plugin.getActiveTaskStatus(editor)), false);
  assert.equal(editor.getLine(0), source);
});

test("Ctrl+Enter on a Blocked root recovers its dependents", async () => {
  const source = [
    "- [?] #task Root [id:: root] ^root",
    "- [?] #task Dependent [dependsOn:: root] ^dependent",
  ].join("\n");
  const harness = createInMemoryObsidianApp({ "Tasks.md": source });
  harness.app.commands = { commands: {}, executeCommandById: () => false };
  const editor = createTextEditor(source, { line: 0, ch: 4 });
  const plugin = new TaskStatusCyclerPlugin();
  plugin.getCompletionDateString = () => "2026-08-07";
  attachActiveMarkdownView(plugin, harness, editor, "Tasks.md");
  const action = registerTaskToggleVimAction(plugin);

  action({});
  await flushAsyncActions();
  await plugin.referenceMutationQueue;

  assert.match(editor.getValue(), /^- \[x\] #task Root \[id:: root\]/m);
  assert.match(editor.getValue(), /^- \[ \] #task Dependent/m);
});

test("Ctrl+Enter on a Blocked root continues the walk with complete", async () => {
  const source = "- [?] #task Ship the walk ^ship";
  const harness = createInMemoryObsidianApp({ "Daily.md": source });
  harness.app.commands = { commands: {}, executeCommandById: () => false };
  const editor = createTextEditor(source, { line: 0, ch: 4 });
  const plugin = new TaskStatusCyclerPlugin();
  plugin.getCompletionDateString = () => "2026-08-07";
  attachActiveMarkdownView(plugin, harness, editor, "Daily.md");
  const origin = { seq: 7 };
  const order = [];
  const walk = installReviewWalkV3(plugin, {
    origin,
    onContinue(captured, outcome) {
      assert.equal(captured, origin);
      assert.deepEqual(outcome, { kind: "complete" });
      assert.deepEqual(order, ["finalize"]);
      order.push("continue");
      return Promise.resolve({ ok: true, advanced: true });
    },
  });
  const realFinalize = plugin.finalizeClosedTasks.bind(plugin);
  plugin.finalizeClosedTasks = async (...args) => {
    order.push("finalize");
    return realFinalize(...args);
  };
  const action = registerTaskToggleVimAction(plugin);

  action({});
  await settleWalkChains(plugin);

  assert.match(editor.getValue(), /^- \[x\] #task Ship the walk/);
  assert.equal(walk.captureEditor(), editor);
  assert.deepEqual(order, ["finalize", "continue"]);
  assert.equal(walk.calls.continued.length, 1);
});

test("Ctrl+Enter on a Blocked root does not retire its Schedule Log", async () => {
  const source = [
    "- [?] #task Ship it [scheduled:: 2026-08-20] ^ship",
    "\t- 🗓️ **SCHEDULE LOG**",
    "\t\t- *2026-08-06 → 2026-08-20* — waiting on the API review",
  ].join("\n");
  const harness = createInMemoryObsidianApp({ "Tasks.md": source });
  harness.app.commands = { commands: {}, executeCommandById: () => false };
  const editor = createTextEditor(source, { line: 0, ch: 4 });
  const plugin = new TaskStatusCyclerPlugin();
  plugin.getCompletionDateString = () => "2026-08-17";
  plugin.getScheduleLogDateString = () => "2026-08-17";
  plugin.getTaskLogStamp = () => "2026-08-17 14:32";
  attachActiveMarkdownView(plugin, harness, editor, "Tasks.md");
  const action = registerTaskToggleVimAction(plugin);

  action({});
  await flushAsyncActions();
  await plugin.referenceMutationQueue;

  const text = editor.getValue();
  assert.match(text, /^- \[x\] #task Ship it \[scheduled:: 2026-08-20\]/m);
  assert.doesNotMatch(text, /unblocked by hand/);
  assert.match(text, /\*2026-08-06 → 2026-08-20\* — waiting on the API review/);
});

test("Ctrl+Enter on a #prj_is_blocked resident closes it without a Project blocked notice", async () => {
  const source = [
    "---",
    'type: "[[project]]"',
    "status: wip",
    "---",
    "- [?] #task #prj Release the project [scheduled:: 2026-08-20] [dependsOn:: jobs__approval] ^prj",
    "- [?] #task Prepare the release #prj_is_blocked ^notes",
  ].join("\n");
  const harness = createInMemoryObsidianApp({ "projects/release.md": source });
  harness.app.commands = { commands: {}, executeCommandById: () => false };
  const editor = createTextEditor(source, { line: 5, ch: 4 });
  const plugin = new TaskStatusCyclerPlugin();
  plugin.getCompletionDateString = () => "2026-08-07";
  plugin.getScheduleLogDateString = () => "2026-08-17";
  attachActiveMarkdownView(plugin, harness, editor, "projects/release.md");
  notices.length = 0;
  const action = registerTaskToggleVimAction(plugin);

  action({});
  await flushAsyncActions();
  await plugin.referenceMutationQueue;

  assert.match(editor.getValue(), /^- \[x\] #task Prepare the release/m);
  assert.match(editor.getValue(), /^- \[\?\] #task #prj Release the project/m);
  assert.equal(notices.some((notice) => notice.includes("Project blocked")), false);
});

test("Ctrl+Enter on a Blocked ^prj recovers project-only residents", async () => {
  const source = [
    "---",
    'type: "[[project]]"',
    "status: wip",
    "---",
    "- [?] #task #prj Launch [scheduled:: 2026-08-20] ^prj",
    "- [?] #task Resident [fresh:: 2026-08-01] #prj_is_blocked ^resident",
    "- [?] #task Own later [scheduled:: 2026-08-21] #prj_is_blocked ^later",
  ].join("\n");
  const harness = createInMemoryObsidianApp({ "projects/launch.md": source });
  harness.app.commands = { commands: {}, executeCommandById: () => false };
  const editor = createTextEditor(source, { line: 4, ch: 4 });
  const plugin = new TaskStatusCyclerPlugin();
  plugin.getCompletionDateString = () => "2026-08-17";
  plugin.getScheduleLogDateString = () => "2026-08-17";
  attachActiveMarkdownView(plugin, harness, editor, "projects/launch.md");
  const action = registerTaskToggleVimAction(plugin);

  action({});
  await flushAsyncActions();
  await plugin.referenceMutationQueue;

  const text = editor.getValue();
  assert.match(text, /^- \[x\] #task #prj Launch \[scheduled:: 2026-08-20\]/m);
  assert.match(text, /^- \[ \] #task Resident \[fresh:: 2026-08-01\].*\^resident$/m);
  assert.doesNotMatch(text.split("\n").find((line) => line.includes("^resident")), /#prj_is_blocked/);
  assert.match(text, /^- \[\?\] #task Own later \[scheduled:: 2026-08-21\].*\^later$/m);
  assert.doesNotMatch(text.split("\n").find((line) => line.includes("^later")), /#prj_is_blocked/);
  assert.doesNotMatch(text, /unblocked by hand/);
});

test("Ctrl+Enter on a Task Link still refuses a Blocked target", async () => {
  const daily = "- [[Tasks#^blocked|Blocked]]";
  const harness = createInMemoryObsidianApp({
    "Daily.md": daily,
    "Tasks.md": "- [?] #task Blocked ^blocked",
  });
  harness.app.commands = { commands: {}, executeCommandById: () => false };
  const editor = createTextEditor(daily, { line: 0, ch: 5 });
  const plugin = new TaskStatusCyclerPlugin();
  attachActiveMarkdownView(plugin, harness, editor, "Daily.md");
  const action = registerTaskToggleVimAction(plugin);

  action({});
  await flushAsyncActions();
  await plugin.referenceMutationQueue;

  assert.equal(editor.getValue(), daily);
  assert.equal(harness.getSource("Tasks.md"), "- [?] #task Blocked ^blocked");
});

test("the explicit Ctrl+Enter row lifecycle asks after Mail and waits for Took, walk, and Gap Note ordering", async () => {
  const source = "- [ ] #task Close [[Mail#^mail]] ^close";
  const harness = createInMemoryObsidianApp({
    "Tasks.md": source,
    "Mail.md": "---\ntype: mail\n---\n",
  });
  const editor = createTextEditor(source, { line: 0, ch: 4 });
  const plugin = new TaskStatusCyclerPlugin();
  const { file, view } = attachActiveMarkdownView(plugin, harness, editor, "Tasks.md");
  const order = [];
  harness.app.metadataCache = {
    getFirstLinkpathDest: (path) => path === "Mail" ? { path: "Mail.md" } : null,
    getFileCache: () => ({ frontmatter: { type: "[[mail]]" } }),
  };
  harness.app.plugins.plugins["bob-navigation-hotkeys"] = {
    api: {
      version: 3,
      mailCloseGuard: {
        version: 1,
        confirm: async () => { order.push("mail"); return { confirmed: true, token: "mail-ok" }; },
      },
    },
  };
  plugin.cyclerBankInfoAtCursor = () => null;
  plugin.getActiveLineTranscludedTaskTarget = () => null;
  plugin.openTookCaptureBeforeClose = async (input) => {
    assert.deepEqual(input.identity, { path: "Tasks.md", block_id: "close" });
    order.push("took-open");
    return {
      status: "accepted", answer: "1", window: "14:50–14:55",
      optionWindow: "1450-1455", identity: input.identity,
      day: "2026-12-17", dayPath: "2026/20261217.md", taskPath: "Tasks.md",
      executable: { path: "/bin/bob", identity: "bob-1" }, vaultPath: "/vault",
    };
  };
  plugin.toggleActiveCheckboxOpenDone = () => { order.push("write"); return true; };
  plugin.closeSettleSnapshotForTaskStatus = () => null;
  plugin.closeOrReopenTranscludedTaskLine = async () => null;
  plugin.finalizeClosedTasks = async (_identities, context) => {
    order.push("successors");
    assert.deepEqual(context.tookRetirementIdentity, { path: "Tasks.md", blockId: "close" });
    assert.equal(context.successorNoticeTarget, "return");
    context.successorNoticeBox.text = "Successor picked";
    context.successorNoticeBox.excludeRefs = ["Tasks.md#^next"];
    context.successorJumpBox.jump = { path: "Next.md", blockId: "next" };
    return { successorNotice: "Successor picked" };
  };
  plugin.settleTookCaptureAfterClose = async () => {
    order.push("took-settle");
    return { status: "recorded", window: "14:50–14:55", gap_note: { offer: { pin: "1450" } } };
  };
  plugin.presentTookCaptureResult = () => order.push("receipt");
  plugin.landSuccessorJump = async () => { order.push("jump"); };
  plugin.openCtrlEnterGapNoteOffer = async (offer) => { assert.deepEqual(offer, { pin: "1450" }); order.push("gap"); };
  plugin.referenceMutationQueue = Promise.resolve();
  const walkOrigin = { id: 1 };
  const walk = {
    continue: async (origin, outcome) => {
      assert.equal(origin, walkOrigin);
      assert.deepEqual(outcome, {
        kind: "complete",
        notice: "Successor picked\nTook 14:50–14:55 recorded",
        follow: { path: "Next.md", blockId: "next" },
        excludeRefs: ["Tasks.md#^next"],
      });
      order.push("walk-start");
      await Promise.resolve();
      order.push("walk-done");
    },
  };

  const wrote = await plugin.runCtrlEnterTaskRowGesture({
    editor, activeFile: file, view, taskStatus: plugin.getActiveTaskStatus(editor),
    walk, reviewOrigin: walkOrigin,
  });

  assert.equal(wrote, true);
  assert.deepEqual(order, ["mail", "took-open", "write", "successors", "took-settle", "receipt", "walk-start", "walk-done", "gap"]);
  assert.equal(plugin.ctrlEnterGestureBusy, false);
});

test("a cancelled Took card consumes the Ctrl+Enter close without writing", async () => {
  const source = "- [ ] #task Leave open ^task";
  const harness = createInMemoryObsidianApp({ "Tasks.md": source });
  const editor = createTextEditor(source, { line: 0, ch: 4 });
  const plugin = new TaskStatusCyclerPlugin();
  const { file, view } = attachActiveMarkdownView(plugin, harness, editor, "Tasks.md");
  plugin.cyclerBankInfoAtCursor = () => null;
  plugin.getActiveLineTranscludedTaskTarget = () => null;
  plugin.openTookCaptureBeforeClose = async () => ({ status: "cancelled", reason: "user_cancelled" });
  let writes = 0;
  plugin.toggleActiveCheckboxOpenDone = () => { writes += 1; return true; };
  const origin = { id: 2 };
  const continued = [];
  const walk = { continue: async (_origin, outcome) => continued.push(outcome) };
  await plugin.runCtrlEnterTaskRowGesture({
    editor, activeFile: file, view, taskStatus: plugin.getActiveTaskStatus(editor),
    walk, reviewOrigin: origin,
  });
  assert.equal(writes, 0);
  assert.deepEqual(continued, [null]);
  assert.equal(plugin.ctrlEnterGestureBusy, false);
});

test("the command check stays synchronous and only the command run captures the walk once", () => {
  const plugin = new TaskStatusCyclerPlugin();
  const editor = createTextEditor("- [ ] #task Close ^task", { line: 0, ch: 4 });
  const view = Object.assign(new MarkdownView(), { editor, file: { path: "Tasks.md" } });
  const status = plugin.getActiveTaskStatus(editor);
  let captures = 0;
  let starts = 0;
  plugin.cyclerReqGuardRefuse = () => false;
  plugin.getActiveTaskStatus = () => status;
  plugin.claimReviewWalkCtrlEnter = () => false;
  plugin.getReviewWalkApi = () => ({ capture: () => { captures += 1; return { id: 3 }; } });
  plugin.runCtrlEnterTaskRowGesture = (input) => { starts += 1; assert.equal(input.walkCaptured, true); return Promise.resolve(true); };
  assert.equal(plugin.handleToggleOpenDoneAfterBank(true, editor, view), true);
  assert.equal(captures, 0);
  assert.equal(starts, 0);
  assert.equal(plugin.handleToggleOpenDoneAfterBank(false, editor, view), true);
  assert.equal(captures, 1);
  assert.equal(starts, 1);
});

test("Took retirement removes only the handed path and block identity", () => {
  const plugin = new TaskStatusCyclerPlugin();
  const identities = [
    { path: "Tasks.md", blockId: "took" },
    { path: "Tasks.md", blockId: "other" },
    { path: "Other.md", blockId: "took" },
  ];
  assert.deepEqual(
    plugin.closedTaskRetirementIdentities(identities, {
      tookRetirementIdentity: { path: "Tasks.md", blockId: "took" },
    }),
    identities.slice(1),
  );
});

test("a busy Ctrl+Enter gesture swallows repeats and both key-up events", () => {
  const originalWindow = global.window;
  const handlers = {};
  global.window = {
    addEventListener: (type, listener) => { handlers[type] = listener; },
    removeEventListener: () => {},
  };
  const plugin = new TaskStatusCyclerPlugin();
  const stopped = [];
  const event = (type, key, ctrlKey = true) => ({
    type, key, ctrlKey,
    preventDefault: () => stopped.push(`${type}:${key}:prevent`),
    stopPropagation: () => stopped.push(`${type}:${key}:stop`),
    stopImmediatePropagation: () => stopped.push(`${type}:${key}:immediate`),
  });
  try {
    plugin.registerCtrlEnterGestureGuard();
    handlers.keydown(event("keydown", "Enter"));
    assert.equal(plugin.beginCtrlEnterTaskGesture(), true);
    assert.equal(plugin.beginCtrlEnterTaskGesture(), false);
    handlers.keydown(event("keydown", "Enter"));
    handlers.keyup(event("keyup", "Enter"));
    handlers.keyup(event("keyup", "Control", false));
    assert.equal(stopped.filter((entry) => entry.endsWith(":prevent")).length, 3);
    plugin.endCtrlEnterTaskGesture();
    assert.equal(plugin.ctrlEnterGestureBusy, false);
    assert.equal(plugin.ctrlEnterGesturePendingKeyup, false);
  } finally {
    if (originalWindow === undefined) delete global.window;
    else global.window = originalWindow;
  }
});
