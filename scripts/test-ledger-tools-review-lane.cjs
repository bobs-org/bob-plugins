// REVIEW lane: bob-cli's L vectors and the REVIEW + PENDING sum over the A
// vectors, both through the live plugin, then the badge, the startup wait, and
// the repaints around them.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const {
  agentWalkFixture, reviewLaneFixture, vectorConfig,
} = require("./agent-walk-vector-helpers.cjs");
const { LedgerToolsPlugin, Node, agentNote, link, makeVault } = require("./agent-walk-live-harness.cjs");
const {
  TODAY_RELOAD_EVENT, dashboardLaneBadgeModel, dashboardLaneBudgetFromTasks, laneBudgetFromTasks,
  laneWalkQueueFromTasks, loadPlanCaps, planBlockModel, workBadgeTone,
} = LedgerToolsPlugin.helpers;

const NOW = new Date(reviewLaneFixture.defaults.now);
const DAILY = "2026/20261117.md";

function applyStep(vault, step) {
  if (step.config !== undefined) {
    vault.setConfig(vectorConfig(step.config));
    vault.plugin.agentWalkMinuteTick();
  }
  for (const [notePath, text] of Object.entries(step.notes)) vault.write(notePath, text);
  vault.loadToday();
}

const byPlace = (left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : left.line - right.line);
// The rows one whole lane counts, asked one task at a time.
function laneRows(vault, lane, reviewGroupOf) {
  return vault.tasksApi.list
    .filter((task) => laneBudgetFromTasks([task], new Date(), null, lane, reviewGroupOf).count === 1)
    .map((task) => ({ path: task.path, line: task.lineNumber + 1 }))
    .sort(byPlace);
}

for (const vector of reviewLaneFixture.vectors) {
  test(`${vector.id} live: ${vector.title}`, (t) => {
    const vault = makeVault(t);
    const { api } = vault.plugin;
    const group = (task) => vault.plugin.reviewLaneGroup(task);
    for (const step of vector.steps) {
      const where = `${vector.id} ${step.name}`;
      applyStep(vault, step);
      const { rows, plan, sections } = step;
      assert.deepEqual(laneRows(vault, "review", group), rows.review || [], `${where}: review rows`);
      assert.deepEqual(laneRows(vault, "pending", group), rows.pending, `${where}: pending rows`);
      assert.deepEqual(api.pendingBudget(), plan.pending, `${where}: pending`);
      const cap = loadPlanCaps().caps.maxReview;
      assert.deepEqual(api.reviewBudget(), plan.review || { count: null, cap, over: false }, `${where}: review`);
      const badges = { review: api.dashboardLaneBudget("review"), pending: api.dashboardLaneBudget("pending") };
      assert.deepEqual({ review: badges.review.section, pending: badges.pending.section }, sections, where);
      assert.equal(api.laneWalk.queue().counts.pending, sections.pending, `${where}: ]w`);
      if (plan.review) {
        assert.deepEqual([badges.review.lane, badges.review.cap], [plan.review.count, plan.review.cap], where);
        const { groups } = badges.review;
        assert.equal(groups.needs_you + groups.failed + groups.review, sections.review, `${where}: groups`);
      }
    }
  });
}

test("REVIEW and PENDING split the old PENDING, and REVIEW is part of the agent walk", (t) => {
  let reviewed = 0;
  for (const vector of [...agentWalkFixture.vectors, ...reviewLaneFixture.vectors]) {
    const run = { after: (cleanup) => cleanups.push(cleanup), mock: t.mock };
    const cleanups = [];
    t.mock.timers.reset();
    const vault = makeVault(run);
    for (const step of vector.steps) {
      const where = `${vector.id} ${step.name}`;
      applyStep(vault, step);
      const review = laneRows(vault, "review", (task) => vault.plugin.reviewLaneGroup(task));
      const pending = laneRows(vault, "pending", (task) => vault.plugin.reviewLaneGroup(task));
      assert.deepEqual([...review, ...pending].sort(byPlace), laneRows(vault, "pending"), where);
      const queue = vault.queue();
      const walked = new Set((queue.entries || []).map((entry) => `${entry.path}:${entry.line}`));
      for (const row of review) assert.ok(walked.has(`${row.path}:${row.line}`), `${where}: ${row.path}:${row.line}`);
      reviewed += review.length;
    }
    for (const cleanup of cleanups) cleanup();
  }
  assert.ok(reviewed > 0, "no vector reached REVIEW");
});

