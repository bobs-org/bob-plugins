// Agent Card gateway answers: GW vectors for the default-off inline gate
// section, device-local pairing, the requestUrl client, all five safety
// cases, double-tap lock, and the calm mobile fallback (epic 5,
// plugins-card-gateway). Pure-model tests plus modal wiring with injected
// transports; no network, no vault writes, no real credentials.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const test = require("node:test");
const noticeCalls = [];

const editorInfoField = { _agentField: "info" };
const editorLivePreviewField = { _agentField: "live" };

class StubWidgetType {}
class StubRangeSetBuilder {
  constructor() { this.adds = []; }
  add(from, to, value) { this.adds.push({ from, to, value }); }
  finish() { return { adds: this.adds.slice() }; }
}
const StubDecoration = {
  none: { none: true },
  widget: (spec) => ({ ...spec, widgetDecoration: true }),
  mark: (spec) => ({ ...spec, markDecoration: true }),
};
const StubStateEffect = {
  define() {
    const type = {};
    type.of = (value) => ({ value, is: (other) => other === type });
    return type;
  },
};
class FakePlugin {
  constructor(app) { this.app = app; }
}

const mockPlatform = { isDesktopApp: true, isMobile: false };

const originalLoad = Module._load;
Module._load = function loadAgentGatewayStubs(request, parent, isMain) {
  if (request === "obsidian") {
    return {
      MarkdownRenderChild: class {},
      Notice: class { constructor(message) { noticeCalls.push(String(message)); } },
      Plugin: FakePlugin,
      Platform: mockPlatform,
      normalizePath: (value) => value,
      parseYaml: () => ({}),
      editorInfoField,
      editorLivePreviewField,
    };
  }
  if (request === "@codemirror/state") {
    return { Prec: { highest: (value) => value }, StateEffect: StubStateEffect, RangeSetBuilder: StubRangeSetBuilder };
  }
  if (request === "@codemirror/view") {
    return {
      EditorView: { updateListener: { of: (listener) => ({ listener }) } },
      keymap: { of: (value) => value },
      ViewPlugin: { fromClass: (cls, options) => ({ cls, options }) },
      Decoration: StubDecoration,
      WidgetType: StubWidgetType,
    };
  }
  if (request === "@codemirror/language") {
    return { syntaxTree: () => ({ resolveInner: () => null }) };
  }
  return originalLoad.call(this, request, parent, isMain);
};

const LedgerToolsPlugin = require("../plugins/bob-ledger-tools/main.js");
Module._load = originalLoad;

const h = LedgerToolsPlugin.helpers;
const NOW = new Date("2026-12-14T19:20:00-05:00");
const LINE = "- [/] #task Fix images from Google Keep! [[agents/2026/sase-1yx.9|🤖 sase-1yx.9]] ^gkeep-images";

const DISPATCH = Object.freeze({
  parent: "[[work]]",
  agent: "sase-1yx.9",
  run: "8d3f0c2a-6b1e-4f7a-9c55-2e7d1b0a4c19",
  task: "[[work#^gkeep-images]]",
  project: "Bob CLI",
  mode: "direct",
  origin: "dispatch",
  state: "needs_you",
  state_since: "2026-12-14T19:05:00-05:00",
  model: "opus",
  host: "athena",
  launched_at: "2026-12-14T18:51:00-05:00",
  ended_at: null,
  outcome: null,
  summary: null,
  verify: null,
  evidence: 0,
  request: "8d3f0c2a-6b1e-4f7a-9c55-2e7d1b0a4c19",
  bead: "sase-1yx.9",
  reason: "plan approval",
  observed_at: "2026-12-14T19:19:00-05:00",
  progress: "",
  report_artifact: "",
  content: "agent-authored",
});

function cardFor(frontmatter, extra = {}) {
  return h.agentCardModel(h.agentCardFactsFromFrontmatter(frontmatter), { stem: "sase-1yx.9", lineText: LINE, now: NOW, ...extra });
}

function makeDom() {
  const doc = {};
  function classesOf(node) { return String(node._attrs.class || "").split(/\s+/).filter(Boolean); }
  function matches(node, selector) {
    if (!node || node.nodeType !== 1) return false;
    if (selector.indexOf(",") !== -1) return selector.split(",").some((part) => matches(node, part.trim()));
    if (selector.startsWith(".")) return classesOf(node).includes(selector.slice(1));
    const tagged = /^([a-z0-9]+)\.([\w-]+)$/.exec(selector);
    if (tagged) return node.tagName === tagged[1].toUpperCase() && classesOf(node).includes(tagged[2]);
    const attr = /^([a-z0-9]+)?\[([\w-]+)(?:="([^"]*)")?\]$/.exec(selector);
    if (attr) {
      if (attr[1] && node.tagName !== attr[1].toUpperCase()) return false;
      const value = node.getAttribute(attr[2]);
      return attr[3] === undefined ? value !== null : value === attr[3];
    }
    if (/^[a-z0-9]+$/.test(selector)) return node.tagName === selector.toUpperCase();
    throw new Error(`unsupported selector ${selector}`);
  }
  function textNode(value) {
    return {
      nodeType: 3,
      nodeValue: String(value),
      parentNode: null,
      get textContent() { return this.nodeValue; },
    };
  }
  function element(tag) {
    const node = {
      nodeType: 1,
      tagName: String(tag).toUpperCase(),
      ownerDocument: doc,
      parentNode: null,
      childNodes: [],
      _attrs: {},
      _listeners: {},
      setAttribute(name, value) { this._attrs[name] = String(value); },
      getAttribute(name) { return Object.prototype.hasOwnProperty.call(this._attrs, name) ? this._attrs[name] : null; },
      hasAttribute(name) { return Object.prototype.hasOwnProperty.call(this._attrs, name); },
      removeAttribute(name) { delete this._attrs[name]; },
      appendChild(child) {
        if (child.parentNode) child.parentNode.removeChild(child);
        this.childNodes.push(child);
        child.parentNode = this;
        return child;
      },
      insertBefore(child, before) {
        if (child.parentNode) child.parentNode.removeChild(child);
        const index = before ? this.childNodes.indexOf(before) : -1;
        if (index === -1) this.childNodes.push(child);
        else this.childNodes.splice(index, 0, child);
        child.parentNode = this;
        return child;
      },
      removeChild(child) {
        this.childNodes = this.childNodes.filter((entry) => entry !== child);
        child.parentNode = null;
        return child;
      },
      addEventListener(type, fn) { (this._listeners[type] ||= []).push(fn); },
      removeEventListener(type, fn) { this._listeners[type] = (this._listeners[type] || []).filter((entry) => entry !== fn); },
      dispatch(type, init = {}) {
        const event = {
          type,
          target: init.target || this,
          defaultPrevented: false,
          propagationStopped: false,
          preventDefault() { this.defaultPrevented = true; },
          stopPropagation() { this.propagationStopped = true; },
          ...init,
        };
        let current = event.target;
        while (current) {
          for (const fn of (current._listeners && current._listeners[type]) || []) fn(event);
          for (const fn of (current.listeners && current.listeners.get(type)) || []) fn(event);
          if (event.propagationStopped) break;
          current = current.parentNode;
        }
        return event;
      },
      focus() { doc.activeElement = this; },
      select() { doc.selectedElement = this; },
      closest(selector) {
        let current = this;
        while (current && current.nodeType === 1) {
          if (matches(current, selector)) return current;
          current = current.parentNode;
        }
        return null;
      },
      matches(selector) { return matches(this, selector); },
      get children() { return this.childNodes.filter((child) => child.nodeType === 1); },
      get firstChild() { return this.childNodes[0] || null; },
      get textContent() { return this.childNodes.map((child) => child.textContent).join(""); },
      set textContent(value) {
        for (const child of this.childNodes) child.parentNode = null;
        this.childNodes = [];
        if (value !== "") this.appendChild(textNode(value));
      },
      querySelectorAll(selector) {
        const found = [];
        const walk = (parent) => {
          for (const child of parent.childNodes) {
            if (matches(child, selector)) found.push(child);
            if (child.nodeType === 1) walk(child);
          }
        };
        walk(this);
        return found;
      },
      querySelector(selector) { return this.querySelectorAll(selector)[0] || null; },
    };
    return node;
  }
  doc.createElement = element;
  doc.createTextNode = textNode;
  return doc;
}

function fakeApp(doc) {
  const calls = [];
  const store = new Map();
  const app = {
    document: doc,
    calls,
    loadLocalStorage: (key) => { calls.push(["loadLocalStorage", key]); return store.has(key) ? store.get(key) : null; },
    saveLocalStorage: (key, value) => { calls.push(["saveLocalStorage", key]); store.set(key, value); },
    metadataCache: { on() { return {}; }, offref() {}, getFirstLinkpathDest: () => null, getFileCache: () => null },
    vault: { cachedRead: () => Promise.resolve("") },
    workspace: { openLinkText: () => Promise.resolve() },
  };
  for (const forbidden of ["modify", "process", "create", "append", "delete", "rename", "saveData"]) {
    app.vault[forbidden] = () => { throw new Error(`the gateway must not call vault.${forbidden}`); };
  }
  app.saveData = () => { throw new Error("the gateway must not call saveData"); };
  return app;
}

function gatewayPlugin(app, overrides = {}) {
  const plugin = Object.create(LedgerToolsPlugin.prototype);
  plugin.app = app;
  plugin.agentChipsNow = () => NOW;
  plugin.agentCardActionsEnabled = () => false;
  plugin.agentGatewayConfig = () => ({ answers: true, url: "https://athena.tail297af1.ts.net" });
  plugin.agentGatewayCredential = () => h.agentGatewayValidateCredential({
    version: 1,
    url: "https://athena.tail297af1.ts.net",
    deviceId: "dev-1",
    displayName: "Athena",
    token: "token-abc",
    mobileOptIn: false,
  });
  Object.assign(plugin, overrides);
  return plugin;
}

function openGateModal(app, plugin, frontmatter) {
  const doc = app.document;
  const model = cardFor(frontmatter);
  const modal = new h.AgentCardModal(app, {
    plugin,
    model,
    file: { path: "agents/2026/sase-1yx.9.md" },
    sourcePath: "work.md",
    stem: "sase-1yx.9",
    lineText: LINE,
    cardActionsEnabled: false,
  });
  modal.contentEl = doc.createElement("div");
  modal.contentEl.empty = function empty() { this.childNodes = []; };
  modal.modalEl = doc.createElement("div");
  modal.open();
  return modal;
}

async function openCapturedGatewayModal(body) {
  const app = fakeApp(makeDom());
  const posts = [];
  const plugin = gatewayPlugin(app, {
    agentGatewayFetchDetail: async () => ({ status: 200, body }),
  });
  const submit = plugin.agentGatewaySubmitAnswer.bind(plugin);
  plugin.agentGatewaySubmitAnswer = (view, option, feedback) => submit(view, option, feedback, {
    requestUrl: async (request) => {
      posts.push({ url: request.url, body: JSON.parse(request.body) });
      return { status: 200, json: { ok: true } };
    },
  });
  const modal = openGateModal(app, plugin, { ...DISPATCH, gate_id: body.notification.id });
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
  return { app, modal, posts };
}

function gatewayActionButtons(modal, action) {
  return modal.cardEl.querySelectorAll(`button[${h.AGENT_GATEWAY_ACTION_ATTR}="gateway-${action}"]`);
}

