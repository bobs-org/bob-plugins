// Bank card models and fake-DOM views. Every fixture is synthetic; monetary
// totals are decoded from the checked-in bob bank JSON captures.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { LedgerToolsPlugin, TestNotice, makeFreshnessApp, withMissingConfig } = require("./ledger-tools-harness.cjs");

const helpers = LedgerToolsPlugin.helpers;
const fixtureDir = path.join(__dirname, "../plugins/bob-ledger-tools/scripts/fixtures/bank");
const listDoc = JSON.parse(fs.readFileSync(path.join(fixtureDir, "list-waiting.json"), "utf8"));
const reportDoc = JSON.parse(fs.readFileSync(path.join(fixtureDir, "report-month.json"), "utf8"));
const listDecoded = helpers.bankDecodeList(JSON.stringify(listDoc), "");
const reportDecoded = helpers.bankDecodeReport(JSON.stringify(reportDoc), "");
const monthSource = fs.readFileSync(path.join(fixtureDir, "month-2026-11.md"), "utf8");

function flush() {
  return new Promise((resolve) => setImmediate(resolve));
}

async function drain() {
  for (let i = 0; i < 16; i += 1) await Promise.resolve();
  await flush();
}

class FakeNode {
  constructor(tag, doc) {
    this.tagName = String(tag).toUpperCase();
    this.ownerDocument = doc;
    this.parentNode = null;
    this.children = [];
    this.attrs = new Map();
    this.listeners = new Map();
    this.style = {};
    this._text = "";
    this.disabled = false;
    this.checked = false;
  }

  set textContent(value) {
    this._text = String(value);
    for (const child of this.children) child.parentNode = null;
    this.children = [];
  }

  get textContent() {
    return [this._text, ...this.children.map((child) => child.textContent)].filter(Boolean).join("");
  }

