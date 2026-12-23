#!/usr/bin/env node
// The banner and the ghosts of Bob Conflicts in a real Obsidian, over
// conflicts that a real bob recorded: in both editors, Reading view, splits,
// a window of its own, embeds, table cells, a long note and under a property
// card. `BOB_BIN` names a bob that has `bob conflicts resolve`.
//
//   BOB_BIN=/path/to/bob xvfb-run -a node --experimental-websocket \
//     scripts/obsidian-conflict-marks-e2e.cjs --out /tmp/bob-conflicts-marks
"use strict";
const assert = require("node:assert/strict");
const { AREA, PLUGIN, keyboard, run, shoot, tasks } = require("./obsidian-conflicts-e2e-lib.cjs");
const shared = require("./obsidian-record-card-e2e.cjs");

const TRAYS = (what) => `- [ ] #task Order ${what} ^order-seed-trays\n\t- Two sizes\n`;
const SHELF = `- [ ] #task Fix the shelf ^fix-shelf\n${["Long screws", "The drill", "A level", "Two brackets"].map((row) => `\t- ${row}\n`).join("")}`;
const PAINT = "- [ ] #task Paint the door ^paint-door\n";
const TABLE = "\n| Bed | Crop |\n| --- | --- |\n| One | Peas |\n";
// A task, a property and a task with a long body, under a property card.
const GARDEN = (what, status, shelf = SHELF) => (
  AREA("Garden", `${TRAYS(what)}${tasks(3)}${shelf}${PAINT}${tasks(3, "Repair")}${TABLE}`, `status: ${status}\n`));
// No tasks and no properties: any note can lose something.
const DIARY = (word) => `# Diary\n\nThe first ${word} came up today, and the birds have not found them.\n\nNothing else happened.\n`;
const LOST = "- [ ] #task Turn the compost ^turn-compost\n";
const LONG = (lost = LOST) => `# Long\n\n## Ready\n\n${tasks(2500)}${lost}- [ ] #task The very last one ^last-one\n`;

function seed({ read, write, sync, push, clonePeer, loseTasks }) {
  write("vault", "garden.md", GARDEN("seed trays", "new"));
  write("vault", "diary.md", DIARY("seedlings"));
  write("vault", "long.md", LONG());
  write("vault", "host.md", "# Host\n\n![[garden]]\n\n[[garden#^fix-shelf]] [[long#^turn-compost]]\n");
  push("vault");
  clonePeer();
  write("vault", "garden.md", GARDEN("ten seed trays", "mine"));
  write("vault", "diary.md", DIARY("ten seedlings"));
  write("peer", "garden.md", GARDEN("peat pots", "theirs"));
  write("peer", "diary.md", DIARY("weeds"));
  push("peer");
  sync();
  write("vault", "garden.md", read("garden.md").replace(SHELF, ""));
  write("vault", "long.md", LONG(""));
  loseTasks();
}

// Every tab that shows a note, in every window, and what is marked in it.
const LOOK = `(() => {
  const tabs = [];
  app.workspace.iterateAllLeaves(({ view }) => {
    if (view.getViewType() !== "markdown" || !view.file) return;
    const cm = view.editor.cm;
    const box = view.contentEl;
    const text = (el) => el?.textContent ?? null;
    tabs.push({
      note: view.file.path, mode: view.getMode(), live: view.contentEl.querySelector(".is-live-preview") !== null,
      window: box.ownerDocument === document ? "main" : "own",
      banners: Array.from(box.querySelectorAll(".bob-conflicts-banner"), (el) => ({
        text: text(el.querySelector(".bob-conflicts-banner-text")), isPanel: Boolean(el.closest(".cm-panels-top")),
        shown: el.getClientRects().length > 0, nested: Boolean(el.closest("td, .markdown-embed")),
        top: Math.round(el.getBoundingClientRect().top - box.getBoundingClientRect().top),
      })),
      ghosts: Array.from(cm.contentDOM.querySelectorAll(".bob-conflicts-ghost"), (el) => {
        let below = el.nextElementSibling;
        while (below?.classList.contains("bob-conflicts-ghost")) below = below.nextElementSibling;
        return {
          rows: Array.from(el.querySelectorAll(".bob-conflicts-ghost-row, .bob-conflicts-ghost-remark"), text), tag: text(el.querySelector(".bob-conflicts-ghost-tag")),
          above: below ? cm.state.doc.lineAt(cm.posAtDOM(below)).text : null,
        };
      }),
      value: view.editor.getValue(), line: view.editor.getLine(view.editor.getCursor().line), folds: view.editMode?.getFoldInfo?.()?.folds?.length ?? 0,
    });
  });
  const card = document.querySelector(".bob-conflicts-card");
  return {
    tabs, tab: tabs.find(({ note }) => note === app.workspace.getActiveFile()?.path) || null,
    card: card && !card.classList.contains("is-busy") ? card.querySelector(".bob-conflicts-rows")?.textContent ?? "" : null,
    chip: document.querySelector(".bob-conflicts-chip:not(.is-hidden)")?.textContent ?? null, propertyCard: document.querySelectorAll(".bob-property-card").length,
  };
})()`;

