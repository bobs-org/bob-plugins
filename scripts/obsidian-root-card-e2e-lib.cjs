// Offline fixtures, probes, and acceptance inventory for the real-Obsidian
// Root Card proof (bob-cli-t6.6, parameterized for vault.root_file). Nothing
// here launches Obsidian; the runner does. Fixtures are synthetic and never
// copied from the live vault.
"use strict";

const assert = require("node:assert/strict");

const FIXTURE_TODAY = "2026-12-02";
const FIXTURE_CLOCK = `${FIXTURE_TODAY}T12:00:00`;
const NARROW_VIEWPORT = 420;
const WIDE_VIEWPORT = 1400;
const HELP_TEXT = [
  "Usage: node scripts/obsidian-root-card-e2e.cjs [OPTIONS]",
  "",
  "Prove the path-canonical Root Card in an isolated real Obsidian vault.",
  "Runs with stub reports by default, or real bob when BOB_BIN and BOB_CLI_DIR are set.",
  "Run the real matrix under xvfb-run -a on Linux.",
  "--self-test never launches Obsidian and is not acceptance.",
  "",
  "  -e, --executable PATH   Obsidian Electron binary",
  "  -o, --out DIRECTORY     Save PNG screenshots here",
  "  -r, --report PATH       Write the structured JSON report here",
  "  --root-file STEM        Configured vault.root_file stem (default: root)",
  "  --config PATH           Isolated Bob config.yml path (overrides generated config)",
  "  --stub-bob              Use stub bob reports even if BOB_BIN/BOB_CLI_DIR are set",
  "  -s, --self-test         Validate fixtures and probes without launching apps",
  "  -h, --help              Print this help",
].join("\n");

function rootLabelFor(rootStem = "root") {
  const stem = String(rootStem || "root").trim() || "root";
  return stem[0].toUpperCase() + stem.slice(1);
}

function pathsFor(rootStem = "root") {
  const stem = String(rootStem || "root").trim() || "root";
  const paths = {
    root: `${stem}.md`,
    namesake: "_generated/tag_pages/topic/root.md",
    legacyOrg: "legacy_org.md",
    type: "type.md",
    allTime: "all_time.md",
    year: "2026.md",
    quarter: "2026/2026-Q4.md",
    today: "2026/20261202.md",
    stray: "stray.md",
    love: "love.md",
    work: "work.md",
    health: "health.md",
    home: "home.md",
    money: "money.md",
    play: "play.md",
    bank: "bank.md",
    embed: "embed-host.md",
    hover: "hover-host.md",
    ordinary: "ordinary.md",
    malformed: "malformed.md",
    canvas: "board.canvas",
    deep: "work/tools/deep.md",
  };
  if (stem !== "root") {
    paths.decoyRoot = "root.md";
    paths.nestedRoot = `sub/${stem}.md`;
  }
  return Object.freeze(paths);
}

const PATHS = pathsFor("root");

const AREA_HUES = Object.freeze([
  { path: PATHS.love, title: "Love", hue: "magenta" },
  { path: PATHS.work, title: "Work", hue: "blue" },
  { path: PATHS.health, title: "Health", hue: "green" },
  { path: PATHS.home, title: "Home", hue: "yellow" },
  { path: PATHS.money, title: "Money", hue: "cyan" },
  { path: PATHS.play, title: "Play", hue: "orange" },
]);

function warmAreasReportFor(rootStem = "root") {
  const stem = String(rootStem || "root").trim() || "root";
  const rootPath = `${stem}.md`;
  return Object.freeze({
    schema_version: 1,
    ok: true,
    command: "list",
    root: { state: "found", path: rootPath, stem },
    areas: AREA_HUES.map((row) => ({
      path: row.path, stem: row.path.replace(/\.md$/, ""), link: `[[${row.path.replace(/\.md$/, "")}]]`,
      title: row.title, titled: true, summary: `${row.title} area.`, parent: rootPath,
      parent_raw: `[[${stem}]]`, depth: 1, top: row.path.replace(/\.md$/, ""), hue: row.hue,
      hue_source: "color", children: [], projects: { direct: 0, subtree: 0 },
      today: { direct: 0, subtree: 0 }, issues: [],
    })),
    catalogs: [{
      host: stem, path: rootPath, kind: "root", state: "current",
      rows: AREA_HUES.map((row) => ({ path: row.path, link: row.path.replace(/\.md$/, ""), depth: 0 })),
      issues: [],
    }],
    findings: [],
    counts: { areas: 6, top_level: 6, hosts: 1, errors: 0, warnings: 0,
      catalogs: { current: 1, missing: 0, stale: 0, damaged: 0 } },
  });
}

