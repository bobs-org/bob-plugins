#!/usr/bin/env node
// Screenshots of the Task Card's Agent stage: the composer, Waiting and the run
// face, drawn by the production modal on an invented task, inside a scratch Obsidian so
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
const { ARMED, PLAIN, ago, agentNote, fence, linked, openAgent, openCard, refuse, row, settle, today } = harness;

const DEFAULT_OBSIDIAN = "/snap/obsidian/current/app/obsidian";
const USAGE = "Usage: node scripts/preview-task-card-agent.cjs --out DIRECTORY [-e OBSIDIAN] [-c CASE-PREFIX]\n";
const css = (plugin) => fs.readFileSync(path.join(__dirname, `../plugins/${plugin}/styles.css`), "utf8");

function parseArgs(argv) {
  const args = { executable: DEFAULT_OBSIDIAN, out: null, cases: "", help: false };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "-h" || argv[i] === "--help") args.help = true;
    else if (argv[i] === "-o" || argv[i] === "--out") args.out = argv[++i];
    else if (argv[i] === "-e" || argv[i] === "--executable") args.executable = argv[++i];
    else if (argv[i] === "-c" || argv[i] === "--cases") args.cases = argv[++i];
    else throw new Error(`Unknown argument: ${argv[i]}`);
  }
  if (!args.help && (!args.out || !args.executable)) throw new Error("--out is required");
  return args;
}

