// Cross-repo parity for daily Task Link marks (bob-cli-1ax.1.5):
//
// 1. Canonical-copy check against bob-cli's `tests/fixtures/task_link_marks/`
//    (`catalog.json` and `vectors.json`).
// 2. Runs every vector in `vectors.json` through the plugin's target resolver
//    (`taskLinkAgentTargetResolve`, live-doc and cross-note memo paths) and
//    `taskLinkAgentMarkModel`, checking winner, state, pip, tones, machine,
//    color, `then.at` transitions, and tooltips (allowing elapsed times in
//    Obsidian tooltips).
// 3. Discovers daily Task Link widgets from `src/fragments.json` and their
//    source, compares Live Preview and Reading providers against `catalog.json`,
//    and verifies that injecting an unlisted provider fails with instructions
//    to classify the mark on every capture-panel surface.
// 4. Verifies combined draw order across all daily Task Link marks in both
//    Live Preview (real CodeMirror `Decoration.set` sorting) and Reading view
//    (priority order and reverse order).
// 5. Runs every vault in `walks_cases` through the models behind 🔓 and 🔑
//    (`unblockedTodayLinks`, `freesMarkLinks`) and compares the links, texts, and
//    tooltips with the exact `link_marks` that `bob walks` reports (bob-cli-1ax.1.8).
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { Decoration } = require("@codemirror/view");
const { BOB_CLI_SKIP, bobCliFixturePath } = require("./bob-cli-checkout.cjs");
const { parseVectorFrontmatter } = require("./pomodoro-clock-vector-helpers.cjs");
const { vectorTasks } = require("./agent-walk-vector-helpers.cjs");
const { helpers: h, makePlugin, makeView } = require("./task-todos-harness.cjs");

const LEDGER_ROOT = path.join(__dirname, "../plugins/bob-ledger-tools");
const LEDGER_SRC = path.join(LEDGER_ROOT, "src");
const FIXTURE_DIR = path.join(LEDGER_ROOT, "scripts/fixtures/task_link_marks");
const CATALOG_PATH = path.join(FIXTURE_DIR, "catalog.json");
const VECTORS_PATH = path.join(FIXTURE_DIR, "vectors.json");

const catalog = JSON.parse(fs.readFileSync(CATALOG_PATH, "utf8"));
const vectors = JSON.parse(fs.readFileSync(VECTORS_PATH, "utf8"));

const SURFACES = Object.freeze(["agenda", "previews", "pickers"]);

// Obsidian's `taskLinkAgentMarkModel` tone -> Bob's capture-panel mark shape.
const TONE_TO_BOB_SHAPE = Object.freeze({
  asks: { glyph: "robot", badge: "ask", tone: "accent", style: "pill" },
  failed: { glyph: "robot", badge: "cross", tone: "bad" },
  review: { glyph: "robot", badge: "check", tone: "good" },
  thin: { glyph: "robot", badge: "check", tone: "good", badge_tone: "warn" },
  pending: { glyph: "robot", badge: "ring" },
  live: { glyph: "robot", badge: "dot" },
  checking: { glyph: "robot", badge: "dashed" },
  requested: {},
});

// --- Config YAML helper (parses `agents:` blocks from vectors.json) --------

function parseConfigScalar(raw) {
  const text = String(raw || "").trim();
  if (text.startsWith("[") && text.endsWith("]")) {
    const inner = text.slice(1, -1).trim();
    return inner ? inner.split(",").map((part) => parseConfigScalar(part)) : [];
  }
  if (
    (text.startsWith('"') && text.endsWith('"')) ||
    (text.startsWith("'") && text.endsWith("'"))
  ) {
    return text.slice(1, -1);
  }
  return text;
}

function parseVectorAgentsYaml(yamlText) {
  const lines = String(yamlText || "").split("\n");
  const agents = {};
  let inAgents = false;
  let inMachines = false;
  let current = null;
  for (const raw of lines) {
    if (!raw.trim()) continue;
    if (/^agents:\s*$/.test(raw)) {
      inAgents = true;
      continue;
    }
    if (!inAgents) continue;
    if (/^\S/.test(raw)) break;
    const field = /^  ([a-z_]+):\s*(.*)$/.exec(raw);
    if (field) {
      inMachines = field[1] === "machines";
      if (inMachines) agents.machines = [];
      else agents[field[1]] = parseConfigScalar(field[2]);
      continue;
    }
    if (!inMachines) continue;
    const itemStart = /^    -\s+([a-z_]+):\s*(.*)$/.exec(raw);
    const itemCont = /^      ([a-z_]+):\s*(.*)$/.exec(raw);
    if (itemStart) {
      current = {};
      agents.machines.push(current);
      current[itemStart[1]] = parseConfigScalar(itemStart[2]);
    } else if (itemCont && current) {
      current[itemCont[1]] = parseConfigScalar(itemCont[2]);
    }
  }
  return Object.keys(agents).length ? { agents } : {};
}

let virtualConfigSeq = 0;
function machinesFromVectorConfig(yamlText) {
  if (!yamlText || !String(yamlText).trim()) return null;
  virtualConfigSeq += 1;
  const gateway = h.agentCardGatewayConfig({
    configPath: `/virtual/task-link-marks-${virtualConfigSeq}/config.yml`,
    fsModule: {
      statSync: () => ({ mtimeMs: virtualConfigSeq, size: yamlText.length }),
      readFileSync: () => yamlText,
    },
    parseYaml: parseVectorAgentsYaml,
  });
  const machines = gateway && gateway.machines;
  return machines && !machines.invalid && machines.machines.length ? machines : null;
}

// --- Vector runners (live-doc and cross-note Tasks memo paths) -------------

function buildMemoIndex(notes) {
  const tasks = vectorTasks(notes);
  const index = new Map();
  const duplicates = new Set();
  for (const task of tasks) {
    const match = /\^([A-Za-z0-9-]+)\s*$/.exec(task.blockLink || "");
    if (!match) continue;
    const key = `${task.path}\u0000${match[1]}`;
    if (index.has(key)) duplicates.add(key);
    else index.set(key, task);
  }
  return { tasks, index, duplicates };
}

function makeVectorResolver(notes) {
  const { tasks, index, duplicates } = buildMemoIndex(notes);
  const plugin = makePlugin({
    app: {
      metadataCache: {
        getFirstLinkpathDest: (linkpath, sourcePath) => {
          if (!linkpath) return { path: sourcePath, extension: "md" };
          const exact = linkpath.endsWith(".md") ? linkpath : `${linkpath}.md`;
          return Object.prototype.hasOwnProperty.call(notes, exact)
            ? { path: exact, extension: "md" }
            : null;
        },
        getCache: () => null,
      },
    },
  });
  plugin.dependencyTasksIndex = () => index;
  plugin.dependencyTasksDuplicateKeys = () => duplicates;
  plugin.freshnessEnsureMemo = () => ({ tasks });
  return plugin;
}

function evaluateAgentVector(testCase, { nowOverride = null, mode = "live" } = {}) {
  const defaults = vectors.defaults;
  const now = nowOverride || new Date(testCase.now || defaults.now);
  const taskPath = testCase.task || defaults.task;
  const blockId = testCase.block_id || defaults.block_id;
  const configYaml = testCase.config !== undefined ? testCase.config : defaults.config;
  const machines = machinesFromVectorConfig(configYaml);
  const notes = testCase.notes;
  const noteText = notes[taskPath];
  const plugin = makeVectorResolver(notes);
  const liveDoc = h.taskLinkMarkLiveDocModel(noteText, taskPath);

  const resolved =
    mode === "live"
      ? plugin.taskLinkAgentTargetResolve({
          linkpath: "",
          blockId,
          sourcePath: taskPath,
          liveDoc,
        })
      : plugin.taskLinkAgentTargetResolve({
          linkpath: taskPath.replace(/\.md$/i, ""),
          blockId,
          sourcePath: "2026/20261229.md",
        });

  if (!resolved) return { resolved: null, model: null };

  const agents = resolved.agents.map((token) => {
    const text = notes[`${token.pathPart}.md`];
    let facts =
      text !== undefined ? h.agentNoteFactsFromFrontmatter(parseVectorFrontmatter(text)) : null;
    if (facts && machines) facts = h.agentFactsWithMachine(facts, machines);
    return { token, facts };
  });

  const lineHits = liveDoc.blocks.get(blockId) || [];
  const request =
    lineHits.length === 1 && resolved.state !== "done" && resolved.state !== "cancelled"
      ? h.agentRequestsForText(noteText).requests.get(lineHits[0]) || null
      : null;

  const model = h.taskLinkAgentMarkModel({
    agents,
    request,
    machines,
    now,
    clickPolicy: "every_run",
  });
  return { resolved, model };
}

