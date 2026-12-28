#!/usr/bin/env node
// Real-Obsidian check of `I`, `A`, and Mac Ctrl+A and Ctrl+E on tasks,
// requirements and notes. The handlers rely on internals of the Vim engine Obsidian
// bundles, so run this after every Obsidian upgrade. The runner owns a scratch
// vault, profile and app process; it never opens the live vault.
"use strict";

const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const shared = require("./obsidian-record-card-e2e.cjs");
const scratchLifecycle = require("./e2e-scratch.cjs");
const { stopGroup } = require("./e2e-process-group.cjs");

const ROOT = path.resolve(__dirname, "..");
const PLUGIN = "task-status-cycler";
const NOTE = "text-keys.md";
const OVERALL_TIMEOUT_MS = 300_000;
const CTRL = 2;
const SHIFT = 8;

// `⟦` and `⟧` mark the edges of the words. Rows with no marks keep stock keys.
const FIXTURE = [
  "# Task text keys",
  "",
  "- [/] #task ⟦Add more intuitive support for the `I` and `A` keymaps in note bullets!⟧ [💡](https://keep.google.com/u/0/#NOTE/1a2b.81b \"Open in Google Keep\") [[agents/2026/bob-cli-17w|🤖 bob-cli-17w]] [created_at:: 2026-12-26T09:43] [created::2026-12-26] ^more-intuitive-i",
  "\t- *2026-12-26 10:00 · 🤖 bob-cli-17w* — ⟦a signed note⟧ [created::2026-12-26]",
  "\t- [ ] ⟦Implement a recurring task that … versions of t⟧ [created_at:: 2026-12-27T21:10] ^a-req",
  "- [ ] #task #gtd ⟦Short one⟧ [type:: FIX] [created_at:: 2026-12-20T08:00] [created::2026-12-20] ^short-one",
  "- [ ] #task **0900-0930** ⟦Stand-up with quite a long title⟧ [📅](https://calendar.test/e) [created::2026-12-26]",
  "",
  "  indented prose [created::2026-12-26]",
  "",
  "- [ ] a checkbox with page 4 [k:: v]",
  "",
  "```",
  "- [ ] #task in a fence ^in-a-fence",
  "```",
  "",
  "> - ⟦a quoted note⟧ [created::2026-12-26]",
  "",
  "version 41 of the text",
  "",
  ...Array.from({ length: 90 }, (_, index) => `filler ${index + 1}`),
];

function parseRow(text) {
  const start = text.indexOf("⟦");
  const line = text.replace(/[⟦⟧]/g, "");
  if (start < 0) return { line, start: Math.max(0, line.search(/\S/)), end: line.length, words: false };
  return { line, start, end: text.indexOf("⟧") - 1, words: true };
}

const ROWS = FIXTURE.map(parseRow);
const BODY = ROWS.map((row) => row.line).join("\n");
const rowOf = (needle) => {
  const at = ROWS.findIndex((row) => row.line.includes(needle));
  assert.ok(at >= 0, `fixture has no row with ${needle}`);
  return at;
};
const BEAD = rowOf("more-intuitive-i");
const SIGNED = rowOf("a signed note");
const REQ = rowOf("^a-req");
const SHORT = rowOf("short-one");
const EVENT = rowOf("Stand-up");
const PROSE = rowOf("indented prose");
const CHECKBOX = rowOf("a checkbox");
const FENCED = rowOf("in-a-fence");
const QUOTED = rowOf("a quoted note");
const NUMBER = rowOf("version 41");

// The note after `edits`: `{ row: [[ch, text], …] }`.
function edited(edits) {
  return ROWS.map(({ line }, row) => {
    const inserts = (edits[row] || []).slice().sort((a, b) => b[0] - a[0]);
    return inserts.reduce((text, [ch, insert]) => text.slice(0, ch) + insert + text.slice(ch), line);
  }).join("\n");
}

