// An agent task's link in today's note, as Obsidian shows it: `api.agentToday`
// and the last word on the `#agent` capsule (bob-cli `docs/task-tag-marks.md`,
// "Agent dispatch"). The rule itself is `test-ledger-tools-agent-today-vectors`.
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { makeWaitsEnv } = require("./agent-waits-harness.cjs");

const TASK = "- [ ] #task Water the beds #agent ^beds";
const LEDGER = ["# Today", "", "## Pomodoros", "", "- [ ] () — FIX", "- [ ] () — CHORE", ""];
const RECEIPT = path.join(process.env.XDG_STATE_HOME, "bob-cli", "agents", "today.json");

// `today` holds the lines of today's note; null leaves the note out.
async function makeTodayEnv(notes, today = LEDGER) {
  fs.rmSync(RECEIPT, { force: true });
  const env = await makeWaitsEnv({ "garden.md": TASK, "house.md": "", ...notes });
  const { plugin, vault } = env;
  const daily = plugin.currentTodayDailyPath();
  const types = { "garden.md": { theme: { key: "chore", name: "CHORE" }, source: "test" } };
  Object.assign(plugin, {
    taskTypeEffectiveTypeFor: ({ path: from }) => types[from] || null,
    taskTypeSources: () => ({ vocab: null, exempt: ["PLAN"], inventory: [] }),
    scheduleFreshnessStatusBar() {},
    schedulePlanBlockRerender() {},
    scheduleFreshnessMarksRefresh() {},
  });
  plugin.resetAgentToday();
  env.daily = daily;
  env.setToday = (lines) => {
    const text = lines === null ? "" : lines.join("\n");
    if (lines !== null) vault.write(daily, text);
    plugin.rebuildTodayCache(text, daily);
  };
  if (today !== undefined) env.setToday(today);
  env.api = plugin.agentTodayApi();
  env.ask = (text = TASK, from = "garden.md", line = 1) => env.api.forTask({ path: from, line, text });
  return env;
}

const linkUnder = (name, link = "[[garden#^beds]]") => LEDGER.flatMap((line) => (line.endsWith(` ${name}`) ? [line, `\t- ${link}`] : [line]));

test("forTask says what a tag does to today's note, by the task's type and state", async () => {
  const env = await makeTodayEnv();
  assert.deepEqual({ ...env.ask() }, {
    outcome: "linked", reason: null, pomodoro: "CHORE", created: false, snoozedUntil: null, text: "🍅 links under CHORE",
  });
  assert.equal(env.ask("- [ ] #task Without a type", "house.md").pomodoro, "FIX");
  assert.equal(env.ask(`Intro\r\n${TASK}\r\n`, "garden.md", 2).outcome, "linked", "a CRLF note");
  for (const [text, outcome] of [
    [TASK.replace("[ ]", "[?]"), "blocked"], [TASK.replace(" ^beds", " [scheduled:: 2999-01-01] ^beds"), "blocked"],
    [TASK.replace(" ^beds", " #prj_is_blocked ^beds"), "blocked"], [TASK.replace("[ ]", "[x]"), "closed"], ["Not a task", "missing"],
  ]) assert.equal(env.ask(text).outcome, outcome, text);

  env.setToday(linkUnder("FIX", "~~[[garden#^beds|Beds]]~~"));
  assert.equal(env.ask().text, "🍅 already under FIX");
  env.setToday(["# Today", ""]);
  assert.equal(env.ask().reason, "pomodoros_missing");
});

test("an open prerequisite holds the link back, and a finished one doesn't", async () => {
  const env = await makeTodayEnv();
  const { plugin } = env;
  const text = TASK.replace(" ^beds", " [dependsOn:: hose, shed] ^beds");
  const tasks = [{ id: "hose", status: { type: "DONE" }, path: "a.md" }, { id: "shed", status: { type: "TODO" }, path: "a.md" }];
  plugin.app.plugins = { plugins: { "obsidian-tasks-plugin": { getTasks: () => tasks } } };
  assert.equal(plugin.agentTodayTaskIsOpen("hose"), false);
  assert.equal(env.ask(text).outcome, "blocked");
  tasks[1].status.type = "CANCELLED";
  assert.equal(env.ask(text).outcome, "linked");
});

test("nothing is said before today's note was read, and a missing note is not an empty one", async () => {
  const env = await makeTodayEnv({}, undefined);
  env.plugin.todayCache = null;
  assert.equal(env.ask(), null);
  env.vault.files.delete(env.daily);
  env.setToday(null);
  assert.deepEqual([env.ask().outcome, env.ask().reason], ["deferred", "note_missing"]);
  env.setToday([...LEDGER, "<% tp.date.now() %>"]);
  assert.equal(env.ask().reason, "note_unrendered");
});

