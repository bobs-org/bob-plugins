const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { LedgerToolsPlugin } = require("./ledger-tools-harness.cjs");
const dayFixtures = require("../plugins/bob-ledger-tools/scripts/fixtures/stats/day-strip-fixtures.cjs");
const { realNumbers, tallyFixture, percentGauge, withDayNumbers, withCapacity, withLast, FOUR, SIX } = require("../plugins/bob-ledger-tools/scripts/fixtures/stats/numbers-band-fixtures.cjs");

const helpers = LedgerToolsPlugin.helpers;
const fixtureDir = path.join(__dirname, "../plugins/bob-ledger-tools/scripts/fixtures/stats");
const closedWeek = JSON.parse(fs.readFileSync(path.join(fixtureDir, "period-strip-closed-week.json"), "utf8"));
const futureWeek = JSON.parse(fs.readFileSync(path.join(fixtureDir, "period-strip-future-week.json"), "utf8"));
const real = realNumbers();
const TODAY = "2026-12-31";

class FakeNode {
  constructor(tagName, ownerDocument) {
    this.tagName = String(tagName).toUpperCase();
    this.children = [];
    this.attrs = new Map();
    this.listeners = new Map();
    this.style = {};
    this.text = "";
    Object.defineProperty(this, "ownerDocument", { value: ownerDocument, enumerable: false });
  }
  get textContent() { return this.text + this.children.map((child) => child.textContent).join(""); }
  set textContent(value) { this.text = String(value); this.children = []; }
  get firstChild() { return this.children[0] || null; }
  setAttribute(name, value) { this.attrs.set(name, String(value)); }
  getAttribute(name) { return this.attrs.has(name) ? this.attrs.get(name) : null; }
  removeAttribute(name) { this.attrs.delete(name); }
  hasAttribute(name) { return this.attrs.has(name); }
  appendChild(child) { this.children.push(child); return child; }
  removeChild(child) { this.children = this.children.filter((other) => other !== child); return child; }
  replaceChildren() { this.children = []; }
  addEventListener(type, handler) { this.listeners.set(type, [...(this.listeners.get(type) || []), handler]); }
  dispatch(type, init = {}) {
    for (const handler of this.listeners.get(type) || []) handler({ type, preventDefault() {}, ...init });
  }
}

function fakeHost() {
  const doc = {
    createElement: (tag) => new FakeNode(tag, doc),
    createElementNS: (ns, tag) => new FakeNode(tag, doc),
  };
  return new FakeNode("div", doc);
}

function byClass(root, name) {
  const found = (root.getAttribute("class") || "").split(/\s+/).includes(name) ? [root] : [];
  return root.children.reduce((all, child) => all.concat(byClass(child, name)), found);
}

function dayModel(report, day, localToday = TODAY, extra = {}) {
  return helpers.dayStripModel(report, day, { localToday, fetchedAt: 0, ...extra });
}

function paintDay(model, handlers = {}) {
  const host = fakeHost();
  helpers.paintDayStrip(host, model, handlers);
  return host;
}

function periodModel(id, extra = {}) {
  const source = real.periods[id];
  const report = { ...structuredClone(closedWeek), ...structuredClone(source) };
  report.period = { ...closedWeek.period, ...source.period };
  return helpers.periodStripModel(report, id, { localToday: TODAY, ...extra });
}

function paintPeriod(model, handlers = {}) {
  const host = fakeHost();
  helpers.paintPeriodStrip(host, model, handlers);
  return host;
}

function item(model, id) {
  return model.numbers.items.find((entry) => entry.id === id);
}

const noteText = (entry) => entry.notes.map((note) => note.text);

