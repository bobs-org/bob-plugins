"use strict";
// The Agent Log in Ledger Tools: entry heads, the anatomy rows it paints, and
// the look's stylesheet contract. `obsidian-agent-log-e2e.cjs` checks the same
// rows in a real Obsidian.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const test = require("node:test");

const originalLoad = Module._load;
Module._load = function loadWithObsidianStubs(request, parent, isMain) {
  if (request === "obsidian") {
    class EmptyClass {}
    return {
      MarkdownRenderChild: EmptyClass, MarkdownView: EmptyClass, Notice: EmptyClass, Plugin: EmptyClass,
      normalizePath: (value) => value, parseYaml: () => ({}),
    };
  }
  if (request === "@codemirror/state") return { Prec: { highest: (value) => value } };
  if (request === "@codemirror/view") return { EditorView: class {}, keymap: { of: (value) => value } };
  return originalLoad.call(this, request, parent, isMain);
};
const { helpers } = require("../plugins/bob-ledger-tools/main.js");
Module._load = originalLoad;

const STYLES = fs.readFileSync(path.join(__dirname, "../plugins/bob-ledger-tools/styles.css"), "utf8");
const LINK = "[[agents/2026/demo-1|demo-1]]";
const NOTE = [
  "- [ ] #task Compare ^a", // 0
  "\t```sase @apollo", // 1
  "\t#plan Go",
  "\t```",
  "\t- 🤖 **AGENT LOG**", // 4
  `\t\t- *2026-12-28 14:25* — ✕ Failed · ${LINK} · Tests failed`, // 5
  "\t\t\t- **Run:** Plan · 41m", // 6
  "\t\t\t```sase @apollo", // 7
  "\t\t\t- not a row",
  "\t\t\t```",
  `\t\t- *2026-12-28 13:08* — ✓ Done · ${LINK}`, // 10
  "\t\t- typed by hand", // 11
  "- [ ] #task Other ^b", // 12
  "\t- 🤖 **AGENT LOG**", // 13
].join("\n");
const modelOf = (text) => helpers.taskAnatomyMarkModelForDoc({ toString: () => text });

test("an entry head gives its result and the range of the result word", () => {
  for (const [label, result] of [["✓ Done", "done"], ["◐ Partial", "partial"], ["⊘ Declined", "declined"], ["✕ Failed", "failed"], ["⊘ Stopped", "stopped"]]) {
    for (const tail of ["", " · A · summary · with dots"]) {
      const line = `\t\t- *2026-12-28 14:25* — ${label} · ${LINK}${tail}`;
      const head = helpers.agentLogEntryHead(line);
      assert.equal(head.result, result, line);
      assert.equal(line.slice(head.from, head.to), label);
    }
  }
});

test("a line that is no entry has no head", () => {
  for (const line of [
    "\t\t- typed by hand",
    `\t\t- *2026-12-28 14:25* — ✓ Finished · ${LINK}`,
    `\t\t- *2026-12-28 14:25* — Done · ${LINK}`,
    `\t\t- *2026-13-28 14:25* — ✓ Done · ${LINK}`,
    `\t\t- *2026-12-28* — ✓ Done · ${LINK}`,
    "\t\t- *2026-12-28 14:25* — ✓ Done · [[notes/demo-1|demo-1]]",
    `\t\t- *2026-12-28 14:25* — ✓ Done · see ${LINK}`,
    `\t\t- *2026-12-28 14:25* — ✓ Done · ${LINK} and more`,
    "\t\t- *2026-12-28 14:25* — ✓ Done",
    "", null, undefined,
  ]) assert.equal(helpers.agentLogEntryHead(line), null, String(line));
});

test("the header counts runs, and only runs carry a result", () => {
  const model = modelOf(NOTE);
  assert.deepEqual([...model.counts], [[4, 2], [13, 0]], "a line typed by hand is not a run");
  assert.deepEqual(model.marked.filter((row) => row.run).map((row) => [row.lineIndex, row.run.result]), [[5, "failed"], [10, "done"]]);
  assert.equal(model.byLine.get(4).kind, "agent");
  for (const line of [6, 11]) assert.equal(model.byLine.get(line).role, "log-entry");
  assert.equal(helpers.taskAnatomyLogEmojiRange("\t- 🤖 **AGENT LOG**", "agent").to, "\t- 🤖 ".length);
  assert.equal(helpers.taskAnatomyLogEmojiRange("\t- 🤖 **AGENT LOG**", "work"), null);
});

test("a logged SASE block is marked as history, apart from the task's recipe", () => {
  const model = modelOf(NOTE);
  const blocks = model.marked.filter((row) => row.role === "sase-block");
  assert.deepEqual(blocks.map((row) => [row.lineIndex, row.kind || ""]), [[1, ""], [7, "logged"]]);
  assert.equal(model.byLine.get(8).role, "log-code", "a bullet inside the block is no row of the log");
  assert.equal(model.byLine.get(9).role, "log-code", "the closer is in the box too");
  assert.deepEqual(helpers.taskSaseFences(NOTE).map((fence) => fence.openIndex), [1], "never the task's recipe");
  const nested = modelOf(NOTE.replace("🤖 **AGENT LOG**", "🛠️ **WORK LOG**"));
  assert.equal(nested.marked.some((row) => row.kind === "logged"), false, "only an Agent Log keeps logged blocks");
});

test("the stylesheet: a word with a tint, quiet links, native folding, no strike", () => {
  assert.match(STYLES, /\[data-bob-anatomy-role="log-header"\]\[data-bob-anatomy-kind="agent"\] \{\s*--bob-anatomy-mask: var\(--bob-anatomy-glyph-agent\)/);
  for (const result of ["done", "partial", "failed"]) {
    assert.match(STYLES, new RegExp(`\\.bob-agent-log-result\\[data-bob-agent-log-result="${result}"\\] \\{\\s*color: var\\(--bob-agent-log-${result}\\)`));
  }
  assert.match(STYLES, /\.bob-agent-log-result\[data-bob-agent-log-result\] \{\s*color: CanvasText/, "forced colors drop the tint");
  assert.match(STYLES, /\[data-bob-anatomy-owner-state="cancelled"\]\) \{\s*display: inline-block;\s*width: -webkit-fill-available/);
});

test("the Agent Log Obsidian e2e has an offline scenario contract", () => {
  const e2e = require("./obsidian-agent-log-e2e.cjs");
  const result = spawnSync(process.execPath, [path.join(__dirname, "obsidian-agent-log-e2e.cjs"), "--self-test"], { encoding: "utf8", timeout: 20_000 });
  assert.equal(result.status, 0, (result.stdout || "") + (result.stderr || ""));
  assert.match(result.stdout, /offline self-test complete/);
  assert.equal(e2e.CASES.length, 12);
  assert.deepEqual([...modelOf(e2e.SOURCE).counts.values()], [1, 3, 2, 1, 0], "the Work Log, then zero to three runs");
});
