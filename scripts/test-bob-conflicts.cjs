// Bob Conflicts without the card: finding and reading bob, the refresh lane,
// the footer chip, the Vim keys and the notes it opens and saves.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { BobConflictsPlugin, El, fixture, helpers, notices, scriptedBob, settle } = require("./bob-conflicts-harness.cjs");

const NOW = new Date("2026-12-22T15:00:00-05:00");
const reply = (json, error = null, stderr = "") => helpers.conflictsReply(error, JSON.stringify(json), stderr);
const report = (name) => helpers.conflictsReport(fixture(name));

function source(...replies) {
  const { run, calls } = scriptedBob(...replies);
  const timers = [];
  const logs = [];
  const it = new helpers.ConflictSource({
    run, now: () => NOW, log: (text) => logs.push(text),
    later: (work, ms) => timers.push({ work, ms }), cancel: () => {},
  });
  return { it, calls, timers, logs, chip: () => helpers.conflictsChip(it, NOW) };
}

test("bob is found by setting, by Ledger Tools, by install place, then on PATH", () => {
  const find = (options) => helpers.conflictsBobPath({ home: "/home/me", ...options });
  assert.equal(find({ configured: " ~/bin/bob ", ledger: () => "/x/bob" }), "/home/me/bin/bob");
  assert.equal(find({ ledger: () => ({ path: "/x/bob" }) }), "/x/bob");
  assert.equal(find({ ledger: () => { throw new Error("broken plugin"); }, exists: (at) => at === "/usr/local/bin/bob" }), "/usr/local/bin/bob");
  assert.equal(find({ ledger: () => ({ path: "bob" }) }), "bob");
  const env = helpers.conflictsBobEnv({ PATH: "/usr/bin:/usr/local/bin", DATE: "gdate", BOB_NOW: "x", KEEP: "1" }, "/vault", "/home/me");
  assert.deepEqual(env, {
    PATH: "/home/me/.cargo/bin:/home/me/.local/bin:/opt/homebrew/bin:/usr/bin:/usr/local/bin",
    BOB_DIR: "/vault", NO_COLOR: "1", KEEP: "1",
  });
});

test("every way bob can fail has a name and a sentence", () => {
  const { conflictsReply } = helpers;
  assert.deepEqual(reply(fixture("error"), { code: 1 }), {
    ok: false, code: "journal_unreadable", exit: 1,
    message: "Cannot read the conflict journal: _conflicts/journal/mac.jsonl: Is a directory (os error 21).",
  });
  assert.equal(reply(fixture("answers/stale"), { code: 3 }).exit, 3);
  assert.equal(conflictsReply({ code: "ENOENT" }, "", "").code, "missing");
  assert.equal(conflictsReply({ code: 2 }, "", "error: unrecognized subcommand 'conflicts'").code, "unsupported");
  assert.equal(conflictsReply({ code: null, killed: true }, "", "").code, "timeout");
  assert.equal(conflictsReply(null, "not json", "").code, "failed");
  assert.equal(reply({ ok: true, schema_version: 2 }).code, "schema");
});

test("the runner starts the right command and never rejects", async () => {
  let call;
  const options = { vault: "/vault", bobPath: () => "/x/bob", env: {} };
  const run = helpers.conflictsRunner({ ...options, execFile: (...args) => { call = args; args[3](null, JSON.stringify(fixture("zero")), ""); } });
  assert.equal((await run(["-r"], 5)).ok, true);
  assert.deepEqual(call.slice(0, 2), ["/x/bob", ["conflicts", "-r", "-f", "json"]]);
  assert.deepEqual([call[2].cwd, call[2].timeout, call[2].env.BOB_DIR], ["/vault", 5, "/vault"]);
  const broken = helpers.conflictsRunner({ ...options, execFile: () => { throw Object.assign(new Error("no"), { code: "EACCES" }); } });
  assert.equal((await broken([], 5)).code, "failed");
});

test("every shared example decodes", () => {
  for (const file of fs.readdirSync(path.join(__dirname, "fixtures/conflicts")).filter((name) => /^(?!error).*\.json$/.test(name))) {
    const json = fixture(file.replace(".json", ""));
    const decoded = helpers.conflictsReport(json);
    assert.equal(decoded.open, json.counts.open, file);
    assert.deepEqual(decoded.items.map(({ id }) => id), json.items.map(({ id }) => id), file);
    for (const [at, item] of decoded.items.entries()) assert.equal(item.default, json.items[at].default, file);
  }
  assert.equal(report("halted").halted, true);
  assert.equal(report("undo").undo.receipt, "r-7c1f04a9d2be");
  assert.equal(report("removed").removed[0].title, "Sweep the floor");
});

