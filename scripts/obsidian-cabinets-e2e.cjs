#!/usr/bin/env node
// Real-Obsidian property-card Cabinets acceptance in a synthetic scratch vault.
"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");

const lib = require("./obsidian-cabinets-e2e-lib.cjs");
const home = require("./obsidian-home-cards-e2e-lib.cjs");
const periods = require("./obsidian-intention-card-e2e-lib.cjs");
const shared = require("./obsidian-record-card-e2e.cjs");
const scratchLifecycle = require("./e2e-scratch.cjs");
const repoRoot = path.resolve(__dirname, "..");
const ELECTRON_FALLBACK = "/snap/obsidian/current/app/obsidian";
const PLUGIN_ID = "bob-ledger-tools";
const PLUGIN_IDS = [PLUGIN_ID, "bob-navigation-hotkeys"];
const OPEN_TIMEOUT = 30_000;
const { sleep, waitFor } = shared;
// Chromium's AF_UNIX SingletonSocket must fit in sun_path (~108 bytes).
// SASE agent TMPDIR paths are longer than that, so Obsidian dies with SIGTRAP
// before a CDP target appears. Scratch vaults stay on os.tmpdir().
const CHROME_UNIX_SOCKET_LIMIT = 107;

function electronSocketTmpDir(inherited = process.env) {
  const env = inherited && typeof inherited === "object" ? inherited : {};
  const suffix = path.join("scoped_dirXXXXXX", "SingletonSocket");
  const candidates = [];
  for (const dir of [env.BOB_OBSIDIAN_TMPDIR, env.TMPDIR, "/tmp", "/var/tmp"]) {
    if (!dir || candidates.includes(dir)) continue;
    candidates.push(dir);
  }
  for (const dir of candidates) {
    try {
      fs.accessSync(dir, fs.constants.W_OK);
      if (path.join(dir, suffix).length <= CHROME_UNIX_SOCKET_LIMIT) return dir;
    } catch {
      // Keep looking.
    }
  }
  return "/tmp";
}

function areaEntry({ stem, title, parent = null, depth = 0, summary = null }) {
  return {
    path: `${stem}.md`, stem, link: `[[${stem}]]`, title, titled: true, summary,
    parent, parent_raw: parent ? `[[${parent.replace(/\.md$/i, "")}]]` : null,
    depth, top: stem, hue: "blue", hue_source: "color", children: [],
    projects: { direct: 0, subtree: 0 }, today: { direct: 0, subtree: 0 }, issues: [],
  };
}

function projectEntry(stem, parent = null) {
  return {
    path: `${stem}.md`, stem, status: "wip", state: "open", criterion: null,
    parent, children: [], closed_on: null,
    prj: { line: null, mark: null, hidden: null, scheduled: null },
    blocked: null, tasks: { open: 0, shown: 0, today: null },
  };
}

const FIXTURE_BOB_REPORTS = Object.freeze({
  albums: {
    schema_version: 1,
    ok: true,
    albums: [
      albumFixture("eat", "Eat", "restaurant", 106, [
        { key: "status", label: "Status", kind: "enum", required: true, list: false, choices: [
          { value: "to_try", label: "To try" }, { value: "liked", label: "Liked" },
        ] },
        { key: "location", label: "Location", kind: "text", required: true, list: false, choices: [] },
        { key: "category", label: "Category", kind: "text", required: true, list: false, choices: [] },
      ]),
      albumFixture("empty", "Empty", "spot", 0, [
        { key: "status", label: "Status", kind: "enum", required: false, list: false, choices: [
          { value: "to_try", label: "To try" },
        ] },
      ]),
      albumFixture("subscriptions", "Subscriptions", "subscription", 2, [
        { key: "status", label: "Status", kind: "enum", required: true, list: false, choices: [
          { value: "active", label: "Active" }, { value: "cancelled", label: "Cancelled" },
        ] },
        { key: "amount", label: "Amount", kind: "number", required: true, list: false, choices: [] },
        { key: "cadence", label: "Cadence", kind: "enum", required: true, list: false, choices: [
          { value: "monthly", label: "Monthly" }, { value: "yearly", label: "Yearly" },
        ] },
      ]),
      albumFixture("dev-album", "Development", "project", 1, [
        { key: "status", label: "Status", kind: "enum", required: false, list: false, choices: [] },
      ], "dev"),
      albumFixture("movies", "Movies", "movie", 12, [
        { key: "status", label: "Status", kind: "enum", required: true, list: false, choices: [
          { value: "to_watch", label: "To watch" }, { value: "watched", label: "Watched" },
        ] },
      ]),
    ],
    catalogs: [],
    counts: { albums: 5, records: 121, roots: 5 },
  },
  bank: {
    schema_version: 1,
    ok: true,
    state: "valid",
    teaching_empty: false,
    partial: false,
    today: "2026-11-27",
    path: "bank.md",
    line: 6,
    fingerprint: "sha256:cabinets-fixture",
    accounts: [{
      alias: "checking", label: "Checking", kind: "checking", default: true,
      start: "2026-11-01", line: 8, source_line: 8, rows: 0, journal_events: 0,
      status: "balanced", hint: "Ledger balance matches.", last_import: null,
      balance_cents: 0, balance_asof: "2026-11-01", delta_cents: 0,
    }],
    categories: [{
      key: "food", emoji: "🍲", label: "Food", builtin: false, declared: true,
      hotkey: "f", hotkey_source: "explicit", group: "Everyday", hidden: false,
      line: 12, source_line: 12, rows: 0, rule_refs: 0,
    }],
    free_hotkeys: ["b"],
    rules: [],
    stale_after: { days: 10, explicit: false, line: null },
    findings: [],
    issues: { errors: 0, warnings: 0 },
    starter: null,
  },
  areas: {
    schema_version: 1, ok: true, command: "list",
    root: { state: "found", path: "cash.md", stem: "cash" },
    areas: [
      areaEntry({ stem: "home", title: "Home", parent: "cash.md", depth: 1, summary: "Household systems." }),
      ...Array.from({ length: 5 }, (_, index) => areaEntry({ stem: `love-area-${String(index + 1).padStart(2, "0")}`,
        title: `Area ${index + 1}`, parent: "love.md", depth: 1 })),
    ],
    catalogs: [
      { host: "cash", path: "cash.md", kind: "root", state: "current",
        rows: [{ path: "home.md", link: "[[home]]", depth: 1 }], issues: [] },
      { host: "love", path: "love.md", kind: "area", state: "current",
        rows: Array.from({ length: 5 }, (_, index) => ({ path: `love-area-${String(index + 1).padStart(2, "0")}.md`,
          link: `[[love-area-${String(index + 1).padStart(2, "0")}]]`, depth: 1 })), issues: [] },
    ],
    findings: [],
    counts: { areas: 6, top_level: 1, hosts: 2, errors: 0, warnings: 0,
      catalogs: { current: 1, missing: 0, stale: 0, damaged: 0 } },
  },
  projects: (() => {
    // The named sase.md acceptance note has 23 open projects and 38 closed.
    const rows = Array.from({ length: 61 }, (_, index) => {
      const entry = projectEntry(`sase-row-${String(index + 1).padStart(2, "0")}`, "sase.md");
      return index < 23 ? entry : { ...entry, status: "done", state: "done", closed_on: "2026-11-20" };
    });
    const extraRows = [
      projectEntry("dev-project-01", "dev.md"),
      ...Array.from({ length: 4 }, (_, index) => projectEntry(`bob-open-${String(index + 1).padStart(2, "0")}`, "bob.md")),
      ...Array.from({ length: 4 }, (_, index) => ({ ...projectEntry(`bob-closed-${String(index + 1).padStart(2, "0")}`, "bob.md"),
        status: "done", state: "done", closed_on: "2026-11-20" })),
    ];
    return {
      schema_version: 1, ok: true, command: "list", today: "2026-11-27",
      projects: [projectEntry("sase", "cash.md"), projectEntry("leaf", "cash.md"), ...rows, ...extraRows],
      catalogs: [
        { host: "cash", path: "cash.md", kind: "area", state: "current",
          rows: { open: 1, blocked: 0, warning: 0, closed: 0 }, issues: [] },
        { host: "single", path: "single.md", kind: "area", state: "current",
          rows: { open: 1, blocked: 0, warning: 0, closed: 0 }, issues: [] },
        { host: "sase", path: "sase.md", kind: "project", state: "current",
          rows: { open: 23, blocked: 0, warning: 0, closed: 38 }, issues: [] },
        { host: "dev", path: "dev.md", kind: "area", state: "current",
          rows: { open: 1, blocked: 0, warning: 0, closed: 0 }, issues: [] },
        { host: "bob", path: "bob.md", kind: "project", state: "current",
          rows: { open: 4, blocked: 0, warning: 0, closed: 4 }, issues: [] },
      ],
      findings: [], counts: { projects: 72, catalogs: 5, errors: 0, warnings: 0 },
    };
  })(),
  notebooks: {
    schema_version: 1, ok: true,
    notebooks: [
      { stem: "tools", path: "tools.md", title: "Tools", summary: "Tools and workflow.",
        parent: "cash", parent_kind: "area", owner: "cash", root: "cash", breadcrumb: ["Cash"],
        children: [], notes: 0, sections: [], last_note: null, issues: [] },
      ...Array.from({ length: 5 }, (_, index) => ({ stem: `love-notebook-${String(index + 1).padStart(2, "0")}`,
        path: `love-notebook-${String(index + 1).padStart(2, "0")}.md`, title: `Notebook ${index + 1}`, summary: null,
        parent: "love", parent_kind: "area", owner: "love", root: "love", breadcrumb: ["Love"],
        children: [], notes: 0, sections: [], last_note: null, issues: [] })),
      ...Array.from({ length: 18 }, (_, index) => ({ stem: `dev-notebook-${String(index + 1).padStart(2, "0")}`,
        path: `dev-notebook-${String(index + 1).padStart(2, "0")}.md`, title: `Notebook ${index + 1}`, summary: null,
        parent: "dev", parent_kind: "area", owner: "dev", root: "dev", breadcrumb: ["Dev"],
        children: [], notes: 0, sections: [], last_note: null, issues: [] })),
      { stem: "sase-notebook", path: "sase-notebook.md", title: "SASE notebook", summary: null,
        parent: "sase", parent_kind: "project", owner: "sase", root: "sase", breadcrumb: ["SASE"],
        children: [], notes: 0, sections: [], last_note: null, issues: [] },
    ],
    catalogs: [
      { host: "cash", path: "cash.md", root: "cash", state: "current", notebooks: 1, issues: [] },
      { host: "love", path: "love.md", root: "love", state: "current", notebooks: 5, issues: [] },
      { host: "dev", path: "dev.md", root: "dev", state: "current", notebooks: 18, issues: [] },
      { host: "sase", path: "sase.md", root: "sase", state: "current", notebooks: 1, issues: [] },
    ],
    counts: { notebooks: 25, roots: 4, errors: 0, warnings: 0 }, findings: [],
  },
  // The features the shipped bob binary advertises. Without
  // props_ref_contract_v1 the contract probe never parks and spawns
  // `bob __catalog` on every leaf change, which the live vault never does.
  capabilityCatalog: { ok: true, protocol: 1, features: [
    "clicolor-force", "progress-env", "props_contract_v1", "props_ref_contract_v1", "props_v1", "run-receipt",
  ] },
  // Ref-card and period-card paint fetch these after open. Serve them so a
  // failed shim (exit 87) cannot revalidate into the family gesture window.
  ref: (() => {
    const report = JSON.parse(fs.readFileSync(path.join(repoRoot,
      "plugins/bob-ledger-tools/scripts/fixtures/ref-library-report/list.json"), "utf8"));
    return { ...report, refs: [...report.refs, ...lib.bookAcceptanceReportRows(report.refs[0])] };
  })(),
  periods: JSON.parse(fs.readFileSync(path.join(repoRoot,
    "plugins/bob-ledger-tools/scripts/fixtures/stats/period-strip-current-week.json"), "utf8")),
});

function albumFixture(stem, title, noun, records, fields, parent = "cash") {
  return {
    stem, path: `${stem}.md`, title, emoji: null, summary: null, noun,
    label: null, plural: null, singular: null, dated_notes: false, legacy: [],
    schema_fingerprint: `sha256:${stem}-schema`, parent, parent_kind: "area",
    owner: parent, root: parent, breadcrumb: [parent === "dev" ? "Dev" : "Cash"], fields,
    group_field: null, index_by: null, index_facets: [], records, groups: [],
    needs_status: 0, last_record: null, index: { state: "current" }, issues: [],
  };
}

function obsidianChildEnvironment(profile, shimDir, inherited = process.env) {
  const env = inherited && typeof inherited === "object" ? inherited : {};
  return {
    ...env,
    HOME: profile,
    XDG_CONFIG_HOME: path.join(profile, ".config"),
    PATH: shimDir + path.delimiter + (env.PATH || ""),
    // Keep the scratch app off the desktop bus; portal/keyring lookups can
    // stall Electron before the owned vault becomes available over CDP.
    DBUS_SESSION_BUS_ADDRESS: "disabled:",
    // Do not inherit a disk-backed SASE TMPDIR here: Chromium creates
    // scoped_dirXXXXXX/SingletonSocket under TMPDIR.
    TMPDIR: electronSocketTmpDir(env),
  };
}

function cabinetConfigPath(profileDir) {
  return path.join(profileDir, ".config", "bob", "config.yml");
}

function writeCabinetConfig(profileDir, yaml = lib.CABINET_DEFAULTS_YAML) {
  const configPath = cabinetConfigPath(profileDir);
  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  fs.writeFileSync(configPath, yaml, "utf8");
  return configPath;
}

function markdownLeafSource(leafId = null) {
  return leafId == null ? "app.workspace.activeLeaf"
    : `(app.workspace.getLeavesOfType("markdown") || []).find((leaf) => leaf.id === ${JSON.stringify(leafId)})`;
}

function cabinetProbeSource(leafId = null) {
  return `(() => {
  const leaf = ${markdownLeafSource(leafId)};
  const view = leaf?.view;
  const plugin = app.plugins?.plugins?.["bob-ledger-tools"] || null;
  const path = view?.file?.path || null;
  const mode = view?.getMode?.() === "preview" ? "reading"
    : view?.getState?.().source ? "source" : "live";
  const root = mode === "reading" ? (view?.previewMode?.containerEl || view?.containerEl)
    : (view?.contentEl?.querySelector?.(".markdown-source-view") || view?.containerEl);
  const visible = (node) => {
    if (!node?.getBoundingClientRect) return false;
    const rect = node.getBoundingClientRect();
    const style = getComputedStyle(node);
    return rect.width > 0 && rect.height > 0 && style.display !== "none"
      && style.visibility !== "hidden" && Number(style.opacity || 1) > 0;
  };
  const embedded = (node) => Boolean(node?.closest?.(".markdown-embed, .internal-embed, .hover-popover, .canvas-node"));
  const cards = Array.from(root?.querySelectorAll?.("[data-card-kind]") || []).filter((node) => !embedded(node));
  // Duplicate card nodes can linger for the same note (stale or hidden renders);
  // observe the user-visible card so the probe agrees with the ladder and toggles.
  const card = cards.find((node) => visible(node)) || cards[0] || null;
  const details = card?.querySelector?.("[data-card-fold-role='details'][data-card-fold]") || null;
  const foldControls = Array.from(card?.querySelectorAll?.("[data-card-fold]") || []).map((button) => ({
    kind: button.getAttribute("data-card-fold"),
    role: button.getAttribute("data-card-fold-role"),
    source: button.getAttribute("data-card-fold-source"),
    text: String(button.textContent || "").replace(/\\s+/g, " ").trim(),
  }));
  const stack = card?.querySelector?.(".bob-property-card-cabinets") || root?.querySelector?.(".bob-property-card-cabinets");
  const nextTag = (host) => {
    const tag = host?.querySelector?.(".bob-cabinet-next");
    if (!tag) return null;
    return {
      key: String(tag.querySelector(".bob-cabinet-next-key")?.textContent || "").trim(),
      verb: String(tag.querySelector(".bob-cabinet-next-verb")?.textContent || "").trim(),
    };
  };
  const overlayNode = plugin?.walkerFooterOverlayFallback?.isConnected ? plugin.walkerFooterOverlayFallback
    : plugin?.freshnessStatusEl?.querySelector?.(".bob-walker-footer-overlay");
  const leadNode = overlayNode?.querySelector?.(".bob-walker-footer-overlay-lead");
  const footerLead = leadNode ? {
    key: String(leadNode.querySelector(".bob-walker-footer-overlay-key")?.textContent || "").trim(),
    verb: String(leadNode.querySelector(".bob-walker-footer-overlay-verb")?.textContent || "").trim(),
    noun: String(leadNode.querySelector(".bob-walker-footer-overlay-lead-noun")?.textContent || "").trim(),
    muted: leadNode.classList.contains("is-muted"),
  } : null;
  const panels = Array.from(stack?.querySelectorAll?.("[data-cabinet-kind]") || []).map((panel) => {
    const button = panel.querySelector(".bob-cabinet-toggle, [data-card-fold]");
    const body = panel.querySelector(".bob-cabinet-provider-content, .bob-cabinet-content, .bob-cabinet-drawer-inner");
    const summary = panel.querySelector(".bob-cabinet-summary");
    const attention = panel.querySelector(".bob-cabinet-attention");
    const error = panel.querySelector(".bob-cabinet-render-error");
    const callouts = Array.from(body?.querySelectorAll?.(".callout[data-callout]") || []).map((node) => ({
      kind: node.getAttribute("data-callout"), text: String(node.textContent || "").replace(/\\s+/g, " ").trim(),
      rows: node.querySelectorAll("li").length,
    }));
    const next = panel.getAttribute("data-cabinet-next") || null;
    return {
      kind: panel.getAttribute("data-cabinet-kind"),
      expanded: button?.getAttribute("aria-expanded") === "true",
      appliedCount: Number.isInteger(panel.__bobCabinetProviderMount?.applied?.count)
        ? panel.__bobCabinetProviderMount.applied.count : null,
      buttonText: String(button?.textContent || "").replace(/\\s+/g, " ").trim(),
      summary: String(summary?.textContent || "").replace(/\\s+/g, " ").trim(),
      attention: String(attention?.textContent || "").replace(/\\s+/g, " ").trim(),
      text: String(body?.textContent || "").replace(/\\s+/g, " ").trim(),
      linkCount: body?.querySelectorAll?.("a.internal-link")?.length || 0,
      bodyClass: body?.className || "",
      visible: visible(panel),
      error: String(error?.textContent || "").replace(/\\s+/g, " ").trim() || null,
      callouts,
      keycap: String(panel.querySelector(".bob-cabinet-keycap")?.textContent || "").trim(),
      next,
      nextTag: nextTag(panel),
    };
  });
  const callouts = Array.from(root?.querySelectorAll?.(".callout[data-callout]") || [])
    .filter((node) => !embedded(node) && !node.closest?.(".bob-property-card-cabinets")).map((node) => ({
    kind: node.getAttribute("data-callout"), visible: visible(node),
    absorbed: node.classList?.contains("bob-cabinet-absorbed") === true,
    text: String(node.textContent || "").replace(/\\s+/g, " ").trim(), rows: node.querySelectorAll("li").length,
  }));
  const headings = Array.from(root?.querySelectorAll?.("h2, .cm-line") || [])
    .filter((node) => !embedded(node) && !node.closest?.(".bob-property-card-cabinets")).map((node) => ({
    text: String(node.textContent || "").replace(/\\s+/g, " ").trim(), visible: visible(node),
    absorbed: node.classList?.contains("bob-cabinet-absorbed") === true,
  }));
  const props = Array.from(card?.querySelectorAll?.("[data-cabinet-kind='properties']") || [])[0] || null;
  return {
    path, mode,
    cardKind: card?.getAttribute("data-card-kind") || null,
    cardPresent: Boolean(card),
    cardCount: cards.length,
    cardText: String(card?.textContent || "").replace(/\\s+/g, " ").trim(),
    foldControls,
    stackPresent: Boolean(stack),
    cabinetKinds: panels.map((row) => row.kind),
    panels,
    propertiesLast: panels.length > 0 && panels[panels.length - 1].kind === "properties",
    propertyExpanded: props?.querySelector(".bob-cabinet-toggle")?.getAttribute("aria-expanded") === "true",
    detailsExpanded: details?.getAttribute("aria-expanded") === "true",
    detailsNext: details?.getAttribute("data-cabinet-next") || null,
    detailsNextTag: nextTag(details),
    propertiesNext: props?.getAttribute("data-cabinet-next") || null,
    propertiesNextTag: nextTag(props),
    footerLead,
    target: (() => {
      const panel = panels.find((row) => row.next);
      if (panel) return { kind: panel.kind, verb: panel.next, source: "cabinet" };
      if (props && props.getAttribute("data-cabinet-next")) {
        return { kind: "properties", verb: props.getAttribute("data-cabinet-next"), source: "cabinet" };
      }
      if (details && details.getAttribute("data-cabinet-next")) {
        return { kind: "details", verb: details.getAttribute("data-cabinet-next"), source: "details" };
      }
      return null;
    })(),
    callouts, headings,
    hiddenCalloutCount: callouts.filter((row) => !row.visible).length,
    statusBarDisplay: getComputedStyle(document.querySelector(".status-bar") || document.body).display,
    fallback: Boolean(plugin?.walkerFooterOverlayFallback?.isConnected
      && plugin.walkerFooterOverlayFallback.classList?.contains("bob-walker-footer-fallback")),
    armed: Boolean(stack?.getAttribute("data-cabinet-pick") === "armed"),
    badges: Array.from(stack?.querySelectorAll?.(".bob-cabinet-keycap") || []).map((node) => String(node.textContent || "").trim()),
    footerText: String(plugin?.walkerFooterOverlayFallback?.textContent
      || plugin?.freshnessStatusEl?.querySelector?.(".bob-walker-footer-overlay")?.textContent || "")
      .replace(/\\s+/g, " ").trim(),
    footerOverlay: (() => {
      const node = plugin?.walkerFooterOverlayFallback?.isConnected ? plugin.walkerFooterOverlayFallback
        : plugin?.freshnessStatusEl?.querySelector?.(".bob-walker-footer-overlay");
      if (!node) return null;
      const box = (part) => {
        const rect = part.getBoundingClientRect();
        return { text: String(part.textContent || ""), left: Math.round(rect.left), right: Math.round(rect.right), width: Math.round(rect.width) };
      };
      const visible = (part) => {
        for (let current = part; current && current !== node; current = current.parentElement) {
          const style = getComputedStyle(current);
          if (style.display === "none" || style.visibility === "hidden") return false;
        }
        const rect = part.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      };
      const cancel = node.querySelector(".bob-walker-footer-overlay-cancel");
      return {
        width: Math.round(node.getBoundingClientRect().width), viewport: window.innerWidth,
        whole: [node.querySelector(".bob-walker-footer-overlay-label"), ...node.querySelectorAll(".bob-walker-footer-overlay-key")]
          .filter((part) => part && visible(part)).map(box),
        cancelShown: Boolean(cancel && getComputedStyle(cancel).display !== "none"),
      };
    })(),
    scrollY: window.scrollY,
    width: card?.getBoundingClientRect?.().width || 0,
    height: card?.getBoundingClientRect?.().height || 0,
    reducedMotion: matchMedia("(prefers-reduced-motion: reduce)").matches,
    forcedColors: matchMedia("(forced-colors: active)").matches,
    theme: document.body.classList.contains("theme-dark") ? "dark" : "light",
  };
})()`;
}

const PROBE_SOURCE = cabinetProbeSource();

