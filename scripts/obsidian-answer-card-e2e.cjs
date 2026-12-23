#!/usr/bin/env node
// The Answer Card in a real Obsidian, over a scratch vault and a real bob
// (docs/question-tasks.md, "The Answer Card"). Real keys go through the
// debugger. `BOB_BIN` names a bob that has `bob questions file`.
//
//   BOB_BIN=/path/to/bob xvfb-run -a node --experimental-websocket \
//     scripts/obsidian-answer-card-e2e.cjs --out /tmp/answer-card-look
"use strict";
const assert = require("node:assert/strict");
const { execFileSync, spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { parseArgs } = require("node:util");
const shared = require("./obsidian-record-card-e2e.cjs");
const { createScratch, finishScratch } = require("./e2e-scratch.cjs");
const { stopGroup } = require("./e2e-process-group.cjs");

const { values: options } = parseArgs({ options: { out: { type: "string" } } });
const CTRL = 2;
const SHIFT = 8;
const ANSWER = "Run the pair command on athena, then paste the code into settings.";
const NOTE = "dev.md";
const DEV = [
  "---", 'type: "[[area]]"', "---", "# Dev", "",
  "- [/] #task How do I pair the gateway with Obsidian? [type:: QUESTION] [created:: 2026-12-19] ^pair",
  `\t- 🅰️ **ANSWER:** *2026-12-21 19:30 · 🤖 athena.k3* — ${ANSWER}`,
  "\t\t- Pairing is per device.",
  "\t\t\t- Even phones.",
  "- [ ] #task Which port does it use? [type:: QUESTION] ^port",
  "- [ ] #task How do phones connect? [type:: QUESTION] ^phones",
  "- [ ] #task What is taken? [type:: QUESTION] ^taken",
  "",
].join("\n");
const topic = (key, label, description, area) =>
  `        ${key}:\n          label: ${label}\n          description: ${description}\n          rules:\n            set:\n              area: "[[${area}]]"\n`;
const ALBUM = `---
parent: "[[root]]"
type: "[[album]]"
title: Questions
emoji: ❓
record:
  noun: question
  label: Question
  dated_notes: true
  fields:
    topic:
      label: Topic
      always_sets: [area]
      values:
${topic("house", "🏠 House", "Questions about the house, its repairs and its bills.", "home")}${topic("gateway", "📎 Gateway", "How devices reach Bob.", "dev")}      required: true
    area:
      label: Area
      values: area
      required: true
    ask:
      label: Ask
      required: true
    answer:
      label: Answer
walk_by: topic
index_facets:
  - answer
---

## Records

> [!records] 0 questions
`;

// bob, unless a word in `mode` asks for a failure.
const SHIM = (bob, mode) => `#!/bin/sh
case "$1 $(cat '${mode}') $*" in
  *" busy-writes "*" --dry-run "*) ;;
  "questions busy"*) echo '{"ok":false,"schema_version":1,"error":{"code":"lock_busy","message":"another bob command holds the vault lock; try again in a moment"}}'; exit 1 ;;
  "questions old"*) echo "error: unrecognized subcommand 'questions'" >&2; exit 2 ;;
esac
exec '${bob}' "$@"
`;

function fixture(dir, bob, { note, notes = {}, config: more = "", hotkeys = {}, plugins }) {
  const vault = path.join(dir, "vault");
  const profile = path.join(dir, "profile");
  const config = path.join(dir, "home/.config/bob/config.yml");
  const shim = path.join(dir, "bob");
  const mode = path.join(dir, "mode");
  fs.writeFileSync(mode, "real");
  fs.writeFileSync(shim, SHIM(bob, mode), { mode: 0o755 });
  fs.mkdirSync(path.dirname(config), { recursive: true });
  fs.writeFileSync(config, `questions:\n  type: QUESTION\n  album: question\ntypes:\n  QUESTION: auto\nstats:\n  bob_path: ${shim}\n${more}`);
  shared.writeNote(vault, "root.md", '---\ntype: "[[root]]"\n---\n');
  shared.writeNote(vault, "home.md", '---\ntype: "[[area]]"\n---\n# Home\n');
  for (const [name, text] of Object.entries({ [NOTE]: note, ...notes })) shared.writeNote(vault, name, text);
  shared.writeNote(vault, "question.md", ALBUM);
  shared.writeNote(vault, "question/what_is_taken.md", "# Somebody else's note\n");
  const json = (file, value) => shared.writeNote(vault, `.obsidian/${file}`, JSON.stringify(value));
  json("app.json", { livePreview: true, showInlineTitle: false });
  for (const id of plugins) {
    fs.mkdirSync(path.join(vault, ".obsidian/plugins", id), { recursive: true });
    for (const file of ["manifest.json", "main.js", "styles.css"]) {
      fs.copyFileSync(path.join(__dirname, "../plugins", id, file), path.join(vault, ".obsidian/plugins", id, file));
    }
  }
  json("community-plugins.json", plugins);
  json("hotkeys.json", hotkeys);
  shared.seedProfile(profile, fs.realpathSync(vault));
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(SASE|AI_AGENT|BOB_)/.test(name)));
  Object.assign(env, {
    HOME: path.join(dir, "home"), XDG_CONFIG_HOME: path.join(dir, "home/.config"), XDG_STATE_HOME: path.join(dir, "state"),
    BOB_DIR: vault, BOB_VAULT_SYNC_LOCK_FILE: path.join(dir, "lock"), TMPDIR: "/tmp", DBUS_SESSION_BUS_ADDRESS: "disabled:",
  });
  const read = (note) => fs.readFileSync(path.join(vault, note), "utf8");
  return { vault, profile, env, read, setMode: (word) => fs.writeFileSync(mode, word) };
}

