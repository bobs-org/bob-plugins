#!/usr/bin/env node
// Real-Obsidian acceptance for safe reference reparent gestures (landing tale
// plan:202612/ref_reparent_real_acceptance_landing.md). Sibling to the Ref Card
// runner: reuses its isolated profile/vault, CDP and subprocess logging
// infrastructure, with reparent-specific flows alongside
// obsidian-ref-card-acceptance-e2e-flows.cjs.
"use strict";

const { spawn } = require("node:child_process");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const shared = require("./obsidian-record-card-e2e.cjs");
const flows = require("./obsidian-ref-reparent-acceptance-e2e-flows.cjs");

const REPO_ROOT = path.resolve(__dirname, "..");
const PLUGIN_ID = "bob-ledger-tools";
const PLUGIN_IDS = Object.freeze(["bob-ledger-tools", "bob-navigation-hotkeys", "task-status-cycler"]);
const ELECTRON_FALLBACK = "/snap/obsidian/current/app/obsidian";

function fixtureVaultPath(cliDir = process.env.BOB_CLI_DIR) {
  if (!cliDir || !String(cliDir).trim()) throw new Error("BOB_CLI_DIR is required to locate tests/fixtures/ref_tasks/vault");
  return path.resolve(cliDir, "tests", "fixtures", "ref_tasks", "vault");
}

function parseArgs(argv) {
  const args = { executable: null, out: null, report: null, selfTest: false, help: false };
  const values = Array.isArray(argv) ? argv.slice() : [];
  const value = (flag, label, index) => {
    const next = values[index];
    if (!next || next.startsWith("-")) throw new Error(flag + " requires a " + label + " value");
    return next;
  };
  for (let i = 0; i < values.length; i += 1) {
    const flag = values[i];
    if (flag === "-e" || flag === "--executable") args.executable = value(flag, "path", ++i);
    else if (flag === "-o" || flag === "--out") args.out = value(flag, "directory", ++i);
    else if (flag === "-r" || flag === "--report") args.report = value(flag, "path", ++i);
    else if (flag === "-s" || flag === "--self-test") args.selfTest = true;
    else if (flag === "-h" || flag === "--help") args.help = true;
    else throw new Error("Unknown argument: " + flag);
  }
  return args;
}

function acceptanceFixtureEntries(entries = {}) {
  const seeded = { ...entries };
  if (seeded["sase.md"] != null) {
    seeded["sase.md"] = String(seeded["sase.md"]).replace(/\n$/, "")
      + "\n\n- [ ] #task Walk-owned ordinary task [id:: reparent-ordinary] ^reparent-ordinary\n";
  }
  return Object.assign(seeded, {
    "ref/papers/live_sase.md": [
      "---", 'type: "[[ref]]"', "id: live_sase", "title: Live Sase", 'parent: "[[sase]]"', "status: ready", "---", "",
      "# Live Sase", "", "![[sase#^ref-live-sase]]", "", "Some notes.", "", "## Annotations", "",
      "- [h:: existing annotation] [page:: 2]", "",
    ].join("\n"),
    "ref/papers/live_bob.md": [
      "---", 'type: "[[ref]]"', "id: live_bob", "title: Live Bob", 'parent: "[[bob]]"', "status: ready", "---", "",
      "# Live Bob", "", "![[bob#^ref-live-bob]]", "", "## Other context", "", "![[sase#^orphan-bare]]", "",
    ].join("\n"),
    "ref/papers/frontmatter_owned.md": [
      "---", 'type: "[[ref]]"', "id: frontmatter_owned", "title: Frontmatter Owned", 'parent: "[[sase]]"', "status: ready", "---", "",
      "# Frontmatter Owned", "", "No reading task owns this residence.", "",
    ].join("\n"),
  });
}

function fixtureEntries(cliDir = process.env.BOB_CLI_DIR) {
  const entries = {};
  const fixtureVault = fixtureVaultPath(cliDir);
  const walk = (dir) => {
    for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, item.name);
      if (item.isDirectory()) walk(full);
      else if (item.isFile()) {
        const relative = path.relative(fixtureVault, full).split(path.sep).join("/");
        entries[relative] = fs.readFileSync(full);
      }
    }
  };
  walk(fixtureVault);
  return acceptanceFixtureEntries(entries);
}

