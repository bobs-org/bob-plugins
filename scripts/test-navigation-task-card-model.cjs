const assert = require("node:assert/strict");
const Module = require("node:module");
const test = require("node:test");

function parseTestYaml(text) {
  const result = {};
  for (const line of String(text || "").split(/\r?\n/)) {
    if (!line.trim() || line.trimStart().startsWith("#") || /^\s/.test(line)) {
      continue;
    }
    const match = /^([^:]+):(.*)$/.exec(line);
    if (!match) {
      throw new Error("malformed yaml");
    }
    result[match[1].trim()] = match[2].trim() || null;
  }
  return result;
}

const originalLoad = Module._load;
Module._load = function loadWithObsidianStubs(request, parent, isMain) {
  if (request === "obsidian") {
    class EmptyClass {}
    class TestModal {
      constructor(app) {
        this.app = app;
        this.contentEl = { empty: () => {} };
        this.modalEl = { removeClass: () => {} };
      }
    }
    return {
      MarkdownView: EmptyClass,
      Modal: TestModal,
      Notice: EmptyClass,
      Plugin: EmptyClass,
      parseYaml: parseTestYaml,
    };
  }
  if (request === "@codemirror/view") {
    return { EditorView: class EditorView {} };
  }
  return originalLoad.call(this, request, parent, isMain);
};

const NavigationHotkeysPlugin = require("../plugins/bob-navigation-hotkeys/main.js");
const { helpers } = NavigationHotkeysPlugin;
Module._load = originalLoad;

const BASE_DATE = new Date(2026, 9, 3);

function buildConfig() {
  const config = helpers.validateBulletPropertyConfig({
    properties: [
      { name: "scheduled", values: "date" },
      {
        name: "priority",
        values: "priority",
        schedules: "scheduled",
        levels: [
          { label: "P1", value: "high", min_days: 2, max_days: 7 },
          { label: "P2", value: "medium", min_days: 8, max_days: 30 },
          { label: "P3", value: "low", min_days: 31, max_days: 90 },
          { label: "P4", value: "lowest", min_days: 91, max_days: 365 },
          { label: "P5", value: "later", min_days: 366, max_days: 400 },
        ],
      },
      { name: "dependsOn", values: "local_task_id" },
      { name: "effort", values: ["small", "large"] },
    ],
  });
  assert.ok(config);
  return config;
}

function sequence(values) {
  let index = 0;
  return () => values[index++ % values.length];
}

function target(path, line, rawLine, content = rawLine) {
  return { path, line, rawLine, content };
}

function makeTaskThemeApi(options = {}) {
  const calls = { suggestions: [], writes: 0 };
  const fields = options.fields || {};
  const suggestions = options.suggestions || {};
  const api = {
    version: 1,
    taskThemeOf(line) {
      if (typeof fields === "function") return fields(line);
      return fields[line] || { state: "none" };
    },
    suggestFor(request) {
      calls.suggestions.push(request);
      if (typeof options.suggestFor === "function") {
        return options.suggestFor(request);
      }
      return suggestions[request.line] || null;
    },
    isKnownTheme(key) {
      return typeof options.isKnownTheme === "function"
        ? options.isKnownTheme(key)
        : true;
    },
    setTaskTheme(line) {
      calls.writes += 1;
      return line;
    },
    clearTaskTheme(line) {
      calls.writes += 1;
      return line;
    },
  };
  return { api, calls };
}

function theme(name, key = name.toLowerCase(), extra = {}) {
  return { name, key, known: true, ...extra };
}

function noteSuggestion(name, options = {}) {
  return {
    theme: theme(name, name.toLowerCase()),
    source: "note",
    label: `from ${options.stem || "sase_blog"}`,
    from: {
      path: options.path || "Areas/sase_blog.md",
      stem: options.stem || "sase_blog",
      kind: "area",
      hue: options.hue || "green",
    },
  };
}

function tagsReport() {
  return {
    schema_version: 1,
    source: "builtin",
    tags: [
      { name: "agent", tag: "#agent", group: "agent", accelerator: "a", description: "Ask Bob", hue: "violet", listed: true, reserved: true },
      { name: "off", tag: "#off", group: "clock", accelerator: "of", description: "Off the clock", hue: null, listed: true, reserved: true },
      { name: "on", tag: "#on", group: "clock", accelerator: "on", description: "On the clock", hue: "green", listed: true, reserved: true },
      { name: "hide", tag: "#hide", group: null, accelerator: "h", description: "Hide it", hue: null, listed: true, reserved: false },
    ],
    deprecated: [],
    bob_owned: [],
    warnings: [],
  };
}

function makeModel(overrides = {}) {
  const content =
    overrides.content ||
    "- [ ] #task Ship report [priority:: medium] [scheduled:: 2026-10-12] [effort:: small] ^ship";
  const lineText = overrides.lineText || content.split(/\r?\n/)[0];
  return helpers.planTaskCard({
    config: buildConfig(),
    content,
    lineText,
    cursorLine: 0,
    filePath: "Tasks/Alpha.md",
    taskTagsReport: tagsReport(),
    propertyContext: { isObsidianTask: true },
    baseDate: BASE_DATE,
    random: sequence([0.1, 0.35, 0.6, 0.8, 0.95, 0.2, 0.45, 0.7]),
    freshnessApi: {
      setRefreshLine() {},
      config() {
        return { interval: 7 };
      },
    },
    ...overrides,
  });
}

function key(model, value, modifiers = {}) {
  return helpers.resolveTaskCardKey(model, { key: value, ...modifiers });
}

test("card model builds stable rows, scope metadata, and an existing recommendation", () => {
  const model = makeModel();
  assert.equal(model.kind, "task-card");
  assert.equal(model.session.type, "single");
  assert.equal(model.session.targetCount, 1);
  assert.equal(model.selectedRowId, "schedule");
  assert.deepEqual(
    model.rows.map((row) => row.id),
    ["schedule", "snooze", "repeat", "depends-on", "blocks", "links-to", "linked-from", "review-every", "cancel", "lane", "theme", "tags"],
  );
  assert.ok(model.rows.find((row) => row.id === "schedule").enabled);
  assert.ok(model.rows.find((row) => row.id === "depends-on").enabled);
  assert.ok(model.rows.find((row) => row.id === "blocks").enabled);
  assert.ok(model.rows.find((row) => row.id === "review-every").enabled);
  assert.ok(model.recommendation.available);
  assert.equal(model.recommendation.source.kind, "roll");
  assert.equal(model.recommendation.preview.dateValue, model.recommendation.source.date);
  const priority = buildConfig().properties.find((item) => item.values === "priority");
  const expectedRecommendation = helpers.planPriorityRollRecommendation({
    property: priority,
    content: "- [ ] #task Ship report [priority:: medium] [scheduled:: 2026-10-12] [effort:: small] ^ship",
    taskLine: 0,
    currentScheduled: "2026-10-12",
    baseDate: BASE_DATE,
    random: sequence([0.1]),
  });
  assert.equal(model.recommendation.source.date, expectedRecommendation.date);
  assert.equal(model.recommendation.source.reason, expectedRecommendation.reason);
  assert.deepEqual(model.moreProperties.map((item) => item.propertyName), ["effort"]);
  assert.equal(model.mixedMetadata.effort.valueState, "common");
  assert.equal(model.priorityStrip.levels.length, 5);
  assert.deepEqual(
    model.priorityStrip.levels.map((item) => item.key),
    ["1", "2", "3", "4", "5"],
  );
});