const THREE = {
  [DAILY]: "## Pomodoros\n- [ ] () — FOCUS\n  - [[work#^today]]\n",
  "work.md": [
    `- [/] #task Back ${link("done")}`,
    `- [/] #task Broken ${link("bad")}`,
    `- [/] #task Moving ${link("busy")}`,
    `- [/] #task Planned ${link("done")} ^today`,
    "",
  ].join("\n"),
  "agents/2026/done.md": agentNote("done", "review"),
  "agents/2026/bad.md": agentNote("bad", "failed"),
  "agents/2026/busy.md": agentNote("busy", "running"),
};

test("isInReview reads line text and a path, and never throws", (t) => {
  const vault = makeVault(t, { notes: THREE });
  const { isInReview } = vault.plugin.api;
  const ask = (originalMarkdown, notePath = "work.md") => isInReview({ originalMarkdown, path: notePath });
  const done = link("done");
  for (const line of [
    `- [/] #task A ${done}`, `  * [/] #task A ${done}`, `> - [/] #task A ${done}`, `1. [/] #task A ${done}`,
  ]) assert.equal(ask(line), true, line);
  for (const line of [
    `- [ ] #task A ${done}`, `- [*] #task A ${done}`, `- [?] #task A ${done}`, `- [x] #task A ${done}`,
    `- #task A ${done}`, `- [/] A ${done}`, `- [/] #task A ${link("busy")}`, `- [/] #task A ${link("gone")}`,
    "- [/] #task A", "",
  ]) assert.equal(ask(line), false, line);
  assert.equal(ask(`- [/] #task A ${done}`, "dash.md"), false, "the walk skips the dashboard");
  assert.equal(ask(`- [/] #task A ${done}`, ""), false);
  assert.equal(isInReview({ originalMarkdown: `- [/] #task A ${done}`, file: { path: "work.md" } }), true);
  const hostile = { get originalMarkdown() { throw new Error("no"); } };
  for (const value of [null, undefined, 7, "x", {}, [], { originalMarkdown: 3, path: 4 }, hostile]) {
    assert.equal(isInReview(value), false);
  }
  // The text decides, not the object: one object, before and after a release.
  const task = { originalMarkdown: `- [/] #task A ${done}`, path: "work.md" };
  assert.equal(isInReview(task), true);
  task.originalMarkdown = `- [ ] #task A ${done}`;
  assert.equal(isInReview(task), false);
  task.originalMarkdown = `- [/] #task A ${done}`;
  // A plugin that never loaded has nothing to say either.
  assert.equal(Object.create(LedgerToolsPlugin.prototype).reviewLaneGroup(task), null);
});

test("navigation's lane notices split `[/]` tasks by the real API", (t) => {
  const { helpers: nav } = require("../plugins/bob-navigation-hotkeys/main.js");
  const vault = makeVault(t, { notes: THREE });
  vault.loadToday();
  vault.app.plugins.plugins["bob-ledger-tools"] = vault.plugin;
  const lines = THREE["work.md"].split("\n").slice(0, 3);
  const read = (symbol) => nav.readLaneBudgets(
    vault.app,
    lines.map((line, at) => ({ line: at, rawLine: line.replace("[/]", `[${symbol}]`) })),
    "work.md",
  );
  const budgets = read("/");
  // The whole lane, Today included: Back, Broken, and Planned.
  assert.deepEqual([budgets.review.count, budgets.pending.count], [3, 1]);
  const released = lines.map((_, line) => ({ line, fromStatus: "/" }));
  assert.deepEqual(
    nav.countReleasedLanes([{ path: "work.md", plan: { released } }], budgets),
    { releasedNextCount: 0, releasedPendingCount: 1, releasedReviewCount: 2 },
  );
  // Starting a Next task asks about the `[/]` line it is about to become.
  const started = lines.map((_, line) => ({ line, fromStatus: "*", toStatus: "/" }));
  assert.equal(nav.countReviewLaneMoves(read("*"), "work.md", started), 2);
  vault.setConfig("{ not json");
  vault.plugin.agentWalkMinuteTick();
  const refused = read("/");
  assert.deepEqual([refused.review, refused.pending.count], [null, 4]);
  assert.equal(nav.countReviewLaneMoves(refused, "work.md", released), 0);
});

