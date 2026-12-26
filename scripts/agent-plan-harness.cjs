// What the Agent Card plan tests share: the plugin with Obsidian stubbed, one
// synthetic plan and its gate, a scripted gateway, and an open card.
const assert = require("node:assert/strict");
const Module = require("node:module");
const { makeDom, fire } = require("./agent-card-dom.cjs");

const notices = [];
const platform = { isDesktopApp: true, isMobile: false };
const originalLoad = Module._load;
Module._load = function loadAgentPlanStubs(request, parent, isMain) {
  if (request === "obsidian") {
    return {
      MarkdownRenderChild: class {},
      Notice: class { constructor(message) { notices.push(String(message)); } },
      Plugin: class { constructor(app) { this.app = app; } },
      Platform: platform,
      normalizePath: (value) => value,
      // Synthetic plans write their properties as JSON, which is also YAML.
      parseYaml: JSON.parse,
      editorInfoField: {},
      editorLivePreviewField: {},
    };
  }
  if (request === "@codemirror/state") {
    return { Prec: { highest: (value) => value }, StateEffect: { define: () => ({ of: (value) => ({ value }) }) }, RangeSetBuilder: class {} };
  }
  if (request === "@codemirror/view") {
    return {
      EditorView: { updateListener: { of: (listener) => ({ listener }) } },
      keymap: { of: (value) => value },
      ViewPlugin: { fromClass: (cls, options) => ({ cls, options }) },
      Decoration: { none: {}, widget: (spec) => spec, mark: (spec) => spec },
      WidgetType: class {},
    };
  }
  if (request === "@codemirror/language") return { syntaxTree: () => ({ resolveInner: () => null }) };
  return originalLoad.call(this, request, parent, isMain);
};
const LedgerToolsPlugin = require("../plugins/bob-ledger-tools/main.js");
Module._load = originalLoad;
const h = LedgerToolsPlugin.helpers;

const URL_BASE = "https://athena.tail297af1.ts.net";
const NOTIFICATION = "notif-plan-1";
const BEARER = "token-bearer-secret";
const NOW = new Date("2026-12-23T10:00:00-05:00");

const DECISIONS = {
  layout: { ask: "Which layout?", choices: { wide: "One wide page", split: "Two panes" }, default: "wide", why: "Wide pages print better." },
  keep_log: { ask: "Update the log note?", memory: ["log.md"], requested: "please keep the log current", default: true },
};

function planText(decisions = DECISIONS, body = "# Plan\n\nSecret plan body · ✅\n") {
  const data = { tier: "tale", title: "Synthetic plan", goal: "Test", ...(decisions ? { decisions } : {}) };
  return "---\n" + JSON.stringify(data) + "\n---\n" + body;
}

function planFile(extra = {}) {
  return {
    id: "att_000", token: "att_plan_token_1", display_name: "~/.sase/gates/abc/plan.md", kind: "markdown",
    content_type: "text/markdown", byte_size: 400, downloadable: true, ...extra,
  };
}

function option(id, label = id, feedback = "disabled") {
  return { id, label, feedback, inputs: [], requires_tty: false };
}

const TALE_BRANCHES = [
  { options: [option("approve"), option("commit")], submit: { label: "Tale" } },
  { options: [option("reject", "Reject")] },
  { options: [option("feedback", "Send Feedback", "required")] },
];

function gateBody(extra = {}) {
  const { notes = ["Tale ready for review: synthetic.md", "2 decisions · 🧠 1"], attachments = [planFile()], notification, ...action } = extra;
  return {
    schema_version: 6,
    notification: { id: NOTIFICATION, dismissed: false, notes_summary: notes[0], action_summary: null, ...notification },
    notes,
    attachments,
    action: {
      kind: "plan_approval", state: "available", identity: { notification_id: NOTIFICATION },
      gate_id: "req-plan-1", gate_version: "v1", branches: TALE_BRANCHES, ...action,
    },
  };
}

const bytesOf = (text) => new Uint8Array(Buffer.from(text, "utf8")).buffer;
const fileReply = (text) => ({ status: 200, arrayBuffer: bytesOf(text) });
const errorReply = (status, body = {}) => ({ status, json: body, text: JSON.stringify(body) });

const CREDENTIAL = h.agentGatewayValidateCredential({ version: 1, url: URL_BASE, deviceId: "dev-1", displayName: "", token: BEARER });

// A transport that answers each request from `script[kind]`, a queue whose last
// entry repeats. An entry is a reply, an Error, or a function of the request.
function gateway(script) {
  const requests = [];
  const queues = { gate: [gateBody()], plan: [fileReply(planText())], answer: [{ status: 200, json: { ok: true } }], ...script };
  const requestUrl = async (request) => {
    const kind = request.method === "POST" ? "answer" : request.url.includes("/attachments/") ? "plan" : "gate";
    requests.push({ kind, url: request.url, auth: request.headers.Authorization, body: request.body ? JSON.parse(request.body) : undefined });
    const queue = queues[kind];
    let entry = queue.length > 1 ? queue.shift() : queue[0];
    if (typeof entry === "function") entry = await entry(request);
    if (entry instanceof Error) throw entry;
    return kind === "gate" && entry.action ? { status: 200, json: entry } : entry;
  };
  return { requests, requestUrl, kinds: () => requests.map((request) => request.kind) };
}

