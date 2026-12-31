// Agent Card: AC vectors for the view-only card opened from a dispatch chip
// or "Open agent card" (bob-cli `docs/agents.md` v1 notes, epic 2 keys).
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

const originalLoad = Module._load;
Module._load = function loadAgentCardStubs(request, parent, isMain) {
  if (request === "obsidian") {
    return {
      MarkdownRenderChild: class {},
      Notice: class { constructor(message) { noticeCalls.push(String(message)); } },
      Plugin: FakePlugin,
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
const ROOT = path.join(__dirname, "..", "plugins", "bob-ledger-tools");
const DOCS = path.join(__dirname, "..", "docs");
const NOW = new Date("2026-12-14T19:20:00-05:00");
const LINE = "- [/] #task Fix images from Google Keep! [[agents/2026/sase-1yx.9|🤖 sase-1yx.9]] ^gkeep-images";
const BIND_LINE = "- [/] #task Fix images from Google Keep! [[agents/2026/bob-cli-k3|🤖 bob-cli-k3]]";

// A manual bind (epic 1): no dispatch keys.
const BIND = Object.freeze({
  parent: "[[work]]",
  agent: "bob-cli-k3",
  run: "run-7f3a",
  task: "[[work#^gkeep-images]]",
  project: "bob-cli",
  mode: "manual",
  origin: "bind",
  state: "review",
  state_since: "2026-12-14T19:05:00-05:00",
  model: "opus",
  host: "athena",
  launched_at: "2026-12-14T18:33:00-05:00",
  ended_at: "2026-12-14T19:05:00-05:00",
  outcome: "done",
  summary: "Pictures copy into img/",
  verify: "Run bob gkeep pull on a note with a picture",
  evidence: 3,
  content: "agent-authored",
});
// A dispatch run that finished, with every host-attested key.
const DISPATCH = Object.freeze({
  ...BIND,
  agent: "sase-1yx.9",
  run: "8d3f0c2a-6b1e-4f7a-9c55-2e7d1b0a4c19",
  project: "Bob CLI",
  mode: "direct",
  origin: "dispatch",
  launched_at: "2026-12-14T18:51:00-05:00",
  ended_at: "2026-12-14T19:05:00-05:00",
  request: "8d3f0c2a-6b1e-4f7a-9c55-2e7d1b0a4c19",
  bead: "sase-1yx.9",
  host_outcome: "completed",
  host_commits: 2,
  host_artifacts: 1,
});
const CLAIMED = Object.freeze({
  ...DISPATCH,
  state: "claimed",
  state_since: "2026-12-14T18:40:00-05:00",
  host: null,
  launched_at: null,
  ended_at: null,
  outcome: null,
  summary: null,
  verify: null,
  evidence: 0,
  host_outcome: undefined,
  host_commits: undefined,
  host_artifacts: undefined,
});

function cardFor(frontmatter, extra = {}) {
  return h.agentCardModel(h.agentCardFactsFromFrontmatter(frontmatter), { stem: "sase-1yx.9", lineText: LINE, now: NOW, ...extra });
}

// --- A small DOM: enough for the card, the chip host, and delegated events. ---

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
        if (!before) return this.appendChild(child);
        if (child.parentNode) child.parentNode.removeChild(child);
        this.childNodes.splice(this.childNodes.indexOf(before), 0, child);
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
      click() { return this.dispatch("click"); },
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

// A fake app whose vault records every call; the card may only read.
function fakeApp(notes, doc) {
  const calls = [];
  const files = new Map(Object.keys(notes).map((notePath) => [notePath, { path: notePath }]));
  const metadataListeners = new Set();
  const app = {
    document: doc,
    calls,
    metadataCache: {
      getFirstLinkpathDest(link) {
        calls.push(["getFirstLinkpathDest", link]);
        return files.get(String(link).replace(/\.md$/i, "") + ".md") || null;
      },
      getFileCache(file) {
        calls.push(["getFileCache", file.path]);
        const note = notes[file.path];
        return note && note.frontmatter ? { frontmatter: note.frontmatter } : null;
      },
      on(event, callback) {
        const ref = { event, callback };
        metadataListeners.add(ref);
        return ref;
      },
      offref(ref) { metadataListeners.delete(ref); },
    },
    vault: {
      cachedRead(file) {
        calls.push(["cachedRead", file.path]);
        return Promise.resolve(notes[file.path] && notes[file.path].text);
      },
      read(file) {
        calls.push(["read", file.path]);
        const text = notes[file.path].text;
        return typeof text === "string" ? Promise.resolve(text) : Promise.reject(new Error("unreadable"));
      },
    },
    workspace: {
      openLinkText(link, source, newLeaf) { calls.push(["openLinkText", link, source, newLeaf]); return Promise.resolve(); },
    },
  };
  for (const forbidden of ["modify", "process", "create", "append", "delete", "rename"]) {
    app.vault[forbidden] = () => { throw new Error(`the card must not call vault.${forbidden}`); };
  }
  app.emitMetadataChanged = (notePath) => {
    const file = files.get(notePath);
    for (const ref of metadataListeners) if (ref.event === "changed") ref.callback(file);
  };
  return app;
}

function cardPlugin(app) {
  const plugin = Object.create(LedgerToolsPlugin.prototype);
  plugin.app = app;
  plugin.agentChipsNow = () => NOW;
  plugin.agentCardActionsEnabled = () => false;
  return plugin;
}

const NOTE_TEXT = [
  "---",
  "agent: sase-1yx.9",
  "---",
  "<!-- bob:agent:begin v1 -->",
  "> [!success] ✓ Review · since 2026-12-14 19:05",
  "> **Summary:** Pictures copy into img/",
  "",
  "**Timeline**",
  "",
  "- *2026-12-14 18:40* — claimed",
  "- *2026-12-14 18:51* — running · picked up on athena",
  "- *2026-12-14 19:05* — review",
  "<!-- bob:agent:end -->",
  "",
  "## Notes",
].join("\n");

// --- Model -----------------------------------------------------------------

test("AC-card-1: every state builds a card whose pill uses the chip's words", () => {
  const states = ["claimed", "queued", "held", "running", "needs_you", "review", "review_thin", "declined", "failed", "unknown", "accepted", "dropped"];
  for (const state of states) {
    for (const base of [BIND, DISPATCH]) {
      const facts = h.agentCardFactsFromFrontmatter({ ...base, state });
      const card = h.agentCardModel(facts, { stem: "x", lineText: LINE, now: NOW });
      const chip = h.agentChipModel(facts, NOW, "x");
      assert.ok(card, `${state} card`);
      assert.equal(card.pill.text, chip.text, `${state} pill is the chip text`);
      assert.equal(card.pill.tone, chip.tone);
      assert.equal(card.pill.state, state);
      assert.equal(card.name, base === DISPATCH ? "sase-1yx.9" : "bob-cli-k3", "the bead ID, else the agent name");
      assert.equal(card.task, "Fix images from Google Keep!");
      assert.equal(card.host.source, "host");
      assert.equal(card.agent.source, "agent");
      assert.equal(card.dispatch, base === DISPATCH);
    }
  }
  const finished = cardFor(DISPATCH);
  assert.equal(finished.contextText, "Bob CLI · athena · 14m", "project display name, host, and launch-to-end duration");
  assert.equal(finished.outcome.text, "Pictures copy into img/");
  assert.equal(finished.outcome.checkIt, "Run bob gkeep pull on a note with a picture");
  assert.equal(finished.host.text, "✓ completed · 2 commits · 1 artifact · ended 2026-12-14 19:05");
  assert.equal(finished.agent.text, "Done", "the evidence has a section of its own");
  assert.equal(cardFor({ ...DISPATCH, outcome: null }).agent.text, "No verdict given");
  assert.equal(finished.status, "");
  assert.deepEqual(finished.actions.map((action) => [action.id, action.key, action.enabled]), [["open-note", "o", true], ["close", "esc", true]]);

  const claimed = cardFor(CLAIMED);
  assert.equal(claimed.pill.text, "◌ Queued");
  assert.equal(claimed.contextText, "Bob CLI", "no host and no duration before launch");
  assert.equal(claimed.host.text, "Nothing attested yet");
  assert.equal(claimed.agent.text, "Nothing returned yet");
  assert.equal(claimed.outcome.text, "");

  const held = cardFor({ ...CLAIMED, state: "held", reason: "daily cap reached for Bob CLI, retry tomorrow morning" });
  assert.equal(held.status, "daily cap reached for Bob CLI, retry tomorrow morning", "the card carries the whole reason");
  assert.match(held.pill.text, /^◌ Held · .*…$/, "the pill keeps the chip's cut");

  const running = cardFor({ ...DISPATCH, state: "running", state_since: "2026-12-14T18:51:00-05:00", ended_at: null, observed_at: "2026-12-14T19:19:00-05:00" });
  assert.equal(running.pill.text, "● Running · 29m");
  assert.equal(running.status, "seen 1m ago");
  assert.equal(running.contextText, "Bob CLI · athena · 29m", "a running run counts to now");
  const checking = cardFor({ ...DISPATCH, state: "running", ended_at: null, observed_at: "2026-12-14T18:50:00-05:00" });
  assert.equal(checking.pill.text, "◌ Checking · seen 30m ago");
  assert.equal(checking.status, "last seen running 30m ago");

  const bind = cardFor(BIND, { stem: "bob-cli-k3", lineText: BIND_LINE });
  assert.equal(bind.host.text, "No host record", "a manual bind has no host-attested facts");
  assert.equal(bind.host.items.length, 0, "ended_at counts as attested only for dispatch");
  assert.equal(bind.contextText, "bob-cli · athena · 32m");
});

test("AC-card-1c: a canceled task's card reads stopping, then how the run was dropped", () => {
  const facts = (state, reason) => h.agentCardFactsFromFrontmatter({ ...DISPATCH, state, reason });
  const pill = (state, context, reason) => h.agentCardModel(facts(state, reason), { stem: "s", now: NOW, ...context }).pill.text;
  const lineText = LINE.replace("[/]", "[-]");
  assert.equal(pill("running", { lineText }), "◌ stopping");
  assert.equal(pill("queued", { lineText: "Fix images", canceled: true }), "◌ stopping");
  assert.notEqual(pill("running", { lineText: LINE }), "◌ stopping");
  assert.notEqual(pill("running", { lineText: LINE.replace("[/]", "[x]") }), "◌ stopping");
  assert.equal(pill("dropped", { lineText }, "task canceled"), "⊘ Dropped · task canceled");
  assert.equal(pill("dropped", { lineText }, "1 commit landed"), "⊘ Dropped · 1 commit landed");
});

test("AC-card-1a: actions are opt-in, dispatch-only, and limited to allowed states", () => {
  const allowed = {
    review: ["accept", "request-changes", "drop"],
    review_thin: ["accept", "request-changes", "drop"],
    failed: ["request-changes", "drop"],
    declined: ["request-changes", "drop"],
    needs_you: ["drop"],
    queued: ["drop"],
    held: ["drop"],
  };
  for (const state of ["claimed", "queued", "held", "running", "needs_you", "review", "review_thin", "declined", "failed", "unknown", "accepted", "dropped"]) {
    const facts = h.agentCardFactsFromFrontmatter({ ...DISPATCH, state });
    const model = h.agentCardModel(facts, { stem: "sase-1yx.9", lineText: LINE, now: NOW, cardActionsEnabled: true });
    assert.deepEqual(model.actions.map((action) => action.id).filter((id) => ["accept", "request-changes", "drop"].includes(id)), allowed[state] || []);
  }
  const disabled = h.agentCardModel(h.agentCardFactsFromFrontmatter(DISPATCH), { stem: "sase-1yx.9", now: NOW });
  const explicitlyOff = h.agentCardModel(h.agentCardFactsFromFrontmatter(DISPATCH), { stem: "sase-1yx.9", now: NOW, cardActionsEnabled: false });
  assert.deepEqual(explicitlyOff, disabled, "the default-off model preserves the view-only card");
  const manual = h.agentCardModel(h.agentCardFactsFromFrontmatter(BIND), { stem: "bob-cli-k3", now: NOW, cardActionsEnabled: true });
  assert.deepEqual(manual.actions.map((action) => action.id), ["open-note", "close"]);

  const facts = h.agentCardFactsFromFrontmatter({ ...DISPATCH, size: "medium", visibility: "private" });
  const model = h.agentCardModel(facts, { stem: "sase-1yx.9", lineText: LINE, now: NOW, cardActionsEnabled: true });
  assert.equal(model.contextText, "Bob CLI 🔒 · medium · athena · 14m");
  assert.equal(model.feedbackDestination, "→ Bob CLI 🔒");
  assert.equal(model.feedbackReady, true);
  assert.match(model.hint, /↵ accept & close/);
  assert.match(model.hint, /r request changes/);
  assert.match(model.hint, /d drop/);
  const noVisibility = h.agentCardModel(h.agentCardFactsFromFrontmatter({ ...DISPATCH, size: "medium" }), { stem: "sase-1yx.9", now: NOW, cardActionsEnabled: true });
  assert.equal(noVisibility.feedbackDestination, "→ Checking visibility");
  assert.equal(noVisibility.feedbackReady, false);

  const snapshot = (node) => ({
    tag: node.tagName,
    attrs: { ...node._attrs },
    children: node.childNodes.map((child) => child.nodeType === 3 ? child.nodeValue : snapshot(child)),
  });
  assert.deepEqual(snapshot(h.buildAgentCardElement(makeDom(), disabled)), snapshot(h.buildAgentCardElement(makeDom(), explicitlyOff)));
});

test("AC-card-1b: card action switch reads the shared config and defaults off", () => {
  const configFs = {
    statSync: () => ({ mtimeMs: 1, ctimeMs: 1, ino: 1, size: 6 }),
    readFileSync: () => "config",
  };
  assert.equal(h.agentCardActionsEnabled({
    configPath: "/tmp/bob/config.yml",
    fsModule: configFs,
    parseYaml: () => ({ agent_card: { actions: true } }),
  }), true);
  assert.equal(h.agentCardActionsEnabled({
    configPath: "/tmp/bob/config-off.yml",
    fsModule: configFs,
    parseYaml: () => ({ agent_card: { actions: false } }),
  }), false);
  assert.equal(h.agentCardActionsEnabled({
    configPath: "/tmp/bob/config-missing-key.yml",
    fsModule: configFs,
    parseYaml: () => ({}),
  }), false);
  assert.deepEqual(h.agentCardVerbArgs("accept", "sase-1yx.9", "review"), ["agents", "accept", "-a", "sase-1yx.9", "--expect-state", "review", "-f", "json"]);
  assert.deepEqual(h.agentCardVerbArgs("drop", "sase-1yx.9", "held"), ["agents", "drop", "-a", "sase-1yx.9", "--expect-state", "held", "-f", "json"]);
  assert.deepEqual(h.agentCardVerbArgs("request-changes", "sase-1yx.9", "failed"), ["agents", "redo", "-a", "sase-1yx.9", "--expect-state", "failed", "--feedback-file", "-", "-f", "json"]);
  assert.equal(h.agentCardVerbArgs("accept", "../shell", "review"), null, "link text cannot become a command argument");
});

test("AC-card-2: missing, unindexed, damaged, and unknown notes never guess", () => {
  const missing = h.agentCardModel(null, { stem: "sase-1yx.9", lineText: LINE, now: NOW, hasNote: false });
  assert.equal(missing.name, "sase-1yx.9");
  assert.equal(missing.pill.text, "⋯ no status");
  assert.equal(missing.status, "Agent note not found");
  assert.equal(missing.actions[0].enabled, false, "no note, nothing to open");
  assert.equal(missing.host.text, "No host record");
  assert.equal(missing.agent.text, "Nothing returned yet");
  const unindexed = h.agentCardModel({ unindexed: true }, { stem: "s", now: NOW });
  assert.equal(unindexed.status, "Agent note not indexed yet");
  assert.equal(unindexed.actions[0].enabled, true);
  const damaged = h.agentCardModel(h.agentCardFactsFromFrontmatter({ ...DISPATCH, run: null }), { stem: "s", now: NOW });
  assert.equal(damaged.status, "Agent note is missing its status keys");
  assert.equal(damaged.outcome.text, "", "a damaged note shows no claims");
  assert.equal(damaged.host.items.length, 0);
  const odd = cardFor({ ...DISPATCH, state: "paused" });
  assert.equal(odd.status, "Agent note has an unrecognized state: paused");
  assert.equal(h.agentCardFactsFromFrontmatter(null), null);
});

test("AC-card-3: truncation limits", () => {
  const long = (n) => "word ".repeat(n).trim();
  const card = cardFor({ ...DISPATCH, summary: long(80), verify: long(120) });
  assert.equal(card.outcome.text.length, h.AGENT_CARD_OUTCOME_MAX);
  assert.ok(card.outcome.text.endsWith("…"));
  assert.equal(card.outcome.checkIt.length, h.AGENT_CARD_CHECK_MAX);
  assert.ok(card.outcome.checkIt.endsWith("…"));
  const exact = cardFor({ ...DISPATCH, summary: "x".repeat(160), verify: "y".repeat(240) });
  assert.equal(exact.outcome.text, "x".repeat(160), "160 characters fit");
  assert.equal(exact.outcome.checkIt, "y".repeat(240), "240 characters fit");
  assert.equal(cardFor(DISPATCH, { lineText: `- [ ] ${long(60)}` }).task.length, 160);
  assert.equal(h.agentCardProjectLabel("gh_bobs-org_bob-cli"), "", "never a gh_* key");
  assert.equal(cardFor({ ...DISPATCH, project: "gh_bobs-org_bob-cli" }).contextText, "athena · 14m");
});

test("AC-card-4: Host-attested and Agent says never merge", () => {
  const card = cardFor(DISPATCH);
  for (const item of card.host.items) assert.ok(h.AGENT_CARD_HOST_KEYS.includes(item.key), `${item.key} is host-attested`);
  for (const item of card.agent.items) assert.ok(h.AGENT_CARD_AGENT_KEYS.includes(item.key), `${item.key} is an agent claim`);
  assert.deepEqual(card.host.items.map((item) => item.key), ["hostOutcome", "hostCommits", "hostArtifacts", "endedAt"]);
  assert.deepEqual(card.agent.items.map((item) => item.key), ["outcome"]);

  // An agent that claims the host's words still lands only under Agent says.
  const spoof = cardFor({ ...DISPATCH, host_outcome: "failed", host_commits: 0, outcome: "completed", summary: "✓ completed · 9 commits" });
  assert.equal(spoof.host.text.indexOf("9 commits"), -1);
  assert.match(spoof.host.text, /^✕ failed · 0 commits/);
  assert.equal(spoof.agent.text.indexOf("failed"), -1);

  const doc = makeDom();
  const el = h.buildAgentCardElement(doc, card);
  const host = el.querySelectorAll(`[${h.AGENT_CARD_SOURCE_ATTR}="host"]`);
  const agent = el.querySelectorAll(`[${h.AGENT_CARD_SOURCE_ATTR}="agent"]`);
  assert.equal(host.length, 1, "one host-attested section");
  assert.equal(agent.length, 2, "the outcome block and Agent says");
  assert.equal(host[0].getAttribute("class"), "bob-agent-card-facts-group bob-agent-card-attested");
  assert.equal(host[0].textContent, "Host-attested✓ completed · 2 commits · 1 artifact · ended 2026-12-14 19:05");
  for (const node of agent) {
    assert.equal(node.querySelector(`[${h.AGENT_CARD_SOURCE_ATTR}="host"]`), null, "no host facts nest in agent sections");
    assert.equal(node.textContent.indexOf("2 commits"), -1);
  }
  assert.equal(host[0].textContent.indexOf("Pictures copy"), -1);
  assert.equal(host[0].textContent.indexOf("Done"), -1);
});

test("AC-card-5: the card DOM reads top to bottom and renders agent text only as text", () => {
  const doc = makeDom();
  const card = cardFor({ ...DISPATCH, summary: "See [[secret]] and https://example.com/x", verify: "Open <a href=x>this</a>" });
  const el = h.buildAgentCardElement(doc, card);
  const classes = el.children.map((child) => child.getAttribute("class"));
  assert.deepEqual(classes, [
    "bob-agent-card-head",
    "bob-agent-card-task",
    "bob-agent-card-context",
    "bob-agent-card-outcome",
    "bob-agent-card-facts",
    "bob-agent-card-actions",
    "bob-agent-card-history",
    "bob-agent-card-hint",
  ]);
  assert.equal(el.querySelector("h2.bob-agent-card-name").textContent, "sase-1yx.9");
  assert.equal(el.querySelector(".bob-agent-card-pill").textContent, "✓ review · 3");
  assert.equal(el.querySelectorAll("a").length, 0, "no agent-authored link becomes an anchor");
  const actions = el.querySelectorAll(`[${h.AGENT_CARD_ACTION_ATTR}]`).map((node) => node.getAttribute(h.AGENT_CARD_ACTION_ATTR));
  assert.deepEqual(actions, ["open-note", "close", "history"], "Open note, Esc, and History only");
  assert.equal(el.querySelector("details.bob-agent-card-history").getAttribute("open"), null, "History starts collapsed");
  assert.equal(el.querySelector(".bob-agent-card-hint").textContent, "o open note · h history · esc close");
  const status = h.buildAgentCardElement(doc, cardFor({ ...CLAIMED, state: "held", reason: "route changed" }));
  assert.equal(status.children[1].getAttribute("class"), "bob-agent-card-status");
  assert.equal(status.children[1].textContent, "route changed");
});

test("AC-card-6: History reads the managed region's timeline only", () => {
  const ok = h.agentCardHistory(NOTE_TEXT);
  assert.equal(ok.state, "ok");
  assert.deepEqual(ok.entries.map((entry) => [entry.at, entry.text]), [
    ["2026-12-14 18:40", "claimed"],
    ["2026-12-14 18:51", "running · picked up on athena"],
    ["2026-12-14 19:05", "review"],
  ]);
  assert.equal(h.agentCardHistory("---\nagent: x\n---\n\n## Notes\n").state, "none");
  assert.equal(h.agentCardHistory(null).state, "unread");
  const dup = NOTE_TEXT.replace("## Notes", "<!-- bob:agent:begin v1 -->\n<!-- bob:agent:end -->");
  assert.equal(h.agentCardHistory(dup).state, "damaged");
  assert.equal(h.agentCardHistory(NOTE_TEXT.replace("bob:agent:end", "bob:agent:stop")).state, "damaged");
  const fenced = NOTE_TEXT.replace("## Notes", "```\n<!-- bob:agent:begin v1 -->\n```");
  assert.equal(h.agentCardHistory(fenced).state, "ok", "markers in a code fence do not count");
  // A saved SASE block in a longer fence can hold an unbalanced inner fence,
  // region markers, and timeline text without damaging or polluting History.
  const withRecipe = NOTE_TEXT.replace(
    "\n**Timeline**\n",
    [
      "",
      "**SASE block**",
      "",
      "````sase",
      "#plan Check fences",
      "```sh",
      "<!-- bob:agent:end -->",
      "**Timeline**",
      "",
      "- *2026-12-01 09:00* — fake event",
      "````",
      "",
      "**Timeline**",
      "",
    ].join("\n"),
  );
  const fromRecipe = h.agentCardHistory(withRecipe);
  assert.equal(fromRecipe.state, "ok", "unbalanced inner fence and markers stay inside the longer fence");
  assert.deepEqual(fromRecipe.entries.map((entry) => [entry.at, entry.text]), [
    ["2026-12-14 18:40", "claimed"],
    ["2026-12-14 18:51", "running · picked up on athena"],
    ["2026-12-14 19:05", "review"],
  ]);
  // A shorter plain closing fence inside the longer fence still does not close it.
  const withShortClose = NOTE_TEXT.replace(
    "\n**Timeline**\n",
    [
      "",
      "**SASE block**",
      "",
      "````sase",
      "```",
      "<!-- bob:agent:begin v1 -->",
      "**Timeline**",
      "- *2026-12-01 09:01* — still inside",
      "````",
      "",
      "**Timeline**",
      "",
    ].join("\n"),
  );
  const fromShortClose = h.agentCardHistory(withShortClose);
  assert.equal(fromShortClose.state, "ok");
  assert.equal(fromShortClose.entries.length, 3);
  const noEntries = NOTE_TEXT.replace(/- \*2026[^\n]*\n/g, "");
  assert.equal(h.agentCardHistory(noEntries).state, "empty");
  // Bryan's own Notes below the region never join History.
  const notes = NOTE_TEXT.replace("## Notes", "## Notes\n- *2026-12-15 09:00* — my own line");
  assert.equal(h.agentCardHistory(notes).entries.length, 3);
  const many = NOTE_TEXT.replace(
    "- *2026-12-14 19:05* — review",
    Array.from({ length: 40 }, (_, index) => `- *2026-12-14 19:${String(index + 10).padStart(2, "0")}* — event ${index}`).join("\n"),
  );
  const capped = h.agentCardHistory(many);
  assert.equal(capped.entries.length, h.AGENT_CARD_HISTORY_MAX);
  assert.equal(capped.earlier, 42 - h.AGENT_CARD_HISTORY_MAX);
  assert.equal(capped.entries[capped.entries.length - 1].text, "event 39", "newest kept, oldest first");

  const doc = makeDom();
  const body = doc.createElement("div");
  h.paintAgentCardHistory(body, capped, doc);
  assert.equal(body.querySelector(".bob-agent-card-history-earlier").textContent, "12 earlier events");
  assert.equal(body.querySelectorAll("li").length, 30);
  h.paintAgentCardHistory(body, h.agentCardHistory(dup), doc);
  assert.equal(body.textContent, "History unreadable: the managed region is damaged");
});

// --- Chips open the card -----------------------------------------------------

test("AC-card-7: only a dispatch chip is focusable and opens on click, Enter, or Space", () => {
  const dispatchModel = h.agentChipModel(h.agentNoteFactsFromFrontmatter(DISPATCH), NOW, "sase-1yx.9");
  const bindModel = h.agentChipModel(h.agentNoteFactsFromFrontmatter(BIND), NOW, "bob-cli-k3");
  assert.equal(dispatchModel.card, true);
  assert.equal(bindModel.card, false);
  assert.equal(bindModel.key, ["review", bindModel.text, bindModel.tooltip].join("\u0000"), "epic 1 keys are unchanged");
  assert.equal(h.agentChipModel(null, NOW, "x").card, false);

  const doc = makeDom();
  const host = h.buildAgentChipElement(doc, dispatchModel);
  let opened = 0;
  assert.equal(h.armAgentChipCard(host, () => { opened += 1; }), true);
  assert.equal(host.getAttribute("role"), "button");
  assert.equal(host.getAttribute("tabindex"), "0");
  assert.equal(host.getAttribute("aria-haspopup"), "dialog");
  assert.equal(host.getAttribute(h.AGENT_CARD_CHIP_ATTR), "true");
  assert.equal(host.getAttribute("aria-label"), dispatchModel.tooltip, "the tooltip is unchanged");
  assert.equal(host.dispatch("click").defaultPrevented, true);
  host.dispatch("keydown", { key: "Enter" });
  host.dispatch("keydown", { key: " " });
  host.dispatch("keydown", { key: "Enter", ctrlKey: true });
  host.dispatch("keydown", { key: "x" });
  assert.equal(opened, 3);
  assert.equal(host.dispatch("mousedown").defaultPrevented, true, "the caret stays put");

  // Re-arming swaps the opener without stacking listeners.
  let second = 0;
  h.armAgentChipCard(host, () => { second += 1; });
  host.dispatch("click");
  assert.equal(opened, 3);
  assert.equal(second, 1);
  assert.equal(host._listeners.click.length, 1);
  h.disarmAgentChipCard(host);
  assert.equal(host.getAttribute("role"), "img");
  assert.equal(host.getAttribute("tabindex"), null);
  assert.equal(host.getAttribute(h.AGENT_CARD_CHIP_ATTR), null);
  host.dispatch("click");
  assert.equal(second, 1, "a disarmed chip opens nothing");

  // A manual bind's chip host stays exactly as epic 1 drew it.
  const plain = h.buildAgentChipElement(doc, bindModel);
  assert.deepEqual(Object.keys(plain._attrs).sort(), ["aria-label", "class", "data-bob-agent-state", "data-bob-agent-tone", "data-tooltip-position", "role"]);
  assert.equal(Object.keys(plain._listeners).length, 0);
});

test("AC-card-8: the Live Preview widget arms dispatch chips and finds their line at click time", () => {
  const doc = makeDom();
  const previous = global.document;
  global.document = doc;
  try {
    const dispatchModel = h.agentChipModel(h.agentNoteFactsFromFrontmatter(DISPATCH), NOW, "sase-1yx.9");
    const bindModel = h.agentChipModel(h.agentNoteFactsFromFrontmatter(BIND), NOW, "bob-cli-k3");
    const calls = [];
    const open = (view, dom) => calls.push([view, dom]);
    const armed = new h.AgentChipWidget(dispatchModel, open).toDOM("VIEW");
    assert.equal(armed.getAttribute("role"), "button");
    armed.dispatch("click");
    assert.deepEqual(calls, [["VIEW", armed]]);
    const plain = new h.AgentChipWidget(bindModel, open).toDOM("VIEW");
    assert.equal(plain.getAttribute("role"), "img", "a manual bind's widget is never armed");
    assert.equal(new h.AgentChipWidget(dispatchModel).toDOM("VIEW").getAttribute("role"), "img", "no opener, no button");
    assert.equal(new h.AgentChipWidget(dispatchModel, open).eq(new h.AgentChipWidget(dispatchModel, open)), true);
    assert.equal(new h.AgentChipWidget(dispatchModel, open).eq(new h.AgentChipWidget(dispatchModel)), false);
    assert.equal(new h.AgentChipWidget(bindModel, open).eq(new h.AgentChipWidget(bindModel)), true, "epic 1 widgets compare as before");
  } finally {
    global.document = previous;
  }

  const plugin = cardPlugin({});
  const opened = [];
  plugin.openAgentCard = (request) => { opened.push(request); return "modal"; };
  const text = "- [ ] Two [[agents/2026/a-1|🤖 a-1]] and [[agents/2026/sase-1yx.9|🤖 sase-1yx.9]]";
  const second = h.agentLinkTokens(text)[1];
  const view = {
    posAtDOM: () => 100 + second.end,
    state: {
      doc: { lineAt: () => ({ from: 100, text }) },
      field: (field) => (field === editorInfoField ? { file: { path: "work.md" } } : null),
    },
  };
  assert.equal(plugin.openAgentCardFromEditorChip(view, {}), "modal");
  assert.deepEqual(opened, [{ pathPart: "agents/2026/sase-1yx.9", stem: "sase-1yx.9", sourcePath: "work.md", lineText: text }]);
  assert.equal(plugin.agentCardEditorOpener(), plugin.agentCardEditorOpener(), "one stable opener per plugin");
});

test("AC-card-9: Reading view arms dispatch chips, disarms reused hosts, and reads the source line", () => {
  const doc = makeDom();
  const plugin = cardPlugin({});
  const host = h.buildAgentChipElement(doc, h.agentChipModel(h.agentNoteFactsFromFrontmatter(DISPATCH), NOW, "s"));
  const opened = [];
  plugin.openAgentCard = (request) => { opened.push(request); return null; };
  const record = {
    el: doc.createElement("div"),
    ctx: { getSectionInfo: () => ({ text: `# Work\n\n${BIND_LINE}\n${LINE}\n`, lineStart: 2, lineEnd: 3 }) },
  };
  const target = { anchor: null, path: "agents/2026/sase-1yx.9", stem: "sase-1yx.9", sourcePath: "work.md", record };
  plugin.agentCardArmReadingChip(host, { card: true }, target);
  host.dispatch("click");
  assert.deepEqual(opened, [{ pathPart: "agents/2026/sase-1yx.9", stem: "sase-1yx.9", sourcePath: "work.md", lineText: LINE }]);
  plugin.agentCardArmReadingChip(host, { card: false }, target);
  assert.equal(host.getAttribute("role"), "img");
  host.dispatch("click");
  assert.equal(opened.length, 1);

  // Without section info, the owning list item's own text stands in.
  const li = doc.createElement("li");
  li.appendChild(doc.createTextNode("Fix images "));
  const anchor = li.appendChild(doc.createElement("a"));
  anchor.setAttribute("class", "internal-link");
  anchor.setAttribute("data-href", "agents/2026/sase-1yx.9");
  anchor.appendChild(doc.createTextNode("🤖 sase-1yx.9"));
  li.appendChild(h.buildAgentChipElement(doc, h.agentChipModel(null, NOW, "x")));
  const nested = li.appendChild(doc.createElement("ul"));
  nested.appendChild(doc.createTextNode("child row"));
  const text = plugin.agentCardReadingLineText({ ...target, anchor, record: { el: li, ctx: null } });
  assert.equal(h.agentCardTaskTitle(text), "Fix images");
});

// --- The modal ---------------------------------------------------------------

test("AC-card-10: opening reads the cache and one cachedRead, writes nothing, and paints History", async () => {
  const doc = makeDom();
  const app = fakeApp({ "agents/2026/sase-1yx.9.md": { frontmatter: DISPATCH, text: NOTE_TEXT } }, doc);
  const plugin = cardPlugin(app);
  const modal = plugin.openAgentCard({ pathPart: "agents/2026/sase-1yx.9", stem: "sase-1yx.9", sourcePath: "work.md", lineText: LINE });
  assert.ok(modal instanceof h.AgentCardModal);
  assert.equal(plugin.agentCardModal, modal);
  assert.equal(modal.cardEl.querySelector("h2.bob-agent-card-name").textContent, "sase-1yx.9");
  assert.equal(modal.cardEl.querySelector("div.bob-agent-card-history-body").textContent, "Reading History…");
  await modal.historyRead;
  assert.equal(modal.cardEl.querySelectorAll("li.bob-agent-card-history-row").length, 3);
  assert.deepEqual(app.calls.map((call) => call[0]), ["getFirstLinkpathDest", "getFileCache", "cachedRead"]);

  // A second open closes the first card; it never stacks.
  const again = plugin.openAgentCard({ pathPart: "agents/2026/sase-1yx.9", stem: "sase-1yx.9", sourcePath: "work.md", lineText: LINE });
  assert.equal(modal.closed, true);
  assert.equal(plugin.agentCardModal, again);
  await again.historyRead;
  assert.equal(app.calls.filter((call) => call[0] === "cachedRead").length, 2, "one cachedRead per open");

  // A link to no note still opens a truthful card, with nothing to open.
  const missing = plugin.openAgentCard({ pathPart: "agents/2026/gone", stem: "gone", sourcePath: "work.md", lineText: LINE });
  assert.equal(missing.cardEl.querySelector(".bob-agent-card-pill").textContent, "⋯ no status");
  assert.equal(missing.cardEl.querySelector(`button[${h.AGENT_CARD_ACTION_ATTR}="open-note"]`).getAttribute("disabled"), "true");
  await missing.historyRead;
  assert.equal(missing.cardEl.querySelector("div.bob-agent-card-history-body").textContent, "History unreadable");
});

test("AC-card-10a: the header pill names the assigned machine and the context keeps the observed host", () => {
  const machines = {
    machines: [{ name: "athena", label: "home", color: "blue" }, { name: "apollo", label: "rendezvous", color: "orange" }],
    defaultName: "athena",
    invalid: false,
  };
  const on = (frontmatter) => h.agentCardModel(
    h.agentFactsWithMachine(h.agentCardFactsFromFrontmatter(frontmatter), machines),
    { stem: "sase-1yx.9", lineText: LINE, now: NOW },
  );
  const card = on({ ...DISPATCH, dispatch_host: "apollo", host: "apollo" });
  assert.equal(card.pill.text, "✓ Review · apollo · 3");
  assert.equal(card.contextText, "Bob CLI · apollo · 14m");
  assert.equal(card.dispatchHost, "apollo");
  assert.equal(on({ ...DISPATCH, dispatch_host: "apollo", host: "athena" }).contextText, "Bob CLI · seen on athena · 14m");
  // A renamed machine is one machine, whichever of its names a note holds.
  machines.machines.push({ name: "hypnos", hosts: ["mac"], label: "laptop", color: "green" });
  const old = on({ ...DISPATCH, dispatch_host: "mac", host: "mac" });
  assert.equal(old.pill.text, "✓ Review · hypnos · 3");
  assert.equal(old.contextText, "Bob CLI · hypnos · 14m");
  assert.equal(on({ ...DISPATCH, dispatch_host: "apollo", host: "mac" }).contextText, "Bob CLI · seen on hypnos · 14m");

  const doc = makeDom();
  const pill = h.buildAgentCardElement(doc, card).querySelector(".bob-agent-card-pill");
  assert.equal(pill.textContent, card.pill.text);
  const name = pill.querySelector(".bob-agent-machine");
  assert.equal(name.textContent, "apollo");
  assert.equal(name.getAttribute("style"), "--bob-agent-machine-color: var(--color-orange)");

  // A chip repaints in place, and drops the hue with the name.
  const facts = (frontmatter, config) => h.agentFactsWithMachine(h.agentNoteFactsFromFrontmatter(frontmatter), config);
  const chip = h.buildAgentChipElement(doc, h.agentChipModel(facts({ ...DISPATCH, dispatch_host: "zeus" }, machines), NOW, "x"));
  assert.equal(chip.querySelector(".bob-agent-machine").getAttribute("class"), "bob-agent-machine is-unknown");
  const kept = chip.childNodes[0];
  h.paintAgentChipElement(chip, h.agentChipModel(facts({ ...DISPATCH, dispatch_host: "zeus" }, machines), NOW, "x"));
  assert.equal(chip.childNodes[0], kept, "an unchanged chip keeps its nodes");
  h.paintAgentChipElement(chip, h.agentChipModel(facts(DISPATCH, null), NOW, "x"));
  assert.equal(chip.querySelector(".bob-agent-machine"), null);
  assert.equal(chip.textContent, "✓ review · 3");
});

test("AC-card-11: keyboard: o opens the note, h toggles History, and q, Ctrl+[, and Close close", () => {
  const doc = makeDom();
  const app = fakeApp({ "agents/2026/sase-1yx.9.md": { frontmatter: DISPATCH, text: NOTE_TEXT } }, doc);
  const plugin = cardPlugin(app);
  const make = () => {
    const modal = new h.AgentCardModal(app, { plugin, model: cardFor(DISPATCH), file: { path: "agents/2026/sase-1yx.9.md" }, sourcePath: "work.md" });
    const handlers = [];
    modal.scope = { register(mods, key, handler) { handlers.push(handler); return handler; }, unregister() {} };
    modal.contentEl = doc.createElement("div");
    modal.contentEl.empty = function empty() { this.childNodes = []; };
    modal.modalEl = doc.createElement("div");
    modal.open();
    return { modal, handlers };
  };

  let { modal, handlers } = make();
  assert.equal(modal.modalEl.getAttribute("role"), "dialog");
  assert.equal(modal.modalEl.getAttribute("aria-modal"), "true");
  assert.equal(modal.modalEl.getAttribute("aria-label"), "Agent card · sase-1yx.9");
  const details = modal.cardEl.querySelector("details.bob-agent-card-history");
  modal.cardEl.dispatch("keydown", { key: "h" });
  assert.equal(details.getAttribute("open"), "", "h opens History");
  modal.cardEl.dispatch("keydown", { key: "h" });
  assert.equal(details.getAttribute("open"), null, "h folds it again");
  modal.cardEl.dispatch("keydown", { key: "o", ctrlKey: true });
  assert.equal(app.calls.length, 0, "a modified key is not a card key");
  const event = modal.cardEl.dispatch("keydown", { key: "o" });
  assert.equal(event.defaultPrevented, true);
  assert.equal(modal.closed, true, "Open note closes the card");
  assert.deepEqual(app.calls.at(-1), ["openLinkText", "agents/2026/sase-1yx.9.md", "work.md", false]);

  ({ modal, handlers } = make());
  assert.equal(handlers.length, 1, "q and Ctrl+[ go through the shared close keys");
  handlers[0]({ key: "q", target: modal.cardEl, preventDefault() {}, stopPropagation() {} });
  assert.equal(modal.closed, true);
  ({ modal, handlers } = make());
  handlers[0]({ key: "[", code: "BracketLeft", ctrlKey: true, preventDefault() {}, stopPropagation() {} });
  assert.equal(modal.closed, true);

  ({ modal } = make());
  const close = modal.cardEl.querySelector(`button[${h.AGENT_CARD_ACTION_ATTR}="close"]`);
  close.dispatch("click");
  assert.equal(modal.closed, true);
  assert.equal(modal.contentEl.childNodes.length, 0, "closing empties the card");
  assert.equal(app.calls.filter((call) => call[0] === "openLinkText").length, 1);
});

test("AC-card-20: taskAgents.open opens the card for an entry and reports its close once", async () => {
  const doc = makeDom();
  const app = fakeApp({ "agents/2026/sase-1yx.9.md": { frontmatter: DISPATCH, text: NOTE_TEXT } }, doc);
  const plugin = cardPlugin(app);
  plugin.agentWalkFolder = () => "agents";
  const api = plugin.taskAgentsApi();
  const [entry] = api.forTask({ path: "work.md", text: LINE });
  const closes = [];
  const open = (name, target) => api.open(target, {
    path: "work.md", text: LINE, onClose: () => closes.push([name, plugin.agentCardModal === null]),
  });

  const first = open("first", entry);
  assert.ok(first instanceof h.AgentCardModal);
  assert.deepEqual([first.stem, first.sourcePath, first.lineText], ["sase-1yx.9", "work.md", LINE]);
  assert.equal(first.model.task, "Fix images from Google Keep!");
  assert.deepEqual(closes, []);
  first.close();
  first.close();
  assert.deepEqual(closes, [["first", true]], "once, with the card already gone, though no note changed");

  // Another card replaces the open one, which closes it.
  const second = open("second", entry);
  const third = open("third", entry);
  assert.deepEqual(closes.map(([name]) => name), ["first", "second"]);
  assert.equal(second.closed, true);
  await third.historyRead;
  assert.equal(third.history.state, "ok");
  plugin.teardownAgentCard();
  assert.deepEqual(closes.map(([name]) => name), ["first", "second", "third"]);

  const missing = open("missing", { stem: "gone", pathPart: "agents/2026/gone" });
  assert.equal(missing.model.pill.text, "⋯ no status", "a missing note still opens, as its chip's card does");
  missing.close();
  const throwing = api.open(entry, { path: "work.md", text: LINE, onClose() { throw new Error("x"); } });
  assert.doesNotThrow(() => throwing.close());
  api.open(entry).close();

  for (const bad of [null, undefined, {}, { pathPart: "" }, { pathPart: 7 }]) assert.ok(open("bad", bad) === null);
  plugin.openAgentCard = () => { throw new Error("x"); };
  assert.ok(open("broken", entry) === null);
  assert.deepEqual(closes.map(([name]) => name), ["first", "second", "third", "missing"]);
});

test("AC-card-11a: Accept coalesces key repeats and repaints only after metadata changes", async () => {
  noticeCalls.length = 0;
  const notePath = "agents/2026/sase-1yx.9.md";
  const notes = { [notePath]: { frontmatter: { ...DISPATCH, state: "review" }, text: NOTE_TEXT } };
  const doc = makeDom();
  const app = fakeApp(notes, doc);
  const plugin = cardPlugin(app);
  plugin.agentCardActionsEnabled = () => true;
  const calls = [];
  let finishAction;
  plugin.agentCardSpawnJson = (args, decode, options) => {
    calls.push({ args, options });
    return new Promise((resolve) => { finishAction = resolve; });
  };
  const modal = plugin.openAgentCard({ pathPart: "agents/2026/sase-1yx.9", stem: "sase-1yx.9", sourcePath: "work.md", lineText: LINE });
  await modal.historyRead;
  const repeated = modal.cardEl.dispatch("keydown", { key: "Enter", repeat: true });
  assert.equal(repeated.defaultPrevented, false);
  modal.cardEl.dispatch("keydown", { key: "Enter" });
  modal.cardEl.dispatch("keydown", { key: "Enter" });
  assert.equal(calls.length, 1, "one verb is in flight for the card");
  assert.deepEqual(calls[0].args, ["agents", "accept", "-a", "sase-1yx.9", "--expect-state", "review", "-f", "json"]);
  assert.equal(modal.agentCardActionPending, true);
  finishAction({ ok: true, report: { ok: true, changed: true, state: "accepted" } });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(noticeCalls, ["Accepted and closed."]);
  assert.equal(modal.agentCardWaitingForMetadata, true);
  assert.equal(modal.cardEl.querySelector(".bob-agent-card-pill").textContent, "✓ review · 3", "the old card remains until cache refresh");

  notes[notePath].frontmatter = { ...DISPATCH, state: "accepted" };
  app.emitMetadataChanged(notePath);
  assert.equal(modal.agentCardWaitingForMetadata, false);
  assert.equal(modal.cardEl.querySelector(".bob-agent-card-pill").textContent, "✓ accepted");
  assert.deepEqual(modal.model.actions.map((action) => action.id), ["open-note", "close"]);
  modal.close();
});

test("AC-card-11b: Request changes shows its destination and pipes feedback on stdin", async () => {
  noticeCalls.length = 0;
  const notePath = "agents/2026/sase-1yx.9.md";
  const app = fakeApp({ [notePath]: { frontmatter: { ...DISPATCH, state: "review", size: "medium", visibility: "public" }, text: NOTE_TEXT } }, makeDom());
  const plugin = cardPlugin(app);
  plugin.agentCardActionsEnabled = () => true;
  const calls = [];
  plugin.agentCardSpawnJson = async (args, decode, options) => {
    calls.push({ args, options });
    return { ok: true, report: { ok: true, changed: true } };
  };
  const card = plugin.openAgentCard({ pathPart: "agents/2026/sase-1yx.9", stem: "sase-1yx.9", sourcePath: "work.md", lineText: LINE });
  await card.historyRead;
  card.cardEl.dispatch("keydown", { key: "r" });
  const feedback = card.feedbackModal;
  assert.ok(feedback);
  assert.equal(feedback.contentEl.querySelector(".bob-agent-card-feedback-destination").textContent, "→ Bob CLI 🌐");
  const textarea = feedback.contentEl.querySelector("textarea");
  const send = feedback.contentEl.querySelector("button[data-bob-agent-card-feedback=\"send\"]");
  assert.equal(send.disabled, true, "empty feedback cannot be sent");
  textarea.value = "Please include the retry behavior.";
  textarea.dispatch("input");
  assert.equal(send.disabled, false);
  assert.equal(await feedback.feedbackSubmit(), true);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].args, ["agents", "redo", "-a", "sase-1yx.9", "--expect-state", "review", "--feedback-file", "-", "-f", "json"]);
  assert.equal(calls[0].options.stdin, "Please include the retry behavior.");
  assert.equal(JSON.stringify(calls[0].args).includes("retry behavior"), false, "feedback is not command text");
  assert.equal(feedback.closed, true);
  assert.equal(card.agentCardWaitingForMetadata, true);
  assert.deepEqual(noticeCalls, ["Changes requested."]);
  card.close();
});

test("AC-card-11b: Request changes says who already started from this work, above the text", async () => {
  const notePath = "agents/2026/sase-1yx.9.md";
  const app = fakeApp({ [notePath]: { frontmatter: { ...DISPATCH, state: "review", size: "medium", visibility: "public" }, text: NOTE_TEXT }, "work.md": { text: "" } }, makeDom());
  const plugin = cardPlugin(app);
  plugin.agentCardActionsEnabled = () => true;
  const asked = [];
  let count = 0;
  plugin.agentWaitsStartedFrom = (place) => { asked.push(place); return count; };
  const card = plugin.openAgentCard({ pathPart: "agents/2026/sase-1yx.9", stem: "sase-1yx.9", sourcePath: "work.md", lineText: LINE });
  await card.historyRead;
  for (const [agents, text] of [
    [0, null],
    [1, "1 agent already started from this work · it won't see the redo"],
    [3, "3 agents already started from this work · they won't see the redo"],
  ]) {
    count = agents;
    card.agentCardAction("request-changes");
    const { contentEl, textarea } = card.feedbackModal;
    const caution = contentEl.querySelector(".bob-agent-card-feedback-caution");
    assert.equal(caution && caution.textContent, text);
    assert.equal(textarea.getAttribute("aria-describedby"), caution && caution.getAttribute("id"));
    if (caution) {
      const order = caution.parentNode.childNodes;
      assert.ok(order.indexOf(caution) < order.findIndex((node) => node === textarea || node.querySelector?.("textarea")));
    }
    card.feedbackModal.close();
  }
  assert.equal(asked.length, 3, "asked each time the step opens");
  assert.deepEqual(asked[0], { path: "work.md", blockId: "gkeep-images" });
  card.close();
});

test("AC-card-11c: missing visibility opens a blocked feedback modal without spawning bob", async () => {
  const notePath = "agents/2026/sase-1yx.9.md";
  const app = fakeApp({ [notePath]: { frontmatter: { ...DISPATCH, state: "review", size: "medium" }, text: NOTE_TEXT } }, makeDom());
  const plugin = cardPlugin(app);
  plugin.agentCardActionsEnabled = () => true;
  let spawns = 0;
  plugin.agentCardSpawnJson = async () => { spawns += 1; return { ok: true }; };
  const card = plugin.openAgentCard({ pathPart: "agents/2026/sase-1yx.9", stem: "sase-1yx.9", sourcePath: "work.md", lineText: LINE });
  await card.historyRead;
  card.agentCardAction("request-changes");
  const feedback = card.feedbackModal;
  assert.equal(feedback.contentEl.querySelector(".bob-agent-card-feedback-destination").textContent, "→ Checking visibility");
  const send = feedback.contentEl.querySelector("button[data-bob-agent-card-feedback=\"send\"]");
  assert.equal(send.disabled, true);
  feedback.textarea.value = "Please retry.";
  assert.equal(await feedback.feedbackSubmit(), false);
  assert.equal(spawns, 0);
  card.close();
});

test("AC-card-11d: action refusals become one sentence-case Notice with a fix", async () => {
  for (const [code, expected] of [
    ["agent_refused", "Ask Bryan to settle agent work."],
    ["state_conflict", "This run changed. Reopen the card and try again."],
  ]) {
    noticeCalls.length = 0;
    const notePath = "agents/2026/sase-1yx.9.md";
    const app = fakeApp({ [notePath]: { frontmatter: { ...DISPATCH, state: "held" }, text: NOTE_TEXT } }, makeDom());
    const plugin = cardPlugin(app);
    plugin.agentCardActionsEnabled = () => true;
    plugin.agentCardSpawnJson = async () => ({ ok: false, code });
    const card = plugin.openAgentCard({ pathPart: "agents/2026/sase-1yx.9", stem: "sase-1yx.9", sourcePath: "work.md", lineText: LINE });
    await card.historyRead;
    card.agentCardAction("drop");
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(noticeCalls, [expected]);
    assert.equal(/error/i.test(noticeCalls[0]), false);
    assert.equal(card.agentCardWaitingForMetadata, false);
    card.close();
  }
});

test("AC-card-11e: Notices use the safe copy and never echo private markers", async () => {
  const FEEDBACK = "ZX9Q_CARD_FEEDBACK_PRIV please retry the irrigation timer";
  const DETAIL = "ZX9Q_CARD_RESPONSE_PRIV leaked detail from bob";
  const notePath = "agents/2026/sase-1yx.9.md";

  noticeCalls.length = 0;
  const app = fakeApp({ [notePath]: { frontmatter: { ...DISPATCH, state: "review", size: "medium", visibility: "public" }, text: NOTE_TEXT } }, makeDom());
  const plugin = cardPlugin(app);
  plugin.agentCardActionsEnabled = () => true;
  const calls = [];
  plugin.agentCardSpawnJson = async (args, decode, options) => {
    calls.push({ args, options, decode });
    return { ok: true, report: { ok: true, changed: true, details: DETAIL, message: DETAIL } };
  };
  const card = plugin.openAgentCard({ pathPart: "agents/2026/sase-1yx.9", stem: "sase-1yx.9", sourcePath: "work.md", lineText: LINE });
  await card.historyRead;
  card.cardEl.dispatch("keydown", { key: "r" });
  const feedback = card.feedbackModal;
  const textarea = feedback.contentEl.querySelector("textarea");
  textarea.value = FEEDBACK;
  textarea.dispatch("input");
  assert.equal(await feedback.feedbackSubmit(), true);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].args, ["agents", "redo", "-a", "sase-1yx.9", "--expect-state", "review", "--feedback-file", "-", "-f", "json"]);
  assert.equal(calls[0].options.stdin, FEEDBACK, "feedback goes only on stdin");
  assert.equal(JSON.stringify(calls[0].args).includes(FEEDBACK), false, "feedback is not command text");
  assert.deepEqual(noticeCalls, ["Changes requested."]);
  assert.equal(noticeCalls.some((text) => text.includes("ZX9Q_CARD_FEEDBACK_PRIV") || text.includes("ZX9Q_CARD_RESPONSE_PRIV")), false);
  card.close();

  noticeCalls.length = 0;
  const refusedApp = fakeApp({ [notePath]: { frontmatter: { ...DISPATCH, state: "held" }, text: NOTE_TEXT } }, makeDom());
  const refusedPlugin = cardPlugin(refusedApp);
  refusedPlugin.agentCardActionsEnabled = () => true;
  const refusedCalls = [];
  refusedPlugin.agentCardSpawnJson = async (args, decode, options) => {
    refusedCalls.push({ args, options });
    return { ok: false, code: "agent_refused", message: DETAIL, details: DETAIL, error: { message: DETAIL } };
  };
  const refused = refusedPlugin.openAgentCard({ pathPart: "agents/2026/sase-1yx.9", stem: "sase-1yx.9", sourcePath: "work.md", lineText: LINE });
  await refused.historyRead;
  refused.agentCardAction("drop");
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(noticeCalls, ["Ask Bryan to settle agent work."]);
  assert.equal(noticeCalls[0].includes(DETAIL), false);
  assert.equal(JSON.stringify(refusedCalls[0].args).includes(DETAIL), false);
  refused.close();
});

