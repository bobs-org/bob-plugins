// The Task Card's Agent stage in the real modal: instant paint, choices, the
// checks behind them, queued Enter, one write per press, and the way out.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { EditorState } = require("@codemirror/state");
const modalHarness = require("./modal-harness.cjs");
const { click } = modalHarness;
const { BLOCKED, capacityReport, machine: capacityMachine } = require("./machine-capacity-fixture.cjs");
const {
  ARMED, MACHINES, PLAIN, agentNote, deferred, fence, find, helpers, ledger, linked, notices, openAgent, openCard, refuse, row, screen, settle, text,
} = require("./task-card-agent-harness.cjs");

const LAUNCHED = ARMED + fence("#plan");
const button = (stage, id) => find(stage.picker.contentEl, "bob-task-card-agent-action")
  .concat(find(stage.picker.contentEl, "bob-task-card-agent-option"))
  .find((el) => el.getAttribute("data-bob-agent") === id);
const press = async (stage, ...keys) => {
  for (const key of keys) stage.key(key);
  await settle();
};

test("a paints everything from memory, before any process starts", async () => {
  const stage = openCard();
  const starts = [];
  const run = stage.picker.taskCardAgentPreviewRunner;
  stage.picker.taskCardAgentPreviewRunner = (...args) => {
    starts.push(screen(stage));
    return run(...args);
  };
  stage.key("a");
  assert.deepEqual(starts, []);
  const first = screen(stage);
  assert.equal(first.selected, "❯ 2 Plan Plan first, then build");
  assert.deepEqual(first.options, ["b Beautiful", "g Grill", "m Model default", "@ Machine default @athena"]);
  assert.equal(first.writes, "#agent #plan");
  assert.equal(first.state, "◌ Checking…");
  assert.deepEqual(first.footer, ["⏎ Launch", "e Edit in note", "Esc Back"]);
  await settle();
  assert.equal(starts.length, 1);
  const ready = screen(stage);
  assert.equal(ready.destination, "🔒 Bob CLI · private · large · estimate");
  assert.equal(ready.state, "✓ Ready");
  assert.deepEqual([ready.rows, ready.selected], [first.rows, first.selected]);
  assert.deepEqual(stage.writes, []);
});

test("digits and arrows only select, and Enter launches in one write", async () => {
  const stage = await openAgent();
  await press(stage, "1");
  assert.equal(screen(stage).writes, "#agent No recipe");
  await press(stage, "ArrowUp");
  assert.match(screen(stage).selected, /^❯ 4 Fix/);
  await press(stage, "ArrowDown", "ArrowDown", "9", "d");
  assert.match(screen(stage).selected, /^❯ 2 Plan/);
  await press(stage, "g", "b", "m", "@", "@");
  assert.equal(screen(stage).writes, "#agent @apollo %m:opus #beau #grill #plan");
  assert.deepEqual(screen(stage).options, ["b Beautiful ✓", "g Grill ✓", "m Model opus", "@ Machine @apollo"]);
  assert.deepEqual(stage.writes, []);
  assert.equal(stage.previews(), 1, "choices reuse the first preview");
  await press(stage, "Enter");
  assert.deepEqual(stage.writes, [ARMED + fence("%m:opus #beau #grill #plan", "apollo")]);
  assert.equal(notices.at(-1), "Armed for @apollo · Plan · Beautiful · Grill · opus");
  assert.equal(stage.picker.pickerOpen, false);
  assert.equal(stage.listeners.length + stage.emitters.vault.length + stage.emitters.metadata.length, 0);
});

test("Do on a plain task writes only the tag, and toggling back restores the draft", async () => {
  const stage = await openAgent();
  await press(stage, "b", "b", "m", "m", "@", "@", "@");
  assert.equal(screen(stage).writes, "#agent #plan");
  await press(stage, "1", "Enter");
  assert.deepEqual(stage.writes, [ARMED]);
  assert.equal(notices.at(-1), "Armed for @athena · Do");
});

test("clicks do what the keys do, and a dimmed Launch explains itself", async () => {
  const stage = await openAgent({ preview: { modes: { plan: refuse("blocked", "Task is blocked · unblock it") } } });
  assert.equal(screen(stage).state, "⚠ Blocked");
  assert.equal(screen(stage).message, "Task is blocked · unblock it");
  assert.deepEqual(screen(stage).footer, ["⏎ Launch (off)", "e Edit in note", "r Retry", "Esc Back"]);
  await press(stage, "Enter");
  assert.equal(notices.at(-1), "Task is blocked · unblock it");
  assert.deepEqual(stage.writes, []);
  click(find(stage.picker.contentEl, "bob-task-card-agent-row")[0]);
  click(button(stage, "extra-b"));
  await settle();
  assert.equal(screen(stage).writes, "#agent #beau");
  assert.equal(screen(stage).state, "✓ Ready", "only the Plan row is refused");
  click(button(stage, "launch"));
  await settle();
  assert.deepEqual(stage.writes, [ARMED + fence("#beau")]);
});

test("Enter during the checks launches once they pass", async () => {
  for (const wait of ["preview", "macros"]) {
    const reply = deferred();
    const stage = await openAgent(wait === "preview"
      ? { preview: (report) => reply.promise.then(() => report) }
      : { check: () => reply.promise });
    assert.equal(screen(stage).state, "◌ Checking…");
    await press(stage, "Enter", "Enter", "Enter");
    assert.equal(screen(stage).message, "Launches when the check passes · Esc cancels");
    assert.deepEqual(screen(stage).footer, ["⏎ Launch (off)", "e Edit in note", "Esc Cancel launch"]);
    assert.deepEqual(stage.writes, []);
    reply.resolve({ state: "ok", issues: [] });
    await settle();
    assert.deepEqual(stage.writes, [LAUNCHED], wait);
    assert.equal(notices.length, 1);
    assert.equal(stage.picker.pickerOpen, false);
  }
});