const CARD = 'document.querySelector(".bob-answer-card")';
// What a person sees, by the names on the card.
const LOOK = `(() => {
  const card = ${CARD};
  if (!card || card.closest(".modal").classList.contains("is-closing")) return null;
  const shown = (el) => Boolean(el && el.getClientRects().length);
  const text = (selector) => { const el = card.querySelector(selector); return shown(el) ? el.textContent : ""; };
  const labels = Array.from(card.querySelectorAll("label")).filter(shown);
  const at = document.activeElement;
  return {
    ready: !card.classList.contains("is-busy"),
    kicker: text(".bob-answer-kicker"), title: text(".bob-answer-title"), author: text(".bob-answer-author"),
    fields: Object.fromEntries(labels.map((label) => [label.textContent, document.getElementById(label.htmlFor).value])),
    details: Array.from(card.querySelectorAll(".bob-answer-detail textarea"), (el) => el.value),
    held: text(".bob-answer-held"), area: text(".bob-answer-area"), update: text(".bob-answer-update"),
    choices: Array.from(card.querySelectorAll(".bob-answer-choice"), (el) => [el.textContent, el.getAttribute("aria-pressed")]),
    topics: Array.from(card.querySelectorAll(".bob-answer-topic")).filter(shown).map((el) =>
      (el.classList.contains("is-selected") ? "> " : "") + (el.querySelector(".bob-answer-topic-name") || el).textContent),
    message: text(".bob-answer-message"),
    focus: at.getAttribute("aria-label") || (at.labels && at.labels[0] ? at.labels[0].textContent : at.querySelector?.(".bob-answer-button-text")?.textContent || at.className),
  };
})()`;

// Every text on the card against what is painted behind it, and anything that
// spills out of the dialog. The link list is Navigation Hotkeys' own.
const AUDIT = `(() => {
  const card = ${CARD};
  const canvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  const rgba = (color) => {
    canvas.clearRect(0, 0, 1, 1);
    canvas.fillStyle = color;
    canvas.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = canvas.getImageData(0, 0, 1, 1).data;
    return [r, g, b, a / 255];
  };
  const over = ([r, g, b, a], [R, G, B]) => [r * a + R * (1 - a), g * a + G * (1 - a), b * a + B * (1 - a), 1];
  const behind = (el) => {
    const layers = [];
    for (let at = el; at; at = at.parentElement) {
      const color = rgba(getComputedStyle(at).backgroundColor);
      layers.unshift(color);
      if (color[3] === 1) break;
    }
    return layers.reduce((under, layer) => over(layer, under), [255, 255, 255, 1]);
  };
  const light = (rgb) => {
    const [r, g, b] = rgb.slice(0, 3).map((value) => { const v = value / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const frame = card.closest(".modal").getBoundingClientRect();
  const problems = [];
  for (const el of card.querySelectorAll("*")) {
    if (!el.getClientRects().length) continue;
    const box = el.getBoundingClientRect();
    if (box.left < frame.left - 1 || box.right > frame.right + 1) problems.push("spills: " + el.className);
    if (el.closest(".bob-answer-band")) continue;
    const own = el.value || Array.from(el.childNodes).some((node) => node.nodeType === 3 && node.data.trim());
    if (!own) continue;
    const under = behind(el);
    const [a, b] = [light(over(rgba(getComputedStyle(el).color), under)), light(under)].sort((x, y) => y - x);
    const ratio = (a + 0.05) / (b + 0.05);
    if (ratio < 4.5) problems.push(el.className + " contrast " + ratio.toFixed(2));
  }
  if (frame.top < 0 || frame.bottom > innerHeight) problems.push("taller than the window");
  return problems;
})()`;