// --- Email tasks -------------------------------------------------------------

const RUN_PATH = "agents/2026/sase-1yx.9.md";
const MAIL_LINK = "[[mail/2026/invoice|Made-up invoice]]";

// An open card, with actions on, for a run in review whose task note is
// `rows` (or cannot be read). `reply` is bob's `[stdout, exit code]`.
async function emailCard(rows, reply, closeAfter) {
  noticeCalls.length = 0;
  const app = fakeApp({
    [RUN_PATH]: { frontmatter: { ...DISPATCH, state: "review", task: "[[work#^email]]" }, text: NOTE_TEXT },
    "work.md": { text: rows && rows.join("\n") },
    "mail/2026/invoice.md": { frontmatter: { type: "[[mail]]", gmail_thread_id: "thread-1" } },
    "ref/invoice.md": { frontmatter: { type: "[[ref]]" } },
  }, makeDom());
  const plugin = cardPlugin(app);
  plugin.agentCardActionsEnabled = () => true;
  plugin.api = { closeAfter };
  plugin.agentCardSpawnJson = async (args, decode) => decode(JSON.stringify(reply[0]), "", reply[1]);
  const card = plugin.openAgentCard({ pathPart: "agents/2026/sase-1yx.9", stem: "sase-1yx.9", sourcePath: "work.md", lineText: LINE });
  await card.historyRead;
  await card.emailTaskRead;
  const accept = () => card.cardEl.querySelector(`button[${h.AGENT_CARD_ACTION_ATTR}="accept"]`);
  return {
    app,
    card,
    label: () => accept().querySelector(".bob-agent-card-action-label").textContent,
    hint: () => card.cardEl.querySelector(".bob-agent-card-hint").textContent,
    async accept() {
      card.agentCardAction("accept");
      await new Promise((resolve) => setImmediate(resolve));
    },
  };
}