function selfTest() {
  assert.ok(Array.isArray(flows.FLOW_NAMES) && flows.FLOW_NAMES.length === 6, "six reparent flows are registered");
  for (const name of [
    "hotkey-moves-reference-task-embed-parent-together",
    "managed-embed-keeps-pane-and-cursor",
    "lives-under-picker-layout-and-consequence",
    "yaml-offer-enter-moves-each-dismissal-restores",
    "old-binary-and-missing-ledger-never-write",
    "delayed-apply-dismissal-and-save-conflicts",
  ]) assert.ok(flows.FLOW_NAMES.includes(name), name);
  assert.equal(typeof flows.runFlows, "function");
  assert.equal(typeof shared.CdpClient, "function");
  assert.equal(typeof writeReparentBobShim, "function");
  assert.equal(fixtureVaultPath("/tmp/bob-cli"), path.join("/tmp/bob-cli", "tests", "fixtures", "ref_tasks", "vault"));
  assert.deepEqual(PLUGIN_IDS, ["bob-ledger-tools", "bob-navigation-hotkeys", "task-status-cycler"]);
  const seeded = acceptanceFixtureEntries({ "sase.md": "---\ntype: [[area]]\n---\n" });
  assert.ok(seeded["ref/papers/live_sase.md"].includes("^ref-live-sase"), "fixture seeds a managed reading-task embed");
  assert.ok(
    seeded["ref/papers/live_sase.md"].includes("# Live Sase\n\n![[sase#^ref-live-sase]]\n\nSome notes."),
    "the managed reading-task embed occupies its designated slot before authored prose",
  );
  assert.ok(seeded["ref/papers/frontmatter_owned.md"].includes('type: "[[ref]]"'), "fixture seeds a frontmatter-owned reference");
  assert.ok(seeded["sase.md"].includes("^reparent-ordinary"), "fixture seeds an ordinary walk task");
  assert.equal(seeded["2026/20261120.md"], undefined, "ordinary walk task has no duplicate daily-note copy");
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "bob-ref-reparent-shim-self-test-"));
  try {
    const shimPath = writeReparentBobShim(path.join(temp, "shim"), path.join(temp, "log.jsonl"), "/bin/true", path.join(temp, "flags"));
    const parsed = require("node:child_process").spawnSync(process.execPath, ["--check", shimPath], { encoding: "utf8" });
    assert.equal(parsed.status, 0, "reparent bob shim must parse: " + parsed.stderr);
    const source = fs.readFileSync(shimPath, "utf8");
    for (const marker of ["ref-reparent-delay-ms", "catalog-no-ref-reparent", "append({ event: 'start'", "append({ event: 'finish'"]) {
      assert.ok(source.includes(marker), "shim supports " + marker);
    }
    const vault = path.join(temp, "vault");
    fs.mkdirSync(vault, { recursive: true });
    const tasksSource = path.join(temp, "tasks-plugin");
    fs.mkdirSync(tasksSource, { recursive: true });
    fs.writeFileSync(path.join(tasksSource, "manifest.json"), JSON.stringify({ id: "obsidian-tasks-plugin", version: "test" }));
    fs.writeFileSync(path.join(tasksSource, "main.js"), "// tasks plugin fixture\n");
    fs.writeFileSync(path.join(tasksSource, "styles.css"), "/* tasks plugin fixture */\n");
    writePlugin(vault, { tasksPluginSource: tasksSource });
    const enabled = JSON.parse(fs.readFileSync(path.join(vault, ".obsidian", "community-plugins.json"), "utf8"));
    assert.deepEqual(enabled, [...PLUGIN_IDS, "obsidian-tasks-plugin"]);
    assert.ok(fs.existsSync(path.join(vault, ".obsidian", "plugins", "obsidian-tasks-plugin", "main.js")));
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(vault, ".obsidian", "plugins", "obsidian-tasks-plugin", "data.json"), "utf8")), {
      globalFilter: "#task", taskFormat: "dataview",
    });
    for (const id of PLUGIN_IDS) assert.ok(fs.existsSync(path.join(vault, ".obsidian", "plugins", id, "main.js")), id + " is installed");
  } finally { fs.rmSync(temp, { recursive: true, force: true }); }
  assert.throws(() => parseArgs(["--bogus"]), /Unknown argument/);
  assert.throws(() => parseArgs(["--out"]), /requires/);
  assert.doesNotThrow(() => parseArgs(["--self-test", "--out", "/tmp/reparent-evidence"]));
  return true;
}

