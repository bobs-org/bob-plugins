#!/usr/bin/env node
// Render production task-link agent mark CSS in Chromium across themes,
// zoom levels, and forced colors. Dev-only; the contract is in agent-chips.md.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");
const { pathToFileURL } = require("node:url");

const repoRoot = path.resolve(__dirname, "..");
const MARKS = 84;
const MIN_CONTRAST = 4.5;
// Finished and failed robots are icons, not text, on each of the four open lanes.
const MIN_ROBOT_CONTRAST = 3;
const OVER_ROBOTS = 12;

function parseArgs(argv) {
  const args = { out: path.join("/tmp", "bob-task-link-agent-marks-preview") };
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === "--out" && argv[index + 1]) args.out = path.resolve(argv[++index]);
    else if (argv[index] === "--help" || argv === "-h") {
      console.log("Usage: node scripts/preview-task-link-agent-marks.cjs [--out DIRECTORY]");
      process.exit(0);
    } else throw new Error(`Unknown argument: ${argv[index]}`);
  }
  return args;
}

function findChromium() {
  if (process.env.CHROMIUM_PATH && fs.existsSync(process.env.CHROMIUM_PATH)) return process.env.CHROMIUM_PATH;
  for (const name of ["chromium", "chromium-browser", "google-chrome", "google-chrome-stable"]) {
    const found = spawnSync("which", [name], { encoding: "utf8" });
    if (found.status === 0 && found.stdout.trim()) return found.stdout.trim();
  }
  const cache = path.join(os.homedir(), ".cache/ms-playwright");
  if (fs.existsSync(cache)) {
    const candidates = [];
    for (const browserDir of fs.readdirSync(cache)) {
      if (!browserDir.startsWith("chromium-")) continue;
      for (const platformDir of ["chrome-linux64", "chrome-linux", "chrome-headless-shell-linux64"]) {
        for (const name of ["chrome", "chrome-headless-shell", "Chromium"]) {
          const executable = path.join(cache, browserDir, platformDir, name);
          if (fs.existsSync(executable)) candidates.push(executable);
        }
      }
    }
    if (candidates.length) return candidates.sort().at(-1);
  }
  throw new Error("Could not find headless Chromium. Set CHROMIUM_PATH to an installed browser executable.");
}

function makeHtml({ css }) {
  return fs.readFileSync(path.join(__dirname, "preview-task-link-agent-marks.template.html"), "utf8")
    .replace("__PRODUCTION_CSS__", () => css);
}

class CdpClient {
  constructor(socket) {
    this.socket = socket;
    this.nextId = 1;
    this.pending = new Map();
    socket.addEventListener("message", (event) => {
      const message = JSON.parse(event.data);
      if (!message.id || !this.pending.has(message.id)) return;
      const pending = this.pending.get(message.id);
      this.pending.delete(message.id);
      if (message.error) pending.reject(new Error(`${pending.method}: ${message.error.message || JSON.stringify(message.error)}`));
      else pending.resolve(message.result || {});
    });
  }

  static async connect(endpoint) {
    let WebSocketClient = typeof globalThis.WebSocket === "function" ? globalThis.WebSocket : null;
    if (!WebSocketClient) {
      try { WebSocketClient = require("undici").WebSocket || null; }
      catch (error) { WebSocketClient = null; }
    }
    if (!WebSocketClient) throw new Error("The preview needs Node 22+ WebSocket or the undici WebSocket client.");
    const socket = new WebSocketClient(endpoint);
    await new Promise((resolve, reject) => {
      socket.addEventListener("open", resolve, { once: true });
      socket.addEventListener("error", reject, { once: true });
    });
    return new CdpClient(socket);
  }

  call(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, method });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }

  async evaluate(expression) {
    const response = await this.call("Runtime.evaluate", {
      expression, awaitPromise: true, returnByValue: true, userGesture: true,
    });
    if (response.exceptionDetails) {
      throw new Error(response.exceptionDetails.exception && response.exceptionDetails.exception.description || response.exceptionDetails.text);
    }
    return response.result && response.result.value;
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForFile(file, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (fs.existsSync(file)) return;
    await sleep(50);
  }
  throw new Error(`Timed out waiting for ${file}`);
}

async function waitForPreview(client) {
  const start = Date.now();
  let lastState = null;
  while (Date.now() - start < 15000) {
    lastState = await client.evaluate("({ ready: Boolean(window.taskLinkAgentMarksPreview), error: window.__previewError || '' })");
    if (lastState.error) throw new Error(`Preview page error: ${lastState.error}`);
    if (lastState.ready) return;
    await sleep(50);
  }
  throw new Error(`Task link agent marks preview did not become ready: ${JSON.stringify(lastState)}`);
}

