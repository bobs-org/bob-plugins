// Machine capacity in the footer: bob's rows, their stale form, the painted
// item, the refresh rules and `api.machineCapacity` v1.
process.env.TZ = "UTC";
process.env.XDG_CONFIG_HOME = "/definitely/missing/machine-capacity-test";

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { El: BaseEl, LedgerToolsPlugin, Vault, flush } = require("./gmail-tasks-harness.cjs");
const { capacityReport, machine } = require("./machine-capacity-fixture.cjs");
const h = LedgerToolsPlugin.helpers;

const NOW = Date.parse("2026-12-28T20:40:06Z");
const decode = (report) => h.machineCapacityDecode(JSON.stringify(report), "", null).report;
const rowsAt = (report, now) => h.machineCapacityRows(decode(report), now);
const THREE = capacityReport(NOW);

// Setting an element's text drops its children, as in a browser.
class El extends BaseEl {
  constructor(tag) {
    super(tag);
    let own = "";
    Object.defineProperty(this, "textContent", {
      get: () => [own, ...this.children.map((child) => child.textContent)].filter(Boolean).join(" "),
      set: (value) => { own = String(value); this.children.length = 0; },
    });
  }
  createEl(tag, { cls = "" } = {}) {
    const child = new El(tag);
    child.className = cls;
    this.children.push(child);
    return child;
  }
}

// --- Model -------------------------------------------------------------------

test("the footer names every machine in config order, and only numbers are free", () => {
  const view = h.machineCapacityView(rowsAt(THREE, NOW));
  assert.deepEqual(view.segments.map(({ name, glance, tone, hue }) => [name, glance, tone, hue]), [
    ["athena", "1", "room", "blue"], ["apollo", "0", "none", "orange"], ["mac", "2", "room", "green"],
  ]);
  assert.equal(view.suffix, "free");
  assert.equal(view.label, "Machine capacity: athena 1 free, apollo 0 free, mac 2 free");
  assert.equal(h.machineCapacityView([]).visible, false);
  const silent = h.machineCapacityView(rowsAt(THREE, NOW + 3600e3));
  assert.deepEqual(silent.segments.map(({ glance }) => glance), ["–", "–", "–"]);
  assert.equal(silent.suffix, "");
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
  assert.equal(h.machineCapacityTooltip(rowsAt(report, NOW), NOW),
    "athena · no answer · Last seen 6.25 of 8 in use, 12 minutes ago\n  Update SASE on athena");
});

test("the hover text says what the Mac menu says, with the age of the oldest number", () => {
  const report = capacityReport(NOW, [
    machine("athena", "live", NOW - 90e3), machine("apollo", "live", NOW - 6e3), machine("mac", "unavailable", null),
  ]);
  assert.equal(h.machineCapacityTooltip(rowsAt(report, NOW), NOW), [
    "athena · 1 free · 6.25 of 8 in use · 2 queued",
    "apollo · 0 free · 4.25 of 5 in use",
    "  0.75 unit free, so a default agent would queue",
    "mac · no answer",
    "Updated 1 minute ago",
  ].join("\n"));
  assert.deepEqual([0, 4999, 5000, 59999, 60e3, 3600e3, 86400e3 * 2].map(h.machineCapacityAge),
    ["just now", "just now", "5 seconds ago", "59 seconds ago", "1 minute ago", "1 hour ago", "2 days ago"]);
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

// --- Painter -------------------------------------------------------------------

test("the painter shows tone and hue, hides an empty list, and skips an equal view", () => {
  const el = new El("div");
  const parts = h.machineCapacityCreateDom(el);
  const paint = (rows) => h.machineCapacityPaint(el, parts, h.machineCapacityView(rows));
  assert.equal(paint(rowsAt(THREE, NOW)), true);
  assert.equal(parts.face.textContent, "athena 1 · apollo 0 · mac 2 free");
  const machines = parts.face.children.filter((child) => child.className === "bob-capacity-machine");
  assert.deepEqual(machines.map((node) => [node.attrs["data-tone"], node.attrs.style]), [
    ["room", "--bob-agent-machine-color: var(--color-blue)"],
    ["none", "--bob-agent-machine-color: var(--color-orange)"],
    ["room", "--bob-agent-machine-color: var(--color-green)"],
  ]);
  assert.equal(paint(rowsAt(THREE, NOW + 1000)), false, "only the age moved");
  paint([]);
  assert.equal(el.classList.contains("bob-capacity-hidden"), true);
  assert.equal(el.attrs["aria-hidden"], "true");
});

// --- Refresh rules ---------------------------------------------------------------

function footerOn(t, { hidden = false, real = false } = {}) {
  if (!real) t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: NOW });
  const plugin = new LedgerToolsPlugin(new Vault({}).app);
  const foot = { plugin, hidden, calls: [], ticks: new Map(), layout: null };
  plugin.app.workspace.onLayoutReady = (run) => { foot.layout = run; };
  plugin.addStatusBarItem = () => (foot.el = new El("div"));
  plugin.subscribeMinuteTick = (name, run) => foot.ticks.set(name, run);
  plugin.unsubscribeMinuteTick = (name) => foot.ticks.delete(name);
  plugin.minuteTickerIsHidden = () => foot.hidden;
  if (!real) plugin.machineCapacityRead = (force) => new Promise((resolve) => foot.calls.push({ force, resolve }));
  plugin.setupMachineCapacity();
  t.after(() => plugin.teardownMachineCapacity());
  foot.api = plugin.machineCapacityApi();
  foot.text = () => (foot.el.classList.contains("bob-capacity-hidden") ? ""
    : plugin.machineCapacityParts.face.textContent);
  foot.tick = () => foot.ticks.get("machine-capacity")();
  foot.answer = async (result) => { foot.calls.at(-1).resolve(result); await flush(); };
  foot.report = (report = capacityReport(Date.now())) => foot.answer({ ok: true, report: decode(report) });
  return foot;
}

