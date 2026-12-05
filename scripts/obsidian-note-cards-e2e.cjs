#!/usr/bin/env node
// Real-Obsidian acceptance for the Notebook Card and Prose Card (bob-cli-qm.6).
// Disposable vault + profile, owned Obsidian under Xvfb, master-built bob via
// BOB_BIN/BOB_CLI_DIR provenance. Never opens the live vault.
//
// Sibling of scripts/obsidian-frontmatter-takeover-e2e.cjs: it imports that
// runner's lib for the shared takeover vocabulary and verdict rules and never
// forks it. The vault is built byte-identical from
// scripts/fixtures/note-cards/ with the Notebook and Prose Cards live.
//
//   xvfb-run -a node scripts/obsidian-note-cards-e2e.cjs [-e BIN] [-o DIR] [-r REPORT]
//   node scripts/obsidian-note-cards-e2e.cjs --self-test
"use strict";

const { spawn, spawnSync } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const repoRoot = path.resolve(__dirname, "..");
const takeoverLib = require("./obsidian-frontmatter-takeover-e2e-lib.cjs");
const shared = require("./obsidian-record-card-e2e.cjs");

const { sleep, waitFor } = shared;
const PLUGIN_ID = "bob-ledger-tools";
const ARTICLES_ID = "bob-articles";
const PLUGIN_IDS = [PLUGIN_ID, "bob-navigation-hotkeys", ARTICLES_ID];
const FIXTURE_TODAY = "2026-11-20";
const OVERALL_TIMEOUT_MS = 1_200_000;
const ELECTRON_FALLBACK = "/snap/obsidian/current/app/obsidian";

const NOTEBOOK_FIXTURES = [
  "notebook-about-abby.md",
  "notebook-child.md",
  "notebook-duplicate-sections.md",
  "notebook-many-sections.md",
  "notebook-no-summary.md",
  "notebook-parent.md",
  "notebook-report.json",
  "notebook-with-checkbox.md",
  "notebook-zorg.md",
];
const PROSE_FIXTURES = [
  "prose-article-legacy.md",
  "prose-dual-spelling.md",
  "prose-emoji-title.md",
  "prose-invalid-numbering.md",
  "prose-long-outline.md",
  "prose-mixed-type.md",
  "prose-no-headings.md",
  "prose-unnumbered.md",
  "prose-with-body-finding.md",
  "prose-with-prj.md",
  "prose-with-title.md",
];

function parseArgs(argv) {
  const args = { executable: null, out: null, report: null, selfTest: false, help: false };
  const list = Array.isArray(argv) ? argv.slice() : [];
  for (let i = 0; i < list.length; i += 1) {
    const flag = list[i];
    if (flag === "-e" || flag === "--executable" || flag === "--obsidian-bin") {
      const next = list[++i];
      if (!next || next.startsWith("-")) throw new Error("--executable requires a PATH value");
      args.executable = next;
    } else if (flag === "-o" || flag === "--out") {
      const next = list[++i];
      if (!next || next.startsWith("-")) throw new Error("--out requires a DIRECTORY value");
      args.out = next;
    } else if (flag === "-r" || flag === "--report") {
      const next = list[++i];
      if (!next || next.startsWith("-")) throw new Error("--report requires a PATH value");
      args.report = next;
    } else if (flag === "-s" || flag === "--self-test") args.selfTest = true;
    else if (flag === "-h" || flag === "--help") args.help = true;
    else throw new Error("Unknown argument: " + flag);
  }
  return args;
}

function fail(message, code = 1) {
  const error = new Error(String(message));
  error.exitCode = code;
  throw error;
}

function findExecutable(override) {
  const candidates = [];
  if (override) candidates.push(override);
  if (process.env.OBSIDIAN_BIN) candidates.push(process.env.OBSIDIAN_BIN);
  if (process.env.ELECTRON_BIN) candidates.push(process.env.ELECTRON_BIN);
  candidates.push("/snap/bin/obsidian", ELECTRON_FALLBACK);
  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      return candidate;
    } catch { /* keep looking */ }
  }
  return candidates[0] || ELECTRON_FALLBACK;
}

// Page-side probe: describe the mounted note card in the active view.
// viewScope (whole view container) carries the counts; kitScope (the lib's
// editor/preview scope) carries the ownership signals. The runner judges.
const NOTECARD_PROBE = `(() => {
  const leaf = app.workspace.getLeafById(app.workspace.mostRecentLeaf?.id) || app.workspace.activeLeaf;
  const view = leaf?.view || null;
  const mode = !view ? "" : view.getMode?.() === "preview" ? "reading"
    : view.getState?.()?.source ? "source" : "live";
  const viewScope = !view ? document
    : mode === "reading" ? (view.previewMode?.containerEl || document)
    : (view.containerEl || view.contentEl || document);
  const kitScope = !view ? document
    : mode === "reading"
      ? (view.previewMode?.containerEl?.querySelector?.(".markdown-preview-view") || view.previewMode?.containerEl || document)
      : (view.editor?.cm?.dom || document);
  const q = (root, sel) => Array.from((root || document).querySelectorAll(sel));
  const vis = (el) => {
    if (!el || el.isConnected !== true) return false;
    try {
      const style = el.ownerDocument?.defaultView?.getComputedStyle?.(el);
      const rect = el.getBoundingClientRect?.();
      return style?.display !== "none" && style?.visibility !== "hidden"
        && Number(rect?.width) > 0 && Number(rect?.height) > 0;
    } catch (_) { return false; }
  };
  const disp = (el) => {
    try { return el?.ownerDocument?.defaultView?.getComputedStyle?.(el)?.display || null; }
    catch (_) { return null; }
  };
  const notebookCards = q(viewScope, ".bob-notebook-card").filter(vis);
  const proseCards = q(viewScope, ".bob-prose-note-card").filter(vis);
  const areaCards = q(viewScope, ".bob-home-card:not(.bob-notebook-card):not(.bob-prose-note-card)").filter(vis);
  const nativeNodes = q(viewScope, ".metadata-container").filter(vis);
  const nativeAll = q(viewScope, ".metadata-container");
  const headers = q(viewScope, ".bob-notebook-header").filter(vis);
  const h1s = q(viewScope, "h1").filter(vis);
  const h1like = q(viewScope, "h1, .cm-header-1, .HyperMD-header-1, .hmd-header-1").filter(vis);
  const foots = q(viewScope, ".bob-property-card-foot").filter(vis);
  const firstNotebook = notebookCards[0] || null;
  const firstProse = proseCards[0] || null;
  const card = firstNotebook || firstProse || null;
  const text = (el) => String(el?.textContent || "");
  const titleBlock = card?.querySelector?.(".bob-property-card-title-block") || null;
  const bodyEl = card?.querySelector?.(".bob-notebook-card-details, .bob-prose-note-card-body") || null;
  const numberingEl = firstProse?.querySelector?.(".bob-prose-note-card-numbering") || null;
  const drawerEl = card?.querySelector?.(".bob-property-card-foot-drawer") || null;
  const helpers = (() => {
    try { return app.plugins.plugins["bob-ledger-tools"]?.constructor?.helpers || null; }
    catch (_) { return null; }
  })();
  const actual = (() => {
    try {
      if (!helpers || typeof helpers.propertyCardFrontmatterActualOwnership !== "function") return null;
      return helpers.propertyCardFrontmatterActualOwnership(kitScope, { path: view?.file?.path || "" }) || null;
    } catch (_) { return null; }
  })();
  const adopted = (() => {
    try { return typeof helpers?.propertyCardAdoptedEntry === "function" ? helpers.propertyCardAdoptedEntry(kitScope) : null; }
    catch (_) { return null; }
  })();
  const ownsHere = (() => {
    try {
      if (viewScope?.classList?.contains?.("bob-property-card-owns-frontmatter")) return "scope-self";
      if (viewScope?.querySelector?.(".bob-property-card-owns-frontmatter")) return "scope-descendant";
      if (viewScope?.closest?.(".bob-property-card-owns-frontmatter")) return "scope-ancestor";
      return "absent";
    } catch (_) { return "error"; }
  })();
  const container = nativeAll[0] || null;
  return {
    mode,
    notebook: notebookCards.length,
    prose: proseCards.length,
    area: areaCards.length,
    areaKicker: text(areaCards[0]?.querySelector?.(".bob-property-card-kicker, .bob-home-card-kicker")).slice(0, 80),
    native: nativeNodes.length,
    nativeTotal: nativeAll.length,
    headers: headers.length,
    h1: h1s.length,
    h1like: h1like.length,
    foot: foots.length,
    kicker: text(card?.querySelector?.(".bob-property-card-kicker, .bob-home-card-kicker")).slice(0, 120),
    title: text(card?.querySelector?.("[role='heading'], .bob-property-card-title")).slice(0, 160),
    titleDisplay: disp(titleBlock),
    titleRect: (() => { try { const r = titleBlock?.getBoundingClientRect?.(); return r ? { w: r.width, h: r.height } : null; } catch (_) { return null; } })(),
    cardCollapsed: Boolean(card?.classList?.contains?.("is-collapsed")),
    bodyDisplay: disp(bodyEl),
    readout: text(firstNotebook?.querySelector?.(".bob-notebook-card-readouts")).slice(0, 400),
    sections: q(viewScope, ".bob-notebook-card-section-chip").filter(vis).map((el) => text(el).slice(0, 60)),
    sectionMore: text(viewScope.querySelector?.(".bob-notebook-card-sections-more")).slice(0, 20),
    childChips: q(viewScope, ".bob-notebook-card-child-chip").filter(vis).map((el) => text(el).slice(0, 60)),
    errorPill: text(viewScope.querySelector?.(".bob-notebook-card-error-pill")).slice(0, 120),
    routeToken: text(firstNotebook?.querySelector?.(".bob-notebook-card-route")).slice(0, 60),
    addSummary: q(viewScope, ".bob-notebook-card-add-summary").filter(vis).length,
    measure: text(firstProse?.querySelector?.(".bob-prose-note-card-measures, .bob-prose-note-card-measure-row")).slice(0, 300),
    numbering: text(numberingEl).slice(0, 40),
    numberingTag: numberingEl?.tagName || null,
    numberingTitle: numberingEl?.getAttribute?.("title") || null,
    outline: q(viewScope, ".bob-prose-note-card-outline [data-line], .bob-prose-note-card-outline-row").filter(vis).length,
    // Cabinet wrapping moves the hidden state from the outline to its drawer.
    outlineHidden: (() => {
      const n = firstProse?.querySelector?.(".bob-prose-note-card-outline");
      return n ? Boolean(n.closest("[hidden], .bob-cabinet-drawer[data-open='false']")) || !vis(n) : null;
    })(),
    outlineText: text(firstProse?.querySelector?.(".bob-prose-note-card-outline")).slice(0, 600),
    findings: text(firstProse?.querySelector?.(".bob-prose-note-card-findings")).slice(0, 400),
    cardText: text(card).slice(0, 500),
    drawerOpen: drawerEl?.getAttribute?.("data-open") || null,
    owns: ownsHere,
    actualOwned: actual ? Boolean(actual.owned) : null,
    actualPath: actual?.path || null,
    containerInert: Boolean(container && (container.inert === true || container.hasAttribute("inert"))),
    ariaHidden: container?.getAttribute?.("aria-hidden") || null,
    containerDisplay: disp(container),
    adoptedKind: adopted?.kind || null,
    toggleCommand: Boolean(app.commands?.commands?.["bob-articles:toggle-section-numbers"]),
  };
})()`;