const WARM_AREAS_REPORT = warmAreasReportFor("root");

function parseArgs(argv) {
  const args = {
    executable: null, out: null, report: null, rootFile: "root",
    config: null, stubBob: false, selfTest: false, help: false,
  };
  const input = Array.isArray(argv) ? argv.slice() : [];
  const value = (flag, name, index) => {
    const next = input[index];
    if (!next || next.startsWith("-")) throw new Error(flag + " requires a " + name + " value");
    return next;
  };
  for (let i = 0; i < input.length; i += 1) {
    const flag = input[i];
    if (flag === "-e" || flag === "--executable" || flag === "--obsidian-bin") {
      args.executable = value("--executable", "PATH", ++i);
    } else if (flag === "-o" || flag === "--out") args.out = value("--out", "DIRECTORY", ++i);
    else if (flag === "-r" || flag === "--report") args.report = value("--report", "PATH", ++i);
    else if (flag === "--root-file") args.rootFile = value("--root-file", "STEM", ++i);
    else if (flag === "--config") args.config = value("--config", "PATH", ++i);
    else if (flag === "--stub-bob") args.stubBob = true;
    else if (flag === "-s" || flag === "--self-test") args.selfTest = true;
    else if (flag === "-h" || flag === "--help") args.help = true;
    else throw new Error("Unknown argument: " + flag);
  }
  return args;
}

function yaml(fields, body) {
  const lines = Object.entries(fields).map(([key, value]) => {
    if (Array.isArray(value)) return `${key}:\n${value.map((item) => `  - ${JSON.stringify(item)}`).join("\n")}`;
    if (typeof value === "string" && value.includes("\n")) {
      return `${key}:\n${value.split("\n").map((line) => `  ${line}`).join("\n")}`;
    }
    return `${key}: ${typeof value === "string" ? JSON.stringify(value) : String(value)}`;
  });
  return `---\n${lines.join("\n")}\n---\n${body}`;
}

function areaNote(title, hue, body, rootStem = "root") {
  return yaml({
    type: "[[area]]", parent: `[[${rootStem}]]`, aliases: [title],
    summary: `${title} area.`, color: hue,
  }, `# ${title}\n\n${body}\n`);
}