function copyPluginFiles(sourceDir, targetDir) {
  fs.mkdirSync(targetDir, { recursive: true });
  for (const file of ["manifest.json", "main.js", "styles.css"]) {
    const source = path.join(sourceDir, file);
    if (fs.existsSync(source)) fs.copyFileSync(source, path.join(targetDir, file));
  }
}

function findTasksPluginSource() {
  const configured = process.env.BOB_E2E_TASKS_PLUGIN_DIR;
  const candidates = configured
    ? [path.resolve(configured)]
    : [
      path.join(os.homedir(), "bob", ".obsidian", "plugins", "obsidian-tasks-plugin"),
      "/home/bryan/bob/.obsidian/plugins/obsidian-tasks-plugin",
    ];
  for (const candidate of candidates) {
    if (fs.existsSync(path.join(candidate, "main.js")) && fs.existsSync(path.join(candidate, "manifest.json"))) {
      return candidate;
    }
  }
  if (configured) {
    throw new Error(`BOB_E2E_TASKS_PLUGIN_DIR does not contain main.js and manifest.json: ${path.resolve(configured)}`);
  }
  return null;
}

function writePlugin(vaultDir, { tasksPluginSource = null } = {}) {
  const obsidian = path.join(vaultDir, ".obsidian");
  for (const id of PLUGIN_IDS) {
    copyPluginFiles(path.join(REPO_ROOT, "plugins", id), path.join(obsidian, "plugins", id));
  }
  const enabledPlugins = [...PLUGIN_IDS];
  if (tasksPluginSource) {
    copyPluginFiles(tasksPluginSource, path.join(obsidian, "plugins", "obsidian-tasks-plugin"));
    enabledPlugins.push("obsidian-tasks-plugin");
  }
  fs.writeFileSync(path.join(obsidian, "community-plugins.json"), JSON.stringify(enabledPlugins, null, 2));
  fs.writeFileSync(path.join(obsidian, "core-plugins.json"), JSON.stringify([
    "file-explorer", "command-palette", "page-preview", "properties", "canvas",
  ], null, 2));
  const tasksPluginDir = path.join(obsidian, "plugins", "obsidian-tasks-plugin");
  fs.mkdirSync(tasksPluginDir, { recursive: true });
  fs.writeFileSync(path.join(tasksPluginDir, "data.json"), JSON.stringify({ globalFilter: "#task", taskFormat: "dataview" }, null, 2));
  fs.writeFileSync(path.join(obsidian, "app.json"), JSON.stringify({
    livePreview: true, showInlineTitle: true, propertiesInDocument: "visible", readableLineLength: true,
    vimMode: true, alwaysUpdateLinks: false,
  }, null, 2));
  return { enabledPlugins, tasksPluginSource };
}

