// The Agent stage on a task that already has an agent: the card's own line,
// the run face, the Agent Card on top of it, and when a new run may start.
// The agents come from Bob Ledger Tools' real reader over invented notes.
const assert = require("node:assert/strict");
const test = require("node:test");
const { click } = require("./modal-harness.cjs");
const {
  PLAIN, ago, agentNote, createAgents, deferred, fence, find, helpers, linked, notices, openAgent,
  openCard, screen, settle, text,
} = require("./task-card-agent-harness.cjs");

const { taskCardAgentFolder, taskCardAgentLinks, taskCardAgentRunAgain, taskCardAgentRunLine, taskCardAgentRuns } = helpers;
const ONE = linked(["abc-12"]);
const OVER = ["review", "review_thin", "failed", "declined", "dropped", "accepted"];
const STATES = [...OVER, "claimed", "queued", "held", "running", "needs_you", "unknown"];
const press = async (stage, ...keys) => {
  for (const key of keys) stage.key(key);
  await settle();
};
const act = (stage, name) => find(stage.picker.contentEl, "bob-task-card-agent-act").find((el) => text(el).includes(name));
const running = agentNote("running", { observed_at: ago(3), progress: "Epic · 4/6", mode: "plan", size: "large" });
const open = (notes, options = {}) => openAgent({
  contents: linked(Object.keys(notes)), ...options, agents: { notes, ...options.agents },
});
const line = (notes, options = {}) => {
  const { api } = createAgents({ notes, ...options });
  return taskCardAgentRunLine(taskCardAgentRuns(api, { path: "a.md", rawLine: linked(Object.keys(notes)) }));
};
const rowDetail = ({ picker }) => picker.taskCardModel.rows.find(({ id }) => id === "agent").detail;

test("links are read like bob reads them", () => {
  const names = (rawLine, folder) => taskCardAgentLinks(rawLine, folder).map(({ pathPart, name }) => `${pathPart}|${name}`);
  assert.deepEqual(names(linked(["a", "b", "a"])), ["agents/2026/a|a", "agents/2026/b|b"]);
  assert.deepEqual(names("- [ ] #task `[[agents/2026/a|🤖 a]]` ![[agents/2026/b]] [[notes/agents/c]] [[agents/2026/d"), []);
  assert.deepEqual(names("- [ ] #task [[agents/2026/a.md#Log]] [[agents/2026/b|]]"), ["agents/2026/a|a", "agents/2026/b|b"]);
  assert.deepEqual(names(linked(["a"], { folder: "bots/runs" }), "bots/runs"), ["bots/runs/2026/a|a"]);
  assert.deepEqual(names(linked(["a"]), "bots"), []);
  const folder = (config) => taskCardAgentFolder({
    configPath: `/config/folder-${JSON.stringify(config)}.yml`,
    fsModule: { statSync: () => ({ mtimeMs: 1, ctimeMs: 1, ino: 1, size: 9 }), readFileSync: () => JSON.stringify(config) },
  });
  assert.deepEqual([{}, { agents: { folder: "bots/" } }, { agents: { folder: 7 } }, { agents: 3 }].map(folder),
    ["agents", "bots", "agents", "agents"]);
  assert.equal(taskCardAgentFolder({ fsModule: null }), "agents");
});