test("Accept previews in place and reports only what bob actually closed or held", async () => {
  const { words, vectors } = require("../plugins/bob-ledger-tools/scripts/fixtures/close_after/vectors.json");
  const { promise, resolve } = Promise.withResolvers();
  const calls = [];
  const message = vectors.find((v) => v.id === "CA22").message;
  const at = await emailCard(["- [/] #task Build it ^email"], [{ ok: true, close_after: { message } }, 0], {
    mayClose: (tasks) => { calls.push(["mayClose", tasks]); return true; },
    preview: (task) => { calls.push(["preview", task]); return promise; },
  });
  const task = { path: "work.md", blockId: "email" };
  assert.deepEqual(calls, [["mayClose", [task]], ["preview", task]]);
  const { card } = at;
  const actions = card.cardEl.querySelector(".bob-agent-card-actions");
  const preview = card.cardEl.querySelector(".bob-agent-card-close-after");
  assert.equal(preview.textContent, "");
  assert.equal(at.label(), "Accept & close", "actions draw before the dry run returns");
  assert.equal(card.cardEl.children.indexOf(preview) + 1, card.cardEl.children.indexOf(actions));
  assert.equal(preview.getAttribute("aria-live"), "polite");
  resolve({ ok: true, report: {
    accept_message: words.accept,
    closed: [{ title: "Some report" }], held: [{ title: "Question" }], waiting: [{ title: "Later" }],
  } });
  await card.closeAfterRead;
  assert.equal(preview.textContent, words.accept);
  assert.equal(card.cardEl.querySelector(".bob-agent-card-actions"), actions);
  assert.equal(at.app.calls.filter(([name]) => name === "read").length, 1);
  await at.accept();
  assert.deepEqual(noticeCalls, ["Accepted and closed.\n" + message]);
  card.close();
});

