// Task changes: what the agent chip, the Agent Card, and the walk make of an
// edit to a task while its agent works (docs/agent-task-changes.md).
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { h } = require("./agent-plan-harness.cjs");
const { makeDom } = require("./agent-card-dom.cjs");

const ROOT = path.join(__dirname, "..", "plugins", "bob-ledger-tools");
// Local times, because the row reads instants on the reader's own clock.
const at = (hours, minutes, day = 14) => new Date(2026, 11, day, hours, minutes).toISOString();
const NOW = new Date(2026, 11, 14, 10, 30);
const NOTE = Object.freeze({
  agent: "sase-9", run: "run-9", origin: "dispatch", request: "run-9", bead: "sase-9", evidence: 0,
  state: "running", state_since: at(10, 18), launched_at: at(10, 18), observed_at: at(10, 29),
});
const MACHINES = Object.freeze({
  machines: [{ name: "apollo", label: "rendezvous", color: "orange" }], defaultName: "apollo", invalid: false,
});
const SENT = Object.freeze({ task_changes_state: "sent", task_changes_sent: 1, task_changes_at: at(10, 19) });
const BLOCKED = Object.freeze({ task_changes_state: "blocked", task_changes_reason: "private_note" });
const MISSED = Object.freeze({ task_changes_state: "missed", task_changes_missed: 1 });
const DONE = Object.freeze({ state: "review", evidence: 3, observed_at: null, ended_at: at(10, 28) });

const factsOf = (extra, machines) =>
  h.agentFactsWithMachine(h.agentCardFactsFromFrontmatter({ ...NOTE, ...extra }), machines || null);
const chipOf = (extra, machines) => h.agentChipModel(factsOf(extra, machines), NOW, "sase-9");
const cardOf = (extra, machines) => h.agentCardModel(factsOf(extra, machines), { stem: "sase-9", now: NOW });

test("ATC1: the four chip states", () => {
  const read = chipOf({ ...SENT, task_changes_state: "read", task_changes_read_at: at(10, 21) });
  assert.equal(read.text, "● Running · 12m");
  assert.deepEqual(read, chipOf({}), "a read change leaves the chip as it was");

  const sent = chipOf(SENT);
  assert.equal(sent.text, "● Running · 12m ✎");
  assert.equal(sent.mark.kind, "sent");
  assert.equal(sent.tone, "live");
  assert.equal(sent.tooltip, "sase-9 · Running for 12m · seen 1m ago · task changed, the agent has not read it yet");

  const blocked = chipOf(BLOCKED);
  assert.equal(blocked.text, "● Running · 12m ✎ not sent");
  assert.equal(blocked.mark.kind, "blocked");
  assert.equal(blocked.tone, "live", "only the pencil is amber, so the state keeps its look");
  assert.match(blocked.tooltip, / · task changed, the change was not sent to the agent$/);

  const missed = chipOf({ ...DONE, ...MISSED });
  assert.equal(missed.text, "✓ Review · 1 change missed");
  assert.equal(missed.tone, "thin", "amber");
  assert.equal(missed.mark, undefined);
  assert.equal(missed.tooltip, "sase-9 · Review · 3 evidence items · 1 change missed by this run");
  assert.equal(chipOf({ ...DONE, ...MISSED, task_changes_missed: 3 }).text, "✓ Review · 3 changes missed");
  assert.equal(chipOf({ ...DONE, ...MISSED, task_changes_missed: "many" }).text, "✓ Review · changes missed", "an unreadable count is not guessed");
  const thin = chipOf({ ...DONE, ...MISSED, state: "review_thin", evidence: 0 });
  assert.equal(thin.text, "✓ Review · 1 change missed");
  assert.match(thin.tooltip, /no evidence · 1 change missed/);
});

test("ATC2: a note without the keys, and unknown states and codes, keep the plain chip", () => {
  assert.equal(factsOf({}).taskChanges, null);
  assert.deepEqual(Object.keys(chipOf({})).sort(), ["card", "checking", "key", "neutral", "state", "text", "tone", "tooltip"]);
  assert.equal(cardOf({}).changes, null);
  const plain = chipOf({});
  for (const extra of [
    { task_changes_state: "paused" },
    { task_changes_state: "constructor" },
    { task_changes_state: 7 },
    { ...BLOCKED, task_changes_reason: "from_a_newer_bob" },
    { ...BLOCKED, task_changes_reason: "constructor" },
    { task_changes_sent: 2, task_changes_at: at(10, 19) },
    { task_block_changed: true },
  ]) assert.deepEqual(chipOf(extra), plain, JSON.stringify(extra));
  assert.deepEqual(chipOf({ ...DONE, ...MISSED, task_changes_reason: "from_a_newer_bob" }), chipOf(DONE));
  assert.equal(factsOf({ task_changes_state: "paused" }).damaged, false, "the keys never damage a note");
  assert.equal(h.agentTaskChangesFromFrontmatter({ task_block_changed: "yes" }), null);
  assert.equal(chipOf({ ...BLOCKED, task_changes_reason: undefined }).text, "● Running · 12m ✎ not sent", "a code is optional");
});

