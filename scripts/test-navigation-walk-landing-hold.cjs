// The walk landing hold and the review walk's landing lock
// (docs/freshness.md §6): bob-ledger-tools' refresh lanes wait until the next
// note has painted, and walk keys wait until the landing finishes.
const assert = require("node:assert/strict");
const Module = require("node:module");
const test = require("node:test");
const { ModalStub } = require("./modal-harness.cjs");

const frames = [];
global.window = {
  setTimeout: (callback) => callback(),
  requestAnimationFrame: (callback) => frames.push(callback),
  cancelAnimationFrame: () => {},
};
class TestMarkdownView {}
class TestPlugin {}
const notices = [];
class TestNotice {
  constructor(message) {
    notices.push(typeof message === "string" ? message : "[card]");
  }
  hide() {}
}
const originalLoad = Module._load;
Module._load = function loadWithObsidianStubs(request, parent, isMain) {
  if (request === "obsidian") {
    return {
      MarkdownView: TestMarkdownView,
      Modal: class TestModal extends ModalStub {},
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
    return { EditorView: TestEditorView, keymap: { of: (value) => value } };
  }
  return originalLoad.call(this, request, parent, isMain);
};
const NavigationHotkeysPlugin = require("../plugins/bob-navigation-hotkeys/main.js");
const { helpers } = NavigationHotkeysPlugin;
const { bankWalkPlan } = require("../plugins/bob-ledger-tools/main.js").helpers;
Module._load = originalLoad;

const DAY = "2026-12-26";
const HERE = "here.md";
const NEXT = "next.md";
const AGENT_LINK = "bobs/a/a";
const FAILED = "Could not jump to task";

const microtasks = () => new Promise((resolve) => setImmediate(resolve));
const deferred = () => {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
};
async function frame() {
  for (const callback of frames.splice(0)) callback();
  await microtasks();
}

function makeEditor(text) {
  const state = { lines: text.split("\n"), cursor: { line: 0, ch: 0 } };
  return {
    state,
    getCursor: () => ({ ...state.cursor }),
    setCursor(at, ch) {
      state.cursor = typeof at === "object" ? { line: at.line, ch: at.ch || 0 } : { line: at, ch: ch || 0 };
    },
    getLine: (line) => state.lines[line],
    getValue: () => state.lines.join("\n"),
    getScrollInfo: () => null,
  };
}

function row(tier, path, line, text, rank, total) {
  const tags = tier === "pre" || tier === "post" ? `#task #gtd #${tier}` : "#task";
  return {
    key: `${path}:${line}`, path, line, lineNumber: line - 1, text, tier, tierLabel: tier.toUpperCase(),
    originalMarkdown: `- [${tier === "next" ? "*" : " "}] ${tags} ${text}${text === "Two" ? ` [[${AGENT_LINK}|A]] ^two` : ""}`,
    lane: "ready", fresh: "2026-12-01", dueOn: DAY, daysOverdue: 0, interval: 7,
    rank, total, tierRank: 1, tierTotal: 1, blockId: text === "Two" ? "two" : null,
  };
}

// Two or more notes, the real landing code, and a stand-in for every
// bob-ledger-tools walk API. `log` records holds, releases, and opened notes.
function makeWorld(options = {}) {
  frames.length = 0;
  notices.length = 0;
  const rows = options.rows || [row("next", HERE, 1, "One", 1, 3), row("next", NEXT, 1, "Two", 2, 3), row("next", NEXT, 2, "Three", 3, 3)];
  const log = [];
  const live = new Set();
  const editors = new Map();
  for (const path of [HERE, NEXT]) {
    const lines = rows.filter((item) => item.path === path).sort((a, b) => a.line - b.line);
    editors.set(path, makeEditor(lines.map((item) => item.originalMarkdown).join("\n")));
  }
  const files = new Map([...editors.keys()].map((path) => [path, { path, extension: "md", basename: path.slice(0, -3) }]));
  const world = { rows, log, live, editors, path: HERE, now: 1_000_000, openGate: null, showGate: null, readGate: null };
  const entry = rows.find((item) => item.path === NEXT);
  const oneRow = { ...entry, rank: 1, total: 1 };
  const api = {
    version: 3,
    freshness: {
      version: 7, checklistTiers: true,
      queue: () => world.rows.map((item) => ({ ...item })),
      counts: () => ({ due: world.rows.length, new: 0, rotten: 0, refreshedToday: 0, upkeepToday: 0, budget: null }),
      stampLine: (line) => line,
      keepLine: (line) => line,
      reviewEntryView: (item) => ({ ok: true, tier: item.tier, label: item.tierLabel, detail: "", actionHint: "" }),
    },
    laneWalk: { version: 2, queue: () => ({ available: true, entries: [{ ...oneRow, lane: "next", laneLabel: "NEXT", laneRank: 1, laneTotal: 1 }], counts: {} }) },
    todayWalk: {
      version: 1,
      queue: () => {
        const item = { ...oneRow, groupId: "3", groupIndex: 0, groupRank: 1, groupTotal: 1, groupLabel: "Build", ledgerLine: null, extraGroups: 0 };
        return {
          available: true, date: DAY, dailyPath: null, entries: [item],
          groups: [{ id: "3", entryLine: 3, endLine: 5, label: "Build", displayLabel: "Build", first: item, last: item, count: 1 }],
          ledgerMap: { linksByLine: {}, entrySpanByLine: {} },
          counts: { total: 1, groups: 1, runningGroupIndex: -1, hasSection: true },
        };
      },
    },
    agentWalk: {
      version: 1,
      queue: () => ({
        available: true, counts: { tasks: 1, needs_you: 1, failed: 0, review: 0 },
        entries: [{ ...oneRow, group: "needs_you", groupLabel: "NEEDS YOU", groupRank: 1, groupTotal: 1, linkPath: AGENT_LINK, linkCh: 0, stem: "a", agent: "a", machine: "athena", state: "needs_you", origin: "manual" }],
      }),
    },
    bankWalk: {
      version: 1, plan: bankWalkPlan, anchor: () => null, setAnchor: () => {}, busy: () => false,
      resolve: () => ({ ok: true, line0: entry.line - 1, ch: 0 }),
      snapshot: () => ({
        available: true, scope: "waiting", generation: 1, counts: { waiting: 1, total: 1 },
        entries: [{ key: "bank", date: DAY, line: entry.line, path: NEXT, text: entry.originalMarkdown, payee: "Cafe", amountText: "-$1", dayRank: 1, dayTotal: 1 }],
        days: [{ date: DAY, first: 0, last: 0, count: 1 }],
      }),
    },
    stats: { version: 1, append: async () => {} },
    ...(options.landingHold === undefined
      ? {
          landingHold: {
            version: 1,
            take: () => {
              const token = {};
              live.add(token);
              log.push("hold");
              return () => { if (live.delete(token)) log.push("release"); };
            },
          },
        }
      : options.landingHold ? { landingHold: options.landingHold } : null),
  };
  const plugins = {
    "bob-ledger-tools": { api },
    "task-status-cycler": { api: { version: 2, completeTaskAtCursor: async () => ({ ok: true }) } },
  };
  const viewOf = (path) => ({ file: files.get(path), editor: editors.get(path) });
  const plugin = Object.create(NavigationHotkeysPlugin.prototype);
  world.plugin = plugin;
  plugin.app = {
    plugins: { plugins },
    vault: { getAbstractFileByPath: (path) => files.get(path) || null },
    workspace: {
      getActiveFile: () => files.get(world.path),
      getActiveViewOfType: () => viewOf(world.path),
      getLeaf: () => ({
        openFile: async (file) => {
          log.push(`opening ${file.path}`);
          if (world.openGate) await world.openGate.promise;
          log.push(`open ${file.path}`);
          if (world.showGate) world.showGate.promise.then(() => { world.path = file.path; });
          else world.path = file.path;
        },
      }),
    },
  };
  Object.assign(plugin, {
    reviewAnchor: null, reviewLanding: null, reviewWalkCurrent: null, reviewLandingEpoch: 0, reviewGestureSeq: 0,
    reviewWalkLock: null, successorPickerUnavailable: false, activeSuccessorPicker: null,
    reviewSuccessorGestureOwner: null, reviewSuccessorWalkHold: null, reviewAnsweredKeys: { day: null, keys: new Set() },
    vimJumpHistory: helpers.createVimJumpHistory(), vimJumpOperationToken: 0, vimJumpHistoryChain: Promise.resolve(),
    vimJumpSuppressNativeMirror: false, pendingTaskMoveJumpDeferred: null, pendingTaskMoveJumpCompletion: null,
    pendingTaskMoveJumpLandingId: null, taskMoveLandingSeq: 0, pendingOpenTaskJumpCenterDeferred: null,
    filePositions: new Map(), laneWalkAnchor: null, todayWalkAnchor: null, agentWalkAnchor: null,
    laneWalkChain: Promise.resolve(), todayWalkChain: Promise.resolve(), agentWalkChain: Promise.resolve(),
    bankWalkChain: Promise.resolve(), bankWalkPendingCount: 0, lastBankWalkScope: null,
  });
  plugin.isVimNormalModeEditor = () => false;
  plugin.findMarkdownLeafByPath = () => null;
  plugin.readLinkPickerNoteContent = async (path) => {
    if (world.readGate) await world.readGate.promise;
    return editors.get(path).getValue();
  };
  plugin.reviewAdvanceNow = () => world.now;
  plugin.laneReleaseDateText = () => DAY;
  plugin.applyNavTaskSettleToCurrentEditor = () => {};
  plugin.api = helpers.createDependencyNavApi(plugin);
  world.editor = editors.get(HERE);
  // Stand on the first row as `]s` would, then forget how we got there.
  world.land = async () => {
    assert.equal(await plugin.jumpToDueTask(1, { endpoint: "first" }), true);
    assert.equal(live.size, 0, "a landing in the same note releases at once");
    log.length = 0;
    notices.length = 0;
  };
  world.answer = () => plugin.api.reviewWalk.continue(
    plugin.api.reviewWalk.capture(world.editor),
    { kind: "lane", notice: "Answered", handledRefs: [{ path: HERE, line: 0, raw: rows[0].originalMarkdown }] },
  );
  return world;
}

const WALKS = {
  review: (plugin) => plugin.jumpToDueTask(1, { endpoint: "last" }),
  lane: (plugin) => plugin.jumpToLaneTask(1),
  today: (plugin) => plugin.jumpToTodayTask(1),
  agent: (plugin) => plugin.jumpToAgentTask(1),
  bank: (plugin) => plugin.jumpToBankRow(1),
};

for (const [name, walk] of Object.entries(WALKS)) {
  test(`${name} walk: the hold covers the open and ends two frames after it`, async () => {
    const world = makeWorld();
    assert.equal(await walk(world.plugin), true);
    await microtasks();
    assert.equal(world.path, NEXT);
    assert.deepEqual(world.log, ["hold", `opening ${NEXT}`, `open ${NEXT}`]);
    await frame();
    assert.equal(world.live.size, 1, "the first frame only starts the paint");
    await frame();
    assert.equal(world.live.size, 0);
  });

  test(`${name} walk: an older bob-ledger-tools still lands`, async () => {
    for (const landingHold of [null, { version: 0, take: () => assert.fail("too old") }, { version: 1 }, { version: 1, take: () => { throw new Error("no"); } }, { version: 1, take: () => null }]) {
      const world = makeWorld({ landingHold });
      assert.equal(await walk(world.plugin), true);
      assert.equal(world.path, NEXT);
    }
  });
}

test("a hidden window gets no frames, so a timer releases the hold", async () => {
  const world = makeWorld();
  assert.equal(await world.plugin.jumpToLaneTask(1), true);
  await microtasks();
  assert.equal(world.live.size, 1);
  await new Promise((resolve) => setTimeout(resolve, 130));
  assert.equal(world.live.size, 0);
  assert.ok(frames.length > 0, "no frame ever ran");
});

test("a landing that fails releases the hold at once", async () => {
  const gone = makeWorld();
  gone.plugin.app.vault.getAbstractFileByPath = () => null;
  assert.equal(await gone.plugin.jumpToLaneTask(1), false);
  assert.deepEqual(gone.log, ["hold", "release", "hold", "release"], "the stale row is tried twice");

  const refused = makeWorld();
  refused.plugin.app.workspace.getLeaf = () => { throw new Error("no leaf"); };
  assert.equal(await refused.plugin.jumpToLaneTask(1), false);
  assert.equal(refused.live.size, 0);
});

test("an answer holds refreshes from its first moment until the next note has painted", async () => {
  const world = makeWorld();
  await world.land();
  const origin = world.plugin.api.reviewWalk.capture(world.editor);
  assert.deepEqual(world.log, [], "a gesture that may still wait on a card holds nothing");
  const done = world.plugin.continueReviewWalkAfter(origin, { kind: "lane", notice: "Answered" });
  assert.deepEqual(world.log, ["hold"], "taken before the first await");
  assert.deepEqual(await done, { ok: true, advanced: true, stopped: false });
  assert.equal(world.path, NEXT);
  assert.equal(world.live.size, 1, "only the landing's own hold is left");
  const opened = world.log.indexOf(`open ${NEXT}`);
  assert.ok(!world.log.slice(0, opened).includes("release"), "nothing let go before the note opened");
  await frame();
  await frame();
  assert.equal(world.live.size, 0);
  assert.equal(notices.length, 1);
});

test("every way out of an answer releases the hold", async () => {
  const cases = {
    stay: { outcome: { kind: "keep-in-place" } },
    "nothing written": { outcome: null },
    stop: {
      rows: [row("next", HERE, 1, "One", 1, 2), row("post", HERE, 2, "Close", 2, 2)],
      outcome: { kind: "complete" }, expected: { ok: true, advanced: false, stopped: true },
    },
    stale: { outcome: { kind: "lane" }, before: (plugin) => { plugin.reviewLandingEpoch += 1; } },
    park: {
      outcome: { kind: "complete", follow: { path: NEXT, text: "- [*] #task Two", label: "Two" } },
      before: (plugin, world) => {
        plugin.landOnTask = async () => {
          await microtasks();
          assert.equal(world.live.size, 1, "held until the parked jump lands");
          return { ok: true, line: 0 };
        };
      },
      expected: { ok: true, advanced: false, parked: true, landed: true },
    },
    error: {
      outcome: { kind: "lane" }, before: (plugin) => { plugin.laneReleaseDateText = () => { throw new Error("no day"); }; },
      expected: { ok: false, advanced: false, stopped: false },
    },
    "queue now empty": { outcome: { kind: "lane" }, before: (_plugin, world) => { world.rows = []; } },
  };
  for (const [name, item] of Object.entries(cases)) {
    const world = makeWorld({ rows: item.rows });
    await world.land();
    const origin = world.plugin.captureReviewGesture(world.editor);
    assert.ok(origin && !origin.busy, name);
    if (item.before) item.before(world.plugin, world);
    const result = await world.plugin.continueReviewWalkAfter(origin, item.outcome);
    assert.deepEqual(result, item.expected || { ok: true, advanced: false, stopped: false }, name);
    assert.ok(world.log.includes("hold"), name);
    assert.equal(world.live.size, 0, name);
  }
});

test("the paths that reach the advance directly hold and release too", async () => {
  const world = makeWorld();
  await world.land();
  assert.equal(await world.plugin.jumpToDueTask(1, { fromAdvance: true, preamble: "Kept", fromStamp: world.plugin.reviewAnchor }), true);
  assert.deepEqual(world.log.slice(0, 4), ["hold", "hold", `opening ${NEXT}`, `open ${NEXT}`]);
  await frame();
  await frame();
  assert.equal(world.live.size, 0);
});

test("a landing slower than 3 s still swallows the next key", async () => {
  const world = makeWorld();
  const { plugin } = world;
  await world.land();
  world.openGate = deferred();
  const done = world.answer();
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(world.log.at(-1), `opening ${NEXT}`);
  world.now += 9_000;
  assert.equal(plugin.reviewWalkBusy(), true);
  assert.equal(plugin.api.reviewWalk.capture(world.editor).busy, true);
  assert.equal(plugin.api.reviewWalk.answers().inFlight, true);
  for (const walk of Object.values(WALKS)) assert.equal(await walk(plugin), false);
  world.openGate.resolve();
  assert.equal((await done).advanced, true);
  assert.equal(world.log.filter((line) => line.startsWith("open ")).length, 1);
  assert.equal(notices.length, 1);
  assert.equal(plugin.api.reviewWalk.answers().inFlight, false);
  assert.equal(plugin.reviewWalkBusy(), true, "then the usual settle window");
  world.now += 350;
  assert.equal(plugin.reviewWalkBusy(), false);
});

test("the walk stays locked until the cursor is on the row", async () => {
  const world = makeWorld();
  await world.land();
  world.showGate = deferred();
  const done = world.answer();
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(notices.length, 1, "the toast does not wait for the cursor");
  world.now += 4_000;
  assert.equal(world.plugin.reviewWalkBusy(), true);
  world.showGate.resolve();
  await microtasks();
  await frame();
  assert.equal((await done).advanced, true);
  assert.equal(world.path, NEXT);
  assert.equal(world.live.size, 1, "the paint wait starts only now");
});

// Where the landing hangs, and what may already have happened by then.
for (const [where, gate] of [["reading the note", "readGate"], ["opening it", "openGate"]]) {
  test(`a landing that hangs while ${where} gives up after 10 s and changes nothing late`, async () => {
    const world = makeWorld();
    const { plugin } = world;
    await world.land();
    const stuck = deferred();
    world[gate] = stuck;
    const done = world.answer();
    await new Promise((resolve) => setTimeout(resolve, 5));
    world.now += 9_999;
    assert.equal(plugin.reviewWalkBusy(), true);
    assert.deepEqual(notices, []);
    world.now += 1;
    assert.equal(plugin.reviewWalkBusy(), false);
    assert.deepEqual(notices, [`Answered\n${FAILED}`], "the answer is still reported, once");

    // Bryan moves on: another landing, and a gesture that holds the lock.
    world[gate] = null;
    assert.equal(await plugin.jumpToDueTask(1, { endpoint: "first" }), true);
    const landing = plugin.reviewLanding;
    const anchor = plugin.reviewAnchor;
    const origin = plugin.captureReviewGesture(world.editor);
    assert.ok(origin && !origin.busy);
    const lock = plugin.reviewWalkLock;
    notices.length = 0;
    world.log.length = 0;
    stuck.resolve();
    assert.equal((await done).advanced, false);
    await microtasks();
    assert.equal(plugin.reviewLanding, landing);
    assert.equal(plugin.reviewAnchor, anchor);
    assert.equal(plugin.reviewWalkLock, lock, "the newer gesture keeps its lock");
    assert.equal(world.editors.get(NEXT).getCursor().line, 0);
    assert.deepEqual(notices, []);
    assert.equal(world.live.size, 0);
    if (gate === "readGate") assert.ok(!world.log.includes(`opening ${NEXT}`), "no note opens late");
  });
}

test("a landing gives up on its own timer, and unload drops it without a word", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const world = makeWorld();
  await world.land();
  world.openGate = deferred();
  world.plugin.advanceReviewWalkAfterAnswer({ preamble: "Kept", anchor: world.plugin.reviewAnchor });
  await microtasks();
  t.mock.timers.tick(9_999);
  assert.deepEqual(notices, []);
  t.mock.timers.tick(1);
  assert.deepEqual(notices, [`Kept\n${FAILED}`]);

  const closing = makeWorld();
  await closing.land();
  closing.openGate = deferred();
  const done = closing.plugin.advanceReviewWalkAfterAnswer({ preamble: "Kept", anchor: closing.plugin.reviewAnchor });
  await microtasks();
  closing.plugin.dropReviewWalkLanding();
  t.mock.timers.tick(20_000);
  closing.openGate.resolve();
  assert.deepEqual(await done, { advanced: false, stopped: false });
  assert.deepEqual(notices, []);
  assert.equal(closing.plugin.reviewWalkBusy(), false);
});