test("the card's own line answers without opening the stage", () => {
  for (const [notes, expected] of [
    [{ a: running }, "● Running · Epic · 4/6 · @apollo"],
    [{ a: running, b: agentNote("declined"), c: agentNote("accepted") }, "● Running · Epic · 4/6 · @apollo +2"],
    [{ a: agentNote("running", { mode: "research" }) }, "● Running · Research · @apollo"],
    [{ a: agentNote("running", { observed_at: ago(40) }) }, "◌ Checking · @apollo"],
    [{ a: agentNote("needs_you", { mode: "research" }) }, "? Needs you · Research · @apollo"],
    [{ a: running, b: agentNote("needs_you") }, "? Needs you · @apollo +1"],
    [{ a: agentNote("review") }, "✓ Review · @apollo"],
    [{ a: agentNote("review_thin", { evidence: 0 }) }, "✓ Review, no evidence · @apollo"],
    [{ a: agentNote("failed", { reason: "launch failed" }) }, "✕ Failed · launch failed · @apollo"],
    [{ a: agentNote("held", { reason: "a very long reason ".repeat(6).trim() }) }, "◌ Held · a very long reason a very long reason a very lo… · @apollo"],
    [{ a: agentNote("review", { change_request: "0a1b" }) }, "◌ Changes requested · @apollo"],
    [{ a: null }, "⋯ No status · Agent note not found"],
    [{ a: "unindexed" }, "⋯ No status · Agent note not indexed yet"],
    [{ a: agentNote("paused") }, "⋯ Unknown state"],
  ]) assert.equal(line(notes), expected);
  assert.equal(taskCardAgentRunLine(taskCardAgentRuns(null, { rawLine: linked(["a", "b"]) })), "🤖 a +1");
  assert.equal(taskCardAgentRunLine(taskCardAgentRuns({ forTask() { throw new Error("no"); } }, { rawLine: ONE })), "🤖 abc-12");

  const card = (contents, notes = { "abc-12": running }) => openCard({ contents, agents: { notes } });
  assert.equal(rowDetail(card(ONE)), "● Running · Epic · 4/6 · @apollo");
  assert.equal(rowDetail(card(linked(["abc-12"], { status: "x" }))), "● Running · Epic · 4/6 · @apollo");
  assert.equal(rowDetail(card(ONE + fence("#plan"))), "● Running · Epic · 4/6 · @apollo", "a linked task shows its agent");
  const armed = linked(["abc-12"], { armed: true });
  assert.equal(rowDetail(card(armed + fence("#plan", "apollo"))), "◌ Armed again · @apollo");
  assert.equal(rowDetail(card(`${armed}\n\t- ⚠️ AGENT: task is blocked · unblock it`)), "⚠ Refused · task is blocked");
  assert.equal(rowDetail(card(PLAIN)), "Launch an agent");
});

test("the run face paints from memory and starts nothing", async () => {
  const stage = await open({ "abc-12": running });
  assert.deepEqual(screen(stage), {
    status: "",
    runs: ["● Running abc-12 @apollo 2h 5m Epic 4 of 6 Plan · large seen 3m ago"],
    tones: ["live"],
    acts: [
      "❯ ⏎ Open agent card Progress, history and notes", "e Edit recipe For the next run",
      "n Run again After this run ends (off)",
    ],
    message: "",
    footer: ["⏎ Open agent card", "Esc Back"],
  });
  assert.equal(find(stage.picker.contentEl, "is-done").length, 4);
  assert.equal(find(stage.picker.contentEl, "bob-task-card-agent-bar-cell").length, 6);
  assert.deepEqual([stage.previews(), stage.checked(), stage.log, stage.writes], [0, [], [], []]);
  await press(stage, "1", "b", "m", "@", "r", "d", "ArrowDown");
  assert.equal(stage.picker.taskCardAgent.face, "run");
  assert.deepEqual(stage.writes, []);
});

test("every state names its first row, and Run again waits for the end", async () => {
  const rows = {
    needs_you: "Answer", review: "Review", review_thin: "Review", failed: "See what happened", declined: "See what happened",
  };
  for (const state of STATES) {
    const stage = await open({ "abc-12": agentNote(state, { gate_id: "g1" }) });
    const { acts, footer } = screen(stage);
    const name = rows[state] || "Open agent card";
    assert.ok(acts[0].startsWith(`❯ ⏎ ${name} `), `${state}: ${acts[0]}`);
    assert.equal(footer[0], `⏎ ${name}`);
    assert.equal(acts.at(-1).endsWith("(off)"), !OVER.includes(state), state);
    await press(stage, "n");
    assert.equal(stage.picker.taskCardAgent.face, OVER.includes(state) ? "compose" : "run", state);
    if (!OVER.includes(state)) assert.equal(screen(stage).message, "This run hasn't ended yet");
    assert.deepEqual(stage.writes, []);
  }
});