async function scenarios(client, { read, list, git }) {
  const { press, keys } = keyboard(client);
  const look = (label, test = () => true) => shared.waitFor(client, LOOK, (view) => Boolean(view && test(view)), label, 12000);
  const tab = async (label, test = () => true) => (await look(label, (view) => view.tab && test(view.tab))).tab;
  const pass = (text) => console.log(`PASS ${text}`);
  const mode = (state) => client.evaluate(`(async () => {
    const { leaf } = app.workspace.activeEditor;
    const view = leaf.getViewState();
    await leaf.setViewState({ ...view, state: { ...view.state, ...${JSON.stringify(state)} } });
  })()`);
  const open = (note) => client.evaluate(`(async () => {
    await app.workspace.openLinkText(${JSON.stringify(note)}, "");
    app.workspace.activeEditor.editor.focus();
  })()`);
  const cursor = (text) => client.evaluate(`(() => {
    const { editor } = app.workspace.activeEditor;
    const line = editor.getValue().split("\\n").findIndex((row) => row.includes(${JSON.stringify(text)}));
    editor.setCursor({ line, ch: 0 });
    editor.scrollIntoView({ from: { line, ch: 0 }, to: { line, ch: 0 } }, true);
    editor.focus();
  })()`);
  const click = async (selector) => {
    // Once it stands still: a long note is still being laid out.
    const { x, y } = await client.evaluate(`(async () => {
      const find = () => Array.from(document.querySelectorAll(${JSON.stringify(selector)})).find((el) => el.getClientRects().length)?.getBoundingClientRect();
      let box = find();
      for (let tries = 0; tries < 30; tries += 1) {
        await new Promise((resolve) => setTimeout(resolve, 80));
        const next = find();
        if (box && next && box.y === next.y && box.x === next.x) break;
        box = next;
      }
      return { x: box.x + 12, y: box.y + box.height / 2 };
    })()`);
    for (const type of ["mousePressed", "mouseReleased"]) await client.call("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
  };
  const banner = ({ banners }) => banners.find(({ shown }) => shown)?.text;
  const above = ({ ghosts }) => ghosts.map((ghost) => ghost.above);
  const BANNER = /^Sync set aside 1 task and 2 edits here · \d\d:\d\d$/;

  // In Live Preview, under the property card.
  assert.equal(list().counts.open, 5);
  const disk = read("garden.md");
  await open("garden.md");
  await look("the property card", ({ propertyCard }) => propertyCard === 1);
  let view = await tab("the marks", ({ ghosts }) => ghosts.length === 3);
  assert.deepEqual(view.banners.filter(({ shown }) => shown).map(({ isPanel }) => isPanel), [true]);
  assert.match(banner(view), BANNER);
  assert.deepEqual(above(view), ["# Garden", TRAYS("peat pots").split("\n")[0], PAINT.trim()]);
  assert.deepEqual(view.ghosts.map(({ rows }) => rows), [
    ["+status: mine"], [`+${TRAYS("ten seed trays").split("\n")[0]}`],
    ["+- [ ] #task Fix the shelf ^fix-shelf", "+\t- Long screws", "+\t- The drill", "2 more lines"],
  ]);
  assert.match(view.ghosts[1].tag, /^Competing edit · set aside \d\d:\d\d$/);
  assert.match(view.ghosts[2].tag, /^lost \d\d:\d\d$/);
  assert.equal(view.value, disk, "the note's text has none of it");
  await cursor("Chore number 2");
  await shoot(client, "live", ".cm-panels-top", ".bob-conflicts-ghost");
  await shared.setViewport(client, 420, 800);
  await shoot(client, "narrow", ".cm-panels-top", ".bob-conflicts-ghost");
  await shared.setViewport(client, 1000, 800);
  pass("a banner and three ghosts, each above the line it belongs to");

  // Keys walk over a ghost as if it were not there.
  await cursor("Chore number 3");
  await press("j");
  await tab("one line down", ({ line }) => line === PAINT.trim());
  await press("k");
  await tab("one line up", ({ line }) => line.includes("Chore number 3"));
  await keys("g", "j");
  await tab("one row down", ({ line }) => line === PAINT.trim());
  await keys("g", "k");
  await tab("one row up", ({ line }) => line.includes("Chore number 3"));
  const copied = await client.evaluate(`(() => {
    const { editor } = app.workspace.activeEditor;
    editor.setSelection({ line: 0, ch: 0 }, { line: editor.lineCount(), ch: 0 });
    const clipboardData = new DataTransfer();
    editor.cm.contentDOM.dispatchEvent(new ClipboardEvent("copy", { clipboardData, bubbles: true, cancelable: true }));
    return clipboardData.getData("text/plain");
  })()`);
  // Obsidian leaves the properties out of a copy.
  assert.equal(copied.trimEnd(), disk.slice(disk.indexOf("# Garden")).trimEnd(), "a copy is the note's own text");
  await press("Escape");
  await cursor("## Ready");
  await client.evaluate('app.commands.executeCommandById("editor:toggle-fold")');
  await tab("folded away with its lines", ({ ghosts, folds }) => folds === 1 && ghosts.length === 1);
  await client.evaluate('app.commands.executeCommandById("editor:toggle-fold")');
  await tab("unfolded", ({ ghosts, folds }) => folds === 0 && ghosts.length === 3);
  pass("the cursor, copies and folds do not see a ghost");

  // Typing moves a ghost along. Without its line it goes until bob knows more.
  await cursor("Chore number 1");
  await keys("O");
  await client.call("Input.insertText", { text: "Typed above" });
  await press("Escape");
  view = await tab("moved along", ({ value }) => value.includes("Typed above"));
  assert.deepEqual(above(view), ["# Garden", TRAYS("peat pots").split("\n")[0], PAINT.trim()]);
  await cursor("Paint the door");
  await keys("d", "d");
  view = await tab("no line to hang on", ({ value }) => !value.includes("Paint the door"));
  assert.equal(view.ghosts.length, 2);
  assert.match(banner(view), BANNER, "the banner stays");
  await tab("bob names another line", (now) => now.ghosts.length === 3 && above(now)[2].includes("Repair number 1"));
  await keys("u", "u", "u");
  await tab("undone", (now) => now.value === disk && now.ghosts.length === 3 && above(now)[2] === PAINT.trim());
  assert.equal(read("garden.md"), disk);
  pass("a ghost moves with its line, hides without it, and comes back in the right place");

  // Another program writes the note.
  await client.evaluate(`app.vault.adapter.write("garden.md", ${JSON.stringify(disk.replace("## Ready\n\n", "## Ready\n\nFrom elsewhere.\n\n"))})`);
  view = await tab("the new text", (now) => now.value.includes("From elsewhere.") && now.ghosts.length === 3);
  assert.equal(above(view)[2], PAINT.trim());
  await client.evaluate(`app.vault.adapter.write("garden.md", ${JSON.stringify(disk)})`);
  await tab("the old text", (now) => now.value === disk && now.ghosts.length === 3);
  pass("a write from outside keeps every ghost in its place");

  // Source mode, Reading view, and a click on each kind of mark.
  await mode({ mode: "source", source: true });
  view = await tab("Source mode", ({ live, ghosts }) => !live && ghosts.length >= 1);
  await client.evaluate("app.workspace.activeEditor.editor.scrollTo(0, 0)");
  view = await tab("the same marks", ({ ghosts }) => ghosts.length === 3);
  assert.deepEqual(above(view), ["# Garden", TRAYS("peat pots").split("\n")[0], PAINT.trim()]);
  await shoot(client, "source", ".cm-panels-top", ".bob-conflicts-ghost");
  await mode({ mode: "preview", source: false });
  view = await tab("Reading view", ({ mode: shown, banners }) => shown === "preview" && banners.some((banner) => banner.shown && !banner.isPanel));
  assert.match(banner(view), BANNER);
  await client.evaluate('document.querySelector(".has-bob-conflicts > .markdown-preview-view").scrollTop = 400');
  await shared.sleep(200);
  view = await tab("scrolled", ({ banners }) => banners.some(({ shown }) => shown));
  assert.equal(view.banners.find(({ shown }) => shown).top, 0, "the banner does not scroll away");
  await shoot(client, "reading", ".has-bob-conflicts > .bob-conflicts-banner");
  await click(".has-bob-conflicts > .bob-conflicts-banner");
  await look("the card from the banner", ({ card }) => card?.includes("Fix the shelf"));
  await press("Escape");
  await look("closed", ({ card }) => card === null);
  await mode({ mode: "source", source: false });
  await tab("Live Preview again", ({ live, ghosts, mode: shown }) => live && shown === "source" && ghosts.length >= 1);
  await cursor("Order peat pots");
  await tab("the edit's ghost", ({ ghosts }) => ghosts.some(({ rows }) => rows[0].includes("ten seed trays")));
  const before = (await tab("the cursor")).line;
  await client.evaluate(`Array.from(document.querySelectorAll(".bob-conflicts-ghost")).find((el) => /ten seed trays/.test(el.textContent)).id = "clicked"`);
  await click("#clicked");
  await look("the card from a ghost", ({ card }) => card?.includes("ten seed trays"));
  await press("Escape");
  await look("closed again", ({ card }) => card === null);
  assert.equal((await tab("the cursor")).line, before);
  pass("Source mode, Reading view and clicks: the banner and a ghost open their own conflict");

  // Splits, a window of its own, and an embed.
  await client.evaluate('app.workspace.getLeaf("split").openFile(app.vault.getFileByPath("garden.md"))');
  await client.evaluate('app.workspace.openPopoutLeaf().openFile(app.vault.getFileByPath("garden.md"))');
  const all = await look("three tabs", ({ tabs }) => tabs.length === 3 && tabs.every(({ ghosts, banners }) => ghosts.length && banners.some(({ isPanel }) => isPanel)));
  assert.deepEqual(all.tabs.map((one) => one.window).sort(), ["main", "main", "own"]);
  await client.evaluate(`(() => {
    const leaves = [];
    app.workspace.iterateAllLeaves((leaf) => { if (leaf.view.getViewType() === "markdown") leaves.push(leaf); });
    leaves.slice(1).forEach((leaf) => leaf.detach());
    app.workspace.setActiveLeaf(leaves[0], { focus: true });
  })()`);
  await look("one tab", ({ tabs }) => tabs.length === 1);
  await open("host.md");
  await shared.waitFor(client, 'document.querySelector(".markdown-embed")?.textContent || ""', (text) => text.includes("Order peat pots"), "the embed", 8000);
  view = await tab("the host", ({ note }) => note === "host.md");
  assert.deepEqual([view.banners, view.ghosts], [[], []], "an embed is not the note");
  pass("splits and windows have their own marks, and an embed has none");

  // A bullet-free note, and the end of a very long one.
  await open("diary.md");
  view = await tab("the diary", ({ ghosts }) => ghosts.length === 1);
  assert.match(banner(view), /^Sync set aside 1 edit here/);
  assert.match(view.ghosts[0].above, /^The first weeds came up/);
  await open("long.md");
  assert.match(banner(await tab("the long note", ({ banners }) => banners.length)), /^1 task went missing here · /);
  await cursor("The very last one");
  view = await tab("its end", ({ ghosts }) => ghosts.length === 1);
  assert.equal(view.ghosts[0].above, "- [ ] #task The very last one ^last-one");
  pass("any note, at any length");

  // Answering takes the marks away.
  await click(".bob-conflicts-ghost");
  await look("the lost task", ({ card }) => card?.includes("Turn the compost"));
  await press("Enter");
  await look("the next one, with its note", ({ card, tab: now }) => card !== null && !card.includes("Turn the compost") && now?.note !== "long.md");
  assert.ok(read("long.md").includes(`${LOST}- [ ] #task The very last one`));
  await press("Escape");
  await open("long.md");
  await tab("nothing left here", ({ note, ghosts, banners }) => note === "long.md" && !ghosts.length && !banners.length);
  assert.equal(await client.evaluate('document.querySelectorAll(".cm-panels").length'), 0, "no gap is left");

  // A table cell is an editor with the same file. This is last because Obsidian
  // does not give the note's editor the focus back after it.
  await open("garden.md");
  await tab("still marked", ({ note, ghosts }) => note === "garden.md" && ghosts.length);
  await cursor("Repair number 3");
  await click(".cm-content td .table-cell-wrapper");
  await shared.waitFor(client, 'document.querySelectorAll(".cm-editor .cm-editor").length', (count) => count === 1, "a cell editor", 8000);
  await client.evaluate(`${PLUGIN}.source.refresh()`);
  view = await tab("the cell", ({ banners }) => banners.length);
  assert.deepEqual(view.banners.filter(({ nested }) => nested), [], "no banner in a cell");
  assert.equal(view.value, disk);
  pass("a table cell has no banner of its own");

  // So does turning the plugin off.
  await client.evaluate('app.plugins.disablePlugin("bob-conflicts")');
  await tab("nothing at all", ({ ghosts, banners }) => !ghosts.length && !banners.length);
  assert.equal(await client.evaluate('document.querySelectorAll(".has-bob-conflicts").length'), 0);
  assert.equal(read("garden.md"), disk);
  assert.equal(git("vault", "status", "--porcelain").trim(), "");
  pass("an answer clears its note, and nothing is left without the plugin");
}

run({
  plugins: ["bob-conflicts", "bob-navigation-hotkeys", "bob-ledger-tools"], seed, scenarios, look: LOOK,
  // Obsidian's own Vim throws this when a cell opens after other keys, also
  // without this plugin.
  known: /^TypeError: Cannot read properties of null \(reading 'insertEnd'\)\n\s+at Object\.exitInsertMode /,
}).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
