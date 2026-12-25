// The Send task to… picker (252a, 253, 643) as the user drives it: keys and
// text go in, and the notes on disk come out.
const assert = require("node:assert/strict");
const test = require("node:test");
const {
  BULLET, FILED, FILED_HERE, bob, byClass, helpers, notices, pressKey, scene, settle, tick, vault,
} = require("./send-task-picker-harness.cjs");

test("the first screen names the task, both groups, and what each row does", async () => {
  const ui = await scene().open();
  assert.equal(ui.picker.titleEl.textContent, "Send task to…");
  assert.equal(ui.picker.subtitleEl.textContent, "Try the noodle place · 2 notes");
  assert.deepEqual(ui.groups(), ["Stays a task", "Becomes a note"]);
  assert.equal(ui.picker.inputEl.getAttribute("placeholder"),
    "Filter notes, or type # or + to look inside this note");
  assert.equal(ui.hints(), "↵Move | #tabSections | +Tasks | escClose");
  await ui.type("dev");
  const rows = ui.rows();
  assert.deepEqual(rows.slice(0, 4), [
    "dev_loop · move", "dev_plex_hack_patch · move", "dev_tools_v2 · move",
    "dev · pick a section ›",
  ]);
  assert.ok(rows.includes("dev_ideas · note"));
});

test("a count is in the title, and a drawer is not one of the notes", async () => {
  const several = await scene().open(3);
  assert.equal(several.picker.titleEl.textContent, "Send 4 tasks to…");
  assert.equal(several.picker.subtitleEl.textContent, "Try the noodle place and 3 more · 2 notes");
  const clamped = await scene({ task: "^paper" }).open(2);
  assert.equal(clamped.picker.subtitleEl.textContent,
    "📖 Paper · requested 3; reached end of note");
  const waiting = await scene({ task: "^waiting" }).open();
  assert.equal(waiting.picker.subtitleEl.textContent, "Wait for the disk");
});

test("Enter on a move closes the picker and moves at once, without bob", async () => {
  const world = scene();
  const ui = await world.open();
  await ui.type("dev");
  await ui.key("Enter");
  assert.deepEqual(world.moves, ["dev_loop.md"]);
  assert.equal(ui.picker.pickerOpen, false);
  assert.deepEqual(world.calls, []);
});

test("# files under a new heading in this note, and the cursor lands on the bullet", async () => {
  const world = scene({ writes: FILED_HERE, reloadMs: 120 });
  const ui = await world.open();
  await ui.type("#new thing");
  assert.equal(ui.chip(), "dev › section");
  assert.equal(ui.picker.inputEl.value, "new thing");
  assert.deepEqual(ui.rows(), ["New Thing · new section"]);
  assert.equal(ui.hints(), "↵File it | ⌫Back | escBack");
  await ui.key("Enter");
  assert.deepEqual(world.ran("apply"), [
    ["apply", [{ path: "dev.md", blockId: "noodle" }], { note: "dev.md", section: '"New Thing"' }],
  ]);
  assert.equal(ui.picker.pickerOpen, false);
  await tick(250);
  assert.equal(world.activePath(), "dev.md");
  assert.equal(world.cursorLine(), BULLET);
  assert.equal(notices.at(-1), "Merged 1 task into travel › Ideas");
});

test("the followed task leaves a Ctrl+O jump to the cancelled original", async () => {
  const world = scene();
  const jumps = [];
  world.plugin.enqueueVimJumpContextTransition = async (context, to) => {
    jumps.push([context.origin, to]);
  };
  const ui = await world.open();
  await ui.type("travel#ideas");
  await ui.key("Enter");
  await tick(80);
  assert.equal(world.activePath(), "travel.md");
  assert.equal(world.cursorLine(), BULLET);
  assert.equal(jumps.length, 1);
  const [from, to] = jumps[0];
  assert.equal(FILED["dev.md"].split("\n")[from.line], "- [-] #task Try the noodle place ^noodle");
  assert.deepEqual([from.path, to.path], ["dev.md", "travel.md"]);
});

