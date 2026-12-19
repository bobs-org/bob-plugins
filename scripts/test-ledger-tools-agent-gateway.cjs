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

const READY_BODY = {
  gate_id: "notif-abc123",
  gate_version: "v6:reqhash1",
  kind: "gate",
  header: "Approve plan?",
  action: { state: "available" },
  options: [
    { id: "approve", label: "Approve" },
    { id: "deny", label: "Deny", feedback: "optional" },
  ],
};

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
  adapter.save(h.AGENT_GATEWAY_STORAGE_KEY, { ...good });
  assert.deepEqual(h.agentGatewayLoadCredential(adapter), Object.freeze({ ...good }));
  adapter.clear(h.AGENT_GATEWAY_STORAGE_KEY);
  assert.equal(h.agentGatewayLoadCredential(adapter), null);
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
  assert.equal(h.agentGatewayViewFromResponse(500, {}, paired).state, "disconnected");
  assert.equal(h.agentGatewayViewFromResponse(200, {}, { gateId: "notif-1", paired: false }).state, "unpaired");
  assert.equal(h.agentGatewayViewFromResponse(401, {}, paired).state, "unauthorized");
  assert.equal(h.agentGatewayViewFromResponse(403, {}, paired).state, "unauthorized");
  assert.equal(h.agentGatewayViewFromResponse(404, {}, paired).state, "stale");
  assert.equal(h.agentGatewayViewFromResponse(410, {}, paired).state, "stale");
  assert.equal(h.agentGatewayViewFromResponse(409, { code: "conflict_already_handled" }, paired).state, "already_answered");
  assert.equal(h.agentGatewayViewFromResponse(200, { gate_id: "notif-1", gate_version: "v1", action: { state: "already_handled" } }, paired).state, "already_answered");
  assert.equal(h.agentGatewayViewFromResponse(200, { gate_id: "notif-1", gate_version: "v1", action: { state: "available" }, notification: { dismissed: true } }, paired).state, "already_answered");
  assert.equal(h.agentGatewayViewFromResponse(200, { gate_id: "notif-1", gate_version: "v1", action: { state: "stale" } }, paired).state, "stale");
  assert.equal(h.agentGatewayViewFromResponse(200, { gate_id: "notif-1", gate_version: "v1", action: { state: "available" } }, { gateId: "other", paired: true }).state, "stale", "gate identity must match");
  assert.equal(h.agentGatewayViewFromResponse(200, { action: { state: "available" } }, paired).state, "stale", "missing ID/version is stale");

  const tty = { gate_id: "notif-1", gate_version: "v", kind: "gate", action: { state: "available" }, options: [{ id: "sudo", label: "Sudo", requires_tty: true }] };
  const ttyView = h.agentGatewayViewFromResponse(200, tty, paired);
  assert.equal(ttyView.state, "fallback");
  assert.equal(ttyView.options.length, 0, "requires_tty never enables a button");
  const structured = { gate_id: "notif-1", gate_version: "v", kind: "gate", action: { state: "available" }, options: [{ id: "x", label: "X", inputs: [{ name: "y" }] }] };
  assert.equal(h.agentGatewayViewFromResponse(200, structured, paired).state, "fallback");
  const multi = { gate_id: "notif-1", gate_version: "v", kind: "question", action: { state: "available" }, questions: [{}, {}], options: [{ id: "a", label: "A" }] };
  assert.equal(h.agentGatewayViewFromResponse(200, multi, paired).state, "fallback", "multi-question fails closed");

  const ready = h.agentGatewayViewFromResponse(200, READY_BODY, { gateId: "notif-abc123", paired: true });
  assert.equal(ready.state, "ready");
  assert.deepEqual(ready.options.map((option) => [option.id, option.kind]), [["approve", "gate"], ["deny", "gate"]]);
  assert.equal(ready.gateVersion, "v6:reqhash1");

  const question = h.agentGatewayViewFromResponse(200, {
    gate_id: "q-9", gate_version: "q1:abc", kind: "question", header: "Pick one",
    action: { state: "available" }, questions: [{ header: "Pick one" }], options: [{ id: "a", label: "A" }],
  }, { gateId: "q-9", paired: true });
  assert.equal(question.state, "ready");
  assert.equal(question.options[0].kind, "question");

  const fallback = h.agentGatewayMobileFallback({ reason: "plan approval", gateId: "notif-abc123" });
  assert.deepEqual([fallback.state, fallback.direction], ["fallback", "Answer in Telegram or SASE on desktop"]);
  assert.equal(fallback.mobile, true);
});