function writeReparentBobShim(shimDir, logPath, realBob, flagDir) {
  fs.mkdirSync(shimDir, { recursive: true });
  fs.mkdirSync(flagDir, { recursive: true });
  const shim = path.join(shimDir, "bob");
  fs.writeFileSync(shim, `#!/usr/bin/env node
const fs = require("node:fs");
const { spawnSync } = require("node:child_process");
const args = process.argv.slice(2);
const real = ${JSON.stringify(realBob)};
const log = ${JSON.stringify(logPath)};
const flags = ${JSON.stringify(flagDir)};
const append = (row) => { try { fs.appendFileSync(log, JSON.stringify(row) + "\\n"); } catch (_) {} };
const has = (name) => fs.existsSync(flags + "/" + name);
const readNumber = (name) => Number(fs.readFileSync(flags + "/" + name, "utf8")) || 0;
const wait = (ms) => { if (ms > 0) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };
const inputAt = args.findIndex((arg, index) => (arg === "-i" || arg === "--input") && args[index + 1] === "-");
const input = inputAt >= 0 ? fs.readFileSync(0, "utf8") : undefined;
const reparent = args[0] === "ref" && args[1] === "reparent";
const catalog = args[0] === "__catalog" && args[1] === "--protocol" && args[2] === "1";
append({ event: 'start', at: new Date().toISOString(), pid: process.pid, args, cwd: process.cwd(), input });
if (reparent && has("ref-reparent-delay-ms")) wait(readNumber("ref-reparent-delay-ms"));
const result = spawnSync(real, args, { encoding: "utf8", env: process.env, input, timeout: 90000, maxBuffer: 32 * 1024 * 1024 });
let stdout = String(result.stdout || "");
if (catalog && has("catalog-no-ref-reparent") && result.status === 0) {
  try {
    const body = JSON.parse(stdout);
    if (Array.isArray(body.features)) body.features = body.features.filter((feature) => feature !== "props_ref_reparent_v1");
    stdout = JSON.stringify(body) + "\\n";
  } catch (_) {}
}
append({ event: 'finish', at: new Date().toISOString(), pid: process.pid, args, exitCode: result.status, signal: result.signal || null, stdout, stderr: String(result.stderr || "") });
if (stdout) process.stdout.write(stdout);
if (result.stderr) process.stderr.write(result.stderr);
process.exit(result.status == null ? 1 : result.status);
`);
  fs.chmodSync(shim, 0o755);
  return shim;
}

function sha256(bytes) {
  return crypto.createHash("sha256").update(bytes).digest("hex");
}

