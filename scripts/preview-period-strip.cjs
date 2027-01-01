#!/usr/bin/env node
// Render the production period strip and parts table in Chromium under an
// Obsidian baseline stylesheet. Mirrors preview-day-strip.cjs.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");
const { pathToFileURL } = require("node:url");

const { measureNumbersBands, checkNumbersBand } = require("./preview-numbers-band.cjs");

const repoRoot = path.resolve(__dirname, "..");
const pluginRoot = path.join(repoRoot, "plugins/bob-ledger-tools");
const PERIOD_STRIP_HEIGHT_BOTH = 320;
const PERIOD_STRIP_HEIGHT_SINGLE = 270;

const OBSIDIAN_BASELINE_CSS = [
  "/* Obsidian app.css baseline (excerpt). */",
  ":root { --input-height: 30px; }",
  "button {",
  "  display: inline-flex;",
  "  align-items: center;",
  "  justify-content: center;",
  "  height: var(--input-height);",
  "}",
  "a { color: var(--text-accent); }",
  ".markdown-rendered { line-height: 1.5; }",
].join("\n");

function parseArgs(argv) {
  const args = { out: path.join("/tmp", "bob-period-strip-preview") };
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === "--out" && argv[index + 1]) args.out = path.resolve(argv[++index]);
    else if (argv[index] === "--help" || argv[index] === "--help") {
      console.log("Usage: node scripts/preview-period-strip.cjs [--out DIRECTORY]");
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
      for (const platformDir of ["chrome-linux64", "chrome-linux"]) {
        const executable = path.join(cache, browserDir, platformDir, "chrome");
        if (fs.existsSync(executable)) candidates.push(executable);
      }
    }
    if (candidates.length) return candidates.sort().at(-1);
  }
  return null;
}

function safeJson(value) {
  return JSON.stringify(value).replace(/</g, "\\u003c");
}

function displayMinutes(minutes) {
  const value = Math.round(Number(minutes) || 0);
  const hours = Math.floor(value / 60);
  const remainder = value % 60;
  return hours ? `${hours}h ${String(remainder).padStart(2, "0")}m` : `${remainder}m`;
}

function displayShort(minutes) {
  return minutes >= 600 ? `${Math.floor((minutes + 30) / 60)}h` : displayMinutes(minutes);
}

const STATS_INK = {
  light: { green: "rgb(36, 138, 61)", red: "rgb(215, 0, 21)", greenSoft: "rgb(74, 125, 81)", redSoft: "rgb(195, 73, 65)" },
  dark: { green: "rgb(48, 209, 88)", red: "rgb(255, 69, 58)", greenSoft: "rgb(120, 199, 130)", redSoft: "rgb(237, 129, 116)" },
};

function parseRgb(value) {
  const text = String(value || "").trim();
  let match = text.match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/i);
  if (match) return [Number(match[1]), Number(match[2]), Number(match[3])];
  match = text.match(/rgba?\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)/i);
  if (match) return [Number(match[1]), Number(match[2]), Number(match[3])];
  match = text.match(/color\(\s*srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)/i);
  if (match) return [Number(match[1]) * 255, Number(match[2]) * 255, Number(match[3]) * 255];
  return null;
}

function rgbKey(value) {
  const rgb = parseRgb(value);
  return rgb ? rgb.map((n) => Math.round(n)).join(",") : String(value || "");
}

function isGrayRgb(value) {
  const rgb = parseRgb(value);
  if (!rgb) return true;
  return Math.max(...rgb) - Math.min(...rgb) < 16;
}

