// bob-cli's AW vectors (`tests/fixtures/agent_waits/vectors.json`) through the
// plugin's twin of the rule, plus the corners the vectors cannot say.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const test = require("node:test");
const { BOB_CLI_SKIP, bobCliFixturePath } = require("./bob-cli-checkout.cjs");
const { vectorNoteFrontmatter } = require("./agent-walk-vector-helpers.cjs");
const { AGENT_WAITS_FIXTURE, agentWaitSteps, agentWaitsFixture } = require("./agent-waits-vector-helpers.cjs");
const { helpers: h } = require("./task-todos-harness.cjs");

const plain = (value) => JSON.parse(JSON.stringify(value));
const fakeParsed = (labels = ["starts after"]) => ({ relations: { agent_wait_labels: labels } });

// The rule over notes in memory. `reads` collects the notes it asked for.
function waitsOver(notes, config, { reads = [], unread = [], statusType = () => null } = {}) {
  const index = h.agentWaitNoteIndex(Object.keys(notes));
  const models = new Map();
  return new h.AgentWaits({
    rule: h.agentWaitRule(config),
    folder: "agents",
    resolve: (from, name) => h.agentWaitResolve(index, from, name),
    note: (path) => {
      reads.push(path);
      if (unread.includes(path)) return undefined;
      if (notes[path] === undefined) return null;
      if (!models.has(path)) models.set(path, h.taskAnatomyNoteModel(notes[path]));
      return models.get(path);
    },
    facts: (linkPath) => {
      const text = notes[`${linkPath}.md`];
      return text === undefined ? null : h.agentNoteFactsFromFrontmatter(vectorNoteFrontmatter(text));
    },
    statusType,
  });
}

function shown(waits, notes, config, locator) {
  const [path, blockId] = locator.split("#^");
  const lines = notes[path].split("\n");
  const line = lines.findIndex((text) => text.endsWith(` ^${blockId}`));
  const found = waits.waitsFor(path, line);
  const request = h.agentRequestsForText(notes[path]).requests.get(line);
  const { machines, writer: defaultName } = config.agents;
  const tag = request && h.agentRequestTag(request, { machines, defaultName, invalid: false }, found);
  return plain({
    waits_for: found,
    chip: request ? h.agentWaitChip(found) : null,
    sentence: tag && tag.machine.kind !== "unknown" ? tag.sentence : null,
  });
}

test("the agent_waits fixture copy matches bob-cli byte for byte", { skip: BOB_CLI_SKIP }, () => {
  assert.ok(fs.readFileSync(AGENT_WAITS_FIXTURE).equals(
    fs.readFileSync(bobCliFixturePath("agent_waits", "vectors.json")),
  ));
});

test("every reason has bob's state, words, and starts line, and the vectors reach each one", () => {
  assert.deepEqual(
    Object.entries(h.AGENT_WAIT_REASONS).map(([reason, [state, words, starts]]) => ({ reason, state, words, starts })),
    agentWaitsFixture.reasons,
  );
});

for (const vector of agentWaitsFixture.vectors) {
  test(`${vector.id}: ${vector.title}`, () => {
    for (const { where, step, notes, config } of agentWaitSteps(vector)) {
      const { error, holds } = h.agentWaitRule(config);
      if (step.error) {
        assert.ok(error.includes(step.names), `${where}: ${error}`);
        assert.equal(holds, false, where);
        continue;
      }
      assert.equal(error, "", where);
      const waits = waitsOver(notes, config);
      for (const [locator, expected] of Object.entries(step.waits)) {
        assert.deepEqual(shown(waits, notes, config, locator), expected, `${where}: ${locator}`);
      }
      assert.equal(waits.pending, false, where);
    }
  });
}

const PAIR = Object.freeze({
  "work.md": "- [ ] #task Write the docs #agent ^b\n\t- 🪢 **LINKS:** starts after [[plan#^a]]\n",
  "plan.md": "- [ ] #task Fix the parser ^a\n",
});

test("an empty, missing or broken setting reads no note at all", () => {
  for (const config of [
    null, {}, { relations: null }, fakeParsed([]), fakeParsed(null), fakeParsed("starts after"),
    { relations: [] }, "text", fakeParsed([{ label: "starts after", dependents: "move" }]),
  ]) {
    const reads = [];
    assert.equal(waitsOver(PAIR, config, { reads }).waitsFor("work.md", 0), null);
    assert.deepEqual(reads, [], JSON.stringify(config));
  }
  for (const broken of [{ relations: [] }, "text", fakeParsed("starts after"), fakeParsed([""]), fakeParsed(["💬 mentions"]),
    fakeParsed(["recurred from"]), fakeParsed(["x".repeat(41)])]) {
    assert.notEqual(h.agentWaitRule(broken).error, "", JSON.stringify(broken));
  }
  assert.equal(h.agentWaitRule(fakeParsed([{ label: " Starts  after: " }])).labels.get("starts after"), "Starts after");
});

test("a note that is still being read leaves the answer pending", () => {
  const waits = waitsOver(PAIR, fakeParsed(), { unread: ["plan.md"] });
  waits.waitsFor("work.md", 0);
  assert.equal(waits.pending, true);
});

test("a checkbox the vault calls no task is not a task", () => {
  const notes = {
    "work.md": "- [~] #task A reference ^ref\n- [ ] #task Write it #agent ^b\n\t- 🪢 **LINKS:** starts after [[#^ref]]\n",
  };
  const reasonFor = (type) => waitsOver(notes, fakeParsed(), { statusType: () => type }).waitsFor("work.md", 1)[0].reason;
  assert.equal(reasonFor("NON_TASK"), "not_a_task");
  assert.equal(reasonFor("DONE"), "task_done");
  assert.equal(reasonFor("CANCELLED"), "target_canceled");
  assert.equal(reasonFor("ON_HOLD"), "no_agent");
  assert.equal(reasonFor(null), "no_agent");
});

test("a link finds the note bob would find", () => {
  const index = h.agentWaitNoteIndex([
    "Plan.md", "eat.md", "eat/tracks/liked.md", "notes/tracks/other.md", "one/two.md", "done/2025/two.md",
    "done/2025/old.md", "done/2026/twice.md", "done/2025/twice.md", "_templates/form.md", ".trash/gone.md",
  ]);
  const found = (name) => {
    const { path, reason } = h.agentWaitResolve(index, "here.md", name);
    return path || reason;
  };
  for (const [name, expected] of [
    ["", "here.md"], ["plan", "Plan.md"], ["Plan.md", "Plan.md"], ["any/where/plan", "Plan.md"], ["one//two", "one/two.md"],
    ["two", "one/two.md"], ["done/2025/two", "one/two.md"], ["old", "done/2025/old.md"], ["done/2025/twice", "done/2025/twice.md"],
    ["twice", "target_ambiguous"], ["other", "notes/tracks/other.md"], ["liked", "target_missing"],
    ["form", "target_missing"], ["gone", "target_missing"], ["../Plan", "target_missing"], ["/Plan", "target_missing"],
    ["./Plan", "target_missing"], ["nowhere", "target_missing"],
  ]) {
    assert.equal(found(name), expected, name);
  }
});
