// The shared recheck rules (240x) applied to the bank data service, where each
// mount shows one or more commands: when a command is read again, and which
// mounts hear about it.
const assert = require("node:assert/strict");
const test = require("node:test");
const { LedgerToolsPlugin, makeFreshnessApp } = require("./ledger-tools-harness.cjs");

const {
  BANK_CACHE_SIZE,
  BANK_REVALIDATE_DEBOUNCE_MS,
  REPORT_MAX_AGE_MS,
  REPORT_WRITE_QUIET_MS,
  REPORT_WRITE_MAX_WAIT_MS,
} = LedgerToolsPlugin.helpers;

const NOTE = "bank/2026-11.md";
const LIST = { command: "list" };
const MONTH = { command: "report", month: "2026-11" };

async function flush() { for (let i = 0; i < 30; i += 1) await Promise.resolve(); }

class FakeTimers {
  constructor() { this.now = 0; this.next = 0; this.jobs = new Map(); }
  setTimeout(callback, delay) {
    const id = ++this.next;
    this.jobs.set(id, { callback, at: this.now + delay });
    return id;
  }
  clearTimeout(id) { this.jobs.delete(id); }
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

// The service on a fake clock. `versions` and `failing` set what the next read
// of `list`, `report`, or `config` returns.
function makeBank({ burst = false } = {}) {
  const app = makeFreshnessApp({ tasks: [] });
  const vault = eventSource();
  const metadata = eventSource();
  const workspace = eventSource();
  app.vault = { getMarkdownFiles: () => [{ path: NOTE }], on: vault.on };
  app.metadataCache = { on: metadata.on };
  app.workspace = { on: workspace.on };
  const plugin = new LedgerToolsPlugin(app, {});
  const timers = new FakeTimers();
  plugin.bankTimers = timers;
  plugin.registerEvent = () => {};
  plugin.registerInterval = () => {};
  if (burst) {
    plugin.setupBurstRefreshCoordinator({
      now: () => timers.now,
      setTimeout: (callback, delay) => timers.setTimeout(callback, delay),
      clearTimeout: (id) => timers.clearTimeout(id),
    });
  }
  plugin.setupBankData();
  const bank = {
    plugin, timers, reads: [], versions: {}, failing: {}, gate: null,
    count: (command) => bank.reads.filter((args) => !command || args[1] === command).length,
    write: (path = NOTE) => vault.emit("modify", { path }),
    open: () => { workspace.emit("file-open", {}); workspace.emit("active-leaf-change", {}); },
    focus: () => plugin.bankScheduleRevalidate("focus"),
    cached: (spec) => plugin.bankCache.get(LedgerToolsPlugin.helpers.bankCacheKey(LedgerToolsPlugin.helpers.bankBuildArgs(spec))),
    close: () => { plugin.teardownBankData(); if (burst) plugin.teardownBurstRefreshCoordinator(); },
  };
  plugin.bankSpawnFetch = async (args) => {
    bank.reads.push(args);
    if (bank.gate) await bank.gate;
    const command = args[1];
    if (bank.failing[command]) return { ok: false, ...bank.failing[command] };
    const report = { command, version: bank.versions[command] || 1 };
    return { ok: true, raw: JSON.stringify(report), report };
  };
  return bank;
}

function watch(bank, spec) {
  const heard = [];
  const release = bank.plugin.apiBankSubscribe(spec, (state) => {
    const [result] = Object.values(state.results);
    heard.push({
      version: result.report?.version ?? null, stale: result.stale, refreshing: result.refreshing,
      outdated: result.outdated, checking: result.checking, error: result.error?.code || null,
      today: state.today, state,
    });
  });
  return { heard, release };
}

// Runs one check on a service that already shows the list and a month.
function bankTest(name, check, options) {
  test(name, async () => {
    const bank = makeBank(options);
    try {
      const list = watch(bank, LIST);
      const month = watch(bank, MONTH);
      assert.deepEqual([list.heard.length, list.heard[0].checking], [1, true], "an opening card says that it loads");
      await bank.timers.tick(0);
      assert.equal(bank.count(), 2, "an opening card reads at once");
      assert.deepEqual(list.heard.map((state) => [state.version, state.checking]), [[null, true], [1, false]]);
      list.heard.length = 0;
      month.heard.length = 0;
      await check(bank, list, month);
    } finally { bank.close(); }
  });
}

bankTest("switching notes with nothing changed starts no bob process and tells nobody", async (bank, list, month) => {
  for (let i = 0; i < 5; i += 1) {
    bank.open();
    assert.equal(bank.timers.jobs.size, 0, "not even a timer");
    await bank.timers.tick(BANK_REVALIDATE_DEBOUNCE_MS);
  }
  assert.equal(bank.count(), 2);
  assert.deepEqual([list.heard, month.heard], [[], []]);
});

bankTest("a card that opens on a current report starts no bob process", async (bank) => {
  const opened = watch(bank, LIST);
  await bank.timers.tick(5000);
  assert.deepEqual(opened.heard.map((state) => [state.version, state.checking]), [[1, false]]);
  assert.equal(bank.count(), 2);
});

bankTest("a switch reads an aged report once, and only that one", async (bank, list, month) => {
  await bank.timers.tick(REPORT_MAX_AGE_MS);
  await bank.plugin.apiBankRefresh(MONTH);
  assert.equal(bank.count(), 3);
  bank.open();
  await bank.timers.tick(BANK_REVALIDATE_DEBOUNCE_MS);
  assert.equal(bank.count(), 3, "exactly five minutes is not too old");
  await bank.timers.tick(1);
  bank.open();
  await bank.timers.tick(BANK_REVALIDATE_DEBOUNCE_MS);
  assert.deepEqual([bank.count("list"), bank.count("report")], [2, 2]);
  bank.open();
  await bank.timers.tick(BANK_REVALIDATE_DEBOUNCE_MS);
  assert.equal(bank.count(), 4, "the check starts the five minutes again");
  assert.deepEqual([list.heard, month.heard], [[], []]);
});

bankTest("a run of writes reads each command once, one second after the last", async (bank, list, month) => {
  for (let i = 0; i < 4; i += 1) {
    bank.write();
    await bank.timers.tick(500);
  }
  assert.deepEqual([list.heard, month.heard], [[], []], "a write alone tells no view");
  await bank.timers.tick(REPORT_WRITE_QUIET_MS - 500 - 1);
  assert.equal(bank.count(), 2);
  await bank.timers.tick(1);
  assert.deepEqual([bank.count("list"), bank.count("report")], [2, 2]);
  assert.deepEqual([list.heard, month.heard], [[], []], "the same answer tells no view");
  await bank.timers.tick(60 * 1000);
  assert.equal(bank.count(), 4);
});

bankTest("writes that never stop are read within five seconds of the first", async (bank) => {
  const started = bank.timers.now;
  while (bank.count() === 2 && bank.timers.now - started < 20 * 1000) {
    bank.write();
    await bank.timers.tick(200);
  }
  const waited = bank.timers.now - started;
  assert.ok(waited >= REPORT_WRITE_MAX_WAIT_MS && waited <= REPORT_WRITE_MAX_WAIT_MS + 200, `${waited} ms`);
});

bankTest("one changed command tells only the mounts that show it, once", async (bank, list, month) => {
  const both = watch(bank, { fetches: [LIST, MONTH] });
  both.heard.length = 0;
  bank.versions.report = 2;
  const kept = bank.cached(LIST).report;
  bank.write();
  await bank.timers.tick(REPORT_WRITE_QUIET_MS);
  assert.equal(bank.count(), 4, "a command two mounts share is read once");
  assert.deepEqual(list.heard, []);
  assert.deepEqual(month.heard.map((state) => state.version), [2]);
  assert.equal(both.heard.length, 1);
  assert.equal(bank.cached(LIST).report, kept, "identical output keeps the report object");
});

bankTest("a refresh that returns the same text hands back the object on screen", async (bank) => {
  const kept = bank.cached(LIST).report;
  const result = await bank.plugin.apiBankRefresh(LIST);
  assert.equal(result.report, kept);
  assert.equal(result.stale, false);
});

bankTest("a failure and its recovery each show, and the last good report stays", async (bank, list, month) => {
  bank.failing.list = { code: "timeout", message: "timed out" };
  bank.write();
  await bank.timers.tick(REPORT_WRITE_QUIET_MS);
  assert.deepEqual(list.heard.map((state) => [state.version, state.outdated, state.checking, state.error]),
    [[1, true, false, "timeout"]]);
  assert.deepEqual(month.heard, []);
  assert.equal(list.heard[0].state.outdated, true);
  await bank.timers.tick(60 * 1000);
  assert.equal(bank.count(), 4, "a failure starts no loop of its own");
  list.heard.length = 0;

  bank.failing = {};
  bank.open();
  await bank.timers.tick(BANK_REVALIDATE_DEBOUNCE_MS);
  assert.deepEqual([bank.count("list"), bank.count("report")], [3, 2], "a switch tries only the failed command");
  assert.deepEqual(list.heard.map((state) => [state.outdated, state.checking, state.error]), [
    [true, true, "timeout"], [false, false, null],
  ], "a retry shows that it runs, then that it worked");
  bank.open();
  await bank.timers.tick(BANK_REVALIDATE_DEBOUNCE_MS);
  assert.equal(bank.count(), 5);
});

bankTest("window focus reads every shown command again, and quietly", async (bank, list, month) => {
  bank.focus();
  bank.focus();
  await bank.timers.tick(BANK_REVALIDATE_DEBOUNCE_MS);
  assert.deepEqual([bank.count("list"), bank.count("report")], [2, 2]);
  assert.deepEqual([list.heard, month.heard], [[], []]);
});

bankTest("a flag or acknowledgment still tells every view at once and reads soon", async (bank, list, month) => {
  bank.versions.list = 2;
  bank.plugin.apiBankInvalidate("ack");
  assert.deepEqual([list.heard.length, month.heard.length], [1, 1]);
  assert.deepEqual([list.heard[0].stale, list.heard[0].outdated], [true, false]);
  await bank.timers.tick(200);
  bank.write();
  await bank.timers.tick(BANK_REVALIDATE_DEBOUNCE_MS - 200 - 1);
  assert.equal(bank.count(), 2);
  await bank.timers.tick(1);
  assert.equal(bank.count(), 4, "the note write behind it does not delay the read");
  assert.equal(list.heard.at(-1).version, 2);
  await bank.timers.tick(5000);
  assert.equal(bank.count(), 4, "one read covers the action and its write");
});

bankTest("a write during a read gets one more read", async (bank, list, month) => {
  let release;
  bank.gate = new Promise((resolve) => { release = resolve; });
  bank.focus();
  await bank.timers.tick(BANK_REVALIDATE_DEBOUNCE_MS);
  assert.equal(bank.count(), 4);
  bank.write();
  // The quiet second ends while the old reads still run.
  await bank.timers.tick(REPORT_WRITE_QUIET_MS);
  assert.equal(bank.count(), 4);
  bank.gate = null;
  release();
  await bank.timers.tick(0);
  assert.deepEqual([bank.count("list"), bank.count("report")], [3, 3]);
  assert.equal(bank.cached(LIST).generation, bank.plugin.bankVaultGeneration);
  assert.deepEqual([list.heard, month.heard], [[], []]);
  await bank.timers.tick(60 * 1000);
  assert.equal(bank.count(), 6);
});

bankTest("a report behind a write is stale for a writer and unmarked for a view", async (bank) => {
  bank.write();
  const opened = watch(bank, LIST);
  assert.deepEqual([opened.heard[0].version, opened.heard[0].stale, opened.heard[0].outdated], [1, true, false]);
  await bank.timers.tick(0);
  assert.equal(bank.count("list"), 2, "a card that opens after a write asks at once");
});

bankTest("a new day still tells every view", async (bank, list, month) => {
  const [year, month1, day] = bank.plugin.bankLocalDay.split("-").map(Number);
  assert.equal(bank.plugin.bankRefreshRollover(new Date(year, month1 - 1, day + 1, 0, 1)), true);
  assert.deepEqual([list.heard.length, month.heard.length], [1, 1]);
  assert.equal(list.heard[0].today, bank.plugin.bankLocalDay);
});

bankTest("one broken view cannot stop the others", async (bank, list) => {
  bank.plugin.apiBankSubscribe(LIST, () => { throw new Error("broken view"); });
  const last = watch(bank, LIST);
  bank.versions.list = 2;
  bank.write();
  await bank.timers.tick(REPORT_WRITE_QUIET_MS);
  assert.deepEqual([list.heard.at(-1).version, last.heard.at(-1).version], [2, 2]);
});

bankTest("a full cache drops old reports, but never one that a view shows", async (bank, list) => {
  const year = (i) => ({ command: "report", month: `${1990 + i}-01` });
  for (let i = 0; i < BANK_CACHE_SIZE + 4; i += 1) await bank.plugin.apiBankFetch(year(i));
  assert.equal(bank.plugin.bankCache.size, BANK_CACHE_SIZE);
  const views = [];
  for (let i = 0; i < BANK_CACHE_SIZE + 4; i += 1) views.push(watch(bank, year(i)));
  await bank.timers.tick(0);
  for (const { heard } of views) assert.equal(heard.at(-1).version, 1);
  const reads = bank.count();
  bank.open();
  await bank.timers.tick(BANK_REVALIDATE_DEBOUNCE_MS);
  assert.equal(bank.count(), reads, "so a switch has nothing to read again");
  assert.deepEqual(list.heard, []);
});

bankTest("a walk landing holds the reads and their news until the next note is open", async (bank, list) => {
  const { plugin, timers } = bank;
  bank.versions.list = 2;
  bank.write();
  await timers.tick(950);
  const release = plugin.landingHoldApi().take();
  await timers.tick(1000);
  assert.equal(bank.count(), 2, "no bob process starts during the landing");
  release();
  await timers.tick(200);
  assert.equal(bank.count(), 4);
  assert.deepEqual(list.heard.map((state) => state.version), [2]);
}, { burst: true });

bankTest("news that arrives during a landing waits, but a bank action does not", async (bank, list) => {
  const { plugin, timers } = bank;
  bank.versions.list = 2;
  bank.focus();
  let finish;
  bank.gate = new Promise((resolve) => { finish = resolve; });
  await timers.tick(BANK_REVALIDATE_DEBOUNCE_MS);
  const release = plugin.landingHoldApi().take();
  bank.gate = null;
  finish();
  await flush();
  assert.equal(bank.cached(LIST).report.version, 2);
  assert.deepEqual(list.heard, []);
  plugin.apiBankInvalidate("flag");
  assert.deepEqual(list.heard.map((state) => state.version), [2], "the action shows at once");
  release();
  await timers.tick(BANK_REVALIDATE_DEBOUNCE_MS);
  assert.equal(list.heard.length, 1);
}, { burst: true });

test("every bank command returns its raw text", async () => {
  const bank = makeBank();
  try {
    delete bank.plugin.bankSpawnFetch;
    const stdout = JSON.stringify({ schema_version: 1, ok: true, teaching_empty: true, state: "teaching_empty" });
    for (const command of ["list", "report", "config", "subscriptions"]) {
      const result = await bank.plugin.bankSpawnFetch(["bank", command, "-f", "json"], {
        execFile: (_command, _args, _options, callback) => callback(null, stdout, ""),
        resolved: { path: "/fixture/bin/bob", source: "candidate" },
        vaultPath: "/fixture-vault",
      });
      assert.equal(result.ok, true, `${command}: ${result.message}`);
      assert.equal(result.raw, stdout, command);
    }
  } finally { bank.close(); }
});
