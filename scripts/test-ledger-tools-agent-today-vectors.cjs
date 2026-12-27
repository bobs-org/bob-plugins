// The rule for an agent task's link in today's note against bob's own vectors
// (bob-cli `docs/agents.md`, "Today links"). The plugin only reads, so a
// vector's `day` after the write is checked by reading it back.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { BOB_CLI_SKIP, bobCliFixturePath } = require("./bob-cli-checkout.cjs");
const { helpers: h } = require("./task-todos-harness.cjs");

const FIXTURE = path.join(__dirname, "../plugins/bob-ledger-tools/scripts/fixtures/agent_today/vectors.json");
const { vectors, schema_version: version } = JSON.parse(fs.readFileSync(FIXTURE, "utf8"));
const DAY = "2026/20261214.md";

const noteText = (lines) => (lines ? `${lines.join("\n")}\n` : null);

test("the agent_today fixture copy matches bob-cli byte for byte", { skip: BOB_CLI_SKIP }, () => {
  assert.ok(fs.readFileSync(FIXTURE).equals(fs.readFileSync(bobCliFixturePath("agent_today", "vectors.json"))));
});

function planFor(input, day) {
  const index = h.agentWaitNoteIndex(input.notes);
  const isOpen = (id) => input.open_ids.includes(id);
  return h.agentTodayPlan({
    day,
    resolve: (target) => h.agentWaitResolve(index, DAY, target).path || null,
    exempt: input.exempt,
    had: new Set(input.had),
    tasks: input.tasks.map(({ route, block, line, type }) => ({
      key: `${route}#^${block}`,
      standing: h.agentTodayStanding(line, input.today, isOpen),
      type: type && { key: type.toLowerCase(), name: type },
    })),
  });
}

test("the fixture is bob's", () => {
  assert.equal(version, 1);
  assert.equal(new Set(vectors.map(({ id }) => id)).size, vectors.length);
  assert.ok(vectors.length >= 44);
});

for (const { id, input, expected } of vectors) {
  test(id, () => {
    const links = planFor(input, noteText(input.day));
    assert.deepEqual(links.map((link) => ({
      outcome: link.outcome,
      reason: link.reason,
      pomodoro: link.pomodoro,
      created: link.created,
      snoozed_until: link.snoozedUntil,
      text: h.agentTodayText(link),
      written: h.agentTodayText(link, true),
    })), expected.links.map((link) => ({
      reason: null, pomodoro: null, created: false, snoozed_until: null, ...link,
    })));

    if (!expected.day) return;
    // What bob wrote is where the plugin then finds every link it promised.
    const after = planFor(input, noteText(expected.day));
    for (const [at, link] of links.entries()) {
      if (link.outcome !== "linked") continue;
      assert.deepEqual([after[at].outcome, after[at].pomodoro], ["present", link.pomodoro]);
    }
  });
}
