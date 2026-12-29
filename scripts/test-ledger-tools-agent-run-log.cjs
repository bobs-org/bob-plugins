"use strict";
// Log run in Ledger Tools: when `d` on the Agent Card files a run, the question
// before one is stopped, the editors that are saved first and tidied after, and
// the runs that the next one still waits for. Bob is a stand-in that writes the
// fake vault the way `bob agents drop --log` does.
const { MACHINES, RELATIONS, agentNote, helpers: h, makeWaitsEnv, writeConfig } = require("./agent-waits-harness.cjs");
const assert = require("node:assert/strict");
const { mock, test } = require("node:test");
const { EditorState } = require("@codemirror/state");
const { foldEffect, notices, setFolds } = require("./task-todos-harness.cjs");
const { makeDom } = require("./agent-card-dom.cjs");

const K1 = "agents/2026/k1.md";
const LINK = "[[agents/2026/k1|🤖 k1]]";
const TASK = `- [/] #task Fix it ${LINK} ^one`;
const RECIPE = "\t```sase @apollo\n\t#plan Go\n\t```";
const OTHER = "- [ ] #task Other ^two";
const NOTE = [TASK, RECIPE, OTHER, ""].join("\n");
const HEADER = "\t- 🤖 **AGENT LOG**";
const ENTRY = "\t\t- *2026-12-15 09:00* — ✕ Failed · [[agents/2026/k1|k1]] · Tests failed";
const LOGGED = { logged_at: '"2026-12-15T08:30:00+00:00"', logged_state: "failed" };
const RUN = { task: '"[[work#^one]]"', launched_at: '"2026-12-15T07:00:00+00:00"', dispatch_host: "apollo" };
// The keys of a run that never started.
const UNSTARTED = { task: RUN.task, dispatch_host: "apollo" };

const facts = (state, extra = {}) => h.agentFactsWithMachine(h.agentCardFactsFromFrontmatter({
  agent: "k1", run: "r1", state, state_since: "2026-12-15T08:00:00+00:00", origin: "dispatch", evidence: 1,
  launched_at: "2026-12-15T07:00:00+00:00", dispatch_host: "apollo", ...extra,
}), MACHINES);
const cardOf = (state, extra, context = {}) => h.agentCardModel(facts(state, extra), {
  stem: "k1", lineText: TASK, now: new Date("2026-12-15T09:00:00Z"), cardActionsEnabled: true, runLog: true, folder: "agents", ...context,
});
const key = (card) => (card.actions.find(({ id }) => id === "drop") || { label: "" }).label;

// --- The table of the plan ------------------------------------------------------

test("each kind of run gets its own `d`, and today's one while the switch is off", () => {
  const never = { launched_at: null };
  for (const [state, extra, on, off] of [
    ["review", {}, "Log run", "Drop"], ["review_thin", {}, "Log run", "Drop"], ["declined", {}, "Log run", "Drop"],
    ["failed", {}, "Log run", "Drop"], ["failed", never, "Log run", "Drop"],
    ["needs_you", {}, "Stop and log", "Drop"], ["needs_you", never, "Drop", "Drop"],
    ["unknown", {}, "Stop and log", ""], ["unknown", never, "", ""],
    ["dropped", {}, "Log run", ""], ["dropped", never, "", ""],
    ["dropped", { ...never, host_outcome: "completed" }, "Log run", ""],
    ["queued", never, "Drop", "Drop"], ["held", never, "Drop", "Drop"],
    ["claimed", {}, "", ""], ["running", {}, "", ""], ["accepted", {}, "", ""],
    // Its change request starts the next run, so it is no dead end.
    ["review", { change_request: "0a1b" }, "Drop", "Drop"],
    // Bound by hand: no run of the dispatcher.
    ["review", { origin: "bind" }, "", ""],
  ]) {
    const label = `${state} ${JSON.stringify(extra)}`;
    assert.equal(key(cardOf(state, extra)), on, label);
    assert.equal(key(cardOf(state, extra, { runLog: false })), off, label);
  }
});