const READY_BODY = {
  schema_version: 6,
  notification: {
    id: "notif-abc123",
    timestamp: "2026-12-14T19:05:00Z",
    sender: "planner",
    priority: true,
    actionable: true,
    read: false,
    dismissed: false,
    silent: false,
    muted: false,
    notes_summary: "Approve plan?",
    file_count: 1,
    action_summary: { kind: "plan_approval", state: "available", label: "Plan approval" },
  },
  notes: ["Approve plan?"],
  attachments: [],
  action: {
    kind: "plan_approval",
    identity: {
      notification_id: "notif-abc123",
      prefix: "notif-ab",
      prefix_len: 8,
      resolution: "unique_prefix",
    },
    state: "available",
    response_dir: "/tmp/agent",
    plan_file: "/tmp/plan.md",
    gate_id: "req-plan-99",
    gate_version: "v6:reqhash1",
    branches: [
      {
        options: [
          { id: "approve", label: "Approve", feedback: "disabled", inputs: [], requires_tty: false },
          { id: "commit", label: "Commit plan file", feedback: "disabled", inputs: [], requires_tty: false },
        ],
        submit: { label: "Approve", icon: "✅" },
      },
      {
        options: [
          { id: "deny", label: "Deny", feedback: "optional", inputs: [], requires_tty: false },
        ],
        submit: null,
      },
    ],
  },
};

function makeDetailWire({
  notificationId = "notif-1",
  gateId = "req-gate-1",
  gateVersion = "v3:reqhash1",
  kind = "plan_approval",
  state = "available",
  dismissed = false,
  notesSummary = "Plan ready for review",
  notes = null,
  actionLabel = "Plan approval",
  branches = undefined,
  questions = undefined,
} = {}) {
  const action = {
    kind,
    identity: {
      notification_id: notificationId,
      prefix: String(notificationId).slice(0, 8),
      prefix_len: Math.min(8, String(notificationId).length),
      resolution: "unique_prefix",
    },
    state,
  };
  if (gateId !== undefined && gateId !== null) action.gate_id = gateId;
  if (gateVersion !== undefined && gateVersion !== null) action.gate_version = gateVersion;
  if (branches !== undefined) action.branches = branches;
  if (questions !== undefined) action.questions = questions;
  return {
    schema_version: 6,
    notification: {
      id: notificationId,
      timestamp: "2026-12-14T19:05:00Z",
      sender: "planner",
      priority: true,
      actionable: state === "available",
      read: false,
      dismissed,
      silent: false,
      muted: false,
      notes_summary: notesSummary,
      file_count: 0,
      action_summary: kind === "non_action" ? null : { kind, state, label: actionLabel },
    },
    notes: notes !== null ? notes : (notesSummary ? [notesSummary] : []),
    attachments: [],
    action,
  };
}

// --- Sparse gate_id ----------------------------------------------------------

test("GW-facts-1: sparse gate_id parses strictly and arms only dispatch needs_you", () => {
  assert.equal(h.agentGateIdString("notif-abc_123:X.Y-Z"), "notif-abc_123:X.Y-Z");
  for (const bad of ["", "  ", "has space", "has/slash", "https://x/y", "a".repeat(129), "gate;drop", null, 42]) {
    assert.equal(h.agentGateIdString(bad), "", `rejected: ${JSON.stringify(bad)}`);
  }
  const facts = h.agentCardFactsFromFrontmatter({ ...DISPATCH, gate_id: "notif-1" });
  assert.equal(facts.gateId, "notif-1");
  assert.equal(h.agentCardFactsFromFrontmatter({ ...DISPATCH, gate_id: "https://evil/x" }).gateId, "");
  assert.equal(h.agentCardFactsFromFrontmatter({ ...DISPATCH }).gateId, "", "missing gate_id is empty, never damage");
  assert.equal(cardFor({ ...DISPATCH, gate_id: "notif-1" }).gateReady, true);
  assert.equal(cardFor({ ...DISPATCH, gate_id: "notif-1" }).gateId, "notif-1");
  assert.equal(cardFor({ ...DISPATCH }).gateReady, false, "no gate without an ID");
  assert.equal(cardFor({ ...DISPATCH, gate_id: "notif-1", state: "review" }).gateReady, false, "only needs_you arms");
  assert.equal(cardFor({ ...DISPATCH, gate_id: "notif-1", origin: "bind" }).gateReady, false, "manual binds stay view-only");
});

// --- Config ------------------------------------------------------------------

test("GW-config-2: gateway answers default off with a validated URL", () => {
  const configFs = {
    statSync: () => ({ mtimeMs: 1, ctimeMs: 1, ino: 1, size: 6 }),
    readFileSync: () => "config",
  };
  const parse = (text) => JSON.parse(text);
  assert.equal(h.agentCardGatewayConfig({ fsModule: null }).answers, false);
  const off = h.agentCardGatewayConfig({ fsModule: configFs, parseYaml: () => ({}), configPath: "/tmp/off.yml" });
  assert.deepEqual([off.answers, off.url], [false, ""]);
  const on = h.agentCardGatewayConfig({
    fsModule: configFs,
    parseYaml: () => ({ agent_card: { gateway_answers: true, gateway_url: "https://athena.tail297af1.ts.net/" } }),
    configPath: "/tmp/on.yml",
  });
  assert.deepEqual([on.answers, on.url], [true, "https://athena.tail297af1.ts.net"]);
  const loop = h.agentCardGatewayConfig({
    fsModule: configFs,
    parseYaml: () => ({ agent_card: { gateway_answers: true, gateway_url: "http://127.0.0.1:7629/" } }),
    configPath: "/tmp/loop.yml",
  });
  assert.equal(loop.url, "http://127.0.0.1:7629");
  for (const bad of ["http://192.168.1.5:7629", "ftp://x", "not a url", ""]) {
    const got = h.agentCardGatewayConfig({
      fsModule: configFs,
      parseYaml: () => ({ agent_card: { gateway_answers: true, gateway_url: bad } }),
      configPath: "/tmp/bad.yml",
    });
    assert.equal(got.url, "", `rejected: ${bad}`);
  }
  assert.equal(h.agentGatewayNormalizeUrl("http://localhost:7629/"), "http://localhost:7629");
  assert.equal(h.agentGatewayIsMobile({ platform: { isMobile: true } }), true);
  assert.equal(h.agentGatewayIsMobile({ platform: {} }), false);

  // Default fsModule resolution (no fsModule injection) reads $XDG_CONFIG_HOME/bob/config.yml.
  const os = require("node:os");
  const cfgRoot = fs.mkdtempSync(path.join(os.tmpdir(), "gw-cfg-real-fs-"));
  try {
    fs.mkdirSync(path.join(cfgRoot, "bob"), { recursive: true });
    fs.writeFileSync(
      path.join(cfgRoot, "bob", "config.yml"),
      JSON.stringify({ agent_card: { gateway_answers: true, gateway_url: "http://127.0.0.1:7629/" } }),
    );
    h.resetSharedConfigSnapshotCache();
    const realFsCfg = h.agentCardGatewayConfig({
      env: { XDG_CONFIG_HOME: cfgRoot },
      parseYaml: JSON.parse,
    });
    assert.deepEqual([realFsCfg.answers, realFsCfg.url], [true, "http://127.0.0.1:7629"]);
  } finally {
    fs.rmSync(cfgRoot, { recursive: true, force: true });
  }
});

// --- Credentials ---------------------------------------------------------------

test("GW-cred-3: credentials validate strictly and live only in localStorage", () => {
  const good = { version: 1, url: "https://athena.tail297af1.ts.net", deviceId: "dev-1", displayName: "Athena", token: "tok", mobileOptIn: false };
  assert.deepEqual({ ...h.agentGatewayValidateCredential(good) }, good);
  assert.equal(h.agentGatewayValidateCredential({ ...good, version: 2 }), null);
  assert.equal(h.agentGatewayValidateCredential({ ...good, token: "" }), null);
  assert.equal(h.agentGatewayValidateCredential({ ...good, url: "http://lan:7629" }), null);
  assert.equal(h.agentGatewayValidateCredential(null), null);

  const doc = makeDom();
  const app = fakeApp(doc);
  const adapter = h.agentGatewayStorageAdapter(app);
  assert.equal(adapter.load(h.AGENT_GATEWAY_STORAGE_KEY), null);
  adapter.save(h.AGENT_GATEWAY_STORAGE_KEY, { version: 2, gateways: [good, { ...good, token: "" }, { ...good, url: "http://lan:7629" }], defaultKey: good.url });
  const store = h.agentGatewayLoadStore(adapter);
  assert.deepEqual([...store.gateways.values()].map((entry) => ({ ...entry })), [good], "invalid rows drop out one by one");
  assert.equal(store.defaultKey, good.url);
  adapter.clear(h.AGENT_GATEWAY_STORAGE_KEY);
  assert.equal(h.agentGatewayLoadStore(adapter).gateways.size, 0);
  for (const junk of [null, 7, "x", [], { version: 1, gateways: [good] }, { version: 2, gateways: "x" }]) {
    assert.equal(h.agentGatewayStoreFrom(junk).gateways.size, 0);
  }
  const kinds = app.calls.map((call) => call[0]);
  assert.ok(kinds.includes("loadLocalStorage") && kinds.includes("saveLocalStorage"));
  assert.equal(kinds.includes("saveData"), false, "never this.saveData");
  assert.ok(!kinds.some((kind) => kind.startsWith("vault.")), "never a vault write");

  assert.equal(h.agentGatewayRedact("Bearer tok-xyz-123 failed", ["tok-xyz-123"]), "Bearer ‹redacted› failed");
  assert.equal(h.agentGatewayRedact("ok", ["tok"]), "ok", "short secrets are left alone");
  assert.ok(!h.agentGatewayRedact("pair code abcdef", ["abcdef"]).includes("abcdef"));
});

// --- Classifier ------------------------------------------------------------------

