// "Task card: Agent" (Ctrl+Shift+A): which task or run a line stands for, which
// view opens for it, and what the key does to the cursor. The picker and the
// Task Link lookup are the plugin's own; the Agent Card is a stand-in.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const {
  CONFIG, MACHINES, agentLink, agentNote, createAgents, deferred, helpers, linked, notices, openedModals, settle, screen,
} = require("./task-card-agent-harness.cjs");
const NavigationHotkeysPlugin = require("../plugins/bob-navigation-hotkeys/main.js");

const { CONFIG_HOME } = require("./hermetic-bob-env.cjs");
const { taskAgentKeyTarget, taskAgentKeyLanding } = helpers;

// --- Which task or run -------------------------------------------------------

const STAMP = "*2026-12-16 09:30* — ";
const FENCE = "```";
// Each line with what the key makes of it: `=` the task on that line number,
// `~` the Task Link there, `@` a run, and `-` nothing.
const NOTE = [
  ["---", "-"], // 0
  ["tags: [x]", "-"],
  ["---", "-"],
  ["", "-"],
  ["# Login", "-"],
  ["", "-"], // 5
  ["- [ ] #task Fix login redirect ^login", "=6"],
  ["\t- a note", "=6"],
  ["\t\tits second line", "=6"],
  ["", "=6"],
  ["\t- [ ] keep the query string", "=6"], // 10: a requirement
  ["\t- [ ] [[notes/other#^other]]", "=6"], // one that is only a link
  ["\t- 🚧 **DEPENDS ON:** [[notes/other#^other]]", "=6"],
  ["\t- [[notes/other#^other|Other]]", "~13"],
  ["\t\t- a note under that link", "=6"],
  ["\t- [ ] #task A subtask ^sub", "=15"], // 15
  ["\t\t- its note", "=15"],
  [`\t${FENCE}sase`, "=6"],
  ["#plan", "=6"], // column 0
  ["", "=6"], // blank
  ["\t- [ ] #task Not a task", "=6"], // 20
  [`\t- [[notes/other#^other]] ${agentLink("abc-99")}`, "=6"],
  [`\t${FENCE}`, "=6"],
  ["\t- 🤖 **AGENT LOG**", "=6"],
  [`\t\t- ${STAMP}✓ Done · ${agentLink("abc-12")} · 12m`, "@abc-12"],
  [`\t\t\t${FENCE}sase`, "@abc-12"], // 25: that run's recipe
  ["#epic", "@abc-12"],
  [`\t\t\t${FENCE}`, "@abc-12"],
  [`\t\t- ${STAMP}✕ Failed · ${agentLink("abc-11")}`, "@abc-11"],
  [`\t\t- typed by hand, with ${agentLink("abc-10")}`, "=6"],
  [`\t\t- ${STAMP}✓ Done · see ${agentLink("abc-10")}`, "=6"], // 30
  ["", "-"],
  ["- [ ] #task Last ^last", "=32"],
  ["", "-"],
  ["## Notes", "-"],
  ["", "-"], // 35
  ["\tindented prose after a heading", "-"],
  ["", "-"],
  ["- [ ] 🍅 Morning", "-"],
  ["\t- [[notes/other#^other|Other]]", "~39"],
  ["\t\t- what I did", "~39"], // 40
  ["\t- plain", "-"],
  ["", "-"],
  [`See ${agentLink("abc-07")} and ${agentLink("abc-08")}.`, "@abc-07"],
  ["Nothing here", "-"],
];
const TEXT = NOTE.map(([line]) => line).join("\n");
const short = (target) => ({
  task: () => `=${target.line}`, link: () => `~${target.line}`, run: () => `@${target.name}`, none: () => "-",
})[target.kind]();

test("every line of a note has one owner", () => {
  NOTE.forEach(([line, expected], at) => {
    assert.equal(short(taskAgentKeyTarget(TEXT, at)), expected, `line ${at}: ${line}`);
    assert.equal(short(taskAgentKeyTarget(TEXT.replaceAll("\n", "\r\n"), at)), expected, `CRLF line ${at}: ${line}`);
  });
});

test("a run carries the line its card is about", () => {
  assert.equal(taskAgentKeyTarget(TEXT, 24).text, NOTE[6][0], "a logged run is about its task");
  assert.equal(taskAgentKeyTarget(TEXT, 24).pathPart, "agents/2026/abc-12");
  assert.equal(taskAgentKeyTarget(TEXT, 43).text, NOTE[43][0]);
  const second = NOTE[43][0].indexOf("abc-08");
  assert.equal(taskAgentKeyTarget(TEXT, 43, second).name, "abc-08", "the link under the caret");
});