test("Undo puts back every file, and says a stopped agent stays stopped", async () => {
  const world = scene({ agents: [{ task: "noodle", name: "sase-249", status: "running 12m" }] });
  const ui = await world.open();
  let undo = null;
  world.plugin.showGuardedUndoNotice = (message, restores) => { undo = { message, restores }; };
  await ui.type("travel#ideas");
  await ui.key("Enter");
  assert.equal(ui.status(), "Enter again to file: stops 🤖 sase-249 · running 12m");
  await ui.key("Enter");
  await tick(80);
  assert.equal(undo.message, "Merged 1 task into travel › Ideas\n" +
    "Stopped 🤖 sase-249 · running 12m. Undo won't start it again.");
  assert.deepEqual(undo.restores.map((row) => row.path), Object.keys(FILED));
  assert.equal(await world.plugin.restoreGuardedSnapshots(undo.restores), true);
  // Both notes are open, so Undo goes through their editors.
  for (const name of Object.keys(FILED)) {
    assert.equal(world.views.get(name).editor.getValue(), vault[name]);
  }
});

test("a full name beats the highlight for #, and Tab follows the arrow keys", async () => {
  const ui = await scene().open();
  await ui.type("dev");
  assert.equal(ui.selected(), "dev_loop");
  await ui.type("dev#");
  assert.equal(ui.chip(), "dev › section");
  await ui.key("Escape");

  await ui.type("dev_id");
  await ui.type("dev_id#");
  assert.equal(ui.chip(), "dev_ideas › section");
  await ui.key("Escape");

  await ui.type("dev");
  await ui.key("Tab");
  assert.equal(ui.chip(), "dev › section");
  await ui.key("Escape");
  const places = scene({ places: async () => ({ ok: true, report: { ok: true, candidates: [] } }) });
  const other = await places.open();
  await other.type("dev");
  await other.key("ArrowDown");
  await other.key("Tab");
  assert.equal(other.chip(), "dev_plex_hack_patch › section");
});

test("text and section pasted together open the note that the text names", async () => {
  const ui = await scene().open();
  await ui.type("dev_id#gi");
  assert.equal(ui.chip(), "dev_ideas › section");
  assert.equal(ui.picker.inputEl.value, "gi");
  assert.deepEqual(ui.rows(), ["Git · file here"]);
});

test("Esc, Ctrl+[, and Backspace in an empty box go back one step", async () => {
  const ui = await scene().open();
  await ui.type("dev");
  for (let step = 0; step < 3; step += 1) await ui.key("ArrowDown");
  assert.equal(ui.selected(), "dev");
  for (const [key, modifiers] of [
    ["Escape", {}], ["[", { ctrlKey: true, code: "BracketLeft" }], ["Backspace", {}],
  ]) {
    await ui.key("Enter");
    assert.equal(ui.chip(), "dev › section", key);
    await ui.key(key, modifiers);
    assert.equal(ui.chip(), "", key);
    // Back to the same text and the same row.
    assert.equal(ui.picker.inputEl.value, "dev");
    assert.equal(ui.selected(), "dev");
  }
  // Backspace deletes text, and a held key never runs on into the note.
  await ui.type("dev#f");
  assert.equal((await ui.key("Backspace")).defaultPrevented, false);
  ui.picker.inputEl.value = "";
  await ui.key("Backspace", { repeat: true });
  assert.equal(ui.chip(), "dev › section");
  await ui.key("Escape");
  await ui.key("Escape", { repeat: true });
  assert.equal(ui.picker.pickerOpen, true);
  await ui.key("Escape");
  assert.equal(ui.picker.pickerOpen, false);
});

