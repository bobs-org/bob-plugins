// The other task's robot on LINKS and LINKED FROM rows whose label holds an
// agent, in both views, and what asking for changes says about agents that
// already started. Contract: `docs/agent-chips.md` and `docs/agent-waits.md`.
const assert = require("node:assert/strict");
const test = require("node:test");
const { RELATIONS, agentNote, helpers: h, makeWaitsEnv, writeConfig } = require("./agent-waits-harness.cjs");
const { dom } = require("./task-todos-dom.cjs");

global.document = dom().doc;

const K1 = "agents/2026/k1.md";
const K2 = "agents/2026/k2.md";
const PLAN = [
  "- [/] #task Fix the parser [[agents/2026/k1|🤖 k1]] ^a",
  "\t- 🪢 **LINKED FROM:** [[work#^b]] (starts after) • [[work#^c]] (see)",
  "- [ ] #task Draft the outline ^o",
].join("\n");
const WORK = [
  "- [ ] #task Write the docs [[agents/2026/k2|🤖 k2]] ^b",
  "\t- 🪢 **LINKS:** starts after [[plan#^a]] • starts after [[plan#^o]]",
  "- [ ] #task Update the site [[agents/2026/k2|🤖 k2]] ^c",
  "\t- 🪢 **LINKS:** see [[plan#^a]]",
].join("\n");
const vault = (extra = {}) => ({
  "plan.md": PLAN, "work.md": WORK, [K1]: agentNote("running"), [K2]: agentNote("needs_you", { agent: "k2", run: "run-k2" }), ...extra,
});
const rowsEnv = (notes = vault(), options = {}) => makeWaitsEnv(notes, { links: true, ...options });
const state = (mark) => mark.getAttribute("data-bob-agent-state");
// `[line, state]` of a pane's robots and `state` of a page's, on link rows only.
const live = (pane) => pane.robots().map(([line, , mark]) => [line, state(mark)]);
const read = (page) => page.robots().map(([, mark]) => state(mark));
const page = (env, note) => env.page(note, { links: true }).renderLinks();

test("TA10: each end of a link that holds an agent shows the other task's robot, right after its chip", async () => {
  const env = await rowsEnv();
  for (const [note, line, title, shows, word] of [
    ["work.md", 2, "Fix the parser", "running", /^k1 · Running on athena for 1h\nClick to open the Agent Card$/],
    ["plan.md", 2, "Write the docs", "needs_you", /^k2 · Needs you · athena\nClick to open the Agent Card$/],
  ]) {
    const pane = env.pane(note);
    await env.settle();
    const rendered = await page(env, note);
    for (const found of [pane.robots().map(([at, ...rest]) => { assert.equal(at, line); return rest; }), rendered.robots()]) {
      assert.equal(found.length, 1, `${note}: no robot for a task without an agent or under another label`);
      const [[chip, mark]] = found;
      assert.match(chip, new RegExp(title));
      assert.equal(state(mark), shows);
      assert.match(mark.getAttribute("aria-label"), word);
      assert.equal(mark.getAttribute("title"), "", "the row's title is not a second tooltip");
      assert.ok(mark.parentNode.matches(".bob-relation-entry"));
    }
  }
});

test("a tagged task and a closed one show what any other link to them shows", async () => {
  const env = await rowsEnv({
    "work.md": "- [ ] #task Write the docs #agent ^b\n\t- 🪢 **LINKS:** starts after [[plan#^a]]\n",
    "plan.md": "- [x] #task Fix the parser [[agents/2026/k1|🤖 k1]] ^a\n\t- 🪢 **LINKED FROM:** [[work#^b]] (starts after)\n",
    [K1]: agentNote("accepted"),
  });
  const [work, plan] = [env.pane("work.md"), env.pane("plan.md")];
  assert.deepEqual(live(work), []);
  assert.deepEqual(live(plan), [[2, "requested"]]);
  assert.deepEqual(read(await page(env, "work.md")), []);
  assert.deepEqual(read(await page(env, "plan.md")), ["requested"]);
});

test("other managed rows, other labels and rows that don't parse keep none", async () => {
  const env = await rowsEnv(vault({
    "work.md": [
      "- [ ] #task Write the docs ^b",
      "\t- ⛓️ **DEPENDS ON:** [[plan#^a]]",
      "\t- 🧱 **BLOCKS:** [[plan#^a]]",
      "\t- 🧩 **Sub-projects:** [[plan#^a]]",
      "\t- 🪢 **LINKS:** see [[plan#^a]]",
      "\t- 🪢 **LINKS:** starts after [[plan#^a]] and more words",
      "\t- `🪢 **LINKS:** starts after [[plan#^a]]`",
    ].join("\n"),
  }));
  const pane = env.pane("work.md");
  assert.deepEqual(live(pane), []);
  pane.caret("see");
  assert.deepEqual(live(pane), []);
  assert.deepEqual(read(await page(env, "work.md")), []);
});

