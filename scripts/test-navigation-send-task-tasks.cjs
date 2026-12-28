// `+` in the Send task to… picker (252c, 253, 643): the tasks of a note and
// their drawers, block IDs for the tasks that need one, the question about
// Today, and filing a project's own task.
const assert = require("node:assert/strict");
const test = require("node:test");
const {
  FILED, MERGED, bob, helpers, scene, settle, tick, vault,
} = require("./send-task-picker-harness.cjs");

const rest = () => tick(helpers.SEND_TASK_PREVIEW_SETTLE_MS + 40).then(settle);
const recorded = (name) => ({
  preview: async () => ({ ok: true, report: bob.merges[name] }), demote: bob.demotions[name],
});
const lineOf = (text, part) => text.split("\n").find((line) => line.includes(part));

// Merging into "Order the seeds", which had no block ID. Its ID is the one the
// user accepts, so bob's part starts from there.
const SEEDS = "- [ ] #task Order the seeds";
const TIDY = "- [ ] #task Tidy the desk";
const WITH_ID = vault["garden.md"].replace(SEEDS, `${SEEDS} ^order-seeds`);
const INTO_SEEDS = Object.freeze({
  "garden.md": WITH_ID.replace("^order-seeds\n", "^order-seeds\n\t- [ ] Try the noodle place\n"),
  "dev.md": FILED["dev.md"],
});

test("+ lists the open tasks of a note in bob's order", async () => {
  const world = scene();
  const ui = await world.open();
  await ui.type("garden+");
  assert.equal(ui.chip(), "garden › task");
  assert.deepEqual(ui.rows(), [
    "Plant the beds · merge", "Water the beds · merge", "Fix the gate · merge",
    "Paint the gate · merge", "Order the seeds · merge",
  ]);
  assert.equal(ui.hints(), "↵Merge it | #tabDrawers | ⌫Back | escBack");
  assert.equal(ui.picker.inputEl.getAttribute("placeholder"), "Filter tasks, or type # for a drawer");
  // One answer holds them all, so typing asks nothing more.
  await ui.type("bed");
  assert.deepEqual(ui.rows(), ["Plant the beds · merge", "Water the beds · merge"]);
  await ui.type("someday gate");
  assert.deepEqual(ui.rows(), ["Fix the gate · merge", "Paint the gate · merge"]);
  await ui.type("zzz");
  assert.equal(ui.empty(), "No task matches “zzz”");
  await ui.key("Enter");
  assert.deepEqual(world.calls, [["places", "garden.md", ""]]);
  // The ID that was typed in full comes first.
  await ui.type("water");
  assert.equal(ui.selected(), "Water the beds");
  await ui.key("Escape");
  assert.deepEqual([ui.chip(), ui.picker.inputEl.value], ["", "garden"]);
});

test("+ in an empty box looks in this note, without the tasks being sent", async () => {
  const ui = await scene().open(2);
  await ui.type("+");
  assert.equal(ui.chip(), "dev › task");
  assert.deepEqual(ui.rows(), ["Wait for the disk · merge", "Paper · merge"]);
  const other = await scene({ sourcePath: "garden.md", task: "Order the seeds" }).open();
  await other.type("+seeds");
  assert.equal(other.empty(), "No task matches “seeds”");
  await other.type("");
  assert.equal(other.rows().length, 4);
});

test("a note without other tasks says so, and so does one that holds none", async () => {
  const world = scene();
  const ui = await world.open();
  await ui.type("sase+");
  assert.equal(ui.empty(), "sase has no other open tasks");
  await ui.key("Escape");
  await ui.type("dev_empty+");
  assert.deepEqual([ui.chip(), ui.empty()], ["dev_empty › note", "dev_empty has no notes to file under"]);
  await ui.key("Escape");
  const asked = world.calls.length;
  await ui.type("essay+");
  assert.deepEqual([ui.chip(), ui.empty()], ["", "essay holds no tasks. Type # for a section."]);
  await ui.key("Enter");
  assert.equal(world.calls.length, asked);
});

