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
  const doc = { createElement: () => ({
    attrs: {}, textContent: "unset", childNodes: [], ownerDocument: doc,
    getAttribute(name) { return this.attrs[name] ?? null; },
    setAttribute(name, value) { this.attrs[name] = String(value); },
    removeAttribute(name) { delete this.attrs[name]; },
    appendChild(child) { this.childNodes.push(child); return child; },
    removeChild(child) { this.childNodes = this.childNodes.filter((node) => node !== child); return child; },
  }) };
  return doc;
}

const MACHINES = {
  machines: [{ name: "athena", label: "home", color: "blue" }, { name: "apollo", label: "server", color: "orange" }],
  defaultName: "athena", invalid: false,
};
const requestFor = (opener, mark = " ") => h.agentRequestsForText(
  `- [${mark}] #task Fix #agent ^fix\n\t${opener}\n\t#plan\n\t\`\`\``,
).requests.get(0);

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
  for (const tone of ["constructor", "__proto__"]) assert.equal(h.taskLinkAgentMarkPip(tone), null);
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
    origin: "dispatch", observed_at: "2026-12-21T17:34:00Z",
  }).tooltip.split("\n")[0], "bob-cli-k3 · Checking · last seen running 26m ago"); // TP3
  for (const state of ["claimed", "queued"]) assert.match(model("bob-cli-k3", state).tooltip, /Queued/u); // TP4
  assert.match(model("bob-cli-k3", "held", { reason: "waiting for budget" }).tooltip, /Held · waiting for budget/u); // TP5
  assert.equal(model("bob-cli-k3", "needs_you").pip, "ask"); // TP6
  assert.match(model("bob-cli-k3", "needs_you").tooltip, /Needs you/u);
  assert.match(model("bob-cli-k3", "review", { evidence: 3 }).tooltip, /3 evidence items/u); // TP7
  assert.match(model("bob-cli-k3", "review_thin").tooltip, /no evidence/u); // TP8
  assert.match(model("bob-cli-k3", "failed", { reason: "launch failed" }).tooltip, /launch failed/u); // TP9
  for (const state of ["accepted", "dropped", "declined", "unknown"]) assert.equal(model("bob-cli-k3", state), null); // TP10
  assert.match(h.taskLinkAgentMarkModel({ agents: [{ token: token("x"), facts: facts("failed", { summary: "was::bad" }) }], now: NOW }).tooltip, /was:bad/u); // TP11
  const noSighting = model("bob-cli-k3", "running", { origin: "dispatch" });
  assert.equal(noSighting.pip, "dot");
  assert.equal(noSighting.tooltip.split("\n")[0], "bob-cli-k3 · running for 12m"); // TP12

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

test("a request without an active agent is a machine alone; an active agent keeps its own machine", () => {
  const mark = (request, agents = [], machines = MACHINES) => h.taskLinkAgentMarkModel({ agents, request, machines, now: NOW });
  const requested = mark(requestFor("```sase @apollo"));
  assert.deepEqual({ ...requested, key: null, machine: { ...requested.machine } }, {
    pip: null, tone: "requested", state: "requested", agent: null, more: 0, armed: false, key: null,
    tooltip: "Armed for SASE dispatch · will run on apollo",
    machine: { name: "apollo", kind: "named", color: "orange" },
  });
  assert.equal(mark(requestFor("```sase", "?")).tooltip,
    "Armed for SASE dispatch · will run on athena (default machine) once unblocked");
  assert.equal(mark(requestFor("```sase @zeus")).tooltip,
    'Armed for SASE dispatch · unknown machine "zeus" · fix the name on the sase block');
  assert.equal(mark(requestFor("```sase @auto")).tooltip, "Armed for SASE dispatch · Bob is picking a machine");
  assert.equal(mark(requestFor("```sase @auto", "?")).tooltip, "Armed for SASE dispatch · Bob will pick a machine once unblocked");
  for (const none of [mark(null), mark(requestFor("```sase @")), mark(requestFor("```sase @apollo"), [], null)]) {
    assert.equal(none, null);
  }

  const on = (name) => h.agentFactsWithMachine(facts("running", { origin: "dispatch", dispatch_host: name }), MACHINES);
  const running = mark(requestFor("```sase @apollo"), [{ token: token("k3"), facts: on("athena") }]);
  assert.deepEqual([running.state, running.pip, running.machine.name], ["running", "dot", "athena"]);
  assert.deepEqual(running.tooltip.split("\n").slice(1), ["Armed again · will run on apollo", "Click to open the Agent Card"]);
  const alone = mark(null, [{ token: token("k3"), facts: on("athena") }]);
  assert.doesNotMatch(alone.tooltip, /Armed again/);
  const two = mark(null, [{ token: token("a"), facts: on("athena") }, { token: token("b"), facts: on("apollo") }]);
  assert.deepEqual([two.agent.stem, two.machine.name], ["b", "apollo"], "the tag follows the winning agent");

  const recolored = { ...MACHINES, machines: MACHINES.machines.map((machine) => ({ ...machine, color: "green" })) };
  const keys = [requested, mark(requestFor("```sase @athena")), mark(requestFor("```sase")),
    mark(requestFor("```sase @apollo"), [], recolored), running, alone].map(({ key }) => key);
  assert.equal(new Set(keys).size, keys.length, "name, kind, color and state all repaint");
});

