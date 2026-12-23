#!/usr/bin/env node
// Task TODO marks in a real Obsidian: one isolated vault with Bob Ledger
// Tools, Bob SASE and, when an install is given, the Tasks plugin
// (docs/task-todo-marks.md).
//
//   xvfb-run -a node --experimental-websocket scripts/obsidian-task-todos-e2e.cjs \
//     --out /tmp/task-todos-look --tasks ~/bob/.obsidian/plugins/obsidian-tasks-plugin
"use strict";
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { parseArgs } = require("node:util");
const shared = require("./obsidian-record-card-e2e.cjs");
const { createScratch, finishScratch } = require("./e2e-scratch.cjs");
const { stopGroup } = require("./e2e-process-group.cjs");

const { values: options } = parseArgs({ options: { out: { type: "string" }, tasks: { type: "string" } } });
const NOTE = "Todos.md";
const TEXT = [
  "Intro TODO: not in a task",
  "",
  "- [ ] #task Pick a **host** name 🎉 #agent [created:: 2026-12-21] ^pick",
  "\t- Café 🎉 TODO(é): choose the *region* and [[Other|link]] `TODO: x`",
  "\t- [ ] Say TODO: one thing, TODO: two things",
  "\t- Plain note",
  "\t\t- TODO",
  "\t- ```sase",
  "\t  +demo #plan",
  "\t  Write TODO: name the model",
  "\t  ```",
  "- [ ] #task Nothing open here",
  "- [ ] #task Fold me ^fold",
  "\t- First note",
  "\t- TODO: under a fold, long enough to wrap over more than one line of a narrow pane so that a wrapped marker body is part of what this check measures and paints",
  "- [x] #task Closed TODO: done thing",
  "\t- TODO: faded",
  "",
].join("\n");
const RECIPE_TODO_LINE = 9;
const VIEW = "app.workspace.activeLeaf.view";
const EDITOR = VIEW + ".editor";
const LEDGER = 'app.plugins.plugins["bob-ledger-tools"]';

function fixture(dir) {
  const vault = path.join(dir, "vault");
  const profile = path.join(dir, "profile");
  const home = path.join(dir, "home");
  fs.mkdirSync(home);
  shared.writeNote(vault, NOTE, TEXT);
  shared.writeNote(vault, "Other.md", "Other\n");
  const json = (file, value) => shared.writeNote(vault, ".obsidian/" + file, JSON.stringify(value));
  json("app.json", { livePreview: true, vimMode: true, showInlineTitle: false, foldIndent: true });
  const plugins = ["bob-ledger-tools", "bob-sase"].map((id) => [id, path.join(__dirname, "../plugins", id)]);
  if (options.tasks) plugins.push(["obsidian-tasks-plugin", options.tasks]);
  for (const [id, source] of plugins) {
    const dest = path.join(vault, ".obsidian/plugins", id);
    fs.mkdirSync(dest, { recursive: true });
    for (const file of ["manifest.json", "main.js", "styles.css"]) {
      fs.copyFileSync(path.join(source, file), path.join(dest, file));
    }
  }
  json("community-plugins.json", plugins.map(([id]) => id));
  json("plugins/obsidian-tasks-plugin/data.json", { globalFilter: "#task" });
  json("plugins/bob-sase/data.json", { sasePath: path.resolve(__dirname, "fake-sase.cjs") });
  shared.seedProfile(profile, fs.realpathSync(vault));
  return { vault, profile, home };
}

async function shots(client, name) {
  if (!options.out) return;
  for (const [theme, forced] of [["light", false], ["dark", false], ["light", true]]) {
    await shared.setTheme(client, theme);
    await client.call("Emulation.setEmulatedMedia", { features: [{ name: "forced-colors", value: forced ? "active" : "none" }] });
    await shared.capture(client, options.out, `${name}-${forced ? "forced" : theme}`, 900, theme, name);
  }
  await client.call("Emulation.setEmulatedMedia", { features: [] });
  await shared.setTheme(client, "light");
}

