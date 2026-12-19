#!/usr/bin/env node
// Real Obsidian coverage for bob-snippets. The runner owns a scratch vault,
// profile, and app process; it never opens or edits the user's vault.
"use strict";

const assert = require("node:assert/strict");
const { spawn, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const shared = require("./obsidian-record-card-e2e.cjs");
const scratchLifecycle = require("./e2e-scratch.cjs");

const ROOT = path.resolve(__dirname, "..");
const PLUGINS = ["bob-snippets", "bob-ledger-tools", "bob-emoji"];
const NOTE = "2026/20261219.md";
const OVERALL_TIMEOUT_MS = 360_000;
const CONFIG = [
  "version: 1",
  "settings:",
  "  capitalize_aliases: true",
  "snippets:",
  "  --:",
  '    body: "—"',
  "    match: suffix",
  "    capitalize: false",
  "  cb:",
  "    body: |-",
  "      ```${1:text}",
  "      ${2:body}",
  "      ```",
  '  fe: "for example"',
  "  nest: '${1:first} / ${2:second}'",
  '  smile: "snippet must not replace an emoji query"',
  "",
].join("\n");
function findSnipstop() {
  const candidates = [process.env.SNIPSTOP_BIN, ...String(process.env.PATH || "").split(path.delimiter).map((dir) => path.join(dir, "snipstop"))].filter(Boolean);
  for (const candidate of candidates) {
    try { fs.accessSync(candidate, fs.constants.X_OK); return path.resolve(candidate); }
    catch (_) { /* Try the next PATH entry. */ }
  }
  throw new Error("snipstop executable is unavailable; set SNIPSTOP_BIN to its path");
}
const HELP = [
  "Usage: xvfb-run -a node scripts/obsidian-snippets-e2e.cjs [OPTIONS]",
  "",
  "Exercise bob-snippets in a real Obsidian process and isolated scratch vault.",
  "Covers Source and Live Preview with Vim on and off, including ledger and emoji coexistence.",
  "",
  "Options:",
  "  -e, --executable PATH   Obsidian Electron binary",
  "  -r, --report PATH       Write the structured JSON report",
  "  -s, --self-test         Validate fixtures and harness offline",
  "  -h, --help              Print this help",
].join("\n");

function parseArgs(argv) {
  const args = { executable: null, report: null, selfTest: false, help: false };
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === "-e" || token === "--executable" || token === "-r" || token === "--report") {
      const value = argv[++index];
      if (!value || value.startsWith("-")) throw new Error(`${token} requires a value`);
      if (token === "-e" || token === "--executable") args.executable = value;
      else args.report = value;
    } else if (token === "-s" || token === "--self-test") args.selfTest = true;
    else if (token === "-h" || token === "--help") args.help = true;
    else throw new Error(`Unknown argument: ${token}`);
  }
  return args;
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + "\n");
}

function writeNote(vault, relative, text) {
  const target = path.join(vault, relative);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, text);
}

function copyPlugin(id, vault, snipstop) {
  const source = path.join(ROOT, "plugins", id);
  const target = path.join(vault, ".obsidian", "plugins", id);
  fs.mkdirSync(target, { recursive: true });
  for (const file of ["manifest.json", "main.js", "styles.css"]) {
    fs.copyFileSync(path.join(source, file), path.join(target, file));
  }
  if (id === "bob-snippets") {
    writeJson(path.join(target, "data.json"), {
      executablePath: snipstop,
      configPath: path.join(vault, ".e2e", "snippets.yml"),
      directTabMode: "follow",
      directTabDenylist: [],
      directTabAllowlist: [],
      enableCtrlGLeader: true,
      skipTables: true,
      showTabstopHints: true,
      showExpansionShimmer: true,
    });
  }
}

