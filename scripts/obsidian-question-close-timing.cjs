#!/usr/bin/env node
// How long closing a question takes in a real Obsidian, over a scratch vault of
// `--notes` notes and a real bob (docs/develop/validation.md, "Question close
// timing"). Run it once for each build, with that build's plugins:
//
//   BOB_BIN=/path/to/bob xvfb-run -a node --experimental-websocket \
//     scripts/obsidian-question-close-timing.cjs --plugins /old/checkout/plugins
//
// Every time comes from the page's own clock: from just before the key press is
// sent to the frame that shows the change.
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { ANSWERS_READY, CTRL, hands, main, options, shared } = require("./obsidian-answer-card-e2e.cjs");

const NOTES = Number(options.notes || 10000);
const ROUNDS = Number(options.rounds || 8);
const TOOK_ROUNDS = Math.min(ROUNDS, 8);
const LAB = "dev.md";
const now = new Date();
const [year, month, day] = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((part) => String(part).padStart(2, "0"));
const TODAY = `${year}/${year}${month}${day}.md`;
const READ_MS = 600;
const ONLY = options.only ? options.only.split(",") : null;

const WAYS = [
  { id: "enter-now", name: "Enter at once", key: "Enter" },
  { id: "enter-read", name: "Enter after reading", key: "Enter", read: true },
  { id: "drop-now", name: "Ctrl+D at once", key: "d" },
  { id: "drop-read", name: "Ctrl+D after reading", key: "d", read: true },
  { id: "enter-took", name: "Enter, then Took", key: "Enter", took: true },
  { id: "drop-took", name: "Ctrl+D, then Took", key: "d", took: true },
];
const rounds = (way) => Array.from({ length: way.took ? TOOK_ROUNDS : ROUNDS }, (_, index) => `${way.id}-${index}`);
const question = (id) =>
  `- [/] #task What is ${id}? [type:: QUESTION] [created:: 2026-12-19] ^${id}\n\t- 🅰️ **ANSWER:** *2026-12-21 19:30 · 🤖 athena.k3* — It is ${id}.`;

// Notes of about the size and shape of a real vault's.
function filler(count) {
  const notes = {};
  for (let index = 0; index < count; index += 1) {
    const rows = ["---", 'type: "[[ref]]"', 'parent: "[[dev]]"', `created: 2026-0${1 + index % 9}-12`, "---", `# Note ${index}`, ""];
    for (let row = 0; row < 12; row += 1) rows.push(`A line of note ${index} that links to [[note_${(index * 7 + row) % count}]] and says a little more.`);
    if (index % 5 === 0) for (let row = 0; row < 4; row += 1) rows.push(`- [x] #task Step ${row} of ${index} [created:: 2026-10-01] [completion:: 2026-10-02] ^s${index}-${row}`);
    notes[`filler/${index % 40}/note_${index}.md`] = `${rows.join("\n")}\n`;
  }
  return notes;
}

const CLOCK = `(() => {
  const clock = window.closeClock = { marks: {}, bob: [] };
  const ledger = app.plugins.plugins["bob-ledger-tools"];
  const run = ledger.answerCardRun;
  ledger.answerCardRun = async function (...args) {
    const from = performance.now();
    try { return await run.apply(this, args); } finally { clock.bob.push([from, performance.now()]); }
  };
  const visible = (el) => Boolean(el && el.getClientRects().length);
  const tick = () => {
    const seen = {
      answer: visible(document.querySelector(".bob-answer-card textarea")) && Boolean(document.querySelector(".bob-answer-card textarea").value),
      took: document.querySelectorAll(".bob-took-keycap").length > 0,
      done: Boolean(clock.id) && app.workspace.activeEditor.editor.getValue().split("\\n").some((row) => row.startsWith("- [x]") && row.endsWith("^" + clock.id)),
    };
    // The frame that shows it is on screen once this callback runs.
    for (const [name, is] of Object.entries(seen)) if (is && clock.marks[name] === undefined) clock.marks[name] = null;
    setTimeout(() => { for (const name of Object.keys(clock.marks)) clock.marks[name] ??= performance.now(); });
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
})()`;

const rank = (times, share) => times.slice().sort((a, b) => a - b)[Math.max(0, Math.ceil(times.length * share) - 1)];
const spread = (times) => (times.length ? `${rank(times, 0.5).toFixed(0)} / ${rank(times, 0.95).toFixed(0)}` : "–");

// How much of `from`–`to` the spans cover. Two runs of bob can overlap.
function covered(spans, from, to) {
  let sum = 0;
  let at = from;
  for (const [start, end] of spans.slice().sort((a, b) => a[0] - b[0])) {
    sum += Math.max(0, Math.min(end, to) - Math.max(start, at));
    at = Math.max(at, Math.min(end, to));
  }
  return sum;
}

