// The Agent stage on a Task Link with one target. It reads and writes the
// target's own note: through its editor when it is open, and otherwise through
// one guarded `vault.process`. The line with the link never changes.
const assert = require("node:assert/strict");
const test = require("node:test");
const { pressKey } = require("./modal-harness.cjs");
const {
  ARMED, PLAIN, SOURCE, agentNote, deferred, fence, find, helpers, linked, notices, openAgent, openCard, openedModals, screen, settle, text,
} = require("./task-card-agent-harness.cjs");

const PATH = "notes/login.md";
const HEAD = "# Login\n\n- [ ] #task Another task ^other\n";
const TAIL = "\n- [ ] #task Last ^last\n";
const note = (task) => HEAD + task + TAIL;
const press = async (stage, ...keys) => {
  for (const key of keys) stage.key(key);
  await settle();
};
// Open the stage on a link. `where` is `disk`, `editor` or `same`.
const at = (where, contents, options = {}) => openAgent({
  contents: where === "same" ? `${contents}- [[#^login]]\n` : contents,
  ...options, link: { open: where === "editor", ...(where === "same" ? { same: 7 } : {}), ...options.link },
});
const agentRow = ({ picker }) => picker.taskCardModel.rows.find(({ id }) => id === "agent");
const sourceIsUntouched = (stage) => {
  if (stage.source) assert.deepEqual([stage.source.editor.getValue(), stage.source.writes], [SOURCE, []]);
};
// The text of the target's note, wherever it lives now.
const now = (stage, where) => (where === "disk" ? stage.disk.text : stage.editor.getValue());

test("the row and the stage describe the linked task and name its note", async () => {
  const card = openCard({ contents: note(ARMED + fence("#plan", "apollo")), link: {} });
  assert.deepEqual([agentRow(card).enabled, agentRow(card).detail], [true, "◌ Waiting · @apollo"]);
  const run = openCard({
    contents: note(linked(["abc-12"])), link: {}, agents: { notes: { "abc-12": agentNote("review") } },
  });
  assert.match(agentRow(run).detail, /^✓ Review/);

  for (const where of ["disk", "editor", "same"]) {
    const stage = await at(where, note(PLAIN));
    assert.equal(text(find(stage.picker.contentEl, "bob-cnp-subtitle")[0]), "Fix login redirect");
    assert.equal(screen(stage).place, "In login");
    assert.equal(find(stage.picker.contentEl, "bob-task-card-agent-place")[0].getAttribute("title"), PATH);
    assert.equal(screen(stage).state, "✓ Ready");
    assert.deepEqual(stage.log.filter(([name]) => name === "preview"), [["preview", "--task", `${PATH}#^login`]]);
    await press(stage, "Escape");
    assert.equal(stage.picker.stage, "task-card");
    sourceIsUntouched(stage);
  }
  // On the task itself there is no second line.
  assert.equal(screen(await openAgent()).place, undefined);
});

test("a paints from memory, before the note is read again or a process starts", async () => {
  const reads = [];
  const stage = openCard({
    contents: note(PLAIN), link: {},
    read: () => { reads.push([screen(stage).selected, screen(stage).writes, stage.previews()]); },
  });
  assert.equal(reads.length, 0);
  stage.key("a");
  await settle();
  assert.deepEqual(reads[0], ["❯ 2 Plan Plan first, then build", "#agent #plan", 0]);
});

test("Enter writes the target's note once, and leaves the link alone", async () => {
  for (const where of ["disk", "editor", "same"]) {
    const stage = await at(where, note(PLAIN));
    const before = now(stage, where);
    await press(stage, "b", "@", "@", "Enter");
    const after = before.replace(PLAIN, ARMED + fence("#beau #plan", "apollo"));
    assert.equal(now(stage, where), after, where);
    assert.deepEqual(stage.writes, [after], where);
    assert.equal(stage.log.filter((entry) => entry === "process").length, where === "disk" ? 1 : 0);
    assert.equal(notices.at(-1), "Armed for @apollo · Plan · Beautiful");
    assert.equal(stage.picker.pickerOpen, false);
    sourceIsUntouched(stage);
    const { vault, open, delete: gone, rename } = stage.emitters;
    assert.equal(stage.listeners.length + vault.length + open.length + gone.length + rename.length, 0, "nothing listens after");
  }
});