function makeFixture(dir, snipstop) {
  const vault = path.join(dir, "vault");
  const profile = path.join(dir, "profile");
  const home = path.join(dir, "home");
  fs.mkdirSync(vault, { recursive: true });
  fs.mkdirSync(home, { recursive: true });
  writeNote(vault, NOTE, "# Snippets E2E\n\nfixture\n");
  writeNote(vault, "for example.md", "# For example\n");
  fs.mkdirSync(path.join(vault, ".e2e"), { recursive: true });
  fs.writeFileSync(path.join(vault, ".e2e", "snippets.yml"), CONFIG);
  for (const id of PLUGINS) copyPlugin(id, vault, snipstop);
  writeJson(path.join(vault, ".obsidian", "community-plugins.json"), PLUGINS);
  writeJson(path.join(vault, ".obsidian", "app.json"), {
    livePreview: true,
    vimMode: false,
    showInlineTitle: false,
    promptDelete: false,
  });
  writeJson(path.join(vault, ".obsidian", "appearance.json"), { cssTheme: "", theme: "moonstone" });
  shared.seedProfile(profile, fs.realpathSync(vault));
  return { vault, profile, home, config: path.join(vault, ".e2e", "snippets.yml") };
}

function findExecutable(override) {
  const candidates = [override, process.env.OBSIDIAN_BIN, "/snap/obsidian/current/app/obsidian"].filter(Boolean);
  for (const candidate of candidates) {
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      const probe = spawnSync(candidate, ["--help"], { encoding: "utf8", timeout: 20_000 });
      if (!/unable to find Obsidian/i.test(String(probe.stdout || "") + String(probe.stderr || ""))) return candidate;
    } catch (_) { /* Try the next Electron candidate. */ }
  }
  throw new Error("Obsidian Electron is unavailable; pass -e/--executable (the PATH obsidian command is only a CLI shim).");
}

function validateCatalog(config) {
  const executable = findSnipstop();
  const check = spawnSync(executable, ["check", "--scope", "obsidian", "--strict", "--json", "--config", config], {
    encoding: "utf8", timeout: 20_000,
  });
  if (check.status !== 0) throw new Error("snipstop fixture failed strict validation: " + (check.stderr || check.stdout));
  const exported = spawnSync(executable, ["export", "--scope", "obsidian", "--format", "json", "--offsets", "utf16", "--config", config], {
    encoding: "utf8", timeout: 20_000,
  });
  if (exported.status !== 0) throw new Error("snipstop fixture export failed: " + (exported.stderr || exported.stdout));
  const payload = JSON.parse(exported.stdout);
  const triggers = new Set(payload.entries.map((entry) => entry.trigger));
  for (const trigger of ["fe", "Fe", "cb", "nest", "--"]) assert.ok(triggers.has(trigger), `missing exported trigger ${trigger}`);
  return payload;
}

const VKEY = { Tab: 9, Enter: 13, Escape: 27, "[": 219, "-": 189, ":": 186 };
function keyPayload(key) {
  if (VKEY[key]) return { key, code: key === "[" ? "BracketLeft" : key === "-" ? "Minus" : key === ":" ? "Semicolon" : key, windowsVirtualKeyCode: VKEY[key] };
  const upper = key.toUpperCase();
  return { key, code: `Key${upper}`, windowsVirtualKeyCode: upper.charCodeAt(0), text: key.length === 1 ? key : undefined };
}

async function press(client, key, modifiers = 0) {
  const payload = keyPayload(key);
  const { text, ...base } = payload;
  await client.call("Input.dispatchKeyEvent", { type: text ? "keyDown" : "rawKeyDown", modifiers, ...(text ? { text, unmodifiedText: text } : {}), ...base });
  await client.call("Input.dispatchKeyEvent", { type: "keyUp", modifiers, ...base });
}

async function typeText(client, text) {
  await client.call("Input.insertText", { text: String(text) });
}

async function setEditor(client, text) {
  return client.evaluate(`(() => {
    const view = app.workspace.activeLeaf.view;
    const editor = view && view.editor;
    if (!editor) return { ok: false, error: "no active editor" };
    editor.setValue(${JSON.stringify(text)});
    const lines = editor.getValue().split("\\n");
    editor.setCursor({ line: lines.length - 1, ch: lines[lines.length - 1].length });
    editor.focus();
    return { ok: true, mode: view.getMode(), source: view.getState?.().source, text: editor.getValue() };
  })()`);
}

