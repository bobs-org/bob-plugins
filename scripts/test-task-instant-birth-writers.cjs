// Plugin birth writers (task birth and close minutes, bob-cli-y6): `O`, promote,
// the `#task` snippet, Task Split, and project seed write `[created_at:: M]`
// beside the `[created::D]` they add, from the gesture's one clock sample,
// only where the bob-ledger-tools resolver reads M back. Every written line
// is checked through the real `taskInstants` resolver. Without the resolver,
// on another day, on a recurring line, or beside a kept date, the bytes are
// exactly today's.
const assert = require("node:assert/strict");
const test = require("node:test");
const {
  TaskStatusCyclerPlugin,
  createInMemoryObsidianApp,
  createTextEditor,
  helpers: cycler,
} = require("./task-status-cycler-harness.cjs");
const {
  NavigationHotkeysPlugin,
  TransactionEditor,
  helpers: nav,
} = require("./navigation-hotkeys-harness.cjs");
const { helpers: ledger } = require("./ledger-tools-harness.cjs");

const api = ledger.createTaskInstantsApi();
const D = "2026-12-15";
const M = "2026-12-15T19:15";
const YESTERDAY_M = "2026-12-14T19:15";
const SETTINGS = { linked_from_mentions: true, linked_from_lines: true, inbox_route: "inbox.md" };

function ledgerApp(extra = {}) {
  return { ...extra, plugins: { plugins: { "bob-ledger-tools": { api: { version: 3, taskInstants: api } } } } };
}

function assertBorn(line, minute = M, date = D) {
  const resolved = api.resolve(line);
  assert.deepEqual(resolved.issues, [], `${JSON.stringify(line)} resolves cleanly`);
  assert.deepEqual(resolved.created, { date, minute }, `${JSON.stringify(line)} carries the birth minute`);
}

function assertDateOnly(line) {
  assert.doesNotMatch(line, /created_at/, `${JSON.stringify(line)} stays date-only`);
}

// --- `O` open line --------------------------------------------------------

function openLinePlugin({ withLedger = true, clockMinute = M } = {}) {
  const { app } = createInMemoryObsidianApp({ "Daily.md": "" });
  const plugin = new TaskStatusCyclerPlugin();
  plugin.enterVimInsertMode = () => {};
  const base = {
    ...app,
    workspace: {
      getActiveFile: () => ({ path: "Daily.md" }),
      getActiveViewOfType: () => ({ file: { path: "Daily.md" } }),
    },
    commands: { commands: {}, executeCommandById: () => false },
  };
  plugin.app = withLedger ? ledgerApp(base) : { ...base, plugins: { plugins: {} } };
  plugin.getCreatedDateString = () => D;
  plugin.getWitnessClock = () => ({ date: clockMinute.slice(0, 10), minute: clockMinute });
  return plugin;
}

function scaffoldEditor(text, cursor) {
  const editor = createTextEditor(text, cursor);
  const listeners = {};
  const setCursor = editor.setCursor.bind(editor);
  editor.setCursor = (line, ch) => setCursor(typeof line === "object" ? line : { line, ch });
  editor.on = (name, fn) => (listeners[name] || (listeners[name] = [])).push(fn);
  editor.off = (name, fn) => {
    listeners[name] = (listeners[name] || []).filter((item) => item !== fn);
  };
  editor.emit = (name, args) => (listeners[name] || []).forEach((fn) => fn(args));
  return editor;
}

test("the `O` template is canonical: the resolver reads its birth minute", () => {
  for (const indent of ["", "\t", "    "]) {
    const line = cycler.formatOpenLineTaskLine(indent, D, M);
    assert.equal(line, `${indent}- [ ] #task  [created_at:: ${M}] [created::${D}]`);
    assertBorn(line);
    // Typed text lands at the caret, left of both fields, and still resolves.
    const caret = `${indent}- [ ] #task `.length;
    assertBorn(`${line.slice(0, caret)}Call the dentist${line.slice(caret)}`);
    assert.equal(api.place(line, "created_at", M).line.includes("#task  "), false, "place would collapse the caret gap");
  }
});