function checkPeriodTones(item, theme) {
  const failures = [];
  if (item.state === "future" || item.state === "skeleton") return failures;
  const palette = STATS_INK[theme] || STATS_INK.light;
  const isInk = (value, want) => Boolean(value) && rgbKey(value) === rgbKey(want);
  if (Array.isArray(item.leakedTones) && item.leakedTones.length) {
    failures.push(`data-tone leaked onto ${item.leakedTones.join(", ")}`);
  }
  if (item.workedHasTone) {
    if (!isInk(item.workedInk, palette.green)) failures.push(`WORKED ink is ${item.workedInk} (want ${palette.green})`);
    if (item.workedUnitInk && isGrayRgb(item.workedUnitInk)) failures.push(`WORKED unit is gray (${item.workedUnitInk})`);
    if (typeof item.workedContrast === "number" && item.workedContrast < 3) {
      failures.push(`WORKED contrast ${item.workedContrast}:1 is below 3:1`);
    }
    if (typeof item.workedUnitContrast === "number" && item.workedUnitContrast < 4.5) {
      failures.push(`WORKED unit contrast ${item.workedUnitContrast}:1 is below 4.5:1`);
    }
  }
  if (item.gapsHasTone) {
    if (!isInk(item.gapsInk, palette.red)) failures.push(`GAPS ink is ${item.gapsInk} (want ${palette.red})`);
    if (item.gapsUnitInk && isGrayRgb(item.gapsUnitInk)) failures.push(`GAPS unit is gray (${item.gapsUnitInk})`);
    if (typeof item.gapsContrast === "number" && item.gapsContrast < 3) {
      failures.push(`GAPS contrast ${item.gapsContrast}:1 is below 3:1`);
    }
    if (typeof item.gapsUnitContrast === "number" && item.gapsUnitContrast < 4.5) {
      failures.push(`GAPS unit contrast ${item.gapsUnitContrast}:1 is below 4.5:1`);
    }
  }
  if (item.coverageHintInk && (isInk(item.coverageHintInk, palette.green) || isInk(item.coverageHintInk, palette.red))) {
    failures.push(`coverage hint computes palette ink (${item.coverageHintInk})`);
  }
  if (item.offHintInk && !item.offHintHasTone) {
    failures.push(`off-clock hint present without data-tone`);
  }
  if (item.offHintHasTone) {
    if (!isInk(item.offHintInk, palette.greenSoft)) failures.push(`off-clock hint ink is ${item.offHintInk} (want ${palette.greenSoft})`);
    if (isInk(item.offHintInk, palette.green) || isInk(item.offHintInk, palette.red)) {
      failures.push(`off-clock hint computes a strong identity ink (${item.offHintInk})`);
    }
    if (typeof item.offHintContrast === "number" && item.offHintContrast < 4.5) {
      failures.push(`off-clock hint contrast ${item.offHintContrast}:1 is below 4.5:1`);
    }
  }
  return failures;
}