test("a queued launch dies with anything that changes what it was for", async () => {
  const cancels = {
    escape: (stage) => stage.key("Escape"),
    q: (stage) => stage.key("q"),
    "Ctrl+[": (stage) => stage.key("[", { ctrlKey: true }),
    Backspace: (stage) => stage.key("Backspace"),
    "Back button": (stage) => click(stage.picker.taskCardBackButtonEl),
    choice: (stage) => stage.key("b"),
    "same choice": (stage) => stage.key("2"),
    machine: (stage) => stage.key("@"),
    retry: (stage) => stage.key("r"),
    "note change": (stage) => stage.drift(PLAIN + "\nmore"),
    "task change": (stage) => stage.drift(PLAIN.replace("Fix", "Repair")),
    "task gone": (stage) => stage.drift("- [ ] #task Other"),
    close: (stage) => stage.picker.close(),
    unload: (stage) => { stage.plugin.taskCardPluginUnloading = true; },
  };
  for (const [name, cancel] of Object.entries(cancels)) {
    const reply = deferred();
    const stage = await openAgent({ preview: (report) => reply.promise.then(() => report) });
    await press(stage, "Enter");
    assert.ok(stage.picker.taskCardAgent.queued, name);
    cancel(stage);
    await settle();
    reply.resolve();
    await settle();
    assert.deepEqual(stage.writes, [], name);
    if (["escape", "q", "Ctrl+[", "Backspace", "Back button"].includes(name)) {
      assert.equal(stage.picker.stage, "task-card-agent", `${name} takes one layer`);
      assert.equal(screen(stage).state, "✓ Ready");
      assert.equal(screen(stage).message, "");
    }
  }
  const edit = deferred();
  const stage = await openAgent({ preview: (report) => edit.promise.then(() => report) });
  await press(stage, "Enter");
  await press(stage, "e");
  edit.resolve();
  await settle();
  assert.deepEqual(stage.writes, [PLAIN + fence("#plan")], "Edit wins, and nothing arms");
});

test("a queued launch that turns out to be refused writes nothing and says why", async () => {
  const cases = [
    [{ preview: (report) => ({ ...report, modes: { ...report.modes, plan: refuse("blocked", "Task is blocked") } }) },
      "Task is blocked"],
    [{ preview: () => Promise.reject({ killed: true }) }, "Checking this task took too long. Press r to try again"],
    [{ preview: () => "not json" }, "Could not check this task. Press r to try again"],
    [{ preview: (report) => ({ ...report, modes: { ...report.modes, plan: row({ visibility: "unknown" }) } }) },
      "Can't tell if the project is public or private"],
    [{ check: () => ({ state: "ok", issues: [{ from: 0, to: 5, code: "unknown_macro", severity: "warning", message: "?" }] }) },
      "SASE doesn't know #plan"],
    [{ check: () => ({ state: "ok", issues: [{ from: 0, to: 5, code: "bad", severity: "error", message: "Broken call" }] }) },
      "Broken call"],
  ];
  for (const [options, message] of cases) {
    const stage = await openAgent({ ...options, wait: false });
    stage.key("Enter");
    await settle();
    assert.deepEqual(stage.writes, [], message);
    assert.equal(notices.at(-1), message);
    assert.equal(screen(stage).message, message);
    assert.equal(stage.picker.stage, "task-card-agent");
    assert.ok(screen(stage).footer.includes("r Retry"));
  }
});

test("r checks again after a failure", async () => {
  const stage = await openAgent({ preview: (report, call) => (call === 1 ? "not json" : report) });
  assert.equal(screen(stage).state, "✕ Not checked");
  await press(stage, "r");
  assert.equal(screen(stage).state, "✓ Ready");
  await press(stage, "Enter");
  assert.deepEqual(stage.writes, [LAUNCHED]);
});

test("the note is saved first, never with the draft, and a stale read is retried once", async () => {
  const saved = PLAIN + fence("#grill #plan");
  const unsaved = await openAgent({ contents: saved, disk: PLAIN });
  assert.deepEqual(unsaved.log.filter((entry) => entry === "save"), ["save"]);
  assert.equal(unsaved.disk.text, saved);
  assert.equal(unsaved.previews(), 1);
  assert.equal(screen(unsaved).state, "✓ Ready");

  const old = (report) => ({ ...report, sase_block: { ...report.sase_block, digest: "sha256:old" } });
  const late = await openAgent({ contents: saved, preview: (report, call) => (call === 1 ? old(report) : report) });
  await settle();
  assert.equal(late.previews(), 2);
  assert.equal(screen(late).state, "✓ Ready");
  const stuck = await openAgent({ contents: saved, preview: old });
  await settle();
  assert.equal(stuck.previews(), 2);
  assert.match(screen(stuck).message, /older copy.*Press r/);
  const locked = await openAgent({ contents: saved, disk: PLAIN, save: async () => {} });
  await settle();
  assert.equal(locked.previews(), 0);
  assert.match(screen(locked).message, /Could not save this note/);
});

test("a reply that comes too late changes nothing", async () => {
  const first = deferred();
  const stage = await openAgent({ preview: (report, call) => (call === 1 ? first.promise.then(() => report) : report) });
  await press(stage, "Escape");
  assert.equal(stage.picker.stage, "task-card");
  assert.ok(stage.log.includes("abort"), "leaving stops the process");
  first.resolve();
  await settle();
  assert.equal(stage.picker.stage, "task-card");
  assert.equal(stage.picker.taskCardAgent, null);

  const macros = deferred();
  const slow = await openAgent({ check: () => macros.promise });
  await press(slow, "4");
  macros.resolve({ state: "ok", issues: [] });
  await settle();
  assert.match(screen(slow).selected, /^❯ 4 Fix/, "the selection stays where it was put");
});

test("every way back leaves one layer, and a held key does nothing", async () => {
  const stage = openCard();
  const ways = [
    () => stage.key("Escape"), () => stage.key("q"), () => stage.key("[", { ctrlKey: true }),
    () => stage.key("Backspace"), () => click(stage.picker.taskCardBackButtonEl), () => click(button(stage, "back")),
  ];
  for (const back of ways) {
    stage.key("a");
    await settle();
    for (const key of ["Escape", "q", "Backspace"]) stage.key(key, { repeat: true });
    assert.equal(stage.picker.stage, "task-card-agent");
    back();
    assert.equal(stage.picker.stage, "task-card");
    assert.equal(stage.picker.pickerOpen, true);
  }
  stage.key("a");
  await settle();
  // Obsidian's own Escape binding and a Ctrl+[ outside the content agree.
  assert.equal(stage.picker.onEscapeKey({ key: "Escape", preventDefault() {}, stopPropagation() {} }), false);
  assert.equal(stage.picker.stage, "task-card");
  stage.key("a");
  stage.key("[", { ctrlKey: true, target: stage.picker.modalEl });
  assert.equal(stage.picker.stage, "task-card");
  assert.deepEqual(stage.writes, []);
});