// Compare Obsidian's tooltip with Bob's capture-panel label. Bob prints clock
// times (`since 22:31`, `last seen 22:17`) so unchanged agenda JSON stays
// byte-identical minute to minute; Obsidian prints elapsed durations (`for 12m`,
// `seen 1m ago`, `last seen running 26m ago`) and appends the click hint on
// armed marks.
function assertTooltipMatches(caseId, bobMark, obsModel) {
  const tooltip = obsModel.tooltip;
  assert.ok(typeof tooltip === "string" && tooltip.length > 0, `${caseId}: non-empty tooltip`);
  assert.equal(tooltip.includes("::"), false, `${caseId}: tooltip never contains "::"`);

  const lines = tooltip.split("\n");
  if (obsModel.armed) {
    assert.equal(lines[lines.length - 1], "Click to open the Agent Card", `${caseId}: click hint`);
  } else {
    assert.equal(lines.includes("Click to open the Agent Card"), false, `${caseId}: unarmed`);
  }
  const semanticLines = obsModel.armed ? lines.slice(0, -1) : lines;
  const normalizedObs = semanticLines.join(" · ");
  // Bob's mark does not read what a task waits for, so it says the same of an
  // `@auto` task that waits and of one that is free. Obsidian knows.
  const bobLabel = bobMark.label.replace(/Bob will pick a machine$/, "Bob is picking a machine");

  // Multi-agent suffix matches verbatim.
  const moreMatch = /\+(\d+) more agents? on this task/.exec(bobLabel);
  if (moreMatch) {
    assert.ok(normalizedObs.includes(moreMatch[0]), `${caseId}: extra-agent count in "${tooltip}"`);
  } else {
    assert.doesNotMatch(normalizedObs, /\+\d+ more agents? on this task/, `${caseId}: no extra agents`);
  }

  // Re-armed suffix matches (Bob uses comma, Obsidian uses middle dot).
  const rearmedMatch = /Armed again, ((?:will run on|Bob is picking|Bob will pick) [^\n·]+)/.exec(bobLabel);
  if (rearmedMatch) {
    assert.ok(
      normalizedObs.includes(`Armed again · ${rearmedMatch[1]}`),
      `${caseId}: re-armed clause in "${tooltip}"`,
    );
  } else {
    assert.doesNotMatch(normalizedObs, /Armed again/, `${caseId}: no re-armed clause`);
  }

  if (obsModel.state === "requested") {
    // Request tooltips match verbatim except Bob's comma in the unknown-machine sentence.
    assert.equal(
      normalizedObs.replace(/ · fix the name/, ", fix the name"),
      bobLabel,
      `${caseId}: requested tooltip`,
    );
    return;
  }

  // Active agent tooltips name the winning agent first.
  const winnerName = bobLabel.split(" · ")[0];
  assert.ok(semanticLines[0].startsWith(`${winnerName} · `), `${caseId}: winner name in "${tooltip}"`);

  // Unknown machine warning matches verbatim.
  const unknownMachine = /([a-z0-9_-]+ is not a configured machine)/.exec(bobLabel);
  if (unknownMachine) {
    assert.ok(normalizedObs.includes(unknownMachine[1]), `${caseId}: unknown machine note`);
  }

  // Evidence and missed-change clauses match (Bob says "task change(s)", Obsidian "change(s)").
  const evidenceMatch = /(\d+ evidence items?|no evidence)/.exec(bobLabel);
  if (evidenceMatch) {
    assert.ok(normalizedObs.includes(evidenceMatch[1]), `${caseId}: evidence clause in "${tooltip}"`);
  }
  const missedMatch = /(\d+) task (changes? missed by this run)/.exec(bobLabel);
  if (missedMatch) {
    assert.ok(
      normalizedObs.includes(`${missedMatch[1]} ${missedMatch[2]}`),
      `${caseId}: missed-change clause in "${tooltip}"`,
    );
  }

  // State phrase + elapsed-time allowance.
  const machineName = obsModel.machine ? obsModel.machine.name : null;
  if (bobMark.badge === "dot") {
    const lead = machineName ? `Running on ${machineName}` : "running";
    assert.match(
      semanticLines[0],
      new RegExp(`${lead} for (?:<1m|\\d+[dhm](?: \\d+[hm])?)`),
      `${caseId}: running elapsed time in "${tooltip}"`,
    );
  } else if (bobMark.badge === "dashed") {
    const lead = machineName ? `Checking ${machineName}` : "Checking";
    if (bobLabel.includes("last seen time unreadable")) {
      assert.ok(
        semanticLines[0].includes(`${lead} · last seen time unreadable`),
        `${caseId}: unreadable checking tooltip "${tooltip}"`,
      );
    } else {
      assert.match(
        semanticLines[0],
        new RegExp(`${lead} · last seen running (?:<1m|\\d+[dhm](?: \\d+[hm])?) ago`),
        `${caseId}: checking elapsed time in "${tooltip}"`,
      );
    }
  } else if (bobMark.badge === "check") {
    assert.match(semanticLines[0], / · [Rr]eview(?: · |$)/, `${caseId}: review phrase in "${tooltip}"`);
    if (machineName) assert.ok(semanticLines[0].includes(` · ${machineName}`), `${caseId}: machine`);
  } else if (bobMark.badge === "ask") {
    assert.ok(semanticLines[0].includes("Needs you"), `${caseId}: needs_you phrase`);
    if (machineName) assert.ok(semanticLines[0].includes(` · ${machineName}`), `${caseId}: machine`);
  } else if (bobMark.badge === "cross") {
    assert.match(semanticLines[0], / · [Ff]ailed(?: · |$)/, `${caseId}: failed phrase`);
    if (machineName) assert.ok(semanticLines[0].includes(` · ${machineName}`), `${caseId}: machine`);
  } else if (bobMark.badge === "ring") {
    const expectedWord = obsModel.state === "held" ? "Held" : "Queued";
    assert.ok(semanticLines[0].includes(expectedWord), `${caseId}: ${expectedWord} phrase`);
    if (machineName) assert.ok(semanticLines[0].includes(machineName), `${caseId}: machine`);
  }

  // Exact reason text from held/failed runs stays intact (with `::` sanitized to `:`).
  for (const part of bobLabel.split(" · ")) {
    if (part === "waiting for budget" || part === "launch failed" || part === "wait: budget") {
      assert.ok(normalizedObs.includes(part), `${caseId}: reason "${part}" in "${tooltip}"`);
    }
  }
}

// --- Planning marks (🔓 and 🔑) over whole vaults ---------------------------

