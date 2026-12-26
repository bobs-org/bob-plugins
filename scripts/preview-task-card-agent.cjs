#!/usr/bin/env node
// Screenshots of the Task Card's Agent stage: the composer and Waiting, drawn
// by the production modal on an invented task, inside a scratch Obsidian so
// its own app.css applies. Light, dark, narrow and forced colors.
"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const Module = require("node:module");
const { spawn } = require("node:child_process");
const { CdpClient, cdpTarget, escapeHtml, freePort, sleep } = require("./preview-property-cards.cjs");
const harness = require("./task-card-agent-harness.cjs");
const { ElementStub, flushDeferred } = require("./modal-harness.cjs");
const { ARMED, PLAIN, fence, openAgent, refuse, row, settle } = harness;

const DEFAULT_OBSIDIAN = "/snap/obsidian/current/app/obsidian";
const USAGE = "Usage: node scripts/preview-task-card-agent.cjs --out DIRECTORY [-e OBSIDIAN]\n";
const css = (plugin) => fs.readFileSync(path.join(__dirname, `../plugins/${plugin}/styles.css`), "utf8");

function parseArgs(argv) {
  const args = { executable: DEFAULT_OBSIDIAN, out: null, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "-h" || argv[i] === "--help") args.help = true;
    else if (argv[i] === "-o" || argv[i] === "--out") args.out = argv[++i];
    else if (argv[i] === "-e" || argv[i] === "--executable") args.executable = argv[++i];
    else throw new Error(`Unknown argument: ${argv[i]}`);
  }
  if (!args.help && (!args.out || !args.executable)) throw new Error("--out is required");
  return args;
}

// bob-sase's own row painter, so the recipe has the note's colors.
function recipePainter() {
  Object.defineProperty(ElementStub.prototype, "dataset", { get() { return {}; }, configurable: true });
  const load = Module._load;
  Module._load = (request, ...rest) => (request === "obsidian" ? new Proxy({}, {
    get: (_target, name) => (name === "Platform" ? { isDesktopApp: true } : class {}),
  }) : load(request, ...rest));
  try {
    const { saseCardBody } = require("../plugins/bob-sase/main.js").helpers;
    return (el, text) => {
      const payloadLines = text.split("\n");
      let at = 0;
      const payloadStarts = payloadLines.map((line) => (at += line.length + 1) - line.length - 1);
      el.classList.add("bob-sase-recipe");
      saseCardBody(el, { text, from: 0, payloadStarts, payloadLines }, null, payloadLines.length);
    };
  } finally {
    Module._load = load;
  }
}

function html(node) {
  const tag = node.tagName.toLowerCase();
  const attributes = Object.entries(node.attributes).map(([name, value]) => ` ${name}="${escapeHtml(value)}"`).join("");
  return `<${tag}${node.className ? ` class="${escapeHtml(node.className)}"` : ""}${attributes}>` +
    `${escapeHtml(node.textContent)}${node.children.map(html).join("")}</${tag}>`;
}

// Obsidian's setIcon isn't reachable here, so draw its Lucide "bot".
const BOT = '<svg xmlns="http://www.w3.org/2000/svg" class="svg-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
  'stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 8V4H8"/><rect width="16" height="12" x="4" y="8" rx="2"/>' +
  '<path d="M2 14h2"/><path d="M20 14h2"/><path d="M15 13v2"/><path d="M9 13v2"/></svg>';