const contentOf = (mode) => (mode === "reading" ? ".markdown-preview-view" : ".cm-content");
// Adjacent spans of one mark (split by a token or a link) read as one.
const marksIn = (scope) => `Array.from(${VIEW}.containerEl.querySelectorAll(${JSON.stringify(scope)} + " .bob-todo-mark"), (el) =>
  el.textContent + (el.classList.contains("is-faded") ? " (faded)" : ""))`;
const pillsIn = (scope) => `Array.from(${VIEW}.containerEl.querySelectorAll(${JSON.stringify(scope)} + " .bob-todo-pill"), (el) =>
  ({ text: el.textContent, armed: el.classList.contains("is-armed"), label: el.getAttribute("aria-label"),
     shown: el.getClientRects().length > 0, outline: getComputedStyle(el).outlineStyle }))`;

async function clickOn(client, expression) {
  const point = await client.evaluate(`(() => {
    const el = ${expression};
    el.scrollIntoView({ block: "center" });
    const { left, top, width, height } = el.getBoundingClientRect();
    return { x: left + width / 2, y: top + height / 2 };
  })()`);
  for (const type of ["mousePressed", "mouseReleased"]) {
    await client.call("Input.dispatchMouseEvent", { type, ...point, button: "left", clickCount: 1 });
  }
}

const PILLS = [["⚠ TODO 5", true], ["TODO 1", false]];
const MARKS = ["TODO(é):", "TODO:", "TODO:", "TODO", "TODO:", "TODO:", "TODO: (faded)", "TODO: (faded)"];

async function expectMarks(client, scope) {
  await shared.waitFor(client, marksIn(scope), (marks) => marks.join() === MARKS.join(), "marks in " + scope, 8000);
  const pills = await client.evaluate(pillsIn(scope));
  assert.deepEqual(pills.map(({ text, armed }) => [text, armed]), PILLS);
  assert.ok(pills.every((pill) => pill.shown));
  assert.equal(pills[0].outline, "solid");
  assert.deepEqual(pills[0].label.split("\n"), [
    "#agent task with 5 TODOs", "TODO(é): choose the *region* and link TODO: x", "TODO: one thing,", "TODO: two things", "+2 more",
  ]);
}

// Where every glyph of the view sits. The pill is meant to take room at the
// end of a title, so it is out of the flow in both states. A real italic face
// has its own letter widths, so only the row heights are measured with it.
const GLYPHS = (scope) => `(() => {
  const root = ${VIEW}.containerEl.querySelector(${JSON.stringify(scope)});
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  const glyphs = [];
  for (let node; (node = walker.nextNode());) {
    if (node.parentElement.closest(".bob-todo-pill, style")) continue;
    for (let at = 0; at < node.length; at += 1) {
      range.setStart(node, at);
      range.setEnd(node, at + 1);
      const { left, top } = range.getBoundingClientRect();
      glyphs.push([node.data[at], Math.round(left * 10) / 10, Math.round(top * 10) / 10]);
    }
  }
  const rows = Array.from(root.querySelectorAll(".cm-line, li"), (el) => Math.round(el.getBoundingClientRect().height * 10) / 10);
  return { glyphs, rows };
})()`;

