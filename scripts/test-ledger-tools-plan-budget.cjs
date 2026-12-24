// Tests for the bob-ledger-tools plan-budget mirror (`docs/plan.md` in
// bob-cli is the authoritative definition; the vectors below encode every
// conformance example from that page verbatim).
const assert = require("node:assert/strict");
const Module = require("node:module");
const test = require("node:test");

class TestMarkdownView {}

class TestPlugin {
  constructor(app) {
    this.app = app;
  }

  addCommand(command) {
    this.commands = this.commands || [];
    this.commands.push(command);
  }

  registerEditorExtension(extension) {
    this.editorExtensions = this.editorExtensions || [];
    this.editorExtensions.push(extension);
  }

  registerEvent(ref) {
    this.registeredEvents = this.registeredEvents || [];
    this.registeredEvents.push(ref);
  }

  registerMarkdownCodeBlockProcessor(language, handler) {
    this.codeBlocks = this.codeBlocks || {};
    this.codeBlocks[language] = handler;
  }

  registerInterval(handle) {
    this.intervals = this.intervals || [];
    this.intervals.push(handle);
    return handle;
  }
}

class TestNotice {
  constructor(message) {
    TestNotice.messages.push(String(message));
  }
}
TestNotice.messages = [];

const originalLoad = Module._load;
Module._load = function loadWithObsidianStubs(request, parent, isMain) {
  if (request === "obsidian") {
    return {
      MarkdownView: TestMarkdownView,
      Notice: TestNotice,
      Platform: { isDesktopApp: true },
      Plugin: TestPlugin,
      normalizePath: (value) => value,
      parseYaml: (text) => JSON.parse(text),
    };
  }
  if (request === "@codemirror/state") {
    return { Prec: { highest: (value) => value } };
  }
  if (request === "@codemirror/view") {
    return {
      EditorView: { updateListener: { of: (listener) => ({ listener }) } },
      keymap: { of: (value) => value },
    };
  }
  return originalLoad.call(this, request, parent, isMain);
};

const LedgerToolsPlugin = require("../plugins/bob-ledger-tools/main.js");
const { helpers } = LedgerToolsPlugin;
Module._load = originalLoad;

const {
  coercePlanCaps,
  computePlanBudget,
  defaultPlanCaps,
  laneBudgetFromTasks,
  loadPlanCaps,
  parsePlanCaps,
  planBlockModel,
  planBlockTargetPath,
} = helpers;

function codes(budget) {
  return budget.warnings.map((warning) => warning.code);
}

function makeApp(overrides = {}) {
  return {
    internalPlugins: { plugins: {} },
    vault: {
      getAbstractFileByPath: () => null,
      cachedRead: () => Promise.resolve(null),
    },
    workspace: {
      on: () => ({}),
      offref: () => {},
      onLayoutReady: () => {},
      getActiveFile: () => null,
    },
    metadataCache: { on: () => ({}) },
    plugins: { plugins: {} },
    ...overrides,
  };
}

// docs/plan.md conformance example 1: merged `BOB + DECKS` next to a
// separate `DECKS` counts DECKS once and raises duplicate_open_pomodoro_name.
test("conformance: merged name with duplicate", () => {
  const budget = computePlanBudget(
    "## Pomodoros\n" +
      "\n" +
      "- [ ] () — BOB + DECKS\n" +
      "    - [[a#^one]]\n" +
      "- [ ] () — DECKS\n" +
      "    - [[b#^two]]\n",
  );
  assert.equal(budget.hasSection, true);
  assert.deepEqual(budget.themeNames, ["BOB", "DECKS"]);
  assert.equal(budget.links.count, 2);
  assert.equal(budget.status, "ok");
  assert.deepEqual(codes(budget), ["duplicate_open_pomodoro_name"]);
  assert.equal(budget.warnings[0].line, 5);
  assert.equal(budget.entries[0].highlight, true);
  assert.equal(budget.entries[1].highlight, false);
});

