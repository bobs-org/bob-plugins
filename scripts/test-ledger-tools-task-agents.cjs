// `api.taskAgents` v1 through the live plugin, in the fake vault of
// `agent-walk-live-harness.cjs`: attention order, when a new run may start,
// what a note that cannot be read still says, and change reports. Opening the
// Agent Card is covered in `test-ledger-tools-agent-card.cjs`.
const assert = require("node:assert/strict");
const test = require("node:test");
const { LedgerToolsPlugin, link, makeVault } = require("./agent-walk-live-harness.cjs");

const { AGENT_CHIP_STATES, taskAgentProgress } = LedgerToolsPlugin.helpers;
const NOW = new Date("2026-11-17T12:00:00").getTime();
const ago = (minutes) => new Date(NOW - minutes * 60000).toISOString();
const OVER = ["review", "review_thin", "failed", "declined", "dropped", "accepted"];
const MACHINES = [
  { name: "athena", label: "home", color: "blue" }, { name: "apollo", label: "rendezvous", color: "orange" },
];
const CARD_ON = {
  agent_card: { actions: true, gateway_answers: true, gateway_url: "https://athena.example.ts.net" },
};

// A dispatch note; a null value drops its key.
function note(name, state, extra = {}) {
  const values = {
    agent: name, run: `run-${name}`, state, state_since: `"${ago(12)}"`, evidence: 1, origin: "dispatch", ...extra,
  };
  const lines = Object.entries(values).filter(([, value]) => value !== null).map(([key, value]) => `${key}: ${value}`);
  return `---\n${lines.join("\n")}\n---\n`;
}

const at = (name) => `agents/2026/${name}.md`;
const task = (...names) => `- [/] #task Fix login ${names.map((name) => link(name)).join(" ")} ^login`;

function setup(t, notes, options = {}) {
  const vault = makeVault(t, {
    ...options, notes: Object.fromEntries(Object.entries(notes).map(([name, text]) => [at(name), text])),
  });
  const api = vault.plugin.api.taskAgents;
  const forTask = (text) => api.forTask({ path: "work.md", text });
  return { vault, api, forTask, names: (text) => forTask(text).map((entry) => entry.stem) };
}

test("the namespace is additive, frozen, and answers nothing for a line without agents", (t) => {
  const { vault, api, forTask } = setup(t, { a: note("a", "running") });
  assert.equal(vault.plugin.api.version, 3);
  assert.equal(api.version, 1);
  assert.ok(Object.isFrozen(api));
  const [entry] = forTask(task("a"));
  for (const value of [forTask(task("a")), entry, entry.actions]) assert.ok(Object.isFrozen(value));
  for (const input of [undefined, null, 7, {}, { path: "work.md" }, { text: null }, { path: 3, text: "- [ ] #task Plain" }]) {
    const answer = api.forTask(input);
    assert.deepEqual(answer, []);
    assert.ok(Object.isFrozen(answer));
  }
});

test("every state keeps its chip's words and says whether a new run may start", (t) => {
  const states = Object.keys(AGENT_CHIP_STATES);
  const { vault, forTask } = setup(t, Object.fromEntries(states.map((state) => [state, note(state, state)])));
  for (const state of states) {
    const [entry] = forTask(task(state));
    const chip = vault.plugin.agentChipModelFor({ pathPart: at(state).slice(0, -3), stem: state }, "work.md", new Date());
    assert.deepEqual(
      [entry.state, entry.text, entry.tone, entry.tooltip, entry.readable],
      [state, chip.text, chip.tone, chip.tooltip, true],
      state,
    );
    assert.equal(entry.canRunAgain, OVER.includes(state), state);
    assert.deepEqual([entry.superseded, entry.redoPending, entry.progress, entry.mark], [false, false, null, null], state);
  }
});

test("attention order: needs you, failed, review, held, live, settled, superseded", (t) => {
  const { names } = setup(t, {
    asks: note("asks", "needs_you"), failed: note("failed", "failed"), review: note("review", "review"),
    thin: note("thin", "review_thin"), held: note("held", "held"), running: note("running", "running"),
    queued: note("queued", "queued"), claimed: note("claimed", "claimed"), declined: note("declined", "declined"),
    dropped: note("dropped", "dropped"), accepted: note("accepted", "accepted"), odd: note("odd", "paused"),
    old: note("old", "needs_you", { next: '"[[agents/2026/asks]]"' }),
  });
  assert.deepEqual(
    names(task("old", "declined", "running", "held", "review", "failed", "asks")),
    ["asks", "failed", "review", "held", "running", "declined", "old"],
  );
  // The later link wins inside a group, as on the agent walk.
  assert.deepEqual(names(task("review", "thin")), ["thin", "review"]);
  assert.deepEqual(names(task("thin", "review")), ["review", "thin"]);
  assert.deepEqual(names(task("running", "queued", "claimed")), ["claimed", "queued", "running"]);
  assert.deepEqual(names(task("review", "declined")), ["review", "declined"], "declined never outranks a waiting review");
  assert.deepEqual(names(task("accepted", "gone", "odd", "dropped")), ["dropped", "odd", "gone", "accepted"]);
  assert.deepEqual(names(task("review", "thin", "review")), ["review", "thin"], "a repeated link counts at its last place");
});