test("a row promises only what the Agent Card offers", async () => {
  const first = async (note, agents) => screen(await open({ "abc-12": note }, { agents })).acts[0].replace("❯ ⏎ ", "");
  const again = async (note, agents) => screen(await open({ "abc-12": note }, { agents })).acts.at(-1);
  assert.equal(await first(agentNote("review")), "Review Read what it did, then accept or request changes");
  assert.equal(await first(agentNote("review"), { actions: false }), "Open agent card What it did, history and notes");
  assert.equal(await first(agentNote("review", { origin: "bind" })), "Open agent card What it did, history and notes");
  assert.equal(await first(agentNote("needs_you", { gate_id: "g1" })), "Answer It waits for your answer");
  const unanswerable = "Open agent card It needs you, but can't be answered here";
  assert.equal(await first(agentNote("needs_you", { gate_id: "g1" }), { gate: false }), unanswerable);
  assert.equal(await first(agentNote("needs_you", { gate_id: "g1", origin: "bind" })), unanswerable);
  assert.equal(await first(agentNote("failed")), "See what happened Read why, or request changes");
  assert.equal(await first(agentNote("failed", { origin: "bind" })), "See what happened The reason, history and notes");
  assert.equal(await again(agentNote("review")), "n Run again Request changes sends feedback with the next run");
  assert.equal(await again(agentNote("review"), { actions: false }), "n Run again With the saved recipe");
});

test("a superseded, redone, damaged or missing run blocks a new one and says why", async () => {
  for (const [note, state, hint] of [
    [agentNote("review", { change_request: "0a1b" }), "◌ Changes requested", "Changes are already requested"],
    [agentNote("review", { next: ["[[agents/2026/new]]"] }), "✓ Review", "A newer run replaced abc-12"],
    [null, "⋯ No status", "Can't tell if abc-12 is over"],
    ["unindexed", "⋯ No status", "Can't tell if abc-12 is over"],
    [agentNote("review", { run: null }), "⋯ No status", "Can't tell if abc-12 is over"],
    [agentNote("paused"), "⋯ Unknown state", "Can't tell if abc-12 is over"],
  ]) {
    const stage = await open({ "abc-12": note });
    assert.ok(screen(stage).runs[0].startsWith(state), screen(stage).runs[0]);
    assert.equal(screen(stage).acts.at(-1), `n Run again ${hint} (off)`);
    await press(stage, "n");
    assert.equal(screen(stage).message, hint);
    assert.equal(stage.picker.taskCardAgent.face, "run");
  }
});

test("progress needs real counts, and a swarm reads Research until it reports some", async () => {
  const detail = async (extra, state = "running") => {
    const stage = await open({ "abc-12": agentNote(state, { observed_at: ago(3), ...extra }) });
    const root = stage.picker.contentEl;
    return [
      text(find(root, "bob-task-card-agent-run-detail")[0]),
      `${find(root, "is-done").length}/${find(root, "bob-task-card-agent-bar-cell").length}`,
    ];
  };
  assert.deepEqual(await detail({ progress: "Epic · 0/6" }), ["Epic 0 of 6", "0/6"]);
  assert.deepEqual(await detail({ progress: "Epic · 6/6" }), ["Epic 6 of 6", "6/6"]);
  assert.deepEqual(await detail({ progress: "Epic · 1/40" }), ["Epic 1 of 40", "1/12"], "started never looks empty");
  assert.deepEqual(await detail({ progress: "Epic · 39/40" }), ["Epic 39 of 40", "11/12"], "nor unfinished as full");
  assert.deepEqual(await detail({ progress: "Epic" }), ["Epic", "0/0"]);
  assert.deepEqual(await detail({ progress: "Epic · 7/6" }), ["Epic · 7/6", "0/0"]);
  assert.deepEqual(await detail({ progress: "Epic · 0/0" }), ["Epic · 0/0", "0/0"]);
  assert.deepEqual(await detail({ mode: "research" }), ["Research", "0/0"]);
  assert.deepEqual(await detail({ mode: "research" }, "needs_you"), ["Research", "0/0"]);
  assert.deepEqual(await detail({ mode: "research", progress: "Epic · 2/5" }), ["Epic 2 of 5 Research", "2/5"]);
});

test("a size alone sits beside the time, and a machine carries its configured color", async () => {
  const parts = async (extra) => {
    const root = (await open({ "abc-12": agentNote("running", { observed_at: ago(3), ...extra }) })).picker.contentEl;
    return {
      facts: text(find(root, "bob-task-card-agent-run-facts")[0]),
      detail: text(find(root, "bob-task-card-agent-run-detail")[0]),
      color: find(root, "bob-task-card-agent-machine")[0].getAttribute("data-bob-machine-color"),
    };
  };
  const alone = await parts({ size: "medium" });
  assert.deepEqual([alone.facts, alone.detail], ["@apollo 2h 5m medium", ""]);
  const beside = await parts({ size: "large", progress: "Epic · 4/6" });
  assert.deepEqual([beside.facts, beside.detail], ["@apollo 2h 5m", "Epic 4 of 6 large"]);
  assert.equal(alone.color, "orange");
});

