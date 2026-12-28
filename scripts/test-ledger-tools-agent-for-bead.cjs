// The Agent Card's Bead row: what became of the bead that `#for` named in the
// task's sase block (docs/agent-for-bead.md).
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { h } = require("./agent-plan-harness.cjs");
const { makeDom } = require("./agent-card-dom.cjs");

const NOW = new Date(2026, 11, 14, 10, 30);
const at = (hours, minutes) => new Date(2026, 11, 14, hours, minutes).toISOString();
const NOTE = Object.freeze({
  agent: "garden-9", run: "run-9", origin: "dispatch", request: "run-9", bead: "garden-9", evidence: 0,
  state: "running", state_since: at(10, 18), launched_at: at(10, 18), observed_at: at(10, 29),
});
const DONE = Object.freeze({ state: "review", evidence: 3, outcome: "done", observed_at: null, ended_at: at(10, 28) });
const factsOf = (extra) => h.agentCardFactsFromFrontmatter({ ...NOTE, ...extra });
const cardOf = (extra) => h.agentCardModel(factsOf(extra), { stem: "garden-9", now: NOW });
const textOf = (extra) => (cardOf(extra).forBead || { text: null }).text;
const named = (state, bead = "garden-lk") => ({ for_bead: bead, for_bead_state: state });

test("AFB1: the row says what became of the bead", () => {
  assert.equal(textOf({ ...DONE, ...named("closed") }), "Also closed garden-lk");
  assert.equal(textOf({ ...DONE, ...named("open") }), "garden-lk stays open");
  assert.equal(textOf(named("working")), "Working on garden-lk");
  // The host's word stands whatever the agent said, or how the run ended.
  for (const state of ["review", "review_thin", "failed", "declined", "accepted", "dropped"]) {
    assert.equal(textOf({ ...DONE, ...named("open"), state, outcome: "done" }), "garden-lk stays open", state);
    assert.equal(textOf({ ...DONE, ...named("closed"), state, outcome: "partial" }), "Also closed garden-lk", state);
    assert.equal(textOf({ ...DONE, ...named("closed_elsewhere"), state }), "garden-lk was closed without this run", state);
  }
});

test("AFB2: a state it cannot vouch for names the bead and claims nothing", () => {
  for (const state of [undefined, "", "delivered", "constructor", 7]) {
    assert.equal(textOf({ ...DONE, ...named(state) }), "For garden-lk", String(state));
  }
  for (const state of ["claimed", "queued", "held", "running", "needs_you"]) {
    assert.equal(textOf({ ...named("working"), state }), "Working on garden-lk", state);
  }
  // `working` on an ended run is a note the host has not caught up with.
  for (const state of ["review", "failed", "accepted"]) assert.equal(textOf({ ...DONE, ...named("working"), state }), "For garden-lk", state);
});

test("AFB3: no row without a readable ID, or on a damaged note", () => {
  assert.equal(factsOf({}).forBead, null);
  for (const bead of [null, "", "  ", ["garden-lk"], { id: "garden-lk" }, "[[garden-lk]]", "two words", "x".repeat(129)]) {
    assert.equal(cardOf({ ...DONE, ...named("closed", bead) }).forBead, null, JSON.stringify(bead));
  }
  assert.equal(cardOf({ ...DONE, for_bead_state: "closed" }).forBead, null, "a state alone says nothing");
  assert.equal(textOf({ ...DONE, ...named("closed", "garden-7qd.1") }), "Also closed garden-7qd.1");
  assert.equal(cardOf({ run: null, ...named("closed") }).forBead, null);
  assert.equal(factsOf(named("delivered", "two words")).damaged, false, "the keys never damage a note");
});

test("AFB4: the row sits in the host's box, apart from what the agent says", () => {
  const doc = makeDom();
  const el = h.buildAgentCardElement(doc, cardOf({ ...DONE, ...named("closed_elsewhere"), task_changes_state: "missed", task_changes_missed: 1 }));
  const groups = el.querySelector(".bob-agent-card-facts").children;
  assert.deepEqual(groups.map((node) => node.querySelector(".bob-agent-card-facts-label").textContent),
    ["Task changes", "Bead", "Host-attested", "Agent says"]);
  const [, row, , claims] = groups;
  assert.equal(row.querySelector(".bob-agent-card-facts-text").textContent, "garden-lk was closed without this run");
  assert.equal(row.getAttribute(h.AGENT_CARD_SOURCE_ATTR), "host");
  assert.match(row.getAttribute("class"), /\bbob-agent-card-attested\b/);
  assert.equal(claims.getAttribute(h.AGENT_CARD_SOURCE_ATTR), "agent");
  assert.doesNotMatch(claims.textContent, /garden-lk/);
  assert.equal(h.buildAgentCardElement(doc, cardOf(DONE)).querySelector(".bob-agent-card-for-bead"), null, "an ordinary run has no row");
});

test("AFB5: the chip reads as it did", () => {
  for (const [extra, state] of [[{}, "working"], [DONE, "closed"], [DONE, "closed_elsewhere"], [DONE, "open"]]) {
    const chip = (more) => h.agentChipModel(factsOf({ ...extra, ...more }), NOW, "garden-9");
    assert.deepEqual(chip(named(state)), chip({}), state);
  }
});

test("AFB6: the docs give each wording of the row", () => {
  const page = fs.readFileSync(path.join(__dirname, "../docs/agent-for-bead.md"), "utf8");
  const table = page.slice(page.indexOf("## On the Agent Card")).split("\n").filter((line) => line.startsWith("| `")).map((line) => line.split("`")[1]);
  assert.deepEqual(table, [
    textOf(named("working", "sase-lk")), textOf({ ...DONE, ...named("closed", "sase-lk") }),
    textOf({ ...DONE, ...named("closed_elsewhere", "sase-lk") }),
    textOf({ ...DONE, ...named("open", "sase-lk") }), textOf({ ...DONE, ...named("", "sase-lk") }),
  ]);
});