async function vimState(client) {
  return client.evaluate(`(() => {
    const cm = app.workspace.activeLeaf.view.editor?.cm;
    const state = cm?.cm?.state?.vim || cm?.state?.vim || null;
    return state ? (state.insertMode ? "insert" : state.visualMode ? "visual" : "normal") : "off";
  })()`);
}

async function enterInsert(client, vim) {
  if (!vim) return;
  const mode = await vimState(client);
  if (mode !== "insert") await press(client, "i");
  const actual = await vimState(client);
  assert.equal(actual, "insert", "Vim editor should be in Insert mode for Tab expansion");
}

async function editorSnapshot(client) {
  return client.evaluate(`(() => {
    const view = app.workspace.activeLeaf.view;
    const editor = view?.editor;
    const selections = editor?.listSelections?.() || [];
    const pill = document.querySelector(".bob-snippets-status-pill");
    return {
      path: view?.file?.path || null,
      mode: view?.getMode?.() || null,
      source: view?.getState?.().source,
      text: editor?.getValue?.() ?? null,
      selection: selections[0] ? { anchor: selections[0].anchor, head: selections[0].head } : null,
      selected: editor?.getSelection?.() ?? null,
      pill: pill ? {
        visible: pill.style.display !== "none",
        state: pill.getAttribute("data-state") || "",
        text: pill.textContent?.trim() || "",
      } : null,
    };
  })()`);
}

async function waitText(client, expected, label) {
  return shared.waitFor(client, `app.workspace.activeLeaf.view.editor.getValue()`, (value) => value === expected, label, 12_000);
}

async function openPicker(client) {
  await press(client, "g", 2);
  await shared.sleep(90);
  await press(client, "s");
  await shared.waitFor(client, `Boolean(document.querySelector(".bob-snippets-picker-modal"))`, Boolean, "Snippet Picker open", 8_000);
  await shared.waitFor(client, `Boolean(document.querySelector(".bob-snippets-picker-search"))`, Boolean, "Snippet Picker search", 8_000);
}

async function closePicker(client, key, modifiers = 0) {
  await press(client, key, modifiers);
  await shared.waitFor(client, `Boolean(document.querySelector(".bob-snippets-picker-modal"))`, (value) => value === false, `Picker closes on ${modifiers ? "Ctrl+" : ""}${key}`, 5_000);
}

