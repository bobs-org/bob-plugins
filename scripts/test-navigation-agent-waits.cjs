// What Navigation says about an agent that waits for another task, before
// anything is written: the link picker, the Agent stage, and every cancel. The
// verdicts come from the real `api.agentWaits` of Bob Ledger Tools over an
// in-memory vault, so both plugins agree on its shape.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { ElementStub } = require("./modal-harness.cjs");
const { agentNote, makeWaitsEnv } = require("./agent-waits-harness.cjs");
const { helpers, notices, openAgent, openCard, screen, settle } = require("./task-card-agent-harness.cjs");

const PLUGINS = path.join(__dirname, "..", "plugins");
const K1 = "agents/2026/k1.md";
const LINKS = "\t- 🪢 **LINKS:** starts after ";
const RUNNING = "- [/] #task Fix the parser [[agents/2026/k1|🤖 k1]] ^fix\n";

const policy = (...labels) => ({ keys: labels, labels: Object.fromEntries(labels.map((label) => [label, label])) });
const CLOSE = {
  cancel: policy("duplicate of", "superseded by"), complete: policy(), merge: policy("merged into"),
  successor: policy("starts after"), agentWait: policy("starts after", "gated by"), warnings: [],
};
const ledgerApp = (api) => ({ plugins: { plugins: { "bob-ledger-tools": { api } } } });
const waitsApi = (env) => ({ agentWaits: env.plugin.agentWaitsApi() });

test("both plugins carry one copy of the words", () => {
  const read = (plugin, file) => fs.readFileSync(path.join(PLUGINS, plugin, "src", file));
  const twins = { "task-status-cycler": "089n-agent-wait-copy-twin.js", "bob-navigation-hotkeys": "206h-agent-wait-copy-twin.js" };
  const [cycler, navigation] = Object.entries(twins).map(([plugin, file]) => {
    assert.ok(JSON.parse(read(plugin, "fragments.json")).includes(file));
    return read(plugin, file);
  });
  assert.ok(cycler.equals(navigation));
});

// --- The link picker ----------------------------------------------------------

// The label stage of a link from one task to another, `[note path, block ID]`
// each. `from` makes it the "Linked from" stage of the target.
function labelStage(texts, source, targets, { api, from = false, config = CLOSE, query = "" } = {}) {
  const refOf = ([notePath, blockId]) => {
    const lines = texts[notePath].split("\n");
    const line = lines.findIndex((text) => text.endsWith(` ^${blockId}`));
    assert.ok(line >= 0, blockId);
    return { path: notePath, line, blockId, rawLine: lines[line], displayText: helpers.cleanTaskDisplayText(lines[line]) };
  };
  const [here, there] = from ? [targets, [source]] : [[source], targets];
  const app = ledgerApp(api || {});
  const strip = new ElementStub();
  const picker = Object.create(helpers.BulletPropertyPickerModal.prototype);
  Object.assign(picker, {
    app, stage: "relation-label", relationStage: true, relationStageDirection: from ? "from" : "to", selectedIndex: 0,
    plugin: {
      app, loadRelationsCloseLabels: () => config, loadRelationsCancelLabels: () => config.cancel,
      readDependencyVaultFileList: () => Object.keys(texts).map((notePath) => ({ path: notePath })),
    },
    filePath: here[0][0], cursor: { line: refOf(here[0]).line },
    vaultStage: { direction: from ? "from" : "to", sources: here.map(refOf), files: new Map(Object.entries(texts)) },
    relationLabelTargets: there.map(refOf), relationLabelMode: "add",
    getRawQuery: () => query, getEditorContent: () => texts[here[0][0]],
    readRelationLabelSuggestions: () => [{ key: "see also", label: "see also", count: 3, hidden: false, inverse: null }],
    ensureRelationConsequenceStrip: () => strip,
  });
  const rows = () => { picker.visibleItems = picker.getRelationLabelPreviewItems(); return picker.visibleItems; };
  return {
    picker, rows,
    say(label) {
      picker.selectedIndex = rows().findIndex((row) => row.label === label);
      assert.ok(picker.selectedIndex >= 0, label);
      picker.refreshRelationConsequenceStrip();
      return strip.children.map((child) => child.textContent).join("");
    },
    warns: () => strip.children[0].classes.includes("bob-cnp-relation-successor-caveat"),
  };
}