  setAttribute(name, value) { this.attrs.set(name, String(value)); }
  getAttribute(name) { return this.attrs.has(name) ? this.attrs.get(name) : null; }
  removeAttribute(name) { this.attrs.delete(name); }
  appendChild(child) {
    if (child.parentNode && Array.isArray(child.parentNode.children)) {
      const old = child.parentNode.children.indexOf(child);
      if (old >= 0) child.parentNode.children.splice(old, 1);
    }
    child.parentNode = this;
    this.children.push(child);
    return child;
  }
  prepend(child) {
    child.parentNode = this;
    this.children.unshift(child);
    return child;
  }
  insertBefore(child, before) {
    if (child.parentNode && Array.isArray(child.parentNode.children)) {
      const old = child.parentNode.children.indexOf(child);
      if (old >= 0) child.parentNode.children.splice(old, 1);
    }
    child.parentNode = this;
    const index = before ? this.children.indexOf(before) : -1;
    if (index < 0) this.children.push(child);
    else this.children.splice(index, 0, child);
    return child;
  }
  removeChild(child) {
    const index = this.children.indexOf(child);
    if (index >= 0) this.children.splice(index, 1);
    child.parentNode = null;
    return child;
  }
  replaceChildren(...children) {
    for (const child of this.children) child.parentNode = null;
    this.children = [];
    this._text = "";
    for (const child of children) this.appendChild(child);
  }
  empty() { this.replaceChildren(); }
  createDiv(options = {}) {
    const node = new FakeNode("div", this.ownerDocument);
    if (options.cls) node.setAttribute("class", options.cls);
    if (options.text !== undefined) node.textContent = options.text;
    return this.appendChild(node);
  }
  createEl(tag, options = {}) {
    const node = new FakeNode(tag, this.ownerDocument);
    if (options.cls) node.setAttribute("class", options.cls);
    if (options.text !== undefined) node.textContent = options.text;
    return this.appendChild(node);
  }
  addEventListener(event, callback) {
    const handlers = this.listeners.get(event) || [];
    handlers.push(callback);
    this.listeners.set(event, handlers);
  }
  fire(event, payload = {}) {
    const results = [];
    const fired = { preventDefault() {}, target: this, ...payload };
    for (const handler of this.listeners.get(event) || []) results.push(handler(fired));
    return results;
  }
  matches(selector) {
    const cls = (this.getAttribute("class") || "").split(/\s+/);
    return Array.from(selector.matchAll(/\.([\w-]+)/g)).every((match) => cls.includes(match[1])) &&
      Array.from(selector.matchAll(/\[([\w-]+)(?:="([^"]*)")?\]/g)).every((match) => {
        const value = this.getAttribute(match[1]);
        return value !== null && (match[2] === undefined || match[2] === value);
      });
  }
  querySelectorAll(selector) {
    const found = [];
    const visit = (node) => {
      for (const child of node.children) {
        if (child.matches(selector)) found.push(child);
        visit(child);
      }
    };
    visit(this);
    return found;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  remove() { if (this.parentNode) this.parentNode.removeChild(this); }
}

function fakeDom() {
  const doc = { createElement: (tag) => new FakeNode(tag, doc) };
  return { doc, el: new FakeNode("div", doc) };
}

function textOf(node) { return node ? node.textContent : ""; }
function nodes(node, selector) { return node.querySelectorAll(selector); }
function unloadChild(child) {
  if (!child) return;
  if (typeof child.onunload === "function") child.onunload();
  else if (typeof child.unload === "function") child.unload();
}

function eventSource() {
  const handlers = new Map();
  return {
    on(event, callback) {
      const list = handlers.get(event) || [];
      list.push(callback);
      handlers.set(event, list);
      return { event, callback };
    },
    emit(event, ...args) { for (const callback of handlers.get(event) || []) callback(...args); },
  };
}

function makeHarness(options = {}) {
  const allPaths = options.paths || ["bank.md", "bank/2026-11.md"];
  const files = new Map();
  for (const name of allPaths) {
    files.set(name, {
      path: name,
      source: name === "bank/2026-11.md" ? monthSource : "",
      frontmatter: name === "bank/2026-11.md" ? { month: "2026-11", color: "blue" } : { color: "magenta" },
    });
  }
  const vaultEvents = eventSource();
  const metadataEvents = eventSource();
  const workspaceEvents = eventSource();
  const opened = [];
  const app = makeFreshnessApp({ tasks: [] });
  app.vault = {
    adapter: { basePath: "/synthetic-bank-vault" },
    getMarkdownFiles: () => Array.from(files.values()),
    getAbstractFileByPath: (name) => files.get(name) || null,
    cachedRead: (file) => Promise.resolve(file && files.get(file.path) ? files.get(file.path).source : null),
    on: vaultEvents.on.bind(vaultEvents),
  };
  app.metadataCache = {
    on: metadataEvents.on.bind(metadataEvents),
    getFileCache: (file) => file && files.get(file.path) ? { frontmatter: files.get(file.path).frontmatter } : null,
    getCache: (name) => files.has(name) ? { frontmatter: files.get(name).frontmatter } : null,
  };
  app.workspace = {
    on: workspaceEvents.on.bind(workspaceEvents),
    openLinkText: async (...args) => { opened.push(args); return true; },
    getActiveFile: () => null,
  };
  const plugin = new LedgerToolsPlugin(app, {});
  plugin.bankTimers = {
    setTimeout: (callback) => setTimeout(callback, 0),
    clearTimeout: clearTimeout,
    setInterval: () => 1,
    clearInterval: () => {},
  };
  plugin.registerEvent = () => {};
  plugin.registerInterval = (handle) => clearInterval(handle);
  plugin.setupBankData();
  const dailyReport = {
    ...reportDecoded.report,
    period: { kind: "day", key: "2026-11-12", start: "2026-11-12", end: "2026-11-12", label: "Thu Nov 12", so_far: true, note: null },
    days: reportDecoded.report.days.filter((day) => day.date === "2026-11-12"),
  };
  plugin.bankSpawnFetch = async (args) => {
    if (args[1] === "list") return { ok: true, report: options.listReport || listDecoded.report };
    if (args.includes("-D")) return { ok: true, report: dailyReport };
    const month = args[args.indexOf("-m") + 1] || "2026-11";
    if (month === "2026-11") return { ok: true, report: reportDecoded.report };
    const report = {
      ...reportDecoded.report,
      period: { ...reportDecoded.report.period, key: month, label: month },
    };
    return { ok: true, report };
  };
  plugin.bankOpenMonthPathAtLine = async (pathName, line) => {
    opened.push([pathName, line]);
    return true;
  };
  return { plugin, app, files, opened, vaultEvents, metadataEvents, workspaceEvents };
}

test("bank card fence and filename frontmatter validation are explicit", () => {
  assert.deepEqual(helpers.bankCardParseFence("view: month"), { ok: true, view: "month" });
  assert.deepEqual(helpers.bankCardParseFence("view: queue"), { ok: true, view: "queue" });
  assert.deepEqual(helpers.bankCardParseFence("view: subscriptions"), { ok: true, view: "subscriptions" });
  assert.deepEqual(helpers.bankCardParseFence("view: inbox"), { ok: true, view: "inbox", quiet: true });
  assert.equal(helpers.bankCardParseFence("view: month\nlayout: wide").ok, false);
  assert.equal(helpers.bankCardParseFence("").errors.length, 1);
  assert.deepEqual(helpers.bankCardValidateMonthFrontmatter("bank/2026-11.md", "2026-11"), { ok: true, month: "2026-11" });
  assert.equal(helpers.bankCardValidateMonthFrontmatter("bank/2026-11.md", "2026-10").code, "month-mismatch");
  assert.equal(helpers.bankCardValidateMonthFrontmatter("notes/2026-11.md", "2026-11").code, "month-path");
});

test("unknown bob-bank views render nothing", async () => {
  await withMissingConfig(async () => {
    const { plugin } = makeHarness();
    plugin.setupBankCards();
    const { el } = fakeDom();
    plugin.renderBankCard(el, { sourcePath: "subscriptions.md", addChild: () => {} }, "view: inbox");
    await drain();
    assert.equal(el.children.length, 0);
    assert.equal(textOf(el), "");
    plugin.teardownBankCards();
    plugin.teardownBankData();
  });
});

test("month card model keeps Bob totals, ordered category shares, account caveats, and waiting row", () => {
  assert.equal(reportDecoded.ok, true);
  const model = helpers.bankCardMonthModel(reportDecoded.report, "2026-11", {
    headingDates: new Set(["2026-11-12", "2026-11-13"]),
  });
  assert.equal(model.kind, "month");
  assert.equal(model.title, "November 2026");
  assert.equal(model.soFar, true);
  assert.equal(model.totals.out_cents, 136256);
  assert.equal(model.totals.unclassified_out_cents, 30);
  assert.equal(model.totals.cash_out_cents, 6350);
  assert.deepEqual(model.breakdown.map((entry) => entry.key), ["groceries", "cash", "unclassified"]);
  assert.equal(model.accounts[0].status, "unverified");
  assert.equal(model.firstWaiting.date, "2026-11-12");
  assert.equal(model.firstFlagged, null);
  assert.equal(model.days.length, 30);
  assert.equal(model.days.find((day) => day.date === "2026-11-01").hasHeading, false);
  assert.equal(model.days.find((day) => day.date === "2026-11-12").hasHeading, true);
});

test("heat strip is Monday-first, includes the whole month, and ties share a quantile", () => {
  const zeros = helpers.bankCardMonthHeatModel("2026-11", [], { today: "2026-11-12" });
  assert.equal(zeros.leading, 6, "November 2026 starts on Sunday, after six Monday-first pads");
  assert.equal(zeros.cells.length, 30);
  assert.ok(zeros.cells.every((day) => day.bucket === 0));
  assert.equal(zeros.cells[11].today, true);
  const tied = helpers.bankCardMonthHeatModel("2026-11", [
    { date: "2026-11-01", out_cents: 500, waiting: 0 },
    { date: "2026-11-02", out_cents: 500, waiting: 1 },
    { date: "2026-11-03", out_cents: 1000, waiting: 0 },
  ]);
  assert.equal(tied.cells[0].bucket, tied.cells[1].bucket);
  assert.ok(tied.cells[0].bucket < tied.cells[2].bucket);
  assert.equal(tied.cells[1].waiting, 1);
});

test("queue model sorts oldest-first, snapshots displayed IDs, and bounds existing month footer to six", () => {
  const report = structuredClone(listDecoded.report);
  report.days[0].rows[0].id = "typed001";
  report.days[1].rows[0].id = "import002";
  report.days[1].rows.push({ ...report.days[1].rows[0], id: null, line: report.days[1].rows[0].line + 1 });
  const paths = Array.from({ length: 8 }, (_, index) => {
    const number = 11 - index;
    const month = `2026-${String(number).padStart(2, "0")}`;
    return { path: `bank/${month}.md`, month };
  });
  const reports = new Map(paths.map(({ month }) => [month, {
    report: { ...reportDecoded.report, period: { ...reportDecoded.report.period, key: month, label: month } },
    stale: false,
    error: null,
  }]));
  const model = helpers.bankCardQueueModel(report, { monthPaths: paths, monthReports: reports });
  assert.equal(model.kind, "queue");
  assert.equal(model.rows[0].date, "2026-10-31");
  assert.deepEqual(model.days[0].ids, ["typed001"]);
  assert.equal(model.days[1].idLess, 1);
  assert.equal(model.recentMonths.length, 6);
  assert.equal(model.recentMonths[0].month, "2026-11");
  assert.equal(model.recentMonths[0].outCents, 136256);
});

function badgeReport(overrides = {}) {
  return {
    command: "report",
    period: { kind: "day", key: "2026-11-12", start: "2026-11-12", end: "2026-11-12", label: "Thu Nov 12, 2026", so_far: false },
    totals: {
      in_cents: 0, out_cents: 0, net_cents: 0, refund_cents: 0,
      transfer_out_cents: 0, transfer_in_cents: 0, cash_out_cents: 0,
      cash_traced_cents: 0, unclassified_out_cents: 0, unclassified_in_cents: 0,
    },
    breakdown: [],
    days: [],
    waiting: { period: 0, all: 0, oldest: null },
    coverage: null,
    navigation: null,
    ...overrides,
  };
}

function badgeContext(overrides = {}) {
  return { kind: "day", day: "2026-11-12", today: "2026-11-12", stale: false, ...overrides };
}

test("bank badge model hides empty periods and selects copy and tone from counted cents", () => {
  assert.deepEqual(helpers.bankBadgeModel(badgeReport(), badgeContext()), { state: "hidden", reason: "empty" });
  const inOnly = helpers.bankBadgeModel(badgeReport({ totals: { ...badgeReport().totals, in_cents: 1, net_cents: 1 } }), badgeContext());
  assert.equal(inOnly.state, "badge");
  assert.equal(inOnly.tone, "surplus");
  assert.equal(inOnly.text, "BANK · in +$0.01");
  const outOnly = helpers.bankBadgeModel(badgeReport({ totals: { ...badgeReport().totals, out_cents: 1, net_cents: -1 } }), badgeContext());
  assert.equal(outOnly.text, "BANK · out $0.01");
  assert.equal(outOnly.tone, "neutral");
  const equal = helpers.bankBadgeModel(badgeReport({ totals: { ...badgeReport().totals, in_cents: 500, out_cents: 500 } }), badgeContext());
  assert.equal(equal.tone, "neutral");
  const surplus = helpers.bankBadgeModel(badgeReport({ totals: { ...badgeReport().totals, in_cents: 501, out_cents: 500 } }), badgeContext());
  assert.equal(surplus.tone, "surplus");
  const waiting = helpers.bankBadgeModel(badgeReport({ waiting: { period: 1, all: 8, oldest: "2026-11-12" } }), badgeContext());
  assert.equal(waiting.text, "BANK · 1 waiting");
  assert.match(waiting.tooltip, /1 row waiting/);
  assert.match(waiting.tooltip, /8 across all months/);
  const transferOnly = badgeReport({ totals: { ...badgeReport().totals, transfer_out_cents: 5000, transfer_in_cents: 5000 } });
  assert.equal(helpers.bankBadgeModel(transferOnly, badgeContext()).reason, "empty");
  const cashOnly = badgeReport({ totals: { ...badgeReport().totals, cash_out_cents: 5000, cash_traced_cents: 5000 } });
  assert.equal(helpers.bankBadgeModel(cashOnly, badgeContext()).reason, "empty");
});

test("bank badge rejects mismatches, hides teaching-empty and future reports, and keeps stale state", () => {
  assert.equal(helpers.bankBadgeModel({ teaching_empty: true }, badgeContext()).reason, "teaching-empty");
  assert.equal(helpers.bankBadgeModel({ command: "report" }, badgeContext()).state, "unavailable");
  const mismatched = badgeReport({ period: { ...badgeReport().period, start: "2026-11-11" } });
  assert.equal(helpers.bankBadgeModel(mismatched, badgeContext()).reason, "period-mismatch");
  const future = helpers.bankBadgeModel(
    badgeReport({ period: { kind: "week", key: "2026-W47", start: "2026-11-16", end: "2026-11-22", label: "2026-W47", so_far: false } }),
    badgeContext({ kind: "week", day: undefined, periodId: "2026-W47", today: "2026-11-14" }),
  );
  assert.equal(future.reason, "future");
  const stale = helpers.bankBadgeModel(badgeReport({ totals: { ...badgeReport().totals, in_cents: 100 } }), badgeContext({ stale: true }));
  assert.equal(stale.stale, true);
  assert.match(stale.tooltip, /last good values shown/);
});

test("bank badge enforces period identity at the boundary", () => {
  const money = { ...badgeReport().totals, in_cents: 100, net_cents: 100 };
  const weekRight = badgeReport({
    period: { kind: "week", key: "2026-W46", start: "2026-11-09", end: "2026-11-15", label: "2026-W46", so_far: true },
    totals: money,
  });
  assert.equal(helpers.bankBadgeModel(weekRight, badgeContext({ kind: "week", day: undefined, periodId: "2026-W46" })).state, "badge");
  const weekWrongKind = badgeReport({
    period: { kind: "week", key: "2026-W45", start: "2026-11-02", end: "2026-11-08", label: "2026-W45", so_far: false },
    totals: money,
  });
  assert.equal(helpers.bankBadgeModel(weekWrongKind, badgeContext({ kind: "week", day: undefined, periodId: "2026-W46" })).reason, "period-mismatch");
  const weekRightKeyWrongBounds = badgeReport({
    period: { kind: "week", key: "2026-W46", start: "2026-11-09", end: "2026-11-16", label: "2026-W46", so_far: true },
    totals: money,
  });
  assert.equal(helpers.bankBadgeModel(weekRightKeyWrongBounds, badgeContext({ kind: "week", day: undefined, periodId: "2026-W46" })).reason, "period-mismatch");
  const dayWrongDate = badgeReport({ totals: money });
  assert.equal(helpers.bankBadgeModel(dayWrongDate, badgeContext({ kind: "week", day: undefined, periodId: "2026-W46" })).reason, "period-mismatch");
  const validDay = badgeReport({ totals: money });
  assert.equal(helpers.bankBadgeModel(validDay, badgeContext()).state, "badge");
  const validWeek53 = badgeReport({
    period: { kind: "week", key: "2026-W53", start: "2026-12-28", end: "2027-01-03", label: "2026-W53", so_far: false },
    totals: money,
  });
  assert.equal(helpers.bankBadgeModel(validWeek53, badgeContext({ kind: "week", day: undefined, periodId: "2026-W53", today: "2026-12-30" })).state, "badge");
  const invalidWeek53 = badgeReport({
    period: { kind: "week", key: "2026-W53", start: "2026-12-28", end: "2027-01-03", label: "2026-W53", so_far: false },
    totals: money,
  });
  assert.equal(helpers.bankBadgeModel(invalidWeek53, badgeContext({ kind: "week", day: undefined, periodId: "2025-W53" })).reason, "period-mismatch");
  const validQ4 = badgeReport({
    period: { kind: "quarter", key: "2026-Q4", start: "2026-09-28", end: "2027-01-03", label: "2026-Q4", so_far: true },
    totals: money,
  });
  assert.equal(helpers.bankBadgeModel(validQ4, badgeContext({ kind: "quarter", day: undefined, periodId: "2026-Q4" })).state, "badge");
  const validYear = badgeReport({
    period: { kind: "iso_year", key: "2026", start: "2025-12-29", end: "2027-01-03", label: "2026", so_far: true },
    totals: money,
  });
  assert.equal(helpers.bankBadgeModel(validYear, badgeContext({ kind: "year", day: undefined, periodId: "2026" })).state, "badge");
  const validAll = badgeReport({
    period: { kind: "all_time", key: "all_time", start: "2026-11-11", end: "2026-11-14", label: "All time", so_far: true },
    totals: money,
  });
  assert.equal(helpers.bankBadgeModel(validAll, badgeContext({ kind: "all", day: undefined, periodId: "all" })).state, "badge");
  const oldDay = badgeReport({
    totals: money,
    days: [{ date: "2026-11-12", path: "bank/2026-11.md", line: 4 }],
    coverage: undefined,
    navigation: undefined,
  });
  delete oldDay.coverage;
  delete oldDay.navigation;
  assert.equal(helpers.bankBadgeModel(oldDay, badgeContext()).state, "badge");
  const oldWeek = badgeReport({
    period: { kind: "week", key: "2026-W46", start: "2026-11-09", end: "2026-11-15", label: "2026-W46", so_far: true },
    totals: money,
  });
  delete oldWeek.coverage;
  delete oldWeek.navigation;
  assert.equal(helpers.bankBadgeModel(oldWeek, badgeContext({ kind: "week", day: undefined, periodId: "2026-W46" })).state, "badge");
});

test("bank badge quarter amounts round half up but preserve nonzero cents below one dollar", () => {
  assert.equal(helpers.bankBadgeAmount(142, "quarter"), "$1");
  assert.equal(helpers.bankBadgeAmount(42, "quarter"), "$0.42");
  assert.equal(helpers.bankBadgeAmount(141850, "quarter"), "$1,419");
  const quarter = badgeReport({
    period: { kind: "quarter", key: "2026-Q4", start: "2026-09-28", end: "2027-01-03", label: "2026-Q4 · Sep 28, 2026 – Jan 3, 2027", so_far: true },
    totals: { ...badgeReport().totals, in_cents: 141850 },
  });
  assert.equal(helpers.bankBadgeModel(quarter, badgeContext({ kind: "quarter", day: undefined, periodId: "2026-Q4" })).parts[0].amount, "+$1,419");
  assert.match(helpers.bankBadgeModel(quarter, badgeContext({ kind: "quarter", day: undefined, periodId: "2026-Q4" })).tooltip, /In \+\$1,418\.50/);
});

test("bank badge coverage copy handles partial starts, short imports, both bounds, and all time", () => {
  const report = badgeReport({
    period: { ...badgeReport().period, start: "2026-11-01", end: "2026-11-30" },
    coverage: { tracked_since: "2026-11-11", imported_through: "2026-11-30", start: "2026-11-11", through: "2026-11-30", complete: false },
  });
  assert.equal(helpers.bankBadgeCoverageText(report, "day", "2026-11-14"), "since Nov 11");
  report.period.end = "2026-11-12";
  report.coverage.through = "2026-11-10";
  assert.equal(helpers.bankBadgeCoverageText(report, "day", "2026-11-14"), "since Nov 11 · to Nov 10");
  report.period.start = "2026-11-10";
  report.coverage.start = "2026-11-11";
  assert.equal(helpers.bankBadgeCoverageText(report, "day", "2026-11-14"), "since Nov 11 · to Nov 10");
  report.period.start = "2026-10-01";
  report.period.end = "2026-11-30";
  assert.equal(helpers.bankBadgeCoverageText(report, "all", "2026-11-14"), "since Oct 1, 2026");
});

test("bank badge chooses waiting, strip-first, one-month, hub, and old-bob targets", () => {
  const first = { path: "bank/2026-11.md", line: 4, date: "2026-11-12" };
  const waiting = { path: "bank/2026-11.md", line: 6, date: "2026-11-12" };
  const day = badgeReport({
    totals: { ...badgeReport().totals, in_cents: 1, net_cents: 1 },
    navigation: { waiting, first, months: ["bank/2026-11.md"] },
  });
  assert.deepEqual(helpers.bankBadgeModel(day, badgeContext()).target, { ...waiting, type: "waiting" });
  day.navigation.waiting = null;
  assert.deepEqual(helpers.bankBadgeModel(day, badgeContext()).target, { ...first, type: "day" });
  const week = badgeReport({
    period: { kind: "week", key: "2026-W46", start: "2026-11-09", end: "2026-11-15", label: "2026-W46", so_far: true },
    totals: { ...badgeReport().totals, in_cents: 1, net_cents: 1 },
    navigation: { waiting: null, first, months: ["bank/2026-11.md", "bank/2026-12.md"] },
  });
  assert.equal(helpers.bankBadgeModel(week, badgeContext({ kind: "week", periodId: "2026-W46" })).target.path, first.path);
  const quarter = badgeReport({
    period: { kind: "quarter", key: "2026-Q4", start: "2026-09-28", end: "2027-01-03", label: "Q4", so_far: true },
    totals: { ...badgeReport().totals, in_cents: 1, net_cents: 1 },
    navigation: { waiting: null, first, months: ["bank/2026-11.md"] },
  });
  assert.equal(helpers.bankBadgeModel(quarter, badgeContext({ kind: "quarter", periodId: "2026-Q4" })).target.path, first.path);
  quarter.navigation.months.push("bank/2026-12.md");
  assert.equal(helpers.bankBadgeModel(quarter, badgeContext({ kind: "quarter", periodId: "2026-Q4" })).target.path, "bank.md");
  const year = badgeReport({
    period: { kind: "iso_year", key: "2026", start: "2025-12-29", end: "2027-01-03", label: "2026", so_far: true },
    totals: { ...badgeReport().totals, out_cents: 1, net_cents: -1 },
    navigation: { waiting: null, first, months: ["bank/2026-11.md"] },
  });
  assert.equal(helpers.bankBadgeModel(year, badgeContext({ kind: "year", periodId: "2026" })).target.path, first.path);
  const allTime = badgeReport({
    period: { kind: "all_time", key: "all_time", start: "2026-10-01", end: "2026-11-12", label: "All time", so_far: true },
    totals: { ...badgeReport().totals, out_cents: 1, net_cents: -1 },
    navigation: { waiting: null, first, months: ["bank/2026-11.md", "bank/2026-12.md"] },
  });
  assert.equal(helpers.bankBadgeModel(allTime, badgeContext({ kind: "all", periodId: "all" })).target.path, "bank.md");
  assert.deepEqual(helpers.bankBadgeModel(badgeReport({ totals: { ...badgeReport().totals, in_cents: 1, net_cents: 1 }, days: [{ date: "2026-11-12", path: "bank/2026-11.md", line: 4 }] }), badgeContext()).target, { path: "bank/2026-11.md", line: 4, date: "2026-11-12", type: "day" });
  const oldWeek = badgeReport({ period: { kind: "week", key: "2026-W46", start: "2026-11-09", end: "2026-11-15", label: "2026-W46", so_far: true }, totals: { ...badgeReport().totals, in_cents: 1, net_cents: 1 } });
  assert.equal(helpers.bankBadgeModel(oldWeek, badgeContext({ kind: "week", periodId: "2026-W46" })).target.path, "bank.md");
});

test("today-only all-month waiting is tooltip-only", () => {
  const report = badgeReport({ waiting: { period: 2, all: 9, oldest: "2026-11-11" } });
  const today = helpers.bankBadgeModel(report, badgeContext());
  const history = helpers.bankBadgeModel(report, badgeContext({ today: "2026-11-13" }));
  assert.match(today.tooltip, /9 across all months/);
  assert.doesNotMatch(history.tooltip, /across all months/);
  assert.equal(today.text, history.text);
});

test("bank badge painter uses one accessible span, joins present parts, and leaves hidden hosts empty", () => {
  const hiddenDom = fakeDom();
  helpers.bankBadgePaint(hiddenDom.el, { state: "hidden", reason: "empty" });
  assert.equal(hiddenDom.el.children.length, 0);
  helpers.bankBadgePaint(hiddenDom.el, null);
  assert.equal(textOf(hiddenDom.el), "");

  const dom = fakeDom();
  const report = badgeReport({
    totals: { ...badgeReport().totals, in_cents: 250000, out_cents: 0, net_cents: 250000 },
    coverage: { tracked_since: "2026-11-11", imported_through: "2026-11-12", start: "2026-11-11", through: "2026-11-12", complete: false },
  });
  const model = helpers.bankBadgeModel(report, badgeContext());
  let activation = null;
  const node = helpers.bankBadgePaint(dom.el, model, { activate: (target, newLeaf) => { activation = [target, newLeaf]; } });
  assert.equal(node.tagName, "SPAN");
  assert.equal(node.getAttribute("role"), "link");
  assert.equal(node.getAttribute("tabindex"), "0");
  assert.notEqual(node.tagName, "BUTTON");
  assert.ok(node.querySelectorAll(".bob-bank-badge-part").every((part) => part.tagName !== "BUTTON"));
  assert.equal(node.querySelectorAll(".bob-bank-badge-separator").length, model.parts.length);
  assert.equal(node.getAttribute("data-tone"), "surplus");
  assert.equal(node.getAttribute("data-kind"), "day");
  assert.equal(textOf(node), model.text);
  assert.match(textOf(node), /^BANK · in \+\$2,500\.00/);
  for (const part of node.querySelectorAll(".bob-bank-badge-part")) {
    assert.doesNotMatch(part.textContent, /  /);
    assert.match(part.textContent, /^\S+ \S+/);
  }
  const separators = node.querySelectorAll(".bob-bank-badge-separator");
  assert.ok(separators.length > 0);
  for (const separator of separators) {
    assert.equal(separator.textContent, " · ");
    assert.equal(separator.getAttribute("aria-hidden"), "true");
  }
  const css = fs.readFileSync(path.join(__dirname, "../plugins/bob-ledger-tools/styles.css"), "utf8");
  assert.match(css, /\.bob-bank-badge-part\s*\{[^}]*white-space:\s*nowrap/);
  assert.match(css, /\.bob-bank-badge\s*\{[^}]*gap:\s*0[^0-9]/);
  assert.doesNotMatch(textOf(node), / {2,}/);
  let prevented = false;
  node.fire("mousedown", { preventDefault: () => { prevented = true; } });
  assert.equal(prevented, true);
  node.fire("click", { ctrlKey: true });
  assert.deepEqual(activation, [model.target, true]);

  helpers.bankBadgePaint(dom.el, { state: "unavailable", hint: "Bad JSON" });
  const unavailable = dom.el.querySelector("[role=\"status\"]");
  assert.ok(unavailable);
  assert.equal(unavailable.textContent, "Bank unavailable");
  helpers.bankBadgePaint(dom.el, { state: "loading" });
  assert.equal(dom.el.children.length, 0);
  assert.doesNotMatch(textOf(dom.el), /loading/i);
});

test("month card renders report data and disables days without real headings", async () => {
  await withMissingConfig(async () => {
    const { plugin, app, opened } = makeHarness();
    plugin.setupBankCards();
    assert.equal(typeof plugin.codeBlocks["bob-bank"], "function");
    const { el } = fakeDom();
    const children = [];
    plugin.renderBankCard(el, { sourcePath: "bank/2026-11.md", addChild: (child) => children.push(child) }, "view: month");
    await drain();
    const card = el.querySelector(".bob-bank-card-month");
    assert.ok(card);
    assert.match(textOf(card), /November 2026/);
    assert.match(textOf(card), /Unclassified:/);
    assert.match(textOf(card), /destination unknown/);
    assert.match(textOf(card), /so far/);
    assert.equal(card.getAttribute("data-root-hue"), "blue");
    const heat = nodes(card, ".bob-bank-heat-day");
    assert.equal(heat.length, 30);
    assert.equal(heat.find((button) => button.getAttribute("data-date") === "2026-11-01").disabled, true);
    const realDay = heat.find((button) => button.getAttribute("data-date") === "2026-11-12");
    assert.equal(realDay.disabled, false);
    await Promise.all(realDay.fire("click"));
    await drain();
    assert.equal(opened.at(-1)[0], "bank/2026-11.md");
    assert.equal(opened.at(-1)[1], helpers.bankLocateDayHeading(monthSource, "2026-11", "2026-11-12").line);
    const flagged = card.querySelector(".bob-bank-flagged");
    assert.ok(flagged);
    assert.equal(flagged.tagName, "BUTTON");
    assert.equal(flagged.disabled, true);
    assert.match(textOf(flagged), /flagged/);
    assert.equal(children.length, 1);
    unloadChild(children[0]);
    plugin.teardownBankCards();
    plugin.teardownBankData();
  });
});

test("month flagged button jumps to navigation.flagged and stays disabled at zero", async () => {
  await withMissingConfig(async () => {
    const report = structuredClone(reportDecoded.report);
    report.flagged = 1;
    report.navigation = {
      ...(report.navigation || {}),
      flagged: { path: "bank/2026-11.md", line: 12, date: "2026-11-12" },
    };
    const { plugin, opened } = makeHarness();
    plugin.bankSpawnFetch = async (args) => {
      if (args[1] === "list") return { ok: true, report: listDecoded.report };
      return { ok: true, report };
    };
    plugin.setupBankCards();
    const { el } = fakeDom();
    const children = [];
    plugin.renderBankCard(el, { sourcePath: "bank/2026-11.md", addChild: (child) => children.push(child) }, "view: month");
    await drain();
    const flagged = el.querySelector(".bob-bank-flagged");
    assert.ok(flagged);
    assert.equal(flagged.tagName, "BUTTON");
    assert.equal(flagged.disabled, false);
    assert.match(textOf(flagged), /1 flagged/);
    await Promise.all(flagged.fire("click"));
    await drain();
    assert.deepEqual(opened.at(-1), ["bank/2026-11.md", 12]);
    unloadChild(children[0]);
    plugin.teardownBankCards();
    plugin.teardownBankData();
  });

  await withMissingConfig(async () => {
    const report = structuredClone(reportDecoded.report);
    report.flagged = 0;
    report.navigation = {
      ...(report.navigation || {}),
      flagged: { path: "bank/2026-11.md", line: 12, date: "2026-11-12" },
    };
    const { plugin } = makeHarness();
    plugin.bankSpawnFetch = async () => ({ ok: true, report });
    plugin.setupBankCards();
    const { el } = fakeDom();
    const children = [];
    plugin.renderBankCard(el, { sourcePath: "bank/2026-11.md", addChild: (child) => children.push(child) }, "view: month");
    await drain();
    const flagged = el.querySelector(".bob-bank-flagged");
    assert.ok(flagged);
    assert.equal(flagged.disabled, true);
    unloadChild(children[0]);
    plugin.teardownBankCards();
    plugin.teardownBankData();
  });
});

test("queue card paints live flag chips beside waiting rows from flag_tasks[]", async () => {
  await withMissingConfig(async () => {
    const listReport = structuredClone(listDecoded.report);
    listReport.days[0].rows[0].flag_tasks = [{
      target: "kelly",
      path: "kelly.md",
      id: "flag-a8c31f20",
      status: "open",
      title: "Verify charge",
    }];
    const { plugin } = makeHarness({ listReport });
    plugin.setupBankCards();
    const { el } = fakeDom();
    const children = [];
    plugin.renderBankCard(el, { sourcePath: "bank.md", addChild: (child) => children.push(child) }, "view: queue");
    await drain();
    const chip = el.querySelector(".bob-bank-mark-flag-chip");
    assert.ok(chip);
    assert.equal(chip.tagName, "BUTTON");
    assert.match(textOf(chip), /⚑ Verify charge/);
    assert.match(chip.getAttribute("class") || "", /is-amber/);
    unloadChild(children[0]);
    plugin.teardownBankCards();
    plugin.teardownBankData();
  });
});

test("queue card keeps account caveats visible, lists bounded report months, and sends its drawn ID snapshot", async () => {
  await withMissingConfig(async () => {
    const { plugin } = makeHarness();
    plugin.setupBankCards();
    const { el } = fakeDom();
    const children = [];
    plugin.renderBankCard(el, { sourcePath: "bank.md", addChild: (child) => children.push(child) }, "view: queue");
    await drain();
    const card = el.querySelector(".bob-bank-card-queue");
    assert.ok(card);
    assert.match(textOf(card), /unverified/);
    const importLine = card.querySelector(".bob-bank-import-command");
    assert.ok(importLine);
    assert.match(textOf(importLine), /Weekly import/);
    const chip = card.querySelector(".bob-bank-import-chip");
    assert.ok(chip);
    assert.equal(chip.tagName, "BUTTON");
    assert.equal(textOf(chip), "bob bank import -D ~/Downloads/*.qfx");
    assert.equal(chip.getAttribute("aria-label"), "Preview the weekly import in command mode");
    assert.match(textOf(card), /2026-11 · Out/);
    assert.equal(nodes(card, ".bob-bank-queue-row").length, 2);
    const day = helpers.bankCardQueueModel(listDecoded.report).days[0];
    const captured = [];
    plugin.bankApi = () => ({ ackIds: async (ids, options) => { captured.push([ids, options]); return { ok: true }; } });
    await plugin.bankCardAckSnapshot({ date: day.date, ids: ["^bank-AbC", "abc", "abc"], idLess: 1 });
    assert.deepEqual(captured, [[ ["^bank-AbC"], { label: day.date, idLess: 1 } ]]);
    assert.match(textOf(card), /typed row needs its individual checkbox|typed rows need their individual checkbox/);
    unloadChild(children[0]);
    plugin.teardownBankCards();
    plugin.teardownBankData();
  });
});

test("queue card weekly-import chip previews the exact argv in Command Mode", async () => {
  await withMissingConfig(async () => {
    TestNotice.messages.length = 0;
    const { plugin } = makeHarness();
    plugin.setupBankCards();
    const previews = [];
    plugin.app.plugins.plugins["bob-command-mode"] = {
      api: {
        commandMode: {
          preview: async function (argv) {
            previews.push([this, argv]);
            return { ok: true, runId: "run-1", stage: "preview" };
          },
        },
      },
    };
    const { el } = fakeDom();
    const children = [];
    plugin.renderBankCard(el, { sourcePath: "bank.md", addChild: (child) => children.push(child) }, "view: queue");
    await drain();
    const chip = el.querySelector(".bob-bank-import-chip");
    assert.ok(chip);
    await Promise.all(chip.fire("click"));
    await drain();
    assert.equal(previews.length, 1);
    assert.deepEqual(previews[0][1], ["bank", "import", "-D", "~/Downloads/*.qfx"]);
    assert.equal(previews[0][0], plugin.app.plugins.plugins["bob-command-mode"].api.commandMode);
    assert.deepEqual(TestNotice.messages, []);
    unloadChild(children[0]);
    plugin.teardownBankCards();
    plugin.teardownBankData();
  });
});

test("queue card weekly-import chip falls back to a notice without Command Mode", async () => {
  await withMissingConfig(async () => {
    TestNotice.messages.length = 0;
    const { plugin } = makeHarness();
    plugin.setupBankCards();
    assert.equal(plugin.app.plugins.plugins["bob-command-mode"], undefined);
    const { el } = fakeDom();
    const children = [];
    plugin.renderBankCard(el, { sourcePath: "bank.md", addChild: (child) => children.push(child) }, "view: queue");
    await drain();
    const chip = el.querySelector(".bob-bank-import-chip");
    assert.ok(chip);
    await Promise.all(chip.fire("click"));
    await drain();
    assert.deepEqual(TestNotice.messages, ["Run: bob bank import -D ~/Downloads/*.qfx"]);
    unloadChild(children[0]);
    plugin.teardownBankCards();
    plugin.teardownBankData();
  });
});

test("queue card weekly-import chip stays quiet when preview settles refused", async () => {
  await withMissingConfig(async () => {
    TestNotice.messages.length = 0;
    const { plugin } = makeHarness();
    plugin.setupBankCards();
    plugin.app.plugins.plugins["bob-command-mode"] = {
      api: {
        commandMode: {
          preview: async () => ({ ok: false, reason: "no files match ~/Downloads/*.qfx" }),
        },
      },
    };
    const { el } = fakeDom();
    const children = [];
    plugin.renderBankCard(el, { sourcePath: "bank.md", addChild: (child) => children.push(child) }, "view: queue");
    await drain();
    const chip = el.querySelector(".bob-bank-import-chip");
    assert.ok(chip);
    await Promise.all(chip.fire("click"));
    await drain();
    assert.deepEqual(TestNotice.messages, []);
    unloadChild(children[0]);
    plugin.teardownBankCards();
    plugin.teardownBankData();
  });
});

test("queue card paints a subscription chip after the category", async () => {
  await withMissingConfig(async () => {
    const { plugin } = makeHarness();
    plugin.setupBankCards();
    const { el } = fakeDom();
    plugin.bankCardRenderQueueRow(el, { unloaded: false }, {
      path: "bank/2026-11.md",
      line: 9,
      date: "2026-11-12",
      payee: "Tunely",
      cents: -999,
      category: "streaming",
      id: "abcdef12",
      links: ["[[subscriptions/tunely|🔁]]"],
      subscription: {
        stem: "tunely",
        path: "subscriptions/tunely.md",
        title: "Tunely",
        status: "active",
        status_label: "💚 Active",
        cadence: "monthly",
        pricing: "flat",
        amount_cents: 999,
        source: "link",
        needle: "TUNELY",
        drift_cents: null,
        price_change: null,
        state: "ok",
      },
    });
    const chip = el.querySelector(".bob-bank-mark-sub");
    assert.ok(chip);
    assert.equal(chip.textContent.includes("🔁"), true);
    assert.equal((chip.getAttribute("class") || "").includes("bob-bank-mark-chip"), true);
    plugin.teardownBankCards();
    plugin.teardownBankData();
  });
});

test("missing day headings and changed row snapshots cannot navigate to fallback line one", async () => {
  await withMissingConfig(async () => {
    const { plugin, opened } = makeHarness();
    assert.equal(await plugin.bankCardNavigateDay("bank/2026-11.md", "2026-11-01"), false);
    assert.deepEqual(opened, []);
    const row = { path: "bank/2026-11.md", date: "2026-11-12", line: 9, cents: -6120, id: "unknown" };
    assert.equal(await plugin.bankCardNavigateRow(row), false);
    assert.deepEqual(opened, []);
    plugin.teardownBankData();
  });
});

test("daily badge mounts after the day strip and click opens its read-only target", async () => {
  await withMissingConfig(async () => {
    const { plugin, app, opened } = makeHarness();
    plugin.bankBadgeConfigEnabled = () => true;
    plugin.bankBadgeLocalToday = () => "2026-11-12";
    plugin.bankLocalDay = "2026-11-12";
    plugin.setupBankBadge();
    const { el } = fakeDom();
    const strip = el.createDiv({ cls: "bob-day-strip-plan-host" });
    const plan = el.createDiv({ cls: "bob-plan" });
    const view = { el, sourcePath: "2026/20261112.md", dayStripHost: strip };
    plugin.planBlockViews = new Set([view]);
    let fetchCalls = 0;
    const spawn = plugin.bankSpawnFetch;
    plugin.bankSpawnFetch = async (args) => { fetchCalls += 1; return spawn(args); };
    plugin.bankSyncPlanHost(view);
    await drain();
    const callsBefore = fetchCalls;
    const filesBefore = Array.from(plugin.app.vault.getMarkdownFiles()).map((file) => [file.path, file.source]);
    assert.equal(el.children[0], strip);
    assert.ok(el.children.some((node) => node.getAttribute("class") === "bob-bank-badge-host"), el.children.map((node) => node.getAttribute("class")).join(", "));
    assert.equal(el.children.indexOf(el.querySelector(".bob-bank-badge-host")), 1);
    const badge = el.querySelector(".bob-bank-badge");
    assert.ok(badge);
    assert.match(badge.textContent, /in \+\$2,015\.00 · out \$1,362\.56/);
    await Promise.all(badge.fire("click"));
    await drain();
    assert.deepEqual(opened.at(-1), ["bank/2026-11.md", 12]);
    assert.equal(fetchCalls, callsBefore, "opening a badge target does not run another bob command");
    assert.deepEqual(Array.from(plugin.app.vault.getMarkdownFiles()).map((file) => [file.path, file.source]), filesBefore);
    plugin.bankReleasePlanHost(view);
    assert.equal(el.querySelector(".bob-bank-badge-host"), null);
    plugin.teardownBankBadge();
    plugin.teardownBankData();
  });
});

test("daily badge is hidden without bank.md and follows the cached persistent default-on preference", async () => {
  await withMissingConfig(async () => {
    const { plugin, files } = makeHarness({ paths: ["bank/2026-11.md"] });
    plugin.bankBadgeConfigEnabled = () => plugin.preference !== false;
    plugin.bankBadgeLocalToday = () => "2026-11-12";
    plugin.setupBankBadge();
    const { el } = fakeDom();
    const view = { el, sourcePath: "2026/20261112.md" };
    plugin.planBlockViews = new Set([view]);
    plugin.bankSyncPlanHost(view);
    assert.equal(el.querySelector(".bob-bank-badge-host"), null);
    assert.equal(plugin.bankBadgeHubExists(), false);
    files.set("bank.md", { path: "bank.md", source: "", frontmatter: {} });
    assert.equal(plugin.bankBadgeHubExists(), true);
    plugin.dayStripCanSpawn = () => false;
    plugin.bankRefreshBadgeHosts();
    assert.equal(el.querySelector(".bob-bank-badge-host"), null);
    plugin.dayStripCanSpawn = () => true;
    plugin.bankRefreshBadgeHosts();
    assert.ok(el.querySelector(".bob-bank-badge-host"));
    assert.equal(plugin.bankBadgeEnabled(), true);
    plugin.preference = false;
    assert.equal(plugin.bankBadgeCheckConfig(), true);
    assert.equal(el.querySelector(".bob-bank-badge-host"), null);
    plugin.teardownBankBadge();
    plugin.teardownBankData();
  });
});

test("stats.bank_badge overrides the stats.bank_chip legacy alias, which defaults on", () => {
  const original = process.env.XDG_CONFIG_HOME;
  const configHome = fs.mkdtempSync(path.join(os.tmpdir(), "bob-bank-badge-config-"));
  const configDir = path.join(configHome, "bob");
  const configPath = path.join(configDir, "config.yml");
  fs.mkdirSync(configDir, { recursive: true });
  const { plugin } = makeHarness();
  try {
    process.env.XDG_CONFIG_HOME = configHome;
    fs.writeFileSync(configPath, JSON.stringify({ stats: { bank_badge: false, bank_chip: true } }));
    assert.equal(plugin.bankBadgeConfigEnabled(), false);
    fs.writeFileSync(configPath, JSON.stringify({ stats: { bank_chip: false } }));
    assert.equal(plugin.bankBadgeConfigEnabled(), false);
    fs.writeFileSync(configPath, JSON.stringify({ stats: {} }));
    assert.equal(plugin.bankBadgeConfigEnabled(), true);
  } finally {
    if (original === undefined) delete process.env.XDG_CONFIG_HOME;
    else process.env.XDG_CONFIG_HOME = original;
    fs.rmSync(configHome, { recursive: true, force: true });
  }
});

test("badge modifier navigation opens a new leaf without saving a bank note", async () => {
  const { plugin, app } = makeHarness();
  delete plugin.bankOpenMonthPathAtLine;
  let leafMode = null;
  let saved = 0;
  let cursor = null;
  const leaf = {
    view: null,
    async openFile(file) {
      this.view = {
        file,
        editor: {
          getValue: () => "bank data",
          setCursor: (position) => { cursor = position; },
          focus: () => {},
        },
      };
    },
  };
  app.workspace.getLeaf = (mode) => { leafMode = mode; return leaf; };
  app.workspace.getLeavesOfType = () => [{ view: { file: { path: "bank.md" }, save: async () => { saved += 1; } } }];
  assert.equal(await plugin.bankOpenMonthPathAtLine("bank.md", 5, 0, { newLeaf: true, skipPendingSave: true }), true);
  assert.equal(leafMode, "tab");
  assert.equal(saved, 0);
  assert.deepEqual(cursor, { line: 4, ch: 0 });
  plugin.teardownBankData();
});

test("a flag task opens like a link; other bank jumps keep their column and scroll", async () => {
  const { plugin, app } = makeHarness({ paths: ["cash.md", "bank/2026-11.md"] });
  delete plugin.bankOpenMonthPathAtLine;
  const calls = [];
  const leaf = {
    view: null,
    async openFile(file) {
      this.view = {
        file,
        setEphemeralState: (state) => calls.push(["state", state]),
        editor: {
          getValue: () => "text",
          setCursor: (position) => calls.push(["cursor", position]),
          focus: () => calls.push(["focus"]),
        },
      };
    },
  };
  app.workspace.getLeaf = () => leaf;
  app.workspace.getLeavesOfType = () => [];
  assert.equal(await plugin.bankFlagOpenTaskLocation({ path: "cash.md", line: 7 }), true);
  assert.deepEqual(calls.splice(0), [["cursor", { line: 6, ch: 0 }], ["state", { line: 6 }], ["focus"]]);
  assert.equal(await plugin.bankOpenMonthPathAtLine("bank/2026-11.md", 5, 3), true);
  assert.deepEqual(calls, [["cursor", { line: 4, ch: 3 }], ["focus"]]);
  plugin.teardownBankData();
});

// Waits until the service has read every shown command again after a write.
// Its timer is a real one, so no fixed number of turns is sure to outlast it:
// wait for 20 turns in a row with no timer and no read.
async function settleWrite(plugin) {
  const giveUpAt = Date.now() + 5000;
  for (let quiet = 0; quiet < 20 && Date.now() < giveUpAt;) {
    await drain();
    quiet = plugin.bankRevalidateTimer === null && plugin.bankFlights.size === 0 ? quiet + 1 : 0;
  }
  assert.equal(plugin.bankRevalidateTimer, null);
  assert.equal(plugin.bankFlights.size, 0);
}

test("a recheck repaints no card or badge until something they show changes", async () => {
  await withMissingConfig(async () => {
    const { plugin, files, vaultEvents } = makeHarness();
    plugin.setupBankCards();
    const month = fakeDom().el;
    const queue = fakeDom().el;
    const badge = { host: fakeDom().el, day: "2026-11-12", result: null, state: null, unloaded: false };
    plugin.renderBankCard(month, { sourcePath: "bank/2026-11.md" }, "view: month");
    plugin.renderBankCard(queue, { sourcePath: "bank.md" }, "view: queue");
    let badgePaints = 0;
    plugin.apiBankSubscribe({ command: "report", date: "2026-11-12" }, (state) => {
      badge.state = state;
      [badge.result] = Object.values(state.results);
      badgePaints += 1;
      plugin.bankBadgePaintRecord(badge);
    });
    await drain();
    const cards = () => [month.querySelector(".bob-bank-card-month"), queue.querySelector(".bob-bank-card-queue")];
    const painted = cards();
    assert.ok(painted[0] && painted[1]);
    const badgePaintsBefore = badgePaints;
    const stale = () => badge.host.querySelector(".bob-bank-badge").getAttribute("data-stale");
    assert.equal(stale(), "false");

    let reads = 0;
    const answer = plugin.bankSpawnFetch;
    plugin.bankSpawnFetch = (args) => { reads += 1; return answer(args); };
    vaultEvents.emit("modify", files.get("bank/2026-11.md"));
    assert.equal(plugin.bankMountState([...plugin.bankMounts][0]).stale, true);
    await settleWrite(plugin);
    assert.ok(reads > 0);
    assert.ok(cards().every((card, index) => card === painted[index]), "the same nodes stay on screen");
    assert.equal(badgePaints, badgePaintsBefore);

    plugin.apiBankInvalidate("ack");
    await drain();
    assert.ok(cards().every((card, index) => card && card !== painted[index]), "a bank action paints at once");
    await settleWrite(plugin);
    for (const card of cards()) assert.equal(card.querySelector(".bob-bank-card-status"), null, "and dims nothing");
    assert.equal(stale(), "false");

    plugin.bankSpawnFetch = async () => ({ ok: false, code: "timeout", message: "timed out" });
    vaultEvents.emit("modify", files.get("bank/2026-11.md"));
    await settleWrite(plugin);
    for (const card of cards()) {
      assert.match(textOf(card.querySelector(".bob-bank-card-status")), /^Refresh failed · last good values shown$/);
      assert.ok(card.querySelector(".bob-bank-retry"));
    }
    assert.match(textOf(cards()[1]), /· out of date/);
    assert.equal(stale(), "true");
    assert.match(badge.host.querySelector(".bob-bank-badge").getAttribute("title"), /Refresh failed; last good values shown/);

    plugin.bankSpawnFetch = answer;
    vaultEvents.emit("modify", files.get("bank/2026-11.md"));
    await settleWrite(plugin);
    for (const card of cards()) assert.equal(card.querySelector(".bob-bank-card-status"), null);
    assert.equal(stale(), "false");
    plugin.teardownBankCards();
    plugin.teardownBankData();
  });
});

test("cards follow day headings, month notes, and the hub color even when the report stays the same", async () => {
  await withMissingConfig(async () => {
    const { plugin, files, vaultEvents, metadataEvents } = makeHarness();
    plugin.setupBankCards();
    const month = fakeDom().el;
    const queue = fakeDom().el;
    plugin.renderBankCard(month, { sourcePath: "bank/2026-11.md" }, "view: month");
    plugin.renderBankCard(queue, { sourcePath: "bank.md" }, "view: queue");
    await drain();
    const day = () => nodes(month, ".bob-bank-heat-day").find((button) => button.getAttribute("data-date") === "2026-11-01");
    assert.equal(day().disabled, true);
    const note = files.get("bank/2026-11.md");
    note.source = `${monthSource}\n## Sun Nov 1\n`;
    vaultEvents.emit("modify", note);
    await settleWrite(plugin);
    assert.equal(day().disabled, false, "the new heading can be opened");

    assert.match(textOf(month), /No later month/);
    const added = { path: "bank/2026-12.md", source: "", frontmatter: { month: "2026-12" } };
    files.set(added.path, added);
    vaultEvents.emit("create", added);
    await settleWrite(plugin);
    assert.match(textOf(month), /2026-12 →/);
    assert.match(textOf(queue.querySelector(".bob-bank-recent-months")), /2026-12/);

    const hue = () => queue.querySelector(".bob-bank-card-queue").getAttribute("data-root-hue");
    assert.equal(hue(), "magenta");
    files.get("bank.md").frontmatter.color = "blue";
    metadataEvents.emit("changed", files.get("bank.md"));
    await settleWrite(plugin);
    assert.equal(hue(), "blue");

    for (const path of ["bank/2026-11.md", "bank/2026-12.md"]) {
      const gone = files.get(path);
      files.delete(path);
      vaultEvents.emit("delete", gone);
    }
    await settleWrite(plugin);
    assert.match(textOf(queue), /No bank month notes yet/);
    plugin.teardownBankCards();
    plugin.teardownBankData();
  });
});

test("disabled render children unsubscribe and unload blocks later repaint", async () => {
  await withMissingConfig(async () => {
    const { plugin } = makeHarness();
    plugin.setupBankCards();
    const { el } = fakeDom();
    const children = [];
    plugin.renderBankCard(el, { sourcePath: "bank.md", addChild: (child) => children.push(child) }, "view: queue");
    const view = Array.from(plugin.bankCardViews).at(-1);
    const before = plugin.bankMounts.size;
    assert.ok(before > 0);
    const initialText = textOf(el);
    unloadChild(children[0]);
    assert.equal(view.unloaded, true);
    assert.equal(plugin.bankCardViews.has(view), false);
    plugin.bankCardPaint(view);
    await drain();
    assert.equal(textOf(el), initialText);
    plugin.teardownBankCards();
    plugin.teardownBankData();
  });
});

test("bank UI keeps narrow-pane stacking and badge CSS has the approved tones and focus", () => {
  const css = fs.readFileSync(path.join(__dirname, "../plugins/bob-ledger-tools/styles.css"), "utf8");
  assert.match(css, /@media \(max-width: 600px\)[\s\S]*\.bob-bank-summary \{ grid-template-columns: 1fr;/);
  assert.match(css, /\.bob-bank-card button:focus-visible/);
  assert.match(css, /--bob-bank-in-ink: color-mix\(in srgb, var\(--color-green\) 60%, var\(--text-normal\)\)/);
  assert.match(css, /\.bob-bank-badge:focus-visible/);
  const badgeCss = css.slice(css.indexOf(".bob-bank-badge-host {"), css.indexOf(".bob-bank-category-modal"));
  assert.doesNotMatch(badgeCss, /magenta/i);
  assert.doesNotMatch(css, /bob-bank-daily-chip/);
});

test("bank card actions use the public API, while badges navigate without ensure writes", () => {
  const srcDir = path.join(__dirname, "../plugins/bob-ledger-tools/src");
  const cards = fs.readFileSync(path.join(srcDir, "241m-plugin-bank-cards.js"), "utf8");
  const badge = fs.readFileSync(path.join(srcDir, "241na-plugin-bank-badge.js"), "utf8");
  assert.equal((cards.match(/this\.bankApi\(\)/g) || []).length, 3);
  assert.doesNotMatch(cards, /this\.apiBank\s*\(/);
  assert.doesNotMatch(badge, /ensureOpenDay|bob\.bank\s+ensure/);
  assert.match(badge, /bankOpenMonthPathAtLine\(path, line, 0, \{ newLeaf, skipPendingSave: true \}\)/);
});

test("queue row shows a quiet note caption after the payee only when a note exists", async () => {
  await withMissingConfig(async () => {
    const { plugin } = makeHarness();
    plugin.setupBankCards();
    const base = { path: "bank/2026-11.md", line: 9, date: "2026-11-12", payee: "Amazon Reta", cents: -2321, category: "kids", id: "abcdef12" };
    const withNote = fakeDom();
    plugin.bankCardRenderQueueRow(withNote.el, { unloaded: false }, { ...base, note: "LEGO  set\nfor Sam" });
    const note = withNote.el.querySelector(".bob-bank-queue-note");
    assert.ok(note);
    assert.equal(textOf(note), "— LEGO set for Sam");
    assert.equal(note.getAttribute("title"), "LEGO set for Sam");
    const label = withNote.el.querySelector(".bob-bank-queue-row-label");
    const classes = label.children.map((node) => node.getAttribute("class"));
    assert.ok(classes.indexOf("bob-bank-queue-payee") < classes.indexOf("bob-bank-queue-note"));
    assert.ok(classes.indexOf("bob-bank-queue-note") < classes.indexOf("bob-bank-queue-category"));
    const without = fakeDom();
    plugin.bankCardRenderQueueRow(without.el, { unloaded: false }, { ...base, note: null });
    assert.equal(without.el.querySelector(".bob-bank-queue-note"), null);
    plugin.teardownBankCards();
    plugin.teardownBankData();
  });
});