test("the agents folder comes from the config, and the default one still counts", () => {
  const line = `See ${agentLink("abc-07")} and ${agentLink("abc-08", "bots")}`;
  assert.equal(taskAgentKeyTarget(line, 0, 0, "bots").name, "abc-08");
  assert.equal(taskAgentKeyTarget(`See ${agentLink("abc-07")}`, 0, 0, "bots").name, "abc-07");
});

test("a line that does not exist is nothing", () => {
  for (const at of [-1, 99, null]) assert.equal(taskAgentKeyTarget(TEXT, at).kind, "none");
  assert.equal(taskAgentKeyTarget("", 0).kind, "none");
});

// --- Which view --------------------------------------------------------------

const TASK = (status = " ") => ({ target: { path: "notes/login.md", line: 0, rawLine: `- [${status}] #task Fix ^login` } });
const runsOf = (...entries) => ({
  api: {}, list: entries.map((entry) => ({ name: "abc-12", entry: entry && { readable: true, text: "", ...entry } })),
});

test("the state of the most urgent agent picks the view", () => {
  const view = (entry, request = {}) => taskAgentKeyLanding({ ...TASK(), ...request }, runsOf(entry)).view;
  for (const state of ["needs_you", "failed", "review", "review_thin", "declined", "accepted"]) {
    assert.equal(view({ state }), "card", state);
    assert.equal(view({ state, superseded: true }), "stage", `${state}, superseded`);
    assert.equal(view({ state, redoPending: true }), "stage", `${state}, changes requested`);
    assert.equal(view({ state, text: "◌ Stopping · 2m" }), "stage", `${state}, stopping`);
    assert.equal(view({ state, readable: false }), "stage", `${state}, unreadable`);
  }
  for (const state of ["claimed", "queued", "held", "running", "unknown", "dropped"]) {
    assert.equal(view({ state }), "stage", state);
    assert.equal(view({ state }, { stageOn: false }), "card", `${state}, without a stage`);
  }
  assert.equal(taskAgentKeyLanding(TASK(), runsOf()).view, "stage");
});

test("without a card or a stage, the key says why", () => {
  const reason = (request, runs) => {
    const landing = taskAgentKeyLanding(request, runs);
    assert.equal(landing.view, "");
    return landing.reason;
  };
  assert.equal(reason(TASK("x"), runsOf()), "Reopen the task to launch an agent");
  assert.match(reason({ ...TASK(), stageOn: false }, runsOf()), /agent_card\.delegate: true/);
  assert.match(reason({ ...TASK(), stageOn: false }, runsOf(null)), /Could not read abc-12/);
  assert.match(reason({ ...TASK(), stageOn: false }, { ...runsOf(null), api: null }), /Update Bob Ledger Tools/);
  // A closed task that has agents still has a stage, but not behind a link.
  const running = runsOf({ state: "running" });
  assert.equal(taskAgentKeyLanding(TASK("x"), running).view, "stage");
  assert.equal(taskAgentKeyLanding({ ...TASK("x"), linked: true }, running).view, "card");
});

// --- The key in an editor ----------------------------------------------------

let configs = 0;

