#!/usr/bin/env node
// Closing questions in a real Obsidian, over a scratch vault and a real bob
// (docs/question-tasks.md, "Closing a question"). Keys and clicks go through
// the debugger. `BOB_BIN` names a bob that has `bob questions decline`.
//
//   BOB_BIN=/path/to/bob xvfb-run -a node --experimental-websocket \
//     scripts/obsidian-question-close-e2e.cjs --out /tmp/question-close-look
//
// `--part record` or `--part no-record` runs one half, so that two can run at
// the same time.
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { ANSWERS_READY, CTRL, NOTE, hands, main, options, shared } = require("./obsidian-answer-card-e2e.cjs");

const DAY = "day.md";
const RUN = "agents/2026/k3.md";
const RUN2 = "agents/2026/k4.md";
const LAB = "lab.md";
const LAB_DAY = "lab_day.md";
const now = new Date();
const TODAY = `${now.getFullYear()}/${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}${String(now.getDate()).padStart(2, "0")}.md`;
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
// One question for each way to close without a record, and for each accident.
const LAB_NOTE = [
  "---", 'type: "[[area]]"', 'parent: "[[root]]"', "---", "# Lab", "",
  ask("drop", "Is it worth keeping?"), answer("No."), "\t\t- Not at all.",
  ask("empty", "Does it need an answer?"),
  ask("read", "Can a click drop it?"), answer("Yes."),
  ask("cycle", "Can a cycle drop it?", "*"), answer("Yes."),
  ask("", "Can a count drop it?", "*"), answer("Yes."),
  "- [ ] #task Order the case [created:: 2026-12-19] ^case",
  ask("link", "Can its link drop it?"), answer("Yes."),
  ask("embed", "Can its embed drop it?"), answer("Yes."),
  ask("far", "Can its link file it?"), answer("Yes."),
  ask("pom", "Can a Pomodoro drop it?"), answer("Yes."),
  ask("late", "What if the note changes?"), answer("Bob is asked again."),
  ask("cut", "What if bob stops?"), answer("Its record is found again."),
  ask("panes", "What about two panes?"), answer("Both show it."),
  ask("undo", "Can it be undone?"), answer("Yes."),
  ask("took", "How long did it take?"), answer("Ten minutes."),
  ask("took2", "Which one is planned too?"), answer("This one."),
  `${ask("run", "Did the second agent find out?")}`.replace(" [type::", " [[agents/2026/k4|🤖 k4]] [type::"), answer("It did."),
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
  const { press, look, gone } = hands(client);
  const pass = (text) => console.log(`PASS ${text}`);
  const shoot = (name) => (options.out ? shared.capture(client, options.out, name, 900, "light", name) : null);
  const settle = (note, test, label) => until(() => test(read(note)), label).catch(async (error) => {
    throw new Error(`${error.message}; notices: ${JSON.stringify(await client.evaluate("window.noticed.slice(-4)"))}`);
  });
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
    // Reading view moves while it renders, so the box has to stay put first.
    let last = "";
    const at = await shared.waitFor(client, `(() => {
      const row = Array.from(document.querySelectorAll(".workspace-leaf.mod-active :is(.cm-line, li)")).filter((el) =>
        el.textContent.includes(${JSON.stringify(needle)}) && el.getClientRects().length).pop();
      const box = row?.querySelector("input[type=checkbox]");
      if (!box) return null;
      box.scrollIntoView({ block: "center" });
      const { left, top, width, height } = box.getBoundingClientRect();
      return width ? { x: left + width / 2, y: top + height / 2 } : null;
    })()`, (place) => Boolean(place) && last === (last = JSON.stringify(place)), `the checkbox of ${needle}`, 8000);
    for (const event of ["mousePressed", "mouseReleased"]) {
      await client.call("Input.dispatchMouseEvent", { type: event, ...at, button: "left", clickCount: 1 });
    }
  };
  const cardsOpened = () => client.evaluate("window.cardsOpened");
  await client.evaluate(`(() => {
    window.cardsOpened = 0;
    window.noticed = [];
    new MutationObserver((changes) => {
      for (const { addedNodes } of changes) for (const node of addedNodes) {
        if (node.querySelector?.(".bob-answer-card")) window.cardsOpened += 1;
        for (const el of node.querySelectorAll?.(".notice") || []) window.noticed.push(el.textContent);
      }
    }).observe(document.body, { childList: true });
  })()`);

  if (options.part !== "no-record") await withRecord();
  if (options.part !== "record") await withoutRecord();

  async function withRecord() {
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

    await client.evaluate('app.plugins.plugins["bob-ledger-tools"].agentCardModal?.close()');
  }

  // --- Without a record, and what can go wrong on the way ---------------------
  async function withoutRecord() {
    const editor = "app.workspace.activeEditor.editor";
    const only = async (note, mode) => {
      await client.evaluate(`app.workspace.getLeavesOfType("markdown").slice(1).forEach((leaf) => leaf.detach())`);
      await show(note, mode);
    };
    const card = async (needle) => look(`the card of ${needle}`, ({ title, message }) => title.includes(needle) && !message);
    const drop = async (needle) => {
      await card(needle);
      await press("d", CTRL);
    };
    const dropped = (needle, text = read(LAB)) => {
      const rows = text.split("\n");
      const at = rows.findIndex((row) => row.includes(needle));
      // A file that is being written can be read empty.
      return at >= 0 && rows[at].startsWith("- [x]") && / · ❓ no record$/.test(rows[at + 1]);
    };
    // The gesture goes on after the close, and takes no key until it is over.
    const idle = () => shared.waitFor(client, `!${CYCLER}.ctrlEnterGestureBusy && !${CYCLER}.ctrlEnterGesturePendingKeyup`, Boolean, "the gesture is over", 8000);
    const isDropped = async (needle) => {
      await settle(LAB, (text) => dropped(needle, text), `${needle}: closed without a record`);
      await idle();
    };
    const filed = fs.readdirSync(path.join(vault, "question")).length;

    await only(LAB);
    await on("Is it worth");
    await press("Enter", CTRL);
    await drop("Is it worth");
    await isDropped("Is it worth");
    assert.match(read(LAB), /— No\. · ❓ no record\n\t\t- Not at all\.\n/, "the details stay");
    assert.match(await caret(), /Is it worth/, "the caret stays on the task");
    await shoot("no-record");
    await on("Does it need");
    await press("Enter", CTRL);
    await drop("Does it need");
    await isDropped("Does it need");
    pass("Ctrl+D closes without a record, with or without an answer");

    await only(LAB, "preview");
    await click("Can a click drop it?");
    await drop("Can a click drop");
    await isDropped("Can a click drop");
    await only(LAB);
    await on("Can a cycle drop");
    await client.evaluate('app.commands.executeCommandById("task-status-cycler:cycle-task-status-forward")');
    await drop("Can a cycle drop");
    await isDropped("Can a cycle drop");
    await on("Can a count drop");
    await client.evaluate(`(() => {
      const { editor, file } = app.workspace.activeEditor;
      void ${CYCLER}.cycleTaskStatusRange(editor, file, 1, 2);
    })()`);
    await drop("Can a count drop");
    await isDropped("Can a count drop");
    await settle(LAB, (text) => /^- \[\/\] #task Order the case/m.test(text), "the row below cycles too");
    assert.doesNotMatch(line("Can a count drop", LAB), /\^\S+$/, "no block ID is made up for it");
    pass("a click, a cycle and a counted cycle close without a record");

    // The question's note is not open.
    await only(LAB_DAY);
    for (const [needle, target] of [["Can its link drop", "- [[lab#^link]]"], ["Can its embed drop", "![[lab#^embed]]"]]) {
      await on(target);
      await press("Enter", CTRL);
      await drop(needle);
      await isDropped(needle);
    }
    await on("lab#^far");
    await press("Enter", CTRL);
    await card("Can its link file");
    await press("Enter");
    await settle(LAB, (text) => /- \[x\] #task Can its link file .*\n\t- 🅰️ .*❓ record\]\]/.test(text), "filed in a closed note");
    await idle();
    // What Ctrl+Enter does on it in Vim mode.
    await on("0900");
    await client.evaluate(`(() => {
      const { editor, file } = app.workspace.activeEditor;
      void ${CYCLER}.completeActivePomodoroTask(editor, file);
    })()`);
    await drop("Can a Pomodoro drop");
    await isDropped("Can a Pomodoro drop");
    await settle(LAB_DAY, (text) => /^- \[x\] .*0900/m.test(text), "the Pomodoro closes too");
    pass("links, an embed and a Pomodoro close a question whose note is closed");

    await client.evaluate(`app.plugins.plugins["bob-ledger-tools"].openAgentCard({
      pathPart: "agents/2026/k4", stem: "k4", sourcePath: ${JSON.stringify(LAB)}, lineText: ${JSON.stringify(line("Did the second", LAB))},
    }) && true`);
    await shared.waitFor(client, 'Boolean(document.querySelector(".bob-agent-card"))', Boolean, "the Agent Card", 8000);
    await press("Enter");
    await drop("Did the second");
    await settle(RUN2, (text) => /^state: accepted$/m.test(text), "the second run is accepted");
    await client.evaluate('app.plugins.plugins["bob-ledger-tools"].agentCardModal?.close()');
    assert.ok(dropped("Did the second"));
    assert.equal(fs.readdirSync(path.join(vault, "question")).length, filed + 1, "only one record was filed");
    pass("Accept & close takes a question without a record");

    // The note changes while bob writes: the change is made once, further down.
    await only(LAB);
    await on("What if the note changes?");
    setMode("late");
    await press("Enter", CTRL);
    await card("What if the note");
    await press("Enter");
    await until(() => records("what_if_the_note").length === 1, "the record is there first");
    await client.evaluate(`${editor}.replaceRange("Typed meanwhile.\\n", { line: 5, ch: 0 })`);
    await settle(LAB, (text) => /Typed meanwhile\.\n[^]*- \[x\] #task What if the note .*\n\t- 🅰️ .*❓ record\]\]/.test(text), "closed further down");
    await idle();
    setMode("real");
    assert.equal(read(LAB).match(/what_if_the_note/g).length, 1);
    pass("an edit while bob files moves the change, and nothing is lost");

    // bob writes the record, and its answer never arrives.
    await on("What if bob stops?");
    const open = read(LAB);
    setMode("cut");
    await press("Enter", CTRL);
    await card("What if bob stops");
    await press("Enter");
    await look("the reason", ({ message }) => message.startsWith("Bob stopped"));
    await press("Escape");
    await gone();
    setMode("real");
    assert.equal(read(LAB), open, "the question stays open");
    assert.equal(records("what_if_bob").length, 1);
    await press("Enter", CTRL);
    const again = await card("What if bob stops");
    assert.match(again.update, /^Updates its record, question\/what_if_bob/);
    assert.deepEqual(again.buttons, ["keep open", "answer and close"], "a question with a record can't drop it");
    await press("Enter");
    await settle(LAB, (text) => /- \[x\] #task What if bob .*\n\t- 🅰️ .*❓ record\]\]/.test(text), "closed with that record");
    await idle();
    assert.equal(records("what_if_bob").length, 1);
    pass("a stop between the record and the note is made good by closing again");

    // One Undo step at a time: the close, then the mark.
    await on("Can it be undone?");
    const whole = await client.evaluate(`${editor}.getValue()`);
    for (const key of ["d", "Enter"]) {
      await press("Enter", CTRL);
      await card("Can it be undone");
      await press(key, key === "d" ? CTRL : 0);
      await settle(LAB, (text) => /- \[x\] #task Can it be undone/.test(text), "closed");
      await idle();
      await new Promise((resolve) => setTimeout(resolve, 400));
      let steps = 0;
      while (steps < 5 && await client.evaluate(`${editor}.getValue()`) !== whole) {
        await client.evaluate(`${editor}.undo()`);
        steps += 1;
      }
      assert.equal(await client.evaluate(`${editor}.getValue()`), whole, "Undo gives the note back");
      console.log(`undo steps: ${steps}`);
      await client.evaluate("app.workspace.activeEditor.save?.() ?? app.workspace.activeLeaf.view.save()");
    }
    assert.equal(records("can_it_be").length, 1);
    await on("Can it be undone?");
    await press("Enter", CTRL);
    assert.match((await card("Can it be undone")).update, /^Updates its record/);
    await press("Enter");
    await settle(LAB, (text) => /- \[x\] #task Can it be undone.*\n\t- 🅰️ .*❓ record\]\]/.test(text), "closed again");
    await idle();
    assert.equal(records("can_it_be").length, 1, "the record is adopted");
    pass("Undo takes back the close and the change, and closing again adopts the record");

    // The same note in two panes.
    await client.evaluate(`(async () => {
      const leaf = app.workspace.getLeaf("split");
      await leaf.openFile(app.vault.getAbstractFileByPath(${JSON.stringify(LAB)}), { active: true });
      app.workspace.setActiveLeaf(leaf, { focus: true });
    })()`);
    const texts = () => client.evaluate('app.workspace.getLeavesOfType("markdown").map(({ view }) => view.editor.getValue())');
    assert.equal((await texts()).length, 2);
    await on("What about two panes?");
    await press("Enter", CTRL);
    await drop("What about two panes");
    await isDropped("What about two panes");
    await shared.waitFor(client, 'new Set(app.workspace.getLeavesOfType("markdown").map(({ view }) => view.editor.getValue())).size === 1', Boolean, "both panes agree", 8000);
    assert.ok(dropped("What about two panes", (await texts())[0]));
    pass("both panes of one note show the close");

    // A question planned today: Esc on the Took card writes nothing.
    await only(LAB);
    for (const [needle, key] of [["How long did it take", "d"], ["Which one is planned", "Enter"]]) {
      await on(needle);
      const before = [read(LAB), read(TODAY)];
      const took = () => shared.waitFor(client, 'Boolean(document.querySelector(".bob-took-card"))', Boolean, `the Took card of ${needle}`, 8000);
      for (const cancel of [true, false]) {
        await press("Enter", CTRL);
        await card(needle);
        await press(key, key === "d" ? CTRL : 0);
        await took();
        if (cancel) {
          await press("Escape");
          await shared.waitFor(client, '!document.querySelector(".bob-took-card")', Boolean, "the Took card is gone", 8000);
          await new Promise((resolve) => setTimeout(resolve, 400));
          assert.deepEqual([read(LAB), read(TODAY)], before, "nothing is written");
        } else {
          await shared.waitFor(client, 'document.querySelectorAll(".bob-took-keycap").length > 0', Boolean, "the choices", 8000);
          // Five minutes, or no session at all.
          await press(key === "d" ? "1" : "0");
        }
      }
      await settle(LAB, (text) => text.split("\n").find((row) => row.includes(needle)).startsWith("- [x]"), `${needle}: done`);
      await settle(TODAY, (text) => text.trim() && text !== before[1] && (key !== "d" || /^- \[x\] \(.*QUESTION\n\t- .*lab#\^took/m.test(text)), "its link is settled");
      await idle();
      if (key === "d") assert.ok(dropped(needle));
      else assert.match(read(LAB), /Which one is planned .*\n\t- 🅰️ .*❓ record\]\]/);
    }
    pass("the Took card comes before any write, and its time is recorded after the close");
  }
}

main({
  prefix: "bob-question-close-e2e-",
  note: DEV,
  notes: {
    [DAY]: "# Day\n\n- [[dev#^link]]\n",
    [LAB]: LAB_NOTE,
    [LAB_DAY]: "# Lab day\n\n- [[lab#^link]]\n- ![[lab#^embed]]\n- [[lab#^far]]\n\n## Pomodoros\n\n- [ ] (**0900-0930**) — QUESTION\n\t- ![[lab#^pom]]\n",
    [TODAY]: "# Today\n\n## Pomodoros\n\n- [ ] () — QUESTION\n\t- [[lab#^took]]\n\t- [[lab#^took2]]\n",
    [RUN]: AGENT,
    [RUN2]: AGENT.replace("agent: k3", "agent: k4").replace("run: run-1", "run: run-2").replace("dev#^run", "lab#^run").replace("[[dev]]", "[[lab]]"),
    "agents.md": '---\ntype: "[[area]]"\n---\n# Agents\n',
  },
  hotkeys: { "task-status-cycler:toggle-task-open-done": [{ modifiers: ["Ctrl"], key: "Enter" }] },
  config: "agent_card:\n  actions: true\n",
  plugins: ["bob-ledger-tools", "bob-navigation-hotkeys", "task-status-cycler"],
  ready: `${ANSWERS_READY} && ${CYCLER}?.api`,
  scenarios,
});