test("Task Card type projection distinguishes explicit themes and inherited note defaults", () => {
  const line = "- [ ] #task Example [theme:: FIX] ^example";
  const inherited = noteSuggestion("WRITE");
  const { api, calls } = makeTaskThemeApi({
    fields: { [line]: { state: "set", value: "FIX", key: "fix", fields: [{ start: 27, end: 42 }] } },
    suggestions: {
      1: {
        theme: theme("FIX", "fix"),
        source: "task",
        label: "this task",
        inherited,
      },
    },
  });
  const model = makeModel({
    content: line,
    lineText: line,
    filePath: "Projects/Example.md",
    themeApi: api,
    selectedRowId: "theme",
  });
  const row = model.rows.find((item) => item.id === "theme");
  const ordered = helpers.orderedTaskCardRows(model).find((item) => item.id === "theme");
  assert.equal(model.themeProjection.available, true);
  assert.equal(model.themeProjection.targets[0].field.state, "set");
  assert.equal(model.themeProjection.targets[0].identity.path, "Projects/Example.md");
  assert.equal(model.themeProjection.targets[0].identity.line, 0);
  assert.equal(model.themeProjection.targets[0].inherited.source, "note");
  assert.equal(row.kind, "property");
  assert.equal(row.propertyName, "theme");
  assert.equal(row.deletable, false);
  assert.equal(row.enabled, true);
  assert.equal(row.unavailableReason, null);
  assert.equal(row.detail, "[FIX] this task · ● sase_blog suggests WRITE");
  assert.equal(ordered.shortcut, "t");
  assert.equal(model.header.theme.text, "Type [FIX] this task · ● sase_blog suggests WRITE");
  assert.ok(Object.isFrozen(model.themeProjection));
  assert.ok(Object.isFrozen(model.themeProjection.targets));
  assert.ok(Object.isFrozen(model.themeProjection.targets[0].identity));
  assert.equal(key(model, "Enter").type, "open-action");
  assert.equal(key(model, "Enter").action, "theme");
  assert.equal(key(model, "t").type, "open-action");
  assert.equal(key(model, "t").action, "theme");
  assert.equal(key(model, "t", { repeat: true }).type, "ignored");
  assert.equal(key(model, "d", { ctrlKey: true }).type, "clear-theme");
  assert.equal(calls.writes, 0);
  assert.deepEqual(calls.suggestions[0], {
    path: "Projects/Example.md",
    line: 1,
    text: line,
  });
});

test("Task Card theme projection labels reading, note defaults, and no-default suggestions", () => {
  const readingLine = "- [ ] #task Read source #ref ^read";
  const reviewLine = "- [ ] #task Review inbox [root:: gtd_daily] ^gtd";
  const noneLine = "- [ ] #task Ordinary work ^ordinary";
  const { api } = makeTaskThemeApi({
    suggestions: {
      1: {
        theme: theme("READ"),
        source: "reading",
        label: "reading task",
      },
    },
    suggestFor(request) {
      if (request.path === "2026/20261003.md") {
        return {
          theme: theme("PLAN"),
          source: "note",
          label: "from gtd_daily",
          from: { path: "gtd_daily.md", stem: "gtd_daily", kind: "area" },
        };
      }
      if (request.path === "Areas/Plain.md") return null;
      return request.text.includes("#ref")
        ? {
            theme: theme("READ"),
            source: "reading",
            label: "reading task",
          }
        : null;
    },
  });
  const reading = makeModel({ content: readingLine, lineText: readingLine, themeApi: api });
  const review = makeModel({
    content: reviewLine,
    lineText: reviewLine,
    filePath: "2026/20261003.md",
    themeApi: api,
  });
  const none = makeModel({
    content: noneLine,
    lineText: noneLine,
    filePath: "Areas/Plain.md",
    themeApi: api,
  });
  assert.equal(reading.themeProjection.display.text, "[READ] · reading task");
  assert.equal(review.themeProjection.display.text, "[PLAN] from ● gtd_daily");
  assert.equal(none.themeProjection.display.text, "none · t to set");
});

test("Task Card theme projection preserves repair and unknown states with or without a default", () => {
  const repairLine = "- [ ] #task Repair [theme::bad] [theme:: ALSO] ^repair";
  const unknownLine = "- [ ] #task Old theme [theme:: OLD] ^old";
  const noDefaultLine = "- [ ] #task Repair without default [theme::bad] [theme:: ALSO] ^repair-none";
  const duplicate = {
    state: "repair",
    repair: "duplicate",
    fields: [{ start: 33, end: 45 }, { start: 46, end: 59 }],
  };
  const inherited = noteSuggestion("WRITE");
  const { api } = makeTaskThemeApi({
    fields: {
      [repairLine]: duplicate,
      [unknownLine]: { state: "set", value: "OLD", key: "old", fields: [{ start: 34, end: 48 }] },
      [noDefaultLine]: duplicate,
    },
    suggestions: {
      1: { ...inherited, repair: "duplicate" },
      2: { theme: theme("OLD", "old", { known: false }), source: "task", inherited: null },
    },
    isKnownTheme(keyValue) {
      return keyValue !== "old";
    },
    suggestFor(request) {
      return request.text === repairLine
        ? { ...inherited, repair: "duplicate" }
        : request.text === noDefaultLine
          ? null
          : { theme: theme("OLD", "old", { known: false }), source: "task", inherited: null };
    },
  });
  const repair = makeModel({ content: repairLine, lineText: repairLine, themeApi: api });
  const unknown = makeModel({ content: unknownLine, lineText: unknownLine, themeApi: api });
  const noDefault = makeModel({ content: noDefaultLine, lineText: noDefaultLine, themeApi: api });
  assert.equal(repair.themeProjection.targets[0].field.repair, "duplicate");
  assert.equal(repair.themeProjection.display.text, "Needs repair · ● sase_blog suggests WRITE");
  assert.equal(repair.themeProjection.display.needsRepair, true);
  assert.equal(unknown.themeProjection.targets[0].known, false);
  assert.equal(unknown.header.theme.unknown, true);
  assert.match(unknown.header.theme.tooltip, /not in the catalog/);
  assert.equal(noDefault.themeProjection.display.text, "Needs repair · no default");
});

