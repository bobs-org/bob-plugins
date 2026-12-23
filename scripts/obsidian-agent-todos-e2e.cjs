#!/usr/bin/env node
// The `#agent` TODO question in a real Obsidian: every key that can arm a task,
// one task's TODO pill across panes, and the questions bob itself asks. Unit
// tests stub the lifecycle API and miss the guard around a held Ctrl+Enter.
// Isolated scratch vault, profile and bob state. Never opens the live vault.
//
//   BOB_BIN=/path/to/bob node --experimental-websocket \
//     scripts/obsidian-agent-todos-e2e.cjs [-e PATH] [-r REPORT] [--only GROUP]
//
// BOB_BIN names a bob whose `bob bank flag` has `--agent-todos`. Only the `bob`
// and `prj` groups need it.
// BOB_TODO_CARD_SHOTS=DIR also saves light, dark and forced-colors screenshots.
"use strict";

// First, so that every bob this starts keeps its state and lock to itself.
const { STATE_HOME } = require("./hermetic-bob-env.cjs");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const base = require("./obsidian-task-reqs-e2e.cjs");

const { ALT, CTRL, SHIFT, key, readEditor, waitFor } = base;
process.once("exit", () => fs.rmSync(STATE_HOME, { recursive: true, force: true }));

const HELP = "Usage: BOB_BIN=PATH node --experimental-websocket scripts/obsidian-agent-todos-e2e.cjs "
  + "[-e PATH] [-r REPORT] [--only gestures|flow|bob|prj]";
const NEEDS_BOB = ["bob", "prj"];
const CARD = ".bob-agent-todo-modal";
const EDITOR = "window.app.workspace.activeEditor.editor";
const js = (value) => JSON.stringify(value);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// The open TODO card, or null.
const READ = `(() => {
  const card = document.querySelector("${CARD}");
  if (!card) return null;
  const texts = (selector) => Array.from(card.querySelectorAll(selector), (el) => el.textContent.trim());
  return {
    cards: document.querySelectorAll("${CARD}").length,
    title: texts(".bob-agent-todo-title")[0],
    rows: texts(".bob-agent-todo-row"),
    buttons: texts(".bob-agent-todo-keep, .bob-agent-todo-confirm"),
    safe: document.activeElement === card.querySelector(".bob-agent-todo-keep"),
  };
})()`;

// `key` lets go at once. A real press is still down when a card opens.
async function press(client, input) {
  const payload = base.keyPayload(input);
  await client.call("Input.dispatchKeyEvent", { type: payload.text ? "keyDown" : "rawKeyDown", ...payload });
  await sleep(80);
  await client.call("Input.dispatchKeyEvent", { type: "keyUp", ...payload });
  await sleep(40);
}

async function openCard(client, title, buttons, rows) {
  const card = await waitFor(client, READ, (found) => found && found.safe, "a TODO card with its safe button focused", 15_000)
    .catch(async (error) => {
      const state = await readEditor(client);
      throw new Error(error.message + "; notices " + js(state && state.notices));
    });
  // The key hint sits in the button.
  const expected = { cards: 1, title, rows, buttons: [buttons[0], buttons[1] + "y"], safe: true };
  assert.deepEqual(card, expected);
}

// One press has to be enough, even right after the Ctrl+Enter that asked.
async function answer(client, input) {
  await key(client, input);
  await base.waitForGone(client, CARD, "TODO card");
  await sleep(500);
}