// docs/plan.md conformance example 2: a struck link, the `^gtd` bridge, a
// link planned twice, an embedded link, and a `#`-marked link.
test("conformance: link forms and exclusions", () => {
  const budget = computePlanBudget(
    "## Pomodoros\n" +
      "\n" +
      "- [ ] () — GOALS\n" +
      "    - [[task#^aaa]] and ~~[[task#^struck]]~~\n" +
      "    - ![[emb#^eee]]\n" +
      "    - [[mark#^mmm]]#\n" +
      "- [ ] () — DECKS\n" +
      "    - [[task#^aaa]]\n" +
      "- [ ] () — PLAN\n" +
      "    - [[#^gtd]]\n",
  );
  assert.equal(budget.links.count, 3);
  assert.equal(budget.status, "ok");
  assert.deepEqual(codes(budget), []);
  const plan = budget.entries.find((entry) => entry.name === "PLAN");
  assert.equal(plan.exempt, true);
  assert.equal(plan.links, 0);
});

// docs/plan.md conformance example 3: unnamed placeholders with and
// without links.
test("conformance: unnamed placeholders", () => {
  const budget = computePlanBudget(
    "## Pomodoros\n" +
      "\n" +
      "- [ ] ()\n" +
      "    - [[solo#^one]]\n" +
      "- [ ] ()\n" +
      "- [ ] () — GOALS\n",
  );
  assert.deepEqual(budget.themeNames, ["(unnamed)", "GOALS"]);
  assert.equal(budget.links.count, 1);
});

test("plan block mirrors Bob's unconfigured-theme lint and suppresses it without a vocabulary", () => {
  const content = [
    "## Pomodoros",
    "",
    "- [ ] () — SNACK",
    "- [ ] () — SNACK + GEAR",
  ].join("\n");
  const configuredModel = planBlockModel({
    content,
    caps: defaultPlanCaps(),
    app: makeApp(),
    themeConfigured: (key) => key !== "snack" && key !== "gear",
    themeSimilarTo: () => ["CHORE"],
  });
  const lint = configuredModel.lints.find(
    (line) => line.includes("theme_not_configured"),
  );
  assert.equal(
    lint,
    "SNACK isn't one of your configured types; did you mean CHORE? (line 3)  theme_not_configured",
  );
  assert.equal(
    configuredModel.lints.some((line) => line.includes("GEAR isn't one")),
    true,
  );

  const noSnapshotModel = planBlockModel({
    content,
    caps: defaultPlanCaps(),
    app: makeApp(),
    themeConfigured: () => null,
  });
  assert.equal(
    noSnapshotModel.lints.some((line) => line.includes("theme_not_configured")),
    false,
  );
});

// docs/plan.md conformance example 4: `### Notes` inside the section.
test("conformance: subheading in the section", () => {
  const budget = computePlanBudget(
    "## Pomodoros\n" +
      "\n" +
      "- [ ] () — GOALS\n" +
      "    - [[task#^aaa]]\n" +
      "\n" +
      "### Notes\n" +
      "\n" +
      "- [[task#^bbb]] is just prose, not a link under GOALS\n",
  );
  assert.equal(budget.links.count, 1);
  assert.deepEqual(codes(budget), ["subheading_in_pomodoros"]);
});

// docs/plan.md conformance example 5: an open `LATER`.
test("conformance: open inventory label", () => {
  const budget = computePlanBudget(
    "## Pomodoros\n" + "\n" + "- [ ] () — LATER\n" + "    - [[task#^aaa]]\n",
  );
  assert.deepEqual(budget.themeNames, ["LATER"]);
  assert.deepEqual(codes(budget), ["inventory_label_open"]);
});

// Type names remain visible without a type-count limit.
test("conformance: many types do not put the plan over budget", () => {
  const budget = computePlanBudget(
    "## Pomodoros\n" +
      "\n" +
      "- [ ] () — ONE\n" +
      "- [ ] () — TWO\n" +
      "- [ ] () — THREE\n" +
      "- [ ] () — FOUR\n",
  );
  assert.deepEqual(budget.themeNames, ["ONE", "TWO", "THREE", "FOUR"]);
  assert.equal(budget.links.count, 0);
  assert.equal(budget.status, "ok");
  assert.deepEqual(codes(budget), []);
});

// docs/plan.md conformance example 7: a `[-]` entry and a completed entry.
test("conformance: cancelled and completed entries", () => {
  const budget = computePlanBudget(
    "## Pomodoros\n" +
      "\n" +
      "- [-] () — GONE\n" +
      "    - [[task#^aaa]]\n" +
      "- [x] () — DONE\n" +
      "    - [[task#^bbb]]\n" +
      "- [ ] () — GOALS\n" +
      "    - [[task#^ccc]]\n",
  );
  assert.deepEqual(budget.themeNames, ["GOALS"]);
  assert.equal(budget.links.count, 1);
});