test("GW-view-4: every safety case classifies before any button enables", () => {
  const paired = { gateId: "notif-1", paired: true };
  assert.equal(h.agentGatewayViewFromResponse(0, null, paired).state, "disconnected");
  assert.equal(h.agentGatewayViewFromResponse(200, null, paired).state, "disconnected", "bad JSON is disconnected");
  assert.equal(h.agentGatewayViewFromResponse(500, {}, paired).state, "problem", "a reply is never an outage");
  assert.equal(h.agentGatewayViewFromResponse(200, {}, { gateId: "notif-1", paired: false }).state, "unpaired");
  assert.equal(h.agentGatewayViewFromResponse(401, {}, paired).state, "unauthorized");
  assert.equal(h.agentGatewayViewFromResponse(403, {}, paired).state, "unauthorized");
  assert.equal(h.agentGatewayViewFromResponse(404, {}, paired).state, "stale");
  assert.equal(h.agentGatewayViewFromResponse(410, {}, paired).state, "stale");
  assert.equal(h.agentGatewayViewFromResponse(409, { code: "conflict_already_handled" }, paired).state, "already_answered");
  assert.equal(h.agentGatewayViewFromResponse(409, { code: "invalid_request" }, paired).state, "stale");
  assert.equal(
    h.agentGatewayViewFromResponse(200, makeDetailWire({ state: "already_handled" }), paired).state,
    "already_answered",
  );
  assert.equal(
    h.agentGatewayViewFromResponse(200, makeDetailWire({ state: "available", dismissed: true }), paired).state,
    "already_answered",
  );
  assert.equal(h.agentGatewayViewFromResponse(200, makeDetailWire({ state: "stale" }), paired).state, "stale");
  assert.equal(h.agentGatewayViewFromResponse(200, makeDetailWire({ state: "missing_request" }), paired).state, "stale");
  assert.equal(h.agentGatewayViewFromResponse(200, makeDetailWire({ state: "missing_target" }), paired).state, "stale");
  assert.equal(
    h.agentGatewayViewFromResponse(200, makeDetailWire({ notificationId: "notif-1" }), { gateId: "other", paired: true }).state,
    "stale",
    "notification identity must match",
  );
  assert.equal(
    h.agentGatewayViewFromResponse(200, makeDetailWire({ gateId: null, gateVersion: null }), paired).state,
    "stale",
    "missing gate_id/gate_version is stale",
  );

  // Snake-case gate kinds normalize to kind="gate", distinct notification_id vs gate_id passes.
  for (const kind of ["plan_approval", "epic_approval", "hitl", "launch_approval", "custom_gate"]) {
    const view = h.agentGatewayViewFromResponse(200, makeDetailWire({
      notificationId: "notif-1",
      gateId: "req-42",
      gateVersion: "v3:h1",
      kind,
      branches: [{ options: [{ id: "ok", label: "Proceed", feedback: "disabled", inputs: [], requires_tty: false }], submit: null }],
    }), paired);
    assert.equal(view.state, "ready", `${kind} should be ready`);
    assert.equal(view.kind, "gate");
    assert.equal(view.notificationId, "notif-1");
    assert.equal(view.gateId, "req-42");
    assert.equal(view.gateVersion, "v3:h1");
  }

  // Non-gate kinds and legacy flat kinds fail closed to fallback.
  for (const kind of ["non_action", "unsupported", "sudo_request", "gate", "question"]) {
    const wire = makeDetailWire({
      notificationId: "notif-1",
      kind,
      state: kind === "non_action" || kind === "unsupported" ? "unsupported" : "available",
      branches: [{ options: [{ id: "ok", label: "Ok", feedback: "disabled" }], submit: null }],
    });
    assert.equal(h.agentGatewayViewFromResponse(200, wire, paired).state, "fallback", `${kind} falls back`);
  }

  // Multi-option branch, mixed feedback, requires_tty, and structured inputs.
  const ready = h.agentGatewayViewFromResponse(200, READY_BODY, { gateId: "notif-abc123", paired: true });
  assert.equal(ready.state, "ready");
  assert.equal(ready.notificationId, "notif-abc123");
  assert.equal(ready.gateId, "req-plan-99");
  assert.equal(ready.gateVersion, "v6:reqhash1");
  assert.deepEqual(ready.options.map((option) => [option.id, option.label, option.kind, [...option.selectedOptionIds]]), [
    ["approve+commit", "Approve", "gate", ["approve", "commit"]],
    ["deny", "Deny", "gate", ["deny"]],
  ]);

  const mixedFeedback = h.agentGatewayViewFromResponse(200, makeDetailWire({
    branches: [{
      options: [
        { id: "a", label: "A", feedback: "optional", inputs: [], requires_tty: false },
        { id: "b", label: "B", feedback: "required", inputs: [], requires_tty: false },
      ],
      submit: { label: "Submit AB" },
    }],
  }), paired);
  assert.equal(mixedFeedback.state, "ready");
  assert.equal(mixedFeedback.options[0].feedbackMode, "required");
  assert.equal(mixedFeedback.options[0].label, "Submit AB");

  const tty = makeDetailWire({
    kind: "custom_gate",
    branches: [{ options: [{ id: "sudo", label: "Sudo", requires_tty: true, inputs: [] }], submit: null }],
  });
  const ttyView = h.agentGatewayViewFromResponse(200, tty, paired);
  assert.equal(ttyView.state, "fallback");
  assert.equal(ttyView.reason, "requires_tty");
  assert.equal(ttyView.options.length, 0, "requires_tty never enables a button");

  const structured = makeDetailWire({
    kind: "custom_gate",
    branches: [{ options: [{ id: "x", label: "X", requires_tty: false, inputs: [{ id: "y", label: "Y", type: "line" }] }], submit: null }],
  });
  const structuredView = h.agentGatewayViewFromResponse(200, structured, paired);
  assert.equal(structuredView.state, "fallback");
  assert.equal(structuredView.reason, "structured_inputs");

  // Multi-option branch with requires_tty in second option fails closed.
  const mixedTty = makeDetailWire({
    kind: "custom_gate",
    branches: [{
      options: [
        { id: "ok", label: "Ok", requires_tty: false, inputs: [] },
        { id: "term", label: "Term", requires_tty: true, inputs: [] },
      ],
      submit: { label: "Run" },
    }],
  });
  assert.equal(h.agentGatewayViewFromResponse(200, mixedTty, paired).state, "fallback");

  // gh_* project keys never leak into headline/detail.
  const noLeak = h.agentGatewayViewFromResponse(200, makeDetailWire({
    notesSummary: "Plan ready for gh_bobs-org__bob-cli",
    notes: ["Review gh_sase-org__sase diff"],
    branches: [{ options: [{ id: "approve", label: "Approve", requires_tty: false, inputs: [] }], submit: null }],
  }), paired);
  assert.equal(noLeak.state, "ready");
  assert.ok(!/gh_/i.test(noLeak.headline) && !/gh_/i.test(noLeak.detail), "no gh_* keys rendered");

  // UserQuestion: multi-question and multi_select fail closed; single-select with id:null and explicit id work.
  const multiQ = makeDetailWire({
    kind: "user_question",
    questions: [
      { index: 0, header: "Q1", question: "First?", multi_select: false, options: [{ id: "a", label: "A" }] },
      { index: 1, header: "Q2", question: "Second?", multi_select: false, options: [{ id: "b", label: "B" }] },
    ],
  });
  assert.equal(h.agentGatewayViewFromResponse(200, multiQ, paired).state, "fallback", "multi-question fails closed");

  const multiSelect = makeDetailWire({
    kind: "user_question",
    questions: [
      { index: 0, header: "Pick many", question: "Which?", multi_select: true, options: [{ id: "a", label: "A" }] },
    ],
  });
  assert.equal(h.agentGatewayViewFromResponse(200, multiSelect, paired).state, "fallback", "multi_select fails closed");

  const questionExplicit = h.agentGatewayViewFromResponse(200, makeDetailWire({
    notificationId: "q-9",
    gateId: "req-q-9",
    gateVersion: "v3:qhash1",
    kind: "user_question",
    actionLabel: "Question",
    questions: [{
      index: 0,
      header: "Pick one",
      question: "Which target?",
      multi_select: false,
      options: [
        { id: "opt-a", label: "Alpha", description: "First" },
        { id: null, label: "Beta", description: null },
      ],
    }],
  }), { gateId: "q-9", paired: true });
  assert.equal(questionExplicit.state, "ready");
  assert.equal(questionExplicit.kind, "question");
  assert.equal(questionExplicit.notificationId, "q-9");
  assert.equal(questionExplicit.gateId, "req-q-9");
  assert.equal(questionExplicit.gateVersion, "v3:qhash1");
  assert.equal(questionExplicit.headline, "Pick one");
  assert.equal(questionExplicit.detail, "Which target?");
  assert.deepEqual(
    questionExplicit.options.map((opt) => [opt.id, opt.optionId, opt.optionLabel, opt.optionIndex, opt.questionIndex, opt.kind]),
    [
      ["opt-a", "opt-a", "Alpha", 0, 0, "question"],
      ["Beta", null, "Beta", 1, 0, "question"],
    ],
  );

  const fallback = h.agentGatewayMobileFallback({ reason: "plan approval", gateId: "notif-abc123" });
  assert.deepEqual([fallback.state, fallback.direction], ["fallback", "Answer in Telegram or SASE on desktop"]);
  assert.equal(fallback.mobile, true);
});

// --- Request builders --------------------------------------------------------------

test("GW-body-5: action bodies pin gate identity and match sase_gateway snake_case wire contracts", () => {
  const detail = { notificationId: "notif-1", gateId: "req-1", gateVersion: "v6:h", idempotencyKey: "card-k1" };
  const gate = h.agentGatewayGateActionBody(
    detail,
    { id: "approve+commit", selectedOptionIds: ["approve", "commit"], label: "Approve", feedbackMode: "none" },
    "",
  );
  assert.deepEqual({ ...gate, selected_option_ids: [...gate.selected_option_ids] }, {
    schema_version: h.AGENT_GATEWAY_SCHEMA_VERSION,
    selected_option_ids: ["approve", "commit"],
    feedback: null,
    expected_gate_id: "req-1",
    expected_version: "v6:h",
    idempotency_key: "card-k1",
  });
  assert.equal(h.agentGatewayGateActionBody(detail, { id: "x", label: "X", feedbackMode: "required" }, "  "), null, "required feedback is enforced");
  assert.equal(h.agentGatewayGateActionBody(detail, { id: "x", label: "X", feedbackMode: "optional" }, "y".repeat(2001)), null, "feedback caps at 2000");

  const questionWithId = h.agentGatewayQuestionActionBody(
    detail,
    { questionIndex: 0, optionId: "opt-a", optionLabel: "Alpha", optionIndex: 0 },
    "why",
  );
  assert.deepEqual({ ...questionWithId }, {
    schema_version: h.AGENT_GATEWAY_SCHEMA_VERSION,
    question_index: 0,
    selected_option_id: "opt-a",
    selected_option_label: "Alpha",
    selected_option_index: 0,
    global_note: "why",
    expected_gate_id: "req-1",
    expected_version: "v6:h",
    idempotency_key: "card-k1",
  });

  const questionNullId = h.agentGatewayQuestionActionBody(
    detail,
    { questionIndex: 0, optionId: null, optionLabel: "Beta", optionIndex: 1 },
    "",
  );
  assert.equal(Object.prototype.hasOwnProperty.call(questionNullId, "selected_option_id"), false);
  assert.equal(questionNullId.selected_option_label, "Beta");
  assert.equal(questionNullId.selected_option_index, 1);
  assert.equal(questionNullId.global_note, null);

  assert.equal(h.agentGatewayQuestionActionBody({ gateId: "", gateVersion: "v" }, { questionIndex: 0, optionId: "a" }, ""), null);
  const keyA = h.agentGatewayNewIdempotencyKey(() => "card-fixed-1");
  assert.equal(keyA, "card-fixed-1");
  const keyB = h.agentGatewayNewIdempotencyKey();
  assert.match(keyB, /^card-[A-Za-z0-9.]+-[0-9a-f]{32}$/);
  assert.equal(h.agentGatewayDetailPath("notif-1"), "/api/v1/notifications/notif-1");
  assert.equal(h.agentGatewayDetailPath("https://evil"), null, "fail closed on unsafe IDs");

  const readyGate = { state: "ready", kind: "gate", notificationId: "notif-1", gateId: "req-1" };
  assert.equal(h.agentGatewayAnswerPath(readyGate, { id: "approve" }), "/api/v1/actions/gate/notif-1");
  const readyQuestion = { state: "ready", kind: "question", notificationId: "notif-q1", gateId: "req-q1" };
  assert.equal(h.agentGatewayAnswerPath(readyQuestion, { questionIndex: 0 }), "/api/v1/actions/question/notif-q1/answer");
  assert.equal(h.agentGatewayAnswerPath({ state: "loading" }, { id: "x" }), null);
});

// --- Pairing ------------------------------------------------------------------

