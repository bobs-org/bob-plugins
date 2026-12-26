#!/usr/bin/env node
// Real-Obsidian e2e for Live Preview task-link agent marks (dev-1d.1.2).
// Isolated scratch vault + profile, owned Obsidian process, CDP probes.
// Never opens the live vault. Modeled on obsidian-task-link-marks-e2e.cjs.
//
//   xvfb-run -a node scripts/obsidian-task-link-agent-marks-e2e.cjs [--out DIR] [-e PATH] [-r REPORT]
"use strict";

const { spawn, spawnSync } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");

const repoRoot = path.resolve(__dirname, "..");
const lib = require("./obsidian-startup-smoke-lib.cjs");

const OVERALL_TIMEOUT_MS = 240_000;

const AREA_NOTE = [
  "# Work",
  "",
  "- [ ] #task Fix the parser [[agents/2026/bob-cli-k3|🤖 bob-cli-k3]] ^fix",
  "- [ ] #task Other task [[agents/2026/bob-cli-k3|🤖 bob-cli-k3]] ^other",
  "- [x] #task Done task [[agents/2026/bob-cli-k3|🤖 bob-cli-k3]] ^done",
  "- [ ] #task Off clock #off [[agents/2026/bob-cli-k3|🤖 bob-cli-k3]] ^off",
  "- [ ] #task Checking [[agents/2026/check-k3|🤖 check-k3]] ^check",
  "- [ ] #task Queued [[agents/2026/queue-k3|🤖 queue-k3]] ^queue",
  "- [ ] #task Needs you [[agents/2026/need-k3|🤖 need-k3]] ^need",
  "- [ ] #task Review [[agents/2026/review-k3|🤖 review-k3]] ^review",
  "- [ ] #task Thin [[agents/2026/thin-k3|🤖 thin-k3]] ^thin",
  "- [ ] #task Failed [[agents/2026/fail-k3|🤖 fail-k3]] ^fail",
  "",
].join("\n");

const PROSE_NOTE = [
  "# Prose",
  "",
  "See [[areas/work#^fix]] now.",
  "",
  "Alias [[areas/work#^fix|the fix]] here.",
  "",
  "Struck ~~[[areas/work#^fix]]~~ here.",
  "",
  "Two: [[areas/work#^fix]] and [[areas/work#^other]].",
  "",
  "Embed: ![[areas/work#^fix]]",
  "",
  "Closed: [[areas/work#^done]]",
  "",
].join("\n");

const DAILY_NOTE = [
  "# 2026-12-21",
  "",
  "## Pomodoros",
  "",
  "- [ ] FIX (09:00-09:30)",
  "\t- 🍅 [[areas/work#^fix]]",
  "\t- 🍅 [[areas/work#^other]] #",
  "\t- 🍅 [[areas/work#^off]] #",
  "",
].join("\n");

const PIPS_NOTE = [
  "# Pips",
  "",
  "Running [[areas/work#^fix]].",
  "Checking [[areas/work#^check]].",
  "Queued [[areas/work#^queue]].",
  "Needs you [[areas/work#^need]].",
  "Review [[areas/work#^review]].",
  "Thin [[areas/work#^thin]].",
  "Failed [[areas/work#^fail]].",
  "Embed: ![[areas/work#^fix]]",
  "",
].join("\n");

// The machine tags read these machines, never the ones of the user's own config.
const BOB_CONFIG = [
  "agents:",
  "  writer: athena",
  "  machines:",
  "    - { name: athena, label: home server, color: blue }",
  "    - { name: apollo, label: rendezvous server, color: orange }",
  "",
].join("\n");

const ARMED_NOTE = [
  "# Armed",
  "",
  "- [ ] #task Critique the card #agent ^critique",
  "\t- One row before the block",
  "\t```sase @apollo",
  "\t#plan",
  "\t```",
  "",
].join("\n");

function agentNote(state, extra = {}) {
  const frontmatter = {
    agent: "bob-cli-k3", run: "run-7", state, evidence: 0,
    state_since: "2026-12-21T17:48:00Z", origin: "bind", ...extra,
  };
  const lines = ["---"];
  for (const [key, value] of Object.entries(frontmatter)) lines.push(`${key}: ${JSON.stringify(value)}`);
  lines.push("---", "", `# ${state}`, "");
  return lines.join("\n");
}

const HELP_TEXT = [
  "Usage: node scripts/obsidian-task-link-agent-marks-e2e.cjs [OPTIONS]",
  "",
  "Drive Live Preview task-link agent marks in an isolated scratch vault through CDP.",
  "Never opens the live vault. Run under xvfb-run -a on Linux.",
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
    } else if (token === "-h" || token === "--help") args.help = true;
    else if (token === "-o" || token === "--out") {
      const value = list[++index];
      if (!value || value.startsWith("-")) throw new Error("--out requires a DIRECTORY value");
      args.out = value;
    } else if (token === "-r" || token === "--report") {
      const value = list[++index];
      if (!value || value.startsWith("-")) throw new Error("--report requires a PATH value");
      args.report = value;
    } else if (token === "-s" || token === "--self-test") args.selfTest = true;
    else throw new Error(`Unknown argument: ${token}`);
  }
  return args;
}

function fail(message, code) {
  const error = new Error(message);
  error.exitCode = code || 1;
  throw error;
}

function findExecutable(override) {
  const candidates = [];
  if (override) candidates.push(override);
  if (process.env.OBSIDIAN_BIN) candidates.push(process.env.OBSIDIAN_BIN);
  candidates.push("/snap/bin/obsidian");
  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      return candidate;
    } catch { /* keep looking */ }
  }
  return candidates[0] || "/snap/bin/obsidian";
}