test("type count does not affect budget status", () => {
  const budget = computePlanBudget(
    "## Pomodoros\n" +
      "\n" +
      "- [ ] () — ONE\n" +
      "- [ ] () — TWO\n" +
      "- [ ] () — THREE\n",
  );
  assert.equal(budget.status, "ok");
  assert.deepEqual(codes(budget), []);
});

test("no Pomodoros section degrades to an empty budget", () => {
  const budget = computePlanBudget("# Notes\n\n- [ ] () — GOALS\n");
  assert.equal(budget.hasSection, false);
  assert.equal(budget.status, "ok");
  assert.deepEqual(budget.themeNames, []);
});

test("fenced code never counts", () => {
  const budget = computePlanBudget(
    "## Pomodoros\n" +
      "\n" +
      "- [ ] () — GOALS\n" +
      "    - [[task#^aaa]]\n" +
      "```\n" +
      "- [[task#^bbb]]\n" +
      "```\n",
  );
  assert.equal(budget.links.count, 1);
});

test("highlight is the first open non-exempt entry; running is the timed one", () => {
  const budget = computePlanBudget(
    "## Pomodoros\n" +
      "\n" +
      "- [ ] () — PLAN\n" +
      "- [ ] (0945-1015) — GOALS\n" +
      "    - [[a#^one]]\n" +
      "- [ ] () — DECKS\n",
  );
  assert.equal(budget.entries[0].exempt, true);
  assert.equal(budget.entries[0].highlight, false);
  assert.equal(budget.entries[1].highlight, true);
  assert.equal(budget.entries[1].running, true);
  assert.equal(budget.entries[1].timeRange, "0945-1015");
  assert.equal(budget.entries[2].running, false);
});

test("coercePlanCaps ignores retired plan keys instead of failing", () => {
  const { caps, invalid } = coercePlanCaps({
    max_now: 20,
    max_themes: 0,
    strict: true,
    maxNext: 7,
  });
  assert.equal(invalid, false);
  assert.equal(caps.maxNext, 7);
  assert.equal(caps.maxPending, 10);
  assert.equal(caps.maxReady, 100);
  assert.equal(Object.hasOwn(caps, "maxThemes"), false);
  assert.equal(Object.hasOwn(caps, "strict"), false);
});

test("parsePlanCaps defaults, overrides, and invalid fallbacks", () => {
  assert.equal(defaultPlanCaps().maxReview, 8);
  for (const value of [0, 1.5, "many"]) {
    assert.deepEqual(parsePlanCaps({ plan: { max_review: value, max_links: 3 } }), defaultPlanCaps());
  }
  assert.deepEqual(defaultPlanCaps().exempt, ["PLAN"]);
  assert.deepEqual(parsePlanCaps(null), defaultPlanCaps());
  assert.deepEqual(parsePlanCaps({}), defaultPlanCaps());
  const caps = parsePlanCaps({
    plan: {
      max_links: 12,
      max_next: 20,
      max_pending: 12,
      max_review: 6,
      exempt: ["GTD", "ADMIN"],
      inventory_labels: ["LATER"],
      reading_theme: "deep   work",
    },
  });
  assert.deepEqual(caps, {
    maxLinks: 12,
    maxNext: 20,
    maxPending: 12,
    maxReview: 6,
    maxReady: 100,
    maxReadyPerNote: 5,
    exempt: ["GTD", "ADMIN"],
    inventoryLabels: ["LATER"],
    readingTheme: "DEEP WORK",
    defaultType: null,
  });
  assert.deepEqual(
    parsePlanCaps({
      plan: {
        max_links: 2.5,
        max_next: "many",
        max_pending: 0,
        exempt: [""],
        inventory_labels: "LATER",
      },
    }),
    defaultPlanCaps(),
  );
});

test("reading theme config defaults to READ, accepts off, and rejects invalid values", () => {
  assert.equal(defaultPlanCaps().readingTheme, "READ");
  assert.equal(
    parsePlanCaps({ plan: { reading_theme: " study  group " } }).readingTheme,
    "STUDY GROUP",
  );
  assert.equal(
    parsePlanCaps({ plan: { readingTheme: " off " } }).readingTheme,
    null,
  );
  const nullValue = coercePlanCaps({ reading_theme: null });
  assert.equal(nullValue.invalid, true);
  assert.equal(nullValue.caps.readingTheme, "READ");
  const listValue = coercePlanCaps({ readingTheme: ["READ"] });
  assert.equal(listValue.invalid, true);
  assert.equal(listValue.caps.readingTheme, "READ");
  assert.equal(coercePlanCaps({ readingTheme: "BUILD + FIX" }).invalid, true);
});

