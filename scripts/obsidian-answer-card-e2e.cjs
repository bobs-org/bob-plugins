#!/usr/bin/env node
// The Answer Card in a real Obsidian, over a scratch vault and a real bob
// (docs/question-tasks.md, "The Answer Card"). Real keys go through the
// debugger. `BOB_BIN` names a bob with `bob questions decline`.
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

const { values: options } = parseArgs({
  options: {
    out: { type: "string" }, part: { type: "string" }, plugins: { type: "string" }, notes: { type: "string" }, rounds: { type: "string" },
    only: { type: "string" },
  },
});
const CTRL = 2;
const SHIFT = 8;
const ANSWER = "Run the pair command on athena, then paste the code into settings.";
const NOTE = "dev.md";
const area = (title) => `---\ntype: "[[area]]"\nparent: "[[root]]"\n---\n# ${title}\n`;
const DEV = [
  "---", 'type: "[[area]]"', 'parent: "[[root]]"', "---", "# Dev", "",
  "- [/] #task How do I pair the gateway with Obsidian? [type:: QUESTION] [created:: 2026-12-19] ^pair",
  `\t- 🅰️ **ANSWER:** *2026-12-21 19:30 · 🤖 athena.k3* — ${ANSWER}`,
  "\t\t- Pairing is per device.",
  "\t\t\t- Even phones.",
  "- [ ] #task Which port does it use? [type:: QUESTION] ^port",
  "- [ ] #task How do phones connect? [type:: QUESTION] ^phones",
  "- [ ] #task What is taken? [type:: QUESTION] ^taken",
  "- [/] #task How long does a token last? [type:: QUESTION] ^token",
  "\t- 🅰️ **ANSWER:** *2026-12-21 19:30 · 🤖 athena.k3* — A day.",
  "\t\t- Then it renews:",
  "\t\t  see [[bob]] for how.",
  "",
  "\t\t```sh",
  "\t\tbob pair",
  "",
  "\t\t```",
  "- [/] #task Does it need a restart? [type:: QUESTION] ^restart",
  "\t- 🅰️ **ANSWER:** *2026-12-21 19:30* — No. · ❓ no record",
  "- [ ] #task Is it still used? [type:: QUESTION] ^used",
  "\t- 🅰️ **ANSWER:** *2026-12-30 14:05* · ❓ no record",
  "- [ ] #task Who can pair? [type:: QUESTION]",
  "\t- 🅰️ **ANSWER:** *2026-12-21 19:30* — Bryan.",
  "",
].join("\n");
const NOTES = {
  "bob.md": '---\ntype: "[[project]]"\nparent: "[[dev]]"\n---\n# Bob\n',
  "garden_plan.md": '---\ntype: "[[project]]"\nparent: "[[home]]"\n---\n# Garden\n',
  "inbox.md": area("Inbox"),
  "mac_inbox.md": `${area("Mac inbox").replace("[[root]]", "[[inbox]]")}
- [ ] #task When was the boiler serviced? [type:: QUESTION] ^boiler
\t- 🅰️ **ANSWER:** *2026-12-21 19:30 · 🤖 athena.k3* — In October 2025.
`,
};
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
    root:
      label: Root
      description: The area or root project this question belongs to.
      values: root
      required: true
    ask:
      label: Ask
      required: true
    answer:
      label: Answer
index_facets:
  - answer
---

## Records