function writeNote(root, notePath, content) {
  const file = path.join(root, notePath);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

function copyPlugin(vault, id, data = null) {
  const source = path.join(repoRoot, "plugins", id);
  const target = path.join(vault, ".obsidian", "plugins", id);
  fs.mkdirSync(target, { recursive: true });
  for (const name of ["manifest.json", "main.js", "styles.css"]) {
    const file = path.join(source, name);
    if (fs.existsSync(file)) fs.copyFileSync(file, path.join(target, name));
  }
  if (data) fs.writeFileSync(path.join(target, "data.json"), JSON.stringify(data, null, 2) + "\n");
}

function writeBobFixture(profileDir) {
  const shimDir = path.join(profileDir, "shim");
  const logPath = path.join(profileDir, "bob-spawns.jsonl");
  fs.mkdirSync(shimDir, { recursive: true });
  const file = path.join(shimDir, "bob");
  fs.writeFileSync(file, `#!/usr/bin/env node\nconst fs = require("node:fs");\nconst log = ${JSON.stringify(logPath)};\nconst reports = ${JSON.stringify(FIXTURE_BOB_REPORTS)};\nconst details = ${JSON.stringify(lib.bookAcceptanceDetailReports(FIXTURE_BOB_REPORTS.ref))};\nconst args = process.argv.slice(2);\nconst detailPath = args.length === 5 && args[0] === "ref" && args[1] === "show" && args[3] === "-f" && args[4] === "json" && Object.hasOwn(details, args[2]) ? args[2] : null;\nconst key = args[0] === "albums" && args[1] === "list" ? "albums"\n  : args[0] === "bank" && args[1] === "config" ? "bank"\n  : ["areas", "projects", "notebooks"].includes(args[0]) && args[1] === "list" ? args[0]\n  : args[0] === "ref" && args[1] === "list" ? "ref"\n  : args[0] === "periods" && args[1] === "show" ? "periods"\n  : args[0] === "__catalog" && args[1] === "--protocol" && args[2] === "1" ? "capabilityCatalog" : null;\nconst fixture = detailPath ? "ref-show:" + detailPath : key;\ntry { fs.appendFileSync(log, JSON.stringify({ at: new Date().toISOString(), args, fixture }) + "\\n"); } catch (_) {}\nif (detailPath) { process.stdout.write(JSON.stringify(details[detailPath]) + "\\n"); process.exit(0); }\nif (key && (key === "capabilityCatalog" || (args.includes("-f") && args.includes("json")))) { process.stdout.write(JSON.stringify(reports[key]) + "\\n"); process.exit(0); }\nprocess.stderr.write("Unexpected bob spawn in cabinet acceptance\\n");\nprocess.exit(87);\n`);
  fs.chmodSync(file, 0o755);
  return { shimDir, logPath };
}

function installVault(vault, profileDir) {
  const notes = lib.fixtureNotes();
  for (const [notePath, content] of Object.entries(notes)) writeNote(vault, notePath, content);
  writeCabinetConfig(profileDir);
  const obsidian = path.join(vault, ".obsidian");
  fs.mkdirSync(obsidian, { recursive: true });
  // Threshold defaults come from the isolated Bob config. No preview key data
  // or state is seeded in the test profile.
  for (const id of PLUGIN_IDS) copyPlugin(vault, id);
  fs.writeFileSync(path.join(obsidian, "community-plugins.json"), JSON.stringify(PLUGIN_IDS, null, 2) + "\n");
  fs.writeFileSync(path.join(obsidian, "core-plugins.json"), JSON.stringify([
    "file-explorer", "global-search", "switcher", "page-preview", "command-palette", "outline", "properties", "canvas",
  ], null, 2) + "\n");
  fs.writeFileSync(path.join(obsidian, "app.json"), JSON.stringify({
    livePreview: true, showInlineTitle: true, propertiesInDocument: "visible", readableLineLength: true,
    vimMode: true, showLineNumber: false, showStatusBar: true, alwaysUpdateLinks: false,
  }, null, 2) + "\n");
  fs.writeFileSync(path.join(obsidian, "appearance.json"), JSON.stringify({ cssTheme: "", theme: "moonstone" }, null, 2) + "\n");
  shared.seedProfile(profileDir, fs.realpathSync(vault));
  shared.initScratchGit(vault);
  return notes;
}

function readLog(file) {
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, "utf8").split("\n").filter(Boolean).map((line) => {
    try { return JSON.parse(line); } catch (_) { return { raw: line }; }
  });
}

async function waitForQuietBobLog(logPath, quietMs = 900, timeoutMs = 6_000) {
  const deadline = Date.now() + timeoutMs;
  let last = readLog(logPath).length;
  let quietSince = Date.now();
  while (Date.now() < deadline) {
    await sleep(150);
    const count = readLog(logPath).length;
    if (count !== last) {
      last = count;
      quietSince = Date.now();
    } else if (Date.now() - quietSince >= quietMs) {
      return last;
    }
  }
  return readLog(logPath).length;
}

function sha256File(file) {
  return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

function sourceFiles() {
  const relative = [
    "plugins/bob-ledger-tools/manifest.json", "plugins/bob-ledger-tools/main.js", "plugins/bob-ledger-tools/styles.css",
    "plugins/bob-navigation-hotkeys/manifest.json", "plugins/bob-navigation-hotkeys/main.js", "plugins/bob-navigation-hotkeys/styles.css",
    "scripts/obsidian-cabinets-e2e.cjs", "scripts/obsidian-cabinets-e2e-lib.cjs",
    "scripts/obsidian-home-cards-e2e-lib.cjs", "scripts/obsidian-record-card-e2e.cjs",
    "scripts/obsidian-record-card-e2e-lib.cjs", "scripts/obsidian-record-card-workflows.cjs",
    "scripts/obsidian-record-card-workflow-lib.cjs", "scripts/obsidian-intention-card-e2e-lib.cjs",
  ];
  return Object.fromEntries(relative.filter((name) => fs.existsSync(path.join(repoRoot, name)))
    .map((name) => [name, sha256File(path.join(repoRoot, name))]));
}

async function openAndProbe(client, notePath, mode) {
  await shared.openNote(client, notePath, mode);
  const probe = await waitFor(client, PROBE_SOURCE,
    (value) => value?.path === notePath && value?.mode === mode,
    `${mode} view for ${notePath}`, OPEN_TIMEOUT);
  await sleep(220);
  return probe;
}

async function setActiveViewScroll(client, edge = "top") {
  return client.evaluate(`(() => {
    const view = app.workspace.activeLeaf?.view;
    const roots = [view?.containerEl, view?.contentEl, view?.previewMode?.containerEl].filter(Boolean);
    const candidates = [
      ...roots,
      ...roots.flatMap((root) => Array.from(root.querySelectorAll?.(
        ".view-content, .markdown-preview-view, .markdown-source-view, .cm-scroller"
      ) || [])),
      view?.editor?.cm?.scrollDOM,
    ].filter(Boolean);
    const scrollers = [...new Set(candidates)].filter((node) => {
      const style = getComputedStyle(node);
      const rect = node.getBoundingClientRect();
      return node.scrollHeight > node.clientHeight + 1
        && rect.width > 0 && rect.height > 0
        && style.display !== "none" && style.visibility !== "hidden"
        && /(auto|scroll)/.test(String(style.overflowY || "") + " " + String(style.overflow || ""));
    });
    for (const scroller of scrollers) {
      scroller.scrollTop = ${JSON.stringify(edge)} === "bottom" ? scroller.scrollHeight : 0;
    }
    window.scrollTo(0, 0);
    return { path: view?.file?.path || null, mode: view?.getMode?.() || null,
      scrollers: scrollers.map((scroller) => ({ className: String(scroller.className || ""),
        scrollTop: scroller.scrollTop, scrollHeight: scroller.scrollHeight, clientHeight: scroller.clientHeight })) };
  })()`);
}

function waitForChildExit(child, timeoutMs) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return Promise.resolve(true);
  return new Promise((resolve) => {
    let settled = false;
    const finish = (exited) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.removeListener("exit", onExit);
      resolve(exited);
    };
    const onExit = () => finish(true);
    const timer = setTimeout(() => finish(false), timeoutMs);
    child.once("exit", onExit);
  });
}

function writeStartupDiagnostics(directory, profile, processInfo, bobLog) {
  try {
    const target = path.join(directory, "startup-diagnostics");
    fs.mkdirSync(target, { recursive: true });
    fs.writeFileSync(path.join(target, "obsidian-stdout.txt"), processInfo?.stdout || "(no stdout captured)\\n");
    fs.writeFileSync(path.join(target, "obsidian-stderr.txt"), processInfo?.stderr || "(no stderr captured)\\n");
    fs.writeFileSync(path.join(target, "obsidian-process.json"), JSON.stringify(processInfo || {}, null, 2) + "\\n");
    fs.writeFileSync(path.join(target, "obsidian-exit-status.json"), JSON.stringify({
      exitCode: processInfo?.exitCode ?? null,
      signalCode: processInfo?.signalCode ?? null,
      terminationRequested: processInfo?.terminationRequested ?? null,
      exitObserved: processInfo?.exitObserved ?? false,
    }, null, 2) + "\\n");
    const profileLog = path.join(profile, "obsidian.log");
    if (fs.existsSync(profileLog)) fs.copyFileSync(profileLog, path.join(target, "obsidian-log.txt"));
    const profileState = path.join(profile, "obsidian.json");
    if (fs.existsSync(profileState)) fs.copyFileSync(profileState, path.join(target, "profile-obsidian.json"));
    if (bobLog && fs.existsSync(bobLog)) fs.copyFileSync(bobLog, path.join(target, "bob-spawns.jsonl"));
    fs.writeFileSync(path.join(target, "README.md"), [
      "# Obsidian startup diagnostics",
      "",
      "Captured by the acceptance runner after startup and during child-process cleanup.",
      "The stdout/stderr files explicitly say when the process emitted no captured output.",
      "The exit-status record distinguishes a recorded exit code from a runner-requested signal.",
      "",
    ].join("\\n"));
  } catch (_) {}
}

async function settleProbe(client, predicate, label, timeout = 5_000) {
  const deadline = Date.now() + timeout;
  let latest = null;
  do {
    latest = await client.evaluate(PROBE_SOURCE, OPEN_TIMEOUT);
    if (predicate(latest)) return latest;
    await sleep(180);
  } while (Date.now() < deadline);
  return latest;
}

async function settleExpectedCard(client, spec, mode, label) {
  return settleProbe(client, (value) => value?.path === spec.path
    && value?.mode === mode && value?.cardPresent && value?.cardKind === spec.kind
    && JSON.stringify(value?.cabinetKinds || []) === JSON.stringify(spec.cabinets),
  label || `settled ${spec.key} ${mode}`, 10_000);
}

async function openAndSettleExpectedCard(client, spec, mode, label) {
  await openAndProbe(client, spec.path, mode);
  let probe = await settleExpectedCard(client, spec, mode, label);
  const settled = probe?.path === spec.path && probe?.mode === mode
    && probe?.cardPresent && probe?.cardKind === spec.kind
    && JSON.stringify(probe?.cabinetKinds || []) === JSON.stringify(spec.cabinets);
  if (settled) return probe;
  // Reading can receive its postprocessor before Obsidian has attached the
  // preview surface. Re-open once after the bounded wait so the probe sees a
  // real settled surface instead of retaining a transient first-open miss.
  await sleep(300);
  await openAndProbe(client, spec.path, mode);
  return settleExpectedCard(client, spec, mode, `${label || `settled ${spec.key} ${mode}`} after reopen`);
}

async function settleEvaluate(client, expression, predicate, timeout = 5_000) {
  if (!Number.isFinite(timeout)) throw new TypeError(`settleEvaluate timeout must be a number, got ${JSON.stringify(timeout)}`);
  const deadline = Date.now() + timeout;
  let latest = null;
  do {
    latest = await client.evaluate(expression, OPEN_TIMEOUT);
    if (predicate(latest)) return latest;
    await sleep(180);
  } while (Date.now() < deadline);
  return latest;
}

// Content cabinets that are open but painted no body text. A blank open
// cabinet hides the catalog it stands in for, so captures must reject it.
// The armed pick overlay is painted and whole inside the window: its label
// and every keycap have width and sit between the window's edges.
function footerOverlayWhole(overlay) {
  return Boolean(overlay && overlay.width > 0 && overlay.whole.length >= 2
    && overlay.whole.every((part) => part.width > 0 && part.left >= 0 && part.right <= overlay.viewport));
}

function emptyOpenCabinets(probe) {
  const content = new Set(["areas", "projects", "notebooks", "albums", "prose", "outline", "records"]);
  return (probe?.panels || []).filter((row) => content.has(row.kind) && row.expanded && !row.error
    && String(row.text || "").trim() === "").map((row) => row.kind);
}

// Perf: open a large catalog host in Reading from a neutral note and time
// until its cabinet body has painted every row, recording long tasks.
// Returns { elapsed, rows, maxLongTask }.
async function measureCatalogPaint(client, notePath, kind, expectRows) {
  return client.evaluate(`(async () => {
    const state = { mode: "preview", source: false };
    const leaf = app.workspace.getLeaf(false);
    const neutral = app.vault.getAbstractFileByPath(${JSON.stringify(lib.PATHS.leaf)});
    const file = app.vault.getAbstractFileByPath(${JSON.stringify(notePath)});
    if (!neutral || !file) return { elapsed: null, rows: 0, longTasks: [], maxLongTask: 0, error: "missing fixture" };
    await leaf.openFile(neutral, { state });
    await new Promise((resolve) => setTimeout(resolve, 500));
    const longTasks = [];
    let observer = null;
    try {
      observer = new PerformanceObserver((list) => { for (const entry of list.getEntries()) longTasks.push(Math.round(entry.duration)); });
      observer.observe({ type: "longtask" });
    } catch (_) {}
    await leaf.openFile(file, { state });
    const rows = () => {
      const root = leaf.view?.previewMode?.containerEl || leaf.view?.containerEl;
      if (!root) return 0;
      const body = root.querySelector(${JSON.stringify(`.bob-property-card-cabinets [data-cabinet-kind="${kind}"] .bob-cabinet-provider-content`)});
      return body ? body.querySelectorAll("li").length : 0;
    };
    const toggleUntil = performance.now() + 10000;
    let toggle = null;
    while (!toggle && performance.now() < toggleUntil) {
      toggle = leaf.view?.containerEl?.querySelector?.(${JSON.stringify(`.bob-property-card-cabinets [data-cabinet-kind="${kind}"] .bob-cabinet-toggle`)});
      if (!toggle) await new Promise((resolve) => requestAnimationFrame(resolve));
    }
    if (!toggle) return { elapsed: null, rows: 0, longTasks: [], maxLongTask: 0, error: "cabinet toggle did not mount" };
    const started = performance.now();
    if (toggle.getAttribute("aria-expanded") !== "true") toggle.click();
    let elapsed = null;
    while (performance.now() - started < 15000) {
      if (rows() >= ${Number(expectRows)}) { elapsed = performance.now() - started; break; }
      await new Promise((resolve) => requestAnimationFrame(resolve));
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
    try { observer?.disconnect(); } catch (_) {}
    return { elapsed: elapsed == null ? null : Math.round(elapsed), rows: rows(), longTasks, maxLongTask: Math.max(0, ...longTasks) };
  })()`, 45_000);
}

async function measureCatalogRounds(client, notePath, kind, expectRows, rounds = 3) {
  const samples = [];
  for (let index = 0; index < rounds; index += 1) samples.push(await measureCatalogPaint(client, notePath, kind, expectRows));
  const times = samples.map((row) => row.elapsed).filter((value) => typeof value === "number").sort((a, b) => a - b);
  return {
    samples,
    complete: times.length === samples.length,
    median: times.length ? times[Math.floor(times.length / 2)] : null,
    maxLongTask: Math.max(0, ...samples.map((row) => row.maxLongTask || 0)),
  };
}

// Evidence for an intermittent Reading miss: what the shared property-card
// host tracks for the active note, and what the preview DOM holds.
async function readingHostDiagnostics(client, notePath) {
  try {
    return await client.evaluate(`(() => {
      const plugin = app.plugins?.plugins?.["bob-ledger-tools"];
      const view = app.workspace.activeLeaf?.view;
      const preview = view?.previewMode?.containerEl || null;
      const sizer = preview?.querySelector?.(".markdown-preview-sizer") || null;
      const widgets = Array.from(plugin?.homeCardReading || []).map((item) => ({
        path: item.path, hasSurface: Boolean(item.surface), retries: item.surfaceRetryCount ?? null,
        retryArmed: item.surfaceRetryTimer != null, elConnected: Boolean(item.el?.isConnected),
        elInPreview: Boolean(item.el?.closest?.(".markdown-preview-view")),
      }));
      return {
        notePath: ${JSON.stringify(notePath)}, activePath: view?.file?.path || null, mode: view?.getMode?.() || null,
        hostActive: plugin?.homeCardActive ?? null, widgets,
        pending: Array.from(plugin?.homeCardReadingPending?.keys?.() || []),
        previewConnected: Boolean(preview?.isConnected), previewVisible: Boolean(preview && preview.offsetParent !== null),
        sizerSections: sizer ? sizer.children.length : null,
        cards: preview ? preview.querySelectorAll(".bob-property-card").length : null,
      };
    })()`);
  } catch (error) {
    return { error: error?.message || String(error) };
  }
}

async function refreshProbe(client) {
  await sleep(100);
  return client.evaluate(PROBE_SOURCE, OPEN_TIMEOUT);
}

async function sendKey(client, key, modifiers = 0) {
  await client.evaluate(`(() => {
    const view = app.workspace.activeLeaf?.view;
    if (!view) return false;
    const mode = view.getMode?.() === "preview" ? "reading"
      : view.getState?.().source ? "source" : "live";
    if (mode === "live") {
      view.editor?.cm?.contentDOM?.focus?.();
      return true;
    }
    const target = view.previewMode?.containerEl || view.containerEl;
    if (target && typeof target.focus === "function") {
      if (!target.hasAttribute?.("tabindex")) target.setAttribute?.("tabindex", "-1");
      target.focus();
      return true;
    }
    return false;
  })()`);
  const physicalModifiers = key === "_" ? modifiers | 8 : modifiers;
  const base = key === "_" || key === "-"
    ? [
      { type: "keyDown", key, code: "Minus", modifiers: physicalModifiers,
        windowsVirtualKeyCode: 189, nativeVirtualKeyCode: 189, text: key, unmodifiedText: key },
      { type: "keyUp", key, code: "Minus", modifiers: physicalModifiers,
        windowsVirtualKeyCode: 189, nativeVirtualKeyCode: 189 },
    ]
    : periods.keyEvents(key, physicalModifiers);
  for (const event of base) await client.call("Input.dispatchKeyEvent", event);
  await sleep(90);
}

async function clickSelector(client, selector, occurrence = 0) {
  const point = await settleEvaluate(client, `(() => {
    const view = app.workspace.activeLeaf?.view;
    const mode = view?.getMode?.() === "preview" ? "reading"
      : view?.getState?.().source ? "source" : "live";
    const root = mode === "reading" ? (view?.previewMode?.containerEl || view?.containerEl)
      : (view?.contentEl?.querySelector?.(".markdown-source-view") || view?.containerEl);
    const visible = (node) => {
      if (!node?.getBoundingClientRect) return false;
      const rect = node.getBoundingClientRect();
      const style = getComputedStyle(node);
      return rect.width > 0 && rect.height > 0 && style.display !== "none"
        && style.visibility !== "hidden" && !node.closest?.(".markdown-embed, .internal-embed, .hover-popover, .canvas-node");
    };
    const nodes = Array.from(root?.querySelectorAll?.(${JSON.stringify(selector)}) || []).filter(visible);
    const node = nodes[${occurrence}] || null;
    if (!node) return null;
    node.scrollIntoView({ block: "nearest" });
    const rect = node.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  })()`, (value) => Boolean(value), 5_000);
  if (!point) throw new Error(`Could not find clickable ${selector}[${occurrence}]`);
  await client.call("Input.dispatchMouseEvent", { type: "mouseMoved", x: point.x, y: point.y });
  await client.call("Input.dispatchMouseEvent", { type: "mousePressed", x: point.x, y: point.y, button: "left", clickCount: 1 });
  await client.call("Input.dispatchMouseEvent", { type: "mouseReleased", x: point.x, y: point.y, button: "left", clickCount: 1 });
  await sleep(180);
}

async function clickCabinetToggle(client, kind) {
  return client.evaluate(`(() => {
    const view = app.workspace.activeLeaf?.view;
    const root = view?.getMode?.() === "preview"
      ? (view?.previewMode?.containerEl || view?.containerEl)
      : (view?.contentEl?.querySelector?.(".markdown-source-view") || view?.containerEl);
    const sized = (node) => {
      try {
        if (!node?.getBoundingClientRect) return false;
        const rect = node.getBoundingClientRect();
        const style = getComputedStyle(node);
        return rect.width > 0 && rect.height > 0 && style.display !== "none" && style.visibility !== "hidden";
      } catch (_) { return false; }
    };
    const panels = Array.from(root?.querySelectorAll?.(${JSON.stringify(`[data-cabinet-kind="${kind}"]`)}) || []);
    const panel = panels.find((node) => sized(node)) || panels[0] || null;
    const control = panel?.querySelector?.(".bob-cabinet-toggle");
    if (!control) return { found: false, before: null, after: null, candidates: panels.length };
    const before = control.getAttribute("aria-expanded") === "true";
    control.click();
    return { found: true, before, after: control.getAttribute("aria-expanded") === "true",
      candidates: panels.length, clickedVisible: sized(panel) };
  })()`);
}

function cabinetStackSeparationSource() {
  return `(() => {
    const view = app.workspace.activeLeaf?.view;
    const mode = view?.getMode?.() === "preview" ? "reading"
      : view?.getState?.().source ? "source" : "live";
    const root = mode === "reading" ? (view?.previewMode?.containerEl || view?.containerEl)
      : (view?.contentEl?.querySelector?.(".markdown-source-view") || view?.containerEl);
    const card = root?.querySelector?.("[data-card-kind]");
    const stack = card?.querySelector?.(".bob-property-card-cabinets");
    const parsePx = (value) => Number.parseFloat(value) || 0;
    const transparent = (bg) => {
      const color = String(bg || "").trim().toLowerCase();
      return !color || color === "transparent" || color === "rgba(0, 0, 0, 0)" || color === "rgba(0,0,0,0)";
    };
    const borderY = (style) => Math.max(
      parsePx(style.borderTopWidth), parsePx(style.borderBottomWidth),
      parsePx(style.borderBlockStartWidth), parsePx(style.borderBlockEndWidth),
    );
    if (!stack) return { ok: false, reason: "no stack" };
    const stackStyle = getComputedStyle(stack);
    const panels = Array.from(stack.querySelectorAll(":scope > .bob-cabinet-panel, :scope > [data-cabinet-kind]"));
    const rows = panels.map((panel, index) => {
      const head = panel.querySelector(".bob-cabinet-head");
      const drawer = panel.querySelector(".bob-cabinet-drawer");
      const toggle = panel.querySelector(".bob-cabinet-toggle");
      const headStyle = head ? getComputedStyle(head) : null;
      const drawerStyle = drawer ? getComputedStyle(drawer) : null;
      const panelStyle = getComputedStyle(panel);
      const panelBox = panel.getBoundingClientRect();
      const drawerBox = drawer?.getBoundingClientRect?.() || { height: 0 };
      const prev = panels[index - 1];
      const gapFromPrev = prev ? panelBox.top - prev.getBoundingClientRect().bottom : null;
      return {
        kind: panel.getAttribute("data-cabinet-kind"),
        role: panel.getAttribute("data-cabinet-role"),
        open: toggle?.getAttribute("aria-expanded") === "true" || drawer?.getAttribute("data-open") === "true",
        frontBg: headStyle?.backgroundColor || "",
        frontTransparent: !headStyle || transparent(headStyle.backgroundColor),
        frontRadius: headStyle ? parsePx(headStyle.borderTopLeftRadius) : 0,
        drawerBg: drawerStyle?.backgroundColor || "",
        drawerTransparent: !drawerStyle || transparent(drawerStyle.backgroundColor),
        drawerHeight: drawerBox.height,
        panelBorderY: borderY(panelStyle),
        gapFromPrev,
      };
    });
    const rail = card.querySelector(".bob-property-card-rail");
    const railStyle = rail ? getComputedStyle(rail) : null;
    const sameRoleGaps = rows.slice(1).filter((row) => row.kind !== "properties").map((row) => row.gapFromPrev).filter((gap) => Number.isFinite(gap));
    const properties = rows.find((row) => row.kind === "properties");
    const failures = [];
    if (rows.length === 0) failures.push("no panels");
    for (const row of rows) {
      if (row.frontTransparent) failures.push(row.kind + " front is transparent");
      if (row.frontRadius < 4) failures.push(row.kind + " front radius " + row.frontRadius);
      if (row.open && row.drawerTransparent) failures.push(row.kind + " open tray is transparent");
      if (!row.open && row.drawerHeight >= 1) failures.push(row.kind + " closed drawer height " + row.drawerHeight);
      if (row.panelBorderY > 0) failures.push(row.kind + " panel border " + row.panelBorderY);
    }
    for (const row of rows.slice(1)) {
      if (!(row.gapFromPrev >= 3)) failures.push((row.kind || "panel") + " gap " + row.gapFromPrev);
    }
    const maxSameRole = sameRoleGaps.length ? Math.max(...sameRoleGaps) : 0;
    if (properties && Number.isFinite(properties.gapFromPrev) && !(properties.gapFromPrev > maxSameRole)) {
      failures.push("properties gap " + properties.gapFromPrev + " not larger than same-role " + maxSameRole);
    }
    const stackBorderY = borderY(stackStyle);
    if (stackBorderY > 0) failures.push("stack border " + stackBorderY);
    const railTop = railStyle ? parsePx(railStyle.borderTopWidth) || parsePx(railStyle.borderBlockStartWidth) : null;
    if (rail && Math.abs(railTop - 1) > 0.5) failures.push("floor top border " + railTop);
    return {
      ok: failures.length === 0,
      failures,
      path: view?.file?.path || null,
      mode,
      theme: document.body.classList.contains("theme-dark") ? "dark" : "light",
      width: Math.round(window.innerWidth),
      kinds: rows.map((row) => row.kind),
      rows,
      stackBorderY,
      railTop,
      propertiesGap: properties?.gapFromPrev ?? null,
      maxSameRole,
    };
  })()`;
}