const NOTES = {
  "work.md": [
    "- [ ] #task Write the docs #agent ^docs", "- [ ] #task Paint ^paint", "- [?] #task Ship it #agent ^ship",
    `- [ ] #task Tell people #agent ^tell\n${LINKS}[[#^c]]`, "- [ ] #task Build it ^c",
    "- [ ] #task Read [[agents/2026/k1|🤖 k1]] ^read", "",
  ].join("\n"),
  "plan.md": [
    RUNNING.trimEnd(), "- [x] #task Set up ^done", "- [-] #task Old way ^old",
    `- [ ] #task Go first #agent ^first\n${LINKS}[[work#^docs]]`, "- [/] #task Parked ^parked", "",
  ].join("\n"),
  [K1]: agentNote("running", { state_since: '"2026-12-15T08:48:00+00:00"' }),
};
const work = (id) => ["work.md", id];
const plan = (id) => ["plan.md", id];

test("the link picker says what a label does to the source's agent", async () => {
  const env = await makeWaitsEnv(NOTES);
  const api = { ...waitsApi(env), taskAgents: env.plugin.taskAgentsApi() };
  // The first answer may still be reading a note; the stage paints again then.
  const say = async (source, targets, label = "starts after", options = {}) => {
    const stage = labelStage(NOTES, source, targets, { api, ...options });
    stage.say(label);
    await env.settle();
    return [stage.say(label), stage.warns()];
  };
  assert.deepEqual(await say(work("docs"), [plan("fix")]), ["⧗ Starts after “Fix the parser” lands · running 12m", false]);
  assert.deepEqual(await say(work("docs"), [plan("fix")], "starts after", { from: true }),
    ["⧗ Starts after “Fix the parser” lands · running 12m", false], "the same link from its other end");
  assert.deepEqual(await say(work("docs"), [plan("done")]), ["⧗ “Set up” has landed · starts right away", false]);
  assert.deepEqual(await say(work("docs"), [plan("old")]), ["⚠ “Old way” was canceled · “Write the docs” would not start", true], "said once");
  assert.deepEqual(await say(work("docs"), [plan("first")]), ["⚠ “Go first” already waits for “Write the docs” · neither would start", true]);
  assert.deepEqual(await say(work("docs"), [plan("parked")]), ["⧗ Starts after “Parked” lands · not started", false]);
  assert.deepEqual(await say(work("docs"), [plan("fix"), work("c"), plan("done")]),
    ["⧗ Starts after “Fix the parser” and 1 more land · running 12m", false], "every picked task that is not done");
  assert.deepEqual(await say(work("ship"), [plan("fix")]), ["⧗ Starts once unblocked and “Fix the parser” lands · running 12m", false]);
  assert.deepEqual(await say(work("tell"), [plan("done")]), ["⧗ “Set up” has landed · still waits for “Build it”", false]);
  // Without the tag the label only offers, so the late cases keep their words.
  assert.deepEqual(await say(work("paint"), [plan("fix")]),
    ["🪢 Offers “Paint” when “Fix the parser” is parked or done · a tagged agent waits for “Fix the parser”", false]);
  assert.deepEqual(await say(work("paint"), [plan("done")]), ["“Set up” is already closed — nothing left to wait for", true]);
  assert.deepEqual(await say(work("paint"), [plan("fix")], "gated by"),
    ["⧗ “Paint” has no agent yet · a tagged agent waits for “Fix the parser”", false]);
  assert.deepEqual(await say(work("paint"), [plan("done")], "gated by"),
    ["⧗ “Paint” has no agent yet · a tagged agent starts right away", false]);
  assert.deepEqual(await say(work("read"), [plan("done")]), ["“Read” already has an agent, so it is never offered", false]);
  assert.deepEqual(await say(work("docs"), [plan("fix")], "see also"),
    ["Links only · never blocks, schedules, or changes status", false]);
});

test("without an answer the picker says what the lines show", () => {
  const say = (source, target, label, options) => labelStage(NOTES, source, [target], options).say(label);
  assert.equal(say(work("docs"), plan("fix"), "starts after"), "⧗ Starts after “Fix the parser” lands");
  assert.equal(say(work("docs"), plan("done"), "starts after"), "⧗ “Set up” has landed · starts right away");
  assert.equal(say(work("paint"), plan("fix"), "gated by"), "⧗ “Paint” has no agent yet · a tagged agent waits for “Fix the parser”");
  // An empty list holds nothing, but a task that an agent has is never offered.
  const config = { ...CLOSE, agentWait: policy() };
  const api = { agentWaits: { version: 2, forLink: () => assert.fail("asked about an ordinary label") } };
  assert.equal(say(work("docs"), plan("fix"), "starts after", { api, config }), "“Write the docs” already has an agent, so it is never offered");
  assert.equal(say(work("paint"), plan("fix"), "starts after", { api, config }),
    "🪢 Offers “Paint” when “Fix the parser” is parked or done · never blocks");
});