test("the first entry is the agent the walk lands on", (t) => {
  const { vault, names } = setup(t, {
    one: note("one", "review"), two: note("two", "failed"), three: note("three", "failed"), four: note("four", "running"),
  });
  const line = task("one", "two", "three", "four");
  vault.write("work.md", `${line}\n`);
  vault.flush();
  assert.equal(names(line)[0], vault.queue().entries[0].stem);
});

test("a pending redo reads as changes requested and blocks another run", (t) => {
  const redo = { change_request: "0a1b", machine: null };
  const { forTask, names } = setup(t, {
    sent: note("sent", "review", { ...redo, dispatch_host: "apollo" }), bad: note("bad", "failed", redo),
    done: note("done", "declined"), held: note("held", "held"),
    dropped: note("dropped", "dropped", redo), asks: note("asks", "needs_you", redo),
    moved: note("moved", "review", { ...redo, next: '"[[agents/2026/sent]]"' }),
  }, { config: { agents: { writer: "athena", machines: MACHINES } } });
  const [sent] = forTask(task("sent"));
  assert.deepEqual([sent.state, sent.redoPending, sent.canRunAgain], ["review", true, false]);
  assert.equal(sent.text, "◌ Changes requested · apollo");
  assert.equal(sent.tone, "pending");
  assert.equal(sent.tooltip, "sent · changes requested, waiting for the next run");
  assert.deepEqual([sent.machine.name, sent.machine.kind, sent.machine.color], ["apollo", "named", "orange"]);
  const [bad] = forTask(task("bad"));
  assert.deepEqual([bad.redoPending, bad.canRunAgain, bad.text], [true, false, "◌ Changes requested · athena"]);
  assert.deepEqual(names(task("sent", "done", "held")), ["held", "sent", "done"], "it waits for a run, not for Bryan");

  // Dispatch ignores a request that a drop left behind, and a question still
  // needs its answer.
  const [dropped] = forTask(task("dropped"));
  assert.deepEqual([dropped.redoPending, dropped.canRunAgain], [false, true]);
  const [asks] = forTask(task("asks"));
  assert.deepEqual([asks.redoPending, asks.canRunAgain, asks.text], [false, false, "? Needs you · athena"]);
  const [moved] = forTask(task("moved"));
  assert.deepEqual([moved.superseded, moved.redoPending, moved.canRunAgain], [true, false, false]);
});

test("a note that cannot be read is still listed, without a guess", (t) => {
  const { vault, forTask } = setup(t, {
    damaged: note("damaged", "review", { run: null, progress: "Epic · 4/6", next: '"[[agents/2026/x]]"' }),
    odd: note("odd", "paused", { progress: "Epic" }),
  });
  vault.put(at("indexing"), note("indexing", "review"));
  for (const [stem, why, readable] of [
    ["gone", "Agent note not found", false], ["indexing", "Agent note not indexed yet", false],
    ["damaged", "Agent note is missing its status keys", false],
    ["odd", "Agent note has an unrecognized state: paused", true],
  ]) {
    const [entry] = forTask(task(stem));
    assert.deepEqual(
      [entry.stem, entry.pathPart, entry.name, entry.state, entry.text, entry.tone],
      [stem, `agents/2026/${stem}`, stem, "", "⋯ no status", "neutral"],
    );
    assert.equal(entry.readable, readable, stem);
    assert.equal(entry.status, why);
    assert.equal(entry.canRunAgain, false, stem);
    assert.equal(entry.superseded, false, stem);
    assert.deepEqual(entry.actions, stem === "gone" ? [] : ["open-note"], stem);
  }
  assert.equal(forTask(task("damaged"))[0].progress, null);
  assert.equal(forTask(task("odd"))[0].progress.text, "Epic");

  // A failure inside one entry never hides that the task links it.
  const read = vault.plugin.agentCardNote;
  vault.plugin.agentCardNote = function agentCardNote(pathPart, ...rest) {
    if (pathPart.endsWith("/odd")) throw new Error("x");
    return read.call(this, pathPart, ...rest);
  };
  assert.deepEqual(forTask(task("odd", "damaged")).map((entry) => [entry.stem, entry.readable]),
    [["damaged", false], ["odd", false]]);
  vault.plugin.app = null;
  assert.deepEqual(forTask(task("odd")).map((entry) => [entry.stem, entry.readable]), [["odd", false]]);
});

