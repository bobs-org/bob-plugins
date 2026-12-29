// Machine capacity: bob's rows, their stale form, and `api.machineCapacity` v1,
// which asks bob only while somebody listens.
process.env.TZ = "UTC";
process.env.XDG_CONFIG_HOME = "/definitely/missing/machine-capacity-test";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { LedgerToolsPlugin, Platform, Vault, flush } = require("./gmail-tasks-harness.cjs");
const { capacityReport, machine } = require("./machine-capacity-fixture.cjs");
const h = LedgerToolsPlugin.helpers;

const NOW = Date.parse("2026-12-28T20:40:06Z");
const MINUTE = 60e3;
const decode = (report) => h.machineCapacityDecode(JSON.stringify(report), "", null).report;
const rowsAt = (report, now) => h.machineCapacityRows(decode(report), now);
const glances = (rows) => rows.map((row) => row.glance).join("");
const THREE = capacityReport(NOW);

// --- Model -------------------------------------------------------------------

test("the rows keep config order, bob's words and the machine's hue", () => {
  assert.deepEqual(rowsAt(THREE, NOW).map(({ name, hue, tone, headline }) => [name, hue, tone, headline]), [
    ["athena", "blue", "room", "1 free"], ["apollo", "orange", "none", "0 free"], ["mac", "green", "room", "2 free"],
  ]);
});

test("a row wears its stale form from stale_at on, without its numbers or its note", () => {
  const [, before] = rowsAt(THREE, NOW + 173e3);
  assert.deepEqual([before.glance, before.free, before.note], ["0", 0.75, "0.75 unit free, so a default agent would queue"]);
  const [, after] = rowsAt(THREE, NOW + 174e3);
  assert.deepEqual(
    [after.status, after.tone, after.glance, after.fill, after.headline, after.free, after.room, after.used, after.note],
    ["stale", "unknown", "–", null, "no answer", null, null, null, null],
  );
  assert.equal(rowsAt(THREE, NOW - 60e3)[0].tone, "unknown", "the clock moved back past the reading");
});

test("a row that bob calls stale keeps the note that says what to do, and never expires", () => {
  const report = capacityReport(NOW, [machine("athena", "stale", NOW - 720e3, { note: "Update SASE on athena" })]);
  assert.equal(rowsAt(report, NOW)[0].note, "Update SASE on athena");
  assert.equal(h.machineCapacityNextExpiry(decode(report), NOW), null);
});

test("a missing or unknown field never reads as room", () => {
  const odd = { ok: true, schema_version: 1, extra: 1, machines: [
    { name: "a", tone: "sparkling", glance: "9", headline: "9 free", new_field: true },
    { name: "b", tone: "room", headline: "3 free" },
    { tone: "room", glance: "1", headline: "1 free" },
    null,
    { name: "c", status: "live", tone: "room", glance: "1", headline: "1 free", fill: 7 },
  ] };
  const rows = rowsAt(odd, NOW);
  assert.deepEqual(rows.map(({ name, tone, glance }) => [name, tone, glance]),
    [["a", "unknown", "–"], ["b", "unknown", "–"], ["c", "room", "1"]]);
  assert.equal(rows[2].fill, 1);
});

test("failures are told apart", () => {
  const code = (stdout, stderr = "") => h.machineCapacityDecode(stdout, stderr, 2).code;
  assert.equal(code("", "error: unrecognized subcommand 'capacity'"), "unsupported");
  assert.equal(code(JSON.stringify({ ok: true, schema_version: 2, machines: [] })), "unsupported");
  assert.equal(code(JSON.stringify({ ok: false, error: { code: "config_invalid", message: "bad" } })), "config_invalid");
  assert.equal(code("Killed"), "bad-json");
});

// --- Asking only while somebody listens ----------------------------------------

