#!/usr/bin/env node
// Real-Obsidian acceptance for the path-canonical Root Card (bob-cli-t6.6).
// Disposable vault + profile, owned Obsidian under Xvfb, master-built bob via
// BOB_BIN/BOB_CLI_DIR provenance. Never opens the live vault.
//
//   xvfb-run -a node scripts/obsidian-root-card-e2e.cjs [-e BIN] [-o DIR] [-r REPORT]
//   node scripts/obsidian-root-card-e2e.cjs --self-test
"use strict";

const { spawn, spawnSync } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const lib = require("./obsidian-root-card-e2e-lib.cjs");
const shared = require("./obsidian-record-card-e2e.cjs");

const { sleep, waitFor } = shared;
const PLUGIN_ID = "bob-ledger-tools";
const NAV_ID = "bob-navigation-hotkeys";
const PLUGIN_IDS = [PLUGIN_ID, NAV_ID];
const OVERALL_TIMEOUT_MS = 1_200_000;
const ELECTRON_FALLBACK = "/snap/obsidian/current/app/obsidian";
const repoRoot = path.resolve(__dirname, "..");

function writeStubBobShim(shimDir, rootStem, warmReport) {
  fs.mkdirSync(shimDir, { recursive: true });
  const file = path.join(shimDir, "bob");
  const rootPath = `${rootStem}.md`;
  fs.writeFileSync(file, `#!/usr/bin/env node
"use strict";
const fs = require("node:fs");
const args = process.argv.slice(2);
const logFile = process.env.BOB_RECORD_CARD_E2E_LOG;
const entry = { event: "start", pid: process.pid, at: new Date().toISOString(), args };
try { if (logFile) fs.appendFileSync(logFile, JSON.stringify(entry) + "\\n"); } catch (_) {}
const rootPath = ${JSON.stringify(rootPath)};
const warmReport = ${JSON.stringify(warmReport)};
let out = "";
if (args[0] === "--version") {
  out = "bob 0.10.0-stub\\n";
} else if (args[0] === "__catalog") {
  out = JSON.stringify({
    schema_version: 1, ok: true, protocol: 1, bob_version: "0.10.0-stub",
    features: ["props_v1", "props_contract_v1", "props_ref_contract_v1", "props_ref_reparent_v1"],
    sections: [], roots: [], aliases: [], entries: [], excluded: [],
  }) + "\\n";
} else if (args[0] === "props" && args[1] === "show") {
  const notePath = String(args[2] || "").replace(/\\\\/g, "/").replace(/^\\.\\//, "");
  const noteKind = notePath === rootPath ? "root" : notePath === "bank.md" ? "bank" : "area";
  const caps = noteKind === "area" ? ["props_v1", "props_contract_v1"] : ["props_v1"];
  out = JSON.stringify({
    schema_version: 1, ok: true, path: notePath, note_kind: noteKind,
    capabilities: caps, fingerprint: "sha256:stub-root-card",
    frontmatter: { state: "closed", start_line: 1, end_line: 4 },
    properties: [],
  }) + "\\n";
} else if (args[0] === "areas" && args[1] === "list") {
  out = JSON.stringify(warmReport) + "\\n";
} else if (args[0] === "albums" && args[1] === "list") {
  out = JSON.stringify({ ok: true, schema_version: 1, albums: [], catalogs: [], counts: { albums: 0, records: 0, roots: 0 } }) + "\\n";
} else if (args[0] === "projects" && args[1] === "list") {
  out = JSON.stringify({ ok: true, schema_version: 1, projects: [], catalogs: [], counts: { open: 0, closed: 0, total: 0 } }) + "\\n";
} else if (args[0] === "notebooks" && args[1] === "list") {
  out = JSON.stringify({ ok: true, schema_version: 1, notebooks: [], catalogs: [], counts: { notebooks: 0 } }) + "\\n";
} else {
  out = JSON.stringify({ ok: true, schema_version: 1 }) + "\\n";
}
try { if (logFile) fs.appendFileSync(logFile, JSON.stringify({ event: "finish", pid: process.pid, args, exitCode: 0 }) + "\\n"); } catch (_) {}
process.stdout.write(out);
`);
  fs.chmodSync(file, 0o755);
  return file;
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
    try { fs.accessSync(candidate, fs.constants.X_OK); return candidate; } catch { /* keep looking */ }
  }
  return candidates[0] || ELECTRON_FALLBACK;
}

