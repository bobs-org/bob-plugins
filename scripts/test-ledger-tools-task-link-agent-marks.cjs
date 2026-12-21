// Pure task-link agent mark vectors (dev-1d.1.1 contract phase).
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const test = require("node:test");

class StubWidgetType {}
class StubRangeSetBuilder { add() {} finish() { return { adds: [] }; } }
class StubPlugin { constructor(app) { this.app = app; } }
const StubDecoration = { none: {}, widget: (value) => value, replace: (value) => value };
const StubEffect = { define: () => ({ of: (value) => ({ value }) }) };
const originalLoad = Module._load;
Module._load = function loadTaskLinkAgentStubs(request) {
  if (request === "obsidian") return {
    MarkdownView: class {}, Notice: class {}, Platform: { isDesktopApp: true },
    Plugin: StubPlugin, normalizePath: (value) => value, parseYaml: () => ({}),
    editorInfoField: {}, editorLivePreviewField: {},
  };
  if (request === "@codemirror/state") return {
    Prec: { highest: (value) => value }, StateEffect: StubEffect, RangeSetBuilder: StubRangeSetBuilder,
  };
  if (request === "@codemirror/view") return {
    EditorView: { updateListener: { of: (value) => value } }, keymap: { of: (value) => value },
    ViewPlugin: { fromClass: (cls, options) => ({ cls, options }) }, Decoration: StubDecoration,
    WidgetType: StubWidgetType,
  };
  if (request === "@codemirror/language") return { syntaxTree: () => ({ resolveInner: () => null }) };
  return originalLoad.call(this, request, ...Array.prototype.slice.call(arguments, 1));
};
const mainPath = require.resolve("../plugins/bob-ledger-tools/main.js");
delete require.cache[mainPath];
const LedgerToolsPlugin = require(mainPath);
Module._load = originalLoad;
const h = LedgerToolsPlugin.helpers;
const NOW = new Date("2026-12-21T18:00:00Z");
const BASE = {
  agent: "bob-cli-k3", run: "run-7", state: "running", evidence: 0,
  state_since: "2026-12-21T17:48:00Z", origin: "bind",
};
const token = (stem) => ({ pathPart: `agents/2026/${stem}`, stem });
const facts = (state, extra = {}) => h.agentNoteFactsFromFrontmatter({ ...BASE, state, ...extra });

function fakeDoc() {
  return { createElement: () => ({
    attrs: {}, textContent: "unset",
    setAttribute(name, value) { this.attrs[name] = String(value); },
    removeAttribute(name) { delete this.attrs[name]; },
  }) };
}

function resolver({ cache, tasks = [], duplicates = [] } = {}) {
  const plugin = Object.create(LedgerToolsPlugin.prototype);
  plugin.app = { metadataCache: {
    getFirstLinkpathDest: (linkpath, sourcePath) => linkpath
      ? { path: linkpath === "prj/x" ? "prj/x.md" : "bob.md", extension: "md" }
      : { path: sourcePath, extension: "md" },
    getCache: () => cache || null,
  } };
  const index = new Map(tasks.map((task) => [`${task.path || "bob.md"}\u0000${task.blockId || "fix"}`, task]));
  plugin.dependencyTasksIndex = () => index;
  plugin.dependencyTasksDuplicateKeys = () => new Set(duplicates);
  plugin.freshnessEnsureMemo = () => ({ tasks });
  return plugin;
}

test("TA1–TA6 and TA13: span ends use UTF-16 offsets, including strikes", () => {
  const cases = [
    ["See [[bob#^fix]] now", [16]],
    ["[[bob#^fix|the fix]]", [20]],
    ["~~[[bob#^fix]]~~", [16]],
    ["[the fix](bob.md#^fix)", [22]],
    ["[[bob#^fix]] and [[bob#^fix]]", [12, 29]],
    ["\t- 🍅 [[bob#^fix]] #", [18]],
    ["[[bob#^fix]][[bob#^fix]]", [12, 24]],
  ];
  for (const [line, expected] of cases) {
    assert.deepEqual(h.taskLinkMarkSpans(line).map((span) => span.end), expected, line);
  }
});