test("Enter opens the Agent Card once, and it alone has the keys until it closes", async () => {
  const stage = await open({ "abc-12": agentNote("review") });
  const list = find(stage.picker.contentEl, "bob-task-card-agent-runs")[0];
  stage.key("Enter", { repeat: true });
  assert.equal(stage.agents.opened.length, 0, "a key held from the card opens nothing");
  await press(stage, "Enter", "Enter", "n", "e", "Escape", "q", "Backspace");
  stage.key("[", { ctrlKey: true });
  stage.picker.onEscapeKey({ key: "Escape", preventDefault() {}, stopPropagation() {} });
  assert.equal(stage.agents.opened.length, 1);
  const [card] = stage.agents.opened;
  assert.deepEqual([card.entry.stem, card.path, card.text], ["abc-12", "notes/login.md", ONE]);
  assert.equal(stage.picker.taskCardAgent.face, "run");
  assert.deepEqual(stage.writes, []);
  // What happens under it waits for the return.
  stage.agents.set("abc-12", agentNote("failed", { reason: "tests failed" }));
  await settle();
  assert.match(screen(stage).runs[0], /^✓ Review/);
  list.blur();
  stage.agents.close();
  assert.match(screen(stage).runs[0], /^✕ Failed .* tests failed$/);
  assert.equal(list.focused, true);
  card.onClose();
  await press(stage, "Enter");
  assert.equal(stage.agents.opened.length, 2);
  stage.agents.close();
  await press(stage, "Escape");
  assert.equal(stage.picker.stage, "task-card");
  assert.equal(rowDetail(stage), "✕ Failed · tests failed · @apollo", "the card shows what changed");
});

test("an Agent Card that can't open leaves the Task Card as it was", async () => {
  for (const reply of [() => null, () => { throw new Error("no"); }]) {
    const stage = await open({ "abc-12": running }, { agents: { open: reply } });
    await press(stage, "Enter");
    assert.equal(notices.at(-1), "Could not open the Agent Card");
    assert.equal(stage.picker.taskCardAgent.card, null);
    await press(stage, "Escape");
    assert.equal(stage.picker.stage, "task-card");
  }
});

test("the Task Card closes with a task the Agent Card closed, and a walk moves on", async () => {
  const context = { reviewOrigin: { tier: "today" }, reviewLineIndex: 0, reviewBeforeLine: ONE };
  const done = linked(["abc-12"], { status: "x" });
  for (const late of [false, true]) {
    const stage = await open({ "abc-12": agentNote("review") }, { context });
    const outcomes = [];
    stage.plugin.continueReviewWalkAfter = async (_origin, outcome) => { outcomes.push(outcome); };
    await press(stage, "Enter");
    // The editor can hear of bob's write only after the Agent Card is gone.
    stage.agents.close(late ? undefined : () => stage.drift(done));
    if (late) {
      assert.equal(stage.picker.pickerOpen, true);
      stage.drift(done);
    }
    await settle();
    await new Promise((resolve) => setTimeout(resolve, 5));
    assert.equal(stage.picker.pickerOpen, false);
    assert.equal(outcomes.length, 1);
    assert.deepEqual([outcomes[0].beforeLine, outcomes[0].afterLine], [ONE, done]);
    assert.equal(stage.agents.listeners.size + stage.listeners.length + stage.emitters.open.length, 0);
  }
  // Closed by anything else, the face stays and drops what no longer applies.
  const other = await open({ "abc-12": agentNote("review") });
  other.drift(done);
  await settle();
  assert.equal(other.picker.pickerOpen, true);
  assert.equal(screen(other).acts.length, 1);
});

test("Open note on the Agent Card closes the Task Card, and a walk stays", async () => {
  const context = { reviewOrigin: { tier: "today" }, reviewLineIndex: 0, reviewBeforeLine: ONE };
  const stage = await open({ "abc-12": running }, { context });
  await press(stage, "Enter");
  stage.agents.close();
  assert.equal(stage.picker.pickerOpen, true);
  stage.view.file = { path: "agents/2026/abc-12.md" };
  for (const handler of [...stage.emitters.open]) handler(stage.view.file);
  await settle();
  assert.equal(stage.picker.pickerOpen, false);
  assert.deepEqual(stage.log.filter(([name]) => name === "walk"), [["walk", "noop"]]);
});

