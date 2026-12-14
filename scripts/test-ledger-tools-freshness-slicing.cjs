"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  LedgerToolsPlugin,
  helpers,
  makeFreshnessApp,
  makeFreshnessTask,
  withMissingConfig,
  D,
} = require("./ledger-tools-harness.cjs");

const { FRESHNESS_MEMO_SLICE_LANE } = helpers;
const NOW = new Date(2026, 9, 8);

class FakeTimers {
  constructor() {
    this.time = 0;
    this.next = 1;
    this.rows = new Map();
  }
  setTimeout = (callback, delay = 0) => {
    const id = this.next++;
    this.rows.set(id, {
      id,
      callback,
      at: this.time + Math.max(0, Number(delay) || 0),
    });
    return id;
  };
  clearTimeout = (id) => {
    this.rows.delete(id);
  };
  runNext() {
    const next = Array.from(this.rows.values()).sort(
      (a, b) => a.at - b.at || a.id - b.id,
    )[0];
    if (!next) return false;
    this.time = Math.max(this.time, next.at);
    this.rows.delete(next.id);
    next.callback();
    return true;
  }
  pending() {
    return this.rows.size;
  }
}

function publicSnapshot(plugin, now = NOW) {
  const memo = plugin.freshnessEnsureMemo(now);
  return {
    dateText: memo.dateText,
    queue: plugin.api.freshness.queue(),
    counts: plugin.api.freshness.counts(),
    lints: plugin.api.freshness.lints(),
    ranks: (memo.rows || []).map((row, index) => [
      plugin.freshnessMemoRankKey(memo.tasks[index]),
      memo.evaluatedByIndex[index] && memo.evaluatedByIndex[index].state,
      memo.evaluatedByIndex[index] && memo.evaluatedByIndex[index].tier,
      memo.evaluatedByIndex[index] && memo.evaluatedByIndex[index].bucket,
    ]),
  };
}

function forceFullRebuild(plugin, now = NOW) {
  plugin.freshnessMemo = null;
  plugin.freshnessMemoLastPublishedKey = null;
  if (typeof plugin.freshnessClearNoteCache === "function") {
    plugin.freshnessClearNoteCache();
  }
  plugin.freshnessNoteCacheGen = (plugin.freshnessNoteCacheGen || 0) + 1;
  return publicSnapshot(plugin, now);
}

function assertMatchesFullRebuild(plugin, now = NOW) {
  const incremental = publicSnapshot(plugin, now);
  const full = forceFullRebuild(plugin, now);
  assert.deepEqual(incremental, full);
  return incremental;
}

function loadSlicedPlugin(tasks, extras = {}) {
  const app = makeFreshnessApp({
    tasks: undefined,
    frontmatter: extras.frontmatter || {},
    triggers: extras.triggers || [],
  });
  app.plugins.plugins["obsidian-tasks-plugin"].getTasks = () => tasks;
  const plugin = new LedgerToolsPlugin(app, {});
  plugin.freshnessTodayText = () => extras.todayText || D;
  if (typeof extras.today === "function") {
    plugin.isTodayTask = extras.today;
  }
  if (typeof extras.snoozed === "function") {
    plugin.isSnoozedTodayTask = extras.snoozed;
  }
  const timers = extras.timers || new FakeTimers();
  plugin.freshnessSliceSetTimeout = timers.setTimeout;
  plugin.freshnessSliceClearTimeout = timers.clearTimeout;
  plugin.freshnessSliceNoteBound = extras.noteBound == null ? 1 : extras.noteBound;
  plugin.freshnessSliceTaskBound = extras.taskBound == null ? 1000 : extras.taskBound;
  plugin.freshnessSliceTimeBudgetMs = extras.timeBudget == null ? 0 : extras.timeBudget;
  plugin.freshnessSliceTrace = [];
  plugin.onload();
  return { plugin, timers, app };
}