test("a checklist answer holds, locks, and gives up the same way", async () => {
  const rows = [row("pre", HERE, 1, "Stretch", 1, 2), row("next", NEXT, 1, "Two", 2, 2)];
  const world = makeWorld({ rows });
  const { plugin } = world;
  await world.land();
  world.openGate = deferred();
  const slow = plugin.claimReviewWalkCtrlEnter(world.editor);
  await microtasks();
  assert.deepEqual(world.log, ["hold", "hold", `opening ${NEXT}`]);
  world.now += 9_000;
  assert.equal(plugin.reviewWalkBusy(), true);
  assert.equal(await plugin.jumpToDueTask(1), false);
  world.openGate.resolve();
  assert.deepEqual(await slow, { ok: true });
  assert.equal(notices.length, 1);
  await frame();
  await frame();
  assert.equal(world.live.size, 0);
  world.now += 1_499;
  assert.equal(plugin.reviewWalkBusy(), true, "leaving PRE keeps its longer settle window");
  world.now += 1;
  assert.equal(plugin.reviewWalkBusy(), false);

  const stuck = makeWorld({ rows });
  await stuck.land();
  stuck.openGate = deferred();
  const late = stuck.plugin.claimReviewWalkCtrlEnter(stuck.editor);
  await microtasks();
  stuck.now += 10_000;
  stuck.plugin.releaseReviewSuccessorGestureOwner(stuck.plugin.reviewSuccessorGestureOwner);
  assert.equal(stuck.plugin.reviewWalkBusy(), false);
  assert.deepEqual(notices, [`✓ Done · Stretch\n${FAILED}`]);
  stuck.plugin.takeReviewWalkLock(3_000);
  const lock = stuck.plugin.reviewWalkLock;
  stuck.openGate.resolve();
  assert.deepEqual(await late, { ok: true });
  assert.equal(stuck.plugin.reviewWalkLock, lock);
  assert.equal(stuck.plugin.reviewLanding, null);
  assert.equal(notices.length, 1);
  assert.equal(stuck.live.size, 0);
});