test("`O` without a same-day witnessed minute keeps today's template bytes", () => {
  const legacy = `- [ ] #task  [created::${D}]`;
  assert.equal(cycler.formatOpenLineTaskLine("", D), legacy);
  assert.equal(cycler.formatOpenLineTaskLine("", D, null), legacy);
  assert.equal(cycler.formatOpenLineTaskLine("", D, YESTERDAY_M), legacy);
  assert.equal(cycler.formatOpenLineTaskLine("", D, "2026-12-15T19:15:30"), legacy);
});

test("planOpenLine threads the minute to every task branch and keeps the caret", () => {
  const cases = [
    { text: "- [ ] #task Ship", line: 0, dir: "above", indent: "" },
    { text: "- [ ] #task Parent\n\t- [ ] #task Child", line: 1, dir: "above", indent: "\t" },
    {
      text: "- [ ] #task #prj Launch ^prj\n\n## Tasks\n\n- [ ] #task Existing [created::2026-12-01]",
      line: 0,
      dir: "below",
      indent: "",
    },
  ];
  for (const { text, line, dir, indent } of cases) {
    const legacy = cycler.planOpenLine(text, line, dir, D);
    const born = cycler.planOpenLine(text, line, dir, D, M);
    assert.equal(born.kind, "insert", text);
    const inserted = born.lines[born.lines.length - 1];
    assert.equal(inserted, `${indent}- [ ] #task  [created_at:: ${M}] [created::${D}]`);
    assertBorn(inserted);
    assert.equal(born.cursorLine, legacy.cursorLine);
    assert.equal(born.cursorCh, legacy.cursorCh);
    assert.equal(born.cursorCh, `${indent}- [ ] #task `.length);
    assert.equal(born.scaffold.emptyText, inserted, "an untouched scaffold still prunes");
    assert.deepEqual(cycler.planOpenLine(text, line, dir, D, YESTERDAY_M), legacy);
  }
});

test("the `O` gesture samples one clock: caret after `#task `, typed text left of the minute", () => {
  const plugin = openLinePlugin();
  const editor = scaffoldEditor("- [ ] #task Ship", { line: 0, ch: 8 });
  plugin.applyVimOpenLine(editor, "above");
  const born = `- [ ] #task  [created_at:: ${M}] [created::${D}]`;
  assert.equal(editor.getValue(), `${born}\n- [ ] #task Ship`);
  assert.deepEqual(editor.getCursor(), { line: 0, ch: "- [ ] #task ".length });
  editor.replaceRange("Call", editor.getCursor());
  assertBorn(editor.getLine(0));
  assert.equal(editor.getLine(0), `- [ ] #task Call [created_at:: ${M}] [created::${D}]`);
});

test("an untouched `O` scaffold with a minute still prunes on insert-leave", () => {
  const plugin = openLinePlugin();
  const editor = scaffoldEditor("- [ ] #task Ship", { line: 0, ch: 8 });
  plugin.applyVimOpenLine(editor, "above");
  assert.match(editor.getValue(), /created_at/);
  editor.emit("vim-mode-change", { mode: "normal" });
  assert.equal(editor.getValue(), "- [ ] #task Ship");
});

test("the `O` gesture writes today's bytes without ledger-tools or on another day", () => {
  const legacy = `- [ ] #task  [created::${D}]\n- [ ] #task Ship`;
  for (const options of [{ withLedger: false }, { clockMinute: YESTERDAY_M }]) {
    const plugin = openLinePlugin(options);
    const editor = scaffoldEditor("- [ ] #task Ship", { line: 0, ch: 8 });
    plugin.applyVimOpenLine(editor, "above");
    assert.equal(editor.getValue(), legacy, JSON.stringify(options));
    assert.deepEqual(editor.getCursor(), { line: 0, ch: "- [ ] #task ".length });
  }
});

// --- Promote --------------------------------------------------------------

const PROMOTE_INSTANT = { minute: M, api };

