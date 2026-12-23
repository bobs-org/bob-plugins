#!/usr/bin/env node
// The Conflict Card in a real Obsidian, with a real bob, over conflicts that
// real syncs between two scratch clones left behind. It never touches a live
// vault. `BOB_BIN` names a bob that has `bob conflicts resolve`.
//
//   BOB_BIN=/path/to/bob xvfb-run -a node --experimental-websocket \
//     scripts/obsidian-conflicts-e2e.cjs --out /tmp/bob-conflicts-look
"use strict";
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { AREA, CTRL, PLUGIN, keyboard, run, shoot, tasks } = require("./obsidian-conflicts-e2e-lib.cjs");
const shared = require("./obsidian-record-card-e2e.cjs");

const now = new Date();
const today = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}${String(now.getDate()).padStart(2, "0")}`;
const DAILY = `${now.getFullYear()}/${today}.md`;

const HINGES = "- [ ] #task Oil the hinges ^oil-hinges\n\t- Both doors\n";
const PAINT = "- [ ] #task Paint the door ^paint-door\n";
const TRAYS = (what) => `- [ ] #task Order ${what} [priority:: high] ^order-seed-trays\n\t- Two sizes\n`;

function seed({ read, write, sync, push, clonePeer, loseTasks }) {
  write("vault", "garden.md", AREA("Garden", TRAYS("seed trays") + tasks(60)));
  write("vault", "shed.md", AREA("Shed", tasks(60, "Repair") + HINGES + PAINT));
  write("vault", "beds.canvas", '{"nodes":[],"edges":[]}\n');
  write("vault", "today.md", "[[shed#^oil-hinges]]\n");
  push("vault");
  clonePeer();

  // Both sides edit one task, replace one file, and start the same day.
  write("vault", "garden.md", AREA("Garden", TRAYS("ten seed trays") + tasks(60)));
  write("vault", "beds.canvas", '{"nodes":[],"edges":[],"mine":1}\n');
  write("vault", DAILY, "# Today\n\n- [ ] #task Water the beds ^water-beds\n\t- Early\n- [ ] #task Feed the hens ^feed-hens\n");
  write("peer", "garden.md", AREA("Garden", TRAYS("peat pots") + tasks(60)));
  write("peer", "beds.canvas", '{"nodes":[],"edges":[],"theirs":1}\n');
  write("peer", DAILY, "# Today\n\n- [ ] #task Mend the fence ^mend-fence\n");
  push("peer");
  sync();
  // Then a task that another note links to goes missing.
  write("vault", "shed.md", read("shed.md").replace(HINGES, ""));
  loseTasks();
}

