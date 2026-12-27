// The Ctrl+T card: its keys, its words, that only Return adds, and that a fast
// second Return neither adds again nor reaches the note.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  DAY, FakeNotice, WEEK, helpers, listOf, makeFixture, settle, task, template,
} = require("./task-templates-harness.cjs");

const DAY_LINE = "- [ ] #task Summarize 2026-12-27 ^day-2026-12-27\n";
const WEEK_LINE = "- [ ] #task Draft the 2026-W52 review ^week-2026-W52\n";
const PLAIN = template("plain", "p", [task("Water the plants", null)]);
const BLOCKED = template("bad", "b", [], { problems: [{ code: "x", line: 2, message: "`{nope}` is not a date name" }] });
const THREE = [template("day", "d", [DAY]), template("week", "w", [DAY, WEEK]), PLAIN];

// The window that Return is swallowed in after the card closes.
function fakeView() {
  const listeners = [];
  const timers = [];
  return {
    addEventListener: (type, run) => listeners.push(run),
    removeEventListener: (type, run) => { if (listeners.includes(run)) listeners.splice(listeners.indexOf(run), 1); },
    setTimeout: (run) => timers.push(run),
    clearTimeout: (id) => { timers[id - 1] = () => {}; },
    elapse: () => { for (const run of timers.splice(0)) run(); },
    // Whether the note under the card would get this key.
    reachesNote(key, repeat = false) {
      let isStopped = false;
      const event = { key, repeat, preventDefault() {}, stopImmediatePropagation() { isStopped = true; } };
      for (const run of [...listeners]) run(event);
      return !isStopped;
    },
  };
}

async function openCard({ start = true, ...options } = {}) {
  const fixture = makeFixture({ list: listOf(THREE), notes: { "gtd_daily.md": DAY_LINE }, ...options });
  if (start) await fixture.store.start();
  const view = fakeView();
  const closed = [];
  const card = new helpers.TaskTemplateModal(fixture.app, {
    store: fixture.store, note: options.active || null, onClosed: () => closed.push(true),
  });
  Object.assign(card._doc.defaultView, view);
  card.open();
  const all = (cls) => card.contentEl.querySelectorAll(`.${cls}`);
  const press = (key, mods = {}) => {
    const event = { key, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, repeat: false, ...mods };
    return card.scopeRefs[0].fn(event);
  };
  return Object.assign(fixture, {
    card, closed, press, view,
    texts: (cls) => all(cls).map((el) => el.textContent),
    text: () => card.contentEl.textContent,
    selected: () => all("is-selected").map((el) => el.querySelector(".bob-template-name").textContent)[0],
    main: () => (all("is-main")[0] ? all("is-main")[0].textContent : null),
    clickRow: (at) => all("bob-template-row")[at].dispatch("click"),
  });
}

test("every row says what is there, and the preview shows the tasks", async () => {
  const card = await openCard();
  assert.deepEqual(card.texts("bob-template-state"), ["✓already added", "＋1 of 2", "＋1"]);
  assert.deepEqual(card.texts("bob-template-key"), ["d", "w", "p"]);
  card.press("w");
  assert.deepEqual(card.texts("bob-template-task"), [
    "✓Summarize 2026-12-27gtd_daily", "＋Draft the 2026-W52 review🤖gtd_daily",
  ]);
  assert.deepEqual(card.texts("bob-template-fact"), ["starts after Summarize 2026-12-27"]);
  assert.equal(card.main(), "⏎add 1 · starts an agent");
  card.press("p");
  assert.deepEqual(card.texts("bob-template-fact"), ["new every time"]);
  assert.equal(card.main(), "⏎add 1");
});

test("letters and arrows select and never add", async () => {
  const card = await openCard();
  const seen = [];
  for (const [key, mods] of [
    ["w"], ["W", { shiftKey: true }], ["ArrowDown"], ["ArrowDown"], ["ArrowUp"], ["n", { ctrlKey: true }],
    ["p", { ctrlKey: true }], ["z"],
  ]) {
    assert.equal(card.press(key, mods), false, "the note never gets the key");
    seen.push(card.selected());
  }
  assert.deepEqual(seen, ["Week", "Week", "Plain", "Day", "Plain", "Day", "Plain", "Plain"]);
  card.clickRow(1);
  assert.equal(card.selected(), "Week");
  assert.deepEqual([card.runs, card.reads.length], [[], 1]);
});