test("a newer bob's kinds, fields and choices still draw, in bob's order", () => {
  const json = fixture("queue");
  Object.assign(json.items[0], { kind: "hologram", label: "Odd thing", later: true, line_role: "beside", rows: [{ mark: "~", text: "x" }] });
  json.items[0].choices.push({ key: "merge", label: "Merge them" });
  json.items = [{ ...fixture("file").items[0], id: "c-2" }, json.items[0], { nameless: true }, null, { id: "c-3" }];
  const { items } = helpers.conflictsReport(json);
  assert.deepEqual(items.map(({ id, label }) => [id, label]), [
    ["c-2", "Other version of a file"], ["c-000000000001", "Odd thing"], ["c-3", "Conflict"],
  ]);
  assert.deepEqual(items[1].choices.map(({ key }) => key), ["retry", "dismiss", "merge"]);
  assert.equal(items[1].rows[0].mark, " ");
  assert.deepEqual([items[2].choices, items[2].default], [[], null]);
  assert.equal(helpers.conflictsReport({ sync: { runbook: "javascript:alert(1)" } }).runbook, null);
});

test("changed words are cut at bytes, not characters", () => {
  const pieces = (text, ...spans) => helpers.conflictsPieces({ text, spans: spans.map(([start, end]) => ({ start, end })) });
  assert.deepEqual(pieces("é 🤖 x", [3, 7]), [
    { text: "é ", changed: false }, { text: "🤖", changed: true }, { text: " x", changed: false },
  ]);
  const whole = [{ text: "abc", changed: false }];
  for (const bad of [[2, 9], [2, 2], ["0", 1]]) assert.deepEqual(pieces("abc", bad), whole);
  assert.deepEqual(pieces("abcd", [2, 3], [1, 2])[0].text, "abcd");
});

test("times read as today, yesterday, or a date", () => {
  const at = (ms) => helpers.conflictsWhen(new Date(NOW - ms).toISOString(), NOW);
  assert.match(at(0), /^today \d\d:\d\d$/);
  assert.match(at(864e5), /^yesterday /);
  assert.match(at(864e5 * 5), /^Dec 1[67] /);
  assert.match(at(864e5 * 365), /^Dec 2\d, 2025 /);
  assert.equal(helpers.conflictsWhen(null, NOW), "");
});

test("the chip is absent when all is well, and says what is wrong when it is not", async () => {
  const says = async (json) => {
    const lane = source(json);
    await lane.it.refresh();
    return lane.chip();
  };
  assert.equal(await says(fixture("zero")), null);
  assert.equal(await says(fixture("undo")), null);
  const one = await says(fixture("task"));
  assert.deepEqual([one.text, one.kind], ["1 conflict", "alarm"]);
  assert.match(one.title, /^Set aside: Oil the hinges\n]c opens/);
  const two = fixture("task");
  two.counts.open = 2;
  assert.equal((await says(two)).text, "2 conflicts");
  assert.match((await says(two)).title, /and 1 more/);
  assert.equal((await says(fixture("halted"))).text, "Sync stopped");
  assert.equal((await says({ ...two, sync: fixture("halted").sync })).text, "Sync stopped · 2 conflicts");
});

test("the chip paints text only and leaves nothing behind", () => {
  const el = new El("div");
  helpers.conflictsPaintChip(el, { text: "1 conflict", title: "<b>x</b>", kind: "alarm" });
  assert.equal(el.textContent, "⚠\uFE0E1 conflict");
  assert.equal(el.getAttribute("aria-label"), "1 conflict\n<b>x</b>");
  helpers.conflictsPaintChip(el, null);
  assert.deepEqual([el.className, el.textContent, el.attributes["aria-label"]], ["is-hidden", "", undefined]);
});