// The plugin over two notes. `lookup` holds the link lookup until it resolves.
function makeKey(contents, { cursor = [0, 0], agents = {}, delegate = true, other = "", lookup = null, ledger = true } = {}) {
  notices.length = 0;
  openedModals.length = 0;
  configs += 1;
  const home = path.join(CONFIG_HOME, `agent-key-${configs}`);
  fs.mkdirSync(path.join(home, "bob"), { recursive: true });
  fs.writeFileSync(path.join(home, "bob", "config.yml"), JSON.stringify({
    properties: [{ name: "scheduled", values: "date" }], agent_card: { ...CONFIG, delegate }, ...MACHINES,
  }));
  process.env.XDG_CONFIG_HOME = home;
  const state = { text: contents, at: { line: cursor[0], ch: cursor[1] }, moves: [], writes: 0 };
  const change = () => { state.writes += 1; };
  const editor = {
    getValue: () => state.text,
    getLine: (line) => state.text.split("\n")[line] ?? null,
    lineCount: () => state.text.split("\n").length,
    getCursor: () => ({ ...state.at }),
    setCursor(line, ch) {
      state.at = typeof line === "object" ? { ...line } : { line, ch };
      state.moves.push([state.at.line, state.at.ch]);
    },
    transaction: change, replaceRange: change, setValue: change,
  };
  const files = { "daily/today.md": () => state.text, "notes/other.md": () => other };
  const at = (name) => (files[name] ? { path: name, basename: path.basename(name, ".md"), extension: "md" } : null);
  const view = { file: at("daily/today.md"), editor, save: async () => {} };
  const board = createAgents(agents);
  const plugin = Object.create(NavigationHotkeysPlugin.prototype);
  Object.assign(plugin, {
    app: {
      vault: {
        adapter: { getBasePath: () => "/vault" },
        getAbstractFileByPath: at, getMarkdownFiles: () => Object.keys(files).map(at),
        async cachedRead(target) {
          if (lookup) await lookup.promise;
          return files[target.path]();
        },
        read: async (target) => files[target.path](),
        process: async () => change(), modify: async () => change(),
        on: () => ({}), offref() {},
      },
      metadataCache: { getFirstLinkpathDest: (link) => at(`${link}.md`), getFileCache: () => null, on: () => ({}), offref() {} },
      workspace: { getLeavesOfType: () => [{ view }], on: () => ({}), offref() {} },
      plugins: { plugins: ledger ? { "bob-ledger-tools": { api: { taskAgents: board.api } } } : {} },
    },
    activeBulletPropertyPicker: null,
    getActiveMarkdownView: () => state.view === undefined ? view : state.view,
    isMarkdownFile: (target) => Boolean(target),
    getOpenMarkdownEditorForPath: (name) => (name === view.file.path ? editor : null),
    isInboxNotePath: () => false,
    getVaultBasePath: () => "/vault",
  });
  return {
    plugin, editor, state, agents: board,
    async press() {
      const pressed = plugin.openTaskAgentAtCursor(editor);
      const picker = plugin.activeBulletPropertyPicker;
      // No process runs in these tests.
      if (picker) picker.taskCardAgentPreviewRunner = () => new Promise(() => {});
      const result = await pressed;
      await settle();
      return result;
    },
    stage: () => (plugin.activeBulletPropertyPicker ? plugin.activeBulletPropertyPicker.stage : null),
  };
}

const CHILD = (task) => `${task}\n\t- a note\n\t- another`;
const PLAIN = "- [ ] #task Fix login redirect ^login";
const LINK = "- [ ] 🍅 Morning\n\t- [[notes/other#^other|Other]]\n\t\t- what I did";

test("a child line opens the Agent stage, and Esc puts the cursor back", async () => {
  const key = makeKey(CHILD(PLAIN), { cursor: [2, 5] });
  assert.equal(await key.press(), true, notices.at(-1));
  assert.equal(key.stage(), "task-card-agent");
  assert.deepEqual(key.state.at, { line: 0, ch: 0 });
  assert.deepEqual(notices, []);
  key.plugin.activeBulletPropertyPicker.close();
  assert.deepEqual(key.state.at, { line: 2, ch: 5 });
  assert.equal(key.stage(), null);
  assert.equal(key.state.writes, 0);
});

test("on the headline itself the cursor never moves", async () => {
  const key = makeKey(CHILD(PLAIN), { cursor: [0, 9] });
  await key.press();
  key.plugin.activeBulletPropertyPicker.close();
  assert.deepEqual(key.state.moves, []);
});

test("the cursor stays when the note or the cursor has moved on", async () => {
  for (const change of [
    (key) => { key.state.text += "\nmore"; },
    (key) => { key.state.at = { line: 1, ch: 2 }; },
    (key) => { key.state.view = null; },
  ]) {
    const key = makeKey(CHILD(PLAIN), { cursor: [2, 5] });
    await key.press();
    change(key);
    const before = { ...key.state.at };
    key.plugin.activeBulletPropertyPicker.close();
    assert.deepEqual(key.state.at, before);
  }
});

test("a finished run opens its card from any line, and moves nothing", async () => {
  const task = linked(["abc-12"]);
  const key = makeKey(CHILD(task), { cursor: [2, 5], agents: { notes: { "abc-12": agentNote("review") } } });
  assert.equal(await key.press(), true);
  assert.deepEqual(
    key.agents.opened.map(({ entry, path: where, text }) => [entry.stem, where, text]), [["abc-12", "daily/today.md", task]],
  );
  assert.equal(key.stage(), null);
  assert.deepEqual([key.state.moves, key.state.writes], [[], 0]);
});

