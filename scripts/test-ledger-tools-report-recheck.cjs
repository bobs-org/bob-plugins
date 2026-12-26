// The shared recheck rules of the vault reports: when each one is read again,
// and when its views hear about it. Every service must follow the same table.
const assert = require("node:assert/strict");
const test = require("node:test");
const { LedgerToolsPlugin, makeFreshnessApp } = require("./ledger-tools-harness.cjs");

const {
  REPORT_MAX_AGE_MS,
  REPORT_WRITE_QUIET_MS,
  REPORT_WRITE_MAX_WAIT_MS,
  REPORT_PROMPT_DELAY_MS,
  reportDisplayState,
  reportIdentityKey,
  albumYamlDoneDecision,
} = LedgerToolsPlugin.helpers;

const NOTE = "cash.md";

const SERVICES = [
  { x: "projects", Api: "Projects" },
  { x: "areas", Api: "Areas" },
  { x: "notebook", Api: "Notebook" },
  { x: "album", Api: "Album" },
];

async function flush() { for (let i = 0; i < 20; i += 1) await Promise.resolve(); }

class FakeTimers {
  constructor() { this.now = 0; this.next = 0; this.jobs = new Map(); }
  setTimeout(callback, delay) {
    const id = ++this.next;
    this.jobs.set(id, { callback, at: this.now + delay });
    return id;
  }
  clearTimeout(id) { this.jobs.delete(id); }
  setInterval() { return ++this.next; }
  clearInterval() {}
  async tick(ms) {
    const target = this.now + ms;
    for (;;) {
      const due = [...this.jobs.entries()].filter(([, job]) => job.at <= target)
        .sort((left, right) => left[1].at - right[1].at || left[0] - right[0])[0];
      if (!due) break;
      this.jobs.delete(due[0]);
      this.now = due[1].at;
      due[1].callback();
      await flush();
    }
    this.now = target;
    await flush();
  }
}

function eventSource() {
  const handlers = new Map();
  return {
    on(event, callback) {
      handlers.set(event, [...(handlers.get(event) || []), callback]);
      return { event, callback };
    },
    emit(event, ...args) { for (const callback of handlers.get(event) || []) callback(...args); },
  };
}

// A service on a fake clock. `answer` is what the next reads return.
function makeService({ x, Api }, { burst = false } = {}) {
  const app = makeFreshnessApp({ tasks: [] });
  const vault = eventSource();
  const metadata = eventSource();
  const workspace = eventSource();
  const file = { path: NOTE, extension: "md" };
  const frontmatter = { type: "[[area]]", parent: "[[root]]" };
  app.vault = { getMarkdownFiles: () => [file], cachedRead: () => "# Cash\n", on: vault.on };
  app.metadataCache = { on: metadata.on, getFileCache: () => ({ frontmatter }) };
  app.workspace = { on: workspace.on, onLayoutReady: (callback) => callback() };
  const plugin = new LedgerToolsPlugin(app, {});
  const timers = new FakeTimers();
  plugin[`${x}Timers`] = timers;
  plugin.registerEvent = () => {};
  plugin.registerInterval = () => {};
  if (burst) {
    plugin.setupBurstRefreshCoordinator({
      now: () => timers.now,
      setTimeout: (callback, delay) => timers.setTimeout(callback, delay),
      clearTimeout: (id) => timers.clearTimeout(id),
    });
  }
  plugin[`setup${Api}Data`]();
  const service = {
    plugin, timers, vault, metadata, workspace, file, reads: 0, version: 1, failing: null, gate: null,
    state: () => plugin[`${x}ReportState`](),
    subscribe: (fn, options) => plugin[`api${Api}Subscribe`](fn, options),
    read: (options) => plugin[`api${Api}Report`](options),
    invalidate: (reason, options) => plugin[`api${Api}Invalidate`](reason, options),
    sync: (options) => plugin[`api${Api}Sync`](options),
    write: (path = NOTE) => vault.emit("modify", { path, extension: "md" }),
    open: () => { workspace.emit("file-open", file); workspace.emit("active-leaf-change", {}); },
    focus: () => plugin[`${x}ScheduleRevalidate`]("focus"),
    rollover: (now) => plugin[`${x}RefreshRollover`](now),
    close: () => { plugin[`teardown${Api}Data`](); if (burst) plugin.teardownBurstRefreshCoordinator(); },
  };
  plugin[`${x}SpawnList`] = async () => {
    service.reads += 1;
    if (service.gate) await service.gate;
    if (service.failing) return { ok: false, ...service.failing };
    const raw = JSON.stringify({ version: service.version });
    return { ok: true, raw, report: { version: service.version, areas: [], albums: [], projects: [], notebooks: [] } };
  };
  plugin[`${x}SpawnSync`] = async () => ({ ok: true, report: { ok: true } });
  return service;
}