test("a finished day shows its numbers, seven bars ending that day, and bob's typical", () => {
  const model = dayModel(real.stats, "2026-12-30");
  assert.equal(model.numbers.variant, "band");
  assert.deepEqual(model.numbers.items.map((entry) => entry.label), ["Commits", "Plans", "Beads opened", "Beads closed"]);
  const plans = item(model, "plans");
  assert.equal(plans.display, "9");
  assert.equal(plans.ref.mark, "below");
  assert.deepEqual(plans.bars.map((bar) => bar.id), ["2026-12-24", "2026-12-25", "2026-12-26", "2026-12-27", "2026-12-28", "2026-12-29", "2026-12-30"]);
  assert.deepEqual(plans.bars.map((bar) => bar.current), [false, false, false, false, false, false, true]);
  assert.deepEqual(plans.bars.map((bar) => bar.state), ["missing", "ok", "ok", "ok", "ok", "missing", "ok"]);
  assert.equal(Math.max(...plans.bars.map((bar) => bar.height)), 1);
  assert.equal(plans.ariaLabel, "Plans 9, Wednesday, December 30, 8 below the typical day of 17");

  const host = paintDay(model);
  const note = byClass(host, "bob-numbers-item")[1];
  assert.equal(byClass(note, "bob-numbers-note")[0].textContent, "typical 17");
  assert.equal(byClass(note, "bob-day-strip-ref-mark").length, 1);
  assert.equal(byClass(note, "bob-numbers-bars")[0].getAttribute("aria-hidden"), "true");
});

test("a day bob could not collect shows a dash, a warning, and a stub bar, never zero", () => {
  const model = dayModel(real.stats, "2026-12-29");
  const plans = item(model, "plans");
  assert.equal(plans.display, "–");
  assert.equal(plans.state, "missing");
  assert.equal(plans.ref.state, "blank");
  assert.deepEqual(plans.bars.at(-1), { id: "2026-12-29", state: "missing", height: 0, current: true });
  assert.equal(plans.ariaLabel, "Plans not collected, Tuesday, December 29");
  const painted = byClass(paintDay(model), "bob-numbers-item")[1];
  assert.equal(byClass(painted, "bob-numbers-note")[0].textContent, "⚠ not collected");
});

test("yesterday still blank says not collected yet, without a warning", () => {
  const source = dayFixtures.past;
  const report = withDayNumbers(source.report, source.day, withLast(FOUR, { plans: null }, "pending"));
  const plans = item(dayModel(report, source.day, source.localToday), "plans");
  assert.equal(plans.display, "–");
  assert.equal(plans.state, "pending");
  assert.deepEqual(plans.notes, [{ tone: "quiet", text: "not collected yet" }]);
  assert.equal(plans.bars.at(-1).state, "pending");
});

test("blanks that are not failed collections say what they are and do not warn", () => {
  const source = dayFixtures.past;
  for (const [blank, collected, text] of [["typed", false, "not entered"], ["noNote", true, "no daily note"]]) {
    const report = withDayNumbers(source.report, source.day, [{ id: "pages_read", label: "Pages read", collected, blank, values: [3, null] }]);
    assert.deepEqual(item(dayModel(report, source.day, source.localToday), "pages_read").notes, [{ tone: "quiet", text }]);
  }
});

test("a real zero shows 0 with its typical and its own bar state", () => {
  const model = dayModel(real.stats, "2026-12-27");
  const opened = item(model, "beads_opened");
  assert.equal(opened.display, "0");
  assert.equal(opened.state, "ok");
  assert.equal(opened.bars.at(-1).state, "zero");
  assert.deepEqual(opened.notes, []);
});