test("answers are remembered until an agent note or the config changes", (t) => {
  const vault = makeVault(t, { notes: THREE });
  const { api } = vault.plugin;
  vault.loadToday();
  // The first build also reads each note once for its Gmail check.
  const queue = api.laneWalk.queue();
  const before = vault.counts.caches;
  for (let round = 0; round < 5; round += 1) {
    for (const task of vault.tasksApi.list) api.isInReview(task);
    api.dashboardLaneBudget("review");
  }
  assert.equal(vault.counts.caches, before, "no note is read twice");
  assert.equal(api.laneWalk.queue(), queue);
  assert.equal(queue.counts.pending, 1);
  // The lane walk must not outlive an agent's answer, although no task changed.
  vault.sources.set("agents/2026/bad.md", agentNote("bad", "running"));
  vault.index("agents/2026/bad.md");
  assert.equal(api.laneWalk.queue().counts.pending, 2);
  vault.setConfig("{ not json");
  vault.plugin.agentWalkMinuteTick();
  assert.equal(api.laneWalk.queue().counts.pending, 3, "a refused config leaves every row in PENDING");
});

test("the REVIEW badge: tones, tooltip, and accessible label", () => {
  const model = (section, extra = {}) => dashboardLaneBadgeModel({
    section, lane: section + (extra.today || 0), today: 0, snoozed: 0, cap: 8, over: section > 8,
    groups: { review: section, failed: 0, needs_you: 0 }, ...extra,
  }, "review");
  const tones = { 0: "grey", 1: "blue", 3: "blue", 4: "green", 5: "yellow", 6: "yellow", 7: "orange", 8: "magenta", 9: "red", 39: "red" };
  for (const [count, tone] of Object.entries(tones)) {
    assert.equal(model(Number(count)).tone, tone, count);
    assert.equal(workBadgeTone(Number(count), 8), tone, count);
    assert.equal(model(Number(count)).over, Number(count) > 8, count);
  }
  const busy = model(39, { today: 2, groups: { review: 38, failed: 1, needs_you: 0 } });
  assert.equal(busy.text, "REVIEW 39/8");
  assert.equal(busy.tooltip, "39 waiting on you: 38 to review · 1 failed. 2 more in TODAY.");
  assert.match(busy.aria, /^REVIEW: 39 of 8, 31 over the limit\. 39 waiting on you: .* Open REVIEW Tasks in dash\.$/);
  assert.equal(model(3, { snoozed: 1, groups: { review: 1, failed: 0, needs_you: 2 } }).tooltip,
    "3 waiting on you: 1 to review · 2 asking you. 1 snoozed until later today.");
  assert.equal(model(0).tooltip, "Nothing here is waiting on you.");
  assert.equal(model(0, { today: 1 }).tooltip, "Nothing here is waiting on you. 1 more in TODAY.");
  for (const budget of [null, { section: null, lane: null, cap: 8 }]) {
    const loading = dashboardLaneBadgeModel(budget, "review");
    assert.deepEqual([loading.text, loading.tone, loading.cap, loading.placeholder], ["REVIEW –", null, 8, true]);
    assert.match(loading.tooltip, /load/);
  }
  // The other lanes keep their own words.
  assert.match(dashboardLaneBadgeModel({ section: 1, lane: 2, today: 1, cap: 10 }, "pending").tooltip, /^1 in this section;/);
});

