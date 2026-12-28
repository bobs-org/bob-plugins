// The task-template store: when it reads `bob templates list`, what it keeps
// when a read fails, and that one press adds once.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { DAY, WEEK, helpers, listOf, makeFixture, settle, task, template } = require("./task-templates-harness.cjs");

const { TEMPLATE_RUN_FINISHED_EVENT, TEMPLATE_SETTLE_MS } = helpers;
const LIST_ARGV = ["templates", "list", "-f", "json"];
const HOME = "- [ ] #task Summarize 2026-12-27 ^day-2026-12-27\n";

async function started(options) {
  const fixture = makeFixture(options);
  await fixture.store.start();
  return fixture;
}

test("it reads the list once at the start", async () => {
  const { store, reads } = await started();
  assert.deepEqual(reads, [LIST_ARGV]);
  assert.equal(store.template("week").tasks.length, 2);
  assert.equal(store.template("nope"), null);
});

test("editing notes tells the listeners and never reads the list", async () => {
  const fixture = await started({ notes: { "gtd_daily.md": "", "other.md": "" } });
  let changes = 0;
  fixture.store.onChange(() => { changes += 1; });
  for (let edit = 0; edit < 50; edit += 1) fixture.write("gtd_daily.md", HOME);
  assert.equal(changes, 50);
  fixture.write("done/gtd_daily.md", "");
  assert.equal(changes, 51, "an archive counts");
  fixture.write("other.md", "text");
  assert.equal(changes, 51, "a note of no template does not");
  fixture.clock.advance(60_000);
  await settle();
  assert.equal(fixture.reads.length, 1);
});

test("a run that writes tasks reads the list again, once per burst", async () => {
  const { app, clock, reads } = await started();
  const finish = (run) => app.workspace.trigger(TEMPLATE_RUN_FINISHED_EVENT, run);
  finish({ effect: "reads", invalidates: ["tasks"] });
  finish({ effect: "writes", invalidates: ["references"] });
  clock.advance(TEMPLATE_SETTLE_MS);
  assert.equal(reads.length, 1);
  for (let run = 0; run < 5; run += 1) finish({ effect: "writes", invalidates: ["tasks"] });
  clock.advance(TEMPLATE_SETTLE_MS);
  await settle();
  assert.equal(reads.length, 2);
});

test("a changed config is read again, and another change in its folder is not", async () => {
  const fixture = await started();
  fixture.onConfig();
  fixture.clock.advance(TEMPLATE_SETTLE_MS);
  assert.equal(fixture.reads.length, 1);
  fixture.signature = "2";
  fixture.onConfig();
  fixture.setList(listOf([template("walk", null, [task("Take a walk", null)])]));
  fixture.clock.advance(TEMPLATE_SETTLE_MS);
  await settle();
  assert.equal(fixture.reads.length, 2);
  assert.ok(fixture.store.template("walk"));
});

test("a new day is read shortly after midnight, every night", async () => {
  const fixture = await started();
  const hours = 60 * 60 * 1000;
  fixture.clock.advance(14 * hours);
  assert.equal(fixture.reads.length, 1);
  assert.equal(fixture.store.isToday(), true);
  fixture.setList(listOf([], { today: "2026-12-29" }));
  fixture.clock.advance(1 * hours);
  assert.equal(fixture.store.isToday(), false, "until the answer is in");
  await settle();
  assert.equal(fixture.store.isToday(), true);
  assert.equal(fixture.reads.length, 2);
  fixture.clock.advance(24 * hours);
  assert.equal(fixture.reads.length, 3);
});

test("a computer that slept past midnight catches up when the window is used", async () => {
  const fixture = makeFixture({ list: listOf([], { today: "2026-12-27" }) });
  await fixture.store.start();
  fixture.store.wake();
  fixture.clock.advance(TEMPLATE_SETTLE_MS);
  await settle();
  assert.equal(fixture.reads.length, 2);
});

test("a failed read keeps the last good list and says why", async () => {
  const fixture = await started();
  const failures = [
    [{ ok: false, code: "missing", stdout: "", reason: "bob was not found" }, "Bob was not found."],
    [{ ok: false, code: "exit", stdout: '{"ok":false,"code":"config_invalid","error":"bad YAML"}' }, "Bad YAML."],
    [{ ok: false, code: "unknown", stdout: "" }, "This bob is too old for task templates. Update it."],
    [{ ok: true, code: null, stdout: '{"ok":true,"schema_version":2}' }, "This bob is newer than Bob Chips. Update the plugin."],
    [{ ok: true, code: null, stdout: "not JSON" }, "Bob did not answer."],
  ];
  for (const [reply, problem] of failures) {
    fixture.reply = reply;
    await fixture.store.refresh();
    assert.equal(fixture.store.problem, problem);
    assert.ok(fixture.store.template("week"), "the list stays");
  }
  fixture.setList(listOf([]));
  await fixture.store.refresh();
  assert.equal(fixture.store.problem, null);
});

test("it waits for Command Mode's catalog, and asks again when bob changes", async () => {
  const fixture = makeFixture();
  const answer = fixture.reply;
  fixture.reply = { ok: false, code: "loading", stdout: "" };
  await fixture.store.start();
  assert.deepEqual([fixture.store.list, fixture.store.problem], [null, null]);
  fixture.reply = answer;
  fixture.app.workspace.trigger(helpers.COMMAND_CHIP_CATALOG_EVENT);
  fixture.clock.advance(TEMPLATE_SETTLE_MS);
  await settle();
  assert.ok(fixture.store.template("week"));
  fixture.app.workspace.trigger(helpers.COMMAND_CHIP_CATALOG_EVENT);
  fixture.clock.advance(TEMPLATE_SETTLE_MS);
  assert.equal(fixture.reads.length, 2, "a good list stays");
});