test("promote writes the birth minute in the same edit as the `created` it adds", () => {
  const cases = [
    ["- Call the dentist", `- [ ] #task Call the dentist [created_at:: ${M}] [created::${D}]`],
    ["- [ ] Call the dentist ^dentist", `- [ ] #task Call the dentist [created_at:: ${M}] [created::${D}] ^dentist`],
    ["\t* Nested idea", `\t* [ ] #task Nested idea [created_at:: ${M}] [created::${D}]`],
    ["- [x] Done already", `- [x] #task Done already [created_at:: ${M}] [created::${D}]`],
  ];
  for (const [source, expected] of cases) {
    const rewrite = cycler.getPromoteLineToObsidianTaskRewrite(source, D, PROMOTE_INSTANT);
    assert.equal(rewrite.lineText, expected, source);
    assertBorn(rewrite.lineText);
    const legacy = cycler.getPromoteLineToObsidianTaskRewrite(source, D);
    assert.equal(rewrite.edits.length, legacy.edits.length, `${source} one created edit`);
    const created = rewrite.edits[rewrite.edits.length - 1];
    assert.equal(created.text, ` [created_at:: ${M}] [created::${D}]`);
    for (let ch = 0; ch <= source.length; ch += 1) {
      assert.equal(
        cycler.getObsidianTaskToggleCursorCh(ch, rewrite),
        cycler.getObsidianTaskToggleCursorCh(ch, legacy) +
          (ch >= created.start ? created.text.length - legacy.edits[legacy.edits.length - 1].text.length : 0),
        `${source} cursor ${ch}`,
      );
    }
  }
});

test("promote stays date-only without the resolver, on another day, or where M does not resolve", () => {
  const source = "- Call the dentist";
  const legacy = cycler.getPromoteLineToObsidianTaskRewrite(source, D);
  assert.equal(legacy.lineText, `- [ ] #task Call the dentist [created::${D}]`);
  for (const instant of [
    undefined,
    null,
    { minute: M },
    { minute: M, api: {} },
    { minute: YESTERDAY_M, api },
    { minute: null, api },
  ]) {
    assert.deepEqual(cycler.getPromoteLineToObsidianTaskRewrite(source, D, instant), legacy, JSON.stringify(instant));
  }
  // A recurring bullet never gets a birth minute.
  const recurring = cycler.getPromoteLineToObsidianTaskRewrite("- Water plants [repeat:: every day]", D, PROMOTE_INSTANT);
  assert.equal(recurring.lineText, `- [ ] #task Water plants [repeat:: every day] [created::${D}]`);
  assertDateOnly(recurring.lineText);
  // The single end-of-line edit would land inside the Tasks suffix: date-only.
  const due = cycler.getPromoteLineToObsidianTaskRewrite("- Pay rent [due:: 2026-12-20]", D, PROMOTE_INSTANT);
  assertDateOnly(due.lineText);
  assert.deepEqual(api.resolve(due.lineText).issues, []);
});

test("promote never adds a minute beside a date it keeps", () => {
  for (const source of [
    "- Kept [created::2026-12-01]",
    "- Kept today [created::2026-12-15]",
    "- Note with its own minute [created::2026-12-15T08:00]",
  ]) {
    const rewrite = cycler.getPromoteLineToObsidianTaskRewrite(source, D, PROMOTE_INSTANT);
    assert.deepEqual(rewrite, cycler.getPromoteLineToObsidianTaskRewrite(source, D), source);
    assertDateOnly(rewrite.lineText);
  }
});

test("the promote gesture samples the clock and reaches the resolver", () => {
  const source = "- Parent\n\t- Call the dentist";
  const run = (app, clockMinute) => {
    const editor = createTextEditor(source, { line: 1, ch: 5 });
    const plugin = new TaskStatusCyclerPlugin();
    plugin.app = app;
    plugin.getCreatedDateString = () => D;
    plugin.getWitnessClock = () => ({ date: clockMinute.slice(0, 10), minute: clockMinute });
    const plan = plugin.getActiveObsidianTaskToggle(editor);
    assert.equal(plan.mode, "replace");
    assert.equal(plugin.toggleActiveObsidianTask(editor, plan), true);
    return editor;
  };
  const born = run(ledgerApp(), M);
  assert.equal(born.getLine(1), `\t- [ ] #task Call the dentist [created_at:: ${M}] [created::${D}]`);
  assertBorn(born.getLine(1));
  assert.deepEqual(born.getCursor(), { line: 1, ch: 15 });
  const legacy = `\t- [ ] #task Call the dentist [created::${D}]`;
  for (const [app, clockMinute] of [[{ plugins: { plugins: {} } }, M], [ledgerApp(), YESTERDAY_M]]) {
    const editor = run(app, clockMinute);
    assert.equal(editor.getLine(1), legacy);
    assert.deepEqual(editor.getCursor(), { line: 1, ch: 15 });
  }
});