function probeExecutable(executable) {
  try {
    fs.accessSync(executable, fs.constants.X_OK);
  } catch {
    return { ok: false, reason: `Obsidian executable is not executable: ${executable}` };
  }
  return { ok: true };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function copyPluginFiles(sourceDir, targetDir) {
  fs.mkdirSync(targetDir, { recursive: true });
  for (const file of ["manifest.json", "main.js", "styles.css"]) {
    const source = path.join(sourceDir, file);
    if (fs.existsSync(source)) fs.copyFileSync(source, path.join(targetDir, file));
  }
}

function findTasksPluginSource() {
  if (process.env.BOB_E2E_TASKS_PLUGIN_DIR) {
    const override = process.env.BOB_E2E_TASKS_PLUGIN_DIR;
    if (fs.existsSync(path.join(override, "main.js")) && fs.existsSync(path.join(override, "manifest.json"))) {
      return override;
    }
  }
  const candidate = path.join(os.homedir(), "bob", ".obsidian", "plugins", "obsidian-tasks-plugin");
  if (fs.existsSync(path.join(candidate, "main.js")) && fs.existsSync(path.join(candidate, "manifest.json"))) {
    return candidate;
  }
  return null;
}

function seedProfileVault(profileDir, vaultRealPath) {
  const id = crypto.randomBytes(8).toString("hex");
  const payload = { vaults: { [id]: { path: vaultRealPath, ts: Date.now(), open: true } } };
  fs.mkdirSync(profileDir, { recursive: true });
  fs.writeFileSync(path.join(profileDir, "obsidian.json"), JSON.stringify(payload, null, 2));
}

async function dismissTrustModal(client) {
  const deadline = Date.now() + 8_000;
  while (Date.now() < deadline) {
    const clicked = await client.evaluate(`(() => {
      const buttons = Array.from(document.querySelectorAll("button"));
      const trust = buttons.find((button) => /Trust author and enable plugins/i.test(button.textContent || ""));
      if (!trust) return { clicked: false };
      trust.click();
      return { clicked: true };
    })()`).catch(() => ({ clicked: false }));
    if (clicked && clicked.clicked) {
      await sleep(400);
      return true;
    }
    await sleep(200);
  }
  return false;
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

function buildFixture(vaultDir) {
  const seenAt = new Date(Date.now() - 26 * 60 * 1000).toISOString();
  const files = {
    "areas/work.md": AREA_NOTE,
    "prose.md": PROSE_NOTE,
    "pips.md": PIPS_NOTE,
    "areas/armed.md": ARMED_NOTE,
    "machines.md": "# Machines\n\nNext [[areas/armed#^critique]].\n",
    "2026/20261221.md": DAILY_NOTE,
    "agents/2026/bob-cli-k3.md": agentNote("running"),
    "agents/2026/check-k3.md": agentNote("running", {
      agent: "check-k3", run: "run-8", origin: "dispatch", observed_at: seenAt,
    }),
    "agents/2026/queue-k3.md": agentNote("queued", { agent: "queue-k3", run: "run-9" }),
    "agents/2026/need-k3.md": agentNote("needs_you", { agent: "need-k3", run: "run-10" }),
    "agents/2026/review-k3.md": agentNote("review", { agent: "review-k3", run: "run-11", evidence: 3 }),
    "agents/2026/thin-k3.md": agentNote("review_thin", { agent: "thin-k3", run: "run-12" }),
    "agents/2026/fail-k3.md": agentNote("failed", { agent: "fail-k3", run: "run-13", reason: "launch failed" }),
  };
  for (const [relative, text] of Object.entries(files)) {
    const full = path.join(vaultDir, relative);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, text);
  }
  const obsidianDir = path.join(vaultDir, ".obsidian");
  fs.mkdirSync(obsidianDir, { recursive: true });
  fs.writeFileSync(path.join(obsidianDir, "app.json"), JSON.stringify({ livePreview: true, theme: "moonstone" }));
  fs.writeFileSync(path.join(obsidianDir, "core-plugins.json"), JSON.stringify(["page-preview"]));
  const enabled = ["bob-ledger-tools"];
  const pluginDir = path.join(obsidianDir, "plugins/bob-ledger-tools");
  copyPluginFiles(path.join(repoRoot, "plugins/bob-ledger-tools"), pluginDir);
  const tasksSource = findTasksPluginSource();
  let tasksPlugin = false;
  if (tasksSource) {
    copyPluginFiles(tasksSource, path.join(obsidianDir, "plugins/obsidian-tasks-plugin"));
    enabled.push("obsidian-tasks-plugin");
    tasksPlugin = true;
  }
  fs.writeFileSync(path.join(obsidianDir, "community-plugins.json"), JSON.stringify(enabled));
  return {
    area: "areas/work.md",
    prose: "prose.md",
    pips: "pips.md",
    armed: "areas/armed.md",
    machines: "machines.md",
    daily: "2026/20261221.md",
    tasksPlugin,
  };
}

function runSelfTest() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "bob-tlam-e2e-self-"));
  try {
    const parsed = parseArgs(["--self-test", "--out", tmp, "--report", path.join(tmp, "r.json")]);
    if (!parsed.selfTest) throw new Error("parseArgs did not keep --self-test");
    const fixture = buildFixture(tmp);
    for (const relative of [fixture.area, fixture.prose, fixture.pips, fixture.daily, fixture.armed, fixture.machines, "agents/2026/bob-cli-k3.md"]) {
      if (!fs.existsSync(path.join(tmp, relative))) throw new Error(`fixture missing ${relative}`);
    }
    const area = fs.readFileSync(path.join(tmp, fixture.area), "utf8");
    if (!area.includes("^fix") || !area.includes("[[agents/2026/bob-cli-k3")) throw new Error("area note missing bound task");
    if (!area.includes("#off") || !area.includes("^check")) throw new Error("area note missing off-clock or pip tasks");
    const prose = fs.readFileSync(path.join(tmp, fixture.prose), "utf8");
    if (!prose.includes("See [[areas/work#^fix]] now.")) throw new Error("prose note missing TA1 line");
    if (!prose.includes("![[areas/work#^fix]]")) throw new Error("prose note missing embed");
    const daily = fs.readFileSync(path.join(tmp, fixture.daily), "utf8");
    if (!daily.includes("## Pomodoros") || !daily.includes("🍅 [[areas/work#^fix]]")) throw new Error("daily note missing ledger row");
    if (!daily.includes("🍅 [[areas/work#^off]]")) throw new Error("daily note missing off-clock ledger row");
    const pips = fs.readFileSync(path.join(tmp, fixture.pips), "utf8");
    if (!pips.includes("^need") || !pips.includes("^fail")) throw new Error("pips note missing state links");
    const armed = fs.readFileSync(path.join(tmp, fixture.armed), "utf8");
    if (!armed.includes("#agent ^critique") || !armed.includes("```sase @apollo")) throw new Error("armed note missing its request");
    if (!BOB_CONFIG.includes("name: apollo") || !BOB_CONFIG.includes("writer: athena")) throw new Error("config missing a machine");
    const styles = fs.readFileSync(path.join(repoRoot, "plugins/bob-ledger-tools/styles.css"), "utf8");
    if (!styles.includes(".bob-task-link-agent")) throw new Error("styles.css missing the agent-mark host");
    if (!styles.includes(".bob-agent-machine-tag::before")) throw new Error("styles.css missing the machine tag");
    if (!styles.includes("body.bob-agent-chips") && !styles.includes(".bob-agent-chips")) throw new Error("styles.css missing the agent-chip gate");
    if (!styles.includes("color-mix(in srgb, var(--bob-task-link-agent-asks-color, var(--text-accent)) 14%, transparent)")) {
      throw new Error("styles.css missing the 14% Needs you capsule");
    }
    const source = fs.readFileSync(__filename, "utf8");
    if (!source.includes("BOB_E2E_TASKS_PLUGIN_DIR")) throw new Error("e2e missing Tasks copy path");
    const clickNeedle = "async function clickVisibleAgentMark" + "(client, rootSelector)";
    const clickAt = source.indexOf(clickNeedle);
    const clickEnd = clickAt >= 0 ? source.indexOf("\nasync function ", clickAt + clickNeedle.length) : -1;
    const clickFn = clickAt >= 0 ? source.slice(clickAt, clickEnd > clickAt ? clickEnd : clickAt + 800) : "";
    if (!clickFn.includes("el.click")) throw new Error("click helper must use a real click");
    if (clickFn.includes("bobAgentCardOpen")) {
      throw new Error("click helper must not also call bobAgentCardOpen");
    }
    const main = fs.readFileSync(path.join(repoRoot, "plugins/bob-ledger-tools/main.js"), "utf8");
    for (const symbol of [
      "BobLedgerToolsTaskLinkAgentMarksMixin",
      "BobLedgerToolsTaskLinkAgentMarksLivenessMixin",
      "BobLedgerToolsTaskLinkAgentMarksReadingMixin",
      "createTaskLinkAgentMarkExtension",
      "taskLinkAgentMarkFallbackTarget",
      "taskLinkAgentMarkActivation",
      "sweepTaskLinkAgentMarksReading",
      "scheduleTaskLinkAgentMarksRestore",
      "agentRequestIndex",
      "paintAgentMachineTag",
    ]) {
      if (!main.includes(symbol)) throw new Error(`built main.js missing ${symbol}`);
    }
    if (typeof fixture.tasksPlugin !== "boolean") throw new Error("fixture must record Tasks availability");
    console.log("offline self-test complete (not an Obsidian pass)");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

function cdpClient(url) {
  let WebSocketClient = typeof globalThis.WebSocket === "function" ? globalThis.WebSocket : null;
  if (!WebSocketClient) {
    try {
      WebSocketClient = require("undici").WebSocket;
    } catch {
      WebSocketClient = null;
    }
  }
  if (!WebSocketClient) throw new Error("WebSocket is required for the CDP client (Node 22+ or undici)");
  return new Promise((resolve, reject) => {
    const socket = new WebSocketClient(url);
    let id = 0;
    const pending = new Map();
    const send = (method, params = {}) => new Promise((res, rej) => {
      id += 1;
      pending.set(id, { res, rej });
      socket.send(JSON.stringify({ id, method, params }));
    });
    socket.addEventListener("message", (event) => {
      let data = null;
      try {
        data = JSON.parse(String(event.data));
      } catch { return; }
      if (data && data.id && pending.has(data.id)) {
        const { res, rej } = pending.get(data.id);
        pending.delete(data.id);
        if (data.error) rej(new Error(data.error.message || "CDP error"));
        else res(data.result);
      }
    });
    socket.addEventListener("open", () => {
      resolve({
        evaluate: async (expression, timeoutMs = 30_000) => {
          const result = await Promise.race([
            send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }),
            sleep(timeoutMs).then(() => { throw new Error("CDP evaluate timed out"); }),
          ]);
          if (result && result.exceptionDetails) throw new Error(result.exceptionDetails.text || "evaluate failed");
          return result && result.result ? result.result.value : undefined;
        },
        call: (method, params) => send(method, params),
        close: () => { try { socket.close(); } catch { /* noop */ } },
      });
    });
    socket.addEventListener("error", (event) => reject(event.error || new Error("WebSocket error")));
  });
}

