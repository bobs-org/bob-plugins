// Agent walk navigation: `]a` / `[a` and `]A` / `[A` planning, landing,
// toast, and the built-in Vim keys. The selector's count is covered by
// `test-navigation-bracket-mode-indicator.cjs`.
const assert = require("node:assert/strict");
const Module = require("node:module");
const test = require("node:test");

const notices = [];
class TestNotice {
  constructor(message) {
    this.message = message;
    this.hidden = false;
    notices.push(this);
  }

  hide() {
    this.hidden = true;
  }
}
global.Notice = TestNotice;

class TestPlugin {}
const originalLoad = Module._load;
Module._load = function loadWithObsidianStubs(request, parent, isMain) {
  if (request === "obsidian") {
    return {
      MarkdownView: class {},
      Modal: class {},
      Notice: TestNotice,
      Platform: { isDesktopApp: true },
      Plugin: TestPlugin,
      normalizePath: (value) => value,
      parseYaml: (text) => JSON.parse(text),
    };
  }
  if (request === "@codemirror/state") return { Prec: { highest: (value) => value } };
  if (request === "@codemirror/view") {
    class TestEditorView {}
    TestEditorView.updateListener = { of: (listener) => ({ listener }) };
    return { EditorView: TestEditorView, keymap: { of: (listener) => ({ listener }) } };
  }
  return originalLoad.call(this, request, parent, isMain);
};

const NavigationHotkeysPlugin = require("../plugins/bob-navigation-hotkeys/main.js");
Module._load = originalLoad;
const {
  AGENT_WALK_API_REQUIRED_NOTICE,
  AGENT_WALK_JUMP_FAILURE_NOTICE,
  AGENT_WALK_STALE_NOTICE,
  AGENT_WALK_VIM_KEYS,
  agentWalkQueueNoticeModel,
  agentWalkResolveEntry,
  buildAgentWalkAnchor,
  buildAgentWalkNoticeModel,
  createWalkModeApi,
  planAgentWalkJump,
  renderAgentWalkNoticeFragment,
} = NavigationHotkeysPlugin.helpers;

const DAY = "2026-12-21";
const NOW = Date.parse("2026-12-21T15:00:00Z");
const LABELS = { needs_you: "NEEDS YOU", failed: "FAILED", review: "REVIEW" };

// Queue entries as `api.agentWalk` v1 returns them. Each spec is
// `[group, name, extra]`; the line defaults to its place in the note.
function makeQueue(specs, extra = {}) {
  const totals = {};
  for (const [group] of specs) totals[group] = (totals[group] || 0) + 1;
  const ranks = {};
  const entries = specs.map(([group, name, more = {}], index) => {
    ranks[group] = (ranks[group] || 0) + 1;
    const stem = more.stem || `agent-${name}`;
    const linkPath = `bobs/${stem}/${stem}`;
    const line = more.line || index + 1;
    const entry = {
      path: "n.md",
      line,
      lineNumber: line - 1,
      originalMarkdown: `- [ ] #task ${name} [[${linkPath}|A]]${more.blockId === null ? "" : ` ^id-${name}`}`,
      text: name,
      blockId: `id-${name}`,
      created: null,
      group,
      groupLabel: LABELS[group],
      linkPath,
      linkCh: 0,
      stem,
      agent: stem,
      machine: "athena",
      state: group,
      reason: null,
      stateSince: "2026-12-21T12:00:00Z",
      summary: null,
      origin: "dispatch",
      rank: index + 1,
      total: specs.length,
      groupRank: ranks[group],
      groupTotal: totals[group],
      ...more,
    };
    entry.key = `${entry.path}:${entry.line}`;
    return Object.freeze(entry);
  });
  const counts = { tasks: entries.length, needs_you: 0, failed: 0, review: 0, ...totals };
  return Object.freeze({
    available: true, entries: Object.freeze(entries), counts, tier: null, label: null, indexing: 0, ...extra,
  });
}

const names = (queue) => queue.entries.map((entry) => entry.text);

function cursorOn(queue, name, extra = {}) {
  const entry = queue.entries.find((item) => item.text === name);
  return { path: entry.path, line: entry.line, text: entry.originalMarkdown, ch: 0, ...extra };
}

function anchorOn(queue, name, cursor = cursorOn(queue, name)) {
  return buildAgentWalkAnchor(queue.entries, names(queue).indexOf(name), DAY, cursor);
}

const jump = (queue, options = {}) => {
  const plan = planAgentWalkJump(queue, { direction: 1, todayText: DAY, ...options });
  return plan.kind === "jump" ? plan.entry.text : plan.kind;
};

const ABC = [["needs_you", "A"], ["needs_you", "B"], ["needs_you", "C"]];
const GROUPS = [["needs_you", "A"], ["needs_you", "B"], ["failed", "C"], ["review", "D"], ["review", "E"]];