test("several agents are a list, and the picked one is kept by its link", async () => {
  const notes = {
    one: agentNote("accepted", { agent: "one" }), two: { ...running, agent: "two" }, three: agentNote("needs_you", { agent: "three", gate_id: "g1" }),
  };
  const stage = await open(notes);
  const seen = () => screen(stage).runs.map((run) => run.split(" ").slice(0, run.startsWith("❯") ? 2 : 1).join(" "));
  assert.deepEqual(screen(stage).runs.map((run) => /(one|two|three)/.exec(run)[0]), ["three", "two", "one"]);
  assert.deepEqual(seen(), ["❯ 1", "2", "3"]);
  assert.ok(screen(stage).acts[0].startsWith("⏎ Answer"));
  await press(stage, "2");
  assert.deepEqual(seen(), ["1", "❯ 2", "3"]);
  assert.ok(screen(stage).acts[0].startsWith("⏎ Open agent card"));
  assert.equal(stage.agents.opened.length, 0, "a digit only selects");
  // `two` fails and sorts before the others, and it is still the picked one.
  stage.agents.set("three", agentNote("running", { agent: "three" }));
  stage.agents.set("two", agentNote("failed", { agent: "two" }));
  await settle();
  assert.deepEqual(seen(), ["❯ 1", "2", "3"]);
  await press(stage, "Enter");
  assert.equal(stage.agents.opened.at(-1).entry.stem, "two");
  stage.agents.close();
  await press(stage, "ArrowDown", "ArrowDown", "ArrowDown", "ArrowUp", "9");
  assert.deepEqual(seen(), ["1", "2", "❯ 3"]);
  click(find(stage.picker.contentEl, "bob-task-card-agent-run")[1]);
  assert.deepEqual(seen(), ["1", "❯ 2", "3"]);
  click(find(stage.picker.contentEl, "bob-task-card-agent-run")[1]);
  assert.equal(stage.agents.opened.at(-1).entry.stem, "three");
  stage.agents.close();
  // Its link goes away, so the most urgent one stands in.
  stage.drift(linked(["one", "two"]));
  await settle();
  assert.deepEqual(seen(), ["❯ 1", "2"]);
  assert.equal(screen(stage).acts.at(-1), "n Run again Its link replaces these 2");
});

test("Run again opens the saved recipe, writes #agent once and keeps every link", async () => {
  const contents = ONE + fence("#beau #plan", "apollo");
  const stage = await open({ "abc-12": agentNote("review") }, { contents });
  await press(stage, "n");
  const seen = screen(stage);
  assert.equal(seen.status, "↻ Run again after abc-12 The next 🤖 link replaces this one.");
  assert.equal(seen.selected, "❯ 2 Plan Plan first, then build");
  assert.equal(seen.writes, "#agent @apollo #beau #plan");
  assert.equal(find(stage.picker.contentEl, "bob-task-card-agent-tag")[0].tagName, "INS");
  assert.deepEqual(seen.footer, ["⏎ Run again", "e Edit in note", "Esc Back"]);
  assert.equal(stage.previews(), 1);
  // Esc is one layer, and the next try starts from the note again.
  await press(stage, "g", "Escape");
  assert.equal(stage.picker.taskCardAgent.face, "run");
  await press(stage, "n");
  assert.equal(screen(stage).writes, "#agent @apollo #beau #plan");
  await press(stage, "g", "Enter");
  assert.deepEqual(stage.writes, [linked(["abc-12"]).replace(" ^", " #agent ^") + fence("#beau #grill #plan", "apollo")]);
  assert.equal(notices.at(-1), "Armed for @apollo · Plan · Beautiful · Grill");
  assert.equal(stage.picker.pickerOpen, false);

  // An agent that ran without a recipe did the task as written.
  const bare = await open({ "abc-12": agentNote("dropped") });
  await press(bare, "n");
  assert.match(screen(bare).selected, /^❯ 1 Do/);
  await press(bare, "Enter");
  assert.deepEqual(bare.writes, [ONE.replace(" ^", " #agent ^")]);

  const both = { one: agentNote("failed"), two: agentNote("accepted") };
  const several = await open(both);
  await press(several, "n");
  assert.equal(screen(several).status, "↻ Run again after 2 agents The next 🤖 link replaces these 2.");
  await press(several, "Enter");
  assert.deepEqual(several.writes, [linked(["one", "two"]).replace(" ^", " #agent ^")]);
});