test("a row that shows as text has the robot right after the link", async () => {
  const env = await rowsEnv();
  const pane = env.pane("work.md");
  assert.equal(pane.rows().size, 2);
  pane.caret("**LINKS");
  assert.deepEqual([...pane.rows().keys()], [4], "the caret reveals its row");
  assert.deepEqual(pane.robots().map(([line, text, mark]) => [line, text, state(mark)]), [[2, "[[plan#^a]]", "running"]]);
  pane.caret();
  assert.equal(pane.rows().size, 2);
  assert.deepEqual(live(pane), [[2, "running"]], "never twice");

  // Relation chips off: the robots stay, as text rows.
  env.plugin.dependencyChipsEnabled = false;
  env.plugin.scheduleDependencyChipsRefresh();
  await env.settle();
  assert.equal(pane.rows().size, 0);
  assert.deepEqual(live(pane), [[2, "running"]]);
  const rendered = await page(env, "work.md");
  assert.deepEqual(rendered.robots().map(([link, mark]) => [link, state(mark)]), [["plan#^a", "running"]]);
});

test("a click opens the Agent Card, Mod+click the note, and neither edits the row", async () => {
  const env = await rowsEnv();
  const cards = [];
  env.plugin.openAgentCard = (request) => { cards.push(request); return request; };
  const pane = env.pane("work.md");
  const card = { pathPart: "agents/2026/k1", stem: "k1", sourcePath: "plan.md", lineText: PLAN.split("\n")[0] };
  const marks = async () => {
    const chip = pane.robots()[0][2];
    pane.caret("**LINKS");
    const text = pane.robots()[0][2];
    pane.caret();
    return [chip, text, (await page(env, "work.md")).robots()[0][1]];
  };
  for (const mark of await marks()) {
    assert.equal(mark.getAttribute("role"), "button");
    mark.fire("click", { type: "click", button: 0 });
    assert.deepEqual(cards.splice(0), [card]);
    mark.fire("click", { type: "click", button: 0, ctrlKey: true });
    assert.deepEqual(env.vault.opened.splice(0), [["agents/2026/k1", "plan.md", "tab"]]);
    assert.deepEqual(cards, []);
  }

  // An element that outlives its mark opens nothing.
  const [old] = await marks();
  env.plugin.agentChipsEnabled = false;
  old.fire("click", { type: "click", button: 0 });
  assert.deepEqual(cards, []);
});

test("pressing a robot leaves the row drawn, pressing beside it shows the text", async () => {
  const env = await rowsEnv();
  const pane = env.pane("work.md");
  const row = pane.rows().get(2);
  const moved = [];
  pane.view.dispatch = (spec) => moved.push(spec);
  pane.view.posAtDOM = () => 60;
  const [mark] = row.querySelectorAll(".bob-task-link-agent");
  // The test DOM matches no attribute values.
  const closest = (node) => ({ target: { closest: (selector) => (selector.includes('.bob-task-link-agent[role="button"]') ? node : null) } });
  row.fire("mousedown", { button: 0, ...closest(mark) });
  assert.equal(moved.length, 0);
  row.fire("mousedown", { button: 0, ...closest(null) });
  assert.equal(moved.length, 1);
});

test("Open agent card finds the robot of the row the caret is on", async () => {
  const env = await rowsEnv();
  let card = null;
  env.plugin.openAgentCard = (request) => { card = request; return true; };
  const at = (note, line) => {
    const lines = env.vault.texts.get(note).split("\n");
    const editor = { getCursor: () => ({ line, ch: 12 }), getLine: (n) => lines[n], getValue: () => lines.join("\n") };
    card = null;
    env.plugin.agentCardCommand(false, editor, { file: { path: note } });
    return card && [card.stem, card.sourcePath];
  };
  assert.deepEqual(at("work.md", 1), ["k1", "plan.md"]);
  assert.deepEqual(at("plan.md", 1), ["k2", "work.md"]);
  assert.equal(at("work.md", 3), null, "a label that holds nothing");
});

test("both views follow the run, the label and Toggle agent chips", async () => {
  const env = await rowsEnv();
  const [work, plan] = [env.pane("work.md"), env.pane("plan.md")];
  const pages = [await page(env, "work.md"), await page(env, "plan.md")];
  const seen = () => [work, plan].map((pane) => live(pane).map(([, shows]) => shows)[0] || null);
  const both = (expected, why) => {
    assert.deepEqual(seen(), expected, why);
    assert.deepEqual(pages.map((entry) => read(entry)[0] || null), expected, `${why}, in Reading view`);
  };
  both(["running", "needs_you"], "at first");
  env.vault.save(K1, agentNote("failed"));
  await env.settle();
  both(["failed", "needs_you"], "the run failed");

  const toggle = async (on) => {
    env.plugin.agentChipsEnabled = on;
    env.plugin.refreshTaskLinkAgentMarks();
    await env.settle();
  };
  await toggle(false);
  both([null, null], "chips off");
  await toggle(true);
  both(["failed", "needs_you"], "chips on");

  // The chips follow typing a moment later, and the robots with them.
  work.focus();
  work.edit("starts after [[plan#^a]]", "see [[plan#^a]]");
  await env.settle();
  assert.deepEqual(live(work), [], "an unsaved label");
  work.edit("see [[plan#^a]]", "starts after [[plan#^a]]");
  await env.settle();
  assert.deepEqual(live(work), [[2, "failed"]]);
});