test("q types in the box and closes from anywhere else", async () => {
  const ui = await scene().open();
  assert.equal(ui.picker.handleCloseKey({ key: "q", target: ui.picker.inputEl }), false);
  const event = { key: "q", target: {}, preventDefault() {}, stopPropagation() {} };
  assert.equal(ui.picker.handleCloseKey(event), true);
  assert.equal(ui.picker.pickerOpen, false);
});

test("the close keys run before the Escape that Modal bound first", () => {
  const { TaskMoveDestinationPickerModal } = helpers;
  const picker = new TaskMoveDestinationPickerModal({}, {}, [], {
    discovery: { actualCount: 1, requestedCount: 1, targets: [] },
  });
  const native = { fn: () => assert.fail("Modal closed the picker") };
  picker.scope = {
    keys: [native],
    register(_modifiers, _key, fn) {
      this.keys.push({ fn });
      return this.keys.at(-1);
    },
  };
  picker.bindCloseKeys();
  const [first, second] = picker.scope.keys;
  assert.equal(second, native);
  assert.equal(first.fn({ key: "x" }), undefined);
  picker.place = { kind: "section", note: { name: "dev" }, text: "", back: null };
  assert.equal(first.fn({ key: "Escape", preventDefault() {}, stopPropagation() {} }), false);
  assert.equal(picker.place, null);
});