test("progress carries counts only for a usable n/m at its end", () => {
  const counts = (progress) => {
    const value = taskAgentProgress({ progress });
    return value && [value.text, value.done, value.total];
  };
  for (const [text, done, total] of [
    ["Epic · 4/6", 4, 6], ["Epic · 0/6", 0, 6], ["Epic · 6/6", 6, 6], ["2/5", 2, 5],
    ["Epic", null, null], ["Epic · 7/6", null, null], ["Epic · 0/0", null, null], ["Epic · 4/6 done", null, null],
    ["Epic · v4/6", null, null], ["Epic · 1/2/3", null, null], ["Epic · -1/6", null, null], ["Epic · 1.5/6", null, null],
  ]) {
    assert.deepEqual(counts(text), [text, done, total]);
  }
  for (const empty of ["", "  ", undefined]) assert.equal(counts(empty), null);
});

test("the card's facts come along: machine, mode, size, duration, status, and the pencil", (t) => {
  const { forTask } = setup(t, {
    epic: note("epic", "running", {
      bead: "bob-cli-9z", mode: "plan", size: "large", dispatch_host: "apollo", launched_at: `"${ago(125)}"`,
      observed_at: `"${ago(1)}"`, progress: "Epic · 4/6", task_changes_state: "sent", task_changes_sent: 1,
    }),
    swarm: note("swarm", "needs_you", { mode: "research", reason: "Pick one <b>now</b>" }),
    bind: note("bind", "running", { origin: "bind", mode: "manual", host: "laptop" }),
  }, { config: { agents: { writer: "athena", machines: MACHINES } } });
  const [epic] = forTask(task("epic"));
  assert.deepEqual(
    [epic.name, epic.origin, epic.modeLabel, epic.size, epic.duration, epic.status],
    ["bob-cli-9z", "dispatch", "Plan", "large", "2h 5m", "Epic · 4/6 · seen 1m ago"],
  );
  assert.deepEqual({ ...epic.progress }, { text: "Epic · 4/6", done: 4, total: 6 });
  assert.equal(epic.machine.name, "apollo");
  assert.equal(epic.mark.text, "✎");
  assert.ok(epic.text.endsWith("✎"), epic.text);
  const [swarm] = forTask(task("swarm"));
  assert.deepEqual([swarm.modeLabel, swarm.progress, swarm.status], ["Research", null, "Pick one <b>now</b>"]);
  const [bind] = forTask(task("bind"));
  assert.deepEqual([bind.origin, bind.modeLabel, bind.machine], ["bind", "", null]);
});

test("note text is one printable line, and nothing in it is cut", (t) => {
  const reason = `held\u202e back\u0007 ${"word ".repeat(80)}end`;
  const { forTask } = setup(t, { a: note("a", "held", { bead: "be\u200fad", reason }) });
  const [entry] = forTask(task("a"));
  assert.equal(entry.name, "bead");
  assert.equal(entry.status, `held back ${"word ".repeat(80)}end`);
  for (const value of [entry.text, entry.tooltip, entry.status]) {
    assert.doesNotMatch(value, /[\u0000-\u001f\u202a-\u202e\u200e\u200f]/);
  }
});

test("actions and gate answers follow the card's settings", (t) => {
  const { vault, forTask } = setup(t, {
    review: note("review", "review"), failed: note("failed", "failed"), run: note("run", "running"),
    asks: note("asks", "needs_you", { gate_id: "gate-1" }), mute: note("mute", "needs_you"),
    bind: note("bind", "needs_you", { origin: "bind", gate_id: "gate-2" }), mine: note("mine", "review", { origin: "bind" }),
  }, { config: CARD_ON });
  const actions = (name) => forTask(task(name))[0].actions;
  const ready = (name) => forTask(task(name))[0].gateReady;
  assert.deepEqual(actions("review"), ["accept", "request-changes", "drop", "open-note"]);
  assert.deepEqual(actions("failed"), ["request-changes", "drop", "open-note"]);
  assert.deepEqual(actions("run"), ["open-note"]);
  assert.deepEqual(actions("mine"), ["open-note"], "a manual bind is view-only");
  assert.deepEqual(["asks", "mute", "bind", "review"].map(ready), [true, false, false, false]);

  vault.setConfig({ agent_card: { actions: false } });
  assert.deepEqual(actions("review"), ["open-note"]);
  assert.equal(ready("asks"), false, "the card shows no gate while answers are off");
});