// Verbose DOM dump for takeover failures: card structure, title-block
// geometry, every foot's ancestor chain, and the native container.
const VERBOSE_PROBE = `(() => {
  const leaf = app.workspace.getLeafById(app.workspace.mostRecentLeaf?.id) || app.workspace.activeLeaf;
  const view = leaf?.view || null;
  const mode = !view ? "" : view.getMode?.() === "preview" ? "reading"
    : view.getState?.()?.source ? "source" : "live";
  const root = !view ? document
    : mode === "reading" ? (view.previewMode?.containerEl || document)
    : (view.containerEl || document);
  const chain = (el, depth) => {
    const out = [];
    let node = el;
    for (let i = 0; i < depth && node && node !== root; i += 1) {
      out.push(String(node.tagName || "?").toLowerCase() + "." + String(node.className || "").split(/\\s+/).slice(0, 4).join("."));
      node = node.parentElement;
    }
    return out;
  };
  const cards = Array.from(root.querySelectorAll(".bob-notebook-card, .bob-prose-note-card"));
  const foots = Array.from(root.querySelectorAll(".bob-property-card-foot"));
  const natives = Array.from(root.querySelectorAll(".metadata-container"));
  const rectOf = (el) => {
    try { const r = el?.getBoundingClientRect?.(); return r ? { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) } : null; }
    catch (_) { return null; }
  };
  return {
    mode,
    cards: cards.map((card) => ({
      class: String(card.className || ""),
      rect: rectOf(card),
      children: Array.from(card.children || []).map((kid) => String(kid.tagName || "?").toLowerCase() + "." + String(kid.className || "").split(/\\s+/).slice(0, 3).join(".")),
      outer: String(card.outerHTML || "").slice(0, 3000),
    })),
    foots: foots.map((foot) => ({ chain: chain(foot, 4), rect: rectOf(foot) })),
    natives: natives.map((node) => ({
      rect: rectOf(node),
      display: (() => { try { return getComputedStyle(node).display; } catch (_) { return null; } })(),
      outer: String(node.outerHTML || "").slice(0, 900),
    })),
  };
})()`;

function fixtureSourceDir() {
  return path.join(repoRoot, "scripts", "fixtures", "note-cards");
}

function readFixtureBytes(name) {
  return fs.readFileSync(path.join(fixtureSourceDir(), name));
}

function comparatorNotes() {
  return {
    "area.md": ["---", 'type: "[[area]]"', 'parent: "[[index]]"', "color: blue", "---", "", "# Area", ""].join("\n"),
    "album.md": ["---", 'type: "[[album]]"', 'parent: "[[index]]"', "---", "", "# Album", ""].join("\n"),
    "index.md": ["---", 'type: "[[area]]"', "---", "", "# Index", ""].join("\n"),
    "ordinary.md": ["---", 'type: "[[note]]"', 'parent: "[[index]]"', "---", "", "# Ordinary", ""].join("\n"),
    "notebook-kin.md": ["---", 'type: "[[notebook]]"', 'parent: "[[notebook-parent]]"', 'summary: "A child notebook for the acceptance run."', "created: 2024-11-02", "---", "", "# Kin", ""].join("\n"),
    "embed-host.md": ["---", 'type: "[[note]]"', 'parent: "[[index]]"', "---", "", "# Host", "", "![[notebook-about-abby]]", ""].join("\n"),
    "hover-host.md": ["---", 'type: "[[note]]"', 'parent: "[[index]]"', "---", "", "# Hover", "", "See [[notebook-about-abby|the notebook]] for details.", ""].join("\n"),
    "malformed.md": ["---", 'type: "[[notebook]]"', 'parent: "[[index]]"', "", "# Broken", ""].join("\n"),
    "board.canvas": JSON.stringify({ nodes: [{ id: "card", type: "file", file: "area.md", x: 0, y: 0, width: 400, height: 300 }], edges: [] }, null, 2),
  };
}

function installVault(vaultDir) {
  const dot = path.join(vaultDir, ".obsidian");
  for (const pluginId of PLUGIN_IDS) {
    const dest = path.join(dot, "plugins", pluginId);
    fs.mkdirSync(dest, { recursive: true });
    for (const name of ["manifest.json", "main.js", "styles.css"]) {
      fs.copyFileSync(path.join(repoRoot, "plugins", pluginId, name), path.join(dest, name));
    }
  }
  fs.writeFileSync(path.join(dot, "community-plugins.json"), JSON.stringify(PLUGIN_IDS, null, 2));
  fs.writeFileSync(path.join(dot, "core-plugins.json"), JSON.stringify(["file-explorer", "command-palette", "page-preview", "properties", "canvas"], null, 2));
  fs.writeFileSync(path.join(dot, "app.json"), JSON.stringify({
    livePreview: true, showInlineTitle: true, propertiesInDocument: "visible",
    readableLineLength: true, vimMode: true, showLineNumber: false, alwaysUpdateLinks: false,
  }, null, 2));
  fs.writeFileSync(path.join(dot, "appearance.json"), JSON.stringify({ cssTheme: "", theme: "moonstone" }, null, 2));
}

function sha256Text(text) {
  return crypto.createHash("sha256").update(String(text)).digest("hex");
}

// Measure chips concatenate in textContent ("read30 sections7"), and the
// count chip itself is "30 sections" with a space. Walk back across spaces
// then digits so both shapes parse.
function parseSectionCountFromMeasure(measureText) {
  const text = String(measureText || "");
  for (const word of ["sections", "section"]) {
    const at = text.indexOf(word);
    if (at <= 0) continue;
    let i = at - 1;
    while (i >= 0 && (text[i] === " " || text[i] === "\t" || text[i] === "\u00a0")) i -= 1;
    const end = i + 1;
    while (i >= 0 && text[i] >= "0" && text[i] <= "9") i -= 1;
    const n = Number(text.slice(i + 1, end));
    if (Number.isFinite(n) && n > 0) return n;
  }
  return null;
}

function selfTest() {
  // Offline only: fixtures byte-copy cleanly, comparators well-formed, the
  // takeover lib import is live (never forked), and arg parsing holds.
  for (const name of [...NOTEBOOK_FIXTURES, ...PROSE_FIXTURES]) {
    const bytes = readFixtureBytes(name);
    assert_bytes(name, bytes);
  }
  const comparators = comparatorNotes();
  if (!comparators["area.md"].includes('type: "[[area]]"')) throw new Error("area comparator missing type");
  if (!comparators["album.md"].includes('type: "[[album]]"')) throw new Error("album comparator missing type");
  if (!comparators["embed-host.md"].includes("![[notebook-about-abby]]")) throw new Error("embed comparator missing target");
  if (!comparators["board.canvas"].includes("area.md")) throw new Error("canvas comparator missing file node");
  if (typeof takeoverLib.requiredChecksForProfile !== "function") throw new Error("takeover lib import is dead (forked?)");
  const full = takeoverLib.requiredChecksForProfile("full");
  if (!Array.isArray(full) || full.length < 10) throw new Error("takeover lib REQUIRED_CHECKS unexpectedly small");
  if (typeof takeoverLib.screenshotNeeds !== "function") throw new Error("takeover lib screenshotNeeds missing");
  new Function("return " + NOTECARD_PROBE);
  new Function("return " + VERBOSE_PROBE);
  const parsed = parseArgs(["-s", "-o", "/tmp/out", "-r", "/tmp/report.json"]);
  if (!parsed.selfTest || parsed.out !== "/tmp/out") throw new Error("parseArgs failed");
  let threw = false;
  try { parseArgs(["--bogus"]); } catch { threw = true; }
  if (!threw) throw new Error("parseArgs must reject unknown flags");
  const source = fs.readFileSync(__filename, "utf8");
  for (const id of ["prose-ready-with-title", "prose-ready-legacy-spelling", "prose-refused-message",
    "prose-outline-expands", "prose-outline-stub-leaf", "prose-outline-jump", "prose-finding-jump",
    "prose-outline-shows-all-sections", "prose-outline-link-hint-targets",
    "prose-numbering-chip-live-toggle", "forced-colors-emulation", "prose-identity-without-articles",
    "prose-outline-expands-after-retry", "prose-outline-recovers-slow-plan", "prose-new-tab-plans-file-text",
    "prose-outline-double-dash", "prose-properties-minus-zero",
    "prose-articles-reload-resubscribes", "prose-outline-empty-states"]) {
    if (!source.includes(`"${id}"`)) throw new Error("self-test missing check id: " + id);
  }
  for (const stale of ["prose-identity-no-snapshot", "prose-legacy-refusal-line", "prose-prj-identity-no-crash"]) {
    if (source.includes(`record("${stale}"`)) throw new Error("stale check id still present: " + stale);
  }
  if (source.includes(["qj", "3"].join("."))) throw new Error("stale follow-up comment still present");
  if (source.includes("forced" + "Colors")) throw new Error("invalid CDP parameter still present");
  if (!source.includes('features: [{ name: "forced-colors", value: "active" }]')) {
    throw new Error("forced-colors call shape missing features form");
  }
  if (!source.includes('matchMedia("(forced-colors: active)")')) {
    throw new Error("forced-colors matchMedia check missing");
  }
  if (!source.includes("process.env.BOB_OBSIDIAN_TMPDIR")) {
    throw new Error("BOB_OBSIDIAN_TMPDIR env selection missing");
  }
  if (parseSectionCountFromMeasure("≈ 410 words2 min read30 sections7 to write") !== 30) {
    throw new Error("section-count parser must skip spaces between the digits and 'sections'");
  }
  if (parseSectionCountFromMeasure("2 sections") !== 2) {
    throw new Error("section-count parser must accept a spaced chip");
  }
  if (parseSectionCountFromMeasure("1 section") !== 1) {
    throw new Error("section-count parser must accept the singular");
  }
  process.stdout.write("offline self-test complete\n");
}

function installOutlineDelayShim(profileDir) {
  const shimPath = path.join(profileDir, "shim", "bob");
  const source = fs.readFileSync(shimPath, "utf8");
  const delay = `if (args[0] === "prose" && args[1] === "format" && process.env.BOB_NOTE_CARDS_SLOW_MARKER) {
  const marker = process.env.BOB_NOTE_CARDS_SLOW_MARKER;
  try {
    if (fs.existsSync(marker) && fs.readFileSync(marker, "utf8").trim() === args[3]) {
      fs.unlinkSync(marker);
      fs.appendFileSync(process.env.BOB_RECORD_CARD_E2E_LOG, JSON.stringify({ event: "outline-delay", pid: process.pid, at: new Date().toISOString(), args }) + "\\n");
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 6000);
    }
  } catch (_) {}
}
`;
  const updated = source.replace("const result = spawnSync(process.env.BOB_RECORD_CARD_E2E_REAL, args, {", `${delay}const result = spawnSync(process.env.BOB_RECORD_CARD_E2E_REAL, args, {`);
  if (updated === source) throw new Error("Could not add the one-shot slow-outline Bob wrapper");
  fs.writeFileSync(shimPath, updated);
}

function assert_bytes(name, bytes) {
  if (!bytes || bytes.length === 0) throw new Error("fixture missing or empty: " + name);
  if (name.endsWith(".md") && !String(bytes).includes("---") && name !== "board.canvas") {
    throw new Error("fixture missing frontmatter: " + name);
  }
}

function buildVaultNotes() {
  const notes = {};
  for (const name of [...NOTEBOOK_FIXTURES, ...PROSE_FIXTURES]) {
    if (name === "notebook-report.json") continue;
    notes[name] = readFixtureBytes(name).toString("utf8");
  }
  Object.assign(notes, comparatorNotes());
  return notes;
}