// `vectorTasks` rows with the fields that the planning marks read.
function planningTasks(notes) {
  return vectorTasks(notes).map((task) => {
    const line = notes[task.path].split("\n")[task.lineNumber].trimEnd();
    const field = (name) => (new RegExp(`\\[${name}:: *([^\\]]+)\\]`).exec(line) || [])[1] || null;
    const block = /\s\^([A-Za-z0-9-]+)$/.exec(line);
    return {
      ...task,
      blockLink: block ? ` ^${block[1]}` : "",
      description: line.replace(/^\s*[-*+] \[.\] /, ""),
      dependsOn: (field("dependsOn") || "").split(",").map((id) => id.trim()).filter(Boolean),
      doneDate: field("completion"),
      tags: line.match(/#[A-Za-z0-9_/-]+/g) || [],
    };
  });
}

// What the plugin draws on the daily note's ledger, in Bob's `link_marks` shape.
function planningLinkMarks(testCase) {
  const { now, daily } = vectors.walks_defaults;
  const today = now.slice(0, 10);
  const tasks = planningTasks(testCase.notes);
  const ledger = testCase.notes[daily] || "";
  const index = h.unblockedGlyphIndex(tasks);
  const rows = new Map();
  const add = (entry, kind, text, label) => {
    const { order, place } = catalog.marks.find((mark) => mark.kind === kind);
    const linked = h.unblockedGlyphLinkedTask(index, entry.target, entry.blockId, daily);
    if (!rows.has(entry.line)) {
      rows.set(entry.line, {
        ledger_line: entry.line + 1,
        path: linked.path,
        block_id: entry.blockId,
        marks: [],
      });
    }
    rows.get(entry.line).marks.push({ kind, place, order, text, label });
  };
  for (const entry of h.unblockedTodayLinks(ledger, tasks, today, { dailyPath: daily })) {
    add(entry, "unblocked", h.UNBLOCKED_GLYPH_TEXT, h.unblockedGlyphTooltip(entry.unblockedBy));
  }
  const memo = { tasks, dateText: today };
  for (const entry of h.freesMarkLinks(ledger, memo, today, { dailyPath: daily })) {
    add(entry, "frees", `${h.FREES_MARK_KEY} ${entry.count}`, h.freesMarkTooltip(entry));
  }
  return [...rows.values()].sort((a, b) => a.ledger_line - b.ledger_line);
}

// --- Daily Task Link widget discovery from `src/fragments.json` ------------

function stripJsComments(source) {
  return String(source || "")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:\\])\/\/[^\n]*/g, "$1");
}

function readLedgerFragments() {
  const names = JSON.parse(fs.readFileSync(path.join(LEDGER_SRC, "fragments.json"), "utf8"));
  return names.map((name) => ({
    name,
    source: fs.readFileSync(path.join(LEDGER_SRC, name), "utf8"),
  }));
}

// Primitive recognizers of dedicated daily Pomodoro Task Link rows.
const LEDGER_LINK_SEED_SCANNERS = Object.freeze([
  "taskLinkMarkIsLedgerTaskLinkLine",
  "taskLinkMarkLedgerBodyIsDedicated",
  "progressMarkMatchFromBody",
  "progressMarkLinks",
  "linksForProgressMarks",
]);

// Shared document-context builders that expose BOTH `.eligible()` (prose-only,
// skips ledger rows) and `.ledger()` (ledger-only), or hold lazy caches. They
// must not taint callers that never ask for ledger rows.
const LEDGER_INFRA_FUNCTIONS = new Set([
  "taskLinkMarkDocContext",
  "taskLinkMarkLiveDocModel",
  "taskLinkMarkDocModelFor",
  "editorDocumentFacts",
]);