async function noReflow(client, mode) {
  const scope = contentOf(mode);
  const gate = (on) => client.evaluate(`document.body.classList.toggle("bob-task-todo-marks", ${on})`);
  await client.evaluate(`(() => {
    const style = document.createElement("style");
    style.id = "keep-pill";
    style.textContent = ".bob-todo-pill { position: absolute !important; } .upright .bob-todo-body { font-style: normal !important; }";
    document.head.append(style);
  })()`);
  const upright = (on) => client.evaluate(`document.body.classList.toggle("upright", ${on})`);
  await shared.sleep(150);
  const italic = await client.evaluate(GLYPHS(scope));
  await upright(true);
  await shared.sleep(150);
  const on = await client.evaluate(GLYPHS(scope));
  await gate(false);
  await shared.sleep(150);
  const off = await client.evaluate(GLYPHS(scope));
  await gate(true);
  await upright(false);
  await client.evaluate('document.getElementById("keep-pill").remove()');
  assert.deepEqual(italic.rows, off.rows, "a mark changes no line height");
  assert.equal(on.glyphs.length, off.glyphs.length);
  const moved = on.glyphs.filter((glyph, at) => Math.abs(glyph[1] - off.glyphs[at][1]) > 0.5 || Math.abs(glyph[2] - off.glyphs[at][2]) > 0.5);
  assert.equal(moved.length, 0, "a mark shifts no text: " + JSON.stringify(moved.slice(0, 12)));
  console.log(`PASS ${mode}: ${on.glyphs.length} glyphs and ${on.rows.length} rows stay put`);
}

async function live(client) {
  assert.ok((await shared.openNote(client, NOTE, "live")).ok);
  await client.evaluate(EDITOR + ".setCursor({line:0,ch:0})");
  await expectMarks(client, ".cm-content");
  assert.equal(await client.evaluate(`${VIEW}.containerEl.querySelectorAll(".bob-sase-card .bob-todo-mark").length`), 1);
  const order = await client.evaluate(`(() => {
    const pill = ${VIEW}.containerEl.querySelector(".cm-content .bob-todo-pill");
    const line = pill.closest(".cm-line");
    const before = document.createRange();
    before.setStart(line, 0);
    before.setEndBefore(pill);
    return { before: before.toString().trim(), left: pill.getBoundingClientRect().left };
  })()`);
  assert.match(order.before, /name 🎉$/, "the pill follows the title");
  assert.deepEqual(await client.evaluate(`(() => {
    const style = getComputedStyle(${VIEW}.containerEl.querySelector(".bob-todo-mark"));
    return [style.color, style.backgroundColor];
  })()`), ["rgb(0, 0, 95)", "rgb(255, 215, 0)"]);
  await shots(client, "live");
  await noReflow(client, "live");

  // The caret walks through a marker one character at a time.
  const { line, ch } = { line: 3, ch: TEXT.split("\n")[3].indexOf("TODO(") };
  for (let at = ch; at <= ch + 8; at += 1) {
    await client.evaluate(EDITOR + `.setCursor({line:${line},ch:${at}})`);
    assert.equal(await client.evaluate(`${EDITOR}.getCursor().ch`), at);
  }
  // A selection keeps its own colors.
  await client.evaluate(EDITOR + `.focus(); ${EDITOR}.setSelection({line:${line},ch:${ch + 2}},{line:${line},ch:${ch + 12}})`);
  const selected = await shared.waitFor(client, `Array.from(${VIEW}.containerEl.querySelectorAll(".cm-content .is-selected"), (el) =>
    [el.textContent, getComputedStyle(el).backgroundColor])`, (rows) => rows.length >= 2, "selected marks", 3000);
  assert.equal(selected.map(([text]) => text).join("|"), "DO(é):|cho");
  assert.ok(selected.every(([, color]) => color === "rgba(0, 0, 0, 0)"), JSON.stringify(selected));
  if (options.out) await shared.capture(client, options.out, "live-selection", 900, "light", "live");
  await client.evaluate(EDITOR + ".setCursor({line:0,ch:0})");

  // The raw fence keeps the marker while it is edited.
  await client.evaluate(EDITOR + `.focus(); ${EDITOR}.setCursor({line:${RECIPE_TODO_LINE},ch:3})`);
  await shared.waitFor(client, `Array.from(${VIEW}.containerEl.querySelectorAll(".cm-line .bob-todo-mark")).some((el) => el.closest(".cm-line").textContent.includes("name the model"))`,
    Boolean, "marker in the raw fence", 3000);
  if (options.out) await shared.capture(client, options.out, "live-fence", 900, "light", "live");
  await client.evaluate(EDITOR + ".setCursor({line:0,ch:0})");
  console.log("PASS live: marks, pills, caret, selection, recipe card and raw fence");

  // The pill stays on a folded task and opens it.
  const pill = `Array.from(${VIEW}.containerEl.querySelectorAll(".cm-content .bob-todo-pill")).find((el) => el.textContent === "TODO 1")`;
  await client.evaluate(EDITOR + ".setCursor({line:12,ch:8})");
  await client.evaluate('app.commands.executeCommandById("editor:toggle-fold")');
  await shared.waitFor(client, `Boolean(${VIEW}.containerEl.querySelector(".cm-foldPlaceholder")) && Boolean(${pill})`, Boolean, "folded task with its pill", 3000);
  await client.evaluate(EDITOR + ".setCursor({line:0,ch:0})");
  if (options.out) await shared.capture(client, options.out, "live-folded", 900, "light", "live");
  await clickOn(client, pill);
  await shared.waitFor(client, `JSON.stringify([${EDITOR}.getCursor().line, ${EDITOR}.getCursor().ch, Boolean(${VIEW}.containerEl.querySelector(".cm-foldPlaceholder")), ${EDITOR}.cm.hasFocus])`,
    (state) => state === "[14,3,false,true]", "cursor on the first marker", 3000);
  console.log("PASS live: a pill click unfolds the task and lands on its first marker");

  // Results follow an edit, a toggle and Source mode.
  await client.evaluate(EDITOR + '.replaceRange("done", {line:14,ch:3}, {line:14,ch:8})');
  await shared.waitFor(client, pillsIn(".cm-content"), (pills) => pills.length === 1, "the last TODO of a task resolved", 3000);
  await client.evaluate(EDITOR + ".undo()");
  await client.evaluate(EDITOR + ".setCursor({line:0,ch:0})");
  await expectMarks(client, ".cm-content");
  const toggle = () => client.evaluate('app.commands.executeCommandById("bob-ledger-tools:toggle-task-todo-marks")');
  await toggle();
  await shared.waitFor(client, `document.body.classList.contains("bob-task-todo-marks") ? 1 : ${pillsIn(".cm-content")}.filter((pill) => pill.shown).length`,
    (count) => count === 0, "toggled off", 3000);
  assert.equal(await client.evaluate(`(() => { const el = ${VIEW}.containerEl.querySelector(".bob-sase-card .bob-todo-mark"); return el ? getComputedStyle(el).backgroundColor : null; })()`),
    "rgba(0, 0, 0, 0)", "the toggle also covers a recipe");
  await toggle();
  await expectMarks(client, ".cm-content");
  assert.ok((await shared.openNote(client, NOTE, "source")).ok);
  assert.deepEqual(await client.evaluate(marksIn(".cm-content")), []);
  assert.deepEqual(await client.evaluate(pillsIn(".cm-content")), []);
  console.log("PASS live: edits, undo, the toggle, and plain Source mode");
}