test("ATC3: a pencil belongs to an unfinished run and a missed change to a returned one", () => {
  const pencil = { claimed: "◌ Queued ✎", queued: "◌ Queued ✎", held: "◌ Held ✎", needs_you: "? Needs you ✎", running: "● Running · 12m ✎" };
  for (const state of Object.keys(h.AGENT_CHIP_STATES)) {
    const plain = chipOf({ ...DONE, state, observed_at: NOTE.observed_at }).text;
    assert.equal(chipOf({ ...DONE, observed_at: NOTE.observed_at, ...SENT, state }).text, pencil[state] || plain, state);
    const blocked = chipOf({ ...DONE, observed_at: NOTE.observed_at, ...BLOCKED, state }).text;
    assert.equal(blocked, pencil[state] ? pencil[state] + " not sent" : plain, state);
    const missed = chipOf({ ...DONE, observed_at: NOTE.observed_at, ...MISSED, state });
    const returned = state === "review" || state === "review_thin";
    assert.equal(missed.text, returned ? "✓ Review · 1 change missed" : plain, state);
    const told = returned || state === "failed" || state === "declined";
    assert.equal(/1 change missed/.test(missed.tooltip), told, `${state} tooltip`);
  }
  const failed = chipOf({ ...DONE, ...MISSED, state: "failed", reason: "launch failed" });
  assert.equal(failed.text, "✕ Failed · launch failed", "a failed run keeps its reason");
  assert.equal(failed.tone, "failed");
});

test("ATC4: every wording fits six words, with the longest times, reasons, and progress", () => {
  const long = "waiting for the weekly budget to reset";
  const cases = [
    [{}, "● Running · 12m ✎ not sent", "● Running on apollo · 12m ✎ not sent"],
    [{ state_since: at(8, 25) }, "● Running · 2h 5m ✎ not sent", "● Running on apollo · 2h ✎ not sent"],
    [{ progress: "Epic · 2/5" }, "● Epic · 2/5 ✎ not sent", "● apollo · Epic · 2/5 ✎ not sent"],
    [{ progress: long }, "● waiting for the weekly… ✎ not sent", "● apollo · waiting for the… ✎ not sent"],
    [{ observed_at: at(9, 45) }, "◌ Checking · seen 45m ago ✎ not sent", "◌ Checking apollo · 45m ago ✎ not sent"],
    [{ observed_at: at(8, 25) }, "◌ Checking · seen 2h ago ✎ not sent", "◌ Checking apollo · 2h ago ✎ not sent"],
    [{ observed_at: "soon" }, "◌ Checking ✎ not sent", "◌ Checking apollo ✎ not sent"],
    [{ observed_at: null }, "● 12m ✎ not sent", "● Running on apollo · 12m ✎ not sent"],
    [{ state: "queued" }, "◌ Queued ✎ not sent", "◌ Queued for apollo ✎ not sent"],
    [{ state: "held", reason: long }, "◌ Held · waiting for the… ✎ not sent", "◌ Held · apollo · waiting for… ✎ not sent"],
    [{ state: "needs_you" }, "? Needs you ✎ not sent", "? Needs you · apollo ✎ not sent"],
  ];
  for (const [extra, plain, named] of cases) {
    assert.equal(chipOf({ ...BLOCKED, ...extra }).text, plain);
    assert.equal(chipOf({ ...BLOCKED, ...extra }, MACHINES).text, named);
    for (const machines of [null, MACHINES]) {
      for (const changes of [SENT, BLOCKED]) {
        const { text } = chipOf({ ...changes, ...extra }, machines);
        assert.ok(h.agentChipWordCount(text) <= h.AGENT_CHIP_MAX_WORDS, text);
      }
      // The muted pencil takes no room, so nothing else gets shorter.
      assert.equal(chipOf({ ...SENT, ...extra }, machines).text, chipOf(extra, machines).text + " ✎");
    }
  }
  const missed = chipOf({ ...DONE, ...MISSED, task_changes_missed: 12 }, MACHINES);
  assert.equal(missed.text, "✓ Review · apollo · 12 changes missed");
  assert.ok(h.agentChipWordCount(missed.text) <= h.AGENT_CHIP_MAX_WORDS);
});

