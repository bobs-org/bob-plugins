// The Work row of `dash.md` (docs/dashboard.md in bob-cli, "REVIEW section"):
// the note asks for WIP, NEXT, and READY, and REVIEW joins them. Its badges
// match the daily note's, and REVIEW opens a heading that `dash.md` has.
const assert = require("node:assert/strict");
const test = require("node:test");
const { Node, agentNote, link, makeVault } = require("./agent-walk-live-harness.cjs");

const DAILY = "2026/20261117.md";
const NOTES = {
  [DAILY]: "## Pomodoros\n- [ ] () — FOCUS\n  - [[work#^today]]\n",
  "work.md": [
    `- [/] #task Back ${link("done")}`,
    `- [/] #task Broken ${link("bad")}`,
    `- [/] #task Moving ${link("busy")}`,
    "- [*] #task Next",
    "- [ ] #task Ready",
    `- [/] #task Planned ${link("done")} ^today`,
    "",
  ].join("\n"),
  "agents/2026/done.md": agentNote("done", "review"),
  "agents/2026/bad.md": agentNote("bad", "failed"),
  "agents/2026/busy.md": agentNote("busy", "running"),
};
const WORK = { cls: "task-count-widget dashboard-badges", attr: { "aria-label": "Work badges" } };

function dash(t) {
  const vault = makeVault(t, { notes: NOTES });
  vault.loadToday();
  vault.api = vault.plugin.api;
  vault.widgets = () => [...(vault.plugin.dashboardLaneWidgets || [])];
  // Obsidian's metadata for `dash.md`: null while it has not read the note.
  vault.headings = (names) => {
    vault.files.set("dash.md", { path: "dash.md" });
    if (names) vault.caches.set("dash.md", { headings: names.map((heading) => ({ heading, level: 3 })) });
  };
  return vault;
}

// A Dataview block's component, which runs its cleanups when the block goes.
function makeComponent() {
  const cleanups = [];
  return { register: (cleanup) => cleanups.push(cleanup), unload: () => { for (const cleanup of cleanups) cleanup(); } };
}

// The row as the note draws it: its own TODAY chip, then one call per lane.
function drawRow(vault, { lanes = ["pending", "next"], component, row = new Node().createDiv(WORK) } = {}) {
  row.empty();
  row.createEl("a", { cls: "task-count-chip", text: "TODAY" });
  row.anchors = Object.fromEntries(lanes.map((lane) =>
    [lane, vault.api.renderDashboardLaneBadge(row, { lane, sourcePath: "dash.md", component })]));
  vault.api.renderReadyBadge(row, { sourcePath: "dash.md", component });
  return row;
}

const textOf = (badge) => badge.children.map((child) => child.text).join(" ") || badge.text;
const texts = (row) => row.children.map(textOf);
const FULL = ["TODAY", "REVIEW 2/8", "WIP 1/10", "NEXT 1/15", "READY 1/100"];

test("dash.md's own two lane calls draw REVIEW between TODAY and WIP", (t) => {
  const vault = dash(t);
  const row = drawRow(vault, { component: makeComponent() });
  assert.deepEqual(texts(row), FULL);
  assert.equal(textOf(row.anchors.pending), "WIP 1/10", "the caller still gets the lane it asked for");
  const review = row.children[1];
  assert.ok(review.classes.has("bob-plan-in-review"));
  assert.ok(!review.classes.has("bob-plan-review"), "that class is the NEW and ROTTEN chips'");
  assert.equal(vault.widgets().length, 3);
});

test("asking for REVIEW as well never makes a second one", (t) => {
  const vault = dash(t);
  for (const lanes of [["review", "pending", "next"], ["pending", "review", "next"], ["pending", "next", "review"]]) {
    const row = drawRow(vault, { lanes });
    assert.deepEqual(texts(row), FULL, lanes.join());
    assert.equal(textOf(row.anchors.review), "REVIEW 2/8", lanes.join());
    assert.equal(textOf(row.anchors.pending), "WIP 1/10", lanes.join());
  }
});