test("reading_type is canonical with reading_theme as the legacy alias", () => {
  assert.equal(
    parsePlanCaps({ plan: { reading_type: " study  group " } }).readingTheme,
    "STUDY GROUP",
  );
  assert.equal(
    parsePlanCaps({ plan: { readingType: " off " } }).readingTheme,
    null,
  );
  const both = coercePlanCaps({ reading_type: "READ", reading_theme: "READ" });
  assert.equal(both.invalid, true);
  assert.deepEqual(both.caps, defaultPlanCaps());
  const mixed = coercePlanCaps({ readingType: "READ", reading_theme: "READ" });
  assert.equal(mixed.invalid, true);
});

test("default_type config stays null without a name and rejects invalid values", () => {
  assert.equal(defaultPlanCaps().defaultType, null);
  assert.equal(
    parsePlanCaps({ plan: { default_type: " chore " } }).defaultType,
    "CHORE",
  );
  assert.equal(
    parsePlanCaps({ plan: { defaultType: " off " } }).defaultType,
    null,
  );
  assert.equal(parsePlanCaps({ plan: { default_type: null } }).defaultType, null);
  assert.equal(parsePlanCaps({ plan: {} }).defaultType, null);
  assert.equal(coercePlanCaps({ default_type: "BUILD + FIX" }).invalid, true);
  assert.equal(coercePlanCaps({ default_type: 7 }).invalid, true);
  const effective = parsePlanCaps({ plan: { default_type: "CHORE" } });
  assert.equal(effective.readingTheme, "READ");
});

function laneTask(overrides = {}) {
  return {
    status: { type: "TODO", name: "Todo", symbol: " " },
    tags: [],
    path: "notes/a.md",
    ...overrides,
  };
}

test("loadPlanCaps falls back to defaults without fs", () => {
  const loaded = loadPlanCaps({
    fsModule: null,
    Platform: { isDesktopApp: true },
  });
  assert.deepEqual(loaded.caps, defaultPlanCaps());
  assert.equal(loaded.invalid, false);
});

test("loadPlanCaps falls back to defaults on mobile", () => {
  const loaded = loadPlanCaps({
    fsModule: { readFileSync: () => "{}" },
    Platform: { isDesktopApp: false },
  });
  assert.deepEqual(loaded.caps, defaultPlanCaps());
  assert.equal(loaded.invalid, false);
});

test("loadPlanCaps reads plan: and flags invalid values", () => {
  const good = loadPlanCaps({
    fsModule: {
      readFileSync: () =>
        JSON.stringify({ plan: { max_links: 9 } }),
    },
    parseYaml: (text) => JSON.parse(text),
    Platform: { isDesktopApp: true },
    configPath: "/cfg/bob/config.yml",
  });
  assert.equal(good.caps.maxLinks, 9);
  assert.equal(good.invalid, false);
  assert.equal(good.configPath, "/cfg/bob/config.yml");

  const badReading = loadPlanCaps({
    fsModule: {
      readFileSync: () => JSON.stringify({ plan: { reading_theme: ["READ"] } }),
    },
    parseYaml: (text) => JSON.parse(text),
    Platform: { isDesktopApp: true },
    configPath: "/cfg/bob/reading-theme.yml",
  });
  assert.equal(badReading.invalid, true);
  assert.equal(badReading.caps.readingTheme, "READ");

  const missing = loadPlanCaps({
    fsModule: {
      readFileSync: () => {
        const error = new Error("no such file");
        error.code = "ENOENT";
        throw error;
      },
    },
    parseYaml: (text) => JSON.parse(text),
    Platform: { isDesktopApp: true },
  });
  assert.deepEqual(missing.caps, defaultPlanCaps());
  assert.equal(missing.invalid, false);
});

test("planBlockTargetPath prefers the containing daily note", () => {
  assert.equal(
    planBlockTargetPath({}, "2026/20260930.md"),
    "2026/20260930.md",
  );
  const fallback = planBlockTargetPath({}, "dash.md");
  assert.match(fallback, /^\d{4}\/\d{8}\.md$/);
});