// --- Request builders --------------------------------------------------------------

test("GW-body-5: action bodies pin gate identity with capped feedback", () => {
  const detail = { gateId: "notif-1", gateVersion: "v6:h", idempotencyKey: "card-k1" };
  const gate = h.agentGatewayGateActionBody(detail, { id: "approve", label: "Approve", feedbackMode: "none" }, "");
  assert.equal(gate.schema_version, h.AGENT_GATEWAY_SCHEMA_VERSION);
  assert.equal(gate.expected_gate_id, "notif-1");
  assert.equal(gate.expected_version, "v6:h");
  assert.equal(gate.idempotency_key, "card-k1");
  assert.deepEqual(gate.selectedOptionIds, ["approve"]);
  assert.equal(h.agentGatewayGateActionBody(detail, { id: "x", label: "X", feedbackMode: "required" }, "  "), null, "required feedback is enforced");
  assert.equal(h.agentGatewayGateActionBody(detail, { id: "x", label: "X", feedbackMode: "optional" }, "y".repeat(2001)), null, "feedback caps at 2000");
  const question = h.agentGatewayQuestionActionBody(detail, { questionIndex: 0, optionId: "a" }, "why");
  assert.deepEqual([question.question_index, question.feedback], [0, "why"]);
  assert.equal(h.agentGatewayQuestionActionBody({ gateId: "", gateVersion: "v" }, { questionIndex: 0, optionId: "a" }, ""), null);
  const keyA = h.agentGatewayNewIdempotencyKey(() => "card-fixed-1");
  assert.equal(keyA, "card-fixed-1");
  const keyB = h.agentGatewayNewIdempotencyKey();
  assert.match(keyB, /^card-[A-Za-z0-9.]+-[0-9a-f]{32}$/);
  assert.equal(h.agentGatewayDetailPath("notif-1"), "/api/v1/notifications/notif-1");
  assert.equal(h.agentGatewayDetailPath("https://evil"), null, "fail closed on unsafe IDs");
  const ready = { state: "ready", kind: "gate", gateId: "notif-1" };
  assert.equal(h.agentGatewayAnswerPath(ready, { id: "x" }), "/api/v1/actions/gate/notif-1");
  assert.equal(h.agentGatewayAnswerPath({ state: "loading" }, { id: "x" }), null);
});

// --- Pairing ------------------------------------------------------------------

test("GW-pair-6: pairing stores the token device-locally and never leaks it", async () => {
  noticeCalls.length = 0;
  const doc = makeDom();
  const app = fakeApp(doc);
  const plugin = Object.create(LedgerToolsPlugin.prototype);
  plugin.app = app;
  const seen = [];
  const transport = async (request) => {
    seen.push(request);
    assert.equal(request.headers.Authorization, undefined, "pairing sends no bearer token");
    return { status: 200, json: { token: "live-token-abcdef", device_id: "dev-9", display_name: "Mac" } };
  };
  const ok = await plugin.agentGatewayPairFinish(
    { url: "https://athena.tail297af1.ts.net/", pairingId: "pair-1", code: "code-2" },
    { requestUrl: transport },
  );
  assert.equal(ok, true);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].url, "https://athena.tail297af1.ts.net/api/v1/session/pair/finish");
  const stored = app.loadLocalStorage(h.AGENT_GATEWAY_STORAGE_KEY);
  assert.equal(stored.token, "live-token-abcdef");
  for (const notice of noticeCalls) assert.ok(!notice.includes("live-token-abcdef") && !notice.includes("code-2"), `redacted: ${notice}`);
  const vaultKinds = app.calls.map((call) => call[0]).filter((kind) => kind === "saveData" || kind.startsWith("vault."));
  assert.deepEqual(vaultKinds, [], "pairing never touches vault or saveData");

  const badTransport = async () => ({ status: 401, json: { code: "unauthorized" } });
  assert.equal(await plugin.agentGatewayPairFinish({ url: "https://athena.tail297af1.ts.net", pairingId: "p", code: "c" }, { requestUrl: badTransport }), false);
  assert.equal(await plugin.agentGatewayPairFinish({ url: "https://athena.tail297af1.ts.net", pairingId: "p", code: "" }, { requestUrl: badTransport }), false, "empty code never sends");

  plugin.agentGatewayClearPairing();
  assert.equal(app.loadLocalStorage(h.AGENT_GATEWAY_STORAGE_KEY), null);
  assert.ok(noticeCalls.some((notice) => /cleared|cannot|paired/i.test(notice)));
});