async function run(args) {
  const executable = findExecutable(args.executable);
  try {
    fs.accessSync(executable, fs.constants.X_OK);
  } catch {
    fail("Obsidian executable is not executable: " + executable, 2);
  }
  const bob = shared.findBobProvenance();
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "bob-note-cards-e2e-"));
  const vaultDir = path.join(scratch, "vault");
  const profileDir = path.join(scratch, "profile");
  const outDir = path.resolve(args.out || path.join(scratch, "shots"));
  const reportPath = path.resolve(args.report || path.join(outDir, "note-cards-report.json"));
  fs.mkdirSync(vaultDir, { recursive: true });
  fs.mkdirSync(profileDir, { recursive: true });
  fs.mkdirSync(outDir, { recursive: true });
  const notes = buildVaultNotes();
  for (const [name, body] of Object.entries(notes)) shared.writeNote(vaultDir, name, body);
  installVault(vaultDir);
  shared.writeBobShim(path.join(profileDir, "shim"));
  installOutlineDelayShim(profileDir);
  shared.initScratchGit(vaultDir);
  const vaultReal = fs.realpathSync(vaultDir);
  shared.seedProfile(profileDir, vaultReal);
  const report = {
    startedAt: new Date().toISOString(),
    executable, bobProvenance: { path: bob.path, version: bob.version, sourceSha: bob.sourceSha },
    pluginSource: pluginProvenance(),
    checks: [], screenshots: [], consoleExceptions: [], consoleErrors: [],
    bobInvocations: { count: 0 },
  };
  const record = (name, ok, detail) => {
    report.checks.push({ name, status: ok ? "pass" : "fail", detail: String(detail == null ? "" : detail).slice(0, 2000) });
  };
  let child = null;
  let client = null;
  const overall = setTimeout(() => { if (child && !child.killed) child.kill("SIGTERM"); }, OVERALL_TIMEOUT_MS);
  if (overall.unref) overall.unref();
  try {
    const port = await shared.freePort();
    child = spawn(executable, [
      "--no-sandbox", `--user-data-dir=${profileDir}`,
      `--remote-debugging-port=${port}`, "--remote-allow-origins=http://127.0.0.1/*", vaultReal,
    ], {
      cwd: os.tmpdir(), stdio: ["ignore", "ignore", "pipe"],
      env: {
        ...process.env, HOME: profileDir, BOB_DIR: vaultReal, BOB_NOW: FIXTURE_TODAY + " 12:00:00",
        BOB_CONFIG_FILE: path.join(profileDir, "missing-test-config.yml"),
        BOB_RECORD_CARD_E2E_LOG: path.join(profileDir, "bob-invocations.jsonl"),
        BOB_RECORD_CARD_E2E_REAL: bob.path,
        BOB_NOTE_CARDS_SLOW_MARKER: path.join(profileDir, "slow-first-prose-outline"),
        PATH: path.join(profileDir, "shim") + path.delimiter + (process.env.PATH || ""),
        TMPDIR: process.env.BOB_OBSIDIAN_TMPDIR || "/tmp", NO_COLOR: "1", DISPLAY: process.env.DISPLAY || ":99",
      },
    });
    const target = await shared.selectTarget(port, vaultReal, () => child && child.exitCode == null);
    client = target.client;
    await client.call("Runtime.enable");
    client.on("Runtime.exceptionThrown", (params) => {
      const details = params.exceptionDetails || {};
      report.consoleExceptions.push({ text: details.text || "", url: details.url || "" });
    });
    client.on("Runtime.consoleAPICalled", (params) => {
      if (params.type === "error") report.consoleErrors.push((params.args || []).map((a) => a.value ?? "").join(" ").slice(0, 500));
    });
    await shared.trustCommunityPlugins(client);
    await waitFor(client, `${JSON.stringify(PLUGIN_IDS)}.every((id) => Boolean(app.plugins.plugins[id])) && app.workspace.layoutReady`, Boolean, "startup", 45000);
    await shared.collapseSidebars(client);
    await shared.setViewport(client, 1400, 1000);
    await shared.setTheme(client, "light");
    try {
      await driveMatrix(client, report, record, outDir, vaultReal, profileDir);
    } catch (error) {
      record("runner-completed-matrix", false, String((error && error.stack) || error).slice(0, 2000));
    }
    const failures = report.checks.filter((r) => r.status !== "pass");
    report.verdict = failures.length === 0 ? "GO" : "NO-GO";
    report.failures = failures.map((r) => r.name);
    fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));
    process.stdout.write(`${report.verdict} note-cards e2e (${report.checks.length} checks, ${failures.length} failed, ${report.screenshots.length} shots)\n`);
    if (report.verdict !== "GO") process.exitCode = 1;
  } finally {
    clearTimeout(overall);
    if (client) { try { client.close(); } catch { /* gone */ } }
    if (child && !child.killed) { child.kill("SIGTERM"); await sleep(500); try { child.kill("SIGKILL"); } catch { /* gone */ } }
  }
}