// --- `#task` snippet ------------------------------------------------------

const NOW = new Date(2026, 11, 15, 19, 15, 42);

test("the `#task` snippet template is canonical: the resolver reads its birth minute", () => {
  const expansion = ledger.computeSnippetExpansion(ledger.parseTrigger("ta"), NOW);
  assert.equal(expansion.replacement, `#task  [created_at:: ${M}] [created::${D}]`);
  assert.equal(expansion.dateOnly, `#task  [created::${D}]`);
  assert.equal(expansion.cursorOffset, "#task ".length);
  assertBorn(`- [ ] ${expansion.replacement}`);
});

test("the `#task` snippet keeps the minute on a task line, caret unchanged", () => {
  for (const prefix of ["- [ ] ", "\t- [ ] ", "* [ ] "]) {
    const line = `${prefix}ta`;
    const expanded = ledger.expandLineAtCursor(line, line.length, NOW);
    assert.equal(expanded.line, `${prefix}#task  [created_at:: ${M}] [created::${D}]`);
    assertBorn(expanded.line);
    assert.equal(expanded.cursorCh, `${prefix}#task `.length);
  }
});

test("the `#task` snippet stays date-only off a task line, before fields, or mid-text", () => {
  const cases = [
    ["ta", 2, `#task  [created::${D}]`],
    ["- ta", 4, `- #task  [created::${D}]`],
    ["- [ ] ta [repeat:: every day]", 8, `- [ ] #task  [created::${D}] [repeat:: every day]`],
    ["- [ ] ta and more", 8, `- [ ] #task  [created::${D}] and more`],
  ];
  for (const [line, ch, expected] of cases) {
    const expanded = ledger.expandLineAtCursor(line, ch, NOW);
    assert.equal(expanded.line, expected, line);
    assert.equal(expanded.cursorCh, ch - 2 + "#task ".length, `${line} caret`);
  }
});

// --- Task Split -----------------------------------------------------------

const SPLIT_SOURCE = [
  "- [ ] #task Upgrade Postgres to 17 [created:: 2026-10-20] ^upgrade",
  "  - Ping Alice about the cutover window",
  "  - Write the rollback runbook",
  "",
].join("\n");

function splitRequest(overrides = {}) {
  return {
    ownerPath: "db.md",
    ownerLine: 1,
    selection: { kind: "count", line: 2, count: 2 },
    today: D,
    settings: SETTINGS,
    ...overrides,
  };
}