test("of two agents the most urgent one counts, and of two equal ones the first", async () => {
  const open = async (states) => {
    const names = Object.keys(states);
    const key = makeKey(linked(names), {
      agents: { notes: Object.fromEntries(names.map((name) => [name, agentNote(states[name])])) },
    });
    await key.press();
    return key.agents.opened.map(({ entry }) => entry.stem)[0] || key.stage();
  };
  assert.equal(await open({ "abc-12": "running", "abc-13": "needs_you" }), "abc-13");
  assert.equal(await open({ "abc-12": "accepted", "abc-13": "failed" }), "abc-13");
  assert.equal(await open({ "abc-12": "running", "abc-13": "running" }), "task-card-agent");
  const first = makeKey(linked(["abc-12", "abc-13"]), {
    agents: { notes: { "abc-12": agentNote("review"), "abc-13": agentNote("review") } },
  });
  await first.press();
  const { list } = helpers.taskCardAgentRuns(first.agents.api, { path: "daily/today.md", rawLine: linked(["abc-12", "abc-13"]) }, "agents");
  assert.equal(first.agents.opened[0].entry.stem, list[0].entry.stem, "the run the stage lists first");
});

test("a run in progress opens the stage, which shows it", async () => {
  const key = makeKey(linked(["abc-12"]), { agents: { notes: { "abc-12": agentNote("running") } } });
  await key.press();
  assert.equal(key.stage(), "task-card-agent");
  assert.match(screen({ picker: key.plugin.activeBulletPropertyPicker }).runs[0], /Running abc-12/);
});

test("with delegate off a readable run still opens its card, and nothing else does", async () => {
  const running = makeKey(linked(["abc-12"]), { delegate: false, agents: { notes: { "abc-12": agentNote("running") } } });
  await running.press();
  assert.equal(running.agents.opened.length, 1);
  const none = makeKey(PLAIN, { delegate: false });
  assert.equal(await none.press(), false);
  assert.match(notices.at(-1), /agent_card\.delegate: true/);
  assert.equal(none.stage(), null);
});

test("without Ledger Tools, or when its card fails, the stage opens if there is one", async () => {
  const task = linked(["abc-12"]);
  const missing = makeKey(task, { ledger: false });
  await missing.press();
  assert.equal(missing.stage(), "task-card-agent");
  const notesOf = { notes: { "abc-12": agentNote("review") } };
  for (const open of [() => null, () => { throw new Error("no"); }]) {
    const key = makeKey(CHILD(task), { cursor: [1, 1], agents: { ...notesOf, open } });
    await key.press();
    assert.equal(key.stage(), "task-card-agent");
    const off = makeKey(task, { delegate: false, agents: { ...notesOf, open } });
    assert.equal(await off.press(), false);
    assert.equal(notices.at(-1), "Could not open the Agent Card");
  }
});

test("a closed task without agents cannot launch one", async () => {
  const key = makeKey(CHILD(PLAIN.replace("[ ]", "[x]")), { cursor: [1, 3] });
  assert.equal(await key.press(), false);
  assert.equal(notices.at(-1), "Reopen the task to launch an agent");
  assert.deepEqual([key.stage(), key.state.moves], [null, []]);
});

test("no task on the line says so", async () => {
  const key = makeKey("# Heading\n\nprose", { cursor: [2, 0] });
  assert.equal(await key.press(), false);
  assert.deepEqual(notices, ["No task on this line"]);
});

test("a logged run opens its own card, never the task's current run", async () => {
  const task = linked(["abc-13"]);
  const contents = `${task}\n\t- 🤖 **AGENT LOG**\n\t\t- ${STAMP}✕ Failed · ${agentLink("abc-12")}`;
  const notesOf = { "abc-12": agentNote("failed"), "abc-13": agentNote("needs_you") };
  const key = makeKey(contents, { cursor: [2, 0], agents: { notes: notesOf } });
  await key.press();
  assert.deepEqual(key.agents.opened.map(({ entry, text }) => [entry.pathPart, text]), [["agents/2026/abc-12", task]]);
  const gone = makeKey(contents, { cursor: [2, 0], agents: { notes: { "abc-13": notesOf["abc-13"] }, open: () => null } });
  assert.equal(await gone.press(), false);
  assert.deepEqual(gone.agents.opened.map(({ entry }) => entry.stem), ["abc-12"]);
  assert.equal(notices.at(-1), "Could not open the Agent Card");
  assert.equal(gone.stage(), null);
  const old = makeKey(contents, { cursor: [2, 0], ledger: false });
  assert.equal(await old.press(), false);
  assert.match(notices.at(-1), /Update Bob Ledger Tools/);
});