function watch(service, options) {
  const heard = [];
  const release = service.subscribe((state) => {
    heard.push({
      version: state.report?.version ?? null, stale: state.stale, refreshing: state.refreshing,
      outdated: state.outdated, checking: state.checking, error: state.error?.code || null,
      syncBusy: state.syncBusy, today: state.today,
    });
  }, options);
  return { heard, release };
}

// Runs one check against every service, on a service that already has a report.
function eachService(name, check, options) {
  for (const kind of SERVICES) {
    test(`${kind.x}: ${name}`, async () => {
      const service = makeService(kind, options);
      try {
        const view = watch(service);
        await service.timers.tick(0);
        assert.equal(service.reads, 1, "an opening card reads at once");
        assert.equal(view.heard.at(-1).version, 1);
        assert.equal(service.state().stale, false);
        view.heard.length = 0;
        await check(service, view.heard, view);
      } finally { service.close(); }
    });
  }
}

test("the timing constants are the ones the epic settled", () => {
  assert.equal(REPORT_MAX_AGE_MS, 5 * 60 * 1000);
  assert.equal(REPORT_WRITE_QUIET_MS, 1000);
  assert.equal(REPORT_WRITE_MAX_WAIT_MS, 5000);
  assert.equal(REPORT_PROMPT_DELAY_MS, 300);
});

test("outdated and checking say only what a view may show", () => {
  const report = {};
  const flags = (state) => {
    const { outdated, checking } = reportDisplayState(state);
    return { outdated, checking };
  };
  assert.deepEqual(flags({ report: null, refreshing: true, error: null }), { outdated: false, checking: true });
  assert.deepEqual(flags({ report, refreshing: true, stale: true, error: null }), { outdated: false, checking: false });
  assert.deepEqual(flags({ report, refreshing: false, error: {} }), { outdated: true, checking: false });
  assert.deepEqual(flags({ report, refreshing: true, error: {} }), { outdated: true, checking: true });
  assert.deepEqual(flags({ report: null, refreshing: false, error: {} }), { outdated: false, checking: false });
});

test("a report object has one name in string paint keys", () => {
  const first = {};
  assert.equal(reportIdentityKey(first), reportIdentityKey(first));
  assert.notEqual(reportIdentityKey(first), reportIdentityKey({}));
  assert.equal(reportIdentityKey(null), "0");
});

eachService("switching notes with nothing changed reads nothing and tells nobody", async (service, heard) => {
  for (let i = 0; i < 5; i += 1) {
    service.open();
    assert.equal(service.timers.jobs.size, 0, "not even a timer");
    await service.timers.tick(REPORT_PROMPT_DELAY_MS);
  }
  assert.equal(service.reads, 1);
  assert.deepEqual(heard, []);
  assert.equal(service.timers.jobs.size, 0);
});

eachService("a run of writes is read once, one second after the last", async (service, heard) => {
  for (let i = 0; i < 4; i += 1) {
    service.write();
    await service.timers.tick(500);
  }
  assert.equal(service.state().stale, true, "a write marks the report for the write guards");
  assert.deepEqual(heard, [], "a write alone tells no view");
  await service.timers.tick(REPORT_WRITE_QUIET_MS - 500 - 1);
  assert.equal(service.reads, 1);
  await service.timers.tick(1);
  assert.equal(service.reads, 2);
  assert.equal(service.state().stale, false);
  assert.equal(service.state().generation, service.state().reportGeneration);
  assert.deepEqual(heard, [], "the same answer tells no view");
  await service.timers.tick(60 * 1000);
  assert.equal(service.reads, 2);
});

eachService("writes that never stop are read within five seconds of the first", async (service) => {
  const started = service.timers.now;
  while (service.reads === 1 && service.timers.now - started < 20 * 1000) {
    service.write();
    await service.timers.tick(200);
  }
  assert.equal(service.reads, 2);
  assert.ok(service.timers.now - started <= REPORT_WRITE_MAX_WAIT_MS + 200, `${service.timers.now - started} ms`);
  assert.ok(service.timers.now - started >= REPORT_WRITE_MAX_WAIT_MS);
});