test("other shortcuts pass through", async () => {
  const card = await openCard();
  assert.equal(card.press("c", { metaKey: true }), undefined);
  assert.equal(card.press("w", { ctrlKey: true }), undefined);
  assert.equal(card.selected(), "Day");
});

test("Esc, q and Ctrl+[ close it", async () => {
  for (const [key, mods] of [["Escape"], ["q"], ["Q", { shiftKey: true }], ["[", { ctrlKey: true }]]) {
    const card = await openCard();
    assert.equal(card.press(key, mods), false);
    assert.deepEqual(card.closed, [true]);
    assert.equal(card.view.reachesNote("Enter"), true, "nothing was added, so Return is the note's again");
  }
});

test("Return adds, closes, and keeps the next Return from the note", async () => {
  const card = await openCard();
  card.press("w");
  card.press("Enter");
  card.press("Enter");
  assert.deepEqual(card.texts("bob-template-adding"), ["Adding…"]);
  assert.equal(card.main(), null);
  await settle();
  assert.deepEqual(card.runs, [["templates", "add", "week"]]);
  assert.deepEqual(card.closed, [true]);
  assert.deepEqual(card.opened, []);
  assert.equal(card.view.reachesNote("Enter"), false);
  assert.equal(card.view.reachesNote("a"), true);
  card.view.elapse();
  assert.equal(card.view.reachesNote("Enter"), true);
});

test("a held Return adds once and stays swallowed until it is let go", async () => {
  const card = await openCard();
  card.press("p");
  card.press("Enter", { repeat: true });
  assert.deepEqual(card.runs, []);
  card.press("Enter");
  await settle();
  assert.equal(card.runs.length, 1);
  assert.equal(card.view.reachesNote("Enter", true), false);
  card.view.elapse();
  assert.equal(card.view.reachesNote("Enter"), true);
});

test("Return on a finished set opens its last task and runs nothing", async () => {
  const card = await openCard({ notes: { "gtd_daily.md": DAY_LINE + WEEK_LINE } });
  card.press("w");
  assert.equal(card.main(), "⏎open");
  card.press("Enter");
  await settle();
  assert.deepEqual(card.opened, [["gtd_daily#^week-2026-W52", "", false]]);
  assert.deepEqual([card.runs, card.closed], [[], [true]]);
});

test("a change to the task's note shows at once, without bob", async () => {
  const card = await openCard();
  card.write("gtd_daily.md", DAY_LINE + WEEK_LINE);
  assert.deepEqual(card.texts("bob-template-state"), ["✓already added", "✓already added", "＋1"]);
  assert.equal(card.reads.length, 1);
});

test("a template with a problem shows ⊘ and why, and Return does nothing", async () => {
  const card = await openCard({ list: listOf([BLOCKED, PLAIN]) });
  assert.deepEqual(card.texts("bob-template-state"), ["⊘can't add", "＋1"]);
  assert.deepEqual(card.texts("bob-template-problem"), ["⊘ Line 2: `{nope}` is not a date name."]);
  assert.equal(card.main(), null);
  card.press("Enter");
  await settle();
  assert.deepEqual([card.runs, card.closed], [[], []]);
});

test("a refused add stays open and says why", async () => {
  const card = await openCard();
  card.runResult = { ok: false, reason: "bob templates add: nothing was added: a note changed" };
  card.press("p");
  card.press("Enter");
  await settle();
  assert.deepEqual(card.closed, []);
  assert.deepEqual(card.texts("bob-template-problem"), ["⊘ Nothing was added: a note changed."]);
  card.press("w");
  assert.deepEqual(card.texts("bob-template-problem"), []);
});