function pumpSlices(plugin, timers, limit = 10000) {
  let n = 0;
  while (n < limit) {
    if (!plugin.freshnessSliceJob && timers.pending() === 0) {
      break;
    }
    if (!timers.runNext()) {
      break;
    }
    n += 1;
  }
  return n;
}

function noteTasks(noteCount, perNote) {
  const tasks = [];
  for (let note = 0; note < noteCount; note += 1) {
    const notePath = `freshness/note-${String(note).padStart(4, "0")}.md`;
    for (let row = 0; row < perNote; row += 1) {
      const index = note * perNote + row;
      tasks.push(
        makeFreshnessTask({
          path: notePath,
          lineNumber: row,
          description: `Synthetic task ${index}`,
          originalMarkdown: `- [ ] #task Synthetic task ${index}`,
          blockLink: ` ^t${index}`,
          isBlocked: () => false,
        }),
      );
    }
  }
  return tasks;
}

test("background slices publish a memo that matches a cold rebuild", () => {
  withMissingConfig(() => {
    const tasks = noteTasks(6, 4);
    const { plugin, timers } = loadSlicedPlugin(tasks);
    try {
      assert.equal(plugin.freshnessRequestBackgroundMemo(), true);
      const slices = pumpSlices(plugin, timers);
      assert.ok(slices >= 6, "signing six notes at bound 1 takes at least six slices");
      assert.equal(plugin.freshnessSliceJob, null);
      assert.equal(plugin.freshnessMemoPublishCount, 1);
      assertMatchesFullRebuild(plugin);
    } finally {
      plugin.onunload();
    }
  });
});

test("in-place edits, date aliases, recurrence, and dependencies stay aligned", () => {
  withMissingConfig(() => {
    const tasks = [
      makeFreshnessTask({
        path: "notes/a.md",
        lineNumber: 0,
        dueDate: "2026-10-08",
        due: "2026-10-20",
        originalMarkdown: "- [ ] #task Divergent",
        blockLink: " ^a",
      }),
      makeFreshnessTask({
        path: "notes/b.md",
        lineNumber: 0,
        recurrence: { toText: () => "every week" },
        isRecurring: true,
        originalMarkdown: "- [ ] #task Recurring 🔁 every week",
        blockLink: " ^b",
      }),
      makeFreshnessTask({
        path: "notes/c.md",
        lineNumber: 0,
        description: "Owner",
        originalMarkdown:
          "- [?] #task Owner [dependsOn:: notes/a.md__a] ^c\n  - ⛓️ **DEPENDS ON:** [[notes/a.md#^a]]",
        blockLink: " ^c",
        dependsOn: ["notes/a.md__a"],
        isBlocked: (all) =>
          (Array.isArray(all) ? all : []).some(
            (task) =>
              task &&
              task.blockLink === " ^a" &&
              task.status &&
              task.status.type !== "DONE",
          ),
      }),
    ];
    const { plugin, timers } = loadSlicedPlugin(tasks);
    try {
      plugin.freshnessRequestBackgroundMemo();
      pumpSlices(plugin, timers);
      assertMatchesFullRebuild(plugin);

      tasks[0].description = "Divergent edited";
      tasks[0].originalMarkdown = "- [ ] #task Divergent edited";
      plugin.freshnessTasksGen += 1;
      plugin.freshnessRequestBackgroundMemo();
      pumpSlices(plugin, timers);
      assert.equal(plugin.freshnessMemo.rows[0].text, "Divergent edited");
      assertMatchesFullRebuild(plugin);

      tasks[0].status = { type: "DONE", name: "Done", symbol: "x" };
      tasks[0].done = true;
      plugin.freshnessTasksGen += 1;
      plugin.freshnessRequestBackgroundMemo();
      pumpSlices(plugin, timers);
      assert.equal(plugin.freshnessMemo.rows[2].laneVisible, true);
      assertMatchesFullRebuild(plugin);
    } finally {
      plugin.onunload();
    }
  });
});