test("a label that holds agents is suggested before its first use, with its mark", () => {
  const { picker, rows } = labelStage(NOTES, work("docs"), [plan("fix")]);
  const badges = (row) => {
    const el = new ElementStub();
    picker.renderRelationLabelItem(row, el, "");
    const find = (node) => (node.classes.includes("bob-cnp-relation-label-badge") ? [node.textContent] : node.children.flatMap(find));
    return find(el);
  };
  const byLabel = Object.fromEntries(rows().filter((row) => row.label).map((row) => [row.label, badges(row)]));
  assert.deepEqual(byLabel["gated by"], ["⧗ holds agents"]);
  assert.deepEqual(byLabel["starts after"], ["🪢 offers", "⧗ holds agents"]);
  assert.deepEqual(byLabel["see also"], ["3 links"]);
  const none = labelStage(NOTES, work("docs"), [plan("fix")], { config: { ...CLOSE, agentWait: undefined } });
  assert.equal(none.rows().some((row) => row.label === "gated by"), false, "a config from before the setting still works");
});

// --- The Agent stage -----------------------------------------------------------

// A vault whose `notes/login.md` holds the card's task.
async function stageEnv(line, target, extra = {}) {
  const contents = `${line}\n${LINKS}${target}`;
  const env = await makeWaitsEnv({ ...NOTES, "notes/login.md": contents, ...extra });
  const api = env.plugin.agentWaitsApi();
  return { env, contents, ledger: { agentWaits: api, relationIndex: env.plugin.relationIndexApi() } };
}
const LOGIN = "- [ ] #task Fix login redirect ^login";
const ARMED = LOGIN.replace(" ^", " #agent ^");
const agentRow = ({ picker }) => picker.taskCardModel.rows.find(({ id }) => id === "agent").detail;

test("the Agent stage says before a launch whose work comes first", async () => {
  const { env, contents, ledger } = await stageEnv(LOGIN, "[[plan#^fix]]");
  const stage = await openAgent({ contents, ledger });
  assert.equal(screen(stage).waits, "Starts after “Fix the parser” lands · running 12m");
  assert.equal(screen(stage).status, "");
  // The other note changes under the open stage.
  env.vault.save("plan.md", NOTES["plan.md"].replace("- [/] #task Fix", "- [x] #task Fix"));
  await env.settle();
  await settle();
  assert.equal(screen(stage).waits, "“Fix the parser” has landed · starts right away");
  env.vault.save("plan.md", NOTES["plan.md"]);
  await env.settle();
  await settle();
  stage.key("Enter");
  await settle();
  assert.equal(notices.at(-1), "Armed for @athena · Plan · ⧗ after “Fix the parser”");
});

test("an armed task names what it waits for in place of Waiting", async () => {
  const { contents, ledger } = await stageEnv(ARMED, "[[plan#^fix]] • starts after [[work#^c]]");
  const card = openCard({ contents, ledger });
  assert.equal(agentRow(card), "⧗ after “Build it” +1 · not started · @athena", "the most urgent one");
  const stage = await openAgent({ contents, ledger });
  assert.equal(screen(stage).status, "⧗ after “Build it” +1 · not started · @athena Starts after “Build it” and 1 more land · not started");
  assert.equal("waits" in screen(stage), false, "said once");

  const stuck = await stageEnv(ARMED, "[[plan#^old]]");
  const refused = await openAgent({ contents: stuck.contents, ledger: stuck.ledger });
  assert.equal(screen(refused).status,
    "⧗ after “Old way” · can't start · @athena ⚠ “Old way” was canceled · “Fix login redirect” would not start");
  assert.equal(refused.picker.taskCardAgent.els.statusEl.classes.includes("is-held"), true);

  const free = await stageEnv(ARMED, "[[plan#^done]]");
  assert.equal(agentRow(openCard({ contents: free.contents, ledger: free.ledger })), "◌ Waiting · @athena");
});

test("the Agent stage is unchanged when nothing holds the task", async () => {
  const plain = await openAgent({ contents: ARMED });
  assert.match(screen(plain).status, /^◌ Waiting for @athena/);
  const { env, contents } = await stageEnv(ARMED, "[[plan#^fix]]");
  for (const agentWaits of [
    { ...env.plugin.agentWaitsApi(), version: 1 }, { version: 2, forTask: () => null },
    { version: 2, forTask() { throw new Error("broken"); } },
  ]) {
    const stage = await openAgent({ contents, ledger: { agentWaits } });
    assert.deepEqual(screen(stage), { ...screen(plain) });
  }
});