test("repeats, composed input and modified keys never act", async () => {
  const stage = await openAgent();
  const before = screen(stage);
  for (const [key, modifiers] of [
    ["Enter", { repeat: true }], ["b", { repeat: true }], ["e", { repeat: true }], ["Enter", { isComposing: true }],
    ["b", { keyCode: 229 }], ["Escape", { isComposing: true }], ["Enter", { ctrlKey: true }], ["b", { metaKey: true }],
    ["B", { shiftKey: true }], ["e", { altKey: true }], ["x", {}], ["z", {}],
  ]) stage.key(key, modifiers);
  await settle();
  assert.deepEqual(screen(stage), before);
  assert.deepEqual(stage.writes, []);
  // Tab reaches the buttons, and Enter there presses the button only.
  const extra = button(stage, "extra-b");
  extra.focus();
  stage.key("Enter");
  await settle();
  assert.equal(screen(stage).writes, "#agent #beau #plan");
  assert.deepEqual(stage.writes, []);
});

test("Writes shows what goes and what comes against a saved recipe", async () => {
  const contents = PLAIN + fence("+dev #research_swarm(image=true)\ncompare both", "Apollo");
  const stage = await openAgent({ contents });
  assert.equal(screen(stage).selected, "❯ 0 As written Keep the recipe's own words");
  const parts = (cls) => find(stage.picker.contentEl, cls).map((el) => [el.tagName, text(el)]);
  assert.deepEqual(parts("bob-task-card-agent-tag"), [["INS", "#agent"]]);
  assert.deepEqual(parts("bob-task-card-agent-part"), [["SPAN", "+dev #research_swarm(image=true) compare both"]]);
  await press(stage, "2", "b", "@");
  assert.deepEqual(parts("bob-task-card-agent-part"), [
    ["SPAN", "+dev"], ["DEL", "#research_swarm(image=true)"], ["INS", "#beau #plan"], ["SPAN", "compare both"],
  ]);
  assert.deepEqual(parts("bob-task-card-agent-machine"), [["SPAN", "@athena"], ["SPAN", "@apollo"]]);
  await press(stage, "0", "b", "@", "@", "2", "Enter");
  assert.deepEqual(stage.writes, [ARMED + fence("+dev #plan\ncompare both", "apollo")]);
});

// What `sase bob preview` says about a recipe that names a bead with `#for`.
const NAMED = { bead: "sase-lk", title: "Flaky under load", status: "ready", close: "when_done", line: "For sase-lk · Flaky under load · closes when done" };

test("a recipe's bead stands under the destination, in the preview's own words", async () => {
  const contents = PLAIN + fence("#for:sase-lk\n#plan");
  const waits = { agentWaits: { version: 2, forTask: () => ({
    ready: false, chip: { text: "⧗ after “Fix the parser”", amber: false },
    waits: [{ title: "Fix the parser", reason: "agent_active", state: "waiting", working: "running 12m" }],
  }) } };
  const stage = await openAgent({ contents, preview: { for: NAMED }, ledger: waits });
  assert.equal(screen(stage).for, NAMED.line);
  assert.deepEqual(find(stage.picker.contentEl, "bob-task-card-agent-check")[0].children.map((el) => el.classes[0]), [
    "bob-task-card-agent-check-line", "bob-task-card-agent-for", "bob-task-card-agent-waits", "bob-task-card-agent-message",
  ]);
  // The card never works out the ending, so any line shows as it is.
  for (const line of ["For sase-lk · Flaky under load · stays open", "For sase-lk · A · B · stays open · research only", "For sase-lk"]) {
    assert.equal(screen(await openAgent({ contents, preview: { for: { ...NAMED, close: "never", line } } })).for, line);
  }
  // A bead that no run may start on says why, and keeps its title in view.
  const refusal = refuse("for_closed", "sase-lk is already closed · reopen it, or remove #for");
  const closed = screen(await openAgent({ contents, preview: { for: NAMED, modes: { direct: refusal, plan: refusal, research: refusal } } }));
  assert.deepEqual([closed.state, closed.for, closed.message], ["⚠ Blocked", NAMED.line, "sase-lk is already closed · reopen it, or remove #for"]);
  // The request on the task has it too.
  assert.equal(screen(await openAgent({ contents: ARMED + fence("#for:sase-lk\n#plan"), preview: { for: NAMED } })).for, NAMED.line);
});

test("without a bead, a check or a sentence there is no line about one", async () => {
  for (const named of [undefined, null, "sase-lk", {}, { ...NAMED, line: null }, { ...NAMED, line: " " }]) {
    assert.equal("for" in screen(await openAgent({ preview: { for: named } })), false, JSON.stringify(named));
  }
  assert.equal("for" in screen(await openAgent({ preview: () => "not json" })), false);
  const reply = deferred();
  const stage = await openAgent({ contents: PLAIN + fence("#for:sase-lk"), preview: (report) => reply.promise.then(() => ({ ...report, for: NAMED })) });
  assert.equal("for" in screen(stage), false);
  reply.resolve();
  await settle();
  assert.equal(screen(stage).for, NAMED.line);
});

test("#for survives every choice on the stage, arguments and all", async () => {
  for (const call of ["#for:sase-lk", "#for(sase-lk, keep=true)"]) {
    const saved = `${call}\n#plan`;
    const stage = await openAgent({ contents: PLAIN + fence(saved), preview: { for: NAMED } });
    await press(stage, "3", "b", "m", "@", "@");
    await press(stage, "Enter");
    assert.deepEqual(stage.writes, [ARMED + fence(`%m:opus ${call}\n#beau #research_swarm(plan=true)`, "apollo")]);
    const back = await openAgent({ contents: PLAIN + fence(saved), preview: { for: NAMED } });
    await press(back, "1", "4", "2", "b", "b");
    await press(back, "Enter");
    assert.deepEqual(back.writes, [ARMED + fence(saved)], "back to the same bytes");
  }
});