test("note removal, rename, and reorder stay aligned with a cold rebuild", () => {
  withMissingConfig(() => {
    const tasks = noteTasks(4, 2);
    const { plugin, timers } = loadSlicedPlugin(tasks);
    try {
      plugin.freshnessRequestBackgroundMemo();
      pumpSlices(plugin, timers);

      const removed = tasks.splice(2, 2);
      plugin.freshnessTasksGen += 1;
      plugin.freshnessRequestBackgroundMemo();
      pumpSlices(plugin, timers);
      assertMatchesFullRebuild(plugin);

      removed[0].path = "freshness/renamed.md";
      removed[1].path = "freshness/renamed.md";
      tasks.push(...removed);
      plugin.freshnessNoteCacheGen = (plugin.freshnessNoteCacheGen || 0) + 1;
      plugin.freshnessTasksGen += 1;
      plugin.freshnessRequestBackgroundMemo();
      pumpSlices(plugin, timers);
      assertMatchesFullRebuild(plugin);

      tasks.reverse();
      plugin.freshnessTasksGen += 1;
      plugin.freshnessRequestBackgroundMemo();
      pumpSlices(plugin, timers);
      assertMatchesFullRebuild(plugin);
    } finally {
      plugin.onunload();
    }
  });
});

test("today, snooze, and config changes rebuild the sliced memo", () => {
  withMissingConfig(() => {
    const tasks = [
      makeFreshnessTask({
        path: "notes/a.md",
        originalMarkdown: "- [ ] #task Today row",
        blockLink: " ^a",
      }),
    ];
    let today = false;
    let snoozed = false;
    const { plugin, timers } = loadSlicedPlugin(tasks, {
      today: () => today,
      snoozed: () => snoozed,
    });
    try {
      plugin.freshnessRequestBackgroundMemo();
      pumpSlices(plugin, timers);
      const first = plugin.freshnessMemo;
      today = true;
      plugin.freshnessTasksGen += 1;
      plugin.freshnessRequestBackgroundMemo();
      pumpSlices(plugin, timers);
      assert.notEqual(plugin.freshnessMemo, first);
      assertMatchesFullRebuild(plugin);

      snoozed = true;
      plugin.freshnessTasksGen += 1;
      plugin.freshnessRequestBackgroundMemo();
      pumpSlices(plugin, timers);
      assertMatchesFullRebuild(plugin);

      plugin.refreshFreshnessConfig();
      plugin.freshnessRequestBackgroundMemo();
      pumpSlices(plugin, timers);
      assertMatchesFullRebuild(plugin);
    } finally {
      plugin.onunload();
    }
  });
});

test("invalidation between slices never publishes a mixed generation", () => {
  withMissingConfig(() => {
    const tasks = noteTasks(8, 3);
    const { plugin, timers } = loadSlicedPlugin(tasks);
    try {
      plugin.freshnessSliceTrace = [];
      plugin.freshnessRequestBackgroundMemo();
      assert.equal(timers.runNext(), true, "the first slice starts");
      assert.ok(plugin.freshnessSliceJob);
      assert.equal(plugin.freshnessMemoPublishCount || 0, 0);

      tasks[0].description = "Synthetic task 0 edited";
      tasks[0].originalMarkdown = "- [ ] #task Synthetic task 0 edited";
      plugin.freshnessTasksGen += 1;
      pumpSlices(plugin, timers);
      assert.equal(plugin.freshnessMemoPublishCount, 1);
      assert.equal(plugin.freshnessMemo.rows[0].text, "Synthetic task 0 edited");
      assertMatchesFullRebuild(plugin);
    } finally {
      plugin.onunload();
    }
  });
});

test("unload during slices cancels the job and does not publish", () => {
  withMissingConfig(() => {
    const tasks = noteTasks(8, 2);
    const { plugin, timers } = loadSlicedPlugin(tasks);
    plugin.freshnessRequestBackgroundMemo();
    assert.equal(timers.runNext(), true);
    assert.ok(plugin.freshnessSliceJob);
    assert.equal(plugin.freshnessMemo, null);
    plugin.onunload();
    assert.equal(plugin.freshnessSliceJob, null);
    assert.equal(plugin.freshnessMemo, null);
    assert.equal(plugin.freshnessMemoPublishCount || 0, 0);
    assert.equal(timers.pending(), 0, "unload clears the slice timer");
  });
});

