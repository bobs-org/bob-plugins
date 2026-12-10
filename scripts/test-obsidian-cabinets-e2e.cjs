// Offline guard for the real-Obsidian Cabinets acceptance runner.
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const test = require("node:test");
const vm = require("node:vm");
const lib = require("./obsidian-cabinets-e2e-lib.cjs");
const runner = require("./obsidian-cabinets-e2e.cjs");
const originalLoad = Module._load;
Module._load = function loadWithStubs(request, parent, isMain) {
  if (request === "obsidian") return {
    MarkdownRenderChild: class {}, Notice: class {}, Plugin: class {},
    Platform: { isDesktopApp: true }, normalizePath: (value) => value,
  };
  if (request === "@codemirror/state" || request === "@codemirror/view") return {};
  return originalLoad.call(this, request, parent, isMain);
};
const LedgerToolsPlugin = require("../plugins/bob-ledger-tools/main.js");
Module._load = originalLoad;

test("Cabinets runner self-test is offline", () => {
  const result = spawnSync(process.execPath, [path.join(__dirname, "obsidian-cabinets-e2e.cjs"), "--self-test"], {
    encoding: "utf8", timeout: 20_000,
  });
  assert.equal(result.status, 0, `${result.stdout || ""}\n${result.stderr || ""}`);
  assert.match(String(result.stdout || ""), /offline self-test complete/);
  assert.match(String(result.stdout || ""), /no Obsidian launched/);
});