test("a refusal after the card is closed becomes a notice", async () => {
  const card = await openCard();
  FakeNotice.messages.length = 0;
  card.runResult = { ok: false, reason: "the note is busy" };
  card.press("p");
  card.press("Enter");
  card.press("Escape");
  await settle();
  assert.deepEqual(FakeNotice.messages, ["Plain: The note is busy."]);
});

test("the preview names the note that a task without one goes to", async () => {
  const walk = template("walk", null, [task("Take a walk", null, { route: null, path: null, archive: null })]);
  const notes = { "health.md": '---\ntype: "[[area]]"\n---\n', "20261228.md": "" };
  const note = async (active) => (await openCard({ list: listOf([walk]), notes, active })).texts("bob-template-note")[0];
  assert.equal(await note("health.md"), "health");
  assert.equal(await note("20261228.md"), "mac_inbox");
  assert.equal(await note(null), "mac_inbox");
});

test("with no templates it shows a three-line example and the same key", async () => {
  const card = await openCard({ list: listOf([]) });
  const [example] = card.texts("bob-template-example");
  assert.equal(example.split("\n").length, 3);
  assert.deepEqual(card.texts("bob-template-action"), ["eedit config", "Escclose"]);
  card.press("Enter");
  assert.deepEqual(card.runs, []);
});

test("before the first list, and with an old one, it says so", async () => {
  const early = await openCard({ start: false });
  assert.match(early.text(), /Reading the templates…/);
  await settle();
  assert.equal(early.selected(), "Day");

  const old = await openCard();
  old.reply = { ok: false, code: "exit", stdout: '{"ok":false,"code":"config_invalid","error":"bad YAML on line 3"}' };
  await old.store.refresh();
  assert.deepEqual(old.texts("bob-template-warning"), ["! This list is from 09:12. Bad YAML on line 3."]);
  assert.equal(old.selected(), "Day");
});

test("e opens the config, or says that there is none", async () => {
  const card = await openCard();
  card.signature = "";
  card.press("e");
  await settle();
  assert.deepEqual(card.texts("bob-template-problem"), [
    "⊘ There is no config yet. Create /home/me/.config/bob/config.yml first.",
  ]);
});

test("our Ctrl+T comes before Obsidian's, and only when it is there", () => {
  const manager = { defaultKeys: { "workspace:new-tab": ["core"], "bob-chips:add-from-template": ["ours"] }, baked: true };
  helpers.templateClaimHotkey({ hotkeyManager: manager }, "bob-chips:add-from-template");
  assert.deepEqual(Object.keys(manager.defaultKeys), ["bob-chips:add-from-template", "workspace:new-tab"]);
  assert.equal(manager.baked, false);
  for (const app of [{}, { hotkeyManager: {} }, { hotkeyManager: { defaultKeys: {} } }]) {
    helpers.templateClaimHotkey(app, "bob-chips:add-from-template");
  }
});

test("the command is on Ctrl on every system, opens one card, and cleans up", () => {
  const { app } = makeFixture();
  const commands = [];
  const cleanups = [];
  const ready = [];
  app.workspace.onLayoutReady = (run) => ready.push(run);
  const plugin = {
    app,
    addCommand: (command) => { commands.push(command); return command; },
    register: (run) => cleanups.push(run),
    registerDomEvent() {},
  };
  helpers.templateSetup(plugin);
  const [command] = commands;
  assert.equal(command.name, "Add tasks from a template");
  assert.deepEqual(command.hotkeys, [{ modifiers: ["Ctrl"], key: "T" }]);
  command.callback();
  const first = plugin.templateCard;
  command.callback();
  assert.equal(plugin.templateCard, first);
  for (const run of cleanups) run();
  assert.equal(first.closed, true);
  assert.equal(plugin.templateCard, null);
  for (const run of ready) run();
  assert.equal(app.workspace.listeners.length, 0, "nothing starts after the plugin is off");

  const mobile = { ...plugin, app: { ...app, isMobile: true } };
  helpers.templateSetup(mobile);
  assert.equal(commands.length, 1);
});
