// Shared by the tests of the groups that only move a row in the walk (GMAIL,
// REVIEW): walk rows, one landing on them, and what each answer key does there.
const {
  notices, helpers, DATE, makePlugin, land, flushAll,
} = require("./navigation-review-gestures-harness.cjs");

const ROLL_CONFIG = helpers.validateBulletPropertyConfig({
  properties: [
    { name: "scheduled", values: "date" },
    {
      name: "priority",
      values: "priority",
      schedules: "scheduled",
      levels: [
        { label: "P1", value: "high", min_days: 2, max_days: 7 },
        { label: "P2", value: "medium", min_days: 8, max_days: 30 },
      ],
    },
  ],
});

function row(overrides) {
  return {
    key: `walk.md:${overrides.line}`,
    path: "walk.md",
    state: null,
    bucket: null,
    fresh: null,
    dueOn: DATE,
    daysOverdue: 0,
    interval: 7,
    decide: false,
    tierRank: 1,
    tierTotal: 1,
    rank: overrides.line,
    tierLabel: overrides.tier.toUpperCase(),
    ...overrides,
  };
}

// A walk landed on the first of `rows`, with the stats journal captured.
async function landOnRows(rows) {
  const fixture = makePlugin({ rows, activePath: "walk.md" });
  const { plugin } = fixture;
  const api = plugin.app.plugins.plugins["bob-ledger-tools"].api;
  const keepCalls = [];
  const events = [];
  api.freshness = {
    ...api.freshness,
    version: 6,
    keepLine: (line, day, options) => {
      const counted = Boolean(options && options.counted);
      keepCalls.push(counted);
      const keeps = Number((/\[keeps:: (\d+)\]/.exec(line) || [])[1] || 0);
      const text = line.replace(/ \[(?:fresh|keeps):: [^\]]*\]/g, "");
      const next = counted ? keeps + 1 : keeps;
      return `${text} [fresh:: ${day}]${next ? ` [keeps:: ${next}]` : ""}`;
    },
  };
  api.stats = { version: 1, append: async (event) => { events.push(event); } };
  await land(fixture);
  return { ...fixture, events, keepCalls };
}

// Everything a key can change, apart from the journal's group name.
async function outcome(fixture, result) {
  await flushAll(fixture.plugin);
  const landing = fixture.plugin.reviewLanding;
  return {
    result,
    content: fixture.editor.getValue(),
    cursor: fixture.editor.getCursor().line,
    landing: landing && landing.key,
    keepCalls: fixture.keepCalls,
    notices: notices.slice(),
    journal: fixture.events.map((event) => `${event.outcome} ${event.key}`),
  };
}

const KEYS = {
  "Alt+F": ({ plugin, editor }) =>
    plugin.refreshTaskFreshness(editor, {
      dateText: DATE, keepReason: "Waiting", stampText: "2026-10-08 09:00",
    }),
  "Ctrl+Alt+F": ({ plugin, editor }) =>
    plugin.refreshTaskFreshness(editor, {
      advance: true, dateText: DATE, keepReason: "Waiting", stampText: "2026-10-08 09:00",
    }),
  "Alt+N": ({ plugin, editor }) =>
    plugin.toggleTaskLane(editor, { skipReleasePrompt: true }),
  // Task Status Cycler closes the task, then hands the walk back here.
  "Ctrl+Enter": ({ plugin, editor }) =>
    plugin.api.reviewWalk.continue(plugin.api.reviewWalk.capture(editor), {
      kind: "complete",
      notice: "Closed",
    }),
};

module.exports = { KEYS, ROLL_CONFIG, landOnRows, outcome, row };
