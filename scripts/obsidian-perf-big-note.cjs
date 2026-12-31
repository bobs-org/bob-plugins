// The `--big-note NOTE` mode of `obsidian-perf.cjs`: time typing, saving, and one
// Alt+P roll in a large note, then do it again with the note's parked tasks moved to
// a second note.
//
// The profiler owns the vault copy, the sandbox, and the Obsidian process. This
// file edits the copy, drives the keys, and reports sizes and milliseconds.
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const support = require("./obsidian-perf-support.cjs");

const BIG_NOTE_MARKER = "Bob profiler big note";
const TYPING_ROW = `- [ ] #task ${BIG_NOTE_MARKER} typing: [created:: 2019-12-01]`;
const TYPED_TEXT = "Bob profiler";
const VARIANTS = Object.freeze(["whole", "split"]);
const PRIORITIES = Object.freeze([["P1", "high"], ["P2", "medium"], ["P3", "low"], ["P4", "lowest"]]);
// A typist's pace, and long enough for each key's work to finish before the next.
const KEY_GAP_MS = 100;
// Obsidian saves 2 seconds after the last edit. Stop counting a typing burst before
// that, so saving is charged to the save samples alone.
const AFTER_TYPING_MS = 1_500;
// Saving starts the vault index, the Tasks update, and the cards. Wait them out.
const AFTER_SAVE_MS = 4_000;
// The first edit of a large note can hold the page for many seconds.
const STEP_TIMEOUT_MS = 60_000;

// One overdue row per roll: Alt+P rolls it with no question asked.
function rollRow(index) {
  const day = new Date(Date.UTC(2020, 0, 1 + index)).toISOString().slice(0, 10);
  return `- [ ] #task ${BIG_NOTE_MARKER} roll ${String(index).padStart(2, "0")} [created:: 2019-12-01] [fresh:: 2019-12-01] [priority:: medium] [scheduled:: ${day}]`;
}

