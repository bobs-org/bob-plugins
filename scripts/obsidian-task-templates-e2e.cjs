#!/usr/bin/env node
// The Ctrl+T card in a real Obsidian, over a scratch vault and a real bob
// (docs/bob-chips.md, "Add tasks from a template"). Real keys go through the
// debugger, and a shim logs every bob that starts. `BOB_BIN` names a bob that
// has `bob templates`.
//
//   BOB_BIN=/path/to/bob xvfb-run -a node --experimental-websocket \
//     scripts/obsidian-task-templates-e2e.cjs --out /tmp/task-templates-look
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { CTRL, NOTE, hands, main, options, shared } = require("./obsidian-answer-card-e2e.cjs");
const { createScratch, finishScratch } = require("./e2e-scratch.cjs");

const day = (offset) => {
  const now = new Date();
  const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset);
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((part) => String(part).padStart(2, "0")).join("-");
};
const YESTERDAY = day(-1);
const TODAY = day(0);
const area = (title) => `---\ntype: "[[area]]"\nparent: "[[root]]"\n---\n# ${title}\n`;
const PROSE = Array.from({ length: 120 }, (_, i) => `Line ${i + 1} of the note.`).join("\n");
const TEMPLATES = `task_templates:
  - id: day-summary
    name: Day summary
    key: d
    draft: "Summarize {yesterday} @gtd_daily^day-{yesterday}"
  - id: week-review
    name: Week review
    key: w
    draft: |
      Summarize {yesterday} ^day-{yesterday}

      Draft the review of {yesterday} ^review-{yesterday} &^day-{yesterday}

      @@gtd_daily
  - id: plants
    name: Water the plants
    key: p
    draft: "Water the plants ^plants-{today}"
  - id: tidy
    name: Tidy up
    key: t
    draft: "Tidy the notes of {today} @gtd_daily^tidy-{today} %o:agent"
  - id: broken
    name: Broken
    draft: "Summarize {last_week} @gtd_daily"
`;

// Every bob that Obsidian starts, in order.
const tools = createScratch({ prefix: "bob-templates-e2e-bob-" });
const log = path.join(tools.dir, "started");
const shim = path.join(tools.dir, "bob");
fs.writeFileSync(log, "");
fs.writeFileSync(shim, `#!/bin/sh\nprintf '%s\\n' "$*" >> '${log}'\nexec '${process.env.BOB_BIN}' "$@"\n`, { mode: 0o755 });
process.env.BOB_BIN = shim;
process.once("exit", (code) => finishScratch(tools, { success: code === 0 }));
const started = () => fs.readFileSync(log, "utf8").split("\n").filter(Boolean);
const adds = () => started().filter((line) => line.startsWith("templates add"));

const CARD = `(() => {
  const card = document.querySelector(".bob-template-card");
  if (!card) return null;
  const texts = (selector) => Array.from(card.querySelectorAll(selector), (el) => el.innerText.replace(/\\s+/g, " ").trim());
  return { rows: texts(".bob-template-row"), selected: texts(".bob-template-row.is-selected .bob-template-name")[0], tasks: texts(".bob-template-task"),
    facts: texts(".bob-template-fact"), problems: texts(".bob-template-problem"), warnings: texts(".bob-template-warning"),
    main: texts(".is-main")[0] || null, text: card.innerText };
})()`;
// What a person would see wrong: Obsidian's own close button, or a spill.
const SHAPE = `(() => {
  const modal = document.querySelector(".bob-template-modal");
  const seen = Array.from(modal.querySelectorAll("*")).filter((el) => el.getClientRects().length);
  const frame = modal.getBoundingClientRect();
  return seen.filter((el) => {
    const box = el.getBoundingClientRect();
    return el.matches(".modal-close-button, .modal-header-button") || box.left < frame.left - 1 || box.right > frame.right + 1 || box.bottom > frame.bottom + 1;
  }).map((el) => el.className);
})()`;
const TABS = `(() => { let tabs = 0; app.workspace.iterateRootLeaves(() => { tabs += 1; }); return tabs; })()`;
const EDITOR = "app.workspace.activeEditor?.editor";

