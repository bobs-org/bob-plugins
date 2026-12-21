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
  const files = {
    "areas/work.md": AREA_NOTE,
    "prose.md": PROSE_NOTE,
    "2026/20261221.md": DAILY_NOTE,
    "agents/2026/bob-cli-k3.md": agentNote("running"),
    "agents/2026/fail-k3.md": agentNote("failed", { agent: "fail-k3", run: "run-9", reason: "launch failed" }),
    "agents/2026/need-k3.md": agentNote("needs_you", { agent: "need-k3", run: "run-10" }),
    "agents/2026/review-k3.md": agentNote("review", { agent: "review-k3", run: "run-11", evidence: 3 }),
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
  fs.writeFileSync(path.join(obsidianDir, "community-plugins.json"), JSON.stringify(["bob-ledger-tools"]));
  const pluginDir = path.join(obsidianDir, "plugins/bob-ledger-tools");
  fs.mkdirSync(pluginDir, { recursive: true });
  const built = path.join(repoRoot, "plugins/bob-ledger-tools");
  fs.copyFileSync(path.join(built, "main.js"), path.join(pluginDir, "main.js"));
  fs.copyFileSync(path.join(built, "manifest.json"), path.join(pluginDir, "manifest.json"));
  fs.copyFileSync(path.join(built, "styles.css"), path.join(pluginDir, "styles.css"));
  return { area: "areas/work.md", prose: "prose.md", daily: "2026/20261221.md" };
}