async function runCabinetStackSeparation(client, check) {
  const spec = lib.THRESHOLD_CASES.find((row) => row.key === "dev");
  const results = [];
  for (const mode of ["live", "reading"]) {
    for (const theme of ["light", "dark"]) {
      for (const width of [420, 1400]) {
        await shared.setViewport(client, width);
        await shared.setTheme(client, theme);
        await shared.collapseSidebars(client);
        await openAndSettleExpectedCard(client, spec, mode, `stack separation ${mode} ${theme} ${width}`);
        const measured = await client.evaluate(cabinetStackSeparationSource());
        results.push(measured);
      }
    }
  }
  check("cabinet-stack-separation", results.length === 8 && results.every((row) => row?.ok === true), results);
  return results;
}

async function runCabinetFrontClickToggles(client, check) {
  const spec = lib.THRESHOLD_CASES.find((row) => row.key === "dev");
  await shared.setViewport(client, 1400);
  await shared.setTheme(client, "light");
  await shared.collapseSidebars(client);
  await openAndSettleExpectedCard(client, spec, "live", "front click live preview");
  await client.evaluate(`(() => {
    const view = app.workspace.activeLeaf?.view;
    const root = view?.contentEl?.querySelector?.(".markdown-source-view") || view?.containerEl;
    const head = root?.querySelector?.('[data-cabinet-kind="notebooks"] .bob-cabinet-head');
    head?.scrollIntoView?.({ block: "center", inline: "nearest" });
    return Boolean(head);
  })()`);
  await sleep(100);
  const before = await client.evaluate(`(() => {
    const view = app.workspace.activeLeaf?.view;
    const editor = view?.editor;
    const root = view?.contentEl?.querySelector?.(".markdown-source-view") || view?.containerEl;
    const panel = root?.querySelector?.('[data-cabinet-kind="notebooks"]');
    const head = panel?.querySelector?.(".bob-cabinet-head");
    const toggle = panel?.querySelector?.(".bob-cabinet-toggle");
    const trail = head?.querySelector?.(".bob-cabinet-trail");
    if (!head || !toggle) return { ok: false, reason: "missing notebooks front" };
    const headRect = head.getBoundingClientRect();
    const toggleRect = toggle.getBoundingClientRect();
    const trailRect = trail?.getBoundingClientRect();
    let x = toggleRect.right + 12;
    let y = headRect.top + headRect.height / 2;
    if (trailRect && trailRect.width > 8) {
      x = trailRect.left + Math.min(8, Math.max(4, trailRect.width / 4));
      y = trailRect.top + trailRect.height / 2;
    }
    const cursor = editor?.getCursor?.();
    const from = editor?.getCursor?.("from") || cursor;
    const to = editor?.getCursor?.("to") || cursor;
    return {
      ok: x >= headRect.left && x <= headRect.right - 2,
      x, y,
      expanded: toggle.getAttribute("aria-expanded") === "true",
      from, to,
      selected: editor?.getSelection?.() || "",
    };
  })()`);
  if (!before?.ok) {
    check("cabinet-front-click-toggles", false, before);
    return before;
  }
  await client.call("Input.dispatchMouseEvent", { type: "mouseMoved", x: before.x, y: before.y });
  await client.call("Input.dispatchMouseEvent", { type: "mousePressed", x: before.x, y: before.y, button: "left", clickCount: 1 });
  await client.call("Input.dispatchMouseEvent", { type: "mouseReleased", x: before.x, y: before.y, button: "left", clickCount: 1 });
  await sleep(220);
  const opened = await client.evaluate(`(() => {
    const view = app.workspace.activeLeaf?.view;
    const editor = view?.editor;
    const root = view?.contentEl?.querySelector?.(".markdown-source-view") || view?.containerEl;
    const panel = root?.querySelector?.('[data-cabinet-kind="notebooks"]');
    const toggle = panel?.querySelector?.(".bob-cabinet-toggle");
    const visibleSource = Array.from(root?.querySelectorAll?.("h2, .cm-line") || []).some((node) => {
      const text = String(node.textContent || "");
      if (!/##\\s*Notebooks/.test(text) && !/^Notebooks$/.test(text.trim())) return false;
      if (node.closest?.(".bob-property-card-cabinets")) return false;
      const rect = node.getBoundingClientRect();
      const style = getComputedStyle(node);
      return rect.width > 0 && rect.height > 0 && style.display !== "none" && style.visibility !== "hidden";
    });
    const cursor = editor?.getCursor?.();
    const from = editor?.getCursor?.("from") || cursor;
    const to = editor?.getCursor?.("to") || cursor;
    return {
      expanded: toggle?.getAttribute("aria-expanded") === "true",
      from, to, selected: editor?.getSelection?.() || "",
      visibleSource,
    };
  })()`);
  await client.call("Input.dispatchMouseEvent", { type: "mouseMoved", x: before.x, y: before.y });
  await client.call("Input.dispatchMouseEvent", { type: "mousePressed", x: before.x, y: before.y, button: "left", clickCount: 1 });
  await client.call("Input.dispatchMouseEvent", { type: "mouseReleased", x: before.x, y: before.y, button: "left", clickCount: 1 });
  await sleep(220);
  const closed = await client.evaluate(`(() => {
    const view = app.workspace.activeLeaf?.view;
    const root = view?.contentEl?.querySelector?.(".markdown-source-view") || view?.containerEl;
    const toggle = root?.querySelector?.('[data-cabinet-kind="notebooks"] .bob-cabinet-toggle');
    return { expanded: toggle?.getAttribute("aria-expanded") === "true" };
  })()`);
  const selectionUnchanged = JSON.stringify(opened?.from) === JSON.stringify(before.from)
    && JSON.stringify(opened?.to) === JSON.stringify(before.to);
  check("cabinet-front-click-toggles", before.expanded === false
    && opened?.expanded === true
    && closed?.expanded === false
    && selectionUnchanged
    && opened?.visibleSource !== true, { before, opened, closed, selectionUnchanged });
  return { before, opened, closed };
}

async function resetPanels(client) {
  let probe = await refreshProbe(client);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const expanded = (probe.panels || []).filter((panel) => panel.expanded);
    if (!expanded.length) return probe;
    for (const panel of expanded) await clickCabinetToggle(client, panel.kind);
    probe = await settleProbe(client, (value) => Array.isArray(value?.panels)
      && value.panels.every((panel) => !panel.expanded), "all active-view cabinets closed", 5_000);
    if ((probe.panels || []).every((panel) => !panel.expanded)) return probe;
  }
  probe.resetFailure = "One or more active-view cabinets stayed open after three close attempts";
  return probe;
}

function cabinetState(probe) {
  return {
    propertyExpanded: probe?.propertyExpanded === true,
    detailsExpanded: probe?.detailsExpanded === true,
    panels: (probe?.panels || []).map((row) => ({ kind: row.kind, expanded: row.expanded === true })),
  };
}

function previewAgrees(probe) {
  const lead = probe?.footerLead || null;
  const target = probe?.target || null;
  if (!lead || lead.key !== "-") return false;
  if (lead.muted === true || lead.verb === "no other cabinets") return !target;
  if (lead.verb !== "open" && lead.verb !== "close") return false;
  if (!target || target.verb !== lead.verb) return false;
  if (target.source === "cabinet") {
    const panel = (probe.panels || []).find((row) => row.kind === target.kind);
    if (panel) return Boolean(panel?.nextTag?.key === "-" && panel.nextTag.verb === lead.verb);
    if (target.kind === "properties") {
      return probe.propertiesNext === lead.verb
        && probe.propertiesNextTag?.key === "-"
        && probe.propertiesNextTag?.verb === lead.verb;
    }
    return false;
  }
  return probe.detailsNext === lead.verb
    && probe.detailsNextTag?.key === "-"
    && probe.detailsNextTag?.verb === lead.verb;
}

function stepApplied(before, after, target, verb) {
  if (verb !== "open" && verb !== "close") {
    return JSON.stringify(cabinetState(after)) === JSON.stringify(cabinetState(before));
  }
  const wantOpen = verb === "open";
  if (!target) return false;
  if (target.kind === "details") return after.detailsExpanded === wantOpen;
  if (target.kind === "properties") return after.propertyExpanded === wantOpen;
  return after.panels?.find((row) => row.kind === target.kind)?.expanded === wantOpen;
}

async function resetCabinetsAndFold(client) {
  let probe = await refreshProbe(client);
  if (probe.armed) {
    await sendKey(client, "Escape");
    probe = await settleProbe(client, (value) => !value?.armed, "disarm before cabinet reset", 5_000);
  }
  probe = await resetPanels(client);
  if (probe.detailsExpanded) {
    const hasFold = await client.evaluate(`Boolean((() => {
      const view = app.workspace.activeLeaf?.view;
      const root = view?.contentEl?.querySelector?.(".markdown-source-view") || view?.containerEl;
      return root?.querySelector?.("[data-card-fold-role='details'][data-card-fold]");
    })())`);
    if (hasFold) {
      await clickSelector(client, "[data-card-fold-role='details'][data-card-fold]");
      probe = await settleProbe(client, (value) => value?.detailsExpanded === false,
        "details fold closed", 5_000);
    }
  }
  if (probe.armed) {
    await sendKey(client, "Escape");
    probe = await settleProbe(client, (value) => !value?.armed, "disarm after cabinet reset", 5_000);
  }
  return probe;
}

async function editorCursor(client) {
  return client.evaluate(`(() => {
    const editor = app.workspace.activeLeaf?.view?.editor;
    const cursor = editor?.getCursor?.();
    if (!cursor) return null;
    return { line: cursor.line, ch: cursor.ch, value: editor.getLine?.(cursor.line) || "" };
  })()`);
}

async function placeCursorAtLineEnd(client) {
  return client.evaluate(`(() => {
    const editor = app.workspace.activeLeaf?.view?.editor;
    if (!editor?.setCursor) return null;
    const last = typeof editor.lastLine === "function" ? editor.lastLine() : 0;
    for (let line = last; line >= 0; line -= 1) {
      const value = editor.getLine?.(line) || "";
      if (!value.trim()) continue;
      editor.setCursor({ line, ch: value.length });
      const cursor = editor.getCursor?.() || { line, ch: value.length };
      return { line: cursor.line, ch: cursor.ch, value };
    }
    editor.setCursor({ line: 0, ch: 0 });
    const cursor = editor.getCursor?.() || { line: 0, ch: 0 };
    return { line: cursor.line, ch: cursor.ch, value: editor.getLine?.(0) || "" };
  })()`);
}

async function armCabinetPick(client, label) {
  await sendKey(client, "-");
  return settleProbe(client, (value) => value?.armed === true && Boolean(value?.footerLead),
    label, 5_000);
}

async function executeArmedStep(client, check, prefix, armed) {
  const before = cabinetState(armed);
  const target = armed.target;
  const verb = target?.verb || (armed.footerLead?.muted ? "none" : armed.footerLead?.verb);
  await sendKey(client, "-");
  const after = await settleProbe(client, (value) => !value?.armed
    && stepApplied(before, value, target, verb), `${prefix} stepped`, 5_000);
  const applied = !after?.armed && stepApplied(before, after, target, verb);
  check(`${prefix}-step-matches-preview`, applied, {
    before, after: cabinetState(after), target, verb,
  });
  return after;
}

async function runOneLadderStep(client, check, prefix) {
  const armed = await armCabinetPick(client, `${prefix} armed`);
  check(`${prefix}-preview-agrees`, previewAgrees(armed), {
    target: armed.target, footerLead: armed.footerLead, detailsNext: armed.detailsNext,
  });
  return executeArmedStep(client, check, prefix, armed);
}

async function armForExecute(client, label) {
  let probe = await refreshProbe(client);
  if (probe?.armed && previewAgrees(probe)) return probe;
  if (probe?.armed) {
    await sendKey(client, "Escape");
    await settleProbe(client, (value) => !value?.armed, `${label} disarm before re-arm`, 5_000);
  }
  return armCabinetPick(client, label);
}

async function runFamilyLadderAcceptance({ client, outDir, report, check, vault, logPath }) {
  const familyChecks = [];
  const familyCheck = (name, ok, detail = null) => {
    familyChecks.push({ name, status: ok ? "pass" : "fail", detail });
    check(`family-${name}`, ok, detail);
  };
  const hashBefore = shared.markdownFilesHash(vault);
  const spawnNotes = [];
  for (const spec of lib.FAMILY_LADDER_SPECS) {
    const prefix = spec.key;
    await openAndProbe(client, spec.path, "live");
    await sendKey(client, "Escape");
    await resetCabinetsAndFold(client);
    await shared.setViewport(client, 1400);
    await shared.setTheme(client, "light");
    await resetCabinetsAndFold(client);
    await setActiveViewScroll(client, "top");
    const spawnBefore = await waitForQuietBobLog(logPath);
    const armed = await armCabinetPick(client, `${prefix} family armed`);
    familyCheck(`${prefix}-minus-arms`, armed.armed === true && armed.cardKind === spec.kind, {
      kind: armed.cardKind, armed: armed.armed, path: armed.path,
    });
    familyCheck(`${prefix}-preview-agrees`, previewAgrees(armed), {
      target: armed.target, footerLead: armed.footerLead, detailsNext: armed.detailsNext,
      detailsNextTag: armed.detailsNextTag,
    });
    if (spec.rungless === true) {
      familyCheck(`${prefix}-rungless-armed-target-opens-properties`,
        armed.target?.kind === "properties" && armed.target?.verb === "open",
        { target: armed.target, footerLead: armed.footerLead });
    }
    const shot = await shared.capture(client, outDir, `family-${spec.key}-armed`, 1400, "light", "live+armed");
    shot.armed = armed.armed;
    shot.captureFailures = [];
    if (!armed.armed) shot.captureFailures.push("armed screenshot has no armed pick");
    shot.visualVerdict = "pending visual review";
    report.screenshots.push(shot);

    // Scroll and capture can blur the window and disarm the pick. Re-arm
    // immediately before `--` so the screenshot is not part of the gesture.
    const executeArmed = await armForExecute(client, `${prefix} re-arm after screenshot`);
    const beforeFirst = cabinetState(executeArmed);
    const firstTarget = executeArmed.target;
    const firstVerb = firstTarget?.verb || (executeArmed.footerLead?.muted ? "none" : executeArmed.footerLead?.verb);
    await sendKey(client, "-");
    const afterFirst = await settleProbe(client, (value) => !value?.armed
      && stepApplied(beforeFirst, value, firstTarget, firstVerb), `${prefix} first --`, 5_000);
    familyCheck(`${prefix}-double-dash-matches-preview`,
      !afterFirst.armed && stepApplied(beforeFirst, afterFirst, firstTarget, firstVerb),
      { before: beforeFirst, after: cabinetState(afterFirst), target: firstTarget, verb: firstVerb });
    if (spec.rungless === true) {
      familyCheck(`${prefix}-rungless-first-dash-opens-properties`,
        afterFirst.propertyExpanded === true, { propertyExpanded: afterFirst.propertyExpanded });
    }

    const afterSecond = await runOneLadderStep(client, familyCheck, `${prefix}-four-dash-second`);
    familyCheck(`${prefix}-four-dash-two-steps`, !afterSecond.armed, { after: cabinetState(afterSecond) });
    if (spec.rungless === true) {
      familyCheck(`${prefix}-rungless-second-dash-closes-properties`,
        afterSecond.propertyExpanded === false, { propertyExpanded: afterSecond.propertyExpanded });
    }

    await resetCabinetsAndFold(client);
    await sendKey(client, "-");
    await sendKey(client, "0");
    const opened = await settleProbe(client, (value) => !value?.armed && value?.propertyExpanded === true,
      `${prefix} -0 opens Properties`, 5_000);
    familyCheck(`${prefix}-minus-zero-toggles-properties`, opened.propertyExpanded === true, opened);
    // Background refreshes can close Properties between -0 and arming; re-assert open.
    {
      const preArm = await refreshProbe(client);
      if (preArm.propertyExpanded !== true) {
        await sendKey(client, "-"); await sendKey(client, "0");
        await settleProbe(client, (value) => value?.propertyExpanded === true,
          `${prefix} re-open Properties before close preview`, 5_000);
      }
    }

    const closeArmed = await armCabinetPick(client, `${prefix} armed with Properties open`);
    familyCheck(`${prefix}-open-properties-preview-close`,
      closeArmed.target?.kind === "properties" && closeArmed.target?.verb === "close"
        && closeArmed.footerLead?.verb === "close",
      { target: closeArmed.target, footerLead: closeArmed.footerLead,
        propertyExpanded: closeArmed.propertyExpanded, detailsExpanded: closeArmed.detailsExpanded,
        cardCount: closeArmed.cardCount, cabinetKinds: closeArmed.cabinetKinds,
        panels: (closeArmed.panels || []).map((row) => ({ kind: row.kind, expanded: row.expanded, visible: row.visible })) });
    await sendKey(client, "-");
    const closed = await settleProbe(client, (value) => !value?.armed && value?.propertyExpanded === false,
      `${prefix} -- closes Properties`, 5_000);
    familyCheck(`${prefix}-open-properties-double-dash-closes`,
      closed.propertyExpanded === false, { propertyExpanded: closed.propertyExpanded });

    await sendKey(client, "Escape");
    await resetCabinetsAndFold(client);
    const beforeUnderscore = cabinetState(await refreshProbe(client));
    await placeCursorAtLineEnd(client);
    const cursorBefore = await editorCursor(client);
    await sendKey(client, "_");
    const afterUnderscore = await refreshProbe(client);
    const cursorAfter = await editorCursor(client);
    const cursorMoved = Boolean(cursorBefore && cursorAfter
      && (cursorAfter.line !== cursorBefore.line || cursorAfter.ch !== cursorBefore.ch));
    familyCheck(`${prefix}-underscore-moves-cursor`, cursorMoved, { cursorBefore, cursorAfter });
    familyCheck(`${prefix}-underscore-leaves-cabinets`,
      JSON.stringify(cabinetState(afterUnderscore)) === JSON.stringify(beforeUnderscore)
        && afterUnderscore.armed !== true,
      { before: beforeUnderscore, after: cabinetState(afterUnderscore) });
    const extraSpawns = readLog(logPath).slice(spawnBefore);
    if (extraSpawns.length) spawnNotes.push({ family: prefix, newSpawns: extraSpawns });
  }
  const hashAfter = shared.markdownFilesHash(vault);
  familyCheck("no-bob-spawns", spawnNotes.length === 0, { spawnNotes });
  familyCheck("no-vault-writes", JSON.stringify(hashBefore) === JSON.stringify(hashAfter), {
    hashBefore, hashAfter,
  });
  report.familyLadder = familyChecks;
  return familyChecks;
}

const FIND_INSIDE_SENTINEL = "Project catalog sentinel";

function absorbFindProbeSource() {
  return `(() => {
    const view = app.workspace.activeLeaf?.view;
    const cm = view?.editor?.cm;
    const editor = view?.editor;
    const doc = editor?.getValue?.() || cm?.state?.doc?.toString?.() || "";
    const sel = cm?.state?.selection?.main || null;
    const heading = doc.indexOf("## Projects");
    const sentinelAt = doc.indexOf(${JSON.stringify(FIND_INSIDE_SENTINEL)});
    const callout = doc.indexOf("> [!projects]");
    let rangeTo = -1;
    if (callout >= 0) {
      const rest = doc.slice(callout);
      const endRel = rest.search(/\\n(?!>)/);
      rangeTo = endRel < 0 ? doc.length : callout + endRel;
    }
    const range = heading >= 0 && rangeTo > heading ? { from: heading, to: rangeTo } : null;
    const from = sel ? Math.min(sel.anchor ?? sel.from, sel.head ?? sel.to) : null;
    const to = sel ? Math.max(sel.anchor ?? sel.from, sel.head ?? sel.to) : null;
    const strictlyInside = Boolean(range && from != null && from > range.from && to < range.to);
    const visibleLines = Array.from(cm?.dom?.querySelectorAll?.(".cm-line") || []).filter((node) => {
      const rect = node.getBoundingClientRect();
      const style = getComputedStyle(node);
      return rect.width > 0 && rect.height > 0 && style.display !== "none" && style.visibility !== "hidden";
    }).map((node) => String(node.textContent || ""));
    const rawVisible = visibleLines.some((line) => line.includes(${JSON.stringify(FIND_INSIDE_SENTINEL)}))
      && visibleLines.some((line) => line.includes("[!projects]"));
    const cursor = document.querySelector(".cm-vimCursorLayer .cm-fat-cursor.cm-cursor-primary, .cm-cursor-primary");
    const cursorRect = cursor?.getBoundingClientRect?.();
    const cursorStyle = cursor ? getComputedStyle(cursor) : null;
    const cursorVisible = Boolean(cursor && cursorRect && cursorRect.width > 0 && cursorRect.height > 0
      && cursorStyle.display !== "none" && cursorStyle.visibility !== "hidden");
    return {
      path: view?.file?.path || null,
      heading, sentinelAt, callout, range,
      sel: sel ? { from: sel.from, to: sel.to, anchor: sel.anchor, head: sel.head } : null,
      strictlyInside, rawVisible, cursorVisible,
    };
  })()`;
}