test("a Task Link stands for its task, from a note under it too", async () => {
  const task = `- [/] #task Other ${agentLink("abc-12")} ^other`;
  const card = makeKey(LINK, { cursor: [2, 4], other: `# Other\n\n${task}\n`, agents: { notes: { "abc-12": agentNote("review") } } });
  await card.press();
  assert.deepEqual(card.agents.opened.map(({ path: where, text }) => [where, text]), [["notes/other.md", task]]);
  assert.deepEqual(card.state.moves, []);

  const stage = makeKey(LINK, { cursor: [2, 4], other: "- [ ] #task Other ^other\n" });
  await stage.press();
  assert.equal(stage.stage(), "task-card-agent");
  assert.equal(screen({ picker: stage.plugin.activeBulletPropertyPicker }).place, "In other");
  assert.equal(stage.state.at.line, 1);
  stage.plugin.activeBulletPropertyPicker.close();
  assert.deepEqual(stage.state.at, { line: 2, ch: 4 });
  assert.equal(stage.state.writes, 0);
});

test("a closed linked task opens its card, or says that it is closed", async () => {
  const running = { notes: { "abc-12": agentNote("running") } };
  const card = makeKey(LINK, { cursor: [1, 0], other: `- [x] #task Other ${agentLink("abc-12")} ^other`, agents: running });
  await card.press();
  assert.equal(card.agents.opened.length, 1);
  const none = makeKey(LINK, { cursor: [1, 0], other: "- [x] #task Other ^other" });
  assert.equal(await none.press(), false);
  assert.equal(notices.at(-1), "Reopen the task to launch an agent");
});

test("a link that leads nowhere says what is wrong", async () => {
  const missing = makeKey(LINK, { cursor: [1, 0], other: "- [ ] #task Other ^else" });
  assert.equal(await missing.press(), false);
  assert.match(notices.at(-1), /\^other is missing or duplicated in notes\/other\.md/);
  const gone = makeKey(LINK.replace("notes/other", "notes/gone"), { cursor: [1, 0] });
  assert.equal(await gone.press(), false);
  assert.match(notices.at(-1), /Task link target not found/);
});

test("a lookup that comes back late opens nothing", async () => {
  const late = async (change) => {
    const lookup = deferred();
    const key = makeKey(LINK, { cursor: [1, 0], other: "- [ ] #task Other ^other", lookup });
    const pressed = key.plugin.openTaskAgentAtCursor(key.editor);
    change(key);
    lookup.resolve();
    assert.equal(await pressed, false);
    assert.equal(key.stage(), null);
    return [...notices];
  };
  assert.deepEqual(await late((key) => { key.state.text += "\nmore"; }), ["Current note changed; no tasks were updated"]);
  assert.deepEqual(await late((key) => { key.state.at = { line: 0, ch: 0 }; }), []);
  assert.deepEqual(await late((key) => { key.plugin.taskAgentKeyCard = {}; }), []);
  assert.deepEqual(await late((key) => { key.plugin.taskCardPluginUnloading = true; }), []);
});

test("of two presses during a lookup only the newest opens", async () => {
  const lookup = deferred();
  const key = makeKey(LINK, { cursor: [1, 0], other: "- [ ] #task Other ^other", lookup });
  const presses = [key.plugin.openTaskAgentAtCursor(key.editor), key.plugin.openTaskAgentAtCursor(key.editor)];
  lookup.resolve();
  assert.deepEqual(await Promise.all(presses), [false, true]);
  assert.equal(openedModals.length, 1);
});

test("a second press leaves the open view alone", async () => {
  const card = makeKey(linked(["abc-12"]), { agents: { notes: { "abc-12": agentNote("review") } } });
  await card.press();
  assert.equal(await card.press(), false);
  assert.equal(card.agents.opened.length, 1);
  card.agents.close();
  await card.press();
  assert.equal(card.agents.opened.length, 2, "and again after it closed");

  const stage = makeKey(CHILD(PLAIN), { cursor: [1, 2] });
  await stage.press();
  assert.equal(await stage.press(), false);
  assert.equal(openedModals.length, 1);
  assert.equal(stage.stage(), "task-card-agent");
});

test("the hotkey shown for a command follows what Bryan set", () => {
  const id = "bob-navigation-hotkeys:task-card-agent";
  const key = { modifiers: ["Ctrl", "Shift"], key: "A" };
  const label = (customKeys) => helpers.getCommandHotkey({ hotkeyManager: {
    customKeys, getHotkeys: (command) => customKeys[command], getDefaultHotkeys: () => [key],
  } }, id);
  assert.deepEqual(label({}), key);
  assert.deepEqual(label({ [id]: [{ modifiers: ["Alt"], key: "A" }] }), { modifiers: ["Alt"], key: "A" });
  assert.equal(label({ [id]: [] }), null, "taken off");
});