test("a custom agents folder is the only one read, and links in code never count", (t) => {
  const vault = makeVault(t, { config: { agents: { folder: "runs/bots" } } });
  vault.write("runs/bots/2026/a.md", note("a", "failed"));
  vault.write(at("b"), note("b", "running"));
  vault.flush();
  const { forTask } = vault.plugin.api.taskAgents;
  const custom = link("a", "runs/bots/2026");
  const stems = (text) => forTask({ path: "work.md", text }).map((entry) => [entry.stem, entry.state]);
  assert.deepEqual(stems(`- [ ] #task One ${custom} ${link("b")}`), [["a", "failed"]]);
  assert.deepEqual(stems(`- [ ] #task One \`${custom}\``), []);
  assert.deepEqual(stems(`- [ ] #task One \`\`${custom}\`\` !${custom} [[runs/bots/a|🤖 a]]`), []);
});

test("closed tasks are read too, and a canceled one says stopping", (t) => {
  const { forTask } = setup(t, { a: note("a", "running"), b: note("b", "review") });
  const [done] = forTask(task("a").replace("[/]", "[x]"));
  assert.deepEqual([done.state, done.text], ["running", "● 12m"]);
  const [canceled] = forTask(task("a").replace("[/]", "[-]"));
  assert.deepEqual([canceled.state, canceled.text, canceled.canRunAgain], ["running", "◌ stopping", false]);
  assert.equal(forTask(task("b").replace("[/]", "[-]"))[0].canRunAgain, true);
});

test("subscribe reports agent-note changes only, until it is unsubscribed", (t) => {
  const { vault, api, forTask } = setup(t, { a: note("a", "running") });
  let heard = 0;
  const seen = [];
  const during = (change) => { const before = heard; change(); return heard - before; };
  const stop = api.subscribe(() => { heard += 1; seen.push((forTask(task("a"))[0] || {}).state); });
  assert.equal(during(() => {
    vault.sources.set(at("a"), note("a", "review"));
    vault.index(at("a"));
  }), 1);
  assert.equal(seen.at(-1), "review", "the note already reads as changed");
  assert.equal(during(() => vault.write("work.md", `${task("a")}\n`)), 0, "a task note is not an agent note");
  assert.equal(during(() => vault.rename(at("a"), "archive/a.md")), 1);
  assert.equal(seen.at(-1), "");
  assert.equal(during(() => vault.rename("archive/a.md", at("a"))), 1);
  assert.ok(during(() => vault.write(at("a"), null)) >= 1, "deleted");

  // A bad listener silences nobody, and one listener can stop another.
  const calls = [];
  const stops = [];
  stops.push(api.subscribe(() => { calls.push("first"); stops[2](); throw new Error("x"); }));
  stops.push(api.subscribe(() => calls.push("second")));
  stops.push(api.subscribe(() => calls.push("third")));
  vault.write(at("b"), note("b", "running"));
  assert.ok(calls.includes("second") && !calls.includes("third"), calls.join());
  for (const end of [stop, stop, ...stops]) assert.equal(end(), undefined);
  assert.equal(during(() => vault.write(at("b"), note("b", "failed"))), 0);
  for (const bad of [undefined, null, {}]) assert.equal(api.subscribe(bad)(), undefined);
});

test("a note still being indexed reports once its metadata settles", (t) => {
  const { vault, api, forTask } = setup(t, {});
  vault.put(at("a"), note("a", "review"));
  let heard = 0;
  const stop = api.subscribe(() => { heard += 1; });
  vault.fire("metadata:resolved");
  assert.equal(heard, 0, "nobody is waiting");
  assert.equal(forTask(task("a"))[0].readable, false);
  vault.fire("metadata:resolved");
  assert.equal(heard, 1);
  vault.fire("metadata:resolved");
  assert.equal(heard, 1, "a later save does not repeat it");
  stop();
});

test("unloading drops every subscriber", (t) => {
  const { vault, api } = setup(t, { a: note("a", "running") });
  let heard = 0;
  const stop = api.subscribe(() => { heard += 1; });
  vault.plugin.onunload();
  vault.write(at("a"), note("a", "review"));
  assert.equal(heard, 0);
  assert.equal(stop(), undefined);
});