test("a queued Run again dies with a new claim, a redo or a new state", async () => {
  const changes = {
    "a run that starts": (stage) => stage.agents.set("abc-12", agentNote("running")),
    "a requested change": (stage) => stage.agents.set("abc-12", agentNote("review", { change_request: "0a1b" })),
    "a damaged note": (stage) => stage.agents.set("abc-12", agentNote("review", { run: null })),
    "a late claim": (stage) => {
      stage.agents.set("new-1", agentNote("queued", { agent: "new-1" }));
      stage.drift(linked(["new-1"]));
    },
    "someone else's request": (stage) => stage.drift(linked(["abc-12"], { armed: true })),
    "a closed task": (stage) => stage.drift(linked(["abc-12"], { status: "x" })),
  };
  for (const [name, change] of Object.entries(changes)) {
    const reply = deferred();
    const stage = await open({ "abc-12": agentNote("review") }, { preview: (report) => reply.promise.then(() => report) });
    await press(stage, "n", "Enter");
    assert.equal(screen(stage).message, "Runs again when the check passes · Esc cancels");
    assert.equal(screen(stage).footer.at(-1), "Esc Cancel run");
    change(stage);
    await settle();
    reply.resolve();
    await settle();
    assert.deepEqual(stage.writes, [], name);
    assert.equal(stage.picker.taskCardAgent.face, "run", name);
    assert.notEqual(screen(stage).message, "", name);
  }
});

test("the write itself looks at the agents again", async () => {
  // Nothing announced the change: the press, or the write, has to find it.
  const pressed = await open({ "abc-12": agentNote("failed") });
  await press(pressed, "n");
  pressed.agents.notes["abc-12"] = agentNote("running");
  await press(pressed, "Enter");
  assert.deepEqual(pressed.writes, []);
  assert.equal(screen(pressed).message, "Not launched. This run hasn't ended yet");

  const routed = await open({ "abc-12": agentNote("failed") });
  await press(routed, "n");
  routed.picker.runInboxRoutedCommit = (_action, write) => {
    routed.agents.notes["abc-12"] = agentNote("running");
    return write();
  };
  await press(routed, "Enter");
  assert.deepEqual(routed.writes, []);
  assert.equal(routed.picker.taskCardAgent.face, "run");

  const opened = await open({ "abc-12": agentNote("failed") });
  opened.agents.notes["abc-12"] = agentNote("running");
  await press(opened, "n");
  assert.equal(opened.picker.taskCardAgent.face, "run");
  assert.equal(screen(opened).message, "This run hasn't ended yet");
});

test("an armed task with an agent can be taken back, and Edit takes it back first", async () => {
  const armed = linked(["abc-12"], { armed: true });
  const plain = armed.replace(" #agent", "");
  const contents = armed + fence("#plan", "apollo");
  const notes = { "abc-12": agentNote("review") };
  const stage = await open(notes, { contents });
  assert.equal(screen(stage).status, "◌ Armed again · @apollo After pickup, its 🤖 link replaces this one.");
  assert.deepEqual(screen(stage).acts.slice(1), [
    "x Take back Removes #agent and keeps the recipe", "e Take back and edit Nothing starts while you type",
    "n Run again Already armed (off)",
  ]);
  await press(stage, "n");
  assert.match(screen(stage).message, /already armed\. Press x/);
  await press(stage, "x");
  assert.deepEqual(stage.writes, [plain + fence("#plan", "apollo")]);
  assert.match(notices.at(-1), /^Request taken back/);

  const edit = await open(notes, { contents });
  await press(edit, "e");
  assert.deepEqual(edit.writes, [plain + fence("#plan", "apollo")]);
  assert.deepEqual(edit.editor.getCursor(), { line: 2, ch: 1 });
  const refused = await open(notes, { contents: `${contents}\n\t- ⚠️ AGENT: task is blocked · unblock it` });
  assert.equal(screen(refused).status, "⚠ Refused · task is blocked unblock it");

  // Unarmed, Edit only goes to the recipe.
  const quiet = await open(notes, { contents: ONE + fence("#plan") });
  click(act(quiet, "Edit recipe"));
  await settle();
  assert.deepEqual([quiet.writes, quiet.editor.getCursor()], [[], { line: 2, ch: 1 }]);
});

