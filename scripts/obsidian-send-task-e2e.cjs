#!/usr/bin/env node
// Send task to… (Ctrl+Shift+M, docs/send-task.md) in a real Obsidian, over the
// scratch vault of the unit tests and a real bob. Real keys go through the
// debugger, and the notes on disk say what happened. It never opens the live
// vault. `BOB_BIN` names a bob that files tasks as notes.
//
//   BOB_BIN=/path/to/bob xvfb-run -a node --experimental-websocket \
//     scripts/obsidian-send-task-e2e.cjs --out /tmp/send-task-look
"use strict";
const assert = require("node:assert/strict");
const { execFileSync, spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { CTRL, hands, options, shared } = require("./obsidian-answer-card-e2e.cjs");
const { createScratch, finishScratch } = require("./e2e-scratch.cjs");
const { stopGroup } = require("./e2e-process-group.cjs");
const NOTES = require("./fixtures/send-task/vault.json");

const SHIFT = 8;
const ALT = 1;
const PLUGINS = ["bob-ledger-tools", "bob-navigation-hotkeys"];
// Each step below should take a second or two. A busy host gets more.
const PATIENCE = 20000;
const now = new Date();
const TODAY = `${now.getFullYear()}/${now.getFullYear()}${[now.getMonth() + 1, now.getDate()]
  .map((part) => String(part).padStart(2, "0")).join("")}.md`;
const DAY = '---\ntype: "[[day]]"\n---\n## Pomodoros\n\n- [ ] () — FOOD\n\t- [[dev#^noodle]]\n- [ ] () — DEV\n\t- [[dev#^disk]]\n';
const CANCELLED = "The task here is cancelled and links to the note.";

// A bob that also writes down how it was called.
const SHIM = (bob, log) => `#!/bin/sh\nprintf '%s\\n' "$*" >> '${log}'\nexec '${bob}' "$@"\n`;

function fixture(dir, bob) {
  const vault = path.join(dir, "vault");
  const profile = path.join(dir, "profile");
  const shim = path.join(dir, "bob");
  const log = path.join(dir, "bob.log");
  fs.writeFileSync(log, "");
  fs.writeFileSync(shim, SHIM(bob, log), { mode: 0o755 });
  shared.writeNote(dir, "home/.config/bob/config.yml", `stats:\n  bob_path: ${shim}\n`);
  for (const [name, text] of Object.entries({ ...NOTES, [TODAY]: DAY })) shared.writeNote(vault, name, text);
  shared.writeNote(vault, ".gitignore", ".obsidian\n");
  const json = (file, value) => shared.writeNote(vault, `.obsidian/${file}`, JSON.stringify(value));
  json("app.json", { livePreview: true, showInlineTitle: false });
  json("community-plugins.json", PLUGINS);
  for (const id of PLUGINS) {
    for (const file of ["manifest.json", "main.js", "styles.css"]) {
      shared.writeNote(vault, `.obsidian/plugins/${id}/${file}`, fs.readFileSync(path.join(__dirname, "../plugins", id, file)));
    }
  }
  shared.initScratchGit(vault);
  shared.seedProfile(profile, fs.realpathSync(vault));
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(SASE|AI_AGENT|BOB_)/.test(name)));
  Object.assign(env, {
    HOME: path.join(dir, "home"), XDG_CONFIG_HOME: path.join(dir, "home/.config"), XDG_STATE_HOME: path.join(dir, "state"),
    BOB_DIR: vault, BOB_VAULT_SYNC_LOCK_FILE: path.join(dir, "lock"), BOB_VAULT_SYNC_STATE_FILE: path.join(dir, "sync.json"),
    DBUS_SESSION_BUS_ADDRESS: "disabled:",
  });
  const read = (name) => fs.readFileSync(path.join(vault, name), "utf8");
  return {
    vault, profile, env, read,
    // Every note, as text. Two equal snapshots mean that nothing was written.
    all: () => Object.fromEntries(Object.keys({ ...NOTES, [TODAY]: DAY }).map((name) => [name, read(name)])),
    // The merges bob ran since `from`: "check" for a dry run, "file" for a real one.
    calls: () => fs.readFileSync(log, "utf8").split("\n")
      .filter((line) => line.startsWith("task merge ") && !line.includes("-p , "))
      .map((line) => (line.includes("--dry-run") ? "check" : "file")),
  };
}