test("the daily block paints REVIEW between TODAY and WIP", async (t) => {
  const vault = makeVault(t, { notes: THREE, config: { plan: { max_review: 1 } } });
  vault.loadToday();
  const { plugin } = vault;
  const host = new Node();
  plugin.paintPlanBlock(host, DAILY);
  await new Promise(setImmediate);
  const block = host.children[0];
  const [row, ...rest] = block.children;
  assert.equal(row.cls, "bob-plan-badges", "the badges come first, on a line of their own");
  assert.ok(rest.every((child) => !child.classes.has("bob-plan-chip")), "types, roots, and lints sit below them");
  const chips = row.children;
  assert.deepEqual(chips.map((chip) => [...chip.classes].find((name) => /^bob-plan-(?!chip|over)/.test(name))),
    ["bob-plan-plan", "bob-plan-in-review", "bob-plan-pending", "bob-plan-next", "bob-plan-ready"]);
  assert.match(block.attrs["aria-label"], /^TODAY 1\/10, REVIEW 2\/1, WIP 1\/10, NEXT 0\/15, READY 0\/100$/);
  const chip = chips[1];
  assert.ok(!chip.classes.has("bob-plan-review"), "that class is the NEW/ROTTEN chips'");
  assert.ok(chip.classes.has("bob-work-tone-red"));
  assert.deepEqual(chip.children.map((child) => child.text), ["REVIEW", "2/1"]);
  assert.equal(chip.attrs.title, "2 waiting on you: 1 to review · 1 failed. 1 more in TODAY.");
  assert.equal(chip.attrs.href, "dash#REVIEW Tasks");
  const opened = [];
  vault.app.workspace.openLinkText = (...args) => opened.push(args);
  chip.listeners.click({ preventDefault() {} });
  chip.listeners.keydown({ key: "Enter", preventDefault() {}, ctrlKey: true });
  assert.deepEqual(opened, [["dash#REVIEW Tasks", DAILY, false], ["dash#REVIEW Tasks", DAILY, true]]);
  // PENDING's badge says WIP and still opens the heading in Bryan's dash.
  const wip = chips[2];
  assert.deepEqual(wip.children.map((child) => child.text), ["WIP", "1/10"]);
  assert.match(wip.attrs["aria-label"], /^WIP: 1 of 10 in this section.* Open PENDING Tasks in dash\.$/);
  assert.match(wip.attrs.title, /Open PENDING Tasks in dash\.$/);
  assert.equal(wip.attrs.href, "dash#PENDING Tasks");
  wip.listeners.click({ preventDefault() {} });
  assert.deepEqual(opened.at(-1), ["dash#PENDING Tasks", DAILY, false]);
  const lints = block.children.filter((child) => child.classes.has("bob-plan-lint")).map((child) => child.text);
  assert.ok(lints.includes("REVIEW has 2/1 tasks; walk them with ]a  review_cap_exceeded"), lints.join("\n"));

  const styles = fs.readFileSync(path.join(__dirname, "../plugins/bob-ledger-tools/styles.css"), "utf8");
  const pending = styles.match(/[^\n]*\.bob-plan-pending\b[^\n]*/g).filter((line) => /ready-(label|value)|\.bob-plan \./.test(line));
  assert.ok(pending.length >= 5);
  for (const line of pending) {
    assert.ok(styles.includes(line.replace(".bob-plan-pending", ".bob-plan-in-review")), `REVIEW lacks: ${line}`);
  }
});

test("the dashboard badge accepts REVIEW and follows its agents", (t) => {
  const vault = makeVault(t, { notes: THREE });
  vault.loadToday();
  const { api } = vault.plugin;
  const row = new Node();
  const badge = api.renderDashboardLaneBadge(row, { lane: "review", sourcePath: "dash.md" });
  const value = () => badge.children.map((child) => child.text).join(" ");
  assert.ok(badge.classes.has("bob-plan-in-review"));
  assert.equal(value(), "REVIEW 2/8");
  vault.write("agents/2026/bad.md", agentNote("bad", "accepted"));
  vault.flush();
  assert.equal(value(), "REVIEW 1/8");
  assert.ok(badge.attrs.class.split(" ").includes("bob-plan-in-review"));
  assert.equal(badge.attrs.title, "1 waiting on you: 1 to review. 1 more in TODAY.");
  vault.setConfig({ agents: { folder: 7 } });
  vault.plugin.agentWalkMinuteTick();
  vault.flush();
  assert.equal(value(), "REVIEW –", "never 0");
  assert.match(badge.attrs.title, /^REVIEW unavailable: agents\.folder in .* must be a string\. Its tasks count as WIP\.$/);
  assert.equal(api.dashboardLaneBudget("pending").section, 3);
  assert.equal(api.renderDashboardLaneBadge(row, { lane: "reviews" }), null);
});