async function runMode(client, report, viewMode, vim) {
  const modeName = `${viewMode}/vim-${vim ? "on" : "off"}`;
  const assertCase = (name, condition, detail) => {
    const item = { case: modeName, name, pass: Boolean(condition), detail: detail ?? null };
    report.assertions.push(item);
    assert.ok(item.pass, `${modeName} ${name}: ${JSON.stringify(detail)}`);
  };
  await client.evaluate(`app.vault.setConfig("vimMode", ${vim}); true`);
  const opened = await shared.openNote(client, NOTE, viewMode);
  assert.equal(opened.ok, true, `could not open fixture note in ${viewMode}`);
  await shared.sleep(350);

  // Direct trigger and capitalized alias.
  for (const [trigger, expected] of [["fe", "for example"], ["Fe", "For example"]]) {
    await setEditor(client, trigger);
    await enterInsert(client, vim);
    await press(client, "Tab");
    await waitText(client, expected, `${trigger} direct Tab`);
    assertCase(`${trigger} direct Tab`, (await editorSnapshot(client)).text === expected, expected);
  }

  // Nested stop selection must replace CM-Vim ranged defaults on first text.
  await setEditor(client, "nest");
  await enterInsert(client, vim);
  await press(client, "Tab");
  await waitText(client, "first / second", "nested snippet expansion");
  let snap = await editorSnapshot(client);
  assertCase("nested stop 1 selected", snap.selected === "first", snap);
  await typeText(client, "alpha");
  await press(client, "Tab");
  snap = await editorSnapshot(client);
  assertCase("first input replaced Vim default", snap.text === "alpha / second" && snap.selected === "second", snap);
  await typeText(client, "beta");
  await press(client, "Tab");
  snap = await editorSnapshot(client);
  assertCase("nested stop 2 exits", snap.text === "alpha / beta" && snap.pill?.visible === false, snap);

  // Multiline fenced expansion, stop traversal and continuation indentation.
  await setEditor(client, "cb");
  await enterInsert(client, vim);
  await press(client, "Tab");
  snap = await editorSnapshot(client);
  assertCase("cb opens fenced block and selects language", snap.text === "```text\nbody\n```" && snap.selected === "text", snap);
  await typeText(client, "js");
  await press(client, "Tab");
  snap = await editorSnapshot(client);
  assertCase("cb selects body", snap.text === "```js\nbody\n```" && snap.selected === "body", snap);
  await typeText(client, "const x = 1;");
  await press(client, "Tab");
  snap = await editorSnapshot(client);
  assertCase("cb exits after closing fence", snap.text === "```js\nconst x = 1;\n```" && snap.pill?.visible === false, snap);

  // Keep four continuation spaces inside a list item so Markdown parses this as
  // prose rather than an indented code block (where direct Tab is intentionally vetoed).
  const indentedSetup = await setEditor(client, "- item\n    cb");
  assert.equal(indentedSetup.text, "- item\n    cb", "indented trigger fixture should preserve its source text");
  await enterInsert(client, vim);
  await press(client, "Tab");
  snap = await editorSnapshot(client);
  assertCase("indented cb keeps continuation indent", snap.text === "- item\n    ```text\n    body\n    ```" && snap.selected === "text", snap);
  await typeText(client, "js");
  await press(client, "Tab");
  snap = await editorSnapshot(client);
  assertCase("indented cb selects body", snap.text === "- item\n    ```js\n    body\n    ```" && snap.selected === "body", snap);
  await typeText(client, "const y = 1;");
  await press(client, "Tab");
  snap = await editorSnapshot(client);
  assertCase("indented cb exits after closing fence", snap.text === "- item\n    ```js\n    const y = 1;\n    ```" && snap.pill?.visible === false, snap);

  // Picker filtering, capitalized row choice, insertion and close parity.
  await setEditor(client, "");
  await enterInsert(client, vim);
  await openPicker(client);
  await client.evaluate(`(() => { const input=document.querySelector(".bob-snippets-picker-search"); input.value="Fe"; input.dispatchEvent(new Event("input", {bubbles:true})); return true; })()`);
  const rowTrigger = await shared.waitFor(client,
    `document.querySelector(".bob-snippets-picker-row .bob-snippets-picker-trigger")?.textContent || ""`,
    (value) => value === "Fe", "capitalized Picker row", 5_000);
  assertCase("Picker query flips to capitalized alias", rowTrigger === "Fe", rowTrigger);
  await press(client, "Enter");
  await shared.waitFor(client, `!document.querySelector(".bob-snippets-picker-modal")`, Boolean, "Picker insert closes", 5_000);
  await waitText(client, "For example", "Picker inserts capitalized alias");
  assertCase("Picker inserts capitalized alias", (await editorSnapshot(client)).text === "For example", null);

  for (const [key, mods] of [["Escape", 0], ["[", 2], ["q", 0]]) {
    await setEditor(client, "");
    await enterInsert(client, vim);
    await openPicker(client);
    if (key === "q") await client.evaluate(`document.querySelector(".bob-snippets-picker-search").blur(); true`);
    await closePicker(client, key, mods);
    assertCase(`Picker closes on ${mods ? "Ctrl+" : ""}${key}`, true, null);
  }

  // bob-emoji's live suggest popup blocks a colliding snippet expansion.
  // Obsidian EditorSuggest reacts to user input; editor.setValue() alone can
  // bypass that path, so type the trigger through CDP like a user would.
  await setEditor(client, "");
  await enterInsert(client, vim);
  await typeText(client, ":smile");
  const emoji = await shared.waitFor(client,
    `Boolean(document.querySelector(".bob-emoji-suggestion"))`, Boolean, "bob-emoji suggestion popup", 8_000);
  assertCase("emoji popup opens", emoji, null);
  await press(client, "Tab");
  const emojiTab = await client.evaluate(`({
    text: app.workspace.activeLeaf.view.editor.getValue(),
    popup: Boolean(document.querySelector(".bob-emoji-suggestion")),
  })`);
  assertCase("emoji popup blocks colliding snippet expansion", emojiTab.text === ":smile" && emojiTab.popup, emojiTab);
  await press(client, "Escape");
  await shared.waitFor(client,
    `Boolean(document.querySelector(".bob-emoji-suggestion"))`,
    (value) => value === false, "bob-emoji suggestion closes", 5_000);

  // Obsidian's internal-link suggest popup must similarly keep the snippet idle.
  // EditorSuggest reacts to user input, so setValue() alone cannot open it.
  await setEditor(client, "");
  await enterInsert(client, vim);
  await typeText(client, "[[fe");
  const linkPopup = await shared.waitFor(client,
    `Boolean(document.querySelector(".suggestion-container .suggestion-item"))`, Boolean, "wikilink suggestion popup", 8_000);
  assertCase("wikilink popup opens", linkPopup, null);
  await press(client, "Tab");
  snap = await editorSnapshot(client);
  assertCase("wikilink popup owns Tab", snap.text.startsWith("[[") && snap.text !== "for example", snap);
  await press(client, "Escape");
  await shared.waitFor(client,
    `Boolean(document.querySelector(".suggestion-container .suggestion-item"))`,
    (value) => value === false, "wikilink suggestion closes", 5_000);

  // Ledger remains ahead of bob-snippets at Prec.highest; attached -- remains
  // available to bob-snippets when the lone-dash ledger trigger does not match.
  await setEditor(client, "-");
  await enterInsert(client, vim);
  await press(client, "Tab");
  snap = await editorSnapshot(client);
  assertCase("ledger lone dash wins", snap.text === "— ", snap);

  await setEditor(client, "word--");
  await enterInsert(client, vim);
  await press(client, "Tab");
  snap = await editorSnapshot(client);
  assertCase("attached word-- expands", snap.text === "word—", snap);

  for (const raw of ["--", "---"]) {
    await setEditor(client, raw);
    await enterInsert(client, vim);
    await press(client, "Tab");
    snap = await editorSnapshot(client);
    assertCase(`bare ${raw} does not expand`, snap.text.trim() === raw, snap);
  }

  await setEditor(client, "d0");
  await enterInsert(client, vim);
  await press(client, "Tab");
  snap = await editorSnapshot(client);
  assertCase("ledger d0 date expansion wins", /^\d{4}-\d{2}-\d{2}$/.test(snap.text), snap);
}