test("one host moves between a request and a run without leftovers", () => {
  const on = (machine) => h.taskLinkAgentMarkModel({
    agents: [{ token: token("k3"), facts: h.agentFactsWithMachine(facts("running", { host: machine }), MACHINES) }], now: NOW,
  });
  const requested = h.taskLinkAgentMarkModel({ request: requestFor("```sase @apollo"), machines: MACHINES, now: NOW });
  const host = h.buildTaskLinkAgentMarkElement(fakeDoc(), requested);
  const seen = () => [host.attrs["data-bob-agent-state"], host.attrs["data-bob-agent-pip"], host.attrs.role,
    host.attrs.tabindex, ...host.childNodes.map((tag) => tag.attrs["data-bob-agent-machine"])];
  assert.deepEqual(seen(), ["requested", undefined, "img", undefined, "apollo"]);
  assert.equal(host.textContent, "", "nothing to copy");
  const [tag] = host.childNodes;
  assert.ok(h.paintTaskLinkAgentMarkElement(host, on("athena")));
  assert.deepEqual(seen(), ["running", "dot", "button", "0", "athena"]);
  assert.equal(host.childNodes[0], tag);
  assert.ok(h.paintTaskLinkAgentMarkElement(host, on("a-laptop")));
  assert.deepEqual(seen(), ["running", "dot", "button", "0"]);
  assert.ok(h.paintTaskLinkAgentMarkElement(host, requested));
  assert.deepEqual(seen(), ["requested", undefined, "img", undefined, "apollo"]);

  for (const broken of [{ ...requested, machine: null }, { ...on("athena"), pip: null }, null]) {
    assert.equal(h.buildTaskLinkAgentMarkElement(fakeDoc(), broken), null);
    assert.equal(h.paintTaskLinkAgentMarkElement(host, broken), false);
  }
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
      { link: "agents/2026/unproven", position: { start: { line: 3, col: 90 } } },
      { original: "prefix [[agents/2026/partial]]", position: { start: { line: 3, col: 110 } } },
    ],
    embeds: [{ original: "[[agents/2026/embedded]]", position: { start: { line: 3, col: 130 } } }],
  };
  const plugin = resolver({ cache });
  const query = { linkpath: "bob", blockId: "fix", sourcePath: "2026/20261221.md" };
  const result = plugin.taskLinkAgentTargetResolve(query); // TR8
  assert.equal(result.state, "in-progress");
  assert.equal(result.targetPath, "bob.md");
  assert.equal(result.lineText, "");
  assert.deepEqual(result.agents.map((item) => item.stem), ["first", "bob-cli-k3"]);
  const invalid = resolver({ cache: { ...cache, links: cache.links.slice(2) } });
  assert.deepEqual(invalid.taskLinkAgentTargetResolve(query).agents, []); // TR15

  const project = plugin.taskLinkAgentTargetResolve({ ...query, linkpath: "prj/x" });
  assert.equal(project.targetPath, "prj/x.md"); // TR9
  assert.equal(project.key, "prj/x.md\u0000fix");

  const withMemo = resolver({ tasks: [{ status: { symbol: "/", type: "ACTIVE" }, originalMarkdown:
    "- [/] #task Fix [[agents/2026/bob-cli-k3|🤖 bob-cli-k3]] ^fix" }] });
  const memoResult = withMemo.taskLinkAgentTargetResolve({ linkpath: "bob", blockId: "fix", sourcePath: "daily.md" });
  assert.equal(memoResult.lineText.includes("[[agents/2026/bob-cli-k3"), true);
  assert.equal(memoResult.agents[0].stem, "bob-cli-k3");
  const descriptionOnly = { status: { symbol: "/", type: "ACTIVE" }, description: "[[agents/2026/unproven]]" };
  const noRaw = resolver({ tasks: [descriptionOnly], cache }).taskLinkAgentTargetResolve(query);
  assert.equal(noRaw.lineText, "");
  assert.deepEqual(noRaw.agents, result.agents);
  assert.deepEqual(resolver({ tasks: [descriptionOnly] }).taskLinkAgentTargetResolve(query).agents, []);
  const rawWithoutLinks = resolver({ tasks: [{ ...descriptionOnly, originalMarkdown: "- [/] #task Fix ^fix" }], cache });
  assert.deepEqual(rawWithoutLinks.taskLinkAgentTargetResolve(query).agents, []);

  const live = resolver({ cache });
  const liveDoc = h.taskLinkMarkLiveDocModel("- [/] #task Fix [[agents/2026/bob-cli-k3]] ^fix", "bob.md");
  const liveResult = live.taskLinkAgentTargetResolve({ linkpath: "", blockId: "fix", sourcePath: "bob.md", liveDoc });
  assert.equal(liveResult.agents[0].stem, "bob-cli-k3");
  assert.equal(live.taskLinkAgentTargetResolve({ linkpath: "", blockId: "fix", sourcePath: "bob.md",
    liveDoc: h.taskLinkMarkLiveDocModel("- [x] #task Fix [[agents/2026/bob-cli-k3]] ^fix", "bob.md") }).agents.length, 0); // TR1, TR13
  assert.equal(live.taskLinkAgentTargetResolve({ linkpath: "", blockId: "fix", sourcePath: "bob.md",
    liveDoc: h.taskLinkMarkLiveDocModel("- [ ] Pack [[agents/2026/bob-cli-k3]] ^fix", "bob.md") }), null); // TR2
  for (const inactive of [null, { unindexed: true }, facts("running", { run: "" }),
    facts("not-a-state"), facts("running", { next: "agents/2026/new-run.md" })]) {
    const agents = [{ token: liveResult.agents[0], facts: inactive }];
    assert.equal(h.taskLinkAgentMarkModel({ agents, now: NOW }), null); // TR5–TR7
  }
  assert.deepEqual(facts("running", { next: ["agents/2026/new-run.md", "another"] }).next, ["new-run", "another"]);

  const duplicate = resolver({ cache, tasks: [{ status: { symbol: "/", type: "ACTIVE" }, originalMarkdown: "- [/] #task ^fix" }], duplicates: ["bob.md\u0000fix"] });
  assert.equal(duplicate.taskLinkAgentTargetResolve({ linkpath: "bob", blockId: "fix", sourcePath: "daily.md" }), null); // TR16 memo duplicate
  const duplicateLive = h.taskLinkMarkLiveDocModel("- [/] #task ^fix\n- [/] #task [[agents/2026/x]] ^fix", "bob.md");
  assert.deepEqual(duplicateLive.blocks.get("fix"), [0, 1]);
  assert.equal(live.taskLinkAgentTargetResolve({ linkpath: "", blockId: "fix", sourcePath: "bob.md", liveDoc: duplicateLive }), null); // TR16 live duplicate

  for (const task of ["x", "-"]) {
    const closedCache = { ...cache, listItems: [{ position: { start: { line: 3 } }, task }] };
    assert.deepEqual(resolver({ cache: closedCache }).taskLinkAgentTargetResolve(query).agents, []); // TR1
  }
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
  const splitDoc = h.taskLinkMarkLiveDocModel("- [/] #task A ^other\n- [/] #task B [[agents/2026/b]] ^fix", "bob.md");
  for (const blockId of ["other", "fix", "fix", "other"]) {
    const resolved = live.taskLinkAgentTargetResolve({ linkpath: "", blockId, sourcePath: "bob.md", liveDoc: splitDoc });
    assert.deepEqual(resolved.agents, blockId === "fix" ? [token("b")] : []); // TR14
  }
});