test("GW-pair-6: pairing sends PairFinishRequestWire with throw:false, parses PairFinishResponseWire, and stores device-locally", async () => {
  noticeCalls.length = 0;
  const doc = makeDom();
  const app = fakeApp(doc);
  const plugin = Object.create(LedgerToolsPlugin.prototype);
  plugin.app = app;
  const seen = [];
  const transport = async (request) => {
    seen.push(request);
    assert.equal(request.throw, false, "requestUrl receives throw:false");
    assert.equal(request.headers.Authorization, undefined, "pairing sends no bearer token");
    assert.deepEqual(JSON.parse(request.body), {
      schema_version: 1,
      pairing_id: "pair-1",
      code: "code-2",
      device: {
        display_name: "Obsidian (bob-ledger-tools)",
        platform: "desktop",
        app_version: null,
      },
    });
    return {
      status: 200,
      json: {
        schema_version: 1,
        device: {
          schema_version: 1,
          device_id: "dev-9",
          display_name: "Obsidian (bob-ledger-tools)",
          platform: "desktop",
          app_version: null,
          paired_at: "2026-12-19T00:00:00Z",
          last_seen_at: null,
          revoked_at: null,
        },
        token_type: "bearer",
        token: "live-token-abcdef",
      },
    };
  };
  const ok = await plugin.agentGatewayPairFinish(
    { url: "https://athena.tail297af1.ts.net/", pairingId: "pair-1", code: "code-2" },
    { requestUrl: transport },
  );
  assert.equal(ok, true);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].url, "https://athena.tail297af1.ts.net/api/v1/session/pair/finish");
  const [stored] = app.loadLocalStorage(h.AGENT_GATEWAY_STORAGE_KEY).gateways;
  assert.equal(stored.token, "live-token-abcdef");
  assert.equal(stored.deviceId, "dev-9");
  assert.equal(stored.displayName, "Obsidian (bob-ledger-tools)");
  for (const notice of noticeCalls) assert.ok(!notice.includes("live-token-abcdef") && !notice.includes("code-2"), `redacted: ${notice}`);
  const vaultKinds = app.calls.map((call) => call[0]).filter((kind) => kind === "saveData" || kind.startsWith("vault."));
  assert.deepEqual(vaultKinds, [], "pairing never touches vault or saveData");

  // Mobile platform flag propagates into PairFinishRequestWire.
  mockPlatform.isMobile = true;
  try {
    const mobileSeen = [];
    const mobileTransport = async (request) => {
      mobileSeen.push(JSON.parse(request.body));
      return { status: 200, json: { token: "live-token-mobile", device: { device_id: "dev-m", display_name: "Obsidian" } } };
    };
    assert.equal(
      await plugin.agentGatewayPairFinish(
        { url: "https://athena.tail297af1.ts.net", pairingId: "pair-m", code: "code-m" },
        { requestUrl: mobileTransport },
      ),
      true,
    );
    assert.equal(mobileSeen[0].device.platform, "mobile");
  } finally {
    mockPlatform.isMobile = false;
  }

  const badTransport = async () => ({ status: 400, json: { code: "pairing_rejected" } });
  assert.equal(await plugin.agentGatewayPairFinish({ url: "https://athena.tail297af1.ts.net", pairingId: "p", code: "c" }, { requestUrl: badTransport }), false);
  assert.equal(await plugin.agentGatewayPairFinish({ url: "https://athena.tail297af1.ts.net", pairingId: "p", code: "" }, { requestUrl: badTransport }), false, "empty code never sends");

  // Every answer from the gateway that stores nothing says how to get a new
  // pair, and where. Without a known machine it says so in general terms.
  const machines = configFor({ writer: "athena", machines: MACHINE_ROWS });
  const nowhere = Object.assign(Object.create(LedgerToolsPlugin.prototype), { app, agentGatewayConfig: () => ({ answers: true, url: "" }) });
  const named = Object.assign(Object.create(LedgerToolsPlugin.prototype), { app, agentGatewayConfig: () => machines });
  const before = JSON.stringify(app.loadLocalStorage(h.AGENT_GATEWAY_STORAGE_KEY));
  for (const [response, reason] of [
    [{ status: 400, json: { code: "pairing_expired" } }, "Pairing code expired."],
    [{ status: 400, json: { code: "pairing_rejected" } }, "Pairing refused."],
    [{ status: 401, json: {} }, "Pairing refused."],
    [{ status: 403, json: {} }, "Pairing refused."],
    [{ status: 500, json: {} }, "Pairing failed."],
    [{ status: 200, json: { device: { device_id: "dev-9" } } }, "Pairing failed."],
    [{ status: 200, json: { token: "live-token-long", device: { device_id: "d".repeat(200) } } }, "Pairing failed."],
  ]) {
    for (const [owner, url, host] of [
      [named, APOLLO_URL, "apollo"],
      [named, ATHENA_URL, "athena"],
      [nowhere, ATHENA_URL, "the gateway's machine"],
    ]) {
      noticeCalls.length = 0;
      assert.equal(await owner.agentGatewayPairFinish({ url, pairingId: PAIR_ID, code: "012345" }, { requestUrl: async () => response }), false);
      assert.deepEqual(noticeCalls, [`${reason} Run “sase mobile gateway pair” again on ${host} and paste the new output.`]);
    }
  }
  assert.equal(JSON.stringify(app.loadLocalStorage(h.AGENT_GATEWAY_STORAGE_KEY)), before, "a refusal leaves stored pairings alone");

  // Redacts secret if transport throws with pairing code in error message.
  const leakyTransport = async () => { throw new Error("failed for code-secret-999"); };
  assert.equal(
    await plugin.agentGatewayPairFinish(
      { url: "https://athena.tail297af1.ts.net", pairingId: "p", code: "code-secret-999" },
      { requestUrl: leakyTransport },
    ),
    false,
  );
  for (const notice of noticeCalls) assert.ok(!notice.includes("code-secret-999"), "pairing code never leaks in notices");

  plugin.agentGatewayClearPairing();
  assert.equal(app.loadLocalStorage(h.AGENT_GATEWAY_STORAGE_KEY), null);
  assert.ok(noticeCalls.some((notice) => /cleared|cannot|paired/i.test(notice)));
});

// --- Submit ------------------------------------------------------------------

test("GW-submit-7: submit uses notificationId route prefix, expected_gate_id body, and throw:false", async () => {
  const doc = makeDom();
  const view = {
    state: "ready",
    kind: "gate",
    notificationId: "notif-1",
    gateId: "req-1",
    gateVersion: "v6:h",
    options: [{ id: "approve+commit", selectedOptionIds: ["approve", "commit"], label: "Approve", feedbackMode: "none", kind: "gate" }],
  };
  const posts = [];
  const app = fakeApp(doc);
  const okTransport = async (request) => {
    posts.push(request);
    assert.equal(request.throw, false, "POST passes throw:false");
    assert.match(request.url, /\/api\/v1\/actions\/gate\/notif-1$/);
    const body = JSON.parse(request.body);
    assert.deepEqual(body.selected_option_ids, ["approve", "commit"]);
    assert.equal(body.feedback, null);
    assert.equal(body.schema_version, h.AGENT_GATEWAY_SCHEMA_VERSION);
    assert.equal(body.expected_gate_id, "req-1");
    assert.equal(body.expected_version, "v6:h");
    assert.match(body.idempotency_key, /^card-/);
    return { status: 200, json: { ok: true } };
  };
  const pluginOk = gatewayPlugin(app);
  const result = await pluginOk.agentGatewaySubmitAnswer(view, view.options[0], "", { requestUrl: okTransport });
  assert.equal(result.ok, true);
  assert.equal(result.view.state, "answered");
  assert.equal(posts.length, 1);
  assert.equal(posts[0].headers.Authorization, "Bearer token-abc");

  // UserQuestion submit: notificationId URL + QuestionActionBody with id:null.
  const qView = {
    state: "ready",
    kind: "question",
    notificationId: "notif-q1",
    gateId: "req-q1",
    gateVersion: "v3:qh",
    options: [{ id: "Beta", optionId: null, optionLabel: "Beta", optionIndex: 1, label: "Beta", feedbackMode: "none", kind: "question", questionIndex: 0 }],
  };
  const qPosts = [];
  const qTransport = async (request) => {
    qPosts.push(request);
    assert.equal(request.throw, false);
    assert.match(request.url, /\/api\/v1\/actions\/question\/notif-q1\/answer$/);
    const body = JSON.parse(request.body);
    assert.equal(body.question_index, 0);
    assert.equal(Object.prototype.hasOwnProperty.call(body, "selected_option_id"), false);
    assert.equal(body.selected_option_label, "Beta");
    assert.equal(body.selected_option_index, 1);
    assert.equal(body.global_note, "note text");
    assert.equal(body.expected_gate_id, "req-q1");
    assert.equal(body.expected_version, "v3:qh");
    return { status: 200, json: { schema_version: 6, state: "available" } };
  };
  const qRes = await pluginOk.agentGatewaySubmitAnswer(qView, qView.options[0], "note text", { requestUrl: qTransport });
  assert.equal(qRes.ok, true);
  assert.equal(qPosts.length, 1);

  const conflict = async () => ({ status: 409, json: { code: "conflict_already_handled" } });
  const handled = await pluginOk.agentGatewaySubmitAnswer(view, view.options[0], "", { requestUrl: conflict });
  assert.equal(handled.ok, false);
  assert.equal(handled.view.state, "already_answered");

  const failing = async () => { throw new Error("down token-abc"); };
  const down = await pluginOk.agentGatewaySubmitAnswer(view, view.options[0], "", { requestUrl: failing });
  assert.equal(down.ok, false);
  assert.equal(down.view.state, "disconnected");
  assert.ok(!JSON.stringify(down).includes("token-abc"), "token never leaks in error view");
});

// --- Modal -------------------------------------------------------------------

test("GW-modal-8: inert by default, live when enabled, locked on double-tap", async () => {
  // Inert default: no gate section at all, exactly as before.
  const doc = makeDom();
  const inertApp = fakeApp(doc);
  const inert = gatewayPlugin(inertApp, { agentGatewayConfig: () => ({ answers: false, url: "" }) });
  const inertModal = openGateModal(inertApp, inert, { ...DISPATCH, gate_id: "notif-1" });
  assert.equal(inertModal.cardEl.querySelector("section.bob-agent-gateway"), null);
  inertModal.close();

  // Enabled + paired: loading first, no buttons until verified.
  const app = fakeApp(makeDom());
  let fetchCalls = 0;
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const plugin = gatewayPlugin(app, {
    agentGatewayFetchDetail: async () => { fetchCalls += 1; await gate; return { status: 200, body: READY_BODY }; },
  });
  const modal = openGateModal(app, plugin, { ...DISPATCH, gate_id: READY_BODY.notification.id });
  assert.equal(fetchCalls, 1, "one single-flight GET");
  const loading = modal.cardEl.querySelector("section.bob-agent-gateway");
  assert.ok(loading, "the gate section mounts");
  assert.equal(loading.querySelectorAll(`button[${h.AGENT_GATEWAY_ACTION_ATTR}="gateway-option"]`).length, 0, "no buttons while loading");
  release();
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
  const options = modal.cardEl.querySelectorAll(`button[${h.AGENT_GATEWAY_ACTION_ATTR}="gateway-option"]`);
  assert.equal(options.length, 2, "original options only after verification");
  assert.match(modal.cardEl.querySelector("section.bob-agent-gateway").textContent, /notif-abc123/);

  // Double-tap: the first tap locks every button; the second is ignored.
  let submits = 0;
  let releaseSubmit;
  const submitGate = new Promise((resolve) => { releaseSubmit = resolve; });
  noticeCalls.length = 0;
  plugin.agentGatewaySubmitAnswer = async () => { submits += 1; await submitGate; return { ok: true, view: { state: "answered", headline: "Answered", detail: "Its task updates in a few minutes.", options: [], retry: false } }; };
  const first = modal.agentGatewayAnswer(options[0], "gateway-option");
  const second = modal.agentGatewayAnswer(options[0], "gateway-option");
  assert.equal(await second, false, "the second tap while in flight is ignored");
  releaseSubmit();
  assert.equal(await first, true);
  assert.equal(submits, 1, "the bridge runs once");
  assert.equal(modal.closed, true, "a confirmed answer closes the card");
  assert.equal(modal.cardEl, null, "the modal and reader are gone");
  assert.equal(noticeCalls.length, 1, "one notice on confirmation");
  assert.match(noticeCalls[0], /Its task updates in a few minutes\./);

  // A late response after close paints nothing.
  const lateApp = fakeApp(makeDom());
  let lateRelease;
  const lateGate = new Promise((resolve) => { lateRelease = resolve; });
  const latePlugin = gatewayPlugin(lateApp, {
    agentGatewayFetchDetail: async () => { await lateGate; return { status: 200, body: READY_BODY }; },
  });
  const late = openGateModal(lateApp, latePlugin, { ...DISPATCH, gate_id: READY_BODY.notification.id });
  late.close();
  lateRelease();
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(late.cardEl, null, "closed cards stay closed");
});

