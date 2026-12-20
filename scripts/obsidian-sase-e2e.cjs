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

function fixture(dir) {
  const vault = path.join(dir, "vault");
  const profile = path.join(dir, "profile");
  const home = path.join(dir, "home");
  fs.mkdirSync(home);
  shared.writeNote(vault, note, text);
  const json = (file, value) => shared.writeNote(vault, ".obsidian/" + file, JSON.stringify(value));
  json("app.json", { livePreview: true, vimMode: true, showInlineTitle: false });
  json("community-plugins.json", ["bob-sase"]);
  const dest = path.join(vault, ".obsidian/plugins/bob-sase");
  fs.mkdirSync(dest, { recursive: true });
  for (const file of ["manifest.json", "main.js", "styles.css"]) {
    fs.copyFileSync(path.join(__dirname, "../plugins/bob-sase", file), path.join(dest, file));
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
    for (const mode of ["source", "live"]) await exercise(client, mode);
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