async function findInEditor(client, query) {
  const opened = await client.evaluate(`app.commands.executeCommandById("editor:open-search")`);
  await sleep(250);
  const inputTarget = await client.evaluate(`(() => {
    const view = app.workspace.activeLeaf?.view;
    const scope = view?.contentEl || view?.containerEl || document;
    const input = scope?.querySelector?.(".cm-panel.cm-search input, .document-search-container input, .cm-search input")
      || null;
    if (!input) return null;
    const rect = input.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2,
      width: rect.width, height: rect.height, path: view?.file?.path || null };
  })()`);
  if (inputTarget?.width > 0 && inputTarget?.height > 0) {
    await client.call("Input.dispatchMouseEvent", { type: "mouseMoved", x: inputTarget.x, y: inputTarget.y });
    await client.call("Input.dispatchMouseEvent", { type: "mousePressed", x: inputTarget.x, y: inputTarget.y, button: "left", clickCount: 1 });
    await client.call("Input.dispatchMouseEvent", { type: "mouseReleased", x: inputTarget.x, y: inputTarget.y, button: "left", clickCount: 1 });
    await client.call("Input.dispatchKeyEvent", { type: "keyDown", key: "a", code: "KeyA", modifiers: 2, windowsVirtualKeyCode: 65, nativeVirtualKeyCode: 65 });
    await client.call("Input.dispatchKeyEvent", { type: "keyUp", key: "a", code: "KeyA", modifiers: 2, windowsVirtualKeyCode: 65, nativeVirtualKeyCode: 65 });
    await client.call("Input.insertText", { text: query });
  }
  const focused = await client.evaluate(`(() => {
    const view = app.workspace.activeLeaf?.view;
    const scope = view?.contentEl || view?.containerEl || document;
    const inputs = Array.from(new Set([
      ...Array.from(scope?.querySelectorAll?.("input") || []),
      ...Array.from(document.querySelectorAll("input") || []),
    ])).filter((node) => !node.closest?.(".metadata-container, .metadata-property, .metadata-properties"));
    const input = scope?.querySelector?.(".cm-panel.cm-search input, .document-search-container input, .cm-search input")
      || inputs.find((node) => /search/i.test([
        node.type, node.placeholder, node.getAttribute("aria-label"), node.title,
        String(node.className || ""), String(node.parentElement?.className || ""),
      ].join(" ")))
      || inputs.find((node) => node.closest?.(".cm-panel.cm-search, .document-search-container"));
    if (!input) return { ok: false, path: view?.file?.path || null,
      inputs: inputs.slice(0, 12).map((node) => ({
        placeholder: node.placeholder, type: node.type, className: String(node.className || ""),
        parentClass: String(node.parentElement?.className || ""), aria: node.getAttribute("aria-label"),
      })) };
    input.focus();
    if (typeof input.select === "function") input.select();
    return { ok: true, className: String(input.className || ""), path: view?.file?.path || null, value: input.value };
  })()`);
  if (focused?.ok) {
    await client.call("Input.insertText", { text: query });
    focused.valueAfter = await client.evaluate(`(() => {
      const input = document.activeElement;
      return typeof input?.value === "string" ? input.value : null;
    })()`);
    if (focused.valueAfter !== query) {
      focused.valueAfter = await client.evaluate(`(() => {
        const view = app.workspace.activeLeaf?.view;
        const scope = view?.contentEl || view?.containerEl || document;
        const inputs = Array.from(new Set([
          ...Array.from(scope?.querySelectorAll?.("input") || []),
          ...Array.from(document.querySelectorAll("input") || []),
        ])).filter((node) => !node.closest?.(".metadata-container, .metadata-property, .metadata-properties"));
        const input = scope?.querySelector?.(".cm-panel.cm-search input, .document-search-container input, .cm-search input")
          || inputs.find((node) => /search/i.test([
            node.type, node.placeholder, node.getAttribute("aria-label"), node.title,
            String(node.className || ""), String(node.parentElement?.className || ""),
          ].join(" ")))
          || inputs.find((node) => node.closest?.(".cm-panel.cm-search, .document-search-container"));
        if (!input) return null;
        input.focus();
        input.value = ${JSON.stringify(query)};
        input.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: ${JSON.stringify(query)} }));
        return input.value;
      })()`);
    }
    await sleep(180);
    const next = await client.evaluate(`(() => {
      const input = document.activeElement;
      const view = app.workspace.activeLeaf?.view;
      const scope = view?.contentEl || view?.containerEl || document;
      const panel = input?.closest?.(".document-search-container, .cm-panel.cm-search")
        || scope?.querySelector?.(".document-search-container, .cm-panel.cm-search")
        || view?.containerEl?.querySelector?.(".document-search-container, .cm-panel.cm-search");
      const buttons = Array.from(panel?.querySelectorAll?.("button, .clickable-icon, [role=button]") || []);
      const node = buttons.find((item) => /next/i.test(String(item.getAttribute("aria-label") || item.title || item.textContent || "")));
      if (!node) return null;
      const rect = node.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0
        ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2,
            label: String(node.getAttribute("aria-label") || node.title || node.textContent || "").trim() }
        : null;
    })()`);
    await client.call("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
    await client.call("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
    focused.jumped = next ? `Enter in Find (${next.label})` : "Enter in Find";
    await sleep(280);
  }
  return { opened, focused };
}

async function closeEditorSearch(client) {
  // Find previews its match without moving the editor selection. Escape in
  // its input accepts that match and returns focus to the editor.
  await client.evaluate(`(() => {
    const view = app.workspace.activeLeaf?.view;
    const input = view?.containerEl?.querySelector?.(".document-search-input input, .cm-panel.cm-search input");
    input?.focus();
    return Boolean(input);
  })()`);
  await client.call("Input.dispatchKeyEvent", {
    type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27,
  });
  await client.call("Input.dispatchKeyEvent", {
    type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27,
  });
  await sleep(120);
}

async function placeEditorOnNeedle(client, needle) {
  return client.evaluate(`(() => {
    const view = app.workspace.activeLeaf?.view;
    const editor = view?.editor;
    const text = editor?.getValue?.() || "";
    const index = text.indexOf(${JSON.stringify(needle)});
    if (!editor || index < 0) return false;
    const line = text.slice(0, index).split("\\n").length - 1;
    editor.setCursor({ line, ch: 0 });
    editor.cm?.contentDOM?.focus?.();
    return true;
  })()`);
}

async function openOutlinePane(client, expectedHeading, notePath) {
  // Outline stays bound to its original Markdown leaf when another note is
  // activated. Reopen it for each target so we don't click stale headings.
  await closeOutlinePane(client);
  await client.evaluate(`(() => { app.workspace.rightSplit?.expand?.(); return true; })()`);
  return settleEvaluate(client, `(async () => {
    const active = app.workspace.activeLeaf;
    const leaves = app.workspace.getLeavesOfType("markdown") || [];
    const markdownLeaf = leaves.includes(active) && active?.view?.file?.path === ${JSON.stringify(notePath)}
      ? active : leaves.find((leaf) => leaf?.view?.file?.path === ${JSON.stringify(notePath)});
    if (!markdownLeaf) return { ran: false, items: [], notePath: null };
    app.workspace.setActiveLeaf(markdownLeaf, { focus: true });
    await new Promise((resolve) => setTimeout(resolve, 100));
    const ran = app.commands.executeCommandById("outline:open");
    await new Promise((resolve) => setTimeout(resolve, 350));
    const items = Array.from(document.querySelectorAll('.workspace-leaf-content[data-type="outline"] .tree-item-self'))
      .map((node) => String(node.textContent || "").trim());
    return { ran, items, notePath: markdownLeaf.view?.file?.path || null, leafId: markdownLeaf.id };
  })()`, (value) => Boolean(value?.ran && value?.leafId) && value?.notePath === notePath
    && (!expectedHeading || (value.items || []).includes(expectedHeading)), 8_000);
}

async function clickOutlineHeading(client, label) {
  const clicked = await settleEvaluate(client, `(() => {
    const node = Array.from(document.querySelectorAll('.workspace-leaf-content[data-type="outline"] .tree-item-inner, .workspace-leaf-content[data-type="outline"] .tree-item-self'))
      .find((item) => String(item.textContent || "").trim() === ${JSON.stringify(label)});
    if (!node) return null;
    node.scrollIntoView({ block: "nearest" });
    const rect = node.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, width: rect.width, height: rect.height,
      text: String(node.textContent || "").trim() };
  })()`, (value) => Boolean(value && value.width > 0), 5_000);
  if (!clicked) throw new Error("Outline has no " + label + " item");
  await client.call("Input.dispatchMouseEvent", { type: "mouseMoved", x: clicked.x, y: clicked.y });
  await client.call("Input.dispatchMouseEvent", { type: "mousePressed", x: clicked.x, y: clicked.y, button: "left", clickCount: 1 });
  await client.call("Input.dispatchMouseEvent", { type: "mouseReleased", x: clicked.x, y: clicked.y, button: "left", clickCount: 1 });
  await sleep(350);
  return clicked;
}

async function closeOutlinePane(client) {
  await client.evaluate(`(() => {
    for (const leaf of app.workspace.getLeavesOfType("outline") || []) leaf.detach();
    app.workspace.rightSplit?.collapse?.();
    return true;
  })()`);
  await sleep(200);
}

function cabinetHeadViewportSource(kind, leafId = null) {
  return `(() => {
    const view = (${markdownLeafSource(leafId)})?.view;
    const mode = view?.getMode?.() === "preview" ? "reading"
      : view?.getState?.().source ? "source" : "live";
    const path = view?.file?.path || "";
    const roots = mode === "reading"
      ? [view?.previewMode?.containerEl, view?.containerEl, view?.contentEl]
      : [view?.contentEl, view?.containerEl, view?.editor?.cm?.dom];
    const panel = Array.from(new Set(roots.filter(Boolean)))
      .flatMap((root) => Array.from(root.querySelectorAll?.(${JSON.stringify(`[data-cabinet-kind="${kind}"]`)}) || []))
      .find((candidate) => candidate && candidate.isConnected !== false
        && (!path || candidate.getAttribute?.("data-cabinet-source") === path)) || null;
    const head = panel?.querySelector?.(".bob-cabinet-head") || panel?.querySelector?.(".bob-cabinet-toggle");
    if (!head) return { found: false, expanded: false, inViewport: false };
    const rect = head.getBoundingClientRect();
    const inViewport = rect.height > 0 && rect.width > 0 && rect.top >= 0 && rect.bottom <= window.innerHeight + 1;
    return {
      found: true,
      expanded: panel.querySelector(".bob-cabinet-toggle")?.getAttribute("aria-expanded") === "true",
      inViewport,
      rect: { top: rect.top, bottom: rect.bottom, height: rect.height, width: rect.width },
    };
  })()`;
}

async function captureCheckShot(client, outDir, report, name, mode) {
  await shared.setViewport(client, 1400);
  await shared.setTheme(client, "light");
  await setActiveViewScroll(client, "top");
  const shot = await shared.capture(client, outDir, name, 1400, "light", mode);
  shot.captureFailures = [];
  shot.visualVerdict = "pending visual review";
  report.screenshots.push(shot);
  return shot;
}

async function runCabinetThresholdAcceptance({ client, outDir, report, check, notes, vault, profileDir }) {
  const configPath = cabinetConfigPath(profileDir);
  report.cabinetDefaults = { config: "Bob config in the owned scratch profile", path: path.basename(configPath), threshold: 5 };
  const screenshots = new Set(["love", "dev", "sase", "bob", "sase-blog", "sase-blog-contents", "movies", "eat"]);
  const probes = new Map();
  for (const spec of lib.THRESHOLD_CASES) {
    await openAndProbe(client, spec.path, "live");
    const probe = await settleProbe(client, (value) => value?.path === spec.path && value?.mode === "live"
      && value?.cardPresent && value?.cardKind === spec.kind
      && JSON.stringify(value?.cabinetKinds || []) === JSON.stringify(spec.cabinets),
    `threshold defaults on ${spec.path}`, 12_000);
    probes.set(spec.key, probe);
    const mounted = probe?.cardPresent && probe.cardKind === spec.kind
      && JSON.stringify(probe.cabinetKinds || []) === JSON.stringify(spec.cabinets);
    check(`threshold-${spec.key}-cabinet-stack`, mounted, probe);
    for (const [kind, expectedOpen] of Object.entries(spec.open)) {
      const panel = probe?.panels?.find((row) => row.kind === kind);
      check(`threshold-${spec.key}-${kind}-${expectedOpen ? "open" : "closed"}`,
        Boolean(panel) && panel.expanded === expectedOpen, panel || probe);
    }
    if (screenshots.has(spec.key)) {
      const shot = await captureCheckShot(client, outDir, report, `threshold-${spec.key}`, "live");
      shot.notePath = spec.path;
      shot.cabinets = (probe.panels || []).map((row) => ({ kind: row.kind, expanded: row.expanded, summary: row.summary }));
      for (const row of emptyOpenCabinets(probe)) shot.captureFailures.push(`open ${row} cabinet shows an empty body`);
    }
  }

  const saseProjects = probes.get("sase")?.panels?.find((row) => row.kind === "projects");
  check("threshold-sase-open-closed-header-count", /23 open · 38 closed/.test(`${saseProjects?.buttonText || ""} ${saseProjects?.summary || ""}`),
    saseProjects || probes.get("sase"));
  const bobSpec = lib.THRESHOLD_CASES.find((row) => row.key === "bob");
  const bobClosedFoldSource = `(() => {
    const view = app.workspace.activeLeaf?.view;
    const roots = [view?.previewMode?.containerEl, view?.contentEl, view?.containerEl, view?.editor?.cm?.dom].filter(Boolean);
    const panels = Array.from(new Set(roots.flatMap((root) => Array.from(root.querySelectorAll?.('[data-cabinet-kind="projects"]') || []))));
    const panel = panels.find((node) => node.getAttribute("data-cabinet-source") === view?.file?.path && node.getClientRects().length > 0) || null;
    const head = panel?.querySelector?.(".bob-cabinet-toggle") || null;
    const visible = (node) => {
      if (!node?.getBoundingClientRect) return false;
      const rect = node.getBoundingClientRect(); const style = getComputedStyle(node);
      return rect.width > 0 && rect.height > 0 && style.display !== "none" && style.visibility !== "hidden";
    };
    const text = String(panel?.innerText || "");
    const rows = (pattern) => Array.from(new Set(text.match(pattern) || [])).sort();
    const storedToggle = panel?.querySelector?.(".bob-projects-stored-closed-toggle") || null;
    const storedList = storedToggle?.closest?.("li")?.querySelector?.("ul, ol") || null;
    const storedRows = Array.from(storedList?.querySelectorAll?.(":scope > li") || storedList?.querySelectorAll?.("li") || []);
    return { found: Boolean(panel), source: panel?.getAttribute("data-cabinet-source") || null,
      headText: String(head?.textContent || "").replace(/\\s+/g, " ").trim(),
      openRows: rows(/Open project \\d+/g), closedRows: rows(/Closed project \\d+/g),
      storedToggle: Boolean(storedToggle),
      expanded: storedToggle?.getAttribute("aria-expanded") === "true",
      storedVisible: storedRows.filter(visible).length, storedTotal: storedRows.length,
      generatedPeek: Boolean(panel?.querySelector?.(".bob-projects-closed")),
      panelText: text.replace(/\\s+/g, " ").trim().slice(0, 240) };
  })()`;
  for (const mode of ["live", "reading"]) {
    await openAndSettleExpectedCard(client, bobSpec, mode, `bob project card before Closed fold check (${mode})`);
    let drawerState = await refreshProbe(client);
    const projectsDrawer = drawerState?.panels?.find((row) => row.kind === "projects");
    if (projectsDrawer && !projectsDrawer.expanded) {
      await clickCabinetToggle(client, "projects");
      drawerState = await settleProbe(client, (value) => value?.path === bobSpec.path
        && value?.panels?.find((row) => row.kind === "projects")?.expanded === true,
      `Bob Projects drawer opened before Closed fold check (${mode})`, 8_000);
    }
    const collapsed = await settleEvaluate(client, bobClosedFoldSource,
      (value) => value?.found === true && value?.storedToggle === true, 8_000);
    check(`threshold-bob-closed-fold-collapsed-${mode}`, collapsed.found
      && /4 open · 4 closed/.test(collapsed.headText) && !/nested/.test(collapsed.headText)
      && collapsed.openRows.length === 4 && collapsed.storedTotal === 4 && collapsed.storedVisible <= 2
      && collapsed.expanded === false && collapsed.generatedPeek === false, collapsed);
    await client.evaluate(`(() => {
      const view = app.workspace.activeLeaf?.view;
      const roots = [view?.previewMode?.containerEl, view?.contentEl, view?.containerEl, view?.editor?.cm?.dom].filter(Boolean);
      const panels = Array.from(new Set(roots.flatMap((root) => Array.from(root.querySelectorAll?.('[data-cabinet-kind="projects"]') || []))));
      const panel = panels.find((node) => node.getAttribute("data-cabinet-source") === view?.file?.path && node.getClientRects().length > 0) || null;
      panel?.querySelector?.(".bob-projects-stored-closed-toggle")?.click?.();
      return true;
    })()`);
    const expanded = await settleEvaluate(client, bobClosedFoldSource,
      (value) => value?.found === true && value?.expanded === true && value?.storedVisible === 4, 8_000);
    check(`threshold-bob-closed-fold-expanded-${mode}`, expanded.found
      && expanded.openRows.length === 4 && expanded.storedVisible === 4 && expanded.expanded === true, expanded);
    await client.evaluate(`(() => {
      const view = app.workspace.activeLeaf?.view;
      const roots = [view?.previewMode?.containerEl, view?.contentEl, view?.containerEl, view?.editor?.cm?.dom].filter(Boolean);
      const panels = Array.from(new Set(roots.flatMap((root) => Array.from(root.querySelectorAll?.('[data-cabinet-kind="projects"]') || []))));
      const panel = panels.find((node) => node.getAttribute("data-cabinet-source") === view?.file?.path && node.getClientRects().length > 0) || null;
      panel?.querySelector?.(".bob-projects-stored-closed-toggle")?.click?.();
      return true;
    })()`);
    const recollapsed = await settleEvaluate(client, bobClosedFoldSource,
      (value) => value?.found === true && value?.expanded === false && value?.storedVisible <= 2, 8_000);
    check(`threshold-bob-closed-fold-recollapsed-${mode}`, recollapsed.found
      && recollapsed.storedVisible <= 2 && recollapsed.expanded === false, recollapsed);
  }
  const proseParent = lib.THRESHOLD_CASES.find((row) => row.key === "sase-blog-contents");
  await openAndSettleExpectedCard(client, proseParent, "live", "prose parent before two-pane check");
  const proseCountSource = `(() => {
    const view = app.workspace.activeLeaf?.view;
    const path = view?.file?.path || "";
    const views = Array.from(new Set([view, ...(app.workspace.getLeavesOfType?.("markdown") || []).map((leaf) => leaf?.view)]))
      .filter((candidate) => candidate?.file?.path === path);
    const panels = Array.from(new Set(views.flatMap((candidate) => {
      const roots = [candidate?.previewMode?.containerEl, candidate?.contentEl, candidate?.containerEl, candidate?.editor?.cm?.dom].filter(Boolean);
      return roots.flatMap((root) => Array.from(root.querySelectorAll?.('[data-cabinet-kind="prose"]') || []));
    }))).filter((node) => node.getAttribute("data-cabinet-source") === path && node.getClientRects().length > 0);
    const snapshots = panels.map((panel) => {
      const body = panel?.querySelector?.(".bob-cabinet-provider-content, .bob-cabinet-content") || panel;
      return { linkCount: body?.querySelectorAll?.("a.internal-link")?.length || 0,
        text: String(body?.textContent || "").replace(/\\s+/g, " ").trim().slice(0, 400) };
    });
    const primary = snapshots[0] || { linkCount: 0, text: "" };
    return { found: snapshots.length > 0, linkCount: primary.linkCount, text: primary.text, panels: snapshots };
  })()`;
  const proseBefore = await settleEvaluate(client, proseCountSource,
    (value) => value?.found === true && value?.linkCount >= 1, 8_000);
  check("threshold-prose-two-pane-same-parent-before", proseBefore.found && proseBefore.linkCount >= 1, proseBefore);
  const extraPath = "sase_blog_contents_extra.md";
  await client.evaluate(`(async () => {
    const file = ${JSON.stringify(proseParent.path)};
    const extra = ${JSON.stringify(extraPath)};
    if (app.vault.getAbstractFileByPath(extra)) return true;
    await app.vault.create(extra, ${JSON.stringify('---\ntype: "[[prose]]"\nparent: "[[sase_blog_contents]]"\n---\n\n# Extra\n\nExtra body.\n')});
    return true;
  })()`);
  const proseAfterAddLive = await settleEvaluate(client, proseCountSource,
    (value) => value?.found === true && value.panels?.length > 0
      && value.panels.every((panel) => panel.linkCount === proseBefore.linkCount + 1), 10_000);
  check("threshold-prose-two-pane-same-parent-live", proseAfterAddLive.found
    && proseAfterAddLive.panels?.length > 0
    && proseAfterAddLive.panels.every((panel) => panel.linkCount === proseBefore.linkCount + 1),
    { before: proseBefore, after: proseAfterAddLive });
  await openAndSettleExpectedCard(client, proseParent, "reading", "prose parent in reading after add");
  const proseAfterAddReading = await settleEvaluate(client, proseCountSource,
    (value) => value?.found === true && value.panels?.length > 0
      && value.panels.every((panel) => panel.linkCount === proseBefore.linkCount + 1), 10_000);
  check("threshold-prose-two-pane-same-parent-reading", proseAfterAddReading.found
    && proseAfterAddReading.panels?.length > 0
    && proseAfterAddReading.panels.every((panel) => panel.linkCount === proseBefore.linkCount + 1),
    { before: proseBefore, after: proseAfterAddReading });
  await client.evaluate(`(async () => {
    const extra = ${JSON.stringify(extraPath)};
    const file = app.vault.getAbstractFileByPath(extra);
    if (file) await app.vault.delete(file);
    return true;
  })()`);
  await openAndSettleExpectedCard(client, proseParent, "live", "prose parent after extra removal");
  const proseAfterRemove = await settleEvaluate(client, proseCountSource,
    (value) => value?.found === true && value.panels?.length > 0
      && value.panels.every((panel) => panel.linkCount === proseBefore.linkCount), 10_000);
  check("threshold-prose-two-pane-same-parent-remove", proseAfterRemove.found
    && proseAfterRemove.panels?.length > 0
    && proseAfterRemove.panels.every((panel) => panel.linkCount === proseBefore.linkCount),
    { before: proseBefore, after: proseAfterRemove });
  const grandchildPath = lib.THRESHOLD_PATHS.proseGrandchild;
  const grandchildBefore = await client.evaluate(`(async () => {
    const file = app.vault.getAbstractFileByPath(${JSON.stringify(grandchildPath)});
    return file ? await app.vault.read(file) : null;
  })()`);
  await client.evaluate(`(async () => {
    const file = app.vault.getAbstractFileByPath(${JSON.stringify(grandchildPath)});
    if (!file) return false;
    await app.vault.modify(file, ${JSON.stringify('---\ntype: "[[prose]]"\nparent: "[[sase_blog_contents]]"\ntitle: "Renamed title"\nsummary: "New dek"\n---\n\n# Renamed title\n\nNew dek body.\n')});
    return true;
  })()`);
  const proseAfterMeta = await settleEvaluate(client, proseCountSource,
    (value) => value?.found === true && value.panels?.length > 0
      && value.panels.every((panel) => /Renamed title/.test(panel.text || "") && /New dek/.test(panel.text || "")), 10_000);
  check("threshold-prose-child-metadata-refresh", proseAfterMeta.found
    && proseAfterMeta.panels?.length > 0
    && proseAfterMeta.panels.every((panel) => /Renamed title/.test(panel.text || "") && /New dek/.test(panel.text || "")), proseAfterMeta);
  await client.evaluate(`(async () => {
    const file = app.vault.getAbstractFileByPath(${JSON.stringify(grandchildPath)});
    if (!file) return false;
    await app.vault.modify(file, ${JSON.stringify(grandchildBefore)});
    return true;
  })()`);
  const proseAfterRestore = await settleEvaluate(client, proseCountSource,
    (value) => value?.found === true && value.panels?.length > 0
      && value.panels.every((panel) => !/Renamed title/.test(panel.text || "")), 10_000);
  check("threshold-prose-child-metadata-restore", proseAfterRestore.found
    && proseAfterRestore.panels?.length > 0
    && proseAfterRestore.panels.every((panel) => !/Renamed title/.test(panel.text || "")), proseAfterRestore);
  // Records and Tracks cabinets were removed; album record counts live as
  // native stored callouts below the inline card, not as cabinets.
  for (const [key, expectedCount] of [["movies", 12], ["eat", 106]]) {
    const probe = probes.get(key);
    const stored = (probe?.callouts || []).filter((row) => row.kind === "records");
    check(`threshold-${key}-records-count-and-closed`,
      !probe?.panels?.some((row) => row.kind === "records" || row.kind === "tracks")
      && stored.length === 1 && stored[0]?.rows === expectedCount,
      { panels: probe?.panels?.map((row) => row.kind), stored });
  }

  // On the child Prose note, `-` arms the numbered choice and `--` opens
  // Outline while Prose remains cabinet number two.
  const contents = lib.THRESHOLD_CASES.find((row) => row.key === "sase-blog-contents");
  await openAndProbe(client, contents.path, "live");
  await resetPanels(client);
  await sendKey(client, "-");
  let keyProbe = await settleProbe(client, (value) => value?.path === contents.path && value?.armed === true,
    "SASE Blog Contents arms the child-cabinet picker", 5_000);
  check("threshold-sase-blog-contents-minus-arms-pick", keyProbe.armed === true, keyProbe);
  await sendKey(client, "-");
  keyProbe = await settleProbe(client, (value) => value?.path === contents.path && value?.armed === false
    && value?.panels?.find((row) => row.kind === "outline")?.expanded === true,
  "SASE Blog Contents double dash opens Outline", 5_000);
  check("threshold-sase-blog-contents-double-dash-opens-outline",
    keyProbe.armed === false && keyProbe.panels.find((row) => row.kind === "outline")?.expanded === true
      && keyProbe.panels.find((row) => row.kind === "prose")?.expanded === false
      && /Outline needs Bob Prose\./.test(keyProbe.panels.find((row) => row.kind === "outline")?.text || ""),
    { panels: keyProbe.panels, armed: keyProbe.armed });

  // Add the sixth notebook only to the isolated love.md scratch note. The
  // open choice stays latched until the plugin reload clears session state.
  const lovePath = lib.THRESHOLD_PATHS.love;
  const loveFive = notes[lovePath];
  const fifth = "> - **[[love-notebook-05|Notebook 5]]** — Notebook fixture 5.";
  const sixth = "> - **[[love-notebook-06|Notebook 6]]** — Notebook fixture 6.";
  if (!loveFive.includes(fifth)) throw new Error("love.md fixture is missing its fifth notebook row");
  const loveSix = loveFive.replace(fifth, `${fifth}\n${sixth}`);
  await openAndProbe(client, lovePath, "live");
  const added = await client.evaluate(`(async () => {
    const file = app.vault.getAbstractFileByPath(${JSON.stringify(lovePath)});
    if (!file) return false;
    await app.vault.modify(file, ${JSON.stringify(loveSix)});
    return true;
  })()`);
  const latch = await settleProbe(client, (value) => value?.path === lovePath
    && value?.panels?.find((row) => row.kind === "notebooks")?.expanded === true
    && value?.panels?.find((row) => row.kind === "notebooks")?.linkCount === 6,
  "sixth notebook keeps the open cabinet latched", 10_000);
  check("threshold-latch-sixth-notebook-stays-open", added
    && latch.panels.find((row) => row.kind === "notebooks")?.expanded === true
    && latch.panels.find((row) => row.kind === "notebooks")?.linkCount === 6,
    { added, notebookPanel: latch.panels.find((row) => row.kind === "notebooks") });
  const changedFixtures = Object.keys(notes).filter((notePath) => {
    const expected = notePath === lovePath ? loveSix : notes[notePath];
    return fs.readFileSync(path.join(vault, notePath), "utf8") !== expected;
  });
  check("threshold-latch-only-changes-love-fixture", changedFixtures.length === 0,
    { changedFixtures, expectedChangedNote: lovePath });
  report.cabinetLatch = { notePath: lovePath, before: 5, after: 6, changedFixtures };

  await client.evaluate(`app.plugins.disablePlugin(${JSON.stringify(PLUGIN_ID)})`);
  await sleep(200);
  await client.evaluate(`app.plugins.enablePlugin(${JSON.stringify(PLUGIN_ID)})`);
  await sleep(900);
  await openAndProbe(client, lovePath, "live");
  const afterReload = await settleProbe(client, (value) => value?.path === lovePath
    && value?.panels?.find((row) => row.kind === "notebooks")?.summary === "6 notebooks",
  "six-notebook cabinet after plugin reload", 10_000);
  const reopenedPanel = afterReload.panels.find((row) => row.kind === "notebooks");
  check("threshold-latch-resets-closed-after-plugin-reload", reopenedPanel?.expanded === false
    && reopenedPanel?.summary === "6 notebooks", reopenedPanel || afterReload);
  report.cabinetLatch.afterReload = { expanded: reopenedPanel?.expanded, summary: reopenedPanel?.summary };

  const editSpec = lib.THRESHOLD_CASES.find((row) => row.key === "threshold-edit");
  await openAndProbe(client, editSpec.path, "live");
  let editProbe = await settleProbe(client, (value) => value?.path === editSpec.path
    && value?.panels?.find((row) => row.kind === "notebooks")?.summary === "6 notebooks",
  "six-notebook threshold-edit card before config edit", 10_000);
  const beforeEditPanel = editProbe.panels.find((row) => row.kind === "notebooks");
  check("threshold-config-edit-starts-closed-at-five", beforeEditPanel?.expanded === false
    && beforeEditPanel?.summary === "6 notebooks", beforeEditPanel || editProbe);
  const configAtSix = lib.CABINET_DEFAULTS_YAML.replace("notebooks: { open_up_to: 5 }", "notebooks: { open_up_to: 6 }")
    + "# acceptance config fingerprint change\n";
  fs.writeFileSync(configPath, configAtSix, "utf8");
  await openAndProbe(client, lib.PATHS.leaf, "live");
  await openAndProbe(client, editSpec.path, "live");
  editProbe = await settleProbe(client, (value) => value?.path === editSpec.path
    && value?.panels?.find((row) => row.kind === "notebooks")?.linkCount === 6,
  "untouched six-notebook card after config edit", 10_000);
  const afterEditPanel = editProbe.panels.find((row) => row.kind === "notebooks");
  check("threshold-config-edit-re-resolves-untouched-card", afterEditPanel?.expanded === true
    && afterEditPanel?.linkCount === 6, afterEditPanel || editProbe);
  report.cabinetDefaults.afterConfigEdit = { notebookThreshold: 6, notePath: editSpec.path, expanded: afterEditPanel?.expanded };
  return shared.markdownFilesHash(vault);
}

async function setMode(client, notePath, mode) {
  return openAndProbe(client, notePath, mode);
}

async function runReadingReloadLoop(client, check, report, rounds) {
  const count = Math.max(1, Number(rounds) || 20);
  const areaSpec = lib.SPECS.find((row) => row.path === lib.PATHS.area);
  let probe = await openAndSettleExpectedCard(client, areaSpec, "reading", "area Reading card before reload loop");
  const misses = [];
  for (let i = 1; i <= count; i += 1) {
    await client.evaluate(`app.plugins.disablePlugin(${JSON.stringify(PLUGIN_ID)})`);
    await sleep(200);
    await client.evaluate(`app.plugins.enablePlugin(${JSON.stringify(PLUGIN_ID)})`);
    await sleep(900);
    probe = await settleExpectedCard(client, areaSpec, "reading", `area Reading card after reload ${i}`);
    const ready = probe?.cardPresent && probe.cardKind === areaSpec.kind
      && JSON.stringify(probe.cabinetKinds || []) === JSON.stringify(areaSpec.cabinets);
    if (ready) continue;
    misses.push({
      round: i,
      probe,
      readingDiagnostics: await readingHostDiagnostics(client, lib.PATHS.area),
    });
  }
  report.reloadLoop = { rounds: count, misses: misses.length, details: misses };
  check("reading-reload-loop-zero-misses", misses.length === 0,
    misses.length === 0 ? { rounds: count, misses: 0 } : report.reloadLoop);
  return misses.length === 0;
}

async function run(args) {
  const executable = args.executable || process.env.OBSIDIAN_BIN || ELECTRON_FALLBACK;
  if (!process.env.DISPLAY) throw new Error("No DISPLAY; run real acceptance with xvfb-run");
  fs.accessSync(executable, fs.constants.X_OK);
  const scratchRun = scratchLifecycle.createScratch({ prefix: "bob-cabinets-e2e-" });
  const scratch = scratchRun.dir;
  const outDir = path.resolve(args.out || path.join(scratch, "screenshots"));
  const reportPath = path.resolve(args.report || path.join(outDir, "cabinets-e2e.json"));
  fs.mkdirSync(outDir, { recursive: true });
  const vault = path.join(scratch, "vault");
  const profile = path.join(scratch, "profile");
  fs.mkdirSync(vault, { recursive: true });
  fs.mkdirSync(profile, { recursive: true });
  const notes = installVault(vault, profile);
  const { shimDir, logPath } = writeBobFixture(profile);
  let protectedHashes = shared.markdownFilesHash(vault);
  const report = {
    startedAt: new Date().toISOString(),
    verdict: "NO-GO",
    mode: "gate-free",
    source: {
      head: require("node:child_process").spawnSync("git", ["-C", repoRoot, "rev-parse", "HEAD"], { encoding: "utf8" }).stdout.trim()
        || process.env.BOB_CABINETS_SOURCE_HEAD || null,
      dirtyPaths: require("node:child_process").spawnSync("git", ["-C", repoRoot, "status", "--porcelain"], { encoding: "utf8" }).stdout.trim().split("\n").filter(Boolean)
        .concat(process.env.BOB_CABINETS_DIRTY_PATHS ? process.env.BOB_CABINETS_DIRTY_PATHS.split(",").filter(Boolean) : []),
      files: sourceFiles(),
    },
    scratch: { root: scratch, vault: fs.realpathSync(vault), profile, fixturePaths: Object.keys(notes).sort() },
    checks: [], screenshots: [], consoleExceptions: [], consoleErrors: [], bobSpawns: [],
  };
  let child = null;
  let childStdout = "";
  let childStderr = "";
  let client = null;
  let successful = false;
  const check = (name, ok, detail = null) => {
    report.checks.push({ name, status: ok ? "pass" : "fail", mandatory: true, detail });
    return ok;
  };
  try {
    const port = await shared.freePort();
    child = spawn(executable, [
      "--no-sandbox", `--user-data-dir=${profile}`, `--remote-debugging-port=${port}`,
      "--remote-allow-origins=http://127.0.0.1/*", fs.realpathSync(vault),
    ], {
      cwd: os.tmpdir(),
      env: obsidianChildEnvironment(profile, shimDir),
      stdio: ["ignore", "pipe", "pipe"],
    });
    child.stdout.on("data", (chunk) => {
      if (childStdout.length < 12_000) childStdout += String(chunk).slice(0, 12_000 - childStdout.length);
    });
    child.stderr.on("data", (chunk) => {
      if (childStderr.length < 12_000) childStderr += String(chunk).slice(0, 12_000 - childStderr.length);
    });
    child.on("error", (error) => {
      if (childStderr.length < 12_000) childStderr += String(error.stack || error).slice(0, 12_000 - childStderr.length);
    });
    report.obsidianProcess = { pid: child.pid, executable, profile };
    let target;
    try {
      target = await shared.selectTarget(port, fs.realpathSync(vault), () => child && child.exitCode == null);
    } catch (error) {
      const profileLog = path.join(profile, "obsidian.log");
      report.obsidianProcess.exitCode = child.exitCode;
      report.obsidianProcess.signalCode = child.signalCode;
      report.obsidianProcess.stdout = childStdout || null;
      report.obsidianProcess.stderr = childStderr || null;
      report.obsidianProcess.startupLog = fs.existsSync(profileLog)
        ? fs.readFileSync(profileLog, "utf8").slice(-12_000)
        : null;
      throw new Error(`${error.message}; Obsidian startup diagnostics: ${JSON.stringify(report.obsidianProcess)}`);
    }
    client = target.client;
    await client.call("Runtime.enable");
    await client.call("Page.enable");
    client.on("Runtime.exceptionThrown", (row) => report.consoleExceptions.push(row.exceptionDetails?.text || "runtime exception"));
    client.on("Runtime.consoleAPICalled", (row) => {
      if (row.type !== "error") return;
      const text = (row.args || []).map((arg) => arg.value ?? arg.description ?? "").filter(Boolean).join(" ");
      report.consoleErrors.push({
        text: text || "console.error",
        url: row.stackTrace?.callFrames?.[0]?.url || null,
        lineNumber: row.stackTrace?.callFrames?.[0]?.lineNumber ?? null,
      });
    });
    await shared.trustCommunityPlugins(client);
    await sleep(1_000);
    const pluginLoaded = await client.evaluate(`Boolean(app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}])`);
    check("plugins-loaded", pluginLoaded, { enabled: PLUGIN_IDS });

    if (args.reloadLoop) {
      await runReadingReloadLoop(client, check, report, args.reloadLoop);
    } else {

    // Render every hosted note in both real surfaces, checking species, stack order, and defaults.
    const renderRows = [];
    for (const spec of lib.SPECS) {
      for (const mode of ["live", "reading"]) {
        const probe = await openAndSettleExpectedCard(client, spec, mode);
        const row = { fixture: spec.key, path: spec.path, mode, actualKind: probe.cardKind,
          expectedKind: spec.kind, cabinets: probe.cabinetKinds, expectedCabinets: spec.cabinets,
          propertiesLast: probe.propertiesLast, foldControls: probe.foldControls };
        if (spec.key === "empty-album" && mode === "reading") {
          row.albumDiagnostics = await client.evaluate(`(() => {
            const plugin = app.plugins?.plugins?.["bob-ledger-tools"];
            const path = ${JSON.stringify(spec.path)};
            const file = app.vault?.getAbstractFileByPath?.(path) || null;
            const cache = file ? app.metadataCache?.getFileCache?.(file) : null;
            const state = plugin?.albumHeaderState?.() || null;
            const cachedSource = plugin?.albumHeaderSourceCache?.get?.(path) || null;
            const metadataCard = plugin?.albumHeaderCardModelFor?.(path, state) || null;
            const sourceCard = cachedSource ? plugin?.albumHeaderCardModelFor?.(path, state, cachedSource) || null : null;
            const reportEntry = Array.isArray(state?.report?.albums)
              ? state.report.albums.find((entry) => entry.path === path || entry.stem === "empty") || null : null;
            return {
              file: Boolean(file),
              frontmatterType: cache?.frontmatter?.type ?? null,
              cachedSource: Boolean(cachedSource),
              sourceHasAlbumType: typeof cachedSource === "string" && /type:\\s*['\"]?\\[\\[album\\]\\]/i.test(cachedSource),
              metadataCard: metadataCard ? { title: metadataCard.title, body: Boolean(metadataCard.body) } : null,
              sourceCard: sourceCard ? { title: sourceCard.title, body: Boolean(sourceCard.body) } : null,
              reportEntry: reportEntry ? { path: reportEntry.path, stem: reportEntry.stem, records: reportEntry.records } : null,
              pluginActive: plugin?.albumHeaderActive === true,
              readingWidgets: Array.from(plugin?.albumHeaderReading || []).map((item) => ({ path: item.path, hasSurface: Boolean(item.surface) })),
            };
          })()`);
        }
        const rendered = probe.cardPresent && probe.cardKind === spec.kind
          && JSON.stringify(probe.cabinetKinds) === JSON.stringify(spec.cabinets)
          && (spec.cabinets.length === 0 || probe.propertiesLast);
        if (!rendered && mode === "reading") row.readingDiagnostics = await readingHostDiagnostics(client, spec.path);
        renderRows.push(row);
        check(`render-${spec.key}-${mode}`, rendered, row);
      }
    }
    report.renderMatrix = renderRows;
    const bookSpec = lib.SPECS.find((row) => row.key === "book");
    const syntheticDetailCount = (notePath) => readLog(logPath).filter((entry) =>
      JSON.stringify(entry.args) === JSON.stringify(["ref", "show", notePath, "-f", "json"])).length;
    const primaryDetailCountBefore = syntheticDetailCount(lib.PATHS.bookRef);
    let primaryBookState = null;
    for (const mode of ["reading", "live"]) {
      const card = await openAndSettleExpectedCard(client, bookSpec, mode, `synthetic book ${mode} mounted`);
      const chapterPanel = card.panels.find((row) => row.kind === "chapters");
      if (chapterPanel?.expanded !== true) await clickCabinetToggle(client, "chapters");
      // Reading can lose the first toggle to a late detail refresh; re-assert open before sampling rows.
      {
        const expandedProbe = await settleProbe(client, (value) => value?.path === lib.PATHS.bookRef
          && value?.panels?.find((row) => row.kind === "chapters")?.expanded === true,
        `synthetic book ${mode} chapters expanded`, 5_000);
        if (expandedProbe?.panels?.find((row) => row.kind === "chapters")?.expanded !== true) {
          await clickCabinetToggle(client, "chapters");
        }
      }
      primaryBookState = await settleEvaluate(client, `(() => {
        const path = ${JSON.stringify(lib.PATHS.bookRef)};
        const plugin = app.plugins?.plugins?.[${JSON.stringify(PLUGIN_ID)}];
        const sized = (node) => {
          try {
            if (!node?.getBoundingClientRect) return false;
            const rect = node.getBoundingClientRect();
            const style = getComputedStyle(node);
            return rect.width > 0 && rect.height > 0 && style.display !== "none" && style.visibility !== "hidden";
          } catch (_) { return false; }
        };
        const panels = Array.from(document.querySelectorAll?.('.bob-property-card-cabinets [data-cabinet-kind="chapters"]') || []);
        const infos = panels.map((panel) => {
          const body = panel?.querySelector?.(".bob-chapters-body");
          const rows = Array.from(body?.querySelectorAll?.(".bob-chapters-row") || []).map((row) => ({
            id: row.getAttribute("data-block-id"), state: row.getAttribute("data-state"),
            current: row.getAttribute("data-current") === "true",
            label: String(row.querySelector(".bob-chapters-link")?.textContent || "").trim(),
            status: String(row.querySelector(".bob-chapters-state")?.textContent || "").trim(),
            glyph: row.querySelector("[role=img]")?.getAttribute("aria-label") || null,
          }));
          const spine = body?.querySelector?.(".bob-chapters-spine");
          const segments = Array.from(spine?.querySelectorAll?.(".bob-chapters-spine-segment") || []).map((node) => ({
            state: node.getAttribute("data-state"), current: node.getAttribute("data-current") === "true",
            flex: node.getAttribute("style"), width: node.getBoundingClientRect().width,
          }));
          return { panel, expanded: panel?.querySelector?.(".bob-cabinet-toggle")?.getAttribute("aria-expanded") === "true",
            visible: sized(panel), rows, segments,
            spineLabel: spine?.getAttribute("aria-label") || "",
            panelSummary: String(panel?.querySelector?.(".bob-cabinet-summary")?.textContent || "").trim() };
        });
        const best = infos.slice().sort((a, b) => b.rows.length - a.rows.length)[0] || null;
        return { status: plugin?.apiRefLibraryDetailCached?.(path)?.status || null,
          stale: plugin?.apiRefLibraryDetailCached?.(path)?.stale === true,
          panel: infos.length > 0, expanded: best?.expanded === true,
          rows: best?.rows || [], segments: best?.segments || [],
          spineLabel: best?.spineLabel || "",
          panelSummary: best?.panelSummary || "",
          panelCount: infos.length,
          panelStates: infos.map((info) => ({ expanded: info.expanded, visible: info.visible, rows: info.rows.length, segments: info.segments.length })),
        };
      })()`, (value) => value?.status === "ready" && value?.rows?.length === 4 && value?.segments?.length === 4, 20_000);
      check(`book-${mode}-real-card-assembly`, card.cardPresent && card.cardKind === "ref"
        && JSON.stringify(card.cabinetKinds) === JSON.stringify(["chapters", "properties"])
        && primaryBookState?.panel && primaryBookState?.expanded && !primaryBookState.stale,
      { card: { path: card.path, kind: card.cardKind, cabinets: card.cabinetKinds }, book: primaryBookState });
    }
    const primaryAfter = syntheticDetailCount(lib.PATHS.bookRef);
    const primaryRows = primaryBookState?.rows || [];
    const primaryFlex = primaryBookState?.segments?.map((segment) => segment.flex) || [];
    const flexValues = primaryFlex.map((value) => parseFloat(String(value || "").replace(/^flex:\s*/, ""))).filter((n) => Number.isFinite(n));
    const flexTotal = flexValues.reduce((sum, n) => sum + n, 0);
    const flexMax = flexValues.length ? Math.max(...flexValues) : NaN;
    const flexMin = flexValues.length ? Math.min(...flexValues) : NaN;
    const flexCurrentIsMax = primaryBookState?.segments?.length === 4
      && primaryBookState.segments[1]?.flex === primaryFlex[1]
      && flexValues[1] === flexMax;
    check("book-chapter-assembly-and-lifecycle", primaryDetailCountBefore <= 1 && primaryAfter === 1
      && primaryAfter >= primaryDetailCountBefore
      && primaryRows.map((row) => row.id).join(",") === "ch-01,ch-02,ch-03,ch-04"
      && primaryRows.map((row) => row.state).join(",") === "done,next,blocked,cancelled"
      && primaryRows.map((row) => row.status).join(",") === "Done,Next,Blocked,Skipped"
      && primaryRows[1]?.current === true && primaryRows[3]?.current === false
      && flexValues.length === 4 && flexCurrentIsMax && flexMin < 1 && flexMax > 90
      && flexTotal > 99 && flexTotal < 101
      && primaryBookState?.spineLabel?.includes("proportional"),
    { detailCallsBefore: primaryDetailCountBefore, detailCallsAfter: primaryAfter, rows: primaryRows,
      segments: primaryBookState?.segments, spineLabel: primaryBookState?.spineLabel });
    const beforeRepeatedPaint = syntheticDetailCount(lib.PATHS.bookRef);
    await clickCabinetToggle(client, "chapters");
    await clickCabinetToggle(client, "chapters");
    await openAndProbe(client, lib.PATHS.ref, "live");
    await openAndSettleExpectedCard(client, bookSpec, "live", "synthetic book remounted after another ref");
    check("book-repeat-paint-does-not-spawn", syntheticDetailCount(lib.PATHS.bookRef) === beforeRepeatedPaint,
      { before: beforeRepeatedPaint, after: syntheticDetailCount(lib.PATHS.bookRef) });

    const unknownSpec = lib.SPECS.find((row) => row.key === "book-unknown");
    let unknownState = await openAndSettleExpectedCard(client, unknownSpec, "reading", "unknown-length book mounted");
    if (unknownState.panels.find((row) => row.kind === "chapters")?.expanded !== true) await clickCabinetToggle(client, "chapters");
    const unknownGeometry = await settleEvaluate(client, `(() => {
      const view = app.workspace.activeLeaf?.view; const root = view?.contentEl || view?.containerEl;
      const body = root?.querySelector?.('.bob-property-card-cabinets [data-cabinet-kind="chapters"] .bob-chapters-body');
      const spine = body?.querySelector?.(".bob-chapters-spine");
      return { lengths: spine?.getAttribute("data-lengths") || null,
        flex: Array.from(spine?.querySelectorAll?.(".bob-chapters-spine-segment") || []).map((node) => node.getAttribute("style")),
        unknownGlyph: Boolean(body?.querySelector?.(".bob-chapter-state-unknown")),
        labels: Array.from(body?.querySelectorAll?.(".bob-chapters-state") || []).map((node) => String(node.textContent || "").trim()),
      };
    })()`, (value) => value?.flex?.length === 2, 15_000);
    check("book-unknown-lengths-use-equal-spine", unknownState.cardKind === "ref"
      && unknownGeometry?.lengths === "unavailable"
      && unknownGeometry?.flex?.every((value) => /flex:\s*50\s+1\s+0/.test(value || ""))
      && unknownGeometry?.unknownGlyph === true && unknownGeometry?.labels?.join(",") === "Ready,Mystery",
    { card: unknownState.cardKind, geometry: unknownGeometry });

    const zeroSpec = lib.SPECS.find((row) => row.key === "book-zero");
    let zeroState = await openAndSettleExpectedCard(client, zeroSpec, "live", "zero chapter book mounted");
    if (zeroState.panels.find((row) => row.kind === "chapters")?.expanded !== true) await clickCabinetToggle(client, "chapters");
    const zeroDetail = await settleEvaluate(client, `(() => {
      const path = ${JSON.stringify(lib.PATHS.zeroBookRef)};
      const plugin = app.plugins?.plugins?.[${JSON.stringify(PLUGIN_ID)}];
      const view = app.workspace.activeLeaf?.view; const root = view?.contentEl || view?.containerEl;
      const panel = root?.querySelector?.('.bob-property-card-cabinets [data-cabinet-kind="chapters"]');
      return { status: plugin?.apiRefLibraryDetailCached?.(path)?.status || null,
        summary: String(panel?.querySelector?.(".bob-cabinet-summary")?.textContent || "").trim(),
        body: String(panel?.querySelector?.(".bob-chapters-body")?.textContent || "").replace(/\\s+/g, " ").trim(),
        spine: Boolean(panel?.querySelector?.(".bob-chapters-spine")),
      };
    })()`, (value) => value?.status === "ready", 15_000);
    check("book-zero-chapters-omitted-detail-rows", zeroState.cardKind === "ref"
      && zeroDetail?.summary === "No chapters" && zeroDetail?.spine === false
      && /No confident chapter source yet/.test(zeroDetail?.body || ""),
    { card: zeroState.cardKind, detail: zeroDetail,
      detailCalls: syntheticDetailCount(lib.PATHS.zeroBookRef) });
    check("book-detail-zero-paint-spawns", syntheticDetailCount(lib.PATHS.zeroBookRef) === 1,
      { detailCalls: syntheticDetailCount(lib.PATHS.zeroBookRef) });
    report.bookAcceptance = {
      primary: primaryBookState,
      unknown: unknownGeometry,
      zero: zeroDetail,
      detailSpawns: readLog(logPath).filter((entry) => entry.fixture?.startsWith("ref-show:")).map((entry) => entry.args),
    };
    const areaTitleProbe = await openAndProbe(client, lib.PATHS.area, "live");
    for (const kind of ["areas", "projects"]) {
      if (areaTitleProbe.panels.find((row) => row.kind === kind)?.expanded === false) await clickCabinetToggle(client, kind);
    }
    const areasTitleRows = await client.evaluate(`(() => {
      const stack = document.querySelector('.bob-property-card-cabinets');
      const rows = ["areas", "projects"].map((kind) => {
        const panel = stack?.querySelector('[data-cabinet-kind="' + kind + '"]');
        const duplicate = panel?.querySelector(kind === "areas" ? ".bob-areas-header" : ".bob-projects-header");
        return { kind, cabinetHeader: Boolean(panel?.querySelector(".bob-cabinet-head")), duplicatePresent: Boolean(duplicate), duplicateVisible: Boolean(duplicate && getComputedStyle(duplicate).display !== "none") };
      });
      return rows;
    })()`);
    check("areas-cabinet-single-title-row", areasTitleRows.length === 2 && areasTitleRows.every((row) => row.cabinetHeader && !row.duplicateVisible), areasTitleRows);
    const untyped = await openAndProbe(client, lib.PATHS.untyped, "reading");
    check("untyped-area-fails-open", !untyped.cardPresent && !untyped.stackPresent, untyped);
    let rootCard = await openAndProbe(client, lib.PATHS.root, "live");
    // The Branches cabinet needs the nav-groups tree warm; settle for it before judging the root.
    rootCard = await settleProbe(client, (value) => value?.path === lib.PATHS.root
      && value?.cardKind === "root" && (value?.cabinetKinds || []).includes("branches"),
    "root branches cabinet settled", 15_000);
    const rootText = String(rootCard.branchesText || rootCard.cardText || "") + " " + String(rootCard.panels?.find((row) => row.kind === "branches")?.text || "")
      + " " + String(rootCard.panels?.find((row) => row.kind === "branches")?.summary || "");
    const branches = rootCard.panels?.find((row) => row.kind === "branches");
    check("root-card-branches", rootCard.cardKind === "root" && rootCard.cabinetKinds.includes("branches")
      && /type/i.test(rootText) && /legacy_org/i.test(rootText) && /stray/i.test(rootText)
      && /no summary/i.test(String(branches?.attention || rootText)) && rootCard.propertiesLast,
      { cardKind: rootCard.cardKind, cabinetKinds: rootCard.cabinetKinds, branches, propertiesLast: rootCard.propertiesLast, rootText: rootText.slice(0, 800) });
    await sendKey(client, "-");
    await sleep(120);
    await sendKey(client, "1");
    await sleep(200);
    const rooted = await openAndProbe(client, lib.PATHS.root, "live");
    check("root-card-branch-keys", rooted.cardKind === "root" && rooted.cabinetKinds.includes("branches"), rooted.cabinetKinds);

    // Defaults and provider summaries on the representative high-content cards.
    let probe = await openAndProbe(client, lib.PATHS.album, "live");
    const schemaPanel = probe.panels.find((row) => row.kind === "schema");
    check("album-schema-open-without-records-or-tracks", schemaPanel?.expanded === true
      && !probe.panels.some((row) => row.kind === "records" || row.kind === "tracks"),
    { panels: probe.panels.map((row) => ({ kind: row.kind, expanded: row.expanded })) });
    probe = await openAndProbe(client, lib.PATHS.bank, "live");
    check("bank-setup-default-closed", probe.panels.find((row) => row.kind === "setup")?.expanded === false, probe.panels);
    probe = await openAndProbe(client, lib.PATHS.prose, "live");
    check("outline-default-closed", probe.panels.find((row) => row.kind === "outline")?.expanded === false, probe.panels);
    probe = await openAndProbe(client, lib.PATHS.area, "live");
    const areaPanels = probe.panels.filter((row) => row.kind !== "properties");
    check("area-summaries-visible", areaPanels.length === 5 && areaPanels.every((row) => row.summary || row.attention), areaPanels);
    probe = await openAndProbe(client, lib.PATHS.project, "live");
    const projectPanel = probe.panels.find((row) => row.kind === "projects");
    check("project-61-row-summary-and-attention", Boolean(projectPanel && (projectPanel.summary || projectPanel.attention)), projectPanel);

    // The render matrix deliberately opens closed cabinets to prove their
    // lazy bodies paint. Reset session choices so the named threshold notes
    // exercise their first-paint defaults, especially sase.md Projects.
    await client.evaluate(`app.plugins.disablePlugin(${JSON.stringify(PLUGIN_ID)})`);
    await sleep(250);
    await client.evaluate(`app.plugins.enablePlugin(${JSON.stringify(PLUGIN_ID)})`);
    await sleep(900);
    protectedHashes = await runCabinetThresholdAcceptance({
      client, outDir, report, check, notes, vault, profileDir: profile,
    });
    report.cabinetStackSeparation = await runCabinetStackSeparation(client, check);
    report.cabinetFrontClick = await runCabinetFrontClickToggles(client, check);

    // Perf: the 61-row Projects host with its Projects cabinet open. The cabinet-vs-inline 2x
    // budget needed the closed gate, so it retired at switch-on; acceptance's
    // retained GO evidence (bob-cli-qq.8) holds it. Each cabinet body must
    // still paint every row, and the medians stay in the report.
    await openAndSettleExpectedCard(client, lib.SPECS.find((row) => row.path === lib.PATHS.project), "reading", "perf project warm-up");
    probe = await refreshProbe(client);
    if (probe.panels.find((row) => row.kind === "projects")?.expanded === false) await clickCabinetToggle(client, "projects");
    const perfCabinet = {
      project: await measureCatalogRounds(client, lib.PATHS.project, "projects", 61),
    };
    report.perf = { cabinet: perfCabinet,
      budget: "inline comparison retired at switch-on (needed the closed gate); see bob-cli-qq.8 GO evidence" };
    check("cabinet-paint-61-row-projects-host-completes", perfCabinet.project.complete, perfCabinet.project);

    // A plugin reload brings the area Reading card back (the reading-miss fix).
    await client.evaluate(`app.plugins.disablePlugin(${JSON.stringify(PLUGIN_ID)})`);
    await client.evaluate(`app.plugins.enablePlugin(${JSON.stringify(PLUGIN_ID)})`);
    await sleep(900);
    const areaSpec = lib.SPECS.find((row) => row.path === lib.PATHS.area);
    probe = await openAndSettleExpectedCard(client, areaSpec, "reading", "reopened area Reading card after plugin reload");
    const parityReady = probe?.cardPresent && probe.cardKind === areaSpec.kind
      && JSON.stringify(probe.cabinetKinds || []) === JSON.stringify(areaSpec.cabinets);
    check("area-reading-ready-after-plugin-reload", parityReady,
      parityReady ? probe : { ...probe, readingDiagnostics: await readingHostDiagnostics(client, lib.PATHS.area) });
    // The remounted card keeps the stored catalogs absorbed in Reading with no
    // click or reopen: a superseded mount must not strip its successor's tags.
    const absorbedInReading = (value) => {
      const managed = (value?.callouts || []).filter((row) => ["areas", "projects", "notebooks", "albums"].includes(row.kind));
      return value?.path === lib.PATHS.area && value?.mode === "reading"
        && managed.length >= 4 && managed.every((row) => row.absorbed && !row.visible);
    };
    const reloadAbsorption = await settleProbe(client, absorbedInReading, "area Reading absorption after plugin reload", 5_000);
    check("area-reading-absorbed-after-plugin-reload", absorbedInReading(reloadAbsorption),
      { callouts: (reloadAbsorption?.callouts || []).map(({ kind, visible, absorbed }) => ({ kind, visible, absorbed })) });

    // Content parity: every cabinet body shows exactly the rows of the stored
    // region in the note's own bytes (read from disk, parsed independently of
    // the plugin), with each row's label and description.
    const areaSource = fs.readFileSync(path.join(vault, lib.PATHS.area), "utf8");
    const contentParity = [];
    for (const kind of ["areas", "projects", "notebooks", "albums"]) {
      const stored = lib.storedCatalogRows(areaSource, kind);
      const parityRow = (extra) => ({ kind, storedRows: stored.length, stored, cabinetRows: null,
        cabinetText: null, drawerExpanded: false, missing: stored, ...extra });
      const panel = probe.panels.find((row) => row.kind === kind);
      if (!panel) {
        contentParity.push(parityRow({ runnerIssue: "cabinet panel absent from settled Reading view" }));
        continue;
      }
      if (!panel.expanded) {
        const clicked = await clickCabinetToggle(client, kind);
        if (!clicked.found) {
          contentParity.push(parityRow({ runnerIssue: "Could not find a mounted cabinet toggle in the active Markdown view" }));
          continue;
        }
      }
      let opened = await settleProbe(client, (value) =>
        value?.panels?.find((row) => row.kind === kind)?.expanded === true,
      `opened ${kind} cabinet for parity`, 5_000);
      if (opened.panels.find((row) => row.kind === kind)?.expanded !== true) {
        const retry = await clickCabinetToggle(client, kind);
        if (retry.found) {
          opened = await settleProbe(client, (value) =>
            value?.panels?.find((row) => row.kind === kind)?.expanded === true,
          `opened ${kind} cabinet after re-reading its mounted control`, 5_000);
        }
      }
      if (opened.panels.find((row) => row.kind === kind)?.expanded !== true) {
        contentParity.push(parityRow({ runnerIssue: "Cabinet toggle did not settle open before parity sampling" }));
        continue;
      }
      const mounted = await settleProbe(client, (value) => {
        const candidate = value?.panels?.find((row) => row.kind === kind);
        return candidate?.expanded === true
          && (candidate?.linkCount > 0 || candidate?.text || Boolean(candidate?.error));
      }, `rendered ${kind} cabinet body`, 8_000);
      const bodyPanel = mounted.panels.find((row) => row.kind === kind);
      const cabinetText = String(bodyPanel?.text || "").replace(/\s+/g, " ").trim();
      contentParity.push(parityRow({
        cabinetRows: bodyPanel?.linkCount ?? null,
        cabinetText: cabinetText || null,
        bodyClass: bodyPanel?.bodyClass || "",
        drawerExpanded: bodyPanel?.expanded === true,
        missing: stored.filter((row) => !cabinetText.includes(row.label) || (row.text && !cabinetText.includes(row.text))),
      }));
    }
    check("area-content-parity-stored-regions", contentParity.length === 4
      && contentParity.every((row) => row.storedRows > 0 && row.drawerExpanded
        && row.storedRows === row.cabinetRows && row.missing.length === 0), contentParity);
    report.contentParity = contentParity;

    // Full key ownership matrix: zero, one, and multiple extras; digits, --, cancel, modifiers, and lifecycle.
    const keyChecks = [];
    const keyCheck = (name, ok, detail = null) => keyChecks.push({ name, status: ok ? "pass" : "fail", detail });
    await openAndProbe(client, lib.PATHS.leaf, "live");
    const leafBefore = await refreshProbe(client);
    await sendKey(client, "-");
    await sendKey(client, "-");
    probe = await refreshProbe(client);
    keyCheck("zero-extra-minus-details-fallback", probe.cardKind === "project"
      && probe.detailsExpanded !== leafBefore.detailsExpanded, { before: leafBefore, after: probe });
    const compactDetailsKinds = new Set(["project", "notebook", "record", "ref"]);
    for (const spec of lib.SPECS.filter((row) => row.key !== "leaf"
      && row.cabinets.length === 1 && compactDetailsKinds.has(row.kind))) {
      await openAndProbe(client, spec.path, "live");
      const before = await refreshProbe(client);
      await sendKey(client, "-");
      await sendKey(client, "-");
      const after = await refreshProbe(client);
      keyCheck(`zero-extra-fallback-${spec.key}`, before.cardKind === spec.kind
        && after.detailsExpanded !== before.detailsExpanded, { before, after });
    }
    await openAndProbe(client, lib.PATHS.singleArea, "live");
    await resetPanels(client);
    await sendKey(client, "-"); await sendKey(client, "1");
    probe = await settleProbe(client, (value) => value?.panels?.find((row) => row.kind === "projects")?.expanded === true
      && !value.armed, "single-area project toggled by minus", 5_000);
    keyCheck("one-extra-area-digit-one-toggle", probe.panels.find((row) => row.kind === "projects")?.expanded === true && !probe.armed, probe);
    await openAndProbe(client, lib.PATHS.bank, "live");
    await resetPanels(client);
    await sendKey(client, "-"); await sendKey(client, "-");
    probe = await settleProbe(client, (value) => value?.panels?.find((row) => row.kind === "setup")?.expanded === true,
      "bank setup toggled by --", 5_000);
    keyCheck("one-extra-step-opens-setup", probe.panels.find((row) => row.kind === "setup")?.expanded === true, probe.panels);
    await openAndProbe(client, lib.PATHS.area, "live");
    await resetPanels(client);
    await sendKey(client, "-");
    probe = await settleProbe(client, (value) => value?.armed === true,
      "area cabinet picker armed", 5_000);
    keyCheck("multi-extra-minus-arms", probe.armed && probe.badges.includes("1") && probe.badges.includes("5"), probe);
    await sleep(175);
    probe = await refreshProbe(client);
    keyCheck("pick-overlay-after-150ms", probe.armed && Boolean(probe.footerText), probe.footerText);
    keyCheck("pick-overlay-whole-in-window", probe.armed && footerOverlayWhole(probe.footerOverlay), probe.footerOverlay);
    const areaOrder = ["areas", "projects", "notebooks", "albums", "prose"];
    const numbered = areaOrder.slice().reverse();
    for (let digit = 1; digit <= 5; digit += 1) {
      if (probe.armed) {
        await sendKey(client, "Escape");
        probe = await settleProbe(client, (value) => value?.armed === false,
          `disarmed picker before digit ${digit}`, 5_000);
      }
      probe = await resetPanels(client);
      const closedBefore = (probe.panels || []).every((panel) => !panel.expanded);
      if (!closedBefore) throw new Error(`Could not reset cabinets before digit ${digit}: ${JSON.stringify(probe.panels)}`);
      await sendKey(client, "-");
      probe = await settleProbe(client, (value) => value?.armed === true,
        `armed cabinet picker before digit ${digit}`, 5_000);
      const armedBefore = probe.armed === true;
      await sendKey(client, String(digit));
      probe = await settleProbe(client, (value) => !value?.armed
        && value?.panels?.find((row) => row.kind === numbered[digit - 1])?.expanded === true,
      `cabinet ${numbered[digit - 1]} opened by digit ${digit}`, 5_000);
      keyCheck(`digit-${digit}-toggles-${numbered[digit - 1]}-and-disarms`, !probe.armed
        && probe.panels.find((row) => row.kind === numbered[digit - 1])?.expanded === true,
      { closedBefore, armedBefore, panels: probe.panels });
    }
    if (!probe.armed) await sendKey(client, "-");
    await sendKey(client, "0");
    probe = await settleProbe(client, (value) => !value?.armed && value?.propertyExpanded === true,
      "digit zero toggles Properties", 5_000);
    keyCheck("digit-zero-toggles-properties-and-disarms", !probe.armed && probe.propertyExpanded === true, probe);
    await resetPanels(client);
    // The previous accepted keys included Vim pass-through input. Put the
    // editor back in Normal mode before checking that an invalid digit leaves
    // a newly armed cabinet picker active.
    await sendKey(client, "Escape");
    await sendKey(client, "-");
    probe = await settleProbe(client, (value) => value?.armed === true,
      "picker armed before out-of-range digit", 5_000);
    const armedBeforeNine = probe.armed === true;
    await sendKey(client, "9");
    probe = await refreshProbe(client);
    keyCheck("out-of-range-9-stays-armed", armedBeforeNine && probe.armed, { armedBeforeNine, probe });
    await sendKey(client, "Escape");
    probe = await refreshProbe(client);
    await resetPanels(client);
    for (let index = 0; index < 5; index += 1) {
      await sendKey(client, "-"); await sendKey(client, "-");
    }
    probe = await settleProbe(client, (value) => value?.panels?.filter((row) => ["areas", "projects", "notebooks", "albums", "prose"].includes(row.kind)).every((row) => row.expanded),
      "resolver opens every rung bottom-up", 5_000);
    keyCheck("double-dash-opens-all-rungs", ["areas", "projects", "notebooks", "albums", "prose"].every((kind) => probe.panels.find((row) => row.kind === kind)?.expanded === true), probe);
    await sendKey(client, "-"); await sendKey(client, "-");
    probe = await refreshProbe(client);
    keyCheck("double-dash-closes-highest-open-rung", !probe.armed
      && probe.panels.find((row) => row.kind === "areas")?.expanded === false
      && ["projects", "notebooks", "albums", "prose"].every((kind) => probe.panels.find((row) => row.kind === kind)?.expanded === true), probe);
    await sendKey(client, "-"); await sendKey(client, "-");
    probe = await refreshProbe(client);
    keyCheck("double-dash-closes-next-open-rung", !probe.armed
      && probe.panels.find((row) => row.kind === "projects")?.expanded === false, probe);
    for (let index = 0; index < 3; index += 1) {
      await sendKey(client, "-"); await sendKey(client, "-");
    }
    await sendKey(client, "-"); await sendKey(client, "-");
    probe = await refreshProbe(client);
    keyCheck("double-dash-reopens-rung-one-after-close", !probe.armed
      && probe.panels.find((row) => row.kind === "prose")?.expanded === true, probe);

    await resetPanels(client);
    await sendKey(client, "_");
    probe = await refreshProbe(client);
    keyCheck("underscore-passes-through-to-vim", probe.propertyExpanded === false && !probe.armed, probe);
    await sendKey(client, "-"); await sendKey(client, "0");
    probe = await settleProbe(client, (value) => value?.propertyExpanded === true,
      "-0 opens Properties", 5_000);
    keyCheck("minus-zero-opens-properties", probe.propertyExpanded === true, probe);
    await sendKey(client, "-"); await sendKey(client, "-");
    probe = await refreshProbe(client);
    keyCheck("open-properties-interrupts-the-ladder", probe.propertyExpanded === false
      && probe.panels.find((row) => row.kind === "prose")?.expanded === false, probe);
    await sendKey(client, "-"); await sendKey(client, "-");
    probe = await refreshProbe(client);
    keyCheck("double-dash-starts-ladder-after-properties-close", !probe.armed
      && probe.panels.find((row) => row.kind === "prose")?.expanded === true, probe);

    await resetPanels(client);
    for (const key of ["--", "-0"]) {
      await sendKey(client, "-");
      if (key.length === 2) await sendKey(client, key[1]);
      if (key === "--") {
        probe = await settleProbe(client, (value) => !value?.armed
          && value?.panels?.find((row) => row.kind === "prose")?.expanded === true,
        "double dash opened the first cabinet", 5_000);
      } else {
        probe = await settleProbe(client, (value) => !value?.armed && value?.propertyExpanded,
          "zero toggled Properties", 5_000);
      }
      keyCheck(key === "--" ? "double-dash-opens-number-one" : "minus-zero-toggles-properties",
        !probe.armed && (key === "--" ? probe.panels.find((row) => row.kind === "prose")?.expanded === true : probe.propertyExpanded), probe);
    }
    for (const [name, key, modifiers] of [
      ["escape", "Escape", 0], ["q", "q", 0], ["Q", "Q", 0], ["ctrl-bracket", "[", 2],
      ["alt", "F12", 1], ["meta", "F12", 4], ["ctrl", "F12", 2], ["other-key", "F12", 0],
    ]) {
      await sendKey(client, "-");
      await sendKey(client, key, modifiers);
      probe = await refreshProbe(client);
      keyCheck(`cancel-${name}`, !probe.armed, probe);
    }
    // A fast `-1` completes before the delayed footer can flash.
    await openAndProbe(client, lib.PATHS.area, "live");
    await resetPanels(client);
    await sendKey(client, "-");
    await sendKey(client, "1");
    probe = await refreshProbe(client);
    keyCheck("fast-minus-one-no-overlay-flash", !probe.armed && !probe.footerText, probe);
    // Palette command arms in Reading. The walker-footer overlay is an
    // aria-live status message, not an interactive chip; choose a cabinet by
    // its advertised number through the same keyboard path as Live Preview.
    await openAndProbe(client, lib.PATHS.area, "reading");
    await resetPanels(client);
    const command = await client.evaluate(`app.commands.executeCommandById(${JSON.stringify(`${PLUGIN_ID}:toggle-card-details`)})`);
    probe = await settleProbe(client, (value) => value?.armed === true,
      "Reading palette command armed cabinet picker", 5_000);
    keyCheck("reading-palette-arms-pick", command !== false && probe.armed, { command, probe });
    if (probe.armed) {
      probe = await settleProbe(client, (value) => value?.armed === true
        && value.footerText.includes("1 Prose") && value.footerText.includes("2 Albums")
        && value.footerText.includes("3 Notebooks") && value.footerText.includes("4 Projects")
        && value.footerText.includes("5 Areas"),
      "Reading pick overlay lists numbered kinds", 5_000);
      keyCheck("reading-pick-overlay-lists-numbered-kinds",
        probe.armed && probe.footerText.includes("1 Prose") && probe.footerText.includes("2 Albums")
          && probe.footerText.includes("3 Notebooks") && probe.footerText.includes("4 Projects")
          && probe.footerText.includes("5 Areas"), probe.footerText);
      await sendKey(client, "1");
      probe = await settleProbe(client, (value) => !value?.armed
        && value?.panels?.find((row) => row.kind === "prose")?.expanded === true,
      "Reading digit one opened Prose", 5_000);
      keyCheck("reading-palette-number-picks-and-disarms",
        !probe.armed && probe.panels.find((row) => row.kind === "prose")?.expanded === true, probe);
    }
    // Status bar hidden: the view-local fallback stays available for the armed pick.
    await client.evaluate(`document.querySelector(".status-bar")?.style.setProperty("display", "none", "important")`);
    await client.evaluate(`app.commands.executeCommandById(${JSON.stringify(`${PLUGIN_ID}:toggle-card-details`)})`);
    probe = await settleProbe(client, (value) => value?.armed === true && value?.fallback === true,
      "hidden status bar rendered the view fallback", 5_000);
    keyCheck("hidden-status-bar-uses-fallback-strip", probe.armed && probe.fallback, probe);
    await sendKey(client, "Escape");
    await client.evaluate(`document.querySelector(".status-bar")?.style.removeProperty("display")`);
    // File, view-mode, and blur lifecycle all release the transient pick.
    await openAndProbe(client, lib.PATHS.area, "live");
    await sendKey(client, "-");
    await openAndProbe(client, lib.PATHS.project, "live");
    probe = await refreshProbe(client);
    keyCheck("file-change-disarms", !probe.armed, probe);
    await openAndProbe(client, lib.PATHS.area, "live");
    await sendKey(client, "-");
    await setMode(client, lib.PATHS.area, "reading");
    probe = await refreshProbe(client);
    keyCheck("mode-change-disarms", !probe.armed, probe);
    await openAndProbe(client, lib.PATHS.area, "live");
    await sendKey(client, "-");
    await client.evaluate("document.activeElement?.blur(); window.dispatchEvent(new Event('blur'))");
    probe = await refreshProbe(client);
    keyCheck("window-blur-disarms", !probe.armed, probe);
    for (const row of keyChecks) check(`keys-${row.name}`, row.status === "pass", row.detail);
    report.keyMatrix = keyChecks;

    await runFamilyLadderAcceptance({ client, outDir, report, check, vault, logPath });

    // Absorption and fail-open contexts: stored bytes stay available in source, embeds, hover, print, malformed input, and teardown.
    const failOpen = [];
    const failOpenCheck = (name, ok, detail) => failOpen.push({ name, status: ok ? "pass" : "fail", detail });
    // Live Preview hides every claimed catalog at once (one claim per kind in
    // the editor), not just the last cabinet mounted; authored sections stay.
    await openAndProbe(client, lib.PATHS.area, "live");
    probe = await refreshProbe(client);
    const managedKinds = ["areas", "projects", "notebooks", "albums"];
    const liveAbsorption = (row) => {
      const stored = row.callouts.filter((callout) => managedKinds.includes(callout.kind));
      const headings = row.headings.map((heading) => ({ ...heading, label: heading.text.replace(/^#+\s*/, "").trim() }));
      const managed = headings.filter((heading) => ["Areas", "Projects", "Notebooks", "Albums"].includes(heading.label));
      const notes = headings.filter((heading) => heading.label === "Notes");
      return {
        ok: row.stackPresent && stored.every((callout) => !callout.visible) && managed.every((heading) => !heading.visible)
          && notes.some((heading) => heading.visible),
        detail: { liveStored: stored, liveManagedHeadings: managed, notes, cabinetKinds: row.cabinetKinds },
      };
    };
    const liveFirst = liveAbsorption(probe);
    failOpenCheck("live-preview-hides-managed-headings-and-callouts", liveFirst.ok, liveFirst.detail);
    // A toggle repaints the card: the new stack claims before the old stack
    // releases, and the stored sections must stay hidden across that swap.
    const clickNotebooks = `(() => {
      const view = app.workspace.activeLeaf?.view;
      const root = view?.contentEl || view?.containerEl;
      const button = root?.querySelector?.('.bob-property-card-cabinets [data-cabinet-kind="notebooks"] .bob-cabinet-toggle');
      button?.click();
      return button?.getAttribute?.("aria-expanded") || null;
    })()`;
    const notebooksBefore = probe.panels.find((row) => row.kind === "notebooks")?.expanded;
    const clickedTo = await client.evaluate(clickNotebooks);
    await sleep(600);
    probe = await refreshProbe(client);
    const liveRepainted = liveAbsorption(probe);
    const notebooksAfter = probe.panels.find((row) => row.kind === "notebooks")?.expanded;
    failOpenCheck("live-preview-absorption-survives-cabinet-repaint", liveRepainted.ok
      && typeof notebooksBefore === "boolean" && notebooksAfter === !notebooksBefore,
    { ...liveRepainted.detail, notebooksBefore, notebooksAfter, clickedTo });
    await client.evaluate(clickNotebooks);
    await sleep(400);
    await openAndProbe(client, lib.PATHS.area, "reading");
    probe = await refreshProbe(client);
    const managedHeadings = probe.headings.filter((row) => ["Areas", "Projects", "Notebooks", "Albums"].includes(row.text.trim()));
    failOpenCheck("reading-hides-managed-headings-and-callouts", probe.callouts.length >= 4
      && probe.callouts.every((row) => row.absorbed && !row.visible)
      && managedHeadings.length >= 4 && managedHeadings.every((row) => row.absorbed && !row.visible), probe);
    // bob's projects writer nests closed rows under a link-free `**Closed**`
    // label. That catalog is still bob-owned, so it absorbs; authored prose
    // under the same H2 keeps the heading visible.
    await openAndProbe(client, lib.PATHS.project, "reading");
    probe = await refreshProbe(client);
    const projectStored = probe.callouts.filter((row) => row.kind === "projects");
    const projectHeadings = probe.headings.filter((row) => row.text.trim() === "Projects");
    const projectCabinet = probe.panels.find((row) => row.kind === "projects");
    failOpenCheck("closed-group-catalog-absorbed-with-kept-heading", projectStored.length === 1
      && projectStored.every((row) => row.absorbed && !row.visible)
      && projectHeadings.length >= 1 && projectHeadings.every((row) => row.visible && !row.absorbed)
      && Boolean(projectCabinet) && !projectCabinet.error,
    { projectStored, projectHeadings, projectCabinet: projectCabinet && { ...projectCabinet, text: undefined } });
    // Album Records remain as native stored content below the inline card.
    const albumRecordsInlineAtThreshold = (row, mode, mountedBeforeScroll) => {
      const stored = row.callouts.filter((callout) => callout.kind === "records");
      return {
        // Reading virtualizes the card away while scrolling down to the
        // stored section, so verify the inline stack before scrolling and
        // only the native callout after the section enters the range.
        ok: Boolean(mountedBeforeScroll) && mountedBeforeScroll.schema && mountedBeforeScroll.properties
          && !mountedBeforeScroll.records && !mountedBeforeScroll.tracks
          && stored.length === 1 && stored.every((callout) => callout.visible && !callout.absorbed && callout.rows === 106),
        detail: { mode, stored, mountedBeforeScroll },
      };
    };
    // Both surfaces virtualize below the tall open cabinet, so scroll the
    // stored section into the rendered range before judging it.
    const scrollAlbum = (where) => client.evaluate(`(() => {
      const view = app.workspace.activeLeaf?.view;
      const scroller = view?.getMode?.() === "preview"
        ? (view.previewMode?.containerEl?.querySelector?.(".markdown-preview-view") || view.previewMode?.containerEl)
        : view?.editor?.cm?.scrollDOM;
      if (!scroller) return false;
      scroller.scrollTop = ${JSON.stringify(where)} === "end" ? scroller.scrollHeight : 0;
      return true;
    })()`);
    const judgeAlbum = async (mode) => {
      const albumSpec = lib.SPECS.find((row) => row.path === lib.PATHS.album);
      await openAndSettleExpectedCard(client, albumSpec, mode, `eat ${mode} card before threshold fail-open check`);
      const mounted = await settleProbe(client, (value) => value?.path === lib.PATHS.album && value?.mode === mode
        && value?.cardPresent && value?.cardKind === "album"
        && value?.panels?.some((panel) => panel.kind === "schema")
        && value?.panels?.some((panel) => panel.kind === "properties")
        && !value?.panels?.some((panel) => panel.kind === "records" || panel.kind === "tracks"),
      `eat ${mode} card without Records or Tracks cabinets`, 10_000);
      const mountedBeforeScroll = mounted ? {
        schema: mounted.panels.some((panel) => panel.kind === "schema"),
        properties: mounted.panels.some((panel) => panel.kind === "properties"),
        records: mounted.panels.some((panel) => panel.kind === "records"),
        tracks: mounted.panels.some((panel) => panel.kind === "tracks"),
      } : null;
      let row = null;
      for (let round = 0; round < 8; round += 1) {
        await scrollAlbum("end");
        await sleep(400);
        row = await refreshProbe(client);
        if (albumRecordsInlineAtThreshold(row, mode, mountedBeforeScroll).ok) break;
      }
      await scrollAlbum("top");
      return albumRecordsInlineAtThreshold(row, mode, mountedBeforeScroll);
    };
    const albumReading = await judgeAlbum("reading");
    failOpenCheck("album-records-inline-at-threshold-reading", albumReading.ok, albumReading.detail);
    const albumLive = await judgeAlbum("live");
    failOpenCheck("album-records-inline-at-threshold-live", albumLive.ok, albumLive.detail);
    await openAndProbe(client, lib.PATHS.area, "source");
    probe = await refreshProbe(client);
    failOpenCheck("source-shows-stored-section", !probe.stackPresent && probe.headings.some((row) => row.text.includes("## Projects") && row.visible), probe);
    await openAndProbe(client, lib.PATHS.embed, "reading");
    const embeddedProbe = await settleEvaluate(client, `(() => {
      const view = app.workspace.activeLeaf?.view;
      const root = view?.previewMode?.containerEl || view?.containerEl;
      const visible = (node) => {
        if (!node?.getBoundingClientRect) return false;
        const rect = node.getBoundingClientRect(); const style = getComputedStyle(node);
        return rect.width > 0 && rect.height > 0 && style.display !== "none" && style.visibility !== "hidden";
      };
      const embed = Array.from(root?.querySelectorAll?.(".markdown-embed, .internal-embed") || []).find(visible);
      if (!embed) return { present: false, text: "", headings: [], cabinetStack: false, href: null };
      return {
        present: true,
        href: embed.getAttribute("data-href") || embed.querySelector(".markdown-embed-link")?.getAttribute("href") || null,
        text: String(embed.textContent || "").replace(/\\s+/g, " ").trim(),
        headings: Array.from(embed.querySelectorAll("h2")).map((node) => String(node.textContent || "").trim()),
        cabinetStack: Boolean(embed.querySelector(".bob-property-card-cabinets")),
      };
    })()`, (value) => value?.present && value.text.includes("Project catalog sentinel"), 7_000);
    const embeddedStored = Boolean(embeddedProbe?.present
      && embeddedProbe.headings.includes("Areas") && embeddedProbe.headings.includes("Projects")
      && embeddedProbe.text.includes("Household systems") && embeddedProbe.text.includes("Project catalog sentinel")
      && !embeddedProbe.cabinetStack);
    probe = await refreshProbe(client);
    failOpenCheck("embed-shows-stored-catalog", embeddedStored, { probe, embeddedProbe });
    await openAndProbe(client, lib.PATHS.ordinary, "reading");
    const hoverReady = await client.evaluate(`(() => {
      const view = app.workspace.activeLeaf?.view;
      const root = view?.previewMode?.containerEl || view?.containerEl;
      const link = Array.from(root?.querySelectorAll?.("a.internal-link") || []).find((node) => {
        const rect = node.getBoundingClientRect(); const style = getComputedStyle(node);
        return (node.getAttribute("href") || "").includes("cash") && rect.width > 0 && rect.height > 0
          && style.display !== "none" && !node.closest?.(".markdown-embed, .internal-embed");
      });
      if (!link) return false;
      link.scrollIntoView({ block: "center" });
      const r = link.getBoundingClientRect();
      window.__bobHoverPoint = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      window.__bobHoverHref = link.getAttribute("href");
      return true;
    })()`);
    if (hoverReady) {
      const point = await client.evaluate("window.__bobHoverPoint");
      await client.call("Input.dispatchMouseEvent", { type: "mouseMoved", x: 4, y: 4, buttons: 0 });
      await sleep(100);
      await client.call("Input.dispatchMouseEvent", { type: "mouseMoved", x: point.x, y: point.y, buttons: 0 });
      await sleep(800);
    }
    const hoverProbe = await settleEvaluate(client, `(() => {
      const visible = (node) => {
        if (!node?.getBoundingClientRect) return false;
        const rect = node.getBoundingClientRect(); const style = getComputedStyle(node);
        return rect.width > 0 && rect.height > 0 && style.display !== "none" && style.visibility !== "hidden";
      };
      const popover = Array.from(document.querySelectorAll(".hover-popover")).find(visible);
      return { present: Boolean(popover), text: String(popover?.textContent || "").replace(/\\s+/g, " ").trim(),
        headings: Array.from(popover?.querySelectorAll?.("h2") || []).map((node) => String(node.textContent || "").trim()),
        callouts: Array.from(popover?.querySelectorAll?.('.callout[data-callout="projects"]') || []).map((node) => String(node.textContent || "").trim()),
        cabinetStack: Boolean(popover?.querySelector?.(".bob-property-card-cabinets")) };
    })()`, (value) => value?.present && !value?.cabinetStack
      && (value.headings?.includes("Projects") || value.text?.includes("Project catalog sentinel")), 5_000);
    const hoverStored = hoverProbe.present && !hoverProbe.cabinetStack
      && (hoverProbe.headings.includes("Projects") || hoverProbe.text.includes("Project catalog sentinel"));
    const hoverHref = await client.evaluate("window.__bobHoverHref || null");
    const pagePreviewEnabled = await client.evaluate(`Boolean(app.internalPlugins?.plugins?.["page-preview"]?.enabled)`);
    failOpenCheck("hover-shows-stored-catalog", hoverReady && pagePreviewEnabled && hoverStored,
      { hoverReady, pagePreviewEnabled, hoverHref, hoverProbe });
    // This probe hovered the same same-note heading link tested below. Move
    // away and wait for Obsidian's page preview to close before clicking it;
    // otherwise the still-open hover surface can intercept the next click.
    await client.call("Input.dispatchMouseEvent", { type: "mouseMoved", x: 4, y: 4, buttons: 0 });
    const hoverDismissed = await settleEvaluate(client, `(() => {
      const visible = (node) => {
        if (!node?.getBoundingClientRect) return false;
        const rect = node.getBoundingClientRect(); const style = getComputedStyle(node);
        return rect.width > 0 && rect.height > 0 && style.display !== "none" && style.visibility !== "hidden";
      };
      return !Array.from(document.querySelectorAll(".hover-popover")).some(visible);
    })()`, (value) => value === true, 3_000) === true;
    await openAndProbe(client, lib.PATHS.area, "reading");
    await resetPanels(client);
    const navigationTarget = await client.evaluate(`(() => {
      const view = app.workspace.activeLeaf?.view;
      const root = view?.previewMode?.containerEl || view?.containerEl;
      const link = Array.from(root?.querySelectorAll?.("a.internal-link") || []).find((node) =>
        (node.getAttribute("href") || "").includes("#Projects") && String(node.textContent || "").includes("Jump to Projects"));
      return link ? { href: link.getAttribute("href"), text: String(link.textContent || "").trim() } : null;
    })()`);
    await client.evaluate(`(() => {
      window.__bobCabinetNavigationClick = null;
      document.addEventListener("click", (event) => {
        const origin = event.target?.nodeType === 1 ? event.target : event.target?.parentElement;
        const link = origin?.closest?.("a.internal-link, a[data-href]");
        const href = link?.getAttribute?.("data-href") || link?.getAttribute?.("href") || "";
        if (!href.includes("#Projects")) return;
        window.__bobCabinetNavigationClick = {
          href,
          text: String(link.textContent || "").trim(),
          defaultPrevented: event.defaultPrevented,
          eventPhase: event.eventPhase,
        };
      }, true);
      return true;
    })()`);
    if (navigationTarget) await client.evaluate(`(() => {
      const view = app.workspace.activeLeaf?.view;
      const root = view?.previewMode?.containerEl || view?.containerEl;
      const link = Array.from(root?.querySelectorAll?.("a.internal-link") || []).find((node) =>
        (node.getAttribute("href") || "").includes("#Projects")
        && String(node.textContent || "").includes("Jump to Projects"));
      link?.click();
      return Boolean(link);
    })()`);
    const navigationClick = await client.evaluate("window.__bobCabinetNavigationClick || null");
    probe = await settleProbe(client, (value) => value?.path === lib.PATHS.area
      && value?.panels?.find((row) => row.kind === "projects")?.expanded === true,
    "same-note heading link revealed the Projects cabinet", 5_000);
    failOpenCheck("heading-navigation-reveals-cabinet", Boolean(navigationTarget) && probe.path === lib.PATHS.area
      && hoverDismissed && navigationClick?.href?.includes("#Projects") && navigationClick.defaultPrevented === true
      && probe.panels.find((row) => row.kind === "projects")?.expanded === true,
    { navigationTarget, hoverDismissed, navigationClick, probe });

    // Find a unique token strictly inside the absorbed Projects range, then leave it.
    await openAndProbe(client, lib.PATHS.area, "live");
    await settleProbe(client, (value) => value?.path === lib.PATHS.area && value?.mode === "live" && value?.cardPresent,
      "cash live card before Find", 10_000);
    const findErrorsBefore = report.consoleErrors.length;
    const findOpened = await findInEditor(client, FIND_INSIDE_SENTINEL);
    await closeEditorSearch(client);
    const findInside = await settleEvaluate(client, absorbFindProbeSource(), (value) =>
      value?.path === lib.PATHS.area && value.strictlyInside && value.rawVisible && value.cursorVisible, 5_000);
    await captureCheckShot(client, outDir, report, "find-strict-inside-reveals-stored-source", "live");
    const leftFind = await placeEditorOnNeedle(client, "Cash area body sentinel");
    const findLeft = await settleEvaluate(client, absorbFindProbeSource(), (value) =>
      value?.path === lib.PATHS.area && value.strictlyInside === false && value.rawVisible === false, 5_000);
    check("find-strict-inside-reveals-stored-source", Boolean(findOpened?.focused?.ok)
      && findOpened.focused.valueAfter === FIND_INSIDE_SENTINEL
      && findInside?.strictlyInside === true && findInside?.rawVisible === true && findInside?.cursorVisible === true
      && leftFind === true && findLeft?.strictlyInside === false && findLeft?.rawVisible === false
      && report.consoleErrors.length === findErrorsBefore,
    { findOpened, findInside, leftFind, findLeft, consoleErrors: report.consoleErrors.length - findErrorsBefore });

    const outlineReveal = async (notePath, heading, kind, mode) => {
      await openAndProbe(client, notePath, mode);
      await settleProbe(client, (value) => value?.path === notePath && value?.mode === mode && value?.cardPresent,
        `${notePath} ${mode} card before outline`, 10_000);
      await resetPanels(client);
      const opened = await openOutlinePane(client, heading, notePath);
      await client.evaluate(`(() => {
        window.__bobCabinetOutlineClick = null;
        document.addEventListener("click", (event) => {
          const origin = event.target?.nodeType === 1 ? event.target : event.target?.parentElement;
          const item = origin?.closest?.(".tree-item-self, .tree-item-inner");
          if (!item?.closest?.('.workspace-leaf-content[data-type="outline"]')) return;
          window.__bobCabinetOutlineClick = {
            text: String(item.textContent || "").trim(), defaultPrevented: event.defaultPrevented,
            activePath: app.workspace.activeLeaf?.view?.file?.path || null,
          };
        }, true);
        return true;
      })()`);
      const click = opened?.items?.includes(heading) ? await clickOutlineHeading(client, heading) : null;
      // Opening Outline makes its sidebar leaf active. Keep observing the
      // exact Markdown leaf it was opened for, even if another tab has this file.
      probe = await settleEvaluate(client, cabinetProbeSource(opened.leafId), (value) =>
        value?.path === notePath && value?.mode === mode
        && value?.panels?.find((row) => row.kind === kind)?.expanded === true, 5_000);
      const head = await settleEvaluate(client, cabinetHeadViewportSource(kind, opened.leafId),
        (value) => value?.found === true && value?.expanded === true && value?.inViewport === true, 5_000);
      const afterPanels = await client.evaluate(`(() => Array.from(document.querySelectorAll("[data-cabinet-kind]"))
        .map((panel) => ({ kind: panel.getAttribute("data-cabinet-kind"), source: panel.getAttribute("data-cabinet-source"),
          expanded: panel.querySelector(".bob-cabinet-toggle")?.getAttribute("aria-expanded") === "true",
          connected: panel.isConnected, root: panel.closest(".markdown-preview-view, .markdown-source-view")?.className || "" }))
        .filter((row) => row.source === ${JSON.stringify(notePath)}))()`);
      const clickEvent = await client.evaluate("window.__bobCabinetOutlineClick || null");
      return { mode, observedMode: probe.mode, opened, click, clickEvent,
        expanded: probe.panels.find((row) => row.kind === kind)?.expanded === true, head, afterPanels };
    };
    const outlineProjectsReading = await outlineReveal(lib.PATHS.area, "Projects", "projects", "reading");
    const outlineProjectsLive = await outlineReveal(lib.PATHS.area, "Projects", "projects", "live");
    await captureCheckShot(client, outDir, report, "outline-pane-reveals-cabinet", "reading");
    await closeOutlinePane(client);
    const outlineOk = [outlineProjectsReading, outlineProjectsLive]
      .every((row) => row.observedMode === row.mode && row.expanded && row.head?.found && row.head?.inViewport);
    check("outline-pane-reveals-cabinet", outlineOk,
      { outlineProjectsReading, outlineProjectsLive });

    await openAndProbe(client, lib.PATHS.album, "reading");
    await settleProbe(client, (value) => value?.path === lib.PATHS.album && value?.mode === "reading"
      && value?.cardPresent && !value?.panels?.some((row) => row.kind === "records" || row.kind === "tracks"),
      "eat reading card before native Records heading link", 10_000);
    await resetPanels(client);
    const recordsScroll = await setActiveViewScroll(client, "top");
    const recordsTarget = await settleEvaluate(client, `(() => {
      const view = app.workspace.activeLeaf?.view;
      const roots = [view?.previewMode?.containerEl, view?.containerEl, view?.contentEl].filter(Boolean);
      const links = Array.from(new Set(roots.flatMap((root) => Array.from(root.querySelectorAll?.("a.internal-link, a[data-href]") || []))));
      const matches = links.filter((node) => {
        const href = node.getAttribute("data-href") || node.getAttribute("href") || "";
        return href.toLowerCase().includes("#records") && String(node.textContent || "").includes("Jump to Records");
      });
      const link = matches.find((node) => {
        const rect = node.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      }) || null;
      if (!link) return { found: false, candidates: links.map((node) => ({
        text: String(node.textContent || "").trim(),
        href: node.getAttribute("data-href") || node.getAttribute("href") || "",
      })).filter((row) => /Records/i.test(row.text + " " + row.href)).slice(0, 12) };
      link.scrollIntoView({ block: "center" });
      const rect = link.getBoundingClientRect();
      return { found: true, href: link.getAttribute("data-href") || link.getAttribute("href"), text: String(link.textContent || "").trim(),
        x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, width: rect.width, height: rect.height };
    })()`, (value) => value?.found === true && value.width > 0 && value.height > 0, 8_000);
    await client.evaluate(`(() => {
      window.__bobCabinetRecordsClick = null;
      document.addEventListener("click", (event) => {
        const origin = event.target?.nodeType === 1 ? event.target : event.target?.parentElement;
        const link = origin?.closest?.("a.internal-link, a[data-href]");
        const href = link?.getAttribute?.("data-href") || link?.getAttribute?.("href") || "";
        if (!href.includes("#Records")) return;
        window.__bobCabinetRecordsClick = {
          href, text: String(link.textContent || "").trim(), defaultPrevented: event.defaultPrevented,
        };
      }, true);
      return true;
    })()`);
    if (recordsTarget?.found === true) {
      await client.call("Input.dispatchMouseEvent", { type: "mouseMoved", x: recordsTarget.x, y: recordsTarget.y });
      await client.call("Input.dispatchMouseEvent", { type: "mousePressed", x: recordsTarget.x, y: recordsTarget.y, button: "left", clickCount: 1 });
      await client.call("Input.dispatchMouseEvent", { type: "mouseReleased", x: recordsTarget.x, y: recordsTarget.y, button: "left", clickCount: 1 });
    }
    const recordsClick = await client.evaluate("window.__bobCabinetRecordsClick || null");
    const recordsHead = await settleEvaluate(client, `(() => {
      const view = app.workspace.activeLeaf?.view;
      const root = view?.previewMode?.containerEl || view?.containerEl;
      const heading = Array.from(root?.querySelectorAll?.("h2") || [])
        .find((node) => String(node.textContent || "").trim() === "Records") || null;
      if (!heading) return { found: false, inViewport: false };
      const rect = heading.getBoundingClientRect();
      return { found: true, inViewport: rect.width > 0 && rect.height > 0
          && rect.top >= 0 && rect.bottom <= window.innerHeight + 1,
        rect: { top: rect.top, bottom: rect.bottom, height: rect.height } };
    })()`, (value) => value?.found === true && value?.inViewport === true, 5_000);
    probe = await refreshProbe(client);
    await captureCheckShot(client, outDir, report, "records-heading-link-stays-native", "reading");
    check("records-heading-link-stays-native", recordsTarget?.found === true && probe.path === lib.PATHS.album
      && recordsClick?.href?.includes("#Records") && recordsClick.defaultPrevented === false
      && !probe.panels.some((row) => row.kind === "records" || row.kind === "tracks")
      && recordsHead?.found === true && recordsHead?.inViewport === true,
    { recordsScroll, recordsTarget, recordsClick, recordsHead, panels: probe.panels.map((row) => row.kind) });

    await openAndProbe(client, lib.PATHS.area, "reading");
    await client.call("Emulation.setEmulatedMedia", { media: "print" });
    await sleep(250);
    const printText = await client.evaluate(`(() => ({
      media: matchMedia("print").matches,
      callouts: Array.from((() => {
        const view = app.workspace.activeLeaf?.view;
        const root = view?.previewMode?.containerEl || view?.containerEl;
        return root?.querySelectorAll?.(".callout[data-callout='projects']") || [];
      })()).map((node) => {
        const r = node.getBoundingClientRect(); const s = getComputedStyle(node);
        return { visible: s.display !== "none" && s.visibility !== "hidden"
            && !node.closest?.(".bob-property-card-cabinets"), display: s.display, visibility: s.visibility,
          absorbed: node.classList?.contains("bob-cabinet-absorbed") === true,
          rect: { width: r.width, height: r.height },
          ancestors: (() => { const out = []; let current = node; while (current && out.length < 6) {
            const cs = getComputedStyle(current); const box = current.getBoundingClientRect();
            out.push({ tag: current.tagName, className: String(current.className || ""), display: cs.display,
              visibility: cs.visibility, width: box.width, height: box.height }); current = current.parentElement;
          } return out; })() };
      }),
    }))()`);
    printText.visible = printText.callouts.some((row) => row.visible);
    let pdfBytes = null;
    let pdfPrintError = null;
    let pageDomainEnabled = false;
    let pageDomainEnableError = null;
    try { await client.call("Page.enable"); pageDomainEnabled = true; }
    catch (error) { pageDomainEnableError = error?.message || String(error); }
    let printToPDFAdvertised = null;
    try {
      const domains = await client.call("Schema.getDomains");
      const page = domains.domains?.find((domain) => domain.name === "Page");
      printToPDFAdvertised = Array.isArray(page?.commands) ? page.commands.some((command) => command.name === "printToPDF") : null;
    } catch (_) {}
    try { pdfBytes = await client.call("Page.printToPDF", { printBackground: true }); }
    catch (error) { pdfPrintError = error?.message || String(error); }
    let pdfText = "";
    let pdfTextError = null;
    if (pdfBytes?.data) {
      const pdfPath = path.join(outDir, "cabinets-print-proof.pdf");
      try {
        fs.writeFileSync(pdfPath, Buffer.from(pdfBytes.data, "base64"));
        pdfText = require("node:child_process").execFileSync("pdftotext", [pdfPath, "-"], { encoding: "utf8" });
      } catch (error) {
        pdfTextError = error?.message || String(error);
      }
    }
    const storedPrintCallout = printText.callouts.find((row) => row.visible);
    const pdfAvailable = Boolean(pdfBytes?.data);
    const printFallbackVisible = Boolean(storedPrintCallout);
    failOpenCheck("print-media-reveals-stored-catalog", printText.media
      && printFallbackVisible && (!pdfAvailable || pdfText.includes("Project catalog sentinel")), {
      ...printText, pdfBytes: Boolean(pdfBytes?.data), pdfTextIncludesCatalog: pdfText.includes("Project catalog sentinel"),
      pdfTextError, pdfPrintError, pageDomainEnabled, pageDomainEnableError,
      printToPDFAdvertised, evidenceMode: pdfAvailable ? "generated-pdf-text" : "computed-print-styles",
      screenVisibility: printText.visible,
    });
    await client.call("Emulation.setEmulatedMedia", { media: "screen" });
    for (const notePath of [lib.PATHS.malformed, lib.PATHS.duplicate]) {
      await openAndProbe(client, notePath, "reading");
      probe = await refreshProbe(client);
      const visibleStored = probe.callouts.some((row) => row.kind === "projects" && row.visible);
      failOpenCheck(`${path.basename(notePath, ".md")}-ambiguous-region-stays-visible`, visibleStored, probe);
    }
    // Replace one provider with a controlled throw. The production fallback must release absorption.
    await openAndProbe(client, lib.PATHS.leaf, "reading");
    const fault = await client.evaluate(`(() => {
      const plugin = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}];
      const H = plugin?.constructor?.helpers;
      const original = H?.propertyCardCabinetProviderFor?.("areas");
      if (!plugin || !H || !original) return { ok: false, reason: "provider test API unavailable" };
      H.propertyCardRegisterCabinetProvider(plugin, "areas", {
        ...original,
        applies: (context) => original.applies(context),
        paintKey: () => "forced-failure",
        buildBody: () => { throw new Error("forced cabinet mount failure"); },
      });
      window.__bobCabinetRestoreProvider = () => H.propertyCardRegisterCabinetProvider(plugin, "areas", original);
      return { ok: true };
    })()`);
    await openAndProbe(client, lib.PATHS.area, "reading");
    await resetPanels(client);
    await clickSelector(client, `[data-cabinet-kind="areas"] .bob-cabinet-toggle`);
    probe = await settleProbe(client, (value) => {
      const panel = value?.panels?.find((row) => row.kind === "areas");
      return Boolean(panel?.error || (panel?.expanded && panel?.text));
    }, "forced provider body mounted or failed", 5_000);
    const failedMount = probe.panels.find((row) => row.kind === "areas");
    const nativeRestored = probe.callouts.some((row) => row.kind === "areas" && row.visible);
    failOpenCheck("forced-mount-error-reveals-native-section", fault.ok && Boolean(failedMount?.error) && nativeRestored, { fault, failedMount, nativeRestored });
    await client.evaluate("window.__bobCabinetRestoreProvider?.(); delete window.__bobCabinetRestoreProvider");
    await client.evaluate(`app.plugins.disablePlugin(${JSON.stringify(PLUGIN_ID)})`);
    probe = await settleProbe(client, (value) => value?.callouts?.some((row) => row.kind === "areas" && row.visible),
      "native area section restored after plugin disable", 5_000);
    const disabledVisible = probe.callouts.some((row) => row.kind === "areas" && row.visible);
    failOpenCheck("plugin-disable-restores-stored-section", disabledVisible, probe);
    for (const row of failOpen) check(`fail-open-${row.name}`, row.status === "pass", row.detail);
    report.failOpen = failOpen;

    // Verify Vim navigation never strands the visible cursor in the hidden ranges.
    await client.evaluate(`app.plugins.enablePlugin(${JSON.stringify(PLUGIN_ID)})`);
    // The log-history mixin schedules a known 5-second fetch after enable.
    // Drain it before the passive-action measurement so it cannot be blamed
    // on a cabinet click or key.
    await sleep(5_500);
    await openAndProbe(client, lib.PATHS.area, "live");
    const motionResults = {};
    for (const [key, suffix] of [["j", null], ["k", null], ["g", "g"], ["G", null], ["ArrowDown", null], ["ArrowUp", null]]) {
      const errorsBefore = report.consoleErrors.length;
      await sendKey(client, key);
      if (suffix) await sendKey(client, suffix);
      const cursorVisible = await client.evaluate(`(() => {
        const c = document.querySelector(".cm-vimCursorLayer .cm-fat-cursor.cm-cursor-primary, .cm-cursor-primary");
        if (!c) return false;
        const r = c.getBoundingClientRect(); const s = getComputedStyle(c);
        return r.width > 0 && r.height > 0 && s.display !== "none" && s.visibility !== "hidden";
      })()`);
      motionResults[key] = { cursorVisible, consoleErrors: report.consoleErrors.length - errorsBefore };
    }
    check("vim-motions-and-arrows-no-invisible-cursor", Object.values(motionResults).every((row) => row.cursorVisible), motionResults);
    check("cursor-motions-no-console-errors", Object.values(motionResults).every((row) => row.consoleErrors === 0), motionResults);
    const offscreen = await client.evaluate(`(() => {
      const card = document.querySelector('[data-card-kind="area"]');
      if (!card) return null;
      window.scrollTo(0, 0);
      return { before: window.scrollY, cardTop: card.getBoundingClientRect().top };
    })()`);
    await sendKey(client, "-");
    await sendKey(client, "1");
    const afterToggleScroll = await client.evaluate("window.scrollY");
    check("offscreen-toggle-keeps-viewport", offscreen && offscreen.cardTop > 900 ? afterToggleScroll === offscreen.before : true,
      { offscreen, afterToggleScroll });

    // Passive spy surrounds only paint, toggles, arm, pick, cancel, and overlay actions.
    await openAndProbe(client, lib.PATHS.area, "reading");
    await openAndProbe(client, lib.PATHS.area, "live");
    await sleep(500);
    const passiveBaseline = readLog(logPath).length;
    const beforeHashPassive = shared.markdownFilesHash(vault);
    await clickSelector(client, `[data-cabinet-kind="areas"] .bob-cabinet-toggle`);
    const passiveKeys = await refreshProbe(client);
    await sendKey(client, "-"); await sendKey(client, "Escape");
    await sendKey(client, "-"); await sendKey(client, "2");
    const afterHashPassive = shared.markdownFilesHash(vault);
    const passiveLog = readLog(logPath);
    const passiveAfter = passiveLog.length;
    const passiveUnchanged = JSON.stringify(beforeHashPassive) === JSON.stringify(afterHashPassive);
    check("passive-actions-zero-bob-spawns", passiveAfter === passiveBaseline, {
      beforeCount: passiveBaseline, afterCount: passiveAfter, newSpawns: passiveLog.slice(passiveBaseline),
    });
    check("passive-actions-zero-markdown-writes", passiveUnchanged, { beforeHashPassive, afterHashPassive });
    void passiveKeys;

    // Layout/accessibility review matrix. All screenshots are synthetic and recorded by hash.
    for (const host of lib.SCREENSHOT_HOSTS) {
      for (const theme of ["light", "dark"]) {
        for (const widthName of ["narrow", "wide"]) {
          for (const mode of ["live", "reading"]) {
            const width = widthName === "narrow" ? 420 : 1400;
            await shared.setViewport(client, width);
            const sidebarState = await shared.collapseSidebars(client);
            if (!sidebarState.ok) throw new Error("Cannot isolate the screenshot viewport: " + JSON.stringify(sidebarState));
            await shared.setTheme(client, theme);
            const hostSpec = lib.SPECS.find((row) => row.path === host.path)
              || lib.THRESHOLD_CASES.find((row) => row.path === host.path);
            if (!hostSpec) throw new Error(`No screenshot host spec for ${host.key}`);
            const proseTreeState = hostSpec.cabinets.includes("prose")
              ? await settleEvaluate(client, `(() => {
                const plugin = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}];
                const children = plugin?.navGroupsTreeChildrenOf?.("prose", ${JSON.stringify(host.path)});
                return { fresh: plugin?.navGroupsTreeTablesFresh?.() === true,
                  children: Array.isArray(children) ? children.length : null };
              })()`, (value) => value?.fresh === true && value?.children > 0, 10_000)
              : null;
            const cardState = await openAndSettleExpectedCard(client, hostSpec, mode,
              `screenshot card ${host.key} ${mode} ${theme} ${widthName}`);
            if (host.state === "armed") {
              if (mode === "reading") {
                await client.evaluate(`app.commands.executeCommandById(${JSON.stringify(`${PLUGIN_ID}:toggle-card-details`)})`);
              } else await sendKey(client, "-");
              await sleep(180);
            }
            await setActiveViewScroll(client, "top");
            const state = await refreshProbe(client);
            const name = `${host.key}-${mode}-${theme}-${widthName}${host.state === "armed" ? "-armed" : ""}`;
            const shot = await shared.capture(client, outDir, name, width, theme, mode + (host.state === "armed" ? "+armed" : ""));
            shot.armed = state.armed;
            shot.themeClass = state.theme;
            shot.viewportWidth = width;
            shot.cardWidth = state.width;
            shot.cardState = {
              path: cardState?.path || null,
              kind: cardState?.cardKind || null,
              cabinets: cardState?.cabinetKinds || [],
              expectedCabinets: hostSpec.cabinets,
            };
            if (proseTreeState) shot.proseTreeState = proseTreeState;
            shot.captureFailures = [];
            if (hostSpec.cabinets.includes("prose")
              && !(proseTreeState?.fresh === true && proseTreeState?.children > 0)) {
              shot.captureFailures.push("derived Prose child index did not settle before capture");
            }
            if (!(cardState?.cardPresent && cardState.cardKind === hostSpec.kind
              && JSON.stringify(cardState.cabinetKinds || []) === JSON.stringify(hostSpec.cabinets))) {
              shot.captureFailures.push("expected card or cabinet stack did not settle before capture");
            }
            if (shot.width <= 0 || shot.height <= 0) shot.captureFailures.push("screenshot has no dimensions");
            if (state.theme !== theme) shot.captureFailures.push(`theme expected ${theme}, got ${state.theme}`);
            if (host.state === "armed" && !state.armed) shot.captureFailures.push("armed screenshot has no armed pick");
            if (host.state === "armed" && !footerOverlayWhole(state.footerOverlay)) {
              shot.captureFailures.push(`armed footer overlay is not whole inside the window: ${JSON.stringify(state.footerOverlay)}`);
            }
            for (const row of emptyOpenCabinets(state)) shot.captureFailures.push(`open ${row} cabinet shows an empty body`);
            shot.visualVerdict = "pending visual review";
            report.screenshots.push(shot);
          }
        }
      }
    }
    // Layout diagnostics (evidence only): computed boxes of every cabinet head
    // on the config-cabinet hosts at the narrow width, for visual review.
    report.layoutDiagnostics = [];
    for (const key of ["bank", "prose", "album"]) {
      const hostSpec = lib.SPECS.find((row) => row.key === key);
      if (!hostSpec) continue;
      await shared.setViewport(client, 420);
      await shared.setTheme(client, "light");
      await openAndSettleExpectedCard(client, hostSpec, "live", `layout diagnostics ${key}`);
      const heads = await client.evaluate(`(() => {
        const view = app.workspace.activeLeaf?.view;
        const root = view?.contentEl || view?.containerEl;
        const describe = (el) => {
          if (!el?.getBoundingClientRect) return null;
          const r = el.getBoundingClientRect(); const s = getComputedStyle(el);
          return { tag: el.tagName, cls: String(el.className || ""), text: String(el.textContent || "").replace(/\\s+/g, " ").trim().slice(0, 60),
            x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height),
            display: s.display, justify: s.justifyContent, align: s.alignItems, flex: s.flex, wrap: s.flexWrap,
            width: s.width, margin: s.margin, textAlign: s.textAlign, position: s.position };
        };
        return Array.from(root?.querySelectorAll?.(".bob-property-card-cabinets .bob-cabinet-head") || []).map((head) => ({
          kind: head.closest("[data-cabinet-kind]")?.getAttribute("data-cabinet-kind") || null,
          parent: describe(head.parentElement), head: describe(head),
          children: Array.from(head.children).map((child) => ({ ...describe(child), children: Array.from(child.children).map(describe) })),
        }));
      })()`);
      report.layoutDiagnostics.push({ key, heads });
    }
    // One chrome: every head reads from the left edge on a single line, so a
    // summary-less Outline or a long Setup summary never centers or wraps.
    const headLayout = report.layoutDiagnostics.flatMap((host) => host.heads.map((row) => {
      const toggle = row.children.find((child) => child?.tag === "BUTTON") || null;
      const parts = (toggle?.children || []).filter((child) => child && child.display !== "none" && child.w > 0);
      const chevron = parts[0] || null;
      const leftAligned = Boolean(toggle && chevron) && chevron.x - toggle.x <= 8;
      // Compare vertical centers: an open chevron is rotated, so its box top moves.
      const middle = (child) => child.y + child.h / 2;
      const oneLine = parts.length > 0 && parts.every((child) => Math.abs(middle(child) - middle(parts[0])) <= 3);
      return { host: host.key, kind: row.kind, leftAligned, oneLine, toggle: toggle && { x: toggle.x, w: toggle.w, justify: toggle.justify, wrap: toggle.wrap } };
    }));
    check("cabinet-heads-left-aligned-single-line", headLayout.length >= 6
      && headLayout.every((row) => row.leftAligned && row.oneLine), headLayout);
    for (const [name, feature] of [["reduced-motion", "prefers-reduced-motion"], ["forced-colors", "forced-colors"]]) {
      await shared.setViewport(client, 1400);
      await shared.setTheme(client, "light");
      const areaScreenshotState = await openAndSettleExpectedCard(client, lib.SPECS.find((row) => row.path === lib.PATHS.area),
        "live", `area card before ${name} screenshot`);
      await client.call("Emulation.setEmulatedMedia", { media: "screen", features: [{ name: feature, value: feature === "forced-colors" ? "active" : "reduce" }] });
      await sleep(180);
      probe = await refreshProbe(client);
      const shot = await shared.capture(client, outDir, `area-live-light-wide-${name}`, 1400, "light", name);
      shot.reducedMotion = probe.reducedMotion;
      shot.forcedColors = probe.forcedColors;
      shot.panels = probe.panels.map((row) => ({ kind: row.kind, expanded: row.expanded, error: row.error,
        linkCount: row.linkCount, bodyClass: row.bodyClass, text: String(row.text || "").slice(0, 120) }));
      shot.bodyStates = await client.evaluate(`(() => {
        const view = app.workspace.activeLeaf?.view;
        const root = view?.contentEl || view?.containerEl;
        return Array.from(root?.querySelectorAll?.(".bob-property-card-cabinets .bob-cabinet-panel") || []).map((panel) => {
          const content = panel.querySelector(".bob-cabinet-provider-content");
          const state = content?.__bobCabinetBodyState || null;
          return { kind: panel.getAttribute("data-cabinet-kind"), cards: root.querySelectorAll(".bob-property-card-cabinets").length,
            content: Boolean(content), children: content ? content.childElementCount : null,
            state: state ? { built: state.built, pending: state.pending, error: state.error, sameContainer: state.container === content } : null };
        });
      })()`);
      shot.captureFailures = [];
      if (!areaScreenshotState.cardPresent || areaScreenshotState.cardKind !== "area") {
        shot.captureFailures.push("area card did not settle before capture");
      }
      for (const row of emptyOpenCabinets(probe)) shot.captureFailures.push(`open ${row} cabinet shows an empty body`);
      if (feature === "prefers-reduced-motion" && !probe.reducedMotion) shot.captureFailures.push("reduced motion emulation did not apply");
      if (feature === "forced-colors" && !probe.forcedColors) shot.captureFailures.push("forced colors emulation did not apply");
      shot.visualVerdict = "pending visual review";
      report.screenshots.push(shot);
      await client.call("Emulation.setEmulatedMedia", { media: "screen", features: [] });
    }
    await shared.setViewport(client, 1400);
    await shared.setTheme(client, "light");
    const bookScreenshotState = await openAndSettleExpectedCard(client, bookSpec, "live", "book accessibility screenshots");
    if (bookScreenshotState.panels.find((row) => row.kind === "chapters")?.expanded !== true) {
      await clickCabinetToggle(client, "chapters");
    }
    for (const [name, feature, value] of [
      ["reduced-motion", "prefers-reduced-motion", "reduce"],
      ["forced-colors", "forced-colors", "active"],
    ]) {
      await client.call("Emulation.setEmulatedMedia", { media: "screen", features: [{ name: feature, value }] });
      await sleep(180);
      probe = await refreshProbe(client);
      const shot = await shared.capture(client, outDir, `book-live-light-wide-${name}`, 1400, "light", name);
      shot.reducedMotion = probe.reducedMotion;
      shot.forcedColors = probe.forcedColors;
      shot.captureFailures = [];
      if (!bookScreenshotState.cardPresent || bookScreenshotState.cardKind !== "ref") {
        shot.captureFailures.push("synthetic book card did not settle before capture");
      }
      if (!probe.panels.some((row) => row.kind === "chapters" && row.expanded && row.text.includes("The Long One"))) {
        shot.captureFailures.push("open Chapters cabinet is missing synthetic book content");
      }
      if (feature === "prefers-reduced-motion" && !probe.reducedMotion) shot.captureFailures.push("reduced motion emulation did not apply");
      if (feature === "forced-colors" && !probe.forcedColors) shot.captureFailures.push("forced colors emulation did not apply");
      shot.visualVerdict = "pending visual review";
      report.screenshots.push(shot);
      await client.call("Emulation.setEmulatedMedia", { media: "screen", features: [] });
    }
    await client.evaluate(`app.plugins.disablePlugin(${JSON.stringify(PLUGIN_ID)})`);
    await openAndProbe(client, lib.PATHS.bookRef, "live");
    probe = await settleProbe(client, (value) => value?.path === lib.PATHS.bookRef
      && value.callouts?.some((row) => row.kind === "chapters" && row.visible),
    "native chapters callout restored after plugin disable", 7_000);
    const bookOffShot = await shared.capture(client, outDir, "book-live-light-wide-plugin-off", 1400, "light", "plugin off");
    bookOffShot.captureFailures = [];
    if (probe.stackPresent) bookOffShot.captureFailures.push("disabled plugin left a cabinet stack mounted");
    if (!probe.callouts?.some((row) => row.kind === "chapters" && row.visible)) {
      bookOffShot.captureFailures.push("stored Chapters callout is not visible with the plugin disabled");
    }
    bookOffShot.visualVerdict = "pending visual review";
    report.screenshots.push(bookOffShot);
    check("book-plugin-off-restores-stored-chapters", bookOffShot.captureFailures.length === 0, {
      stackPresent: probe.stackPresent,
      chaptersCallout: probe.callouts?.find((row) => row.kind === "chapters") || null,
    });
    // Source mode fails open: the stored catalogs show as the note's bytes,
    // with no card or cabinet stack.
    await shared.setViewport(client, 1400);
    await shared.setTheme(client, "light");
    await openAndProbe(client, lib.PATHS.area, "source");
    probe = await refreshProbe(client);
    {
      const shot = await shared.capture(client, outDir, "area-source-light-wide", 1400, "light", "source");
      shot.captureFailures = [];
      if (probe.mode !== "source") shot.captureFailures.push(`expected Source mode, got ${probe.mode}`);
      if (probe.stackPresent) shot.captureFailures.push("Source mode mounted a cabinet stack");
      if (!probe.headings.some((row) => row.text.includes("## Projects") && row.visible)) {
        shot.captureFailures.push("stored ## Projects section is not visible in Source mode");
      }
      shot.visualVerdict = "pending visual review";
      report.screenshots.push(shot);
    }
    const needs = lib.screenshotNeeds();
    const names = new Set(report.screenshots.map((row) => row.name));
    const missingShots = needs.filter((name) => !names.has(name));
    check("screenshot-matrix-captured", missingShots.length === 0 && report.screenshots.every((row) => row.captureFailures.length === 0), {
      expected: needs.length, actual: report.screenshots.length, missingShots,
      captureFailures: report.screenshots.filter((row) => row.captureFailures.length).map((row) => ({ name: row.name, failures: row.captureFailures })),
    });
    }
    check("no-runtime-exceptions", report.consoleExceptions.length === 0, report.consoleExceptions);
    check("no-console-errors", report.consoleErrors.length === 0, report.consoleErrors);
    report.bobSpawns = readLog(logPath);
    const markdownAfter = shared.markdownFilesHash(vault);
    check("scratch-markdown-unchanged", JSON.stringify(protectedHashes) === JSON.stringify(markdownAfter), { before: protectedHashes, after: markdownAfter });
    if (args.reloadLoop) {
      report.verdict = report.checks.every((row) => row.status === "pass") ? "GO-RELOAD-LOOP" : "NO-GO";
      successful = report.verdict === "GO-RELOAD-LOOP";
    } else {
      report.visualReview = { status: "pending", instruction: "Inspect every PNG, then mark each screenshot visualVerdict pass in the retained report." };
      report.verdict = report.checks.every((row) => row.status === "pass") ? "GO-PENDING-VISUAL-REVIEW" : "NO-GO";
      successful = report.verdict === "GO-PENDING-VISUAL-REVIEW";
    }
  } catch (error) {
    report.error = error?.stack || String(error);
    check("runner-error", false, String(error?.message || error));
    if (client) {
      try { report.screenshots.push(await shared.capture(client, outDir, "cabinets-runner-failure", 1400, "light", "failure")); } catch (_) {}
    }
  } finally {
    report.finishedAt = new Date().toISOString();
    if (client) client.close();
    let terminationRequested = null;
    let exitObserved = Boolean(child && (child.exitCode !== null || child.signalCode !== null));
    if (child && child.exitCode == null) {
      try { child.kill("SIGTERM"); terminationRequested = "SIGTERM"; } catch (_) {}
      exitObserved = await waitForChildExit(child, 1_000);
      if (!exitObserved && child.exitCode == null && child.signalCode == null) {
        try { child.kill("SIGKILL"); terminationRequested = "SIGKILL"; } catch (_) {}
        exitObserved = await waitForChildExit(child, 1_000);
      }
    }
    report.obsidianProcess = {
      ...(report.obsidianProcess || {}),
      pid: child?.pid ?? report.obsidianProcess?.pid ?? null,
      executable,
      profile,
      exitCode: child?.exitCode ?? null,
      signalCode: child?.signalCode ?? null,
      stdout: childStdout || null,
      stderr: childStderr || null,
      terminationRequested,
      exitObserved,
    };
    const profileLog = path.join(profile, "obsidian.log");
    report.obsidianProcess.startupLog = fs.existsSync(profileLog)
      ? fs.readFileSync(profileLog, "utf8").slice(-12_000) : null;
    writeStartupDiagnostics(path.dirname(reportPath), profile, report.obsidianProcess, logPath);
    report.assertionCounts = report.checks.reduce((counts, row) => {
      counts[row.status] = (counts[row.status] || 0) + 1;
      return counts;
    }, {});
    report.scratchPreserved = Boolean(scratchLifecycle.keepEverythingFromEnv() || !successful);
    fs.mkdirSync(path.dirname(reportPath), { recursive: true });
    fs.writeFileSync(reportPath, JSON.stringify(report, null, 2) + "\n");
    scratchLifecycle.finishScratch(scratchRun, { success: successful });
  }
  process.stdout.write(`${report.verdict} Cabinets acceptance (${JSON.stringify(report.assertionCounts)}, ${report.screenshots.length} screenshots)\n`);
  process.stdout.write(`Report: ${reportPath}\nScreenshots: ${outDir}\n`);
  for (const row of report.checks.filter((item) => item.status === "fail")) process.stderr.write(`- ${row.name}: ${JSON.stringify(row.detail)}\n`);
  if (!successful) process.exitCode = 1;
  return report;
}

async function main(argv) {
  let args;
  try { args = lib.parseArgs(argv); }
  catch (error) { process.stderr.write(String(error.message || error) + "\n" + lib.HELP_TEXT + "\n"); process.exitCode = 2; return; }
  if (args.help) { process.stdout.write(lib.HELP_TEXT + "\n"); return; }
  if (args.selfTest) {
    try {
      lib.selfTest();
      new Function("return " + PROBE_SOURCE);
      process.stdout.write("offline self-test complete (synthetic fixtures and probes; no Obsidian launched)\n");
    } catch (error) { process.stderr.write(String(error.stack || error) + "\n"); process.exitCode = 1; }
    return;
  }
  try { await run(args); }
  catch (error) { process.stderr.write(String(error.stack || error) + "\n"); process.exitCode = error?.exitCode || 1; }
}

if (require.main === module) void main(process.argv.slice(2));
module.exports = {
  FIXTURE_BOB_REPORTS, PROBE_SOURCE, installVault, writeBobFixture, obsidianChildEnvironment,
  electronSocketTmpDir, CHROME_UNIX_SOCKET_LIMIT,
  cabinetProbeSource, cabinetHeadViewportSource, closeEditorSearch,
  parseArgs: lib.parseArgs, run,
};