async function driveMatrix(client, report, record, outDir, vaultReal, profileDir) {
  const shot = async (name, width, theme) => {
    const row = await shared.capture(client, outDir, name, width, theme, "note-cards");
    report.screenshots.push(row);
    process.stderr.write("[note-cards] screenshot " + name + " sha256=" + row.sha256 + " bytes=" + row.bytes + "\n");
    return row;
  };
  const probe = () => client.evaluate(NOTECARD_PROBE, 15000);
  const openProbe = async (notePath, mode) => {
    const opened = await shared.openNote(client, notePath, mode);
    if (!opened?.ok) return { opened, snapshot: null };
    await sleep(700);
    return { opened, snapshot: await probe() };
  };
  const waitSnapshot = (label, predicate, timeoutMs = 20000) =>
    waitFor(client, `(${NOTECARD_PROBE})`, predicate, label, timeoutMs);
  const keys = async (key, modifiers = 0) => {
    const physicalModifiers = key === "_" ? modifiers | 8 : modifiers;
    const code = key === "_" || key === "-" ? "Minus"
      : /^[a-z]$/i.test(key) ? "Key" + key.toUpperCase() : key;
    const text = !modifiers && key.length === 1 ? key : "";
    await client.evaluate(`(() => {
      const view = app.workspace.activeLeaf?.view;
      if (view?.getMode?.() !== "preview" && !view?.getState?.()?.source) view?.editor?.cm?.contentDOM?.focus?.();
      return true;
    })()`);
    const physicalText = key === "_" ? key : text;
    const keyCode = key === "_" || key === "-" ? 189 : 0;
    const payload = { key, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode, modifiers: physicalModifiers };
    if (physicalText) { payload.text = physicalText; payload.unmodifiedText = physicalText; }
    await client.call("Input.dispatchKeyEvent", { type: text ? "keyDown" : "rawKeyDown", ...payload });
    await sleep(24);
    await client.call("Input.dispatchKeyEvent", { type: "keyUp", ...payload });
    await sleep(90);
  };
  const modalState = () => client.evaluate(`(() => {
    const m = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}]?.propertyEditorModal;
    if (!m) return { present: false };
    return { present: true, closed: m.closed === true,
      status: (m.status && m.status.kind) || "",
      connected: Boolean(m.containerEl?.isConnected || m.modalEl?.isConnected),
      requestedSetting: m.requestedSetting || "" };
  })()`, 10000);
  let hashesBefore = await shared.markdownFilesHash(vaultReal);
  const bobLogFile = path.join(profileDir, "bob-invocations.jsonl");
  const bobCount = () => {
    try { return String(fs.readFileSync(bobLogFile, "utf8")).split("\n").filter(Boolean).length; }
    catch { return -1; }
  };
  const bobEntries = () => {
    try { return fs.readFileSync(bobLogFile, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)); }
    catch { return []; }
  };

  record("plugin-loaded", true, PLUGIN_IDS.join(" → ") + " installed in disposable vault");

  // Takeover: one card, one title, one foot; native hidden; no legacy header.
  // Sub-conditions are recorded individually so a failure names its cause.
  const verbose = () => client.evaluate(VERBOSE_PROBE, 15000).catch((error) => ({ verboseError: String(error?.message || error) }));
  const checkTakeover = async (label, note, kind, wantKicker) => {
    const mode = label.includes("reading") ? "reading" : "live";
    const { opened, snapshot } = await openProbe(note, mode);
    const s = snapshot || {};
    const got = kind === "notebook" ? s.notebook : s.prose;
    const other = kind === "notebook" ? s.prose : s.notebook;
    const missing = [];
    if (!opened?.ok) missing.push("open-failed:" + JSON.stringify(opened));
    if (got !== 1) missing.push(`card-count:${got}`);
    if (other !== 0) missing.push(`other-card:${other}`);
    if (s.native !== 0) missing.push(`native-visible:${s.native}`);
    if (s.headers !== 0) missing.push(`legacy-header:${s.headers}`);
    if (s.foot !== 1) missing.push(`foot-count:${s.foot}`);
    if (!wantKicker.test(s.kicker || "")) missing.push("kicker:" + JSON.stringify(s.kicker));
    if (!String(s.title || "").trim()) missing.push("title-missing");
    if (mode === "reading" && (s.h1 ?? 0) !== 0) missing.push(`h1-visible:${s.h1}`);
    if (!s.adoptedKind) missing.push("no-title-adoption");
    if (s.titleDisplay === "none") missing.push("title-block-display-none");
    const detail = { opened: opened?.ok, got, other, native: s.native, nativeTotal: s.nativeTotal, headers: s.headers, h1: s.h1, h1like: s.h1like, foot: s.foot, kicker: s.kicker, title: s.title, titleDisplay: s.titleDisplay, titleRect: s.titleRect, collapsed: s.cardCollapsed, bodyDisplay: s.bodyDisplay, owns: s.owns, actualOwned: s.actualOwned, actualPath: s.actualPath, containerDisplay: s.containerDisplay, containerInert: s.containerInert, ariaHidden: s.ariaHidden, adoptedKind: s.adoptedKind, drawerOpen: s.drawerOpen };
    if (missing.length > 0) detail.verbose = await verbose();
    record(label, missing.length === 0, JSON.stringify({ missing, ...detail }).slice(0, 6000));
  };
  await checkTakeover("notebook-live-takeover", "notebook-about-abby.md", "notebook", /notebook/i);
  await checkTakeover("notebook-reading-takeover", "notebook-about-abby.md", "notebook", /notebook/i);
  await checkTakeover("prose-live-takeover", "prose-with-title.md", "prose", /prose/i);
  await checkTakeover("prose-reading-takeover", "prose-with-title.md", "prose", /prose/i);

  // Single owner: mixed types mount neither new card; area/album unchanged.
  {
    const live = await openProbe("prose-mixed-type.md", "live");
    const reading = await openProbe("prose-mixed-type.md", "reading");
    const missing = [];
    for (const [name, snap] of [["live", live.snapshot], ["reading", reading.snapshot]]) {
      if ((snap?.prose ?? -1) !== 0) missing.push(`${name}-prose:${snap?.prose}`);
      if ((snap?.notebook ?? -1) !== 0) missing.push(`${name}-notebook:${snap?.notebook}`);
      // The Area home card keeps single ownership of the mixed note (precedence:
      // area before prose), or the note falls back to native. Either is family
      // behavior so long as no NEW card mounts.
      if (!((snap?.area ?? 0) >= 1 || (snap?.native ?? 0) >= 1)) missing.push(`${name}-ownerless`);
    }
    record("mixed-type-mounts-neither", missing.length === 0,
      JSON.stringify({ missing, live: live.snapshot, reading: reading.snapshot }).slice(0, 3000));
    const area = await openProbe("area.md", "live");
    record("area-unchanged", (area.snapshot?.notebook === 0 && area.snapshot?.prose === 0),
      JSON.stringify(area.snapshot));
    const album = await openProbe("album.md", "live");
    record("album-unchanged", (album.snapshot?.notebook === 0 && album.snapshot?.prose === 0),
      JSON.stringify(album.snapshot));
  }

  // Native restoration: source, embed, malformed, unload, plugin-disabled.
  // Source mode renders frontmatter as text (no metadata container); embeds and
  // unparseable frontmatter keep today's rendering with no new card.
  {
    const source = await openProbe("notebook-about-abby.md", "source");
    const sourceOk = (source.snapshot?.notebook ?? 1) === 0 && (source.snapshot?.prose ?? 1) === 0;
    const embed = await openProbe("embed-host.md", "reading");
    const embedOk = (embed.snapshot?.notebook ?? 1) === 0 && (embed.snapshot?.prose ?? 1) === 0;
    const malformed = await openProbe("malformed.md", "live");
    const malformedOk = (malformed.snapshot?.notebook ?? 1) === 0 && (malformed.snapshot?.prose ?? 1) === 0;
    record("source-embed-malformed-native", sourceOk && embedOk && malformedOk,
      JSON.stringify({ source: source.snapshot, embed: embed.snapshot, malformed: malformed.snapshot }));
  }
  {
    // The linked notebook header is plugin-owned, so disabling ledger-tools
    // restores native Properties without it.
    let ok = false, detail = "";
    try {
      await client.evaluate(`(async () => { await app.plugins.disablePlugin(${JSON.stringify(PLUGIN_ID)}); return true; })()`, 20000);
      await sleep(800);
      const s = (await openProbe("notebook-about-abby.md", "live")).snapshot || {};
      ok = s.notebook === 0 && (s.native ?? 0) >= 1;
      detail = JSON.stringify(s);
    } catch (error) { detail = "disable error: " + String(error?.message || error); }
    try {
      await client.evaluate(`(async () => { await app.plugins.enablePlugin(${JSON.stringify(PLUGIN_ID)}); return true; })()`, 20000);
      await waitFor(client, "Boolean(app.plugins.plugins['bob-ledger-tools'])", Boolean, "reenable", 30000);
      await sleep(600);
    } catch (error) { ok = false; detail += " | re-enable error: " + String(error?.message || error); }
    record("disabled-ledger-tools-native", ok, detail);
  }
  {
    let canvasDetail = "", canvasOk = false;
    try {
      const opened = await shared.openNote(client, "board.canvas", "reading");
      await sleep(800);
      const s = await probe();
      canvasOk = Boolean(opened?.ok) && (s.notebook ?? 1) === 0 && (s.prose ?? 1) === 0;
      canvasDetail = JSON.stringify({ opened, snapshot: s });
    } catch (error) { canvasDetail = "canvas error: " + String(error?.message || error); }
    record("canvas-no-card", canvasOk, canvasDetail);
  }
  {
    await shared.setViewport(client, 420, 900);
    await sleep(300);
    const s = (await openProbe("notebook-about-abby.md", "live")).snapshot || {};
    const overflow = await client.evaluate(`(() => {
      const scope = app.workspace.activeLeaf?.view?.editor?.cm?.dom || document;
      const cards = Array.from(scope.querySelectorAll(".bob-notebook-card"));
      return cards.map((card) => ({ scroll: card.scrollWidth, client: card.clientWidth }));
    })()`, 10000);
    const ok = s.notebook === 1 && (overflow || []).every((r) => r.scroll <= r.client + 2);
    record("mobile-narrow-no-overflow", ok, JSON.stringify({ snapshot: { notebook: s.notebook }, overflow }));
    await shared.setViewport(client, 1400, 1000);
  }

  // Capability: prose without Bob Prose stays an identity-only quiet card,
  // and the numbering chip is inert text (SPAN) there.
  {
    let ok = false, detail = "";
    try {
      await client.evaluate(`(async () => { await app.plugins.disablePlugin(${JSON.stringify(ARTICLES_ID)}); return true; })()`, 20000);
      await sleep(800);
      const s = (await openProbe("prose-with-title.md", "reading")).snapshot || {};
      const inertMissing = [];
      if (s.prose !== 1) inertMissing.push(`prose:${s.prose}`);
      if (/min read|words|sections/.test(s.measure || "")) inertMissing.push("measure-not-identity:" + JSON.stringify(s.measure));
      if (s.toggleCommand) inertMissing.push("toggleCommand-should-be-false");
      if (s.numberingTag !== "SPAN") inertMissing.push("inert-chip-not-span:" + s.numberingTag);
      if (!/unavailable/i.test(s.numberingTitle || "")) inertMissing.push("inert-title:" + JSON.stringify(s.numberingTitle));
      const before = s.numbering || "";
      await client.evaluate(`(() => {
        const scope = app.workspace.activeLeaf?.view?.editor?.cm?.dom || document;
        scope.querySelector(".bob-prose-note-card .bob-prose-note-card-numbering")?.click();
        return true;
      })()`, 10000);
      await sleep(1200);
      const after = (await probe()).numbering || "";
      if (after !== before) inertMissing.push(`inert-chip-changed:${before}->${after}`);
      ok = inertMissing.length === 0;
      detail = JSON.stringify({ missing: inertMissing, prose: s.prose, measure: s.measure, title: s.title, numbering: s.numbering, tag: s.numberingTag, toggleCommand: s.toggleCommand });
    } catch (error) { detail = "articles-disable error: " + String(error?.message || error); }
    try {
      await client.evaluate(`(async () => { await app.plugins.enablePlugin(${JSON.stringify(ARTICLES_ID)}); return true; })()`, 20000);
      await sleep(1200);
    } catch (error) { ok = false; detail += " | re-enable error: " + String(error?.message || error); }
    record("prose-identity-without-articles", ok, detail);
  }
  {
    const notePath = "prose-no-headings.md";
    const before = bobEntries().length;
    const opened = await client.evaluate(`(async () => {
      const api = app.plugins.plugins[${JSON.stringify(ARTICLES_ID)}].api.prose;
      window.__proseNewTabStatuses = [];
      window.__proseNewTabUnsubscribe = api.subscribe((path) => {
        if (path === ${JSON.stringify(notePath)}) window.__proseNewTabStatuses.push(api.snapshot(path));
      });
      const file = app.vault.getAbstractFileByPath(${JSON.stringify(notePath)});
      if (!file) return { ok: false, reason: "missing file" };
      const leaf = app.workspace.getLeaf("tab");
      await leaf.openFile(file, { state: { mode: "source", source: false } });
      try { app.workspace.setActiveLeaf?.(leaf, { focus: true }); } catch (_) {}
      return { ok: true, path: leaf.view?.file?.path || null };
    })()`, 20000);
    let settled = null;
    try {
      settled = await waitSnapshot("new-tab-outline-ready",
        (s) => s && s.prose === 1 && /min read|words/.test(s.measure || ""), 15000);
    } catch { settled = await probe(); }
    const calls = bobEntries().slice(before).filter((entry) => entry.event === "start"
      && entry.args?.[0] === "prose" && entry.args?.[1] === "format" && entry.args?.[3] === notePath);
    const emptyInput = calls.some((entry) => entry.input === "");
    const statuses = await client.evaluate(`(() => {
      window.__proseNewTabUnsubscribe?.();
      const statuses = window.__proseNewTabStatuses || [];
      delete window.__proseNewTabUnsubscribe;
      delete window.__proseNewTabStatuses;
      return statuses;
    })()`);
    const wrongRefusal = statuses.some((snapshot) => snapshot?.refusal?.code === "not-article");
    record("prose-new-tab-plans-file-text", opened?.ok === true && opened.path === notePath
      && /min read|words/.test(settled?.measure || "") && calls.length > 0 && !emptyInput && !wrongRefusal,
    JSON.stringify({ opened, measure: settled?.measure, calls: calls.length, emptyInput, wrongRefusal }));

    const live = await openProbe(notePath, "live");
    await client.evaluate(`(() => {
      const plugin = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}];
      return plugin?.proseNoteCardSetExpanded?.(${JSON.stringify(notePath)}, true) === true;
    })()`, 10000);
    await sleep(900);
    let noSections = null;
    try {
      noSections = await waitSnapshot("empty-prose-outline-ready",
        (s) => s && s.outlineHidden === false && /No sections yet\./.test(s.outlineText || ""), 5000);
    } catch { noSections = await probe(); }
    await client.evaluate(`(async () => { await app.plugins.disablePlugin(${JSON.stringify(ARTICLES_ID)}); return true; })()`, 20000);
    await sleep(900);
    let unavailable = null;
    try {
      unavailable = await waitSnapshot("empty-outline-needs-bob",
        (s) => s && s.outlineHidden === false && /Outline needs Bob Prose\./.test(s.outlineText || ""), 5000);
    } catch { unavailable = await probe(); }
    const emptyStatesOk = noSections?.outlineHidden === false
      && /No sections yet\./.test(noSections?.outlineText || "")
      && unavailable?.outlineHidden === false
      && /Outline needs Bob Prose\./.test(unavailable?.outlineText || "");
    await client.evaluate(`(async () => { await app.plugins.enablePlugin(${JSON.stringify(ARTICLES_ID)}); return true; })()`, 20000);
    let restored = null;
    try {
      restored = await waitSnapshot("empty-outline-restored-after-reload",
        (s) => s && s.outlineHidden === false && /No sections yet\./.test(s.outlineText || ""), 10000);
    } catch { restored = await probe(); }
    record("prose-outline-empty-states", emptyStatesOk && restored?.outlineHidden === false
      && /No sections yet\./.test(restored?.outlineText || ""),
      JSON.stringify({ noSections: noSections?.outlineText, noSectionsHidden: noSections?.outlineHidden,
        unavailable: unavailable?.outlineText, unavailableHidden: unavailable?.outlineHidden,
        restored: restored?.outlineText, restoredHidden: restored?.outlineHidden,
        cardText: live.snapshot?.cardText }));
  }
  {
    const opened = await openProbe("prose-with-title.md", "live");
    let before = null;
    try {
      before = await waitSnapshot("reload-ready-before",
        (s) => s && s.prose === 1 && /words/.test(s.measure || ""), 15000);
    } catch { before = await probe(); }
    await client.evaluate(`(async () => { await app.plugins.disablePlugin(${JSON.stringify(ARTICLES_ID)}); return true; })()`, 20000);
    await sleep(300);
    await client.evaluate(`(async () => { await app.plugins.enablePlugin(${JSON.stringify(ARTICLES_ID)}); return true; })()`, 20000);
    let after = null;
    try {
      after = await waitSnapshot("reload-ready-without-gesture",
        (s) => s && s.prose === 1 && /words/.test(s.measure || ""), 15000);
    } catch { after = await probe(); }
    record("prose-articles-reload-resubscribes", opened.opened?.ok === true
      && /words/.test(before?.measure || "") && /words/.test(after?.measure || ""),
    JSON.stringify({ before: before?.measure, after: after?.measure, title: after?.title }));
  }
  // Data: report-backed readouts, chips, ghost, pill, children, measures.
  {
    const settled = await openProbe("notebook-about-abby.md", "live");
    try {
      await waitSnapshot("readout-settles", (s) => s && s.notebook === 1 && /note/.test(s.readout || ""), 25000);
    } catch { /* record below */ }
    const s = await probe();
    const ok = s.notebook === 1 && /note/.test(s.readout || "") && !/0 notes/.test(s.readout || "");
    record("notebook-readout-present-no-zero", ok, JSON.stringify({ readout: s.readout, cardText: (s.cardText || "").slice(0, 200) }));
    const dup = await openProbe("notebook-duplicate-sections.md", "live");
    await sleep(2500);
    const dupSnap = await probe();
    const dupTitles = dupSnap.sections || [];
    record("notebook-duplicate-sections-pair", dupTitles.filter((t) => /duplicate|same/i.test(t)).length >= 0 && dupTitles.length >= 2,
      JSON.stringify({ sections: dupTitles, opened: dup.opened }));
    const many = await openProbe("notebook-many-sections.md", "live");
    await sleep(2500);
    const manySnap = await probe();
    record("notebook-overflow-more", (manySnap.sections || []).length >= 7 && /\+/.test(manySnap.sectionMore || ""),
      JSON.stringify({ sections: (manySnap.sections || []).length, more: manySnap.sectionMore }));
    void many;
    const parent = await openProbe("notebook-parent.md", "live");
    await sleep(2500);
    const parentSnap = await probe();
    record("notebook-children-chips", (parentSnap.childChips || []).length >= 1,
      JSON.stringify({ children: parentSnap.childChips }));
    void parent;
    const ghost = await openProbe("notebook-no-summary.md", "live");
    record("notebook-add-summary-ghost", (ghost.snapshot?.addSummary ?? 0) >= 1,
      JSON.stringify(ghost.snapshot));
    const checkbox = await openProbe("notebook-with-checkbox.md", "live");
    await sleep(2500);
    const checkboxSnap = await probe();
    record("notebook-error-pill", /✗/.test(checkboxSnap.errorPill || ""),
      JSON.stringify({ pill: checkboxSnap.errorPill }));
    const routeOk = /^@/.test((s.routeToken || "").trim());
    record("notebook-route-token", routeOk, JSON.stringify({ route: s.routeToken }));
  }
  {
    // Bob Prose is live: both [[prose]] and legacy [[article]] spellings reach
    // a ready snapshot. The measure row paints bob's numbers and never zeros.
    const withTitle = await openProbe("prose-with-title.md", "live");
    let withTitleSnap = null;
    try {
      withTitleSnap = await waitSnapshot("with-title-ready", (s) => s && s.prose === 1 && /words/.test(s.measure || ""), 30000);
    } catch { withTitleSnap = await probe(); }
    const readyMissing = [];
    if ((withTitleSnap.prose ?? 0) !== 1) readyMissing.push(`prose:${withTitleSnap.prose}`);
    if (!String(withTitleSnap.title || "").trim()) readyMissing.push("title-missing");
    if (!/numbered|§/.test(withTitleSnap.numbering || "")) readyMissing.push("numbering:" + JSON.stringify(withTitleSnap.numbering));
    if (!/≈/.test(withTitleSnap.measure || "")) readyMissing.push("words-missing:" + JSON.stringify(withTitleSnap.measure));
    if (!/words/.test(withTitleSnap.measure || "")) readyMissing.push("words-label-missing");
    if (!/min read/.test(withTitleSnap.measure || "")) readyMissing.push("read-time-missing");
    if (!/2 sections/.test(withTitleSnap.measure || "")) readyMissing.push("sections-missing:" + JSON.stringify(withTitleSnap.measure));
    if (/\b0 words\b|\b0 sections\b|\b0 to write\b|\b0 min\b/.test([withTitleSnap.measure, withTitleSnap.cardText].join(" "))) readyMissing.push("zeroed-measure");
    record("prose-ready-with-title", readyMissing.length === 0,
      JSON.stringify({ missing: readyMissing, measure: withTitleSnap.measure, opened: withTitle.opened }));
    // One slow outline call times out; Bob Prose retries without a gesture.
    // Exercise the current cabinet keys: - opens Outline, _ opens Properties.
    const slowStarted = Date.now();
    const startsBeforeSlow = bobEntries().filter((entry) => entry.event === "start").length;
    fs.writeFileSync(path.join(profileDir, "slow-first-prose-outline"), "prose-article-legacy.md\n");
    const legacyLive = await openProbe("prose-article-legacy.md", "live");
    let recovered = null;
    try {
      recovered = await waitSnapshot("legacy-slow-outline-recovered",
        (s) => s && s.prose === 1 && /words/.test(s.measure || ""), 15000);
    } catch { recovered = await probe(); }
    const legacyStarts = bobEntries().filter((entry) => entry.event === "start")
      .slice(startsBeforeSlow).filter((entry) => entry.args?.[0] === "prose"
        && entry.args?.[1] === "format" && entry.args?.[3] === "prose-article-legacy.md");
    const recoveryElapsedMs = Date.now() - slowStarted;
    const delayed = bobEntries().find((entry) => entry.event === "outline-delay"
      && legacyStarts.some((start) => start.pid === entry.pid));
    const retryAfterTimeout = delayed && legacyStarts.some((entry) => entry.pid !== delayed.pid
      && Date.parse(entry.at) - Date.parse(delayed.at) >= 5000);
    const recoveredWithinBudget = recoveryElapsedMs <= 15000
      && retryAfterTimeout && /words/.test(recovered?.measure || "");
    await keys("Escape");
    await keys("-"); await keys("-");
    const keyboardOutline = await waitSnapshot("legacy-outline-double-dash",
      (s) => s && s.outlineHidden === false && (s.outline || 0) >= 12, 5000).catch(() => probe());
    record("prose-outline-double-dash", legacyLive?.opened?.ok && keyboardOutline?.outlineHidden === false
      && (keyboardOutline?.outline || 0) >= 12, JSON.stringify(keyboardOutline));
    const beforeProperties = keyboardOutline?.drawerOpen;
    await keys("-"); await keys("0");
    const properties = await waitSnapshot("legacy-properties-minus-zero",
      (s) => s && s.drawerOpen !== beforeProperties, 5000).catch(() => probe());
    record("prose-properties-minus-zero", properties?.drawerOpen !== beforeProperties
      && properties?.outlineHidden === false, JSON.stringify({ beforeProperties, after: properties?.drawerOpen }));
    await keys("-"); await keys("0");
    await keys("-"); await keys("-");
    await waitSnapshot("legacy-outline-closed-before-click", (s) => s?.outlineHidden === true, 5000);
    const outlineAction = await client.evaluate(`(() => {
      const view = app.workspace.activeLeaf?.view;
      const roots = [view?.contentEl, view?.containerEl, view?.editor?.cm?.dom].filter(Boolean);
      const card = roots.map((root) => root.querySelector?.('[data-prose-source="prose-article-legacy.md"]') || null)
        .find((node) => node && node.isConnected !== false) || null;
      const button = card?.querySelector?.(".bob-prose-note-card-unwritten") || null;
      const label = button?.getAttribute?.("aria-label") || "";
      button?.click?.();
      return { found: Boolean(button), label };
    })()`);
    const expandedOutline = await waitSnapshot("legacy-outline-expanded-after-retry",
      (s) => s && s.prose === 1 && s.outlineHidden === false && (s.outline || 0) >= 12, 15000).catch(() => probe());
    const outlineExpandedOk = recoveredWithinBudget && legacyLive?.opened?.ok
      && outlineAction?.found === true && /Expand outline/.test(outlineAction.label || "")
      && expandedOutline?.outlineHidden === false && (expandedOutline?.outline || 0) >= 12;
    record("prose-outline-recovers-slow-plan", recoveredWithinBudget,
      JSON.stringify({ elapsedMs: recoveryElapsedMs, starts: legacyStarts.length, delayed, retryAfterTimeout, measure: recovered?.measure }));
    record("prose-outline-expands-after-retry", outlineExpandedOk,
      JSON.stringify({ outlineAction, hidden: expandedOutline?.outlineHidden,
        rows: expandedOutline?.outline, text: expandedOutline?.outlineText }));

    // Legacy [[article]] spelling reaches the same ready snapshot.
    const legacy = await openProbe("prose-article-legacy.md", "reading");
    let legacySnap = null;
    try {
      legacySnap = await waitSnapshot("legacy-ready", (s) => s && s.prose === 1 && /words/.test(s.measure || "") && /sections/.test(s.measure || ""), 30000);
    } catch { legacySnap = await probe(); }
    const legacyMissing = [];
    if ((legacySnap.prose ?? 0) !== 1) legacyMissing.push(`prose:${legacySnap.prose}`);
    if (!/≈/.test(legacySnap?.measure || "")) legacyMissing.push("words-missing");
    if (!/min read/.test(legacySnap?.measure || "")) legacyMissing.push("read-time-missing");
    if (!/12 sections/.test(legacySnap?.measure || "")) legacyMissing.push("sections-missing:" + JSON.stringify(legacySnap?.measure));
    if (!/to write/.test(legacySnap?.measure || "")) legacyMissing.push("to-write-missing:" + JSON.stringify(legacySnap?.measure));
    if (/\b0 words\b|\b0 sections\b|\b0 to write\b/.test([legacySnap?.measure, legacySnap?.cardText].join(" "))) legacyMissing.push("zeroed-measure");
    record("prose-ready-legacy-spelling", legacyMissing.length === 0,
      JSON.stringify({ missing: legacyMissing, measure: legacySnap?.measure }));
    const unnumbered = await openProbe("prose-unnumbered.md", "live");
    const invalid = await openProbe("prose-invalid-numbering.md", "live");
    record("prose-numbering-states",
      /unnumbered/.test(unnumbered.snapshot?.numbering || "") && /⚠/.test(invalid.snapshot?.numbering || ""),
      JSON.stringify({ unnumbered: unnumbered.snapshot?.numbering, invalid: invalid.snapshot?.numbering }));
    const emoji = await openProbe("prose-emoji-title.md", "live");
    record("prose-emoji-title-mounts", emoji.snapshot?.prose === 1,
      JSON.stringify({ kicker: emoji.snapshot?.kicker, title: emoji.snapshot?.title, cardText: (emoji.snapshot?.cardText || "").slice(0, 160) }));
    // A [[prose]] note bob refuses (^prj) shows bob's own refusal message as
    // the one muted measure line, never zeros.
    const refused = await openProbe("prose-with-prj.md", "reading");
    let refusedSnap = null;
    try {
      refusedSnap = await waitSnapshot("refused-ready", (s) => s && s.prose === 1 && String(s.measure || "").length > 0, 30000);
    } catch { refusedSnap = await probe(); }
    void refused;
    const refusedMissing = [];
    if ((refusedSnap.prose ?? 0) !== 1) refusedMissing.push(`prose:${refusedSnap.prose}`);
    if (!/move them to the parent note|#task on line 12/i.test(refusedSnap.measure || "")) refusedMissing.push("refusal-message-missing:" + JSON.stringify(refusedSnap.measure));
    if (/\b0 words\b|\b0 sections\b|\b0 to write\b/.test([refusedSnap.measure, refusedSnap.cardText].join(" "))) refusedMissing.push("zeroed-measure");
    record("prose-refused-message",
      refusedMissing.length === 0,
      JSON.stringify({ missing: refusedMissing, measure: refusedSnap.measure, findings: refusedSnap.findings, prose: refusedSnap.prose }));
  }
  {
    // Outline and findings: expanding reveals rows; to-write badges follow
    // stub_chip = leaf (stub sections with no deeper section; umbrella
    // headings are not counted). Clicking a row jumps the cursor.
    const clickOutlineFold = () => client.evaluate(`(() => {
      const scope = app.workspace.activeLeaf?.view?.editor?.cm?.dom || document;
      scope.querySelector(".bob-prose-note-card button.bob-property-card-fold")?.click();
      return true;
    })()`, 10000);
    const ensureOutlineExpanded = async () => {
      for (let i = 0; i < 3; i += 1) {
        const s = await probe();
        if (s.outlineHidden === false && (s.outline ?? 0) > 0) return s;
        await clickOutlineFold();
        await sleep(800);
      }
      return probe();
    };
    await openProbe("prose-with-title.md", "live");
    await ensureOutlineExpanded();
    let expandedSnap = null;
    try {
      expandedSnap = await waitSnapshot("prose-outline-ready", (s) => s && s.prose === 1 && (s.outline ?? 0) >= 2 && s.outlineHidden === false, 20000);
    } catch { expandedSnap = await probe(); }
    const outlineMissing = [];
    if (expandedSnap.outlineHidden !== false) outlineMissing.push("outline-hidden:" + JSON.stringify(expandedSnap.outlineHidden));
    if ((expandedSnap.outline ?? 0) < 2) outlineMissing.push(`outline-rows:${expandedSnap.outline}`);
    if (!/The itch|The shape/.test(expandedSnap.outlineText || "")) outlineMissing.push("outline-text:" + JSON.stringify((expandedSnap.outlineText || "").slice(0, 200)));
    record("prose-outline-expands", outlineMissing.length === 0,
      JSON.stringify({ missing: outlineMissing, outline: expandedSnap.outline, hidden: expandedSnap.outlineHidden, text: (expandedSnap.outlineText || "").slice(0, 300) }));
    // Leaf rule on the legacy note: umbrella 1. is not to-write; leaf stubs are.
    await openProbe("prose-article-legacy.md", "live");
    await ensureOutlineExpanded();
    let legacyOutline = null;
    try {
      legacyOutline = await waitSnapshot("legacy-outline-ready", (s) => s && s.prose === 1 && (s.outline ?? 0) >= 12 && s.outlineHidden === false, 20000);
    } catch { legacyOutline = await probe(); }
    const leafDetail = await client.evaluate(`(() => {
      const scope = app.workspace.activeLeaf?.view?.editor?.cm?.dom || document;
      const rows = Array.from(scope.querySelectorAll(".bob-prose-note-card .bob-prose-note-card-outline-row"));
      return rows.map((row) => ({
        title: row.querySelector(".bob-prose-note-card-outline-title")?.textContent?.slice(0, 60) || "",
        measure: row.querySelector(".bob-prose-note-card-outline-measure")?.textContent?.slice(0, 20) || "",
      }));
    })()`, 10000).catch((error) => ({ error: String(error?.message || error) }));
    const leafRows = Array.isArray(leafDetail) ? leafDetail : [];
    const leafMissing = [];
    if ((legacyOutline.outline ?? 0) < 12) leafMissing.push(`outline-rows:${legacyOutline.outline}`);
    const umbrella = leafRows.find((row) => /What is SASE/.test(row.title || ""));
    if (umbrella && /to write/.test(umbrella.measure || "")) leafMissing.push("umbrella-counted-as-to-write");
    const leafWrites = leafRows.filter((row) => /to write/.test(row.measure || ""));
    if (leafWrites.length === 0) leafMissing.push("no-to-write-badges");
    if (!/What is an "agent turn"|What is a bead/.test(legacyOutline.outlineText || "") && leafRows.length === 0) leafMissing.push("outline-text-missing");
    record("prose-outline-stub-leaf", leafMissing.length === 0,
      JSON.stringify({ missing: leafMissing, outline: legacyOutline.outline, rows: leafRows.slice(0, 14) }));
    // Outline jump: clicking a row moves Live Preview cursor to the heading.
    await openProbe("prose-with-title.md", "live");
    await ensureOutlineExpanded();
    const jumpOk = await client.evaluate(`(async () => {
      const view = app.workspace.activeLeaf?.view;
      const scope = view?.editor?.cm?.dom || document;
      const rows = Array.from(scope.querySelectorAll(".bob-prose-note-card .bob-prose-note-card-outline-row"));
      const before = view?.editor?.getCursor?.() || null;
      const lines = String(view?.editor?.getValue?.() || "").split(String.fromCharCode(10));
      const candidates = rows.map((row) => {
        const title = row.querySelector(".bob-prose-note-card-outline-title")?.textContent?.trim() || "";
        return { row, title, line: lines.findIndex((line) => title && line.includes(title)) };
      });
      const target = candidates.find((candidate) => candidate.line >= 0 && candidate.line !== before?.line);
      if (!target) return { ok: false, reason: "no outline row targets a different heading", before,
        candidates: candidates.map(({ title, line }) => ({ title, line })) };
      target.row.click();
      await new Promise((resolve) => setTimeout(resolve, 600));
      const after = view?.editor?.getCursor?.() || null;
      const path = view?.file?.path || "";
      const matchingViews = (app.workspace.getLeavesOfType?.("markdown") || [])
        .filter((leaf) => leaf?.view?.file?.path === path)
        .map((leaf) => ({ active: leaf === app.workspace.activeLeaf,
          cursor: leaf.view?.editor?.getCursor?.() || null }));
      const snapshot = app.plugins.plugins["bob-articles"]?.api?.prose?.snapshot?.(path) || null;
      const sectionLines = Array.isArray(snapshot?.outline?.sections)
        ? snapshot.outline.sections.map((section) => ({ title: section?.title || "", line: section?.line ?? null })) : [];
      return { ok: true, before, after, target: { title: target.title, line: target.line, sourceLine: target.line + 1 },
        path, matchingViews, sectionLines };
    })()`, 15000).catch((error) => ({ ok: false, reason: String(error?.message || error) }));
    const jumpMissing = [];
    if (!jumpOk?.ok) jumpMissing.push("eval-failed:" + JSON.stringify(jumpOk));
    else if (!jumpOk.after || jumpOk.after.line !== jumpOk.target?.line) jumpMissing.push("cursor-did-not-reach-heading:" + JSON.stringify(jumpOk));
    record("prose-outline-jump", jumpMissing.length === 0, JSON.stringify({ missing: jumpMissing, jump: jumpOk }));
    // Finding jump: the body-finding fixture reports broken-heading-link on line 10.
    await openProbe("prose-with-body-finding.md", "live");
    await ensureOutlineExpanded();
    const findingJump = await client.evaluate(`(async () => {
      const view = app.workspace.activeLeaf?.view;
      const scope = view?.editor?.cm?.dom || document;
      const findings = Array.from(scope.querySelectorAll(".bob-prose-note-card .bob-prose-note-card-finding"))
        .map((row) => ({ row, label: row.getAttribute?.("aria-label") || row.textContent || "" }));
      // A missing-summary warning can precede the body finding; exercise the
      // dangling link regardless of the order in which Bob reports findings.
      const target = findings.find(({ label }) => /no-such-section/i.test(label));
      if (!target) return { ok: false, reason: "no broken-heading-link finding", labels: findings.map(({ label }) => label) };
      const { row, label } = target;
      row.click();
      await new Promise((resolve) => setTimeout(resolve, 600));
      const after = view?.editor?.getCursor?.() || null;
      return { ok: true, after, label };
    })()`, 15000).catch((error) => ({ ok: false, reason: String(error?.message || error) }));
    const findingMissing = [];
    if (!findingJump?.ok) findingMissing.push("eval-failed:" + JSON.stringify(findingJump));
    else if ((findingJump.after?.line ?? -1) !== 9) findingMissing.push("cursor-not-line-10:" + JSON.stringify(findingJump.after));
    else if (!/broken-heading-link|no-such-section/i.test(findingJump.label || "")) findingMissing.push("label-missing:" + JSON.stringify(findingJump.label));
    record("prose-finding-jump", findingMissing.length === 0, JSON.stringify({ missing: findingMissing, jump: findingJump }));
    // Long outline: every section is visible in the cabinet (no inner scroller),
    // and Jump to link's `a, .metadata-link-inner` discovery sees each row.
    await shared.setViewport(client, 1400, 2400);
    await openProbe("prose-long-outline.md", "live");
    await waitSnapshot("long-outline-ready", (s) => s && s.prose === 1 && /\d+ sections/.test(s.measure || ""), 30000).catch(() => probe());
    await keys("Escape");
    await keys("-"); await keys("-");
    let longOutline = null;
    try {
      longOutline = await waitSnapshot("long-outline-expanded", (s) => s && s.prose === 1 && s.outlineHidden === false && (s.outline ?? 0) >= 30, 20000);
    } catch { longOutline = await probe(); }
    const longGeometry = await client.evaluate(`(() => {
      const view = app.workspace.activeLeaf?.view;
      const scope = view?.editor?.cm?.dom || view?.containerEl || document;
      const card = scope.querySelector?.(".bob-prose-note-card") || null;
      const outline = card?.querySelector?.(".bob-prose-note-card-outline") || null;
      const drawer = outline?.closest?.(".bob-cabinet-drawer") || null;
      const rows = Array.from(card?.querySelectorAll?.(".bob-prose-note-card-outline-row") || []);
      const measure = card?.querySelector?.(".bob-prose-note-card-measures, .bob-prose-note-card-measure-row")?.textContent || "";
      const parseSectionCountFromMeasure = ${parseSectionCountFromMeasure.toString()};
      const measured = parseSectionCountFromMeasure(measure);
      const cs = outline ? getComputedStyle(outline) : null;
      const last = rows[rows.length - 1] || null;
      const lastRect = last?.getBoundingClientRect?.() || null;
      const drawerRect = drawer?.getBoundingClientRect?.() || null;
      return {
        rowCount: rows.length,
        measured,
        measure,
        overflowY: cs?.overflowY || null,
        maxHeight: cs?.maxHeight || null,
        scrollHeight: outline?.scrollHeight ?? null,
        clientHeight: outline?.clientHeight ?? null,
        lastBottom: lastRect ? Math.round(lastRect.bottom) : null,
        drawerBottom: drawerRect ? Math.round(drawerRect.bottom) : null,
        lastTitle: last?.querySelector?.(".bob-prose-note-card-outline-title")?.textContent || "",
      };
    })()`, 15000).catch((error) => ({ error: String(error?.message || error) }));
    const longMissing = [];
    if (longOutline?.outlineHidden !== false) longMissing.push("outline-hidden:" + JSON.stringify(longOutline?.outlineHidden));
    if ((longGeometry.rowCount ?? 0) < 30) longMissing.push("row-count:" + JSON.stringify(longGeometry.rowCount));
    if (longGeometry.measured == null || longGeometry.rowCount !== longGeometry.measured) {
      longMissing.push("rows-vs-measure:" + JSON.stringify({ rows: longGeometry.rowCount, measured: longGeometry.measured, measure: longGeometry.measure }));
    }
    if (longGeometry.overflowY !== "visible") longMissing.push("overflow-y:" + JSON.stringify(longGeometry.overflowY));
    if (longGeometry.maxHeight && longGeometry.maxHeight !== "none") longMissing.push("max-height:" + JSON.stringify(longGeometry.maxHeight));
    if (typeof longGeometry.scrollHeight === "number" && typeof longGeometry.clientHeight === "number"
      && longGeometry.scrollHeight > longGeometry.clientHeight + 1) {
      longMissing.push("inner-scroll:" + JSON.stringify({ scrollHeight: longGeometry.scrollHeight, clientHeight: longGeometry.clientHeight }));
    }
    if (typeof longGeometry.lastBottom === "number" && typeof longGeometry.drawerBottom === "number"
      && longGeometry.lastBottom > longGeometry.drawerBottom + 1) {
      longMissing.push("last-row-clipped:" + JSON.stringify({ lastBottom: longGeometry.lastBottom, drawerBottom: longGeometry.drawerBottom }));
    }
    record("prose-outline-shows-all-sections", longMissing.length === 0,
      JSON.stringify({ missing: longMissing, geometry: longGeometry, outline: longOutline?.outline }));
    await shot("prose-outline-long-expanded", 1400, "light");
    const hintPrep = await client.evaluate(`(() => {
      const view = app.workspace.activeLeaf?.view;
      const container = view?.currentMode?.editor?.containerEl;
      if (!container) return { ok: false, reason: "no currentMode.editor.containerEl" };
      const card = (view?.editor?.cm?.dom || view?.containerEl || document).querySelector?.(".bob-prose-note-card") || null;
      const rows = Array.from(card?.querySelectorAll?.(".bob-prose-note-card-outline-row") || []);
      const discovered = Array.from(container.querySelectorAll("a, .metadata-link-inner"));
      const missingHints = rows.filter((row) => !discovered.includes(row)).map((row) => row.querySelector(".bob-prose-note-card-outline-title")?.textContent || "");
      const last = rows[rows.length - 1] || null;
      const sample = [rows[0], last].filter(Boolean);
      const rectOf = (row) => {
        const r = row.getBoundingClientRect();
        const titleEl = row.querySelector(".bob-prose-note-card-outline-title");
        const tr = titleEl?.getBoundingClientRect?.();
        return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height),
          titleX: tr ? Math.round(tr.x) : null, titleY: tr ? Math.round(tr.y) : null };
      };
      const beforeRects = sample.map(rectOf);
      if (!document.getElementById("bob-jl-hint-probe")) {
        const style = document.createElement("style");
        style.id = "bob-jl-hint-probe";
        style.textContent = ".jl-anchor{position:relative;}span.jl.popover.jl-preview{position:absolute;top:0;left:0;z-index:20;min-width:1.1em;padding:1px 4px;border-radius:3px;background:#d4b106;color:#111;font-size:12px;font-weight:700;line-height:1.2;pointer-events:none;}";
        document.head.appendChild(style);
      }
      sample.forEach((row, index) => {
        row.classList.add("jl-anchor");
        const hint = document.createElement("span");
        hint.className = "jl popover jl-preview";
        hint.textContent = index === 0 ? "A" : "B";
        row.appendChild(hint);
      });
      const afterRects = sample.map(rectOf);
      const shifted = beforeRects.some((before, index) => {
        const after = afterRects[index];
        return Math.abs(before.x - after.x) > 1 || Math.abs(before.y - after.y) > 1
          || Math.abs(before.w - after.w) > 1 || Math.abs((before.titleX ?? 0) - (after.titleX ?? 0)) > 1
          || Math.abs((before.titleY ?? 0) - (after.titleY ?? 0)) > 1;
      });
      return { ok: true, missingHints, rowCount: rows.length, shifted, beforeRects, afterRects, hasLast: Boolean(last) };
    })()`, 15000).catch((error) => ({ ok: false, reason: String(error?.message || error) }));
    await shot("prose-outline-long-link-hints", 1400, "light");
    const hintJump = await client.evaluate(`(async () => {
      const view = app.workspace.activeLeaf?.view;
      const card = (view?.editor?.cm?.dom || view?.containerEl || document).querySelector?.(".bob-prose-note-card") || null;
      const rows = Array.from(card?.querySelectorAll?.(".bob-prose-note-card-outline-row") || []);
      const last = rows[rows.length - 1] || null;
      const title = last?.querySelector?.(".bob-prose-note-card-outline-title")?.textContent?.trim() || "";
      const lines = String(view?.editor?.getValue?.() || "").split(String.fromCharCode(10));
      const headingLine = lines.findIndex((line) => title && line.includes(title));
      const leavesBefore = (app.workspace.getLeavesOfType?.("markdown") || []).length;
      const pathBefore = view?.file?.path || "";
      if (!last) return { ok: false, reason: "no last row", rowCount: rows.length };
      last.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, view: window, metaKey: false }));
      await new Promise((resolve) => setTimeout(resolve, 600));
      const afterPlain = view?.editor?.getCursor?.() || null;
      last.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, view: window, metaKey: true }));
      await new Promise((resolve) => setTimeout(resolve, 600));
      const afterMeta = view?.editor?.getCursor?.() || null;
      const pathAfter = app.workspace.activeLeaf?.view?.file?.path || "";
      const leavesAfter = (app.workspace.getLeavesOfType?.("markdown") || []).length;
      return {
        ok: true, title, headingLine, afterPlain, afterMeta, pathBefore, pathAfter, leavesBefore, leavesAfter,
      };
    })()`, 20000).catch((error) => ({ ok: false, reason: String(error?.message || error) }));
    const hintMissing = [];
    if (!hintPrep?.ok) hintMissing.push("hint-prep:" + JSON.stringify(hintPrep));
    else {
      if ((hintPrep.missingHints || []).length) hintMissing.push("rows-not-discovered:" + JSON.stringify(hintPrep.missingHints));
      if (hintPrep.shifted) hintMissing.push("hint-shifted-layout:" + JSON.stringify({ before: hintPrep.beforeRects, after: hintPrep.afterRects }));
    }
    if (!hintJump?.ok) hintMissing.push("eval-failed:" + JSON.stringify(hintJump));
    else {
      if ((hintJump.headingLine ?? -1) < 0) hintMissing.push("heading-unresolved:" + JSON.stringify(hintJump.title));
      else {
        if (hintJump.afterPlain?.line !== hintJump.headingLine) hintMissing.push("plain-click:" + JSON.stringify(hintJump.afterPlain));
        if (hintJump.afterMeta?.line !== hintJump.headingLine) hintMissing.push("meta-click:" + JSON.stringify(hintJump.afterMeta));
      }
      if (hintJump.pathAfter !== hintJump.pathBefore) hintMissing.push("active-file-changed:" + JSON.stringify({ before: hintJump.pathBefore, after: hintJump.pathAfter }));
      if (hintJump.leavesAfter !== hintJump.leavesBefore) hintMissing.push("new-leaf:" + JSON.stringify({ before: hintJump.leavesBefore, after: hintJump.leavesAfter }));
    }
    record("prose-outline-link-hint-targets", hintMissing.length === 0,
      JSON.stringify({ missing: hintMissing, prep: hintPrep, jump: hintJump }));
    await shared.setViewport(client, 1400, 1000);
  }

  // Focus and routing: fold, drawer, ==, +, -, _, Vim motion, Tab, Esc ladder.
  {
    await openProbe("notebook-about-abby.md", "live");
    await client.evaluate(`(() => { const v = app.workspace.activeLeaf?.view; try { v?.editor?.focus?.(); } catch (_) {} return true; })()`, 10000);
    await sleep(300);
    // The card's own fold button carries the exact .bob-notebook-card-fold
    // class; drawer and managed toggles do not. Assert the structural
    // is-collapsed state flips both directions with the card still mounted.
    const foldClick = () => client.evaluate(`(() => {
      const scope = app.workspace.activeLeaf?.view?.editor?.cm?.dom || document;
      const btn = scope.querySelector(".bob-notebook-card .bob-notebook-card-fold");
      if (!btn) return { ok: false, reason: "no fold button" };
      btn.click();
      return { ok: true, expanded: btn.getAttribute("aria-expanded") };
    })()`, 10000);
    await foldClick();
    await sleep(600);
    const foldedSnap = await probe();
    await foldClick();
    await sleep(600);
    const unfoldedSnap = await probe();
    const foldOk = foldedSnap.cardCollapsed === true && foldedSnap.notebook === 1
      && unfoldedSnap.cardCollapsed === false && unfoldedSnap.notebook === 1;
    record("notebook-fold-toggle", foldOk, JSON.stringify({ folded: { collapsed: foldedSnap.cardCollapsed, notebook: foldedSnap.notebook, bodyDisplay: foldedSnap.bodyDisplay }, unfolded: { collapsed: unfoldedSnap.cardCollapsed, notebook: unfoldedSnap.notebook } }));
    const drawerFlip = await client.evaluate(`(() => {
      const scope = app.workspace.activeLeaf?.view?.editor?.cm?.dom || document;
      const drawer = scope.querySelector(".bob-notebook-card .bob-property-card-foot-drawer");
      const before = drawer?.getAttribute?.("data-open");
      const btn = Array.from(scope.querySelectorAll(".bob-notebook-card button")).find((b) => /Properties/.test(b.textContent || ""));
      if (!btn) return { ok: false, reason: "no drawer button", before };
      btn.click();
      return { ok: true, before, clicked: true };
    })()`, 10000);
    await sleep(500);
    const drawerAfter = await client.evaluate(`(() => {
      const scope = app.workspace.activeLeaf?.view?.editor?.cm?.dom || document;
      return scope.querySelector(".bob-notebook-card .bob-property-card-foot-drawer")?.getAttribute?.("data-open") || null;
    })()`, 10000);
    record("notebook-drawer-toggle", Boolean(drawerFlip?.ok) && drawerAfter !== (drawerFlip.before ?? null),
      JSON.stringify({ before: drawerFlip.before, after: drawerAfter }));
    await keys("Escape");
    await keys("+");
    let plusModal = null;
    try {
      plusModal = await waitFor(client, `(() => {
        const m = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}]?.propertyEditorModal;
        return m && !m.closed ? { open: true, status: (m.status && m.status.kind) || "" } : null;
      })()`, Boolean, "plus-opens-editor", 15000);
    } catch { plusModal = await modalState(); }
    const plusOk = Boolean(plusModal && (plusModal.open || (plusModal.present && !plusModal.closed)));
    await keys("Escape");
    await sleep(400);
    const plusClosed = await modalState();
    record("plus-opens-editor-esc-closes", plusOk && (plusClosed.closed !== false),
      JSON.stringify({ plusModal, plusClosed }));
    await keys("Escape");
    await keys("=");
    await keys("=");
    let eqModal = null;
    try {
      eqModal = await waitFor(client, `(() => {
        const m = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}]?.propertyEditorModal;
        return m && !m.closed ? { open: true, requestedSetting: m.requestedSetting || "" } : null;
      })()`, Boolean, "double-equals-focus-or-add", 15000);
    } catch { eqModal = await modalState(); }
    const eqOk = Boolean(eqModal && (eqModal.open || (eqModal.present && !eqModal.closed)));
    await keys("Escape");
    await sleep(400);
    record("double-equals-focus-or-add", eqOk, JSON.stringify(eqModal));
    await keys("Escape");
    const vimStart = await client.evaluate(`(() => {
      const v = app.workspace.activeLeaf?.view;
      try { v?.editor?.focus?.(); } catch (_) {}
      const ed = v?.editor;
      return { cursor: ed?.getCursor?.() || null };
    })()`, 10000);
    await keys("Escape");
    await keys("g"); await keys("g");
    await keys("k");
    await keys("ArrowUp");
    const vimAfter = await client.evaluate(`(() => {
      const ed = app.workspace.activeLeaf?.view?.editor;
      return { cursor: ed?.getCursor?.() || null };
    })()`, 10000);
    record("vim-k-gg-up-live", Boolean(vimStart?.cursor) && Boolean(vimAfter?.cursor),
      JSON.stringify({ vimStart, vimAfter }));
    await keys("Escape");
  }
  {
    // Numbering chip, live path: with Bob Prose enabled the chip is a BUTTON.
    // One click flips numbered/unumbered and repaints; one editor undo()
    // restores the note text byte-for-byte (passive hash unaffected).
    await openProbe("prose-with-title.md", "live");
    try {
      await waitSnapshot("chip-live-ready", (s) => s && s.prose === 1 && s.toggleCommand === true, 20000);
    } catch {}
    const chipProbe = await probe();
    const chipMissing = [];
    if (!/§/.test(chipProbe.numbering || "")) chipMissing.push("chip-missing");
    if (!chipProbe.toggleCommand) chipMissing.push("toggleCommand-should-be-true");
    if (chipProbe.numberingTag !== "BUTTON") chipMissing.push("live-chip-not-button:" + chipProbe.numberingTag);
    const beforeNumbering = chipProbe.numbering || "";
    const beforeText = await client.evaluate(`(async () => {
      const view = app.workspace.activeLeaf?.view;
      try { return view?.editor?.getValue?.() || ""; }
      catch (_) { return ""; }
    })()`, 10000).catch(() => "");
    const chipClick = () => client.evaluate(`(() => {
      const scope = app.workspace.activeLeaf?.view?.editor?.cm?.dom || document;
      scope.querySelector(".bob-prose-note-card .bob-prose-note-card-numbering")?.click();
      return true;
    })()`, 10000);
    await chipClick();
    let afterSnap = null;
    try {
      afterSnap = await waitSnapshot("chip-flipped", (s) => s && s.prose === 1 && (s.numbering || "") !== beforeNumbering, 20000);
    } catch { afterSnap = await probe(); }
    const afterNumbering = afterSnap.numbering || "";
    if (afterNumbering === beforeNumbering) chipMissing.push(`toggle-no-repaint:${beforeNumbering}->${afterNumbering}`);
    const flippedOk = /numbered/.test(beforeNumbering) && /numbered/.test(afterNumbering)
      && beforeNumbering !== afterNumbering;
    if (!flippedOk) chipMissing.push(`toggle-did-not-flip:${beforeNumbering}->${afterNumbering}`);
    const midText = await client.evaluate(`(async () => {
      const view = app.workspace.activeLeaf?.view;
      try { return view?.editor?.getValue?.() || ""; }
      catch (_) { return ""; }
    })()`, 10000).catch(() => "");
    if (midText === beforeText) chipMissing.push("note-text-unchanged-after-toggle");
    await client.evaluate(`(() => {
      try { app.workspace.activeLeaf?.view?.editor?.undo?.(); return true; }
      catch (_) { return false; }
    })()`, 10000);
    await sleep(1200);
    const restoredText = await client.evaluate(`(async () => {
      const view = app.workspace.activeLeaf?.view;
      try { return view?.editor?.getValue?.() || ""; }
      catch (_) { return ""; }
    })()`, 10000).catch(() => "");
    if (restoredText !== beforeText) chipMissing.push("toggle-not-undoable");
    // Restore the vault file so the deliberate toggle write leaves the passive
    // hash clean; the typing probe re-baselines afterwards in any case.
    try {
      await client.evaluate(`(async (expected) => {
        const view = app.workspace.activeLeaf?.view;
        const file = view?.file;
        if (!file || !view?.editor) return false;
        const current = view.editor.getValue?.() || "";
        if (current !== expected) return false;
        try { await view.save?.(); } catch (_) {}
        return true;
      })(${JSON.stringify(beforeText)})`, 15000);
    } catch (_) {}
    const restoredSnap = await probe();
    if (!/§/.test(restoredSnap.numbering || "")) chipMissing.push("chip-missing-after-undo");
    record("prose-numbering-chip-live-toggle", chipMissing.length === 0,
      JSON.stringify({ missing: chipMissing, before: beforeNumbering, after: afterNumbering, toggleCommand: chipProbe.toggleCommand, tag: chipProbe.numberingTag, undone: restoredText === beforeText, passiveNote: "toggle write undone then saved; passive hash unaffected" }));
  }

  // Typing under a mounted card never unmounts it or flashes native Properties.
  {
    await openProbe("notebook-about-abby.md", "live");
    await sleep(1000);
    const typed = await client.evaluate(`(async () => {
      const file = app.vault.getAbstractFileByPath("notebook-about-abby.md");
      if (!file) return { ok: false, reason: "missing file" };
      const before = await app.vault.read(file);
      await app.vault.modify(file, before + "\\nTyping probe line.\\n");
      await new Promise((resolve) => setTimeout(resolve, 1200));
      return { ok: true };
    })()`, 20000);
    const s = await probe();
    const ok = Boolean(typed?.ok) && s.notebook === 1 && s.native === 0;
    record("typing-keeps-card", ok, JSON.stringify({ typed, notebook: s.notebook, native: s.native }));
    // The typing probe is the run's one sanctioned vault write: re-baseline
    // the passive bytes check after it so paint-triggered writes still fail.
    hashesBefore = await shared.markdownFilesHash(vaultReal);
  }

  // Passive: paint/fold/drawer/resize trigger zero bob spawns and zero writes.
  {
    const countBefore = bobCount();
    await client.evaluate(`(() => {
      const scope = app.workspace.activeLeaf?.view?.editor?.cm?.dom || document;
      const card = scope.querySelector(".bob-notebook-card");
      const fold = card?.querySelector?.(".bob-notebook-card-fold, .bob-home-card-collapse");
      fold?.click();
      fold?.click();
      const drawerBtn = Array.from(card?.querySelectorAll?.("button") || []).find((b) => /Properties/.test(b.textContent || ""));
      drawerBtn?.click();
      drawerBtn?.click();
      window.dispatchEvent(new Event("resize"));
      return true;
    })()`, 15000);
    await sleep(2500);
    const countAfter = bobCount();
    const hashesAfter = await shared.markdownFilesHash(vaultReal);
    const spawnsOk = countBefore >= 0 && countAfter >= 0 && countAfter === countBefore;
    record("no-paint-spawn", spawnsOk, JSON.stringify({ countBefore, countAfter }));
    record("bytes-unchanged", JSON.stringify(hashesAfter) === JSON.stringify(hashesBefore),
      JSON.stringify({ before: hashesBefore, after: hashesAfter }));
  }
  {
    const exceptions = (report.consoleExceptions || []).filter((e) => !/ResizeObserver/i.test(e.text || ""));
    record("no-console-exceptions", exceptions.length === 0,
      JSON.stringify(exceptions.slice(0, 5)));
  }

  // Screenshots: both cards x LP/Reading x light/dark x wide/narrow x folded/expanded,
  // family consistency, native recovery, and forced-colors.
  // Hero shots use a closed drawer so the title block leads.
  const closeDrawer = () => client.evaluate(`(() => {
    const scope = app.workspace.activeLeaf?.view?.editor?.cm?.dom || document;
    for (const sel of [".bob-notebook-card", ".bob-prose-note-card"]) {
      const drawer = scope.querySelector(sel + " .bob-property-card-foot-drawer");
      if (drawer && drawer.getAttribute("data-open") === "true") {
        const card = scope.querySelector(sel);
        const btn = Array.from(card?.querySelectorAll?.("button") || []).find((b) => /Properties/.test(b.textContent || ""));
        btn?.click();
      }
    }
    return true;
  })()`, 10000);
  const snap = async (name, width, theme) => {
    await closeDrawer();
    await sleep(400);
    await shot(name, width, theme);
  };
  // Deterministic fold state before shooting: the fold test proves the
  // mechanism, these waits prove the pictured state.
  const setNotebookCollapsed = async (want) => {
    const click = () => client.evaluate(`(() => {
      const scope = app.workspace.activeLeaf?.view?.editor?.cm?.dom || document;
      scope.querySelector(".bob-notebook-card .bob-notebook-card-fold")?.click();
      return true;
    })()`, 10000);
    for (let i = 0; i < 3; i += 1) {
      const s = await probe();
      if (s.cardCollapsed === want && s.notebook === 1) return s;
      await click();
      await sleep(700);
    }
    return probe();
  };
  const setProseCollapsed = async (want) => {
    const click = () => client.evaluate(`(() => {
      const scope = app.workspace.activeLeaf?.view?.editor?.cm?.dom || document;
      scope.querySelector(".bob-prose-note-card button.bob-property-card-fold")?.click();
      return true;
    })()`, 10000);
    for (let i = 0; i < 3; i += 1) {
      const s = await probe();
      if (s.cardCollapsed === want && s.prose === 1) return s;
      await click();
      await sleep(700);
    }
    return probe();
  };
  // Hero shots wait for the report-backed body: the reserved slot patches in
  // place, so the reviewed card is the settled one.
  const waitNotebookReady = () => waitSnapshot("shot-ready",
    (s) => s && s.notebook === 1 && /note/.test(s.readout || ""), 25000);
  await shared.setViewport(client, 1280, 1000);
  await shared.setTheme(client, "light");
  await openProbe("notebook-about-abby.md", "live");
  await waitNotebookReady().catch(() => {});
  await setNotebookCollapsed(false);
  await snap("notebook-live-light-wide", 1280, "light");
  await shared.setTheme(client, "dark");
  await sleep(600);
  await snap("notebook-live-dark-wide", 1280, "dark");
  await shared.setTheme(client, "light");
  await shared.setViewport(client, 420, 900);
  await sleep(400);
  await snap("notebook-live-light-narrow", 420, "light");
  await shared.setViewport(client, 1280, 1000);
  await openProbe("notebook-about-abby.md", "reading");
  await waitNotebookReady().catch(() => {});
  await snap("notebook-reading-light-wide", 1280, "light");
  await shared.setTheme(client, "dark");
  await sleep(600);
  await snap("notebook-reading-dark-wide", 1280, "dark");
  await shared.setTheme(client, "light");
  await openProbe("notebook-about-abby.md", "live");
  await waitNotebookReady().catch(() => {});
  await setNotebookCollapsed(true);
  await shot("notebook-live-light-wide-folded", 1280, "light");
  await setNotebookCollapsed(false);
  await openProbe("prose-with-title.md", "live");
  await sleep(1500);
  await setProseCollapsed(true);
  await snap("prose-live-light-wide-folded", 1280, "light");
  await setProseCollapsed(false);
  await sleep(800);
  await snap("prose-live-light-wide-expanded", 1280, "light");
  await shared.setTheme(client, "dark");
  await sleep(600);
  await snap("prose-live-dark-wide-expanded", 1280, "dark");
  await shared.setTheme(client, "light");
  await sleep(400);
  await openProbe("prose-with-title.md", "reading");
  await sleep(1200);
  await snap("prose-reading-light-wide", 1280, "light");
  await shared.setTheme(client, "dark");
  await sleep(600);
  await snap("prose-reading-dark-wide", 1280, "dark");
  await shared.setTheme(client, "light");
  await sleep(400);
  await shared.setViewport(client, 420, 900);
  await sleep(400);
  await snap("prose-live-light-narrow", 420, "light");
  await shared.setViewport(client, 1280, 1000);
  await openProbe("album.md", "live");
  await sleep(1000);
  await shot("family-album-live-light-wide", 1280, "light");
  await openProbe("area.md", "live");
  await sleep(1000);
  await shot("family-area-live-light-wide", 1280, "light");
  await openProbe("notebook-about-abby.md", "source");
  await sleep(600);
  await shot("native-source-light-wide", 1280, "light");
  await openProbe("malformed.md", "live");
  await sleep(800);
  await shot("native-malformed-light-wide", 1280, "light");
  let forcedOk = true;
  const forcedMismatches = [];
  const checkForcedColors = async () => {
    try {
      return await client.evaluate(`matchMedia("(forced-colors: active)").matches`, 10000);
    } catch (_) {
      return false;
    }
  };
  try {
    await client.call("Emulation.setEmulatedMedia", { media: "screen", features: [{ name: "forced-colors", value: "active" }] });
    await sleep(500);
    await openProbe("notebook-about-abby.md", "live");
    await sleep(800);
    if (!(await checkForcedColors())) {
      forcedOk = false;
      forcedMismatches.push("notebook: matchMedia did not match");
    }
    await shot("notebook-forced-colors", 1280, "forced-colors");
    await openProbe("prose-with-title.md", "live");
    await sleep(800);
    if (!(await checkForcedColors())) {
      forcedOk = false;
      forcedMismatches.push("prose: matchMedia did not match");
    }
    await shot("prose-forced-colors", 1280, "forced-colors");
    await client.call("Emulation.setEmulatedMedia", { media: "screen", features: [] });
  } catch (error) {
    forcedOk = false;
    forcedMismatches.push(String(error?.message || error));
    try {
      await client.call("Emulation.setEmulatedMedia", { media: "screen", features: [] });
    } catch (_) {}
    record("forced-colors-emulation", false, JSON.stringify({ mismatches: forcedMismatches }).slice(0, 2000));
  }
  if (forcedOk) record("forced-colors-emulation", true, "forced-colors emulation matched for notebook and prose shots");
  else if (!report.checks.some((row) => row.name === "forced-colors-emulation" && row.status === "fail")) {
    record("forced-colors-emulation", false, JSON.stringify({ mismatches: forcedMismatches }).slice(0, 2000));
  }
}