test("today shows one line with yesterday's numbers, and the line opens that note", () => {
  const model = dayModel(real.stats, TODAY);
  assert.equal(model.numbers.variant, "yesterday");
  const opened = [];
  const stats = [];
  const host = paintDay(model, { openDayNote: (...args) => opened.push(args), openStats: (args) => stats.push(args) });
  assert.equal(byClass(host, "bob-numbers-item").length, 0);
  const line = byClass(host, "bob-numbers-yesterday")[0];
  assert.equal(byClass(line, "bob-numbers-label")[0].textContent, "Yesterday · Wed");
  assert.deepEqual(byClass(line, "bob-numbers-line-word").map((node) => node.textContent), ["commits", "plans", "opened", "closed"]);
  assert.equal(line.getAttribute("role"), "link");
  assert.equal(line.getAttribute("tabindex"), "0");
  assert.match(line.getAttribute("aria-label"), /^Yesterday, Wednesday, December 30: Commits \d+, Plans 9, Beads opened 12, /);
  line.dispatch("click");
  line.dispatch("keydown", { key: "Enter" });
  line.dispatch("click", { ctrlKey: true });
  assert.deepEqual(opened, [["2026-12-30", false], ["2026-12-30", false], ["2026-12-30", true]]);
  assert.deepEqual(stats, []);
});

test("a blank number on the Yesterday line reads as a dash", () => {
  const source = dayFixtures.today;
  const values = [5, 6, null, null];
  const report = withDayNumbers(source.report, source.day, [{ id: "plans", label: "Plans", blank: "pending", values }]);
  const model = dayModel(report, source.day, source.localToday);
  assert.equal(model.numbers.items[0].display, "–");
  assert.match(model.numbers.ariaLabel, /Plans not collected yet/);
});

test("line words drop a shared first word and keep acronyms", () => {
  assert.deepEqual(helpers.numbersBandLineWords(["Commits", "Beads opened", "Beads closed", "Pages read", "PRs merged"]),
    ["commits", "opened", "closed", "pages read", "PRs merged"]);
});

test("opening yesterday's note never creates a missing one", () => {
  const links = [];
  const plugin = (exists) => ({ app: {
    vault: { getAbstractFileByPath: (file) => exists && file === "2026/20261230.md" ? { path: file } : null },
    workspace: { openLinkText: (...args) => { links.push(args); } },
  } });
  helpers.numbersBandNoteHandlers(plugin(true), { path: "2026/20261231.md" }).openDayNote("2026-12-30", false);
  helpers.numbersBandNoteHandlers(plugin(false), { path: "2026/20261231.md" }).openDayNote("2026-12-30", false);
  assert.deepEqual(links, [["2026/20261230", "2026/20261231.md", false]]);
});

test("numbers bob was not tracking yet on a day are left out", () => {
  const source = dayFixtures.past;
  const specs = [FOUR[0], { ...FOUR[2], blank: "untracked", values: [null, null] }];
  const report = withDayNumbers(source.report, source.day, specs);
  assert.deepEqual(dayModel(report, source.day, source.localToday).numbers.items.map((entry) => entry.id), ["commits"]);
  const none = withDayNumbers(source.report, source.day, [specs[1]]);
  assert.equal(dayModel(none, source.day, source.localToday).numbers, null);
});

test("day numbers open their metric on the Stats page with the day pinned", () => {
  const calls = [];
  const host = paintDay(dayModel(real.stats, "2026-12-30"), { openStats: (args) => calls.push(args) });
  const commits = byClass(host, "bob-numbers-item")[0];
  assert.equal(commits.tagName, "SPAN");
  assert.equal(commits.getAttribute("role"), "link");
  commits.dispatch("click");
  commits.dispatch("keydown", { key: "Enter" });
  commits.dispatch("auxclick", { button: 1 });
  const call = { day: "2026-12-30", metric: "commits", panel: undefined, clock: "worked" };
  assert.deepEqual(calls, [{ ...call, newLeaf: false }, { ...call, newLeaf: false }, { ...call, newLeaf: true }]);
});

test("the band sits directly under the six facts on both strips", () => {
  const source = dayFixtures.past;
  const report = withDayNumbers(source.report, source.day, FOUR);
  const day = paintDay(dayModel(report, source.day, source.localToday));
  assert.deepEqual(day.children.slice(0, 2).map((node) => node.getAttribute("class")), ["bob-day-strip-facts", "bob-numbers-band"]);
  const period = paintPeriod(periodModel("2026-W52")).children[0];
  assert.deepEqual(period.children.slice(0, 3).map((node) => node.getAttribute("class")), ["bob-period-strip-facts", "bob-numbers-band", "bob-period-strip-rule-row"]);
});