test("plan: cold start, steps, counts, wraps, and an empty queue", () => {
  const queue = makeQueue(ABC);
  assert.equal(jump(queue), "A");
  assert.equal(jump(queue, { direction: -1 }), "C");
  assert.equal(jump(queue, { repeat: 2 }), "B", "the entry is step one");
  const elsewhere = { path: "other.md", line: 1, text: "prose", ch: 0 };
  assert.equal(jump(queue, { cursor: elsewhere }), "A");
  assert.equal(jump(queue, { cursor: cursorOn(queue, "A") }), "B");
  assert.equal(jump(queue, { cursor: cursorOn(queue, "A"), repeat: 5 }), "C");
  assert.equal(jump(queue, { cursor: cursorOn(queue, "A"), direction: -1 }), "C");
  assert.equal(planAgentWalkJump(queue, { direction: 1, cursor: cursorOn(queue, "C") }).wrapped, true);
  assert.equal(planAgentWalkJump(queue, { direction: 1, cursor: cursorOn(queue, "B") }).wrapped, false);
  assert.equal(jump(makeQueue([])), "empty");
  assert.equal(jump(null), "empty");
});

test("plan: the cursor outranks the last landing, which outranks a cold start", () => {
  const queue = makeQueue(ABC);
  const away = { path: "other.md", line: 9, text: "prose", ch: 0 };
  assert.equal(jump(queue, { anchor: anchorOn(queue, "B"), cursor: away }), "C");
  assert.equal(jump(queue, { anchor: anchorOn(queue, "B"), cursor: cursorOn(queue, "A") }), "B");
  assert.equal(jump(queue, { anchor: { ...anchorOn(queue, "B"), day: "2026-12-20" }, cursor: away }), "A");
});

test("plan: an answered task under the cursor hands over to its neighbors", () => {
  const before = makeQueue(ABC);
  const after = makeQueue([ABC[0], ABC[2]]);
  const anchor = anchorOn(before, "B");
  // B's line is gone and C slid up into it, under a cursor that never moved.
  const slid = cursorOn(after, "C");
  assert.equal(slid.line, anchor.cursor.line);
  assert.equal(jump(after, { anchor, cursor: slid }), "C");
  assert.equal(jump(after, { anchor, cursor: slid, direction: -1 }), "A");
  assert.equal(jump(after, { anchor, cursor: slid, repeat: 2 }), "A");
  // Moving onto a queued task on purpose gives the cursor its say back.
  assert.equal(jump(after, { anchor, cursor: cursorOn(after, "A") }), "C");
  // B still stands there, answered: its line matches no queued task.
  const done = { ...cursorOn(before, "B"), text: "- [x] #task B ^id-B" };
  assert.equal(jump(after, { anchor, cursor: done }), "C");
  assert.equal(jump(after, { anchor, cursor: done, direction: -1 }), "A");
});

test("plan: a vanished last landing wraps to the first survivor, then goes cold", () => {
  const anchor = anchorOn(makeQueue(ABC), "C");
  const away = { path: "other.md", line: 9, text: "", ch: 0 };
  const plan = planAgentWalkJump(makeQueue(ABC.slice(0, 2)), { direction: 1, todayText: DAY, anchor, cursor: away });
  assert.equal(plan.entry.text, "A");
  assert.equal(plan.wrapped, true);
  const others = makeQueue([["failed", "X"], ["review", "Y"]]);
  assert.equal(jump(others, { anchor, cursor: away }), "X");
  assert.equal(jump(others, { anchor, cursor: away, direction: -1 }), "Y");
});

test("plan: a caret pulled back by a shorter line still counts as unmoved", () => {
  const before = makeQueue(ABC);
  const after = makeQueue([ABC[0], ABC[2]]);
  const anchor = anchorOn(before, "B", cursorOn(before, "B", { ch: 60 }));
  const slid = cursorOn(after, "C");
  assert.equal(jump(after, { anchor, cursor: { ...slid, ch: slid.text.length - 1 } }), "C");
  assert.equal(jump(after, { anchor, cursor: { ...slid, ch: 3 } }), "A", "a caret moved on purpose is an origin");
});

test("plan: a task is known by block ID or text, never by a reused line number", () => {
  const moved = makeQueue([["needs_you", "A"], ["needs_you", "B", { line: 40 }], ["needs_you", "C", { line: 2 }]]);
  const anchor = anchorOn(makeQueue(ABC), "B");
  const away = { path: "other.md", line: 9, text: "", ch: 0 };
  assert.equal(jump(moved, { anchor, cursor: away }), "C", "B is found at its new line");
  const reworded = makeQueue([ABC[0], ["needs_you", "B", { originalMarkdown: "- [ ] #task B, reworded ^id-B" }], ABC[2]]);
  assert.equal(jump(reworded, { anchor, cursor: away }), "C", "the block ID survives new wording");

  // Two equal lines without IDs: once one goes, neither can be told apart.
  const twin = (line) => ["needs_you", "twin", { line, blockId: null, originalMarkdown: "- [ ] #task twin" }];
  const pair = makeQueue([ABC[0], twin(5), twin(6), ["failed", "Z"]]);
  const on = (line) => ({ path: "n.md", line, text: "- [ ] #task twin", ch: 0 });
  assert.equal(planAgentWalkJump(pair, { direction: 1, cursor: on(5) }).entry.line, 6);
  assert.equal(jump(pair, { cursor: on(6) }), "Z");
  assert.equal(jump(pair, { cursor: on(30) }), "A", "an unknown copy is no origin");
  const first = buildAgentWalkAnchor(pair.entries, 1, DAY, on(5));
  const left = makeQueue([ABC[0], twin(5), ["failed", "Z"]]);
  assert.equal(jump(left, { anchor: first, cursor: on(5) }), "Z");
});