test("with the switch off a card is what it was", () => {
  for (const state of ["review", "failed", "needs_you", "queued", "dropped", "running", "accepted"]) {
    const { runLog: _none, ...plain } = { runLog: undefined, stem: "k1", lineText: TASK, now: new Date("2026-12-15T09:00:00Z"), cardActionsEnabled: true };
    assert.deepEqual(cardOf(state, {}, { runLog: false }), h.agentCardModel(facts(state), plain), state);
    const card = cardOf(state, {}, { runLog: false });
    assert.deepEqual([card.logKind, card.logNote, card.logQuestion], ["", "", null]);
  }
});

test("a closed task files nothing", () => {
  for (const state of ["review", "failed", "needs_you", "dropped"]) {
    for (const context of [{ lineText: TASK.replace("[/]", "[x]") }, { lineText: TASK.replace("[/]", "[-]") }, { canceled: true }]) {
      assert.equal(key(cardOf(state, {}, context)), "", `${state} ${JSON.stringify(context)}`);
    }
  }
});

test("the card says what else stops, and asks with the run and its machine", () => {
  assert.equal(cardOf("failed").logNote, "Log run also stops anything still running on apollo");
  assert.equal(cardOf("dropped").logNote, "Log run also stops anything still running on apollo");
  assert.deepEqual([cardOf("review").logNote, cardOf("needs_you").logNote], ["", ""]);
  assert.match(cardOf("failed").hint, /d log run/i);
  assert.deepEqual(cardOf("needs_you").logQuestion, {
    title: "Stop k1 on apollo and log it?", detail: "It waits for your answer. Its agents stop, and its open bead is canceled.",
  });
  assert.match(cardOf("unknown").logQuestion.detail, /^It may still be working\./);
  assert.equal(cardOf("review").logQuestion, null);
});

test("the card of a logged run shows its real result and when it was logged", () => {
  const card = (extra, state = "dropped", context) => cardOf(state, { logged_at: "2026-12-15T08:30:00+00:00", ...extra }, { lineText: HEADER, ...context });
  for (const [extra, result] of [
    [{ logged_state: "failed" }, "✕ Failed"], [{ logged_state: "declined" }, "⊘ Declined"],
    [{ logged_state: "review" }, "✓ Done"], [{ logged_state: "review_thin", outcome: "partial" }, "◐ Partial"],
    [{ logged_state: "needs_you" }, "⊘ Stopped"], [{ logged_state: "unknown" }, "⊘ Stopped"],
    [{ logged_state: "dropped", host_outcome: "failed" }, "✕ Failed"], [{ logged_state: "dropped", outcome: "done" }, "✓ Done"],
  ]) {
    const { pill, status, actions } = card(extra);
    assert.equal(pill.text, result, JSON.stringify(extra));
    assert.equal(pill.state, "logged");
    assert.match(status, /^Logged .*\d\d:\d\d · ◌ stopping on apollo/);
    assert.deepEqual(actions.map(({ id }) => id), ["open-note", "close"]);
  }
  const settled = card({ logged_state: "failed", log_settled_at: "2026-12-15T08:31:00+00:00", reason: "Tests failed" });
  assert.match(settled.status, /^Logged [^◌]* · Tests failed$/);
  // Until its machine has settled it, the note keeps the old state.
  assert.deepEqual(card({ logged_state: "needs_you" }, "needs_you").actions.map(({ id }) => id), ["open-note", "close"]);
  assert.equal(card({ logged_state: "failed" }, "failed", { runLog: false }).pill.text, "✕ Failed", "whatever the switch says");
  // Bob was cut short before it took the link off the task: the key finishes it.
  assert.equal(key(card({ logged_state: "failed" }, "failed", { lineText: TASK })), "Log run");
  assert.equal(key(card({ logged_state: "failed" }, "failed", { lineText: TASK, filed: true })), "");
});

// --- Bob ------------------------------------------------------------------------