// --- Landing timer (`reviewWalk.timings()`) ---

function timedWorld(options) {
  const world = makeWorld(options);
  world.perf = 1_000;
  world.tabs = 5;
  world.plugin.reviewTimingNow = () => world.perf;
  world.plugin.app.workspace.iterateRootLeaves = (visit) => { for (let i = 0; i < world.tabs; i += 1) visit({}); };
  world.press = (at) => world.plugin.noteReviewTimingInput({ key: "p", view: window, timeStamp: at });
  world.timings = () => world.plugin.api.reviewWalk.timings();
  return world;
}

test("an answer's landing is timed from the key to the answer, the open, and the paint", async () => {
  const world = timedWorld();
  await world.land();
  assert.equal(world.plugin.api.reviewWalk.version, 4);
  world.press(1_000);
  world.perf = 1_120;
  world.openGate = deferred();
  const done = world.answer();
  await new Promise((resolve) => setTimeout(resolve, 5));
  world.press(1_200);
  world.perf = 1_400;
  world.openGate.resolve();
  assert.equal((await done).advanced, true);
  await microtasks();
  const { at, ...opened } = world.timings().at(-1);
  assert.match(at, /^\d{2}:\d{2}:\d{2}$/);
  assert.deepEqual(opened, { noteChanged: true, openTabs: 5, answerMs: 120, openMs: 400, paintMs: null },
    "a key pressed during the landing does not restart its clock");
  await frame();
  world.perf = 1_433;
  await frame();
  assert.equal(world.timings().at(-1).paintMs, 433);
  assert.equal(world.timings().length, 2, "the landing that began the walk, then the answer's");
});