> [!records] 0 questions
`;

// What a bob that files by topic says about a question with an answer.
const TOPIC_FORM = JSON.stringify({
  ok: true, schema_version: 1, dry_run: true, question: { locator: "dev.md#^pair", note: NOTE, title: "How do I pair?", answer: null },
  form: { ready: true, missing: [], answer: null, difference: null, topic: null, topics: [], new_topic: { allowed: true }, record: {}, files: [] },
});

// bob, unless a word in `mode` asks for a failure or an older one.
const SHIM = (bob, mode) => `#!/bin/sh
case "$1 $(cat '${mode}') $*" in
  *" busy-writes "*" --dry-run "*) ;;
  "questions busy"*) echo '{"ok":false,"schema_version":1,"error":{"code":"lock_busy","message":"another bob command holds the vault lock; try again in a moment"}}'; exit 1 ;;
  "questions slow"*) sleep 1.5 ;;
  "questions late "*" --dry-run "* | "questions cut "*" --dry-run "*) ;;
  "questions late "*) '${bob}' "$@"; code=$?; sleep 1; exit $code ;;
  "questions cut "*) '${bob}' "$@" >/dev/null; echo '{"ok":false,"schema_version":1,"error":{"code":"io_error","message":"bob stopped"}}'; exit 1 ;;
  "questions no-decline"*) case "$*" in
    "questions decline"*) echo "error: unrecognized subcommand 'decline'" >&2; exit 2 ;;
  esac ;;
  "questions old"*) echo "error: unrecognized subcommand 'questions'" >&2; exit 2 ;;
  "questions topics"*) echo '${TOPIC_FORM}'; exit 0 ;;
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
  shared.writeNote(vault, "home.md", area("Home"));
  for (const [name, text] of Object.entries({ [NOTE]: note, ...notes })) shared.writeNote(vault, name, text);
  shared.writeNote(vault, "question.md", ALBUM);
  shared.writeNote(vault, "question/what_is_taken.md", "# Somebody else's note\n");
  const json = (file, value) => shared.writeNote(vault, `.obsidian/${file}`, JSON.stringify(value));
  json("app.json", { livePreview: true, showInlineTitle: false });
  for (const id of plugins) {
    fs.mkdirSync(path.join(vault, ".obsidian/plugins", id), { recursive: true });
    for (const file of ["manifest.json", "main.js", "styles.css"]) {
      fs.copyFileSync(path.join(options.plugins || path.join(__dirname, "../plugins"), id, file), path.join(vault, ".obsidian/plugins", id, file));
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
    held: text(".bob-answer-held"), source: text(".bob-answer-source"), problem: text(".bob-answer-problem"), update: text(".bob-answer-update"),
    choices: Array.from(card.querySelectorAll(".bob-answer-choice"), (el) => [el.textContent, el.getAttribute("aria-pressed")]),
    roots: Array.from(card.querySelectorAll(".bob-answer-root")).filter(shown).map((el) =>
      (el.classList.contains("is-selected") ? "> " : "") + (Array.from(el.children, (part) => part.textContent).join(" | ") || el.textContent)),
    message: text(".bob-answer-message"),
    buttons: Array.from(card.querySelectorAll(".bob-answer-button-text")).filter(shown).map((el) => el.textContent),
    rootHint: card.querySelector('[role="combobox"]')?.placeholder,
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
  // The boxes end where the answer's does, unless something stands beside them.
  const right = (el) => el.getBoundingClientRect().right;
  const answer = card.querySelector("textarea");
  for (const el of card.querySelectorAll(".bob-answer-cell.is-wide input, .bob-answer-roots")) {
    if (el.getClientRects().length && Math.abs(right(el) - right(answer)) > 1) problems.push("ends early: " + el.className);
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

const API = 'app.plugins.plugins["bob-ledger-tools"].api.answers';

async function scenarios(client, files) {
  const { vault, read, setMode } = files;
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
  assert.deepEqual(card.fields, { Answer: ANSWER, Root: "Dev" });
  assert.equal(card.author, "🤖 athena.k3 · 2026-12-21 19:30");
  assert.equal(card.held, "+ 2 details go into the record's notesPairing is per device.Even phones.");
  assert.equal(card.source, "from the task");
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
  assert.match(read("question/how_do_i_pair_the_gateway_with_obsidian.md"), /root: "\[\[dev\]\]"[\s\S]*Answers \[\[dev#\^pair\]\]/);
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

  // Another root, by keyboard alone.
  await open("dev:phones");
  await type("Over the tailnet.");
  await press("Tab");
  await press("ArrowDown");
  card = await look("the roots", ({ roots }) => roots.length > 1);
  assert.deepEqual(card.roots, ["> Dev", "Bob | Dev", "Home", "Garden | Home · garden_plan"]);
  await shoot("roots");
  await type("Phones");
  await look("no such root", ({ roots }) => roots[0] === "No open area or root project has this name.");
  await shoot("no-such-root");
  await client.evaluate("document.activeElement.select()");
  await type("bob");
  await look("the match", ({ roots }) => roots.length === 1 && roots[0] === "> Bob | Dev");
  await press("Enter");
  card = await look("the pick", ({ fields, roots }) => fields.Root === "Bob" && !roots.length);
  assert.equal(card.source, "");
  await shoot("changed-root");
  await press("Enter");
  await closed();
  filed = await file();
  assert.equal(filed.action, "filed", JSON.stringify(filed));
  assert.match(read("question/how_do_phones_connect.md"), /root: "\[\[bob\]\]"/);
  assert.equal(read("question.md").match(/^    root:$/gm).length, 1, "the album's fields are as they were");
  pass("another root is picked by keyboard and stored");

  // In an inbox no root can be used: the card says why and waits there.
  card = await open("mac_inbox:boiler");
  assert.deepEqual(card.fields, { Answer: "In October 2025.", Root: "" });
  assert.equal(card.focus, "Root");
  assert.equal(card.problem, "mac_inbox is an inbox note — pick an area or a root project.");
  assert.deepEqual(card.roots, ["Dev", "Bob | Dev", "Home", "Garden | Home · garden_plan"]);
  await shoot("inbox");
  await press("Enter");
  await look("the prompt", ({ message }) => message === "Pick the area or project this question belongs to.");
  await shoot("inbox-prompt");
  await type("home");
  await press("Enter");
  await look("the pick", ({ fields, problem }) => fields.Root === "Home" && !problem);
  await press("Enter");
  await closed();
  filed = await file();
  assert.equal(filed.action, "filed", JSON.stringify(filed));
  assert.match(read("question/when_was_the_boiler_serviced.md"), /root: "\[\[home\]\]"/);
  pass("an inbox question says why it has no root and takes one");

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
  assert.deepEqual([card.fields.Root, card.source], ["Dev", "from the record"]);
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
  for (const mode of ["old", "topics"]) {
    const note = read(NOTE);
    setMode(mode);
    card = await open("dev:pair", { title: "How do I pair the gateway with Obsidian?", note: NOTE });
    assert.equal(card.message, "This bob is too old to file answers. Update bob, then close the question again.", mode);
    if (mode === "topics") await shoot("old-bob");
    await press("q");
    assert.equal((await closed()).error.code, "unsupported", mode);
    assert.equal(read(NOTE), note, `${mode}: the task stays open`);
  }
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

  await v3(client, files, { open, closed, shoot, pass });
}

// What a caller of v3 gets: the answer from the note at once, the choice to
// close without a record, and the change to the note to make itself.
async function v3(client, { env, read, setMode }, { open, closed, shoot, pass }) {
  const { press, type, look } = hands(client);
  const lineOf = (id) => read(NOTE).split("\n").findIndex((row) => row.includes(id)) + 1;
  const seen = (id, more = {}) => ({ note: NOTE, text: read(NOTE), line: lineOf(id), decline: true, ...more });
  const finish = (options = {}) => client.evaluate(`${API}.finish(window.answered.filing, ${JSON.stringify(options)})`);
  const applied = (edit) => {
    const rows = read(NOTE).split("\n");
    assert.deepEqual(rows.slice(edit.line - 1, edit.line - 1 + edit.before.length), edit.before);
    rows.splice(edit.line - 1, edit.before.length, ...edit.after);
    return rows.join("\n");
  };
  // From the call to the next frame that is on screen, with bob held back.
  const paint = (id) => client.evaluate(`(async () => {
    const frame = () => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve)));
    await frame();
    const asked = ${JSON.stringify({ locator: `dev:${id}`, title: "How do I pair?", ...seen(`^${id}`) })};
    const from = performance.now();
    ${API}.open(asked).then((result) => { window.answered = result; });
    const answer = ${CARD}.querySelector("textarea");
    await frame();
    return { ms: performance.now() - from, text: answer.value, shown: answer.getClientRects().length > 0 };
  })()`);

  setMode("slow");
  const times = [];
  for (let round = 0; round < 10; round += 1) {
    const { ms, text, shown } = await paint("token");
    assert.deepEqual([text, shown], ["A day.", true]);
    times.push(ms);
    if (round === 9) {
      const card = await client.evaluate(LOOK);
      assert.deepEqual([card.ready, card.focus, card.rootHint], [false, "answer and close", "Looking it up…"]);
      assert.deepEqual(card.buttons, ["keep open", "close, no record", "answer and close"]);
      await shoot("early");
    }
    await press("Escape");
    await closed();
  }
  const [first] = times;
  times.sort((a, b) => a - b);
  const [p50, worst] = [times[5], times[9]];
  console.log(`answer on screen: p50 ${p50.toFixed(0)} ms, slowest ${worst.toFixed(0)} ms, first ${first.toFixed(0)} ms of ${times.length}`);
  assert.ok(p50 <= 50, `the answer took ${p50} ms`);
  setMode("real");
  // The note's reader and bob agree, or the card would call this a change.
  let card = await open("dev:token", seen("^token"));
  assert.equal(card.message, "");
  assert.match(card.held, /^\+ 2 details/);
  assert.equal(card.fields.Root, "Dev");
  await shoot("choices");
  await shared.setViewport(client, 480);
  await shoot("choices-480");
  await shared.setViewport(client, 900);
  pass("the answer is on screen before bob replies");

  // Ctrl+D: bob plans, nobody writes, and a card that is cancelled keeps it so.
  const note = read(NOTE);
  await press("d", CTRL, true);
  assert.ok(await client.evaluate(LOOK), "a held key declines nothing");
  await press("d", CTRL);
  await closed();
  let done = await finish();
  assert.deepEqual([done.ok, done.action], [true, "declined"], JSON.stringify(done));
  assert.equal(read(NOTE), note, "the caller makes the change");
  assert.match(applied(done.noteEdit), /How long does a token last\?.*\n\t- 🅰️ .* — A day\. · ❓ no record\n\t\t- Then it renews:/);
  assert.deepEqual((await finish({ fresh: true })).noteEdit, done.noteEdit);
  // Before the form is there, with an answer typed over the old one.
  setMode("slow");
  await client.evaluate(`void ${API}.open(${JSON.stringify({ locator: "dev:token", ...seen("^token") })}).then((result) => { window.answered = result; })`);
  await client.evaluate(`(() => { const el = ${CARD}.querySelector("textarea"); el.focus(); el.select(); })()`);
  await type("Two days.");
  await press("d", CTRL);
  await closed();
  setMode("real");
  done = await finish();
  assert.match(done.noteEdit.after[1], /— Two days\. · ❓ no record$/);
  await client.evaluate(`${API}.applied(window.answered.filing)`);
  pass("Ctrl+D plans a close without a record and writes nothing");

  // Neither answer nor record.
  card = await open("dev:used", seen("^used"));
  assert.deepEqual([card.fields.Answer, card.focus], ["", "Answer"]);
  await press("d", CTRL);
  await closed();
  assert.equal((await finish()).action, "unchanged", "it says so already");
  const state = (id) => client.evaluate(`${API}.question(${JSON.stringify({ path: NOTE, text: read(NOTE), line: lineOf(id) })})`);
  assert.equal((await state("^used")).declined, true);
  assert.equal((await state("^restart")).declined, true);
  assert.deepEqual([(await state("^pair")).filed, (await state("^pair")).declined], [true, false]);

  // A question with a record has no such choice.
  card = await open("dev:phones", seen("^phones"));
  assert.deepEqual(card.buttons, ["keep open", "answer and close"]);
  await press("d", CTRL);
  await look("why not", ({ message }) => message.startsWith("This question already has a record, question/how_do_phones_connect.md."));
  await press("Escape");
  await closed();

  // A bob that cannot decline.
  setMode("no-decline");
  await open("dev:token", seen("^token"));
  await press("d", CTRL);
  await look("the refusal", ({ message }) => /Update bob, or press Enter to file the answer\.$/.test(message));
  await shoot("no-decline");
  await press("Escape");
  await closed();
  setMode("real");
  assert.equal(read(NOTE), note);
  pass("a question with a record, or a bob without the command, says why");

  // The answer changes between the note and bob: Ctrl+D shows it first.
  await client.evaluate(`void ${API}.open(${JSON.stringify({ locator: "dev:token", ...seen("^token", { text: note.replace("A day.", "An hour.") }) })}).then((result) => { window.answered = result; })`);
  await press("d", CTRL);
  card = await look("the newer answer", ({ fields, message }) => fields.Answer === "A day." && message.startsWith("The answer on the task just changed."));
  await press("Escape");
  await closed();
  pass("an answer the card has not shown is never accepted");

  // Filing that leaves the note, for a question that needs a block ID first.
  const list = JSON.parse(execFileSync(process.env.BOB_BIN, ["questions", "list", "-f", "json"], { encoding: "utf8", env }));
  const { locator } = list.questions.find(({ title }) => title === "Who can pair?");
  await open(locator, seen("Who can pair?", { leaveNote: true }));
  await press("Enter");
  await closed();
  const idEdit = await client.evaluate("window.answered.filing.idEdit");
  assert.match(idEdit.after[0], / \^\S+$/);
  await client.evaluate(`(async () => {
    const file = app.vault.getAbstractFileByPath(${JSON.stringify(NOTE)});
    await app.vault.modify(file, ${JSON.stringify(applied(idEdit))});
  })()`);
  await new Promise((resolve) => setTimeout(resolve, 300));
  const saved = read(NOTE);
  done = await finish();
  assert.equal(done.action, "filed", JSON.stringify(done));
  assert.equal(read(NOTE), saved, "bob leaves the note alone");
  assert.match(read("question/who_can_pair.md"), /Answers \[\[dev#\^/);
  assert.match(applied(done.noteEdit), /Who can pair\?.*\n\t- 🅰️ .*\[\[question\/who_can_pair\|❓ record\]\]/);
  pass("a filing that leaves the note writes the record and returns the change");

  // The mark, in both views and with forced colors.
  for (const [mode, source] of [["source", false], ["preview", false]]) {
    await client.evaluate(`(async () => {
      const { leaf } = app.workspace.activeLeaf.view;
      await leaf.setViewState({ type: "markdown", state: { file: ${JSON.stringify(NOTE)}, mode: ${JSON.stringify(mode)}, source: ${source} } });
    })()`);
    const marks = `Array.from(app.workspace.activeLeaf.view.contentEl.querySelectorAll(".bob-answer-no-record")).filter((el) => el.getClientRects().length).map((el) => {
      const probe = el.parentElement.appendChild(document.createElement("i"));
      probe.style.color = "var(--text-muted)";
      const muted = getComputedStyle(probe).color;
      probe.remove();
      return [el.textContent, getComputedStyle(el).color === muted];
    })`;
    await shared.waitFor(client, marks, (found) => found.length === 2, `two marks in ${mode}`, 10000);
    assert.deepEqual(await client.evaluate(marks), [["❓ no record", true], ["❓ no record", true]], mode);
    const pills = `Array.from(app.workspace.activeLeaf.view.contentEl.querySelectorAll(".bob-answered-pill")).filter((el) => el.getClientRects().length).map((el) => el.getAttribute("aria-label"))`;
    const labels = await shared.waitFor(client, pills, (found) => found.length > 0, `pills in ${mode}`, 10000) && await client.evaluate(pills);
    assert.ok(labels.includes("Answered. Ready to close.\nNo. · ❓ no record"), JSON.stringify(labels));
    assert.ok(!labels.some((label) => /ready to close\.\n\W*(?:❓ )?no record$/i.test(label)), "no pill without an answer");
    if (options.out) {
      for (const [scheme, forced] of [["light", false], ["dark", false], ["light", true]]) {
        await shared.setTheme(client, scheme);
        await client.call("Emulation.setEmulatedMedia", { features: [{ name: "forced-colors", value: forced ? "active" : "none" }] });
        await shared.capture(client, options.out, `mark-${mode}-${forced ? "forced" : scheme}`, 900, scheme, "mark");
      }
      await client.call("Emulation.setEmulatedMedia", { features: [] });
      await shared.setTheme(client, "light");
    }
  }
  pass("the no-record mark is quiet in Live Preview and Reading view");
}

// Opens a scratch vault, runs `scenarios` in it, and cleans up.
// `needs` is the `bob questions` command they can't do without, and `minutes`
// how long they may take.
async function run({ prefix, ready, scenarios, needs = "decline", minutes = 3, ...vault }) {
  const bob = process.env.BOB_BIN;
  assert.ok(bob && path.isAbsolute(bob), `set BOB_BIN to a bob with \`bob questions ${needs}\``);
  execFileSync(bob, ["questions", needs, "--help"], { stdio: "ignore" });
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
    await stage("the scenarios", minutes * 60000, () => scenarios(client, files));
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
    prefix: "bob-answer-card-e2e-", note: DEV, notes: NOTES, plugins: ["bob-ledger-tools", "bob-navigation-hotkeys"],
    ready: ANSWERS_READY, scenarios,
  });
}
module.exports = { ANSWERS_READY, CTRL, NOTE, hands, main, options, shared };