test("Task Card theme projection resolves linked task identity, deduplicates targets, and uses full target notes", () => {
  const dailyLine = "- [[Projects/Target#^actual]]";
  const targetLine = "- [ ] #task Actual [theme:: FIX] ^actual";
  const targetContent = ["# target", targetLine].join("\n");
  const suggestion = {
    theme: theme("FIX", "fix"),
    source: "task",
    label: "this task",
    inherited: null,
  };
  const { api, calls } = makeTaskThemeApi({
    fields: { [targetLine]: { state: "set", value: "FIX", key: "fix", fields: [{}] } },
    suggestions: { 2: suggestion },
  });
  const linkedTarget = {
    path: "Projects/Target.md",
    content: targetContent,
    line: 1,
    rawLine: targetLine,
    blockId: "actual",
    displayText: "Actual",
  };
  const model = makeModel({
    content: dailyLine,
    lineText: dailyLine,
    filePath: "2026/20261003.md",
    linkSession: {
      kind: "task-link",
      valid: true,
      resolved: [linkedTarget, { ...linkedTarget }],
      targets: [],
    },
    themeApi: api,
  });
  assert.equal(model.session.type, "linked");
  assert.equal(model.themeProjection.targetCount, 1);
  assert.equal(model.themeProjection.targets[0].identity.path, "Projects/Target.md");
  assert.equal(model.themeProjection.targets[0].identity.line, 1);
  assert.equal(model.themeProjection.targets[0].identity.rawLine, targetLine);
  assert.deepEqual(calls.suggestions[0], {
    path: "Projects/Target.md",
    line: 2,
    text: targetContent,
  });
  assert.equal(calls.writes, 0);
});

test("Task Card theme batches report mixed values and missing APIs without guessing", () => {
  const lines = [
    "- [ ] #task First ^first",
    "- [ ] #task Second ^second",
  ];
  const content = lines.join("\n");
  const session = {
    valid: true,
    explicit: true,
    requestedCount: 2,
    actualCount: 2,
    targets: lines.map((rawLine, line) => ({ line, rawLine })),
  };
  const { api } = makeTaskThemeApi({
    suggestFor(request) {
      return noteSuggestion(request.line === 1 ? "WRITE" : "BUILD", {
        stem: request.line === 1 ? "sase_blog" : "sase_cli",
        path: request.line === 1 ? "Areas/sase_blog.md" : "Areas/sase_cli.md",
      });
    },
  });
  const mixed = makeModel({
    content,
    lineText: lines[0],
    taskSession: session,
    themeApi: api,
  });
  const missingApi = makeModel({
    content: lines[0],
    lineText: lines[0],
    themeApi: null,
  });
  assert.equal(mixed.themeProjection.targetCount, 2);
  assert.equal(mixed.themeProjection.mixed, true);
  assert.equal(mixed.themeProjection.display.text, "mixed across 2 tasks");
  assert.equal(mixed.rows.find((row) => row.id === "theme").mixed, true);
  assert.equal(missingApi.themeProjection.available, false);
  assert.match(missingApi.rows.find((row) => row.id === "theme").unavailableReason, /API is unavailable/);
  assert.equal(missingApi.themeProjection.targets[0].suggestion, null);
});

test("Task Card theme runtime adapter supplies active and resolved live note snapshots", () => {
  const activeContent = "- [[Projects/Target#^actual]]";
  const targetLine = "- [ ] #task Actual ^actual";
  const targetContent = ["# target", targetLine].join("\n");
  const api = { version: 1 };
  const context = helpers.buildTaskCardThemeRuntimeContext({
    app: {
      plugins: {
        plugins: { "bob-ledger-tools": { api: { themes: api } } },
      },
    },
    filePath: "2026/20261003.md",
    lineText: activeContent,
    cursor: { line: 0 },
    getEditorContent: () => activeContent,
    linkSession: {
      kind: "task-link",
      valid: true,
      resolved: [{
        path: "Projects/Target.md",
        content: targetContent,
        line: 1,
        rawLine: targetLine,
        blockId: "actual",
      }],
    },
  });
  assert.equal(context.themeApi, api);
  assert.equal(context.themeNoteContents.get("Projects/Target.md"), targetContent);
  assert.equal(context.themeNoteContents.has("2026/20261003.md"), false);
});

test("explicit preview builder matches writer rolls and deduplicates linked targets", () => {
  const config = buildConfig();
  const property = config.properties.find((item) => item.values === "priority");
  const alphaLine = "- [ ] #task Alpha [priority:: high] [scheduled:: 2026-10-12] ^alpha";
  const betaLine = "- [/] #task Beta [priority:: medium] ^beta";
  const targets = [
    target("Tasks/Alpha.md", 2, alphaLine, alphaLine),
    target("Tasks/Beta.md", 5, betaLine, betaLine),
    target("Tasks/Alpha.md", 9, alphaLine, alphaLine),
  ];
  const draws = [0, 0.35, 0.2, 0.8, 0.99, 0.1, 0.4, 0.7, 0.3, 0.6];
  const model = helpers.buildTaskCardPriorityPreviews({
    property,
    targets,
    baseDate: BASE_DATE,
    random: sequence(draws),
  });
  assert.equal(model.targetCount, 2);
  assert.equal(model.targets.length, 2);
  assert.equal(model.targets[0].id, "Tasks/Alpha.md#^alpha");
  assert.equal(model.levels[0].key, "1");
  assert.equal(model.levels[4].key, "5");
  assert.equal(model.targets[0].previews.length, 5);
  assert.equal(model.targets[1].previews.length, 5);
  assert.equal(model.targets[0].previews[0].offset, 2);
  assert.equal(model.targets[1].previews[0].offset, 4);

  const expectedRoll = helpers.rollPriorityScheduledDateWithOffset(
    property.levels[0],
    BASE_DATE,
    () => 0,
  );
  assert.equal(
    model.targets[0].previews[0].date,
    helpers.formatBulletPropertyDate(expectedRoll.date),
  );
  assert.match(model.targets[0].previews[0].reason, /^🎲 P1 · in \*\*2\*\*/);
  assert.match(model.targets[1].previews[0].reason, /^🎲 P2 → P1 · in \*\*4\*\*/);
  assert.match(model.targets[0].previews[1].reason, /^🎲 P1 → P2 ·/);
});

