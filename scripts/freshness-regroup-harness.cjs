// The review memo on a small in-memory vault, for the tests of the groups that
// only move a row in the walk (REVIEW, REF). `defaults` is a vector file's
// clock and shared notes. Load it after setting `TZ` and `XDG_CONFIG_HOME`.
const assert = require("node:assert/strict");
const { LedgerToolsPlugin, Vault, flush } = require("./gmail-tasks-harness.cjs");
const h = LedgerToolsPlugin.helpers;

const rowKey = (row) => `${row.path}:${row.line}`;
const byKey = (memo) => new Map(memo.queue.map((entry) => [rowKey(entry), entry]));
const bump = (plugin, generation) => { plugin[generation] = (plugin[generation] || 0) + 1; };

// The two shapes the vectors use: `key: scalar`, or `key:` over one level of
// `name: scalar` lines.
function parseConfig(text) {
  const scalar = (value) => {
    try {
      return JSON.parse(value);
    } catch (error) {
      return value;
    }
  };
  const [head, ...rest] = text.trim().split("\n").map((line) => /^\s*(\w+):\s*(.*)$/.exec(line));
  return { [head[1]]: rest.length ? Object.fromEntries(rest.map((line) => [line[1], scalar(line[2])])) : scalar(head[2]) };
}

function regroupHarness(defaults) {
  const NOW = Date.parse(defaults.now);
  const TODAY = defaults.today;

  const words = (entry) =>
    h.freshnessReviewEntryView(entry, { todayText: TODAY, now: new Date(NOW) }).detail;

  // A plugin with the review memo, the mail index and the agent walk. `planned`
  // rows are on Today, and `snoozed` rows are in its Snoozed section.
  function reviewOn(t, notes, { planned = [], snoozed = [], config = {} } = {}) {
    t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: NOW });
    const vault = new Vault(notes);
    const plugin = new LedgerToolsPlugin(vault.app);
    plugin.isTodayCacheReady = () => true;
    const taskKey = (task) => `${task.path}:${task.lineNumber + 1}`;
    plugin.isTodayTask = (task) => planned.includes(taskKey(task));
    plugin.isSnoozedTodayTask = (task) => snoozed.includes(taskKey(task));
    const ticks = new Map();
    plugin.subscribeMinuteTick = (name, run) => ticks.set(name, run);
    let reloads = 0;
    vault.app.workspace.trigger = () => { reloads += 1; };
    let evaluatedNotes = 0;
    const evaluateNote = plugin.freshnessEvaluateNoteTasks;
    plugin.freshnessEvaluateNoteTasks = function counted(...args) {
      evaluatedNotes += 1;
      return evaluateNote.apply(this, args);
    };
    plugin.resetAgentWalk();
    const agents = h.agentWalkConfigFromParsed(config, "config.yml");
    plugin.agentWalkConfig = Object.freeze({ ...agents, key: "test", machines: plugin.agentMachines() });
    plugin.agentWalkRefreshConfig = () => plugin.agentWalkConfig;
    if (config.freshness) {
      plugin.freshnessConfigSnapshot = () => ({
        config: h.coerceFreshnessConfig(config.freshness).config, invalid: false,
      });
    }
    plugin.setupGmailTasksIndex();
    plugin.setupAgentWalk();
    vault.layoutReady();
    const review = {
      vault,
      plugin,
      ticks,
      get memo() { return plugin.freshnessMemo; },
      get reloads() { return reloads; },
      get evaluatedNotes() { return evaluatedNotes; },
      get agentGen() { return plugin.freshnessAgentGen || 0; },
      // The memo as last published. Nothing here builds one.
      tiers: () => plugin.freshnessMemo.queue.map((entry) => `${entry.tier} ${rowKey(entry)}`),
      async settle() {
        for (let round = 0; round < 8; round += 1) {
          t.mock.timers.tick(200);
          await flush();
        }
        return review;
      },
    };
    return review;
  }

  async function walking(t, notes, options) {
    const review = await reviewOn(t, notes, options).settle();
    review.plugin.freshnessEnsureMemo();
    return review.settle();
  }

  // A vector as a vault: its rows at their lines, blank lines between.
  async function vectorReview(t, vector) {
    const files = new Map();
    for (const row of vector.rows) {
      const lines = files.get(row.path) || [];
      assert.ok(lines.length < row.line, `${vector.id} ${rowKey(row)} overlaps`);
      while (lines.length < row.line - 1) lines.push("");
      lines.push(row.text, ...(row.children || []));
      files.set(row.path, lines);
    }
    const text = Object.fromEntries([...files].map(([name, lines]) => [name, lines.join("\n")]));
    return walking(t, { ...defaults.notes, ...vector.notes, ...text }, {
      planned: vector.rows.filter((row) => row.today).map(rowKey),
      snoozed: vector.rows.filter((row) => row.snoozed).map(rowKey),
      config: vector.config ? parseConfig(vector.config) : {},
    });
  }

  return { words, walking, vectorReview };
}

module.exports = { bump, byKey, regroupHarness, rowKey };