test("planBlockModel degrades to placeholders, never an error", () => {
  const model = planBlockModel({ content: null, tasks: null, today: new Date() });
  assert.equal(model.planText, "TODAY –");
  assert.equal(model.nextText, "NEXT –");
  assert.equal(model.pendingText, "PENDING –");
  assert.equal(model.themesText, "");
  assert.deepEqual(model.lints, []);
  assert.equal(model.over, false);
});

test("planBlockModel renders chips, themes, and lints", () => {
  const tasks = [
    laneTask({
      description: "nexted",
      status: { type: "ON_HOLD", name: "Next", symbol: "*" },
      blockLink: " ^aaa",
      path: "a.md",
    }),
    laneTask({
      description: "pending",
      status: { type: "IN_PROGRESS", name: "In Progress", symbol: "/" },
      blockLink: " ^bbb",
      path: "a.md",
    }),
  ];
  const model = planBlockModel({
    content: "## Pomodoros\n\n- [ ] () — GOALS\n    - [[a#^aaa]]\n",
    tasks,
    today: new Date(2026, 8, 30),
    caps: defaultPlanCaps(),
    sourcePath: "2026/20260930.md",
    app: {},
    isToday: (task) => task.blockLink === " ^aaa",
  });
  assert.equal(model.planText, "TODAY 1/10");
  // Linked Next is TODAY: the daily badge follows the dashboard section.
  assert.equal(model.nextText, "NEXT 0/15");
  assert.equal(model.next.count, 1);
  assert.equal(model.nextModel.section, 0);
  assert.equal(model.pendingText, "PENDING 1/10");
  assert.equal(model.themesText, "★ GOALS");
  assert.equal(model.over, false);
});

test("planBlockModel adds lane cap lints when a lane is over", () => {
  const tasks = Array.from({ length: 16 }, (_, index) =>
    laneTask({
      description: `next ${index}`,
      status: { type: "ON_HOLD", name: "Next", symbol: "*" },
    }),
  );
  const model = planBlockModel({
    content: "## Pomodoros\n\n- [ ] () — GOALS\n",
    tasks,
    today: new Date(2026, 8, 30),
    caps: defaultPlanCaps(),
  });
  // Whole-lane excess keeps its lint; it does not mark the ledger over.
  assert.equal(model.over, false);
  assert.equal(model.budget.status, "ok");
  assert.equal(model.nextText, "NEXT 16/15");
  assert.equal(model.nextModel.over, true);
  assert.ok(
    model.lints.some((lint) => lint.endsWith("next_cap_exceeded")),
    `expected a next_cap_exceeded lint, got ${JSON.stringify(model.lints)}`,
  );
  assert.match(
    model.lints[0],
    /NEXT has 16\/15 tasks; release some with Alt\+N/,
  );
});

test("plugin exposes the versioned api and registers the bob-plan block", async () => {
  const files = {
    "2026/20260930.md": "## Pomodoros\n\n- [ ] () — GOALS\n    - [[a#^aaa]]\n",
  };
  const app = makeApp({
    vault: {
      getAbstractFileByPath: (path) =>
        files[path] ? { path } : null,
      cachedRead: (file) => Promise.resolve(files[file.path] || null),
    },
    plugins: {
      plugins: {
        "obsidian-tasks-plugin": {
          getTasks: () => [
            laneTask({
              description: "nexted",
              status: { type: "ON_HOLD", name: "Next", symbol: "*" },
            }),
          ],
        },
      },
    },
  });
  const plugin = new LedgerToolsPlugin(app, {});
  const savedXdg = process.env.XDG_CONFIG_HOME;
  process.env.XDG_CONFIG_HOME = "/definitely/missing/bob-plan-test";
  try {
    plugin.onload();
    assert.equal(plugin.api.version, 3);
    assert.equal(plugin.api.relationIndex.version, 2);
    assert.equal(plugin.api.relationIndex.ready(), false);
    assert.deepEqual(plugin.api.relationIndex.outgoing("notes/missing.md", "missing"), []);
    assert.equal(plugin.api.nowBudget, undefined);
    assert.deepEqual(plugin.api.caps(), defaultPlanCaps());
    assert.equal(typeof plugin.codeBlocks["bob-plan"], "function");

    const sync = plugin.api.planBudget({ content: files["2026/20260930.md"] });
    assert.equal(sync.themeNames.join(","), "GOALS");

    const asyncBudget = await plugin.api.planBudget({
      path: "2026/20260930.md",
    });
    assert.equal(asyncBudget.themeNames.join(","), "GOALS");

    assert.equal(plugin.api.nextBudget().count, 1);
    assert.equal(plugin.api.pendingBudget().count, 0);
    assert.deepEqual(plugin.api.todayKeys(), []);

    plugin.onunload();
    assert.equal(plugin.planBlockViews.size, 0);
  } finally {
    if (savedXdg === undefined) {
      delete process.env.XDG_CONFIG_HOME;
    } else {
      process.env.XDG_CONFIG_HOME = savedXdg;
    }
  }
});