test("counted and linked card models report real target counts and mixed values", () => {
  const config = buildConfig();
  const content = [
    "- [/] #task A [priority:: high] [scheduled:: 2026-10-10] ^a",
    "- [*] #task B [priority:: medium] [scheduled:: 2026-10-11] ^b",
  ].join("\n");
  const taskSession = {
    valid: true,
    explicit: true,
    requestedCount: 2,
    actualCount: 2,
    targets: [
      { line: 0, rawLine: content.split("\n")[0] },
      { line: 1, rawLine: content.split("\n")[1] },
    ],
  };
  const countedDraws = [0.1, 0.3, 0.5, 0.7, 0.9, 0.2, 0.4, 0.6, 0.8, 0.99];
  const counted = helpers.planTaskCard({
    config,
    content,
    lineText: taskSession.targets[0].rawLine,
    cursorLine: 0,
    taskSession,
    baseDate: BASE_DATE,
    random: sequence(countedDraws),
  });
  assert.equal(counted.session.type, "counted");
  assert.equal(counted.session.targetCount, 2);
  assert.equal(counted.mixedMetadata.priority.valueState, "mixed");
  assert.deepEqual(counted.mixedMetadata.priority.currentValues, ["high", "medium"]);
  assert.equal(counted.priorityStrip.targetCount, 2);
  assert.ok(counted.recommendation && counted.recommendation.kind === "batch");
  const priority = config.properties.find((item) => item.values === "priority");
  const expectedCounted = helpers.planPriorityRollRecommendationsForTargets(
    content,
    taskSession.targets,
    priority,
    { baseDate: BASE_DATE, random: sequence(countedDraws) },
  );
  assert.deepEqual(counted.recommendation.source.counts, expectedCounted.counts);
  assert.deepEqual(
    counted.recommendation.source.entries.map((entry) =>
      entry.recommendation && [entry.recommendation.kind, entry.recommendation.date],
    ),
    expectedCounted.entries.map((entry) =>
      entry.recommendation && [entry.recommendation.kind, entry.recommendation.date],
    ),
  );

  const alpha = target(
    "Tasks/A.md",
    0,
    "- [ ] #task Alpha [priority:: high] ^alpha",
    "- [ ] #task Alpha [priority:: high] ^alpha",
  );
  const beta = target(
    "Tasks/B.md",
    4,
    "- [ ] #task Beta [priority:: medium] ^beta",
    "- [ ] #task Beta [priority:: medium] ^beta",
  );
  const linked = helpers.planTaskCard({
    config,
    content: "- [[A#^alpha]]\n- [[A#^alpha]]\n- [[B#^beta]]",
    lineText: "- [[A#^alpha]]",
    cursorLine: 0,
    linkSession: {
      kind: "task-link",
      requestedCount: 3,
      targets: [{ line: 0 }, { line: 1 }, { line: 2 }],
      resolved: [alpha, { ...alpha, line: 7 }, beta],
    },
    baseDate: BASE_DATE,
    random: sequence([0.1, 0.3, 0.5, 0.7, 0.9, 0.2, 0.4, 0.6, 0.8, 0.99]),
  });
  assert.equal(linked.session.type, "linked");
  assert.equal(linked.session.targetCount, 2);
  assert.equal(linked.session.linkCount, 3);
  assert.equal(linked.priorityStrip.targetCount, 2);
  assert.equal(linked.mixedMetadata.priority.targetCount, 2);
  assert.deepEqual(
    linked.priorityStrip.targets.map((item) => item.id),
    ["Tasks/A.md#^alpha", "Tasks/B.md#^beta"],
  );
  const linkedDraws = [0.1, 0.3, 0.5, 0.7, 0.9, 0.2, 0.4, 0.6, 0.8, 0.99];
  const expectedLinked = helpers.planLinkRollBatchSummary(
    [alpha, beta],
    config.properties.find((item) => item.values === "priority"),
    { baseDate: BASE_DATE, random: sequence(linkedDraws) },
  );
  assert.deepEqual(linked.recommendation.source.counts, expectedLinked.counts);
  assert.deepEqual(
    linked.recommendation.source.entries.map((entry) =>
      entry.recommendation && [entry.recommendation.kind, entry.recommendation.date],
    ),
    expectedLinked.entries.map((entry) =>
      entry.recommendation && [entry.recommendation.kind, entry.recommendation.date],
    ),
  );
});

test("priority, recommendation, navigation, action, deletion, and search keys resolve to typed intents", () => {
  const model = makeModel();
  for (const digit of ["1", "2", "3", "4"]) {
    const intent = key(model, digit);
    assert.equal(intent.type, "set-priority");
    assert.equal(intent.key, digit);
    assert.ok(intent.previews.length === 1);
  }
  assert.equal(key(model, "0").type, "clear-priority");
  assert.equal(key(model, "0").keepScheduled, true);
  for (const modifiers of [{ ctrlKey: true }, { metaKey: true }]) {
    const intent = key(model, "Enter", modifiers);
    assert.equal(intent.type, "apply-recommendation");
    assert.equal(intent.recommendation, model.recommendation.source);
  }
  assert.equal(key(model, "r", { ctrlKey: true }).type, "refresh-previews");
  assert.equal(key(model, "ArrowDown").direction, "next");
  assert.equal(key(model, "n", { ctrlKey: true }).direction, "next");
  assert.equal(key(model, "p", { ctrlKey: true }).direction, "previous");
  assert.equal(key(model, "Enter").action, "schedule");
  assert.equal(key(model, "b").action, "dependencies");
  assert.equal(key(model, "B", { shiftKey: true, code: "KeyB" }).rowId, "blocks");
  assert.equal(
    key(model, "B", { shiftKey: true, code: "KeyB", repeat: true }).type,
    "ignored",
  );
  assert.equal(key(model, "f").action, "refresh");
  assert.equal(key(model, "x").action, "cancel");
  assert.equal(key(model, "n", { altKey: true }).action, "toggle-lane");
  assert.equal(key(model, "d", { ctrlKey: true }).propertyName, "scheduled");
  assert.equal(key(model, "/"), null);
  assert.equal(key(model, "z").rowId, "snooze");
  assert.equal(key(model, "z").type, "open-action");
  assert.equal(key(model, "Escape").type, "close-card");
  assert.equal(key(model, "Backspace").type, "back");
  assert.equal(key(model, "q", { ctrlKey: true }), null);
  assert.equal(key(model, "ArrowUp", { ctrlKey: true, altKey: true }), null);
  assert.equal(key(model, "5").type, "set-priority");
  const fourLevelConfig = {
    properties: buildConfig().properties.map((property) =>
      property.values === "priority"
        ? { ...property, levels: property.levels.slice(0, 4) }
        : property,
    ),
  };
  const fourLevelModel = makeModel({ config: fourLevelConfig });
  const unconfigured = key(fourLevelModel, "5");
  assert.equal(unconfigured.type, "unavailable");
  assert.match(unconfigured.reason, /not configured/);
  assert.equal(key(fourLevelModel, "9").type, "unavailable");
});