const never = () => new Promise(() => {});
const warning = "\n\t- ⚠️ AGENT: unknown machine apolo · use one of: athena, apollo";
const mixed = "+dev #research_swarm(image=true)\nCompare the two login flows, then list what each one drops.";
const CASES = [
  { name: "composer-checking", options: { preview: never } },
  { name: "composer-ready", keys: ["b"] },
  { name: "composer-queued", options: { preview: never }, keys: ["b", "Enter"] },
  { name: "composer-research-public", options: { preview: { modes: { plan: row({ size: "large", visibility: "public" }) } } }, keys: ["3", "@", "@", "m"] },
  {
    name: "composer-long-recipe",
    options: { config: { recipes: [{ id: "research", name: "Research", hint: "Research swarm, then a plan", mode: "research", requires_plan: true,
      text: "#research_swarm(lead_model=@large,gemini=true,image=true,image_model=vendor/model-1,grok=true,plan=true)" }] } },
    keys: ["b", "g", "m", "@"],
  },
  { name: "composer-fix", keys: ["4", "b", "g"] },
  { name: "composer-saved-edited", options: { contents: PLAIN + fence(mixed, "apollo") }, keys: ["2", "b", "@"] },
  { name: "composer-as-written-only", options: { contents: PLAIN + fence("#epic #plan") } },
  {
    name: "composer-unknown-macro",
    options: { check: (text) => ({ state: "ok", issues: /#if_so_plan/.test(text) ? [{ from: text.indexOf("#if"), to: text.length, code: "unknown_macro", severity: "warning", message: "" }] : [] }) },
    keys: ["4"],
  },
  { name: "composer-blocked", options: { preview: { modes: { plan: refuse("blocked", "Task is blocked · finish its prerequisites, or remove them") } } } },
  { name: "composer-failed", options: { preview: () => "not json" } },
  { name: "composer-config-issues", options: { config: { extras: [{ key: "b", name: "Beautiful", text: "#beau" }, { key: "q", name: "Quick", text: "#quick" }] } } },
  { name: "waiting", options: { contents: ARMED + fence("#beau #plan", "apollo") } },
  { name: "waiting-changed", options: { contents: ARMED + fence("#beau #plan", "apollo") }, keys: ["g", "m"] },
  { name: "waiting-refused", options: { contents: ARMED + fence("#plan", "apolo") + warning } },
];
const MODES = [
  { name: "light", theme: "light", width: 1000 },
  { name: "dark", theme: "dark", width: 1000 },
  { name: "narrow", theme: "dark", width: 375 },
  { name: "forced", theme: "dark", width: 1000, forced: true },
];

async function renderCases() {
  const paint = recipePainter();
  const rendered = [];
  for (const { name, options = {}, keys = [] } of CASES) {
    const stage = await openAgent({ ...options, wait: false });
    stage.app.plugins.plugins["bob-sase"].api.recipes.paint = paint;
    // Draw the first Writes box again, now with the real painter.
    delete stage.picker.taskCardAgent.els.painted.writes;
    stage.picker.paintTaskCardAgentStage();
    flushDeferred();
    await settle();
    for (const key of keys) {
      stage.key(key);
      await settle();
    }
    rendered.push({ name, html: html(stage.picker.contentEl), label: harness.screen(stage).state });
    stage.picker.close();
  }
  return rendered;
}

async function evaluate(client, expression) {
  const { result, exceptionDetails } = await client.call("Runtime.evaluate", {
    expression, returnByValue: true, awaitPromise: true,
  });
  if (exceptionDetails) throw new Error(exceptionDetails.exception?.description || exceptionDetails.text);
  return result.value;
}

async function waitForApp(client) {
  for (let i = 0; i < 100; i += 1) {
    if (await evaluate(client, "document.readyState === 'complete' && Boolean(document.querySelector('.app-container, .starter'))")) return;
    await sleep(100);
  }
  throw new Error("Obsidian did not start");
}

async function shoot(client, { name, html: content }, mode, outDir) {
  await client.call("Emulation.setDeviceMetricsOverride", { width: mode.width, height: 760, deviceScaleFactor: 1, mobile: false });
  await client.call("Emulation.setEmulatedMedia", { media: "screen", features: [
    { name: "prefers-color-scheme", value: mode.theme }, { name: "prefers-reduced-motion", value: "reduce" },
    { name: "forced-colors", value: mode.forced ? "active" : "none" },
  ] });
  await client.call("Input.dispatchMouseEvent", { type: "mouseMoved", x: 0, y: 0 });
  const page = `<div class="modal-container mod-dim"><div class="modal-bg" style="opacity:.85"></div>` +
    `<div class="modal bob-cnp-modal bob-task-card-modal"><div class="modal-content bob-cnp bob-task-card-root">${content.replace(/^<div[^>]*>/, "").replace(/<\/div>$/, "")}</div></div></div>`;
  const box = await evaluate(client, `(async () => {
    document.body.classList.remove("theme-light", "theme-dark");
    document.body.classList.add("theme-${mode.theme}");
    document.body.innerHTML = ${JSON.stringify(page)};
    document.querySelector(".bob-cnp-header-icon").innerHTML = ${JSON.stringify(BOT)};
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const modal = document.querySelector(".modal");
    const { x, y, width, height } = modal.getBoundingClientRect();
    const wide = [...modal.querySelectorAll("*")].filter((el) => el.getBoundingClientRect().right > x + width + 1)
      .map((el) => el.className);
    return { x, y, width, height, wide };
  })()`);
  if (!(box.width > 0 && box.height > 0)) throw new Error(`${name}: nothing was drawn`);
  const image = await client.call("Page.captureScreenshot", { format: "png", clip: { ...box, wide: undefined, scale: 1 } });
  fs.writeFileSync(path.join(outDir, `${name}-${mode.name}.png`), Buffer.from(image.data, "base64"));
  return { case: name, mode: mode.name, width: Math.round(box.width), height: Math.round(box.height), overflow: box.wide };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    process.stdout.write(USAGE);
    return;
  }
  if (!fs.existsSync(args.executable)) throw new Error(`Obsidian executable not found: ${args.executable}`);
  const cases = await renderCases();
  const outDir = path.resolve(args.out);
  fs.mkdirSync(outDir, { recursive: true });
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "task-card-agent-"));
  const vault = path.join(scratch, "vault");
  fs.mkdirSync(path.join(vault, ".obsidian"), { recursive: true });
  const port = await freePort();
  const child = spawn(args.executable, [
    "--no-sandbox", `--user-data-dir=${path.join(scratch, "profile")}`, `--remote-debugging-port=${port}`,
    "--remote-allow-origins=*", vault,
  ], { cwd: vault, env: { ...process.env, TMPDIR: "/tmp" }, detached: true, stdio: "ignore" });
  let client = null;
  try {
    client = new CdpClient(await cdpTarget(port, child), globalThis.WebSocket);
    await client.call("Page.enable");
    await client.call("Runtime.enable");
    await waitForApp(client);
    await evaluate(client, `(() => {
      const style = document.createElement("style");
      style.textContent = ${JSON.stringify(`${css("bob-navigation-hotkeys")}\n${css("bob-sase")}`)};
      document.head.appendChild(style);
    })()`);
    const report = [];
    for (const mode of MODES) {
      for (const item of cases) report.push(await shoot(client, item, mode, outDir));
    }
    fs.writeFileSync(path.join(outDir, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
    const overflow = report.filter((entry) => entry.overflow.length);
    process.stdout.write(`Rendered ${report.length} Agent stage screenshots to ${outDir}\n`);
    if (overflow.length) throw new Error(`Content is wider than the card: ${JSON.stringify(overflow)}`);
  } finally {
    if (client) client.close();
    try {
      process.kill(-child.pid, "SIGTERM");
    } catch (_error) {
      // It is already gone.
    }
    await sleep(300);
    fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

if (require.main === module) {
  main().catch((error) => {
    process.stderr.write(`preview-task-card-agent: ${error.stack || error.message}\n`);
    process.exitCode = 1;
  });
}

module.exports = { CASES, parseArgs };