test("redraws replace the row's badges and leave other panes alone", (t) => {
  const vault = dash(t);
  const other = drawRow(vault, { component: makeComponent() });
  const otherBadges = [...other.children];
  const component = makeComponent();
  const row = drawRow(vault, { component });
  // The block runs again over the same row without emptying it.
  for (const lane of ["pending", "next"]) vault.api.renderDashboardLaneBadge(row, { lane, sourcePath: "dash.md", component });
  assert.deepEqual(texts(row).filter((text) => !/^READY/.test(text)), FULL.slice(0, 4));
  // Dataview replaces the row's element.
  const replacement = drawRow(vault, { component });
  assert.deepEqual(texts(replacement), FULL);
  assert.deepEqual(texts(row).filter((text) => /^(REVIEW|WIP|NEXT)/.test(text)), [], "the old row's badges are gone");
  assert.deepEqual(other.children, otherBadges);
  assert.equal(vault.widgets().length, 6);
});

test("both badges follow the agents, and unloading the block drops them", (t) => {
  const vault = dash(t);
  const component = makeComponent();
  const row = drawRow(vault, { component });
  vault.write("agents/2026/busy.md", agentNote("busy", "review"));
  vault.flush();
  assert.deepEqual(texts(row).slice(1, 3), ["REVIEW 3/8", "WIP 0/10"]);
  vault.write("agents/2026/busy.md", agentNote("busy", "running"));
  vault.write("agents/2026/bad.md", agentNote("bad", "accepted"));
  vault.flush();
  assert.deepEqual(texts(row).slice(1, 3), ["REVIEW 1/8", "WIP 2/10"]);
  component.unload();
  assert.deepEqual(vault.widgets(), []);
});

test("only the dash's Work row is paired", (t) => {
  const vault = dash(t);
  const hosts = [
    ["another row", { cls: WORK.cls, attr: { "aria-label": "Review badges" } }, "dash.md"],
    ["another widget", { cls: "work-badges", attr: WORK.attr }, "dash.md"],
    ["a bare element", {}, "dash.md"],
    ["another note", WORK, "notes/plan.md"],
    ["no source path", WORK, undefined],
  ];
  for (const [name, options, sourcePath] of hosts) {
    const host = new Node().createDiv(options);
    const badge = vault.api.renderDashboardLaneBadge(host, { lane: "pending", sourcePath });
    assert.deepEqual(host.children, [badge], name);
    assert.equal(textOf(badge), "WIP 1/10", name);
    vault.api.renderDashboardLaneBadge(host, { lane: "review", sourcePath });
    assert.deepEqual(texts(host), ["WIP 1/10", "REVIEW 2/8"], `${name}: badges stay in the order asked for`);
  }
  assert.equal(vault.api.renderDashboardLaneBadge(new Node().createDiv(WORK), { lane: "reviews", sourcePath: "dash.md" }), null);
  assert.equal(vault.api.renderDashboardLaneBadge(null, { lane: "pending", sourcePath: "dash.md" }), null);
});