function fixtureNotes(rootStem = "root") {
  const stem = String(rootStem || "root").trim() || "root";
  const P = pathsFor(stem);
  const notes = {
    [P.root]: [
      "---",
      "summary:",
      "  Every note's parent chain ends here — life in areas, time in periods, kinds in",
      "  types.",
      "aliases:",
      "  - org",
      "---",
      "",
      "# Bugyi’s Obsidian",
      "",
      "The root of the Bob vault: every note's `parent:` chain ends here. Life is organized",
      "into [[area|areas]], time into [[all_time|periods]], and notes into [[type|types]];",
      "the zorg-era hubs rest in [[legacy_org]]. Day-to-day work happens on [[dash]].",
      "",
      "## Areas",
      "",
      "> [!areas]",
      ...AREA_HUES.map((row) => `> - [[${row.path.replace(/\.md$/i, "")}]]`),
      "",
    ].join("\n"),
    [P.namesake]: yaml({ aliases: ["Tag root"] }, "# Tag page named root\n\nA namesake that must never mount the Root Card.\n"),
    [P.legacyOrg]: yaml({
      parent: `[[${stem}]]`,
      summary: "Zorg-era hub notes from the old org.zo root, kept for history.",
    }, "# Legacy org\n\nThese hubs hung from the old org.md root.\n"),
    [P.type]: yaml({
      parent: `[[${stem}]]`,
      summary: "The kinds of Bob notes; each child is a type: value other notes point at.",
    }, "# Type\n\nKinds of Bob notes.\n"),
    [P.allTime]: yaml({ parent: `[[${stem}]]` }, `# All time\n\n[[${stem}|↑ ${stem}]]\n`),
    [P.year]: yaml({ type: "[[year]]", parent: "[[all_time]]" }, "# 2026\n"),
    [P.quarter]: yaml({ type: "[[quarter]]", parent: "[[2026]]" }, "# 2026-Q4\n"),
    [P.today]: yaml({ type: "[[day]]", parent: "[[2026/2026-Q4]]" }, "# Wed 2 Dec\n"),
    [P.stray]: yaml({ parent: `[[${stem}]]` }, "# Stray\n\nA direct child with no summary.\n"),
    [P.love]: areaNote("Love", "magenta", "Love area body.", stem),
    [P.work]: areaNote("Work", "blue", "Work area body.", stem),
    [P.health]: areaNote("Health", "green", "Health area body.", stem),
    [P.home]: areaNote("Home", "yellow", "Home area body.", stem),
    [P.money]: areaNote("Money", "cyan", "Money area body.", stem),
    [P.play]: areaNote("Play", "orange", "Play area body.", stem),
    [P.bank]: [
      "---",
      `parent: "[[${stem}]]"`,
      'summary: "Synthetic bank family comparator."',
      "created: 2026-11-11T11:31:42-05:00",
      "bank:",
      "  accounts:",
      "    checking:",
      '      label: "Example Checking"',
      "      kind: checking",
      "      start: 2026-11-11",
      "  categories:",
      "    coffee: { label: Coffee, hotkey: c, group: Everyday }",
      '    housing: { label: Housing, hotkey: "1", group: Bills }',
      "---",
      "",
      "# 🏦 Bank",
      "",
      "Family comparator for the Root Card.",
      "",
      "```bob-bank",
      "view: queue",
      "```",
      "",
    ].join("\n"),
    [P.embed]: ["---", 'type: "[[note]]"', 'parent: "[[work]]"', "---", "", "# Embed host", "", `![[${stem}]]`, ""].join("\n"),
    [P.hover]: ["---", 'type: "[[note]]"', 'parent: "[[work]]"', "---", "", "# Hover host", "", `See [[${stem}|the vault root]].`, ""].join("\n"),
    [P.ordinary]: ["---", 'type: "[[note]]"', 'parent: "[[work]]"', "---", "", "# Ordinary", "", "A plain note.", ""].join("\n"),
    [P.malformed]: ["---", "summary: broken", "", "# Broken YAML", ""].join("\n"),
    [P.canvas]: JSON.stringify({
      nodes: [{ id: "card", type: "file", file: P.root, x: 0, y: 0, width: 400, height: 300 }],
      edges: [],
    }, null, 2),
    [P.deep]: yaml({ type: "[[area]]", parent: "[[work]]", aliases: ["Deep"] }, "# Deep\n\nA nested area for Open vault root.\n"),
  };
  if (P.decoyRoot) {
    notes[P.decoyRoot] = yaml({ type: "[[area]]", parent: "[[work]]", aliases: ["Decoy Root"] }, "# Decoy Root\n\nOrdinary note once root_file moves.\n");
  }
  if (P.nestedRoot) {
    notes[P.nestedRoot] = yaml({ type: "[[project]]", parent: "[[work]]", aliases: ["Nested"] }, "# Nested\n\n- [ ] #task #prj Nested ^prj\n");
  }
  return notes;
}

function screenshotNeeds() {
  const names = [];
  for (const state of ["cold", "warm"]) {
    for (const mode of ["live", "reading"]) {
      for (const theme of ["light", "dark"]) {
        for (const width of ["narrow", "wide"]) names.push(`root-${state}-${mode}-${theme}-${width}`);
      }
    }
  }
  for (const card of ["area", "bank"]) {
    for (const mode of ["live", "reading"]) {
      for (const theme of ["light", "dark"]) {
        for (const width of ["narrow", "wide"]) names.push(`${card}-${mode}-${theme}-${width}`);
      }
    }
  }
  return names;
}

