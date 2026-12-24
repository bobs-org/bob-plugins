#!/usr/bin/env node
// Closing questions in a real Obsidian, over a scratch vault and a real bob
// (docs/question-tasks.md, "Closing a question"). Keys and clicks go through
// the debugger. `BOB_BIN` names a bob that has `bob questions file`.
//
//   BOB_BIN=/path/to/bob xvfb-run -a node --experimental-websocket \
//     scripts/obsidian-question-close-e2e.cjs --out /tmp/question-close-look
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { ANSWERS_READY, CTRL, NOTE, hands, main, options, shared } = require("./obsidian-answer-card-e2e.cjs");

const DAY = "day.md";
const RUN = "agents/2026/k3.md";
const ask = (id, text, status = "/") => `- [${status}] #task ${text} [type:: QUESTION] [created:: 2026-12-19]${id ? ` ^${id}` : ""}`;
const answer = (text) => `\t- 🅰️ **ANSWER:** *2026-12-21 19:30 · 🤖 athena.k3* — ${text}`;
const DEV = [
  "---", 'type: "[[area]]"', 'parent: "[[root]]"', "---", "# Dev", "",
  ask("pair", "How do I pair the gateway?"), answer("Run the pair command."),
  ask("", "Which port does it use?"), answer("Port 8080."),
  ask("click", "Can a click close it?"), answer("Yes."),
  ask("read", "Can a click close it in Reading view?"), answer("Yes, there too."),
  ask("retry", "What happens after a failure?"), answer("Nothing is lost."),
  ask("group", "Does a group close it?", "*"), answer("No."),
  "- [*] #task Order the cable [created:: 2026-12-19] ^cable",
  ask("link", "Can its link close it?"), answer("Yes, from the day."),
  `${ask("run", "Did the agent find out?")}`.replace(" [type::", " [[agents/2026/k3|🤖 k3]] [type::"), answer("It did."),
  "",
].join("\n");
const AGENT = `---
type: "[[agent]]"
parent: "[[dev]]"
agent: k3
run: run-1
task: "[[dev#^run]]"
project: bob-cli
mode: direct
origin: dispatch
request: run-1
state: review
state_since: "2026-12-22T19:05:00+00:00"
host: athena
launched_at: "2026-12-22T18:33:00+00:00"
ended_at: "2026-12-22T19:05:00+00:00"
outcome: done
summary: Answered in Bob
evidence: 0
content: agent-authored
---
<!-- bob:agent:begin v1 -->
> [!success] ✓ Review · since 2026-12-22 19:05
> **Outcome:** done
> **Summary:** Answered in Bob

**Timeline**

- *2026-12-22 18:33* — running · picked up on athena
- *2026-12-22 19:05* — review
<!-- bob:agent:end -->

## Notes
`;
const until = async (test, label) => {
  for (const end = Date.now() + 15000; Date.now() < end;) {
    if (test()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`Timed out waiting for ${label}`);
};
const CYCLER = 'app.plugins.plugins["task-status-cycler"]';

async function scenarios(client, { vault, read, setMode }) {
  const { press, type, look, gone } = hands(client);
  const pass = (text) => console.log(`PASS ${text}`);
  const shoot = (name) => (options.out ? shared.capture(client, options.out, name, 900, "light", name) : null);
  const settle = (note, test, label) => until(() => test(read(note)), label);
  const line = (needle, note = NOTE) => read(note).split("\n").find((row) => row.includes(needle));
  const records = (stem) => fs.readdirSync(path.join(vault, "question")).filter((name) => name.startsWith(stem));
  const notices = () => client.evaluate('Array.from(document.querySelectorAll(".notice"), (el) => el.textContent)');
  const show = async (note, mode = "source") => {
    await client.evaluate(`(async () => {
      const leaf = app.workspace.getMostRecentLeaf();
      await leaf.openFile(app.vault.getAbstractFileByPath(${JSON.stringify(note)}), { state: { mode: ${JSON.stringify(mode)}, source: false } });
      app.workspace.setActiveLeaf(leaf, { focus: true });
      document.querySelectorAll(".notice").forEach((el) => el.click());
    })()`);
    await shared.waitFor(client, `app.workspace.getActiveFile()?.path === ${JSON.stringify(note)}`, Boolean, note, 8000);
  };
  // The caret on the row that holds `needle`.
  const on = (needle) => client.evaluate(`(() => {
    const editor = app.workspace.activeEditor.editor;
    const line = editor.getValue().split("\\n").findIndex((row) => row.includes(${JSON.stringify(needle)}));
    editor.setCursor({ line, ch: 8 });
    editor.focus();
    return line;
  })()`);
  const caret = () => client.evaluate("(() => { const { editor } = app.workspace.activeEditor; return editor.getLine(editor.getCursor().line); })()");
  // A click with the mouse on the checkbox beside `needle`.
  const click = async (needle) => {
    const at = await shared.waitFor(client, `(() => {
      const row = Array.from(document.querySelectorAll(".workspace-leaf.mod-active :is(.cm-line, li)")).filter((el) =>
        el.textContent.includes(${JSON.stringify(needle)}) && el.getClientRects().length).pop();
      const box = row?.querySelector("input[type=checkbox]");
      if (!box) return null;
      box.scrollIntoView({ block: "center" });
      const { left, top, width, height } = box.getBoundingClientRect();
      return width ? { x: left + width / 2, y: top + height / 2 } : null;
    })()`, Boolean, `the checkbox of ${needle}`, 8000);
    for (const event of ["mousePressed", "mouseReleased"]) {
      await client.call("Input.dispatchMouseEvent", { type: event, ...at, button: "left", clickCount: 1 });
    }
  };
  const cardsOpened = () => client.evaluate("window.cardsOpened");
  await client.evaluate(`(() => {
    window.cardsOpened = 0;
    new MutationObserver((changes) => {
      for (const { addedNodes } of changes) for (const node of addedNodes) if (node.querySelector?.(".bob-answer-card")) window.cardsOpened += 1;
    }).observe(document.body, { childList: true });
  })()`);

  // Ctrl+Enter: Esc leaves every byte, Enter files and closes.
  await show(NOTE);
  await on("How do I pair");
  await press("Enter", CTRL);
  let card = await look("the card", ({ title }) => title === "How do I pair the gateway?");
  assert.equal(card.fields.Answer, "Run the pair command.");
  await press("Escape");
  await gone();
  assert.equal(read(NOTE), DEV, "Esc leaves the note as it was");
  await press("Enter", CTRL);
  await look("the card again", ({ title }) => title.startsWith("How do I pair"));
  await press("Enter");
  await settle(NOTE, (text) => /- \[x\] #task How do I pair/.test(text), "the question is done");
  assert.match(read("question/how_do_i_pair_the_gateway.md"), /root: "\[\[dev\]\]"/, "filed under the task's root");
  assert.match(read(NOTE), /- \[x\] #task How do I pair .*\[completion:: .*\^pair\n\t- 🅰️ .*— Run the pair command\. · \[\[question\/how_do_i_pair_the_gateway\|❓ record\]\]\n- \[\/\] #task Which port/);
  assert.match(await caret(), /How do I pair/, "the caret stays on the task");
  assert.equal(await cardsOpened(), 2);
  await shoot("closed");
  pass("Ctrl+Enter files the answer and closes; Esc changes nothing");

  // Without a block ID the task is found again after bob gives it one.
  await on("Which port");
  await press("Enter", CTRL);
  await look("the card", ({ title }) => title.startsWith("Which port"));
  await press("Enter");
  await settle(NOTE, (text) => /- \[x\] #task Which port .*\^\S+\n\t- 🅰️ .*❓ record\]\]/.test(text), "the ID-less question is done");
  pass("a question without a block ID closes");

  // One click is one card, in both views.
  for (const [needle, mode, view] of [["Can a click close it?", "source", "Live Preview"], ["in Reading view?", "preview", "Reading view"]]) {
    await show(NOTE, mode);
    if (mode === "source") await on("Order the cable");
    const before = read(NOTE);
    const opened = await cardsOpened();
    await click(needle);
    await look(`the card from ${view}`, ({ title }) => title.includes(needle));
    await press("Escape");
    await gone();
    await new Promise((resolve) => setTimeout(resolve, 600));
    assert.equal(read(NOTE), before, `${view}: Esc changes nothing`);
    await click(needle);
    await look(`the card from ${view} again`, ({ title }) => title.includes(needle));
    await press("Enter");
    await settle(NOTE, (text) => text.split("\n").some((row) => row.includes(needle) && row.startsWith("- [x]")), `${view}: done`);
    await new Promise((resolve) => setTimeout(resolve, 600));
    assert.equal(await cardsOpened(), opened + 2, `${view}: one card for each click`);
    assert.match(line(needle), /^- \[x\]/, `${view}: and it stays done`);
    assert.equal(await client.evaluate("app.workspace.getLeavesOfType('markdown')[0].view.getMode()"), mode, `${view}: the pane is back in it`);
    pass(`a click in ${view} opens one card, files and closes`);
  }

  // bob fails, then the close fails: one record in the end, and no lost text.
  await show(NOTE);
  await on("after a failure");
  const failing = read(NOTE);
  await press("Enter", CTRL);
  await look("the card", ({ title }) => title.includes("after a failure"));
  setMode("busy-writes");
  await press("Enter");
  card = await look("the reason", ({ message }) => message.startsWith("Another bob command"));
  assert.equal(card.fields.Answer, "Nothing is lost.");
  assert.equal(read(NOTE), failing);
  setMode("real");
  await client.evaluate(`(() => {
    const plugin = ${CYCLER};
    plugin.setActiveCheckboxStatus = () => false;
  })()`);
  await press("Enter");
  await settle(NOTE, (text) => /What happens after .*\n\t- 🅰️ .*❓ record\]\]/.test(text), "filed");
  await gone();
  await new Promise((resolve) => setTimeout(resolve, 600));
  assert.match(line("after a failure"), /^- \[\/\]/, "a failed close leaves the task open");
  await client.evaluate(`delete ${CYCLER}.setActiveCheckboxStatus`);
  await on("after a failure");
  await press("Enter", CTRL);
  card = await look("the card for its record", ({ title }) => title.includes("after a failure"));
  assert.match(card.update, /^Updates its record, question\/what_happens/);
  await press("Enter");
  await settle(NOTE, (text) => /- \[x\] #task What happens after/.test(text), "closed on the second try");
  assert.equal(records("what_happens").length, 1);
  pass("after a failed close, closing again keeps one record");

  // A group refuses, and changes nothing.
  await show(NOTE);
  const line0 = await on("Does a group");
  const grouped = read(NOTE);
  const opened = await cardsOpened();
  await client.evaluate(`(() => {
    const { editor, file } = app.workspace.activeEditor;
    return ${CYCLER}.cycleTaskStatusRange(editor, file, 1, 2);
  })()`);
  assert.ok(line0 > 0);
  assert.ok((await notices()).some((text) => text.includes("Nothing closed") && text.includes("Does a group close it?")), "names the question");
  await new Promise((resolve) => setTimeout(resolve, 600));
  assert.equal(read(NOTE), grouped);
  assert.equal(await cardsOpened(), opened);
  await shoot("group");
  pass("a gesture on several tasks refuses and names the question");

  // From a Task Link, while the question's note is open beside it in Reading view.
  await show(DAY);
  await client.evaluate(`(async () => {
    const leaf = app.workspace.getLeaf("split");
    await leaf.openFile(app.vault.getAbstractFileByPath(${JSON.stringify(NOTE)}), { state: { mode: "preview" }, active: false });
    const day = app.workspace.getLeavesOfType("markdown").find(({ view }) => view.file.path === ${JSON.stringify(DAY)});
    app.workspace.setActiveLeaf(day, { focus: true });
  })()`);
  await on("dev#^link");
  await press("Enter", CTRL);
  await look("the card from the link", ({ title }) => title.includes("Can its link"));
  await press("Enter");
  await settle(NOTE, (text) => /- \[x\] #task Can its link .*\^link\n\t- 🅰️ .*❓ record\]\]/.test(text), "closed from its link");
  pass("a Task Link closes its question, with the note open beside it");

  // Accept & close: Esc accepts nothing, Enter files and then accepts.
  await client.evaluate(`app.plugins.plugins["bob-ledger-tools"].openAgentCard({
    pathPart: "agents/2026/k3", stem: "k3", sourcePath: ${JSON.stringify(NOTE)}, lineText: ${JSON.stringify(line("Did the agent"))},
  }) && true`);
  await shared.waitFor(client, 'Boolean(document.querySelector(".bob-agent-card"))', Boolean, "the Agent Card", 8000);
  const returned = [read(NOTE), read(RUN)];
  await press("Enter");
  await look("the card from the Agent Card", ({ title }) => title.includes("Did the agent"));
  await shoot("accept");
  await press("Escape");
  await gone();
  assert.deepEqual([read(NOTE), read(RUN)], returned, "Esc accepts nothing");
  await press("Enter");
  await look("the card again", ({ title }) => title.includes("Did the agent"));
  await press("Enter");
  await settle(RUN, (text) => /^state: accepted$/m.test(text), "the run is accepted");
  assert.match(read(NOTE), /- \[x\] #task Did the agent .*\n\t- 🅰️ .*❓ record\]\]/);
  pass("Accept & close files the answer, then accepts");
}

main({
  prefix: "bob-question-close-e2e-",
  note: DEV,
  notes: { [DAY]: "# Day\n\n- [[dev#^link]]\n", [RUN]: AGENT, "agents.md": '---\ntype: "[[area]]"\n---\n# Agents\n' },
  hotkeys: { "task-status-cycler:toggle-task-open-done": [{ modifiers: ["Ctrl"], key: "Enter" }] },
  config: "agent_card:\n  actions: true\n",
  plugins: ["bob-ledger-tools", "bob-navigation-hotkeys", "task-status-cycler"],
  ready: `${ANSWERS_READY} && ${CYCLER}?.api`,
  scenarios,
});