test("a walk key without an answer is timed too, and a hidden window's paint stays unknown", async () => {
  const world = timedWorld();
  world.press(990);
  assert.equal(await world.plugin.jumpToDueTask(1, { endpoint: "first" }), true);
  await microtasks();
  world.perf += 60_000;
  await frame();
  await frame();
  const [{ at, ...step }] = world.timings();
  assert.deepEqual(step, { noteChanged: false, openTabs: 5, answerMs: null, openMs: 10, paintMs: null });
});

test("the timer keeps 50 frozen landings that name no note and hold no text", async () => {
  const world = timedWorld();
  for (let index = 0; index < 55; index += 1) {
    world.tabs = index;
    await world.plugin.jumpToDueTask(1, { endpoint: "first" });
  }
  const timings = world.timings();
  assert.deepEqual([timings.length, timings[0].openTabs, timings.at(-1).openTabs], [50, 5, 54]);
  assert.ok(Object.isFrozen(timings) && timings.every(Object.isFrozen));
  assert.doesNotMatch(JSON.stringify(timings), /here|next|One/);
  assert.deepEqual(helpers.createDependencyNavApi(null).reviewWalk.timings(), []);
});

test("only a real key or click starts the clock", () => {
  const world = timedWorld();
  const { plugin } = world;
  const note = (event) => { plugin.noteReviewTimingInput({ view: window, ...event }); return plugin.reviewTimingInputAt; };
  assert.equal(note({ key: "p", timeStamp: 400 }), 400, "waiting for a busy window counts");
  assert.equal(note({ key: "Alt", timeStamp: 500 }), 400);
  assert.equal(note({ key: "p", timeStamp: 600, repeat: true }), 400);
  assert.equal(note({ type: "pointerdown", timeStamp: 700 }), 700);
  assert.equal(note({ key: "p", timeStamp: 20, view: {} }), 1_000, "a pop-out counts from its own start");
  assert.equal(note({ key: "p", timeStamp: 9_999 }), 1_000);
});

