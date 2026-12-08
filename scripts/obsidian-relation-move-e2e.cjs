#!/usr/bin/env node
// Real-Obsidian regression for a superseded-by moving close. It uses an
// isolated scratch vault and profile, drives the relation picker through its
// real input keydown handler, and never opens the live vault.
//
//   xvfb-run -a node scripts/obsidian-relation-move-e2e.cjs [OPTIONS]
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
const PLUGIN_IDS = Object.freeze([
  "dataview",
  "obsidian-tasks-plugin",
  "task-status-cycler",
  "bob-ledger-tools",
  "block-id-prompt",
  "bob-navigation-hotkeys",
  "bob-project-tasks",
]);
const NOTE_PATH = "Tasks.md";
const DEPENDENT_PATH = "Dependents.md";
const SOURCE_TITLE = "Superseded source";
const CONTROL_TITLE = "No-dependent control";
const TARGET_TITLE = "Replacement target";
const SOURCE_ID = "src";
const CONTROL_ID = "empty";
const TARGET_ID = "tgt";
const DEPENDENT_TITLE = "Open dependent";
const DEPENDENT_ID = "dep";
const OVERALL_TIMEOUT_MS = 180_000;

const NOTE = [
  "# Relation move fixture",
  "",
  `- [ ] #task ${SOURCE_TITLE} ^${SOURCE_ID}`,
  `  - 🧱 **BLOCKS:** [[${DEPENDENT_PATH.replace(/\.md$/u, "")}#^${DEPENDENT_ID}]]`,
  `- [ ] #task ${TARGET_TITLE} ^${TARGET_ID}`,
  `- [ ] #task ${CONTROL_TITLE} ^${CONTROL_ID}`,
  "",
].join("\n");

const DEPENDENTS_NOTE = [
  "# Relation move dependent fixture",
  "",
  `- [?] #task ${DEPENDENT_TITLE} ^${DEPENDENT_ID}`,
  `  - ⛓️ **DEPENDS ON:** [[${NOTE_PATH.replace(/\.md$/u, "")}#^${SOURCE_ID}]]`,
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
      { symbol: "-", name: "Cancelled", type: "CANCELLED" },
    ],
  },
};

const HELP_TEXT = [
  "Usage: xvfb-run -a node scripts/obsidian-relation-move-e2e.cjs [OPTIONS]",
  "",
  "Drive a superseded-by moving close through real picker input handlers in an isolated vault.",
  "Never opens the live vault.",
  "",
  "Options:",
  "  -e, --executable PATH   Obsidian executable (default: /snap/bin/obsidian)",
  "  -r, --report PATH       Write the structured JSON report to PATH",
  "  --plugin-root PATH      Directory containing the essential plugin folders",
  "  -s, --self-test         Run offline self-tests (no Obsidian needed)",
].join("\n");

function parseArgs(argv) {
  const args = { executable: null, report: null, pluginRoot: null, selfTest: false, help: false };
  const list = Array.isArray(argv) ? argv.slice() : [];
  for (let index = 0; index < list.length; index += 1) {
    const token = list[index];
    if (token === "-e" || token === "--executable") {
      const value = list[++index];
      if (!value || value.startsWith("-")) throw new Error("--executable requires a PATH value");
      args.executable = value;
    } else if (token === "-r" || token === "--report") {
      const value = list[++index];
      if (!value || value.startsWith("-")) throw new Error("--report requires a PATH value");
      args.report = value;
    } else if (token === "--plugin-root") {
      const value = list[++index];
      if (!value || value.startsWith("-")) throw new Error("--plugin-root requires a PATH value");
      args.pluginRoot = value;
    } else if (token === "-s" || token === "--self-test") {
      args.selfTest = true;
    } else if (token === "-h" || token === "--help") {
      args.help = true;
    } else {
      throw new Error(`Unknown argument: ${token}`);
    }
  }
  return args;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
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
    return { ok: false, reason: `${executable} is the Obsidian CLI shim, not the Electron app` };
  }
  return { ok: true };
}

function pluginEnvKey(id) {
  return `BOB_E2E_${id.replace(/[^a-z0-9]/giu, "_").toUpperCase()}_PLUGIN_DIR`;
}