test("group jump: first task of the next and previous occupied group, wrapping", () => {
  const queue = makeQueue(GROUPS);
  const group = (options) => jump(queue, { groupJump: true, ...options });
  assert.equal(group({}), "A");
  assert.equal(group({ direction: -1 }), "D");
  assert.equal(group({ cursor: cursorOn(queue, "A") }), "C");
  assert.equal(group({ cursor: cursorOn(queue, "B"), repeat: 2 }), "D");
  assert.equal(group({ cursor: cursorOn(queue, "E") }), "A");
  assert.equal(group({ cursor: cursorOn(queue, "E"), direction: -1 }), "C");
  const single = makeQueue(ABC);
  assert.equal(jump(single, { groupJump: true, cursor: cursorOn(single, "B") }), "A");
});

test("group jump: a group that emptied is entered from where it stood", () => {
  const before = makeQueue(GROUPS);
  const anchor = anchorOn(before, "C");
  const after = makeQueue([GROUPS[0], GROUPS[1], GROUPS[3], GROUPS[4]]);
  const slid = { ...cursorOn(after, "D"), line: anchor.cursor.line };
  assert.equal(jump(after, { groupJump: true, anchor, cursor: slid }), "D");
  assert.equal(jump(after, { groupJump: true, anchor, cursor: slid, direction: -1 }), "A");
  assert.equal(jump(after, { groupJump: true, anchor, cursor: slid, repeat: 2 }), "A");
  // The group outlives the landed task: the jump still leaves that group.
  const some = makeQueue([GROUPS[0], GROUPS[2], GROUPS[3]]);
  assert.equal(jump(some, { groupJump: true, anchor: anchorOn(before, "B"), cursor: null }), "C");
});

test("landing line: moved, multi-agent, and stale lines", () => {
  const [entry] = makeQueue([["failed", "A"]]).entries;
  assert.deepEqual(agentWalkResolveEntry(`intro\n\n${entry.originalMarkdown}\n`, entry), { ok: true, line: 2, ch: 0 });
  // The second agent's own column opens its card, not the first agent's.
  const line = "- [ ] #task Two [[bobs/one/one|1]] [[bobs/two/two|2]] ^two";
  const second = { ...entry, originalMarkdown: line, blockId: "two", linkPath: "bobs/two/two", linkCh: line.indexOf("bobs/two") };
  assert.deepEqual(agentWalkResolveEntry(line, second), { ok: true, line: 0, ch: second.linkCh });
  const reworded = line.replace("Two", "Number two");
  assert.equal(agentWalkResolveEntry(reworded, second).ch, reworded.indexOf("bobs/two"));
  const alone = "- [ ] #task Two [[bobs/two/two|2]] ^two";
  assert.equal(agentWalkResolveEntry(alone, second).ch, 0, "now the first link");
  const code = "- [ ] #task Two `[[bobs/one/one]]` [[bobs/two/two|2]] ^two";
  assert.equal(agentWalkResolveEntry(code, second).ch, 0, "a link in code is no link");
  for (const gone of [line.replace("[ ]", "[x]"), "- [ ] #task Two [[bobs/one/one|1]] ^two", "nothing", ""]) {
    assert.equal(agentWalkResolveEntry(gone, second).ok, false, gone);
  }
});