// --- Submit ------------------------------------------------------------------

test("GW-submit-7: submit pins identity and maps every safety outcome", async () => {
  const doc = makeDom();
  const view = { state: "ready", kind: "gate", gateId: "notif-1", gateVersion: "v6:h", options: [{ id: "approve", label: "Approve", feedbackMode: "none", kind: "gate" }] };
  const posts = [];
  const app = fakeApp(doc);
  const okTransport = async (request) => {
    posts.push(request);
    assert.match(request.url, /\/api\/v1\/actions\/gate\/notif-1$/);
    const body = JSON.parse(request.body);
    assert.equal(body.schema_version, h.AGENT_GATEWAY_SCHEMA_VERSION);
    assert.equal(body.expected_gate_id, "notif-1");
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

  const conflict = async () => ({ status: 409, json: { code: "conflict_already_handled" } });
  const handled = await pluginOk.agentGatewaySubmitAnswer(view, view.options[0], "", { requestUrl: conflict });
  assert.equal(handled.ok, false);
  assert.equal(handled.view.state, "already_answered");

  const failing = async () => { throw new Error("down"); };
  const down = await pluginOk.agentGatewaySubmitAnswer(view, view.options[0], "", { requestUrl: failing });
  assert.equal(down.ok, false);
  assert.equal(down.view.state, "disconnected");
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
  const modal = openGateModal(app, plugin, { ...DISPATCH, gate_id: READY_BODY.gate_id });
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
  plugin.agentGatewaySubmitAnswer = async () => { submits += 1; await submitGate; return { ok: true, view: { state: "answered", headline: "Answered", detail: "Waiting for harvest.", options: [], retry: false } }; };
  const first = modal.agentGatewayAnswer(options[0], "gateway-option");
  const second = modal.agentGatewayAnswer(options[0], "gateway-option");
  assert.equal(await second, false, "the second tap while in flight is ignored");
  releaseSubmit();
  assert.equal(await first, true);
  assert.equal(submits, 1, "the bridge runs once");
  assert.equal(modal.cardEl.querySelectorAll(`button[${h.AGENT_GATEWAY_ACTION_ATTR}="gateway-option"]`).length, 0, "answered locks the buttons");
  modal.close();

  // A late response after close paints nothing.
  const lateApp = fakeApp(makeDom());
  let lateRelease;
  const lateGate = new Promise((resolve) => { lateRelease = resolve; });
  const latePlugin = gatewayPlugin(lateApp, {
    agentGatewayFetchDetail: async () => { await lateGate; return { status: 200, body: READY_BODY }; },
  });
  const late = openGateModal(lateApp, latePlugin, { ...DISPATCH, gate_id: READY_BODY.gate_id });
  late.close();
  lateRelease();
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(late.cardEl, null, "closed cards stay closed");
});

test("GW-modal-9: mobile fallback is calm with zero requests", async () => {
  mockPlatform.isMobile = true;
  try {
    const app = fakeApp(makeDom());
    let fetchCalls = 0;
    const plugin = gatewayPlugin(app, {
      agentGatewayFetchDetail: async () => { fetchCalls += 1; return { status: 200, body: READY_BODY }; },
    });
    const modal = openGateModal(app, plugin, { ...DISPATCH, gate_id: READY_BODY.gate_id });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(fetchCalls, 0, "mobile fallback makes zero network requests");
    const section = modal.cardEl.querySelector("section.bob-agent-gateway");
    assert.ok(section, "mobile still explains where to answer");
    assert.match(section.textContent, /Answer in Telegram or SASE on desktop/);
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