test("fixtures cover every property-card species and high-content catalogs", () => {
  lib.selfTest();
  const notes = lib.fixtureNotes();
  assert.equal(lib.SPECS.length, 19);
  assert.equal(lib.THRESHOLD_CASES.length, 10);
  assert.doesNotMatch(lib.CABINET_DEFAULTS_YAML, /records: \{ open_up_to: 5 \}/);
  assert.match(lib.CABINET_DEFAULTS_YAML, /schema: open/);
  for (const spec of lib.SPECS) assert.ok(notes[spec.path], spec.key);
  for (const spec of lib.THRESHOLD_CASES) assert.ok(notes[spec.path], spec.key);
  assert.equal(lib.countCatalogRows(notes[lib.PATHS.project], "Projects"), 61);
  assert.equal(lib.countCatalogRows(notes[lib.THRESHOLD_PATHS.love], "Notebooks"), 5);
  assert.equal(lib.countCatalogRows(notes[lib.THRESHOLD_PATHS.dev], "Notebooks"), 18);
  assert.equal(lib.countCatalogRows(notes[lib.THRESHOLD_PATHS.bob], "Projects"), 8);
  assert.equal(lib.countCatalogRows(notes[lib.THRESHOLD_PATHS.movies], "Records"), 12);
  assert.equal(lib.countCatalogRows(notes[lib.THRESHOLD_PATHS.developmentAlbum], "Records"), 1);
  assert.equal(lib.countCatalogRows(notes[lib.PATHS.album], "Records"), 106);
  assert.match(notes[lib.PATHS.album], /## Notes\s*\n+\[\[eat#Records\|Jump to Records\]\]/);
  assert.match(notes[lib.PATHS.area], /\[!areas\]/);
  assert.match(notes[lib.PATHS.area], /\[!projects\]/);
  assert.match(notes[lib.PATHS.area], /\[!notebooks\]/);
  assert.match(notes[lib.PATHS.area], /\[!albums\]/);
  assert.match(notes[lib.PATHS.bookRef], /\[!chapters\][\s\S]*Part I[\s\S]*ch-04/);
  assert.match(notes[lib.PATHS.unknownBookRef], /unknown-01[\s\S]*unknown-02/);
  assert.match(notes[lib.PATHS.zeroBookRef], /\[!chapters\]/);
  const acceptanceRows = lib.bookAcceptanceReportRows({ path: "ref/template.md", title: "Template" });
  assert.equal(acceptanceRows.length, 3);
  assert.equal(acceptanceRows[0].book.chapters.current.block_id, "ch-02");
  assert.equal(acceptanceRows[2].book.chapters.total, 0);
  const detailReports = lib.bookAcceptanceDetailReports({ schema_version: 1, ok: true, refs: acceptanceRows });
  assert.deepEqual(Object.keys(detailReports).sort(), [lib.PATHS.bookRef, lib.PATHS.unknownBookRef, lib.PATHS.zeroBookRef].sort());
  assert.equal(detailReports[lib.PATHS.zeroBookRef].refs[0].book.chapters.rows, undefined,
    "zero chapter detail exercises the CLI's omitted rows form");
  assert.doesNotMatch(notes[lib.PATHS.untyped], /^type:/m);
  assert.match(notes[lib.PATHS.root], /Every note's parent chain ends here/);
  assert.match(notes[lib.PATHS.legacyOrg], /parent: "\[\[root\]\]"/);
  assert.match(notes[lib.PATHS.stray], /# Stray/);
});

test("screenshot inventory covers the full theme, width, mode, and state matrix", () => {
  const needs = lib.screenshotNeeds();
  assert.equal(needs.length, 97 + lib.FAMILY_LADDER_SPECS.length);
  assert.equal(new Set(needs).size, needs.length);
  assert.equal(lib.FAMILY_LADDER_SPECS.length, 13);
  for (const spec of lib.FAMILY_LADDER_SPECS) {
    assert.ok(needs.includes(`family-${spec.key}-armed`), `family-${spec.key}-armed`);
  }
  for (const name of [
    "area-live-light-narrow", "area-reading-dark-wide", "area-live-dark-narrow-armed",
    "area-reading-light-wide-armed", "album-live-dark-wide", "bank-reading-light-narrow",
    "prose-live-dark-narrow", "record-reading-dark-wide", "footer-live-light-wide-armed",
    "area-live-light-wide-reduced-motion", "area-live-light-wide-forced-colors",
    "book-live-light-wide-reduced-motion", "book-live-light-wide-forced-colors",
    "book-live-light-wide-plugin-off", "book-live-dark-narrow", "book-reading-dark-wide",
    "ref-live-light-wide", "ref-reading-dark-narrow", "area-source-light-wide",
    "find-strict-inside-reveals-stored-source", "outline-pane-reveals-cabinet",
    "records-heading-link-stays-native",
    "threshold-love", "threshold-dev", "threshold-sase", "threshold-bob",
    "threshold-sase-blog", "threshold-sase-blog-contents", "threshold-movies", "threshold-eat",
    "stack-dev-live-light-narrow", "stack-dev-reading-dark-wide",
    "stack-dev-live-dark-narrow", "stack-dev-reading-light-wide",
  ]) assert.ok(needs.includes(name), name);
});

test("browser probe is valid and runner covers acceptance-critical interactions", () => {
  assert.doesNotThrow(() => new Function("return " + runner.PROBE_SOURCE));
  const source = fs.readFileSync(path.join(__dirname, "obsidian-cabinets-e2e.cjs"), "utf8");
  for (const check of [
    "area-content-parity-stored-regions", "palette-arms-pick",
    "fast-minus-one-no-overlay-flash", "double-dash-opens-all-rungs",
    "double-dash-closes-highest-open-rung", "double-dash-closes-next-open-rung",
    "double-dash-reopens-rung-one-after-close", "underscore-passes-through-to-vim",
    "minus-zero-opens-properties", "open-properties-interrupts-the-ladder",
    "double-dash-starts-ladder-after-properties-close", "double-dash-opens-number-one",
    "minus-zero-toggles-properties", "digit-zero-toggles-properties-and-disarms",
    "hidden-status-bar-uses-fallback-strip",
    "reading-hides-managed-headings-and-callouts", "embed-shows-stored-catalog",
    "hover-shows-stored-catalog", "print-media-reveals-stored-catalog",
    "closed-group-catalog-absorbed-with-kept-heading", "live-preview-hides-managed-headings-and-callouts",
    "live-preview-absorption-survives-cabinet-repaint", "cabinet-heads-left-aligned-single-line",
    "cabinet-stack-separation", "cabinet-front-click-toggles",
    "cabinet-paint-61-row-projects-host-completes",
    "area-reading-ready-after-plugin-reload", "area-reading-absorbed-after-plugin-reload", "source-shows-stored-section",
    "forced-mount-error-reveals-native-section", "plugin-disable-restores-stored-section",
    "book-chapter-assembly-and-lifecycle", "book-plugin-off-restores-stored-chapters",
    "book-detail-zero-paint-spawns", "book-repeat-paint-does-not-spawn",
    "vim-motions-and-arrows-no-invisible-cursor", "cursor-motions-no-console-errors",
    "no-console-errors", "areas-cabinet-single-title-row", "passive-actions-zero-bob-spawns",
    "passive-actions-zero-markdown-writes", "screenshot-matrix-captured",
    "reading-reload-loop-zero-misses", "album-records-inline-at-threshold-reading",
    "album-records-inline-at-threshold-live",
    "find-strict-inside-reveals-stored-source", "outline-pane-reveals-cabinet",
    "records-heading-link-stays-native",
    "pick-overlay-whole-in-window", "armed footer overlay is not whole inside the window",
    "threshold-sase-open-closed-header-count", "threshold-bob-closed-fold-collapsed-",
    "threshold-bob-closed-fold-expanded-", "threshold-bob-closed-fold-recollapsed-",
    "threshold-prose-two-pane-same-parent-before", "threshold-prose-two-pane-same-parent-live",
    "threshold-prose-two-pane-same-parent-reading", "threshold-prose-two-pane-same-parent-remove",
    "threshold-prose-child-metadata-refresh", "threshold-prose-child-metadata-restore",
    "threshold-sase-blog-contents-minus-arms-pick",
    "threshold-sase-blog-contents-double-dash-opens-outline",
    "runFamilyLadderAcceptance",
    "FAMILY_LADDER_SPECS",
    "${prefix}-preview-agrees",
    "${prefix}-double-dash-matches-preview",
    "${prefix}-underscore-moves-cursor",
    "no-bob-spawns",
    "no-vault-writes",
    "data-cabinet-next",
    "footerLead",
    "threshold-latch-sixth-notebook-stays-open", "threshold-latch-resets-closed-after-plugin-reload",
    "threshold-config-edit-starts-closed-at-five", "threshold-config-edit-re-resolves-untouched-card",
  ]) assert.ok(source.includes(check), `runner includes ${check}`);
  assert.match(source, /runReadingReloadLoop/);
  assert.match(source, /runCabinetThresholdAcceptance/);
  assert.match(source, /writeCabinetConfig/);
  // Gate-free: the runner seeds no preview keys and never closes a gate.
  for (const retired of ["cabinetsPreview", "cardPreviewKinds", "refCardPreview", "gate-closed-inline-baseline",
    "perf-106-record-album-within-budget", "area-content-parity-gate-closed"]) {
    assert.ok(!source.includes(retired), `runner no longer carries ${retired}`);
  }
  assert.match(source, /mode: "gate-free"/);
  assert.match(source, /lib\.storedCatalogRows\(areaSource, kind\)/);
  assert.match(source, /Unexpected bob spawn in cabinet acceptance/);
  assert.match(source, /Runtime\.consoleAPICalled/);
  assert.match(source, /row\.type !== "error"/);
  assert.match(source, /markdownFilesHash/);
  // Obsidian's renderer target may not expose Page.printToPDF; the print
  // check must then say it relied on computed print styles, never claim a PDF.
  assert.match(source, /evidenceMode: pdfAvailable \? "generated-pdf-text" : "computed-print-styles"/);
  assert.match(source, /collapseSidebars\(client\)/);
  assert.match(source, /"outline"/);
  assert.match(source, /editor:open-search/);
  assert.doesNotMatch(source, /TMPDIR:\s*["']\/tmp["']/);
  assert.match(source, /electronSocketTmpDir/);
  assert.match(source, /CHROME_UNIX_SOCKET_LIMIT/);
});

test("Bob shim permits only the three synthetic book detail requests", () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "cabinet-bob-shim-"));
  try {
    const { shimDir } = runner.writeBobFixture(temp);
    const shim = path.join(shimDir, "bob");
    for (const notePath of [lib.PATHS.bookRef, lib.PATHS.unknownBookRef, lib.PATHS.zeroBookRef]) {
      const result = spawnSync(shim, ["ref", "show", notePath, "-f", "json"], { encoding: "utf8" });
      assert.equal(result.status, 0, notePath);
      assert.equal(JSON.parse(result.stdout).refs[0].path, notePath);
    }
    for (const args of [
      ["ref", "show", "ref/attention.md", "-f", "json"],
      ["ref", "delete", lib.PATHS.bookRef],
      ["daily", "show"],
    ]) {
      const result = spawnSync(shim, args, { encoding: "utf8" });
      assert.equal(result.status, 87, args.join(" "));
    }
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

test("420px cabinet overlay sheds esc and keeps fixed labels and keycaps", () => {
  const css = fs.readFileSync(path.join(__dirname, "../plugins/bob-ledger-tools/styles.css"), "utf8");
  // Size containment zeroes the overlay's width inside Obsidian's
  // content-sized status bar, so the fit step sheds esc instead.
  const overlayRule = /\.bob-walker-footer-overlay\s*\{([^}]*)\}/.exec(css);
  assert.ok(overlayRule, "overlay rule");
  assert.doesNotMatch(overlayRule[1], /container-type|contain:/);
  assert.match(css, /\.bob-walker-footer-overlay-shed \.bob-walker-footer-overlay-cancel\s*\{\s*display:\s*none;/);
  assert.match(css, /\.bob-walker-footer-overlay-chip\s*\{[\s\S]*?min-width:\s*2em;/);
  assert.match(css, /\.bob-walker-footer-overlay-label,[\s\S]*?\.bob-walker-footer-overlay-cancel\s*\{\s*flex:\s*none;/);
  assert.match(css, /\.bob-walker-footer-overlay-noun\s*\{[\s\S]*?text-overflow:\s*ellipsis;/);
  assert.match(css, /\.bob-property-card \.bob-property-card-cabinets \.bob-areas-header,[\s\S]*?\.bob-property-card \.bob-property-card-cabinets \.bob-projects-header\s*\{\s*display:\s*none !important;/);
});

test("report fixtures provide valid read-only catalog data for the visual matrix", () => {
  const albums = runner.FIXTURE_BOB_REPORTS.albums;
  assert.equal(albums.ok, true);
  assert.deepEqual(albums.albums.map((entry) => entry.path), ["eat.md", "empty.md", "subscriptions.md", "dev-album.md", "movies.md"]);
  assert.ok(albums.albums.every((entry) => Array.isArray(entry.fields) && entry.index.state === "current"));
  assert.equal(runner.FIXTURE_BOB_REPORTS.bank.state, "valid");
  assert.equal(runner.FIXTURE_BOB_REPORTS.bank.accounts[0].alias, "checking");
  const decodedAlbums = LedgerToolsPlugin.helpers.albumDecodeListReport(JSON.stringify(albums));
  const decodedBank = LedgerToolsPlugin.helpers.bankDecodeConfig(JSON.stringify(runner.FIXTURE_BOB_REPORTS.bank), "");
  assert.equal(decodedAlbums.ok, true);
  assert.equal(decodedBank.ok, true);
  const areas = LedgerToolsPlugin.helpers.areasDecodeListReport(JSON.stringify(runner.FIXTURE_BOB_REPORTS.areas));
  const projects = LedgerToolsPlugin.helpers.projectsDecodeListReport(JSON.stringify(runner.FIXTURE_BOB_REPORTS.projects));
  const notebooks = LedgerToolsPlugin.helpers.notebookDecodeListReport(JSON.stringify(runner.FIXTURE_BOB_REPORTS.notebooks));
  assert.equal(areas.ok, true);
  assert.equal(areas.report.catalogsByHostPath.has("cash.md"), true);
  assert.equal(projects.ok, true);
  assert.equal(projects.report.catalogsByHostPath.has("cash.md"), true);
  assert.equal(projects.report.projects.length, 72);
  assert.equal(notebooks.ok, true);
  assert.equal(notebooks.report.catalogsByHostPath.has("cash.md"), true);
  // Both property contracts, as the shipped bob advertises them, so the
  // contract probe parks instead of spawning on every leaf change.
  for (const feature of ["props_contract_v1", "props_ref_contract_v1"]) {
    assert.ok(runner.FIXTURE_BOB_REPORTS.capabilityCatalog.features.includes(feature), feature);
  }
  assert.equal(runner.FIXTURE_BOB_REPORTS.ref.ok, true);
  assert.equal(runner.FIXTURE_BOB_REPORTS.ref.schema_version, 1);
  assert.equal(runner.FIXTURE_BOB_REPORTS.periods.ok, true);
  assert.equal(runner.FIXTURE_BOB_REPORTS.periods.schema_version, 1);
});

test("Obsidian child TMPDIR stays short enough for Chromium's singleton socket", () => {
  const socketPath = (dir) => path.join(dir, "scoped_dirXXXXXX", "SingletonSocket");
  const env = runner.obsidianChildEnvironment("/profile", "/shim", { TMPDIR: "/var/tmp", PATH: "/usr/bin" });
  assert.equal(env.TMPDIR, "/var/tmp");
  assert.ok(env.PATH.startsWith("/shim" + path.delimiter));
  const fallback = runner.obsidianChildEnvironment("/profile", "/shim", {});
  assert.ok(socketPath(fallback.TMPDIR).length <= runner.CHROME_UNIX_SOCKET_LIMIT);
  if (socketPath(os.tmpdir()).length > runner.CHROME_UNIX_SOCKET_LIMIT) {
    assert.notEqual(fallback.TMPDIR, os.tmpdir());
  }
  const longTmp = "/home/bryan/.cache/sase/tmp/agent-tmp/gh_bobs-org__bob-cli-ws22-261210_030932";
  assert.ok(socketPath(longTmp).length > runner.CHROME_UNIX_SOCKET_LIMIT);
  const shortened = runner.obsidianChildEnvironment("/profile", "/shim", { TMPDIR: longTmp });
  assert.notEqual(shortened.TMPDIR, longTmp);
  assert.ok(socketPath(shortened.TMPDIR).length <= runner.CHROME_UNIX_SOCKET_LIMIT);
  const override = runner.obsidianChildEnvironment("/profile", "/shim", {
    TMPDIR: longTmp, BOB_OBSIDIAN_TMPDIR: "/tmp",
  });
  assert.equal(override.TMPDIR, "/tmp");
});

test("scratch Obsidian cannot inherit or auto-discover the desktop session bus", () => {
  for (const inherited of [{}, { DBUS_SESSION_BUS_ADDRESS: "unix:path=/run/user/1000/bus" }]) {
    const env = runner.obsidianChildEnvironment("/profile", "/shim", inherited);
    assert.equal(env.DBUS_SESSION_BUS_ADDRESS, "disabled:");
  }
});


test("Outline probes stay on the original Markdown leaf while the sidebar owns focus", () => {
  const heading = { getBoundingClientRect: () => ({ top: 80, bottom: 110, width: 600, height: 30 }) };
  const panel = { isConnected: true, getAttribute: () => "cash.md",
    querySelector: (selector) => selector === ".bob-cabinet-head"
      ? heading : { getAttribute: () => "true" } };
  // Cached render roots can retain panels from another note or detached paint.
  // Neither may satisfy the original leaf's reveal check.
  const wrongNote = { ...panel, getAttribute: () => "other.md", querySelector: () => assert.fail("wrong note") };
  const detached = { ...panel, isConnected: false, querySelector: () => assert.fail("detached panel") };
  const candidates = [wrongNote, detached, panel];
  const root = { querySelectorAll: (selector) => selector.startsWith("[data-cabinet-kind=") ? candidates : [] };
  const original = { id: "original", view: {
    file: { path: "cash.md" }, getMode: () => "preview", containerEl: root, previewMode: { containerEl: root },
  } };
  // A second tab has the same path, so matching only the path is insufficient.
  const duplicate = { id: "duplicate", view: { file: { path: "cash.md" }, getMode: () => "source" } };
  const context = {
    app: { workspace: { activeLeaf: { id: "outline", view: { file: { path: "cash.md" } } },
      getLeavesOfType: () => [duplicate, original] } },
    document: { querySelector: () => null, body: { classList: { contains: () => false } } },
    window: { innerHeight: 1000, scrollY: 0 }, getComputedStyle: () => ({ display: "block" }),
    matchMedia: () => ({ matches: false }),
  };
  for (const mode of ["reading", "live"]) {
    original.view.getMode = () => mode === "reading" ? "preview" : "source";
    const probe = vm.runInNewContext(runner.cabinetProbeSource("original"), context);
    assert.equal(probe.path, "cash.md");
    assert.equal(probe.mode, mode);
    const head = vm.runInNewContext(runner.cabinetHeadViewportSource("projects", "original"), context);
    assert.equal(head.found, true);
    assert.equal(head.expanded, true);
    assert.equal(head.inViewport, true);
  }
  candidates.pop();
  assert.equal(vm.runInNewContext(runner.cabinetHeadViewportSource("projects", "original"), context).found, false);
  assert.equal(vm.runInNewContext(runner.cabinetProbeSource("missing"), context).path, null);
  assert.equal(vm.runInNewContext(runner.cabinetHeadViewportSource("projects", "missing"), context).found, false);
});

test("Find returns focus through its input before accepting the match with Escape", async () => {
  const actions = [];
  const input = { focus: () => actions.push("focus Find") };
  const context = { app: { workspace: { activeLeaf: { view: {
    containerEl: { querySelector: () => input },
  } } } } };
  const client = {
    evaluate: async (source) => vm.runInNewContext(source, context),
    call: async (method, event) => actions.push([method, event.type, event.key]),
  };
  await runner.closeEditorSearch(client);
  assert.deepEqual(actions, ["focus Find",
    ["Input.dispatchKeyEvent", "keyDown", "Escape"],
    ["Input.dispatchKeyEvent", "keyUp", "Escape"]]);
});