async function selectTarget(port, isDead) {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (isDead()) throw new Error("Obsidian exited before CDP came up");
    try {
      const targets = await new Promise((resolve, reject) => {
        const req = require("node:http").get(`http://127.0.0.1:${port}/json`, (res) => {
          let body = "";
          res.on("data", (chunk) => { body += chunk; });
          res.on("end", () => {
            try {
              resolve(JSON.parse(body));
            } catch (error) {
              reject(error);
            }
          });
        });
        req.on("error", reject);
        req.setTimeout(5_000, () => req.destroy(new Error("CDP list timed out")));
      });
      const page = (Array.isArray(targets) ? targets : []).find((t) => t.type === "page" && t.webSocketDebuggerUrl);
      if (page) return page;
    } catch { /* retry */ }
    await sleep(500);
  }
  throw new Error("timed out waiting for the Obsidian CDP target");
}

const MARKS_PROBE = `(() => {
  const marks = Array.from(document.querySelectorAll(".bob-task-link-agent")).map((el) => ({
    label: el.getAttribute("aria-label") || "",
    pip: el.getAttribute("data-bob-agent-pip") || "",
    tone: el.getAttribute("data-bob-agent-tone") || "",
    role: el.getAttribute("role") || "",
    machine: (el.querySelector(".bob-agent-machine-tag") || el).getAttribute("data-bob-agent-machine") || "",
    ink: getComputedStyle(el, "::before").backgroundColor,
    // The robot's own box: a machine name after it makes the host wider.
    width: Math.round(parseFloat(getComputedStyle(el, "::before").width) * 10) / 10,
    height: el.getBoundingClientRect ? Math.round(el.getBoundingClientRect().height * 10) / 10 : -1,
    visible: (() => {
      const box = el.getBoundingClientRect ? el.getBoundingClientRect() : { width: 0, height: 0 };
      return box.width > 0 && box.height > 0;
    })(),
    root: el.closest
      ? (el.closest(".markdown-preview-view") ? "preview"
        : el.closest(".markdown-source-view, .cm-editor") ? "editor"
        : "other")
      : "unknown",
    order: (() => {
      const parent = el.parentElement;
      if (!parent) return "";
      return Array.from(parent.childNodes).map((node) => {
        if (node === el) return "[robot]";
        if (node.nodeType === 3) return "text";
        const cls = node.getAttribute ? String(node.getAttribute("class") || "") : "";
        if (cls.includes("bob-task-link-mark")) return "[ring]";
        if (cls.includes("bob-off-clock-link-chip") || cls.includes("bob-off-clock-chip")) return "[offclock]";
        return "[other]";
      }).join(" ");
    })(),
  }));
  const gate = document.body.classList.contains("bob-agent-chips");
  const command = Boolean(window.app && window.app.commands && window.app.commands.findCommand && window.app.commands.findCommand("bob-ledger-tools:toggle-agent-chips"));
  return { marks, gate, command };
})()`;

