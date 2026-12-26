#!/usr/bin/env node
// A real CM6 view and a deterministic stdio peer in an isolated vault.
"use strict";
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const shared = require("./obsidian-record-card-e2e.cjs");
const { createScratch, finishScratch } = require("./e2e-scratch.cjs");
const { stopGroup } = require("./e2e-process-group.cjs");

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

// Another plugin's panel: a recipe that is in no note, painted and checked.
async function recipesApi(client) {
  const recipe = "%m:opus #plan #bad\nShip {{ x }} #nope";
  const before = await client.evaluate(plugin + ".documents.client.documents.size");
  for (const theme of ["light", "dark"]) {
    await shared.setTheme(client, theme);
    const seen = await client.evaluate(`(async () => {
      document.querySelector(".recipe-host")?.remove();
      const el = document.body.createDiv({ cls: "recipe-host" });
      el.style.cssText = "position:fixed;top:80px;left:400px;z-index:99;padding:12px 16px;font-size:16px;background:var(--background-primary)";
      const { recipes } = ${plugin}.api;
      const text = ${JSON.stringify(recipe)};
      const { state, issues } = await recipes.check(text, { project: "demo" });
      recipes.paint(el, text, issues);
      const look = node => ({ text: node.textContent, line: getComputedStyle(node).textDecorationStyle,
        color: getComputedStyle(node).color });
      return {
        state, issues, text: el.innerText, font: getComputedStyle(el).fontFamily, plain: getComputedStyle(el).color,
        ui: getComputedStyle(document.body).fontFamily, height: el.firstElementChild.offsetHeight,
        tokens: Array.from(el.querySelectorAll(".bob-sase-token"), look),
        issueMarks: Array.from(el.querySelectorAll(".bob-sase-diagnostic"), look),
      };
    })()`);
    assert.equal(seen.state, "ok");
    assert.deepEqual(seen.issues.map(issue => [recipe.slice(issue.from, issue.to), issue.severity, issue.code]),
      [["#bad", "error", null], ["#nope", "warning", "unknown_macro"]]);
    assert.equal(seen.text.replaceAll("\u00a0", " ").trim(), recipe);
    assert.deepEqual(seen.tokens.map(token => token.text), ["%m", "#plan", "#bad", "{{", "x", "}}", "#nope"]);
    assert.ok(seen.tokens.every(token => token.color !== seen.plain), JSON.stringify(seen.tokens));
    assert.deepEqual(seen.issueMarks.map(mark => [mark.text, mark.line]), [["#bad", "wavy"], ["#nope", "wavy"]]);
    assert.notEqual(seen.font, seen.ui);
    assert.ok(seen.height > 0);
  }
  await client.evaluate('document.querySelector(".recipe-host").remove()');
  assert.equal(await client.evaluate(plugin + ".documents.client.documents.size"), before);
  assert.equal(await client.evaluate(plugin + ".documents.client.drafts.size"), 0);
  assert.equal(await client.evaluate(editor + ".getValue()"), text);
  console.log("PASS recipes API paints and checks a recipe outside a note in both themes");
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
  const selected = label => wait(open + ' && ' + menu + '?.querySelector("[aria-selected=true] .bob-sase-label")?.textContent',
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
  assert.equal(await client.evaluate(menu + '.querySelectorAll(".bob-sase-option").length'), 1);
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
  const labels = "Array.from(" + menu + '?.querySelectorAll(".bob-sase-label") ?? [], el => el.textContent)';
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

// The menu's look, geometry and keys, with complete rows as the server sends.
async function menuLook(client, mode) {
  const wait = (expression, predicate, label) => shared.waitFor(client, expression, predicate, label, 3500);
  const release = config => client.evaluate(plugin + '.documents.client.request("test/release", ' + JSON.stringify(config) + ")");
  const type = async value => { for (const key of value) await client.call("Input.insertText", { text: key }); };
  const value = editor + ".getValue()";
  const shot = async name => {
    for (const theme of ["light", "dark"]) {
      await shared.setTheme(client, theme);
      if (process.env.BOB_SASE_LOOK_DIR) await shared.capture(client, process.env.BOB_SASE_LOOK_DIR,
        "menu-" + mode + "-" + name + "-" + theme, 1120, theme, mode);
    }
  };
  // Everything a check below needs, read in one go.
  const look = `(() => {
    const menu = document.querySelector(".bob-sase-completion");
    if (!menu) return null;
    const box = el => { const { left, top, right, bottom } = el.getBoundingClientRect(); return { left, top, right, bottom }; };
    const cm = ${editor}.cm;
    const list = menu.querySelector("[role=listbox]");
    const row = menu.querySelector("[aria-selected=true]");
    const docs = menu.querySelector(".bob-sase-docs");
    const content = cm.contentDOM;
    const head = cm.state.selection.main.head;
    const before = cm.state.sliceDoc(cm.state.doc.lineAt(head).from, head);
    const caret = cm.coordsAtPos(head, -1);
    const start = cm.coordsAtPos(head - /\\S*$/.exec(before)[0].length);
    return {
      menu: box(menu), list: box(list), row: box(row), docs: box(docs), caret, start,
      label: row.querySelector(".bob-sase-label").textContent,
      kind: row.querySelector(".bob-sase-kind").textContent,
      count: menu.querySelector(".bob-sase-count").textContent,
      mounted: menu.querySelectorAll(".bob-sase-option").length,
      text: docs.innerText.trim(), clipped: docs.scrollHeight > docs.clientHeight,
      active: content.getAttribute("aria-activedescendant") === row.id && content.getAttribute("aria-controls") === list.id,
      focused: cm.hasFocus, height: innerHeight,
    };
  })()`;
  const at = label => wait(look, now => now?.label === label, "row " + label);
  const near = (a, b, label) => assert.ok(Math.abs(a - b) <= 1.5, label + ": " + a + " and " + b);
  const inside = ({ row, list }) => row.top >= list.top - 1 && row.bottom <= list.bottom + 1;
  const payload = async (line, above = 0) => {
    const lines = [...Array(above).fill("Above"), "- [ ] #task Try it", "\t~~~sase", "\t", "\t~~~", ""];
    await client.evaluate(editor + ".setValue(" + JSON.stringify(lines.join("\n")) + ")");
    await client.evaluate(editor + ".setCursor({line:" + (above + 2) + ",ch:1})");
    await client.evaluate(editor + ".focus()");
    if (!await client.evaluate(editor + ".cm.cm.state.vim.insertMode")) await press(client, "i");
    // The fake names a project after the task's line, and saving looks it up.
    // Let that binding land, so it can't reopen the document mid-check.
    await client.evaluate("app.workspace.activeLeaf.view.save()");
    await wait(plugin + ".documents.notes.get(" + JSON.stringify(note) + ")?.get(" + (above + 1) + ")?.uri",
      uri => uri?.includes("project=demo-" + (above + 1) + "&"), "project binding");
    await type(line);
  };

  assert.ok((await shared.openNote(client, note, mode)).ok);
  await release({ immediate: true, hold: false, many: 0 });
  await payload("+demo %m:x #");
  await shared.sleep(300);
  assert.equal(await client.evaluate('[".bob-sase-completion", ".suggestion-container"]' +
    '.some(name => document.querySelector(name)?.getClientRects().length)'), false, "a bare # opens neither menu");
  await type("p");
  const first = await at("#paint");
  assert.equal(first.count, "1 / 3");
  assert.equal(first.kind, "snippet");
  assert.equal(first.text, "Pick a palette for this sketch.");
  assert.ok(first.active && first.focused, "the editor names the selected row and keeps focus");
  near(first.menu.left, first.start.left, "the menu starts under the token");
  assert.ok(first.menu.top >= first.caret.bottom - 1, "the menu stays off the line being typed");
  const ink = await wait(`(() => {
    const color = el => el && getComputedStyle(el).color;
    const row = document.querySelector(".bob-sase-completion .bob-sase-label");
    return { recipe: color(document.querySelector("${selector}.bob-sase-macro")), row: color(row.querySelector(".bob-sase-macro")),
      typed: Array.from(row.querySelectorAll(".bob-sase-typed"), el => [el.textContent, getComputedStyle(el).fontWeight]),
      rest: getComputedStyle(row.lastElementChild).fontWeight };
  })()`, now => now.recipe, "recipe ink");
  assert.equal(ink.row, ink.recipe, "a row wears the recipe's ink");
  assert.deepEqual(ink.typed, [["p", "700"]]);
  assert.equal(ink.rest, "400");
  await shot("short");

  // No documentation, then more than fits. Nothing moves either way.
  await press(client, "n", true);
  const none = await at("#patch");
  assert.equal(none.text, "");
  await press(client, "ArrowDown");
  const long = await at("#print");
  assert.match(long.text, /^Print the sketch/);
  for (const now of [none, long]) for (const part of ["menu", "list", "docs"]) assert.deepEqual(now[part], first[part], part + " holds still");
  const lines = await client.evaluate(`(() => {
    const docs = document.querySelector(".bob-sase-docs");
    const css = getComputedStyle(docs);
    return (docs.clientHeight - parseFloat(css.paddingTop) - parseFloat(css.paddingBottom)) / parseFloat(css.lineHeight);
  })()`);
  near(lines, 6, "six lines of documentation");
  await shot("long-docs");
  await press(client, "Enter");
  await wait(editor + ".getSelection()", text => text === "name", "a required argument still needs Return");
  assert.match(await client.evaluate(value), /#print:name\n/);
  await type(" #paint");
  await at("#paint");
  await press(client, "Enter");
  await wait(value, doc => /#paint\n\t?\n/.test(doc), "Return on a finished macro is a new line");
  console.log("PASS " + mode + " menu rows, ink, documentation, fixed size and Return");

  await payload("+demo %m:x #p", 60);
  await client.evaluate(`(() => { const { cm } = ${editor}; const { scrollDOM } = cm;
    scrollDOM.scrollTop += cm.coordsAtPos(cm.state.selection.main.head).bottom - innerHeight + 90; })()`);
  await shared.sleep(200);
  const flipped = await at("#paint");
  assert.ok(flipped.height - flipped.caret.bottom < flipped.menu.bottom - flipped.menu.top, "the caret is near the edge");
  assert.ok(flipped.menu.bottom <= flipped.start.top + 1 && flipped.menu.top >= 0, "the menu flips above the line");
  assert.ok(flipped.menu.bottom >= flipped.start.top - 4, "and touches it");
  await type("a");
  const narrowed = await wait(look, now => now?.count === "1 / 2", "narrowed above the line");
  near(narrowed.menu.bottom, flipped.menu.bottom, "a flipped menu narrows toward the line");
  await shot("edge");
  await press(client, "Escape");
  // A token too long for one row. The menu clears the row with the caret.
  await payload("#" + "p".repeat(12) + "-wide".repeat(60));
  await release({ many: 0, wide: true });
  await press(client, " ", true);
  const wrapped = await wait(look, Boolean, "a menu for a wrapped token");
  assert.ok(wrapped.caret.top > wrapped.start.bottom - 1, "the token wraps");
  assert.ok(wrapped.menu.top >= wrapped.caret.bottom - 1 || wrapped.menu.bottom <= wrapped.start.top + 1, "every row of the token stays visible");
  await press(client, "Escape");
  await release({ wide: false });
  console.log("PASS " + mode + " menu flips near the edge and clears a wrapped token");

  await release({ many: 150 });
  await payload("#t");
  const top = await wait(look, now => now?.count === "1 / 150", "a long list");
  assert.equal(top.mounted, 100);
  near((top.list.bottom - top.list.top) / (top.row.bottom - top.row.top), 8, "eight rows before scrolling");
  await press(client, "ArrowUp");
  const last = await wait(look, now => now?.count === "150 / 150", "wrap to the last row");
  assert.equal(last.label, "#tint0149");
  assert.ok(inside(last) && last.mounted === 100);
  await press(client, "ArrowDown");
  assert.ok(inside(await wait(look, now => now?.count === "1 / 150", "wrap to the first row")));
  for (let i = 1; i <= 112; i++) {
    await press(client, i % 2 ? "ArrowDown" : "n", !(i % 2));
    if (i < 85) continue;
    const now = await client.evaluate(look);
    assert.equal(now.count, i + 1 + " / 150");
    assert.equal(now.label, "#tint" + String(i).padStart(4, "0"));
    assert.ok(now.mounted === 100 && now.active && inside(now), "row " + i + " is in view");
    assert.deepEqual([now.menu, now.docs], [top.menu, top.docs], "row " + i + " moves nothing");
  }
  await shot("far");
  await press(client, "Tab");
  await wait(value, doc => doc.includes("#tint0112 "), "Tab takes the row past 100");
  await release({ many: 0 });
  console.log("PASS " + mode + " menu windows 150 rows and keeps the selection in view across row 100");
}

// Printable keys as real key events, so Obsidian pairs backticks itself.
async function strokes(client, value) {
  const codes = { "`": [192, "Backquote"], "~": [192, "Backquote"], "@": [50, "Digit2"], "#": [51, "Digit3"], "%": [53, "Digit5"], " ": [32, "Space"] };
  for (const key of value) {
    const [windowsVirtualKeyCode, code] = codes[key] ?? [key.toUpperCase().charCodeAt(0), "Key" + key.toUpperCase()];
    const event = { key, code, windowsVirtualKeyCode };
    await client.call("Input.dispatchKeyEvent", { type: "keyDown", text: key, unmodifiedText: key, ...event });
    await client.call("Input.dispatchKeyEvent", { type: "keyUp", ...event });
  }
}

// Type an opener key by key, then Enter. Obsidian pairs three backticks with
// their closer and handles that Enter itself. Bob SASE takes the rest.
async function newRecipes(client, mode) {
  const wait = (expression, predicate, label) => shared.waitFor(client, expression, predicate, label, 3500);
  const adapter = editor + ".cm.cm";
  const now = () => client.evaluate(`(() => { const { doc, selection: { main: { head } } } = ${editor}.cm.state;
    return doc.sliceString(0, head) + "|" + doc.sliceString(head); })()`);
  const task = "- [ ] #task Try it\n";
  const below = "\n\t- note  \n\t\t- deeper\n- [ ] #task Next\n\t~~~sase\n\t#x\n\t~~~\n";
  // Put the caret at the | and type there.
  const type = async (doc, opener, vim) => {
    const caret = doc.indexOf("|");
    await client.evaluate(`${editor}.setValue(${JSON.stringify(doc.replace("|", ""))});
      ${editor}.cm.dispatch({ selection: { anchor: ${caret} } }); ${editor}.focus();`);
    if (vim && !await client.evaluate(adapter + ".state.vim.insertMode")) {
      await press(client, "i");
      await client.evaluate(`${editor}.cm.dispatch({ selection: { anchor: ${caret} } })`);
    }
    await strokes(client, opener);
  };
  const configure = async (pairing, vim) => {
    await client.evaluate(`app.vault.setConfig("autoPairMarkdown", ${pairing}); app.vault.setConfig("vimMode", ${vim})`);
    await wait("Boolean(" + adapter + "?.state.vim)", on => on === vim, "Vim " + (vim ? "on" : "off"));
  };

  assert.ok((await shared.openNote(client, note, mode)).ok);
  await client.evaluate(plugin + '.documents.client.request("test/release", { immediate: true, hold: false, many: 0 })');
  for (const vim of [true, false]) for (const pairing of [true, false]) {
    await configure(pairing, vim);
    for (const [line, opener, first] of [
      ["\t", "```sase", "%"], ["\t", "````sase", "#p"], ["\t- ", "```sase @work", "#p"], ["\t- ", "`````sase", "%"],
      ["\t", "~~~sase @work", "%"], ["\t- ", "~~~~sase", "#p"],
    ]) {
      const label = [mode, "pairing " + pairing, "vim " + vim, line + opener].join(", ");
      const native = pairing && opener.startsWith("```") && opener[3] !== "`";
      const indent = line === "\t" ? "\t" : native ? "\t  " : "      ";
      const [run] = /^[`~]+/.exec(opener);
      const expected = task + line + opener + "\n" + indent + "|\n" + indent + run + below;
      await type(task + line + "|" + below, opener, vim);
      const typed = await now();
      if (pairing && run[0] === "`") assert.match(typed, /\|\n\t(?: {2})?```\n\t- note/, label + ": Obsidian paired it");
      else assert.equal(typed, task + line + opener + "|" + below, label);
      // Native edits join within half a second. Ours never joins.
      if (native) await shared.sleep(600);
      await press(client, "Enter");
      assert.equal(await now(), expected, label);
      await client.evaluate(editor + ".undo()");
      assert.equal(await now(), typed, label + ": one undo");

      // The next key completes on its own, with every scan held back.
      await type(task + line + "|" + below, opener, vim);
      await client.evaluate(`void (${plugin}.schedule = () => {})`);
      await press(client, "Enter");
      await strokes(client, first);
      await wait('document.querySelector(".bob-sase-completion [aria-selected=true] .bob-sase-label")?.textContent',
        name => name === (first === "%" ? "%effort" : "#paint"), label + ": rows for the first key");
      await client.evaluate(`delete ${plugin}.schedule`);
      assert.equal(await now(), expected.replace("|", first + "|"), label);
      await press(client, "Escape");
    }
  }

  // Enter still belongs to Obsidian everywhere else.
  await configure(true, true);
  const block = "\n\t#x\n\t~~~";
  const fences = value => value.split("\n").filter(row => /^\s*(?:- )?(?:`{3,}|~{3,})/.test(row)).length;
  for (const [label, doc, opener] of [
    ["invalid suffix", task + "\t|", "~~~sase now"], ["under a note", task + "\t- note\n\t\t|", "~~~sase"],
    ["inside a recipe", task + "\t~~~~sase\n\t|\n\t~~~~", "~~~sase"], ["ambiguous indent", task + "\t\t|", "~~~sase"],
    ["existing closer", task + "\t|" + block, "~~~sase"], ["duplicate", task + "\t|\n\t~~~sase" + block, "~~~~sase"],
    ["trailing text", task + "\t| later", "~~~sase"], ["unproven suffix", task + "\t````sas|\n\t```\n\t- note", "e"],
    ["no task", "|", "~~~sase"],
  ]) {
    await type(doc, opener, true);
    const typed = await now();
    await press(client, "Enter");
    const next = await now();
    assert.equal(fences(next.replace("|", "")), fences(typed.replace("|", "")), label + " gains no fence");
    assert.equal(next.split("\n").length, typed.split("\n").length + 1, label + " gets one plain line");
  }
  await type(task + "\t|", "~~~sase", true);
  await client.call("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, modifiers: 8 });
  await client.call("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, modifiers: 8 });
  assert.equal(fences((await now()).replace("|", "")), 1, "Shift+Enter");
  for (const keys of [["Escape"], ["Escape", "R"]]) {
    await type(task + "\t|\n\t", "~~~sase", true);
    for (const key of keys) key === "R" ? await strokes(client, key) : await press(client, key);
    await client.evaluate(`${editor}.setCursor({ line: 1, ch: 8 })`);
    const { mode: state } = await client.evaluate(`({ mode: ${adapter}.state.vim.mode })`);
    assert.equal(state, keys.length > 1 ? "replace" : "normal");
    await press(client, "Enter");
    assert.equal(fences((await now()).replace("|", "")), 1, "Vim " + state + " mode");
    await press(client, "Escape");
  }
  await client.evaluate(editor + ".setValue(" + JSON.stringify(text) + ")");
  console.log("PASS " + mode + " Enter opens new recipes with pairing and Vim on and off, and stays native elsewhere");
}

// Real layout and paint work for one typed letter over a full reply. Timing
// here is a report. The CPU budget has its own test.
async function menuCost(client) {
  const release = config => client.evaluate(plugin + '.documents.client.request("test/release", ' + JSON.stringify(config) + ")");
  await release({ many: 1700 });
  await client.evaluate(editor + '.setValue("- [ ] #task Try it\\n\\t~~~sase\\n\\t\\n\\t~~~\\n")');
  await client.evaluate(editor + ".setCursor({line:2,ch:1})");
  for (const key of "#t") await client.call("Input.insertText", { text: key });
  await shared.waitFor(client, 'document.querySelector(".bob-sase-count")?.textContent', text => text === "1 / 1700", "1,700 rows", 5000);
  await release({ hold: true });
  const times = await client.evaluate(`(() => {
    const { cm } = ${editor};
    const times = [];
    for (let i = 0; i < 40; i++) {
      const { head } = cm.state.selection.main;
      const add = i % 2 === 0;
      const start = performance.now();
      cm.dispatch(add ? { changes: { from: head, insert: "i" }, selection: { anchor: head + 1 }, userEvent: "input.type" }
        : { changes: { from: head - 1, to: head }, userEvent: "delete.backward" });
      document.querySelector(".bob-sase-completion").getBoundingClientRect();
      times.push(performance.now() - start);
    }
    return times.sort((a, b) => a - b);
  })()`);
  assert.equal(await client.evaluate('document.querySelectorAll(".bob-sase-option").length'), 100);
  await release({ hold: false, many: 0 });
  await press(client, "Escape");
  console.log("PASS 1,700 held rows with real layout, ms/edit median " + times[20].toFixed(1) + ", p95 " + times[37].toFixed(1));
}

// Type before the server has answered at all.
async function coldTyping(client) {
  await client.evaluate(editor + '.setValue("- [ ] #task Try it\\n\\t~~~sase\\n\\t\\n\\t~~~\\n")');
  await client.evaluate(editor + ".setCursor({line:2,ch:1})");
  await client.evaluate(`(async () => {
    process.env.FAKE_SASE = JSON.stringify({ immediate: true, holdInit: true });
    await ${plugin}.configure({ enabled: false });
    await ${plugin}.configure({ enabled: true });
  })()`);
  for (const key of "#p") await client.call("Input.insertText", { text: key });
  const message = 'document.querySelector(".bob-sase-startup")?.textContent ?? null';
  await shared.waitFor(client, message, text => text === "Starting SASE…", "startup message", 3000);
  const surfaces = `(name => { const css = getComputedStyle(document.querySelector(name));
    return [css.backgroundColor, css.borderTopColor, css.borderRadius, css.boxShadow]; })`;
  const starting = await client.evaluate(surfaces + '(".bob-sase-startup")');
  if (process.env.BOB_SASE_LOOK_DIR) await shared.capture(client, process.env.BOB_SASE_LOOK_DIR, "menu-starting", 1120, "dark", "live");
  await client.evaluate(plugin + '.documents.client.rpc.request("test/release", { holdInit: false })');
  await shared.waitFor(client, 'document.querySelector(".bob-sase-completion .bob-sase-label")?.textContent',
    label => label === "#paint", "rows once the server is ready", 5000);
  assert.equal(await client.evaluate(message), null);
  assert.deepEqual(await client.evaluate(surfaces + '(".bob-sase-completion")'), starting, "one surface");
  await press(client, "Escape");
  await client.evaluate("delete process.env.FAKE_SASE");
  await client.evaluate(plugin + '.documents.client.request("test/release", { immediate: false })');
  console.log("PASS cold typing shows the startup message, then the rows");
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

// Name the stage that failed and never wait on it for longer than its limit.
// A crashed renderer or a native dialog answers no request at all, so either
// one ends the stage at once.
function stages() {
  let broken;
  const trouble = new Promise((_, reject) => { broken = reject; });
  trouble.catch(() => {});
  return {
    broken: reason => broken(Error(reason)),
    async stage(name, ms, work) {
      const started = Date.now();
      try {
        return await Promise.race([shared.withTimeout(work(), ms, "The stage"), trouble]);
      } catch (error) {
        console.error("FAIL stage \"" + name + "\" after " + ((Date.now() - started) / 1000).toFixed(1) + " s");
        throw error;
      }
    },
  };
}

async function run() {
  const scratch = createScratch({ prefix: "bob-sase-e2e-" });
  const { stage, broken } = stages();
  const { vault, profile, home } = fixture(scratch.dir);
  let child, client;
  let success = false;
  // An outer timeout must not leave the app behind.
  for (const name of ["SIGINT", "SIGTERM", "SIGHUP"]) process.once(name, () => broken("Stopped by " + name));
  try {
    client = await stage("open the scratch vault", 40000, async () => {
      const port = await shared.freePort();
      const executable = process.env.OBSIDIAN_BIN || "/snap/obsidian/current/app/obsidian";
      fs.accessSync(executable, fs.constants.X_OK);
      child = spawn(executable, [
        "--no-sandbox", "--password-store=basic", "--user-data-dir=" + profile, "--remote-debugging-port=" + port,
        "--remote-allow-origins=http://127.0.0.1/*", vault,
      ], {
        cwd: vault, detached: process.platform !== "win32", stdio: "ignore",
        env: {
          ...process.env, HOME: home, XDG_CONFIG_HOME: path.join(home, ".config"), TMPDIR: "/tmp", BOB_DIR: vault,
          // Obsidian asks the desktop keyring about encryption and waits for the
          // answer. A stuck keyring or portal would freeze the renderer.
          DBUS_SESSION_BUS_ADDRESS: "disabled:",
        },
      });
      child.once("error", error => broken(error.message));
      return (await shared.selectTarget(port, vault, () => child.exitCode == null)).client;
    });
    const errors = [];
    client.on("Runtime.exceptionThrown", ({ exceptionDetails }) => {
      errors.push(exceptionDetails.exception?.description || exceptionDetails.text);
    });
    client.on("Inspector.targetCrashed", () => broken("The renderer crashed"));
    client.on("Page.javascriptDialogOpening", ({ message }) => broken("A dialog blocks the page: " + message));
    await stage("enable plugins", 45000, async () => {
      for (const domain of ["Inspector", "Page", "Runtime"]) await client.call(domain + ".enable");
      await shared.trustCommunityPlugins(client);
      await shared.waitFor(client, 'Boolean(' + plugin + '?.api)', Boolean, "Bob SASE activation", 5000);
      await client.evaluate("new Promise(resolve => app.workspace.onLayoutReady(() => resolve(true)))");
      assert.ok(await client.evaluate('Boolean(app.plugins.plugins["bob-ledger-tools"]?.taskAnatomyMarksActive)'));
      await shared.setViewport(client, 1120);
      await shared.collapseSidebars(client);
    });
    for (const mode of ["reading", "live"]) await stage(mode + " cards", 30000, () => recipeCards(client, mode));
    for (const mode of ["source", "live"]) await stage(mode + " highlights and hover", 25000, () => exercise(client, mode));
    await stage("recipes API", 15000, () => recipesApi(client));
    await stage("editing", 40000, () => editing(client));
    for (const mode of ["source", "live"]) await stage(mode + " menu", 40000, () => menuLook(client, mode));
    for (const mode of ["source", "live"]) await stage(mode + " new recipes", 60000, () => newRecipes(client, mode));
    await stage("long list cost", 20000, () => menuCost(client));
    await stage("cold typing", 20000, () => coldTyping(client));
    await stage("lexical fallback", 15000, async () => {
      await client.evaluate(editor + ".setValue(" + JSON.stringify(text) + ")");
      await client.evaluate(editor + '.replaceRange("#plan", {line:4,ch:1}, {line:4,ch:11})');
      await shared.waitFor(client, 'Array.from(document.querySelectorAll("' + selector +
        '.bob-sase-macro"), el => el.textContent)', rows => rows.join() === "plan,plan", "edited macro", 3000);
      assert.equal(await client.evaluate('document.querySelectorAll(".bob-sase-diagnostic").length'), 0);
      await client.evaluate(plugin + ".configure({enabled:false})");
      await shared.waitFor(client, 'document.querySelector("' + selector + '.bob-sase-project")?.textContent',
        value => value === "+demo", "lexical fallback", 2000);
      assert.deepEqual(errors, []);
    });
    console.log("PASS edit, diagnostic clearing, lexical fallback and no renderer exceptions");
    success = true;
  } finally {
    client?.close();
    try {
      await stopGroup(child, { marker: profile });
    } catch (error) {
      success = false;
      throw error;
    } finally {
      finishScratch(scratch, { success });
    }
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