async function capturePage(client, output) {
  await client.evaluate("document.fonts && document.fonts.ready");
  await client.evaluate("new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))");
  const metrics = await client.call("Page.getLayoutMetrics");
  const width = Math.ceil(metrics.cssContentSize.width);
  const height = Math.ceil(metrics.cssContentSize.height);
  const response = await client.call("Page.captureScreenshot", {
    format: "png", fromSurface: true, captureBeyondViewport: true,
    clip: { x: 0, y: 0, width, height, scale: 1 },
  });
  fs.writeFileSync(output, Buffer.from(response.data, "base64"));
}

// Launch headless Chromium on the preview page. `extraArgs` carry flags such
// as `--force-prefers-reduced-motion`. Chromium's DevTools socket lives under
// its profile and TMPDIR, so both stay short (`/tmp`) to dodge the Unix
// socket path limit on long workspace paths. Returns `{client, version,
// close}`.
async function openPreviewPage(htmlFile, extraArgs = []) {
  const chromium = findChromium();
  const profile = fs.mkdtempSync(path.join("/tmp", "bob-task-link-agent-marks-chromium-"));
  const child = spawn(chromium, [
    "--headless=new", "--disable-gpu", "--no-sandbox", "--hide-scrollbars",
    "--remote-debugging-port=0", `--user-data-dir=${profile}`, ...extraArgs, "about:blank",
  ], { stdio: "ignore", env: { ...process.env, TMPDIR: "/tmp" } });
  let client = null;
  const close = async () => {
    if (client) {
      try { client.socket.close(); } catch (error) { /* best-effort */ }
    }
    if (child.exitCode === null && child.signalCode === null) {
      await new Promise((resolve) => {
        child.once("exit", resolve);
        child.kill("SIGTERM");
      });
    }
    await sleep(250);
    try {
      fs.rmSync(profile, { recursive: true, force: true });
    } catch (error) {
      await sleep(500);
      try {
        fs.rmSync(profile, { recursive: true, force: true });
      } catch (ignored) { /* best-effort profile cleanup */ }
    }
  };
  try {
    const activePortFile = path.join(profile, "DevToolsActivePort");
    await waitForFile(activePortFile);
    const port = fs.readFileSync(activePortFile, "utf8").split(/\s+/)[0];
    let pageInfo = null;
    for (let attempt = 0; attempt < 40; attempt += 1) {
      const pages = await fetch(`http://127.0.0.1:${port}/json/list`).then((response) => response.json());
      pageInfo = pages.find((page) => page.type === "page");
      if (pageInfo) break;
      await sleep(100);
    }
    if (!pageInfo) throw new Error("Chromium did not publish a DevTools page.");
    client = await CdpClient.connect(pageInfo.webSocketDebuggerUrl);
    await client.call("Page.enable");
    await client.call("Runtime.enable");
    await client.call("Page.navigate", { url: pathToFileURL(htmlFile).href });
    await waitForPreview(client);
    const browser = await client.call("Browser.getVersion");
    return { client, version: browser.product || "Chromium", close };
  } catch (error) {
    await close();
    throw error;
  }
}