async function scenarios(client, { vault, env, read }) {
  const { press } = hands(client);
  const pass = (text) => console.log(`PASS ${text}`);
  const wait = (source, test, label, ms = 15000) => shared.waitFor(client, source, test, label, ms);
  const card = (label, test = () => true) => wait(CARD, (value) => Boolean(value && test(value)), label);
  const gone = () => wait(CARD, (value) => value === null, "the card is gone");
  const file = (note, test, label) => wait("true", () => fs.existsSync(path.join(vault, note)) && test(read(note)), label);
  const tasks = (note, id) => read(note).split("\n").filter((line) => line.startsWith("- [") && line.endsWith(` ^${id}`)).length;
  const shoot = async (name) => {
    if (!options.out) return;
    for (const scheme of ["dark", "light"]) {
      await shared.setTheme(client, scheme);
      await shared.capture(client, options.out, `${name}-${scheme}`, 900, scheme, name);
    }
  };
  const open = async (note) => {
    await shared.openNote(client, note);
    await client.evaluate(`${EDITOR}.focus()`);
  };
  // Off for hotkeys: Obsidian ignores trusted keys while focus is emulated.
  const hotkey = async () => {
    await client.call("Emulation.setFocusEmulationEnabled", { enabled: false });
    await press("t", CTRL);
    await client.call("Emulation.setFocusEmulationEnabled", { enabled: true });
  };
  const config = path.join(env.XDG_CONFIG_HOME, "bob/config.yml");
  const configText = fs.readFileSync(config, "utf8");

  await wait("true", () => started().includes("templates list -f json"), "the first list");
  const store = 'app.plugins.plugins["bob-chips"].templateStore';
  await wait(`${store}.list && ${store}.list.templates.length`, (count) => count === 5, "five templates");

  // Ctrl+T is also "New tab" here.
  await open(NOTE);
  const before = read(NOTE);
  const tabs = await client.evaluate(TABS);
  await hotkey();
  let state = await card("the card");
  assert.equal(await client.evaluate(TABS), tabs, "no new tab");
  assert.deepEqual(state.rows, ["d Day summary ＋ 1", "w Week review ＋ 2", "p Water the plants ＋ 1", "t Tidy up ＋ 1", "Broken ⊘ can't add"]);
  assert.deepEqual(await client.evaluate(SHAPE), []);
  await shoot("open");
  pass("Ctrl+T opens the card, not a new tab");

  // Looking around starts nothing.
  let quiet = started().length;
  await press("w");
  state = await card("Week review", (value) => value.selected === "Week review");
  assert.deepEqual(state.facts, [`depends on Summarize ${YESTERDAY}`]);
  assert.equal(state.main, "⏎ add 2");
  await shoot("week");
  for (const [key, name] of [["ArrowDown", "Water the plants"], ["t", "Tidy up"], ["ArrowDown", "Broken"]]) {
    await press(key);
    state = await card(name, (value) => value.selected === name);
    // Listed, and never added: this vault has nothing to run it.
    if (key === "t") {
      assert.deepEqual([state.main, state.tasks], ["⏎ add 1 · starts an agent", [`＋ Tidy the notes of ${TODAY} 🤖 gtd_daily`]]);
      await shoot("agent");
    }
  }
  assert.match(state.problems[0], /^⊘ Line 1: .*last_week/);
  assert.equal(state.main, null);
  await shoot("broken");
  await press("Enter");
  await press("[", CTRL);
  await gone();
  await hotkey();
  await card("the card again");
  await press("q");
  await gone();
  await client.evaluate(`${EDITOR}.focus()`);
  for (const letter of "typing ") await client.call("Input.insertText", { text: letter });
  await client.evaluate(`(async () => {
    const scroller = app.workspace.activeLeaf.view.containerEl.querySelector(".cm-scroller");
    for (let top = 0; top < 3000; top += 150) {
      scroller.scrollTop = top;
      await new Promise((resolve) => requestAnimationFrame(resolve));
    }
  })()`);
  await shared.sleep(2500);
  assert.deepEqual(started().slice(quiet), [], "bob started while looking, typing or scrolling");
  await client.evaluate(`${EDITOR}.undo()`);
  pass("choosing, typing and scrolling start no bob");

  // Ctrl+T, w, Return, Return.
  await open(NOTE);
  await client.evaluate(`${EDITOR}.setCursor({ line: 6, ch: 0 })`);
  const editorText = await client.evaluate(`${EDITOR}.getValue()`);
  await hotkey();
  await press("w");
  await Promise.all([press("Enter"), press("Enter")]);
  await press("Enter");
  await gone();
  await press("Enter");
  await file("gtd_daily.md", () => tasks("gtd_daily.md", `review-${YESTERDAY}`) > 0, "the tasks");
  await shared.sleep(1000);
  assert.deepEqual([tasks("gtd_daily.md", `day-${YESTERDAY}`), tasks("gtd_daily.md", `review-${YESTERDAY}`)], [1, 1]);
  assert.deepEqual(adds(), ["templates add week-review"]);
  assert.equal(await client.evaluate(`${EDITOR}.getValue()`), editorText, "no Return reached the note");
  assert.equal(await client.evaluate("app.workspace.getActiveFile().path"), NOTE);
  assert.equal(read(NOTE).trimEnd(), before.trimEnd());
  await shoot("added");
  pass("Ctrl+T, w, Return adds one set, however often Return is pressed");

  // Now they exist.
  quiet = adds().length;
  await hotkey();
  await press("w");
  state = await card("already added", (value) => value.main === "⏎ open");
  assert.deepEqual(state.rows.slice(0, 2), ["d Day summary ✓ already added", "w Week review ✓ already added"]);
  await shoot("done");
  await press("Enter");
  await wait("app.workspace.getActiveFile()?.path", (value) => value === "gtd_daily.md", "the last task's note");
  await wait(`${EDITOR}.getLine(${EDITOR}.getCursor().line)`, (line) => line.includes(`^review-${YESTERDAY}`), "the last task");
  assert.equal(adds().length, quiet);
  pass("Return on a finished set opens its last task");

  // An edit that is not saved yet counts, and bob keeps it.
  await client.evaluate(`(() => {
    const editor = ${EDITOR};
    const text = editor.getValue();
    editor.setValue(text.split("\\n").filter((line) => !line.includes(" ^review-")).join("\\n") + "\\nJust typed.\\n");
  })()`);
  await hotkey();
  await press("w");
  await card("one of two", (value) => value.rows[1] === "w Week review ＋ 1 of 2");
  await shoot("part");
  await press("Enter");
  await gone();
  await file("gtd_daily.md", () => tasks("gtd_daily.md", `review-${YESTERDAY}`) > 0, "the task again");
  assert.match(read("gtd_daily.md"), /Just typed\./);
  assert.equal(tasks("gtd_daily.md", `day-${YESTERDAY}`), 1);
  pass("a deleted task is offered at once, and open edits are saved before bob writes");

  // A task without a note: into the open area note, or the inbox when none is open.
  await open("health.md");
  await hotkey();
  await press("p");
  await card("the open area", (value) => /health$/.test(value.tasks[0]));
  await press("Enter");
  await gone();
  await file("health.md", (text) => text.includes(`^plants-${TODAY}`), "the plants in the open note");
  await client.evaluate(`(() => { app.workspace.detachLeavesOfType("markdown"); document.activeElement?.blur(); })()`);
  await wait("app.workspace.getActiveFile()", (value) => value === null, "no open note");
  await hotkey();
  await press("p");
  await card("the inbox", (value) => /mac_inbox$/.test(value.tasks[0]));
  await press("Enter");
  await gone();
  await file("mac_inbox.md", (text) => text.includes(`^plants-${TODAY}`), "the plants in the inbox");
  assert.deepEqual(adds().slice(-2), ["templates add plants --into health.md", "templates add plants"]);
  pass("Ctrl+T works from no note, and names where a task goes");

  // The config.
  const shown = () => wait(CARD, Boolean, "the open card");
  await hotkey();
  await shown();
  fs.writeFileSync(config, configText.replace("name: Day summary", "name: Yesterday"));
  await card("the renamed template", (value) => value.rows[0].includes("Yesterday"));
  fs.writeFileSync(config, "task_templates: [");
  state = await card("the old list", (value) => value.warnings.length > 0);
  assert.match(state.warnings[0], /^! This list is from \d\d:\d\d\. /);
  assert.equal(state.rows.length, 5);
  await shoot("stale");
  fs.writeFileSync(config, configText.replace(/task_templates:[\s\S]*/, ""));
  state = await card("no templates", (value) => value.rows.length === 0 && /No templates yet/.test(value.text));
  assert.match(state.text, /task_templates:/);
  await shoot("empty");
  await press("Escape");
  await gone();
  pass("the card follows the config, and keeps the last good list");
}

main({
  prefix: "bob-task-templates-e2e-",
  note: `${area("Dev")}\n${PROSE}\n`,
  notes: {
    "gtd_daily.md": area("GTD daily"), "health.md": area("Health"), "mac_inbox.md": area("Mac inbox"),
    // bob needs the Blocked status to write a task that waits.
    ".obsidian/plugins/obsidian-tasks-plugin/data.json": JSON.stringify({
      statusSettings: { customStatuses: [{ symbol: "?", name: "Blocked", type: "ON_HOLD", nextStatusSymbol: " ", availableAsCommand: true }] },
    }),
    ".obsidian/plugins/bob-command-mode/data.json": JSON.stringify({ settings: { bobPath: shim, osNotifications: false } }),
  },
  config: TEMPLATES,
  plugins: ["bob-command-mode", "bob-chips"],
  ready: 'app.plugins.plugins["bob-command-mode"]?.api?.commandMode?.read && app.plugins.plugins["bob-chips"]?.templateStore',
  scenarios,
});