const HELP = [
  "Usage: xvfb-run -a node scripts/obsidian-task-text-keys-e2e.cjs [OPTIONS]",
  "",
  "Send real I, A, Ctrl+A and Ctrl+E key events to an isolated Obsidian and",
  "check the mode, the cursor and the exact note bytes. The Mac bindings run",
  "under an emulated Mac platform, not on a Mac.",
  "",
  "Options:",
  "  -e, --executable PATH   Obsidian Electron binary",
  "  -h, --help              Print this help",
  "  -o, --out DIRECTORY     Screenshot output directory",
  "  -p, --platform NAME     Run only linux or mac (default: both)",
  "  -r, --report PATH       Write the structured JSON report",
  "  -s, --self-test         Check the fixture and harness offline",
].join("\n");

function parseArgs(argv) {
  const args = { executable: null, help: false, out: null, platform: null, report: null, selfTest: false };
  const valued = {
    "-e": "executable", "--executable": "executable", "-o": "out", "--out": "out",
    "-p": "platform", "--platform": "platform", "-r": "report", "--report": "report",
  };
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (valued[token]) {
      const value = argv[++index];
      if (!value || value.startsWith("-")) throw new Error(`${token} requires a value`);
      args[valued[token]] = value;
    } else if (token === "-s" || token === "--self-test") args.selfTest = true;
    else if (token === "-h" || token === "--help") args.help = true;
    else throw new Error(`Unknown argument: ${token}`);
  }
  if (args.platform && !["linux", "mac"].includes(args.platform)) throw new Error("--platform must be linux or mac");
  return args;
}

function findExecutable(override) {
  for (const candidate of [override, process.env.OBSIDIAN_BIN, "/snap/obsidian/current/app/obsidian"].filter(Boolean)) {
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      return candidate;
    } catch (_) { /* Try the next Electron candidate. */ }
  }
  throw new Error("Obsidian Electron is unavailable; pass -e/--executable (the PATH obsidian command is only a CLI shim).");
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + "\n");
}

