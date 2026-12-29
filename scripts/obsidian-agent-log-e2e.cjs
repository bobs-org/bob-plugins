#!/usr/bin/env node
// The Agent Log at the end of a task in a real, scratch Obsidian: its header,
// count, runs, quiet links, logged SASE blocks and folding, with zero to three
// runs, in light, dark and forced colors, wide and narrow. Every state is
// checked and saved as a screenshot beside the report. Never opens the live vault.
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const base = require("./obsidian-task-reqs-e2e.cjs");
const { captureShot, evaluate, pause, prepare } = require("./obsidian-task-anatomy-look-e2e.cjs");

const HELP = [
  "Usage: node --experimental-websocket scripts/obsidian-agent-log-e2e.cjs [OPTIONS]",
  "",
  "Check the Agent Log's look in an isolated real Obsidian vault through CDP.",
  "",
  "  -e, --executable PATH   Obsidian executable (default: /snap/bin/obsidian)",
  "  -h, --help              Print help",
  "  -r, --report PATH       Write the JSON report, and the screenshots beside it",
  "  -s, --self-test         Run offline self-tests",
].join("\n");

const WIDE = 1000;
const NARROW = 420;
const agentNote = (name, state, extra = []) => [
  "---", `agent: ${name}`, `run: run-${name}`, `state: ${state}`, 'state_since: "2026-12-28T13:00:00-05:00"',
  "evidence: 1", "origin: dispatch", "dispatch_host: apollo", ...extra, "---", "",
].join("\n");
const LOGGED = 'logged_at: "2026-12-28T14:25:00-05:00"';
const SETTLED = 'log_settled_at: "2026-12-28T14:26:00-05:00"';
const NOTES = {
  "agents/2026/demo-1.md": agentNote("demo-1", "dropped", [LOGGED, SETTLED]),
  "agents/2026/demo-2.md": agentNote("demo-2", "dropped", [LOGGED, SETTLED]),
  "agents/2026/demo-3.md": agentNote("demo-3", "failed", [LOGGED]),
  "agents/2026/demo-4.md": agentNote("demo-4", "running"),
};
const evidence = Array.from({ length: 6 }, (_, at) => `[Sample ${at + 1} ↗](https://example.org/${at + 1})`).join(" · ");
const DONE = [
  "    - *2026-12-28 13:08* — ✓ Done · [[agents/2026/demo-1|demo-1]] · CSV keeps the dates. JSON keeps time zones.",
  "      - **Check:** Open the two samples in the report.",
  `      - **Evidence:** ${evidence}`,
  "      - **Run:** Research · 24m",
  "      ```sase",
  "      #research_swarm Compare both export formats.",
  "      ```",
];
const PARTIAL = [
  "    - *2026-12-28 13:40* — ◐ Partial · [[agents/2026/demo-2|demo-2]] · The importer reads every old export, but the "
    + "two files from 2019 with mixed line endings still lose their last row, and nobody knows yet which program wrote them",
  "      - **Run:** Direct · 1h 12m",
  "      - **Missed:** 2 of your edits",
  "      - Recipe not saved",
];
const FAILED = [
  "    - *2026-12-28 14:25* — ✕ Failed · [[agents/2026/demo-3|demo-3]] · Tests failed in phase 2",
  "      - **Run:** Plan · 41m · stopped at 2/4",
  "      ```sase @apollo",
  "      #plan",
  "      ```",
];
const LOG = "  - 🤖 **AGENT LOG**";
const SOURCE = [
  "# Exports", "",
  "- [/] #task Compare export formats [[agents/2026/demo-4|🤖 demo-4]] ^exports",
  "  ```sase @apollo", "  #plan Build the CSV export.", "  ```",
  "  - Keep the reader's local time.",
  "  - 🛠️ **WORK LOG**", "    - *2026-12-28 12:10* — Read the two specs",
  LOG, ...FAILED, ...PARTIAL, ...DONE,
  "- [ ] #task Import the old exports ^two", LOG, ...PARTIAL, ...DONE, "    - typed by hand",
  "- [x] #task Name the columns ^one", LOG, ...DONE,
  "- [ ] #task Nothing has run yet ^zero", LOG,
  "", "End of the sheet.",
].join("\n");
const COUNTS = ["3", "2", "1", "0"];
const CASES = ["light", "dark", "forced"].flatMap((theme) => ["live", "reading"].flatMap((mode) =>
  [["wide", WIDE], ["narrow", NARROW]].map(([size, width]) => ({ name: `agent log ${theme} ${mode} ${size}`, theme, mode, size, width }))));
