// Tests for the nav-counting phase (bob-cli-3v.3): exact explicit-keep
// counting in bob-navigation-hotkeys. Single, counted, and Task Link
// refreshes resolve exactly against the pre-write queue and stamp through
// the sole increment helper `api.freshness.keepLine`; every other explicit
// keep stamps uncounted and preserves the streak. No card interception
// exists yet: counting ships while the decision card does not.
// `docs/freshness.md` §2a is authoritative for eligibility.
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
    return ref;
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

const notices = [];
class TestNotice {
  constructor(message) {
    notices.push(String(message));
  }
}
function clearNotices() {
  notices.length = 0;
}

const originalLoad = Module._load;
Module._load = function loadWithObsidianStubs(request, parent, isMain) {
  if (request === "obsidian") {
    return {
      MarkdownView: TestMarkdownView,
      Modal: class Modal {},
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
    class TestEditorView {}
    TestEditorView.updateListener = { of: (listener) => ({ listener }) };
    return {
      EditorView: TestEditorView,
      keymap: { of: (value) => value },
    };
  }
  return originalLoad.call(this, request, parent, isMain);
};

const NavigationHotkeysPlugin = require("../plugins/bob-navigation-hotkeys/main.js");
const { helpers } = NavigationHotkeysPlugin;
const LedgerToolsPlugin = require("../plugins/bob-ledger-tools/main.js");
const { helpers: ledgerHelpers } = LedgerToolsPlugin;
Module._load = originalLoad;

const DATE = "2026-10-08";
const realKeep = (line, dateText, options) =>
  ledgerHelpers.freshnessKeepLine(line, dateText || DATE, options).line;
const realStamp = (line, dateText) =>
  ledgerHelpers.freshnessStampLine(line, dateText || DATE).line;

function rottenEntry(overrides = {}) {
  return {
    key: "a.md:3",
    path: "a.md",
    line: 3,
    lineNumber: 2,
    text: "Buy milk",
    originalMarkdown:
      "- [ ] #task Buy milk [fresh:: 2026-09-30] [keeps:: 2]",
    blockId: null,
    state: "rotten",
    bucket: "rotten",
    tier: "rotten",
    tierLabel: "ROTTEN",
    lane: "ready",
    fresh: "2026-09-30",
    dueOn: "2026-10-07",
    daysOverdue: 1,
    interval: 7,
    keeps: 2,
    decide: false,
    rank: 1,
    tierRank: 1,
    tierTotal: 1,
    ...overrides,
  };
}

// --- strict eligibility -------------------------------------------------

test("exact eligibility authorizes one due-Ready ROTTEN row", () => {
  const queue = [rottenEntry()];
  const verdict = helpers.matchFreshStampExactEntry(queue, {
    path: "a.md",
    line: 2,
    raw: "- [ ] #task Buy milk [fresh:: 2026-09-30] [keeps:: 2]",
  });
  assert.equal(verdict.ok, true);
  assert.equal(verdict.reason, "ok");
  assert.equal(verdict.entry.keeps, 2);
});

test("exact eligibility authorizes a TICKLER row", () => {
  const queue = [
    rottenEntry({
      key: "b.md:4",
      path: "b.md",
      line: 4,
      originalMarkdown: "- [ ] #task Came back [fresh:: 2026-09-20]",
      state: "resurfaced",
      tier: "tickler",
      lane: "ready",
    }),
  ];
  const verdict = helpers.matchFreshStampExactEntry(queue, {
    path: "b.md",
    line: 3,
    raw: "- [ ] #task Came back [fresh:: 2026-09-20]",
  });
  assert.equal(verdict.ok, true);
});

test("exact eligibility refuses every stale-cache shape", () => {
  const queue = [rottenEntry()];
  const raw = "- [ ] #task Buy milk [fresh:: 2026-09-30] [keeps:: 2]";
  // Right line, wrong raw (edited since the queue read).
  assert.equal(
    helpers.matchFreshStampExactEntry(queue, {
      path: "a.md",
      line: 2,
      raw: "- [ ] #task Buy milk edited",
    }).ok,
    false,
  );
  // Edited text never authorizes, even with the same block ID.
  const withId = rottenEntry({ originalMarkdown: `${raw} ^milk`, blockId: "milk" });
  const edited = "- [ ] #task Buy oat milk [fresh:: 2026-09-30] [keeps:: 2] ^milk";
  for (const line of [2, 4]) {
    const content = [...Array(line).fill(""), edited].join("\n");
    assert.equal(
      helpers.matchFreshStampExactEntry([withId], { path: "a.md", line, raw: edited }, content)
        .ok,
      false,
    );
  }
  // Right raw, wrong line (moved since the queue read): only the live note
  // can confirm the move, and only for the line that really holds the row.
  const moved = { path: "a.md", line: 4, raw };
  const live = ["# Tasks", "", "- [ ] #task Other", "", raw].join("\n");
  assert.equal(helpers.matchFreshStampExactEntry(queue, moved).reason, "missing");
  const hit = helpers.matchFreshStampExactEntry(queue, moved, live);
  assert.equal(hit.ok, true);
  assert.equal(hit.entry, queue[0], "the queue entry and its key stay intact");
  assert.equal(
    helpers.matchFreshStampExactEntry(queue, { ...moved, line: 3 }, live).reason,
    "missing",
  );
  // Wrong path.
  assert.equal(
    helpers.matchFreshStampExactEntry(queue, { path: "zzz.md", line: 2, raw })
      .ok,
    false,
  );
  // Missing row.
  assert.equal(
    helpers.matchFreshStampExactEntry(queue, {
      path: "a.md",
      line: 2,
      raw: "- [ ] #task Missing",
    }).ok,
    false,
  );
  // Ambiguous rows never authorize.
  const doubled = [rottenEntry(), rottenEntry()];
  assert.deepEqual(
    helpers.matchFreshStampExactEntry(doubled, {
      path: "a.md",
      line: 2,
      raw,
    }).reason,
    "ambiguous",
  );
});

test("identical queue rows authorize only a unique same-line hit", () => {
  const raw = ROTTEN_LINE;
  const queue = [
    rottenEntry({ key: "a.md:1", line: 1 }),
    rottenEntry({ key: "a.md:3", line: 3 }),
  ];
  const live = [raw, "", raw, "", raw].join("\n");
  const at = (line) =>
    helpers.matchFreshStampExactEntry(queue, { path: "a.md", line, raw }, live);
  assert.equal(at(0).entry.key, "a.md:1");
  assert.equal(at(2).entry.key, "a.md:3");
  assert.equal(at(4).reason, "ambiguous");
});

test("exact eligibility authorizes due rows on every rung and refuses the rest", () => {
  const raw = "- [ ] #task Buy milk [fresh:: 2026-09-30] [keeps:: 2]";
  const ref = { path: "a.md", line: 2, raw };
  for (const [lane, tier] of [["pending", "pending"], ["next", "next"], ["ready", "rotten"], ["ready", "tickler"]]) {
    assert.equal(
      helpers.matchFreshStampExactEntry([rottenEntry({ lane, tier })], ref).ok,
      true,
      `${lane}/${tier} authorizes`,
    );
  }
  assert.equal(
    helpers.matchFreshStampExactEntry(
      [rottenEntry({ lane: "ready", tier: "new", state: "new" })],
      ref,
    ).reason,
    "tier",
  );
  // A lane row outside its rung's due tier refuses with `tier`.
  assert.equal(
    helpers.matchFreshStampExactEntry(
      [rottenEntry({ lane: "pending", tier: "next" })],
      ref,
    ).reason,
    "tier",
  );
  assert.equal(
    helpers.matchFreshStampExactEntry(
      [rottenEntry({ lane: "ready", tier: "pending" })],
      ref,
    ).reason,
    "tier",
  );
  // Tracker tiers never decide: PROJECTS and REFERENCES rows refuse
  // with `tier`, like NEW.
  assert.equal(
    helpers.matchFreshStampExactEntry(
      [rottenEntry({ lane: "ready", tier: "projects", state: "new" })],
      ref,
    ).reason,
    "tier",
  );
  // Legacy v3 rows without a lane never authorize.
  assert.equal(
    helpers.matchFreshStampExactEntry(
      [rottenEntry({ lane: undefined, tier: undefined })],
      ref,
    ).reason,
    "lane",
  );
});

test("legacy refs still match line-only while exact refuses", () => {
  const queue = [rottenEntry()];
  const legacy = helpers.matchFreshStampRefs(queue, [
    { path: "a.md", line: 2, raw: "- [ ] #task Buy milk edited" },
  ]);
  assert.deepEqual(legacy.keys, ["a.md:3"]);
  assert.equal(
    helpers.matchFreshStampExactEntry(queue, {
      path: "a.md",
      line: 2,
      raw: "- [ ] #task Buy milk edited",
    }).ok,
    false,
  );
});

// --- keeps support gate ---------------------------------------------------

test("keeps support needs namespace v5 with keepLine", () => {
  assert.equal(helpers.freshnessSupportsKeeps(null), false);
  assert.equal(helpers.freshnessSupportsKeeps({}), false);
  assert.equal(
    helpers.freshnessSupportsKeeps({ version: 4, keepLine: () => {} }),
    false,
  );
  assert.equal(helpers.freshnessSupportsKeeps({ version: 5 }), false);
  assert.equal(
    helpers.freshnessSupportsKeeps({ version: 5, keepLine: () => {} }),
    true,
  );
});

test("decay decisions need namespace v6 with keepLine", () => {
  assert.equal(helpers.freshnessSupportsDecayDecisions(null), false);
  assert.equal(helpers.freshnessSupportsDecayDecisions({}), false);
  assert.equal(
    helpers.freshnessSupportsDecayDecisions({
      version: 5,
      keepLine: () => {},
    }),
    false,
  );
  assert.equal(helpers.freshnessSupportsDecayDecisions({ version: 6 }), false);
  assert.equal(
    helpers.freshnessSupportsDecayDecisions({
      version: 6,
      keepLine: () => {},
    }),
    true,
  );
});

// --- per-target decisions ---------------------------------------------------

test("batch forwards per-target counted decisions to the stamper", () => {
  const seen = [];
  const stamper = (line, dateText, decision) => {
    seen.push({ ...decision });
    return `${line} [fresh:: ${dateText}]`;
  };
  const content = ["- [ ] #task A", "- [ ] #task B"].join("\n");
  const plan = helpers.planFreshStampBatch(
    content,
    [
      { line: 0, path: "a.md", raw: "- [ ] #task A", counted: true },
      { line: 1, path: "a.md", raw: "- [ ] #task B", counted: false },
    ],
    stamper,
    DATE,
  );
  assert.equal(plan.ok, true);
  assert.deepEqual(
    seen.map((decision) => decision.counted),
    [true, false],
  );
  assert.equal(plan.stamped[0].counted, true);
  assert.equal(plan.stamped[1].counted, false);
});

test("batch keeps legacy index targets uncounted", () => {
  const seen = [];
  const plan = helpers.planFreshStampBatch(
    "- [ ] #task A",
    [0],
    (line, dateText, decision) => {
      seen.push({ ...decision });
      return line;
    },
    DATE,
  );
  assert.equal(plan.ok, true);
  assert.equal(seen[0].counted, false);
  assert.equal(plan.stamped[0].counted, false);
});

test("a throwing stamper refuses the batch with no partial write", () => {
  const content = ["- [ ] #task A", "- [ ] #task B"].join("\n");
  const plan = helpers.planFreshStampBatch(
    content,
    [
      { line: 0, path: "a.md", raw: "- [ ] #task A", counted: true },
      { line: 1, path: "a.md", raw: "- [ ] #task B", counted: true },
    ],
    () => {
      throw new Error("keepLine unavailable");
    },
    DATE,
  );
  assert.equal(plan.ok, false);
  assert.equal(plan.refusal, "stamp");
  assert.equal(plan.content, content);
  assert.deepEqual(plan.stamped, []);
  assert.equal(
    helpers.freshStampRefusalNotice("stamp"),
    "Could not update task; no tasks were updated",
  );
});

// --- keeps parsing and notice tail ------------------------------------------

test("parseKeepsCount reads the first valid value only", () => {
  assert.equal(helpers.parseKeepsCount("- [ ] #task T"), 0);
  assert.equal(
    helpers.parseKeepsCount("- [ ] #task T [keeps:: 2]"),
    2,
  );
  assert.equal(
    helpers.parseKeepsCount("- [ ] #task T (keeps:: 3)"),
    3,
  );
  assert.equal(
    helpers.parseKeepsCount("- [ ] #task T [keeps:: x] [keeps:: 2]"),
    2,
  );
  assert.equal(helpers.parseKeepsCount("- [ ] #task T [keeps:: 0]"), 0);
  assert.equal(helpers.parseKeepsCount("- [ ] #task T [keeps:: 1000]"), 0);
});

test("countFreshStampKept measures actual increments only", () => {
  assert.equal(
    helpers.countFreshStampKept([
      {
        counted: true,
        before: "- [ ] #task T [fresh:: 2026-09-30] [keeps:: 2]",
        after: "- [ ] #task T [fresh:: 2026-10-08] [keeps:: 3]",
      },
    ]),
    1,
  );
  // Uncounted preserves and same-day counted preserves never inflate.
  assert.equal(
    helpers.countFreshStampKept([
      {
        counted: false,
        before: "- [ ] #task T [fresh:: 2026-09-30] [keeps:: 2]",
        after: "- [ ] #task T [fresh:: 2026-10-08] [keeps:: 2]",
      },
      {
        counted: true,
        before: "- [ ] #task T [fresh:: 2026-10-08] [keeps:: 2]",
        after: "- [ ] #task T [fresh:: 2026-10-08] [keeps:: 2]",
      },
    ]),
    0,
  );
  // First keeps and saturation at 999 count.
  assert.equal(
    helpers.countFreshStampKept([
      {
        counted: true,
        before: "- [ ] #task T [fresh:: 2026-09-30]",
        after: "- [ ] #task T [fresh:: 2026-10-08] [keeps:: 1]",
      },
      {
        counted: true,
        before: "- [ ] #task T [fresh:: 2026-09-30] [keeps:: 999]",
        after: "- [ ] #task T [fresh:: 2026-10-08] [keeps:: 999]",
      },
    ]),
    2,
  );
});

test("fresh stamp notice tails kept increments without promises", () => {
  assert.equal(
    helpers.buildFreshStampNotice({
      changed: 1,
      dueAfter: 22,
      newAfter: 3,
      refreshedAfter: 13,
      budget: null,
      kept: 1,
    }),
    "Fresh ✓ 1 task · 22 due (3 new) · ✓ 13 today · kept 1×",
  );
  assert.equal(
    helpers.buildFreshStampNotice({
      changed: 1,
      dueAfter: 22,
      newAfter: 3,
      refreshedAfter: 13,
      budget: null,
    }),
    "Fresh ✓ 1 task · 22 due (3 new) · ✓ 13 today",
  );
  assert.equal(
    helpers.buildFreshStampNotice({
      changed: 1,
      dueAfter: 22,
      newAfter: 3,
      refreshedAfter: 13,
      budget: null,
      kept: 0,
    }),
    "Fresh ✓ 1 task · 22 due (3 new) · ✓ 13 today",
  );
});

test("duplicate source targets dedupe to one write", () => {
  const deduped = helpers.deduplicateFreshStampTargets([
    { path: "a.md", line: 2 },
    { path: "a.md", line: 2 },
    { path: "a.md", line: 3 },
    { path: "b.md", line: 2 },
  ]);
  assert.deepEqual(
    deduped.map((target) => `${target.path}::${target.line}`),
    ["a.md::2", "a.md::3", "b.md::2"],
  );
});

// --- real-handler harness ---------------------------------------------------
// Fake editor + app around the real plugin handlers and the real ledger
// keep/stamp placers: single-note writes go through the editor transaction,
// cross-note writes through the preimage-guarded link path.

// Changes are in original-document coordinates, so apply them bottom-up by
// real line/ch range (a write can insert or delete lines, not only swap one).
function applyTxChanges(state, changes) {
  const sorted = (Array.isArray(changes) ? changes : []).slice().sort(
    (left, right) =>
      right.from.line - left.from.line || right.from.ch - left.from.ch,
  );
  for (const change of sorted) {
    const offset = (position) =>
      state.lines
        .slice(0, position.line)
        .reduce((sum, line) => sum + line.length + 1, 0) + position.ch;
    const text = state.lines.join("\n");
    const end = offset(change.to || change.from);
    state.lines = (
      text.slice(0, offset(change.from)) + String(change.text) + text.slice(end)
    ).split("\n");
  }
}

function makeEditor(initial, cursorLine = 0) {
  const state = {
    lines: String(initial).split("\n"),
    cursor: { line: cursorLine, ch: 0 },
    transactions: [],
    replaceRanges: [],
    valueQueue: [],
  };
  return {
    state,
    getCursor: () => ({ ...state.cursor }),
    getLine: (line) => state.lines[line],
    getValue: () =>
      state.valueQueue.length > 0
        ? state.valueQueue.shift()
        : state.lines.join("\n"),
    transaction: (tx) => {
      state.transactions.push(tx);
      applyTxChanges(state, tx.changes);
    },
    replaceRange: (text, from, to) => {
      state.replaceRanges.push({ text, from, to });
      applyTxChanges(state, [{ from, to, text }]);
    },
    getScrollInfo: () => null,
  };
}

function makePlugin({ filePath, editor, freshness }) {
  const file = { path: filePath, extension: "md", basename: filePath };
  const view = { file, editor };
  const plugin = Object.create(NavigationHotkeysPlugin.prototype);
  plugin.app = {
    plugins: {
      plugins: {
        "bob-ledger-tools": { api: { version: 3, freshness } },
      },
    },
    workspace: { getActiveViewOfType: () => view },
    vault: { getAbstractFileByPath: () => null },
  };
  plugin.reviewAnchor = null;
  plugin.view = view;
  return plugin;
}

function freshnessV5(queue, counts) {
  return {
    version: 5,
    queue: () => queue.map((entry) => ({ ...entry })),
    counts: () => ({ ...counts }),
    stampLine: realStamp,
    setRefreshLine: (line, days, dateText) =>
      ledgerHelpers.freshnessSetRefreshLine(line, days, dateText || DATE).line,
    keepLine: realKeep,
  };
}

function freshnessV6(queue, counts) {
  return { ...freshnessV5(queue, counts), version: 6 };
}

const BASE_COUNTS = {
  due: 23,
  new: 3,
  resurfaced: 0,
  rotten: 0,
  fresh: 0,
  refreshedToday: 12,
  upkeepToday: 12,
  budget: null,
  budgetMet: false,
};

const ROTTEN_LINE = "- [ ] #task Buy milk [fresh:: 2026-09-30] [keeps:: 2]";

test("single Alt+F increments an exact due-Ready ROTTEN task", async () => {
  clearNotices();
  const editor = makeEditor(["# Tasks", "", ROTTEN_LINE].join("\n"), 2);
  const plugin = makePlugin({
    filePath: "a.md",
    editor,
    freshness: freshnessV5([rottenEntry()], BASE_COUNTS),
  });
  const ok = await plugin.refreshTaskFreshness(editor, { keepReason: "", dateText: DATE });
  assert.equal(ok, true);
  assert.equal(
    editor.state.lines[2],
    "- [ ] #task Buy milk [fresh:: 2026-10-08] [keeps:: 3]",
  );
  assert.match(notices[notices.length - 1], /kept 1×/);
  assert.doesNotMatch(notices[notices.length - 1], /next review asks/);
});

test("single Alt+F preserves NEW, lane, and early tasks without counting", async () => {
  const cases = [
    {
      name: "new",
      line: "- [ ] #task Brand new",
      entry: rottenEntry({
        originalMarkdown: "- [ ] #task Brand new",
        state: "new",
        tier: "new",
        lane: "ready",
        fresh: null,
        keeps: 0,
      }),
    },
    {
      name: "early pending lane",
      line: "- [/] #task Waiting [fresh:: 2026-10-07]",
      entry: rottenEntry({
        originalMarkdown: "- [/] #task Waiting [fresh:: 2026-10-07]",
        state: "fresh",
        tier: null,
        bucket: null,
        lane: "pending",
        fresh: "2026-10-07",
        keeps: 0,
      }),
    },
    {
      name: "early ready",
      line: "- [ ] #task Fresh [fresh:: 2026-10-07]",
      entry: rottenEntry({
        originalMarkdown: "- [ ] #task Fresh [fresh:: 2026-10-07]",
        state: "fresh",
        tier: null,
        bucket: null,
        lane: "ready",
        fresh: "2026-10-07",
        keeps: 0,
      }),
    },
  ];
  for (const { name, line, entry } of cases) {
    clearNotices();
    const editor = makeEditor(line, 0);
    const plugin = makePlugin({
      filePath: "a.md",
      editor,
      freshness: freshnessV5([{ ...entry, key: "a.md:1", line: 1 }], BASE_COUNTS),
    });
    const ok = await plugin.refreshTaskFreshness(editor, { keepReason: "", dateText: DATE });
    assert.equal(ok, true, name);
    assert.match(editor.state.lines[0], /\[fresh:: 2026-10-08\]/, name);
    assert.doesNotMatch(editor.state.lines[0], /keeps::/, name);
    assert.doesNotMatch(notices[notices.length - 1], /kept \d+×/, name);
  }
});

test("same-day repeat stays identical and counts nothing", async () => {
  clearNotices();
  const stamped =
    "- [ ] #task Buy milk [fresh:: 2026-10-08] [keeps:: 3]";
  const editor = makeEditor(stamped, 0);
  const plugin = makePlugin({
    filePath: "a.md",
    editor,
    freshness: freshnessV5(
      [
        rottenEntry({
          line: 1,
          originalMarkdown: stamped,
          fresh: DATE,
          keeps: 3,
        }),
      ],
      BASE_COUNTS,
    ),
  });
  const ok = await plugin.refreshTaskFreshness(editor, { keepReason: "", dateText: DATE });
  assert.equal(ok, true);
  assert.equal(editor.state.lines[0], stamped);
  assert.doesNotMatch(notices[notices.length - 1], /kept \d+×/);
});

test("WIP Alt+F without prior fresh stamps with no Work Log prompt", async () => {
  clearNotices();
  const editor = makeEditor("- [/] #task Pending work", 0);
  const plugin = makePlugin({
    filePath: "a.md",
    editor,
    freshness: freshnessV5([], BASE_COUNTS),
  });
  let prompted = false;
  plugin.requestFreshnessRefreshAnswers = async () => {
    prompted = true;
    return { cancelled: false, keepReason: "Should not be asked" };
  };
  const ok = await plugin.refreshTaskFreshness(editor, {
    keepReason: "", dateText: DATE,
    now: new Date(2026, 9, 8, 14, 32),
    workLogStampText: "2026-10-08 14:32",
    summary: "Finished the review",
  });
  assert.equal(ok, true);
  assert.equal(prompted, false);
  assert.equal(editor.state.transactions.length, 1);
  assert.equal(
    editor.state.lines.join("\n"),
    "- [/] #task Pending work [fresh:: 2026-10-08]",
  );
  assert.doesNotMatch(notices[notices.length - 1], /Work Log/);
});

test("uncounted lane refresh stamps quietly with no Work Log", async () => {
  clearNotices();
  const editor = makeEditor(
    ["- [/] #task Pending", "- [*] #task Next"].join("\n"),
    0,
  );
  const plugin = makePlugin({
    filePath: "a.md",
    editor,
    freshness: freshnessV5([], BASE_COUNTS),
  });
  const ok = await plugin.refreshTaskFreshness(editor, {
    keepReason: "", dateText: DATE,
    countExplicit: true,
    additionalTaskCount: 1,
    summary: "Shared work",
  });
  assert.equal(ok, true);
  const after = editor.state.lines.join("\n");
  assert.match(after, /\[\/\] #task Pending \[fresh:: 2026-10-08\]/);
  assert.match(after, /\[\*\] #task Next \[fresh:: 2026-10-08\]/);
  assert.doesNotMatch(after, /Shared work|WORK LOG|ROTTEN LOG/);
});

test("a refusing counted target refuses before the Rotten Log prompt", async () => {
  clearNotices();
  const original = [
    "- [/] #task Pending",
    "- [ ] #task Recurring [repeat:: every day]",
  ].join("\n");
  const editor = makeEditor(original, 0);
  const plugin = makePlugin({
    filePath: "a.md",
    editor,
    freshness: freshnessV5([], BASE_COUNTS),
  });
  let prompted = false;
  plugin.requestFreshnessRefreshAnswers = async () => {
    prompted = true;
    return { cancelled: false, keepReason: "Should not be asked" };
  };
  const ok = await plugin.refreshTaskFreshness(editor, {
    keepReason: "", dateText: DATE,
    countExplicit: true,
    additionalTaskCount: 1,
  });
  assert.equal(ok, false);
  assert.equal(prompted, false);
  assert.equal(editor.state.lines.join("\n"), original);
  assert.equal(notices[notices.length - 1], "recurring · not reviewed");
});

test("quiet WIP refresh advances; cancelled or stale keep prompts write nothing", async () => {
  clearNotices();
  const blankEditor = makeEditor("- [/] #task Pending work", 0);
  const blankPlugin = makePlugin({
    filePath: "a.md",
    editor: blankEditor,
    freshness: freshnessV5([], BASE_COUNTS),
  });
  let advances = 0;
  blankPlugin.jumpToDueTask = async () => {
    advances += 1;
    return true;
  };
  assert.equal(
    await blankPlugin.refreshTaskFreshness(blankEditor, {
      keepReason: "", dateText: DATE,
      summary: "",
      advance: true,
    }),
    true,
  );
  assert.equal(advances, 1);
  assert.equal(blankEditor.state.lines.length, 1);
  assert.match(blankEditor.state.lines[0], /\[fresh:: 2026-10-08\]/);
  assert.doesNotMatch(blankEditor.state.lines.join("\n"), /WORK LOG|🤷/);

  const dueRaw = "- [/] #task Due WIP [fresh:: 2026-10-07]";
  for (const mode of ["cancel", "stale", "failed"]) {
    const editor = makeEditor(dueRaw, 0);
    const plugin = makePlugin({
      filePath: "a.md",
      editor,
      freshness: freshnessV5([
        rottenEntry({
          key: "a.md:1", path: "a.md", line: 1, originalMarkdown: dueRaw,
          text: "Due WIP", state: "pending", tier: "pending", tierLabel: "PENDING",
          lane: "pending", fresh: "2026-10-07", keeps: 0,
        }),
      ], BASE_COUNTS),
    });
    let advanced = false;
    plugin.jumpToDueTask = async () => {
      advanced = true;
      return true;
    };
    plugin.requestFreshnessRefreshAnswers = async () => {
      if (mode === "stale") {
        editor.state.lines[0] = "- [/] #task Changed while prompt was open";
        return { cancelled: false, keepReason: "still going" };
      }
      if (mode === "failed") {
        return { failed: true, keepReason: "" };
      }
      return { cancelled: true, keepReason: "" };
    };
    const ok = await plugin.refreshTaskFreshness(editor, {
      keepReason: "", dateText: DATE,
      advance: true,
    });
    assert.equal(ok, false, mode);
    assert.equal(advanced, false, mode);
    assert.equal(editor.state.transactions.length, 0, mode);
    assert.doesNotMatch(editor.state.lines.join("\n"), /ROTTEN LOG/, mode);
  }
});

test("a uniquely moved row under a stale queue counts exactly once and logs", async () => {
  clearNotices();
  // The queue still shows the old line number after the task moved.
  const editor = makeEditor(["# Other", ROTTEN_LINE].join("\n"), 1);
  const plugin = makePlugin({
    filePath: "a.md",
    editor,
    freshness: freshnessV5([rottenEntry()], BASE_COUNTS),
  });
  const ok = await plugin.refreshTaskFreshness(editor, { keepReason: "", dateText: DATE });
  assert.equal(ok, true);
  assert.equal(
    editor.state.lines[1],
    "- [ ] #task Buy milk [fresh:: 2026-10-08] [keeps:: 3]",
  );
  assert.equal(helpers.readRottenLog(editor.state.lines.join("\n"), 1).entries.length, 1);
  assert.match(notices[notices.length - 1], /kept 1×/);
  // A repeat press while the queue still lags preserves the same-day streak.
  await plugin.refreshTaskFreshness(editor, { keepReason: "", dateText: DATE });
  assert.match(editor.state.lines[1], /\[keeps:: 3\]/);
  assert.equal(helpers.readRottenLog(editor.state.lines.join("\n"), 1).entries.length, 1);
});

// Record every Keep prompt and answer it, asserting nothing was written yet.
function answerPrompts(plugin, editor, answer) {
  const prompts = [];
  plugin.requestFreshnessRefreshAnswers = async (options) => {
    prompts.push({ keep: options.keep, writes: editor.state.transactions.length });
    return { cancelled: false, failed: false, summary: "", ...answer };
  };
  return prompts;
}

test("a copy of a queued line never counts or opens a card", async () => {
  const taskLines = (editor) => editor.state.lines.filter((line) => line.includes("#task"));
  const run = async ({ cached, cursor, batch }) => {
    clearNotices();
    const editor = makeEditor([ROTTEN_LINE, ROTTEN_LINE].join("\n"), cursor);
    const plugin = makePlugin({
      filePath: "a.md",
      editor,
      freshness: freshnessV6(
        [rottenEntry({ key: `a.md:${cached}`, line: cached, decide: !batch })],
        BASE_COUNTS,
      ),
    });
    let cards = 0;
    plugin.maybeOpenFreshnessDecayCard = async () => {
      cards += 1;
      return true;
    };
    const ok = await plugin.refreshTaskFreshness(editor, {
      keepReason: "", dateText: DATE,
      ...(batch ? { countExplicit: true, additionalTaskCount: 1 } : {}),
    });
    assert.equal(ok, true);
    return { cards, lines: taskLines(editor), logs: editor.state.lines.join("\n").match(/kept \d+× in/g) || [] };
  };
  const stamped = (keeps) => `- [ ] #task Buy milk [fresh:: ${DATE}] [keeps:: ${keeps}]`;
  // The copy alone, while the original still sits on the cached line.
  const alone = await run({ cached: 1, cursor: 1, batch: false });
  assert.deepEqual(alone, { cards: 0, lines: [ROTTEN_LINE, stamped(2)], logs: [] });
  // One cached row authorizes one of the two lines in a counted batch.
  const both = await run({ cached: 1, cursor: 0, batch: true });
  assert.deepEqual(both.lines, [stamped(3), stamped(2)]);
  assert.equal(both.logs.length, 1);
  // With neither line on the cached position the move is unknowable.
  const neither = await run({ cached: 9, cursor: 0, batch: true });
  assert.deepEqual(neither.lines, [stamped(2), stamped(2)]);
  assert.equal(neither.logs.length, 0);
});

test("a keep that moves the next row in the same note still leaves it asking", async () => {
  clearNotices();
  const first = "- [ ] #task First [fresh:: 2026-09-30] [keeps:: 1] ^first";
  const second = "- [*] #task Second [fresh:: 2026-09-30] [keeps:: 1] ^second";
  const editor = makeEditor(["# Tasks", first, second].join("\n"), 1);
  // The queue keeps returning the pre-write rows, as the Tasks cache does.
  const plugin = makePlugin({
    filePath: "a.md",
    editor,
    freshness: freshnessV5([
      rottenEntry({ key: "a.md:2", line: 2, originalMarkdown: first, blockId: "first", keeps: 1 }),
      rottenEntry({
        key: "a.md:3", line: 3, originalMarkdown: second, blockId: "second", keeps: 1,
        lane: "next", tier: "next", tierLabel: "NEXT", state: "next", rank: 2,
      }),
    ], BASE_COUNTS),
  });
  const prompts = answerPrompts(plugin, editor, { keepReason: "still on" });
  assert.equal(await plugin.refreshTaskFreshness(editor, { dateText: DATE }), true);
  const line = editor.state.lines.indexOf(second);
  assert.ok(line > 2, "the first keep's log pushed the second task down");
  editor.state.cursor = { line, ch: 0 };
  assert.equal(await plugin.refreshTaskFreshness(editor, { dateText: DATE }), true);
  assert.deepEqual(prompts.map((prompt) => prompt.writes), [0, 1]);
  assert.equal(prompts[1].keep.line, line, "the prompt carries the live line");
  assert.equal(
    editor.state.lines[line],
    `- [*] #task Second [fresh:: ${DATE}] [keeps:: 2] ^second`,
  );
  const history = helpers.readRottenLog(editor.state.lines.join("\n"), line);
  assert.equal(history.entries.length, 1);
  assert.match(editor.state.lines.join("\n"), /still on · kept 2× in Next/);
});

const UNSTAMPED_LANES = [
  { mark: "/", lane: "pending", rung: "WIP" },
  { mark: "*", lane: "next", rung: "Next" },
];

function unstampedLaneFixture({ mark, lane }, overrides = {}) {
  const raw = `- [${mark}] #task Captured into the lane ^lane`;
  const editor = makeEditor(raw, 0);
  const freshness = {
    ...freshnessV5([
      rottenEntry({
        key: "a.md:1", line: 1, originalMarkdown: raw, blockId: "lane",
        state: lane, tier: lane, lane, fresh: null, keeps: 0,
      }),
    ], BASE_COUNTS),
    ...overrides,
  };
  const plugin = makePlugin({ filePath: "a.md", editor, freshness });
  plugin.advances = 0;
  plugin.jumpToDueTask = async () => {
    plugin.advances += 1;
    return true;
  };
  return { raw, editor, plugin };
}

test("the first due keep of an unstamped WIP or Next task asks, counts, and logs", async () => {
  for (const shape of UNSTAMPED_LANES) {
    for (const advance of [false, true]) {
      const name = `${shape.rung} advance=${advance}`;
      clearNotices();
      const { editor, plugin } = unstampedLaneFixture(shape);
      const prompts = answerPrompts(plugin, editor, { keepReason: "needed" });
      assert.equal(await plugin.refreshTaskFreshness(editor, { dateText: DATE, advance }), true, name);
      assert.equal(prompts.length, 1, name);
      assert.equal(prompts[0].writes, 0, name);
      assert.equal(prompts[0].keep.rung, shape.rung, name);
      assert.equal(
        editor.state.lines[0],
        `- [${shape.mark}] #task Captured into the lane [fresh:: ${DATE}] [keeps:: 1] ^lane`,
        name,
      );
      const logged = editor.state.lines.join("\n").match(/needed · kept 1× in (WIP|Next)/g);
      assert.deepEqual(logged, [`needed · kept 1× in ${shape.rung}`], name);
      assert.equal(plugin.advances, advance ? 1 : 0, name);
    }
  }
});

test("Esc on an unstamped lane keep leaves the note and the walk untouched", async () => {
  for (const shape of UNSTAMPED_LANES) {
    clearNotices();
    const { raw, editor, plugin } = unstampedLaneFixture(shape);
    const prompts = answerPrompts(plugin, editor, { cancelled: true, keepReason: "" });
    assert.equal(await plugin.refreshTaskFreshness(editor, { dateText: DATE, advance: true }), false);
    assert.equal(prompts.length, 1);
    assert.deepEqual(editor.state.lines, [raw]);
    assert.equal(editor.state.transactions.length, 0);
    assert.equal(plugin.advances, 0);
    assert.equal(plugin.reviewAnchor, null);
  }
});

test("an unstamped Next row linked under today's Pomodoro stays quiet", async () => {
  clearNotices();
  const asked = [];
  const { editor, plugin } = unstampedLaneFixture(UNSTAMPED_LANES[1], {
    isToday: (ref) => {
      asked.push(ref);
      return true;
    },
  });
  const prompts = answerPrompts(plugin, editor, { keepReason: "should not be asked" });
  assert.equal(await plugin.refreshTaskFreshness(editor, { dateText: DATE }), true);
  assert.deepEqual(asked, [{ path: "a.md", blockId: "lane" }]);
  assert.equal(prompts.length, 0);
  assert.deepEqual(editor.state.lines, [
    `- [*] #task Captured into the lane [fresh:: ${DATE}] ^lane`,
  ]);
});

test("counted Alt+F increments every exact target once", async () => {
  clearNotices();
  const second =
    "- [ ] #task Walk dog [fresh:: 2026-09-29] [keeps:: 1]";
  const content = [ROTTEN_LINE, second].join("\n");
  const editor = makeEditor(content, 0);
  const plugin = makePlugin({
    filePath: "a.md",
    editor,
    freshness: freshnessV5(
      [
        rottenEntry({
          key: "a.md:1",
          line: 1,
          originalMarkdown: ROTTEN_LINE,
        }),
        rottenEntry({
          key: "a.md:2",
          line: 2,
          originalMarkdown: second,
          keeps: 1,
          rank: 2,
          tierRank: 2,
          tierTotal: 2,
        }),
      ],
      BASE_COUNTS,
    ),
  });
  const ok = await plugin.refreshTaskFreshness(editor, {
    keepReason: "", dateText: DATE,
    countExplicit: true,
    additionalTaskCount: 1,
  });
  assert.equal(ok, true);
  const after = editor.state.lines.join("\n");
  const taskLines = editor.state.lines.filter((line) => line.includes("#task"));
  assert.match(taskLines[0], /\[keeps:: 3\]/);
  assert.match(taskLines[1], /\[keeps:: 2\]/);
  assert.equal(helpers.readRottenLog(after, 0).entries.length, 1);
  const secondLine = editor.state.lines.findIndex((line) => line.includes("Walk dog"));
  assert.equal(helpers.readRottenLog(after, secondLine).entries.length, 1);
  assert.match(notices[notices.length - 1], /kept 2×/);
});

test("stale editor source refuses with no write", async () => {
  clearNotices();
  const editor = makeEditor(ROTTEN_LINE, 0);
  // The note changes between discovery and the write guard.
  editor.state.valueQueue.push(
    ROTTEN_LINE,
    "- [ ] #task Buy milk changed underneath",
  );
  const plugin = makePlugin({
    filePath: "a.md",
    editor,
    freshness: freshnessV5([rottenEntry({ line: 1 })], BASE_COUNTS),
  });
  const ok = await plugin.refreshTaskFreshness(editor, { keepReason: "", dateText: DATE });
  assert.equal(ok, false);
  assert.equal(editor.state.transactions.length, 0);
  assert.equal(
    notices[notices.length - 1],
    "Current note changed; no tasks were updated",
  );
});

test("single-note write lands in one editor transaction and keeps CRLF", async () => {
  clearNotices();
  const editor = makeEditor(
    ["# Tasks", "", ROTTEN_LINE].join("\r\n"),
    2,
  );
  const plugin = makePlugin({
    filePath: "a.md",
    editor,
    freshness: freshnessV5([rottenEntry()], BASE_COUNTS),
  });
  const ok = await plugin.refreshTaskFreshness(editor, { keepReason: "", dateText: DATE });
  assert.equal(ok, true);
  assert.equal(editor.state.transactions.length, 1);
  const after = editor.state.lines.join("\r\n");
  assert.match(after, /\r\n/);
  assert.doesNotMatch(after, /[^\r]\n/);
  assert.match(after, /\[keeps:: 3\]/);
});

test("v5 without keepLine fails without writing", async () => {
  clearNotices();
  const editor = makeEditor(ROTTEN_LINE, 0);
  const plugin = makePlugin({
    filePath: "a.md",
    editor,
    freshness: {
      version: 5,
      queue: () => [rottenEntry({ line: 1 })],
      counts: () => ({ ...BASE_COUNTS }),
      stampLine: realStamp,
    },
  });
  const ok = await plugin.refreshTaskFreshness(editor, { keepReason: "", dateText: DATE });
  assert.equal(ok, false);
  assert.equal(editor.state.lines[0], ROTTEN_LINE);
  assert.equal(
    notices[notices.length - 1],
    "Bob Ledger Tools keep support required",
  );
});

test("throwing v5 keepLine refuses the batch with no partial write", async () => {
  clearNotices();
  const content = [ROTTEN_LINE, ROTTEN_LINE].join("\n");
  const editor = makeEditor(content, 0);
  const plugin = makePlugin({
    filePath: "a.md",
    editor,
    freshness: {
      version: 5,
      queue: () => [
        rottenEntry({ line: 1 }),
        rottenEntry({ key: "a.md:2", line: 2, rank: 2 }),
      ],
      counts: () => ({ ...BASE_COUNTS }),
      stampLine: realStamp,
      keepLine: () => {
        throw new Error("keepLine unavailable");
      },
    },
  });
  const ok = await plugin.refreshTaskFreshness(editor, {
    keepReason: "", dateText: DATE,
    countExplicit: true,
    additionalTaskCount: 1,
  });
  assert.equal(ok, false);
  assert.equal(editor.state.lines.join("\n"), content);
  assert.equal(
    notices[notices.length - 1],
    "Could not update task; no tasks were updated",
  );
});

test("pre-v5 ledger stamps uncounted through the old stamper", async () => {
  clearNotices();
  const editor = makeEditor(ROTTEN_LINE, 0);
  const plugin = makePlugin({
    filePath: "a.md",
    editor,
    freshness: {
      version: 4,
      queue: () => [rottenEntry({ line: 1 })],
      counts: () => ({ ...BASE_COUNTS }),
      stampLine: realStamp,
    },
  });
  const ok = await plugin.refreshTaskFreshness(editor, { keepReason: "", dateText: DATE });
  assert.equal(ok, true);
  assert.match(editor.state.lines[0], /\[fresh:: 2026-10-08\]/);
  assert.doesNotMatch(editor.state.lines[0], /keeps::/);
});

// --- Task Link flow ---------------------------------------------------------

function makeLinkPlugin({ cursorContent, cursorLine, noteMap, freshness }) {
  const editor = makeEditor(cursorContent, cursorLine);
  const plugin = makePlugin({
    filePath: "Daily.md",
    editor,
    freshness,
  });
  plugin.noteMap = noteMap;
  plugin.initialNoteMap = new Map(noteMap);
  plugin.readLinkPickerNoteContent = async (path) =>
    plugin.noteMap.has(path) ? plugin.noteMap.get(path) : null;
  plugin.writeLinkPickerNoteChange = async (path, file, before, after) => {
    plugin.writes.push({ path, before, after });
    if (plugin.failRollbackWrites.has(path) && after === plugin.initialNoteMap.get(path)) {
      throw new Error(`rollback failed: ${path}`);
    }
    if (plugin.failWrites.has(path)) {
      throw new Error(`write failed: ${path}`);
    }
    plugin.noteMap.set(path, after);
  };
  plugin.resolveLinkTargetFile = (linkTarget) => {
    const base = String(linkTarget || "").split("#")[0] || "Target.md";
    const path = base.endsWith(".md") ? base : `${base}.md`;
    return { path, extension: "md" };
  };
  plugin.writes = [];
  plugin.failWrites = new Set();
  plugin.failRollbackWrites = new Set();
  return plugin;
}

const LINK_LINE = "- [ ] [[Target#^abc]]";
const TARGET_LINE = `- [ ] #task Linked keep [fresh:: 2026-09-30] [keeps:: 2] ^abc`;

function linkQueue() {
  return [
    rottenEntry({
      key: "Target.md:1",
      path: "Target.md",
      line: 1,
      originalMarkdown: TARGET_LINE,
      keeps: 2,
      text: "Linked keep",
    }),
  ];
}

test("Task Link session skips an at-limit decide target", async () => {
  clearNotices();
  const atLimit =
    "- [ ] #task Linked keep [fresh:: 2026-09-20] [keeps:: 3] ^abc";
  const noteMap = new Map([["Target.md", atLimit]]);
  const plugin = makeLinkPlugin({
    cursorContent: LINK_LINE,
    cursorLine: 0,
    noteMap,
    freshness: freshnessV6(
      [
        rottenEntry({
          key: "Target.md:1",
          path: "Target.md",
          line: 1,
          originalMarkdown: atLimit,
          keeps: 3,
          decide: true,
          text: "Linked keep",
        }),
      ],
      BASE_COUNTS,
    ),
  });
  const ok = await plugin.refreshTaskFreshness(plugin.view.editor, {
    keepReason: "", dateText: DATE,
  });
  assert.equal(ok, true);
  assert.equal(noteMap.get("Target.md"), atLimit);
  assert.equal(plugin.writes.length, 0);
  assert.match(notices[notices.length - 1], /needs a decision/);
});

test("Task Link refresh counts one exact target", async () => {
  clearNotices();
  const noteMap = new Map([["Target.md", TARGET_LINE]]);
  const plugin = makeLinkPlugin({
    cursorContent: LINK_LINE,
    cursorLine: 0,
    noteMap,
    freshness: freshnessV5(linkQueue(), BASE_COUNTS),
  });
  const ok = await plugin.refreshTaskFreshness(plugin.view.editor, {
    keepReason: "", dateText: DATE,
  });
  assert.equal(ok, true);
  assert.match(
    noteMap.get("Target.md"),
    /\[fresh:: 2026-10-08\] \[keeps:: 3\]/,
  );
  assert.equal(helpers.readRottenLog(noteMap.get("Target.md"), 0).entries.length, 1);
  assert.match(notices[notices.length - 1], /kept 1×/);
});

test("duplicate Task Links to one target stamp and count once", async () => {
  clearNotices();
  const noteMap = new Map([["Target.md", TARGET_LINE]]);
  const plugin = makeLinkPlugin({
    cursorContent: [LINK_LINE, "- [ ] [[Target#^abc]]"].join("\n"),
    cursorLine: 0,
    noteMap,
    freshness: freshnessV5(linkQueue(), BASE_COUNTS),
  });
  const ok = await plugin.refreshTaskFreshness(plugin.view.editor, {
    keepReason: "", dateText: DATE,
    countExplicit: true,
    additionalTaskCount: 1,
  });
  assert.equal(ok, true);
  assert.match(noteMap.get("Target.md"), /\[keeps:: 3\]/);
  assert.equal(helpers.readRottenLog(noteMap.get("Target.md"), 0).entries.length, 1);
  assert.match(notices[notices.length - 1], /kept 1×/);
});

test("repeated Task Links to a uniquely moved target count once; at the limit they skip", async () => {
  for (const decide of [false, true]) {
    clearNotices();
    const before = ["# Moved down", "", TARGET_LINE].join("\n");
    const noteMap = new Map([["Target.md", before]]);
    const plugin = makeLinkPlugin({
      cursorContent: [LINK_LINE, LINK_LINE].join("\n"),
      cursorLine: 0,
      noteMap,
      freshness: freshnessV6(linkQueue().map((entry) => ({ ...entry, blockId: "abc", decide })), BASE_COUNTS),
    });
    const ok = await plugin.refreshTaskFreshness(plugin.view.editor, {
      keepReason: "", dateText: DATE,
      countExplicit: true,
      additionalTaskCount: 1,
    });
    assert.equal(ok, true);
    const after = noteMap.get("Target.md");
    if (decide) {
      assert.equal(after, before);
      assert.match(notices.at(-1), /needs a decision/);
    } else {
      assert.match(after.split("\n")[2], /\[fresh:: 2026-10-08\] \[keeps:: 3\] \^abc/);
      assert.equal(helpers.readRottenLog(after, 2).entries.length, 1);
      assert.match(notices.at(-1), /kept 1×/);
    }
  }
});

test("counted Task Link sessions route Pending, counted, and Next answers to separate logs", async () => {
  clearNotices();
  const rottenRaw = TARGET_LINE;
  const pendingRaw = "- [/] #task Pending linked work ^p";
  const nextRaw = "- [*] #task Next linked work [fresh:: 2026-10-01] [keeps:: 2] ^n";
  const noteMap = new Map([["Target.md", [rottenRaw, pendingRaw, nextRaw].join("\n")]]);
  const pendingEntry = rottenEntry({
    key: "Target.md:2", path: "Target.md", line: 2,
    originalMarkdown: pendingRaw, text: "Pending linked work",
    state: "pending", tier: "pending", tierLabel: "PENDING", lane: "pending",
    fresh: null, keeps: 0,
  });
  const freshness = freshnessV5([
    rottenEntry({
      key: "Target.md:1", path: "Target.md", line: 1,
      originalMarkdown: rottenRaw, text: "Linked keep",
    }),
    pendingEntry,
    rottenEntry({
      key: "Target.md:3", path: "Target.md", line: 3,
      originalMarkdown: nextRaw, text: "Next linked work",
      state: "fresh", tier: "next", tierLabel: "NEXT", lane: "next",
      fresh: "2026-10-01", keeps: 2, rank: 2,
    }),
  ], BASE_COUNTS);
  const plugin = makeLinkPlugin({
    cursorContent: ["- [ ] [[Target#^abc]]", "- [ ] [[Target#^p]]", "- [ ] [[Target#^n]]"].join("\n"),
    cursorLine: 0,
    noteMap,
    freshness,
  });
  let promptCalls = 0;
  const originalPrompt = plugin.requestFreshnessRefreshAnswers.bind(plugin);
  plugin.requestFreshnessRefreshAnswers = async (options) => {
    promptCalls += 1;
    assert.equal(options.showWorkField, false);
    assert.equal(options.keepTargets.length, 3);
    assert.deepEqual(options.keepTargets.map((target) => target.kind), ["counted", "lane", "lane"]);
    return await originalPrompt({
      ...options,
      keepReason: "still useful",
    });
  };
  const ok = await plugin.refreshTaskFreshness(plugin.view.editor, {
    dateText: DATE, countExplicit: true, additionalTaskCount: 2,
  });
  assert.equal(ok, true);
  assert.equal(promptCalls, 1);
  const after = noteMap.get("Target.md");
  assert.equal((after.match(/still useful · kept 3× in Ready/g) || []).length, 1);
  assert.equal((after.match(/still useful · kept 3× in Next/g) || []).length, 1);
  assert.match(after, /\[\*\] #task Next linked work \[fresh:: 2026-10-08\] \[keeps:: 3\] \^n/);
  assert.equal((after.match(/still useful · kept 1× in WIP/g) || []).length, 1);
  assert.match(after, /\[\/\] #task Pending linked work \[fresh:: 2026-10-08\] \[keeps:: 1\] \^p/);
  assert.doesNotMatch(after, /WORK LOG/);
  assert.match(after, /ROTTEN LOG/);
  assert.equal(helpers.readRottenLog(after, after.split("\n").findIndex((line) => line.includes("^n"))).entries[0].lane, "next");
  assert.equal(plugin.writes.length, 1);
});

test("counted Task Links dedupe targets and stamp with no Work Log prompt", async () => {
  clearNotices();
  const pendingLink = "- [ ] [[Target#^p]]";
  const noteMap = new Map([
    [
      "Target.md",
      [
        "- [/] #task Pending linked task ^p",
        "- [*] #task Next linked task ^n",
      ].join("\n"),
    ],
  ]);
  const plugin = makeLinkPlugin({
    cursorContent: [
      pendingLink,
      pendingLink,
      "- [ ] [[Target#^n]]",
    ].join("\n"),
    cursorLine: 0,
    noteMap,
    freshness: freshnessV5([], BASE_COUNTS),
  });
  let prompted = false;
  plugin.requestFreshnessRefreshAnswers = async () => {
    prompted = true;
    return { cancelled: false, keepReason: "Should not be asked" };
  };
  const ok = await plugin.refreshTaskFreshness(plugin.view.editor, {
    keepReason: "", dateText: DATE,
    countExplicit: true,
    additionalTaskCount: 2,
    summary: "Linked work",
  });
  assert.equal(ok, true);
  assert.equal(prompted, false);
  const after = noteMap.get("Target.md");
  assert.match(after, /\[\/\] #task Pending linked task \[fresh:: 2026-10-08\] \^p/);
  assert.match(after, /\[\*\] #task Next linked task \[fresh:: 2026-10-08\] \^n/);
  assert.doesNotMatch(after, /Linked work|WORK LOG|ROTTEN LOG/);
  assert.equal(plugin.writes.length, 1);
});

test("multi-note stale preimage refuses with no writes", async () => {
  clearNotices();
  const noteMap = new Map([
    ["One.md", TARGET_LINE.replace("Target", "One")],
    ["Two.md", TARGET_LINE.replace("Target", "Two")],
  ]);
  const plugin = makeLinkPlugin({
    cursorContent: ["- [ ] [[One#^abc]]", "- [ ] [[Two#^abc]]"].join("\n"),
    cursorLine: 0,
    noteMap,
    freshness: freshnessV5(
      [
        rottenEntry({
          key: "One.md:1",
          path: "One.md",
          line: 1,
          originalMarkdown: TARGET_LINE.replace("Target", "One"),
          keeps: 2,
        }),
        rottenEntry({
          key: "Two.md:1",
          path: "Two.md",
          line: 1,
          originalMarkdown: TARGET_LINE.replace("Target", "Two"),
          keeps: 2,
          rank: 2,
        }),
      ],
      BASE_COUNTS,
    ),
  });
  // Every re-read sees a changed note, so the commit preimage check fails.
  const before = plugin.readLinkPickerNoteContent;
  let reads = 0;
  plugin.readLinkPickerNoteContent = async (path, file) => {
    reads += 1;
    if (reads > 2) {
      return `${await before(path, file)}\n`;
    }
    return before(path, file);
  };
  const ok = await plugin.refreshTaskFreshness(plugin.view.editor, {
    keepReason: "", dateText: DATE,
    countExplicit: true,
    additionalTaskCount: 1,
  });
  assert.equal(ok, false);
  assert.equal(plugin.writes.length, 0);
  assert.equal(
    notices[notices.length - 1],
    "A linked note changed; no tasks were updated",
  );
});

test("a linked note changed during the Keep prompt refuses before any write", async () => {
  clearNotices();
  const noteMap = new Map([["Target.md", TARGET_LINE]]);
  const plugin = makeLinkPlugin({
    cursorContent: LINK_LINE,
    cursorLine: 0,
    noteMap,
    freshness: freshnessV5(linkQueue(), BASE_COUNTS),
  });
  plugin.requestFreshnessRefreshAnswers = async () => {
    noteMap.set("Target.md", `${TARGET_LINE}\nexternal edit`);
    return { cancelled: false, failed: false, summary: "", keepReason: "still useful" };
  };
  const ok = await plugin.refreshTaskFreshness(plugin.view.editor, { dateText: DATE });
  assert.equal(ok, false);
  assert.equal(plugin.writes.length, 0);
  assert.equal(notices.at(-1), "A linked note changed; no tasks were updated");
});

test("multi-note write failure rolls back the first note", async () => {
  clearNotices();
  const one = TARGET_LINE.replace("Target", "One");
  const two = TARGET_LINE.replace("Target", "Two");
  const noteMap = new Map([
    ["One.md", one],
    ["Two.md", two],
  ]);
  const plugin = makeLinkPlugin({
    cursorContent: ["- [ ] [[One#^abc]]", "- [ ] [[Two#^abc]]"].join("\n"),
    cursorLine: 0,
    noteMap,
    freshness: freshnessV5(
      [
        rottenEntry({
          key: "One.md:1",
          path: "One.md",
          line: 1,
          originalMarkdown: one,
          keeps: 2,
        }),
        rottenEntry({
          key: "Two.md:1",
          path: "Two.md",
          line: 1,
          originalMarkdown: two,
          keeps: 2,
          rank: 2,
        }),
      ],
      BASE_COUNTS,
    ),
  });
  plugin.failWrites.add("Two.md");
  const ok = await plugin.refreshTaskFreshness(plugin.view.editor, {
    keepReason: "", dateText: DATE,
    countExplicit: true,
    additionalTaskCount: 1,
  });
  assert.equal(ok, false);
  // The first note was written and then rolled back through the same writer.
  assert.ok(plugin.writes.length >= 3);
  assert.equal(noteMap.get("One.md"), one);
  assert.equal(noteMap.get("Two.md"), two);
});

test("partial rollback is reported and a same-day retry does not duplicate the logged keep", async () => {
  clearNotices();
  const one = TARGET_LINE.replace("Target", "One");
  const two = TARGET_LINE.replace("Target", "Two");
  const noteMap = new Map([["One.md", one], ["Two.md", two]]);
  const oneEntry = rottenEntry({
    key: "One.md:1", path: "One.md", line: 1, originalMarkdown: one, keeps: 2,
  });
  const twoEntry = rottenEntry({
    key: "Two.md:1", path: "Two.md", line: 1, originalMarkdown: two, keeps: 2, rank: 2,
  });
  const freshness = freshnessV5([oneEntry, twoEntry], BASE_COUNTS);
  const plugin = makeLinkPlugin({
    cursorContent: ["- [ ] [[One#^abc]]", "- [ ] [[Two#^abc]]"].join("\n"),
    cursorLine: 0,
    noteMap,
    freshness,
  });
  plugin.failWrites.add("Two.md");
  plugin.failRollbackWrites.add("One.md");
  const failed = await plugin.refreshTaskFreshness(plugin.view.editor, {
    dateText: DATE, countExplicit: true, additionalTaskCount: 1, keepReason: "still useful",
  });
  assert.equal(failed, false);
  assert.match(notices.at(-1), /Some linked notes may have changed/);
  assert.equal(helpers.readRottenLog(noteMap.get("One.md"), 0).entries.length, 1);
  assert.equal(noteMap.get("Two.md"), two);

  const liveOne = noteMap.get("One.md").split("\n")[0];
  freshness.queue = () => [
    rottenEntry({
      ...oneEntry,
      originalMarkdown: liveOne,
      fresh: DATE,
      keeps: 3,
    }),
    twoEntry,
  ];
  plugin.failWrites.clear();
  plugin.failRollbackWrites.clear();
  plugin.writes.length = 0;
  const retried = await plugin.refreshTaskFreshness(plugin.view.editor, {
    dateText: DATE, countExplicit: true, additionalTaskCount: 1, keepReason: "still useful",
  });
  assert.equal(retried, true);
  assert.equal(helpers.readRottenLog(noteMap.get("One.md"), 0).entries.length, 1);
  assert.equal(helpers.readRottenLog(noteMap.get("Two.md"), 0).entries.length, 1);
  assert.ok(plugin.writes.every((write) => write.path === "Two.md"));
});

// --- physical-key dispatch ----------------------------------------------------

function reviewRefreshKeyEvent(overrides = {}) {
  return {
    repeat: false,
    ctrlKey: false,
    metaKey: false,
    altKey: true,
    shiftKey: false,
    code: "KeyF",
    key: "f",
    defaultPrevented: false,
    preventDefault: () => {},
    stopPropagation: () => {},
    stopImmediatePropagation: () => {},
    ...overrides,
  };
}

function attachReviewRefreshCapture(plugin, cm = {}) {
  plugin.laneReleaseDateText = () => DATE;
  plugin.handledReviewRefreshEvents = new WeakSet();
  plugin.getFocusedMarkdownEditorView = () => plugin.view;
  plugin.isVimNormalModeEditor = () => true;
  plugin.resolveVimCodeMirror = () => cm;
}

test("one physical key through two routes stamps once", async () => {
  clearNotices();
  const editor = makeEditor(["# Tasks", "", ROTTEN_LINE].join("\n"), 2);
  const plugin = makePlugin({
    filePath: "a.md",
    editor,
    freshness: freshnessV5([rottenEntry()], BASE_COUNTS),
  });
  attachReviewRefreshCapture(plugin);
  const seen = [];
  let pending = null;
  const inner = plugin.refreshTaskFreshness.bind(plugin);
  plugin.refreshTaskFreshness = async (...args) => {
    seen.push(args[1] || {});
    pending = inner(args[0], { ...args[1], keepReason: "", dateText: DATE });
    return pending;
  };
  const event = reviewRefreshKeyEvent();
  // The capture listener is registered on both window and document, so one
  // physical key reaches the handler twice with the same event object.
  assert.equal(plugin.handleReviewRefreshPhysicalKeydown(event), true);
  assert.equal(plugin.handleReviewRefreshPhysicalKeydown(event), false);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].advance, false);
  await pending;
  // A racing second route (hotkey dispatcher) with the lagging queue still
  // preserves the same-day streak instead of double-counting.
  const ok = await inner(editor, { keepReason: "", dateText: DATE });
  assert.equal(ok, true);
  assert.match(editor.state.lines[2], /\[keeps:: 3\]/);
  assert.doesNotMatch(notices[notices.length - 1], /kept \d+×/);
});

test("Ctrl+Alt+F capture advances once and consumes a Vim prefix", async () => {
  clearNotices();
  const editor = makeEditor(["# Tasks", "", ROTTEN_LINE].join("\n"), 2);
  const plugin = makePlugin({
    filePath: "a.md",
    editor,
    freshness: freshnessV5([rottenEntry()], BASE_COUNTS),
  });
  plugin.requestFreshnessRefreshAnswers = async () => ({
    cancelled: false,
    failed: false,
    summary: "",
    keepReason: "",
  });
  const cm = {
    getCursor: () => ({ line: 2, ch: 0 }),
    state: {
      vim: {
        inputState: {
          prefixRepeat: ["3"],
          motionRepeat: [],
          keyBuffer: [],
          reason: "",
        },
      },
    },
  };
  attachReviewRefreshCapture(plugin, cm);
  const seen = [];
  let advances = 0;
  plugin.jumpToDueTask = async () => {
    advances += 1;
    return true;
  };
  const inner = plugin.refreshTaskFreshness.bind(plugin);
  let pending = null;
  plugin.refreshTaskFreshness = async (...args) => {
    seen.push(args[1] || {});
    pending = inner(...args);
    return pending;
  };
  const event = reviewRefreshKeyEvent({ ctrlKey: true });
  assert.equal(plugin.handleReviewRefreshPhysicalKeydown(event), true);
  assert.equal(plugin.handleReviewRefreshPhysicalKeydown(event), false);
  await pending;
  assert.equal(seen.length, 1);
  assert.equal(seen[0].advance, true);
  assert.equal(seen[0].countExplicit, true);
  assert.equal(seen[0].additionalTaskCount, 3);
  assert.deepEqual(cm.state.vim.inputState.prefixRepeat, []);
  assert.equal(cm.state.vim.inputState.reason, "review-freshness-refresh");
  assert.equal(advances, 1);
  assert.match(editor.state.lines[2], /\[keeps:: 3\]/);
});

test("obsolete and extra-modifier F chords stay unconsumed", async () => {
  clearNotices();
  const editor = makeEditor(["# Tasks", "", ROTTEN_LINE].join("\n"), 2);
  const plugin = makePlugin({
    filePath: "a.md",
    editor,
    freshness: freshnessV5([rottenEntry()], BASE_COUNTS),
  });
  const cm = {
    getCursor: () => ({ line: 2, ch: 0 }),
    state: {
      vim: {
        inputState: {
          prefixRepeat: ["2"],
          motionRepeat: [],
          keyBuffer: [],
          reason: "",
        },
      },
    },
  };
  attachReviewRefreshCapture(plugin, cm);
  let refreshCalls = 0;
  plugin.refreshTaskFreshness = async () => {
    refreshCalls += 1;
    return true;
  };
  const rejected = [
    reviewRefreshKeyEvent({ shiftKey: true, key: "F" }),
    reviewRefreshKeyEvent({ ctrlKey: true, shiftKey: true, key: "F" }),
    reviewRefreshKeyEvent({ metaKey: true }),
    reviewRefreshKeyEvent({ ctrlKey: true, metaKey: true }),
    reviewRefreshKeyEvent({ altKey: false, ctrlKey: true }),
    reviewRefreshKeyEvent({ code: "KeyG", key: "g" }),
    reviewRefreshKeyEvent({ repeat: true }),
    reviewRefreshKeyEvent({ repeat: true, ctrlKey: true }),
  ];
  for (const event of rejected) {
    assert.equal(plugin.handleReviewRefreshPhysicalKeydown(event), false);
  }
  plugin.getFocusedMarkdownEditorView = () => null;
  assert.equal(
    plugin.handleReviewRefreshPhysicalKeydown(reviewRefreshKeyEvent()),
    false,
  );
  assert.equal(
    plugin.handleReviewRefreshPhysicalKeydown(
      reviewRefreshKeyEvent({ ctrlKey: true }),
    ),
    false,
  );
  assert.equal(refreshCalls, 0);
  assert.deepEqual(cm.state.vim.inputState.prefixRepeat, ["2"]);
  assert.equal(editor.state.lines[2], ROTTEN_LINE);
});

// --- live double-dispatch order ------------------------------------------------
// Obsidian >= 1.14 runs a bound hotkey first (window capture, registered
// before plugins), marks the keydown defaultPrevented, and only then does the
// plugin's capture fallback see the same event. The fallback must stay quiet
// so a Pending task asks for its Work Log summary exactly once.

async function waitForPrompt(getCalls) {
  for (let i = 0; i < 50 && getCalls() === 0; i += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.equal(getCalls(), 1);
}

test("live Ctrl+Alt+F double dispatch asks once on a due WIP task", async () => {
  clearNotices();
  const dueRaw = "- [/] #task Pending work [fresh:: 2026-10-07]";
  const editor = makeEditor(dueRaw, 0);
  const plugin = makePlugin({
    filePath: "a.md",
    editor,
    freshness: freshnessV5([
      rottenEntry({
        key: "a.md:1", path: "a.md", line: 1, originalMarkdown: dueRaw,
        text: "Pending work", state: "pending", tier: "pending", tierLabel: "PENDING",
        lane: "pending", fresh: "2026-10-07", keeps: 0,
      }),
    ], BASE_COUNTS),
  });
  attachReviewRefreshCapture(plugin);
  let advances = 0;
  plugin.jumpToDueTask = async () => {
    advances += 1;
    return true;
  };
  let promptCalls = 0;
  let resolvePrompt = null;
  plugin.requestFreshnessRefreshAnswers = () => {
    promptCalls += 1;
    return new Promise((resolve) => {
      resolvePrompt = resolve;
    });
  };
  // Obsidian's hotkey dispatcher runs the command route first.
  const pending = plugin.refreshTaskFreshness(editor, {
    keepReason: "", dateText: DATE,
    advance: true,
  });
  await waitForPrompt(() => promptCalls);
  // The same physical key then reaches the capture fallback, already
  // defaultPrevented by the hotkey run.
  let prevented = 0;
  let stopped = 0;
  const event = reviewRefreshKeyEvent({
    ctrlKey: true,
    defaultPrevented: true,
    preventDefault: () => {
      prevented += 1;
    },
    stopPropagation: () => {
      stopped += 1;
    },
    stopImmediatePropagation: () => {
      stopped += 1;
    },
  });
  assert.equal(plugin.handleReviewRefreshPhysicalKeydown(event), false);
  assert.equal(promptCalls, 1);
  assert.equal(prevented, 0);
  assert.equal(stopped, 0);
  resolvePrompt({ cancelled: false, keepReason: "Did the review" });
  assert.equal(await pending, true);
  assert.equal(promptCalls, 1);
  assert.equal(advances, 1);
  const after = editor.state.lines.join("\n");
  assert.match(after, /\[fresh:: 2026-10-08\] \[keeps:: 1\]/);
  assert.doesNotMatch(after, /WORK LOG/);
  assert.equal((after.match(/Did the review · kept 1× in WIP/g) || []).length, 1);
});

test("live Alt+F double dispatch asks once on a due WIP task", async () => {
  clearNotices();
  const dueRaw = "- [/] #task Pending work [fresh:: 2026-10-07]";
  const editor = makeEditor(dueRaw, 0);
  const plugin = makePlugin({
    filePath: "a.md",
    editor,
    freshness: freshnessV5([
      rottenEntry({
        key: "a.md:1", path: "a.md", line: 1, originalMarkdown: dueRaw,
        text: "Pending work", state: "pending", tier: "pending", tierLabel: "PENDING",
        lane: "pending", fresh: "2026-10-07", keeps: 0,
      }),
    ], BASE_COUNTS),
  });
  attachReviewRefreshCapture(plugin);
  let advances = 0;
  plugin.jumpToDueTask = async () => {
    advances += 1;
    return true;
  };
  let promptCalls = 0;
  let resolvePrompt = null;
  plugin.requestFreshnessRefreshAnswers = () => {
    promptCalls += 1;
    return new Promise((resolve) => {
      resolvePrompt = resolve;
    });
  };
  const pending = plugin.refreshTaskFreshness(editor, { keepReason: "", dateText: DATE });
  await waitForPrompt(() => promptCalls);
  const event = reviewRefreshKeyEvent({ defaultPrevented: true });
  assert.equal(plugin.handleReviewRefreshPhysicalKeydown(event), false);
  assert.equal(promptCalls, 1);
  resolvePrompt({ cancelled: false, keepReason: "Did the review" });
  assert.equal(await pending, true);
  assert.equal(promptCalls, 1);
  assert.equal(advances, 0);
  const after = editor.state.lines.join("\n");
  assert.match(after, /\[fresh:: 2026-10-08\] \[keeps:: 1\]/);
  assert.doesNotMatch(after, /WORK LOG/);
  assert.equal((after.match(/Did the review · kept 1× in WIP/g) || []).length, 1);
});

test("already-handled refresh keydown leaves Vim state alone", async () => {
  clearNotices();
  const editor = makeEditor(["# Tasks", "", ROTTEN_LINE].join("\n"), 2);
  const plugin = makePlugin({
    filePath: "a.md",
    editor,
    freshness: freshnessV5([rottenEntry()], BASE_COUNTS),
  });
  const cm = {
    getCursor: () => ({ line: 2, ch: 0 }),
    state: {
      vim: {
        inputState: {
          prefixRepeat: ["3"],
          motionRepeat: [],
          keyBuffer: [],
          reason: "",
        },
      },
    },
  };
  attachReviewRefreshCapture(plugin, cm);
  let refreshCalls = 0;
  plugin.refreshTaskFreshness = async () => {
    refreshCalls += 1;
    return true;
  };
  let prevented = 0;
  const event = reviewRefreshKeyEvent({
    ctrlKey: true,
    defaultPrevented: true,
    preventDefault: () => {
      prevented += 1;
    },
  });
  assert.equal(plugin.handleReviewRefreshPhysicalKeydown(event), false);
  assert.equal(refreshCalls, 0);
  assert.equal(prevented, 0);
  assert.deepEqual(cm.state.vim.inputState.prefixRepeat, ["3"]);
  assert.equal(cm.state.vim.inputState.reason, "");
  assert.equal(editor.state.lines[2], ROTTEN_LINE);
});

// --- T11 host safety: `((` naming a sibling while the Keep prompt is open --
// (phase bob-cli-oz.4). The prompt's `((` names an ID-less sibling through
// the real block-id-prompt `api.taskLinks` session; the host's counted keep
// must still land on its own line and never refuse the note as stale.
const { createSiblingNamer } = require("./prompt-sibling-naming-helpers.cjs");

test("T11 single keep: naming a sibling during the Keep prompt never makes the write stale", async () => {
  clearNotices();
  const lines = ["# Tasks", "", ROTTEN_LINE, "- [ ] #task Sibling idea"];
  const editor = makeEditor(lines.join("\n"), 2);
  const plugin = makePlugin({
    filePath: "a.md",
    editor,
    freshness: freshnessV5([rottenEntry()], BASE_COUNTS),
  });
  const namer = createSiblingNamer({
    editors: [{ path: "a.md", editor }],
    sourcePath: "a.md",
    subjects: [{ path: "a.md", line: 2 }],
  });
  let asked = 0;
  plugin.requestFreshnessRefreshAnswers = async (options) => {
    asked += 1;
    assert.equal(options.keep.line, 2, "the prompt carries the kept task's line");
    assert.deepEqual(
      helpers.rottenKeepSubjects({ ...options.keep, sourcePath: "a.md" }),
      [{ path: "a.md", line: 2 }],
      "the Keep reason's `((` shows the kept task disabled",
    );
    await namer.assertSubjectGuarded("Buy milk");
    await namer.nameSibling("Sibling idea", "sibling-idea");
    return { cancelled: false, failed: false, summary: "", keepReason: "still matters" };
  };
  const ok = await plugin.refreshTaskFreshness(editor, { dateText: DATE });
  assert.equal(asked, 1, "a counted keep asks for its reason");
  assert.equal(ok, true, notices[notices.length - 1]);
  assert.equal(
    editor.state.lines[2],
    "- [ ] #task Buy milk [fresh:: 2026-10-08] [keeps:: 3]",
    "the keep landed on the kept task's own line",
  );
  assert.ok(
    editor.state.lines.includes("- [ ] #task Sibling idea ^sibling-idea"),
    "the named sibling kept its ID (the keep's Rotten Log drawer sits above it)",
  );
  assert.match(editor.state.lines.join("\n"), /still matters/, "the keep's reason was logged");
  assert.match(notices[notices.length - 1], /kept 1×/);
  namer.close();
});

test("T11 single keep still refuses when the prompt-time edit touches the kept line", async () => {
  clearNotices();
  const editor = makeEditor(["# Tasks", "", ROTTEN_LINE, "- [ ] #task Sibling idea"].join("\n"), 2);
  const plugin = makePlugin({
    filePath: "a.md",
    editor,
    freshness: freshnessV5([rottenEntry()], BASE_COUNTS),
  });
  plugin.requestFreshnessRefreshAnswers = async () => {
    editor.state.lines[2] = `${ROTTEN_LINE} #edited`;
    return { cancelled: false, failed: false, summary: "", keepReason: "why" };
  };
  const ok = await plugin.refreshTaskFreshness(editor, { dateText: DATE });
  assert.equal(ok, false);
  assert.match(notices[notices.length - 1], /changed; no tasks were updated/);
  assert.equal(editor.state.lines[2], `${ROTTEN_LINE} #edited`, "a genuinely stale target is never written over");
});

test("T11 Task Link keep: naming a sibling in the linked note during the Keep prompt never makes the write stale", async () => {
  clearNotices();
  const store = { "Target.md": [TARGET_LINE, "- [ ] #task Sibling idea"].join("\n") };
  const noteMap = new Map([["Target.md", store["Target.md"]]]);
  const plugin = makeLinkPlugin({
    cursorContent: LINK_LINE,
    cursorLine: 0,
    noteMap,
    freshness: freshnessV5(linkQueue(), BASE_COUNTS),
  });
  const namer = createSiblingNamer({
    files: store,
    sourcePath: "Target.md",
    subjects: [{ path: "Target.md", line: 0, blockId: "abc" }],
  });
  plugin.requestFreshnessRefreshAnswers = async () => {
    await namer.nameSibling("Sibling idea", "sibling-idea");
    noteMap.set("Target.md", store["Target.md"]);
    return { cancelled: false, failed: false, summary: "", keepReason: "link reason" };
  };
  const ok = await plugin.refreshTaskFreshness(plugin.view.editor, { dateText: DATE });
  assert.equal(ok, true, notices[notices.length - 1]);
  const target = noteMap.get("Target.md").split("\n");
  assert.match(target[0], /\[fresh:: 2026-10-08\] \[keeps:: 3\]/, "the keep landed on the linked task's own line");
  assert.ok(target.includes("- [ ] #task Sibling idea ^sibling-idea"), "the named sibling kept its ID");
  assert.match(target.join("\n"), /link reason/, "the keep's reason was logged");
  namer.close();
});