test("toast: matches the plan's sample and stays readable without color", () => {
  const [entry] = makeQueue([["failed", "A"]]).entries;
  const failed = {
    ...entry,
    originalMarkdown: "- [ ] #task Fix the stale widget cache [[bobs/bob-cli-11z/bob-cli-11z|A]] ^fix",
    linkPath: "bobs/bob-cli-11z/bob-cli-11z",
    stem: "bob-cli-11z", agent: "bob-cli-11z", reason: "finalizer failed", rank: 2, total: 5,
  };
  assert.equal(buildAgentWalkNoticeModel(failed, { now: NOW }).text, [
    "✕ FAILED 1/1 · 2 of 5",
    "Fix the stale widget cache",
    "bob-cli-11z · athena · 3h ago — finalizer failed",
    "Open agent card",
  ].join("\n"));
  const full = buildAgentWalkNoticeModel(failed, { now: NOW, cardKey: "⌥A", chipClickable: true, wrapped: true });
  assert.match(full.text, /^✕ FAILED 1\/1 · 2 of 5 · wrapped\n/);
  assert.match(full.text, /\n⌥A Open agent card · or click its chip$/);
  assert.match(buildAgentWalkNoticeModel({ ...failed, group: "needs_you" }).text, /^\? NEEDS YOU /);
  const thin = { ...failed, group: "review", state: "review_thin", reason: null, summary: "Done, it says" };
  assert.match(buildAgentWalkNoticeModel(thin, { now: NOW }).text, /^✓ REVIEW .*\n.*\n.* 3h ago · no evidence — Done, it says\n/);
  const long = buildAgentWalkNoticeModel({ ...failed, reason: `line one\nline two ${"x".repeat(900)}` }, { now: NOW });
  assert.equal(long.text.split("\n").length, 4, "an agent's line breaks add no lines");
  assert.ok(long.said.length <= 160 && long.said.endsWith("…"));
  assert.equal(buildAgentWalkNoticeModel({ ...failed, total: 1 }, { wrapped: true }).wrapped, false);
  const bare = buildAgentWalkNoticeModel({ ...failed, agent: null, machine: "", stateSince: null, reason: null }, { now: NOW });
  assert.equal(bare.text.split("\n")[2], "bob-cli-11z");
});

test("toast: `Agents clear` is only for a queue known to be empty", () => {
  const text = (queue) => agentWalkQueueNoticeModel(queue).text;
  assert.equal(text(null), AGENT_WALK_API_REQUIRED_NOTICE);
  assert.match(text({ available: false, reason: "tasks" }), /Tasks is still indexing/);
  assert.match(text({ available: false, reason: "config", message: "agents.folder is not a folder" }), /agents\.folder is not a folder/);
  assert.match(text({ available: false, reason: "error" }), /try again/);
  assert.match(text(makeQueue([], { indexing: 1 })), /1 agent note is still indexing/);
  assert.match(text(makeQueue([], { indexing: 4 })), /4 agent notes are still indexing/);
  assert.equal(text(makeQueue([])), "🤖 Agents clear");
  assert.equal(agentWalkQueueNoticeModel(makeQueue(ABC, { indexing: 2 })), null);
});

class FakeEl {
  constructor(options = {}) {
    this.cls = options.cls || "";
    this.text = options.text || "";
    this.attr = options.attr || {};
    this.children = [];
  }

  createDiv(options) {
    const child = new FakeEl(options);
    this.children.push(child);
    return child;
  }

  createSpan(options) {
    return this.createDiv(options);
  }

  allText() {
    return this.text + this.children.map((child) => child.allText()).join("");
  }
}

test("toast: the card sets agent text as text and carries its group", () => {
  const [entry] = makeQueue([["needs_you", "A", { reason: "<img src=x onerror=alert(1)>" }]]).entries;
  const root = new FakeEl();
  const model = buildAgentWalkNoticeModel(entry, { now: NOW, cardKey: "⌘⇧K" });
  const card = renderAgentWalkNoticeFragment(model, root);
  assert.equal(card.attr["data-agent-group"], "needs_you");
  assert.equal(card.attr["aria-label"], model.text);
  assert.equal(
    card.allText(),
    "? NEEDS YOU1/11 of 1Aagent-A · athena · 3h ago — <img src=x onerror=alert(1)>⌘⇧K Open agent card",
  );
  const clear = renderAgentWalkNoticeFragment(agentWalkQueueNoticeModel(makeQueue([])), new FakeEl());
  assert.equal(clear.attr["data-agent-group"], "clear");
  assert.match(clear.allText(), /^Agents clear/);
});

// A plugin over one in-memory note, with the real plan, anchor, and toast.
// Only the pane work inside `landOnWalkEntry` is stood in for.
function makeWalker(queue, options = {}) {
  const plugin = Object.create(NavigationHotkeysPlugin.prototype);
  const state = { queue, cursor: options.cursor || null, busy: false, day: DAY, landings: [], land: options.land || null };
  plugin.app = {
    plugins: { plugins: { "bob-ledger-tools": { api: { agentWalk: { version: 1, queue: () => state.queue } } } } },
    hotkeyManager: options.hotkeyManager,
  };
  plugin.agentWalkAnchor = null;
  plugin.agentWalkChain = Promise.resolve();
  plugin.agentWalkNotice = null;
  for (const anchor of ["reviewAnchor", "laneWalkAnchor", "todayWalkAnchor", "lastBankWalkScope"]) {
    plugin[anchor] = Object.freeze({ of: anchor });
  }
  plugin.reviewWalkBusy = () => state.busy;
  plugin.laneReleaseDateText = () => state.day;
  plugin.getActiveMarkdownView = () => null;
  plugin.isVimNormalModeEditor = () => false;
  plugin.getReviewJumpCursor = () => state.cursor && { path: state.cursor.path, line: state.cursor.line, text: state.cursor.text };
  plugin.getReviewWalkOriginCursor = () => state.cursor && { path: state.cursor.path, line: state.cursor.line - 1, ch: state.cursor.ch };
  plugin.landOnWalkEntry = async (entry, landOptions) => {
    state.landings.push([entry.text, landOptions]);
    const answer = state.land ? await state.land(entry) : null;
    if (answer) return answer;
    state.cursor = { path: entry.path, line: entry.line, text: entry.originalMarkdown, ch: 0 };
    return { ok: true, stale: false, settled: Promise.resolve(true) };
  };
  return { plugin, state, landed: () => state.landings.map(([name]) => name) };
}