eachService("a switch during a run of writes adds no read and moves none", async (service) => {
  service.write();
  await service.timers.tick(400);
  service.open();
  await service.timers.tick(REPORT_WRITE_QUIET_MS - 400 - 1);
  assert.equal(service.reads, 1);
  await service.timers.tick(1);
  assert.equal(service.reads, 2);
  await service.timers.tick(5000);
  assert.equal(service.reads, 2);
});

eachService("a changed answer tells each view once", async (service, heard) => {
  service.version = 2;
  const before = service.state().report;
  service.write();
  await service.timers.tick(REPORT_WRITE_QUIET_MS);
  assert.equal(heard.length, 1);
  assert.equal(heard[0].version, 2);
  assert.notEqual(service.state().report, before);
});

eachService("the same answer keeps the report object", async (service) => {
  const before = service.state().report;
  await service.read({ force: true, wait: true });
  assert.equal(service.reads, 2);
  assert.equal(service.state().report, before);
});

eachService("a failure and its recovery each show, and the last good report stays", async (service, heard) => {
  service.failing = { code: "timeout", message: "timed out" };
  service.write();
  await service.timers.tick(REPORT_WRITE_QUIET_MS);
  assert.equal(heard.length, 1, "one notification for the failure");
  assert.deepEqual(
    [heard[0].version, heard[0].outdated, heard[0].checking, heard[0].error], [1, true, false, "timeout"]);
  assert.equal(service.state().stale, true);
  heard.length = 0;

  await service.timers.tick(60 * 1000);
  assert.equal(service.reads, 2, "a failure starts no loop of its own");
  service.open();
  await service.timers.tick(REPORT_PROMPT_DELAY_MS);
  assert.equal(service.reads, 3, "a switch after a failure tries once more");
  heard.length = 0;

  service.failing = null;
  service.open();
  await service.timers.tick(REPORT_PROMPT_DELAY_MS);
  assert.equal(service.reads, 4);
  assert.deepEqual(heard.map((state) => [state.outdated, state.checking, state.error]), [
    [true, true, "timeout"], [false, false, null],
  ], "a retry shows that it runs, then that it worked");
  heard.length = 0;
  service.open();
  await service.timers.tick(REPORT_PROMPT_DELAY_MS);
  assert.equal(service.reads, 4);
});

eachService("a switch reads a report that is more than five minutes old", async (service, heard) => {
  await service.timers.tick(REPORT_MAX_AGE_MS);
  service.open();
  await service.timers.tick(REPORT_PROMPT_DELAY_MS);
  assert.equal(service.reads, 1, "exactly five minutes is not too old");
  await service.timers.tick(1);
  service.open();
  await service.timers.tick(REPORT_PROMPT_DELAY_MS);
  assert.equal(service.reads, 2);
  assert.deepEqual(heard, []);
  service.open();
  await service.timers.tick(REPORT_PROMPT_DELAY_MS);
  assert.equal(service.reads, 2, "the check starts the five minutes again");
});

eachService("a card that opens onto an old report asks again", async (service, _heard, view) => {
  view.release();
  await service.timers.tick(REPORT_MAX_AGE_MS + 1);
  service.open();
  await service.timers.tick(REPORT_PROMPT_DELAY_MS);
  assert.equal(service.reads, 1, "nobody shows it, so the switch reads nothing");
  const opened = watch(service);
  assert.equal(opened.heard[0].version, 1, "the last good report shows first");
  await service.timers.tick(0);
  assert.equal(service.reads, 2);
});

eachService("window focus always reads again, and quietly", async (service, heard) => {
  service.focus();
  service.focus();
  await service.timers.tick(REPORT_PROMPT_DELAY_MS);
  assert.equal(service.reads, 2);
  assert.deepEqual(heard, []);
  service.version = 2;
  service.focus();
  await service.timers.tick(REPORT_PROMPT_DELAY_MS);
  assert.equal(service.reads, 3);
  assert.equal(heard.length, 1);
});

eachService("Bob's own write keeps the short delay, and a vault write never moves it", async (service) => {
  service.invalidate("record-update");
  await service.timers.tick(200);
  service.write();
  await service.timers.tick(99);
  assert.equal(service.reads, 1);
  await service.timers.tick(1);
  assert.equal(service.reads, 2);
  assert.equal(service.state().stale, false, "the read covers the write before it");
  await service.timers.tick(5000);
  assert.equal(service.reads, 2);
});

eachService("Bob's own write pulls a waiting read in", async (service) => {
  service.write();
  await service.timers.tick(100);
  service.invalidate("record-update");
  await service.timers.tick(REPORT_PROMPT_DELAY_MS);
  assert.equal(service.reads, 2);
  await service.timers.tick(5000);
  assert.equal(service.reads, 2);
});