test("a # that finds no note leaves nothing for Enter to do", async () => {
  const world = scene({ sourcePath: "mac_inbox.md", task: "#task" });
  const ui = await world.open();
  assert.equal(ui.picker.inputEl.getAttribute("placeholder"), "Filter notes, or type # or + to look inside one");
  await ui.type("#ideas");
  assert.match(ui.empty(), /^This note can't take a filed task\./);
  await ui.key("Enter");
  await ui.type("zzz#ideas");
  assert.equal(ui.empty(), "No note matches “zzz”");
  assert.equal(ui.status(), "");
  await ui.key("Enter");
  await ui.type("zzz+upg");
  assert.equal(ui.empty(), "No note matches “zzz”");
  await ui.key("Enter");
  assert.deepEqual([world.moves, world.calls], [[], []]);
  assert.equal(ui.picker.pickerOpen, true);
});

test("a second Enter while bob checks or files does nothing", async () => {
  let release;
  const world = scene({ apply: () => new Promise((resolve) => { release = resolve; }) });
  const ui = await world.open();
  await ui.type("dev_ideas");
  pressKey(ui.picker, "Enter", { target: ui.picker.inputEl });
  assert.equal(ui.status(), "Checking…");
  assert.equal(ui.picker.inputEl.readOnly, true);
  pressKey(ui.picker, "Enter", { target: ui.picker.inputEl });
  await settle();
  assert.equal(ui.status(), "Filing…");
  await ui.key("Enter");
  // A filing can't be called back.
  await ui.key("Escape");
  assert.equal(ui.picker.pickerOpen, true);
  assert.deepEqual([world.ran("preview").length, world.ran("apply").length], [1, 1]);
  release({ ok: false, code: "timeout", message: "timed out" });
  await settle();
  assert.equal(ui.status(), helpers.TASK_MERGE_MESSAGES.timeout);
  assert.match(ui.status(), /result is unknown/);
  assert.equal(ui.picker.inputEl.readOnly, false);
});

test("a refusal stays in the picker with bob's words, and nothing is written", async () => {
  const world = scene({
    preview: async () => ({ ok: false, code: "merge_source_closed", message: "`dev:noodle` is closed" }),
  });
  const ui = await world.open();
  await ui.type("dev_ideas");
  await ui.key("Enter");
  assert.equal(ui.status(), "dev:noodle is closed");
  assert.equal(ui.picker.pickerOpen, true);
  assert.deepEqual(world.ran("apply"), []);
  assert.deepEqual(Object.fromEntries(world.disk), { ...vault });
  await ui.type("dev_");
  assert.equal(ui.status(), "");
});

test("a task that is already there says so", async () => {
  const ui = await scene({
    report: { planned_paths: [], write_images: [], summary: "Already linked in “Ideas”" },
  }).open();
  await ui.type("travel#ideas");
  await ui.key("Enter");
  assert.equal(ui.status(), "Already linked in “Ideas”");
});

test("the question goes away with Esc, an arrow key, or other text", async () => {
  const world = scene({ report: { warnings: [{ message: "“Ideas” is long" }] } });
  const ui = await world.open();
  await ui.type("travel#ideas");
  const ask = async () => {
    await ui.key("Enter");
    assert.equal(ui.status(), "Enter again to file: “Ideas” is long");
    assert.equal(ui.hints(), "↵File it | escDon't");
  };
  await ask();
  await ui.key("Escape");
  assert.equal(ui.status(), "");
  assert.equal(ui.chip(), "travel › section");
  await ask();
  await ui.key("ArrowDown");
  assert.equal(ui.status(), "");
  await ask();
  assert.deepEqual(world.ran("apply"), []);
  // Holding Enter is not a second press.
  await ui.key("Enter", { repeat: true });
  assert.deepEqual(world.ran("apply"), []);
  await ui.key("Enter");
  assert.equal(world.ran("apply").length, 1);
});

test("a result that changed after the answer is asked about again", async () => {
  let checks = 0;
  const world = scene({
    preview: async (report) => {
      checks += 1;
      return { ok: true, report: { ...report, warnings: [{ message: `reason ${checks}` }] } };
    },
  });
  const ui = await world.open();
  await ui.type("travel#ideas");
  await ui.key("Enter");
  world.disk.set("travel.md", `${vault["travel.md"]}\nFrom the phone\n`);
  await ui.key("Enter");
  assert.equal(ui.status(), `${helpers.TASK_MERGE_MESSAGES.changed} Enter again to file: reason 2`);
  assert.deepEqual(world.ran("apply"), []);
});

test("Esc while bob checks stops the filing, and closing does too", async () => {
  for (const stop of ["Escape", "close"]) {
    let release;
    const world = scene({ preview: (report) => new Promise((resolve) => {
      release = () => resolve({ ok: true, report });
    }) });
    const ui = await world.open();
    await ui.type("dev_ideas");
    await ui.key("Enter");
    assert.equal(ui.status(), "Checking…");
    if (stop === "close") ui.picker.close();
    else await ui.key(stop);
    release();
    await settle();
    assert.deepEqual(world.ran("apply"), [], stop);
    assert.equal(ui.picker.pickerOpen, stop === "Escape");
  }
});

test("a picker closed while bob files still reports the result", async () => {
  let release;
  const world = scene({ apply: () => new Promise((resolve) => { release = resolve; }) });
  const ui = await world.open();
  await ui.type("dev_ideas");
  await ui.key("Enter");
  ui.picker.close();
  release({ ok: false, code: "locked", message: "The vault is busy" });
  await settle();
  assert.deepEqual(notices, ["The vault is busy"]);
});

test("the last rows stay while bob looks, and Enter waits for the new ones", async () => {
  const waiting = [];
  const world = scene({ places: (request) => new Promise((resolve) => {
    waiting.push(() => resolve({ ok: true, report: bob.sections.dev[request.text] }));
  }) });
  const ui = await world.open();
  await ui.type("#");
  assert.equal(ui.empty(), "Looking for sections…");
  waiting.shift()();
  await settle();
  const all = ui.rows();
  assert.ok(all.length >= 5);

  // A near miss was never on screen, so it needs a look first.
  await ui.type("futur");
  assert.deepEqual(ui.rows(), all);
  assert.ok(ui.picker.resultsEl.classes.includes("is-stale"));
  await ui.key("Enter");
  assert.equal(ui.status(), "Looking for sections…");
  while (waiting.length > 0) {
    waiting.shift()();
    await settle();
  }
  assert.deepEqual(ui.rows(), ["Future Work · file here", "futur · new section"]);
  assert.deepEqual(world.ran("preview"), []);

  // The heading that was typed in full is filed as soon as bob confirms it.
  await ui.type("future work");
  await ui.key("Enter");
  assert.deepEqual(world.ran("preview"), []);
  waiting.shift()();
  await settle();
  assert.deepEqual(world.ran("preview")[0][2], { note: "dev.md", section: '"Future Work"' });
});

test("a failed listing says why and is asked again", async () => {
  let fail = true;
  const world = scene({ places: async (request) => (fail
    ? { ok: false, code: "timeout", message: "bob took too long" }
    : { ok: true, report: bob.sections.dev[request.text] }) });
  const ui = await world.open();
  await ui.type("#future work");
  assert.equal(ui.empty(), "bob took too long");
  fail = false;
  await ui.type("future work");
  assert.deepEqual(ui.rows(), ["Future Work · file here"]);
});

test("without a bob that files, note rows stay, say why, and moves still work", async () => {
  const old = { ok: false, code: "unsupported", message: "Update bob to file tasks as notes" };
  for (const [options, message] of [
    [{ capability: old }, old.message],
    [{ noLedgerTools: true }, "Update Bob Ledger Tools to file tasks as notes"],
  ]) {
    const world = scene(options);
    const ui = await world.open();
    assert.deepEqual(ui.groups(), ["Stays a task", `Becomes a note${message}`]);
    await ui.type("dev_ideas");
    const [row] = byClass(ui.picker.resultsEl, "bob-cnp-row");
    assert.ok(row.classes.includes("is-disabled"));
    assert.equal(row.getAttribute("title"), message);
    await ui.key("Enter");
    assert.equal(ui.status(), message);
    await ui.type("dev#");
    assert.equal(ui.empty(), message);
    await ui.type("sase");
    await ui.key("Enter");
    assert.deepEqual(world.moves, ["sase.md"]);
    assert.deepEqual(world.calls, []);
  }
});

test("a task with no ID is filed by its key, and a changed note refuses", async () => {
  const world = scene({ task: "Tidy the desk", report: { warnings: [{ message: "look" }] } });
  const ui = await world.open(1);
  await ui.type("dev_ideas");
  await ui.key("Enter");
  assert.deepEqual(world.ran("preview")[0][1], [
    { path: "dev.md", key: "dev.md@7d6eef53" }, { path: "dev.md", blockId: "waiting" },
  ]);
  await ui.key("Escape");
  world.editor.content = `New first line\n${world.editor.content}`;
  await ui.key("Enter");
  assert.match(ui.status(), /^This note changed since you opened the picker/);
  assert.equal(world.ran("preview").length, 1);
});

test("someone who left while the note reloads is not pulled back", async () => {
  const world = scene({ writes: FILED_HERE, reloadMs: 150 });
  const ui = await world.open();
  await ui.type("#new thing");
  await ui.key("Enter");
  world.leaveFor("sase.md");
  await tick(300);
  assert.equal(world.activePath(), "sase.md");
});

test("a merge that stopped partway offers its Undo and stays put", async () => {
  const world = scene({ apply: async ({ summary, ...report }, disk) => {
    disk.set("travel.md", FILED["travel.md"]);
    return {
      ok: false, code: "partial_write", message: "dev.md is locked",
      report: { ...report, applied_paths: ["travel.md"] },
    };
  } });
  const ui = await world.open();
  let undo = null;
  world.plugin.showGuardedUndoNotice = (message, restores) => { undo = { message, restores }; };
  await ui.type("travel#ideas");
  await ui.key("Enter");
  await tick(80);
  assert.equal(undo.message, "dev.md is locked");
  assert.deepEqual(undo.restores.map((row) => row.path), ["travel.md"]);
  assert.equal(ui.picker.pickerOpen, false);
  assert.equal(world.activePath(), "dev.md");
});
