// The IR vectors (`docs/freshness.md` §10 in bob-cli) from end to end: Ledger
// Tools builds the real review queue and answers the real lane question, and
// Navigation takes a keep on every row of it. A keep opens the decay card
// exactly where the vector says `decide`, and a task in REVIEW is only stamped.
process.env.TZ = "America/New_York";
process.env.XDG_CONFIG_HOME = "/definitely/missing/navigation-review-vectors-test";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { regroupHarness, rowKey } = require("./freshness-regroup-harness.cjs");
const { notices, makePlugin, clearNotices, flushAll } = require("./navigation-review-gestures-harness.cjs");

const { defaults, cases } = JSON.parse(fs.readFileSync(path.join(
  __dirname, "../plugins/bob-ledger-tools/scripts/fixtures/freshness_in_review/vectors.json",
), "utf8"));
const TODAY = defaults.today;
const { vectorReview } = regroupHarness(defaults);
// Groups that a keep never answers.
const OTHER_KEYS = ["pre", "post", "projects", "recurring"];

// A keep on one queued row, in its own note, through the real Navigation.
async function keepOn(ledger, entry, note) {
  const fixture = makePlugin({
    rows: ledger.freshnessMemo.queue, activePath: entry.path, notes: { [entry.path]: note }, cursorLine: entry.line - 1,
  });
  const { plugin, editor } = fixture;
  Object.assign(plugin.app.plugins.plugins["bob-ledger-tools"].api, {
    isInReview: (task) => ledger.reviewLaneGroup(task) !== null,
    freshness: Object.freeze({
      version: 17,
      queue: () => ledger.freshnessMemo.queue,
      counts: () => ledger.freshnessMemo.counts,
      config: () => ledger.freshnessMemo.config,
      stampLine: (...args) => ledger.apiFreshnessStampLine(...args),
      keepLine: (...args) => ledger.apiFreshnessKeepLine(...args),
    }),
  });
  plugin.laneReleaseDateText = () => TODAY;
  let cards = 0;
  plugin.maybeOpenFreshnessDecayCard = async () => { cards += 1; return true; };
  clearNotices();
  await plugin.refreshTaskFreshness(editor, {
    dateText: TODAY, keepReason: "Waiting", stampText: `${TODAY} 12:00`,
  });
  await flushAll(plugin);
  return { cards, content: editor.getValue(), line: editor.getLine(entry.line - 1), notice: notices.at(-1) || "" };
}

let held = 0;
for (const vector of cases) {
  test(`${vector.id} keeps answer as the queue says`, async (t) => {
    const { plugin: ledger, vault } = await vectorReview(t, vector);
    t.mock.timers.reset();
    assert.deepEqual(ledger.freshnessMemo.queue.map(rowKey), vector.order);
    for (const entry of ledger.freshnessMemo.queue) {
      if (OTHER_KEYS.includes(entry.tier)) continue;
      const key = `${vector.id} ${rowKey(entry)}`;
      const note = vault.notes.get(entry.path);
      const kept = await keepOn(ledger, entry, note);
      const { decide } = vector.expect[rowKey(entry)];
      assert.equal(kept.cards, decide ? 1 : 0, `${key} opens a card`);
      if (decide) {
        assert.equal(kept.content, note, `${key} writes nothing`);
        continue;
      }
      assert.ok(kept.line.includes(`[fresh:: ${TODAY}]`), `${key}: ${kept.line}`);
      const inReview = entry.baseTier === "pending" && ledger.reviewLaneGroup(entry) !== null;
      assert.equal(kept.notice.includes("in review · not counted"), inReview, `${key}: ${kept.notice}`);
      if (!inReview) continue;
      held += 1;
      const keeps = (line) => (/\[keeps:: (\d+)\]/.exec(line) || [null, null])[1];
      assert.equal(keeps(kept.line), keeps(entry.originalMarkdown), `${key} keeps its count`);
      assert.equal(kept.content.split("\n").length, note.split("\n").length, `${key} logs nothing`);
    }
  });
}

test("the vectors hold keeps in REVIEW", () => assert.ok(held > 20, String(held)));