test("Escape, bare q, and Ctrl+[ close the card; nothing else does", () => {
  const model = makeModel();
  const close = Object.freeze({ type: "close-card" });
  assert.deepEqual(key(model, "Escape"), close);
  assert.deepEqual(key(model, "q"), close);
  assert.deepEqual(key(model, "Q"), close);
  assert.deepEqual(key(model, "Q", { shiftKey: true }), close);
  assert.deepEqual(key(model, "[", { ctrlKey: true }), close);
  assert.deepEqual(key(model, "x", { ctrlKey: true, code: "BracketLeft" }), close);
  assert.deepEqual(key(model, "q", { repeat: true }), close);
  for (const modifiers of [
    { ctrlKey: true },
    { metaKey: true },
    { altKey: true },
    { ctrlKey: true, shiftKey: true },
  ]) {
    assert.equal(key(model, "q", modifiers), null);
    assert.equal(key(model, "Q", modifiers), null);
  }
  for (const modifiers of [
    {},
    { metaKey: true },
    { altKey: true },
    { ctrlKey: true, shiftKey: true },
    { ctrlKey: true, altKey: true },
    { ctrlKey: true, metaKey: true },
  ]) {
    assert.equal(key(model, "[", modifiers), null);
  }
  // Ctrl+] is the previous close chord; it is no longer ours.
  assert.equal(key(model, "]", { ctrlKey: true }), null);
  assert.equal(key(model, "x", { ctrlKey: true, code: "BracketRight" }), null);
});

test("close keys never fire during composition or inside a text field", () => {
  const model = makeModel();
  for (const event of [
    { key: "q", isComposing: true },
    { key: "q", keyCode: 229 },
    { key: "[", ctrlKey: true, isComposing: true },
    { key: "[", ctrlKey: true, inTextInput: true },
    { key: "[", ctrlKey: true, target: { tagName: "INPUT" } },
    { key: "Escape", keyCode: 229 },
    { key: "q", inTextInput: true },
    { key: "q", target: { tagName: "INPUT" } },
    { key: "q", target: { tagName: "textarea" } },
    { key: "q", target: { tagName: "SELECT" } },
    { key: "q", target: { tagName: "DIV", isContentEditable: true } },
    { key: "Q", shiftKey: true, target: { tagName: "INPUT" } },
  ]) {
    assert.equal(helpers.resolveTaskCardKey(model, event), null);
  }
  assert.equal(
    helpers.resolveTaskCardKey(makeModel(), { key: "q", target: { tagName: "DIV" } }).type,
    "close-card",
  );
});

test("unavailable actions, input composition, and repeats stay safe", () => {
  const noApi = makeModel({ freshnessApi: null });
  const refreshRow = noApi.rows.find((row) => row.id === "review-every");
  assert.equal(refreshRow.enabled, false);
  assert.match(refreshRow.unavailableReason, /Freshness API/);
  assert.equal(key(noApi, "f").type, "unavailable");
  assert.equal(key(noApi, "f").action, "refresh");

  const noPriority = helpers.planTaskCard({
    config: helpers.validateBulletPropertyConfig({
      properties: [{ name: "scheduled", values: "date" }],
    }),
    content: "- [ ] #task Plain ^plain",
    lineText: "- [ ] #task Plain ^plain",
    cursorLine: 0,
    baseDate: BASE_DATE,
  });
  assert.equal(key(noPriority, "2").type, "unavailable");
  assert.equal(key(noPriority, "0").type, "unavailable");

  const plainBullet = helpers.planTaskCard({
    config: buildConfig(),
    content: "- Plain bullet [scheduled:: 2026-10-12] [effort:: small]",
    lineText: "- Plain bullet [scheduled:: 2026-10-12] [effort:: small]",
    cursorLine: 0,
    baseDate: BASE_DATE,
  });
  assert.equal(plainBullet.rows.find((row) => row.id === "schedule").enabled, true);
  assert.equal(plainBullet.rows.find((row) => row.id === "depends-on").enabled, false);
  assert.equal(plainBullet.rows.find((row) => row.id === "blocks").enabled, false);
  assert.equal(
    plainBullet.rows.find((row) => row.id === "blocks").unavailableReason,
    "Blocks requires a #task checkbox",
  );
  assert.equal(plainBullet.rows.find((row) => row.id === "lane").enabled, false);
  assert.equal(plainBullet.rows.find((row) => row.id === "cancel").enabled, false);
  assert.deepEqual(plainBullet.moreProperties.map((item) => item.propertyName), ["effort"]);
  assert.equal(key(plainBullet, "b").type, "unavailable");

  const unconfiguredValue = makeModel({
    content: "- [ ] #task Unknown [priority:: urgent] ^unknown",
    lineText: "- [ ] #task Unknown [priority:: urgent] ^unknown",
  });
  assert.equal(unconfiguredValue.recommendation, null);
  assert.equal(unconfiguredValue.mixedMetadata.priority.valueState, "common");
  assert.equal(unconfiguredValue.priorityStrip.targets[0].currentValue, "urgent");
  assert.equal(key(unconfiguredValue, "1").type, "set-priority");

  assert.equal(key(noApi, "2", { repeat: true }).type, "ignored");
  assert.equal(key(noApi, "Enter", { ctrlKey: true, repeat: true }).type, "ignored");
  assert.equal(key(noApi, "ArrowDown", { repeat: true }).type, "move-selection");
  assert.equal(key(noApi, "2", { isComposing: true }), null);
  assert.equal(key(noApi, "2", { keyCode: 229 }), null);
  assert.equal(key(noApi, "2", { inTextInput: true }), null);
  assert.equal(key(noApi, "2", { target: { tagName: "INPUT" } }), null);
});

test("Blocks row summarizes warm-cache dependents and their last open reason", () => {
  const content = "- [/] #task Source [id:: source] ^source";
  const tasks = [
    {
      path: "Tasks/Alpha.md",
      line: 1,
      rawLine: "- [?] #task One [id:: one] [dependsOn:: source] ^one",
      idField: "one",
      status: "?",
      open: true,
      dependsOn: ["source"],
    },
    {
      path: "Tasks/Alpha.md",
      line: 2,
      rawLine: "- [?] #task Two [id:: two] [dependsOn:: source, other] ^two",
      idField: "two",
      status: "?",
      open: true,
      dependsOn: ["source", "other"],
    },
    {
      path: "Tasks/Alpha.md",
      line: 3,
      rawLine: "- [ ] #task Other [id:: other] ^other",
      idField: "other",
      status: " ",
      open: true,
      dependsOn: [],
    },
  ];
  const model = makeModel({
    content,
    lineText: content,
    taskCache: { ready: true, tasks },
  });
  const blocks = model.rows.find((row) => row.id === "blocks");
  assert.equal(blocks.detail, "2 tasks · frees 1");

  const cold = makeModel({ content, lineText: content, taskCache: { ready: false, tasks } });
  assert.equal(cold.rows.find((row) => row.id === "blocks").detail, "");
});