test("GW-modal-8a: question button identity preserves the exact selected wire option", async () => {
  const cases = [
    {
      name: "explicit ID collides with another option label",
      options: [{ id: "green", label: "Blue" }, { id: null, label: "green" }],
      expectedLabel: "green",
      expectedOptionId: undefined,
    },
    {
      name: "labels share a 128-character prefix",
      options: [{ id: null, label: "x".repeat(128) + "Blue" }, { id: null, label: "x".repeat(128) + "Green" }],
      expectedLabel: "x".repeat(128) + "Green",
      expectedOptionId: undefined,
    },
  ];
  for (const sample of cases) {
    const body = makeDetailWire({
      notificationId: "notif-question-identity",
      gateId: "req-question-identity",
      gateVersion: "v3:question-identity-hash",
      kind: "user_question",
      questions: [{ index: 2, header: "Pick a color", question: "Which one?", multi_select: false, options: sample.options }],
    });
    const { modal, posts } = await openCapturedGatewayModal(body);
    const buttons = gatewayActionButtons(modal, "option");
    assert.equal(buttons.length, 2, sample.name);
    assert.equal(buttons[1].textContent, sample.expectedLabel, sample.name);
    assert.equal(buttons[1].getAttribute("data-bob-gateway-option"), "1", "DOM selector is a per-render index");
    const attrs = [buttons[0]._attrs, buttons[1]._attrs];
    assert.ok(attrs.every((values) => !JSON.stringify(values).includes("green")));
    assert.equal(await modal.agentGatewayAnswer(buttons[1], "gateway-option"), true, sample.name);
    assert.equal(posts.length, 1, sample.name);
    const sent = posts[0].body;
    assert.equal(posts[0].url, "https://athena.tail297af1.ts.net/api/v1/actions/question/notif-question-identity/answer");
    assert.equal(sent.schema_version, h.AGENT_GATEWAY_SCHEMA_VERSION);
    assert.equal(sent.question_index, 2);
    assert.equal(sent.selected_option_index, 1);
    assert.equal(sent.selected_option_label, sample.expectedLabel);
    assert.equal(sent.expected_gate_id, "req-question-identity");
    assert.equal(sent.expected_version, "v3:question-identity-hash");
    assert.equal(sent.global_note, null);
    assert.equal(Object.prototype.hasOwnProperty.call(sent, "selected_option_id"), false);
    assert.match(sent.idempotency_key, /^card-/);
    modal.close();
  }
});

test("GW-modal-8b: feedback stays with its live branch through cancel, switch, and confirmation", async () => {
  const body = makeDetailWire({
    notificationId: "notif-feedback-identity",
    gateId: "req-feedback-identity",
    gateVersion: "v6:feedback-identity-hash",
    kind: "custom_gate",
    branches: [
      { options: [{ id: "reject", label: "Reject", feedback: "required" }] },
      { options: [{ id: "keep", label: "Keep", feedback: "optional" }] },
    ],
  });

  // Cancel a required-feedback branch, then choose another branch.
  const cancelled = await openCapturedGatewayModal(body);
  assert.equal(await cancelled.modal.agentGatewayAnswer(gatewayActionButtons(cancelled.modal, "option")[0], "gateway-option"), true);
  const canceledArea = cancelled.modal.gateFeedbackEl;
  canceledArea.value = "discarded after cancel";
  const oldConfirm = gatewayActionButtons(cancelled.modal, "confirm")[0];
  assert.equal(cancelled.modal.agentGatewayOnClick({ target: gatewayActionButtons(cancelled.modal, "cancel")[0] }), true);
  assert.equal(canceledArea.value, "", "cancel erases the old textarea draft");
  assert.equal(cancelled.modal.gateFeedbackEl, null);
  assert.equal(await cancelled.modal.agentGatewayAnswer(oldConfirm, "gateway-confirm"), false, "stale confirmation has no pending selection");
  assert.equal(await cancelled.modal.agentGatewayAnswer(gatewayActionButtons(cancelled.modal, "option")[1], "gateway-option"), true);
  assert.equal(cancelled.posts.length, 1);
  assert.deepEqual(cancelled.posts[0].body.selected_option_ids, ["keep"]);
  assert.equal(cancelled.posts[0].body.feedback, null);
  cancelled.modal.close();

  // Switching directly from required to optional feedback also clears the draft.
  const switched = await openCapturedGatewayModal(body);
  await switched.modal.agentGatewayAnswer(gatewayActionButtons(switched.modal, "option")[0], "gateway-option");
  const switchedArea = switched.modal.gateFeedbackEl;
  switchedArea.value = "discarded on branch change";
  assert.equal(await switched.modal.agentGatewayAnswer(gatewayActionButtons(switched.modal, "option")[1], "gateway-option"), true);
  assert.equal(switchedArea.value, "", "branch change erases the previous textarea draft");
  assert.equal(switched.posts.length, 1);
  assert.deepEqual(switched.posts[0].body.selected_option_ids, ["keep"]);
  assert.equal(switched.posts[0].body.feedback, null);
  assert.equal(JSON.stringify(switched.posts[0].body).includes("discarded on branch change"), false);
  switched.modal.close();

  // Confirming the required branch sends only its live feedback, once.
  const confirmed = await openCapturedGatewayModal(body);
  await confirmed.modal.agentGatewayAnswer(gatewayActionButtons(confirmed.modal, "option")[0], "gateway-option");
  const requiredArea = confirmed.modal.gateFeedbackEl;
  requiredArea.value = "exact required explanation";
  const confirmButton = gatewayActionButtons(confirmed.modal, "confirm")[0];
  assert.equal(await confirmed.modal.agentGatewayAnswer(confirmButton, "gateway-confirm"), true);
  assert.equal(await confirmed.modal.agentGatewayAnswer(confirmButton, "gateway-confirm"), false, "stale confirm cannot submit twice");
  assert.equal(confirmed.posts.length, 1);
  assert.deepEqual(confirmed.posts[0].body.selected_option_ids, ["reject"]);
  assert.equal(confirmed.posts[0].body.feedback, "exact required explanation");
  confirmed.modal.close();

  const refreshed = await openCapturedGatewayModal(body);
  await refreshed.modal.agentGatewayAnswer(gatewayActionButtons(refreshed.modal, "option")[0], "gateway-option");
  const refreshArea = refreshed.modal.gateFeedbackEl;
  refreshArea.value = "kept across a refresh";
  await refreshed.modal.agentGatewayRefresh();
  assert.equal(refreshArea.value, "", "refresh erases the old textarea");
  assert.ok(refreshed.modal.gateFeedbackEl !== refreshArea);
  assert.equal(refreshed.modal.gateFeedbackEl.value, "kept across a refresh", "the same gate gets its text back");
  assert.equal(refreshed.modal.gatePendingOption.option.id, "reject");
  assert.equal(refreshed.posts.length, 0);
  refreshed.modal.agentGatewayOnClick({ target: gatewayActionButtons(refreshed.modal, "cancel")[0] });
  await refreshed.modal.agentGatewayRefresh();
  assert.ok(refreshed.modal.gateFeedbackEl === null, "a cancelled draft does not come back");
  refreshed.modal.close();

  const closed = await openCapturedGatewayModal(body);
  await closed.modal.agentGatewayAnswer(gatewayActionButtons(closed.modal, "option")[0], "gateway-option");
  const closeArea = closed.modal.gateFeedbackEl;
  closeArea.value = "discarded on close";
  closed.modal.close();
  assert.equal(closeArea.value, "", "close erases the textarea draft");
  assert.equal(closed.modal.gateFeedbackEl, null);
  assert.equal(closed.modal.gatePendingOption, null);
});

test("GW-modal-8c: stale rendered selections and project keys fail closed", async () => {
  const body = makeDetailWire({
    notificationId: "notif-stale-selection",
    gateId: "req-stale-selection",
    kind: "user_question",
    questions: [{ index: 0, question: "Choose", multi_select: false, options: [{ label: "First" }, { label: "Second" }] }],
  });
  const stale = await openCapturedGatewayModal(body);
  const staleButton = gatewayActionButtons(stale.modal, "option")[1];
  await stale.modal.agentGatewayRefresh();
  assert.equal(await stale.modal.agentGatewayAnswer(staleButton, "gateway-option"), false);
  assert.equal(stale.posts.length, 0, "old render produces no request");
  stale.modal.close();

  const unsafeBody = makeDetailWire({
    notificationId: "notif-project-key",
    gateId: "req-project-key",
    kind: "user_question",
    questions: [{ index: 0, question: "Choose", multi_select: false, options: [{ label: "Use gh_org__repo" }, { label: "Neither" }] }],
  });
  const unsafe = await openCapturedGatewayModal(unsafeBody);
  const section = unsafe.modal.cardEl.querySelector("section.bob-agent-gateway");
  const values = [];
  const collect = (node) => {
    if (!node || node.nodeType !== 1) return;
    values.push(node.textContent, JSON.stringify(node._attrs || {}));
    for (const child of node.childNodes || []) collect(child);
  };
  collect(section);
  assert.equal(unsafe.modal.gateView.state, "fallback");
  assert.equal(gatewayActionButtons(unsafe.modal, "option").length, 0);
  assert.equal(values.join("\n").includes("gh_org__repo"), false, "project key is absent from rendered text and attributes");
  assert.equal(unsafe.posts.length, 0);
  unsafe.modal.close();
});

test("GW-modal-9: mobile fallback is calm with zero requests", async () => {
  mockPlatform.isMobile = true;
  try {
    const app = fakeApp(makeDom());
    let fetchCalls = 0;
    const plugin = gatewayPlugin(app, {
      agentGatewayFetchDetail: async () => { fetchCalls += 1; return { status: 200, body: READY_BODY }; },
    });
    const modal = openGateModal(app, plugin, { ...DISPATCH, gate_id: READY_BODY.notification.id });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(fetchCalls, 0, "mobile fallback makes zero network requests");
    const section = modal.cardEl.querySelector("section.bob-agent-gateway");
    assert.ok(section, "mobile still explains where to answer");
    assert.match(section.textContent, /Answer in Telegram or SASE on desktop/);
    assert.match(section.textContent, /notif-abc123/);
    assert.equal(section.querySelectorAll(`button[${h.AGENT_GATEWAY_ACTION_ATTR}="gateway-option"]`).length, 0, "mobile never offers buttons");
    modal.close();
  } finally {
    mockPlatform.isMobile = false;
  }
});

test("GW-modal-10: unpaired desktop pairs without vault writes; stale offers refresh", async () => {
  const app = fakeApp(makeDom());
  const plugin = gatewayPlugin(app, {
    agentGatewayCredential: () => null,
    agentGatewayFetchDetail: async () => null,
  });
  const modal = openGateModal(app, plugin, { ...DISPATCH, gate_id: "notif-1" });
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
  const section = modal.cardEl.querySelector("section.bob-agent-gateway");
  assert.match(section.textContent, /Gateway not paired/);
  assert.ok(section.querySelector(`button[${h.AGENT_GATEWAY_ACTION_ATTR}="gateway-pair"]`), "desktop offers Pair");
  modal.close();

  const staleApp = fakeApp(makeDom());
  const stale = gatewayPlugin(staleApp, {
    agentGatewayFetchDetail: async () => ({ status: 410, body: { code: "gone_stale" } }),
  });
  const staleModal = openGateModal(staleApp, stale, { ...DISPATCH, gate_id: "notif-1" });
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
  const staleSection = staleModal.cardEl.querySelector("section.bob-agent-gateway");
  assert.match(staleSection.textContent, /Gate changed or expired/);
  assert.ok(staleSection.querySelector(`button[${h.AGENT_GATEWAY_ACTION_ATTR}="gateway-retry"]`), "stale offers refresh");
  staleModal.close();
});

// --- One gateway per machine ---------------------------------------------------