test("CSS declares quiet masks, agent-chip gate, forced colors, and reduced motion", () => {
  const css = fs.readFileSync(path.join(__dirname, "../plugins/bob-ledger-tools/styles.css"), "utf8");
  const section = css.slice(css.indexOf("/* Task-link agent marks"), css.indexOf("/* Agent chips"));
  for (const text of ["--bob-task-link-agent-glyph", "--bob-task-link-agent-pip-dashed", "body:not(.bob-agent-chips)",
    "forced-colors: active", "prefers-reduced-motion: reduce", "cursor: pointer", "CanvasText",
    "width: 1.25em", "height: 1em", "contain: layout",
    "color-mix(in srgb, var(--bob-task-link-agent-asks-color, var(--text-accent)) 14%, transparent)"]) {
    assert.ok(section.includes(text), `CSS includes ${text}`);
  }
  assert.ok(css.includes('.bob-agent-machine-tag::before {\n  content: "@" attr(data-bob-agent-machine);\n}'));
  assert.ok(section.includes('.bob-task-link-agent[data-bob-agent-tone="asks"]'), "asks host has a quiet capsule");
});

test("CSS re-inks the robot only when its run is over: green finished, red failed", () => {
  const css = fs.readFileSync(path.join(__dirname, "../plugins/bob-ledger-tools/styles.css"), "utf8");
  const section = css.slice(css.indexOf("/* Task-link agent marks"), css.indexOf("/* Agent chips"))
    .replace(/\/\*[\s\S]*?\*\//gu, "");
  // Every innermost rule in source order, so an `@supports` upgrade follows its fallback.
  const values = (property) => [...section.matchAll(/([^{}]+)\{([^{}]*)\}/gu)].flatMap(([, selector, body]) =>
    [...body.matchAll(/([\w-]+):\s*([^;]+);/gu)].filter(([, name]) => name === property)
      .map(([, , value]) => [selector.trim(), value.trim()]));

  assert.deepEqual(values("--bob-task-link-agent-review-ink"), [
    ["body", "color-mix(in srgb, var(--color-green) 60%, var(--text-normal))"],
    ["body", "oklch(from var(--color-green) var(--bob-task-link-agent-review-l) min(c, 0.18) h)"],
  ]);
  assert.match(section, /@supports \(color: oklch\(from red l c h\)\) \{\s*body \{\s*--bob-task-link-agent-review-ink: oklch\(/u);
  assert.deepEqual(values("--bob-task-link-agent-review-l"), [["body", "0.58"], ["body.theme-dark", "0.8"]]);

  assert.deepEqual(values("--bob-task-link-agent-ink"), [
    ["body", "color-mix(in srgb, var(--text-muted) 70%, var(--text-normal))"],
    ['.bob-task-link-agent[data-bob-agent-pip="check"]',
      "var(--bob-task-link-agent-review-color, var(--bob-task-link-agent-review-ink))"],
    ['.bob-task-link-agent[data-bob-agent-pip="cross"]',
      "var(--bob-task-link-agent-failed-color, var(--text-error))"],
  ], "working, checking, and queued robots keep the grey ink");

  const fills = new Map(values("background-color"));
  assert.equal(fills.get(".bob-task-link-agent::before"), "var(--bob-task-link-agent-ink)");
  assert.equal(fills.get('.bob-task-link-agent[data-bob-agent-tone="thin"]::after'),
    "var(--bob-task-link-agent-thin-color, var(--text-warning))", "a finish with a warning keeps its amber check");
});

test("TI activation: plain click and Enter/Space open a card; extra modifiers do nothing", () => {
  const act = h.taskLinkAgentMarkActivation;
  assert.equal(act({}, false), "card");
  assert.equal(act({ type: "click", button: 0 }, false), "card");
  assert.equal(act({ type: "click", button: 0, ctrlKey: true }, false), "note");
  assert.equal(act({ type: "click", button: 0, metaKey: true }, true), "note");
  assert.equal(act({ type: "keydown", key: "Enter" }, false), "card");
  assert.equal(act({ type: "keydown", key: " " }, false), "card");
  assert.equal(act({ type: "click", button: 0, ctrlKey: true, shiftKey: true }, false), null);
  assert.equal(act({ type: "click", button: 0, metaKey: true, shiftKey: true }, true), null);
  assert.equal(act({ type: "click", button: 0, altKey: true }, false), null);
  assert.equal(act({ type: "click", button: 1 }, false), null);
  assert.equal(act({ type: "keydown", key: "Enter", ctrlKey: true }, false), null);
  assert.equal(act({ type: "mousedown", button: 0 }, false), null);
});