test("ledger predicate identifies dedicated rows while ring eligibility stays unchanged", () => {
  const lines = ["## Pomodoros", "- [ ] ()", "\t- 🍅 [[bob#^fix]] #"];
  const context = h.taskLinkMarkDocContext(lines, "2026/20261221.md");
  assert.equal(context.ledger(2), true);
  assert.equal(context.eligible(2), false);
  assert.equal(context.ledger(1), false);
  assert.equal(h.taskLinkMarkDocContext([], "2026/20261221.md").ledger(0), false);
});

test("TP1–TP12: tone mapping, status choice, and accessible tooltip", () => {
  const expectedPips = {
    live: "dot", checking: "dashed", pending: "ring", asks: "ask",
    review: "check", thin: "check", failed: "cross", settled: null, neutral: null,
  };
  for (const [tone, pip] of Object.entries(expectedPips)) assert.equal(h.taskLinkAgentMarkPip(tone), pip);
  assert.deepEqual(["needs_you", "failed", "review", "held", "running", "queued"].map(h.taskLinkAgentMarkRank), [0, 1, 2, 3, 4, 4]);
  const model = (stem, state, extra = {}) => h.taskLinkAgentMarkModel({
    agents: [{ token: token(stem), facts: facts(state, extra) }], now: NOW, clickPolicy: "every_run",
  });
  assert.equal(model("bob-cli-k3", "running").tooltip,
    "bob-cli-k3 · running for 12m\nClick to open the Agent Card"); // TP1
  assert.equal(model("bob-cli-k3", "running", {
    origin: "dispatch", observed_at: "2026-12-21T17:59:00Z",
  }).tooltip.split("\n")[0], "bob-cli-k3 · Running for 12m · seen 1m ago"); // TP2
  assert.equal(model("bob-cli-k3", "running", {
    origin: "dispatch", observed_at: "2026-12-21T17:56:00Z",
  }).tooltip.split("\n")[0], "bob-cli-k3 · Checking · last seen running 4m ago"); // TP3
  assert.match(model("bob-cli-k3", "queued").tooltip, /Queued/u); // TP4
  assert.match(model("bob-cli-k3", "held", { reason: "waiting for budget" }).tooltip, /Held · waiting for budget/u); // TP5
  assert.equal(model("bob-cli-k3", "needs_you").pip, "ask"); // TP6
  assert.match(model("bob-cli-k3", "needs_you").tooltip, /Needs you/u);
  assert.match(model("bob-cli-k3", "review", { evidence: 3 }).tooltip, /3 evidence items/u); // TP7
  assert.match(model("bob-cli-k3", "review_thin").tooltip, /no evidence/u); // TP8
  assert.match(model("bob-cli-k3", "failed", { reason: "launch failed" }).tooltip, /launch failed/u); // TP9
  for (const state of ["accepted", "dropped", "declined", "unknown"]) assert.equal(model("bob-cli-k3", state), null); // TP10
  assert.match(h.taskLinkAgentMarkModel({ agents: [{ token: token("x"), facts: facts("failed", { summary: "was::bad" }) }], now: NOW }).tooltip, /was:bad/u); // TP11
  assert.equal(model("bob-cli-k3", "running", { origin: "dispatch" }).pip, "dot"); // TP12

  const selected = h.taskLinkAgentMarkModel({
    agents: [
      { token: token("a"), facts: facts("running") },
      { token: token("b"), facts: facts("needs_you") },
    ], now: NOW, clickPolicy: "every_run",
  });
  assert.equal(selected.agent.stem, "b");
  assert.equal(selected.pip, "ask");
  assert.equal(selected.more, 1);
  assert.match(selected.tooltip, /\+1 more agent on this task/u);
  assert.equal(h.taskLinkAgentMarkModel({
    agents: [{ token: token("x"), facts: facts("running", { next: ["later"] }) }], now: NOW,
  }), null, "superseded notes are inactive");
});