test("the key listeners cover the main window and later pop-outs", () => {
  const { plugin } = timedWorld();
  const heard = [];
  let openPopout = null;
  plugin.registerDomEvent = (win, type, _handler, options) => heard.push([win, type, options]);
  plugin.registerEvent = () => {};
  plugin.app.workspace.on = (name, handler) => { assert.equal(name, "window-open"); openPopout = handler; };
  plugin.registerReviewTimingInputListeners();
  const popout = {};
  openPopout({}, popout);
  const passive = { capture: true, passive: true };
  assert.deepEqual(heard, [window, popout].flatMap((win) => [[win, "keydown", passive], [win, "pointerdown", passive]]));
});

test("a broken timer never affects a landing", async () => {
  const broken = () => { throw new Error("no clock"); };
  const breaks = {
    clock: (plugin) => { plugin.reviewTimingNow = broken; },
    tabs: (plugin) => { plugin.app.workspace.iterateRootLeaves = broken; },
    store: (plugin) => { plugin.reviewTimings = 7; },
    input: (plugin) => { plugin.reviewTimingInputAt = "soon"; },
  };
  for (const [name, damage] of Object.entries(breaks)) {
    const world = timedWorld();
    await world.land();
    damage(world.plugin);
    world.press(1_000);
    assert.equal((await world.answer()).advanced, true, name);
    assert.equal(world.path, NEXT, name);
    assert.equal(notices.length, 1, name);
    await frame();
    await frame();
    assert.equal(world.live.size, 0, name);
    assert.doesNotThrow(() => world.timings(), name);
  }
});