test("startup shows – until every linked agent note is indexed", (t) => {
  const vault = makeVault(t, { notes: THREE, indexed: false });
  const { plugin } = vault;
  const { api } = plugin;
  const sections = () => ["review", "pending", "next"].map((lane) => api.dashboardLaneBudget(lane).section);
  vault.loadToday();
  assert.deepEqual(sections(), [null, null, 0]);
  assert.deepEqual(api.reviewBudget(), { count: null, cap: 8, over: false });
  assert.deepEqual({ ...api.laneWalk.queue() }, { available: false, reason: "agents" });
  assert.equal(dashboardLaneBadgeModel(api.dashboardLaneBudget("pending"), "pending").text, "WIP –");
  vault.triggers.length = 0;
  vault.index("agents/2026/done.md");
  vault.index("agents/2026/bad.md");
  vault.flush();
  assert.deepEqual(sections(), [null, null, 0], "one note is still missing");
  assert.deepEqual(vault.triggers.filter((event) => event === TODAY_RELOAD_EVENT), []);
  vault.index("agents/2026/busy.md");
  vault.flush();
  assert.deepEqual(sections(), [2, 1, 0]);
  assert.equal(vault.triggers.filter((event) => event === TODAY_RELOAD_EVENT).length, 1, "the lists catch up once");

  // From here on a new agent's note only leaves its own task in PENDING.
  vault.put("agents/2026/new.md", agentNote("new", "review"));
  vault.sources.set("work.md", `${THREE["work.md"]}- [/] #task New ${link("new")}\n`);
  vault.reindexTasks();
  vault.flush();
  assert.deepEqual(sections(), [2, 2, 0]);
  vault.index("agents/2026/new.md");
  vault.flush();
  assert.deepEqual(sections(), [3, 1, 0]);
});

test("Obsidian's first resolved ends the startup wait", (t) => {
  const vault = makeVault(t, { notes: THREE, indexed: false });
  vault.loadToday();
  const { api } = vault.plugin;
  assert.equal(api.dashboardLaneBudget("pending").section, null);
  vault.fire("metadata:resolved");
  vault.flush();
  assert.equal(api.dashboardLaneBudget("review").section, 0);
  assert.equal(api.dashboardLaneBudget("pending").section, 3);
  vault.index("agents/2026/done.md");
  vault.flush();
  assert.equal(api.dashboardLaneBudget("review").section, 1);
});

test("a cold Tasks cache never ends the startup wait", (t) => {
  const vault = makeVault(t, { notes: THREE, indexed: false, warm: false });
  vault.loadToday();
  assert.equal(vault.plugin.reviewLaneSettled(), false);
  for (const name of ["done", "bad", "busy"]) vault.index(`agents/2026/${name}.md`);
  vault.flush();
  assert.equal(vault.plugin.reviewLaneSettled(), false);
  assert.equal(vault.plugin.api.reviewBudget().count, null);
  vault.tasksApi.state = "Warm";
  vault.reindexTasks();
  vault.flush();
  assert.equal(vault.plugin.api.dashboardLaneBudget("review").section, 2);
});