async function run(args) {
  const outDir = path.resolve(args.out || path.join(os.tmpdir(), "bob-ref-reparent-acceptance-" + crypto.randomBytes(4).toString("hex")));
  const reportPath = path.resolve(args.report || path.join(outDir, "ref-reparent-acceptance-report.json"));
  const report = {
    startedAt: new Date().toISOString(), profile: "ref-reparent", verdict: "NO-GO",
    checks: [], prerequisites: [], screenshots: [], consoleExceptions: [], consoleErrors: [],
    requiredScope: [...flows.FLOW_NAMES, "no-console-exceptions", "cli-invocations-recorded"],
    visualReview: "pending", visualVerdict: "pending", outDir, reportPath,
  };
  let scratch = "";
  let child = null;
  let client = null;
  const check = (name, ok, detail = null) => {
    report.checks.push({ name, status: ok ? "pass" : "fail", detail });
    if (!ok) process.stderr.write("[ref-reparent-acceptance] FAIL " + name + "\n");
  };
  try {
    fs.mkdirSync(outDir, { recursive: true });
    const bob = shared.findBobProvenance();
    report.bob = { path: bob.path, sha256: bob.sha256, version: bob.version, sourceSha: bob.sourceSha, checkout: bob.checkout };
    report.prerequisites.push({ name: "current-checkout-bob", status: "pass", detail: report.bob });
    const executable = args.executable || process.env.OBSIDIAN_BIN || ELECTRON_FALLBACK;
    fs.accessSync(executable, fs.constants.X_OK);
    report.executable = executable;
    const tasksPluginSource = findTasksPluginSource();
    if (!tasksPluginSource) throw new Error("Tasks plugin bundle is required for the ordinary review-walk acceptance flow; set BOB_E2E_TASKS_PLUGIN_DIR or install it in ~/bob/.obsidian/plugins/obsidian-tasks-plugin");
    const tasksPluginManifest = JSON.parse(fs.readFileSync(path.join(tasksPluginSource, "manifest.json"), "utf8"));
    report.prerequisites.push({ name: "obsidian-tasks-plugin", status: "pass", detail: {
      source: tasksPluginSource, version: tasksPluginManifest.version || null,
      mainJsSha256: sha256(fs.readFileSync(path.join(tasksPluginSource, "main.js"))),
    } });
    const entries = fixtureEntries();
    const gitSha = String(require("node:child_process").spawnSync("git", ["-C", REPO_ROOT, "rev-parse", "HEAD"], { encoding: "utf8" }).stdout || "").trim();
    report.plugin = {
      sourceSha: process.env.BOB_PLUGINS_SOURCE_SHA || gitSha,
      sourceTreeSha256: shared.hashSourceTree(REPO_ROOT),
      plugins: Object.fromEntries(PLUGIN_IDS.map((id) => {
        const dir = path.join(REPO_ROOT, "plugins", id);
        return [id, {
          version: JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8")).version,
          sourceTreeSha256: shared.hashSourceTree(dir),
          mainJsSha256: sha256(fs.readFileSync(path.join(dir, "main.js"))),
        }];
      })),
    };
    scratch = fs.mkdtempSync(path.join(os.tmpdir(), "bob-ref-reparent-acceptance-"));
    const vaultDir = path.join(scratch, "vault");
    const profileDir = path.join(scratch, "profile");
    const shimDir = path.join(profileDir, "shim");
    const bobLog = path.join(profileDir, "bob-invocations.jsonl");
    fs.mkdirSync(vaultDir, { recursive: true });
    fs.mkdirSync(profileDir, { recursive: true });
    for (const [name, content] of Object.entries(entries)) {
      const file = path.join(vaultDir, name);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, content);
    }
    writePlugin(vaultDir, { tasksPluginSource });
    const flagDir = path.join(profileDir, "flags");
    fs.mkdirSync(flagDir, { recursive: true });
    const shim = writeReparentBobShim(shimDir, bobLog, bob.path, flagDir);
    shared.initScratchGit(vaultDir);
    const vaultReal = fs.realpathSync(vaultDir);
    shared.seedProfile(profileDir, vaultReal);
    report.scratch = { root: scratch, vault: vaultReal, profile: profileDir };
    const appEnv = {
      ...process.env, HOME: profileDir, BOB_DIR: vaultReal, BOB_NOW: "2026-11-20 12:00:00",
      BOB_CONFIG_FILE: path.join(profileDir, "missing-test-config.yml"), TMPDIR: process.env.TMPDIR || "/tmp", NO_COLOR: "1",
    };
    const port = await shared.freePort();
    const processInfo = { pid: null, executable, debugPort: port, stderr: "" };
    report.obsidianProcess = processInfo;
    child = spawn(executable, [
      "--no-sandbox", "--user-data-dir=" + profileDir, "--remote-debugging-port=" + port,
      "--remote-allow-origins=http://127.0.0.1/*", vaultReal,
    ], {
      cwd: os.tmpdir(), stdio: ["ignore", "ignore", "pipe"],
      env: { ...appEnv, PATH: shimDir + path.delimiter + (process.env.PATH || "") },
    });
    processInfo.pid = child.pid || null;
    child.stderr.on("data", (chunk) => {
      processInfo.stderr = (processInfo.stderr + String(chunk)).slice(-12000);
    });
    child.on("error", (error) => { processInfo.error = String(error.message || error); });
    child.on("exit", (code, signal) => { processInfo.exit = { code, signal }; });
    try {
      client = (await shared.selectTarget(port, vaultReal, () => child && child.exitCode == null && !processInfo.error)).client;
    } catch (error) {
      throw new Error(`${error.message || error}; Obsidian launch details: ${JSON.stringify({ pid: processInfo.pid, debugPort: port })}`);
    }
    client.on("Runtime.exceptionThrown", (params) => {
      report.consoleExceptions.push({ text: params.exceptionDetails?.text || "" });
    });
    client.on("Runtime.consoleAPICalled", (params) => {
      if (params.type === "error") report.consoleErrors.push((params.args || []).map((arg) => arg.value ?? "").join(" ").slice(0, 1200));
    });
    await client.call("Runtime.enable");
    report.pluginStartup = await shared.trustCommunityPlugins(client);
    await shared.waitFor(client, `Boolean(app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}]) && Boolean(app.plugins.plugins["bob-navigation-hotkeys"]) && Boolean(app.plugins.plugins["task-status-cycler"]) && Boolean(app.plugins.plugins["obsidian-tasks-plugin"]) && app.workspace.layoutReady`, Boolean, "ledger, navigation, task status, and Tasks plugins startup", 45000);
    const capability = await shared.waitFor(client, `(() => {
      const plugin = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}];
      try { return plugin?.refReparentAvailability?.() || null; } catch (_) { return null; }
    })()`, (value) => value?.status === "confirmed" && value.available === true, "real props_ref_reparent_v1 catalog capability", 45000);
    report.capability = capability;
    await shared.collapseSidebars(client);
    const attempt = async (name, fn) => {
      try {
        const result = await fn();
        check(name, result?.ok === true, result);
      } catch (error) {
        check(name, false, { error: String(error?.stack || error) });
      }
    };
    await flows.runFlows({ client, shared, check, attempt, vaultReal, flagDir, bobLog, outDir, report, flows: flows.flows });
    check("no-console-exceptions", report.consoleExceptions.length === 0, report.consoleExceptions);
    const unexpectedErrors = report.consoleErrors.filter((text) => !/lib\/pdfjs\//.test(text));
    check("no-unexpected-console-errors", unexpectedErrors.length === 0, unexpectedErrors);
    check("cli-invocations-recorded", fs.existsSync(bobLog), { path: bobLog });
    report.bobInvocations = fs.existsSync(bobLog)
      ? fs.readFileSync(bobLog, "utf8").split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line))
      : [];
    report.visualReview = "pending";
    report.visualVerdict = "pending";
    report.verdict = report.checks.every((row) => row.status === "pass") ? "GO" : "NO-GO";
  } catch (error) {
    report.error = String(error.stack || error);
    report.summary = { verdict: "NO-GO", error: String(error.message || error) };
  } finally {
    if (client) client.close();
    if (child && child.exitCode == null) {
      try { child.kill("SIGTERM"); } catch (_) {}
      await shared.sleep(500);
      try { if (child.exitCode == null) child.kill("SIGKILL"); } catch (_) {}
    }
    try { fs.mkdirSync(path.dirname(reportPath), { recursive: true }); fs.writeFileSync(reportPath, JSON.stringify(report, null, 2) + "\n"); } catch (_) {}
  }
  process.stdout.write(JSON.stringify({ verdict: report.verdict, checks: report.checks.length }, null, 2) + "\n");
  process.stdout.write("report: " + reportPath + "\n");
  if (report.verdict !== "GO") process.exitCode = 1;
  return report;
}