// The production painter consumes bob's charts/stacks contract. The older
// fixtures predate it, so preview fixtures add chart-shaped sample data here.
function addPreviewCharts(source) {
  const report = structuredClone(source);
  const producerWhen = report.charts && report.charts.when;
  const columns = Array.isArray(report.columns) ? report.columns : [];
  const typesByKey = new Map();
  const rawRoots = new Map();
  for (const column of columns) {
    const total = column && column.worked && Number(column.worked.value) > 0 ? Number(column.worked.value) : 0;
    const roots = new Map();
    for (const item of column && Array.isArray(column.stack) ? column.stack : []) {
      if (!item || typeof item.key !== "string" || !(Number(item.minutes) > 0)) continue;
      const key = item.key === "@unlinked" || item.key === "@unfiled" ? "@unattributed" : item.key;
      roots.set(key, (roots.get(key) || 0) + Number(item.minutes));
    }
    let rootTotal = Array.from(roots.values()).reduce((sum, value) => sum + value, 0);
    if (rootTotal < total) roots.set("@unattributed", (roots.get("@unattributed") || 0) + total - rootTotal);
    else if (rootTotal > total) {
      let excess = rootTotal - total;
      for (const [key, value] of Array.from(roots.entries()).reverse()) {
        const removed = Math.min(value, excess);
        roots.set(key, value - removed);
        excess -= removed;
        if (!excess) break;
      }
    }
    for (const [key, minutes] of roots) {
      if (minutes <= 0) continue;
      rawRoots.set(key, (rawRoots.get(key) || 0) + minutes);
    }
    const build = Math.floor(total * 0.54);
    const fix = Math.floor(total * 0.26);
    const untyped = total - build - fix;
    if (build > 0) typesByKey.set("build", (typesByKey.get("build") || 0) + build);
    if (fix > 0) typesByKey.set("fix", (typesByKey.get("fix") || 0) + fix);
    if (untyped > 0) typesByKey.set("@unattributed", (typesByKey.get("@unattributed") || 0) + untyped);
    column.__previewRoots = Array.from(roots.entries()).filter(([, value]) => value > 0);
    column.__previewTypes = [
      ["build", build], ["fix", fix], ["@unattributed", untyped],
    ].filter(([, value]) => value > 0);
  }

  const homes = report.homes && typeof report.homes === "object" ? report.homes : {};
  const namedRoots = Array.from(rawRoots.entries()).filter(([key]) => !key.startsWith("@"))
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const topRoots = namedRoots.slice(0, 5);
  const restRoots = namedRoots.slice(5);
  const rootSeries = topRoots.map(([key, minutes]) => ({
    key, kind: "root", label: (homes[key] && homes[key].label) || key.replace(/\.md$/i, ""),
    minutes, display: displayMinutes(minutes), display_short: displayShort(minutes),
  }));
  const restMinutes = restRoots.reduce((sum, [, minutes]) => sum + minutes, 0);
  if (restMinutes > 0) rootSeries.push({
    key: "@rest", kind: "rest", label: `${restRoots.length} more`, minutes: restMinutes,
    display: displayMinutes(restMinutes), display_short: displayShort(restMinutes),
    members: restRoots.map(([key, minutes]) => ({ key, label: (homes[key] && homes[key].label) || key.replace(/\.md$/i, ""), minutes, display: displayMinutes(minutes) })),
  });
  const unattributed = rawRoots.get("@unattributed") || 0;
  if (unattributed > 0) rootSeries.push({ key: "@unattributed", kind: "unattributed", label: "unlinked", minutes: unattributed, display: displayMinutes(unattributed), display_short: displayShort(unattributed) });

  const typeLabels = { build: "BUILD", fix: "FIX", "@unattributed": "untyped" };
  const typeSeries = Array.from(typesByKey.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([key, minutes]) => ({
    key, kind: key.startsWith("@") ? "unattributed" : "type", label: typeLabels[key] || key.toUpperCase(),
    minutes, display: displayMinutes(minutes), display_short: displayShort(minutes),
  }));
  const rootKeys = new Set(topRoots.map(([key]) => key));
  const typeOrder = typeSeries.map((row) => row.key);
  for (const column of columns) {
    const rootParts = new Map();
    for (const [key, minutes] of column.__previewRoots || []) {
      const target = key.startsWith("@") ? "@unattributed" : (rootKeys.has(key) ? key : "@rest");
      rootParts.set(target, (rootParts.get(target) || 0) + minutes);
    }
    column.stacks = {
      roots: rootSeries.map((series) => ({ key: series.key, minutes: rootParts.get(series.key) || 0 })).filter((row) => row.minutes > 0),
      types: typeOrder.map((key) => ({ key, minutes: (column.__previewTypes || []).find((row) => row[0] === key)?.[1] || 0 })).filter((row) => row.minutes > 0),
    };
    delete column.__previewRoots;
    delete column.__previewTypes;
  }
  report.theme_hues = {
    ...(report.theme_hues || {}),
    build: { name: "BUILD", hue: "aqua", configured: true },
    fix: { name: "FIX", hue: "red", configured: true },
  };
  report.charts = {
    version: 1,
    roots: { limit: 5, dimension: "root_parent", series: rootSeries },
    types: { policy: "configured", series: typeSeries },
    ...(producerWhen ? { when: producerWhen } : {}),
  };
  for (const child of Array.isArray(report.children) ? report.children : []) {
    if (!child || child.kind !== "quarter" || child.stacks) continue;
    const total = child.worked && Number(child.worked.value) > 0 ? Number(child.worked.value) : 0;
    if (total <= 0) {
      child.stacks = { roots: [], types: [] };
      continue;
    }
    const build = Math.floor(total * 0.54);
    const fix = Math.floor(total * 0.26);
    const untyped = total - build - fix;
    const roots = [];
    if (topRoots.length) roots.push({ key: topRoots[0][0], minutes: Math.max(1, total - 1) });
    if (untyped > 0 && rootSeries.some((row) => row.key === "@unattributed")) roots.push({ key: "@unattributed", minutes: 1 });
    child.stacks = {
      roots: roots.filter((row) => row.minutes > 0),
      types: [
        { key: "build", minutes: build },
        { key: "fix", minutes: fix },
        { key: "@unattributed", minutes: untyped },
      ].filter((row) => row.minutes > 0),
    };
  }
  // Quarter children need display_short for the year fallback axis and group captions.
  for (const child of Array.isArray(report.children) ? report.children : []) {
    if (!child || !child.worked || typeof child.worked.display_short === "string") continue;
    const value = Number(child.worked.value) || 0;
    child.worked.display_short = displayShort(value);
  }
  if (Array.isArray(report.facts) && !report.facts.some((fact) => fact && fact.metric === "gaps")) {
    const worked = report.facts.find((fact) => fact && fact.metric === "worked");
    report.facts.push({
      metric: "gaps",
      label: "Gaps",
      unit: "minutes",
      display: "2h 15m",
      value: 135,
      quality: "ok",
      so_far: Boolean(worked && worked.so_far),
    });
  }
  return report;
}

