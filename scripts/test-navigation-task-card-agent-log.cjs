"use strict";
// Run again with the Agent Log on: each linked run is filed first, the recipe
// stays, and only then the task is tagged. Bob Ledger Tools' `log` is a stand-in
// that changes the note the way `bob agents drop --log --keep-recipe` does.
const assert = require("node:assert/strict");
const test = require("node:test");
const { agentLink, agentNote, deferred, fence, helpers, linked, notices, openAgent, openCard, screen, settle } = require("./task-card-agent-harness.cjs");

const TAG = (rawLine) => rawLine.replace(" ^", " #agent ^");
const BARE = "- [/] #task Fix login redirect ^login";
const RECIPE = fence("#beau #plan", "apollo");
const HEADER = "\n\t- 🤖 **AGENT LOG**";
const entry = (name) => `\n\t\t- *2026-12-17 12:00* — ✕ Failed · ${agentLink(name).replace("🤖 ", "")}`;
const press = async (stage, ...keys) => {
  for (const key of keys) stage.key(key);
  await settle();
};
// A note with one log entry per run that `names` files, under its recipe.
const filed = (contents, name) => {
  const next = contents.replace(` ${agentLink(name)}`, "");
  return next.includes(HEADER) ? next.replace(HEADER, HEADER + entry(name)) : next + HEADER + entry(name);
};

// `reply(name, stage)` may answer instead of filing the run.
async function open(notes, { contents = linked(Object.keys(notes)) + RECIPE, reply = () => null, late = false, link, ...options } = {}) {
  let stage = null;
  stage = await openAgent({
    contents, ...(link ? { link } : {}), ...options,
    agents: {
      notes, runLog: true, ...options.agents,
      async log(run) {
        const answer = await reply(run.stem, stage);
        if (answer) return answer;
        const { editor, disk } = stage;
        const next = filed(link ? disk.text : editor.getValue(), run.stem);
        disk.text = next;
        if (!late) stage.drift(next);
        stage.agents.set(run.stem, { ...stage.agents.notes[run.stem], logged_at: "2026-12-17T12:00:00Z", logged_state: "failed" });
        return { ok: true, shown: !late, message: "" };
      },
      ...(options.agents && options.agents.log === null ? { log: undefined } : {}),
    },
  });
  return stage;
}

test("Run again says that it files the run, and does so before it writes", async () => {
  const stage = await open({ "abc-12": agentNote("failed") });
  assert.equal(screen(stage).acts.at(-1), "n Run again Files this run in the Agent Log first");
  await press(stage, "n");
  assert.equal(screen(stage).status, "↻ Run again after abc-12 This run moves to the Agent Log when you launch.");
  assert.equal(screen(stage).writes, "#agent @apollo #beau #plan");
  assert.deepEqual([stage.agents.logged, stage.writes], [[], []], "composing files nothing");
  await press(stage, "Enter");
  assert.deepEqual(stage.agents.logged, [["abc-12", "notes/login.md", linked(["abc-12"])]]);
  assert.deepEqual(stage.writes, [TAG(BARE) + RECIPE + HEADER + entry("abc-12")]);
  assert.equal(notices.at(-1), "Armed for @apollo · Plan · Beautiful");
  assert.equal(stage.picker.pickerOpen, false);
});

test("a changed recipe is the next run's, and the log keeps to itself", async () => {
  const stage = await open({ "abc-12": agentNote("review") });
  await press(stage, "n", "g", "Enter");
  assert.equal(stage.agents.logged.length, 1);
  assert.deepEqual(stage.writes, [TAG(BARE) + fence("#beau #grill #plan", "apollo") + HEADER + entry("abc-12")]);
});

test("a task without a recipe gets one above its log", async () => {
  const stage = await open({ "abc-12": agentNote("failed") }, { contents: linked(["abc-12"]) });
  await press(stage, "n", "2", "Enter");
  assert.equal(stage.agents.logged.length, 1);
  assert.deepEqual(stage.writes, [TAG(BARE) + fence("#plan") + HEADER + entry("abc-12")]);
});

