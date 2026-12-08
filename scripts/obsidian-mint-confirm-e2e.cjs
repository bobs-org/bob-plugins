#!/usr/bin/env node
// Real-Obsidian e2e for mint-confirm (bob-cli-vu.2): Ctrl+Shift+B on an
// id-less open task picking an ID'd prerequisite shows New block ID
// pre-filled with the SB mint. ↵ writes one undo group; Esc writes nothing.
// Isolated scratch vault + profile. Never opens the live vault.
//
//   xvfb-run -a node scripts/obsidian-mint-confirm-e2e.cjs [--out DIR] [-e PATH] [-r REPORT]
"use strict";

const assert = require("node:assert/strict");
const { spawn, spawnSync } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");

const repoRoot = path.resolve(__dirname, "..");
const startup = require("./obsidian-startup-smoke-lib.cjs");

const OVERALL_TIMEOUT_MS = 180_000;
const NOTE_PATH = "sase_blog.md";
const DEPENDENT = "Add support for a new tag that hides a note bullet from tracks.";
const TARGET = "Ship the mint-confirm prerequisite";
const TARGET_ID = "ship-mint-confirm";

const NOTE = [
  "# sase_blog",
  "",
  `- [ ] #task ${DEPENDENT}`,
  `- [ ] #task ${TARGET} ^${TARGET_ID}`,
  "",
].join("\n");

const TASKS_DATA = {
  globalFilter: "#task",
  taskFormat: "dataview",
  statusSettings: {
    coreStatuses: [
      { symbol: " ", name: "Ready", type: "TODO" },
      { symbol: "x", name: "Done", type: "DONE" },
    ],
    customStatuses: [
      { symbol: "*", name: "Next", type: "ON_HOLD" },
      { symbol: "?", name: "Blocked", type: "TODO" },
      { symbol: "/", name: "In Progress", type: "IN_PROGRESS" },
      { symbol: "-", name: "Canceled", type: "CANCELLED" },
    ],
  },
};

const HELP_TEXT = [
  "Usage: xvfb-run -a node scripts/obsidian-mint-confirm-e2e.cjs [OPTIONS]",
  "",
  "Drive Ctrl+Shift+B mint-confirm in an isolated scratch vault through CDP.",
  "Never opens the live vault.",
  "",
  "Options:",
  "  -e, --executable PATH   Obsidian executable (default: /snap/bin/obsidian)",
  "  -h, --help              Print this help and exit",
  "  -o, --out DIRECTORY     Screenshot output directory",
  "  -r, --report PATH       Write the structured JSON report to PATH",
  "  -s, --self-test         Run offline self-tests (no Obsidian needed)",
].join("\n");

function parseArgs(argv) {
  const args = { executable: null, help: false, out: null, report: null, selfTest: false };
  const list = Array.isArray(argv) ? argv.slice() : [];
  for (let index = 0; index < list.length; index += 1) {
    const token = list[index];
    if (token === "-e" || token === "--executable" || token === "--obsidian-bin") {
      const value = list[++index];
      if (!value || value.startsWith("-")) throw new Error("--executable requires a PATH value");
      args.executable = value;
    } else if (token === "-h" || token === "--help") {
      args.help = true;
    } else if (token === "-o" || token === "--out") {
      const value = list[++index];
      if (!value || value.startsWith("-")) throw new Error("--out requires a DIRECTORY value");
      args.out = value;
    } else if (token === "-r" || token === "--report") {
      const value = list[++index];
      if (!value || value.startsWith("-")) throw new Error("--report requires a PATH value");
      args.report = value;
    } else if (token === "-s" || token === "--self-test") {
      args.selfTest = true;
    } else {
      throw new Error(`Unknown argument: ${token}`);
    }
  }
  return args;
}

function findExecutable(override) {
  const candidates = [
    override,
    process.env.OBSIDIAN_BIN,
    "/snap/obsidian/current/app/obsidian",
    "/snap/bin/obsidian",
  ].filter(Boolean);
  for (const candidate of candidates) {
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      return candidate;
    } catch {
      // Keep looking.
    }
  }
  return candidates[0] || "/snap/bin/obsidian";
}