test("host has the approved accessible semantics and paints in place", () => {
  const model = h.taskLinkAgentMarkModel({ agents: [{ token: token("x"), facts: facts("running") }], now: NOW });
  const host = h.buildTaskLinkAgentMarkElement(fakeDoc(), model);
  assert.equal(host.attrs.class, "bob-task-link-agent");
  assert.equal(host.attrs["data-bob-agent-state"], "running");
  assert.equal(host.attrs["data-bob-agent-tone"], "live");
  assert.equal(host.attrs["data-bob-agent-pip"], "dot");
  assert.equal(host.attrs.role, "button");
  assert.equal(host.attrs.tabindex, "0");
  assert.equal(host.attrs.title, undefined);
  assert.equal(host.textContent, "");
  const quiet = { ...model, pip: "ask", state: "needs_you", tone: "asks", armed: false, tooltip: "Needs you" };
  assert.equal(h.paintTaskLinkAgentMarkElement(host, quiet), true);
  assert.equal(host.attrs.role, "img");
  assert.equal(host.attrs.tabindex, undefined);
  assert.equal(host.attrs["data-bob-agent-pip"], "ask");
  const widget = new h.TaskLinkAgentMarkWidget(model);
  assert.equal(widget.eq(new h.TaskLinkAgentMarkWidget(model)), true);
  assert.equal(widget.eq(new h.TaskLinkAgentMarkWidget({ ...model, armed: false })), false);
});