test("ATC5: the pencil is its own span on the chip and the card's pill, and a repaint clears it", () => {
  const doc = makeDom();
  for (const machines of [null, MACHINES]) {
    const host = h.buildAgentChipElement(doc, chipOf(BLOCKED, machines));
    assert.equal(host.textContent, chipOf(BLOCKED, machines).text);
    assert.equal(host.getAttribute("aria-label"), chipOf(BLOCKED, machines).tooltip);
    const [pencil] = host.querySelectorAll(`.${h.AGENT_CHANGES_CLASS}`);
    assert.equal(pencil.textContent, "✎ not sent");
    assert.equal(pencil.getAttribute(h.AGENT_CHANGES_ATTR), "blocked");
    assert.equal(host.querySelectorAll(".bob-agent-machine").length, machines ? 1 : 0);

    h.paintAgentChipElement(host, chipOf(SENT, machines));
    assert.equal(host.querySelector(`.${h.AGENT_CHANGES_CLASS}`).getAttribute(h.AGENT_CHANGES_ATTR), "sent");
    const kept = host.childNodes[0];
    h.paintAgentChipElement(host, chipOf(SENT, machines));
    assert.equal(host.childNodes[0], kept, "an unchanged repaint touches no DOM");

    h.paintAgentChipElement(host, chipOf({ ...SENT, task_changes_state: "read" }, machines));
    assert.equal(host.querySelector(`.${h.AGENT_CHANGES_CLASS}`), null, "it goes once the agent has read the change");
    assert.equal(host.textContent, chipOf({}, machines).text);

    const pill = h.buildAgentCardElement(doc, cardOf(BLOCKED, machines)).querySelector(".bob-agent-card-pill");
    assert.equal(pill.textContent, chipOf(BLOCKED, machines).text);
    assert.equal(pill.querySelector(`.${h.AGENT_CHANGES_CLASS}`).getAttribute(h.AGENT_CHANGES_ATTR), "blocked");
  }
  assert.notEqual(chipOf(SENT).key, chipOf({}).key, "Live Preview replaces the widget");
  assert.notEqual(chipOf(SENT).key, chipOf(BLOCKED).key);
});

test("ATC6: the card's Task changes row", () => {
  const row = (extra) => cardOf(extra).changes;
  const two = { task_changes_sent: 2, task_changes_at: at(10, 19) };
  const read = row({ ...two, task_changes_state: "read", task_changes_read_at: at(10, 21) });
  assert.deepEqual([read.label, read.text, read.notes], ["Task changes", "2 sent · last 10:19 · read 10:21", []]);
  assert.equal(row({ ...two, task_changes_state: "sent" }).text, "2 sent · last 10:19 · not read yet");
  assert.equal(row({ ...two, ...BLOCKED }).text, "2 sent · last 10:19 · newest change not sent");
  assert.equal(row(BLOCKED).text, "not sent");

  // The bridge writes UTC, and another day is spelled out.
  assert.equal(row({ ...two, task_changes_state: "read", task_changes_at: at(23, 50, 13), task_changes_read_at: at(23, 58, 13) }).text,
    "2 sent · last 2026-12-13 23:50 · read 23:58");
  assert.equal(row({ ...two, task_changes_state: "read", task_changes_at: at(23, 50, 13), task_changes_read_at: at(0, 5) }).text,
    "2 sent · last 2026-12-13 23:50 · read 2026-12-14 00:05");
  assert.equal(row({ ...two, task_changes_state: "read", task_changes_at: "soon", task_changes_read_at: "later" }).text, "2 sent · read");

  const missed = row({ ...DONE, ...two, ...MISSED });
  assert.equal(missed.text, "2 sent · last 10:19 · 1 missed");
  assert.deepEqual(missed.notes, ["Request changes to start a new run that reads the task again."]);
  assert.deepEqual(row({ ...DONE, ...MISSED, task_changes_reason: "private_link" }).notes, [
    h.AGENT_CHANGES_REASONS.private_link, "Request changes to start a new run that reads the task again.",
  ]);
  assert.deepEqual(row({ ...DONE, ...MISSED, state: "accepted" }).notes, [], "nothing to ask for once it is accepted");

  const settings = row({ task_block_changed: true });
  assert.deepEqual([settings.text, settings.notes], ["", ["Agent settings changed · applies to the next run"]]);
  assert.deepEqual(row({ ...two, task_changes_state: "sent", task_block_changed: true }).notes, settings.notes);
  assert.equal(cardOf({ run: null, ...BLOCKED }).changes, null, "a damaged note tells nothing");
});