const lastNotice = () => notices.at(-1).message;

test("walk: answering B in place then pressing ]a, [a, and 2]a", async () => {
  for (const [direction, repeat, expected] of [[1, 1, "C"], [-1, 1, "A"], [1, 2, "A"]]) {
    const { plugin, state, landed } = makeWalker(makeQueue(ABC));
    await plugin.jumpToAgentTask(1, { repeat: 2 });
    assert.deepEqual(landed(), ["B"]);
    state.queue = makeQueue([ABC[0], ABC[2]]);
    state.cursor = cursorOn(state.queue, "C");
    assert.equal(await plugin.jumpToAgentTask(direction, { repeat }), true);
    assert.equal(landed().at(-1), expected, `${repeat} × ${direction}`);
  }
});

test("walk: rapid presses each take one step, and one toast stays up", async () => {
  const { plugin, landed } = makeWalker(makeQueue(GROUPS));
  notices.length = 0;
  await Promise.all([1, 1, 1, 1].map((direction) => plugin.jumpToAgentTask(direction)));
  assert.deepEqual(landed(), ["A", "B", "C", "D"]);
  assert.equal(notices.filter((notice) => !notice.hidden).length, 1);
  assert.match(lastNotice(), /^✓ REVIEW 1\/2 · 4 of 5/);
});

test("walk: a landing passes its origin and line check, and no other walk moves", async () => {
  const queue = makeQueue(ABC);
  const { plugin, state } = makeWalker(queue, { cursor: { path: "other.md", line: 7, text: "prose", ch: 4 } });
  await plugin.jumpToAgentTask(1);
  const [, options] = state.landings[0];
  assert.deepEqual(options.jumpOrigin, { path: "other.md", line: 6, ch: 4 });
  assert.deepEqual(options.resolveLine(queue.entries[0].originalMarkdown), { ok: true, line: 0, ch: 0 });
  for (const anchor of ["reviewAnchor", "laneWalkAnchor", "todayWalkAnchor", "lastBankWalkScope"]) {
    assert.deepEqual(plugin[anchor], { of: anchor });
  }
  // Wrapping onto the task under the cursor adds no empty `<C-o>` step.
  state.queue = makeQueue([ABC[0]]);
  await plugin.jumpToAgentTask(1);
  assert.equal(state.landings.at(-1)[1].jumpOrigin, null);
});

test("walk: a day change drops the landing but not the cursor", async () => {
  const { plugin, state, landed } = makeWalker(makeQueue(ABC));
  await plugin.jumpToAgentTask(1, { repeat: 2 });
  state.day = "2026-12-22";
  await plugin.jumpToAgentTask(1);
  assert.equal(landed().at(-1), "C", "the cursor still stands on B");
  state.day = "2026-12-23";
  state.cursor = { path: "other.md", line: 1, text: "", ch: 0 };
  await plugin.jumpToAgentTask(1);
  assert.equal(landed().at(-1), "A");
});

test("walk: a stale landing replans once from a fresh queue", async () => {
  const { plugin, state, landed } = makeWalker(makeQueue(ABC));
  notices.length = 0;
  state.land = () => {
    state.land = null;
    state.queue = makeQueue(ABC.slice(1));
    return { ok: false, stale: true, settled: Promise.resolve(false) };
  };
  assert.equal(await plugin.jumpToAgentTask(1), true);
  assert.deepEqual(landed(), ["A", "B"]);
  assert.equal(notices.length, 1);

  const anchor = plugin.agentWalkAnchor;
  state.land = () => ({ ok: false, stale: true, settled: Promise.resolve(false) });
  assert.equal(await plugin.jumpToAgentTask(1), false);
  assert.equal(landed().length, 4, "two tries, no more");
  assert.equal(lastNotice(), AGENT_WALK_STALE_NOTICE);
  assert.equal(plugin.agentWalkAnchor, anchor);
});

test("walk: a jump that never settles is reported and leaves the anchor", async () => {
  const failures = [
    { ok: false, stale: false, settled: Promise.resolve(false) },
    { ok: true, stale: false, settled: Promise.resolve(false) },
    { ok: true, stale: false, settled: Promise.reject(new Error("closed")) },
  ];
  for (const failure of failures) {
    failure.settled.catch(() => {});
    const { plugin, state } = makeWalker(makeQueue(ABC));
    await plugin.jumpToAgentTask(1);
    const anchor = plugin.agentWalkAnchor;
    state.land = () => failure;
    assert.equal(await plugin.jumpToAgentTask(1), false);
    assert.equal(lastNotice(), AGENT_WALK_JUMP_FAILURE_NOTICE);
    assert.equal(plugin.agentWalkAnchor, anchor);
    state.land = null;
    assert.equal(await plugin.jumpToAgentTask(1), true, "the walk goes on");
  }
});