test("invalid plan block falls back to full defaults", () => {
  for (const block of [
    { exempt: "GTD" },
    { exempt: ["GTD", 7] },
  ]) {
    const { caps, invalid } = coercePlanCaps(block);
    assert.equal(invalid, true);
    assert.deepEqual(caps, defaultPlanCaps());
  }
});

test("entries require column-0 dash-space with one status char", () => {
  for (const content of [
    "## Pomodoros\n\n- [] — GOALS\n    - [[a#^one]]\n",
    "## Pomodoros\n\n-\t[ ] — GOALS\n    - [[a#^one]]\n",
    "## Pomodoros\n\n- [ab] — GOALS\n    - [[a#^one]]\n",
  ]) {
    const budget = computePlanBudget(content);
    assert.equal(budget.links.count, 0, content);
  }
});

test("crlf line endings split like lf", () => {
  const lf = computePlanBudget("## Pomodoros\n\n- [ ] () — GOALS\n    - [[a#^one]]\n");
  const crlf = computePlanBudget("## Pomodoros\r\n\r\n- [ ] () — GOALS\r\n    - [[a#^one]]\r\n");
  assert.deepEqual(crlf, lf);
});

test("conformance: empty target means the daily note", () => {
  const content =
    "## Pomodoros\n\n- [ ] () — GOALS\n" +
    "    - [[#^aaa]]\n" +
    "    - [[2026/20260930#^aaa]]\n" +
    "    - [[20260930#^aaa]]\n";
  const budget = computePlanBudget(content, undefined, "2026/20260930.md");
  assert.equal(budget.links.count, 1);
  assert.equal(budget.entries[0].links, 1);
});

test("lane predicate matches hide subtags, case, and non-task", () => {
  const today = new Date(2026, 8, 30);
  const base = (overrides = {}) => ({
    description: "lane task",
    tags: ["#task"],
    path: "notes/a.md",
    status: { type: "ON_HOLD", name: "Next", symbol: "*" },
    isBlocked: () => false,
    ...overrides,
  });
  const tasks = [
    base({ tags: ["#task", "#hide/x"] }),
    base({ tags: ["#task", "#Hide"] }),
    base({ path: "Notes/_TEMPLATES/x.md" }),
    base({ path: "notes/_CONFLICTS/a.md" }),
    base({ status: { type: "NON_TASK", name: "Note" } }),
    base(),
  ];
  const budget = laneBudgetFromTasks(tasks, today, undefined, "next");
  assert.equal(budget.count, 1);
});