function pluginIds() {
  return fs.readdirSync(path.join(ROOT, "plugins"), { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && fs.existsSync(path.join(ROOT, "plugins", entry.name, "manifest.json")))
    .map((entry) => entry.name)
    .sort();
}

function makeFixture(dir) {
  const vault = path.join(dir, "vault");
  const profile = path.join(dir, "profile");
  const home = path.join(dir, "home");
  for (const target of [vault, home]) fs.mkdirSync(target, { recursive: true });
  fs.writeFileSync(path.join(vault, NOTE), BODY);
  const ids = pluginIds();
  for (const id of ids) {
    const target = path.join(vault, ".obsidian", "plugins", id);
    fs.mkdirSync(target, { recursive: true });
    for (const file of ["manifest.json", "main.js", "styles.css"]) {
      const source = path.join(ROOT, "plugins", id, file);
      if (fs.existsSync(source)) fs.copyFileSync(source, path.join(target, file));
    }
  }
  // The keys do not need a language server.
  writeJson(path.join(vault, ".obsidian", "plugins", "bob-sase", "data.json"), { enabled: false });
  writeJson(path.join(vault, ".obsidian", "community-plugins.json"), ids);
  writeJson(path.join(vault, ".obsidian", "app.json"), { livePreview: true, vimMode: true, showInlineTitle: false });
  writeJson(path.join(vault, ".obsidian", "appearance.json"), { cssTheme: "", theme: "moonstone" });
  shared.seedProfile(profile, fs.realpathSync(vault));
  return { vault, profile, home, ids };
}

// --- Keys and editor state ---------------------------------------------------

const NAMED_KEYS = { Escape: 27, Backspace: 8 };
const SHIFTED = { "!": ["Digit1", 49], "@": ["Digit2", 50], "(": ["Digit9", 57], ")": ["Digit0", 48] };

function keyPayload(key, modifiers) {
  if (NAMED_KEYS[key]) return { key, code: key, windowsVirtualKeyCode: NAMED_KEYS[key], modifiers };
  if (key === " ") return { key, code: "Space", windowsVirtualKeyCode: 32, modifiers, text: key };
  if (key === ".") return { key, code: "Period", windowsVirtualKeyCode: 190, modifiers, text: key };
  if (SHIFTED[key]) return { key, code: SHIFTED[key][0], windowsVirtualKeyCode: SHIFTED[key][1], modifiers: modifiers | SHIFT, text: key };
  const upper = key.toUpperCase();
  const code = /\d/.test(key) ? `Digit${key}` : `Key${upper}`;
  const shift = key !== key.toLowerCase() ? SHIFT : 0;
  const base = { key, code, windowsVirtualKeyCode: upper.charCodeAt(0), modifiers: modifiers | shift };
  return modifiers & CTRL ? base : { ...base, text: key };
}

async function press(client, key, modifiers = 0) {
  const { text, ...base } = keyPayload(key, modifiers);
  await client.call("Input.dispatchKeyEvent", text
    ? { type: "keyDown", text, unmodifiedText: text, ...base }
    : { type: "rawKeyDown", ...base });
  await client.call("Input.dispatchKeyEvent", { type: "keyUp", ...base });
}

// A sequence is characters, with `<Esc>`, `<C-a>` and `<C-S-a>` for the rest.
async function send(client, sequence) {
  for (const token of sequence.match(/<[^>]+>|[^]/gu) || []) {
    const chord = /^<(C-)?(S-)?(.+)>$/.exec(token);
    if (!chord) await press(client, token);
    else if (chord[3] === "Esc") await press(client, "Escape");
    else await press(client, chord[2] ? chord[3].toUpperCase() : chord[3], (chord[1] ? CTRL : 0) | (chord[2] ? SHIFT : 0));
  }
  await shared.sleep(20);
}

function snapshot(client) {
  return client.evaluate(`(() => {
    const view = app.workspace.activeLeaf.view, editor = view.editor, cm = editor.cm;
    const state = cm.cm?.state || {}, vim = state.vim;
    return {
      text: editor.getValue(),
      heads: editor.listSelections().map(({ anchor, head }) => [anchor.line, anchor.ch, head.line, head.ch]),
      mode: !vim ? "off" : vim.insertMode ? (state.overwrite ? "replace" : "insert") : vim.visualMode ? "visual" : "normal",
      view: view.getMode(),
      scroll: Math.round(cm.scrollDOM.scrollTop),
    };
  })()`);
}

// The fixture text, Normal mode, and one cursor (or several) in the open note.
async function reset(client, cursors, { vim = true, body = BODY } = {}) {
  if (vim) await send(client, "<Esc><Esc>");
  const list = Array.isArray(cursors[0]) ? cursors : [cursors];
  await client.evaluate(`(() => {
    const editor = app.workspace.activeLeaf.view.editor;
    const body = ${JSON.stringify(body)};
    if (editor.getValue() !== body) editor.setValue(body);
    editor.cm.scrollDOM.scrollTop = 0;
    editor.setSelections(${JSON.stringify(list.map(([line, ch]) => ({ anchor: { line, ch }, head: { line, ch } })))});
    editor.focus();
    return true;
  })()`);
  await shared.sleep(20);
}

async function setCursor(client, line, ch) {
  await client.evaluate(`(app.workspace.activeLeaf.view.editor.setCursor(${line}, ${ch}), true)`);
}

async function open(client, mode, vim = true) {
  await client.evaluate(`app.vault.setConfig("vimMode", ${vim}); true`);
  const opened = await shared.openNote(client, NOTE, mode);
  assert.equal(opened.ok, true, `could not open the fixture in ${mode}`);
  await shared.waitFor(client, "Boolean(app.workspace.activeLeaf.view.editor.cm.cm?.state?.vim)", (on) => on === vim,
    `Vim ${vim ? "on" : "off"}`, 5_000);
}

async function setPlugin(client, enabled) {
  await client.evaluate(`app.plugins.${enabled ? "enablePlugin" : "disablePlugin"}(${JSON.stringify(PLUGIN)})`);
  await shared.waitFor(client, `Boolean(app.plugins.plugins[${JSON.stringify(PLUGIN)}])`, (on) => on === enabled,
    `${PLUGIN} ${enabled ? "enabled" : "disabled"}`, 15_000);
  await shared.sleep(300);
}

// --- Cases -------------------------------------------------------------------

const atCaret = (row, ch) => [[row, ch, row, ch]];

class Checks {
  constructor(report) {
    this.report = report;
    this.group = "";
  }

  pass(name, ok, detail) {
    this.report.assertions.push({ group: this.group, name, pass: Boolean(ok), detail: ok ? null : detail });
    if (!ok) process.stderr.write(`FAIL ${this.group}: ${name}: ${JSON.stringify(detail).slice(0, 900)}\n`);
  }

  // Compares only the listed fields, so a failure shows what differed.
  state(name, got, want) {
    const differs = Object.keys(want).filter((key) => JSON.stringify(got[key]) !== JSON.stringify(want[key]));
    const short = (value, other) => {
      if (typeof value !== "string" || typeof other !== "string") return value;
      const lines = other.split("\n");
      return value.split("\n").map((line, at) => [at, line]).filter(([at, line]) => line !== lines[at]).slice(0, 4);
    };
    this.pass(name, !differs.length, differs.map((key) => ({ key, got: short(got[key], want[key]), want: short(want[key], got[key]) })));
  }
}

// `I` and `A` land on the words (`own`), or on the stock columns.
async function insertKeys(client, checks, own, rows) {
  for (const row of rows) {
    const { line, start, end } = ROWS[row];
    const stock = { I: line.search(/\S/), A: line.length };
    for (const [key, ch] of [["I", own ? start : stock.I], ["A", own ? end : stock.A]]) {
      await reset(client, [row, Math.min(20, line.length - 1)]);
      await send(client, key);
      checks.state(`${key} on row ${row}`, await snapshot(client), { mode: "insert", heads: atCaret(row, ch), text: BODY });
      await send(client, "Q!<Esc>");
      checks.state(`${key} types on row ${row}`, await snapshot(client), { mode: "normal", heads: atCaret(row, ch + 1), text: edited({ [row]: [[ch, "Q!"]] }) });
    }
  }
}

async function repeats(client, checks) {
  const run = async (name, cursor, sequence, edits) => {
    await reset(client, cursor);
    await send(client, sequence);
    checks.state(name, await snapshot(client), { mode: "normal", text: edited(edits) });
  };
  const ends = (rows, text) => Object.fromEntries(rows.map((row) => [row, [[ROWS[row].end, text]]]));
  const starts = (rows, text) => Object.fromEntries(rows.map((row) => [row, [[ROWS[row].start, text]]]));
  const consecutive = [BEAD, SIGNED, REQ, SHORT, EVENT];
  await run("A then j. on each next row", [BEAD, 30], "A (urgent)<Esc>j.j.j.j.", ends(consecutive, " (urgent)"));
  await run("I then j. on each next row", [BEAD, 30], "Inow <Esc>j.j.j.j.", starts(consecutive, "now "));
  await run("A. on prose appends at its end", [SHORT, 30], "A!<Esc>jjj.", ends([SHORT, PROSE], "!"));
  await run("3A! types three", [BEAD, 30], "3A!<Esc>", ends([BEAD], "!!!"));
  await run("3A! repeats with its count", [BEAD, 30], "3A!<Esc>jj.", ends([BEAD, REQ], "!!!"));
  await run("2. overrides the count", [BEAD, 30], "A!<Esc>jj2.", { [BEAD]: [[ROWS[BEAD].end, "!"]], [REQ]: [[ROWS[REQ].end, "!!"]] });
  await run("one undo restores the note", [BEAD, 30], "A!!<Esc>u", {});
  await run("a macro repeats the edit", [BEAD, 30], "qaA!<Esc>jq2@a", ends([BEAD, SIGNED, REQ], "!"));
  await run("gI goes to column 0", [BEAD, 30], "gIZ<Esc>", { [BEAD]: [[0, "Z"]] });
  await reset(client, [[BEAD, 30], [SHORT, 25]]);
  await send(client, "A!<Esc>");
  checks.state("A with two cursors", await snapshot(client), { text: edited(ends([BEAD, SHORT], "!")) });
}

// Mac Ctrl+A and Ctrl+E in Insert mode.
async function macKeys(client, checks) {
  const moves = async (name, start, sequence, columns, row = BEAD) => {
    await reset(client, [row, 30]);
    await send(client, "i");
    if (typeof start === "number") await setCursor(client, row, start);
    else await send(client, `<Esc>${start}`);
    const landed = [];
    for (const chord of sequence) {
      await send(client, chord);
      const got = await snapshot(client);
      landed.push(got.text === BODY && got.mode === "insert" && got.heads.length === 1 && got.heads[0][0] === row ? got.heads[0][3] : got.heads);
    }
    checks.pass(name, JSON.stringify(landed) === JSON.stringify(columns), { landed, columns });
  };
  const { line, start, end } = ROWS[BEAD];
  const [a, e] = ["<C-a>", "<C-e>"];
  await moves("Ctrl+A three times from mid-text", 30, [a, a, a], [start, 0, 0]);
  await moves("Ctrl+E three times from mid-text", 30, [e, e, e], [end, line.length, line.length]);
  await moves("Ctrl+A right after I", "I", [a], [0]);
  await moves("Ctrl+E right after A", "A", [e], [line.length]);
  await moves("Ctrl+E then Ctrl+A from inside the suffix", end + 12, [e, e, a, a], [end, line.length, start, 0]);
  for (const [name, row] of [["a signed note", SIGNED], ["a requirement", REQ], ["a quoted note", QUOTED]]) {
    const { start, end, line } = ROWS[row];
    await moves(name, start + 3, [a, a, e, e], [start, 0, end, line.length], row);
  }

  // Every column of the bead's own line.
  const wrong = [];
  await reset(client, [BEAD, 30]);
  await send(client, "i");
  for (const [key, words, real] of [["a", start, 0], ["e", end, line.length]]) {
    for (let ch = 0; ch <= line.length; ch += 1) {
      // Landing inside an emoji is not a caret position.
      if (/[\uDC00-\uDFFF]/.test(line[ch] || "")) continue;
      await setCursor(client, BEAD, ch);
      const landed = [];
      for (let presses = 0; presses < 2; presses += 1) {
        await press(client, key, CTRL);
        landed.push(await client.evaluate("app.workspace.activeLeaf.view.editor.getCursor().ch"));
      }
      if (landed[0] !== (ch === words || ch === real ? real : words) || landed[1] !== real) wrong.push({ key, ch, landed });
    }
  }
  checks.pass("two presses reach the real edge from every column", !wrong.length, wrong.slice(0, 8));
  checks.state("Ctrl+A and Ctrl+E never edit", await snapshot(client), { text: BODY, mode: "insert" });
}

// Sequences this plugin must not change: their end states are recorded with
// the plugin on and off, then compared.
function untouched(mac) {
  const list = [
    ["Visual A", [BEAD, 30], "vlAZ<Esc>"],
    ["Visual I", [BEAD, 30], "vlIZ<Esc>"],
    ["Visual block I", [BEAD, 30], "<C-v>jIZ<Esc>"],
    ["Visual line A", [BEAD, 30], "VAZ<Esc>"],
    ["Visual Ctrl+E", [BEAD, 30], mac ? "vl<C-e>" : "vl"],
    ["Visual Ctrl+A", [NUMBER, 3], mac ? "vl<C-a>" : "vl"],
    ["Normal Ctrl+A adds one", [NUMBER, 2], "<C-a>"],
    ["prose I", [PROSE, 10], "IZ<Esc>"],
    ["prose A", [PROSE, 10], "AZ<Esc>"],
    ["a checkbox I", [CHECKBOX, 10], "IZ<Esc>"],
    ["a checkbox A", [CHECKBOX, 10], "AZ<Esc>"],
    ["fenced code A", [FENCED, 10], "AZ<Esc>"],
  ];
  if (!mac) return list;
  return [
    ...list,
    ["Normal Ctrl+E scrolls", [BEAD, 30], "3<C-e>"],
    ["Insert Ctrl+A on prose", [PROSE, 10], "i<C-a>"],
    ["Insert Ctrl+E on prose", [PROSE, 10], "i<C-e>"],
    ["Insert Ctrl+E on a checkbox", [CHECKBOX, 10], "i<C-e>"],
    ["Insert Ctrl+E in fenced code", [FENCED, 10], "i<C-e>"],
    ["Insert Ctrl+Shift+A", [BEAD, 30], "i<C-S-a>"],
    ["Insert Ctrl+Shift+E", [BEAD, 30], "i<C-S-e>"],
    ["Replace Ctrl+E", [BEAD, 30], "R<C-e>"],
  ];
}

async function recordUntouched(client, mac) {
  const seen = {};
  for (const [name, cursor, sequence] of untouched(mac)) {
    await reset(client, cursor);
    await send(client, sequence);
    seen[name] = await snapshot(client);
  }
  return seen;
}

async function recordVimOff(client, mac) {
  const seen = {};
  for (const [name, sequence] of [["typing", "IA"], ...(mac ? [["Ctrl+A", "<C-a>"], ["Ctrl+E", "<C-e>"]] : [])]) {
    await reset(client, [BEAD, 30], { vim: false });
    await send(client, sequence);
    seen[`Vim off ${name}`] = await snapshot(client);
  }
  return seen;
}

// Ctrl+A selects the note and Ctrl+E toggles Reading view on Linux.
async function recordLinuxShortcuts(client) {
  const seen = {};
  await reset(client, [BEAD, 30]);
  await send(client, "i<C-a>");
  seen["Insert Ctrl+A"] = await snapshot(client);
  await reset(client, [BEAD, 30]);
  await send(client, "i<C-e>");
  await shared.sleep(400);
  seen["Insert Ctrl+E"] = { view: await client.evaluate("app.workspace.activeLeaf.view.getMode()") };
  return seen;
}

// With no block ID, stock A would leave Backspace on the date's closing bracket.
async function requirementBackspace(client, checks) {
  const body = BODY.replace(" ^a-req", "");
  await reset(client, [REQ, 30], { body });
  await send(client, "A<Backspace>");
  checks.state("Backspace after A removes only the last letter of the requirement", await snapshot(client), {
    mode: "insert",
    heads: atCaret(REQ, ROWS[REQ].end - 1),
    text: body.replace("versions of t", "versions of "),
  });
}

// After `A` in Live Preview, inspect only the line with the caret.
async function folded(client, checks, outDir) {
  const drawn = (row) => client.evaluate(`(() => {
    const cm = app.workspace.activeLeaf.view.editor.cm;
    const line = Array.from(cm.contentDOM.querySelectorAll(".cm-line")).find((node) => {
      try { return cm.state.doc.lineAt(cm.posAtDOM(node)).number - 1 === ${row}; } catch (_) { return false; }
    });
    if (!line) return null;
    return {
      text: line.innerText,
      reqMark: Boolean(line.querySelector('.bob-date-mark[data-subject="req"]')),
    };
  })()`);
  const raw = ["https://keep.google.com", "[created::", "[created_at::", "agents/2026/"];
  const open = (text) => raw.filter((token) => String(text).includes(token));
  for (const theme of ["light", "dark"]) {
    await shared.setTheme(client, theme);
    for (const [name, row] of [["task", BEAD], ["requirement", REQ]]) {
      await reset(client, [row, 30]);
      await send(client, "A");
      await shared.sleep(350);
      const line = await drawn(row);
      checks.pass(`the ${name} suffix stays folded after A (${theme})`,
        line && !open(line.text).length && (row !== REQ || line.reqMark), line);
      const shot = await shared.capture(client, outDir, `after-A-${name}-${theme}`, 1100, theme, "live");
      checks.report.screenshots.push(shot.path);
    }
  }
  await shared.setTheme(client, "light");
  // The stock landing opens the block ID or a chip, so the check above can fail.
  await setCursor(client, BEAD, ROWS[BEAD].end + 6);
  await shared.sleep(350);
  const line = await drawn(BEAD);
  checks.pass("the check sees an opened link", line && open(line.text).length > 0, line);
}

function compare(checks, off, on) {
  for (const name of Object.keys(off)) checks.state(`${name} matches the plugin off`, on[name], off[name]);
}

async function platformPass(client, checks, { mac, outDir }) {
  const label = mac ? "Mac keymap emulation" : "Linux";
  const seen = {};
  const pass = async (enabled) => {
    checks.group = `${label}, plugin ${enabled ? "on" : "off"}`;
    await open(client, "source");
    await insertKeys(client, checks, enabled, [BEAD, SIGNED, REQ, PROSE]);
    const records = await recordUntouched(client, mac);
    if (!mac) Object.assign(records, await recordLinuxShortcuts(client));
    await open(client, "source", false);
    Object.assign(records, await recordVimOff(client, mac));
    seen[enabled] = records;
  };
  await pass(true);
  checks.group = `${label}, source`;
  await open(client, "source");
  if (mac) await macKeys(client, checks);
  else await repeats(client, checks);
  checks.group = `${label}, Live Preview`;
  await open(client, "live");
  await insertKeys(client, checks, true, [BEAD, SIGNED, REQ, SHORT, EVENT, PROSE, CHECKBOX, FENCED, QUOTED]);
  if (mac) {
    await macKeys(client, checks);
  } else {
    await repeats(client, checks);
    await requirementBackspace(client, checks);
    await folded(client, checks, outDir);
  }

  await setPlugin(client, false);
  await pass(false);
  checks.group = `${label}, unchanged keys`;
  compare(checks, seen.false, seen.true);
  const off = seen.false;
  checks.state("Normal Ctrl+A adds one", off["Normal Ctrl+A adds one"], { text: BODY.replace("version 41", "version 42") });
  if (mac) {
    checks.pass("Normal Ctrl+E scrolls", seen.true["Normal Ctrl+E scrolls"].scroll > 0, seen.true["Normal Ctrl+E scrolls"].scroll);
  } else {
    const [selection] = seen.true["Insert Ctrl+A"].heads;
    checks.pass("Insert Ctrl+A selects the note", selection[0] === 0 && selection[2] === ROWS.length - 1, selection);
    checks.pass("Insert Ctrl+E opens Reading view", seen.true["Insert Ctrl+E"].view === "preview", seen.true["Insert Ctrl+E"]);
  }

  // Off, on, off: each step must leave exactly one set of keys.
  for (const enabled of [true, false]) {
    await setPlugin(client, enabled);
    checks.group = `${label}, plugin turned ${enabled ? "back on" : "off again"}`;
    await open(client, "source");
    await insertKeys(client, checks, enabled, [BEAD, SIGNED]);
  }
  await setPlugin(client, true);
}

async function waitForApp(client) {
  await shared.waitFor(client, "Boolean(window.app?.workspace?.layoutReady)", Boolean, "the workspace", 30_000);
  await shared.trustCommunityPlugins(client);
  await shared.waitFor(client, `Boolean(app.plugins.plugins[${JSON.stringify(PLUGIN)}]?.taskTextVimMappings && app.plugins.plugins["bob-navigation-hotkeys"])`,
    Boolean, "the plugins and their Vim keys", 45_000);
  await client.evaluate(`document.querySelectorAll(".modal-close-button").forEach((button) => button.click()); true`);
  await shared.collapseSidebars(client);
  await shared.setViewport(client, 1100, 900);
  await shared.sleep(800);
}

async function run(args) {
  const executable = findExecutable(args.executable);
  const scratch = scratchLifecycle.createScratch({ prefix: "obsidian-task-text-keys-e2e-" });
  const fixture = makeFixture(scratch.dir);
  const outDir = path.resolve(args.out || path.join(scratch.dir, "shots"));
  const hash = (file) => crypto.createHash("sha256").update(fs.readFileSync(path.join(ROOT, "plugins", PLUGIN, file))).digest("hex");
  const report = {
    startedAt: new Date().toISOString(), executable, macBindings: "Mac keymap emulation on Linux",
    build: { "main.js": hash("main.js"), "manifest.json": hash("manifest.json") },
    assertions: [], screenshots: [], pass: false,
  };
  const checks = new Checks(report);
  const port = await shared.freePort();
  const vault = fs.realpathSync(fixture.vault);
  const child = spawn(executable, [
    "--no-sandbox", `--user-data-dir=${fixture.profile}`, `--remote-debugging-port=${port}`,
    "--remote-allow-origins=http://127.0.0.1/*", vault,
  ], {
    cwd: vault,
    detached: true,
    // Electron's singleton socket needs a short path.
    env: { ...process.env, HOME: fixture.home, XDG_CONFIG_HOME: path.join(fixture.home, ".config"), TMPDIR: "/tmp", BOB_DIR: vault },
    stdio: "ignore",
  });
  let exited = false;
  child.once("exit", () => { exited = true; });
  const timer = setTimeout(() => child.kill("SIGTERM"), OVERALL_TIMEOUT_MS);
  let client = null;
  try {
    client = (await shared.selectTarget(port, vault, () => !exited)).client;
    await client.call("Page.enable");
    await client.call("Runtime.enable");
    await waitForApp(client);
    report.obsidian = await client.evaluate("require('electron').ipcRenderer.sendSync('version')").catch(() => null);
    if (args.platform !== "mac") await platformPass(client, checks, { mac: false, outDir });
    if (args.platform !== "linux") {
      // CodeMirror and Vim read navigator.platform, but Obsidian's own hotkeys
      // read process.platform. Give the Reading view toggle its Mac key, Cmd+E,
      // so Ctrl+E is as free as it is on a Mac.
      writeJson(path.join(vault, ".obsidian", "hotkeys.json"), {
        "markdown:toggle-preview": [{ modifiers: ["Meta"], key: "E" }],
      });
      await client.call("Page.addScriptToEvaluateOnNewDocument", {
        source: 'Object.defineProperty(Navigator.prototype, "platform", { configurable: true, get: () => "MacIntel" });',
      });
      await client.evaluate("window.app = null; true");
      await client.call("Page.reload", { ignoreCache: true });
      await waitForApp(client);
      assert.equal(await client.evaluate("navigator.platform"), "MacIntel");
      await platformPass(client, checks, { mac: true, outDir });
    }
    report.pass = report.assertions.length > 0 && report.assertions.every((item) => item.pass);
  } catch (error) {
    report.error = String((error && error.stack) || error);
    throw error;
  } finally {
    clearTimeout(timer);
    if (client) client.close();
    await stopGroup(child, { marker: fixture.profile });
    report.finishedAt = new Date().toISOString();
    if (args.report) writeJson(path.resolve(args.report), report);
    scratchLifecycle.finishScratch(scratch, { success: report.pass });
  }
  const failed = report.assertions.filter((item) => !item.pass);
  process.stdout.write(`${report.assertions.length - failed.length} of ${report.assertions.length} checks passed (Obsidian ${report.obsidian}, Mac bindings by emulation)\n`);
  if (failed.length) throw new Error(`${failed.length} checks failed`);
}

function selfTest() {
  assert.throws(() => parseArgs(["--report"]), /requires a value/);
  assert.throws(() => parseArgs(["--unknown"]), /Unknown argument/);
  assert.throws(() => parseArgs(["-p", "windows"]), /linux or mac/);
  assert.equal(ROWS.filter((row) => row.words).length, 6);
  for (const { line, start, end } of ROWS) assert.ok(start <= end && end <= line.length && !/[⟦⟧]/.test(line), line);
  assert.equal(edited({}), BODY);
  assert.equal(edited({ [SHORT]: [[ROWS[SHORT].end, "!"]] }), BODY.replace("Short one", "Short one!"));
  assert.deepEqual(keyPayload("A", 0), { key: "A", code: "KeyA", windowsVirtualKeyCode: 65, modifiers: SHIFT, text: "A" });
  assert.deepEqual(keyPayload("a", CTRL), { key: "a", code: "KeyA", windowsVirtualKeyCode: 65, modifiers: CTRL });
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "task-text-keys-self-test-"));
  try {
    const fixture = makeFixture(scratch);
    assert.ok(fixture.ids.includes(PLUGIN) && fixture.ids.includes("bob-ledger-tools"));
    assert.equal(fs.readFileSync(path.join(fixture.vault, NOTE), "utf8"), BODY);
    assert.equal(JSON.parse(fs.readFileSync(path.join(fixture.vault, ".obsidian", "app.json"), "utf8")).vimMode, true);
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
  process.stdout.write("offline self-test complete (not an Obsidian pass)\n");
}

async function main() {
  try {
    const args = parseArgs(process.argv.slice(2));
    if (args.help) process.stdout.write(HELP + "\n");
    else if (args.selfTest) selfTest();
    else await run(args);
  } catch (error) {
    process.stderr.write(String((error && error.stack) || error) + "\n");
    process.exitCode = 1;
  }
}

if (require.main === module) void main();
module.exports = { BODY, ROWS, parseArgs };