const ATHENA_URL = "https://athena.tail297af1.ts.net";
const APOLLO_URL = "https://apollo.tail297af1.ts.net";
const MACHINE_ROWS = [
  { name: "athena", label: "home server", color: "blue", gateway_url: ATHENA_URL },
  { name: "apollo", label: "rendezvous server", color: "orange", gateway_url: APOLLO_URL },
];
// What `sase mobile gateway pair` prints.
const PAIR_ID = "pair_0123456789abcdef0123456789abcdef";
const OTHER_ID = "pair_fedcba9876543210fedcba9876543210";
const pairOutput = (code = "012345", id = PAIR_ID) => `Pairing code: ${code}\nPairing ID: ${id}\nExpires at: 2026-12-22T14:05:09Z\n`;
const tick = async () => { for (let turn = 0; turn < 4; turn += 1) await new Promise((resolve) => setImmediate(resolve)); };

let configCount = 0;
function configFor(agents, card = { gateway_answers: true, gateway_url: ATHENA_URL }) {
  configCount += 1;
  return h.agentCardGatewayConfig({
    fsModule: { statSync: () => ({ mtimeMs: 1, ctimeMs: 1, ino: 1, size: 6 }), readFileSync: () => "config" },
    parseYaml: () => ({ agent_card: card, agents }),
    configPath: `/tmp/machines-${configCount}.yml`,
  });
}
const credentialAt = (url, token) => ({ version: 1, url, deviceId: "dev-1", displayName: "Obsidian", token, mobileOptIn: false });

// A plugin on real storage and routing; only the config and the wire are fake.
function machinePlugin(config, { gateways, legacy, respond } = {}) {
  const app = fakeApp(makeDom());
  if (gateways) app.saveLocalStorage(h.AGENT_GATEWAY_STORAGE_KEY, { version: 2, gateways, defaultKey: "" });
  if (legacy) app.saveLocalStorage(h.AGENT_GATEWAY_LEGACY_STORAGE_KEY, legacy);
  const plugin = Object.create(LedgerToolsPlugin.prototype);
  const requests = [];
  const requestUrl = async (request) => {
    requests.push({
      method: request.method, url: request.url, auth: request.headers.Authorization,
      body: request.body ? JSON.parse(request.body) : null,
    });
    return respond ? respond(request) : { status: 200, json: request.method === "GET" ? READY_BODY : { ok: true } };
  };
  Object.assign(plugin, { app, agentChipsNow: () => NOW, agentCardActionsEnabled: () => false, agentGatewayConfig: () => config });
  for (const name of ["agentGatewayFetchDetail", "agentGatewaySubmitAnswer", "agentGatewayPairFinish"]) {
    plugin[name] = (...args) => {
      const arity = { agentGatewayFetchDetail: 1, agentGatewaySubmitAnswer: 3, agentGatewayPairFinish: 1 }[name];
      return LedgerToolsPlugin.prototype[name].apply(plugin, [...args.slice(0, arity), { ...args[arity], requestUrl }]);
    };
  }
  return { app, plugin, requests };
}
const gateNote = (extra = {}) => ({ ...DISPATCH, gate_id: "notif-abc123", ...extra });
const sectionText = (modal) => modal.agentGatewaySectionEl().textContent;

test("GW-machine-11: a note's machine picks its gateway, and only the default may use agent_card.gateway_url", () => {
  const url = (dispatchHost, config) => {
    const target = h.agentGatewayTargetFor(dispatchHost, h.agentGatewayTargets(config));
    return [target.name, target.url, target.isDefault, target.known];
  };
  const own = configFor({ writer: "athena", machines: MACHINE_ROWS }, { gateway_answers: true, gateway_url: "https://old.example" });
  assert.deepEqual(url("apollo", own), ["apollo", APOLLO_URL, false, true]);
  assert.deepEqual(url("Apollo", own), ["apollo", APOLLO_URL, false, true], "hosts compare as slugs");
  assert.deepEqual(url("athena", own), ["athena", ATHENA_URL, true, true]);
  assert.deepEqual(url("", own), ["athena", ATHENA_URL, true, true], "no dispatch_host is the default machine");

  const bare = configFor({ writer: "athena", machines: MACHINE_ROWS.map(({ gateway_url, ...row }) => row) });
  assert.deepEqual(url("", bare), ["athena", ATHENA_URL, true, true], "the default falls back");
  assert.deepEqual(url("apollo", bare), ["apollo", "", false, true], "another machine never does");
  assert.deepEqual(url("zeus", own), ["zeus", "", false, false], "neither does an unknown one");
  const plainHttp = configFor({ writer: "athena", machines: [MACHINE_ROWS[0], { ...MACHINE_ROWS[1], gateway_url: "http://apollo:7629" }] });
  assert.deepEqual(url("apollo", plainHttp), ["apollo", "", false, true], "a token never goes over plain http");

  // Without a usable machines list there is one gateway, and it is unnamed.
  for (const agents of [{ writer: "athena" }, { writer: "athena", machines: "broken" }]) {
    assert.deepEqual(url("", configFor(agents)), ["", ATHENA_URL, true, true]);
    assert.deepEqual(url("athena", configFor(agents)), ["", ATHENA_URL, true, true]);
    assert.deepEqual(url("apollo", configFor(agents)), ["apollo", "", false, false]);
  }
});

test("GW-machine-12: fetch and answer both go to the note's machine with that gateway's token", async () => {
  const config = configFor({ writer: "athena", machines: MACHINE_ROWS });
  const gateways = [credentialAt(ATHENA_URL, "token-athena"), credentialAt(APOLLO_URL, "token-apollo")];
  for (const [dispatchHost, url, auth] of [["apollo", APOLLO_URL, "Bearer token-apollo"], [undefined, ATHENA_URL, "Bearer token-athena"]]) {
    const { app, plugin, requests } = machinePlugin(config, { gateways });
    // `host` is where the run was seen; it never routes an answer.
    const modal = openGateModal(app, plugin, gateNote({ dispatch_host: dispatchHost, host: dispatchHost ? "athena" : "apollo" }));
    await tick();
    const [button] = gatewayActionButtons(modal, "option");
    assert.ok(button, sectionText(modal));
    modal.contentEl.dispatch("click", { target: button });
    await tick();
    assert.deepEqual(requests.map((request) => request.method), ["GET", "POST"]);
    for (const request of requests) {
      assert.ok(request.url.startsWith(url + "/api/v1/"), request.url);
      assert.equal(request.auth, auth);
    }
    modal.close();
  }
});

test("GW-machine-12b: a machine's old name reaches its gateway with its own token, and no other machine's changes", async () => {
  const HYPNOS_URL = "https://hypnos.tail297af1.ts.net";
  const hypnos = { name: "hypnos", hosts: ["mac", "Kellys-MacBook-Pro.local"], label: "laptop", color: "green", gateway_url: HYPNOS_URL };
  const rows = [...MACHINE_ROWS, hypnos];
  const config = configFor({ writer: "athena", machines: rows });
  const targets = h.agentGatewayTargets(config);
  assert.deepEqual(targets.map(({ name }) => name), ["athena", "apollo", "hypnos"], "one target per row");
  for (const dispatchHost of ["mac", "Mac", "kellys-macbook-pro.local", "hypnos"]) {
    assert.equal(h.agentGatewayTargetFor(dispatchHost, targets), targets[2], dispatchHost);
  }
  assert.equal(h.agentGatewayTargetFor("", targets), targets[0], "only a missing stamp takes the default");

  const gateways = [credentialAt(ATHENA_URL, "token-athena"), credentialAt(APOLLO_URL, "token-apollo"), credentialAt(HYPNOS_URL, "token-hypnos")];
  const { app, plugin, requests } = machinePlugin(config, { gateways });
  const modal = openGateModal(app, plugin, gateNote({ dispatch_host: "mac", host: "mac" }));
  await tick();
  const [button] = gatewayActionButtons(modal, "option");
  assert.ok(button, sectionText(modal));
  modal.contentEl.dispatch("click", { target: button });
  await tick();
  assert.deepEqual(requests.map(({ method, auth }) => [method, auth]), [["GET", "Bearer token-hypnos"], ["POST", "Bearer token-hypnos"]]);
  for (const { url } of requests) assert.ok(url.startsWith(HYPNOS_URL + "/api/v1/"), url);
  modal.close();
  assert.deepEqual(plugin.agentGatewayPairRows().map(({ target, status }) => [target.name, status]),
    [["athena", "paired"], ["apollo", "paired"], ["hypnos", "paired"]]);
  for (const [name, token] of [["athena", "token-athena"], ["apollo", "token-apollo"]]) {
    assert.equal(plugin.agentGatewayCredential(h.agentGatewayTargetFor(name, targets)).token, token);
  }

  // An unknown name, or any name under a bad list, has no URL and no token.
  const collision = [MACHINE_ROWS[0], MACHINE_ROWS[1], { ...hypnos, hosts: ["mac", "apollo"] }];
  for (const [machines, dispatchHost] of [[rows, "macs"], [collision, "mac"], [collision, "apollo"], [[...MACHINE_ROWS, { ...hypnos, hosts: "mac" }], "mac"]]) {
    const { plugin: other } = machinePlugin(configFor({ writer: "athena", machines }), { gateways });
    const target = h.agentGatewayTargetFor(dispatchHost, other.agentGatewayTargets());
    assert.deepEqual([target.name, target.url, target.known], [dispatchHost, "", false]);
    assert.equal(other.agentGatewayCredential(target), null);
  }
  // A writer that is only an old name is no row, so the default stays unnamed
  // and the machine keeps its own gateway.
  const stray = h.agentGatewayTargets(configFor({ writer: "mac", machines: rows }));
  assert.equal(h.agentGatewayTargetFor("mac", stray).url, HYPNOS_URL);
  assert.deepEqual([h.agentGatewayTargetFor("", stray).name, h.agentGatewayTargetFor("", stray).url], ["", ATHENA_URL]);
});

test("GW-machine-13: a machine without its own pairing or URL sends nothing and says what to fix", async () => {
  const gateways = [credentialAt(ATHENA_URL, "token-athena")];
  const cases = [
    [MACHINE_ROWS, "apollo", /apollo gateway not paired/, 1],
    [[MACHINE_ROWS[0], { ...MACHINE_ROWS[1], gateway_url: undefined }], "apollo", /No gateway for apolloSet gateway_url for apollo in bob\/config\.yml\. Answer in SASE on apollo\./, 0],
    [MACHINE_ROWS, "zeus", /No gateway for zeuszeus is not in agents\.machines\. Answer in SASE on zeus\./, 0],
  ];
  for (const [machines, dispatchHost, text, pairButtons] of cases) {
    const { app, plugin, requests } = machinePlugin(configFor({ writer: "athena", machines }), { gateways });
    const modal = openGateModal(app, plugin, gateNote({ dispatch_host: dispatchHost }));
    await tick();
    assert.match(sectionText(modal), text);
    assert.equal(gatewayActionButtons(modal, "pair").length, pairButtons);
    assert.deepEqual(requests, [], "athena's token never leaves for another machine's gate");
    modal.close();
  }

  // Trouble on a paired machine names it, and never points at Telegram.
  for (const [status, text] of [[500, /apollo gateway had a problemRetry checks the gate first, or answer in SASE on apollo\./], [401, /apollo gateway session expired — pair again/]]) {
    const { app, plugin } = machinePlugin(configFor({ writer: "athena", machines: MACHINE_ROWS }), {
      gateways: [credentialAt(APOLLO_URL, "token-apollo")], respond: () => ({ status, json: {} }),
    });
    const modal = openGateModal(app, plugin, gateNote({ dispatch_host: "apollo" }));
    await tick();
    assert.match(sectionText(modal), text);
    assert.doesNotMatch(sectionText(modal), /Telegram|token-apollo/);
    modal.close();
  }
});