test("planBlockModel daily badges follow dashboard section counts", () => {
  const day = new Date(2026, 8, 30);
  const nextTasks = (section, todayCount) =>
    Array.from({ length: section + todayCount }, (_, index) =>
      laneTask({
        path: `notes/n${index}.md`,
        blockLink: ` ^n${index}`,
        status: { type: "ON_HOLD", name: "Next", symbol: "*" },
      }),
    );
  const pendingTasks = (section, todayCount) =>
    Array.from({ length: section + todayCount }, (_, index) =>
      laneTask({
        path: `notes/p${index}.md`,
        blockLink: ` ^p${index}`,
        status: { type: "IN_PROGRESS", name: "In Progress", symbol: "/" },
      }),
    );
  const modelOf = (tasks, isToday, caps) =>
    planBlockModel({
      content: "## Pomodoros\n\n- [ ] () — GOALS\n",
      tasks,
      today: day,
      caps: caps || defaultPlanCaps(),
      sourcePath: "2026/20260930.md",
      app: {},
      isToday,
    });
  const screenshotNext = modelOf(nextTasks(10, 7), (task) => {
    const n = Number(String(task.blockLink).replace(" ^n", ""));
    return n >= 10;
  });
  assert.equal(screenshotNext.nextText, "NEXT 10/15");
  assert.equal(screenshotNext.next.count, 17);
  assert.equal(screenshotNext.nextModel.over, false);
  assert.equal(screenshotNext.over, false);
  assert.equal(screenshotNext.next.over, true);
  assert.equal(
    screenshotNext.lints.some((lint) => lint.endsWith("next_cap_exceeded")),
    false,
  );
  const screenshotPending = modelOf(pendingTasks(4, 4), (task) => {
    const n = Number(String(task.blockLink).replace(" ^p", ""));
    return n >= 4;
  });
  assert.equal(screenshotPending.pendingText, "PENDING 4/10");
  assert.equal(screenshotPending.pending.count, 8);
  assert.equal(screenshotPending.pendingModel.over, false);
  assert.deepEqual(screenshotPending.lints, []);
  const pendingLaneOver = modelOf(pendingTasks(4, 7), (task) => {
    const n = Number(String(task.blockLink).replace(" ^p", ""));
    return n >= 4;
  });
  assert.equal(pendingLaneOver.pendingText, "PENDING 4/10");
  assert.equal(pendingLaneOver.pending.count, 11);
  assert.equal(pendingLaneOver.pending.over, true);
  assert.equal(pendingLaneOver.pendingModel.over, false);
  assert.equal(
    pendingLaneOver.lints.some((lint) => lint.endsWith("pending_cap_exceeded")),
    false,
  );
  const atCap = modelOf(nextTasks(15, 1), (task) => {
    const n = Number(String(task.blockLink).replace(" ^n", ""));
    return n >= 15;
  });
  assert.equal(atCap.nextText, "NEXT 15/15");
  assert.equal(atCap.nextModel.over, false);
  assert.equal(
    atCap.lints.some((lint) => lint.endsWith("next_cap_exceeded")),
    false,
  );
  const sectionOver = modelOf(nextTasks(16, 0), () => false);
  assert.equal(sectionOver.nextText, "NEXT 16/15");
  assert.equal(sectionOver.nextModel.over, true);
  assert.match(sectionOver.lints[0], /NEXT has 16\/15 tasks; release some with Alt\+N/);
  const screenshotPendingWholeLane = modelOf(
    pendingTasks(5, 4),
    (task) => Number(String(task.blockLink).replace(" ^p", "")) >= 5,
    { maxPending: 8, maxNext: 16 },
  );
  assert.equal(screenshotPendingWholeLane.pendingText, "PENDING 5/8");
  assert.equal(screenshotPendingWholeLane.pending.count, 9);
  assert.equal(screenshotPendingWholeLane.pending.over, true);
  assert.equal(
    screenshotPendingWholeLane.lints.some((lint) => lint.endsWith("pending_cap_exceeded")),
    false,
  );
  const empty = modelOf([], () => false, { maxNext: 20, maxPending: 8 });
  assert.equal(empty.nextText, "NEXT 0/20");
  assert.equal(empty.pendingText, "PENDING 0/8");
});

test("planBlockModel keeps a supplied unavailable dashboard budget", () => {
  const tasks = Array.from({ length: 16 }, (_, index) =>
    laneTask({
      description: `next ${index}`,
      status: { type: "ON_HOLD", name: "Next", symbol: "*" },
    }),
  );
  const unavailable = {
    section: null,
    lane: null,
    count: null,
    cap: 15,
    over: false,
    today: null,
  };
  const model = planBlockModel({
    content: "## Pomodoros\n\n- [ ] () — GOALS\n",
    tasks,
    today: new Date(2026, 8, 30),
    caps: defaultPlanCaps(),
    isToday: () => false,
    nextDashboard: unavailable,
    pendingDashboard: unavailable,
  });
  assert.equal(model.nextText, "NEXT –");
  assert.equal(model.pendingText, "PENDING –");
  assert.equal(model.nextModel.placeholder, true);
  assert.equal(model.nextModel.over, false);
  assert.equal(model.next.count, 16);
  assert.equal(model.next.over, true);
  assert.equal(
    model.lints.some((lint) => /(?:next|pending)_cap_exceeded$/.test(lint)),
    false,
  );
});