test("bob's receipt for today keeps a removed link out", async () => {
  const env = await makeTodayEnv();
  const vaultRoot = fs.mkdtempSync(path.join(os.tmpdir(), "agent-today-"));
  const linked = `${vaultRoot}-link`;
  fs.symlinkSync(vaultRoot, linked);
  env.vault.app.vault.adapter = { basePath: linked };
  const write = (date, version = 1) => {
    fs.mkdirSync(path.dirname(RECEIPT), { recursive: true });
    fs.writeFileSync(RECEIPT, JSON.stringify({
      schema_version: version, date, vaults: { [fs.realpathSync(vaultRoot)]: [{ route: "garden.md", block_id: "beds", recorded_by: "task" }] },
    }));
  };
  try {
    write(env.plugin.todayLocalDate());
    assert.deepEqual([env.ask().outcome, env.ask().text], ["settled", null]);
    env.setToday([...LEDGER, "More"]);
    assert.deepEqual(env.pane("garden.md").todays(), [""], "a link you took out stays out");
    env.setToday(linkUnder("FIX"));
    assert.equal(env.ask().outcome, "present", "a link you put back counts");
    env.setToday(LEDGER);
    write("2001-01-01");
    assert.equal(env.ask().outcome, "linked", "another day starts empty");
    write(env.plugin.todayLocalDate(), 2);
    assert.equal(env.ask().outcome, "linked");
    fs.writeFileSync(RECEIPT, "{");
    assert.equal(env.ask().outcome, "linked", "a damaged receipt counts as empty");
  } finally {
    fs.rmSync(linked);
    fs.rmSync(vaultRoot, { recursive: true });
    fs.rmSync(RECEIPT, { force: true });
  }
});

test("the capsule says where the link is, and follows today's note", async () => {
  const text = [TASK, "- [?] #task Mow #agent ^lawn", "- [ ] #task No ID #agent", "- [x] #task Done #agent ^done"].join("\n");
  const env = await makeTodayEnv({ "garden.md": text });
  const LATER = "Links in when it starts";
  const pane = env.pane("garden.md");
  assert.deepEqual(pane.todays(), [LATER, LATER, LATER, ""]);
  env.repaints();
  env.setToday([...linkUnder("FIX"), "## Snoozed", "", "- **1530** [[garden#^lawn]]"]);
  assert.equal(env.repaints().capsules, 1);
  assert.deepEqual(env.pane("garden.md").todays(), ["Linked under FIX today", "Later today at 15:30", LATER, ""]);
  env.setToday([...linkUnder("FIX"), "## Snoozed", "", "- **1530** [[garden#^lawn]]", "", "A note"]);
  assert.equal(env.repaints().capsules, 0, "an edit that moves no link repaints nothing");

  const page = env.page("garden.md");
  const { document } = globalThis;
  globalThis.document = page.doc;
  try {
    page.render();
    const titles = () => page.root.querySelectorAll("a.tag").filter((tag) => tag.textContent === "#agent")
      .map((tag) => (tag.getAttribute("title") || "").split("\n"));
    assert.deepEqual(titles()[0], [
      "#agent · armed for SASE dispatch", "Will run on athena (default machine)", "Linked under FIX today", "Space g to toggle",
    ]);
    assert.ok(!titles()[3].join().includes("Link"), "a closed task asks for nothing");
    env.setToday(linkUnder("CHORE"));
    assert.equal(titles()[0][2], "Linked under CHORE today", "without another render");
    env.setToday(LEDGER.map((line) => line.replace("- [ ] () — FIX", "- [ ] ()\n\t- [[garden#^beds]]")));
    assert.equal(titles()[0][2], "Linked under an unnamed Pomodoro today");
  } finally {
    globalThis.document = document;
  }
});

test("link runs bob once for the saved task, and a failure is a plain null", async () => {
  const env = await makeTodayEnv();
  const { plugin } = env;
  env.vault.app.vault.adapter = { basePath: "/vault" };
  const calls = [];
  let reply = null;
  plugin.agentTodayExecFile = (file, args, options, done) => {
    calls.push([args, options.env.BOB_DIR]);
    done(...reply);
    return {};
  };
  const report = (task) => [null, JSON.stringify({ schema_version: 1, status: "linked", tasks: [task] }), ""];
  reply = report({
    task: "garden:beds", outcome: "linked", reason: null, pomodoro: "CHORE", created: true, snoozed_until: null, text: "🍅 linked under CHORE",
  });
  assert.deepEqual({ ...(await env.api.link({ path: "home/garden.md", blockId: "beds" })) }, {
    outcome: "linked", reason: null, pomodoro: "CHORE", created: true, snoozedUntil: null, text: "🍅 linked under CHORE",
  });
  assert.deepEqual(calls, [[["agents", "today", "-w", "-t", "[[home/garden#^beds]]", "-f", "json"], "/vault"]]);
  const refused = Object.assign(new Error("exit"), { code: 2 });
  for (const failed of [
    [refused, JSON.stringify({ schema_version: 1, status: "error", error: { code: "server_host" } }), "error"],
    [Object.assign(new Error("gone"), { code: "ENOENT" }), "", ""], [null, "not json", ""], report(null),
  ]) {
    reply = failed;
    assert.equal(await env.api.link({ path: "garden.md", blockId: "beds" }), null);
  }
});

test("link saves an open daily note first, and gives up when it can't", async () => {
  const env = await makeTodayEnv();
  const { plugin } = env;
  env.vault.app.vault.adapter = { basePath: "/vault" };
  const log = [];
  plugin.agentTodayExecFile = (_file, _args, _options, done) => {
    log.push("bob");
    done(null, JSON.stringify({ schema_version: 1, tasks: [{ outcome: "present", pomodoro: "CHORE" }] }), "");
    return {};
  };
  let save = async () => { log.push("save"); };
  const open = (path) => ({ view: { file: { path }, save: () => save() } });
  plugin.app.workspace = { ...plugin.app.workspace, getLeavesOfType: () => [open("garden.md"), open(plugin.agentTodayLedger().path)] };
  assert.equal((await env.api.link({ path: "garden.md", blockId: "beds" })).outcome, "present");
  assert.deepEqual(log, ["save", "bob"]);
  save = async () => { throw new Error("read-only"); };
  assert.equal(await env.api.link({ path: "garden.md", blockId: "beds" }), null);
  assert.deepEqual(log, ["save", "bob"]);
});