test("GW-migrate-14: the earlier athena pairing keeps working without pairing again", async () => {
  const legacy = credentialAt("https://Athena.tail297af1.ts.net:443/", "token-old");
  const config = configFor({ writer: "athena", machines: MACHINE_ROWS });
  const { app, plugin, requests } = machinePlugin(config, { legacy });
  const modal = openGateModal(app, plugin, gateNote());
  await tick();
  assert.equal(requests.length, 1);
  assert.equal(requests[0].auth, "Bearer token-old");
  assert.ok(gatewayActionButtons(modal, "option").length > 0, "the gate is answerable at once");
  modal.close();
  assert.equal(app.loadLocalStorage(h.AGENT_GATEWAY_LEGACY_STORAGE_KEY), null, "one copy of the token remains");
  assert.equal(app.loadLocalStorage(h.AGENT_GATEWAY_STORAGE_KEY).gateways.length, 1);
  const targets = h.agentGatewayTargets(config);
  assert.equal(plugin.agentGatewayCredential(h.agentGatewayTargetFor("apollo", targets)), null, "it never becomes apollo's");

  // A config that spells athena's gateway differently still finds it, unless
  // that URL belongs to another machine.
  const moved = [{ ...MACHINE_ROWS[0], gateway_url: "https://gateway.example" }, MACHINE_ROWS[1]];
  assert.equal(machinePlugin(configFor({ writer: "athena", machines: moved }), { legacy }).plugin.agentGatewayCredential().token, "token-old");
  const { plugin: wrong } = machinePlugin(config, { legacy: credentialAt(APOLLO_URL, "token-apollo") });
  assert.equal(wrong.agentGatewayCredential(), null);

  // When the new record cannot be written, the old one stays.
  const stuck = machinePlugin(config, { legacy });
  const save = stuck.app.saveLocalStorage;
  stuck.app.saveLocalStorage = (key, value) => { if (key !== h.AGENT_GATEWAY_STORAGE_KEY) save(key, value); };
  assert.equal(stuck.plugin.agentGatewayCredential().token, "token-old");
  assert.equal(stuck.app.loadLocalStorage(h.AGENT_GATEWAY_LEGACY_STORAGE_KEY).token, "token-old");
});

// The stub Modal builds no elements; give each opened modal its own.
function openPairModal(app, plugin, options) {
  const modal = new h.AgentGatewayPairModal(app, { plugin, ...options });
  modal.contentEl = app.document.createElement("div");
  modal.contentEl.empty = function empty() { this.childNodes = []; };
  modal.modalEl = app.document.createElement("div");
  modal.open();
  return modal;
}
function pressPair(modal, action, machine) {
  const button = modal.contentEl.querySelectorAll(`button[${h.AGENT_GATEWAY_ACTION_ATTR}="${action}"]`)
    .find((entry) => !machine || entry.getAttribute(h.AGENT_GATEWAY_MACHINE_ATTR) === machine);
  assert.ok(button, `${action} ${machine || ""}`);
  modal.contentEl.dispatch("click", { target: button });
}
function typePair(modal, field, value) {
  modal[field].value = value;
  modal.contentEl.dispatch("input", { target: modal[field] });
}
const keyPair = (modal, field, init = {}) => modal.contentEl.dispatch("keydown", { target: modal[field], key: "Enter", ...init });
const pairState = (modal) => [modal.hintEl.textContent, modal.pairButton.disabled];
const sentPairs = (requests) => requests.map(({ url, body }) => {
  assert.ok(url.endsWith("/api/v1/session/pair/finish"), url);
  return [url.slice(0, -"/api/v1/session/pair/finish".length), body.pairing_id, body.code];
});
const listenerCount = (modal) => Object.values(modal.contentEl._listeners).flat().length;
const FOUND = "Pairing ID and code found. Press Enter to pair.";
const pairedReply = { status: 200, json: { token: "token-new", device: { device_id: "dev-2", display_name: "Obsidian" } } };

test("GW-pair-15: Pair lists each machine with its status and pairs or clears one at a time", async () => {
  noticeCalls.length = 0;
  const machines = [...MACHINE_ROWS, { name: "hermes", label: "spare", color: "green" }];
  const { app, plugin, requests } = machinePlugin(configFor({ writer: "athena", machines }), {
    gateways: [credentialAt(ATHENA_URL, "token-athena")],
    respond: () => ({ status: 200, json: { token: "token-apollo", device: { device_id: "dev-2", display_name: "Obsidian" } } }),
  });
  const modal = openPairModal(app, plugin, { list: true });
  const rows = () => modal.contentEl.querySelectorAll(".bob-agent-gateway-machine")
    .map((row) => [row.querySelector(".bob-agent-machine").textContent, row.querySelector(".bob-agent-gateway-machine-status").textContent]);
  const press = (action, machine) => pressPair(modal, action, machine);
  assert.deepEqual(rows(), [["● athena", "Paired"], ["● apollo", "Not paired"], ["● hermes", "No gateway URL"]]);
  assert.match(modal.contentEl.textContent, /Set gateway_url for hermes in bob\/config\.yml/);
  assert.equal(requests.length, 0, "listing sends nothing");
  assert.doesNotMatch(modal.contentEl.textContent, /token-/);

  press("pair-machine", "apollo");
  assert.match(modal.contentEl.textContent, /Pair apollo gateway.*“sase mobile gateway pair” on apollo, then paste everything it prints\./);
  assert.equal(modal.urlInput.value, APOLLO_URL);
  assert.equal(modal.urlInput.readOnly, true, "a named machine's URL comes from the config");
  assert.equal(app.document.activeElement, modal.outputInput, "ready for the paste");
  assert.equal(modal.outputInput.tagName, "TEXTAREA");
  assert.deepEqual(["rows", "autocomplete", "autocapitalize", "spellcheck", "aria-label"].map((name) => modal.outputInput.getAttribute(name)),
    ["3", "off", "off", "false", "Pairing output"]);
  assert.equal(modal.hintEl.getAttribute("aria-live"), "polite");
  assert.deepEqual(pairState(modal), ["", true]);
  typePair(modal, "outputInput", pairOutput());
  assert.deepEqual(pairState(modal), [FOUND, false]);
  assert.equal(requests.length, 0, "pasting sends nothing");
  const enter = keyPair(modal, "outputInput");
  assert.ok(enter.defaultPrevented && enter.propagationStopped, "Enter adds no newline");
  await tick();
  assert.deepEqual(sentPairs(requests), [[APOLLO_URL, PAIR_ID, "012345"]]);
  assert.deepEqual(rows(), [["● athena", "Paired"], ["● apollo", "Paired"], ["● hermes", "No gateway URL"]]);
  assert.equal(plugin.agentGatewayCredential().token, "token-athena", "pairing apollo leaves athena alone");

  press("clear-machine", "athena");
  assert.deepEqual(rows()[0], ["● athena", "Not paired"]);
  assert.deepEqual(rows()[1], ["● apollo", "Paired"]);
  assert.deepEqual(noticeCalls, ["apollo gateway paired on this device.", "athena gateway pairing cleared on this device."]);

  // The two bare values in the order the command prints them: the code, then
  // the ID right after it, then a click on Pair.
  press("pair-machine", "apollo");
  typePair(modal, "outputInput", "012345");
  assert.deepEqual(pairState(modal), ["Code found. The pairing ID (pair_…) is missing.", true]);
  typePair(modal, "outputInput", "012345" + PAIR_ID);
  assert.deepEqual(pairState(modal), [FOUND, false]);
  press("pair");
  await tick();
  assert.deepEqual(sentPairs(requests), [[APOLLO_URL, PAIR_ID, "012345"], [APOLLO_URL, PAIR_ID, "012345"]]);
  modal.close();

  plugin.agentGatewayClearPairing();
  assert.equal(app.loadLocalStorage(h.AGENT_GATEWAY_STORAGE_KEY), null, "the command clears every pairing");

  // The command lists machines; without a machines list it opens the one form.
  const opened = [];
  const show = h.AgentGatewayPairModal.prototype.open;
  h.AgentGatewayPairModal.prototype.open = function open() { opened.push([this.listMode, this.target.name, this.target.url]); };
  try {
    plugin.agentGatewayOpenPairModal();
    plugin.agentGatewayOpenPairModal({ target: h.agentGatewayTargetFor("apollo", plugin.agentGatewayTargets()) });
    machinePlugin(configFor({ writer: "athena" })).plugin.agentGatewayOpenPairModal();
  } finally {
    if (Object.prototype.hasOwnProperty.call(h.AgentGatewayPairModal.prototype, "open")) delete h.AgentGatewayPairModal.prototype.open;
    assert.equal(h.AgentGatewayPairModal.prototype.open, show);
  }
  assert.deepEqual(opened, [[true, "athena", ATHENA_URL], [false, "apollo", APOLLO_URL], [false, "", ATHENA_URL]]);
});

test("GW-pair-16: the pairing text gives one ID and one code, or says what is missing", () => {
  const read = (text) => {
    const { pairingId, code, message } = h.agentGatewayPairingFrom(text);
    return [pairingId, code, message];
  };
  const found = [PAIR_ID, "012345", FOUND];
  const flat = pairOutput().trim().split("\n");
  for (const text of [
    pairOutput(),
    pairOutput().replace(/\n/g, "\r\n"),
    flat.join(" "),
    flat.join(""),
    pairOutput() + pairOutput(),
    `012345 ${PAIR_ID}`,
    `012345${PAIR_ID}`,
    `${PAIR_ID} 012345`,
    `${PAIR_ID}012345`,
    `  ${PAIR_ID}\n012345\n`,
    `$ sase mobile gateway pair\n${pairOutput()}$ `,
  ]) assert.deepEqual(read(text), found, JSON.stringify(text));
  assert.deepEqual(read(pairOutput("000000")).slice(0, 2), [PAIR_ID, "000000"], "leading zeros stay");

  const missingCode = ["", "", "Pairing ID found. The six-digit code is missing."];
  const missingId = ["", "", "Code found. The pairing ID (pair_…) is missing."];
  const nothing = ["", "", "No pairing ID or code here. Paste everything the command prints."];
  const several = ["", "", "Found multiple IDs or codes. Paste only the newest output."];
  const digitsInside = "pair_ab123456cdef0123ab654321cdefabcd";
  assert.equal(digitsInside.length, PAIR_ID.length);
  for (const [text, expected] of [
    ["", ["", "", ""]],
    [" \r\n\t", ["", "", ""]],
    [undefined, ["", "", ""]],
    ["hello", nothing],
    ["Expires at: 2026-12-22T14:05:09Z", nothing],
    [PAIR_ID, missingCode],
    [digitsInside, missingCode],
    ["pair_" + "123456".padEnd(32, "a"), missingCode],
    ["012345", missingId],
    ["Pairing code: 012345", missingId],
    [PAIR_ID + "a", nothing],
    [PAIR_ID + "01234", nothing],
    [PAIR_ID + "0123456", nothing],
    [PAIR_ID + "a 012345", missingId],
    [PAIR_ID.slice(0, -1) + " 012345", missingId],
    [PAIR_ID.toUpperCase() + " 012345", missingId],
    [`${PAIR_ID} 0123456`, missingCode],
    [`${PAIR_ID} 12345`, missingCode],
    [`${PAIR_ID} ${OTHER_ID} 012345`, several],
    [`${PAIR_ID} ${OTHER_ID}`, several],
    [`${PAIR_ID} 012345 543210`, several],
    [`${PAIR_ID}012345 543210`, several],
    [pairOutput() + pairOutput("543210", OTHER_ID), several],
  ]) {
    assert.deepEqual(read(text), expected, JSON.stringify(text));
    assert.doesNotMatch(expected[2], /\d|pair_[0-9a-f]/, "a hint never repeats a value");
  }
});

