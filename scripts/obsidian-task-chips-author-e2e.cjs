#!/usr/bin/env node
// BOB_BIN=/path/to/bob xvfb-run -a node scripts/obsidian-task-chips-author-e2e.cjs --out DIR
// A scratch vault with real Bob Chips, Command Mode and Ledger Tools. Exercise
// the editor, then compare the three kinds on plain and Blocked task rows.
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { CTRL, hands, main, options, shared } = require("./obsidian-answer-card-e2e.cjs");
const { createScratch, finishScratch } = require("./e2e-scratch.cjs");

const tools = createScratch({ prefix: "bob-author-tools-" });
process.once("exit", (code) => finishScratch(tools, { success: code === 0 }));
const shim = path.join(tools.dir, "bob");
fs.writeFileSync(shim, `#!/bin/sh
export BOB_CONFIG_FILE="$XDG_CONFIG_HOME/bob/config.yml"
exec '${process.env.BOB_BIN}' "$@"
`, { mode: 0o755 });
process.env.BOB_BIN = shim;
const config = `task_templates:
  - id: daily
    name: Day summary
    draft: "Summarize {yesterday} @reviews^day-{yesterday}"
  - id: weekly
    name: Week review
    draft: |
      Summarize {yesterday} ^day-{yesterday}

      Draft the week review ^week-{today} &^day-{yesterday}

      @@reviews
  - id: plants
    name: Water plants
    draft: "Water the plants ^plants-{today}"
  - id: read
    name: Read notes
    draft: "Read the notes ^read-{today}"
`;
const yesterday = new Date();
yesterday.setDate(yesterday.getDate() - 1);
const date = [yesterday.getFullYear(), yesterday.getMonth() + 1, yesterday.getDate()].map(n => String(n).padStart(2, "0")).join("-");
const area = '---\ntype: "[[area]]"\nparent: "[[root]]"\n---\n';
const peers = " `copy[Copy]: sample` `run[Plan]: bob plan`";
const group = (status) => [
  ["Ready", "plants"], ["Partly added", "weekly"], ["Adding", "read"],
  ["Already added", "daily"], ["Unknown", "unknown"],
].map(([label, id]) => "- [" + status + "] #task " + label + " `add: " + id + "`" + peers +
  (status === "?" ? " #prj_is_blocked" : "")).join("\n");
const examples = [
  "## Open chores", group(" "), "", "## Blocked chores", group("?"), "",
  "## Finished chores", "- [x] #task Done `add: plants`" + peers, "- [-] #task Canceled `add: weekly`" + peers, "",
].join("\n");