function splitTaskLines(content) {
  return content.split("\n").filter((line) => /^- \[ \] #task (Ping|Write)/.test(line));
}

test("Task Split births each task with the witnessed minute when the resolver accepts it", () => {
  const plan = nav.planSplitBullets({ "db.md": SPLIT_SOURCE }, splitRequest({ minute: M }), { taskInstants: api });
  assert.equal(plan.ok, true, plan.message);
  const lines = splitTaskLines(plan.files["db.md"]);
  assert.deepEqual(lines, [
    `- [ ] #task Ping Alice about the cutover window [created_at:: ${M}] [created:: ${D}] ^ping-alice-about`,
    `- [ ] #task Write the rollback runbook [created_at:: ${M}] [created:: ${D}] ^write-rollback`,
  ]);
  lines.forEach((line) => assertBorn(line));
  const legacy = nav.planSplitBullets({ "db.md": SPLIT_SOURCE }, splitRequest());
  assert.deepEqual(plan.cursor, legacy.cursor);
  assert.deepEqual(plan.tasks, legacy.tasks);
});

test("Task Split bytes are unchanged without the minute, the resolver, or a same-day minute", () => {
  const legacy = nav.planSplitBullets({ "db.md": SPLIT_SOURCE }, splitRequest());
  assert.deepEqual(splitTaskLines(legacy.files["db.md"]), [
    `- [ ] #task Ping Alice about the cutover window [created:: ${D}] ^ping-alice-about`,
    `- [ ] #task Write the rollback runbook [created:: ${D}] ^write-rollback`,
  ]);
  for (const [request, options] of [
    [splitRequest({ minute: M }), undefined],
    [splitRequest({ minute: M }), { taskInstants: null }],
    [splitRequest(), { taskInstants: api }],
    [splitRequest({ minute: YESTERDAY_M }), { taskInstants: api }],
    [splitRequest({ minute: "not a minute" }), { taskInstants: api }],
  ]) {
    assert.deepEqual(
      nav.planSplitBullets({ "db.md": SPLIT_SOURCE }, request, options),
      legacy,
      JSON.stringify([request.minute, Boolean(options && options.taskInstants)]),
    );
  }
});

test("a carried requirement is born with the carry's one clock", () => {
  const source = [
    "- [ ] #task Ship the exporter [created:: 2026-10-20] ^export",
    "  - [ ] Handles supported inputs",
    "",
  ].join("\n");
  const carry = (input) =>
    nav.taskSplitPlanCarryReq({ "db.md": source }, {
      notePath: "db.md",
      line: 2,
      today: D,
      settings: SETTINGS,
      ...input,
    });
  const born = carry({ minute: M, taskInstants: api });
  assert.equal(born.ok, true, born.message);
  const line = born.plan.files["db.md"].split("\n").find((entry) => entry.includes("#task Handles"));
  assert.equal(line, `- [ ] #task Handles supported inputs [created_at:: ${M}] [created:: ${D}] ^handles-supported`);
  assertBorn(line);
  assert.deepEqual(carry({}).plan.files["db.md"].split("\n").find((entry) => entry.includes("#task Handles")), line.replace(`[created_at:: ${M}] `, ""));
  assert.deepEqual(carry({ minute: YESTERDAY_M, taskInstants: api }), carry({}));
});

// The gesture's first settled write is its planned postimage. (The
// same-note anchor lookup after it is independent of the minute.)
test("the split gesture samples one clock for the date and the minute", async () => {
  const run = async (app, clockMinute) => {
    const editor = new TransactionEditor(SPLIT_SOURCE, { line: 1, ch: 2 });
    const plugin = new NavigationHotkeysPlugin();
    plugin.app = app;
    plugin.isMarkdownFile = () => true;
    const writes = [];
    plugin.applyNavSettledEditorWrite = (target, _path, options) => {
      writes.push(options);
      const applied = nav.applyEditorContentTransaction(target, options.expected, options.contents, { line: 0, ch: 0 });
      return { applied, contents: options.contents };
    };
    plugin.getWitnessClock = () => ({ date: D, minute: clockMinute });
    await plugin.splitBulletsIntoTasks(editor, { file: { path: "db.md" }, editor });
    assert.ok(writes.length >= 1, "the split wrote its postimage");
    assert.equal(writes[0].today, D);
    return splitTaskLines(writes[0].contents);
  };
  const line = `- [ ] #task Ping Alice about the cutover window [created_at:: ${M}] [created:: ${D}] ^ping-alice-about`;
  assert.deepEqual(await run(ledgerApp(), M), [line]);
  assertBorn(line);
  for (const [app, clockMinute] of [[{ plugins: { plugins: {} } }, M], [ledgerApp(), YESTERDAY_M]]) {
    assert.deepEqual(await run(app, clockMinute), [line.replace(`[created_at:: ${M}] `, "")]);
  }
});

test("the carry API samples one clock and persists the born task", async () => {
  const source = [
    "- [ ] #task Ship the exporter [created:: 2026-10-20] ^export",
    "  - [ ] Handles supported inputs",
    "",
  ].join("\n");
  const run = async (plugins, clockMinute) => {
    const files = new Map([["db.md", { path: "db.md", content: source }]]);
    const plugin = new NavigationHotkeysPlugin();
    plugin.app = {
      plugins,
      vault: {
        getAbstractFileByPath: (filePath) => files.get(filePath) || null,
        cachedRead: async (file) => file.content,
        process: async (file, transform) => {
          file.content = transform(file.content);
        },
      },
    };
    plugin.isMarkdownFile = (file) => Boolean(file && file.path.endsWith(".md"));
    plugin.getOpenMarkdownEditorForPath = () => null;
    plugin.getWitnessClock = () => ({ date: D, minute: clockMinute });
    const result = await plugin.taskSplitCarryReq({ notePath: "db.md", line: 2 });
    assert.equal(result.ok, true, result.message);
    return files.get("db.md").content.split("\n").find((entry) => entry.includes("#task Handles"));
  };
  const line = `- [ ] #task Handles supported inputs [created_at:: ${M}] [created:: ${D}] ^handles-supported`;
  assert.equal(await run(ledgerApp().plugins, M), line);
  assertBorn(line);
  const legacy = line.replace(`[created_at:: ${M}] `, "");
  assert.equal(await run({ plugins: {} }, M), legacy);
  assert.equal(await run(ledgerApp().plugins, YESTERDAY_M), legacy);
});

test("navTaskInstantClock composes the plugin's clock and resolver", () => {
  const plugin = new NavigationHotkeysPlugin();
  plugin.app = ledgerApp();
  plugin.getWitnessClock = () => ({ date: D, minute: M });
  assert.deepEqual(nav.navTaskInstantClock(plugin), { date: D, minute: M, api });
  plugin.getWitnessClock = () => ({ date: D, minute: YESTERDAY_M });
  assert.deepEqual(nav.navTaskInstantClock(plugin), { date: D, minute: null, api });
  const bare = nav.navTaskInstantClock({});
  assert.match(bare.date, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(bare.minute, null);
  assert.equal(bare.api, null);
});

// --- Project seed ---------------------------------------------------------

const SEED_INSTANT = { minute: M, api };

test("project seed births converted bullets and reqs, never children already tasks", () => {
  const child = (line) => nav.parseProjectChildListItem(line, 0);
  assert.equal(
    nav.buildProjectTaskLineFromChildBullet(child("\t- Plain child ^cid"), D, SEED_INSTANT),
    `- [ ] #task Plain child [created_at:: ${M}] [created::${D}] ^cid`,
  );
  assertBorn(nav.buildProjectTaskLineFromChildBullet(child("\t- Plain child ^cid"), D, SEED_INSTANT));
  assert.equal(
    nav.buildProjectTaskLineFromChildBullet(child("\t- [ ] #task Already a task"), D, SEED_INSTANT),
    `- [ ] #task Already a task [created::${D}]`,
  );
  assert.equal(
    nav.buildProjectSeedReqTaskLine(child("\t- [ ] A requirement"), D, " ", SEED_INSTANT),
    `- [ ] #task A requirement [created_at:: ${M}] [created::${D}]`,
  );
  assert.equal(
    nav.buildProjectSeedReqTaskLine(child("\t- [ ] #task A subtask"), D, " ", SEED_INSTANT),
    `- [ ] #task A subtask [created::${D}]`,
  );

  const lines = ["\t- [ ] Design it", "\t- [ ] #task Subtask [created::2026-12-01]", "\t- [x] Met req", "\t- a loose note"];
  const seeded = nav.buildProjectSeedFromChildBullets(lines, D, SEED_INSTANT);
  assert.equal(seeded.lossless, true);
  assert.deepEqual(seeded.taskLines, [
    `- [ ] #task Design it [created_at:: ${M}] [created::${D}]`,
    "- [ ] #task Subtask [created::2026-12-01]",
    `- [x] #task Met req [created_at:: ${M}] [created::${D}]`,
  ]);
  assertBorn(seeded.taskLines[0]);
  assertBorn(seeded.taskLines[2]);
  assert.deepEqual(seeded.sections, nav.buildProjectSeedFromChildBullets(lines, D).sections);
});

test("project seed strips a promoted req's own birth minute, with or without the resolver", () => {
  const child = (line) => nav.parseProjectChildListItem(line, 0);
  const later = child("\t- [ ] Added later [created_at:: 2026-12-14T09:30] ^later");
  // The req's minute dated the req; the new task is born at the gesture.
  assert.equal(
    nav.buildProjectSeedReqTaskLine(later, D, " ", SEED_INSTANT),
    `- [ ] #task Added later [created_at:: ${M}] [created::${D}] ^later`,
  );
  assertBorn(nav.buildProjectSeedReqTaskLine(later, D, " ", SEED_INSTANT));
  // Without bob-ledger-tools the field still goes, so no stale minute sits
  // beside the new created date.
  for (const instant of [undefined, { minute: M }, { minute: YESTERDAY_M, api }]) {
    assert.equal(
      nav.buildProjectSeedReqTaskLine(later, D, " ", instant),
      `- [ ] #task Added later [created::${D}] ^later`,
      JSON.stringify(instant && instant.minute),
    );
  }
  assert.equal(
    nav.buildProjectSeedReqTaskLine(
      child("\t- [ ] *2026-12-14 09:00* — Converted [created_at:: 2026-12-14T09:30]"),
      D,
      " ",
    ),
    `- [ ] #task Converted [created::${D}]`,
  );
  // A dropped root keeps its mark and loses the field the same way.
  assert.equal(
    nav.buildProjectSeedReqTaskLine(child("\t- [-] Dropped later [created_at:: 2026-12-14T09:30]"), D, "-"),
    `- [-] #task Dropped later [created::${D}]`,
  );
  // A subtask's own companion is its task birth minute and stays.
  assert.equal(
    nav.buildProjectSeedReqTaskLine(
      child("\t- [ ] #task Sub [created_at:: 2026-12-01T08:00] [created::2026-12-01]"),
      D,
      " ",
    ),
    "- [ ] #task Sub [created_at:: 2026-12-01T08:00] [created::2026-12-01]",
  );
  // Nested reqs stay reqs and keep their fields.
  const seeded = nav.buildProjectSeedFromChildBullets(
    ["\t- [ ] Design it [created_at:: 2026-12-14T09:30] ^design", "\t\t- [ ] Nested later [created_at:: 2026-12-14T10:00]"],
    D,
  );
  assert.equal(seeded.lossless, true);
  assert.deepEqual(seeded.taskLines, [
    `- [ ] #task Design it [created::${D}] ^design`,
    "\t- [ ] Nested later [created_at:: 2026-12-14T10:00]",
  ]);
});

test("project seed stays date-only without the resolver, on another day, beside kept dates, or on recurring lines", () => {
  const child = (line) => nav.parseProjectChildListItem(line, 0);
  const lines = ["\t- [ ] Design it", "\t- [ ] Kept [created::2026-12-01]", "\t- [ ] Water [repeat:: every day]"];
  const legacy = nav.buildProjectSeedFromChildBullets(lines, D);
  assert.deepEqual(legacy.taskLines, [
    `- [ ] #task Design it [created::${D}]`,
    "- [ ] #task Kept [created::2026-12-01]",
    `- [ ] #task Water [repeat:: every day] [created::${D}]`,
  ]);
  for (const instant of [undefined, { minute: M }, { minute: M, api: null }, { minute: YESTERDAY_M, api }]) {
    assert.deepEqual(nav.buildProjectSeedFromChildBullets(lines, D, instant), legacy, JSON.stringify(instant && instant.minute));
  }
  const born = nav.buildProjectSeedFromChildBullets(lines, D, SEED_INSTANT).taskLines;
  assertBorn(born[0]);
  assert.equal(born[1], legacy.taskLines[1]);
  assert.equal(born[2], legacy.taskLines[2]);
  assert.equal(
    nav.buildProjectTaskLineFromChildBullet(child("\t- Water [repeat:: every day]"), D, SEED_INSTANT),
    `- [ ] #task Water [repeat:: every day] [created::${D}]`,
  );
  assert.equal(
    nav.buildProjectTaskLineFromChildBullet(child("\t- Plain child"), D, { minute: YESTERDAY_M, api }),
    `- [ ] #task Plain child [created::${D}]`,
  );
});