test("Blocks row refuses closed tasks and unencodable paths without an id", () => {
  const closedLine = "- [x] #task Finished ^finished";
  const closed = makeModel({ content: closedLine, lineText: closedLine });
  assert.equal(
    closed.rows.find((row) => row.id === "blocks").unavailableReason,
    // The card row reads without the 🧱 (§3 / §15.4) ...
    "A finished task can't block another task · reopen it first",
  );
  // ... while the entry Notice keeps it (§15.2).
  assert.equal(
    helpers.taskCardBlocksEntryRefusal({
      content: closedLine,
      lineText: closedLine,
      cursorLine: 0,
      filePath: "Tasks.md",
    }),
    "🧱 A finished task can't block another task · reopen it first",
  );

  // RBG6: a blockquoted N is refused like forward's blockquote twin.
  const quotedLine = "> - [ ] #task Quoted ^quoted";
  const quoted = makeModel({ content: quotedLine, lineText: quotedLine });
  assert.equal(
    quoted.rows.find((row) => row.id === "blocks").unavailableReason,
    "🧱 Blocks can't be edited inside a blockquote",
  );
  assert.equal(
    helpers.taskCardBlocksEntryRefusal({
      content: quotedLine,
      lineText: quotedLine,
      cursorLine: 0,
      filePath: "Tasks.md",
    }),
    "🧱 Blocks can't be edited inside a blockquote",
  );

  const unencodableLine = "- [ ] #task Task";
  const unencodable = makeModel({
    content: unencodableLine,
    lineText: unencodableLine,
    filePath: "bad path/ note.md",
  });
  assert.equal(
    unencodable.rows.find((row) => row.id === "blocks").unavailableReason,
    "🧱 This note's path can't be a dependency id · add [id::] or rename the note",
  );

  const archived = makeModel({
    content: "- [ ] #task Archived [id:: archived] ^archived",
    lineText: "- [ ] #task Archived [id:: archived] ^archived",
    filePath: "done/Archived.md",
  });
  assert.equal(
    archived.rows.find((row) => row.id === "blocks").unavailableReason,
    "This task is in a read-only note",
  );

  const previousDaily = makeModel({
    content: "- [ ] #task Yesterday [id:: yesterday] ^yesterday",
    lineText: "- [ ] #task Yesterday [id:: yesterday] ^yesterday",
    filePath: "2026/20261002.md",
    vaultFiles: ["2026/20261002.md", "2026/20261003.md"],
  });
  assert.equal(
    previousDaily.rows.find((row) => row.id === "blocks").unavailableReason,
    "The previous daily note is read-only",
  );

  const fencedContent = [
    "```markdown",
    "- [ ] #task Fenced [id:: fenced] ^fenced",
    "```",
  ].join("\n");
  const fenced = makeModel({
    content: fencedContent,
    lineText: "- [ ] #task Fenced [id:: fenced] ^fenced",
    cursorLine: 1,
  });
  assert.equal(
    fenced.rows.find((row) => row.id === "blocks").unavailableReason,
    "Blocks requires a #task checkbox",
  );
});

test("key resolver table covers lane state, API availability, and modifier guards", () => {
  const ready = makeModel({
    content: "- [ ] #task Ready ^ready",
    lineText: "- [ ] #task Ready ^ready",
  });
  const next = makeModel({
    content: "- [*] #task Next ^next",
    lineText: "- [*] #task Next ^next",
  });
  const pending = makeModel({
    content: "- [/] #task Pending ^pending",
    lineText: "- [/] #task Pending ^pending",
  });
  const blocked = makeModel({
    content: "- [?] #task Blocked ^blocked",
    lineText: "- [?] #task Blocked ^blocked",
  });
  const noApi = makeModel({ freshnessApi: null });
  const cases = [
    ["ready lane commits", ready, "n", { altKey: true }, "open-action", "toggle-lane"],
    ["next lane releases", next, "n", { altKey: true }, "open-action", "toggle-lane"],
    ["pending lane releases", pending, "n", { altKey: true }, "open-action", "toggle-lane"],
    ["blocked lane stays derived", blocked, "n", { altKey: true }, "unavailable", "toggle-lane"],
    ["refresh requires the API", noApi, "f", {}, "unavailable", "refresh"],
    ["unrelated control modifier is ignored", ready, "b", { ctrlKey: true }, null, null],
    ["modified printable does not enter search", ready, "z", { metaKey: true }, null, null],
    ["double action is suppressed", ready, "2", { repeat: true }, "ignored", undefined],
    ["held navigation remains repeatable", ready, "n", { ctrlKey: true, repeat: true }, "move-selection", undefined],
  ];
  for (const [label, model, value, modifiers, type, action] of cases) {
    const intent = key(model, value, modifiers);
    assert.equal(intent && intent.type, type, label);
    if (action !== undefined) {
      assert.equal(intent && intent.action, action, label);
    }
  }
});

test("recurring cancellation and blocked lanes expose reasons instead of writes", () => {
  // One open recurring row: `x` opens Skip or stop (bob-cli-105.10).
  const recurringLine = "- [ ] #task Repeat [repeat:: weekly] ^repeat";
  const recurring = makeModel({ content: recurringLine, lineText: recurringLine });
  const cancel = recurring.rows.find((row) => row.id === "cancel");
  assert.equal(cancel.enabled, true);
  assert.equal(cancel.label, "Skip or stop");
  assert.equal(cancel.detail, "Skip this occurrence · or stop repeating");
  assert.equal(cancel.unavailableReason, null);
  assert.equal(key(recurring, "x").type, "open-action");
  assert.equal(key(recurring, "x").action, "cancel");

  // A batch holding a recurring row refuses: it never ends a series.
  const plainLine = "- [ ] #task Plain ^plain";
  const batch = makeModel({
    content: `${recurringLine}\n${plainLine}`,
    lineText: recurringLine,
    taskSession: {
      valid: true,
      explicit: true,
      targets: [
        { line: 0, rawLine: recurringLine },
        { line: 1, rawLine: plainLine },
      ],
    },
  });
  assert.equal(batch.session.type, "counted");
  const batchCancel = batch.rows.find((row) => row.id === "cancel");
  assert.equal(batchCancel.enabled, false);
  assert.match(batchCancel.unavailableReason, /^Repeats — skip or stop it from the Task Card/);
  assert.equal(key(batch, "x").type, "unavailable");

  const blocked = makeModel({
    content: "- [?] #task Waiting ^waiting",
    lineText: "- [?] #task Waiting ^waiting",
  });
  const lane = blocked.rows.find((row) => row.id === "lane");
  assert.equal(lane.enabled, false);
  assert.equal(lane.unavailableReason, "Blocked is derived");
  assert.equal(key(blocked, "n", { altKey: true }).type, "unavailable");
});