// bob-sase's own row painter, so the recipe has the note's colors. The test
// element makes every span a div and takes no plain strings, so teach it both.
function recipePainter() {
  const { prototype } = ElementStub;
  const { append } = prototype;
  Object.defineProperty(prototype, "dataset", { get() { return {}; }, configurable: true });
  prototype.createSpan = function createSpan(options = {}) {
    return this.createEl("span", options);
  };
  // The Tags stage finds its footer again by its parent, and mixes text with spans.
  Object.defineProperty(prototype, "parentElement", { get() { return this.parent || null; }, configurable: true });
  prototype.appendText = function appendText(value) {
    this.createSpan({ text: String(value) });
  };
  prototype.append = function appendNodes(...nodes) {
    for (const node of nodes) typeof node === "string" ? this.createSpan({ text: node }) : append.call(this, node);
  };
  const load = Module._load;
  Module._load = (request, ...rest) => (request === "obsidian" ? new Proxy({}, {
    get: (_target, name) => (name === "Platform" ? { isDesktopApp: true } : class {}),
  }) : load(request, ...rest));
  let saseCardBody;
  try {
    ({ saseCardBody } = require("../plugins/bob-sase/main.js").helpers);
  } finally {
    Module._load = load;
  }
  return (el, text, issues = []) => {
    const payloadLines = text.split("\n");
    let at = 0;
    const payloadStarts = payloadLines.map((line) => (at += line.length + 1) - line.length - 1);
    const marks = payloadLines.flatMap((words, line) => issues.map(({ from, to, severity }) => ({
      line, from: Math.max(0, from - payloadStarts[line]), to: Math.min(words.length, to - payloadStarts[line]),
      cls: `bob-sase-diagnostic bob-sase-${severity}`,
    })).filter((mark) => mark.from < mark.to));
    el.classList.add("bob-sase-recipe");
    try {
      saseCardBody(el, { text, from: 0, payloadStarts, payloadLines }, null, payloadLines.length, marks);
    } catch (error) {
      // The stage falls back to plain text, which would hide this.
      paintErrors.push(error);
      throw error;
    }
  };
}
const paintErrors = [];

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
// One run on the task. `names` lists more of them.
const run = (note, options = {}) => ({
  contents: linked(["abc-12"], options.task) + (options.recipe || ""), ...(options.link ? { link: options.link } : {}), agents: { notes: { "abc-12": note }, ...options.agents },
});
const runningEpic = (progress, extra = {}) => agentNote("running", { observed_at: ago(3), progress, mode: "plan", size: "large", ...extra });
const LONG = "bob-cli-a-very-long-agent-name-that-goes-on-17y.1.4--review-2";
const three = {
  contents: linked(["abc-12", "def-3", "ghi-9"]), agents: { notes: {
    "abc-12": agentNote("accepted", { ended_at: ago(80) }), "def-3": runningEpic("Epic · 4/6", { agent: "def-3" }),
    "ghi-9": agentNote("needs_you", { agent: "ghi-9", mode: "research", gate_id: "g1", dispatch_host: "athena", reason: "plan" }),
  } },
};
const RUN_CASES = [
  { name: "run-epic-partial", options: run(runningEpic("Epic · 4/6")) },
  { name: "run-epic-zero", options: run(runningEpic("Epic · 0/6")) },
  { name: "run-epic-full", options: run(runningEpic("Epic · 6/6")) },
  { name: "run-epic-long", options: run(runningEpic("Epic · 17/40")) },
  { name: "run-swarm", options: run(agentNote("running", { observed_at: ago(3), mode: "research", size: "large" })) },
  { name: "run-swarm-epic", options: run(runningEpic("Epic · 2/5", { mode: "research" })) },
  { name: "run-swarm-needs-you", options: run(agentNote("needs_you", { mode: "research", gate_id: "g1", reason: "question" })) },
  { name: "run-needs-you-elsewhere", options: run(agentNote("needs_you"), { agents: { gate: false } }) },
  { name: "run-bound", options: run(agentNote("running", { origin: "bind", dispatch_host: null, host: "athena" })) },
  { name: "run-checking", options: run(agentNote("running", { observed_at: ago(41) })) },
  { name: "run-claimed", options: run(agentNote("claimed", { launched_at: null })) },
  { name: "run-queued", options: run(agentNote("queued", { launched_at: null })) },
  { name: "run-held", options: run(agentNote("held", { reason: "waiting for a free slot", launched_at: null })) },
  { name: "run-review", options: run(agentNote("review", { ended_at: ago(12), size: "medium" })) },
  { name: "run-review-thin", options: run(agentNote("review_thin", { evidence: 0, ended_at: ago(12) })) },
  { name: "run-failed", options: run(agentNote("failed", { reason: "launch failed: the machine was asleep", ended_at: ago(12) })) },
  { name: "run-declined", options: run(agentNote("declined", { reason: "out of scope" })) },
  { name: "run-dropped", options: run(agentNote("dropped", { reason: "task closed" })) },
  { name: "run-accepted", options: run(agentNote("accepted", { ended_at: ago(12) })) },
  { name: "run-unknown", options: run(agentNote("unknown")) },
  { name: "run-changes-requested", options: run(agentNote("review", { change_request: "0a1b", ended_at: ago(12) })) },
  { name: "run-superseded", options: run(agentNote("review", { next: ["[[agents/2026/new]]"] })) },
  { name: "run-missing-note", options: run(null) },
  { name: "run-damaged-note", options: run(agentNote("review", { run: null })) },
  { name: "run-no-ledger-tools", options: { contents: linked(["abc-12"]), agents: null } },
  { name: "run-long-name", options: run(runningEpic("Epic · 4/6", { agent: LONG }), { task: {} }) },
  { name: "run-three", options: three, keys: ["2"] },
  { name: "run-closed", options: run(agentNote("accepted", { ended_at: ago(80) }), { task: { status: "x" } }) },
  { name: "run-armed-again", options: run(agentNote("review"), { task: { armed: true }, recipe: fence("#plan", "apollo") }) },
  { name: "run-armed-refused", options: run(agentNote("failed"), { task: { armed: true }, recipe: `\n\t- ⚠️ AGENT: task is blocked · finish its prerequisites, or remove them` }) },
  { name: "run-again-off", options: run(runningEpic("Epic · 4/6")), keys: ["n"] },
  { name: "run-again-composer", options: run(agentNote("review"), { recipe: fence("#beau #plan", "apollo") }), keys: ["n", "g"] },
  { name: "run-card-row", options: run(runningEpic("Epic · 4/6")), card: true },
  { name: "run-card-row-three", options: three, card: true },
];
// `api.agentWaits` on a task that waits for these others: `[reason, state, working]` each.
const waits = (chip, amber, ...entries) => ({ agentWaits: { version: 2, forTask: () => ({
  ready: !chip, chip: chip ? { text: chip, amber } : null,
  waits: entries.map(([title, reason, state, working = ""]) => ({ title, reason, state, working })),
}) } });
const PARSER = "Fix the parser so that nested lists keep their own markers";
const WAIT_CASES = [
  { name: "waits-composer", options: { ledger: waits("⧗ after “Fix the parser”", false, ["Fix the parser", "agent_active", "waiting", "running 12m"]) } },
  { name: "waits-composer-landed", options: { ledger: waits("", false, ["Fix the parser", "agent_done", "finished"]) } },
  { name: "waits-composer-refused", options: { ledger: waits("⧗ after “Old way” · can't start", true, ["Old way", "target_canceled", "refused"]) } },
  { name: "waits-composer-long", options: { ledger: waits("⧗ after “Fix the parser so that nest…” +1", false, [PARSER, "agent_active", "waiting", "running 2h 5m"], ["Set up", "no_agent", "waiting"]) } },
  { name: "waits-armed", options: { contents: ARMED + fence("#beau #plan", "apollo"), ledger: waits("⧗ after “Fix the parser”", false, ["Fix the parser", "agent_active", "waiting", "running 12m"]) } },
  { name: "waits-armed-needs-you", options: { contents: ARMED + fence("#beau #plan", "apollo"), ledger: waits("⧗ after “Fix the parser” · needs you", true, ["Fix the parser", "agent_asks", "needs_you"]) } },
  { name: "waits-card-row", options: { contents: ARMED + fence("#beau #plan", "apollo"), ledger: waits("⧗ after “Fix the parser”", false, ["Fix the parser", "agent_active", "waiting"]) }, card: true },
];
// What `sase bob preview` says about a recipe that names a bead with `#for`.
const named = (ending, title = "Flaky under the full parallel lane") => ({ line: `For sase-lk · ${title} · ${ending}` });
const forRecipe = fence("#for:sase-lk\n#plan");
const FOR_CASES = [
  { name: "for-composer", options: { contents: PLAIN + forRecipe, preview: { for: named("closes when done") } } },
  { name: "for-composer-waits", options: { contents: PLAIN + forRecipe, preview: { for: named("stays open") },
    ledger: waits("⧗ after “Fix the parser”", false, ["Fix the parser", "agent_active", "waiting", "running 12m"]) } },
  { name: "for-composer-long", options: { contents: PLAIN + forRecipe,
    preview: { for: named("closes when done", "The monitor tests fail about once a day when the full parallel lane runs beside a release build") } } },
  { name: "for-composer-blocked", options: { contents: PLAIN + forRecipe, preview: { for: named("closes when done"),
    modes: { plan: refuse("for_closed", "sase-lk is already closed · reopen it, or remove #for") } } } },
];
const LINKED_CASES = [
  { name: "linked-composer", options: { link: {} }, keys: ["b"] },
  { name: "linked-waiting", options: { contents: ARMED + fence("#beau #plan", "apollo"), link: {} } },
  { name: "linked-run", options: run(runningEpic("Epic · 4/6"), { link: {} }) },
  { name: "linked-changed", options: { link: {}, disk: "# Login\n" } },
];
// What arming does besides the tag. Every other case shows the usual line.
const BARE = "- [ ] #task Fix login redirect";
const TODAY_CASES = [
  { name: "today-new-id", options: { contents: BARE }, keys: ["b", "@"] },
  { name: "today-blocked", options: { contents: "- [?] #task Fix login redirect", today: today("blocked") } },
  { name: "today-present", options: { today: today("present", { pomodoro: "FIX" }) } },
  { name: "today-not-ready", options: { contents: BARE, today: today("deferred", { reason: "note_missing" }) } },
  { name: "today-long", options: {
    contents: "- [ ] #task Reconcile quarterly statements against archived receipts", today: today("linked", { pomodoro: "ADMINISTRATION AND PAPERWORK" }),
  } },
  { name: "today-inbox", options: { contents: BARE, inbox: true } },
  { name: "tags-agent", options: { contents: BARE }, card: true, keys: ["g", "g"] },
  { name: "tags-agent-inbox", options: { contents: BARE, inbox: true }, card: true, keys: ["g"] },
];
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
  ...RUN_CASES,
  ...LINKED_CASES,
  ...WAIT_CASES,
  ...FOR_CASES,
  ...TODAY_CASES,
];
const MODES = [
  { name: "light", theme: "light", width: 1000 },
  { name: "dark", theme: "dark", width: 1000 },
  { name: "narrow", theme: "dark", width: 375 },
  { name: "forced", theme: "dark", width: 1000, forced: true },
];