test("the command, and every reply of bob in words", () => {
  assert.deepEqual(h.agentRunLogArgs("k1", "failed", false), ["agents", "drop", "-a", "k1", "--log", "--expect-state", "failed", "-f", "json"]);
  assert.deepEqual(h.agentRunLogArgs("k1", "review", true), ["agents", "drop", "-a", "k1", "--log", "--keep-recipe", "--expect-state", "review", "-f", "json"]);
  assert.equal(h.agentRunLogArgs("../k1", "failed", false), null);
  assert.equal(h.agentRunLogArgs("k1", "", false), null);

  const decode = (body, stderr = "", code = 0) => h.agentRunLogDecode(typeof body === "string" ? body : JSON.stringify(body), stderr, code);
  assert.equal(decode({ ok: true, log: { entry: "added" } }).ok, true);
  assert.equal(decode({ ok: true, state: "dropped" }).code, "unsupported", "a bob that dropped without logging");
  assert.equal(decode("", "error: unexpected argument '--log' found", 2).code, "unsupported");
  assert.equal(decode("", "thread panicked", 101).code, "bad-json");
  const refused = (code, message = "") => h.agentRunLogNotice(decode({ ok: false, error: { code, message } }, "", 1));
  assert.equal(refused("run_log_off"), "Not logged. The Agent Log is off in Bob's config.");
  assert.equal(refused("task_closed"), "Not logged. This task is closed.");
  assert.equal(refused("something_new", "The moon is full."), "Not logged. The moon is full.");
  assert.equal(refused("constructor"), "Not logged. Bob could not log this run.");
  assert.equal(h.agentRunLogNotice({ ok: false, code: "timeout" }), "Not logged. Bob took too long. Check the task, then try again.");

  const said = (log, keptForTag = false) => h.agentRunLogNotice({ ok: true, report: { log }, keptForTag });
  const added = { entry: "added", recipe: "saved", task_recipe: "removed" };
  assert.equal(said(added), "Logged. The recipe moved to the Agent Log.");
  assert.equal(said({ ...added, task_recipe: "kept" }), "Logged. Your new recipe is unchanged.");
  assert.equal(said({ ...added, task_recipe: "kept" }, true), "Logged. The next run keeps this recipe.");
  assert.equal(said({ ...added, recipe: "copied", task_recipe: "kept" }), "Logged. The recipe also stays on the task.");
  assert.equal(said({ ...added, recipe: "none", task_recipe: "kept" }), "Logged. Your new recipe is unchanged.");
  assert.equal(said({ ...added, recipe: "none", task_recipe: "none" }), "Logged.");
  assert.equal(said({ ...added, recipe: "not_saved", task_recipe: "none" }), "Logged without its recipe, which Bob had not saved.");
  assert.equal(said({ entry: "deleted" }), "This run was logged before, and its entry stays deleted.");
  assert.equal(said({ ...added, may_be_running: true, owner: "apollo" }), "Logged. The recipe moved to the Agent Log. apollo stops what is left of it.");
});

test("a switch of the shared config is on only when it says true", () => {
  const read = (config) => h.agentConfigSwitch("agents.run_log", {
    configPath: `/config/${JSON.stringify(config)}.yml`, parseYaml: () => config,
    fsModule: { statSync: () => ({ mtimeMs: 1, ctimeMs: 1, ino: 1, size: 1 }), readFileSync: () => "x" },
  });
  assert.deepEqual([{ agents: { run_log: true } }, { agents: { run_log: "true" } }, { agents: { run_log: false } }, { agents: {} }, {}, null].map(read),
    [true, false, false, false, false, false]);
  assert.equal(h.agentConfigSwitch("agents.run_log", { fsModule: null }), false);
});

// --- The card over a vault --------------------------------------------------------

