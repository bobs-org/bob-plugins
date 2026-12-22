// Agent Walk `a` footer: each panel state, its paint, how it sheds slots, and
// the rule that agent-written text only ever reaches the DOM as text.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");

const originalLoad = Module._load;
Module._load = function loadWithObsidianStubs(request, parent, isMain) {
  if (request === "obsidian") {
    return {
      MarkdownView: class {}, Notice: class {}, Platform: { isDesktopApp: true },
      Plugin: class {}, normalizePath: (value) => value, parseYaml: (text) => JSON.parse(text),
    };
  }
  if (request === "@codemirror/state") return { Prec: { highest: (value) => value } };
  if (request === "@codemirror/view") {
    return { EditorView: { updateListener: { of: (listener) => ({ listener }) } }, keymap: { of: (value) => value } };
  }
  return originalLoad.call(this, request, parent, isMain);
};
const LedgerToolsPlugin = require("../plugins/bob-ledger-tools/main.js");
Module._load = originalLoad;
const {
  agentNoteFactsFromFrontmatter, agentWalkQueueFromTasks, agentWalkerFooterView,
  freshnessFooterFit, freshnessFooterHiddenView, freshnessFooterPaint, laneWalkerFooterView,
} = LedgerToolsPlugin.helpers;

class Node {
  constructor(cls = "") {
    this.children = [];
    this.attrs = {};
    this.text = "";
    this.classes = new Set(String(cls).split(/\s+/).filter(Boolean));
    this.classList = {
      add: (name) => this.classes.add(name),
      remove: (name) => this.classes.delete(name),
      contains: (name) => this.classes.has(name),
    };
  }
  createEl(_tag, options = {}) { const child = new Node(options.cls); this.children.push(child); return child; }
  empty() { this.children = []; this.text = ""; }
  setText(value) { this.text = String(value == null ? "" : value); this.children = []; }
  setAttribute(key, value) { this.attrs[key] = String(value); }
  removeAttribute(key) { delete this.attrs[key]; }
  addEventListener() {}
}

const NOW = new Date("2026-11-17T17:00:00Z");
const AGENTS = {
  ask: { state: "needs_you", reason: "which color?" },
  "bob-cli-11z": { state: "failed", reason: "finalizer failed" },
  r1: { state: "review", summary: "Images load" },
  r2: { state: "review_thin", state_since: "" },
  r3: { state: "review", state_since: "" },
};
const lineFor = (name) => `- [ ] #task Work ${name} [[agents/2026/${name}|🤖 ${name}]]`;

function snapshotFor(agents = AGENTS, factsFor = null) {
  const names = Object.keys(agents);
  const tasks = names.map((name, lineNumber) => ({
    path: "work.md", lineNumber, status: { symbol: " " },
    description: `Work ${name}`, originalMarkdown: lineFor(name),
  }));
  const read = factsFor || ((linkPath) => {
    const name = linkPath.slice("agents/2026/".length);
    return {
      ...agentNoteFactsFromFrontmatter({
        agent: name, run: "run", evidence: 1, state_since: "2026-11-17T09:00:00-05:00", ...agents[name],
      }),
      machine: { name: "athena" },
    };
  });
  return { available: true, ...agentWalkQueueFromTasks(tasks, read, { now: NOW }) };
}
const at = (snapshot, name) => {
  const line0 = Object.keys(AGENTS).indexOf(name);
  return agentWalkerFooterView(snapshot, { cursor: { path: "work.md", line0, sourceLine: lineFor(name) }, now: NOW });
};
const slots = (view) => [
  view.dueText, view.contextText, view.detailText, view.hintText, view.groupsText, view.meterText,
];

test("on a task the panel names the agent and lists only the groups still ahead", () => {
  const snapshot = snapshotFor();
  assert.deepEqual(slots(at(snapshot, "bob-cli-11z")),
    ["Agents 2/5", "FAILED 1/1", "bob-cli-11z · athena · 3h — finalizer failed", "]] next", "REVIEW 3", ""]);
  assert.deepEqual(slots(at(snapshot, "ask")),
    ["Agents 1/5", "NEEDS YOU 1/1", "ask · athena · 3h — which color?", "]] next", "FAILED 1 · REVIEW 3", ""]);
  assert.deepEqual(slots(at(snapshot, "r1")),
    ["Agents 3/5", "REVIEW 1/3", "r1 · athena · 3h — Images load", "]] next", "", ""]);
  assert.equal(at(snapshot, "r2").detailText, "r2 · athena", "no time, reason, or summary leaves no gap");
});

test("off a task the panel counts every group and offers the start key last", () => {
  const view = agentWalkerFooterView(snapshotFor(), { now: NOW, cursor: { path: "other.md", line0: 0, sourceLine: "" } });
  assert.deepEqual(slots(view), ["Agents 5", "", "", "", "NEEDS YOU 1 · FAILED 1 · REVIEW 3", "]a start"]);
  assert.equal(view.glyphGroup, "needs_you");
  assert.equal(view.current, null);
});

test("clear, indexing, and a refused config never look alike", () => {
  const clear = agentWalkerFooterView(snapshotFor({}));
  assert.deepEqual(slots(clear), ["Agents clear", "", "", "", "", ""]);
  assert.equal(clear.glyphGroup, null);
  const indexing = agentWalkerFooterView(snapshotFor(AGENTS, () => ({ unindexed: true })));
  assert.equal(indexing.dueText, "Agents indexing…");
  assert.match(indexing.tooltip, /5 agent notes are still indexing/);
  const loading = agentWalkerFooterView({ available: false, reason: "tasks" });
  assert.equal(loading.dueText, "Agents indexing…");
  assert.match(loading.ariaLabel, /Tasks is still loading/);
  const refused = agentWalkerFooterView({
    available: false, reason: "config", message: "agents.folder in /c must be a string",
  });
  assert.deepEqual(slots(refused), ["Agents unavailable", "", "check bob/config.yml", "", "", ""]);
  assert.match(refused.tooltip, /agents\.folder in \/c must be a string/);
  for (const broken of [null, undefined, { available: false, reason: "error" }]) {
    assert.equal(agentWalkerFooterView(broken).dueText, "Agents unavailable");
  }
  for (const view of [clear, indexing, loading, refused]) assert.equal(view.visible, true);
});