test("Enter merges into the task, and the cursor lands on the new requirement", async () => {
  const world = scene({ writes: MERGED });
  const ui = await world.open();
  await ui.type("garden+beds");
  await ui.key("Enter");
  assert.deepEqual(world.ran("apply"), [
    ["apply", [{ path: "dev.md", blockId: "noodle" }], { path: "garden.md", blockId: "beds" }],
  ]);
  await tick(80);
  assert.equal(world.activePath(), "garden.md");
  assert.equal(world.cursorLine(), "\t- [ ] Try the noodle place");
  assert.equal(ui.picker.pickerOpen, false);
});

test("an Enter that comes before the tasks do counts only for a typed ID", async () => {
  for (const [text, filed] of [["beds", 1], ["bed", 0], ["", 0]]) {
    let release;
    const world = scene({ writes: MERGED, places: () => new Promise((resolve) => {
      release = () => resolve({ ok: true, report: bob.tasks.garden });
    }) });
    const ui = await world.open();
    await ui.type(`garden+${text}`);
    assert.equal(ui.empty(), "Looking for tasks…");
    await ui.key("Enter");
    release();
    await settle();
    assert.equal(world.ran("apply").length, filed, text);
    assert.equal(world.ran("places").length, 1);
  }
});

test("typing on while bob lists the tasks asks only once", async () => {
  const waiting = [];
  const world = scene({ places: (request) => new Promise((resolve) => waiting.push(() =>
    resolve({ ok: true, report: request.text ? bob.drawers["garden:beds"].sho : bob.tasks.garden }))) });
  const ui = await world.open();
  for (const text of ["garden+", "b", "be", "beds#sho"]) await ui.type(text);
  assert.equal(waiting.length, 1);
  waiting.shift()();
  await settle();
  // `#` came before the tasks did, so it opens the drawers now.
  assert.equal(ui.chip(), "Plant the beds › drawer");
  assert.equal(ui.picker.inputEl.value, "sho");
  waiting.shift()();
  await settle();
  assert.deepEqual(ui.rows(), ["SHOPS · file here", "Sho · can't file here"]);
});

test("# on a task lists its drawers, and Enter files in one", async () => {
  const world = scene(recorded("drawer"));
  const ui = await world.open();
  await ui.type("garden+beds#");
  assert.equal(ui.chip(), "Plant the beds › drawer");
  assert.deepEqual(ui.rows(), ["SHOPS · file here"]);
  assert.equal(ui.hints(), "↵File it | ⌫Back | escBack");
  await rest();
  assert.deepEqual(ui.strip(), ["Plant the beds › SHOPS", "- Try the noodle place", "- 2 notes copied",
    "The task here is cancelled and links to that task."]);
  assert.deepEqual(world.ran("preview")[0][2], { path: "garden.md", blockId: "beds", drawer: "SHOPS" });
  // A drawer that another task has, and a name that no task has.
  await ui.type("tools");
  assert.deepEqual(ui.rows(), ["TOOLS · new drawer"]);
  await ui.type("paint");
  assert.deepEqual(ui.rows(), ["Paint · new drawer"]);
  // One step back at a time.
  await ui.key("Escape");
  assert.deepEqual([ui.chip(), ui.picker.inputEl.value], ["garden › task", "beds"]);
  await ui.key("Escape");
  assert.deepEqual([ui.chip(), ui.picker.inputEl.value], ["", "garden"]);
});

test("a new drawer that is nearly the task's own needs quotes", async () => {
  const world = scene(recorded("new_drawer"));
  const ui = await world.open();
  await ui.type("garden+beds#Sho");
  assert.deepEqual(ui.rows(), ["SHOPS · file here", "Sho · can't file here"]);
  await ui.key("ArrowDown");
  await ui.key("Enter");
  assert.equal(ui.status(), 'did you mean #shops? write #"Sho" to create Sho');
  assert.deepEqual(world.ran("preview"), []);
  await ui.type('"Sho"');
  assert.deepEqual(ui.rows(), ["SHOPS · file here", "Sho · new drawer"]);
  await ui.key("ArrowDown");
  await rest();
  assert.deepEqual(world.ran("preview")[0][2], { path: "garden.md", blockId: "beds", drawer: "Sho" });
  assert.deepEqual(ui.strip().slice(0, 2), ["Plant the beds › PAINT", "new drawer"]);
});