async function reading(client) {
  assert.ok((await shared.openNote(client, NOTE, "reading")).ok);
  await expectMarks(client, ".markdown-preview-view");
  const tasks = await client.evaluate('Boolean(app.plugins.plugins["obsidian-tasks-plugin"])');
  assert.equal(tasks, Boolean(options.tasks));
  await shots(client, "reading");
  await noReflow(client, "reading");
  const pill = `Array.from(${VIEW}.containerEl.querySelectorAll(".markdown-preview-view .bob-todo-pill")).find((el) => el.textContent === "TODO 1")`;
  // Tasks draws its rows without the fold control.
  if (!tasks) {
    await client.evaluate(`${pill}.closest("li").querySelector(".collapse-indicator").click()`);
    await shared.waitFor(client, `${pill}.closest("li").classList.contains("is-collapsed")`, Boolean, "collapsed row", 3000);
  }
  await clickOn(client, pill);
  await shared.waitFor(client, `(() => {
    const row = ${pill}.closest("li");
    const mark = Array.from(row.querySelectorAll(".bob-todo-mark"))[0];
    return !row.classList.contains("is-collapsed") && mark.getClientRects().length > 0;
  })()`, Boolean, "a pill click shows the first marker", 3000);
  // A checkbox click makes Tasks replace the row.
  if (tasks) {
    await client.evaluate(`${pill}.closest("li").setAttribute("data-e2e-old", "")`);
    await clickOn(client, `${pill}.closest("li").querySelector("input")`);
    await shared.waitFor(client, pillsIn(".markdown-preview-view"), (pills) => pills.length === 1, "a closed task drops its pill", 6000);
    await client.evaluate(`app.vault.modify(app.vault.getAbstractFileByPath(${JSON.stringify(NOTE)}), ${JSON.stringify(TEXT)})`);
    await expectMarks(client, ".markdown-preview-view");
  }
  console.log(`PASS reading: marks, pills and jump${tasks ? ", with rows the Tasks plugin draws" : ""}`);
}