test("a recipe with two workflows can only launch as written", async () => {
  const contents = PLAIN + "\n\t- ~~~sase\n\t  #epic #plan  \n\t  ~~~\n";
  const stage = await openAgent({ contents });
  assert.match(screen(stage).rows[0], /0 As written Two workflows/);
  for (const line of screen(stage).rows.slice(1)) assert.match(line, /⚠ Two workflows/);
  await press(stage, "3", "b", "m");
  assert.match(screen(stage).message, /Two workflows/);
  await press(stage, "ArrowDown", "ArrowUp", "Enter");
  assert.deepEqual(stage.writes, [contents.replace(PLAIN, ARMED)], "the fence keeps its odd syntax");
  assert.equal(notices.at(-1), "Armed for @athena · As written");
});

test("one editor undo takes back the tag and the recipe together", async () => {
  const below = "\n\t- [ ] keep this\n- [ ] #task Sibling ^b";
  for (const [contents, keys, after] of [
    [PLAIN + below, ["b", "Enter"], ARMED + fence("#beau #plan") + below],
    [PLAIN + fence("+dev #plan", "apollo") + below, ["3", "Enter"], ARMED + fence("+dev #research_swarm(plan=true)", "apollo") + below],
    [ARMED + fence("#plan") + below, ["x"], PLAIN + fence("#plan") + below],
    [ARMED + fence("#plan") + below, ["g", "e"], PLAIN + fence("#grill #plan") + below],
  ]) {
    const stage = await openAgent({ contents });
    const steps = [];
    stage.editor.cm = {
      state: EditorState.create({ doc: contents }),
      dispatch(spec) {
        const step = this.state.update(spec);
        steps.push(step);
        this.state = step.state;
        stage.drift(step.state.doc.toString());
      },
    };
    await press(stage, ...keys);
    assert.deepEqual(stage.writes, [], "nothing goes around the editor view");
    assert.equal(steps.length, 1, keys.join());
    assert.equal(stage.editor.getValue(), after);
    assert.equal(steps[0].changes.invert(steps[0].startState.doc).apply(steps[0].state.doc).toString(), contents);
    assert.ok(steps[0].isUserEvent("bob.agent"));
    // Obsidian may rewrite the note's first character behind the undo history.
    steps[0].changes.iterChangedRanges((from) => assert.ok(from > 0, "an unchanged first character is left alone"));
  }
});

test("e writes the draft unarmed with the caret in it, also offline", async () => {
  const fresh = await openAgent({ preview: () => new Promise(() => {}) });
  await press(fresh, "b", "e");
  assert.deepEqual(fresh.writes, [PLAIN + fence("#beau #plan")]);
  assert.deepEqual(fresh.editor.getCursor(), { line: 2, ch: 1 });
  assert.equal(fresh.picker.pickerOpen, false);
  const empty = await openAgent({ preview: () => "" });
  await press(empty, "1", "e");
  assert.deepEqual(empty.writes, [PLAIN + fence("")]);
  assert.deepEqual(empty.editor.getCursor(), { line: 2, ch: 1 });
  const saved = await openAgent({ contents: PLAIN + "\n\t- ~~~sase\n\t  +project\n\t  ~~~" });
  click(button(saved, "edit"));
  await settle();
  assert.deepEqual(saved.writes, [], "an untouched recipe only gets the caret");
  assert.deepEqual(saved.editor.getCursor(), { line: 2, ch: 3 });
});