test("walk: no queue lands nothing, and only a known-empty one forgets the landing", async () => {
  const { plugin, state, landed } = makeWalker(makeQueue(ABC));
  await plugin.jumpToAgentTask(1);
  const anchor = plugin.agentWalkAnchor;
  for (const queue of [null, { available: false, reason: "config", message: "bad" }, makeQueue([], { indexing: 3 })]) {
    state.queue = queue;
    assert.equal(await plugin.jumpToAgentTask(1), false);
    assert.equal(plugin.agentWalkAnchor, anchor);
  }
  state.queue = makeQueue([]);
  assert.equal(await plugin.jumpToAgentTask(1), false);
  assert.equal(lastNotice(), "🤖 Agents clear");
  assert.equal(plugin.agentWalkAnchor, null);
  plugin.app.plugins.plugins = {};
  assert.equal(await plugin.jumpToAgentTask(1), false);
  assert.equal(lastNotice(), AGENT_WALK_API_REQUIRED_NOTICE);
  assert.equal(landed().length, 1);
});

test("walk: a settling review answer blocks the keys and keeps the selector", async () => {
  const { plugin, state, landed } = makeWalker(makeQueue(ABC));
  const remembered = [];
  plugin.rememberBracketRepeatType = (type) => remembered.push(type);
  state.busy = true;
  assert.equal(plugin.walkAgents(1), false);
  assert.equal(await plugin.jumpToAgentTask(1), false);
  assert.deepEqual([remembered, landed()], [[], []]);
  state.busy = false;
  assert.equal(await plugin.walkAgents(1), true);
  assert.deepEqual([remembered, landed()], [["a"], ["A"]]);
});

test("walk: the toast names the card key, and the chip only when a click opens it", async () => {
  const hotkeyManager = {
    getHotkeys: (id) => (id === "bob-navigation-hotkeys:task-card-agent" ? [{ modifiers: ["Alt"], key: "A" }] : null),
    getDefaultHotkeys: () => null,
  };
  const chip = (label, rects = 1) => ({ getAttribute: () => label, getClientRects: () => Array(rects).fill({}) });
  const show = async (chips, extra = {}) => {
    const { plugin } = makeWalker(makeQueue([["failed", "A", extra]]), { hotkeyManager });
    const line = { querySelectorAll: () => chips };
    const node = { nodeType: 1, closest: () => line };
    plugin.getActiveMarkdownView = () => ({
      editor: { cm: { domAtPos: () => ({ node }) }, posToOffset: () => 0, getCursor: () => ({ line: 0, ch: 0 }) },
    });
    await plugin.jumpToAgentTask(1);
    return lastNotice().split("\n").at(-1);
  };
  assert.match(await show([chip("agent-A · Failed")]), /Open agent card · or click its chip$/);
  assert.match(await show([chip("agent-A · Failed")]), /A Open agent card/);
  assert.match(await show([chip("agent-A · Failed", 0)]), /Open agent card$/, "a hidden chip cannot be clicked");
  assert.match(await show([chip("agent-B · Done")]), /Open agent card$/, "another agent's chip");
  assert.match(await show([chip("agent-A · Failed")], { origin: "manual" }), /Open agent card$/, "a manual bind is a label");
  assert.match(await show([]), /Open agent card$/);
});

// The parts of the CodeMirror Vim adapter the keys rely on, with its real
// rules: the newest mapping wins, a context matches loosely but unmaps
// strictly, and stock `]<character>` motions answer every bracket chord.
class FakeVim {
  constructor() {
    this.actions = {};
    this.stock = ["]<character>", "[<character>"].map((keys) => ({ keys, type: "motion" }));
    this.keymap = [...this.stock];
  }

  defineAction(name, fn) {
    this.actions[name] = fn;
  }

  mapCommand(keys, type, name, _args, extra) {
    this.keymap.unshift({ keys, type, action: name, ...extra });
  }

  unmap(keys, context) {
    const at = this.keymap.findIndex((item) => item.keys === keys && item.context === context);
    if (at >= 0) this.keymap.splice(at, 1);
    return at >= 0;
  }

  mapclear() {
    this.keymap = [...this.stock];
  }

