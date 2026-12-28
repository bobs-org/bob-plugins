#!/usr/bin/env node
// BOB_BIN=/path/to/bob xvfb-run -a node --experimental-websocket \
//   scripts/obsidian-bring-back-e2e.cjs --out "$TMPDIR/bring-back"
// Real Ctrl+Shift+T and bob task demote in an isolated Obsidian vault.
"use strict";
const assert = require("node:assert/strict");
const { main, hands, CTRL, NOTE, shared, options } = require("./obsidian-answer-card-e2e.cjs");
const SHIFT = 8;
const PLUGINS = ["bob-ledger-tools", "bob-navigation-hotkeys"];
const NOTES = {
  [NOTE]: [
    "- [ ] #task Example ^example",
    "  - 🪢 **LINKED FROM:** [[#^ship]] (💬 mentions)",
    "- [ ] #task Ship import ^ship",
    "  - [>] [[work#^empty-input|Old title]] [created_at:: 2026-12-21T10:30]",
    "  - [>] [[work#^history|Spent time]]",
    "  - **Notes**",
    "    - [[#^example|Example]]",
    "",
  ].join("\n"),
  "work.md": [
    "- [ ] #task Accept an empty file [priority:: high] [scheduled:: 2027-01-06] ^empty-input",
    "  - 🪢 **LINKED FROM:** [[dev#^ship]] (💬 mentions)",
    "  - Support sample ^sample",
    "- [ ] #task Spent time ^history",
    "  - 🪢 **LINKED FROM:** [[dev#^ship]] (💬 mentions)",
    "",
  ].join("\n"),
  "links.md": "See [[work#^empty-input]] and [[work#^sample|sample]].\n",
  "2026/20260106.md": "## Pomodoros\n\n- [x] (**1200-1230** [t:: 30m]) — DEV\n  - [[work#^history]]\n",
};
const CARD = 'document.querySelector(".bob-bring-back-modal:not(.is-closing) .bob-bring-back")';

async function scenarios(client, { read }) {
  const { press } = hands(client);
  const wait = (expr, test, label) => shared.waitFor(client, expr, test, label, 15000);
  const closed = () => wait(`!${CARD}`, Boolean, "card closed");
  const open = async (stub) => {
    await client.evaluate(`(() => {
      const { editor } = app.workspace.activeLeaf.view;
      const line = editor.getValue().split("\\n").findIndex((s) => s.includes(${JSON.stringify(stub)}));
      if (line < 0) throw new Error("missing link");
      editor.setCursor({line, ch: 2});
      editor.focus();
    })()`);
    await press("T", CTRL | SHIFT);
    return wait(`${CARD}?.innerText`, Boolean, "Bring back card");
  };
  const unchanged = () => {
    for (const [name, text] of Object.entries(NOTES)) assert.equal(read(name), text, name);
  };
  const filed = () => wait(
    'Array.from(document.querySelectorAll(".notice button")).some((el) => el.textContent === "Undo")',
    Boolean, "the completed filing");
  const undo = async () => {
    await client.evaluate(`Array.from(document.querySelectorAll(".notice button"))
      .find((el) => el.textContent === "Undo").click()`);
    await wait("true", () => Object.entries(NOTES).every(([name, text]) => read(name) === text), "all notes restored");
    unchanged();
  };
  const cursorOn = (test) => wait(`(() => {
    const {editor} = app.workspace.activeLeaf.view;
    return editor.getLine(editor.getCursor().line);
  })()`, test, "cursor on the returned row");
  await shared.openNote(client, NOTE);
  const preview = await open("[>] [[work#^empty-input");
  assert.match(preview, /Accept an empty file/);
  assert.match(preview, /Ship import/);
  assert.match(preview, /1 note comes along · 2 links still work/);
  assert.match(preview, /Drops .*Jan 6/);
  assert.doesNotMatch(preview, /Old title/);
  for (const scheme of ["light", "dark"]) {
    await shared.setTheme(client, scheme);
    assert.equal(await client.evaluate(`(() => {
      const card = ${CARD};
      return card.scrollWidth <= card.clientWidth && card.scrollHeight <= card.clientHeight;
    })()`), true);
    if (options.out) await shared.capture(client, options.out, `bring-back-${scheme}`, 900, scheme, "bring-back");
  }
  await press("Escape");
  await closed();
  unchanged();
  assert.match(await open("[[#^example"), /•/);
  await press("Escape");
  await closed();
  unchanged();
  console.log("PASS requirement and note previews and Escape");

  const refusal = await open("[>] [[work#^history");
  assert.match(refusal, /Pomodoro/);
  assert.match(refusal, /Ctrl\+Shift\+M/);
  await press("Enter");
  assert.equal(await client.evaluate(`${CARD}?.innerText`), refusal);
  await press("Escape");
  await closed();
  unchanged();
  console.log("PASS an old Pomodoro blocks Enter and points to merge");

  await open("[>] [[work#^empty-input");
  await press("Enter");
  await closed();
  // The home is written first. Wait for bob to finish all writes before
  // examining the source or any third note.
  await filed();
  await cursorOn((line) => line?.includes("[ ] Accept an empty file") && line.endsWith("^empty-input"));
  assert.equal(read("links.md"), "See [[dev#^empty-input]] and [[dev#^sample|sample]].\n");
  assert.doesNotMatch(read("work.md"), /empty-input|sample/);
  await undo();
  console.log("PASS Enter, cursor and Undo across three notes");

  // The task stood above its link. Its removal shifts the returned row up.
  await open("[[#^example");
  await press("Enter");
  await closed();
  await filed();
  await cursorOn((line) => line?.trim() === "- Example ^example");
  await undo();
  console.log("PASS a plain note returns to its drawer, the cursor follows and Undo restores the task");
}

main({
  prefix: "bob-bring-back-", note: NOTES[NOTE], notes: NOTES, plugins: PLUGINS,
  hotkeys: { "workspace:undo-close-pane": [] },
  ready: 'app.plugins.plugins["bob-ledger-tools"]?.api?.taskDemote && app.plugins.plugins["bob-navigation-hotkeys"]?.api',
  scenarios,
});