test("a retired tag is taken off through Edit before anything launches", async () => {
  const contents = PLAIN.replace(" ^", " #agent_plan ^") + fence("#plan");
  const retired = refuse("retired_agent_tag", "#agent_plan is retired · use #agent");
  const stage = await openAgent({
    contents, preview: { route: null, modes: { direct: retired, plan: retired, research: retired } },
  });
  assert.match(screen(stage).writes, /^#agent_plan #agent /);
  assert.match(screen(stage).message, /Press e to remove the old tag, then launch$/);
  await press(stage, "Enter");
  assert.deepEqual(stage.writes, []);
  await press(stage, "e");
  assert.deepEqual(stage.writes, [PLAIN + fence("#plan")]);
});

test("Waiting shows no change, and Update needs one", async () => {
  const contents = ARMED + fence("#beau #plan", "apollo");
  const stage = await openAgent({ contents });
  const seen = screen(stage);
  assert.equal(seen.status, "◌ Waiting for @apollo The 🤖 link appears after pickup.");
  assert.equal(seen.writes, "#agent @apollo #beau #plan");
  assert.equal(find(stage.picker.contentEl, "bob-task-card-agent-part").every((el) => el.tagName === "SPAN"), true);
  assert.deepEqual(seen.footer, ["⏎ Update (off)", "x Take back", "e Take back and edit", "Esc Back"]);
  await press(stage, "Enter");
  assert.match(screen(stage).message, /Nothing to update/);
  await press(stage, "b", "@");
  assert.deepEqual(screen(stage).footer.slice(0, 1), ["⏎ Update"]);
  await press(stage, "Enter");
  assert.deepEqual(stage.writes, [ARMED + fence("#plan")]);
  assert.equal(notices.at(-1), "Updated for @athena · Plan");
  // A bare tag means Do, whatever the default recipe is.
  const bare = await openAgent({ contents: ARMED });
  assert.match(screen(bare).selected, /^❯ 1 Do/);
  await press(bare, "3", "Enter");
  assert.deepEqual(bare.writes, [ARMED + fence("#research_swarm(plan=true)")]);
});

test("Waiting shows dispatch's own refusal and takes the request back offline", async () => {
  const warning = "\n\t- ⚠️ AGENT: unknown machine apolo · use one of: athena, apollo";
  const contents = ARMED + fence("#plan", "apolo") + warning;
  const stage = await openAgent({ contents, preview: () => "" });
  assert.equal(screen(stage).status, "⚠ Refused · unknown machine apolo use one of: athena, apollo");
  assert.match(screen(stage).message, /@apolo isn't a configured machine\. Press @/);
  await press(stage, "@");
  assert.equal(screen(stage).options.at(-1), "@ Machine default @athena", "@ repairs the name");
  await press(stage, "x");
  assert.deepEqual(stage.writes, [contents.replace(ARMED, PLAIN)], "the saved recipe stays");
  assert.match(notices.at(-1), /already picked it up keeps running/);
  const edit = await openAgent({ contents });
  await press(edit, "e");
  assert.deepEqual(edit.writes, [contents.replace(ARMED, PLAIN)]);
  assert.deepEqual(edit.editor.getCursor(), { line: 2, ch: 1 });
});

test("the refusal of a saved recipe holds until its repair is in the note", async () => {
  const contents = PLAIN + fence("#plan", "apolo");
  const unknown = refuse("unknown_sase_machine", "unknown machine apolo");
  const stage = await openAgent({ contents, preview: { modes: { direct: unknown, plan: unknown, research: unknown } } });
  await press(stage, "@", "Enter");
  assert.deepEqual(stage.writes, []);
  assert.match(notices.at(-1), /Press e to save this change, then launch/);
  await press(stage, "e");
  assert.deepEqual(stage.writes, [PLAIN + fence("#plan")]);
});

test("a claim or a refusal that arrives while Waiting is open shows at once", async () => {
  const stage = await openAgent({ contents: ARMED });
  stage.drift(`${ARMED}\n\t- ⚠️ AGENT: task is blocked · unblock it`);
  await settle();
  assert.match(screen(stage).status, /^⚠ Refused · task is blocked/);
  stage.agents.set("abc", agentNote("queued", { agent: "abc" }));
  stage.drift(PLAIN.replace(" ^", " [[agents/2026/abc|🤖 abc]] ^"));
  await settle();
  assert.equal(stage.picker.stage, "task-card-agent");
  assert.equal(screen(stage).message, "An agent picked up this task");
  assert.deepEqual(screen(stage).runs, ["◌ Queued abc @apollo"]);
  assert.equal(stage.previews(), 2, "a run needs no process");
  assert.deepEqual(stage.writes, []);
});

test("a changed note is never overwritten", async () => {
  // Before the press: repaint from the note, and ask for Enter again.
  const stage = await openAgent();
  await press(stage, "b");
  const moved = `- new line\n${PLAIN}${fence("#epic")}`;
  stage.listeners.length = 0;
  stage.drift(moved);
  stage.disk.text = moved;
  await press(stage, "Enter");
  assert.deepEqual(stage.writes, []);
  assert.equal(screen(stage).message, "This note changed. Check and press Enter again.");
  assert.equal(screen(stage).writes, "#agent #epic");
  await press(stage, "Enter");
  assert.deepEqual(stage.writes, [`- new line\n${LAUNCHED.replace("#plan", "#epic")}`]);

  // An edit elsewhere keeps the choices.
  const other = await openAgent();
  await press(other, "b");
  other.drift(`${PLAIN}\n- unrelated`);
  await settle();
  assert.equal(screen(other).writes, "#agent #beau #plan");
  assert.equal(screen(other).message, "");
  // A task nobody can find again needs the card reopened.
  other.drift(`${PLAIN}\n${PLAIN}`);
  await settle();
  assert.match(screen(other).message, /Reopen the card/);
  await press(other, "Enter", "e", "b");
  assert.deepEqual(other.writes, []);

  // During inbox routing, the write itself looks again.
  const routed = await openAgent();
  routed.picker.runInboxRoutedCommit = (_action, write) => {
    routed.drift(PLAIN.replace("Fix", "Repair"));
    return write();
  };
  await press(routed, "Enter");
  assert.deepEqual(routed.writes, []);
  assert.equal(routed.picker.stage, "task-card-agent");
  assert.equal(screen(routed).message, "This note changed. Check and press Enter again.");
});

test("routing can run the write once only, and cancel leaves the stage ready", async () => {
  const stage = await openAgent();
  let route = () => false;
  const labels = [];
  stage.picker.runInboxRoutedCommit = (action, write) => {
    labels.push(action.label);
    return route(write);
  };
  await press(stage, "Enter");
  assert.deepEqual(stage.writes, []);
  assert.equal(screen(stage).state, "✓ Ready");
  route = (write) => {
    const first = write();
    write();
    return first;
  };
  await press(stage, "Enter", "Enter");
  assert.deepEqual(stage.writes, [LAUNCHED]);
  assert.deepEqual(labels, ["launch agent", "launch agent"]);
});

test("SASE's own check dims a row, never moves the selection, and is optional", async () => {
  const unknown = (text) => ({
    state: "ok",
    issues: /#beau|#plan/.test(text) ? [{
      from: text.search(/#beau|#plan/), to: text.length, code: "unknown_macro", severity: "warning", message: "?",
    }] : [],
  });
  const stage = await openAgent({ check: unknown });
  assert.equal(screen(stage).selected, "❯ 2 Plan ⚠ SASE doesn't know #plan");
  assert.match(screen(stage).options[0], /⚠ SASE doesn't know #beau/);
  assert.equal(stage.checked().length, new Set(stage.checked()).size, "one check for each text");
  await press(stage, "1", "2", "1");
  assert.equal(stage.checked().length, new Set(stage.checked()).size);
  assert.equal(screen(stage).state, "✓ Ready");

  for (const options of [{ check: null }, { check: () => ({ state: "unavailable", issues: [] }) }, { check: () => { throw new Error("no"); } }]) {
    const quiet = await openAgent(options);
    assert.equal(screen(quiet).state, "◇ Macros unchecked");
    assert.match(screen(quiet).message, /Dispatch still checks them/);
    assert.equal(screen(quiet).writes, "#agent #plan");
    await press(quiet, "Enter");
    assert.deepEqual(quiet.writes, [LAUNCHED]);
  }
});

test("a broken config or block leaves the stage useful", async () => {
  const none = await openAgent({ config: { recipes: [{ id: "x" }] } });
  assert.deepEqual(screen(none).rows, []);
  assert.match(text(none.picker.contentEl), /⚠ Recipe 1: name must be one line of text/);
  assert.equal(none.previews(), 0);
  await press(none, "Enter");
  assert.match(notices.at(-1), /No recipe is configured/);
  await press(none, "e");
  assert.deepEqual(none.writes, [PLAIN + fence("")]);
  const contents = `${ARMED}\n\t\`\`\`sase\n\t#plan`;
  const broken = await openAgent({ contents });
  assert.match(screen(broken).message, /SASE block is invalid/);
  await press(broken, "b", "2", "Enter");
  assert.deepEqual(broken.writes, []);
  await press(broken, "x");
  assert.deepEqual(broken.writes, [contents.replace(ARMED, PLAIN)]);
  const phone = await openAgent({ isMobile: true });
  assert.match(screen(phone).message, /needs the desktop app\. Tags \(g\) can still add #agent$/);
});

test("a launch from a review walk moves on, and Edit stays on the task", async () => {
  const context = { reviewOrigin: { tier: "today" }, reviewLineIndex: 0, reviewBeforeLine: PLAIN };
  const walks = (stage) => stage.log.filter((entry) => entry[0] === "walk").map((entry) => entry[1]);
  const launch = await openAgent({ context });
  await press(launch, "Enter");
  assert.deepEqual(walks(launch), ["tags"]);
  const edit = await openAgent({ context });
  await press(edit, "e");
  assert.deepEqual(walks(edit), ["noop"]);
});

test("Tags g on and off keeps a hand-typed recipe byte for byte", async () => {
  const recipe = "\n\t- ~~~sase\n\t  #research_swarm(plan=true):: notes  \n\t  ~~~\n";
  for (const [from, to] of [[ARMED, PLAIN], [PLAIN, ARMED]]) {
    const stage = openCard({ contents: from + recipe });
    await press(stage, "g", "g", "Enter");
    assert.deepEqual(stage.writes, [to + recipe]);
  }
  const launch = await openAgent({ contents: PLAIN + recipe });
  await press(launch, "Enter");
  assert.deepEqual(launch.writes, [ARMED + recipe]);
});

// In-memory `api.machineCapacity` v1 provider for stage tests.
function createCapacity(initial = []) {
  let rows = initial;
  const listeners = new Set();
  return {
    listeners,
    set(next) {
      rows = next;
      for (const listener of [...listeners]) listener(rows);
    },
    api: {
      version: 1,
      rows: () => rows,
      onChange(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
  };
}

const capacityNode = (stage) => find(stage.picker.contentEl, "bob-task-card-agent-capacity")[0];

test("machineCapacity helper picks known headlines and ignores missing or unknown readings", () => {
  const rows = [
    { name: "athena", tone: "room", headline: "1 free", detail: "6.25 of 8 in use · 2 queued", note: null },
    { name: "apollo", tone: "none", headline: "0 free", detail: "4.25 of 5 in use", note: "0.75 unit free, so a default agent would queue" },
    { name: "mac", tone: "unknown", headline: "no answer", detail: "Last seen 0 of 2 in use", note: "Update SASE on mac" },
    { name: "zeus", tone: "blocked", headline: "blocked", detail: null, note: "New agents are blocked" },
    { name: "odd", tone: "sparkling", headline: "9 free", detail: null, note: null },
    { name: "blank", tone: "room", headline: "   ", detail: null, note: null },
  ];
  assert.deepEqual(
    helpers.taskCardAgentMachineCapacity(rows, { kind: "default", name: "athena", color: "blue" }),
    { tone: "room", headline: "1 free", title: "6.25 of 8 in use · 2 queued" },
  );
  assert.deepEqual(
    helpers.taskCardAgentMachineCapacity(rows, { kind: "named", name: "APOLLO", color: "orange" }),
    { tone: "none", headline: "0 free", title: "4.25 of 5 in use\n0.75 unit free, so a default agent would queue" },
  );
  assert.deepEqual(
    helpers.taskCardAgentMachineCapacity(rows, { kind: "named", name: "zeus", color: "red" }),
    { tone: "blocked", headline: "blocked", title: "New agents are blocked" },
  );
  for (const pill of [
    null,
    { kind: "unknown", name: "athena", color: null },
    { kind: "auto", name: "auto", color: null },
    { kind: "named", name: "mac", color: "green" },
    { kind: "named", name: "odd", color: "blue" },
    { kind: "named", name: "blank", color: "blue" },
    { kind: "named", name: "missing", color: "blue" },
  ]) {
    assert.equal(helpers.taskCardAgentMachineCapacity(rows, pill), null, JSON.stringify(pill));
  }
  assert.equal(helpers.taskCardAgentMachineCapacity(null, { kind: "named", name: "athena", color: "blue" }), null);
  assert.equal(helpers.taskCardAgentMachineCapacityApi(null), null);
  assert.equal(helpers.taskCardAgentMachineCapacityApi({ plugins: { plugins: { "bob-ledger-tools": { api: { machineCapacity: { version: 0, rows: () => [] } } } } } }), null);
  assert.deepEqual(helpers.taskCardAgentMachineCapacityRows({ plugins: { plugins: { "bob-ledger-tools": { api: { machineCapacity: { version: 1, rows: () => { throw new Error("boom"); } } } } } } }), []);
});

test("a recipe that says a machine's old name launches as it is, under the new name", async () => {
  const shared = {
    agents: {
      writer: "athena",
      machines: [...MACHINES.agents.machines, { name: "hypnos", hosts: ["mac"], label: "laptop", color: "green" }],
    },
  };
  // Bob answers with the row's name, and one from before `hosts` with the fence's.
  for (const name of ["hypnos", "mac"]) {
    const preview = { machine: { name, source: "block", known: true, owner: "hypnos", owned: true } };
    const contents = PLAIN + fence("#plan", "mac");
    const stage = await openAgent({ contents, shared, preview });
    assert.equal(screen(stage).options.at(-1), "@ Machine @hypnos");
    assert.equal(screen(stage).state, "✓ Ready", name);
    // All the way around the machines is no change.
    await press(stage, "@", "@", "@", "@");
    assert.equal(screen(stage).options.at(-1), "@ Machine @hypnos");
    await press(stage, "Enter");
    assert.deepEqual(stage.writes, [ARMED + fence("#plan", "mac")], "the opener keeps its own words");
    assert.match(notices.at(-1), /^Armed for @hypnos · Plan/);
  }
  const waiting = await openAgent({
    contents: ARMED + fence("#plan", "mac"), shared,
    preview: { machine: { name: "hypnos", source: "block", known: true, owner: "hypnos", owned: true } },
  });
  assert.match(screen(waiting).status, /^◌ Waiting for @hypnos/);
  await press(waiting, "Enter");
  assert.match(screen(waiting).message, /Nothing to update/);
  assert.deepEqual(waiting.writes, []);
  // A preview of some other machine is still an older copy of the note.
  const other = await openAgent({
    contents: PLAIN + fence("#plan", "mac"), shared,
    preview: { machine: { name: "apollo", source: "block", known: true, owner: "apollo", owned: true } },
  });
  assert.match(screen(other).message, /older copy of this note/);
});

test("the chosen machine shows its capacity headline and updates as @ cycles", async () => {
  const now = Date.parse("2026-12-28T20:40:06Z");
  const report = capacityReport(now, [
    capacityMachine("athena", "live", now - 6e3),
    capacityMachine("apollo", "live", now - 6e3),
    capacityMachine("mac", "stale", now - 720e3, { note: "Update SASE on mac" }),
  ]);
  const cap = createCapacity(report.machines);
  const three = {
    agents: {
      writer: "athena",
      machines: [...MACHINES.agents.machines, { name: "mac", label: "laptop", color: "green" }],
    },
  };
  const stage = await openAgent({ shared: three, ledger: { machineCapacity: cap.api } });
  assert.equal(screen(stage).options.at(-1), "@ Machine default @athena · 1 free");
  assert.ok(capacityNode(stage).classes.includes("is-room"));
  assert.equal(capacityNode(stage).getAttribute("title"), "6.25 of 8 in use · 2 queued");
  assert.equal(screen(stage).writes, "#agent #plan", "Writes never carries capacity text");

  await press(stage, "@");
  assert.equal(screen(stage).options.at(-1), "@ Machine @athena · 1 free");

  await press(stage, "@");
  assert.equal(screen(stage).options.at(-1), "@ Machine @apollo · 0 free");
  assert.ok(capacityNode(stage).classes.includes("is-none"));
  assert.equal(capacityNode(stage).getAttribute("title"), "4.25 of 5 in use\n0.75 unit free, so a default agent would queue");

  await press(stage, "@");
  assert.equal(screen(stage).options.at(-1), "@ Machine @mac", "unknown/stale reading says nothing");
  assert.ok(capacityNode(stage).classes.includes("is-off"));
  assert.equal(capacityNode(stage).getAttribute("title"), undefined);

  cap.set([capacityMachine("mac", "live", now - 6e3, BLOCKED)]);
  assert.equal(screen(stage).options.at(-1), "@ Machine @mac · blocked");
  assert.ok(capacityNode(stage).classes.includes("is-blocked"));
  assert.equal(capacityNode(stage).getAttribute("title"), "New agents are blocked");
  assert.equal(cap.listeners.size, 1);
  stage.key("Escape");
  assert.equal(cap.listeners.size, 0, "leaving unsubscribes from machineCapacity");
});

test("capacity updates live without moving the cursor, selection, or focus", async () => {
  const now = Date.parse("2026-12-28T20:40:06Z");
  const cap = createCapacity([
    capacityMachine("athena", "live", now - 6e3),
    capacityMachine("apollo", "live", now - 6e3),
  ]);
  const stage = await openAgent({ ledger: { machineCapacity: cap.api } });
  stage.editor.setCursor({ line: 0, ch: 14 });
  await press(stage, "4", "b", "@", "@");
  assert.match(screen(stage).selected, /^❯ 4 Fix/);
  assert.equal(screen(stage).options.at(-1), "@ Machine @apollo · 0 free");
  const machineBtn = button(stage, "machine");
  const previewsBefore = stage.previews();

  // Focus on the workflow list stays put when capacity updates.
  stage.picker.taskCardAgent.els.listEl.focus();
  cap.set([
    capacityMachine("athena", "live", now - 6e3),
    { ...capacityMachine("apollo", "live", now - 6e3), tone: "room", glance: "2", headline: "2 free", detail: "3 of 5 in use", note: null },
  ]);
  assert.equal(screen(stage).options.at(-1), "@ Machine @apollo · 2 free");
  assert.equal(button(stage, "machine"), machineBtn, "the machine button stays in place");
  assert.equal(modalHarness.activeElement, stage.picker.taskCardAgent.els.listEl);
  assert.match(screen(stage).selected, /^❯ 4 Fix/);
  assert.equal(screen(stage).writes, "#agent @apollo #beau Is this worth it? #if_so_plan");
  assert.deepEqual(stage.editor.getCursor(), { line: 0, ch: 14 });
  assert.equal(stage.previews(), previewsBefore, "capacity updates never restart preview");

  // Focus on the Machine button itself stays put when capacity expires to unknown.
  machineBtn.focus();
  cap.set([
    capacityMachine("athena", "live", now - 6e3),
    capacityMachine("apollo", "stale", now - 300e3),
  ]);
  assert.equal(screen(stage).options.at(-1), "@ Machine @apollo");
  assert.equal(button(stage, "machine"), machineBtn);
  assert.equal(modalHarness.activeElement, machineBtn);
  assert.match(screen(stage).selected, /^❯ 4 Fix/);
  assert.deepEqual(stage.editor.getCursor(), { line: 0, ch: 14 });

  // Closing the modal unsubscribes and ignores late events.
  stage.picker.close();
  assert.equal(cap.listeners.size, 0);
  cap.set([capacityMachine("apollo", "live", now - 6e3)]);
  assert.equal(stage.picker.taskCardAgent, null);
});

test("a block that says @auto launches and updates as it is, and @ comes back around to it", async () => {
  const machine = { name: "auto", source: "block", known: false, auto: true, owner: "athena", owned: true };
  const contents = PLAIN + fence("#plan", "auto");
  const stage = await openAgent({ contents, preview: { machine } });
  assert.equal(screen(stage).options.at(-1), "@ Machine @auto");
  const [pill] = find(stage.picker.contentEl, "bob-task-card-agent-machine");
  assert.match(pill.className, /is-auto/);
  assert.equal(screen(stage).state, "✓ Ready");
  await press(stage, "@");
  assert.equal(screen(stage).options.at(-1), "@ Machine default @athena");
  await press(stage, "@", "@", "@");
  assert.equal(screen(stage).options.at(-1), "@ Machine @auto");
  await press(stage, "Enter");
  assert.deepEqual(stage.writes, [ARMED + fence("#plan", "auto")]);
  assert.match(notices.at(-1), /^Armed · @auto · Plan/);

  const waiting = await openAgent({ contents: ARMED + fence("#plan", "auto"), preview: { machine } });
  assert.match(screen(waiting).status, /^◌ Waiting · @auto/);
  assert.equal(screen(waiting).state, "✓ Checked");

  // Another computer may arm it: the default machine picks and dispatches.
  const wrong = refuse("wrong_machine", "belongs to athena");
  const away = { ...wrong, arming: { allowed: true, refusal: null } };
  const remote = await openAgent({
    contents, preview: { machine: { ...machine, owned: false }, modes: { direct: away, plan: away, research: away } },
  });
  assert.equal(screen(remote).state, "✓ Ready");
});

test("capacity says nothing without the API, on an unknown machine, or with no default writer", async () => {
  const now = Date.parse("2026-12-28T20:40:06Z");
  const cap = createCapacity([capacityMachine("athena", "live", now - 6e3), capacityMachine("apollo", "live", now - 6e3)]);
  const noApi = await openAgent({ agents: null });
  assert.equal(screen(noApi).options.at(-1), "@ Machine default @athena");

  const empty = await openAgent({ ledger: { machineCapacity: createCapacity([]).api } });
  assert.equal(screen(empty).options.at(-1), "@ Machine default @athena");

  const unknownSaved = await openAgent({ contents: PLAIN + fence("#plan", "apolo"), ledger: { machineCapacity: cap.api } });
  assert.equal(screen(unknownSaved).options.at(-1), "@ Machine ⚠ @apolo");

  const noWriter = await openAgent({
    shared: { agents: { machines: MACHINES.agents.machines } },
    ledger: { machineCapacity: cap.api },
  });
  assert.equal(screen(noWriter).options.at(-1), "@ Machine default");
  await press(noWriter, "@");
  assert.equal(screen(noWriter).options.at(-1), "@ Machine @athena · 1 free");
});

test("a full or blocked machine informs without blocking launch, and a queued Enter survives updates", async () => {
  const now = Date.parse("2026-12-28T20:40:06Z");
  for (const rowState of [
    capacityMachine("apollo", "live", now - 6e3),
    capacityMachine("apollo", "live", now - 6e3, BLOCKED),
  ]) {
    const cap = createCapacity([capacityMachine("athena", "live", now - 6e3), rowState]);
    const stage = await openAgent({ ledger: { machineCapacity: cap.api } });
    await press(stage, "@", "@");
    assert.equal(screen(stage).options.at(-1), `@ Machine @apollo · ${rowState.headline}`);
    assert.equal(screen(stage).state, "✓ Ready");
    assert.equal(screen(stage).footer[0], "⏎ Launch");
    assert.deepEqual(stage.writes, [], "@ never launches");
    await press(stage, "Enter");
    assert.deepEqual(stage.writes, [ARMED + fence("#plan", "apollo")]);
  }

  // A capacity update during a pending check keeps a queued launch armed.
  const reply = deferred();
  const cap = createCapacity([capacityMachine("athena", "live", now - 6e3)]);
  const queued = await openAgent({
    preview: (report) => reply.promise.then(() => report),
    ledger: { machineCapacity: cap.api },
  });
  await press(queued, "Enter");
  assert.equal(screen(queued).message, "Launches when the check passes · Esc cancels");
  cap.set([{ ...capacityMachine("athena", "live", now - 6e3), tone: "none", glance: "0", headline: "0 free" }]);
  assert.equal(screen(queued).options.at(-1), "@ Machine default @athena · 0 free");
  assert.equal(screen(queued).message, "Launches when the check passes · Esc cancels");
  reply.resolve();
  await settle();
  assert.deepEqual(queued.writes, [LAUNCHED]);

  // Run face ignores capacity updates until Run again opens the composer.
  const runCap = createCapacity([capacityMachine("athena", "live", now - 6e3)]);
  const runStage = await openAgent({
    contents: linked(["abc-12"]) + fence("#plan"),
    agents: { notes: { "abc-12": agentNote("review") } },
    ledger: { machineCapacity: runCap.api },
  });
  assert.equal(runStage.picker.taskCardAgent.face, "run");
  runCap.set([{ ...capacityMachine("athena", "live", now - 6e3), tone: "room", glance: "3", headline: "3 free" }]);
  await press(runStage, "n");
  assert.equal(screen(runStage).options.at(-1), "@ Machine default @athena · 3 free");
});

test("real bob-ledger-tools machineCapacityRows drops the headline once stale_at passes", async () => {
  const now = Date.parse("2026-12-28T20:40:06Z");
  const decoded = ledger.machineCapacityDecode(JSON.stringify(capacityReport(now)), "", null).report;
  let clock = now;
  const listeners = new Set();
  const api = {
    version: 1,
    rows: () => ledger.machineCapacityRows(decoded, clock),
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const stage = await openAgent({ ledger: { machineCapacity: api } });
  assert.equal(screen(stage).options.at(-1), "@ Machine default @athena · 1 free");
  await press(stage, "@", "@");
  assert.equal(screen(stage).options.at(-1), "@ Machine @apollo · 0 free");
  clock = now + 174e3;
  for (const listener of [...listeners]) listener(api.rows());
  assert.equal(screen(stage).options.at(-1), "@ Machine @apollo", "expired reading becomes unknown and disappears");
  stage.picker.close();
  assert.equal(listeners.size, 0);
});

test("docs/task-card.md describes the Agent stage", () => {
  const doc = fs.readFileSync(path.join(__dirname, "../docs/task-card.md"), "utf8").replace(/\s+/g, " ");
  for (const phrase of [
    "agent_card.delegate: true", "agent_card.recipes", "sase bob preview", "Take back", "As written",
    "Launches when the check passes", "#agent_plan", "#agent_research", "#research_swarm", "Edit in note",
    "agents/#capacity", "never blocks",
  ]) assert.ok(doc.includes(phrase), `docs/task-card.md mentions ${phrase}`);
  assert.equal(typeof helpers.taskCardDelegateBanner, "undefined");
});