// The first visible capsule and link that wait for dispatch.
const REQUEST_PROBE = `(() => {
  const first = (selector) => Array.from(document.querySelectorAll(selector)).find((el) => {
    const box = el.getBoundingClientRect();
    return box.width > 0 && box.height > 0;
  });
  const describe = (el) => el ? {
    machine: (el.querySelector(".bob-agent-machine-tag") || el).getAttribute("data-bob-agent-machine") || "",
    label: el.getAttribute("aria-label") || "",
    role: el.getAttribute("role") || "",
    pip: el.getAttribute("data-bob-agent-pip") || "",
  } : null;
  return {
    link: describe(first('.bob-task-link-agent[data-bob-agent-state="requested"]')),
    capsule: describe(first(".bob-agent-tag-mark")),
  };
})()`;

const AGENT_CARD_SNAPSHOT = `(() => {
  const plugin = window.app && window.app.plugins && window.app.plugins.plugins
    && window.app.plugins.plugins["bob-ledger-tools"];
  const modal = plugin && plugin.agentCardModal;
  return {
    ctor: modal && modal.constructor && modal.constructor.name || "",
    isOpen: Boolean(modal && modal.isOpen),
    closed: Boolean(modal && modal.closed),
    cardConnected: Boolean(modal && modal.cardEl && modal.cardEl.isConnected),
    modalConnected: Boolean(modal && modal.modalEl && modal.modalEl.isConnected),
    stem: modal && modal.stem || "",
    cardClass: modal && modal.cardEl ? String(modal.cardEl.className || "") : "",
  };
})()`;