async function renderCases(prefix) {
  const paint = recipePainter();
  const rendered = [];
  for (const { name, options: given = {}, keys = [], card = false } of CASES.filter((item) => item.name.startsWith(prefix))) {
    const options = given.agents === null ? given : { today: today("linked", { pomodoro: "FIX" }), ...given };
    if (card) {
      // The first screen, for the Agent row's own line, or the stage behind `keys`.
      const stage = openCard(options);
      const { picker } = stage;
      for (const key of keys) {
        stage.key(key);
        await settle();
      }
      rendered.push({ name, html: html(picker.contentEl) });
      picker.close();
      continue;
    }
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
    rendered.push({ name, html: html(stage.picker.contentEl) });
    stage.picker.close();
  }
  if (paintErrors.length) throw paintErrors[0];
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

// Runs in the page. The contrast of each piece of text against what is behind
// it, below `least`. Text of something that is switched off doesn't count.
function weakText(modal, least) {
  const context = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true });
  const over = (color, under) => {
    context.fillStyle = `rgb(${under.join(" ")})`;
    context.fillRect(0, 0, 1, 1);
    context.fillStyle = color;
    context.fillRect(0, 0, 1, 1);
    return [...context.getImageData(0, 0, 1, 1).data].slice(0, 3);
  };
  const light = (color) => color.map((part) => part / 255)
    .map((part) => (part <= 0.03928 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4))
    .reduce((sum, part, index) => sum + part * [0.2126, 0.7152, 0.0722][index], 0);
  const weak = [];
  for (const el of modal.querySelectorAll(".bob-task-card-agent *")) {
    const text = [...el.childNodes].filter((node) => node.nodeType === 3).map((node) => node.data).join("").trim();
    if (!text || el.closest(".is-dimmed, [aria-disabled=true], del, svg")) continue;
    const chain = [];
    for (let node = el; node && modal.contains(node); node = node.parentElement) chain.unshift(getComputedStyle(node));
    const back = chain.reduce((under, style) => over(style.backgroundColor, under), [0, 0, 0]);
    const [a, b] = [light(over(getComputedStyle(el).color, back)), light(back)].sort((x, y) => y - x);
    const ratio = (a + 0.05) / (b + 0.05);
    // A glyph only repeats the word beside it, so it needs less.
    if (ratio < (el.closest("[aria-hidden=true]") ? 3 : least)) weak.push(`${ratio.toFixed(2)} ${el.className} ${text.slice(0, 24)}`);
  }
  return weak;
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
    const iconEl = document.querySelector(".bob-cnp-header-icon");
    if (iconEl) iconEl.innerHTML = ${JSON.stringify(BOT)};
    // The card's first screen is long. Show the Agent row.
    [...document.querySelectorAll(".bob-task-card-root *")].find((el) => el.textContent === "Agent…")?.scrollIntoView({ block: "center" });
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const modal = document.querySelector(".modal");
    const { x, y, width, height } = modal.getBoundingClientRect();
    const wide = [...modal.querySelectorAll("*")].filter((el) => el.getBoundingClientRect().right > x + width + 1)
      .map((el) => el.className);
    const footer = modal.querySelector(".bob-task-card-agent-footer");
    const clipped = Boolean(footer) && footer.getBoundingClientRect().bottom > y + height + 1;
    const root = modal.querySelector(".bob-task-card-root");
    return { x, y, width, height, wide, clipped, scrolls: root.scrollHeight - root.clientHeight, weak: (${weakText})(modal, 4.5) };
  })()`);
  if (!(box.width > 0 && box.height > 0)) throw new Error(`${name}: nothing was drawn`);
  const image = await client.call("Page.captureScreenshot", { format: "png", clip: { x: box.x, y: box.y, width: box.width, height: box.height, scale: 1 } });
  fs.writeFileSync(path.join(outDir, `${name}-${mode.name}.png`), Buffer.from(image.data, "base64"));
  return { case: name, mode: mode.name, width: Math.round(box.width), height: Math.round(box.height), overflow: box.wide, clipped: box.clipped, scrolls: box.scrolls, weak: mode.forced ? [] : box.weak };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    process.stdout.write(USAGE);
    return;
  }
  if (!fs.existsSync(args.executable)) throw new Error(`Obsidian executable not found: ${args.executable}`);
  const cases = await renderCases(args.cases);
  if (!cases.length) throw new Error(`No case starts with ${args.cases}`);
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
    process.stdout.write(`Rendered ${report.length} Agent stage screenshots to ${outDir}\n`);
    const wrong = report.filter(({ overflow, clipped, weak }) => overflow.length || clipped || weak.length);
    if (wrong.length) throw new Error(`Too wide, cut off or hard to read: ${JSON.stringify(wrong)}`);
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