const KEYS = { Enter: 13, Escape: 27, Tab: 9, Backspace: 8, ArrowDown: 40, "[": 219 };
const CODES = { "[": "BracketLeft" };

// Real keys, and the card as a person would wait for it.
function hands(client) {
  const press = async (key, modifiers = 0, autoRepeat = false) => {
    const vk = KEYS[key] || key.toUpperCase().charCodeAt(0);
    const parts = { key, modifiers, code: CODES[key] || (key.length === 1 ? `Key${key.toUpperCase()}` : key), windowsVirtualKeyCode: vk };
    const text = modifiers & CTRL ? undefined : key === "Enter" ? "\r" : key.length === 1 ? key : undefined;
    await client.call("Input.dispatchKeyEvent", { type: text ? "keyDown" : "rawKeyDown", autoRepeat, ...parts, ...(text && { text }) });
    if (!autoRepeat) await client.call("Input.dispatchKeyEvent", { type: "keyUp", ...parts });
  };
  const type = (text) => client.call("Input.insertText", { text });
  const look = (label, test = () => true) =>
    shared.waitFor(client, LOOK, (card) => Boolean(card && card.ready && test(card)), label, 15000);
  const gone = () => shared.waitFor(client, `!${CARD}`, Boolean, "the card is gone", 15000);
  return { press, type, look, gone };
}

