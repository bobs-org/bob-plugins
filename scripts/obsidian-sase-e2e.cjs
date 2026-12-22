#!/usr/bin/env node
// A real CM6 view and a deterministic stdio peer in an isolated vault.
"use strict";
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const shared = require("./obsidian-record-card-e2e.cjs");
const { createScratch, finishScratch } = require("./e2e-scratch.cjs");

const note = "Recipe.md";
const plugin = 'app.plugins.plugins["bob-sase"]';
const editor = "app.workspace.activeLeaf.view.editor";
const selector = ".markdown-source-view .cm-content ";
const text = [
  "Prose +demo #plan",
  "- [ ] #task Try it",
  "\t~~~sase",
  "\t+demo 🙂 #plan %m:x {{ bob }}",
  "\t#bad #warn",
  "\t~~~",
  "",
  "~~~sase",
  "#outside",
  "~~~",
].join("\n");

const cards = [
  "Drafts", "",
  "- [ ] #task Review timing", "\t```sase", "\t+demo 🙂 #plan %m:x {{ bob }}", "\t#bad #warn", "\t```",
  "- [ ] #task One line", "\t~~~sase", "\t#plan %m:@xlarge", "\t~~~",
  "- [x] #task Long recipe", "\t- ~~~sase",
  ...["#warn", "second", "third", "", "fifth", "sixth", "seventh"].map(row => "\t  " + row),
  "\t  ~~~",
  "- [ ] #task Nested", "\t- Note", "\t\t~~~sase", "\t\t#outside", "\t\t~~~",
  "", "~~~sase", "#outside", "~~~",
].join("\n");

function fixture(dir) {
  const vault = path.join(dir, "vault");
  const profile = path.join(dir, "profile");
  const home = path.join(dir, "home");
  fs.mkdirSync(home);
  shared.writeNote(vault, note, text);
  shared.writeNote(vault, "Cards.md", cards);
  const json = (file, value) => shared.writeNote(vault, ".obsidian/" + file, JSON.stringify(value));
  json("app.json", { livePreview: true, vimMode: true, showInlineTitle: false });
  const plugins = ["bob-ledger-tools", "bob-sase"];
  json("community-plugins.json", plugins);
  for (const id of plugins) {
    const dest = path.join(vault, ".obsidian/plugins", id);
    fs.mkdirSync(dest, { recursive: true });
    for (const file of ["manifest.json", "main.js", "styles.css"]) {
      fs.copyFileSync(path.join(__dirname, "../plugins", id, file), path.join(dest, file));
    }
  }
  json("plugins/bob-sase/data.json", { sasePath: path.resolve(__dirname, "fake-sase.cjs") });
  shared.seedProfile(profile, fs.realpathSync(vault));
  return { vault, profile, home };
}

async function exercise(client, mode) {
  assert.ok((await shared.openNote(client, note, mode)).ok);
  await client.evaluate(editor + ".setCursor({line:3,ch:11})");
  const inspect = 'Array.from(document.querySelectorAll("' + selector + '.bob-sase-token"), el => ' +
    '({text:el.textContent, classes:el.className, color:getComputedStyle(el).color}))';
  await shared.waitFor(client, inspect, rows => rows.some(row => row.text === "demo"), "server project tokens", 5000);
  for (const theme of ["light", "dark"]) {
    await shared.setTheme(client, theme);
    const spans = await client.evaluate(inspect);
    assert.deepEqual(spans.map(s => s.text), ["+", "demo", "plan", "m", "{{", "bob", "}}", "bad", "warn"]);
    for (const span of spans.slice(0, 2)) assert.equal(span.color, "rgb(185, 88, 156)", JSON.stringify(spans));
    const issues = await client.evaluate('Array.from(document.querySelectorAll("' + selector +
      '.bob-sase-diagnostic"), el => [el.textContent, getComputedStyle(el).textDecorationStyle])');
    assert.deepEqual(issues.map(i => i[0]).join(""), "#bad#warn");
    assert.ok(issues.every(i => i[1] === "wavy"));
  }
  const hover = 'document.querySelector(".bob-sase-hover")?.innerHTML || ""';
  const docs = html => html.includes("<strong>") && html.includes("#plan") && html.includes("<code>(scope)</code>") && html.includes("Create a plan.");
  await client.evaluate(editor + ".focus()");
  assert.ok(await client.evaluate('app.commands.executeCommandById("bob-sase:show-hover")'));
  await shared.waitFor(client, hover, docs, "command hover", 3500);
  await client.evaluate(editor + ".setCursor({line:4,ch:2})");
  await shared.waitFor(client, hover, html => !html, "cursor dismissal", 2000);
  const point = await client.evaluate('(() => { const r = document.querySelector("' + selector +
    '.bob-sase-macro").getBoundingClientRect(); return { x:r.left+r.width/2, y:r.top+r.height/2 }; })()');
  await client.call("Input.dispatchMouseEvent", { type: "mouseMoved", ...point });
  await shared.waitFor(client, hover, docs, "delayed mouse hover", 3500);
  await client.call("Input.dispatchMouseEvent", { type: "mouseMoved", x: 1, y: 1 });
  assert.equal(await client.evaluate(editor + ".getValue()"), text);
  console.log("PASS " + mode + " semantic colors, diagnostics, keyboard and mouse hover");
}