// `panes` are the open editors of the task's note, each with its own text.
async function logEnv(state, { extra = RUN, note = NOTE, runLog = true, bob = {}, panes = [note], lineText } = {}) {
  notices.length = 0;
  setFolds([]);
  const env = await makeWaitsEnv({ "work.md": note, [K1]: agentNote(state, extra) });
  writeConfig(JSON.stringify({ relations: RELATIONS, agents: { run_log: runLog }, agent_card: { actions: true } }));
  const { plugin, vault } = env;
  const { app } = plugin;
  const events = [];
  const dom = Object.assign(makeDom(), { defaultView: { setTimeout: (run) => run() } });
  app.document = dom;
  plugin.apiStatsBobPath = () => ({ path: "/opt/bob", source: "config" });
  app.vault.read = async (file) => vault.texts.get(file.path);
  const views = panes.map((text) => {
    const cm = {
      state: EditorState.create({ doc: text }),
      folded: [],
      dispatch(spec) {
        const transaction = cm.state.update(spec);
        cm.state = transaction.state;
        for (const effect of transaction.effects) if (effect.is(foldEffect)) cm.folded.push(effect.value);
      },
    };
    const view = {
      file: vault.files.get("work.md"), cm, editor: { cm, getValue: () => cm.state.doc.toString() },
      getMode: () => "source", getViewData: () => cm.state.doc.toString(),
      caret(needle) { cm.dispatch({ selection: { anchor: cm.state.doc.toString().indexOf(needle) } }); return view; },
      caretLine: () => cm.state.doc.lineAt(cm.state.selection.main.head).text,
      // Only what differs is replaced, so a cursor elsewhere stays.
      load(next) {
        const old = view.getViewData();
        let from = 0;
        let kept = 0;
        while (from < Math.min(old.length, next.length) && old[from] === next[from]) from += 1;
        while (kept < Math.min(old.length, next.length) - from && old.at(-1 - kept) === next.at(-1 - kept)) kept += 1;
        cm.dispatch({ changes: { from, to: old.length - kept, insert: next.slice(from, next.length - kept) } });
      },
      // As Obsidian does it: every editor of the file follows the save.
      async save() {
        events.push("save");
        if (bob.save === "fails") throw new Error("EACCES");
        if (bob.save === "lost") return;
        vault.write("work.md", view.getViewData());
        for (const other of views) if (other !== view && other.getViewData() !== view.getViewData()) other.load(view.getViewData());
      },
    };
    return view;
  });
  app.workspace.getLeavesOfType = () => views.map((view) => ({ view }));
  plugin.agentCardSpawnJson = async (args, decode, options) => {
    events.push(args.join(" "));
    // An app that was not started from a shell has no bob on its PATH.
    if (args.includes("--log")) assert.equal(options.resolveBobPath().path, "/opt/bob");
    if (bob.gate) await bob.gate;
    if (bob.reply) return typeof bob.reply === "function" ? bob.reply(decode) : bob.reply;
    const keep = args.includes("--keep-recipe");
    const before = vault.texts.get("work.md");
    const log = [HEADER, ENTRY, "\t\t\t- **Run:** Plan · 41m"].join("\n");
    let next = before.replace(` ${LINK}`, "");
    if (!keep) next = next.replace(`\n${RECIPE}`, "");
    next = next.replace(/( \^one(?:\n\t(?!- 🤖).*)*)/, `$1\n${log}`);
    vault.save("work.md", next);
    vault.save(K1, agentNote(state, { ...extra, ...LOGGED, logged_state: state }));
    if (!bob.stale) for (const view of views) view.load(next);
    return decode(JSON.stringify({ ok: true, changed: true, log: {
      entry: "added", recipe: "saved", task_recipe: keep ? "kept" : "removed", may_be_running: false,
    } }), "", 0);
  };
  const open = () => {
    const card = plugin.openAgentCard({ pathPart: K1.slice(0, -3), stem: "k1", sourcePath: "work.md", lineText: lineText || note.split("\n")[0] });
    const press = async (name, init = {}) => {
      const event = { key: name, target: dom.activeElement || card.cardEl, preventDefault() {}, stopPropagation() {}, ...init };
      for (const run of [...card.contentEl.listeners.get("keydown")]) run(event);
      await env.settle();
    };
    return Object.assign(card, { press });
  };
  const verbs = () => events.filter((event) => event.startsWith("agents"));
  return { ...env, events, views, verbs, open, dom, disk: () => vault.texts.get("work.md") };
}