test("the row matches the daily note's badges, tone for tone", async (t) => {
  const vault = dash(t);
  const { plugin, api } = vault;
  plugin.noteReadyEnsureSnapshot = () => ({
    available: true, date: "2026-11-17", cap: { default: 5, source: "default", invalid: false }, lints: [],
    totals: { notes: 1, areas: 0, projects: 1, crowded: 1, full: 0, room: 0, empty: 0, exempt: 0, counted: 11, excess: 6, recurring: 0 },
    notes: [{
      path: "work.md", name: "work", kind: "project", status: null, parent: null, count: 11, cap: 5, cap_source: "default",
      state: "crowded", over_by: 6, make_up: { ready: 11, new: 0, rotten: 0 }, recurring: 0,
    }],
  });
  const row = drawRow(vault);
  const block = new Node();
  plugin.paintPlanBlock(block, DAILY);
  await new Promise(setImmediate);
  const daily = block.children[0].children[0];
  assert.equal(daily.cls, "bob-plan-badges");
  const look = (badge) => ({
    text: textOf(badge), href: badge.attrs.href, title: badge.attrs.title, aria: badge.attrs["aria-label"],
    tone: [...badge.classes].filter((name) => /^bob-work-tone|^bob-plan-over/.test(name)),
  });
  const chips = daily.children.map(look);
  assert.deepEqual(chips.map(({ text }) => text.replace(/^READY.*/, "READY")),
    ["TODAY 1/10", "REVIEW 2/8", "WIP 1/10", "NEXT 1/15", "READY", "CROWDED 1 ↗"]);
  assert.deepEqual(chips.slice(1, 5), row.children.slice(1).map(look));
  // The note draws TODAY itself, from these two calls.
  const budget = await api.planBudget();
  assert.equal(chips[0].text, `TODAY ${budget.links.count}/${budget.links.cap}`);
  assert.deepEqual(chips[0].tone, [`bob-work-tone-${api.workBadges.todayTone(budget)}`]);
  // CROWDED has its own place on the dash, in the Review row.
  const crowded = api.noteReady.renderCrowdedChip(new Node().createDiv({ cls: WORK.cls }), { sourcePath: "dash.md" });
  assert.deepEqual(chips[5], look(crowded));
  assert.match(block.children[0].attrs["aria-label"], /, CROWDED 1$/, "the block's summary names all six");
});

test("REVIEW opens the heading that lists its tasks", async (t) => {
  const vault = dash(t);
  const { plugin } = vault;
  const row = drawRow(vault);
  const [, review, wip] = row.children;
  const block = new Node();
  const opened = [];
  const previewed = [];
  vault.app.workspace.openLinkText = (target, source, newLeaf) => { opened.push([target, source, newLeaf]); };
  vault.app.workspace.trigger = (event, payload) => { if (event === "hover-link") previewed.push(payload.linktext); };

  const check = async (badge, heading, source) => {
    assert.equal(badge.attrs.href, `dash#${heading}`);
    assert.ok(badge.attrs["aria-label"].endsWith(` Open ${heading} in dash.`), badge.attrs["aria-label"]);
    opened.length = previewed.length = 0;
    badge.listeners.click({ preventDefault() {} });
    badge.listeners.keydown({ key: "Enter", preventDefault() {}, metaKey: true });
    badge.listeners.mouseover({});
    assert.deepEqual(opened, [[`dash#${heading}`, source, false], [`dash#${heading}`, source, true]]);
    assert.deepEqual(previewed, [`dash#${heading}`]);
  };
  const states = [
    ["unread", undefined, "REVIEW Tasks"],
    ["no lane headings", ["Dash"], "REVIEW Tasks"],
    ["PENDING only", ["TODAY Tasks", "PENDING Tasks", "NEXT Tasks"], "PENDING Tasks"],
    ["both", ["TODAY Tasks", "REVIEW Tasks", "PENDING Tasks"], "REVIEW Tasks"],
    ["back to PENDING", ["PENDING Tasks"], "PENDING Tasks"],
  ];
  for (const [name, headings, heading] of states) {
    vault.headings(headings);
    plugin.refreshDashboardLaneBadges(new Date());
    await t.test(name, async () => {
      await check(review, heading, "dash.md");
      await check(wip, "PENDING Tasks", "dash.md");
      block.empty();
      plugin.paintPlanBlock(block, DAILY);
      await new Promise(setImmediate);
      await check(block.children[0].children[0].children[1], heading, DAILY);
    });
  }

  // The words stay right while the count is unknown.
  vault.setConfig({ agents: { folder: 7 } });
  plugin.agentWalkMinuteTick();
  vault.flush();
  assert.equal(textOf(review), "REVIEW –");
  await check(review, "PENDING Tasks", "dash.md");
  await check(wip, "PENDING Tasks", "dash.md");
});
