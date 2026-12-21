const assert = require("node:assert/strict");
const Module = require("node:module");
const test = require("node:test");

const originalLoad = Module._load;
Module._load = function loadWithObsidianStubs(request, parent, isMain) {
  if (request === "obsidian") {
    class EmptyClass {}
    return {
      MarkdownView: EmptyClass,
      Modal: EmptyClass,
      Notice: EmptyClass,
      Plugin: EmptyClass,
      parseYaml: () => ({}),
    };
  }
  if (request === "@codemirror/view") return { EditorView: class EditorView {} };
  return originalLoad.call(this, request, parent, isMain);
};

const NavigationHotkeysPlugin = require("../plugins/bob-navigation-hotkeys/main.js");
const helpers = NavigationHotkeysPlugin.helpers;
Module._load = originalLoad;

const report = {
  schema_version: 1,
  tags: [
    { name: "agent", tag: "#agent", group: "agent", accelerator: "a", description: "Ask Bob to hand this task to a SASE agent", hue: "violet", listed: true, reserved: true },
    { name: "off", tag: "#off", group: "clock", accelerator: "of", description: "Keep future Pomodoros off the work clock", hue: null, listed: true, reserved: true },
    { name: "on", tag: "#on", group: "clock", accelerator: "on", description: "Keep this task on the work clock", hue: "green", listed: true, reserved: true },
    { name: "hide", tag: "#hide", group: null, accelerator: "h", description: "Hide this task from Bob's walks, plan counts, and pull-in offers", hue: null, listed: true, reserved: false },
  ],
  deprecated: [{ name: "offclock", tag: "#offclock", group: "clock", rewrite: "#off" }],
  bob_owned: [{ name: "task", tag: "#task", owner: "bob" }],
};

const retiredRow = (name) => ({
  name,
  tag: `#${name}`,
  group: "agent",
  accelerator: null,
  description: "retired",
  hue: "violet",
  listed: true,
  reserved: true,
});

function target(rawLine, options = {}) {
  return {
    path: options.path || "Tasks/Alpha.md",
    line: options.line || 0,
    rawLine,
    noteText: options.noteText || `${rawLine}\n`,
    closed: options.closed === true,
    landed: options.landed === true,
    status: options.status,
    hasAgentLink: options.hasAgentLink === true,
  };
}

function model(targets, options = {}) {
  return helpers.buildTaskCardTagsStageModel({
    report,
    targets,
    effectiveClock: options.effectiveClock,
    review: options.review,
  });
}

function row(stage, name) {
  const found = stage.rows.find((entry) => entry.name === name);
  assert.ok(found, `expected ${name} row`);
  return found;
}

test("rows stay in catalog order, keep unlisted present tags removable, and separate foreign tags", () => {
  const unlistedReport = {
    ...report,
    tags: report.tags.map((entry) => entry.name === "hide" ? { ...entry, listed: false } : entry),
  };
  const stage = helpers.buildTaskCardTagsStageModel({
    report: unlistedReport,
    targets: [target("- [ ] #task Ship it #hide #browser ^ship")],
  });
  assert.deepEqual(stage.rows.map((entry) => entry.name), ["agent", "off", "on", "hide"]);
  assert.equal(row(stage, "hide").state, "present");
  assert.equal(row(stage, "hide").listed, false);
  assert.equal(row(stage, "hide").annotation, "");
  assert.equal(stage.rows.some((entry) => entry.name === "task"), false);
  assert.deepEqual(stage.foreignTags.map((entry) => entry.tag), ["#browser"]);
});

test("stale retired rows never surface and legacy line tags stay foreign", () => {
  const staleReport = {
    ...report,
    tags: [...report.tags, retiredRow("agent_plan"), retiredRow("AGENT_RESEARCH")],
  };
  const stage = helpers.buildTaskCardTagsStageModel({
    report: staleReport,
    targets: [target("- [ ] #task Ship it #agent_plan #browser ^ship")],
  });
  assert.deepEqual(stage.rows.map((entry) => entry.name), ["agent", "off", "on", "hide"]);
  assert.deepEqual(stage.foreignTags.map((entry) => entry.tag), ["#agent_plan", "#browser"]);
});