test("a closed week shows totals, a bar per day, and bold coverage in place of typical", () => {
  const model = periodModel("2026-W52");
  const commits = item(model, "commits");
  assert.equal(commits.display, "583");
  assert.equal(commits.ref.mark, "above");
  assert.equal(commits.bars.length, 7);
  assert.ok(commits.bars.every((bar) => !bar.current));
  const plans = item(model, "plans");
  assert.equal(plans.display, "96");
  assert.deepEqual(plans.notes, [{ tone: "gap", text: "6 of 7 days" }]);
  assert.equal(plans.bars.filter((bar) => bar.state === "missing").length, 1);
  assert.equal(plans.ariaLabel, "Plans 96, 2026-W52 · Dec 21 – 27, 6 of 7 days");
  const note = byClass(byClass(paintPeriod(model), "bob-numbers-item")[1], "bob-numbers-note")[0];
  assert.equal(note.textContent, "6 of 7 days");
  assert.equal(note.children[0].getAttribute("data-tone"), "gap");
});

test("an open period names the last day included and keeps typical in the tooltip", () => {
  const model = periodModel("2026-W53");
  const commits = item(model, "commits");
  assert.deepEqual(noteText(commits), ["through Wed"]);
  assert.equal(commits.ref.state, "blank");
  assert.match(commits.tooltip, /Typical week 565/);
  assert.match(commits.ariaLabel, /through Wed, typical week 565$/);
  assert.deepEqual(noteText(item(model, "plans")), ["2 of 3 days", "through Wed"]);
  assert.equal(commits.bars.at(-1).state, "none");
  assert.deepEqual(noteText(item(periodModel("2026-Q4"), "commits")), ["through Dec 30"]);
});

test("tracking that began mid-period shows since", () => {
  assert.deepEqual(noteText(item(periodModel("2026"), "commits")), ["since Sep 28", "through Dec 30"]);
  assert.deepEqual(noteText(item(periodModel("2026"), "plans")), ["92 of 94 days", "since Sep 28", "through Dec 30"]);
  assert.equal(item(periodModel("2026"), "commits").bars.length, 4);
});

test("since names the year when it is not the report's", () => {
  const report = structuredClone({ ...closedWeek, ...real.periods.all });
  report.today = "2027-03-01";
  const all = helpers.numbersBandPeriodModel(report, "all");
  assert.deepEqual(noteText(all.items[2]), ["since Dec 16, 2026", "through Dec 30, 2026"]);
});

test("a period with no finished day is pending, and one with only blanks warns", () => {
  const entry = { id: "plans", label: "Plans", value: null, display: "–", quality: "missing", coverage: { have: 0, want: 0 }, bars: [{ id: "2026-12-28", caption: "Mon 28", value: null, display: "–", quality: "missing", pending: true }] };
  const week = (extra) => helpers.numbersBandPeriodModel({ today: "2026-12-28", period: { id: "2026-W53", state: "current" }, numbers: [{ ...entry, ...extra }] }, "week").items[0];
  const pending = week({ pending: true });
  assert.equal(pending.display, "–");
  assert.deepEqual(pending.notes, [{ tone: "quiet", text: "not collected yet" }]);
  assert.equal(pending.bars[0].state, "pending");
  const blank = week({ coverage: { have: 0, want: 3 } });
  assert.equal(blank.display, "–");
  assert.deepEqual(blank.notes, [{ tone: "warning", text: "not collected" }]);
});