async function press(client, key, ctrl = false) {
  const codes = { " ": 32, "[": 219, Tab: 9, Enter: 13, Escape: 27, ArrowUp: 38, ArrowDown: 40 };
  const event = {
    key, modifiers: ctrl ? 2 : 0, windowsVirtualKeyCode: codes[key] || key.toUpperCase().charCodeAt(0),
    code: key === "[" ? "BracketLeft" : key === " " ? "Space" : codes[key] ? key : "Key" + key.toUpperCase(),
  };
  await client.call("Input.dispatchKeyEvent", { type: "rawKeyDown", ...event });
  await client.call("Input.dispatchKeyEvent", { type: "keyUp", ...event });
}

async function editing(client) {
  const wait = (expression, predicate, label) => shared.waitFor(client, expression, predicate, label, 3500);
  const enter = value => client.call("Input.insertText", { text: value });
  const value = editor + ".getValue()";
  const menu = 'document.querySelector(".bob-sase-completion")';
  const open = plugin + ".api.isCompletionOpen(" + editor + ".cm)";
  const selected = label => wait(open + ' && ' + menu + '?.querySelector("[aria-selected=true] span")?.textContent',
    current => current === label, "selected " + label);
  const closed = () => wait("!" + open + " && !" + menu, Boolean, "popup dismissal");
  const inserting = editor + ".cm.cm.state.vim.insertMode";
  const command = id => client.evaluate('app.commands.executeCommandById("bob-sase:' + id + '")');
  await client.evaluate(editor + ".focus()");
  if (!await client.evaluate(inserting)) await press(client, "i");
  assert.ok(await client.evaluate(inserting));

  await client.evaluate(editor + ".setCursor({line:4,ch:2})");
  assert.ok(await command("quick-fix"));
  await selected("Replace with #plan");
  assert.equal(await client.evaluate(menu + ".children.length"), 1);
  await press(client, "Escape");
  await closed();
  assert.ok(await client.evaluate(inserting));
  assert.ok(await command("show-hover"));
  await wait('document.querySelector(".bob-sase-fixes")?.textContent', Boolean, "diagnostic action");
  await client.evaluate('document.querySelector(".bob-sase-fixes").click()');
  await selected("Replace with #plan");
  await press(client, "Enter");
  await wait(value, doc => doc === text.replace("#bad", "#plan"), "quick fix");
  await client.evaluate(editor + ".undo()");
  await wait(value, doc => doc === text, "single undo");
  console.log("PASS diagnostic command, hover quick fix and undo");

  // With the server warm from show-hover, Obsidian's delayed tag menu can
  // take the keymap scope even after the recipe menu has painted.
  const tagMenu = 'Array.from(document.querySelectorAll(".suggestion-container"))' +
    '.filter(el => el.getClientRects().length).map(el => el.textContent)';
  const current = "app.workspace.editorSuggest.currentSuggest";
  const empty = text.replace("#bad #warn", "");
  for (const key of ["Escape", "Enter", "Tab"]) {
    await client.evaluate(editor + ".setValue(" + JSON.stringify(empty) + ")");
    await client.evaluate(editor + ".setCursor({line:4,ch:1})");
    await enter("#");
    await shared.sleep(300);
    assert.equal(await client.evaluate(open), false, "A bare # waits");
    await enter("p");
    await selected("#plan");
    await shared.sleep(300);
    assert.deepEqual(await client.evaluate(tagMenu), [], "No vault tags inside a recipe");
    assert.ok(await client.evaluate(current + " == null"));
    await press(client, key);
    await closed();
    assert.ok(await client.evaluate(inserting));
    const result = key === "Escape" ? "#p" : "#plan(scope)\n\t🙂 !";
    await wait(value, doc => doc === text.replace("#bad #warn", result), key + " in a recipe");
  }
  await client.evaluate(editor + ".setCursor({line:0,ch:6})");
  await enter("#ta");
  await wait(tagMenu, rows => rows.some(row => row.includes("task")), "vault tags in prose");
  assert.ok(await client.evaluate("Boolean(" + current + ")"));
  assert.equal(await client.evaluate(open), false);
  await press(client, "Escape");
  await client.evaluate(editor + ".setValue(" + JSON.stringify(text) + ")");
  console.log("PASS recipe owns Escape, Enter and Tab after #, prose keeps vault tags");

  await client.evaluate(editor + ".setCursor({line:4,ch:1})");
  await enter("#");
  await press(client, " ", true);
  await selected("#plan");
  for (const [key, ctrl, label] of [
    ["n", true, "#taskdemo"], ["p", true, "#plan"], ["ArrowUp", false, "#taskdemo"], ["ArrowDown", false, "#plan"],
  ]) {
    await press(client, key, ctrl);
    await selected(label);
  }
  await press(client, "[", true);
  await closed();
  assert.ok(await client.evaluate(inserting));
  await press(client, " ", true);
  await selected("#plan");
  await press(client, "Tab");
  await wait(editor + ".getSelection()", s => s === "scope", "resolved placeholder");
  await client.evaluate(editor + ".undo()");
  await wait(value, doc => doc === text.replace("#bad", "##bad"), "one undo for completion");
  await press(client, " ", true);
  await selected("#plan");
  await press(client, "Tab");
  await wait(editor + ".getSelection()", s => s === "scope", "placeholder after undo");
  await enter("file");
  await press(client, "Tab");
  await enter("two");
  await press(client, "Tab");
  await enter(".");
  const expected = text.replace("#bad", "#plan(file)\n\t🙂 two!.#bad");
  await wait(value, doc => doc === expected, "multiline UTF-16 tabstops");
  console.log("PASS trigger, Vim insert keys, resolve, re-indentation, Tab through $1, $2 and $0");

  await client.evaluate(editor + ".setCursor({line:4,ch:1})");
  await enter("#");
  await enter("t");
  await selected("#taskdemo");
  await press(client, "Enter");
  await wait(value, doc => doc.includes("#taskdemo #plan"), "accept with spacer");
  await enter("(");
  await wait(value, doc => doc.includes("#taskdemo(#plan"), "on-type spacer collapse");
  await client.evaluate(editor + ".undo()");
  await wait(value, doc => doc.includes("#taskdemo (#plan"), "one undo for formatting");
  const messages = await client.evaluate(plugin + '.documents.client.request("test/messages", {})');
  const requests = messages.filter(m => m.method === "textDocument/completion");
  assert.ok(requests.some(m => m.params.context.triggerCharacter === "#"));
  assert.ok(requests.some(m => m.params.context.triggerKind === 1));
  assert.ok(messages.some(m => m.method === "workspace/executeCommand"));
  assert.ok(messages.some(m => m.method === "textDocument/onTypeFormatting"));
  await client.evaluate(editor + ".setValue(" + JSON.stringify(text) + ")");
  console.log("PASS continued typing, Enter, spacer command and on-type formatting");

  // Complete edits from here on. One menu element survives typing, a Tab
  // during a refresh waits, and Return on finished text is a new line.
  const release = config => client.evaluate(plugin + '.documents.client.request("test/release", ' + JSON.stringify(config) + ")");
  const labels = "Array.from(" + menu + '?.querySelectorAll(".bob-sase-option > span") ?? [], el => el.textContent)';
  await release({ immediate: true });
  await client.evaluate(editor + ".setValue(" + JSON.stringify(empty) + ")");
  await client.evaluate(editor + ".setCursor({line:4,ch:1})");
  for (const key of "%m:opal #p") await enter(key);
  await wait(labels, rows => rows.join() === "#paint,#patch,#print", "macros after a directive");
  await client.evaluate("void (window.saseMenu = " + menu + ")");
  await release({ hold: true });
  await enter("a");
  await wait(labels, rows => rows.join() === "#paint,#patch", "held rows");
  assert.ok(await client.evaluate("window.saseMenu === " + menu), "the menu element survives an edit");
  await press(client, "Tab");
  assert.equal(await client.evaluate(value), text.replace("#bad #warn", "%m:opal #pa"));
  await release({ hold: false });
  await wait(value, doc => doc === text.replace("#bad #warn", "%m:opal #paint "), "Tab after the current reply");
  await closed();
  for (const key of "#paint") await enter(key);
  await selected("#paint");
  await press(client, "Enter");
  await closed();
  assert.match(await client.evaluate(value), /%m:opal #paint #paint\n/);
  assert.ok(await client.evaluate(inserting));
  await release({ immediate: false });
  await client.evaluate(editor + ".setValue(" + JSON.stringify(text) + ")");
  console.log("PASS stable menu, Tab during a refresh and Return on finished text");
}

async function recipeCards(client, mode) {
  assert.ok((await shared.openNote(client, "Cards.md", mode)).ok);
  const live = mode === "live";
  if (live) await client.evaluate(editor + ".setCursor({line:0,ch:0})");
  const container = live ? selector : ".markdown-preview-view .markdown-preview-sizer ";
  const root = `document.querySelector("${container}")`;
  const rows = `Array.from(${root}.querySelectorAll(".bob-sase-card"), card => {
    const find = cls => card.querySelector(".bob-sase-" + cls);
    const project = find("project");
    return {
      route: find("route")?.textContent, override: !!find("route.is-override"),
      gate: find("gate")?.title, public: find("public")?.textContent,
      issue: find("dot")?.className, toggle: find("toggle")?.textContent,
      lines: Array.from(card.querySelectorAll(".bob-sase-row"), r => r.textContent),
      height: card.getBoundingClientRect().height, padding: getComputedStyle(card).padding,
      color: project && getComputedStyle(project).color,
    };
  })`;
  const wait = (expr, predicate, label) => shared.waitFor(client, expr, predicate, label, 6000);
  const ready = () => wait(rows, r => r.length === 3 && r.every(c => c.route) && r[0].gate && r[2].issue,
    mode + " preview badges");
  await ready();
  for (const theme of ["light", "dark"]) {
    await shared.setTheme(client, theme);
    const [first, short, long] = await client.evaluate(rows);
    assert.deepEqual(first.lines, ["+demo 🙂 #plan %m:x {{ bob }}", "#bad #warn"]);
    assert.equal(first.padding, "4px 10px");
    assert.equal(first.color, "rgb(185, 88, 156)");
    assert.equal(first.route, "+demo ↗");
    assert.ok(first.override);
    assert.equal(first.public, "Public");
    assert.match(first.gate, /explicit confirmation/);
    assert.match(first.issue, /bob-sase-error/);
    assert.deepEqual(short.lines, ["#plan %m:@xlarge"]);
    assert.ok(short.height > 0 && short.height < 35);
    assert.equal(short.route, "↳ demo-8");
    assert.ok(!short.override && !short.public && !short.gate && !short.toggle && !short.issue);
    assert.match(long.issue, /bob-sase-warning/);
    assert.equal(long.toggle, "7 lines");
    assert.deepEqual(long.lines, ["#warn"]);
    const ordinary = await client.evaluate(`Array.from(${root}.querySelectorAll("pre > code.language-sase"),
      code => code.textContent.trim())`);
    assert.deepEqual(ordinary, ["#outside", "#outside"]);
    if (process.env.BOB_SASE_LOOK_DIR) await shared.capture(client, process.env.BOB_SASE_LOOK_DIR,
      "recipes-" + mode + "-" + theme, 1120, theme, mode);
  }
  await client.evaluate(`${root}.querySelector(".bob-sase-toggle").click()`);
  await wait(rows, r => r[2]?.lines.length === 7 && r[2].lines[3] === "", "full recipe including blank row");
  console.log("PASS " + mode + " light/dark, inline and folded recipes, styles, badges and ordinary fences");
  if (!live) return;

  // Hit the expanded bullet fence, a token boundary, an emoji and
  // semantic text after it. The click lands on the right half of a glyph.
  for (const [index, line, character] of [[2, 19, 7], [0, 4, 5], [0, 4, 7], [0, 4, 13], [0, 5, 7]]) {
    const point = await client.evaluate(`(() => {
      const card = ${root}.querySelectorAll(".bob-sase-card")[${index}];
      const row = card.querySelectorAll(".bob-sase-row")[${line - (index ? 13 : 4)}];
      const it = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
      let offset = ${character - (index ? 3 : 1)};
      while (it.nextNode()) {
        const node = it.currentNode;
        if (offset >= node.length) { offset -= node.length; continue; }
        const range = document.createRange();
        range.setStart(node, offset);
        range.setEnd(node, offset + (node.data.codePointAt(offset) > 0xffff ? 2 : 1));
        const rect = range.getBoundingClientRect();
        return { x: rect.left + rect.width * 0.7, y: rect.top + rect.height / 2 };
      }
    })()`);
    for (const type of ["mousePressed", "mouseReleased"]) {
      await client.call("Input.dispatchMouseEvent", { type, ...point, button: "left", clickCount: 1 });
    }
    await wait(rows, r => r.length === 2, "click reveals one raw fence");
    assert.equal(await client.evaluate(`${root}.querySelectorAll(".bob-anatomy-sase-marker").length`), 0);
    const cursor = await client.evaluate(editor + ".getCursor()");
    assert.deepEqual([cursor.line, cursor.ch], [line, character]);
    await client.evaluate(editor + ".setCursor({line:0,ch:0})");
    await ready();
  }
  await client.evaluate(editor + ".setCursor({line:3,ch:0})");
  await ready();
  for (const line of [3, 6]) {
    await client.evaluate(editor + ".setCursor({line:" + line + ",ch:1})");
    await wait(rows, r => r.length === 2, "cursor on fence marker");
    await wait(`${root}.querySelector(".cm-line.cm-active")?.textContent`,
      text => text?.includes("```"), "revealed marker");
  }
  await client.evaluate(editor + ".setCursor({line:0,ch:0})");
  await ready();
  assert.equal(await client.evaluate(editor + ".getValue()"), cards);
  await client.evaluate(plugin + ".configure({enabled:false})");
  await wait(rows, r => r[0]?.route === "+demo ↗" && !r[0].public && !r[0].gate &&
    !r[0].issue && !r[1].route, "lexical project only");
  await client.evaluate(plugin + ".configure({enabled:true})");
  console.log("PASS click to raw source, exact UTF-16 positions, return to card and offline badges");
}

async function run() {
  const scratch = createScratch({ prefix: "bob-sase-e2e-" });
  let child, client;
  let success = false;
  try {
    const { vault, profile, home } = fixture(scratch.dir);
    const port = await shared.freePort();
    const executable = process.env.OBSIDIAN_BIN || "/snap/obsidian/current/app/obsidian";
    fs.accessSync(executable, fs.constants.X_OK);
    child = spawn(executable, [
      "--no-sandbox", "--user-data-dir=" + profile, "--remote-debugging-port=" + port,
      "--remote-allow-origins=http://127.0.0.1/*", vault,
    ], {
      cwd: vault, detached: process.platform !== "win32", stdio: "ignore",
      env: { ...process.env, HOME: home, XDG_CONFIG_HOME: path.join(home, ".config"), TMPDIR: "/tmp", BOB_DIR: vault },
    });
    client = (await shared.selectTarget(port, vault, () => child.exitCode == null)).client;
    const errors = [];
    client.on("Runtime.exceptionThrown", ({ exceptionDetails }) => {
      errors.push(exceptionDetails.exception?.description || exceptionDetails.text);
    });
    await client.call("Runtime.enable");
    await shared.trustCommunityPlugins(client);
    await shared.waitFor(client, 'Boolean(' + plugin + '?.api)', Boolean, "Bob SASE activation", 5000);
    await client.evaluate("new Promise(resolve => app.workspace.onLayoutReady(() => resolve(true)))");
    assert.ok(await client.evaluate('Boolean(app.plugins.plugins["bob-ledger-tools"]?.taskAnatomyMarksActive)'));
    await shared.setViewport(client, 1120);
    await shared.collapseSidebars(client);
    for (const mode of ["reading", "live"]) await recipeCards(client, mode);
    for (const mode of ["source", "live"]) await exercise(client, mode);
    await editing(client);
    await client.evaluate(editor + '.replaceRange("#plan", {line:4,ch:1}, {line:4,ch:11})');
    await shared.waitFor(client, 'Array.from(document.querySelectorAll("' + selector +
      '.bob-sase-macro"), el => el.textContent)', rows => rows.join() === "plan,plan", "edited macro", 3000);
    assert.equal(await client.evaluate('document.querySelectorAll(".bob-sase-diagnostic").length'), 0);
    await client.evaluate(plugin + ".configure({enabled:false})");
    await shared.waitFor(client, 'document.querySelector("' + selector + '.bob-sase-project")?.textContent',
      value => value === "+demo", "lexical fallback", 2000);
    assert.deepEqual(errors, []);
    console.log("PASS edit, diagnostic clearing, lexical fallback and no renderer exceptions");
    success = true;
  } finally {
    client?.close();
    if (child?.pid) {
      try {
        if (process.platform === "win32") child.kill();
        else process.kill(-child.pid, "SIGTERM");
      } catch { /* Already exited. */ }
      await shared.sleep(350);
    }
    finishScratch(scratch, { success });
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