const HELP = [
  "Usage: node scripts/obsidian-ref-reparent-acceptance-e2e.cjs [OPTIONS]",
  "",
  "Run safe reference reparent gestures in a disposable Obsidian profile/vault.",
  "Requires BOB_BIN and BOB_CLI_DIR for the current bob-cli checkout; use xvfb-run on Linux.",
  "",
  "  -e, --executable PATH   Obsidian Electron executable",
  "  -o, --out DIRECTORY    Save evidence here",
  "  -r, --report PATH      Write the structured JSON report here",
  "  -s, --self-test        Validate flows without launching apps",
  "  -h, --help             Print this help",
].join("\n");

async function main(argv) {
  let args;
  try { args = parseArgs(argv); }
  catch (error) { process.stderr.write(String(error.message || error) + "\n" + HELP + "\n"); process.exitCode = 2; return; }
  if (args.help) { process.stdout.write(HELP + "\n"); return; }
  if (args.selfTest) {
    try { selfTest(); process.stdout.write("offline reparent acceptance self-test complete (flows; no Obsidian launched)\n"); }
    catch (error) { process.stderr.write(String(error.stack || error) + "\n"); process.exitCode = 1; }
    return;
  }
  await run(args);
}

if (require.main === module) void main(process.argv.slice(2));
module.exports = { HELP, FLOW_NAMES: flows.FLOW_NAMES, PLUGIN_IDS, parseArgs, selfTest, run, fixtureEntries, fixtureVaultPath, acceptanceFixtureEntries, findTasksPluginSource, writePlugin, writeReparentBobShim };