async function run(args) {
  const executable = findExecutable(args.executable);
  const scratch = scratchLifecycle.createScratch({ prefix: "obsidian-snippets-e2e-" });
  const fixture = makeFixture(scratch.dir);
  const reportPath = path.resolve(args.report || path.join(scratch.dir, "report.json"));
  const report = { startedAt: new Date().toISOString(), executable, vault: fixture.vault, assertions: [], exceptions: [] };
  const catalog = validateCatalog(fixture.config);
  report.catalogEntries = catalog.entries.length;
  const port = await shared.freePort();
  let child = null;
  let client = null;
  let success = false;
  const timer = setTimeout(() => {
    if (child && child.exitCode == null) child.kill("SIGTERM");
  }, OVERALL_TIMEOUT_MS);
  timer.unref();
  try {
    const vault = fs.realpathSync(fixture.vault);
    child = spawn(executable, [
      "--no-sandbox", `--user-data-dir=${fixture.profile}`, `--remote-debugging-port=${port}`,
      "--remote-allow-origins=http://127.0.0.1/*", vault,
    ], {
      cwd: vault,
      detached: process.platform !== "win32",
      env: {
        ...process.env,
        HOME: fixture.home,
        XDG_CONFIG_HOME: path.join(fixture.home, ".config"),
        // Keep Electron's singleton socket below the Unix socket path limit;
        // the SASE-owned scratch directory can be deeply nested.
        TMPDIR: "/tmp",
        SNIPSTOP_CONFIG: fixture.config,
        BOB_DIR: vault,
      },
      stdio: "ignore",
    });
    client = (await shared.selectTarget(port, vault, () => child && child.exitCode == null)).client;
    client.on("Runtime.exceptionThrown", (params) => {
      const detail = params.exceptionDetails || {};
      report.exceptions.push(detail.exception?.description || detail.text || "unknown renderer exception");
    });
    await client.call("Runtime.enable");
    await shared.trustCommunityPlugins(client);
    await shared.waitFor(client,
      `(() => { const p=app.plugins.plugins["bob-snippets"]; return p?.store?.status?.kind === "ok" && PLUGINS_OK(); function PLUGINS_OK(){return Boolean(app.plugins.plugins["bob-ledger-tools"] && app.plugins.plugins["bob-emoji"])} })()`,
      Boolean, "bob-snippets and coexistence plugins", 45_000);
    const loaded = await client.evaluate(`({
      snippets: app.plugins.plugins["bob-snippets"]?.store?.status?.kind || null,
      ledger: Boolean(app.plugins.plugins["bob-ledger-tools"]),
      emoji: Boolean(app.plugins.plugins["bob-emoji"]),
      enabled: Array.from(app.plugins.enabledPlugins || []),
    })`);
    report.pluginsLoaded = loaded;
    await shared.openNote(client, NOTE, "live");
    for (const viewMode of ["source", "live"]) {
      for (const vim of [false, true]) await runMode(client, report, viewMode, vim);
    }
    await shared.sleep(800);
    assert.deepEqual(report.exceptions, [], "uncaught renderer exceptions during snippets E2E");
    report.finishedAt = new Date().toISOString();
    report.pass = true;
    success = true;
  } finally {
    clearTimeout(timer);
    if (client) client.close();
    if (child) {
      try { if (process.platform !== "win32" && child.pid) process.kill(-child.pid, "SIGTERM"); else child.kill("SIGTERM"); } catch (_) { /* Already exited. */ }
    }
    await new Promise((resolve) => setTimeout(resolve, 350));
    report.finishedAt = report.finishedAt || new Date().toISOString();
    report.pass = success;
    fs.mkdirSync(path.dirname(reportPath), { recursive: true });
    fs.writeFileSync(reportPath, JSON.stringify(report, null, 2) + "\n");
    scratchLifecycle.finishScratch(scratch, { success });
  }
  process.stdout.write(`PASS bob-snippets real Obsidian E2E (${report.assertions.length} assertions)\nReport: ${reportPath}\n`);
}