// The picker as a person sees it, or null.
const LOOK = `(() => {
  const box = Array.from(document.querySelectorAll(".bob-cnp")).find((el) =>
    el.querySelector(".bob-cnp-send-preview") && !el.closest(".modal-container.is-closing"));
  if (!box) return null;
  const shown = (el) => Boolean(el && el.getClientRects().length);
  const text = (el) => (shown(el) ? el.textContent : "");
  const strip = box.querySelector(".bob-cnp-send-preview");
  const picked = box.querySelector(".bob-cnp-row.is-selected");
  const list = box.querySelector(".bob-cnp-results").getBoundingClientRect();
  const row = picked && picked.getBoundingClientRect();
  return {
    rows: Array.from(box.querySelectorAll(".bob-cnp-row-title"), text),
    picked: picked ? text(picked.querySelector(".bob-cnp-row-title")) : "",
    chip: text(box.querySelector(".bob-cnp-send-chip")),
    strip: shown(strip) ? strip.innerText.split("\\n").map((line) => line.trim()).filter(Boolean) : [],
    busy: strip.getAttribute("aria-busy") === "true",
    dimmed: strip.classList.contains("is-stale"),
    status: text(box.querySelector(".bob-cnp-send-status")),
    fits: strip.scrollWidth <= strip.clientWidth && box.scrollWidth <= box.clientWidth &&
      (!row || (row.top >= list.top - 1 && row.bottom <= list.bottom + 1)),
  };
})()`;
// Where the cursor is: the note and the text of the line.
const CURSOR = `(() => {
  const view = app.workspace.activeLeaf && app.workspace.activeLeaf.view;
  if (!view || !view.file || !view.editor) return null;
  return [view.file.path, view.editor.getLine(view.editor.getCursor().line)];
})()`;