test("Accept skips unnecessary previews and never updates a dismissed card", async () => {
  const row = "- [ ] #task Work ^email";
  let checked = 0;
  let previews = 0;
  for (const text of [row, "- [x] #task Done ^email", "- [ ] #task Gone ^other", `- [ ] #task ${MAIL_LINK} ^email`]) {
    const { card } = await emailCard([text], null, {
      mayClose() { checked++; return false; },
      preview() { previews++; },
    });
    card.close();
  }
  assert.equal(checked, 1);
  assert.equal(previews, 0);
  const { promise, resolve } = Promise.withResolvers();
  const { card } = await emailCard([row], null, { mayClose: () => true, preview: () => promise });
  const preview = card.cardEl.querySelector(".bob-agent-card-close-after");
  card.close();
  resolve({ ok: true, report: { accept_message: "Late", closed: [{ title: "Late" }] } });
  await card.closeAfterRead;
  assert.equal(preview.textContent, "");
});

test("Accept uses bob's sentence verbatim and stays quiet for old, held-only or failed dry runs", async () => {
  const closed = ["First", "Second", "Third", "Fourth", "Fifth"].map((title) => ({ title }));
  const message = "Accepting also closes “First”, “Second” and 3 more";
  for (const [result, expected] of [
    [{ ok: true, report: { closed, accept_message: message } }, message],
    [{ ok: true, report: { closed, message: "also closed" } }, ""],
    [{ ok: true, report: { closed: [], held: [{ title: "First" }] } }, ""],
    [{ ok: false }, ""],
  ]) {
    const { card } = await emailCard(["- [ ] #task Work ^email"], null, {
      mayClose: () => true, preview: async () => result,
    });
    await card.closeAfterRead;
    assert.equal(card.cardEl.querySelector(".bob-agent-card-close-after").textContent, expected);
    card.close();
  }
});