function findPluginSource(id, pluginRoot) {
  const configured = process.env[pluginEnvKey(id)];
  const candidates = [
    configured,
    path.join(pluginRoot, id),
    path.join(os.homedir(), "bob", ".obsidian", "plugins", id),
    path.join(os.homedir(), ".config", "obsidian", "plugins", id),
  ].filter(Boolean);
  return candidates.find((candidate) =>
    fs.existsSync(path.join(candidate, "manifest.json")) &&
    fs.existsSync(path.join(candidate, "main.js")),
  ) || null;
}

function copyPluginFiles(sourceDir, targetDir) {
  fs.mkdirSync(targetDir, { recursive: true });
  for (const file of ["manifest.json", "main.js", "styles.css"]) {
    const source = path.join(sourceDir, file);
    if (fs.existsSync(source)) fs.copyFileSync(source, path.join(targetDir, file));
  }
}

function writeBobConfig(configHome) {
  const configPath = path.join(configHome, "bob", "config.yml");
  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  fs.writeFileSync(configPath, [
    "properties:",
    "  - name: dependsOn",
    "    values: local_task_id",
    "relations:",
    "  cancel_labels:",
    "    - {label: superseded by, dependents: move}",
    "",
  ].join("\n"));
  return configPath;
}

function writeFixture(vaultDir, pluginRoot) {
  fs.mkdirSync(path.join(vaultDir, ".obsidian"), { recursive: true });
  fs.writeFileSync(path.join(vaultDir, NOTE_PATH), NOTE);
  fs.writeFileSync(path.join(vaultDir, DEPENDENT_PATH), DEPENDENTS_NOTE);
  const enabled = [];
  const sources = {};
  for (const id of PLUGIN_IDS) {
    const source = findPluginSource(id, pluginRoot);
    if (!source) throw new Error(`missing plugin ${id}; set ${pluginEnvKey(id)} or --plugin-root`);
    copyPluginFiles(source, path.join(vaultDir, ".obsidian", "plugins", id));
    enabled.push(id);
    if (id === "obsidian-tasks-plugin") {
      fs.writeFileSync(
        path.join(vaultDir, ".obsidian", "plugins", id, "data.json"),
        JSON.stringify(TASKS_DATA, null, 2),
      );
    }
    if (id === "bob-navigation-hotkeys") {
      sources.nav = {
        path: source,
        mainSha256: crypto.createHash("sha256")
          .update(fs.readFileSync(path.join(source, "main.js"))).digest("hex"),
      };
    }
  }
  fs.writeFileSync(
    path.join(vaultDir, ".obsidian", "community-plugins.json"),
    JSON.stringify(enabled, null, 2),
  );
  fs.writeFileSync(
    path.join(vaultDir, ".obsidian", "app.json"),
    JSON.stringify({ livePreview: false, vimMode: false, showLineNumber: false }, null, 2),
  );
  return { enabled, sources };
}

function seedProfileVault(profileDir, vaultRealPath) {
  const id = crypto.randomBytes(8).toString("hex");
  fs.mkdirSync(profileDir, { recursive: true });
  fs.writeFileSync(
    path.join(profileDir, "obsidian.json"),
    JSON.stringify({ vaults: { [id]: { path: vaultRealPath, ts: Date.now(), open: true } } }, null, 2),
  );
}