test("period numbers open their metric on the Stats page", () => {
  const calls = [];
  const host = paintPeriod(periodModel("2026-W52"), { openStats: (args) => calls.push(args) });
  byClass(host, "bob-numbers-item")[3].dispatch("keydown", { key: "Enter" });
  assert.deepEqual(calls, [{ metric: "beads_closed", panel: undefined, newLeaf: false }]);
});

test("a future day, a future period, an empty list, and an older bob show nothing", () => {
  const source = dayFixtures.past;
  const bare = paintDay(dayModel(source.report, source.day, source.localToday));
  const empty = paintDay(dayModel({ ...source.report, numbers: [] }, source.day, source.localToday));
  assert.equal(byClass(bare, "bob-numbers-band").length, 0);
  const outline = (node) => [node.tagName, [...node.attrs], node.text, node.children.map(outline)];
  assert.deepEqual(outline(empty), outline(bare));
  assert.equal(byClass(paintDay(dayModel(real.stats, "2027-01-01")), "bob-numbers-band").length, 0);
  const future = helpers.periodStripModel({ ...futureWeek, numbers: real.periods["2026-W52"].numbers }, futureWeek.period.id, {});
  assert.equal(byClass(paintPeriod(future), "bob-numbers-band").length, 0);
  assert.equal(helpers.periodStripModel(closedWeek, closedWeek.period.id, {}).numbers, null);
});

test("at most six numbers paint, and junk entries are skipped", () => {
  const source = dayFixtures.past;
  const report = withDayNumbers(source.report, source.day, [...SIX, { id: "seventh", label: "Seventh", values: [1] }]);
  assert.equal(dayModel(report, source.day, source.localToday).numbers.items.length, 6);
  report.numbers = [null, {}, { id: "no_such_metric" }, report.numbers[0]];
  assert.deepEqual(dayModel(report, source.day, source.localToday).numbers.items.map((entry) => entry.id), ["commits"]);
});

test("a stale strip marks its band stale", () => {
  const model = dayModel(real.stats, "2026-12-30", TODAY, { stale: true });
  assert.equal(byClass(paintDay(model), "bob-numbers-band")[0].getAttribute("data-stale"), "true");
});

// Percent tallies: the capacity chip. `tallies/` holds bob-cli's own fixtures.
const tallyDays = tallyFixture("stats-days");
const capacityDay = (day, source = tallyDays) => item(dayModel(source, day), "capacity");

function tallyPeriod(name, kind = "week") {
  const source = tallyFixture(name);
  return helpers.periodStripModel({ ...structuredClone(closedWeek), period: source.period, numbers: source.numbers, today: source.today }, source.period.id, { localToday: TODAY, kind });
}

function paintedCell(host, id) {
  return byClass(host, "bob-numbers-item").find((node) => node.getAttribute("data-number") === id);
}

function chipParts(root) {
  const chip = byClass(root, "bob-numbers-chip")[0];
  return {
    step: chip.getAttribute("data-step"),
    faces: chip.children.map((face) => face.children.map((part) => part.textContent)),
    clip: chip.children[1] ? chip.children[1].style.clipPath : null,
  };
}

test("a finished day draws the average as a chip, seven bars on a fixed scale, and the queue line", () => {
  const capacity = capacityDay("2026-12-29");
  assert.deepEqual(capacity.chip, { word: "avg", display: "66%", step: "3", fill: 0.66 });
  assert.deepEqual(capacity.bars.map((bar) => bar.height), [0, 1, 0, 1, 0.93, 0.66, 0.66]);
  assert.deepEqual(capacity.bars.map((bar) => bar.state), ["zero", "ok", "missing", "ok", "ok", "ok", "ok"]);
  assert.match(capacity.ariaLabel, /^Capacity average 66%, Tuesday, December 29, .*typical day.*, 44 queued, 2h 55m average wait$/);
  assert.match(capacity.tooltip, /Dec 29: 66% average\nTypical day \d+%.*\n44 queued · 2h 55m avg wait/);

  const cell = paintedCell(paintDay(dayModel(tallyDays, "2026-12-29")), "capacity");
  assert.deepEqual(chipParts(cell), { step: "3", faces: [["avg", "66%"], ["avg", "66%"]], clip: "inset(0 34% 0 0)" });
  assert.equal(byClass(cell, "bob-numbers-chip-face")[1].getAttribute("aria-hidden"), "true");
  assert.equal(byClass(cell, "bob-numbers-value").length, 0);
  assert.deepEqual(byClass(cell, "bob-numbers-note-part").map((node) => node.textContent), ["44 queued ·", "2h 55m avg wait"]);
});