test("AC-card-17: the button reads Accept only when the bound task is a Gmail Task", async () => {
  for (const [why, ...rows] of [
    ["a link on the line", "# Work", `- [/] #task Answer ${MAIL_LINK} ^email`],
    ["a task that is only a link", `- [ ] #task ${MAIL_LINK} ^email`],
    ["a link-only child bullet", "- [/] #task Answer the invoice ^email", `\t- ${MAIL_LINK}`],
    ["a Done email task", `- [x] #task Answer ${MAIL_LINK} ^email`],
  ]) {
    const { app, card, label, hint } = await emailCard(rows);
    assert.equal(label(), "Accept", why);
    assert.match(hint(), /^↵ accept · /, why);
    assert.equal(app.calls.filter((call) => call[0] === "read").length, 1, "one read of the task's note per open");
    card.close();
  }
  for (const [why, ...rows] of [
    ["an ordinary task", "- [/] #task Fix it ^email"],
    ["a link to another kind of note", "- [/] #task Read [[ref/invoice]] ^email"],
    ["a prose mention in a child", "- [/] #task Fix it ^email", `\t- see ${MAIL_LINK} for why`],
    ["another task's email", "- [/] #task Fix it ^email", `- [ ] #task Answer ${MAIL_LINK} ^other`],
    ["a task that is gone", `- [/] #task Answer ${MAIL_LINK} ^moved`],
  ]) {
    const { card, label, hint } = await emailCard(rows);
    assert.equal(label(), "Accept & close", why);
    assert.match(hint(), /^↵ accept & close · /, why);
    card.close();
  }
  const unreadable = await emailCard(null);
  assert.equal(unreadable.label(), "Accept & close", "an unreadable task keeps the usual label");
  unreadable.card.close();
  assert.equal(unreadable.card.setEmailTask(), false, "a late read never touches a closed card");
});

