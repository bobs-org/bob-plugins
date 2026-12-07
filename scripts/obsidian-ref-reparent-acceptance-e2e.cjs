#!/usr/bin/env node
// Real-Obsidian acceptance for safe reference reparent gestures (landing tale
// plan:202612/ref_reparent_gestures_landing.md). Sibling to the Ref Card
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
const cardRunner = require("./obsidian-ref-card-acceptance-e2e.cjs");
const flows = require("./obsidian-ref-reparent-acceptance-e2e-flows.cjs");

const REPO_ROOT = path.resolve(__dirname, "..");
const PLUGIN_ID = "bob-ledger-tools";
const ELECTRON_FALLBACK = "/snap/obsidian/current/app/obsidian";
const FIXTURE_VAULT = path.resolve(__dirname, "..", "..", "..", "tests", "fixtures", "ref_tasks", "vault");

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

function fixtureEntries() {
  const entries = {};
  const walk = (dir) => {
    for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, item.name);
      if (item.isDirectory()) walk(full);
      else if (item.isFile()) {
        const relative = path.relative(FIXTURE_VAULT, full).split(path.sep).join("/");
        entries[relative] = fs.readFileSync(full);
      }
    }
  };
  walk(FIXTURE_VAULT);
  return entries;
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
  assert.equal(typeof cardRunner.writeBobShim, "function");
  assert.throws(() => parseArgs(["--bogus"]), /Unknown argument/);
  assert.throws(() => parseArgs(["--out"]), /requires/);
  assert.doesNotThrow(() => parseArgs(["--self-test", "--out", "/tmp/reparent-evidence"]));
  return true;
}

function writePlugin(vaultDir) {
  const obsidian = path.join(vaultDir, ".obsidian");
  const pluginDir = path.join(obsidian, "plugins", PLUGIN_ID);
  fs.mkdirSync(pluginDir, { recursive: true });
  for (const file of ["manifest.json", "main.js", "styles.css"]) {
    fs.copyFileSync(path.join(REPO_ROOT, "plugins", PLUGIN_ID, file), path.join(pluginDir, file));
  }
  fs.writeFileSync(path.join(obsidian, "community-plugins.json"), JSON.stringify([PLUGIN_ID], null, 2));
  fs.writeFileSync(path.join(obsidian, "core-plugins.json"), JSON.stringify([
    "file-explorer", "command-palette", "page-preview", "properties", "canvas",
  ], null, 2));
  fs.writeFileSync(path.join(obsidian, "app.json"), JSON.stringify({
    livePreview: true, showInlineTitle: true, propertiesInDocument: "visible", readableLineLength: true,
    vimMode: true, alwaysUpdateLinks: false,
  }, null, 2));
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
    const entries = fixtureEntries();
    const pluginDir = path.join(REPO_ROOT, "plugins", PLUGIN_ID);
    report.plugin = {
      version: JSON.parse(fs.readFileSync(path.join(pluginDir, "manifest.json"), "utf8")).version,
      sourceSha: String(require("node:child_process").spawnSync("git", ["-C", REPO_ROOT, "rev-parse", "HEAD"], { encoding: "utf8" }).stdout || "").trim(),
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
    writePlugin(vaultDir);
    const flagDir = path.join(profileDir, "flags");
    fs.mkdirSync(flagDir, { recursive: true });
    const shim = cardRunner.writeBobShim(shimDir, bobLog, bob.path, flagDir);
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
    await shared.waitFor(client, `Boolean(app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}]) && app.workspace.layoutReady`, Boolean, "reparent plugin startup", 45000);
    await shared.collapseSidebars(client);
    const attempt = async (name, fn) => {
      try {
        const result = await fn();
        check(name, result?.ok === true, result);
      } catch (error) {
        check(name, false, { error: String(error?.stack || error) });
      }
    };
    await flows.runFlows({ client, shared, check, attempt, vaultReal, flagDir, flows: flows.flows });
    check("no-console-exceptions", report.consoleExceptions.length === 0, report.consoleExceptions);
    const unexpectedErrors = report.consoleErrors.filter((text) => !/lib\/pdfjs\//.test(text));
    check("no-unexpected-console-errors", unexpectedErrors.length === 0, unexpectedErrors);
    check("cli-invocations-recorded", fs.existsSync(bobLog), { path: bobLog });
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
module.exports = { HELP, FLOW_NAMES: flows.FLOW_NAMES, parseArgs, selfTest, run, fixtureEntries };