async function scenarios(client, files) {
  const { press, type } = hands(client);
  const pass = (text) => console.log(`PASS ${text}`);
  const times = {};
  const look = (label, test = () => true) =>
    shared.waitFor(client, LOOK, (picker) => Boolean(picker && test(picker)), label, PATIENCE);
  const closed = () => shared.waitFor(client, LOOK, (picker) => picker === null, "the picker to close", PATIENCE);
  const cursorOn = (note, line) => shared.waitFor(client, CURSOR,
    (at) => Boolean(at) && at[0] === note && line.test(at[1]), `the cursor on ${line} in ${note}`, PATIENCE);
  const retype = async (text) => {
    await client.evaluate('document.querySelector(".bob-cnp-input").select()');
    await type(text);
  };
  const open = async (task, note = "dev.md") => {
    await shared.openNote(client, note);
    await client.evaluate(`(() => {
      const { editor } = app.workspace.activeLeaf.view;
      const line = editor.getValue().split("\\n").findIndex((text) => text.includes(${JSON.stringify(task)}));
      if (line < 0) throw new Error("no such task");
      editor.setCursor({ line, ch: 0 });
      editor.focus();
    })()`);
    await press("M", CTRL | SHIFT);
    return look("the picker");
  };
  const undo = async () => {
    await shared.waitFor(client, `(() => {
      const button = Array.from(document.querySelectorAll(".notice button")).find((el) => el.textContent === "Undo");
      if (button) button.click();
      return Boolean(button);
    })()`, Boolean, "the Undo button", PATIENCE);
  };
  const settled = (label, test) => look(label, (picker) => picker.strip.length > 0 && !picker.busy && test(picker));
  const before = files.all();

  // Looking through the rows.
  await open("^noodle");
  await type("dev_ideas");
  let started = Date.now();
  let seen = await settled("the strip of a notebook", ({ strip }) => strip[0].includes("Ideas lab"));
  times["strip after the last key"] = Date.now() - started;
  assert.deepEqual(seen.strip.slice(1, 4), ["- Try the noodle place", "- 2 notes copied", CANCELLED]);
  // Bob reads the vault meanwhile, and the box still answers each key at once.
  await retype("dev#");
  await look("the sections of dev", (picker) => picker.chip === "dev › section" && picker.rows.includes("Future Work"));
  const slowest = await client.evaluate(`(async () => {
    const input = document.querySelector(".bob-cnp-input");
    let worst = 0;
    for (const text of ["f", "fu", "fut", "fu", "f", "a", "ap", "api", "ap", "a", ""]) {
      const start = performance.now();
      input.value = text;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      worst = Math.max(worst, performance.now() - start);
      await new Promise((resolve) => setTimeout(resolve, 60));
    }
    return worst;
  })()`);
  times["slowest key while bob ran"] = Math.round(slowest * 10) / 10;
  assert.ok(slowest < 100, `a key took ${slowest} ms`);
  for (let step = 0; step < 3; step += 1) await press("ArrowDown");
  seen = await settled("the strip of the fourth section", ({ picked, strip }) => strip[0] === `## ${picked}`);
  assert.equal(seen.picked, "API Design");
  // The strip takes room from the rows, and the highlighted one stays in view.
  await press("Escape");
  await retype("");
  await press("Backspace");
  for (let step = 0; step < 2; step += 1) await press("ArrowUp");
  seen = await settled("the strip of the last notebook", ({ picked, strip }) => picked === "sase_ideas" && strip[0].includes("Sase ideas"));
  assert.ok(seen.rows.length > 12 && seen.fits, "the highlighted row is covered");
  assert.deepEqual(files.all(), before);
  assert.ok(!files.calls().includes("file"));
  pass("the strip shows what bob would write, and looking writes nothing");

  // A new heading in this note.
  await retype("#iOS stuff");
  seen = await settled("the strip of a new section", ({ strip }) => strip[0].startsWith("## iOS stuff"));
  assert.deepEqual([seen.chip, seen.picked], ["dev › section", "iOS stuff"]);
  assert.match(seen.strip.join("\n"), /new section\n- Try the noodle place\n- 2 notes copied\nThe task here is cancelled/);
  for (const [name, width] of [["wide", 1000], ["narrow", 390]]) {
    await shared.setViewport(client, width, 800);
    for (const theme of ["light", "dark"]) {
      await shared.setTheme(client, theme);
      assert.ok((await look("the picker")).fits, `the strip fits when ${name}`);
      if (options.out) await shared.capture(client, options.out, `strip-${name}-${theme}`, width, theme, name);
    }
  }
  await shared.setTheme(client, "light");
  await shared.setViewport(client, 1000, 800);
  await settled("the strip again", ({ strip }) => strip[0].startsWith("## iOS stuff"));
  let runs = files.calls().length;
  started = Date.now();
  await press("Enter");
  await cursorOn("dev.md", /^- Try the noodle place$/);
  times["Enter to the cursor on the bullet"] = Date.now() - started;
  assert.deepEqual(files.calls().slice(runs), ["file"], "Enter reused the strip's dry run");
  assert.match(files.read("dev.md"), /\n## iOS stuff\n\n- Try the noodle place\n\t- \[ \] Ask Ana\n\t- Closed on Mondays\n$/);
  assert.match(files.read("dev.md"), /\n- \[-\] #task Try the noodle place .*\^noodle\n/);
  assert.match(files.read("dev.md"), /merged into \[\[(dev)?#iOS stuff\]\]/);
  assert.ok(!files.read(TODAY).includes("^noodle"), "the cancelled task left Today");
  if (options.out) await shared.capture(client, options.out, "filed", 1000, "light", "filed");
  pass("# with a new name files under a new heading here, and the cursor lands on the bullet");

  const undone = async () => {
    await undo();
    await shared.waitFor(client, "true", () => JSON.stringify(files.all()) === JSON.stringify(before), "Undo", PATIENCE);
  };
  // Every width and theme, for the state that is on screen.
  const looks = async (name) => {
    for (const [size, width] of [["wide", 1000], ["narrow", 390]]) {
      await shared.setViewport(client, width, 800);
      for (const theme of ["light", "dark"]) {
        await shared.setTheme(client, theme);
        assert.ok((await look("the picker")).fits, `${name} fits when ${size}`);
        if (options.out) await shared.capture(client, options.out, `${name}-${size}-${theme}`, width, theme, size);
      }
    }
    await shared.setTheme(client, "light");
    await shared.setViewport(client, 1000, 800);
  };
  await undone();
  pass("Undo restores every note that bob changed, Today included");

  // Alt+Enter moves the task and its ID, including the branch below it.
  await open("^beds", "garden.md");
  await type("dev+noodle");
  seen = await settled("the demotion preview", ({ strip }) =>
    strip.includes("⌥↵ make it a requirement · keeps ^beds"));
  assert.equal(seen.picked, "Try the noodle place");
  await looks("demote");
  assert.deepEqual(files.all(), before);
  runs = files.calls().length;
  await press("Enter", ALT);
  await cursorOn("dev.md", /^\t- \[ \] Plant the beds .*\^beds$/);
  assert.doesNotMatch(files.read("garden.md"), /\^beds\b/);
  assert.match(files.read("dev.md"), /\^beds\n\t\t- Sun from noon\n\t\t- \*\*SHOPS\*\*\n\t\t\t- Green Barn/);
  assert.ok(!files.calls().slice(runs).includes("file"));
  await undone();
  pass("Alt+Enter moves the task under its new owner and Undo restores both notes");

  // Into a task without a block ID, for a task that is in Today.
  await open("^noodle");
  await type("garden+");
  seen = await settled("the strip of a task", ({ chip, strip }) =>
    chip === "garden › task" && strip.at(-1).startsWith("⌥↵ A Pomodoro links to ^noodle"));
  assert.deepEqual(seen.rows,
    ["Plant the beds", "Water the beds", "Fix the gate", "Paint the gate", "Order the seeds"]);
  assert.deepEqual(seen.strip.slice(1, -1), ["- [ ] Try the noodle place", "- 2 notes copied",
    "The task here is cancelled and links to that task.", "“Try the noodle place” leaves FOOD",
    "Enter asks whether “Plant the beds” takes its place there."]);
  await looks("tasks");
  await press("Enter", ALT);
  await look("the demotion refusal", ({ status }) => status.startsWith("A Pomodoro links to ^noodle"));
  assert.deepEqual(files.all(), before);
  pass("Alt+Enter on a linked task explains why and leaves the picker open for a merge");
  await type("seeds");
  await settled("the note about the ID", ({ strip }) => strip[0].startsWith("This one has no block ID yet."));
  await press("Enter");
  seen = await look("the ID step", ({ chip }) => chip === "garden › block ID");
  assert.deepEqual(seen.rows, ["^order-seeds"]);
  await looks("block-id");
  assert.deepEqual(files.all(), before);
  await press("Enter");
  const TODAY_QUESTION = `(() => {
    const box = Array.from(document.querySelectorAll(".bob-cnp")).find((el) => !el.querySelector(".bob-cnp-send-preview"));
    return box ? box.textContent : "";
  })()`;
  await shared.waitFor(client, TODAY_QUESTION, (text) => /Order the seeds/.test(text) && /FOOD/.test(text), "the question about Today", PATIENCE);
  if (options.out) await shared.capture(client, options.out, "today-question", 1000, "light", "today");
  // That picker ignores an Enter right after it opens.
  await new Promise((resolve) => setTimeout(resolve, 700));
  await press("Tab");
  await press("Enter");
  await cursorOn("garden.md", /^\t- \[ \] Try the noodle place/);
  assert.match(files.read("garden.md"),
    // A link in Today makes it Next.
    /\n- \[\*\] #task Order the seeds [^\n]*\^order-seeds\n(?:\t- 🪢 [^\n]*\n)?\t- \[ \] Try the noodle place [^\n]*\n\t\t- \[ \] Ask Ana\n\t\t- Closed on Mondays\n/);
  assert.match(files.read("dev.md"), /\n- \[-\] #task Try the noodle place .*\^noodle\n/);
  assert.match(files.read("dev.md"), /merged into \[\[garden#\^order-seeds/);
  assert.match(files.read(TODAY), /FOOD\n\t- [^\n]*\[\[garden#\^order-seeds/);
  await undone();
  pass("+ merges into a task that had no ID, gives it Today's link, and Undo takes both back");

  // Turning the question down takes the ID away, and so does a refusal.
  await open("^disk");
  await type("garden+seeds");
  await settled("the note about the ID", ({ strip }) => strip[0].startsWith("This one has no block ID yet."));
  await press("Enter");
  await look("the ID step", ({ chip }) => chip === "garden › block ID");
  await press("Enter");
  seen = await look("the question", ({ status }) => status.startsWith("Enter again to merge: "));
  assert.match(seen.status, /“Wait for the disk” now waits on “Order the seeds”/);
  assert.match(files.read("garden.md"), /\^order-seeds/);
  await looks("ask-twice");
  await press("Escape");
  await shared.waitFor(client, "true", () => JSON.stringify(files.all()) === JSON.stringify(before), "the ID to go", PATIENCE);
  for (let step = 0; step < 3; step += 1) await press("Escape");
  await closed();
  pass("a waiting task that follows is asked about, and no takes the new ID away");

  // A drawer of a task, and a new one.
  await open("^paper");
  await type("garden+beds#");
  await look("the drawers", ({ chip, rows }) => chip === "Plant the beds › drawer" && rows.includes("SHOPS"));
  await looks("drawers");
  await type("paint");
  await settled("the strip of a new drawer", ({ strip }) => /^Plant the beds › PAINT/i.test(strip[0]));
  await press("Enter");
  await cursorOn("garden.md", /^\t\t- .*Paper/);
  assert.match(files.read("garden.md"), /\n\t- \*\*Paint\*\*\n\t\t- [^\n]*Paper/);
  await undone();
  pass("# on a task files in a new drawer of it");

  // A refusal.
  await open("^disk");
  await type("dev_ideas");
  const why = /^“Wait for the disk” waits on/;
  seen = await settled("the refusal", ({ strip }) => why.test(strip[0]));
  assert.equal(seen.status, "");
  if (options.out) await shared.capture(client, options.out, "refused", 1000, "light", "refused");
  await press("Enter");
  seen = await look("the refusal after Enter", ({ status }) => why.test(status));
  assert.deepEqual(seen.strip, [], "the reason is there once");
  assert.deepEqual(files.all(), before);
  await press("Escape");
  await closed();
  pass("a refused task shows bob's reason before and after Enter, and nothing is written");

  // A task with no block ID, and text that Obsidian has not saved yet.
  await shared.openNote(client, "travel.md");
  await client.evaluate(`(() => {
    const { editor } = app.workspace.activeLeaf.view;
    editor.replaceRange("Just typed\\n", { line: editor.lineCount(), ch: 0 });
  })()`);
  await open("Tidy the desk");
  await type("dev_ideas");
  await settled("the strip once the note is saved", ({ strip }) => strip[1] === "- Tidy the desk");
  assert.match(files.read("travel.md"), /Just typed\n$/);
  await press("Enter");
  await cursorOn("dev_ideas.md", /^- Tidy the desk \[created::/);
  assert.match(files.read("dev.md"), /\n- \[-\] #task Tidy the desk [^^\n]*\n/);
  pass("a task with no ID is filed without getting one, after its notes are saved");

  // A move is the plugin's own, and bob has no part in it.
  runs = files.calls().length;
  await open("^noodle");
  await type("sase");
  assert.deepEqual((await look("the move", ({ picked }) => picked === "sase")).strip, []);
  started = Date.now();
  await press("Enter");
  await cursorOn("sase.md", /^- \[ \] #task Try the noodle place .*\^noodle$/);
  times["Enter to the cursor on a moved task"] = Date.now() - started;
  await shared.waitFor(client, "true", () => !files.read("dev.md").includes("noodle"), "the move on disk", PATIENCE);
  assert.match(files.read("sase.md"), /\n- \[ \] #task Try the noodle place .*\^noodle\n\t- \[ \] Ask Ana\n/);
  assert.equal(files.calls().length, runs);
  pass("a move still happens at once, without bob");

  // A project's own task. It comes last, because bob then syncs the project notes.
  await open("^prj", "garden_fence.md");
  await type("garden+beds");
  await settled("the strip of a project", ({ strip }) => strip.some((line) => /^⚠ Cancels the project “Mend the fence”/.test(line)));
  await press("Enter");
  await look("the question", ({ status }) => status.startsWith("Enter again to merge: cancels the project"));
  await press("Enter");
  await cursorOn("garden.md", /^\t- \[ \] .*Mend the fence/);
  assert.match(files.read("garden_fence.md"), /\n- \[-\] #task #prj Mend the fence .*\^prj\n/);
  await shared.waitFor(client, "true", () => /\nstatus: "?canceled/.test(files.read("garden_fence.md")), "the project's status", PATIENCE);
  pass("a project's own task merges after a second Enter, and the project's status follows");
  for (const [name, ms] of Object.entries(times)) console.log(`TIME ${name}: ${ms} ms`);
}

async function main() {
  const bob = fs.realpathSync(process.env.BOB_BIN || execFileSync("which", ["bob"], { encoding: "utf8" }).trim());
  const scratch = createScratch({ prefix: "bob-send-task-e2e-" });
  const files = fixture(scratch.dir, bob);
  const errors = [];
  let child;
  let client;
  let success = false;
  let stop;
  const stopped = new Promise((_, reject) => { stop = (reason) => reject(new Error(reason)); });
  stopped.catch(() => {});
  for (const name of ["SIGINT", "SIGTERM", "SIGHUP"]) process.once(name, () => stop(`Stopped by ${name}`));
  const stage = (label, ms, work) => Promise.race([shared.withTimeout(work(), ms, label), stopped]);
  try {
    client = await stage("open the scratch vault", 60000, async () => {
      const port = await shared.freePort();
      child = spawn(process.env.OBSIDIAN_BIN || "/snap/obsidian/current/app/obsidian", [
        "--no-sandbox", "--password-store=basic", `--user-data-dir=${files.profile}`,
        `--remote-debugging-port=${port}`, "--remote-allow-origins=http://127.0.0.1/*", files.vault,
      ], { cwd: files.vault, detached: true, stdio: "ignore", env: files.env });
      child.once("error", (error) => stop(error.message));
      return (await shared.selectTarget(port, files.vault, () => child.exitCode == null)).client;
    });
    client.on("Runtime.exceptionThrown", ({ exceptionDetails }) => {
      errors.push(exceptionDetails.exception?.description || exceptionDetails.text);
    });
    await stage("enable the plugins", 60000, async () => {
      for (const domain of ["Page", "Runtime"]) await client.call(`${domain}.enable`);
      await client.call("Emulation.setFocusEmulationEnabled", { enabled: true });
      await shared.trustCommunityPlugins(client);
      await shared.waitFor(client, `${JSON.stringify(PLUGINS)}.every((id) => app.plugins.plugins[id]?.api)`, Boolean, "plugin activation", PATIENCE);
      await client.evaluate("new Promise((resolve) => app.workspace.onLayoutReady(() => resolve(true)))");
      await shared.setViewport(client, 1000, 800);
      await shared.collapseSidebars(client);
      await shared.setTheme(client, "light");
      await client.evaluate("app.setting.close()");
      await shared.waitFor(client, "activeWindow === window", Boolean, "the main window", 8000);
    });
    await stage("the scenarios", 300000, () => scenarios(client, files));
    assert.deepEqual(errors, []);
    console.log("PASS no renderer exceptions");
    success = true;
  } catch (error) {
    if (client && options.out) await shared.capture(client, options.out, "failure", 1000, "", "failure").catch(() => {});
    if (client) console.error("picker:", JSON.stringify(await client.evaluate(LOOK).catch(() => null)), errors, files.calls());
    throw error;
  } finally {
    client?.close();
    try {
      await stopGroup(child, { marker: files.profile });
    } finally {
      finishScratch(scratch, { success });
    }
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