function initializeVaultGit(vaultDir) {
  const commands = [
    ["git", ["init", "-q", vaultDir]],
    ["git", ["-C", vaultDir, "config", "user.name", "Bob E2E"]],
    ["git", ["-C", vaultDir, "config", "user.email", "bob-e2e@example.invalid"]],
    ["git", ["-C", vaultDir, "add", NOTE_PATH, DEPENDENT_PATH]],
    ["git", ["-C", vaultDir, "commit", "-qm", "relation move fixture"]],
  ];
  for (const [command, args] of commands) {
    const result = spawnSync(command, args, { encoding: "utf8" });
    if (result.status !== 0) {
      throw new Error(`${command} ${args.join(" ")} failed: ${result.stderr || result.stdout || result.status}`);
    }
  }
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
    const timeout = timeoutMs || startup.RPC_TIMEOUT_MS;
    return startup.withTimeout(new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`${method} timed out`));
      }, timeout);
      this.pending.set(id, { resolve, reject, method, timer });
      this.socket.send(JSON.stringify({ id, method, params: params || {} }));
    }), timeout + 1000, method);
  }

  evaluate(expression, timeoutMs) {
    return this.call("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
      userGesture: true,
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
  const selected = picker && Array.isArray(picker.visibleItems) ? picker.visibleItems[picker.selectedIndex] : null;
  const dependencyStage = picker && picker.relationMoveEstimateStage;
  const movingState = picker && picker.stage === "relation-label" && typeof picker.relationMoveStateForLabel === "function"
    ? picker.relationMoveStateForLabel("superseded by")
    : null;
  return {
    pickerOpen: Boolean(picker && picker.pickerOpen),
    stage: picker ? picker.stage : null,
    relationStage: Boolean(picker && picker.relationStage),
    opening: Boolean(picker && picker.opening),
    relationMoveBusy: Boolean(picker && picker.relationMoveBusy),
    relationMoveInFlight: picker ? picker.relationMoveInFlight || null : null,
    capability: picker && picker.relationMoveCapabilityState ? picker.relationMoveCapabilityState.status : null,
    relationEstimate: movingState && movingState.estimate
      ? {
        available: movingState.estimate.available === true,
        count: movingState.estimate.count,
        dependents: movingState.estimate.dependents.map((row) => String(row.text || row.displayText || "")),
      }
      : null,
    dependencyIndex: dependencyStage
      ? {
        cacheReady: dependencyStage.cacheReady === true,
        notePaths: dependencyStage.index && dependencyStage.index.basenames instanceof Map
          ? [...dependencyStage.index.basenames.keys()]
          : [],
        edges: dependencyStage.edges instanceof Map ? [...dependencyStage.edges.entries()] : [],
      }
      : null,
    openBufferPaths: app && app.workspace && typeof app.workspace.getLeavesOfType === "function"
      ? app.workspace.getLeavesOfType("markdown").map((bufferLeaf) => String(bufferLeaf && bufferLeaf.view && bufferLeaf.view.file && bufferLeaf.view.file.path || ""))
      : [],
    inputValue: picker && picker.inputEl ? String(picker.inputEl.value || "") : "",
    selectedLabel: selected ? String(selected.label || selected.displayText || selected.text || "") : "",
    labels: Array.isArray(picker && picker.visibleItems)
      ? picker.visibleItems.map((item) => String(item && (item.label || item.displayText || item.text) || "")).filter(Boolean)
      : [],
    disabledRows: picker && picker.resultsEl
      ? Array.from(picker.resultsEl.querySelectorAll(".is-relation-cancel-disabled, .is-relation-complete-disabled")).length
      : 0,
    notices: Array.from(document.querySelectorAll(".notice, .notice-container"))
      .map((node) => String(node.textContent || "").trim()).filter(Boolean),
    errors: [
      ...(Array.isArray(window.__relationMoveErrors) ? window.__relationMoveErrors : []),
      ...(Array.isArray(window.__relationMoveConsoleErrors) ? window.__relationMoveConsoleErrors : []),
    ],
    editorValue: editor && editor.getValue ? editor.getValue() : "",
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
        })()`);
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

async function waitFor(client, predicate, label, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    last = await client.evaluate(PICKER_PROBE).catch((error) => ({ error: error.message || String(error) }));
    if (predicate(last)) return last;
    await sleep(80);
  }
  throw new Error(`timed out waiting for ${label}: ${JSON.stringify(last)}`);
}

async function setPickerInput(client, value) {
  const encoded = JSON.stringify(String(value));
  await client.evaluate(`(() => {
    const nav = window.app.plugins.plugins["bob-navigation-hotkeys"];
    const picker = nav && nav.activeBulletPropertyPicker;
    const input = picker && picker.inputEl;
    if (!input) return false;
    input.focus();
    input.value = ${encoded};
    input.dispatchEvent(new Event("input", { bubbles: true }));
    return true;
  })()`);
  await sleep(120);
}

async function pickerKey(client, key, options = {}) {
  const config = JSON.stringify({
    key,
    code: options.code || (key === "Enter" ? "Enter" : key),
    keyCode: options.keyCode || (key === "Enter" ? 13 : key === "Escape" ? 27 : 0),
    ctrlKey: options.ctrlKey === true,
    metaKey: options.metaKey === true,
    shiftKey: options.shiftKey === true,
    altKey: options.altKey === true,
    repeat: options.repeat === true,
  });
  await client.evaluate(`(() => {
    const nav = window.app.plugins.plugins["bob-navigation-hotkeys"];
    const picker = nav && nav.activeBulletPropertyPicker;
    const input = picker && picker.inputEl;
    if (!input) return false;
    input.focus();
    const config = ${config};
    const event = new KeyboardEvent("keydown", {
      key: config.key,
      code: config.code,
      bubbles: true,
      cancelable: true,
      ctrlKey: config.ctrlKey,
      metaKey: config.metaKey,
      shiftKey: config.shiftKey,
      altKey: config.altKey,
      repeat: config.repeat,
    });
    Object.defineProperty(event, "keyCode", { get: () => config.keyCode });
    Object.defineProperty(event, "which", { get: () => config.keyCode });
    input.dispatchEvent(event);
    return true;
  })()`);
  await sleep(100);
}

async function selectLabel(client, label) {
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const state = await client.evaluate(PICKER_PROBE);
    if (state.selectedLabel === label) return state;
    if (!state.labels.includes(label)) {
      throw new Error(`relation row ${JSON.stringify(label)} is missing: ${JSON.stringify(state.labels)}`);
    }
    await pickerKey(client, "ArrowDown", { keyCode: 40 });
  }
  throw new Error(`could not select relation row ${JSON.stringify(label)}`);
}

async function openRelationStage(client, taskTitle) {
  await client.evaluate(`(() => (async () => {
    const app = window.app;
    const file = app.vault.getAbstractFileByPath(${JSON.stringify(NOTE_PATH)});
    if (!file) throw new Error("missing fixture note");
    const leaf = app.workspace.getLeaf(false);
    await leaf.openFile(file, { state: { mode: "source", source: true } });
    const view = leaf.view;
    if (view && view.setState) await view.setState({ mode: "source", source: true }, { history: false });
    const editor = view && view.editor;
    if (!editor) throw new Error("fixture note has no editor");
    const lines = editor.getValue().split(/\\r?\\n/);
    const line = lines.findIndex((text) => text.includes(${JSON.stringify(`#task ${taskTitle}`)}));
    if (line < 0) throw new Error("fixture task is missing");
    editor.setCursor({ line, ch: 0 });
    editor.focus();
    const commands = app.commands;
    if (!commands || typeof commands.executeCommandById !== "function") throw new Error("command runner is unavailable");
    commands.executeCommandById("bob-navigation-hotkeys:task-card-links");
    return true;
  })())()`);
  return waitFor(
    client,
    (value) => value.pickerOpen && value.stage === "value" && value.relationStage,
    `Links stage for ${taskTitle}`,
  );
}

async function openDependentFixtureBuffer(client) {
  return client.evaluate(`(() => (async () => {
    const app = window.app;
    const workspace = app && app.workspace;
    const sourceFile = app && app.vault && app.vault.getAbstractFileByPath("${NOTE_PATH}");
    const dependentFile = app && app.vault && app.vault.getAbstractFileByPath("${DEPENDENT_PATH}");
    const sourceLeaf = workspace && workspace.activeLeaf;
    if (!workspace || !sourceLeaf || !sourceFile || !dependentFile || typeof workspace.getLeaf !== "function") return false;
    const dependentLeaf = workspace.getLeaf("split", "vertical");
    if (!dependentLeaf || typeof dependentLeaf.openFile !== "function") return false;
    await dependentLeaf.openFile(dependentFile);
    await workspace.setActiveLeaf(sourceLeaf, { focus: true });
    if (!sourceLeaf.view || !sourceLeaf.view.file || sourceLeaf.view.file.path !== "${NOTE_PATH}") {
      await sourceLeaf.openFile(sourceFile);
    }
    return {
      sourcePath: String(sourceLeaf.view && sourceLeaf.view.file && sourceLeaf.view.file.path || ""),
      openBufferPaths: workspace.getLeavesOfType("markdown")
        .map((bufferLeaf) => String(bufferLeaf && bufferLeaf.view && bufferLeaf.view.file && bufferLeaf.view.file.path || "")),
    };
  })())()`);
}

async function readVaultNote(client, notePath) {
  return client.evaluate(`(() => (async () => {
    const adapter = window.app && window.app.vault && window.app.vault.adapter;
    return adapter && typeof adapter.read === "function" ? await adapter.read(${JSON.stringify(notePath)}) : null;
  })())()`);
}

function gitValue(vaultDir, args) {
  const result = spawnSync("git", ["-C", vaultDir, ...args], { encoding: "utf8" });
  if (result.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${result.stderr || result.stdout}`);
  return String(result.stdout || "").trim();
}