eachService("a card that opens after a write asks at once, and the waiting read is dropped", async (service) => {
  service.write();
  await service.timers.tick(100);
  watch(service);
  await service.timers.tick(0);
  assert.equal(service.reads, 2);
  await service.timers.tick(5000);
  assert.equal(service.reads, 2);
});

eachService("a write during a read gets one more read", async (service, heard) => {
  let release;
  service.gate = new Promise((resolve) => { release = resolve; });
  service.focus();
  await service.timers.tick(REPORT_PROMPT_DELAY_MS);
  assert.equal(service.reads, 2);
  service.write();
  // The quiet second ends while the old read still runs.
  await service.timers.tick(REPORT_WRITE_QUIET_MS);
  assert.equal(service.reads, 2);
  service.gate = null;
  release();
  await service.timers.tick(0);
  assert.equal(service.reads, 3);
  assert.equal(service.state().stale, false);
  assert.deepEqual(heard, []);
});

eachService("somebody who waits for a write does not wait for the writes to go quiet", async (service) => {
  let release;
  service.gate = new Promise((resolve) => { release = resolve; });
  void service.read({ force: true });
  await flush();
  service.write();
  let settled = null;
  void service.read({ wait: true }).then((state) => { settled = state; });
  service.gate = null;
  release();
  await flush();
  await flush();
  assert.equal(service.reads, 3);
  assert.equal(settled?.stale, false);
  await service.timers.tick(5000);
  assert.equal(service.reads, 3);
});

eachService("a new day still tells every view", async (service, heard) => {
  const [year, month, day] = service.state().today.split("-").map(Number);
  assert.equal(service.rollover(new Date(year, month - 1, day + 1, 0, 1)), true);
  assert.equal(heard.length, 1);
  assert.notEqual(heard[0].today, `${year}-${month}-${day}`);
});

eachService("sync steps still show", async (service, heard) => {
  await service.sync({ automatic: false });
  assert.deepEqual(heard.map((state) => state.syncBusy), [true, false]);
});

eachService("a write guard hears every step, with the exact flags", async (service, heard) => {
  const guard = watch(service, { transitions: true });
  await service.timers.tick(0);
  guard.heard.length = 0;
  service.write();
  assert.deepEqual(guard.heard.map((state) => [state.stale, state.refreshing]), [[true, false]]);
  await service.timers.tick(REPORT_WRITE_QUIET_MS);
  assert.deepEqual(guard.heard.map((state) => [state.stale, state.refreshing]),
    [[true, false], [true, true], [false, false]]);
  assert.deepEqual(heard, []);
  guard.release();
  service.write();
  assert.equal(guard.heard.length, 3);
});

eachService("one broken view cannot stop the others", async (service) => {
  service.subscribe(() => { throw new Error("broken view"); });
  const view = watch(service);
  service.version = 2;
  service.write();
  await service.timers.tick(REPORT_WRITE_QUIET_MS);
  assert.equal(view.heard.at(-1).version, 2);
});

eachService("a burst of writes holds the read and the news; a sync somebody asked for does not wait", async (service, heard) => {
  const { plugin, timers } = service;
  service.version = 2;
  service.write();
  await timers.tick(950);
  // Two other notes change just before the quiet second ends.
  plugin.burstRefreshCoordinator.observe("one.md");
  plugin.burstRefreshCoordinator.observe("two.md");
  assert.equal(plugin.burstRefreshIsActive(), true);
  await timers.tick(50);
  assert.equal(service.reads, 1, "the read waits for the burst");
  void service.sync({ automatic: false });
  assert.equal(heard.at(-1).syncBusy, true, "sync shows at once");
  await flush();
  await timers.tick(200);
  assert.equal(plugin.burstRefreshIsActive(), false);
  assert.equal(heard.at(-1).version, 2);
  assert.equal(heard.at(-1).syncBusy, false);
}, { burst: true });

eachService("news held by a burst arrives once, after it", async (service, heard) => {
  const { plugin, timers } = service;
  service.version = 2;
  let release;
  service.gate = new Promise((resolve) => { release = resolve; });
  service.focus();
  await timers.tick(REPORT_PROMPT_DELAY_MS);
  assert.equal(service.reads, 2);
  plugin.burstRefreshCoordinator.observe("one.md");
  plugin.burstRefreshCoordinator.observe("two.md");
  service.gate = null;
  release();
  await flush();
  assert.equal(service.state().report.version, 2);
  assert.deepEqual(heard, []);
  await timers.tick(200);
  assert.equal(heard.length, 1);
  assert.equal(heard[0].version, 2);
}, { burst: true });

