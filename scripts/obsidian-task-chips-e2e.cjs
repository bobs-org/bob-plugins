#!/usr/bin/env node
// BOB_BIN=/absolute/path/to/bob npm run test:e2e:task-chips
// Trusted Meta+Enter and pointer events, a real bob, and a disposable vault.
// The shim records every subprocess and pins Bob's clock across midnight.
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { NOTE, main, options, shared } = require("./obsidian-answer-card-e2e.cjs");
const { createScratch, finishScratch } = require("./e2e-scratch.cjs");

const tools = createScratch({ prefix: "bob-chip-clock-" });
process.once("exit", (code) => finishScratch(tools, { success: code === 0 }));
const shim = path.join(tools.dir, "bob");
const log = path.join(tools.dir, "started");
const clock = path.join(tools.dir, "clock");
// While this file exists, `bob templates add` waits.
const hold = path.join(tools.dir, "hold");
const today = new Date();
const tomorrow = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1, 0, 1);
const date = (d) => [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
fs.writeFileSync(clock, date(today) + " 23:59:00");
fs.writeFileSync(log, "");
fs.writeFileSync(shim, `#!/bin/sh
printf '%s\\n' "$*" >> '${log}'
export BOB_CONFIG_FILE="$XDG_CONFIG_HOME/bob/config.yml"
export BOB_NOW="$(cat '${clock}')"
case "$*" in "templates add"*) while [ -e '${hold}' ]; do sleep 0.05; done ;; esac
exec '${process.env.BOB_BIN}' "$@"
`, { mode: 0o755 });
process.env.BOB_BIN = shim;
const starts = () => fs.readFileSync(log, "utf8").split("\n").filter(Boolean);
const adds = () => starts().filter((line) => line.startsWith("templates add"));
const area = (name) => `---\ntype: "[[area]]"\nparent: "[[root]]"\n---\n# ${name}\n`;
const config = `task_templates:
  - id: plants
    name: Water plants
    draft: "Water the plants ^water-{today}"
  - id: review
    name: Daily review
    draft: |
      First task ^first-{today}

      Final task ^final-{today}

      @@reviews
`;
const rows = [
  "- [ ] #task Review [[home]] today `add: review` ^go",
  "- [ ] #task Choose `add: review` or `run: bob templates list` ^two",
  "- [x] #task Last week `add: review` ^closed",
  "- [-] #task Canceled `add: review` ^cancel",
  "- [ ] #task Unknown `add: unknown` ^bad",
  "- [?] #task Blocked `add[Water]: plants` ^blocked",
];
const note = area("Chores") + "\n" + rows.join("\n") + "\n";
const MAIL = "mail/test.md";
const LIST = "list.md";
const CHIPS = 'app.plugins.plugins["bob-chips"]';
const STORE = `${CHIPS}.templateStore`;
const VIEW = "app.workspace.activeLeaf.view";
const EDIT = `${VIEW}.editor`;
const ACTIVE = "app.workspace.getActiveFile()?.path";
const HINT = `${VIEW}.containerEl.querySelector(".bob-run-chip-hint")?.textContent`;
const NOTICES = 'Array.from(document.querySelectorAll(".notice"), n => n.textContent).join(" ")';
const TARGET = `${CHIPS}.api.commandChips.targetAt(${VIEW})`;

async function scenarios(client, { read }) {
  const wait = (expr, test, label) => shared.waitFor(client, expr, test, label, 10000);
  const pass = (msg) => console.log("PASS " + msg);
  const open = async (path, mode) => {
    const result = await shared.openNote(client, path, mode);
    assert.equal(result.path, path);
  };
  const cursor = async (needle, ch = 0) => {
    const line = (await client.evaluate(`${EDIT}.getValue()`)).split("\n").findIndex((s) => s.includes(needle));
    assert.ok(line >= 0, needle);
    await client.evaluate(`(() => { ${EDIT}.focus(); ${EDIT}.setCursor({ line: ${line}, ch: ${ch} }); })()`);
    await shared.sleep(180);
  };
  const key = async () => {
    await client.call("Emulation.setFocusEmulationEnabled", { enabled: false });
    const data = { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, modifiers: 4 };
    for (const type of ["rawKeyDown", "keyUp"]) await client.call("Input.dispatchKeyEvent", { type, ...data });
    await client.call("Emulation.setFocusEmulationEnabled", { enabled: true });
  };
  const click = async (selector, modifiers = 0) => {
    const point = await client.evaluate(`(() => {
      const r = ${VIEW}.containerEl.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`);
    for (const type of ["mousePressed", "mouseReleased"]) {
      await client.call("Input.dispatchMouseEvent", { type, ...point, button: "left", clickCount: 1, modifiers });
    }
  };
  const faces = (suffix = "") => `Array.from(${VIEW}.containerEl.querySelectorAll(".bob-add-chip${suffix} .bob-run-chip-face"), e => e.textContent)`;
  const shoot = async (name) => {
    await client.call("Input.dispatchMouseEvent", { type: "mouseMoved", x: 15, y: 15 });
    await shared.sleep(100);
    if (options.out) await shared.capture(client, options.out, name, 900, "light", "live");
  };
  await wait(`${STORE}.list?.templates?.length`, (n) => n === 2, "the catalog");
  await open(LIST);
  await wait(faces(), (items) => items.length > 0, "live chips");
  await shared.sleep(800);
  const quiet = starts().length;
  const count = await client.evaluate(`(async () => {
    const view = ${VIEW}.containerEl;
    const scroller = view.querySelector(".cm-scroller");
    const seen = new Set();
    for (let top = 0; top <= scroller.scrollHeight; top += 180) {
      scroller.scrollTop = top;
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      for (const el of view.querySelectorAll(".bob-add-chip .bob-run-chip-label")) seen.add(el.textContent);
    }
    return seen.size;
  })()`);
  assert.equal(count, 50);
  await shared.sleep(700);
  assert.deepEqual(starts().slice(quiet), []);
  pass("scrolling past 50 live chips starts no bob");

  await client.call("Input.dispatchMouseEvent", { type: "mouseMoved", x: 10, y: 10 });
  await open(NOTE);
  await cursor("^go");
  await wait(HINT, (text) => /Add 2/.test(text), "Add hint");
  assert.equal(await client.evaluate(`${TARGET}.kind`), "add");
  assert.deepEqual(await client.evaluate(faces(".is-closed")), ["Daily review", "Daily review"]);
  assert.deepEqual(await client.evaluate(faces(".is-unavailable")), ["unknown"]);
  await shoot("ready");
  await cursor("^go", rows[0].indexOf("home"));
  assert.equal(await client.evaluate(`${TARGET}.state`), "none");
  // The new tab is active before its note has finished opening, and a note
  // opened in between would lose to it. So wait for the whole open.
  await client.evaluate(`(() => {
    const { workspace } = app;
    const follow = workspace.openLinkText;
    window.linkOpened = false;
    workspace.openLinkText = async function (...link) {
      workspace.openLinkText = follow;
      await follow.apply(this, link);
      window.linkOpened = true;
    };
  })()`);
  await key();
  await wait("window.linkOpened", (opened) => opened === true, "the link opens");
  await wait(ACTIVE, (path) => path === "home.md", "the link's note");
  await open(NOTE);
  for (const [row, message] of [["^two", /move onto one/], ["^closed", /Ctrl\+T/], ["^bad", /No template/]]) {
    await cursor(row);
    await key();
    await wait(NOTICES, (text) => message.test(text), "refusal on " + row);
  }
  await open(MAIL);
  await cursor("Untrusted");
  await key();
  await wait(NOTICES, (text) => /mail\//.test(text), "mail refusal");
  assert.deepEqual(adds(), []);
  pass("link priority, mixed ambiguity, completed chore, unknown ID and protected mail");

  await open(NOTE);
  await cursor("^go");
  await click(".bob-add-chip.is-ready", 1);
  await wait(`${CHIPS}.copyChipAuthorModal?.copyChipKind ?? null`, (kind) => kind === "add", "Alt+Click edits a task chip");
  await client.evaluate(`${CHIPS}.copyChipAuthorModal.copyChipCancel()`);
  await click(".bob-add-chip.is-ready", 8);
  await wait(`${CHIPS}.templateCard?.selectedId`, (id) => id === "review", "Shift+Click selects the template");
  await client.evaluate(`${CHIPS}.templateCard.close()`);
  assert.deepEqual(adds(), []);
  await cursor("^go");
  // Both presses have to land during one run, however fast bob is.
  fs.writeFileSync(hold, "");
  await key();
  await key();
  await wait("true", () => adds().length > 0, "the first press");
  await shared.sleep(180);
  fs.rmSync(hold);
  await wait(faces(".is-existing"), (items) => items.includes("Daily review"), "live ✓");
  await wait(HINT, (text) => /Open/.test(text), "Open hint");
  assert.deepEqual(adds(), ["templates add review --into dev.md"]);
  assert.equal(read(NOTE).trimEnd(), note.trimEnd());
  for (const id of ["first", "final"]) assert.equal(read("reviews.md").split("^" + id + "-" + date(today)).length, 2);
  await shoot("existing");
  await key();
  await wait(ACTIVE, (path) => path === "reviews.md", "open last task");
  await wait(`${EDIT}.getLine(${EDIT}.getCursor().line)`, (line) => /Final task/.test(line), "last task line");
  pass("Alt+Click edits, Shift+Click previews, two fast presses add once, ✓ appears without reload, next press opens last task");

  await open(NOTE, "reading");
  await wait(`${VIEW}.containerEl.querySelector("button.bob-add-chip.is-ready")?.innerText ?? ""`, (text) => /Water/.test(text), "blocked chore in Reading view");
  await click("button.bob-add-chip.is-ready");
  await wait(faces(".is-existing"), (items) => items.includes("Water"), "Reading ✓");
  assert.equal(adds()[1], "templates add plants --into dev.md");
  assert.ok(read(NOTE).includes("^water-" + date(today)));
  assert.ok(read(NOTE).includes(rows[5]));
  pass("Reading click on a blocked chore adds into its own note and keeps the chore open");

  await open(NOTE);
  await cursor("^go");
  await wait(HINT, (text) => /Open/.test(text), "yesterday's checkmark");
  fs.writeFileSync(clock, date(tomorrow) + " 00:01:00");
  await client.evaluate(`${STORE}.now = () => new Date(${tomorrow.getTime()}); true`);
  await key();
  await wait("true", () => read("reviews.md").includes("^final-" + date(tomorrow)), "tomorrow's tasks");
  assert.equal(adds().length, 3);
  pass("midnight refreshes the dates before acting on yesterday's ✓");

  // A pre-templates bob has no templates entries in its catalog.
  await client.evaluate(`(async () => {
    const plugin = app.plugins.plugins["bob-command-mode"];
    const catalog = plugin.commandModeCatalog;
    plugin.commandModeCatalog = { ...catalog, entries: catalog.entries.filter(e => !e.id.startsWith("templates")) };
    await ${STORE}.refresh();
  })()`);
  await wait(faces(".is-unavailable"), (items) => items.includes("Daily review"), "old bob face");
  await cursor("^go");
  await key();
  await wait(NOTICES, (text) => /too old.*Update/.test(text), "old bob notice");
  assert.equal(adds().length, 3);
  pass("a catalog without templates asks for a bob update and adds nothing");
}

main({
  prefix: "bob-task-chips-e2e-", note, config, scenarios,
  notes: {
    "reviews.md": area("Reviews"), "mac_inbox.md": area("Inbox"),
    [MAIL]: "Untrusted `add: review`\n",
    [LIST]: Array.from({ length: 50 }, (_, i) => "Row " + i + " `add[Read " + i + "]: review`\n\n").join(""),
    ".obsidian/plugins/bob-command-mode/data.json": JSON.stringify({ settings: { bobPath: shim, osNotifications: false } }),
    ".obsidian/plugins/obsidian-tasks-plugin/data.json": JSON.stringify({
      statusSettings: { customStatuses: [{ symbol: "?", name: "Blocked", type: "ON_HOLD", nextStatusSymbol: " ", availableAsCommand: true }] },
    }),
  },
  plugins: ["bob-command-mode", "bob-chips", "bob-navigation-hotkeys"],
  hotkeys: { "bob-navigation-hotkeys:open-reference-pdf-in-highlights": [{ modifiers: ["Meta"], key: "Enter" }] },
  ready: `${CHIPS}?.templateStore && app.plugins.plugins["bob-navigation-hotkeys"]?.commandChipDispatch`,
});