function probeExecutable(executable) {
  try {
    fs.accessSync(executable, fs.constants.X_OK);
  } catch {
    return { ok: false, reason: `Obsidian executable is not executable: ${executable}` };
  }
  const probed = spawnSync(executable, ["--help"], { encoding: "utf8", timeout: 20_000 });
  const combined = String((probed.stdout || "") + (probed.stderr || ""));
  if (/unable to find Obsidian/i.test(combined)) {
    return {
      ok: false,
      reason: `executable ${executable} is the Obsidian CLI shim, not the Electron app; pass the Electron binary with -e/--executable`,
    };
  }
  return { ok: true };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function expectedMint(helpers) {
  return helpers.mintDependentBlockId(`- [ ] #task ${DEPENDENT}`, new Set([TARGET_ID]));
}

function readExpectedPlugins() {
  const result = [];
  for (const entry of fs.readdirSync(path.join(repoRoot, "plugins"), { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const manifestPath = path.join(repoRoot, "plugins", entry.name, "manifest.json");
    if (!fs.existsSync(manifestPath)) continue;
    try {
      const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
      if (manifest && typeof manifest.id === "string" && typeof manifest.version === "string") {
        result.push({ id: manifest.id, version: manifest.version });
      }
    } catch {
      // Build gate owns malformed manifests.
    }
  }
  return result.sort((a, b) => a.id.localeCompare(b.id));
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
    : [path.join(os.homedir(), "bob", ".obsidian", "plugins", "obsidian-tasks-plugin")];
  for (const candidate of candidates) {
    if (fs.existsSync(path.join(candidate, "main.js")) && fs.existsSync(path.join(candidate, "manifest.json"))) {
      return candidate;
    }
  }
  return null;
}

function writeBobConfig(configHome) {
  const configPath = path.join(configHome, "bob", "config.yml");
  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  fs.writeFileSync(
    configPath,
    "properties:\n  - name: dependsOn\n    values: local_task_id\n",
  );
  return configPath;
}

function writeFixture(vaultDir) {
  fs.writeFileSync(path.join(vaultDir, NOTE_PATH), NOTE);
  const enabled = [];
  for (const plugin of readExpectedPlugins()) {
    copyPluginFiles(
      path.join(repoRoot, "plugins", plugin.id),
      path.join(vaultDir, ".obsidian", "plugins", plugin.id),
    );
    enabled.push(plugin.id);
  }
  const tasksSource = findTasksPluginSource();
  if (tasksSource) {
    copyPluginFiles(tasksSource, path.join(vaultDir, ".obsidian", "plugins", "obsidian-tasks-plugin"));
    enabled.push("obsidian-tasks-plugin");
    fs.writeFileSync(
      path.join(vaultDir, ".obsidian", "plugins", "obsidian-tasks-plugin", "data.json"),
      JSON.stringify(TASKS_DATA, null, 2),
    );
  }
  fs.mkdirSync(path.join(vaultDir, ".obsidian"), { recursive: true });
  fs.writeFileSync(path.join(vaultDir, ".obsidian", "community-plugins.json"), JSON.stringify(enabled, null, 2));
  fs.writeFileSync(
    path.join(vaultDir, ".obsidian", "app.json"),
    JSON.stringify({ livePreview: true, vimMode: false, showLineNumber: false }, null, 2),
  );
  return { note: NOTE_PATH, tasksPlugin: Boolean(tasksSource), enabled };
}

function seedProfileVault(profileDir, vaultRealPath) {
  const id = crypto.randomBytes(8).toString("hex");
  fs.mkdirSync(profileDir, { recursive: true });
  fs.writeFileSync(
    path.join(profileDir, "obsidian.json"),
    JSON.stringify({ vaults: { [id]: { path: vaultRealPath, ts: Date.now(), open: true } } }, null, 2),
  );
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => resolve(address.port));
    });
  });
}

class CdpClient {
  constructor(socket) {
    this.socket = socket;
    this.nextId = 1;
    this.pending = new Map();
    this.closed = false;
    socket.addEventListener("message", (event) => {
      let message;
      try { message = JSON.parse(event.data); } catch { return; }
      const pending = message.id && this.pending.get(message.id);
      if (!pending) return;
      this.pending.delete(message.id);
      clearTimeout(pending.timer);
      if (message.error) pending.reject(new Error(`${pending.method}: ${message.error.message || JSON.stringify(message.error)}`));
      else pending.resolve(message.result || {});
    });
    socket.addEventListener("close", () => {
      this.closed = true;
      for (const pending of this.pending.values()) {
        clearTimeout(pending.timer);
        pending.reject(new Error(`${pending.method}: CDP socket closed`));
      }
      this.pending.clear();
    });
  }