async function scenarios(client, { vault, read, setMode }) {
  const { press, type, look } = hands(client);
  const open = async (locator, more = {}) => {
    await client.evaluate(`(() => {
      window.answered = undefined;
      app.plugins.plugins["bob-ledger-tools"].api.answers.open(${JSON.stringify({ locator, ...more })}).then((result) => { window.answered = result; });
    })()`);
    return look(`card for ${locator}`, (card) => card.title && (card.fields.Answer !== undefined || card.message));
  };
  const closed = () => shared.waitFor(client, `${CARD} ? null : window.answered`, Boolean, "the card closed", 15000);
  const file = () => client.evaluate('app.plugins.plugins["bob-ledger-tools"].api.answers.file(window.answered.filing)');
  const shoot = async (name) => {
    const faults = {};
    for (const [scheme, forced] of [["light", false], ["dark", false], ["light", true]]) {
      const label = forced ? "forced" : scheme;
      await shared.setTheme(client, scheme);
      await client.call("Emulation.setEmulatedMedia", { features: [{ name: "forced-colors", value: forced ? "active" : "none" }] });
      const found = await client.evaluate(AUDIT);
      if (found.length) faults[label] = found;
      if (options.out) await shared.capture(client, options.out, `${name}-${label}`, 900, scheme, name);
    }
    await client.call("Emulation.setEmulatedMedia", { features: [] });
    await shared.setTheme(client, "light");
    assert.deepEqual(faults, {}, name);
  };
  const pass = (text) => console.log(`PASS ${text}`);

  // Agent-answered: read, Enter.
  const times = () => [NOTE, "question.md"].map((note) => fs.statSync(path.join(vault, note)).mtimeMs);
  const before = times();
  let card = await open("dev:pair", { openingKeys: ["Control", "Enter"] });
  assert.equal(card.kicker, "QUESTION · dev.md");
  assert.equal(card.title, "How do I pair the gateway with Obsidian?");
  assert.deepEqual(card.fields, { Answer: ANSWER, Topic: "📎 Gateway" });
  assert.equal(card.author, "🤖 athena.k3 · 2026-12-21 19:30");
  assert.equal(card.held, "+ 2 details go into the record's notesPairing is per device.Even phones.");
  assert.equal(card.area, "files under dev");
  assert.equal(card.focus, "answer and close");
  await shoot("answered");
  await press("Enter", CTRL, true);
  await press("Enter", 0, true);
  assert.ok(await client.evaluate(LOOK), "the keys that opened the card do not answer it");
  await press("Enter");
  await closed();
  assert.deepEqual(times(), before, "nothing is written before the caller files");
  let filed = await file();
  assert.equal(filed.action, "filed", JSON.stringify(filed));
  assert.match(read(NOTE), /- \[\/\] #task How do I pair .*\^pair\n\t- 🅰️ .*\[\[question\/how_do_i_pair_the_gateway_with_obsidian\|❓ record\]\]/);
  assert.match(read("question/how_do_i_pair_the_gateway_with_obsidian.md"), /topic: gateway[\s\S]*Answers \[\[dev#\^pair\]\]/);
  pass("an agent's answer closes on one Enter and files one record");

  // Empty: the caret waits in the answer, and what was typed comes back.
  card = await open("dev:port");
  assert.equal(card.focus, "Answer");
  await shoot("empty");
  await press("Enter");
  await look("the prompt", ({ message }) => message === "Write an answer in one line.");
  await type("Port 8080, on the tailnet.");
  await press("q");
  await press("Enter", SHIFT);
  await type("Never on the open internet.");
  await press("[", CTRL);
  assert.equal((await closed()).cancel, true);
  assert.deepEqual(times()[1], fs.statSync(path.join(vault, "question.md")).mtimeMs);
  card = await open("dev:port");
  assert.equal(card.fields.Answer, "Port 8080, on the tailnet.q");
  assert.deepEqual(card.details, ["Never on the open internet."]);
  await client.evaluate(`${CARD}.querySelector("textarea").focus()`);
  await press("Backspace");
  await shoot("typed");
  await press("Enter");
  await closed();
  filed = await file();
  assert.equal(filed.action, "filed", JSON.stringify(filed));
  assert.match(read("question/which_port_does_it_use.md"), /answer: "Port 8080, on the tailnet\."[\s\S]*Never on the open internet\./);
  pass("an empty question takes an answer and a detail, and a cancelled card keeps both");

  // New topic, by keyboard alone.
  await open("dev:phones");
  await type("Over the tailnet.");
  await press("Tab");
  await press("ArrowDown");
  card = await look("the topics", ({ topics }) => topics.length === 2);
  await shoot("topics");
  await type("Phones");
  card = await look("the offer", ({ topics }) => topics.length === 1);
  assert.deepEqual(card.topics, ['> Create "Phones"']);
  await press("Enter");
  card = await look("the sentence", ({ focus }) => focus === "Covers");
  assert.equal(card.area, "new, files under dev");
  await type("Getting Bob to work on a phone.");
  await shoot("new-topic");
  await press("Enter");
  await closed();
  filed = await file();
  assert.equal(filed.action, "filed", JSON.stringify(filed));
  assert.match(read("question.md"), /phones:\n\s+label: Phones\n\s+description: Getting Bob to work on a phone\.\n\s+rules:\n\s+set:\n\s+area: "\[\[dev\]\]"/);
  pass("a new topic is created with its sentence and its area");

  // Taken title.
  card = await open("dev:taken");
  assert.equal(card.fields.Title, "");
  await type("Nothing any more.");
  await press("Enter");
  await look("the title field", ({ focus }) => focus === "Title");
  await shoot("taken-title");
  await type("What is taken?");
  await press("Enter");
  await look("still taken", ({ message }) => message.startsWith("question/what_is_taken.md is another note too."));
  await client.evaluate("document.activeElement.select()");
  await type("What the word taken means");
  await press("Enter");
  await closed();
  filed = await file();
  assert.equal(filed.action, "filed", JSON.stringify(filed));
  assert.equal(read("question/what_is_taken.md"), "# Somebody else's note\n");
  pass("a taken title asks for another one and leaves the other note alone");

  // The record was edited: both texts, and the one in the box stays.
  const record = "question/how_do_i_pair_the_gateway_with_obsidian.md";
  fs.writeFileSync(path.join(vault, record), read(record).replace(/^answer: .*$/m, 'answer: "Use the new pairing screen in settings."'));
  card = await open("dev:pair");
  assert.equal(card.fields.Answer, "Use the new pairing screen in settings.");
  assert.deepEqual(card.choices.map(([, pressed]) => pressed), ["true", "false"]);
  assert.equal(card.update, `Updates its record, ${record}`);
  await shoot("difference");
  await press("Enter");
  await closed();
  filed = await file();
  assert.equal(filed.action, "updated", JSON.stringify(filed));
  assert.match(read(NOTE), /— Use the new pairing screen in settings\./);
  assert.equal(fs.readdirSync(path.join(vault, "question")).filter((name) => name.startsWith("how_do_i_pair")).length, 1);
  pass("a record that disagrees shows both texts and stays the only record");

  // bob fails: on the form, on the check, and on the write.
  setMode("busy");
  card = await open("dev:pair", { title: "How do I pair the gateway with Obsidian?", note: NOTE });
  assert.equal(card.message, "Another bob command holds the vault lock; try again in a moment.");
  assert.equal(card.focus, "try again");
  await shoot("failed");
  setMode("real");
  await press("Enter");
  await look("the form after a retry", ({ message, fields }) => !message && fields.Answer);
  await client.evaluate(`${CARD}.querySelector("textarea").focus()`);
  await type(" Then restart.");
  setMode("busy");
  await press("Enter");
  card = await look("the refusal", ({ message }) => message.startsWith("Another bob command"));
  assert.match(card.fields.Answer, /Then restart\.$/);
  setMode("real");
  await press("Enter");
  await closed();
  setMode("busy");
  const refused = await file();
  assert.deepEqual([refused.ok, refused.code], [false, "lock_busy"]);
  setMode("real");
  card = await open("dev:pair", { error: refused.message });
  assert.equal(card.message, refused.message);
  assert.match(card.fields.Answer, /Then restart\.$/);
  await shoot("refused");
  await press("Escape");
  await closed();
  setMode("old");
  card = await open("dev:pair", { title: "How do I pair the gateway with Obsidian?", note: NOTE });
  assert.match(card.message, /^This bob can't file answers yet\./);
  await press("q");
  assert.equal((await closed()).error.code, "unsupported");
  setMode("real");
  pass("a failing or old bob says why, and no typed text is lost");

  // Links complete in the answer, and Esc closes their list first.
  await open("dev:pair");
  await client.evaluate(`(() => { const el = ${CARD}.querySelector("textarea"); el.focus(); el.select(); })()`);
  await type("See [[ho");
  await shared.waitFor(client, `${CARD}.querySelector(".bob-answer-band")?.innerText || ""`, (text) => /home/i.test(text), "link list", 8000);
  await shoot("links");
  await press("Enter");
  await look("the link", ({ fields }) => /\[\[home/.test(fields.Answer));
  await type(" and [[ho");
  await shared.waitFor(client, `${CARD}.querySelector(".bob-answer-band")?.innerText || ""`, (text) => /home/i.test(text), "link list again", 8000);
  await press("Escape");
  assert.ok(await client.evaluate(LOOK), "the first Esc only closes the list");
  await press("Escape");
  await closed();
  pass("links complete in the answer");
}

// Opens a scratch vault, runs `scenarios` in it, and cleans up.
async function run({ prefix, ready, scenarios, ...vault }) {
  const bob = process.env.BOB_BIN;
  assert.ok(bob && path.isAbsolute(bob), "set BOB_BIN to a bob with `bob questions file`");
  execFileSync(bob, ["questions", "file", "--help"], { stdio: "ignore" });
  const scratch = createScratch({ prefix });
  const files = fixture(scratch.dir, bob, vault);
  let child;
  let client;
  let success = false;
  const errors = [];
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
    await stage("enable plugins", 60000, async () => {
      for (const domain of ["Page", "Runtime"]) await client.call(`${domain}.enable`);
      await client.call("Emulation.setFocusEmulationEnabled", { enabled: true });
      await shared.trustCommunityPlugins(client);
      await shared.waitFor(client, `Boolean(${ready})`, Boolean, "plugin activation", 20000);
      await client.evaluate("new Promise((resolve) => app.workspace.onLayoutReady(() => resolve(true)))");
      await shared.setViewport(client, 900);
      await shared.collapseSidebars(client);
      await shared.setTheme(client, "light");
      // Trusting plugins leaves Settings open, in a window that would get the card.
      await client.evaluate("app.setting.close()");
      await shared.waitFor(client, "activeWindow === window", Boolean, "the main window", 8000);
      await client.evaluate(`app.workspace.openLinkText(${JSON.stringify(NOTE)}, "")`);
    });
    await stage("the scenarios", 180000, () => scenarios(client, files));
    assert.deepEqual(errors, []);
    console.log("PASS no renderer exceptions");
    success = true;
  } catch (error) {
    if (client && options.out) await shared.capture(client, options.out, "failure", 900, "light", "failure").catch(() => {});
    if (client) console.error("card:", JSON.stringify(await client.evaluate(LOOK).catch(() => null)), errors);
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

const ANSWERS_READY = 'app.plugins.plugins["bob-ledger-tools"]?.api?.answers && app.plugins.plugins["bob-navigation-hotkeys"]?.api?.proseField';

function main(suite) {
  run(suite).catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}

if (require.main === module) {
  main({
    prefix: "bob-answer-card-e2e-", note: DEV, plugins: ["bob-ledger-tools", "bob-navigation-hotkeys"],
    ready: ANSWERS_READY, scenarios,
  });
}
module.exports = { ANSWERS_READY, CTRL, NOTE, hands, main, options, shared };