test("AC-card-18: Accept says what it did with the email task", async () => {
  const email = [`- [/] #task Answer ${MAIL_LINK} ^email`];
  const accepted = { ok: true, changed: true, state: "accepted", task_changed: false };
  const refused = (code) => [{ ok: false, error: { code, message: "ZX9Q_CARD_RESPONSE_PRIV" } }, 2];
  for (const [why, rows, reply, notice] of [
    ["an open email task", email, [{ ...accepted, task_left_open: "gmail" }, 0], "Accepted. The email task is still open."],
    ["an email task the card could not read", null, [{ ...accepted, task_left_open: "gmail" }, 0], "Accepted. The email task is still open."],
    ["a run already accepted elsewhere", email, [{ ...accepted, changed: false }, 0], "Accepted."],
    ["an ordinary task", ["- [/] #task Fix it ^email"], [{ ...accepted, task_changed: true }, 0], "Accepted and closed."],
    ["an email task under an ordinary one", ["- [/] #task Fix it ^email"], refused("mail_close_confirmation_required"),
      "Close the email task under this one first, then accept again."],
    ["a failure names the button", email, refused("vault_error"), "Accept could not finish. Try again."],
  ]) {
    const at = await emailCard(rows, reply);
    await at.accept();
    assert.deepEqual(noticeCalls, [notice], why);
    assert.equal(at.card.agentCardActionPending, reply[0].ok, "only a refused card can be used again at once");
    at.card.close();
  }
});

test("AC-card-19: a card that repaints in review keeps the Accept label", async () => {
  const at = await emailCard([`- [/] #task Answer ${MAIL_LINK} ^email`], [{ ok: true, task_left_open: "gmail" }, 0]);
  await at.accept();
  at.app.emitMetadataChanged(RUN_PATH);
  assert.equal(at.card.agentCardWaitingForMetadata, false);
  assert.equal(at.label(), "Accept");
  at.card.close();
});

test("AC-card-12: the command opens the card for the agent link under the caret", () => {
  const plugin = cardPlugin({});
  const commands = [];
  plugin.addCommand = (command) => commands.push(command);
  plugin.setupAgentCard();
  assert.deepEqual(commands.map((command) => [command.id, command.name]), [["open-agent-card", "Open agent card"]]);
  const opened = [];
  plugin.openAgentCard = (request) => opened.push(request);
  const text = "- [ ] Two [[agents/2026/a-1|🤖 a-1]] and [[agents/2026/sase-1yx.9|🤖 sase-1yx.9]]";
  const editor = (line, ch) => ({ getCursor: () => ({ line: 0, ch }), getLine: () => line });
  const view = { file: { path: "work.md" } };
  const check = commands[0].editorCheckCallback;
  assert.equal(check(true, editor("- [ ] no agent here", 3), view), false, "hidden off agent-linked lines");
  assert.equal(check(true, editor(text, 3), view), true);
  assert.equal(opened.length, 0, "checking opens nothing");
  assert.equal(check(false, editor(text, text.indexOf("sase-1yx.9") + 2), view), true);
  assert.equal(check(false, editor(text, 0), view), true);
  assert.deepEqual(opened.map((request) => request.stem), ["sase-1yx.9", "a-1"]);
  assert.equal(opened[0].sourcePath, "work.md");
  assert.equal(opened[0].lineText, text);
});

// --- Contracts -----------------------------------------------------------------

test("AC-card-13: card mutations stay behind bob verbs, never write directly or poll", () => {
  for (const name of ["142n-agent-card-model.js", "271l-plugin-agent-card.js", "142o-agent-gateway-model.js", "142z-agent-evidence-model.js", "271m-plugin-agent-gateway.js", "271u-plugin-agent-evidence.js"]) {
    const source = fs.readFileSync(path.join(ROOT, "src", name), "utf8");
    for (const forbidden of [
      "child_process", "execFile", "vault.modify", "vault.process", "vault.create",
      "vault.append", "vault.adapter", "processFrontMatter", "setInterval", "requestAnimationFrame", "subscribeMinuteTick",
    ]) {
      assert.equal(source.indexOf(forbidden), -1, `${name} must not use ${forbidden}`);
    }
    assert.ok(source.split("\n").length <= 1000, `${name} stays within the fragment cap`);
  }
  const plugin = fs.readFileSync(path.join(ROOT, "src", "271l-plugin-agent-card.js"), "utf8");
  assert.equal((plugin.match(/cachedRead\(/g) || []).length, 1, "one cachedRead per open");
  assert.match(plugin, /bobSpawnJson/, "enabled actions use the shared bob command boundary");
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "src", "fragments.json"), "utf8"));
  const order = manifest.fragments || manifest;
  assert.ok(order.indexOf("142n-agent-card-model.js") === order.indexOf("142m-agent-chips.js") + 1);
  assert.ok(order.indexOf("271l-plugin-agent-card.js") === order.indexOf("271k-plugin-agent-chips-reading.js") + 1);
});