const LOOK = `(() => {
  const root = document.querySelector(".bob-conflicts-card");
  const all = (name) => root ? Array.from(root.querySelectorAll(name), (el) => el.textContent) : [];
  const chip = document.querySelector(".bob-conflicts-chip");
  const editor = app.workspace.activeEditor?.editor;
  return {
    card: Boolean(root), busy: Boolean(root?.classList.contains("is-busy")), heading: all(".bob-conflicts-heading")[0], count: all(".bob-conflicts-count")[0],
    place: all(".bob-conflicts-place")[0], label: all(".bob-conflicts-label")[0], rows: all(".bob-conflicts-row"),
    choice: all(".is-highlighted")[0], message: all(".bob-conflicts-message")[0], warning: all(".bob-conflicts-warning")[0],
    panes: all(".bob-conflicts-pane-title"), hints: all(".bob-conflicts-hint").join(" | "),
    inCard: Boolean(root?.contains(document.activeElement)),
    chip: chip && chip.getClientRects().length ? chip.textContent.replace(/[^ -~·]/g, "").trim() : null,
    chipWidth: chip?.getBoundingClientRect().width,
    note: app.workspace.getActiveFile()?.path, line: editor ? editor.getLine(editor.getCursor().line) : null,
    typing: Boolean(document.activeElement?.closest(".cm-content")),
    notices: Array.from(document.querySelectorAll(".notice"), (el) => el.textContent),
  };
})()`;
async function scenarios(client, { at, env, read, list, write: writeIn, git: gitIn, sync, push, loseTasks }) {
  const write = (note, text) => writeIn("vault", note, text);
  const git = (...args) => gitIn("vault", ...args);
  const { press, keys } = keyboard(client);
  const look = (label, test) => shared.waitFor(client, LOOK, (view) => Boolean(view && !view.busy && test(view)), label, 12000);
  const card = (label, test = () => true) => look(label, (view) => view.card && test(view));
  const pass = (text) => console.log(`PASS ${text}`);
  const show = (name) => shoot(client, name, ".modal.bob-conflicts-modal");
  const openNote = async (note, line = 0) => {
    await client.evaluate(`(async () => {
      await app.workspace.openLinkText(${JSON.stringify(note)}, "");
      const { editor } = app.workspace.activeEditor;
      editor.setCursor({ line: ${line}, ch: 0 });
      editor.focus();
    })()`);
    return look(`${note} open`, (view) => view.note === note && view.typing);
  };

  // The alarm, from a note that has nothing to do with it.
  const items = list().items;
  assert.deepEqual(items.map(({ kind, title }) => [kind, title]).sort(), [
    ["edit", "Order peat pots"], ["file", "beds.canvas"], ["task", "Feed the hens"], ["task", "Oil the hinges"], ["task", "Water the beds"],
  ]);
  await openNote("today.md");
  await look("the chip", (view) => view.chip === "5 conflicts");
  pass("the chip counts what sync set aside");

  // ]c, Enter.
  await keys("]", "c");
  // The note opens behind the card, which takes the focus back.
  let view = await card("the first conflict", ({ note, count, inCard }) => note === items[0].path && count === "1 of 5" && inCard);
  assert.match(view.rows.join("\n"), new RegExp(items[0].title));
  await show("task");
  await press("Enter");
  view = await card("the next conflict", ({ count }) => count === "1 of 4");
  assert.match(view.message, /^✓ Restored /);
  assert.match(read(items[0].path), new RegExp(`${items[0].title}`));
  await look("the chip after one", ({ chip }) => chip === "4 conflicts");
  pass("]c Enter restores a lost task and moves to the next");

  // u, then a.
  const before = git("rev-parse", "HEAD~1:" + items[0].path);
  await press("u");
  view = await card("the undone conflict", ({ count }) => count === "1 of 5");
  assert.equal(git("rev-parse", "HEAD:" + items[0].path), before, "byte for byte");
  assert.match(view.message, /^✓ Undid/);
  await press("a");
  view = await card("only the ones to look at", ({ count }) => count === "1 of 2");
  assert.deepEqual(list().items.map(({ kind }) => kind), ["edit", "file"]);
  assert.ok(read("shed.md").includes(HINGES + PAINT), "back in its place");
  assert.match(read(DAILY), /Water the beds \^water-beds\n\t- Early\n[\s\S]*Feed the hens/);
  pass("u brings a note back byte for byte, and a restores every safe one");

  // Same words: keep is the default, the other version is previewed.
  assert.equal(view.label, "Competing edit");
  assert.equal(view.choice, "Keep what is there⏎");
  await show("edit");
  await press("e");
  view = await card("the comparison", ({ panes }) => panes.length === 2);
  assert.match(view.panes.join(), /In the vault now · garden\.md,Set aside · _conflicts\/garden/);
  await show("compare");
  await press("[", CTRL);
  await card("the card again", ({ panes, choice }) => !panes.length && choice);
  await press("Tab");
  view = await card("the preview", ({ warning }) => warning?.startsWith("Press ⏎"));
  assert.match(read("garden.md"), /Order peat pots/, "nothing is written yet");
  await show("preview");

  // The note changes under the card, so the list it shows is old.
  write("garden.md", read("garden.md").replace("[priority:: high]", "[priority:: highest]"));
  await press("Enter");
  view = await card("a list that is up to date", ({ message, warning }) => /has changed/.test(message) || warning?.startsWith("Press ⏎"));
  assert.match(read("garden.md"), /Order peat pots \[priority:: highest\]/, "an old list writes nothing");
  // After a refusal the safe choice is back, and the other one is asked for again.
  if (view.choice.startsWith("Keep")) await press("Tab");
  await card("a new preview", ({ warning, rows }) => warning?.startsWith("Press ⏎") && /highest/.test(rows.join()));
  await press("Enter");
  await card("the file", ({ label }) => label === "Other version of a file");
  assert.match(read("garden.md"), /Order ten seed trays \[priority:: highest\]/);
  pass("a competing edit is previewed, and an old list is refused and read again");

  // x on the last one closes the card.
  await show("file");
  await press("x");
  view = await look("the end", ({ card: isOpen, chip }) => !isOpen && chip === null);
  assert.ok(view.notices.some((text) => /Undo$/.test(text)), "a receipt offers Undo");
  assert.equal(view.chipWidth, 0, "no gap is left");
  assert.equal(list().counts.open, 0);
  assert.match(read("beds.canvas"), /theirs/);
  pass("x keeps the file, and then nothing red is left");

  // Sync stops on a merge it cannot commit. Nothing is in conflict, and still
  // it is red, until the merge is finished and a sync has gone through.
  const hook = path.join(at("vault"), ".git/hooks/pre-commit");
  fs.writeFileSync(hook, "#!/bin/sh\nif test -f .git/MERGE_HEAD; then exit 1; fi\nexit 0\n", { mode: 0o755 });
  sync();
  gitIn("peer", "pull", "-q", "--no-edit");
  writeIn("peer", "today.md", "[[shed#^oil-hinges]] and [[shed#^paint-door]]\n");
  push("peer");
  write("shed.md", read("shed.md").replace("Both doors", "Both doors, twice"));
  for (let cycle = 0; cycle < 3; cycle += 1) {
    assert.equal(spawnSync(process.env.BOB_BIN, ["vault-sync"], { env, cwd: at("vault") }).status, 1);
  }
  assert.deepEqual([list().sync.state, list().counts.open], ["halted", 0]);
  await client.evaluate(`${PLUGIN}.source.refresh()`);
  await look("the alarm of a stopped sync", ({ chip }) => chip === "Sync stopped");
  await keys("]", "c");
  view = await card("why sync stopped", ({ heading }) => /Sync stopped$/.test(heading));
  assert.equal(view.choice, "Check again⏎", "there is nothing to answer");
  await show("halted");
  await press("q");
  await look("still red", ({ card: isOpen, chip }) => !isOpen && chip === "Sync stopped");
  fs.rmSync(hook);
  git("commit", "-q", "--no-edit");
  sync();
  await client.evaluate(`${PLUGIN}.source.refresh()`);
  await look("no alarm once sync runs", ({ chip }) => chip === null);
  pass("a stopped sync is red with nothing open, and clears when it runs again");

  // ]c u after the card closed, then restore and land on the line.
  await client.evaluate('document.querySelectorAll(".notice").forEach((el) => el.click())');
  await openNote("garden.md", 9);
  await keys("]", "c", "u");
  await card("the file again", ({ label }) => label === "Other version of a file");
  await press("q");
  await look("closed by q", ({ card: isOpen, chip }) => !isOpen && chip === "1 conflict");
  await keys("]", "c", "x");
  await look("kept again", ({ card: isOpen, chip }) => !isOpen && chip === null);
  pass("]c u takes the last answer back after the card closed");

  // Removed on purpose: quiet, and there for a mistake. What is typed and not
  // saved yet survives the restore.
  const CHORE = "- [ ] #task Chore number 7 ^chore-7\n";
  write("garden.md", read("garden.md").replace(CHORE, ""));
  loseTasks();
  await client.evaluate(`${PLUGIN}.source.refresh()`);
  await look("no alarm for a removal", ({ chip }) => chip === null);
  await openNote("garden.md", 9);
  await client.evaluate('app.workspace.activeEditor.editor.replaceRange("Typed just now.\\n", { line: 9, ch: 0 })');
  await keys("]", "c");
  view = await card("nothing open", ({ hints }) => /1 recently removed/.test(hints));
  assert.equal(view.heading, "Conflicts");
  await show("empty");
  await press("r");
  view = await card("the removed task", ({ heading, rows }) => heading === "Recently removed" && rows.length);
  assert.match(view.rows[0], /Chore number 7/);
  await show("removed");
  await press("Enter");
  view = await look("the restored line", ({ card: isOpen, line, typing }) => !isOpen && typing && line === CHORE.trim());
  assert.match(read("garden.md"), /Typed just now\.\n/);
  assert.ok(read("garden.md").includes(`^chore-6\n${CHORE}`));
  pass("a removed task is quiet, and r Enter puts it back under the cursor");

  // Outside the card: the receipt's button, the palette, a link, the chip.
  await client.evaluate('Array.from(document.querySelectorAll(".bob-conflicts-receipt button")).at(-1).click()');
  await look("undone from the receipt", ({ notices }) => notices.some((text) => text.startsWith("Undid")));
  assert.ok(!read("garden.md").includes(CHORE));
  await client.evaluate('app.commands.executeCommandById("bob-conflicts:undo-last-answer")');
  await look("undone from the palette", ({ chip }) => chip === "1 conflict");
  const [{ id }] = list().items;
  // Obsidian calls this for `obsidian://bob-conflicts?id=…&choice=restore`. The
  // link itself would leave through the desktop, to whatever Obsidian is there.
  await client.evaluate(`void window.OBS_ACT(${JSON.stringify({ action: "bob-conflicts", id, choice: "restore" })})`);
  view = await card("the card from a link", ({ label }) => label === "Other version of a file");
  assert.equal(view.choice, "Keep the file as it is⏎");
  await press("Escape");
  await look("closed by Esc", ({ card: isOpen }) => !isOpen);
  await client.evaluate('document.querySelector(".bob-conflicts-chip").click()');
  await card("the card from the chip");
  await press("[", CTRL);
  await look("closed by Ctrl+[", ({ card: isOpen }) => !isOpen);
  assert.equal(list().counts.open, 1, "opening and closing answers nothing");
  pass("the receipt, the palette, the link and the chip all work without the keys");

  // Without the plugin the keys are Vim's again.
  await client.evaluate('app.plugins.disablePlugin("bob-conflicts")');
  const left = await client.evaluate(`(() => {
    const probe = { state: {} };
    const { Vim } = window.CodeMirrorAdapter;
    Vim.findKey(probe, "]", "mapping");
    Vim.findKey(probe, "c", "mapping");
    return [probe.state.vim.inputState.selectedCharacter, document.querySelectorAll(".bob-conflicts-chip").length];
  })()`);
  assert.deepEqual(left[1], 0);
  pass("nothing is left after the plugin is turned off");
}

run({ plugins: ["bob-conflicts", "bob-navigation-hotkeys"], seed, scenarios, look: LOOK }).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