test("Update and Take back use the same write", async () => {
  for (const where of ["disk", "editor", "same"]) {
    const contents = note(ARMED + fence("#plan"));
    const update = await at(where, contents);
    assert.match(screen(update).status, /^◌ Waiting for @athena/);
    await press(update, "g", "Enter");
    assert.equal(update.writes.length, 1);
    assert.ok(now(update, where).startsWith(note(ARMED + fence("#grill #plan"))));
    const back = await at(where, contents);
    await press(back, "x");
    assert.equal(back.writes.length, 1);
    assert.ok(now(back, where).startsWith(note(PLAIN + fence("#plan"))));
    assert.match(notices.at(-1), /^Request taken back/);
    sourceIsUntouched(back);
  }
});

test("a note with CRLF line ends keeps them", async () => {
  const contents = note(PLAIN + fence("#plan\nKeep it short")).replaceAll("\n", "\r\n");
  const stage = await at("disk", contents);
  assert.equal(screen(stage).state, "✓ Ready");
  await press(stage, "g", "Enter");
  assert.deepEqual(stage.writes, [note(ARMED + fence("#grill #plan\nKeep it short")).replaceAll("\n", "\r\n")]);
});

test("an open target is saved before the check, and never from the link's own tab", async () => {
  const stage = await at("editor", note(PLAIN), { disk: note("- [ ] #task Older ^login") });
  assert.ok(stage.log.includes("save"));
  assert.equal(stage.disk.text, note(PLAIN));
  assert.equal(screen(stage).state, "✓ Ready");
});

test("a target that moved in its note is found again by its block ID", async () => {
  for (const where of ["disk", "editor"]) {
    const change = (stage, contents) => (where === "disk" ? stage.sync(contents) : stage.drift(contents));
    const stage = await at(where, note(PLAIN));
    await press(stage, "b");
    const moved = `intro\n${HEAD}${TAIL}${PLAIN}\n`;
    change(stage, moved);
    await settle();
    // The edit was elsewhere, so the choices stay.
    assert.equal(screen(stage).writes, "#agent #beau #plan");
    assert.deepEqual(screen(stage).message, "");
    await press(stage, "Enter");
    assert.deepEqual(stage.writes, [moved.replace(PLAIN, ARMED + fence("#beau #plan"))]);
    sourceIsUntouched(stage);
  }
});

