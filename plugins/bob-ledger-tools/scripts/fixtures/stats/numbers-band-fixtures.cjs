// Daily numbers for the band's tests and previews. `numbers-band.json` is real
// `bob stats show -a` and `bob periods show` output for a temporary vault on
// 2026-12-31, trimmed to the numbers; see README.md. The builders graft numbers
// onto other fixtures, so one strip can show a chosen state.
const fs = require("node:fs");
const path = require("node:path");

function realNumbers() {
  return JSON.parse(fs.readFileSync(path.join(__dirname, "numbers-band.json"), "utf8"));
}

// Real bob-cli fixtures for percent tallies, copied as they are; see README.md.
function tallyFixture(name) {
  return JSON.parse(fs.readFileSync(path.join(__dirname, "tallies", name + ".json"), "utf8"));
}

// The gauge bob sends for a whole percent. The band's test checks this copy of the
// rule against bob's own `percent-gauge.json`.
function percentGauge(percent) {
  if (percent === null) return null;
  if (percent >= 100) return { fill: 1, step: "full" };
  return { fill: percent / 100, step: Math.min(9, Math.max(0, Math.floor((100 - percent - 1) / 10))) };
}

function percentPoint(spec, value) {
  const [queued, wait] = spec.queue || [];
  const detail = [{ id: "agents_queued", label: "queued", value: value === null ? null : queued, display: value === null ? "–" : String(queued), quality: value === null ? "missing" : "ok" }];
  if (value !== null && queued > 0) detail.push({ id: "queue_minutes", label: "avg wait", value: 1, display: wait, quality: "ok" });
  return {
    value: value === null ? null : value * 100,
    display: value === null ? "–" : value + "%",
    gauge: percentGauge(value),
    ...(spec.queue ? { detail } : {}),
  };
}

function shiftDay(day, amount) {
  const value = new Date(day + "T12:00:00Z");
  value.setUTCDate(value.getUTCDate() + amount);
  return value.toISOString().slice(0, 10);
}

// Graft numbers onto a day report. Each spec has `values`, oldest first and
// ending on `day`; null is a blank, described by `blank`.
const BLANKS = {
  missing: { quality: "missing", reason: "not collected" },
  pending: { quality: "missing", reason: "not collected yet", pending: true },
  noNote: { quality: "missing", reason: "no daily note" },
  typed: { quality: "missing", reason: "field \"pages_read\" is absent" },
  untracked: { quality: "not_tracked" },
};

function withDayNumbers(source, day, specs) {
  const report = structuredClone(source);
  report.numbers = specs.map(({ id, label, collected = true, percent }) => ({ id, label, collected, ...(percent ? { kind: "percent" } : {}) }));
  report.metrics = [...(report.metrics || []), ...specs.map((spec) => ({
    id: spec.id,
    label: spec.label,
    kind: "field",
    unit: "count",
    definition: "Collected from a test source.",
    points: spec.values.map((value, index) => ({
      date: shiftDay(day, index - spec.values.length + 1),
      value,
      display: value === null ? "–" : String(value),
      ...(spec.percent ? percentPoint(spec, value) : {}),
      ...(value === null ? BLANKS[spec.blank || "missing"] : { quality: "ok" }),
      provisional: false,
      typical: spec.typical ? {
        value: spec.typical[0],
        display: spec.typical[0] + (spec.percent ? "%" : ""),
        relation: value === null ? null : spec.typical[1],
        words: "typical day " + spec.typical[0] + (spec.percent ? "%" : ""),
        detail: "Typical day " + spec.typical[0] + (spec.percent ? "%" : "") + ".",
      } : null,
    })),
  }))];
  return report;
}

const FOUR = [
  { id: "commits", label: "Commits", values: [40, 61, 38, 50, 51, 73, 38, 84], typical: [51, "above"] },
  { id: "plans", label: "Plans", values: [9, 12, 7, 10, 11, 17, 9, 17], typical: [11, "above"] },
  { id: "beads_opened", label: "Beads opened", values: [20, 26, 14, 19, 22, 17, 25, 21], typical: [22, "below"] },
  { id: "beads_closed", label: "Beads closed", values: [18, 20, 13, 12, 15, 19, 23, 26], typical: [26, "equal"] },
];

const SIX = [
  ...FOUR.map((spec, index) => index === 0 ? { ...spec, values: spec.values.map((value) => value * 123) } : spec),
  { id: "pages_read", label: "Pages read", collected: false, values: [0, 12, null, 30, 8, 0, 22, 14], typical: [12, "above"] },
  { id: "lines_reviewed", label: "Lines reviewed by me", values: [900, 1200, 400, 800, 950, 1100, 700, 1034], typical: [900, "above"] },
];

// The four counts and the capacity chip, ending on `percent`.
function withCapacity(percent, queue = [44, "2h 55m"], extra = {}) {
  return [...FOUR, {
    id: "capacity", label: "Capacity", percent: true, queue, typical: [58, "above"],
    values: [55, 48, 54, 41, 61, 70, 63, percent], ...extra,
  }];
}

// A day's last value replaced: `{ plans: null }` is a gap, `{ plans: 0 }` a zero.
function withLast(specs, last, blank) {
  return specs.map((spec) => spec.id in last
    ? { ...spec, blank, values: [...spec.values.slice(0, -1), last[spec.id]] }
    : spec);
}

module.exports = { realNumbers, tallyFixture, percentGauge, withDayNumbers, withCapacity, withLast, shiftDay, FOUR, SIX };