test("Tab opens the drawers of the row that the arrow keys chose", async () => {
  const ui = await scene({ places: async ({ text }) => ({
    ok: true, report: text ? { ok: true, candidates: [] } : bob.tasks.garden,
  }) }).open();
  await ui.type("garden+");
  await ui.key("ArrowDown");
  await ui.key("Tab");
  assert.equal(ui.chip(), "Water the beds › drawer");
  assert.equal(ui.empty(), "No drawers yet. Type a name for a new one.");
  await ui.key("Escape");
  assert.equal(ui.selected(), "Water the beds");
  // A typed ID beats the highlight for #, as in the list of notes.
  await ui.type("beds#");
  assert.equal(ui.chip(), "Plant the beds › drawer");
});

test("a # that finds no task, or one without an ID, leaves nothing for Enter", async () => {
  const world = scene();
  const ui = await world.open();
  await ui.type("garden+zzz#shops");
  assert.deepEqual([ui.chip(), ui.empty()], ["garden › task", "No task matches “zzz”"]);
  await ui.key("Enter");
  await ui.type("seeds#");
  assert.equal(ui.empty(), "“Order the seeds” has no block ID yet, so bob can't list its drawers. " +
    "Enter merges into the task.");
  await ui.key("Enter");
  assert.deepEqual(world.ran("preview"), []);
  await ui.type("seeds");
  assert.deepEqual(ui.rows(), ["Order the seeds · merge"]);
});

test("a notebook lists its notes, and any task can go beneath one", async () => {
  const world = scene({ ...recorded("note_bullet"), task: "Tidy the desk" });
  const ui = await world.open();
  await ui.type("dev_ideas+");
  assert.equal(ui.chip(), "dev_ideas › note");
  assert.deepEqual(ui.rows(), ["Old note · file here", "First idea · file here"]);
  assert.equal(ui.hints(), "↵File it | ⌫Back | escBack");
  await rest();
  assert.equal(ui.strip()[0], "📓 Ideas lab › ^old");
  assert.deepEqual(world.ran("preview")[0].slice(1), [
    [{ path: "dev.md", key: "dev.md@7d6eef53" }], { path: "dev_ideas.md", blockId: "old" },
  ]);
  await ui.type("old#");
  assert.equal(ui.empty(), "Only a task has drawers");
});

test("a task that waits on this one is a reason to ask twice", async () => {
  const world = scene({ ...recorded("task_waits"), task: "^disk" });
  const ui = await world.open();
  await ui.type("garden+beds");
  await rest();
  const waits = "“Wait for the disk” now waits on “Plant the beds”";
  assert.deepEqual(ui.strip(), ["Plant the beds", "- [ ] Buy a disk",
    "The task here is cancelled and links to that task.", `⚠ ${waits}`,
    "⌥↵ “Wait for the disk” (dev.md:13) depends on ^disk — merging it still works"]);
  await ui.key("Enter", { altKey: true });
  assert.equal(ui.status(), bob.demotions.task_waits.error.message);
  assert.deepEqual(world.ran("applyDemote"), []);
  await ui.key("Enter");
  assert.equal(ui.status(), `Enter again to merge: ${waits}`);
  assert.equal(ui.hints(), "↵Merge it | escDon't");
  assert.deepEqual(world.ran("apply"), []);
});

// ---- Alt+Enter