test("ATC7: one plain sentence per code, which match bob-cli's codes", () => {
  const codes = [
    "attachment_not_found", "attachment_too_large", "attachment_unsupported", "destination_changed", "needs_update", "other",
    "private_link", "private_note", "store_unavailable", "store_unknown", "task_unavailable",
  ];
  assert.deepEqual(Object.keys(h.AGENT_CHANGES_REASONS).sort(), codes);
  for (const code of codes) {
    const { changes } = cardOf({ ...BLOCKED, task_changes_reason: code });
    assert.equal(changes.notes.length, 1, code);
    assert.match(changes.notes[0], /^[A-Z][^.·]+\.$/, `${code} is one sentence`);
    assert.equal(chipOf({ ...BLOCKED, task_changes_reason: code }).mark.kind, "blocked");
  }
  const newer = cardOf({ ...BLOCKED, task_changes_reason: "from_a_newer_bob" });
  assert.equal(newer.pill.text, "● Running · 12m");
  assert.match(newer.changes.notes[0], /does not know why/);
  assert.equal(newer.changes.notes[0].includes("newer_bob"), false, "an unknown code is not repeated");
  assert.match(cardOf({ ...BLOCKED, task_changes_reason: undefined }).changes.notes[0], /does not say why/);
  const paused = cardOf({ task_changes_state: "paused", task_changes_sent: 2, task_changes_at: at(10, 19) }).changes;
  assert.deepEqual([paused.kind, paused.text, paused.notes], ["", "2 sent · last 10:19", []]);
  assert.equal(cardOf({ task_changes_state: "paused" }).changes, null);
});

test("ATC8: the row's DOM sits in the host's box, and an old note's card has none", () => {
  const doc = makeDom();
  const el = h.buildAgentCardElement(doc, cardOf({ ...SENT, ...BLOCKED, task_block_changed: true }));
  const facts = el.querySelector(".bob-agent-card-facts");
  assert.deepEqual(facts.children.map((node) => node.querySelector(".bob-agent-card-facts-label").textContent), ["Task changes", "Host-attested", "Agent says"]);
  const row = facts.children[0];
  assert.equal(row.getAttribute(h.AGENT_CARD_SOURCE_ATTR), "host");
  assert.equal(row.getAttribute(h.AGENT_CHANGES_ATTR), "blocked");
  assert.deepEqual(row.querySelector(".bob-agent-card-facts-text").children.map((node) => node.textContent), [
    "1 sent · last 10:19 · newest change not sent", h.AGENT_CHANGES_REASONS.private_note, "Agent settings changed · applies to the next run",
  ]);
  assert.equal(h.buildAgentCardElement(doc, cardOf({})).querySelector(".bob-agent-card-changes"), null);
});

test("ATC9: the styles use theme tokens, wrap when narrow, and survive forced colors", () => {
  const css = fs.readFileSync(path.join(ROOT, "styles.css"), "utf8");
  assert.match(css, /\n\.bob-agent-changes \{\s*color: var\(--text-muted\);/);
  assert.match(css, /\n\.bob-agent-changes\[data-bob-agent-changes="blocked"\] \{\s*color: var\(--text-warning\);/);
  assert.match(css, /\.bob-agent-card-changes:is\([^)]*"blocked"\][^)]*"missed"\]\) \.bob-agent-card-changes-text \{\s*color: var\(--text-warning\);/);
  const card = css.slice(css.indexOf("/* Agent card plan reader on a narrow screen"));
  const narrow = card.slice(card.indexOf("@media (max-width: 480px)"), card.indexOf("@media (forced-colors: active)"));
  assert.match(narrow, /\.bob-agent-card-facts-group \{\s*grid-template-columns: 1fr;/, "the row stacks like its neighbors");
  assert.match(narrow, /\.bob-agent-card-head \{\s*flex-wrap: wrap;/, "a longer pill moves under the name");
  const forced = card.slice(card.indexOf("@media (forced-colors: active)"), card.indexOf("@media (prefers-reduced-motion: reduce)"));
  assert.match(forced, /\.bob-agent-changes\[data-bob-agent-changes="blocked"\],[^}]*color: inherit;/);
  assert.match(css, /\.bob-agent-chip:is\(\[data-bob-agent-tone="thin"\],[^{]*\{\s*background: Canvas;\s*color: CanvasText;/, "a missed change drops its amber there");
});

test("ATC10: none of it reaches the agent walk", () => {
  const line = "- [/] #task Water the ferns [[agents/2026/sase-9|🤖 sase-9]]";
  const waits = (extra) => h.agentWalkWaitingAgent(line, "home.md", () => factsOf(extra));
  for (const changes of [SENT, BLOCKED, MISSED]) {
    assert.equal(waits(changes), null, "a running agent waits on nobody");
    for (const state of ["needs_you", "failed", "review", "review_thin"]) {
      assert.equal(waits({ ...DONE, ...changes, state }).groupIndex, waits({ ...DONE, state }).groupIndex, state);
    }
  }
});