  static connect(endpoint) {
    const WebSocketClient = globalThis.WebSocket || require("undici").WebSocket;
    return startup.withTimeout(new Promise((resolve, reject) => {
      const socket = new WebSocketClient(endpoint);
      socket.addEventListener("open", () => resolve(new CdpClient(socket)), { once: true });
      socket.addEventListener("error", (event) => reject(new Error(event.message || "CDP connect failed")), { once: true });
    }), startup.CONNECT_TIMEOUT_MS, "CDP connect");
  }

  call(method, params, timeoutMs) {
    if (this.closed) return Promise.reject(new Error(`${method}: CDP socket is closed`));
    const id = this.nextId++;
    return startup.withTimeout(new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`${method} timed out`));
      }, timeoutMs || startup.RPC_TIMEOUT_MS);
      this.pending.set(id, { resolve, reject, method, timer });
      this.socket.send(JSON.stringify({ id, method, params: params || {} }));
    }), (timeoutMs || startup.RPC_TIMEOUT_MS) + 1000, method);
  }

  evaluate(expression, timeoutMs) {
    return this.call("Runtime.evaluate", {
      expression, awaitPromise: true, returnByValue: true, userGesture: true,
    }, timeoutMs).then((response) => {
      if (response.exceptionDetails) {
        const details = response.exceptionDetails;
        throw new Error((details.exception && details.exception.description) || details.text || "Runtime.evaluate failed");
      }
      return response.result && response.result.value;
    });
  }

  close() {
    try { this.socket.close(); } catch { /* already closed */ }
  }
}

const PICKER_PROBE = `(() => {
  const app = window.app;
  const nav = app && app.plugins && app.plugins.plugins && app.plugins.plugins["bob-navigation-hotkeys"];
  const picker = nav && nav.activeBulletPropertyPicker;
  const leaf = app && app.workspace && app.workspace.activeLeaf;
  const editor = leaf && leaf.view && leaf.view.editor;
  return {
    pickerOpen: Boolean(picker && picker.pickerOpen),
    stage: picker ? picker.stage : null,
    blockIdMode: picker ? picker.blockIdMode : null,
    inputValue: picker && picker.inputEl ? String(picker.inputEl.value || "") : "",
    subtitle: picker && picker.stage === "blockid" && picker.options && typeof picker.options.getSubtitle === "function"
      ? String(picker.options.getSubtitle() || "")
      : "",
    editorValue: editor && editor.getValue ? editor.getValue() : "",
    titles: Array.isArray(picker && picker.items)
      ? picker.items.map((entry) => entry && entry.displayText).filter(Boolean).slice(0, 20)
      : [],
  };
})()`;