test("`d` saves the editor, files the run once, and shows where it went", async () => {
  const env = await logEnv("failed");
  const [view] = env.views;
  view.caret("Fix it");
  // Typed a moment ago, and not on disk yet.
  view.load(NOTE.replace("#plan Go", "#plan Go further"));
  view.caret("Fix it");
  const card = env.open();
  assert.equal(card.cardEl.querySelector(".bob-agent-card-log-note").textContent, "Log run also stops anything still running on apollo");
  const button = card.cardEl.querySelector('[aria-keyshortcuts="D"]');
  assert.equal(button.textContent, "dLog run");
  assert.equal(button.getAttribute("aria-describedby"), "bob-agent-card-log-note");
  await card.press("d");
  assert.deepEqual(env.events, ["save", "agents drop -a k1 --log --expect-state failed -f json"]);
  assert.deepEqual(notices, ["Logged. The recipe moved to the Agent Log."]);
  assert.ok(env.disk().startsWith("- [/] #task Fix it ^one\n"), env.disk());
  // The log is folded under its header, and the cursor is still on the task.
  assert.equal(view.cm.folded.length, 1);
  assert.equal(view.cm.state.doc.lineAt(view.cm.folded[0].from).text, HEADER);
  assert.match(view.caretLine(), /Fix it/);
  // The card stays, as the card of a logged run.
  assert.equal(card.model.pill.state, "logged");
  assert.deepEqual(card.model.actions.map(({ id }) => id), ["open-note", "close"]);
  await card.press("d");
  assert.equal(env.verbs().length, 1);
});

test("two panes on one note are saved and tidied, and a log that was open stays open", async () => {
  const note = [TASK, RECIPE, HEADER, "\t\t- *2026-12-14 09:00* — ✓ Done · [[agents/2026/k0|k0]]", OTHER, ""].join("\n");
  const env = await logEnv("review", { note, panes: [note, note] });
  const [first, second] = env.views;
  const header = second.cm.state.doc.line(5);
  assert.equal(header.text, HEADER);
  first.caret("Other");
  second.caret("#plan Go");
  await env.open().press("d");
  assert.deepEqual(env.events.slice(0, 2), ["save", "save"]);
  assert.deepEqual([first.cm.folded.length, second.cm.folded.length], [0, 0], "both logs were open");
  assert.match(first.caretLine(), /Other/, "a cursor elsewhere stays there");
  assert.match(second.caretLine(), /Fix it/, "its line is gone, so the task has it");
  assert.equal(first.getViewData(), env.disk());
  assert.equal(second.getViewData(), env.disk());
});

test("an editor that can't be saved stops everything", async () => {
  for (const save of ["fails", "lost"]) {
    const env = await logEnv("failed", { bob: { save } });
    env.views[0].load(NOTE.replace("Other", "Another"));
    const card = env.open();
    await card.press("d");
    assert.deepEqual(env.verbs(), [], save);
    assert.deepEqual(notices, ["Not logged. Obsidian could not save the task's note."]);
    assert.equal(env.disk(), NOTE);
    assert.equal(key(card.model), "Log run", "and the key is still there");
    assert.equal(card.agentCardActionPending, false);
  }
});

test("a bob that refuses, takes too long or is too old leaves the card as it was", async () => {
  for (const [reply, notice] of [
    [(decode) => decode(JSON.stringify({ ok: false, error: { code: "state_conflict", message: "x" } }), "", 1), "Not logged. This run changed. Reopen the card and try again."],
    [{ ok: false, code: "timeout", message: "" }, "Not logged. Bob took too long. Check the task, then try again."],
    [(decode) => decode("", "error: unexpected argument '--log' found", 2), "Not logged. Update bob to log runs."],
    [{ ok: false, code: "bob-not-found", message: "" }, "Not logged. Bob isn't available on this device."],
    [() => { throw new Error("no"); }, "Not logged. Bob could not log this run."],
  ]) {
    const env = await logEnv("review", { bob: { reply } });
    const card = env.open();
    await card.press("d");
    assert.deepEqual(notices, [notice]);
    assert.equal(env.disk(), NOTE);
    assert.deepEqual([key(card.model), card.agentCardActionPending, card.closed], ["Log run", false, false]);
    await card.press("d");
    assert.equal(env.verbs().length, 2, "it can be tried again");
  }
});

test("a second key while bob works does nothing", async () => {
  let release;
  const env = await logEnv("failed", { bob: { gate: new Promise((resolve) => { release = resolve; }) } });
  const card = env.open();
  await card.press("d");
  await card.press("d");
  await card.press("Enter");
  release();
  await env.settle();
  assert.equal(env.verbs().length, 1);
});