async function runSelfTest() {
  assert.equal(parseArgs(["--self-test"]).selfTest, true);
  assert.throws(() => parseArgs(["--plugin-root"]), /requires a PATH/);
  assert.match(NOTE, /BLOCKS:\*\* \[\[Dependents#\^dep\]\]/u);
  assert.match(DEPENDENTS_NOTE, /DEPENDS ON:\*\* \[\[Tasks#\^src\]\]/u);
  assert.deepEqual(PLUGIN_IDS, [
    "dataview", "obsidian-tasks-plugin", "task-status-cycler", "bob-ledger-tools",
    "block-id-prompt", "bob-navigation-hotkeys", "bob-project-tasks",
  ]);
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "bob-relation-move-self-"));
  try {
    const vault = path.join(scratch, "vault");
    fs.mkdirSync(vault, { recursive: true });
    fs.writeFileSync(path.join(vault, NOTE_PATH), NOTE);
    fs.writeFileSync(path.join(vault, DEPENDENT_PATH), DEPENDENTS_NOTE);
    const config = writeBobConfig(scratch);
    assert.equal(fs.readFileSync(path.join(vault, NOTE_PATH), "utf8"), NOTE);
    assert.match(fs.readFileSync(config, "utf8"), /dependents: move/u);
    console.log("offline self-test complete (not an Obsidian pass)");
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

async function runE2e(parsed) {
  const report = { pass: false, cases: [], errors: [] };
  const record = (name, ok, detail = "") => {
    report.cases.push({ name, ok: Boolean(ok), detail: String(detail || "") });
    console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` (${detail})` : ""}`);
  };
  let runRoot = null;
  let client = null;
  let child = null;
  try {
    const executable = findExecutable(parsed.executable);
    report.executable = executable;
    const executableProbe = probeExecutable(executable);
    if (!executableProbe.ok) {
      throw Object.assign(new Error(`unrun: ${executableProbe.reason}; rerun on a host with Obsidian Electron`), { exitCode: 2 });
    }
    if (!process.env.DISPLAY && !process.env.XVFB_RUN_TMPDIR) {
      throw Object.assign(new Error("unrun: no X display; rerun under xvfb-run -a"), { exitCode: 2 });
    }
    const bob = spawnSync("which", ["bob"], { encoding: "utf8" });
    if (bob.status !== 0) throw new Error("bob is not on PATH");
    report.bob = String(bob.stdout || "").trim();

    runRoot = fs.mkdtempSync(path.join(os.tmpdir(), "bob-relation-move-e2e-"));
    const vaultDir = path.join(runRoot, "vault");
    const profileDir = path.join(runRoot, "profile");
    const homeDir = path.join(runRoot, "home");
    const configHome = path.join(runRoot, "xdg");
    const pluginRoot = parsed.pluginRoot ? path.resolve(parsed.pluginRoot) : path.join(repoRoot, "plugins");
    fs.mkdirSync(vaultDir, { recursive: true });
    const fixture = writeFixture(vaultDir, pluginRoot);
    report.pluginBundle = fixture.sources.nav;
    report.enabledPlugins = fixture.enabled;
    writeBobConfig(configHome);
    fs.mkdirSync(homeDir, { recursive: true });
    seedProfileVault(profileDir, fs.realpathSync(vaultDir));
    initializeVaultGit(vaultDir);
    const initialCommits = gitValue(vaultDir, ["rev-list", "--count", "HEAD"]);
    report.vault = fs.realpathSync(vaultDir);
    report.initialCommitCount = Number(initialCommits);

    const port = await freePort();
    const childEnv = {
      ...process.env,
      HOME: homeDir,
      BOB_DIR: fs.realpathSync(vaultDir),
      XDG_CONFIG_HOME: configHome,
      BOB_VAULT_SYNC_LOCK_FILE: path.join(runRoot, "vault-sync.lock"),
      BOB_VAULT_SYNC_STATE_FILE: path.join(runRoot, "vault-sync-state.json"),
      TMPDIR: os.tmpdir(),
    };
    child = spawn(executable, [
      "--no-sandbox",
      `--user-data-dir=${profileDir}`,
      `--remote-debugging-port=${port}`,
      "--remote-allow-origins=http://127.0.0.1/*",
      report.vault,
    ], { cwd: report.vault, env: childEnv, stdio: "ignore" });
    let processExit = null;
    child.once("exit", (code, signal) => { processExit = `code=${code} signal=${signal || "none"}`; });

    const target = await selectOwnedTarget(port, report.vault, () => Boolean(processExit));
    client = await CdpClient.connect(target.webSocketDebuggerUrl);
    await client.call("Page.enable");
    await client.call("Runtime.enable");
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
      return true;
    })())()`);
    await client.evaluate(`(() => {
      window.__relationMoveErrors = [];
      window.__relationMoveConsoleErrors = [];
      window.addEventListener("error", (event) => window.__relationMoveErrors.push(String(event.message || event.error || "window error")));
      window.addEventListener("unhandledrejection", (event) => window.__relationMoveErrors.push(String(event.reason && (event.reason.stack || event.reason.message) || event.reason || "unhandled rejection")));
      const originalError = console.error.bind(console);
      console.error = (...args) => {
        window.__relationMoveConsoleErrors.push(args.map((part) => String(part && (part.stack || part.message) || part || "")).join(" "));
        originalError(...args);
      };
      return true;
    })()`);
    const pluginDeadline = Date.now() + 35_000;
    let pluginsLoaded = false;
    while (Date.now() < pluginDeadline) {
      pluginsLoaded = await client.evaluate(`(() => {
        const plugins = window.app && window.app.plugins && window.app.plugins.plugins;
        return ${JSON.stringify(PLUGIN_IDS)}.every((id) => Boolean(plugins && plugins[id]));
      })()`).catch(() => false);
      if (pluginsLoaded) break;
      await sleep(250);
    }
    record("essential-plugins-loaded", pluginsLoaded);
    if (!pluginsLoaded) throw new Error("essential plugin set did not load in the scratch profile");

    const dependentBuffered = await openDependentFixtureBuffer(client);
    const dependentBufferReady = Boolean(
      dependentBuffered && Array.isArray(dependentBuffered.openBufferPaths) &&
      dependentBuffered.openBufferPaths.includes(DEPENDENT_PATH) &&
      dependentBuffered.sourcePath === NOTE_PATH,
    );
    record("dependent-fixture-open-in-buffer", dependentBufferReady, JSON.stringify(dependentBuffered));
    if (!dependentBufferReady) throw new Error("could not open the dependent fixture in an Obsidian buffer");

    let state = await openRelationStage(client, SOURCE_TITLE);
    record("links-stage-opened-on-source", state.pickerOpen && state.stage === "value" && state.relationStage);
    await setPickerInput(client, TARGET_TITLE);
    state = await waitFor(
      client,
      (value) => value.pickerOpen && value.stage === "value" && value.labels.some((label) => label.includes(TARGET_TITLE)),
      "target task in Links stage",
    );
    await pickerKey(client, "Enter", { ctrlKey: true, keyCode: 13 });
    state = await waitFor(client, (value) => value.pickerOpen && value.stage === "relation-label", "relation label stage after Ctrl+Enter");
    state = await waitFor(client, (value) => value.stage === "relation-label" && value.opening === false, "opening latch released after Ctrl+Enter");
    record("ctrl-enter-opens-relation-field-with-latch-released", state.opening === false, `disabled rows=${state.disabledRows}`);
    const estimate = state.relationEstimate || {};
    record(
      "moving-close-estimates-open-dependent",
      estimate.available === true && estimate.count === 1,
      JSON.stringify({
        estimate,
        dependencyIndex: state.dependencyIndex,
        openBufferPaths: state.openBufferPaths,
      }),
    );
    record("no-exception-during-first-render", state.errors.length === 0 && !state.notices.some((text) => /Could not open the relation field/u.test(text)), JSON.stringify(state.errors));

    await setPickerInput(client, "super");
    state = await waitFor(
      client,
      (value) => value.pickerOpen && value.stage === "relation-label" && value.labels.includes("superseded by"),
      "superseded by relation row",
    );
    state = await selectLabel(client, "superseded by");
    state = await waitFor(
      client,
      (value) => value.pickerOpen && value.stage === "relation-label" && value.capability === "ready",
      "moving relation capability ready",
      30_000,
    );
    record("superseded-by-selected-after-capability-ready", state.selectedLabel === "superseded by", state.capability);
    await pickerKey(client, "Enter", { keyCode: 13 });
    state = await waitFor(client, (value) => !value.pickerOpen, "moving close completed", 60_000);
    const movedTasks = await readVaultNote(client, NOTE_PATH);
    const movedDependents = await readVaultNote(client, DEPENDENT_PATH);
    const commitSubject = gitValue(report.vault, ["log", "-1", "--pretty=%s"]);
    const committedMove = /^bob task relate:/u.test(commitSubject);
    record("bob-task-relate-commit-landed", committedMove, commitSubject);
    record(
      "source-cancelled-with-relation-and-moved-line",
      /\[-\] #task Superseded source\b[^\r\n]*\^src/u.test(movedTasks) &&
        /🪢 \*\*LINKS:\*\* superseded by \[\[(?:Tasks)?#\^tgt\]\]/u.test(movedTasks) &&
        /🧱 \*\*MOVED:\*\*/u.test(movedTasks),
      movedTasks,
    );
    record(
      "dependent-now-points-to-target",
      /DEPENDS ON:\*\* \[\[Tasks#\^tgt\]\]/u.test(movedDependents),
      movedDependents,
    );
    const successNotice = state.notices.find((text) => /superseded by/u.test(text) && /moved 1/u.test(text));
    record("success-notice-shows-moved-dependent", Boolean(successNotice), successNotice || JSON.stringify(state.notices));
    record("no-uncaught-or-unhandled-errors", state.errors.length === 0, JSON.stringify(state.errors));
    const commitsAfterMove = Number(gitValue(report.vault, ["rev-list", "--count", "HEAD"]));
    record("moving-close-created-one-scoped-commit", commitsAfterMove === Number(initialCommits) + 1, String(commitsAfterMove));

    state = await openRelationStage(client, CONTROL_TITLE);
    record("no-dependent-control-links-stage-opened", state.pickerOpen && state.relationStage);
    await setPickerInput(client, TARGET_TITLE);
    await waitFor(client, (value) => value.labels.some((label) => label.includes(TARGET_TITLE)), "control target task");
    await pickerKey(client, "Enter", { ctrlKey: true, keyCode: 13 });
    await waitFor(client, (value) => value.pickerOpen && value.stage === "relation-label", "control relation label stage");
    await setPickerInput(client, "super");
    await waitFor(client, (value) => value.labels.includes("superseded by"), "control superseded by row");
    await selectLabel(client, "superseded by");
    await waitFor(client, (value) => value.capability === "ready", "control capability ready");
    await pickerKey(client, "Enter", { keyCode: 13 });
    await waitFor(client, (value) => !value.pickerOpen, "no-dependent JS close completed", 30_000);
    const controlNote = await readVaultNote(client, NOTE_PATH);
    const commitsAfterControl = Number(gitValue(report.vault, ["rev-list", "--count", "HEAD"]));
    record(
      "no-dependent-control-keeps-js-close-path",
      /\[-\] #task No-dependent control\b[^\r\n]*\^empty/u.test(controlNote) &&
        /superseded by \[\[(?:Tasks)?#\^tgt\]\]/u.test(controlNote) &&
        commitsAfterControl === commitsAfterMove,
      JSON.stringify({ commitsAfterMove, commitsAfterControl, controlNote }),
    );

    report.pass = report.cases.every((entry) => entry.ok);
    if (!report.pass) throw new Error("relation move e2e cases failed");
    console.log("relation move e2e passed");
  } catch (error) {
    report.error = error && error.stack ? error.stack : String(error);
    report.errors.push(report.error);
    throw error;
  } finally {
    if (client) client.close();
    if (child) {
      try { child.kill("SIGTERM"); } catch { /* already exited */ }
      await sleep(500);
    }
    if (runRoot) {
      try { fs.rmSync(runRoot, { recursive: true, force: true }); } catch { /* best-effort */ }
    }
    if (parsed.report) {
      fs.mkdirSync(path.dirname(path.resolve(parsed.report)), { recursive: true });
      fs.writeFileSync(path.resolve(parsed.report), JSON.stringify(report, null, 2));
      console.log(`report: ${path.resolve(parsed.report)}`);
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
    console.error("relation move e2e timed out");
    process.exit(1);
  }, OVERALL_TIMEOUT_MS);
  main(process.argv.slice(2)).then(() => clearTimeout(timer)).catch((error) => {
    clearTimeout(timer);
    console.error(error && error.stack ? error.stack : error);
    process.exit(error && error.exitCode ? error.exitCode : 1);
  });
}

module.exports = {
  parseArgs,
  NOTE,
  DEPENDENTS_NOTE,
  PLUGIN_IDS,
  SOURCE_TITLE,
  CONTROL_TITLE,
  TARGET_TITLE,
};