test("a synchronous ensure while a sliced build is in flight reuses progress", () => {
  withMissingConfig(() => {
    const tasks = noteTasks(10, 2);
    const { plugin, timers } = loadSlicedPlugin(tasks);
    try {
      const evaluated = [];
      const original = plugin.freshnessEvaluateNoteTasks;
      plugin.freshnessEvaluateNoteTasks = function counted(entries, ...rest) {
        evaluated.push(entries.length > 0 ? entries[0].task.path : "");
        return original.call(this, entries, ...rest);
      };
      plugin.freshnessRequestBackgroundMemo();
      assert.equal(timers.runNext(), true);
      const mid = plugin.freshnessSliceJob;
      assert.ok(mid);
      assert.ok(mid.signIndex > 0);
      const memo = plugin.freshnessEnsureMemo(NOW);
      assert.equal(plugin.freshnessSliceJob, null);
      assert.equal(plugin.freshnessMemoPublishCount, 1);
      assert.equal(memo.rows.length, 20);
      assert.equal(timers.pending(), 1, "a synchronous publish coalesces one announce timer");
      assert.equal(timers.runNext(), true, "the announce timer paints the footer once");
      assert.equal(timers.pending(), 0);
      const afterEnsure = evaluated.length;
      plugin.freshnessEvaluateNoteTasks = original;
      assertMatchesFullRebuild(plugin);
      assert.ok(afterEnsure >= 10);
    } finally {
      plugin.onunload();
    }
  });
});

test("each generation publishes exactly once", () => {
  withMissingConfig(() => {
    const tasks = noteTasks(5, 2);
    const { plugin, timers } = loadSlicedPlugin(tasks);
    try {
      plugin.freshnessRequestBackgroundMemo();
      pumpSlices(plugin, timers);
      assert.equal(plugin.freshnessMemoPublishCount, 1);
      plugin.freshnessRequestBackgroundMemo();
      pumpSlices(plugin, timers);
      assert.equal(plugin.freshnessMemoPublishCount, 1, "a current memo does not republish");

      tasks[0].description = "edited";
      tasks[0].originalMarkdown = "- [ ] #task edited";
      plugin.freshnessTasksGen += 1;
      plugin.freshnessRequestBackgroundMemo();
      pumpSlices(plugin, timers);
      assert.equal(plugin.freshnessMemoPublishCount, 2);
      plugin.freshnessEnsureMemo(NOW);
      assert.equal(plugin.freshnessMemoPublishCount, 2);
    } finally {
      plugin.onunload();
    }
  });
});

test("slice bounds are operation counts: one note per slice at bound 1", () => {
  withMissingConfig(() => {
    const tasks = noteTasks(5, 4);
    const { plugin, timers } = loadSlicedPlugin(tasks, { noteBound: 1, timeBudget: 0 });
    try {
      plugin.freshnessSliceTrace = [];
      plugin.freshnessRequestBackgroundMemo();
      pumpSlices(plugin, timers);
      const notes = plugin.freshnessSliceTrace.map((row) => row.notes);
      assert.ok(notes.length >= 5);
      assert.ok(
        notes.every((count) => count <= 1),
        "no slice evaluates more than the note bound",
      );
      assert.equal(plugin.freshnessSliceJob, null);
      const jobSlices = notes.length;
      assert.ok(jobSlices >= 11, "five sign slices, five eval slices, and assemble");
    } finally {
      plugin.onunload();
    }
  });
});