async function scenarios(client, { vault }) {
  const hand = hands(client);
  // Presses a key, and says when.
  const press = async (key, modifiers = 0) => {
    const at = await client.evaluate("performance.now()");
    await hand.press(key, modifiers);
    return at;
  };
  // Waits in the page, so that the next key is not held up by asking.
  const mark = async (name) => {
    const at = await client.evaluate(`new Promise((resolve) => {
      const until = performance.now() + 20000;
      const look = () => {
        const at = window.closeClock.marks[${JSON.stringify(name)}];
        if (at || performance.now() > until) resolve(at || null);
        else setTimeout(look, 2);
      };
      look();
    })`);
    if (!at) throw new Error(`never on screen: ${name}`);
    return at;
  };
  // The panes beside the notes are closed in a vault that is written in. An open
  // Backlinks pane searches every note after each close.
  await client.evaluate("for (const type of ['backlink', 'outgoing-link', 'search']) app.workspace.detachLeavesOfType(type)");
  await shared.waitFor(client, "Object.keys(app.metadataCache.fileCache).length", (count) => count >= NOTES, "the vault is indexed", 120000);
  console.log(`indexed ${NOTES} notes after ${process.uptime().toFixed(0)} s`);
  await client.evaluate(CLOCK);
  const drops = Boolean(await client.evaluate('app.plugins.plugins["bob-ledger-tools"].api.answers.version >= 3'));
  const results = [];
  for (const way of WAYS) {
    if ((way.key === "d" && !drops) || (ONLY && !ONLY.includes(way.id))) continue;
    const times = { answer: [], took: [], last: [], bob: [], rest: [], all: [] };
    for (const id of rounds(way)) {
      await client.evaluate(`(() => {
        const { editor } = app.workspace.activeEditor;
        editor.setCursor({ line: editor.getValue().split("\\n").findIndex((row) => row.endsWith("^${id}")), ch: 8 });
        editor.focus();
        Object.assign(window.closeClock, { id: ${JSON.stringify(id)}, marks: {}, bob: [] });
      })()`);
      const from = await press("Enter", CTRL);
      const answer = await mark("answer");
      // An older card takes no key before bob's form is there.
      if (!drops || way.read) await shared.waitFor(client, '!document.querySelector(".bob-answer-card.is-busy")', Boolean, "the form", 20000);
      if (way.read) await new Promise((resolve) => setTimeout(resolve, READ_MS));
      let last = await press(way.key, way.key === "d" ? CTRL : 0);
      if (way.took) {
        times.took.push(await mark("took") - last);
        last = await press("0");
      }
      const done = await mark("done");
      times.answer.push(answer - from);
      times.last.push(done - last);
      const bob = covered(await client.evaluate("window.closeClock.bob"), last, done);
      times.bob.push(bob);
      times.rest.push(done - last - bob);
      times.all.push(done - from);
      await shared.waitFor(client, '!app.plugins.plugins["task-status-cycler"].ctrlEnterGestureBusy', Boolean, "the gesture is over", 20000);
    }
    results.push([way, times]);
  }
  const files = fs.readdirSync(path.join(vault, "question")).length;
  console.log(`${NOTES} notes, ${files} records, load ${require("node:os").loadavg()[0].toFixed(0)}; p50 / p95 in ms`);
  console.log("| Close | Runs | Answer on screen | Took choices | Last key to Done | of it bob | of it Obsidian | Gesture to Done |");
  console.log("| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |");
  for (const [way, times] of results) {
    // A pause to read or to choose is the reader's, not the close's.
    const all = way.read || way.took ? "–" : spread(times.all);
    console.log(`| ${way.name} | ${times.all.length} | ${spread(times.answer)} | ${spread(times.took)} | ${spread(times.last)} | ${spread(times.bob)} | ${spread(times.rest)} | ${all} |`);
  }
}

main({
  prefix: "bob-question-close-timing-",
  note: ["---", 'type: "[[area]]"', 'parent: "[[root]]"', "---", "# Dev", "", ...WAYS.flatMap(rounds).map(question), ""].join("\n"),
  notes: {
    ...filler(NOTES),
    [TODAY]: ["# Today", "", "## Pomodoros", "", "- [ ] () — QUESTION", ...WAYS.filter(({ took }) => took).flatMap(rounds).map((id) => `\t- [[dev#^${id}]]`), ""].join("\n"),
  },
  hotkeys: { "task-status-cycler:toggle-task-open-done": [{ modifiers: ["Ctrl"], key: "Enter" }] },
  plugins: ["bob-ledger-tools", "bob-navigation-hotkeys", "task-status-cycler"],
  ready: `${ANSWERS_READY} && app.plugins.plugins["task-status-cycler"]?.api`,
  needs: "file",
  minutes: 8,
  scenarios,
});