const ALT = { altKey: true };
const DEMOTED = {
  "garden.md": vault["garden.md"].replace("\t- Sun from noon",
    [...bob.demotions.task.rows, "\t- **Notes**", "\t\t- Sun from noon"].join("\n")),
  "dev.md": vault["dev.md"].replace(/- \[ \] #task Try the noodle place[^]*?(?=- \[ \] #task Buy)/, ""),
};

test("Alt+Enter uses the highlighted owner's demotion preview and follows the new row with Undo", async () => {
  const world = scene({ ...recorded("task"), demoted: DEMOTED });
  let undo;
  world.plugin.showGuardedUndoNotice = (message, restores) => { undo = { message, restores }; };
  const ui = await world.open();
  await ui.type("garden+beds");
  await rest();
  assert.equal(ui.strip().at(-1), "⌥↵ make it a requirement · keeps ^noodle");
  const args = [{ path: "dev.md", blockId: "noodle" }, { path: "garden.md", blockId: "beds" }];
  assert.deepEqual(world.ran("save"), []);
  assert.deepEqual(world.ran("checkDemote"), [["checkDemote", ...args]]);
  await ui.key("Enter", { ...ALT, repeat: true });
  assert.deepEqual(world.ran("applyDemote"), []);
  await ui.key("Enter", ALT);
  assert.equal(world.ran("checkDemote").length, 1);
  assert.deepEqual(world.ran("applyDemote"), [["applyDemote", ...args]]);
  assert.deepEqual(world.ran("apply"), []);
  assert.equal(ui.picker.pickerOpen, false);
  assert.equal(world.activePath(), "garden.md");
  assert.equal(world.cursorLine(), bob.demotions.task.rows[0]);
  assert.match(undo.message, /Made \^noodle a requirement of Plant the beds/);
  assert.equal(await world.plugin.restoreGuardedSnapshots(undo.restores), true);
  for (const name of Object.keys(DEMOTED)) assert.equal(world.views.get(name).editor.getValue(), vault[name]);
});

test("Alt+Enter never files a note, moves, merges a count or treats a notebook entry as a task", async () => {
  for (const [query, count, task] of [
    ["sase"], ["travel#ideas"], ["garden+beds#"], ["dev_ideas"], ["dev_ideas+"],
    ["garden+beds", 1], ["garden+beds", 3, "^paper"],
  ]) {
    const world = scene({ ...recorded("task"), task });
    const ui = await world.open(count);
    await ui.type(query);
    await rest();
    assert.ok(ui.rows().length > 0, query);
    assert.doesNotMatch(ui.strip().join(" "), /⌥↵/);
    await ui.key("Enter", ALT);
    for (const name of ["checkDemote", "applyDemote", "apply"]) assert.deepEqual(world.ran(name), [], query);
    assert.deepEqual(world.moves, []);
    assert.equal(ui.picker.pickerOpen, true);
    ui.picker.close();
  }
});

test("Enter merges without waiting for a pending demotion, even if it will be refused", async () => {
  let release;
  const world = scene({ writes: MERGED, demote: bob.demotions.task, checkDemote: () =>
    new Promise((resolve) => { release = resolve; }) });
  const ui = await world.open();
  await ui.type("garden+beds");
  await rest();
  await ui.key("Enter");
  assert.equal(world.ran("apply").length, 1);
  assert.deepEqual(world.ran("applyDemote"), []);
  release({ ok: false, message: "Too late" });
  await settle();
  assert.equal(ui.picker.pickerOpen, false);
});

test("a missing demotion API explains Alt+Enter and leaves Enter available", async () => {
  const world = scene({ writes: MERGED });
  const ui = await world.open();
  await ui.type("garden+beds");
  await rest();
  assert.match(ui.strip().at(-1), /^⌥↵ Update Bob Ledger Tools/);
  await ui.key("Enter", ALT);
  assert.match(ui.status(), /Update Bob Ledger Tools/);
  assert.doesNotMatch(ui.strip().join(" "), /Update Bob Ledger Tools/);
  assert.deepEqual(world.ran("apply"), []);
  await ui.key("Enter");
  assert.equal(world.ran("apply").length, 1);
});

test("Esc during an Alt+Enter check stops the write and a late answer cannot follow the highlight", async () => {
  let release;
  const world = scene({ demote: bob.demotions.task, checkDemote: (report) =>
    new Promise((resolve) => { release = () => resolve({ ok: true, report }); }) });
  const ui = await world.open();
  await ui.type("garden+");
  await ui.key("Enter", ALT);
  assert.equal(ui.status(), "Checking…");
  await ui.key("Escape");
  await ui.key("ArrowDown");
  release();
  await settle();
  assert.equal(ui.selected(), "Water the beds");
  assert.doesNotMatch(ui.strip().join(" "), /⌥↵/);
  assert.deepEqual(world.ran("applyDemote"), []);
  assert.deepEqual(world.ran("apply"), []);
  ui.picker.close();
});

test("a quick Alt+Enter checks only the requested task and shows every drop and rename before filing", async () => {
  const demote = {
    ...bob.demotions.task,
    home: { ...bob.demotions.task.home, block_id: "noodle-1" },
    renamed_block_ids: [{ old_block_id: "noodle", new_block_id: "noodle-1" }],
    dropped: [{ kind: "schedule", name: "scheduled", value: "2027-01-06" },
      { kind: "type", name: "type", value: "test" }],
  };
  let send;
  const world = scene({ demote,
    places: () => new Promise((resolve) => { send = () => resolve({ ok: true, report: bob.tasks.garden }); }),
    applyDemote: async () => ({ ok: false, code: "locked", message: "Vault busy" }),
  });
  const ui = await world.open();
  await ui.type("garden+beds");
  await ui.key("Enter", ALT);
  send();
  await settle();
  assert.equal(ui.strip().at(-1), "⌥↵ make it a requirement · ^noodle → ^noodle-1 · drops Jan 6 and type test");
  assert.match(ui.status(), /Alt\+Enter/);
  assert.deepEqual(world.ran("applyDemote"), []);
  await ui.key("Enter", ALT);
  assert.equal(ui.status(), "Vault busy");
  assert.equal(world.ran("applyDemote").length, 1);
  assert.deepEqual(world.ran("apply"), []);
});

test("a stale demotion is never written, and moving to a drawer clears the shortcut", async () => {
  const world = scene(recorded("task"));
  const ui = await world.open();
  await ui.type("garden+beds");
  await rest();
  const path = "garden.md";
  world.disk.set(path, vault[path] + "\nEdit before Obsidian's reload\n");
  await ui.key("Enter", ALT);
  assert.match(ui.status(), /notes changed/i);
  assert.deepEqual(world.ran("applyDemote"), []);
  await ui.key("Tab");
  assert.doesNotMatch(ui.strip().join(" "), /⌥↵/);
  assert.deepEqual(world.ran("apply"), []);
});

test("missing IDs stay in the Alt+Enter flow and are taken back when bob refuses", async () => {
  const world = scene({ task: "Tidy the desk", demote: bob.demotions.task_waits });
  const ui = await world.open();
  await ui.type("garden+seeds");
  await ui.key("Enter", ALT);
  assert.equal(ui.chip(), "garden › block ID 1 of 2");
  await ui.key("Enter");
  await ui.key("Enter");
  assert.deepEqual(world.ran("checkDemote"), [["checkDemote",
    { path: "dev.md", blockId: "tidy-desk" }, { path: "garden.md", blockId: "order-seeds" }]]);
  assert.equal(ui.status(), bob.demotions.task_waits.error.message);
  assert.deepEqual(world.ran("apply"), []);
  assert.deepEqual(world.ran("applyDemote"), []);
  assert.equal(world.editor.getValue(), vault["dev.md"]);
  assert.equal(world.disk.get("garden.md"), vault["garden.md"]);
});

// ---- Block IDs

test("a task without an ID gets one first, and only then does bob check", async () => {
  const world = scene({ writes: INTO_SEEDS });
  const ui = await world.open();
  await ui.type("garden+seeds");
  await rest();
  assert.deepEqual(ui.strip(),
    ["This one has no block ID yet. Enter or ⌥↵ suggests one, and then bob checks."]);
  await ui.key("Enter");
  assert.equal(ui.chip(), "garden › block ID");
  assert.equal(ui.picker.inputEl.value, "order-seeds");
  assert.deepEqual(ui.rows(), ["^order-seeds · add this ID"]);
  assert.equal(ui.hints(), "↵Add it and check | ⌫Back | escBack");
  // Nothing is written until the ID is accepted, and a bad one never is.
  for (const [text, reason] of [["no spaces", /./], ["water", /already|in use|exists/i], ["", /./]]) {
    await ui.type(text);
    assert.match(ui.rows()[0], /can't use this$/, text);
    await ui.key("Enter");
    assert.match(ui.status(), reason, text);
  }
  assert.deepEqual([world.disk.get("garden.md"), world.ran("preview")], [vault["garden.md"], []]);
  await ui.type("order-seeds");
  await ui.key("Enter");
  assert.deepEqual(world.ran("apply").map((call) => call[2]),
    [{ path: "garden.md", blockId: "order-seeds" }]);
  await tick(80);
  assert.equal(world.disk.get("garden.md"), INTO_SEEDS["garden.md"]);
  assert.equal(world.activePath(), "garden.md");
});

test("Undo takes the new ID away too", async () => {
  const world = scene({ writes: INTO_SEEDS });
  const ui = await world.open();
  let undo = null;
  world.plugin.showGuardedUndoNotice = (message, restores) => { undo = restores; };
  await ui.type("garden+seeds");
  await ui.key("Enter");
  await ui.key("Enter");
  await tick(80);
  assert.equal(await world.plugin.restoreGuardedSnapshots(undo), true);
  assert.equal(world.views.get("garden.md").editor.getValue(), vault["garden.md"]);
  assert.equal(world.views.get("dev.md").editor.getValue(), vault["dev.md"]);
});

test("each task that needs an ID gets a step, and Esc goes back through them", async () => {
  const world = scene({ writes: INTO_SEEDS, task: "Tidy the desk", preview: async () =>
    ({ ok: false, code: "merge_source_closed", message: "no" }) });
  const ui = await world.open();
  await ui.type("garden+seeds");
  await rest();
  assert.deepEqual(ui.strip(),
    ["2 tasks here have no block ID yet. Enter or ⌥↵ suggests them, and then bob checks."]);
  await ui.key("Enter");
  assert.deepEqual([ui.chip(), ui.picker.inputEl.value], ["garden › block ID 1 of 2", "tidy-desk"]);
  assert.equal(ui.hints(), "↵Next ID | ⌫Back | escBack");
  await ui.type("desk");
  await ui.key("Enter");
  assert.deepEqual([ui.chip(), ui.picker.inputEl.value], ["garden › block ID 2 of 2", "order-seeds"]);
  await ui.key("Escape");
  assert.deepEqual([ui.chip(), ui.picker.inputEl.value], ["garden › block ID 1 of 2", "desk"]);
  await ui.key("Escape");
  assert.deepEqual([ui.chip(), ui.selected()], ["garden › task", "Order the seeds"]);
  assert.deepEqual(world.ran("save"), []);
  // Again, up to bob's answer. A refusal takes both IDs away.
  let seen = null;
  const { preview } = world.plugin.app.plugins.plugins["bob-ledger-tools"].api.taskMerge;
  world.plugin.app.plugins.plugins["bob-ledger-tools"].api.taskMerge.preview = async (sources, into) => {
    seen = [sources, into, world.disk.get("dev.md"), world.disk.get("garden.md")];
    return preview(sources, into);
  };
  for (let step = 0; step < 3; step += 1) await ui.key("Enter");
  assert.deepEqual(seen, [
    [{ path: "dev.md", blockId: "tidy-desk" }], { path: "garden.md", blockId: "order-seeds" },
    vault["dev.md"].replace(TIDY, `${TIDY} ^tidy-desk`), WITH_ID,
  ]);
  assert.deepEqual([ui.status(), ui.chip()], ["no", "garden › task"]);
  assert.deepEqual([world.editor.getValue(), world.disk.get("garden.md")],
    [vault["dev.md"], vault["garden.md"]]);
  // The next Enter starts with the suggestions again.
  await ui.key("Enter");
  assert.equal(ui.chip(), "garden › block ID 1 of 2");
});

test("two tasks of one note never get the same ID", async () => {
  const twice = `${vault["dev.md"].replace(TIDY, `${TIDY}\n${TIDY}`)}`;
  const world = scene({ task: "Tidy the desk" });
  world.change("dev.md", twice);
  world.editor.content = twice;
  const ui = await world.open(1);
  await ui.type("garden+beds");
  await ui.key("Enter");
  const first = ui.picker.inputEl.value;
  await ui.key("Enter");
  assert.equal(ui.chip(), "garden › block ID 2 of 2");
  assert.notEqual(ui.picker.inputEl.value, first);
  await ui.type(first);
  assert.match(ui.rows()[0], /can't use this$/);
});

test("the question keeps the new ID, and turning it down takes it away", async () => {
  const world = scene({ writes: INTO_SEEDS, report: { warnings: [{ message: "look" }] } });
  const ui = await world.open();
  const ask = async () => {
    await ui.type("seeds");
    await ui.key("Enter");
    await ui.key("Enter");
    assert.equal(ui.status(), "Enter again to merge: look");
    assert.equal(world.disk.get("garden.md"), WITH_ID);
  };
  await ui.type("garden+");
  for (const leave of [
    () => ui.key("Escape"), () => ui.key("ArrowDown"), () => ui.type("beds"),
  ]) {
    await ask();
    await leave();
    assert.equal(ui.status(), "");
    assert.equal(world.disk.get("garden.md"), vault["garden.md"]);
  }
  await ask();
  await ui.key("Enter");
  assert.equal(world.ran("apply").length, 1);
  assert.equal(world.disk.get("garden.md"), INTO_SEEDS["garden.md"]);
});

test("Esc while bob checks, and closing, take the ID away", async () => {
  for (const stop of ["Escape", "close"]) {
    let release;
    const world = scene({ writes: INTO_SEEDS, preview: (report) => new Promise((resolve) => {
      release = () => resolve({ ok: true, report });
    }) });
    const ui = await world.open();
    await ui.type("garden+seeds");
    await ui.key("Enter");
    await ui.key("Enter");
    assert.deepEqual([ui.status(), world.disk.get("garden.md")], ["Checking…", WITH_ID]);
    if (stop === "close") ui.picker.close();
    else await ui.key(stop);
    release();
    await settle();
    assert.equal(world.disk.get("garden.md"), vault["garden.md"], stop);
    assert.deepEqual(world.ran("apply"), []);
  }
});

test("an unknown result keeps the ID, because bob may have linked it", async () => {
  const world = scene({ writes: INTO_SEEDS,
    apply: async () => ({ ok: false, code: "timeout", message: "timed out" }) });
  const ui = await world.open();
  await ui.type("garden+seeds");
  await ui.key("Enter");
  await ui.key("Enter");
  assert.match(ui.status(), /result is unknown/);
  assert.equal(world.disk.get("garden.md"), WITH_ID);
});

test("a task that changed since the list came is not given an ID", async () => {
  const world = scene();
  const ui = await world.open();
  await ui.type("garden+seeds");
  world.change("garden.md", vault["garden.md"].replace(SEEDS, `${SEEDS} for spring`));
  await ui.key("Enter");
  assert.equal(ui.chip(), "garden › task");
  assert.equal(ui.status(), "“Order the seeds” changed since the picker listed it. Pick it again.");
  assert.equal(world.ran("places").length, 2);
  // Between the suggestion and Enter.
  const late = scene();
  const other = await late.open();
  await other.type("garden+seeds");
  await other.key("Enter");
  const text = vault["garden.md"].replace(SEEDS, `${SEEDS} for spring`);
  late.change("garden.md", text);
  await other.key("Enter");
  assert.equal(other.status(), "Could not add ^order-seeds, so nothing was changed.");
  assert.deepEqual([late.disk.get("garden.md"), late.ran("preview")], [text, []]);
});

// ---- Today

test("a link that leaves Today can go to the task, after one question", async () => {
  const offers = bob.merges.task_today.merges[0].offers;
  for (const [picks, checks] of [[[{ key: offers[0].key, n: 1 }], 2], [[], 1], [null, 1]]) {
    const world = scene({ ...recorded("task_today"), sourcePath: "garden.md", task: "^water",
      apply: async () => ({ ok: false, code: "locked", message: "The vault is busy" }) });
    const asked = [];
    world.plugin.pickSuccessorOffers = async (model, options) => {
      asked.push([JSON.stringify(model), options]);
      return picks && { picks };
    };
    const { taskMerge } = world.plugin.app.plugins.plugins["bob-ledger-tools"].api;
    const given = [];
    for (const name of ["preview", "apply"]) {
      const run = taskMerge[name];
      taskMerge[name] = async (sources, into, options) => {
        given.push([name, name === "apply" ? options : options.picks || []]);
        return run(sources, into, options);
      };
    }
    const ui = await world.open();
    await ui.type("+beds");
    await rest();
    assert.deepEqual(ui.strip().slice(-3), ["“Water the beds” leaves GARDEN",
      "Enter asks whether “Plant the beds” takes its place there.",
      "⌥↵ A Pomodoro links to ^water (2026/20261224.md:7) — merging it still works"]);
    await ui.key("Enter");
    assert.equal(asked.length, 1);
    assert.match(asked[0][0], /GARDEN/);
    assert.deepEqual(asked[0][1], { retarget: false });
    assert.equal(world.ran("preview").length, checks);
    assert.deepEqual(given.at(-1), ["apply", picks || []]);
    assert.equal(ui.status(), "The vault is busy");
  }
});

test("Esc in the picker while it asks about Today files nothing", async () => {
  let answer;
  const world = scene({ ...recorded("task_today"), sourcePath: "garden.md", task: "^water" });
  world.plugin.pickSuccessorOffers = () => new Promise((resolve) => { answer = resolve; });
  const ui = await world.open();
  await ui.type("+beds");
  await ui.key("Enter");
  ui.picker.close();
  answer({ picks: [] });
  await settle();
  assert.deepEqual(world.ran("apply"), []);
});

// ---- A project's own task

test("a project's own task can be filed or merged, and never moved", async () => {
  const world = scene({ ...recorded("task_project"), sourcePath: "garden_fence.md", task: "^prj" });
  const ui = await world.open();
  assert.equal(ui.picker.subtitleEl.textContent,
    "Mend the fence · a project's own task can't move");
  assert.deepEqual(ui.groups(), ["Becomes a note"]);
  assert.deepEqual(world.moves, []);
  await ui.type("garden+beds");
  await rest();
  assert.equal(ui.strip()[0], "Plant the beds");
  assert.deepEqual(ui.strip().slice(-2), ["⚠ Cancels the project “Mend the fence”",
    "⌥↵ ^prj is a project — merging it still works"]);
  await ui.key("Enter");
  assert.equal(ui.status(), "Enter again to merge: cancels the project “Mend the fence”");
  assert.deepEqual(world.ran("apply"), []);
});

test("only a caller that files gets a project's own task", () => {
  const { discoverMovableObsidianTaskTargets: discover } = helpers;
  const text = vault["garden_fence.md"];
  const line = text.split("\n").findIndex((row) => row.includes("^prj"));
  const refused = discover(text, line, 0);
  assert.deepEqual([refused.valid, refused.error], [false, "Project lifecycle tasks cannot be moved"]);
  const found = discover(text, line, 0, { filing: true });
  assert.deepEqual([found.valid, found.actualCount, found.moveRefusal],
    [true, 1, "Project lifecycle tasks cannot be moved"]);
  // The move itself still refuses its lines.
  assert.equal(helpers.buildTaskMoveRanges(text, found.targets).valid, false);
  assert.equal(helpers.buildTaskMoveRanges(text, found.targets, { filing: true }).valid, true);
  // A later one is still skipped, and an ordinary task can still move.
  const both = `${lineOf(vault["dev.md"], "^noodle")}\n${lineOf(text, "^prj")}\n${TIDY}`;
  const several = discover(both, 0, 1, { filing: true });
  assert.deepEqual(several.targets.map((target) => target.line), [0, 2]);
  assert.equal(several.moveRefusal, undefined);
});

// ---- The rows on their own

test("a refused task row says why, and a missing reply is a failure", () => {
  const note = { name: "garden", kind: "area" };
  const refused = { ...bob.tasks.garden.candidates[0], disabled_reason: "Two tasks have ^beds" };
  const [row] = helpers.buildSendTaskTaskRows({ note, reply: { candidates: [refused] } }).rows;
  assert.deepEqual([row.disabled, row.reason, row.outcome], [true, "Two tasks have ^beds", "can't file here"]);
  assert.equal(helpers.buildSendTaskTaskRows({ note, reply: { ok: false, message: "`bob` is gone" } }).message,
    "bob is gone");
  assert.equal(helpers.buildSendTaskTaskRows({ note }).ready, false);
});

test("taking IDs out leaves lines alone that changed since", () => {
  const written = [
    { path: "a.md", line: 0, from: "one", text: "one ^one" },
    { path: "a.md", line: 1, from: "two", text: "two ^two" },
    { path: "b.md", line: 0, from: "x", text: "one ^one" },
  ];
  assert.equal(helpers.withoutSendTaskIds("one ^one\r\ntwo! ^two\r\n", "a.md", written), "one\r\ntwo! ^two\r\n");
});