function makePlugin(app, server) {
  const plugin = Object.create(LedgerToolsPlugin.prototype);
  plugin.app = app;
  plugin.agentChipsNow = () => NOW;
  plugin.agentCardActionsEnabled = () => false;
  plugin.agentGatewayConfig = () => ({ answers: true, url: URL_BASE });
  plugin.agentGatewayCredential = () => CREDENTIAL;
  for (const method of ["agentGatewayFetchDetail", "agentPlanLoad"]) {
    plugin[method] = (id, options = {}) => LedgerToolsPlugin.prototype[method].call(plugin, id, { requestUrl: server.requestUrl, ...options });
  }
  plugin.agentGatewaySubmitAnswer = (view, choice, feedback, options = {}) =>
    LedgerToolsPlugin.prototype.agentGatewaySubmitAnswer.call(plugin, view, choice, feedback, { requestUrl: server.requestUrl, ...options });
  return plugin;
}

const viewOf = (body = gateBody()) => h.agentGatewayViewFromResponse(200, body, { gateId: NOTIFICATION, paired: true });
const planOf = (text = planText(), body = gateBody()) => h.agentPlanParse(h.agentPlanSource(body, NOTIFICATION), text, JSON.parse);
const choiceOf = (view, id) => view.options.find((entry) => entry.selectedOptionIds.includes(id));

const tick = async (count = 12) => { for (let index = 0; index < count; index += 1) await new Promise((resolve) => setImmediate(resolve)); };

async function openCard(server, plugin = null) {
  const doc = makeDom();
  const app = {
    document: doc,
    metadataCache: { on: () => ({}), offref() {}, getFirstLinkpathDest: () => null, getFileCache: () => null },
    vault: new Proxy({}, { get: (_target, name) => () => { throw new Error(`the card must not call vault.${String(name)}`); } }),
    workspace: {},
  };
  const owner = plugin || makePlugin(app, server);
  const lineText = "- [/] #task Synthetic [[agents/2026/x|🤖 x]] ^x";
  const facts = h.agentCardFactsFromFrontmatter({
    parent: "[[work]]", agent: "x", run: "8d3f0c2a-6b1e-4f7a-9c55-2e7d1b0a4c19", task: "[[work#^x]]", project: "P", mode: "direct",
    origin: "dispatch", state: "needs_you", state_since: "2026-12-23T09:00:00-05:00", host: "athena", launched_at: "2026-12-23T08:00:00-05:00",
    reason: "plan approval", request: "8d3f0c2a-6b1e-4f7a-9c55-2e7d1b0a4c19", observed_at: "2026-12-23T09:59:00-05:00", gate_id: NOTIFICATION,
    model: "opus", ended_at: null, outcome: null, summary: null, verify: null, evidence: 0, bead: "x", progress: "", report_artifact: "", content: "agent-authored",
  });
  const modal = new h.AgentCardModal(app, {
    plugin: owner, model: h.agentCardModel(facts, { stem: "x", lineText, now: NOW }), file: { path: "agents/2026/x.md" },
    sourcePath: "work.md", stem: "x", lineText, cardActionsEnabled: false,
  });
  modal.modalEl = doc.createElement("div");
  modal.contentEl = modal.modalEl.appendChild(doc.createElement("div"));
  const scope = [];
  modal.scope = { register: (_mods, _key, work) => scope.push(work), unregister() {} };
  modal.open();
  await tick();
  const buttons = (action) => modal.cardEl.querySelectorAll(`button[${h.AGENT_GATEWAY_ACTION_ATTR}="gateway-${action}"]`);
  return {
    doc, modal, plugin: owner, buttons,
    // One key press as Obsidian sends it: its own keys first, then the element.
    press(key, details = {}) {
      const target = doc.activeElement || modal.cardEl;
      const event = { key, target, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() {}, ...details };
      if (key === "Escape") modal.onEscapeKey(event);
      else for (const work of scope) work(event);
      return event.defaultPrevented || key === "Escape" ? event : fire(target, "keydown", { key, ...details });
    },
    text: () => modal.cardEl.querySelector("section.bob-agent-gateway").textContent,
    click(action, label = "") {
      const target = buttons(action).find((button) => button.textContent.startsWith(label));
      assert.ok(target, `${action} ${label} in: ${this.text()}`);
      modal.agentGatewayOnClick({ target, preventDefault() {} });
      return tick();
    },
  };
}

// Every attribute and text node under `node`.
const everything = (node) => [JSON.stringify(node.attrs || {}), node.nodeType === 3 ? node.textContent : "", ...(node.childNodes || []).map(everything)].join("\n");

module.exports = {
  LedgerToolsPlugin, h, notices, platform, tick, NOTIFICATION, URL_BASE, BEARER, CREDENTIAL, DECISIONS, TALE_BRANCHES,
  planText, planFile, option, gateBody, bytesOf, fileReply, errorReply, gateway, makePlugin, viewOf, planOf, choiceOf, openCard, everything,
};