test("a Stats value of 6600 and a period value of 66 paint the same chip", () => {
  const point = tallyDays.metrics.find((metric) => metric.id === "capacity").points.find((entry) => entry.date === "2026-12-29");
  const week = tallyFixture("period-open").numbers.find((entry) => entry.id === "capacity");
  assert.deepEqual([point.value, week.value], [6600, 66]);
  const day = paintedCell(paintDay(dayModel(tallyDays, "2026-12-29")), "capacity");
  const period = paintedCell(paintPeriod(tallyPeriod("period-open")), "capacity");
  assert.deepEqual(chipParts(period), chipParts(day));
});

test("the chip never falls back to a raw value, and a gauge it cannot read is dashed", () => {
  for (const change of [{ display: "" }, { gauge: null }, { gauge: { fill: 0.66, step: 12 } }, { gauge: { fill: "0.66", step: 3 } }]) {
    const report = structuredClone(tallyDays);
    Object.assign(report.metrics.find((metric) => metric.id === "capacity").points.find((entry) => entry.date === "2026-12-29"), change);
    const cell = paintedCell(paintDay(dayModel(report, "2026-12-29")), "capacity");
    assert.doesNotMatch(cell.textContent + cell.getAttribute("aria-label") + cell.getAttribute("title"), /6600/);
    if (!("display" in change)) assert.deepEqual([chipParts(cell).step, chipParts(cell).clip], ["none", null]);
  }
});

test("nobody queued, zero use, and use at and over the limit", () => {
  const cell = (day) => paintedCell(paintDay(dayModel(tallyDays, day)), "capacity");
  const note = (day) => byClass(cell(day), "bob-numbers-note")[0].textContent;
  assert.equal(note("2026-12-28"), "0 queued");
  assert.deepEqual(chipParts(cell("2026-12-23")), { step: "9", faces: [["avg", "0%"], ["avg", "0%"]], clip: "inset(0 100% 0 0)" });
  assert.deepEqual([chipParts(cell("2026-12-24")).step, chipParts(cell("2026-12-24")).clip], ["full", "inset(0 0% 0 0)"]);
  const over = chipParts(cell("2026-12-26"));
  assert.deepEqual([over.step, over.faces[0][1]], ["full", "104%"]);
  assert.equal(note("2026-12-26"), "50 queued ·6h 40m avg wait");
  assert.equal(capacityDay("2026-12-26").bars.at(-1).height, 1);
});

test("a missing wait is a dash, never zero", () => {
  const capacity = capacityDay("2026-12-27");
  assert.deepEqual(capacity.detail.map((entry) => entry.display), ["3", "–"]);
  assert.match(capacity.ariaLabel, /3 queued, average wait not collected$/);
});

test("a day without a percent shows a dashed chip and says why", () => {
  const gap = paintedCell(paintDay(dayModel(tallyDays, "2026-12-25")), "capacity");
  assert.deepEqual(chipParts(gap), { step: "none", faces: [["avg", "–"]], clip: null });
  assert.equal(byClass(gap, "bob-numbers-note")[0].textContent, "⚠ not collected");
  assert.equal(capacityDay("2026-12-25").bars.at(-1).state, "missing");
  assert.match(gap.getAttribute("aria-label"), /^Capacity not collected, /);
  const pending = paintedCell(paintDay(dayModel(tallyDays, "2026-12-30")), "capacity");
  assert.equal(chipParts(pending).step, "none");
  assert.equal(byClass(pending, "bob-numbers-note")[0].textContent, "not collected yet");
});