// What the robot colors must say: finished is one ink, failed is another, and
// neither is the working grey. Only a finish with a warning splits its badge
// from its robot.
function robotProblems({ over, faintest, inks }) {
  const problems = [];
  if (over !== OVER_ROBOTS) problems.push(`measured ${over} finished and failed robots, expected ${OVER_ROBOTS}`);
  if (!faintest || faintest.ratio < MIN_ROBOT_CONTRAST) {
    problems.push(faintest
      ? `the ${faintest.tone} robot on ${faintest.on} is ${faintest.ratio.toFixed(2)}:1`
      : "no finished or failed robot was measured");
  }
  const one = (tone, layer) => {
    const colors = inks[tone] ? inks[tone][layer] : [];
    if (colors.length !== 1) problems.push(`${tone} ${layer} paint ${colors.length} colors, expected one`);
    return colors[0];
  };
  const [review, thin, live, failed] = ["review", "thin", "live", "failed"].map((tone) => one(tone, "robots"));
  if (review !== thin) problems.push(`finished robots differ: ${review} and ${thin}`);
  if (review === live) problems.push(`a finished robot looks like a working one: ${review}`);
  if (failed === live || failed === review) problems.push(`a failed robot has another state's ink: ${failed}`);
  if (one("review", "badges") !== review) problems.push("the review badge does not match its robot");
  if (one("failed", "badges") !== failed) problems.push("the failed badge does not match its robot");
  if (one("thin", "badges") === thin) problems.push("the warning badge matches its robot");
  return problems;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  fs.mkdirSync(args.out, { recursive: true });
  const css = ["bob-sase", "bob-navigation-hotkeys", "bob-ledger-tools"]
    .map((plugin) => fs.readFileSync(path.join(repoRoot, "plugins", plugin, "styles.css"), "utf8")).join("\n");
  const htmlFile = path.join(args.out, "index.html");
  fs.writeFileSync(htmlFile, makeHtml({ css }));
  const matrix = [];
  const problems = [];
  let browserName = "Chromium";
  const page = await openPreviewPage(htmlFile);
  try {
    const { client } = page;
    browserName = page.version;
    await client.call("Emulation.setDeviceMetricsOverride", {
      width: 1100, height: 1500, deviceScaleFactor: 1, mobile: false,
    });
    for (const theme of ["light", "dark"]) {
      for (const zoom of [100, 200]) {
        await client.evaluate(`window.taskLinkAgentMarksPreview.render(${JSON.stringify(theme)}); document.documentElement.style.zoom = "${zoom}%";`);
        const screenshot = path.join(args.out, `${theme}-${zoom}.png`);
        await capturePage(client, screenshot);
        const entry = {
          theme, zoom, marks: await client.evaluate("document.querySelectorAll('.bob-task-link-agent').length"),
          ...await client.evaluate("window.taskLinkAgentMarksPreview.measure()"), screenshot: path.basename(screenshot),
        };
        matrix.push(entry);
        if (entry.marks !== MARKS) problems.push(`${theme} ${zoom}% rendered ${entry.marks} marks, expected ${MARKS}`);
        if (entry.lowest.ratio < MIN_CONTRAST) {
          problems.push(`${theme} ${zoom}%: ${entry.lowest.hue} on ${entry.lowest.on} is ${entry.lowest.ratio.toFixed(2)}:1`);
        }
        if (JSON.stringify(entry.bare) !== JSON.stringify(entry.tagged)) {
          problems.push(`${theme} ${zoom}%: a machine moves the robot from ${entry.bare} to ${entry.tagged}`);
        }
        problems.push(...robotProblems(entry).map((problem) => `${theme} ${zoom}%: ${problem}`));
      }
    }
    await client.call("Emulation.setEmulatedMedia", { features: [{ name: "forced-colors", value: "active" }] });
    await client.evaluate("window.taskLinkAgentMarksPreview.render('light'); document.documentElement.style.zoom = '100%';");
    const forced = path.join(args.out, "forced-colors-100.png");
    await capturePage(client, forced);
    matrix.push({ theme: "forced-colors", zoom: 100, marks: await client.evaluate("document.querySelectorAll('.bob-task-link-agent').length"), screenshot: path.basename(forced) });
  } finally {
    await page.close();
  }
  const summary = {
    browser: browserName,
    rendererRevision: spawnSync("git", ["rev-parse", "--short=12", "HEAD"], { cwd: repoRoot, encoding: "utf8" }).stdout.trim(),
    matrix,
  };
  fs.writeFileSync(path.join(args.out, "summary.json"), `${JSON.stringify(summary, null, 2)}\n`);
  const lines = [
    "# Task-link agent marks Chromium preview",
    "",
    `- Browser: ${summary.browser}.`,
    `- Renderer checkout revision: ${summary.rendererRevision}.`,
    "- Fixtures: plain prose, In Progress lane wash, callout, a Pomodoro ledger row next to an off-clock chip,",
    "  task capsules on every open lane, finished, working, and failed robots on every open lane,",
    "  every machine color, and the pills of opener rows, the recipe card and the Task Card.",
    "- Matrix: every pip in light and dark at 100% and 200% zoom, plus forced colors.",
    `- Checked: machine names have at least ${MIN_CONTRAST}:1 contrast and never move their robot.`,
    `- Checked: finished robots share one ink, failed robots have another, neither is the working ink, and all have at least ${MIN_ROBOT_CONTRAST}:1 contrast.`,
    "",
    "| Theme | Zoom | Marks | Lowest name contrast | Lowest robot contrast | Screenshot |",
    "| --- | ---: | ---: | --- | --- | --- |",
    ...matrix.map(({ theme, zoom, marks, lowest, faintest, screenshot }) => `| ${theme} | ${zoom}% | ${marks} | ${
      lowest ? `${lowest.ratio.toFixed(2)}:1, ${lowest.hue} on ${lowest.on}` : ""} | ${
      faintest ? `${faintest.ratio.toFixed(2)}:1, ${faintest.tone} on ${faintest.on}` : ""} | ${screenshot} |`),
    "",
  ];
  fs.writeFileSync(path.join(args.out, "summary.md"), `${lines.join("\n")}\n`);
  console.log(`Task-link agent marks preview written to ${args.out}`);
  console.log(`${matrix.length} screenshot renders across light, dark, and forced colors.`);
  if (problems.length) throw new Error(problems.join("\n"));
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error && error.stack ? error.stack : error);
    process.exitCode = 1;
  });
}

module.exports = { findChromium };