async function shoot(client, name) {
  const dir = process.env.BOB_TODO_CARD_SHOTS;
  if (!dir) return;
  fs.mkdirSync(dir, { recursive: true });
  for (const look of ["light", "dark", "forced"]) {
    await client.evaluate(`(() => { const body = document.body.classList;
      body.toggle("theme-dark", ${look === "dark"}); body.toggle("theme-light", ${look !== "dark"}); return true; })()`);
    await client.call("Emulation.setEmulatedMedia", {
      features: [{ name: "forced-colors", value: look === "forced" ? "active" : "none" }],
    });
    await sleep(250);
    const { data } = await client.call("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync(path.join(dir, `${name}-${look}.png`), Buffer.from(data, "base64"));
  }
  await client.call("Emulation.setEmulatedMedia", { features: [] });
}

// ---------------------------------------------------------------- gestures

const chord = (name, modifiers) => ({ key: name, modifiers });
const CONVERT = chord("]", CTRL | SHIFT);
const BOX = chord("]", CTRL);
const SPLIT = chord("T", CTRL | SHIFT);
const UP = chord("]", ALT);
const DOWN = chord("[", ALT);
const TOGGLE = chord("Enter", CTRL);

const BULLET = "- Hosting\n  - Pick a host #agent\n    - TODO: compare prices\n";
const OWNER = "- [ ] #task Hosting ^own\n";
const OPEN = "- [ ] #task Pick a host #agent ^pick\n\t- TODO: compare prices\n";
const DONE = "- [x] #task Pick a host #agent [completion:: 2026-12-20] ^pick\n\t- TODO: compare prices\n";
const CANCELLED = "- [-] #task Pick a host #agent [cancelled:: 2026-12-20] ^pick\n\t- TODO: compare prices\n";
const NEW_TASK = /- \[ \] #task Pick a host .*#agent/;
const REOPENED = /^- \[[^x-]\] #task Pick a host .*#agent/m;
const EDIT = ["compare prices", "compare 3 prices"];

const PROMOTE = ["Promote to an #agent task with 1 TODO?", ["Don't promote", "Promote anyway"]];
const SPLIT_ASK = ["Split into an #agent task with 1 TODO?", ["Don't split", "Split anyway"]];
const CARRY = ["Carry into an #agent task with 1 TODO?", ["Don't carry", "Carry anyway"]];
const REOPEN = ["Reopen #agent task with 1 TODO?", ["Keep closed", "Reopen anyway"]];

// `ask` is the card, which `at` + `press` opens. `landed` proves the approved
// write. With `edit` the note changes under the card, and without `ask` no card
// may open.
const gestures = [
  { name: "Ctrl+Shift+] on a tagged bullet", ask: PROMOTE, press: CONVERT, at: [1, 6], doc: BULLET, landed: NEW_TASK, shots: "promote" },
  { name: "Ctrl+] on a tagged #task bullet", ask: PROMOTE, press: BOX, at: [0, 8],
    doc: "- #task Pick a host #agent\n\t- TODO: compare prices\n", landed: NEW_TASK },
  { name: "Ctrl+Shift+T on a tagged bullet", ask: SPLIT_ASK, press: SPLIT, at: [1, 6],
    doc: OWNER + "\t- Pick a host #agent\n\t\t- TODO: compare prices\n", landed: NEW_TASK },
  { name: "Ctrl+Shift+T on a tagged requirement", ask: CARRY, press: SPLIT, at: [1, 8],
    doc: OWNER + "\t- [ ] Pick a host #agent\n\t\t- TODO: compare prices\n", landed: NEW_TASK },
  { name: "Alt+] on a cancelled tagged task", ask: REOPEN, press: UP, at: [0, 14], doc: CANCELLED, landed: REOPENED, shots: "reopen" },
  { name: "Alt+[ on a closed tagged task", ask: REOPEN, press: DOWN, at: [0, 14], doc: DONE, landed: REOPENED },
  { name: "Ctrl+Enter on a closed tagged task", ask: REOPEN, press: TOGGLE, at: [0, 14], doc: DONE, landed: REOPENED },
  { name: "Ctrl+Enter on a link to a closed tagged task", ask: REOPEN, press: TOGGLE, at: [2, 8],
    doc: DONE + "- See [[#^pick]]\n", landed: REOPENED },
  { name: "a changed TODO voids the answer to a reopen", ask: REOPEN, press: DOWN, at: [0, 14], doc: DONE, edit: EDIT },
  { name: "a changed TODO voids the answer to a promotion", ask: PROMOTE, press: CONVERT, at: [1, 6], doc: BULLET, edit: EDIT },
  { name: "closing a tagged task with a TODO asks nothing", press: TOGGLE, at: [0, 14], doc: OPEN,
    landed: /^- \[x\] #task Pick a host .*#agent/m },
  { name: "reopening a tagged task without a TODO asks nothing", press: DOWN, at: [0, 14], doc: DONE.replace("TODO: ", ""), landed: REOPENED },
];

async function runGesture(client, entry) {
  const text = async () => (await readEditor(client)).doc;
  const landed = () => waitFor(client, EDITOR + ".getValue()", (doc) => entry.landed.test(doc), "the write", 8000);
  const start = async () => {
    await base.closeStrayModals(client);
    await base.setDoc(client, entry.doc, entry.at);
    await press(client, entry.press);
    if (entry.ask) await openCard(client, ...entry.ask, ["TODO: compare prices"]);
  };
  await base.setMode(client, false, true);
  await start();
  if (!entry.ask) {
    await landed();
    await sleep(400);
    assert.equal(await client.evaluate(READ), null, "no card");
    return;
  }
  if (entry.shots) await shoot(client, entry.shots);
  if (entry.edit) {
    const [from, to] = entry.edit;
    await client.evaluate(`(() => { const editor = ${EDITOR}; const at = editor.getValue().indexOf(${js(from)});
      editor.replaceRange(${js(to)}, editor.offsetToPos(at), editor.offsetToPos(at + ${from.length})); return true; })()`);
    await answer(client, "y");
    const { doc, notices } = await readEditor(client);
    assert.equal(doc, entry.doc.replace(from, to), "a stale answer writes nothing");
    assert.ok(notices.length > 0, "and a notice says so");
    return;
  }
  await answer(client, "Enter");
  assert.equal(await text(), entry.doc, "Enter leaves the note as it was");
  await start();
  await answer(client, "y");
  await landed();
  assert.equal(await client.evaluate(READ), null, "it asks once");
}

// -------------------------------------------------------------------- flow

const TODAY = base.gestureDropDate();
const DAILY = `${TODAY.slice(0, 4)}/${TODAY.replace(/-/g, "")}.md`;
const MENTIONS = [
  "- [ ] #task Bob tasks should support `TODO`s ^mentions",
  "\t- [ ] Bob must warn before the `#agent` tag is added to any task containing TODOs.",
  "\t- [ ] A task containing a TODO is treated and rendered differently.",
  "",
].join("\n");
const FLOW_NOTES = {
  "Site.md": "- [ ] #task Move the site ^move\n\t- A plain note\n- [ ] #task Other ^other\n",
  "Mentions.md": MENTIONS,
  "Links.md": "Before the release: [[Site#^move]].\n\n- [ ] #task Launch ^launch\n\t- ⛓️ **DEPENDS ON:** [[Site#^move]]\n",
  [DAILY]: "## Pomodoros\n\n- [ ] (0900-0930)\n\t- [[Site#^move]]\n",
};
const SITE = `window.app.workspace.getLeavesOfType("markdown").map((leaf) => leaf.view).find((view) => view.file?.path === "Site.md")`;
// Every pill, by note.
const PILLS = `(() => { const found = {};
  for (const { view } of window.app.workspace.getLeavesOfType("markdown")) {
    found[view.file.path] = Array.from(view.containerEl.querySelectorAll(".bob-todo-pill"), (pill) =>
      (pill.closest(".bob-dep-chip") ? "chip " : "") + pill.textContent + (pill.getClientRects().length ? "" : " (hidden)")).sort();
  }
  return found; })()`;

// Create notes, then wait for Obsidian to index them.
const createNotes = (client, notes) => client.evaluate(`(async () => {
  const { vault } = window.app;
  for (const [file, text] of Object.entries(${js(notes)})) {
    const folder = file.split("/").slice(0, -1).join("/");
    if (folder && !vault.getAbstractFileByPath(folder)) await vault.createFolder(folder);
    await vault.create(file, text);
  }
  await new Promise((resolve) => setTimeout(resolve, 1200));
  return true; })()`, 30_000);

// One task seen from everywhere at once, from no TODO to one and back.
async function runFlow(client) {
  const marks = () => client.evaluate(`${SITE}.containerEl.querySelectorAll(".bob-todo-mark").length`);
  const edit = (body) => client.evaluate(`(() => { const editor = ${SITE}.editor; ${body}; return true; })()`);
  const expectPills = (expected, label) => {
    const sorted = (value) => js(Object.entries(value).sort());
    return waitFor(client, PILLS, (found) => sorted(found) === sorted(expected), label, 8000);
  };
  await base.closeStrayModals(client);
  await createNotes(client, FLOW_NOTES);
  await client.evaluate(`(async () => { const { vault, workspace } = window.app;
    workspace.leftSplit.collapse(); workspace.rightSplit.collapse();
    const open = (leaf, file) => leaf.openFile(vault.getAbstractFileByPath(file), { state: { mode: "source", source: false } });
    const work = workspace.getLeaf(false); await open(work, "Site.md");
    const right = workspace.createLeafBySplit(work, "vertical"); await open(right, "Links.md");
    await open(workspace.createLeafBySplit(right, "horizontal"), ${js(DAILY)});
    await open(workspace.createLeafBySplit(work, "horizontal"), "Mentions.md");
    workspace.setActiveLeaf(work, { focus: true }); return true; })()`, 30_000);
  const none = { "Site.md": [], "Mentions.md": [], "Links.md": [], [DAILY]: [] };
  await expectPills(none, "no pill at first, and none for a mention");

  // Unsaved, in every pane.
  await edit(`editor.setCursor({ line: 1, ch: 15 }); editor.focus(); editor.replaceRange("\\n\\t- TODO: x", { line: 1, ch: 15 })`);
  const one = { ...none, "Site.md": ["TODO 1"], "Links.md": ["TODO 1", "chip TODO 1"], [DAILY]: ["TODO 1"] };
  await expectPills(one, "TODO 1 everywhere");
  assert.equal(await marks(), 1);

  const fold = `window.app.commands.executeCommandById("editor:toggle-fold")`;
  await edit(`editor.setCursor({ line: 0, ch: 3 }); ${fold}`);
  await waitFor(client, `Boolean(${SITE}.containerEl.querySelector(".cm-foldPlaceholder"))`, Boolean, "a folded task");
  await expectPills(one, "TODO 1 on the folded task");
  await shoot(client, "flow-folded");
  await client.evaluate(fold);

  // Typing the tag by hand is never interrupted, but it shows.
  await edit("editor.focus(); editor.setCursor({ line: 0, ch: 25 })");
  for (const char of " #agent") await key(client, char === "#" ? { key: "#", vk: 51 } : char);
  await edit("editor.setCursor({ line: 3, ch: 14 })");
  assert.match(await client.evaluate(SITE + ".editor.getValue()"), /Move the site #agent \^move/);
  await expectPills({ ...one, "Site.md": ["⚠ TODO 1"] }, "the armed pill");
  assert.equal(await client.evaluate(READ), null, "no card for typing");
  await shoot(client, "flow-armed");

  await edit(`editor.replaceRange("Use athena", { line: 2, ch: 3 }, { line: 2, ch: 10 })`);
  await expectPills(none, "no pill once the TODO is resolved");
  assert.equal(await marks(), 0);
}

// ------------------------------------------------------------- bob and prj

const ASK_REOPEN = [...REOPEN, ["TODO: late"]];
const RESTORE_NOTES = {
  "work.md": "---\ntype: \"[[area]]\"\n---\n- [ ] #task Live ^live\n",
  "done/work_done.md": "---\nparent: \"[[work]]\"\n---\n\n## 2026-12\n\n- [x] #task Old one #agent [completion:: 2026-12-20] ^old\n\t- TODO: late\n",
  "Jump.md": "- See [[done/work_done#^old]]\n",
};
const MONTH = "bank/2026-12.md";
const FLAG_NOTES = {
  "bank.md": "---\nparent: \"[[cash]]\"\n---\n\n# 🏦 Bank\n",
  "cash.md": "---\ntype: \"[[area]]\"\n---\n\n## Tasks\n",
  [MONTH]: "---\nmonth: 2026-12\n---\n\n# 🏦 December 2026\n\n## Tue Dec 22\n- [ ] $4.79 Amazon Reta ^bank-a1b2c3d4\n",
};
const FLAG_TITLE = "Call the bank #agent TODO: which card?";
const FLAG_NOTE = "Ask about the refund";
// What the Bank Flag Card holds, or null.
const FLAG_CARD = `(() => { const card = document.querySelector(".bob-bank-flag-card");
  if (!card) return null;
  const inputs = Array.from(card.querySelectorAll(".bob-bank-flag-input"));
  return { values: inputs.map((input) => input.value), focused: inputs.indexOf(document.activeElement),
    error: card.querySelector(".bob-bank-flag-error")?.textContent || "" }; })()`;

const readNote = (client, file) => client.evaluate(`window.app.vault.adapter.read(${js(file)})`);
const waitForNote = (client, file, pattern, label) =>
  waitFor(client, `window.app.vault.adapter.read(${js(file)})`, (text) => pattern.test(text), label, 15_000);

// Open a note in a tab of its own, with the cursor on the line that has `text`.
const openAt = (client, file, text, ch) => client.evaluate(`(async () => { const { vault, workspace } = window.app;
  const leaf = workspace.getLeaf("tab");
  await leaf.openFile(vault.getAbstractFileByPath(${js(file)}), { state: { mode: "source", source: false } });
  workspace.setActiveLeaf(leaf, { focus: true });
  const { editor } = leaf.view; editor.focus();
  editor.setCursor({ line: editor.getValue().split("\\n").findIndex((line) => line.includes(${js(text)})), ch: ${ch} });
  return true; })()`, 30_000);

// bob writes only to a vault in Git. Returns the vault, once it is surely ours.
async function commitVault(client) {
  const vault = await client.evaluate("window.app.vault.adapter.basePath");
  assert.match(path.basename(path.dirname(vault)), /^bob-reqs-e2e-/, "a scratch vault");
  const git = (...args) => execFileSync("git", args, { cwd: vault, stdio: "pipe" });
  if (!fs.existsSync(path.join(vault, ".git"))) {
    git("init", "-q");
    git("config", "user.name", "t");
    git("config", "user.email", "t@example.com");
  }
  git("add", "-A");
  git("commit", "-q", "--allow-empty", "-m", "fixture");
  return vault;
}

async function runRestore(client) {
  await createNotes(client, RESTORE_NOTES);
  await commitVault(client);
  await openAt(client, "Jump.md", "See", 12);
  await press(client, TOGGLE);
  await openCard(client, ...ASK_REOPEN);
  await answer(client, "Enter");
  assert.equal(await readNote(client, "done/work_done.md"), RESTORE_NOTES["done/work_done.md"], "a no leaves the archive alone");
  await client.evaluate(`(() => { ${EDITOR}.focus(); ${EDITOR}.setCursor({ line: 0, ch: 12 }); return true; })()`);
  await press(client, TOGGLE);
  await openCard(client, ...ASK_REOPEN);
  await answer(client, "y");
  await waitForNote(client, "work.md", /- \[ \] #task Old one #agent.*\n\t- TODO: late/, "the restored open task");
  await waitForNote(client, "done/work_done.md", /^(?![^]*Old one)/, "an archive without it");
}

async function runFlag(client) {
  const card = (expected, label) => waitFor(client, FLAG_CARD, (found) => js(found) === js(expected), label, 15_000);
  const focus = (index) => client.evaluate(`document.querySelectorAll(".bob-bank-flag-card .bob-bank-flag-input")[${index}].focus()`);
  const ask = ["Arm #agent with 1 TODO?", ["Keep untagged", "Arm anyway"], ["TODO: which card?"]];
  await createNotes(client, FLAG_NOTES);
  await commitVault(client);
  await openAt(client, MONTH, "Amazon", 10);
  await press(client, chord("f", ALT));
  await waitFor(client, FLAG_CARD, (found) => found && found.focused === 0, "the Bank Flag Card", 15_000);
  // The generated title is selected, so typing replaces it.
  await client.call("Input.insertText", { text: FLAG_TITLE });
  await focus(1);
  await client.call("Input.insertText", { text: FLAG_NOTE });
  await focus(0);
  const typed = { values: [FLAG_TITLE, FLAG_NOTE], focused: 0, error: "" };
  await card(typed, "the typed title and note");

  await press(client, "Enter");
  await openCard(client, ...ask);
  await shoot(client, "bank-flag");
  await answer(client, "Enter");
  await card(typed, "the Bank Flag Card as it was, and focused");
  for (const file of ["cash.md", MONTH]) {
    assert.equal(await readNote(client, file), FLAG_NOTES[file], "a no writes nothing to " + file);
  }

  await press(client, "Enter");
  await openCard(client, ...ask);
  await answer(client, "y");
  await waitForNote(client, "cash.md", /- \[ \] #task Call the bank #agent TODO: which card\? [^]*Ask about the refund/, "the flag task");
  await waitForNote(client, MONTH, /Amazon Reta .*\[\[cash#\^flag-[0-9a-f]{8}\|⚑\]\]/, "the row's link");
  await base.waitForGone(client, ".bob-bank-flag-card", "Bank Flag Card");
}

async function runProject(client) {
  const file = "Launch.md";
  await createNotes(client, {
    [file]: "---\ntype: \"[[project]]\"\nstatus: wip\n---\n\n- [ ] #task #prj Launch ^prj\n\t- TODO: pick a date\n\n## Tasks\n\n- [ ] #task Write it ^write\n",
  });
  const vault = await commitVault(client);
  execFileSync(process.env.BOB_BIN, ["projects", "cancel", "-o", "-b", vault, "Launch"], {
    env: { ...process.env, BOB_DIR: vault, XDG_CONFIG_HOME: path.join(path.dirname(vault), "xdg") },
    stdio: "pipe",
  });
  const launch = path.join(vault, file);
  const cancelled = fs.readFileSync(launch, "utf8").replace("Launch", "Launch #agent");
  assert.match(cancelled, /^- \[-\] #task #prj Launch #agent/m);
  fs.writeFileSync(launch, cancelled);
  await sleep(1500);
  await openAt(client, file, "^prj", 14);
  await press(client, UP);
  await openCard(client, ...REOPEN, ["TODO: pick a date"]);
  await answer(client, "Enter");
  assert.equal(fs.readFileSync(launch, "utf8"), cancelled, "a no leaves the project cancelled");
  await client.evaluate(`(() => { ${EDITOR}.focus(); return true; })()`);
  await press(client, UP);
  await openCard(client, ...REOPEN, ["TODO: pick a date"]);
  await answer(client, "y");
  await waitForNote(client, file, /^- \[[^x-]\] #task #prj Launch #agent[^]*^- \[[^x-]\] #task Write it/m, "the reopened project");
}

// A case with its own `run`, after whatever the case before it left open.
const runOwn = async (client, entry) => {
  await base.closeStrayModals(client);
  await base.setMode(client, false, true);
  await entry.run(client);
};
const groups = {
  gestures: { cases: gestures, run: runGesture },
  flow: { cases: [{ name: "one task's TODO in its note, links, chip and ledger", run: runFlow }], run: runOwn },
  bob: {
    cases: [
      { name: "Ctrl+Enter on a link to an archived tagged task", run: runRestore },
      { name: "the Bank Flag Card asks, and a no keeps it open", run: runFlag },
    ],
    run: runOwn,
  },
  prj: { cases: [{ name: "Alt+] on the tagged ^prj of a cancelled project", run: runProject }], run: runOwn },
};

async function main() {
  const args = base.parseArgs(process.argv.slice(2));
  if (args.help) return console.log(HELP);
  if (args.selfTest) return base.selfTest();
  const bob = process.env.BOB_BIN;
  if (bob ? !path.isAbsolute(bob) : !args.only || NEEDS_BOB.includes(args.only)) {
    const error = new Error("unrun: set BOB_BIN to the absolute path of a bob whose `bob bank flag` has `--agent-todos`");
    error.exitCode = 2;
    throw error;
  }
  if (bob) {
    // An archived task is restored by the `bob` on PATH, not the configured one.
    fs.symlinkSync(bob, path.join(STATE_HOME, "bob"));
    process.env.PATH = STATE_HOME + path.delimiter + process.env.PATH;
  }
  await base.runE2e(args, {
    defaultGroups: Object.keys(groups),
    groups,
    configLines: bob ? ["stats:", "  bob_path: " + js(bob)] : [],
  });
}

main().catch((error) => {
  console.error(error.stack || error);
  process.exitCode = error.exitCode || 1;
});