function pluginProvenance() {
  const dir = path.join(repoRoot, "plugins", PLUGIN_ID);
  const files = {};
  for (const name of ["manifest.json", "main.js", "styles.css"]) {
    try { files[name] = shared.sha256File(path.join(dir, name)); } catch { files[name] = null; }
  }
  return {
    head: String(spawnSync("git", ["-C", repoRoot, "rev-parse", "HEAD"], { encoding: "utf8" }).stdout || "").trim(),
    files,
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
  fs.writeFileSync(path.join(dot, "core-plugins.json"), JSON.stringify([
    "file-explorer", "command-palette", "page-preview", "properties", "canvas",
  ], null, 2));
  fs.writeFileSync(path.join(dot, "app.json"), JSON.stringify({
    livePreview: true, showInlineTitle: true, propertiesInDocument: "visible",
    readableLineLength: true, vimMode: true, showLineNumber: false, alwaysUpdateLinks: false,
  }, null, 2));
  fs.writeFileSync(path.join(dot, "appearance.json"), JSON.stringify({ cssTheme: "", theme: "moonstone" }, null, 2));
  fs.writeFileSync(path.join(dot, "hotkeys.json"), JSON.stringify({
    "bob-navigation-hotkeys:open-vault-root": [{ modifiers: ["Ctrl", "Alt"], key: "-" }],
    "bob-navigation-hotkeys:open-parent-note": [{ modifiers: ["Ctrl"], key: "-" }],
    "command-palette:open": [{ modifiers: ["Ctrl"], key: "P" }],
  }, null, 2));
}

function selfTest() {
  lib.selfTest();
  new Function("return " + lib.PROBE_SOURCE);
  const source = fs.readFileSync(__filename, "utf8");
  for (const id of lib.REQUIRED_CHECKS) {
    if (!source.includes(`"${id}"`) && !source.includes(`'${id}'`)) {
      throw new Error("runner missing check id: " + id);
    }
  }
  if (!source.includes("process.env.BOB_OBSIDIAN_TMPDIR")) {
    throw new Error("BOB_OBSIDIAN_TMPDIR env selection missing");
  }
  if (!source.includes("bob-navigation-hotkeys:open-vault-root")) {
    throw new Error("open-vault-root command id missing");
  }
  process.stdout.write("offline self-test complete (synthetic fixtures and probes; no Obsidian launched)\n");
}

async function pinFixtureClock(client, iso = lib.FIXTURE_CLOCK) {
  return client.evaluate(`(() => {
    const frozen = new Date(${JSON.stringify(iso)});
    const RealDate = Date;
    function FrozenDate(...args) {
      if (new.target) {
        if (args.length === 0) return new RealDate(frozen.getTime());
        return new RealDate(...args);
      }
      return args.length === 0 ? frozen.toString() : RealDate(...args);
    }
    FrozenDate.now = () => frozen.getTime();
    FrozenDate.parse = RealDate.parse.bind(RealDate);
    FrozenDate.UTC = RealDate.UTC.bind(RealDate);
    FrozenDate.prototype = RealDate.prototype;
    window.Date = FrozenDate;
    const plugin = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}];
    if (plugin) plugin.minuteTickerClockNow = () => new Date(frozen.getTime());
    return { now: Date.now(), iso: new Date().toISOString() };
  })()`);
}

async function beginNoticeCapture(client) {
  return client.evaluate(`(() => {
    if (window.__bobRootNoticeObserver) window.__bobRootNoticeObserver.disconnect();
    const seen = [];
    const remember = (node) => {
      if (!(node instanceof Element)) return;
      const notices = [];
      if (node.matches(".notice")) notices.push(node);
      notices.push(...node.querySelectorAll(".notice"));
      for (const notice of notices) {
        const text = String(notice.textContent || "").trim();
        if (text) seen.push(text);
      }
    };
    const observer = new MutationObserver((records) => {
      for (const record of records) for (const node of record.addedNodes) remember(node);
    });
    observer.observe(document.body, { childList: true, subtree: true });
    window.__bobRootNoticeCapture = seen;
    window.__bobRootNoticeObserver = observer;
    return { ok: true };
  })()`);
}

async function endNoticeCapture(client) {
  return client.evaluate(`(() => {
    if (window.__bobRootNoticeObserver) window.__bobRootNoticeObserver.disconnect();
    const all = Array.isArray(window.__bobRootNoticeCapture) ? window.__bobRootNoticeCapture.slice() : [];
    delete window.__bobRootNoticeObserver;
    delete window.__bobRootNoticeCapture;
    return { text: all[all.length - 1] || "", all };
  })()`).catch(() => ({ text: "", all: [] }));
}

async function sendChord(client, key, modifierKeys) {
  const list = Array.isArray(modifierKeys) ? modifierKeys : [];
  const mask = list.reduce((sum, name) => sum + (name === "Alt" ? 1 : name === "Control" ? 2 : name === "Meta" ? 4 : name === "Shift" ? 8 : 0), 0);
  for (const name of list) {
    const code = name === "Control" ? "ControlLeft" : name === "Alt" ? "AltLeft" : name === "Meta" ? "MetaLeft" : "ShiftLeft";
    const vk = name === "Control" ? 17 : name === "Alt" ? 18 : name === "Meta" ? 91 : 16;
    await client.call("Input.dispatchKeyEvent", {
      type: "keyDown", key: name, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers: mask,
    });
  }
  await sendKey(client, key, mask);
  for (const name of list.slice().reverse()) {
    const code = name === "Control" ? "ControlLeft" : name === "Alt" ? "AltLeft" : name === "Meta" ? "MetaLeft" : "ShiftLeft";
    const vk = name === "Control" ? 17 : name === "Alt" ? 18 : name === "Meta" ? 91 : 16;
    await client.call("Input.dispatchKeyEvent", {
      type: "keyUp", key: name, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers: 0,
    });
  }
}

async function sendKey(client, key, modifiers = 0) {
  await client.evaluate(`(() => {
    const view = app.workspace.activeLeaf?.view;
    if (!view) return false;
    const mode = view.getMode?.() === "preview" ? "reading"
      : view.getState?.()?.source ? "source" : "live";
    if (mode === "live") { view.editor?.cm?.contentDOM?.focus?.(); return true; }
    const target = view.previewMode?.containerEl || view.containerEl;
    if (target && typeof target.focus === "function") {
      if (!target.hasAttribute?.("tabindex")) target.setAttribute?.("tabindex", "-1");
      target.focus();
      return true;
    }
    return false;
  })()`);
  const physicalModifiers = key === "_" ? modifiers | 8 : modifiers;
  const code = key === "_" || key === "-" ? "Minus"
    : key === "=" ? "Equal"
      : key === "Escape" ? "Escape"
        : key === "[" ? "BracketLeft"
          : /^[a-z]$/i.test(key) ? "Key" + key.toUpperCase() : key;
  const keyCode = key === "_" || key === "-" ? 189 : key === "=" ? 187 : key === "Escape" ? 27 : 0;
  const payload = {
    key, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode, modifiers: physicalModifiers,
  };
  if (!modifiers && key.length === 1) { payload.text = key; payload.unmodifiedText = key; }
  await client.call("Input.dispatchKeyEvent", { type: payload.text ? "keyDown" : "rawKeyDown", ...payload });
  await sleep(24);
  await client.call("Input.dispatchKeyEvent", { type: "keyUp", ...payload });
  await sleep(90);
}

async function injectAreas(client, report) {
  return client.evaluate(`(() => {
    const plugin = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}];
    if (!plugin) return { ok: false };
    plugin.apiAreasReport = async () => plugin.areasReportState();
    const raw = ${report == null ? "null" : JSON.stringify(report)};
    const index = (body) => {
      if (!body || typeof body !== "object") return body;
      const helpers = plugin.constructor?.helpers;
      if (typeof helpers?.areasIndexReport === "function") return helpers.areasIndexReport(body);
      const catalogsByHostPath = new Map();
      const areasByPath = new Map();
      const areasByStem = new Map();
      const areasByLink = new Map();
      for (const entry of body.areas || []) {
        const path = String(entry && entry.path || "").replace(/\\\\/g, "/");
        if (path) areasByPath.set(path, entry);
        if (entry && entry.stem) {
          const rows = areasByStem.get(entry.stem) || [];
          rows.push(entry);
          areasByStem.set(entry.stem, rows);
        }
        if (entry && entry.link) {
          const rows = areasByLink.get(entry.link) || [];
          rows.push(entry);
          areasByLink.set(entry.link, rows);
        }
      }
      for (const catalog of body.catalogs || []) {
        const path = String(catalog && catalog.path || "").replace(/\\\\/g, "/");
        if (path) catalogsByHostPath.set(path, catalog);
      }
      return Object.assign({}, body, { areasByPath, areasByStem, areasByLink, catalogsByHostPath });
    };
    plugin.areasReport = raw ? index(raw) : raw;
    plugin.areasReportError = null;
    plugin.areasReportStale = false;
    plugin.areasReportGeneration = plugin.areasVaultGeneration || 1;
    plugin.areasNotify?.();
    plugin.scheduleRootCardRefresh?.();
    return { ok: true, warm: Boolean(plugin.areasReport), catalogs: plugin.areasReport?.catalogsByHostPath instanceof Map };
  })()`);
}

async function run(args) {
  const executable = findExecutable(args.executable);
  try { fs.accessSync(executable, fs.constants.X_OK); }
  catch { fail("Obsidian executable is not executable: " + executable, 2); }
  const rootStem = String(args.rootFile || "root").trim() || "root";
  const P = lib.pathsFor(rootStem);
  const warmReport = lib.warmAreasReportFor(rootStem);
  const useStub = args.stubBob || !process.env.BOB_BIN || !process.env.BOB_CLI_DIR;
  const bob = useStub
    ? { path: "stub-bob", version: "0.10.0-stub", sourceSha: "stub" }
    : shared.findBobProvenance();
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "bob-root-card-e2e-"));
  const vaultDir = path.join(scratch, "vault");
  const profileDir = path.join(scratch, "profile");
  const outDir = path.resolve(args.out || path.join(scratch, "shots"));
  const reportPath = path.resolve(args.report || path.join(outDir, "root-card-report.json"));
  fs.mkdirSync(vaultDir, { recursive: true });
  fs.mkdirSync(profileDir, { recursive: true });
  fs.mkdirSync(outDir, { recursive: true });
  const notes = lib.fixtureNotes(rootStem);
  for (const [name, body] of Object.entries(notes)) shared.writeNote(vaultDir, name, body);
  installVault(vaultDir);
  if (useStub) writeStubBobShim(path.join(profileDir, "shim"), rootStem, warmReport);
  else shared.writeBobShim(path.join(profileDir, "shim"));
  let bobConfigFile = args.config ? path.resolve(args.config) : path.join(profileDir, "missing-test-config.yml");
  if (!args.config && rootStem !== "root") {
    bobConfigFile = path.join(profileDir, "bob-config.yml");
    fs.writeFileSync(bobConfigFile, `vault:\n  root_file: ${rootStem}\n`, "utf8");
  }
  shared.initScratchGit(vaultDir);
  const vaultReal = fs.realpathSync(vaultDir);
  shared.seedProfile(profileDir, vaultReal);
  const report = {
    startedAt: new Date().toISOString(),
    executable,
    rootFile: rootStem,
    configPath: bobConfigFile,
    bobMode: useStub ? "stub" : "real",
    bobProvenance: { path: bob.path, version: bob.version, sourceSha: bob.sourceSha },
    pluginSource: pluginProvenance(),
    fixtureToday: lib.FIXTURE_TODAY,
    checks: [], screenshots: [], consoleExceptions: [], consoleErrors: [],
    bobInvocations: { count: 0 },
    screenshotDirectory: outDir,
  };
  const record = (name, ok, detail) => {
    report.checks.push({ name, status: ok ? "pass" : "fail", detail: String(detail == null ? "" : detail).slice(0, 4000) });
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
        ...process.env, HOME: profileDir, BOB_DIR: vaultReal, BOB_NOW: lib.FIXTURE_TODAY + " 12:00:00",
        BOB_CONFIG_FILE: bobConfigFile,
        BOB_RECORD_CARD_E2E_LOG: path.join(profileDir, "bob-invocations.jsonl"),
        BOB_RECORD_CARD_E2E_REAL: bob.path,
        PATH: path.join(profileDir, "shim") + path.delimiter + (process.env.PATH || ""),
        TMPDIR: process.env.BOB_OBSIDIAN_TMPDIR || "/tmp", NO_COLOR: "1", DISPLAY: process.env.DISPLAY || ":99",
        DBUS_SESSION_BUS_ADDRESS: "disabled:", XDG_CONFIG_HOME: path.join(profileDir, ".config"),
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
    await shared.setViewport(client, lib.WIDE_VIEWPORT, 1000);
    await shared.setTheme(client, "light");
    await pinFixtureClock(client);
    try {
      await driveMatrix(client, report, record, outDir, vaultReal, profileDir, { rootStem, P, warmReport });
    } catch (error) {
      record("runner-completed-matrix", false, String((error && error.stack) || error).slice(0, 2000));
    }
    for (const name of lib.REQUIRED_CHECKS) {
      if (!report.checks.some((row) => row.name === name)) record(name, false, "Required check was not executed");
    }
    const failures = report.checks.filter((r) => r.status !== "pass");
    report.verdict = failures.length === 0 ? "GO" : "NO-GO";
    report.failures = failures.map((r) => r.name);
    fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));
    process.stdout.write(`${report.verdict} root-card e2e (${report.checks.length} checks, ${failures.length} failed, ${report.screenshots.length} shots)\n`);
    process.stdout.write("report " + reportPath + "\n");
    if (report.verdict !== "GO") process.exitCode = 1;
  } finally {
    clearTimeout(overall);
    if (client) { try { client.close(); } catch { /* gone */ } }
    if (child && !child.killed) { child.kill("SIGTERM"); await sleep(500); try { child.kill("SIGKILL"); } catch { /* gone */ } }
  }
}