test("unprioritized single task recommends assign P1 with dated preview", () => {
  const config = buildConfig();
  const content = "- [ ] #task Fresh [scheduled:: 2026-10-01] ^fresh";
  const model = helpers.planTaskCard({
    config,
    content,
    lineText: content,
    cursorLine: 0,
    baseDate: new Date(2026, 8, 30),
    random: () => 0,
  });
  const rec = model.recommendation;
  assert.ok(rec);
  assert.equal(rec.kind, "single");
  assert.equal(rec.source.kind, "assign");
  assert.equal(rec.source.level.label, "P1");
  assert.equal(rec.preview.action, "P0 → P1");
  assert.equal(rec.preview.meta, "no priority");
  assert.equal(rec.preview.footerLabel, "Set P1");
  assert.match(rec.preview.ariaLabel, /Ctrl\+Enter: set P1 \(no priority\)/);
  assert.equal(rec.effects.assign, 1);
  const mixed = helpers.planTaskCard({
    config,
    content: [
      "- [ ] #task A [priority:: medium] [scheduled:: 2026-10-01] ^a",
      "- [ ] #task B [scheduled:: 2026-10-01] ^b",
    ].join("\n"),
    taskSession: {
      valid: true,
      explicit: true,
      targets: [
        { line: 0, rawLine: "- [ ] #task A [priority:: medium] [scheduled:: 2026-10-01] ^a" },
        { line: 1, rawLine: "- [ ] #task B [scheduled:: 2026-10-01] ^b" },
      ],
      content: [
        "- [ ] #task A [priority:: medium] [scheduled:: 2026-10-01] ^a",
        "- [ ] #task B [scheduled:: 2026-10-01] ^b",
      ].join("\n"),
    },
    baseDate: new Date(2026, 8, 30),
    random: () => 0,
  });
  assert.ok(mixed.recommendation);
  assert.equal(mixed.recommendation.effects.assign, 1);
});

// Blocked-reason header (bob-cli-ft task_card): canned api.blockMarks v1
// models keep these header tests independent of the ledger classifier,
// which owns its own vectors. The view tests run the same header through
// the real api.
function stubBlockMarkModel(mark) {
  const calls = [];
  return {
    calls,
    api: {
      version: 1,
      model: (lineText, options) => {
        calls.push({ lineText, options });
        return mark;
      },
      render: () => null,
    },
  };
}

const BLOCKED_DEP_MARK = Object.freeze({
  key: "dep",
  family: "held",
  digit: null,
  more: "p3",
  reasons: Object.freeze([
    Object.freeze({ kind: "dep", key: "dep", text: "Finish the battery" }),
    Object.freeze({ kind: "date", key: "p3", text: "2026-12-20" }),
  ]),
  tooltip: "Blocked · after Finish the battery\nCtrl+Shift+B to edit prerequisites\nAlso scheduled Sun, Dec 20 · in 49 days",
});

const BLOCKED_MARKS_BY_FAMILY = Object.freeze({
  dep: BLOCKED_DEP_MARK,
  prj: Object.freeze({
    key: "prj",
    family: "held",
    digit: null,
    more: null,
    reasons: Object.freeze([
      Object.freeze({ kind: "prj", key: "prj", text: "Example" }),
    ]),
    tooltip: "Blocked · via project Example",
  }),
  p2: Object.freeze({
    key: "p2",
    family: "waiting",
    digit: 2,
    more: null,
    reasons: Object.freeze([
      Object.freeze({ kind: "date", key: "p2", text: "2026-11-20" }),
    ]),
    tooltip: "Blocked · P2 deferral · until Fri, Nov 20 · in 19 days\nCtrl+Shift+P to reschedule or change priority",
  }),
  repeat: Object.freeze({
    key: "repeat",
    family: "waiting",
    digit: null,
    more: null,
    reasons: Object.freeze([
      Object.freeze({ kind: "date", key: "repeat", text: "2026-11-02" }),
    ]),
    tooltip: "Recurring · next run Mon, Nov 2 · tomorrow",
  }),
  date: Object.freeze({
    key: "date",
    family: "waiting",
    digit: null,
    more: null,
    reasons: Object.freeze([
      Object.freeze({ kind: "date", key: "date", text: "2026-11-04" }),
    ]),
    tooltip: "Blocked · until Wed, Nov 4 · in 3 days\nCtrl+Shift+P to reschedule",
  }),
  stale: Object.freeze({
    key: "stale",
    family: "stale",
    digit: null,
    more: null,
    reasons: Object.freeze([]),
    tooltip: "Blocked, but no reason is left\nClears on the next reconcile",
  }),
  awaiting: Object.freeze({
    key: "awaiting",
    family: "waiting",
    digit: null,
    more: null,
    reasons: Object.freeze([
      Object.freeze({ kind: "awaiting", key: "awaiting", text: "2026-11-10" }),
    ]),
    tooltip: "Awaiting reply from Ada · nudge Tue, Nov 10 · in 3 days",
  }),
  depOverAwaiting: Object.freeze({
    key: "dep",
    family: "held",
    digit: null,
    more: "awaiting",
    reasons: Object.freeze([
      Object.freeze({ kind: "dep", key: "dep", text: "Finish the battery" }),
      Object.freeze({ kind: "awaiting", key: "awaiting", text: "2026-11-10" }),
    ]),
    tooltip: "Blocked · after Finish the battery\nCtrl+Shift+B to edit prerequisites\nAlso awaiting reply from Ada · nudge Tue, Nov 10 · in 3 days",
  }),
  awaitingNoTooltip: Object.freeze({
    key: "awaiting",
    family: "waiting",
    digit: null,
    more: null,
    reasons: Object.freeze([
      Object.freeze({ kind: "awaiting", key: "awaiting", text: "2026-11-10" }),
    ]),
    tooltip: "",
  }),
});

const BLOCKED_REASON_LINES = Object.freeze({
  dep: Object.freeze(["after Finish the battery", "until Sun, Dec 20 · in 49 days"]),
  prj: Object.freeze(["via project Example"]),
  p2: Object.freeze(["until Fri, Nov 20 · in 19 days"]),
  repeat: Object.freeze(["until Mon, Nov 2 · tomorrow"]),
  date: Object.freeze(["until Wed, Nov 4 · in 3 days"]),
  stale: Object.freeze([]),
  awaiting: Object.freeze(["awaiting reply from Ada · nudge Tue, Nov 10 · in 3 days"]),
  depOverAwaiting: Object.freeze([
    "after Finish the battery",
    "awaiting reply from Ada · nudge Tue, Nov 10 · in 3 days",
  ]),
  awaitingNoTooltip: Object.freeze(["awaiting reply · nudge 2026-11-10"]),
});