test("the agent tag toggles off and back on without a group swap", () => {
  const start = model([target("- [ ] #task Ship it #agent ^ship")]);
  const cleared = helpers.taskCardTagsToggleRow(start, "agent");
  assert.equal(row(cleared, "agent").draftPresentCount, 0);
  assert.equal(row(cleared, "agent").annotation, "− remove");
  assert.doesNotMatch(cleared.editPlan[0].after, /#agent(?:\s|\^)/);
  assert.equal(cleared.hint, "↵ apply 1 changes");
  assert.deepEqual(cleared.diffChips.map((chip) => chip.label), ["− #agent"]);

  const restored = helpers.taskCardTagsToggleRow(cleared, "agent");
  assert.match(restored.editPlan[0].after, /#agent/);
  assert.equal(restored.hint, "nothing to apply");
});

test("arming the agent tag keeps legacy spellings as foreign text", () => {
  const stage = helpers.taskCardTagsToggleRow(model([
    target("- [ ] #task Ship it #agent_plan ^ship"),
  ]), "agent");
  assert.match(stage.editPlan[0].after, /#agent_plan/);
  assert.match(stage.editPlan[0].after, /#agent(?:\s|\^)/);
  assert.deepEqual(stage.rows.map((entry) => entry.name), ["agent", "off", "on", "hide"]);
});

test("deprecated off spellings are Off group members, and clock swaps remove them", () => {
  const start = model([target("- [ ] #task Ship it #offclock ^ship")]);
  assert.equal(row(start, "off").state, "present");
  const swapped = helpers.taskCardTagsToggleRow(start, "on");
  assert.match(swapped.editPlan[0].after, /#on/);
  assert.doesNotMatch(swapped.editPlan[0].after, /#offclock/);
  assert.ok(swapped.diffChips.some((chip) => chip.label === "− #offclock"));
});

test("mixed rows cycle some, all, none, then restore the original mixed draft", () => {
  const targets = [
    target("- [ ] #task A #hide ^a"),
    target("- [ ] #task B #hide ^b"),
    target("- [ ] #task C #hide ^c"),
    target("- [ ] #task D ^d"),
    target("- [ ] #task E ^e"),
  ];
  const start = model(targets);
  assert.equal(row(start, "hide").state, "mixed");
  assert.equal(row(start, "hide").presentCount, 3);
  const all = helpers.taskCardTagsToggleRow(start, "hide");
  assert.equal(row(all, "hide").draftPresentCount, 5);
  assert.equal(row(all, "hide").annotation, "+ on 5 of 5");
  const none = helpers.taskCardTagsToggleRow(all, "hide");
  assert.equal(row(none, "hide").draftPresentCount, 0);
  const original = helpers.taskCardTagsToggleRow(none, "hide");
  assert.equal(row(original, "hide").state, "mixed");
  assert.equal(row(original, "hide").draftPresentCount, 3);
  assert.equal(original.hint, "nothing to apply");
});

test("hide ownership refuses project sync rows and dated-project additions but permits removals", () => {
  const projectPrefix = "---\ntype: [[project]]\n---\n";
  const prjLine = "- [ ] #task Project root ^prj";
  const prjNote = `${projectPrefix}${prjLine}\n`;
  const owned = model([target(prjLine, { line: 3, noteText: prjNote })]);
  assert.equal(row(owned, "hide").state, "disabled");
  assert.equal(row(owned, "hide").disabledReason, "bob projects sync owns #hide on ^prj");
  const flash = helpers.taskCardTagsResolveTypedQuery(owned, "h");
  assert.equal(flash.kind, "disabled-accelerator");
  assert.match(flash.reason, /owns #hide/);
  assert.equal(flash.model.hint, "nothing to apply");

  const datedProject = `${"---\ntype: [[project]]\nscheduled: 2026-12-20\n---\n"}${prjLine}\n- [ ] #task Ordinary task #hide\n`;
  const ordinary = target("- [ ] #task Ordinary task", { line: 5, noteText: datedProject });
  const blockedAdd = model([ordinary]);
  assert.equal(row(blockedAdd, "hide").state, "disabled");
  assert.equal(row(blockedAdd, "hide").disabledReason, "bob projects sync strips #hide in dated projects");
  const attempted = helpers.taskCardTagsToggleRow(blockedAdd, "hide");
  assert.equal(attempted.skipList[0].tag, "#hide");
  assert.equal(attempted.skipList[0].reason, "bob projects sync strips #hide in dated projects");
  assert.equal(attempted.editPlan[0].skipped, true);

  const existing = target("- [ ] #task Ordinary task #hide", { line: 5, noteText: datedProject.replace("Ordinary task\n", "Ordinary task #hide\n") });
  const removable = helpers.taskCardTagsToggleRow(model([existing]), "hide");
  assert.doesNotMatch(removable.editPlan[0].after, /#hide/);
});

test("closed targets are listed and make the stage unavailable", () => {
  const stage = model([target("- [ ] #task Closed", { closed: true })]);
  assert.equal(stage.available, false);
  assert.equal(stage.unavailableReason, "Closed tasks keep their tag history");
  assert.equal(stage.skippedTargets.length, 1);
  assert.equal(row(stage, "hide").state, "disabled");
  assert.equal(stage.editPlan[0].skipped, true);
});

test("accelerators toggle, overtype is absorbed, and longer names replace their accelerator row", () => {
  let stage = model([target("- [ ] #task Do it ^task")]);
  let result = helpers.taskCardTagsTypeKey(stage, "h");
  stage = result.model;
  for (const key of "ide") stage = helpers.taskCardTagsTypeKey(stage, key).model;
  assert.match(stage.editPlan[0].after, /#hide/);
  assert.equal(row(stage, "hide").draftPresentCount, 1);

  stage = model([target("- [ ] #task Do it ^task")]);
  for (const key of "agent") stage = helpers.taskCardTagsTypeKey(stage, key).model;
  assert.match(stage.editPlan[0].after, /#agent(?:\s|\^)/);
  assert.doesNotMatch(stage.editPlan[0].after, /#agent_/);
  assert.equal(row(stage, "agent").draftPresentCount, 1);

  stage = model([target("- [ ] #task Do it ^task")]);
  for (const key of "off") stage = helpers.taskCardTagsTypeKey(stage, key).model;
  assert.match(stage.editPlan[0].after, /#off/);
  assert.equal(row(stage, "off").draftPresentCount, 1);

  stage = model([target("- [ ] #task Do it ^task")]);
  for (const key of "ah") stage = helpers.taskCardTagsTypeKey(stage, key).model;
  assert.match(stage.editPlan[0].after, /#agent(?:\s|\^)/);
  assert.match(stage.editPlan[0].after, /#hide/);

  stage = helpers.buildTaskCardTagsStageModel({
    report: {
      tags: [
        ...report.tags,
        { name: "agentx", tag: "#agentx", group: null, accelerator: null, description: "A longer name sharing the agent prefix", hue: null, listed: true, reserved: false },
      ],
    },
    targets: [target("- [ ] #task Do it ^task")],
  });
  for (const key of "agentx") stage = helpers.taskCardTagsTypeKey(stage, key).model;
  assert.match(stage.editPlan[0].after, /#agentx/);
  assert.doesNotMatch(stage.editPlan[0].after, /#agent(?:\s|\^)/);

  const filtered = helpers.taskCardTagsQuery(model([target("- [ ] #task Do it ^task")]), "agent");
  assert.equal(filtered.hint, "nothing to apply");
  assert.equal(row(filtered, "agent").draftPresentCount, 0);
  assert.equal(filtered.filteredRows[0].name, "agent");
});

test("the preview and resolving hide consequence match the staged write", () => {
  const stage = helpers.taskCardTagsToggleRow(model([
    target("- [*] #task Focus ^focus", { landed: true }),
  ], { review: { hasLanding: true, tier: "NEXT" } }), "hide");
  assert.equal(stage.editPlan[0].refusal, undefined);
  assert.match(stage.editPlan[0].after, /#hide/);
  assert.equal(stage.resolvesWalk, true);
  assert.equal(stage.consequences[0], "leaves walks, plan counts, and pull-in offers · walk moves on · stays Next · skips its daily lane review");
  assert.equal(stage.linePreview.text, stage.editPlan[0].after);
  assert.ok(stage.linePreview.inserted.length > 0);
  assert.equal(stage.hint, "↵ apply 1 changes");

  const pre = helpers.taskCardTagsToggleRow(model([
    target("- [ ] #task Chore ^chore", { landed: true }),
  ], { review: { hasLanding: true, tier: "PRE" } }), "hide");
  assert.equal(pre.resolvesWalk, false);
  assert.doesNotMatch(pre.consequences[0], /walk moves on/);
});

test("adding agent to a Blocked checkbox plans the edit and warns it will wait", () => {
  const stage = helpers.taskCardTagsToggleRow(model([
    target("- [?] #task Wait here ^wait"),
  ]), "agent");
  assert.equal(stage.editPlan[0].refusal, undefined);
  assert.match(stage.editPlan[0].after, /#agent/);
  assert.ok(stage.consequences.includes("🤖 request waits · Blocked tasks are not dispatched"));
});

test("clock rows show inherited ghost state and event/recurring consequences", () => {
  const inherited = model([target("- [ ] #task Lunch ^lunch")], {
    effectiveClock: () => ({ offClock: true, source: "note", notePath: "Areas/love.md" }),
  });
  assert.equal(row(inherited, "off").ghost, true);
  assert.equal(row(inherited, "off").ghostSource, "love");
  assert.equal(row(inherited, "off").presentCount, 0);

  const eventNote = "# Tuesday\n\n## Events\n- [ ] #task Meet Lee 🔁 every week ^meet\n";
  const event = target("- [ ] #task Meet Lee 🔁 every week ^meet", { line: 3, noteText: eventNote });
  const clock = helpers.taskCardTagsToggleRow(model([event]), "off");
  assert.ok(clock.consequences.some((clause) => clause.includes("your clock tag now wins over Google's")));
  assert.ok(clock.consequences.some((clause) => clause.includes("carries to each next occurrence")));
});

test("batch hide skips only the dated-project target and edits other eligible targets", () => {
  const datedNote = "---\ntype: [[project]]\nscheduled: 2026-12-20\n---\n- [ ] #task Project root ^prj\n- [ ] #task Dated task\n";
  const stage = helpers.taskCardTagsToggleRow(model([
    target("- [ ] #task Dated task", { line: 5, noteText: datedNote }),
    target("- [ ] #task Ordinary task ^ordinary"),
  ]), "hide");
  assert.equal(stage.editPlan[0].skipped, true);
  assert.equal(stage.editPlan[0].before, stage.editPlan[0].after);
  assert.match(stage.editPlan[1].after, /#hide/);
  assert.equal(stage.skipList.length, 1);
  assert.equal(stage.skipList[0].reason, "bob projects sync strips #hide in dated projects");
});

test("adding agent tags to two or more targets arms the second Enter", () => {
  let stage = model([
    target("- [ ] #task First ^first"),
    target("- [ ] #task Second ^second"),
  ]);
  stage = helpers.taskCardTagsToggleRow(stage, "agent");
  assert.equal(stage.confirmArmed, true);
  assert.equal(stage.editPlan.length, 2);
  assert.equal(stage.linePreview.moreLabel, "+1 more");
});

test("no net row change leaves the original bytes untouched and agent consequences stay truthful", () => {
  let stage = model([target("- [ ] #task Keep this ^keep")]);
  stage = helpers.taskCardTagsToggleRow(stage, "hide");
  stage = helpers.taskCardTagsToggleRow(stage, "hide");
  assert.equal(stage.editPlan[0].before, stage.editPlan[0].after);
  assert.equal(stage.hint, "nothing to apply");

  const blocked = helpers.taskCardTagsToggleRow(model([
    target("- [ ] #task Wait here ^wait", { status: "blocked" }),
  ]), "agent");
  assert.ok(blocked.consequences.includes("🤖 request waits · Blocked tasks are not dispatched"));

  const withdrawal = helpers.taskCardTagsToggleRow(model([
    target("- [ ] #task Withdraw #agent ^withdraw", { hasAgentLink: true }),
  ]), "agent");
  assert.ok(withdrawal.consequences.includes("withdraws the agent request · 🤖 keeps running"));
});

test("Ctrl+D model action stages removal of every editable present catalog tag", () => {
  const stage = helpers.taskCardTagsClearAllPresent(model([
    target("- [ ] #task Clean #agent #hide #browser ^clean"),
  ]));
  assert.doesNotMatch(stage.editPlan[0].after, /#agent|#hide/);
  assert.match(stage.editPlan[0].after, /#browser/);
  assert.deepEqual(stage.diffChips.map((chip) => chip.kind), ["remove", "remove"]);
});

test("g toggles agent alongside the catalog's a without stealing a configured shortcut", () => {
  const targets = [target("- [ ] #task Ship it #agent ^ship")];
  const stage = model(targets);
  for (const key of ["g", "a"]) {
    const result = helpers.taskCardTagsTypeKey(stage, key);
    assert.equal(result.kind, "toggle");
    assert.equal(result.model.editPlan[0].after, "- [ ] #task Ship it ^ship");
  }
  for (const accelerator of ["g", "go"]) {
    const custom = helpers.buildTaskCardTagsStageModel({
      report: { tags: [...report.tags, { name: "goal", tag: "#goal", accelerator }] },
      targets,
    });
    const result = helpers.taskCardTagsTypeKey(custom, "g");
    assert.equal(result.kind, accelerator === "g" ? "toggle" : "filter");
    assert.equal(row(result.model, "agent").draftPresentCount, 1);
  }
});