// --- Cancels -------------------------------------------------------------------

const CANCEL = {
  "work.md": [
    `- [ ] #task Write the docs #agent ^docs\n${LINKS}[[plan#^fix]]`, `- [ ] #task Ship #agent ^ship\n${LINKS}[[plan#^fix]]`,
    `- [ ] #task Sweep #agent ^sweep\n${LINKS}[[plan#^c]]`, "",
  ].join("\n"),
  "plan.md": `${RUNNING}- [ ] #task Build it ^c\n- [ ] #task Tidy ^tidy\n- [x] #task Set up ^done\n`,
  [K1]: agentNote("running"),
};
const planLine = (id) => CANCEL["plan.md"].split("\n").find((line) => line.endsWith(` ^${id}`));

test("the wording of a cancel that leaves agents behind", () => {
  const some = (count) => Array.from({ length: count }, (_, index) => ({ title: `Task ${index + 1} #agent` }));
  assert.equal(helpers.formatCancelStranded([], 1), "");
  assert.equal(helpers.formatCancelStranded(some(1), 1), "1 agent waits for this task and won't start");
  assert.equal(helpers.formatCancelStranded(some(2), 1), "2 agents wait for this task and won't start");
  assert.equal(helpers.formatCancelStranded(some(1), 3), "1 agent waits for these tasks and won't start");
  assert.equal(helpers.formatProjectCancelStrandedRow([], 4), null);
  assert.deepEqual(helpers.formatProjectCancelStrandedRow(some(5), 4), {
    kind: "project-cancel-preview", title: "⧗ 5 agents wait for these tasks and won't start",
    detail: "“Task 1” · “Task 2” · “Task 3” +2 more", iconName: "hourglass", tone: "warn",
  });
});

test("the Cancel step warns next to the agents it stops", async () => {
  const env = await makeWaitsEnv(CANCEL);
  const app = ledgerApp({
    ...waitsApi(env), agentStops: { version: 1, forTasks: (tasks) => (/🤖 k1/.test(tasks[0].text) ? [{ name: "k1", status: "running 1h" }] : []) },
  });
  const lines = (...ids) => {
    const picker = Object.create(helpers.BulletPropertyPickerModal.prototype);
    Object.assign(picker, {
      app, pendingCancel: { cancelKind: "task", openCount: ids.length }, filePath: "plan.md",
      isLinkSession: () => false, isCountedSession: () => true,
      taskSession: { targets: ids.map((id) => ({ rawLine: planLine(id) })) }, getCancelReasonSubtitle: () => "Summary",
    });
    const el = new ElementStub();
    return picker.renderCancelReasonSubtitle(el) ? el.children.map((child) => child.textContent) : [];
  };
  assert.deepEqual(lines("fix"), ["Summary", "Also stops 🤖 k1 · running 1h", "2 agents wait for this task and won't start"]);
  assert.deepEqual(lines("c"), ["Summary", "1 agent waits for this task and won't start"]);
  assert.deepEqual(lines("c", "tidy"), ["Summary", "1 agent waits for these tasks and won't start"]);
  assert.deepEqual([lines("tidy"), lines("done")], [[], []]);
  const rows = helpers.formatProjectCancelStageRows(
    { project: { name: "Plan" }, cascade: { tasks: 2, rows: [] } }, [], helpers.agentsStrandedByCancel({ app }, [{ path: "plan.md", text: planLine("c") }]),
  );
  assert.equal(rows.find((row) => /agent/.test(row.title)).title, "⧗ 1 agent waits for these tasks and won't start");
});

test("a cancel label warns too, unless it names what takes the task's place", async () => {
  const env = await makeWaitsEnv(CANCEL);
  const say = (label, config = CLOSE) => labelStage(CANCEL, plan("c"), [plan("tidy")], { api: waitsApi(env), config }).say(label);
  assert.match(say("duplicate of"), /^⊘ Cancels “Build it”.* · 1 agent waits for this task and won't start$/);
  assert.doesNotMatch(say("see also"), /won't start/);
  const moving = { ...CLOSE, cancel: { ...CLOSE.cancel, moving: ["superseded by"] } };
  assert.doesNotMatch(say("superseded by", moving), /won't start/);
  assert.doesNotMatch(say("merged into"), /won't start/);
});