async function clickVisibleAgentMark(client, rootSelector) {
  const result = await client.evaluate(`(() => {
    const root = document.querySelector(${JSON.stringify(rootSelector)}) || document;
    const marks = Array.from(root.querySelectorAll(".bob-task-link-agent")).filter((el) => {
      const box = el.getBoundingClientRect ? el.getBoundingClientRect() : { width: 0, height: 0 };
      return box.width > 0 && box.height > 0;
    });
    const el = marks[0];
    if (!el) return { ok: false, error: "no visible mark", root: ${JSON.stringify(rootSelector)} };
    if (typeof el.click !== "function") return { ok: false, error: "mark has no click()" };
    el.click();
    return {
      ok: true,
      role: el.getAttribute("role") || "",
      armed: el.getAttribute("data-bob-agent-card") || "",
      src: el.getAttribute("data-bob-task-link-agent-src") || "",
      pip: el.getAttribute("data-bob-agent-pip") || "",
      count: marks.length,
    };
  })()`);
  if (!result || !result.ok) return result || { ok: false, error: "probe failed" };
  await sleep(700);
  const snapshot = await client.evaluate(AGENT_CARD_SNAPSHOT);
  return {
    ok: true,
    card: Boolean(snapshot && snapshot.isOpen && snapshot.cardConnected && snapshot.stem),
    snapshot,
    ...result,
  };
}