test("a run that may still work is stopped only after one question", async () => {
  for (const state of ["needs_you", "unknown"]) {
    const env = await logEnv(state);
    const card = env.open();
    const actions = () => card.cardEl.querySelector(".bob-agent-card-actions").hasAttribute("hidden");
    const question = () => card.cardEl.querySelector(".bob-agent-run-log-question");
    await card.press("d");
    assert.deepEqual([env.events, actions()], [[], true]);
    assert.equal(question().getAttribute("role"), "group");
    assert.equal(question().getAttribute("aria-labelledby"), "bob-agent-run-log-title");
    assert.equal(card.cardEl.querySelector(".bob-agent-run-log-title").textContent, "Stop k1 on apollo and log it?");
    const [confirm, back] = question().querySelectorAll("button");
    assert.deepEqual([confirm.textContent, back.textContent], ["↵Stop and log", "escBack"]);
    assert.deepEqual([confirm.getAttribute("aria-keyshortcuts"), back.getAttribute("aria-keyshortcuts")], ["Enter", "Escape"]);
    assert.equal(confirm.getAttribute("aria-describedby"), "bob-agent-run-log-detail");
    assert.equal(env.dom.activeElement, confirm);
    assert.equal(card.cardEl.querySelector(".bob-agent-card-hint").textContent, "↵ stop and log · esc back");

    // Neither a second `d` nor any other key of the card answers.
    for (const name of ["d", "o", "h", "r"]) await card.press(name);
    await card.press("Enter", { repeat: true });
    assert.deepEqual([env.events, card.closed, Boolean(question())], [[], false, true]);

    card.agentCardBackOut();
    assert.deepEqual([question(), actions(), card.closed], [null, false, false], "Esc is one layer");
    assert.equal(card.cardEl.querySelector(".bob-agent-card-hint").textContent, card.model.hint);
    await card.press("d");
    env.dom.activeElement = question().querySelectorAll("button")[1];
    await card.press("Enter");
    assert.deepEqual([question(), env.events], [null, []], "Enter on Back goes back");

    await card.press("d");
    await card.press("Enter");
    assert.deepEqual(env.verbs(), [`agents drop -a k1 --log --expect-state ${state} -f json`]);
    assert.equal(card.model.pill.text, "⊘ Stopped");
  }
});

test("a run that never started is dropped as today, and so is every run with the switch off", async () => {
  for (const [state, options] of [
    ["queued", { extra: UNSTARTED }], ["held", { extra: UNSTARTED }], ["needs_you", { extra: UNSTARTED }],
    ["failed", { runLog: false }], ["needs_you", { runLog: false }],
  ]) {
    const env = await logEnv(state, { ...options, bob: { reply: { ok: true, report: { ok: true, changed: true } } } });
    const card = env.open();
    await card.press("d");
    assert.deepEqual(env.events, [`agents drop -a k1 --expect-state ${state} -f json`], state);
    assert.deepEqual(notices, ["Dropped."]);
  }
});

test("a task that is tagged again keeps its recipe", async () => {
  const note = NOTE.replace("Fix it", "Fix it #agent");
  const env = await logEnv("failed", { note });
  await env.open().press("d");
  assert.deepEqual(env.verbs(), ["agents drop -a k1 --log --keep-recipe --expect-state failed -f json"]);
  assert.deepEqual(notices, ["Logged. The next run keeps this recipe."]);
  assert.ok(env.disk().includes("#plan Go"));
});

test("a task without its note, or a run of another card, files nothing", async () => {
  const env = await logEnv("failed", { extra: { ...RUN, task: '"[[gone#^one]]"' } });
  await env.open().press("d");
  assert.deepEqual([env.verbs(), notices], [[], ["Not logged. Its task can't be found."]]);
});

// --- api.taskAgents -----------------------------------------------------------------