function extractTopLevelFunctions(cleanedSources) {
  const bodies = new Map();
  for (const { source } of cleanedSources) {
    const matcher = /(?:^|\n)function\s+([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*\{/g;
    let match = matcher.exec(source);
    while (match !== null) {
      const fnName = match[1];
      let depth = 1;
      let cursor = match.index + match[0].length;
      while (cursor < source.length && depth > 0) {
        if (source[cursor] === "{") depth += 1;
        else if (source[cursor] === "}") depth -= 1;
        cursor += 1;
      }
      bodies.set(fnName, source.slice(match.index + match[0].length, cursor));
      match = matcher.exec(source);
    }
  }
  return bodies;
}

function extractNumericConstants(cleanedSources) {
  const constants = new Map();
  for (const { source } of cleanedSources) {
    const matcher = /\bconst\s+([A-Z][A-Z0-9_]*)\s*=\s*(-?\d+(?:\.\d+)?)\s*;/g;
    let match = matcher.exec(source);
    while (match !== null) {
      constants.set(match[1], Number(match[2]));
      match = matcher.exec(source);
    }
  }
  return constants;
}

function resolveSideExpression(expr, constants) {
  if (!expr) return null;
  const trimmed = String(expr).trim();
  if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) return Number(trimmed);
  if (constants.has(trimmed)) return constants.get(trimmed);
  return null;
}

// Discover every Live Preview widget provider and Reading-view post-processor
// in `fragments` (`[{ name, source }]`) that draws a mark on daily Pomodoro
// Task Link rows.
function discoverDailyTaskLinkRenderers(fragments) {
  const cleaned = fragments.map(({ name, source }) => ({
    name,
    source: stripJsComments(source),
  }));
  const fnBodies = extractTopLevelFunctions(cleaned);
  const numericConstants = extractNumericConstants(cleaned);

  // Transitive closure of helper functions that scan daily ledger Task Links.
  const ledgerScanners = new Set(LEDGER_LINK_SEED_SCANNERS);
  let changed = true;
  while (changed) {
    changed = false;
    for (const [fnName, body] of fnBodies) {
      if (ledgerScanners.has(fnName) || LEDGER_INFRA_FUNCTIONS.has(fnName)) continue;
      const callsSeed = [...ledgerScanners].some((scanner) =>
        new RegExp(`\\b${scanner}\\s*\\(`).test(body),
      );
      const scansPomodoroLinksDirectly =
        (/\bplanSectionRange\s*\(/.test(body) || /\btodayEachOpenEntry\s*\(/.test(body)) &&
        (/\btodayWikilinkTokens\s*\(/.test(body) || /\btaskLinkMarkSpans\s*\(/.test(body));
      if (callsSeed || scansPomodoroLinksDirectly) {
        ledgerScanners.add(fnName);
        changed = true;
      }
    }
  }

  const livePreview = new Map();
  const reading = new Set();

  for (const { name, source } of cleaned) {
    // 1. Live Preview provider: constructs Decoration.widget(...) and selects
    //    daily Pomodoro Task Link rows directly or via a ledger scanner.
    if (/\bDecoration\.widget\s*\(/.test(source)) {
      const usesLedger =
        /\.\s*ledger\s*\(/.test(source) ||
        [...ledgerScanners].some((scanner) => new RegExp(`\\b${scanner}\\s*\\(`).test(source)) ||
        ((/\bplanSectionRange\s*\(/.test(source) || /\btodayEachOpenEntry\s*\(/.test(source)) &&
          (/\btodayWikilinkTokens\s*\(/.test(source) || /\btaskLinkMarkSpans\s*\(/.test(source)));
      if (usesLedger) {
        const widgetMatch = /\bnew\s+([A-Z]\w*Widget)\b/.exec(source);
        const sideMatch = /\bDecoration\.widget\s*\([\s\S]{0,400}?\bside\s*:\s*([^,}\n]+)/.exec(
          source,
        );
        const sideExpr = sideMatch ? sideMatch[1].trim() : null;
        livePreview.set(name, {
          name,
          widget: widgetMatch ? widgetMatch[1] : null,
          sideExpr,
          side: resolveSideExpression(sideExpr, numericConstants),
        });
      }
    }

    // 2. Reading-view provider: renders/sweeps/paints Reading DOM with
    //    insertBefore(...) and accepts daily ledger Task Link rows. Excludes
    //    exclusion-only definitions (`taskLinkMarkReadingIsLedgerRow` /
    //    `taskLinkMarkReadingIsExcluded` in the ring renderer, which skips
    //    ledger rows).
    const isReadingRenderer =
      /\b(?:render|sweep|paint)[A-Za-z0-9_]*(?:In|ReadingView|ReadingLink)\s*\(/.test(source) &&
      /\binsertBefore\s*\(/.test(source);
    if (isReadingRenderer) {
      const withoutExclusionDefs = source
        .replace(/\btaskLinkMarkReadingIsLedgerRow\s*\([^)]*\)\s*\{[\s\S]*?\n  \}/g, "")
        .replace(/\btaskLinkMarkReadingIsExcluded\s*\([^)]*\)\s*\{[\s\S]*?\n  \}/g, "");
      const usesLedgerReading =
        /\bprogressMarkReadingContext\s*\(/.test(withoutExclusionDefs) ||
        /\btaskLinkMarkReadingIsLedgerRow\s*\(/.test(withoutExclusionDefs) ||
        /\btaskLinkAgentMarkReadingIsExcluded\s*\(/.test(withoutExclusionDefs);
      if (usesLedgerReading) {
        reading.add(name);
      }
    }
  }

  return { livePreview, reading, ledgerScanners };
}

function assertCatalogMatchesDiscoveredRenderers(catalogData, discovered) {
  const catalogLive = new Set();
  const catalogReading = new Set();
  for (const mark of catalogData.marks) {
    if (mark.renderers && mark.renderers.live_preview) {
      catalogLive.add(mark.renderers.live_preview);
    }
    if (mark.renderers && mark.renderers.reading) {
      catalogReading.add(mark.renderers.reading);
    }
  }

  const unlistedLive = [...discovered.livePreview.keys()].filter((name) => !catalogLive.has(name));
  const unlistedReading = [...discovered.reading].filter((name) => !catalogReading.has(name));
  const staleLive = [...catalogLive].filter((name) => !discovered.livePreview.has(name));
  const staleReading = [...catalogReading].filter((name) => !discovered.reading.has(name));

  const problems = [];
  if (unlistedLive.length || unlistedReading.length) {
    const unlisted = [...unlistedLive, ...unlistedReading];
    problems.push(
      `Unlisted daily Task Link renderer(s): ${unlisted.join(", ")}. ` +
        `Every daily Task Link mark must be added to bob-cli's ` +
        `tests/fixtures/task_link_marks/catalog.json (and copied byte-for-byte to ` +
        `bob-plugins), classified as "drawn", "later", or "no" (with a reason) on ` +
        `each capture panel surface (agenda, previews, and pickers), and documented ` +
        `in docs/task-link-marks.md.`,
    );
  }
  if (staleLive.length) {
    problems.push(
      `Catalog lists Live Preview renderer(s) not discovered as daily Task Link widgets: ${staleLive.join(", ")}`,
    );
  }
  if (staleReading.length) {
    problems.push(
      `Catalog lists Reading renderer(s) not discovered as daily Task Link providers: ${staleReading.join(", ")}`,
    );
  }

  if (problems.length) {
    throw new Error(problems.join("\n"));
  }
}

// --- Minimal fake DOM for Reading-view draw-order verification -------------

class MiniNode {
  constructor(tagName, ownerDocument, attrs = {}) {
    this.nodeType = 1;
    this.tagName = String(tagName || "SPAN").toUpperCase();
    this.nodeName = this.tagName;
    this.ownerDocument = ownerDocument;
    this.parentNode = null;
    this.childNodes = [];
    this.attrs = {};
    this.dataset = {};
    this.isConnected = true;
    this._text = "";
    for (const [k, v] of Object.entries(attrs)) this.setAttribute(k, v);
  }
  get className() {
    return this.attrs.class || "";
  }
  set className(value) {
    this.attrs.class = String(value || "");
  }
  get classList() {
    return {
      contains: (name) => this.className.split(/\s+/).includes(name),
      add: (name) => {
        const list = this.className.split(/\s+/).filter(Boolean);
        if (!list.includes(name)) list.push(name);
        this.className = list.join(" ");
      },
    };
  }
  get firstChild() {
    return this.childNodes[0] || null;
  }
  get nextSibling() {
    if (!this.parentNode) return null;
    const list = this.parentNode.childNodes;
    const index = list.indexOf(this);
    return index >= 0 && index + 1 < list.length ? list[index + 1] : null;
  }
  get previousSibling() {
    if (!this.parentNode) return null;
    const list = this.parentNode.childNodes;
    const index = list.indexOf(this);
    return index > 0 ? list[index - 1] : null;
  }
  get textContent() {
    if (this.childNodes.length) {
      return this.childNodes
        .map((c) => (c.nodeType === 3 ? c.nodeValue : c.textContent))
        .join("");
    }
    return this._text;
  }
  set textContent(value) {
    this._text = String(value ?? "");
    this.childNodes = [];
  }
  getAttribute(name) {
    return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null;
  }
  setAttribute(name, value) {
    this.attrs[name] = String(value);
  }
  removeAttribute(name) {
    delete this.attrs[name];
  }
  addEventListener() {}
  removeEventListener() {}
  remove() {
    if (this.parentNode) this.parentNode.removeChild(this);
  }
  appendChild(child) {
    return this.insertBefore(child, null);
  }
  insertBefore(child, ref) {
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    if (!ref) {
      this.childNodes.push(child);
      return child;
    }
    const at = this.childNodes.indexOf(ref);
    if (at === -1) this.childNodes.push(child);
    else this.childNodes.splice(at, 0, child);
    return child;
  }
  removeChild(child) {
    const at = this.childNodes.indexOf(child);
    if (at !== -1) this.childNodes.splice(at, 1);
    child.parentNode = null;
    return child;
  }
  contains(node) {
    let current = node;
    while (current) {
      if (current === this) return true;
      current = current.parentNode;
    }
    return false;
  }
  matches(selector) {
    for (const part of String(selector).split(",").map((s) => s.trim())) {
      if (part === "li") {
        if (this.tagName === "LI") return true;
      } else if (part === "a.internal-link") {
        if (this.tagName === "A" && this.classList.contains("internal-link")) return true;
      } else if (part.startsWith(".")) {
        const classes = part.slice(1).split(".");
        if (classes.every((c) => this.classList.contains(c))) return true;
      } else if (/^h[1-6]$/i.test(part)) {
        if (this.tagName === part.toUpperCase()) return true;
      }
    }
    return false;
  }
  closest(selector) {
    let current = this;
    while (current) {
      if (current.nodeType === 1 && current.matches(selector)) return current;
      current = current.parentNode;
    }
    return null;
  }
  querySelectorAll(selector) {
    const out = [];
    const walk = (node) => {
      for (const child of node.childNodes || []) {
        if (child.nodeType !== 1) continue;
        if (child.matches(selector)) out.push(child);
        walk(child);
      }
    };
    walk(this);
    return out;
  }
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }
}

class MiniText {
  constructor(value, ownerDocument) {
    this.nodeType = 3;
    this.nodeValue = String(value);
    this.textContent = String(value);
    this.ownerDocument = ownerDocument;
    this.parentNode = null;
  }
  get nextSibling() {
    if (!this.parentNode) return null;
    const list = this.parentNode.childNodes;
    const index = list.indexOf(this);
    return index >= 0 && index + 1 < list.length ? list[index + 1] : null;
  }
  get previousSibling() {
    if (!this.parentNode) return null;
    const list = this.parentNode.childNodes;
    const index = list.indexOf(this);
    return index > 0 ? list[index - 1] : null;
  }
}

function makeMiniDoc() {
  const doc = {
    createElement: (tag) => new MiniNode(tag, doc),
    createTextNode: (value) => new MiniText(value, doc),
  };
  return doc;
}

function makeReadingRow({ targetHref, targetText }) {
  const doc = makeMiniDoc();
  const root = doc.createElement("div");
  root.setAttribute("class", "markdown-preview-view");
  const h2 = doc.createElement("h2");
  h2.textContent = "Pomodoros";
  root.appendChild(h2);
  const topUl = doc.createElement("ul");
  root.appendChild(topUl);
  const entryLi = doc.createElement("li");
  entryLi.setAttribute("data-task", " ");
  entryLi.appendChild(doc.createTextNode("() — BUILD"));
  topUl.appendChild(entryLi);
  const subUl = doc.createElement("ul");
  entryLi.appendChild(subUl);
  const linkLi = doc.createElement("li");
  subUl.appendChild(linkLi);
  const anchor = doc.createElement("a");
  anchor.setAttribute("class", "internal-link");
  anchor.setAttribute("data-href", targetHref);
  anchor.setAttribute("href", targetHref);
  anchor.textContent = targetText;
  linkLi.appendChild(anchor);
  return { doc, root, linkLi, anchor };
}

function rowMarkClasses(linkLi, knownHosts) {
  const out = [];
  for (const child of linkLi.childNodes) {
    if (child.nodeType !== 1) continue;
    const classes = child.className.split(/\s+/).filter(Boolean);
    if (child.tagName === "A" && classes.includes("internal-link")) {
      out.push("internal-link");
      continue;
    }
    const host = classes.find((name) => knownHosts.has(name));
    if (host) out.push(host);
  }
  return out;
}

// ===========================================================================
// 1. Canonical-copy and catalog schema checks
// ===========================================================================

test("task_link_marks fixture copies match bob-cli byte for byte", { skip: BOB_CLI_SKIP }, () => {
  for (const name of ["catalog.json", "vectors.json"]) {
    const copy = fs.readFileSync(path.join(FIXTURE_DIR, name));
    const canonical = fs.readFileSync(bobCliFixturePath("task_link_marks", name));
    assert.ok(copy.equals(canonical), `${name} must match bob-cli byte for byte`);
  }
});

test("catalog.json is strictly ordered and classifies every surface", () => {
  assert.equal(catalog.schema_version, 1);
  assert.equal(catalog.plugin, "bob-ledger-tools");
  assert.ok(Array.isArray(catalog.marks) && catalog.marks.length > 0);
  let previousOrder = -Infinity;
  for (const mark of catalog.marks) {
    assert.ok(
      Number.isInteger(mark.order) && mark.order > previousOrder,
      `${mark.kind}: strictly ascending order`,
    );
    previousOrder = mark.order;
    assert.ok(mark.place === "before" || mark.place === "after", `${mark.kind}: valid place`);
    assert.ok(typeof mark.host === "string" && mark.host.startsWith("bob-"), `${mark.kind}: host`);
    for (const surface of SURFACES) {
      const spec = mark.surfaces && mark.surfaces[surface];
      assert.ok(spec, `${mark.kind} classifies ${surface}`);
      if (spec.draw === "drawn") {
        assert.ok(typeof spec.from === "string" && spec.from.length > 0, `${mark.kind}.${surface}.from`);
      } else {
        assert.ok(spec.draw === "later" || spec.draw === "no", `${mark.kind}.${surface}.draw`);
        assert.ok(
          typeof spec.reason === "string" && spec.reason.trim().endsWith("."),
          `${mark.kind}.${surface}.reason`,
        );
      }
    }
  }
});

// ===========================================================================
// 2. Shared vectors through the plugin resolver and taskLinkAgentMarkModel
// ===========================================================================

test("every vectors.json case matches bob-ledger-tools on winner, state, pip, tones, machine, color, and tooltip", () => {
  assert.equal(vectors.schema_version, 1);
  assert.ok(vectors.cases.length >= 50);

  for (const testCase of vectors.cases) {
    const id = testCase.id;
    const expected = testCase.expect;
    const expectedAgentMark = expected.marks.find((mark) => mark.kind === "agent") || null;

    // Run both the same-note live-doc resolver and the cross-note Tasks-memo resolver.
    const liveOut = evaluateAgentVector(testCase, { mode: "live" });
    const memoOut = evaluateAgentVector(testCase, { mode: "memo" });

    for (const [label, out] of [
      ["live", liveOut],
      ["memo", memoOut],
    ]) {
      const model = out.model;
      const gotWinner = model && model.agent ? model.agent.pathPart : null;
      const gotState = model ? model.state : null;
      assert.equal(gotWinner, expected.winner, `${id} (${label}): winner`);
      assert.equal(gotState, expected.state, `${id} (${label}): state`);
      assert.equal(Boolean(model), Boolean(expectedAgentMark), `${id} (${label}): agent mark presence`);

      if (!model) continue;

      assert.equal(model.pip || undefined, expectedAgentMark.badge, `${id} (${label}): pip`);

      const actualShape = TONE_TO_BOB_SHAPE[model.tone];
      assert.ok(actualShape, `${id} (${label}): known tone "${model.tone}"`);
      const expectedShape = {};
      for (const field of ["glyph", "badge", "tone", "badge_tone", "style"]) {
        if (expectedAgentMark[field] !== undefined) expectedShape[field] = expectedAgentMark[field];
      }
      assert.deepEqual(actualShape, expectedShape, `${id} (${label}): tone "${model.tone}" shape`);

      const gotText = model.machine ? `@${model.machine.name}` : undefined;
      const gotHue = model.machine && model.machine.color ? model.machine.color : undefined;
      const gotWarning = model.machine && model.machine.kind === "unknown" ? true : undefined;
      assert.equal(gotText, expectedAgentMark.text, `${id} (${label}): machine text`);
      assert.equal(gotHue, expectedAgentMark.hue, `${id} (${label}): machine hue`);
      assert.equal(gotWarning, expectedAgentMark.text_warning, `${id} (${label}): unknown machine warning`);

      assertTooltipMatches(id, expectedAgentMark, model);

      // Verify `then.at` exact millisecond boundary in Obsidian's live -> checking rule.
      if (expectedAgentMark.then) {
        const at = new Date(expectedAgentMark.then.at);
        const before = evaluateAgentVector(testCase, {
          nowOverride: new Date(at.getTime() - 1),
          mode: label,
        }).model;
        const after = evaluateAgentVector(testCase, { nowOverride: at, mode: label }).model;
        assert.equal(before.pip, expectedAgentMark.badge, `${id} (${label}): 1ms before then.at`);
        assert.equal(before.tone, "live", `${id} (${label}): still live 1ms before then.at`);
        assert.equal(after.pip, expectedAgentMark.then.badge, `${id} (${label}): at then.at`);
        assert.equal(after.tone, "checking", `${id} (${label}): checking at then.at`);
      }
    }

    // Also verify TODO counts on MK cases against the plugin's TODO scanner.
    const expectedTodo = expected.marks.find((mark) => mark.kind === "todo") || null;
    const rowKind = (testCase.row && testCase.row.kind) || vectors.defaults.row.kind;
    if (expectedTodo || id.startsWith("MK")) {
      const taskPath = testCase.task || vectors.defaults.task;
      const blockId = testCase.block_id || vectors.defaults.block_id;
      const scanned = h.taskTodosScan(testCase.notes[taskPath]);
      const record = scanned.find((task) => task.blockId === blockId) || null;
      if (rowKind === "picker") {
        assert.equal(expectedTodo, null, `${id}: picker omits todo`);
      } else if (expectedTodo) {
        assert.ok(record, `${id}: TODO record found`);
        const isArmedTaskRow = rowKind !== "ledger_link" && Boolean(record.armed);
        const pill = isArmedTaskRow ? h.taskTodoPillModel(record) : h.taskTodoLinkModel(record);
        assert.equal(pill.text, expectedTodo.text, `${id}: TODO pill text`);
      } else if (id === "MK4") {
        assert.equal(record && record.count ? record.count : 0, 0, `${id}: closed task has no TODO pill`);
      }
    }

    // Also verify off-clock chip wording on MK off-clock cases.
    const expectedOffClock = expected.marks.find((mark) => mark.kind === "off_clock") || null;
    if (expectedOffClock) {
      const taskPath = testCase.task || vectors.defaults.task;
      const blockId = testCase.block_id || vectors.defaults.block_id;
      const noteText = testCase.notes[taskPath];
      const fm = parseVectorFrontmatter(noteText);
      const taskLine = noteText.split("\n").find((line) => line.includes(`^${blockId}`)) || "";
      const hasTag = /#(?:off|untracked)\b/i.test(taskLine);
      const chip = h.offClockLinkChipModel({
        offClock: true,
        source: hasTag ? "off_tag" : fm.offclock === true ? "note" : null,
        note: taskPath,
        lineText: taskLine,
        blockId,
      });
      assert.ok(chip, `${id}: off-clock chip model`);
      assert.equal(chip.text, expectedOffClock.text, `${id}: off-clock text`);
      assert.equal(chip.tooltip, expectedOffClock.label, `${id}: off-clock tooltip`);
    }
  }
});

test("every walks_cases vault gives the plugin's own 🔓 and 🔑 the link_marks that bob walks reports", () => {
  assert.ok(vectors.walks_cases.length >= 32);
  for (const testCase of vectors.walks_cases) {
    assert.deepEqual(
      planningLinkMarks(testCase),
      testCase.expect.link_marks,
      `${testCase.id}: ${testCase.about}`,
    );
  }
});

// ===========================================================================
// 3. Discovery from src/fragments.json and catalog enforcement
// ===========================================================================

test("discovered daily Task Link widgets in src/fragments.json match catalog.json exactly", () => {
  const fragments = readLedgerFragments();
  const fragmentNames = new Set(fragments.map((f) => f.name));
  const combinedSource = fragments.map((f) => f.source).join("\n");

  for (const mark of catalog.marks) {
    assert.ok(
      fragmentNames.has(mark.renderers.live_preview),
      `${mark.kind}: live_preview ${mark.renderers.live_preview} is in fragments.json`,
    );
    if (mark.renderers.reading !== null) {
      assert.ok(
        fragmentNames.has(mark.renderers.reading),
        `${mark.kind}: reading ${mark.renderers.reading} is in fragments.json`,
      );
    }
    assert.ok(
      combinedSource.includes(mark.host),
      `${mark.kind}: host class "${mark.host}" appears in bob-ledger-tools source`,
    );
  }

  const discovered = discoverDailyTaskLinkRenderers(fragments);
  assertCatalogMatchesDiscoveredRenderers(catalog, discovered);
});

test("injecting an unlisted daily Task Link provider fails with surface classification instructions", () => {
  const baseFragments = readLedgerFragments();

  // Case A: unlisted Live Preview provider using `progressMarkLinks`.
  const injectedProgress = [
    ...baseFragments,
    {
      name: "292z-plugin-demo-ledger-badge.js",
      source: `
        class DemoLedgerBadgeMixin {
          buildDemoDecorations(view) {
            const links = progressMarkLinks(view.state.doc.toString());
            return Decoration.widget({ widget: new DemoLedgerBadgeWidget(), side: 5 });
          }
        }
      `,
    },
  ];
  assert.throws(
    () =>
      assertCatalogMatchesDiscoveredRenderers(
        catalog,
        discoverDailyTaskLinkRenderers(injectedProgress),
      ),
    (error) => {
      assert.match(error.message, /292z-plugin-demo-ledger-badge\.js/);
      assert.match(error.message, /catalog\.json/);
      assert.match(error.message, /agenda.*previews.*pickers/i);
      assert.match(error.message, /"drawn".*"later".*"no"/);
      return true;
    },
    "unlisted progressMarkLinks widget fails with classification instructions",
  );

  // Case B: unlisted Live Preview provider using `ctx.ledger(index)`.
  const injectedLedgerCtx = [
    ...baseFragments,
    {
      name: "292y-plugin-demo-ctx-ledger.js",
      source: `
        class DemoCtxLedgerMixin {
          buildDemoCtxDecorations(view) {
            if (!model.ctx.ledger(index)) return Decoration.none;
            return Decoration.widget({ widget: new DemoCtxWidget(), side: 6 });
          }
        }
      `,
    },
  ];
  assert.throws(
    () =>
      assertCatalogMatchesDiscoveredRenderers(
        catalog,
        discoverDailyTaskLinkRenderers(injectedLedgerCtx),
      ),
    (error) => {
      assert.match(error.message, /292y-plugin-demo-ctx-ledger\.js/);
      assert.match(error.message, /agenda.*previews.*pickers/i);
      return true;
    },
    "unlisted ctx.ledger widget fails with classification instructions",
  );

  // Case C: unlisted Reading-view provider using `progressMarkReadingContext`.
  const injectedReading = [
    ...baseFragments,
    {
      name: "292x-plugin-demo-ledger-reading.js",
      source: `
        class DemoLedgerReadingMixin {
          renderDemoMarksIn(el, ctx) {
            const context = this.progressMarkReadingContext(li, el);
            li.insertBefore(host, context.anchor);
          }
        }
      `,
    },
  ];
  assert.throws(
    () =>
      assertCatalogMatchesDiscoveredRenderers(
        catalog,
        discoverDailyTaskLinkRenderers(injectedReading),
      ),
    (error) => {
      assert.match(error.message, /292x-plugin-demo-ledger-reading\.js/);
      assert.match(error.message, /catalog\.json/);
      assert.match(error.message, /agenda.*previews.*pickers/i);
      return true;
    },
    "unlisted Reading provider fails with classification instructions",
  );

  // Case D: catalog listing a removed / stale renderer also fails.
  const staleCatalog = {
    ...catalog,
    marks: [
      ...catalog.marks,
      {
        ...catalog.marks[0],
        kind: "ghost_mark",
        order: 99,
        renderers: { live_preview: "999-missing-renderer.js", reading: null },
      },
    ],
  };
  assert.throws(
    () =>
      assertCatalogMatchesDiscoveredRenderers(
        staleCatalog,
        discoverDailyTaskLinkRenderers(baseFragments),
      ),
    /999-missing-renderer\.js/,
    "stale catalog entry fails",
  );
});

// ===========================================================================
// 4. Combined draw order: Live Preview and Reading view
// ===========================================================================

function todayStrings() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  const y = now.getFullYear();
  const m = pad(now.getMonth() + 1);
  const d = pad(now.getDate());
  return {
    iso: `${y}-${m}-${d}`,
    dailyPath: `${y}/${y}${m}${d}.md`,
    earlierHhmm: "00:00",
    earlierCompact: "0000",
  };
}

test("Live Preview widget sides and real builders match catalog.json draw order", () => {
  const fragments = readLedgerFragments();
  const discovered = discoverDailyTaskLinkRenderers(fragments);

  // 4a. Static side ordering across all discovered Live Preview providers.
  const beforeMarks = catalog.marks.filter((m) => m.place === "before");
  const afterMarks = catalog.marks.filter((m) => m.place === "after");
  const beforeSides = beforeMarks.map((m) => discovered.livePreview.get(m.renderers.live_preview).side);
  const afterSides = afterMarks.map((m) => discovered.livePreview.get(m.renderers.live_preview).side);

  for (const [kind, side] of beforeMarks.map((m, i) => [m.kind, beforeSides[i]])) {
    assert.equal(typeof side, "number", `${kind} has numeric Live Preview side`);
  }
  for (const [kind, side] of afterMarks.map((m, i) => [m.kind, afterSides[i]])) {
    assert.equal(typeof side, "number", `${kind} has numeric Live Preview side`);
  }
  // `event_time` and `woken` are mutually exclusive and share side -3; every other pair is strict.
  for (let i = 1; i < beforeSides.length; i += 1) {
    const pair = `${beforeMarks[i - 1].kind}/${beforeMarks[i].kind}`;
    if (pair === "event_time/woken") {
      assert.ok(beforeSides[i - 1] <= beforeSides[i], `${pair} side order`);
    } else {
      assert.ok(beforeSides[i - 1] < beforeSides[i], `${pair} strict side order`);
    }
  }
  for (let i = 1; i < afterSides.length; i += 1) {
    const pair = `${afterMarks[i - 1].kind}/${afterMarks[i].kind}`;
    assert.ok(afterSides[i - 1] < afterSides[i], `${pair} strict side order`);
  }

  // 4b. Dynamic Live Preview draw order through the real plugin builders +
  //     CodeMirror Decoration.set sorting for both an Event Task row and a
  //     Woken task row.
  const { iso: todayIso, dailyPath, earlierHhmm, earlierCompact } = todayStrings();
  const knownHosts = new Set(catalog.marks.map((m) => m.host));
  const dailyStem = path.basename(dailyPath, ".md");
  const agentPath = "agents/2026/agent-a.md";
  const agentFm = {
    agent: "agent-a",
    run: "run-1",
    origin: "dispatch",
    state: "review",
    state_since: `${todayIso}T00:01:00Z`,
    evidence: 1,
  };

  // Row A: same-note Event Task link (event_time, type, in_progress | agent, todo, unblocked, frees, keep_moving, off_clock).
  const eventTaskLine =
    `- [/] #task **0900-1000** Standup TODO: prep #off #MEET [[agents/2026/agent-a|🤖 agent-a]] [id:: ev1] [dependsOn:: pre1] ^ev1`;
  // Row B: woken non-event task link in project note `work_proj.md` (woken, type, in_progress | agent, todo, unblocked, frees, keep_moving, off_clock).
  const wokenTaskLine =
    `- [/] #task Ship TODO: docs #off #MEET [[agents/2026/agent-a|🤖 agent-a]] [id:: wk1] [dependsOn:: pre1] ^wk1`;
  const prereqLine = `- [x] #task Prereq [id:: pre1] ✅ ${todayIso} ^pre1`;
  const dependentLine = `- [ ] #task Followup [id:: dep1] [dependsOn:: ev1] ^dep1`;
  const dependentLine2 = `- [ ] #task Followup 2 [id:: dep2] [dependsOn:: wk1] ^dep2`;
  const nextTaskInPrj = `- [ ] #task Next up ^nxt`;

  const dailyContent = [
    "## Events",
    eventTaskLine,
    prereqLine,
    dependentLine,
    "## Snoozed",
    `- ~~**${earlierCompact}** [[work_proj#^wk1]]~~ · woke ${earlierHhmm}`,
    "## Pomodoros",
    "- [ ] () — BUILD",
    `\t- [[${dailyStem}#^ev1]]`,
    "\t- [[work_proj#^wk1]]",
    "",
  ].join("\n");

  const prjContent = [
    "---",
    'type: "[[project]]"',
    "status: wip",
    'parent: "[[work_parent]]"',
    "---",
    "- [ ] #task Root #prj ^prj",
    wokenTaskLine,
    dependentLine2,
    nextTaskInPrj,
    "",
  ].join("\n");

  const parentPrjContent = [
    "---",
    'type: "[[project]]"',
    "status: wip",
    'parent: "[[work_area]]"',
    "---",
    "",
  ].join("\n");

  const areaContent = ["---", 'type: "[[area]]"', "---", ""].join("\n");

  const files = {
    [dailyPath]: dailyContent,
    "work_proj.md": prjContent,
    "work_parent.md": parentPrjContent,
    "work_area.md": areaContent,
    [agentPath]: "---\nagent: agent-a\n---\n",
  };

  function cacheForNote(notePath, text) {
    const lines = text.split("\n");
    const blocks = {};
    const listItems = [];
    const tags = [];
    const headings = [];
    lines.forEach((line, idx) => {
      const hMatch = /^(#{1,6})\s+(.+)$/.exec(line);
      if (hMatch) headings.push({ heading: hMatch[2].trim(), level: hMatch[1].length, position: { start: { line: idx } } });
      const box = /^\s*[-*+]\s+\[(.)\]/.exec(line);
      if (box) listItems.push({ task: box[1], position: { start: { line: idx } } });
      if (line.includes("#task")) tags.push({ tag: "#task", position: { start: { line: idx } } });
      const bMatch = /\s\^([A-Za-z0-9-]+)\s*$/.exec(line);
      if (bMatch) blocks[bMatch[1]] = { id: `^${bMatch[1]}`, position: { start: { line: idx } } };
    });
    const frontmatter = notePath === agentPath ? agentFm : parseVectorFrontmatter(text);
    return { blocks, listItems, tags, headings, frontmatter };
  }

  const caches = new Map(Object.entries(files).map(([p, text]) => [p, cacheForNote(p, text)]));
  const allTasks = vectorTasks({ [dailyPath]: dailyContent, "work_proj.md": prjContent }).map((t) => {
    const done = /✅ (\d{4}-\d{2}-\d{2})/.exec(t.originalMarkdown);
    return {
      ...t,
      doneDate: done ? done[1] : null,
      dependsOn: /\[dependsOn:: ([^\]]+)\]/.exec(t.originalMarkdown)
        ? [/\[dependsOn:: ([^\]]+)\]/.exec(t.originalMarkdown)[1]]
        : [],
    };
  });
  const taskIndex = new Map();
  for (const t of allTasks) {
    const m = /\^([A-Za-z0-9-]+)\s*$/.exec(t.blockLink || "");
    if (m) taskIndex.set(`${t.path}\u0000${m[1]}`, t);
  }

  const plugin = makePlugin({
    app: {
      vault: {
        getAbstractFileByPath: (p) => (files[p] !== undefined ? { path: p, extension: "md" } : null),
        getMarkdownFiles: () => Object.keys(files).map((p) => ({ path: p, extension: "md" })),
      },
      metadataCache: {
        getFirstLinkpathDest: (linkpath, sourcePath) => {
          if (!linkpath) return { path: sourcePath, extension: "md" };
          const base = String(linkpath).replace(/\.md$/i, "");
          if (files[`${base}.md`] !== undefined) return { path: `${base}.md`, extension: "md" };
          const found = Object.keys(files).find(
            (p) => path.basename(p, ".md").toLowerCase() === base.toLowerCase(),
          );
          return found ? { path: found, extension: "md" } : null;
        },
        getCache: (p) => caches.get(p) || null,
        getFileCache: (file) => (file ? caches.get(file.path) || null : null),
      },
      workspace: { getLeavesOfType: () => [], events: [], trigger() {} },
      plugins: {
        plugins: {
          "obsidian-tasks-plugin": { apiV1: {}, getTasks: () => allTasks, cache: { tasks: allTasks } },
        },
      },
    },
  });

  // Enable all 10 daily Task Link marks and wire the pure caches.
  Object.assign(plugin, {
    eventLinkTimesEnabled: true,
    calendarEventsPaintEnabled: true,
    snoozeMarksEnabled: true,
    ledgerTypeMarksEnabled: true,
    progressMarksEnabled: true,
    agentChipsEnabled: true,
    taskTodoMarksEnabled: true,
    unblockedGlyphEnabled: true,
    freesMarksEnabled: true,
    keepMovingMarksEnabled: true,
    offClockLinkChipsEnabled: true,
    currentTodayDailyPath: () => dailyPath,
    pomodoroThemeTodayPath: () => dailyPath,
    dependencyTasksIndex: () => taskIndex,
    dependencyTasksDuplicateKeys: () => new Set(),
    freshnessEnsureMemo: () => ({ tasks: allTasks, dateText: todayIso, warm: true }),
    taskThemeSourceTextFor: (p) => (files[p] !== undefined ? files[p] : null),
    taskThemeRequestSourceText: () => {},
    taskTypeSources: () => ({
      vocab: {
        types: new Map([
          ["build", { key: "build", name: "BUILD", hue: "blue" }],
          ["meet", { key: "meet", name: "MEET", hue: "orange" }],
        ]),
      },
      exempt: ["PLAN"],
      inventory: [],
    }),
    taskTagIdentityForLine: (lineText) =>
      lineText.includes("#MEET") ? { type: "MEET", key: "meet", hue: "orange" } : null,
    questionTaskIsOfType: () => false,
    agentMachines: () => ({
      machines: [{ name: "athena", hosts: [], label: "home", color: "blue", key: null, gateway_url: null }],
      defaultName: "athena",
      invalid: false,
    }),
    agentWaitsOf: () => null,
    taskTodoFind: (notePath, { blockId }) => {
      const text = files[notePath];
      if (!text) return null;
      const record = h.taskTodosScan(text).find((r) => r.blockId === blockId);
      return record ? { record, request: null } : null;
    },
    pomodoroClockResolveTaskLineFrom: (item, sourcePath) => {
      const dest = plugin.app.metadataCache.getFirstLinkpathDest(item.pathPart, sourcePath);
      if (!dest) return null;
      const text = files[dest.path] || "";
      const line = text.split("\n").find((l) => l.includes(`^${item.blockId}`)) || null;
      return line ? { path: dest.path, lineText: line } : null;
    },
    pomodoroClockResolveLinkClockFrom: (_item, resolved) => ({
      offClock: true,
      source: "off_tag",
      note: resolved.path,
      lineText: resolved.lineText,
    }),
    ledgerTypeLineTextFor: (target, blockId, sourcePath) => {
      const dest = plugin.app.metadataCache.getFirstLinkpathDest(target, sourcePath);
      if (!dest) return null;
      return (files[dest.path] || "").split("\n").find((l) => l.includes(`^${blockId}`)) || null;
    },
    keepMovingMarkLoadConfig: () => ({
      keepMoving: true,
      linkUnblocked: true,
      successorLabels: [],
    }),
  });

  const view = makeView(dailyContent, undefined, { path: dailyPath, extension: "md" });
  const fakeDoc = makeMiniDoc();
  const prevDocument = globalThis.document;
  globalThis.document = fakeDoc;

  let sets;
  try {
    sets = [
      plugin.buildEventLinkTimeDecorations(view),
      plugin.buildSnoozeWokenPillDecorations(view),
      plugin.buildLedgerTypeMarkDecorations(view),
      plugin.buildProgressMarkDecorations(view),
      plugin.buildTaskLinkAgentMarkDecorations(view, "init"),
      plugin.buildTaskTodoLinkDecorations(view),
      plugin.buildUnblockedGlyphDecorations(view),
      plugin.buildFreesMarkDecorations(view),
      plugin.buildKeepMovingMarkDecorations(view),
      plugin.buildOffClockLinkChipDecorations(view),
    ];

    // Collect every Range from every builder and let real CodeMirror `Decoration.set`
    // sort them by `(pos, side)` exactly as Live Preview renders them.
    const allRanges = [];
    for (const set of sets) {
      if (!set || typeof set.between !== "function") continue;
      set.between(0, view.state.doc.length, (from, to, value) => {
        allRanges.push(value.range(from, to));
      });
    }
    const merged = Decoration.set(allRanges, true);

    const hostsOnLine = (lineNumber) => {
      const line = view.state.doc.line(lineNumber);
      const startLink = line.text.indexOf("[[");
      const endLink = line.text.indexOf("]]") + 2;
      const before = [];
      const after = [];
      merged.between(line.from, line.to, (from, _to, value) => {
        const dom = value.spec.widget.toDOM(view);
        const cls = String(dom && dom.getAttribute ? dom.getAttribute("class") || "" : "")
          .split(/\s+/)
          .find((name) => knownHosts.has(name));
        assert.ok(cls, `emitted widget has a catalog host class (line ${lineNumber})`);
        if (from === line.from + startLink) before.push(cls);
        else if (from === line.from + endLink) after.push(cls);
        else assert.fail(`unexpected widget offset ${from - line.from} on "${line.text}"`);
      });
      return [...before, "LINK", ...after];
    };

    const eventLineNo = dailyContent.split("\n").findIndex((l) => l.includes("#^ev1")) + 1;
    const wokenLineNo = dailyContent.split("\n").findIndex((l) => l.startsWith("\t- [[work_proj#^wk1]]")) + 1;

    // Event Task row (no `woken` since events cannot be snoozed; no `keep_moving`
    // since daily note is not a leaf project).
    const eventGot = hostsOnLine(eventLineNo);
    const eventWant = [
      ...beforeMarks.filter((m) => m.kind !== "woken").map((m) => m.host),
      "LINK",
      ...afterMarks.filter((m) => m.kind !== "keep_moving").map((m) => m.host),
    ];
    assert.deepEqual(eventGot, eventWant, "Live Preview combined draw order on Event Task row");

    // Woken project task row (no `event_time` since it is not an Event Task;
    // includes `keep_moving` since `prj/work.md` is a leaf project with a next task).
    const wokenGot = hostsOnLine(wokenLineNo);
    const wokenWant = [
      ...beforeMarks.filter((m) => m.kind !== "event_time").map((m) => m.host),
      "LINK",
      ...afterMarks.map((m) => m.host),
    ];
    assert.deepEqual(wokenGot, wokenWant, "Live Preview combined draw order on Woken project task row");
  } finally {
    globalThis.document = prevDocument;
  }
});

test("Reading view combined draw order matches catalog.json in both priority and reverse order", () => {
  const knownHosts = new Set(catalog.marks.map((m) => m.host));
  const beforeReading = catalog.marks.filter((m) => m.place === "before" && m.renderers.reading);
  const afterReading = catalog.marks.filter((m) => m.place === "after" && m.renderers.reading);

  // Use the real plugin Reading placement helpers for every Reading renderer.
  const plugin = makePlugin();

  function runReadingPlacement(variant, reverseOrder) {
    const { doc, linkLi, anchor } = makeReadingRow({
      targetHref: variant === "event" ? "20261229#^ev1" : "prj/work#^wk1",
      targetText: variant === "event" ? "20261229 > ^ev1" : "prj/work > ^wk1",
    });

    const steps = [
      {
        priority: 50,
        name: "in_progress",
        run: () => {
          const host = h.buildProgressMarkElement(doc, "id1");
          linkLi.insertBefore(host, anchor);
        },
      },
      {
        priority: 50,
        name: "unblocked",
        run: () => {
          const host = h.buildUnblockedGlyphElement(doc, "Unblocked by Prereq");
          let insertAt = anchor.nextSibling || null;
          if (h.taskLinkAgentMarkReadingIsHost(insertAt)) insertAt = insertAt.nextSibling || null;
          if (insertAt && insertAt.classList && insertAt.classList.contains("bob-todo-pill")) {
            insertAt = insertAt.nextSibling || null;
          }
          linkLi.insertBefore(host, insertAt);
        },
      },
      {
        priority: 56,
        name: variant === "event" ? "event_time" : "woken",
        run: () => {
          if (variant === "event") {
            const host = doc.createElement("span");
            host.setAttribute("class", "bob-event-link-time bob-calendar-event-time-wrap");
            plugin.eventLinkTimeReadingPlace(anchor, host);
          } else {
            const host = doc.createElement("span");
            host.setAttribute("class", "bob-snooze-woke bob-snooze-woke--fresh");
            plugin.snoozeWokenPillReadingPlace(anchor, host);
          }
        },
      },
      {
        priority: 56,
        name: "agent",
        run: () => {
          const host = doc.createElement("span");
          host.setAttribute("class", "bob-task-link-agent");
          anchor.parentNode.insertBefore(host, anchor.nextSibling || null);
        },
      },
      {
        priority: 57,
        name: "todo",
        run: () => {
          let after = anchor;
          while (h.taskLinkAgentMarkReadingIsHost(after.nextSibling)) after = after.nextSibling;
          const pill = doc.createElement("span");
          pill.setAttribute("class", "bob-todo-pill is-link");
          after.parentNode.insertBefore(pill, after.nextSibling || null);
        },
      },
      {
        priority: 60,
        name: "frees",
        run: () => {
          const host = h.buildFreesMarkElement(doc, { count: 1, blockId: "id1", titles: ["Next"] });
          const after = plugin.freesMarkReadingInsertAfter(anchor);
          after.parentNode.insertBefore(host, after.nextSibling || null);
        },
      },
      {
        priority: 61,
        name: "off_clock",
        run: () => {
          const host = h.buildOffClockLinkChipElement(doc, {
            text: "off",
            source: "off_tag",
            blockId: "id1",
            tooltip: "Off-clock · tagged #off",
          });
          const after = plugin.offClockLinkChipReadingInsertAfter(anchor);
          after.parentNode.insertBefore(host, after.nextSibling || null);
        },
      },
      {
        priority: 63,
        name: "keep_moving",
        run: () => {
          const host = h.buildKeepMovingMarkElement(doc, {
            count: 1,
            blockId: "id1",
            projectPath: "prj/work.md",
            projectName: "work",
            titles: ["Next up"],
          });
          const after = plugin.keepMovingMarkReadingInsertAfter(anchor);
          after.parentNode.insertBefore(host, after.nextSibling || null);
        },
      },
    ];

    const ordered = reverseOrder ? steps.slice().reverse() : steps;
    for (const step of ordered) step.run();
    return rowMarkClasses(linkLi, knownHosts);
  }

  for (const variant of ["event", "woken"]) {
    const excludeKind = variant === "event" ? "woken" : "event_time";
    const expected = [
      ...beforeReading.filter((m) => m.kind !== excludeKind).map((m) => m.host),
      "internal-link",
      ...afterReading.map((m) => m.host),
    ];
    assert.deepEqual(
      runReadingPlacement(variant, false),
      expected,
      `Reading view (${variant}) priority order matches catalog`,
    );
    assert.deepEqual(
      runReadingPlacement(variant, true),
      expected,
      `Reading view (${variant}) reverse order matches catalog`,
    );
  }
});
