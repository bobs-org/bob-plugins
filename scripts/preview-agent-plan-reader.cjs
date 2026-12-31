#!/usr/bin/env node
// Draws the production Agent Card and its plan reader in headless Chrome, over
// synthetic plans and a scripted gateway, in light, dark, and forced colors,
// wide and narrow. Fails on text that is hard to read or spills out.
//
//   node scripts/preview-agent-plan-reader.cjs --out /tmp/bob-agent-plan-preview
const assert = require("node:assert/strict");
const { spawn, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { parseArgs } = require("node:util");
const shared = require("./obsidian-record-card-e2e.cjs");
const { LOOKS, audit } = require("./bob-conflicts-look.cjs");
const { css } = require("./preview-obsidian-baseline.cjs");
const { NOTIFICATION, gateBody, option, planFile } = require("./agent-plan-harness.cjs");

const { values: options } = parseArgs({ options: { out: { type: "string", default: "/tmp/bob-agent-plan-preview" }, only: { type: "string" } } });
const PLUGIN = path.join(__dirname, "../plugins/bob-ledger-tools");
const WIDTHS = [[1280, 800], [760, 800], [380, 760]];

// --- Synthetic plans ----------------------------------------------------------

const ON_ERROR = { ask: "What happens when a row fails?", choices: { abort: "Abort and keep the old data", skip: "Skip the row and report it" }, default: "abort", why: "Readers never see half an import." };
const RECEIPT = { ask: "Post a receipt when an import succeeds?", default: false };
const LONG = "Keep the irrigation controller's résumé 🌱 and https://example.com/a/very/long/link/that/has/no/place/to/break";
const FIVE = {
  on_error: ON_ERROR, receipt: RECEIPT,
  store: { ask: LONG.slice(0, 118), choices: Object.fromEntries(["a", "b", "c", "d", "e"].map((key, at) => [key, `${LONG.slice(at * 9, 60 + at * 9)}`])), default: "c", why: "It has the longest labels." },
  log: { ask: "Update the import log note?", memory: ["imports.md", "web:release steps"], requested: "please keep the import log current", default: true },
  port: { ask: "Correct the port in the setup note?", memory: ["setup.md"], corrects: "The importer listens on 8080", default: false },
};
const PROSE = `
## Problem

An import replaces the live dataset one row at a time. When row 4,000 fails, the first
3,999 rows are already visible and the old data is gone.

## The rule

Validate every row in a staging table first. Swap the tables in one step.

> [!decision] on_error = abort
> Stop at the first failed row and keep the old data.

> [!decision] on_error = skip
> Load the good rows, and list the bad ones at the end.

> [!decision] receipt
> A successful import posts one line with the row count.

## Changes

| File | Change |
| --- | --- |
| \`import/stage.rs\` | Write rows to a staging table and validate each one |
| \`import/swap.rs\` | Swap staging and live in a single transaction |

- [x] Read the current importer
- [ ] Write the staging step, which is long enough that this line wraps onto a second one
  1. Create the table
  2. Validate

\`\`\`dataviewjs
dv.pages("#never")
\`\`\`

An embed ![[secret note]] and a [link](obsidian://open?vault=x) stay text.

> [!warning] Not reversible
> The swap drops the old table.

### Tests

${"One bad row leaves the old dataset in place. ".repeat(12)}

## Out of scope

${"Nothing else about the importer changes here. ".repeat(12)}
`;
const TABLE = `
## Results

| ${Array.from({ length: 12 }, (_, at) => `Measure ${at + 1}`).join(" | ")} |
|${" ---: |".repeat(12)}
${Array.from({ length: 30 }, (_, row) => `| ${Array.from({ length: 12 }, (_cell, at) => (row + 1) * (at + 3) * 137).join(" | ")} |`).join("\n")}

${"    let unbroken = \"" + "x".repeat(160) + "\";"}

${LONG}
`;
function planText(decisions, extra = {}, body = PROSE) {
  const data = { tier: "tale", title: "Validate imports before replacing data", goal: "A bad row leaves the previous dataset in place.", size: "small", ...(decisions ? { decisions } : {}), ...extra };
  return "---\n" + JSON.stringify(data, null, 2) + "\n---\n" + body;
}

// --- Cases ----------------------------------------------------------------------

function gate(decisions, extra = {}) {
  const all = Object.values(decisions || {});
  const count = all.length ? [`${all.length} decision${all.length === 1 ? "" : "s"} · 🧠 ${all.filter((entry) => entry.memory).length}`] : [];
  return { status: 200, json: gateBody({ notes: ["Tale ready for review: validate_imports.md", ...count], attachments: [planFile({ byte_size: 1331 })], ...extra }) };
}
const plan = (...args) => ({ status: 200, text: planText(...args) });
const refusal = (status, message = "") => ({ status, json: { code: "invalid_request", message } });
const TWO = { on_error: ON_ERROR, receipt: RECEIPT };
const two = (extra) => ({ gate: [gate(TWO)], plan: [plan(TWO)], ...extra });
const PHASES = ["Stage the rows", "Swap in one step", LONG].map((title, at) => ({ id: "p" + at, title, size: "medium", depends_on: [], description: "x" }));
const EPIC = { tier: "epic", phases: PHASES, title: "Move every importer to staged, validated, reversible loads" };
const OTHER = gateBody({
  kind: "hitl", notes: ["Pick a color"], attachments: [planFile({ display_name: "/tmp/run/colors.md", byte_size: 640 })],
  branches: [{ options: [option("blue", "Blue")] }, { options: [option("other", "Something else", "required")] }],
});
const PENDING = "pending";

// A run that came back, with its evidence as Bob writes it on the agent note.
const GITHUB = "https://github.com";
const hex = (seed) => Array.from({ length: 40 }, (_, at) => ((seed * (at + 3) * 7919) % 16).toString(16)).join("");
const commit = (repo, seed, label = "open ↗") => `${hex(seed)} · [${label}](${GITHUB}/bobs-org/${repo}/commit/${hex(seed)})`;
const EVERY_KIND = [
  commit("bob-cli", 11), commit("bob-plugins", 5, "unverified ↗"), `${hex(9)} · \`not found\``,
  `research:202612/queue/queue_capacity.md · [current ↗](${GITHUB}/o/dev--research/blob/main/202612/queue/queue_capacity.md)`,
  `plan:202612/imports_plan.md · [open in fleet ↗](${GITHUB}/o/fleet--plans/blob/main/202612/imports_plan.md)`,
  `${GITHUB}/bobs-org/bob-plugins/pull/128`, `${GITHUB}/bobs-org/bob-mac-capture/actions/runs/52897569607`,
  "file:explicit:70dc38d0a1b2c3d4e5f60718", "All 412 tests pass on the merged tree", LONG,
  `research:202612/${"a_report_with_a_very_long_name_".repeat(4)}.md · [open in a-project-with-a-long-name ↗](${GITHUB}/o/r--research/blob/main/x.md)`,
];
function returned(items, facts = {}, reason = "") {
  const list = items.length ? [`**Evidence (${items.length})**`, "", ...items.map((item) => `- ${item}`)] : [`**Evidence** — none${reason && `: ${reason}`}`];
  return {
    note: ["<!-- bob:agent:begin v1 -->", "> [!success] ✓ Review", "", ...list, "", "**Timeline**", "", "- *2026-12-23 09:00* — review", "<!-- bob:agent:end -->"].join("\n"),
    facts: {
      state: "review", reason: "", ended_at: "2026-12-23T09:00:00-05:00", outcome: "done", gate_id: "", host_outcome: "completed", host_commits: 2,
      summary: "Parser now rejects empty rows and keeps the old dataset.", verify: "Import sample.csv twice. The second run reports no change.",
      evidence: items.length, ...facts,
    },
  };
}
const NO_EVIDENCE = { state: "review_thin", evidence: 0 };

// Name, the gateway's replies in order, and the steps taken: `read`, a key,
// `click <label>`, `focus <row>` (evidence, from 0), `pick <question> <choice>`, `type <text>`, or `down <pixels>`.
const CASES = [
  ["card-two", two()],
  ["card-none", { gate: [gate(null)], plan: [plan(null)] }],
  ["card-five", { gate: [gate(FIVE)], plan: [plan(FIVE)] }],
  ["card-draft", two(), ["read", "type Please split this", "Escape", "Escape"]],
  ["card-failed", two({ plan: [refusal(500)] })],
  ["card-too-large", { gate: [gate(TWO, { attachments: [planFile({ byte_size: 1500000 })] })] }],
  ["card-evidence", returned(EVERY_KIND.slice(0, 1).concat(EVERY_KIND.slice(3, 4), EVERY_KIND.slice(7, 8)))],
  ["card-evidence-kinds", returned(EVERY_KIND)],
  ["card-evidence-focus", returned(EVERY_KIND.slice(0, 3)), ["focus 1"]],
  ["card-evidence-none", returned([], NO_EVIDENCE, "The only output is a frontmatter value, which vault sync commits.")],
  ["card-evidence-loading", { ...returned(EVERY_KIND.slice(0, 3)), note: "pending" }],
  ["card-evidence-short", returned(EVERY_KIND.slice(0, 2), { evidence: 3 })],
  ["card-evidence-unreadable", { ...returned(EVERY_KIND.slice(0, 2)), note: "" }],
  ["card-evidence-gate", two(returned(EVERY_KIND.slice(0, 2), { state: "needs_you", gate_id: NOTIFICATION, ended_at: null }))],
  ["card-other", { gate: [{ status: 200, json: OTHER }], plan: [{ status: 200, text: PROSE }] }],
  ["read-none", { gate: [gate(null)], plan: [plan(null)] }, ["read"]],
  ["read-two", two(), ["read"]],
  ["read-two-changed", two(), ["read", "pick 1 0", "down 260"]],
  ["read-five", { gate: [gate(FIVE)], plan: [plan(FIVE)] }, ["read"]],
  ["read-table", { gate: [gate(null)], plan: [plan(null, {}, TABLE)] }, ["read"]],
  ["read-epic", { gate: [gate(TWO, { kind: "epic_approval" })], plan: [plan(TWO, EPIC)] }, ["read"]],
  ["read-other", { gate: [{ status: 200, json: OTHER }], plan: [{ status: 200, text: PROSE }] }, ["read"]],
  ["read-feedback", two(), ["click Send Feedback", "type " + "Too long. ".repeat(210)]],
  ["read-loading", two({ plan: [PENDING] }), ["read"]],
  ["read-failed", two({ plan: [refusal(500)] }), ["click Send Feedback"]],
  ["read-edited", two({ answer: [{ status: 410, json: { code: "gone_stale" } }] }), ["read", "type Kept", "click Tale"]],
  ["read-reloaded", two({ gate: [gate(TWO), gate(TWO, { gate_version: "v2" })], answer: [{ status: 410, json: {} }] }), ["read", "click Tale", "click Reload"]],
  ["read-refused", two({ answer: [refusal(400, "invalid action request: on_error must name a listed choice")] }), ["read", "click Tale"]],
  ["read-unreadable", { gate: [gate(FIVE)], plan: [plan(TWO)] }, ["read"]],
  ["read-slow", two({ answer: [PENDING] }), ["read", "click Tale"]],
  ["read-answered-elsewhere", two({ answer: [{ status: 409, json: { code: "conflict_already_handled" } }] }), ["read", "click Tale"]],
  ["read-down", two({ answer: [refusal(502)] }), ["read", "click Tale"]],
  ["read-unpaired", two({ answer: [refusal(401)] }), ["read", "click Tale"]],
];

// --- The page ---------------------------------------------------------------------

const RUNTIME = `
class Modal {
  constructor(app) {
    this.app = app;
    this.modalEl = document.createElement("div");
    this.modalEl.className = "modal";
    this.modalEl.addClass = (name) => this.modalEl.classList.add(name);
    this.modalEl.appendChild(document.createElement("div")).className = "modal-close-button";
    this.modalEl.appendChild(document.createElement("div")).className = "modal-header";
    this.contentEl = this.modalEl.appendChild(document.createElement("div"));
    this.contentEl.className = "modal-content";
    this.contentEl.empty = () => this.contentEl.replaceChildren();
    this.scope = { register() {}, unregister() {} };
  }
  open() { document.body.appendChild(this.modalEl); this.onOpen(); }
  close() { this.onClose(); this.modalEl.remove(); }
}
class Empty {}
const later = window.setTimeout.bind(window);
window.setTimeout = (work, ms) => later(work, ms === 10000 ? 10 : ms); // "Still working" at once.
const module = { exports: {} };
const STUBS = {
  obsidian: { Modal, Plugin: Empty, PluginSettingTab: Empty, MarkdownRenderChild: Empty, Notice: Empty, Platform: { isDesktopApp: true, isMobile: false }, normalizePath: (value) => value, parseYaml: JSON.parse, editorInfoField: {}, editorLivePreviewField: {} },
  "@codemirror/state": { Prec: { highest: (value) => value }, StateEffect: { define: () => ({ of: (value) => ({ value }) }) }, RangeSetBuilder: Empty },
  "@codemirror/view": { EditorView: { updateListener: { of: (listener) => ({ listener }) } }, keymap: { of: (value) => value }, ViewPlugin: { fromClass: (cls) => ({ cls }) }, Decoration: { none: {}, widget: (spec) => spec, mark: (spec) => spec }, WidgetType: Empty },
  "@codemirror/language": { syntaxTree: () => ({ resolveInner: () => null }) },
};
const stub = (name) => { if (STUBS[name]) return STUBS[name]; throw new Error("no module " + name); };`;

const SHOW = `
const Plugin = module.exports;
const { helpers: h } = Plugin;
const NOW = new Date("2026-12-23T10:00:00-05:00");
const URL_BASE = "https://gateway.example";
const CREDENTIAL = h.agentGatewayValidateCredential({ version: 1, url: URL_BASE, deviceId: "dev-1", displayName: "", token: "token-preview" });
const rest = (ms = 0) => new Promise((resolve) => later(resolve, ms));
const settle = async () => { for (let at = 0; at < 6; at += 1) await rest(); };
window.show = async (script, steps) => {
  document.body.replaceChildren();
  const requestUrl = async (request) => {
    const queue = script[request.method === "POST" ? "answer" : request.url.includes("/attachments/") ? "plan" : "gate"];
    const reply = queue.length > 1 ? queue.shift() : queue[0];
    if (reply === "pending") return new Promise(() => {});
    return { status: reply.status, json: reply.json, text: JSON.stringify(reply.json || null), arrayBuffer: reply.text ? new TextEncoder().encode(reply.text).buffer : null };
  };
  const app = { document, metadataCache: { on: () => ({}), offref() {}, getFirstLinkpathDest: () => null, getFileCache: () => null }, vault: {}, workspace: {} };
  const plugin = Object.create(Plugin.prototype);
  Object.assign(plugin, { app, agentChipsNow: () => NOW, agentCardActionsEnabled: () => true, agentGatewayConfig: () => ({ answers: true, url: URL_BASE }), agentGatewayCredential: () => CREDENTIAL });
  for (const name of ["agentGatewayFetchDetail", "agentPlanLoad"]) plugin[name] = (id, options) => Plugin.prototype[name].call(plugin, id, { ...options, requestUrl });
  plugin.agentGatewaySubmitAnswer = (view, choice, feedback, options) => Plugin.prototype.agentGatewaySubmitAnswer.call(plugin, view, choice, feedback, { ...options, requestUrl });
  const lineText = "- [?] #task Keep the old dataset when an import fails partway [[agents/2026/imports-12|🤖 imports-12]] ^imports";
  const facts = h.agentCardFactsFromFrontmatter({
    parent: "[[work]]", agent: "imports-12", run: "8d3f0c2a-6b1e-4f7a-9c55-2e7d1b0a4c19", task: "[[work#^imports]]", project: "imports", mode: "plan", size: "medium",
    origin: "dispatch", state: "needs_you", state_since: "2026-12-23T09:00:00-05:00", host: "athena", launched_at: "2026-12-23T08:00:00-05:00",
    reason: "plan approval", request: "8d3f0c2a-6b1e-4f7a-9c55-2e7d1b0a4c19", observed_at: "2026-12-23T09:59:00-05:00", gate_id: ${JSON.stringify(NOTIFICATION)},
    model: "opus", ended_at: null, outcome: null, summary: null, verify: null, evidence: 0, bead: "imports-12", progress: "", report_artifact: "", content: "agent-authored",
    ...script.facts,
  });
  const model = h.agentCardModel(facts, { stem: "imports-12", lineText, now: NOW, cardActionsEnabled: true });
  const card = new h.AgentCardModal(app, { plugin, model, file: { path: "agents/2026/imports-12.md" }, sourcePath: "work.md", stem: "imports-12", lineText, cardActionsEnabled: true });
  card.open();
  if (script.note !== "pending") card.agentCardSetNote(script.note ?? null);
  await settle();
  const press = (key) => (document.activeElement || document.body).dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  const shown = (selector) => Array.from(card.modalEl.querySelectorAll(selector)).filter((el) => el.getClientRects().length);
  for (const step of steps) {
    const [verb, ...words] = step.split(" ");
    const what = words.join(" ");
    if (verb === "read") press("p");
    else if (verb === "Escape") card.onEscapeKey({});
    else if (verb === "click") shown("button").find((button) => button.textContent.startsWith(what)).click();
    else if (verb === "focus") {
      // A key first, so that the browser shows its focus ring.
      press("Tab");
      card.modalEl.querySelectorAll(".bob-agent-evidence-row")[Number(what)].focus({ focusVisible: true });
    } else if (verb === "pick") shown("fieldset")[Number(words[0])].querySelectorAll("input")[Number(words[1])].click();
    else if (verb === "down") card.planReader.scroller().scrollTop = Number(what);
    else if (verb === "type") {
      const box = shown("textarea")[0];
      box.focus();
      box.value = what;
      box.dispatchEvent(new Event("input"));
    } else throw new Error("unknown step " + step);
    await settle();
  }
  await rest(30);
};
// What the shared audit cannot see: a column that scrolls sideways, a button
// whose text does not fit, a part that runs into the next one, and answers
// that left the window.
window.columns = () => {
  const problems = [];
  for (const el of document.querySelectorAll(".modal-content, .bob-agent-plan-reader, .bob-agent-plan-page, .bob-agent-plan-side, .bob-agent-plan-review, .modal button")) {
    if (el.getClientRects().length && el.scrollWidth > el.clientWidth + 1) problems.push("scrolls sideways: " + el.className);
  }
  for (const el of document.querySelectorAll(".bob-agent-plan-side, .bob-agent-plan-side > *")) {
    if (getComputedStyle(el).overflowY === "visible" && el.scrollHeight > el.clientHeight + 1) problems.push("runs into the next part: " + el.className);
  }
  // Every number, kind, title and mark of the evidence starts at one edge.
  for (const part of ["kind", "title", "mark"]) {
    const starts = new Set(Array.from(document.querySelectorAll(".bob-agent-evidence-" + part), (el) => Math.round(el.getBoundingClientRect().left)));
    if (starts.size > 1) problems.push("evidence does not line up: " + part);
  }
  const close = document.querySelector(".modal-close-button").getBoundingClientRect();
  const reader = document.querySelector(".bob-agent-plan-reader");
  if (reader && innerWidth <= 900 && reader.getBoundingClientRect().top < close.bottom) problems.push("text scrolls under the close button");
  for (const el of reader ? document.querySelectorAll(".modal, .modal-content") : []) {
    if (el.scrollHeight > el.clientHeight) problems.push("the window itself scrolls: " + el.className);
  }
  if (matchMedia("(forced-colors: active)").matches) {
    for (const el of document.querySelectorAll(".modal button:not(.bob-agent-plan-outline-item)")) {
      if (el.getClientRects().length && getComputedStyle(el).borderTopWidth === "0px") problems.push("a button with no outline: " + el.textContent);
    }
  }
  const edges = Array.from(document.querySelectorAll(".bob-agent-plan-title, .bob-snapshot-inert, .bob-agent-plan-page > .bob-snapshot-inert-properties"), (el) => Math.round(el.getBoundingClientRect().left));
  if (new Set(edges).size > 1) problems.push("the parts of the page do not line up: " + edges);
  const answers = document.querySelector(".bob-agent-plan-answers");
  if (answers && innerWidth > 900) {
    const frame = document.querySelector(".modal").getBoundingClientRect();
    const box = answers.getBoundingClientRect();
    if (box.top < frame.top || box.bottom > frame.bottom) problems.push("the answers are out of view");
  }
  // Tab through the review: nothing may take the focus while it is covered.
  for (const el of document.querySelectorAll(".bob-agent-plan-decisions input:checked, .bob-agent-plan-outline button")) {
    el.focus();
    const box = el.getBoundingClientRect();
    const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    if (document.activeElement === el && top !== el && !el.contains(top)) problems.push("focused but covered: " + el.textContent);
  }
  return problems;
};`;

// Obsidian's own rules for what the card and reader are made of.
const APP_CSS = `
:root { --font-ui-medium: 15px; --font-ui-larger: 20px; --font-text-size: 16px; }
body { margin: 0; font: 15px/1.5 var(--font-interface); color: var(--text-normal); background: var(--background-secondary); }
.modal { position: absolute; top: 50%; left: 50%; transform: translate(-50%, -50%); display: flex; flex-direction: column; width: 560px; max-width: 80vw; min-height: 100px; max-height: 85vh; padding: 16px; overflow: auto; border-radius: 10px; border: 1px solid var(--background-modifier-border); background: var(--background-primary); }
.modal-header { margin-bottom: 12px; }
.modal-content { flex: 1 1 auto; font-size: var(--font-ui-medium); }
.modal-close-button { position: absolute; top: 12px; inset-inline-end: 12px; width: 24px; height: 24px; z-index: 1; }
.modal-close-button::before { content: "×"; display: block; font-size: 24px; line-height: 24px; text-align: center; color: var(--text-muted); }
button.mod-cta { background-color: var(--interactive-accent); color: var(--text-on-accent); }
textarea { padding: 4px 8px; border: 1px solid var(--background-modifier-border); border-radius: 5px; background: var(--background-primary); color: var(--text-normal); font: inherit; font-size: var(--font-ui-small); }
input[type="radio"] { accent-color: var(--interactive-accent); }
kbd { padding: 0.1em 0.25em; border-radius: 4px; background: color-mix(in srgb, currentColor 10%, transparent); }
.markdown-rendered p { margin-block: 1rem; }
summary { cursor: default; }`;

function findChrome() {
  if (process.env.CHROMIUM_PATH) return process.env.CHROMIUM_PATH;
  for (const name of ["chromium", "chromium-browser", "google-chrome", "google-chrome-stable"]) {
    const found = spawnSync("which", [name], { encoding: "utf8" });
    if (found.status === 0) return found.stdout.trim();
  }
  const cache = path.join(os.homedir(), ".cache/ms-playwright");
  const kept = (fs.existsSync(cache) ? fs.readdirSync(cache) : [])
    .filter((name) => name.startsWith("chromium-"))
    .flatMap((name) => ["chrome-linux64", "chrome-linux"].map((folder) => path.join(cache, name, folder, "chrome")))
    .filter((file) => fs.existsSync(file));
  if (kept.length) return kept.sort().at(-1);
  throw new Error("Could not find Chrome. Set CHROMIUM_PATH.");
}

async function connect(port) {
  for (let tries = 0; tries < 200; tries += 1) {
    try {
      const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const page = pages.find(({ type }) => type === "page");
      if (page) return await shared.CdpClient.connect(page.webSocketDebuggerUrl);
    } catch (error) {
      // Chrome is still starting.
    }
    await shared.sleep(100);
  }
  throw new Error("Chrome did not start");
}

// Every case in one look, in a Chrome of its own.
async function draw(html, [theme, forced], cases) {
  const look = forced ? "forced" : theme;
  const profile = fs.mkdtempSync("/tmp/bob-agent-plan-chrome-");
  const port = await shared.freePort();
  const chrome = spawn(findChrome(), [
    "--headless=new", "--no-sandbox", "--hide-scrollbars", `--user-data-dir=${profile}`, `--remote-debugging-port=${port}`, pathToFileURL(html).href,
    // Chrome puts a socket in TMPDIR, and a long path there stops it.
  ], { stdio: "ignore", env: { ...process.env, TMPDIR: "/tmp" } });
  const gone = new Promise((resolve) => chrome.once("exit", resolve));
  const result = { faults: {}, shots: 0 };
  let client;
  try {
    client = await connect(port);
    await client.call("Page.enable");
    await client.call("Emulation.setEmulatedMedia", { features: [{ name: "forced-colors", value: forced ? "active" : "none" }] });
    await shared.waitFor(client, "typeof window.show", (type) => type === "function", "the page");
    await client.evaluate(`document.body.dataset.theme = ${JSON.stringify(theme)}`);
    for (const [width, height] of WIDTHS) {
      await shared.setViewport(client, width, height);
      for (const [name, replies, steps = []] of cases) {
        await client.evaluate(`show(${JSON.stringify(replies)}, ${JSON.stringify(steps)})`);
        const shot = `${name}-${width}-${look}`;
        const seen = await client.evaluate(audit(".modal", { scrolls: ".bob-snapshot-inert-table-box", app: ".mod-cta" }));
        await shared.capture(client, options.out, shot, width, theme, name);
        // In one column the review starts below the first screen.
        if (width <= 900 && name.startsWith("read-")) {
          await client.evaluate(`document.querySelector(".bob-agent-plan-side").scrollIntoView()`);
          await shared.capture(client, options.out, `${name}-side-${width}-${look}`, width, theme, name);
          result.shots += 1;
        }
        // Last, because it moves the focus.
        const problems = seen.concat(await client.evaluate("columns()"));
        if (problems.length) result.faults[shot] = problems;
        result.shots += 1;
      }
    }
    return result;
  } finally {
    // Asked to close, Chrome also stops the helpers that write to its profile.
    await client?.call("Browser.close").catch(() => {});
    client?.close();
    const slow = setTimeout(() => chrome.kill("SIGKILL"), 5000);
    await gone;
    clearTimeout(slow);
    await fs.promises.rm(profile, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  }
}

async function run() {
  const cases = CASES.filter(([name]) => !options.only || name.includes(options.only));
  assert.ok(cases.length, `no case matches ${options.only}`);
  fs.mkdirSync(options.out, { recursive: true });
  const html = path.join(options.out, "preview.html");
  const source = fs.readFileSync(path.join(PLUGIN, "main.js"), "utf8").replace(/<\/script/gi, "<\\/script").replace(/<!--/g, "<\\!--");
  fs.writeFileSync(html, `<!doctype html><meta charset="utf-8"><style>${css()}${APP_CSS}</style><style>${fs.readFileSync(path.join(PLUGIN, "styles.css"), "utf8")}</style><body><script>${RUNTIME}
(function (require) { ${source}
})(stub);
${SHOW}</script>`);
  const results = await Promise.all(LOOKS.map((look) => draw(html, look, cases)));
  console.log(`${results.reduce((sum, { shots }) => sum + shots, 0)} pictures in ${options.out}`);
  assert.deepEqual(Object.assign({}, ...results.map(({ faults }) => faults)), {});
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