test("GW-pair-17: without a named machine the URL is editable and the hint follows both fields", async () => {
  const { app, plugin, requests } = machinePlugin(configFor({}, { gateway_answers: true }), { respond: () => pairedReply });
  let paired = 0;
  const modal = openPairModal(app, plugin, { target: h.agentGatewayTargetFor("", plugin.agentGatewayTargets()), onPaired: () => { paired += 1; } });
  assert.match(modal.contentEl.textContent, /Pair SASE gateway.*on the gateway's machine, then paste everything it prints\./);
  assert.ok(!modal.urlInput.readOnly);
  assert.equal(app.document.activeElement, modal.urlInput, "the URL comes first");
  assert.deepEqual(pairState(modal), ["", true]);

  typePair(modal, "outputInput", pairOutput());
  assert.deepEqual(pairState(modal), ["Enter a valid gateway URL.", true]);
  for (const [url, state] of [
    ["http://apollo:7629", ["Enter a valid gateway URL.", true]],
    ["https://gateway.example/", [FOUND, false]],
    ["", ["Enter a valid gateway URL.", true]],
    [APOLLO_URL, [FOUND, false]],
  ]) {
    typePair(modal, "urlInput", url);
    assert.deepEqual(pairState(modal), state, url);
  }
  typePair(modal, "outputInput", PAIR_ID);
  assert.deepEqual(pairState(modal), ["Pairing ID found. The six-digit code is missing.", true], "a missing value outranks the URL");
  typePair(modal, "outputInput", pairOutput());
  assert.equal(requests.length, 0);

  const box = modal.outputInput;
  assert.ok(keyPair(modal, "urlInput").defaultPrevented);
  await tick();
  assert.deepEqual(sentPairs(requests), [[APOLLO_URL, PAIR_ID, "012345"]]);
  assert.equal(paired, 1);
  assert.equal(modal.closed, true, "the one form closes on success");
  assert.equal(box.value, "", "and forgets the code");
  assert.equal(listenerCount(modal), 0);
});

test("GW-pair-18: only a plain Enter or Pair sends, once, and a refusal is replaced by the next paste", async () => {
  noticeCalls.length = 0;
  const replies = [];
  const { app, plugin, requests } = machinePlugin(configFor({ writer: "athena", machines: MACHINE_ROWS }), {
    respond: () => new Promise((resolve) => replies.push(resolve)),
  });
  const doc = app.document;
  const modal = openPairModal(app, plugin, { list: true });
  assert.equal(listenerCount(modal), 3);
  pressPair(modal, "pair-machine", "apollo");

  // Nothing incomplete is sent, and Enter keeps its newline.
  for (const text of ["", "hello", "012345", PAIR_ID, pairOutput() + pairOutput("543210", OTHER_ID)]) {
    typePair(modal, "outputInput", text);
    const event = keyPair(modal, "outputInput");
    assert.ok(!event.defaultPrevented && !event.propagationStopped, text);
    pressPair(modal, "pair");
    assert.equal(await modal.gatewayPairSubmit(), false);
  }
  typePair(modal, "outputInput", pairOutput());
  for (const init of [
    { shiftKey: true }, { isComposing: true }, { repeat: true }, { ctrlKey: true }, { metaKey: true }, { altKey: true },
    { key: "Escape" }, { key: "q" }, { key: "[", ctrlKey: true },
  ]) {
    const event = keyPair(modal, "outputInput", init);
    assert.ok(!event.defaultPrevented && !event.propagationStopped, JSON.stringify(init));
  }
  assert.ok(!keyPair(modal, "pairButton").defaultPrevented, "Enter on a button stays a click");
  await tick();
  assert.equal(requests.length, 0);

  // One request at a time, whatever is pressed.
  keyPair(modal, "outputInput");
  keyPair(modal, "outputInput");
  pressPair(modal, "pair");
  await tick();
  assert.deepEqual(pairState(modal), ["Pairing…", true]);
  typePair(modal, "outputInput", pairOutput());
  assert.deepEqual(pairState(modal), ["Pairing…", true], "typing keeps the wait visible");
  assert.equal(requests.length, 1);

  // The refused text is selected, so the new paste takes its place.
  doc.activeElement = doc.selectedElement = null;
  replies.shift()({ status: 400, json: { code: "pairing_rejected" } });
  await tick();
  assert.equal(doc.activeElement, modal.outputInput);
  assert.equal(doc.selectedElement, modal.outputInput);
  assert.deepEqual(pairState(modal), [FOUND, false]);
  assert.deepEqual(noticeCalls, ["Pairing refused. Run “sase mobile gateway pair” again on apollo and paste the new output."]);
  typePair(modal, "outputInput", pairOutput("000042", OTHER_ID));
  keyPair(modal, "outputInput");
  await tick();
  assert.deepEqual(sentPairs(requests), [[APOLLO_URL, PAIR_ID, "012345"], [APOLLO_URL, OTHER_ID, "000042"]]);
  const box = modal.outputInput;
  replies.shift()(pairedReply);
  await tick();
  assert.equal(box.value, "", "success forgets the code");
  assert.equal(modal.outputInput, null, "and returns to the list");
  assert.equal(noticeCalls[1], "apollo gateway paired on this device.");

  // Values never reach an attribute, a hint, or a notice.
  pressPair(modal, "pair-machine", "apollo");
  typePair(modal, "outputInput", pairOutput());
  const painted = [];
  const walk = (node) => { painted.push(...Object.values(node._attrs), ...node.children.flatMap(walk)); return []; };
  walk(modal.contentEl);
  const shown = [...painted, modal.contentEl.textContent, ...noticeCalls].join("\n");
  for (const secret of ["012345", "000042", PAIR_ID, OTHER_ID, "token-new"]) assert.ok(!shown.includes(secret), secret);

  // Back and close forget the text; reopening adds no second handler.
  const left = modal.outputInput;
  pressPair(modal, "cancel");
  assert.equal(left.value, "");
  assert.ok(modal.contentEl.querySelector(".bob-agent-gateway-machine"), "Back returns to the list");
  pressPair(modal, "pair-machine", "apollo");
  assert.equal(listenerCount(modal), 3);
  typePair(modal, "outputInput", pairOutput());
  const closing = modal.outputInput;
  modal.close();
  assert.equal(closing.value, "");
  assert.equal(listenerCount(modal), 0);
  modal.open();
  assert.equal(listenerCount(modal), 3);
  pressPair(modal, "pair-machine", "apollo");
  typePair(modal, "outputInput", pairOutput());
  keyPair(modal, "outputInput");
  await tick();
  assert.equal(requests.length, 3, "a reopened form sends once");

  // Closing while a request runs: the answer paints nothing into the closed form.
  modal.close();
  doc.activeElement = null;
  replies.shift()({ status: 400, json: { code: "pairing_expired" } });
  await tick();
  assert.equal(doc.activeElement, null);
  assert.equal(modal.contentEl.childNodes.length, 0);
  assert.equal(noticeCalls.at(-1), "Pairing code expired. Run “sase mobile gateway pair” again on apollo and paste the new output.");
});

test("GW-modal-8d: a handled 409 delayed past five seconds never succeeds or closes", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const app = fakeApp(makeDom());
  let release;
  const slow409 = new Promise((resolve) => { release = resolve; });
  const plugin = gatewayPlugin(app, {
    agentGatewayFetchDetail: async () => ({ status: 200, body: READY_BODY }),
  });
  const modal = openGateModal(app, plugin, { ...DISPATCH, gate_id: READY_BODY.notification.id });
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
  const options = modal.cardEl.querySelectorAll(`button[${h.AGENT_GATEWAY_ACTION_ATTR}="gateway-option"]`);
  assert.equal(options.length, 2);
  noticeCalls.length = 0;
  plugin.agentGatewaySubmitAnswer = async () => { await slow409; return { ok: false, view: { state: "already_answered", headline: "Already handled", detail: "Its task updates in a few minutes.", options: [], retry: false } }; };
  const sending = modal.agentGatewayAnswer(options[0], "gateway-option");
  t.mock.timers.tick(6000);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(modal.closed, false, "a delayed 409 keeps the window open");
  release();
  assert.equal(await sending, false);
  assert.equal(modal.closed, false);
  assert.equal(modal.gateView.state, "already_answered");
  assert.equal(modal.gateView.headline, "Already handled");
  assert.equal(noticeCalls.length, 0, "no success notice");
  modal.close();
});

test("GW-follow-19: with actions off, a handled gate follows the note once", async () => {
  const doc = makeDom();
  const frontmatter = (gateId, state) => ({
    parent: "[[work]]", agent: "sase-1yx.9", run: "8d3f0c2a", task: "[[work#^x]]", project: "P", mode: "direct",
    origin: "dispatch", state, state_since: "2026-12-14T19:05:00-05:00", host: "athena",
    gate_id: gateId, evidence: 0, content: "agent-authored",
  });
  let current = frontmatter("notif-abc123", "needs_you");
  const app = fakeApp(doc);
  app.metadataCache = {
    on() { return {}; }, offref() {},
    getFirstLinkpathDest: () => ({ path: "agents/2026/sase-1yx.9.md" }),
    getFileCache: () => ({ frontmatter: current }),
  };
  const plugin = gatewayPlugin(app, {
    agentMachines: () => null,
    agentGatewayFetchDetail: async () => ({ status: 200, body: READY_BODY }),
  });
  plugin.agentCardModal = null;
  const modal = new h.AgentCardModal(app, {
    plugin, model: cardFor({ ...DISPATCH, gate_id: "notif-abc123" }, { cardActionsEnabled: false }),
    file: { path: "agents/2026/sase-1yx.9.md" }, sourcePath: "work.md", stem: "sase-1yx.9", lineText: LINE, cardActionsEnabled: false,
  });
  modal.contentEl = doc.createElement("div");
  modal.contentEl.empty = function empty() { this.childNodes = []; };
  modal.modalEl = doc.createElement("div");
  modal.open();
  assert.ok(modal.metadataChangeListener, "the gateway section watches the note even with actions off");
  modal.gateView = { state: "already_answered", headline: "Already handled", detail: "Its task updates in a few minutes.", options: [], retry: false };
  let refreshes = 0;
  const origRefresh = modal.agentCardRefreshFromCache.bind(modal);
  modal.agentCardRefreshFromCache = (...args) => { refreshes += 1; return origRefresh(...args); };
  modal.agentGatewayFollowNote();
  assert.equal(refreshes, 0, "an unchanged gate causes no refresh");
  current = frontmatter("notif-abc123", "accepted");
  modal.agentGatewayFollowNote();
  assert.equal(refreshes, 1, "a new state refreshes once");
  modal.gateView = { state: "already_answered", headline: "Already handled", detail: "Its task updates in a few minutes.", options: [], retry: false };
  current = frontmatter("notif-other", "needs_you");
  modal.agentGatewayFollowNote();
  assert.equal(refreshes, 2, "a new gate refreshes once, even if the change came before the reply");
  modal.close();
});

test("AC-gateway-first: the gate mounts right under the task and context, with and without an outcome", () => {
  for (const [extra, next] of [
    [{}, "bob-agent-card-facts"],
    [{ evidence: 2 }, "bob-agent-evidence"],
    [{ summary: "Half done", evidence: 2 }, "bob-agent-card-outcome"],
  ]) {
    const app = fakeApp(makeDom());
    const plugin = gatewayPlugin(app, { agentGatewayFetchDetail: () => new Promise(() => {}) });
    const modal = openGateModal(app, plugin, { ...DISPATCH, gate_id: "notif-abc123", ...extra });
    const names = modal.cardEl.children.map((child) => child.getAttribute("class").split(" ")[0]);
    const at = names.indexOf("bob-agent-gateway");
    assert.deepEqual([names[at - 1], names[at + 1]], ["bob-agent-card-context", next]);
    modal.agentCardSetNote("");
    const after = modal.cardEl.children.map((child) => child.getAttribute("class").split(" ")[0]);
    assert.equal(after.indexOf("bob-agent-gateway"), at, "reading the note moves nothing above it");
  }
});