function loadFixtures() {
  const dir = path.join(pluginRoot, "scripts/fixtures/stats");
  const read = (name) => JSON.parse(fs.readFileSync(path.join(dir, `period-strip-${name}-week.json`), "utf8"));
  const readPeriod = (name) => JSON.parse(fs.readFileSync(path.join(dir, `period-strip-when-${name}.json`), "utf8"));
  const parts = require(path.join(dir, "period-parts-fixtures.cjs")).periodPartsFixtures(read("closed"));
  // The numbers are real `bob periods show` output beside another period's facts.
  const band = require(path.join(dir, "numbers-band-fixtures.cjs"));
  const numbers = band.realNumbers().periods;
  const withTally = (report, name) => ({ ...structuredClone(report), numbers: band.tallyFixture(name).numbers });
  // A quarter and a year have no bob fixture: the chip's own week beside real counts.
  const withChip = (report, id) => {
    const week = band.tallyFixture("period-complete").numbers.find((entry) => entry.id === "capacity");
    const bars = numbers[id].numbers[0].bars.map((bar, index) => ({ ...bar, ...week.bars[index % 7], id: bar.id, caption: bar.caption }));
    return { ...structuredClone(report), numbers: [...numbers[id].numbers.slice(0, 4), { ...week, bars }] };
  };
  const withNumbers = (report, id) => ({ ...structuredClone(report), numbers: numbers[id].numbers });
  return Object.fromEntries(Object.entries({
    "numbers-week": withNumbers(read("closed"), "2026-W52"), "numbers-open-week": withNumbers(read("current"), "2026-W53"),
    "numbers-quarter": withNumbers(parts.currentQuarter, "2026-Q4"), "numbers-year": withNumbers(parts.year, "2026"),
    "numbers-all": withNumbers(parts.all, "all"),
    "chip-week": withTally(read("closed"), "period-complete"), "chip-gap": withTally(read("closed"), "period-gap"),
    "chip-open-week": withTally(read("current"), "period-open"), "chip-five": withChip(read("closed"), "2026-W52"),
    "chip-quarter": withChip(parts.currentQuarter, "2026-Q4"), "chip-year": withChip(parts.year, "2026"),
    current: read("current"), closed: read("closed"), "pre-ledger": read("pre-ledger"), future: read("future"),
    "current-quarter": parts.currentQuarter, "closed-quarter": parts.closedQuarter, year: parts.year, all: parts.all,
    "when-week": readPeriod("week"), "when-quarter": readPeriod("quarter"),
    "when-year": readPeriod("year"), "when-all": readPeriod("all"),
  }).map(([key, report]) => [key, key.startsWith("when-") ? report : addPreviewCharts(report)]));
}

function makeHtml({ pluginSource, css, fixtures }) {
  return fs.readFileSync(path.join(__dirname, "preview-period-strip.template.html"), "utf8")
    .replace("__OBSIDIAN_BASELINE_CSS__", () => OBSIDIAN_BASELINE_CSS)
    .replace("__PRODUCTION_CSS__", () => css)
    .replace("__PLUGIN_SOURCE_JSON__", () => safeJson(pluginSource))
    .replace("__FIXTURES_JSON__", () => safeJson(fixtures));
}

function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }

async function waitForFile(file, timeoutMs = 15000) {
  const start = Date.now();
  for (;;) {
    if (fs.existsSync(file)) return;
    if (Date.now() - start > timeoutMs) throw new Error(`Timed out waiting for ${file}`);
    await sleep(100);
  }
}