test("every linked run is filed", async () => {
  const stage = await open({ one: agentNote("failed", { agent: "one" }), two: agentNote("review", { agent: "two" }) });
  assert.equal(screen(stage).acts.at(-1), "n Run again Files these runs in the Agent Log first");
  await press(stage, "n");
  assert.match(screen(stage).status, /These runs move to the Agent Log when you launch\.$/);
  await press(stage, "Enter");
  assert.deepEqual(stage.agents.logged.map(([stem]) => stem).sort(), ["one", "two"]);
  assert.equal(stage.writes.length, 1);
  assert.ok(stage.writes[0].startsWith(TAG(BARE)));
});

test("Esc in the composer changes nothing", async () => {
  const stage = await open({ "abc-12": agentNote("failed") });
  await press(stage, "n", "g", "Escape", "Escape");
  assert.deepEqual([stage.agents.logged, stage.writes, stage.picker.stage], [[], [], "task-card"]);
});

test("a run that can't be filed is not followed by another", async () => {
  for (const [reply, message] of [
    [() => ({ ok: false, shown: false, message: "Bob took too long. Check the task, then try again" }), "Not launched. Bob took too long. Check the task, then try again"],
    [() => ({ ok: false }), "Not launched. This run could not be logged"],
    [() => { throw new Error("no"); }, "Not launched. This run could not be logged"],
  ]) {
    const stage = await open({ "abc-12": agentNote("failed") }, { reply });
    await press(stage, "n", "g", "Enter");
    assert.deepEqual(stage.writes, []);
    assert.equal(screen(stage).message, message);
    assert.equal(stage.picker.taskCardAgent.face, "compose");
    assert.match(screen(stage).writes, /#grill/, "every choice is still there");
  }

  // The second of two is refused. The first one is filed, and stays so.
  let calls = 0;
  const half = await open({ one: agentNote("failed", { agent: "one" }), two: agentNote("failed", { agent: "two" }) }, {
    reply: () => { calls += 1; return calls === 2 ? { ok: false, message: "This run changed" } : null; },
  });
  await press(half, "n", "Enter");
  assert.deepEqual(half.writes, []);
  assert.equal(screen(half).message, "Not launched. This run changed");
  assert.equal(half.picker.taskCardAgent.runs.list.length, 1);
  await press(half, "Enter");
  assert.equal(half.agents.logged.length, 3);
  assert.equal(half.writes.length, 1, "the next press files the rest and launches");
});

test("a note that has not caught up is launched with the next press", async () => {
  const stage = await open({ "abc-12": agentNote("failed") }, { late: true });
  await press(stage, "n", "Enter");
  assert.deepEqual(stage.writes, []);
  assert.equal(screen(stage).message, "Logged, but not launched: this note hasn't caught up. Press Enter again");
  stage.drift(stage.disk.text);
  await settle();
  await press(stage, "Enter");
  assert.equal(stage.agents.logged.length, 1, "it is not filed twice");
  assert.deepEqual(stage.writes, [TAG(BARE) + RECIPE + HEADER + entry("abc-12")]);
});

test("someone else's change during the log stops the launch", async () => {
  for (const [name, change] of Object.entries({
    recipe: (text) => text.replace("#plan", "#epic"), closed: (text) => text.replace("[/]", "[x]"), gone: () => "- [ ] #task Another ^other",
    armed: (text) => TAG(text),
  })) {
    const stage = await open({ "abc-12": agentNote("failed") }, {
      reply: (stem, opened) => {
        const next = change(filed(opened.editor.getValue(), stem));
        opened.disk.text = next;
        opened.drift(next);
        return { ok: true, shown: true, message: "" };
      },
    });
    await press(stage, "n", "Enter");
    assert.deepEqual(stage.writes, [], name);
  }
});

test("a card that closes meanwhile launches nothing", async () => {
  const gate = deferred();
  const stage = await open({ "abc-12": agentNote("failed") }, { reply: () => gate.promise });
  await press(stage, "n", "Enter", "Enter");
  assert.equal(stage.agents.logged.length, 1, "one log for one launch");
  stage.picker.close();
  gate.resolve({ ok: true, shown: true, message: "" });
  await settle();
  assert.deepEqual(stage.writes, []);
});

test("a Task Link files the run in its own note", async () => {
  const task = `# Login\n\n${linked(["abc-12"])}${RECIPE}`;
  const stage = await open({ "abc-12": agentNote("failed") }, { contents: task, link: { open: false } });
  await press(stage, "n", "Enter");
  assert.equal(stage.agents.logged.length, 1);
  assert.equal(stage.disk.text, `# Login\n\n${TAG(BARE)}${RECIPE}${HEADER}${entry("abc-12")}`);
});

test("without the switch, or with an older Ledger Tools, Run again is what it was", async () => {
  for (const agents of [{ runLog: false }, { runLog: false, log: null }]) {
    const stage = await open({ "abc-12": agentNote("failed") }, { agents });
    assert.equal(screen(stage).acts.at(-1), "n Run again With the saved recipe");
    await press(stage, "n");
    assert.equal(screen(stage).status, "↻ Run again after abc-12 The next 🤖 link replaces this one.");
    await press(stage, "Enter");
    assert.deepEqual(stage.agents.logged, []);
    assert.deepEqual(stage.writes, [TAG(linked(["abc-12"])) + RECIPE]);
  }
});

test("a run that bob can't file, such as an accepted one, runs again as before", async () => {
  const stage = await open({ "abc-12": agentNote("accepted") });
  assert.doesNotMatch(screen(stage).acts.at(-1), /Agent Log/);
  await press(stage, "n", "Enter");
  assert.deepEqual([stage.agents.logged, stage.writes], [[], [TAG(linked(["abc-12"])) + RECIPE]]);
});

test("a tag that waits for a logged run says so, with the machine", async () => {
  const contents = TAG(BARE) + RECIPE + HEADER + entry("abc-12");
  const agents = { notes: {}, runLog: true, log: () => null, stopping: [{ name: "abc-12", machine: "apollo" }] };
  const stage = openCard({ contents, agents });
  const rowDetail = () => stage.picker.taskCardModel.rows.find(({ id }) => id === "agent").detail;
  assert.equal(rowDetail(), "◌ Waiting for abc-12 to stop on apollo · @apollo");
  await press(stage, "a");
  assert.equal(screen(stage).status, "◌ Waiting for abc-12 to stop on apollo · @apollo Starts once abc-12 has stopped on apollo");
  // Its machine has stopped it, and only its own note says so.
  stage.agents.stopping.length = 0;
  stage.agents.set("abc-12", agentNote("dropped"));
  await settle();
  assert.match(screen(stage).status, /^◌ Waiting for @apollo/);

  // Before the tag, the composer says it in a line of its own.
  const next = openCard({ contents: contents.replace(" #agent", ""), agents });
  await press(next, "a");
  assert.equal(screen(next).waits, "Starts once abc-12 has stopped on apollo");

  const { taskCardAgentStopWait } = helpers;
  const wait = (stopping) => taskCardAgentStopWait({ stopping: () => stopping }, { path: "a.md", contents, line: 0 });
  assert.equal(wait([]), null);
  assert.equal(wait([{ name: "a", machine: "" }]).text, "Starts once a has stopped");
  assert.equal(wait([{ name: "a", machine: "zeus" }, { name: "b", machine: "" }]).text, "Starts once a and 1 more have stopped on zeus");
  for (const api of [null, {}, { stopping() { throw new Error("no"); } }]) assert.equal(taskCardAgentStopWait(api, { contents, line: 0 }), null);
});