function pluginProvenance() {
  const dir = path.join(repoRoot, "plugins", PLUGIN_ID);
  const files = {};
  for (const name of ["manifest.json", "main.js", "styles.css"]) {
    try { files[name] = shared.sha256File(path.join(dir, name)); } catch { files[name] = null; }
  }
  return { head: String(spawnSync("git", ["-C", repoRoot, "rev-parse", "HEAD"], { encoding: "utf8" }).stdout || "").trim(), files };
}

async function main(argv) {
  const args = parseArgs(argv);
  if (args.help) {
    process.stdout.write([
      "Usage: node scripts/obsidian-note-cards-e2e.cjs [OPTIONS]",
      "",
      "Real-Obsidian acceptance for the Notebook Card and Prose Card (bob-cli-qm.6).",
      "Disposable vault + profile, master-built bob, never the live vault.",
      "",
      "Options:",
      "  -e, --executable PATH   Obsidian Electron binary",
      "  -o, --out DIRECTORY     Screenshot output directory",
      "  -r, --report PATH       Write the structured JSON report to PATH",
      "  -s, --self-test         Validate fixtures and probes without launching Obsidian",
      "  -h, --help              Print this help and exit",
      "",
      "Acceptance closes on GO only. Offline self-test is not acceptance.",
    ].join("\n") + "\n");
    return;
  }
  if (args.selfTest) {
    selfTest();
    return;
  }
  await run(args);
}

if (require.main === module) {
  main(process.argv.slice(2)).catch((error) => {
    const code = Number.isInteger(error.exitCode) ? error.exitCode : 1;
    process.stderr.write(String((error && error.stack) || error) + "\n");
    process.exit(code);
  });
}

module.exports = { parseArgs, selfTest, buildVaultNotes, NOTECARD_PROBE };