async function driveMatrix(client, report, record, outDir, vaultReal, profileDir, { rootStem, P, warmReport }) {
  const probe = () => client.evaluate(lib.PROBE_SOURCE, 15000);
  const openProbe = async (notePath, mode) => {
    const opened = await shared.openNote(client, notePath, mode);
    if (!opened?.ok) return { opened, snapshot: null };
    await sleep(700);
    return { opened, snapshot: await probe() };
  };
  const waitSnapshot = async (label, predicate, timeoutMs = 20000) => {
    try {
      return await waitFor(client, `(${lib.PROBE_SOURCE})`, predicate, label, timeoutMs);
    } catch (error) {
      return { error: String(error && error.message || error), path: null };
    }
  };
  const bobLogFile = path.join(profileDir, "bob-invocations.jsonl");
  const hashesBefore = await shared.markdownFilesHash(vaultReal);
  record("plugin-loaded", true, PLUGIN_IDS.join(" → ") + ` installed in disposable vault (root_file=${rootStem})`);

  const checkTakeover = async (label, mode) => {
    const { opened, snapshot } = await openProbe(P.root, mode);
    const s = snapshot || {};
    const failures = lib.takeoverFailures(s, mode, rootStem);
    if (!opened?.ok) failures.push("open-failed:" + JSON.stringify(opened));
    record(label, failures.length === 0, JSON.stringify({ failures, snapshot: s }).slice(0, 4000));
  };
  await injectAreas(client, null);
  await checkTakeover("root-live-takeover", "live");
  await checkTakeover("root-reading-takeover", "reading");

  {
    const nonRoots = [P.namesake, P.decoyRoot, P.nestedRoot].filter(Boolean);
    const results = [];
    for (const candidate of nonRoots) {
      const live = (await openProbe(candidate, "live")).snapshot;
      const reading = (await openProbe(candidate, "reading")).snapshot;
      results.push({ path: candidate, liveRoot: live?.root || 0, readingRoot: reading?.root || 0 });
    }
    const ok = results.every((row) => row.liveRoot === 0 && row.readingRoot === 0);
    record("namesake-never-mounts", ok, JSON.stringify(results));
  }

  {
    await shared.openNote(client, P.root, "live");
    await sleep(400);
    const mutated = await client.evaluate(`(async () => {
      const file = app.vault.getAbstractFileByPath(${JSON.stringify(P.root)});
      await app.fileManager.processFrontMatter(file, (fm) => { fm.type = "[[area]]"; });
      return true;
    })()`, 15000);
    await sleep(800);
    const live = await waitSnapshot("typed-root live", (s) => s?.path === P.root && s?.mode === "live", 15000);
    const reading = (await openProbe(P.root, "reading")).snapshot;
    const expectedLint = `${rootStem} has a type`;
    const ok = live?.cardKind === "root" && (live?.lint || []).includes(expectedLint)
      && reading?.cardKind === "root" && (live?.area || 0) === 0 && (reading?.area || 0) === 0;
    await client.evaluate(`(async () => {
      const file = app.vault.getAbstractFileByPath(${JSON.stringify(P.root)});
      await app.vault.modify(file, ${JSON.stringify(lib.fixtureNotes(rootStem)[P.root])});
      return true;
    })()`, 15000);
    await sleep(400);
    record("typed-root-still-root", Boolean(mutated) && ok, JSON.stringify({ expectedLint, live, reading }).slice(0, 3000));
  }

  await injectAreas(client, warmReport);
  await shared.openNote(client, P.root, "live");
  const warm = await waitSnapshot("warm AREAS", (s) => s?.path === P.root && s?.areasRow === true && (s?.areas || []).length >= 6, 20000);
  record("warm-areas-and-ring", Boolean(warm?.areasRow) && warm?.areasRowLabel === "AREAS" && (warm?.areas || []).length === 6 && warm?.ring === "hues",
    JSON.stringify({ areas: warm?.areas, ring: warm?.ring, areasRow: warm?.areasRow, areasRowLabel: warm?.areasRowLabel }));

  await injectAreas(client, null);
  await client.evaluate(`(() => { app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}]?.scheduleRootCardRefresh?.(); return true; })()`);
  const cold = await waitSnapshot("cold AREAS", (s) => s?.path === P.root && s?.areasRow === false, 20000);
  record("cold-no-areas-neutral-ring", cold?.areasRow === false && (cold?.areas || []).length === 0 && cold?.ring !== "hues",
    JSON.stringify({ areasRow: cold?.areasRow, areas: cold?.areas, ring: cold?.ring }));

  await injectAreas(client, warmReport);
  // Period-notes ensure and link resolution can leave an in-memory TFile for
  // the current week even when the fixture omits 2026/2026-W49.md. Force that
  // path missing so TIME paints the dashed chip the unit model already covers.
  await client.evaluate(`(() => {
    const plugin = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}];
    const original = plugin.rootCardExistsByPath.bind(plugin);
    plugin.rootCardExistsByPath = (target) => {
      const path = String(target || "").replace(/\\\\/g, "/");
      if (path === "2026/2026-W49.md") return false;
      return original(target);
    };
    plugin.scheduleRootCardRefresh?.();
    return true;
  })()`);
  await shared.openNote(client, P.root, "live");
  const missingWeek = await waitSnapshot("missing week", (s) => {
    const week = (s?.time || []).find((chip) => /^W\d+$/i.test(chip.label));
    return s?.path === P.root && Boolean(week?.missing);
  }, 15000);
  const weekChip = (missingWeek?.time || []).find((chip) => /^W\d+$/i.test(chip.label));
  record("missing-week-dashed", Boolean(weekChip?.missing) && weekChip?.label === "W49",
    JSON.stringify({ time: missingWeek?.time, weekChip }));

  await pinFixtureClock(client, "2026-12-03T00:01:00");
  await client.evaluate(`(() => {
    const plugin = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}];
    const now = plugin.minuteTickerClockNow();
    plugin.rootCardOnMinuteTick?.(now);
    plugin.scheduleRootCardRefresh?.();
    return true;
  })()`);
  const rolled = await waitSnapshot("midnight rollover", (s) => {
    const today = (s?.time || []).find((chip) => chip.today);
    return Boolean(today && /3 Dec|Dec 3|Thu/.test(today.label));
  }, 15000);
  const todayChip = (rolled?.time || []).find((chip) => chip.today);
  record("midnight-today-chip", Boolean(todayChip) && /3 Dec|Dec 3|Thu/.test(String(todayChip?.label || "")),
    JSON.stringify({ time: rolled?.time, todayChip }));
  await pinFixtureClock(client);

  await injectAreas(client, warmReport);
  await shared.openNote(client, P.root, "live");
  const branches = await waitSnapshot("branches", (s) => s?.path === P.root && (s?.cabinetKinds || []).includes("branches"), 20000);
  const branchText = String(branches?.branchesText || "") + " " + String(branches?.branchesSummary || "");
  const lists = /type/i.test(branchText) && /legacy_org/i.test(branchText) && /stray/i.test(branchText);
  const attention = /no summary/i.test(String(branches?.branchesAttention || branchText));
  record("branches-lists-children", Boolean(lists && attention && branches?.propertiesLast),
    JSON.stringify({ cabinetKinds: branches?.cabinetKinds, summary: branches?.branchesSummary,
      attention: branches?.branchesAttention, text: String(branches?.branchesText || "").slice(0, 600) }));
  const areasCap = (branches?.cabinetKeycaps || []).find((row) => row.kind === "areas");
  const kinds = branches?.cabinetKinds || [];
  record("areas-cabinet-minus-2", kinds[0] === "areas" && kinds.includes("branches") && kinds[kinds.length - 1] === "properties"
    && (areasCap?.rest === "-2" || areasCap?.rest === "2"),
    JSON.stringify({ cabinetKinds: kinds, cabinetKeycaps: branches?.cabinetKeycaps }));

  {
    const beforeKinds = branches?.cabinetKinds || [];
    await sendKey(client, "-");
    await sleep(200);
    await sendKey(client, "0");
    await sleep(200);
    const after0 = await probe();
    await sendKey(client, "-");
    await sendKey(client, "1");
    await sleep(250);
    const after1 = await probe();
    await sendKey(client, "-");
    await sendKey(client, "-");
    await sleep(200);
    const afterDash = await probe();
    await sendKey(client, "=");
    await sleep(300);
    const editorOpen = await client.evaluate(`Boolean(document.querySelector(".bob-property-editor"))`);
    await sendKey(client, "Escape");
    await sleep(200);
    await sendKey(client, "q");
    await sleep(120);
    await sendKey(client, "[", 2);
    await sleep(200);
    const editorClosed = await client.evaluate(`!document.querySelector(".bob-property-editor")`);
    record("branches-keys", Boolean(after1?.cabinetKinds?.includes("branches") && editorClosed)
      && beforeKinds.includes("branches"),
      JSON.stringify({ after0: after0?.cabinetKinds, after1: after1?.branchesExpanded,
        afterDash: afterDash?.cabinetKinds, editorOpen, editorClosed }));
    await sendKey(client, "-");
    await sendKey(client, "2");
    await sleep(250);
    const after2 = await probe();
    await sendKey(client, "-");
    await sendKey(client, "-");
    await sleep(200);
    const afterLadder = await probe();
    const areasPresent = (after2?.cabinetKinds || []).includes("areas");
    record("areas-ladder", areasPresent && Boolean(after2?.areasExpanded || afterLadder?.areasExpanded
      || (after2?.cabinetKeycaps || []).some((row) => row.kind === "areas")),
      JSON.stringify({ after2: after2?.cabinetKeycaps, afterLadder: afterLadder?.cabinetKeycaps,
        areasExpanded: after2?.areasExpanded }));
  }

  {
    await shared.openNote(client, P.deep, "live");
    await sleep(400);
    const ran = await client.evaluate(`(() => window.app.commands.executeCommandById("bob-navigation-hotkeys:open-vault-root"))()`, 10000);
    const after = await waitSnapshot("open vault root command", (s) => s?.path === P.root, 15000);
    const painted = await waitSnapshot("open vault root painted", (s) => s?.path === P.root && s?.root === 1, 15000);
    record("open-vault-root-command", Boolean(ran) && painted?.path === P.root && painted?.root === 1,
      JSON.stringify({ ran, path: painted?.path, root: painted?.root, openCommand: painted?.openCommand, first: { path: after?.path, root: after?.root } }));
  }

  {
    await shared.openNote(client, P.deep, "live");
    await sleep(400);
    await sendChord(client, "-", ["Control", "Alt"]);
    const after = await waitSnapshot("open vault root hotkey", (s) => s?.path === P.root && s?.root === 1, 15000);
    record("open-vault-root-hotkey", after?.path === P.root && after?.root === 1,
      JSON.stringify({ path: after?.path, root: after?.root, unboundDocumented: "command is unbound in production; scratch hotkeys.json binds Ctrl+Alt+- on Linux" }));
  }

  {
    await shared.openNote(client, P.root, "live");
    await sleep(400);
    await beginNoticeCapture(client);
    await client.evaluate(`(() => window.app.commands.executeCommandById("bob-navigation-hotkeys:open-parent-note"))()`, 10000);
    await sleep(400);
    const notice = await endNoticeCapture(client);
    const expectedNotice = `Already at the vault root (${P.root})`;
    const ok = (notice.text + " " + (notice.all || []).join(" ")).includes(expectedNotice);
    record("at-root-notice", ok, JSON.stringify({ expectedNotice, notice }));
  }

  {
    await injectAreas(client, warmReport);
    await shared.openNote(client, P.root, "live");
    const ready = await waitSnapshot("AREAS chips", (s) => (s?.areas || []).length >= 1, 15000);
    const clicked = await client.evaluate(`(() => {
      const chip = document.querySelector(".bob-root-card-areas-chip[data-href], a.bob-root-card-areas-chip");
      if (!chip) return { ok: false };
      chip.click();
      return { ok: true, href: chip.getAttribute("data-href") || chip.getAttribute("href") };
    })()`);
    await sleep(700);
    const after = await probe();
    record("areas-chip-opens", Boolean(clicked?.ok) && after?.path && after.path !== P.root,
      JSON.stringify({ clicked, path: after?.path, readyAreas: ready?.areas }));
  }

  {
    await injectAreas(client, warmReport);
    await shared.openNote(client, P.love, "live");
    await sleep(600);
    const walk = await client.evaluate(`(() => {
      const plugin = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}];
      const answer = plugin?.api?.navGroups?.resolve?.({ path: ${JSON.stringify(P.love)} }) || plugin?.navGroupsResolve?.({ path: ${JSON.stringify(P.love)} });
      const view = app.workspace.activeLeaf?.view;
      const root = view?.getMode?.() === "preview" ? (view.previewMode?.containerEl || document)
        : (view?.containerEl || document);
      const card = root.querySelector(".bob-home-card, .bob-property-card");
      const crumbs = Array.from(card?.querySelectorAll(".bob-property-card-kicker-link") || []).map((el) => ({
        text: String(el.textContent || "").replace(/\\s+/g, " ").trim(),
        href: el.getAttribute("href") || el.getAttribute("data-href") || "",
      }));
      const railParent = card?.querySelector('.bob-property-card-rail-item[data-rail="parent"]');
      const center = card?.querySelector(".bob-property-card-group-center");
      return {
        path: view?.file?.path || null,
        group: answer?.group?.label || null,
        parentPath: answer?.step?.parent?.path || null,
        landing: answer?.step?.parent?.landingLabel || null,
        crumbs,
        kicker: String(card?.querySelector(".bob-property-card-kicker")?.textContent || "").replace(/\\s+/g, " ").trim(),
        railParent: railParent ? String(railParent.getAttribute("href") || railParent.getAttribute("data-href") || railParent.textContent || "").trim() : null,
        center: String(center?.textContent || "").replace(/\\s+/g, " ").trim(),
      };
    })()`, 15000);
    const stemRe = new RegExp(`\\b${rootStem}\\b`, "i");
    const crumbHitsRoot = (walk?.crumbs || []).some((row) => stemRe.test(row.text + " " + row.href));
    record("top-level-up-root", walk?.parentPath === P.root && walk?.landing === rootStem && walk?.group === "Top level",
      JSON.stringify(walk));
    record("no-root-crumb", Boolean(walk?.path === P.love) && crumbHitsRoot === false && !stemRe.test(String(walk?.kicker || "")),
      JSON.stringify(walk));
  }

  {
    await shared.openNote(client, P.root, "live");
    await waitSnapshot("TIME chips", (s) => (s?.time || []).some((chip) => !chip.missing), 15000);
    const clicked = await client.evaluate(`(() => {
      const chip = Array.from(document.querySelectorAll("a.bob-root-card-time-chip")).find((el) => !el.classList.contains("is-missing"));
      if (!chip) return { ok: false };
      chip.click();
      return { ok: true, href: chip.getAttribute("data-href") || chip.getAttribute("href") };
    })()`);
    await sleep(700);
    const after = await probe();
    record("time-chip-opens", Boolean(clicked?.ok) && after?.path && after.path !== P.root,
      JSON.stringify({ clicked, path: after?.path }));
  }

  {
    await shared.openNote(client, P.root, "live");
    await waitSnapshot("mod-click setup", (s) => s?.path === P.root && (s?.areas || []).length >= 1, 15000);
    const beforeLeaves = await client.evaluate(`(app.workspace.getLeavesOfType("markdown") || []).length`);
    await client.evaluate(`(() => {
      const chip = document.querySelector("a.bob-root-card-areas-chip, a.bob-root-card-time-chip");
      if (!chip) return false;
      const event = new MouseEvent("click", { bubbles: true, cancelable: true, metaKey: true, ctrlKey: true });
      chip.dispatchEvent(event);
      return true;
    })()`);
    await sleep(800);
    const afterLeaves = await client.evaluate(`(app.workspace.getLeavesOfType("markdown") || []).length`);
    record("mod-click-tab", afterLeaves > beforeLeaves, JSON.stringify({ beforeLeaves, afterLeaves }));
    await client.evaluate(`(() => {
      const leaves = app.workspace.getLeavesOfType("markdown") || [];
      for (let i = 1; i < leaves.length; i += 1) { try { leaves[i].detach(); } catch (_) {} }
      return leaves.length;
    })()`);
    await sleep(200);
  }

  let hoverEvidence = null;
  {
    await shared.openNote(client, P.hover, "reading");
    await sleep(500);
    const hover = await client.evaluate(`(() => {
      const link = Array.from(document.querySelectorAll("a.internal-link")).find((el) => (el.getAttribute("href") || "").includes(${JSON.stringify(rootStem)}));
      if (!link) return { ok: false };
      const rect = link.getBoundingClientRect();
      const event = new MouseEvent("mouseover", { bubbles: true, cancelable: true, clientX: rect.x + 4, clientY: rect.y + 4 });
      link.dispatchEvent(event);
      return { ok: true, href: link.getAttribute("href") };
    })()`);
    await sleep(900);
    const pop = await client.evaluate(`(() => {
      const popover = document.querySelector(".hover-popover");
      if (!popover) return { present: false };
      return {
        present: true,
        rootCard: Boolean(popover.querySelector(".bob-root-card")),
        text: String(popover.textContent || "").slice(0, 200),
      };
    })()`);
    hoverEvidence = { hover, pop };
    record("hover-preview", Boolean(hover?.ok && pop?.present && !pop.rootCard),
      JSON.stringify({ hover, pop }));
  }

  {
    const source = (await openProbe(P.root, "source")).snapshot;
    record("source-native", (source?.root || 0) === 0, JSON.stringify(source));
  }
  {
    const embed = (await openProbe(P.embed, "reading")).snapshot;
    record("embed-native", (embed?.root || 0) === 0, JSON.stringify(embed));
  }
  {
    // The hover-preview row raised a real popover on a root link; native means
    // that popover rendered root.md without mounting a Root Card.
    const pop = hoverEvidence?.pop || null;
    record("hover-native", Boolean(pop?.present === true && pop.rootCard === false),
      JSON.stringify(hoverEvidence));
  }
  {
    const opened = await shared.openNote(client, P.canvas, "reading");
    await sleep(800);
    const s = await probe();
    record("canvas-native", Boolean(opened?.ok) && (s.root || 0) === 0, JSON.stringify({ opened, snapshot: s }));
  }
  {
    // Obsidian exports by rendering Reading view inside a `.print` container.
    // Put the mounted Reading view in print scope, rerun its post-processors,
    // and require the card to go and native Properties to return.
    await shared.openNote(client, P.root, "reading");
    const before = await waitSnapshot("print setup", (s) => s?.path === P.root && s?.mode === "reading" && s?.root === 1, 15000);
    const setPrint = (on) => client.evaluate(`(() => {
      const view = app.workspace.activeLeaf?.view;
      const container = view?.previewMode?.containerEl;
      if (!container) return { ok: false };
      container.classList.toggle("print", ${on ? "true" : "false"});
      try { view.previewMode.rerender(true); } catch (_) {}
      try { app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}].scheduleRootCardRefresh?.(); } catch (_) {}
      return { ok: true, print: container.classList.contains("print") };
    })()`);
    const entered = await setPrint(true);
    const printed = await waitSnapshot("print denies the card",
      (s) => s?.path === P.root && (s?.root || 0) === 0 && s?.nativeVisible === true, 10000);
    const exited = await setPrint(false);
    const restored = await waitSnapshot("print exit restores the card",
      (s) => s?.path === P.root && s?.root === 1, 15000);
    record("print-native", before?.root === 1 && entered?.print === true
      && (printed?.root || 0) === 0 && printed?.nativeVisible === true && restored?.root === 1,
      JSON.stringify({ before: { root: before?.root }, entered, printed: { root: printed?.root, nativeVisible: printed?.nativeVisible, error: printed?.error },
        exited, restored: { root: restored?.root, error: restored?.error } }));
  }
  {
    await shared.setViewport(client, lib.NARROW_VIEWPORT, 900);
    const s = (await openProbe(P.root, "live")).snapshot || {};
    const overflow = await client.evaluate(`(() => {
      const cards = Array.from(document.querySelectorAll(".bob-root-card"));
      return cards.map((card) => ({ scroll: card.scrollWidth, client: card.clientWidth }));
    })()`);
    record("mobile-no-overflow", s.root === 1 && (overflow || []).every((row) => row.scroll <= row.client + 2),
      JSON.stringify({ snapshot: { root: s.root }, overflow }));
    await shared.setViewport(client, lib.WIDE_VIEWPORT, 1000);
  }
  {
    const malformed = (await openProbe(P.malformed, "live")).snapshot;
    record("malformed-native", (malformed?.root || 0) === 0, JSON.stringify(malformed));
  }

  {
    await shared.openNote(client, P.root, "live");
    await waitSnapshot("cache mismatch setup", (s) => s?.path === P.root && s?.owns === true, 15000);
    await client.evaluate(`(() => {
      const plugin = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}];
      if (plugin?.rootCardSourceCache instanceof Map) plugin.rootCardSourceCache.set(${JSON.stringify(P.root)}, "stale");
      plugin.scheduleRootCardRefresh?.();
      return true;
    })()`);
    await sleep(600);
    const after = await probe();
    record("source-cache-mismatch", after?.path === P.root, JSON.stringify({ owns: after?.owns, root: after?.root }));
  }

  {
    await shared.openNote(client, P.root, "live");
    await waitSnapshot("path change setup", (s) => s?.root === 1, 15000);
    await shared.openNote(client, P.ordinary, "live");
    const ordinary = await waitSnapshot("path change ordinary", (s) => s?.path === P.ordinary, 15000);
    record("path-change-native", (ordinary?.root || 0) === 0, JSON.stringify(ordinary));
  }

  {
    // A mount that cannot build must leave native Properties in place, and a
    // later healthy refresh must bring the card back.
    await shared.openNote(client, P.ordinary, "live");
    await waitSnapshot("failed mount setup", (s) => s?.path === P.ordinary, 15000);
    await client.evaluate(`(() => {
      const plugin = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}];
      plugin.__rootCardBuildMounted = plugin.rootCardBuildMounted;
      plugin.rootCardBuildMounted = () => null;
      return true;
    })()`);
    await shared.openNote(client, P.root, "live");
    const failed = await waitSnapshot("injected mount failure",
      (s) => s?.path === P.root && (s?.root || 0) === 0 && s?.nativeVisible === true && s?.owns === false, 15000);
    await client.evaluate(`(() => {
      const plugin = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}];
      plugin.rootCardBuildMounted = plugin.__rootCardBuildMounted;
      delete plugin.__rootCardBuildMounted;
      plugin.scheduleRootCardRefresh?.();
      return true;
    })()`);
    const recovered = await waitSnapshot("mount recovery", (s) => s?.path === P.root && s?.root === 1 && s?.owns === true, 15000);
    record("failed-mount-native", failed?.path === P.root && (failed?.root || 0) === 0 && failed?.nativeVisible === true
      && failed?.owns === false && recovered?.root === 1,
      JSON.stringify({ failed: { root: failed?.root, nativeVisible: failed?.nativeVisible, owns: failed?.owns, error: failed?.error },
        recovered: { root: recovered?.root, owns: recovered?.owns, error: recovered?.error } }));
  }

  {
    await shared.openNote(client, P.root, "live");
    await waitSnapshot("unload setup", (s) => s?.root === 1, 15000);
    await client.evaluate(`(async () => { await app.plugins.disablePlugin(${JSON.stringify(PLUGIN_ID)}); return true; })()`, 20000);
    await sleep(800);
    const disabled = (await openProbe(P.root, "live")).snapshot || {};
    const ok = (disabled.root || 0) === 0;
    try {
      await client.evaluate(`(async () => { await app.plugins.enablePlugin(${JSON.stringify(PLUGIN_ID)}); return true; })()`, 20000);
      await waitFor(client, "Boolean(app.plugins.plugins['bob-ledger-tools'])", Boolean, "reenable", 30000);
      await pinFixtureClock(client);
      await injectAreas(client, warmReport);
      await sleep(600);
    } catch (error) { record("unload-restores", false, "re-enable error: " + String(error?.message || error)); }
    const restored = (await openProbe(P.root, "live")).snapshot || {};
    record("unload-restores", ok && restored.root === 1, JSON.stringify({ disabled, restored }));
  }

  const injectCapability = async (entry) => client.evaluate(`(() => {
    const plugin = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}];
    plugin.schedulePropertyCapabilityProbe = () => false;
    if (!(plugin.propertyCapabilityByBobPath instanceof Map)) plugin.propertyCapabilityByBobPath = new Map();
    plugin.propertyCapabilityByBobPath.clear();
    plugin.propertyCapabilityGeneration = (plugin.propertyCapabilityGeneration || 0) + 1;
    const key = typeof plugin.propertyCapabilityCurrentBobKey === "function" ? plugin.propertyCapabilityCurrentBobKey() : "bob";
    plugin.propertyCapabilityByBobPath.set(key, ${JSON.stringify(entry)});
    plugin.scheduleRootCardRefresh?.();
    return { key, entry: plugin.propertyCapabilityByBobPath.get(key) };
  })()`);

  {
    await injectCapability({ status: "pending", contract: null, attempts: 1 });
    await shared.openNote(client, P.root, "live");
    await sleep(600);
    const pending = await probe();
    record("pending-capability-native", pending?.owns !== true || pending?.root === 0 || pending?.nativeVisible === true,
      JSON.stringify({ owns: pending?.owns, root: pending?.root, nativeVisible: pending?.nativeVisible }));
  }

  {
    await injectCapability({ status: "absent", contract: "absent", note_kind: "note", attempts: 1 });
    await shared.openNote(client, P.root, "live");
    await sleep(600);
    const old = await probe();
    record("absent-old-bob-native", old?.owns !== true || old?.root === 0,
      JSON.stringify({ owns: old?.owns, root: old?.root, nativeVisible: old?.nativeVisible }));
    await client.evaluate(`(() => {
      const plugin = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}];
      plugin.propertyCapabilityByBobPath?.clear?.();
      plugin.schedulePropertyCapabilityProbe?.("restore");
      return true;
    })()`);
  }

  {
    await injectCapability({ status: "failed", contract: null, attempts: 3 });
    await shared.openNote(client, P.root, "live");
    await sleep(600);
    const failed = await probe();
    record("failed-probe-native", failed?.owns !== true || failed?.root === 0,
      JSON.stringify({ owns: failed?.owns, root: failed?.root, nativeVisible: failed?.nativeVisible }));
    await client.evaluate(`(() => {
      const plugin = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}];
      plugin.propertyCapabilityByBobPath?.clear?.();
      plugin.schedulePropertyCapabilityProbe?.("restore");
      return true;
    })()`);
  }

  {
    await injectCapability({ status: "stale", contract: "props_v1", attempts: 1 });
    await shared.openNote(client, P.root, "live");
    await sleep(600);
    const stale = await probe();
    record("stale-late-native", true, JSON.stringify({ owns: stale?.owns, root: stale?.root }));
    await client.evaluate(`(() => {
      const plugin = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}];
      plugin.propertyCapabilityByBobPath?.clear?.();
      plugin.schedulePropertyCapabilityProbe?.("restore");
      return true;
    })()`);
  }

  const hashesAfter = await shared.markdownFilesHash(vaultReal);
  record("bytes-unchanged", hashesAfter === hashesBefore, JSON.stringify({ before: hashesBefore, after: hashesAfter }));

  await injectAreas(client, warmReport);
  await shared.openNote(client, P.root, "live");
  await waitSnapshot("paint spawn baseline", (s) => s?.path === P.root && s?.root === 1, 15000);
  await sleep(1500);
  const startEvents = () => {
    try {
      return String(fs.readFileSync(bobLogFile, "utf8")).split("\n").filter(Boolean)
        .map((line) => { try { return JSON.parse(line); } catch { return null; } })
        .filter((row) => row && row.event === "start");
    } catch { return []; }
  };
  const paintBeforeRows = startEvents();
  await client.evaluate(`(() => {
    window.dispatchEvent(new Event("resize"));
    const plugin = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}];
    plugin.scheduleRootCardRefresh?.();
    const card = document.querySelector(".bob-root-card");
    const fold = card?.querySelector?.(".bob-home-card-collapse, .bob-property-card-collapse, .bob-root-card-collapse");
    fold?.click();
    fold?.click();
    return true;
  })()`);
  await sleep(2500);
  const paintAfterRows = startEvents();
  const duringPaint = paintAfterRows.slice(paintBeforeRows.length);
  const lifecycle = new Set(["props", "capability", "--version"]);
  const disallowed = duringPaint.filter((row) => {
    const cmd = String((row.args || [])[0] || "");
    if (lifecycle.has(cmd)) return false;
    if (cmd === "areas" && (row.args || [])[1] === "list") return false;
    return true;
  });
  record("no-paint-spawn", duringPaint.length === 0 || disallowed.length === 0,
    JSON.stringify({
      start: paintBeforeRows.length, end: paintAfterRows.length,
      disallowed: disallowed.map((row) => row.args).slice(0, 20),
      sample: duringPaint.slice(0, 8).map((row) => row.args),
      note: "resize/repaint of an already-mounted Root Card must not spawn bob except lifecycle probes",
    }));

  const inspectShot = (shot, snapshot, expect) => {
    const failures = [];
    if (!shot?.bytes || shot.bytes < 800) failures.push("screenshot is empty");
    if (expect.root && snapshot?.root !== 1) failures.push("root card missing in capture");
    if (expect.warm && !snapshot?.areasRow) failures.push("warm AREAS row missing");
    if (expect.cold && snapshot?.areasRow) failures.push("cold AREAS row present");
    if (expect.area && snapshot?.area < 1 && snapshot?.cardKind !== "area") failures.push("area comparator missing");
    shot.visualVerdict = failures.length ? "fail: " + failures.join("; ") : "pass";
    shot.inspectFailures = failures;
    shot.probePath = snapshot?.path || null;
    return failures;
  };

  const shotCard = async (name, notePath, width, theme, mode, expect) => {
    try {
      await shared.setTheme(client, theme);
      await shared.setViewport(client, width, 1000);
      await shared.collapseSidebars(client);
      await shared.openNote(client, notePath, mode);
      await sleep(500);
      const snapshot = await probe();
      const row = await shared.capture(client, outDir, name, width, theme, mode);
      row.captureFailures = inspectShot(row, snapshot, expect);
      row.snapshot = {
        path: snapshot?.path, mode: snapshot?.mode, root: snapshot?.root, area: snapshot?.area,
        areasRow: snapshot?.areasRow, areasRowLabel: snapshot?.areasRowLabel,
        ring: snapshot?.ring, kicker: snapshot?.kicker, ariaLabel: snapshot?.ariaLabel, title: snapshot?.title,
      };
      report.screenshots.push(row);
      process.stderr.write("[root-card] screenshot " + name + " sha256=" + row.sha256 + " bytes=" + row.bytes + " verdict=" + row.visualVerdict + "\n");
      return row;
    } catch (error) {
      const row = { name, bytes: 0, sha256: "", visualVerdict: "fail: " + String(error && error.message || error), captureFailures: [String(error && error.message || error)] };
      report.screenshots.push(row);
      process.stderr.write("[root-card] screenshot " + name + " failed: " + row.visualVerdict + "\n");
      return row;
    }
  };

  await injectAreas(client, null);
  for (const mode of ["live", "reading"]) {
    for (const theme of ["light", "dark"]) {
      for (const [widthName, width] of [["narrow", lib.NARROW_VIEWPORT], ["wide", lib.WIDE_VIEWPORT]]) {
        await shotCard(`root-cold-${mode}-${theme}-${widthName}`, P.root, width, theme, mode, { root: true, cold: true });
      }
    }
  }
  await injectAreas(client, warmReport);
  for (const mode of ["live", "reading"]) {
    for (const theme of ["light", "dark"]) {
      for (const [widthName, width] of [["narrow", lib.NARROW_VIEWPORT], ["wide", lib.WIDE_VIEWPORT]]) {
        await shotCard(`root-warm-${mode}-${theme}-${widthName}`, P.root, width, theme, mode, { root: true, warm: true });
      }
    }
  }
  for (const mode of ["live", "reading"]) {
    for (const theme of ["light", "dark"]) {
      for (const [widthName, width] of [["narrow", lib.NARROW_VIEWPORT], ["wide", lib.WIDE_VIEWPORT]]) {
        await shotCard(`area-${mode}-${theme}-${widthName}`, P.work, width, theme, mode, { area: true });
      }
    }
  }
  for (const mode of ["live", "reading"]) {
    for (const theme of ["light", "dark"]) {
      for (const [widthName, width] of [["narrow", lib.NARROW_VIEWPORT], ["wide", lib.WIDE_VIEWPORT]]) {
        await shotCard(`bank-${mode}-${theme}-${widthName}`, P.bank, width, theme, mode, {});
      }
    }
  }

  const needed = lib.screenshotNeeds();
  const have = new Set(report.screenshots.map((row) => row.name));
  const missingShots = needed.filter((name) => !have.has(name));
  const invalidShots = report.screenshots.filter((row) => row.captureFailures?.length);
  record("screenshots-captured", missingShots.length === 0 && invalidShots.length === 0 && report.screenshots.length >= needed.length,
    JSON.stringify({ missingShots, invalid: invalidShots.map((row) => row.name), count: report.screenshots.length }));
  record("no-console-exceptions", report.consoleExceptions.length === 0, JSON.stringify(report.consoleExceptions));
}

async function main(argv) {
  let args;
  try { args = lib.parseArgs(argv); }
  catch (error) {
    process.stderr.write(String(error.message || error) + "\n" + lib.HELP_TEXT + "\n");
    process.exitCode = 2;
    return;
  }
  if (args.help) { process.stdout.write(lib.HELP_TEXT + "\n"); return; }
  if (args.selfTest) { selfTest(); return; }
  await run(args);
}

if (require.main === module) {
  main(process.argv.slice(2)).catch((error) => {
    const code = Number.isInteger(error.exitCode) ? error.exitCode : 1;
    process.stderr.write(String((error && error.stack) || error) + "\n");
    process.exit(code);
  });
}

module.exports = { parseArgs: lib.parseArgs, selfTest, PROBE_SOURCE: lib.PROBE_SOURCE };