const REQUIRED_CHECKS = Object.freeze([
  "plugin-loaded",
  "root-live-takeover", "root-reading-takeover",
  "namesake-never-mounts", "typed-root-still-root",
  "warm-areas-and-ring", "cold-no-areas-neutral-ring",
  "missing-week-dashed", "midnight-today-chip",
  "branches-lists-children", "branches-keys",
  "open-vault-root-command", "open-vault-root-hotkey",
  "at-root-notice", "areas-chip-opens", "time-chip-opens",
  "mod-click-tab", "hover-preview",
  "source-native", "embed-native", "hover-native", "canvas-native",
  "print-native", "mobile-no-overflow", "malformed-native",
  "source-cache-mismatch", "path-change-native", "failed-mount-native",
  "unload-restores",
  "pending-capability-native", "absent-old-bob-native", "failed-probe-native",
  "stale-late-native",
  "bytes-unchanged", "no-paint-spawn",
  "screenshots-captured", "no-console-exceptions",
  "areas-cabinet-minus-2", "areas-ladder", "top-level-up-root", "no-root-crumb",
]);

function takeoverFailures(probe, mode, rootStem = "root") {
  const failures = [];
  if (!probe) return ["missing probe"];
  if (mode && probe.mode !== mode) failures.push("mode " + probe.mode);
  if (probe.root !== 1) failures.push("root card count " + probe.root);
  if (probe.area) failures.push("area card mounted");
  if (probe.nativeVisible) failures.push("native Properties still visible");
  if (probe.foot !== 1) failures.push("foot count " + probe.foot);
  const expectedWord = rootLabelFor(rootStem);
  if (!new RegExp(`^${expectedWord}$`, "i").test(String(probe.kicker || "").trim())) {
    failures.push("kicker " + JSON.stringify(probe.kicker) + " (expected " + expectedWord + ")");
  }
  if (!String(probe.title || "").trim()) failures.push("title missing");
  if (mode === "reading" && (probe.h1 || 0) !== 0) failures.push("H1 still visible");
  if (!probe.owns) failures.push("does not own frontmatter");
  return failures;
}