test("TR1–TR16: enriched resolver preserves task verdicts and returns target-line agent links", () => {
  const cache = {
    blocks: { fix: { id: "^fix", position: { start: { line: 3 } } } },
    listItems: [{ position: { start: { line: 3 } }, task: "/" }],
    tags: [{ position: { start: { line: 3 } }, tag: "#task" }],
    links: [
      { link: "agents/2026/bob-cli-k3", original: "[[agents/2026/bob-cli-k3|🤖 bob-cli-k3]]", position: { start: { line: 3, col: 38 } } },
      { link: "agents/2026/first", original: "[[agents/2026/first]]", position: { start: { line: 3, col: 20 } } },
      { link: "agents/2026/child", original: "[[agents/2026/child]]", position: { start: { line: 4, col: 2 } } },
      { link: "agents/2026/embed", original: "![[agents/2026/embed]]", position: { start: { line: 3, col: 60 } } },
      { link: "agents/2026/markdown.md", original: "[agent](agents/2026/markdown.md)", position: { start: { line: 3, col: 70 } } },
    ],
  };
  const plugin = resolver({ cache });
  const result = plugin.taskLinkAgentTargetResolve({ linkpath: "bob", blockId: "fix", sourcePath: "2026/20261221.md" }); // TR8, TR9, TR15
  assert.equal(result.state, "in-progress");
  assert.equal(result.targetPath, "bob.md");
  assert.equal(result.lineText, "");
  assert.deepEqual(result.agents.map((item) => item.stem), ["first", "bob-cli-k3", "markdown"]);

  const withMemo = resolver({ tasks: [{ status: { symbol: "/", type: "ACTIVE" }, originalMarkdown:
    "- [/] #task Fix [[agents/2026/bob-cli-k3|🤖 bob-cli-k3]] ^fix" }] });
  const memoResult = withMemo.taskLinkAgentTargetResolve({ linkpath: "bob", blockId: "fix", sourcePath: "daily.md" });
  assert.equal(memoResult.lineText.includes("[[agents/2026/bob-cli-k3"), true);
  assert.equal(memoResult.agents[0].stem, "bob-cli-k3");
  const noRaw = resolver({ tasks: [{ status: { symbol: "/", type: "ACTIVE" }, description: "Task title" }], cache });
  assert.equal(noRaw.taskLinkAgentTargetResolve({ linkpath: "bob", blockId: "fix", sourcePath: "daily.md" }).lineText, "");

  const live = resolver();
  const liveDoc = h.taskLinkMarkLiveDocModel("- [/] #task Fix [[agents/2026/bob-cli-k3]] ^fix", "bob.md");
  const liveResult = live.taskLinkAgentTargetResolve({ linkpath: "", blockId: "fix", sourcePath: "bob.md", liveDoc });
  assert.equal(liveResult.agents[0].stem, "bob-cli-k3");
  assert.equal(live.taskLinkAgentTargetResolve({ linkpath: "", blockId: "fix", sourcePath: "bob.md",
    liveDoc: h.taskLinkMarkLiveDocModel("- [x] #task Fix [[agents/2026/bob-cli-k3]] ^fix", "bob.md") }).agents.length, 0); // TR1, TR13
  assert.equal(live.taskLinkAgentTargetResolve({ linkpath: "", blockId: "fix", sourcePath: "bob.md",
    liveDoc: h.taskLinkMarkLiveDocModel("- [ ] Pack [[agents/2026/bob-cli-k3]] ^fix", "bob.md") }), null); // TR2
  assert.equal(h.taskLinkAgentMarkModel({ agents: liveResult.agents.map((item) => ({ token: item, facts: null })), now: NOW }), null); // TR5
  assert.equal(h.agentNoteFactsFromFrontmatter({ ...BASE, run: "" }).damaged, true); // TR6
  assert.equal(h.agentNoteFactsFromFrontmatter({ ...BASE, state: "not-a-state" }).state, "not-a-state"); // TR6
  assert.equal(h.agentNoteFactsFromFrontmatter({ ...BASE, next: "agents/2026/new-run.md" }).next[0], "new-run"); // TR7

  const duplicate = resolver({ tasks: [{ status: { symbol: "/", type: "ACTIVE" }, originalMarkdown: "- [/] #task ^fix" }], duplicates: ["bob.md\u0000fix"] });
  assert.equal(duplicate.taskLinkAgentTargetResolve({ linkpath: "bob", blockId: "fix", sourcePath: "daily.md" }), null); // TR16 memo duplicate
  const duplicateLive = h.taskLinkMarkLiveDocModel("- [/] #task ^fix\n- [/] #task [[agents/2026/x]] ^fix", "bob.md");
  assert.deepEqual(duplicateLive.blocks.get("fix"), [0, 1]);
  assert.equal(live.taskLinkAgentTargetResolve({ linkpath: "", blockId: "fix", sourcePath: "bob.md", liveDoc: duplicateLive }), null); // TR16 live duplicate

  const closedCache = { ...cache, listItems: [{ position: { start: { line: 3 } }, task: "x" }] };
  const closed = resolver({ cache: closedCache }).taskLinkAgentTargetResolve({ linkpath: "bob", blockId: "fix", sourcePath: "daily.md" });
  assert.equal(closed.agents.length, 0); // TR1
  const noAgentCache = { ...cache, links: [] };
  assert.deepEqual(resolver({ cache: noAgentCache }).taskLinkAgentTargetResolve({ linkpath: "bob", blockId: "fix", sourcePath: "daily.md" }).agents, []); // TR3
  const sameLine = h.agentLinkTokens("- [/] #task `[[agents/2026/code]]` ![[agents/2026/embed]] [[agents/2026/ok]]");
  assert.deepEqual(sameLine.map((item) => item.stem), ["ok"]); // TR4

  const two = h.taskLinkAgentMarkModel({ agents: [
    { token: token("a"), facts: facts("running") }, { token: token("b"), facts: facts("needs_you") },
  ], now: NOW });
  assert.equal(two.agent.stem, "b"); // TR10
  assert.equal(h.taskLinkAgentMarkModel({ agents: [
    { token: token("a"), facts: facts("review") }, { token: token("b"), facts: facts("failed") },
  ], now: NOW }).agent.stem, "b"); // TR11
  assert.equal(h.taskLinkAgentMarkModel({ agents: [
    { token: token("a"), facts: facts("queued") }, { token: token("b"), facts: facts("running") },
  ], now: NOW }).agent.stem, "b"); // TR12
  const splitDoc = h.taskLinkMarkLiveDocModel("- [/] #task A [[agents/2026/a]] ^other\n- [/] #task B [[agents/2026/b]] ^fix", "bob.md");
  assert.equal(live.taskLinkAgentTargetResolve({ linkpath: "", blockId: "other", sourcePath: "bob.md", liveDoc: splitDoc }).agents[0].stem, "a"); // TR14
  assert.equal(live.taskLinkAgentTargetResolve({ linkpath: "", blockId: "fix", sourcePath: "bob.md", liveDoc: splitDoc }).agents[0].stem, "b");
});

test("CSS declares quiet masks, agent-chip gate, forced colors, and reduced motion", () => {
  const css = fs.readFileSync(path.join(__dirname, "../plugins/bob-ledger-tools/styles.css"), "utf8");
  const section = css.slice(css.indexOf("/* Task-link agent marks"), css.indexOf("/* Agent chips"));
  for (const text of ["--bob-task-link-agent-glyph", "--bob-task-link-agent-pip-dashed", "body:not(.bob-agent-chips)",
    "forced-colors: active", "prefers-reduced-motion: reduce", "cursor: pointer", "CanvasText",
    "width: 1.25em", "height: 1em"]) {
    assert.ok(section.includes(text), `CSS includes ${text}`);
  }
});