test("Run again files each run through the API, and hears why not", async () => {
  const env = await logEnv("failed");
  const api = env.plugin.taskAgentsApi();
  const [entry] = api.forTask({ path: "work.md", text: TASK });
  assert.deepEqual([entry.logs, entry.canRunAgain], [true, true]);
  const reply = api.log(entry, { path: "work.md", text: TASK });
  await env.settle();
  assert.deepEqual(await reply, { ok: true, shown: true, message: "" });
  assert.deepEqual(env.verbs(), ["agents drop -a k1 --log --keep-recipe --expect-state failed -f json"]);
  assert.deepEqual(notices, [], "the Task Card speaks for both");
  assert.deepEqual(await api.log(entry, { path: "work.md", text: env.disk().split("\n")[0] }), {
    ok: false, shown: false, message: "This run changed. Reopen the card and try again",
  }, "it is filed already");

  // The editor never hears of the write.
  const slow = await logEnv("failed", { bob: { stale: true } });
  const late = slow.plugin.taskAgentsApi().log(entry, { path: "work.md", text: TASK });
  for (let turn = 0; turn < 12; turn += 1) {
    await slow.settle();
    mock.timers.tick(500);
  }
  const realNow = Date.now;
  Date.now = () => realNow() + 10000;
  try {
    await slow.settle();
    assert.deepEqual(await late, { ok: true, shown: false, message: "" });
  } finally {
    Date.now = realNow;
  }

  const off = await logEnv("failed", { runLog: false });
  const [plain] = off.plugin.taskAgentsApi().forTask({ path: "work.md", text: TASK });
  assert.equal(plain.logs, false);
  assert.deepEqual(await off.plugin.taskAgentsApi().log(plain, { path: "work.md", text: TASK }), {
    ok: false, shown: false, message: "The Agent Log is off in Bob's config",
  });
  assert.deepEqual(off.events, []);

  const asks = await logEnv("needs_you");
  const [open] = asks.plugin.taskAgentsApi().forTask({ path: "work.md", text: TASK });
  assert.deepEqual([open.logs, open.canRunAgain], [false, false], "a run that has to be stopped first is the card's");
  assert.equal((await asks.plugin.taskAgentsApi().log(open, { path: "work.md", text: TASK })).ok, false);
  assert.deepEqual(asks.events, []);
  assert.equal((await asks.plugin.taskAgentsApi().log(null)).ok, false);
});

test("a tag waits for a logged run until its machine has stopped it", async () => {
  const note = [
    "- [ ] #task Fix it #agent ^one", RECIPE, HEADER, ENTRY,
    "\t\t- *2026-12-14 09:00* — ✓ Done · [[agents/2026/k0|k0]]", OTHER.replace(" ^", " #agent ^"), "",
  ].join("\n");
  const env = await makeWaitsEnv({
    "work.md": note, [K1]: agentNote("failed", { ...RUN, ...LOGGED }),
    "agents/2026/k0.md": agentNote("dropped", { ...RUN, ...LOGGED, log_settled_at: '"2026-12-14T09:01:00+00:00"' }),
  });
  const api = env.plugin.taskAgentsApi();
  const stopping = (line, contents = note) => api.stopping({ path: "work.md", contents, line });
  assert.deepEqual(stopping(0), [{ name: "k1", machine: "apollo" }]);
  assert.deepEqual(stopping(8), [], "another task's log is not its own");
  assert.deepEqual([api.stopping(), api.stopping({ path: "work.md", contents: OTHER, line: 0 })], [[], []]);

  env.plugin.setupAgentRunLog();
  const pane = env.pane("work.md");
  assert.deepEqual(pane.todays().map((text) => text.split("\n")[0]), ["Waits for k1 to stop on apollo", ""]);
  const page = env.page("work.md").render();
  const tags = () => page.root.querySelectorAll("a.tag").filter((tag) => tag.textContent === "#agent").map((tag) => tag.getAttribute("title"));
  assert.match(tags()[0], /\nWaits for k1 to stop on apollo\n/);
  assert.doesNotMatch(tags()[1], /to stop/);

  env.repaints();
  env.vault.save(K1, agentNote("dropped", { ...RUN, ...LOGGED, log_settled_at: '"2026-12-15T08:31:00+00:00"' }));
  await env.settle();
  assert.ok(env.repaints().capsules >= 1, "the capsule hears of it");
  assert.deepEqual(stopping(0), []);
  assert.doesNotMatch(tags()[0], /to stop/);
});