test("the Yesterday line ends with the queue and the chip, and still opens the note", () => {
  const model = dayModel(tallyDays, "2026-12-30", "2026-12-30");
  const opened = [];
  const host = paintDay(model, { openDayNote: (...args) => opened.push(args) });
  const line = byClass(host, "bob-numbers-line")[0];
  assert.equal(line.children.at(-1).getAttribute("class"), "bob-numbers-line-chip");
  assert.equal(byClass(line, "bob-numbers-line-note")[0].textContent, "44 queued");
  assert.deepEqual(chipParts(line), { step: "3", faces: [["cap", "66%"], ["cap", "66%"]], clip: "inset(0 34% 0 0)" });
  assert.deepEqual(byClass(line, "bob-numbers-line-word").map((node) => node.textContent), ["commits"]);
  const link = byClass(host, "bob-numbers-yesterday")[0];
  assert.match(link.getAttribute("aria-label"), /Capacity average 66%, 44 queued, 2h 55m average wait\. Open that note\.$/);
  link.dispatch("click");
  assert.deepEqual(opened, [["2026-12-29", false]]);

  const blank = byClass(paintDay(dayModel(tallyDays, TODAY)), "bob-numbers-line-chip")[0];
  assert.equal(chipParts(blank).step, "none");
  assert.equal(byClass(blank, "bob-numbers-line-note")[0].textContent, "not collected yet");
});

test("a chip ends the Yesterday line whatever its place in the config", () => {
  const source = dayFixtures.today;
  const specs = withCapacity(66).map((spec) => ({ ...spec, blank: "pending", values: [...spec.values, null] }));
  const report = withDayNumbers(source.report, source.day, [specs.at(-1), ...specs.slice(0, -1)]);
  const line = byClass(paintDay(dayModel(report, source.day, source.localToday)), "bob-numbers-line")[0];
  assert.deepEqual(line.children.map((node) => node.getAttribute("data-number")), ["commits", "plans", "beads_opened", "beads_closed", "capacity"]);
});

test("a period shows the mean in the chip, and a gap or an open end in place of the queue", () => {
  const note = (name) => byClass(paintedCell(paintPeriod(tallyPeriod(name)), "capacity"), "bob-numbers-note")[0].textContent;
  assert.equal(note("period-complete"), "28 queued ·13m avg wait");
  assert.equal(note("period-gap"), "6 of 7 days");
  assert.equal(note("period-open"), "through Tue");
  const gap = item(tallyPeriod("period-gap"), "capacity");
  assert.deepEqual(gap.chip, { word: "avg", display: "71%", step: "2", fill: 0.7116666666666667 });
  assert.deepEqual(gap.bars.map((bar) => bar.height), [0.6, 0.7, 0, 1, 0, 1, 0.93]);
  assert.deepEqual(gap.bars.map((bar) => bar.state), ["ok", "ok", "zero", "ok", "missing", "ok", "ok"]);
  assert.match(gap.tooltip, /: 71% average · 6 of 7 days\n75 queued · 4h 48m avg wait \(some days missing\)\n/);
  assert.match(gap.ariaLabel, /^Capacity average 71%, .*, 6 of 7 days, 75 queued, 4h 48m average wait$/);
  assert.match(item(tallyPeriod("period-complete"), "capacity").tooltip, /Typical week 56%/);
});

test("a chip cell opens its metric on the Stats page", () => {
  const calls = [];
  paintedCell(paintDay(dayModel(tallyDays, "2026-12-29"), { openStats: (args) => calls.push(args) }), "capacity").dispatch("keydown", { key: "Enter" });
  paintedCell(paintPeriod(tallyPeriod("period-complete"), { openStats: (args) => calls.push(args) }), "capacity").dispatch("click");
  assert.deepEqual(calls.map((call) => [call.day, call.metric]), [["2026-12-29", "capacity"], [undefined, "capacity"]]);
});