test("AC-card-14: styles.css: stacked actions on narrow widths, forced colors, no motion, separate trust sections", () => {
  const css = fs.readFileSync(path.join(ROOT, "styles.css"), "utf8");
  const start = css.indexOf("/* Agent card");
  assert.ok(start !== -1, "the card has its own section");
  const rest = css.slice(start + 1);
  const end = rest.search(/\n\/\* (?!Agent card)/);
  const section = end === -1 ? rest : rest.slice(0, end);
  assert.ok(section.indexOf(".bob-agent-card-attested {") !== -1);
  assert.ok(section.indexOf(".bob-agent-card-claims {") !== -1);
  assert.match(section, /\.bob-agent-card-claims \{[^}]*dashed/, "agent claims are drawn apart from attested facts");
  assert.match(section, /@media \(max-width: [0-9]+px\) \{[^@]*\.bob-agent-card-actions \{[^}]*flex-direction: column/, "actions stack on narrow widths");
  assert.ok(section.indexOf("@media (forced-colors: active)") !== -1);
  assert.ok(section.indexOf("@media (prefers-reduced-motion: reduce)") !== -1);
  assert.equal(/animation:(?!\s*none\b)/.test(section), false, "the card never animates");
  assert.equal(/transition:(?!\s*none\b)/.test(section), false, "the card never transitions");
  assert.ok(section.indexOf(`.bob-agent-chip[${h.AGENT_CARD_CHIP_ATTR}="true"]`) !== -1, "an openable chip shows its affordance");
  assert.match(section, /\[data-bob-agent-card="true"\]:focus-visible \{/);
});

test("AC-card-15: docs describe the card actions and default-off switch", () => {
  const doc = fs.readFileSync(path.join(DOCS, "agent-chips.md"), "utf8").replace(/\s+/g, " ");
  for (const phrase of ["Agent Card", "Open agent card", "Host-attested", "Agent says", "Check it", "History", "Open note", "Accept & close", "**Accept**", "The email task is still open.", "Request changes", "Drop", "agent_card.actions: true", "Checking visibility"]) {
    assert.ok(doc.indexOf(phrase) !== -1, `docs mention ${phrase}`);
  }
});

test("AC-card-16: card shows non-direct mode, progress, and inert report_artifact in Host-attested", () => {
  const planFacts = h.agentCardFactsFromFrontmatter({
    ...DISPATCH,
    mode: "plan",
    size: "large",
    visibility: "private",
    progress: "Drafting plan · 2/4",
    report_artifact: "file:explicit:plan-42",
  });
  const planCard = h.agentCardModel(planFacts, { stem: "sase-1yx.9", lineText: LINE, now: NOW });
  assert.equal(planCard.contextText, "Bob CLI 🔒 · Plan · large · athena · 14m");
  assert.equal(planCard.status, "Drafting plan · 2/4");
  assert.equal(planCard.host.items.some((item) => item.key === "reportArtifact"), true);
  assert.equal(
    planCard.host.text,
    "✓ completed · 2 commits · 1 artifact · report file:explicit:plan-42 · ended 2026-12-14 19:05",
  );
  assert.equal(planCard.agent.text.indexOf("file:explicit:plan-42"), -1);

  const researchCard = cardFor({ ...DISPATCH, mode: "research", size: "medium", visibility: "public" });
  assert.equal(researchCard.contextText, "Bob CLI 🌐 · Research · medium · athena · 14m");

  const directCard = cardFor({ ...DISPATCH, mode: "direct", size: "small", visibility: "private" });
  assert.equal(directCard.contextText, "Bob CLI 🔒 · small · athena · 14m", "direct omits mode badge");

  const doc = makeDom();
  const hostileFacts = h.agentCardFactsFromFrontmatter({
    ...DISPATCH,
    report_artifact: "file:explicit:plan-<img onerror=alert(1)> [[other]]",
  });
  const hostileCard = h.agentCardModel(hostileFacts, { stem: "sase-1yx.9", lineText: LINE, now: NOW });
  const el = h.buildAgentCardElement(doc, hostileCard);
  const hostBox = el.querySelector(`[${h.AGENT_CARD_SOURCE_ATTR}="host"]`);
  assert.ok(hostBox);
  assert.equal(hostBox.querySelector("a"), null, "report_artifact never renders an executable link");
  assert.equal(hostBox.querySelector("img"), null, "report_artifact renders strictly as text");
  assert.ok(hostBox.textContent.includes("report file:explicit:plan-<img onerror=alert(1)> [[other]]"));
});

test("AC-card-17: Host-attested names a swarm of two or more agents, and nothing else", () => {
  const swarm = cardFor({ ...DISPATCH, agent_count: 7 });
  assert.equal(swarm.host.text, "✓ completed · 2 commits · 1 artifact · 7 agents · ended 2026-12-14 19:05");
  assert.equal(swarm.host.items.find((item) => item.key === "agentCount").text, "7 agents");

  const pair = cardFor({ ...DISPATCH, agent_count: "2" });
  assert.match(pair.host.text, /1 artifact · 2 agents · ended/, "a count written as text reads the same");

  const doc = makeDom();
  const el = h.buildAgentCardElement(doc, swarm);
  const hostBox = el.querySelector(`[${h.AGENT_CARD_SOURCE_ATTR}="host"]`);
  assert.equal(hostBox.textContent, "Host-attested✓ completed · 2 commits · 1 artifact · 7 agents · ended 2026-12-14 19:05");

  // One agent, a missing value, and anything that is not a whole count add nothing.
  const plain = cardFor(DISPATCH).host.text;
  assert.equal(plain, "✓ completed · 2 commits · 1 artifact · ended 2026-12-14 19:05");
  for (const agent_count of [1, 0, -3, 2.5, "many", null, undefined]) {
    const card = cardFor({ ...DISPATCH, agent_count });
    assert.equal(card.host.text, plain, `agent_count ${JSON.stringify(agent_count)} is not shown`);
    assert.equal(card.host.items.some((item) => item.key === "agentCount"), false);
  }
});

// --- Evidence ----------------------------------------------------------------

const SHA = "7c4c9e0d1f2a3b4c5d6e7f8091a2b3c4d5e6f708";
const COMMIT_URL = `https://github.com/bobs-org/bob-cli/commit/${SHA}`;
const FILE_REF = "file:explicit:70dc38d0a1b2c3d4e5f60718";
const HOSTS = ["github.com"];

// An agent note as Bob writes it, with `body` between the callout and the
// timeline.
function evidenceNote(...body) {
  return [
    "---", "agent: sase-1yx.9", "---",
    "<!-- bob:agent:begin v1 -->",
    "> [!success] ✓ Review · since 2026-12-14 19:05",
    ...body,
    "", "**Timeline**", "", "- *2026-12-14 19:05* — review",
    "<!-- bob:agent:end -->", "", "## Notes", "- not evidence",
  ].join("\n");
}
const listed = (...items) => evidenceNote("", `**Evidence (${items.length})**`, "", ...items.map((item) => `- ${item}`));
const evidenceOf = (...items) => h.agentCardEvidence(listed(...items)).items;
const rowOf = (item, context = { hosts: HOSTS }) => h.agentEvidenceRow(evidenceOf(item)[0], context);

test("AC-evidence-1: every suffix form Bob writes is read, and nothing else is", () => {
  const items = evidenceOf(
    `${SHA} · [open ↗](${COMMIT_URL})`,
    `${SHA} · [open in bob-cli ↗](${COMMIT_URL})`,
    "plan:202612/a.md · [current ↗](https://github.com/o/r--plans/blob/main/202612/a.md)",
    `${SHA} · [unverified ↗](${COMMIT_URL})`,
    `${SHA} · \`not found\``,
    "plain text",
    "two · [open ↗](https://github.com/a) · [open ↗](https://github.com/b)",
  );
  assert.deepEqual(items.map(({ text, status, url, project }) => [text, status, url, project]), [
    [SHA, "linked", COMMIT_URL, ""],
    [SHA, "linked", COMMIT_URL, "bob-cli"],
    ["plan:202612/a.md", "current", "https://github.com/o/r--plans/blob/main/202612/a.md", ""],
    [SHA, "unverified", COMMIT_URL, ""],
    [SHA, "missing", "", ""],
    ["plain text", "", "", ""],
    ["two · [open ↗](https://github.com/a)", "linked", "https://github.com/b", ""],
  ], "only the last suffix comes off");
  for (const body of [
    `x · [Open ↗](${COMMIT_URL})`, `x · [open in a b ↗](${COMMIT_URL})`, `x · [open in  ↗](${COMMIT_URL})`,
    "x · [open ↗](http://github.com/a)", "x · [open ↗]()", "x · [open ↗](https://github.com/a(b))", `x · [open ↗](${COMMIT_URL}) y`,
  ]) {
    assert.deepEqual([h.agentEvidenceItem(body).text, h.agentEvidenceItem(body).url], [body, ""], body);
  }
});

test("AC-evidence-2: the suffix is matched before Bob's escapes are undone", () => {
  // What Bob stores for an agent's own suffix-like text.
  const forged = rowOf("foo · \\[open ↗\\](https://github.com/evil)");
  assert.equal(forged.url, "");
  assert.equal(forged.copy, "foo · [open ↗](https://github.com/evil)");
  assert.equal(evidenceOf("foo · \\`not found\\`")[0].status, "");
  assert.equal(evidenceOf("foo · \\`not found\\`")[0].text, "foo · `not found`");
  const plain = [
    ["\\[\\[link\\]\\] \\`code\\` \\#tag a\\:\\:b \\$1 \\$2", "[[link]] `code` #tag a::b $1 $2"],
    ["&lt;b>&lt;\\% 50%&#37; &#127813;", "<b><% 50%% 🍅"],
    ["a \\\\\\[ b", "a \\[ b"],
    ["C:\\dir trailing \\", "C:\\dir trailing \\"],
    ["1\\. first \\^id", "1. first ^id"],
  ];
  for (const [stored, raw] of plain) assert.equal(h.agentEvidencePlainText(stored), raw);
});

test("AC-evidence-3: none, unreported, unreadable, and rows that are not evidence", () => {
  const read = (text) => { const { state, items, reason } = h.agentCardEvidence(text); return [state, items.length, reason]; };
  assert.deepEqual(read(evidenceNote("", "**Evidence** — none: Vault sync commits \\[it\\]")), ["none", 0, "Vault sync commits [it]"]);
  assert.deepEqual(read(evidenceNote("", "**Evidence** — none")), ["none", 0, ""]);
  assert.deepEqual(read(evidenceNote()), ["unreported", 0, ""]);
  assert.deepEqual(read(evidenceNote("", "**Evidence (2)**", "")), ["none", 0, ""], "as Bob reads an empty list");
  for (const text of [undefined, null, "", "# No region", evidenceNote().replace("<!-- bob:agent:end -->", ""), listed("a") + "\n<!-- bob:agent:begin v2 -->"]) {
    assert.deepEqual(read(text), ["unreadable", 0, ""]);
  }

  const fenced = h.agentCardEvidence(evidenceNote(
    "", "**SASE block**", "", "````sase @apollo", "```", "**Evidence (1)**", "- fake from the recipe", "<!-- bob:agent:end -->", "````",
    "", "**Evidence (2)**", "", "- one", "- two",
    "", "> [!abstract]- Contributions (1)", "> **cdx** · gpt · 6m · x", "> - a ref",
    "", "**Requested changes**", "", "- **id:** 1", "- **feedback:** more",
  ));
  assert.deepEqual(fenced.items.map(({ text }) => text), ["one", "two"]);
  const crlf = h.agentCardEvidence(listed("one", "two").replace(/\n/g, "\r\n"));
  assert.deepEqual(crlf.items.map(({ text }) => text), ["one", "two"]);
});

test("AC-evidence-4: an address opens only when Bob's own rules allow it, in a suffix and on its own", () => {
  const custom = ["github.com", "docs.example.test"];
  for (const url of [COMMIT_URL, "https://github.com/a%28b%29?q=1#L10", "https://GitHub.com/a", "https://docs.example.test"]) {
    assert.equal(h.agentEvidenceUrl(url, custom), url);
    assert.equal(rowOf(url, { hosts: custom }).url, url, `alone: ${url}`);
    assert.equal(h.agentEvidenceRow(h.agentEvidenceItem(`x · [open ↗](${url})`), { hosts: custom }).url, url, `suffix: ${url}`);
  }
  const refused = [
    "http://github.com/a", "HTTPS://github.com/a", "https://evil.example/a", "https://github.com.evil.example/a", "https://api.github.com/a",
    "https://github.com:443/a", "https://github.com:8443/a", "https://user@github.com/a", "https://user:pw@github.com/a", "https://github.com@evil.example/",
    "https://github.com\\@evil.example/", "https://github.com/a%zz", "https://github.com/a%2", "https://github.com/a b", "https://github.com/a\u202eb",
    "https://github.com/a\u0007b", "https://github.com/a\u200fb", "https:///github.com/a", "https://gith%75b.com/a", "https://github.com./a", "https://",
    `https://github.com/${"a".repeat(2048)}`, `https://github.com/${"é".repeat(1020)}`, "javascript:alert(1)", "obsidian://open?vault=x", "//github.com/a", "",
  ];
  for (const url of refused) {
    assert.equal(h.agentEvidenceUrl(url, custom), "", JSON.stringify(url));
    const alone = h.agentEvidenceRow({ text: url, status: "", url: "", project: "" }, { hosts: custom });
    assert.deepEqual([alone.url, alone.copy], ["", url]);
    const suffix = h.agentEvidenceRow({ text: "x", status: "current", url, project: "" }, { hosts: custom });
    assert.deepEqual([suffix.url, suffix.copy, suffix.place], ["", "x", url ? "" : "latest version"]);
  }
  const blocked = h.agentEvidenceRow(h.agentEvidenceItem("x · [open ↗](https://evil.example/a)"), { hosts: HOSTS });
  assert.match(blocked.tooltip, /^x\nhttps:\/\/evil\.example\/a\nThis address isn't allowed/);
  assert.equal(rowOf(COMMIT_URL, { hosts: [] }).url, "", "an empty list allows none");

  const hosts = (agents) => [...h.agentEvidenceHostsFromParsed({ agents })];
  assert.deepEqual(hosts(undefined), HOSTS);
  assert.deepEqual(hosts({ folder: "agents" }), HOSTS);
  assert.deepEqual(hosts({ evidence_link_hosts: null }), HOSTS);
  assert.deepEqual(hosts({ evidence_link_hosts: [] }), []);
  assert.deepEqual(hosts({ evidence_link_hosts: [" Docs.Example.test "] }), ["docs.example.test"]);
  for (const bad of ["github.com", [1], ["https://github.com"], ["github.com:443"], ["github.com", ""]]) {
    assert.deepEqual(hosts({ evidence_link_hosts: bad }), [], "a list Bob refuses allows none");
  }
});

test("AC-evidence-5: rows name what they are, where it is, and what they do", () => {
  const row = (item, context) => { const { kind, title, place, url, copy } = rowOf(item, { hosts: HOSTS, ...context }); return [kind, title, place, url ? "opens" : copy]; };
  const blob = (repo, file) => `https://github.com/o/${repo}/blob/main/${file}`;
  assert.deepEqual(row(`${SHA} · [open ↗](${COMMIT_URL})`), ["Commit", "7c4c9e0", "bob-cli", "opens"]);
  assert.deepEqual(row(COMMIT_URL), ["Commit", "7c4c9e0", "bob-cli", "opens"]);
  assert.deepEqual(row(`${SHA} · [unverified ↗](${COMMIT_URL})`), ["Commit", "7c4c9e0", "bob-cli · not checked", "opens"]);
  assert.deepEqual(row(`${SHA} · \`not found\``), ["Commit", "7c4c9e0", "not found", SHA]);
  assert.deepEqual(row(SHA), ["Commit", "7c4c9e0", "", SHA]);
  assert.deepEqual(row(`research:202612/queue/queue_capacity.md · [current ↗](${blob("r--research", "202612/queue/queue_capacity.md")})`), ["Research", "queue_capacity", "latest version", "opens"]);
  assert.deepEqual(row(`plan:202612/a.md · [open in sase ↗](${blob("r--plans", "202612/a.md")})`), ["Plan", "a", "sase", "opens"]);
  assert.deepEqual(row("research:202612/a.md"), ["Research", "a", "", "research:202612/a.md"]);
  assert.deepEqual(row("bead:dev-4z"), ["Bead", "dev-4z", "", "bead:dev-4z"]);
  assert.deepEqual(row("agent:dev-4z--review"), ["Agent", "dev-4z--review", "", "agent:dev-4z--review"]);
  assert.deepEqual(row(blob("dev--beads", "pages/dev-4z/README.md")), ["Bead", "dev-4z", "", "opens"]);
  assert.deepEqual(row("https://github.com/o/r/pull/12"), ["PR", "o/r#12", "", "opens"]);
  assert.deepEqual(row("https://github.com/o/r/issues/7#issuecomment-1"), ["Issue", "o/r#7", "", "opens"]);
  assert.deepEqual(row("https://github.com/o/r/actions/runs/5/"), ["Link", "github.com/o/r/actions/runs/5", "", "opens"]);
  assert.deepEqual(row("All 40 tests pass"), ["Note", "All 40 tests pass", "", "All 40 tests pass"]);
  assert.deepEqual(row("src/a/b.rs"), ["Note", "b.rs", "", "src/a/b.rs"]);
  assert.deepEqual(row("constructor:x"), ["Note", "constructor:x", "", "constructor:x"]);

  assert.deepEqual(row(FILE_REF), ["File", "70dc38d0", "", `sase artifact open ${FILE_REF}`]);
  assert.deepEqual(row(FILE_REF, { host: "apollo" }), ["File", "70dc38d0", "run on apollo", `sase artifact open ${FILE_REF}`]);
  for (const text of [`${FILE_REF}; rm -rf x`, `see ${FILE_REF}`, FILE_REF.toUpperCase(), `${FILE_REF}0`, FILE_REF.slice(0, -1), FILE_REF.replace("explicit", "other")]) {
    assert.equal(rowOf(text, { hosts: HOSTS, host: "apollo" }).copy, text, "only a whole reference becomes a command");
  }
  const full = rowOf(`${SHA} · [unverified ↗](${COMMIT_URL})`);
  assert.equal(full.tooltip, `${SHA}\n${COMMIT_URL}\nOpens in the browser`);
  assert.ok(full.label.startsWith("Commit, 7c4c9e0, bob-cli · not checked. ") && full.label.includes(SHA) && full.label.includes(COMMIT_URL));
});

test("AC-evidence-6: the section says what is known, before and after the note is read", () => {
  const view = (frontmatter, text) => h.agentEvidenceView(
    h.agentCardFactsFromFrontmatter(frontmatter) && cardFor(frontmatter).evidence, text === undefined ? null : h.agentCardEvidence(text), { hosts: HOSTS });
  assert.equal(view(CLAIMED), null, "nothing returned");
  assert.equal(view(CLAIMED, evidenceNote()), null);
  assert.equal(view({ ...DISPATCH, evidence: "x" }), null, "a damaged note has no section");
  assert.deepEqual([view(DISPATCH).state, view(DISPATCH).waiting, view(DISPATCH).count], ["loading", 3, "3"]);
  assert.equal(view({ ...DISPATCH, evidence: 9000000 }).waiting, 3, "an unchecked count never becomes rows");
  assert.equal(view({ ...DISPATCH, evidence: 0 }).waiting, 1);

  const short = view(DISPATCH, listed("a", "b"));
  assert.deepEqual([short.rows.length, short.count, short.text, short.opensNote], [2, "2", "Showing 2 of 3 reported.", true]);
  const many = view({ ...DISPATCH, evidence: 12 }, listed(...Array.from({ length: 12 }, (_, at) => `item ${at}`)));
  assert.deepEqual([many.rows.length, many.text], [12, ""], "every item gets a row");
  for (const text of ["", evidenceNote(), listed("a").replace("<!-- bob:agent:end -->", "")]) {
    assert.deepEqual([view(DISPATCH, text).state, view(DISPATCH, text).text, view(DISPATCH, text).opensNote], ["unreadable", "Could not read the evidence.", true]);
  }
  const thin = { ...DISPATCH, state: "review_thin", evidence: 0 };
  const none = view(thin, evidenceNote("", "**Evidence** — none: No repo changed"));
  assert.deepEqual([none.state, none.text, none.thin], ["none", "None: No repo changed", true]);
  assert.deepEqual([view(thin, evidenceNote("", "**Evidence** — none")).text, view({ ...DISPATCH, evidence: 0 }, evidenceNote()).thin], ["None", false]);
});

function openEvidenceCard(frontmatter, text, { actions = true } = {}) {
  const doc = makeDom();
  const copied = [];
  doc.defaultView = { setTimeout: (work) => work(), navigator: { clipboard: { writeText: async (value) => { copied.push(value); } } } };
  const app = fakeApp({ "agents/2026/sase-1yx.9.md": { frontmatter, text } }, doc);
  const plugin = cardPlugin(app);
  plugin.agentCardActionsEnabled = () => actions;
  plugin.agentCardReadEmailTask = async () => false;
  const ran = [];
  plugin.agentCardRunAction = async (_modal, action) => { ran.push(action); };
  plugin.agentRunLogFromCard = async () => { ran.push("log"); };
  const open = LedgerToolsPlugin.prototype.openAgentCard;
  const setUp = h.AgentCardModal.prototype.onOpen;
  h.AgentCardModal.prototype.onOpen = function onOpen() {
    this.contentEl = doc.createElement("div");
    this.contentEl.empty = function empty() { this.childNodes = []; };
    this.modalEl = doc.createElement("div");
    setUp.call(this);
  };
  try {
    const modal = open.call(plugin, { pathPart: "agents/2026/sase-1yx.9", stem: "sase-1yx.9", sourcePath: "work.md", lineText: LINE });
    return { modal, app, plugin, copied, ran, rows: () => modal.cardEl.querySelectorAll(".bob-agent-evidence-row") };
  } finally {
    h.AgentCardModal.prototype.onOpen = setUp;
  }
}
const THREE = listed(`${SHA} · [open ↗](${COMMIT_URL})`, "<b>bold</b> [x](y)", FILE_REF);

test("AC-evidence-7: rows come from the card's one read, sit under Check it, and survive a repaint", async () => {
  const { modal, app, rows } = openEvidenceCard(DISPATCH, THREE);
  const order = () => modal.cardEl.children.map((child) => child.getAttribute("class").split(" ")[0]);
  assert.deepEqual(order().slice(3, 6), ["bob-agent-card-outcome", "bob-agent-evidence", "bob-agent-card-facts"]);
  assert.equal(modal.cardEl.querySelectorAll("li.bob-agent-evidence-waiting").length, 3);
  assert.equal(modal.cardEl.querySelector(".bob-agent-card-hint").textContent, modal.model.hint, "no digits before there are rows");
  await modal.historyRead;
  assert.equal(rows().length, 3);
  assert.equal(modal.cardEl.querySelector(".bob-agent-evidence").getAttribute(h.AGENT_CARD_SOURCE_ATTR), "agent");
  assert.equal(modal.cardEl.querySelector(".bob-agent-card-hint").textContent, "1–3 evidence · " + modal.model.hint);
  assert.deepEqual([rows()[0].tagName, rows()[0].getAttribute("href"), rows()[0].getAttribute("target"), rows()[0].getAttribute("rel")], ["A", COMMIT_URL, "_blank", "noopener noreferrer"]);
  assert.equal(rows()[1].tagName, "BUTTON");
  assert.equal(rows()[1].querySelector(".bob-agent-evidence-title").textContent, "<b>bold</b> [x](y)", "never Markdown or HTML");

  modal.agentCardRefreshFromCache();
  assert.equal(rows().length, 3, "a metadata repaint keeps the rows");
  assert.deepEqual(order().slice(3, 6), ["bob-agent-card-outcome", "bob-agent-evidence", "bob-agent-card-facts"]);
  modal.setEmailTask();
  assert.match(modal.cardEl.querySelector(".bob-agent-card-hint").textContent, /^1–3 evidence · /);
  assert.equal(app.calls.filter(([name]) => name === "cachedRead").length, 1);
});

test("AC-evidence-8: digits act on their row, and Enter on a row never accepts or confirms", async () => {
  const { modal, copied, ran, rows, app } = openEvidenceCard(DISPATCH, THREE);
  modal.cardEl.dispatch("keydown", { key: "1" });
  await modal.historyRead;
  let opened = 0;
  rows()[0].addEventListener("click", () => { opened += 1; });
  const press = (key, init = {}) => (init.target || modal.cardEl).dispatch("keydown", { key, ...init });
  assert.equal(press("1").defaultPrevented, true);
  assert.equal(opened, 1);
  press("1", { ctrlKey: true });
  press("1", { repeat: true });
  assert.equal(press("7").defaultPrevented, false, "a digit without a row stays free");
  assert.equal(opened, 1);
  press("2");
  press("3");
  await Promise.resolve();
  assert.deepEqual(copied, ["<b>bold</b> [x](y)", `sase artifact open ${FILE_REF}`]);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(noticeCalls.slice(-2), ["Copied.", "Copied the command. Run it on athena."]);

  // The browser turns this Enter into the row's click, so nothing here may.
  const enter = press("Enter", { target: rows()[0] });
  assert.equal(enter.defaultPrevented, false);
  assert.equal(press("Enter", { target: rows()[0], repeat: true }).defaultPrevented, true, "a held Enter acts once");
  assert.deepEqual(ran, []);
  assert.equal(opened, 1);
  press("Enter");
  assert.deepEqual(ran, ["accept"], "Enter on the card itself still accepts");

  // The plan reader has every key while it is open.
  const read = [];
  modal.planReader = { onKey: (event) => read.push(event.key) };
  press("1");
  modal.planReader = null;
  assert.deepEqual([read, opened], [["1"], 1]);
  const field = modal.cardEl.appendChild(app.document.createElement("textarea"));
  press("1", { target: field });
  assert.equal(opened, 1, "a digit in a text field is text");
});

test("AC-evidence-9: a stop question keeps the digits, and Enter on a row does not answer it", async () => {
  const { modal, ran, rows } = openEvidenceCard(DISPATCH, THREE);
  await modal.historyRead;
  modal.model = { ...modal.model, logQuestion: { title: "Stop it?", detail: "It may still be working." } };
  let opened = 0;
  rows()[0].addEventListener("click", () => { opened += 1; });
  assert.equal(modal.agentRunLogAsk(), true);
  modal.cardEl.dispatch("keydown", { key: "1" });
  modal.cardEl.dispatch("keydown", { key: "Enter", target: rows()[0] });
  assert.ok(modal.logQuestionEl, "still asking");
  assert.deepEqual([ran, opened], [[], 0]);
  modal.agentEvidencePaint();
  assert.equal(modal.cardEl.querySelector(".bob-agent-card-hint").textContent, "↵ stop and log · esc back");
  modal.agentRunLogCancel();
  assert.match(modal.cardEl.querySelector(".bob-agent-card-hint").textContent, /^1–3 evidence · /);
});