test("work tones: TODAY override and unavailable stay neutral in planBlockModel", () => {
  const { todayBadgeTone, workBadgeTone } = helpers;
  assert.equal(todayBadgeTone({ hasSection: false }), null);
  const model = planBlockModel({
    content: "## Pomodoros\n\n- [ ] () — A\n    - [[x#^one]]\n",
    tasks: [],
    today: new Date(2026, 9, 10),
    caps: defaultPlanCaps(),
    sourcePath: "2026/20261010.md",
    app: null,
    isToday: () => false,
  });
  assert.equal(model.todayTone, "blue");
  assert.equal(model.nextModel.tone, workBadgeTone(model.nextModel.section, model.nextModel.cap));
  assert.equal(model.pendingModel.tone, workBadgeTone(model.pendingModel.section, model.pendingModel.cap));
});

test("plan budget off-clock: pure option semantics", () => {
  const content =
    "## Pomodoros\n\n- [ ] () — ONE\n    - [[task#^aaa]]\n" +
    "- [ ] () — TWO\n    - [[task#^aaa]]\n    - [[other#^bbb]]\n";
  const calls = [];
  const budget = computePlanBudget(content, undefined, null, {
    isOffClockLink: (target, blockId) => {
      calls.push([target, blockId]);
      return target === "other";
    },
  });
  assert.equal(budget.links.count, 1);
  assert.equal(budget.links.offClock, 1);
  assert.deepEqual(
    budget.entries.map((entry) => entry.links),
    [1, 1],
  );
  calls.sort();
  assert.deepEqual(calls, [
    ["other", "bbb"],
    ["task", "aaa"],
  ]);

  const unchanged = computePlanBudget(content);
  assert.equal(unchanged.links.count, 2);
  assert.equal(unchanged.links.offClock, 0);

  const throwing = computePlanBudget(content, undefined, null, {
    isOffClockLink: () => {
      throw new Error("no vault yet");
    },
  });
  assert.equal(throwing.links.count, 2);
  assert.equal(throwing.links.offClock, 0);

  const exempt = computePlanBudget(
    "## Pomodoros\n\n- [ ] () — PLAN\n    - [[task#^aaa]]\n" +
      "- [ ] () — GOALS\n    - [[task#^bbb]]\n",
    undefined,
    null,
    {
      isOffClockLink: (target, blockId) => {
        assert.notEqual(blockId, "aaa");
        return false;
      },
    },
  );
  assert.equal(exempt.links.count, 1);
  assert.equal(exempt.links.offClock, 0);
});

test("planBlockModel tooltip names off-clock links", () => {
  const model = planBlockModel({
    content:
      "## Pomodoros\n\n- [ ] () — GOALS\n    - [[task#^aaa]]\n    - [[task#^bbb]]\n",
    tasks: [],
    today: new Date(2026, 10, 5),
    caps: defaultPlanCaps(),
    isToday: () => false,
  });
  assert.equal(model.planTitle, "GOALS 2");

  const offClocked = planBlockModel({
    content:
      "## Pomodoros\n\n- [ ] () — GOALS\n    - [[task#^aaa]]\n    - [[task#^bbb]]\n",
    tasks: [],
    today: new Date(2026, 10, 5),
    caps: defaultPlanCaps(),
    isToday: () => false,
    isOffClockLink: (target) => target === "task",
  });
  assert.equal(offClocked.budget.links.count, 0);
  assert.equal(offClocked.budget.links.offClock, 2);
  assert.equal(offClocked.planTitle, "GOALS 0 · 2 off-clock uncapped");

  const unnamed = planBlockModel({
    content: "## Pomodoros\n\n- [ ] ()\n    - [[task#^aaa]]\n",
    tasks: [],
    today: new Date(2026, 10, 5),
    caps: defaultPlanCaps(),
    isToday: () => false,
    isOffClockLink: () => true,
  });
  assert.equal(unnamed.planTitle, "(unnamed) 0 · 1 off-clock uncapped");
});

test("api.planBudget budgets content with the off-clock predicate", async () => {
  const plugin = Object.create(LedgerToolsPlugin.prototype);
  plugin.app = makeApp();
  plugin.planBudgetOffClockPredicate = () => () => false;
  const budget = await plugin.planBudgetForCallers({
    content: "## Pomodoros\n\n- [ ] () — GOALS\n    - [[task#^aaa]]\n",
    path: "2026/20261105.md",
  });
  assert.equal(budget.links.count, 1);
  assert.equal(budget.links.offClock, 0);
});