test("a return, a redo, and a second return each repaint once and write nothing", async (t) => {
  const vault = makeVault(t, { notes: THREE });
  vault.loadToday();
  const { plugin } = vault;
  const host = new Node();
  plugin.planBlockViews = new Set([{ el: host, sourcePath: DAILY }]);
  let paints = 0;
  const paint = plugin.paintPlanBlock;
  plugin.paintPlanBlock = function counted(...args) { paints += 1; return paint.apply(this, args); };
  const after = async (change) => {
    paints = 0;
    vault.triggers.length = 0;
    change();
    vault.flush();
    await new Promise(setImmediate);
    const text = host.children.length ? host.children[0].attrs["aria-label"].match(/REVIEW \S+, WIP \S+(?=,)/)[0] : "";
    return { paints, reloads: vault.triggers.filter((event) => event === TODAY_RELOAD_EVENT).length, text };
  };
  const agent = (name, text) => () => { vault.sources.set(`agents/2026/${name}.md`, text); vault.index(`agents/2026/${name}.md`); };
  await after(() => plugin.schedulePlanBlockRerender());
  const taskNote = vault.sources.get("work.md");
  assert.deepEqual(await after(agent("busy", agentNote("busy", "review"))),
    { paints: 1, reloads: 1, text: "REVIEW 3/8, WIP 0/10" }, "returned");
  assert.deepEqual(await after(agent("busy", agentNote("busy", "review", "change_request: 5a0c\n"))),
    { paints: 1, reloads: 1, text: "REVIEW 2/8, WIP 1/10" }, "sent back");
  assert.deepEqual(await after(agent("busy", agentNote("busy", "review_thin"))),
    { paints: 1, reloads: 1, text: "REVIEW 3/8, WIP 0/10" }, "returned again");
  assert.equal(vault.sources.get("work.md"), taskNote);

  // Saves that move no task never reload the lists: a heartbeat, another
  // agent's note, prose above the tasks, and a note without tasks.
  const quiet = async (change, why) => assert.equal((await after(change)).reloads, 0, why);
  await quiet(agent("busy", agentNote("busy", "review_thin", "summary: More detail\n")), "same state");
  await quiet(agent("other", agentNote("other", "review")), "an agent no [/] task links");
  await quiet(() => vault.write("work.md", `Typing.\n\n${taskNote}`), "typing moves line numbers");
  await quiet(() => vault.write("notes.md", "# Notes\n"), "an unrelated note");
  await quiet(() => plugin.agentWalkMinuteTick(), "a quiet minute");

  // A config edit counts as a change, whoever notices it first.
  vault.setConfig({ agents: { folder: 7 } });
  assert.equal((await after(() => plugin.updateFreshnessStatusBar())).reloads, 1);
  vault.setConfig({});
  assert.deepEqual(await after(() => plugin.agentWalkMinuteTick()),
    { paints: 1, reloads: 1, text: "REVIEW 3/8, WIP 0/10" });
});

test("a burst of returns is one refresh", (t) => {
  const vault = makeVault(t, { notes: THREE });
  vault.loadToday();
  vault.plugin.setupBurstRefreshCoordinator({ now: () => Date.now() });
  // The freshness snapshot reloads the lists for its own reasons, so count ours.
  let changes = 0;
  const refresh = vault.plugin.refreshReviewLane;
  vault.plugin.refreshReviewLane = function counted() {
    const changed = refresh.call(this);
    changes += Number(changed);
    return changed;
  };
  for (const name of ["busy", "bad", "done"]) vault.write(`agents/2026/${name}.md`, agentNote(name, "accepted"));
  assert.equal(vault.plugin.burstRefreshIsActive(), true);
  vault.flush();
  vault.flush();
  assert.equal(changes, 1);
  assert.equal(vault.plugin.api.dashboardLaneBudget("pending").section, 3);
});

// The REVIEW group of the `]s` walk, through the whole live plugin. Its rules
// are in `test-ledger-tools-freshness-in-review.cjs`.
const walked = (vault) => vault.plugin.freshnessMemo.queue.map((entry) => `${entry.tier} ${entry.line}`);

test("at startup every row waits in PENDING until the last agent note is read, then all move at once", (t) => {
  const notes = {
    ...THREE,
    "work.md": [
      `- [/] #task Back ${link("done")}`, `- [/] #task Broken ${link("bad")}`, `- [/] #task Moving ${link("busy")}`, "",
    ].join("\n"),
  };
  const vault = makeVault(t, { notes, indexed: false });
  vault.loadToday();
  const { plugin } = vault;
  plugin.freshnessEnsureMemo();
  const loading = ["pending 1", "pending 2", "pending 3"];
  assert.deepEqual(walked(vault), loading);
  const published = plugin.freshnessMemoPublishCount;
  for (const name of ["done", "bad"]) {
    vault.index(`agents/2026/${name}.md`);
    vault.flush();
    assert.deepEqual(walked(vault), loading, `${name} is read, busy is not`);
  }
  vault.index("agents/2026/busy.md");
  vault.flush();
  assert.deepEqual(walked(vault), ["in_review 2", "in_review 1", "pending 3"]);
  assert.equal(plugin.freshnessMemoPublishCount, published + 1);
  assert.equal(plugin.freshnessAgentGen, 1);
});