test("a changed target is shown first, and the next Enter counts for that", async () => {
  // Nothing announced this change, so only the press can find it.
  const stage = await at("disk", note(PLAIN));
  const other = note(PLAIN.replace("Fix", "Repair") + fence("#epic"));
  stage.disk.text = other;
  await press(stage, "Enter");
  assert.deepEqual(stage.writes, []);
  assert.equal(screen(stage).message, "This note changed. Check and press Enter again.");
  assert.match(screen(stage).writes, /#epic/);
  await press(stage, "Enter");
  assert.deepEqual(stage.writes, [note(ARMED.replace("Fix", "Repair") + fence("#epic"))]);
});

test("the card's copy of the note can be old, and the stage catches up by itself", async () => {
  const stage = openCard({ contents: note(PLAIN), link: {}, disk: note(ARMED + fence("#plan", "apollo")) });
  stage.key("a");
  assert.equal(screen(stage).status, "");
  await settle();
  assert.match(screen(stage).status, /^◌ Waiting for @apollo/);
  assert.equal(screen(stage).state, "✓ Checked");
  await press(stage, "Escape");
  assert.equal(agentRow(stage).detail, "◌ Waiting · @apollo", "the card shows it too");

  // The run face has no check of its own.
  const run = openCard({
    contents: note(linked(["abc-12"])), link: {}, disk: note(linked(["new-1"])),
    agents: { notes: { "abc-12": agentNote("review"), "new-1": agentNote("running", { agent: "new-1" }) } },
  });
  run.key("a");
  await settle();
  assert.match(screen(run).runs[0], /Running new-1/);

  // An open editor is already newer than the card. A task that left it is gone.
  const left = openCard({ contents: note(PLAIN), link: { open: true } });
  left.editor.load(HEAD);
  left.key("a");
  assert.equal(left.picker.stage, "task-card");
  assert.equal(notices.at(-1), "This task moved or changed. Reopen the card");
});

test("a target that is deleted, renamed or moved away stops every write", async () => {
  const gone = {
    "deleted without a word": (stage) => { stage.disk.gone = true; },
    deleted: (stage) => {
      stage.disk.gone = true;
      for (const handler of [...stage.emitters.delete]) handler(stage.file);
    },
    renamed: (stage) => {
      stage.file.path = "notes/sign-in.md";
      for (const handler of [...stage.emitters.rename]) handler(stage.file, PATH);
    },
    "moved to another note": (stage) => stage.sync(HEAD + TAIL),
    "its ID used twice": (stage) => stage.sync(`${note(PLAIN)}- [ ] #task Copy ^login\n`),
  };
  for (const [name, change] of Object.entries(gone)) {
    const stage = await at("disk", note(PLAIN));
    change(stage);
    await settle();
    await press(stage, "Enter", "e", "x");
    assert.deepEqual(stage.writes, [], name);
    assert.equal(screen(stage).message, "This task moved or changed. Reopen the card", name);
    assert.deepEqual(screen(stage).footer, ["Esc Back"], name);
    sourceIsUntouched(stage);
  }
  // A tab can outlive its file. Writing there would bring the note back.
  const tab = await at("editor", note(PLAIN));
  tab.disk.gone = true;
  await press(tab, "Enter");
  assert.deepEqual([tab.writes, screen(tab).message], [[], "This task moved or changed. Reopen the card"]);
  // A sync can replace a file, so it is missing for a moment.
  const back = await at("disk", note(PLAIN));
  await press(back, "g");
  back.disk.gone = true;
  for (const handler of [...back.emitters.delete]) handler(back.file);
  await settle();
  back.disk.gone = false;
  back.sync(note(PLAIN));
  await settle();
  assert.equal(screen(back).writes, "#agent #grill #plan", "the choices are still there");
  await press(back, "Enter");
  assert.equal(back.writes.length, 1);
});

test("the last look is inside the write, on the text it replaces", async () => {
  const changes = {
    "another edit": (disk) => { disk.text = `${disk.text}one more line\n`; },
    "a claim": (disk) => { disk.text = note(linked(["abc-12"])); },
    "a closed task": (disk) => { disk.text = note(PLAIN.replace("[ ]", "[x]")); },
    "a new TODO": (disk) => { disk.text = note(`${PLAIN}\n\t- TODO: pick a host`); },
  };
  for (const [name, change] of Object.entries(changes)) {
    let changed = "";
    const stage = await at("disk", note(PLAIN), {
      todos: true, agents: { notes: { "abc-12": agentNote("running") } },
      process: (disk) => {
        change(disk);
        changed = disk.text;
      },
    });
    await press(stage, "Enter");
    assert.deepEqual([stage.writes, stage.disk.text], [[], changed], name);
    assert.ok(!notices.some((notice) => notice.startsWith("Armed")), name);
  }
  // Closing the card in that moment stops the write too.
  let stage = null;
  stage = await at("disk", note(PLAIN), { process: () => stage.picker.close() });
  await press(stage, "Enter");
  assert.deepEqual(stage.writes, []);
  // A tab opened in that moment. Both its text and the file have to match.
  const typed = note(`${PLAIN}\n\t- typed just now`);
  for (const [inTab, onDisk] of [[typed, note(PLAIN)], [note(PLAIN), typed]]) {
    stage = await at("disk", note(PLAIN), {
      process: (disk) => {
        disk.text = onDisk;
        stage.editor.load(inTab);
        stage.leaves.push({ view: stage.view });
      },
    });
    await press(stage, "Enter");
    assert.deepEqual(stage.writes, []);
    assert.equal(screen(stage).message, "This note changed. Check and press Enter again.");
  }
});

test("a write that fails says so and can be tried again", async () => {
  let fails = true;
  const stage = await at("disk", note(PLAIN), { process: () => { if (fails) throw new Error("disk full"); } });
  const { error } = console;
  console.error = () => {};
  await press(stage, "Enter");
  console.error = error;
  assert.deepEqual([stage.writes, notices.at(-1)], [[], "Could not update the task"]);
  assert.equal(stage.picker.pickerOpen, true);
  fails = false;
  await press(stage, "Enter");
  assert.equal(stage.writes.length, 1);
});

test("a queued launch waits for the check, and a change to the target ends it", async () => {
  for (const change of [null, (stage) => stage.sync(note(PLAIN.replace("Fix", "Repair")))]) {
    const reply = deferred();
    const stage = await at("disk", note(PLAIN), { preview: (report, call) => (call === 1 ? reply.promise.then(() => report) : report) });
    await press(stage, "Enter");
    assert.equal(screen(stage).message, "Launches when the check passes · Esc cancels");
    if (change) change(stage);
    await settle();
    reply.resolve();
    await settle();
    assert.equal(stage.writes.length, change ? 0 : 1);
  }
});

test("the TODO question is about the target, and holds only for what it showed", async () => {
  const contents = note(`${PLAIN}\n\t- TODO: pick a host`);
  const ask = async () => {
    const stage = await at("disk", contents, { todos: true });
    assert.match(screen(stage).message, /1 TODO in this task/);
    openedModals.length = 0;
    await press(stage, "Enter");
    assert.equal(openedModals.length, 1);
    return stage;
  };
  const answer = async (yes) => {
    pressKey(openedModals[0], yes ? "y" : "n");
    await settle();
  };
  const armed = await ask();
  await answer(true);
  assert.deepEqual(armed.writes, [contents.replace(PLAIN, ARMED + fence("#plan"))]);
  const kept = await ask();
  await answer(false);
  assert.deepEqual(kept.writes, []);
  // The question is never about text that is already old.
  const old = await at("disk", contents, { todos: true });
  openedModals.length = 0;
  old.disk.text = contents.replace("a host", "a port");
  await press(old, "Enter");
  assert.equal(openedModals.length, 0);
  assert.equal(screen(old).message, "This note changed. Check and press Enter again.");
  // Another TODO arrives while the question is open.
  const changed = await ask();
  changed.disk.text = contents.replace("a host", "two hosts");
  await answer(true);
  assert.deepEqual(changed.writes, []);
  assert.equal(screen(changed).message, "This note changed. Check and press Enter again.");
});

test("Edit opens the target's note with the caret in the recipe", async () => {
  for (const where of ["disk", "editor", "same"]) {
    // A saved recipe is not touched, only shown.
    const saved = await at(where, note(PLAIN + fence("#plan")));
    await press(saved, "e");
    assert.deepEqual(saved.writes, [], where);
    assert.deepEqual(saved.editor.getCursor(), { line: 5, ch: 1 });
    assert.deepEqual(saved.log.filter(([name]) => name === "open note"), where === "same" ? [] : [["open note", PATH]]);
    assert.equal(saved.picker.pickerOpen, false);

    // Taking the request back is one write, before the note opens.
    const armed = await at(where, note(ARMED + fence("#plan")));
    await press(armed, "g", "e");
    assert.equal(armed.writes.length, 1);
    assert.ok(armed.editor.getValue().startsWith(note(PLAIN + fence("#grill #plan"))));
    assert.deepEqual(armed.editor.getCursor(), { line: 5, ch: 1 });
    sourceIsUntouched(armed);
  }
  // CRLF on disk, plain lines in the editor.
  const crlf = await at("disk", note(PLAIN + fence("#plan")).replaceAll("\n", "\r\n"));
  await press(crlf, "e");
  assert.deepEqual(crlf.editor.getCursor(), { line: 5, ch: 1 });
  // A tab that won't open leaves the caret where it was.
  const stuck = await at("disk", note(PLAIN + fence("#plan")), { opens: false });
  await press(stuck, "e");
  assert.deepEqual([stuck.editor.getCursor(), stuck.source.editor.getCursor()], [{ line: 0, ch: 0 }, { line: 0, ch: 0 }]);
});

test("the agents of the target are read from its own line and note", async () => {
  const contents = note(linked(["abc-12"]) + fence("#plan"));
  const agents = { notes: { "abc-12": agentNote("review") } };
  const stage = await at("disk", contents, { agents });
  assert.match(screen(stage).runs[0], /^✓ Review/);
  assert.equal(screen(stage).place, "In login");
  await press(stage, "Enter");
  const [card] = stage.agents.opened;
  assert.deepEqual([card.path, card.text], [PATH, linked(["abc-12"])]);
  // The card asked for changes, which another process wrote to the file.
  stage.agents.close(() => { stage.disk.text = note(linked(["abc-12"], { armed: true }) + fence("#plan")); });
  await settle();
  assert.match(screen(stage).status, /^◌ Armed again/);
  await press(stage, "x");
  assert.deepEqual(stage.writes, [contents]);

  const again = await at("disk", contents, { agents });
  await press(again, "n", "g", "Enter");
  assert.deepEqual(again.writes, [note(`${linked(["abc-12"]).replace(" ^", " #agent ^")}${fence("#grill #plan")}`)]);
  // The run starts again between the check and the write.
  let late = null;
  late = await at("disk", contents, { agents, process: () => { late.agents.notes["abc-12"] = agentNote("running"); } });
  await press(late, "n", "Enter");
  assert.deepEqual(late.writes, []);
  assert.equal(late.picker.taskCardAgent.face, "run");
});

test("the note under the card, not the target's, decides that the card is gone", async () => {
  const stage = await at("editor", note(linked(["abc-12"])), { agents: { notes: { "abc-12": agentNote("running") } } });
  await press(stage, "Enter");
  stage.agents.close();
  await settle();
  assert.equal(stage.picker.pickerOpen, true);
  stage.leaves[0].view.file = { path: "agents/2026/abc-12.md" };
  for (const handler of [...stage.emitters.open]) handler(stage.leaves[0].view.file);
  assert.equal(stage.picker.pickerOpen, false);
});

test("a target closed underneath takes the card with it", async () => {
  // The card never opens on a link to a closed task.
  const plain = await at("disk", note(PLAIN));
  plain.sync(note(PLAIN.replace("[ ]", "[x]")));
  await settle();
  assert.deepEqual([plain.picker.pickerOpen, notices.at(-1)], [false, "This task is closed now"]);

  const done = note(linked(["abc-12"], { status: "x" }) + fence("#plan"));
  const stage = await at("disk", note(linked(["abc-12"]) + fence("#plan")), { agents: { notes: { "abc-12": agentNote("accepted") } } });
  stage.sync(done);
  await settle();
  assert.equal(screen(stage).acts.length, 1);
  await press(stage, "e", "n", "x");
  assert.deepEqual(stage.writes, []);
  await press(stage, "Escape");
  assert.equal(stage.picker.pickerOpen, false);
});

test("several targets, and links that resolve to one task", () => {
  const several = openCard({ contents: note(PLAIN), link: { ids: ["login", "other"] } });
  assert.deepEqual([agentRow(several).enabled, agentRow(several).unavailableReason],
    [false, "Pick one task, or press g to tag them all"]);
  several.key("a");
  assert.equal(several.picker.stage, "task-card");
  const twice = openCard({ contents: note(PLAIN), link: { ids: ["login", "login"] } });
  assert.equal(agentRow(twice).enabled, true);
});

test("the preview and the write name the target, not the note with the link", () => {
  const { taskCardAgentTargetFromSession, taskCardAgentAvailability } = helpers;
  const target = { path: PATH, content: note(PLAIN), line: 3, rawLine: PLAIN, blockId: "login" };
  const session = { type: "linked", valid: true, targets: [target] };
  const { ok, target: found } = taskCardAgentTargetFromSession(session, { filePath: "daily/today.md", lineText: "- [[x]]", cursorLine: 9 });
  assert.deepEqual([ok, found.path, found.line, found.rawLine, found.blockId], [true, PATH, 3, PLAIN, "login"]);
  assert.equal(taskCardAgentAvailability({ ...session, type: "counted" }).available, false);
  const closed = { ...target, rawLine: PLAIN.replace("[ ]", "[x]") };
  assert.equal(taskCardAgentAvailability({ ...session, targets: [closed] }).unavailableReason, "Reopen the task to launch an agent");
});