  findKey(cm, key) {
    const vim = cm.state.vim || (cm.state.vim = { inputState: { keyBuffer: [], prefixRepeat: [] } });
    const input = vim.inputState;
    input.keyBuffer.push(key);
    const [, digits, keys] = /^(\d*)(.*)$/.exec(input.keyBuffer.join(""));
    if (!keys) return () => true;
    const mode = "normal";
    const open = this.keymap.filter((item) => !item.context || item.context == mode); // eslint-disable-line eqeqeq
    const full = open.find((item) => item.keys === keys || (item.keys.endsWith("<character>") && keys.length === 2 && item.keys[0] === keys[0]));
    if (!full) {
      if (open.some((item) => item.keys.startsWith(keys))) return () => true;
      vim.inputState = { keyBuffer: [], prefixRepeat: [] };
      return undefined;
    }
    if (full.type === "motion") input.selectedCharacter = key;
    input.keyBuffer.length = 0;
    return () => {
      vim.inputState = { keyBuffer: [], prefixRepeat: [] };
      if (full.type === "action") this.actions[full.action](cm, { repeat: digits ? Number(digits) : 1, repeatIsExplicit: Boolean(digits) }, vim);
      return true;
    };
  }
}

function loadPlugin(t, vim) {
  const previousWindow = global.window;
  const keydown = new Set();
  global.window = {
    CodeMirrorAdapter: { Vim: vim },
    setTimeout: (callback) => callback(),
    addEventListener: (type, fn) => type === "keydown" && keydown.add(fn),
    removeEventListener: (type, fn) => type === "keydown" && keydown.delete(fn),
  };
  t.after(() => { global.window = previousWindow; });
  const plugin = new NavigationHotkeysPlugin();
  const commands = new Map();
  const cleanups = [];
  const leafChange = [];
  const storage = new Map();
  plugin.app = {
    workspace: {
      getActiveFile: () => null,
      getActiveViewOfType: () => null,
      on: (name, fn) => { if (name === "active-leaf-change") leafChange.push(fn); return {}; },
      onLayoutReady: (fn) => fn(),
    },
    loadLocalStorage: (key) => storage.get(key),
    saveLocalStorage: (key, value) => storage.set(key, value),
  };
  plugin.addCommand = (spec) => commands.set(spec.id, spec);
  plugin.register = (fn) => cleanups.push(fn);
  plugin.registerEvent = () => {};
  plugin.registerEditorExtension = () => {};
  for (const name of [
    "registerVimMappingsWhenReady", "registerVimJumpHistoryVaultEvents", "registerOpenTaskJumpInputListeners",
    "registerReviewRefreshInputListeners", "registerCountedBulletPropertyInputListeners",
    "registerCountedTaskMoveInputListeners", "registerCountedLaneToggleInputListeners",
    "registerClearSearchHighlightInputListeners", "captureActiveFilePosition",
    "refreshDashScrollCaptureTarget", "ensureTemplaterNewNoteTrigger",
  ]) {
    plugin[name] = () => {};
  }
  plugin.onload();
  const calls = [];
  plugin.jumpToAgentTask = (...args) => { calls.push(args); return true; };
  const cm = { state: {} };
  const press = (keys) => {
    calls.length = 0;
    for (const key of keys) {
      for (const fn of [...keydown]) fn({ key, ctrlKey: false, metaKey: false });
      const run = window.CodeMirrorAdapter.Vim.findKey(cm, key, "user");
      if (run) run();
    }
    return calls.slice();
  };
  return {
    plugin, commands, press, keydown,
    activate: () => leafChange.forEach((fn) => fn(null)),
    unload: () => { plugin.onunload(); cleanups.forEach((fn) => fn()); },
  };
}

const CHORDS = [
  ["]a", [1, { repeat: 1 }]],
  ["[a", [-1, { repeat: 1 }]],
  ["]A", [1, { groupJump: true, repeat: 1 }]],
  ["[A", [-1, { groupJump: true, repeat: 1 }]],
  ["3]a", [1, { repeat: 3 }]],
  ["12[A", [-1, { groupJump: true, repeat: 12 }]],
];

function assertChords(app) {
  for (const [keys, call] of CHORDS) assert.deepEqual(app.press(keys), [call], keys);
}

// Bryan's Vimrc maps the other chords as Ex commands.
function loadVimrc(vim, commands) {
  for (const [keys, id] of [["]t", "jump-to-next-today-task"], ["]]", "repeat-next-bracket-walk"], ["]}", "repeat-next-uppercase-bracket-walk"]]) {
    vim.defineAction(id, () => commands.get(id).callback());
    vim.mapCommand(keys, "action", id, {}, { context: "normal" });
  }
}

test("keys: one dispatch per chord, through adapter swaps, resets, and unload", (t) => {
  const first = new FakeVim();
  const app = loadPlugin(t, first);
  loadVimrc(first, app.commands);
  assertChords(app);
  assert.equal(app.plugin.bracketRepeatType, "a");
  assert.deepEqual(app.press("]]"), [[1]], "]] repeats the agent walk");
  assert.deepEqual(app.press("]}"), [[1, { groupJump: true }]]);

  // Vimrc support reloads: the same adapter loses every mapping.
  first.mapclear();
  loadVimrc(first, app.commands);
  assertChords(app);
  assert.deepEqual(app.press("]]"), [[1]]);

  // A new adapter takes over; activating an editor is enough on its own.
  const second = new FakeVim();
  window.CodeMirrorAdapter.Vim = second;
  loadVimrc(second, app.commands);
  app.activate();
  assert.equal(second.keymap.filter((item) => /^[\][]a$/i.test(item.keys)).length, 4);
  assertChords(app);
  for (let index = 0; index < 5; index += 1) app.activate();
  assert.equal(second.keymap.filter((item) => /^[\][]a$/i.test(item.keys)).length, 4, "installed once");

  app.unload();
  assert.equal(app.keydown.size, 0);
  for (const vim of [first, second]) {
    assert.deepEqual(vim.keymap.map((item) => item.keys), ["]}", "]]", "]t", "]<character>", "[<character>"]);
  }
  assert.deepEqual(app.press("]a"), []);
});