// A parked task is Blocked with exactly one priority. Tasks that other rules tie to
// their note (`^prj`, recurring, `#agent`, `#ref`) stay.
function parkedPriority(line) {
  if (!/^- \[\?\] #task(?:\s|$)/u.test(line)) return null;
  if (/\s\^prj\s*$|\[repeat\s*::|(?:^|\s)#(?:agent|ref)(?:\s|$)/u.test(line)) return null;
  const values = [...line.matchAll(/\[priority\s*::\s*([a-z]+)\s*\]/gu)].map((match) => match[1]);
  const level = PRIORITIES.find(([, value]) => value === values[0]);
  return values.length === 1 && level ? level[0] : null;
}

// The first line at or after `from` that is not blank: a blank line belongs to a task
// when more of the task follows it.
function nextUsedLine(lines, from) {
  let at = from;
  while (at < lines.length && !lines[at].trim()) at += 1;
  return lines[at] || "";
}

// Splits a note's lines into the ones that stay and each priority's whole tasks: the
// task line and everything indented below it.
function takeParkedTasks(text) {
  const kept = [];
  const parked = new Map(PRIORITIES.map(([level]) => [level, []]));
  const lines = text.split("\n");
  for (let index = 0; index < lines.length;) {
    const level = parkedPriority(lines[index]);
    let end = index + 1;
    if (level) while (/^[ \t]+\S/u.test(nextUsedLine(lines, end))) end += 1;
    (level ? parked.get(level) : kept).push(...(level ? [lines.slice(index, end)] : lines.slice(index, end)));
    index = end;
  }
  return { kept: kept.join("\n"), parked };
}

const linkName = (note) => path.posix.basename(note, ".md");

// Moves the parked tasks of `note` in a private copy to a new note beside it, and
// repairs the block links to them. Returns how many moved.
function splitParkedTasks(vault, note) {
  const file = path.join(vault, note);
  const { kept, parked } = takeParkedTasks(fs.readFileSync(file, "utf8"));
  const tasks = [...parked.values()].flat();
  const stem = linkName(note);
  const second = `${stem}_profiler_parked`;
  const secondFile = path.join(path.dirname(file), `${second}.md`);
  if (fs.existsSync(secondFile)) throw new Error("the second note of the split already exists");
  const groups = [...parked].filter(([, blocks]) => blocks.length)
    .map(([level, blocks]) => `### ${level}\n\n${blocks.map((block) => block.join("\n")).join("\n")}\n`);
  const moved = new Set(tasks.flatMap((block) => block.map((line) => /\s\^([A-Za-z0-9-]+)\s*$/u.exec(line)?.[1]).filter(Boolean)));
  // `[[#^id]]` names the note it is in, so both notes need the full link after a move.
  const relink = (text, ownIsMoved) => text
    .replace(/\[\[#\^([A-Za-z0-9-]+)/gu, (link, id) => (moved.has(id) === ownIsMoved ? link : `[[${ownIsMoved ? stem : second}#^${id}`))
    .replace(/\[\[([^\]|#]+)#\^([A-Za-z0-9-]+)/gu, (link, target, id) => (linkName(target) === stem && moved.has(id) ? `[[${second}#^${id}` : link));
  fs.writeFileSync(file, relink(kept, false));
  fs.writeFileSync(secondFile, `---\nparent: "[[${stem}]]"\ntype: "[[idea_note]]"\n---\n\n## Tasks\n\n${relink(groups.join("\n"), true)}`);
  for (const other of support.walkRegularFiles(vault)) {
    if (!/\.md$/iu.test(other.relative) || other.path === file || other.path === secondFile) continue;
    const text = fs.readFileSync(other.path, "utf8");
    if (!text.includes(`${stem}#^`)) continue;
    const next = text.replace(/\[\[([^\]|#]+)#\^([A-Za-z0-9-]+)/gu, (link, target, id) => (linkName(target) === stem && moved.has(id) ? `[[${second}#^${id}` : link));
    if (next !== text) fs.writeFileSync(other.path, next);
  }
  return tasks.length;
}

// Puts the probe rows ahead of the first task under `## Tasks`, where new work goes.
function addProbeRows(text, rolls) {
  const lines = text.split("\n");
  const heading = lines.findIndex((line) => /^## Tasks\s*$/u.test(line));
  if (heading === -1) throw new Error("--big-note needs a note with a `## Tasks` heading");
  const offset = lines.slice(heading + 1).findIndex((line) => /^(?:- \[.\] |#{1,6} )/u.test(line));
  const at = offset === -1 ? lines.length : heading + 1 + offset;
  const rows = [TYPING_ROW, ...Array.from({ length: rolls }, (_unused, index) => rollRow(index))];
  if (/^#/u.test(lines[at] || "")) rows.push("");
  lines.splice(at, 0, ...rows);
  return lines.join("\n");
}

// Prepares one variant of a private copy. Returns sizes only, never the note's name.
function prepareBigNote(vault, note, variant, rolls) {
  const file = path.join(vault, note);
  const moved = variant === "split" ? splitParkedTasks(vault, note) : 0;
  const text = fs.readFileSync(file, "utf8");
  const parkedLeft = [...takeParkedTasks(text).parked.values()].flat().length;
  fs.writeFileSync(file, addProbeRows(text, rolls));
  return { variant, lines: text.split("\n").length, bytes: Buffer.byteLength(text), parkedTasks: parkedLeft, movedTasks: moved };
}

// Runs inside Obsidian. Every number comes from the page's own clock.
function installBigNoteProbe(notePath) {
  const { workspace, vault, metadataCache } = window.app;
  const now = () => performance.now();
  const probe = { sample: null };
  const editor = workspace.activeEditor.editor;

  // The time the shown editor spends on its own updates: every plugin's editor
  // extension runs inside them.
  let view = editor.cm;
  const shown = view;
  while (!Object.prototype.hasOwnProperty.call(view, "update")) view = Object.getPrototypeOf(view);
  const update = view.update;
  let depth = 0;
  view.update = function timedUpdate() {
    if (this !== shown || !probe.sample || depth) return update.apply(this, arguments);
    const started = now();
    depth += 1;
    try { return update.apply(this, arguments); } finally {
      depth -= 1;
      if (probe.sample) probe.sample.updateMs += now() - started;
    }
  };

  try {
    new PerformanceObserver((list) => {
      for (const task of list.getEntries()) if (probe.sample && task.startTime >= probe.sample.armed) probe.sample.longTaskMs += task.duration;
    }).observe({ entryTypes: ["longtask"] });
  } catch { /* the count stays zero */ }

  vault.on("modify", (file) => {
    if (probe.sample && probe.sample.write === null && file.path === notePath) probe.sample.write = now();
  });
  metadataCache.on("changed", (file) => {
    if (probe.sample && probe.sample.write !== null && probe.sample.indexed === null && file.path === notePath) probe.sample.indexed = now();
  });
  window.addEventListener("keydown", (event) => {
    const { sample } = probe;
    if (sample && sample.key === null && event.code === sample.code) sample.key = event.timeStamp;
  }, true);

  // A message posted from a frame runs once that frame is drawn.
  const eachFrame = () => {
    requestAnimationFrame(eachFrame);
    const { sample } = probe;
    if (!sample || sample.painted !== null || sample.posted || shown.state.doc.eq(sample.doc)) return;
    sample.posted = true;
    const channel = new MessageChannel();
    channel.port1.onmessage = () => { sample.painted = now(); };
    channel.port2.postMessage(null);
  };
  requestAnimationFrame(eachFrame);

  window.__bobBigNote = {
    arm(code) {
      probe.sample = { code, armed: now(), doc: shown.state.doc, key: null, painted: null, posted: false, write: null, indexed: null, updateMs: 0, longTaskMs: 0 };
    },
    reached: (step) => Boolean(probe.sample && probe.sample[step] !== null),
    // Milliseconds from the key. No note name or text leaves the page.
    take() {
      const { sample } = probe;
      probe.sample = null;
      const since = (at) => (at === null || sample.key === null ? null : at - sample.key);
      return { paintedMs: since(sample.painted), writeMs: since(sample.write), indexedMs: since(sample.indexed), updateMs: sample.updateMs, longTaskMs: sample.longTaskMs };
    },
    // Puts the cursor in the row that holds `text`, right after it.
    placeAfter(text) {
      const line = editor.getValue().split("\n").findIndex((row) => row.includes(text));
      if (line === -1) return false;
      editor.setCursor({ line, ch: editor.getLine(line).indexOf(text) + text.length });
      editor.scrollIntoView({ from: { line, ch: 0 }, to: { line, ch: 0 } }, true);
      editor.focus();
      return true;
    },
    // The checkbox of the row that holds `text`.
    mark: (text) => (/^\s*- \[(.)\]/u.exec(editor.getValue().split("\n").find((row) => row.includes(text)) || "") || [])[1] || null,
    // Takes typed text out again, so every burst starts from the same row.
    restore(row) {
      const line = editor.getValue().split("\n").findIndex((text) => text.includes(row.slice(0, row.indexOf(":") + 1)));
      if (line !== -1 && editor.getLine(line) !== row) editor.replaceRange(row, { line, ch: 0 }, { line, ch: editor.getLine(line).length });
    },
  };
  return true;
}

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function measureBigNote(client, { note, warmups, runs, evaluate, waitFor, sendKey: pressKey, modifiers, openNote, inStep }) {
  const sendKey = (target, key, code, bits = 0, text = undefined) => pressKey(target, key, code, bits, text, STEP_TIMEOUT_MS);
  const call = (name, ...args) => evaluate(client, `window.__bobBigNote.${name}(${args.map((arg) => JSON.stringify(arg)).join(",")})`, STEP_TIMEOUT_MS);
  const reach = (step, label) => waitFor(client, `window.__bobBigNote.reached(${JSON.stringify(step)})`, label, STEP_TIMEOUT_MS);
  const typingAnchor = `${BIG_NOTE_MARKER} typing:`;
  const place = async (text, insert) => {
    if (await call("placeAfter", text) !== true) throw new Error("a big-note probe row is missing");
    await sendKey(client, "Escape", "Escape");
    if (await call("placeAfter", text) !== true) throw new Error("a big-note probe row is missing");
    if (insert) await sendKey(client, "i", "KeyI", 0, "i");
    await pause(KEY_GAP_MS);
  };
  const typeKey = (character) => sendKey(client, character, character === " " ? "Space" : `Key${character.toUpperCase()}`, character === character.toLowerCase() ? 0 : modifiers({ shift: true }), character);

  await inStep("open the note", () => openNote(client, note));
  await inStep("install the probe", () => evaluate(client, `(${installBigNoteProbe.toString()})(${JSON.stringify(note)})`, STEP_TIMEOUT_MS));
  await pause(AFTER_SAVE_MS);
  const typing = async () => {
    await place(typingAnchor, true);
    const keys = [];
    for (const character of TYPED_TEXT) {
      await call("arm", character === " " ? "Space" : `Key${character.toUpperCase()}`);
      await typeKey(character);
      await reach("painted", "typed-key-painted");
      await pause(KEY_GAP_MS);
      keys.push(await call("take"));
    }
    await call("arm", "none");
    await pause(AFTER_TYPING_MS);
    const { longTaskMs } = await call("take");
    await pause(AFTER_SAVE_MS);
    return { keys, afterMs: longTaskMs };
  };
  const save = async () => {
    // One more character, so there is something to save.
    await place(typingAnchor, true);
    await typeKey("s");
    await call("arm", "KeyS");
    await sendKey(client, "s", "KeyS", modifiers({ ctrl: true }));
    await reach("indexed", "saved-note-indexed");
    await pause(AFTER_SAVE_MS);
    const sample = await call("take");
    await call("restore", TYPING_ROW);
    await sendKey(client, "Escape", "Escape");
    await pause(AFTER_SAVE_MS);
    return sample;
  };
  const roll = async (index) => {
    const row = `${BIG_NOTE_MARKER} roll ${String(index).padStart(2, "0")}`;
    await place(row, false);
    await call("arm", "KeyP");
    await sendKey(client, "p", "KeyP", modifiers({ alt: true }));
    await reach("painted", "rolled-row-painted");
    await reach("indexed", "rolled-note-indexed");
    await pause(AFTER_SAVE_MS);
    const sample = await call("take");
    const mark = await call("mark", row);
    if (mark !== "?") throw new Error(`the rolled row is marked ${JSON.stringify(mark)}`);
    return sample;
  };
  const samples = { typing: [], save: [], roll: [] };
  for (let index = 0; index < warmups + runs; index += 1) {
    for (const [name, gesture] of Object.entries({ typing, save, roll })) {
      const sample = await inStep(`${name} ${index + 1}`, () => gesture(index));
      if (index >= warmups) samples[name].push(sample);
    }
  }
  return { samples, summary: bigNoteSummary(samples) };
}

// Nearest-rank percentiles, to a tenth of a millisecond.
function middleAndTail(values) {
  const known = values.filter(Number.isFinite).sort((left, right) => left - right);
  if (!known.length) return { median: null, p95: null };
  const at = (share) => Math.round(known[Math.max(0, Math.ceil(share * known.length) - 1)] * 10) / 10;
  return { median: at(0.5), p95: at(0.95) };
}

const keysOf = (samples) => samples.typing.flatMap((burst) => burst.keys);
const SUMMARY_ROWS = Object.freeze([
  ["typeKeyToPaint", "Typing: key to screen", (samples) => keysOf(samples).map((key) => key.paintedMs)],
  ["typeEditorUpdate", "Typing: editor updates per key", (samples) => keysOf(samples).map((key) => key.updateMs)],
  ["typeLongTasks", "Typing: long tasks in the 1.5 s after", (samples) => samples.typing.map((burst) => burst.afterMs)],
  ["saveKeyToWrite", "Saving: key to written", (samples) => samples.save.map((sample) => sample.writeMs)],
  ["saveKeyToIndexed", "Saving: key to indexed", (samples) => samples.save.map((sample) => sample.indexedMs)],
  ["saveLongTasks", "Saving: long tasks in the 4 s after", (samples) => samples.save.map((sample) => sample.longTaskMs)],
  ["rollKeyToPaint", "Alt+P: key to screen", (samples) => samples.roll.map((sample) => sample.paintedMs)],
  ["rollEditorUpdate", "Alt+P: editor updates in the 4 s after", (samples) => samples.roll.map((sample) => sample.updateMs)],
  ["rollKeyToWrite", "Alt+P: key to written", (samples) => samples.roll.map((sample) => sample.writeMs)],
  ["rollLongTasks", "Alt+P: long tasks in the 4 s after", (samples) => samples.roll.map((sample) => sample.longTaskMs)],
]);

function bigNoteSummary(samples) {
  return Object.fromEntries(SUMMARY_ROWS.map(([name, _label, read]) => [name, middleAndTail(read(samples))]));
}

function bigNoteMarkdown(report) {
  const variants = report.scenarios.map((scenario) => scenario.bigNote);
  const cell = ({ median, p95 }) => `${median ?? "n/a"} / ${p95 ?? "n/a"}`;
  const size = ({ lines, bytes, parkedTasks }) => `${lines} lines, ${Math.round(bytes / 1024)} KB, ${parkedTasks} parked`;
  return [
    "# Big note",
    "",
    `Host ${report.provenance.host}, Obsidian ${report.scenarios[0].startup.obsidianVersion}, plugins ${report.provenance.pluginSourceSha}${report.provenance.pluginSourceDirty ? " with local changes" : ""}.`,
    `${report.configuration.measurementRuns} samples of each gesture after ${report.configuration.warmups} warmups, in ${report.input.markdownFiles} notes.`,
    "",
    `| Median / p95, ms | ${variants.map((item) => item.size.variant).join(" | ")} |`,
    `| --- | ${variants.map(() => "---:").join(" | ")} |`,
    `| Note | ${variants.map((item) => size(item.size)).join(" | ")} |`,
    ...SUMMARY_ROWS.map(([name, label]) => `| ${label} | ${variants.map((item) => cell(item.summary[name])).join(" | ")} |`),
    "",
  ].join("\n");
}

module.exports = {
  BIG_NOTE_MARKER,
  TYPING_ROW,
  VARIANTS,
  addProbeRows,
  bigNoteMarkdown,
  bigNoteSummary,
  installBigNoteProbe,
  measureBigNote,
  parkedPriority,
  prepareBigNote,
  rollRow,
  splitParkedTasks,
  takeParkedTasks,
};