test("it asks at layout, then once a minute, and never for a hidden window", async (t) => {
  const foot = footerOn(t);
  assert.equal(foot.text(), "", "hidden before the first answer");
  foot.layout();
  assert.equal(foot.calls.length, 1);
  foot.tick();
  assert.equal(foot.calls.length, 1, "one request at a time");
  await foot.report();
  assert.equal(foot.text(), "athena 1 · apollo 0 · mac 2 free");
  foot.tick();
  assert.equal(foot.calls.length, 1, "visibility, focus and the caught-up tick are one");
  t.mock.timers.tick(60e3);
  foot.hidden = true;
  foot.tick();
  assert.equal(foot.calls.length, 1);
  foot.hidden = false;
  foot.tick();
  assert.deepEqual(foot.calls.map((call) => call.force), [false, false]);
});

test("a failure keeps the last answer until stale_at, then every number goes", async (t) => {
  const foot = footerOn(t);
  const told = [];
  const off = foot.api.onChange((rows) => told.push(rows.map((row) => row.glance).join("")));
  foot.layout();
  await foot.report();
  assert.deepEqual(told, ["102"]);
  t.mock.timers.tick(60e3);
  foot.tick();
  await foot.answer({ ok: false, code: "timeout", message: "slow" });
  assert.equal(foot.text(), "athena 1 · apollo 0 · mac 2 free");
  t.mock.timers.tick(113e3);
  assert.equal(foot.text(), "athena 1 · apollo 0 · mac 2 free");
  t.mock.timers.tick(1e3);
  assert.equal(foot.text(), "athena – · apollo – · mac –", "with no answer from bob at all");
  assert.deepEqual(told, ["102", "–––"]);
  assert.equal(foot.api.rows()[0].tone, "unknown");
  off();
  foot.tick();
  await foot.report();
  assert.equal(foot.text(), "athena 1 · apollo 0 · mac 2 free");
  assert.equal(told.length, 2);
});

test("a number that ran out behind a hidden window is gone when the window shows", async (t) => {
  const foot = footerOn(t);
  foot.layout();
  await foot.report();
  foot.hidden = true;
  t.mock.timers.tick(600e3);
  assert.equal(foot.api.rows()[0].glance, "–", "readers never get the old number");
  foot.hidden = false;
  foot.plugin.machineCapacityUpdateView();
  assert.equal(foot.text(), "athena – · apollo – · mac –");
});

test("a forced request follows the one under way, once", async (t) => {
  const foot = footerOn(t);
  foot.layout();
  const ask = () => foot.plugin.machineCapacityRequest({ force: true });
  ask();
  ask();
  assert.deepEqual(foot.calls.map((call) => call.force), [false]);
  await foot.report();
  assert.deepEqual(foot.calls.map((call) => call.force), [false, true]);
  ask();
  await foot.report();
  assert.equal(foot.calls.length, 2, "a forced request answers every asker");
});

test("an old bob, a broken list and an empty list hide the item", async (t) => {
  const foot = footerOn(t);
  foot.layout();
  await foot.report();
  for (const code of ["config_invalid", "unsupported"]) {
    t.mock.timers.tick(60e3);
    foot.tick();
    await foot.answer({ ok: false, code, message: code });
    assert.equal(foot.text(), "", code);
  }
  const asked = foot.calls.length;
  t.mock.timers.tick(60e3);
  foot.tick();
  assert.equal(foot.calls.length, asked, "nothing to show: no process every minute");
  t.mock.timers.tick(540e3);
  foot.tick();
  assert.equal(foot.calls.length, asked + 1);
  await foot.report(capacityReport(NOW, []));
  assert.equal(foot.text(), "");
});

test("teardown stops the timers and ignores a late answer", async (t) => {
  const foot = footerOn(t);
  foot.layout();
  foot.plugin.teardownMachineCapacity();
  await foot.report();
  assert.equal(foot.ticks.size, 0);
  assert.deepEqual(foot.api.rows(), []);
  await foot.plugin.machineCapacityRequest({ force: true });
  assert.equal(foot.calls.length, 1);
});

test("bob is asked with the documented arguments", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bob-capacity-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const bob = path.join(dir, "bob");
  fs.writeFileSync(path.join(dir, "answer.json"), JSON.stringify(capacityReport(Date.now())));
  fs.writeFileSync(bob, `#!/bin/sh\necho "$@" >> "${dir}/calls"\ncat "${dir}/answer.json"\n`, { mode: 0o755 });
  const foot = footerOn(t, { real: true });
  foot.plugin.apiStatsBobPath = () => ({ path: bob, source: "test" });
  await foot.plugin.machineCapacityRequest();
  await foot.plugin.machineCapacityRequest({ force: true });
  assert.equal(fs.readFileSync(path.join(dir, "calls"), "utf8"), "agents capacity -f json\nagents capacity -f json -r\n");
  assert.equal(foot.text(), "athena 1 · apollo 0 · mac 2 free");
});

test("the machine capacity Obsidian e2e has an offline scenario contract", () => {
  const script = path.join(__dirname, "obsidian-machine-capacity-e2e.cjs");
  const result = spawnSync(process.execPath, [script, "--self-test"], { encoding: "utf8", timeout: 20_000 });
  assert.equal(result.status, 0, (result.stdout || "") + (result.stderr || ""));
  assert.match(result.stdout, /offline self-test complete/);
});