test("a grouped Stats report feeds the chip from its daily points", () => {
  const report = structuredClone(tallyDays);
  report.range.group = "week";
  for (const metric of report.metrics) {
    metric.chart.group = "week";
    metric.daily_points = metric.points;
    metric.points = [];
  }
  assert.deepEqual(capacityDay("2026-12-29", report), capacityDay("2026-12-29"));
});

test("a percent tally without details keeps the typical line", () => {
  const source = dayFixtures.past;
  const report = withDayNumbers(source.report, source.day, withCapacity(66, undefined, { queue: undefined }));
  const cell = paintedCell(paintDay(dayModel(report, source.day, source.localToday)), "capacity");
  assert.equal(byClass(cell, "bob-numbers-note")[0].textContent, "typical 58%");
});

test("counts beside a chip are unchanged, and a band without one is not marked", () => {
  const source = dayFixtures.past;
  const paint = (specs) => paintDay(dayModel(withDayNumbers(source.report, source.day, specs), source.day, source.localToday));
  const outline = (node) => [node.tagName, [...node.attrs], node.style, node.text, node.children.map(outline)];
  const counts = paint(FOUR);
  const both = paint(withCapacity(66));
  assert.deepEqual(byClass(both, "bob-numbers-item").slice(0, 4).map(outline), byClass(counts, "bob-numbers-item").map(outline));
  assert.equal(byClass(counts, "bob-numbers-band")[0].hasAttribute("data-chip"), false);
  assert.equal(byClass(both, "bob-numbers-band")[0].getAttribute("data-chip"), "true");
});

test("the chip's stylesheet colors are the ones bob and the capture panel share", () => {
  const css = fs.readFileSync(path.join(__dirname, "../plugins/bob-ledger-tools/styles.css"), "utf8");
  const rule = (selector) => {
    const start = css.indexOf("\n" + selector + " {");
    assert.notEqual(start, -1, selector);
    return Object.fromEntries(css.slice(css.indexOf("{", start) + 1, css.indexOf("}", start)).split(";")
      .map((line) => line.split(/:(.*)/s).map((part) => part && part.trim())).filter(([name]) => name));
  };
  const chip = ".bob-numbers-chip";
  const { cases, label_opacity: opacity } = tallyFixture("percent-gauge");
  assert.equal(Number(rule(chip + "-word").opacity), opacity);
  const seen = new Set();
  for (const entry of cases.filter((each) => each.gauge)) {
    const step = String(entry.gauge.step);
    seen.add(step);
    for (const theme of ["light", "dark"]) {
      const own = `${chip}[data-step="${step}"]`;
      const colors = { ...rule(chip), ...(theme === "dark" ? rule(".theme-dark " + chip) : {}), ...rule(own), ...(theme === "dark" && step === "full" ? rule(".theme-dark " + own) : {}) };
      const want = entry[theme];
      assert.equal(colors["--bob-chip-fill"], want.fill, `${entry.name} ${theme}`);
      assert.equal(colors["--bob-chip-on-fill"], want.on_fill, `${entry.name} ${theme}`);
      assert.equal(colors["--bob-chip-on-track"], want.on_track, `${entry.name} ${theme}`);
      assert.equal(colors["--bob-chip-track"], want.track_opacity === 1 ? want.fill
        : `color-mix(in srgb, var(--bob-chip-fill) ${want.track_opacity * 100}%, var(--background-primary))`, `${entry.name} ${theme}`);
    }
  }
  assert.deepEqual([...seen].sort(), ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "full"]);
  for (const entry of cases.filter((each) => each.gauge && Number.isInteger(each.used) && each.limit === 100)) {
    assert.deepEqual(percentGauge(entry.percent), entry.gauge, entry.name);
  }
});