test("every background slice runs through the traced freshness-memo-slice lane", () => {
  withMissingConfig(() => {
    const tasks = noteTasks(3, 2);
    const { plugin, timers } = loadSlicedPlugin(tasks);
    try {
      const lanes = [];
      const original = plugin.burstRefreshRunLane.bind(plugin);
      plugin.burstRefreshRunLane = function traced(key, work, options) {
        lanes.push({ key, continuation: Boolean(options && options.continuation) });
        return original(key, work, options);
      };
      plugin.freshnessRequestBackgroundMemo();
      pumpSlices(plugin, timers);
      const sliceLanes = lanes.filter((row) => row.key === FRESHNESS_MEMO_SLICE_LANE);
      assert.ok(sliceLanes.length >= 3);
      assert.ok(sliceLanes.every((row) => row.continuation === true));
      assert.ok(lanes.some((row) => row.key === "freshness-status-bar" && row.continuation === true), "a publish announces the footer once");
    } finally {
      plugin.onunload();
    }
  });
});

test("status-bar and marks lanes paint from a published memo without a long ensure", () => {
  withMissingConfig(() => {
    const tasks = noteTasks(4, 2);
    const { plugin, timers } = loadSlicedPlugin(tasks);
    try {
      let ensureCalls = 0;
      let drainCalls = 0;
      const originalEnsure = plugin.freshnessEnsureMemo.bind(plugin);
      const originalDrain = plugin.freshnessMemoDrainToCurrent.bind(plugin);
      plugin.freshnessEnsureMemo = function countedEnsure(...args) {
        ensureCalls += 1;
        return originalEnsure(...args);
      };
      plugin.freshnessMemoDrainToCurrent = function countedDrain(...args) {
        drainCalls += 1;
        return originalDrain(...args);
      };
      plugin.dependencyNavApi = () => ({
        walkMode: {
          version: 3,
          current: () => "s",
          setAttention: () => ({ ok: true }),
        },
      });
      plugin.tasksCacheState = () => "Warm";
      plugin.isTodayCacheReady = () => true;
      plugin.freshnessStatusEl = { classList: { add() {}, remove() {} } };
      plugin.burstRefreshRunLane("freshness-status-bar", () => {
        plugin.updateFreshnessStatusBar();
      });
      assert.equal(ensureCalls, 0, "the background paint path does not call ensure");
      assert.equal(drainCalls, 0, "the background paint path does not drain");
      assert.ok(
        plugin.freshnessSliceJob || timers.pending() > 0,
        "a missing memo schedules background slices",
      );
      pumpSlices(plugin, timers);
      plugin.burstRefreshRunLane("freshness-status-bar", () => {
        plugin.updateFreshnessStatusBar();
      });
      assert.equal(ensureCalls, 0);
      assert.equal(drainCalls, 0);
      plugin.burstRefreshRunLane("freshness-marks", () => {
        plugin.rebuildFreshnessMarkSnapshot();
      });
      assert.equal(plugin.freshnessMarkSnapshot.memo, plugin.freshnessMemo);
    } finally {
      plugin.onunload();
    }
  });
});

test("a write stream publishes by the staleness deadline", () => {
  withMissingConfig(() => {
    const tasks = noteTasks(8, 3);
    const { plugin, timers } = loadSlicedPlugin(tasks);
    try {
      plugin.freshnessRequestBackgroundMemo();
      assert.equal(timers.runNext(), true, "the first slice starts");
      plugin.freshnessMemoStaleSince = Date.now() - 2000;
      let n = 0;
      while ((plugin.freshnessSliceJob || timers.pending() > 0) && n < 100) {
        if (!timers.runNext()) break;
        n += 1;
        plugin.freshnessTasksGen += 1;
      }
      assert.equal(plugin.freshnessMemoPublishCount, 1, "the deadline drains to current instead of hanging");
      assert.equal(plugin.freshnessMemoStaleSince, null, "a publish clears the staleness clock");
    } finally {
      plugin.onunload();
    }
  });
});