// The reader over the plugin's real minute ticker, with a window to hide and a
// bob that answers when told to.
function readerOn(t) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout", "setInterval"], now: NOW });
  const plugin = new LedgerToolsPlugin(new Vault({}).app);
  const doc = {
    visibilityState: "visible", handlers: [],
    addEventListener(_name, run) { this.handlers.push(run); }, removeEventListener() {},
  };
  plugin.minuteTickerDocOverride = doc;
  plugin.minuteTickerTimers = {
    setInterval: (...args) => setInterval(...args), clearInterval: (handle) => clearInterval(handle),
  };
  plugin.setupMinuteTicker();
  const calls = [];
  plugin.machineCapacityRead = () => new Promise((resolve) => calls.push(resolve));
  const api = plugin.machineCapacityApi();
  t.after(() => { plugin.teardownMachineCapacity(); plugin.teardownMinuteTicker(); });
  const answer = async (result) => { calls.at(-1)(result); await flush(); };
  return {
    plugin, api, calls, answer,
    pass: (ms) => t.mock.timers.tick(ms),
    // Listen as the Task Card does, and write down every telling.
    listen: (told = []) => ({ told, off: api.onChange((rows) => told.push(glances(rows))) }),
    report: (report = capacityReport(Date.now())) => answer({ ok: true, report: decode(report) }),
    fail: (code = "timeout") => answer({ ok: false, code, message: code }),
    show: (visible) => {
      doc.visibilityState = visible ? "visible" : "hidden";
      for (const run of doc.handlers) run();
    },
    idle: () => !plugin.minuteTickerSubs.has("machine-capacity")
      && plugin.machineCapacityReader.cancelFirst === null && plugin.machineCapacityReader.expiryTimer === null,
  };
}

test("with no listener bob is never asked", (t) => {
  const { api, calls, pass, idle } = readerOn(t);
  for (let minute = 0; minute < 5; minute += 1) pass(MINUTE);
  assert.deepEqual(api.rows(), []);
  assert.equal(api.onChange(null)(), undefined, "not a listener");
  pass(MINUTE);
  assert.equal(calls.length, 0);
  assert.ok(idle());
});

test("the first listener asks once, a second adds nothing, and the last one out stops it all", async (t) => {
  const { api, calls, pass, listen, report, idle } = readerOn(t);
  const card = listen();
  assert.equal(calls.length, 0, "the caller paints first");
  pass(0);
  assert.equal(calls.length, 1);
  const broken = api.onChange(() => { throw new Error("broken listener"); });
  const other = listen();
  pass(0);
  assert.equal(calls.length, 1);
  await report();
  assert.deepEqual([card.told, other.told], [["102"], ["102"]], "a broken listener blocks nobody");
  pass(MINUTE);
  assert.equal(calls.length, 2, "one request a minute for all of them");
  pass(MINUTE);
  assert.equal(calls.length, 2, "and one at a time");
  await report();
  assert.deepEqual(card.told, ["102"], "the same numbers are no change");
  broken();
  card.off();
  card.off();
  pass(MINUTE);
  assert.equal(calls.length, 3, "one listener is left");
  await report(capacityReport(Date.now(), [machine("mac", "live", Date.now())]));
  assert.deepEqual([card.told, other.told], [["102"], ["102", "2"]]);
  other.off();
  assert.ok(idle());
  pass(10 * MINUTE);
  assert.equal(calls.length, 3);
  assert.deepEqual(other.told, ["102", "2"]);
});

test("the first request waits for the frame that shows the caller", (t) => {
  const frames = new Map();
  globalThis.requestAnimationFrame = (run) => { frames.set(frames.size + 1, run); return frames.size; };
  globalThis.cancelAnimationFrame = (id) => frames.delete(id);
  const { calls, pass, listen } = readerOn(t);
  t.after(() => { delete globalThis.requestAnimationFrame; delete globalThis.cancelAnimationFrame; });
  const first = listen();
  pass(50);
  assert.equal(calls.length, 0, "no frame yet");
  first.off();
  assert.equal(frames.size, 0, "leaving gives the frame back");
  listen();
  frames.get(1)();
  assert.equal(calls.length, 0, "a frame's callbacks run before it is painted");
  pass(0);
  assert.equal(calls.length, 1);
});

test("a listener that leaves before the first request asks nothing", (t) => {
  const { calls, pass, listen, idle } = readerOn(t);
  listen().off();
  pass(MINUTE);
  assert.equal(calls.length, 0);
  assert.ok(idle());
});

test("an answer that comes after the last listener left is kept, without a timer", async (t) => {
  const { api, calls, pass, listen, report, idle } = readerOn(t);
  const first = listen();
  pass(0);
  first.off();
  await report();
  assert.equal(glances(api.rows()), "102");
  assert.deepEqual(first.told, []);
  assert.ok(idle());
  pass(1000);
  const second = listen();
  pass(0);
  assert.equal(calls.length, 1, "reopening within two seconds is one request");
  pass(173e3 - 1);
  assert.deepEqual(second.told, []);
  pass(1);
  assert.deepEqual(second.told, ["–––"], "but the kept numbers still run out");
});