test("a note read without an event of its own reaches the review walk, with no footer to ask", (t) => {
  const vault = makeVault(t, { notes: THREE });
  vault.loadToday();
  const { plugin } = vault;
  // As on mobile, where no `a` panel ever builds the agent queue.
  plugin.updateFreshnessStatusBar = () => {};
  plugin.agentWalkLast = null;
  vault.put("agents/2026/new.md", agentNote("new", "review"));
  vault.sources.set("work.md", `${THREE["work.md"]}- [/] #task New ${link("new")}\n`);
  vault.reindexTasks();
  vault.flush();
  plugin.freshnessEnsureMemo();
  const tierOf = (line) => plugin.freshnessMemo.queue.find((entry) => entry.line === line).tier;
  assert.equal(tierOf(5), "pending");
  vault.caches.set("agents/2026/new.md", vault.caches.get("agents/2026/done.md"));
  vault.fire("metadata:resolved");
  vault.flush();
  assert.equal(tierOf(5), "in_review");
  assert.equal(plugin.agentWalkLast, null);
  // Once everything is read, `resolved` follows every save and asks nothing.
  const { agentWalkGeneration } = plugin;
  vault.fire("metadata:resolved");
  assert.equal(plugin.agentWalkGeneration, agentWalkGeneration);
});

test("an agents config that Bob refuses empties the REVIEW group until it is fixed", (t) => {
  const vault = makeVault(t, { notes: THREE });
  vault.loadToday();
  const { plugin } = vault;
  plugin.freshnessEnsureMemo();
  const on = ["in_review 2", "in_review 1", "pending 3"];
  assert.deepEqual(walked(vault), on);
  const configured = (config) => {
    vault.setConfig(config);
    vault.triggers.length = 0;
    plugin.agentWalkMinuteTick();
    vault.flush();
    const reloads = vault.triggers.filter((event) => event === TODAY_RELOAD_EVENT).length;
    return [walked(vault), plugin.api.freshness.counts().inReviewDue, reloads];
  };
  assert.deepEqual(configured({ agents: "everywhere" }), [["pending 1", "pending 2", "pending 3"], 0, 1]);
  assert.deepEqual(configured({}), [on, 2, 1]);
  assert.deepEqual(configured({ agents: { folder: "bots" } }), [["pending 1", "pending 2", "pending 3"], 0, 1]);
});

test("unload stops a pending refresh and forgets the lane", (t) => {
  const vault = makeVault(t, { notes: THREE });
  vault.loadToday();
  vault.triggers.length = 0;
  vault.sources.set("agents/2026/busy.md", agentNote("busy", "review"));
  vault.index("agents/2026/busy.md");
  vault.plugin.onunload();
  vault.flush();
  assert.deepEqual(vault.triggers, []);
  assert.equal(vault.plugin.reviewLaneHasSettled, false);
});

test("pure callers without an agent reader keep every [/] row in PENDING", () => {
  const task = (symbol, type) => ({
    path: "work.md", lineNumber: 0, status: { symbol, type }, description: "#task A", tags: [],
    originalMarkdown: `- [${symbol}] #task A ${link("done")}`, isBlocked: () => false,
  });
  const tasks = [task("/", "IN_PROGRESS"), task("*", "TODO")];
  const throws = () => { throw new Error("down"); };
  for (const reader of [undefined, null, throws]) {
    assert.equal(laneBudgetFromTasks(tasks, NOW, null, "pending", reader).count, 1);
    assert.equal(laneWalkQueueFromTasks(tasks, NOW, () => false, { reviewGroupOf: reader }).counts.pending, 1);
  }
  assert.deepEqual(laneBudgetFromTasks(tasks, NOW, null, "review", () => "review"), { count: 1, cap: 8, over: false });
  assert.deepEqual(laneBudgetFromTasks(tasks, NOW, null, "next", () => "review"), { count: 1, cap: 15, over: false });
  assert.throws(() => dashboardLaneBudgetFromTasks(tasks, NOW, null, "review", () => false));
  assert.throws(() => dashboardLaneBudgetFromTasks(tasks, NOW, null, "reviews", () => false));
  const block = (extra) => planBlockModel({ content: "", tasks, today: NOW, caps: null, sourcePath: DAILY, ...extra });
  assert.deepEqual([block().reviewText, block().pendingText], ["REVIEW –", "WIP 1/10"]);
  const split = block({ reviewGroupOf: (row) => (row.status.symbol === "/" ? "failed" : null) });
  assert.deepEqual([split.reviewText, split.pendingText, split.pending.count], ["REVIEW 1/8", "WIP 0/10", 0]);
});