// NR6 and NR8 (docs/freshness.md §10) through both production builds: the
// synchronous ensure and the sliced background build.
for (const build of ["ensure", "background"]) {
  test(`a note keeps its place until the day or config changes (${build})`, () => {
    withMissingConfig(() => {
      const pending = (path, line, createdDate) =>
        makeFreshnessTask({
          path,
          lineNumber: line - 1,
          status: { type: "IN_PROGRESS", name: "Pending", symbol: "/" },
          createdDate,
          originalMarkdown: `- [/] #task ${path} ${line} [fresh:: 2026-10-07]`,
        });
      const a9 = pending("notes/a.md", 9, "2026-10-01");
      const tasks = [
        pending("notes/c.md", 1, "2026-10-03"),
        pending("notes/b.md", 5, "2026-10-04"),
        pending("notes/a.md", 3, "2026-10-03"),
        pending("notes/b.md", 1, "2026-10-02"),
        a9,
      ];
      const start = (extras) => {
        const { plugin, timers } = loadSlicedPlugin(tasks, extras);
        const order = () => {
          if (build === "ensure") {
            plugin.freshnessEnsureMemo(NOW);
          } else {
            assert.equal(plugin.freshnessRequestBackgroundMemo(), true);
            pumpSlices(plugin, timers);
          }
          assert.equal(plugin.freshnessSliceJob, null);
          return plugin.freshnessMemo.queue.map(
            (entry) => `${entry.path.slice("notes/".length)}:${entry.line}`,
          );
        };
        return { plugin, order };
      };
      const extras = {};
      const { plugin, order } = start(extras);
      try {
        assert.deepEqual(
          order(),
          ["a.md:9", "a.md:3", "b.md:1", "b.md:5", "c.md:1"],
        );

        // NR6: answering a9 leaves a.md first.
        a9.originalMarkdown = a9.originalMarkdown.replace("2026-10-07", D);
        plugin.freshnessTasksGen += 1;
        assert.deepEqual(order(), ["a.md:3", "b.md:1", "b.md:5", "c.md:1"]);

        // NR8: a config change starts the places over.
        const snapshot = plugin.freshnessConfigSnapshot(NOW);
        plugin.freshnessConfigSnapshot = () => ({
          ...snapshot,
          config: { ...snapshot.config, rottenDailyBudget: 3 },
        });
        const afterConfig = order();
        assert.deepEqual(
          afterConfig,
          ["b.md:1", "b.md:5", "a.md:3", "c.md:1"],
        );
        const cold = start();
        try {
          assert.deepEqual(cold.order(), afterConfig);
        } finally {
          cold.plugin.onunload();
        }

        // NR8: so does a new day. Answering b.md:1 first gives the
        // remembered and the fresh order something to disagree about.
        const b1 = tasks[3];
        b1.originalMarkdown = b1.originalMarkdown.replace("2026-10-07", D);
        plugin.freshnessTasksGen += 1;
        assert.deepEqual(order(), ["b.md:5", "a.md:3", "c.md:1"]);
        extras.todayText = "2026-10-09";
        const nextDay = order();
        assert.deepEqual(
          nextDay,
          ["a.md:3", "a.md:9", "c.md:1", "b.md:5", "b.md:1"],
        );
        const coldNextDay = start({ todayText: "2026-10-09" });
        try {
          assert.deepEqual(coldNextDay.order(), nextDay);
        } finally {
          coldNextDay.plugin.onunload();
        }
      } finally {
        plugin.onunload();
      }
      assert.equal(plugin.freshnessNotePlaces, null, "unload forgets the places");
    });
  });
}

test("unload clears the coalesced announce timer", () => {
  withMissingConfig(() => {
    const tasks = noteTasks(3, 2);
    const { plugin, timers } = loadSlicedPlugin(tasks);
    try {
      plugin.freshnessAnnounceMemo();
      assert.equal(timers.pending(), 1, "a publish coalesces one announce timer");
      plugin.onunload();
      assert.equal(timers.pending(), 0, "unload clears the announce timer");
      assert.equal(plugin.freshnessMemoAnnounceTimer, null);
    } finally {
      try {
        plugin.onunload();
      } catch (error) {}
    }
  });
});