const PROBE_SOURCE = `(() => {
  const leaf = app.workspace.getLeafById(app.workspace.mostRecentLeaf?.id) || app.workspace.activeLeaf;
  const view = leaf?.view || null;
  const mode = !view ? "" : view.getMode?.() === "preview" ? "reading"
    : view.getState?.()?.source ? "source" : "live";
  const viewScope = !view ? document
    : mode === "reading" ? (view.previewMode?.containerEl || document)
    : (view.containerEl || view.contentEl || document);
  const vis = (el) => {
    if (!el || el.isConnected !== true) return false;
    try {
      const style = el.ownerDocument?.defaultView?.getComputedStyle?.(el);
      const rect = el.getBoundingClientRect?.();
      return style?.display !== "none" && style?.visibility !== "hidden"
        && Number(rect?.width) > 0 && Number(rect?.height) > 0;
    } catch (_) { return false; }
  };
  const q = (root, sel) => Array.from((root || document).querySelectorAll(sel));
  const text = (el) => String(el?.textContent || "").replace(/\\s+/g, " ").trim();
  const roots = q(viewScope, ".bob-root-card").filter(vis);
  const areas = q(viewScope, ".bob-home-card:not(.bob-root-card)").filter(vis);
  const natives = q(viewScope, ".metadata-container").filter(vis);
  const card = roots[0] || null;
  const foot = card?.querySelector?.(".bob-property-card-foot") || null;
  const ring = card?.querySelector?.(".bob-root-card-ring");
  const areasRowEl = card?.querySelector?.(".bob-root-card-row-areas") || null;
  const areasChips = q(card, ".bob-root-card-areas-chip");
  const timeChips = q(card, ".bob-root-card-time-chip");
  const stack = card?.querySelector?.(".bob-property-card-cabinets") || viewScope.querySelector?.(".bob-property-card-cabinets");
  const branches = stack?.querySelector?.('[data-cabinet-kind="branches"]');
  const plugin = (() => { try { return app.plugins.plugins["bob-ledger-tools"] || null; } catch (_) { return null; } })();
  const helpers = (() => { try { return plugin?.constructor?.helpers || null; } catch (_) { return null; } })();
  const actual = (() => {
    try {
      if (!helpers || typeof helpers.propertyCardFrontmatterActualOwnership !== "function") return null;
      const kit = mode === "reading"
        ? (view.previewMode?.containerEl?.querySelector?.(".markdown-preview-view") || view.previewMode?.containerEl || document)
        : (view.editor?.cm?.dom || document);
      return helpers.propertyCardFrontmatterActualOwnership(kit, { path: view?.file?.path || "" }) || null;
    } catch (_) { return null; }
  })();
  return {
    path: view?.file?.path || null,
    mode,
    root: roots.length,
    area: areas.length,
    nativeVisible: natives.some(vis),
    nativeCount: natives.length,
    h1: q(viewScope, "h1").filter(vis).length,
    foot: q(viewScope, ".bob-property-card-foot").filter(vis).length,
    kicker: text(card?.querySelector?.(".bob-property-card-kicker, .bob-property-card-identity")),
    ariaLabel: card?.getAttribute?.("aria-label") || "",
    title: text(card?.querySelector?.("[role='heading'], .bob-property-card-title")),
    cardKind: card?.getAttribute?.("data-card-kind") || null,
    lint: q(card, ".bob-root-card-lint").map((el) => text(el)),
    addSummary: q(card, ".bob-root-card-add-summary").filter(vis).length,
    dek: text(card?.querySelector?.(".bob-root-card-dek")),
    ring: ring?.getAttribute?.("data-ring") || null,
    areas: areasChips.map((el) => ({
      label: text(el), hue: el.getAttribute("data-root-hue") || "",
      href: el.getAttribute("data-href") || el.getAttribute("href") || "",
      missing: el.classList.contains("is-missing"),
    })),
    time: timeChips.map((el) => ({
      label: text(el), href: el.getAttribute("data-href") || el.getAttribute("href") || "",
      today: el.classList.contains("is-today"), missing: el.classList.contains("is-missing"),
    })),
    areasRow: Boolean(areasRowEl && vis(areasRowEl)),
    areasRowLabel: text(areasRowEl?.querySelector?.(".bob-root-card-row-label")),
    timeRow: Boolean(card?.querySelector?.(".bob-root-card-row-time") && vis(card.querySelector(".bob-root-card-row-time"))),
    cabinetKinds: Array.from(stack?.querySelectorAll?.("[data-cabinet-kind]") || []).map((el) => el.getAttribute("data-cabinet-kind")),
    cabinetKeycaps: Array.from(stack?.querySelectorAll?.("[data-cabinet-kind]") || []).map((el) => ({
      kind: el.getAttribute("data-cabinet-kind"),
      rest: el.querySelector("[data-cabinet-keycap]")?.getAttribute("data-cabinet-rest-key")
        || el.querySelector(".bob-property-card-fold-keycap")?.textContent || "",
      expanded: el.querySelector(".bob-cabinet-toggle")?.getAttribute("aria-expanded") === "true",
    })),
    areasExpanded: stack?.querySelector?.('[data-cabinet-kind="areas"] .bob-cabinet-toggle')?.getAttribute("aria-expanded") === "true",
    branchesExpanded: branches?.querySelector?.(".bob-cabinet-toggle")?.getAttribute("aria-expanded") === "true",
    branchesSummary: text(branches?.querySelector?.(".bob-cabinet-summary")),
    branchesAttention: text(branches?.querySelector?.(".bob-cabinet-attention")),
    branchesText: text(branches),
    branchesRows: Array.from(branches?.querySelectorAll?.("a.internal-link, .bob-cabinet-row") || []).map((el) => text(el)).filter(Boolean),
    propertiesLast: (() => {
      const kinds = Array.from(stack?.querySelectorAll?.("[data-cabinet-kind]") || []).map((el) => el.getAttribute("data-cabinet-kind"));
      return kinds.length > 0 && kinds[kinds.length - 1] === "properties";
    })(),
    owns: Boolean(actual && actual.owned),
    cardWidth: (() => { try { return card?.getBoundingClientRect?.().width || 0; } catch (_) { return 0; } })(),
    cardText: text(card).slice(0, 800),
    leafCount: (app.workspace.getLeavesOfType?.("markdown") || []).length,
    openCommand: Boolean(app.commands?.commands?.["bob-navigation-hotkeys:open-vault-root"]),
  };
})()`;