test("agent text is one bounded line, painted only as text", () => {
  const hostile = "<img src=x onerror=alert(1)>";
  const agents = { ask: { state: "needs_you", agent: `a${"x".repeat(200)}`, reason: `${hostile}\n\n  ${"long ".repeat(100)}`, summary: "s".repeat(900) } };
  const snapshot = snapshotFor(agents);
  const [entry] = snapshot.entries;
  assert.deepEqual([entry.agent.length, entry.summary.length], [60, 160]);
  assert.ok(entry.reason.length <= 160 && entry.reason.endsWith("…"));
  assert.ok(!/\s{2}|\n/.test(entry.reason));
  const view = agentWalkerFooterView(snapshot, { now: NOW, cursor: { path: "work.md", line0: 0, sourceLine: lineFor("ask") } });
  assert.ok(view.detailText.length <= 60 + 40 + 90, String(view.detailText.length));
  const host = new Node();
  const parts = freshnessFooterPaint(host, view);
  assert.equal(parts.detail.text, view.detailText);
  assert.ok(parts.detail.text.includes(hostile));
  assert.deepEqual(parts.detail.children, []);
});

test("paint tints the robot and group, and leaves nothing behind for the next family", () => {
  const host = new Node();
  const snapshot = snapshotFor();
  const parts = freshnessFooterPaint(host, at(snapshot, "bob-cli-11z"));
  assert.equal(host.attrs["data-walker-panel"], "a");
  assert.ok(host.classes.has("bob-freshness-agents"));
  assert.equal(parts.icon.text, "🤖");
  assert.equal(parts.icon.attrs["data-review-tier"], "failed");
  assert.equal(parts.context.attrs["data-review-tier"], "failed");
  assert.ok(parts.context.classes.has("bob-freshness-tier"));
  assert.equal(parts.detail.attrs["data-review-tier"], undefined);
  assert.deepEqual(parts.groups._bobFreshnessGroupNodes.map((node) => node.attrs["data-review-tier"]), ["review"]);

  freshnessFooterPaint(host, agentWalkerFooterView(snapshotFor({})));
  assert.equal(parts.icon.attrs["data-review-tier"], undefined);
  assert.equal(parts.context.attrs["data-review-tier"], undefined);
  assert.ok(host.classes.has("bob-freshness-clear"));

  freshnessFooterPaint(host, at(snapshot, "ask"));
  freshnessFooterPaint(host, laneWalkerFooterView({ available: true, entries: [], counts: {}, date: "2026-11-17" }));
  assert.equal(host.attrs["data-walker-panel"], "w");
  assert.equal(parts.icon.attrs["data-review-tier"], undefined);
  assert.ok(!host.classes.has("bob-freshness-agents"));
  freshnessFooterPaint(host, at(snapshot, "ask"));
  freshnessFooterPaint(host, freshnessFooterHiddenView());
  assert.equal(parts.icon.attrs["data-review-tier"], undefined);
});

test("a narrow bar sheds groups, then the agent's words, then the rest", () => {
  const view = at(snapshotFor(), "ask");
  const host = new Node();
  const parts = freshnessFooterPaint(host, view);
  // One column per visible character, narrowing one column at a time.
  const shown = (node) => !node.classes.has("bob-freshness-omit");
  const textOf = (node) => node.text + node.children.map(textOf).join("");
  Object.defineProperty(host, "scrollWidth", {
    get: () => [parts.due, parts.context, parts.detail, parts.hint, parts.meter, ...parts.groups._bobFreshnessGroupNodes]
      .filter(shown).reduce((sum, node) => sum + textOf(node).length, 0),
  });
  const seen = [];
  for (let width = host.scrollWidth; width > 24; width -= 1) {
    host.clientWidth = width;
    const fit = freshnessFooterFit(host, parts, view);
    const state = [fit.groupsShown, fit.detail ? parts.detail.text : "", fit.hint];
    if (JSON.stringify(state) !== JSON.stringify(seen.at(-1))) seen.push(state);
  }
  const full = "ask · athena · 3h — which color?";
  assert.deepEqual(seen, [
    [2, full, true], [1, full, true], [0, full, true],
    [0, "ask · athena · 3h", true], [0, "", true], [0, "", false],
  ]);
});

test("the stylesheet scopes the a panel's hues and keeps the shared robot mask", () => {
  const css = fs.readFileSync(path.join(__dirname, "../plugins/bob-ledger-tools/styles.css"), "utf8");
  for (const group of ["needs_you", "failed", "review"]) {
    const rules = css.match(new RegExp(`[^\\n]*\\[data-review-tier="${group}"\\][^\\n]*`, "g"));
    assert.deepEqual(rules, [`.bob-freshness[data-walker-panel="a"] [data-review-tier="${group}"] {`], group);
  }
  const icon = /\.bob-freshness\[data-walker-panel="a"\] \.bob-freshness-icon \{([^}]*)\}/.exec(css)[1];
  assert.match(icon, /mask: var\(--bob-anatomy-glyph-agent\)/);
  assert.match(icon, /background-color: currentColor/);
});