test("a hidden window asks nothing, then drops old numbers and asks at once when it shows", async (t) => {
  const { calls, pass, listen, report, show } = readerOn(t);
  const { told } = listen();
  pass(0);
  await report();
  show(false);
  for (let minute = 0; minute < 10; minute += 1) pass(MINUTE);
  assert.equal(calls.length, 1);
  assert.deepEqual(told, ["102"]);
  show(true);
  assert.deepEqual(told, ["102", "–––"], "before bob has answered");
  assert.equal(calls.length, 2);
  await report();
  assert.deepEqual(told, ["102", "–––", "102"]);
});

test("a failure keeps the numbers until stale_at, then tells the listener once", async (t) => {
  const { api, calls, pass, listen, report, fail } = readerOn(t);
  const { told } = listen();
  pass(0);
  await report();
  for (const wait of [MINUTE, MINUTE]) {
    pass(wait);
    await fail();
  }
  pass(54e3 - 1);
  assert.equal(glances(api.rows()), "102");
  assert.deepEqual(told, ["102"]);
  pass(1);
  assert.deepEqual(told, ["102", "–––"], "with no answer from bob at all");
  assert.equal(api.rows()[0].tone, "unknown");
  pass(MINUTE);
  await fail();
  assert.deepEqual(told, ["102", "–––"]);
  assert.equal(calls.length, 4);
});

test("numbers that ran out unheard and come back the same are told again", async (t) => {
  const { api, pass, listen, report } = readerOn(t);
  const first = listen();
  pass(0);
  await report();
  first.off();
  pass(10 * MINUTE);
  assert.equal(glances(api.rows()), "–––", "readers never get the old number");
  const second = listen();
  pass(0);
  assert.deepEqual(second.told, [], "nothing changed since it began to listen");
  await report();
  assert.deepEqual(second.told, ["102"]);
});

test("an old bob, a broken list and an empty list leave no rows, and the next minute asks again", async (t) => {
  const { api, calls, pass, listen, report, fail } = readerOn(t);
  const { told } = listen();
  pass(0);
  for (const none of [() => fail("config_invalid"), () => fail("unsupported"), () => report(capacityReport(NOW, []))]) {
    await report();
    assert.equal(glances(api.rows()), "102");
    pass(MINUTE);
    await none();
    assert.deepEqual(api.rows(), []);
    pass(MINUTE);
  }
  assert.equal(calls.length, 7);
  assert.deepEqual(told, ["102", "", "102", "", "102", ""]);
});

test("teardown stops it, ignores a late answer, and its old API stays silent", async (t) => {
  const { plugin, api, calls, pass, listen, report } = readerOn(t);
  const { told, off } = listen();
  pass(0);
  plugin.teardownMachineCapacity();
  await report();
  api.onChange(() => told.push("late"));
  off();
  pass(MINUTE);
  assert.deepEqual([api.rows(), told, calls.length], [[], [], 1]);
  assert.equal(plugin.minuteTickerSubs.has("machine-capacity"), false);
});

test("mobile never asks", (t) => {
  const { api, calls, pass } = readerOn(t);
  Platform.isDesktopApp = false;
  t.after(() => { Platform.isDesktopApp = true; });
  api.onChange(() => {})();
  api.onChange(() => {});
  pass(MINUTE);
  assert.equal(calls.length, 0);
});

test("bob is asked with the documented arguments", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bob-capacity-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const bob = path.join(dir, "bob");
  fs.writeFileSync(path.join(dir, "answer.json"), JSON.stringify(capacityReport(Date.now())));
  fs.writeFileSync(bob, `#!/bin/sh\necho "$@" >> "${dir}/calls"\ncat "${dir}/answer.json"\n`, { mode: 0o755 });
  const plugin = new LedgerToolsPlugin(new Vault({}).app);
  plugin.apiStatsBobPath = () => ({ path: bob, source: "test" });
  const api = plugin.machineCapacityApi();
  t.after(() => plugin.teardownMachineCapacity());
  const rows = await new Promise((resolve) => api.onChange(resolve));
  assert.equal(glances(rows), "102");
  assert.equal(fs.readFileSync(path.join(dir, "calls"), "utf8"), "agents capacity -f json\n");
});