function selfTest(config) {
  assert.deepEqual(PLUGINS, ["bob-snippets", "bob-ledger-tools", "bob-emoji"]);
  assert.match(CONFIG, /\$\{1:text\}/);
  assert.match(CONFIG, /\$\{2:body\}/);
  assert.throws(() => parseArgs(["--report"]), /requires a value/);
  assert.throws(() => parseArgs(["--unknown"]), /Unknown argument/);
  const exported = validateCatalog(config);
  return exported;
}

async function main() {
  try {
    const args = parseArgs(process.argv.slice(2));
    if (args.help) return process.stdout.write(HELP + "\n");
    if (args.selfTest) {
      // The offline mode validates the same catalog used by the live runner.
      const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "bob-snippets-self-test-"));
      const config = path.join(scratch, "snippets.yml");
      fs.writeFileSync(config, CONFIG);
      try { selfTest(config); }
      finally { fs.rmSync(scratch, { recursive: true, force: true }); }
      process.stdout.write("offline self-test complete\n");
      return;
    }
    await run(args);
  } catch (error) {
    process.stderr.write(String(error && error.stack || error) + "\n");
    process.exitCode = 1;
  }
}

if (require.main === module) void main();
module.exports = { CONFIG, HELP, PLUGINS, makeFixture, parseArgs, run };