test("a failing bob keeps the last list, warns, and is asked again", async () => {
  const failed = { ok: false, code: "timeout", exit: null, message: "Bob took too long to answer." };
  const lane = source(fixture("task"), failed);
  await lane.it.refresh();
  await lane.it.refresh();
  assert.deepEqual([lane.chip().text, lane.chip().kind], ["1 conflict", "alarm"], "one timeout is not news");
  assert.equal(lane.timers[0].ms, 5000);
  await lane.timers[0].work();
  assert.deepEqual([lane.chip().text, lane.chip().kind], ["1 conflict", "stale"]);
  assert.match(lane.chip().title, /took too long to answer\. Last checked today/);
  await lane.it.refresh();
  assert.equal(lane.timers.length, 2, "later tries wait for the minute");

  const blind = source(fixture("error"));
  await blind.it.refresh();
  assert.deepEqual([blind.chip().text, blind.chip().kind], ["Conflicts not checked", "unknown"], "bob itself cannot tell");
  assert.match(blind.chip().title, /Nothing is known yet/);
});

test("an old or absent bob is one hint and no chip", async () => {
  for (const code of ["unsupported", "missing"]) {
    const lane = source({ ok: false, code, exit: 2, message: "No conflicts here." });
    await lane.it.refresh();
    await lane.it.refresh();
    assert.deepEqual([lane.logs.length, lane.chip(), lane.timers.length], [1, null, 0]);
  }
});

test("runs never overlap, waiting lists are shared, and the newest wins", async () => {
  let running = 0;
  const order = [];
  const gates = [];
  const run = async (args) => {
    assert.equal(running += 1, 1, "one process at a time");
    order.push(args[0] || "list");
    await new Promise((resolve) => gates.push(resolve));
    running -= 1;
    const json = args.length ? fixture("answers/resolved") : order.length === 1 ? fixture("task") : fixture("undo");
    return { ok: true, json };
  };
  const it = new helpers.ConflictSource({ run });
  const first = it.refresh();
  await settle();
  const answer = it.answer(["resolve"]);
  const second = it.refresh();
  assert.equal(it.refresh(), second, "a list that has not started serves both");
  assert.notEqual(first, second);
  for (let turn = 0; turn < 3; turn += 1) { await settle(); gates.shift()(); }
  await Promise.all([first, answer, second]);
  assert.deepEqual(order, ["list", "resolve", "list"]);
  assert.equal(it.report.open, 0);
});

// Enough of codemirror-vim for the mapping rules.
function vimStub() {
  const maps = [];
  return {
    maps, actions: {},
    defineAction(name, work) { this.actions[name] = work; },
    mapCommand(keys, type, action, args, { context }) { maps.unshift({ keys, action, context }); },
    unmap(keys, context) { maps.splice(maps.findIndex((map) => map.keys === keys && map.context === context), 1); },
    findKey(probe, key) {
      const vim = (probe.state.vim ||= { inputState: { typed: "" } });
      const typed = vim.inputState.typed + key;
      if (maps.some((map) => map.keys === typed)) vim.inputState.typed = "";
      else if (typed.length === 2) vim.inputState.selectedCharacter = key;
      else vim.inputState.typed = typed;
    },
  };
}

test("]c and [c open the ends of the list and never take a mapped key", () => {
  const vim = vimStub();
  const opened = [];
  const keys = new helpers.ConflictKeys((which) => opened.push(which), () => vim);
  vim.mapCommand("[c", "action", "theirs", {}, { context: "normal" });
  keys.ensure();
  keys.ensure();
  assert.deepEqual(vim.maps.map((map) => [map.keys, map.action, String(map.context)]),
    [["]c", "bobConflictsFirst", "normal"], ["[c", "theirs", "normal"]]);
  vim.actions.bobConflictsFirst();
  vim.actions.bobConflictsLast();
  assert.deepEqual(opened, ["first", "last"]);
  vim.maps.length = 0;
  keys.ensure();
  assert.equal(vim.maps.length, 2, "both come back after a Vimrc cleared the maps");
  keys.release();
  assert.equal(vim.maps.length, 0);
  new helpers.ConflictKeys(() => {}, () => undefined).ensure();
});

test("only the notes an answer touches are saved", async () => {
  const saved = [];
  const leaf = (path) => ({ view: { file: { path }, save: async () => saved.push(path) } });
  const leaves = [leaf("a.md"), leaf("b.md"), leaf("a.md"), { view: { file: null, save() { throw new Error("no file"); } } }, {}];
  const app = { workspace: { iterateAllLeaves: (work) => leaves.forEach(work) } };
  await helpers.conflictsSaveOpen(app, ["a.md"]);
  assert.deepEqual(saved, ["a.md", "a.md"]);
  await helpers.conflictsSaveOpen(app);
  assert.equal(saved.length, 5);
});