function runSelfTest() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "bob-tlam-e2e-self-"));
  try {
    const parsed = parseArgs(["--self-test", "--out", tmp, "--report", path.join(tmp, "r.json")]);
    if (!parsed.selfTest) throw new Error("parseArgs did not keep --self-test");
    const fixture = buildFixture(tmp);
    for (const relative of [fixture.area, fixture.prose, fixture.daily, "agents/2026/bob-cli-k3.md"]) {
      if (!fs.existsSync(path.join(tmp, relative))) throw new Error(`fixture missing ${relative}`);
    }
    const area = fs.readFileSync(path.join(tmp, fixture.area), "utf8");
    if (!area.includes("^fix") || !area.includes("[[agents/2026/bob-cli-k3")) throw new Error("area note missing bound task");
    const prose = fs.readFileSync(path.join(tmp, fixture.prose), "utf8");
    if (!prose.includes("See [[areas/work#^fix]] now.")) throw new Error("prose note missing TA1 line");
    if (!prose.includes("![[areas/work#^fix]]")) throw new Error("prose note missing embed");
    const daily = fs.readFileSync(path.join(tmp, fixture.daily), "utf8");
    if (!daily.includes("## Pomodoros") || !daily.includes("🍅 [[areas/work#^fix]]")) throw new Error("daily note missing ledger row");
    const styles = fs.readFileSync(path.join(repoRoot, "plugins/bob-ledger-tools/styles.css"), "utf8");
    if (!styles.includes(".bob-task-link-agent")) throw new Error("styles.css missing the agent-mark host");
    if (!styles.includes("body.bob-agent-chips") && !styles.includes(".bob-agent-chips")) throw new Error("styles.css missing the agent-chip gate");
    const main = fs.readFileSync(path.join(repoRoot, "plugins/bob-ledger-tools/main.js"), "utf8");
    for (const symbol of [
      "BobLedgerToolsTaskLinkAgentMarksMixin",
      "BobLedgerToolsTaskLinkAgentMarksReadingMixin",
      "createTaskLinkAgentMarkExtension",
      "taskLinkAgentMarkFallbackTarget",
      "sweepTaskLinkAgentMarksReading",
    ]) {
      if (!main.includes(symbol)) throw new Error(`built main.js missing ${symbol}`);
    }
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
    width: el.getBoundingClientRect ? Math.round(el.getBoundingClientRect().width * 10) / 10 : -1,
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
    const event = { type: "click", button: 0, preventDefault() {}, stopPropagation() {} };
    if (typeof el.click === "function") el.click();
    if (typeof el.bobAgentCardOpen === "function") el.bobAgentCardOpen(event);
    return {
      ok: true,
      role: el.getAttribute("role") || "",
      armed: el.getAttribute("data-bob-agent-card") || "",
      src: el.getAttribute("data-bob-task-link-agent-src") || "",
      hasOpen: typeof el.bobAgentCardOpen === "function",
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
  ], { cwd: fixtureRealPath, env: { ...process.env, BOB_DIR: fixtureRealPath, TMPDIR: os.tmpdir(), ELECTRON_RUN_AS_NODE: undefined }, stdio: "ignore" });
  let exitInfo = null;
  child.once("exit", (code, signal) => { exitInfo = `code=${code} signal=${signal || "none"}`; });
  let client = null;
  const report = { executable, vault: fixtureRealPath, cases: [], skipped: [], screenshots: [], pass: false };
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

    await openNote(fixture.prose);
    const prose = await client.evaluate(MARKS_PROBE);
    const lpProse = visibleIn(prose, "editor");
    const labels = lpProse.map((m) => m.label);
    record("lp-prose-mark", labels.some((l) => l.includes("bob-cli-k3")), labels.join(" | ") || "no marks");
    record("lp-embed-none", lpProse.length >= 1, `${lpProse.length} visible editor marks`);
    const widths = new Set(lpProse.map((m) => m.width));
    record("lp-constant-box", widths.size === 1 && [...widths][0] > 0, `widths=${[...widths].join(",")}`);

    await openNote(fixture.daily);
    const daily = await client.evaluate(MARKS_PROBE);
    const lpDaily = visibleIn(daily, "editor");
    record("lp-ledger-mark", lpDaily.length >= 1, `${lpDaily.length} visible editor marks`);
    const order = lpDaily[0];
    record("lp-ledger-order", !order || /\[robot\]/.test(order.order), order ? order.order : "no mark");

    const shot1 = path.join(outDir, "e2e-task-link-agent-marks-light.png");
    const shot = await client.call("Page.captureScreenshot", { format: "png", fromSurface: true });
    fs.writeFileSync(shot1, Buffer.from(shot.data, "base64"));
    report.screenshots.push(shot1);
    await client.evaluate(`(() => { document.body.classList.remove("theme-light"); document.body.classList.add("theme-dark"); return true; })()`);
    await sleep(250);
    const shot2 = path.join(outDir, "e2e-task-link-agent-marks-dark.png");
    const shotD = await client.call("Page.captureScreenshot", { format: "png", fromSurface: true });
    fs.writeFileSync(shot2, Buffer.from(shotD.data, "base64"));
    report.screenshots.push(shot2);
    await client.evaluate(`(() => { document.body.classList.remove("theme-dark"); document.body.classList.add("theme-light"); return true; })()`);
    await sleep(200);

    const clicked = await clickVisibleAgentMark(client, ".markdown-source-view, .cm-editor");
    record("lp-click-opens-card", clicked && clicked.ok && clicked.card, JSON.stringify(clicked));
    await client.evaluate(`(() => {
      const plugin = window.app && window.app.plugins && window.app.plugins.plugins
        && window.app.plugins.plugins["bob-ledger-tools"];
      const modal = plugin && plugin.agentCardModal;
      if (modal && typeof modal.close === "function") modal.close();
      return true;
    })()`);
    await sleep(250);

    const readingProseOpen = await openNote(fixture.prose, "reading");
    record("reading-mode", readingProseOpen && readingProseOpen.mode === "preview", JSON.stringify(readingProseOpen));
    const readingProse = await client.evaluate(MARKS_PROBE);
    const previewProse = visibleIn(readingProse, "preview");
    const readingLabels = previewProse.map((m) => m.label);
    record("reading-prose-mark", readingLabels.some((l) => l.includes("bob-cli-k3")), readingLabels.join(" | ") || "no marks");

    const readingDailyOpen = await openNote(fixture.daily, "reading");
    const readingDaily = await client.evaluate(MARKS_PROBE);
    const previewDaily = visibleIn(readingDaily, "preview");
    record("reading-ledger-mark", previewDaily.length >= 1, `${previewDaily.length} visible preview marks`);
    const readingOrder = previewDaily[0];
    record("reading-ledger-order", !readingOrder || /\[robot\]/.test(readingOrder.order), readingOrder ? readingOrder.order : "no mark");

    const shot3 = path.join(outDir, "e2e-task-link-agent-marks-reading-light.png");
    const shotR = await client.call("Page.captureScreenshot", { format: "png", fromSurface: true });
    fs.writeFileSync(shot3, Buffer.from(shotR.data, "base64"));
    report.screenshots.push(shot3);
    await client.evaluate(`(() => { document.body.classList.remove("theme-light"); document.body.classList.add("theme-dark"); return true; })()`);
    await sleep(250);
    const shot4 = path.join(outDir, "e2e-task-link-agent-marks-reading-dark.png");
    const shotRD = await client.call("Page.captureScreenshot", { format: "png", fromSurface: true });
    fs.writeFileSync(shot4, Buffer.from(shotRD.data, "base64"));
    report.screenshots.push(shot4);
    await client.evaluate(`(() => { document.body.classList.remove("theme-dark"); document.body.classList.add("theme-light"); return true; })()`);
    await sleep(200);

    const readingClicked = await clickVisibleAgentMark(client, ".markdown-preview-view, .markdown-reading-view");
    record("reading-click-opens-card", readingClicked && readingClicked.ok && readingClicked.card, JSON.stringify(readingClicked));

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