function selfTest() {
  for (const stem of ["root", "life"]) {
    const P = pathsFor(stem);
    const notes = fixtureNotes(stem);
    const report = warmAreasReportFor(stem);
    for (const name of Object.values(P)) assert.ok(notes[name], `${stem} fixture missing ${name}`);
    assert.match(notes[P.root], /Every note's parent chain ends here/);
    assert.match(notes[P.root], /aliases:\n  - org/);
    assert.match(notes[P.root], /\[!areas\]/);
    assert.match(notes[P.root], /\[\[love\]\]/);
    assert.doesNotMatch(notes[P.root], /^type:/m);
    assert.doesNotMatch(notes[P.root], /^parent:/m);
    const parentRe = new RegExp(`parent: "\\[\\[${stem}\\]\\]"`);
    assert.match(notes[P.legacyOrg], parentRe);
    assert.match(notes[P.type], parentRe);
    assert.match(notes[P.allTime], parentRe);
    assert.match(notes[P.allTime], new RegExp(`\\[\\[${stem}\\|↑ ${stem}\\]\\]`));
    assert.doesNotMatch(notes[P.stray], /^summary:/m);
    assert.doesNotMatch(notes[P.namesake], /^type:/m);
    for (const row of AREA_HUES) {
      assert.match(notes[row.path], new RegExp('type: "\\[\\[area\\]\\]"'));
      assert.match(notes[row.path], parentRe);
      assert.match(notes[row.path], new RegExp('color: "' + row.hue + '"'));
    }
    assert.match(notes[P.embed], new RegExp(`!\\[\\[${stem}\\]\\]`));
    assert.match(notes[P.hover], new RegExp(`\\[\\[${stem}\\|the vault root\\]\\]`));
    assert.match(notes[P.canvas], new RegExp(`${stem}\\.md`));
    assert.ok(!Object.prototype.hasOwnProperty.call(notes, "2026/2026-W49.md"), "week note must stay missing");
    assert.equal(report.root.path, `${stem}.md`);
    assert.equal(report.root.stem, stem);
    assert.equal(report.catalogs[0].path, `${stem}.md`);
    assert.equal(report.catalogs[0].host, stem);
    assert.equal(report.catalogs[0].kind, "root");
    assert.equal(report.areas.length, 6);
    assert.deepEqual(takeoverFailures({
      mode: "live", root: 1, area: 0, nativeVisible: false, foot: 1,
      kicker: rootLabelFor(stem).toUpperCase(), title: "Bugyi’s Obsidian", h1: 0, owns: true,
    }, "live", stem), []);
  }
  const needed = screenshotNeeds();
  assert.equal(needed.length, 16 + 16);
  assert.ok(needed.includes("root-cold-live-light-wide"));
  assert.ok(needed.includes("root-warm-reading-dark-narrow"));
  assert.ok(needed.includes("area-live-light-wide"));
  assert.ok(needed.includes("bank-reading-dark-narrow"));
  assert.equal(new Set(needed).size, needed.length);
  assert.equal(new Set(REQUIRED_CHECKS).size, REQUIRED_CHECKS.length);
  const parsed = parseArgs(["-s", "-o", "/tmp/out", "-r", "/tmp/report.json", "-e", "/opt/obsidian", "--root-file", "life", "--config", "/tmp/c.yml", "--stub-bob"]);
  assert.ok(parsed.selfTest && parsed.out === "/tmp/out" && parsed.executable === "/opt/obsidian" && parsed.rootFile === "life" && parsed.config === "/tmp/c.yml" && parsed.stubBob);
  assert.throws(() => parseArgs(["--bogus"]), /Unknown/);
  assert.throws(() => parseArgs(["--out"]), /requires/);
  assert.doesNotThrow(() => new Function("return " + PROBE_SOURCE));
  assert.ok(takeoverFailures({
    mode: "live", root: 0, area: 1, nativeVisible: true, foot: 0,
    kicker: "", title: "", h1: 1, owns: false,
  }, "live").length > 0);
  return true;
}

module.exports = {
  HELP_TEXT, FIXTURE_TODAY, FIXTURE_CLOCK, NARROW_VIEWPORT, WIDE_VIEWPORT,
  PATHS, AREA_HUES, WARM_AREAS_REPORT, REQUIRED_CHECKS, PROBE_SOURCE,
  rootLabelFor, pathsFor, warmAreasReportFor,
  parseArgs, fixtureNotes, screenshotNeeds, takeoverFailures, selfTest,
};