const FOLD_CASES = ["live", "reading"].map((mode) => ({ name: `agent log folded ${mode}`, theme: "light", mode, size: "wide", width: WIDE }));
const SASE_CASES = ["live", "reading"].map((mode) => ({ name: `agent log with Bob SASE ${mode}`, theme: "dark", mode, size: "wide", width: WIDE }));

// In page: what the log shows, with the contrast of each ink on the page.
function pageLog() {
  const root = window.app.workspace.activeLeaf.view.contentEl;
  const live = Boolean(root.querySelector(".cm-content")?.offsetParent);
  const scope = root.querySelector(live ? ".cm-content" : ".markdown-preview-view");
  // Any CSS color, painted over the page.
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  const rgb = (...colors) => {
    context.clearRect(0, 0, 1, 1);
    for (const color of colors) { context.fillStyle = color; context.fillRect(0, 0, 1, 1); }
    return [...context.getImageData(0, 0, 1, 1).data].slice(0, 3);
  };
  const page = getComputedStyle(document.body).getPropertyValue("--background-primary").trim() || "white";
  const light = (values) => values.map((value) => value / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
    .reduce((sum, c, at) => sum + c * [0.2126, 0.7152, 0.0722][at], 0);
  const forced = matchMedia("(forced-colors: active)").matches;
  const ground = forced ? "Canvas" : page;
  const contrast = (el) => {
    const pair = [light(rgb(ground, getComputedStyle(el).color)), light(rgb(ground))].sort((a, b) => b - a);
    return (pair[0] + 0.05) / (pair[1] + 0.05);
  };
  const rows = [...scope.querySelectorAll("[data-bob-anatomy-role]")];
  const glyph = (row) => getComputedStyle(live ? row.querySelector(".cm-formatting-list, .bob-anatomy-sase-marker") || row : row, "::before");
  const mask = (row) => { const style = glyph(row); return style.maskImage || style.webkitMaskImage || ""; };
  const size = (row) => parseFloat(getComputedStyle(row).fontSize);
  const of = (role, kind) => rows.filter((row) => row.dataset.bobAnatomyRole === role && (row.dataset.bobAnatomyKind || "") === kind);
  const entries = of("log-entry", "agent");
  const headerRows = of("log-header", "agent");
  const own = (row) => live ? [row] : [...row.childNodes].filter((node) => node.nodeType === 1 && !/^(UL|OL|DIV|PRE)$/.test(node.tagName));
  const find = (selector) => entries.flatMap((row) => own(row).flatMap((el) => [...(el.matches(selector) ? [el] : []), ...el.querySelectorAll(selector)]));
  const seen = (node) => (live ? node.innerText : node.textContent).replace(/\s+/g, " ").trim();
  return {
    live, forced,
    headers: headerRows.map((row) => ({
      count: row.dataset.bobAnatomyCount, robot: mask(row).length > 40, text: seen(live ? row : row.querySelector("strong")),
      size: size(live ? row.querySelector(".cm-strong") : row.querySelector("strong")), after: getComputedStyle(row, "::after").content,
    })),
    work: of("log-header", "work").map((row) => size(live ? row.querySelector(".cm-strong") : row.querySelector("strong"))),
    runs: entries.filter((row) => row.dataset.bobAnatomyDepth === "2").map((row) => ({ size: size(row), contrast: contrast(row), tick: mask(row).length > 40 })),
    details: entries.filter((row) => row.dataset.bobAnatomyDepth === "3").map((row) => ({ size: size(live ? row.querySelector(".cm-hmd-list-indent ~ :not(.cm-formatting-list)") : row), contrast: contrast(row) })),
    results: find(".bob-agent-log-result").map((el) => ({ text: el.textContent, result: el.dataset.bobAgentLogResult, contrast: contrast(el), color: getComputedStyle(el).color })),
    links: find(live ? ".cm-hmd-internal-link, .cm-link" : "a").map((el) => ({ contrast: contrast(el), same: getComputedStyle(el).color === getComputedStyle(el.closest("[data-bob-anatomy-role]")).color })),
    chips: find(".bob-agent-chip").map((el) => el.textContent),
    allChips: [...scope.querySelectorAll(".bob-agent-chip")].map((el) => el.textContent),
    blocks: of("sase-block", "logged").map((row) => ({ mark: mask(row).length > 40 || /url/.test(getComputedStyle(row, "::after").maskImage), pill: row.getAttribute("data-bob-sase-machine"), text: seen(row) })),
    recipe: of("sase-block", "").map((row) => row.getAttribute("data-bob-sase-machine")),
    cards: scope.querySelectorAll(".bob-sase-card, .bob-sase-recipe").length,
    // The log of the done task: nothing between its words and the task's line-through.
    struck: headerRows.filter((row) => row.dataset.bobAnatomyOwnerState === "done" && !live && getComputedStyle(row).display !== "inline-block").length,
    overflow: Math.max(0, scope.scrollWidth - scope.clientWidth, ...entries.map((row) => row.getBoundingClientRect().right - scope.getBoundingClientRect().right)),
  };
}

async function open(client, entry, deps) {
  await client.call("Emulation.setDeviceMetricsOverride", { width: entry.width, height: entry.size === "narrow" ? 2600 : 1500, deviceScaleFactor: 1.5, mobile: false });
  await client.call("Emulation.setEmulatedMedia", { features: [{ name: "forced-colors", value: entry.theme === "forced" ? "active" : "none" }] });
  await evaluate(client, () => { window.app.workspace.leftSplit?.collapse(); window.app.workspace.rightSplit?.collapse(); });
  const last = SOURCE.split("\n").length - 1;
  await prepare(client, entry, deps, SOURCE, true, [last, 0]);
  await deps.waitFor(client, 'window.app.workspace.activeLeaf.view.contentEl.querySelectorAll(".bob-agent-log-result").length',
    (count) => count >= 6, "the results of six runs", 8000);
  await pause(500);
}

const shotName = (entry) => entry.name.replaceAll(" ", "-");

function checkLog(log, entry, { sase = false } = {}) {
  const shown = JSON.stringify(log);
  assert.deepEqual(log.headers.map((row) => row.count), COUNTS, shown);
  assert.ok(log.headers.every((row) => row.robot && /AGENT LOG/.test(row.text) && row.size === log.work[0]), shown);
  assert.deepEqual(log.results.map((row) => row.result), ["failed", "partial", "done", "partial", "done", "done"], shown);
  // Three runs, two runs with a line typed by hand, and one run.
  assert.equal(log.runs.length, 7, shown);
  assert.ok(log.runs.every((row) => row.tick && row.size > log.details[0].size), shown);
  for (const row of [...log.runs, ...log.details, ...log.results, ...log.links]) assert.ok(row.contrast >= 4.5, shown);
  assert.ok(log.links.length >= 6 && log.links.every((row) => row.same || log.forced), `quiet links: ${shown}`);
  assert.equal(new Set(log.results.map((row) => row.color)).size, log.forced ? 1 : 3, shown);
  assert.deepEqual(log.chips, ["◌ Stopping on apollo"], shown);
  assert.equal(log.allChips.length, 2, `the live run keeps its chip: ${shown}`);
  assert.equal(log.blocks.length, 4, shown);
  assert.ok(log.blocks.every((row) => row.mark && !row.pill), shown);
  assert.ok(log.blocks.every((row) => !row.text.includes("```")), shown);
  if (sase) assert.equal(log.cards > 0, true, `only the recipe is a card: ${shown}`);
  else assert.deepEqual(log.recipe, ["apollo"], shown);
  assert.equal(log.struck, 0, `a done task's log stays readable: ${shown}`);
  assert.ok(log.overflow <= 1, shown);
}

async function runLook(client, entry, deps) {
  await open(client, entry, deps);
  const shot = await captureShot(client, deps.args, shotName(entry), true);
  const log = await evaluate(client, pageLog);
  checkLog(log, entry, deps);
  assert.equal(log.forced, entry.theme === "forced");
  assert.equal(await evaluate(client, () => window.app.workspace.activeLeaf.view.data ?? ""), SOURCE, "the note is unchanged");
  return shot || "";
}

async function runFolded(client, entry, deps) {
  await open(client, entry, deps);
  await evaluate(client, (source) => {
    const view = window.app.workspace.activeLeaf.view;
    const folds = source.split("\n").flatMap((line, at) => (line.includes("**AGENT LOG**") ? [at] : []));
    const lines = source.split("\n");
    view.currentMode.applyFoldInfo({ lines: lines.length, folds: folds.slice(0, 3).map((from) => {
      let to = from;
      while (/^ {4}/.test(lines[to + 1] || "")) to += 1;
      return { from, to };
    }) });
  }, SOURCE);
  await pause(600);
  const shot = await captureShot(client, deps.args, shotName(entry), true);
  const log = await evaluate(client, pageLog);
  assert.deepEqual(log.headers.slice(0, 3).map((row) => row.after.replace(/["\s]/g, "")), ["·3", "·2", "·1"], JSON.stringify(log.headers));
  return shot || "";
}

// Bob SASE turns a task's recipe into a card. A logged block stays plain.
async function runSase(client, entry, deps, vault) {
  const target = path.join(vault, ".obsidian/plugins/bob-sase");
  if (!fs.existsSync(target)) {
    fs.mkdirSync(target, { recursive: true });
    for (const file of ["manifest.json", "main.js", "styles.css"]) {
      fs.copyFileSync(path.join(__dirname, "../plugins/bob-sase", file), path.join(target, file));
    }
    await evaluate(client, async () => {
      await window.app.plugins.loadManifests();
      await window.app.plugins.enablePlugin("bob-sase");
    });
  }
  return runLook(client, entry, { ...deps, sase: true });
}

function selfTest() {
  assert.equal(CASES.length, 12);
  assert.equal(SOURCE.split("\n").filter((line) => line === LOG).length, COUNTS.length);
  assert.ok(evidence.split(" · ").length === 6 && PARTIAL[0].length > 200);
  console.log("offline self-test complete (not an Obsidian pass)");
}

async function main() {
  const args = base.parseArgs(process.argv.slice(2));
  if (args.help) { console.log(HELP); return; }
  if (args.selfTest) { selfTest(); return; }
  const deps = { setDoc: base.setDoc, setMode: base.setMode, waitFor: base.waitFor, args };
  await base.runE2e(args, {
    notes: NOTES,
    configLines: ["agents:", "  machines:", "    - { name: apollo, label: server, color: orange }"],
    defaultGroups: ["log", "folded", "sase"],
    groups: {
      log: { cases: CASES, run: (client, entry) => runLook(client, entry, deps) },
      folded: { cases: FOLD_CASES, run: (client, entry) => runFolded(client, entry, deps) },
      sase: { cases: SASE_CASES, run: (client, entry, { vault }) => runSase(client, entry, deps, vault) },
    },
  });
}

module.exports = { CASES, SOURCE, selfTest };

if (require.main === module) {
  main().catch((error) => {
    console.error((error && error.stack) || error);
    process.exitCode = error && error.exitCode ? error.exitCode : 1;
  });
}