function blockedHeaderModel(family) {
  const stub = stubBlockMarkModel(BLOCKED_MARKS_BY_FAMILY[family]);
  const lineText = "- [?] #task D [dependsOn:: x]";
  const model = makeModel({
    content: lineText,
    lineText,
    filePath: "Projects/Example.md",
    blockMarks: stub.api,
  });
  assert.equal(model.header.lane, "BLOCKED");
  assert.equal(stub.calls.length, 1);
  assert.equal(stub.calls[0].lineText, lineText);
  assert.equal(stub.calls[0].options.path, "Projects/Example.md");
  return model.header.blocked;
}

test("task card header stores the block mark and reason lines for each family", () => {
  for (const family of [
    "dep",
    "prj",
    "p2",
    "repeat",
    "date",
    "stale",
    "awaiting",
    "depOverAwaiting",
    "awaitingNoTooltip",
  ]) {
    const blocked = blockedHeaderModel(family);
    assert.ok(blocked, `expected a block mark for ${family}`);
    assert.ok(Object.isFrozen(blocked), `block mark is frozen for ${family}`);
    const mark = BLOCKED_MARKS_BY_FAMILY[family];
    assert.equal(blocked.key, mark.key);
    assert.equal(blocked.family, mark.family);
    assert.equal(blocked.digit, mark.digit);
    assert.equal(blocked.more, mark.more);
    assert.equal(blocked.tooltip, mark.tooltip);
    assert.deepEqual(blocked.reasonLines, BLOCKED_REASON_LINES[family]);
  }
});

test("task card header caps the prerequisite reason lines with a +N overflow", () => {
  const stub = stubBlockMarkModel(Object.freeze({
    key: "dep",
    family: "held",
    digit: null,
    more: null,
    reasons: Object.freeze([
      Object.freeze({ kind: "dep", key: "dep", text: "First" }),
      Object.freeze({ kind: "dep", key: "dep", text: "Second" }),
      Object.freeze({ kind: "dep", key: "dep", text: "Third" }),
      Object.freeze({ kind: "dep", key: "dep", text: "Fourth" }),
    ]),
    tooltip: "Blocked · after First +3\nCtrl+Shift+B to edit prerequisites",
  }));
  const lineText = "- [?] #task D [dependsOn:: a, b, c, d]";
  const model = makeModel({
    content: lineText,
    lineText,
    filePath: "Projects/Example.md",
    blockMarks: stub.api,
  });
  assert.deepEqual(model.header.blocked.reasonLines, [
    "after First",
    "after Second",
    "after Third",
    "+1 more",
  ]);
});

test("task card header keeps a null block mark for batches, other lanes, and fallback", () => {
  const stub = stubBlockMarkModel(BLOCKED_MARKS_BY_FAMILY.dep);
  const counted = makeModel({
    content: "- [?] #task D [dependsOn:: x]\n- [?] #task E [dependsOn:: x]",
    lineText: "- [?] #task D [dependsOn:: x]",
    cursorLine: 0,
    taskSession: {
      valid: true,
      explicit: true,
      targets: [
        { line: 0, rawLine: "- [?] #task D [dependsOn:: x]" },
        { line: 1, rawLine: "- [?] #task E [dependsOn:: x]" },
      ],
    },
    filePath: "Projects/Example.md",
    blockMarks: stub.api,
  });
  assert.equal(counted.session.type, "counted");
  assert.equal(counted.header.lane, "BLOCKED");
  assert.equal(counted.header.blocked, null);
  assert.equal(stub.calls.length, 0);

  const ready = makeModel({
    content: "- [ ] #task Ship report",
    lineText: "- [ ] #task Ship report",
    blockMarks: stub.api,
  });
  assert.equal(ready.header.lane, "READY");
  assert.equal(ready.header.blocked, null);

  const noApi = makeModel({
    content: "- [?] #task D [dependsOn:: x]",
    lineText: "- [?] #task D [dependsOn:: x]",
  });
  assert.equal(noApi.header.lane, "BLOCKED");
  assert.equal(noApi.header.blocked, null);
  assert.ok(noApi.header.chips.includes("BLOCKED"));

  const neutral = makeModel({
    content: "- [?] #task D [dependsOn:: x]",
    lineText: "- [?] #task D [dependsOn:: x]",
    blockMarks: stubBlockMarkModel(null).api,
  });
  assert.equal(neutral.header.blocked, null);
});

test("Tags row sits after Type, opens with g, and reports its detail", () => {
  const model = makeModel();
  const tags = model.rows.find((row) => row.id === "tags");
  assert.ok(tags);
  assert.equal(tags.label, "Tags");
  assert.equal(tags.kind, "property");
  assert.equal(tags.action, "tags");
  assert.equal(tags.enabled, true);
  assert.equal(tags.detail, "none · g to add");
  assert.equal(tags.deletable, false);
  assert.equal(model.availability.tags, true);
  const ordered = helpers.orderedTaskCardRows(model);
  assert.deepEqual(
    ordered.map((row) => row.id),
    ["schedule", "snooze", "repeat", "depends-on", "blocks", "links-to", "linked-from", "review-every", "lane", "theme", "tags", "cancel"],
  );
  const presented = ordered.find((row) => row.id === "tags");
  assert.equal(presented.shortcut, "g");
  assert.equal(presented.detail, "none · g to add");
  const opened = key(model, "g");
  assert.equal(opened.type, "open-action");
  assert.equal(opened.action, "tags");
  assert.equal(opened.rowId, "tags");
  const entered = key({ ...model, selectedRowId: "tags" }, "Enter");
  assert.equal(entered.type, "open-action");
  assert.equal(entered.action, "tags");
  assert.equal(key(model, "g", { repeat: true }).type, "ignored");
  assert.equal(key(model, "g", { ctrlKey: true }), null);
  assert.equal(model.header.tags.text, "Tags none · g to add");
  assert.deepEqual(model.header.tags.parts, []);
});

test("Tags row details present tags, mixed batches, and catalog outages", () => {
  const tagged = makeModel({
    content: "- [ ] #task Ship it #off ^ship",
    lineText: "- [ ] #task Ship it #off ^ship",
  });
  const row = tagged.rows.find((item) => item.id === "tags");
  assert.equal(row.enabled, true);
  assert.equal(row.detail, "#off");
  assert.equal(row.deletable, true);
  assert.equal(tagged.header.tags.text, "Tags #off");
  assert.equal(tagged.header.tags.parts.length, 1);
  assert.equal(tagged.header.tags.parts[0].text, "#off");

  const noReport = makeModel({ taskTagsReport: null });
  const missing = noReport.rows.find((item) => item.id === "tags");
  assert.equal(missing.enabled, false);
  assert.match(missing.unavailableReason, /catalog/i);
  assert.equal(noReport.header.tags, null);
  assert.equal(noReport.availability.tags, false);
});