test("a changed note is shown before a key on the run face writes", async () => {
  const armed = linked(["abc-12"], { armed: true });
  const stage = await open({ "abc-12": agentNote("review") }, { contents: armed });
  stage.listeners.length = 0;
  const moved = `- new line\n${armed}`;
  stage.drift(moved);
  await press(stage, "x");
  assert.deepEqual(stage.writes, []);
  assert.equal(screen(stage).message, "This note changed. Check it and press the key again.");
  await press(stage, "x");
  assert.deepEqual(stage.writes, [moved.replace(" #agent", "")]);

  const lost = await open({ "abc-12": agentNote("review") }, { contents: armed });
  lost.drift("- [ ] #task Other");
  await settle();
  assert.match(screen(lost).message, /Reopen the card/);
  assert.deepEqual(screen(lost).footer, ["Esc Back"]);
  await press(lost, "Enter", "x", "e", "n", "ArrowDown");
  assert.deepEqual([lost.writes, lost.agents.opened], [[], []]);
});

test("a closed task keeps only the way to its agents", async () => {
  for (const status of ["x", "-"]) {
    const contents = linked(["abc-12"], { status }) + fence("#plan");
    const stage = await open({ "abc-12": agentNote("accepted") }, { contents });
    assert.deepEqual(screen(stage).acts, ["❯ ⏎ Open agent card Progress, history and notes"]);
    await press(stage, "e", "n", "x");
    assert.deepEqual([stage.writes, stage.picker.taskCardAgent.face], [[], "run"]);
    await press(stage, "Enter");
    assert.equal(stage.agents.opened.length, 1);
  }
  const stopping = await open({ "abc-12": running }, { contents: linked(["abc-12"], { status: "-" }) });
  assert.match(screen(stopping).runs[0], /^◌ Stopping abc-12/);
});

test("without a current Ledger Tools the links are still there", async () => {
  for (const agents of [null, { version: 0 }, { forTask: () => null }, { forTask: () => { throw new Error("no"); } }]) {
    const stage = await openAgent({ contents: linked(["one", "two"]), agents });
    assert.deepEqual(screen(stage).runs, ["❯ 1 ⋯ No status one", "2 ⋯ No status two"]);
    assert.match(screen(stage).message, /Update Bob Ledger Tools/);
    assert.match(screen(stage).acts.at(-1), /\(off\)$/);
    await press(stage, "n");
    assert.equal(stage.picker.taskCardAgent.face, "run");
    await press(stage, "2", "Enter");
    assert.deepEqual(stage.log.filter(([name]) => name === "open"), [["open", "agents/2026/two", "notes/login.md", false]]);
    assert.equal(stage.picker.pickerOpen, false);
    assert.deepEqual(stage.writes, []);
  }
  // A link the reader skipped is listed, and blocks a new run.
  const { api } = createAgents({ notes: { one: agentNote("accepted") } });
  const partial = { ...api, forTask: (task) => api.forTask(task).filter(({ stem }) => stem === "one") };
  const runs = taskCardAgentRuns(partial, { path: "a.md", rawLine: linked(["one", "two"]) });
  assert.deepEqual(runs.list.map(({ pathPart, entry }) => [pathPart, Boolean(entry)]), [["agents/2026/one", true], ["agents/2026/two", false]]);
  assert.equal(taskCardAgentRunAgain(runs).ok, false);
});

test("a custom agents folder is read from the config", async () => {
  const stage = await openAgent({
    contents: linked(["abc-12"], { folder: "bots" }), shared: { agents: { folder: "bots" } },
    agents: { folder: "bots", notes: { "abc-12": agentNote("failed") } },
  });
  assert.match(screen(stage).runs[0], /^✕ Failed abc-12/);
  assert.equal(stage.agents.opened.length, 0);
  assert.equal(screen(stage).acts.at(-1), "n Run again With the saved recipe");
});

test("text from an agent note stays text, and nothing listens after the stage", async () => {
  const stage = await open({ "abc-12": agentNote("failed", { agent: "<b>x</b>", reason: "<img src=x> **bold**" }) });
  assert.match(screen(stage).runs[0], /<b>x<\/b>.*<img src=x> \*\*bold\*\*/);
  assert.equal(stage.agents.listeners.size, 1);
  await press(stage, "Escape");
  assert.equal(stage.agents.listeners.size + stage.listeners.length + stage.emitters.open.length, 0);
});