test("without Command Mode, or with an old one, it says so and starts nothing", async () => {
  for (const [change, problem] of [
    [(fixture) => fixture.app.plugins.enabledPlugins.clear(), "Turn on Bob Command Mode to add tasks."],
    [(fixture) => { delete fixture.engine.read; }, "Command Mode is too old for task templates. Update it."],
    [(fixture) => { fixture.app.isMobile = true; }, "Tasks can be added only on desktop."],
  ]) {
    const fixture = makeFixture();
    change(fixture);
    await fixture.store.start();
    assert.equal(fixture.store.problem, problem);
    assert.equal(fixture.reads.length, 0);
  }
});

test("calls during a read share one more read", async () => {
  const { store, reads } = await started();
  await Promise.all([store.refresh(), store.refresh(), store.refresh(), store.refresh()]);
  assert.equal(reads.length, 3);
});

test("two presses add once", async () => {
  const fixture = await started({ notes: { "gtd_daily.md": "" } });
  const [first, second] = await Promise.all([fixture.store.add("week", null), fixture.store.add("week", null)]);
  assert.deepEqual(first, { ok: true, added: 2, reason: null });
  assert.equal(second, first);
  assert.deepEqual(fixture.runs, [["templates", "add", "week"]]);
  assert.equal(fixture.store.isAdding("week"), false);
});

test("a template whose tasks exist runs nothing", async () => {
  const { runs, store } = await started({
    notes: { "gtd_daily.md": `${HOME}- [x] #task Draft ^week-2026-w52\n` },
  });
  assert.deepEqual(await store.add("week", null), { ok: true, added: 0, reason: null });
  assert.deepEqual(runs, []);
});

test("an add after midnight reads the new day first", async () => {
  const fixture = makeFixture({ notes: { "gtd_daily.md": HOME }, list: listOf([], { today: "2026-12-27" }) });
  await fixture.store.start();
  fixture.setList(listOf([template("week", "w", [DAY, WEEK])]));
  assert.deepEqual(await fixture.store.add("week", null), { ok: true, added: 1, reason: null });
  assert.equal(fixture.reads.length, 2);
  assert.equal(fixture.runs.length, 1);
});

test("an add on an old day is refused when the new day can't be read", async () => {
  const fixture = makeFixture({ list: listOf([template("week", "w", [DAY])], { today: "2026-12-27" }) });
  await fixture.store.start();
  fixture.reply = { ok: false, code: "missing", stdout: "", reason: "bob was not found" };
  assert.deepEqual(await fixture.store.add("week", null), { ok: false, added: 0, reason: "Bob was not found." });
  assert.deepEqual(fixture.runs, []);
});

test("bob's refusal is passed on without the command's name", async () => {
  const fixture = await started({ notes: { "gtd_daily.md": "" } });
  fixture.runResult = { ok: false, reason: "bob templates add: nothing was added: a note changed" };
  assert.equal((await fixture.store.add("week", null)).reason, "Nothing was added: a note changed.");
});

test("tasks without a note go to the open area or project note", async () => {
  const list = listOf([template("walk", null, [task("Take a walk", null, { route: null, path: null, archive: null })])]);
  const notes = {
    "health.md": '---\ntype: "[[area]]"\n---\n', "2026/20261228.md": "", "ideas.md": '---\ntype: "[[note]]"\n---\n',
  };
  for (const [open, argv] of [
    ["health.md", ["templates", "add", "walk", "--into", "health.md"]],
    ["2026/20261228.md", ["templates", "add", "walk"]],
    ["ideas.md", ["templates", "add", "walk"]],
    [null, ["templates", "add", "walk"]],
  ]) {
    const fixture = await started({ list, notes });
    await fixture.store.add("walk", open);
    assert.deepEqual(fixture.runs, [argv]);
  }
});

test("disposing stops every timer, event and watch", async () => {
  const fixture = await started();
  fixture.store.schedule();
  fixture.store.dispose();
  assert.equal(fixture.clock.pending(), 0);
  assert.equal(fixture.onConfig, null);
  const { workspace, metadataCache, vault } = fixture.app;
  assert.equal([workspace, metadataCache, vault].flatMap((source) => source.listeners).length, 0);
});

test("the config is found the way bob finds it", () => {
  const at = (env) => helpers.templateConfigPath(env, "/home/me");
  assert.equal(at({}), "/home/me/.config/bob/config.yml");
  assert.equal(at({ XDG_CONFIG_HOME: "~/conf" }), "/home/me/conf/bob/config.yml");
  assert.equal(at({ XDG_CONFIG_HOME: "/x", BOB_CONFIG_FILE: "~/bob.yml" }), "/home/me/bob.yml");
});

test("a config that an editor replaces is noticed", async (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "bob-templates-"));
  t.after(() => fs.rmSync(folder, { recursive: true }));
  const file = path.join(folder, "config.yml");
  const config = new helpers.TemplateConfigFile(file);
  assert.equal(config.signature(), "");
  let noticed;
  const changed = new Promise((resolve) => { noticed = resolve; });
  const stop = config.watch(noticed);
  // The watch does not keep Node running, so this timer does.
  let late;
  const deadline = new Promise((_, reject) => {
    late = setTimeout(() => reject(new Error("the change was not noticed in 5 seconds")), 5000);
  });
  t.after(() => {
    clearTimeout(late);
    stop();
  });
  fs.writeFileSync(path.join(folder, "new.yml"), "a: 1\n");
  fs.renameSync(path.join(folder, "new.yml"), file);
  await Promise.race([changed, deadline]);
  assert.notEqual(config.signature(), "");
});