async function selectOwnedTarget(port, fixtureRealPath, shouldStop) {
  const deadline = Date.now() + startup.CONNECT_TIMEOUT_MS * 2;
  let lastError = "";
  while (Date.now() < deadline) {
    if (shouldStop()) throw new Error("owned Obsidian process exited before the fixture window appeared");
    let pages = [];
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/list`);
      if (response.ok) pages = await response.json();
    } catch (error) {
      lastError = error.message || String(error);
    }
    for (const page of Array.isArray(pages) ? pages : []) {
      if (!page || page.type !== "page" || !page.webSocketDebuggerUrl) continue;
      let client = null;
      try {
        client = await CdpClient.connect(page.webSocketDebuggerUrl);
        const reported = await client.evaluate(`(() => {
          const adapter = window.app && window.app.vault && window.app.vault.adapter;
          return adapter && typeof adapter.basePath === "string" ? adapter.basePath : null;
        })()`, 5000);
        if (startup.verifyVaultPath(reported, fixtureRealPath)) return page;
      } catch (error) {
        lastError = error.message || String(error);
      } finally {
        client?.close();
      }
    }
    await sleep(300);
  }
  throw new Error(`no CDP page reports the scratch vault${lastError ? `: ${lastError}` : ""}`);
}

async function dismissTrustModal(client) {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const result = await client.evaluate(`(() => {
      const buttons = Array.from(document.querySelectorAll("button"));
      const trust = buttons.find((button) => /Trust author and enable plugins/i.test(button.textContent || ""));
      if (!trust) return false;
      trust.click();
      return true;
    })()`).catch(() => false);
    if (result) return;
    await sleep(200);
  }
}

async function waitFor(client, predicate, label, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    last = await client.evaluate(PICKER_PROBE).catch((error) => ({ error: error.message || String(error) }));
    if (predicate(last)) return last;
    await sleep(50);
  }
  throw new Error(`timed out waiting for ${label}: ${JSON.stringify(last)}`);
}

async function closePicker(client) {
  await client.evaluate(`(() => {
    const nav = window.app.plugins.plugins["bob-navigation-hotkeys"];
    const picker = nav && nav.activeBulletPropertyPicker;
    if (picker && typeof picker.close === "function") picker.close();
    return true;
  })()`);
  await waitFor(client, (value) => !value.pickerOpen, "picker closed", 8_000);
}

async function runSelfTest() {
  const scratch = fs.mkdtempSync(path.join("/tmp", "bob-mint-confirm-self-"));
  try {
    assert.match(NOTE, new RegExp(`#task ${DEPENDENT}`));
    assert.match(NOTE, new RegExp(`\\^${TARGET_ID}`));
    assert.equal(NOTE.includes("^add-support"), false);
    const helpersPath = path.join(repoRoot, "plugins", "bob-navigation-hotkeys", "main.js");
    assert.equal(fs.existsSync(helpersPath), true);
    writeFixture(scratch);
    assert.equal(fs.existsSync(path.join(scratch, NOTE_PATH)), true);
    console.log("offline self-test complete (not an Obsidian pass)");
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

async function captureScreenshot(client, outDir, name) {
  if (!outDir) return null;
  fs.mkdirSync(outDir, { recursive: true });
  const result = await client.call("Page.captureScreenshot", { format: "png" }, 10_000);
  const dest = path.join(outDir, name);
  fs.writeFileSync(dest, Buffer.from(result.data, "base64"));
  return dest;
}

async function runE2e(parsed) {
  const executable = findExecutable(parsed.executable);
  const probe = probeExecutable(executable);
  if (!probe.ok) {
    throw Object.assign(new Error(`unrun: ${probe.reason}; rerun on a host with the Obsidian Electron app`), { exitCode: 2 });
  }
  if (!process.env.DISPLAY && !process.env.XVFB_RUN_TMPDIR) {
    throw Object.assign(new Error("unrun: no X display; rerun under xvfb-run -a"), { exitCode: 2 });
  }
  const runRoot = fs.mkdtempSync(path.join("/tmp", "bob-mint-confirm-e2e-"));
  const vaultDir = path.join(runRoot, "vault");
  const profileDir = path.join(runRoot, "profile");
  const homeDir = path.join(runRoot, "home");
  const configHome = path.join(runRoot, "xdg");
  fs.mkdirSync(vaultDir, { recursive: true });
  const fixture = writeFixture(vaultDir);
  writeBobConfig(configHome);
  writeBobConfig(path.join(homeDir, ".config"));
  if (!fixture.tasksPlugin) throw new Error("Tasks plugin source missing; set BOB_E2E_TASKS_PLUGIN_DIR");
  const fixtureRealPath = fs.realpathSync(vaultDir);
  seedProfileVault(profileDir, fixtureRealPath);
  const port = await freePort();
  const child = spawn(executable, [
    "--no-sandbox", `--user-data-dir=${profileDir}`, `--remote-debugging-port=${port}`,
    "--remote-allow-origins=http://127.0.0.1/*", fixtureRealPath,
  ], {
    cwd: fixtureRealPath,
    env: { ...process.env, HOME: homeDir, BOB_DIR: fixtureRealPath, XDG_CONFIG_HOME: configHome, TMPDIR: "/tmp" },
    stdio: "ignore",
  });
  let processExit = null;
  child.once("exit", (code, signal) => { processExit = `code=${code} signal=${signal || "none"}`; });
  let client = null;
  const cases = [];
  const report = { executable, vault: fixtureRealPath, cases, pass: false };
  const record = (name, ok, detail) => {
    cases.push({ name, ok: Boolean(ok), detail: detail || "" });
    console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` (${detail})` : ""}`);
  };
  try {
    const target = await selectOwnedTarget(port, fixtureRealPath, () => Boolean(processExit));
    client = await CdpClient.connect(target.webSocketDebuggerUrl);
    await client.call("Page.enable");
    await client.call("Runtime.enable");
    await client.call("Input.enable").catch(() => ({}));
    const appDeadline = Date.now() + 30_000;
    let appReady = false;
    while (Date.now() < appDeadline) {
      appReady = await client.evaluate("Boolean(window.app && window.app.workspace && window.app.workspace.layoutReady)").catch(() => false);
      if (appReady) break;
      await sleep(250);
    }
    if (!appReady) throw new Error("Obsidian workspace did not become layout-ready");
    await client.evaluate(`(() => (async () => {
      const plugins = window.app && window.app.plugins;
      if (plugins && typeof plugins.isEnabled === "function" && !plugins.isEnabled()) await plugins.setEnable(true);
      return Boolean(plugins && plugins.isEnabled && plugins.isEnabled());
    })())()`);
    await dismissTrustModal(client);
    const pluginDeadline = Date.now() + 30_000;
    let pluginsLoaded = false;
    while (Date.now() < pluginDeadline) {
      pluginsLoaded = await client.evaluate(`(() => {
        const plugins = window.app && window.app.plugins && window.app.plugins.plugins;
        return Boolean(plugins && plugins["bob-navigation-hotkeys"] && plugins["obsidian-tasks-plugin"]);
      })()`).catch(() => false);
      if (pluginsLoaded) break;
      await sleep(250);
    }
    record("plugins-loaded", pluginsLoaded);
    if (!pluginsLoaded) throw new Error("required plugin did not load");

    const opened = await client.evaluate(`(() => (async () => {
      const file = window.app.vault.getAbstractFileByPath(${JSON.stringify(NOTE_PATH)});
      if (!file) return { ok: false, error: "missing note" };
      const leaf = window.app.workspace.getLeaf(false);
      await leaf.openFile(file, { state: { mode: "source", source: true } });
      const view = leaf.view;
      if (view && view.setState) await view.setState({ mode: "source", source: true }, { history: false });
      const editor = view && view.editor;
      if (!editor) return { ok: false, error: "no editor" };
      const lines = editor.getValue().split(/\\r?\\n/);
      const line = lines.findIndex((item) => item.includes(${JSON.stringify(`#task ${DEPENDENT}`)}));
      if (line < 0) return { ok: false, error: "dependent missing" };
      editor.setCursor({ line, ch: 0 });
      editor.focus();
      return { ok: true, line };
    })())()`);
    record("fixture-note-open", Boolean(opened && opened.ok), JSON.stringify(opened));
    if (!opened || !opened.ok) throw new Error("could not open mint-confirm fixture");

    const openedStage = await client.evaluate(`(() => (async () => {
      const nav = window.app.plugins.plugins["bob-navigation-hotkeys"];
      if (!nav || typeof nav.openBulletPropertyPicker !== "function") return { ok: false, error: "no picker" };
      const view = window.app.workspace.activeLeaf.view;
      const opened = nav.openBulletPropertyPicker(view.editor, { initialProperty: "dependsOn" });
      const picker = nav.activeBulletPropertyPicker;
      return {
        ok: opened !== false,
        opened,
        pickerOpen: Boolean(picker && picker.pickerOpen),
        stage: picker ? picker.stage : null,
      };
    })())()`);
    record("depends-on-stage-opened", Boolean(openedStage && openedStage.ok), JSON.stringify(openedStage));
    await waitFor(
      client,
      (value) =>
        value.pickerOpen &&
        value.stage !== "blockid" &&
        Array.isArray(value.titles) &&
        value.titles.some((title) => String(title).includes(TARGET)),
      "target row in Depends on stage",
      30_000,
    );

    // chooseVaultTaskDependency awaits mint-confirm; fire it and poll the stage.
    const chosen = await client.evaluate(`(() => {
      const picker = window.app.plugins.plugins["bob-navigation-hotkeys"].activeBulletPropertyPicker;
      const items = Array.isArray(picker.items) ? picker.items : [];
      const item = items.find((entry) => entry && String(entry.displayText || "").includes(${JSON.stringify(TARGET)}));
      if (!item) return { ok: false, error: "target row missing", titles: items.map((entry) => entry && entry.displayText) };
      picker.chooseVaultTaskDependency(item);
      return { ok: true, started: true };
    })()`);
    record("picked-id-prerequisite", Boolean(chosen && chosen.ok), JSON.stringify(chosen));
    const prompted = await waitFor(
      client,
      (value) => value.pickerOpen && value.stage === "blockid" && value.blockIdMode === "mint-confirm",
      "mint-confirm stage",
    );
    record(
      "mint-confirm-prefilled",
      Boolean(prompted.inputValue) && prompted.blockIdMode === "mint-confirm",
      JSON.stringify({ value: prompted.inputValue, subtitle: prompted.subtitle }),
    );
    const shot = await captureScreenshot(client, parsed.out, "mint-confirm-prompt.png");
    if (shot) record("screenshot", true, shot);

    const accepted = await client.evaluate(`(() => {
      const picker = window.app.plugins.plugins["bob-navigation-hotkeys"].activeBulletPropertyPicker;
      const id = picker.inputEl ? picker.inputEl.value : "";
      return picker.confirmBlockId({ valid: true, id, task: picker.pendingTask });
    })()`);
    const written = await waitFor(
      client,
      (value) => value.editorValue.includes(`^${prompted.inputValue}`) && value.editorValue.includes("DEPENDS ON"),
      "accepted mint write",
    );
    record(
      "accept-writes-id-and-depends-on",
      written.editorValue.includes(`^${prompted.inputValue}`) && written.editorValue.includes("BLOCKS"),
      JSON.stringify({ applied: accepted, snippet: written.editorValue.slice(0, 240) }),
    );
    await closePicker(client);

    const undone = await client.evaluate(`(() => {
      const view = window.app.workspace.activeLeaf.view;
      if (view && view.editor && typeof view.editor.undo === "function") view.editor.undo();
      return view.editor.getValue();
    })()`);
    record("one-undo-restores", undone === NOTE, undone === NOTE ? "byte-identical" : undone.slice(0, 200));

    await client.evaluate(`(() => (async () => {
      const nav = window.app.plugins.plugins["bob-navigation-hotkeys"];
      const view = window.app.workspace.activeLeaf.view;
      const lines = view.editor.getValue().split(/\\r?\\n/);
      const line = lines.findIndex((item) => item.includes(${JSON.stringify(`#task ${DEPENDENT}`)}));
      view.editor.setCursor({ line, ch: 0 });
      await nav.openBulletPropertyPicker(view.editor, { initialProperty: "dependsOn" });
      return true;
    })())()`);
    await waitFor(
      client,
      (value) =>
        value.pickerOpen &&
        value.stage !== "blockid" &&
        Array.isArray(value.titles) &&
        value.titles.some((title) => String(title).includes(TARGET)),
      "target row after undo",
      30_000,
    );
    await client.evaluate(`(() => {
      const picker = window.app.plugins.plugins["bob-navigation-hotkeys"].activeBulletPropertyPicker;
      const items = Array.isArray(picker.items) ? picker.items : [];
      const item = items.find((entry) => entry && String(entry.displayText || "").includes(${JSON.stringify(TARGET)}));
      if (item) picker.chooseVaultTaskDependency(item);
      return Boolean(item);
    })()`);
    await waitFor(client, (value) => value.stage === "blockid" && value.blockIdMode === "mint-confirm", "mint-confirm before Esc");
    await closePicker(client);
    const afterEsc = await client.evaluate(`(() => {
      const view = window.app.workspace.activeLeaf.view;
      return view.editor.getValue();
    })()`);
    record("esc-writes-nothing", afterEsc === NOTE, afterEsc === NOTE ? "byte-identical" : afterEsc.slice(0, 200));

    report.pass = cases.every((entry) => entry.ok);
    if (!report.pass) throw new Error("mint-confirm e2e cases failed");
    console.log("mint-confirm e2e passed");
  } finally {
    if (client) client.close();
    try { child.kill("SIGTERM"); } catch { /* already exited */ }
    await sleep(500);
    try { fs.rmSync(runRoot, { recursive: true, force: true }); } catch { /* best-effort */ }
    if (parsed.report) {
      fs.mkdirSync(path.dirname(parsed.report), { recursive: true });
      fs.writeFileSync(parsed.report, JSON.stringify(report, null, 2));
    }
  }
}

async function main(argv) {
  const parsed = parseArgs(argv);
  if (parsed.help) {
    console.log(HELP_TEXT);
    return;
  }
  if (parsed.selfTest) {
    await runSelfTest();
    return;
  }
  await runE2e(parsed);
}

if (require.main === module) {
  const timer = setTimeout(() => {
    console.error("mint-confirm e2e timed out");
    process.exit(1);
  }, OVERALL_TIMEOUT_MS);
  main(process.argv.slice(2)).then(() => {
    clearTimeout(timer);
  }).catch((error) => {
    clearTimeout(timer);
    console.error(error && error.stack ? error.stack : error);
    process.exit(error && error.exitCode ? error.exitCode : 1);
  });
}

module.exports = { parseArgs, expectedMint, NOTE, DEPENDENT, TARGET, TARGET_ID };