async function run() {
  const scratch = createScratch({ prefix: "bob-task-todos-e2e-" });
  const { vault, profile, home } = fixture(scratch.dir);
  let child;
  let client;
  let success = false;
  let stop;
  const stopped = new Promise((_, reject) => { stop = (reason) => reject(new Error(reason)); });
  stopped.catch(() => {});
  for (const name of ["SIGINT", "SIGTERM", "SIGHUP"]) process.once(name, () => stop("Stopped by " + name));
  const stage = (label, ms, work) => Promise.race([shared.withTimeout(work(), ms, label), stopped]);
  try {
    client = await stage("open the scratch vault", 60000, async () => {
      const port = await shared.freePort();
      const executable = process.env.OBSIDIAN_BIN || "/snap/obsidian/current/app/obsidian";
      child = spawn(executable, [
        "--no-sandbox", "--password-store=basic", "--user-data-dir=" + profile,
        "--remote-debugging-port=" + port, "--remote-allow-origins=http://127.0.0.1/*", vault,
      ], {
        cwd: vault, detached: true, stdio: "ignore",
        env: {
          ...process.env, HOME: home, XDG_CONFIG_HOME: path.join(home, ".config"), TMPDIR: "/tmp",
          BOB_DIR: vault, DBUS_SESSION_BUS_ADDRESS: "disabled:",
        },
      });
      child.once("error", (error) => stop(error.message));
      return (await shared.selectTarget(port, vault, () => child.exitCode == null)).client;
    });
    const errors = [];
    client.on("Runtime.exceptionThrown", ({ exceptionDetails }) => {
      errors.push(exceptionDetails.exception?.description || exceptionDetails.text);
    });
    await stage("enable plugins", 60000, async () => {
      for (const domain of ["Page", "Runtime"]) await client.call(domain + ".enable");
      // A virtual display has no window manager to focus the window, and an
      // editor without focus shows Obsidian's own code preview.
      await client.call("Emulation.setFocusEmulationEnabled", { enabled: true });
      await shared.trustCommunityPlugins(client);
      await shared.waitFor(client, `Boolean(${LEDGER}?.api?.taskTodos) && Boolean(app.plugins.plugins["bob-sase"]?.api)`, Boolean, "plugin activation", 20000);
      await client.evaluate("new Promise((resolve) => app.workspace.onLayoutReady(() => resolve(true)))");
      await shared.setViewport(client, 900);
      await shared.collapseSidebars(client);
      await shared.setTheme(client, "light");
    });
    await stage("live preview", 90000, () => live(client));
    await stage("reading view", 60000, () => reading(client));
    assert.equal(fs.readFileSync(path.join(vault, NOTE), "utf8"), TEXT, "the note is unchanged");
    assert.deepEqual(errors, []);
    console.log("PASS no renderer exceptions, and the note on disk is unchanged");
    success = true;
  } catch (error) {
    if (client && options.out) await shared.capture(client, options.out, "failure", 900, "light", "failure").catch(() => {});
    throw error;
  } finally {
    client?.close();
    try {
      await stopGroup(child, { marker: profile });
    } finally {
      finishScratch(scratch, { success });
    }
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