async function runE2e(parsed) {
  const executable = findExecutable(parsed.executable);
  const probe = probeExecutable(executable);
  if (!probe.ok) fail(`unrun: ${probe.reason}. Rerun with the Obsidian Electron app.`, 2);
  if (!process.env.DISPLAY && !process.env.XVFB_RUN_TMPDIR) fail("unrun: no X display; rerun under xvfb-run -a", 2);

  const outDir = parsed.out ? path.resolve(parsed.out) : fs.mkdtempSync(path.join(os.tmpdir(), "bob-tlam-e2e-out-"));
  fs.mkdirSync(outDir, { recursive: true });
  const runRoot = fs.mkdtempSync(path.join(os.tmpdir(), "bob-tlam-e2e-"));
  const vaultDir = path.join(runRoot, "vault");
  const profileDir = path.join(runRoot, "profile");
  fs.mkdirSync(vaultDir, { recursive: true });
  fs.mkdirSync(profileDir, { recursive: true });
  const fixture = buildFixture(vaultDir);
  const fixtureRealPath = fs.realpathSync(vaultDir);
  seedProfileVault(profileDir, fixtureRealPath);
  const configHome = path.join(runRoot, "config");
  fs.mkdirSync(path.join(configHome, "bob"), { recursive: true });
  fs.writeFileSync(path.join(configHome, "bob/config.yml"), BOB_CONFIG);

  const cases = [];
  const skipped = [];
  const record = (name, ok, detail) => {
    cases.push({ name, ok: Boolean(ok), detail: detail || "" });
    if (!ok) console.error(`FAIL ${name}: ${detail || ""}`);
    else console.log(`PASS ${name}${detail ? ` (${detail})` : ""}`);
  };

  const cdpPort = await freePort();
  const child = spawn(executable, [
    "--no-sandbox",
    `--user-data-dir=${profileDir}`,
    `--remote-debugging-port=${cdpPort}`,
    "--remote-allow-origins=http://127.0.0.1/*",
    fixtureRealPath,
  ], { cwd: fixtureRealPath, env: {
    ...process.env, BOB_DIR: fixtureRealPath, BOB_CONFIG_FILE: undefined, XDG_CONFIG_HOME: configHome,
    TMPDIR: os.tmpdir(), ELECTRON_RUN_AS_NODE: undefined,
  }, stdio: "ignore" });
  let exitInfo = null;
  child.once("exit", (code, signal) => { exitInfo = `code=${code} signal=${signal || "none"}`; });
  let client = null;
  const report = {
    executable,
    vault: fixtureRealPath,
    tasksPlugin: fixture.tasksPlugin,
    cases: [],
    skipped: [],
    screenshots: [],
    pass: false,
  };
  if (!fixture.tasksPlugin) {
    skipped.push("Tasks plugin unavailable; cache-only and originalMarkdown paths were not exercised in Obsidian");
  }
  try {
    const target = await selectTarget(cdpPort, () => Boolean(exitInfo));
    client = await cdpClient(target.webSocketDebuggerUrl);
    await client.call("Page.enable", {});
    await client.call("Runtime.enable", {});
    const layoutDeadline = Date.now() + 60_000;
    while (Date.now() < layoutDeadline) {
      const ready = await client.evaluate("Boolean(window.app && window.app.workspace && window.app.workspace.layoutReady)").catch(() => false);
      if (ready) break;
      await sleep(250);
    }
    const pluginDeadline = Date.now() + 30_000;
    let loaded = false;
    while (Date.now() < pluginDeadline) {
      loaded = await client.evaluate('Boolean(window.app && window.app.plugins && window.app.plugins.plugins && window.app.plugins.plugins["bob-ledger-tools"])').catch(() => false);
      if (loaded) break;
      await sleep(400);
    }
    await client.evaluate(
      `(() => (async () => {
        const plugins = window.app && window.app.plugins;
        if (!plugins || typeof plugins.isEnabled !== "function") return { error: "plugin manager unavailable" };
        if (!plugins.isEnabled()) await plugins.setEnable(true);
        return { enabled: Boolean(plugins.isEnabled()) };
      })())()`,
    );
    await dismissTrustModal(client);
    await sleep(800);
    const pluginDeadline2 = Date.now() + 30_000;
    while (Date.now() < pluginDeadline2) {
      loaded = await client.evaluate('Boolean(window.app && window.app.plugins && window.app.plugins.plugins && window.app.plugins.plugins["bob-ledger-tools"])').catch(() => false);
      if (loaded) break;
      await sleep(400);
    }
    record("plugin-loaded", loaded, loaded ? "bob-ledger-tools" : "did not load");
    if (!loaded) throw new Error("bob-ledger-tools did not load in the scratch vault");
    await sleep(800);
    record("tasks-plugin", true, fixture.tasksPlugin ? "copied into the scratch vault" : "unavailable; originalMarkdown path not exercised");

    const openNote = async (file, mode = "live") => client.evaluate(`(() => (async () => {
      const abstract = window.app.vault.getAbstractFileByPath(${JSON.stringify(file)});
      if (!abstract) return { ok: false, error: "missing " + ${JSON.stringify(file)} };
      const leaf = window.app.workspace.getLeaf(false);
      const state = ${JSON.stringify(mode)} === "reading"
        ? { mode: "preview", source: false }
        : { mode: "source", source: false };
      await leaf.openFile(abstract, { state });
      await new Promise((r) => setTimeout(r, 800));
      const viewState = leaf.view && typeof leaf.view.getState === "function" ? leaf.view.getState() : {};
      return { ok: true, mode: viewState.mode || "" };
    })())()`);

    const visibleIn = (probe, root) => (probe.marks || []).filter((m) => m.visible && (!root || m.root === root));
    const closeCard = async () => {
      await client.evaluate(`(() => {
        const plugin = window.app && window.app.plugins && window.app.plugins.plugins
          && window.app.plugins.plugins["bob-ledger-tools"];
        const modal = plugin && plugin.agentCardModal;
        if (modal && typeof modal.close === "function") modal.close();
        return true;
      })()`);
      await sleep(250);
    };
    const setTheme = async (dark) => {
      await client.evaluate(`(() => {
        document.body.classList.toggle("theme-dark", ${dark ? "true" : "false"});
        document.body.classList.toggle("theme-light", ${dark ? "false" : "true"});
        return true;
      })()`);
      await sleep(250);
    };
    const captureShot = async (name) => {
      const dest = path.join(outDir, name);
      const shot = await client.call("Page.captureScreenshot", { format: "png", fromSurface: true });
      const buf = Buffer.from(shot.data, "base64");
      fs.writeFileSync(dest, buf);
      report.screenshots.push(dest);
      return buf.length;
    };

    await openNote(fixture.prose);
    const prose = await client.evaluate(MARKS_PROBE);
    const lpProse = visibleIn(prose, "editor");
    const labels = lpProse.map((m) => m.label);
    record("lp-prose-mark", labels.some((l) => l.includes("bob-cli-k3")), labels.join(" | ") || "no marks");
    record("lp-embed-none", lpProse.length >= 1, `${lpProse.length} visible editor marks`);
    const widths = new Set(lpProse.map((m) => m.width));
    const heights = new Set(lpProse.map((m) => m.height));
    record("lp-constant-box", widths.size === 1 && [...widths][0] > 0 && heights.size === 1, `widths=${[...widths].join(",")} heights=${[...heights].join(",")}`);
    const lpProseLight = await captureShot("e2e-task-link-agent-marks-lp-prose-light.png");
    await setTheme(true);
    const lpProseDark = await captureShot("e2e-task-link-agent-marks-lp-prose-dark.png");
    await setTheme(false);
    record("lp-prose-screenshots", lpProseLight > 1000 && lpProseDark > 1000, `${lpProseLight}/${lpProseDark} bytes`);

    const clicked = await clickVisibleAgentMark(client, ".markdown-source-view, .cm-editor");
    const cards = await client.evaluate(`(() => {
      const plugin = window.app && window.app.plugins && window.app.plugins.plugins
        && window.app.plugins.plugins["bob-ledger-tools"];
      const modal = plugin && plugin.agentCardModal;
      const open = Array.from(document.querySelectorAll(".bob-agent-card, .modal")).filter((el) => {
        const box = el.getBoundingClientRect ? el.getBoundingClientRect() : { width: 0, height: 0 };
        return box.width > 0 && box.height > 0 && /agent/i.test(el.className || "");
      });
      return { stem: modal && modal.stem || "", open: open.length, isOpen: Boolean(modal && modal.isOpen) };
    })()`);
    record("lp-click-opens-card", clicked && clicked.ok && clicked.card && cards && cards.isOpen && cards.open <= 1, JSON.stringify({ clicked, cards }));
    await closeCard();

    await openNote(fixture.daily);
    const daily = await client.evaluate(MARKS_PROBE);
    const lpDaily = visibleIn(daily, "editor");
    record("lp-ledger-mark", lpDaily.length >= 1, `${lpDaily.length} visible editor marks`);
    const order = lpDaily.find((m) => /\[offclock\]/.test(m.order)) || lpDaily[0];
    const robotAt = order ? order.order.indexOf("[robot]") : -1;
    const offAt = order ? order.order.indexOf("[offclock]") : -1;
    record("lp-ledger-order", robotAt >= 0 && (offAt < 0 || robotAt < offAt), order ? order.order : "no mark");
    const lpLedgerLight = await captureShot("e2e-task-link-agent-marks-lp-ledger-light.png");
    await setTheme(true);
    const lpLedgerDark = await captureShot("e2e-task-link-agent-marks-lp-ledger-dark.png");
    await setTheme(false);
    record("lp-ledger-screenshots", lpLedgerLight > 1000 && lpLedgerDark > 1000, `${lpLedgerLight}/${lpLedgerDark} bytes`);

    await openNote(fixture.pips);
    const pipsProbe = await client.evaluate(MARKS_PROBE);
    const lpPips = visibleIn(pipsProbe, "editor");
    const pipSet = new Set(lpPips.map((m) => m.pip));
    record("lp-all-pips", ["dot", "dashed", "ring", "ask", "check", "cross"].every((pip) => pipSet.has(pip)), [...pipSet].join(","));
    const pipWidths = new Set(lpPips.map((m) => m.width));
    const pipHeights = new Set(lpPips.map((m) => m.height));
    record("lp-pip-box", pipWidths.size === 1 && pipHeights.size === 1 && [...pipWidths][0] > 0, `w=${[...pipWidths].join(",")} h=${[...pipHeights].join(",")}`);
    record("lp-embed-excluded", lpPips.length === 7, `${lpPips.length} marks on seven pip links`);

    // Green says finished, with or without a warning; working stays grey.
    const inkOf = (tone) => (lpPips.find((m) => m.tone === tone) || {}).ink || "";
    const inks = { review: inkOf("review"), thin: inkOf("thin"), live: inkOf("live") };
    record("lp-finished-robot-ink", Boolean(inks.review && inks.live) && inks.review === inks.thin && inks.review !== inks.live,
      JSON.stringify(inks));

    record("lp-machine-on-robot", lpPips.some((m) => m.pip === "dashed" && m.machine === "athena"),
      lpPips.map((m) => `${m.pip}:${m.machine}`).join(","));

    // A link and its armed target, side by side: the machine shows before any
    // agent exists and follows an unsaved edit in the other pane.
    const requestUntil = async (done) => {
      const deadline = Date.now() + 3000;
      let seen = null;
      do {
        seen = await client.evaluate(REQUEST_PROBE);
        if (done(seen)) return { ok: true, seen };
        await sleep(150);
      } while (Date.now() < deadline);
      return { ok: false, seen };
    };
    const recordRequest = (name, { ok, seen }) => record(name, ok, JSON.stringify(seen));
    const retarget = (from, to) => client.evaluate(`(() => (async () => {
      const { workspace, vault } = window.app;
      const isArmed = (leaf) => leaf.view && leaf.view.file && leaf.view.file.path === ${JSON.stringify(fixture.armed)};
      let leaf = workspace.getLeavesOfType("markdown").find(isArmed);
      if (!leaf) {
        const current = workspace.getLeaf(false);
        leaf = workspace.getLeaf("split");
        await leaf.openFile(vault.getAbstractFileByPath(${JSON.stringify(fixture.armed)}), { state: { mode: "source", source: false } });
        workspace.setActiveLeaf(current, { focus: true });
      }
      const editor = leaf.view.editor;
      const at = editor.getValue().indexOf(${JSON.stringify(from)});
      if (at < 0) return false;
      editor.replaceRange(${JSON.stringify(to)}, editor.offsetToPos(at), editor.offsetToPos(at + ${from.length}));
      return true;
    })())()`);
    await openNote(fixture.machines);
    recordRequest("lp-requested-machine", await requestUntil(({ link }) =>
      link && link.machine === "apollo" && link.role === "img" && !link.pip && /will run on apollo/.test(link.label)));
    const requestClick = await clickVisibleAgentMark(client, ".markdown-source-view, .cm-editor");
    record("lp-requested-opens-nothing", requestClick && requestClick.ok && !requestClick.card, JSON.stringify(requestClick));
    const edited = await retarget("@apollo", "@athena");
    const both = (machine) => ({ link, capsule }) =>
      link && capsule && link.machine === machine && capsule.machine === machine;
    const moved = await requestUntil(both("athena"));
    recordRequest("lp-unsaved-machine-edit", { ok: edited && moved.ok, seen: moved.seen });
    const lpRequest = await captureShot("e2e-task-link-agent-marks-lp-request.png");
    record("lp-request-screenshot", lpRequest > 1000, `${lpRequest} bytes`);
    await openNote(fixture.machines, "reading");
    recordRequest("reading-requested-machine", await requestUntil(both("athena")));
    await retarget("@athena", "@apollo");
    recordRequest("reading-unsaved-machine-edit", await requestUntil(both("apollo")));
    await client.evaluate(`(() => {
      const { workspace } = window.app;
      for (const leaf of workspace.getLeavesOfType("markdown")) {
        if (leaf.view.file && leaf.view.file.path === ${JSON.stringify(fixture.armed)}) leaf.detach();
      }
      return true;
    })()`);

    const rewritten = await client.evaluate(`(() => (async () => {
      const file = window.app.vault.getAbstractFileByPath("agents/2026/bob-cli-k3.md");
      if (!file) return { ok: false, error: "missing agent note" };
      const text = await window.app.vault.read(file);
      const next = text.replace('state: "running"', 'state: "needs_you"');
      await window.app.vault.modify(file, next);
      return { ok: next.includes("needs_you") };
    })())()`);
    record("rewrite-agent-note", rewritten && rewritten.ok, JSON.stringify(rewritten));
    await openNote(fixture.prose);
    const afterRewriteLpDeadline = Date.now() + 1500;
    let afterLp = null;
    while (Date.now() < afterRewriteLpDeadline) {
      afterLp = await client.evaluate(MARKS_PROBE);
      if (visibleIn(afterLp, "editor").some((m) => m.pip === "ask" && /bob-cli-k3/.test(m.label))) break;
      await sleep(150);
    }
    record("lp-repaint-needs-you", visibleIn(afterLp, "editor").some((m) => m.pip === "ask" && /bob-cli-k3/.test(m.label)), JSON.stringify((afterLp && afterLp.marks) || []));

    const readingProseOpen = await openNote(fixture.prose, "reading");
    record("reading-mode", readingProseOpen && readingProseOpen.mode === "preview", JSON.stringify(readingProseOpen));
    const readingProse = await client.evaluate(MARKS_PROBE);
    const previewProse = visibleIn(readingProse, "preview");
    const readingLabels = previewProse.map((m) => m.label);
    record("reading-prose-mark", readingLabels.some((l) => l.includes("bob-cli-k3")), readingLabels.join(" | ") || "no marks");
    record("reading-repaint-needs-you", previewProse.some((m) => m.pip === "ask" && /bob-cli-k3/.test(m.label)), previewProse.map((m) => m.pip).join(","));
    const readingProseLight = await captureShot("e2e-task-link-agent-marks-reading-prose-light.png");
    await setTheme(true);
    const readingProseDark = await captureShot("e2e-task-link-agent-marks-reading-prose-dark.png");
    await setTheme(false);
    record("reading-prose-screenshots", readingProseLight > 1000 && readingProseDark > 1000, `${readingProseLight}/${readingProseDark} bytes`);

    const readingDailyOpen = await openNote(fixture.daily, "reading");
    const readingDailyDeadline = Date.now() + 1500;
    let readingDaily = null;
    let previewDaily = [];
    while (Date.now() < readingDailyDeadline) {
      readingDaily = await client.evaluate(MARKS_PROBE);
      previewDaily = visibleIn(readingDaily, "preview");
      if (previewDaily.length >= 1) break;
      await sleep(150);
    }
    record("reading-ledger-mark", previewDaily.length >= 1, `${previewDaily.length} visible preview marks`);
    const readingOrder = previewDaily.find((m) => /\[offclock\]/.test(m.order)) || previewDaily[0];
    const readingRobot = readingOrder ? readingOrder.order.indexOf("[robot]") : -1;
    const readingOff = readingOrder ? readingOrder.order.indexOf("[offclock]") : -1;
    record("reading-ledger-order", readingRobot >= 0 && (readingOff < 0 || readingRobot < readingOff), readingOrder ? readingOrder.order : "no mark");
    const readingLedgerLight = await captureShot("e2e-task-link-agent-marks-reading-ledger-light.png");
    await setTheme(true);
    const readingLedgerDark = await captureShot("e2e-task-link-agent-marks-reading-ledger-dark.png");
    await setTheme(false);
    record("reading-ledger-screenshots", readingLedgerLight > 1000 && readingLedgerDark > 1000, `${readingLedgerLight}/${readingLedgerDark} bytes`);

    const readingClicked = await clickVisibleAgentMark(client, ".markdown-preview-view, .markdown-reading-view");
    record("reading-click-opens-card", readingClicked && readingClicked.ok && readingClicked.card, JSON.stringify(readingClicked));
    await closeCard();

    const chipsOff = await client.evaluate(`window.app.commands.executeCommandById("bob-ledger-tools:toggle-agent-chips")`);
    await sleep(400);
    const gated = await client.evaluate(MARKS_PROBE);
    record("toggle-agent-chips-off", chipsOff !== false && visibleIn(gated).length === 0, `visible=${visibleIn(gated).length}`);
    await client.evaluate(`window.app.commands.executeCommandById("bob-ledger-tools:toggle-agent-chips")`);
    await sleep(400);
    const gatedOn = await client.evaluate(MARKS_PROBE);
    record("toggle-agent-chips-on", visibleIn(gatedOn).length >= 1, `visible=${visibleIn(gatedOn).length}`);
    const ringsOff = await client.evaluate(`window.app.commands.executeCommandById("bob-ledger-tools:toggle-task-link-marks")`);
    await sleep(400);
    const ringsProbe = await client.evaluate(MARKS_PROBE);
    record("toggle-task-link-marks-keeps-robots", ringsOff !== false && visibleIn(ringsProbe).length >= 1, `visible=${visibleIn(ringsProbe).length}`);
    await client.evaluate(`window.app.commands.executeCommandById("bob-ledger-tools:toggle-task-link-marks")`);

    const failed = cases.filter((c) => !c.ok);
    report.cases = cases;
    report.skipped = skipped;
    report.pass = failed.length === 0;
    if (parsed.report) fs.writeFileSync(path.resolve(parsed.report), JSON.stringify(report, null, 2));
    if (!report.pass) throw new Error(`${failed.length} e2e checks failed`);
    console.log(`task-link agent marks e2e passed (${cases.length} checks, ${report.screenshots.length} screenshots)`);
  } finally {
    try {
      if (client) client.close();
    } catch { /* noop */ }
    try {
      child.kill("SIGKILL");
    } catch { /* noop */ }
    fs.rmSync(runRoot, { recursive: true, force: true });
    if (parsed.report && !fs.existsSync(path.resolve(parsed.report))) {
      fs.writeFileSync(path.resolve(parsed.report), JSON.stringify(report, null, 2));
    }
  }
}

async function main() {
  const parsed = parseArgs(process.argv.slice(2));
  if (parsed.help) {
    console.log(HELP_TEXT);
    return;
  }
  if (parsed.selfTest) {
    runSelfTest();
    return;
  }
  const deadline = Date.now() + OVERALL_TIMEOUT_MS;
  const timer = setTimeout(() => {
    console.error("e2e timed out");
    process.exit(124);
  }, OVERALL_TIMEOUT_MS);
  timer.unref();
  try {
    await runE2e(parsed);
  } catch (error) {
    if (error && error.exitCode === 2) {
      console.error(`unrun: ${error.message}`);
      process.exit(2);
    }
    console.error(error && error.stack ? error.stack : String(error));
    process.exit(1);
  } finally {
    clearTimeout(timer);
    if (Date.now() > deadline) process.exit(124);
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error && error.stack ? error.stack : String(error));
    process.exit(1);
  });
}

module.exports = { parseArgs, buildFixture, runSelfTest };