const plugin = 'app.plugins.plugins["bob-chips"]';
const store = plugin + ".templateStore";
const view = "app.workspace.activeLeaf.view";
const editor = view + ".editor";
const card = plugin + ".copyChipAuthorModal";
const field = card + ".templateField.input";
async function scenarios(client) {
  const { press, type } = hands(client);
  const wait = (expr, test, what) => shared.waitFor(client, expr, test, what, 12000);
  const click = async (selector, modifiers = 0) => {
    const point = await client.evaluate(`(() => {
      const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`);
    for (const type of ["mousePressed", "mouseReleased"]) {
      await client.call("Input.dispatchMouseEvent", { type, ...point, button: "left", clickCount: 1, modifiers });
    }
  };
  const capture = async (name) => {
    if (!options.out) return;
    await client.call("Input.dispatchMouseEvent", { type: "mouseMoved", x: 850, y: 655 });
    for (const theme of ["light", "dark"]) {
      await shared.setTheme(client, theme);
      await shared.sleep(320);
      await shared.capture(client, options.out, name + "-" + theme, 900, theme, "live");
    }
  };
  await shared.setViewport(client, 900, 720);
  await wait(store + ".list?.templates.length", (n) => n === 4, "templates");
  await shared.openNote(client, "author.md");
  await client.evaluate(`${editor}.focus(); ${editor}.setCursor({ line: 0, ch: 7 }); true`);
  await press("y", CTRL | 8);
  await wait(card + "?.copyChipKind", (kind) => kind === "copy", "make a chip");
  await click(".bob-copy-author-kind-option:last-child");
  await click(".bob-add-author-input");
  await type("typo");
  await press("Enter");
  await wait(card + "?.statusEl.textContent", (text) => /No template/.test(text), "unknown ID blocks Return");
  await client.evaluate(field + ".select()");
  await type("week review");
  await press("Enter");
  await wait(card + "?.statusEl.textContent", (text) => /Choose a match/.test(text), "name alone cannot save");
  await press("ArrowDown");
  assert.equal(await client.evaluate(field + ".value"), "weekly");
  await wait(card + ".templateField.preview.innerText", (text) => /Draft the week review/.test(text), "tasks preview");
  await capture("author");
  await press("Enter");
  const saved = async (expected) => {
    await wait("!" + card, Boolean, "card closed");
    await wait(editor + ".getValue()", text => text.trim() === expected, expected);
    await shared.sleep(250);
  };
  await saved("Review `add: weekly`");
  await client.evaluate(`${editor}.setCursor({ line: 0, ch: 0 }); true`);
  await wait(`Boolean(${view}.containerEl.querySelector(".bob-add-chip"))`, Boolean, "live task chip");
  await click(".cm-editor .bob-add-chip", 1);
  await wait(card + "?.copyChipKind", (kind) => kind === "add", "edit a chip");
  await click(".bob-copy-author-label");
  await type("Read");
  await click(".bob-add-author-option:first-child");
  await press("Enter");
  await saved("Review `add[Read]: daily`");
  await client.evaluate(`${editor}.focus(); ${editor}.setCursor({ line: 0, ch: 0 }); true`);
  await press("y", CTRL | 8);
  await wait(card + "?.copyChipKind", (kind) => kind === "add", "edit from the row");
  await click(".bob-copy-author-kind-option:first-child");
  await press("Enter");
  await saved("Review `copy[Read]: daily`");
  console.log("PASS create, refuse an unknown ID, edit with Alt+Click, convert to Copy");

  await shared.openNote(client, "examples.md");
  const count = (selector) => `${view}.containerEl.querySelectorAll(${JSON.stringify(selector)}).length`;
  await wait(count('.HyperMD-task-line[data-bob-block="prj"] .bob-add-chip'), n => n === 5, "five red Blocked rows");
  // Hold transient states for a stable image without issuing any writes.
  await client.evaluate(`${store}.adding.set("read", Promise.resolve()); ${store}.emit(); true`);
  for (const state of ["ready", "partial", "adding", "existing", "unavailable", "closed"]) {
    await wait(count(".bob-add-chip.is-" + state), n => n === 2, "two " + state + " chips");
  }
  await capture("chips");
  await shared.openNote(client, "checking.md");
  await client.evaluate(`${store}.adding.clear(); ${store}.now = () => new Date(2000, 0, 1); ${store}.emit(); true`);
  await wait(count(".bob-add-chip.is-loading"), n => n === 10, "checking the new day");
  await capture("loading");
  console.log("PASS every chip state on ordinary, Blocked and finished chores");
}

main({
  prefix: "bob-author-e2e-", note: "Scratch vault\n", config, scenarios,
  notes: {
    "author.md": "Review \n", "examples.md": examples,
    "checking.md": examples.replace(/(Ready|Partly added|Adding|Already added|Unknown) `add:/g, "Checking dates `add:"),
    "reviews.md": area + "- [ ] #task Summarize " + date + " ^day-" + date + "\n",
    ".obsidian/plugins/bob-command-mode/data.json": JSON.stringify({ settings: { bobPath: shim, osNotifications: false } }),
    ".obsidian/plugins/obsidian-tasks-plugin/data.json": JSON.stringify({
      statusSettings: { customStatuses: [{ symbol: "?", name: "Blocked", type: "ON_HOLD", nextStatusSymbol: " ", availableAsCommand: true }] },
    }),
  },
  plugins: ["bob-command-mode", "bob-chips", "bob-ledger-tools"],
  ready: plugin + "?.templateStore && app.plugins.plugins['bob-ledger-tools']",
});