async function capturePreview(client, width) {
  const height = await client.evaluate('Math.max(320, Math.ceil(document.querySelector("#preview-root").getBoundingClientRect().height + 24))');
  await client.call("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
  await sleep(80);
  const screenshot = await client.call("Page.captureScreenshot", { format: "png", captureBeyondViewport: true });
  return Buffer.from(screenshot.data, "base64");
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
      if (message.error) pending.reject(new Error(String(pending.method) + ": " + (message.error.message || JSON.stringify(message.error))));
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
    const response = await this.call("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, userGesture: true });
    if (response.exceptionDetails) {
      throw new Error(response.exceptionDetails.exception && response.exceptionDetails.exception.description || response.exceptionDetails.text);
    }
    return response.result && response.result.value;
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  fs.mkdirSync(args.out, { recursive: true });
  const pluginSource = fs.readFileSync(path.join(pluginRoot, "main.js"), "utf8");
  const css = fs.readFileSync(path.join(pluginRoot, "styles.css"), "utf8");
  const fixtures = loadFixtures();
  const htmlFile = path.join(args.out, "index.html");
  fs.writeFileSync(htmlFile, makeHtml({ pluginSource, css, fixtures }));
  console.log(`Wrote ${htmlFile}`);
  const chromium = findChromium();
  if (!chromium) {
    console.log("No headless Chromium found; wrote HTML only (set CHROMIUM_PATH to measure).");
    return;
  }
  const profile = fs.mkdtempSync(path.join("/tmp", "bob-period-strip-chromium-"));
  const child = spawn(chromium, [
    "--headless=new", "--disable-gpu", "--no-sandbox", "--hide-scrollbars",
    "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank",
  ], { stdio: "ignore", env: { ...process.env, TMPDIR: "/tmp" } });
  let client = null;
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
    await sleep(1500);
    const failures = [];
    const rows = [];
    for (const width of [320, 410, 530, 700, 1000]) {
      for (const theme of ["light", "dark"]) {
        await client.call("Emulation.setDeviceMetricsOverride", { width, height: 1500, deviceScaleFactor: 1, mobile: false });
        for (const view of ["both", "roots", "types", "when"]) {
          await sleep(100);
          const result = await client.evaluate(`window.periodStripPreview.renderMatrix(${width}, ${JSON.stringify(theme)}, ${JSON.stringify(view)})`);
          for (const item of result.measurements.filter((entry) => entry.kind !== "day" && entry.state !== "future" && entry.state !== "skeleton")) {
            rows.push({ width, theme, view, ...item });
            const effectiveView = item.view || view;
            const both = effectiveView === "both";
            let budget = effectiveView === "when" ? 320 : (both ? PERIOD_STRIP_HEIGHT_BOTH : PERIOD_STRIP_HEIGHT_SINGLE);
            if (item.kind === "year" && width <= 410) budget += 80;
            else if (item.kind === "year") budget += 20;
            else if (item.kind === "all" && width <= 410) budget += 50;
            else if (width <= 410) budget += both ? 50 : 40;
            if (item.stripHeight > budget + 0.5) failures.push(`${item.state} ${item.kind} ${view} ${width}px ${theme}: ${item.stripHeight}px over ${budget}px`);
            if (!item.noOverflow) failures.push(`${item.state} ${item.kind} ${view} ${width}px ${theme}: horizontal overflow`);
            if (item.overlap) failures.push(`${item.state} ${item.kind} ${view} ${width}px ${theme}: caption/value overlap`);
            if (!item.proportional) failures.push(`${item.state} ${item.kind} ${view} ${width}px ${theme}: chart pieces do not match their minute proportions`);
            for (const failure of checkPeriodTones(item, theme)) {
              failures.push(`${item.state} ${item.kind} ${view} ${width}px ${theme}: ${failure}`);
            }
          }
          if ((width === 320 || width === 410) && view !== "when") {
            const legendFit = await client.evaluate(`(() => {
              let wrapped = 0;
              let hidden = 0;
              let compacted = 0;
              for (const legend of document.querySelectorAll('.bob-period-strip-chart-legend')) {
                if (legend.offsetParent === null) continue;
                const rect = legend.getBoundingClientRect();
                const first = legend.querySelector('.bob-period-strip-chart-legend-item');
                const itemRect = first ? first.getBoundingClientRect() : null;
                if (rect && itemRect && rect.height > itemRect.height * 2.6) wrapped += 1;
                for (const item of legend.querySelectorAll('.bob-period-strip-chart-legend-item')) {
                  if (item.hasAttribute('hidden')) hidden += 1;
                }
                for (const value of legend.querySelectorAll('.bob-period-strip-legend-value')) {
                  const full = value.getAttribute('data-display');
                  const short = value.getAttribute('data-display-short');
                  if (full && short && full !== short && value.textContent === short) compacted += 1;
                }
              }
              return { wrapped, hidden, compacted };
            })()`);
            if (legendFit.wrapped > 0) failures.push(`period legends wrap past two lines at ${width}px ${theme} ${view}: ${legendFit.wrapped} legends`);
            if (legendFit.hidden > 0) failures.push(`period legends hide series at ${width}px ${theme} ${view}: ${legendFit.hidden} hidden`);
          }
          if ((width === 320 || width === 1000) && view !== "when") {
            const fallback = await client.evaluate(`(() => {
              const year = document.querySelector('#case-year .bob-period-strip-charts-year');
              if (!year) return "no-year";
              const detailed = year.querySelector('.bob-period-strip-charts-detailed');
              const fallbackEl = year.querySelector('.bob-period-strip-charts-fallback');
              const show = (el) => el ? getComputedStyle(el).display : "missing";
              return "detailed:" + show(detailed) + " fallback:" + show(fallbackEl);
            })()`);
            const wantDetailedHidden = width === 320;
            const detailedHidden = /detailed:none/.test(fallback.replace(/\s+/g, ""));
            if (wantDetailedHidden !== detailedHidden) failures.push(`year fallback switching ${width}px ${theme} ${view}: got ${fallback}`);
          }
        }
      }
    }
    {
      await client.call("Emulation.setDeviceMetricsOverride", { width: 530, height: 1500, deviceScaleFactor: 1, mobile: false });
      await client.evaluate(`document.body.style.fontSize = "20px"`);
      await sleep(100);
      const result = await client.evaluate(`window.periodStripPreview.renderMatrix(530, "light", "both")`);
      for (const item of result.measurements.filter((entry) => entry.kind !== "day" && entry.state !== "future" && entry.state !== "skeleton")) {
        rows.push({ width: 530, theme: "enlarged", view: "both", ...item });
        if (!item.noOverflow) failures.push(`enlarged ${item.state} ${item.kind}: horizontal overflow`);
        if (item.overlap) failures.push(`enlarged ${item.state} ${item.kind}: caption/value overlap`);
      }
      const whenResult = await client.evaluate(`window.periodStripPreview.renderMatrix(530, "light", "when", ["when-week", "when-quarter", "when-year", "when-all"])`);
      for (const item of whenResult.measurements) {
        rows.push({ width: 530, theme: "enlarged", view: "when", ...item });
        if (!item.noOverflow) failures.push(`enlarged When ${item.state} ${item.kind}: horizontal overflow`);
        if (item.overlap) failures.push(`enlarged When ${item.state} ${item.kind}: caption/value overlap`);
        if (!item.proportional) failures.push(`enlarged When ${item.state} ${item.kind}: geometry mismatch`);
      }
      await client.evaluate(`document.body.style.fontSize = ""`);
    }

    for (const [width, theme, view, ids] of [
      [760, "light", "when", ["when-week"]],
      [530, "dark", "when", ["when-quarter"]],
      [700, "light", "when", ["when-year"]],
      [410, "dark", "when", ["when-all"]],
      [760, "light", "both", ["closed", "closed-quarter"]],
      [530, "dark", "types", ["closed", "closed-quarter"]],
    ]) {
      await client.evaluate(`window.periodStripPreview.renderMatrix(${width}, ${JSON.stringify(theme)}, ${JSON.stringify(view)}, ${safeJson(ids)})`);
      await sleep(150);
      const name = view === "when"
        ? `period-strip-${ids[0]}-${width}-${theme}.png`
        : `period-strip-${width}-${theme}-${view}.png`;
      fs.writeFileSync(path.join(args.out, name), await capturePreview(client, width));
    }
    for (const [mode, features] of [
      ["forced-colors", [{ name: "forced-colors", value: "active" }]],
      ["reduced-motion", [{ name: "prefers-reduced-motion", value: "reduce" }]],
    ]) {
      await client.call("Emulation.setEmulatedMedia", { features });
      for (const width of [320, 410, 530, 700, 1000]) {
        await client.call("Emulation.setDeviceMetricsOverride", { width, height: 1500, deviceScaleFactor: 1, mobile: false });
        const result = await client.evaluate(`window.periodStripPreview.renderMatrix(${width}, "light", "when", ["when-week", "when-quarter", "when-year", "when-all"])`);
        for (const item of result.measurements) {
          rows.push({ width, theme: mode, view: "when", ...item });
          if (!item.noOverflow) failures.push(`${mode} ${item.state} ${item.kind} ${width}px: horizontal overflow`);
          if (item.overlap) failures.push(`${mode} ${item.state} ${item.kind} ${width}px: caption/value overlap`);
          if (!item.proportional) failures.push(`${mode} ${item.state} ${item.kind} ${width}px: When geometry mismatch`);
        }
      }
      await client.call("Emulation.setEmulatedMedia", { features: [] });
    }
    for (const [id, width] of [["closed", 700], ["closed-quarter", 700], ["year", 700], ["year", 320], ["all", 700]]) {
      await client.call("Emulation.setDeviceMetricsOverride", { width, height: 1500, deviceScaleFactor: 1, mobile: false });
      await client.evaluate(`window.periodStripPreview.renderMatrix(${width}, "light", "both", [${JSON.stringify(id)}])`);
      await sleep(150);
      await client.evaluate(`document.querySelectorAll('.preview-table').forEach((el) => { el.style.display = 'none'; })`);
      await sleep(50);
      const name = `period-strip-striponly-${id}-${width}px.png`;
      fs.writeFileSync(path.join(args.out, name), await capturePreview(client, width));
      await client.evaluate(`document.querySelectorAll('.preview-table').forEach((el) => { el.style.display = ''; })`);
    }
    const numbersIds = ["numbers-week", "numbers-open-week", "numbers-quarter", "numbers-year", "numbers-all"];
    const chipIds = ["chip-week", "chip-gap", "chip-open-week", "chip-five", "chip-quarter", "chip-year"];
    for (const [group, ids] of [["numbers", numbersIds], ["chip", chipIds]]) {
      for (const width of [320, 410, 530, 700, 1000]) {
        for (const theme of ["light", "dark"]) {
          await client.call("Emulation.setDeviceMetricsOverride", { width, height: 1500, deviceScaleFactor: 1, mobile: false });
          const result = await client.evaluate(`window.periodStripPreview.renderMatrix(${width}, ${JSON.stringify(theme)}, "both", ${safeJson(ids)})`);
          const bands = await client.evaluate(`(${measureNumbersBands.toString()})()`);
          if (bands.length !== ids.length) failures.push(`${width}px ${theme}: ${bands.length} of ${ids.length} numbers bands painted`);
          for (const band of bands) {
            for (const failure of checkNumbersBand(band)) failures.push(`${band.state} ${width}px ${theme}: ${failure}`);
          }
          for (const item of result.measurements) {
            if (!item.noOverflow) failures.push(`${item.state} ${width}px ${theme}: horizontal overflow`);
          }
          await client.evaluate(`document.querySelectorAll('.preview-table').forEach((el) => { el.style.display = 'none'; })`);
          fs.writeFileSync(path.join(args.out, `period-strip-${group}-${width}-${theme}.png`), await capturePreview(client, width));
        }
      }
    }
    if (!rows.some((row) => row.offHintHasTone)) {
      failures.push("no period strip painted a toned off-clock hint");
    }
    const report = [
      "# Period strip chart preview",
      "",
      ...rows.map((item) => `- ${item.width}px ${item.theme} ${item.view} ${item.state} (${item.kind}): ${item.stripHeight}px; overflow ${item.noOverflow ? "none" : "yes"}; proportional ${item.proportional ? "yes" : "no"}`),
      "",
      failures.length ? `FAIL: ${failures.join("; ")}` : "The period preview matrix rendered without layout errors.",
    ].join("\n");
    fs.writeFileSync(path.join(args.out, "report.md"), report + "\n");
    console.log(report);
    if (failures.length) process.exitCode = 1;
  } finally {
    try {
      if (client) client.socket.close();
    } catch (error) {
      // Best-effort.
    }
    try {
      child.kill();
    } catch (error) {
      // Best-effort.
    }
  }
}

main().catch((error) => {
  console.error(String(error && error.stack || error));
  process.exit(1);
});