test("keys: another mapping of a chord wins and outlives this plugin", (t) => {
  const vim = new FakeVim();
  const foreign = [];
  vim.defineAction("mine", () => foreign.push("before"));
  vim.mapCommand("]a", "action", "mine", {}, { context: "normal" });
  const app = loadPlugin(t, vim);
  assert.deepEqual(app.press("]a"), []);
  assert.deepEqual(foreign, ["before"]);
  assert.deepEqual(app.press("[a"), [[-1, { repeat: 1 }]], "the free chords still work");
  // A mapping made after ours, in the very same mode.
  vim.defineAction("later", () => foreign.push("after"));
  vim.mapCommand("[a", "action", "later", {}, { context: "normal" });
  assert.deepEqual(app.press("[a"), []);
  app.unload();
  assert.deepEqual(vim.keymap.filter((item) => item.type === "action").map((item) => item.action), ["later", "mine"]);
  // Reloading the plugin starts clean.
  const again = loadPlugin(t, vim);
  assert.deepEqual(again.press("]A"), [[1, { groupJump: true, repeat: 1 }]]);
});

test("keys: no adapter, or one that cannot be asked, is safe", (t) => {
  const app = loadPlugin(t, null);
  assert.equal(app.plugin.ensureAgentWalkKeys(), false);
  const plain = new FakeVim();
  plain.findKey = undefined;
  window.CodeMirrorAdapter.Vim = plain;
  for (let index = 0; index < 3; index += 1) app.activate();
  assert.equal(plain.keymap.length, plain.stock.length + AGENT_WALK_VIM_KEYS.length, "installed once, blind");
  app.unload();
  assert.equal(plain.keymap.length, plain.stock.length);
});

test("counts: a command or repeat takes the pending count once, before it waits", async () => {
  const { plugin, state, landed } = makeWalker(makeQueue(GROUPS));
  const input = { keyBuffer: [], prefixRepeat: ["2"], motionRepeat: [] };
  const cm = { state: { vim: { inputState: input } } };
  plugin.getActiveMarkdownView = () => ({ editor: {} });
  plugin.isVimNormalModeEditor = () => true;
  plugin.resolveVimCodeMirror = () => cm;
  plugin.bracketRepeatType = "a";
  const pending = plugin.repeatBracketWalk(1);
  assert.deepEqual(cm.state.vim.inputState.prefixRepeat, [], "consumed synchronously");
  await pending;
  assert.deepEqual(landed(), ["B"]);
  await plugin.repeatBracketWalk(1);
  assert.deepEqual(landed(), ["B", "C"], "the next press is a single step");
  cm.state.vim.inputState.prefixRepeat = ["2"];
  state.cursor = cursorOn(state.queue, "A");
  await plugin.repeatBracketWalk(1, { uppercase: true });
  assert.equal(landed().at(-1), "D");
});

test("commands: four agent-walk commands, no default hotkeys", (t) => {
  const { commands } = loadPlugin(t, null);
  const rows = {
    "jump-to-next-agent-task": "Agent walk: Jump to next task whose agent needs you",
    "jump-to-prev-agent-task": "Agent walk: Jump to previous task whose agent needs you",
    "jump-to-next-agent-group": "Agent walk: Jump to first task of next group",
    "jump-to-prev-agent-group": "Agent walk: Jump to first task of previous group",
  };
  for (const [id, name] of Object.entries(rows)) {
    assert.equal(commands.get(id).name, name);
    assert.equal(Object.hasOwn(commands.get(id), "hotkeys"), false);
  }
});

test("walkMode v10: a mark keeps a valid count and drops any other", () => {
  const plugin = { refreshBracketModeIndicator: () => {} };
  const api = createWalkModeApi(plugin);
  const mark = { tier: "failed", label: "Agents: 2 failed" };
  assert.deepEqual(api.setAttention("a", { ...mark, count: 2 }), { ok: true });
  assert.deepEqual(plugin.bracketModeAttention.a, { ...mark, count: 2 });
  for (const count of [0, -1, 1.5, "3", NaN, Infinity, null, undefined, {}]) {
    assert.deepEqual(api.setAttention("a", { ...mark, count }), { ok: true }, String(count));
    assert.deepEqual(plugin.bracketModeAttention.a, mark, String(count));
  }
  assert.deepEqual(api.setAttention("a", null), { ok: true });
  assert.deepEqual(plugin.bracketModeAttention, {});
});