test("without a label that holds an agent no row has a robot, and the setting shows within a minute", async () => {
  const none = { ...RELATIONS, agent_wait_labels: [] };
  // No agent waits here, so only the setting itself changes.
  const notes = vault();
  for (const relations of [none, null, "{ broken"]) {
    const env = await rowsEnv(notes, { relations });
    const pane = env.pane("work.md");
    const rendered = await page(env, "work.md");
    const count = () => [live(pane).length, read(rendered).length];
    assert.equal(pane.rows().size, 2, "the chips are drawn as before");
    assert.deepEqual(count(), [0, 0]);
    pane.caret("**LINKS");
    assert.deepEqual(count(), [0, 0]);
    pane.caret();
    writeConfig(RELATIONS);
    env.tick("agent-waits");
    await env.settle();
    assert.deepEqual(count(), [1, 1]);
    writeConfig(none);
    env.tick("agent-waits");
    await env.settle();
    assert.deepEqual(count(), [0, 0]);
  }
});

// --- Asking for changes --------------------------------------------------------

const ENDED = { ended_at: '"2026-12-15T08:00:00+00:00"', task: '"[[plan#^a]]"' };
const run = (name, shows, launched, extra = {}) => agentNote(shows, {
  agent: name, run: `run-${name}`, ...(launched ? { launched_at: `"2026-12-15T${launched}:00+00:00"` } : {}), ...extra,
});
const after = (id, agent, box = " ") => `- [${box}] #task Next ${id} ${agent} ^${id}\n\t- 🪢 **LINKS:** starts after [[plan#^a]]`;
const link = (name) => `[[agents/2026/${name}|🤖 ${name}]]`;

test("asking for changes names the agents that already started from the work", async () => {
  const env = await makeWaitsEnv({
    "plan.md": `- [/] #task Fix the parser ${link("k1")} ^a\n`,
    "work.md": "",
    [K1]: run("k1", "review", "07:00", { outcome: "done", ...ENDED }),
    [K2]: run("k2", "running", "08:30"),
    "agents/2026/k3.md": run("k3", "accepted", "08:40"),
    "agents/2026/early.md": run("early", "running", "07:30"),
    "agents/2026/queued.md": run("queued", "queued", "08:30"),
    "agents/2026/dropped.md": run("dropped", "dropped", "08:30"),
    "agents/2026/redone.md": run("redone", "review", "08:30", { next: '["[[agents/2026/k2]]"]' }),
  });
  const says = async (work) => {
    env.vault.save("work.md", work);
    await env.settle();
    return env.plugin.agentCardRedoCaution(env.vault.files.get(K1));
  };
  const one = "1 agent already started from this work · it won't see the redo";
  assert.equal(await says(after("b", link("k2"))), one);
  assert.equal(await says(after("b", link("k3"), "x")), one, "its task is done");
  assert.equal(await says(`${after("b", link("k2"))}\n${after("c", link("k3"))}`), "2 agents already started from this work · they won't see the redo");
  assert.equal(await says(after("b", `${link("dropped")} ${link("k2")}`)), one, "one task counts once");
  for (const [agent, why] of [
    ["", "no agent"], ["#agent", "still waiting"], [link("queued"), "not started"], [link("dropped"), "dropped"],
    [link("missing"), "no note"], [link("early"), "it began before the work ended"],
  ]) assert.equal(await says(after("b", agent)), "", why);
  assert.equal(await says(after("b", link("k2")).replace("starts after", "see")), "", "another label");
  assert.equal(await says(after("b", link("k2")).replace("#^a]]", "#^other]]")), "", "another task");

  await says(after("b", link("k2")));
  writeConfig({ ...RELATIONS, agent_wait_labels: [] });
  env.tick("agent-waits");
  assert.equal(env.plugin.agentCardRedoCaution(env.vault.files.get(K1)), "", "no label holds an agent");
  assert.equal(env.plugin.agentCardRedoCaution(env.vault.files.get(K2)), "", "a run without a task");
  assert.equal(h.agentWaitRedoCaution(0), "");
});

test("a second run of the task doesn't hide who started from the first", async () => {
  const env = await makeWaitsEnv({
    "plan.md": `- [/] #task Fix the parser ${link("k1")} ${link("k4")} ^a\n`,
    "work.md": after("b", link("k2")),
    [K1]: run("k1", "review", "07:00", { outcome: "done", ...ENDED }),
    "agents/2026/k4.md": run("k4", "review", "08:45", { outcome: "done", ended_at: '"2026-12-15T08:50:00+00:00"', task: '"[[plan#^a]]"' }),
    [K2]: run("k2", "running", "08:30"),
  });
  assert.match(env.plugin.agentCardRedoCaution(env.vault.files.get("agents/2026/k4.md")), /^1 agent already started/);
});