eachService("a walk landing holds the recheck and its news until the next note is open", async (service, heard) => {
  const { plugin, timers } = service;
  service.version = 2;
  service.write();
  await timers.tick(950);
  const release = plugin.landingHoldApi().take();
  await timers.tick(1000);
  assert.equal(service.reads, 1, "no read starts during the landing");
  assert.deepEqual(heard, []);
  release();
  await timers.tick(200);
  assert.equal(service.reads, 2, "one read follows it");
  assert.equal(heard.length, 1);
  assert.equal(heard[0].version, 2);
}, { burst: true });

test("restoring a hand-edited track first waits for a report no write has passed", async () => {
  const service = makeService(SERVICES[3]);
  const { plugin } = service;
  try {
    watch(service);
    await service.timers.tick(0);
    plugin.trackCardEligible = () => true;
    plugin.trackCardFrontmatter = () => ({});
    const versions = [];
    plugin.trackCardModelFor = () => { versions.push(service.state().report.version); return { state: "current" }; };
    service.version = 2;
    service.write();
    assert.equal(await plugin.trackCardRestoreEdited("eat/tracks/status/loved.md"), false);
    assert.equal(service.reads, 2, "it reads at once instead of waiting for the writes to go quiet");
    assert.ok(versions.every((version) => version === 2), "it decides on the new report");
  } finally { service.close(); }
});

test("album YAML Done refuses while the report is behind a write", async () => {
  const service = makeService(SERVICES[3]);
  try {
    watch(service);
    await service.timers.tick(0);
    const model = { path: "eat.md", issues: [], fields: [] };
    const done = () => albumYamlDoneDecision({ save: { ok: true }, reportState: service.state(), model });
    assert.notEqual(done().reason, "unavailable");
    service.write();
    assert.equal(done().reason, "unavailable");
    let release;
    service.gate = new Promise((resolve) => { release = resolve; });
    await service.timers.tick(REPORT_WRITE_QUIET_MS);
    assert.equal(service.state().refreshing, true);
    assert.equal(done().reason, "unavailable");
    service.gate = null;
    release();
    await flush();
    assert.notEqual(done().reason, "unavailable");
  } finally { service.close(); }
});

test("album chips refresh when a note's frontmatter changes, and only then", async () => {
  const service = makeService(SERVICES[3]);
  try {
    let refreshes = 0;
    service.plugin.scheduleAlbumRecordsRefresh = () => { refreshes += 1; };
    const change = (date) => service.metadata.emit("changed", service.file, { frontmatter: { type: "[[album]]", date } });
    change("2026-12-01");
    refreshes = 0;
    change("2026-12-01");
    assert.equal(refreshes, 0, "a body edit repaints no chips");
    change("2026-12-02");
    assert.equal(refreshes, 1);
  } finally { service.close(); }
});

test("a project card keeps its badge and counts through a recheck, then shows the new count", async () => {
  const service = makeService(SERVICES[0]);
  const { plugin } = service;
  try {
    let open = 5;
    let release = null;
    let gate = null;
    plugin.projectsSpawnList = async () => {
      const row = {
        path: "ship.md", stem: "ship", tasks: { open, shown: open, today: 1 },
        blocked: { kind: "dependency", waits_on: ["alpha#^a1"] }, contract_issues: [],
      };
      if (gate) await gate;
      return { ok: true, raw: JSON.stringify(row), report: { projectsByPath: new Map([[row.path, row]]) } };
    };
    watch(service);
    await service.timers.tick(0);
    const model = { kind: "project", terminal: false, lifecycle: { kind: "blocked", word: "BLOCKED" } };
    const shown = () => {
      const patch = plugin.homeCardLivePatchFor("ship.md", "project", model);
      return patch && [patch.open, patch.today, patch.blocked?.text];
    };
    assert.deepEqual(shown(), [5, 1, "waits on alpha"]);

    open = 4;
    gate = new Promise((resolve) => { release = resolve; });
    service.write();
    assert.deepEqual(shown(), [5, 1, "waits on alpha"], "a write blanks nothing");
    await service.timers.tick(REPORT_WRITE_QUIET_MS);
    assert.equal(service.state().refreshing, true);
    assert.deepEqual(shown(), [5, 1, "waits on alpha"], "nor does the recheck");
    release();
    await flush();
    assert.deepEqual(shown(), [4, 1, "waits on alpha"]);
  } finally { service.close(); }
});