test("no path outside the vault is read, and bytes are not text", async () => {
  for (const bad of ["", "/etc/passwd", "../x.md", "a/../../x", "C:\\x"]) assert.equal(helpers.conflictsVaultPath(bad), false, bad);
  const files = { "a.md": Buffer.from("one\r\ntwo"), "a.png": Buffer.from([0x89, 0x50, 0xff, 0]) };
  const app = { vault: { adapter: { exists: async (at) => at in files, readBinary: async (at) => files[at] } } };
  const read = (at) => helpers.conflictsReadText(app, at);
  assert.deepEqual(await read("a.md"), { text: "one\ntwo" });
  assert.deepEqual(await read("a.png"), { problem: "Not a text file (4 bytes)." });
  assert.match((await read("../a.md")).problem, /not in the vault/);
});

test("the cursor waits for Obsidian to show what bob wrote", async () => {
  const file = { extension: "md" };
  let shown = "old";
  const cursors = [];
  const editor = {
    getValue: () => shown, lineCount: () => shown.split("\n").length,
    setCursor: (at) => cursors.push(at.line), scrollIntoView() {},
  };
  const view = { file: { path: "a.md" }, editor };
  const app = {
    workspace: { getMostRecentLeaf: () => ({ view }), setActiveLeaf() {} },
    vault: { getFileByPath: (at) => (at === "a.md" ? file : null), adapter: { read: async () => "---\nx: 1\n---\nnew\nline" } },
    metadataCache: { getFileCache: () => ({ frontmatterPosition: { end: { line: 2 } } }) },
  };
  setTimeout(() => { shown = "---\nx: 1\n---\nnew\nline"; }, 60);
  assert.equal(await helpers.conflictsReveal(app, { path: "a.md", line: 5 }), true);
  await helpers.conflictsReveal(app, { path: "a.md", line: 99 });
  await helpers.conflictsReveal(app, { path: "a.md", line: 2 });
  assert.deepEqual(cursors, [4, 4], "past the end stops at the end, and a property has no cursor");
  assert.equal(await helpers.conflictsReveal(app, { path: "gone.md", line: 1 }), false);
});

test("the link takes an ID and nothing else", async () => {
  const plugin = new BobConflictsPlugin();
  const opened = [];
  plugin.open = (target) => opened.push(target);
  for (const id of ["c-4f1a90b2c7d3", undefined, "../../x", "c-1 -c delete"]) plugin.openUri(id);
  assert.deepEqual(opened, [{ id: "c-4f1a90b2c7d3" }, { which: "first" }, { which: "first" }, { which: "first" }]);
});

test("the card is up before the next key, and an old bob gets a notice instead", async () => {
  const open = async (target, ...replies) => {
    notices.length = 0;
    const plugin = new BobConflictsPlugin();
    const lane = source(...replies);
    Object.assign(plugin, { card: null, source: lane.it, app: {}, save: async () => true, reveal: async () => true });
    const opening = plugin.open(target);
    const early = plugin.card;
    await opening;
    await settle();
    return { plugin, early, said: notices.map(({ text }) => text), text: plugin.card?.contentEl.textContent };
  };
  const press = (card, key) => card.press({ key, preventDefault() {}, stopPropagation() {} });

  const none = await open({}, fixture("zero"));
  assert.ok(none.early, "it does not wait for bob");
  assert.match(none.text, /No conflicts/);
  assert.equal(press(none.plugin.card, "u"), false, "Vim never sees this u");
  assert.match(none.plugin.card.contentEl.textContent, /no answer to undo/);

  const late = await open({ which: "last" }, { ...fixture("task"), items: [...fixture("task").items, { ...fixture("file").items[0], id: "c-2" }] });
  assert.equal(late.plugin.card.item().id, "c-2", "the first list still opens on the last one");

  const link = await open({ id: "c-000000000001" }, fixture("task"));
  assert.equal(link.early, null);
  assert.match(link.text, /Oil the hinges/);
  await link.plugin.open({ id: "c-9" });
  assert.match(link.plugin.card.contentEl.textContent, /no longer open/);

  const old = { ok: false, code: "unsupported", message: "Too old." };
  const waiting = await open({}, old);
  waiting.plugin.card.close();
  await waiting.plugin.open({});
  assert.deepEqual([waiting.plugin.card, notices.map(({ text }) => text)], [null, ["Too old."]]);
});
